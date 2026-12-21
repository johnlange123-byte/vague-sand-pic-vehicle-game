import './styles.css';
import { GameEngine } from './game/engine';
import { HapticsEngine } from './game/haptics';
import {
  CAMPAIGN_LEVEL_COUNT,
  formatUtcDateKey,
  getChapterMeta,
  getDailyLevel,
  getLevel,
  isDailyLevelId,
  listCampaignMeta,
} from './game/levels';
import { imageDataToSandLevel, type PhotoDifficulty } from './game/photoToLevel';
import {
  computeStageExitPads,
  computeStageLayout,
  GameRenderer,
  renderSandPreview,
} from './game/renderer';
import {
  type DailyBestEntry,
  type LevelDef,
  type MedalTier,
  type RunAssists,
  type SaveData,
  SCORE_PENALTIES,
} from './game/types';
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
  buildBoardKey,
  fetchLeaderboard,
  getPlayerPublicId,
  isLeaderboardConfigured,
  type LeaderboardFetchResult,
  type LeaderboardRow,
  submitRunScore,
  type SubmitScoreResult,
  updateLeaderboardName,
  validateDisplayNameClient,
} from './ui/leaderboard';
import {
  clearRunState,
  decodeSaveCode,
  detectInAppBrowser,
  encodeSaveCode,
  hasSaveChanged,
  hydratePlayerTokenFromIdb,
  hydrateRunFromIdb,
  hydrateSaveFromIdb,
  isBetterDailyEntry,
  isLocalStorageAvailable,
  loadRunState,
  loadSaveData,
  medalRank,
  mergeSaveData,
  peekDisplayName,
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
const engine = new GameEngine(getLevel(initialLevelId), haptics, {
  ironman: Boolean(save.ironmanMode),
});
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
          <span class="level-label" id="hud-level-label">Level 1</span>
          <span class="hud-ironman-tag" id="hud-ironman-tag" hidden>IM</span>
          ${ICONS.chevronDown}
        </button>
      </div>
      <div class="top-right">
        <span class="hud-combo-chip" id="hud-combo" hidden>×2</span>
        <div class="progress-pill" id="hud-progress-pill">
          <span id="hud-pct">0%</span>
          <span class="hud-par-sep" aria-hidden="true">|</span>
          <span class="hud-par-val" id="hud-par">0/0w</span>
        </div>
        <button type="button" class="icon-btn" id="btn-restart" aria-label="Restart level" title="Restart">
          ${ICONS.restart}
        </button>
      </div>
    </header>

    <div class="toast-hint" id="toast-hint" role="status" aria-live="polite"></div>

    <main class="stage-wrap" id="stage-wrap">
      <canvas class="stage-canvas" id="stage-canvas"></canvas>
      <input type="checkbox" switch class="ios-lot-haptic-overlay" id="ios-lot-haptic" aria-hidden="true" tabindex="-1" hidden />
      <div class="lift-banner" id="lift-banner" hidden>Tap any vehicle to lift onto the road</div>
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
          <div class="menu-brand-row">
            <img class="menu-brand-mark" src="./icon.svg" alt="" width="24" height="24" />
            <h1 class="menu-title">Sand Pic</h1>
          </div>
          <p class="menu-tagline">Vague falling-sand traffic puzzle</p>
        </div>
        <div class="menu-chips-col">
          <div class="menu-progress-chip" id="menu-progress-chip">0 / ${CAMPAIGN_LEVEL_COUNT}</div>
          <div class="menu-streak-chip" id="menu-streak-chip" hidden>Streak 1d</div>
        </div>
      </div>

      <div class="storage-notice" id="storage-notice" hidden>
        <span class="storage-notice-text" id="storage-notice-text"></span>
        <button type="button" class="storage-notice-close" id="btn-close-notice" aria-label="Dismiss notice">
          ${ICONS.close}
        </button>
      </div>

      <div class="menu-stage-card">
        <div class="menu-stage-meta">
          <span class="menu-stage-name" id="menu-stage-name">Level 1</span>
          <span class="menu-stage-badge" id="menu-stage-badge">Ready</span>
        </div>
        <div class="menu-preview-frame">
          <canvas class="menu-preview-canvas" id="menu-preview-canvas"></canvas>
        </div>
      </div>

      <div class="menu-actions">
        <button type="button" class="menu-primary-btn" id="btn-menu-play"><span id="menu-play-label">Start level 1</span></button>
        <button type="button" class="menu-daily-btn" id="btn-menu-daily">
          <span class="menu-daily-left">
            ${ICONS.calendar}
            <span id="menu-daily-label">Daily puzzle</span>
          </span>
          <span class="menu-daily-meta" id="menu-daily-meta">Ready</span>
        </button>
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
        <p class="modal-subtitle" id="win-subtitle"></p>
        <div class="medal-strip" aria-label="Medals earned">
          <span class="medal-slot" id="medal-bronze">Bronze</span>
          <span class="medal-slot" id="medal-silver">Silver</span>
          <span class="medal-slot" id="medal-gold">Gold</span>
        </div>
        <div class="win-score-card">
          <div class="win-score-main">
            <span class="win-score-label">Stage score</span>
            <div class="win-score-row">
              <span class="win-score-num" id="win-score-val">100</span>
              <span class="perfect-pill" id="win-perfect-pill">Purist</span>
            </div>
          </div>
          <span class="win-score-note" id="win-score-note"></span>
        </div>
        <div class="stats-row is-triple">
          <div class="stat-box">
            <span class="stat-label">Wraps</span>
            <span class="stat-value" id="win-wraps">0</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Time</span>
            <span class="stat-value" id="win-time">0s</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Blocked</span>
            <span class="stat-value" id="win-blocked">0</span>
          </div>
        </div>
        <div class="win-delta-row" id="win-delta-row" hidden>
          <span id="win-delta-left"></span>
          <span id="win-delta-right"></span>
        </div>
        <div class="win-rank-strip" id="win-rank-strip" hidden>
          <span id="win-rank-left"></span>
          <span id="win-rank-right"></span>
        </div>
        <div class="btn-row">
          <button type="button" class="btn-primary" id="btn-next-level">Next level</button>
          <button type="button" class="btn-secondary" id="btn-copy-challenge">Copy challenge</button>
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
        <p class="modal-subtitle" id="levels-subtitle">Every stage is winnable without boosters.</p>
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
        <div class="segmented" id="scores-tab-seg">
          <button type="button" class="seg-btn is-active" data-tab="personal">Personal</button>
          <button type="button" class="seg-btn" data-tab="daily">Daily</button>
          <button type="button" class="seg-btn" data-tab="global">Global</button>
        </div>
        <p class="modal-subtitle" id="scores-subtitle" hidden></p>
        <div class="modal-tab-pane" id="scores-personal-view">
          <div class="stats-row">
            <div class="stat-box">
              <span class="stat-label">Campaign cleared</span>
              <span class="stat-value" id="score-campaign">0 / ${CAMPAIGN_LEVEL_COUNT}</span>
            </div>
            <div class="stat-box">
              <span class="stat-label">Gold clears</span>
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
        <div class="modal-tab-pane" id="scores-daily-view" hidden>
          <div class="stats-row">
            <div class="stat-box">
              <span class="stat-label">Daily streak</span>
              <span class="stat-value" id="daily-streak-val">0d</span>
            </div>
            <div class="stat-box">
              <span class="stat-label">Dailies cleared</span>
              <span class="stat-value" id="daily-cleared-val">0</span>
            </div>
          </div>
          <div class="scores-list" id="daily-scores-list"></div>
          <button type="button" class="btn-primary" id="btn-scores-play-daily">Play today's daily</button>
        </div>
        <div class="modal-tab-pane" id="scores-global-view" hidden>
          <div class="lb-scope-bar">
            <div class="segmented is-two" id="lb-scope-seg">
              <button type="button" class="seg-btn is-active" data-scope="stage">This stage</button>
              <button type="button" class="seg-btn" data-scope="daily">Daily</button>
            </div>
            <button type="button" class="lb-im-toggle" id="btn-lb-ironman" aria-pressed="false" title="Toggle Ironman rankings">IM</button>
          </div>
          <div class="lb-board-meta">
            <span id="lb-board-title">Campaign #1</span>
            <span id="lb-board-count"></span>
          </div>
          <div id="lb-content"></div>
        </div>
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
              <span class="setting-desc">Tap feedback on iPhone Safari (taps only; Safari blocks background vibration)</span>
            </div>
            <div class="setting-controls-inline">
              <label class="haptic-test-btn" id="lbl-test-ios-haptic">
                <input type="checkbox" switch class="haptic-test-input" id="btn-test-ios-haptic" aria-label="Test tap haptic" />
                <span>Test</span>
              </label>
              <button type="button" class="switch-btn" id="sw-ios-haptics" role="switch" aria-checked="true" aria-label="Toggle experimental iOS tap haptics">
                <span class="switch-thumb"></span>
              </button>
            </div>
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

          <div class="setting-row">
            <div class="setting-copy">
              <span class="setting-label">Colorblind marks</span>
              <span class="setting-desc">Adds distinct shapes and grain weaves per sand color</span>
            </div>
            <button type="button" class="switch-btn" id="sw-colorblind" role="switch" aria-checked="false" aria-label="Toggle colorblind marks">
              <span class="switch-thumb"></span>
            </button>
          </div>

          <div class="setting-row">
            <div class="setting-copy">
              <div class="setting-label-row">
                <span class="setting-label">Ironman mode</span>
                <span class="setting-tag">Strict</span>
              </div>
              <span class="setting-desc">One fewer road slot (floor 3), disables Undo and boosters</span>
            </div>
            <button type="button" class="switch-btn" id="sw-ironman" role="switch" aria-checked="false" aria-label="Toggle ironman mode">
              <span class="switch-thumb"></span>
            </button>
          </div>
        </div>

        <div class="save-transfer-card">
          <div class="save-transfer-head">
            <span class="setting-label">Leaderboard handle</span>
            <span class="setting-desc">Shown on global boards (2–16 chars, no login needed)</span>
          </div>
          <div class="save-code-row">
            <input
              type="text"
              class="save-code-input"
              id="input-lb-handle"
              maxlength="16"
              placeholder="Sand-XXXX"
              aria-label="Leaderboard handle"
              autocomplete="off"
              spellcheck="false"
            />
            <button type="button" class="btn-primary save-code-load-btn" id="btn-save-handle">Save</button>
          </div>
          <div class="handle-feedback" id="handle-feedback"></div>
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
              placeholder="Paste SAND1-..."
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
        <p class="modal-subtitle">Share an idea, level tweak, or bug. Stage details are attached automatically.</p>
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
          <span class="feedback-history-title">Recently saved on this device</span>
          <div id="feedback-history-list"></div>
        </div>
      </div>
    </div>
  </div>
`;

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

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

// Home Menu elements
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

// Win & Gridlock modals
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

// Levels modal
const modalLevels = el('modal-levels');
const levelsSubtitle = el('levels-subtitle');
const levelGrid = el('level-grid');
const btnCloseLevels = el<HTMLButtonElement>('btn-close-levels');
const btnEndlessNext = el<HTMLButtonElement>('btn-endless-next');

// Scores modal
const modalScores = el('modal-scores');
const btnCloseScores = el<HTMLButtonElement>('btn-close-scores');
const scoresSubtitle = el('scores-subtitle');
const scoresPersonalView = el('scores-personal-view');
const scoresDailyView = el('scores-daily-view');
const scoresGlobalView = el('scores-global-view');
const btnLbIronman = el<HTMLButtonElement>('btn-lb-ironman');
const lbBoardTitle = el('lb-board-title');
const lbBoardCount = el('lb-board-count');
const lbContent = el('lb-content');
const scoreCampaign = el('score-campaign');
const scorePerfect = el('score-perfect');
const scoreTotalPts = el('score-total-pts');
const scoreFastest = el('score-fastest');
const scoresList = el('scores-list');
const dailyStreakVal = el('daily-streak-val');
const dailyClearedVal = el('daily-cleared-val');
const dailyScoresList = el('daily-scores-list');
const btnScoresPlayDaily = el<HTMLButtonElement>('btn-scores-play-daily');

// Settings modal
const modalSettings = el('modal-settings');
const btnCloseSettings = el<HTMLButtonElement>('btn-close-settings');
const swHaptics = el<HTMLButtonElement>('sw-haptics');
const swIosHaptics = el<HTMLButtonElement>('sw-ios-haptics');
const lblTestIosHaptic = el<HTMLLabelElement>('lbl-test-ios-haptic');
const btnTestIosHaptic = el<HTMLInputElement>('btn-test-ios-haptic');
const iosLotHaptic = el<HTMLInputElement>('ios-lot-haptic');
const iosButtonOverlays: Array<{ btn: HTMLButtonElement; ov: HTMLInputElement }> = [];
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

// Feedback modal
const modalFeedback = el('modal-feedback');
const btnCloseFeedback = el<HTMLButtonElement>('btn-close-feedback');
const feedbackTextarea = el<HTMLTextAreaElement>('feedback-textarea');
const feedbackContextChip = el('feedback-context-chip');
const feedbackCharCount = el('feedback-char-count');
const btnFeedbackSend = el<HTMLButtonElement>('btn-feedback-send');
const btnFeedbackCopy = el<HTMLButtonElement>('btn-feedback-copy');
const btnFeedbackGithub = el<HTMLButtonElement>('btn-feedback-github');
const feedbackHistoryWrap = el('feedback-history');
const feedbackHistoryList = el('feedback-history-list');

// Photo modal
const modalPhoto = el('modal-photo');
const btnClosePhoto = el<HTMLButtonElement>('btn-close-photo');
const photoFileInput = el<HTMLInputElement>('photo-file-input');
const btnPickPhoto = el<HTMLButtonElement>('btn-pick-photo');
const photoPreviewBox = el('photo-preview-box');
const btnPlayPhoto = el<HTMLButtonElement>('btn-play-photo');

let menuOpen = true;
let hasStartedRun = false;
let canvasDirty = true;
let scoresTab: 'personal' | 'daily' | 'global' = 'personal';
let lbScope: 'stage' | 'daily' = 'stage';
let lbIronman = false;
let lbFetchSeq = 0;
let winSubmitSeq = 0;
let handlePreviewSeq = 0;
let lastWinDeltaText = '';
let lastWinSummaryText = '';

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
  }, 1600);
}

let storageWarnShown = false;
function notifyStorageWrite(ok: boolean): void {
  if (!ok && !storageWarnShown) {
    storageWarnShown = true;
    showToast('Browser storage blocked — copy Save Code in Settings');
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  return false;
}

function wireSegmentedGroup(
  containerId: string,
  attr: string,
  onSelect: (value: string) => void
): void {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(`[data-${attr}]`);
    if (!btn) return;
    container
      .querySelectorAll('.seg-btn')
      .forEach((b) => b.classList.toggle('is-active', b === btn));
    onSelect(btn.dataset[attr] ?? '');
  });
}

function appendStaticIcon(parent: HTMLElement, className: string, svg: string, title?: string): void {
  const span = document.createElement('span');
  span.className = className;
  if (title) span.title = title;
  span.innerHTML = svg;
  parent.appendChild(span);
}

function getPreviousUtcDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return formatUtcDateKey(dt);
}

function formatAssistBreakdown(assists: RunAssists): string {
  const parts: string[] = [];
  if (assists.extraSlots > 0) {
    parts.push(`${assists.extraSlots} slot${assists.extraSlots === 1 ? '' : 's'} (-${assists.extraSlots * SCORE_PENALTIES.extraSlot})`);
  }
  if (assists.lifts > 0) {
    parts.push(`${assists.lifts} lift${assists.lifts === 1 ? '' : 's'} (-${assists.lifts * SCORE_PENALTIES.lift})`);
  }
  if (assists.shuffles > 0) {
    parts.push(`${assists.shuffles} shuffle${assists.shuffles === 1 ? '' : 's'} (-${assists.shuffles * SCORE_PENALTIES.shuffle})`);
  }
  if (assists.undos > 0) {
    parts.push(`${assists.undos} undo${assists.undos === 1 ? '' : 's'} (-${assists.undos * SCORE_PENALTIES.undo})`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Zero assists · Purist clear';
}

function formatMedalLabel(medal: MedalTier): string {
  if (medal === 'gold') return 'Gold';
  if (medal === 'silver') return 'Silver';
  if (medal === 'bronze') return 'Bronze';
  return 'Clear';
}

function buildChallengeSummary(): string {
  const metrics = engine.getRunMetrics();
  const clearSec = Math.max(1, Math.round(metrics.durationMs / 1000));
  const tag = engine.level.dailyDate
    ? `Daily ${engine.level.dailyDate}`
    : engine.level.isCustom
      ? engine.level.name
      : `#${engine.level.id} ${engine.level.name}`;
  const im = metrics.ironman ? ' [IM]' : '';
  return `Sand Pic ${tag}${im} · ${formatMedalLabel(metrics.medal)} ${metrics.score} · ${metrics.roadWraps}/${metrics.parWraps}w · ${metrics.blockedTaps} blocked · ${clearSec}s`;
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
  const gutterCells = layout.gutter / Math.max(1, layout.cellSize);
  engine.setStageMetrics(roadCellNorm, exitPads, gutterCells);
  canvasDirty = true;
  syncIosLotOverlay(layout);
}

