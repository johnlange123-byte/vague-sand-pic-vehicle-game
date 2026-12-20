import { CAMPAIGN_LEVEL_COUNT } from '../game/levels';
import {
  DAILY_LEVEL_ID_BASE,
  PALETTE_COUNT,
  SAVE_SCHEMA_VERSION,
  type Bus,
  type DailyBestEntry,
  type DailyStreakState,
  type Dir,
  type ExitingVehicle,
  type MedalTier,
  type RoadVehicle,
  type RunAssists,
  type SaveData,
  type SavedRunState,
  type VehicleKind,
} from '../game/types';
import { clearFeedbackHistory } from './feedback';

export const STORAGE_KEY = 'vspvg-save-v1';
export const LEGACY_STORAGE_KEY = 'sandy-bus-save-v1';
export const RUN_STORAGE_KEY = 'vspvg-run-v1';
export const PLAYER_TOKEN_STORAGE_KEY = 'vspvg-player-token-v1';
const PLAYER_TOKEN_RE = /^[A-Za-z0-9\-_]{20,128}$/;
const HANDLE_ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const IDB_DB_NAME = 'vspvg-store-v1';
const IDB_STORE_NAME = 'kv';
const SAVE_CODE_PREFIX = 'SAND1-';
const MAX_SAVE_CODE_LENGTH = 32_768;
const MAX_SAND_DIMENSION = 512;
const MAX_SAND_CELLS = MAX_SAND_DIMENSION * MAX_SAND_DIMENSION;
const MAX_RUN_VEHICLES = 256;
const MAX_SCORE = 100;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const MEDAL_RANK: Record<MedalTier, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
};

export function medalRank(medal: MedalTier | undefined): number {
  return medal ? MEDAL_RANK[medal] : 0;
}

export function createDefaultSaveData(): SaveData {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    highestUnlocked: 1,
    completedLevels: [],
    perfectLevels: [],
    hapticsEnabled: true,
    iosHapticsEnabled: true,
    reducedMotion: false,
    colorblindMarks: false,
    ironmanMode: false,
    bestMovesByLevel: {},
    bestTimeByLevel: {},
    bestScoreByLevel: {},
    bestMedalByLevel: {},
    bestWrapsByLevel: {},
    bestBlockedByLevel: {},
    ironmanClearedLevels: [],
    dailyBestByDate: {},
    puristStreak: 0,
    totalLevelsCleared: 0,
    highestEndlessCleared: 0,
  };
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function computeInferredEndless(completedLevels: readonly number[]): number {
  return completedLevels.reduce(
    (m, id) => (id > CAMPAIGN_LEVEL_COUNT && id < DAILY_LEVEL_ID_BASE && id > m ? id : m),
    0
  );
}

function sanitizeMedal(val: unknown): MedalTier {
  if (val === 'bronze' || val === 'silver' || val === 'gold' || val === 'none') {
    return val;
  }
  return 'none';
}

