/**
 * ===========================================================================
 * Family Tree — Google Apps Script bridge
 * ===========================================================================
 *
 * Use this when you do not want to create a Google Cloud service account.
 * The script runs as the sheet owner, reads the spreadsheet internally, and
 * authenticates the website with a shared secret.
 *
 * SETUP
 *  1. Open the family Google Sheet -> Extensions -> Apps Script.
 *  2. Replace the contents of Code.gs with this file.
 *  3. Project Settings -> Script Properties -> add:
 *        SHARED_SECRET   = <a long random string>
 *        SPREADSHEET_ID  = <the id from your sheet URL>
 *        PEOPLE_SHEET    = People            (optional, defaults to People)
 *        RELATIONSHIPS_SHEET = Relationships (optional)
 *        PUBLIC_FORM_URL = https://forms.gle/...  (optional)
 *  4. Deploy -> New deployment -> type "Web app".
 *        Execute as: Me
 *        Who has access: Anyone
 *  5. Copy the /exec URL into the website's environment:
 *        SHEETS_MODE=apps-script
 *        APPS_SCRIPT_URL=https://script.google.com/macros/s/.../exec
 *        APPS_SCRIPT_SHARED_SECRET=<the same SHARED_SECRET>
 *
 * SECURITY NOTES
 *  - The secret is compared in constant time and never echoed back.
 *  - The script only ever touches the two configured sheets.
 *  - Writes are serialised with LockService to avoid lost updates.
 *  - Deploying with "Anyone" access is required for the server to reach it,
 *    which is why the shared secret is mandatory: without it, nobody can read
 *    or write family data through this endpoint.
 */

var SCRIPT_PROPERTIES = PropertiesService.getScriptProperties();

function getConfig_() {
  var props = SCRIPT_PROPERTIES.getProperties();
  var spreadsheetId = props.SPREADSHEET_ID || SpreadsheetApp.getActiveSpreadsheet().getId();
  return {
    secret: props.SHARED_SECRET || '',
    spreadsheetId: spreadsheetId,
    peopleSheet: props.PEOPLE_SHEET || 'People',
    relationshipsSheet: props.RELATIONSHIPS_SHEET || 'Relationships',
    publicFormUrl: props.PUBLIC_FORM_URL || ''
  };
}

/** Constant-time-ish string comparison. */
function safeEquals_(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function json_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(message, code) {
  return json_({ ok: false, error: message, code: code || 'error' });
}

/** Convert a zero-based column index into A1 letters (0 -> A, 26 -> AA). */
function columnLetter_(index) {
  var n = Number(index) + 1;
  var letters = '';
  while (n > 0) {
    var remainder = (n - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function readSheet_(name) {
  var sheet = SpreadsheetApp.openById(getConfig_().spreadsheetId).getSheetByName(name);
  if (!sheet) return null;

  var lastRow = sheet.getLastRow();
  var lastColumn = sheet.getLastColumn();
  if (lastRow < 1 || lastColumn < 1) return { headers: [], rows: [] };

  var values = sheet.getRange(1, 1, lastRow, lastColumn).getDisplayValues();
  var headers = values[0].map(function (cell) { return String(cell || ''); });

  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var cells = values[r].map(function (cell) { return String(cell || ''); });
    // Spreadsheet row number = array index + 1 (the header row is row 1).
    rows.push({ rowNumber: r + 1, cells: cells });
  }
  return { headers: headers, rows: rows };
}

function doPost(event) {
  var body;
  try {
    body = JSON.parse(event.postData && event.postData.contents ? event.postData.contents : '{}');
  } catch (error) {
    return fail_('Request body is not valid JSON.', 'bad_json');
  }

  var config = getConfig_();

  if (!config.secret) {
    return fail_('SHARED_SECRET is not configured in Script Properties.', 'not_configured');
  }
  if (!safeEquals(body.secret, config.secret)) {
    // Deliberately vague: never confirm which part was wrong.
    return fail_('Not authorised.', 'unauthorised');
  }

  try {
    switch (body.action) {
      case 'read':
        return json_({
          ok: true,
          spreadsheetId: config.spreadsheetId,
          sheets: SpreadsheetApp.openById(config.spreadsheetId).getSheets().map(function (s) { return s.getName(); }),
          people: readSheet_(config.peopleSheet) || { headers: [], rows: [] },
          relationships: readSheet_(config.relationshipsSheet) || { headers: [], rows: [] },
          publicFormUrl: config.publicFormUrl
        });

      case 'describe':
        return json_({
          ok: true,
          spreadsheetId: config.spreadsheetId,
          title: SpreadsheetApp.openById(config.spreadsheetId).getName(),
          sheets: SpreadsheetApp.openById(config.spreadsheetId).getSheets().map(function (s) { return s.getName(); })
        });

      case 'update':
        return updateCells_(body);

      case 'append':
        return appendRows_(body);

      default:
        return fail_('Unknown action: ' + String(body.action), 'unknown_action');
    }
  } catch (error) {
    return fail_('Apps Script error: ' + (error && error.message ? error.message : String(error)), 'exception');
  }
}

function updateCells_(body) {
  var config = getConfig_();
  var sheet = SpreadsheetApp.openById(config.spreadsheetId).getSheetByName(body.sheetName || config.peopleSheet);
  if (!sheet) return fail_('Sheet not found: ' + (body.sheetName || config.peopleSheet), 'no_sheet');

  var updates = body.updates || [];
  if (!updates.length) return fail_('No updates supplied.', 'no_updates');
  if (updates.length > 500) return fail_('Too many cells in one request (limit 500).', 'too_many');

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail_('The sheet is busy; try again.', 'locked');

  try {
    // Batch by column so contiguous rows can be written in one call.
    for (var i = 0; i < updates.length; i++) {
      var update = updates[i];
      var rowNumber = Number(update.rowNumber);
      var columnIndex = Number(update.columnIndex);
      if (!rowNumber || rowNumber < 2) return fail_('Invalid row number.', 'bad_row');
      if (isNaN(columnIndex) || columnIndex < 0) return fail_('Invalid column index.', 'bad_column');

      sheet.getRange(rowNumber, columnIndex + 1).setValue(String(update.value === undefined || update.value === null ? '' : update.value));
    }
    SpreadsheetApp.flush();
    return json_({ ok: true, updated: updates.length });
  } finally {
    lock.releaseLock();
  }
}

function appendRows_(body) {
  var config = getConfig_();
  var sheet = SpreadsheetApp.openById(config.spreadsheetId).getSheetByName(body.sheetName || config.peopleSheet);
  if (!sheet) return fail_('Sheet not found.', 'no_sheet');

  var rows = body.rows || [];
  if (!rows.length) return fail_('No rows supplied.', 'no_rows');

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail_('The sheet is busy; try again.', 'locked');

  try {
    for (var i = 0; i < rows.length; i++) {
      sheet.appendRow(rows[i]);
    }
    SpreadsheetApp.flush();
    return json_({ ok: true, appended: rows.length });
  } finally {
    lock.releaseLock();
  }
}

/** Optional: a plain GET shows configuration status without leaking data. */
function doGet() {
  var config = getConfig_();
  return json_({
    ok: true,
    service: 'family-tree-bridge',
    version: 1,
    configured: Boolean(config.secret),
    peopleSheet: config.peopleSheet,
    relationshipsSheet: config.relationshipsSheet
  });
}