function syncIosLotOverlay(layoutArg?: ReturnType<typeof renderer.getLayout>): void {
  const layout = layoutArg ?? renderer.getLayout();
  const active =
    haptics.isIosSwitchFallbackActive() &&
    haptics.isLikelyIosTouch() &&
    !menuOpen &&
    !anyModalOpen() &&
    layout !== null;
  iosLotHaptic.hidden = !active;
  if (active && layout) {
    const top = Math.max(0, Math.floor(Math.min(layout.roadPillRect.y - 6, layout.lotFrame.y)));
    const height = Math.max(48, Math.ceil(cssH - top));
    iosLotHaptic.style.top = `${top}px`;
    iosLotHaptic.style.height = `${height}px`;
  }
  const showBtnOverlays = haptics.isIosSwitchFallbackActive() && haptics.isLikelyIosTouch();
  for (const { btn, ov } of iosButtonOverlays) {
    const disabled = btn.disabled;
    ov.disabled = disabled;
    ov.hidden = !showBtnOverlays || disabled;
  }
}

function openModal(modal: HTMLElement): void {
  modal.hidden = false;
  syncIosLotOverlay();
}

function closeModal(modal: HTMLElement): void {
  modal.hidden = true;
  syncIosLotOverlay();
}

function attachIosButtonSwitchOverlay(btn: HTMLButtonElement): void {
  if (!haptics.isLikelyIosTouch()) return;
  btn.classList.add('has-ios-haptic');
  const ov = document.createElement('input');
  ov.type = 'checkbox';
  ov.setAttribute('switch', '');
  ov.setAttribute('aria-hidden', 'true');
  ov.tabIndex = -1;
  ov.className = 'ios-btn-haptic-overlay';
  ov.disabled = btn.disabled;
  ov.hidden = !haptics.isIosSwitchFallbackActive() || btn.disabled;
  ov.addEventListener('pointerdown', (e) => {
    if (btn.disabled) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    haptics.markDirectIosTouchHandled();
  });
  ov.addEventListener('click', (e) => {
    e.stopPropagation();
    if (btn.disabled) {
      e.preventDefault();
      return;
    }
    haptics.markDirectIosTouchHandled();
    btn.click();
  });
  btn.appendChild(ov);
  iosButtonOverlays.push({ btn, ov });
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
    canvasDirty = true;
    renderer.render(ctx, cssW, cssH, dpr, engine, performance.now(), {
      colorblindMarks: Boolean(save.colorblindMarks),
    });
  });
}

