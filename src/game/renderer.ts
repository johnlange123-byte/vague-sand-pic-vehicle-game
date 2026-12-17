import type { GameEngine } from './engine';
import { clampByte, getColorDef } from './palette';
import { checkBusPath } from './parkingLot';
import { SAND_HEIGHT, SAND_WIDTH } from './sandGrid';
import type { Bus, Dir, RoadVehicle } from './types';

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
}

export function computeStageLayout(
  cssW: number,
  cssH: number,
  cols: number,
  rows: number,
  canAddSlot: boolean
): StageLayout {
  const padX = 12;
  const topPad = 4;
  const bottomPad = 6;
  const usableW = Math.max(240, cssW - padX * 2);
  const usableH = Math.max(360, cssH - topPad - bottomPad);

  const sandH = Math.round(usableH * 0.37);
  const gapAfterSand = 6;
  const gapAfterRoad = 14;

  // Estimate cellSize cleanly first so road height matches two 1:1 top-down lanes
  const lotMargin = 10;
  const estRoadH = 62;
  const estLotH = Math.max(150, usableH - sandH - estRoadH - gapAfterSand - gapAfterRoad);
  const maxCellW = Math.floor((usableW - lotMargin * 2) / cols);
  const maxCellH = Math.floor((estLotH - lotMargin * 2) / rows);
  const cellSize = Math.max(22, Math.min(maxCellW, maxCellH, 32));

  const roadH = Math.max(58, Math.round(cellSize * 2.25));
  const lotH = Math.max(150, usableH - sandH - roadH - gapAfterSand - gapAfterRoad);

  const sandFrame: Rect = { x: padX, y: topPad, w: usableW, h: sandH };
  const sandAspect = SAND_WIDTH / SAND_HEIGHT;
  const innerPad = 6;
  let innerW = sandFrame.w - innerPad * 2;
  let innerH = Math.round(innerW / sandAspect);
  if (innerH > sandFrame.h - innerPad * 2) {
    innerH = sandFrame.h - innerPad * 2;
    innerW = Math.round(innerH * sandAspect);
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

  const pillW = canAddSlot ? 78 : 54;
  const pillH = 22;
  const roadPillRect: Rect = {
    x: Math.round(cssW * 0.5 - pillW * 0.5),
    y: roadZone.y + roadZone.h - Math.round(pillH * 0.45),
    w: pillW,
    h: pillH,
  };

  const extraSlotBtnRect: Rect | null = canAddSlot
    ? {
        x: roadPillRect.x + roadPillRect.w - 22,
        y: roadPillRect.y + 1,
        w: 20,
        h: 20,
      }
    : null;

  const lotFrame: Rect = {
    x: padX,
    y: roadZone.y + roadZone.h + gapAfterRoad,
    w: usableW,
    h: lotH,
  };

  const finalCellSize = Math.max(
    22,
    Math.min(
      Math.floor((lotFrame.w - lotMargin * 2) / cols),
      Math.floor((lotFrame.h - lotMargin * 2) / rows),
      32
    )
  );

  const gridW = finalCellSize * cols;
  const gridH = finalCellSize * rows;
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
    cellSize: finalCellSize,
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
  const rad = Math.min(r, w * 0.5, h * 0.5);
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
  private sandImgData: ImageData | null = null;
  private lastLayout: StageLayout | null = null;

  constructor() {
    this.sandCanvas = document.createElement('canvas');
    const ctx = this.sandCanvas.getContext('2d');
    if (!ctx) throw new Error('Could not create offscreen 2D context');
    this.sandCtx = ctx;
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
    const { roadZone } = layout;
    const p = rv.laneProgress;
    const smoothLane = p * p * (3 - 2 * p);
    const upperY = roadZone.y + roadZone.h * 0.31;
    const lowerY = roadZone.y + roadZone.h * 0.69;
    return upperY + (lowerY - upperY) * smoothLane;
  }

  render(
    ctx: CanvasRenderingContext2D,
    cssW: number,
    cssH: number,
    dpr: number,
    engine: GameEngine,
    nowMs: number
  ): void {
    const canAddSlot = engine.boosters.extraSlot > 0 && engine.maxRoadSlots < 6;
    const layout = computeStageLayout(
      cssW,
      cssH,
      engine.level.config.cols,
      engine.level.config.rows,
      canAddSlot
    );
    this.lastLayout = layout;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    this.drawSandBasin(ctx, layout, engine);
    this.drawRoadZone(ctx, layout, engine);
    this.drawParkingLot(ctx, layout, engine, nowMs);
    this.drawExhaustPuffs(ctx, layout, engine);
    this.drawExitingVehicles(ctx, layout, engine);
    this.drawParticles(ctx, layout, engine);
    this.drawCelebrationParticles(ctx, layout, engine);
    this.drawRoadPill(ctx, layout, engine);

    ctx.restore();
  }

  private drawSandBasin(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine
  ): void {
    const { sandFrame, sandInner } = layout;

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
    if (
      !this.sandImgData ||
      this.sandCanvas.width !== sw ||
      this.sandCanvas.height !== sh
    ) {
      this.sandCanvas.width = sw;
      this.sandCanvas.height = sh;
      this.sandImgData = this.sandCtx.createImageData(sw, sh);
    }

    const data = this.sandImgData.data;
    const cells = engine.sand.cells;
    const shade = engine.sand.shade;

    for (let i = 0; i < cells.length; i++) {
      const p = i * 4;
      const c = cells[i]!;
      if (c === 0) {
        data[p] = 236;
        data[p + 1] = 231;
        data[p + 2] = 220;
        data[p + 3] = 255;
      } else {
        const def = getColorDef(c);
        const s = shade[i] ?? 0;
        const crest = i >= sw && cells[i - sw] === 0 ? 12 : 0;
        data[p] = clampByte(def.rgb[0] + s + crest);
        data[p + 1] = clampByte(def.rgb[1] + s + crest);
        data[p + 2] = clampByte(def.rgb[2] + s + crest);
        data[p + 3] = 255;
      }
    }

    this.sandCtx.putImageData(this.sandImgData, 0, 0);

    ctx.save();
    roundRectPath(ctx, sandInner.x, sandInner.y, sandInner.w, sandInner.h, 8);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      this.sandCanvas,
      sandInner.x,
      sandInner.y,
      sandInner.w,
      sandInner.h
    );
    ctx.fillStyle = 'rgba(31, 28, 24, 0.08)';
    ctx.fillRect(sandInner.x, sandInner.y, sandInner.w, 4);
    ctx.restore();
  }

  private drawRoadZone(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine
  ): void {
    const { roadZone } = layout;

    ctx.fillStyle = '#C8C1B4';
    ctx.fillRect(roadZone.x, roadZone.y, roadZone.w, roadZone.h);

    const curbH = 4;
    ctx.fillStyle = '#7E7972';
    ctx.fillRect(roadZone.x, roadZone.y + curbH, roadZone.w, roadZone.h - curbH * 2);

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
    ctx.rect(roadZone.x, roadZone.y - 2, roadZone.w, roadZone.h + 8);
    ctx.clip();

    for (const rv of engine.roadVehicles) {
      this.drawRoadVehicle(ctx, layout, rv);
    }

    ctx.restore();
  }

  private drawRoadVehicle(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    rv: RoadVehicle
  ): void {
    const { cellSize } = layout;
    const cx = this.getRoadVehicleCenterX(layout, rv.roadX);
    const cy = this.getRoadVehicleCenterY(layout, rv);
    const fillRatio = Math.max(0, Math.min(1, rv.filled / Math.max(1, rv.bus.capacity)));

    // Exact 1:1 dimensions matching parking lot vehicles, rotated right (+PI/2)
    const localW = cellSize - 4;
    const localH = rv.bus.length * cellSize - 4;

    this.drawVehicleCentered(
      ctx,
      cx,
      cy,
      localW,
      localH,
      Math.PI * 0.5,
      rv.bus,
      true,
      0,
      1,
      1,
      true,
      fillRatio
    );

    // Crisp percentage or completion checkmark badge centered on top
    const pct = Math.min(99, Math.round(fillRatio * 100));
    const badgeW = rv.completed ? 22 : 30;
    const badgeH = 14;
    const badgeScale =
      rv.completePopTimer > 0
        ? 1 + Math.sin((rv.completePopTimer / 0.28) * Math.PI) * 0.20
        : 1;

    ctx.save();
    ctx.translate(cx - 2, cy);
    ctx.scale(badgeScale, badgeScale);
    roundRectPath(ctx, -badgeW * 0.5, -badgeH * 0.5, badgeW, badgeH, 7);
    ctx.fillStyle = rv.completed ? '#2F9E66' : 'rgba(31, 28, 24, 0.84)';
    ctx.fill();

    if (rv.completed) {
      ctx.strokeStyle = '#FCFBF8';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-4.2, 0.2);
      ctx.lineTo(-1.0, 3.2);
      ctx.lineTo(4.6, -2.8);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#FCFBF8';
      ctx.font = '600 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${pct}%`, 0, 0.5);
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

    roundRectPath(ctx, roadPillRect.x, roadPillRect.y, roadPillRect.w, roadPillRect.h, 11);
    ctx.fillStyle = '#FCFBF8';
    ctx.fill();
    ctx.strokeStyle = active >= max ? '#C85A32' : 'rgba(31, 28, 24, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const textCenterX = extraSlotBtnRect
      ? roadPillRect.x + (roadPillRect.w - 22) * 0.5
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
        10
      );
      ctx.fillStyle = '#2F9E66';
      ctx.fill();

      const px = extraSlotBtnRect.x + extraSlotBtnRect.w * 0.5;
      const py = extraSlotBtnRect.y + extraSlotBtnRect.h * 0.5;
      ctx.strokeStyle = '#FCFBF8';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px - 4, py);
      ctx.lineTo(px + 4, py);
      ctx.moveTo(px, py - 4);
      ctx.lineTo(px, py + 4);
      ctx.stroke();
    }
  }

  private drawParkingLot(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine,
    nowMs: number
  ): void {
    const { lotFrame, lotGridOrigin, cellSize } = layout;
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

    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.008);

    for (const bus of engine.parkedBuses) {
      const vertical = bus.dir === 'N' || bus.dir === 'S';
      let cx = lotGridOrigin.x + (bus.x + (vertical ? 0.5 : bus.length * 0.5)) * cellSize;
      let cy = lotGridOrigin.y + (bus.y + (vertical ? bus.length * 0.5 : 0.5)) * cellSize;

      const bump = engine.blockedBumps.find((b) => b.busId === bus.id);
      if (bump) {
        const p = bump.elapsed / bump.duration;
        const mag = Math.sin(p * Math.PI) * 4;
        if (bump.dir === 'N') cy -= mag;
        else if (bump.dir === 'S') cy += mag;
        else if (bump.dir === 'W') cx -= mag;
        else cx += mag;
      }

      const nudge = engine.blockerNudges.find((n) => n.busId === bus.id);
      if (nudge) {
        const p = nudge.elapsed / nudge.duration;
        const mag = Math.sin(p * Math.PI) * 2.5;
        if (nudge.dir === 'N') cy -= mag;
        else if (nudge.dir === 'S') cy += mag;
        else if (nudge.dir === 'W') cx -= mag;
        else cx += mag;
      }

      const pop = engine.revealPops.find((r) => r.busId === bus.id);
      const scale = pop ? 1 + Math.sin((pop.elapsed / pop.duration) * Math.PI) * 0.12 : 1;

      const path = checkBusPath(bus, engine.parkedBuses, cols, rows);
      const localW = cellSize - 4;
      const localH = bus.length * cellSize - 4;

      this.drawVehicleCentered(
        ctx,
        cx,
        cy,
        localW,
        localH,
        dirToAngle(bus.dir),
        bus,
        path.unblocked,
        engine.liftMode ? pulse : 0,
        scale,
        1,
        true,
        undefined
      );
    }
  }

  /**
   * Draws a 100% top-down, wheel-free vehicle centered at (cx, cy) in canonical North-facing
   * dimensions (w = short side, h = length), rotated by `angle`.
   * When `fillRatio` is defined (road mode), renders the open top cargo bay filling with sand.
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
    scaleX = 1,
    scaleY = scaleX,
    drawShadow = true,
    fillRatio?: number
  ): void {
    const isHidden = Boolean(bus.hidden);
    const def = getColorDef(bus.color);
    const isCar = bus.kind === 'car';
    const isPickup = bus.kind === 'pickup';
    const inset = isCar ? 2 : 0;
    const vw = Math.max(14, w - inset * 2);
    const vh = Math.max(24, h - inset * 2);
    const x = -vw * 0.5;
    const y = -vh * 0.5;
    const radius = isCar ? 8 : 6;

    const bodyFill = isHidden ? '#787268' : def.hex;
    const borderFill = liftHighlight > 0 ? '#1F1C18' : isHidden ? '#5A554D' : def.darkHex;
    const accentFill = isHidden ? '#948D82' : def.lightHex;
    const inkColor = isHidden ? '#FCFBF8' : def.inkHex;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.scale(scaleX, scaleY);

    // Subtle top-down ground contact shadow (no wheels)
    if (drawShadow) {
      roundRectPath(ctx, x, y + 2, vw, vh, radius);
      ctx.fillStyle = 'rgba(31, 28, 24, 0.18)';
      ctx.fill();
    }

    // Main body shell
    roundRectPath(ctx, x, y, vw, vh, radius);
    ctx.fillStyle = bodyFill;
    ctx.fill();
    ctx.strokeStyle = borderFill;
    ctx.lineWidth = liftHighlight > 0 ? 2 : 1.4;
    ctx.stroke();

    const onRoad = fillRatio !== undefined;
    const wsPad = Math.max(3, Math.round(vw * 0.18));
    const wsH = Math.max(4, Math.round(vh * 0.12));

    // Top-down cargo well / roof treatment
    if (onRoad) {
      const hopperFill = bus.color === 7 ? def.hex : def.lightHex;
      const bedPad = Math.max(3, Math.round(vw * 0.16));
      const bedTop = isPickup ? y + vh * 0.44 : y + wsH + 6;
      const bedBot = y + vh - 5;
      const bedW = vw - bedPad * 2;
      const bedH = Math.max(8, bedBot - bedTop);

      roundRectPath(ctx, x + bedPad, bedTop, bedW, bedH, 3);
      ctx.fillStyle = 'rgba(31, 28, 24, 0.28)';
      ctx.fill();

      if (fillRatio > 0) {
        const clamped = Math.max(0, Math.min(1, fillRatio));
        const fillH = Math.max(3, bedH * clamped);
        ctx.save();
        roundRectPath(ctx, x + bedPad, bedTop, bedW, bedH, 3);
        ctx.clip();
        ctx.fillStyle = hopperFill;
        ctx.fillRect(x + bedPad, bedTop + bedH - fillH, bedW, fillH);
        ctx.restore();
      }
    } else if (isPickup && !isHidden) {
      const bedInset = Math.max(3, Math.round(vw * 0.18));
      roundRectPath(ctx, x + bedInset, y + vh * 0.52, vw - bedInset * 2, vh * 0.39, 3);
      ctx.fillStyle = 'rgba(31, 28, 24, 0.24)';
      ctx.fill();
    } else {
      roundRectPath(ctx, x + 3, y + 3, vw - 6, vh - 6, Math.max(3, radius - 2));
      ctx.fillStyle = accentFill;
      ctx.globalAlpha = unblocked ? 0.34 : 0.20;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Top-down front windshield (dark tint for Cream vehicles)
    ctx.fillStyle =
      !isHidden && bus.color === 7
        ? 'rgba(45, 40, 34, 0.78)'
        : 'rgba(252, 251, 248, 0.88)';
    roundRectPath(ctx, x + wsPad, y + 3, vw - wsPad * 2, wsH, 2);
    ctx.fill();

    if (!onRoad) {
      if (isHidden) {
        const arrowScale = Math.min(0.75, vw / 24);
        this.drawDirectionArrow(ctx, 0, y + wsH + 10, arrowScale, inkColor, 0.9);
        ctx.save();
        ctx.translate(0, 5);
        ctx.rotate(-angle);
        ctx.fillStyle = '#FCFBF8';
        ctx.font = `600 ${Math.max(11, Math.round(vw * 0.55))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', 0, 0.5);
        ctx.restore();
      } else {
        const arrowScale = Math.min(1, vw / 24);
        this.drawDirectionArrow(ctx, 0, 0, arrowScale, inkColor, unblocked ? 1 : 0.72);
      }
    }

    ctx.restore();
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
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(0, 6);
    ctx.lineTo(0, -6);
    ctx.moveTo(-4.5, -1.5);
    ctx.lineTo(0, -6);
    ctx.lineTo(4.5, -1.5);
    ctx.stroke();
    ctx.restore();
  }

  private drawExhaustPuffs(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine
  ): void {
    const { lotGridOrigin, cellSize, roadZone } = layout;
    for (const puff of engine.exhaustPuffs) {
      let px = 0;
      let py = 0;
      if (puff.space === 'lot') {
        px = lotGridOrigin.x + puff.x * cellSize;
        py = lotGridOrigin.y + puff.y * cellSize;
        if (py < roadZone.y + roadZone.h) continue;
      } else {
        px = this.getRoadVehicleCenterX(layout, puff.x);
        py = roadZone.y + roadZone.h * 0.69 + puff.y;
      }

      const t = puff.age / puff.maxAge;
      const alpha = Math.max(0, (1 - t) * 0.70);
      const r = puff.size * (0.7 + t * 0.75);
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
    const { lotGridOrigin, cellSize, lotFrame, width, height, roadZone } = layout;

    for (const ex of engine.exitingVehicles) {
      const bus = ex.bus;
      const vertical = bus.dir === 'N' || bus.dir === 'S';
      const startCx = lotGridOrigin.x + (bus.x + (vertical ? 0.5 : bus.length * 0.5)) * cellSize;
      const startCy = lotGridOrigin.y + (bus.y + (vertical ? bus.length * 0.5 : 0.5)) * cellSize;
      const localW = cellSize - 4;
      const localH = bus.length * cellSize - 4;
      const t = Math.min(1, ex.progress);
      // Smooth ease-in cubic-quadratic blend for clean physical launch
      const ease = t < 0.35 ? (t / 0.35) * (t / 0.35) * 0.22 : 0.22 + ((t - 0.35) / 0.65) * 0.78;

      if (ex.mode === 'lift') {
        const targetCx = -localH * 0.6 - 12;
        const targetCy = roadZone.y + roadZone.h * 0.31;
        const gx = startCx + (targetCx - startCx) * t;
        const gy = startCy + (targetCy - startCy) * t;
        const liftH = Math.sin(t * Math.PI) * 38;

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
          1 + Math.sin(t * Math.PI) * 0.10,
          1 + Math.sin(t * Math.PI) * 0.10,
          false,
          undefined
        );
        continue;
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, lotFrame.y, width, height - lotFrame.y);
      ctx.clip();

      let cx = startCx;
      let cy = startCy;
      let angle = dirToAngle(bus.dir);

      if (bus.dir === 'E') {
        cx = startCx + (width + localH * 0.6 + 12 - startCx) * ease;
      } else if (bus.dir === 'W') {
        cx = startCx + (-localH * 0.6 - 12 - startCx) * ease;
      } else if (bus.dir === 'S') {
        cy = startCy + (height + localH * 0.6 + 12 - startCy) * ease;
      } else {
        // Constant-speed arc-length parameterization: straight up -> quarter-circle left turn -> straight left
        const R = Math.max(14, cellSize * 0.75);
        const apronCy = lotFrame.y + Math.max(14, localW * 0.6);
        const straightUpEnd = apronCy + R;
        const d1 = Math.max(0, startCy - straightUpEnd);
        const d2 = Math.PI * 0.5 * R;
        const exitX = -localH * 0.6 - 16;
        const turnEndX = startCx - R;
        const d3 = Math.max(0, turnEndX - exitX);
        const dist = ease * (d1 + d2 + d3);

        if (dist <= d1) {
          cx = startCx;
          cy = startCy - dist;
          angle = 0;
        } else if (dist <= d1 + d2) {
          const theta = ((dist - d1) / d2) * (Math.PI * 0.5);
          // Circle centered at (startCx - R, straightUpEnd), sweeping from right (theta=0) to top (theta=PI/2)
          cx = startCx - R + Math.cos(theta) * R;
          cy = straightUpEnd - Math.sin(theta) * R;
          angle = -theta;
        } else {
          const rem = dist - d1 - d2;
          cx = turnEndX - rem;
          cy = apronCy;
          angle = -Math.PI * 0.5;
        }
      }

      this.drawVehicleCentered(
        ctx,
        cx,
        cy,
        localW,
        localH,
        angle,
        bus,
        true,
        0,
        1,
        1,
        true,
        undefined
      );
      ctx.restore();
    }
  }

  private drawParticles(
    ctx: CanvasRenderingContext2D,
    layout: StageLayout,
    engine: GameEngine
  ): void {
    const { sandInner, roadZone } = layout;

    for (const pt of engine.particles) {
      const def = getColorDef(pt.color);
      const sx = sandInner.x + pt.sx * sandInner.w;
      const sy = sandInner.y + pt.sy * sandInner.h;

      const targetVeh = engine.roadVehicles.find((v) => v.id === pt.targetVehicleId);
      const tx = targetVeh
        ? this.getRoadVehicleCenterX(layout, targetVeh.roadX)
        : this.getRoadVehicleCenterX(layout, pt.fallbackTx);
      const ty = targetVeh
        ? this.getRoadVehicleCenterY(layout, targetVeh)
        : roadZone.y + roadZone.h * 0.31;

      const t = Math.min(1, pt.t);
      const inv = 1 - t;
      const ctrlX = (sx + tx) * 0.5;
      const ctrlY = (sy + ty) * 0.5 - 3;
      const px = inv * inv * sx + 2 * inv * t * ctrlX + t * t * tx;
      const py = inv * inv * sy + 2 * inv * t * ctrlY + t * t * ty;

      ctx.fillStyle = def.hex;
      ctx.fillRect(px - pt.size * 0.5, py - pt.size * 0.5, pt.size, pt.size);
    }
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
