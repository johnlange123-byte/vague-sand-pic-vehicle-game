# Vague Sand Pic Vehicle Game — Workspace & Agent Guide

Authoritative project guide for the **Vague Sand Pic Vehicle Game** repository (`vague-sand-pic-vehicle-game`). Check [STATUS.md](STATUS.md) for current state and [DECISIONS.md](DECISIONS.md) before altering core mechanics or hosting.

## Project Architecture
- `src/game/types.ts` — Core types (`Bus`, `VehicleKind`, `ExitingVehicle`, `RoadVehicle`, `HopperSplash`, `LevelDef`, `GameSnapshot`, `SaveData`)
- `src/game/palette.ts` — 7-color sunlit matte palette (including Color `7` Cream `#EFE4CA`) and perceptual RGB distance
- `src/game/haptics.ts` — Silent `navigator.vibrate` haptic controller + optional experimental iOS 18+ Safari switch tap fallback (zero audio)
- `src/game/sandGrid.ts` — Ultra-fine `320×248` (`79,360`-grain) falling-sand cellular automata with `initVisuals` solver fast-path, `renderDirty` cache flag, color-aware Mullins void diffusion, steep-spire dune rounding, zero-mean quartz facet tumbling, `~45°` kinetic repose, proportional `getDrainZoneRows()`, mineral strata shading, and curved parabolic hourglass X-sweep (`popReachableGrainsNearX`)
- `src/game/exitKinematics.ts` — Shared `C¹`-smooth arc-length exit curves & rear tailpipe pose calculations used by both engine and renderer
- `src/game/parkingLot.ts` — Directional `N/S/E/W` raycast blocking, cycle detection (`peelParkingLot`), and capacity-preserving shuffle
- `src/game/solver.ts` — Pure chunk-first exact drain builder (`buildExactDrainChunks`) with intra-wave largest-chunk pairing, strict non-overlapping `car <= pickup <= bus` capacity enforcement, and `O(N)` construction/peel-order + bounded beam-search solvability verifier (`verifyLevelSolvable`)
- `src/game/levels.ts` — 63 full-frame `320×248` pixel-art stages across 7 chapters (Scale2x/EPX upscaled `#1–#45`, native `320×248` `Grand Lots #46–#54` and `Colossus Lots #55–#63` up to `16×12` / `74` vehicles) + endless escalating `320×248` stages (`#64+`)
- `src/game/photoToLevel.ts` — Client-side k-means++ photo-to-sand converter (full-frame `320×248`)
- `src/game/engine.ts` — Game loop state machine (snappy `EXIT_EASE_KNEE` exit -> calm `0.25` length-aware looping road sweep -> uniform resolution-scaled hopper funnel pour -> drain-before-physics same-frame avalanche refill -> passing-lane burst), scoring (`100` Perfect / `-25` per extra slot up to 2 slots), lot intro & road pill shake/pop & win flash timers, deep Undo snapshots, Mystery `?` reveal, boosters, win/gridlock logic
- `src/game/renderer.ts` — High-DPI unified `<canvas>` playfield renderer (`renderDirty`-cached offscreen `320×248` sand canvas, warm sunlit open-sky shading with zero diagonal glint flashes, sleeker `12–34px` `1:1` top-down wheel-free `car`/`pickup`/`bus` silhouettes, vertical granular sand waterfalls, rippling mineral-speckled convex hopper mounds, landing splashes, launch headlamp flares, blocked brake-light flashes, no suction cones)
- `src/ui/feedback.ts` & `deploy/feedback-apps-script.gs` — In-app Feedback modal payload builder, Google Sheet Apps Script webhook POST (`no-cors` `text/plain`), clipboard copy, and pre-filled GitHub Issue fallback
- `src/main.ts` / `src/styles.css` — Mobile-first `100dvh` sunlit `unslop` Home Menu, active play HUD, 5-chapter Levels modal, Scores modal, Settings modal, Photo modal, and `localStorage` persistence (`vspvg-save-v1`)
- `deploy/` & `deploy-beelink.ps1` — Optional self-hosted static PWA server (`:8097`), systemd unit template (`vspvg.service`), and Tailscale HTTPS (`:8443`) deploy script (reads gitignored `.deploy.local.json`)

## Hard Invariants
1. **Zero audio:** Never add `AudioContext`, `<audio>`, or sound effects; use `HapticsEngine` only.
2. **Zero paywalls or ads:** All 45+ levels, Photo Mode, Undo, and boosters remain free.
3. **100% top-down, wheel-free, 1:1 vehicles:** Vehicles in the parking lot and on the horizontal road share the exact same physical `cellSize`-derived dimensions and top-down `drawVehicleCentered` renderer—no wheels, no suction cones, no rubber squash/stretch. Keep parked-vehicle direction arrows clear of windshields (roof center on cars/buses, ribbed cargo bed center on pickups) and verify renderer edits with a real mobile screenshot.
4. **Full-frame packed levels (`0%` stability):** Built-in stages fill all `width × height` cells edge-to-edge (`totalGrains() === width * height`, `0` initial slump) so pixel art never collapses before the first vehicle drains sand.
5. **Provable 0-booster solvability:** Every built-in stage (`1..63`), endless stage (`64+`), and custom photo stage must satisfy exact capacity-to-grain equality and pass `verifyLevelSolvable(..., maxDockSlots)`.
6. **Relative PWA asset paths:** Keep Vite `base: './'` and relative `./` paths in HTML, manifest, and service worker so GitHub Pages subpath hosting and root hosting both work identically.
7. **Self-hosting isolation:** Never call `tailscale serve reset` or modify unrelated co-hosted services. Keep hostnames and target credentials in gitignored `.deploy.local.json`.
8. **Frame-rate-independent sand & mid-pull visual checks:** Keep sand draining and `stepPhysics` coupled on a fixed sub-tick accumulator (`60Hz`/`120Hz` parity), and verify sand-physics/renderer edits with mid-pull `390×844` screenshots checking for vertical shear seams, cross-color pour alignment, and flush bottom-lip refill.

## Standard Verification Loop
```powershell
npm run typecheck
npm test
npm run build
```
