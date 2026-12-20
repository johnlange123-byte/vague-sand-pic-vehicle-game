import { CAMPAIGN_LEVEL_COUNT, isDailyLevelId } from '../game/levels';
import type { LevelDef } from '../game/types';
import { getOrCreatePlayerToken, getPlayerToken, sha256Hex } from './storage';

export type LeaderboardErrorKind =
  | 'unconfigured'
  | 'offline'
  | 'rate_limited'
  | 'invalid'
  | 'error';

export type LeaderboardMedal = 'bronze' | 'silver' | 'gold';

export interface LeaderboardRow {
  rank: number;
  playerId: string;
  displayName: string;
  medal: LeaderboardMedal;
  medalTier: number;
  score: number;
  roadWraps: number;
  blockedTaps: number;
  durationMs: number;
  extraSlots: number;
  lifts: number;
  shuffles: number;
  undos: number;
  updatedAt: number;
}

export interface LeaderboardFetchResult {
  ok: boolean;
  boardKey: string;
  top: LeaderboardRow[];
  self: LeaderboardRow | null;
  totalPlayers: number;
  errorKind?: LeaderboardErrorKind;
  error?: string;
}

export interface SubmitScoreInput {
  boardKey: string;
  displayName?: string;
  extraSlots: number;
  lifts: number;
  shuffles: number;
  undos: number;
  blockedTaps: number;
  roadWraps: number;
  durationMs: number;
  appVersion?: string;
}

export interface SubmitScoreResult {
  ok: boolean;
  accepted: boolean;
  improved: boolean;
  boardKey: string;
  score?: number;
  medal?: LeaderboardMedal;
  personalBest: LeaderboardRow | null;
  rank: number | null;
  totalPlayers: number;
  rival: LeaderboardRow | null;
  errorKind?: LeaderboardErrorKind;
  error?: string;
}

export interface UpdateNameResult {
  ok: boolean;
  displayName?: string;
  updatedRows?: number;
  errorKind?: LeaderboardErrorKind;
  error?: string;
}

const REQUEST_TIMEOUT_MS = 8_000;
const DISPLAY_NAME_CHARS_RE = /^[\x20-\x7E]{2,16}$/;
const FORBIDDEN_NAME_CHARS_RE = /[<>&"'`\\]/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export function getLeaderboardUrl(): string {
  const env = import.meta.env as Record<string, unknown> | undefined;
  const raw = env?.VITE_LEADERBOARD_URL;
  return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
}

export function isLeaderboardConfigured(baseUrl = getLeaderboardUrl()): boolean {
  return baseUrl.length > 0;
}

/**
 * Returns the Wave 3 leaderboard key for campaign (`1..81`) or Daily levels,
 * or `null` for Photo Mode custom stages and Endless (`#82+`).
 */
export function buildBoardKey(
  level: Pick<LevelDef, 'id' | 'dailyDate' | 'isCustom'>,
  ironman: boolean
): string | null {
  if (level.isCustom) return null;
  const suffix = ironman ? ':ironman' : '';
  if (level.dailyDate && DATE_KEY_RE.test(level.dailyDate) && isDailyLevelId(level.id)) {
    return `daily:${level.dailyDate}${suffix}`;
  }
  if (Number.isInteger(level.id) && level.id >= 1 && level.id <= CAMPAIGN_LEVEL_COUNT) {
    return `campaign:${level.id}${suffix}`;
  }
  return null;
}

export function validateDisplayNameClient(
  raw: string
): { ok: true; displayName: string } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 2 || trimmed.length > 16) {
    return { ok: false, error: 'Handle must be 2–16 characters.' };
  }
  if (!DISPLAY_NAME_CHARS_RE.test(trimmed) || FORBIDDEN_NAME_CHARS_RE.test(trimmed)) {
    return { ok: false, error: 'Use letters, numbers, spaces, or basic symbols (no < > & " \' ` \\).' };
  }
  return { ok: true, displayName: trimmed };
}

