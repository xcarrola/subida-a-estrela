/** @OnlyCurrentDoc */
// Subida à Estrela: runs the quiz from this spreadsheet. The answers never leave it.
//
// POST {what:"start", name, avoid}      -> {ok, game, question}                  a new game, first question
// POST {what:"answer", game, n, choice, ms} -> {ok, correct, points, next|result}   one attempt per question
// GET  ?n=200                           -> {ok, scores}                          the leaderboard
//
// Nothing here returns the right option, not even after a wrong answer. The score is worked out here and saved with the last answer.
// Tab "Perguntas": one question per row. Tab "Pontuações": one game per row.
// Setup: see README.md. After a change: Deploy > Manage deployments > Edit > New version.
const SHEET = 'Pontuações';
const HEADERS = ['Data', 'Nome', 'Pontos', 'Certas', 'Segundos', 'Versão das perguntas', 'Id'];
const QUESTION_SHEET = 'Perguntas';
const QUESTION_HEADERS = ['Pergunta', 'Resposta certa', 'Errada 1', 'Errada 2', 'Errada 3', 'Explicação (facultativa)'];
const QUESTIONS = 10;
const LIMIT = 15000;
const KEEP = 21600;
const MAX_ROWS = 20000;

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.what === 'start') return json_(start_(d));
    if (d.what === 'answer') return json_(answer_(d));
    return json_({ ok: false, reason: 'invalid' });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, reason: 'error' });
  }
}

function doGet(e) {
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

// Draws the questions, in random order and with the options shuffled. Those in "avoid" (the last game) come last.
function start_(d) {
  const name = cleanName_(d.name);
  if (!name) return { ok: false, reason: 'invalid' };
  tab_(SHEET);
  const bank = shuffle_(readQuestions_().filter(x => !x.problem).map(x => x.question));
  if (bank.length < QUESTIONS) return { ok: false, reason: 'few' };
  const avoid = new Set(Array.isArray(d.avoid) ? d.avoid.slice(0, 50).map(String) : []);
  const drawn = bank.filter(q => !avoid.has(q.q)).concat(bank.filter(q => avoid.has(q.q))).slice(0, QUESTIONS);
  const qs = shuffle_(drawn).map(q => {
    const order = shuffle_([0, 1, 2, 3]);
    return { q: q.q, options: order.map(i => q.options[i]), right: order.indexOf(0), info: q.info };
  });
  const id = Utilities.getUuid().replace(/-/g, '');
  const game = { name: name, qs: qs, n: 0, points: 0, correct: 0, streak: 0, ms: 0, reply: null };
  CacheService.getScriptCache().put(id, JSON.stringify(game), KEEP);
  return { ok: true, game: id, question: public_(game) };
}

// The lock makes "one attempt" true even for requests sent at the same moment.
function answer_(d) {
  const id = String(d.game);
  if (!/^[0-9a-f]{32}$/.test(id)) return { ok: false, reason: 'invalid' };
  const lock = LockService.getScriptLock(), cache = CacheService.getScriptCache();
  if (!lock.tryLock(20000)) return { ok: false, reason: 'busy' };
  try {
    const raw = cache.get(id);
    if (!raw) return { ok: false, reason: 'expired' };
    const g = JSON.parse(raw);
    // Sent again after a lost reply: same reply, whatever the choice is now
    if (g.reply && d.n === g.n - 1) return g.reply;
    if (d.n !== g.n || g.n >= QUESTIONS) return { ok: false, reason: 'invalid' };
    const q = g.qs[g.n], ms = typeof d.ms === 'number' && d.ms >= 0 ? Math.min(LIMIT, d.ms) : LIMIT;
    const correct = ms < LIMIT && d.choice === q.right;
    g.streak = correct ? g.streak + 1 : 0;
    const gained = correct ? 100 + Math.round(50 * (1 - ms / LIMIT)) + 10 * (g.streak - 1) : 0;
    g.points += gained;
    g.correct += correct ? 1 : 0;
    g.ms += ms;
    g.n += 1;
    // The explanation can give the answer away, so it only comes with a right one
    g.reply = { ok: true, correct: correct, gained: gained, streak: g.streak, points: g.points, info: correct ? q.info : '' };
    if (g.n < QUESTIONS) g.reply.next = public_(g);
    else g.reply.result = { points: g.points, correct: g.correct, total: QUESTIONS, seconds: Math.round(g.ms / 1000), saved: save_(id, g) };
    cache.put(id, JSON.stringify(g), KEEP);
    return g.reply;
  } finally { lock.releaseLock(); }
}

function public_(g) {
  return { q: g.qs[g.n].q, options: g.qs[g.n].options };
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
