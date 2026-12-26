import type { GameEngine } from '../game/engine';
import type { HapticsEngine } from '../game/haptics';
import {
  CAMPAIGN_LEVEL_COUNT,
  getChapterMeta,
  getLevel,
  listCampaignMeta,
} from '../game/levels';
import { imageDataToSandLevel, type PhotoDifficulty } from '../game/photoToLevel';
import { renderSandPreview } from '../game/renderer';
import type { LevelDef, SaveData } from '../game/types';
import { appendStaticIcon, copyText, el, wireSegmentedGroup } from './domHelpers';
import {
  buildFeedbackPayload,
  buildGitHubIssueUrl,
  FEEDBACK_MAX_LENGTH,
  type FeedbackCategory,
  formatFeedbackText,
  loadFeedbackHistory,
  saveFeedbackHistory,
  submitFeedback,
} from './feedback';
import { ICONS } from './icons';

export const MAX_PHOTO_IMPORT_BYTES = 20 * 1024 * 1024;

export interface PhotoImportFileLike {
  name: string;
  type: string;
  size: number;
}

export type PhotoImportValidationResult =
  | { ok: true }
  | { ok: false; reason: 'svg' | 'too_large' | 'unsupported_type'; message: string };

export function validatePhotoImportFile(file: PhotoImportFileLike): PhotoImportValidationResult {
  const name = (file.name || '').trim();
  const mime = (file.type || '').trim().toLowerCase().split(';')[0]!.trim();

  if (mime === 'image/svg+xml' || mime === 'image/svg' || /\.svgz?$/i.test(name)) {
    return {
      ok: false,
      reason: 'svg',
      message: 'SVG files are not supported — choose a PNG, JPEG, or WebP image',
    };
  }

  if (mime && !mime.startsWith('image/')) {
    return {
      ok: false,
      reason: 'unsupported_type',
      message: 'Please choose an image file (PNG, JPEG, or WebP)',
    };
  }

  if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_PHOTO_IMPORT_BYTES) {
    return {
      ok: false,
      reason: 'too_large',
      message: 'Image is too large (max 20 MB)',
    };
  }

  return { ok: true };
}

export interface UtilityModalsDeps {
  engine: GameEngine;
  haptics: HapticsEngine;
  getSave: () => SaveData;
  getViewportSize: () => { w: number; h: number };
  openModal: (modal: HTMLElement) => void;
  closeModal: (modal: HTMLElement) => void;
  loadAndStartLevel: (def: LevelDef) => void;
  showToast: (msg: string) => void;
}

