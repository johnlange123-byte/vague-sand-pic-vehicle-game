import type { GameEngine } from '../game/engine';
import { CAMPAIGN_LEVEL_COUNT, formatUtcDateKey, getLevel } from '../game/levels';
import type { DailyBestEntry, DailyStreakState, LevelDef, SaveData } from '../game/types';
import {
  buildChallengeSummary,
  copyText,
  el,
  formatAssistBreakdown,
  getPreviousUtcDateKey,
} from './domHelpers';
import { buildBoardKey, isLeaderboardConfigured, submitRunScore } from './leaderboard';
import { formatRivalDelta } from './scoresModal';
import { clearRunState, isBetterDailyEntry, medalRank, writeSaveData } from './storage';

export function computeNextDailyStreak(
  prevStreak: DailyStreakState | undefined,
  dateKey: string,
  todayKey: string
): DailyStreakState {
  const base = prevStreak ?? { count: 0, lastDate: '' };
  if (dateKey !== todayKey || (base.lastDate && dateKey <= base.lastDate)) {
    return base;
  }
  const yesterday = getPreviousUtcDateKey(dateKey);
  return {
    count: base.lastDate === yesterday ? base.count + 1 : 1,
    lastDate: dateKey,
  };
}

export interface WinControllerDeps {
  engine: GameEngine;
  getSave: () => SaveData;
  isMenuOpen: () => boolean;
  notifyStorageWrite: (ok: boolean) => void;
  persistActiveRun: () => void;
  markCanvasDirty: () => void;
  syncStageMetrics: () => void;
  syncHud: () => void;
  loadAndStartLevel: (def: LevelDef) => void;
  returnToMenuReset: () => void;
  showToast: (msg: string) => void;
}

