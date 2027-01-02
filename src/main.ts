import './styles.css';
import { GameEngine } from './game/engine';
import { HapticsEngine } from './game/haptics';
import { CAMPAIGN_LEVEL_COUNT, getLevel } from './game/levels';
import { buildOccupancyGrid, isRayClearInGrid } from './game/parkingLot';
import {
  computeRoadCellNorm,
  computeStageExitPads,
  computeStageLayout,
  GameRenderer,
} from './game/renderer';
import { type LevelDef, type SaveData, SCORE_PENALTIES } from './game/types';
import { createRafScheduler, el, formatLevelTitle } from './ui/domHelpers';
import { createMenuController } from './ui/menuScreen';
import { createScoresController } from './ui/scoresModal';
import { createSettingsController } from './ui/settingsModal';
import { buildAppShellHtml } from './ui/shellTemplate';
import { createStageControls } from './ui/stageControls';
import {
  clearRunState,
  hasSaveChanged,
  hydrateRunFromIdb,
  hydrateSaveFromIdb,
  loadRunState,
  loadSaveData,
  mergeSaveData,
  requestPersistentStorage,
  saveRunState,
  writeSaveData,
} from './ui/storage';
import { createUtilityModalsController } from './ui/utilityModals';
import { createWinController } from './ui/winController';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Offline SW is optional
    });
  });
}

let save: SaveData = loadSaveData();
const initialRun = loadRunState();
const initialLevelId = initialRun ? initialRun.levelId : (save.currentLevelId ?? save.highestUnlocked);
const haptics = new HapticsEngine(save.hapticsEnabled, save.iosHapticsEnabled);
const engine = new GameEngine(getLevel(initialLevelId), haptics, {
  ironman: Boolean(save.ironmanMode),
});
engine.reducedMotion = save.reducedMotion;
const renderer = new GameRenderer();

const app = document.getElementById('app');
if (!app) throw new Error('Missing #app root');
app.innerHTML = buildAppShellHtml(CAMPAIGN_LEVEL_COUNT);

const canvas = el<HTMLCanvasElement>('stage-canvas');
const stageWrap = el<HTMLElement>('stage-wrap');
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('2D canvas unavailable');

const hudLevelLabel = el('hud-level-label');
const hudIronmanTag = el('hud-ironman-tag');
const hudCombo = el('hud-combo');
const hudPct = el('hud-pct');
const hudPar = el('hud-par');
const toastEl = el('toast-hint');
const liftBanner = el('lift-banner');
const btnSpeedUp = el<HTMLButtonElement>('btn-speed-up');
const speedUpLabel = el('speed-up-label');
const iosLotHaptic = el<HTMLInputElement>('ios-lot-haptic');

const btnMenu = el<HTMLButtonElement>('btn-menu');
const btnLevels = el<HTMLButtonElement>('btn-levels');
const btnRestart = el<HTMLButtonElement>('btn-restart');
const btnUndo = el<HTMLButtonElement>('btn-undo');
const btnLift = el<HTMLButtonElement>('btn-lift');
const btnSlot = el<HTMLButtonElement>('btn-slot');
const btnShuffle = el<HTMLButtonElement>('btn-shuffle');
const countUndo = el('count-undo');
const countLift = el('count-lift');
const countSlot = el('count-slot');
const countShuffle = el('count-shuffle');

let menuOpen = true;
let hasStartedRun = false;
let canvasDirty = true;
let inFrame = false;
let cssW = 390;
let cssH = 680;
let dpr = Math.min(2, window.devicePixelRatio || 1);
let lastTs = performance.now();

const frameLoop = createRafScheduler(frame);

function isWinFxModalOnly(): boolean {
  return (
    !menuOpen &&
    !winCtrl.modalWin.hidden &&
    winCtrl.modalGridlock.hidden &&
    utilityCtrl.modalLevels.hidden &&
    utilityCtrl.modalPhoto.hidden &&
    scoresCtrl.modalScores.hidden &&
    settingsCtrl.modalSettings.hidden &&
    utilityCtrl.modalFeedback.hidden &&
    engine.hasActiveWinFx()
  );
}

function scheduleFrame(): void {
  if ((menuOpen || anyModalOpen()) && !canvasDirty && !isWinFxModalOnly()) return;
  if (!frameLoop.isScheduled()) {
    if (!inFrame) lastTs = performance.now();
    frameLoop.schedule();
  }
}

