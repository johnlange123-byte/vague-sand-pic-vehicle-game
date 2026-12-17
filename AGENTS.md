# Sandy Bus — Workspace & Agent Guide

Authoritative project guide for the Sandy Bus repository. Check [STATUS.md](STATUS.md) for current state and [DECISIONS.md](DECISIONS.md) before altering core mechanics or hosting.

## Project Architecture
- `src/game/types.ts` — Core types (`Bus`, `VehicleKind`, `ExitingVehicle`, `RoadVehicle`, `LevelDef`, `GameSnapshot`, `SaveData`)
- `src/game/palette.ts` — 7-color sunlit matte palette (including Color `7` Cream `#EFE4CA`) and perceptual RGB distance
- `src/game/haptics.ts` — Silent `navigator.vibrate` haptic feedback controller (no audio)
- `src/game/sandGrid.ts` — `160×124` typed-array falling-sand cellular automata, mineral strata shading, localized X-sweep (`popReachableGrainsNearX`), and zero-allocation solver helpers (`popReachableGrainsFast`, `settleVerticalThenSlide`)
- `src/game/parkingLot.ts` — Directional `N/S/E/W` raycast blocking, cycle detection (`peelParkingLot`), and capacity-preserving shuffle
- `src/game/solver.ts` — Cycle-breaker acyclic layout generator (`generateAcyclicLayout`), bounded beam-search + topological peel solvability verifier (`verifyLevelSolvable`), and `generateSolvableParkingLot`
- `src/game/levels.ts` — 36 full-frame `160×124` pixel-art stages across 4 chapters (`Coastal #1–#9`, `Nature & Play #10–#18`, `Gallery #19–#27`, `Mega Lots #28–#36` up to `12×9`) + endless `12×9` stages (`#37+`)
- `src/game/photoToLevel.ts` — Client-side k-means++ photo-to-sand converter (full-frame `160×124`)
- `src/game/engine.ts` — Game loop state machine (arc-length exit -> looping road sweep -> passing-lane merge), deep Undo snapshots, Mystery `?` reveal, boosters, win/gridlock logic
- `src/game/renderer.ts` — High-DPI unified `<canvas>` playfield renderer (`1:1` top-down wheel-free `car`/`pickup`/`bus` silhouettes, sunlit dune-crest sand shading, no suction cones)
- `src/main.ts` / `src/styles.css` — Mobile-first `100dvh` sunlit `unslop` HUD shell, 4-chapter Levels modal, Photo modal, and `localStorage` persistence (`sandy-bus-save-v1`)
- `deploy/` & `deploy-beelink.ps1` — Zero-dependency Python 3.12 static PWA server (`:8097`), systemd unit template (`sandy-bus.service`), and Tailscale HTTPS (`:8443`) deploy script (reads gitignored `.deploy.local.json`)

## Hard Invariants
1. **Zero audio:** Never add `AudioContext`, `<audio>`, or sound effects; use `HapticsEngine` (`navigator.vibrate`) only.
2. **Zero paywalls or ads:** All 36+ levels, Photo Mode, Undo, and boosters remain free.
3. **100% top-down, wheel-free, 1:1 vehicles:** Vehicles in the parking lot and on the horizontal road share the exact same physical `cellSize`-derived dimensions and top-down `drawVehicleCentered` renderer—no wheels, no suction cones, no rubber squash/stretch.
4. **Full-frame packed levels (`0%` stability):** Built-in stages fill all `160×124` cells edge-to-edge (`totalGrains() === 19,840`, `0` initial slump) so pixel art never collapses before the first vehicle drains sand.
5. **Provable 0-booster solvability:** Every built-in stage (`1..36`), endless stage (`37+`), and custom photo stage must satisfy exact capacity-to-grain equality and pass `verifyLevelSolvable(..., 5)`.
6. **Self-hosting isolation:** Never call `tailscale serve reset` or modify unrelated co-hosted services. Keep hostnames and target credentials in gitignored `.deploy.local.json`.
7. **Project-local tooling:** Keep all tooling scoped to this repository without requiring global plugins or CLIs.

## Standard Verification & Deploy Loop
```powershell
npm run typecheck
npm test
npm run build
.\deploy-beelink.ps1   # Optional: publishes dist/ using gitignored .deploy.local.json
```
