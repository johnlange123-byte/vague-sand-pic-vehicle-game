import { describe, expect, it, vi } from 'vitest';
import { copyText, createRafScheduler } from '../../ui/domHelpers';
import { decodeSaveCode, encodeSaveCode, getActiveDailyStreakCount, parseSaveData } from '../../ui/storage';
import { computeNextDailyStreak } from '../../ui/winController';
import { GameEngine } from '../engine';
import {
  computeLevelParTimeSec,
  computeLevelParWraps,
  parseSavedRunState,
  validateSavedRunState,
} from '../engineRunState';
import { isValidCalendarDateKey } from '../levels';
import { estimateLevelPar } from '../solver';
import { computeParkedVehicleOverlayBounds } from '../stageLayout';
import type { LevelDef } from '../types';

describe('Inner-quality cleanup behavioral regressions', () => {
  it('rejects bogus calendar dates in dailyStreak.lastDate and SavedRunState.dailyDate so Daily streak cannot freeze', () => {
    for (const badDate of ['9999-99-99', '2026-02-31', '2026-02-29', '2025-12-31']) {
      expect(isValidCalendarDateKey(badDate), `isValidCalendarDateKey(${badDate})`).toBe(false);
      const parsed = parseSaveData(
        JSON.stringify({
          highestUnlocked: 1,
          completedLevels: [],
          perfectLevels: [],
          dailyStreak: { count: 5, lastDate: badDate },
        })
      );
      expect(parsed.dailyStreak, `dailyStreak should reject ${badDate}`).toBeUndefined();

      // A sanitized save must allow today's Daily clear to advance the streak cleanly
      const next = computeNextDailyStreak(parsed.dailyStreak, '2026-12-26', '2026-12-26');
      expect(next).toEqual({ count: 1, lastDate: '2026-12-26' });

      const run = validateSavedRunState({
        levelId: 1_000_359,
        width: 40,
        height: 40,
        sandRle: '1:1600',
        parkedBuses: [],
        exitingVehicles: [],
        roadVehicles: [],
        boosters: { lift: 2, extraSlot: 2, shuffle: 2 },
        maxRoadSlots: 4,
        extraSlotsUsed: 0,
        moves: 1,
        elapsedSeconds: 5,
        initialGrains: 1600,
        dailyDate: badDate,
      });
      expect(run).not.toBeNull();
      expect(run!.dailyDate, `SavedRunState.dailyDate should reject ${badDate}`).toBeUndefined();
    }

    // Valid calendar dates (including leap day 2028-02-29) are preserved
    for (const goodDate of ['2026-12-26', '2028-02-29']) {
      expect(isValidCalendarDateKey(goodDate), `isValidCalendarDateKey(${goodDate})`).toBe(true);
      const parsed = parseSaveData(
        JSON.stringify({
          highestUnlocked: 1,
          completedLevels: [],
          perfectLevels: [],
          dailyStreak: { count: 3, lastDate: goodDate },
        })
      );
      expect(parsed.dailyStreak).toEqual({ count: 3, lastDate: goodDate });

      const run = validateSavedRunState({
        levelId: 1_000_359,
        width: 40,
        height: 40,
        sandRle: '1:1600',
        parkedBuses: [],
        exitingVehicles: [],
        roadVehicles: [],
        boosters: { lift: 2, extraSlot: 2, shuffle: 2 },
        maxRoadSlots: 4,
        extraSlotsUsed: 0,
        moves: 1,
        elapsedSeconds: 5,
        initialGrains: 1600,
        dailyDate: goodDate,
      });
      expect(run?.dailyDate).toBe(goodDate);
    }
  });

  it('copyText gates navigator.clipboard on window.isSecureContext, uses preventScroll fallback, and always cleans up', async () => {
    const prevWinDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');

    let appendedNode: Record<string, unknown> | null = null;
    let removedCount = 0;
    let selected = false;
    const focusCalls: unknown[][] = [];
    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard denied'));
    const execCommand = vi.fn().mockReturnValue(true);

    const mockBody = {
      appendChild: (node: Record<string, unknown>) => {
        appendedNode = node;
        node.parentNode = mockBody;
        return node;
      },
      removeChild: (node: Record<string, unknown>) => {
        if (appendedNode === node) appendedNode = null;
        node.parentNode = null;
        removedCount++;
        return node;
      },
    };

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { isSecureContext: false },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText,
        },
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        body: mockBody,
        execCommand,
        createElement: (tag: string) => ({
          tagName: tag.toUpperCase(),
          value: '',
          style: {} as Record<string, string>,
          attrs: {} as Record<string, string>,
          parentNode: null as unknown,
          setAttribute(k: string, v: string) {
            this.attrs[k] = v;
          },
          focus(...args: unknown[]) {
            focusCalls.push(args);
          },
          select() {
            selected = true;
          },
          setSelectionRange() {},
          remove() {
            if (this.parentNode === mockBody) mockBody.removeChild(this);
          },
        }),
      },
    });

    try {
      // Insecure context skips navigator.clipboard.writeText and uses preventScroll textarea fallback
      const ok = await copyText('SAND1-TEST-PAYLOAD');
      expect(ok).toBe(true);
      expect(writeText).not.toHaveBeenCalled();
      expect(execCommand).toHaveBeenCalledWith('copy');
      expect(focusCalls[0]).toEqual([{ preventScroll: true }]);
      expect(selected).toBe(true);
      expect(appendedNode).toBeNull();
      expect(removedCount).toBe(1);

      // Secure context attempts navigator.clipboard.writeText first, then falls back cleanly on rejection
      (globalThis as { window: { isSecureContext: boolean } }).window.isSecureContext = true;
      execCommand.mockImplementationOnce(() => {
        throw new Error('execCommand blocked');
      });
      const failed = await copyText('SAND1-FAIL-PAYLOAD');
      expect(writeText).toHaveBeenCalledWith('SAND1-FAIL-PAYLOAD');
      expect(failed).toBe(false);
      expect(appendedNode).toBeNull();
      expect(removedCount).toBe(2);
    } finally {
      if (prevWinDesc) Object.defineProperty(globalThis, 'window', prevWinDesc);
      else delete (globalThis as { window?: unknown }).window;
      if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
      else delete (globalThis as { navigator?: unknown }).navigator;
      if (prevDocDesc) Object.defineProperty(globalThis, 'document', prevDocDesc);
      else delete (globalThis as { document?: unknown }).document;
    }
  });

  it('pauses idle rAF behind opaque menus/modals and immediately resumes on dirty/close triggers', () => {
    let menuOpen = true;
    let modalOpen = false;
    let canvasDirty = true;
    let renderCalls = 0;
    let updateCalls = 0;
    const queue: FrameRequestCallback[] = [];
    let nextId = 1;

    const scheduler = createRafScheduler(
      () => {
        if (!menuOpen && !modalOpen) {
          updateCalls++;
          renderCalls++;
          canvasDirty = false;
        } else if (canvasDirty) {
          renderCalls++;
          canvasDirty = false;
        }
        return (!menuOpen && !modalOpen) || canvasDirty;
      },
      (cb) => {
        queue.push(cb);
        return nextId++;
      }
    );

    const scheduleIfNeeded = () => {
      if ((menuOpen || modalOpen) && !canvasDirty) return;
      scheduler.schedule();
    };

    // Startup behind Home Menu: renders 1 dirty frame, then stops scheduling rAF
    scheduleIfNeeded();
    scheduleIfNeeded(); // coalesced into a single pending rAF
    expect(queue).toHaveLength(1);
    expect(scheduler.isScheduled()).toBe(true);
    queue.shift()!(16);
    expect(renderCalls).toBe(1);
    expect(updateCalls).toBe(0);
    expect(scheduler.isScheduled()).toBe(false);
    expect(queue).toHaveLength(0);

    // Resize / colorblind toggle behind menu triggers exactly 1 redraw frame then pauses again
    canvasDirty = true;
    scheduleIfNeeded();
    expect(queue).toHaveLength(1);
    queue.shift()!(32);
    expect(renderCalls).toBe(2);
    expect(scheduler.isScheduled()).toBe(false);

    // Closing menu resumes continuous rAF animation
    menuOpen = false;
    scheduleIfNeeded();
    expect(queue).toHaveLength(1);
    queue.shift()!(48);
    expect(updateCalls).toBe(1);
    expect(scheduler.isScheduled()).toBe(true);
    expect(queue).toHaveLength(1);

    // Opening a modal pauses rAF after the next tick completes with !canvasDirty
    modalOpen = true;
    queue.shift()!(64);
    expect(updateCalls).toBe(1);
    expect(scheduler.isScheduled()).toBe(false);
    expect(queue).toHaveLength(0);

    // Closing modal resumes continuous rAF immediately
    modalOpen = false;
    scheduleIfNeeded();
    expect(queue).toHaveLength(1);
    queue.shift()!(80);
    expect(updateCalls).toBe(2);
    expect(scheduler.isScheduled()).toBe(true);
  });

  it('rejects out-of-bounds buses in a single validateSavedRunState/parseSavedRunState pass', () => {
    const level: LevelDef = {
      id: 1,
      name: 'Bounds Check',
      width: 40,
      height: 40,
      sandCells: new Uint8Array(1600).fill(1),
      buses: [],
      config: { cols: 6, rows: 5, colorCount: 1, maxDockSlots: 5 },
    };
    const outOfBoundsRun = {
      levelId: 1,
      width: 40,
      height: 40,
      sandRle: '1:1600',
      parkedBuses: [
        { id: 'b1', x: 6, y: 0, length: 2 as const, dir: 'N' as const, color: 1, capacity: 100, kind: 'car' as const },
      ],
      exitingVehicles: [],
      roadVehicles: [],
      boosters: { lift: 2, extraSlot: 2, shuffle: 2 },
      maxRoadSlots: 5,
      extraSlotsUsed: 0,
      moves: 1,
      elapsedSeconds: 2,
      initialGrains: 1600,
    };
    expect(validateSavedRunState(outOfBoundsRun, { cols: 6, rows: 5 })).toBeNull();
    expect(parseSavedRunState(outOfBoundsRun, level, 40, 40, 5)).toBeNull();
  });

  it('delegates fallback par calculations in engineRunState directly to estimateLevelPar', () => {
    const levelWithoutPar: LevelDef = {
      id: 999901,
      name: 'Fallback Par Check',
      width: 320,
      height: 248,
      sandCells: new Uint8Array(320 * 248).fill(1),
      buses: Array.from({ length: 24 }, (_, i) => ({
        id: `b_${i}`,
        x: i % 8,
        y: Math.floor(i / 8),
        length: 2 as const,
        dir: 'N' as const,
        color: 1,
        capacity: 100,
        kind: 'car' as const,
        hidden: i < 4,
      })),
      config: { cols: 8, rows: 6, colorCount: 1, maxDockSlots: 4 },
    };

    const expected = estimateLevelPar(320 * 248, 24, 4, 6, 4);
    expect(computeLevelParWraps(levelWithoutPar)).toBe(expected.parWraps);
    expect(computeLevelParTimeSec(levelWithoutPar, 320 * 248)).toBe(expected.parTimeSec);
  });

  it('unifies car roofTop and roofBot in computeParkedVehicleOverlayBounds with vehicleArt geometry', () => {
    const vw = 22;
    const vh = 46;
    const y = -vh * 0.5;
    const normal = computeParkedVehicleOverlayBounds({
      kind: 'car',
      vw,
      vh,
      colorblindMarks: false,
    });
    expect(normal.showRearGlass).toBe(true);
    expect(normal.roofTop).toBeCloseTo(normal.wsBot + 2, 6);
    const rearGlassH = Math.max(3, vh * 0.10);
    const rearGlassTop = y + vh - Math.max(4.5, vh * 0.15) - rearGlassH;
    expect(normal.roofBot).toBeCloseTo(rearGlassTop - 1.5, 6);

    const cb = computeParkedVehicleOverlayBounds({
      kind: 'car',
      vw,
      vh,
      colorblindMarks: true,
    });
    expect(cb.showRearGlass).toBe(false);
    expect(cb.roofTop).toBeCloseTo(cb.wsBot + 2, 6);
    expect(cb.roofBot).toBeCloseTo(Math.max(cb.roofTop + 4, y + vh - 3.8), 6);
  });

  it('recovers Daily streak to 1d instead of freezing at 0d when dailyStreak.lastDate is in the future', () => {
    const today = '2026-12-27';
    const yesterday = '2026-12-26';

    // Simulate clock skew or SAND1- backup imported from a device with a valid future date
    const skewedSave = parseSaveData(
      JSON.stringify({
        highestUnlocked: 3,
        completedLevels: [1, 2],
        perfectLevels: [1],
        dailyStreak: { count: 5, lastDate: '2028-02-29' },
      })
    );
    const roundTripped = decodeSaveCode(encodeSaveCode(skewedSave));
    expect(roundTripped?.dailyStreak).toEqual({ count: 5, lastDate: '2028-02-29' });
    expect(getActiveDailyStreakCount(roundTripped?.dailyStreak, today, yesterday)).toBe(0);

    // Completing today's Daily must reset the streak cleanly to 1d instead of remaining frozen at 0d
    const recovered = computeNextDailyStreak(roundTripped?.dailyStreak, today, today);
    expect(recovered).toEqual({ count: 1, lastDate: today });
    expect(getActiveDailyStreakCount(recovered, today, yesterday)).toBe(1);

    // Replaying today's Daily does not double-increment, and replaying a past Daily does not regress
    expect(computeNextDailyStreak(recovered, today, today)).toEqual({ count: 1, lastDate: today });
    expect(computeNextDailyStreak(recovered, '2026-12-20', today)).toEqual({ count: 1, lastDate: today });

    // A corrupt zero-count entry for today also recovers cleanly to 1d and is stripped by parseSaveData
    expect(computeNextDailyStreak({ count: 0, lastDate: today }, today, today)).toEqual({
      count: 1,
      lastDate: today,
    });
    const zeroParsed = parseSaveData(
      JSON.stringify({
        highestUnlocked: 1,
        completedLevels: [],
        perfectLevels: [],
        dailyStreak: { count: 0, lastDate: today },
      })
    );
    expect(zeroParsed.dailyStreak).toBeUndefined();
  });

  it('keeps rAF ticking via stepWinFx while win flash and confetti animate behind modalWin', () => {
    const engine = new GameEngine({
      id: 99,
      name: 'Win FX',
      width: 40,
      height: 40,
      palette: [1],
      sandCells: new Uint8Array(40 * 40),
      buses: [],
      config: { cols: 2, rows: 2, dockSlots: 4, vehicles: [] },
      boardKey: 'test-win-fx',
      chapter: 1,
      stageInChapter: 1,
    } as unknown as LevelDef);

    // Seed win state as evaluateWinAndGridlock does when the last grain clears
    engine.status = 'won';
    engine.winFlashTimer = 0.55;
    engine.celebrationParticles.push({
      nx: 0.5,
      ny: 0.36,
      vx: 0.1,
      vy: -0.2,
      color: '#ff6b4a',
      size: 6,
      age: 0,
      maxAge: 1.0,
      rot: 0,
      vrot: 2,
      shape: 'confetti',
    } as never);

    expect(engine.hasActiveWinFx()).toBe(true);

    const queue: Array<(ts: number) => void> = [];
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: (ts: number) => void) => {
      queue.push(cb);
      return queue.length;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = vi.fn() as unknown as typeof cancelAnimationFrame;

    try {
      const modalWinHidden = false;
      const shouldKeepTicking = () => !modalWinHidden && engine.hasActiveWinFx();
      let now = 0;
      const scheduler = createRafScheduler((ts) => {
        if (shouldKeepTicking()) {
          engine.stepWinFx(0.05);
        }
        void ts;
        return shouldKeepTicking();
      });

      scheduler.schedule();
      expect(scheduler.isScheduled()).toBe(true);

      let frames = 0;
      while (queue.length > 0 && frames < 40) {
        frames++;
        now += 50;
        const cb = queue.shift()!;
        cb(now);
      }

      expect(frames).toBeGreaterThan(1);
      expect(engine.winFlashTimer).toBe(0);
      expect(engine.celebrationParticles.length).toBe(0);
      expect(engine.hasActiveWinFx()).toBe(false);
      expect(scheduler.isScheduled()).toBe(false);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
    }
  });
});
