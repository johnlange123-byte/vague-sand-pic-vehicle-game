/**
 * Silent tactile feedback via Web Vibration API (no audio anywhere in app).
 */
export class HapticsEngine {
  private enabled: boolean;
  private lastSandTickMs = 0;

  constructor(enabled = true) {
    this.enabled = enabled;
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

  isSupported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  private vibrate(pattern: number | number[]): void {
    if (!this.enabled || !this.isSupported()) return;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore browser gesture/permission rejections cleanly.
    }
  }

  tapDispatch(): void {
    this.vibrate(12);
  }

  blockedBump(): void {
    this.vibrate([18, 28, 18]);
  }

  sandTick(nowMs: number): void {
    if (nowMs - this.lastSandTickMs < 110) return;
    this.lastSandTickMs = nowMs;
    this.vibrate(6);
  }

  busFull(): void {
    this.vibrate([14, 24, 24]);
  }

  boosterUse(): void {
    this.vibrate([12, 20, 16]);
  }

  levelWin(): void {
    this.vibrate([20, 40, 20, 40, 45]);
  }

  gridlockFail(): void {
    this.vibrate([40, 35, 55]);
  }
}
