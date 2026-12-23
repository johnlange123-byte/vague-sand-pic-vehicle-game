import type { GameEngine } from '../game/engine';
import type { HapticsEngine } from '../game/haptics';
import { computeIosLotOverlayBounds, type GameRenderer } from '../game/renderer';

export interface StageControlsDeps {
  engine: GameEngine;
  haptics: HapticsEngine;
  renderer: GameRenderer;
  canvas: HTMLCanvasElement;
  iosLotHaptic: HTMLInputElement;
  btnSpeedUp: HTMLButtonElement;
  speedUpLabel: HTMLElement;
  getCssH: () => number;
  isOverlayOpen: () => boolean;
  onStageTap: (clientX: number, clientY: number) => void;
}

export interface StageControlsController {
  syncSpeedButton: () => void;
  releaseSpeedUp: () => void;
  syncIosLotOverlay: (layoutArg?: ReturnType<GameRenderer['getLayout']>) => void;
  layoutSpeedButton: (rect: { x: number; y: number; w: number; h: number }) => void;
  attachIosButtonSwitchOverlay: (btn: HTMLButtonElement) => void;
}

export function createStageControls(deps: StageControlsDeps): StageControlsController {
  const {
    engine,
    haptics,
    renderer,
    canvas,
    iosLotHaptic,
    btnSpeedUp,
    speedUpLabel,
    getCssH,
    isOverlayOpen,
    onStageTap,
  } = deps;

  const iosButtonOverlays: Array<{ btn: HTMLButtonElement; ov: HTMLInputElement }> = [];

  function syncSpeedButton(): void {
    const auto = engine.isAutoSpeedUpActive();
    const manual = engine.manualSpeedUp;
    const playable = engine.status === 'playing' && !isOverlayOpen();
    btnSpeedUp.hidden = !playable;
    btnSpeedUp.setAttribute('aria-pressed', String(manual));
    btnSpeedUp.classList.toggle('is-holding', manual);
    btnSpeedUp.classList.toggle('is-auto', auto && !manual);
    btnSpeedUp.classList.toggle('is-boosted', auto && manual);
    speedUpLabel.textContent = auto && manual ? '3.5×' : auto ? 'Auto' : '2.5×';
  }

  function releaseSpeedUp(): void {
    if (engine.manualSpeedUp) {
      engine.setManualSpeedUp(false);
      syncSpeedButton();
    }
  }

  function syncIosLotOverlay(layoutArg?: ReturnType<GameRenderer['getLayout']>): void {
    const layout = layoutArg ?? renderer.getLayout();
    const bounds =
      haptics.isIosSwitchFallbackActive() &&
      haptics.isLikelyIosTouch() &&
      !isOverlayOpen() &&
      layout !== null
        ? computeIosLotOverlayBounds(getCssH(), layout)
        : null;
    iosLotHaptic.hidden = bounds === null;
    if (bounds) {
      iosLotHaptic.style.top = `${bounds.top}px`;
      iosLotHaptic.style.height = `${bounds.height}px`;
    }
    const showBtnOverlays = haptics.isIosSwitchFallbackActive() && haptics.isLikelyIosTouch();
    for (const { btn, ov } of iosButtonOverlays) {
      const disabled = btn.disabled;
      ov.disabled = disabled;
      ov.hidden = !showBtnOverlays || disabled;
    }
  }

  function layoutSpeedButton(rect: { x: number; y: number; w: number; h: number }): void {
    btnSpeedUp.style.left = `${rect.x}px`;
    btnSpeedUp.style.top = `${rect.y}px`;
    btnSpeedUp.style.width = `${rect.w}px`;
    btnSpeedUp.style.height = `${rect.h}px`;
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
      haptics.clearPendingIosClickTap();
    });
    ov.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.disabled) {
        e.preventDefault();
        return;
      }
      haptics.withDirectIosTouchSuppressed(() => {
        btn.click();
      });
    });
    btn.appendChild(ov);
    iosButtonOverlays.push({ btn, ov });
  }

  canvas.addEventListener('pointerdown', (e) => {
    haptics.clearPendingIosClickTap();
    onStageTap(e.clientX, e.clientY);
  });
  canvas.addEventListener('click', () => {
    haptics.flushPendingIosClickTap();
  });
  iosLotHaptic.addEventListener('pointerdown', (e) => {
    haptics.withDirectIosTouchSuppressed(() => onStageTap(e.clientX, e.clientY));
  });

  btnSpeedUp.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      btnSpeedUp.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic env */
    }
    engine.setManualSpeedUp(true);
    haptics.tapClick();
    syncSpeedButton();
  });
  for (const evName of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    btnSpeedUp.addEventListener(evName, (e) => {
      e.stopPropagation();
      releaseSpeedUp();
    });
  }
  btnSpeedUp.addEventListener('contextmenu', (e) => e.preventDefault());
  btnSpeedUp.addEventListener('keydown', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (!engine.manualSpeedUp) {
      engine.setManualSpeedUp(true);
      syncSpeedButton();
    }
  });
  btnSpeedUp.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') releaseSpeedUp();
  });
  btnSpeedUp.addEventListener('blur', releaseSpeedUp);
  window.addEventListener('blur', releaseSpeedUp);

  return {
    syncSpeedButton,
    releaseSpeedUp,
    syncIosLotOverlay,
    layoutSpeedButton,
    attachIosButtonSwitchOverlay,
  };
}
