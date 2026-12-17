import type { SaveData } from '../game/types';

const STORAGE_KEY = 'sandy-bus-save-v1';

const DEFAULT_SAVE: SaveData = {
  highestUnlocked: 1,
  completedLevels: [],
  hapticsEnabled: true,
  bestMovesByLevel: {},
};

export function loadSaveData(): SaveData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SAVE, completedLevels: [], bestMovesByLevel: {} };
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      highestUnlocked:
        typeof parsed.highestUnlocked === 'number' && parsed.highestUnlocked >= 1
          ? parsed.highestUnlocked
          : 1,
      completedLevels: Array.isArray(parsed.completedLevels)
        ? parsed.completedLevels.filter((n) => typeof n === 'number')
        : [],
      hapticsEnabled:
        typeof parsed.hapticsEnabled === 'boolean' ? parsed.hapticsEnabled : true,
      bestMovesByLevel:
        parsed.bestMovesByLevel && typeof parsed.bestMovesByLevel === 'object'
          ? parsed.bestMovesByLevel
          : {},
    };
  } catch {
    return { ...DEFAULT_SAVE, completedLevels: [], bestMovesByLevel: {} };
  }
}

export function writeSaveData(data: SaveData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota / private mode failures
  }
}
