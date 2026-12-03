/**
 * SBWPC: send Candidate Endorsement Request form responses to the website.
 *
 * Lives in the responses Sheet (Extensions > Apps Script). Each new form response is sent to
 * https://sbwpc.org/api/endorsement/intake, which saves it privately so it shows in the
 * "Endorsement requests" screen of the website editor (Studio).
 *
 * The shared secret is NOT in this file. It is a Script property named INTAKE_SECRET
 * (Project Settings > Script properties). It must match ENDORSEMENT_INTAKE_SECRET in Netlify.
 *
 * Sending a response twice is safe. The website saves each response once.
 *
 * Functions you can run from the editor:
 *   testConnection  Checks the secret and the connection. Sends no responses. Look for "Connected" in the log.
 *   importAll       Sends every row in the Sheet. Use it once to load existing responses, or any time a response is missing.
 */

var ENDPOINT = 'https://sbwpc.org/api/endorsement/intake';
// Rows containing this text are test entries and are never sent.
var SKIP_TEXT = '(please ignore)';
var BATCH = 20;

/** Adds an SBWPC menu to the Sheet. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('SBWPC')
    .addItem('Send all responses to the website editor', 'importAll')
    .addToUi();
}

/** Runs when the form is submitted (installable trigger: From spreadsheet, On form submit). */
function onFormSubmit(e) {
  var sheet = e.range.getSheet();
  var row = rowAt_(sheet, e.range.getRow());
  if (row) sendRows_([row]);
}

/** Sends every response row in the Sheet, in small batches. */
function importAll() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  var last = sheet.getLastRow();
  var rows = [];
  for (var r = 2; r <= last; r++) {
    var row = rowAt_(sheet, r);
    if (row) rows.push(row);
  }
  var saved = 0;
  var already = 0;
  for (var i = 0; i < rows.length; i += BATCH) {
    var out = sendRows_(rows.slice(i, i + BATCH));
    saved += out.saved;
    already += out.already;
  }
  var msg = 'Sent ' + rows.length + ' response(s). New: ' + saved + '. Already there: ' + already + '.';
  Logger.log(msg);
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(msg, 'SBWPC', 8);
  } catch (err) {
    // Running from the editor or a trigger, so there is no screen to show it on.
  }
}

/** Checks the secret and the connection without sending any responses. */
function testConnection() {
  var out = sendRows_([]);
  Logger.log('Connected. ' + JSON.stringify(out));
}

/** One row of the Sheet as {submittedAt, answers: [{q, a}]}. Null for an empty or test row. */
function rowAt_(sheet, rowNumber) {
  var cols = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, cols).getDisplayValues()[0];
  var range = sheet.getRange(rowNumber, 1, 1, cols);
  var values = range.getValues()[0];
  var shown = range.getDisplayValues()[0];
  var submittedAt = values[0] instanceof Date ? values[0].toISOString() : '';
  var answers = [];
  var any = false;
  for (var c = 1; c < cols; c++) {
    var q = String(headers[c]).trim();
    if (!q) continue;
    var a = String(shown[c]).trim();
    if (a) any = true;
    if (a.indexOf(SKIP_TEXT) !== -1) return null;
    answers.push({q: q, a: a});
  }
  return any ? {submittedAt: submittedAt, answers: answers} : null;
}

function sendRows_(rows) {
  var secret = PropertiesService.getScriptProperties().getProperty('INTAKE_SECRET');
  if (!secret) throw new Error('INTAKE_SECRET is not set. Add it under Project Settings > Script properties.');
  var res = UrlFetchApp.fetch(ENDPOINT, {
    method: 'post',
    contentType: 'application/json',
    headers: {'x-intake-secret': secret},
    payload: JSON.stringify({rows: rows}),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code !== 200) throw new Error('The website answered ' + code + ': ' + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText());
}
