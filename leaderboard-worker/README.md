# VSPVG Global Leaderboard Worker (Experimental)

Standalone Cloudflare Workers + D1 SQLite backend for Vague Sand Pic Vehicle Game.
Kept completely isolated from the main PWA bundle and from self-hosted Beelink services.

> **14-day kill rule:** This feature is **Experimental**. If fewer than 3 sessions use it in 14 days after deploy, delete the Worker and D1 database (commands below).

## Endpoints
- `GET /v1/leaderboard?board=<key>&playerId=<sha256hex>&limit=25`
  - Boards: `campaign:1..81`, `campaign:1..81:ironman`, `daily:YYYY-MM-DD`, `daily:YYYY-MM-DD:ironman` (rejects future/invalid dates).
  - Edge-cached (`public, max-age=15`) only when `playerId` is omitted; personal `self` responses send `private, no-store`.
- `POST /v1/score`
  - Body (`<= 4 KB`): `{ boardKey, playerToken, displayName?, extraSlots, lifts, shuffles, undos, blockedTaps, roadWraps, durationMs, appVersion? }`
  - Server computes `score` & `medal` (`SCORE_PENALTIES`), ignores client scores/medals, enforces Ironman zero-assist rules and minimum `durationMs` (`5,000ms` Normal / `6,000ms` Ironman, max `24h`), upserts only on strictly better `(medal_tier DESC, score DESC, road_wraps ASC, blocked_taps ASC, duration_ms ASC)`.
- `PATCH /v1/profile`
  - Body (`<= 4 KB`): `{ playerToken, displayName }` updates owned rows only.

## Deploy Later (Not Yet Run)
```powershell
cd leaderboard-worker
npx wrangler login
npx wrangler d1 create vspvg-leaderboard
# Copy database_id into wrangler.toml
npx wrangler d1 execute vspvg-leaderboard --remote --file=./schema.sql
npx wrangler secret put RATE_LIMIT_SALT
npx wrangler deploy
```
Then set GitHub Actions repository variable `VITE_LEADERBOARD_URL` to your `https://...workers.dev` URL (and optionally set `EXTRA_ALLOWED_ORIGINS` in `wrangler.toml` for self-hosted origins).

## 14-Day Kill-Rule Teardown
```powershell
npx wrangler delete vspvg-leaderboard
npx wrangler d1 delete vspvg-leaderboard
```
And clear the `VITE_LEADERBOARD_URL` repository variable so the PWA falls back silently to local-only Scores.
