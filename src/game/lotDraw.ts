import type { GameEngine } from './engine';
import { sampleExitPose } from './exitKinematics';
import {
  computeStageExitPads,
  dirToAngle,
  roundRectPath,
  type StageLayout,
} from './stageLayout';
import { drawVehicleCentered } from './vehicleArt';

export interface LotAnimMaps {
  unblocked: Map<string, boolean>;
  bump: Map<string, GameEngine['blockedBumps'][number]>;
  nudge: Map<string, GameEngine['blockerNudges'][number]>;
  reveal: Map<string, GameEngine['revealPops'][number]>;
  unblock: Map<string, GameEngine['unblockPulses'][number]>;
  shuffle: Map<string, GameEngine['shuffleTweens'][number]>;
}

export function drawParkingLot(
  ctx: CanvasRenderingContext2D,
  layout: StageLayout,
  engine: GameEngine,
  nowMs: number,
  colorblindMarks: boolean,
  animMaps: LotAnimMaps
): void {
  const { lotFrame, lotGridOrigin, cellSize, gutter } = layout;
  const { cols, rows } = engine.level.config;

  // Subtle grounded contact shadow beneath the parking lot slab
  roundRectPath(ctx, lotFrame.x, lotFrame.y + 1.5, lotFrame.w, lotFrame.h, 16);
  ctx.fillStyle = 'rgba(31, 28, 24, 0.06)';
  ctx.fill();

  roundRectPath(ctx, lotFrame.x, lotFrame.y, lotFrame.w, lotFrame.h, 16);
  ctx.fillStyle = '#DDD6C8';
  ctx.fill();
  ctx.strokeStyle = engine.liftMode ? '#B34B26' : 'rgba(31, 28, 24, 0.14)';
  ctx.lineWidth = engine.liftMode ? 1.6 : 1;
  ctx.stroke();

  // Whisper sunlit top inner highlight on the concrete slab
  ctx.fillStyle = 'rgba(255, 253, 248, 0.45)';
  ctx.fillRect(lotFrame.x + 14, lotFrame.y + 1, lotFrame.w - 28, 1);

  ctx.strokeStyle = 'rgba(31, 28, 24, 0.065)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= cols; x++) {
    const px = lotGridOrigin.x + x * cellSize;
    ctx.beginPath();
    ctx.moveTo(px, lotGridOrigin.y);
    ctx.lineTo(px, lotGridOrigin.y + rows * cellSize);
    ctx.stroke();
  }
  for (let y = 0; y <= rows; y++) {
    const py = lotGridOrigin.y + y * cellSize;
    ctx.beginPath();
    ctx.moveTo(lotGridOrigin.x, py);
    ctx.lineTo(lotGridOrigin.x + cols * cellSize, py);
    ctx.stroke();
  }
  // Crisp bay registration crosses at interior intersections for architectural clarity
  if (cellSize >= 18) {
    ctx.fillStyle = 'rgba(31, 28, 24, 0.13)';
    for (let y = 1; y < rows; y++) {
      const py = lotGridOrigin.y + y * cellSize;
      for (let x = 1; x < cols; x++) {
        const px = lotGridOrigin.x + x * cellSize;
        ctx.fillRect(px - 2, py - 0.5, 4, 1);
        ctx.fillRect(px - 0.5, py - 2, 1, 4);
      }
    }
  }

  // Brief warm highlight pulse on bays vacated by launching vehicles
  for (const vb of engine.vacatedBays) {
    const p = Math.min(1, vb.elapsed / vb.duration);
    const vertical = vb.dir === 'N' || vb.dir === 'S';
    const bx = lotGridOrigin.x + vb.x * cellSize + 2;
    const by = lotGridOrigin.y + vb.y * cellSize + 2;
    const bw = (vertical ? 1 : vb.length) * cellSize - 4;
    const bh = (vertical ? vb.length : 1) * cellSize - 4;
    const alpha = (1 - p) * 0.28;
    roundRectPath(ctx, bx, by, bw, bh, 6);
    ctx.fillStyle = `rgba(252, 251, 248, ${alpha.toFixed(3)})`;
    ctx.fill();
  }

  const liftPulse = engine.liftMode ? 0.65 + 0.35 * Math.sin(nowMs * 0.006) : 0;
  const localW = Math.max(10, cellSize - gutter);

  for (const bus of engine.parkedBuses) {
    const vertical = bus.dir === 'N' || bus.dir === 'S';
    let cx = lotGridOrigin.x + (bus.x + (vertical ? 0.5 : bus.length * 0.5)) * cellSize;
    let cy = lotGridOrigin.y + (bus.y + (vertical ? bus.length * 0.5 : 0.5)) * cellSize;

    // Crisp two-phase mechanical recoil on blocked tap + brake lights & dust flecks
    const bump = animMaps.bump.get(bus.id);
    let brakeFlash = 0;
    if (bump) {
      const p = Math.min(1, bump.elapsed / bump.duration);
      brakeFlash = Math.sin(p * Math.PI);
      const mag =
        p < 0.32
          ? 4.6 * Math.sin((p / 0.32) * Math.PI * 0.5)
          : 4.6 *
            Math.cos(((p - 0.32) / 0.68) * Math.PI * 1.5) *
            Math.pow(1 - (p - 0.32) / 0.68, 1.8);
      if (bump.dir === 'N') cy -= mag;
      else if (bump.dir === 'S') cy += mag;
      else if (bump.dir === 'W') cx -= mag;
      else cx += mag;

      if (!engine.reducedMotion && p > 0.14 && p < 0.85) {
        const dp = (p - 0.14) / 0.71;
        const fx = bump.dir === 'E' ? 1 : bump.dir === 'W' ? -1 : 0;
        const fy = bump.dir === 'S' ? 1 : bump.dir === 'N' ? -1 : 0;
        const noseDist = bus.length * cellSize * 0.48;
        ctx.fillStyle = `rgba(252, 251, 248, ${(0.72 * (1 - dp)).toFixed(3)})`;
        for (const spread of [-3.5, 0, 3.5]) {
          const px = cx + fx * (noseDist + dp * 4) + fy * spread * (1 + dp);
          const py = cy + fy * (noseDist + dp * 4) + fx * spread * (1 + dp);
          ctx.fillRect(px - 1.2, py - 1.2, 2.4, 2.4);
        }
      }
    }

    // Impact-delayed nudge on the blocking vehicle
    const nudge = animMaps.nudge.get(bus.id);
    if (nudge && nudge.elapsed > nudge.delay) {
      const p = Math.min(1, (nudge.elapsed - nudge.delay) / nudge.duration);
      const mag = 3.0 * Math.sin(p * Math.PI) * (1 - p * 0.35);
      if (nudge.dir === 'N') cy -= mag;
      else if (nudge.dir === 'S') cy += mag;
      else if (nudge.dir === 'W') cx -= mag;
      else cx += mag;
    }

    // Mystery ? reveal settle + tarp whisk-off
    const pop = animMaps.reveal.get(bus.id);
    let scale = 1;
    let tarpAlpha = bus.hidden ? 1 : 0;
    if (pop) {
      const p = Math.min(1, pop.elapsed / pop.duration);
      scale *= 1 + Math.sin(p * Math.PI) * 0.08;
      tarpAlpha = Math.max(0, 1 - p / 0.58);
    }

    // Staggered diagonal wave pop-in when a stage loads
    if (!engine.reducedMotion && engine.lotIntroTimer < 0.65) {
      const delay = Math.min(0.22, (bus.x + bus.y) * 0.012);
      const raw = Math.max(0, Math.min(1, (engine.lotIntroTimer - delay) / 0.24));
      const eased = 1 - Math.pow(1 - raw, 3);
      scale *= 0.86 + 0.14 * eased;
      cy += (1 - eased) * 2.5;
    }

    // Crisp path-cleared unblock settle pulse on newly freed vehicles
    const unblock = animMaps.unblock.get(bus.id);
    let unblockRimAlpha = 0;
    if (unblock) {
      const p = Math.min(1, unblock.elapsed / unblock.duration);
      const wave = Math.sin(p * Math.PI);
      scale *= 1 + wave * 0.045;
      unblockRimAlpha = wave * 0.72;
    }

    // Smooth diagonal wave lift & color swap on Shuffle
    let renderBus = bus;
    let liftOffset = 0;
    const shuffleTw = animMaps.shuffle.get(bus.id);
    if (shuffleTw && shuffleTw.elapsed > shuffleTw.delay) {
      const p = Math.min(1, (shuffleTw.elapsed - shuffleTw.delay) / shuffleTw.duration);
      const wave = Math.sin(p * Math.PI);
      scale *= 1 + wave * 0.055;
      liftOffset = wave * 3.5;
      if (p < 0.5) {
        renderBus = { ...bus, color: shuffleTw.fromColor, kind: shuffleTw.fromKind };
      }
    }

    const isUnblocked = animMaps.unblocked.get(bus.id) ?? true;
    const localH = bus.length * cellSize - gutter;

    // Extra soft shadow offset during shuffle lift
    if (liftOffset > 0.2) {
      ctx.save();
      ctx.translate(cx, cy + 2 + liftOffset * 0.55);
      ctx.rotate(dirToAngle(bus.dir));
      roundRectPath(ctx, -localW * 0.46, -localH * 0.46, localW * 0.92, localH * 0.92, 6);
      ctx.fillStyle = `rgba(31, 28, 24, ${(0.14 * (liftOffset / 3.5)).toFixed(3)})`;
      ctx.fill();
      ctx.restore();
    }

    drawVehicleCentered(
      ctx,
      cx,
      cy - liftOffset,
      localW,
      localH,
      dirToAngle(bus.dir),
      renderBus,
      isUnblocked,
      liftPulse,
      scale,
      liftOffset <= 0.2,
      undefined,
      0,
      tarpAlpha,
      unblockRimAlpha,
      brakeFlash,
      0,
      nowMs,
      colorblindMarks
    );
  }
}

