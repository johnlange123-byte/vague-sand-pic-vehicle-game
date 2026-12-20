# Vague Sand Pic Vehicle Game — Workspace & Agent Guide

Authoritative project guide for the **Vague Sand Pic Vehicle Game** repository (`vague-sand-pic-vehicle-game`). Check [STATUS.md](STATUS.md) for current state/metrics and [DECISIONS.md](DECISIONS.md) before altering core mechanics or hosting.

## Project Architecture
- `src/game/types.ts` — Shared dependency-free types & single-source constants (`PALETTE_COUNT = 7`, `SAVE_SCHEMA_VERSION = 2`, `SCORE_PENALTIES`, `DAILY_LEVEL_ID_BASE = 1_000_000`, `MedalTier`, `RunAssists`, `RunMetrics`, `DailyBestEntry`, `DailyStreakState`, `ChapterName` 9 chapters, `LevelDef`, `GameSnapshot`, `SavedRunState`, `SaveData`)
- `src/game/palette.ts` — 7-color sunlit matte palette (including Color `7` Cream `#EFE4CA`), WCAG-tuned `inkHex`, and 7 distinct `ColorMarkShape` CVD marks (`getColorMarkShape`)
- `src/game/haptics.ts` — Silent `navigator.vibrate` controller (`9ms`, `130→85ms` fill cadence), optional experimental iOS 18+ switch tap fallback (deduplicated DOM node), clock-switch guard, and priority-coalesced event queue (zero audio)
- `src/game/sandGrid.ts` — Ultra-fine `320×248` (`79,360`-grain) cohesive sticky kinetic-sand CA (`~63°` repose) with incremental `colorCounts`/`totalGrainCount`, zero-alloc flat scratch buffer + max-heap `popReachableGrainsNearXInto()`, sweep-safe same-color Mullins void diffusion, viscous slump drag with exact fixed-point guard, zero-mean quartz facet tumbling, byte-packed RLE compact Undo snapshots, unified `visual` rules, and `initVisuals` solver fast-path
- `src/game/exitKinematics.ts` — Shared `C¹`-smooth arc-length exit curves with column-aware `'N'` left/right turns (`turnRight`), cached `ExitPathMetrics`, and `gutterCells`-aligned tailpipe poses
- `src/game/parkingLot.ts` — Flat `Int16Array` directional raycast blocking, acyclic peel detection, shared `createRng` (Mulberry32), `classifyLength2Kinds`, and tier-preserving `rebalanceAndShuffleParkedBuses`
- `src/game/solver.ts` — Chunk-first exact drain builder (`local absorbTinyChunks`), `~45°` `drainDock` alignment, `scrambleSwaps`/`targetedMystery`/`estimateLevelPar`, strict `car <= pickup <= bus` capacity enforcement, and verified `O(N)` + bounded beam-search solvability verifier (`verifyLevelSolvable`) with verified fallback layouts
- `src/game/levels.ts` — `81` full-frame `320×248` stages across 9 chapters (`#1–#45` Scale2x/EPX upscaled, `#46–#81` native `320×248` incl. Ch.8 `Botanicals` & Ch.9 `Night Markets`, 3-slot challenges, bosses), `getChapterMeta()`, `listCampaignMeta()`, escalating Endless (`#82+`), deterministic UTC Daily Seed (`getDailyLevel`, `id >= 1_000_000`), and LRU `levelCache` (`24`)
- `src/game/photoToLevel.ts` — Client-side transparency-safe D²-weighted seeded k-means++ photo-to-sand converter (native `320×248`, `casual 6×5`, `standard 8×6`, `tricky 10×8` 4-slot)
- `src/game/engine.ts` — Full-engine fixed `120Hz` simulation (`60Hz`/`120Hz`/`144Hz` exact parity, `MAX_SIM_STEPS = 6`), exponential smoothing, swap-pop FX arrays, deterministic `runSeed` shuffle, honest scoring (`computeRunScore` / `computeMedalTier` / `SCORE_PENALTIES`), `blockedTaps`/`roadFullTaps`/`roadWraps`/`combo`/`comboMax`/`assists`, optional Ironman mode (`-1` slot floor `3`, `0` assists), non-laundering Undo locked on `isBoardCleared()`, strict `restoreRunState`, and pinwheel gridlock detection
- `src/game/renderer.ts` — High-DPI unified `<canvas>` renderer (`StageLayout` cache, `Map`-indexed lookups, adaptive `1×`/`2×` sand blit, `#CFC7B9` empty backing, `#4E4A45` speckle asphalt, `1:1` wheel-free die-cast vehicles, braided curved Venturi waterfalls, centered `sqrt`-spread hopper cones, optional Colorblind Marks, small-cell `?`/arrow & roof clearance)
- `src/ui/storage.ts` — `schemaVersion: 2` persistence (`vspvg-save-v1`, `vspvg-run-v1`, `sandy-bus-save-v1` migration), cached `IDBDatabase` handle + FIFO write/delete queue (`flushStorageQueue`), `hasSaveChanged`/`medalRank`, strict `validateSavedRunState` & `decodeSandRle` (`PALETTE_COUNT`), UTF-8 FNV-1a checksummed `SAND1-` backup codes (reads legacy v1), and isolated 128-bit `playerToken` (`vspvg-player-token-v1`, excluded from `SaveData`/`SAND1-`) + `Sand-XXXX` default handle
- `src/ui/leaderboard.ts` & `leaderboard-worker/` — Optional Experimental Wave 3 Global Leaderboard client (`VITE_LEADERBOARD_URL`, `8s` timeout, zero fake ranks) and standalone Cloudflare Workers + D1 backend (`schema.sql`, `wrangler.toml`, pure `src/logic.ts`, `src/index.ts`, `tsconfig.json`, `README.md`; `14-day kill rule`)
- `src/ui/feedback.ts` & `deploy/feedback-apps-script.gs` — Feedback modal builder/history validation (`unverified: true` on `no-cors` opaque POST, metadata disclosure, GitHub Issue fallback) + hardened Google Apps Script receiver (`LockService`, formula escaping, caps, rate limit, dedupe)
- `src/ui/icons.ts` — Single stroke-`1.75` SVG icon set (zero emojis)
- `src/main.ts` / `src/styles.css` — Mobile-first `100dvh` sunlit `unslop` shell (`rAF` paused behind opaque menus/modals, `createElement`/`textContent` DOM rendering, safe-area insets, WCAG AA contrast, 9-chapter Levels modal, Daily Seed CTA, Colorblind/Ironman Settings, Medal Win modal + `Copy challenge`, `[Personal | Daily]` Scores modal)
- `public/sw.js` — Service worker (`vspvg-v2`: network-first HTML, SWR shell/icons/manifest, 48-entry `/assets/` cache-first cap, bypasses `/api/`, `/v1/`, `/health`, relative `./` paths)
- `deploy/` (`server.py`, `vspvg.service`, `deploy.example.json`) & `deploy-beelink.ps1` — Optional self-hosted static PWA server (CSP, headers, no dir listing, dotfile/symlink guard, `HEAD /health`, `15s` timeout), hardened systemd unit, and atomic `dist.new` swap Tailscale Serve (`:8443` -> `:8097`) deploy script (reads gitignored `.deploy.local.json`)

