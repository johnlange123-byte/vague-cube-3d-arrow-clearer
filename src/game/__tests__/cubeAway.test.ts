import { describe, expect, it } from 'vitest';
import {
  castArrowEscape,
  cellKey,
  computeHeadDir,
  countPeelWaves,
  isMultiFaceArrow,
  solvePeelOrder,
  validateArrow,
  verifyBoardSolvable,
} from '../board';
import { CubeAwayEngine } from '../engine';
import { HANDCRAFTED_STAGE_COUNT, getStageDefinition, listHandcraftedStages } from '../stages';
import {
  cellToWorld3D,
  CUBE_HALF_SIZE,
  dot3,
  FACE_BASES,
  oppositeDir,
  stepSurface,
} from '../surface';
import {
  ALL_FACES,
  ALL_LOCAL_DIRS,
  SAVE_SCHEMA_VERSION,
  SAVE_STORAGE_KEY,
  type SurfaceArrow,
  type SurfaceCell,
} from '../types';
import {
  loadSaveData,
  parseSaveData,
  persistSaveData,
  recordStageCompletion,
  type StorageLike,
} from '../../ui/storage';

function makeArrow(id: number, gridSize: number, cells: readonly SurfaceCell[]): SurfaceArrow {
  return {
    id,
    cells,
    headDir: computeHeadDir(gridSize, cells),
    colorIndex: id % 7,
  };
}

describe('Cube surface geometry & exact 3D basis edge-wrapping', () => {
  it('defines right-handed orthonormal bases (right x up === normal) for all 6 faces', () => {
    for (const b of FACE_BASES) {
      expect(dot3(b.normal, b.normal)).toBeCloseTo(1, 8);
      expect(dot3(b.right, b.right)).toBeCloseTo(1, 8);
      expect(dot3(b.up, b.up)).toBeCloseTo(1, 8);
      expect(dot3(b.normal, b.right)).toBeCloseTo(0, 8);
      expect(dot3(b.normal, b.up)).toBeCloseTo(0, 8);
      expect(dot3(b.right, b.up)).toBeCloseTo(0, 8);

      // Cross product right x up must equal normal
      const cx = b.right.y * b.up.z - b.right.z * b.up.y;
      const cy = b.right.z * b.up.x - b.right.x * b.up.z;
      const cz = b.right.x * b.up.y - b.right.y * b.up.x;
      expect(cx).toBeCloseTo(b.normal.x, 8);
      expect(cy).toBeCloseTo(b.normal.y, 8);
      expect(cz).toBeCloseTo(b.normal.z, 8);
    }
  });

  it('is 100% bijective and reversible across ALL 6 * N * N * 4 directed edges for N = 3, 4, 5, 6', () => {
    for (const gridSize of [3, 4, 5, 6]) {
      const seenTargets = new Set<string>();
      let wrapCount = 0;

      for (const face of ALL_FACES) {
        for (let u = 0; u < gridSize; u++) {
          for (let v = 0; v < gridSize; v++) {
            const start: SurfaceCell = { face, u, v };
            for (const dir of ALL_LOCAL_DIRS) {
              const fwd = stepSurface(gridSize, start, dir);
              if (fwd.wrapped) wrapCount++;

              // Target (cell, arrivalDir) must be globally unique (bijection!)
              const targetKey = `${fwd.cell.face}:${fwd.cell.u}:${fwd.cell.v}:${fwd.dir}`;
              expect(seenTargets.has(targetKey)).toBe(false);
              seenTargets.add(targetKey);

              // Stepping backwards along oppositeDir(fwd.dir) MUST return to exact start & oppositeDir(dir)
              const back = stepSurface(gridSize, fwd.cell, oppositeDir(fwd.dir));
              expect(back.cell).toEqual(start);
              expect(back.dir).toBe(oppositeDir(dir));
              expect(back.wrapped).toBe(fwd.wrapped);

              // World distance check: adjacent cells on same face are 2*H/N apart;
              // wrapped edge cells are sqrt(2) * (H/N) apart in 3D Euclidean space!
              const pA = cellToWorld3D(gridSize, start, 0, CUBE_HALF_SIZE);
              const pB = cellToWorld3D(gridSize, fwd.cell, 0, CUBE_HALF_SIZE);
              const dist = Math.hypot(pA.x - pB.x, pA.y - pB.y, pA.z - pB.z);
              const cellStep = (2 * CUBE_HALF_SIZE) / gridSize;
              const expectedDist = fwd.wrapped ? Math.SQRT2 * (cellStep * 0.5) : cellStep;
              expect(dist).toBeCloseTo(expectedDist, 6);
            }
          }
        }
      }

      expect(seenTargets.size).toBe(6 * gridSize * gridSize * 4);
      expect(wrapCount).toBe(6 * 4 * gridSize);
    }
  });

  it('loops cleanly all the way around a 4-face belt in 4 * N steps', () => {
    for (const gridSize of [3, 4, 5]) {
      let cell: SurfaceCell = { face: 0, u: 1, v: 1 };
      let dir = 0 as const;
      let curDir: 0 | 1 | 2 | 3 = dir;

      for (let i = 0; i < 4 * gridSize; i++) {
        const res = stepSurface(gridSize, cell, curDir);
        cell = res.cell;
        curDir = res.dir;
      }

      expect(cell).toEqual({ face: 0, u: 1, v: 1 });
      expect(curDir).toBe(0);
    }
  });
});

