import { PALETTE } from './palette';
import { initSandShade } from './sandSnapshot';

const PALETTE_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  ...PALETTE.map((p) => p.rgb),
];

export function writeMineralSandPixels(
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
          castShadow = -16;
        } else if (
          (x > 1 && cells[i - 2] !== 0) ||
          (y > 1 && cells[i - sw2] !== 0) ||
          (x > 0 && y > 0 && cells[i - sw - 1] !== 0)
        ) {
          castShadow = -9;
        } else if (y > 2 && cells[i - sw3] !== 0) {
          castShadow = -4;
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
          crest = airUL && !airUR ? 20 : !airUL && airUR ? -6 : 13;
        } else if (
          y > 3 &&
          cells[i - sw] !== 0 &&
          cells[i - sw2] === 0 &&
          cells[i - sw3] === 0 &&
          cells[i - sw4] === 0
        ) {
          const airUL = x > 1 && cells[i - sw2 - 1] === 0;
          const airUR = x < sw - 2 && cells[i - sw2 + 1] === 0;
          crest = !airUL && airUR ? -3 : 7;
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

        // Exposed drain-cavity overhang & trench-wall bevel shading (air-to-sand borders only — zero internal color bleed)
        let drainDepth = 0;
        if (y < sh - 1 && cells[i + sw] === 0) {
          drainDepth -= 11;
        } else if (y < sh - 2 && cells[i + sw2] === 0) {
          drainDepth -= 5;
        }
        if (x > 0 && cells[i - 1] === 0) {
          drainDepth += 5;
        }
        if (x < sw - 1 && cells[i + 1] === 0) {
          drainDepth -= 6;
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
        const delta = s + crest + drainDepth + edgeAo + cbShift;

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
let cachedPreviewShade: Int8Array | null = null;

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

  const len = width * height;
  if (!cachedPreviewShade || cachedPreviewShade.length !== len) {
    cachedPreviewShade = new Int8Array(len);
  }
  initSandShade(cachedPreviewShade, width, seed);
  writeMineralSandPixels(
    cachedPreviewImg.data,
    cells,
    cachedPreviewShade,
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
