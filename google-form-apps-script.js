/**
 * JADE Classics Tab - Google Forms / Sheets integration
 *
 * In the Google Sheet receiving form responses:
 * Extensions → Apps Script → paste this file.
 * Set JADE_TAB_ENDPOINT and JADE_FORM_SECRET.
 * Add an installable trigger: onFormSubmit → From spreadsheet → On form submit.
 */

const JADE_TAB_ENDPOINT =
  'https://jade-classics-tab-system.onrender.com/api/ballots/google-form';
const JADE_FORM_SECRET = '5ea0f8d9bba3ddbb1ea9af71bfaefb8b6a8bf61a3bb40351ea7a703ef6ecb915';

function onFormSubmit(e) {
  const namedValues = e.namedValues || {};

  // One-row-per-speaker example:
  // Round, Room, Speaker, Score, Rank, Judge, Side, Result, Notes
  //
  // Whole-room example:
  // Round, Room, Judge, Speaker 1, Score 1, Rank 1, Notes 1,
  // Speaker 2, Score 2, Rank 2, Notes 2, etc.
  const payload = {
    timestamp: new Date().toISOString(),
    ...namedValues
  };

  const response = UrlFetchApp.fetch(JADE_TAB_ENDPOINT, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'X-JADE-Form-Secret': JADE_FORM_SECRET
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const status = response.getResponseCode();
  if (status < 200 || status >= 300) {
    throw new Error(`JADE Classics Tab rejected ballot: ${status} ${response.getContentText()}`);
  }
}
