/**
 * Subida à Estrela: saves scores in this spreadsheet and serves the leaderboard.
 * Paste into Extensions > Apps Script, then Deploy > New deployment > Web app
 * (Execute as: Me, Who has access: Anyone).
 *
 * POST  body = JSON score        -> {ok:true} or {ok:false, reason}
 * GET   ?n=200                   -> {ok:true, scores:[...]}, best first
 *
 * The sheet is the database: delete a row to remove a score, edit a cell to correct it.
 * Keep the columns in this order.
 */
const SHEET = 'Pontuações';
const HEADERS = ['Data', 'Nome', 'Pontos', 'Certas', 'Segundos', 'Versão das perguntas', 'Id'];
const QUESTIONS = 10;       // questions per game
const SECONDS = 15;         // time limit per question
const MAX_ROWS = 20000;     // stops a flood of fake scores from filling the sheet

function doPost(e) {
  let score;
  try { score = check_(JSON.parse(e.postData.contents)); } catch (err) { score = null; }
  if (!score) return json_({ ok: false, reason: 'invalid' });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return json_({ ok: false, reason: 'busy' });
  try {
    const sheet = sheet_(), last = sheet.getLastRow();
    // The game resends a score when it got no answer, so the same id counts as saved.
    if (last > 1 && sheet.getRange(2, 7, last - 1, 1).getValues().some(r => String(r[0]) === score.runId)) return json_({ ok: true, duplicate: true });
    if (last > MAX_ROWS) return json_({ ok: false, reason: 'full' });
    // The leading apostrophe stores text as text: a name like "=1+1" must not become a formula.
    sheet.appendRow([new Date(), "'" + score.name, score.points, score.correct, score.seconds, "'" + score.bank, "'" + score.runId]);
    SpreadsheetApp.flush();
    return json_({ ok: true });
  } finally { lock.releaseLock(); }
}

function doGet(e) {
  const n = Math.min(200, Math.max(1, parseInt(e && e.parameter && e.parameter.n, 10) || 200));
  const sheet = sheet_(), last = sheet.getLastRow();
  const rows = last > 1 ? sheet.getRange(2, 1, last - 1, HEADERS.length).getValues() : [];
  const scores = rows
    .filter(r => r[0] instanceof Date && r[1] !== '' && typeof r[2] === 'number')
    .map(r => ({ playedAt: r[0].toISOString(), name: String(r[1]), points: r[2], correct: r[3], total: QUESTIONS, seconds: r[4], bank: String(r[5]), runId: String(r[6]) }))
    .sort((a, b) => b.points - a.points || a.seconds - b.seconds || (a.playedAt < b.playedAt ? -1 : 1))
    .slice(0, n);
  return json_({ ok: true, scores: scores });
}

/** Returns a clean score, or null when it is malformed or impossible under the game's rules. */
function check_(d) {
  if (!d || typeof d !== 'object') return null;
  const int = v => Number.isInteger(v) && v >= 0;
  const name = Array.from(String(d.name || '').normalize('NFC').replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim()).slice(0, 20).join('').trim();
  if (!name || !int(d.points) || !int(d.correct) || !int(d.seconds) || d.total !== QUESTIONS || d.correct > QUESTIONS) return null;
  if (d.seconds > QUESTIONS * SECONDS + 1) return null;
  // Each right answer: 100, up to 50 for speed, and 10 x (streak - 1)
  if (d.points < d.correct * 100 || d.points > d.correct * 150 + 5 * d.correct * (d.correct - 1)) return null;
  if (!/^[0-9a-z]{8,40}$/.test(String(d.runId))) return null;
  return { name: name, points: d.points, correct: d.correct, seconds: d.seconds, bank: String(d.bank || '').replace(/[^\w.-]/g, '').slice(0, 12), runId: String(d.runId) };
}

function sheet_() {
  const file = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = file.getSheetByName(SHEET);
  if (!sheet) {
    sheet = file.insertSheet(SHEET);
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
  }
  return sheet;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
