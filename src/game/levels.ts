import { cloneLevelDef } from './engineScoring';
import { createRng } from './parkingLot';
import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from './sandGrid';
import {
  estimateLevelPar,
  generateSolvableParkingLot,
  type LotGenerationOptions,
} from './solver';
import {
  type ChapterName,
  DAILY_LEVEL_ID_BASE,
  type DifficultyTag,
  type LevelConfig,
  type LevelDef,
} from './types';

type SetPx = (x: number, y: number, color: number) => void;
type PixelPainter = (setPixel: SetPx, w: number, h: number) => void;

interface CampaignBlueprint {
  id: number;
  name: string;
  chapter: ChapterName;
  mysteryCount: number;
  config: LevelConfig;
  seed: number;
  desiredBuses: number;
  isBoss?: boolean;
  difficultyTag?: DifficultyTag;
  paint: PixelPainter;
}

function upscale2xEPX(src: Uint8Array, sw: number, sh: number): Uint8Array {
  const dw = sw * 2;
  const dh = sh * 2;
  const dst = new Uint8Array(dw * dh);
  for (let y = 0; y < sh; y++) {
    const yUp = y > 0 ? y - 1 : 0;
    const yDn = y < sh - 1 ? y + 1 : sh - 1;
    for (let x = 0; x < sw; x++) {
      const xLt = x > 0 ? x - 1 : 0;
      const xRt = x < sw - 1 ? x + 1 : sw - 1;
      const p = src[y * sw + x]!;
      const a = src[yUp * sw + x]!;
      const b = src[y * sw + xRt]!;
      const c = src[y * sw + xLt]!;
      const d = src[yDn * sw + x]!;

      const p0 = c === a && c !== d && a !== b ? a : p;
      const p1 = a === b && a !== c && b !== d ? b : p;
      const p2 = d === c && d !== b && c !== a ? c : p;
      const p3 = b === d && b !== a && d !== c ? d : p;

      const dy = y * 2;
      const dx = x * 2;
      dst[dy * dw + dx] = p0;
      dst[dy * dw + dx + 1] = p1;
      dst[(dy + 1) * dw + dx] = p2;
      dst[(dy + 1) * dw + dx + 1] = p3;
    }
  }
  return dst;
}

function buildMosaic(paint: PixelPainter, width = SAND_WIDTH, height = SAND_HEIGHT): Uint8Array {
  const cells = new Uint8Array(width * height);
  const setPixel: SetPx = (x, y, color) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
    cells[iy * width + ix] = color;
  };
  paint(setPixel, width, height);
  const grid = new SandGrid(width, height, cells, 1, false);
  grid.settleCompletely(180);
  return new Uint8Array(grid.cells);
}

function fillBg(setPixel: SetPx, w: number, h: number, c: number): void {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) setPixel(x, y, c);
  }
}

function fillRect(setPixel: SetPx, x0: number, y0: number, rw: number, rh: number, c: number): void {
  const ix0 = Math.round(x0);
  const iy0 = Math.round(y0);
  const ix1 = Math.round(x0 + rw);
  const iy1 = Math.round(y0 + rh);
  for (let y = iy0; y < iy1; y++) {
    for (let x = ix0; x < ix1; x++) setPixel(x, y, c);
  }
}

function fillCircle(setPixel: SetPx, cx: number, cy: number, r: number, c: number): void {
  const r2 = r * r;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) setPixel(x, y, c);
    }
  }
}

function fillEllipse(
  setPixel: SetPx,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  c: number
): void {
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if ((dx * dx) / rx2 + (dy * dy) / ry2 <= 1) setPixel(x, y, c);
    }
  }
}

function fillTriangle(
  setPixel: SetPx,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  c: number
): void {
  const minX = Math.floor(Math.min(x1, x2, x3));
  const maxX = Math.ceil(Math.max(x1, x2, x3));
  const minY = Math.floor(Math.min(y1, y2, y3));
  const maxY = Math.ceil(Math.max(y1, y2, y3));
  const sign = (px: number, py: number, ax: number, ay: number, bx: number, by: number) =>
    (px - bx) * (ay - by) - (ax - bx) * (py - by);

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d1 = sign(x, y, x1, y1, x2, y2);
      const d2 = sign(x, y, x2, y2, x3, y3);
      const d3 = sign(x, y, x3, y3, x1, y1);
      const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
      const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(hasNeg && hasPos)) setPixel(x, y, c);
    }
  }
}

function fillQuad(
  setPixel: SetPx,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  x4: number,
  y4: number,
  c: number
): void {
  fillTriangle(setPixel, x1, y1, x2, y2, x3, y3, c);
  fillTriangle(setPixel, x1, y1, x3, y3, x4, y4, c);
}

function fillStrokeLine(
  setPixel: SetPx,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius: number,
  c: number
): void {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(1, Math.ceil(dist));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(setPixel, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, radius, c);
  }
}

function fillStar(
  setPixel: SetPx,
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  points: number,
  c: number
): void {
  for (let i = 0; i < points; i++) {
    const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / points;
    const aLeft = a0 - Math.PI / points;
    const aRight = a0 + Math.PI / points;
    fillTriangle(
      setPixel,
      cx,
      cy,
      cx + Math.cos(a0) * rOuter,
      cy + Math.sin(a0) * rOuter,
      cx + Math.cos(aLeft) * rInner,
      cy + Math.sin(aLeft) * rInner,
      c
    );
    fillTriangle(
      setPixel,
      cx,
      cy,
      cx + Math.cos(a0) * rOuter,
      cy + Math.sin(a0) * rOuter,
      cx + Math.cos(aRight) * rInner,
      cy + Math.sin(aRight) * rInner,
      c
    );
  }
}

function fillCrescent(
  setPixel: SetPx,
  cx: number,
  cy: number,
  r: number,
  offsetX: number,
  offsetY: number,
  c: number
): void {
  const r2 = r * r;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const dx = x - cx;
      const dy = y - cy;
      const odx = x - (cx + offsetX);
      const ody = y - (cy + offsetY);
      if (dx * dx + dy * dy <= r2 && odx * odx + ody * ody > r2 * 0.85) {
        setPixel(x, y, c);
      }
    }
  }
}

