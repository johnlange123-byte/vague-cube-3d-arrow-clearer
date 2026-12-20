export type FaceId = 0 | 1 | 2 | 3 | 4 | 5;

/**
 * Local cardinal directions on a cube face:
 * 0: +u (right), 1: -u (left), 2: +v (up), 3: -v (down)
 */
export type LocalDir = 0 | 1 | 2 | 3;

export const ALL_FACES: readonly FaceId[] = [0, 1, 2, 3, 4, 5] as const;
export const ALL_LOCAL_DIRS: readonly LocalDir[] = [0, 1, 2, 3] as const;

export interface SurfaceCell {
  readonly face: FaceId;
  readonly u: number;
  readonly v: number;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SurfaceArrow {
  readonly id: number;
  /** Ordered surface-adjacent cells: cells[0] is tail, cells[cells.length - 1] is head (length >= 2). */
  readonly cells: readonly SurfaceCell[];
  /** Local escape direction on head.face pointing away from cells[len-2] through cells[len-1]. */
  readonly headDir: LocalDir;
  /** Index into the tactile enamel arrow palette (assigned via surface graph coloring). */
  readonly colorIndex: number;
}

export type EscapeRayResult =
  | {
      readonly clear: true;
      readonly freeSteps: number;
    }
  | {
      readonly clear: false;
      readonly blockerId: number;
      readonly hitCell: SurfaceCell;
      readonly freeSteps: number;
    };

export interface StageMeta {
  readonly id: number;
  readonly name: string;
  readonly gridSize: number;
  readonly arrowCount: number;
  readonly isEndless: boolean;
}

export interface StageDefinition {
  readonly id: number;
  readonly name: string;
  readonly gridSize: number;
  readonly isEndless: boolean;
  readonly arrows: readonly SurfaceArrow[];
}

export const MAX_ERRORS = 5;

export type TapOutcome =
  | {
      readonly kind: 'cleared';
      readonly arrow: SurfaceArrow;
      readonly freeSteps: number;
      readonly remaining: number;
      readonly stageCleared: boolean;
    }
  | {
      readonly kind: 'blocked';
      readonly arrow: SurfaceArrow;
      readonly blockerId: number;
      readonly hitCell: SurfaceCell;
      readonly freeSteps: number;
      readonly errors: number;
      readonly failed: boolean;
    }
  | {
      readonly kind: 'locked';
    }
  | {
      readonly kind: 'missing';
    };

export interface GameSnapshot {
  readonly stageId: number;
  readonly stageName: string;
  readonly gridSize: number;
  readonly isEndless: boolean;
  readonly totalArrows: number;
  readonly remainingArrows: number;
  readonly moves: number;
  readonly errors: number;
  readonly maxErrors: number;
  readonly clashes: number;
  readonly failed: boolean;
  readonly canUndo: boolean;
  readonly undoCount: number;
  readonly hintArrowId: number | null;
  readonly cleared: boolean;
}

export interface SavedRunState {
  readonly stageId: number;
  readonly removedArrowIds: readonly number[];
  readonly moves: number;
  readonly errors: number;
  readonly failed: boolean;
}

export const SAVE_STORAGE_KEY = 'vc3ac-save-v1';
export const SAVE_SCHEMA_VERSION = 3;

export interface SaveData {
  readonly schemaVersion: 3;
  readonly currentStageId: number;
  readonly completedStages: readonly number[];
  readonly bestMovesByStage: Readonly<Record<number, number>>;
  readonly streak: number;
  readonly bestStreak: number;
  readonly hapticsEnabled: boolean;
  readonly activeRun: SavedRunState | null;
}
