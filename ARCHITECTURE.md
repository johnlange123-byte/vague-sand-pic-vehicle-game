# Vague Sand Pic Vehicle Game — Architecture Reference

Moved out of `AGENTS.md` to keep turn-0 context lean. See [AGENTS.md](AGENTS.md) for Hard Invariants & Verification Loop, [STATUS.md](STATUS.md) for live state, and [DECISIONS.md](DECISIONS.md) for design decisions.

- `src/game/types.ts` — Shared dependency-free types & constants (`PALETTE_COUNT = 7`, `SAVE_SCHEMA_VERSION = 2`, `SCORE_PENALTIES`, `DAILY_LEVEL_ID_BASE = 1_000_000`, `MedalTier`, `RunAssists`, `RunMetrics`, `DailyBestEntry`, `DailyStreakState`, `ChapterName`, `LevelDef`, `SavedRunState`, `SaveData`).
- `src/game/palette.ts` — 7-color sunlit matte palette + WCAG-tuned `inkHex` + 7 CVD `ColorMarkShape` marks.
- `src/game/haptics.ts` — Silent `navigator.vibrate` controller + optional iOS 18+ switch tap fallback (zero audio).
- `src/game/sandGrid.ts` (+ `sandPhysics.ts`, `sandDrain.ts`, `sandSnapshot.ts`) — `320×248` (`79,360`-grain) cohesive kinetic-sand CA, max-heap U-bowl draining, shade/RLE snapshots.
- `src/game/exitKinematics.ts` — `C¹`-smooth arc-length exit curves with column-aware `'N'` turns.
- `src/game/parkingLot.ts` — Flat `Int16Array` directional raycast blocking, peel detection, `createRng`, `rebalanceAndShuffleParkedBuses`.
- `src/game/solver.ts` (+ `solverChunks.ts`, `solverLayout.ts`) — Exact drain chunk builder, `drainDock`, `verifyLevelSolvable` (`O(N)` + bounded beam search), lot layout/pairing helpers.
- `src/game/levels.ts` — 81 full-frame `320×248` stages across 9 chapters + Endless (`#82+`) + deterministic UTC Daily Seed + LRU `levelCache` (`24`).
- `src/game/photoToLevel.ts` — Client-side k-means++ photo-to-sand converter.
- `src/game/engine.ts` (+ `engineScoring.ts`, `engineRunState.ts`, `engineFx.ts`, `engineRoad.ts`, `engineActions.ts`) — Fixed `120Hz` simulation engine.
- `src/game/renderer.ts` (+ `stageLayout.ts`, `sandShader.ts`, `vehicleHopperArt.ts`, `vehicleArt.ts`, `pourFx.ts`, `roadDraw.ts`, `lotDraw.ts`) — High-DPI `<canvas>` renderer.
- `src/ui/storage.ts` — `schemaVersion: 2` persistence (`vspvg-save-v1`, `vspvg-run-v1`, `sandy-bus-save-v1` migration), cached IDB handle + FIFO queue, `SAND1-` backup codes.
- `src/ui/feedback.ts` & `deploy/feedback-apps-script.gs` — Feedback modal & Google Apps Script receiver.
- `src/ui/icons.ts` — Stroke-`1.75` SVG icon set (zero emojis).
- `src/main.ts` (+ `src/ui/domHelpers.ts`, `shellTemplate.ts`, `modalTemplates.ts`, `menuScreen.ts`, `stageControls.ts`, `scoresModal.ts`, `settingsModal.ts`, `utilityModals.ts`, `winController.ts`) & `src/styles.css` (+ `src/styles/{base-menu,play-stage,modals-core,scores-settings,levels-grid,modals-extra}.css`) — Mobile-first `100dvh` sunlit `unslop` shell with global `[hidden] { display: none !important; }` in `base-menu.css`.
- `src/game/__tests__/` — 13 Vitest suites (`108` tests total; `leaderboard.test.ts` & `leaderboard-worker/` cut `2026-12-24` under 14-day kill rule).
- `public/sw.js` & `vite.config.ts` — Relative-path service worker (`vspvg-v3`: network-first HTML, SWR shell/icons/manifest, build-emitted `dist/asset-manifest.json` Vite hashed-asset precaching on `install`, 48-entry `/assets/` cap, offline `Response.error()` fallback on `/assets/` misses; byte-identical to `dist/sw.js`).
- `deploy/` & `deploy-beelink.ps1` — `feedback-apps-script.gs` (active webhook receiver), plus `server.py`, `vspvg.service`, `deploy-beelink.ps1`, and `test_server_security.py` (`6/6` tests; optional local/self-host references — earlier Beelink `:8097` live self-host retired).
- Live host: GitHub Pages subpath (`https://johnlange123-byte.github.io/vague-sand-pic-vehicle-game/`, Vite `base: './'`). Earlier Beelink `:8097` self-host retired.
