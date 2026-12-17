import './styles.css';
import { GameEngine } from './game/engine';
import { HapticsEngine } from './game/haptics';
import { CAMPAIGN_LEVEL_COUNT, getLevel, listCampaignMeta } from './game/levels';
import { getColorDef } from './game/palette';
import { imageDataToSandLevel, type PhotoDifficulty } from './game/photoToLevel';
import {
  computeStageExitPads,
  computeStageLayout,
  GameRenderer,
} from './game/renderer';
import { SAND_HEIGHT, SAND_WIDTH } from './game/sandGrid';
import type { LevelDef, SaveData } from './game/types';
import { ICONS } from './ui/icons';
import { loadSaveData, writeSaveData } from './ui/storage';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Offline SW is optional
    });
  });
}

const save: SaveData = loadSaveData();
const haptics = new HapticsEngine(save.hapticsEnabled);
const engine = new GameEngine(getLevel(save.highestUnlocked), haptics);
const renderer = new GameRenderer();

const app = document.getElementById('app');
if (!app) throw new Error('Missing #app root');

app.innerHTML = `
  <div class="phone-shell">
    <header class="top-bar">
      <button type="button" class="level-trigger" id="btn-levels" aria-label="Select level">
        <span class="level-label" id="hud-level-label">Level 1 · Sunrise Cove</span>
        ${ICONS.chevronDown}
      </button>
      <div class="top-right">
        <div class="progress-pill" id="hud-pct">0%</div>
        <button type="button" class="icon-btn" id="btn-photo" aria-label="Photo puzzle" title="Photo puzzle">
          ${ICONS.photo}
        </button>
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
        <span class="booster-count" id="count-undo">Free</span>
        ${ICONS.undo}
        <span class="booster-name">Undo</span>
      </button>
      <button type="button" class="booster-btn" id="btn-lift">
        <span class="booster-count" id="count-lift">2</span>
        ${ICONS.lift}
        <span class="booster-name">Lift</span>
      </button>
      <button type="button" class="booster-btn" id="btn-slot">
        <span class="booster-count" id="count-slot">1</span>
        ${ICONS.plusSlot}
        <span class="booster-name">+1 Slot</span>
      </button>
      <button type="button" class="booster-btn" id="btn-shuffle">
        <span class="booster-count" id="count-shuffle">2</span>
        ${ICONS.shuffle}
        <span class="booster-name">Shuffle</span>
      </button>
    </footer>

    <div class="modal-backdrop is-centered" id="modal-win" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="win-title">
        <div class="modal-header">
          <h2 class="modal-title" id="win-title">Level cleared</h2>
        </div>
        <p class="modal-subtitle" id="win-subtitle">Sunrise Cove</p>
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
        </div>
      </div>
    </div>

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
        </div>
      </div>
    </div>

    <div class="modal-backdrop" id="modal-levels" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="levels-title">
        <div class="modal-header">
          <h2 class="modal-title" id="levels-title">Levels</h2>
          <button type="button" class="icon-btn" id="btn-close-levels" aria-label="Close">
            ${ICONS.close}
          </button>
        </div>
        <p class="modal-subtitle" id="levels-subtitle">Cleared 0 of 36 stages. Every stage is winnable without boosters.</p>
        <div class="chapter-list" id="level-grid"></div>
        <button type="button" class="btn-secondary" id="btn-endless-next">Play endless mosaic</button>
      </div>
    </div>

    <div class="modal-backdrop" id="modal-photo" hidden>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="photo-title">
        <div class="modal-header">
          <h2 class="modal-title" id="photo-title">Photo puzzle</h2>
          <button type="button" class="icon-btn" id="btn-close-photo" aria-label="Close">
            ${ICONS.close}
          </button>
        </div>
        <p class="modal-subtitle">Turn any picture from your phone into a solvable sand-bus stage.</p>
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
  </div>
`;

const canvas = document.getElementById('stage-canvas') as HTMLCanvasElement;
const stageWrap = document.getElementById('stage-wrap') as HTMLElement;
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('2D canvas unavailable');

const hudLevelLabel = document.getElementById('hud-level-label') as HTMLElement;
const hudPct = document.getElementById('hud-pct') as HTMLElement;
const toastEl = document.getElementById('toast-hint') as HTMLElement;

const btnLevels = document.getElementById('btn-levels') as HTMLButtonElement;
const btnPhoto = document.getElementById('btn-photo') as HTMLButtonElement;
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

const modalWin = document.getElementById('modal-win') as HTMLElement;
const winSubtitle = document.getElementById('win-subtitle') as HTMLElement;
const winMoves = document.getElementById('win-moves') as HTMLElement;
const winTime = document.getElementById('win-time') as HTMLElement;
const btnNextLevel = document.getElementById('btn-next-level') as HTMLButtonElement;
const btnReplayWin = document.getElementById('btn-replay-win') as HTMLButtonElement;