describe('Straight escape ray rules & deadlock detection', () => {
  it('distinguishes clear escape rays from blocked rays', () => {
    const N = 4;
    // Arrow 1 on Face 0 heading +u from (0,1)->(1,1); Arrow 2 sits at (3,1) blocking it
    const a1 = makeArrow(1, N, [
      { face: 0, u: 0, v: 1 },
      { face: 0, u: 1, v: 1 },
    ]);
    const a2 = makeArrow(2, N, [
      { face: 0, u: 3, v: 2 },
      { face: 0, u: 3, v: 1 },
    ]);
    // a2 points -v (down) with (3,0) empty -> clear!
    const r1 = castArrowEscape(N, [a1, a2], 1);
    expect(r1).toEqual({
      clear: false,
      blockerId: 2,
      hitCell: { face: 0, u: 3, v: 1 },
      freeSteps: 1,
    });

    const r2 = castArrowEscape(N, [a1, a2], 2);
    expect(r2).toEqual({ clear: true, freeSteps: 1 });
  });

  it('detects a self-blocking arrow curving in front of its own head', () => {
    const N = 4;
    // U-shaped arrow on Face 0: tail at (3,2) -> (3,3) -> (1,3)? Let's trace adjacent cells:
    // (2,1) -> (2,2) -> (1,2) -> (0,2) -> (0,1) -> (1,1)  (head at (1,1), headDir = +u, hits own tail at (2,1)!)
    const selfBlocker = makeArrow(1, N, [
      { face: 0, u: 2, v: 1 },
      { face: 0, u: 2, v: 2 },
      { face: 0, u: 1, v: 2 },
      { face: 0, u: 0, v: 2 },
      { face: 0, u: 0, v: 1 },
      { face: 0, u: 1, v: 1 },
    ]);
    expect(validateArrow(N, selfBlocker)).toBeNull();
    const res = castArrowEscape(N, [selfBlocker], 1);
    expect(res).toEqual({
      clear: false,
      blockerId: 1,
      hitCell: { face: 0, u: 2, v: 1 },
      freeSteps: 0,
    });
    expect(verifyBoardSolvable(N, [selfBlocker])).toBe(false);
  });

  it('models cross-face blocking: tail on Face B blocks Arrow B until Arrow A escapes off Face A', () => {
    const N = 4;
    // Arrow 1 wraps from Face 2 (Right) onto Face 0 (Front), pointing -u (left) off Face 0!
    // Face 2 (u=0, v=1) is adjacent to Face 0 (u=3, v=1).
    const arrowA = makeArrow(1, N, [
      { face: 2, u: 1, v: 1 }, // tail on Face 2
      { face: 2, u: 0, v: 1 }, // wraps across edge
      { face: 0, u: 3, v: 1 }, // onto Face 0
      { face: 0, u: 2, v: 1 }, // head on Face 0 heading -u (clear off Face 0!)
    ]);
    expect(validateArrow(N, arrowA)).toBeNull();
    expect(isMultiFaceArrow(arrowA)).toBe(true);

    // Arrow 2 lies on Face 2 pointing +v (up) directly into Arrow 1's tail at Face 2 (u=1, v=1)!
    const arrowB = makeArrow(2, N, [
      { face: 2, u: 1, v: 3 },
      { face: 2, u: 1, v: 2 },
    ]);
    // Wait: (1,3)->(1,2) heads -v (down) straight into (1,1)!
    expect(validateArrow(N, arrowB)).toBeNull();

    // Initially Arrow B is blocked by Arrow A's tail on Face 2
    expect(castArrowEscape(N, [arrowA, arrowB], 2)).toEqual({
      clear: false,
      blockerId: 1,
      hitCell: { face: 2, u: 1, v: 1 },
      freeSteps: 0,
    });

    // Arrow A is clear off Face 0
    expect(castArrowEscape(N, [arrowA, arrowB], 1)).toEqual({ clear: true, freeSteps: 2 });

    // Peel order MUST remove 1 before 2
    expect(solvePeelOrder(N, [arrowA, arrowB])).toEqual([1, 2]);
  });

  it('rejects 2-arrow mutual head-on lock as unsolvable', () => {
    const N = 4;
    const a1 = makeArrow(1, N, [
      { face: 0, u: 0, v: 1 },
      { face: 0, u: 1, v: 1 },
    ]); // points +u into (2,1)
    const a2 = makeArrow(2, N, [
      { face: 0, u: 3, v: 1 },
      { face: 0, u: 2, v: 1 },
    ]); // points -u into (1,1)

    expect(verifyBoardSolvable(N, [a1, a2])).toBe(false);
    expect(solvePeelOrder(N, [a1, a2])).toBeNull();
  });

  it('rejects 4-arrow pinwheel cycle as unsolvable', () => {
    const N = 4;
    // Pinwheel around central 2x2 on Face 0:
    // A1: (0,2)->(1,2) pointing +u into (2,2) [A2]
    // A2: (2,3)->(2,2) pointing -v into (2,1) [A3]
    // A3: (3,1)->(2,1) pointing -u into (1,1) [A4]
    // A4: (1,0)->(1,1) pointing +v into (1,2) [A1]
    const pinwheel = [
      makeArrow(1, N, [
        { face: 0, u: 0, v: 2 },
        { face: 0, u: 1, v: 2 },
      ]),
      makeArrow(2, N, [
        { face: 0, u: 2, v: 3 },
        { face: 0, u: 2, v: 2 },
      ]),
      makeArrow(3, N, [
        { face: 0, u: 3, v: 1 },
        { face: 0, u: 2, v: 1 },
      ]),
      makeArrow(4, N, [
        { face: 0, u: 1, v: 0 },
        { face: 0, u: 1, v: 1 },
      ]),
    ];

    for (const a of pinwheel) {
      expect(validateArrow(N, a)).toBeNull();
    }
    expect(verifyBoardSolvable(N, pinwheel)).toBe(false);
  });

  it('rejects overlapping arrows in solvePeelOrder', () => {
    const N = 3;
    const a1 = makeArrow(1, N, [
      { face: 0, u: 0, v: 0 },
      { face: 0, u: 1, v: 0 },
    ]);
    const a2 = makeArrow(2, N, [
      { face: 0, u: 1, v: 1 },
      { face: 0, u: 1, v: 0 },
    ]);
    expect(solvePeelOrder(N, [a1, a2])).toBeNull();
  });
});