let winRecordedForRun = false;

function formatLevelTitle(level: LevelDef): string {
  if (level.dailyDate) return `Daily · ${level.dailyDate}`;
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

  const streakCount = save.dailyStreak?.count ?? 0;
  if (streakCount > 0) {
    menuStreakChip.textContent = `Streak ${streakCount}d`;
    menuStreakChip.hidden = false;
  } else {
    menuStreakChip.hidden = true;
  }

  const today = formatUtcDateKey();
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

  const inProgress = isRunInProgress();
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
  persistActiveRun();
  menuOpen = true;
  modalWin.hidden = true;
  modalGridlock.hidden = true;
  syncMenuScreen();
  syncIosLotOverlay();
}

function closeMenuAndPlay(): void {
  hasStartedRun = true;
  menuOpen = false;
  screenMenu.hidden = true;
  lastTs = performance.now();
  canvasDirty = true;
  syncHud();
  syncIosLotOverlay();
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

function returnToMenuReset(): void {
  resetRunUiState();
  hasStartedRun = false;
  clearRunState();
  const targetId = save.highestUnlocked;
  save.currentLevelId = targetId;
  notifyStorageWrite(writeSaveData(save));
  engine.loadLevel(getLevel(targetId), { ironman: Boolean(save.ironmanMode) });
  syncStageMetrics();
  syncHud();
  openMenuScreen();
}

function syncSettingsUi(): void {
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
        if (save.playerDisplayName?.trim()) return;
        inputLbHandle.value = preview;
      });
    }
  }

  haptics.setEnabled(save.hapticsEnabled);
  haptics.setIosExperimentalEnabled(save.iosHapticsEnabled);
  const testEnabled = haptics.canTestTapHaptic();
  btnTestIosHaptic.disabled = !testEnabled;
  lblTestIosHaptic.classList.toggle('is-disabled', !testEnabled);
  engine.reducedMotion = save.reducedMotion;
  canvasDirty = true;
  syncIosLotOverlay();
}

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

