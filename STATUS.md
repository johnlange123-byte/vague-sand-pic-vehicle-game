# Vague Sand Pic Vehicle Game — Project Status

**Last updated:** 2026-12-18  
**Repository:** `johnlange123-byte/vague-sand-pic-vehicle-game`  
**Public PWA:** `https://johnlange123-byte.github.io/vague-sand-pic-vehicle-game/`  
**Current Checkpoint:** Sculpted granular mineral sand (`320×248` with `2×` moiré-free pre-scale), color-aware Mullins hourglass void diffusion, fixed `120Hz` coupled drain/physics sub-ticking (`60Hz`/`120Hz` parity), braided multi-grain curved pulling waterfalls with centered `sqrt`-spread hopper cones, and Photo Mode gradient grain dithering; `npm run typecheck` clean, `30/30` Vitest tests passing, `vite build` clean, and `390×844` mid-pull mobile screenshots verified.

## Current Inventory
- **Sand Engine & Pouring Visuals:** Ultra-fine `320×248` (`79,360`-grain) cohesive kinetic-sand cellular automata (Scale2x/EPX upscaled for `#1–#45`, native `320×248` for `#46–#63`, Endless `#64+`, and Photo Mode with transition-zone Bayer/grain dithering) with `initVisuals` solver fast-path, `renderDirty` `2×` (`640×496`) moiré-free canvas caching, fixed `120Hz` coupled drain/physics sub-ticks (`60Hz`/`120Hz` parity), color-aware Mullins void diffusion (eliminating vertical shear seams), steep-spire rounding, zero-mean quartz facet tumbling, parabolic hourglass draining (`popReachableGrainsNearX`), open-sky directional dune-slope shading + bezel/cast shadows (zero diagonal glint streaks), braided `156`-grain curved Venturi pulling waterfalls locked under matching sand, centered `sqrt`-spread granular hopper cones, compact landing splashes, and win shimmer sweep.
- **Vehicle & Road System:** Sleeker responsive `12–34px` `1:1` top-down wheel-free `car`, `pickup` (ribbed open bed), and `bus` silhouettes with strict non-overlapping `car <= pickup <= bus` capacity bands and uniform resolution-scaled pour rate (`34 × resScale`); calm `0.25` road cruising (`0.82` passing exit); staggered lot pop-in; tap-launch headlamp flare, micro-kick & vacated-bay flash; blocked-bump brake-light flash & dust flecks; path-cleared unblock pulse; length-aware tighter convoy spacing (`0.42 × cell`); scaled `%`/`✓` badges; double-ring `100%` emerald completion flash & passing-lane air-draft wisps; road pill shake/pop; Mystery `?` tarp-slide reveal; staggered wave Shuffle animation.
- **Navigation, Persistence, Scoring, Scores, Settings & Feedback:** Sunlit Home Menu with live `320×248` stage sand preview (`Paused · X%` / `Resume level X`), RLE mid-run autosave & `IndexedDB` mirror + `localStorage` fallback with `isBoardCleared()` instant win persistence, dismissible blocked-storage / in-app WebView notice (`detectInAppBrowser`), portable `SAND1-` Save & transfer codes in Settings, 7-chapter Levels modal (`Coastal #1–#9` through `Colossus Lots #55–#63` + Endless `#64+`), stage scoring (`100` Perfect / `-25` per extra slot), Scores modal, Settings modal, Photo Mode (`320×248`), and in-app Feedback modal (`Idea` / `Bug` / `Level issue` -> Google Sheet Apps Script webhook `VITE_FEEDBACK_WEBHOOK_URL`, clipboard copy, and GitHub Issue fallback).
- **Campaign (63 Handcrafted Stages across 7 × 3×3 Chapters):**
  - `Coastal` (`#1–#9`, `160×124`, `7×5` to `8×6`, `12–18` vehicles)
  - `Nature & Play` (`#10–#18`, `160×124`, `8×6` to `10×7`, `18–26` vehicles)
  - `Gallery` (`#19–#27`, `160×124`, `10×7` to `11×8`, `26–34` vehicles)
  - `Mega Lots` (`#28–#36`, `160×124`, `11×8` to `12×9`, `34–42` vehicles)
  - `Master Lots` (`#37–#45`, `160×124`, `12×9` to `13×10`, `42–50` vehicles, `7–9` Mystery `?`, including tight `4`-slot challenges)
  - `Grand Lots` (`#46–#54`, `192×148`, `13×10` to `15×11`, `52–64` vehicles, `9–12` Mystery `?`, including `4`-slot challenges)
  - `Colossus Lots` (`#55–#63`, `224×172`, `15×11` to `16×12`, `64–74` vehicles, `11–14` Mystery `?`, including `4`-slot challenges)
- **Endless & Custom:** Escalating `224×172` `14×11` / `15×11` / `16×12` procedural stages (`#64+`, `60–74` vehicles, `4`-slot rounds every 3rd stage) and client-side k-means++ Photo Mode (`160×124`).

## Known Limitations & Environment Notes
- **iOS Vibration API:** Safari on iOS does not expose `navigator.vibrate`; an optional experimental iOS 18+ Safari switch-input tap haptic toggle is available in Settings, alongside visual recoil/nudge feedback.

## Next Polish Ideas (Optional)
- Add custom color-blind pattern symbols or toggleable high-contrast badges on vehicles.
- Add optional level share code / seed export for custom Photo Mode stages.

## Where We Left Off
- **Current Working Tree:** Granular sand shader/lighting, `2×` moiré-free scaling, color-aware Mullins hourglass void diffusion, fixed `120Hz` coupled drain/physics sub-ticking, multi-grain braided curved pull waterfalls, centered hopper cones, and Photo Mode gradient dithering committed and pushed (`30/30` Vitest tests + `vite build` + `390×844` mid-pull screenshots verified).