describe('16 handcrafted stages + 25 Endless stages verification', () => {
  it('validates all 16 handcrafted stages: zero overlaps, valid arrows, multi-face wraps, high density, 100% solvable', () => {
    const metas = listHandcraftedStages();
    expect(metas).toHaveLength(HANDCRAFTED_STAGE_COUNT);
    expect(HANDCRAFTED_STAGE_COUNT).toBe(16);

    for (let id = 1; id <= HANDCRAFTED_STAGE_COUNT; id++) {
      const stage = getStageDefinition(id);
      expect(stage.isEndless).toBe(false);
      expect(stage.arrows.length).toBeGreaterThanOrEqual(8);

      const seenCells = new Set<string>();
      let multiFaceCount = 0;

      for (const arrow of stage.arrows) {
        expect(validateArrow(stage.gridSize, arrow)).toBeNull();
        expect(arrow.cells.length).toBeGreaterThanOrEqual(2);
        if (isMultiFaceArrow(arrow)) multiFaceCount++;

        for (const c of arrow.cells) {
          const k = cellKey(c);
          expect(seenCells.has(k)).toBe(false);
          seenCells.add(k);
        }
      }

      const totalCells = 6 * stage.gridSize * stage.gridSize;
      const fillRatio = seenCells.size / totalCells;
      expect(fillRatio).toBeGreaterThanOrEqual(0.68);

      if (id >= 2) {
        expect(multiFaceCount).toBeGreaterThanOrEqual(3);
      }

      expect(verifyBoardSolvable(stage.gridSize, stage.arrows)).toBe(true);
      expect(countPeelWaves(stage.gridSize, stage.arrows)).toBeGreaterThanOrEqual(2);
    }
  });

  it('validates 25 Endless stages (#17..#41): deterministic, zero overlaps, multi-face wraps, 100% solvable', () => {
    for (let id = HANDCRAFTED_STAGE_COUNT + 1; id <= HANDCRAFTED_STAGE_COUNT + 25; id++) {
      const stage = getStageDefinition(id);
      expect(stage.isEndless).toBe(true);
      expect(stage.gridSize).toBeGreaterThanOrEqual(5);
      expect(stage.arrows.length).toBeGreaterThanOrEqual(15);

      const seenCells = new Set<string>();
      let multiFaceCount = 0;
      for (const arrow of stage.arrows) {
        expect(validateArrow(stage.gridSize, arrow)).toBeNull();
        if (isMultiFaceArrow(arrow)) multiFaceCount++;
        for (const c of arrow.cells) {
          const k = cellKey(c);
          expect(seenCells.has(k)).toBe(false);
          seenCells.add(k);
        }
      }

      expect(multiFaceCount).toBeGreaterThanOrEqual(5);
      expect(verifyBoardSolvable(stage.gridSize, stage.arrows)).toBe(true);
    }
  });
});