const modalGridlock = document.getElementById('modal-gridlock') as HTMLElement;
const btnLockUndo = document.getElementById('btn-lock-undo') as HTMLButtonElement;
const btnLockSlot = document.getElementById('btn-lock-slot') as HTMLButtonElement;
const btnLockRestart = document.getElementById('btn-lock-restart') as HTMLButtonElement;

const modalLevels = document.getElementById('modal-levels') as HTMLElement;
const levelsSubtitle = document.getElementById('levels-subtitle') as HTMLElement;
const levelGrid = document.getElementById('level-grid') as HTMLElement;
const btnCloseLevels = document.getElementById('btn-close-levels') as HTMLButtonElement;
const btnEndlessNext = document.getElementById('btn-endless-next') as HTMLButtonElement;

const modalPhoto = document.getElementById('modal-photo') as HTMLElement;
const btnClosePhoto = document.getElementById('btn-close-photo') as HTMLButtonElement;
const photoFileInput = document.getElementById('photo-file-input') as HTMLInputElement;
const btnPickPhoto = document.getElementById('btn-pick-photo') as HTMLButtonElement;
const photoPreviewBox = document.getElementById('photo-preview-box') as HTMLElement;
const btnPlayPhoto = document.getElementById('btn-play-photo') as HTMLButtonElement;

let toastTimer: number | null = null;
function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('is-visible');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, 1500);
}

let cssW = 390;
let cssH = 680;
let dpr = Math.min(2, window.devicePixelRatio || 1);

