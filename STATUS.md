# Vague Sand Pic Vehicle Game — Project Status

**Last updated:** 2026-12-17  
**Repository:** `johnlange123-byte/vague-sand-pic-vehicle-game`  
**Public PWA:** `https://johnlange123-byte.github.io/vague-sand-pic-vehicle-game/`  
**Current Checkpoint:** Multi-res `Grand Lots` & `Colossus Lots` upgrade (`63` campaign stages + `224×172` Endless `#64+`, size-matched capacities `car < pickup < bus`, enlarged sand basin, sleeker `12–34px` vehicles, and richer launch/pour/completion animations; `npm run typecheck` clean, `25/25` Vitest tests passing, `vite build` clean, and `390×844` mobile screenshots verified).

## Current Inventory
- **Sand Engine & Pouring Visuals:** Multi-resolution mineral-textured cellular automata (`160×124` Ch 1–5, `192×148` Ch 6, `224×172` Ch 7 & Endless; `7` colors including Cream `#EFE4CA`) with proportional `getDrainZoneRows()`, color-edge pixel micro-bevels, `4–5`-pass silky cascade + `recentMoved` glint, enlarged sand basin layout, gentle shallow-slope dune relaxation, hopper-aligned vertical granular waterfalls with chute rim highlight, landing splash motes, live rippling mineral-speckled convex mounding hopper sand, and win shimmer sweep.
- **Vehicle & Road System:** Sleeker responsive `12–34px` `1:1` top-down wheel-free `car`, `pickup` (ribbed open bed), and `bus` silhouettes with strict size-matched sand capacities (`Car 1.0×`, `Pickup 1.35×`, `Bus 1.85×`) and resolution/kind-scaled pour rates; staggered lot pop-in; snappy `EXIT_EASE_KNEE = 0.18` tap-launch headlamp flare, micro-kick & vacated-bay flash; blocked-bump brake-light flash & dust flecks; path-cleared unblock pulse; length-aware tighter convoy spacing (`0.42 × cell`); scaled `%`/`✓` badges; pouring chassis micro-buzz; double-ring `100%` emerald completion flash & passing-lane air-draft wisps; road pill shake/pop; Mystery `?` tarp-slide reveal; staggered wave Shuffle animation.
- **Navigation, Scoring, Scores & Settings:** Sunlit Home Menu with live stage sand preview, Start/Resume/Exit flow, 7-chapter Levels modal (star badges for Perfect clears, `4s` tags for 4-slot challenges), stage scoring (`100` Perfect with `0` extra slots; `-25` per extra slot up to 2 slots), Scores modal (`Perfect clears`, `Total score`, `Fastest clear`, per-stage records), Settings modal, and Photo Mode (`160×124`).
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
- **Current Working Tree:** Expanded campaign to `63` stages (`Grand Lots` `#46–#54` at `192×148`, `Colossus Lots` `#55–#63` at `224×172`, `224×172` Endless `#64+`), enforced size-matched vehicle sand capacities (`Car < Pickup < Bus`), enlarged sand basin, tightened vehicles to `12–34px`, and added launch/brake/pill/hopper/win animations.
- **Next Verification:** All code checks and `390×844` mobile screenshots (`Grand Lots`/`Colossus Lots` Levels modal, Stage `#63` `Colossus Mandala`, active road pouring) verified cleanly; ready to commit & push when desired.