function formatMedalShort(medal: string): string {
  if (medal === 'gold') return 'G';
  if (medal === 'silver') return 'S';
  return 'B';
}

function formatRivalDelta(res: SubmitScoreResult): string {
  if (res.rank === 1) return 'Leading';
  const self = res.personalBest;
  const rival = res.rival;
  if (!self || !rival) return '';
  if (rival.medalTier > self.medalTier) {
    return `${formatMedalLabel(rival.medal)} needed for #${rival.rank}`;
  }
  if (rival.score > self.score) {
    return `+${rival.score - self.score} pts to #${rival.rank}`;
  }
  if (rival.roadWraps < self.roadWraps) {
    return `-${self.roadWraps - rival.roadWraps}w to #${rival.rank}`;
  }
  if (rival.blockedTaps < self.blockedTaps) {
    return `-${self.blockedTaps - rival.blockedTaps} blocked to #${rival.rank}`;
  }
  const secDiff = Math.max(1, Math.round((self.durationMs - rival.durationMs) / 1000));
  return `-${secDiff}s to #${rival.rank}`;
}

function resolveGlobalBoardTarget(): { boardKey: string | null; label: string } {
  const imSuffix = lbIronman ? ' · IM' : '';
  if (lbScope === 'daily') {
    const today = formatUtcDateKey();
    return {
      boardKey: `daily:${today}${lbIronman ? ':ironman' : ''}`,
      label: `Daily ${today}${imSuffix}`,
    };
  }
  const key = buildBoardKey(engine.level, lbIronman);
  if (!key) {
    return {
      boardKey: null,
      label: `${engine.level.isCustom ? 'Custom photo' : `Endless #${engine.level.id}`}${imSuffix}`,
    };
  }
  const baseLabel = engine.level.dailyDate
    ? `Daily ${engine.level.dailyDate}`
    : `Campaign #${engine.level.id}`;
  return { boardKey: key, label: `${baseLabel}${imSuffix}` };
}

function renderLbMessage(message: string, showRetry = false): void {
  lbContent.textContent = '';
  const box = document.createElement('div');
  box.className = 'scores-future-note';
  const msg = document.createElement('span');
  msg.textContent = message;
  box.appendChild(msg);
  if (showRetry) {
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn-secondary lb-retry-btn';
    retryBtn.textContent = 'Retry';
    retryBtn.addEventListener('click', () => {
      void refreshGlobalLeaderboard();
    });
    box.appendChild(retryBtn);
  }
  lbContent.appendChild(box);
}

function createLbRowEl(row: LeaderboardRow, isSelf: boolean, isPinned: boolean): HTMLElement {
  const elRow = document.createElement('div');
  elRow.className = `lb-row${isSelf ? ' is-self' : ''}${isPinned ? ' is-pinned' : ''}`;

  const left = document.createElement('span');
  left.className = 'lb-row-left';
  const rankEl = document.createElement('span');
  rankEl.className = 'lb-rank';
  rankEl.textContent = `#${row.rank}`;
  const nameEl = document.createElement('span');
  nameEl.className = 'lb-name';
  nameEl.textContent = isPinned ? `${row.displayName} (You)` : row.displayName;
  left.append(rankEl, nameEl);

  const metricsEl = document.createElement('span');
  metricsEl.className = 'lb-metrics';
  const secs = Math.max(1, Math.round(row.durationMs / 1000));
  metricsEl.textContent = `${formatMedalShort(row.medal)} · ${row.score} · ${row.roadWraps}w · ${secs}s`;

  elRow.append(left, metricsEl);
  return elRow;
}

function renderLbData(res: LeaderboardFetchResult, selfPlayerId: string | null): void {
  lbContent.textContent = '';
  lbBoardCount.textContent =
    res.totalPlayers === 1 ? '1 player' : `${res.totalPlayers} players`;

  if (res.top.length === 0) {
    renderLbMessage('No scores posted yet — be the first!');
    return;
  }

  const list = document.createElement('div');
  list.className = 'lb-list';
  let selfInTop = false;
  for (const row of res.top) {
    const isSelf = Boolean(
      (selfPlayerId && row.playerId === selfPlayerId) ||
        (res.self && row.playerId === res.self.playerId)
    );
    if (isSelf) selfInTop = true;
    list.appendChild(createLbRowEl(row, isSelf, false));
  }
  if (res.self && !selfInTop) {
    list.appendChild(createLbRowEl(res.self, true, true));
  }
  lbContent.appendChild(list);
}

async function refreshGlobalLeaderboard(): Promise<void> {
  const seq = ++lbFetchSeq;
  const target = resolveGlobalBoardTarget();
  lbBoardTitle.textContent = target.label;
  lbBoardCount.textContent = '';

  if (!target.boardKey) {
    renderLbMessage('Global rankings cover Campaign #1–81 and Daily puzzles only.');
    return;
  }
  if (!isLeaderboardConfigured()) {
    renderLbMessage("Global leaderboard isn't connected yet. Scores stay local on this device.");
    return;
  }

  renderLbMessage('Loading rankings...');
  const [selfId, res] = await Promise.all([
    getPlayerPublicId(false),
    fetchLeaderboard(target.boardKey, 25),
  ]);
  if (seq !== lbFetchSeq) return;

  if (!res.ok) {
    if (res.errorKind === 'unconfigured') {
      renderLbMessage("Global leaderboard isn't connected yet. Scores stay local on this device.");
    } else if (res.errorKind === 'rate_limited') {
      renderLbMessage('Too many requests right now. Try again shortly.', true);
    } else {
      renderLbMessage("Couldn't reach leaderboard. Retry?", true);
    }
    return;
  }
  renderLbData(res, selfId);
}