export function createUtilityModalsController(deps: UtilityModalsDeps) {
  // Levels modal
  const modalLevels = el('modal-levels');
  const levelsSubtitle = el('levels-subtitle');
  const levelGrid = el('level-grid');
  const btnCloseLevels = el<HTMLButtonElement>('btn-close-levels');
  const btnEndlessNext = el<HTMLButtonElement>('btn-endless-next');

  function renderLevelGrid(): void {
    const save = deps.getSave();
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
        const isCurrent =
          !deps.engine.level.isCustom &&
          !deps.engine.level.dailyDate &&
          deps.engine.level.id === m.id;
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
          deps.loadAndStartLevel(getLevel(m.id));
        });
        grid.appendChild(btn);
      }

      section.appendChild(grid);
      levelGrid.appendChild(section);
    }

    const endlessStart = Math.max(CAMPAIGN_LEVEL_COUNT + 1, save.highestUnlocked);
    btnEndlessNext.textContent = `Play endless mosaic #${endlessStart}`;
  }

  btnEndlessNext.addEventListener('click', () => {
    const endlessStart = Math.max(CAMPAIGN_LEVEL_COUNT + 1, deps.getSave().highestUnlocked);
    deps.loadAndStartLevel(getLevel(endlessStart));
  });
  btnCloseLevels.addEventListener('click', () => {
    deps.closeModal(modalLevels);
  });
  modalLevels.addEventListener('click', (e) => {
    if (e.target === modalLevels) deps.closeModal(modalLevels);
  });

  // Photo modal
  const modalPhoto = el('modal-photo');
  const btnClosePhoto = el<HTMLButtonElement>('btn-close-photo');
  const photoFileInput = el<HTMLInputElement>('photo-file-input');
  const btnPickPhoto = el<HTMLButtonElement>('btn-pick-photo');
  const photoPreviewBox = el('photo-preview-box');
  const btnPlayPhoto = el<HTMLButtonElement>('btn-play-photo');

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
      Boolean(deps.getSave().colorblindMarks)
    );
    photoPreviewBox.textContent = '';
    photoPreviewBox.appendChild(previewCanvas);
    btnPlayPhoto.disabled = false;
  }

  btnClosePhoto.addEventListener('click', () => {
    deps.closeModal(modalPhoto);
  });
  modalPhoto.addEventListener('click', (e) => {
    if (e.target === modalPhoto) deps.closeModal(modalPhoto);
  });
  btnPickPhoto.addEventListener('click', () => {
    photoFileInput.click();
  });

  photoFileInput.addEventListener('change', () => {
    const file = photoFileInput.files?.[0];
    if (!file) return;
    const validation = validatePhotoImportFile(file);
    if (!validation.ok) {
      photoFileInput.value = '';
      deps.showToast(validation.message);
      return;
    }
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
    img.onerror = () => {
      URL.revokeObjectURL(url);
      deps.showToast('Could not read that image');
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
    deps.loadAndStartLevel(generatedPhotoLevel);
  });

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

  let feedbackCategory: FeedbackCategory = 'idea';

  function getFeedbackContext() {
    const vp = deps.getViewportSize();
    return {
      levelId: deps.engine.level.id,
      levelName: deps.engine.level.name,
      clearedPercent: deps.engine.getClearedPercent(),
      viewport: `${Math.round(vp.w)}x${Math.round(vp.h)}`,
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
    deps.openModal(modalFeedback);
  }

  btnCloseFeedback.addEventListener('click', () => {
    deps.closeModal(modalFeedback);
  });
  modalFeedback.addEventListener('click', (e) => {
    if (e.target === modalFeedback) deps.closeModal(modalFeedback);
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
      deps.haptics.tapClick();
      deps.showToast(result.unverified ? 'Feedback queued — thank you' : 'Feedback sent — thank you');
      deps.closeModal(modalFeedback);
    } else {
      saveFeedbackHistory({ ...payload, deliveryStatus: 'fallback' });
      window.open(buildGitHubIssueUrl(payload), '_blank', 'noopener,noreferrer');
      deps.showToast('Opened pre-filled GitHub issue');
      syncFeedbackForm();
      renderFeedbackHistory();
    }
  });

  btnFeedbackCopy.addEventListener('click', async () => {
    const payload = buildFeedbackPayload(feedbackCategory, feedbackTextarea.value, getFeedbackContext());
    if (!payload) return;
    const ok = await copyText(formatFeedbackText(payload));
    deps.showToast(ok ? 'Report copied' : 'Copy unavailable — use GitHub issue');
  });

  btnFeedbackGithub.addEventListener('click', () => {
    const payload = buildFeedbackPayload(feedbackCategory, feedbackTextarea.value, getFeedbackContext());
    if (!payload) return;
    saveFeedbackHistory({ ...payload, deliveryStatus: 'fallback' });
    window.open(buildGitHubIssueUrl(payload), '_blank', 'noopener,noreferrer');
    renderFeedbackHistory();
  });

  return {
    modalLevels,
    modalPhoto,
    modalFeedback,
    openLevelsModal: () => {
      renderLevelGrid();
      deps.openModal(modalLevels);
    },
    openPhotoModal: () => {
      deps.openModal(modalPhoto);
    },
    openFeedbackModal,
  };
}