export async function getPlayerPublicId(createIfMissing = false): Promise<string | null> {
  const token = createIfMissing ? getOrCreatePlayerToken() : getPlayerToken();
  if (!token) return null;
  return sha256Hex(token);
}

function isValidRow(val: unknown): val is LeaderboardRow {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r.rank === 'number' &&
    Number.isInteger(r.rank) &&
    r.rank >= 1 &&
    typeof r.playerId === 'string' &&
    SHA256_HEX_RE.test(r.playerId) &&
    typeof r.displayName === 'string' &&
    (r.medal === 'bronze' || r.medal === 'silver' || r.medal === 'gold') &&
    typeof r.medalTier === 'number' &&
    Number.isInteger(r.medalTier) &&
    typeof r.score === 'number' &&
    Number.isFinite(r.score) &&
    typeof r.roadWraps === 'number' &&
    Number.isFinite(r.roadWraps) &&
    typeof r.blockedTaps === 'number' &&
    Number.isFinite(r.blockedTaps) &&
    typeof r.durationMs === 'number' &&
    Number.isFinite(r.durationMs) &&
    typeof r.extraSlots === 'number' &&
    typeof r.lifts === 'number' &&
    typeof r.shuffles === 'number' &&
    typeof r.undos === 'number' &&
    typeof r.updatedAt === 'number'
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function classifyHttpError(status: number): LeaderboardErrorKind {
  if (status === 429) return 'rate_limited';
  if (status >= 400 && status < 500) return 'invalid';
  return 'error';
}

export async function fetchLeaderboard(
  boardKey: string,
  limit = 25,
  options: { baseUrl?: string; fetchImpl?: typeof fetch; playerId?: string | null } = {}
): Promise<LeaderboardFetchResult> {
  const baseUrl = (options.baseUrl ?? getLeaderboardUrl()).trim().replace(/\/+$/, '');
  if (!baseUrl) {
    return {
      ok: false,
      boardKey,
      top: [],
      self: null,
      totalPlayers: 0,
      errorKind: 'unconfigured',
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const playerId =
    options.playerId !== undefined ? options.playerId : await getPlayerPublicId(false);

  const params = new URLSearchParams({ board: boardKey, limit: String(safeLimit) });
  if (playerId && SHA256_HEX_RE.test(playerId)) {
    params.set('playerId', playerId);
  }

  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/v1/leaderboard?${params.toString()}`,
      { method: 'GET' },
      fetchImpl
    );
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || data.ok !== true) {
      return {
        ok: false,
        boardKey,
        top: [],
        self: null,
        totalPlayers: 0,
        errorKind: classifyHttpError(res.status),
        error: typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`,
      };
    }

    const rawTop = Array.isArray(data.top) ? data.top : [];
    const top = rawTop.filter(isValidRow);
    const self = isValidRow(data.self) ? data.self : null;
    const totalPlayers =
      typeof data.totalPlayers === 'number' && Number.isInteger(data.totalPlayers)
        ? Math.max(0, data.totalPlayers)
        : top.length;

    return { ok: true, boardKey, top, self, totalPlayers };
  } catch (err) {
    return {
      ok: false,
      boardKey,
      top: [],
      self: null,
      totalPlayers: 0,
      errorKind: 'offline',
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function submitRunScore(
  input: SubmitScoreInput,
  options: { baseUrl?: string; fetchImpl?: typeof fetch; playerToken?: string } = {}
): Promise<SubmitScoreResult> {
  const baseUrl = (options.baseUrl ?? getLeaderboardUrl()).trim().replace(/\/+$/, '');
  if (!baseUrl) {
    return {
      ok: false,
      accepted: false,
      improved: false,
      boardKey: input.boardKey,
      personalBest: null,
      rank: null,
      totalPlayers: 0,
      rival: null,
      errorKind: 'unconfigured',
    };
  }

  let playerToken: string;
  try {
    playerToken = options.playerToken ?? getOrCreatePlayerToken();
  } catch {
    return {
      ok: false,
      accepted: false,
      improved: false,
      boardKey: input.boardKey,
      personalBest: null,
      rank: null,
      totalPlayers: 0,
      rival: null,
      errorKind: 'error',
      error: 'identity_unavailable',
    };
  }

  // Never send client-computed score, medal, or SAND1- transfer data.
  const bodyPayload = {
    boardKey: input.boardKey,
    playerToken,
    displayName: input.displayName,
    extraSlots: Math.max(0, Math.floor(input.extraSlots)),
    lifts: Math.max(0, Math.floor(input.lifts)),
    shuffles: Math.max(0, Math.floor(input.shuffles)),
    undos: Math.max(0, Math.floor(input.undos)),
    blockedTaps: Math.max(0, Math.floor(input.blockedTaps)),
    roadWraps: Math.max(0, Math.floor(input.roadWraps)),
    durationMs: Math.max(0, Math.round(input.durationMs)),
    appVersion: input.appVersion ?? '1.0.0',
  };

  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/v1/score`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      },
      options.fetchImpl ?? fetch
    );
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || data.ok !== true) {
      return {
        ok: false,
        accepted: false,
        improved: false,
        boardKey: input.boardKey,
        personalBest: null,
        rank: null,
        totalPlayers: 0,
        rival: null,
        errorKind: classifyHttpError(res.status),
        error: typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      accepted: Boolean(data.accepted),
      improved: Boolean(data.improved),
      boardKey: input.boardKey,
      score: typeof data.score === 'number' ? data.score : undefined,
      medal:
        data.medal === 'bronze' || data.medal === 'silver' || data.medal === 'gold'
          ? data.medal
          : undefined,
      personalBest: isValidRow(data.personalBest) ? data.personalBest : null,
      rank: typeof data.rank === 'number' && Number.isInteger(data.rank) ? data.rank : null,
      totalPlayers:
        typeof data.totalPlayers === 'number' && Number.isInteger(data.totalPlayers)
          ? Math.max(0, data.totalPlayers)
          : 0,
      rival: isValidRow(data.rival) ? data.rival : null,
    };
  } catch (err) {
    return {
      ok: false,
      accepted: false,
      improved: false,
      boardKey: input.boardKey,
      personalBest: null,
      rank: null,
      totalPlayers: 0,
      rival: null,
      errorKind: 'offline',
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function updateLeaderboardName(
  displayName: string,
  options: { baseUrl?: string; fetchImpl?: typeof fetch; playerToken?: string } = {}
): Promise<UpdateNameResult> {
  const check = validateDisplayNameClient(displayName);
  if (!check.ok) {
    return { ok: false, errorKind: 'invalid', error: check.error };
  }

  const baseUrl = (options.baseUrl ?? getLeaderboardUrl()).trim().replace(/\/+$/, '');
  if (!baseUrl) {
    return { ok: false, displayName: check.displayName, errorKind: 'unconfigured' };
  }

  let playerToken: string;
  try {
    playerToken = options.playerToken ?? getOrCreatePlayerToken();
  } catch {
    return { ok: false, errorKind: 'error', error: 'identity_unavailable' };
  }

  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/v1/profile`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerToken, displayName: check.displayName }),
      },
      options.fetchImpl ?? fetch
    );
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || data.ok !== true) {
      const code = typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`;
      const friendly =
        code === 'disallowed_display_name'
          ? 'Please choose a different handle.'
          : code === 'rate_limited'
            ? 'Too many changes — wait a minute.'
            : code === 'invalid_display_name'
              ? 'Handle must be 2–16 printable ASCII characters.'
              : code;
      return {
        ok: false,
        errorKind: classifyHttpError(res.status),
        error: friendly,
      };
    }

    return {
      ok: true,
      displayName:
        typeof data.displayName === 'string' ? data.displayName : check.displayName,
      updatedRows:
        typeof data.updatedRows === 'number' && Number.isInteger(data.updatedRows)
          ? Math.max(0, data.updatedRows)
          : 0,
    };
  } catch (err) {
    return {
      ok: false,
      errorKind: 'offline',
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
