/** @OnlyCurrentDoc */
// Subida à Estrela: questions and scores, kept in this spreadsheet.
//
// GET  ?what=questions               -> {ok, total, questions}  the size of the bank, and a random draw, each with a salted hash of its right answer
// POST {what:"score", id, name, answers:[{q, a, ms}]} -> {ok, result}   judged again here, then saved
// POST {what:"suggest", id, name, q, options, right} -> {ok}            a question suggested by a player
// POST {what:"name", name}         -> {ok, taken}          whether someone has already played with this name
// GET  ?n=200                        -> {ok, scores}         the leaderboard
//
// The page checks answers by itself against the hash. This hides the answers from view, but trying the four options breaks it.
// Tab "Perguntas": one question per row. Tab "Pontuações": one game per row. Tab "Respostas": one answer per row, ten per game.
// Tab "Sugestões": questions sent by players. The game never uses them: copy columns A to E to "Perguntas" to approve one.
// Menu "Recalcular pontuações": judges the saved answers again after a question is corrected.
// Setup: see README.md. After a change: Deploy > Manage deployments > Edit > New version.
const SHEET = 'Pontuações';
const HEADERS = ['Data', 'Nome', 'Pontos', 'Certas', 'Segundos', 'Versão das perguntas', 'Id'];
const QUESTION_SHEET = 'Perguntas';
const QUESTION_HEADERS = ['Pergunta', 'Resposta certa', 'Errada 1', 'Errada 2', 'Errada 3', 'Explicação (facultativa)'];
const ANSWER_SHEET = 'Respostas';
const ANSWER_HEADERS = ['Data', 'Id da partida', 'Nome', 'N.º', 'Pergunta', 'Resposta dada', 'Milissegundos', 'Resposta certa', 'Acertou', 'Pontos'];
const SUGGESTION_SHEET = 'Sugestões';
const SUGGESTION_HEADERS = ['Pergunta', 'Resposta certa', 'Errada 1', 'Errada 2', 'Errada 3', 'Sugerida por', 'Data', 'Id'];
const MAX_SUGGESTIONS = 2000;
const QUESTIONS = 10;
const LIMIT = 15000;
const DRAW = 20;
const MAX_ROWS = 20000;

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.what === 'score') return json_(score_(d));
    if (d.what === 'suggest') return json_(suggest_(d));
    if (d.what === 'name') return json_({ ok: true, taken: taken_(d.name) });
    return json_({ ok: false, reason: 'invalid' });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, reason: 'error' });
  }
}

function doGet(e) {
  if (e && e.parameter && e.parameter.what === 'questions') return json_(draw_());
  const n = Math.min(200, Math.max(1, parseInt(e && e.parameter && e.parameter.n, 10) || 200));
  const sheet = tab_(SHEET), last = sheet.getLastRow();
  const rows = last > 1 ? sheet.getRange(2, 1, last - 1, HEADERS.length).getValues() : [];
  const scores = rows
    .filter(r => r[0] instanceof Date && r[1] !== '' && typeof r[2] === 'number')
    .map(r => ({ playedAt: r[0].toISOString(), name: String(r[1]), points: r[2], correct: r[3], total: QUESTIONS, seconds: r[4], runId: String(r[6]) }))
    .sort((a, b) => b.points - a.points || a.seconds - b.seconds || (a.playedAt < b.playedAt ? -1 : 1))
    .slice(0, n);
  return json_({ ok: true, scores: scores });
}

// Twice what a game needs, so the page can leave out the questions of the last game.
function draw_() {
  const bank = shuffle_(readQuestions_().filter(x => !x.problem).map(x => x.question));
  if (bank.length < QUESTIONS) return { ok: false, reason: 'few' };
  return { ok: true, total: bank.length, questions: bank.slice(0, DRAW).map(q => {
    const salt = Utilities.getUuid(), right = q.options[0];
    return { q: q.q, options: shuffle_(q.options), salt: salt, hash: Utilities.base64Encode(digest_(salt, 0, right)), info: seal_(salt, right, q.info) };
  }) };
}

