# Sandy Bus

Paywall-free, ad-free, haptic-feedback-only mobile web puzzle game built with Vite, TypeScript, and HTML5 Canvas.

**Play online (GitHub Pages PWA):** https://johnlange123-byte.github.io/sandy-bus/

## Features
- **Fine `160×124` Mineral Sand Physics:** Edge-to-edge layered sand paintings (`19,840` grains) with horizontal strata, sunlit dune-crest highlights, and realistic diagonal avalanching as lower layers drain.
- **1:1 Top-Down Traffic & Looping Road:** Tap unblocked `car`, `pickup`, or `bus` vehicles to drive them off-screen around smooth rounded exits onto a two-lane horizontal road. Vehicles collect matching sand directly beneath them, display live `%` fill gauges, wrap seamlessly if partially full, and merge into the passing lane with a `✓` when complete.
- **36 Handcrafted Stages + Endless + Photo Mode:** 4 balanced chapters (`Coastal #1–#9`, `Nature & Play #10–#18`, `Gallery #19–#27`, and `Mega Lots #28–#36` up to `12×9` grids with `42` vehicles), Mystery `?` vehicles, deterministic Endless `12×9` stages (`#37+`), and a client-side Photo Mode converter—every stage verified winnable in 5 road slots with 0 boosters.
- **Silent Tactile Haptics:** Zero audio anywhere; uses `navigator.vibrate` with a persistent header toggle.
- **Free Boosters:** Full deep `Undo`, `Lift`, `+1 Slot` (expands `5 -> 6` road slots), and `Shuffle`.

## Local Development

```bash
npm install
npm run dev        # Start Vite dev server with --host for LAN testing
npm run typecheck  # Strict TypeScript check
npm test           # Run Vitest unit & 41-level solvability suite
npm run build      # Typecheck + production bundle in dist/
```

## Optional Self-Hosting (Static PWA + Tailscale Serve)

Copy `deploy/deploy.example.json` to `.deploy.local.json` (gitignored), fill in your SSH host, user, and ports, and deploy with:

```powershell
.\deploy-beelink.ps1
```

To remove the service on your server:

```bash
ssh <your-host> "sudo tailscale serve --https=8443 off; sudo systemctl disable --now sandy-bus.service; sudo rm -f /etc/systemd/system/sandy-bus.service; sudo systemctl daemon-reload; rm -rf ~/sandy-bus"
```

## Continuity Docs
- [AGENTS.md](AGENTS.md) — Architecture, strict invariants, and deploy workflow
- [DECISIONS.md](DECISIONS.md) — Dated design & engineering decisions log
- [STATUS.md](STATUS.md) — Current build state and backlog
