import type { GameEngine } from './engine';
import { clampByte, getColorDef } from './palette';
import {
  getRoadVehicleCenterX,
  getRoadVehicleCenterY,
  getRoadVehicleHopperCenterX,
  hashBusId,
  roundRectPath,
  type StageLayout,
} from './stageLayout';
import type { RoadVehicle } from './types';

export function drawExhaustPuffs(
  ctx: CanvasRenderingContext2D,
  layout: StageLayout,
  engine: GameEngine
): void {
  const { lotGridOrigin, cellSize, roadZone, upperLaneY, lowerLaneY } = layout;
  for (const puff of engine.exhaustPuffs) {
    let px = 0;
    let py = 0;
    if (puff.space === 'lot') {
      px = lotGridOrigin.x + puff.x * cellSize;
      py = lotGridOrigin.y + puff.y * cellSize;
      if (py < roadZone.y + roadZone.h) continue;
    } else {
      px = getRoadVehicleCenterX(layout, puff.x);
      const laneFrac = Math.max(-0.2, Math.min(1.2, puff.y));
      py = upperLaneY + (lowerLaneY - upperLaneY) * laneFrac;
    }

    const t = puff.age / puff.maxAge;
    const alpha = Math.max(0, (1 - t) * 0.65);
    const r = puff.size * (0.65 + t * 0.72);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(252, 251, 248, ${alpha.toFixed(3)})`;
    ctx.fill();
  }
}

export function drawSandPourStreams(
  ctx: CanvasRenderingContext2D,
  layout: StageLayout,
  engine: GameEngine,
  roadVehMap: Map<string, RoadVehicle>
): void {
  const flowNowMs = engine.getSimTimeMs();
  const { sandInner, upperLaneY, cellSize, gutter } = layout;
  const localW = Math.max(10, cellSize - gutter);
  const lipY = sandInner.y + sandInner.h - 1;

  // 1. Multi-grain braided gravity waterfall exiting the bottom bezel into each open hopper
  for (const rv of engine.roadVehicles) {
    if (rv.completed || rv.pourStrength <= 0.04) continue;
    const def = getColorDef(rv.bus.color);
    const [cr, cg, cb] = def.rgb;
    const s = rv.pourStrength;
    const rawHopperX = getRoadVehicleHopperCenterX(layout, rv);
    const pourX = Math.max(
      sandInner.x + 6,
      Math.min(sandInner.x + sandInner.w - 6, rawHopperX + rv.pourOffsetX * sandInner.w)
    );
    const landX = rawHopperX;
    const landY = getRoadVehicleCenterY(layout, rv);
    const spanY = Math.max(8, landY - lipY);

    const topW = Math.min(13.0, Math.max(6.2, localW * 0.44)) * (0.58 + 0.42 * s);
    const midW = topW * 0.64; // Real Venturi gravity necking as grains accelerate
    const botW = topW * 0.82; // Slight flare right on hopper mound impact
    // Natural motion-lag Bezier control point (grains fall straighter at top while truck glides right)
    const ctrlX = pourX * 0.72 + landX * 0.28;
    const ctrlY = lipY + spanY * 0.46;

    // Sculpted drain-lip chute recess + subtle funnel shadow arch & sunlit spill rim on bottom bezel
    ctx.fillStyle = `rgba(31, 28, 24, ${(0.28 * s).toFixed(3)})`;
    roundRectPath(ctx, pourX - topW * 0.88, lipY - 4.2, topW * 1.76, 4.8, 2.4);
    ctx.fill();
    ctx.fillStyle = `rgba(31, 28, 24, ${(0.44 * s).toFixed(3)})`;
    roundRectPath(ctx, pourX - topW * 0.68, lipY - 1.8, topW * 1.36, 3.8, 1.7);
    ctx.fill();
    ctx.fillStyle = `rgba(252, 251, 248, ${(0.44 * s).toFixed(3)})`;
    ctx.fillRect(pourX - topW * 0.52, lipY - 2.2, topW * 1.04, 1);

    // Dual-layer Venturi stream: soft outer dust veil + dense cohesive inner sand core ribbon
    const minX = Math.min(pourX, landX) - topW * 0.68;
    const maxX = Math.max(pourX, landX) + topW * 0.68;
    const coreGrad = ctx.createLinearGradient(minX, lipY, maxX, lipY);
    const centerFrac = Math.max(0.15, Math.min(0.85, ((pourX + landX) * 0.5 - minX) / Math.max(1, maxX - minX)));
    coreGrad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, 0)`);
    coreGrad.addColorStop(centerFrac, `rgba(${cr}, ${cg}, ${cb}, ${(0.44 * s).toFixed(3)})`);
    coreGrad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);

    ctx.beginPath();
    ctx.moveTo(pourX - topW * 0.48, lipY);
    ctx.quadraticCurveTo(ctrlX - midW * 0.48, ctrlY, landX - botW * 0.48, landY);
    ctx.lineTo(landX + botW * 0.48, landY);
    ctx.quadraticCurveTo(ctrlX + midW * 0.48, ctrlY, pourX + topW * 0.48, lipY);
    ctx.closePath();
    ctx.fillStyle = coreGrad;
    ctx.fill();

    // Tighter inner solid-core ribbon so falling sand reads as one lush continuous stream
    ctx.beginPath();
    ctx.moveTo(pourX - topW * 0.25, lipY);
    ctx.quadraticCurveTo(ctrlX - midW * 0.22, ctrlY, landX - botW * 0.26, landY);
    ctx.lineTo(landX + botW * 0.26, landY);
    ctx.quadraticCurveTo(ctrlX + midW * 0.22, ctrlY, pourX + topW * 0.25, lipY);
    ctx.closePath();
    ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${(0.76 * s).toFixed(3)})`;
    ctx.fill();

    // Subtle sunlit inner filament down the curved spine for depth & sheen
    ctx.beginPath();
    ctx.moveTo(pourX - topW * 0.08, lipY);
    ctx.quadraticCurveTo(ctrlX - midW * 0.07, ctrlY, landX - botW * 0.06, landY - 1);
    ctx.strokeStyle = def.lightHex;
    ctx.globalAlpha = Math.min(0.65, 0.34 * s);
    ctx.lineWidth = Math.max(0.8, topW * 0.14);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Layered multi-tone gravity-accelerating mineral sand grains (core + mid + loose sunlit fringe)
    const seed = hashBusId(rv.bus.id);
    const coreCount = engine.reducedMotion ? 26 : 78;
    const midCount = engine.reducedMotion ? 24 : 72;
    const fringeCount = engine.reducedMotion ? 12 : 34;
    const totalGrains = coreCount + midCount + fringeCount;

    for (let i = 0; i < totalGrains; i++) {
      const h = Math.imul(seed ^ (i * 2654435761), 1597334677) >>> 0;
      const isCore = i < coreCount;
      const isFringe = i >= coreCount + midCount;

      // Core falls slightly faster than loose outer fringe grains for authentic granular shear
      const speedJitter = 0.88 + ((h >> 4) % 25) * 0.01;
      const flowSpeed = (isCore ? 0.0056 : isFringe ? 0.0044 : 0.0051) * speedJitter;
      const phase = ((flowNowMs * flowSpeed + (h % 1000) / 1000) % 1 + 1) % 1;

      // Real gravity drop curve (accelerates downward) + curved Bezier spine
      const dropFrac = 0.20 * phase + 0.80 * phase * phase;
      const omt = 1 - dropFrac;
      const centerX = omt * omt * pourX + 2 * omt * dropFrac * ctrlX + dropFrac * dropFrac * landX;
      const gy = omt * omt * lipY + 2 * omt * dropFrac * ctrlY + dropFrac * dropFrac * landY;

      // Venturi neck width along the drop (pinches in middle, slight landing fan at bottom)
      const widthAtY =
        dropFrac < 0.72
          ? topW + (midW - topW) * (dropFrac / 0.72)
          : midW + (botW - midW) * ((dropFrac - 0.72) / 0.28);
      const halfW = widthAtY * 0.5;

      const rawLane = ((h >> 10) % 200) / 100 - 1; // -1..+1
      let laneFrac: number;
      if (isCore) {
        laneFrac = rawLane * 0.48;
      } else if (isFringe) {
        const sign = rawLane >= 0 ? 1 : -1;
        laneFrac = sign * (0.58 + Math.abs(rawLane) * 0.34 * (0.55 + dropFrac * 0.45));
      } else {
        laneFrac = rawLane * 0.74;
      }
      const microWobble = Math.sin(phase * Math.PI * 3 + (h & 7)) * (isFringe ? 0.45 : 0.18);
      const gx = centerX + laneFrac * halfW + microWobble;

      const tonePick = (h >> 18) % 6;
      if (isCore) {
        ctx.fillStyle = tonePick <= 2 ? def.darkHex : def.hex;
      } else if (isFringe) {
        ctx.fillStyle = tonePick <= 2 ? def.lightHex : tonePick === 3 ? '#FCFBF8' : def.hex;
      } else {
        ctx.fillStyle =
          tonePick === 0 || tonePick === 1
            ? def.lightHex
            : tonePick === 2 || tonePick === 3
              ? def.darkHex
              : def.hex;
      }

      const edgeFade = isFringe ? 0.72 * (1 - dropFrac * 0.25) : 0.96;
      ctx.globalAlpha = Math.min(1, s * edgeFade);
      const sz = isCore
        ? 1.35 + ((h >> 22) % 3) * 0.28
        : isFringe
          ? 0.95 + ((h >> 22) % 2) * 0.32
          : 1.15 + ((h >> 22) % 3) * 0.26;
      const stretch = 1.08 + dropFrac * (isFringe ? 0.24 : 0.72);
      ctx.fillRect(gx - sz * 0.5, gy - sz * 0.5, sz, sz * stretch);
    }
    ctx.globalAlpha = 1;

    // Soft landing mound cushion + crisp granular cluster right where the waterfall meets the hopper mound
    ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${(0.34 * s).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(landX, landY + 0.5, botW * 0.68, Math.max(2.0, botW * 0.28), 0, 0, Math.PI * 2);
    ctx.fill();
    const impactCount = engine.reducedMotion ? 5 : 11;
    for (let k = 0; k < impactCount; k++) {
      const hk = Math.imul(seed ^ (k * 3266489917), 2246822519) >>> 0;
      const p = ((flowNowMs * 0.0085 + (hk % 1000) / 1000) % 1 + 1) % 1;
      const ox = ((((hk >> 8) % 100) / 50) - 1) * botW * 0.62;
      const oy = -Math.sin(p * Math.PI) * 1.8 + (((hk >> 16) % 100) / 50 - 1) * 1.4;
      const sz = 1.1 + ((hk >> 22) % 2) * 0.4;
      ctx.fillStyle = k % 3 === 0 ? '#FCFBF8' : k % 3 === 1 ? def.lightHex : def.hex;
      ctx.globalAlpha = Math.min(0.92, s * (0.95 - p * 0.35));
      ctx.fillRect(landX + ox - sz * 0.5, landY + oy - sz * 0.5, sz, sz);
    }
    ctx.globalAlpha = 1;
  }

  // 2. Crisp popped sand grains falling from the bottom basin lip along the curved stream into the open bed
  for (const pt of engine.particles) {
    const def = getColorDef(pt.color);
    const sx = sandInner.x + pt.sx * sandInner.w;
    const sy = sandInner.y + pt.sy * sandInner.h;

    const targetVeh = roadVehMap.get(pt.targetVehicleId);
    const tx = targetVeh
      ? getRoadVehicleHopperCenterX(layout, targetVeh) + pt.arcOffset
      : getRoadVehicleCenterX(layout, pt.fallbackTx);
    const ty = targetVeh
      ? getRoadVehicleCenterY(layout, targetVeh)
      : upperLaneY;

    // Keep flight tightly anchored to the gravity-curved vertical waterfall from actual drain mouth
    const rawT = Math.min(1, pt.t);
    const t = rawT * (0.28 + 0.72 * rawT);
    const clampedStartX = Math.max(tx - 30, Math.min(tx + 30, sx));
    const ctrlX = clampedStartX * 0.72 + tx * 0.28;
    const omt = 1 - t;
    const px =
      omt * omt * clampedStartX +
      2 * omt * t * ctrlX +
      t * t * tx +
      pt.arcOffset * Math.sin(rawT * Math.PI);
    const py = sy + (ty - sy) * t;

    const r = clampByte(def.rgb[0] + Math.round(pt.shadeDelta * 1.02));
    const g = clampByte(def.rgb[1] + Math.round(pt.shadeDelta * 0.96));
    const b = clampByte(def.rgb[2] + Math.round(pt.shadeDelta * 0.88));
    const alpha = rawT > 0.84 ? (1 - rawT) / 0.16 : 1;

    ctx.globalAlpha = Math.max(0, alpha);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(px - pt.size * 0.5, py - pt.size * 0.5, pt.size, pt.size * (1.15 + t * 0.65));
  }
  ctx.globalAlpha = 1;

  // 3. Tiny landing splash grains bouncing inside active hoppers
  for (const sp of engine.hopperSplashes) {
    const targetVeh = roadVehMap.get(sp.vehicleId);
    if (!targetVeh) continue;
    const def = getColorDef(sp.color);
    const hx = getRoadVehicleHopperCenterX(layout, targetVeh) + sp.localX;
    const hy = getRoadVehicleCenterY(layout, targetVeh) + sp.localY;
    const alpha = Math.max(0, 1 - sp.age / sp.maxAge);

    const r = clampByte(def.rgb[0] + sp.shadeDelta);
    const g = clampByte(def.rgb[1] + sp.shadeDelta);
    const b = clampByte(def.rgb[2] + sp.shadeDelta);
    ctx.globalAlpha = alpha * 0.94;
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(hx - sp.size * 0.5, hy - sp.size * 0.5, sp.size, sp.size);
  }
  ctx.globalAlpha = 1;
}

export function drawCelebrationParticles(
  ctx: CanvasRenderingContext2D,
  layout: StageLayout,
  engine: GameEngine
): void {
  for (const cp of engine.celebrationParticles) {
    const def = getColorDef(cp.color);
    const alpha = Math.max(0, 1 - cp.age / cp.maxAge);
    const x = cp.nx * layout.width;
    const y = cp.ny * layout.height;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(cp.rot);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = def.hex;
    ctx.fillRect(-cp.size * 0.5, -cp.size * 0.5, cp.size, cp.size);
    ctx.restore();
  }
}