const BLUEPRINTS: CampaignBlueprint[] = [
  // Chapter 1: Coastal (1..9)
  {
    id: 1,
    name: 'Sunset Bands',
    chapter: 'Coastal',
    mysteryCount: 0,
    config: { cols: 7, rows: 5, colorCount: 5, maxDockSlots: 5 },
    seed: 101,
    desiredBuses: 12,
    paint: (set, w, h) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const wave = Math.sin(y * 0.075) * 20 + Math.cos(x * 0.04) * 6;
          const v = x * 0.72 + (h - y) * 0.55 + wave;
          if (v < 48) set(x, y, 7);
          else if (v < 78) set(x, y, 1);
          else if (v < 110) set(x, y, 2);
          else if (v < 142) set(x, y, 3);
          else set(x, y, 6);
        }
      }
    },
  },
  {
    id: 2,
    name: 'Great Wave',
    chapter: 'Coastal',
    mysteryCount: 0,
    config: { cols: 7, rows: 5, colorCount: 4, maxDockSlots: 5 },
    seed: 202,
    desiredBuses: 12,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7); // Cream sky
      fillCircle(set, 126, 28, 15, 1); // Warm coral sun
      // Distant Fuji peak with crisp snow cap
      fillTriangle(set, 96, h - 24, 156, h - 24, 126, 62, 6);
      fillTriangle(set, 114, 77, 138, 77, 126, 62, 7);
      // Sweeping dark cobalt wave body with bright teal rolling crest
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const crest = 84 - Math.sin((x / w) * Math.PI * 1.28) * 48 + Math.cos(x * 0.1) * 3.5;
          if (y >= crest && y < h) {
            if (y < crest + 7) set(x, y, 7);
            else if (y < crest + 16) set(x, y, 6);
            else set(x, y, 2);
          }
        }
      }
      // Sculpted curling wave hook & sea-foam claws
      fillCircle(set, 56, 48, 23, 2);
      fillCircle(set, 56, 46, 19, 6);
      fillCircle(set, 71, 48, 15, 7);
      fillCircle(set, 40, 29, 9, 7);
      fillCircle(set, 55, 22, 8, 7);
      fillCircle(set, 74, 27, 7, 7);
      fillCircle(set, 31, 45, 6, 6);
      fillEllipse(set, 108, 108, 26, 7, 6);
    },
  },
  {
    id: 3,
    name: 'Citrus Slice',
    chapter: 'Coastal',
    mysteryCount: 0,
    config: { cols: 7, rows: 5, colorCount: 5, maxDockSlots: 5 },
    seed: 303,
    desiredBuses: 13,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, h - 22, w, 22, 6);
      fillCircle(set, 80, 58, 46, 4); // Lime rind
      fillCircle(set, 80, 58, 40, 7); // Pith
      fillCircle(set, 80, 58, 35, 3); // Marigold fruit
      for (let a = 0; a < 8; a++) {
        const ang = (a * Math.PI) / 4;
        fillStrokeLine(
          set,
          80,
          58,
          80 + Math.cos(ang) * 35,
          58 + Math.sin(ang) * 35,
          1.6,
          7
        );
        fillCircle(set, 80 + Math.cos(ang + 0.38) * 19, 58 + Math.sin(ang + 0.38) * 19, 5, 1);
      }
      fillCircle(set, 80, 58, 5, 7);
    },
  },
  {
    id: 4,
    name: 'Sailboat',
    chapter: 'Coastal',
    mysteryCount: 0,
    config: { cols: 8, rows: 5, colorCount: 5, maxDockSlots: 5 },
    seed: 404,
    desiredBuses: 14,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillCircle(set, 126, 26, 14, 3); // Sun
      // Gentle rolling sea horizon & sunlit shimmer bars
      for (let x = 0; x < w; x++) {
        const seaTop = Math.round(86 + Math.sin(x * 0.08) * 2.5);
        fillRect(set, x, seaTop, 1, h - seaTop, 2);
        fillRect(set, x, seaTop, 1, 6, 6);
      }
      fillRect(set, 108, 98, 34, 4, 3);
      fillRect(set, 116, 107, 22, 3, 3);
      // Hull with crisp cream deck stripe
      fillQuad(set, 38, 72, 122, 72, 108, 92, 52, 92, 1);
      fillRect(set, 45, 76, 70, 4, 7);
      // Mast, pennant & layered sails
      fillRect(set, 78, 14, 4, 58, 1);
      fillTriangle(set, 82, 14, 82, 23, 100, 18, 1); // Pennant
      fillTriangle(set, 83, 24, 83, 68, 120, 68, 3);
      fillTriangle(set, 77, 28, 77, 68, 44, 68, 6);
    },
  },
  {
    id: 5,
    name: 'Desert Cactus',
    chapter: 'Coastal',
    mysteryCount: 0,
    config: { cols: 8, rows: 5, colorCount: 5, maxDockSlots: 5 },
    seed: 505,
    desiredBuses: 15,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 0, w, 30, 6); // Crisp high-horizon sky band
      fillCircle(set, 34, 28, 15, 1); // Warm desert sun
      fillEllipse(set, 128, 32, 16, 7, 7); // Drift cloud
      // Distant layered dune ridge + foreground sand
      for (let x = 0; x < w; x++) {
        const dyBack = 80 + Math.cos(x * 0.032) * 5;
        fillRect(set, x, dyBack, 1, h - dyBack, 1);
        const dy = 90 + Math.sin(x * 0.045) * 6;
        fillRect(set, x, dy, 1, h - dy, 3);
      }
      // Saguaro cactus with clean sunlit rib line
      fillStrokeLine(set, 80, 98, 80, 26, 10, 4);
      fillStrokeLine(set, 80, 62, 50, 62, 6.5, 4);
      fillStrokeLine(set, 50, 62, 50, 40, 6.5, 4);
      fillStrokeLine(set, 80, 52, 110, 52, 6.5, 4);
      fillStrokeLine(set, 110, 52, 110, 32, 6.5, 4);
      fillRect(set, 78, 32, 4, 62, 6);
      fillCircle(set, 80, 18, 7, 1); // Cactus crown bloom
    },
  },
  {
    id: 6,
    name: 'Rubber Duck',
    chapter: 'Coastal',
    mysteryCount: 0,
    config: { cols: 8, rows: 5, colorCount: 6, maxDockSlots: 5 },
    seed: 606,
    desiredBuses: 15,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 86, w, h - 86, 2);
      fillRect(set, 0, 86, w, 8, 6);
      // Duck body & head
      fillEllipse(set, 76, 74, 34, 22, 3);
      fillTriangle(set, 40, 64, 52, 76, 36, 80, 3); // Tail
      fillCircle(set, 96, 42, 17, 3);
      fillTriangle(set, 110, 39, 132, 44, 110, 49, 1); // Beak
      fillEllipse(set, 72, 76, 16, 10, 4); // Wing accent
      fillCircle(set, 102, 38, 3, 2); // Eye
    },
  },
  {
    id: 7,
    name: 'Lighthouse',
    chapter: 'Coastal',
    mysteryCount: 0,
    config: { cols: 8, rows: 6, colorCount: 5, maxDockSlots: 5 },
    seed: 707,
    desiredBuses: 16,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2); // Deep cobalt night sky
      fillRect(set, 0, 94, w, h - 94, 6); // Bright lagoon sea
      fillRect(set, 102, 104, 42, 4, 3); // Moon/beam shimmer
      fillRect(set, 114, 113, 28, 3, 7);
      fillCircle(set, 28, 25, 11, 7); // Moon
      fillCircle(set, 52, 18, 3, 7);
      fillCircle(set, 128, 72, 3, 7);
      // Warm light beam
      fillTriangle(set, 86, 36, 160, 12, 160, 60, 3);
      // Rocky headland mound
      fillEllipse(set, 80, 98, 42, 12, 2);
      // Striped lighthouse tower with gallery rim
      fillQuad(set, 64, 96, 96, 96, 90, 44, 70, 44, 7);
      fillQuad(set, 66, 82, 94, 82, 92, 68, 68, 68, 1);
      fillQuad(set, 69, 56, 91, 56, 90, 44, 70, 44, 1);
      fillRect(set, 65, 42, 30, 4, 2); // Gallery balcony
      fillRect(set, 72, 29, 16, 13, 3); // Lantern room
      fillTriangle(set, 66, 29, 94, 29, 80, 14, 1); // Roof cone
    },
  },
  {
    id: 8,
    name: 'Hot Air Balloon',
    chapter: 'Coastal',
    mysteryCount: 1,
    config: { cols: 8, rows: 6, colorCount: 6, maxDockSlots: 5 },
    seed: 808,
    desiredBuses: 17,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      // Soft side clouds for depth & motion
      fillEllipse(set, 24, 36, 16, 7, 6);
      fillEllipse(set, 138, 48, 18, 7, 6);
      // Rolling hills
      fillEllipse(set, 38, 120, 70, 28, 4);
      fillEllipse(set, 124, 122, 68, 26, 6);
      // Bold balloon envelope with sunlit panels
      fillCircle(set, 80, 44, 33, 1);
      fillEllipse(set, 80, 44, 22, 33, 5);
      fillEllipse(set, 80, 44, 11, 33, 3);
      // Tapered collar & wicker basket
      fillRect(set, 72, 75, 16, 4, 1);
      fillRect(set, 70, 86, 20, 14, 3);
      fillRect(set, 70, 86, 20, 4, 5);
      fillStrokeLine(set, 73, 78, 73, 86, 1.5, 5);
      fillStrokeLine(set, 87, 78, 87, 86, 1.5, 5);
    },
  },
  {
    id: 9,
    name: 'Tropical Palm',
    chapter: 'Coastal',
    mysteryCount: 1,
    config: { cols: 8, rows: 6, colorCount: 5, maxDockSlots: 5 },
    seed: 909,
    desiredBuses: 18,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillCircle(set, 34, 28, 15, 3); // Sun
      fillRect(set, 0, 86, 86, 22, 2); // Sea
      fillRect(set, 0, 102, w, h - 102, 3); // Beach
      fillEllipse(set, 118, 106, 50, 16, 3);
      // Curved trunk
      fillStrokeLine(set, 96, 104, 88, 44, 5, 1);
      // Palm fronds
      fillEllipse(set, 64, 42, 24, 8, 4);
      fillEllipse(set, 112, 42, 24, 8, 4);
      fillEllipse(set, 72, 28, 18, 8, 4);
      fillEllipse(set, 104, 28, 18, 8, 4);
      fillCircle(set, 88, 40, 9, 4);
    },
  },

  // Chapter 2: Nature & Play (10..18)
  {
    id: 10,
    name: 'Rocket Launch',
    chapter: 'Nature & Play',
    mysteryCount: 1,
    config: { cols: 8, rows: 6, colorCount: 5, maxDockSlots: 5 },
    seed: 1010,
    desiredBuses: 18,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2); // Deep cobalt space
      fillCircle(set, 24, 24, 5, 7);
      fillCircle(set, 134, 32, 6, 7);
      fillCircle(set, 122, 68, 3, 3);
      fillCircle(set, 36, 62, 3, 6);
      // Outer coral + bright marigold exhaust plume
      fillTriangle(set, 60, 92, 100, 92, 80, 124, 1);
      fillTriangle(set, 68, 92, 92, 92, 80, 118, 3);
      fillCircle(set, 44, 114, 16, 7);
      fillCircle(set, 116, 114, 16, 7);
      // Rocket body, collar band & fins
      fillTriangle(set, 64, 70, 40, 94, 64, 94, 1);
      fillTriangle(set, 96, 70, 120, 94, 96, 94, 1);
      fillRect(set, 64, 36, 32, 56, 7);
      fillRect(set, 64, 80, 32, 5, 1);
      fillTriangle(set, 64, 36, 96, 36, 80, 10, 1);
      fillCircle(set, 80, 56, 11, 1);
      fillCircle(set, 80, 56, 8, 6);
    },
  },
  {
    id: 11,
    name: 'Ice Cream Cone',
    chapter: 'Nature & Play',
    mysteryCount: 1,
    config: { cols: 9, rows: 6, colorCount: 6, maxDockSlots: 5 },
    seed: 1111,
    desiredBuses: 19,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 96, w, h - 96, 6);
      fillTriangle(set, 54, 62, 106, 62, 80, 118, 3); // Waffle cone
      fillCircle(set, 66, 56, 18, 1); // Strawberry scoop
      fillCircle(set, 94, 56, 18, 4); // Mint scoop
      fillCircle(set, 80, 36, 18, 5); // Plum scoop
      fillCircle(set, 80, 16, 7, 1); // Cherry
    },
  },
  {
    id: 12,
    name: 'Mountain Peak',
    chapter: 'Nature & Play',
    mysteryCount: 2,
    config: { cols: 9, rows: 6, colorCount: 6, maxDockSlots: 5 },
    seed: 1212,
    desiredBuses: 20,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillCircle(set, 32, 26, 13, 1); // Warm coral sun
      // Layered peaks with sunlit snow caps
      fillTriangle(set, 0, 104, 102, 104, 54, 36, 2);
      fillTriangle(set, 38, 56, 68, 56, 54, 36, 7); // Secondary snow cap
      fillTriangle(set, 56, 104, 160, 104, 106, 22, 5);
      fillTriangle(set, 86, 50, 126, 50, 106, 22, 7); // Primary snow cap
      fillRect(set, 0, 104, w, h - 104, 6); // Alpine lake
      fillRect(set, 18, 112, 44, 4, 7); // Lake reflection shimmer
      fillEllipse(set, 44, 106, 48, 11, 4); // Pine ridge
    },
  },
  {
    id: 13,
    name: 'Koi Pond',
    chapter: 'Nature & Play',
    mysteryCount: 2,
    config: { cols: 9, rows: 6, colorCount: 7, maxDockSlots: 5 },
    seed: 1313,
    desiredBuses: 21,
    paint: (set, w, h) => {
      fillBg(set, w, h, 6); // Pond teal
      fillCircle(set, 28, 92, 18, 4); // Lilypad
      fillCircle(set, 132, 32, 16, 4); // Lilypad
      fillCircle(set, 132, 32, 6, 5); // Lotus
      // Koi 1 (Coral + Cream)
      fillEllipse(set, 54, 52, 24, 12, 1);
      fillTriangle(set, 28, 44, 28, 60, 38, 52, 7);
      fillCircle(set, 62, 52, 6, 7);
      // Koi 2 (Marigold + Cobalt)
      fillEllipse(set, 104, 76, 24, 12, 3);
      fillTriangle(set, 130, 68, 130, 84, 120, 76, 2);
      fillCircle(set, 96, 76, 6, 7);
    },
  },
  {
    id: 14,
    name: 'Pixel Castle',
    chapter: 'Nature & Play',
    mysteryCount: 2,
    config: { cols: 9, rows: 7, colorCount: 7, maxDockSlots: 5 },
    seed: 1414,
    desiredBuses: 22,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 104, w, h - 104, 4); // Lawn
      fillRect(set, 26, 44, 26, 60, 2);
      fillRect(set, 108, 44, 26, 60, 2);
      fillRect(set, 52, 58, 56, 46, 5);
      fillRect(set, 68, 76, 24, 28, 3); // Gate
      fillTriangle(set, 22, 44, 56, 44, 39, 18, 1);
      fillTriangle(set, 104, 44, 138, 44, 121, 18, 1);
      fillCircle(set, 80, 26, 10, 6);
    },
  },
  {
    id: 15,
    name: 'Grand Arch',
    chapter: 'Nature & Play',
    mysteryCount: 2,
    config: { cols: 9, rows: 7, colorCount: 7, maxDockSlots: 5 },
    seed: 1515,
    desiredBuses: 23,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      const cx = w * 0.5;
      const cy = h - 12;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dist = Math.hypot(x - cx, y - cy);
          if (dist <= 74 && dist > 62) set(x, y, 1);
          else if (dist <= 62 && dist > 50) set(x, y, 3);
          else if (dist <= 50 && dist > 38) set(x, y, 4);
          else if (dist <= 38 && dist > 26) set(x, y, 6);
          else if (dist <= 26 && dist > 14) set(x, y, 2);
          else if (dist <= 14) set(x, y, 5);
        }
      }
    },
  },
  {
    id: 16,
    name: 'Starry Swirl',
    chapter: 'Nature & Play',
    mysteryCount: 2,
    config: { cols: 10, rows: 7, colorCount: 6, maxDockSlots: 5 },
    seed: 1616,
    desiredBuses: 24,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      for (let y = 0; y < h - 22; y++) {
        for (let x = 0; x < w; x++) {
          const swirl = Math.sin(x * 0.065 + Math.cos(y * 0.08) * 1.6);
          if (swirl > 0.35) set(x, y, 6);
          else if (swirl > -0.25) set(x, y, 2);
          else set(x, y, 5);
        }
      }
      fillCrescent(set, 128, 28, 15, -7, -3, 3); // Crescent moon
      fillStar(set, 38, 34, 11, 5, 5, 7);
      fillCircle(set, 78, 26, 6, 3);
      fillRect(set, 0, h - 22, w, 22, 4); // Hills
      fillTriangle(set, 20, h - 22, 46, h - 22, 33, 52, 4); // Cypress silhouette
    },
  },
  {
    id: 17,
    name: 'Tulip Vase',
    chapter: 'Nature & Play',
    mysteryCount: 2,
    config: { cols: 10, rows: 7, colorCount: 7, maxDockSlots: 5 },
    seed: 1717,
    desiredBuses: 25,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 104, w, h - 104, 3); // Tablecloth
      fillQuad(set, 56, 72, 104, 72, 94, 114, 66, 114, 6); // Vase
      fillRect(set, 77, 36, 6, 36, 4);
      fillStrokeLine(set, 80, 68, 54, 40, 2.5, 4);
      fillStrokeLine(set, 80, 68, 106, 40, 2.5, 4);
      fillCircle(set, 80, 28, 14, 1);
      fillCircle(set, 52, 36, 12, 3);
      fillCircle(set, 108, 36, 12, 5);
      fillCircle(set, 80, 88, 8, 2); // Vase badge
    },
  },
  {
    id: 18,
    name: 'Sea Turtle',
    chapter: 'Nature & Play',
    mysteryCount: 2,
    config: { cols: 10, rows: 7, colorCount: 5, maxDockSlots: 5 },
    seed: 1818,
    desiredBuses: 26,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2); // Deep ocean
      fillRect(set, 0, 0, w, 18, 6); // Sunlit surface
      fillRect(set, 0, 106, w, h - 106, 7); // Seafloor sand
      // Flippers
      fillEllipse(set, 56, 40, 14, 10, 6);
      fillEllipse(set, 100, 38, 14, 10, 6);
      fillEllipse(set, 58, 82, 12, 9, 6);
      fillEllipse(set, 98, 82, 12, 9, 6);
      fillEllipse(set, 116, 60, 13, 10, 6); // Head
      // Shell
      fillEllipse(set, 78, 60, 30, 24, 4);
      fillEllipse(set, 78, 60, 18, 14, 3);
    },
  },

  // Chapter 3: Gallery (19..27)
  {
    id: 19,
    name: 'Campfire Night',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 10, rows: 7, colorCount: 7, maxDockSlots: 5 },
    seed: 1919,
    desiredBuses: 26,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      fillCircle(set, 28, 24, 10, 7); // Moon
      fillCircle(set, 124, 22, 3, 7);
      // Tiered pine silhouettes
      fillTriangle(set, 8, 102, 56, 102, 32, 62, 4);
      fillTriangle(set, 14, 78, 50, 78, 32, 40, 4);
      fillTriangle(set, 104, 102, 152, 102, 128, 62, 5);
      fillTriangle(set, 110, 78, 146, 78, 128, 40, 5);
      fillRect(set, 0, 102, w, h - 102, 6); // Ground reflection
      // Campfire flame + glowing embers
      fillTriangle(set, 56, 100, 104, 100, 80, 40, 1); // Outer flame
      fillTriangle(set, 66, 100, 94, 100, 80, 62, 3); // Inner flame
      fillRect(set, 58, 99, 44, 7, 5); // Crossed logs
      fillCircle(set, 72, 32, 3, 3);
      fillCircle(set, 89, 28, 3, 1);
    },
  },
  {
    id: 20,
    name: 'Butterfly Wing',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 10, rows: 7, colorCount: 7, maxDockSlots: 5 },
    seed: 2020,
    desiredBuses: 27,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillCircle(set, 52, 44, 26, 5);
      fillCircle(set, 108, 44, 26, 5);
      fillCircle(set, 56, 82, 22, 1);
      fillCircle(set, 104, 82, 22, 1);
      fillCircle(set, 52, 44, 11, 3);
      fillCircle(set, 108, 44, 11, 3);
      fillCircle(set, 56, 82, 9, 6);
      fillCircle(set, 104, 82, 9, 6);
      fillRect(set, 75, 28, 10, 68, 2);
      fillRect(set, 0, 108, w, h - 108, 4);
    },
  },
  {
    id: 21,
    name: 'Paper Crane',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 10, rows: 8, colorCount: 6, maxDockSlots: 5 },
    seed: 2121,
    desiredBuses: 28,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 106, w, h - 106, 6);
      fillTriangle(set, 32, 66, 98, 66, 70, 18, 1);
      fillTriangle(set, 64, 66, 132, 66, 108, 26, 3);
      fillTriangle(set, 46, 66, 114, 66, 80, 104, 2);
      fillTriangle(set, 18, 48, 46, 66, 34, 30, 5);
    },
  },
  {
    id: 22,
    name: 'Coral Reef',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 10, rows: 8, colorCount: 7, maxDockSlots: 5 },
    seed: 2222,
    desiredBuses: 29,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      fillRect(set, 0, 102, w, h - 102, 7); // Sand floor
      fillStrokeLine(set, 36, 102, 36, 44, 7, 1);
      fillCircle(set, 36, 40, 14, 1);
      fillStrokeLine(set, 80, 102, 80, 34, 8, 5);
      fillCircle(set, 80, 30, 16, 5);
      fillStrokeLine(set, 124, 102, 124, 48, 7, 4);
      fillCircle(set, 124, 44, 14, 4);
      fillCircle(set, 58, 70, 10, 3);
      fillCircle(set, 104, 74, 10, 6);
    },
  },
  {
    id: 23,
    name: 'Vintage Camera',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 10, rows: 8, colorCount: 7, maxDockSlots: 5 },
    seed: 2323,
    desiredBuses: 30,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 22, 38, 116, 68, 2);
      fillRect(set, 38, 24, 34, 14, 3);
      fillRect(set, 110, 26, 20, 12, 1);
      fillCircle(set, 80, 72, 28, 6);
      fillCircle(set, 80, 72, 18, 5);
      fillCircle(set, 80, 72, 9, 3);
      fillRect(set, 0, 106, w, h - 106, 4);
    },
  },
  {
    id: 24,
    name: 'Ferris Wheel',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 11, rows: 8, colorCount: 6, maxDockSlots: 5 },
    seed: 2424,
    desiredBuses: 31,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillTriangle(set, 50, 118, 110, 118, 80, 56, 2);
      const cx = 80;
      const cy = 56;
      for (let y = 14; y <= 98; y++) {
        for (let x = 36; x <= 124; x++) {
          const d = Math.hypot(x - cx, y - cy);
          if (d >= 34 && d <= 42) set(x, y, 6);
        }
      }
      for (let a = 0; a < 6; a++) {
        const ang = (a * Math.PI) / 3;
        fillCircle(set, cx + Math.cos(ang) * 38, cy + Math.sin(ang) * 38, 9, 1 + (a % 4));
      }
      fillCircle(set, cx, cy, 10, 3);
    },
  },
  {
    id: 25,
    name: 'Autumn Fox',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 11, rows: 8, colorCount: 6, maxDockSlots: 5 },
    seed: 2525,
    desiredBuses: 32,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 106, w, h - 106, 4);
      // Pointed ears with cobalt tips
      fillTriangle(set, 36, 56, 68, 56, 42, 16, 1);
      fillTriangle(set, 39, 34, 53, 34, 42, 16, 2);
      fillTriangle(set, 92, 56, 124, 56, 118, 16, 1);
      fillTriangle(set, 107, 34, 121, 34, 118, 16, 2);
      // Fox head silhouette & warm cheek accents
      fillTriangle(set, 32, 54, 128, 54, 80, 108, 1);
      fillEllipse(set, 54, 74, 16, 10, 3);
      fillEllipse(set, 106, 74, 16, 10, 3);
      fillTriangle(set, 68, 48, 92, 48, 80, 74, 3); // Forehead diamond
      // Eyes & button nose
      fillCircle(set, 64, 64, 4, 2);
      fillCircle(set, 96, 64, 4, 2);
      fillCircle(set, 80, 96, 8, 2);
      fillCircle(set, 26, 26, 10, 5); // Floating berry moon accent
    },
  },
  {
    id: 26,
    name: 'Modern Portrait',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 11, rows: 8, colorCount: 7, maxDockSlots: 5 },
    seed: 2626,
    desiredBuses: 33,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 102, w, h - 102, 6);
      fillRect(set, 22, 22, 50, 74, 2);
      fillRect(set, 88, 22, 50, 74, 3);
      fillCircle(set, 80, 62, 32, 1);
      fillRect(set, 62, 52, 36, 20, 5);
      fillCircle(set, 80, 30, 14, 4);
    },
  },
  {
    id: 27,
    name: 'Toucan Perch',
    chapter: 'Gallery',
    mysteryCount: 4,
    config: { cols: 11, rows: 8, colorCount: 7, maxDockSlots: 5 },
    seed: 2727,
    desiredBuses: 34,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 104, w, h - 104, 4);
      fillCircle(set, 58, 68, 28, 2);
      fillCircle(set, 62, 42, 18, 2);
      fillCircle(set, 62, 44, 10, 6);
      fillTriangle(set, 76, 32, 76, 54, 134, 48, 3);
      fillTriangle(set, 110, 40, 110, 50, 134, 48, 1);
      fillCircle(set, 28, 26, 12, 5);
    },
  },
  // Chapter 4: Mega Lots (28..36)
  {
    id: 28,
    name: 'Stained Glass',
    chapter: 'Mega Lots',
    mysteryCount: 4,
    config: { cols: 11, rows: 8, colorCount: 7, maxDockSlots: 5 },
    seed: 2828,
    desiredBuses: 34,
    paint: (set, w, h) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const band = Math.floor(x / 22) + Math.floor(y / 24);
          set(x, y, 1 + (band % 7));
        }
      }
    },
  },
  {
    id: 29,
    name: 'Saturn Rings',
    chapter: 'Mega Lots',
    mysteryCount: 4,
    config: { cols: 12, rows: 8, colorCount: 7, maxDockSlots: 5 },
    seed: 2929,
    desiredBuses: 36,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      const cx = 80;
      const cy = 62;
      fillCircle(set, cx, cy, 30, 3);
      for (let y = 34; y <= 90; y++) {
        for (let x = 16; x < w - 16; x++) {
          const dx = (x - cx) * 0.44;
          const dy = y - cy;
          const d = Math.hypot(dx, dy);
          if (d >= 16 && d <= 28) set(x, y, 6);
        }
      }
      fillCircle(set, cx, cy, 20, 1);
      fillCircle(set, 28, 28, 10, 5);
      fillStar(set, 132, 28, 10, 4, 5, 7);
      fillRect(set, 0, 108, w, h - 108, 4);
    },
  },
  {
    id: 30,
    name: 'Sunburst Finale',
    chapter: 'Mega Lots',
    mysteryCount: 4,
    config: { cols: 12, rows: 8, colorCount: 7, maxDockSlots: 5 },
    seed: 3030,
    desiredBuses: 37,
    paint: (set, w, h) => {
      const cx = w * 0.5;
      const cy = h * 0.52;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const ang = Math.atan2(y - cy, x - cx) + Math.PI;
          const sector = Math.floor((ang / (Math.PI * 2)) * 14);
          set(x, y, 1 + (sector % 7));
        }
      }
      fillCircle(set, cx, cy, 20, 3);
    },
  },
  {
    id: 31,
    name: 'Emerald Dragon',
    chapter: 'Mega Lots',
    mysteryCount: 5,
    config: { cols: 12, rows: 9, colorCount: 6, maxDockSlots: 5 },
    seed: 3131,
    desiredBuses: 38,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillCircle(set, 128, 26, 13, 1);
      for (let x = 18; x <= 134; x++) {
        const cy = 62 + Math.sin(x * 0.065) * 24;
        fillCircle(set, x, cy, 11, 4);
        if (x % 14 < 5) fillCircle(set, x, cy - 11, 5, 3);
      }
      fillCircle(set, 30, 54, 15, 6);
      fillTriangle(set, 14, 48, 30, 42, 24, 62, 1);
      fillRect(set, 0, 106, w, h - 106, 2);
    },
  },
  {
    id: 32,
    name: 'Alpine Express',
    chapter: 'Mega Lots',
    mysteryCount: 5,
    config: { cols: 12, rows: 9, colorCount: 7, maxDockSlots: 5 },
    seed: 3232,
    desiredBuses: 39,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillTriangle(set, 0, 96, 86, 96, 44, 24, 2);
      fillTriangle(set, 56, 96, 160, 96, 112, 16, 6);
      fillTriangle(set, 96, 42, 128, 42, 112, 16, 7);
      fillRect(set, 0, 88, w, 10, 3);
      fillRect(set, 44, 70, 34, 18, 1);
      fillRect(set, 84, 72, 28, 16, 5);
      fillRect(set, 118, 72, 28, 16, 4);
      fillCircle(set, 54, 52, 8, 7);
      fillCircle(set, 64, 42, 10, 7);
      fillRect(set, 0, 98, w, h - 98, 4);
    },
  },
  {
    id: 33,
    name: 'Harbor Sunset',
    chapter: 'Mega Lots',
    mysteryCount: 5,
    config: { cols: 12, rows: 9, colorCount: 7, maxDockSlots: 5 },
    seed: 3333,
    desiredBuses: 40,
    paint: (set, w, h) => {
      fillBg(set, w, h, 3);
      fillRect(set, 0, 0, w, 34, 5);
      fillCircle(set, 80, 62, 24, 1);
      fillRect(set, 0, 68, w, h - 68, 2);
      for (let y = 72; y < 110; y += 8) {
        fillRect(set, 60 + (y % 12), y, 36 - (y - 72) * 0.4, 4, 3);
      }
      fillQuad(set, 16, 68, 54, 68, 46, 80, 22, 80, 7);
      fillTriangle(set, 35, 34, 35, 64, 52, 64, 7);
      fillRect(set, 114, 42, 28, 26, 4);
      fillRect(set, 0, 112, w, h - 112, 6);
    },
  },
  {
    id: 34,
    name: 'Prism Cathedral',
    chapter: 'Mega Lots',
    mysteryCount: 6,
    config: { cols: 12, rows: 9, colorCount: 7, maxDockSlots: 5 },
    seed: 3434,
    desiredBuses: 40,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      fillCircle(set, 80, 42, 26, 3);
      fillCircle(set, 80, 42, 18, 1);
      fillCircle(set, 80, 42, 10, 7);
      fillRect(set, 20, 32, 24, 76, 6);
      fillTriangle(set, 20, 32, 44, 32, 32, 14, 5);
      fillRect(set, 116, 32, 24, 76, 4);
      fillTriangle(set, 116, 32, 140, 32, 128, 14, 5);
      fillRect(set, 58, 74, 44, 34, 5);
      fillRect(set, 0, 108, w, h - 108, 7);
    },
  },
  {
    id: 35,
    name: 'Aurora Peaks',
    chapter: 'Mega Lots',
    mysteryCount: 6,
    config: { cols: 12, rows: 9, colorCount: 6, maxDockSlots: 5 },
    seed: 3535,
    desiredBuses: 41,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      for (let x = 0; x < w; x++) {
        const yTop = 18 + Math.sin(x * 0.055) * 10;
        for (let y = Math.round(yTop); y < Math.round(yTop + 34); y++) {
          set(x, y, y < yTop + 18 ? 4 : 6);
        }
        const yBand2 = 34 + Math.cos(x * 0.045) * 9;
        for (let y = Math.round(yBand2); y < Math.round(yBand2 + 12); y++) {
          set(x, y, 5);
        }
      }
      fillStar(set, 26, 16, 6, 3, 4, 7);
      fillStar(set, 134, 18, 6, 3, 4, 7);
      fillTriangle(set, 0, 108, 92, 108, 46, 62, 7);
      fillTriangle(set, 62, 108, 160, 108, 114, 56, 3);
      fillRect(set, 0, 108, w, h - 108, 6);
    },
  },
  {
    id: 36,
    name: 'Masterpiece Finale',
    chapter: 'Mega Lots',
    mysteryCount: 6,
    config: { cols: 12, rows: 9, colorCount: 7, maxDockSlots: 5 },
    seed: 3636,
    desiredBuses: 42,
    paint: (set, w, h) => {
      const cx = w * 0.5;
      const cy = h * 0.5;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const d = Math.hypot(x - cx, y - cy);
          const ang = Math.atan2(y - cy, x - cx) + Math.PI;
          const ring = Math.floor(d / 14);
          const wedge = Math.floor((ang / (Math.PI * 2)) * 12);
          set(x, y, 1 + ((ring + wedge) % 7));
        }
      }
      fillCircle(set, cx, cy, 16, 7);
      fillStar(set, cx, cy, 13, 6, 5, 3);
    },
  },

  // Chapter 5: Master Lots (37..45)
  {
    id: 37,
    name: 'Origami Phoenix',
    chapter: 'Master Lots',
    mysteryCount: 7,
    config: { cols: 12, rows: 9, colorCount: 7, maxDockSlots: 4 },
    seed: 3737,
    desiredBuses: 42,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2); // Cobalt night dusk
      fillRect(set, 0, 0, w, 34, 5); // Plum upper dusk
      fillCircle(set, 80, 58, 44, 6); // Teal halo
      fillCircle(set, 80, 58, 34, 7); // Cream crest
      // Crimson & marigold folded origami wings
      fillTriangle(set, 12, 34, 76, 58, 36, 86, 1);
      fillTriangle(set, 148, 34, 84, 58, 124, 86, 1);
      fillTriangle(set, 26, 22, 74, 50, 44, 56, 3);
      fillTriangle(set, 134, 22, 86, 50, 116, 56, 3);
      // Central body, head & streaming tail feathers
      fillQuad(set, 70, 44, 90, 44, 86, 92, 74, 92, 1);
      fillTriangle(set, 72, 44, 88, 44, 80, 22, 3);
      fillTriangle(set, 64, 92, 96, 92, 80, 120, 3);
      fillTriangle(set, 50, 124, 70, 92, 62, 124, 4);
      fillTriangle(set, 110, 124, 90, 92, 98, 124, 4);
      fillCircle(set, 80, 38, 6, 7);
    },
  },
  {
    id: 38,
    name: 'Volcano Caldera',
    chapter: 'Master Lots',
    mysteryCount: 7,
    config: { cols: 12, rows: 9, colorCount: 7, maxDockSlots: 5 },
    seed: 3838,
    desiredBuses: 44,
    paint: (set, w, h) => {
      fillBg(set, w, h, 5); // Plum night sky
      fillRect(set, 0, 32, w, 46, 2); // Deep cobalt horizon
      fillCircle(set, 26, 22, 9, 7); // Crescent glow moon
      // Ash plume & fiery eruption
      fillCircle(set, 80, 24, 20, 7);
      fillCircle(set, 64, 30, 13, 3);
      fillCircle(set, 96, 30, 13, 1);
      // Terraced teal & emerald volcanic slopes
      fillTriangle(set, 0, h, 160, h, 80, 44, 6);
      fillTriangle(set, 18, h, 142, h, 80, 52, 4);
      // Caldera rim & cascading lava rivers
      fillQuad(set, 62, 48, 98, 48, 108, 64, 52, 64, 1);
      fillStrokeLine(set, 80, 52, 54, 114, 5, 1);
      fillStrokeLine(set, 80, 52, 106, 114, 5, 3);
      fillStrokeLine(set, 80, 56, 80, 118, 4, 3);
      fillRect(set, 0, 112, w, h - 112, 2);
    },
  },
  {
    id: 39,
    name: 'Tidal Clockwork',
    chapter: 'Master Lots',
    mysteryCount: 7,
    config: { cols: 12, rows: 9, colorCount: 7, maxDockSlots: 4 },
    seed: 3939,
    desiredBuses: 44,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      const drawGear = (cx: number, cy: number, rOuter: number, rInner: number, teeth: number, cBody: number, cCore: number) => {
        for (let t = 0; t < teeth; t++) {
          const ang = (t * 2 * Math.PI) / teeth;
          fillCircle(set, cx + Math.cos(ang) * rOuter, cy + Math.sin(ang) * rOuter, 5.5, cBody);
        }
        fillCircle(set, cx, cy, rOuter - 2, cBody);
        fillCircle(set, cx, cy, rInner, cCore);
      };
      // Interlocking radial gears cycling all 7 palette colors
      drawGear(42, 42, 26, 12, 8, 6, 7);
      drawGear(118, 42, 26, 12, 8, 4, 5);
      drawGear(42, 92, 22, 10, 8, 5, 1);
      drawGear(118, 92, 22, 10, 8, 1, 3);
      drawGear(80, 62, 30, 15, 10, 3, 7);
      fillCircle(set, 80, 62, 7, 1);
    },
  },
  {
    id: 40,
    name: 'Desert Oasis',
    chapter: 'Master Lots',
    mysteryCount: 8,
    config: { cols: 13, rows: 9, colorCount: 7, maxDockSlots: 5 },
    seed: 4040,
    desiredBuses: 45,
    paint: (set, w, h) => {
      fillBg(set, w, h, 5); // Plum twilight sky
      fillRect(set, 0, 28, w, 34, 1); // Coral dusk band
      fillCrescent(set, 128, 22, 12, -5, -2, 7);
      // Sweeping golden dunes
      for (let x = 0; x < w; x++) {
        const yDune = 56 + Math.sin(x * 0.05) * 8;
        fillRect(set, x, yDune, 1, h - yDune, 3);
      }
      // Turquoise oasis basin & cream shoreline
      fillEllipse(set, 80, 96, 52, 20, 7);
      fillEllipse(set, 80, 96, 44, 15, 6);
      fillEllipse(set, 80, 98, 28, 8, 2);
      // Twin palms + patterned nomad tent
      fillStrokeLine(set, 32, 94, 24, 46, 3.5, 5);
      fillEllipse(set, 16, 44, 14, 5, 4);
      fillEllipse(set, 34, 42, 14, 5, 4);
      fillTriangle(set, 112, 90, 148, 90, 130, 56, 1);
      fillTriangle(set, 124, 90, 136, 90, 130, 68, 7);
    },
  },
  {
    id: 41,
    name: 'Astral Compass',
    chapter: 'Master Lots',
    mysteryCount: 8,
    config: { cols: 13, rows: 9, colorCount: 7, maxDockSlots: 4 },
    seed: 4141,
    desiredBuses: 46,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      const cx = w * 0.5;
      const cy = h * 0.5;
      // Concentric star-chart rings
      fillCircle(set, cx, cy, 56, 5);
      fillCircle(set, cx, cy, 46, 6);
      fillCircle(set, cx, cy, 36, 7);
      fillCircle(set, cx, cy, 24, 2);
      // Corner constellation badges
      fillStar(set, 20, 20, 8, 3.5, 4, 3);
      fillStar(set, 140, 20, 8, 3.5, 4, 1);
      fillStar(set, 20, 104, 8, 3.5, 4, 4);
      fillStar(set, 140, 104, 8, 3.5, 4, 7);
      // 8-point compass rose
      fillStar(set, cx, cy, 50, 14, 4, 1);
      fillStar(set, cx, cy, 34, 11, 4, 3);
      fillCircle(set, cx, cy, 9, 4);
      fillCircle(set, cx, cy, 4, 7);
    },
  },
  {
    id: 42,
    name: 'Koi Lanterns',
    chapter: 'Master Lots',
    mysteryCount: 8,
    config: { cols: 13, rows: 9, colorCount: 7, maxDockSlots: 5 },
    seed: 4242,
    desiredBuses: 47,
    paint: (set, w, h) => {
      fillBg(set, w, h, 5); // Twilight sky
      fillRect(set, 0, 56, w, h - 56, 2); // Deep reflection pond
      fillRect(set, 0, 56, w, 12, 6); // Shimmering surface
      // Hanging festival lanterns
      fillRect(set, 0, 14, w, 3, 7);
      for (const [lx, lc] of [
        [32, 1],
        [80, 3],
        [128, 1],
      ] as const) {
        fillStrokeLine(set, lx, 15, lx, 28, 1.5, 7);
        fillEllipse(set, lx, 38, 13, 15, lc);
        fillRect(set, lx - 6, 24, 12, 4, 7);
        fillRect(set, lx - 6, 51, 12, 4, 7);
        // Water reflection streak
        fillEllipse(set, lx, 74, 10, 8, lc);
      }
      // Lilypads & twin koi
      fillCircle(set, 26, 104, 14, 4);
      fillCircle(set, 134, 104, 14, 4);
      fillEllipse(set, 64, 100, 18, 9, 3);
      fillEllipse(set, 100, 96, 18, 9, 7);
    },
  },
  {
    id: 43,
    name: 'Prism Labyrinth',
    chapter: 'Master Lots',
    mysteryCount: 9,
    config: { cols: 13, rows: 10, colorCount: 7, maxDockSlots: 5 },
    seed: 4343,
    desiredBuses: 48,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      // Nested stepped concentric maze bands cycling all 7 colors
      const bands = [1, 2, 3, 4, 5, 6, 7];
      for (let b = 0; b < 7; b++) {
        const padX = b * 11;
        const padY = b * 8;
        const rw = w - padX * 2;
        const rh = h - padY * 2;
        if (rw <= 8 || rh <= 8) break;
        fillRect(set, padX, padY, rw, rh, bands[b]!);
      }
      // Clean labyrinth gate cutouts
      fillRect(set, 74, 0, 12, 54, 7);
      fillRect(set, 0, 56, 58, 12, 3);
      fillRect(set, 102, 56, 58, 12, 6);
      fillRect(set, 74, 72, 12, 52, 2);
      // Center jewel
      fillCircle(set, 80, 62, 14, 1);
      fillStar(set, 80, 62, 10, 4.5, 4, 3);
    },
  },
  {
    id: 44,
    name: 'Coral Citadel',
    chapter: 'Master Lots',
    mysteryCount: 9,
    config: { cols: 13, rows: 10, colorCount: 7, maxDockSlots: 4 },
    seed: 4444,
    desiredBuses: 48,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2); // Deep sea blue
      fillRect(set, 0, 0, w, 18, 6); // Sunlit surface
      fillRect(set, 0, 104, w, h - 104, 7); // Seafloor sand
      // Palace towers & domed citadel
      fillRect(set, 26, 46, 24, 58, 5);
      fillTriangle(set, 22, 46, 54, 46, 38, 24, 1);
      fillRect(set, 110, 46, 24, 58, 5);
      fillTriangle(set, 106, 46, 138, 46, 122, 24, 1);
      fillRect(set, 50, 56, 60, 48, 6);
      fillCircle(set, 80, 56, 22, 3);
      fillRect(set, 68, 76, 24, 28, 7);
      // Foreground coral reefs & bubbles
      fillCircle(set, 16, 98, 12, 4);
      fillCircle(set, 144, 98, 12, 4);
      fillCircle(set, 44, 20, 4, 7);
      fillCircle(set, 114, 20, 4, 7);
    },
  },
  {
    id: 45,
    name: 'Grand Kaleidoscope',
    chapter: 'Master Lots',
    mysteryCount: 9,
    config: { cols: 13, rows: 10, colorCount: 7, maxDockSlots: 4 },
    seed: 4545,
    desiredBuses: 50,
    isBoss: true,
    difficultyTag: 'boss',
    paint: (set, w, h) => {
      const cx = w * 0.5;
      const cy = h * 0.5;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const d = Math.hypot(dx, dy);
          const ang = Math.atan2(dy, dx) + Math.PI;
          const sector = Math.floor((ang / (Math.PI * 2)) * 16);
          const diamond = Math.floor((Math.abs(dx) + Math.abs(dy)) / 15);
          const ring = Math.floor(d / 16);
          set(x, y, 1 + ((sector + diamond + ring) % 7));
        }
      }
      fillCircle(set, cx, cy, 18, 2);
      fillStar(set, cx, cy, 15, 6.5, 8, 3);
      fillCircle(set, cx, cy, 5, 7);
    },
  },
  // Chapter 6: Grand Lots (46..54, 192x148)
  {
    id: 46,
    name: 'Canyon Viaduct',
    chapter: 'Grand Lots',
    mysteryCount: 9,
    config: { cols: 13, rows: 10, colorCount: 7, maxDockSlots: 5 },
    seed: 4646,
    desiredBuses: 52,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 0, w, h * 0.42, 6);
      fillCircle(set, w * 0.78, h * 0.22, w * 0.085, 3);
      fillTriangle(set, 0, h * 0.56, w * 0.36, h * 0.56, w * 0.14, h * 0.24, 1);
      fillTriangle(set, w * 0.62, h * 0.56, w, h * 0.56, w * 0.85, h * 0.26, 5);
      // Viaduct deck & arches
      fillRect(set, 0, h * 0.48, w, h * 0.12, 1);
      fillRect(set, 0, h * 0.60, w, h * 0.40, 2);
      for (let i = 0; i < 4; i++) {
        const ax = w * (0.14 + i * 0.24);
        fillRect(set, ax - w * 0.06, h * 0.56, w * 0.12, h * 0.28, 7);
        fillCircle(set, ax, h * 0.56, w * 0.06, 7);
      }
      fillRect(set, 0, h * 0.84, w, h * 0.16, 4);
    },
  },
  {
    id: 47,
    name: 'Stained Rose',
    chapter: 'Grand Lots',
    mysteryCount: 9,
    config: { cols: 14, rows: 10, colorCount: 7, maxDockSlots: 4 },
    seed: 4747,
    desiredBuses: 54,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      const cx = w * 0.5;
      const cy = h * 0.5;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const r = Math.hypot(dx, dy);
          const ang = Math.atan2(dy, dx) + Math.PI;
          const petal = Math.floor((ang / (Math.PI * 2)) * 12);
          if (r < h * 0.46) {
            set(x, y, 1 + ((petal + Math.floor(r / 15)) % 7));
          } else {
            set(x, y, (Math.floor(x / 18) + Math.floor(y / 18)) % 2 === 0 ? 5 : 6);
          }
        }
      }
      fillCircle(set, cx, cy, h * 0.14, 7);
      fillStar(set, cx, cy, h * 0.12, h * 0.055, 6, 3);
    },
  },
  {
    id: 48,
    name: 'Harbor Cranes',
    chapter: 'Grand Lots',
    mysteryCount: 10,
    config: { cols: 14, rows: 10, colorCount: 7, maxDockSlots: 5 },
    seed: 4848,
    desiredBuses: 56,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 0, w, h * 0.32, 3);
      fillCircle(set, w * 0.2, h * 0.2, w * 0.075, 1);
      // Cranes
      for (const [cx, cc] of [
        [w * 0.28, 1],
        [w * 0.68, 5],
      ] as const) {
        fillRect(set, cx - w * 0.025, h * 0.18, w * 0.05, h * 0.56, cc);
        fillStrokeLine(set, cx, h * 0.20, cx + w * 0.22, h * 0.12, w * 0.018, cc);
        fillStrokeLine(set, cx + w * 0.18, h * 0.14, cx + w * 0.18, h * 0.42, 1.5, 4);
      }
      // Stacked containers
      fillRect(set, w * 0.08, h * 0.58, w * 0.22, h * 0.16, 4);
      fillRect(set, w * 0.34, h * 0.58, w * 0.24, h * 0.16, 6);
      fillRect(set, w * 0.62, h * 0.58, w * 0.28, h * 0.16, 1);
      fillRect(set, 0, h * 0.74, w, h * 0.26, 2);
    },
  },
  {
    id: 49,
    name: 'Botanical Terrarium',
    chapter: 'Grand Lots',
    mysteryCount: 10,
    config: { cols: 14, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 4949,
    desiredBuses: 58,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      // Glass dome
      fillCircle(set, w * 0.5, h * 0.48, h * 0.42, 6);
      fillCircle(set, w * 0.5, h * 0.48, h * 0.36, 7);
      // Layered soil & moss
      fillRect(set, 0, h * 0.78, w, h * 0.22, 5);
      fillRect(set, 0, h * 0.70, w, h * 0.08, 4);
      // Succulents & blossoms
      fillCircle(set, w * 0.32, h * 0.54, w * 0.09, 4);
      fillCircle(set, w * 0.68, h * 0.52, w * 0.095, 4);
      fillStar(set, w * 0.5, h * 0.36, w * 0.11, w * 0.05, 6, 1);
      fillCircle(set, w * 0.5, h * 0.36, w * 0.04, 3);
      fillCircle(set, w * 0.15, h * 0.24, w * 0.06, 2);
      fillCircle(set, w * 0.85, h * 0.24, w * 0.06, 2);
    },
  },
  {
    id: 50,
    name: 'Skyline Tram',
    chapter: 'Grand Lots',
    mysteryCount: 10,
    config: { cols: 14, rows: 11, colorCount: 7, maxDockSlots: 5 },
    seed: 5050,
    desiredBuses: 60,
    paint: (set, w, h) => {
      fillBg(set, w, h, 6);
      fillRect(set, 0, 0, w, h * 0.28, 3);
      // City towers
      const towers: Array<[number, number, number, number]> = [
        [0.05, 0.14, 0.32, 2],
        [0.21, 0.15, 0.22, 5],
        [0.39, 0.16, 0.28, 7],
        [0.58, 0.14, 0.20, 2],
        [0.76, 0.18, 0.30, 4],
      ];
      for (const [tx, tw, ty, tc] of towers) {
        fillRect(set, w * tx, h * ty, w * tw, h * (0.76 - ty), tc);
      }
      // Cable & suspended tram
      fillStrokeLine(set, 0, h * 0.28, w, h * 0.18, 2, 7);
      fillRect(set, w * 0.42, h * 0.28, w * 0.18, h * 0.16, 1);
      fillRect(set, w * 0.45, h * 0.31, w * 0.12, h * 0.06, 7);
      fillRect(set, 0, h * 0.76, w, h * 0.24, 4);
    },
  },
  {
    id: 51,
    name: 'Clockwork Orrery',
    chapter: 'Grand Lots',
    mysteryCount: 11,
    config: { cols: 14, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 5151,
    desiredBuses: 61,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      const cx = w * 0.5;
      const cy = h * 0.5;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const d = Math.hypot(x - cx, y - cy);
          if (Math.abs(d - h * 0.40) < 3 || Math.abs(d - h * 0.26) < 3) {
            set(x, y, 7);
          }
        }
      }
      fillStar(set, cx, cy, h * 0.20, h * 0.10, 8, 3);
      fillCircle(set, cx, cy, h * 0.11, 1);
      fillCircle(set, cx - h * 0.26, cy - h * 0.08, h * 0.08, 6);
      fillCircle(set, cx + h * 0.36, cy + h * 0.14, h * 0.09, 4);
      fillCircle(set, cx + h * 0.14, cy - h * 0.34, h * 0.07, 5);
    },
  },
  {
    id: 52,
    name: 'Terracotta Bazaar',
    chapter: 'Grand Lots',
    mysteryCount: 11,
    config: { cols: 15, rows: 11, colorCount: 6, maxDockSlots: 5 },
    seed: 5252,
    desiredBuses: 62,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 0, w, h * 0.28, 6);
      // Striped market awnings
      for (let i = 0; i < 6; i++) {
        const ax = (w / 6) * i;
        fillRect(set, ax, h * 0.28, w / 6 + 1, h * 0.16, i % 2 === 0 ? 1 : 3);
      }
      // Archways & spice bowls
      fillRect(set, 0, h * 0.44, w, h * 0.34, 5);
      for (let i = 0; i < 3; i++) {
        const cx = w * (0.20 + i * 0.30);
        fillCircle(set, cx, h * 0.62, w * 0.09, 2 + (i % 3));
        fillCircle(set, cx, h * 0.62, w * 0.055, i === 0 ? 3 : i === 1 ? 4 : 1);
      }
      fillRect(set, 0, h * 0.78, w, h * 0.22, 4);
    },
  },
  {
    id: 53,
    name: 'Glacier Fjord',
    chapter: 'Grand Lots',
    mysteryCount: 12,
    config: { cols: 15, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 5353,
    desiredBuses: 63,
    paint: (set, w, h) => {
      fillBg(set, w, h, 5);
      // Aurora bands
      for (let x = 0; x < w; x++) {
        const ay = h * 0.16 + Math.sin(x * 0.045) * h * 0.06;
        fillRect(set, x, ay, 1, h * 0.08, 4);
        fillRect(set, x, ay + h * 0.06, 1, h * 0.05, 6);
      }
      // Snow peaks
      fillTriangle(set, 0, h * 0.68, w * 0.52, h * 0.68, w * 0.22, h * 0.26, 7);
      fillTriangle(set, w * 0.44, h * 0.68, w, h * 0.68, w * 0.76, h * 0.24, 7);
      fillTriangle(set, w * 0.26, h * 0.68, w * 0.72, h * 0.68, w * 0.48, h * 0.34, 6);
      // Deep fjord water & boat
      fillRect(set, 0, h * 0.68, w, h * 0.32, 2);
      fillQuad(set, w * 0.38, h * 0.74, w * 0.62, h * 0.74, w * 0.57, h * 0.83, w * 0.43, h * 0.83, 1);
      fillTriangle(set, w * 0.49, h * 0.54, w * 0.49, h * 0.73, w * 0.61, h * 0.73, 3);
    },
  },
  {
    id: 54,
    name: 'Grand Mosaic',
    chapter: 'Grand Lots',
    mysteryCount: 12,
    config: { cols: 15, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 5454,
    desiredBuses: 64,
    isBoss: true,
    difficultyTag: 'boss',
    paint: (set, w, h) => {
      const cx = w * 0.5;
      const cy = h * 0.5;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dx = Math.abs(x - cx);
          const dy = Math.abs(y - cy);
          const ring = Math.floor((dx * 0.8 + dy) / 14);
          const check = (Math.floor(x / 16) + Math.floor(y / 16)) % 2;
          set(x, y, 1 + ((ring + check * 2) % 7));
        }
      }
      fillCircle(set, cx, cy, h * 0.19, 2);
      fillStar(set, cx, cy, h * 0.15, h * 0.07, 8, 3);
      fillCircle(set, cx, cy, h * 0.05, 7);
    },
  },
  // Chapter 7: Colossus Lots (55..63, 224x172)
  {
    id: 55,
    name: 'Venetian Canal',
    chapter: 'Colossus Lots',
    mysteryCount: 11,
    config: { cols: 15, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 5555,
    desiredBuses: 64,
    paint: (set, w, h) => {
      fillBg(set, w, h, 6);
      fillCircle(set, w * 0.5, h * 0.22, h * 0.11, 3);
      // Canal facades
      fillRect(set, 0, h * 0.14, w * 0.28, h * 0.54, 1);
      fillRect(set, w * 0.12, h * 0.24, w * 0.18, h * 0.44, 7);
      fillRect(set, w * 0.72, h * 0.14, w * 0.28, h * 0.54, 5);
      fillRect(set, w * 0.66, h * 0.26, w * 0.16, h * 0.42, 3);
      // Canal water & arched bridge
      fillRect(set, 0, h * 0.66, w, h * 0.34, 2);
      fillRect(set, w * 0.30, h * 0.52, w * 0.40, h * 0.16, 7);
      fillCircle(set, w * 0.5, h * 0.68, h * 0.11, 2);
      fillQuad(set, w * 0.26, h * 0.80, w * 0.56, h * 0.80, w * 0.50, h * 0.89, w * 0.32, h * 0.89, 4);
    },
  },
  {
    id: 56,
    name: 'Coral Atoll',
    chapter: 'Colossus Lots',
    mysteryCount: 11,
    config: { cols: 15, rows: 11, colorCount: 7, maxDockSlots: 5 },
    seed: 5656,
    desiredBuses: 66,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      const cx = w * 0.5;
      const cy = h * 0.52;
      fillEllipse(set, cx, cy, w * 0.40, h * 0.36, 6);
      fillEllipse(set, cx, cy, w * 0.30, h * 0.27, 7);
      fillEllipse(set, cx, cy, w * 0.21, h * 0.18, 4);
      fillEllipse(set, cx, cy, w * 0.13, h * 0.11, 6);
      // Reef blooms
      fillCircle(set, w * 0.22, h * 0.36, w * 0.055, 1);
      fillCircle(set, w * 0.78, h * 0.66, w * 0.06, 1);
      fillCircle(set, w * 0.72, h * 0.28, w * 0.05, 3);
      fillCircle(set, w * 0.28, h * 0.74, w * 0.05, 5);
    },
  },
  {
    id: 57,
    name: 'Silk Pagoda',
    chapter: 'Colossus Lots',
    mysteryCount: 12,
    config: { cols: 15, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 5757,
    desiredBuses: 67,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 0, w, h * 0.44, 3);
      fillCircle(set, w * 0.20, h * 0.22, h * 0.11, 1);
      // 3-tier pagoda
      for (let tier = 0; tier < 3; tier++) {
        const ty = h * (0.28 + tier * 0.17);
        const halfW = w * (0.14 + tier * 0.06);
        fillTriangle(set, w * 0.5 - halfW - w * 0.06, ty + h * 0.07, w * 0.5 + halfW + w * 0.06, ty + h * 0.07, w * 0.5, ty - h * 0.05, 1);
        fillRect(set, w * 0.5 - halfW * 0.72, ty + h * 0.07, halfW * 1.44, h * 0.11, 5);
      }
      fillRect(set, 0, h * 0.78, w, h * 0.22, 2);
      fillCircle(set, w * 0.18, h * 0.86, h * 0.07, 4);
      fillCircle(set, w * 0.82, h * 0.86, h * 0.07, 6);
    },
  },
  {
    id: 58,
    name: 'Mediterranean Cove',
    chapter: 'Colossus Lots',
    mysteryCount: 12,
    config: { cols: 15, rows: 12, colorCount: 7, maxDockSlots: 5 },
    seed: 5858,
    desiredBuses: 68,
    paint: (set, w, h) => {
      fillBg(set, w, h, 6);
      fillCircle(set, w * 0.82, h * 0.18, h * 0.10, 3);
      // Hillside villas
      fillTriangle(set, 0, h * 0.72, w * 0.44, h * 0.72, 0, h * 0.22, 4);
      fillRect(set, w * 0.06, h * 0.34, w * 0.14, h * 0.16, 7);
      fillTriangle(set, w * 0.05, h * 0.34, w * 0.21, h * 0.34, w * 0.13, h * 0.26, 1);
      fillRect(set, w * 0.18, h * 0.48, w * 0.15, h * 0.16, 7);
      fillTriangle(set, w * 0.17, h * 0.48, w * 0.34, h * 0.48, w * 0.255, h * 0.40, 1);
      // Cove water & sailboat
      fillRect(set, 0, h * 0.68, w, h * 0.32, 2);
      fillRect(set, 0, h * 0.86, w, h * 0.14, 5);
      fillTriangle(set, w * 0.64, h * 0.42, w * 0.64, h * 0.68, w * 0.80, h * 0.68, 7);
      fillQuad(set, w * 0.56, h * 0.69, w * 0.84, h * 0.69, w * 0.78, h * 0.77, w * 0.62, h * 0.77, 1);
    },
  },
  {
    id: 59,
    name: 'Astral Observatory',
    chapter: 'Colossus Lots',
    mysteryCount: 12,
    config: { cols: 16, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 5959,
    desiredBuses: 70,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      // Starfield
      fillStar(set, w * 0.18, h * 0.20, h * 0.06, h * 0.025, 5, 3);
      fillStar(set, w * 0.82, h * 0.24, h * 0.07, h * 0.03, 5, 3);
      fillCrescent(set, w * 0.28, h * 0.34, h * 0.11, h * 0.04, -h * 0.02, 7);
      // Ringed planet
      fillCircle(set, w * 0.72, h * 0.36, h * 0.12, 1);
      fillStrokeLine(set, w * 0.56, h * 0.42, w * 0.88, h * 0.30, 2.5, 6);
      // Observatory dome & hillside
      fillRect(set, 0, h * 0.78, w, h * 0.22, 4);
      fillRect(set, w * 0.34, h * 0.64, w * 0.32, h * 0.16, 5);
      fillCircle(set, w * 0.5, h * 0.64, w * 0.14, 7);
      fillStrokeLine(set, w * 0.54, h * 0.56, w * 0.66, h * 0.44, 3.5, 2);
    },
  },
  {
    id: 60,
    name: 'Autumn Viaduct',
    chapter: 'Colossus Lots',
    mysteryCount: 13,
    config: { cols: 16, rows: 11, colorCount: 7, maxDockSlots: 5 },
    seed: 6060,
    desiredBuses: 71,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 0, w, h * 0.36, 6);
      fillCircle(set, w * 0.5, h * 0.28, h * 0.13, 3);
      // Autumn foliage hills
      fillCircle(set, w * 0.20, h * 0.52, w * 0.22, 1);
      fillCircle(set, w * 0.80, h * 0.50, w * 0.24, 3);
      fillCircle(set, w * 0.50, h * 0.58, w * 0.20, 4);
      // Stone rail bridge & river
      fillRect(set, 0, h * 0.60, w, h * 0.08, 5);
      fillRect(set, 0, h * 0.68, w, h * 0.32, 2);
      for (let i = 0; i < 5; i++) {
        fillRect(set, w * (0.08 + i * 0.20), h * 0.68, w * 0.06, h * 0.32, 7);
      }
      fillRect(set, w * 0.34, h * 0.53, w * 0.32, h * 0.07, 1);
    },
  },
  {
    id: 61,
    name: 'Ceramic Alhambra',
    chapter: 'Colossus Lots',
    mysteryCount: 13,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 6161,
    desiredBuses: 72,
    paint: (set, w, h) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const tx = Math.abs((x % 32) - 16);
          const ty = Math.abs((y % 32) - 16);
          const d = tx + ty;
          if (d < 8) set(x, y, 1);
          else if (d < 14) set(x, y, 3);
          else if (d < 20) set(x, y, 6);
          else set(x, y, 2);
        }
      }
      fillCircle(set, w * 0.5, h * 0.5, h * 0.22, 5);
      fillStar(set, w * 0.5, h * 0.5, h * 0.17, h * 0.08, 8, 7);
      fillCircle(set, w * 0.5, h * 0.5, h * 0.07, 4);
    },
  },
  {
    id: 62,
    name: 'Metropolis Harbor',
    chapter: 'Colossus Lots',
    mysteryCount: 14,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 6262,
    desiredBuses: 73,
    paint: (set, w, h) => {
      fillBg(set, w, h, 5);
      fillCircle(set, w * 0.78, h * 0.18, h * 0.10, 3);
      // Towers & suspension bridge
      const heights = [0.42, 0.24, 0.34, 0.18, 0.30, 0.26, 0.40];
      for (let i = 0; i < heights.length; i++) {
        const bx = w * (0.04 + i * 0.135);
        const by = h * heights[i]!;
        fillRect(set, bx, by, w * 0.11, h * 0.72 - by, i % 2 === 0 ? 7 : 6);
      }
      fillRect(set, 0, h * 0.62, w, h * 0.06, 1);
      fillRect(set, w * 0.24, h * 0.28, w * 0.035, h * 0.36, 1);
      fillRect(set, w * 0.72, h * 0.28, w * 0.035, h * 0.36, 1);
      fillRect(set, 0, h * 0.68, w, h * 0.32, 2);
      fillQuad(set, w * 0.36, h * 0.78, w * 0.64, h * 0.78, w * 0.58, h * 0.87, w * 0.42, h * 0.87, 4);
    },
  },
  {
    id: 63,
    name: 'Colossus Mandala',
    chapter: 'Colossus Lots',
    mysteryCount: 14,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 6363,
    desiredBuses: 74,
    isBoss: true,
    difficultyTag: 'boss',
    paint: (set, w, h) => {
      const cx = w * 0.5;
      const cy = h * 0.5;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const dx = x - cx;
          const dy = y - cy;
          const d = Math.hypot(dx, dy);
          const ang = Math.atan2(dy, dx) + Math.PI;
          const sector = Math.floor((ang / (Math.PI * 2)) * 20);
          const ring = Math.floor(d / 16);
          const diamond = Math.floor((Math.abs(dx) + Math.abs(dy)) / 18);
          set(x, y, 1 + ((sector + ring + diamond) % 7));
        }
      }
      fillCircle(set, cx, cy, h * 0.22, 2);
      fillStar(set, cx, cy, h * 0.18, h * 0.08, 10, 3);
      fillCircle(set, cx, cy, h * 0.06, 7);
    },
  },
  // Chapter 8: Botanicals (64..72, native 320x248, fresh non-radial compositions)
  {
    id: 64,
    name: 'Monstera Canopy',
    chapter: 'Botanicals',
    mysteryCount: 12,
    config: { cols: 14, rows: 11, colorCount: 7, maxDockSlots: 5 },
    seed: 6464,
    desiredBuses: 60,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillTriangle(set, 0, 0, w * 0.65, 0, 0, h * 0.58, 3);
      fillTriangle(set, w, h * 0.25, w, h, w * 0.42, h, 1);
      fillEllipse(set, w * 0.28, h * 0.52, w * 0.23, h * 0.28, 4);
      fillStrokeLine(set, w * 0.14, h * 0.72, w * 0.42, h * 0.30, 3, 7);
      fillEllipse(set, w * 0.70, h * 0.36, w * 0.22, h * 0.24, 6);
      fillStrokeLine(set, w * 0.56, h * 0.52, w * 0.84, h * 0.18, 3, 7);
      fillEllipse(set, w * 0.56, h * 0.78, w * 0.24, h * 0.19, 2);
      fillCircle(set, w * 0.80, h * 0.74, h * 0.10, 5);
      fillCircle(set, w * 0.20, h * 0.20, h * 0.08, 1);
      fillRect(set, 0, h * 0.89, w, h * 0.11, 5);
    },
  },
  {
    id: 65,
    name: 'Terraced Rice',
    chapter: 'Botanicals',
    mysteryCount: 12,
    config: { cols: 14, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 6565,
    desiredBuses: 62,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      fillBg(set, w, h, 6);
      fillCircle(set, w * 0.78, h * 0.18, h * 0.10, 3);
      const terraceColors = [4, 7, 3, 6, 4, 2, 5, 1];
      for (let t = 0; t < terraceColors.length; t++) {
        const baseY = h * (0.24 + t * 0.098);
        const phase = t * 0.85;
        const amp = h * (0.045 - t * 0.002);
        const col = terraceColors[t]!;
        for (let x = 0; x < w; x++) {
          const yTop = Math.round(
            baseY + Math.sin(x * 0.022 + phase) * amp + Math.cos(x * 0.011 - phase * 0.5) * amp * 0.6
          );
          fillRect(set, x, yTop, 1, h - yTop, col);
        }
      }
    },
  },
  {
    id: 66,
    name: 'Woven Basket',
    chapter: 'Botanicals',
    mysteryCount: 13,
    config: { cols: 15, rows: 11, colorCount: 7, maxDockSlots: 5 },
    seed: 6666,
    desiredBuses: 64,
    paint: (set, w, h) => {
      const bw = 20;
      for (let y = 0; y < h; y++) {
        const ry = Math.floor(y / bw);
        const fy = y - ry * bw;
        for (let x = 0; x < w; x++) {
          const rx = Math.floor(x / bw);
          const fx = x - rx * bw;
          const overHoriz = (rx + ry) % 2 === 0;
          const isEdge = overHoriz ? fy < 2 || fy >= bw - 2 : fx < 2 || fx >= bw - 2;
          if (isEdge) {
            set(x, y, 7);
          } else if (overHoriz) {
            set(x, y, 1 + ((ry * 2) % 6));
          } else {
            set(x, y, 1 + ((rx * 2 + 1) % 6));
          }
        }
      }
    },
  },
  {
    id: 67,
    name: 'Greenhouse Arches',
    chapter: 'Botanicals',
    mysteryCount: 13,
    config: { cols: 15, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 6767,
    desiredBuses: 65,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      const bayColors = [7, 6, 7];
      for (let i = 0; i < 3; i++) {
        const cx = w * (0.18 + i * 0.32);
        const bw = w * 0.25;
        fillRect(set, cx - bw * 0.5, h * 0.30, bw, h * 0.56, bayColors[i]!);
        fillCircle(set, cx, h * 0.30, bw * 0.5, bayColors[i]!);
        fillRect(set, cx - 2, h * 0.14, 4, h * 0.18, 5);
        fillCircle(set, cx, h * 0.38, w * 0.055, i === 1 ? 3 : 4);
        fillCircle(set, cx, h * 0.52, w * 0.04, 1);
      }
      fillRect(set, 0, h * 0.78, w, h * 0.22, 1);
      fillRect(set, 0, h * 0.74, w, h * 0.05, 3);
      for (let i = 0; i < 5; i++) {
        const px = w * (0.10 + i * 0.20);
        fillQuad(set, px - 14, h * 0.80, px + 14, h * 0.80, px + 9, h * 0.96, px - 9, h * 0.96, i % 2 === 0 ? 5 : 4);
      }
    },
  },
  {
    id: 68,
    name: 'Citrus Orchard',
    chapter: 'Botanicals',
    mysteryCount: 14,
    config: { cols: 15, rows: 12, colorCount: 7, maxDockSlots: 3 },
    seed: 6868,
    desiredBuses: 66,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const band = Math.floor((x * 0.7 + y) / 42);
          set(x, y, band % 3 === 0 ? 6 : band % 3 === 1 ? 7 : 2);
        }
      }
      fillRect(set, 0, h * 0.78, w, h * 0.22, 5);
      const trees = [
        [w * 0.18, h * 0.50, h * 0.24, 3],
        [w * 0.50, h * 0.44, h * 0.28, 1],
        [w * 0.82, h * 0.50, h * 0.24, 3],
      ] as const;
      for (const [tx, ty, tr, fruit] of trees) {
        fillRect(set, tx - 8, ty, 16, h * 0.80 - ty, 5);
        fillCircle(set, tx, ty, tr, 4);
        fillCircle(set, tx - tr * 0.4, ty - tr * 0.25, tr * 0.20, fruit);
        fillCircle(set, tx + tr * 0.38, ty - tr * 0.12, tr * 0.18, fruit);
        fillCircle(set, tx, ty + tr * 0.32, tr * 0.19, fruit);
      }
    },
  },
  {
    id: 69,
    name: 'Ikat Loom',
    chapter: 'Botanicals',
    mysteryCount: 14,
    config: { cols: 15, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 6969,
    desiredBuses: 68,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      for (let y = 0; y < h; y++) {
        const wy = Math.floor(y / 6);
        for (let x = 0; x < w; x++) {
          const px = Math.abs((x % 64) - 32);
          const zigzag = Math.abs(((wy * 10 + px) % 40) - 20);
          const stripe = Math.floor(x / 64);
          set(x, y, 1 + ((Math.floor(zigzag / 4) + stripe * 2) % 7));
        }
      }
      fillRect(set, 0, 0, w, 14, 2);
      fillRect(set, 0, h - 14, w, 14, 2);
      for (let x = 0; x < w; x += 24) {
        fillRect(set, x, 4, 12, 6, 3);
        fillRect(set, x + 8, h - 10, 12, 6, 7);
      }
    },
  },
  {
    id: 70,
    name: 'Lotus Courtyard',
    chapter: 'Botanicals',
    mysteryCount: 15,
    config: { cols: 16, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 7070,
    desiredBuses: 70,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const tile = (Math.floor(x / 20) + Math.floor(y / 20)) % 2;
          set(x, y, tile === 0 ? 7 : 3);
        }
      }
      fillRect(set, w * 0.12, h * 0.14, w * 0.76, h * 0.72, 1);
      fillRect(set, w * 0.18, h * 0.21, w * 0.64, h * 0.58, 6);
      fillRect(set, w * 0.25, h * 0.28, w * 0.50, h * 0.44, 2);
      fillCircle(set, w * 0.36, h * 0.42, h * 0.10, 4);
      fillCircle(set, w * 0.36, h * 0.42, h * 0.045, 5);
      fillCircle(set, w * 0.64, h * 0.58, h * 0.11, 4);
      fillCircle(set, w * 0.64, h * 0.58, h * 0.05, 1);
      fillEllipse(set, w * 0.52, h * 0.36, w * 0.06, h * 0.04, 3);
      fillEllipse(set, w * 0.44, h * 0.63, w * 0.06, h * 0.04, 7);
    },
  },
  {
    id: 71,
    name: 'Wildflower Meadow',
    chapter: 'Botanicals',
    mysteryCount: 15,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 7171,
    desiredBuses: 72,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      for (let y = 0; y < h * 0.56; y++) {
        for (let x = 0; x < w; x++) {
          const ray = Math.floor((x + y * 0.8) / 56);
          set(x, y, ray % 2 === 0 ? 7 : 6);
        }
      }
      for (let x = 0; x < w; x++) {
        const y1 = Math.round(h * 0.48 + Math.sin(x * 0.018) * h * 0.06);
        const y2 = Math.round(h * 0.66 + Math.cos(x * 0.021) * h * 0.05);
        fillRect(set, x, y1, 1, h - y1, 4);
        fillRect(set, x, y2, 1, h - y2, 2);
      }
      const blooms: Array<[number, number, number, number]> = [
        [0.12, 0.42, 18, 1],
        [0.26, 0.50, 16, 3],
        [0.40, 0.36, 20, 5],
        [0.56, 0.48, 18, 1],
        [0.72, 0.38, 22, 3],
        [0.86, 0.52, 17, 5],
      ];
      for (const [fx, fy, fr, fc] of blooms) {
        fillRect(set, w * fx - 3, h * fy, 6, h - h * fy, 4);
        fillCircle(set, w * fx, h * fy, fr, fc);
        fillCircle(set, w * fx, h * fy, fr * 0.38, 7);
      }
    },
  },
  {
    id: 72,
    name: 'Herbarium Tapestry',
    chapter: 'Botanicals',
    mysteryCount: 16,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 7272,
    desiredBuses: 74,
    isBoss: true,
    difficultyTag: 'boss',
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      const pad = 8;
      const cw = (w - pad * 4) / 3;
      const ch = (h - pad * 4) / 3;
      const bgCols = [7, 3, 6, 4, 7, 5, 1, 6, 3];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const i = r * 3 + c;
          const x0 = pad + c * (cw + pad);
          const y0 = pad + r * (ch + pad);
          const cx = x0 + cw * 0.5;
          const cy = y0 + ch * 0.5;
          fillRect(set, x0, y0, cw, ch, bgCols[i]!);
          if (i % 3 === 0) {
            fillEllipse(set, cx, cy, cw * 0.28, ch * 0.36, i === 6 ? 7 : 1);
            fillRect(set, cx - 2, cy - ch * 0.32, 4, ch * 0.64, 2);
          } else if (i % 3 === 1) {
            fillStar(set, cx, cy, Math.min(cw, ch) * 0.38, Math.min(cw, ch) * 0.17, 5, i === 4 ? 1 : 7);
          } else {
            fillTriangle(set, cx - cw * 0.30, cy + ch * 0.28, cx + cw * 0.30, cy + ch * 0.28, cx, cy - ch * 0.30, i === 5 ? 3 : 4);
            fillCircle(set, cx, cy + ch * 0.08, Math.min(cw, ch) * 0.13, 1);
          }
        }
      }
    },
  },

  // Chapter 9: Night Markets (73..81, native 320x248, architectural dusk scenes)
  {
    id: 73,
    name: 'Lantern Alley',
    chapter: 'Night Markets',
    mysteryCount: 14,
    config: { cols: 15, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 7373,
    desiredBuses: 66,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      fillQuad(set, 0, 0, w * 0.30, h * 0.20, w * 0.30, h * 0.80, 0, h, 5);
      fillQuad(set, w, 0, w * 0.70, h * 0.20, w * 0.70, h * 0.80, w, h, 5);
      fillQuad(set, 0, h, w * 0.30, h * 0.80, w * 0.70, h * 0.80, w, h, 6);
      fillTriangle(set, w * 0.30, h * 0.80, w * 0.70, h * 0.80, w * 0.50, h * 0.28, 3);
      fillStrokeLine(set, 0, h * 0.18, w, h * 0.24, 2, 7);
      for (let i = 0; i < 5; i++) {
        const lx = w * (0.14 + i * 0.18);
        const ly = h * (0.24 + (i % 2) * 0.04);
        fillEllipse(set, lx, ly, w * 0.045, h * 0.065, i % 2 === 0 ? 1 : 3);
      }
      fillRect(set, w * 0.02, h * 0.56, w * 0.22, h * 0.14, 1);
      fillRect(set, w * 0.76, h * 0.54, w * 0.22, h * 0.14, 4);
      fillRect(set, w * 0.04, h * 0.70, w * 0.18, h * 0.18, 7);
      fillRect(set, w * 0.78, h * 0.68, w * 0.18, h * 0.18, 7);
    },
  },
  {
    id: 74,
    name: 'Ramen Counter',
    chapter: 'Night Markets',
    mysteryCount: 15,
    config: { cols: 15, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 7474,
    desiredBuses: 68,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      fillRect(set, 0, 0, w, h * 0.14, 5);
      for (let i = 0; i < 5; i++) {
        const nx = (w / 5) * i + 4;
        fillRect(set, nx, h * 0.14, w / 5 - 8, h * 0.22, i % 2 === 0 ? 1 : 6);
        fillCircle(set, nx + (w / 5 - 8) * 0.5, h * 0.25, h * 0.04, 7);
      }
      fillRect(set, 0, h * 0.36, w, h * 0.28, 7);
      fillRect(set, 0, h * 0.64, w, h * 0.36, 3);
      for (const [bx, bc] of [
        [w * 0.28, 1],
        [w * 0.72, 4],
      ] as const) {
        fillQuad(set, bx - 44, h * 0.56, bx + 44, h * 0.56, bx + 28, h * 0.78, bx - 28, h * 0.78, bc);
        fillEllipse(set, bx, h * 0.56, 40, 12, 5);
        fillCircle(set, bx - 14, h * 0.54, 8, 7);
        fillCircle(set, bx + 14, h * 0.53, 8, 3);
        fillStrokeLine(set, bx - 12, h * 0.44, bx - 4, h * 0.34, 2.5, 6);
        fillStrokeLine(set, bx + 10, h * 0.44, bx + 18, h * 0.33, 2.5, 6);
      }
    },
  },
  {
    id: 75,
    name: 'Spice Souk',
    chapter: 'Night Markets',
    mysteryCount: 15,
    config: { cols: 16, rows: 11, colorCount: 7, maxDockSlots: 4 },
    seed: 7575,
    desiredBuses: 70,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      fillRect(set, 0, 0, w, h * 0.48, 2);
      for (let i = 0; i < 3; i++) {
        const cx = w * (0.20 + i * 0.30);
        fillRect(set, cx - w * 0.10, h * 0.18, w * 0.20, h * 0.30, 5);
        fillCircle(set, cx, h * 0.18, w * 0.10, 5);
        fillCircle(set, cx, h * 0.22, w * 0.04, 3);
      }
      const cones: Array<[number, number, number]> = [
        [0.14, 0.88, 1],
        [0.32, 0.88, 3],
        [0.50, 0.88, 4],
        [0.68, 0.88, 6],
        [0.86, 0.88, 5],
      ];
      for (const [fx, fy, fc] of cones) {
        fillTriangle(set, w * (fx - 0.13), h * fy, w * (fx + 0.13), h * fy, w * fx, h * 0.42, fc);
        fillRect(set, w * (fx - 0.11), h * (fy - 0.06), w * 0.22, h * 0.08, 7);
      }
      fillRect(set, 0, h * 0.88, w, h * 0.12, 2);
    },
  },
  {
    id: 76,
    name: 'Canal Boats',
    chapter: 'Night Markets',
    mysteryCount: 16,
    config: { cols: 16, rows: 12, colorCount: 6, maxDockSlots: 4 },
    seed: 7676,
    desiredBuses: 71,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      fillBg(set, w, h, 5);
      fillQuad(set, 0, 0, w * 0.42, 0, w * 0.16, h, 0, h, 1);
      fillQuad(set, w * 0.62, 0, w, 0, w, h, w * 0.84, h, 4);
      fillQuad(set, w * 0.42, 0, w * 0.62, 0, w * 0.84, h, w * 0.16, h, 2);
      for (const [by, bx, bc, cargo] of [
        [h * 0.34, w * 0.50, 7, 3],
        [h * 0.60, w * 0.42, 7, 1],
        [h * 0.78, w * 0.60, 7, 6],
      ] as const) {
        fillEllipse(set, bx, by, w * 0.15, h * 0.075, bc);
        fillEllipse(set, bx, by - 4, w * 0.10, h * 0.045, cargo);
        fillCircle(set, bx - w * 0.11, by - 6, 6, 3);
      }
    },
  },
  {
    id: 77,
    name: 'Night Train',
    chapter: 'Night Markets',
    mysteryCount: 16,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 3 },
    seed: 7777,
    desiredBuses: 72,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      fillCrescent(set, w * 0.82, h * 0.18, h * 0.09, -10, -4, 7);
      fillTriangle(set, 0, h * 0.66, w * 0.52, h * 0.66, w * 0.20, h * 0.20, 5);
      fillTriangle(set, w * 0.44, h * 0.66, w, h * 0.66, w * 0.76, h * 0.24, 6);
      fillRect(set, 0, h * 0.54, w, h * 0.06, 7);
      for (let i = 0; i < 6; i++) {
        fillRect(set, w * (0.06 + i * 0.17), h * 0.60, w * 0.05, h * 0.40, 4);
      }
      for (let c = 0; c < 4; c++) {
        const cx = w * (0.08 + c * 0.22);
        fillRect(set, cx, h * 0.39, w * 0.19, h * 0.15, c === 0 ? 1 : 1 + ((c + 1) % 2) * 3);
        fillRect(set, cx + 10, h * 0.43, w * 0.05, h * 0.06, 3);
        fillRect(set, cx + w * 0.10, h * 0.43, w * 0.05, h * 0.06, 3);
      }
      fillRect(set, 0, h * 0.80, w, h * 0.20, 6);
    },
  },
  {
    id: 78,
    name: 'Tile Promenade',
    chapter: 'Night Markets',
    mysteryCount: 16,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 7878,
    desiredBuses: 74,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      const scale = 28;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const u = x / scale;
          const v = y / (scale * 0.866);
          const row = Math.floor(v);
          const fx = (u + (row % 2) * 0.5) % 1;
          const fy = v - row;
          const cell = Math.floor(u + (row % 2) * 0.5) + row;
          const face = fy < 0.35 + (fx < 0.5 ? fx : 1 - fx) * 0.3 ? 0 : fx < 0.5 ? 1 : 2;
          const paletteSet = [7, 1, 2, 3, 6, 4, 5];
          set(x, y, paletteSet[(cell + face * 2) % paletteSet.length]!);
        }
      }
    },
  },
  {
    id: 79,
    name: 'Bookstall Arcade',
    chapter: 'Night Markets',
    mysteryCount: 17,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 7979,
    desiredBuses: 75,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      for (let shelf = 0; shelf < 4; shelf++) {
        const sy = Math.round(h * (0.12 + shelf * 0.21));
        fillRect(set, 0, sy + h * 0.16, w, h * 0.05, 7);
        let x = 8;
        let idx = shelf * 5;
        while (x < w - 12) {
          const bw = 14 + ((idx * 7) % 14);
          const bh = h * (0.11 + ((idx * 3) % 4) * 0.015);
          fillRect(set, x, sy + h * 0.16 - bh, Math.min(bw, w - x - 6), bh, 1 + (idx % 6));
          x += bw + 4;
          idx++;
        }
      }
      fillCircle(set, w * 0.25, h * 0.10, h * 0.055, 3);
      fillCircle(set, w * 0.75, h * 0.10, h * 0.055, 3);
      fillRect(set, 0, h * 0.92, w, h * 0.08, 5);
    },
  },
  {
    id: 80,
    name: 'Harbor Market',
    chapter: 'Night Markets',
    mysteryCount: 17,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 8080,
    desiredBuses: 76,
    difficultyTag: 'tight',
    paint: (set, w, h) => {
      fillBg(set, w, h, 5);
      for (let i = 0; i < 8; i++) {
        const px = (w / 8) * i;
        fillTriangle(set, px, h * 0.08, px + w / 8, h * 0.08, px + w / 16, h * 0.20, 1 + (i % 6));
      }
      for (let i = 0; i < 4; i++) {
        const sx = w * (0.04 + i * 0.235);
        fillRect(set, sx, h * 0.34, w * 0.21, h * 0.12, i % 2 === 0 ? 1 : 3);
        fillRect(set, sx + 6, h * 0.46, w * 0.17, h * 0.22, 7);
        fillRect(set, sx + 12, h * 0.56, w * 0.13, h * 0.12, i % 2 === 0 ? 4 : 6);
      }
      fillRect(set, 0, h * 0.68, w, h * 0.08, 3);
      fillRect(set, 0, h * 0.76, w, h * 0.24, 2);
      for (let i = 0; i < 6; i++) {
        fillRect(set, w * (0.08 + i * 0.16), h * (0.80 + (i % 2) * 0.06), w * 0.10, h * 0.05, i % 2 === 0 ? 1 : 3);
      }
    },
  },
  {
    id: 81,
    name: 'Grand Bazaar',
    chapter: 'Night Markets',
    mysteryCount: 18,
    config: { cols: 16, rows: 12, colorCount: 7, maxDockSlots: 4 },
    seed: 8181,
    desiredBuses: 78,
    isBoss: true,
    difficultyTag: 'boss',
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      fillCrescent(set, w * 0.16, h * 0.15, h * 0.085, -8, -3, 7);
      fillStar(set, w * 0.84, h * 0.14, h * 0.055, h * 0.025, 5, 3);
      fillRect(set, w * 0.06, h * 0.22, w * 0.08, h * 0.54, 7);
      fillTriangle(set, w * 0.04, h * 0.22, w * 0.16, h * 0.22, w * 0.10, h * 0.10, 1);
      fillRect(set, w * 0.86, h * 0.22, w * 0.08, h * 0.54, 7);
      fillTriangle(set, w * 0.84, h * 0.22, w * 0.96, h * 0.22, w * 0.90, h * 0.10, 1);
      fillCircle(set, w * 0.50, h * 0.34, h * 0.20, 6);
      fillCircle(set, w * 0.30, h * 0.42, h * 0.13, 5);
      fillCircle(set, w * 0.70, h * 0.42, h * 0.13, 5);
      fillRect(set, w * 0.14, h * 0.46, w * 0.72, h * 0.32, 3);
      fillRect(set, w * 0.40, h * 0.54, w * 0.20, h * 0.24, 1);
      fillCircle(set, w * 0.50, h * 0.54, w * 0.10, 1);
      fillRect(set, w * 0.44, h * 0.60, w * 0.12, h * 0.18, 7);
      for (let y = Math.floor(h * 0.78); y < h; y++) {
        for (let x = 0; x < w; x++) {
          const v = Math.floor((Math.abs((x % 48) - 24) + Math.max(0, y - h * 0.78)) / 8);
          set(x, y, 1 + (v % 7));
        }
      }
    },
  },
];

