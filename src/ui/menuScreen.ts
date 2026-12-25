import type { GameEngine } from '../game/engine';
import type { HapticsEngine } from '../game/haptics';
import {
  CAMPAIGN_LEVEL_COUNT,
  formatUtcDateKey,
  getDailyLevel,
  getLevel,
} from '../game/levels';
import { renderSandPreview } from '../game/renderer';
import type { LevelDef, SaveData } from '../game/types';
import { el, formatLevelTitle, formatMedalLabel, getPreviousUtcDateKey } from './domHelpers';
import { clearRunState, detectInAppBrowser, getActiveDailyStreakCount, isLocalStorageAvailable, writeSaveData } from './storage';

export interface MenuControllerDeps {
  engine: GameEngine;
  haptics: HapticsEngine;
  getSave: () => SaveData;
  isMenuOpen: () => boolean;
  setMenuOpen: (open: boolean) => void;
  isRunInProgress: () => boolean;
  setHasStartedRun: (started: boolean) => void;
  onStartFrame: () => void;
  notifyStorageWrite: (ok: boolean) => void;
  persistActiveRun: () => void;
  releaseSpeedUp: () => void;
  resetRunUiState: () => void;
  syncStageMetrics: () => void;
  syncHud: () => void;
  syncIosLotOverlay: () => void;
  syncSpeedButton: () => void;
  loadAndStartLevel: (def: LevelDef) => void;
  onOpenLevels: () => void;
  onOpenPhoto: () => void;
  onOpenScores: () => void;
  onOpenSettings: () => void;
  onOpenFeedback: () => void;
  showToast: (msg: string) => void;
}

