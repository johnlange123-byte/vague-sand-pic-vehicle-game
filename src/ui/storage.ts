import { CAMPAIGN_LEVEL_COUNT } from '../game/levels';
import type { SaveData, SavedRunState } from '../game/types';

export const STORAGE_KEY = 'vspvg-save-v1';
export const LEGACY_STORAGE_KEY = 'sandy-bus-save-v1';
export const RUN_STORAGE_KEY = 'vspvg-run-v1';

const IDB_DB_NAME = 'vspvg-store-v1';
const IDB_STORE_NAME = 'kv';
const SAVE_CODE_PREFIX = 'SAND1-';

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

    const out: SaveData = {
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

    if (
      typeof parsed.currentLevelId === 'number' &&
      Number.isInteger(parsed.currentLevelId) &&
      parsed.currentLevelId >= 1
    ) {
      out.currentLevelId = parsed.currentLevelId;
    }
    if (typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) && parsed.updatedAt >= 0) {
      out.updatedAt = parsed.updatedAt;
    }

    return out;
  } catch {
    return def;
  }
}

export function mergeSaveData(a: SaveData, b: SaveData): SaveData {
  const completedLevels = Array.from(new Set([...a.completedLevels, ...b.completedLevels])).sort(
    (x, y) => x - y
  );
  const perfectLevels = Array.from(new Set([...a.perfectLevels, ...b.perfectLevels])).sort(
    (x, y) => x - y
  );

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

  const aTime = a.updatedAt ?? 0;
  const bTime = b.updatedAt ?? 0;
  const newer = bTime >= aTime ? b : a;
  const highestUnlocked = Math.max(a.highestUnlocked, b.highestUnlocked);
  const inferredEndless = completedLevels.reduce(
    (m, id) => (id > CAMPAIGN_LEVEL_COUNT && id > m ? id : m),
    0
  );

  const merged: SaveData = {
    highestUnlocked,
    completedLevels,
    perfectLevels,
    hapticsEnabled: newer.hapticsEnabled,
    iosHapticsEnabled: newer.iosHapticsEnabled,
    reducedMotion: newer.reducedMotion,
    bestMovesByLevel,
    bestTimeByLevel,
    bestScoreByLevel,
    totalLevelsCleared: Math.max(a.totalLevelsCleared, b.totalLevelsCleared, completedLevels.length),
    highestEndlessCleared: Math.max(
      a.highestEndlessCleared,
      b.highestEndlessCleared,
      inferredEndless
    ),
    updatedAt: Math.max(aTime, bTime),
  };

  if (newer.currentLevelId !== undefined && newer.currentLevelId >= 1) {
    merged.currentLevelId = newer.currentLevelId;
  } else if (a.currentLevelId !== undefined && a.currentLevelId >= 1) {
    merged.currentLevelId = a.currentLevelId;
  } else if (b.currentLevelId !== undefined && b.currentLevelId >= 1) {
    merged.currentLevelId = b.currentLevelId;
  }

  return merged;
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
  if (typeof rle !== 'string' || !Number.isInteger(expectedLen) || expectedLen <= 0) return null;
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

    if (!/^[0-7]$/.test(valStr) || !Number.isInteger(count) || count <= 0) return null;
    if (offset + count > expectedLen) return null;

    const val = Number(valStr);
    if (val !== 0) {
      out.fill(val, offset, offset + count);
    }
    offset += count;
  }

  return offset === expectedLen ? out : null;
}

function openKvDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key: string): Promise<string | null> {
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

async function idbSet(key: string, value: string): Promise<void> {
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
}

async function idbDelete(key: string): Promise<void> {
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
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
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

function validateSavedRunState(val: unknown): SavedRunState | null {
  if (!val || typeof val !== 'object') return null;
  const r = val as Partial<SavedRunState>;
  if (
    typeof r.levelId !== 'number' ||
    !Number.isInteger(r.levelId) ||
    r.levelId < 1 ||
    typeof r.width !== 'number' ||
    !Number.isInteger(r.width) ||
    r.width <= 0 ||
    typeof r.height !== 'number' ||
    !Number.isInteger(r.height) ||
    r.height <= 0 ||
    typeof r.sandRle !== 'string' ||
    r.sandRle.length === 0 ||
    !Array.isArray(r.parkedBuses) ||
    !Array.isArray(r.exitingVehicles) ||
    !Array.isArray(r.roadVehicles) ||
    !r.boosters ||
    typeof r.boosters !== 'object' ||
    typeof r.maxRoadSlots !== 'number' ||
    !Number.isFinite(r.maxRoadSlots) ||
    typeof r.extraSlotsUsed !== 'number' ||
    !Number.isFinite(r.extraSlotsUsed) ||
    typeof r.moves !== 'number' ||
    !Number.isFinite(r.moves) ||
    r.moves < 0 ||
    typeof r.elapsedSeconds !== 'number' ||
    !Number.isFinite(r.elapsedSeconds) ||
    r.elapsedSeconds < 0 ||
    typeof r.initialGrains !== 'number' ||
    !Number.isFinite(r.initialGrains) ||
    r.initialGrains < 1
  ) {
    return null;
  }
  const b = r.boosters as unknown as Record<string, unknown>;
  if (
    typeof b.lift !== 'number' ||
    !Number.isFinite(b.lift) ||
    typeof b.extraSlot !== 'number' ||
    !Number.isFinite(b.extraSlot) ||
    typeof b.shuffle !== 'number' ||
    !Number.isFinite(b.shuffle)
  ) {
    return null;
  }
  return r as SavedRunState;
}

export function saveRunState(run: SavedRunState): boolean {
  const raw = JSON.stringify(run);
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

export function resetSaveData(): SaveData {
  const fresh = createDefaultSaveData();
  clearRunState();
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

export function encodeSaveCode(data: SaveData): string {
  const compact = {
    v: 1,
    h: data.highestUnlocked,
    c: data.completedLevels,
    p: data.perfectLevels,
    m: data.bestMovesByLevel,
    t: data.bestTimeByLevel,
    s: data.bestScoreByLevel,
    n: data.totalLevelsCleared,
    e: data.highestEndlessCleared,
  };
  const b64 = btoa(JSON.stringify(compact))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `${SAVE_CODE_PREFIX}${b64}`;
}

export function decodeSaveCode(raw: string): SaveData | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith(SAVE_CODE_PREFIX)) return null;
  const body = trimmed.slice(SAVE_CODE_PREFIX.length);
  if (!body || !/^[A-Za-z0-9\-_]+$/.test(body)) return null;

  try {
    const padLen = (4 - (body.length % 4)) % 4;
    const std = body.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
    const json = atob(std);
    const parsed = JSON.parse(json) as {
      v?: unknown;
      h?: unknown;
      c?: unknown;
      p?: unknown;
      m?: unknown;
      t?: unknown;
      s?: unknown;
      n?: unknown;
      e?: unknown;
    };
    if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) return null;
    if (typeof parsed.h !== 'number' || !Number.isFinite(parsed.h) || parsed.h < 1) return null;

    return parseSaveData(
      JSON.stringify({
        highestUnlocked: parsed.h,
        completedLevels: parsed.c,
        perfectLevels: parsed.p,
        bestMovesByLevel: parsed.m,
        bestTimeByLevel: parsed.t,
        bestScoreByLevel: parsed.s,
        totalLevelsCleared: parsed.n,
        highestEndlessCleared: parsed.e,
      })
    );
  } catch {
    return null;
  }
}
