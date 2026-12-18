# Vague Sand Pic Vehicle Game — Engineering & Design Decisions

Dated log of key architecture and gameplay choices so future sessions do not regress settled behavior.

## 2026-12-17 — Core Architecture & UX
- **Silent Haptics Only (No Audio):** Tactile vibration feedback only (`navigator.vibrate` + optional experimental iOS 18+ switch fallback in `src/game/haptics.ts`). Never add Web Audio or sound files.
- **Sunlit Boardwalk `unslop` Aesthetic:** Warm parchment/sandstone surfaces (`#EAE4D9` desk, `#F6F3EC` shell, `#DDD6C8` tarmac), terracotta primary accent (`#C85A32`), single stroke-`1.75` SVG icon set, zero emojis, tabular figures, and sentence-case copy.
- **Zero-Booster Solvability Invariant:** Every stage is constructed from simulated bottom-up drain chunks and verified winnable with its starting road slots (`4` or `5`) and 0 boosters via `verifyLevelSolvable`.

## 2026-12-17 — Looping Road & Top-Down 1:1 Vehicles
- **Drive-Off -> Looping Horizontal Road:** Vehicles drive off-screen along their exit arrows (`'N'` uses a `C¹`-smooth arc-length quarter-turn onto the top apron) before entering the left side of a two-lane horizontal asphalt road, sweep left-to-right collecting matching sand directly overhead (`popReachableGrainsNearX`), wrap around if partially full, and merge into the lower passing lane upon reaching `100%` (`✓`).
- **100% Top-Down, Wheel-Free, 1:1 Scale:** Both lot and road vehicles share `drawVehicleCentered` at exact `cellSize` dimensions (`14–38px`), with distinct `car`, `pickup` (ribbed open bed), and `bus` (twin roof hatches / articulated hopper) detailing.

## 2026-12-17 — High-Res `160×124` Full-Frame Sand & Pouring Visuals
- **Packed `160×124` Grids (`19,840` grains):** Edge-to-edge full-frame pixel-art paintings (`7` colors including Cream `#EFE4CA`) guarantee `0` initial slump at `0%`.
- **Hopper-Aligned Vertical Waterfalls & Textured Mounds:** Tightened drain radius to the open cargo bed mouth with balanced funnel weights and gentle shallow-slope relaxation (~`32°` dune repose), added gravity-tapering granular vertical waterfalls exiting a subtle bottom drain-lip notch, landing splash motes, and deterministic mineral-speckled convex sand mounds inside vehicle hoppers.

## 2026-12-17 — Brand Independence, Home Menu & GitHub Pages
- **Original Title (`Vague Sand Pic Vehicle Game`):** Renamed app, manifest (`short_name: Sand Pic Game`), repo (`vague-sand-pic-vehicle-game`), and storage key (`vspvg-save-v1`) to eliminate any trademark overlap with commercial mobile titles.
- **Home Menu, Scores, Settings & iOS Polish:** Added sunlit Home Menu with live mineral-sand stage preview, Pause/Resume & Exit flow, Scores & Settings modals, `180×180` PNG `apple-touch-icon`, `-webkit-user-select` / `-webkit-touch-callout` iOS guards, and GitHub Pages auto-deployment with relative `./` paths and network-first HTML service worker caching.

## 2026-12-17 — Scoring, Chapter 5 Master Lots, Animation Snap & Pixel Craft
- **Per-Level Scoring & Perfect Clears:** Clearing a stage with `0` added road slots earns `100` (**Perfect**); each `+1 Slot` expansion (up to 2 per run) deducts `25` points (`75` / `50`). `Undo` restores both road slot count and Perfect eligibility.
- **Chapter 5 Master Lots (`#37–#45`) & Upgraded Endless (`#46+`):** Added 9 intricate 7-color stages up to `13×10` (`42–50` vehicles, `7–9` Mystery `?`), including tight `4`-slot road challenges (`#37, #39, #41, #44, #45`) verified 0-booster solvable via `generateSolvableParkingLot(..., maxDockSlots)`, plus 5 rotating geometric/layered procedural painters for `#46+`.
- **Animation Snap & Pixel Polish:** Added `2×` integer-snapped sand basin scaling where viewport space allows, subtle color-edge pixel micro-bevel + `recentMoved` cascade glint, `4`–`5`-pass silky sand avalanche, sharper `EXIT_EASE_KNEE = 0.18` tap-launch micro-kick & vacated-bay flash, path-cleared unblock rim pulse, subtle pouring chassis micro-buzz, `100%` emerald ring flash, and passing-lane air-draft wisps.