function markCanvasDirty(): void {
  canvasDirty = true;
  scheduleFrame();
}

if (initialRun && engine.restoreRunState(initialRun)) {
  hasStartedRun = true;
} else if (initialRun) {
  clearRunState();
  engine.loadLevel(getLevel(save.currentLevelId ?? save.highestUnlocked), {
    ironman: Boolean(save.ironmanMode),
  });
}

requestPersistentStorage();

let toastTimer: number | null = null;
function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('is-visible');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, 1600);
}

let storageWarnShown = false;
function notifyStorageWrite(ok: boolean): void {
  if (!ok && !storageWarnShown) {
    storageWarnShown = true;
    showToast('Browser storage blocked — copy Save Code in Settings');
  }
}

function isRunInProgress(): boolean {
  return hasStartedRun && engine.hasRunProgress();
}

const stageControls = createStageControls({
  engine,
  haptics,
  renderer,
  canvas,
  iosLotHaptic,
  btnSpeedUp,
  speedUpLabel,
  getCssH: () => cssH,
  isOverlayOpen: () => menuOpen || anyModalOpen(),
  onStageTap: handleStageTap,
});
const { syncSpeedButton, releaseSpeedUp, syncIosLotOverlay, attachIosButtonSwitchOverlay } =
  stageControls;

function openModal(modal: HTMLElement): void {
  releaseSpeedUp();
  modal.hidden = false;
  syncIosLotOverlay();
  syncSpeedButton();
}

function closeModal(modal: HTMLElement): void {
  modal.hidden = true;
  syncIosLotOverlay();
  syncSpeedButton();
  scheduleFrame();
}

function syncStageMetrics(): void {
  const canAddSlot = engine.canAddExtraSlot();
  const { cols, rows } = engine.level.config;
  const sw = engine.level.width;
  const sh = engine.level.height;
  const layout = computeStageLayout(cssW, cssH, cols, rows, canAddSlot, sw, sh);
  const layoutKey = `${cssW}|${cssH}|${cols}|${rows}|${canAddSlot ? 1 : 0}|${sw}|${sh}`;
  renderer.setLayout(layout, layoutKey);
  const roadCellNorm = computeRoadCellNorm(layout);
  const exitPads = computeStageExitPads(layout, cols, rows);
  const gutterCells = layout.gutter / Math.max(1, layout.cellSize);
  engine.setStageMetrics(roadCellNorm, exitPads, gutterCells);
  stageControls.layoutSpeedButton(layout.speedBtnRect);
  markCanvasDirty();
  syncIosLotOverlay(layout);
  syncSpeedButton();
}

function persistActiveRun(): void {
  if (engine.isBoardCleared()) {
    winCtrl.recordWinIfNeeded();
    return;
  }
  if (engine.level.isCustom || engine.status !== 'playing') return;
  const run = engine.exportRunState();
  if (run) notifyStorageWrite(saveRunState(run));
}

function syncHud(): void {
  const title = formatLevelTitle(engine.level);
  hudLevelLabel.textContent = engine.level.dailyDate
    ? 'Daily'
    : engine.level.isCustom
      ? engine.level.name
      : engine.combo >= 2
        ? `L${engine.level.id} · ${engine.level.name}`
        : title;
  hudIronmanTag.hidden = !engine.ironman;

  const pct = engine.getClearedPercent();
  const parWraps = engine.getParWraps();
  hudPct.textContent = `${pct}%`;
  hudPar.textContent = parWraps > 0 ? `${engine.roadWraps}/${parWraps}w` : `${engine.roadWraps}w`;
  hudPar.classList.toggle('is-over-par', parWraps > 0 && engine.roadWraps > parWraps);
  hudPar.classList.toggle('is-on-par', parWraps > 0 && engine.roadWraps <= parWraps && pct > 0);

  if (engine.combo >= 2) {
    hudCombo.textContent = `×${engine.combo}`;
    hudCombo.hidden = false;
  } else {
    hudCombo.hidden = true;
  }

  liftBanner.hidden = !engine.liftMode;
  countUndo.textContent = String(engine.undoStack.length);
  countLift.textContent = String(engine.boosters.lift);
  countSlot.textContent = String(engine.boosters.extraSlot);
  countShuffle.textContent = String(engine.boosters.shuffle);

  const lockedAfterClear = engine.isBoardCleared() || engine.hasWonCommitted || engine.status === 'won';
  btnUndo.disabled = engine.undoStack.length === 0 || engine.ironman || lockedAfterClear;
  btnLift.disabled = engine.ironman || (engine.boosters.lift <= 0 && !engine.liftMode);
  btnLift.classList.toggle('is-active', engine.liftMode);
  btnSlot.disabled = engine.ironman || !engine.canAddExtraSlot();
  btnShuffle.disabled =
    engine.ironman || engine.boosters.shuffle <= 0 || engine.parkedBuses.length <= 1;

  if (engine.isBoardCleared()) winCtrl.recordWinIfNeeded();
  winCtrl.syncWinAndGridlockModals(title, lockedAfterClear);
  syncIosLotOverlay();
  syncSpeedButton();
  scheduleFrame();
}

