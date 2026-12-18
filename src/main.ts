import './styles.css';
import { GameEngine } from './game/engine';
import { HapticsEngine } from './game/haptics';
import { CAMPAIGN_LEVEL_COUNT, getLevel, listCampaignMeta } from './game/levels';
import { imageDataToSandLevel, type PhotoDifficulty } from './game/photoToLevel';
import {
  computeStageExitPads,
  computeStageLayout,
  GameRenderer,
  renderSandPreview,
} from './game/renderer';
import type { LevelDef, SaveData } from './game/types';
import { ICONS } from './ui/icons';
import {
  buildFeedbackPayload,
  buildGitHubIssueUrl,
  FEEDBACK_MAX_LENGTH,
  type FeedbackCategory,
  formatFeedbackText,
  loadFeedbackHistory,
  saveFeedbackHistory,
  submitFeedback,
} from './ui/feedback';
import {
  clearRunState,
  decodeSaveCode,
  detectInAppBrowser,
  encodeSaveCode,
  hydrateRunFromIdb,
  hydrateSaveFromIdb,
  isLocalStorageAvailable,
  loadRunState,
  loadSaveData,
  mergeSaveData,
  requestPersistentStorage,
  resetSaveData,
  saveRunState,
  writeSaveData,
} from './ui/storage';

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
const engine = new GameEngine(getLevel(initialLevelId), haptics);
engine.reducedMotion = save.reducedMotion;
const renderer = new GameRenderer();

const app = document.getElementById('app');
if (!app) throw new Error('Missing #app root');

