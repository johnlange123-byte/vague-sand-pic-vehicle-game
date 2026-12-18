# Vague Sand Pic Vehicle Game — Engineering & Design Decisions

Dated log of key architecture and gameplay choices so future sessions do not regress settled behavior.

## 2026-12-17 — Core Architecture & UX
- **Silent Haptics Only (No Audio):** Tactile vibration feedback only (`navigator.vibrate` + optional experimental iOS 18+ switch fallback in `src/game/haptics.ts`). Never add Web Audio or sound files.
- **Sunlit Boardwalk `unslop` Aesthetic:** Warm parchment/sandstone surfaces (`#EAE4D9` desk, `#F6F3EC` shell, `#DDD6C8` tarmac), terracotta primary accent (`#C85A32`), single stroke-`1.75` SVG icon set, zero emojis, tabular figures, and sentence-case copy.
- **Zero-Booster Solvability Invariant:** Every stage is constructed from simulated bottom-up drain chunks and verified winnable with 5 road slots and 0 boosters via `verifyLevelSolvable`.

## 2026-12-17 — Looping Road & Top-Down 1:1 Vehicles
- **Drive-Off -> Looping Horizontal Road:** Vehicles drive off-screen along their exit arrows (`'N'` uses a `C¹`-smooth arc-length quarter-turn onto the top apron) before entering the left side of a two-lane horizontal asphalt road, sweep left-to-right collecting matching sand directly overhead (`popReachableGrainsNearX`), wrap around if partially full, and merge into the lower passing lane upon reaching `100%` (`✓`).
- **100% Top-Down, Wheel-Free, 1:1 Scale:** Both lot and road vehicles share `drawVehicleCentered` at exact `cellSize` dimensions (`14–38px`), with distinct `car`, `pickup` (ribbed open bed), and `bus` (twin roof hatches / articulated hopper) detailing.

## 2026-12-17 — High-Res `160×124` Full-Frame Sand & Pouring Visuals
- **Packed `160×124` Grids (`19,840` grains):** Edge-to-edge full-frame pixel-art paintings (`7` colors including Cream `#EFE4CA`) guarantee `0` initial slump at `0%`.
- **Hopper-Aligned Vertical Waterfalls & Textured Mounds:** Tightened drain radius to the open cargo bed mouth with balanced funnel weights and gentle shallow-slope relaxation (~`32°` dune repose), added gravity-tapering granular vertical waterfalls exiting a subtle bottom drain-lip notch, landing splash motes, and deterministic mineral-speckled convex sand mounds inside vehicle hoppers.

## 2026-12-17 — Brand Independence, Home Menu & GitHub Pages
- **Original Title (`Vague Sand Pic Vehicle Game`):** Renamed app, manifest (`short_name: Sand Pic Game`), repo (`vague-sand-pic-vehicle-game`), and storage key (`vspvg-save-v1`) to eliminate any trademark overlap with commercial mobile titles.
- **Home Menu, Scores, Settings & iOS Polish:** Added sunlit Home Menu with live mineral-sand stage preview, Pause/Resume & Exit flow, Scores & Settings modals, `180×180` PNG `apple-touch-icon`, `-webkit-user-select` / `-webkit-touch-callout` iOS guards, and GitHub Pages auto-deployment with relative `./` paths and network-first HTML service worker caching.
