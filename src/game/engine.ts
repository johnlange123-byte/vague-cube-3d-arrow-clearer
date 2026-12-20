import { castCubeRay, cellKey, computeBounds, findClearableCubes } from './board';
import { getStage } from './stages';
import type {
  CubeCell,
  GameSnapshot,
  GridBounds,
  SavedRunState,
  StageDefinition,
  TapOutcome,
} from './types';

interface UndoEntry {
  readonly cube: CubeCell;
  readonly prevMoves: number;
}

/**
 * Pure TypeScript 3D Tap-Away gameplay engine (zero DOM or Three.js dependencies).
 */
export class CubeAwayEngine {
  private stage: StageDefinition;
  private cubesById = new Map<number, CubeCell>();
  private cubesByPos = new Map<string, CubeCell>();
  private stageBounds: GridBounds;
  private undoStack: UndoEntry[] = [];
  private moves = 0;
  private blockedTaps = 0;
  private hintCubeId: number | null = null;

  constructor(initialStageId = 1) {
    this.stage = getStage(initialStageId);
    this.stageBounds = computeBounds(this.stage.cubes) ?? {
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
      minZ: 0,
      maxZ: 0,
    };
    this.resetStage();
  }

  loadStage(stageId: number): StageDefinition {
    this.stage = getStage(stageId);
    this.stageBounds = computeBounds(this.stage.cubes) ?? {
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
      minZ: 0,
      maxZ: 0,
    };
    this.resetStage();
    return this.stage;
  }

  resetStage(): void {
    this.cubesById.clear();
    this.cubesByPos.clear();
    for (const cube of this.stage.cubes) {
      this.cubesById.set(cube.id, cube);
      this.cubesByPos.set(cellKey(cube.x, cube.y, cube.z), cube);
    }
    this.undoStack = [];
    this.moves = 0;
    this.blockedTaps = 0;
    this.hintCubeId = null;
  }

  getStage(): StageDefinition {
    return this.stage;
  }

  getActiveCubes(): CubeCell[] {
    return Array.from(this.cubesById.values());
  }

  getCube(cubeId: number): CubeCell | undefined {
    return this.cubesById.get(cubeId);
  }

  isCleared(): boolean {
    return this.cubesById.size === 0;
  }

  tapCube(cubeId: number): TapOutcome {
    const cube = this.cubesById.get(cubeId);
    if (!cube) {
      return { kind: 'missing' };
    }

    const ray = castCubeRay(this.cubesByPos, this.stageBounds, cube);
    if (!ray.clear) {
      this.blockedTaps++;
      return {
        kind: 'blocked',
        cube,
        blockerId: ray.blockerId,
        blockerPos: ray.blockerPos,
        distance: ray.distance,
      };
    }

    const prevMoves = this.moves;
    this.cubesById.delete(cube.id);
    this.cubesByPos.delete(cellKey(cube.x, cube.y, cube.z));
    this.moves++;
    this.undoStack.push({ cube, prevMoves });
    if (this.hintCubeId === cube.id) {
      this.hintCubeId = null;
    }

    return {
      kind: 'cleared',
      cube,
      remaining: this.cubesById.size,
      stageCleared: this.cubesById.size === 0,
    };
  }

  undo(): CubeCell | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;

    this.cubesById.set(entry.cube.id, entry.cube);
    this.cubesByPos.set(cellKey(entry.cube.x, entry.cube.y, entry.cube.z), entry.cube);
    this.moves = entry.prevMoves;
    this.hintCubeId = null;
    return entry.cube;
  }

  getHint(): CubeCell | null {
    if (this.cubesById.size === 0) {
      this.hintCubeId = null;
      return null;
    }
    const clearable = findClearableCubes(this.cubesById.values());
    if (clearable.length === 0) {
      this.hintCubeId = null;
      return null;
    }

    // Cycle hint smoothly if player taps Hint again while one is already highlighted
    if (this.hintCubeId !== null) {
      const idx = clearable.findIndex((c) => c.id === this.hintCubeId);
      if (idx >= 0 && clearable.length > 1) {
        const next = clearable[(idx + 1) % clearable.length]!;
        this.hintCubeId = next.id;
        return next;
      }
    }

    const chosen = clearable[0]!;
    this.hintCubeId = chosen.id;
    return chosen;
  }

  clearHint(): void {
    this.hintCubeId = null;
  }

  getSnapshot(): GameSnapshot {
    return {
      stageId: this.stage.id,
      stageName: this.stage.name,
      stageSubtitle: this.stage.subtitle,
      isEndless: this.stage.isEndless,
      totalCubes: this.stage.cubes.length,
      remainingCubes: this.cubesById.size,
      moves: this.moves,
      blockedTaps: this.blockedTaps,
      canUndo: this.undoStack.length > 0,
      undoCount: this.undoStack.length,
      hintCubeId: this.hintCubeId,
      cleared: this.cubesById.size === 0,
    };
  }

  exportRunState(): SavedRunState {
    return {
      stageId: this.stage.id,
      removedCubeIds: this.undoStack.map((entry) => entry.cube.id),
      moves: this.moves,
      blockedTaps: this.blockedTaps,
    };
  }

  /**
   * Restores a saved mid-stage run by validating and replaying every removed cube ID.
   * Rejects stale or tampered payloads cleanly without leaving partial state.
   */
  restoreRunState(saved: SavedRunState): boolean {
    if (!Number.isInteger(saved.stageId) || saved.stageId < 1) {
      return false;
    }
    const stage = getStage(saved.stageId);
    const validIds = new Set(stage.cubes.map((c) => c.id));
    const seen = new Set<number>();

    for (const id of saved.removedCubeIds) {
      if (!Number.isInteger(id) || !validIds.has(id) || seen.has(id)) {
        return false;
      }
      seen.add(id);
    }

    this.loadStage(saved.stageId);
    for (const id of saved.removedCubeIds) {
      const cube = this.cubesById.get(id);
      if (!cube) {
        this.resetStage();
        return false;
      }
      const prevMoves = this.moves;
      this.cubesById.delete(cube.id);
      this.cubesByPos.delete(cellKey(cube.x, cube.y, cube.z));
      this.moves++;
      this.undoStack.push({ cube, prevMoves });
    }

    if (Number.isInteger(saved.moves) && saved.moves >= this.undoStack.length) {
      this.moves = saved.moves;
    }
    if (Number.isInteger(saved.blockedTaps) && saved.blockedTaps >= 0) {
      this.blockedTaps = saved.blockedTaps;
    }
    this.hintCubeId = null;
    return true;
  }
}