app.innerHTML = `
  <div class="phone-shell">
    <header class="top-bar">
      <div class="top-left">
        <button type="button" class="icon-btn" id="btn-menu" aria-label="Menu" title="Menu">
          ${ICONS.menu}
        </button>
        <button type="button" class="level-trigger" id="btn-levels" aria-label="Select level">
          <span class="level-label" id="hud-level-label">Level 1 · Sunset Bands</span>
          ${ICONS.chevronDown}
        </button>
      </div>
      <div class="top-right">
        <div class="progress-pill" id="hud-pct">0%</div>
        <button type="button" class="icon-btn" id="btn-haptics" aria-label="Toggle haptics" aria-pressed="${String(save.hapticsEnabled)}" title="Haptics">
          ${save.hapticsEnabled ? ICONS.hapticsOn : ICONS.hapticsOff}
        </button>
        <button type="button" class="icon-btn" id="btn-restart" aria-label="Restart level" title="Restart">
          ${ICONS.restart}
        </button>
      </div>
    </header>

    <div class="toast-hint" id="toast-hint"></div>

    <main class="stage-wrap" id="stage-wrap">
      <canvas class="stage-canvas" id="stage-canvas"></canvas>
    </main>

    <footer class="booster-bar">
      <button type="button" class="booster-btn" id="btn-undo">
        <span class="booster-count" id="count-undo">0</span>
        ${ICONS.undo}
        <span class="booster-name">Undo</span>
      </button>
      <button type="button" class="booster-btn" id="btn-lift">
        <span class="booster-count" id="count-lift">2</span>
        ${ICONS.lift}
        <span class="booster-name">Lift</span>
      </button>
      <button type="button" class="booster-btn" id="btn-slot">
        <span class="booster-count" id="count-slot">2</span>
        ${ICONS.plusSlot}
        <span class="booster-name">+1 Slot</span>
      </button>
      <button type="button" class="booster-btn" id="btn-shuffle">
        <span class="booster-count" id="count-shuffle">2</span>
        ${ICONS.shuffle}
        <span class="booster-name">Shuffle</span>
      </button>
    </footer>

    <!-- Sunlit Home Menu Screen -->
    <section class="menu-screen" id="screen-menu" aria-label="Main menu">
      <div class="menu-top">
        <div class="menu-brand">
          <h1 class="menu-title">Vague Sand Pic Vehicle Game</h1>
          <p class="menu-tagline">Falling-sand traffic puzzle</p>
        </div>
        <div class="menu-progress-chip" id="menu-progress-chip">0 / ${CAMPAIGN_LEVEL_COUNT}</div>
      </div>

      <div class="storage-notice" id="storage-notice" hidden>
        <span class="storage-notice-text" id="storage-notice-text"></span>
        <button type="button" class="storage-notice-close" id="btn-close-notice" aria-label="Dismiss notice">
          ${ICONS.close}
        </button>
      </div>

      <div class="menu-stage-card">
        <div class="menu-stage-meta">
          <span class="menu-stage-name" id="menu-stage-name">Level 1 · Sunset Bands</span>
          <span class="menu-stage-badge" id="menu-stage-badge">Ready</span>
        </div>
        <div class="menu-preview-frame">
          <canvas class="menu-preview-canvas" id="menu-preview-canvas"></canvas>
        </div>
      </div>

      <div class="menu-actions">
        <button type="button" class="menu-primary-btn" id="btn-menu-play">Start level 1</button>
        <div class="menu-grid-row">
          <button type="button" class="menu-tile-btn" id="btn-menu-levels">
            ${ICONS.grid}
            <span>Levels</span>
          </button>
          <button type="button" class="menu-tile-btn" id="btn-menu-photo">
            ${ICONS.photo}
            <span>Photo puzzle</span>
          </button>
        </div>
        <div class="menu-grid-row">
          <button type="button" class="menu-tile-btn" id="btn-menu-scores">
            ${ICONS.scores}
            <span>Scores</span>
          </button>
          <button type="button" class="menu-tile-btn" id="btn-menu-settings">
            ${ICONS.settings}
            <span>Settings</span>
          </button>
        </div>
        <button type="button" class="menu-feedback-btn" id="btn-menu-feedback">
          ${ICONS.feedback}
          <span>Send feedback or report issue</span>
        </button>
        <button type="button" class="menu-exit-btn" id="btn-menu-exit" hidden>
          ${ICONS.exit}
          <span>Exit current run</span>
        </button>
      </div>

      <div class="menu-footer">Free to play · Zero ads · Offline ready</div>
    </section>

    <!-- Win Modal -->
    <div class="modal-backdrop is-centered" id="modal-win" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="win-title">
        <div class="modal-header">
          <h2 class="modal-title" id="win-title">Level cleared</h2>
        </div>
        <p class="modal-subtitle" id="win-subtitle">Sunset Bands</p>
        <div class="win-score-card">
          <div class="win-score-main">
            <span class="win-score-label">Stage score</span>
            <div class="win-score-row">
              <span class="win-score-num" id="win-score-val">100</span>
              <span class="perfect-pill" id="win-perfect-pill">Perfect</span>
            </div>
          </div>
          <span class="win-score-note" id="win-score-note">0 extra slots added</span>
        </div>
        <div class="stats-row">
          <div class="stat-box">
            <span class="stat-label">Dispatches</span>
            <span class="stat-value" id="win-moves">0</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Time</span>
            <span class="stat-value" id="win-time">0s</span>
          </div>
        </div>
        <div class="btn-row">
          <button type="button" class="btn-primary" id="btn-next-level">Next level</button>
          <button type="button" class="btn-secondary" id="btn-replay-win">Replay level</button>
          <button type="button" class="btn-secondary" id="btn-win-menu">Back to menu</button>
        </div>
      </div>
    </div>

    <!-- Gridlock Modal -->
    <div class="modal-backdrop is-centered" id="modal-gridlock" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="lock-title">
        <div class="modal-header">
          <h2 class="modal-title" id="lock-title">Road is full</h2>
        </div>
        <p class="modal-subtitle">No vehicle on the road matches the bottom sand layer. Step back or add a road slot to keep going.</p>
        <div class="btn-row">
          <button type="button" class="btn-primary" id="btn-lock-undo">Undo last move</button>
          <button type="button" class="btn-secondary" id="btn-lock-slot">Add free road slot</button>
          <button type="button" class="btn-secondary" id="btn-lock-restart">Restart level</button>
          <button type="button" class="btn-secondary" id="btn-lock-menu">Exit to menu</button>
        </div>
      </div>
    </div>

    <!-- Levels Modal -->
    <div class="modal-backdrop" id="modal-levels" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="levels-title">
        <div class="modal-header">
          <h2 class="modal-title" id="levels-title">Levels</h2>
          <button type="button" class="icon-btn" id="btn-close-levels" aria-label="Close">
            ${ICONS.close}
          </button>
        </div>
        <p class="modal-subtitle" id="levels-subtitle">Cleared 0 of ${CAMPAIGN_LEVEL_COUNT} stages. Every stage is winnable without boosters.</p>
        <div class="chapter-list" id="level-grid"></div>
        <button type="button" class="btn-secondary" id="btn-endless-next">Play endless mosaic</button>
      </div>
    </div>

    <!-- Scores Modal -->
    <div class="modal-backdrop" id="modal-scores" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="scores-title">
        <div class="modal-header">
          <h2 class="modal-title" id="scores-title">Scores</h2>
          <button type="button" class="icon-btn" id="btn-close-scores" aria-label="Close">
            ${ICONS.close}
          </button>
        </div>
        <p class="modal-subtitle" id="scores-subtitle" hidden></p>
        <div class="stats-row">
          <div class="stat-box">
            <span class="stat-label">Campaign cleared</span>
            <span class="stat-value" id="score-campaign">0 / ${CAMPAIGN_LEVEL_COUNT}</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Perfect clears</span>
            <span class="stat-value" id="score-perfect">0</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Total score</span>
            <span class="stat-value" id="score-total-pts">0</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Fastest clear</span>
            <span class="stat-value" id="score-fastest">—</span>
          </div>
        </div>
        <div class="scores-list" id="scores-list"></div>
      </div>
    </div>

    <!-- Settings Modal -->
    <div class="modal-backdrop" id="modal-settings" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div class="modal-header">
          <h2 class="modal-title" id="settings-title">Settings</h2>
          <button type="button" class="icon-btn" id="btn-close-settings" aria-label="Close">
            ${ICONS.close}
          </button>
        </div>
        <div class="settings-list">
          <div class="setting-row">
            <div class="setting-copy">
              <span class="setting-label">Vibration haptics</span>
              <span class="setting-desc">Tactile pulses on taps, sand drain, and clears</span>
            </div>
            <button type="button" class="switch-btn" id="sw-haptics" role="switch" aria-checked="true" aria-label="Toggle vibration haptics">
              <span class="switch-thumb"></span>
            </button>
          </div>

          <div class="setting-row">
            <div class="setting-copy">
              <div class="setting-label-row">
                <span class="setting-label">iOS tap haptics</span>
                <span class="setting-tag">Experimental</span>
              </div>
              <span class="setting-desc">Safari 18+ switch feedback on iPhone where Vibration API is unavailable</span>
            </div>
            <button type="button" class="switch-btn" id="sw-ios-haptics" role="switch" aria-checked="true" aria-label="Toggle experimental iOS tap haptics">
              <span class="switch-thumb"></span>
            </button>
          </div>

          <div class="setting-row">
            <div class="setting-copy">
              <span class="setting-label">Reduced motion</span>
              <span class="setting-desc">Calms confetti, exhaust puffs, and shuffle waves</span>
            </div>
            <button type="button" class="switch-btn" id="sw-reduced-motion" role="switch" aria-checked="false" aria-label="Toggle reduced motion">
              <span class="switch-thumb"></span>
            </button>
          </div>
        </div>

        <div class="save-transfer-card">
          <div class="save-transfer-head">
            <span class="setting-label">Save &amp; transfer</span>
            <span class="setting-desc">Move progress between browsers or Home Screen</span>
          </div>
          <button type="button" class="btn-secondary" id="btn-copy-save-code">Copy save code</button>
          <div class="save-code-row">
            <input
              type="text"
              class="save-code-input"
              id="input-save-code"
              placeholder="Paste SAND1-... code"
              aria-label="Paste save code"
              autocomplete="off"
              spellcheck="false"
            />
            <button type="button" class="btn-primary save-code-load-btn" id="btn-load-save-code" disabled>Load</button>
          </div>
        </div>

        <button type="button" class="btn-secondary" id="btn-settings-feedback">Send feedback or report issue</button>
        <button type="button" class="btn-danger" id="btn-reset-request">Reset saved progress</button>
        <div class="reset-confirm-row" id="reset-confirm-row" hidden>
          <button type="button" class="btn-secondary" id="btn-reset-cancel">Cancel</button>
          <button type="button" class="btn-danger" id="btn-reset-confirm">Confirm reset</button>
        </div>
      </div>
    </div>

    <!-- Photo Mode Modal -->
    <div class="modal-backdrop" id="modal-photo" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="photo-title">
        <div class="modal-header">
          <h2 class="modal-title" id="photo-title">Photo puzzle</h2>
          <button type="button" class="icon-btn" id="btn-close-photo" aria-label="Close">
            ${ICONS.close}
          </button>
        </div>
        <p class="modal-subtitle">Turn any picture from your phone into a solvable falling-sand stage.</p>
        <input type="file" accept="image/*" id="photo-file-input" class="file-input-hidden" />
        <button type="button" class="btn-secondary" id="btn-pick-photo">Choose image</button>
        <div class="photo-controls">
          <div class="segmented" id="photo-color-seg">
            <button type="button" class="seg-btn" data-colors="4">4 colors</button>
            <button type="button" class="seg-btn is-active" data-colors="5">5 colors</button>
            <button type="button" class="seg-btn" data-colors="6">6 colors</button>
          </div>
          <div class="segmented" id="photo-diff-seg">
            <button type="button" class="seg-btn" data-diff="casual">Casual</button>
            <button type="button" class="seg-btn is-active" data-diff="standard">Standard</button>
            <button type="button" class="seg-btn" data-diff="tricky">Tricky</button>
          </div>
          <div class="photo-preview-box" id="photo-preview-box">
            <span>Select a photo to preview sand grains</span>
          </div>
        </div>
        <button type="button" class="btn-primary" id="btn-play-photo" disabled>Play custom level</button>
      </div>
    </div>

    <!-- Feedback Modal -->
    <div class="modal-backdrop" id="modal-feedback" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="feedback-title">
        <div class="modal-header">
          <h2 class="modal-title" id="feedback-title">Feedback</h2>
          <button type="button" class="icon-btn" id="btn-close-feedback" aria-label="Close">
            ${ICONS.close}
          </button>
        </div>
        <p class="modal-subtitle">Share an idea, level tweak, or bug. Stage details are included automatically.</p>
        <div class="feedback-form">
          <div class="segmented" id="feedback-cat-seg">
            <button type="button" class="seg-btn is-active" data-cat="idea">Idea</button>
            <button type="button" class="seg-btn" data-cat="bug">Bug</button>
            <button type="button" class="seg-btn" data-cat="level">Level issue</button>
          </div>
          <textarea
            id="feedback-textarea"
            class="feedback-textarea"
            maxlength="${FEEDBACK_MAX_LENGTH}"
            placeholder="Describe your idea or what happened..."
          ></textarea>
          <div class="feedback-meta-row">
            <span class="feedback-context-chip" id="feedback-context-chip">Level 1 · 0%</span>
            <span class="feedback-char-count" id="feedback-char-count">0 / ${FEEDBACK_MAX_LENGTH}</span>
          </div>
          <button type="button" class="btn-primary" id="btn-feedback-send" disabled>Send feedback</button>
          <div class="feedback-fallback-row">
            <button type="button" class="btn-secondary" id="btn-feedback-copy" disabled>Copy report</button>
            <button type="button" class="btn-secondary" id="btn-feedback-github" disabled>GitHub issue</button>
          </div>
        </div>
        <div class="feedback-history" id="feedback-history" hidden>
          <span class="feedback-history-title">Recently sent on this device</span>
          <div id="feedback-history-list"></div>
        </div>
      </div>
    </div>
  </div>
`;

