import { describe, expect, it, vi } from 'vitest';
import { HapticsEngine } from '../haptics';

describe('HapticsEngine and iOS switch fallback', () => {
  it('fires iOS switch fallback on unblock/reveal, deduplicates direct touch, and keeps background cues silent', () => {
    const clickSpy = vi.fn();
    const fakeLabel = { click: clickSpy } as unknown as HTMLLabelElement;
    const fakeInput = {
      type: '',
      id: '',
      tabIndex: 0,
      setAttribute: vi.fn(),
    };
    const fakeWrap = {
      style: { cssText: '' },
      setAttribute: vi.fn(),
      appendChild: vi.fn(),
    };
    const fakeBody = {
      contains: () => true,
      appendChild: vi.fn(),
    };
    const origDocument = globalThis.document;
    const origNavigator = globalThis.navigator;

    vi.stubGlobal('document', {
      body: fakeBody,
      getElementById: () => fakeInput,
      querySelector: () => fakeLabel,
      createElement: (tag: string) =>
        tag === 'label' ? fakeLabel : tag === 'input' ? fakeInput : fakeWrap,
    });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    try {
      const h = new HapticsEngine(true, true);
      expect(h.isSupported()).toBe(false);
      expect(h.isIosSwitchFallbackActive()).toBe(true);
      expect(h.isLikelyIosTouch()).toBe(true);

      // Previously suppressed unblock/reveal now fire iOS switch fallback
      h.unblockChime();
      h.revealPop();
      expect(clickSpy).toHaveBeenCalledTimes(2);

      // Direct-touch switch tap suppresses duplicate programmatic label.click() only inside the scoped dispatch
      clickSpy.mockClear();
      h.withDirectIosTouchSuppressed(() => {
        h.tapDispatch();
      });
      expect(clickSpy).not.toHaveBeenCalled();

      // Pending pointerdown tap flushes cleanly on trusted click outside direct-touch suppression
      clickSpy.mockClear();
      h.tapDispatch();
      expect(clickSpy).toHaveBeenCalledTimes(1);
      h.flushPendingIosClickTap();
      expect(clickSpy).toHaveBeenCalledTimes(2);

      // Background cues remain strictly silent on iOS fallback
      clickSpy.mockClear();
      h.sandTick(1000, 0.5);
      h.busFull();
      h.levelWin();
      expect(clickSpy).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('document', origDocument);
      vi.stubGlobal('navigator', origNavigator);
    }
  });


  it('prevents non-canvas click taps from leaving a phantom pendingClickTap and gates test haptic availability', () => {
    const clickSpy = vi.fn();
    const fakeWrap = { style: { cssText: '' }, setAttribute: vi.fn(), appendChild: vi.fn() };
    const fakeInput = {
      type: '',
      id: '',
      tabIndex: 0,
      setAttribute: vi.fn(),
    };
    const fakeLabel = { htmlFor: '', setAttribute: vi.fn(), click: clickSpy };
    const fakeBody = { contains: () => true, appendChild: vi.fn() };
    const origDocument = globalThis.document;
    const origNavigator = globalThis.navigator;
    vi.stubGlobal('document', {
      body: fakeBody,
      getElementById: () => fakeInput,
      querySelector: () => fakeLabel,
      createElement: (tag: string) =>
        tag === 'label' ? fakeLabel : tag === 'input' ? fakeInput : fakeWrap,
    });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    try {
      const h = new HapticsEngine(true, true);
      expect(h.canTestTapHaptic()).toBe(true);

      // Non-canvas click (e.g. btnRestart) fires immediately without queuing a phantom canvas click tap
      h.tapClick();
      expect(clickSpy).toHaveBeenCalledTimes(1);
      h.flushPendingIosClickTap();
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // Direct-touch dedup suppresses duplicate overlaid button click inside scoped callback
      clickSpy.mockClear();
      h.withDirectIosTouchSuppressed(() => {
        h.tapClick();
      });
      expect(clickSpy).not.toHaveBeenCalled();

      // Pointerdown tap cleared by a fresh pointerdown does not replay on next click
      clickSpy.mockClear();
      h.tapDispatch();
      expect(clickSpy).toHaveBeenCalledTimes(1);
      h.clearPendingIosClickTap();
      h.flushPendingIosClickTap();
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // canTestTapHaptic tracks both master and experimental iOS toggles
      h.setIosExperimentalEnabled(false);
      expect(h.canTestTapHaptic()).toBe(false);
      h.setIosExperimentalEnabled(true);
      h.setEnabled(false);
      expect(h.canTestTapHaptic()).toBe(false);
      // Non-vibrate, non-iOS browsers must disable Test when iOS experimental fallback is off
      vi.stubGlobal('navigator', {
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      });
      const desktopSafariOff = new HapticsEngine(true, false);
      expect(desktopSafariOff.canTestTapHaptic()).toBe(false);
    } finally {
      vi.stubGlobal('document', origDocument);
      vi.stubGlobal('navigator', origNavigator);
    }
  });

  it('does not mute unrelated non-overlaid tapClick() within 250ms of an overlaid control touch', () => {
    const clickSpy = vi.fn();
    const fakeWrap = { style: { cssText: '' }, setAttribute: vi.fn(), appendChild: vi.fn() };
    const fakeInput = { type: '', id: '', tabIndex: 0, setAttribute: vi.fn() };
    const fakeLabel = { htmlFor: '', setAttribute: vi.fn(), click: clickSpy };
    const fakeBody = { contains: () => true, appendChild: vi.fn() };
    const origDocument = globalThis.document;
    const origNavigator = globalThis.navigator;
    vi.stubGlobal('document', {
      body: fakeBody,
      getElementById: () => fakeInput,
      querySelector: () => fakeLabel,
      createElement: (tag: string) =>
        tag === 'label' ? fakeLabel : tag === 'input' ? fakeInput : fakeWrap,
    });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    try {
      const h = new HapticsEngine(true, true);
      // Simulate an overlaid control firing, then an unrelated button tapClick() immediately afterward
      clickSpy.mockClear();
      h.withDirectIosTouchSuppressed(() => {
        h.tapClick();
      });
      expect(clickSpy).not.toHaveBeenCalled();
      h.tapClick();
      expect(clickSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
      vi.stubGlobal('document', origDocument);
      vi.stubGlobal('navigator', origNavigator);
    }
  });

});