export function drawExitingVehicles(
  ctx: CanvasRenderingContext2D,
  layout: StageLayout,
  engine: GameEngine,
  colorblindMarks: boolean
): void {
  const { lotGridOrigin, cellSize, gutter, width, height, roadZone, upperLaneY } = layout;
  const { cols, rows } = engine.level.config;
  const pads = computeStageExitPads(layout, cols, rows);
  const localW = Math.max(10, cellSize - gutter);

  for (const ex of engine.exitingVehicles) {
    const bus = ex.bus;
    const vertical = bus.dir === 'N' || bus.dir === 'S';
    const startCx = lotGridOrigin.x + (bus.x + (vertical ? 0.5 : bus.length * 0.5)) * cellSize;
    const startCy = lotGridOrigin.y + (bus.y + (vertical ? bus.length * 0.5 : 0.5)) * cellSize;
    const localH = bus.length * cellSize - gutter;
    const t = Math.min(1, ex.progress);

    if (ex.mode === 'lift') {
      const targetCx = -localH * 0.6 - 12;
      const targetCy = upperLaneY;
      const smoothT = t * t * (3 - 2 * t);
      const gx = startCx + (targetCx - startCx) * smoothT;
      const gy = startCy + (targetCy - startCy) * smoothT;
      const liftH = Math.sin(t * Math.PI) * 38;
      const liftScale = 1 + Math.sin(t * Math.PI) * 0.10;

      ctx.save();
      ctx.translate(gx, gy + 8);
      ctx.rotate(dirToAngle(bus.dir) - t * 0.14);
      roundRectPath(ctx, -localW * 0.45, -localH * 0.45, localW * 0.9, localH * 0.9, 6);
      ctx.fillStyle = `rgba(31, 28, 24, ${(0.20 * (1 - t * 0.4)).toFixed(3)})`;
      ctx.fill();
      ctx.restore();

      drawVehicleCentered(
        ctx,
        gx,
        gy - liftH,
        localW,
        localH,
        dirToAngle(bus.dir) - Math.sin(t * Math.PI) * 0.15,
        bus,
        true,
        0,
        liftScale,
        false,
        undefined,
        0,
        0,
        0,
        0,
        0,
        0,
        colorblindMarks
      );
      continue;
    }

    // Clip cleanly at the bottom edge of the road so 'N' exits turn along the apron without crossing asphalt
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, roadZone.y + roadZone.h, width, height - (roadZone.y + roadZone.h));
    ctx.clip();

    const pose = sampleExitPose(bus, t, cols, rows, pads);
    let cx = lotGridOrigin.x + pose.gx * cellSize;
    let cy = lotGridOrigin.y + pose.gy * cellSize;

    // Rigid tap-launch micro-kick backward before snapping forward along the exit curve
    if (t < 0.09 && !engine.reducedMotion) {
      const kick = Math.sin((t / 0.09) * Math.PI) * 2.2;
      cx += -Math.sin(pose.angle) * kick;
      cy += Math.cos(pose.angle) * kick;
    }

    const headlampBoost = !engine.reducedMotion && t < 0.24 ? 1 - t / 0.24 : 0;
    drawVehicleCentered(
      ctx,
      cx,
      cy,
      localW,
      localH,
      pose.angle,
      bus,
      true,
      0,
      1,
      true,
      undefined,
      0,
      0,
      0,
      0,
      headlampBoost,
      0,
      colorblindMarks
    );
    ctx.restore();
  }
}
