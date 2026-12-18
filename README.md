# Vague Sand Pic Vehicle Game

Paywall-free, ad-free, haptic-feedback-only mobile web falling-sand and traffic puzzle game built with Vite, TypeScript, and HTML5 Canvas.

**Play online (GitHub Pages PWA):** https://johnlange123-byte.github.io/vague-sand-pic-vehicle-game/

## Features
- **Fine `160×124` Mineral Sand Physics & Vertical Pouring:** Edge-to-edge layered sand paintings (`19,840` grains) with `2×` integer-snapped pixel micro-bevels, moving-grain cascade glint, horizontal strata, sunlit dune-crest highlights, organic dune avalanching, vertical granular waterfalls directly into each passing vehicle's open cargo bed, landing splash motes, and mineral-speckled mounding hopper sand.
- **1:1 Top-Down Traffic & Looping Road:** Tap unblocked `car`, `pickup`, or `bus` vehicles to drive them off-screen around smooth rounded exits onto a two-lane horizontal road with length-aware convoy spacing, live `%` fill gauges, seamless wrapping, and passing-lane `✓` merges.
- **Home Menu, Scores, Settings & 45+ Solvable Stages:** Sunlit Home Menu with live stage preview and Resume/Exit support, per-stage scoring (`100` Perfect with `0` extra slots; `-25` per extra slot), Settings (haptics, experimental iOS 18+ tap haptics, reduced motion, reset), 5 campaign chapters (`Coastal #1–#9`, `Nature & Play #10–#18`, `Gallery #19–#27`, `Mega Lots #28–#36`, `Master Lots #37–#45` up to `13×10` with tight `4`-slot challenges), escalating Endless stages (`#46+`), and Photo Mode—every stage verified winnable with 0 boosters.
- **Silent Tactile Haptics & iPhone PWA Support:** Zero audio anywhere; `navigator.vibrate` on Android + experimental iOS 18+ Safari switch tap feedback, `180×180` Apple Touch Icon, safe-area insets, and offline service worker caching.
- **Free Boosters:** Full deep `Undo`, `Lift`, `+1 Slot` (adds up to 2 extra road slots: `5 -> 6 -> 7`, or `4 -> 5 -> 6` on 4-slot stages; `-25` pts per extra slot), and `Shuffle`.

## Local Development

```bash
npm install
npm run dev        # Start Vite dev server with --host for LAN testing
npm run typecheck  # Strict TypeScript check
npm test           # Run Vitest unit & 50-stage solvability suite (45 campaign + 5 endless)
npm run build      # Typecheck + production bundle in dist/
```

## Optional Self-Hosting (Static PWA + Tailscale Serve)

Copy `deploy/deploy.example.json` to `.deploy.local.json` (gitignored), fill in your SSH host, user, and ports, and deploy with:

```powershell
.\deploy-beelink.ps1
```

## Continuity Docs
- [AGENTS.md](AGENTS.md) — Architecture, strict invariants, and verification loop
- [DECISIONS.md](DECISIONS.md) — Dated design & engineering decisions log
- [STATUS.md](STATUS.md) — Current build state and backlog
