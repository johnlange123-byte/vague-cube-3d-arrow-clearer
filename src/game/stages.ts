import {
  assignGraphColors,
  cellIndex,
  computeHeadDir,
  countInitialFreeArrows,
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
  type FaceId,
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
  readonly lenSkew: number;
  readonly targetFill: number;
  readonly wrapBias: number;
  readonly turnBias: number;
  readonly rayBlockBias: number;
  readonly zeroRayPenalty: number;
  readonly candidatesCount: number;
  readonly seed: number;
}

const HANDCRAFTED_BLUEPRINTS: readonly StageBlueprint[] = [
  {
    id: 1,
    name: '4×4 Warmup Tangle',
    gridSize: 4,
    minLen: 3,
    maxLen: 5,
    lenSkew: 1.3,
    targetFill: 0.91,
    wrapBias: 2.8,
    turnBias: 2.2,
    rayBlockBias: 3.4,
    zeroRayPenalty: 14,
    candidatesCount: 5,
    seed: 1013,
  },
  {
    id: 2,
    name: '5×5 Crosslock',
    gridSize: 5,
    minLen: 3,
    maxLen: 6,
    lenSkew: 1.35,
    targetFill: 0.92,
    wrapBias: 3.2,
    turnBias: 2.4,
    rayBlockBias: 4.2,
    zeroRayPenalty: 20,
    candidatesCount: 5,
    seed: 2029,
  },
  {
    id: 3,
    name: '5×5 Edge Snare',
    gridSize: 5,
    minLen: 3,
    maxLen: 7,
    lenSkew: 1.4,
    targetFill: 0.93,
    wrapBias: 4.0,
    turnBias: 2.5,
    rayBlockBias: 4.5,
    zeroRayPenalty: 22,
    candidatesCount: 5,
    seed: 3041,
  },
  {
    id: 4,
    name: '5×5 Switchback',
    gridSize: 5,
    minLen: 3,
    maxLen: 7,
    lenSkew: 1.25,
    targetFill: 0.94,
    wrapBias: 3.6,
    turnBias: 3.1,
    rayBlockBias: 4.8,
    zeroRayPenalty: 24,
    candidatesCount: 5,
    seed: 4057,
  },
  {
    id: 5,
    name: '6×6 Chokepoint',
    gridSize: 6,
    minLen: 3,
    maxLen: 7,
    lenSkew: 1.35,
    targetFill: 0.93,
    wrapBias: 3.5,
    turnBias: 2.8,
    rayBlockBias: 5.2,
    zeroRayPenalty: 26,
    candidatesCount: 5,
    seed: 5077,
  },
  {
    id: 6,
    name: '6×6 Ribbon Knot',
    gridSize: 6,
    minLen: 3,
    maxLen: 8,
    lenSkew: 1.4,
    targetFill: 0.94,
    wrapBias: 4.2,
    turnBias: 3.2,
    rayBlockBias: 5.4,
    zeroRayPenalty: 26,
    candidatesCount: 5,
    seed: 6091,
  },
  {
    id: 7,
    name: '6×6 Six-Face Lock',
    gridSize: 6,
    minLen: 3,
    maxLen: 7,
    lenSkew: 1.4,
    targetFill: 0.95,
    wrapBias: 4.5,
    turnBias: 2.9,
    rayBlockBias: 5.6,
    zeroRayPenalty: 28,
    candidatesCount: 5,
    seed: 7109,
  },
  {
    id: 8,
    name: '6×6 Deep Weave',
    gridSize: 6,
    minLen: 3,
    maxLen: 8,
    lenSkew: 1.3,
    targetFill: 0.95,
    wrapBias: 4.0,
    turnBias: 3.3,
    rayBlockBias: 5.8,
    zeroRayPenalty: 28,
    candidatesCount: 5,
    seed: 8123,
  },
  {
    id: 9,
    name: '7×7 Winding Vault',
    gridSize: 7,
    minLen: 3,
    maxLen: 8,
    lenSkew: 1.35,
    targetFill: 0.93,
    wrapBias: 3.8,
    turnBias: 3.0,
    rayBlockBias: 5.5,
    zeroRayPenalty: 28,
    candidatesCount: 5,
    seed: 9137,
  },
  {
    id: 10,
    name: '7×7 Corner Maze',
    gridSize: 7,
    minLen: 3,
    maxLen: 8,
    lenSkew: 1.4,
    targetFill: 0.94,
    wrapBias: 4.4,
    turnBias: 3.2,
    rayBlockBias: 5.8,
    zeroRayPenalty: 28,
    candidatesCount: 5,
    seed: 10151,
  },
  {
    id: 11,
    name: '7×7 Serpent Lock',
    gridSize: 7,
    minLen: 3,
    maxLen: 9,
    lenSkew: 1.35,
    targetFill: 0.95,
    wrapBias: 4.2,
    turnBias: 3.4,
    rayBlockBias: 6.0,
    zeroRayPenalty: 30,
    candidatesCount: 5,
    seed: 11171,
  },
  {
    id: 12,
    name: '8×8 Mindbender',
    gridSize: 8,
    minLen: 3,
    maxLen: 8,
    lenSkew: 1.4,
    targetFill: 0.93,
    wrapBias: 4.0,
    turnBias: 3.1,
    rayBlockBias: 5.8,
    zeroRayPenalty: 30,
    candidatesCount: 5,
    seed: 12197,
  },
  {
    id: 13,
    name: '8×8 Iron Tangle',
    gridSize: 8,
    minLen: 3,
    maxLen: 9,
    lenSkew: 1.4,
    targetFill: 0.94,
    wrapBias: 4.4,
    turnBias: 3.3,
    rayBlockBias: 6.0,
    zeroRayPenalty: 30,
    candidatesCount: 5,
    seed: 13219,
  },
  {
    id: 14,
    name: '8×8 Grand Knot',
    gridSize: 8,
    minLen: 3,
    maxLen: 9,
    lenSkew: 1.35,
    targetFill: 0.95,
    wrapBias: 4.6,
    turnBias: 3.5,
    rayBlockBias: 6.2,
    zeroRayPenalty: 32,
    candidatesCount: 5,
    seed: 14243,
  },
  {
    id: 15,
    name: '9×9 Master Cube',
    gridSize: 9,
    minLen: 3,
    maxLen: 9,
    lenSkew: 1.4,
    targetFill: 0.94,
    wrapBias: 4.4,
    turnBias: 3.3,
    rayBlockBias: 6.0,
    zeroRayPenalty: 32,
    candidatesCount: 4,
    seed: 15269,
  },
  {
    id: 16,
    name: '10×10 Apex Cube',
    gridSize: 10,
    minLen: 3,
    maxLen: 9,
    lenSkew: 1.4,
    targetFill: 0.94,
    wrapBias: 4.5,
    turnBias: 3.4,
    rayBlockBias: 6.2,
    zeroRayPenalty: 32,
    candidatesCount: 4,
    seed: 16297,
  },
] as const;

