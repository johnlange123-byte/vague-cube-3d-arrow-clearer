import { describe, expect, it } from 'vitest';
import {
  castCubeRayInList,
  findClearableCubes,
  solvePeelOrder,
  verifyBoardSolvable,
} from '../board';
import { CubeAwayEngine } from '../engine';
import { createRng } from '../rng';
import {
  assignSolvableDirections,
  getStage,
  HANDCRAFTED_STAGE_COUNT,
  listHandcraftedStages,
} from '../stages';
import { ALL_DIRECTIONS, SAVE_STORAGE_KEY, type CubeCell } from '../types';
import {
  createDefaultSaveData,
  loadSaveData,
  parseSaveData,
  persistSaveData,
  recordStageCompletion,
  type StorageLike,
} from '../../ui/storage';

function makeCube(
  id: number,
  x: number,
  y: number,
  z: number,
  dir: CubeCell['dir'],
  colorIndex = 0
): CubeCell {
  return { id, x, y, z, dir, colorIndex };
}

class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe('Ray-cast ejection and blocking', () => {
  it('clears (0,0,0)->+X when unobstructed and blocks when (2,0,0) lies on its ray', () => {
    const solo: CubeCell[] = [makeCube(1, 0, 0, 0, '+X')];
    expect(castCubeRayInList(solo, 1)).toEqual({ clear: true });

    const blocked: CubeCell[] = [
      makeCube(1, 0, 0, 0, '+X'),
      makeCube(2, 2, 0, 0, '+Y'),
    ];
    expect(castCubeRayInList(blocked, 1)).toEqual({
      clear: false,
      blockerId: 2,
      blockerPos: { x: 2, y: 0, z: 0 },
      distance: 2,
    });
  });

  it('returns the nearest blocker when multiple cubes sit along the launch ray', () => {
    const cubes: CubeCell[] = [
      makeCube(1, 0, 0, 0, '+Z'),
      makeCube(2, 0, 0, 4, '-Y'),
      makeCube(3, 0, 0, 2, '+X'),
    ];
    expect(castCubeRayInList(cubes, 1)).toEqual({
      clear: false,
      blockerId: 3,
      blockerPos: { x: 0, y: 0, z: 2 },
      distance: 2,
    });
  });

  it('ignores cubes behind or off-axis from the launch ray across all 6 directions', () => {
    for (const dir of ALL_DIRECTIONS) {
      const origin = makeCube(1, 0, 0, 0, dir);
      const offAxis = makeCube(2, 1, 1, 1, '+Y');
      expect(castCubeRayInList([origin, offAxis], 1)).toEqual({ clear: true });
    }
  });
});

describe('Provable 0-booster solvability (verifyBoardSolvable)', () => {
  it('detects 2-cube head-to-head deadlock', () => {
    const headToHead: CubeCell[] = [
      makeCube(1, 0, 0, 0, '+X'),
      makeCube(2, 1, 0, 0, '-X'),
    ];
    expect(verifyBoardSolvable(headToHead)).toBe(false);
    expect(solvePeelOrder(headToHead)).toBeNull();
  });

  it('detects spaced 2-cube deadlock along Y', () => {
    const spaced: CubeCell[] = [
      makeCube(1, 0, 0, 0, '+Y'),
      makeCube(2, 0, 5, 0, '-Y'),
    ];
    expect(verifyBoardSolvable(spaced)).toBe(false);
  });

  it('detects 4-cube planar cycle lock', () => {
    const cycle: CubeCell[] = [
      makeCube(1, 0, 0, 0, '+X'),
      makeCube(2, 2, 0, 0, '+Z'),
      makeCube(3, 2, 0, 2, '-X'),
      makeCube(4, 0, 0, 2, '-Z'),
    ];
    expect(verifyBoardSolvable(cycle)).toBe(false);
    expect(findClearableCubes(cycle)).toEqual([]);
  });

  it('solves a chained unblocking cascade cleanly', () => {
    const chain: CubeCell[] = [
      makeCube(1, 0, 0, 0, '+X'),
      makeCube(2, 2, 0, 0, '+Z'),
      makeCube(3, 2, 0, 3, '+Y'), // clear!
    ];
    expect(verifyBoardSolvable(chain)).toBe(true);
    expect(solvePeelOrder(chain)).toEqual([3, 2, 1]);
  });

  it('assignSolvableDirections guarantees solvability across 25 random concave/hollow 3D masks', () => {
    const rng = createRng(998877);
    for (let trial = 0; trial < 25; trial++) {
      const voxels: { x: number; y: number; z: number }[] = [];
      for (let x = -2; x <= 2; x++) {
        for (let y = -2; y <= 2; y++) {
          for (let z = -2; z <= 2; z++) {
            if (rng() < 0.35) {
              voxels.push({ x, y, z });
            }
          }
        }
      }
      if (voxels.length === 0) voxels.push({ x: 0, y: 0, z: 0 });

      const board = assignSolvableDirections(voxels, 1000 + trial * 37, 0.85);
      expect(board.length).toBe(voxels.length);
      expect(verifyBoardSolvable(board)).toBe(true);
    }
  });
});

