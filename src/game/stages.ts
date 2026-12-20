import {
  assignGraphColors,
  cellKey,
  computeHeadDir,
  countPeelWaves,
  getEscapeRayCells,
  isMultiFaceArrow,
  verifyBoardSolvable,
} from './board';
import { PALETTE_COUNT } from './palette';
import { createRng } from './rng';
import { oppositeDir, stepSurface } from './surface';
import {
  ALL_FACES,
  ALL_LOCAL_DIRS,
  type LocalDir,
  type StageDefinition,
  type StageMeta,
  type SurfaceArrow,
  type SurfaceCell,
} from './types';

interface StageBlueprint {
  readonly id: number;
  readonly name: string;
  readonly gridSize: number;
  readonly minLen: number;
  readonly maxLen: number;
  readonly targetFill: number;
  readonly wrapBias: number;
  readonly turnBias: number;
  readonly rayBlockBias: number;
  readonly minMultiFaceArrows: number;
  readonly seed: number;
}

const HANDCRAFTED_BLUEPRINTS: readonly StageBlueprint[] = [
  {
    id: 1,
    name: '3×3 Warmup',
    gridSize: 3,
    minLen: 2,
    maxLen: 4,
    targetFill: 0.78,
    wrapBias: 1.4,
    turnBias: 1.5,
    rayBlockBias: 2.2,
    minMultiFaceArrows: 2,
    seed: 1013,
  },
  {
    id: 2,
    name: '3×3 Corner Wraps',
    gridSize: 3,
    minLen: 3,
    maxLen: 6,
    targetFill: 0.84,
    wrapBias: 3.4,
    turnBias: 2.0,
    rayBlockBias: 3.0,
    minMultiFaceArrows: 4,
    seed: 2029,
  },
  {
    id: 3,
    name: '4×4 First Weave',
    gridSize: 4,
    minLen: 3,
    maxLen: 6,
    targetFill: 0.82,
    wrapBias: 2.5,
    turnBias: 2.0,
    rayBlockBias: 3.2,
    minMultiFaceArrows: 5,
    seed: 3041,
  },
  {
    id: 4,
    name: '4×4 Tangled Ribbons',
    gridSize: 4,
    minLen: 4,
    maxLen: 8,
    targetFill: 0.85,
    wrapBias: 3.0,
    turnBias: 2.6,
    rayBlockBias: 3.6,
    minMultiFaceArrows: 7,
    seed: 4057,
  },
  {
    id: 5,
    name: '4×4 Crosslock',
    gridSize: 4,
    minLen: 3,
    maxLen: 7,
    targetFill: 0.87,
    wrapBias: 2.4,
    turnBias: 2.2,
    rayBlockBias: 4.5,
    minMultiFaceArrows: 6,
    seed: 5077,
  },
  {
    id: 6,
    name: '4×4 Spiral Weave',
    gridSize: 4,
    minLen: 5,
    maxLen: 10,
    targetFill: 0.86,
    wrapBias: 3.3,
    turnBias: 3.0,
    rayBlockBias: 3.8,
    minMultiFaceArrows: 7,
    seed: 6091,
  },
  {
    id: 7,
    name: '5×5 Dense Labyrinth',
    gridSize: 5,
    minLen: 3,
    maxLen: 8,
    targetFill: 0.86,
    wrapBias: 2.6,
    turnBias: 2.5,
    rayBlockBias: 4.0,
    minMultiFaceArrows: 8,
    seed: 7109,
  },
  {
    id: 8,
    name: '5×5 Edge-Wrap Madness',
    gridSize: 5,
    minLen: 5,
    maxLen: 11,
    targetFill: 0.87,
    wrapBias: 4.2,
    turnBias: 2.6,
    rayBlockBias: 3.8,
    minMultiFaceArrows: 10,
    seed: 8123,
  },
  {
    id: 9,
    name: '5×5 Long Snakes',
    gridSize: 5,
    minLen: 6,
    maxLen: 12,
    targetFill: 0.86,
    wrapBias: 3.4,
    turnBias: 3.1,
    rayBlockBias: 4.0,
    minMultiFaceArrows: 9,
    seed: 9137,
  },
  {
    id: 10,
    name: '5×5 Tight Interlock',
    gridSize: 5,
    minLen: 3,
    maxLen: 9,
    targetFill: 0.89,
    wrapBias: 3.0,
    turnBias: 2.7,
    rayBlockBias: 4.8,
    minMultiFaceArrows: 10,
    seed: 10151,
  },
  {
    id: 11,
    name: '6×6 Crazy Interlock',
    gridSize: 6,
    minLen: 4,
    maxLen: 10,
    targetFill: 0.86,
    wrapBias: 3.1,
    turnBias: 2.7,
    rayBlockBias: 4.4,
    minMultiFaceArrows: 12,
    seed: 11171,
  },
  {
    id: 12,
    name: '6×6 Ribbon Knot',
    gridSize: 6,
    minLen: 6,
    maxLen: 13,
    targetFill: 0.86,
    wrapBias: 3.8,
    turnBias: 3.2,
    rayBlockBias: 4.2,
    minMultiFaceArrows: 12,
    seed: 12197,
  },
  {
    id: 13,
    name: '6×6 Full Wrap',
    gridSize: 6,
    minLen: 4,
    maxLen: 12,
    targetFill: 0.89,
    wrapBias: 4.0,
    turnBias: 2.9,
    rayBlockBias: 4.6,
    minMultiFaceArrows: 14,
    seed: 13219,
  },
  {
    id: 14,
    name: '7×7 Master Tangle',
    gridSize: 7,
    minLen: 5,
    maxLen: 13,
    targetFill: 0.86,
    wrapBias: 3.5,
    turnBias: 3.0,
    rayBlockBias: 4.5,
    minMultiFaceArrows: 14,
    seed: 14243,
  },
  {
    id: 15,
    name: '7×7 Serpent Vault',
    gridSize: 7,
    minLen: 7,
    maxLen: 15,
    targetFill: 0.86,
    wrapBias: 4.1,
    turnBias: 3.4,
    rayBlockBias: 4.4,
    minMultiFaceArrows: 15,
    seed: 15269,
  },
  {
    id: 16,
    name: '8×8 Grand Cube',
    gridSize: 8,
    minLen: 5,
    maxLen: 14,
    targetFill: 0.86,
    wrapBias: 3.8,
    turnBias: 3.1,
    rayBlockBias: 4.6,
    minMultiFaceArrows: 16,
    seed: 16297,
  },
] as const;

