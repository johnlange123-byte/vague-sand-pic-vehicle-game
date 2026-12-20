/**
 * Pure Wave 3 leaderboard validation, anti-cheese, scoring, CORS, and D1 query logic.
 * Zero Cloudflare runtime globals so it runs identically in Workers and Vitest.
 */

export const CAMPAIGN_LEVEL_COUNT = 81;
export const MIN_DAILY_DATE = '2026-01-01';
export const MAX_BODY_BYTES = 4096;
export const DEFAULT_LEADERBOARD_LIMIT = 25;
export const MAX_LEADERBOARD_LIMIT = 50;

export const SCORE_PENALTIES = {
  extraSlot: 25,
  lift: 15,
  shuffle: 10,
  undo: 5,
  minScore: 10,
} as const;

export const RATE_LIMITS = {
  tokenPerMinute: 10,
  tokenPerDay: 100,
  ipPerMinute: 20,
  ipPerDay: 200,
} as const;

/**
 * Conservative anti-cheese floors derived from engine.ts physical limits:
 * theoretical TAS lower bound is 3,333ms (7 slots) / 3,799ms (4-slot Ironman);
 * fastest empirical greedy-bot clears on #1/#9/#15/#27 are 37.09s / 38.01s.
 */
export const MIN_DURATION_MS_NORMAL = 5_000;
export const MIN_DURATION_MS_IRONMAN = 6_000;
export const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_ALLOWED_ORIGIN = 'https://johnlange123-byte.github.io';

export type MedalName = 'bronze' | 'silver' | 'gold';

export interface RunMetricsInput {
  extraSlots: number;
  lifts: number;
  shuffles: number;
  undos: number;
  blockedTaps: number;
  roadWraps: number;
  durationMs: number;
}

export interface StoredScoreRow {
  board_key: string;
  player_id: string;
  display_name: string;
  medal_tier: number;
  score: number;
  road_wraps: number;
  blocked_taps: number;
  duration_ms: number;
  extra_slots: number;
  lifts: number;
  shuffles: number;
  undos: number;
  app_version: string;
  created_at: number;
  updated_at: number;
}

export interface LeaderboardRow {
  rank: number;
  playerId: string;
  displayName: string;
  medal: MedalName;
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

export interface ParsedScoreSubmission {
  boardKey: string;
  isIronman: boolean;
  playerToken: string;
  displayName?: string;
  extraSlots: number;
  lifts: number;
  shuffles: number;
  undos: number;
  blockedTaps: number;
  roadWraps: number;
  durationMs: number;
  appVersion: string;
}

export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1StatementLike;
}

export interface WorkerEnv {
  DB: D1DatabaseLike;
  EXTRA_ALLOWED_ORIGINS?: string;
  RATE_LIMIT_SALT?: string;
  MAX_CAMPAIGN_LEVEL?: string;
}

export function resolveMaxCampaignLevel(raw?: string): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : CAMPAIGN_LEVEL_COUNT;
}

export interface LogicResult<T> {
  status: number;
  headers: Record<string, string>;
  body: T;
}