export const CAMPAIGN_LEVEL_COUNT = BLUEPRINTS.length;

const MAX_CACHE_ENTRIES = 24;
const levelCache = new Map<number, LevelDef>();

function getCachedLevel(key: number): LevelDef | undefined {
  const cached = levelCache.get(key);
  if (!cached) return undefined;
  levelCache.delete(key);
  levelCache.set(key, cached);
  return cloneLevelDef(cached);
}

function cacheLevel(key: number, def: LevelDef): LevelDef {
  if (levelCache.has(key)) {
    levelCache.delete(key);
  } else if (levelCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = levelCache.keys().next().value;
    if (oldestKey !== undefined) levelCache.delete(oldestKey);
  }
  levelCache.set(key, def);
  return cloneLevelDef(def);
}

function getChapterDifficultyOptions(bp: CampaignBlueprint): LotGenerationOptions {
  const isBoss = bp.isBoss === true;
  if (bp.id <= 9) {
    return { scrambleSwaps: 0, minSlotsNeeded: 1, targetedMystery: false, maxVerifyStates: 40 };
  }
  if (bp.id <= 18) {
    return { scrambleSwaps: 1, minSlotsNeeded: 1, targetedMystery: false, maxVerifyStates: 50 };
  }
  if (bp.id <= 27) {
    return { scrambleSwaps: 2, minSlotsNeeded: 2, targetedMystery: false, maxVerifyStates: 60 };
  }
  if (bp.id <= 36) {
    return { scrambleSwaps: 3, minSlotsNeeded: 2, targetedMystery: true, maxVerifyStates: 70 };
  }
  if (bp.id <= 45) {
    return {
      scrambleSwaps: isBoss ? 6 : 4,
      minSlotsNeeded: 3,
      targetedMystery: true,
      maxVerifyStates: isBoss ? 120 : 80,
    };
  }
  if (bp.id <= 54) {
    return {
      scrambleSwaps: isBoss ? 7 : 5,
      minSlotsNeeded: 3,
      targetedMystery: true,
      maxVerifyStates: isBoss ? 120 : 80,
    };
  }
  if (bp.id <= 63) {
    return {
      scrambleSwaps: isBoss ? 8 : 6,
      minSlotsNeeded: 3,
      targetedMystery: true,
      maxVerifyStates: isBoss ? 120 : 90,
    };
  }
  if (bp.id <= 72) {
    return {
      scrambleSwaps: isBoss ? 9 : 7,
      minSlotsNeeded: isBoss ? Math.min(4, bp.config.maxDockSlots) : 3,
      targetedMystery: true,
      maxVerifyStates: isBoss ? 140 : 100,
    };
  }
  return {
    scrambleSwaps: isBoss ? 10 : 8,
    minSlotsNeeded: isBoss ? Math.min(4, bp.config.maxDockSlots) : 3,
    targetedMystery: true,
    maxVerifyStates: isBoss ? 140 : 100,
  };
}