function sanitizeIntArray(val: unknown, maxId = DAILY_LEVEL_ID_BASE - 1): number[] {
  if (!Array.isArray(val)) return [];
  const set = new Set<number>();
  for (const n of val) {
    if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= maxId) {
      set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

function sanitizeNumberRecord(
  val: unknown,
  opts: { min?: number; max?: number; integer?: boolean } = {}
): Record<number, number> {
  const out: Record<number, number> = {};
  if (!isPlainObject(val)) return out;
  const min = opts.min ?? 0;
  const max = opts.max ?? Number.POSITIVE_INFINITY;
  for (const [k, v] of Object.entries(val)) {
    const id = Number(k);
    if (!Number.isInteger(id) || id < 1 || id >= DAILY_LEVEL_ID_BASE) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min) continue;
    if (opts.integer && !Number.isInteger(v)) continue;
    out[id] = v > max ? max : v;
  }
  return out;
}

function sanitizeMedalRecord(val: unknown): Record<number, MedalTier> {
  const out: Record<number, MedalTier> = {};
  if (!isPlainObject(val)) return out;
  for (const [k, v] of Object.entries(val)) {
    const id = Number(k);
    if (!Number.isInteger(id) || id < 1 || id >= DAILY_LEVEL_ID_BASE) continue;
    const medal = sanitizeMedal(v);
    if (medal !== 'none') out[id] = medal;
  }
  return out;
}

function sanitizeDailyBestRecord(val: unknown): Record<string, DailyBestEntry> {
  const out: Record<string, DailyBestEntry> = {};
  if (!isPlainObject(val)) return out;
  for (const [dateKey, rawEntry] of Object.entries(val)) {
    if (!DATE_KEY_RE.test(dateKey) || !isPlainObject(rawEntry)) continue;
    const score =
      typeof rawEntry.score === 'number' && Number.isFinite(rawEntry.score)
        ? Math.max(0, Math.min(MAX_SCORE, Math.round(rawEntry.score)))
        : 0;
    const wraps =
      typeof rawEntry.wraps === 'number' && Number.isFinite(rawEntry.wraps)
        ? Math.max(0, Math.floor(rawEntry.wraps))
        : 0;
    const blockedTaps =
      typeof rawEntry.blockedTaps === 'number' && Number.isFinite(rawEntry.blockedTaps)
        ? Math.max(0, Math.floor(rawEntry.blockedTaps))
        : 0;
    const timeSec =
      typeof rawEntry.timeSec === 'number' && Number.isFinite(rawEntry.timeSec)
        ? Math.max(0, rawEntry.timeSec)
        : 0;
    out[dateKey] = {
      score,
      medal: sanitizeMedal(rawEntry.medal),
      wraps,
      blockedTaps,
      timeSec,
      ironman: Boolean(rawEntry.ironman),
    };
  }
  return out;
}

function sanitizeDailyStreak(val: unknown): DailyStreakState | undefined {
  if (!isPlainObject(val)) return undefined;
  if (typeof val.lastDate !== 'string' || !DATE_KEY_RE.test(val.lastDate)) return undefined;
  if (typeof val.count !== 'number' || !Number.isInteger(val.count) || val.count < 0) {
    return undefined;
  }
  return { count: val.count, lastDate: val.lastDate };
}

function sanitizeDisplayName(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 16);
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isBetterDailyEntry(candidate: DailyBestEntry, current: DailyBestEntry): boolean {
  const rankDiff = medalRank(candidate.medal) - medalRank(current.medal);
  if (rankDiff !== 0) return rankDiff > 0;
  if (candidate.score !== current.score) return candidate.score > current.score;
  if (candidate.wraps !== current.wraps) return candidate.wraps < current.wraps;
  if (candidate.blockedTaps !== current.blockedTaps) {
    return candidate.blockedTaps < current.blockedTaps;
  }
  return candidate.timeSec < current.timeSec;
}

function normalizeSaveObject(parsed: unknown): SaveData {
  const def = createDefaultSaveData();
  if (!isPlainObject(parsed)) return def;

  const completedLevels = sanitizeIntArray(parsed.completedLevels);
  const bestScoreByLevel = sanitizeNumberRecord(parsed.bestScoreByLevel, {
    min: 0,
    max: MAX_SCORE,
  });
  const rawPerfect = sanitizeIntArray(parsed.perfectLevels);
  for (const [idStr, sc] of Object.entries(bestScoreByLevel)) {
    if (sc >= MAX_SCORE) rawPerfect.push(Number(idStr));
  }
  const perfectLevels = Array.from(new Set(rawPerfect)).sort((a, b) => a - b);
  const inferredEndless = computeInferredEndless(completedLevels);

  const highestUnlocked =
    typeof parsed.highestUnlocked === 'number' &&
    Number.isFinite(parsed.highestUnlocked) &&
    parsed.highestUnlocked >= 1 &&
    parsed.highestUnlocked < DAILY_LEVEL_ID_BASE
      ? Math.floor(parsed.highestUnlocked)
      : 1;

  const totalLevelsCleared =
    typeof parsed.totalLevelsCleared === 'number' &&
    Number.isFinite(parsed.totalLevelsCleared) &&
    parsed.totalLevelsCleared >= completedLevels.length
      ? Math.floor(parsed.totalLevelsCleared)
      : completedLevels.length;

  const highestEndlessCleared =
    typeof parsed.highestEndlessCleared === 'number' &&
    Number.isFinite(parsed.highestEndlessCleared) &&
    parsed.highestEndlessCleared < DAILY_LEVEL_ID_BASE &&
    parsed.highestEndlessCleared >= inferredEndless
      ? Math.floor(parsed.highestEndlessCleared)
      : inferredEndless;

  const out: SaveData = {
    schemaVersion: SAVE_SCHEMA_VERSION,
    highestUnlocked,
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
    colorblindMarks:
      typeof parsed.colorblindMarks === 'boolean' ? parsed.colorblindMarks : def.colorblindMarks,
    ironmanMode: typeof parsed.ironmanMode === 'boolean' ? parsed.ironmanMode : def.ironmanMode,
    bestMovesByLevel: sanitizeNumberRecord(parsed.bestMovesByLevel, { min: 0, integer: true }),
    bestTimeByLevel: sanitizeNumberRecord(parsed.bestTimeByLevel, { min: 0 }),
    bestScoreByLevel,
    bestMedalByLevel: sanitizeMedalRecord(parsed.bestMedalByLevel),
    bestWrapsByLevel: sanitizeNumberRecord(parsed.bestWrapsByLevel, { min: 0, integer: true }),
    bestBlockedByLevel: sanitizeNumberRecord(parsed.bestBlockedByLevel, { min: 0, integer: true }),
    ironmanClearedLevels: sanitizeIntArray(parsed.ironmanClearedLevels),
    dailyBestByDate: sanitizeDailyBestRecord(parsed.dailyBestByDate),
    puristStreak:
      typeof parsed.puristStreak === 'number' &&
      Number.isInteger(parsed.puristStreak) &&
      parsed.puristStreak >= 0
        ? parsed.puristStreak
        : 0,
    totalLevelsCleared,
    highestEndlessCleared,
  };

  const dailyStreak = sanitizeDailyStreak(parsed.dailyStreak);
  if (dailyStreak) out.dailyStreak = dailyStreak;

  const displayName = sanitizeDisplayName(parsed.playerDisplayName);
  if (displayName) out.playerDisplayName = displayName;

  if (
    typeof parsed.currentLevelId === 'number' &&
    Number.isInteger(parsed.currentLevelId) &&
    parsed.currentLevelId >= 1 &&
    parsed.currentLevelId < DAILY_LEVEL_ID_BASE
  ) {
    out.currentLevelId = parsed.currentLevelId;
  }
  if (
    typeof parsed.updatedAt === 'number' &&
    Number.isFinite(parsed.updatedAt) &&
    parsed.updatedAt >= 0
  ) {
    out.updatedAt = parsed.updatedAt;
  }

  return out;
}

export function parseSaveData(raw: string | null): SaveData {
  if (!raw) return createDefaultSaveData();
  try {
    return normalizeSaveObject(JSON.parse(raw));
  } catch {
    return createDefaultSaveData();
  }
}

export function mergeSaveData(a: SaveData, b: SaveData): SaveData {
  const completedLevels = Array.from(new Set([...a.completedLevels, ...b.completedLevels])).sort(
    (x, y) => x - y
  );
  const perfectLevels = Array.from(new Set([...a.perfectLevels, ...b.perfectLevels])).sort(
    (x, y) => x - y
  );
  const ironmanClearedLevels = Array.from(
    new Set([...(a.ironmanClearedLevels ?? []), ...(b.ironmanClearedLevels ?? [])])
  ).sort((x, y) => x - y);

  const bestMovesByLevel: Record<number, number> = { ...a.bestMovesByLevel };
  for (const [k, v] of Object.entries(b.bestMovesByLevel)) {
    const id = Number(k);
    const prev = bestMovesByLevel[id];
    bestMovesByLevel[id] = prev === undefined ? v : Math.min(prev, v);
  }

  const bestTimeByLevel: Record<number, number> = { ...a.bestTimeByLevel };
  for (const [k, v] of Object.entries(b.bestTimeByLevel)) {
    const id = Number(k);
    const prev = bestTimeByLevel[id];
    bestTimeByLevel[id] = prev === undefined ? v : Math.min(prev, v);
  }

  const bestScoreByLevel: Record<number, number> = { ...a.bestScoreByLevel };
  for (const [k, v] of Object.entries(b.bestScoreByLevel)) {
    const id = Number(k);
    const prev = bestScoreByLevel[id];
    bestScoreByLevel[id] = prev === undefined ? v : Math.max(prev, v);
  }

  const bestMedalByLevel: Record<number, MedalTier> = { ...(a.bestMedalByLevel ?? {}) };
  for (const [k, v] of Object.entries(b.bestMedalByLevel ?? {})) {
    const id = Number(k);
    const prev = bestMedalByLevel[id];
    if (medalRank(v) > medalRank(prev)) bestMedalByLevel[id] = v;
  }

  const bestWrapsByLevel: Record<number, number> = { ...(a.bestWrapsByLevel ?? {}) };
  for (const [k, v] of Object.entries(b.bestWrapsByLevel ?? {})) {
    const id = Number(k);
    const prev = bestWrapsByLevel[id];
    bestWrapsByLevel[id] = prev === undefined ? v : Math.min(prev, v);
  }

  const bestBlockedByLevel: Record<number, number> = { ...(a.bestBlockedByLevel ?? {}) };
  for (const [k, v] of Object.entries(b.bestBlockedByLevel ?? {})) {
    const id = Number(k);
    const prev = bestBlockedByLevel[id];
    bestBlockedByLevel[id] = prev === undefined ? v : Math.min(prev, v);
  }

  const dailyBestByDate: Record<string, DailyBestEntry> = { ...(a.dailyBestByDate ?? {}) };
  for (const [dateKey, entry] of Object.entries(b.dailyBestByDate ?? {})) {
    const prev = dailyBestByDate[dateKey];
    if (!prev || isBetterDailyEntry(entry, prev)) {
      dailyBestByDate[dateKey] = entry;
    }
  }

  let dailyStreak: DailyStreakState | undefined;
  if (a.dailyStreak && b.dailyStreak) {
    if (b.dailyStreak.lastDate > a.dailyStreak.lastDate) {
      dailyStreak = b.dailyStreak;
    } else if (a.dailyStreak.lastDate > b.dailyStreak.lastDate) {
      dailyStreak = a.dailyStreak;
    } else {
      dailyStreak =
        b.dailyStreak.count >= a.dailyStreak.count ? b.dailyStreak : a.dailyStreak;
    }
  } else {
    dailyStreak = b.dailyStreak ?? a.dailyStreak;
  }

  const aTime = a.updatedAt ?? 0;
  const bTime = b.updatedAt ?? 0;
  const newer = bTime >= aTime ? b : a;
  const older = newer === b ? a : b;
  const highestUnlocked = Math.max(a.highestUnlocked, b.highestUnlocked);
  const inferredEndless = computeInferredEndless(completedLevels);

  const merged: SaveData = {
    schemaVersion: SAVE_SCHEMA_VERSION,
    highestUnlocked,
    completedLevels,
    perfectLevels,
    hapticsEnabled: newer.hapticsEnabled,
    iosHapticsEnabled: newer.iosHapticsEnabled,
    reducedMotion: newer.reducedMotion,
    colorblindMarks: newer.colorblindMarks ?? older.colorblindMarks ?? false,
    ironmanMode: newer.ironmanMode ?? older.ironmanMode ?? false,
    bestMovesByLevel,
    bestTimeByLevel,
    bestScoreByLevel,
    bestMedalByLevel,
    bestWrapsByLevel,
    bestBlockedByLevel,
    ironmanClearedLevels,
    dailyBestByDate,
    puristStreak: Math.max(a.puristStreak ?? 0, b.puristStreak ?? 0),
    totalLevelsCleared: Math.max(a.totalLevelsCleared, b.totalLevelsCleared, completedLevels.length),
    highestEndlessCleared: Math.max(
      a.highestEndlessCleared,
      b.highestEndlessCleared,
      inferredEndless
    ),
    updatedAt: Math.max(aTime, bTime),
  };

  if (dailyStreak) merged.dailyStreak = dailyStreak;

  const displayName = newer.playerDisplayName ?? older.playerDisplayName;
  if (displayName) merged.playerDisplayName = displayName;

  if (
    newer.currentLevelId !== undefined &&
    newer.currentLevelId >= 1 &&
    newer.currentLevelId < DAILY_LEVEL_ID_BASE
  ) {
    merged.currentLevelId = newer.currentLevelId;
  } else if (
    older.currentLevelId !== undefined &&
    older.currentLevelId >= 1 &&
    older.currentLevelId < DAILY_LEVEL_ID_BASE
  ) {
    merged.currentLevelId = older.currentLevelId;
  }

  return merged;
}

function recordDiffers<T>(a: Record<string, T> | undefined, b: Record<string, T> | undefined): boolean {
  const ra = a ?? {};
  const rb = b ?? {};
  const keysA = Object.keys(ra);
  const keysB = Object.keys(rb);
  if (keysA.length !== keysB.length) return true;
  for (const k of keysA) {
    const va = ra[k];
    const vb = rb[k];
    if (va === vb) continue;
    if (isPlainObject(va) && isPlainObject(vb)) {
      if (JSON.stringify(va) !== JSON.stringify(vb)) return true;
    } else {
      return true;
    }
  }
  return false;
}

export function hasSaveChanged(prev: SaveData, next: SaveData): boolean {
  if (
    prev.highestUnlocked !== next.highestUnlocked ||
    prev.totalLevelsCleared !== next.totalLevelsCleared ||
    prev.highestEndlessCleared !== next.highestEndlessCleared ||
    prev.completedLevels.length !== next.completedLevels.length ||
    prev.perfectLevels.length !== next.perfectLevels.length ||
    (prev.ironmanClearedLevels?.length ?? 0) !== (next.ironmanClearedLevels?.length ?? 0) ||
    (prev.puristStreak ?? 0) !== (next.puristStreak ?? 0) ||
    prev.dailyStreak?.lastDate !== next.dailyStreak?.lastDate ||
    prev.dailyStreak?.count !== next.dailyStreak?.count ||
    prev.playerDisplayName !== next.playerDisplayName
  ) {
    return true;
  }
  return (
    recordDiffers(prev.bestMovesByLevel, next.bestMovesByLevel) ||
    recordDiffers(prev.bestTimeByLevel, next.bestTimeByLevel) ||
    recordDiffers(prev.bestScoreByLevel, next.bestScoreByLevel) ||
    recordDiffers(prev.bestMedalByLevel, next.bestMedalByLevel) ||
    recordDiffers(prev.bestWrapsByLevel, next.bestWrapsByLevel) ||
    recordDiffers(prev.bestBlockedByLevel, next.bestBlockedByLevel) ||
    recordDiffers(prev.dailyBestByDate, next.dailyBestByDate)
  );
}

export function encodeSandRle(cells: Uint8Array): string {
  if (cells.length === 0) return '';
  const parts: string[] = [];
  let cur = cells[0]!;
  let count = 1;
  for (let i = 1; i < cells.length; i++) {
    const v = cells[i]!;
    if (v === cur) {
      count++;
    } else {
      parts.push(count > 1 ? `${cur}:${count}` : `${cur}`);
      cur = v;
      count = 1;
    }
  }
  parts.push(count > 1 ? `${cur}:${count}` : `${cur}`);
  return parts.join(',');
}

export function decodeSandRle(rle: string, expectedLen: number): Uint8Array | null {
  if (
    typeof rle !== 'string' ||
    !Number.isInteger(expectedLen) ||
    expectedLen <= 0 ||
    expectedLen > MAX_SAND_CELLS
  ) {
    return null;
  }
  if (rle.length === 0) return null;

  const out = new Uint8Array(expectedLen);
  const tokens = rle.split(',');
  let offset = 0;

  for (const tok of tokens) {
    if (!tok) return null;
    const colon = tok.indexOf(':');
    let valStr: string;
    let count = 1;
    if (colon >= 0) {
      if (tok.indexOf(':', colon + 1) >= 0) return null;
      valStr = tok.slice(0, colon);
      const countStr = tok.slice(colon + 1);
      if (!/^\d+$/.test(countStr)) return null;
      count = Number(countStr);
    } else {
      valStr = tok;
    }

    if (!/^\d+$/.test(valStr) || !Number.isInteger(count) || count <= 0) return null;
    const val = Number(valStr);
    if (val < 0 || val > PALETTE_COUNT) return null;
    if (offset + count > expectedLen) return null;

    if (val !== 0) {
      out.fill(val, offset, offset + count);
    }
    offset += count;
  }

  return offset === expectedLen ? out : null;
}

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let idbOpChain: Promise<void> = Promise.resolve();

function openKvDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (cachedDbPromise) return cachedDbPromise;

  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          cachedDbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
  return cachedDbPromise;
}

