# Vague Sand Pic Vehicle Game — Project Status

**Last updated:** 2026-12-17  
**Repository:** `johnlange123-byte/vague-sand-pic-vehicle-game`  
**Public PWA:** `https://johnlange123-byte.github.io/vague-sand-pic-vehicle-game/`

## Current Inventory
- **Sand Engine & Pouring Visuals:** `160×124` mineral-textured cellular automata (`7` colors including Cream `#EFE4CA`), sunlit dune-crest highlights, gentle shallow-slope dune relaxation, hopper-aligned vertical granular waterfalls, landing splash motes, and mineral-speckled convex mounding hopper sand.
- **Vehicle & Road System:** Responsive `14–38px` `1:1` top-down wheel-free `car`, `pickup` (ribbed open bed), and `bus` (twin roof hatches / cross-ribbed hopper) silhouettes; length-aware jam-proof convoy spacing; scaled `%`/`✓` badges; smooth `displayFilled` hopper tweening; `C¹`-smooth shared arc-length `'N'` corner turns with tailpipe-aligned exhaust; passing-lane merge yaw; Mystery `?` tarp-slide reveal + Undo restoration; staggered wave Shuffle animation.
- **Navigation, Scores & Settings:** Sunlit Home Menu with live stage sand preview, Start/Resume/Exit flow, 4-chapter Levels modal, Scores modal (cleared count, best dispatches, fastest clear, endless record), Settings modal (vibration haptics, experimental iOS 18+ switch tap haptics, reduced motion, two-step save reset), and Photo Mode (`160×124`).
- **Campaign (36 Handcrafted Stages across 4 × 3×3 Chapters):**
  - `Coastal` (`#1–#9`, `7×5` to `8×6`, `12–18` vehicles)
  - `Nature & Play` (`#10–#18`, `8×6` to `10×7`, `18–26` vehicles)
  - `Gallery` (`#19–#27`, `10×7` to `11×8`, `26–34` vehicles)
  - `Mega Lots` (`#28–#36`, `11×8` to `12×9`, `34–42` vehicles)
- **Endless & Custom:** Endless `12×9` procedural stages (`#37+`) and client-side k-means++ Photo Mode (`160×124`).

## Known Limitations & Environment Notes
- **iOS Vibration API:** Safari on iOS does not expose `navigator.vibrate`; an optional experimental iOS 18+ Safari switch-input tap haptic toggle is available in Settings, alongside visual recoil/nudge feedback.

## Next Polish Ideas (Optional)
- Add custom color-blind pattern symbols or toggleable high-contrast badges on vehicles.
- Add optional level share code / seed export for custom Photo Mode stages.
