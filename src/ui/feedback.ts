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
}

export interface FeedbackSubmitResult {
  ok: boolean;
  fallback: boolean;
  error?: string;
}

export const FEEDBACK_STORAGE_KEY = 'vspvg-feedback-log-v1';
export const GITHUB_ISSUES_URL =
  'https://github.com/johnlange123-byte/vague-sand-pic-vehicle-game/issues/new';
export const FEEDBACK_MAX_LENGTH = 600;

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
  const catLabel =
    payload.category === 'idea'
      ? 'Idea'
      : payload.category === 'bug'
        ? 'Bug'
        : 'Level issue';
  const stageLabel =
    payload.levelId > 0
      ? `Level ${payload.levelId} (${payload.levelName})`
      : `Custom (${payload.levelName})`;
  return [
    `[${catLabel}] ${stageLabel} · ${payload.clearedPercent}% cleared`,
    `Viewport: ${payload.viewport} | Time: ${payload.timestamp}`,
    '',
    payload.message,
  ].join('\n');
}

export function buildGitHubIssueUrl(payload: FeedbackPayload): string {
  const catTag =
    payload.category === 'idea'
      ? 'Idea'
      : payload.category === 'bug'
        ? 'Bug'
        : 'Level issue';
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
    return Array.isArray(parsed) ? parsed.slice(0, 10) : [];
  } catch {
    return [];
  }
}

export function saveFeedbackHistory(entry: FeedbackPayload): FeedbackPayload[] {
  const next = [entry, ...loadFeedbackHistory()].slice(0, 10);
  try {
    localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota failures
  }
  return next;
}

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
    return { ok: true, fallback: false };
  } catch (err) {
    return {
      ok: false,
      fallback: true,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