function digest_(salt, k, text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + k + '|' + text, Utilities.Charset.UTF_8);
}

// The explanation can give the answer away, so only the right answer opens it: XOR with hashes 1, 2, 3...
function seal_(salt, right, info) {
  if (!info) return '';
  let key = [];
  return Utilities.base64Encode(Utilities.newBlob(info).getBytes().map((b, i) => {
    if (i % 32 === 0) key = digest_(salt, i / 32 + 1, right);
    return b ^ key[i % 32];
  }));
}

// The points come from the answers, never from the page. A question changed in the sheet during the game is judged by its new row.
function score_(d) {
  const id = String(d.id), name = cleanName_(d.name), list = d.answers;
  if (!/^[0-9a-f]{32}$/.test(id) || !name || !Array.isArray(list) || list.length !== QUESTIONS) return { ok: false, reason: 'invalid' };
  if (new Set(list.map(a => String(a && a.q))).size !== QUESTIONS) return { ok: false, reason: 'invalid' };
  const right = rightAnswers_();
  const answers = list.map(a => {
    const q = text_(a.q, 200), given = typeof a.a === 'string' ? text_(a.a, 80) : '';
    const ms = typeof a.ms === 'number' && a.ms >= 0 ? Math.min(LIMIT, Math.round(a.ms)) : LIMIT;
    const key = (right.get(q) || [''])[0];
    return { q: q, given: given, ms: ms, right: key, correct: key !== '' && ms < LIMIT && given === key };
  });
  const g = Object.assign(grade_(answers), { name: name, ms: answers.reduce((t, a) => t + a.ms, 0) });
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, reason: 'busy' };
  try {
    return { ok: true, result: { points: g.points, correct: g.correct, total: QUESTIONS, seconds: Math.round(g.ms / 1000), saved: save_(id, g, answers) } };
  } finally { lock.releaseLock(); }
}

// Same limits as readQuestions_, so an approved suggestion always works in the game.
function suggest_(d) {
  const id = String(d.id), q = line_(d.q), options = Array.isArray(d.options) ? d.options.map(line_) : [];
  const invalid = !/^[0-9a-f]{32}$/.test(id) || !q || q.length > 200 || options.length !== 4 || options.some(o => !o || o.length > 80) ||
    new Set(options.map(o => o.toLowerCase())).size !== 4 || [0, 1, 2, 3].indexOf(d.right) < 0;
  if (invalid) return { ok: false, reason: 'invalid' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, reason: 'busy' };
  try {
    const sheet = tab_(SUGGESTION_SHEET), last = sheet.getLastRow();
    if (last > MAX_SUGGESTIONS) return { ok: false, reason: 'full' };
    if (last > 1 && sheet.getRange(2, 8, last - 1, 1).getValues().some(r => String(r[0]) === id)) return { ok: true };
    const wrong = options.filter((o, i) => i !== d.right);
    sheet.appendRow([q, options[d.right]].concat(wrong, cleanName_(d.name)).map(t => "'" + t).concat(new Date(), "'" + id));
    SpreadsheetApp.flush();
    return { ok: true };
  } finally { lock.releaseLock(); }
}

function line_(v) {
  return String(v == null ? '' : v).normalize('NFC').replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim();
}

// Adds the points to each answer, in game order, and returns the totals. Same sum as check() in game.js.
function grade_(answers) {
  const g = { points: 0, correct: 0 };
  let streak = 0;
  answers.forEach(a => {
    streak = a.correct ? streak + 1 : 0;
    a.points = a.correct ? 100 + Math.round(50 * (1 - a.ms / LIMIT)) + 10 * (streak - 1) : 0;
    g.points += a.points;
    g.correct += a.correct ? 1 : 0;
  });
  return g;
}

// Question -> its four options, the right one first
function rightAnswers_() {
  return new Map(readQuestions_().filter(x => !x.problem).map(x => [x.question.q, x.question.options]));
}

