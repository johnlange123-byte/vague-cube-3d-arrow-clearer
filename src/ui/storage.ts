import {
  MAX_ERRORS,
  SAVE_SCHEMA_VERSION,
  SAVE_STORAGE_KEY,
  type SaveData,
  type SavedRunState,
} from '../game/types';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function createDefaultSaveData(): SaveData {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    currentStageId: 1,
    completedStages: [],
    bestMovesByStage: {},
    streak: 0,
    bestStreak: 0,
    hapticsEnabled: true,
    activeRun: null,
  };
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Private browsing or blocked storage
  }
  return null;
}

function sanitizeRunState(raw: unknown): SavedRunState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const stageId = obj['stageId'];
  const removed = obj['removedArrowIds'];
  const moves = obj['moves'];
  const errors = obj['errors'];
  const failed = obj['failed'];

  if (typeof stageId !== 'number' || !Number.isInteger(stageId) || stageId < 1) {
    return null;
  }
  if (!Array.isArray(removed)) return null;

  const cleanRemoved: number[] = [];
  const seen = new Set<number>();
  for (const item of removed) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 1 || seen.has(item)) {
      return null;
    }
    seen.add(item);
    cleanRemoved.push(item);
  }

  const rawErrors =
    typeof errors === 'number' && Number.isInteger(errors) && errors >= 0
      ? Math.min(MAX_ERRORS, errors)
      : 0;
  const cleanFailed = failed === true || rawErrors >= MAX_ERRORS;
  const cleanErrors = cleanFailed ? MAX_ERRORS : rawErrors;
  const cleanMoves =
    typeof moves === 'number' && Number.isInteger(moves) && moves >= cleanRemoved.length + cleanErrors
      ? moves
      : cleanRemoved.length + cleanErrors;

  return {
    stageId,
    removedArrowIds: cleanRemoved,
    moves: cleanMoves,
    errors: cleanErrors,
    failed: cleanFailed,
  };
}

export function parseSaveData(rawJson: string | null): SaveData {
  const defaults = createDefaultSaveData();
  if (!rawJson) return defaults;

  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object') return defaults;
    const obj = parsed as Record<string, unknown>;

    // Clean schema version check: safely reset any incompatible older save (e.g. v1 voxel save)
    if (obj['schemaVersion'] !== SAVE_SCHEMA_VERSION) {
      return defaults;
    }

    const currentStageId =
      typeof obj['currentStageId'] === 'number' &&
      Number.isInteger(obj['currentStageId']) &&
      obj['currentStageId'] >= 1
        ? obj['currentStageId']
        : 1;

    const completedSet = new Set<number>();
    if (Array.isArray(obj['completedStages'])) {
      for (const s of obj['completedStages']) {
        if (typeof s === 'number' && Number.isInteger(s) && s >= 1) {
          completedSet.add(s);
        }
      }
    }

    const bestMovesByStage: Record<number, number> = {};
    if (obj['bestMovesByStage'] && typeof obj['bestMovesByStage'] === 'object') {
      for (const [k, v] of Object.entries(obj['bestMovesByStage'] as Record<string, unknown>)) {
        const stageNum = Number(k);
        if (
          Number.isInteger(stageNum) &&
          stageNum >= 1 &&
          typeof v === 'number' &&
          Number.isInteger(v) &&
          v >= 1
        ) {
          bestMovesByStage[stageNum] = v;
        }
      }
    }

    const streak =
      typeof obj['streak'] === 'number' && Number.isInteger(obj['streak']) && obj['streak'] >= 0
        ? obj['streak']
        : 0;
    const bestStreak =
      typeof obj['bestStreak'] === 'number' &&
      Number.isInteger(obj['bestStreak']) &&
      obj['bestStreak'] >= streak
        ? obj['bestStreak']
        : streak;
    const hapticsEnabled =
      typeof obj['hapticsEnabled'] === 'boolean' ? obj['hapticsEnabled'] : true;

    const activeRun = sanitizeRunState(obj['activeRun']);

    return {
      schemaVersion: SAVE_SCHEMA_VERSION,
      currentStageId,
      completedStages: Array.from(completedSet).sort((a, b) => a - b),
      bestMovesByStage,
      streak,
      bestStreak,
      hapticsEnabled,
      activeRun,
    };
  } catch {
    return defaults;
  }
}

export function loadSaveData(storage: StorageLike | null = getDefaultStorage()): SaveData {
  if (!storage) return createDefaultSaveData();
  try {
    return parseSaveData(storage.getItem(SAVE_STORAGE_KEY));
  } catch {
    return createDefaultSaveData();
  }
}

export function persistSaveData(
  data: SaveData,
  storage: StorageLike | null = getDefaultStorage()
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function recordStageCompletion(
  save: SaveData,
  stageId: number,
  moves: number
): SaveData {
  const completed = new Set(save.completedStages);
  completed.add(stageId);

  const prevBest = save.bestMovesByStage[stageId];
  const nextBest = prevBest === undefined ? moves : Math.min(prevBest, moves);
  const nextStreak = save.streak + 1;

  return {
    ...save,
    currentStageId: stageId,
    completedStages: Array.from(completed).sort((a, b) => a - b),
    bestMovesByStage: {
      ...save.bestMovesByStage,
      [stageId]: nextBest,
    },
    streak: nextStreak,
    bestStreak: Math.max(save.bestStreak, nextStreak),
    activeRun: null,
  };
}