export const HANDCRAFTED_STAGE_COUNT = HANDCRAFTED_BLUEPRINTS.length;

interface HeadCandidate {
  readonly head: SurfaceCell;
  readonly headDir: LocalDir;
  readonly rayCells: readonly SurfaceCell[];
  readonly rayKeys: readonly string[];
  readonly headKey: string;
  readonly neckCell: SurfaceCell;
  readonly neckKey: string;
  readonly neckWalkDir: LocalDir;
}

function buildAllHeadCandidates(gridSize: number): HeadCandidate[] {
  const list: HeadCandidate[] = [];
  for (const face of ALL_FACES) {
    for (let u = 0; u < gridSize; u++) {
      for (let v = 0; v < gridSize; v++) {
        const head: SurfaceCell = { face, u, v };
        const headKey = cellKey(head);
        for (const headDir of ALL_LOCAL_DIRS) {
          const rayCells = getEscapeRayCells(gridSize, head, headDir);
          const rayKeys = rayCells.map(cellKey);
          const backStep = stepSurface(gridSize, head, oppositeDir(headDir));
          list.push({
            head,
            headDir,
            rayCells,
            rayKeys,
            headKey,
            neckCell: backStep.cell,
            neckKey: cellKey(backStep.cell),
            neckWalkDir: backStep.dir,
          });
        }
      }
    }
  }
  return list;
}

