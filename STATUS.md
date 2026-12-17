# Sandy Bus — Project Status

**Last updated:** 2026-12-17  
**Repository:** `johnlange123-byte/sandy-bus`  
**Public PWA:** `https://johnlange123-byte.github.io/sandy-bus/`

## Current Inventory
- **Sand Engine:** `160×124` mineral-textured cellular automata (`7` colors including Cream `#EFE4CA`), sunlit dune-crest highlights, `36` grains/frame localized sweep vacuuming with curved mineral grain streams.
- **Vehicle & Road System:** Responsive `14–38px` `1:1` top-down wheel-free `car`, `pickup` (ribbed open bed), and `bus` (twin roof hatches / articulated hopper) silhouettes; length-aware jam-proof convoy spacing; scaled `%`/`✓` cargo badges; smooth `displayFilled` hopper tweening; C1-smooth shared arc-length `'N'` corner turns with tailpipe-aligned exhaust; subtle passing-lane merge yaw; Mystery `?` tarp-slide reveal + Undo restoration; staggered wave Shuffle animation.
- **Campaign (36 Handcrafted Stages across 4 × 3×3 Chapters):**
  - `Coastal` (`#1–#9`, `7×5` to `8×6`, `12–18` vehicles)
  - `Nature & Play` (`#10–#18`, `8×6` to `10×7`, `18–26` vehicles)
  - `Gallery` (`#19–#27`, `10×7` to `11×8`, `26–34` vehicles)
  - `Mega Lots` (`#28–#36`, `11×8` to `12×9`, `34–42` vehicles)
- **Endless & Custom:** Endless `12×9` procedural stages (`#37+`) and client-side k-means++ Photo Mode (`160×124`).

## Known Limitations & Environment Notes
- **iOS Vibration API:** Safari on iOS does not expose `navigator.vibrate`; Android Chrome supports full vibration haptics, while iOS relies on visual recoil/nudge feedback.

## Next Polish Ideas (Optional)
- Add custom color-blind pattern symbols or toggleable high-contrast badges on vehicles.
- Add optional level share code / seed export for custom Photo Mode stages.