function enqueueIdbWrite(op: () => Promise<void>): Promise<void> {
  idbOpChain = idbOpChain.then(op, op).catch(() => {
    // Keep queue healthy if an individual transaction fails
  });
  return idbOpChain;
}

export function flushStorageQueue(): Promise<void> {
  return idbOpChain;
}

async function idbGet(key: string): Promise<string | null> {
  await idbOpChain;
  const db = await openKvDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const req = tx.objectStore(IDB_STORE_NAME).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbSet(key: string, value: string): Promise<void> {
  return enqueueIdbWrite(async () => {
    const db = await openKvDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

function idbDelete(key: string): Promise<void> {
  return enqueueIdbWrite(async () => {
    const db = await openKvDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

export function requestPersistentStorage(): void {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {
        // Persistence grant is best-effort
      });
    }
  } catch {
    // Ignore unsupported environments
  }
}

export function loadSaveData(): SaveData {
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    if (current) {
      return parseSaveData(current);
    }
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const migrated = parseSaveData(legacy);
      const serialized = JSON.stringify(migrated);
      void idbSet(STORAGE_KEY, serialized);
      try {
        localStorage.setItem(STORAGE_KEY, serialized);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // Ignore quota failure during migration
      }
      return migrated;
    }
    return createDefaultSaveData();
  } catch {
    return createDefaultSaveData();
  }
}

export function writeSaveData(data: SaveData): boolean {
  data.schemaVersion = SAVE_SCHEMA_VERSION;
  data.updatedAt = Date.now();
  const raw = JSON.stringify(data);
  void idbSet(STORAGE_KEY, raw);
  try {
    localStorage.setItem(STORAGE_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

export async function hydrateSaveFromIdb(): Promise<SaveData | null> {
  const raw = await idbGet(STORAGE_KEY);
  if (!raw) return null;
  return parseSaveData(raw);
}

function isValidDir(val: unknown): val is Dir {
  return val === 'N' || val === 'S' || val === 'E' || val === 'W';
}

function isValidVehicleKind(val: unknown): val is VehicleKind {
  return val === 'car' || val === 'pickup' || val === 'bus';
}

function isValidBus(val: unknown): val is Bus {
  if (!isPlainObject(val)) return false;
  return (
    typeof val.id === 'string' &&
    val.id.length > 0 &&
    typeof val.x === 'number' &&
    Number.isInteger(val.x) &&
    val.x >= 0 &&
    typeof val.y === 'number' &&
    Number.isInteger(val.y) &&
    val.y >= 0 &&
    (val.length === 2 || val.length === 3) &&
    isValidDir(val.dir) &&
    typeof val.color === 'number' &&
    Number.isInteger(val.color) &&
    val.color >= 1 &&
    val.color <= PALETTE_COUNT &&
    typeof val.capacity === 'number' &&
    Number.isInteger(val.capacity) &&
    val.capacity >= 1 &&
    isValidVehicleKind(val.kind) &&
    (val.hidden === undefined || typeof val.hidden === 'boolean')
  );
}

function isValidExitingVehicle(val: unknown): val is ExitingVehicle {
  if (!isPlainObject(val)) return false;
  return (
    isValidBus(val.bus) &&
    (val.mode === 'drive' || val.mode === 'lift') &&
    typeof val.progress === 'number' &&
    Number.isFinite(val.progress) &&
    val.progress >= 0 &&
    val.progress <= 2 &&
    typeof val.duration === 'number' &&
    Number.isFinite(val.duration) &&
    val.duration > 0 &&
    typeof val.distanceCells === 'number' &&
    Number.isFinite(val.distanceCells) &&
    val.distanceCells >= 0 &&
    typeof val.lastPuffProgress === 'number' &&
    Number.isFinite(val.lastPuffProgress) &&
    val.lastPuffProgress >= 0
  );
}

function isValidRoadVehicle(val: unknown): val is RoadVehicle {
  if (!isPlainObject(val)) return false;
  return (
    typeof val.id === 'string' &&
    val.id.length > 0 &&
    isValidBus(val.bus) &&
    typeof val.roadX === 'number' &&
    Number.isFinite(val.roadX) &&
    typeof val.speed === 'number' &&
    Number.isFinite(val.speed) &&
    val.speed >= 0 &&
    typeof val.filled === 'number' &&
    Number.isFinite(val.filled) &&
    val.filled >= 0 &&
    typeof val.displayFilled === 'number' &&
    Number.isFinite(val.displayFilled) &&
    val.displayFilled >= 0 &&
    typeof val.completed === 'boolean' &&
    typeof val.laneProgress === 'number' &&
    Number.isFinite(val.laneProgress) &&
    typeof val.vacuumTimer === 'number' &&
    Number.isFinite(val.vacuumTimer) &&
    typeof val.pourStrength === 'number' &&
    Number.isFinite(val.pourStrength) &&
    typeof val.pourOffsetX === 'number' &&
    Number.isFinite(val.pourOffsetX) &&
    typeof val.completePopTimer === 'number' &&
    Number.isFinite(val.completePopTimer) &&
    typeof val.turboPuffTimer === 'number' &&
    Number.isFinite(val.turboPuffTimer)
  );
}

function isValidRunAssists(val: unknown): val is RunAssists {
  if (!isPlainObject(val)) return false;
  return (
    typeof val.extraSlots === 'number' &&
    Number.isInteger(val.extraSlots) &&
    val.extraSlots >= 0 &&
    typeof val.lifts === 'number' &&
    Number.isInteger(val.lifts) &&
    val.lifts >= 0 &&
    typeof val.shuffles === 'number' &&
    Number.isInteger(val.shuffles) &&
    val.shuffles >= 0 &&
    typeof val.undos === 'number' &&
    Number.isInteger(val.undos) &&
    val.undos >= 0
  );
}

function validateSavedRunState(val: unknown): SavedRunState | null {
  if (!isPlainObject(val)) return null;
  const r = val as Partial<SavedRunState>;
  if (
    typeof r.levelId !== 'number' ||
    !Number.isInteger(r.levelId) ||
    r.levelId < 1 ||
    typeof r.width !== 'number' ||
    !Number.isInteger(r.width) ||
    r.width <= 0 ||
    r.width > MAX_SAND_DIMENSION ||
    typeof r.height !== 'number' ||
    !Number.isInteger(r.height) ||
    r.height <= 0 ||
    r.height > MAX_SAND_DIMENSION ||
    r.width * r.height > MAX_SAND_CELLS ||
    typeof r.sandRle !== 'string' ||
    r.sandRle.length === 0 ||
    !Array.isArray(r.parkedBuses) ||
    r.parkedBuses.length > MAX_RUN_VEHICLES ||
    !r.parkedBuses.every(isValidBus) ||
    !Array.isArray(r.exitingVehicles) ||
    r.exitingVehicles.length > MAX_RUN_VEHICLES ||
    !r.exitingVehicles.every(isValidExitingVehicle) ||
    !Array.isArray(r.roadVehicles) ||
    r.roadVehicles.length > MAX_RUN_VEHICLES ||
    !r.roadVehicles.every(isValidRoadVehicle) ||
    !isPlainObject(r.boosters) ||
    typeof r.maxRoadSlots !== 'number' ||
    !Number.isInteger(r.maxRoadSlots) ||
    r.maxRoadSlots < 3 ||
    r.maxRoadSlots > 7 ||
    typeof r.extraSlotsUsed !== 'number' ||
    !Number.isInteger(r.extraSlotsUsed) ||
    r.extraSlotsUsed < 0 ||
    r.extraSlotsUsed > 2 ||
    typeof r.moves !== 'number' ||
    !Number.isInteger(r.moves) ||
    r.moves < 0 ||
    typeof r.elapsedSeconds !== 'number' ||
    !Number.isFinite(r.elapsedSeconds) ||
    r.elapsedSeconds < 0 ||
    typeof r.initialGrains !== 'number' ||
    !Number.isInteger(r.initialGrains) ||
    r.initialGrains < 1 ||
    r.initialGrains > r.width * r.height
  ) {
    return null;
  }

  const b = r.boosters as Record<string, unknown>;
  if (
    typeof b.lift !== 'number' ||
    !Number.isInteger(b.lift) ||
    b.lift < 0 ||
    b.lift > 99 ||
    typeof b.extraSlot !== 'number' ||
    !Number.isInteger(b.extraSlot) ||
    b.extraSlot < 0 ||
    b.extraSlot > 99 ||
    typeof b.shuffle !== 'number' ||
    !Number.isInteger(b.shuffle) ||
    b.shuffle < 0 ||
    b.shuffle > 99
  ) {
    return null;
  }

  if (r.assists !== undefined && !isValidRunAssists(r.assists)) return null;
  if (r.blockedTaps !== undefined && (!Number.isInteger(r.blockedTaps) || r.blockedTaps < 0)) {
    return null;
  }
  if (r.roadFullTaps !== undefined && (!Number.isInteger(r.roadFullTaps) || r.roadFullTaps < 0)) {
    return null;
  }
  if (r.roadWraps !== undefined && (!Number.isInteger(r.roadWraps) || r.roadWraps < 0)) {
    return null;
  }
  if (r.combo !== undefined && (!Number.isInteger(r.combo) || r.combo < 0)) return null;
  if (r.comboMax !== undefined && (!Number.isInteger(r.comboMax) || r.comboMax < 0)) return null;
  if (r.runSeed !== undefined && !Number.isFinite(r.runSeed)) return null;
  if (r.ironman !== undefined && typeof r.ironman !== 'boolean') return null;
  if (r.dailyDate !== undefined && !DATE_KEY_RE.test(r.dailyDate)) return null;
  if (r.boardKey !== undefined && typeof r.boardKey !== 'string') return null;

  return r as SavedRunState;
}

export function saveRunState(run: SavedRunState): boolean {
  const payload: SavedRunState = {
    ...run,
    schemaVersion: SAVE_SCHEMA_VERSION,
  };
  const raw = JSON.stringify(payload);
  void idbSet(RUN_STORAGE_KEY, raw);
  try {
    localStorage.setItem(RUN_STORAGE_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

export function loadRunState(): SavedRunState | null {
  try {
    const raw = localStorage.getItem(RUN_STORAGE_KEY);
    if (!raw) return null;
    return validateSavedRunState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function hydrateRunFromIdb(): Promise<SavedRunState | null> {
  const raw = await idbGet(RUN_STORAGE_KEY);
  if (!raw) return null;
  try {
    return validateSavedRunState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function clearRunState(): void {
  void idbDelete(RUN_STORAGE_KEY);
  try {
    localStorage.removeItem(RUN_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function clearPlayerToken(): void {
  void idbDelete(PLAYER_TOKEN_STORAGE_KEY);
  try {
    localStorage.removeItem(PLAYER_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

function generateRandomTokenHex(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    throw new Error('Secure randomness unavailable');
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Reads the anonymous 128-bit leaderboard player token from `localStorage`.
 * Strictly isolated from `SaveData` and `SAND1-` backup codes so sharing
 * progress never leaks leaderboard identity.
 */
export function getPlayerToken(): string | null {
  try {
    const raw = localStorage.getItem(PLAYER_TOKEN_STORAGE_KEY);
    return raw && PLAYER_TOKEN_RE.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function getOrCreatePlayerToken(): string {
  const existing = getPlayerToken();
  if (existing) return existing;
  const fresh = generateRandomTokenHex();
  void idbSet(PLAYER_TOKEN_STORAGE_KEY, fresh);
  try {
    localStorage.setItem(PLAYER_TOKEN_STORAGE_KEY, fresh);
  } catch {
    // Keep session token usable via IDB mirror if localStorage is full/blocked
  }
  return fresh;
}

export async function hydratePlayerTokenFromIdb(): Promise<string | null> {
  const raw = await idbGet(PLAYER_TOKEN_STORAGE_KEY);
  if (!raw || !PLAYER_TOKEN_RE.test(raw)) return null;
  const current = getPlayerToken();
  if (current) return current;
  try {
    localStorage.setItem(PLAYER_TOKEN_STORAGE_KEY, raw);
  } catch {
    // Ignore quota failure
  }
  return raw;
}

export async function sha256Hex(input: string): Promise<string | null> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle?.digest) return null;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    const arr = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < arr.length; i++) {
      hex += arr[i]!.toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return null;
  }
}

export function defaultDisplayNameFromHash(hex: string): string {
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    const byte = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
    suffix += HANDLE_ALPHABET[byte % HANDLE_ALPHABET.length]!;
  }
  return `Sand-${suffix}`;
}

export async function peekDisplayName(
  save?: Pick<SaveData, 'playerDisplayName'>
): Promise<string> {
  const current = save?.playerDisplayName?.trim();
  if (current) return current;
  const token = getPlayerToken();
  if (!token) return '';
  const hash = await sha256Hex(token);
  return hash ? defaultDisplayNameFromHash(hash) : '';
}

export async function getOrCreateDisplayName(
  save?: Pick<SaveData, 'playerDisplayName'>
): Promise<string> {
  const current = save?.playerDisplayName?.trim();
  if (current) return current;
  const token = getOrCreatePlayerToken();
  const hash = await sha256Hex(token);
  return hash ? defaultDisplayNameFromHash(hash) : '';
}

export function resetSaveData(
  options: { clearFeedback?: boolean; resetIdentity?: boolean } = {}
): SaveData {
  const prior = !options.resetIdentity ? loadSaveData() : null;
  const fresh = createDefaultSaveData();
  if (prior?.playerDisplayName) {
    fresh.playerDisplayName = prior.playerDisplayName;
  }
  clearRunState();
  if (options.clearFeedback) {
    clearFeedbackHistory();
  }
  if (options.resetIdentity) {
    clearPlayerToken();
  }
  writeSaveData(fresh);
  return fresh;
}

export function isLocalStorageAvailable(): boolean {
  const probeKey = '__vspvg_probe__';
  try {
    localStorage.setItem(probeKey, '1');
    const back = localStorage.getItem(probeKey);
    localStorage.removeItem(probeKey);
    return back === '1';
  } catch {
    return false;
  }
}

export function detectInAppBrowser(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : ''
): string | null {
  if (!userAgent) return null;
  if (/Teams\/|TeamsMobile/i.test(userAgent)) return 'Microsoft Teams';
  if (/Slack\//i.test(userAgent)) return 'Slack';
  if (/Outlook/i.test(userAgent)) return 'Outlook';
  if (/FBAN|FBAV/i.test(userAgent)) return 'Facebook';
  if (/Instagram/i.test(userAgent)) return 'Instagram';
  if (/LinkedInApp/i.test(userAgent)) return 'LinkedIn';
  if (/Line\//i.test(userAgent)) return 'LINE';
  if (/Snapchat/i.test(userAgent)) return 'Snapchat';
  if (/BytedanceWebview|musical_ly|TikTok/i.test(userAgent)) return 'TikTok';
  if (/Twitter/i.test(userAgent)) return 'X / Twitter';
  if (/MicroMessenger/i.test(userAgent)) return 'WeChat';
  if (/GSA\//i.test(userAgent)) return 'Google App';
  if (/;\s*wv[);]/i.test(userAgent)) return 'in-app browser';
  return null;
}

function fnv1aHex(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function utf8ToBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUtf8(b64: string): string {
  const padLen = (4 - (b64.length % 4)) % 4;
  const std = b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  const binary = atob(std);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/**
 * Encodes local save data into a portable UTF-8-safe, FNV-1a-checksummed backup
 * code (`SAND1-<b64url>.<hex8>`). Strictly for local transfer; never trusted by
 * remote leaderboards.
 */
export function encodeSaveCode(data: SaveData): string {
  const compact = {
    v: SAVE_SCHEMA_VERSION,
    h: data.highestUnlocked,
    c: data.completedLevels,
    p: data.perfectLevels,
    m: data.bestMovesByLevel,
    t: data.bestTimeByLevel,
    s: data.bestScoreByLevel,
    n: data.totalLevelsCleared,
    e: data.highestEndlessCleared,
    hp: data.hapticsEnabled,
    ih: data.iosHapticsEnabled,
    rm: data.reducedMotion,
    cb: data.colorblindMarks ?? false,
    im: data.ironmanMode ?? false,
    bm: data.bestMedalByLevel ?? {},
    bw: data.bestWrapsByLevel ?? {},
    bb: data.bestBlockedByLevel ?? {},
    ic: data.ironmanClearedLevels ?? [],
    db: data.dailyBestByDate ?? {},
    ds: data.dailyStreak,
    ps: data.puristStreak ?? 0,
    dn: data.playerDisplayName,
    cl: data.currentLevelId,
    u: data.updatedAt,
  };
  const b64 = utf8ToBase64Url(JSON.stringify(compact));
  return `${SAVE_CODE_PREFIX}${b64}.${fnv1aHex(b64)}`;
}

export function decodeSaveCode(raw: string): SaveData | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length > MAX_SAVE_CODE_LENGTH || !trimmed.startsWith(SAVE_CODE_PREFIX)) {
    return null;
  }
  const rest = trimmed.slice(SAVE_CODE_PREFIX.length);
  const dotIdx = rest.indexOf('.');
  let body: string;
  if (dotIdx >= 0) {
    if (rest.indexOf('.', dotIdx + 1) >= 0) return null;
    body = rest.slice(0, dotIdx);
    const checksum = rest.slice(dotIdx + 1);
    if (!body || !/^[A-Za-z0-9\-_]+$/.test(body) || !/^[0-9a-f]{8}$/.test(checksum)) {
      return null;
    }
    if (fnv1aHex(body) !== checksum) return null;
  } else {
    body = rest;
    if (!body || !/^[A-Za-z0-9\-_]+$/.test(body)) return null;
  }

  try {
    const json = base64UrlToUtf8(body);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    if (!isPlainObject(parsed) || (parsed.v !== 1 && parsed.v !== 2)) return null;
    if (
      typeof parsed.h !== 'number' ||
      !Number.isInteger(parsed.h) ||
      parsed.h < 1 ||
      parsed.h >= DAILY_LEVEL_ID_BASE
    ) {
      return null;
    }

    return normalizeSaveObject({
      schemaVersion: SAVE_SCHEMA_VERSION,
      highestUnlocked: parsed.h,
      completedLevels: parsed.c,
      perfectLevels: parsed.p,
      bestMovesByLevel: parsed.m,
      bestTimeByLevel: parsed.t,
      bestScoreByLevel: parsed.s,
      totalLevelsCleared: parsed.n,
      highestEndlessCleared: parsed.e,
      hapticsEnabled: parsed.hp,
      iosHapticsEnabled: parsed.ih,
      reducedMotion: parsed.rm,
      colorblindMarks: parsed.cb,
      ironmanMode: parsed.im,
      bestMedalByLevel: parsed.bm,
      bestWrapsByLevel: parsed.bw,
      bestBlockedByLevel: parsed.bb,
      ironmanClearedLevels: parsed.ic,
      dailyBestByDate: parsed.db,
      dailyStreak: parsed.ds,
      puristStreak: parsed.ps,
      playerDisplayName: parsed.dn,
      currentLevelId: parsed.cl,
      updatedAt: parsed.u,
    });
  } catch {
    return null;
  }
}
