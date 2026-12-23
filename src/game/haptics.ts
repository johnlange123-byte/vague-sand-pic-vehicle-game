export type HapticEvent =
  | 'tap'
  | 'unblock'
  | 'reveal'
  | 'blocked'
  | 'lastSlot'
  | 'booster'
  | 'busFull'
  | 'gridlock'
  | 'win'
  | 'perfectWin';

const HAPTIC_PRIORITY: Record<HapticEvent, number> = {
  tap: 10,
  unblock: 20,
  reveal: 30,
  blocked: 40,
  lastSlot: 50,
  booster: 60,
  busFull: 70,
  gridlock: 80,
  win: 90,
  perfectWin: 95,
};

/**
 * Silent tactile feedback controller (zero audio anywhere in app).
 * Uses Web Vibration API where supported, with an optional experimental
 * iOS 18+ Safari `<input type="checkbox" switch>` tap fallback.
 */
export class HapticsEngine {
  private enabled: boolean;
  private iosExperimentalEnabled: boolean;
  private lastSandTickMs = 0;
  private directTouchSuppressDepth = 0;
  private pendingClickTap = false;
  private iosSwitchLabel: HTMLLabelElement | null = null;
  private pendingEvent: HapticEvent | null = null;

  constructor(enabled = true, iosExperimentalEnabled = true) {
    this.enabled = enabled;
    this.iosExperimentalEnabled = iosExperimentalEnabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled && this.isSupported()) {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignore browser gesture/permission rejections cleanly.
      }
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setIosExperimentalEnabled(enabled: boolean): void {
    this.iosExperimentalEnabled = enabled;
  }

  isIosExperimentalEnabled(): boolean {
    return this.iosExperimentalEnabled;
  }

  resetTick(): void {
    this.lastSandTickMs = 0;
    this.pendingEvent = null;
    this.pendingClickTap = false;
  }

  isSupported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  isIosSwitchFallbackActive(): boolean {
    return this.enabled && this.iosExperimentalEnabled && !this.isSupported();
  }

