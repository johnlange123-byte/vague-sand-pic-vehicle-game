import { type GameEngine, getHopperBackFraction } from './engine';
import {
  type ExitPads,
  sampleExitPose,
} from './exitKinematics';
import { clampByte, getColorDef, PALETTE } from './palette';
import { checkBusPath } from './parkingLot';
import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from './sandGrid';
import type { Bus, Dir, RoadVehicle } from './types';

const PALETTE_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  ...PALETTE.map((p) => p.rgb),
];

function hashBusId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

function writeMineralSandPixels(
  data: Uint8ClampedArray,
  cells: Uint8Array,
  shade: Int8Array,
  sw: number,
  sh: number
): void {
  const sw2 = sw * 2;
  const sw3 = sw * 3;
  const sw4 = sw * 4;
  const sw5 = sw * 5;

  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    const yHash = Math.imul(y + 19, 668265263);
    const topAo = y < 5 ? -(5 - y) * 1.4 : 0;
    const botAo = y >= sh - 3 ? -(3 - (sh - 1 - y)) * 2 : 0;

    for (let x = 0; x < sw; x++) {
      const i = row + x;
      const p = i * 4;
      const c = cells[i]!;
      if (c === 0) {
        // Warm matte sand-box backing with subtle paper grain, inner bezel shadow, and sand-edge cast shadow
        const h = (Math.imul(Math.imul(x + 11, 374761393) ^ yHash, 1274126177) >>> 29) - 3; // -3..+4
        const sideAo =
          x < 4 ? -(4 - x) * 1.3 : x >= sw - 4 ? -(4 - (sw - 1 - x)) * 1.3 : 0;
        let castShadow = 0;
        if ((x > 0 && cells[i - 1] !== 0) || (y > 0 && cells[i - sw] !== 0)) {
          castShadow = -9;
        } else if (
          (x > 1 && cells[i - 2] !== 0) ||
          (x > 0 && y > 0 && cells[i - sw - 1] !== 0)
        ) {
          castShadow = -4;
        }
        const bgDelta = Math.round(h * 0.55 + topAo + sideAo + castShadow);
        const br = 236 + bgDelta;
        const bg = 231 + bgDelta;
        const bb = 220 + bgDelta;
        data[p] = br < 0 ? 0 : br > 255 ? 255 : br;
        data[p + 1] = bg < 0 ? 0 : bg > 255 ? 255 : bg;
        data[p + 2] = bb < 0 ? 0 : bb > 255 ? 255 : bb;
        data[p + 3] = 255;
      } else {
        const rgb = PALETTE_RGB[c] ?? PALETTE_RGB[1]!;
        const s = shade[i] ?? 0;

        // Restrict sunlit dune-slope relief strictly to open sky (3+ empty rows above) so internal avalanches never flash
        let crest = 0;
        if (y > 2 && cells[i - sw] === 0 && cells[i - sw2] === 0 && cells[i - sw3] === 0) {
          const airUL = x > 1 && cells[i - sw - 1] === 0 && cells[i - sw2 - 1] === 0;
          const airUR = x < sw - 2 && cells[i - sw + 1] === 0 && cells[i - sw2 + 1] === 0;
          crest = airUL && !airUR ? 17 : !airUL && airUR ? -5 : 11;
        } else if (
          y > 3 &&
          cells[i - sw] !== 0 &&
          cells[i - sw2] === 0 &&
          cells[i - sw3] === 0 &&
          cells[i - sw4] === 0
        ) {
          const airUL = x > 1 && cells[i - sw2 - 1] === 0;
          const airUR = x < sw - 2 && cells[i - sw2 + 1] === 0;
          crest = !airUL && airUR ? -2 : 6;
        } else if (
          y > 4 &&
          cells[i - sw] !== 0 &&
          cells[i - sw2] !== 0 &&
          cells[i - sw3] === 0 &&
          cells[i - sw4] === 0 &&
          cells[i - sw5] === 0
        ) {
          crest = 2;
        }

        const edgeAo =
          botAo +
          (x < 3 ? -(3 - x) * 2 : x >= sw - 3 ? -(3 - (sw - 1 - x)) * 2 : 0);
        const delta = s + crest + edgeAo;

        let r: number;
        let g: number;
        let b: number;
        if (delta >= 0) {
          r = rgb[0] + Math.round(delta * 1.04);
          g = rgb[1] + Math.round(delta * 0.96);
          b = rgb[2] + Math.round(delta * 0.80);
        } else {
          r = rgb[0] + Math.round(delta * 0.88);
          g = rgb[1] + Math.round(delta * 0.93);
          b = rgb[2] + Math.round(delta * 1.02);
        }
        data[p] = r < 0 ? 0 : r > 255 ? 255 : r;
        data[p + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
        data[p + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
        data[p + 3] = 255;
      }
    }
  }
}

/**
 * Renders a mineral-shaded 320x248 sand preview onto a canvas (used by Home Menu & Photo preview).
 */
export function renderSandPreview(
  canvas: HTMLCanvasElement,
  cells: Uint8Array,
  width: number,
  height: number,
  seed = 1337
): void {
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) return;

  const grid = new SandGrid(width, height, cells, seed);
  const img = srcCtx.createImageData(width, height);
  writeMineralSandPixels(img.data, cells, grid.shade, width, height);
  srcCtx.putImageData(img, 0, 0);

  // 2x crisp pre-scale so browser downscaling stays razor-crisp with zero dropped rows
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(srcCanvas, 0, 0, width * 2, height * 2);
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StageLayout {
  width: number;
  height: number;
  sandFrame: Rect;
  sandInner: Rect;
  roadZone: Rect;
  roadPillRect: Rect;
  extraSlotBtnRect: Rect | null;
  lotFrame: Rect;
  lotGridOrigin: { x: number; y: number };
  cellSize: number;
  gutter: number;
  roadCurbH: number;
  upperLaneY: number;
  lowerLaneY: number;
}

const MAX_CELL_SIZE = 34;
const MIN_CELL_SIZE = 12;
const ROAD_CURB_H = 4;

export function getVehicleCellGutter(cellSize: number): number {
  if (cellSize >= 30) return 5;
  if (cellSize >= 20) return 4;
  if (cellSize >= 15) return 3;
  return 2;
}

export function getRoadHeightForCell(cellSize: number): number {
  const vehThick = Math.max(10, cellSize - getVehicleCellGutter(cellSize));
  const laneH = vehThick + 6; // 3px clearance to curb and 3px to center lane divider
  return Math.max(48, ROAD_CURB_H * 2 + laneH * 2);
}

export function computeStageExitPads(
  layout: StageLayout,
  cols: number,
  rows: number
): ExitPads {
  const { cellSize, gutter, lotGridOrigin, width, height, roadZone } = layout;
  const localW = Math.max(10, cellSize - gutter);
  const gridRight = lotGridOrigin.x + cols * cellSize;
  const gridBottom = lotGridOrigin.y + rows * cellSize;

  // Extra 2.1 cells guarantees even a 3-cell bus clears the screen edge cleanly
  const left = Math.max(2.0, lotGridOrigin.x / cellSize + 2.1);
  const right = Math.max(2.0, (width - gridRight) / cellSize + 2.1);
  const bottom = Math.max(2.0, (height - gridBottom) / cellSize + 2.1);

  // Keep 'N' top-apron path strictly below the road curb so turning vehicles never clip asphalt
  const minSafeApronCy = roadZone.y + roadZone.h + localW * 0.5 + 2;
  const apronGy = Math.max(-0.34, (minSafeApronCy - lotGridOrigin.y) / cellSize);

  return { left, right, bottom, apronGy };
}

export function computeStageLayout(
  cssW: number,
  cssH: number,
  cols: number,
  rows: number,
  canAddSlot: boolean,
  sandWidth = SAND_WIDTH,
  sandHeight = SAND_HEIGHT
): StageLayout {
  const padX = cssW < 360 ? 6 : 10;
  const topPad = 4;
  const bottomPad = 4;
  const usableW = Math.max(240, cssW - padX * 2);
  const usableH = Math.max(340, cssH - topPad - bottomPad);

  const gapAfterSand = 5;
  const gapAfterRoad = 18; // Gives the N/5 pill clean breathing room off the passing lane
  const lotMarginX = 6;
  const lotMarginY = 6;
  const sandAspect = sandWidth / sandHeight;
  const innerPad = 4;

  // Ideal sand frame fills available width cleanly up to 42.5% of stage height
  const maxAspectSandH = Math.round((usableW - innerPad * 2) / sandAspect + innerPad * 2);
  const idealSandH = Math.round(Math.min(usableH * 0.425, maxAspectSandH));
  const minSandH = Math.max(118, Math.round(Math.min(idealSandH, usableH * 0.32)));

  const maxCellW = Math.floor((usableW - lotMarginX * 2) / cols);
  const upperCell = Math.max(MIN_CELL_SIZE, Math.min(MAX_CELL_SIZE, maxCellW));

  const findBestCellForSandH = (targetSandH: number): number => {
    const availForRoadAndLot = usableH - targetSandH - gapAfterSand - gapAfterRoad;
    for (let c = upperCell; c >= MIN_CELL_SIZE; c--) {
      const roadH = getRoadHeightForCell(c);
      const neededLotH = rows * c + lotMarginY * 2;
      if (roadH + neededLotH <= availForRoadAndLot) {
        return c;
      }
    }
    return MIN_CELL_SIZE;
  };

  let sandH = idealSandH;
  let cellSize = findBestCellForSandH(sandH);

  // On short mobile screens with dense lots, gently trim sand height so vehicles stay tappable
  const comfyTarget = Math.min(18, upperCell);
  if (cellSize < comfyTarget && minSandH < idealSandH) {
    const boostedCell = findBestCellForSandH(minSandH);
    if (boostedCell > cellSize) {
      cellSize = Math.min(comfyTarget, boostedCell);
      const minNeeded =
        getRoadHeightForCell(cellSize) + rows * cellSize + lotMarginY * 2 + gapAfterSand + gapAfterRoad;
      sandH = Math.max(minSandH, Math.min(idealSandH, usableH - minNeeded));
    }
  }

  const gutter = getVehicleCellGutter(cellSize);
  const roadH = getRoadHeightForCell(cellSize);
  const lotH = Math.max(rows * cellSize + lotMarginY * 2, usableH - sandH - roadH - gapAfterSand - gapAfterRoad);

  // If ultra-tiny viewport still exceeds usableH, trim sandH slightly to avoid vertical overflow
  const overflow = sandH + gapAfterSand + roadH + gapAfterRoad + lotH - usableH;
  if (overflow > 0) {
    sandH = Math.max(96, sandH - overflow);
  }

  const sandFrame: Rect = { x: padX, y: topPad, w: usableW, h: sandH };
  const availInnerW = sandFrame.w - innerPad * 2;
  const availInnerH = Math.max(60, sandFrame.h - innerPad * 2);
  let innerW = availInnerW;
  let innerH = Math.round(innerW / sandAspect);
  if (innerH > availInnerH) {
    innerH = availInnerH;
    innerW = Math.round(innerH * sandAspect);
  }
  if (
    sandWidth <= 200 &&
    availInnerW >= sandWidth * 2 &&
    availInnerH >= sandHeight * 2 &&
    availInnerW - sandWidth * 2 <= 16
  ) {
    innerW = sandWidth * 2;
    innerH = sandHeight * 2;
  }
  const sandInner: Rect = {
    x: Math.round(sandFrame.x + (sandFrame.w - innerW) * 0.5),
    y: Math.round(sandFrame.y + (sandFrame.h - innerH) * 0.5),
    w: innerW,
    h: innerH,
  };

  const roadZone: Rect = {
    x: 0,
    y: sandFrame.y + sandFrame.h + gapAfterSand,
    w: cssW,
    h: roadH,
  };

  const asphaltH = roadH - ROAD_CURB_H * 2;
  const upperLaneY = roadZone.y + ROAD_CURB_H + asphaltH * 0.25;
  const lowerLaneY = roadZone.y + ROAD_CURB_H + asphaltH * 0.75;

  const pillW = canAddSlot ? 78 : 54;
  const pillH = 20;
  // Rest cleanly along the lower curb edge so it never covers passing-lane vehicles
  const roadPillRect: Rect = {
    x: Math.round(cssW * 0.5 - pillW * 0.5),
    y: roadZone.y + roadZone.h - 3,
    w: pillW,
    h: pillH,
  };

  const extraSlotBtnRect: Rect | null = canAddSlot
    ? {
        x: roadPillRect.x + roadPillRect.w - 20,
        y: roadPillRect.y + 1,
        w: 18,
        h: 18,
      }
    : null;

  const lotFrame: Rect = {
    x: padX,
    y: roadZone.y + roadZone.h + gapAfterRoad,
    w: usableW,
    h: Math.max(rows * cellSize + lotMarginY * 2, usableH - (roadZone.y + roadZone.h + gapAfterRoad - topPad)),
  };

  const gridW = cellSize * cols;
  const gridH = cellSize * rows;
  const lotGridOrigin = {
    x: Math.round(lotFrame.x + (lotFrame.w - gridW) * 0.5),
    y: Math.round(lotFrame.y + (lotFrame.h - gridH) * 0.5),
  };

  return {
    width: cssW,
    height: cssH,
    sandFrame,
    sandInner,
    roadZone,
    roadPillRect,
    extraSlotBtnRect,
    lotFrame,
    lotGridOrigin,
    cellSize,
    gutter,
    roadCurbH: ROAD_CURB_H,
    upperLaneY,
    lowerLaneY,
  };
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function dirToAngle(dir: Dir): number {
  switch (dir) {
    case 'N':
      return 0;
    case 'E':
      return Math.PI * 0.5;
    case 'S':
      return Math.PI;
    case 'W':
      return -Math.PI * 0.5;
  }
}

export class GameRenderer {
  private sandCanvas: HTMLCanvasElement;
  private sandCtx: CanvasRenderingContext2D;
  private sandCanvas2x: HTMLCanvasElement;
  private sandCtx2x: CanvasRenderingContext2D;
  private sandImgData: ImageData | null = null;
  private lastLayout: StageLayout | null = null;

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

  getLayout(): StageLayout | null {
    return this.lastLayout;
  }

  hitTestExtraSlotPill(cssX: number, cssY: number): boolean {
    const r = this.lastLayout?.extraSlotBtnRect;
    if (!r) return false;
    const pad = 6;
    return (
      cssX >= r.x - pad &&
      cssX <= r.x + r.w + pad &&
      cssY >= r.y - pad &&
      cssY <= r.y + r.h + pad
    );
  }

  hitTestParkedBus(engine: GameEngine, cssX: number, cssY: number): Bus | null {
    const layout = this.lastLayout;
    if (!layout) return null;

    const { lotGridOrigin, cellSize } = layout;
    const hitPad = 4;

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
        return bus;
      }
    }
    return null;
  }

  private getRoadVehicleCenterX(layout: StageLayout, roadX: number): number {
    return layout.sandInner.x + roadX * layout.sandInner.w;
  }

  private getRoadVehicleCenterY(layout: StageLayout, rv: RoadVehicle): number {
    const p = rv.laneProgress;
    const smoothLane = p * p * (3 - 2 * p);
    return layout.upperLaneY + (layout.lowerLaneY - layout.upperLaneY) * smoothLane;
  }

  render(
    ctx: CanvasRenderingContext2D,
    cssW: number,
    cssH: number,
    dpr: number,
    engine: GameEngine,
    nowMs: number
  ): void {
    const canAddSlot = engine.canAddExtraSlot();
    const layout = computeStageLayout(
      cssW,
      cssH,
      engine.level.config.cols,
      engine.level.config.rows,
      canAddSlot,
      engine.level.width,
      engine.level.height
    );
    this.lastLayout = layout;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    this.drawSandBasin(ctx, layout, engine, nowMs);
    this.drawRoadZone(ctx, layout, engine, nowMs);
    this.drawParkingLot(ctx, layout, engine, nowMs);
    this.drawExhaustPuffs(ctx, layout, engine);
    this.drawExitingVehicles(ctx, layout, engine);
    this.drawSandPourStreams(ctx, layout, engine, nowMs);
    this.drawRoadBadges(ctx, layout, engine);
    this.drawCelebrationParticles(ctx, layout, engine);
    this.drawRoadPill(ctx, layout, engine);

    ctx.restore();
  }

  private drawSandBasin(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine,
    nowMs: number
  ): void {
    const { sandFrame, sandInner, cellSize, gutter } = layout;

    roundRectPath(ctx, sandFrame.x, sandFrame.y, sandFrame.w, sandFrame.h, 16);
    ctx.fillStyle = '#E5DFD3';
    ctx.fill();
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();

    roundRectPath(ctx, sandInner.x - 2, sandInner.y - 2, sandInner.w + 4, sandInner.h + 4, 10);
    ctx.fillStyle = '#ECE7DC';
    ctx.fill();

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
    }

    if (needsResize || engine.sand.renderDirty) {
      writeMineralSandPixels(
        this.sandImgData!.data,
        engine.sand.cells,
        engine.sand.shade,
        sw,
        sh
      );
      this.sandCtx.putImageData(this.sandImgData!, 0, 0);
      // 2x nearest pre-scale eliminates non-integer row/column stretch shimmer while preserving crisp sand grains
      this.sandCtx2x.imageSmoothingEnabled = false;
      this.sandCtx2x.drawImage(this.sandCanvas, 0, 0, sw * 2, sh * 2);
      engine.sand.renderDirty = false;
    }

    ctx.save();
    roundRectPath(ctx, sandInner.x, sandInner.y, sandInner.w, sandInner.h, 8);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      this.sandCanvas2x,
      sandInner.x,
      sandInner.y,
      sandInner.w,
      sandInner.h
    );

    // Subtle recessed glass-frame depth shadow at top + whisper-soft warm rim along bottom bezel
    ctx.fillStyle = 'rgba(31, 28, 24, 0.08)';
    ctx.fillRect(sandInner.x, sandInner.y, sandInner.w, 4);
    ctx.fillStyle = 'rgba(31, 28, 24, 0.05)';
    ctx.fillRect(sandInner.x, sandInner.y + sandInner.h - 2, sandInner.w, 2);

    // Subtle in-basin hourglass pull convergence right above actively pulling vehicles
    const localW = Math.max(10, cellSize - gutter);
    const lipY = sandInner.y + sandInner.h;
    for (const rv of engine.roadVehicles) {
      if (rv.completed || rv.pourStrength <= 0.05) continue;
      const s = rv.pourStrength;
      const def = getColorDef(rv.bus.color);
      const rawHopperX = this.getRoadVehicleHopperCenterX(layout, rv);
      const pourX = Math.max(
        sandInner.x + 6,
        Math.min(sandInner.x + sandInner.w - 6, rawHopperX + rv.pourOffsetX * sandInner.w)
      );
      const mouthW = Math.min(9.5, Math.max(5.0, localW * 0.30)) * (0.65 + 0.35 * s);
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
        const count = 14;
        for (let i = 0; i < count; i++) {
          const h = Math.imul(seed ^ (i * 2246822519), 3266489917) >>> 0;
          const phase = ((nowMs * 0.0062 + (h % 1000) / 1000) % 1 + 1) % 1;
          const ease = phase * phase;
          const sideFrac = ((h >> 10) % 100) / 50 - 1;
          const startSpread = mouthW * 0.85 * sideFrac;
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

  private drawRoadZone(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine,
    nowMs: number
  ): void {
    const { roadZone, roadCurbH } = layout;

    // Warm concrete curbs
    ctx.fillStyle = '#C8C1B4';
    ctx.fillRect(roadZone.x, roadZone.y, roadZone.w, roadZone.h);

    // Sunlit matte asphalt surface
    ctx.fillStyle = '#7D7770';
    ctx.fillRect(
      roadZone.x,
      roadZone.y + roadCurbH,
      roadZone.w,
      roadZone.h - roadCurbH * 2
    );

    // Subtle top/bottom curb edge lines
    ctx.fillStyle = 'rgba(31, 28, 24, 0.14)';
    ctx.fillRect(roadZone.x, roadZone.y + roadCurbH, roadZone.w, 1);
    ctx.fillStyle = 'rgba(252, 251, 248, 0.20)';
    ctx.fillRect(roadZone.x, roadZone.y + roadZone.h - roadCurbH - 1, roadZone.w, 1);

    // Dashed lane divider separating sand-collection lane (top) and passing lane (bottom)
    ctx.strokeStyle = 'rgba(246, 243, 236, 0.72)';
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
      this.drawRoadVehicle(ctx, layout, rv, engine, nowMs);
    }

    ctx.restore();
  }

  private getRoadVehicleHopperCenterX(layout: StageLayout, rv: RoadVehicle): number {
    const vehLen = rv.bus.length * layout.cellSize - layout.gutter;
    const backShift = vehLen * 0.5 * getHopperBackFraction(rv.bus.kind);
    return this.getRoadVehicleCenterX(layout, rv.roadX) - backShift;
  }

  private drawRoadVehicle(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    rv: RoadVehicle,
    engine: GameEngine,
    nowMs: number
  ): void {
    const { cellSize, gutter } = layout;
    const cx = this.getRoadVehicleCenterX(layout, rv.roadX);
    let cy = this.getRoadVehicleCenterY(layout, rv);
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

    this.drawVehicleCentered(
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
      nowMs
    );
  }

  private drawRoadBadges(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine
  ): void {
    const { cellSize, gutter, roadZone } = layout;
    const localW = Math.max(10, cellSize - gutter);

    ctx.save();
    ctx.beginPath();
    ctx.rect(roadZone.x, roadZone.y - 2, roadZone.w, roadZone.h + 4);
    ctx.clip();

    for (const rv of engine.roadVehicles) {
      const cx = this.getRoadVehicleCenterX(layout, rv.roadX);
      const cy = this.getRoadVehicleCenterY(layout, rv);
      const fillRatio = Math.max(
        0,
        Math.min(1, rv.displayFilled / Math.max(1, rv.bus.capacity))
      );

      const vehLen = rv.bus.length * cellSize - gutter;
      const vehThick = localW;
      const pct = rv.completed ? 100 : Math.min(99, Math.round(fillRatio * 100));
      const badgeH = Math.max(10.5, Math.min(13.5, Math.round(vehThick * 0.50)));
      const badgeW = rv.completed
        ? Math.max(15, Math.round(badgeH * 1.45))
        : Math.max(21, Math.min(Math.round(vehLen * 0.60), Math.round(badgeH * 2.10)));
      const badgeScale =
        rv.completePopTimer > 0
          ? 1 + Math.sin((rv.completePopTimer / 0.30) * Math.PI) * 0.22
          : 1;
      const badgeOffsetX = -vehLen * 0.5 * getHopperBackFraction(rv.bus.kind);

      ctx.save();
      ctx.translate(cx + badgeOffsetX, cy);
      ctx.scale(badgeScale, badgeScale);
      roundRectPath(ctx, -badgeW * 0.5, -badgeH * 0.5, badgeW, badgeH, badgeH * 0.5);
      ctx.fillStyle = rv.completed ? '#2F9E66' : 'rgba(31, 28, 24, 0.80)';
      ctx.fill();
      ctx.strokeStyle = rv.completed
        ? 'rgba(252, 251, 248, 0.45)'
        : 'rgba(252, 251, 248, 0.26)';
      ctx.lineWidth = 0.85;
      ctx.stroke();

      if (rv.completed) {
        const s = badgeH / 14;
        ctx.strokeStyle = '#FCFBF8';
        ctx.lineWidth = Math.max(1.6, 2 * s);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-4.0 * s, 0.2 * s);
        ctx.lineTo(-0.9 * s, 3.1 * s);
        ctx.lineTo(4.4 * s, -2.7 * s);
        ctx.stroke();
      } else {
        const fontPx = Math.max(7.8, Math.min(9.8, Number((badgeH * 0.68).toFixed(1))));
        ctx.fillStyle = '#FCFBF8';
        ctx.font = `600 ${fontPx}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${pct}%`, 0, 0.5);
      }
      ctx.restore();
    }

    // Crisp double-ring emerald completion flash when vehicles reach 100%
    for (const cf of engine.completionFlashes) {
      const p = Math.min(1, cf.elapsed / cf.duration);
      const fx = this.getRoadVehicleCenterX(layout, cf.roadX);
      const smoothLane = cf.laneProgress * cf.laneProgress * (3 - 2 * cf.laneProgress);
      const fy = layout.upperLaneY + (layout.lowerLaneY - layout.upperLaneY) * smoothLane;
      const radius = 8 + p * 16;
      const alpha = Math.max(0, 1 - p);

      ctx.save();
      ctx.strokeStyle = '#2F9E66';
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

  private drawRoadPill(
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

    roundRectPath(ctx, roadPillRect.x, roadPillRect.y, roadPillRect.w, roadPillRect.h, 10);
    ctx.fillStyle = '#FCFBF8';
    ctx.fill();
    ctx.strokeStyle =
      engine.roadPillShakeTimer > 0 || active >= max ? '#C85A32' : 'rgba(31, 28, 24, 0.16)';
    ctx.lineWidth = engine.roadPillShakeTimer > 0 ? 1.5 : 1;
    ctx.stroke();

    const textCenterX = extraSlotBtnRect
      ? roadPillRect.x + (roadPillRect.w - 20) * 0.5
      : roadPillRect.x + roadPillRect.w * 0.5;

    ctx.fillStyle = active >= max ? '#C85A32' : '#1F1C18';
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
        9
      );
      ctx.fillStyle = '#2F9E66';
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

  private drawParkingLot(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine,
    nowMs: number
  ): void {
    const { lotFrame, lotGridOrigin, cellSize, gutter } = layout;
    const { cols, rows } = engine.level.config;

    roundRectPath(ctx, lotFrame.x, lotFrame.y, lotFrame.w, lotFrame.h, 16);
    ctx.fillStyle = '#DDD6C8';
    ctx.fill();
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.10)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(31, 28, 24, 0.08)';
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

    if (engine.liftMode) {
      ctx.fillStyle = '#C85A32';
      ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        'Tap any vehicle to lift it onto the road',
        lotFrame.x + lotFrame.w * 0.5,
        lotFrame.y + 10
      );
    }

    const liftPulse = engine.liftMode ? 0.65 + 0.35 * Math.sin(nowMs * 0.006) : 0;
    const localW = Math.max(10, cellSize - gutter);

    for (const bus of engine.parkedBuses) {
      const vertical = bus.dir === 'N' || bus.dir === 'S';
      let cx = lotGridOrigin.x + (bus.x + (vertical ? 0.5 : bus.length * 0.5)) * cellSize;
      let cy = lotGridOrigin.y + (bus.y + (vertical ? bus.length * 0.5 : 0.5)) * cellSize;

      // Crisp two-phase mechanical recoil on blocked tap + brake lights & dust flecks
      const bump = engine.blockedBumps.find((b) => b.busId === bus.id);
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
      const nudge = engine.blockerNudges.find((n) => n.busId === bus.id);
      if (nudge && nudge.elapsed > nudge.delay) {
        const p = Math.min(1, (nudge.elapsed - nudge.delay) / nudge.duration);
        const mag = 3.0 * Math.sin(p * Math.PI) * (1 - p * 0.35);
        if (nudge.dir === 'N') cy -= mag;
        else if (nudge.dir === 'S') cy += mag;
        else if (nudge.dir === 'W') cx -= mag;
        else cx += mag;
      }

      // Mystery ? reveal settle + tarp whisk-off
      const pop = engine.revealPops.find((r) => r.busId === bus.id);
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
      const unblock = engine.unblockPulses.find((u) => u.busId === bus.id);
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
      const shuffleTw = engine.shuffleTweens.find((s) => s.busId === bus.id);
      if (shuffleTw && shuffleTw.elapsed > shuffleTw.delay) {
        const p = Math.min(1, (shuffleTw.elapsed - shuffleTw.delay) / shuffleTw.duration);
        const wave = Math.sin(p * Math.PI);
        scale *= 1 + wave * 0.055;
        liftOffset = wave * 3.5;
        if (p < 0.5) {
          renderBus = { ...bus, color: shuffleTw.fromColor, kind: shuffleTw.fromKind };
        }
      }

      const path = checkBusPath(bus, engine.parkedBuses, cols, rows);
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

      this.drawVehicleCentered(
        ctx,
        cx,
        cy - liftOffset,
        localW,
        localH,
        dirToAngle(bus.dir),
        renderBus,
        path.unblocked,
        liftPulse,
        scale,
        liftOffset <= 0.2,
        undefined,
        0,
        tarpAlpha,
        unblockRimAlpha,
        brakeFlash,
        0,
        nowMs
      );
    }
  }

  /**
   * Draws a 100% top-down, wheel-free, 1:1 vehicle centered at (cx, cy) in canonical North-facing
   * dimensions (w = short side, h = length), rotated by `angle`.
   * Distinct silhouettes & roof/bed treatments distinguish `car`, `pickup`, and `bus`.
   */
  private drawVehicleCentered(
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
    nowMs = 0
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
    const glassFill = isCream ? 'rgba(42, 37, 31, 0.78)' : 'rgba(252, 251, 248, 0.88)';
    const rearGlassFill = isCream ? 'rgba(42, 37, 31, 0.55)' : 'rgba(252, 251, 248, 0.56)';
    const lampFill = isCream ? 'rgba(130, 114, 86, 0.55)' : 'rgba(252, 251, 248, 0.72)';

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.scale(scale, scale);

    // Subtle top-down ground contact shadow (strictly wheel-free)
    if (drawShadow) {
      roundRectPath(ctx, x, y + 2, vw, vh, radius);
      ctx.fillStyle = 'rgba(31, 28, 24, 0.18)';
      ctx.fill();
    }

    if (!fullyHidden) {
      // Main body shell
      roundRectPath(ctx, x, y, vw, vh, radius);
      ctx.fillStyle = def.hex;
      ctx.fill();
      ctx.strokeStyle = liftHighlight > 0 ? '#1F1C18' : def.darkHex;
      ctx.lineWidth = liftHighlight > 0 ? 1.8 : 1.3;
      ctx.stroke();

      // Subtle top-down front headlamp pips (+ launch flare)
      const lampW = Math.max(2.0, vw * 0.16);
      const lampH = Math.max(1.4, Math.min(2.4, vh * 0.04));
      const lampInset = Math.max(2.2, vw * 0.14);
      ctx.fillStyle = headlampBoost > 0.05 ? '#FFF9E8' : lampFill;
      roundRectPath(ctx, x + lampInset, y + 1.2, lampW, lampH, 1);
      ctx.fill();
      roundRectPath(ctx, x + vw - lampInset - lampW, y + 1.2, lampW, lampH, 1);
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
      if (brakeFlash > 0.05) {
        ctx.fillStyle = `rgba(220, 56, 48, ${Math.min(1, brakeFlash).toFixed(3)})`;
        roundRectPath(ctx, x + lampInset, y + vh - lampH - 1.0, lampW, lampH, 0.8);
        ctx.fill();
        roundRectPath(ctx, x + vw - lampInset - lampW, y + vh - lampH - 1.0, lampW, lampH, 0.8);
        ctx.fill();
      }

      if (isCar) {
        const wsPad = Math.max(2.5, Math.round(vw * 0.18));
        const wsTop = y + Math.max(4, vh * 0.17);
        const wsH = Math.max(3.8, vh * 0.13);

        // Front curved-feel windshield
        ctx.fillStyle = glassFill;
        roundRectPath(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 2.2);
        ctx.fill();

        if (onRoad) {
          const bedPad = Math.max(2.6, Math.round(vw * 0.17));
          const bedTop = wsTop + wsH + 2.5;
          const bedBot = y + vh - Math.max(4, vh * 0.12);
          this.drawHopperWell(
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
          // Cabin roof deck + distinct rear back-glass
          const roofTop = wsTop + wsH + 2;
          const rearGlassH = Math.max(3, vh * 0.10);
          const rearGlassTop = y + vh - Math.max(4.5, vh * 0.16) - rearGlassH;
          const roofH = Math.max(6, rearGlassTop - roofTop - 1.5);
          roundRectPath(ctx, x + wsPad, roofTop, vw - wsPad * 2, roofH, 3);
          ctx.fillStyle = def.lightHex;
          ctx.globalAlpha = unblocked ? 0.42 : 0.24;
          ctx.fill();
          ctx.globalAlpha = 1;

          ctx.fillStyle = rearGlassFill;
          roundRectPath(
            ctx,
            x + wsPad + 0.8,
            rearGlassTop,
            vw - (wsPad + 0.8) * 2,
            rearGlassH,
            1.8
          );
          ctx.fill();
        }
      } else if (isPickup) {
        const wsPad = Math.max(2.5, Math.round(vw * 0.16));
        const wsTop = y + Math.max(3.5, vh * 0.14);
        const wsH = Math.max(3.8, vh * 0.125);
        const cabBot = y + vh * 0.42;

        // Forward cab roof panel
        roundRectPath(
          ctx,
          x + wsPad * 0.85,
          wsTop + wsH + 1,
          vw - wsPad * 1.7,
          Math.max(4, cabBot - (wsTop + wsH + 1)),
          2
        );
        ctx.fillStyle = def.lightHex;
        ctx.globalAlpha = unblocked || onRoad ? 0.38 : 0.22;
        ctx.fill();
        ctx.globalAlpha = 1;

        // Cab windshield
        ctx.fillStyle = glassFill;
        roundRectPath(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 1.8);
        ctx.fill();

        // Thin rear cab window divider
        ctx.fillStyle = rearGlassFill;
        ctx.fillRect(x + wsPad + 1, cabBot - 1.6, vw - (wsPad + 1) * 2, 1.5);

        // Iconic open ribbed pickup cargo bed
        const bedPad = Math.max(2.6, Math.round(vw * 0.15));
        const bedTop = y + vh * 0.46;
        const bedBot = y + vh - 3.5;
        this.drawHopperWell(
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
      } else if (isBus) {
        const wsPad = Math.max(2.6, Math.round(vw * 0.14));
        const wsTop = y + 2.5;
        const wsH = Math.max(4.4, vh * 0.085);

        // Panoramic front coach windshield
        ctx.fillStyle = glassFill;
        roundRectPath(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 2);
        ctx.fill();

        // Thin rear coach glass strip
        ctx.fillStyle = rearGlassFill;
        roundRectPath(ctx, x + wsPad + 0.5, y + vh - 5.2, vw - (wsPad + 0.5) * 2, 2.4, 1.2);
        ctx.fill();

        if (onRoad) {
          const bedPad = Math.max(2.8, Math.round(vw * 0.15));
          const bedTop = wsTop + wsH + 3.5;
          const bedBot = y + vh - 7.5;
          this.drawHopperWell(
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
          // Elevated coach roof deck with twin roof hatch / AC units
          roundRectPath(
            ctx,
            x + 2.5,
            wsTop + wsH + 2,
            vw - 5,
            vh - (wsTop - y + wsH + 8),
            3
          );
          ctx.fillStyle = def.lightHex;
          ctx.globalAlpha = unblocked ? 0.34 : 0.20;
          ctx.fill();
          ctx.globalAlpha = 1;

          const hatchW = Math.max(6, vw * 0.54);
          const hatchH = Math.max(4.5, vh * 0.11);
          const hx = -hatchW * 0.5;
          const h1y = y + vh * 0.23;
          const h2y = y + vh * 0.67;

          ctx.fillStyle = isCream ? 'rgba(31, 28, 24, 0.10)' : 'rgba(252, 251, 248, 0.22)';
          ctx.strokeStyle = isCream ? 'rgba(31, 28, 24, 0.18)' : 'rgba(31, 28, 24, 0.14)';
          ctx.lineWidth = 0.85;
          roundRectPath(ctx, hx, h1y, hatchW, hatchH, 2);
          ctx.fill();
          ctx.stroke();
          roundRectPath(ctx, hx, h2y, hatchW, hatchH, 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // Direction arrow on parked vehicles (centered cleanly in open roof/bed without overlapping windshields)
      if (!onRoad && tarpAlpha < 0.85) {
        const arrowScale = Math.max(0.55, Math.min(1.05, vw / 24));
        const arrowY = isPickup ? y + vh * 0.70 : isCar ? y + vh * 0.52 : 0;
        const arrowAlpha = (unblocked ? 1 : 0.72) * (1 - tarpAlpha * 0.7);
        this.drawDirectionArrow(
          ctx,
          0,
          arrowY,
          isPickup ? arrowScale * 0.92 : arrowScale,
          def.inkHex,
          arrowAlpha
        );
      }
    }

    // Mystery ? tarpaulin cover (fades & slides off smoothly on reveal)
    if (!onRoad && tarpAlpha > 0.01) {
      const slide = (1 - tarpAlpha) * 6;
      ctx.save();
      ctx.globalAlpha = tarpAlpha;
      ctx.translate(0, -slide);

      roundRectPath(ctx, x, y, vw, vh, radius);
      ctx.fillStyle = '#756F65';
      ctx.fill();
      ctx.strokeStyle = liftHighlight > 0 ? '#1F1C18' : '#57524A';
      ctx.lineWidth = liftHighlight > 0 ? 1.8 : 1.3;
      ctx.stroke();

      // Subtle folded canvas seam lines
      ctx.strokeStyle = 'rgba(252, 251, 248, 0.16)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(x + 3, y + vh * 0.34);
      ctx.lineTo(x + vw - 3, y + vh * 0.34);
      ctx.moveTo(x + 3, y + vh * 0.70);
      ctx.lineTo(x + vw - 3, y + vh * 0.70);
      ctx.stroke();

      // Tarp windshield outline cue
      const wsPad = Math.max(2.5, Math.round(vw * 0.18));
      const wsH = Math.max(3.8, Math.round(vh * 0.11));
      ctx.fillStyle = 'rgba(252, 251, 248, 0.76)';
      roundRectPath(ctx, x + wsPad, y + 3, vw - wsPad * 2, wsH, 2);
      ctx.fill();

      // Direction cue near nose + upright ? glyph
      const arrowScale = Math.max(0.48, Math.min(0.72, vw / 25));
      this.drawDirectionArrow(ctx, 0, y + wsH + 9.5, arrowScale, '#FCFBF8', 0.9);

      ctx.save();
      ctx.translate(0, Math.min(8, vh * 0.14));
      ctx.rotate(-angle);
      ctx.fillStyle = '#FCFBF8';
      ctx.font = `600 ${Math.max(10, Math.round(vw * 0.54))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', 0, 0.5);
      ctx.restore();

      ctx.restore();
    }

    // Quiet lift-mode selection outline (terracotta hairline, no glow)
    if (!onRoad && liftHighlight > 0) {
      roundRectPath(ctx, x - 1.5, y - 1.5, vw + 3, vh + 3, radius + 1.5);
      ctx.strokeStyle = `rgba(200, 90, 50, ${(0.55 + liftHighlight * 0.4).toFixed(3)})`;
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

  private drawHopperWell(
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
            ctx.fillStyle = 'rgba(31, 28, 24, 0.22)';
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

    roundRectPath(ctx, bx, by, bw, bh, 2.5);
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.24)';
    ctx.lineWidth = 0.85;
    ctx.stroke();
  }

  private drawDirectionArrow(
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

  private drawExhaustPuffs(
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
        px = this.getRoadVehicleCenterX(layout, puff.x);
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

  private drawExitingVehicles(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine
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

        this.drawVehicleCentered(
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
          0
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
      this.drawVehicleCentered(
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
        headlampBoost
      );
      ctx.restore();
    }
  }

  private drawSandPourStreams(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine,
    nowMs: number
  ): void {
    const { sandInner, upperLaneY, cellSize, gutter } = layout;
    const localW = Math.max(10, cellSize - gutter);
    const lipY = sandInner.y + sandInner.h - 1;

    // 1. Multi-grain braided gravity waterfall exiting the bottom bezel into each open hopper
    for (const rv of engine.roadVehicles) {
      if (rv.completed || rv.pourStrength <= 0.04) continue;
      const def = getColorDef(rv.bus.color);
      const [cr, cg, cb] = def.rgb;
      const s = rv.pourStrength;
      const rawHopperX = this.getRoadVehicleHopperCenterX(layout, rv);
      const pourX = Math.max(
        sandInner.x + 6,
        Math.min(sandInner.x + sandInner.w - 6, rawHopperX + rv.pourOffsetX * sandInner.w)
      );
      const landX = rawHopperX;
      const landY = this.getRoadVehicleCenterY(layout, rv);
      const spanY = Math.max(8, landY - lipY);

      const topW = Math.min(9.4, Math.max(4.6, localW * 0.32)) * (0.55 + 0.45 * s);
      const midW = topW * 0.66; // Real Venturi gravity necking as grains accelerate
      const botW = topW * 0.84; // Slight flare right on hopper mound impact
      // Natural motion-lag Bezier control point (grains fall straighter at top while truck glides right)
      const ctrlX = pourX * 0.72 + landX * 0.28;
      const ctrlY = lipY + spanY * 0.46;

      // Machined drain-lip chute recess + sunlit spill rim on bottom bezel
      ctx.fillStyle = `rgba(31, 28, 24, ${(0.36 * s).toFixed(3)})`;
      roundRectPath(ctx, pourX - topW * 0.68, lipY - 1.5, topW * 1.36, 3.6, 1.6);
      ctx.fill();
      ctx.fillStyle = `rgba(252, 251, 248, ${(0.38 * s).toFixed(3)})`;
      ctx.fillRect(pourX - topW * 0.48, lipY - 2, topW * 0.96, 1);

      // Softly feathered translucent sand-dust core (zero hard flat beam edges — grains carry the surface)
      const minX = Math.min(pourX, landX) - topW * 0.65;
      const maxX = Math.max(pourX, landX) + topW * 0.65;
      const coreGrad = ctx.createLinearGradient(minX, lipY, maxX, lipY);
      const centerFrac = Math.max(0.15, Math.min(0.85, ((pourX + landX) * 0.5 - minX) / Math.max(1, maxX - minX)));
      coreGrad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      coreGrad.addColorStop(centerFrac, `rgba(${cr}, ${cg}, ${cb}, ${(0.46 * s).toFixed(3)})`);
      coreGrad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);

      ctx.beginPath();
      ctx.moveTo(pourX - topW * 0.46, lipY);
      ctx.quadraticCurveTo(ctrlX - midW * 0.46, ctrlY, landX - botW * 0.46, landY);
      ctx.lineTo(landX + botW * 0.46, landY);
      ctx.quadraticCurveTo(ctrlX + midW * 0.46, ctrlY, pourX + topW * 0.46, lipY);
      ctx.closePath();
      ctx.fillStyle = coreGrad;
      ctx.fill();

      // Layered multi-tone gravity-accelerating mineral sand grains (core + mid + loose sunlit fringe)
      const seed = hashBusId(rv.bus.id);
      const coreCount = engine.reducedMotion ? 22 : 64;
      const midCount = engine.reducedMotion ? 22 : 64;
      const fringeCount = engine.reducedMotion ? 10 : 28;
      const totalGrains = coreCount + midCount + fringeCount;

      for (let i = 0; i < totalGrains; i++) {
        const h = Math.imul(seed ^ (i * 2654435761), 1597334677) >>> 0;
        const isCore = i < coreCount;
        const isFringe = i >= coreCount + midCount;

        // Core falls slightly faster than loose outer fringe grains for authentic granular shear
        const speedJitter = 0.88 + ((h >> 4) % 25) * 0.01;
        const flowSpeed = (isCore ? 0.0056 : isFringe ? 0.0044 : 0.0051) * speedJitter;
        const phase = ((nowMs * flowSpeed + (h % 1000) / 1000) % 1 + 1) % 1;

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
          laneFrac = rawLane * 0.58;
        } else if (isFringe) {
          const sign = rawLane >= 0 ? 1 : -1;
          laneFrac = sign * (0.64 + Math.abs(rawLane) * 0.44 * (0.55 + dropFrac * 0.45));
        } else {
          laneFrac = rawLane * 0.86;
        }
        const microWobble = Math.sin(phase * Math.PI * 3 + (h & 7)) * (isFringe ? 0.55 : 0.25);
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

        const edgeFade = isFringe ? 0.76 * (1 - dropFrac * 0.22) : 0.94;
        ctx.globalAlpha = Math.min(1, s * edgeFade);
        const sz = isCore
          ? 1.35 + ((h >> 22) % 3) * 0.28
          : isFringe
            ? 1.0 + ((h >> 22) % 2) * 0.35
            : 1.15 + ((h >> 22) % 3) * 0.28;
        const stretch = 1.0 + dropFrac * (isFringe ? 0.18 : 0.34);
        ctx.fillRect(gx - sz * 0.5, gy - sz * 0.5, sz, sz * stretch);
      }
      ctx.globalAlpha = 1;

      // Crisp granular landing cluster right where the waterfall meets the hopper mound
      const impactCount = engine.reducedMotion ? 5 : 11;
      for (let k = 0; k < impactCount; k++) {
        const hk = Math.imul(seed ^ (k * 3266489917), 2246822519) >>> 0;
        const p = ((nowMs * 0.0085 + (hk % 1000) / 1000) % 1 + 1) % 1;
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

      const targetVeh = engine.roadVehicles.find((v) => v.id === pt.targetVehicleId);
      const tx = targetVeh
        ? this.getRoadVehicleHopperCenterX(layout, targetVeh) + pt.arcOffset
        : this.getRoadVehicleCenterX(layout, pt.fallbackTx);
      const ty = targetVeh
        ? this.getRoadVehicleCenterY(layout, targetVeh)
        : upperLaneY;

      // Keep flight tightly anchored to the gravity-curved vertical waterfall from actual drain mouth
      const rawT = Math.min(1, pt.t);
      const t = rawT * (0.28 + 0.72 * rawT);
      const clampedStartX = Math.max(tx - 20, Math.min(tx + 20, sx));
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
      ctx.fillRect(px - pt.size * 0.5, py - pt.size * 0.5, pt.size, pt.size * (1.05 + t * 0.3));
    }
    ctx.globalAlpha = 1;

    // 3. Tiny landing splash grains bouncing inside active hoppers
    for (const sp of engine.hopperSplashes) {
      const targetVeh = engine.roadVehicles.find((v) => v.id === sp.vehicleId);
      if (!targetVeh) continue;
      const def = getColorDef(sp.color);
      const hx = this.getRoadVehicleHopperCenterX(layout, targetVeh) + sp.localX;
      const hy = this.getRoadVehicleCenterY(layout, targetVeh) + sp.localY;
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

  private drawCelebrationParticles(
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
}
