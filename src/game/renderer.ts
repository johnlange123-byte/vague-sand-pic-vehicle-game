import type { GameEngine } from './engine';
import { drawExitingVehicles, drawParkingLot, type LotAnimMaps } from './lotDraw';
import { getColorDef } from './palette';
import { buildOccupancyGrid, isRayClearInGrid } from './parkingLot';
import { drawCelebrationParticles, drawExhaustPuffs, drawSandPourStreams } from './pourFx';
import { createAsphaltPattern, drawRoadBadges, drawRoadPill, drawRoadZone } from './roadDraw';
import { renderSandPreview, writeMineralSandPixels } from './sandShader';
import {
  computeIosLotOverlayBounds,
  computeParkedVehicleOverlayBounds,
  computeRoadCellNorm,
  computeStageExitPads,
  computeStageLayout,
  getRoadHeightForCell,
  getRoadVehicleHopperCenterX,
  getVehicleCellGutter,
  hashBusId,
  type ParkedVehicleOverlayBounds,
  type Rect,
  roundRectPath,
  type StageLayout,
} from './stageLayout';
import type { Bus, RoadVehicle } from './types';

export { renderSandPreview };
export {
  computeIosLotOverlayBounds,
  computeParkedVehicleOverlayBounds,
  computeRoadCellNorm,
  computeStageExitPads,
  computeStageLayout,
  getRoadHeightForCell,
  getVehicleCellGutter,
  type ParkedVehicleOverlayBounds,
  type Rect,
  type StageLayout,
};

export interface RenderOptions {
  colorblindMarks?: boolean;
}

export class GameRenderer {
  private sandCanvas: HTMLCanvasElement;
  private sandCtx: CanvasRenderingContext2D;
  private sandCanvas2x: HTMLCanvasElement;
  private sandCtx2x: CanvasRenderingContext2D;
  private sandImgData: ImageData | null = null;
  private sand2xValid = false;
  private asphaltPattern: CanvasPattern | null = null;
  private lastLayout: StageLayout | null = null;
  private lastLayoutKey = '';
  private lastPathSig = '';
  private lastColorblindMarks = false;
  private animMaps: LotAnimMaps = {
    unblocked: new Map<string, boolean>(),
    bump: new Map<string, GameEngine['blockedBumps'][number]>(),
    nudge: new Map<string, GameEngine['blockerNudges'][number]>(),
    reveal: new Map<string, GameEngine['revealPops'][number]>(),
    unblock: new Map<string, GameEngine['unblockPulses'][number]>(),
    shuffle: new Map<string, GameEngine['shuffleTweens'][number]>(),
  };
  private roadVehMap = new Map<string, RoadVehicle>();

  constructor() {
    this.sandCanvas = document.createElement('canvas');
    const ctx = this.sandCanvas.getContext('2d');
    if (!ctx) throw new Error('Could not create offscreen 2D context');
    this.sandCtx = ctx;

    this.sandCanvas2x = document.createElement('canvas');
    const ctx2x = this.sandCanvas2x.getContext('2d');
    if (!ctx2x) throw new Error('Could not create 2x offscreen 2D context');
    this.sandCtx2x = ctx2x;
  }