## Hard Invariants
1. **Zero audio:** Never add `AudioContext`, `<audio>`, or sound effects; use `HapticsEngine` only.
2. **Zero paywalls or ads:** All 81+ campaign stages, Endless, Daily Seed, Ironman, Photo Mode, Undo, and boosters remain free (assists affect mastery score/medal only).
3. **100% top-down, wheel-free, 1:1 vehicles:** Lot and road vehicles share `cellSize`-derived dimensions and top-down `drawVehicleCentered` — no wheels, no suction cones, no rubber squash/stretch, no tire tracks. Keep parked-vehicle direction arrows clear of windshields, `?` tarps, and Colorblind Marks; verify renderer edits with real `390×844` mobile screenshots.
4. **Full-frame packed levels (`0%` stability):** Built-in stages (`1..81`), Endless (`82+`), and Daily Seed fill all `width × height` cells edge-to-edge (`totalGrains() === width * height`, `0` initial slump).
5. **Provable 0-booster solvability:** Every campaign stage (`1..81`), Endless stage (`82+`), Daily Seed, and custom photo stage must satisfy exact capacity-to-grain equality, `car <= pickup <= bus` bands, and pass `verifyLevelSolvable(..., maxDockSlots)`.
6. **Relative PWA asset paths:** Keep Vite `base: './'` and relative `./` paths in HTML, manifest, and `sw.js` so GitHub Pages subpath hosting and root hosting both work identically.
7. **Self-hosting isolation:** Never call `tailscale serve reset` or modify unrelated co-hosted services. Keep hostnames/credentials in gitignored `.deploy.local.json`. Never expose the Beelink to public untrusted leaderboard writes.
8. **Full-engine fixed `120Hz` parity & mid-pull visual checks:** Keep the entire simulation (drain, sand, road, exits, smoothers, particles) on the fixed `120Hz` accumulator (`60Hz`/`120Hz`/`144Hz` exact parity), keep Mullins diffusion same-color only, and verify sand/renderer edits with mid-pull `390×844` screenshots.
9. **Safe DOM & honest persistence:** Never interpolate player/level/leaderboard data into `innerHTML` (use `createElement`/`textContent`), never trust client-supplied `score`/`medal`/`SAND1-` backup codes or leak `playerToken` into exports/logs/GET queries, and never report opaque `no-cors` responses as verified server writes.
10. **Fail-closed Worker config & single-source comparators:** Never silently default security salts or duplicate PB/rank comparators across client and Worker; require fail-closed Worker env checks and reuse `storage.ts`/`RANK_ORDER_SPEC` single sources.

## Standard Verification Loop
```powershell
npm run typecheck
npm test
npm run build
```