export const HANDCRAFTED_STAGE_COUNT = HANDCRAFTED_BLUEPRINTS.length;

interface FastHeadCandidate {
  readonly headIdx: number;
  readonly headFace: FaceId;
  readonly headDir: LocalDir;
  readonly neckIdx: number;
  readonly neckFace: FaceId;
  readonly neckWalkDir: LocalDir;
  readonly rayIndices: Int32Array;
}

interface GridTopology {
  readonly gridSize: number;
  readonly totalCells: number;
  readonly cells: readonly SurfaceCell[];
  readonly stepNextCell: Int32Array;
  readonly stepNextDir: Uint8Array;
  readonly stepWrapped: Uint8Array;
  readonly candidates: readonly FastHeadCandidate[];
}

const topologyCache = new Map<number, GridTopology>();

function getGridTopology(gridSize: number): GridTopology {
  const cached = topologyCache.get(gridSize);
  if (cached) return cached;

  const totalCells = 6 * gridSize * gridSize;
  const cells: SurfaceCell[] = new Array<SurfaceCell>(totalCells);
  const stepNextCell = new Int32Array(totalCells * 4);
  const stepNextDir = new Uint8Array(totalCells * 4);
  const stepWrapped = new Uint8Array(totalCells * 4);
  const candidates: FastHeadCandidate[] = [];

  for (const face of ALL_FACES) {
    for (let u = 0; u < gridSize; u++) {
      for (let v = 0; v < gridSize; v++) {
        const cell: SurfaceCell = { face, u, v };
        const idx = cellIndex(gridSize, cell);
        cells[idx] = cell;

        for (const dir of ALL_LOCAL_DIRS) {
          const res = stepSurface(gridSize, cell, dir);
          const nextIdx = cellIndex(gridSize, res.cell);
          const slot = idx * 4 + dir;
          stepNextCell[slot] = nextIdx;
          stepNextDir[slot] = res.dir;
          stepWrapped[slot] = res.wrapped ? 1 : 0;

          const rayCells = getEscapeRayCells(gridSize, cell, dir);
          const rayIndices = new Int32Array(rayCells.length);
          for (let r = 0; r < rayCells.length; r++) {
            rayIndices[r] = cellIndex(gridSize, rayCells[r]!);
          }

          const backStep = stepSurface(gridSize, cell, oppositeDir(dir));
          const neckIdx = cellIndex(gridSize, backStep.cell);
          candidates.push({
            headIdx: idx,
            headFace: face,
            headDir: dir,
            neckIdx,
            neckFace: backStep.cell.face,
            neckWalkDir: backStep.dir,
            rayIndices,
          });
        }
      }
    }
  }

  const topo: GridTopology = {
    gridSize,
    totalCells,
    cells,
    stepNextCell,
    stepNextDir,
    stepWrapped,
    candidates,
  };
  topologyCache.set(gridSize, topo);
  return topo;
}

