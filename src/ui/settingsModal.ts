import type { GameEngine } from '../game/engine';
import type { HapticsEngine } from '../game/haptics';
import { getLevel } from '../game/levels';
import type { SaveData } from '../game/types';
import { copyText, el } from './domHelpers';
import {
  isLeaderboardConfigured,
  updateLeaderboardName,
  validateDisplayNameClient,
} from './leaderboard';
import {
  decodeSaveCode,
  encodeSaveCode,
  mergeSaveData,
  peekDisplayName,
  resetSaveData,
  writeSaveData,
} from './storage';

export interface SettingsControllerDeps {
  engine: GameEngine;
  haptics: HapticsEngine;
  getSave: () => SaveData;
  setSave: (next: SaveData) => void;
  isMenuOpen: () => boolean;
  isRunInProgress: () => boolean;
  setHasStartedRun: (started: boolean) => void;
  markCanvasDirty: () => void;
  notifyStorageWrite: (ok: boolean) => void;
  openModal: (modal: HTMLElement) => void;
  closeModal: (modal: HTMLElement) => void;
  syncIosLotOverlay: () => void;
  syncStageMetrics: () => void;
  syncHud: () => void;
  syncMenuScreen: () => void;
  openMenuScreen: () => void;
  openFeedbackModal: () => void;
  cancelPendingWinSubmission: () => void;
  resetRunUiState: () => void;
  showToast: (msg: string) => void;
}