const canvas = document.getElementById('stage-canvas') as HTMLCanvasElement;
const stageWrap = document.getElementById('stage-wrap') as HTMLElement;
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('2D canvas unavailable');

const hudLevelLabel = document.getElementById('hud-level-label') as HTMLElement;
const hudPct = document.getElementById('hud-pct') as HTMLElement;
const toastEl = document.getElementById('toast-hint') as HTMLElement;

const btnMenu = document.getElementById('btn-menu') as HTMLButtonElement;
const btnLevels = document.getElementById('btn-levels') as HTMLButtonElement;
const btnHaptics = document.getElementById('btn-haptics') as HTMLButtonElement;
const btnRestart = document.getElementById('btn-restart') as HTMLButtonElement;

const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
const btnLift = document.getElementById('btn-lift') as HTMLButtonElement;
const btnSlot = document.getElementById('btn-slot') as HTMLButtonElement;
const btnShuffle = document.getElementById('btn-shuffle') as HTMLButtonElement;

const countUndo = document.getElementById('count-undo') as HTMLElement;
const countLift = document.getElementById('count-lift') as HTMLElement;
const countSlot = document.getElementById('count-slot') as HTMLElement;
const countShuffle = document.getElementById('count-shuffle') as HTMLElement;

// Home Menu elements
const screenMenu = document.getElementById('screen-menu') as HTMLElement;
const storageNotice = document.getElementById('storage-notice') as HTMLElement;
const storageNoticeText = document.getElementById('storage-notice-text') as HTMLElement;
const btnCloseNotice = document.getElementById('btn-close-notice') as HTMLButtonElement;
const menuProgressChip = document.getElementById('menu-progress-chip') as HTMLElement;
const menuStageName = document.getElementById('menu-stage-name') as HTMLElement;
const menuStageBadge = document.getElementById('menu-stage-badge') as HTMLElement;
const menuPreviewCanvas = document.getElementById('menu-preview-canvas') as HTMLCanvasElement;
const btnMenuPlay = document.getElementById('btn-menu-play') as HTMLButtonElement;
const btnMenuLevels = document.getElementById('btn-menu-levels') as HTMLButtonElement;
const btnMenuPhoto = document.getElementById('btn-menu-photo') as HTMLButtonElement;
const btnMenuScores = document.getElementById('btn-menu-scores') as HTMLButtonElement;
const btnMenuSettings = document.getElementById('btn-menu-settings') as HTMLButtonElement;
const btnMenuFeedback = document.getElementById('btn-menu-feedback') as HTMLButtonElement;
const btnMenuExit = document.getElementById('btn-menu-exit') as HTMLButtonElement;

// Win & Gridlock modals
const modalWin = document.getElementById('modal-win') as HTMLElement;
const winSubtitle = document.getElementById('win-subtitle') as HTMLElement;
const winScoreVal = document.getElementById('win-score-val') as HTMLElement;
const winPerfectPill = document.getElementById('win-perfect-pill') as HTMLElement;
const winScoreNote = document.getElementById('win-score-note') as HTMLElement;
const winMoves = document.getElementById('win-moves') as HTMLElement;
const winTime = document.getElementById('win-time') as HTMLElement;
const btnNextLevel = document.getElementById('btn-next-level') as HTMLButtonElement;
const btnReplayWin = document.getElementById('btn-replay-win') as HTMLButtonElement;
const btnWinMenu = document.getElementById('btn-win-menu') as HTMLButtonElement;

const modalGridlock = document.getElementById('modal-gridlock') as HTMLElement;
const btnLockUndo = document.getElementById('btn-lock-undo') as HTMLButtonElement;
const btnLockSlot = document.getElementById('btn-lock-slot') as HTMLButtonElement;
const btnLockRestart = document.getElementById('btn-lock-restart') as HTMLButtonElement;
const btnLockMenu = document.getElementById('btn-lock-menu') as HTMLButtonElement;

// Levels modal
const modalLevels = document.getElementById('modal-levels') as HTMLElement;
const levelsSubtitle = document.getElementById('levels-subtitle') as HTMLElement;
const levelGrid = document.getElementById('level-grid') as HTMLElement;
const btnCloseLevels = document.getElementById('btn-close-levels') as HTMLButtonElement;
const btnEndlessNext = document.getElementById('btn-endless-next') as HTMLButtonElement;

// Scores modal
const modalScores = document.getElementById('modal-scores') as HTMLElement;
const btnCloseScores = document.getElementById('btn-close-scores') as HTMLButtonElement;
const scoresSubtitle = document.getElementById('scores-subtitle') as HTMLElement;
const scoreCampaign = document.getElementById('score-campaign') as HTMLElement;
const scorePerfect = document.getElementById('score-perfect') as HTMLElement;
const scoreTotalPts = document.getElementById('score-total-pts') as HTMLElement;
const scoreFastest = document.getElementById('score-fastest') as HTMLElement;
const scoresList = document.getElementById('scores-list') as HTMLElement;

