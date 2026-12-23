import { ICONS } from './icons';
import { buildUtilityModalsHtml } from './modalTemplates';

export function buildAppShellHtml(campaignLevelCount: number): string {
  return `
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
      <button type="button" class="road-speed-btn" id="btn-speed-up" aria-label="Hold to speed up buses" aria-pressed="false" title="Hold to speed up">
        ${ICONS.fastForward}
        <span class="road-speed-label" id="speed-up-label">2.5×</span>
      </button>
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
          <div class="menu-progress-chip" id="menu-progress-chip">0 / ${campaignLevelCount}</div>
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
    ${buildUtilityModalsHtml(campaignLevelCount)}
  </div>
`;
}