function resolveDifficultyTag(bp: CampaignBlueprint): DifficultyTag {
  if (bp.difficultyTag) return bp.difficultyTag;
  if (bp.isBoss) return 'boss';
  if (bp.id <= 18) return 'chill';
  if (bp.config.maxDockSlots <= 4) return 'tight';
  return 'standard';
}

function countDistinctColors(cells: Uint8Array): number {
  const seen = new Uint8Array(8);
  let count = 0;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]!;
    if (c > 0 && c < 8 && seen[c] === 0) {
      seen[c] = 1;
      count++;
    }
  }
  return Math.max(1, count);
}

/**
 * Shared 8-mode native 320x248 procedural mosaic painter used by Endless (#82+) and Daily Seed.
 */
function paintProceduralMosaic(set: SetPx, w: number, h: number, mode: number, index: number, seed: number): void {
  const colorCount = 7;
  const rnd = createRng(seed);
  const cx = w * 0.5;
  const cy = h * 0.5;

  if (mode === 0) {
    const wedges = 12 + (index % 3) * 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const ang = Math.atan2(y - cy, x - cx) + Math.PI;
        const idx = Math.floor(d / (h * 0.10)) + Math.floor((ang / (Math.PI * 2)) * wedges);
        set(x, y, 1 + (idx % colorCount));
      }
    }
    fillStar(set, cx, cy, h * 0.15, h * 0.065, 6, 3);
  } else if (mode === 1) {
    const pitch = Math.round(h * 0.13);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = Math.floor((x + y) / pitch);
        const v = Math.floor((x - y + w * 2) / pitch);
        set(x, y, 1 + ((u * 2 + v) % colorCount));
      }
    }
    fillCircle(set, cx, cy, h * 0.16, 7);
    fillCircle(set, cx, cy, h * 0.10, 1);
  } else if (mode === 2) {
    const skyColor = 2 + (index % 2) * 3;
    fillBg(set, w, h, skyColor);
    fillCircle(set, w * 0.18 + rnd() * (w * 0.64), h * 0.20, h * 0.11, 3);
    for (let band = 0; band < 4; band++) {
      const baseY = h * (0.38 + band * 0.145);
      const c = 1 + ((band + index) % colorCount);
      const freq = 0.036 + band * 0.01;
      const phase = rnd() * Math.PI * 2;
      for (let x = 0; x < w; x++) {
        const yTop = Math.round(baseY + Math.sin(x * freq + phase) * (h * 0.075));
        fillRect(set, x, yTop, 1, h - yTop, c);
      }
    }
  } else if (mode === 3) {
    const step = Math.max(10, Math.round(h * 0.085));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - cx, y - cy);
        set(x, y, 1 + (Math.floor(d / step) % colorCount));
      }
    }
    for (let i = 0; i < 6; i++) {
      fillCircle(
        set,
        w * 0.14 + rnd() * (w * 0.72),
        h * 0.16 + rnd() * (h * 0.68),
        h * 0.075,
        1 + ((i + 3) % colorCount)
      );
    }
  } else if (mode === 4) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const ang = Math.atan2(y - cy, x - cx) + Math.PI;
        const swirl = Math.floor((ang / (Math.PI * 2)) * colorCount + d * 0.06);
        set(x, y, 1 + (swirl % colorCount));
      }
    }
    fillCircle(set, cx, cy, h * 0.11, 7);
  } else if (mode === 5) {
    const scale = 26 + (index % 3) * 4;
    const offset = index % colorCount;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = x / scale;
        const v = y / (scale * 0.866);
        const row = Math.floor(v);
        const fx = (u + (row % 2) * 0.5) % 1;
        const fy = v - row;
        const cell = Math.floor(u + (row % 2) * 0.5) + row;
        const face = fy < 0.35 + (fx < 0.5 ? fx : 1 - fx) * 0.3 ? 0 : fx < 0.5 ? 1 : 2;
        set(x, y, 1 + ((cell + face * 2 + offset) % colorCount));
      }
    }
  } else if (mode === 6) {
    const bw = 18 + (index % 3) * 4;
    const shift = index % 6;
    for (let y = 0; y < h; y++) {
      const ry = Math.floor(y / bw);
      const fy = y - ry * bw;
      for (let x = 0; x < w; x++) {
        const rx = Math.floor(x / bw);
        const fx = x - rx * bw;
        const overH = (rx + ry) % 2 === 0;
        if (overH ? fy < 2 : fx < 2) {
          set(x, y, 7);
        } else {
          set(x, y, 1 + (((overH ? ry * 2 : rx * 2 + 1) + shift) % 6));
        }
      }
    }
  } else {
    const p1 = rnd() * Math.PI * 2;
    const p2 = rnd() * Math.PI * 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const hField =
          Math.sin(x * 0.021 + p1) * 1.4 +
          Math.cos(y * 0.027 + p2) * 1.3 +
          Math.sin((x + y) * 0.015) * 0.9;
        const band = Math.floor((hField + 4) * 1.75);
        set(x, y, 1 + (Math.abs(band) % colorCount));
      }
    }
  }
}