function renderScoresModal(): void {
  const personalActive = scoresTab === 'personal';
  const dailyActive = scoresTab === 'daily';
  const globalActive = scoresTab === 'global';
  scoresPersonalView.hidden = !personalActive;
  scoresDailyView.hidden = !dailyActive;
  scoresGlobalView.hidden = !globalActive;

  const clearedCampaign = save.completedLevels.filter(
    (id) => id >= 1 && id <= CAMPAIGN_LEVEL_COUNT
  ).length;
  const goldCampaign = save.completedLevels.filter((id) => {
    if (id < 1 || id > CAMPAIGN_LEVEL_COUNT) return false;
    const m = save.bestMedalByLevel?.[id];
    return m === 'gold' || (!m && save.perfectLevels.includes(id));
  }).length;
  const totalScore = Object.values(save.bestScoreByLevel).reduce((sum, v) => sum + v, 0);

  scoreCampaign.textContent = `${clearedCampaign} / ${CAMPAIGN_LEVEL_COUNT}`;
  scorePerfect.textContent = String(goldCampaign);
  scorePerfect.classList.toggle('is-perfect', goldCampaign > 0);
  scoreTotalPts.textContent = String(totalScore);

  const times = Object.values(save.bestTimeByLevel).filter((t) => t > 0);
  scoreFastest.textContent = times.length > 0 ? `${Math.min(...times)}s` : '—';

  if (personalActive) {
    if (save.highestEndlessCleared > CAMPAIGN_LEVEL_COUNT) {
      scoresSubtitle.textContent = `Best endless mosaic: #${save.highestEndlessCleared} · Total clears: ${save.totalLevelsCleared}`;
      scoresSubtitle.hidden = false;
    } else if (save.totalLevelsCleared > 0) {
      scoresSubtitle.textContent = `Total clears: ${save.totalLevelsCleared}`;
      scoresSubtitle.hidden = false;
    } else {
      scoresSubtitle.hidden = true;
    }
    renderPersonalScoresList();
  } else if (dailyActive) {
    scoresSubtitle.hidden = true;
    renderDailyScoresList();
  } else {
    scoresSubtitle.hidden = true;
    void refreshGlobalLeaderboard();
  }
}

function renderPersonalScoresList(): void {
  scoresList.textContent = '';
  const metaMap = new Map(listCampaignMeta().map((m) => [m.id, m.name]));
  const recordedIds = Array.from(
    new Set([
      ...save.completedLevels,
      ...Object.keys(save.bestMovesByLevel).map(Number),
      ...Object.keys(save.bestTimeByLevel).map(Number),
      ...Object.keys(save.bestScoreByLevel).map(Number),
    ])
  )
    .filter((id) => Number.isInteger(id) && id >= 1 && !isDailyLevelId(id))
    .sort((a, b) => a - b);

  if (recordedIds.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'scores-empty';
    empty.textContent = 'Clear a stage with zero assists for a 100 Gold score.';
    scoresList.appendChild(empty);
    return;
  }

  for (const id of recordedIds) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'score-row';
    const name = metaMap.get(id) ?? `Endless Mosaic #${id}`;
    const bestWraps = save.bestWrapsByLevel?.[id];
    const bestTime = save.bestTimeByLevel[id];
    const bestScore = save.bestScoreByLevel[id];
    const medal: MedalTier =
      save.bestMedalByLevel?.[id] ??
      (save.perfectLevels.includes(id) || (bestScore !== undefined && bestScore >= 100)
        ? 'gold'
        : 'bronze');
    const isIronman = Boolean(save.ironmanClearedLevels?.includes(id));

    const left = document.createElement('span');
    left.className = 'score-row-left';
    const idEl = document.createElement('span');
    idEl.className = 'score-row-id';
    idEl.textContent = `#${id}`;
    const nameEl = document.createElement('span');
    nameEl.className = 'score-row-name';
    nameEl.textContent = isIronman ? `${name} · IM` : name;
    left.append(idEl, nameEl);

    const right = document.createElement('span');
    right.className = 'score-row-right';
    const metricsEl = document.createElement('span');
    metricsEl.className = 'score-row-metrics';
    const parts: string[] = [];
    if (bestWraps !== undefined) parts.push(`${bestWraps}w`);
    if (bestTime !== undefined) parts.push(`${bestTime}s`);
    metricsEl.textContent = parts.join(' · ') || 'Cleared';
    right.appendChild(metricsEl);

    if (bestScore !== undefined) {
      const badge = document.createElement('span');
      badge.className =
        medal === 'gold'
          ? 'perfect-pill is-compact is-gold'
          : medal === 'silver'
            ? 'perfect-pill is-compact'
            : 'score-pts-badge';
      badge.textContent =
        medal === 'gold' ? `${bestScore} · Gold` : `${bestScore} pts`;
      right.appendChild(badge);
    }

    row.append(left, right);
    row.addEventListener('click', () => {
      loadAndStartLevel(getLevel(id));
    });
    scoresList.appendChild(row);
  }
}

function renderDailyScoresList(): void {
  dailyScoresList.textContent = '';
  const entries = Object.entries(save.dailyBestByDate ?? {}).sort((a, b) =>
    b[0].localeCompare(a[0])
  );
  dailyStreakVal.textContent = `${save.dailyStreak?.count ?? 0}d`;
  dailyClearedVal.textContent = String(entries.length);

  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'scores-empty';
    empty.textContent = "Play today's daily puzzle to start a streak.";
    dailyScoresList.appendChild(empty);
    return;
  }

  for (const [dateKey, entry] of entries) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'score-row';

    const left = document.createElement('span');
    left.className = 'score-row-left';
    const dateEl = document.createElement('span');
    dateEl.className = 'score-row-name';
    dateEl.textContent = entry.ironman ? `${dateKey} · IM` : dateKey;
    left.appendChild(dateEl);

    const right = document.createElement('span');
    right.className = 'score-row-right';
    const metricsEl = document.createElement('span');
    metricsEl.className = 'score-row-metrics';
    metricsEl.textContent = `${entry.wraps}w · ${entry.blockedTaps}b · ${entry.timeSec}s`;
    const badge = document.createElement('span');
    badge.className =
      entry.medal === 'gold'
        ? 'perfect-pill is-compact is-gold'
        : entry.medal === 'silver'
          ? 'perfect-pill is-compact'
          : 'score-pts-badge';
    badge.textContent = `${entry.score} · ${formatMedalLabel(entry.medal)}`;
    right.append(metricsEl, badge);

    row.append(left, right);
    row.addEventListener('click', () => {
      loadAndStartLevel(getDailyLevel(dateKey));
    });
    dailyScoresList.appendChild(row);
  }
}