## 2026-12-17 — Multi-Res Sand, Chapters 6–7 (`63` Stages), Size-Matched Loads & Sleeker Vehicles
- **Enlarged Basin & Native High-Res Chapters (`192×148` & `224×172`):** Preserved `#1–#45` at `160×124`, enlarged the on-screen sand basin across all viewports (only `2×` integer-snapping when within `16px` of full width), and added Chapter 6 `Grand Lots` (`#46–#54`, `192×148`, `13×10` to `15×11`, `52–64` vehicles) and Chapter 7 `Colossus Lots` (`#55–#63`, `224×172`, `15×11` to `16×12`, `64–74` vehicles) plus `224×172` Endless (`#64+`).
- **Sleeker Vehicles & Size-Matched Capacities:** Tightened cell sizing (`12–34px`, gutters `2–5px`, road bumper gap `0.42 × cell`) and replaced size-blind chunk splitting with slot-weighted draining (`Car 1.0×`, `Pickup 1.35×`, `Bus 1.85×`) plus length/kind validation so `Car < Pickup < Bus` sand loads hold strictly across all stages, paired with resolution- and kind-scaled pour throughput.
- **Additional Animation Polish:** Added staggered lot pop-in, blocked-bump brake lights & dust flecks, tap-launch headlamp flare, road pill shake (`road_full`) & pop (`+1 Slot`), live rippling hopper sand crest, double-ring completion flash, and sand basin win shimmer sweep.
- **Loose Beach-Sand Granular Physics (`SandGrid` + `GameEngine`):** Replaced rigid 1-row CA stepping with custom zero-allocation granular physics—per-grain vertical velocity (`vy` `0..4`), `dirBias` loose beach landing/tumble scatter, `~26–28°` shallow dune repose (`roll2` + surface `roll3` toe softening), floor-lip hourglass spout priority (`(h - 1 - y) * 5.4`), and drain-before-physics frame order so bottom cavities refill cleanly on the same frame without external physics libraries.
- **Ultra-Fine `320×248` Sand, Zero Diagonal Glint, Calm Road & Feedback System:**
  - Standardized all campaign (`#1–#45` via Scale2x/EPX, `#46–#63` native), Endless (`#64+`), and Photo Mode grids to `320×248` (`79,360` grains) with `initVisuals = false` solver fast-path and `renderDirty` canvas caching.
  - Removed `recentMoved` bright flashes and inter-color micro-bevels, and restricted sunlit crest highlights strictly to open sky (`3+` empty rows above) to eliminate diagonal slip-plane streaks.
  - Replaced size-blind/cross-wave drain merging with pure chunk-first `buildExactDrainChunks` + intra-wave `length === 3` slot pairing (`max(car) <= min(pickup) <= min(bus)`), uniform resolution-scaled pour throughput (`34 × resScale`), and calmed road speed (`0.25` widths/s, `0.82` exit).
  - Added an in-app Feedback modal (`src/ui/feedback.ts` + `deploy/feedback-apps-script.gs`) supporting zero-login Google Sheet webhook collection (`VITE_FEEDBACK_WEBHOOK_URL`), clipboard copy, and pre-filled GitHub Issue fallback.

## 2026-12-18 — Kinetic-Sand Cohesion & Tight Pour Dispersion (`Sandy Bus` Match)
- **Cohesive Kinetic-Sand Mass (`SandGrid`):** Replaced multi-row vertical velocity (`vy`) leaps, landing `dirBias` scatter, and flat 2/3-step horizontal rolling with deterministic 1-row vertical drops (4 substeps/frame at `320×248`), blocked-side diagonal checks (`!sideBlocked && !belowSideBlocked` eliminating corner-tunneling and holding ~45° repose), and same-color neighbor cling/cohesion so falling sand shears cleanly without mid-air tearing or horizontal color smearing.
- **Tighter Spout & Solid Pour Stream (`GameEngine` + `GameRenderer`):** Narrowed `hopperHalfNorm` (`0.036–0.064`), tightened `popReachableGrainsNearX` spout centering (`distance * 1.15`), compacted particle jitter/arcOffsets and `hopperSplashes` bounce velocities, and narrowed the vertical waterfall column (`topW <= 8.5px`, `laneFrac <= ±0.78`, `alpha 0.88`, sunlit center thread).

## 2026-12-18 — Resilient Save & Mid-Run Resume (`vspvg-save-v1` + `IndexedDB` + `SAND1-` Codes)
- **Active-Run Autosave & Instant Win Commit:** Added RLE-compressed active-run persistence (`vspvg-run-v1` via `encodeSandRle`/`decodeSandRle` + `GameEngine.exportRunState`/`restoreRunState`), saving on dispatches/boosters, every 4s during play, and on `visibilitychange`/`pagehide`/`beforeunload`, plus immediate win recording via `isBoardCleared()` as soon as all sand drains (`totalGrains() === 0`).
- **Dual Storage, Legacy Migration & Portable Save Codes:** Mirrored `vspvg-save-v1` and `vspvg-run-v1` across `localStorage` and `IndexedDB` (`vspvg-store-v1`) with `mergeSaveData` hydration, `sandy-bus-save-v1` migration, persistent storage request (`navigator.storage.persist()`), dismissible Home Menu warnings for blocked storage / in-app WebViews (`detectInAppBrowser`), and portable `SAND1-` Save Codes in Settings (`Save & transfer`).
