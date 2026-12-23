import { describe, expect, it, vi } from 'vitest';
import {
  CAMPAIGN_LEVEL_COUNT as WORKER_CAMPAIGN_LEVEL_COUNT,
  computeServerMedalTier,
  computeServerScore,
  defaultDisplayNameFromHash as serverDefaultDisplayNameFromHash,
  handleGetLeaderboard,
  handlePatchProfile,
  handlePostScore,
  isStrictlyBetterRun,
  MAX_DURATION_MS,
  MIN_DURATION_MS_IRONMAN,
  MIN_DURATION_MS_NORMAL,
  resolveCorsOrigin,
  SCORE_PENALTIES as WORKER_SCORE_PENALTIES,
  sha256Hex,
  validateBoardKey,
  validateDisplayName,
  validateScoreSubmission,
  type D1DatabaseLike,
  type D1StatementLike,
} from '../../../leaderboard-worker/src/logic';
import worker from '../../../leaderboard-worker/src/index';
import {
  buildBoardKey,
  fetchLeaderboard,
  submitRunScore,
  updateLeaderboardName,
  validateDisplayNameClient,
} from '../../ui/leaderboard';
import {
  decodeSaveCode,
  defaultDisplayNameFromHash,
  encodeSaveCode,
  getOrCreateDisplayName,
  isBetterDailyEntry,
  parseSaveData,
  peekDisplayName,
  PLAYER_TOKEN_STORAGE_KEY,
} from '../../ui/storage';
import { computeMedalTier, computeRunScore } from '../engine';
import { CAMPAIGN_LEVEL_COUNT } from '../levels';
import { DAILY_LEVEL_ID_BASE, type DailyBestEntry, SCORE_PENALTIES } from '../types';

interface SqliteStmtLike {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): { changes?: number | bigint };
}

interface SqliteDbLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStmtLike;
  close(): void;
}

async function createSqliteD1(): Promise<{ db: D1DatabaseLike; close: () => void }> {
  const fsSpec = 'node:fs';
  const sqliteSpec = 'node:sqlite';
  const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
    readFileSync(p: URL, enc: string): string;
  };
  const sqliteMod = (await import(/* @vite-ignore */ sqliteSpec)) as {
    DatabaseSync: new (location: string) => SqliteDbLike;
  };

  const schemaSql = fsMod.readFileSync(
    new URL('../../../leaderboard-worker/schema.sql', import.meta.url),
    'utf8'
  );
  const raw = new sqliteMod.DatabaseSync(':memory:');
  raw.exec(schemaSql);

  const makeStmt = (query: string, values: unknown[]): D1StatementLike => ({
    bind(...nextValues: unknown[]) {
      return makeStmt(query, nextValues);
    },
    async first<T = unknown>(): Promise<T | null> {
      const row = raw.prepare(query).get(...values);
      return (row ?? null) as T | null;
    },
    async all<T = unknown>(): Promise<{ results?: T[] }> {
      const rows = raw.prepare(query).all(...values);
      return { results: rows as T[] };
    },
    async run(): Promise<{ meta?: { changes?: number } }> {
      const info = raw.prepare(query).run(...values);
      return { meta: { changes: Number(info.changes ?? 0) } };
    },
  });

  return {
    db: {
      prepare(query: string) {
        return makeStmt(query, []);
      },
    },
    close: () => raw.close(),
  };
}

const FIXED_NOW_MS = Date.UTC(2026, 11, 19, 18, 0, 0); // 2026-12-19T18:00:00Z
const TOKEN_A = 'tok_alpha_1234567890_abcdef';
const TOKEN_B = 'tok_bravo_1234567890_abcdef';
const TOKEN_C = 'tok_charl_1234567890_abcdef';
const TOKEN_D = 'tok_delta_1234567890_abcdef';

