/**
 * Google Apps Script webhook receiver for Vague Sand Pic Vehicle Game player feedback.
 * Deploy as Web App (Execute as: Me, Who has access: Anyone) and pass the /exec URL
 * as VITE_FEEDBACK_WEBHOOK_URL when building.
 */
function doPost(e) {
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

  var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  sheet.appendRow([
    data.timestamp || new Date().toISOString(),
    data.category || 'idea',
    data.message || '',
    data.levelId || 0,
    data.levelName || '',
    data.clearedPercent || 0,
    data.viewport || '',
    data.userAgent || '',
    'new',
  ]);

  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(
    ContentService.MimeType.JSON
  );
}