function countFreeNeighbors(
  gridSize: number,
  cell: SurfaceCell,
  occupied: ReadonlySet<string>,
  inArrow: ReadonlySet<string>
): number {
  let count = 0;
  for (const d of ALL_LOCAL_DIRS) {
    const next = stepSurface(gridSize, cell, d).cell;
    const k = cellKey(next);
    if (!occupied.has(k) && !inArrow.has(k)) {
      count++;
    }
  }
  return count;
}

/**
 * Reverse-peel constructive generator:
 * Places arrows backwards in peel order so EVERY new arrow has a completely clear
 * escape ray at the time it is placed, while actively winding its body across cube
 * corners and through the escape rays of already-placed arrows!
 *
 * By induction, the resulting board is 100% guaranteed solvable with zero deadlocks.
 */
function generateReversePeelBoard(blueprint: StageBlueprint, seed: number): SurfaceArrow[] {
  const { gridSize, minLen, maxLen, targetFill, wrapBias, turnBias, rayBlockBias } = blueprint;
  const rng = createRng(seed);
  const totalCells = 6 * gridSize * gridSize;
  const targetCells = Math.floor(totalCells * targetFill);

  const candidates = buildAllHeadCandidates(gridSize);
  const occupied = new Set<string>();
  const escapeRayCounts = new Map<string, number>();
  const arrows: SurfaceArrow[] = [];

  const maxArrows = Math.floor(totalCells / 2);

  for (let iter = 0; iter < maxArrows && occupied.size < targetCells; iter++) {
    const fillRatio = occupied.size / totalCells;

    // Sample valid head candidates starting from a random cyclic offset
    const startIdx = Math.floor(rng() * candidates.length);
    const stride = 1;
    let bestCand: HeadCandidate | null = null;
    let bestCandScore = -Infinity;
    let validSampled = 0;
    const sampleBudget = fillRatio < 0.65 ? 72 : 120;

    for (let step = 0; step < candidates.length; step++) {
      const idx = (startIdx + step * stride) % candidates.length;
      const cand = candidates[idx]!;
      if (occupied.has(cand.headKey) || occupied.has(cand.neckKey)) continue;

      // Must have zero occupied cells along its straight escape ray!
      let rayClear = true;
      for (const rk of cand.rayKeys) {
        if (occupied.has(rk)) {
          rayClear = false;
          break;
        }
      }
      if (!rayClear) continue;

      validSampled++;

      // Score candidate head
      let score = rng() * 2.4;

      // Early on, prefer interior heads so their escape rays traverse the face for later locks
      if (fillRatio < 0.55) {
        score += Math.min(cand.rayKeys.length, gridSize - 1) * 0.9;
      } else {
        // Later on, any valid head works; mild preference for shorter rays that stay clear
        score += (gridSize - cand.rayKeys.length) * 0.25;
      }

      // Strongly reward starting on or blocking existing escape rays!
      const headRayHits = escapeRayCounts.get(cand.headKey) ?? 0;
      const neckRayHits = escapeRayCounts.get(cand.neckKey) ?? 0;
      if (headRayHits > 0) score += rayBlockBias * 0.85;
      if (neckRayHits > 0) score += rayBlockBias * 0.95;

      // Reward edge-wrapping right across the neck!
      if (cand.head.face !== cand.neckCell.face) {
        score += wrapBias * 0.5;
      }

      if (score > bestCandScore) {
        bestCandScore = score;
        bestCand = cand;
      }

      if (validSampled >= sampleBudget) break;
    }

    if (!bestCand) break;

    const selfRaySet = new Set<string>(bestCand.rayKeys);
    const effectiveMinLen = fillRatio > 0.72 ? 2 : minLen;
    const lenSpan = Math.max(1, maxLen - effectiveMinLen + 1);
    const targetLen = effectiveMinLen + Math.floor(rng() * lenSpan);

    // Grow backwards from head -> neck -> ... -> tail
    const backPath: SurfaceCell[] = [bestCand.head, bestCand.neckCell];
    const inArrow = new Set<string>([bestCand.headKey, bestCand.neckKey]);
    let prevWalkDir: LocalDir = bestCand.neckWalkDir;
    let straightRun = 1;
    let hasWrapped = bestCand.head.face !== bestCand.neckCell.face;

    while (backPath.length < targetLen) {
      const cur = backPath[backPath.length - 1]!;
      let bestStep: { cell: SurfaceCell; dir: LocalDir; wrapped: boolean; key: string } | null =
        null;
      let bestScore = -Infinity;

      for (const d of ALL_LOCAL_DIRS) {
        const res = stepSurface(gridSize, cur, d);
        const k = cellKey(res.cell);
        if (occupied.has(k) || inArrow.has(k) || selfRaySet.has(k)) continue;

        let score = rng() * 1.5;

        // Cross already-placed arrows' escape rays to lock them!
        const rayHits = escapeRayCounts.get(k) ?? 0;
        if (rayHits > 0) {
          score += rayBlockBias * Math.min(rayHits, 3);
        }

        // Wrap across 90-degree cube edges onto adjacent faces
        if (res.wrapped) {
          score += wrapBias + (hasWrapped ? 0 : 1.1);
        }

        // Encourage winding bends rather than rigid straight bars
        if (d !== prevWalkDir) {
          score += turnBias;
        } else if (straightRun >= 2) {
          score -= 1.4;
        }

        // Mild Warnsdorff packing heuristic so we leave fewer 1-cell stranded pockets
        const freeDeg = countFreeNeighbors(gridSize, res.cell, occupied, inArrow);
        score += (4 - freeDeg) * 0.4;

        if (score > bestScore) {
          bestScore = score;
          bestStep = { cell: res.cell, dir: res.dir, wrapped: res.wrapped, key: k };
        }
      }

      if (!bestStep) break;

      if (bestStep.dir === prevWalkDir && !bestStep.wrapped) {
        straightRun++;
      } else {
        straightRun = 1;
      }
      if (bestStep.wrapped) hasWrapped = true;

      backPath.push(bestStep.cell);
      inArrow.add(bestStep.key);
      prevWalkDir = bestStep.dir;
    }

    // Reverse backPath so cells[0] = tail, cells[len-1] = head
    const cells = backPath.reverse();
    const verifiedHeadDir = computeHeadDir(gridSize, cells);

    for (const c of cells) {
      occupied.add(cellKey(c));
    }
    for (const rk of bestCand.rayKeys) {
      escapeRayCounts.set(rk, (escapeRayCounts.get(rk) ?? 0) + 1);
    }

    arrows.push({
      id: arrows.length + 1,
      cells,
      headDir: verifiedHeadDir,
      colorIndex: 0,
    });
  }

  return assignGraphColors(gridSize, arrows, PALETTE_COUNT, blueprint.id % PALETTE_COUNT);
}