export function createMenuController(deps: MenuControllerDeps) {
  const screenMenu = el('screen-menu');
  const storageNotice = el('storage-notice');
  const storageNoticeText = el('storage-notice-text');
  const btnCloseNotice = el<HTMLButtonElement>('btn-close-notice');
  const menuProgressChip = el('menu-progress-chip');
  const menuStreakChip = el('menu-streak-chip');
  const menuStageName = el('menu-stage-name');
  const menuStageBadge = el('menu-stage-badge');
  const menuPreviewCanvas = el<HTMLCanvasElement>('menu-preview-canvas');
  const btnMenuPlay = el<HTMLButtonElement>('btn-menu-play');
  const menuPlayLabel = el<HTMLSpanElement>('menu-play-label');
  const btnMenuDaily = el<HTMLButtonElement>('btn-menu-daily');
  const menuDailyLabel = el('menu-daily-label');
  const menuDailyMeta = el('menu-daily-meta');
  const btnMenuLevels = el<HTMLButtonElement>('btn-menu-levels');
  const btnMenuPhoto = el<HTMLButtonElement>('btn-menu-photo');
  const btnMenuScores = el<HTMLButtonElement>('btn-menu-scores');
  const btnMenuSettings = el<HTMLButtonElement>('btn-menu-settings');
  const btnMenuFeedback = el<HTMLButtonElement>('btn-menu-feedback');
  const btnMenuExit = el<HTMLButtonElement>('btn-menu-exit');
  const modalWin = el('modal-win');
  const modalGridlock = el('modal-gridlock');

  const storageAvailable = isLocalStorageAvailable();
  const inAppBrowserName = detectInAppBrowser();
  if (!storageAvailable) {
    storageNoticeText.textContent =
      "Browser storage is blocked here — progress won't save on close. Copy a Save Code in Settings.";
    storageNotice.hidden = false;
  } else if (inAppBrowserName) {
    storageNoticeText.textContent =
      `Opened in ${inAppBrowserName} — progress stays inside this app. Open in Safari/Chrome or copy a Save Code in Settings.`;
    storageNotice.hidden = false;
  }
  btnCloseNotice.addEventListener('click', () => {
    storageNotice.hidden = true;
  });

  function syncMenuScreen(): void {
    const open = deps.isMenuOpen();
    screenMenu.hidden = !open;
    if (!open) return;

    const save = deps.getSave();
    const { engine } = deps;
    const clearedCampaign = save.completedLevels.filter(
      (id) => id >= 1 && id <= CAMPAIGN_LEVEL_COUNT
    ).length;
    menuProgressChip.textContent = `${clearedCampaign} / ${CAMPAIGN_LEVEL_COUNT}`;

    const today = formatUtcDateKey();
    const streakCount = getActiveDailyStreakCount(save.dailyStreak, today, getPreviousUtcDateKey(today));
    if (streakCount > 0) {
      menuStreakChip.textContent = `Streak ${streakCount}d`;
      menuStreakChip.hidden = false;
    } else {
      menuStreakChip.hidden = true;
    }

    const todayBest = save.dailyBestByDate?.[today];
    menuDailyLabel.textContent = `Daily · ${today}`;
    if (todayBest) {
      menuDailyMeta.textContent = `${formatMedalLabel(todayBest.medal)} · ${todayBest.score}`;
      menuDailyMeta.classList.add('is-cleared');
    } else {
      menuDailyMeta.textContent = 'Ready';
      menuDailyMeta.classList.remove('is-cleared');
    }

    menuStageName.textContent = formatLevelTitle(engine.level);

    const inProgress = deps.isRunInProgress();
    const pct = engine.getClearedPercent();
    if (inProgress) {
      menuStageBadge.textContent = `Paused · ${pct}%`;
      menuStageBadge.classList.add('is-paused');
      menuPlayLabel.textContent = engine.level.dailyDate
        ? 'Resume daily'
        : engine.level.isCustom
          ? 'Resume custom stage'
          : `Resume level ${engine.level.id}`;
    } else {
      const isCleared =
        !engine.level.isCustom &&
        (engine.level.dailyDate
          ? Boolean(save.dailyBestByDate?.[engine.level.dailyDate])
          : save.completedLevels.includes(engine.level.id));
      menuStageBadge.textContent = isCleared ? 'Cleared' : 'Ready';
      menuStageBadge.classList.remove('is-paused');
      menuPlayLabel.textContent = engine.level.dailyDate
        ? 'Play daily'
        : save.highestUnlocked > 1 && engine.level.id === save.highestUnlocked
          ? `Continue level ${engine.level.id}`
          : `Start level ${engine.level.id}`;
    }

    btnMenuExit.hidden = !inProgress;

    renderSandPreview(
      menuPreviewCanvas,
      engine.sand.cells,
      engine.sand.width,
      engine.sand.height,
      engine.runSeed,
      Boolean(save.colorblindMarks)
    );
  }

  function openMenuScreen(): void {
    deps.releaseSpeedUp();
    deps.persistActiveRun();
    deps.setMenuOpen(true);
    modalWin.hidden = true;
    modalGridlock.hidden = true;
    syncMenuScreen();
    deps.syncIosLotOverlay();
    deps.syncSpeedButton();
  }

  function closeMenuAndPlay(): void {
    deps.setHasStartedRun(true);
    deps.setMenuOpen(false);
    screenMenu.hidden = true;
    deps.onStartFrame();
    deps.syncHud();
    deps.syncIosLotOverlay();
  }

  function returnToMenuReset(): void {
    const save = deps.getSave();
    deps.resetRunUiState();
    deps.setHasStartedRun(false);
    clearRunState();
    const targetId = save.highestUnlocked;
    save.currentLevelId = targetId;
    deps.notifyStorageWrite(writeSaveData(save));
    deps.engine.loadLevel(getLevel(targetId), { ironman: Boolean(save.ironmanMode) });
    deps.syncStageMetrics();
    deps.syncHud();
    openMenuScreen();
  }

  btnMenuPlay.addEventListener('click', () => {
    deps.haptics.tapClick();
    closeMenuAndPlay();
  });
  btnMenuDaily.addEventListener('click', () => {
    deps.haptics.tapClick();
    deps.loadAndStartLevel(getDailyLevel());
  });
  btnMenuLevels.addEventListener('click', deps.onOpenLevels);
  btnMenuPhoto.addEventListener('click', deps.onOpenPhoto);
  btnMenuScores.addEventListener('click', deps.onOpenScores);
  btnMenuSettings.addEventListener('click', deps.onOpenSettings);
  btnMenuFeedback.addEventListener('click', deps.onOpenFeedback);
  btnMenuExit.addEventListener('click', () => {
    returnToMenuReset();
    deps.haptics.tapClick();
    deps.showToast('Returned to main menu');
  });

  return {
    screenMenu,
    btnMenuPlay,
    btnMenuDaily,
    syncMenuScreen,
    openMenuScreen,
    closeMenuAndPlay,
    returnToMenuReset,
  };
}