// Settings modal
const modalSettings = document.getElementById('modal-settings') as HTMLElement;
const btnCloseSettings = document.getElementById('btn-close-settings') as HTMLButtonElement;
const swHaptics = document.getElementById('sw-haptics') as HTMLButtonElement;
const swIosHaptics = document.getElementById('sw-ios-haptics') as HTMLButtonElement;
const swReducedMotion = document.getElementById('sw-reduced-motion') as HTMLButtonElement;
const btnResetRequest = document.getElementById('btn-reset-request') as HTMLButtonElement;
const resetConfirmRow = document.getElementById('reset-confirm-row') as HTMLElement;
const btnResetCancel = document.getElementById('btn-reset-cancel') as HTMLButtonElement;
const btnResetConfirm = document.getElementById('btn-reset-confirm') as HTMLButtonElement;
const btnCopySaveCode = document.getElementById('btn-copy-save-code') as HTMLButtonElement;
const inputSaveCode = document.getElementById('input-save-code') as HTMLInputElement;
const btnLoadSaveCode = document.getElementById('btn-load-save-code') as HTMLButtonElement;
const btnSettingsFeedback = document.getElementById('btn-settings-feedback') as HTMLButtonElement;

// Feedback modal
const modalFeedback = document.getElementById('modal-feedback') as HTMLElement;
const btnCloseFeedback = document.getElementById('btn-close-feedback') as HTMLButtonElement;
const feedbackTextarea = document.getElementById('feedback-textarea') as HTMLTextAreaElement;
const feedbackContextChip = document.getElementById('feedback-context-chip') as HTMLElement;
const feedbackCharCount = document.getElementById('feedback-char-count') as HTMLElement;
const btnFeedbackSend = document.getElementById('btn-feedback-send') as HTMLButtonElement;
const btnFeedbackCopy = document.getElementById('btn-feedback-copy') as HTMLButtonElement;
const btnFeedbackGithub = document.getElementById('btn-feedback-github') as HTMLButtonElement;
const feedbackHistoryWrap = document.getElementById('feedback-history') as HTMLElement;
const feedbackHistoryList = document.getElementById('feedback-history-list') as HTMLElement;

// Photo modal
const modalPhoto = document.getElementById('modal-photo') as HTMLElement;
const btnClosePhoto = document.getElementById('btn-close-photo') as HTMLButtonElement;
const photoFileInput = document.getElementById('photo-file-input') as HTMLInputElement;
const btnPickPhoto = document.getElementById('btn-pick-photo') as HTMLButtonElement;
const photoPreviewBox = document.getElementById('photo-preview-box') as HTMLElement;
const btnPlayPhoto = document.getElementById('btn-play-photo') as HTMLButtonElement;

let menuOpen = true;
let hasStartedRun = false;
if (initialRun && engine.restoreRunState(initialRun)) {
  hasStartedRun = true;
}

let toastTimer: number | null = null;
function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('is-visible');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, 1500);
}

let storageWarnShown = false;
function notifyStorageWrite(ok: boolean): void {
  if (!ok && !storageWarnShown) {
    storageWarnShown = true;
    showToast('Browser storage blocked — copy Save Code in Settings');
  }
}

requestPersistentStorage();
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

let cssW = 390;
let cssH = 680;
let dpr = Math.min(2, window.devicePixelRatio || 1);

function syncStageMetrics(): void {
  const canAddSlot = engine.canAddExtraSlot();
  const layout = computeStageLayout(
    cssW,
    cssH,
    engine.level.config.cols,
    engine.level.config.rows,
    canAddSlot,
    engine.level.width,
    engine.level.height
  );
  const roadCellNorm = layout.cellSize / Math.max(engine.level.width, layout.sandInner.w);
  const exitPads = computeStageExitPads(
    layout,
    engine.level.config.cols,
    engine.level.config.rows
  );
  engine.setStageMetrics(roadCellNorm, exitPads);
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

let winRecordedForRun = false;

function formatLevelTitle(level: LevelDef): string {
  return level.isCustom ? level.name : `Level ${level.id} · ${level.name}`;
}

function isRunInProgress(): boolean {
  return (
    hasStartedRun &&
    engine.status === 'playing' &&
    (engine.moves > 0 || engine.getClearedPercent() > 0 || Boolean(engine.level.isCustom))
  );
}

function syncMenuScreen(): void {
  screenMenu.hidden = !menuOpen;
  if (!menuOpen) return;

  const clearedCampaign = save.completedLevels.filter(
    (id) => id >= 1 && id <= CAMPAIGN_LEVEL_COUNT
  ).length;
  menuProgressChip.textContent = `${clearedCampaign} / ${CAMPAIGN_LEVEL_COUNT}`;
  menuStageName.textContent = formatLevelTitle(engine.level);

  const inProgress = isRunInProgress();
  const pct = engine.getClearedPercent();
  if (inProgress) {
    menuStageBadge.textContent = `Paused · ${pct}%`;
    menuStageBadge.classList.add('is-paused');
    btnMenuPlay.textContent = engine.level.isCustom
      ? 'Resume custom stage'
      : `Resume level ${engine.level.id}`;
  } else {
    menuStageBadge.textContent =
      save.completedLevels.includes(engine.level.id) && !engine.level.isCustom
        ? 'Cleared'
        : 'Ready';
    menuStageBadge.classList.remove('is-paused');
    btnMenuPlay.textContent =
      save.highestUnlocked > 1 && engine.level.id === save.highestUnlocked
        ? `Continue level ${engine.level.id}`
        : `Start level ${engine.level.id}`;
  }

  btnMenuExit.hidden = !inProgress;

  // Render live mineral sand state onto the Home Menu hero preview card
  renderSandPreview(
    menuPreviewCanvas,
    engine.sand.cells,
    engine.sand.width,
    engine.sand.height,
    engine.level.id * 131 + 17
  );
}

function openMenuScreen(): void {
  persistActiveRun();
  menuOpen = true;
  modalWin.hidden = true;
  modalGridlock.hidden = true;
  syncMenuScreen();
}

function closeMenuAndPlay(): void {
  hasStartedRun = true;
  menuOpen = false;
  screenMenu.hidden = true;
  lastTs = performance.now();
  syncHud();
}

function syncSettingsUi(): void {
  swHaptics.setAttribute('aria-checked', String(save.hapticsEnabled));
  swIosHaptics.setAttribute('aria-checked', String(save.iosHapticsEnabled));
  swReducedMotion.setAttribute('aria-checked', String(save.reducedMotion));

  btnHaptics.setAttribute('aria-pressed', String(save.hapticsEnabled));
  btnHaptics.innerHTML = save.hapticsEnabled ? ICONS.hapticsOn : ICONS.hapticsOff;

  haptics.setEnabled(save.hapticsEnabled);
  haptics.setIosExperimentalEnabled(save.iosHapticsEnabled);
  engine.reducedMotion = save.reducedMotion;
}

function renderScoresModal(): void {
  const clearedCampaign = save.completedLevels.filter(
    (id) => id >= 1 && id <= CAMPAIGN_LEVEL_COUNT
  ).length;
  const perfectCampaign = save.perfectLevels.filter(
    (id) => id >= 1 && id <= CAMPAIGN_LEVEL_COUNT
  ).length;
  const totalScore = Object.values(save.bestScoreByLevel).reduce((sum, v) => sum + v, 0);

  scoreCampaign.textContent = `${clearedCampaign} / ${CAMPAIGN_LEVEL_COUNT}`;
  scorePerfect.textContent = String(perfectCampaign);
  scorePerfect.classList.toggle('is-perfect', perfectCampaign > 0);
  scoreTotalPts.textContent = String(totalScore);

  const times = Object.values(save.bestTimeByLevel).filter((t) => t > 0);
  scoreFastest.textContent = times.length > 0 ? `${Math.min(...times)}s` : '—';

  if (save.highestEndlessCleared > CAMPAIGN_LEVEL_COUNT) {
    scoresSubtitle.textContent = `Best endless mosaic: #${save.highestEndlessCleared} · Total clears: ${save.totalLevelsCleared}`;
    scoresSubtitle.hidden = false;
  } else if (save.totalLevelsCleared > 0) {
    scoresSubtitle.textContent = `Total clears: ${save.totalLevelsCleared}`;
    scoresSubtitle.hidden = false;
  } else {
    scoresSubtitle.hidden = true;
  }

  scoresList.innerHTML = '';
  const metaMap = new Map(listCampaignMeta().map((m) => [m.id, m.name]));
  const recordedIds = Array.from(
    new Set([
      ...save.completedLevels,
      ...Object.keys(save.bestMovesByLevel).map(Number),
      ...Object.keys(save.bestTimeByLevel).map(Number),
      ...Object.keys(save.bestScoreByLevel).map(Number),
    ])
  )
    .filter((id) => Number.isInteger(id) && id >= 1)
    .sort((a, b) => a - b);

  if (recordedIds.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'scores-empty';
    empty.textContent = 'Clear a stage with 0 extra road slots for a 100 Perfect score.';
    scoresList.appendChild(empty);
    return;
  }

  for (const id of recordedIds) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'score-row';
    const name = metaMap.get(id) ?? `Endless Mosaic #${id}`;
    const bestMoves = save.bestMovesByLevel[id];
    const bestTime = save.bestTimeByLevel[id];
    const bestScore = save.bestScoreByLevel[id];
    const isPerfect = save.perfectLevels.includes(id) || (bestScore !== undefined && bestScore >= 100);
    const metricParts: string[] = [];
    if (bestMoves !== undefined) metricParts.push(`${bestMoves}m`);
    if (bestTime !== undefined) metricParts.push(`${bestTime}s`);

    const scoreBadge = isPerfect
      ? `<span class="perfect-pill is-compact">100 · Perfect</span>`
      : bestScore !== undefined
        ? `<span class="score-pts-badge">${bestScore} pts</span>`
        : '';

    row.innerHTML = `
      <span class="score-row-left">
        <span class="score-row-id">#${id}</span>
        <span class="score-row-name">${name}</span>
      </span>
      <span class="score-row-right">
        <span class="score-row-metrics">${metricParts.join(' · ') || 'Cleared'}</span>
        ${scoreBadge}
      </span>
    `;
    row.addEventListener('click', () => {
      loadAndStartLevel(getLevel(id));
      modalScores.hidden = true;
    });
    scoresList.appendChild(row);
  }
}

