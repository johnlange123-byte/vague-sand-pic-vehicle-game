import { type GameEngine, getHopperBackFraction } from './engine';
import { getColorDef, getColorMarkShape } from './palette';
import {
  getRoadVehicleCenterX,
  getRoadVehicleCenterY,
  hashBusId,
  roundRectPath,
  type StageLayout,
} from './stageLayout';
import type { RoadVehicle } from './types';
import { drawVehicleCentered } from './vehicleArt';
import { drawColorMark } from './vehicleHopperArt';

export function createAsphaltPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = 64;
  tile.height = 64;
  const tCtx = tile.getContext('2d');
  if (!tCtx) return null;
  tCtx.fillStyle = '#4E4A45';
  tCtx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const h = Math.imul(Math.imul(x + 7, 374761393) ^ Math.imul(y + 13, 668265263), 1274126177) >>> 0;
      const m = h % 11;
      if (m === 0) {
        tCtx.fillStyle = 'rgba(252, 251, 248, 0.05)';
        tCtx.fillRect(x, y, 1, 1);
      } else if (m === 1 || m === 2) {
        tCtx.fillStyle = 'rgba(24, 21, 18, 0.14)';
        tCtx.fillRect(x, y, 1, 1);
      }
    }
  }
  return ctx.createPattern(tile, 'repeat');
}