function loadAndStartLevel(def: LevelDef): void {
  releaseSpeedUp();
  winCtrl.resetRunUiState();
  hasStartedRun = true;
  menuOpen = false;
  menuCtrl.screenMenu.hidden = true;
  winCtrl.modalWin.hidden = true;
  winCtrl.modalGridlock.hidden = true;
  utilityCtrl.modalLevels.hidden = true;
  utilityCtrl.modalPhoto.hidden = true;
  scoresCtrl.modalScores.hidden = true;
  clearRunState();
  if (!def.isCustom && !def.dailyDate) {
    save.currentLevelId = def.id;
    notifyStorageWrite(writeSaveData(save));
  }
  engine.loadLevel(def, { ironman: Boolean(save.ironmanMode) });
  syncStageMetrics();
  lastTs = performance.now();
  syncHud();
}

const utilityCtrl = createUtilityModalsController({
  engine, haptics, getSave: () => save, getViewportSize: () => ({ w: cssW, h: cssH }),
  openModal, closeModal, loadAndStartLevel, showToast,
});

const scoresCtrl = createScoresController({
  getSave: () => save, openModal, closeModal, loadAndStartLevel,
});

const winCtrl = createWinController({
  engine, getSave: () => save, isMenuOpen: () => menuOpen,
  notifyStorageWrite, persistActiveRun, markCanvasDirty,
  syncStageMetrics, syncHud, loadAndStartLevel,
  returnToMenuReset: () => menuCtrl.returnToMenuReset(),
  showToast,
});

const menuCtrl = createMenuController({
  engine, haptics, getSave: () => save,
  isMenuOpen: () => menuOpen, setMenuOpen: (open) => { menuOpen = open; },
  isRunInProgress, setHasStartedRun: (started) => { hasStartedRun = started; },
  onStartFrame: () => { lastTs = performance.now(); markCanvasDirty(); },
  notifyStorageWrite, persistActiveRun, releaseSpeedUp,
  resetRunUiState: winCtrl.resetRunUiState,
  syncStageMetrics, syncHud, syncIosLotOverlay, syncSpeedButton, loadAndStartLevel,
  onOpenLevels: utilityCtrl.openLevelsModal,
  onOpenPhoto: utilityCtrl.openPhotoModal,
  onOpenScores: scoresCtrl.openScoresModal,
  onOpenSettings: () => settingsCtrl.openSettingsModal(),
  onOpenFeedback: utilityCtrl.openFeedbackModal,
  showToast,
});

const settingsCtrl = createSettingsController({
  engine, haptics, getSave: () => save, setSave: (next) => { save = next; },
  isMenuOpen: () => menuOpen, isRunInProgress,
  setHasStartedRun: (started) => { hasStartedRun = started; },
  markCanvasDirty,
  notifyStorageWrite, openModal, closeModal,
  syncIosLotOverlay, syncStageMetrics, syncHud,
  syncMenuScreen: menuCtrl.syncMenuScreen,
  openMenuScreen: menuCtrl.openMenuScreen,
  openFeedbackModal: utilityCtrl.openFeedbackModal,
  resetRunUiState: winCtrl.resetRunUiState,
  showToast,
});

function anyModalOpen(): boolean {
  return (
    !winCtrl.modalWin.hidden ||
    !winCtrl.modalGridlock.hidden ||
    !utilityCtrl.modalLevels.hidden ||
    !utilityCtrl.modalPhoto.hidden ||
    !scoresCtrl.modalScores.hidden ||
    !settingsCtrl.modalSettings.hidden ||
    !utilityCtrl.modalFeedback.hidden
  );
}

