import type { ColorDef } from './types';

export const PALETTE: readonly ColorDef[] = [
  {
    id: 1,
    name: 'Coral',
    hex: '#E0524B',
    lightHex: '#EC7872',
    darkHex: '#B63A34',
    inkHex: '#FCFBF8',
    rgb: [224, 82, 75],
  },
  {
    id: 2,
    name: 'Cobalt',
    hex: '#2E74C0',
    lightHex: '#5495DA',
    darkHex: '#1F5694',
    inkHex: '#FCFBF8',
    rgb: [46, 116, 192],
  },
  {
    id: 3,
    name: 'Marigold',
    hex: '#E8AD25',
    lightHex: '#F3C555',
    darkHex: '#B98412',
    inkHex: '#1F1C18',
    rgb: [232, 173, 37],
  },
  {
    id: 4,
    name: 'Emerald',
    hex: '#2F9E66',
    lightHex: '#4EBD84',
    darkHex: '#1F784B',
    inkHex: '#FCFBF8',
    rgb: [47, 158, 102],
  },
  {
    id: 5,
    name: 'Plum',
    hex: '#8651B5',
    lightHex: '#A474CF',
    darkHex: '#63378C',
    inkHex: '#FCFBF8',
    rgb: [134, 81, 181],
  },
  {
    id: 6,
    name: 'Teal',
    hex: '#1F9EA8',
    lightHex: '#41BDC7',
    darkHex: '#15767E',
    inkHex: '#FCFBF8',
    rgb: [31, 158, 168],
  },
  {
    id: 7,
    name: 'Cream',
    hex: '#EFE4CA',
    lightHex: '#F9F2DF',
    darkHex: '#B09E7C',
    inkHex: '#1F1C18',
    rgb: [239, 228, 202],
  },
];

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
