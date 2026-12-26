# Vague Sand Pic Vehicle Game — Workspace & Agent Guide

Authoritative project guide for the **Vague Sand Pic Vehicle Game** repository (`vague-sand-pic-vehicle-game`). Check [STATUS.md](STATUS.md) for current state/metrics and [DECISIONS.md](DECISIONS.md) before altering core mechanics or hosting.

## Project Architecture
See [ARCHITECTURE.md](ARCHITECTURE.md) for the full module catalog. Note: Wave 3 Experimental Global Leaderboard (`leaderboard-worker/` & `src/ui/leaderboard.ts`) was cut on `2026-12-24` under the 14-day kill rule; earlier Beelink `:8097` self-host is retired (GitHub Pages is sole live host).

## Hard Invariants
1. **Zero audio:** Never add `AudioContext`, `<audio>`, or sound effects; use `HapticsEngine` only.
2. **Zero paywalls or ads:** All 81+ campaign stages, Endless, Daily Seed, Ironman, Photo Mode, Undo, and boosters remain free (assists affect mastery score/medal only).
3. **100% top-down, wheel-free, 1:1 vehicles:** Lot and road vehicles share `cellSize`-derived dimensions and top-down `drawVehicleCentered` — no wheels, no suction cones, no rubber squash/stretch, no tire tracks. Keep parked-vehicle direction arrows clear of windshields, `?` tarps, and Colorblind Marks; verify renderer edits with real `390×844` mobile screenshots.
4. **Full-frame packed levels (`0%` stability):** Built-in stages (`1..81`), Endless (`82+`), and Daily Seed fill all `width × height` cells edge-to-edge (`totalGrains() === width * height`, `0` initial slump).
5. **Provable 0-booster solvability:** Every campaign stage (`1..81`), Endless stage (`82+`), Daily Seed, and custom photo stage must satisfy exact capacity-to-grain equality, `car <= pickup <= bus` bands, and pass `verifyLevelSolvable(..., maxDockSlots)`.
6. **Relative PWA asset paths:** Keep Vite `base: './'` and relative `./` paths in HTML, manifest, and `sw.js` so GitHub Pages subpath hosting and root hosting both work identically.
7. **Self-hosting isolation:** Never call `tailscale serve reset` or modify unrelated co-hosted services. Keep hostnames/credentials in gitignored `.deploy.local.json`. Never expose the Beelink to public untrusted leaderboard writes.
8. **Full-engine fixed `120Hz` parity & mid-pull visual checks:** Keep the entire simulation (drain, sand, road, exits, smoothers, particles) on the fixed `120Hz` accumulator (`60Hz`/`120Hz`/`144Hz` exact parity), keep Mullins diffusion same-color only, verify sand/renderer edits with mid-pull `390×844` screenshots, and split heavy `120Hz` campaign replay tests per stage with periodic `setTimeout(0)` yields so 2-vCPU GitHub Actions runners don't starve Vitest worker RPC or time out Pages deploys.

## Standard Verification Loop
```powershell
npm run typecheck
npm test
npm run build
```