export function formatUtcDateKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isDailyLevelId(id: number): boolean {
  return id >= DAILY_LEVEL_ID_BASE;
}

function isValidCalendarDateKey(dateKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || dateKey < '2026-01-01') return false;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m! - 1 &&
    dt.getUTCDate() === d
  );
}

function normalizeDateKey(dateStr?: string): string {
  if (dateStr && isValidCalendarDateKey(dateStr)) {
    return dateStr;
  }
  return formatUtcDateKey();
}

function dateKeyToDayOffset(dateKey: string): number {
  const epochMs = Date.UTC(2026, 0, 1);
  const targetMs = Date.parse(`${dateKey}T00:00:00Z`);
  return Math.max(0, Math.floor((targetMs - epochMs) / 86_400_000));
}

/**
 * Generates the deterministic Daily Seed challenge shared identically by all players
 * for a given UTC date (`YYYY-MM-DD`). Uses IDs >= `DAILY_LEVEL_ID_BASE` so campaign
 * progression and Endless `#82+` never collide.
 */
export function getDailyLevel(dateStr?: string): LevelDef {
  const dateKey = normalizeDateKey(dateStr);
  const dayOffset = dateKeyToDayOffset(dateKey);
  const id = DAILY_LEVEL_ID_BASE + dayOffset;

  const cached = getCachedLevel(id);
  if (cached) return cached;

  const seed = ((dayOffset + 1) * 7919 + 0x51a7) >>> 0;
  const dims = [
    { cols: 14, rows: 11 },
    { cols: 15, rows: 11 },
    { cols: 16, rows: 12 },
  ][dayOffset % 3]!;
  const maxDockSlots = dayOffset % 4 === 0 ? 3 : 4;
  const desiredBuses = 62 + (dayOffset % 11);
  const mysteryCount = 10 + (dayOffset % 5);
  const mode = (dayOffset * 3 + 1) % 8;

  const sandCells = buildMosaic(
    (set, w, h) => paintProceduralMosaic(set, w, h, mode, dayOffset, seed),
    SAND_WIDTH,
    SAND_HEIGHT
  );
  const actualColors = countDistinctColors(sandCells);
  const buses = generateSolvableParkingLot(
    sandCells,
    SAND_WIDTH,
    SAND_HEIGHT,
    dims.cols,
    dims.rows,
    seed,
    desiredBuses,
    mysteryCount,
    maxDockSlots,
    {
      scrambleSwaps: maxDockSlots <= 3 ? 6 : 7,
      minSlotsNeeded: Math.min(3, maxDockSlots),
      targetedMystery: true,
      maxVerifyStates: 120,
    }
  );
  const { parWraps, parTimeSec } = estimateLevelPar(
    SAND_WIDTH * SAND_HEIGHT,
    buses.length,
    maxDockSlots,
    dims.rows,
    mysteryCount
  );

  const def: LevelDef = {
    id,
    name: `Daily · ${dateKey}`,
    width: SAND_WIDTH,
    height: SAND_HEIGHT,
    sandCells,
    buses,
    config: {
      cols: dims.cols,
      rows: dims.rows,
      colorCount: actualColors,
      maxDockSlots,
    },
    parWraps,
    parTimeSec,
    dailyDate: dateKey,
    boardKey: `daily:${dateKey}`,
    difficultyTag: maxDockSlots <= 3 ? 'boss' : 'tight',
  };
  return cacheLevel(id, def);
}

