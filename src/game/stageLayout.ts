import { getHopperBackFraction } from './engine';
import { type ExitPads } from './exitKinematics';
import { SAND_HEIGHT, SAND_WIDTH } from './sandGrid';
import type { Dir, RoadVehicle } from './types';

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
  speedBtnRect: Rect;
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

export function hashBusId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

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
  showRearGlass: boolean;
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

  const roofTop = isCar || isBus ? wsBot + 2 : wsBot;
  const rearGlassH = Math.max(3, vh * 0.10);
  const rearGlassTop = y + vh - Math.max(4.5, vh * 0.15) - rearGlassH;
  const rawRoofH = rearGlassTop - roofTop - 1.5;
  const showRearGlass = isCar && rawRoofH >= 5 && !colorblindMarks;
  const roofBot = isBus
    ? roofTop + (vh - (wsTop - y + wsH + 9))
    : isCar
      ? showRearGlass
        ? rearGlassTop - 1.5
        : Math.max(roofTop + 4, y + vh - 3.8)
      : y + vh - 3.8;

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

  const minTop = isPickup ? Math.max(wsBot + 1.0, y + vh * 0.46 + 0.3) : wsBot + 1.0;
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
    showRearGlass,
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

/**
 * Computes bounded `.ios-lot-haptic-overlay` coordinates inside `.stage-wrap`
 * so short landscape viewports never spill over `.booster-bar`.
 */
export function computeIosLotOverlayBounds(
  cssH: number,
  layout: Pick<StageLayout, 'roadPillRect' | 'lotFrame'>
): { top: number; height: number } | null {
  if (!Number.isFinite(cssH) || cssH <= 0) return null;
  const top = Math.max(0, Math.floor(Math.min(layout.roadPillRect.y - 6, layout.lotFrame.y)));
  const height = Math.max(0, Math.floor(cssH) - top);
  if (height < 16 || top >= cssH) return null;
  return { top, height };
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
  const usableH = Math.max(120, cssH - topPad - bottomPad);
  const isCompactViewport = usableH < 340;

  const gapAfterSand = isCompactViewport ? 3 : 5;
  const gapAfterRoad = isCompactViewport ? 22 : 30; // Keep apron strip compact while fitting pill + speed button cleanly
  const lotMarginX = 6;
  const lotMarginY = isCompactViewport ? 3 : 6;
  const sandAspect = sandWidth / sandHeight;
  const innerPad = 4;

  // Ideal sand frame fills available width cleanly up to 42.5% of stage height (tighter on short landscape)
  const maxAspectSandH = Math.round((usableW - innerPad * 2) / sandAspect + innerPad * 2);
  const idealSandH = Math.round(Math.min(usableH * (isCompactViewport ? 0.34 : 0.425), maxAspectSandH));
  const minSandH = isCompactViewport
    ? Math.max(48, Math.round(usableH * 0.24))
    : Math.max(118, Math.round(Math.min(idealSandH, usableH * 0.32)));

  const minCellFloor = isCompactViewport ? 6 : MIN_CELL_SIZE;
  const maxCellW = Math.floor((usableW - lotMarginX * 2) / cols);
  const upperCell = Math.max(minCellFloor, Math.min(MAX_CELL_SIZE, maxCellW));

  const findBestCellForSandH = (targetSandH: number): number => {
    const availForRoadAndLot = usableH - targetSandH - gapAfterSand - gapAfterRoad;
    for (let c = upperCell; c >= minCellFloor; c--) {
      const roadH = getRoadHeightForCell(c);
      const neededLotH = rows * c + lotMarginY * 2;
      if (roadH + neededLotH <= availForRoadAndLot) {
        return c;
      }
    }
    return minCellFloor;
  };

  let sandH = idealSandH;
  let cellSize = findBestCellForSandH(sandH);

  // On short mobile screens with dense lots, gently trim sand height so vehicles stay tappable
  const comfyTarget = Math.min(isCompactViewport ? 14 : 18, upperCell);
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

  // If ultra-tiny viewport still exceeds usableH, trim sandH first to prevent vertical overflow
  const overflow = sandH + gapAfterSand + roadH + gapAfterRoad + lotH - usableH;
  if (overflow > 0) {
    const sandFloor = isCompactViewport ? 44 : 96;
    sandH = Math.max(sandFloor, sandH - overflow);
  }

  const sandFrame: Rect = { x: padX, y: topPad, w: usableW, h: sandH };
  const availInnerW = sandFrame.w - innerPad * 2;
  const availInnerH = Math.max(24, sandFrame.h - innerPad * 2);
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
  const pillH = isCompactViewport ? 20 : 22;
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
        h: pillH - 2,
      }
    : null;

  const speedH = isCompactViewport ? 22 : 26;
  const speedW = 64;
  const rightEdge = sandFrame.x + sandFrame.w;
  const speedX = Math.max(roadPillRect.x + roadPillRect.w + 8, Math.round(rightEdge - speedW));
  const speedY = Math.round(roadZone.y + roadZone.h + (gapAfterRoad - speedH) * 0.5);
  const speedBtnRect: Rect = {
    x: speedX,
    y: speedY,
    w: Math.min(speedW, Math.max(48, rightEdge - speedX)),
    h: speedH,
  };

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
    speedBtnRect,
    lotFrame,
    lotGridOrigin,
    cellSize,
    gutter,
    roadCurbH: ROAD_CURB_H,
    upperLaneY,
    lowerLaneY,
  };
}

export function roundRectPath(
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

export function dirToAngle(dir: Dir): number {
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

export function getRoadVehicleCenterX(layout: StageLayout, roadX: number): number {
  return layout.sandInner.x + roadX * layout.sandInner.w;
}

export function computeRoadCellNorm(layout: Pick<StageLayout, 'cellSize' | 'sandInner'>): number {
  return layout.cellSize / Math.max(1, layout.sandInner.w);
}

export function getRoadVehicleCenterY(layout: StageLayout, rv: RoadVehicle): number {
  const p = rv.laneProgress;
  const smoothLane = p * p * (3 - 2 * p);
  return layout.upperLaneY + (layout.lowerLaneY - layout.upperLaneY) * smoothLane;
}

export function getRoadVehicleHopperCenterX(layout: StageLayout, rv: RoadVehicle): number {
  const vehLen = rv.bus.length * layout.cellSize - layout.gutter;
  const backShift = vehLen * 0.5 * getHopperBackFraction(rv.bus.kind);
  return getRoadVehicleCenterX(layout, rv.roadX) - backShift;
}
