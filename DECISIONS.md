# Sandy Bus — Engineering & Design Decisions

Dated log of key architecture and gameplay choices so future sessions do not regress settled behavior.

## 2026-12-17 — Core Architecture & UX
- **Silent Haptics Only (No Audio):** Vibration feedback only (`navigator.vibrate` in `src/game/haptics.ts`). Never add Web Audio or sound files.
- **Sunlit Boardwalk `unslop` Aesthetic:** Warm parchment/sandstone surfaces (`#EAE4D9` desk, `#F6F3EC` shell, `#DDD6C8` tarmac), terracotta primary accent (`#C85A32`), single stroke-`1.75` SVG icon set, zero emojis, tabular figures, and sentence-case copy.
- **Zero-Booster Solvability Invariant:** Unlike commercial clones that force deadlocks for booster purchases, every stage is constructed from simulated bottom-up drain chunks and verified winnable with 5 road slots and 0 boosters via `verifyLevelSolvable`.

## 2026-12-17 — Authentic Looping Road & Top-Down 1:1 Vehicles
- **Drive-Off -> Looping Horizontal Road:** Replaced static dock boxes with a two-lane horizontal asphalt road and centered `N/5` (`+`) pill. Vehicles drive off-screen along their exit arrows (`'N'` uses a smooth arc-length quarter-turn onto the top apron) before entering the left side of the road, sweep left-to-right vacuuming matching sand directly underneath (`popReachableGrainsNearX`), wrap around if partially full, and merge smoothly into the lower passing lane upon reaching `100%` (`✓`).
- **100% Top-Down, Wheel-Free, 1:1 Scale:** Removed side-profile road art, wheels, vertical bobbing/stretch, and translucent suction cones. Both lot and road vehicles share `drawVehicleCentered` at exact `cellSize` dimensions, enabling `12×9` Mega Lots (`34–42` vehicles) cleanly on mobile screens.

## 2026-12-17 — High-Res `160×124` Full-Frame Sand & Cream Palette
- **Packed `160×124` Grids (`19,840` grains):** Doubled logical sand resolution from `108×84` and added Color `7` (`Cream` `#EFE4CA` with dark-tinted windshields). Filling every cell edge-to-edge prevents artworks like *Great Wave* from slumping at `0%`.
- **Fast Zero-Allocation Solver Helpers:** Added `popReachableGrainsFast`, `settleVerticalThenSlide`, topological peel probe, and cycle-breaker repair in `generateAcyclicLayout` so massive `12×9` lots generate and verify within Vitest's `5000ms` per-chapter budget.

## 2026-12-17 — Self-Hosting & Public Repo Separation
- **Project-Local Tooling:** Kept all build and deployment tooling self-contained inside this repo.
- **Isolated Static PWA Server + Gitignored Deploy Config:** Hosted `dist/` via zero-dependency `deploy/server.py` on loopback `:8097` (`sandy-bus.service`) exposed over a dedicated Tailscale HTTPS port (`:8443`), keeping personal hostnames and co-hosted service checks in gitignored `.deploy.local.json`.

## 2026-12-17 — Responsive Sizing, Length-Aware Convoy & Shared Exit Kinematics
- **Coupled Responsive Stage Layout:** Replaced fixed `22–32px` cell clamps with a joint solver in `computeStageLayout` (`14–38px` cells, dynamic two-lane road height with `4px` curb/divider margins, and road pill anchored below the lower passing lane) so early `7×5` lots scale generously while `12×9` Mega Lots fit cleanly on compact mobile viewports without overflow.
- **Length-Aware Convoy & Jam-Proof Loop Period:** Synced live `cellSize / sandInner.w` into `GameEngine.setStageMetrics` so every pair of road vehicles maintains exact bumper-to-bumper clearance (`getMinPairGap`) across `car`/`pickup`/`bus` mixes, expanding the off-screen wrap period dynamically for up to 6 full-length buses.
- **Single-Source Exit Kinematics & Tactile Lot Polish:** Extracted C1-smooth arc-length exit curves (`src/game/exitKinematics.ts`) shared by `GameEngine` (constant-speed timing + exact rear tailpipe exhaust) and `GameRenderer`, fixing the row-0 `'N'` launch snap; added distinct 1:1 top-down `car`/`pickup`/`bus` detailing, smooth `displayFilled` hopper tweening, curved mineral sand streams, subtle passing-lane merge yaw, two-phase blocked recoil + impact-delayed blocker nudges, tarp-slide Mystery `?` reveals, and staggered wave Shuffle transitions.
