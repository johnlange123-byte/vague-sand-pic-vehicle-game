/**
 * Google Apps Script webhook receiver for Vague Sand Pic Vehicle Game player feedback.
 * Deploy as Web App (Execute as: Me, Who has access: Anyone) and pass the /exec URL
 * as VITE_FEEDBACK_WEBHOOK_URL when building.
 */
var ALLOWED_CATEGORIES = { idea: true, bug: true, level: true };
var MAX_BODY_CHARS = 4096;
var MAX_REQUESTS_PER_MIN = 30;

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function sanitizeCell(val, maxLen) {
  var s = String(val === undefined || val === null ? '' : val).trim();
  if (s.length > maxLen) s = s.slice(0, maxLen);
  // Neutralize Sheets / CSV formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  return s;
}

function sanitizeInt(val, minVal, maxVal) {
  var n = Number(val);
  if (!isFinite(n)) return minVal;
  n = Math.floor(n);
  if (n < minVal) return minVal;
  if (n > maxVal) return maxVal;
  return n;
}

function doPost(e) {
  var raw = (e && e.postData && typeof e.postData.contents === 'string') ? e.postData.contents : '';
  if (!raw || raw.length > MAX_BODY_CHARS) {
    return jsonResponse({ ok: false, error: 'invalid_size' });
  }

  var data;
  try {
    data = JSON.parse(raw);
  } catch (_err) {
    return jsonResponse({ ok: false, error: 'invalid_json' });
  }
  if (!data || typeof data !== 'object') {
    return jsonResponse({ ok: false, error: 'invalid_payload' });
  }

  var message = sanitizeCell(data.message, 600);
  if (!message) {
    return jsonResponse({ ok: false, error: 'empty_message' });
  }

  var category = typeof data.category === 'string' && ALLOWED_CATEGORIES[data.category]
    ? data.category
    : 'idea';

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    return jsonResponse({ ok: false, error: 'busy' });
  }

  try {
    var cache = CacheService.getScriptCache();
    var minuteBucket = 'fb_' + Math.floor(Date.now() / 60000);
    var count = Number(cache.get(minuteBucket) || '0');
    if (count >= MAX_REQUESTS_PER_MIN) {
      return jsonResponse({ ok: false, error: 'rate_limited' });
    }
    cache.put(minuteBucket, String(count + 1), 120);

    var dedupeKey = 'dup_' + category + '_' + message.slice(0, 80);
    if (cache.get(dedupeKey)) {
      return jsonResponse({ ok: false, error: 'duplicate' });
    }
    cache.put(dedupeKey, '1', 30);

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('Feedback') || ss.insertSheet('Feedback');
    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        'Timestamp',
        'Category',
        'Message',
        'Level ID',
        'Level Name',
        'Cleared %',
        'Viewport',
        'User Agent',
        'Status',
      ]);
    }

    sheet.appendRow([
      sanitizeCell(data.timestamp || new Date().toISOString(), 40),
      category,
      message,
      sanitizeInt(data.levelId, 0, 2000000),
      sanitizeCell(data.levelName, 120),
      sanitizeInt(data.clearedPercent, 0, 100),
      sanitizeCell(data.viewport, 40),
      sanitizeCell(data.userAgent, 180),
      'new',
    ]);

    return jsonResponse({ ok: true });
  } finally {
    lock.releaseLock();
  }
}
