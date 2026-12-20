import { findAdjacentStep, LOCAL_DIR_DELTAS, stepSurface } from './surface';
import {
  ALL_LOCAL_DIRS,
  type EscapeRayResult,
  type LocalDir,
  type SurfaceArrow,
  type SurfaceCell,
} from './types';

export function cellKey(cell: SurfaceCell): string {
  return `${cell.face}:${cell.u}:${cell.v}`;
}

export function cellIndex(gridSize: number, cell: SurfaceCell): number {
  return (cell.face * gridSize + cell.u) * gridSize + cell.v;
}

export function buildOccupancyMap(arrows: readonly SurfaceArrow[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const arrow of arrows) {
    for (const cell of arrow.cells) {
      map.set(cellKey(cell), arrow.id);
    }
  }
  return map;
}

/**
 * Computes the exact local direction at the arrow's head cell pointing away from
 * `cells[len - 2]` through `cells[len - 1]`.
 */
export function computeHeadDir(gridSize: number, cells: readonly SurfaceCell[]): LocalDir {
  if (cells.length < 2) {
    throw new Error('Arrow must have at least 2 cells');
  }
  const prev = cells[cells.length - 2]!;
  const head = cells[cells.length - 1]!;
  const step = findAdjacentStep(gridSize, prev, head);
  if (!step) {
    throw new Error(
      `Arrow neck (${prev.face}:${prev.u},${prev.v}) and head (${head.face}:${head.u},${head.v}) are not surface-adjacent`
    );
  }
  return step.arriveDir;
}

/**
 * Validates arrow structural invariants (returns null if valid, or a descriptive error string).
 */
export function validateArrow(gridSize: number, arrow: SurfaceArrow): string | null {
  if (arrow.cells.length < 2) {
    return `Arrow ${arrow.id} has fewer than 2 cells (${arrow.cells.length})`;
  }
  const seen = new Set<string>();
  for (let i = 0; i < arrow.cells.length; i++) {
    const c = arrow.cells[i]!;
    if (
      c.face < 0 ||
      c.face > 5 ||
      !Number.isInteger(c.u) ||
      !Number.isInteger(c.v) ||
      c.u < 0 ||
      c.u >= gridSize ||
      c.v < 0 ||
      c.v >= gridSize
    ) {
      return `Arrow ${arrow.id} cell[${i}] out of bounds: (${c.face},${c.u},${c.v})`;
    }
    const k = cellKey(c);
    if (seen.has(k)) {
      return `Arrow ${arrow.id} self-overlaps at ${k}`;
    }
    seen.add(k);
    if (i > 0) {
      const prev = arrow.cells[i - 1]!;
      const adj = findAdjacentStep(gridSize, prev, c);
      if (!adj) {
        return `Arrow ${arrow.id} non-adjacent segment ${i - 1} -> ${i}`;
      }
    }
  }
  const expectedDir = computeHeadDir(gridSize, arrow.cells);
  if (arrow.headDir !== expectedDir) {
    return `Arrow ${arrow.id} headDir=${arrow.headDir} does not match expected ${expectedDir}`;
  }
  return null;
}

/**
 * Lists all grid cells strictly ahead of `head` along `headDir` on `head.face`
 * up to the face boundary.
 */
export function getEscapeRayCells(
  gridSize: number,
  head: SurfaceCell,
  headDir: LocalDir
): SurfaceCell[] {
  const [du, dv] = LOCAL_DIR_DELTAS[headDir]!;
  const ray: SurfaceCell[] = [];
  let u = head.u + du;
  let v = head.v + dv;
  while (u >= 0 && u < gridSize && v >= 0 && v < gridSize) {
    ray.push({ face: head.face, u, v });
    u += du;
    v += dv;
  }
  return ray;
}

/**
 * Casts an arrow's straight escape ray on `head.face` along `headDir`.
 * Any occupied cell along the ray (including an earlier body cell of the SAME arrow)
 * blocks escape.
 */
export function castArrowEscape(
  gridSize: number,
  arrows: readonly SurfaceArrow[],
  arrowId: number,
  occupancy?: ReadonlyMap<string, number>
): EscapeRayResult {
  const arrow = arrows.find((a) => a.id === arrowId);
  if (!arrow) {
    throw new Error(`Arrow ${arrowId} not found`);
  }
  const occ = occupancy ?? buildOccupancyMap(arrows);
  return castArrowEscapeDirect(gridSize, arrow, occ);
}

