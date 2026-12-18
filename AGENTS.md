# Vague Sand Pic Vehicle Game — Workspace & Agent Guide

Authoritative project guide for the **Vague Sand Pic Vehicle Game** repository (`vague-sand-pic-vehicle-game`). Check [STATUS.md](STATUS.md) for current state and [DECISIONS.md](DECISIONS.md) before altering core mechanics or hosting.

## Project Architecture
- `src/game/types.ts` — Core types (`Bus`, `VehicleKind`, `ExitingVehicle`, `RoadVehicle`, `HopperSplash`, `LevelDef`, `GameSnapshot`, `SaveData`)
- `src/game/palette.ts` — 7-color sunlit matte palette (including Color `7` Cream `#EFE4CA`) and perceptual RGB distance
- `src/game/haptics.ts` — Silent `navigator.vibrate` haptic controller + optional experimental iOS 18+ Safari switch tap fallback (zero audio)
- `src/game/sandGrid.ts` — Multi-resolution falling-sand cellular automata (`160×124`, `192×148` Grand, `224×172` Colossus) with proportional `getDrainZoneRows()`, gentle shallow-slope relaxation, mineral strata shading, funnel-weighted localized X-sweep (`popReachableGrainsNearX`), and zero-allocation solver helpers
- `src/game/exitKinematics.ts` — Shared `C¹`-smooth arc-length exit curves & rear tailpipe pose calculations used by both engine and renderer
- `src/game/parkingLot.ts` — Directional `N/S/E/W` raycast blocking, cycle detection (`peelParkingLot`), and capacity-preserving shuffle
- `src/game/solver.ts` — Parity-friendly + randomized acyclic layout generator (`generateAcyclicLayout`), slot-weight-matched drain chunk builder (`car: 1.0×`, `pickup: 1.35×`, `bus: 1.85×` with strict `car < pickup < bus` capacity invariant), bounded beam-search + construction/peel-order solvability verifier (`verifyLevelSolvable`), and `generateSolvableParkingLot`
- `src/game/levels.ts` — 63 full-frame pixel-art stages across 7 chapters (`Coastal #1–#9`, `Nature & Play #10–#18`, `Gallery #19–#27`, `Mega Lots #28–#36`, `Master Lots #37–#45`, `Grand Lots #46–#54` at `192×148` up to `15×11`, and `Colossus Lots #55–#63` at `224×172` up to `16×12` / `74` vehicles) + endless escalating `224×172` stages (`#64+`)
- `src/game/photoToLevel.ts` — Client-side k-means++ photo-to-sand converter (full-frame `160×124`)
- `src/game/engine.ts` — Game loop state machine (snappy `EXIT_EASE_KNEE` exit -> length-aware looping road sweep -> resolution- & kind-scaled hopper funnel pour -> passing-lane burst), scoring (`100` Perfect / `-25` per extra slot up to 2 slots), lot intro & road pill shake/pop & win flash timers, deep Undo snapshots, Mystery `?` reveal, boosters, win/gridlock logic
- `src/game/renderer.ts` — High-DPI unified `<canvas>` playfield renderer (enlarged sand basin, sleeker `12–34px` `1:1` top-down wheel-free `car`/`pickup`/`bus` silhouettes, vertical granular sand waterfalls, rippling mineral-speckled convex hopper mounds, landing splashes, launch headlamp flares, blocked brake-light flashes, no suction cones)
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

## Standard Verification Loop
```powershell
npm run typecheck
npm test
npm run build
```