describe('Handcrafted stages (#1..#16) and Endless (#17..#46)', () => {
  it('provides at least 15 handcrafted stages', () => {
    expect(HANDCRAFTED_STAGE_COUNT).toBeGreaterThanOrEqual(15);
    const meta = listHandcraftedStages();
    expect(meta.length).toBe(HANDCRAFTED_STAGE_COUNT);
  });

  it('verifies every handcrafted stage is non-empty, unique-coord, and 0-booster solvable', () => {
    for (let id = 1; id <= HANDCRAFTED_STAGE_COUNT; id++) {
      const stage = getStage(id);
      expect(stage.cubes.length, `Stage ${id} (${stage.name}) should have cubes`).toBeGreaterThan(0);
      expect(verifyBoardSolvable(stage.cubes), `Stage ${id} (${stage.name}) must be solvable`).toBe(
        true
      );

      const coords = new Set(stage.cubes.map((c) => `${c.x},${c.y},${c.z}`));
      expect(coords.size).toBe(stage.cubes.length);
    }
  });

  it('verifies 30 seeded Endless stages (#17..#46) are non-empty and 0-booster solvable', () => {
    const firstEndless = HANDCRAFTED_STAGE_COUNT + 1;
    for (let id = firstEndless; id < firstEndless + 30; id++) {
      const stage = getStage(id);
      expect(stage.isEndless).toBe(true);
      expect(stage.cubes.length, `Endless stage ${id} must have cubes`).toBeGreaterThan(0);
      expect(verifyBoardSolvable(stage.cubes), `Endless stage ${id} must be solvable`).toBe(true);
    }
  });
});

