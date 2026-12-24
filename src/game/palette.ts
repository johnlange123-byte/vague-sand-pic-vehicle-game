import type { ColorDef } from './types';

export const PALETTE: readonly ColorDef[] = [
  {
    id: 1,
    name: 'Coral',
    hex: '#C6463B',
    lightHex: '#E36F5E',
    darkHex: '#8E2E2B',
    inkHex: '#FCFBF8',
    rgb: [198, 70, 59],
  },
  {
    id: 2,
    name: 'Cobalt',
    hex: '#2464B0',
    lightHex: '#4D8CD1',
    darkHex: '#17437A',
    inkHex: '#FCFBF8',
    rgb: [36, 100, 176],
  },
  {
    id: 3,
    name: 'Marigold',
    hex: '#F2B82E',
    lightHex: '#FAD064',
    darkHex: '#B88114',
    inkHex: '#1F1C18',
    rgb: [242, 184, 46],
  },
  {
    id: 4,
    name: 'Emerald',
    hex: '#38A863',
    lightHex: '#5EC484',
    darkHex: '#21784A',
    inkHex: '#1F1C18',
    rgb: [56, 168, 99],
  },
  {
    id: 5,
    name: 'Plum',
    hex: '#6B357A',
    lightHex: '#9258A1',
    darkHex: '#482057',
    inkHex: '#FCFBF8',
    rgb: [107, 53, 122],
  },
  {
    id: 6,
    name: 'Teal',
    hex: '#2BB6C2',
    lightHex: '#5CD1DA',
    darkHex: '#1B7E8C',
    inkHex: '#1F1C18',
    rgb: [43, 182, 194],
  },
  {
    id: 7,
    name: 'Cream',
    hex: '#EFE4CA',
    lightHex: '#F9F2DF',
    darkHex: '#968462',
    inkHex: '#1F1C18',
    rgb: [239, 228, 202],
  },
];

/**
 * Distinct geometric glyph key per color ID for optional Colorblind Marks mode.
 * Keeps Cobalt vs Plum (deutan) and Emerald vs Teal (tritan) unmistakably distinct.
 */
export type ColorMarkShape =
  | 'dot'
  | 'square'
  | 'diamond'
  | 'triangle'
  | 'cross'
  | 'ring'
  | 'hollowDiamond';

const COLOR_MARK_SHAPES: readonly ColorMarkShape[] = [
  'dot',           // 1 Coral
  'square',        // 2 Cobalt
  'diamond',       // 3 Marigold
  'triangle',      // 4 Emerald
  'cross',         // 5 Plum
  'ring',          // 6 Teal
  'hollowDiamond', // 7 Cream
];

export function getColorMarkShape(colorId: number): ColorMarkShape {
  return COLOR_MARK_SHAPES[colorId - 1] ?? 'dot';
}

export function getColorDef(colorId: number): ColorDef {
  return PALETTE[colorId - 1] ?? PALETTE[0]!;
}

export function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Redmean perceptual RGB distance squared for color matching & separation.
 */
export function perceptualDistSq(
  a: readonly [number, number, number],
  b: readonly [number, number, number]
): number {
  const rMean = (a[0] + b[0]) * 0.5;
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return (
    (2 + rMean / 256) * dr * dr +
    4 * dg * dg +
    (2 + (255 - rMean) / 256) * db * db
  );
}