const DAILY_BOARD_RE = /^daily:(\d{4}-\d{2}-\d{2})(:ironman)?$/;
const CAMPAIGN_BOARD_RE = /^campaign:([1-9]\d*)(:ironman)?$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const TOKEN_RE = /^[A-Za-z0-9\-_]{20,128}$/;
const DISPLAY_NAME_CHARS_RE = /^[\x20-\x7E]{2,16}$/;
const FORBIDDEN_NAME_CHARS_RE = /[<>&"'`\\]/;
const LOCALHOST_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

const EXACT_PROFANITY = new Set([
  'ass',
  'asshole',
  'bastard',
  'bitch',
  'cock',
  'crap',
  'cum',
  'cunt',
  'dick',
  'dyke',
  'fag',
  'faggot',
  'fuck',
  'fucker',
  'fucking',
  'kike',
  'nigger',
  'nigga',
  'piss',
  'prick',
  'pussy',
  'rape',
  'rapist',
  'shit',
  'slut',
  'spic',
  'twat',
  'whore',
]);

const SUBSTRING_PROFANITY = [
  'asshole',
  'blowjob',
  'cunt',
  'faggot',
  'fuck',
  'hitler',
  'kike',
  'nazi',
  'nigga',
  'nigger',
  'rapist',
  'retard',
  'shithead',
  'whore',
];

export function formatUtcDateKey(ms = Date.now()): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isRealCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateBoardKey(
  raw: unknown,
  nowMs = Date.now(),
  maxCampaignLevel = CAMPAIGN_LEVEL_COUNT
): { ok: true; boardKey: string; isIronman: boolean } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_board' };
  const key = raw.trim();

  const daily = DAILY_BOARD_RE.exec(key);
  if (daily) {
    const dateStr = daily[1]!;
    if (!isRealCalendarDate(dateStr)) return { ok: false, error: 'invalid_daily_date' };
    const today = formatUtcDateKey(nowMs);
    if (dateStr < MIN_DAILY_DATE || dateStr > today) {
      return { ok: false, error: 'out_of_range_daily_date' };
    }
    return { ok: true, boardKey: key, isIronman: Boolean(daily[2]) };
  }

  const campaign = CAMPAIGN_BOARD_RE.exec(key);
  if (campaign) {
    const levelId = Number(campaign[1]);
    if (!Number.isInteger(levelId) || levelId < 1 || levelId > maxCampaignLevel) {
      return { ok: false, error: 'out_of_range_campaign_id' };
    }
    return { ok: true, boardKey: key, isIronman: Boolean(campaign[2]) };
  }

  return { ok: false, error: 'invalid_board' };
}

export function getMinDurationMs(boardKey: string): number {
  return boardKey.endsWith(':ironman') ? MIN_DURATION_MS_IRONMAN : MIN_DURATION_MS_NORMAL;
}

export function medalTierToName(tier: number): MedalName {
  if (tier >= 3) return 'gold';
  if (tier === 2) return 'silver';
  return 'bronze';
}

export function computeServerScore(input: {
  extraSlots: number;
  lifts: number;
  shuffles: number;
  undos: number;
}): number {
  const raw =
    100 -
    input.extraSlots * SCORE_PENALTIES.extraSlot -
    input.lifts * SCORE_PENALTIES.lift -
    input.shuffles * SCORE_PENALTIES.shuffle -
    input.undos * SCORE_PENALTIES.undo;
  return Math.max(SCORE_PENALTIES.minScore, raw);
}

export function computeServerMedalTier(input: {
  extraSlots: number;
  lifts: number;
  shuffles: number;
  undos: number;
  blockedTaps: number;
}): number {
  if (
    input.extraSlots === 0 &&
    input.lifts === 0 &&
    input.shuffles === 0 &&
    input.undos === 0 &&
    input.blockedTaps === 0
  ) {
    return 3;
  }
  if (input.extraSlots === 0 && input.lifts + input.shuffles + input.undos <= 1) {
    return 2;
  }
  return 1;
}

export function isStrictlyBetterRun(
  candidate: {
    medalTier: number;
    score: number;
    roadWraps: number;
    blockedTaps: number;
    durationMs: number;
  },
  existing: {
    medal_tier: number;
    score: number;
    road_wraps: number;
    blocked_taps: number;
    duration_ms: number;
  }
): boolean {
  if (candidate.medalTier !== existing.medal_tier) {
    return candidate.medalTier > existing.medal_tier;
  }
  if (candidate.score !== existing.score) {
    return candidate.score > existing.score;
  }
  if (candidate.roadWraps !== existing.road_wraps) {
    return candidate.roadWraps < existing.road_wraps;
  }
  if (candidate.blockedTaps !== existing.blocked_taps) {
    return candidate.blockedTaps < existing.blocked_taps;
  }
  return candidate.durationMs < existing.duration_ms;
}

function normalizeForProfanity(name: string): string {
  return name
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's');
}

export function containsProfanity(name: string): boolean {
  const normalized = normalizeForProfanity(name);
  const words = normalized.split(/[^a-z]+/).filter(Boolean);
  for (const w of words) {
    if (EXACT_PROFANITY.has(w)) return true;
  }
  const collapsed = normalized.replace(/[^a-z]+/g, '');
  for (const bad of SUBSTRING_PROFANITY) {
    if (collapsed.includes(bad)) return true;
  }
  return false;
}