/**
 * High-speed chokepoint reverse-peel constructive generator:
 * Places arrows backwards in peel order using live unblockedRayHeat and totalRayHeat
 * typed arrays so every newly placed arrow actively hunts down and locks still-unblocked
 * arrows across faces, producing tight entry sets (2-8 free arrows) and deep peel waves
 * while guaranteeing 100% solvability by construction.
 */
function generateReversePeelBoard(blueprint: StageBlueprint, seed: number): SurfaceArrow[] {
  const {
    gridSize,
    minLen,
    maxLen,
    lenSkew,
    targetFill,
    wrapBias,
    turnBias,
    rayBlockBias,
    zeroRayPenalty,
  } = blueprint;

  const topo = getGridTopology(gridSize);
  const { totalCells, cells, stepNextCell, stepNextDir, stepWrapped, candidates } = topo;
  const rng = createRng(seed);
  const targetCells = Math.floor(totalCells * targetFill);

  const occupied = new Uint8Array(totalCells);
  const unblockedRayHeat = new Uint16Array(totalCells);
  const totalRayHeat = new Uint16Array(totalCells);
  const rayOwners: number[][] = Array.from({ length: totalCells }, () => []);
  const placedRays: Int32Array[] = [];
  const blockedByCount: number[] = [];

  const inArrowStamp = new Uint32Array(totalCells);
  const selfRayStamp = new Uint32Array(totalCells);
  let stamp = 0;

  let occupiedCount = 0;
  const arrows: SurfaceArrow[] = [];
  const maxArrows = Math.floor(totalCells / 2);
  const candCount = candidates.length;

  for (let iter = 0; iter < maxArrows && occupiedCount < targetCells; iter++) {
    const fillRatio = occupiedCount / totalCells;

    // Scan broadly (full scan once >55% full) so we always spot the highest-heat chokepoints
    const startIdx = Math.floor(rng() * candCount);
    const sampleBudget = fillRatio < 0.55 ? 240 : candCount;
    let bestCand: FastHeadCandidate | null = null;
    let bestCandScore = -Infinity;
    let validSampled = 0;

    for (let step = 0; step < candCount; step++) {
      let idx = startIdx + step;
      if (idx >= candCount) idx -= candCount;
      const cand = candidates[idx]!;
      if (occupied[cand.headIdx] !== 0 || occupied[cand.neckIdx] !== 0) continue;

      // Must have zero occupied cells along its straight escape ray
      const ray = cand.rayIndices;
      const rayLen = ray.length;
      let rayClear = true;
      for (let r = 0; r < rayLen; r++) {
        if (occupied[ray[r]!] !== 0) {
          rayClear = false;
          break;
        }
      }
      if (!rayClear) continue;

      validSampled++;

      let score = rng() * 2.2;

      // Strictly avoid unblockable edge-pointing heads (rayLen === 0) whenever any interior head exists!
      if (rayLen === 0) {
        score -= zeroRayPenalty * 6.0;
      } else if (rayLen === 1) {
        score += fillRatio < 0.78 ? -10.0 : -2.0;
      } else {
        score += 7.5 + Math.min(rayLen, 4) * (fillRatio < 0.78 ? 1.5 : 0.9);
      }

      // Strongly reward heads/necks that sit directly on currently-unblocked escape rays!
      const headUnblocked = unblockedRayHeat[cand.headIdx]!;
      const neckUnblocked = unblockedRayHeat[cand.neckIdx]!;
      const headTotal = totalRayHeat[cand.headIdx]!;
      const neckTotal = totalRayHeat[cand.neckIdx]!;

      if (headUnblocked > 0) score += Math.min(headUnblocked, 5) * rayBlockBias * 2.2;
      if (neckUnblocked > 0) score += Math.min(neckUnblocked, 5) * rayBlockBias * 2.4;
      if (headTotal > 0) score += Math.min(headTotal, 4) * rayBlockBias * 0.35;
      if (neckTotal > 0) score += Math.min(neckTotal, 4) * rayBlockBias * 0.4;

      // Once board is mostly packed, penalize adding new arrows that don't lock any unblocked ray
      if (fillRatio >= 0.76 && headUnblocked === 0 && neckUnblocked === 0) {
        score -= 22;
      }

      // Reward edge-wrapping right across the neck onto an adjacent face
      if (cand.headFace !== cand.neckFace) {
        score += wrapBias * 0.7;
        if (neckUnblocked > 0) score += 1.6;
      }

      if (score > bestCandScore) {
        bestCandScore = score;
        bestCand = cand;
      }

      if (validSampled >= sampleBudget) break;
    }

    if (!bestCand) break;

    // Late in packing, stop spawning new arrows that create extra Turn-0 free arrows with zero locks;
    // let the solvability-preserving tail-lock & pocket-vacuum pass absorb the remaining cells!
    if (
      fillRatio >= 0.84 &&
      bestCand.rayIndices.length === 0 &&
      unblockedRayHeat[bestCand.headIdx] === 0 &&
      unblockedRayHeat[bestCand.neckIdx] === 0
    ) {
      break;
    }

    stamp++;
    const ray = bestCand.rayIndices;
    for (let r = 0; r < ray.length; r++) {
      selfRayStamp[ray[r]!] = stamp;
    }

    const effectiveMinLen = fillRatio > 0.76 ? 2 : minLen;
    const lenSpan = Math.max(1, maxLen - effectiveMinLen + 1);
    const targetLen = effectiveMinLen + Math.floor(Math.pow(rng(), lenSkew) * lenSpan);

    // Grow backwards from head -> neck -> ... -> tail
    const backIdxPath: number[] = [bestCand.headIdx, bestCand.neckIdx];
    inArrowStamp[bestCand.headIdx] = stamp;
    inArrowStamp[bestCand.neckIdx] = stamp;
    let prevWalkDir: LocalDir = bestCand.neckWalkDir;
    let straightRun = 1;
    let hasWrapped = bestCand.headFace !== bestCand.neckFace;

    while (backIdxPath.length < targetLen) {
      const curIdx = backIdxPath[backIdxPath.length - 1]!;
      let bestNextIdx = -1;
      let bestNextDir: LocalDir = 0;
      let bestWrapped = false;
      let bestScore = -Infinity;

      const baseSlot = curIdx * 4;
      for (let d = 0; d < 4; d++) {
        const slot = baseSlot + d;
        const nextIdx = stepNextCell[slot]!;
        if (
          occupied[nextIdx] !== 0 ||
          inArrowStamp[nextIdx] === stamp ||
          selfRayStamp[nextIdx] === stamp
        ) {
          continue;
        }

        let score = rng() * 1.5;

        // Hunt down cells that lock STILL-UNBLOCKED arrows (primary chokepoint driver!)
        const uHeat = unblockedRayHeat[nextIdx]!;
        const tHeat = totalRayHeat[nextIdx]!;
        if (uHeat > 0) {
          score += Math.min(uHeat, 5) * rayBlockBias * 2.35;
        }
        if (tHeat > 0) {
          score += Math.min(tHeat, 5) * rayBlockBias * 0.4;
        }

        // Wrap across 90-degree cube edges onto adjacent faces
        const wrapped = stepWrapped[slot] === 1;
        if (wrapped) {
          score += wrapBias + (hasWrapped ? 0.45 : 1.45);
          if (uHeat > 0) score += 2.6;
        }

        // Encourage winding turns & switchbacks over straight bars
        if (d !== prevWalkDir) {
          score += turnBias;
        } else if (straightRun >= 2) {
          score -= 1.6;
        }

        // Warnsdorff-style packing: fill tight pockets first to reach 90-95% density cleanly
        let freeDeg = 0;
        const nBase = nextIdx * 4;
        for (let nd = 0; nd < 4; nd++) {
          const nn = stepNextCell[nBase + nd]!;
          if (occupied[nn] === 0 && inArrowStamp[nn] !== stamp) {
            freeDeg++;
          }
        }
        score += (4 - freeDeg) * 0.55;

        if (score > bestScore) {
          bestScore = score;
          bestNextIdx = nextIdx;
          bestNextDir = stepNextDir[slot] as LocalDir;
          bestWrapped = wrapped;
        }
      }

      if (bestNextIdx < 0) break;

      if (bestNextDir === prevWalkDir && !bestWrapped) {
        straightRun++;
      } else {
        straightRun = 1;
      }
      if (bestWrapped) hasWrapped = true;

      backIdxPath.push(bestNextIdx);
      inArrowStamp[bestNextIdx] = stamp;
      prevWalkDir = bestNextDir;
    }

    // Build cells tail -> ... -> head and update incremental heat maps
    const len = backIdxPath.length;
    const arrowCells: SurfaceCell[] = new Array<SurfaceCell>(len);
    for (let k = 0; k < len; k++) {
      const cIdx = backIdxPath[len - 1 - k]!;
      arrowCells[k] = cells[cIdx]!;
      occupied[cIdx] = 1;
      occupiedCount++;

      // Any already-placed arrow whose ray passes through cIdx is now blocked by this new arrow!
      const owners = rayOwners[cIdx]!;
      for (let o = 0; o < owners.length; o++) {
        const ownerIdx = owners[o]!;
        const prevCount = blockedByCount[ownerIdx]!;
        blockedByCount[ownerIdx] = prevCount + 1;
        if (prevCount === 0) {
          // ownerIdx just transitioned from UNBLOCKED -> LOCKED; remove it from unblockedRayHeat
          const ownerRay = placedRays[ownerIdx]!;
          for (let r = 0; r < ownerRay.length; r++) {
            const rIdx = ownerRay[r]!;
            if (unblockedRayHeat[rIdx]! > 0) {
              unblockedRayHeat[rIdx] = unblockedRayHeat[rIdx]! - 1;
            }
          }
        }
      }
    }

    // Register this new arrow as currently unblocked and add its escape ray to heat maps
    const newArrowIdx = placedRays.length;
    placedRays.push(ray);
    blockedByCount.push(0);
    for (let r = 0; r < ray.length; r++) {
      const rIdx = ray[r]!;
      totalRayHeat[rIdx] = totalRayHeat[rIdx]! + 1;
      unblockedRayHeat[rIdx] = unblockedRayHeat[rIdx]! + 1;
      rayOwners[rIdx]!.push(newArrowIdx);
    }

    const verifiedHeadDir = computeHeadDir(gridSize, arrowCells);
    arrows.push({
      id: arrows.length + 1,
      cells: arrowCells,
      headDir: verifiedHeadDir,
      colorIndex: 0,
    });
  }

  // Generalized Solvability-Preserving Tail-Lock & Pocket-Vacuum pass:
  // In reverse-peel order 0..M-1 (peeled M-1 down to 0), arrow `i` can safely extend its tail
  // into any adjacent empty cell `c` iff `i > maxRayOwnerIdx[c]`, because arrow `i` is guaranteed
  // to peel strictly BEFORE every arrow whose ray passes through `c` (and `c` is outside `i`'s own ray).
  // This simultaneously locks remaining Turn-0 free arrows AND vacuums stranded pockets to 90-96% fill!
  const arrowCellLists: number[][] = arrows.map((a) =>
    a.cells.map((c) => cellIndex(gridSize, c))
  );
  const arrowRays: Int32Array[] = arrows.map((a) => {
    const head = a.cells[a.cells.length - 1]!;
    const rCells = getEscapeRayCells(gridSize, head, a.headDir);
    const arr = new Int32Array(rCells.length);
    for (let r = 0; r < rCells.length; r++) arr[r] = cellIndex(gridSize, rCells[r]!);
    return arr;
  });

  const maxRayOwnerIdx = new Int32Array(totalCells).fill(-1);
  const isFree = new Uint8Array(arrows.length);
  const freeRayOwners: number[][] = Array.from({ length: totalCells }, () => []);
  let freeCount = 0;

  for (let i = 0; i < arrows.length; i++) {
    const r = arrowRays[i]!;
    let clear = true;
    for (let k = 0; k < r.length; k++) {
      const cellI = r[k]!;
      if (i > maxRayOwnerIdx[cellI]!) {
        maxRayOwnerIdx[cellI] = i;
      }
      if (occupied[cellI] !== 0) {
        clear = false;
      }
    }
    if (clear) {
      isFree[i] = 1;
      freeCount++;
      for (let k = 0; k < r.length; k++) {
        freeRayOwners[r[k]!]!.push(i);
      }
    }
  }

  const minFreeFloor = gridSize <= 5 ? 3 : gridSize <= 7 ? 3 : 4;
  const maxTailLen = Math.min(maxLen + 4, 13);

  for (let pass = 0; pass < totalCells; pass++) {
    let bestArrowIdx = -1;
    let bestCellIdx = -1;
    let bestScore = -Infinity;

    for (let i = 0; i < arrows.length; i++) {
      const list = arrowCellLists[i]!;
      if (list.length >= maxTailLen) continue;

      const tailIdx = list[0]!;
      const baseSlot = tailIdx * 4;

      for (let d = 0; d < 4; d++) {
        const nextIdx = stepNextCell[baseSlot + d]!;
        if (occupied[nextIdx] !== 0) continue;

        // Mathematical solvability invariant: arrow i peels strictly before any arrow whose ray hits nextIdx
        if (i <= maxRayOwnerIdx[nextIdx]!) continue;

        // Count how many Turn-0 free arrows this single tail cell would lock
        const owners = freeRayOwners[nextIdx]!;
        let locksOtherFree = 0;
        for (let o = 0; o < owners.length; o++) {
          const oi = owners[o]!;
          if (oi !== i && isFree[oi] === 1) locksOtherFree++;
        }

        if (locksOtherFree > 0 && freeCount - locksOtherFree < minFreeFloor) {
          continue;
        }

        const currentFill = occupiedCount / totalCells;
        if (locksOtherFree === 0 && currentFill >= Math.max(targetFill, 0.95)) {
          continue;
        }

        let freeDeg = 0;
        const nBase = nextIdx * 4;
        for (let nd = 0; nd < 4; nd++) {
          if (occupied[stepNextCell[nBase + nd]!] === 0) freeDeg++;
        }

        let score = locksOtherFree * 55 + (4 - freeDeg) * 5 - list.length * 0.7;
        if (stepWrapped[baseSlot + d] === 1) score += 2.5;
        if (score > bestScore) {
          bestScore = score;
          bestArrowIdx = i;
          bestCellIdx = nextIdx;
        }
      }
    }

    if (bestArrowIdx < 0) break;

    arrowCellLists[bestArrowIdx]!.unshift(bestCellIdx);
    occupied[bestCellIdx] = 1;
    occupiedCount++;

    const owners = freeRayOwners[bestCellIdx]!;
    for (let o = 0; o < owners.length; o++) {
      const oi = owners[o]!;
      if (oi !== bestArrowIdx && isFree[oi] === 1) {
        isFree[oi] = 0;
        freeCount--;
      }
    }
  }

  const finalArrows: SurfaceArrow[] = arrows.map((a, idx) => {
    const idxs = arrowCellLists[idx]!;
    const updatedCells = idxs.map((cIdx) => cells[cIdx]!);
    return {
      ...a,
      cells: updatedCells,
    };
  });

  return assignGraphColors(gridSize, finalArrows, PALETTE_COUNT, blueprint.id % PALETTE_COUNT);
}