function resizeCanvas(): void {
  const rect = stageWrap.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  cssW = rect.width;
  cssH = rect.height;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  syncStageMetrics();
}

const ro = new ResizeObserver(resizeCanvas);
ro.observe(stageWrap);
resizeCanvas();

if ('fonts' in document && document.fonts?.ready) {
  void document.fonts.ready.then(() => {
    markCanvasDirty();
  });
}

function handleStageTap(clientX: number, clientY: number): void {
  if (menuOpen || anyModalOpen()) return;
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;

  if (renderer.hitTestExtraSlotPill(x, y)) {
    if (engine.useExtraSlot()) {
      showToast(`Expanded road to ${engine.maxRoadSlots} vehicles (-${SCORE_PENALTIES.extraSlot} score)`);
      persistActiveRun();
      markCanvasDirty();
      syncHud();
    }
    return;
  }

  const bus = renderer.hitTestParkedBus(engine, x, y);
  if (!bus) return;
  const res = engine.tapBus(bus.id);
  markCanvasDirty();
  if (res.ok) persistActiveRun();
  else if (res.reason === 'road_full') showToast('Road is full');
  else if (res.reason === 'blocked') showToast('Path blocked by another vehicle');
  syncHud();
}

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!utilityCtrl.modalFeedback.hidden) closeModal(utilityCtrl.modalFeedback);
  else if (!utilityCtrl.modalPhoto.hidden) closeModal(utilityCtrl.modalPhoto);
  else if (!settingsCtrl.modalSettings.hidden) closeModal(settingsCtrl.modalSettings);
  else if (!scoresCtrl.modalScores.hidden) closeModal(scoresCtrl.modalScores);
  else if (!utilityCtrl.modalLevels.hidden) closeModal(utilityCtrl.modalLevels);
});

btnMenu.addEventListener('click', () => { haptics.tapClick(); menuCtrl.openMenuScreen(); });
btnLevels.addEventListener('click', utilityCtrl.openLevelsModal);
btnRestart.addEventListener('click', () => {
  winCtrl.resetRunUiState();
  clearRunState();
  engine.loadLevel(engine.level, { ironman: Boolean(save.ironmanMode) });
  syncStageMetrics();
  haptics.tapClick();
  syncHud();
});

for (const btn of [menuCtrl.btnMenuPlay, menuCtrl.btnMenuDaily, btnUndo, btnLift, btnSlot, btnShuffle]) {
  attachIosButtonSwitchOverlay(btn);
}

btnUndo.addEventListener('click', () => {
  if (engine.undo()) { persistActiveRun(); markCanvasDirty(); syncHud(); }
});
btnLift.addEventListener('click', () => { engine.toggleLiftMode(); markCanvasDirty(); syncHud(); });
btnSlot.addEventListener('click', () => {
  if (engine.useExtraSlot()) {
    showToast(`Expanded road to ${engine.maxRoadSlots} vehicles (-${SCORE_PENALTIES.extraSlot} score)`);
    persistActiveRun(); markCanvasDirty(); syncHud();
  }
});
btnShuffle.addEventListener('click', () => {
  if (engine.useShuffle()) {
    showToast('Vehicles shuffled');
    persistActiveRun(); markCanvasDirty(); syncHud();
  }
});

let lastPct = -1;
let lastWraps = -1;
let lastCombo = -1;
let lastStatus = engine.status;
let lastSpeedState = '';
let lastAutosaveMs = performance.now();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { releaseSpeedUp(); persistActiveRun(); }
});
window.addEventListener('pagehide', persistActiveRun);
window.addEventListener('beforeunload', persistActiveRun);

