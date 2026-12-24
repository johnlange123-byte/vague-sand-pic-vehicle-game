import { type ColorMarkShape, type getColorDef } from './palette';
import { hashBusId, roundRectPath } from './stageLayout';

export function drawTintedGlass(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  gw: number,
  gh: number,
  r: number,
  isCream: boolean
): void {
  ctx.save();
  roundRectPath(ctx, gx, gy, gw, gh, r);
  ctx.fillStyle = isCream ? '#313942' : '#28323C';
  ctx.fill();
  ctx.clip();

  // Crisp diagonal sky-glint reflection streaks
  ctx.fillStyle = 'rgba(252, 251, 248, 0.34)';
  ctx.beginPath();
  ctx.moveTo(gx + gw * 0.14, gy + gh);
  ctx.lineTo(gx + gw * 0.34, gy);
  ctx.lineTo(gx + gw * 0.48, gy);
  ctx.lineTo(gx + gw * 0.28, gy + gh);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(252, 251, 248, 0.16)';
  ctx.beginPath();
  ctx.moveTo(gx + gw * 0.56, gy + gh);
  ctx.lineTo(gx + gw * 0.72, gy);
  ctx.lineTo(gx + gw * 0.79, gy);
  ctx.lineTo(gx + gw * 0.63, gy + gh);
  ctx.closePath();
  ctx.fill();

  ctx.restore();

  roundRectPath(ctx, gx, gy, gw, gh, r);
  ctx.strokeStyle = 'rgba(18, 22, 27, 0.45)';
  ctx.lineWidth = 0.7;
  ctx.stroke();
}