export function createSettingsController(deps: SettingsControllerDeps) {
  const modalSettings = el('modal-settings');
  const btnCloseSettings = el<HTMLButtonElement>('btn-close-settings');
  const swHaptics = el<HTMLButtonElement>('sw-haptics');
  const swIosHaptics = el<HTMLButtonElement>('sw-ios-haptics');
  const lblTestIosHaptic = el<HTMLLabelElement>('lbl-test-ios-haptic');
  const btnTestIosHaptic = el<HTMLInputElement>('btn-test-ios-haptic');
  const swReducedMotion = el<HTMLButtonElement>('sw-reduced-motion');
  const swColorblind = el<HTMLButtonElement>('sw-colorblind');
  const swIronman = el<HTMLButtonElement>('sw-ironman');
  const inputLbHandle = el<HTMLInputElement>('input-lb-handle');
  const btnSaveHandle = el<HTMLButtonElement>('btn-save-handle');
  const handleFeedback = el('handle-feedback');
  const btnResetRequest = el<HTMLButtonElement>('btn-reset-request');
  const resetConfirmRow = el('reset-confirm-row');
  const btnResetCancel = el<HTMLButtonElement>('btn-reset-cancel');
  const btnResetConfirm = el<HTMLButtonElement>('btn-reset-confirm');
  const btnCopySaveCode = el<HTMLButtonElement>('btn-copy-save-code');
  const inputSaveCode = el<HTMLInputElement>('input-save-code');
  const btnLoadSaveCode = el<HTMLButtonElement>('btn-load-save-code');
  const btnSettingsFeedback = el<HTMLButtonElement>('btn-settings-feedback');

  let handlePreviewSeq = 0;

  function syncSettingsUi(): void {
    const save = deps.getSave();
    swHaptics.setAttribute('aria-checked', String(save.hapticsEnabled));
    swIosHaptics.setAttribute('aria-checked', String(save.iosHapticsEnabled));
    swReducedMotion.setAttribute('aria-checked', String(save.reducedMotion));
    swColorblind.setAttribute('aria-checked', String(Boolean(save.colorblindMarks)));
    swIronman.setAttribute('aria-checked', String(Boolean(save.ironmanMode)));

    if (document.activeElement !== inputLbHandle) {
      const customName = save.playerDisplayName?.trim() ?? '';
      inputLbHandle.value = customName;
      const seq = ++handlePreviewSeq;
      if (!customName) {
        void peekDisplayName(save).then((preview) => {
          if (seq !== handlePreviewSeq) return;
          if (document.activeElement === inputLbHandle) return;
          if (deps.getSave().playerDisplayName?.trim()) return;
          inputLbHandle.value = preview;
        });
      }
    }

    deps.haptics.setEnabled(save.hapticsEnabled);
    deps.haptics.setIosExperimentalEnabled(save.iosHapticsEnabled);
    const testEnabled = deps.haptics.canTestTapHaptic();
    btnTestIosHaptic.disabled = !testEnabled;
    lblTestIosHaptic.classList.toggle('is-disabled', !testEnabled);
    deps.engine.reducedMotion = save.reducedMotion;
    deps.markCanvasDirty();
    deps.syncIosLotOverlay();
  }

  function openSettingsModal(): void {
    resetConfirmRow.hidden = true;
    btnResetRequest.hidden = false;
    handleFeedback.textContent = '';
    handleFeedback.className = 'handle-feedback';
    syncSettingsUi();
    deps.openModal(modalSettings);
  }

  btnCloseSettings.addEventListener('click', () => {
    deps.closeModal(modalSettings);
  });
  modalSettings.addEventListener('click', (e) => {
    if (e.target === modalSettings) deps.closeModal(modalSettings);
  });

  btnSettingsFeedback.addEventListener('click', () => {
    deps.closeModal(modalSettings);
    deps.openFeedbackModal();
  });

  swHaptics.addEventListener('click', () => {
    const save = deps.getSave();
    save.hapticsEnabled = !save.hapticsEnabled;
    writeSaveData(save);
    syncSettingsUi();
    if (save.hapticsEnabled) deps.haptics.tapClick();
  });

  swIosHaptics.addEventListener('click', () => {
    const save = deps.getSave();
    save.iosHapticsEnabled = !save.iosHapticsEnabled;
    writeSaveData(save);
    syncSettingsUi();
    if (save.hapticsEnabled && save.iosHapticsEnabled) deps.haptics.tapClick();
  });

  btnTestIosHaptic.addEventListener('change', () => {
    if (btnTestIosHaptic.disabled || !deps.haptics.canTestTapHaptic()) return;
    deps.haptics.clearPendingIosClickTap();
    if (deps.haptics.isSupported() || !deps.haptics.isLikelyIosTouch()) {
      deps.haptics.tapClick();
    }
    deps.showToast('Tap haptic sent');
  });

  swReducedMotion.addEventListener('click', () => {
    const save = deps.getSave();
    save.reducedMotion = !save.reducedMotion;
    writeSaveData(save);
    syncSettingsUi();
  });

  swColorblind.addEventListener('click', () => {
    const save = deps.getSave();
    save.colorblindMarks = !save.colorblindMarks;
    writeSaveData(save);
    syncSettingsUi();
    if (deps.isMenuOpen()) deps.syncMenuScreen();
    deps.showToast(save.colorblindMarks ? 'Colorblind marks enabled' : 'Colorblind marks disabled');
  });

  swIronman.addEventListener('click', () => {
    const save = deps.getSave();
    save.ironmanMode = !save.ironmanMode;
    writeSaveData(save);
    if (deps.engine.moves === 0 && deps.engine.getClearedPercent() === 0) {
      deps.engine.loadLevel(deps.engine.level, { ironman: Boolean(save.ironmanMode) });
      deps.syncStageMetrics();
      deps.showToast(save.ironmanMode ? 'Ironman active on this stage' : 'Standard mode restored');
    } else {
      deps.showToast(
        save.ironmanMode
          ? 'Ironman will apply on next stage or restart'
          : 'Standard mode will apply on next stage or restart'
      );
    }
    syncSettingsUi();
    deps.syncHud();
  });

  btnSaveHandle.addEventListener('click', async () => {
    const save = deps.getSave();
    const checked = validateDisplayNameClient(inputLbHandle.value);
    if (!checked.ok) {
      handleFeedback.textContent = checked.error;
      handleFeedback.className = 'handle-feedback is-error';
      return;
    }
    save.playerDisplayName = checked.displayName;
    inputLbHandle.value = checked.displayName;
    deps.notifyStorageWrite(writeSaveData(save));

    if (!isLeaderboardConfigured()) {
      handleFeedback.textContent = 'Handle saved locally (global board not connected).';
      handleFeedback.className = 'handle-feedback is-ok';
      return;
    }

    btnSaveHandle.disabled = true;
    handleFeedback.textContent = 'Updating...';
    handleFeedback.className = 'handle-feedback';
    const res = await updateLeaderboardName(checked.displayName);
    btnSaveHandle.disabled = false;

    if (res.ok) {
      const count = res.updatedRows ?? 0;
      handleFeedback.textContent =
        count > 0 ? `Updated handle on ${count} score${count === 1 ? '' : 's'}.` : 'Handle saved.';
      handleFeedback.className = 'handle-feedback is-ok';
      deps.haptics.tapClick();
    } else if (res.errorKind === 'invalid') {
      handleFeedback.textContent = res.error ?? 'Handle not allowed.';
      handleFeedback.className = 'handle-feedback is-error';
    } else if (res.errorKind === 'rate_limited') {
      handleFeedback.textContent = 'Saved locally — try syncing again shortly.';
      handleFeedback.className = 'handle-feedback is-error';
    } else {
      handleFeedback.textContent = 'Saved locally — offline right now.';
      handleFeedback.className = 'handle-feedback';
    }
  });

  btnCopySaveCode.addEventListener('click', async () => {
    const code = encodeSaveCode(deps.getSave());
    if (await copyText(code)) {
      deps.haptics.tapClick();
      deps.showToast('Save code copied');
      return;
    }
    inputSaveCode.value = code;
    btnLoadSaveCode.disabled = false;
    inputSaveCode.focus();
    inputSaveCode.select();
    deps.showToast('Copy save code from field below');
  });

  inputSaveCode.addEventListener('input', () => {
    btnLoadSaveCode.disabled = inputSaveCode.value.trim().length === 0;
  });

  btnLoadSaveCode.addEventListener('click', () => {
    const decoded = decodeSaveCode(inputSaveCode.value);
    if (!decoded) {
      deps.showToast('Invalid save code');
      return;
    }
    const merged = mergeSaveData(deps.getSave(), decoded);
    deps.setSave(merged);
    deps.notifyStorageWrite(writeSaveData(merged));
    inputSaveCode.value = '';
    btnLoadSaveCode.disabled = true;
    syncSettingsUi();
    deps.cancelPendingWinSubmission();
    if (
      !deps.isRunInProgress() &&
      deps.engine.moves === 0 &&
      deps.engine.getClearedPercent() === 0 &&
      !deps.engine.level.isCustom
    ) {
      deps.resetRunUiState();
      deps.setHasStartedRun(false);
      deps.engine.loadLevel(getLevel(merged.currentLevelId ?? merged.highestUnlocked), {
        ironman: Boolean(merged.ironmanMode),
      });
      deps.syncStageMetrics();
    }
    deps.syncHud();
    deps.syncMenuScreen();
    deps.haptics.tapClick();
    deps.showToast(`Loaded progress up to Level ${merged.highestUnlocked}`);
  });

  btnResetRequest.addEventListener('click', () => {
    btnResetRequest.hidden = true;
    resetConfirmRow.hidden = false;
  });

  btnResetCancel.addEventListener('click', () => {
    resetConfirmRow.hidden = true;
    btnResetRequest.hidden = false;
  });

  btnResetConfirm.addEventListener('click', () => {
    const fresh = resetSaveData();
    deps.setSave(fresh);
    deps.resetRunUiState();
    deps.setHasStartedRun(false);
    syncSettingsUi();
    deps.engine.loadLevel(getLevel(1), { ironman: Boolean(fresh.ironmanMode) });
    deps.syncStageMetrics();
    deps.syncHud();
    deps.closeModal(modalSettings);
    deps.openMenuScreen();
    deps.showToast('Progress reset');
  });

  return {
    modalSettings,
    syncSettingsUi,
    openSettingsModal,
  };
}
