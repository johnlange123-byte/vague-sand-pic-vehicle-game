import type { GameEngine } from '../game/engine';
import { formatUtcDateKey } from '../game/levels';
import { type LevelDef, type MedalTier, type RunAssists, SCORE_PENALTIES } from '../game/types';

export const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof window !== 'undefined' && window.isSecureContext && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback to offscreen textarea execCommand('copy') below
  }
  if (typeof document === 'undefined' || !document.body) return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  try {
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange?.(0, text.length);
    return typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    return false;
  } finally {
    if (ta.parentNode) ta.parentNode.removeChild(ta);
    else ta.remove?.();
  }
}

export interface RafScheduler {
  schedule: () => void;
  isScheduled: () => boolean;
}

export function createRafScheduler(
  onFrame: (now: number) => boolean,
  requestFrame: (cb: FrameRequestCallback) => number = (cb) => requestAnimationFrame(cb)
): RafScheduler {
  let rafId: number | null = null;
  const tick = (now: number): void => {
    rafId = null;
    if (onFrame(now)) {
      schedule();
    }
  };
  const schedule = (): void => {
    if (rafId !== null) return;
    rafId = requestFrame(tick);
  };
  return {
    schedule,
    isScheduled: () => rafId !== null,
  };
}

export function wireSegmentedGroup(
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

export function appendStaticIcon(
  parent: HTMLElement,
  className: string,
  svg: string,
  title?: string
): void {
  const span = document.createElement('span');
  span.className = className;
  if (title) span.title = title;
  span.innerHTML = svg;
  parent.appendChild(span);
}

export function getPreviousUtcDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return formatUtcDateKey(dt);
}

export function formatAssistBreakdown(assists: RunAssists): string {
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

export function formatMedalLabel(medal: MedalTier): string {
  if (medal === 'gold') return 'Gold';
  if (medal === 'silver') return 'Silver';
  if (medal === 'bronze') return 'Bronze';
  return 'Clear';
}

export function formatLevelTitle(level: LevelDef): string {
  if (level.dailyDate) return `Daily · ${level.dailyDate}`;
  return level.isCustom ? level.name : `Level ${level.id} · ${level.name}`;
}

export function buildChallengeSummary(engine: GameEngine): string {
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
