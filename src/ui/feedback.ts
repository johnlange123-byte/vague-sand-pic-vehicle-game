export type FeedbackCategory = 'idea' | 'bug' | 'level';

export interface FeedbackContext {
  levelId: number;
  levelName: string;
  clearedPercent: number;
  viewport: string;
  userAgent: string;
}

export interface FeedbackPayload extends FeedbackContext {
  timestamp: string;
  category: FeedbackCategory;
  message: string;
  deliveryStatus?: 'queued-unverified' | 'fallback';
}

export interface FeedbackSubmitResult {
  ok: boolean;
  fallback: boolean;
  unverified?: boolean;
  error?: string;
}

export const FEEDBACK_STORAGE_KEY = 'vspvg-feedback-log-v1';
export const GITHUB_ISSUES_URL =
  'https://github.com/johnlange123-byte/vague-sand-pic-vehicle-game/issues/new';
export const FEEDBACK_MAX_LENGTH = 600;
const FEEDBACK_HISTORY_LIMIT = 10;

const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  idea: 'Idea',
  bug: 'Bug',
  level: 'Level issue',
};

function isFeedbackCategory(val: unknown): val is FeedbackCategory {
  return val === 'idea' || val === 'bug' || val === 'level';
}

function sanitizeFeedbackEntry(val: unknown): FeedbackPayload | null {
  if (!val || typeof val !== 'object') return null;
  const item = val as Record<string, unknown>;
  if (!isFeedbackCategory(item.category) || typeof item.message !== 'string') return null;
  const message = item.message.trim().slice(0, FEEDBACK_MAX_LENGTH);
  if (!message) return null;
  const deliveryStatus =
    item.deliveryStatus === 'queued-unverified' || item.deliveryStatus === 'fallback'
      ? item.deliveryStatus
      : undefined;
  const out: FeedbackPayload = {
    timestamp: typeof item.timestamp === 'string' ? item.timestamp.slice(0, 40) : '',
    category: item.category,
    message,
    levelId:
      typeof item.levelId === 'number' && Number.isFinite(item.levelId)
        ? Math.max(0, Math.floor(item.levelId))
        : 0,
    levelName: typeof item.levelName === 'string' ? item.levelName.slice(0, 120) : '',
    clearedPercent:
      typeof item.clearedPercent === 'number' && Number.isFinite(item.clearedPercent)
        ? Math.max(0, Math.min(100, Math.round(item.clearedPercent)))
        : 0,
    viewport: typeof item.viewport === 'string' ? item.viewport.slice(0, 40) : '',
    userAgent: typeof item.userAgent === 'string' ? item.userAgent.slice(0, 180) : '',
  };
  if (deliveryStatus) out.deliveryStatus = deliveryStatus;
  return out;
}

export function getFeedbackWebhookUrl(): string {
  const raw = import.meta.env?.VITE_FEEDBACK_WEBHOOK_URL;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function buildFeedbackPayload(
  category: FeedbackCategory,
  rawMessage: string,
  context: FeedbackContext,
  timestamp = new Date().toISOString()
): FeedbackPayload | null {
  const message = rawMessage.trim().slice(0, FEEDBACK_MAX_LENGTH);
  if (!message) return null;

  return {
    timestamp,
    category,
    message,
    levelId: context.levelId,
    levelName: context.levelName,
    clearedPercent: Math.max(0, Math.min(100, Math.round(context.clearedPercent))),
    viewport: context.viewport,
    userAgent: context.userAgent.slice(0, 180),
  };
}

export function formatFeedbackText(payload: FeedbackPayload): string {
  const catLabel = CATEGORY_LABELS[payload.category];
  const stageLabel =
    payload.levelId > 0
      ? `Level ${payload.levelId} (${payload.levelName})`
      : `Custom (${payload.levelName})`;
  return [
    `[${catLabel}] ${stageLabel} · ${payload.clearedPercent}% cleared`,
    `Attached metadata — Viewport: ${payload.viewport} | Time: ${payload.timestamp}`,
    `Browser: ${payload.userAgent}`,
    '',
    payload.message,
  ].join('\n');
}

export function buildGitHubIssueUrl(payload: FeedbackPayload): string {
  const catTag = CATEGORY_LABELS[payload.category];
  const snippet = payload.message.replace(/\s+/g, ' ').slice(0, 64);
  const title = `[${catTag}] ${snippet}`;
  const body = formatFeedbackText(payload);
  return `${GITHUB_ISSUES_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

export function loadFeedbackHistory(): FeedbackPayload[] {
  try {
    const raw = localStorage.getItem(FEEDBACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: FeedbackPayload[] = [];
    for (const entry of parsed) {
      const clean = sanitizeFeedbackEntry(entry);
      if (clean) out.push(clean);
      if (out.length >= FEEDBACK_HISTORY_LIMIT) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function saveFeedbackHistory(entry: FeedbackPayload): FeedbackPayload[] {
  const clean = sanitizeFeedbackEntry(entry);
  const existing = loadFeedbackHistory();
  const next = clean ? [clean, ...existing].slice(0, FEEDBACK_HISTORY_LIMIT) : existing;
  try {
    localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota failures
  }
  return next;
}

export function clearFeedbackHistory(): void {
  try {
    localStorage.removeItem(FEEDBACK_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

/**
 * Posts feedback to a configured webhook. Because Google Apps Script requires
 * `no-cors` opaque POSTs from static origins, non-network HTTP errors (4xx/5xx)
 * cannot be inspected client-side; `ok: true` means the request was dispatched.
 */
export async function submitFeedback(
  payload: FeedbackPayload,
  webhookUrl = getFeedbackWebhookUrl(),
  fetchImpl: typeof fetch = fetch
): Promise<FeedbackSubmitResult> {
  if (!webhookUrl) {
    return { ok: false, fallback: true };
  }

  try {
    // text/plain + no-cors avoids CORS preflight failures on Google Apps Script web apps
    await fetchImpl(webhookUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
    });
    return { ok: true, fallback: false, unverified: true };
  } catch (err) {
    return {
      ok: false,
      fallback: true,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
