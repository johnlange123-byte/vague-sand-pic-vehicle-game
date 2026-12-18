import { CAMPAIGN_LEVEL_COUNT } from '../game/levels';
import type { SaveData } from '../game/types';

export const STORAGE_KEY = 'vspvg-save-v1';

export function createDefaultSaveData(): SaveData {
  return {
    highestUnlocked: 1,
    completedLevels: [],
    perfectLevels: [],
    hapticsEnabled: true,
    iosHapticsEnabled: true,
    reducedMotion: false,
    bestMovesByLevel: {},
    bestTimeByLevel: {},
    bestScoreByLevel: {},
    totalLevelsCleared: 0,
    highestEndlessCleared: 0,
  };
}

function sanitizeNumberRecord(val: unknown): Record<number, number> {
  const out: Record<number, number> = {};
  if (!val || typeof val !== 'object') return out;
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    const id = Number(k);
    if (Number.isInteger(id) && id >= 1 && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out[id] = v;
    }
  }
  return out;
}

export function parseSaveData(raw: string | null): SaveData {
  const def = createDefaultSaveData();
  if (!raw) return def;
  try {
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    const completedLevels = Array.isArray(parsed.completedLevels)
      ? Array.from(
          new Set(parsed.completedLevels.filter((n): n is number => typeof n === 'number' && n >= 1))
        )
      : [];
    const bestScoreByLevel = sanitizeNumberRecord(parsed.bestScoreByLevel);
    const rawPerfect = Array.isArray(parsed.perfectLevels)
      ? parsed.perfectLevels.filter((n): n is number => typeof n === 'number' && n >= 1)
      : [];
    for (const [idStr, sc] of Object.entries(bestScoreByLevel)) {
      if (sc >= 100) rawPerfect.push(Number(idStr));
    }
    const perfectLevels = Array.from(new Set(rawPerfect)).sort((a, b) => a - b);
    const inferredEndless = completedLevels.reduce(
      (m, id) => (id > CAMPAIGN_LEVEL_COUNT && id > m ? id : m),
      0
    );

    return {
      highestUnlocked:
        typeof parsed.highestUnlocked === 'number' && parsed.highestUnlocked >= 1
          ? Math.floor(parsed.highestUnlocked)
          : 1,
      completedLevels,
      perfectLevels,
      hapticsEnabled:
        typeof parsed.hapticsEnabled === 'boolean' ? parsed.hapticsEnabled : def.hapticsEnabled,
      iosHapticsEnabled:
        typeof parsed.iosHapticsEnabled === 'boolean'
          ? parsed.iosHapticsEnabled
          : def.iosHapticsEnabled,
      reducedMotion:
        typeof parsed.reducedMotion === 'boolean' ? parsed.reducedMotion : def.reducedMotion,
      bestMovesByLevel: sanitizeNumberRecord(parsed.bestMovesByLevel),
      bestTimeByLevel: sanitizeNumberRecord(parsed.bestTimeByLevel),
      bestScoreByLevel,
      totalLevelsCleared:
        typeof parsed.totalLevelsCleared === 'number' &&
        parsed.totalLevelsCleared >= completedLevels.length
          ? Math.floor(parsed.totalLevelsCleared)
          : completedLevels.length,
      highestEndlessCleared:
        typeof parsed.highestEndlessCleared === 'number' &&
        parsed.highestEndlessCleared >= inferredEndless
          ? Math.floor(parsed.highestEndlessCleared)
          : inferredEndless,
    };
  } catch {
    return def;
  }
}

export function loadSaveData(): SaveData {
  try {
    return parseSaveData(localStorage.getItem(STORAGE_KEY));
  } catch {
    return createDefaultSaveData();
  }
}

export function writeSaveData(data: SaveData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function resetSaveData(): SaveData {
  const fresh = createDefaultSaveData();
  writeSaveData(fresh);
  return fresh;
}