describe('CubeAwayEngine gameplay, Undo, Hint, and vc3ac-save-v1 persistence', () => {
  it('clears a full stage via Hint, supports Undo exact restoration, and tracks blocked clashes', () => {
    const engine = new CubeAwayEngine(2);
    const stage = engine.getStage();
    const initialCount = stage.arrows.length;

    // Find a blocked arrow on Stage 2 (must exist since peelWaves >= 2)
    const blockedArrow = stage.arrows.find(
      (a) => !castArrowEscape(stage.gridSize, stage.arrows, a.id).clear
    );
    expect(blockedArrow).toBeDefined();

    const clashOutcome = engine.tapArrow(blockedArrow!.id);
    expect(clashOutcome.kind).toBe('blocked');
    expect(engine.getSnapshot().moves).toBe(1);
    expect(engine.getSnapshot().clashes).toBe(1);
    expect(engine.getSnapshot().remainingArrows).toBe(initialCount);

    // Hint must always return a genuinely clearable arrow
    const hinted = engine.getHint();
    expect(hinted).not.toBeNull();
    expect(engine.getSnapshot().hintArrowId).toBe(hinted!.id);

    const clearOutcome = engine.tapArrow(hinted!.id);
    expect(clearOutcome.kind).toBe('cleared');
    expect(engine.getSnapshot().remainingArrows).toBe(initialCount - 1);
    expect(engine.getSnapshot().canUndo).toBe(true);

    // Undo restores the arrow cleanly back onto the board
    const undone = engine.undo();
    expect(undone?.id).toBe(hinted!.id);
    expect(engine.getSnapshot().remainingArrows).toBe(initialCount);
    expect(engine.getArrowById(hinted!.id)).toBeDefined();

    // Peel all arrows to victory using Hints
    let guard = 0;
    while (!engine.isCleared() && guard < 100) {
      guard++;
      const h = engine.getHint();
      expect(h).not.toBeNull();
      const res = engine.tapArrow(h!.id);
      expect(res.kind).toBe('cleared');
    }

    expect(engine.isCleared()).toBe(true);
    expect(engine.getSnapshot().cleared).toBe(true);
    expect(engine.getSnapshot().remainingArrows).toBe(0);
  });

  it('round-trips vc3ac-save-v1 state and safely resets legacy v1 voxel saves', () => {
    const store = new Map<string, string>();
    const memoryStorage: StorageLike = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        store.set(k, v);
      },
    };

    // Legacy v1 voxel save with removedCubeIds must safely reset instead of crashing
    store.set(
      SAVE_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        currentStageId: 4,
        completedStages: [1, 2, 3],
        bestMovesByStage: { 1: 12 },
        streak: 3,
        bestStreak: 3,
        hapticsEnabled: false,
        activeRun: { stageId: 4, removedCubeIds: [1, 2], moves: 2, blockedTaps: 0 },
      })
    );
    const migrated = loadSaveData(memoryStorage);
    expect(migrated.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(migrated.currentStageId).toBe(1);
    expect(migrated.activeRun).toBeNull();
    expect(migrated.completedStages).toEqual([]);

    // Active run round-trip on schemaVersion 2
    const engine = new CubeAwayEngine(3);
    const h1 = engine.getHint()!;
    engine.tapArrow(h1.id);
    const h2 = engine.getHint()!;
    engine.tapArrow(h2.id);

    const run = engine.exportRunState();
    const updated = recordStageCompletion(migrated, 1, 14);
    const toSave = {
      ...updated,
      currentStageId: 3,
      activeRun: run,
    };

    expect(persistSaveData(toSave, memoryStorage)).toBe(true);
    const reloaded = loadSaveData(memoryStorage);
    expect(reloaded.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(reloaded.completedStages).toEqual([1]);
    expect(reloaded.bestMovesByStage[1]).toBe(14);
    expect(reloaded.activeRun).toEqual(run);

    // Restore into a fresh engine
    const engine2 = new CubeAwayEngine(3);
    expect(engine2.restoreRunState(reloaded.activeRun!)).toBe(true);
    expect(engine2.getSnapshot().remainingArrows).toBe(engine.getSnapshot().remainingArrows);
    expect(engine2.getSnapshot().moves).toBe(engine.getSnapshot().moves);

    // Malformed JSON safely falls back to defaults
    expect(parseSaveData('{not-json').currentStageId).toBe(1);
  });
});