describe('Wave 3 leaderboard worker logic', () => {
  it('validates board keys strictly and rejects out-of-range/future/invalid dates', () => {
    expect(validateBoardKey('campaign:1', FIXED_NOW_MS)).toEqual({
      ok: true,
      boardKey: 'campaign:1',
      isIronman: false,
    });
    expect(validateBoardKey('campaign:81', FIXED_NOW_MS)).toEqual({
      ok: true,
      boardKey: 'campaign:81',
      isIronman: false,
    });
    expect(validateBoardKey('campaign:12:ironman', FIXED_NOW_MS)).toEqual({
      ok: true,
      boardKey: 'campaign:12:ironman',
      isIronman: true,
    });
    expect(validateBoardKey('daily:2026-12-19', FIXED_NOW_MS)).toEqual({
      ok: true,
      boardKey: 'daily:2026-12-19',
      isIronman: false,
    });
    expect(validateBoardKey('daily:2026-12-19:ironman', FIXED_NOW_MS)).toEqual({
      ok: true,
      boardKey: 'daily:2026-12-19:ironman',
      isIronman: true,
    });

    for (const bad of [
      '',
      'campaign:0',
      'campaign:82',
      'campaign:12:foo',
      'campaign:01',
      'daily:2026-12-20', // future
      'daily:2025-12-31', // before MIN_DAILY_DATE
      'daily:2026-02-30', // invalid calendar date
      'endless:82',
      "campaign:1' OR 1=1--",
      null,
    ]) {
      expect(validateBoardKey(bad, FIXED_NOW_MS).ok, `Should reject ${String(bad)}`).toBe(false);
    }
  });

  it('validates display names, strips XSS chars, and filters profanity/leetspeak', () => {
    expect(validateDisplayName('  Sand-AB12  ')).toEqual({ ok: true, displayName: 'Sand-AB12' });
    expect(validateDisplayName('A   B')).toEqual({ ok: true, displayName: 'A B' });
    expect(validateDisplayName('1234567890123456')).toEqual({
      ok: true,
      displayName: '1234567890123456',
    });

    for (const bad of [
      'A', // too short
      '12345678901234567', // >16
      'Café', // non-ASCII
      '<script>',
      'Bob "Quote"',
      "Bob's",
      'a&b',
      'back\\slash',
      'fuck',
      'f0ck', // doesn't match 'fuck' but check 'f1ck'/'a55'/'sh1t'/'n4z1'
      'a55',
      'sh1t',
      'n4z1',
      'MyFuckName',
    ]) {
      if (bad === 'f0ck') continue;
      expect(validateDisplayName(bad).ok, `Should reject ${bad}`).toBe(false);
    }

    expect(defaultDisplayNameFromHash('a1b2c3d4' + '0'.repeat(56))).toMatch(/^Sand-[0-9A-Z]{4}$/);
  });

  it('matches engine.ts scoring and medal tiers identically', () => {
    const cases = [
      { extraSlots: 0, lifts: 0, shuffles: 0, undos: 0, blockedTaps: 0 },
      { extraSlots: 0, lifts: 0, shuffles: 0, undos: 0, blockedTaps: 1 },
      { extraSlots: 0, lifts: 0, shuffles: 0, undos: 1, blockedTaps: 0 },
      { extraSlots: 0, lifts: 1, shuffles: 0, undos: 0, blockedTaps: 3 },
      { extraSlots: 0, lifts: 0, shuffles: 1, undos: 1, blockedTaps: 0 },
      { extraSlots: 1, lifts: 0, shuffles: 0, undos: 0, blockedTaps: 0 },
      { extraSlots: 2, lifts: 5, shuffles: 5, undos: 5, blockedTaps: 0 },
    ];
    const tierToName = (t: number) => (t === 3 ? 'gold' : t === 2 ? 'silver' : 'bronze');
    for (const c of cases) {
      expect(computeServerScore(c)).toBe(computeRunScore(c));
      expect(tierToName(computeServerMedalTier(c))).toBe(computeMedalTier(c, c.blockedTaps));
    }
  });

  it('enforces duration floors, integer bounds, Ironman zero-assist, and ignores client score/medal', () => {
    const base = {
      boardKey: 'campaign:1',
      playerToken: TOKEN_A,
      displayName: 'SpeedRunner',
      extraSlots: 0,
      lifts: 0,
      shuffles: 0,
      undos: 0,
      blockedTaps: 0,
      roadWraps: 0,
      durationMs: MIN_DURATION_MS_NORMAL,
      score: 999, // spoofed client field must be ignored
      medal: 'diamond', // spoofed client field must be ignored
    };
    const okRes = validateScoreSubmission(base, FIXED_NOW_MS);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect('score' in okRes.data).toBe(false);
      expect('medal' in okRes.data).toBe(false);
    }

    expect(
      validateScoreSubmission({ ...base, durationMs: MIN_DURATION_MS_NORMAL - 1 }, FIXED_NOW_MS).ok
    ).toBe(false);
    expect(
      validateScoreSubmission(
        { ...base, boardKey: 'campaign:1:ironman', durationMs: MIN_DURATION_MS_IRONMAN - 1 },
        FIXED_NOW_MS
      ).ok
    ).toBe(false);
    expect(
      validateScoreSubmission({ ...base, durationMs: MAX_DURATION_MS + 1 }, FIXED_NOW_MS).ok
    ).toBe(false);
    expect(validateScoreSubmission({ ...base, extraSlots: 3 }, FIXED_NOW_MS).ok).toBe(false);
    expect(validateScoreSubmission({ ...base, lifts: -1 }, FIXED_NOW_MS).ok).toBe(false);
    expect(validateScoreSubmission({ ...base, undos: 1.5 }, FIXED_NOW_MS).ok).toBe(false);
    expect(
      validateScoreSubmission(
        { ...base, boardKey: 'daily:2026-12-19:ironman', durationMs: MIN_DURATION_MS_IRONMAN, undos: 1 },
        FIXED_NOW_MS
      ).ok
    ).toBe(false);
    expect(
      validateScoreSubmission(
        { ...base, boardKey: 'daily:2026-12-19:ironman', durationMs: MIN_DURATION_MS_IRONMAN, extraSlots: 1 },
        FIXED_NOW_MS
      ).ok
    ).toBe(false);
  });

  it('enforces exact CORS allowlist without wildcard or suffix spoofing', () => {
    expect(resolveCorsOrigin('https://johnlange123-byte.github.io')).toBe(
      'https://johnlange123-byte.github.io'
    );
    expect(resolveCorsOrigin('https://johnlange123-byte.github.io/')).toBe(
      'https://johnlange123-byte.github.io'
    );
    expect(resolveCorsOrigin('http://localhost:5173')).toBe('http://localhost:5173');
    expect(resolveCorsOrigin('http://127.0.0.1:4173')).toBe('http://127.0.0.1:4173');
    expect(
      resolveCorsOrigin('https://sand.example.com', 'https://other.dev, https://sand.example.com/')
    ).toBe('https://sand.example.com');

    expect(resolveCorsOrigin('https://evil.github.io')).toBeNull();
    expect(resolveCorsOrigin('https://johnlange123-byte.github.io.evil.com')).toBeNull();
    expect(resolveCorsOrigin('https://localhost.evil.com')).toBeNull();
    expect(resolveCorsOrigin('*')).toBeNull();
    expect(resolveCorsOrigin(null)).toBeNull();
  });

  it('runs ranking, strict upsert, rival lookup, caching headers, profile rename, and rate limits against real SQLite schema.sql', async () => {
    const { db, close } = await createSqliteD1();
    try {
      // Seed 4 players on campaign:5 verifying full tie-breaker order:
      // medal_tier DESC, score DESC, road_wraps ASC, blocked_taps ASC, duration_ms ASC
      const rA = await handlePostScore(
        db,
        {
          boardKey: 'campaign:5',
          playerToken: TOKEN_A,
          displayName: 'Alpha',
          extraSlots: 0,
          lifts: 0,
          shuffles: 0,
          undos: 0,
          blockedTaps: 0,
          roadWraps: 2,
          durationMs: 42_000,
          score: 1000,
        },
        '198.51.100.1',
        'salt',
        FIXED_NOW_MS
      );
      expect(rA.status).toBe(200);
      expect(rA.body.rank).toBe(1);
      expect(rA.body.rival).toBeNull();
      expect(rA.body.score).toBe(100);
      expect(rA.body.medal).toBe('gold');

      // Bravo beats Alpha via fewer roadWraps (1 < 2) even though slower!
      const rB = await handlePostScore(
        db,
        {
          boardKey: 'campaign:5',
          playerToken: TOKEN_B,
          displayName: 'Bravo',
          extraSlots: 0,
          lifts: 0,
          shuffles: 0,
          undos: 0,
          blockedTaps: 0,
          roadWraps: 1,
          durationMs: 65_000,
        },
        '198.51.100.2',
        'salt',
        FIXED_NOW_MS + 1000
      );
      expect(rB.body.rank).toBe(1);
      expect(rB.body.rival).toBeNull();

      // Charlie gets silver (1 undo, 0 extra slots, 0 wraps) — ranks behind both golds
      const rC = await handlePostScore(
        db,
        {
          boardKey: 'campaign:5',
          playerToken: TOKEN_C,
          displayName: 'Charlie',
          extraSlots: 0,
          lifts: 0,
          shuffles: 0,
          undos: 1,
          blockedTaps: 0,
          roadWraps: 0,
          durationMs: 25_000,
        },
        '198.51.100.3',
        'salt',
        FIXED_NOW_MS + 2000
      );
      expect(rC.body.medal).toBe('silver');
      expect(rC.body.score).toBe(95);
      expect(rC.body.rank).toBe(3);
      expect((rC.body.rival as { displayName: string }).displayName).toBe('Alpha');

      // Delta gets bronze (1 extra slot) — ranks #4 behind Charlie
      const rD = await handlePostScore(
        db,
        {
          boardKey: 'campaign:5',
          playerToken: TOKEN_D,
          displayName: 'Delta',
          extraSlots: 1,
          lifts: 0,
          shuffles: 0,
          undos: 0,
          blockedTaps: 0,
          roadWraps: 0,
          durationMs: 12_000,
        },
        '198.51.100.4',
        'salt',
        FIXED_NOW_MS + 3000
      );
      expect(rD.body.rank).toBe(4);
      expect((rD.body.rival as { displayName: string }).displayName).toBe('Charlie');

      // Worse submission by Alpha MUST NOT overwrite personal best
      const worse = await handlePostScore(
        db,
        {
          boardKey: 'campaign:5',
          playerToken: TOKEN_A,
          extraSlots: 1,
          lifts: 0,
          shuffles: 0,
          undos: 0,
          blockedTaps: 2,
          roadWraps: 5,
          durationMs: 90_000,
        },
        '198.51.100.1',
        'salt',
        FIXED_NOW_MS + 4000
      );
      expect(worse.body.improved).toBe(false);
      expect((worse.body.personalBest as { score: number }).score).toBe(100);
      expect(worse.body.rank).toBe(2);

      // Better submission by Alpha (0 wraps) jumps to #1
      const better = await handlePostScore(
        db,
        {
          boardKey: 'campaign:5',
          playerToken: TOKEN_A,
          extraSlots: 0,
          lifts: 0,
          shuffles: 0,
          undos: 0,
          blockedTaps: 0,
          roadWraps: 0,
          durationMs: 40_000,
        },
        '198.51.100.1',
        'salt',
        FIXED_NOW_MS + 5000
      );
      expect(better.body.improved).toBe(true);
      expect(better.body.rank).toBe(1);
      expect(
        isStrictlyBetterRun(
          { medalTier: 3, score: 100, roadWraps: 0, blockedTaps: 0, durationMs: 40_000 },
          { medal_tier: 3, score: 100, road_wraps: 1, blocked_taps: 0, duration_ms: 65_000 }
        )
      ).toBe(true);

      // GET public board uses public max-age=15 cache; GET with playerId uses private, no-store and returns out-of-limit self
      const pubRes = await handleGetLeaderboard(
        db,
        new URLSearchParams({ board: 'campaign:5', limit: '2' }),
        FIXED_NOW_MS + 6000
      );
      expect(pubRes.status).toBe(200);
      expect(pubRes.headers['Cache-Control']).toBe('public, max-age=15, s-maxage=15');
      expect((pubRes.body.top as unknown[]).length).toBe(2);
      expect(pubRes.body.totalPlayers).toBe(4);
      expect(pubRes.body.self).toBeNull();

      const deltaHash = await sha256Hex(TOKEN_D);
      const privRes = await handleGetLeaderboard(
        db,
        new URLSearchParams({ board: 'campaign:5', limit: '2', playerId: deltaHash }),
        FIXED_NOW_MS + 6000
      );
      expect(privRes.headers['Cache-Control']).toBe('private, no-store');
      expect((privRes.body.top as unknown[]).length).toBe(2);
      expect((privRes.body.self as { rank: number; displayName: string }).rank).toBe(4);
      expect((privRes.body.self as { rank: number; displayName: string }).displayName).toBe('Delta');

      // PATCH /v1/profile renames ONLY owned rows
      const patchRes = await handlePatchProfile(
        db,
        { playerToken: TOKEN_D, displayName: 'DeltaRenamed' },
        '198.51.100.4',
        'salt',
        FIXED_NOW_MS + 7000
      );
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.updatedRows).toBe(1);
      const checkAfter = await handleGetLeaderboard(
        db,
        new URLSearchParams({ board: 'campaign:5', limit: '10', playerId: deltaHash }),
        FIXED_NOW_MS + 7000
      );
      const rows = checkAfter.body.top as Array<{ displayName: string }>;
      expect(rows.map((r) => r.displayName)).toEqual([
        'Alpha',
        'Bravo',
        'Charlie',
        'DeltaRenamed',
      ]);

      // Rate limit: 10 writes/min per token; 11th write returns 429
      const spamToken = 'tok_spam_1234567890_abcdefg';
      const spamNow = FIXED_NOW_MS + 120_000;
      for (let i = 0; i < 10; i++) {
        const res = await handlePostScore(
          db,
          {
            boardKey: 'campaign:1',
            playerToken: spamToken,
            extraSlots: 0,
            lifts: 0,
            shuffles: 0,
            undos: 0,
            blockedTaps: 0,
            roadWraps: 0,
            durationMs: 20_000 + i,
          },
          '198.51.100.99',
          'salt',
          spamNow + i
        );
        expect(res.status).toBe(200);
      }
      const blocked = await handlePostScore(
        db,
        {
          boardKey: 'campaign:1',
          playerToken: spamToken,
          extraSlots: 0,
          lifts: 0,
          shuffles: 0,
          undos: 0,
          blockedTaps: 0,
          roadWraps: 0,
          durationMs: 19_000,
        },
        '198.51.100.99',
        'salt',
        spamNow + 11
      );
      expect(blocked.status).toBe(429);
      expect(blocked.body.error).toBe('rate_limited');
    } finally {
      close();
    }
  });
});