describe('CubeAwayEngine gameplay, Undo, Hint, and Full Clear', () => {
  it('clears a stage completely using the solver order and supports exact multi-step Undo', () => {
    const engine = new CubeAwayEngine(2); // 3x3x3 Compact Block
    const initialCubes = engine.getActiveCubes();
    const order = solvePeelOrder(initialCubes);
    expect(order).not.toBeNull();

    // Remove first 5 cubes
    const removed: number[] = [];
    for (let i = 0; i < 5; i++) {
      const id = order![i]!;
      const outcome = engine.tapCube(id);
      expect(outcome.kind).toBe('cleared');
      removed.push(id);
    }
    expect(engine.getSnapshot().moves).toBe(5);
    expect(engine.getSnapshot().remainingCubes).toBe(initialCubes.length - 5);

    // Undo all 5 moves and assert exact board state restored
    for (let i = 4; i >= 0; i--) {
      const restored = engine.undo();
      expect(restored?.id).toBe(removed[i]);
    }
    expect(engine.undo()).toBeNull();
    expect(engine.getSnapshot().moves).toBe(0);
    expect(engine.getSnapshot().remainingCubes).toBe(initialCubes.length);

    const restoredIds = engine
      .getActiveCubes()
      .map((c) => c.id)
      .sort((a, b) => a - b);
    const initialIds = initialCubes.map((c) => c.id).sort((a, b) => a - b);
    expect(restoredIds).toEqual(initialIds);

    // Now clear the entire stage to completion
    for (const id of order!) {
      const res = engine.tapCube(id);
      expect(res.kind).toBe('cleared');
    }
    expect(engine.isCleared()).toBe(true);
    expect(engine.getSnapshot().remainingCubes).toBe(0);
    expect(engine.getSnapshot().moves).toBe(initialCubes.length);
  });

  it('handles blocked taps without removing the cube and returns clearable hints', () => {
    const engine = new CubeAwayEngine(2);
    const active = engine.getActiveCubes();
    const clearableIds = new Set(findClearableCubes(active).map((c) => c.id));
    const blockedCube = active.find((c) => !clearableIds.has(c.id));
    expect(blockedCube).toBeDefined();

    const blockedOutcome = engine.tapCube(blockedCube!.id);
    expect(blockedOutcome.kind).toBe('blocked');
    expect(engine.getSnapshot().moves).toBe(0);
    expect(engine.getSnapshot().blockedTaps).toBe(1);
    expect(engine.getCube(blockedCube!.id)).toBeDefined();

    const hint = engine.getHint();
    expect(hint).not.toBeNull();
    expect(clearableIds.has(hint!.id)).toBe(true);
  });
});

describe('Save / load round-trip (vc3ac-save-v1)', () => {
  it('persists and restores stage progress, best moves, streak, and active run', () => {
    const storage = new MemoryStorage();
    const engine = new CubeAwayEngine(4); // Stone Arch
    const order = solvePeelOrder(engine.getActiveCubes())!;

    engine.tapCube(order[0]!);
    engine.tapCube(order[1]!);
    engine.tapCube(order[2]!);

    let save = createDefaultSaveData();
    save = recordStageCompletion(save, 1, 8);
    save = recordStageCompletion(save, 2, 27);
    save = {
      ...save,
      currentStageId: 4,
      hapticsEnabled: false,
      activeRun: engine.exportRunState(),
    };

    expect(persistSaveData(save, storage)).toBe(true);
    expect(storage.getItem(SAVE_STORAGE_KEY)).not.toBeNull();

    const loaded = loadSaveData(storage);
    expect(loaded.currentStageId).toBe(4);
    expect(loaded.completedStages).toEqual([1, 2]);
    expect(loaded.bestMovesByStage).toEqual({ 1: 8, 2: 27 });
    expect(loaded.streak).toBe(2);
    expect(loaded.bestStreak).toBe(2);
    expect(loaded.hapticsEnabled).toBe(false);
    expect(loaded.activeRun?.removedCubeIds).toEqual(order.slice(0, 3));

    // Restore into a fresh engine instance and confirm exact board + undo stack
    const restoredEngine = new CubeAwayEngine(1);
    expect(restoredEngine.restoreRunState(loaded.activeRun!)).toBe(true);
    expect(restoredEngine.getSnapshot().stageId).toBe(4);
    expect(restoredEngine.getSnapshot().moves).toBe(3);
    expect(restoredEngine.getSnapshot().remainingCubes).toBe(
      getStage(4).cubes.length - 3
    );
    expect(restoredEngine.undo()?.id).toBe(order[2]);
  });

  it('recovers cleanly from malformed or tampered localStorage payloads', () => {
    expect(parseSaveData('{not valid json')).toEqual(createDefaultSaveData());
    expect(parseSaveData(JSON.stringify({ currentStageId: -5, activeRun: { stageId: 1, removedCubeIds: [1, 1] } }))).toEqual(
      createDefaultSaveData()
    );

    const engine = new CubeAwayEngine(1);
    expect(
      engine.restoreRunState({
        stageId: 1,
        removedCubeIds: [9999],
        moves: 1,
        blockedTaps: 0,
      })
    ).toBe(false);
  });
});