export function validateDisplayName(
  raw: unknown
): { ok: true; displayName: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_display_name' };
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!DISPLAY_NAME_CHARS_RE.test(trimmed)) return { ok: false, error: 'invalid_display_name' };
  if (FORBIDDEN_NAME_CHARS_RE.test(trimmed)) return { ok: false, error: 'invalid_display_name' };
  if (containsProfanity(trimmed)) return { ok: false, error: 'disallowed_display_name' };
  return { ok: true, displayName: trimmed };
}

export function defaultDisplayNameFromHash(playerIdHex: string): string {
  const alphabet = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    const byte = parseInt(playerIdHex.slice(i * 2, i * 2 + 2), 16) || 0;
    suffix += alphabet[byte % alphabet.length]!;
  }
  return `Sand-${suffix}`;
}

export function validatePlayerToken(raw: unknown): raw is string {
  return typeof raw === 'string' && TOKEN_RE.test(raw);
}

export function validatePlayerId(raw: unknown): raw is string {
  return typeof raw === 'string' && SHA256_HEX_RE.test(raw);
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < arr.length; i++) {
    hex += arr[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function isIntInRange(val: unknown, min: number, max: number): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max;
}

export function validateScoreSubmission(
  raw: unknown,
  nowMs = Date.now(),
  maxCampaignLevel = CAMPAIGN_LEVEL_COUNT
): { ok: true; data: ParsedScoreSubmission } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'invalid_payload' };
  }
  const obj = raw as Record<string, unknown>;

  const boardRes = validateBoardKey(obj.boardKey, nowMs, maxCampaignLevel);
  if (!boardRes.ok) return boardRes;

  if (!validatePlayerToken(obj.playerToken)) {
    return { ok: false, error: 'invalid_player_token' };
  }

  let displayName: string | undefined;
  if (obj.displayName !== undefined && obj.displayName !== '') {
    const nameRes = validateDisplayName(obj.displayName);
    if (!nameRes.ok) return nameRes;
    displayName = nameRes.displayName;
  }

  if (!isIntInRange(obj.extraSlots, 0, 2)) return { ok: false, error: 'invalid_extra_slots' };
  if (!isIntInRange(obj.lifts, 0, 10)) return { ok: false, error: 'invalid_lifts' };
  if (!isIntInRange(obj.shuffles, 0, 10)) return { ok: false, error: 'invalid_shuffles' };
  if (!isIntInRange(obj.undos, 0, 500)) return { ok: false, error: 'invalid_undos' };
  if (!isIntInRange(obj.blockedTaps, 0, 5000)) return { ok: false, error: 'invalid_blocked_taps' };
  if (!isIntInRange(obj.roadWraps, 0, 2000)) return { ok: false, error: 'invalid_road_wraps' };

  const minDurationMs = getMinDurationMs(boardRes.boardKey);
  if (!isIntInRange(obj.durationMs, minDurationMs, MAX_DURATION_MS)) {
    return { ok: false, error: 'invalid_duration_ms' };
  }

  if (
    boardRes.isIronman &&
    (obj.extraSlots > 0 || obj.lifts > 0 || obj.shuffles > 0 || obj.undos > 0)
  ) {
    return { ok: false, error: 'ironman_no_assists' };
  }

  const appVersion =
    typeof obj.appVersion === 'string'
      ? obj.appVersion.replace(/[^\x20-\x7E]/g, '').trim().slice(0, 24)
      : '';

  return {
    ok: true,
    data: {
      boardKey: boardRes.boardKey,
      isIronman: boardRes.isIronman,
      playerToken: obj.playerToken,
      displayName,
      extraSlots: obj.extraSlots,
      lifts: obj.lifts,
      shuffles: obj.shuffles,
      undos: obj.undos,
      blockedTaps: obj.blockedTaps,
      roadWraps: obj.roadWraps,
      durationMs: obj.durationMs,
      appVersion,
    },
  };
}

export function resolveCorsOrigin(
  requestOrigin: string | null,
  extraAllowedOrigins = ''
): string | null {
  if (!requestOrigin) return null;
  const trimmed = requestOrigin.trim().replace(/\/+$/, '');
  if (trimmed === DEFAULT_ALLOWED_ORIGIN || LOCALHOST_ORIGIN_RE.test(trimmed)) {
    return trimmed;
  }
  const extras = extraAllowedOrigins
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return extras.includes(trimmed) ? trimmed : null;
}

