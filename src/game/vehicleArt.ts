import { getColorDef, getColorMarkShape } from './palette';
import { computeParkedVehicleOverlayBounds, roundRectPath } from './stageLayout';
import type { Bus } from './types';
import {
  drawColorMark,
  drawDirectionArrow,
  drawHopperWell,
  drawMysteryTarp,
  drawTintedGlass,
} from './vehicleHopperArt';

/**
 * Draws a 100% top-down, wheel-free, 1:1 vehicle centered at (cx, cy) in canonical North-facing
 * dimensions (w = short side, h = length), rotated by `angle`.
 * Distinct silhouettes & roof/bed treatments distinguish `car`, `pickup`, and `bus`.
 */
export function drawVehicleCentered(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angle: number,
  bus: Bus,
  unblocked: boolean,
  liftHighlight: number,
  scale = 1,
  drawShadow = true,
  fillRatio?: number,
  vacuumPulse = 0,
  tarpAlpha = 0,
  unblockRimAlpha = 0,
  brakeFlash = 0,
  headlampBoost = 0,
  nowMs = 0,
  colorblindMarks = false
): void {
  const isCar = bus.kind === 'car';
  const isPickup = bus.kind === 'pickup';
  const isBus = bus.kind === 'bus';
  const def = getColorDef(bus.color);

  const inset = isCar ? Math.max(1.2, Math.round(w * 0.08)) : isPickup ? 0.5 : 0;
  const vw = Math.max(10, w - inset * 2);
  const vh = Math.max(18, h - inset * 2);
  const x = -vw * 0.5;
  const y = -vh * 0.5;
  const radius = isCar
    ? Math.min(vw * 0.42, 8.5)
    : isPickup
      ? Math.min(vw * 0.28, 6)
      : Math.min(vw * 0.24, 5.5);

  const fullyHidden = Boolean(bus.hidden) && tarpAlpha >= 0.99;
  const onRoad = fillRatio !== undefined;
  const isCream = bus.color === 7;
  const lampFill = isCream ? '#F2EBDA' : '#FBF7EC';
  const overlayBounds = computeParkedVehicleOverlayBounds({
    kind: bus.kind,
    vw,
    vh,
    colorblindMarks,
  });

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  // Two-layer top-down ground contact shadow (strictly wheel-free)
  if (drawShadow) {
    roundRectPath(ctx, x - 0.6, y + 2.6, vw + 1.2, vh + 0.6, radius + 0.5);
    ctx.fillStyle = 'rgba(31, 28, 24, 0.09)';
    ctx.fill();
    roundRectPath(ctx, x, y + 1.7, vw, vh, radius);
    ctx.fillStyle = 'rgba(31, 28, 24, 0.18)';
    ctx.fill();
  }

  if (!fullyHidden) {
    // Compact A-pillar side mirrors tucked neatly inside gutter on roomy/medium cells
    if (vw >= 13) {
      const mw = Math.max(1.3, Math.min(2.3, vw * 0.09));
      const mh = Math.max(2.0, Math.min(3.2, vh * 0.055));
      const my = isBus ? y + 6.0 : y + vh * 0.22;
      ctx.fillStyle = def.darkHex;
      roundRectPath(ctx, x - mw * 0.58, my, mw, mh, 0.8);
      ctx.fill();
      roundRectPath(ctx, x + vw - mw * 0.42, my, mw, mh, 0.8);
      ctx.fill();
      ctx.fillStyle = 'rgba(252, 251, 248, 0.28)';
      ctx.fillRect(x - mw * 0.35, my + 0.4, mw * 0.65, 0.7);
      ctx.fillRect(x + vw - mw * 0.30, my + 0.4, mw * 0.65, 0.7);
    }

    // Main body shell
    roundRectPath(ctx, x, y, vw, vh, radius);
    ctx.fillStyle = def.hex;
    ctx.fill();
    // Subtle 1px sunlit NW bevel rim inside die-cast body shell (wheel-free)
    ctx.strokeStyle = isCream
      ? 'rgba(255, 253, 246, 0.58)'
      : 'rgba(252, 251, 248, 0.26)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 1.2, y + vh - radius);
    ctx.lineTo(x + 1.2, y + radius);
    ctx.quadraticCurveTo(x + 1.2, y + 1.2, x + radius, y + 1.2);
    ctx.lineTo(x + vw - radius, y + 1.2);
    ctx.stroke();
    roundRectPath(ctx, x, y, vw, vh, radius);
    ctx.strokeStyle = liftHighlight > 0 ? '#1F1C18' : def.darkHex;
    ctx.lineWidth = liftHighlight > 0 ? 1.8 : 1.3;
    ctx.stroke();

    // Recessed dark front grille + warm-white headlamps (+ launch flare)
    const lampW = Math.max(2.0, vw * 0.17);
    const lampH = Math.max(1.5, Math.min(2.5, vh * 0.042));
    const lampInset = Math.max(2.0, vw * 0.12);
    const grilleW = Math.max(3, vw - (lampInset + lampW) * 2 - 2.4);
    if (grilleW >= 3) {
      ctx.fillStyle = 'rgba(31, 28, 24, 0.36)';
      roundRectPath(ctx, -grilleW * 0.5, y + 0.9, grilleW, Math.max(1.3, lampH * 0.78), 0.7);
      ctx.fill();
    }
    ctx.fillStyle = headlampBoost > 0.05 ? '#FFF9E8' : lampFill;
    roundRectPath(ctx, x + lampInset, y + 1.0, lampW, lampH, 0.9);
    ctx.fill();
    roundRectPath(ctx, x + vw - lampInset - lampW, y + 1.0, lampW, lampH, 0.9);
    ctx.fill();
    if (headlampBoost > 0.05) {
      ctx.fillStyle = `rgba(255, 248, 224, ${(headlampBoost * 0.36).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(x + lampInset, y);
      ctx.lineTo(x + lampInset + lampW, y);
      ctx.lineTo(x + lampInset + lampW + 1.5, y - 6);
      ctx.lineTo(x + lampInset - 1.5, y - 6);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x + vw - lampInset - lampW, y);
      ctx.lineTo(x + vw - lampInset, y);
      ctx.lineTo(x + vw - lampInset + 1.5, y - 6);
      ctx.lineTo(x + vw - lampInset - lampW - 1.5, y - 6);
      ctx.closePath();
      ctx.fill();
    }

    // Rear bumper trim + resting crimson taillights (brighten sharply on brakeFlash)
    const tailH = Math.max(1.4, Math.min(2.3, vh * 0.038));
    const tailW = Math.max(2.0, vw * 0.16);
    const bumperW = Math.max(4, vw - lampInset * 2);
    ctx.fillStyle = 'rgba(31, 28, 24, 0.24)';
    roundRectPath(ctx, -bumperW * 0.5, y + vh - 2.0, bumperW, 1.4, 0.7);
    ctx.fill();
    ctx.fillStyle =
      brakeFlash > 0.05
        ? `rgba(255, 68, 58, ${Math.min(1, 0.75 + brakeFlash * 0.25).toFixed(3)})`
        : 'rgba(182, 42, 36, 0.68)';
    roundRectPath(ctx, x + lampInset, y + vh - tailH - 0.9, tailW, tailH, 0.8);
    ctx.fill();
    roundRectPath(ctx, x + vw - lampInset - tailW, y + vh - tailH - 0.9, tailW, tailH, 0.8);
    ctx.fill();

    if (isCar) {
      const wsPad = Math.max(2.3, Math.round(vw * 0.16));
      const wsTop = y + Math.max(4, vh * 0.17);
      const wsH = Math.max(4.0, vh * 0.135);

      // Twin subtle sculpted hood-crease lines
      if (vw >= 15) {
        ctx.strokeStyle = 'rgba(252, 251, 248, 0.24)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(x + vw * 0.30, y + 3.4);
        ctx.lineTo(x + vw * 0.34, wsTop - 0.8);
        ctx.moveTo(x + vw * 0.70, y + 3.4);
        ctx.lineTo(x + vw * 0.66, wsTop - 0.8);
        ctx.stroke();
      }

      // Front dark tinted windshield with sky glint
      drawTintedGlass(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 2.2, isCream);

      if (onRoad) {
        const bedPad = Math.max(2.5, Math.round(vw * 0.16));
        const bedTop = wsTop + wsH + 2.4;
        const bedBot = y + vh - Math.max(4, vh * 0.12);
        drawHopperWell(
          ctx,
          x + bedPad,
          bedTop,
          vw - bedPad * 2,
          Math.max(8, bedBot - bedTop),
          def,
          isCream,
          fillRatio,
          vacuumPulse,
          false,
          false,
          bus.id,
          nowMs
        );
      } else {
        // Cabin roof deck + side window trim + rear back-glass
        const roofTop = wsTop + wsH + 2;
        const rearGlassH = Math.max(3, vh * 0.10);
        const rearGlassTop = y + vh - Math.max(4.5, vh * 0.15) - rearGlassH;
        const rawRoofH = rearGlassTop - roofTop - 1.5;
        const showRearGlass = onRoad ? rawRoofH >= 5 : overlayBounds.showRearGlass;
        const roofH = showRearGlass
          ? rawRoofH
          : Math.max(4, y + vh - 3.8 - roofTop);

        if (vw >= 16) {
          ctx.fillStyle = 'rgba(40, 50, 60, 0.56)';
          ctx.fillRect(x + 1.8, roofTop + 1.2, 1.4, Math.max(3, roofH - 2.4));
          ctx.fillRect(x + vw - 3.2, roofTop + 1.2, 1.4, Math.max(3, roofH - 2.4));
        }

        roundRectPath(ctx, x + wsPad, roofTop, vw - wsPad * 2, roofH, 3);
        ctx.fillStyle = def.lightHex;
        ctx.globalAlpha = unblocked ? 0.44 : 0.25;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(252, 251, 248, 0.28)';
        ctx.lineWidth = 0.7;
        ctx.stroke();

        if (showRearGlass) {
          drawTintedGlass(
            ctx,
            x + wsPad + 0.8,
            rearGlassTop,
            vw - (wsPad + 0.8) * 2,
            rearGlassH,
            1.8,
            isCream
          );
        }
      }
    } else if (isPickup) {
      const wsPad = Math.max(2.3, Math.round(vw * 0.15));
      const wsTop = y + Math.max(3.5, vh * 0.14);
      const wsH = Math.max(4.0, vh * 0.125);
      const cabBot = y + vh * 0.42;

      // Squared truck hood power-dome highlight
      if (vw >= 15) {
        ctx.fillStyle = 'rgba(252, 251, 248, 0.18)';
        roundRectPath(ctx, -vw * 0.22, y + 3.0, vw * 0.44, Math.max(2.5, wsTop - y - 4.0), 1.4);
        ctx.fill();
      }

      // Forward cab roof panel
      roundRectPath(
        ctx,
        x + wsPad * 0.85,
        wsTop + wsH + 0.8,
        vw - wsPad * 1.7,
        Math.max(4, cabBot - (wsTop + wsH + 0.8)),
        2
      );
      ctx.fillStyle = def.lightHex;
      ctx.globalAlpha = unblocked || onRoad ? 0.40 : 0.24;
      ctx.fill();
      ctx.globalAlpha = 1;

      // Tinted cab windshield
      drawTintedGlass(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 1.8, isCream);

      // Metallic cab rollbar / headache rack separating cab from bed
      ctx.fillStyle = 'rgba(42, 37, 31, 0.78)';
      roundRectPath(ctx, x + wsPad * 0.8, cabBot - 1.9, vw - wsPad * 1.6, 2.2, 0.9);
      ctx.fill();
      if (vw >= 16) {
        ctx.fillStyle = 'rgba(252, 251, 248, 0.32)';
        ctx.fillRect(x + wsPad * 0.8 + 1.2, cabBot - 1.6, vw - wsPad * 1.6 - 2.4, 0.65);
      }

      // Raised bed side rails + tie-down ticks flanking open ribbed cargo bed
      const bedPad = Math.max(2.6, Math.round(vw * 0.15));
      const bedTop = y + vh * 0.46;
      const bedBot = y + vh - 3.6;
      if (vw >= 16) {
        ctx.fillStyle = 'rgba(252, 251, 248, 0.22)';
        ctx.fillRect(x + bedPad - 1.4, bedTop + 0.6, 1.2, Math.max(6, bedBot - bedTop - 1.2));
        ctx.fillRect(x + vw - bedPad + 0.2, bedTop + 0.6, 1.2, Math.max(6, bedBot - bedTop - 1.2));
        ctx.fillStyle = 'rgba(31, 28, 24, 0.36)';
        for (const frac of [0.28, 0.72]) {
          const ty = bedTop + (bedBot - bedTop) * frac;
          ctx.fillRect(x + bedPad - 1.4, ty - 0.6, 1.2, 1.2);
          ctx.fillRect(x + vw - bedPad + 0.2, ty - 0.6, 1.2, 1.2);
        }
      }

      drawHopperWell(
        ctx,
        x + bedPad,
        bedTop,
        vw - bedPad * 2,
        Math.max(8, bedBot - bedTop),
        def,
        isCream,
        onRoad ? fillRatio : 0,
        onRoad ? vacuumPulse : 0,
        true,
        false,
        bus.id,
        nowMs
      );

      // Crisp tailgate seam at rear
      ctx.strokeStyle = 'rgba(31, 28, 24, 0.35)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x + bedPad + 0.5, bedBot + 0.8);
      ctx.lineTo(x + vw - bedPad - 0.5, bedBot + 0.8);
      ctx.stroke();
    } else if (isBus) {
      const wsPad = Math.max(2.3, Math.round(vw * 0.13));
      const wsTop = y + 3.2;
      const wsH = Math.max(4.6, vh * 0.088);

      // Destination brow strip above panoramic coach windshield
      ctx.fillStyle = 'rgba(31, 28, 24, 0.45)';
      roundRectPath(ctx, x + wsPad + 1.2, y + 1.6, vw - (wsPad + 1.2) * 2, 1.4, 0.6);
      ctx.fill();

      // Panoramic tinted front coach windshield
      drawTintedGlass(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 2.0, isCream);

      // Twin fine wiper ticks on wider buses
      if (vw >= 16) {
        ctx.strokeStyle = 'rgba(252, 251, 248, 0.38)';
        ctx.lineWidth = 0.65;
        ctx.beginPath();
        ctx.moveTo(x + vw * 0.28, wsTop + wsH - 0.6);
        ctx.lineTo(x + vw * 0.42, wsTop + wsH * 0.42);
        ctx.moveTo(x + vw * 0.54, wsTop + wsH - 0.6);
        ctx.lineTo(x + vw * 0.68, wsTop + wsH * 0.42);
        ctx.stroke();
      }

      // Continuous dark side-window trim strips down both flanks
      if (vw >= 16) {
        const stripTop = wsTop + wsH + 2.5;
        const stripH = Math.max(8, vh - (stripTop - y) - 7.5);
        ctx.fillStyle = 'rgba(40, 50, 60, 0.54)';
        ctx.fillRect(x + 1.1, stripTop, 1.4, stripH);
        ctx.fillRect(x + vw - 2.5, stripTop, 1.4, stripH);
      }

      // Rear coach glass strip + fine engine vent louvers
      drawTintedGlass(
        ctx,
        x + wsPad + 0.6,
        y + vh - 6.0,
        vw - (wsPad + 0.6) * 2,
        2.8,
        1.2,
        isCream
      );
      if (vw >= 16) {
        ctx.fillStyle = 'rgba(31, 28, 24, 0.42)';
        const vx0 = -vw * 0.22;
        const vwLen = vw * 0.44;
        for (const dy of [2.5, 1.7, 0.9]) {
          ctx.fillRect(vx0, y + vh - dy - 0.4, vwLen, 0.55);
        }
      }

      if (onRoad) {
        const bedPad = Math.max(2.7, Math.round(vw * 0.14));
        const bedTop = wsTop + wsH + 3.2;
        const bedBot = y + vh - 8.2;
        drawHopperWell(
          ctx,
          x + bedPad,
          bedTop,
          vw - bedPad * 2,
          Math.max(12, bedBot - bedTop),
          def,
          isCream,
          fillRatio,
          vacuumPulse,
          false,
          true,
          bus.id,
          nowMs
        );
      } else {
        // Beveled coach roof deck with twin louvered AC condenser / hopper pods
        roundRectPath(
          ctx,
          x + 2.7,
          wsTop + wsH + 2,
          vw - 5.4,
          vh - (wsTop - y + wsH + 9),
          3
        );
        ctx.fillStyle = def.lightHex;
        ctx.globalAlpha = unblocked ? 0.36 : 0.22;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(252, 251, 248, 0.26)';
        ctx.lineWidth = 0.7;
        ctx.stroke();

        const hatchW = Math.max(6, vw * 0.54);
        const hx = -hatchW * 0.5;
        for (const pod of overlayBounds.acPods) {
          const hy = pod.top;
          const hatchH = pod.height;
          ctx.fillStyle = isCream ? 'rgba(31, 28, 24, 0.12)' : 'rgba(252, 251, 248, 0.22)';
          ctx.strokeStyle = isCream ? 'rgba(31, 28, 24, 0.22)' : 'rgba(31, 28, 24, 0.18)';
          ctx.lineWidth = 0.85;
          roundRectPath(ctx, hx, hy, hatchW, hatchH, 2);
          ctx.fill();
          ctx.stroke();
          if (vw >= 16) {
            ctx.strokeStyle = isCream ? 'rgba(31, 28, 24, 0.26)' : 'rgba(31, 28, 24, 0.22)';
            ctx.lineWidth = 0.65;
            for (const lf of [0.28, 0.5, 0.72]) {
              const ly = hy + hatchH * lf;
              ctx.beginPath();
              ctx.moveTo(hx + 1.8, ly);
              ctx.lineTo(hx + hatchW - 1.8, ly);
              ctx.stroke();
            }
          }
        }
      }
    }

    // Direction arrow on parked vehicles (centered cleanly in open roof/bed without overlapping windshields or marks)
    if (!onRoad && tarpAlpha < 0.85) {
      const { arrowScale, arrowY, markR, markY } = overlayBounds;
      const arrowAlpha = (unblocked ? 1 : 0.72) * (1 - tarpAlpha * 0.7);
      const arrowColor = isPickup ? '#FCFBF8' : def.inkHex;
      if (isPickup) {
        drawDirectionArrow(
          ctx,
          0,
          arrowY + 0.6,
          arrowScale * 0.90,
          'rgba(31, 28, 24, 0.38)',
          arrowAlpha
        );
      }
      drawDirectionArrow(
        ctx,
        0,
        arrowY,
        isPickup ? arrowScale * 0.90 : arrowScale,
        arrowColor,
        arrowAlpha
      );

      if (colorblindMarks) {
        const isLightBody = bus.color === 3 || isCream;
        drawColorMark(
          ctx,
          0,
          markY,
          markR,
          getColorMarkShape(bus.color),
          isLightBody ? '#1F1C18' : '#FFFFFF',
          isLightBody ? 'rgba(255, 255, 255, 0.88)' : 'rgba(31, 28, 24, 0.76)'
        );
      }
    }
  }

  // Mystery ? tarpaulin cover (fades & slides off smoothly on reveal)
  if (!onRoad && tarpAlpha > 0.01) {
    drawMysteryTarp(ctx, x, y, vw, vh, radius, angle, liftHighlight, tarpAlpha);
  }

  // Quiet lift-mode selection outline (terracotta hairline, no glow)
  if (!onRoad && liftHighlight > 0) {
    roundRectPath(ctx, x - 1.5, y - 1.5, vw + 3, vh + 3, radius + 1.5);
    ctx.strokeStyle = `rgba(179, 75, 38, ${(0.55 + liftHighlight * 0.4).toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  } else if (!onRoad && unblockRimAlpha > 0.02) {
    roundRectPath(ctx, x - 1, y - 1, vw + 2, vh + 2, radius + 1);
    ctx.strokeStyle = `rgba(252, 251, 248, ${unblockRimAlpha.toFixed(3)})`;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  ctx.restore();
}
