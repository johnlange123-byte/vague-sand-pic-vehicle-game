# Vague Sand Pic Vehicle Game

Paywall-free, ad-free, haptic-feedback-only mobile web falling-sand and traffic puzzle game built with Vite, TypeScript, and HTML5 Canvas.

**Play online (GitHub Pages PWA):** https://johnlange123-byte.github.io/vague-sand-pic-vehicle-game/

## Features
- **Ultra-Fine `320×248` Loose Beach-Sand Physics & Vertical Pouring:** Edge-to-edge layered sand paintings (`79,360` grains; Scale2x/EPX smoothed for `#1–#45` and native `320×248` for `#46+` & Photo Mode) with warm sunlit mineral shading, open-sky crest highlights (zero diagonal cascade flash artifacts), `vy` gravity acceleration, `dirBias` loose beach tumble scatter, `~26–28°` dry-sand dune repose, floor-lip hourglass draining, vertical granular waterfalls directly into each passing vehicle's open cargo bed, landing splash motes, and mineral-speckled mounding hopper sand.
- **1:1 Top-Down Traffic & Calm Looping Road:** Tap unblocked `car`, `pickup`, or `bus` vehicles with strict size-matched sand capacities (`car <= pickup <= bus`) to drive them off-screen around smooth rounded exits onto a two-lane horizontal road at a calm cruising speed (`0.25` widths/s), with length-aware convoy spacing, live `%` fill gauges, seamless wrapping, and passing-lane `✓` merges.
- **Home Menu, Scores, Settings, Feedback & 63+ Solvable Stages:** Sunlit Home Menu with live stage preview and Resume/Exit support, in-app **Feedback** modal (Idea / Bug / Level issue with auto-attached stage & viewport details), per-stage scoring (`100` Perfect with `0` extra slots; `-25` per extra slot), Settings, 7 campaign chapters (`Coastal #1–#9`, `Nature & Play #10–#18`, `Gallery #19–#27`, `Mega Lots #28–#36`, `Master Lots #37–#45`, `Grand Lots #46–#54`, `Colossus Lots #55–#63` up to `16×12` / `74` vehicles), escalating Endless stages (`#64+`), and Photo Mode—every stage verified winnable with 0 boosters.
- **Silent Tactile Haptics & iPhone PWA Support:** Zero audio anywhere; `navigator.vibrate` on Android + experimental iOS 18+ Safari switch tap feedback, `180×180` Apple Touch Icon, safe-area insets, and offline service worker caching.
- **Free Boosters:** Full deep `Undo`, `Lift`, `+1 Slot` (adds up to 2 extra road slots: `5 -> 6 -> 7`, or `4 -> 5 -> 6` on 4-slot stages; `-25` pts per extra slot), and `Shuffle`.

## Local Development

```bash
npm install
npm run dev        # Start Vite dev server with --host for LAN testing
npm run typecheck  # Strict TypeScript check
npm test           # Run Vitest unit & 68-stage solvability suite (63 campaign + 5 endless)
npm run build      # Typecheck + production bundle in dist/
```

## Player Feedback Collection (Google Sheet Webhook)

The in-app **Feedback** modal works out of the box with **Copy report** and pre-filled **GitHub issue** links. To collect player feedback directly into a Google Sheet without requiring logins:

1. Create a Google Sheet, open **Extensions -> Apps Script**, and paste [deploy/feedback-apps-script.gs](deploy/feedback-apps-script.gs).
2. Click **Deploy -> New deployment -> Web app** (`Execute as: Me`, `Who has access: Anyone`) and copy the `/exec` URL.
3. Pass it as `VITE_FEEDBACK_WEBHOOK_URL` during build (e.g. a GitHub Actions repository variable/secret or `.env.local` for local builds).

## Optional Self-Hosting (Static PWA + Tailscale Serve)

Copy `deploy/deploy.example.json` to `.deploy.local.json` (gitignored), fill in your SSH host, user, and ports, and deploy with:

```powershell
.\deploy-beelink.ps1
```

## Continuity Docs
- [AGENTS.md](AGENTS.md) — Architecture, strict invariants, and verification loop
- [DECISIONS.md](DECISIONS.md) — Dated design & engineering decisions log
- [STATUS.md](STATUS.md) — Current build state and backlog
