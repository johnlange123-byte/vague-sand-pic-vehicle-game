/**
 * Silent tactile feedback controller (zero audio anywhere in app).
 * Uses Web Vibration API where supported, with an optional experimental
 * iOS 18+ Safari `<input type="checkbox" switch>` tap fallback.
 */
export class HapticsEngine {
  private enabled: boolean;
  private iosExperimentalEnabled: boolean;
  private lastSandTickMs = 0;
  private iosSwitchLabel: HTMLLabelElement | null = null;

  constructor(enabled = true, iosExperimentalEnabled = true) {
    this.enabled = enabled;
    this.iosExperimentalEnabled = iosExperimentalEnabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled && this.isSupported()) {
      navigator.vibrate(0);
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

  isSupported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  private ensureIosSwitchTrigger(): HTMLLabelElement | null {
    if (typeof document === 'undefined' || !document.body) return null;
    if (this.iosSwitchLabel && document.body.contains(this.iosSwitchLabel)) {
      return this.iosSwitchLabel;
    }

    const wrap = document.createElement('div');
    wrap.setAttribute('aria-hidden', 'true');
    wrap.style.cssText =
      'position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-9999px;top:0;';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'vspvg-ios-haptic-switch';
    input.tabIndex = -1;
    input.setAttribute('switch', '');

    const label = document.createElement('label');
    label.htmlFor = input.id;

    wrap.appendChild(input);
    wrap.appendChild(label);
    document.body.appendChild(wrap);
    this.iosSwitchLabel = label;
    return label;
  }

  private triggerIosTap(): void {
    if (!this.enabled || !this.iosExperimentalEnabled || this.isSupported()) return;
    try {
      const label = this.ensureIosSwitchTrigger();
      label?.click();
    } catch {
      // Ignore unsupported browsers cleanly.
    }
  }

  private vibrate(pattern: number | number[], allowIosGestureFallback = false): void {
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
      this.triggerIosTap();
    }
  }

  tapDispatch(): void {
    this.vibrate(12, true);
  }

  blockedBump(): void {
    this.vibrate([18, 28, 18], true);
  }

  sandTick(nowMs: number): void {
    if (nowMs - this.lastSandTickMs < 110) return;
    this.lastSandTickMs = nowMs;
    this.vibrate(6, false);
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

  gridlockFail(): void {
    this.vibrate([40, 35, 55], false);
  }
}