function drawRoadVehicle(
  ctx: CanvasRenderingContext2D,
  layout: StageLayout,
  rv: RoadVehicle,
  engine: GameEngine,
  nowMs: number,
  colorblindMarks: boolean
): void {
  const { cellSize, gutter } = layout;
  const cx = getRoadVehicleCenterX(layout, rv.roadX);
  let cy = getRoadVehicleCenterY(layout, rv);
  if (!rv.completed && rv.pourStrength > 0.25 && !engine.reducedMotion) {
    cy += Math.sin(nowMs * 0.085 + hashBusId(rv.bus.id)) * 0.45 * rv.pourStrength;
  }

  const fillRatio = Math.max(
    0,
    Math.min(1, rv.displayFilled / Math.max(1, rv.bus.capacity))
  );

  // Exact 1:1 dimensions matching parking lot vehicles, rotated right (+PI/2)
  // Plus realistic steering yaw while banking into the passing lane
  const localW = Math.max(10, cellSize - gutter);
  const localH = rv.bus.length * cellSize - gutter;
  const mergeYaw = rv.completed ? Math.sin(rv.laneProgress * Math.PI) * 0.15 : 0;

  // Subtle passing-lane air-draft speed wisps trailing behind accelerating completed vehicles
  if (rv.completed && !engine.reducedMotion && rv.laneProgress > 0.1) {
    const rearX = cx - localH * 0.52;
    const alpha = Math.min(0.36, rv.laneProgress * 0.36);
    ctx.save();
    ctx.strokeStyle = `rgba(252, 251, 248, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    for (const [dy, len, gap] of [
      [-localW * 0.26, 12, 3],
      [0, 16, 5],
      [localW * 0.26, 10, 4],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(rearX - gap, cy + dy);
      ctx.lineTo(rearX - gap - len, cy + dy);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawVehicleCentered(
    ctx,
    cx,
    cy,
    localW,
    localH,
    Math.PI * 0.5 + mergeYaw,
    rv.bus,
    true,
    0,
    1,
    true,
    fillRatio,
    rv.pourStrength,
    0,
    0,
    0,
    0,
    nowMs,
    colorblindMarks
  );
}

export function drawRoadZone(
  ctx: CanvasRenderingContext2D,
  layout: StageLayout,
  engine: GameEngine,
  nowMs: number,
  colorblindMarks: boolean,
  asphaltPattern: CanvasPattern | null
): void {
  const { roadZone, roadCurbH } = layout;

  // Warm chamfered concrete curbs with subtle expansion joints
  ctx.fillStyle = '#C8C1B4';
  ctx.fillRect(roadZone.x, roadZone.y, roadZone.w, roadZone.h);
  ctx.fillStyle = 'rgba(252, 251, 248, 0.42)';
  ctx.fillRect(roadZone.x, roadZone.y, roadZone.w, 1);
  ctx.fillStyle = 'rgba(31, 28, 24, 0.18)';
  ctx.fillRect(roadZone.x, roadZone.y + roadZone.h - 1, roadZone.w, 1);
  ctx.fillStyle = 'rgba(31, 28, 24, 0.11)';
  for (let jx = roadZone.x + 22; jx < roadZone.x + roadZone.w - 10; jx += 44) {
    ctx.fillRect(jx, roadZone.y + 1, 1, Math.max(1, roadCurbH - 2));
    ctx.fillRect(jx, roadZone.y + roadZone.h - roadCurbH + 1, 1, Math.max(1, roadCurbH - 2));
  }

  // Deeper matte speckled asphalt (#4E4A45 base) so Cobalt/Coral/Plum/Emerald/Teal vehicles separate clearly
  ctx.fillStyle = asphaltPattern ?? '#4E4A45';
  ctx.fillRect(
    roadZone.x,
    roadZone.y + roadCurbH,
    roadZone.w,
    roadZone.h - roadCurbH * 2
  );

  // Soft curb-overhang AO shadow along the top edge of the asphalt
  const curbAo = ctx.createLinearGradient(0, roadZone.y + roadCurbH, 0, roadZone.y + roadCurbH + 5);
  curbAo.addColorStop(0, 'rgba(18, 16, 13, 0.28)');
  curbAo.addColorStop(1, 'rgba(18, 16, 13, 0)');
  ctx.fillStyle = curbAo;
  ctx.fillRect(roadZone.x, roadZone.y + roadCurbH, roadZone.w, 5);

  // Subtle painted shoulder lines + curb edge recess (strictly no wheel/tire tracks)
  ctx.fillStyle = 'rgba(246, 243, 236, 0.24)';
  ctx.fillRect(roadZone.x, roadZone.y + roadCurbH + 2, roadZone.w, 1);
  ctx.fillRect(roadZone.x, roadZone.y + roadZone.h - roadCurbH - 3, roadZone.w, 1);
  ctx.fillStyle = 'rgba(31, 28, 24, 0.30)';
  ctx.fillRect(roadZone.x, roadZone.y + roadCurbH, roadZone.w, 1);
  ctx.fillStyle = 'rgba(252, 251, 248, 0.20)';
  ctx.fillRect(roadZone.x, roadZone.y + roadZone.h - roadCurbH - 1, roadZone.w, 1);

  // Dashed lane divider separating sand-collection lane (top) and passing lane (bottom)
  ctx.strokeStyle = 'rgba(246, 243, 236, 0.68)';
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(0, roadZone.y + roadZone.h * 0.5);
  ctx.lineTo(roadZone.w, roadZone.y + roadZone.h * 0.5);
  ctx.stroke();
  ctx.setLineDash([]);

  // 1:1 Top-down vehicles cruising left-to-right across the road
  ctx.save();
  ctx.beginPath();
  ctx.rect(roadZone.x, roadZone.y - 2, roadZone.w, roadZone.h + 4);
  ctx.clip();

  for (const rv of engine.roadVehicles) {
    drawRoadVehicle(ctx, layout, rv, engine, nowMs, colorblindMarks);
  }

  ctx.restore();
}

export function drawRoadBadges(
  ctx: CanvasRenderingContext2D,
  layout: StageLayout,
  engine: GameEngine,
  colorblindMarks: boolean
): void {
  const { cellSize, gutter, roadZone } = layout;
  const localW = Math.max(10, cellSize - gutter);

  ctx.save();
  ctx.beginPath();
  ctx.rect(roadZone.x, roadZone.y - 2, roadZone.w, roadZone.h + 4);
  ctx.clip();

  for (const rv of engine.roadVehicles) {
    const cx = getRoadVehicleCenterX(layout, rv.roadX);
    const cy = getRoadVehicleCenterY(layout, rv);
    const fillRatio = Math.max(
      0,
      Math.min(1, rv.displayFilled / Math.max(1, rv.bus.capacity))
    );

    const vehLen = rv.bus.length * cellSize - gutter;
    const vehThick = localW;
    const pct = rv.completed ? 100 : Math.min(99, Math.round(fillRatio * 100));
    const badgeH = Math.max(12, Math.min(14, Math.round(vehThick * 0.56)));
    const markPad = colorblindMarks ? 9 : 0;
    const badgeW = rv.completed
      ? Math.max(16, Math.round(badgeH * 1.45)) + (colorblindMarks ? 8 : 0)
      : Math.max(28, Math.min(Math.round(vehLen * 0.78), 34)) + markPad;
    const badgeScale =
      rv.completePopTimer > 0
        ? 1 + Math.sin((rv.completePopTimer / 0.30) * Math.PI) * 0.22
        : 1;
    const badgeOffsetX = -vehLen * 0.5 * getHopperBackFraction(rv.bus.kind);

    ctx.save();
    ctx.translate(cx + badgeOffsetX, cy);
    ctx.scale(badgeScale, badgeScale);
    roundRectPath(ctx, -badgeW * 0.5, -badgeH * 0.5, badgeW, badgeH, badgeH * 0.5);
    ctx.fillStyle = rv.completed ? '#1F784B' : 'rgba(31, 28, 24, 0.86)';
    ctx.fill();
    ctx.strokeStyle = rv.completed
      ? 'rgba(252, 251, 248, 0.55)'
      : 'rgba(252, 251, 248, 0.32)';
    ctx.lineWidth = 0.85;
    ctx.stroke();

    if (colorblindMarks) {
      const def = getColorDef(rv.bus.color);
      const isLightCream = rv.bus.color === 7;
      drawColorMark(
        ctx,
        -badgeW * 0.5 + 6.5,
        0,
        2.6,
        getColorMarkShape(rv.bus.color),
        rv.completed ? '#FFFFFF' : isLightCream ? '#EFE4CA' : def.lightHex,
        rv.completed ? 'rgba(31, 28, 24, 0.5)' : 'rgba(31, 28, 24, 0.72)'
      );
    }

    const contentShift = colorblindMarks ? 4 : 0;
    if (rv.completed) {
      const s = badgeH / 14;
      ctx.strokeStyle = '#FCFBF8';
      ctx.lineWidth = Math.max(1.6, 2 * s);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(contentShift - 4.0 * s, 0.2 * s);
      ctx.lineTo(contentShift - 0.9 * s, 3.1 * s);
      ctx.lineTo(contentShift + 4.4 * s, -2.7 * s);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#FCFBF8';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${pct}%`, contentShift, 0.5);
    }
    ctx.restore();
  }

  // Crisp double-ring emerald completion flash when vehicles reach 100%
  for (const cf of engine.completionFlashes) {
    const p = Math.min(1, cf.elapsed / cf.duration);
    const fx = getRoadVehicleCenterX(layout, cf.roadX);
    const smoothLane = cf.laneProgress * cf.laneProgress * (3 - 2 * cf.laneProgress);
    const fy = layout.upperLaneY + (layout.lowerLaneY - layout.upperLaneY) * smoothLane;
    const radius = 8 + p * 16;
    const alpha = Math.max(0, 1 - p);

    ctx.save();
    ctx.strokeStyle = '#1F784B';
    ctx.globalAlpha = alpha * 0.85;
    ctx.lineWidth = Math.max(0.6, 1.8 - p * 1.2);
    ctx.beginPath();
    ctx.arc(fx, fy, radius, 0, Math.PI * 2);
    ctx.stroke();

    if (p > 0.14) {
      const p2 = Math.min(1, (p - 0.14) / 0.86);
      ctx.globalAlpha = Math.max(0, (1 - p2) * 0.52);
      ctx.lineWidth = Math.max(0.5, 1.2 - p2 * 0.8);
      ctx.beginPath();
      ctx.arc(fx, fy, 11 + p2 * 22, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();
}

export function drawRoadPill(
  ctx: CanvasRenderingContext2D,
  layout: StageLayout,
  engine: GameEngine
): void {
  const { roadPillRect, extraSlotBtnRect } = layout;
  const active = engine.getActiveRoadCount();
  const max = engine.maxRoadSlots;

  let shakeX = 0;
  let pillScale = 1;
  if (!engine.reducedMotion) {
    if (engine.roadPillShakeTimer > 0) {
      const p = 1 - engine.roadPillShakeTimer / 0.26;
      shakeX = Math.sin(p * Math.PI * 5) * (1 - p) * 4.5;
    }
    if (engine.roadPillPopTimer > 0) {
      const p = 1 - engine.roadPillPopTimer / 0.26;
      pillScale = 1 + Math.sin(p * Math.PI) * 0.14;
    }
  }

  const pcx = roadPillRect.x + roadPillRect.w * 0.5;
  const pcy = roadPillRect.y + roadPillRect.h * 0.5;
  ctx.save();
  ctx.translate(pcx + shakeX, pcy);
  ctx.scale(pillScale, pillScale);
  ctx.translate(-pcx, -pcy);

  roundRectPath(ctx, roadPillRect.x, roadPillRect.y + 1, roadPillRect.w, roadPillRect.h, 11);
  ctx.fillStyle = 'rgba(31, 28, 24, 0.08)';
  ctx.fill();

  roundRectPath(ctx, roadPillRect.x, roadPillRect.y, roadPillRect.w, roadPillRect.h, 11);
  ctx.fillStyle = '#FCFBF8';
  ctx.fill();
  ctx.strokeStyle =
    engine.roadPillShakeTimer > 0 || active >= max ? '#B34B26' : 'rgba(31, 28, 24, 0.18)';
  ctx.lineWidth = engine.roadPillShakeTimer > 0 ? 1.5 : 1;
  ctx.stroke();

  const textCenterX = extraSlotBtnRect
    ? roadPillRect.x + (roadPillRect.w - 22) * 0.5
    : roadPillRect.x + roadPillRect.w * 0.5;

  ctx.fillStyle = active >= max ? '#B34B26' : '#1F1C18';
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${active}/${max}`, textCenterX, roadPillRect.y + roadPillRect.h * 0.5 + 0.5);

  if (extraSlotBtnRect) {
    roundRectPath(
      ctx,
      extraSlotBtnRect.x,
      extraSlotBtnRect.y,
      extraSlotBtnRect.w,
      extraSlotBtnRect.h,
      10
    );
    ctx.fillStyle = '#1F784B';
    ctx.fill();

    const px = extraSlotBtnRect.x + extraSlotBtnRect.w * 0.5;
    const py = extraSlotBtnRect.y + extraSlotBtnRect.h * 0.5;
    ctx.strokeStyle = '#FCFBF8';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px - 3.5, py);
    ctx.lineTo(px + 3.5, py);
    ctx.moveTo(px, py - 3.5);
    ctx.lineTo(px, py + 3.5);
    ctx.stroke();
  }

  ctx.restore();
}