function recordWinIfNeeded(): void {
  if (winRecordedForRun || !engine.isBoardCleared()) return;
  winRecordedForRun = true;
  engine.markWonCommitted();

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

    const prevStreak = save.dailyStreak ?? { count: 0, lastDate: '' };
    if (prevStreak.lastDate !== dateKey) {
      const yesterday = getPreviousUtcDateKey(dateKey);
      save.dailyStreak = {
        count: prevStreak.lastDate === yesterday ? prevStreak.count + 1 : 1,
        lastDate: dateKey,
      };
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

    if (!save.completedLevels.includes(id)) {
      save.completedLevels.push(id);
    }
    if (id + 1 > save.highestUnlocked) {
      save.highestUnlocked = id + 1;
    }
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
    const prevMedal = bestMedals[id];
    if (medalRank(metrics.medal) > medalRank(prevMedal)) {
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

  lastWinSummaryText = buildChallengeSummary();
  clearRunState();
  notifyStorageWrite(writeSaveData(save));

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
  const compactHudTitle =
    engine.level.dailyDate
      ? `Daily`
      : engine.level.isCustom
        ? engine.level.name
        : engine.combo >= 2
          ? `L${engine.level.id} · ${engine.level.name}`
          : title;
  hudLevelLabel.textContent = compactHudTitle;
  hudIronmanTag.hidden = !engine.ironman;

  const pct = engine.getClearedPercent();
  const parWraps = engine.getParWraps();
  hudPct.textContent = `${pct}%`;
  hudPar.textContent =
    parWraps > 0 ? `${engine.roadWraps}/${parWraps}w` : `${engine.roadWraps}w`;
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

  if (engine.isBoardCleared()) {
    recordWinIfNeeded();
  }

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

    if (!menuOpen) {
      modalWin.hidden = false;
      modalGridlock.hidden = true;
    }
  } else if (engine.status === 'gridlocked') {
    if (!menuOpen) {
      modalGridlock.hidden = false;
      btnLockUndo.disabled = engine.undoStack.length === 0 || engine.ironman || lockedAfterClear;
      btnLockSlot.hidden = engine.ironman || !engine.canAddExtraSlot();
    }
  } else {
    modalWin.hidden = true;
    modalGridlock.hidden = true;
  }
  syncIosLotOverlay();
}

function loadAndStartLevel(def: LevelDef): void {
  resetRunUiState();
  hasStartedRun = true;
  menuOpen = false;
  screenMenu.hidden = true;
  modalWin.hidden = true;
  modalGridlock.hidden = true;
  modalLevels.hidden = true;
  modalPhoto.hidden = true;
  modalScores.hidden = true;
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

function renderLevelGrid(): void {
  const meta = listCampaignMeta();
  const chapters = getChapterMeta();
  const clearedCampaign = save.completedLevels.filter(
    (id) => id >= 1 && id <= CAMPAIGN_LEVEL_COUNT
  ).length;
  levelsSubtitle.textContent = `Cleared ${clearedCampaign} of ${CAMPAIGN_LEVEL_COUNT} stages. Every stage is winnable without boosters.`;

  levelGrid.textContent = '';

  for (const ch of chapters) {
    const items = meta.filter((m) => m.chapter === ch.chapter);
    if (items.length === 0) continue;

    const section = document.createElement('div');
    section.className = 'chapter-section';

    const heading = document.createElement('div');
    heading.className = 'chapter-heading';
    heading.textContent = `${ch.chapter} · #${ch.firstId}–${ch.lastId}`;
    section.appendChild(heading);

    const grid = document.createElement('div');
    grid.className = 'level-grid';

    for (const m of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isCurrent = !engine.level.isCustom && !engine.level.dailyDate && engine.level.id === m.id;
      const bestMedal = save.bestMedalByLevel?.[m.id];
      const isGold = bestMedal === 'gold' || (!bestMedal && save.perfectLevels.includes(m.id));
      const isDone = save.completedLevels.includes(m.id);
      btn.className = `level-tile${isCurrent ? ' is-current' : ''}${m.isBoss ? ' is-boss' : ''}`;

      const top = document.createElement('span');
      top.className = 'level-tile-top';
      const idSpan = document.createElement('span');
      idSpan.textContent = `#${m.id}`;
      top.appendChild(idSpan);

      if (isGold) {
        appendStaticIcon(top, 'level-tile-perfect', ICONS.star, 'Gold');
      } else if (isDone) {
        appendStaticIcon(top, 'level-tile-done', ICONS.check, 'Cleared');
      } else {
        const badgeParts = [`${m.colorCount}c`];
        if (m.maxDockSlots < 5) badgeParts.push(`${m.maxDockSlots}s`);
        if (m.mysteryCount > 0) badgeParts.push('?');
        if (m.isBoss) badgeParts.push('B');
        const badgeSpan = document.createElement('span');
        badgeSpan.textContent = badgeParts.join('·');
        top.appendChild(badgeSpan);
      }

      const nameSpan = document.createElement('span');
      nameSpan.className = 'level-tile-name';
      nameSpan.textContent = m.name;

      btn.append(top, nameSpan);
      btn.addEventListener('click', () => {
        loadAndStartLevel(getLevel(m.id));
      });
      grid.appendChild(btn);
    }

    section.appendChild(grid);
    levelGrid.appendChild(section);
  }

  const endlessStart = Math.max(CAMPAIGN_LEVEL_COUNT + 1, save.highestUnlocked);
  btnEndlessNext.textContent = `Play endless mosaic #${endlessStart}`;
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

// Canvas input handling (shared by direct canvas taps & iOS transparent switch overlay)
function handleStageTap(clientX: number, clientY: number): void {
  if (menuOpen || anyModalOpen()) return;
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;

  if (renderer.hitTestExtraSlotPill(x, y)) {
    if (engine.useExtraSlot()) {
      showToast(`Expanded road to ${engine.maxRoadSlots} vehicles (-${SCORE_PENALTIES.extraSlot} score)`);
      persistActiveRun();
      canvasDirty = true;
      syncHud();
    }
    return;
  }

  const bus = renderer.hitTestParkedBus(engine, x, y);
  if (!bus) return;

  const res = engine.tapBus(bus.id);
  canvasDirty = true;
  if (res.ok) {
    persistActiveRun();
  } else if (res.reason === 'road_full') {
    showToast('Road is full');
  } else if (res.reason === 'blocked') {
    showToast('Path blocked by another vehicle');
  }
  syncHud();
}

canvas.addEventListener('pointerdown', (e) => {
  haptics.clearPendingIosClickTap();
  handleStageTap(e.clientX, e.clientY);
});

canvas.addEventListener('click', () => {
  haptics.flushPendingIosClickTap();
});

iosLotHaptic.addEventListener('pointerdown', (e) => {
  haptics.markDirectIosTouchHandled();
  handleStageTap(e.clientX, e.clientY);
});

// Escape closes utility modals
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!modalFeedback.hidden) closeModal(modalFeedback);
  else if (!modalPhoto.hidden) closeModal(modalPhoto);
  else if (!modalSettings.hidden) closeModal(modalSettings);
  else if (!modalScores.hidden) closeModal(modalScores);
  else if (!modalLevels.hidden) closeModal(modalLevels);
});

// Home Menu actions
btnMenuPlay.addEventListener('click', () => {
  haptics.tapClick();
  closeMenuAndPlay();
});

btnMenuDaily.addEventListener('click', () => {
  haptics.tapClick();
  loadAndStartLevel(getDailyLevel());
});

btnMenuLevels.addEventListener('click', () => {
  renderLevelGrid();
  openModal(modalLevels);
});

btnEndlessNext.addEventListener('click', () => {
  const endlessStart = Math.max(CAMPAIGN_LEVEL_COUNT + 1, save.highestUnlocked);
  loadAndStartLevel(getLevel(endlessStart));
});

btnMenuPhoto.addEventListener('click', () => {
  openModal(modalPhoto);
});

btnMenuScores.addEventListener('click', () => {
  renderScoresModal();
  openModal(modalScores);
});

btnScoresPlayDaily.addEventListener('click', () => {
  loadAndStartLevel(getDailyLevel());
});

wireSegmentedGroup('scores-tab-seg', 'tab', (val) => {
  scoresTab = val === 'daily' ? 'daily' : val === 'global' ? 'global' : 'personal';
  renderScoresModal();
});

wireSegmentedGroup('lb-scope-seg', 'scope', (val) => {
  lbScope = val === 'daily' ? 'daily' : 'stage';
  void refreshGlobalLeaderboard();
});

btnLbIronman.addEventListener('click', () => {
  lbIronman = !lbIronman;
  btnLbIronman.setAttribute('aria-pressed', String(lbIronman));
  void refreshGlobalLeaderboard();
});