export function buildCorsHeaders(allowedOrigin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'X-Content-Type-Options': 'nosniff',
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }
  return headers;
}

export function toLeaderboardRow(row: StoredScoreRow, rank: number): LeaderboardRow {
  return {
    rank,
    playerId: row.player_id,
    displayName: row.display_name,
    medal: medalTierToName(row.medal_tier),
    medalTier: row.medal_tier,
    score: row.score,
    roadWraps: row.road_wraps,
    blockedTaps: row.blocked_taps,
    durationMs: row.duration_ms,
    extraSlots: row.extra_slots,
    lifts: row.lifts,
    shuffles: row.shuffles,
    undos: row.undos,
    updatedAt: row.updated_at,
  };
}

async function consumeRateBucket(
  db: D1DatabaseLike,
  bucketKey: string,
  limit: number,
  ttlSeconds: number,
  nowSec: number
): Promise<boolean> {
  const expiresAt = nowSec + ttlSeconds;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket_key, count, expires_at)
       VALUES (?1, 1, ?2)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN expires_at <= ?3 THEN 1 ELSE count + 1 END,
         expires_at = CASE WHEN expires_at <= ?3 THEN ?2 ELSE expires_at END
       RETURNING count`
    )
    .bind(bucketKey, expiresAt, nowSec)
    .first<{ count: number }>();

  return (row?.count ?? limit + 1) <= limit;
}

export async function checkWriteRateLimit(
  db: D1DatabaseLike,
  playerId: string,
  clientIp: string | null,
  salt: string,
  nowMs = Date.now()
): Promise<boolean> {
  const nowSec = Math.floor(nowMs / 1000);
  const minuteBucket = Math.floor(nowSec / 60);
  const dayKey = formatUtcDateKey(nowMs);

  const okTokMin = await consumeRateBucket(
    db,
    `tok_m:${playerId}:${minuteBucket}`,
    RATE_LIMITS.tokenPerMinute,
    120,
    nowSec
  );
  if (!okTokMin) return false;

  const okTokDay = await consumeRateBucket(
    db,
    `tok_d:${playerId}:${dayKey}`,
    RATE_LIMITS.tokenPerDay,
    172_800,
    nowSec
  );
  if (!okTokDay) return false;

  if (clientIp) {
    const ipHash = (await sha256Hex(`${clientIp}|${dayKey}|${salt}`)).slice(0, 32);
    const okIpMin = await consumeRateBucket(
      db,
      `ip_m:${ipHash}:${minuteBucket}`,
      RATE_LIMITS.ipPerMinute,
      120,
      nowSec
    );
    if (!okIpMin) return false;

    const okIpDay = await consumeRateBucket(
      db,
      `ip_d:${ipHash}:${dayKey}`,
      RATE_LIMITS.ipPerDay,
      172_800,
      nowSec
    );
    if (!okIpDay) return false;
  }

  // Opportunistic expired-row pruning (bounded, indexed)
  if (nowSec % 20 === 0) {
    await db.prepare('DELETE FROM rate_limits WHERE expires_at <= ?1').bind(nowSec).run();
  }

  return true;
}

const RANK_ORDER_SPEC: ReadonlyArray<{
  col: keyof Pick<
    StoredScoreRow,
    'medal_tier' | 'score' | 'road_wraps' | 'blocked_taps' | 'duration_ms' | 'updated_at' | 'player_id'
  >;
  betterDir: 'ASC' | 'DESC';
  worseDir: 'ASC' | 'DESC';
  aheadOp: '>' | '<';
}> = [
  { col: 'medal_tier', betterDir: 'DESC', worseDir: 'ASC', aheadOp: '>' },
  { col: 'score', betterDir: 'DESC', worseDir: 'ASC', aheadOp: '>' },
  { col: 'road_wraps', betterDir: 'ASC', worseDir: 'DESC', aheadOp: '<' },
  { col: 'blocked_taps', betterDir: 'ASC', worseDir: 'DESC', aheadOp: '<' },
  { col: 'duration_ms', betterDir: 'ASC', worseDir: 'DESC', aheadOp: '<' },
  { col: 'updated_at', betterDir: 'ASC', worseDir: 'DESC', aheadOp: '<' },
  { col: 'player_id', betterDir: 'ASC', worseDir: 'DESC', aheadOp: '<' },
];

function buildRankOrderBySql(direction: 'best' | 'worst'): string {
  return RANK_ORDER_SPEC.map(
    (s) => `${s.col} ${direction === 'best' ? s.betterDir : s.worseDir}`
  ).join(', ');
}

function buildStrictlyAheadWhereSql(): string {
  return RANK_ORDER_SPEC.map((spec, idx) => {
    const eqPrefix = RANK_ORDER_SPEC.slice(0, idx)
      .map((prev, pIdx) => `${prev.col} = ?${pIdx + 2}`)
      .join(' AND ');
    const cmp = `${spec.col} ${spec.aheadOp} ?${idx + 2}`;
    return eqPrefix ? `(${eqPrefix} AND ${cmp})` : cmp;
  }).join('\n         OR ');
}

function getRankBindValues(row: StoredScoreRow): Array<string | number> {
  return [row.board_key, ...RANK_ORDER_SPEC.map((s) => row[s.col])];
}

function isMissingRateLimitSalt(salt: string): boolean {
  return typeof salt !== 'string' || salt.trim().length === 0;
}

const RANK_AHEAD_WHERE_SQL = buildStrictlyAheadWhereSql();
const RANK_ORDER_BEST_SQL = buildRankOrderBySql('best');
const RANK_ORDER_WORST_SQL = buildRankOrderBySql('worst');

async function computeRankAndTotal(
  db: D1DatabaseLike,
  row: StoredScoreRow
): Promise<{ rank: number; totalPlayers: number; rival: LeaderboardRow | null }> {
  const totalRes = await db
    .prepare('SELECT COUNT(*) AS cnt FROM scores WHERE board_key = ?1')
    .bind(row.board_key)
    .first<{ cnt: number }>();
  const totalPlayers = Number(totalRes?.cnt ?? 0);
  const rankBinds = getRankBindValues(row);

  const aheadRes = await db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM scores
       WHERE board_key = ?1 AND (
         ${RANK_AHEAD_WHERE_SQL}
       )`
    )
    .bind(...rankBinds)
    .first<{ cnt: number }>();

  const rank = Number(aheadRes?.cnt ?? 0) + 1;

  let rival: LeaderboardRow | null = null;
  if (rank > 1) {
    const rivalRow = await db
      .prepare(
        `SELECT * FROM scores
         WHERE board_key = ?1 AND (
           ${RANK_AHEAD_WHERE_SQL}
         )
         ORDER BY ${RANK_ORDER_WORST_SQL}
         LIMIT 1`
      )
      .bind(...rankBinds)
      .first<StoredScoreRow>();

    if (rivalRow) {
      rival = toLeaderboardRow(rivalRow, rank - 1);
    }
  }

  return { rank, totalPlayers, rival };
}

