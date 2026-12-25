import { describe, expect, it } from 'vitest';
import { GameEngine } from '../engine';
import { HapticsEngine } from '../haptics';
import { getDailyLevel, getLevel, listCampaignMeta, CAMPAIGN_LEVEL_COUNT } from '../levels';
import { checkBusPath } from '../parkingLot';
import { fitChunksToFallbackSlots } from '../solver';
import { computeStageLayout } from '../stageLayout';
import { getActiveDailyStreakCount, parseSaveData, mergeSaveData } from '../../ui/storage';

describe('2026-12-24 Batch D Core Keeper regressions', () => {
  it('SG-4: getActiveDailyStreakCount decays expired streaks to 0', () => {
    expect(getActiveDailyStreakCount({ count: 7, lastDate: '2026-12-24' }, '2026-12-24', '2026-12-23')).toBe(7);
    expect(getActiveDailyStreakCount({ count: 7, lastDate: '2026-12-23' }, '2026-12-24', '2026-12-23')).toBe(7);
    expect(getActiveDailyStreakCount({ count: 7, lastDate: '2026-12-22' }, '2026-12-24', '2026-12-23')).toBe(0);
    expect(getActiveDailyStreakCount(undefined, '2026-12-24', '2026-12-23')).toBe(0);
  });

  it('SG-6: hasRunProgress and exportRunState persist move-0 assist usage and Undo back to move 0', () => {
    const engine = new GameEngine(getLevel(1), new HapticsEngine(false, false));
    expect(engine.hasRunProgress()).toBe(false);
    expect(engine.exportRunState()).toBeNull();
    expect(engine.useExtraSlot()).toBe(true);
    expect(engine.moves).toBe(0);
    expect(engine.hasRunProgress()).toBe(true);
    const exported = engine.exportRunState();
    expect(exported).not.toBeNull();
    expect(exported!.assists?.extraSlots).toBe(1);

    const restored = new GameEngine(getLevel(1), new HapticsEngine(false, false));
    expect(restored.restoreRunState(exported!)).toBe(true);
    expect(restored.moves).toBe(0);
    expect(restored.hasRunProgress()).toBe(true);

    const undoEngine = new GameEngine(getLevel(1), new HapticsEngine(false, false));
    const unblocked = undoEngine.parkedBuses.find(
      (b) => checkBusPath(b, undoEngine.parkedBuses, undoEngine.level.config.cols, undoEngine.level.config.rows).unblocked
    );
    expect(unblocked).toBeDefined();
    expect(undoEngine.tapBus(unblocked!.id).ok).toBe(true);
    expect(undoEngine.moves).toBe(1);
    expect(undoEngine.undo()).toBe(true);
    expect(undoEngine.moves).toBe(0);
    expect(undoEngine.assists.undos).toBe(1);
    expect(undoEngine.hasRunProgress()).toBe(true);
    const undoExport = undoEngine.exportRunState();
    expect(undoExport).not.toBeNull();
    expect(undoExport!.assists?.undos).toBe(1);
  });

  it('Solver fallback: fitChunksToFallbackSlots merges earlier same-color pairs when tail color is unique', () => {
    const shrunk = fitChunksToFallbackSlots(
      [
        { color: 1, capacity: 50 },
        { color: 1, capacity: 60 },
        { color: 2, capacity: 70 },
        { color: 3, capacity: 80 },
        { color: 4, capacity: 90 },
      ],
      4
    );
    expect(shrunk).toEqual([
      { color: 1, capacity: 110 },
      { color: 2, capacity: 70 },
      { color: 3, capacity: 80 },
      { color: 4, capacity: 90 },
    ]);

    const multiUniqueTails = fitChunksToFallbackSlots(
      [
        { color: 1, capacity: 30 },
        { color: 2, capacity: 40 },
        { color: 2, capacity: 50 },
        { color: 3, capacity: 60 },
        { color: 4, capacity: 70 },
      ],
      4
    );
    expect(multiUniqueTails).toEqual([
      { color: 1, capacity: 30 },
      { color: 2, capacity: 90 },
      { color: 3, capacity: 60 },
      { color: 4, capacity: 70 },
    ]);

    const allDistinct = fitChunksToFallbackSlots(
      [
        { color: 1, capacity: 25 },
        { color: 2, capacity: 35 },
        { color: 3, capacity: 45 },
      ],
      2
    );
    expect(allDistinct).toEqual([
      { color: 1, capacity: 25 },
      { color: 2, capacity: 35 },
      { color: 3, capacity: 45 },
    ]);
  });

  it('SG-7: getDailyLevel rejects rolled-over invalid dates and pre-2026 dates', () => {
    const feb30 = getDailyLevel('2026-02-30');
    const mar02 = getDailyLevel('2026-03-02');
    expect(feb30.dailyDate).not.toBe('2026-02-30');
    expect(mar02.dailyDate).toBe('2026-03-02');

    const pre2026 = getDailyLevel('2025-12-31');
    expect(pre2026.dailyDate).not.toBe('2025-12-31');
  });

  it('SG-9: computeStageLayout fits inside short landscape viewports without clipping', () => {
    for (const [cols, rows] of [[6, 5], [14, 11], [16, 12]] as const) {
      for (const cssH of [240, 270, 320]) {
        const layout = computeStageLayout(440, cssH, cols, rows, true);
        expect(
          layout.lotFrame.y + layout.lotFrame.h,
          `clipped for ${cols}x${rows} @ cssH=${cssH}`
        ).toBeLessThanOrEqual(cssH);
      }
    }
  });

  it('SG-11: v1 perfectLevels backfill gold medal and survive merge without downgrade', () => {
    const v1 = parseSaveData(JSON.stringify({
      highestUnlocked: 3,
      completedLevels: [1],
      bestScoreByLevel: { 1: 100 },
    }));
    expect(v1.perfectLevels).toEqual([1]);
    expect(v1.bestMedalByLevel?.[1]).toBe('gold');

    const bronzeReplay = parseSaveData(JSON.stringify({
      schemaVersion: 2,
      highestUnlocked: 3,
      completedLevels: [1],
      bestScoreByLevel: { 1: 75 },
      bestMedalByLevel: { 1: 'bronze' },
    }));
    const merged = mergeSaveData(v1, bronzeReplay);
    expect(merged.bestMedalByLevel?.[1]).toBe('gold');
  });

  it('IQ: listCampaignMeta().colorCount matches getLevel().config.colorCount for all 81 stages', () => {
    const metas = listCampaignMeta();
    expect(metas.length).toBe(CAMPAIGN_LEVEL_COUNT);
    for (const m of metas) {
      const lv = getLevel(m.id);
      expect(m.colorCount, `colorCount mismatch on level #${m.id}`).toBe(lv.config.colorCount);
    }
  }, 60000);
});