  private getAsphaltPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    if (!this.asphaltPattern) {
      this.asphaltPattern = createAsphaltPattern(ctx);
    }
    return this.asphaltPattern;
  }

  private refreshUnblockedCache(engine: GameEngine): void {
    const buses = engine.parkedBuses;
    const { cols, rows } = engine.level.config;
    let sig = `${cols}x${rows}:${buses.length}:`;
    for (let i = 0; i < buses.length; i++) {
      const b = buses[i]!;
      sig += `${b.id}@${b.x},${b.y}${b.dir}|`;
    }
    if (sig === this.lastPathSig) return;
    this.lastPathSig = sig;
    this.animMaps.unblocked.clear();
    const grid = buildOccupancyGrid(buses, cols, rows);
    for (const bus of buses) {
      this.animMaps.unblocked.set(bus.id, isRayClearInGrid(bus, grid, cols, rows));
    }
  }

  getLayout(): StageLayout | null {
    return this.lastLayout;
  }

  setLayout(layout: StageLayout, layoutKey = ''): void {
    this.lastLayout = layout;
    this.lastLayoutKey = layoutKey;
  }

  hitTestExtraSlotPill(cssX: number, cssY: number): boolean {
    const r = this.lastLayout?.extraSlotBtnRect;
    const lotTop = this.lastLayout?.lotFrame.y ?? Infinity;
    if (!r) return false;
    // Generous horizontal/top padding clamped cleanly above lotFrame so top-row vehicle taps are never stolen
    const padX = 10;
    const padTop = 8;
    const maxY = Math.min(r.y + r.h + 4, lotTop - 1);
    return (
      cssX >= r.x - padX &&
      cssX <= r.x + r.w + padX &&
      cssY >= r.y - padTop &&
      cssY <= maxY
    );
  }

  hitTestParkedBus(engine: GameEngine, cssX: number, cssY: number): Bus | null {
    const layout = this.lastLayout;
    if (!layout) return null;

    const { lotGridOrigin, cellSize } = layout;
    const hitPad = 4;

    // Pass 1: exact cell-bounds hit so adjacent neighbors' touch padding never steals a direct tap
    for (const bus of engine.parkedBuses) {
      const vertical = bus.dir === 'N' || bus.dir === 'S';
      const bx = lotGridOrigin.x + bus.x * cellSize;
      const by = lotGridOrigin.y + bus.y * cellSize;
      const bw = (vertical ? 1 : bus.length) * cellSize;
      const bh = (vertical ? bus.length : 1) * cellSize;

      if (cssX >= bx && cssX <= bx + bw && cssY >= by && cssY <= by + bh) {
        return bus;
      }
    }

    // Pass 2: forgiving outer-gutter fallback, picking the nearest vehicle bounding-box point
    let best: Bus | null = null;
    let bestDistSq = Infinity;
    for (const bus of engine.parkedBuses) {
      const vertical = bus.dir === 'N' || bus.dir === 'S';
      const bx = lotGridOrigin.x + bus.x * cellSize;
      const by = lotGridOrigin.y + bus.y * cellSize;
      const bw = (vertical ? 1 : bus.length) * cellSize;
      const bh = (vertical ? bus.length : 1) * cellSize;

      if (
        cssX >= bx - hitPad &&
        cssX <= bx + bw + hitPad &&
        cssY >= by - hitPad &&
        cssY <= by + bh + hitPad
      ) {
        const nx = Math.max(bx, Math.min(cssX, bx + bw));
        const ny = Math.max(by, Math.min(cssY, by + bh));
        const dSq = (cssX - nx) * (cssX - nx) + (cssY - ny) * (cssY - ny);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = bus;
        }
      }
    }
    return best;
  }

  render(
    ctx: CanvasRenderingContext2D,
    cssW: number,
    cssH: number,
    dpr: number,
    engine: GameEngine,
    nowMs: number,
    options?: RenderOptions
  ): void {
    const colorblindMarks = Boolean(options?.colorblindMarks);
    const canAddSlot = engine.canAddExtraSlot();
    const { cols, rows } = engine.level.config;
    const sw = engine.level.width;
    const sh = engine.level.height;
    const layoutKey = `${cssW}|${cssH}|${cols}|${rows}|${canAddSlot ? 1 : 0}|${sw}|${sh}`;
    let layout = this.lastLayout;
    if (!layout || this.lastLayoutKey !== layoutKey) {
      layout = computeStageLayout(cssW, cssH, cols, rows, canAddSlot, sw, sh);
      this.lastLayout = layout;
      this.lastLayoutKey = layoutKey;
    }

    // Index active animations & road vehicles once per frame (replaces O(N*M) .find() scans)
    this.animMaps.bump.clear();
    for (const b of engine.blockedBumps) this.animMaps.bump.set(b.busId, b);
    this.animMaps.nudge.clear();
    for (const n of engine.blockerNudges) this.animMaps.nudge.set(n.busId, n);
    this.animMaps.reveal.clear();
    for (const r of engine.revealPops) this.animMaps.reveal.set(r.busId, r);
    this.animMaps.unblock.clear();
    for (const u of engine.unblockPulses) this.animMaps.unblock.set(u.busId, u);
    this.animMaps.shuffle.clear();
    for (const s of engine.shuffleTweens) this.animMaps.shuffle.set(s.busId, s);
    this.roadVehMap.clear();
    for (const rv of engine.roadVehicles) this.roadVehMap.set(rv.id, rv);

    this.refreshUnblockedCache(engine);

    const cbChanged = colorblindMarks !== this.lastColorblindMarks;
    this.lastColorblindMarks = colorblindMarks;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    this.drawSandBasin(ctx, layout, engine, dpr, colorblindMarks, cbChanged);
    drawRoadZone(ctx, layout, engine, nowMs, colorblindMarks, this.getAsphaltPattern(ctx));
    drawParkingLot(ctx, layout, engine, nowMs, colorblindMarks, this.animMaps);
    drawExhaustPuffs(ctx, layout, engine);
    drawExitingVehicles(ctx, layout, engine, colorblindMarks);
    drawSandPourStreams(ctx, layout, engine, this.roadVehMap);
    drawRoadBadges(ctx, layout, engine, colorblindMarks);
    drawCelebrationParticles(ctx, layout, engine);
    drawRoadPill(ctx, layout, engine);

    ctx.restore();
  }

  private drawSandBasin(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine,
    dpr: number,
    colorblindMarks: boolean,
    forceSandRedraw: boolean
  ): void {
    const { sandFrame, sandInner, cellSize, gutter } = layout;

    // Subtle grounded contact shadow beneath the sand basin frame
    roundRectPath(ctx, sandFrame.x, sandFrame.y + 1.5, sandFrame.w, sandFrame.h, 16);
    ctx.fillStyle = 'rgba(31, 28, 24, 0.075)';
    ctx.fill();

    roundRectPath(ctx, sandFrame.x, sandFrame.y, sandFrame.w, sandFrame.h, 16);
    ctx.fillStyle = '#E5DFD3';
    ctx.fill();
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.15)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Whisper sunlit top bevel on the outer frame
    ctx.fillStyle = 'rgba(255, 253, 248, 0.55)';
    ctx.fillRect(sandFrame.x + 14, sandFrame.y + 1, sandFrame.w - 28, 1);

    // Subtle tabletop-box brass registration pins in outer frame corners
    const pinInset = 6.5;
    for (const [px, py] of [
      [sandFrame.x + pinInset, sandFrame.y + pinInset],
      [sandFrame.x + sandFrame.w - pinInset, sandFrame.y + pinInset],
      [sandFrame.x + pinInset, sandFrame.y + sandFrame.h - pinInset],
      [sandFrame.x + sandFrame.w - pinInset, sandFrame.y + sandFrame.h - pinInset],
    ] as const) {
      ctx.fillStyle = 'rgba(138, 106, 62, 0.34)';
      ctx.beginPath();
      ctx.arc(px, py, 1.35, 0, Math.PI * 2);
      ctx.fill();
    }

    // Recessed bezel surround + whisper specular bottom rim
    roundRectPath(ctx, sandInner.x - 2, sandInner.y - 2, sandInner.w + 4, sandInner.h + 4, 10);
    ctx.fillStyle = '#C8C0B1';
    ctx.fill();
    ctx.fillStyle = 'rgba(252, 251, 248, 0.52)';
    ctx.fillRect(sandInner.x + 8, sandInner.y + sandInner.h + 1, sandInner.w - 16, 1);

    // Subtle brass/terracotta drain-gate teeth along the bottom lip beneath the sand frame
    const lipBarY = sandFrame.y + sandFrame.h - 2.5;
    ctx.fillStyle = 'rgba(146, 98, 68, 0.28)';
    for (let tx = sandInner.x + 12; tx < sandInner.x + sandInner.w - 12; tx += 14) {
      ctx.fillRect(tx, lipBarY, 5, 2);
    }

    const sw = engine.sand.width;
    const sh = engine.sand.height;
    const needsResize =
      !this.sandImgData ||
      this.sandCanvas.width !== sw ||
      this.sandCanvas.height !== sh;
    if (needsResize) {
      this.sandCanvas.width = sw;
      this.sandCanvas.height = sh;
      this.sandCanvas2x.width = sw * 2;
      this.sandCanvas2x.height = sh * 2;
      this.sandImgData = this.sandCtx.createImageData(sw, sh);
      this.sand2xValid = false;
    }

    const useUpscale2x = sandInner.w * dpr > sw;
    if (needsResize || forceSandRedraw || engine.sand.renderDirty) {
      writeMineralSandPixels(
        this.sandImgData!.data,
        engine.sand.cells,
        engine.sand.shade,
        sw,
        sh,
        colorblindMarks
      );
      this.sandCtx.putImageData(this.sandImgData!, 0, 0);
      this.sand2xValid = false;
      engine.sand.renderDirty = false;
    }
    if (useUpscale2x && !this.sand2xValid) {
      this.sandCtx2x.imageSmoothingEnabled = false;
      this.sandCtx2x.drawImage(this.sandCanvas, 0, 0, sw * 2, sh * 2);
      this.sand2xValid = true;
    }

    ctx.save();
    roundRectPath(ctx, sandInner.x, sandInner.y, sandInner.w, sandInner.h, 8);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // Use 1x direct source when downscaling on narrower phones to avoid unnecessary 2x resample shimmer
    ctx.drawImage(
      useUpscale2x ? this.sandCanvas2x : this.sandCanvas,
      sandInner.x,
      sandInner.y,
      sandInner.w,
      sandInner.h
    );

    // Soft recessed glass-frame depth shadow at top + whisper-soft warm rim along bottom bezel + side sheen
    const topAo = ctx.createLinearGradient(0, sandInner.y, 0, sandInner.y + 8);
    topAo.addColorStop(0, 'rgba(31, 28, 24, 0.18)');
    topAo.addColorStop(0.5, 'rgba(31, 28, 24, 0.06)');
    topAo.addColorStop(1, 'rgba(31, 28, 24, 0)');
    ctx.fillStyle = topAo;
    ctx.fillRect(sandInner.x, sandInner.y, sandInner.w, 8);
    ctx.fillStyle = 'rgba(252, 251, 248, 0.14)';
    ctx.fillRect(sandInner.x + 2, sandInner.y + 4, 2, sandInner.h - 8);
    const botAo = ctx.createLinearGradient(0, sandInner.y + sandInner.h - 4, 0, sandInner.y + sandInner.h);
    botAo.addColorStop(0, 'rgba(31, 28, 24, 0)');
    botAo.addColorStop(1, 'rgba(31, 28, 24, 0.10)');
    ctx.fillStyle = botAo;
    ctx.fillRect(sandInner.x, sandInner.y + sandInner.h - 4, sandInner.w, 4);

    // Subtle in-basin hourglass pull convergence right above actively pulling vehicles
    const flowNowMs = engine.getSimTimeMs();
    const localW = Math.max(10, cellSize - gutter);
    const lipY = sandInner.y + sandInner.h;
    for (const rv of engine.roadVehicles) {
      if (rv.completed || rv.pourStrength <= 0.05) continue;
      const s = rv.pourStrength;
      const def = getColorDef(rv.bus.color);
      const rawHopperX = getRoadVehicleHopperCenterX(layout, rv);
      const pourX = Math.max(
        sandInner.x + 6,
        Math.min(sandInner.x + sandInner.w - 6, rawHopperX + rv.pourOffsetX * sandInner.w)
      );
      const mouthW = Math.min(13.5, Math.max(6.8, localW * 0.44)) * (0.65 + 0.35 * s);
      const funnelR = mouthW * 0.95;

      // Soft recessed funnel dimple strictly at the bottom lip throat
      const dimple = ctx.createRadialGradient(pourX, lipY, 0.5, pourX, lipY - 1, funnelR);
      dimple.addColorStop(0, `rgba(31, 28, 24, ${(0.22 * s).toFixed(3)})`);
      dimple.addColorStop(0.55, `rgba(31, 28, 24, ${(0.08 * s).toFixed(3)})`);
      dimple.addColorStop(1, 'rgba(31, 28, 24, 0)');
      ctx.fillStyle = dimple;
      ctx.fillRect(pourX - funnelR, lipY - funnelR, funnelR * 2, funnelR);

      // Animated mineral grains converging strictly within the matching-color drain lip throat
      if (!engine.reducedMotion) {
        const seed = hashBusId(rv.bus.id) ^ 0x9e3779b9;
        const count = 18;
        for (let i = 0; i < count; i++) {
          const h = Math.imul(seed ^ (i * 2246822519), 3266489917) >>> 0;
          const phase = ((flowNowMs * 0.0062 + (h % 1000) / 1000) % 1 + 1) % 1;
          const ease = phase * phase;
          const sideFrac = ((h >> 10) % 100) / 50 - 1;
          const startSpread = mouthW * 0.95 * sideFrac;
          const endSpread = mouthW * 0.28 * sideFrac;
          const gx = pourX + startSpread + (endSpread - startSpread) * ease;
          const gy = lipY - (1 - ease) * (mouthW * 0.72 + ((h >> 18) % 3));
          const tone = (h >> 22) % 3;
          ctx.fillStyle = tone === 0 ? def.lightHex : tone === 1 ? def.darkHex : def.hex;
          ctx.globalAlpha = Math.min(0.85, s * Math.sin(phase * Math.PI) * 0.9);
          const sz = 1.05 + ((h >> 25) % 2) * 0.4;
          ctx.fillRect(gx - sz * 0.5, gy - sz * 0.5, sz, sz);
        }
        ctx.globalAlpha = 1;
      }
    }

    if (engine.winFlashTimer > 0 && !engine.reducedMotion) {
      const p = 1 - engine.winFlashTimer / 0.55;
      const sweepX = sandInner.x - sandInner.w * 0.35 + p * sandInner.w * 1.7;
      const grad = ctx.createLinearGradient(sweepX - 42, sandInner.y, sweepX + 42, sandInner.y + sandInner.h);
      grad.addColorStop(0, 'rgba(252, 251, 248, 0)');
      grad.addColorStop(0.5, `rgba(252, 251, 248, ${(0.34 * (1 - p * 0.4)).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(252, 251, 248, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(sandInner.x, sandInner.y, sandInner.w, sandInner.h);
    }
    ctx.restore();
  }
}
