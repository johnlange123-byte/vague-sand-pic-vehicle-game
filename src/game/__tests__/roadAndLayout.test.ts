import { describe, expect, it } from 'vitest';
import { AUTO_FINISH_SPEED_MULT, GameEngine, MANUAL_SPEED_MULT, STACKED_SPEED_MULT } from '../engine';
import { computeExitPathMetrics, easeExitProgress, EXIT_EASE_KNEE, sampleExitPose, sampleExitTailpipe } from '../exitKinematics';
import { HapticsEngine } from '../haptics';
import { getLevel } from '../levels';
import { checkBusPath } from '../parkingLot';
import {
  computeIosLotOverlayBounds,
  computeParkedVehicleOverlayBounds,
  computeRoadCellNorm,
  computeStageExitPads,
  computeStageLayout,
  GameRenderer,
  getVehicleCellGutter,
} from '../renderer';
import { getRoadVehicleHopperCenterX } from '../stageLayout';
import { SAND_HEIGHT, SAND_WIDTH } from '../sandGrid';
import type { Bus } from '../types';

describe('Road spacing, exits, layout bounds, and speed-up', () => {
  it('scales lot cellSize cleanly across viewports without overflowing lotFrame or clipping road lanes', () => {
    const cases = [
      { w: 390, h: 724, cols: 7, rows: 5 },
      { w: 390, h: 724, cols: 12, rows: 9 },
      { w: 390, h: 724, cols: 13, rows: 10 },
      { w: 390, h: 724, cols: 15, rows: 11 },
      { w: 390, h: 724, cols: 16, rows: 12 },
      { w: 360, h: 520, cols: 13, rows: 10 },
      { w: 360, h: 520, cols: 16, rows: 12 },
      { w: 360, h: 440, cols: 12, rows: 9 },
      { w: 440, h: 740, cols: 7, rows: 5 },
    ];

    const layouts = cases.map((c) => computeStageLayout(c.w, c.h, c.cols, c.rows, true));
    // Early 7x5 lot scales substantially larger than 12x9 Mega Lot on the same phone viewport
    expect(layouts[0]!.cellSize).toBeGreaterThanOrEqual(34);
    expect(layouts[0]!.cellSize).toBeGreaterThan(layouts[1]!.cellSize);

    for (let i = 0; i < cases.length; i++) {
      const c = cases[i]!;
      const l = layouts[i]!;
      const vehThick = Math.max(10, l.cellSize - l.gutter);
      const midRoadY = l.roadZone.y + l.roadZone.h * 0.5;

      // Grid stays strictly inside lotFrame
      expect(l.lotGridOrigin.x).toBeGreaterThanOrEqual(l.lotFrame.x);
      expect(l.lotGridOrigin.x + c.cols * l.cellSize).toBeLessThanOrEqual(
        l.lotFrame.x + l.lotFrame.w
      );
      expect(l.lotGridOrigin.y).toBeGreaterThanOrEqual(l.lotFrame.y);
      expect(l.lotGridOrigin.y + c.rows * l.cellSize).toBeLessThanOrEqual(
        l.lotFrame.y + l.lotFrame.h
      );

      // Upper and lower road lanes stay cleanly between curbs and center dashed divider
      expect(l.upperLaneY - vehThick * 0.5).toBeGreaterThanOrEqual(l.roadZone.y + l.roadCurbH);
      expect(l.upperLaneY + vehThick * 0.5).toBeLessThanOrEqual(midRoadY);
      expect(l.lowerLaneY - vehThick * 0.5).toBeGreaterThanOrEqual(midRoadY);
      expect(l.lowerLaneY + vehThick * 0.5).toBeLessThanOrEqual(
        l.roadZone.y + l.roadZone.h - l.roadCurbH
      );

      // Road count pill never overlaps vehicles in the lower passing lane
      expect(l.roadPillRect.y).toBeGreaterThanOrEqual(l.lowerLaneY + vehThick * 0.5);
    }
  });

  it('keeps sandInner inside sandFrame and roadPillRect/speedBtnRect inside apron strip on compact landscape viewports', () => {
    const compactCases = [
      { w: 440, h: 220, cols: 16, rows: 12, canAddSlot: true },
      { w: 440, h: 200, cols: 16, rows: 12, canAddSlot: true },
      { w: 440, h: 180, cols: 8, rows: 6, canAddSlot: true },
      { w: 440, h: 270, cols: 14, rows: 11, canAddSlot: true },
      { w: 640, h: 300, cols: 15, rows: 11, canAddSlot: false },
    ];
    for (const c of compactCases) {
      const l = computeStageLayout(c.w, c.h, c.cols, c.rows, c.canAddSlot);
      expect(l.sandInner.y).toBeGreaterThanOrEqual(l.sandFrame.y + 4);
      expect(l.sandInner.y + l.sandInner.h).toBeLessThanOrEqual(l.sandFrame.y + l.sandFrame.h - 4);
      expect(l.sandInner.y + l.sandInner.h).toBeLessThanOrEqual(l.roadZone.y);

      const apronTop = l.roadZone.y + l.roadZone.h;
      const apronBottom = l.lotFrame.y;
      expect(l.roadPillRect.y).toBeGreaterThanOrEqual(apronTop);
      expect(l.roadPillRect.y + l.roadPillRect.h).toBeLessThanOrEqual(apronBottom);
      expect(l.speedBtnRect.y).toBeGreaterThanOrEqual(apronTop);
      expect(l.speedBtnRect.y + l.speedBtnRect.h).toBeLessThanOrEqual(apronBottom);
      if (l.extraSlotBtnRect) {
        expect(l.extraSlotBtnRect.y).toBeGreaterThanOrEqual(l.roadPillRect.y);
        expect(l.extraSlotBtnRect.y + l.extraSlotBtnRect.h).toBeLessThanOrEqual(
          l.roadPillRect.y + l.roadPillRect.h
        );
      }
    }
  });

  it('keeps North row-0 exits continuous with zero downward snap and exact tailpipe alignment', () => {
    expect(easeExitProgress(0)).toBe(0);
    expect(easeExitProgress(1)).toBe(1);
    // C1 slope continuity across EXIT_EASE_KNEE
    const eps = 1e-4;
    const slopeLeft =
      (easeExitProgress(EXIT_EASE_KNEE) - easeExitProgress(EXIT_EASE_KNEE - eps)) / eps;
    const slopeRight =
      (easeExitProgress(EXIT_EASE_KNEE + eps) - easeExitProgress(EXIT_EASE_KNEE)) / eps;
    expect(Math.abs(slopeLeft - slopeRight)).toBeLessThan(0.01);

    const gridCases = [
      { w: 390, h: 724, cols: 7, rows: 5 },
      { w: 360, h: 440, cols: 12, rows: 9 },
    ];

    for (const gc of gridCases) {
      const layout = computeStageLayout(gc.w, gc.h, gc.cols, gc.rows, false);
      const pads = computeStageExitPads(layout, gc.cols, gc.rows);

      for (const length of [2, 3] as const) {
        const bus: Bus = {
          id: `n-row0-${length}`,
          x: 0,
          y: 0,
          length,
          dir: 'N',
          color: 1,
          capacity: 200,
          kind: length === 3 ? 'bus' : 'car',
        };
        const metrics = computeExitPathMetrics(bus, gc.cols, gc.rows, pads);
        expect(metrics.d1).toBeGreaterThan(0);

        const p0 = sampleExitPose(bus, 0, gc.cols, gc.rows, pads);
        expect(p0.gx).toBeCloseTo(metrics.startGx, 6);
        expect(p0.gy).toBeCloseTo(metrics.startGy, 6);
        expect(p0.angle).toBeCloseTo(0, 6);

        let prev = p0;
        for (let step = 1; step <= 100; step++) {
          const t = step / 100;
          const cur = sampleExitPose(bus, t, gc.cols, gc.rows, pads);
          // Never snaps downward (gy must be non-increasing) and never moves right
          expect(cur.gy).toBeLessThanOrEqual(prev.gy + 1e-6);
          expect(cur.gx).toBeLessThanOrEqual(prev.gx + 1e-6);

          // Tailpipe stays locked exactly length * 0.48 cells behind vehicle center
          const tail = sampleExitTailpipe(bus, t, gc.cols, gc.rows, pads);
          const dist = Math.hypot(tail.gx - cur.gx, tail.gy - cur.gy);
          expect(dist).toBeCloseTo(length * 0.48, 5);
          prev = cur;
        }
      }
    }
  });

  it('maintains length-aware zero-overlap spacing and smooth wrapping for 6 full-length buses', () => {
    const level = getLevel(1);
    const engine = new GameEngine(level, new HapticsEngine(false));
    const layout = computeStageLayout(390, 724, 7, 5, true);
    engine.setStageMetrics(
      layout.cellSize / Math.max(160, layout.sandInner.w),
      computeStageExitPads(layout, 7, 5)
    );
    engine.useExtraSlot();
    expect(engine.maxRoadSlots).toBe(6);

    // Pick a sand color present in the upper sky (not reachable at the bottom yet)
    // so all 6 buses loop continuously without auto-completing
    const reachable = engine.sand.getReachableColors();
    const presentCounts = engine.sand.countByColor();
    const nonReachableColor =
      Number(Object.keys(presentCounts).find((c) => !reachable.has(Number(c)))) || 1;
    expect(presentCounts[nonReachableColor]).toBeGreaterThan(0);
    expect(reachable.has(nonReachableColor)).toBe(false);

    // Inject 6 non-matching 3-cell buses so all 6 loop continuously without completing
    engine.roadVehicles = [];
    for (let i = 0; i < 6; i++) {
      const bus: Bus = {
        id: `big-bus-${i}`,
        x: 0,
        y: 0,
        length: 3,
        dir: 'E',
        color: nonReachableColor,
        capacity: 500,
        kind: 'bus',
      };
      const gap = engine.getMinPairGap(bus, bus);
      engine.roadVehicles.push({
        id: bus.id,
        bus,
        roadX: -0.25 - i * gap,
        speed: 0.42,
        filled: 0,
        displayFilled: 0,
        completed: false,
        laneProgress: 0,
        vacuumTimer: 0,
        pourStrength: 0,
        pourOffsetX: 0,
        completePopTimer: 0,
        turboPuffTimer: 0,
      });
    }

    let wrapCount = 0;
    let prevFirstX = engine.roadVehicles[0]!.roadX;

    for (let f = 0; f < 600; f++) {
      engine.update(0.03, f * 30);
      const active = engine.roadVehicles.filter((v) => !v.completed);
      expect(active).toHaveLength(6);

      const firstX = active[0]!.roadX;
      if (firstX < prevFirstX - 0.5) wrapCount++;
      prevFirstX = firstX;

      for (let i = 0; i < active.length; i++) {
        for (let j = i + 1; j < active.length; j++) {
          const minReq = engine.getMinPairGap(active[i]!.bus, active[j]!.bus);
          const dist = Math.abs(active[i]!.roadX - active[j]!.roadX);
          expect(dist).toBeGreaterThanOrEqual(minReq - 1e-4);
        }
      }
    }

    // Convoy wraps smoothly across multiple full laps without stalling
    expect(wrapCount).toBeGreaterThanOrEqual(2);
  });


  it('bounds iosLotHaptic overlay inside stage-wrap on short landscape viewports', () => {
    const shortLayout = computeStageLayout(440, 180, 8, 6, true);
    const shortBounds = computeIosLotOverlayBounds(180, shortLayout);
    if (shortBounds) {
      expect(shortBounds.top + shortBounds.height).toBeLessThanOrEqual(180);
      expect(shortBounds.height).toBeGreaterThanOrEqual(16);
    } else {
      expect(shortBounds).toBeNull();
    }

    const tallLayout = computeStageLayout(390, 680, 8, 6, true);
    const tallBounds = computeIosLotOverlayBounds(680, tallLayout);
    expect(tallBounds).not.toBeNull();
    expect(tallBounds!.top + tallBounds!.height).toBeLessThanOrEqual(680);
    expect(tallBounds!.height).toBeGreaterThan(200);
  });

  it('keeps parked vehicle arrows, colorblind marks, and bus AC pods non-overlapping for cellSize 12..34', () => {
    const cellSizes = [12, 13, 14, 15, 16, 18, 20, 24, 30, 34];
    for (const cellSize of cellSizes) {
      const gutter = getVehicleCellGutter(cellSize);
      const w = Math.max(10, cellSize - gutter);
      for (const kind of ['car', 'pickup', 'bus'] as const) {
        const length = kind === 'bus' ? 3 : 2;
        const h = Math.max(18, cellSize * length - gutter);
        const inset = kind === 'car' ? Math.max(1.2, Math.round(w * 0.08)) : kind === 'pickup' ? 0.5 : 0;
        const vw = Math.max(10, w - inset * 2);
        const vh = Math.max(18, h - inset * 2);
        const bodyBot = vh * 0.5;
        for (const colorblindMarks of [false, true]) {
          const b = computeParkedVehicleOverlayBounds({ kind, vw, vh, colorblindMarks });
          expect(
            b.arrowTop,
            `${kind} cellSize=${cellSize} cb=${colorblindMarks} arrowTop vs wsBot`
          ).toBeGreaterThanOrEqual(b.wsBot + 0.6);

          if (colorblindMarks) {
            expect(
              b.arrowBot,
              `${kind} cellSize=${cellSize} arrowBot vs markTop`
            ).toBeLessThanOrEqual(b.markTop - 0.3);
            expect(
              b.markBot,
              `${kind} cellSize=${cellSize} markBot vs bodyBot`
            ).toBeLessThanOrEqual(bodyBot - 0.5);
          }

          if (kind === 'pickup') {
            const bedTop = -vh * 0.5 + vh * 0.46;
            expect(
              b.arrowTop,
              `pickup cellSize=${cellSize} cb=${colorblindMarks} arrowTop vs bedTop`
            ).toBeGreaterThanOrEqual(bedTop);
          }

          if (kind === 'car' && colorblindMarks) {
            expect(
              b.showRearGlass,
              `car cellSize=${cellSize} colorblind hides rear glass`
            ).toBe(false);
          }

          if (kind === 'bus') {
            for (const pod of b.acPods) {
              expect(
                pod.top,
                `bus cellSize=${cellSize} cb=${colorblindMarks} pod.top vs roofTop`
              ).toBeGreaterThanOrEqual(b.roofTop + 0.8);
              expect(
                pod.bottom,
                `bus cellSize=${cellSize} cb=${colorblindMarks} pod.bottom vs roofBot`
              ).toBeLessThanOrEqual(b.roofBot - 0.8);
              const overlapsArrow = pod.bottom > b.arrowTop && pod.top < b.arrowBot;
              expect(overlapsArrow, `bus cellSize=${cellSize} cb=${colorblindMarks} pod overlaps arrow`).toBe(false);
              if (colorblindMarks) {
                const overlapsMark = pod.bottom > b.markTop && pod.top < b.markBot;
                expect(overlapsMark, `bus cellSize=${cellSize} pod overlaps mark`).toBe(false);
              }
            }
          }
        }
      }
    }
  });


  it('supports manual 2.5× hold speed-up with 60/120/144Hz parity and sim-time elapsedSeconds', () => {
    const lv1 = getLevel(1);
    const baseEng = new GameEngine(lv1, new HapticsEngine(false));
    const fast60 = new GameEngine(lv1, new HapticsEngine(false));
    const fast120 = new GameEngine(lv1, new HapticsEngine(false));
    const fast144 = new GameEngine(lv1, new HapticsEngine(false));

    const reachable = baseEng.sand.getReachableColors();
    const targetBus = baseEng.parkedBuses.find(
      (b) =>
        reachable.has(b.color) &&
        checkBusPath(b, baseEng.parkedBuses, lv1.config.cols, lv1.config.rows).unblocked
    );
    expect(targetBus).toBeDefined();
    for (const e of [baseEng, fast60, fast120, fast144]) {
      expect(e.tapBus(targetBus!.id).ok).toBe(true);
    }

    expect(MANUAL_SPEED_MULT).toBe(2.5);
    fast60.setManualSpeedUp(true);
    fast120.setManualSpeedUp(true);
    fast144.setManualSpeedUp(true);
    expect(fast60.getSpeedMultiplier()).toBe(2.5);

    for (let f = 0; f < 60; f++) {
      baseEng.update(1 / 60, (f * 1000) / 60);
      fast60.update(1 / 60, (f * 1000) / 60);
    }
    for (let f = 0; f < 120; f++) {
      fast120.update(1 / 120, (f * 1000) / 120);
    }
    for (let f = 0; f < 144; f++) {
      fast144.update(1 / 144, (f * 1000) / 144);
    }

    // Exact fixed-120Hz parity while holding speed-up
    expect(fast60.elapsedSeconds).toBeCloseTo(2.5, 4);
    expect(fast60.elapsedSeconds).toBeCloseTo(fast120.elapsedSeconds, 6);
    expect(fast60.elapsedSeconds).toBeCloseTo(fast144.elapsedSeconds, 6);
    expect(fast60.sand.getTotalGrainsFast()).toBe(fast120.sand.getTotalGrainsFast());
    expect(fast60.sand.getTotalGrainsFast()).toBe(fast144.sand.getTotalGrainsFast());
    expect(fast60.roadVehicles[0]?.roadX).toBeCloseTo(fast120.roadVehicles[0]?.roadX ?? -99, 6);
    expect(fast60.roadVehicles[0]?.roadX).toBeCloseTo(fast144.roadVehicles[0]?.roadX ?? -99, 6);
    // Sim-time advances ~2.5× faster than normal speed over the same 1s wall-clock window
    expect(fast60.elapsedSeconds).toBeCloseTo(baseEng.elapsedSeconds * 2.5, 2);
  });

  it('auto-accelerates to 2.5× on last road buses, stacks to 3.5× with hold, and resets cleanly', () => {
    const lv = {
      id: 999002,
      name: 'Auto Speed',
      isCustom: true,
      width: SAND_WIDTH,
      height: SAND_HEIGHT,
      sandCells: new Uint8Array(SAND_WIDTH * SAND_HEIGHT),
      buses: [
        { id: 'b1', x: 0, y: 0, length: 2 as const, dir: 'N' as const, color: 1, capacity: 120, kind: 'car' as const },
        { id: 'b2', x: 2, y: 0, length: 2 as const, dir: 'N' as const, color: 2, capacity: 120, kind: 'car' as const },
      ],
      config: { cols: 4, rows: 3, colorCount: 2, maxDockSlots: 4 },
    };
    for (let y = SAND_HEIGHT - 10; y < SAND_HEIGHT; y++) {
      for (let x = 20; x < 32; x++) lv.sandCells[y * SAND_WIDTH + x] = 1;
      for (let x = 200; x < 212; x++) lv.sandCells[y * SAND_WIDTH + x] = 2;
    }

    const eng = new GameEngine(lv, new HapticsEngine(false));
    expect(eng.isAutoSpeedUpActive()).toBe(false);
    expect(eng.getSpeedMultiplier()).toBe(1);

    expect(eng.tapBus('b1').ok).toBe(true);
    expect(eng.isAutoSpeedUpActive()).toBe(false);
    expect(eng.getSpeedMultiplier()).toBe(1);

    // Dispatch last parked bus -> auto finish activates immediately
    expect(eng.tapBus('b2').ok).toBe(true);
    expect(eng.parkedBuses).toHaveLength(0);
    expect(eng.isAutoSpeedUpActive()).toBe(true);
    expect(AUTO_FINISH_SPEED_MULT).toBe(2.5);
    expect(eng.getSpeedMultiplier()).toBe(2.5);

    // Holding speed-up stacks to 3.5×
    eng.setManualSpeedUp(true);
    expect(STACKED_SPEED_MULT).toBe(3.5);
    expect(eng.getSpeedMultiplier()).toBe(3.5);

    // Export / restore clears manualSpeedUp
    const saved = { ...eng.exportRunState()!, levelId: 1 };
    const lv1 = getLevel(1);
    const restoreEng = new GameEngine(lv1, new HapticsEngine(false));
    restoreEng.setManualSpeedUp(true);
    expect(restoreEng.manualSpeedUp).toBe(true);
    restoreEng.loadLevel(lv1);
    expect(restoreEng.manualSpeedUp).toBe(false);
    const eng1 = new GameEngine(lv1, new HapticsEngine(false));
    const b1 = eng1.parkedBuses.find((b) =>
      checkBusPath(b, eng1.parkedBuses, lv1.config.cols, lv1.config.rows).unblocked
    );
    expect(b1).toBeDefined();
    eng1.tapBus(b1!.id);
    const snap1 = eng1.exportRunState()!;
    eng1.setManualSpeedUp(true);
    expect(eng1.restoreRunState(snap1)).toBe(true);
    expect(eng1.manualSpeedUp).toBe(false);
    expect(saved.levelId).toBe(1);

    // Playing through to win resets manualSpeedUp and returns multiplier to 1
    for (let f = 0; f < 400; f++) {
      eng.update(1 / 60, (f * 1000) / 60);
      if (eng.status === 'won') break;
    }
    expect(eng.status).toBe('won');
    expect(eng.manualSpeedUp).toBe(false);
    expect(eng.isAutoSpeedUpActive()).toBe(false);
    expect(eng.getSpeedMultiplier()).toBe(1);
  });

  it('positions speedBtnRect cleanly in the road apron without overlaps across phone viewports', () => {
    const viewports = [
      { w: 320, h: 568 },
      { w: 390, h: 844 },
      { w: 430, h: 932 },
    ];
    for (const vp of viewports) {
      for (const canAddSlot of [false, true]) {
        const layout = computeStageLayout(vp.w, vp.h, 8, 6, canAddSlot);
        const s = layout.speedBtnRect;
        const p = layout.roadPillRect;
        expect(s.w, `${vp.w}x${vp.h} slot=${canAddSlot} width`).toBeGreaterThanOrEqual(48);
        expect(s.h, `${vp.w}x${vp.h} slot=${canAddSlot} height`).toBeGreaterThanOrEqual(24);
        expect(s.x, `${vp.w}x${vp.h} slot=${canAddSlot} clear of roadPill`).toBeGreaterThanOrEqual(
          p.x + p.w + 8
        );
        expect(s.x + s.w, `${vp.w}x${vp.h} slot=${canAddSlot} inside sandFrame`).toBeLessThanOrEqual(
          layout.sandFrame.x + layout.sandFrame.w
        );
        expect(s.y, `${vp.w}x${vp.h} slot=${canAddSlot} below roadZone`).toBeGreaterThanOrEqual(
          layout.roadZone.y + layout.roadZone.h
        );
        expect(s.y + s.h, `${vp.w}x${vp.h} slot=${canAddSlot} above lotFrame`).toBeLessThanOrEqual(
          layout.lotFrame.y
        );
      }
    }
  });

  it('keeps road spacing and hopper X aligned when sandInner.w < 320', () => {
    const layout = computeStageLayout(360, 440, 12, 9, true);
    expect(layout.sandInner.w).toBeLessThan(320);

    const lv = getLevel(1);
    const eng = new GameEngine(lv, new HapticsEngine(false));
    const exitPads = computeStageExitPads(layout, lv.config.cols, lv.config.rows);
    eng.setStageMetrics(
      computeRoadCellNorm(layout),
      exitPads,
      layout.gutter / Math.max(1, layout.cellSize)
    );

    const bus3: Bus = {
      id: 'b3',
      x: 0,
      y: 0,
      length: 3,
      dir: 'N',
      color: 1,
      capacity: 100,
      kind: 'bus',
    };
    expect(eng.getMinPairGap(bus3, bus3) * layout.sandInner.w).toBeGreaterThanOrEqual(
      3 * layout.cellSize - layout.gutter
    );
    const rv = {
      id: 'rv1',
      bus: bus3,
      roadX: 0.5,
      laneProgress: 0,
      speed: 0,
      filled: 0,
      displayFilled: 0,
      completed: false,
      pourStrength: 0,
      pourOffsetX: 0,
      vacuumTimer: 0,
      completePopTimer: 0,
      turboPuffTimer: 0,
    };
    const simHopperX = layout.sandInner.x + eng.getVehicleHopperCenterRoadX(rv) * layout.sandInner.w;
    expect(Math.abs(simHopperX - getRoadVehicleHopperCenterX(layout, rv))).toBeLessThanOrEqual(
      layout.gutter
    );
  });

  it('repopulates sandCanvas2x when resize flips useUpscale2x false -> true while sand is idle', () => {
    const calls: string[] = [];
    const mkCtx = (tag: string) => {
      const target: Record<string, unknown> = {
        createImageData: (w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
          width: w,
          height: h,
        }),
        putImageData: () => calls.push(`${tag}:putImageData`),
        drawImage: (src: unknown) => {
          const srcTag = (src as { __tag?: string } | null)?.__tag ?? 'unknown';
          calls.push(`${tag}:drawImage(${srcTag})`);
        },
        createLinearGradient: () => ({ addColorStop: () => {} }),
        createRadialGradient: () => ({ addColorStop: () => {} }),
        createPattern: () => ({}),
        measureText: () => ({ width: 0 }),
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
      };
      return new Proxy(target, {
        get(obj, prop) {
          if (prop in obj) return obj[prop as string];
          return () => {};
        },
      }) as unknown as CanvasRenderingContext2D;
    };

    const canvasTags = ['sandCanvas', 'sandCanvas2x'];
    let idx = 0;
    const origDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => {
        const tag = canvasTags[idx++] ?? `extra${idx}`;
        const ctx = mkCtx(tag);
        return { __tag: tag, width: 0, height: 0, getContext: () => ctx };
      },
    };
    try {
      const renderer = new GameRenderer();
      const eng = new GameEngine(getLevel(1), new HapticsEngine(false));
      const mainCtx = mkCtx('main');

      renderer.render(mainCtx, 320, 568, 1, eng, 0);
      expect(calls).not.toContain('sandCanvas2x:drawImage(sandCanvas)');
      expect(calls).toContain('main:drawImage(sandCanvas)');

      calls.length = 0;
      renderer.render(mainCtx, 390, 724, 1, eng, 16);
      const upscaleIdx = calls.indexOf('sandCanvas2x:drawImage(sandCanvas)');
      const blitIdx = calls.indexOf('main:drawImage(sandCanvas2x)');
      expect(upscaleIdx).toBeGreaterThanOrEqual(0);
      expect(blitIdx).toBeGreaterThan(upscaleIdx);
    } finally {
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });

  it('prioritizes exact-cell hits over earlier neighbor 4px halos in hitTestParkedBus', () => {
    const mkCtx = () =>
      new Proxy(
        {
          createImageData: (w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
            width: w,
            height: h,
          }),
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
          createPattern: () => ({}),
          measureText: () => ({ width: 0 }),
          imageSmoothingEnabled: true,
          imageSmoothingQuality: 'high',
        },
        { get: (o, k) => (k in o ? o[k as keyof typeof o] : () => {}) }
      ) as unknown as CanvasRenderingContext2D;

    const origDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => mkCtx() }),
    };
    try {
      const lv = getLevel(81);
      const customLv = {
        ...lv,
        config: { cols: 6, rows: 4, colorCount: 2, maxDockSlots: 5 },
        buses: [
          { id: 'left_car', x: 0, y: 0, length: 2 as const, dir: 'E' as const, color: 1, capacity: 100, kind: 'car' as const },
          { id: 'right_car', x: 2, y: 0, length: 2 as const, dir: 'E' as const, color: 2, capacity: 100, kind: 'car' as const },
        ],
      };
      const eng = new GameEngine(customLv, new HapticsEngine(false));
      const renderer = new GameRenderer();
      renderer.render(mkCtx(), 390, 724, 1, eng, 0);
      const layout = renderer.getLayout()!;

      // Tap 1px inside right_car's left edge (well within left_car's 4px halo!)
      const tapX = layout.lotGridOrigin.x + 2 * layout.cellSize + 1;
      const tapY = layout.lotGridOrigin.y + 0.5 * layout.cellSize;
      expect(renderer.hitTestParkedBus(eng, tapX, tapY)?.id).toBe('right_car');

      // Tap 2px outside left_car's outer left edge (padding fallback still catches it)
      const edgeTapX = layout.lotGridOrigin.x - 2;
      expect(renderer.hitTestParkedBus(eng, edgeTapX, tapY)?.id).toBe('left_car');
    } finally {
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });

  it('selects the nearest vehicle bounding-box point in hitTestParkedBus Pass 2 for an outer-gutter tap 1px from a 3-cell bus', () => {
    const mkCtx = () =>
      new Proxy(
        {
          createImageData: (w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
            width: w,
            height: h,
          }),
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
          createPattern: () => ({}),
          measureText: () => ({ width: 0 }),
          imageSmoothingEnabled: true,
          imageSmoothingQuality: 'high',
        },
        { get: (o, k) => (k in o ? o[k as keyof typeof o] : () => {}) }
      ) as unknown as CanvasRenderingContext2D;

    const origDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => mkCtx() }),
    };
    try {
      const lv = getLevel(81);
      const customLv = {
        ...lv,
        config: { cols: 6, rows: 5, colorCount: 2, maxDockSlots: 5 },
        buses: [
          { id: 'bus_3cell', x: 0, y: 0, length: 3 as const, dir: 'E' as const, color: 1, capacity: 150, kind: 'bus' as const },
          { id: 'car_2cell', x: 3, y: 0, length: 2 as const, dir: 'E' as const, color: 2, capacity: 100, kind: 'car' as const },
          { id: 'v_bus_3cell', x: 0, y: 1, length: 3 as const, dir: 'N' as const, color: 1, capacity: 150, kind: 'bus' as const },
          { id: 'v_car_2cell', x: 0, y: 4, length: 2 as const, dir: 'E' as const, color: 2, capacity: 100, kind: 'car' as const },
        ],
      };
      const eng = new GameEngine(customLv, new HapticsEngine(false));
      const renderer = new GameRenderer();
      renderer.render(mkCtx(), 390, 724, 1, eng, 0);
      const layout = renderer.getLayout()!;

      // Horizontal outer-gutter tap: 1px above bus_3cell near its right edge (within car_2cell's 4px pad too,
      // and closer to car_2cell's center, yet strictly closer to bus_3cell's rect: dSq=1 vs dSq=2).
      const horizTapX = layout.lotGridOrigin.x + 3 * layout.cellSize - 1;
      const horizTapY = layout.lotGridOrigin.y - 1;
      expect(renderer.hitTestParkedBus(eng, horizTapX, horizTapY)?.id).toBe('bus_3cell');

      // Vertical outer-gutter tap: 1px left of v_bus_3cell near its bottom edge (dSq=1 vs dSq=2 to v_car_2cell).
      const vertTapX = layout.lotGridOrigin.x - 1;
      const vertTapY = layout.lotGridOrigin.y + 4 * layout.cellSize - 1;
      expect(renderer.hitTestParkedBus(eng, vertTapX, vertTapY)?.id).toBe('v_bus_3cell');
    } finally {
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });

});