function frame(now: number): boolean {
  const dt = (now - lastTs) / 1000;
  lastTs = now;
  inFrame = true;
  try {
    if (!menuOpen && !anyModalOpen()) {
      engine.update(dt, now);
      renderer.render(ctx!, cssW, cssH, dpr, engine, now, { colorblindMarks: Boolean(save.colorblindMarks) });
      canvasDirty = false;

      const pct = engine.getClearedPercent();
      const speedState = `${engine.getSpeedMultiplier()}|${engine.manualSpeedUp ? 1 : 0}|${engine.isAutoSpeedUpActive() ? 1 : 0}`;
      if (speedState !== lastSpeedState) { lastSpeedState = speedState; syncSpeedButton(); }
      if (
        pct !== lastPct || engine.roadWraps !== lastWraps || engine.combo !== lastCombo ||
        engine.status !== lastStatus || (engine.isBoardCleared() && !winCtrl.isWinRecorded())
      ) {
        lastPct = pct; lastWraps = engine.roadWraps; lastCombo = engine.combo; lastStatus = engine.status;
        syncHud();
      }
      if (
        engine.status === 'playing' &&
        (engine.moves > 0 || engine.getAssistCount() > 0) &&
        now - lastAutosaveMs >= 4000
      ) {
        lastAutosaveMs = now;
        persistActiveRun();
      }
    } else if (isWinFxModalOnly()) {
      engine.stepWinFx(dt);
      renderer.render(ctx!, cssW, cssH, dpr, engine, now, { colorblindMarks: Boolean(save.colorblindMarks) });
      canvasDirty = false;
    } else if (canvasDirty) {
      renderer.render(ctx!, cssW, cssH, dpr, engine, now, { colorblindMarks: Boolean(save.colorblindMarks) });
      canvasDirty = false;
    }
  } finally {
    inFrame = false;
  }
  return (!menuOpen && !anyModalOpen()) || isWinFxModalOnly() || canvasDirty;
}

settingsCtrl.syncSettingsUi();
syncHud();
menuCtrl.syncMenuScreen();

window.__sandTest = {
  getStageInfo: () => {
    const layout = renderer.getLayout();
    let firstUnblockedBusPos: { x: number; y: number } | null = null;
    if (!menuOpen && !anyModalOpen() && layout && engine.parkedBuses.length > 0) {
      const { cols, rows } = engine.level.config;
      const grid = buildOccupancyGrid(engine.parkedBuses, cols, rows);
      const unblocked = engine.parkedBuses.filter((b) => isRayClearInGrid(b, grid, cols, rows));
      const targetBus =
        unblocked.find((b) => engine.sand.hasReachableColor(b.color)) ?? unblocked[0] ?? null;
      if (targetBus) {
        const rect = canvas.getBoundingClientRect();
        const vertical = targetBus.dir === 'N' || targetBus.dir === 'S';
        firstUnblockedBusPos = {
          x:
            rect.left +
            layout.lotGridOrigin.x +
            (targetBus.x + (vertical ? 0.5 : targetBus.length * 0.5)) * layout.cellSize,
          y:
            rect.top +
            layout.lotGridOrigin.y +
            (targetBus.y + (vertical ? targetBus.length * 0.5 : 0.5)) * layout.cellSize,
        };
      }
    }
    return {
      lotIntroTimer: engine.lotIntroTimer,
      clearedPercent: engine.getClearedPercent(),
      roadVehicleCount: engine.roadVehicles.length,
      firstUnblockedBusPos,
    };
  },
};
void (async () => {
  const [idbSave, idbRun] = await Promise.all([
    hydrateSaveFromIdb(), hydrateRunFromIdb(),
  ]);
  let changed = false;
  if (idbSave) {
    const merged = mergeSaveData(save, idbSave);
    if (hasSaveChanged(save, merged)) {
      save = merged; writeSaveData(save);
      settingsCtrl.syncSettingsUi();
      changed = true;
    }
  }
  if (!hasStartedRun && engine.moves === 0 && engine.getClearedPercent() === 0 && idbRun) {
    engine.loadLevel(getLevel(idbRun.levelId), { ironman: Boolean(save.ironmanMode) });
    if (engine.restoreRunState(idbRun)) {
      syncStageMetrics();
      hasStartedRun = true;
      changed = true;
    } else {
      clearRunState();
      engine.loadLevel(getLevel(save.currentLevelId ?? save.highestUnlocked), { ironman: Boolean(save.ironmanMode) });
      syncStageMetrics();
      changed = true;
    }
  } else if (changed && !hasStartedRun && engine.moves === 0 && engine.getClearedPercent() === 0) {
    engine.loadLevel(getLevel(save.currentLevelId ?? save.highestUnlocked), { ironman: Boolean(save.ironmanMode) });
    syncStageMetrics();
  }
  if (changed) { syncHud(); menuCtrl.syncMenuScreen(); }
})();
scheduleFrame();