export function castArrowEscapeDirect(
  gridSize: number,
  arrow: SurfaceArrow,
  occupancy: ReadonlyMap<string, number>
): EscapeRayResult {
  const head = arrow.cells[arrow.cells.length - 1]!;
  const [du, dv] = LOCAL_DIR_DELTAS[arrow.headDir]!;
  let u = head.u + du;
  let v = head.v + dv;
  let freeSteps = 0;

  while (u >= 0 && u < gridSize && v >= 0 && v < gridSize) {
    const blockerId = occupancy.get(`${head.face}:${u}:${v}`);
    if (blockerId !== undefined) {
      return {
        clear: false,
        blockerId,
        hitCell: { face: head.face, u, v },
        freeSteps,
      };
    }
    freeSteps++;
    u += du;
    v += dv;
  }

  return { clear: true, freeSteps };
}

export function listClearableArrows(
  gridSize: number,
  arrows: readonly SurfaceArrow[]
): SurfaceArrow[] {
  const occ = new Int32Array(6 * gridSize * gridSize);
  for (const arrow of arrows) {
    for (const cell of arrow.cells) {
      occ[cellIndex(gridSize, cell)] = arrow.id;
    }
  }
  const clearable: SurfaceArrow[] = [];
  for (const arrow of arrows) {
    if (isRayClearFast(gridSize, arrow, occ)) {
      clearable.push(arrow);
    }
  }
  return clearable;
}

export function countInitialFreeArrows(
  gridSize: number,
  arrows: readonly SurfaceArrow[]
): number {
  return listClearableArrows(gridSize, arrows).length;
}

function isRayClearFast(gridSize: number, arrow: SurfaceArrow, occ: Int32Array): boolean {
  const head = arrow.cells[arrow.cells.length - 1]!;
  const [du, dv] = LOCAL_DIR_DELTAS[arrow.headDir]!;
  const faceOffset = head.face * gridSize * gridSize;
  let u = head.u + du;
  let v = head.v + dv;
  while (u >= 0 && u < gridSize && v >= 0 && v < gridSize) {
    if (occ[faceOffset + u * gridSize + v] !== 0) {
      return false;
    }
    u += du;
    v += dv;
  }
  return true;
}

/**
 * Exact confluent peel solver: because removing a clear arrow only frees cells,
 * greedy peeling finds a valid peel order iff the board is solvable.
 */
export function solvePeelOrder(
  gridSize: number,
  arrows: readonly SurfaceArrow[]
): number[] | null {
  const totalCells = 6 * gridSize * gridSize;
  const occ = new Int32Array(totalCells);
  const sorted = [...arrows].sort((a, b) => a.id - b.id);
  const active = new Uint8Array(sorted.length);

  for (let i = 0; i < sorted.length; i++) {
    const arrow = sorted[i]!;
    active[i] = 1;
    for (const cell of arrow.cells) {
      const idx = cellIndex(gridSize, cell);
      if (occ[idx] !== 0) {
        // Overlapping cells are invalid boards
        return null;
      }
      occ[idx] = arrow.id;
    }
  }

  const order: number[] = [];
  let remainingCount = sorted.length;
  while (remainingCount > 0) {
    let progressed = false;
    for (let i = 0; i < sorted.length; i++) {
      if (active[i] === 0) continue;
      const arrow = sorted[i]!;
      if (isRayClearFast(gridSize, arrow, occ)) {
        order.push(arrow.id);
        active[i] = 0;
        remainingCount--;
        for (const cell of arrow.cells) {
          occ[cellIndex(gridSize, cell)] = 0;
        }
        progressed = true;
      }
    }
    if (!progressed) {
      return null;
    }
  }

  return order;
}

export function verifyBoardSolvable(gridSize: number, arrows: readonly SurfaceArrow[]): boolean {
  return solvePeelOrder(gridSize, arrows) !== null;
}

/**
 * Counts how many simultaneous peel waves are needed to empty the board
 * (higher wave count = deeper interlocking dependency chain).
 */
