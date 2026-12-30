# FAST_MAP — Vague Sand Pic Vehicle Game (`Sand Game`)

> Concise repo map (`<1.5k` tokens, Graphify-verified @ `3551322`, 0 import cycles). Read `AGENTS.md` for hard invariants. Refresh AST graph with `graphify update .` (writes git-excluded `graphify-out/`).

## Stack & Hosting
- **Stack:** TypeScript 5.7, Vite 6 (`base: './'`), HTML5 `<canvas>` PWA (GitHub Pages sole live host), Vitest 3 (`30s` timeout), zero audio (haptic-only), zero paywalls/ads.
- **Entrypoint:** `index.html` → `src/main.ts` (loop, HUD, controls, save wiring) + `public/sw.js` (`vspvg-v3`, must stay SHA-256 identical to `dist/sw.js`; precaches Vite-hashed `./assets/*` via build-emitted `dist/asset-manifest.json`).

## Graphify God Nodes & Core Modules (`src/game/`)
- **Core Simulation:** `engine.ts` (`GameEngine` — 100 edges, fixed `120Hz` accumulator for drain, sand, road, exits, smoothers, particles; `hasRunProgress`, `getAssistCount`), `engineActions.ts` (`dispatchParkedBus`), `engineRunState.ts` (`validateSavedRunState`).
- **Sand & Physics:** `sandGrid.ts` (`SandGrid` — 56 edges, drain zones, reachability), `sandSnapshot.ts` (`decodeCompactSandRle`), `sandPhysics.ts` (`stepSandPhysics`, cohesive `42–45°` dunes, same-color Mullins diffusion).
- **Levels & Solver:** `levels.ts` (`getLevel` — 36 edges, exempt `2,869L` blueprint catalog for 81 campaign + Endless + Daily Seed + Photo), `solver.ts` (`verifyLevelSolvable` — 25 edges, 0-booster solvability, `fitChunksToFallbackSlots`), `solverChunks.ts` (`buildExactDrainChunks`, `absorbTinyChunksSafe`, `rebalanceTinyTailChunksSafe`), `solverLayout.ts`.
- **Rendering & Art:** `renderer.ts` (`GameRenderer`, `hitTestParkedBus`), `stageLayout.ts` (`computeStageLayout`, `<canvas>` layout), `exitKinematics.ts` (`sampleExitPose`, exit curves), `vehicleArt.ts` (`drawVehicleCentered` — 100% top-down, wheel-free, 1:1 lot/road scale), `palette.ts` (CVD-safe colors).
- **Haptics:** `haptics.ts` (`HapticsEngine` — 58 edges, iOS direct-touch switch overlays).

## UI Controllers & Persistence (`src/ui/`)
- `domHelpers.ts` (`copyText` with `window.isSecureContext` + `preventScroll` fallback, `createRafScheduler`), `shellTemplate.ts`, `modalTemplates.ts`, `menuScreen.ts` (`createMenuController`), `stageControls.ts` (`createStageControls`, `2.5×` speed hold/toggle, iOS overlay sync), `utilityModals.ts` (`createUtilityModalsController`), `settingsModal.ts`, `scoresModal.ts`, `winController.ts` (`createWinController`, `computeNextDailyStreak`), `storage.ts` (`parseSaveData`, `encodeSaveCode`, `vspvg-save-v1` IndexedDB + `SAND1-` export codes, Daily Streak).
- **Auxiliary:** `deploy/server.py` + `deploy/vspvg.service` + `deploy-beelink.ps1` (optional/retired self-host references, tested by `deploy/test_server_security.py` `6/6`), `deploy/feedback-apps-script.gs`.
- **Tests:** 13 Vitest suites (`108` tests) in `src/game/__tests__/` (incl. `serviceWorker.test.ts` + `campaignReplayAndStorage.test.ts` `~195s` full 120Hz replays).

## Fast Verification & Hard Traps
- **Canonical loop:** `npm run typecheck && npm test && npm run build` (confirm `public/sw.js` == `dist/sw.js`).
- **CI replay rule:** Keep heavy `120Hz` campaign replay tests (`src/game/__tests__/campaignReplayAndStorage.test.ts`) split per stage with periodic `setTimeout(0)` yields so 2-vCPU GitHub Actions runners don't starve Vitest worker RPC.
- **Visual checks:** Verify renderer/sand edits with mid-pull `390×844` mobile screenshots.
- **Structural queries:** `graphify query "<q>"` / `graphify affected "<symbol>"` against `graphify-out/graph.json`.