export async function handleGetLeaderboard(
  db: D1DatabaseLike,
  params: URLSearchParams,
  nowMs = Date.now(),
  maxCampaignLevel = CAMPAIGN_LEVEL_COUNT
): Promise<LogicResult<Record<string, unknown>>> {
  const boardRes = validateBoardKey(params.get('board'), nowMs, maxCampaignLevel);
  if (!boardRes.ok) {
    return { status: 400, headers: {}, body: { ok: false, error: boardRes.error } };
  }

  const rawLimit = params.get('limit');
  let limit = DEFAULT_LEADERBOARD_LIMIT;
  if (rawLimit !== null && rawLimit !== '') {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return { status: 400, headers: {}, body: { ok: false, error: 'invalid_limit' } };
    }
    limit = Math.min(MAX_LEADERBOARD_LIMIT, parsed);
  }

  const rawPlayerId = params.get('playerId');
  let playerId: string | null = null;
  if (rawPlayerId !== null && rawPlayerId !== '') {
    if (!validatePlayerId(rawPlayerId)) {
      return { status: 400, headers: {}, body: { ok: false, error: 'invalid_player_id' } };
    }
    playerId = rawPlayerId;
  }

  const topRes = await db
    .prepare(
      `SELECT * FROM scores
       WHERE board_key = ?1
       ORDER BY ${RANK_ORDER_BEST_SQL}
       LIMIT ?2`
    )
    .bind(boardRes.boardKey, limit)
    .all<StoredScoreRow>();

  const rows = topRes.results ?? [];
  const top = rows.map((row, idx) => toLeaderboardRow(row, idx + 1));

  const totalRes = await db
    .prepare('SELECT COUNT(*) AS cnt FROM scores WHERE board_key = ?1')
    .bind(boardRes.boardKey)
    .first<{ cnt: number }>();
  const totalPlayers = Number(totalRes?.cnt ?? 0);

  let self: LeaderboardRow | null = null;
  if (playerId) {
    const existing = await db
      .prepare('SELECT * FROM scores WHERE board_key = ?1 AND player_id = ?2')
      .bind(boardRes.boardKey, playerId)
      .first<StoredScoreRow>();
    if (existing) {
      const { rank } = await computeRankAndTotal(db, existing);
      self = toLeaderboardRow(existing, rank);
    }
  }

  // Never cache personal `self` responses across players
  const cacheControl = playerId ? 'private, no-store' : 'public, max-age=15, s-maxage=15';

  return {
    status: 200,
    headers: { 'Cache-Control': cacheControl },
    body: {
      ok: true,
      boardKey: boardRes.boardKey,
      top,
      self,
      totalPlayers,
    },
  };
}