btnMenuSettings.addEventListener('click', () => {
  resetConfirmRow.hidden = true;
  btnResetRequest.hidden = false;
  handleFeedback.textContent = '';
  handleFeedback.className = 'handle-feedback';
  syncSettingsUi();
  openModal(modalSettings);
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
  feedbackHistoryList.textContent = '';
  for (const item of entries.slice(0, 3)) {
    const row = document.createElement('div');
    row.className = 'feedback-history-item';
    const tag = item.deliveryStatus === 'fallback' ? ' · issue' : '';
    row.textContent = `[${item.category}${tag}] #${item.levelId} · ${item.message}`;
    feedbackHistoryList.appendChild(row);
  }
}

function syncFeedbackForm(): void {
  const hasText = feedbackTextarea.value.trim().length > 0;
  feedbackCharCount.textContent = `${feedbackTextarea.value.length} / ${FEEDBACK_MAX_LENGTH}`;
  btnFeedbackSend.disabled = !hasText;
  btnFeedbackCopy.disabled = !hasText;
  btnFeedbackGithub.disabled = !hasText;
}

function openFeedbackModal(): void {
  const fbCtx = getFeedbackContext();
  const stageText = fbCtx.levelId > 0 ? `Level ${fbCtx.levelId} · ${fbCtx.levelName}` : fbCtx.levelName;
  feedbackContextChip.textContent = `${stageText} · ${fbCtx.clearedPercent}% · ${fbCtx.viewport}`;
  renderFeedbackHistory();
  syncFeedbackForm();
  openModal(modalFeedback);
}

btnMenuFeedback.addEventListener('click', openFeedbackModal);
btnSettingsFeedback.addEventListener('click', () => {
  closeModal(modalSettings);
  openFeedbackModal();
});
btnCloseFeedback.addEventListener('click', () => {
  closeModal(modalFeedback);
});
modalFeedback.addEventListener('click', (e) => {
  if (e.target === modalFeedback) closeModal(modalFeedback);
});

wireSegmentedGroup('feedback-cat-seg', 'cat', (val) => {
  feedbackCategory = (val as FeedbackCategory) || 'idea';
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
    saveFeedbackHistory({ ...payload, deliveryStatus: 'queued-unverified' });
    feedbackTextarea.value = '';
    syncFeedbackForm();
    renderFeedbackHistory();
    haptics.tapClick();
    showToast(result.unverified ? 'Feedback queued — thank you' : 'Feedback sent — thank you');
    closeModal(modalFeedback);
  } else {
    saveFeedbackHistory({ ...payload, deliveryStatus: 'fallback' });
    window.open(buildGitHubIssueUrl(payload), '_blank', 'noopener,noreferrer');
    showToast('Opened pre-filled GitHub issue');
    syncFeedbackForm();
    renderFeedbackHistory();
  }
});

btnFeedbackCopy.addEventListener('click', async () => {
  const payload = buildFeedbackPayload(feedbackCategory, feedbackTextarea.value, getFeedbackContext());
  if (!payload) return;
  const ok = await copyText(formatFeedbackText(payload));
  showToast(ok ? 'Report copied' : 'Copy unavailable — use GitHub issue');
});

btnFeedbackGithub.addEventListener('click', () => {
  const payload = buildFeedbackPayload(feedbackCategory, feedbackTextarea.value, getFeedbackContext());
  if (!payload) return;
  saveFeedbackHistory({ ...payload, deliveryStatus: 'fallback' });
  window.open(buildGitHubIssueUrl(payload), '_blank', 'noopener,noreferrer');
  renderFeedbackHistory();
});

btnMenuExit.addEventListener('click', () => {
  returnToMenuReset();
  haptics.tapClick();
  showToast('Returned to main menu');
});

// Top bar actions
btnMenu.addEventListener('click', () => {
  haptics.tapClick();
  openMenuScreen();
});

btnLevels.addEventListener('click', () => {
  renderLevelGrid();
  openModal(modalLevels);
});
btnCloseLevels.addEventListener('click', () => {
  closeModal(modalLevels);
});
modalLevels.addEventListener('click', (e) => {
  if (e.target === modalLevels) closeModal(modalLevels);
});

btnCloseScores.addEventListener('click', () => {
  closeModal(modalScores);
});
modalScores.addEventListener('click', (e) => {
  if (e.target === modalScores) closeModal(modalScores);
});

btnCloseSettings.addEventListener('click', () => {
  closeModal(modalSettings);
});
modalSettings.addEventListener('click', (e) => {
  if (e.target === modalSettings) closeModal(modalSettings);
});

// Settings toggles & safe reset
swHaptics.addEventListener('click', () => {
  save.hapticsEnabled = !save.hapticsEnabled;
  writeSaveData(save);
  syncSettingsUi();
  if (save.hapticsEnabled) haptics.tapClick();
});

swIosHaptics.addEventListener('click', () => {
  save.iosHapticsEnabled = !save.iosHapticsEnabled;
  writeSaveData(save);
  syncSettingsUi();
  if (save.hapticsEnabled && save.iosHapticsEnabled) haptics.tapClick();
});

btnTestIosHaptic.addEventListener('change', () => {
  if (btnTestIosHaptic.disabled || !haptics.canTestTapHaptic()) return;
  haptics.markDirectIosTouchHandled();
  if (haptics.isSupported() || !haptics.isLikelyIosTouch()) {
    haptics.tapClick();
  }
  showToast('Tap haptic sent');
});

for (const btn of [btnMenuPlay, btnMenuDaily, btnUndo, btnLift, btnSlot, btnShuffle]) {
  attachIosButtonSwitchOverlay(btn);
}

swReducedMotion.addEventListener('click', () => {
  save.reducedMotion = !save.reducedMotion;
  writeSaveData(save);
  syncSettingsUi();
});

swColorblind.addEventListener('click', () => {
  save.colorblindMarks = !save.colorblindMarks;
  writeSaveData(save);
  syncSettingsUi();
  if (menuOpen) syncMenuScreen();
  showToast(save.colorblindMarks ? 'Colorblind marks enabled' : 'Colorblind marks disabled');
});

swIronman.addEventListener('click', () => {
  save.ironmanMode = !save.ironmanMode;
  writeSaveData(save);
  if (engine.moves === 0 && engine.getClearedPercent() === 0) {
    engine.setIronman(Boolean(save.ironmanMode));
    syncStageMetrics();
    showToast(save.ironmanMode ? 'Ironman active on this stage' : 'Standard mode restored');
  } else {
    showToast(
      save.ironmanMode
        ? 'Ironman will apply on next stage or restart'
        : 'Standard mode will apply on next stage or restart'
    );
  }
  syncSettingsUi();
  syncHud();
});

