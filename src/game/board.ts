import {
  DIR_VECTORS,
  type CubeCell,
  type GridBounds,
  type RayCastResult,
} from './types';

export function cellKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function computeBounds(cubes: Iterable<CubeCell>): GridBounds | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let count = 0;

  for (const c of cubes) {
    count++;
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
    if (c.z < minZ) minZ = c.z;
    if (c.z > maxZ) maxZ = c.z;
  }

  if (count === 0) return null;
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

export function indexCubesByPos(cubes: Iterable<CubeCell>): Map<string, CubeCell> {
  const map = new Map<string, CubeCell>();
  for (const cube of cubes) {
    map.set(cellKey(cube.x, cube.y, cube.z), cube);
  }
  return map;
}

/**
 * Checks every integer grid cell strictly along `cube.dir` up to `bounds`.
 * Returns `{ clear: true }` if no cube lies along the launch ray, or details
 * about the nearest blocking cube along that ray.
 */
export function castCubeRay(
  cubesByPos: ReadonlyMap<string, CubeCell>,
  bounds: GridBounds,
  cube: CubeCell
): RayCastResult {
  const [dx, dy, dz] = DIR_VECTORS[cube.dir];
  let cx = cube.x + dx;
  let cy = cube.y + dy;
  let cz = cube.z + dz;
  let distance = 1;

  while (
    cx >= bounds.minX &&
    cx <= bounds.maxX &&
    cy >= bounds.minY &&
    cy <= bounds.maxY &&
    cz >= bounds.minZ &&
    cz <= bounds.maxZ
  ) {
    const blocker = cubesByPos.get(cellKey(cx, cy, cz));
    if (blocker) {
      return {
        clear: false,
        blockerId: blocker.id,
        blockerPos: { x: blocker.x, y: blocker.y, z: blocker.z },
        distance,
      };
    }
    cx += dx;
    cy += dy;
    cz += dz;
    distance++;
  }

  return { clear: true };
}

/**
 * Convenience raycast for standalone cube collections (e.g., tests or hints).
 */
export function castCubeRayInList(
  cubes: readonly CubeCell[],
  cubeId: number
): RayCastResult | null {
  const bounds = computeBounds(cubes);
  if (!bounds) return null;
  const byPos = indexCubesByPos(cubes);
  const target = cubes.find((c) => c.id === cubeId);
  if (!target) return null;
  return castCubeRay(byPos, bounds, target);
}

/**
 * Returns all cubes whose ray to infinity is currently unobstructed,
 * sorted deterministically by ascending `id`.
 */
export function findClearableCubes(cubes: Iterable<CubeCell>): CubeCell[] {
  const list = Array.isArray(cubes) ? (cubes as CubeCell[]) : Array.from(cubes);
  const bounds = computeBounds(list);
  if (!bounds) return [];
  const byPos = indexCubesByPos(list);
  const clearable: CubeCell[] = [];

  for (const cube of list) {
    if (castCubeRay(byPos, bounds, cube).clear) {
      clearable.push(cube);
    }
  }

  clearable.sort((a, b) => a.id - b.id);
  return clearable;
}

/**
 * Exact deterministic greedy peel solver for 3D Tap-Away.
 *
 * Because removing a cube strictly unblocks other rays (monotonicity / confluence),
 * greedily peeling all currently clearable cubes is exact: a peel order clearing the
 * entire board exists if and only if greedy peeling clears every cube.
 *
 * Returns the peel order of cube IDs if solvable, or `null` if deadlocked.
 */
export function solvePeelOrder(cubes: readonly CubeCell[]): number[] | null {
  if (cubes.length === 0) return [];
  const bounds = computeBounds(cubes);
  if (!bounds) return [];

  const remaining = new Map<string, CubeCell>();
  for (const cube of cubes) {
    const key = cellKey(cube.x, cube.y, cube.z);
    if (remaining.has(key)) {
      throw new Error(`Duplicate cube coordinate at (${cube.x}, ${cube.y}, ${cube.z})`);
    }
    remaining.set(key, cube);
  }

  const order: number[] = [];

  while (remaining.size > 0) {
    const wave: CubeCell[] = [];
    for (const cube of remaining.values()) {
      if (castCubeRay(remaining, bounds, cube).clear) {
        wave.push(cube);
      }
    }

    if (wave.length === 0) {
      return null;
    }

    wave.sort((a, b) => a.id - b.id);
    for (const cube of wave) {
      remaining.delete(cellKey(cube.x, cube.y, cube.z));
      order.push(cube.id);
    }
  }

  return order;
}

/**
 * Provable 0-booster solvability check.
 * Returns `true` iff every cube on the board can be cleared without boosters.
 */
export function verifyBoardSolvable(cubes: readonly CubeCell[]): boolean {
  return solvePeelOrder(cubes) !== null;
}