function recordWinIfNeeded(): void {
  if (winRecordedForRun || !engine.isBoardCleared()) return;
  winRecordedForRun = true;
  const clearSec = Math.max(1, Math.round(engine.elapsedSeconds));
  const levelScore = engine.getLevelScore();
  save.totalLevelsCleared++;
  if (!engine.level.isCustom) {
    if (!save.completedLevels.includes(engine.level.id)) {
      save.completedLevels.push(engine.level.id);
    }
    if (engine.level.id + 1 > save.highestUnlocked) {
      save.highestUnlocked = engine.level.id + 1;
    }
    save.currentLevelId = engine.level.id + 1;
    if (engine.level.id > CAMPAIGN_LEVEL_COUNT && engine.level.id > save.highestEndlessCleared) {
      save.highestEndlessCleared = engine.level.id;
    }
    const prevBestMoves = save.bestMovesByLevel[engine.level.id];
    if (prevBestMoves === undefined || engine.moves < prevBestMoves) {
      save.bestMovesByLevel[engine.level.id] = engine.moves;
    }
    const prevBestTime = save.bestTimeByLevel[engine.level.id];
    if (prevBestTime === undefined || clearSec < prevBestTime) {
      save.bestTimeByLevel[engine.level.id] = clearSec;
    }
    const prevBestScore = save.bestScoreByLevel[engine.level.id];
    if (prevBestScore === undefined || levelScore.score > prevBestScore) {
      save.bestScoreByLevel[engine.level.id] = levelScore.score;
    }
    if (levelScore.perfect && !save.perfectLevels.includes(engine.level.id)) {
      save.perfectLevels.push(engine.level.id);
      save.perfectLevels.sort((a, b) => a - b);
    }
  }
  clearRunState();
  notifyStorageWrite(writeSaveData(save));
}

function persistActiveRun(): void {
  if (engine.isBoardCleared()) {
    recordWinIfNeeded();
    return;
  }
  if (engine.level.isCustom || engine.status !== 'playing') return;
  const run = engine.exportRunState();
  if (run) {
    notifyStorageWrite(saveRunState(run));
  }
}

function syncHud(): void {
  const title = formatLevelTitle(engine.level);
  hudLevelLabel.textContent = title;
  hudPct.textContent = `${engine.getClearedPercent()}%`;

  countUndo.textContent = engine.undoStack.length > 0 ? String(engine.undoStack.length) : '0';
  countLift.textContent = String(engine.boosters.lift);
  countSlot.textContent = String(engine.boosters.extraSlot);
  countShuffle.textContent = String(engine.boosters.shuffle);

  btnUndo.disabled = engine.undoStack.length === 0;
  btnLift.disabled = engine.boosters.lift <= 0 && !engine.liftMode;
  btnLift.classList.toggle('is-active', engine.liftMode);
  btnSlot.disabled = !engine.canAddExtraSlot();
  btnShuffle.disabled =
    engine.boosters.shuffle <= 0 || engine.parkedBuses.length <= 1;

  if (engine.isBoardCleared()) {
    recordWinIfNeeded();
  }

  if (engine.status === 'won') {
    const clearSec = Math.max(1, Math.round(engine.elapsedSeconds));
    const levelScore = engine.getLevelScore();
    winSubtitle.textContent = title;
    winScoreVal.textContent = String(levelScore.score);
    winPerfectPill.hidden = !levelScore.perfect;
    winScoreNote.textContent = levelScore.perfect
      ? 'Cleared without adding extra slots'
      : `${levelScore.extraSlotsUsed} extra ${levelScore.extraSlotsUsed === 1 ? 'slot' : 'slots'} added · -${levelScore.extraSlotsUsed * 25} pts`;
    winMoves.textContent = String(engine.moves);
    winTime.textContent = `${clearSec}s`;
    if (!menuOpen) {
      modalWin.hidden = false;
      modalGridlock.hidden = true;
    }
  } else if (engine.status === 'gridlocked') {
    if (!menuOpen) {
      modalGridlock.hidden = false;
      btnLockUndo.disabled = engine.undoStack.length === 0;
      btnLockSlot.hidden = !engine.canAddExtraSlot();
    }
  } else {
    modalWin.hidden = true;
    modalGridlock.hidden = true;
  }
}