export async function handlePostScore(
  db: D1DatabaseLike,
  payload: unknown,
  clientIp: string | null,
  rateLimitSalt: string,
  nowMs = Date.now(),
  maxCampaignLevel = CAMPAIGN_LEVEL_COUNT
): Promise<LogicResult<Record<string, unknown>>> {
  if (isMissingRateLimitSalt(rateLimitSalt)) {
    return {
      status: 500,
      headers: { 'Cache-Control': 'private, no-store' },
      body: { ok: false, error: 'server_misconfigured' },
    };
  }
  const parsed = validateScoreSubmission(payload, nowMs, maxCampaignLevel);
  if (!parsed.ok) {
    return { status: 400, headers: {}, body: { ok: false, error: parsed.error } };
  }
  const sub = parsed.data;
  const playerId = await sha256Hex(sub.playerToken);

  const allowed = await checkWriteRateLimit(db, playerId, clientIp, rateLimitSalt, nowMs);
  if (!allowed) {
    return {
      status: 429,
      headers: { 'Retry-After': '60' },
      body: { ok: false, error: 'rate_limited' },
    };
  }

  const score = computeServerScore(sub);
  const medalTier = computeServerMedalTier(sub);
  const medal = medalTierToName(medalTier);

  const existing = await db
    .prepare('SELECT * FROM scores WHERE board_key = ?1 AND player_id = ?2')
    .bind(sub.boardKey, playerId)
    .first<StoredScoreRow>();

  let displayName = sub.displayName;
  if (!displayName) {
    if (existing?.display_name) {
      displayName = existing.display_name;
    } else {
      const prior = await db
        .prepare('SELECT display_name FROM scores WHERE player_id = ?1 ORDER BY updated_at DESC LIMIT 1')
        .bind(playerId)
        .first<{ display_name: string }>();
      displayName = prior?.display_name ?? defaultDisplayNameFromHash(playerId);
    }
  }

  let improved = false;
  let activeRow: StoredScoreRow;

  if (!existing) {
    improved = true;
    await db
      .prepare(
        `INSERT INTO scores (
          board_key, player_id, display_name, medal_tier, score,
          road_wraps, blocked_taps, duration_ms, extra_slots, lifts, shuffles, undos,
          app_version, created_at, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)`
      )
      .bind(
        sub.boardKey,
        playerId,
        displayName,
        medalTier,
        score,
        sub.roadWraps,
        sub.blockedTaps,
        sub.durationMs,
        sub.extraSlots,
        sub.lifts,
        sub.shuffles,
        sub.undos,
        sub.appVersion,
        nowMs
      )
      .run();

    activeRow = {
      board_key: sub.boardKey,
      player_id: playerId,
      display_name: displayName,
      medal_tier: medalTier,
      score,
      road_wraps: sub.roadWraps,
      blocked_taps: sub.blockedTaps,
      duration_ms: sub.durationMs,
      extra_slots: sub.extraSlots,
      lifts: sub.lifts,
      shuffles: sub.shuffles,
      undos: sub.undos,
      app_version: sub.appVersion,
      created_at: nowMs,
      updated_at: nowMs,
    };
  } else if (
    isStrictlyBetterRun(
      {
        medalTier,
        score,
        roadWraps: sub.roadWraps,
        blockedTaps: sub.blockedTaps,
        durationMs: sub.durationMs,
      },
      existing
    )
  ) {
    improved = true;
    await db
      .prepare(
        `UPDATE scores SET
          display_name = ?3,
          medal_tier = ?4,
          score = ?5,
          road_wraps = ?6,
          blocked_taps = ?7,
          duration_ms = ?8,
          extra_slots = ?9,
          lifts = ?10,
          shuffles = ?11,
          undos = ?12,
          app_version = ?13,
          updated_at = ?14
         WHERE board_key = ?1 AND player_id = ?2`
      )
      .bind(
        sub.boardKey,
        playerId,
        displayName,
        medalTier,
        score,
        sub.roadWraps,
        sub.blockedTaps,
        sub.durationMs,
        sub.extraSlots,
        sub.lifts,
        sub.shuffles,
        sub.undos,
        sub.appVersion,
        nowMs
      )
      .run();

    activeRow = {
      ...existing,
      display_name: displayName,
      medal_tier: medalTier,
      score,
      road_wraps: sub.roadWraps,
      blocked_taps: sub.blockedTaps,
      duration_ms: sub.durationMs,
      extra_slots: sub.extraSlots,
      lifts: sub.lifts,
      shuffles: sub.shuffles,
      undos: sub.undos,
      app_version: sub.appVersion,
      updated_at: nowMs,
    };
  } else {
    activeRow = existing;
    if (sub.displayName && sub.displayName !== existing.display_name) {
      await db
        .prepare('UPDATE scores SET display_name = ?3 WHERE board_key = ?1 AND player_id = ?2')
        .bind(sub.boardKey, playerId, sub.displayName)
        .run();
      activeRow = { ...existing, display_name: sub.displayName };
    }
  }

  const { rank, totalPlayers, rival } = await computeRankAndTotal(db, activeRow);

  return {
    status: 200,
    headers: { 'Cache-Control': 'private, no-store' },
    body: {
      ok: true,
      accepted: true,
      improved,
      boardKey: sub.boardKey,
      score,
      medal,
      personalBest: toLeaderboardRow(activeRow, rank),
      rank,
      totalPlayers,
      rival,
    },
  };
}