function syncStageMetrics(): void {
  const canAddSlot = engine.boosters.extraSlot > 0 && engine.maxRoadSlots < 6;
  const layout = computeStageLayout(
    cssW,
    cssH,
    engine.level.config.cols,
    engine.level.config.rows,
    canAddSlot
  );
  const roadCellNorm = layout.cellSize / Math.max(160, layout.sandInner.w);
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

function syncHud(): void {
  const title = engine.level.isCustom
    ? engine.level.name
    : `Level ${engine.level.id} · ${engine.level.name}`;
  hudLevelLabel.textContent = title;
  hudPct.textContent = `${engine.getClearedPercent()}%`;

  countUndo.textContent = engine.undoStack.length > 0 ? String(engine.undoStack.length) : '0';
  countLift.textContent = String(engine.boosters.lift);
  countSlot.textContent = String(engine.boosters.extraSlot);
  countShuffle.textContent = String(engine.boosters.shuffle);

  btnUndo.disabled = engine.undoStack.length === 0;
  btnLift.disabled = engine.boosters.lift <= 0 && !engine.liftMode;
  btnLift.classList.toggle('is-active', engine.liftMode);
  btnSlot.disabled = engine.boosters.extraSlot <= 0 || engine.maxRoadSlots >= 6;
  btnShuffle.disabled =
    engine.boosters.shuffle <= 0 || engine.parkedBuses.length <= 1;

  if (engine.status === 'won') {
    if (!winRecordedForRun) {
      winRecordedForRun = true;
      if (!engine.level.isCustom) {
        if (!save.completedLevels.includes(engine.level.id)) {
          save.completedLevels.push(engine.level.id);
        }
        if (engine.level.id + 1 > save.highestUnlocked) {
          save.highestUnlocked = engine.level.id + 1;
        }
        const prevBest = save.bestMovesByLevel[engine.level.id];
        if (prevBest === undefined || engine.moves < prevBest) {
          save.bestMovesByLevel[engine.level.id] = engine.moves;
        }
        writeSaveData(save);
      }
    }
    winSubtitle.textContent = title;
    winMoves.textContent = String(engine.moves);
    winTime.textContent = `${Math.max(1, Math.round(engine.elapsedSeconds))}s`;
    modalWin.hidden = false;
    modalGridlock.hidden = true;
  } else if (engine.status === 'gridlocked') {
    modalGridlock.hidden = false;
    btnLockUndo.disabled = engine.undoStack.length === 0;
    btnLockSlot.hidden = engine.boosters.extraSlot <= 0 || engine.maxRoadSlots >= 6;
  } else {
    modalWin.hidden = true;
    modalGridlock.hidden = true;
  }
}

function loadAndStartLevel(def: LevelDef): void {
  winRecordedForRun = false;
  engine.loadLevel(def);
  syncStageMetrics();
  syncHud();
}

function renderLevelGrid(): void {
  const meta = listCampaignMeta();
  const clearedCampaign = save.completedLevels.filter(
    (id) => id >= 1 && id <= CAMPAIGN_LEVEL_COUNT
  ).length;
  levelsSubtitle.textContent = `Cleared ${clearedCampaign} of ${CAMPAIGN_LEVEL_COUNT} stages. Every stage is winnable without boosters.`;

  levelGrid.innerHTML = '';
  const chapters = ['Coastal', 'Nature & Play', 'Gallery', 'Mega Lots'] as const;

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
      const isDone = save.completedLevels.includes(m.id);
      btn.className = `level-tile${isCurrent ? ' is-current' : ''}`;
      const metaBadge = m.mysteryCount > 0 ? `${m.colorCount}c · ?` : `${m.colorCount}c`;
      btn.innerHTML = `
        <span class="level-tile-top">
          <span>#${m.id}</span>
          ${isDone ? `<span class="level-tile-done">${ICONS.check}</span>` : `<span>${metaBadge}</span>`}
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

// Canvas input handling
canvas.addEventListener('pointerdown', (e) => {
  if (!modalWin.hidden || !modalGridlock.hidden || !modalLevels.hidden || !modalPhoto.hidden) {
    return;
  }
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  if (renderer.hitTestExtraSlotPill(x, y)) {
    if (engine.useExtraSlot()) {
      showToast('Expanded road to 6 vehicles');
      syncHud();
    }
    return;
  }

  const bus = renderer.hitTestParkedBus(engine, x, y);
  if (!bus) return;

  const res = engine.tapBus(bus.id);
  if (!res.ok) {
    if (res.reason === 'road_full') {
      showToast('Road is full');
    } else if (res.reason === 'blocked') {
      showToast('Path blocked by another vehicle');
    }
  }
  syncHud();
});

// Top bar actions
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

btnHaptics.addEventListener('click', () => {
  const next = !haptics.isEnabled();
  haptics.setEnabled(next);
  save.hapticsEnabled = next;
  writeSaveData(save);
  btnHaptics.setAttribute('aria-pressed', String(next));
  btnHaptics.innerHTML = next ? ICONS.hapticsOn : ICONS.hapticsOff;
  if (next) haptics.tapDispatch();
  showToast(next ? 'Haptics enabled' : 'Haptics muted');
});

btnRestart.addEventListener('click', () => {
  winRecordedForRun = false;
  engine.restartLevel();
  haptics.tapDispatch();
  syncHud();
});

// Booster actions
btnUndo.addEventListener('click', () => {
  if (engine.undo()) syncHud();
});
btnLift.addEventListener('click', () => {
  engine.toggleLiftMode();
  syncHud();
});
btnSlot.addEventListener('click', () => {
  if (engine.useExtraSlot()) {
    showToast('Expanded road to 6 vehicles');
    syncHud();
  }
});
btnShuffle.addEventListener('click', () => {
  if (engine.useShuffle()) {
    showToast('Buses shuffled');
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
  engine.restartLevel();
  syncHud();
});

btnLockUndo.addEventListener('click', () => {
  if (engine.undo()) syncHud();
});
btnLockSlot.addEventListener('click', () => {
  if (engine.useExtraSlot()) syncHud();
});
btnLockRestart.addEventListener('click', () => {
  winRecordedForRun = false;
  engine.restartLevel();
  syncHud();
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
  previewCanvas.width = SAND_WIDTH;
  previewCanvas.height = SAND_HEIGHT;
  previewCanvas.className = 'photo-preview-canvas';
  const pCtx = previewCanvas.getContext('2d');
  if (pCtx) {
    const img = pCtx.createImageData(SAND_WIDTH, SAND_HEIGHT);
    const cells = generatedPhotoLevel.sandCells;
    for (let i = 0; i < cells.length; i++) {
      const p = i * 4;
      const c = cells[i]!;
      if (c === 0) {
        img.data[p] = 236;
        img.data[p + 1] = 231;
        img.data[p + 2] = 220;
        img.data[p + 3] = 255;
      } else {
        const def = getColorDef(c);
        img.data[p] = def.rgb[0];
        img.data[p + 1] = def.rgb[1];
        img.data[p + 2] = def.rgb[2];
        img.data[p + 3] = 255;
      }
    }
    pCtx.putImageData(img, 0, 0);
  }
  photoPreviewBox.innerHTML = '';
  photoPreviewBox.appendChild(previewCanvas);
  btnPlayPhoto.disabled = false;
}

btnPhoto.addEventListener('click', () => {
  modalPhoto.hidden = false;
});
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
    const maxDim = 256;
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

// Animation loop
let lastTs = performance.now();
let lastPct = -1;
let lastStatus = engine.status;

function frame(now: number): void {
  const dt = (now - lastTs) / 1000;
  lastTs = now;

  engine.update(dt, now);
  renderer.render(ctx!, cssW, cssH, dpr, engine, now);

  const pct = engine.getClearedPercent();
  if (pct !== lastPct || engine.status !== lastStatus) {
    lastPct = pct;
    lastStatus = engine.status;
    syncHud();
  }

  requestAnimationFrame(frame);
}

syncHud();
requestAnimationFrame(frame);