export function createWinController(deps: WinControllerDeps) {
  const modalWin = el('modal-win');
  const winSubtitle = el('win-subtitle');
  const medalBronze = el('medal-bronze');
  const medalSilver = el('medal-silver');
  const medalGold = el('medal-gold');
  const winScoreVal = el('win-score-val');
  const winPerfectPill = el('win-perfect-pill');
  const winScoreNote = el('win-score-note');
  const winWraps = el('win-wraps');
  const winTime = el('win-time');
  const winBlocked = el('win-blocked');
  const winDeltaRow = el('win-delta-row');
  const winDeltaLeft = el('win-delta-left');
  const winDeltaRight = el('win-delta-right');
  const winRankStrip = el('win-rank-strip');
  const winRankLeft = el('win-rank-left');
  const winRankRight = el('win-rank-right');
  const btnNextLevel = el<HTMLButtonElement>('btn-next-level');
  const btnCopyChallenge = el<HTMLButtonElement>('btn-copy-challenge');
  const btnReplayWin = el<HTMLButtonElement>('btn-replay-win');
  const btnWinMenu = el<HTMLButtonElement>('btn-win-menu');

  const modalGridlock = el('modal-gridlock');
  const btnLockUndo = el<HTMLButtonElement>('btn-lock-undo');
  const btnLockSlot = el<HTMLButtonElement>('btn-lock-slot');
  const btnLockRestart = el<HTMLButtonElement>('btn-lock-restart');
  const btnLockMenu = el<HTMLButtonElement>('btn-lock-menu');

  let winRecordedForRun = false;
  let winSubmitSeq = 0;
  let lastWinDeltaText = '';
  let lastWinSummaryText = '';

  function setWinRankStrip(
    mode: 'hidden' | 'neutral' | 'ranked' | 'offline',
    left: string,
    right = ''
  ): void {
    if (mode === 'hidden') {
      winRankStrip.hidden = true;
      return;
    }
    winRankStrip.hidden = false;
    winRankStrip.className =
      mode === 'ranked'
        ? 'win-rank-strip is-ranked'
        : mode === 'offline'
          ? 'win-rank-strip is-offline'
          : 'win-rank-strip';
    winRankLeft.textContent = left;
    winRankRight.textContent = right;
  }

  function cancelPendingWinSubmission(): void {
    winSubmitSeq++;
    setWinRankStrip('hidden', '');
  }

  function resetRunUiState(): void {
    winRecordedForRun = false;
    cancelPendingWinSubmission();
    lastWinDeltaText = '';
    lastWinSummaryText = '';
  }

  function recordWinIfNeeded(): void {
    const { engine } = deps;
    if (winRecordedForRun || !engine.isBoardCleared()) return;
    winRecordedForRun = true;
    engine.markWonCommitted();

    const save = deps.getSave();
    const metrics = engine.getRunMetrics();
    const clearSec = Math.max(1, Math.round(metrics.durationMs / 1000));
    const levelScore = engine.getLevelScore();
    save.totalLevelsCleared++;

    if (engine.level.dailyDate) {
      const dateKey = engine.level.dailyDate;
      const prevMap = save.dailyBestByDate ?? {};
      const prev = prevMap[dateKey];
      const nextEntry: DailyBestEntry = {
        score: metrics.score,
        medal: metrics.medal,
        wraps: metrics.roadWraps,
        blockedTaps: metrics.blockedTaps,
        timeSec: clearSec,
        ironman: metrics.ironman,
      };
      const isNewBest = !prev || isBetterDailyEntry(nextEntry, prev);

      lastWinDeltaText = prev
        ? metrics.score >= prev.score
          ? `Daily PB ${metrics.score} (+${metrics.score - prev.score} vs prev)`
          : `${metrics.score} (${metrics.score - prev.score} vs Daily PB ${prev.score})`
        : 'First clear today';

      if (isNewBest) {
        save.dailyBestByDate = { ...prevMap, [dateKey]: nextEntry };
      }

      const nextStreak = computeNextDailyStreak(save.dailyStreak, dateKey, formatUtcDateKey());
      if (nextStreak.lastDate) {
        save.dailyStreak = nextStreak;
      }
    } else if (!engine.level.isCustom) {
      const id = engine.level.id;
      const prevScore = save.bestScoreByLevel[id];
      lastWinDeltaText =
        prevScore !== undefined
          ? levelScore.score >= prevScore
            ? `PB ${levelScore.score} (+${levelScore.score - prevScore} vs prev)`
            : `${levelScore.score} (${levelScore.score - prevScore} vs PB ${prevScore})`
          : 'New stage cleared';

      if (!save.completedLevels.includes(id)) save.completedLevels.push(id);
      if (id + 1 > save.highestUnlocked) save.highestUnlocked = id + 1;
      save.currentLevelId = id + 1;
      if (id > CAMPAIGN_LEVEL_COUNT && id > save.highestEndlessCleared) {
        save.highestEndlessCleared = id;
      }

      const prevBestMoves = save.bestMovesByLevel[id];
      if (prevBestMoves === undefined || engine.moves < prevBestMoves) {
        save.bestMovesByLevel[id] = engine.moves;
      }
      const prevBestTime = save.bestTimeByLevel[id];
      if (prevBestTime === undefined || clearSec < prevBestTime) {
        save.bestTimeByLevel[id] = clearSec;
      }
      if (prevScore === undefined || levelScore.score > prevScore) {
        save.bestScoreByLevel[id] = levelScore.score;
      }

      const bestMedals = { ...(save.bestMedalByLevel ?? {}) };
      if (medalRank(metrics.medal) > medalRank(bestMedals[id])) {
        bestMedals[id] = metrics.medal;
      }
      save.bestMedalByLevel = bestMedals;

      const bestWraps = { ...(save.bestWrapsByLevel ?? {}) };
      if (bestWraps[id] === undefined || metrics.roadWraps < bestWraps[id]!) {
        bestWraps[id] = metrics.roadWraps;
      }
      save.bestWrapsByLevel = bestWraps;

      const bestBlocked = { ...(save.bestBlockedByLevel ?? {}) };
      if (bestBlocked[id] === undefined || metrics.blockedTaps < bestBlocked[id]!) {
        bestBlocked[id] = metrics.blockedTaps;
      }
      save.bestBlockedByLevel = bestBlocked;

      if (metrics.medal === 'gold') {
        save.puristStreak = (save.puristStreak ?? 0) + 1;
        if (!save.perfectLevels.includes(id)) {
          save.perfectLevels.push(id);
          save.perfectLevels.sort((a, b) => a - b);
        }
      } else {
        save.puristStreak = 0;
      }

      if (metrics.ironman) {
        const imList = new Set(save.ironmanClearedLevels ?? []);
        imList.add(id);
        save.ironmanClearedLevels = Array.from(imList).sort((a, b) => a - b);
      }
    } else {
      lastWinDeltaText = 'Custom photo stage';
    }

    lastWinSummaryText = buildChallengeSummary(engine);
    clearRunState();
    deps.notifyStorageWrite(writeSaveData(save));

    // Background Wave 3 global leaderboard submit (never blocks local save or Win modal controls)
    const submitSeq = ++winSubmitSeq;
    const boardKey = buildBoardKey(engine.level, metrics.ironman);
    if (!boardKey) {
      setWinRankStrip('offline', 'Global board', 'Local only');
    } else if (!isLeaderboardConfigured()) {
      setWinRankStrip('offline', 'Global board', 'Saved locally');
    } else {
      setWinRankStrip('neutral', 'Posting score...');
      void submitRunScore({
        boardKey,
        displayName: save.playerDisplayName?.trim() || undefined,
        extraSlots: metrics.assists.extraSlots,
        lifts: metrics.assists.lifts,
        shuffles: metrics.assists.shuffles,
        undos: metrics.assists.undos,
        blockedTaps: metrics.blockedTaps,
        roadWraps: metrics.roadWraps,
        durationMs: Math.round(metrics.durationMs),
      }).then((res) => {
        if (submitSeq !== winSubmitSeq) return;
        if (!res.ok) {
          setWinRankStrip('offline', 'Offline — saved locally', res.errorKind === 'rate_limited' ? 'Rate limited' : '');
          return;
        }
        if (res.rank !== null && res.totalPlayers > 0) {
          const prefix = res.improved ? `#${res.rank} of ${res.totalPlayers}` : `Best kept (#${res.rank} of ${res.totalPlayers})`;
          setWinRankStrip('ranked', prefix, formatRivalDelta(res));
        } else {
          setWinRankStrip('offline', 'Saved locally');
        }
      });
    }
  }

  function syncWinAndGridlockModals(title: string, lockedAfterClear: boolean): void {
    const { engine } = deps;
    if (engine.status === 'won') {
      const metrics = engine.getRunMetrics();
      const clearSec = Math.max(1, Math.round(metrics.durationMs / 1000));
      const levelScore = engine.getLevelScore();
      winSubtitle.textContent = engine.ironman ? `${title} · Ironman` : title;
      winScoreVal.textContent = String(levelScore.score);

      const rank = medalRank(metrics.medal);
      medalBronze.className = `medal-slot${rank >= 1 ? ' is-earned-bronze' : ''}`;
      medalSilver.className = `medal-slot${rank >= 2 ? ' is-earned-silver' : ''}`;
      medalGold.className = `medal-slot${rank >= 3 ? ' is-earned-gold' : ''}`;

      winPerfectPill.hidden = metrics.medal !== 'gold' && metrics.medal !== 'silver';
      winPerfectPill.className =
        metrics.medal === 'gold' ? 'perfect-pill is-gold' : 'perfect-pill';
      winPerfectPill.textContent = metrics.medal === 'gold' ? 'Purist' : 'Clean';

      winScoreNote.textContent = formatAssistBreakdown(metrics.assists);
      winWraps.textContent = `${metrics.roadWraps}/${metrics.parWraps}`;
      winTime.textContent = `${clearSec}s`;
      winBlocked.textContent = String(metrics.blockedTaps);

      if (lastWinDeltaText || (metrics.comboMax ?? 0) >= 2) {
        winDeltaLeft.textContent = lastWinDeltaText || 'Cleared';
        winDeltaRight.textContent =
          (metrics.comboMax ?? 0) >= 2 ? `Max combo ×${metrics.comboMax}` : `Par ${metrics.parTimeSec}s`;
        winDeltaRow.hidden = false;
      } else {
        winDeltaRow.hidden = true;
      }

      btnNextLevel.textContent = engine.level.dailyDate ? 'Continue campaign' : 'Next level';

      if (!deps.isMenuOpen()) {
        modalWin.hidden = false;
        modalGridlock.hidden = true;
      }
    } else if (engine.status === 'gridlocked') {
      if (!deps.isMenuOpen()) {
        modalGridlock.hidden = false;
        btnLockUndo.disabled = engine.undoStack.length === 0 || engine.ironman || lockedAfterClear;
        btnLockSlot.hidden = engine.ironman || !engine.canAddExtraSlot();
      }
    } else {
      modalWin.hidden = true;
      modalGridlock.hidden = true;
    }
  }

  function replayCurrentLevel(): void {
    resetRunUiState();
    clearRunState();
    deps.engine.loadLevel(deps.engine.level, { ironman: Boolean(deps.getSave().ironmanMode) });
    deps.syncStageMetrics();
    deps.syncHud();
  }

  btnNextLevel.addEventListener('click', () => {
    const save = deps.getSave();
    const nextId =
      deps.engine.level.isCustom || deps.engine.level.dailyDate
        ? save.highestUnlocked
        : deps.engine.level.id + 1;
    deps.loadAndStartLevel(getLevel(nextId));
  });
  btnCopyChallenge.addEventListener('click', async () => {
    const text = lastWinSummaryText || buildChallengeSummary(deps.engine);
    const ok = await copyText(text);
    deps.showToast(ok ? 'Challenge summary copied' : 'Copy unavailable on this browser');
  });
  btnReplayWin.addEventListener('click', replayCurrentLevel);
  btnWinMenu.addEventListener('click', deps.returnToMenuReset);

  btnLockUndo.addEventListener('click', () => {
    if (deps.engine.undo()) {
      deps.persistActiveRun();
      deps.markCanvasDirty();
      deps.syncHud();
    }
  });
  btnLockSlot.addEventListener('click', () => {
    if (deps.engine.useExtraSlot()) {
      deps.persistActiveRun();
      deps.markCanvasDirty();
      deps.syncHud();
    }
  });
  btnLockRestart.addEventListener('click', replayCurrentLevel);
  btnLockMenu.addEventListener('click', deps.returnToMenuReset);

  return {
    modalWin,
    modalGridlock,
    isWinRecorded: () => winRecordedForRun,
    cancelPendingWinSubmission,
    resetRunUiState,
    recordWinIfNeeded,
    syncWinAndGridlockModals,
  };
}