function loadAndStartLevel(def: LevelDef): void {
  winRecordedForRun = false;
  hasStartedRun = true;
  menuOpen = false;
  screenMenu.hidden = true;
  clearRunState();
  if (!def.isCustom) {
    save.currentLevelId = def.id;
    notifyStorageWrite(writeSaveData(save));
  }
  engine.loadLevel(def);
  syncStageMetrics();
  lastTs = performance.now();
  syncHud();
}

function renderLevelGrid(): void {
  const meta = listCampaignMeta();
  const clearedCampaign = save.completedLevels.filter(
    (id) => id >= 1 && id <= CAMPAIGN_LEVEL_COUNT
  ).length;
  levelsSubtitle.textContent = `Cleared ${clearedCampaign} of ${CAMPAIGN_LEVEL_COUNT} stages. Every stage is winnable without boosters.`;

  levelGrid.innerHTML = '';
  const chapters = [
    'Coastal',
    'Nature & Play',
    'Gallery',
    'Mega Lots',
    'Master Lots',
    'Grand Lots',
    'Colossus Lots',
  ] as const;

  for (const chapter of chapters) {
    const items = meta.filter((m) => m.chapter === chapter);
    if (items.length === 0) continue;

    const section = document.createElement('div');
    section.className = 'chapter-section';

    const heading = document.createElement('div');
    heading.className = 'chapter-heading';
    heading.textContent = chapter;
    section.appendChild(heading);

    const grid = document.createElement('div');
    grid.className = 'level-grid';

    for (const m of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isCurrent = !engine.level.isCustom && engine.level.id === m.id;
      const isPerfect = save.perfectLevels.includes(m.id);
      const isDone = save.completedLevels.includes(m.id);
      btn.className = `level-tile${isCurrent ? ' is-current' : ''}`;
      const badgeParts = [`${m.colorCount}c`];
      if (m.maxDockSlots < 5) badgeParts.push(`${m.maxDockSlots}s`);
      if (m.mysteryCount > 0) badgeParts.push('?');
      const metaBadge = badgeParts.join('·');
      const statusIcon = isPerfect
        ? `<span class="level-tile-perfect" title="Perfect">${ICONS.star}</span>`
        : isDone
          ? `<span class="level-tile-done">${ICONS.check}</span>`
          : `<span>${metaBadge}</span>`;
      btn.innerHTML = `
        <span class="level-tile-top">
          <span>#${m.id}</span>
          ${statusIcon}
        </span>
        <span class="level-tile-name">${m.name}</span>
      `;
      btn.addEventListener('click', () => {
        loadAndStartLevel(getLevel(m.id));
        modalLevels.hidden = true;
      });
      grid.appendChild(btn);
    }

    section.appendChild(grid);
    levelGrid.appendChild(section);
  }

  const endlessStart = Math.max(CAMPAIGN_LEVEL_COUNT + 1, save.highestUnlocked);
  btnEndlessNext.textContent = `Play endless mosaic #${endlessStart}`;
  btnEndlessNext.onclick = () => {
    loadAndStartLevel(getLevel(endlessStart));
    modalLevels.hidden = true;
  };
}

function anyModalOpen(): boolean {
  return (
    !modalWin.hidden ||
    !modalGridlock.hidden ||
    !modalLevels.hidden ||
    !modalPhoto.hidden ||
    !modalScores.hidden ||
    !modalSettings.hidden ||
    !modalFeedback.hidden
  );
}

// Canvas input handling
canvas.addEventListener('pointerdown', (e) => {
  if (menuOpen || anyModalOpen()) {
    return;
  }
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  if (renderer.hitTestExtraSlotPill(x, y)) {
    if (engine.useExtraSlot()) {
      showToast(`Expanded road to ${engine.maxRoadSlots} vehicles (-25 score)`);
      persistActiveRun();
      syncHud();
    }
    return;
  }

  const bus = renderer.hitTestParkedBus(engine, x, y);
  if (!bus) return;

  const res = engine.tapBus(bus.id);
  if (res.ok) {
    persistActiveRun();
  } else if (res.reason === 'road_full') {
    showToast('Road is full');
  } else if (res.reason === 'blocked') {
    showToast('Path blocked by another vehicle');
  }
  syncHud();
});

// Home Menu actions
btnMenuPlay.addEventListener('click', () => {
  haptics.tapDispatch();
  closeMenuAndPlay();
});

btnMenuLevels.addEventListener('click', () => {
  renderLevelGrid();
  modalLevels.hidden = false;
});

btnMenuPhoto.addEventListener('click', () => {
  modalPhoto.hidden = false;
});

btnMenuScores.addEventListener('click', () => {
  renderScoresModal();
  modalScores.hidden = false;
});

btnMenuSettings.addEventListener('click', () => {
  resetConfirmRow.hidden = true;
  btnResetRequest.hidden = false;
  syncSettingsUi();
  modalSettings.hidden = false;
});

let feedbackCategory: FeedbackCategory = 'idea';

function getFeedbackContext() {
  return {
    levelId: engine.level.id,
    levelName: engine.level.name,
    clearedPercent: engine.getClearedPercent(),
    viewport: `${Math.round(cssW)}x${Math.round(cssH)}`,
    userAgent: navigator.userAgent || '',
  };
}

function renderFeedbackHistory(): void {
  const entries = loadFeedbackHistory();
  feedbackHistoryWrap.hidden = entries.length === 0;
  if (entries.length === 0) return;
  feedbackHistoryList.innerHTML = '';
  for (const item of entries.slice(0, 3)) {
    const row = document.createElement('div');
    row.className = 'feedback-history-item';
    row.textContent = `[${item.category}] #${item.levelId} · ${item.message}`;
    feedbackHistoryList.appendChild(row);
  }
}

function syncFeedbackForm(): void {
  const len = feedbackTextarea.value.trim().length;
  const hasText = len > 0;
  feedbackCharCount.textContent = `${feedbackTextarea.value.length} / ${FEEDBACK_MAX_LENGTH}`;
  btnFeedbackSend.disabled = !hasText;
  btnFeedbackCopy.disabled = !hasText;
  btnFeedbackGithub.disabled = !hasText;
}

function openFeedbackModal(): void {
  const ctx = getFeedbackContext();
  const stageText = ctx.levelId > 0 ? `Level ${ctx.levelId} · ${ctx.levelName}` : ctx.levelName;
  feedbackContextChip.textContent = `${stageText} · ${ctx.clearedPercent}% · ${ctx.viewport}`;
  renderFeedbackHistory();
  syncFeedbackForm();
  modalFeedback.hidden = false;
}

