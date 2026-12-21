import { type GameEngine, getHopperBackFraction } from './engine';
import {
  type ExitPads,
  sampleExitPose,
} from './exitKinematics';
import { clampByte, type ColorMarkShape, getColorDef, getColorMarkShape, PALETTE } from './palette';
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
  sh: number,
  colorblindMarks = false
): void {
  const sw2 = sw * 2;
  const sw3 = sw * 3;
  const sw4 = sw * 4;
  const sw5 = sw * 5;

  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    const yHash = Math.imul(y + 19, 668265263);
    const topAo = y < 5 ? -(5 - y) * 1.6 : 0;
    const botAo = y >= sh - 3 ? -(3 - (sh - 1 - y)) * 2.2 : 0;

    for (let x = 0; x < sw; x++) {
      const i = row + x;
      const p = i * 4;
      const c = cells[i]!;
      if (c === 0) {
        // Deeper sunlit recessed sandstone backing so Cream #EFE4CA sand edges stay unmistakable
        const h = (Math.imul(Math.imul(x + 11, 374761393) ^ yHash, 1274126177) >>> 29) - 3; // -3..+4
        const sideAo =
          x < 4 ? -(4 - x) * 1.5 : x >= sw - 4 ? -(4 - (sw - 1 - x)) * 1.5 : 0;
        let castShadow = 0;
        if ((x > 0 && cells[i - 1] !== 0) || (y > 0 && cells[i - sw] !== 0)) {
          castShadow = -13;
        } else if (
          (x > 1 && cells[i - 2] !== 0) ||
          (x > 0 && y > 0 && cells[i - sw - 1] !== 0)
        ) {
          castShadow = -6;
        }
        const bgDelta = Math.round(h * 0.55 + topAo + sideAo + castShadow);
        const br = 207 + bgDelta;
        const bg = 199 + bgDelta;
        const bb = 185 + bgDelta;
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

        // Subtle deterministic grain texture shift per hue when Colorblind Marks is enabled
        let cbShift = 0;
        if (colorblindMarks) {
          if (c === 1) {
            // Coral: sparse cross-speck
            cbShift = ((x + y) & 3) === 0 && ((x - y) & 3) === 0 ? -13 : 0;
          } else if (c === 2) {
            // Cobalt: diagonal forward stripe
            cbShift = ((x + y) % 5) === 0 ? 11 : 0;
          } else if (c === 3) {
            // Marigold: subtle checkerboard quartz
            cbShift = ((x >> 1) + (y >> 1)) % 2 === 0 ? -6 : 5;
          } else if (c === 4) {
            // Emerald: subtle horizontal weave
            cbShift = (y % 4) === 0 ? -10 : 0;
          } else if (c === 5) {
            // Plum: diagonal back stripe
            cbShift = (((x - y) % 5) + 5) % 5 === 0 ? -13 : 0;
          } else if (c === 6) {
            // Teal: vertical rib weave
            cbShift = (x % 4) === 0 ? 10 : 0;
          } else if (c === 7) {
            // Cream: slightly cooler taupe quartz flecks
            cbShift = ((x * 3 + y) % 7) === 0 ? -14 : 0;
          }
        } else if (c === 7 && (s < -3 || ((x * 3 + y * 5) % 19 === 0))) {
          // Cooler quartz flecks on Cream so broad cream areas read tactile against empty backing
          cbShift = -7;
        }

        const edgeAo =
          botAo +
          (x < 3 ? -(3 - x) * 2 : x >= sw - 3 ? -(3 - (sw - 1 - x)) * 2 : 0);
        const delta = s + crest + edgeAo + cbShift;

        let r: number;
        let g: number;
        let b: number;
        if (delta >= 0) {
          r = rgb[0] + Math.round(delta * 1.04);
          g = rgb[1] + Math.round(delta * 0.96);
          b = rgb[2] + Math.round(delta * 0.80);
        } else if (c === 7) {
          r = rgb[0] + Math.round(delta * 0.96);
          g = rgb[1] + Math.round(delta * 1.02);
          b = rgb[2] + Math.round(delta * 1.16);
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

let cachedPreviewCanvas: HTMLCanvasElement | null = null;
let cachedPreviewCtx: CanvasRenderingContext2D | null = null;
let cachedPreviewImg: ImageData | null = null;

/**
 * Renders a mineral-shaded 320x248 sand preview onto a canvas (used by Home Menu & Photo preview).
 * Reuses a single offscreen buffer to avoid repeated 79k-cell canvas allocations.
 */
export function renderSandPreview(
  canvas: HTMLCanvasElement,
  cells: Uint8Array,
  width: number,
  height: number,
  seed = 1337,
  colorblindMarks = false
): void {
  if (!cachedPreviewCanvas) {
    cachedPreviewCanvas = document.createElement('canvas');
    cachedPreviewCtx = cachedPreviewCanvas.getContext('2d');
  }
  if (!cachedPreviewCtx) return;

  if (
    !cachedPreviewImg ||
    cachedPreviewCanvas.width !== width ||
    cachedPreviewCanvas.height !== height
  ) {
    cachedPreviewCanvas.width = width;
    cachedPreviewCanvas.height = height;
    cachedPreviewImg = cachedPreviewCtx.createImageData(width, height);
  }

  const grid = new SandGrid(width, height, cells, seed);
  writeMineralSandPixels(
    cachedPreviewImg.data,
    cells,
    grid.shade,
    width,
    height,
    colorblindMarks
  );
  cachedPreviewCtx.putImageData(cachedPreviewImg, 0, 0);

  // 2x crisp pre-scale so browser downscaling stays razor-crisp with zero dropped rows
  const targetW = width * 2;
  const targetH = height * 2;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cachedPreviewCanvas, 0, 0, targetW, targetH);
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

export interface ParkedVehicleOverlayBounds {
  wsTop: number;
  wsH: number;
  wsBot: number;
  roofTop: number;
  roofBot: number;
  acPods: Array<{ top: number; bottom: number; height: number }>;
  arrowY: number;
  arrowScale: number;
  arrowTop: number;
  arrowBot: number;
  markY: number;
  markR: number;
  markTop: number;
  markBot: number;
}

const ARROW_HALF_UNIT = 5.5;

export function computeParkedVehicleOverlayBounds({
  kind,
  vw,
  vh,
  colorblindMarks,
}: {
  kind: 'car' | 'pickup' | 'bus';
  vw: number;
  vh: number;
  colorblindMarks: boolean;
}): ParkedVehicleOverlayBounds {
  const y = -vh * 0.5;
  const isCar = kind === 'car';
  const isPickup = kind === 'pickup';
  const isBus = kind === 'bus';

  const wsTop = isCar
    ? y + Math.max(4, vh * 0.17)
    : isPickup
      ? y + Math.max(3.5, vh * 0.14)
      : y + 3.2;
  const wsH = isCar
    ? Math.max(4.0, vh * 0.135)
    : isPickup
      ? Math.max(4.0, vh * 0.125)
      : Math.max(4.6, vh * 0.088);
  const wsBot = wsTop + wsH;

  const roofTop = isBus ? wsTop + wsH + 2 : wsBot;
  const roofBot = isBus ? roofTop + (vh - (wsTop - y + wsH + 9)) : y + vh - 3.8;

  const markR = vh < 24 ? 2.0 : Math.max(2.3, Math.min(3.4, vw * 0.19));
  const markY = isBus ? y + vh * 0.58 : y + vh - markR - 1.9;
  const markTop = markY - markR;
  const markBot = markY + markR;

  let arrowScale = Math.max(0.52, Math.min(1.05, vw / 24));
  let arrowY = colorblindMarks
    ? isPickup
      ? y + vh * 0.62
      : isCar
        ? y + vh * 0.49
        : y + vh * 0.42
    : isPickup
      ? y + vh * 0.70
      : isCar
        ? y + vh * 0.52
        : y + vh * 0.49;

  const minTop = wsBot + 1.0;
  const maxBot = colorblindMarks ? markTop - 0.8 : y + vh - 2.4;
  const avail = maxBot - minTop;
  if (2 * ARROW_HALF_UNIT * arrowScale > avail) {
    arrowScale = Math.max(0.32, avail / 11.4);
  }
  const halfH = ARROW_HALF_UNIT * arrowScale;
  arrowY = Math.max(minTop + halfH, Math.min(maxBot - halfH, arrowY));

  const arrowHalfH = ARROW_HALF_UNIT * arrowScale;
  const arrowTop = arrowY - arrowHalfH;
  const arrowBot = arrowY + arrowHalfH;

  const acPods: Array<{ top: number; bottom: number; height: number }> = [];
  if (isBus && vw >= 16 && vh >= 52) {
    const hatchH = Math.max(5.0, vh * 0.12);
    const frontPodTop = Math.max(roofTop + 1.4, y + vh * 0.21);
    const rearPodTop = Math.min(roofBot - hatchH - 1.4, y + vh * 0.68);
    const frontClear = frontPodTop >= roofTop + 0.8 && frontPodTop + hatchH <= arrowTop - 0.6;
    const rearClear =
      rearPodTop + hatchH <= roofBot - 0.8 &&
      rearPodTop >= (colorblindMarks ? markBot + 0.6 : arrowBot + 0.6);
    if (frontClear && rearClear) {
      acPods.push(
        { top: frontPodTop, bottom: frontPodTop + hatchH, height: hatchH },
        { top: rearPodTop, bottom: rearPodTop + hatchH, height: hatchH }
      );
    }
  }

  return {
    wsTop,
    wsH,
    wsBot,
    roofTop,
    roofBot,
    acPods,
    arrowY,
    arrowScale,
    arrowTop,
    arrowBot,
    markY,
    markR,
    markTop,
    markBot,
  };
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
  const gapAfterRoad = 26; // Clean apron strip below road curb for N/5 + +1 pill with zero lot overlap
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

  const pillW = canAddSlot ? 86 : 58;
  const pillH = 22;
  // Center cleanly in the apron strip between road curb and lotFrame so taps never steal from top-row vehicles
  const roadPillRect: Rect = {
    x: Math.round(cssW * 0.5 - pillW * 0.5),
    y: Math.round(roadZone.y + roadZone.h + (gapAfterRoad - pillH) * 0.5),
    w: pillW,
    h: pillH,
  };

  const extraSlotBtnRect: Rect | null = canAddSlot
    ? {
        x: roadPillRect.x + roadPillRect.w - 22,
        y: roadPillRect.y + 1,
        w: 21,
        h: 20,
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

export interface RenderOptions {
  colorblindMarks?: boolean;
}

export class GameRenderer {
  private sandCanvas: HTMLCanvasElement;
  private sandCtx: CanvasRenderingContext2D;
  private sandCanvas2x: HTMLCanvasElement;
  private sandCtx2x: CanvasRenderingContext2D;
  private sandImgData: ImageData | null = null;
  private asphaltPattern: CanvasPattern | null = null;
  private lastLayout: StageLayout | null = null;
  private lastLayoutKey = '';
  private lastPathSig = '';
  private unblockedCache = new Map<string, boolean>();
  private bumpMap = new Map<string, GameEngine['blockedBumps'][number]>();
  private nudgeMap = new Map<string, GameEngine['blockerNudges'][number]>();
  private revealMap = new Map<string, GameEngine['revealPops'][number]>();
  private unblockMap = new Map<string, GameEngine['unblockPulses'][number]>();
  private shuffleMap = new Map<string, GameEngine['shuffleTweens'][number]>();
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
    if (this.asphaltPattern) return this.asphaltPattern;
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
    this.asphaltPattern = ctx.createPattern(tile, 'repeat');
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
    this.unblockedCache.clear();
    for (const bus of buses) {
      this.unblockedCache.set(bus.id, checkBusPath(bus, buses, cols, rows).unblocked);
    }
  }

  getLayout(): StageLayout | null {
    return this.lastLayout;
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

  private lastColorblindMarks = false;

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
    this.bumpMap.clear();
    for (const b of engine.blockedBumps) this.bumpMap.set(b.busId, b);
    this.nudgeMap.clear();
    for (const n of engine.blockerNudges) this.nudgeMap.set(n.busId, n);
    this.revealMap.clear();
    for (const r of engine.revealPops) this.revealMap.set(r.busId, r);
    this.unblockMap.clear();
    for (const u of engine.unblockPulses) this.unblockMap.set(u.busId, u);
    this.shuffleMap.clear();
    for (const s of engine.shuffleTweens) this.shuffleMap.set(s.busId, s);
    this.roadVehMap.clear();
    for (const rv of engine.roadVehicles) this.roadVehMap.set(rv.id, rv);

    this.refreshUnblockedCache(engine);

    const cbChanged = colorblindMarks !== this.lastColorblindMarks;
    this.lastColorblindMarks = colorblindMarks;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    this.drawSandBasin(ctx, layout, engine, nowMs, dpr, colorblindMarks, cbChanged);
    this.drawRoadZone(ctx, layout, engine, nowMs, colorblindMarks);
    this.drawParkingLot(ctx, layout, engine, nowMs, colorblindMarks);
    this.drawExhaustPuffs(ctx, layout, engine);
    this.drawExitingVehicles(ctx, layout, engine, colorblindMarks);
    this.drawSandPourStreams(ctx, layout, engine, nowMs);
    this.drawRoadBadges(ctx, layout, engine, colorblindMarks);
    this.drawCelebrationParticles(ctx, layout, engine);
    this.drawRoadPill(ctx, layout, engine);

    ctx.restore();
  }

  private drawSandBasin(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine,
    nowMs: number,
    dpr: number,
    colorblindMarks: boolean,
    forceSandRedraw: boolean
  ): void {
    const { sandFrame, sandInner, cellSize, gutter } = layout;

    roundRectPath(ctx, sandFrame.x, sandFrame.y, sandFrame.w, sandFrame.h, 16);
    ctx.fillStyle = '#E5DFD3';
    ctx.fill();
    ctx.strokeStyle = 'rgba(31, 28, 24, 0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Recessed bezel surround + whisper specular bottom rim
    roundRectPath(ctx, sandInner.x - 2, sandInner.y - 2, sandInner.w + 4, sandInner.h + 4, 10);
    ctx.fillStyle = '#CBC3B5';
    ctx.fill();
    ctx.fillStyle = 'rgba(252, 251, 248, 0.45)';
    ctx.fillRect(sandInner.x + 8, sandInner.y + sandInner.h + 1, sandInner.w - 16, 1);

    // Subtle brass/terracotta drain-gate teeth along the bottom lip beneath the sand frame
    const lipBarY = sandFrame.y + sandFrame.h - 2;
    ctx.fillStyle = 'rgba(146, 98, 68, 0.24)';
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
      if (useUpscale2x) {
        this.sandCtx2x.imageSmoothingEnabled = false;
        this.sandCtx2x.drawImage(this.sandCanvas, 0, 0, sw * 2, sh * 2);
      }
      engine.sand.renderDirty = false;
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

    // Subtle recessed glass-frame depth shadow at top + whisper-soft warm rim along bottom bezel + side sheen
    ctx.fillStyle = 'rgba(31, 28, 24, 0.11)';
    ctx.fillRect(sandInner.x, sandInner.y, sandInner.w, 4);
    ctx.fillStyle = 'rgba(252, 251, 248, 0.14)';
    ctx.fillRect(sandInner.x + 2, sandInner.y + 4, 2, sandInner.h - 8);
    ctx.fillStyle = 'rgba(31, 28, 24, 0.07)';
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
    nowMs: number,
    colorblindMarks: boolean
  ): void {
    const { roadZone, roadCurbH } = layout;

    // Warm chamfered concrete curbs
    ctx.fillStyle = '#C8C1B4';
    ctx.fillRect(roadZone.x, roadZone.y, roadZone.w, roadZone.h);
    ctx.fillStyle = 'rgba(252, 251, 248, 0.36)';
    ctx.fillRect(roadZone.x, roadZone.y, roadZone.w, 1);
    ctx.fillStyle = 'rgba(31, 28, 24, 0.16)';
    ctx.fillRect(roadZone.x, roadZone.y + roadZone.h - 1, roadZone.w, 1);

    // Deeper matte speckled asphalt (#4E4A45 base) so Cobalt/Coral/Plum/Emerald/Teal vehicles separate clearly
    const pattern = this.getAsphaltPattern(ctx);
    ctx.fillStyle = pattern ?? '#4E4A45';
    ctx.fillRect(
      roadZone.x,
      roadZone.y + roadCurbH,
      roadZone.w,
      roadZone.h - roadCurbH * 2
    );

    // Subtle painted shoulder lines + curb edge recess (strictly no wheel/tire tracks)
    ctx.fillStyle = 'rgba(246, 243, 236, 0.22)';
    ctx.fillRect(roadZone.x, roadZone.y + roadCurbH + 2, roadZone.w, 1);
    ctx.fillRect(roadZone.x, roadZone.y + roadZone.h - roadCurbH - 3, roadZone.w, 1);
    ctx.fillStyle = 'rgba(31, 28, 24, 0.28)';
    ctx.fillRect(roadZone.x, roadZone.y + roadCurbH, roadZone.w, 1);
    ctx.fillStyle = 'rgba(252, 251, 248, 0.18)';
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
      this.drawRoadVehicle(ctx, layout, rv, engine, nowMs, colorblindMarks);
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
    nowMs: number,
    colorblindMarks: boolean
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
      nowMs,
      colorblindMarks
    );
  }

  private drawRoadBadges(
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
      const cx = this.getRoadVehicleCenterX(layout, rv.roadX);
      const cy = this.getRoadVehicleCenterY(layout, rv);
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
        this.drawColorMark(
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
      const fx = this.getRoadVehicleCenterX(layout, cf.roadX);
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

  private drawParkingLot(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine,
    nowMs: number,
    colorblindMarks: boolean
  ): void {
    const { lotFrame, lotGridOrigin, cellSize, gutter } = layout;
    const { cols, rows } = engine.level.config;

    roundRectPath(ctx, lotFrame.x, lotFrame.y, lotFrame.w, lotFrame.h, 16);
    ctx.fillStyle = '#DDD6C8';
    ctx.fill();
    ctx.strokeStyle = engine.liftMode ? '#B34B26' : 'rgba(31, 28, 24, 0.12)';
    ctx.lineWidth = engine.liftMode ? 1.5 : 1;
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

    const liftPulse = engine.liftMode ? 0.65 + 0.35 * Math.sin(nowMs * 0.006) : 0;
    const localW = Math.max(10, cellSize - gutter);

    for (const bus of engine.parkedBuses) {
      const vertical = bus.dir === 'N' || bus.dir === 'S';
      let cx = lotGridOrigin.x + (bus.x + (vertical ? 0.5 : bus.length * 0.5)) * cellSize;
      let cy = lotGridOrigin.y + (bus.y + (vertical ? bus.length * 0.5 : 0.5)) * cellSize;

      // Crisp two-phase mechanical recoil on blocked tap + brake lights & dust flecks
      const bump = this.bumpMap.get(bus.id);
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
      const nudge = this.nudgeMap.get(bus.id);
      if (nudge && nudge.elapsed > nudge.delay) {
        const p = Math.min(1, (nudge.elapsed - nudge.delay) / nudge.duration);
        const mag = 3.0 * Math.sin(p * Math.PI) * (1 - p * 0.35);
        if (nudge.dir === 'N') cy -= mag;
        else if (nudge.dir === 'S') cy += mag;
        else if (nudge.dir === 'W') cx -= mag;
        else cx += mag;
      }

      // Mystery ? reveal settle + tarp whisk-off
      const pop = this.revealMap.get(bus.id);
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
      const unblock = this.unblockMap.get(bus.id);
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
      const shuffleTw = this.shuffleMap.get(bus.id);
      if (shuffleTw && shuffleTw.elapsed > shuffleTw.delay) {
        const p = Math.min(1, (shuffleTw.elapsed - shuffleTw.delay) / shuffleTw.duration);
        const wave = Math.sin(p * Math.PI);
        scale *= 1 + wave * 0.055;
        liftOffset = wave * 3.5;
        if (p < 0.5) {
          renderBus = { ...bus, color: shuffleTw.fromColor, kind: shuffleTw.fromKind };
        }
      }

      const isUnblocked = this.unblockedCache.get(bus.id) ?? true;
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

  /**
   * Draws a 100% top-down, wheel-free, 1:1 vehicle centered at (cx, cy) in canonical North-facing
   * dimensions (w = short side, h = length), rotated by `angle`.
   * Distinct silhouettes & roof/bed treatments distinguish `car`, `pickup`, and `bus`.
   */
  private drawTintedGlass(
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

    // Subtle top-down ground contact shadow (strictly wheel-free)
    if (drawShadow) {
      roundRectPath(ctx, x, y + 2, vw, vh, radius);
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
        this.drawTintedGlass(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 2.2, isCream);

        if (onRoad) {
          const bedPad = Math.max(2.5, Math.round(vw * 0.16));
          const bedTop = wsTop + wsH + 2.4;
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
          // Cabin roof deck + side window trim + rear back-glass
          const roofTop = wsTop + wsH + 2;
          const rearGlassH = Math.max(3, vh * 0.10);
          const rearGlassTop = y + vh - Math.max(4.5, vh * 0.15) - rearGlassH;
          const rawRoofH = rearGlassTop - roofTop - 1.5;
          const showRearGlass = rawRoofH >= 5 && !(colorblindMarks && vh < 34);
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
            this.drawTintedGlass(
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
        this.drawTintedGlass(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 1.8, isCream);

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
        this.drawTintedGlass(ctx, x + wsPad, wsTop, vw - wsPad * 2, wsH, 2.0, isCream);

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
        this.drawTintedGlass(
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
          this.drawDirectionArrow(
            ctx,
            0,
            arrowY + 0.6,
            arrowScale * 0.90,
            'rgba(31, 28, 24, 0.38)',
            arrowAlpha
          );
        }
        this.drawDirectionArrow(
          ctx,
          0,
          arrowY,
          isPickup ? arrowScale * 0.90 : arrowScale,
          arrowColor,
          arrowAlpha
        );

        if (colorblindMarks) {
          const isLightBody = bus.color === 3 || isCream;
          this.drawColorMark(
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
        this.drawDirectionArrow(ctx, 0, arrowY, arrowScale, '#FCFBF8', 0.92);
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

  private drawColorMark(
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
        headlampBoost,
        0,
        colorblindMarks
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

      const targetVeh = this.roadVehMap.get(pt.targetVehicleId);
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
      const targetVeh = this.roadVehMap.get(sp.vehicleId);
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
