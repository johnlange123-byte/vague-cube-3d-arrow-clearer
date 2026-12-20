import {
  buildOccupancyMap,
  castArrowEscapeDirect,
  cellKey,
  listClearableArrows,
} from './board';
import { getStageDefinition } from './stages';
import type {
  GameSnapshot,
  SavedRunState,
  StageDefinition,
  SurfaceArrow,
  TapOutcome,
} from './types';

export class CubeAwayEngine {
  private stage: StageDefinition;
  private activeArrows = new Map<number, SurfaceArrow>();
  private occupancy = new Map<string, number>();
  private undoStack: SurfaceArrow[] = [];
  private moves = 0;
  private clashes = 0;
  private hintArrowId: number | null = null;

  constructor(initialStageId = 1) {
    this.stage = getStageDefinition(initialStageId);
    this.rebuildBoard(this.stage.arrows);
  }

  private rebuildBoard(arrows: readonly SurfaceArrow[]): void {
    this.activeArrows.clear();
    for (const arrow of arrows) {
      this.activeArrows.set(arrow.id, arrow);
    }
    this.occupancy = buildOccupancyMap(arrows);
  }

  loadStage(stageId: number): StageDefinition {
    this.stage = getStageDefinition(stageId);
    this.undoStack = [];
    this.moves = 0;
    this.clashes = 0;
    this.hintArrowId = null;
    this.rebuildBoard(this.stage.arrows);
    return this.stage;
  }

  resetStage(): StageDefinition {
    return this.loadStage(this.stage.id);
  }

  getStage(): StageDefinition {
    return this.stage;
  }

  getActiveArrows(): SurfaceArrow[] {
    return Array.from(this.activeArrows.values());
  }

  getArrowById(arrowId: number): SurfaceArrow | undefined {
    return this.activeArrows.get(arrowId);
  }

  isCleared(): boolean {
    return this.activeArrows.size === 0;
  }

  tapArrow(arrowId: number): TapOutcome {
    const arrow = this.activeArrows.get(arrowId);
    if (!arrow) {
      return { kind: 'missing' };
    }

    const ray = castArrowEscapeDirect(this.stage.gridSize, arrow, this.occupancy);
    if (!ray.clear) {
      this.moves += 1;
      this.clashes += 1;
      return {
        kind: 'blocked',
        arrow,
        blockerId: ray.blockerId,
        hitCell: ray.hitCell,
        freeSteps: ray.freeSteps,
      };
    }

    this.activeArrows.delete(arrow.id);
    for (const cell of arrow.cells) {
      this.occupancy.delete(cellKey(cell));
    }
    this.undoStack.push(arrow);
    this.moves += 1;

    if (this.hintArrowId === arrow.id) {
      this.hintArrowId = null;
    }

    const remaining = this.activeArrows.size;
    return {
      kind: 'cleared',
      arrow,
      freeSteps: ray.freeSteps,
      remaining,
      stageCleared: remaining === 0,
    };
  }

  undo(): SurfaceArrow | null {
    const last = this.undoStack.pop();
    if (!last) return null;

    this.activeArrows.set(last.id, last);
    for (const cell of last.cells) {
      this.occupancy.set(cellKey(cell), last.id);
    }
    this.hintArrowId = null;
    return last;
  }

  getHint(): SurfaceArrow | null {
    const clearable = listClearableArrows(this.stage.gridSize, this.getActiveArrows());
    if (clearable.length === 0) {
      this.hintArrowId = null;
      return null;
    }

    // Prefer longest clearable arrow so hints help untangle big blockers first
    clearable.sort((a, b) => b.cells.length - a.cells.length || a.id - b.id);
    const chosen = clearable[0]!;
    this.hintArrowId = chosen.id;
    return chosen;
  }

  clearHint(): void {
    this.hintArrowId = null;
  }

  exportRunState(): SavedRunState {
    return {
      stageId: this.stage.id,
      removedArrowIds: this.undoStack.map((a) => a.id),
      moves: this.moves,
      clashes: this.clashes,
    };
  }

  restoreRunState(saved: SavedRunState): boolean {
    if (saved.stageId !== this.stage.id) {
      this.loadStage(saved.stageId);
    } else {
      this.resetStage();
    }

    for (const id of saved.removedArrowIds) {
      const arrow = this.activeArrows.get(id);
      if (!arrow) {
        this.resetStage();
        return false;
      }
      const ray = castArrowEscapeDirect(this.stage.gridSize, arrow, this.occupancy);
      if (!ray.clear) {
        this.resetStage();
        return false;
      }
      this.activeArrows.delete(arrow.id);
      for (const cell of arrow.cells) {
        this.occupancy.delete(cellKey(cell));
      }
      this.undoStack.push(arrow);
    }

    this.moves = Math.max(saved.moves, saved.removedArrowIds.length);
    this.clashes = Math.max(0, saved.clashes);
    this.hintArrowId = null;
    return true;
  }

  getSnapshot(): GameSnapshot {
    return {
      stageId: this.stage.id,
      stageName: this.stage.name,
      gridSize: this.stage.gridSize,
      isEndless: this.stage.isEndless,
      totalArrows: this.stage.arrows.length,
      remainingArrows: this.activeArrows.size,
      moves: this.moves,
      clashes: this.clashes,
      canUndo: this.undoStack.length > 0,
      undoCount: this.undoStack.length,
      hintArrowId: this.hintArrowId,
      cleared: this.activeArrows.size === 0,
    };
  }
}