function text_(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

// A leading apostrophe keeps text as text: a name like "=1+1" must not become a formula, nor "1974" a number.
// The answers go first: if the script stops halfway, the page sends the game again and the score row is still missing.
function save_(id, g, answers) {
  const sheet = tab_(SHEET), last = sheet.getLastRow(), now = new Date();
  if (last > MAX_ROWS) return false;
  if (last > 1 && sheet.getRange(2, 7, last - 1, 1).getValues().some(r => String(r[0]) === id)) return true;
  const log = tab_(ANSWER_SHEET), rows = answers.map((a, i) =>
    [now, "'" + id, "'" + g.name, i + 1, "'" + a.q, "'" + a.given, a.ms, "'" + a.right, a.correct ? 'Sim' : 'Não', a.points]);
  const from = log.getLastRow() + 1, missing = from + rows.length - 1 - log.getMaxRows();
  if (missing > 0) log.insertRowsAfter(log.getMaxRows(), missing + 1000);
  log.getRange(from, 1, rows.length, ANSWER_HEADERS.length).setValues(rows);
  sheet.appendRow([now, "'" + g.name, g.points, g.correct, Math.round(g.ms / 1000), 'folha', "'" + id]);
  SpreadsheetApp.flush();
  return true;
}

// Judges every saved answer against the questions as they are now. Nothing is written here.
// An answer keeps its old verdict when its question is gone or reworded, or when it is no longer one of the four options
// (a typo was fixed): the sheet cannot tell what it would be now.
function rejudge_() {
  const log = tab_(ANSWER_SHEET), sheet = tab_(SHEET), right = rightAnswers_(), games = new Map(), kept = new Set();
  const data = log.getLastRow() > 1 ? log.getRange(2, 1, log.getLastRow() - 1, ANSWER_HEADERS.length).getValues() : [];
  data.forEach((r, i) => {
    const id = String(r[1]), q = String(r[4]), given = String(r[5]), ms = Number(r[6]), was = r[8] === 'Sim', now = right.get(q);
    if (!id || !(r[3] >= 1 && r[3] <= QUESTIONS)) return;
    const a = { row: i + 2, given: given, ms: ms, right: String(r[7]), correct: was, was: was, oldPoints: r[9] };
    if (!now) kept.add(q);
    else {
      a.right = now[0];
      if (given && now.indexOf(given) >= 0) a.correct = ms < LIMIT && given === now[0];
      else if (given) kept.add(q);
    }
    if (!games.has(id)) games.set(id, []);
    games.get(id)[r[3] - 1] = a; // a row written twice counts once
  });
  const last = sheet.getLastRow(), changes = [];
  const scores = last > 1 ? sheet.getRange(2, 1, last - 1, HEADERS.length).getValues() : [];
  scores.forEach((r, i) => {
    const answers = games.get(String(r[6]));
    if (!answers || answers.filter(a => a).length !== QUESTIONS || !answers.some(a => a.correct !== a.was)) return;
    const g = grade_(answers);
    changes.push({ row: i + 2, name: String(r[1]), before: r[2], points: g.points, correct: g.correct, answers: answers });
  });
  return { changes: changes, kept: Array.from(kept), noAnswers: scores.filter(r => r[6] !== '' && !games.has(String(r[6]))).length };
}

function recalcularPontuacoes() {
  const ui = SpreadsheetApp.getUi(), lock = LockService.getScriptLock(), found = rejudge_();
  let notes = '';
  if (found.noAnswers) notes += '\n\nPartidas sem respostas guardadas, que ficam como estão: ' + found.noAnswers + '.';
  if (found.kept.length) notes += '\n\nPerguntas ou respostas com o texto alterado, que mantêm a correção antiga:\n' + found.kept.slice(0, 10).map(q => '• ' + q).join('\n');
  if (!found.changes.length) return ui.alert('Recalcular pontuações', 'Nenhuma pontuação muda.' + notes, ui.ButtonSet.OK);
  const list = found.changes.slice(0, 20).map(c => c.name + ': ' + c.before + ' → ' + c.points).join('\n');
  const more = found.changes.length > 20 ? '\n… e mais ' + (found.changes.length - 20) : '';
  const ask = 'Partidas que mudam: ' + found.changes.length + '\n\n' + list + more + notes + '\n\nAplicar estas alterações?';
  if (ui.alert('Recalcular pontuações', ask, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  if (!lock.tryLock(20000)) return ui.alert('A folha está ocupada. Tenta de novo.');
  try {
    // Judged again: rows may have moved while the question was on screen
    const sheet = tab_(SHEET), log = tab_(ANSWER_SHEET), changes = rejudge_().changes;
    changes.forEach(c => {
      sheet.getRange(c.row, 3, 1, 2).setValues([[c.points, c.correct]]);
      c.answers.forEach(a => {
        if (a.correct !== a.was || a.points !== a.oldPoints) log.getRange(a.row, 8, 1, 3).setValues([["'" + a.right, a.correct ? 'Sim' : 'Não', a.points]]);
      });
    });
    SpreadsheetApp.flush();
    ui.alert('Pontuações atualizadas: ' + changes.length + '.');
  } finally { lock.releaseLock(); }
}

// Capitals and accents make no difference, as on the leaderboard: "José" and "jose" are the same name.
function taken_(name) {
  const key = nameKey_(name), sheet = tab_(SHEET), last = sheet.getLastRow();
  return !!key && last > 1 && sheet.getRange(2, 2, last - 1, 1).getValues().some(r => nameKey_(r[0]) === key);
}

function nameKey_(v) {
  return cleanName_(v).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function cleanName_(v) {
  const s = String(v || '').normalize('NFC').replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim();
  return Array.from(s).slice(0, 20).join('').trim();
}

function shuffle_(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1)), t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

// Every non-empty row, with the reason when the game cannot use it. Display values: a date arrives as it looks in the cell.
function readQuestions_() {
  const sheet = tab_(QUESTION_SHEET), last = sheet.getLastRow(), seen = {};
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, QUESTION_HEADERS.length).getDisplayValues().map((r, i) => {
    const c = r.map(v => String(v).trim()), options = c.slice(1, 5), key = c[0].toLowerCase();
    if (!c.some(v => v)) return null;
    let problem = '';
    if (!c[0]) problem = 'falta a pergunta';
    else if (c[0].length > 200) problem = 'a pergunta passa de 200 caracteres';
    else if (options.some(o => !o)) problem = 'falta uma das quatro respostas';
    else if (options.some(o => o.length > 80)) problem = 'uma resposta passa de 80 caracteres';
    else if (new Set(options.map(o => o.toLowerCase())).size !== 4) problem = 'há respostas repetidas';
    else if (seen[key]) problem = 'pergunta repetida';
    if (!problem) seen[key] = true;
    return { row: i + 2, problem: problem, question: { q: c[0], options: options, info: c[5].slice(0, 240) } };
  }).filter(x => x);
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Subida à Estrela').addItem('Verificar perguntas', 'verificarPerguntas').addItem('Recalcular pontuações', 'recalcularPontuacoes').addToUi();
}

function verificarPerguntas() {
  const all = readQuestions_(), bad = all.filter(x => x.problem), good = all.length - bad.length;
  let text = good + ' perguntas prontas.';
  if (good < QUESTIONS) text += ' O jogo precisa de pelo menos ' + QUESTIONS + ' para funcionar.';
  if (bad.length) text += '\n\nLinhas a corrigir:\n' + bad.slice(0, 30).map(x => 'Linha ' + x.row + ': ' + x.problem).join('\n');
  SpreadsheetApp.getUi().alert(text);
}

// Returns a tab, creating it with its headings when it is missing.
function tab_(name) {
  const file = SpreadsheetApp.getActiveSpreadsheet(), found = file.getSheetByName(name);
  if (found) return found;
  const heads = { [SHEET]: HEADERS, [ANSWER_SHEET]: ANSWER_HEADERS, [SUGGESTION_SHEET]: SUGGESTION_HEADERS }[name] || QUESTION_HEADERS, sheet = file.insertSheet(name);
  if (name === QUESTION_SHEET) sheet.getRange('A:F').setNumberFormat('@');
  sheet.getRange(1, 1, 1, heads.length).setValues([heads]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  return sheet;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
