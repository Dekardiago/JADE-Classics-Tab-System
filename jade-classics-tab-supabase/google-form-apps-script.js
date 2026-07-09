/**
 * JADE Classics Tab - Google Forms / Sheets integration
 *
 * Use this in the Google Sheet that receives your Google Form responses.
 * Extensions → Apps Script → paste this file → set JADE_TAB_ENDPOINT → Save.
 * Then add an installable trigger: Triggers → Add Trigger → onFormSubmit → From spreadsheet → On form submit.
 */

const JADE_TAB_ENDPOINT = 'https://your-domain.com/api/ballots/google-form';

function onFormSubmit(e) {
  const namedValues = e.namedValues || {};

  // Keep your Google Form question titles simple.
  // One-row-per-speaker example:
  // Round, Room, Speaker, Score, Rank, Judge, Side, Result, Notes
  //
  // Whole-room form example:
  // Round, Room, Judge, Speaker 1, Score 1, Rank 1, Notes 1, Speaker 2, Score 2, Rank 2, Notes 2, etc.
  const payload = {
    timestamp: new Date().toISOString(),
    ...namedValues
  };

  const response = UrlFetchApp.fetch(JADE_TAB_ENDPOINT, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const status = response.getResponseCode();
  if (status < 200 || status >= 300) {
    throw new Error(`JADE Classics Tab rejected ballot: ${status} ${response.getContentText()}`);
  }
}