export function getLevel(levelId: number): LevelDef {
  if (isDailyLevelId(levelId)) {
    const epochMs = Date.UTC(2026, 0, 1);
    const dayOffset = Math.max(0, levelId - DAILY_LEVEL_ID_BASE);
    return getDailyLevel(formatUtcDateKey(new Date(epochMs + dayOffset * 86_400_000)));
  }

  const cached = getCachedLevel(levelId);
  if (cached) {
    return cached;
  }

  const blueprint = BLUEPRINTS.find((b) => b.id === levelId);
  if (blueprint) {
    const sandCells =
      blueprint.id <= 45
        ? upscale2xEPX(buildMosaic(blueprint.paint, 160, 124), 160, 124)
        : buildMosaic(blueprint.paint, SAND_WIDTH, SAND_HEIGHT);
    const actualColors = countDistinctColors(sandCells);
    const opts = getChapterDifficultyOptions(blueprint);
    const buses = generateSolvableParkingLot(
      sandCells,
      SAND_WIDTH,
      SAND_HEIGHT,
      blueprint.config.cols,
      blueprint.config.rows,
      blueprint.seed,
      blueprint.desiredBuses,
      blueprint.mysteryCount,
      blueprint.config.maxDockSlots,
      opts
    );
    const { parWraps, parTimeSec } = estimateLevelPar(
      SAND_WIDTH * SAND_HEIGHT,
      buses.length,
      blueprint.config.maxDockSlots,
      blueprint.config.rows,
      blueprint.mysteryCount
    );
    const def: LevelDef = {
      id: blueprint.id,
      name: blueprint.name,
      chapter: blueprint.chapter,
      width: SAND_WIDTH,
      height: SAND_HEIGHT,
      sandCells,
      buses,
      config: { ...blueprint.config, colorCount: actualColors },
      parWraps,
      parTimeSec,
      isBoss: blueprint.isBoss,
      boardKey: `campaign:${blueprint.id}`,
      difficultyTag: resolveDifficultyTag(blueprint),
    };
    return cacheLevel(levelId, def);
  }

  // Endless deterministic escalating native 320x248 stages (82+)
  const endlessIndex = Math.max(0, levelId - CAMPAIGN_LEVEL_COUNT - 1);
  const tier = Math.floor(endlessIndex / 10);
  const dims = [
    { cols: 14, rows: 11 },
    { cols: 15, rows: 11 },
    { cols: 16, rows: 12 },
  ][endlessIndex % 3]!;
  const { cols, rows } = dims;

  const isBoss = endlessIndex % 10 === 9 || (tier >= 2 && endlessIndex % 5 === 4);
  const maxDockSlots = isBoss && tier >= 1
    ? 3
    : tier === 0
      ? levelId % 3 === 0 ? 4 : 5
      : tier === 1
        ? levelId % 2 === 0 ? 4 : 5
        : levelId % 3 === 0 ? 5 : 4;

  const desiredBuses = Math.min(78, 60 + Math.min(10, tier * 2) + (endlessIndex % 12));
  const rawMystery = 11 + Math.min(8, tier * 2) + (endlessIndex % 5);
  const mysteryCount = Math.min(rawMystery, Math.floor(desiredBuses * 0.35));
  const scrambleSwaps = Math.min(14, 6 + tier * 2);
  const minSlotsNeeded = Math.min(maxDockSlots, tier >= 1 ? 3 : 2);
  const seed = (levelId * 9973 + 42) >>> 0;
  const mode = endlessIndex % 8;

  const sandCells = buildMosaic(
    (set, w, h) => paintProceduralMosaic(set, w, h, mode, endlessIndex, seed),
    SAND_WIDTH,
    SAND_HEIGHT
  );
  const actualColors = countDistinctColors(sandCells);

  const buses = generateSolvableParkingLot(
    sandCells,
    SAND_WIDTH,
    SAND_HEIGHT,
    cols,
    rows,
    seed,
    desiredBuses,
    mysteryCount,
    maxDockSlots,
    {
      scrambleSwaps,
      minSlotsNeeded,
      targetedMystery: true,
      maxVerifyStates: isBoss ? 140 : 100,
    }
  );
  const { parWraps, parTimeSec } = estimateLevelPar(
    SAND_WIDTH * SAND_HEIGHT,
    buses.length,
    maxDockSlots,
    rows,
    mysteryCount
  );

  const def: LevelDef = {
    id: levelId,
    name: isBoss ? `Boss Mosaic ${levelId}` : `Mosaic ${levelId}`,
    width: SAND_WIDTH,
    height: SAND_HEIGHT,
    sandCells,
    buses,
    config: { cols, rows, colorCount: actualColors, maxDockSlots },
    parWraps,
    parTimeSec,
    isBoss,
    boardKey: `endless:${levelId}`,
    difficultyTag: isBoss ? 'boss' : maxDockSlots <= 4 ? 'tight' : 'standard',
  };
  return cacheLevel(levelId, def);
}

export function getChapterMeta(): Array<{
  chapter: ChapterName;
  firstId: number;
  lastId: number;
  count: number;
}> {
  const chapters: Array<{
    chapter: ChapterName;
    firstId: number;
    lastId: number;
    count: number;
  }> = [];
  for (const bp of BLUEPRINTS) {
    const last = chapters[chapters.length - 1];
    if (last && last.chapter === bp.chapter) {
      last.lastId = bp.id;
      last.count++;
    } else {
      chapters.push({
        chapter: bp.chapter,
        firstId: bp.id,
        lastId: bp.id,
        count: 1,
      });
    }
  }
  return chapters;
}

export function listCampaignMeta(): Array<{
  id: number;
  name: string;
  colorCount: number;
  chapter: ChapterName;
  mysteryCount: number;
  maxDockSlots: number;
  isBoss?: boolean;
  difficultyTag?: DifficultyTag;
}> {
  return BLUEPRINTS.map((b) => ({
    id: b.id,
    name: b.name,
    colorCount: b.config.colorCount,
    chapter: b.chapter,
    mysteryCount: b.mysteryCount,
    maxDockSlots: b.config.maxDockSlots,
    isBoss: b.isBoss,
    difficultyTag: resolveDifficultyTag(b),
  }));
}