  isLikelyIosTouch(): boolean {
    if (typeof navigator === 'undefined') return false;
    return (
      /iP(hone|ad|od)/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)
    );
  }

  /**
   * Suppresses duplicate programmatic iOS switch clicks strictly within an active
   * direct-touch overlay callback so subsequent non-overlaid controls stay tactile.
   */
  withDirectIosTouchSuppressed(fn: () => void): void {
    this.pendingClickTap = false;
    this.directTouchSuppressDepth += 1;
    try {
      fn();
    } finally {
      this.directTouchSuppressDepth = Math.max(0, this.directTouchSuppressDepth - 1);
      this.pendingClickTap = false;
    }
  }

  clearPendingIosClickTap(): void {
    this.pendingClickTap = false;
  }

  canTestTapHaptic(): boolean {
    if (!this.enabled) return false;
    if (this.isSupported()) return true;
    return this.iosExperimentalEnabled;
  }

  flushPendingIosClickTap(): void {
    if (!this.pendingClickTap) return;
    this.pendingClickTap = false;
    this.triggerIosTap(false);
  }

  private ensureIosSwitchTrigger(): HTMLLabelElement | null {
    if (typeof document === 'undefined' || !document.body) return null;
    if (this.iosSwitchLabel && document.body.contains(this.iosSwitchLabel)) {
      return this.iosSwitchLabel;
    }

    const existingInput = document.getElementById('vspvg-ios-haptic-switch');
    if (existingInput) {
      const existingLabel = document.querySelector<HTMLLabelElement>(
        'label[for="vspvg-ios-haptic-switch"]'
      );
      if (existingLabel) {
        this.iosSwitchLabel = existingLabel;
        return existingLabel;
      }
    }

    const wrap = document.createElement('div');
    wrap.setAttribute('aria-hidden', 'true');
    // Keep switch inside viewport bounds so WebKit preserves native control tree
    wrap.style.cssText =
      'position:fixed;top:0;left:0;width:44px;height:28px;opacity:0;pointer-events:none;z-index:-1;margin:0;padding:0;';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'vspvg-ios-haptic-switch';
    input.tabIndex = -1;
    input.setAttribute('switch', '');
    input.setAttribute('aria-hidden', 'true');

    const label = document.createElement('label');
    label.htmlFor = input.id;
    label.setAttribute('aria-hidden', 'true');

    wrap.appendChild(input);
    wrap.appendChild(label);
    document.body.appendChild(wrap);
    this.iosSwitchLabel = label;
    return label;
  }

  private triggerIosTap(deferToClick = true): void {
    if (!this.isIosSwitchFallbackActive()) return;
    if (this.directTouchSuppressDepth > 0) {
      return;
    }
    if (deferToClick) {
      this.pendingClickTap = true;
    }
    try {
      const label = this.ensureIosSwitchTrigger();
      label?.click();
    } catch {
      // Ignore unsupported browsers cleanly.
    }
  }

  private vibrate(
    pattern: number | number[],
    allowIosGestureFallback = false,
    deferIosToClick = true
  ): void {
    if (!this.enabled) return;
    if (this.isSupported()) {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore browser gesture/permission rejections cleanly.
      }
      return;
    }
    if (allowIosGestureFallback) {
      this.triggerIosTap(deferIosToClick);
    }
  }

  /**
   * Queues a haptic event so multiple triggers in the same tap/sub-tick resolve
   * to the single highest-priority tactile cue rather than clobbering one another.
   */
  queueEvent(event: HapticEvent): void {
    if (!this.pendingEvent || HAPTIC_PRIORITY[event] > HAPTIC_PRIORITY[this.pendingEvent]) {
      this.pendingEvent = event;
    }
  }

  flushQueued(): void {
    const ev = this.pendingEvent;
    if (!ev) return;
    this.pendingEvent = null;
    switch (ev) {
      case 'tap':
        this.tapDispatch();
        break;
      case 'unblock':
        this.unblockChime();
        break;
      case 'reveal':
        this.revealPop();
        break;
      case 'blocked':
        this.blockedBump();
        break;
      case 'lastSlot':
        this.lastSlotWarning();
        break;
      case 'booster':
        this.boosterUse();
        break;
      case 'busFull':
        this.busFull();
        break;
      case 'gridlock':
        this.gridlockFail();
        break;
      case 'win':
        this.levelWin();
        break;
      case 'perfectWin':
        this.perfectWin();
        break;
    }
  }

  tapDispatch(): void {
    this.vibrate(12, true, true);
  }

  /**
   * Immediate tap haptic for DOM click handlers outside the canvas so no
   * deferred pendingClickTap leaks onto a later empty canvas tap.
   */
  tapClick(): void {
    this.vibrate(12, true, false);
  }

  unblockChime(): void {
    this.vibrate(8, true);
  }

  revealPop(): void {
    this.vibrate([10, 18, 12], true);
  }

  blockedBump(): void {
    this.vibrate([18, 28, 18], true);
  }

  lastSlotWarning(): void {
    this.vibrate([14, 18, 14], true);
  }

  sandTick(nowMs: number, fillRatio = 0): void {
    if (!Number.isFinite(nowMs)) return;
    // Reset cleanly if callers switch between epoch Date.now() and monotonic performance.now()
    if (nowMs < this.lastSandTickMs) {
      this.lastSandTickMs = 0;
    }
    const clampedFill = Math.max(0, Math.min(1, fillRatio));
    const minIntervalMs = 130 - clampedFill * 45; // 130ms -> 85ms as hopper approaches full
    if (nowMs - this.lastSandTickMs < minIntervalMs) return;
    this.lastSandTickMs = nowMs;
    this.vibrate(9, false);
  }

  busFull(): void {
    this.vibrate([14, 24, 24], false);
  }

  boosterUse(): void {
    this.vibrate([12, 20, 16], true);
  }

  levelWin(): void {
    this.vibrate([20, 40, 20, 40, 45], false);
  }

  perfectWin(): void {
    this.vibrate([18, 30, 18, 30, 24, 34, 52], false);
  }

  gridlockFail(): void {
    this.vibrate([40, 35, 55], false);
  }
}
