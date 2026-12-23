import { FEEDBACK_MAX_LENGTH } from './feedback';
import { ICONS } from './icons';

export function buildUtilityModalsHtml(campaignLevelCount: number): string {
  return `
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
              <span class="stat-value" id="score-campaign">0 / ${campaignLevelCount}</span>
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
  `;
}