btnMenuFeedback.addEventListener('click', openFeedbackModal);
btnSettingsFeedback.addEventListener('click', () => {
  modalSettings.hidden = true;
  openFeedbackModal();
});
btnCloseFeedback.addEventListener('click', () => {
  modalFeedback.hidden = true;
});
modalFeedback.addEventListener('click', (e) => {
  if (e.target === modalFeedback) modalFeedback.hidden = true;
});

document.getElementById('feedback-cat-seg')?.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-cat]');
  if (!btn) return;
  feedbackCategory = (btn.dataset.cat as FeedbackCategory) || 'idea';
  document
    .querySelectorAll('#feedback-cat-seg .seg-btn')
    .forEach((b) => b.classList.toggle('is-active', b === btn));
});

feedbackTextarea.addEventListener('input', syncFeedbackForm);

btnFeedbackSend.addEventListener('click', async () => {
  const payload = buildFeedbackPayload(feedbackCategory, feedbackTextarea.value, getFeedbackContext());
  if (!payload) return;
  btnFeedbackSend.disabled = true;
  btnFeedbackSend.textContent = 'Sending...';
  const result = await submitFeedback(payload);
  btnFeedbackSend.textContent = 'Send feedback';

  if (result.ok) {
    saveFeedbackHistory(payload);
    feedbackTextarea.value = '';
    syncFeedbackForm();
    renderFeedbackHistory();
    haptics.tapDispatch();
    showToast('Feedback sent — thank you!');
    modalFeedback.hidden = true;
  } else {
    saveFeedbackHistory(payload);
    window.open(buildGitHubIssueUrl(payload), '_blank', 'noopener');
    showToast('Opened pre-filled GitHub issue');
    syncFeedbackForm();
    renderFeedbackHistory();
  }
});

btnFeedbackCopy.addEventListener('click', async () => {
  const payload = buildFeedbackPayload(feedbackCategory, feedbackTextarea.value, getFeedbackContext());
  if (!payload) return;
  const formatted = formatFeedbackText(payload);
  try {
    await navigator.clipboard.writeText(formatted);
    showToast('Report copied');
  } catch {
    showToast('Copy unavailable — use GitHub issue');
  }
});

btnFeedbackGithub.addEventListener('click', () => {
  const payload = buildFeedbackPayload(feedbackCategory, feedbackTextarea.value, getFeedbackContext());
  if (!payload) return;
  saveFeedbackHistory(payload);
  window.open(buildGitHubIssueUrl(payload), '_blank', 'noopener');
  renderFeedbackHistory();
});

btnMenuExit.addEventListener('click', () => {
  winRecordedForRun = false;
  hasStartedRun = false;
  clearRunState();
  save.currentLevelId = save.highestUnlocked;
  notifyStorageWrite(writeSaveData(save));
  engine.loadLevel(getLevel(save.highestUnlocked));
  syncStageMetrics();
  syncHud();
  syncMenuScreen();
  haptics.tapDispatch();
  showToast('Returned to main menu');
});

// Top bar actions
btnMenu.addEventListener('click', () => {
  haptics.tapDispatch();
  openMenuScreen();
});

btnLevels.addEventListener('click', () => {
  renderLevelGrid();
  modalLevels.hidden = false;
});
btnCloseLevels.addEventListener('click', () => {
  modalLevels.hidden = true;
});
modalLevels.addEventListener('click', (e) => {
  if (e.target === modalLevels) modalLevels.hidden = true;
});

btnCloseScores.addEventListener('click', () => {
  modalScores.hidden = true;
});
modalScores.addEventListener('click', (e) => {
  if (e.target === modalScores) modalScores.hidden = true;
});

btnCloseSettings.addEventListener('click', () => {
  modalSettings.hidden = true;
});
modalSettings.addEventListener('click', (e) => {
  if (e.target === modalSettings) modalSettings.hidden = true;
});

// Settings toggles & safe reset
swHaptics.addEventListener('click', () => {
  save.hapticsEnabled = !save.hapticsEnabled;
  writeSaveData(save);
  syncSettingsUi();
  if (save.hapticsEnabled) haptics.tapDispatch();
});

swIosHaptics.addEventListener('click', () => {
  save.iosHapticsEnabled = !save.iosHapticsEnabled;
  writeSaveData(save);
  syncSettingsUi();
  if (save.hapticsEnabled && save.iosHapticsEnabled) haptics.tapDispatch();
});

swReducedMotion.addEventListener('click', () => {
  save.reducedMotion = !save.reducedMotion;
  writeSaveData(save);
  syncSettingsUi();
});

btnCopySaveCode.addEventListener('click', async () => {
  const code = encodeSaveCode(save);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code);
      haptics.tapDispatch();
      showToast('Save code copied');
      return;
    }
  } catch {
    // Fall back to visible code input selection below
  }
  inputSaveCode.value = code;
  btnLoadSaveCode.disabled = false;
  inputSaveCode.focus();
  inputSaveCode.select();
  showToast('Copy save code from field below');
});

inputSaveCode.addEventListener('input', () => {
  btnLoadSaveCode.disabled = inputSaveCode.value.trim().length === 0;
});

btnLoadSaveCode.addEventListener('click', () => {
  const decoded = decodeSaveCode(inputSaveCode.value);
  if (!decoded) {
    showToast('Invalid save code');
    return;
  }
  save = mergeSaveData(save, decoded);
  notifyStorageWrite(writeSaveData(save));
  inputSaveCode.value = '';
  btnLoadSaveCode.disabled = true;
  syncSettingsUi();
  if (!isRunInProgress() && engine.moves === 0 && engine.getClearedPercent() === 0 && !engine.level.isCustom) {
    winRecordedForRun = false;
    hasStartedRun = false;
    engine.loadLevel(getLevel(save.currentLevelId ?? save.highestUnlocked));
    syncStageMetrics();
  }
  syncHud();
  syncMenuScreen();
  haptics.tapDispatch();
  showToast(`Loaded progress up to Level ${save.highestUnlocked}`);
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
  save = resetSaveData();
  winRecordedForRun = false;
  hasStartedRun = false;
  syncSettingsUi();
  engine.loadLevel(getLevel(1));
  syncStageMetrics();
  syncHud();
  modalSettings.hidden = true;
  openMenuScreen();
  showToast('Progress reset');
});

btnHaptics.addEventListener('click', () => {
  save.hapticsEnabled = !save.hapticsEnabled;
  writeSaveData(save);
  syncSettingsUi();
  if (save.hapticsEnabled) haptics.tapDispatch();
  showToast(save.hapticsEnabled ? 'Haptics enabled' : 'Haptics muted');
});

btnRestart.addEventListener('click', () => {
  winRecordedForRun = false;
  clearRunState();
  engine.restartLevel();
  haptics.tapDispatch();
  syncHud();
});

