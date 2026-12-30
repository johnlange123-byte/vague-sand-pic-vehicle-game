# Vague Sand Pic Vehicle Game

Paywall-free, ad-free, haptic-feedback-only mobile web falling-sand and traffic puzzle game built with Vite, TypeScript, and HTML5 Canvas.

**Play online (GitHub Pages PWA):** https://johnlange123-byte.github.io/vague-sand-pic-vehicle-game/

## Features
- **Ultra-Fine `320×248` Cohesive Kinetic-Sand Physics & Braided Pouring:** Edge-to-edge layered sand paintings (`79,360` grains; Scale2x/EPX upscaled for `#1–#45`, native `320×248` for `#46–#81`, Endless `#82+`, Daily Seed, and Photo Mode) with deterministic 1-row falling (`~45°` repose), sweep-safe strata-preserving void collapse (zero resting cross-color edge bleed; suppressed vertical barcode shear), sweep-safe spire rounding, zero-mean quartz facet tumbling, viewport-safe parabolic floor-lip hourglass draining, braided curved Venturi waterfalls into open cargo beds, centered `sqrt`-spread hopper cones, and exact `60Hz`/`120Hz`/`144Hz` full-engine parity on a fixed `120Hz` simulation step.
- **1:1 Top-Down Traffic & Calm Looping Road:** Tap unblocked `car`, `pickup`, or `bus` vehicles with strict size-matched sand capacities (`car <= pickup <= bus`) to drive them around smooth rounded exits (`'N'` exits turn left or right by column) onto a speckled `#4E4A45` matte two-lane road at a calm cruising speed (`0.25` widths/s), with length-aware convoy spacing, high-contrast `tabular-nums` `%` badges, seamless wrapping, and passing-lane `✓` merges.
- **81 Campaign Stages, Daily Seed, Ironman & Photo Mode:**
  - **9 Campaign Chapters (`#1–#81`):** `Coastal`, `Nature & Play`, `Gallery`, `Mega Lots`, `Master Lots`, `Grand Lots`, `Colossus Lots`, `Botanicals`, and `Night Markets` (with 3-slot challenge stages and boss finales), plus escalating Endless (`#82+`).
  - **Daily Seed (`daily:YYYY-MM-DD`):** Deterministic UTC puzzle everyone gets identically (`id >= 1,000,000`, never mutates campaign unlocks) with local streak tracking.
  - **Optional Ironman Mode:** `-1` road slot (floor `3`), `0` Undo, and `0` boosters for tight purist runs.
  - **Photo Mode (`320×248`):** Client-side k-means++ photo-to-sand converter (`casual 6×5`, `standard 8×6`, `tricky 10×8` 4-slot) with transparency-safe color matching and local speckle smoothing.
- **Honest Mastery Scoring & Free Assists:** All boosters (`Undo`, `Lift`, `+1 Slot`, `Shuffle`) remain 100% free. Runs grade mastery transparently with `SCORE_PENALTIES` (`100` base, `-25` extra slot, `-15` Lift, `-10` Shuffle, `-5` Undo, floor `10`), **Bronze / Silver / Gold** medals, `roadWraps` / `blockedTaps` / `comboMax` tracking, non-laundering Undo (locked once the board clears), and a local **Copy challenge** summary.
- **Accessibility, Silent Haptics & Resilient Saves:** Optional **7-shape Colorblind Marks** (sand weave + vehicle rear-deck & badge shapes), WCAG AA UI contrast, zero audio (`navigator.vibrate` + optional experimental iOS 18+ Safari switch tap fallback with priority event coalescing), `schemaVersion: 2` dual `localStorage` + cached `IndexedDB` mirror with FIFO write queueing, RLE mid-run autosave, UTF-8 FNV-1a checksummed `SAND1-` backup codes (imports legacy v1 codes), and offline service worker (`vspvg-v3` with `asset-manifest.json` hashed-asset precaching).

## Local Development

```bash
npm install
npm run dev        # Start Vite dev server with --host for LAN testing
npm run typecheck  # Strict TypeScript check
npm test           # Run Vitest unit, parity, solvability & regression suites (108 tests across 13 files)
npm run build      # Typecheck + production bundle in dist/
```

## Player Feedback Collection (Google Sheet Webhook)

The in-app **Feedback** modal works out of the box with **Copy report** and pre-filled **GitHub issue** links (with attached stage, viewport, and browser metadata disclosed). To collect feedback directly into a Google Sheet without requiring logins:

1. Create a Google Sheet, open **Extensions -> Apps Script**, and paste [deploy/feedback-apps-script.gs](deploy/feedback-apps-script.gs) (includes `LockService`, formula-injection escaping, length/rate caps, and dedupe).
2. Click **Deploy -> New deployment -> Web app** (`Execute as: Me`, `Who has access: Anyone`) and copy the `/exec` URL.
3. Set `VITE_FEEDBACK_WEBHOOK_URL` as a GitHub Actions repository variable (`vars.VITE_FEEDBACK_WEBHOOK_URL`) or in `.env.local` for local builds. Because Apps Script requires `no-cors` opaque POSTs from static origins, client delivery is reported honestly as queued/unverified.

## Local Scores Only

All scores, Daily streaks, and mastery medals are stored strictly locally (`localStorage` + `IndexedDB` + `SAND1-` backup codes). The previously experimental Wave 3 Cloudflare Global Leaderboard (`leaderboard-worker/`) was cut on `2026-12-24` under the 14-day kill rule.

## Optional Self-Hosting Reference (Retired on Beelink `:8097`)

GitHub Pages is the sole live host (`AGENTS.md`). The optional `deploy/server.py`, `deploy/vspvg.service`, and `deploy-beelink.ps1` files remain in-repo (verified by `deploy/test_server_security.py`) as a hardened self-hosting reference. Copy `deploy/deploy.example.json` to `.deploy.local.json` (gitignored), fill in your SSH host, user, and ports, and deploy atomically with:

```powershell
.\deploy-beelink.ps1
```

## Continuity Docs
- [AGENTS.md](AGENTS.md) — Architecture, strict invariants, and verification loop
- [DECISIONS.md](DECISIONS.md) — Dated design & engineering decisions log
- [STATUS.md](STATUS.md) — Current build state, metrics, and roadmap