function buildStageFromBlueprint(blueprint: StageBlueprint, isEndless: boolean): StageDefinition {
  const totalCells = 6 * blueprint.gridSize * blueprint.gridSize;
  let bestArrows: SurfaceArrow[] | null = null;
  let bestQuality = -Infinity;

  for (let attempt = 0; attempt < blueprint.candidatesCount; attempt++) {
    const attemptSeed = (blueprint.seed + attempt * 7919) >>> 0;
    const arrows = generateReversePeelBoard(blueprint, attemptSeed);
    if (arrows.length === 0) continue;

    const waves = countPeelWaves(blueprint.gridSize, arrows);
    if (waves < 1) continue;

    let covered = 0;
    let multiFaceCount = 0;
    let interiorHeads = 0;
    for (const a of arrows) {
      covered += a.cells.length;
      if (isMultiFaceArrow(a)) multiFaceCount++;
      const head = a.cells[a.cells.length - 1]!;
      const rayLen = getEscapeRayCells(blueprint.gridSize, head, a.headDir).length;
      if (rayLen >= 2) interiorHeads++;
    }

    const fillRatio = covered / totalCells;
    const initialFree = countInitialFreeArrows(blueprint.gridSize, arrows);
    const freeRatio = initialFree / arrows.length;
    const idealMaxFree = Math.max(4, Math.min(8, Math.round(arrows.length * 0.1)));
    const excessFreePenalty = Math.max(0, initialFree - idealMaxFree) * 16;

    const quality =
      fillRatio * 130 +
      waves * 7.5 +
      (multiFaceCount / arrows.length) * 32 +
      (interiorHeads / arrows.length) * 24 -
      freeRatio * 145 -
      excessFreePenalty;

    if (quality > bestQuality) {
      bestQuality = quality;
      bestArrows = arrows;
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
  {
    label: 'Chokepoint',
    gridSize: 6,
    minLen: 3,
    maxLen: 8,
    lenSkew: 1.35,
    wrapBias: 4.0,
    turnBias: 3.1,
    rayBlockBias: 5.6,
  },
  {
    label: 'Edge Weave',
    gridSize: 7,
    minLen: 3,
    maxLen: 8,
    lenSkew: 1.4,
    wrapBias: 4.4,
    turnBias: 3.2,
    rayBlockBias: 5.8,
  },
  {
    label: 'Iron Tangle',
    gridSize: 8,
    minLen: 3,
    maxLen: 9,
    lenSkew: 1.4,
    wrapBias: 4.3,
    turnBias: 3.3,
    rayBlockBias: 6.0,
  },
  {
    label: 'Serpent Vault',
    gridSize: 7,
    minLen: 3,
    maxLen: 9,
    lenSkew: 1.3,
    wrapBias: 4.2,
    turnBias: 3.4,
    rayBlockBias: 5.9,
  },
  {
    label: 'Grand Knot',
    gridSize: 8,
    minLen: 3,
    maxLen: 9,
    lenSkew: 1.35,
    wrapBias: 4.6,
    turnBias: 3.4,
    rayBlockBias: 6.1,
  },
  {
    label: 'Master Cube',
    gridSize: 9,
    minLen: 3,
    maxLen: 9,
    lenSkew: 1.4,
    wrapBias: 4.5,
    turnBias: 3.4,
    rayBlockBias: 6.2,
  },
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
      lenSkew: style.lenSkew,
      targetFill: 0.94,
      wrapBias: style.wrapBias,
      turnBias: style.turnBias,
      rayBlockBias: style.rayBlockBias,
      zeroRayPenalty: 30,
      candidatesCount: 4,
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
