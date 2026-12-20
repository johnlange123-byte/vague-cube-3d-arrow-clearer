import type { FaceId, LocalDir, SurfaceCell, Vec3 } from './types';

export interface FaceBasis {
  readonly face: FaceId;
  readonly name: string;
  readonly normal: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
}

/**
 * Standard cube world half-extent (full cube width = 2.1 world units across all grid sizes).
 */
export const CUBE_HALF_SIZE = 1.05;

/**
 * Exact right-handed orthonormal bases for all 6 faces:
 * right x up === normal for every face.
 *
 * 0: +Z (Front), 1: -Z (Back), 2: +X (Right),
 * 3: -X (Left),  4: +Y (Top),  5: -Y (Bottom)
 */
export const FACE_BASES: readonly FaceBasis[] = [
  {
    face: 0,
    name: '+Z',
    normal: { x: 0, y: 0, z: 1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
  },
  {
    face: 1,
    name: '-Z',
    normal: { x: 0, y: 0, z: -1 },
    right: { x: -1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
  },
  {
    face: 2,
    name: '+X',
    normal: { x: 1, y: 0, z: 0 },
    right: { x: 0, y: 0, z: -1 },
    up: { x: 0, y: 1, z: 0 },
  },
  {
    face: 3,
    name: '-X',
    normal: { x: -1, y: 0, z: 0 },
    right: { x: 0, y: 0, z: 1 },
    up: { x: 0, y: 1, z: 0 },
  },
  {
    face: 4,
    name: '+Y',
    normal: { x: 0, y: 1, z: 0 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 0, z: -1 },
  },
  {
    face: 5,
    name: '-Y',
    normal: { x: 0, y: -1, z: 0 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 0, z: 1 },
  },
] as const;

export const LOCAL_DIR_DELTAS: readonly (readonly [number, number])[] = [
  [1, 0], // 0: +u
  [-1, 0], // 1: -u
  [0, 1], // 2: +v
  [0, -1], // 3: -v
] as const;

export function oppositeDir(dir: LocalDir): LocalDir {
  switch (dir) {
    case 0:
      return 1;
    case 1:
      return 0;
    case 2:
      return 3;
    case 3:
      return 2;
  }
}

export function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function scale3(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function neg3(v: Vec3): Vec3 {
  return { x: -v.x, y: -v.y, z: -v.z };
}

export function localDirToWorld3D(face: FaceId, dir: LocalDir): Vec3 {
  const basis = FACE_BASES[face]!;
  const [du, dv] = LOCAL_DIR_DELTAS[dir]!;
  return {
    x: basis.right.x * du + basis.up.x * dv,
    y: basis.right.y * du + basis.up.y * dv,
    z: basis.right.z * du + basis.up.z * dv,
  };
}

export function worldNormalToFace(vec: Vec3): FaceId {
  for (const basis of FACE_BASES) {
    if (dot3(basis.normal, vec) > 0.5) {
      return basis.face;
    }
  }
  throw new Error(`Invalid unit face normal: (${vec.x}, ${vec.y}, ${vec.z})`);
}

export function worldDirToLocalDir(face: FaceId, vec: Vec3): LocalDir {
  const basis = FACE_BASES[face]!;
  const ru = dot3(vec, basis.right);
  if (ru > 0.5) return 0;
  if (ru < -0.5) return 1;
  const rv = dot3(vec, basis.up);
  if (rv > 0.5) return 2;
  if (rv < -0.5) return 3;
  throw new Error(`Vector (${vec.x}, ${vec.y}, ${vec.z}) is not tangent to face ${face}`);
}

export interface SurfaceStepResult {
  readonly cell: SurfaceCell;
  /** Local direction on cell.face pointing in the continued forward direction. */
  readonly dir: LocalDir;
  /** True when the step wrapped over a 90-degree cube edge onto an adjacent face. */
  readonly wrapped: boolean;
}

/**
 * Exact 3D basis edge-wrapping surface step.
 * Bijective and reversible across all 6 * N * N * 4 directed edges.
 */
export function stepSurface(gridSize: number, cell: SurfaceCell, dir: LocalDir): SurfaceStepResult {
  const [du, dv] = LOCAL_DIR_DELTAS[dir]!;
  const nu = cell.u + du;
  const nv = cell.v + dv;

  if (nu >= 0 && nu < gridSize && nv >= 0 && nv < gridSize) {
    return {
      cell: { face: cell.face, u: nu, v: nv },
      dir,
      wrapped: false,
    };
  }

  const curBasis = FACE_BASES[cell.face]!;
  const step3D = localDirToWorld3D(cell.face, dir);
  const newFace = worldNormalToFace(step3D);
  const newBasis = FACE_BASES[newFace]!;

  // Shared edge midpoint in normalized [-1, 1]^3 cube coordinates
  const sEdge = du !== 0 ? du : -1 + (2 * cell.u + 1) / gridSize;
  const tEdge = dv !== 0 ? dv : -1 + (2 * cell.v + 1) / gridSize;
  const edgeMidNorm = add3(
    curBasis.normal,
    add3(scale3(curBasis.right, sEdge), scale3(curBasis.up, tEdge))
  );

  // Moving half a cell along -curBasis.normal lands squarely on the adjacent cell center of newFace
  const newDir3D = neg3(curBasis.normal);
  const newCellNorm = add3(edgeMidNorm, scale3(newDir3D, 1 / gridSize));

  const sPrime = dot3(newCellNorm, newBasis.right);
  const tPrime = dot3(newCellNorm, newBasis.up);

  const uPrime = Math.round(((sPrime + 1) * gridSize) / 2 - 0.5) + 0;
  const vPrime = Math.round(((tPrime + 1) * gridSize) / 2 - 0.5) + 0;

  if (uPrime < 0 || uPrime >= gridSize || vPrime < 0 || vPrime >= gridSize) {
    throw new Error(
      `Wrapped cell out of bounds: (${cell.face},${cell.u},${cell.v}) dir=${dir} -> (${newFace},${uPrime},${vPrime})`
    );
  }

  const newDir = worldDirToLocalDir(newFace, newDir3D);

  return {
    cell: { face: newFace, u: uPrime, v: vPrime },
    dir: newDir,
    wrapped: true,
  };
}

/**
 * Maps a surface grid cell (face, u, v) to 3D world coordinates on a cube spanning [-half, +half].
 */
export function cellToWorld3D(
  gridSize: number,
  cell: SurfaceCell,
  lift = 0,
  half = CUBE_HALF_SIZE
): Vec3 {
  const basis = FACE_BASES[cell.face]!;
  const s = -1 + (2 * cell.u + 1) / gridSize;
  const t = -1 + (2 * cell.v + 1) / gridSize;
  return {
    x: basis.normal.x * (half + lift) + (basis.right.x * s + basis.up.x * t) * half,
    y: basis.normal.y * (half + lift) + (basis.right.y * s + basis.up.y * t) * half,
    z: basis.normal.z * (half + lift) + (basis.right.z * s + basis.up.z * t) * half,
  };
}

/**
 * Returns the exact 3D position on the physical cube edge shared between `cell` and its
 * edge-wrapped neighbor in direction `dir` (assuming stepping in `dir` leaves the face).
 */
export function sharedEdgeMidpointWorld3D(
  gridSize: number,
  cell: SurfaceCell,
  dir: LocalDir,
  half = CUBE_HALF_SIZE
): Vec3 {
  const basis = FACE_BASES[cell.face]!;
  const [du, dv] = LOCAL_DIR_DELTAS[dir]!;
  const sEdge = du !== 0 ? du : -1 + (2 * cell.u + 1) / gridSize;
  const tEdge = dv !== 0 ? dv : -1 + (2 * cell.v + 1) / gridSize;
  return {
    x: (basis.normal.x + basis.right.x * sEdge + basis.up.x * tEdge) * half,
    y: (basis.normal.y + basis.right.y * sEdge + basis.up.y * tEdge) * half,
    z: (basis.normal.z + basis.right.z * sEdge + basis.up.z * tEdge) * half,
  };
}

/**
 * Finds the unique local direction from `from` to an adjacent surface cell `to`,
 * plus the resulting arrival direction on `to.face` and whether an edge was wrapped.
 */
export function findAdjacentStep(
  gridSize: number,
  from: SurfaceCell,
  to: SurfaceCell
): { readonly leaveDir: LocalDir; readonly arriveDir: LocalDir; readonly wrapped: boolean } | null {
  for (const d of [0, 1, 2, 3] as const) {
    const res = stepSurface(gridSize, from, d);
    if (res.cell.face === to.face && res.cell.u === to.u && res.cell.v === to.v) {
      return { leaveDir: d, arriveDir: res.dir, wrapped: res.wrapped };
    }
  }
  return null;
}

export function cellsEqual(a: SurfaceCell, b: SurfaceCell): boolean {
  return a.face === b.face && a.u === b.u && a.v === b.v;
}
