/** @OnlyCurrentDoc */
// Subida à Estrela: questions and scores, kept in this spreadsheet.
//
// GET  ?what=questions               -> {ok, questions}      a random draw, each with a salted hash of its right answer
// POST {what:"score", id, name, answers:[{q, a, ms}]} -> {ok, result}   judged again here, then saved
// GET  ?n=200                        -> {ok, scores}         the leaderboard
//
// The page checks answers by itself against the hash. This hides the answers from view, but trying the four options breaks it.
// Tab "Perguntas": one question per row. Tab "Pontuações": one game per row.
// Setup: see README.md. After a change: Deploy > Manage deployments > Edit > New version.
const SHEET = 'Pontuações';
const HEADERS = ['Data', 'Nome', 'Pontos', 'Certas', 'Segundos', 'Versão das perguntas', 'Id'];
const QUESTION_SHEET = 'Perguntas';
const QUESTION_HEADERS = ['Pergunta', 'Resposta certa', 'Errada 1', 'Errada 2', 'Errada 3', 'Explicação (facultativa)'];
const QUESTIONS = 10;
const LIMIT = 15000;
const DRAW = 20;
const MAX_ROWS = 20000;

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.what === 'score') return json_(score_(d));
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
  return { ok: true, questions: bank.slice(0, DRAW).map(q => {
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
  const right = new Map(readQuestions_().filter(x => !x.problem).map(x => [x.question.q, x.question.options[0]]));
  const g = { name: name, points: 0, correct: 0, ms: 0 };
  let streak = 0;
  list.forEach(a => {
    const ms = typeof a.ms === 'number' && a.ms >= 0 ? Math.min(LIMIT, a.ms) : LIMIT;
    const correct = ms < LIMIT && typeof a.a === 'string' && right.get(a.q) === a.a;
    streak = correct ? streak + 1 : 0;
    g.points += correct ? 100 + Math.round(50 * (1 - ms / LIMIT)) + 10 * (streak - 1) : 0;
    g.correct += correct ? 1 : 0;
    g.ms += ms;
  });
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, reason: 'busy' };
  try {
    return { ok: true, result: { points: g.points, correct: g.correct, total: QUESTIONS, seconds: Math.round(g.ms / 1000), saved: save_(id, g) } };
  } finally { lock.releaseLock(); }
}

// A leading apostrophe keeps text as text: a name like "=1+1" must not become a formula.
function save_(id, g) {
  const sheet = tab_(SHEET), last = sheet.getLastRow();
  if (last > MAX_ROWS) return false;
  if (last > 1 && sheet.getRange(2, 7, last - 1, 1).getValues().some(r => String(r[0]) === id)) return true;
  sheet.appendRow([new Date(), "'" + g.name, g.points, g.correct, Math.round(g.ms / 1000), 'folha', "'" + id]);
  SpreadsheetApp.flush();
  return true;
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
  SpreadsheetApp.getUi().createMenu('Subida à Estrela').addItem('Verificar perguntas', 'verificarPerguntas').addToUi();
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
  const heads = name === SHEET ? HEADERS : QUESTION_HEADERS, sheet = file.insertSheet(name);
  if (name === QUESTION_SHEET) sheet.getRange('A:F').setNumberFormat('@');
  sheet.getRange(1, 1, 1, heads.length).setValues([heads]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  return sheet;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