export async function handlePatchProfile(
  db: D1DatabaseLike,
  payload: unknown,
  clientIp: string | null,
  rateLimitSalt: string,
  nowMs = Date.now()
): Promise<LogicResult<Record<string, unknown>>> {
  if (isMissingRateLimitSalt(rateLimitSalt)) {
    return {
      status: 500,
      headers: { 'Cache-Control': 'private, no-store' },
      body: { ok: false, error: 'server_misconfigured' },
    };
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { status: 400, headers: {}, body: { ok: false, error: 'invalid_payload' } };
  }
  const obj = payload as Record<string, unknown>;
  if (!validatePlayerToken(obj.playerToken)) {
    return { status: 400, headers: {}, body: { ok: false, error: 'invalid_player_token' } };
  }
  const nameRes = validateDisplayName(obj.displayName);
  if (!nameRes.ok) {
    return { status: 400, headers: {}, body: { ok: false, error: nameRes.error } };
  }

  const playerId = await sha256Hex(obj.playerToken);
  const allowed = await checkWriteRateLimit(db, playerId, clientIp, rateLimitSalt, nowMs);
  if (!allowed) {
    return {
      status: 429,
      headers: { 'Retry-After': '60' },
      body: { ok: false, error: 'rate_limited' },
    };
  }

  const result = await db
    .prepare('UPDATE scores SET display_name = ?2 WHERE player_id = ?1')
    .bind(playerId, nameRes.displayName)
    .run();

  return {
    status: 200,
    headers: { 'Cache-Control': 'private, no-store' },
    body: {
      ok: true,
      displayName: nameRes.displayName,
      updatedRows: Number(result.meta?.changes ?? 0),
    },
  };
}