function buildStageFromBlueprint(blueprint: StageBlueprint, isEndless: boolean): StageDefinition {
  const totalCells = 6 * blueprint.gridSize * blueprint.gridSize;
  let bestArrows: SurfaceArrow[] | null = null;
  let bestQuality = -Infinity;

  for (let attempt = 0; attempt < 8; attempt++) {
    const attemptSeed = (blueprint.seed + attempt * 7919) >>> 0;
    const arrows = generateReversePeelBoard(blueprint, attemptSeed);
    if (arrows.length === 0) continue;
    if (!verifyBoardSolvable(blueprint.gridSize, arrows)) continue;

    let covered = 0;
    let multiFaceCount = 0;
    for (const a of arrows) {
      covered += a.cells.length;
      if (isMultiFaceArrow(a)) multiFaceCount++;
    }
    const fillRatio = covered / totalCells;
    const waves = countPeelWaves(blueprint.gridSize, arrows);

    const quality = fillRatio * 100 + waves * 4 + Math.min(multiFaceCount, 20) * 1.5;
    if (quality > bestQuality) {
      bestQuality = quality;
      bestArrows = arrows;
    }

    if (
      fillRatio >= blueprint.targetFill - 0.04 &&
      multiFaceCount >= blueprint.minMultiFaceArrows &&
      waves >= 3
    ) {
      break;
    }
  }

  if (!bestArrows || !verifyBoardSolvable(blueprint.gridSize, bestArrows)) {
    throw new Error(`Failed to generate solvable stage ${blueprint.id} (${blueprint.name})`);
  }

  return {
    id: blueprint.id,
    name: blueprint.name,
    gridSize: blueprint.gridSize,
    isEndless,
    arrows: bestArrows,
  };
}

