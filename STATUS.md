# Vague Sand Pic Vehicle Game — Project Status

**Last updated:** 2026-12-17  
**Repository:** `johnlange123-byte/vague-sand-pic-vehicle-game`  
**Public PWA:** `https://johnlange123-byte.github.io/vague-sand-pic-vehicle-game/`  
**Current Checkpoint:** Feature commit `689cfe7` deployed and verified live on GitHub Pages (`npm run typecheck` clean, `21/21` Vitest tests passing across 45 campaign + 5 endless stages, mobile screenshots verified).

## Current Inventory
- **Sand Engine & Pouring Visuals:** `160×124` mineral-textured cellular automata (`7` colors including Cream `#EFE4CA`) with color-edge pixel micro-bevels, `4`-pass silky cascade + `recentMoved` glint, `2×` integer-snapped scaling on standard phones, gentle shallow-slope dune relaxation, hopper-aligned vertical granular waterfalls, landing splash motes, and mineral-speckled convex mounding hopper sand.
- **Vehicle & Road System:** Responsive `14–38px` `1:1` top-down wheel-free `car`, `pickup` (ribbed open bed), and `bus` silhouettes; snappy `EXIT_EASE_KNEE = 0.18` tap-launch micro-kick & vacated-bay flash; path-cleared unblock pulse; length-aware jam-proof convoy spacing; scaled `%`/`✓` badges; pouring chassis micro-buzz; `100%` emerald completion ring & passing-lane air-draft wisps; Mystery `?` tarp-slide reveal; staggered wave Shuffle animation.
- **Navigation, Scoring, Scores & Settings:** Sunlit Home Menu with live stage sand preview, Start/Resume/Exit flow, 5-chapter Levels modal (star badges for Perfect clears, `4s` tags for 4-slot challenges), stage scoring (`100` Perfect with `0` extra slots; `-25` per extra slot up to 2 slots), Scores modal (`Perfect clears`, `Total score`, `Fastest clear`, per-stage records), Settings modal, and Photo Mode (`160×124`).
- **Campaign (45 Handcrafted Stages across 5 × 3×3 Chapters):**
  - `Coastal` (`#1–#9`, `7×5` to `8×6`, `12–18` vehicles)
  - `Nature & Play` (`#10–#18`, `8×6` to `10×7`, `18–26` vehicles)
  - `Gallery` (`#19–#27`, `10×7` to `11×8`, `26–34` vehicles)
  - `Mega Lots` (`#28–#36`, `11×8` to `12×9`, `34–42` vehicles)
  - `Master Lots` (`#37–#45`, `12×9` to `13×10`, `42–50` vehicles, `7–9` Mystery `?`, including tight `4`-slot challenges)
- **Endless & Custom:** Escalating `12×9` / `13×9` / `13×10` procedural stages (`#46+` with `4`-slot rounds every 3rd stage) and client-side k-means++ Photo Mode (`160×124`).

## Known Limitations & Environment Notes
- **iOS Vibration API:** Safari on iOS does not expose `navigator.vibrate`; an optional experimental iOS 18+ Safari switch-input tap haptic toggle is available in Settings, alongside visual recoil/nudge feedback.

## Next Polish Ideas (Optional)
- Add custom color-blind pattern symbols or toggleable high-contrast badges on vehicles.
- Add optional level share code / seed export for custom Photo Mode stages.

## Where We Left Off
- **Live Baseline (`689cfe7`):** Per-level scoring (`100` Perfect / `-25` per extra slot up to 2 slots), Chapter 5 `Master Lots` (`#37–#45`) with `13×10` grids and `4`-slot challenges, upgraded rotating procedural Endless (`#46+`), snappier launch/road animation snap (`EXIT_EASE_KNEE = 0.18`), and `2×` integer-snapped beveled pixel sand with cascade glint.
- **Git State:** `main` is synced with `origin/main` and clean.
