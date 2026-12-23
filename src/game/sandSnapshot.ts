import { PALETTE_COUNT } from './types';

export const MAX_SAND_DIMENSION = 512;
export const MAX_SAND_CELLS = MAX_SAND_DIMENSION * MAX_SAND_DIMENSION;

export interface CompactSandSnapshot {
  cellsRle: Uint8Array;
  rngState: number;
  tickCount: number;
}

/**
 * Populates deterministic mineral strata & quartz facet shade values
 * without perturbing the physics RNG.
 */
export function initSandShade(shade: Int8Array, width: number, baseSeed: number): void {
  let shadeState = baseSeed >>> 0 || 1;
  const rand = (): number => {
    let t = (shadeState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const w = width;
  const len = shade.length;
  let prevNoise = 0;
  for (let i = 0; i < len; i++) {
    const y = Math.floor(i / w);
    const x = i - y * w;
    if (x === 0) prevNoise = 0;
    const strata = Math.round(
      Math.sin(y * 0.17 + Math.sin(x * 0.045) * 1.7 + Math.cos(x * 0.019) * 0.8) * 3.5
    );
    const rawNoise = rand() * 30 - 15; // -15..+15
    const base = Math.round(rawNoise * 0.78 + prevNoise * 0.22);
    prevNoise = rawNoise;
    const r = rand();
    const fleck =
      r < 0.075
        ? 11 + Math.floor(rand() * 8)
        : r > 0.925
          ? -(11 + Math.floor(rand() * 8))
          : 0;
    const val = Math.max(-34, Math.min(34, base + strata + fleck));
    shade[i] = val;
  }
}

/**
 * Byte-packed RLE encoder for low-memory Undo history (typically 4–12 KB vs 158 KB raw).
 * Header byte: 1 = [value, runLen(1..255)] pairs; 0 = raw fallback if checkerboard exceeds raw size.
 */
export function encodeCompactSandRle(cells: Uint8Array): Uint8Array {
  const len = cells.length;
  const buf: number[] = [1];
  let i = 0;
  let overflowed = false;
  while (i < len) {
    const val = cells[i]!;
    let count = 1;
    while (i + count < len && count < 255 && cells[i + count] === val) {
      count++;
    }
    buf.push(val, count);
    i += count;
    if (buf.length > len + 1) {
      overflowed = true;
      break;
    }
  }
  if (overflowed) {
    const raw = new Uint8Array(len + 1);
    raw[0] = 0;
    raw.set(cells, 1);
    return raw;
  }
  return Uint8Array.from(buf);
}

/**
 * Decodes byte-packed RLE sand cells into `dest`. Returns false if header is empty/invalid.
 */
export function decodeCompactSandRle(rle: Uint8Array, dest: Uint8Array): boolean {
  const len = dest.length;
  if (rle.length === 0) return false;

  if (rle[0] === 0 && rle.length >= len + 1) {
    dest.set(rle.subarray(1, len + 1));
    return true;
  }
  if (rle[0] === 1) {
    let out = 0;
    for (let i = 1; i + 1 < rle.length && out < len; i += 2) {
      const val = rle[i]!;
      const count = rle[i + 1]!;
      const end = Math.min(len, out + count);
      dest.fill(val, out, end);
      out = end;
    }
    if (out < len) dest.fill(0, out, len);
    return true;
  }
  return false;
}

/**
 * String RLE encoder for JSON active-run persistence (`vspvg-run-v1`).
 */
export function encodeSandRle(cells: Uint8Array): string {
  if (cells.length === 0) return '';
  const parts: string[] = [];
  let cur = cells[0]!;
  let count = 1;
  for (let i = 1; i < cells.length; i++) {
    const v = cells[i]!;
    if (v === cur) {
      count++;
    } else {
      parts.push(count > 1 ? `${cur}:${count}` : `${cur}`);
      cur = v;
      count = 1;
    }
  }
  parts.push(count > 1 ? `${cur}:${count}` : `${cur}`);
  return parts.join(',');
}

/**
 * Decodes string RLE sand cells with strict palette and length bounds.
 */
export function decodeSandRle(rle: string, expectedLen: number): Uint8Array | null {
  if (
    typeof rle !== 'string' ||
    !Number.isInteger(expectedLen) ||
    expectedLen <= 0 ||
    expectedLen > MAX_SAND_CELLS
  ) {
    return null;
  }
  if (rle.length === 0) return null;

  const out = new Uint8Array(expectedLen);
  const tokens = rle.split(',');
  let offset = 0;

  for (const tok of tokens) {
    if (!tok) return null;
    const colon = tok.indexOf(':');
    let valStr: string;
    let count = 1;
    if (colon >= 0) {
      if (tok.indexOf(':', colon + 1) >= 0) return null;
      valStr = tok.slice(0, colon);
      const countStr = tok.slice(colon + 1);
      if (!/^\d+$/.test(countStr)) return null;
      count = Number(countStr);
    } else {
      valStr = tok;
    }

    if (!/^\d+$/.test(valStr) || !Number.isInteger(count) || count <= 0) return null;
    const val = Number(valStr);
    if (val < 0 || val > PALETTE_COUNT) return null;
    if (offset + count > expectedLen) return null;

    if (val !== 0) {
      out.fill(val, offset, offset + count);
    }
    offset += count;
  }

  return offset === expectedLen ? out : null;
}

/**
 * Merges tiny isolated pixel clusters (< minGrains) into their nearest Euclidean
 * majority neighbor so custom photos never create frustrating stray colors or empty holes.
 */
export function cleanupTinySandClusters(
  cells: Uint8Array,
  width: number,
  height: number,
  minGrains = 25
): void {
  const counts = new Map<number, number>();
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]!;
    if (c > 0) counts.set(c, (counts.get(c) ?? 0) + 1);
  }

  const tinyColors = new Set<number>();
  let dominantColor = 0;
  let dominantCount = -1;
  for (const [c, cnt] of counts.entries()) {
    if (cnt < minGrains) {
      tinyColors.add(c);
    } else if (cnt > dominantCount) {
      dominantCount = cnt;
      dominantColor = c;
    }
  }
  if (tinyColors.size === 0 || dominantColor === 0) return;

  const copy = new Uint8Array(cells);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const c = copy[idx]!;
      if (c === 0 || !tinyColors.has(c)) continue;

      let replacement = 0;
      let bestDistSq = Infinity;
      for (let r = 1; r <= 6; r++) {
        if (r * r > bestDistSq) break;
        for (let dy = -r; dy <= r; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -r; dx <= r; dx++) {
            if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nc = copy[ny * width + nx]!;
            if (nc > 0 && !tinyColors.has(nc)) {
              const distSq = dx * dx + dy * dy;
              if (distSq < bestDistSq) {
                bestDistSq = distSq;
                replacement = nc;
              }
            }
          }
        }
      }
      cells[idx] = replacement > 0 ? replacement : dominantColor;
    }
  }
}