export function drawColorMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  shape: ColorMarkShape,
  fill: string,
  outline?: string
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = fill;
  ctx.strokeStyle = outline ?? fill;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const drawShapeStroke = (strokeColor: string, lw: number, fn: () => void) => {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lw;
    fn();
    ctx.stroke();
  };

  switch (shape) {
    case 'dot':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.84, 0, Math.PI * 2);
      if (outline) {
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
      ctx.fill();
      break;
    case 'square':
      if (outline) {
        ctx.lineWidth = 1.25;
        ctx.strokeRect(-r * 0.74, -r * 0.74, r * 1.48, r * 1.48);
      }
      ctx.fillRect(-r * 0.74, -r * 0.74, r * 1.48, r * 1.48);
      break;
    case 'diamond':
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.96, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.96, 0);
      ctx.closePath();
      if (outline) {
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
      ctx.fill();
      break;
    case 'triangle':
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.95, r * 0.82);
      ctx.lineTo(-r * 0.95, r * 0.82);
      ctx.closePath();
      if (outline) {
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
      ctx.fill();
      break;
    case 'cross': {
      const path = () => {
        ctx.beginPath();
        ctx.moveTo(-r * 0.76, -r * 0.76);
        ctx.lineTo(r * 0.76, r * 0.76);
        ctx.moveTo(r * 0.76, -r * 0.76);
        ctx.lineTo(-r * 0.76, r * 0.76);
      };
      if (outline) drawShapeStroke(outline, Math.max(2.3, r * 0.9), path);
      drawShapeStroke(fill, Math.max(1.25, r * 0.52), path);
      break;
    }
    case 'ring': {
      const path = () => {
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
      };
      if (outline) drawShapeStroke(outline, Math.max(2.1, r * 0.85), path);
      drawShapeStroke(fill, Math.max(1.15, r * 0.46), path);
      break;
    }
    case 'hollowDiamond': {
      // Distinct vertical-centered hollow diamond with crisp contrast center (never mimics rear bumpers)
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.94, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.94, 0);
      ctx.closePath();
      ctx.fillStyle = outline ?? '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = fill;
      ctx.lineWidth = Math.max(1.2, r * 0.44);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

export function drawHopperWell(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  def: ReturnType<typeof getColorDef>,
  isCream: boolean,
  fillRatio: number,
  pourStrength: number,
  ribbedBed: boolean,
  coachCrossRibs = false,
  busId = '',
  nowMs = 0
): void {
  roundRectPath(ctx, bx, by, bw, bh, 2.5);
  ctx.fillStyle = 'rgba(31, 28, 24, 0.30)';
  ctx.fill();

  ctx.save();
  roundRectPath(ctx, bx, by, bw, bh, 2.5);
  ctx.clip();

  // Pickup lengthwise ribs or coach structural cross-ribs on empty bed floor
  if (ribbedBed && bw >= 8) {
    ctx.strokeStyle = 'rgba(252, 251, 248, 0.16)';
    ctx.lineWidth = 0.9;
    for (const frac of [0.28, 0.5, 0.72]) {
      const rx = bx + bw * frac;
      ctx.beginPath();
      ctx.moveTo(rx, by + 1.5);
      ctx.lineTo(rx, by + bh - 1.5);
      ctx.stroke();
    }
  } else if (coachCrossRibs && bh >= 20) {
    ctx.strokeStyle = 'rgba(252, 251, 248, 0.14)';
    ctx.lineWidth = 0.9;
    for (const frac of [0.33, 0.67]) {
      const ry = by + bh * frac;
      ctx.beginPath();
      ctx.moveTo(bx + 1, ry);
      ctx.lineTo(bx + bw - 1, ry);
      ctx.stroke();
    }
  }

  if (fillRatio > 0.002) {
    const clamped = Math.max(0, Math.min(1, fillRatio));
    const baseSeed = hashBusId(busId);
    const ripple =
      pourStrength > 0.08 && nowMs > 0
        ? Math.sin(nowMs * 0.022 + baseSeed) * 1.0 * pourStrength
        : 0;
    const centerX = bx + bw * 0.5;
    const centerY = by + bh * 0.5;

    // Top-down physical sand cone expanding symmetrically from the waterfall impact center
    // Uses sqrt spread so granular sand visibly blankets the bed beyond the % badge even at 10-25%
    const spreadT = Math.sqrt(clamped);
    const moundW = clamped >= 0.98 ? bw : bw * (0.64 + 0.36 * spreadT);
    const moundH =
      clamped >= 0.98
        ? bh
        : Math.min(bh, Math.max(6, bh * (0.26 + 0.74 * spreadT) + pourStrength * 1.4 + ripple));
    const moundX = centerX - moundW * 0.5;
    const moundY = centerY - moundH * 0.5;
    const moundR = clamped >= 0.94 ? 2.5 : Math.min(moundW * 0.46, moundH * 0.44, 7.5);

    roundRectPath(ctx, moundX, moundY, moundW, moundH, moundR);

    ctx.save();
    ctx.fillStyle = def.hex;
    ctx.fill();
    ctx.clip();

    // Deterministic high-density mineral sand flecks locked solidly inside the vehicle bed
    const step = 2.0;
    const startRow = Math.max(0, Math.floor((moundY - by) / step));
    const endRow = Math.min(Math.ceil(bh / step), Math.ceil((moundY + moundH - by) / step) + 1);
    const cols = Math.ceil(bw / step);

    for (let r = startRow; r < endRow; r++) {
      for (let c = 0; c < cols; c++) {
        const h = Math.imul(baseSeed ^ (r * 374761393 + c * 668265263), 1274126177) >>> 0;
        const mod = h % 8;
        if (mod === 0 || mod === 1) {
          ctx.fillStyle = isCream
            ? 'rgba(255, 252, 244, 0.52)'
            : 'rgba(252, 251, 248, 0.36)';
        } else if (mod === 2 || mod === 3) {
          ctx.fillStyle = isCream
            ? 'rgba(130, 118, 96, 0.30)'
            : 'rgba(31, 28, 24, 0.22)';
        } else if (mod === 4) {
          ctx.fillStyle = def.lightHex;
        } else if (mod === 5) {
          ctx.fillStyle = def.darkHex;
        } else {
          continue;
        }
        const gx = bx + c * step + ((h >> 8) % 10) * 0.14;
        const gy = by + r * step + ((h >> 12) % 10) * 0.14;
        const sz = 1.15 + ((h >> 16) % 2) * 0.4;
        ctx.fillRect(gx, gy, sz, sz);
      }
    }

    // Soft sunlit center-dome gradient giving the piled sand cone 3D top-down height
    const coneGrad = ctx.createRadialGradient(
      centerX - moundW * 0.12,
      centerY - moundH * 0.08,
      0.5,
      centerX,
      centerY,
      Math.max(moundW, moundH) * 0.62
    );
    coneGrad.addColorStop(0, isCream ? 'rgba(255, 253, 246, 0.36)' : 'rgba(252, 251, 248, 0.26)');
    coneGrad.addColorStop(0.55, 'rgba(252, 251, 248, 0)');
    coneGrad.addColorStop(1, 'rgba(31, 28, 24, 0.18)');
    ctx.fillStyle = coneGrad;
    ctx.fillRect(moundX, moundY, moundW, moundH);
    ctx.restore();

    // Organic granular perimeter grains along the expanding mound edges (breaks smooth vector outline)
    if (clamped < 0.97) {
      const edgeGrains = Math.max(8, Math.ceil((moundW + moundH) / 3.2));
      for (let ei = 0; ei < edgeGrains; ei++) {
        const ang = (ei / edgeGrains) * Math.PI * 2;
        const h = Math.imul(baseSeed ^ (ei * 2654435761), 1597334677) >>> 0;
        const jitter = 0.92 + ((h >> 8) % 16) * 0.01;
        const ex = centerX + Math.cos(ang) * moundW * 0.49 * jitter;
        const ey = centerY + Math.sin(ang) * moundH * 0.49 * jitter;
        const sz = 1.15 + ((h >> 14) % 3) * 0.28;
        ctx.fillStyle = (h & 3) === 0 ? def.lightHex : (h & 3) === 1 ? def.darkHex : def.hex;
        ctx.globalAlpha = 0.88;
        ctx.fillRect(ex - sz * 0.5, ey - sz * 0.5, sz, sz);
      }
      ctx.globalAlpha = 1;
    }

    // Active granular landing crown right at the cone apex where pouring grains impact and scatter outward
    if (pourStrength > 0.08) {
      const crownSeed = baseSeed ^ 0x517cc1b7;
      const crownGrains = 12;
      for (let gi = 0; gi < crownGrains; gi++) {
        const h = Math.imul(crownSeed ^ (gi * 2246822519), 668265263) >>> 0;
        const phase = ((nowMs * 0.011 + (h % 1000) / 1000) % 1 + 1) % 1;
        const ang = ((gi / crownGrains) * Math.PI * 2) + ((h >> 8) % 20) * 0.05;
        const dist = 0.8 + phase * Math.min(5.6, bw * 0.40);
        const sz = 1.1 + ((h >> 10) % 2) * 0.35;
        ctx.fillStyle = gi % 3 === 0 ? '#FCFBF8' : gi % 3 === 1 ? def.lightHex : def.darkHex;
        ctx.globalAlpha = Math.min(0.92, pourStrength * (1 - phase * 0.65));
        ctx.fillRect(
          centerX + Math.cos(ang) * dist - sz * 0.5,
          centerY + Math.sin(ang) * dist - sz * 0.5,
          sz,
          sz
        );
      }
      ctx.globalAlpha = 1;
    }
  }

  ctx.restore();

  // Subtle dark recessed seam + matching-color spill rim when filling
  roundRectPath(ctx, bx, by, bw, bh, 2.5);
  ctx.strokeStyle = 'rgba(20, 18, 15, 0.42)';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  if (pourStrength > 0.08) {
    roundRectPath(ctx, bx - 0.6, by - 0.6, bw + 1.2, bh + 1.2, 3);
    ctx.strokeStyle = def.lightHex;
    ctx.globalAlpha = Math.min(0.65, pourStrength * 0.6);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

export function drawDirectionArrow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  color: string,
  alpha: number
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(0, 5.5);
  ctx.lineTo(0, -5.5);
  ctx.moveTo(-4.2, -1.3);
  ctx.lineTo(0, -5.5);
  ctx.lineTo(4.2, -1.3);
  ctx.stroke();
  ctx.restore();
}

export function drawMysteryTarp(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  vw: number,
  vh: number,
  radius: number,
  angle: number,
  liftHighlight: number,
  tarpAlpha: number
): void {
  const slide = (1 - tarpAlpha) * 6;
  ctx.save();
  ctx.globalAlpha = tarpAlpha;
  ctx.translate(0, -slide);

  roundRectPath(ctx, x, y, vw, vh, radius);
  ctx.fillStyle = '#6B655B';
  ctx.fill();
  ctx.strokeStyle = liftHighlight > 0 ? '#1F1C18' : '#4E4941';
  ctx.lineWidth = liftHighlight > 0 ? 1.8 : 1.3;
  ctx.stroke();

  // Subtle folded canvas seam lines + faint tie-down corner grommets
  ctx.strokeStyle = 'rgba(252, 251, 248, 0.18)';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(x + 3, y + vh * 0.34);
  ctx.lineTo(x + vw - 3, y + vh * 0.34);
  ctx.moveTo(x + 3, y + vh * 0.70);
  ctx.lineTo(x + vw - 3, y + vh * 0.70);
  ctx.stroke();
  if (vw >= 15) {
    ctx.fillStyle = 'rgba(31, 28, 24, 0.32)';
    for (const [gx, gy] of [
      [x + 2.6, y + 2.6],
      [x + vw - 2.6, y + 2.6],
      [x + 2.6, y + vh - 2.6],
      [x + vw - 2.6, y + vh - 2.6],
    ] as const) {
      ctx.beginPath();
      ctx.arc(gx, gy, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Tarp windshield outline cue
  const wsPad = Math.max(2.5, Math.round(vw * 0.18));
  const wsH = Math.max(3.4, Math.min(5, Math.round(vh * 0.11)));
  const wsTop = y + 2.5;
  ctx.fillStyle = 'rgba(252, 251, 248, 0.80)';
  roundRectPath(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 1.8);
  ctx.fill();

  // Keep direction cue strictly clear of both windshield and upright '?' on small cells (cs=12..16)
  const wsBot = wsTop + wsH;
  const qFont = Math.max(10, Math.round(vw * 0.54));
  if (vh >= 31) {
    const arrowScale = Math.max(0.42, Math.min(0.70, vw / 26));
    const arrowY = wsBot + 1.5 + 5.5 * arrowScale;
    drawDirectionArrow(ctx, 0, arrowY, arrowScale, '#FCFBF8', 0.92);
    const qMinY = arrowY + 5.5 * arrowScale + qFont * 0.5 + 1.2;
    const qY = Math.min(y + vh - qFont * 0.5 - 2, Math.max(qMinY, vh * 0.15));
    ctx.save();
    ctx.translate(0, qY);
    ctx.rotate(-angle);
    ctx.fillStyle = '#FCFBF8';
    ctx.font = `600 ${qFont}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 0.5);
    ctx.restore();
  } else {
    // Tiny cells: compact chevron nose tip (zero overlap) + centered '?' in main body
    ctx.strokeStyle = '#FCFBF8';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-2.8, wsBot + 3.4);
    ctx.lineTo(0, wsBot + 1.2);
    ctx.lineTo(2.8, wsBot + 3.4);
    ctx.stroke();

    const qY = Math.min(y + vh - 6, wsBot + 5.0 + qFont * 0.42);
    ctx.save();
    ctx.translate(0, qY);
    ctx.rotate(-angle);
    ctx.fillStyle = '#FCFBF8';
    ctx.font = `600 ${qFont}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 0.5);
    ctx.restore();
  }

  ctx.restore();
}