btnSaveHandle.addEventListener('click', async () => {
  const checked = validateDisplayNameClient(inputLbHandle.value);
  if (!checked.ok) {
    handleFeedback.textContent = checked.error;
    handleFeedback.className = 'handle-feedback is-error';
    return;
  }
  save.playerDisplayName = checked.displayName;
  inputLbHandle.value = checked.displayName;
  notifyStorageWrite(writeSaveData(save));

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
    haptics.tapClick();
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
  const code = encodeSaveCode(save);
  if (await copyText(code)) {
    haptics.tapClick();
    showToast('Save code copied');
    return;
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
  cancelPendingWinSubmission();
  if (!isRunInProgress() && engine.moves === 0 && engine.getClearedPercent() === 0 && !engine.level.isCustom) {
    resetRunUiState();
    hasStartedRun = false;
    engine.loadLevel(getLevel(save.currentLevelId ?? save.highestUnlocked), {
      ironman: Boolean(save.ironmanMode),
    });
    syncStageMetrics();
  }
  syncHud();
  syncMenuScreen();
  haptics.tapClick();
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
  resetRunUiState();
  hasStartedRun = false;
  syncSettingsUi();
  engine.loadLevel(getLevel(1), { ironman: Boolean(save.ironmanMode) });
  syncStageMetrics();
  syncHud();
  closeModal(modalSettings);
  openMenuScreen();
  showToast('Progress reset');
});

btnRestart.addEventListener('click', () => {
  resetRunUiState();
  clearRunState();
  engine.loadLevel(engine.level, { ironman: Boolean(save.ironmanMode) });
  syncStageMetrics();
  haptics.tapClick();
  syncHud();
});

// Booster actions
btnUndo.addEventListener('click', () => {
  if (engine.undo()) {
    persistActiveRun();
    canvasDirty = true;
    syncHud();
  }
});
btnLift.addEventListener('click', () => {
  engine.toggleLiftMode();
  canvasDirty = true;
  syncHud();
});
btnSlot.addEventListener('click', () => {
  if (engine.useExtraSlot()) {
    showToast(`Expanded road to ${engine.maxRoadSlots} vehicles (-${SCORE_PENALTIES.extraSlot} score)`);
    persistActiveRun();
    canvasDirty = true;
    syncHud();
  }
});
btnShuffle.addEventListener('click', () => {
  if (engine.useShuffle()) {
    showToast('Vehicles shuffled');
    persistActiveRun();
    canvasDirty = true;
    syncHud();
  }
});

// Win & Gridlock modals
btnNextLevel.addEventListener('click', () => {
  const nextId =
    engine.level.isCustom || engine.level.dailyDate ? save.highestUnlocked : engine.level.id + 1;
  loadAndStartLevel(getLevel(nextId));
});
btnCopyChallenge.addEventListener('click', async () => {
  const text = lastWinSummaryText || buildChallengeSummary();
  const ok = await copyText(text);
  showToast(ok ? 'Challenge summary copied' : 'Copy unavailable on this browser');
});
btnReplayWin.addEventListener('click', () => {
  resetRunUiState();
  clearRunState();
  engine.loadLevel(engine.level, { ironman: Boolean(save.ironmanMode) });
  syncStageMetrics();
  syncHud();
});
btnWinMenu.addEventListener('click', returnToMenuReset);

btnLockUndo.addEventListener('click', () => {
  if (engine.undo()) {
    persistActiveRun();
    canvasDirty = true;
    syncHud();
  }
});
btnLockSlot.addEventListener('click', () => {
  if (engine.useExtraSlot()) {
    persistActiveRun();
    canvasDirty = true;
    syncHud();
  }
});
btnLockRestart.addEventListener('click', () => {
  resetRunUiState();
  clearRunState();
  engine.loadLevel(engine.level, { ironman: Boolean(save.ironmanMode) });
  syncStageMetrics();
  syncHud();
});
btnLockMenu.addEventListener('click', returnToMenuReset);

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
    1337,
    Boolean(save.colorblindMarks)
  );
  photoPreviewBox.textContent = '';
  photoPreviewBox.appendChild(previewCanvas);
  btnPlayPhoto.disabled = false;
}

btnClosePhoto.addEventListener('click', () => {
  closeModal(modalPhoto);
});
modalPhoto.addEventListener('click', (e) => {
  if (e.target === modalPhoto) closeModal(modalPhoto);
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

wireSegmentedGroup('photo-color-seg', 'colors', (val) => {
  photoColors = Number(val) || 5;
  rebuildPhotoPreview();
});

wireSegmentedGroup('photo-diff-seg', 'diff', (val) => {
  photoDiff = (val as PhotoDifficulty) || 'standard';
  rebuildPhotoPreview();
});

btnPlayPhoto.addEventListener('click', () => {
  if (!generatedPhotoLevel) return;
  loadAndStartLevel(generatedPhotoLevel);
});

// Animation loop (pauses both physics and canvas rendering while opaque Home Menu or modal is open)
let lastTs = performance.now();
let lastPct = -1;
let lastWraps = -1;
let lastCombo = -1;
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

  const isVisible = !menuOpen && !anyModalOpen();
  if (isVisible) {
    engine.update(dt, now);
    renderer.render(ctx!, cssW, cssH, dpr, engine, now, {
      colorblindMarks: Boolean(save.colorblindMarks),
    });
    canvasDirty = false;

    const pct = engine.getClearedPercent();
    if (
      pct !== lastPct ||
      engine.roadWraps !== lastWraps ||
      engine.combo !== lastCombo ||
      engine.status !== lastStatus ||
      (engine.isBoardCleared() && !winRecordedForRun)
    ) {
      lastPct = pct;
      lastWraps = engine.roadWraps;
      lastCombo = engine.combo;
      lastStatus = engine.status;
      syncHud();
    }

    if (engine.status === 'playing' && engine.moves > 0 && now - lastAutosaveMs >= 4000) {
      lastAutosaveMs = now;
      persistActiveRun();
    }
  } else if (canvasDirty) {
    renderer.render(ctx!, cssW, cssH, dpr, engine, now, {
      colorblindMarks: Boolean(save.colorblindMarks),
    });
    canvasDirty = false;
  }

  requestAnimationFrame(frame);
}

syncSettingsUi();
syncHud();
syncMenuScreen();
void (async () => {
  const [idbSave, idbRun, idbToken] = await Promise.all([
    hydrateSaveFromIdb(),
    hydrateRunFromIdb(),
    hydratePlayerTokenFromIdb(),
  ]);
  let changed = false;
  let syncedSettings = false;
  if (idbSave) {
    const merged = mergeSaveData(save, idbSave);
    if (hasSaveChanged(save, merged)) {
      save = merged;
      writeSaveData(save);
      syncSettingsUi();
      syncedSettings = true;
      changed = true;
    }
  }
  if (idbToken && !syncedSettings) {
    syncSettingsUi();
  }
  if (!hasStartedRun && engine.moves === 0 && engine.getClearedPercent() === 0 && idbRun) {
    engine.loadLevel(getLevel(idbRun.levelId), { ironman: Boolean(save.ironmanMode) });
    if (engine.restoreRunState(idbRun)) {
      syncStageMetrics();
      hasStartedRun = true;
      changed = true;
    }
  } else if (changed && !hasStartedRun && engine.moves === 0 && engine.getClearedPercent() === 0) {
    engine.loadLevel(getLevel(save.currentLevelId ?? save.highestUnlocked), {
      ironman: Boolean(save.ironmanMode),
    });
    syncStageMetrics();
  }
  if (changed) {
    syncHud();
    syncMenuScreen();
  }
})();
requestAnimationFrame(frame);