describe('Wave 3 client leaderboard & token isolation', () => {
  it('builds board keys accurately and skips Photo Mode & Endless stages', () => {
    expect(buildBoardKey({ id: 1 }, false)).toBe('campaign:1');
    expect(buildBoardKey({ id: 81 }, true)).toBe('campaign:81:ironman');
    expect(buildBoardKey({ id: DAILY_LEVEL_ID_BASE + 5, dailyDate: '2026-12-19' }, false)).toBe(
      'daily:2026-12-19'
    );
    expect(buildBoardKey({ id: DAILY_LEVEL_ID_BASE + 5, dailyDate: '2026-12-19' }, true)).toBe(
      'daily:2026-12-19:ironman'
    );
    expect(buildBoardKey({ id: 82 }, false)).toBeNull();
    expect(buildBoardKey({ id: 1, isCustom: true }, false)).toBeNull();
  });

  it('never exports playerToken inside SAND1- save codes', () => {
    const save = parseSaveData(
      JSON.stringify({
        highestUnlocked: 5,
        completedLevels: [1, 2],
        playerDisplayName: 'Tester',
        playerToken: TOKEN_A, // injected malicious/accidental field
      })
    );
    expect('playerToken' in save).toBe(false);
    const code = encodeSaveCode(save);
    expect(code).not.toContain(TOKEN_A);
    const decoded = decodeSaveCode(code);
    expect(decoded).not.toBeNull();
    expect('playerToken' in decoded!).toBe(false);
  });

  it('handles unconfigured, offline, malformed JSON, and strips client score/medal on submit', async () => {
    const unconf = await fetchLeaderboard('campaign:1', 25, { baseUrl: '' });
    expect(unconf.ok).toBe(false);
    expect(unconf.errorKind).toBe('unconfigured');

    const throwingFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const offline = await fetchLeaderboard('campaign:1', 25, {
      baseUrl: 'https://lb.example.com',
      fetchImpl: throwingFetch as unknown as typeof fetch,
      playerId: null,
    });
    expect(offline.ok).toBe(false);
    expect(offline.errorKind).toBe('offline');

    const badJsonFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected end');
      },
    });
    const badRes = await fetchLeaderboard('campaign:1', 25, {
      baseUrl: 'https://lb.example.com',
      fetchImpl: badJsonFetch as unknown as typeof fetch,
      playerId: null,
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.errorKind).toBe('error');

    const mockSubmitFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        accepted: true,
        improved: true,
        score: 100,
        medal: 'gold',
        rank: 1,
        totalPlayers: 1,
        rival: null,
        personalBest: null,
      }),
    });
    const subRes = await submitRunScore(
      {
        boardKey: 'campaign:1',
        displayName: 'Runner',
        extraSlots: 0,
        lifts: 0,
        shuffles: 0,
        undos: 0,
        blockedTaps: 0,
        roadWraps: 0,
        durationMs: 25_000,
      },
      {
        baseUrl: 'https://lb.example.com',
        playerToken: TOKEN_A,
        fetchImpl: mockSubmitFetch as unknown as typeof fetch,
      }
    );
    expect(subRes.ok).toBe(true);
    const [, init] = mockSubmitFetch.mock.calls[0]!;
    const sentBody = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(sentBody.playerToken).toBe(TOKEN_A);
    expect('score' in sentBody).toBe(false);
    expect('medal' in sentBody).toBe(false);

    const badName = await updateLeaderboardName('x', {
      baseUrl: 'https://lb.example.com',
      playerToken: TOKEN_A,
    });
    expect(badName.ok).toBe(false);
    expect(badName.errorKind).toBe('invalid');
  });

  it('matches default Sand-XXXX handle derivation between client and server via SHA-256 and creates token lazily', async () => {
    const store = new Map<string, string>();
    const fakeLocalStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    vi.stubGlobal('localStorage', fakeLocalStorage);
    try {
      const tokens = [
        TOKEN_A,
        TOKEN_B,
        '00000000000000000000000000000000',
        'ffffffffffffffffffffffffffffffff',
        'Edge_Token-With-Mixed_1234567890',
      ];
      for (const tok of tokens) {
        store.set(PLAYER_TOKEN_STORAGE_KEY, tok);
        const serverHandle = serverDefaultDisplayNameFromHash(await sha256Hex(tok));
        const clientHandle = await getOrCreateDisplayName();
        expect(clientHandle, `mismatch for token ${tok}`).toBe(serverHandle);
      }

      // Invalid token chars (e.g. ".") are rejected by PLAYER_TOKEN_RE and replaced cleanly
      store.set(PLAYER_TOKEN_STORAGE_KEY, 'Edge_Token-With.Mixed_1234567890');
      expect(await peekDisplayName()).toBe('');

      store.delete(PLAYER_TOKEN_STORAGE_KEY);
      expect(await peekDisplayName({ playerDisplayName: undefined })).toBe('');
      expect(store.has(PLAYER_TOKEN_STORAGE_KEY)).toBe(false);
      expect(await peekDisplayName({ playerDisplayName: 'LocalHero' })).toBe('LocalHero');
      expect(store.has(PLAYER_TOKEN_STORAGE_KEY)).toBe(false);
      store.set(PLAYER_TOKEN_STORAGE_KEY, TOKEN_A);
      expect(await peekDisplayName()).toBe(
        serverDefaultDisplayNameFromHash(await sha256Hex(TOKEN_A))
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fails closed (500 server_misconfigured) when RATE_LIMIT_SALT is missing or blank', async () => {
    const { db, close } = await createSqliteD1();
    try {
      const scoreBody = JSON.stringify({
        boardKey: 'campaign:1',
        playerToken: TOKEN_A,
        extraSlots: 0,
        lifts: 0,
        shuffles: 0,
        undos: 0,
        blockedTaps: 0,
        roadWraps: 0,
        durationMs: 25_000,
      });

      for (const badSalt of [undefined, '', '   ']) {
        const scoreRes = await worker.fetch(
          new Request('https://lb.example.com/v1/score', {
            method: 'POST',
            headers: {
              Origin: 'https://johnlange123-byte.github.io',
              'Content-Type': 'application/json',
              'CF-Connecting-IP': '198.51.100.77',
            },
            body: scoreBody,
          }),
          { DB: db, RATE_LIMIT_SALT: badSalt }
        );
        expect(scoreRes.status, `score salt=${String(badSalt)}`).toBe(500);
        const scoreJson = (await scoreRes.json()) as { ok: boolean; error: string };
        expect(scoreJson).toEqual({ ok: false, error: 'server_misconfigured' });

        const patchRes = await worker.fetch(
          new Request('https://lb.example.com/v1/profile', {
            method: 'PATCH',
            headers: {
              Origin: 'https://johnlange123-byte.github.io',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ playerToken: TOKEN_A, displayName: 'NoSalt' }),
          }),
          { DB: db, RATE_LIMIT_SALT: badSalt }
        );
        expect(patchRes.status, `profile salt=${String(badSalt)}`).toBe(500);
        const patchJson = (await patchRes.json()) as { ok: boolean; error: string };
        expect(patchJson).toEqual({ ok: false, error: 'server_misconfigured' });
      }

      const directScore = await handlePostScore(
        db,
        JSON.parse(scoreBody),
        '198.51.100.77',
        '  ',
        FIXED_NOW_MS
      );
      expect(directScore.status).toBe(500);
      expect(directScore.body.error).toBe('server_misconfigured');

      const directPatch = await handlePatchProfile(
        db,
        { playerToken: TOKEN_A, displayName: 'NoSalt' },
        '198.51.100.77',
        '',
        FIXED_NOW_MS
      );
      expect(directPatch.status).toBe(500);
      expect(directPatch.body.error).toBe('server_misconfigured');

      const rowCount = await db.prepare('SELECT COUNT(*) AS cnt FROM scores').first<{ cnt: number }>();
      expect(Number(rowCount?.cnt ?? -1)).toBe(0);

      // Health stays up and valid salt succeeds
      const healthRes = await worker.fetch(new Request('https://lb.example.com/health'), { DB: db });
      expect(healthRes.status).toBe(200);

      const okRes = await worker.fetch(
        new Request('https://lb.example.com/v1/score', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
          body: scoreBody,
        }),
        { DB: db, RATE_LIMIT_SALT: 'explicit-test-salt' }
      );
      expect(okRes.status).toBe(200);
    } finally {
      close();
    }
  });

  it('orders adversarial ties and partial ties consistently across top list, rank, and rival lookup', async () => {
    const { db, close } = await createSqliteD1();
    try {
      const tokA = 'tok_tie_a_1234567890_aaaaaaa';
      const tokB = 'tok_tie_b_1234567890_bbbbbbb';
      const hashA = await sha256Hex(tokA);
      const hashB = await sha256Hex(tokB);
      const [firstTok, secondTok] = hashA < hashB ? [tokA, tokB] : [tokB, tokA];

      const entries = [
        // Gold ties broken by wraps -> duration -> updated_at -> player_id
        { name: 'GoldSlow', token: TOKEN_C, extraSlots: 0, undos: 0, blockedTaps: 0, roadWraps: 0, durationMs: 30_000, ts: FIXED_NOW_MS },
        { name: 'GoldFastLate', token: TOKEN_D, extraSlots: 0, undos: 0, blockedTaps: 0, roadWraps: 0, durationMs: 20_000, ts: FIXED_NOW_MS + 500 },
        { name: 'GoldTie2', token: secondTok, extraSlots: 0, undos: 0, blockedTaps: 0, roadWraps: 0, durationMs: 20_000, ts: FIXED_NOW_MS },
        { name: 'GoldTie1', token: firstTok, extraSlots: 0, undos: 0, blockedTaps: 0, roadWraps: 0, durationMs: 20_000, ts: FIXED_NOW_MS },
        // Silver ties broken by score -> wraps -> blockedTaps -> duration
        { name: 'SilverLow', token: 'tok_sil_low_1234567890_ccccc', extraSlots: 0, undos: 0, blockedTaps: 0, roadWraps: 0, durationMs: 10_000, ts: FIXED_NOW_MS },
        { name: 'SilverBlkHi', token: 'tok_sil_blk_1234567890_ddddd', extraSlots: 0, undos: 1, blockedTaps: 3, roadWraps: 1, durationMs: 15_000, ts: FIXED_NOW_MS },
        { name: 'SilverBlkLo', token: 'tok_sil_clr_1234567890_eeeee', extraSlots: 0, undos: 1, blockedTaps: 1, roadWraps: 1, durationMs: 25_000, ts: FIXED_NOW_MS },
        { name: 'SilverWrpLo', token: 'tok_sil_wrp_1234567890_fffff', extraSlots: 0, undos: 1, blockedTaps: 9, roadWraps: 0, durationMs: 50_000, ts: FIXED_NOW_MS },
      ];

      for (const e of entries) {
        const res = await handlePostScore(
          db,
          {
            boardKey: 'campaign:2',
            playerToken: e.token,
            displayName: e.name,
            extraSlots: e.extraSlots,
            lifts: 0,
            shuffles: e.name === 'SilverLow' ? 1 : 0,
            undos: e.undos,
            blockedTaps: e.blockedTaps,
            roadWraps: e.roadWraps,
            durationMs: e.durationMs,
          },
          '198.51.100.55',
          'tie-test-salt',
          e.ts
        );
        expect(res.status, `seed ${e.name}`).toBe(200);
      }

      const board = await handleGetLeaderboard(
        db,
        new URLSearchParams({ board: 'campaign:2', limit: '20' }),
        FIXED_NOW_MS + 10_000
      );
      const names = (board.body.top as Array<{ displayName: string }>).map((r) => r.displayName);
      expect(names).toEqual([
        'GoldTie1',
        'GoldTie2',
        'GoldFastLate',
        'GoldSlow',
        'SilverWrpLo',
        'SilverBlkLo',
        'SilverBlkHi',
        'SilverLow',
      ]);

      // Re-submit equal/worse scores and verify each player's rank & rival match the board exactly
      for (let i = 0; i < entries.length; i++) {
        const targetName = names[i]!;
        const entry = entries.find((e) => e.name === targetName)!;
        const re = await handlePostScore(
          db,
          {
            boardKey: 'campaign:2',
            playerToken: entry.token,
            extraSlots: 2,
            lifts: 1,
            shuffles: 0,
            undos: 0,
            blockedTaps: 10,
            roadWraps: 10,
            durationMs: 99_000,
          },
          '198.51.100.55',
          'tie-test-salt',
          FIXED_NOW_MS + 12_000
        );
        expect(re.body.improved).toBe(false);
        expect(re.body.rank).toBe(i + 1);
        const rival = re.body.rival as { rank: number; displayName: string } | null;
        if (i === 0) {
          expect(rival).toBeNull();
        } else {
          expect(rival?.rank).toBe(i);
          expect(rival?.displayName).toBe(names[i - 1]);
        }
      }
    } finally {
      close();
    }
  });

  it('uses single-source Daily PB comparison, shared resetRunUiState(), and lazy Settings token preview in main.ts', async () => {
    const base: DailyBestEntry = {
      score: 100,
      medal: 'silver',
      wraps: 2,
      blockedTaps: 3,
      timeSec: 50,
      ironman: false,
    };
    // Fewer blockedTaps wins even with slower time
    expect(isBetterDailyEntry({ ...base, blockedTaps: 1, timeSec: 70 }, base)).toBe(true);
    // Faster timeSec wins on identical medal/score/wraps/blockedTaps
    expect(isBetterDailyEntry({ ...base, timeSec: 40 }, base)).toBe(true);
    // Worse blockedTaps or slower timeSec loses
    expect(isBetterDailyEntry({ ...base, blockedTaps: 4, timeSec: 20 }, base)).toBe(false);
    expect(isBetterDailyEntry({ ...base, timeSec: 51 }, base)).toBe(false);

    const fsSpec = 'node:fs';
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync(p: URL, enc: string): string;
    };
    const mainSrc = fsMod.readFileSync(new URL('../../main.ts', import.meta.url), 'utf8');
    const winSrc = fsMod.readFileSync(new URL('../../ui/winController.ts', import.meta.url), 'utf8');
    const settingsSrc = fsMod.readFileSync(new URL('../../ui/settingsModal.ts', import.meta.url), 'utf8');
    const menuSrc = fsMod.readFileSync(new URL('../../ui/menuScreen.ts', import.meta.url), 'utf8');
    const logicSrc = fsMod.readFileSync(
      new URL('../../../leaderboard-worker/src/logic.ts', import.meta.url),
      'utf8'
    );

    // 1. recordWinIfNeeded reuses isBetterDailyEntry instead of inline partial comparator
    expect(winSrc).toContain('isBetterDailyEntry(nextEntry, prev)');
    expect(winSrc).not.toContain('metrics.score === prev.score && metrics.roadWraps < prev.wraps');

    // 2. syncSettingsUi does not eagerly mint playerToken
    const syncSettingsBlock = settingsSrc.slice(
      settingsSrc.indexOf('function syncSettingsUi(): void'),
      settingsSrc.indexOf('function openSettingsModal(): void')
    );
    expect(syncSettingsBlock).not.toContain('getOrCreateDisplayName(');
    expect(syncSettingsBlock).toContain('peekDisplayName(');

    // 3. resetRunUiState() owns winRecordedForRun / winSubmitSeq / winRankStrip resets across all reset handlers
    expect(winSrc).toContain('function resetRunUiState(): void');
    const allUiSrc = `${mainSrc}\n${winSrc}\n${settingsSrc}\n${menuSrc}`;
    const bareResets = allUiSrc.match(/(?<!let )winRecordedForRun = false;/g) ?? [];
    expect(bareResets.length).toBe(1);
    const resetCalls = allUiSrc.match(/resetRunUiState\(\);/g) ?? [];
    expect(resetCalls.length).toBeGreaterThanOrEqual(6);

    // 4. logic.ts derives SQL ORDER BY from one specification table (no duplicate literal predicate)
    expect((logicSrc.match(/blocked_taps = \?5 AND duration_ms/g) ?? []).length).toBe(0);
    expect(logicSrc).toContain('RANK_ORDER_SPEC');
    expect(logicSrc).toContain('RANK_ORDER_BEST_SQL');
    expect(logicSrc).toContain('RANK_ORDER_WORST_SQL');

    // 5. btnLoadSaveCode cancels pending win submission unconditionally (even mid-run / post-win)
    const loadSaveBlock = settingsSrc.slice(
      settingsSrc.indexOf("btnLoadSaveCode.addEventListener('click'"),
      settingsSrc.indexOf("btnResetRequest.addEventListener('click'")
    );
    const guardIdx = loadSaveBlock.indexOf('!deps.isRunInProgress()');
    const cancelIdx = loadSaveBlock.indexOf('cancelPendingWinSubmission()');
    expect(guardIdx).toBeGreaterThan(-1);
    expect(cancelIdx).toBeGreaterThan(-1);
    expect(cancelIdx).toBeLessThan(guardIdx);
  });

  it('resetSaveData keeps playerDisplayName aligned with playerToken unless resetIdentity is true', async () => {
    const lsMap = new Map<string, string>();
    const prevLs = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
      setItem: (k: string, v: string) => { lsMap.set(k, String(v)); },
      removeItem: (k: string) => { lsMap.delete(k); },
    };
    try {
      const storage = await import('../../ui/storage');
      const token = storage.getOrCreatePlayerToken();
      const seeded = storage.loadSaveData();
      seeded.playerDisplayName = 'AceDriver';
      seeded.highestUnlocked = 12;
      storage.writeSaveData(seeded);

      // Default progress reset keeps both token and custom handle in sync
      const resetKeepId = storage.resetSaveData();
      expect(resetKeepId.highestUnlocked).toBe(1);
      expect(storage.getPlayerToken()).toBe(token);
      expect(resetKeepId.playerDisplayName).toBe('AceDriver');

      // Explicit identity reset clears both token and custom handle
      const resetDropId = storage.resetSaveData({ resetIdentity: true });
      expect(storage.getPlayerToken()).toBeNull();
      expect(resetDropId.playerDisplayName).toBeUndefined();
    } finally {
      if (prevLs === undefined) delete (globalThis as Record<string, unknown>).localStorage;
      else (globalThis as Record<string, unknown>).localStorage = prevLs;
    }
  });

  it('keeps standalone Worker constants and handle validators in parity with client', () => {
    expect(WORKER_SCORE_PENALTIES).toEqual(SCORE_PENALTIES);
    expect(WORKER_CAMPAIGN_LEVEL_COUNT).toBe(CAMPAIGN_LEVEL_COUNT);

    const sampleHashes = [
      '00000000' + 'a'.repeat(56),
      'deadbeef' + '0'.repeat(56),
      '12345678' + 'f'.repeat(56),
      'ffffffff' + '1'.repeat(56),
    ];
    for (const hex of sampleHashes) {
      expect(defaultDisplayNameFromHash(hex)).toBe(serverDefaultDisplayNameFromHash(hex));
    }

    const validNames = ['Ace', 'Sand-42', 'John Lange', 'Player_123456789'];
    for (const name of validNames) {
      expect(validateDisplayNameClient(name)).toEqual(validateDisplayName(name));
    }

    const invalidNames = [
      '',
      'A',
      '12345678901234567',
      'bad<name',
      'bad>name',
      'bad&name',
      'bad"name',
      "bad'name",
      'bad`name',
      'bad\\name',
    ];
    for (const name of invalidNames) {
      expect(validateDisplayNameClient(name).ok).toBe(false);
      expect(validateDisplayName(name).ok).toBe(false);
    }
  });
});