export function countPeelWaves(gridSize: number, arrows: readonly SurfaceArrow[]): number {
  const totalCells = 6 * gridSize * gridSize;
  const occ = new Int32Array(totalCells);
  const active = new Uint8Array(arrows.length);

  for (let i = 0; i < arrows.length; i++) {
    const arrow = arrows[i]!;
    active[i] = 1;
    for (const cell of arrow.cells) {
      const idx = cellIndex(gridSize, cell);
      if (occ[idx] !== 0) return -1;
      occ[idx] = arrow.id;
    }
  }

  let remainingCount = arrows.length;
  let waves = 0;
  const waveIndices: number[] = [];

  while (remainingCount > 0) {
    waveIndices.length = 0;
    for (let i = 0; i < arrows.length; i++) {
      if (active[i] === 0) continue;
      if (isRayClearFast(gridSize, arrows[i]!, occ)) {
        waveIndices.push(i);
      }
    }
    if (waveIndices.length === 0) return -1;
    waves++;
    for (const i of waveIndices) {
      active[i] = 0;
      remainingCount--;
      for (const cell of arrows[i]!.cells) {
        occ[cellIndex(gridSize, cell)] = 0;
      }
    }
  }
  return waves;
}

export function isMultiFaceArrow(arrow: SurfaceArrow): boolean {
  if (arrow.cells.length < 2) return false;
  const firstFace = arrow.cells[0]!.face;
  for (let i = 1; i < arrow.cells.length; i++) {
    if (arrow.cells[i]!.face !== firstFace) return true;
  }
  return false;
}

/**
 * Greedy surface graph coloring so orthogonally touching arrows (including across
 * 90-degree cube edges!) pick distinct enamel colors and stay effortlessly readable.
 */
export function assignGraphColors(
  gridSize: number,
  arrows: readonly SurfaceArrow[],
  paletteCount: number,
  seedOffset = 0
): SurfaceArrow[] {
  const occ = buildOccupancyMap(arrows);
  const orthoAdj = new Map<number, Set<number>>();
  const diagAdj = new Map<number, Set<number>>();

  for (const arrow of arrows) {
    orthoAdj.set(arrow.id, new Set<number>());
    diagAdj.set(arrow.id, new Set<number>());
  }

  for (const arrow of arrows) {
    const oSet = orthoAdj.get(arrow.id)!;
    const dSet = diagAdj.get(arrow.id)!;
    for (const cell of arrow.cells) {
      for (const d of ALL_LOCAL_DIRS) {
        const next = stepSurface(gridSize, cell, d).cell;
        const neighborId = occ.get(cellKey(next));
        if (neighborId !== undefined && neighborId !== arrow.id) {
          oSet.add(neighborId);
        }
      }
      // Same-face diagonal neighbors as soft separation preference
      for (const [du, dv] of [
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ] as const) {
        const nu = cell.u + du;
        const nv = cell.v + dv;
        if (nu >= 0 && nu < gridSize && nv >= 0 && nv < gridSize) {
          const neighborId = occ.get(`${cell.face}:${nu}:${nv}`);
          if (neighborId !== undefined && neighborId !== arrow.id && !oSet.has(neighborId)) {
            dSet.add(neighborId);
          }
        }
      }
    }
  }

  // Order arrows by highest orthogonal degree first for clean coloring
  const ordered = [...arrows].sort((a, b) => {
    const degDiff = (orthoAdj.get(b.id)?.size ?? 0) - (orthoAdj.get(a.id)?.size ?? 0);
    if (degDiff !== 0) return degDiff;
    return b.cells.length - a.cells.length || a.id - b.id;
  });

  const assigned = new Map<number, number>();
  const colorCounts = new Array<number>(paletteCount).fill(0);

  for (const arrow of ordered) {
    const orthoUsed = new Set<number>();
    const diagUsed = new Set<number>();
    for (const nId of orthoAdj.get(arrow.id)!) {
      const c = assigned.get(nId);
      if (c !== undefined) orthoUsed.add(c);
    }
    for (const nId of diagAdj.get(arrow.id)!) {
      const c = assigned.get(nId);
      if (c !== undefined) diagUsed.add(c);
    }

    let bestColor = 0;
    let bestScore = Infinity;
    for (let i = 0; i < paletteCount; i++) {
      const color = (i + seedOffset) % paletteCount;
      const orthoPenalty = orthoUsed.has(color) ? 1000 : 0;
      const diagPenalty = diagUsed.has(color) ? 40 : 0;
      const balancePenalty = colorCounts[color]! * 3;
      const score = orthoPenalty + diagPenalty + balancePenalty;
      if (score < bestScore) {
        bestScore = score;
        bestColor = color;
      }
    }
    assigned.set(arrow.id, bestColor);
    colorCounts[bestColor] = colorCounts[bestColor]! + 1;
  }

  return arrows.map((arrow) => ({
    ...arrow,
    colorIndex: assigned.get(arrow.id) ?? 0,
  }));
}