const ENDLESS_STYLES = [
  { label: 'Interlock', gridSize: 5, minLen: 4, maxLen: 10, wrapBias: 3.4, turnBias: 2.8, rayBlockBias: 4.3 },
  { label: 'Edge Weave', gridSize: 6, minLen: 5, maxLen: 12, wrapBias: 4.2, turnBias: 3.0, rayBlockBias: 4.4 },
  { label: 'Serpent Knot', gridSize: 7, minLen: 6, maxLen: 14, wrapBias: 3.8, turnBias: 3.3, rayBlockBias: 4.5 },
  { label: 'Labyrinth', gridSize: 5, minLen: 3, maxLen: 9, wrapBias: 2.8, turnBias: 2.9, rayBlockBias: 4.8 },
  { label: 'Full Wrap', gridSize: 6, minLen: 4, maxLen: 13, wrapBias: 4.4, turnBias: 2.7, rayBlockBias: 4.5 },
  { label: 'Grand Tangle', gridSize: 7, minLen: 5, maxLen: 15, wrapBias: 4.0, turnBias: 3.2, rayBlockBias: 4.6 },
] as const;

const stageCache = new Map<number, StageDefinition>();

export function getStageDefinition(stageId: number): StageDefinition {
  const safeId = Math.max(1, Math.floor(stageId));
  const cached = stageCache.get(safeId);
  if (cached) return cached;

  let def: StageDefinition;
  if (safeId <= HANDCRAFTED_STAGE_COUNT) {
    const bp = HANDCRAFTED_BLUEPRINTS[safeId - 1]!;
    def = buildStageFromBlueprint(bp, false);
  } else {
    const endlessIndex = safeId - HANDCRAFTED_STAGE_COUNT;
    const style = ENDLESS_STYLES[(endlessIndex - 1) % ENDLESS_STYLES.length]!;
    const bp: StageBlueprint = {
      id: safeId,
      name: `Endless #${endlessIndex} · ${style.gridSize}×${style.gridSize} ${style.label}`,
      gridSize: style.gridSize,
      minLen: style.minLen,
      maxLen: style.maxLen,
      targetFill: 0.86,
      wrapBias: style.wrapBias,
      turnBias: style.turnBias,
      rayBlockBias: style.rayBlockBias,
      minMultiFaceArrows: 8,
      seed: (safeId * 2654435761) >>> 0,
    };
    def = buildStageFromBlueprint(bp, true);
  }

  stageCache.set(safeId, def);
  return def;
}

export function listHandcraftedStages(): StageMeta[] {
  return HANDCRAFTED_BLUEPRINTS.map((bp) => {
    const def = getStageDefinition(bp.id);
    return {
      id: def.id,
      name: def.name,
      gridSize: def.gridSize,
      arrowCount: def.arrows.length,
      isEndless: false,
    };
  });
}