// Booster actions
btnUndo.addEventListener('click', () => {
  if (engine.undo()) {
    persistActiveRun();
    syncHud();
  }
});
btnLift.addEventListener('click', () => {
  engine.toggleLiftMode();
  syncHud();
});
btnSlot.addEventListener('click', () => {
  if (engine.useExtraSlot()) {
    showToast(`Expanded road to ${engine.maxRoadSlots} vehicles (-25 score)`);
    persistActiveRun();
    syncHud();
  }
});
btnShuffle.addEventListener('click', () => {
  if (engine.useShuffle()) {
    showToast('Vehicles shuffled');
    persistActiveRun();
    syncHud();
  }
});

// Win & Gridlock modals
btnNextLevel.addEventListener('click', () => {
  const nextId = engine.level.isCustom ? save.highestUnlocked : engine.level.id + 1;
  loadAndStartLevel(getLevel(nextId));
});
btnReplayWin.addEventListener('click', () => {
  winRecordedForRun = false;
  clearRunState();
  engine.restartLevel();
  syncHud();
});
btnWinMenu.addEventListener('click', () => {
  winRecordedForRun = false;
  hasStartedRun = false;
  clearRunState();
  engine.loadLevel(getLevel(save.highestUnlocked));
  syncStageMetrics();
  syncHud();
  openMenuScreen();
});

btnLockUndo.addEventListener('click', () => {
  if (engine.undo()) {
    persistActiveRun();
    syncHud();
  }
});
btnLockSlot.addEventListener('click', () => {
  if (engine.useExtraSlot()) {
    persistActiveRun();
    syncHud();
  }
});
btnLockRestart.addEventListener('click', () => {
  winRecordedForRun = false;
  clearRunState();
  engine.restartLevel();
  syncHud();
});
btnLockMenu.addEventListener('click', () => {
  winRecordedForRun = false;
  hasStartedRun = false;
  clearRunState();
  engine.loadLevel(getLevel(save.highestUnlocked));
  syncStageMetrics();
  syncHud();
  openMenuScreen();
});

// Photo Mode
let photoSourceImageData: ImageData | null = null;
let photoColors = 5;
let photoDiff: PhotoDifficulty = 'standard';
let generatedPhotoLevel: LevelDef | null = null;
let photoName = 'Custom Photo';

function rebuildPhotoPreview(): void {
  if (!photoSourceImageData) return;
  generatedPhotoLevel = imageDataToSandLevel(
    photoSourceImageData,
    photoColors,
    photoDiff,
    photoName
  );
  const previewCanvas = document.createElement('canvas');
  previewCanvas.className = 'photo-preview-canvas';
  renderSandPreview(
    previewCanvas,
    generatedPhotoLevel.sandCells,
    generatedPhotoLevel.width,
    generatedPhotoLevel.height,
    1337
  );
  photoPreviewBox.innerHTML = '';
  photoPreviewBox.appendChild(previewCanvas);
  btnPlayPhoto.disabled = false;
}

btnClosePhoto.addEventListener('click', () => {
  modalPhoto.hidden = true;
});
modalPhoto.addEventListener('click', (e) => {
  if (e.target === modalPhoto) modalPhoto.hidden = true;
});
btnPickPhoto.addEventListener('click', () => {
  photoFileInput.click();
});

photoFileInput.addEventListener('change', () => {
  const file = photoFileInput.files?.[0];
  if (!file) return;
  photoName = file.name.replace(/\.[^.]+$/, '').slice(0, 20) || 'Custom Photo';
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const maxDim = 320;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(32, Math.round(img.width * scale));
    const h = Math.max(32, Math.round(img.height * scale));
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const oCtx = off.getContext('2d');
    if (oCtx) {
      oCtx.drawImage(img, 0, 0, w, h);
      photoSourceImageData = oCtx.getImageData(0, 0, w, h);
      rebuildPhotoPreview();
    }
    URL.revokeObjectURL(url);
  };
  img.src = url;
});

document.getElementById('photo-color-seg')?.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-colors]');
  if (!btn) return;
  photoColors = Number(btn.dataset.colors) || 5;
  document
    .querySelectorAll('#photo-color-seg .seg-btn')
    .forEach((b) => b.classList.toggle('is-active', b === btn));
  rebuildPhotoPreview();
});

document.getElementById('photo-diff-seg')?.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-diff]');
  if (!btn) return;
  photoDiff = (btn.dataset.diff as PhotoDifficulty) || 'standard';
  document
    .querySelectorAll('#photo-diff-seg .seg-btn')
    .forEach((b) => b.classList.toggle('is-active', b === btn));
  rebuildPhotoPreview();
});

btnPlayPhoto.addEventListener('click', () => {
  if (!generatedPhotoLevel) return;
  loadAndStartLevel(generatedPhotoLevel);
  modalPhoto.hidden = true;
});

// Animation loop (automatically pauses physics & timer while Home Menu or a modal is open)
let lastTs = performance.now();
let lastPct = -1;
let lastStatus = engine.status;
let lastAutosaveMs = performance.now();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    persistActiveRun();
  }
});
window.addEventListener('pagehide', () => {
  persistActiveRun();
});
window.addEventListener('beforeunload', () => {
  persistActiveRun();
});

function frame(now: number): void {
  const dt = (now - lastTs) / 1000;
  lastTs = now;

  if (!menuOpen && !anyModalOpen()) {
    engine.update(dt, now);
    renderer.render(ctx!, cssW, cssH, dpr, engine, now);

    const pct = engine.getClearedPercent();
    if (pct !== lastPct || engine.status !== lastStatus || (engine.isBoardCleared() && !winRecordedForRun)) {
      lastPct = pct;
      lastStatus = engine.status;
      syncHud();
    }

    if (engine.status === 'playing' && engine.moves > 0 && now - lastAutosaveMs >= 4000) {
      lastAutosaveMs = now;
      persistActiveRun();
    }
  } else {
    renderer.render(ctx!, cssW, cssH, dpr, engine, now);
  }

  requestAnimationFrame(frame);
}

syncSettingsUi();
syncHud();
syncMenuScreen();
void (async () => {
  const [idbSave, idbRun] = await Promise.all([hydrateSaveFromIdb(), hydrateRunFromIdb()]);
  let changed = false;
  if (idbSave) {
    const merged = mergeSaveData(save, idbSave);
    if (
      merged.highestUnlocked !== save.highestUnlocked ||
      merged.completedLevels.length !== save.completedLevels.length ||
      merged.totalLevelsCleared !== save.totalLevelsCleared ||
      merged.perfectLevels.length !== save.perfectLevels.length
    ) {
      save = merged;
      writeSaveData(save);
      syncSettingsUi();
      changed = true;
    }
  }
  if (!hasStartedRun && engine.moves === 0 && engine.getClearedPercent() === 0 && idbRun) {
    engine.loadLevel(getLevel(idbRun.levelId));
    if (engine.restoreRunState(idbRun)) {
      syncStageMetrics();
      hasStartedRun = true;
      changed = true;
    }
  } else if (changed && !hasStartedRun && engine.moves === 0 && engine.getClearedPercent() === 0) {
    engine.loadLevel(getLevel(save.currentLevelId ?? save.highestUnlocked));
    syncStageMetrics();
  }
  if (changed) {
    syncHud();
    syncMenuScreen();
  }
})();
requestAnimationFrame(frame);
