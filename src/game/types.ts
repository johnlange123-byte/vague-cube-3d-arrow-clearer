export type Direction = '+X' | '-X' | '+Y' | '-Y' | '+Z' | '-Z';

export const ALL_DIRECTIONS: readonly Direction[] = [
  '+X',
  '-X',
  '+Y',
  '-Y',
  '+Z',
  '-Z',
] as const;

export const DIR_VECTORS: Record<Direction, readonly [number, number, number]> = {
  '+X': [1, 0, 0],
  '-X': [-1, 0, 0],
  '+Y': [0, 1, 0],
  '-Y': [0, -1, 0],
  '+Z': [0, 0, 1],
  '-Z': [0, 0, -1],
};

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface CubeCell {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly dir: Direction;
  readonly colorIndex: number;
}

export interface GridBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export type RayCastResult =
  | { readonly clear: true }
  | {
      readonly clear: false;
      readonly blockerId: number;
      readonly blockerPos: Vec3;
      readonly distance: number;
    };

export interface StageMeta {
  readonly id: number;
  readonly name: string;
  readonly subtitle: string;
  readonly cubeCount: number;
  readonly isEndless: boolean;
}

export interface StageDefinition {
  readonly id: number;
  readonly name: string;
  readonly subtitle: string;
  readonly isEndless: boolean;
  readonly cubes: readonly CubeCell[];
}

export type TapOutcome =
  | {
      readonly kind: 'cleared';
      readonly cube: CubeCell;
      readonly remaining: number;
      readonly stageCleared: boolean;
    }
  | {
      readonly kind: 'blocked';
      readonly cube: CubeCell;
      readonly blockerId: number;
      readonly blockerPos: Vec3;
      readonly distance: number;
    }
  | {
      readonly kind: 'missing';
    };

export interface GameSnapshot {
  readonly stageId: number;
  readonly stageName: string;
  readonly stageSubtitle: string;
  readonly isEndless: boolean;
  readonly totalCubes: number;
  readonly remainingCubes: number;
  readonly moves: number;
  readonly blockedTaps: number;
  readonly canUndo: boolean;
  readonly undoCount: number;
  readonly hintCubeId: number | null;
  readonly cleared: boolean;
}

export interface SavedRunState {
  readonly stageId: number;
  readonly removedCubeIds: readonly number[];
  readonly moves: number;
  readonly blockedTaps: number;
}

export const SAVE_STORAGE_KEY = 'vc3ac-save-v1';
export const SAVE_SCHEMA_VERSION = 1;

export interface SaveData {
  readonly schemaVersion: 1;
  readonly currentStageId: number;
  readonly completedStages: readonly number[];
  readonly bestMovesByStage: Readonly<Record<number, number>>;
  readonly streak: number;
  readonly bestStreak: number;
  readonly hapticsEnabled: boolean;
  readonly activeRun: SavedRunState | null;
}
