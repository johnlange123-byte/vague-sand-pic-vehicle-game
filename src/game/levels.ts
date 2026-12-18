import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from './sandGrid';
import { generateSolvableParkingLot } from './solver';
import type { ChapterName, LevelConfig, LevelDef } from './types';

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
  paint: PixelPainter;
}

function buildMosaic(paint: PixelPainter): Uint8Array {
  const cells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
  const setPixel: SetPx = (x, y, color) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= SAND_WIDTH || iy < 0 || iy >= SAND_HEIGHT) return;
    cells[iy * SAND_WIDTH + ix] = color;
  };
  paint(setPixel, SAND_WIDTH, SAND_HEIGHT);
  const grid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, cells, 1);
  grid.settleCompletely(160);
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
      fillBg(set, w, h, 7);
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
      fillCircle(set, 128, 30, 14, 1); // Coral sun
      // Distant Fuji peak
      fillTriangle(set, 102, h - 28, 152, h - 28, 127, 66, 6);
      fillTriangle(set, 118, 78, 136, 78, 127, 66, 7);
      // Sweeping dark cobalt wave body
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const crest = 82 - Math.sin((x / w) * Math.PI * 1.25) * 46 + Math.cos(x * 0.11) * 4;
          if (y >= crest && y < h) {
            set(x, y, y < crest + 10 ? 6 : 2);
          }
        }
      }
      // Curling left wave crest & cream sea-foam claws
      fillCircle(set, 56, 48, 22, 2);
      fillCircle(set, 68, 48, 14, 7);
      fillCircle(set, 40, 32, 9, 7);
      fillCircle(set, 54, 24, 8, 7);
      fillCircle(set, 72, 28, 7, 7);
      fillCircle(set, 32, 46, 6, 6);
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
      fillCircle(set, 126, 26, 13, 3); // Sun
      fillRect(set, 0, 86, w, h - 86, 2); // Sea
      fillRect(set, 0, 86, w, 6, 6); // Surface shimmer
      // Hull
      fillQuad(set, 40, 72, 120, 72, 108, 92, 52, 92, 1);
      // Mast & sails
      fillRect(set, 78, 18, 4, 54, 1);
      fillTriangle(set, 82, 20, 82, 68, 118, 68, 3);
      fillTriangle(set, 77, 26, 77, 68, 46, 68, 6);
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
      fillCircle(set, 32, 26, 14, 1); // Sun
      // Sand dunes
      for (let x = 0; x < w; x++) {
        const dy = 90 + Math.sin(x * 0.045) * 6;
        fillRect(set, x, dy, 1, h - dy, 3);
      }
      // Saguaro cactus
      fillStrokeLine(set, 80, 96, 80, 28, 9, 4);
      fillStrokeLine(set, 80, 62, 52, 62, 6, 4);
      fillStrokeLine(set, 52, 62, 52, 42, 6, 4);
      fillStrokeLine(set, 80, 52, 108, 52, 6, 4);
      fillStrokeLine(set, 108, 52, 108, 34, 6, 4);
      fillCircle(set, 80, 19, 6, 1); // Cactus bloom
      fillCircle(set, 130, 32, 10, 6); // Cloud accent
    },
  },
  {
    id: 6,
    name: 'Rubber Duck',
    chapter: 'Coastal',
    mysteryCount: 0,
    config: { cols: 8, rows: 5, colorCount: 5, maxDockSlots: 5 },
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
      fillBg(set, w, h, 2); // Night sky
      fillRect(set, 0, 96, w, h - 96, 6); // Sea
      fillCircle(set, 28, 26, 10, 7); // Moon
      // Light beam
      fillTriangle(set, 86, 36, 160, 14, 160, 58, 3);
      // Striped tower
      fillQuad(set, 64, 98, 96, 98, 90, 44, 70, 44, 7);
      fillQuad(set, 66, 84, 94, 84, 92, 70, 68, 70, 1);
      fillQuad(set, 69, 58, 91, 58, 90, 44, 70, 44, 1);
      fillRect(set, 72, 30, 16, 14, 3); // Lantern
      fillTriangle(set, 67, 30, 93, 30, 80, 16, 1); // Roof
    },
  },
  {
    id: 8,
    name: 'Hot Air Balloon',
    chapter: 'Coastal',
    mysteryCount: 1,
    config: { cols: 8, rows: 6, colorCount: 5, maxDockSlots: 5 },
    seed: 808,
    desiredBuses: 17,
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
      // Rolling hills
      fillEllipse(set, 40, 122, 68, 28, 4);
      fillEllipse(set, 124, 124, 66, 26, 6);
      // Balloon envelope
      fillCircle(set, 80, 44, 32, 1);
      fillEllipse(set, 80, 44, 21, 32, 5);
      fillEllipse(set, 80, 44, 10, 32, 3);
      // Basket
      fillRect(set, 70, 84, 20, 14, 3);
      fillStrokeLine(set, 72, 74, 72, 84, 1.2, 1);
      fillStrokeLine(set, 88, 74, 88, 84, 1.2, 1);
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
      fillBg(set, w, h, 2); // Space indigo
      fillCircle(set, 24, 24, 5, 7);
      fillCircle(set, 134, 34, 6, 7);
      // Exhaust plume
      fillTriangle(set, 64, 92, 96, 92, 80, 122, 3);
      fillCircle(set, 44, 114, 16, 7);
      fillCircle(set, 116, 114, 16, 7);
      // Rocket body & fins
      fillTriangle(set, 64, 72, 42, 94, 64, 94, 1);
      fillTriangle(set, 96, 72, 118, 94, 96, 94, 1);
      fillRect(set, 64, 36, 32, 56, 7);
      fillTriangle(set, 64, 36, 96, 36, 80, 12, 1);
      fillCircle(set, 80, 56, 9, 6);
    },
  },
  {
    id: 11,
    name: 'Ice Cream Cone',
    chapter: 'Nature & Play',
    mysteryCount: 1,
    config: { cols: 9, rows: 6, colorCount: 5, maxDockSlots: 5 },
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
      fillCircle(set, 32, 26, 12, 1); // Sun
      fillTriangle(set, 0, 106, 104, 106, 54, 36, 2);
      fillTriangle(set, 56, 106, 160, 106, 106, 24, 5);
      fillTriangle(set, 86, 52, 126, 52, 106, 24, 7); // Snow cap
      fillRect(set, 0, 106, w, h - 106, 6); // Alpine lake
      fillEllipse(set, 44, 108, 48, 12, 4); // Pine ridge
    },
  },
  {
    id: 13,
    name: 'Koi Pond',
    chapter: 'Nature & Play',
    mysteryCount: 2,
    config: { cols: 9, rows: 6, colorCount: 6, maxDockSlots: 5 },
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
    config: { cols: 9, rows: 7, colorCount: 6, maxDockSlots: 5 },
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
    config: { cols: 9, rows: 7, colorCount: 6, maxDockSlots: 5 },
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
    config: { cols: 10, rows: 7, colorCount: 6, maxDockSlots: 5 },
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

  // Chapter 3: Gallery (19..30)
  {
    id: 19,
    name: 'Campfire Night',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 10, rows: 7, colorCount: 6, maxDockSlots: 5 },
    seed: 1919,
    desiredBuses: 26,
    paint: (set, w, h) => {
      fillBg(set, w, h, 2);
      fillCircle(set, 28, 26, 9, 7);
      fillTriangle(set, 6, 104, 58, 104, 32, 42, 4);
      fillTriangle(set, 102, 104, 154, 104, 128, 42, 5);
      fillRect(set, 0, 104, w, h - 104, 6);
      fillTriangle(set, 58, 104, 102, 104, 80, 44, 1); // Outer flame
      fillTriangle(set, 68, 104, 92, 104, 80, 66, 3); // Inner flame
    },
  },
  {
    id: 20,
    name: 'Butterfly Wing',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 10, rows: 7, colorCount: 6, maxDockSlots: 5 },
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
    config: { cols: 10, rows: 8, colorCount: 6, maxDockSlots: 5 },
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
    config: { cols: 10, rows: 8, colorCount: 6, maxDockSlots: 5 },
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
      fillTriangle(set, 38, 56, 66, 56, 44, 18, 1);
      fillTriangle(set, 94, 56, 122, 56, 116, 18, 1);
      fillTriangle(set, 34, 54, 126, 54, 80, 108, 1);
      fillCircle(set, 56, 72, 11, 3);
      fillCircle(set, 104, 72, 11, 3);
      fillCircle(set, 80, 98, 9, 2);
      fillCircle(set, 26, 26, 10, 5);
    },
  },
  {
    id: 26,
    name: 'Modern Portrait',
    chapter: 'Gallery',
    mysteryCount: 3,
    config: { cols: 11, rows: 8, colorCount: 6, maxDockSlots: 5 },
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
    config: { cols: 11, rows: 8, colorCount: 6, maxDockSlots: 5 },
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
      fillBg(set, w, h, 7);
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
    config: { cols: 12, rows: 8, colorCount: 6, maxDockSlots: 5 },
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
      fillBg(set, w, h, 7);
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
    config: { cols: 12, rows: 9, colorCount: 6, maxDockSlots: 5 },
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
    config: { cols: 12, rows: 9, colorCount: 6, maxDockSlots: 5 },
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
      fillBg(set, w, h, 7);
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
    paint: (set, w, h) => {
      fillBg(set, w, h, 7);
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
];

export const CAMPAIGN_LEVEL_COUNT = BLUEPRINTS.length;

const levelCache = new Map<number, LevelDef>();

export function getLevel(levelId: number): LevelDef {
  const cached = levelCache.get(levelId);
  if (cached) {
    return {
      ...cached,
      sandCells: new Uint8Array(cached.sandCells),
      buses: cached.buses.map((b) => ({ ...b })),
    };
  }

  const blueprint = BLUEPRINTS.find((b) => b.id === levelId);
  if (blueprint) {
    const sandCells = buildMosaic(blueprint.paint);
    const buses = generateSolvableParkingLot(
      sandCells,
      SAND_WIDTH,
      SAND_HEIGHT,
      blueprint.config.cols,
      blueprint.config.rows,
      blueprint.seed,
      blueprint.desiredBuses,
      blueprint.mysteryCount,
      blueprint.config.maxDockSlots
    );
    const def: LevelDef = {
      id: blueprint.id,
      name: blueprint.name,
      chapter: blueprint.chapter,
      width: SAND_WIDTH,
      height: SAND_HEIGHT,
      sandCells,
      buses,
      config: { ...blueprint.config },
    };
    levelCache.set(levelId, def);
    return {
      ...def,
      sandCells: new Uint8Array(def.sandCells),
      buses: def.buses.map((b) => ({ ...b })),
    };
  }

  // Endless deterministic escalating Master/Mega stages (46+)
  const endlessIndex = Math.max(0, levelId - CAMPAIGN_LEVEL_COUNT - 1);
  const colorCount = Math.min(7, 6 + (levelId % 2));
  const dims = [
    { cols: 12, rows: 9 },
    { cols: 13, rows: 9 },
    { cols: 13, rows: 10 },
  ][endlessIndex % 3]!;
  const { cols, rows } = dims;
  const maxDockSlots = levelId % 3 === 0 ? 4 : 5;
  const mysteryCount = 6 + (endlessIndex % 4);
  const desiredBuses = 40 + (endlessIndex % 9);
  const seed = levelId * 9973 + 42;

  const sandCells = buildMosaic((set, w, h) => {
    fillBg(set, w, h, 7);
    let s = seed >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const mode = endlessIndex % 5;
    const cx = w * 0.5;
    const cy = h * 0.5;

    if (mode === 0) {
      // Kaleidoscope wedges & concentric rings
      const wedges = 10 + (endlessIndex % 3) * 2;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const d = Math.hypot(x - cx, y - cy);
          const ang = Math.atan2(y - cy, x - cx) + Math.PI;
          const idx = Math.floor(d / 15) + Math.floor((ang / (Math.PI * 2)) * wedges);
          set(x, y, 1 + (idx % colorCount));
        }
      }
      fillStar(set, cx, cy, 18, 8, 6, 3);
    } else if (mode === 1) {
      // Diagonal tartan quilt + center medallion
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const u = Math.floor((x + y) / 18);
          const v = Math.floor((x - y + 200) / 18);
          set(x, y, 1 + ((u * 2 + v) % colorCount));
        }
      }
      fillCircle(set, cx, cy, 20, 7);
      fillCircle(set, cx, cy, 12, 1);
    } else if (mode === 2) {
      // Layered horizon mountain bands + sun/moon
      const skyColor = 2 + (endlessIndex % 2) * 3;
      fillBg(set, w, h, skyColor);
      fillCircle(set, 28 + rnd() * (w - 56), 24, 13, 3);
      for (let band = 0; band < 4; band++) {
        const baseY = 48 + band * 18;
        const c = 1 + ((band + endlessIndex) % colorCount);
        const freq = 0.045 + band * 0.012;
        const phase = rnd() * Math.PI * 2;
        for (let x = 0; x < w; x++) {
          const yTop = Math.round(baseY + Math.sin(x * freq + phase) * 9);
          fillRect(set, x, yTop, 1, h - yTop, c);
        }
      }
    } else if (mode === 3) {
      // Concentric ripple bullseye + floating circles
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const d = Math.hypot(x - cx, y - cy);
          set(x, y, 1 + (Math.floor(d / 11) % colorCount));
        }
      }
      for (let i = 0; i < 6; i++) {
        fillCircle(set, 20 + rnd() * (w - 40), 18 + rnd() * (h - 36), 9, 1 + ((i + 3) % colorCount));
      }
    } else {
      // Dual spiral mosaic
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const d = Math.hypot(x - cx, y - cy);
          const ang = Math.atan2(y - cy, x - cx) + Math.PI;
          const swirl = Math.floor((ang / (Math.PI * 2)) * colorCount + d * 0.075);
          set(x, y, 1 + (swirl % colorCount));
        }
      }
      fillCircle(set, cx, cy, 13, 7);
    }
  });

  const buses = generateSolvableParkingLot(
    sandCells,
    SAND_WIDTH,
    SAND_HEIGHT,
    cols,
    rows,
    seed,
    desiredBuses,
    mysteryCount,
    maxDockSlots
  );

  const def: LevelDef = {
    id: levelId,
    name: `Mosaic ${levelId}`,
    width: SAND_WIDTH,
    height: SAND_HEIGHT,
    sandCells,
    buses,
    config: { cols, rows, colorCount, maxDockSlots },
  };
  levelCache.set(levelId, def);
  return {
    ...def,
    sandCells: new Uint8Array(def.sandCells),
    buses: def.buses.map((b) => ({ ...b })),
  };
}

export function listCampaignMeta(): Array<{
  id: number;
  name: string;
  colorCount: number;
  chapter: ChapterName;
  mysteryCount: number;
  maxDockSlots: number;
}> {
  return BLUEPRINTS.map((b) => ({
    id: b.id,
    name: b.name,
    colorCount: b.config.colorCount,
    chapter: b.chapter,
    mysteryCount: b.mysteryCount,
    maxDockSlots: b.config.maxDockSlots,
  }));
}
