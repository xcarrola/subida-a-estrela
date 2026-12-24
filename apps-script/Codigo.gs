/**
 * @OnlyCurrentDoc  (the script can only reach this spreadsheet)
 *
 * Subida à Estrela: keeps the scores and the question bank in this spreadsheet.
 * Paste into Extensions > Apps Script, then Deploy > New deployment > Web app
 * (Execute as: Me, Who has access: Anyone).
 *
 * POST  body = JSON score        -> {ok:true} or {ok:false, reason}
 * GET   ?n=200                   -> {ok:true, scores:[...]}, best first
 * GET   ?what=questions          -> {ok:true, questions:[...]}
 *
 * Tab "Pontuações": delete a row to remove a score, edit a cell to correct it.
 * Tab "Perguntas": one question per row. The game reads it when the page opens.
 * Both tabs are created on first use. Keep their names and the order of the columns.
 * The menu "Subida à Estrela > Verificar perguntas" lists the rows the game would ignore.
 */
const SHEET = 'Pontuações';
const HEADERS = ['Data', 'Nome', 'Pontos', 'Certas', 'Segundos', 'Versão das perguntas', 'Id'];
const QUESTION_SHEET = 'Perguntas';
const QUESTION_HEADERS = ['Pergunta', 'Resposta certa', 'Errada 1', 'Errada 2', 'Errada 3', 'Explicação (facultativa)'];
const QUESTIONS = 10;       // questions per game
const SECONDS = 15;         // time limit per question
const MAX_ROWS = 20000;     // stops a flood of fake scores from filling the sheet

function doPost(e) {
  let score;
  try { score = check_(JSON.parse(e.postData.contents)); } catch (err) { score = null; }
  if (!score) return json_({ ok: false, reason: 'invalid' });

  tab_(SHEET);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return json_({ ok: false, reason: 'busy' });
  try {
    const sheet = tab_(SHEET), last = sheet.getLastRow();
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
  if (e && e.parameter && e.parameter.what === 'questions') return json_({ ok: true, questions: readQuestions_().filter(x => !x.problem).map(x => x.question) });
  const n = Math.min(200, Math.max(1, parseInt(e && e.parameter && e.parameter.n, 10) || 200));
  const sheet = tab_(SHEET), last = sheet.getLastRow();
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

/** Every non-empty row of the questions tab, with the reason when the game cannot use it. The limits match store.js. */
function readQuestions_() {
  const sheet = tab_(QUESTION_SHEET), last = sheet.getLastRow();
  if (last < 2) return [];
  const seen = {};
  // Display values: a year or a date arrives exactly as it looks in the cell
  return sheet.getRange(2, 1, last - 1, QUESTION_HEADERS.length).getDisplayValues().map((r, i) => {
    const c = r.map(v => String(v).trim()), options = c.slice(1, 5), key = c[0].toLowerCase();
    let problem = '';
    if (!c.some(v => v)) return null;
    if (!c[0]) problem = 'falta a pergunta';
    else if (c[0].length > 200) problem = 'a pergunta passa de 200 caracteres';
    else if (options.some(o => !o)) problem = 'falta uma das quatro respostas';
    else if (options.some(o => o.length > 80)) problem = 'uma resposta passa de 80 caracteres';
    else if (new Set(options.map(o => o.toLowerCase())).size !== 4) problem = 'há respostas repetidas';
    else if (seen[key]) problem = 'pergunta repetida';
    if (!problem) seen[key] = true;
    return { row: i + 2, problem: problem, question: { q: c[0], options: options, answer: 0, info: c[5].slice(0, 240) } };
  }).filter(x => x);
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Subida à Estrela').addItem('Verificar perguntas', 'verificarPerguntas').addToUi();
}

function verificarPerguntas() {
  const all = readQuestions_(), bad = all.filter(x => x.problem), good = all.length - bad.length;
  let text = good + ' perguntas prontas.';
  if (good < QUESTIONS) text += ' O jogo precisa de pelo menos ' + QUESTIONS + '. Até lá, usa a lista de reserva.';
  if (bad.length) text += '\n\nLinhas a corrigir:\n' + bad.slice(0, 30).map(x => 'Linha ' + x.row + ': ' + x.problem).join('\n');
  SpreadsheetApp.getUi().alert(text);
}

/** Returns a tab, creating both on first use. */
function tab_(name) {
  const file = SpreadsheetApp.getActiveSpreadsheet();
  if (file.getSheetByName(name)) return file.getSheetByName(name);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000); // two first visitors must not create the same tab twice
  try {
    if (!file.getSheetByName(SHEET)) {
      const s = file.insertSheet(SHEET);
      s.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
      s.setFrozenRows(1);
      s.getRange('A2:A').setNumberFormat('yyyy-mm-dd hh:mm');
    }
    if (!file.getSheetByName(QUESTION_SHEET)) {
      const s = file.insertSheet(QUESTION_SHEET);
      s.getRange('A:F').setNumberFormat('@'); // plain text, so Sheets never turns an answer into a date or a formula
      s.getRange(1, 1, 1, QUESTION_HEADERS.length).setValues([QUESTION_HEADERS]).setFontWeight('bold');
      s.getRange(2, 1, STARTER.length, QUESTION_HEADERS.length).setValues(STARTER);
      s.setFrozenRows(1);
      s.setColumnWidth(1, 380);
      s.setColumnWidths(2, 4, 170);
      s.setColumnWidth(6, 380);
    }
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  return file.getSheetByName(name);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Placeholder questions, written once when the tab is created. Replace them in the sheet, not here. */
const STARTER = [
  ["Qual é a serra mais alta de Portugal continental?", "Serra da Estrela", "Serra do Gerês", "Serra de Monchique", "Serra de Sintra", "O ponto mais alto da Serra da Estrela fica a 1993 metros."],
  ["Qual é o ponto mais alto de todo o território português?", "Montanha do Pico", "Torre", "Pico Ruivo", "Fóia", "O Pico, nos Açores, tem 2351 metros."],
  ["Qual destes rios nasce na Serra da Estrela?", "Mondego", "Tejo", "Douro", "Guadiana", "O Mondego passa por Coimbra e chega ao mar na Figueira da Foz."],
  ["De que árvore se tira a cortiça?", "Sobreiro", "Castanheiro", "Pinheiro-bravo", "Oliveira", "A casca do sobreiro volta a crescer depois de cada descortiçamento."],
  ["Com que leite se faz o queijo Serra da Estrela?", "Ovelha", "Vaca", "Cabra", "Búfala", "O leite é coalhado com flor de cardo."],
  ["Que moeda se usava em Portugal antes do euro?", "Escudo", "Peseta", "Lira", "Franco", "As notas e moedas de euro chegaram em janeiro de 2002."],
  ["Quantas patas tem um inseto?", "Seis", "Quatro", "Oito", "Dez", "As aranhas têm oito patas, por isso não são insetos."],
  ["Que gás retiram as plantas do ar para fazer a fotossíntese?", "Dióxido de carbono", "Azoto", "Hélio", "Metano", "Com luz, água e dióxido de carbono, a planta produz açúcares e liberta oxigénio."],
  ["Em que ano foi a Revolução dos Cravos?", "1974", "1910", "1964", "1986", "Foi a 25 de Abril, hoje o Dia da Liberdade."],
  ["Quem escreveu «Os Lusíadas»?", "Luís de Camões", "Fernando Pessoa", "Eça de Queirós", "Gil Vicente", "O poema foi publicado em 1572."],
  ["O que acontece à água a ferver quando subimos uma montanha?", "Ferve a uma temperatura mais baixa", "Ferve a uma temperatura mais alta", "Ferve sempre a 100 °C", "Deixa de poder ferver", "Quanto menor é a pressão do ar, menos calor é preciso para a água ferver."],
  ["Qual destas ilhas pertence aos Açores?", "São Miguel", "Porto Santo", "Madeira", "Berlenga Grande", "São Miguel é a maior das nove ilhas dos Açores."],
  ["Que rio passa entre o Porto e Vila Nova de Gaia?", "Douro", "Minho", "Lima", "Sado", "O Douro nasce em Espanha e chega ao mar junto ao Porto."],
  ["Qual destes mamíferos consegue mesmo voar?", "Morcego", "Esquilo", "Doninha", "Ouriço-cacheiro", "As asas do morcego são pele esticada entre os dedos muito compridos."],
  ["Que tipo de rocha é o granito?", "Magmática", "Sedimentar", "Metamórfica", "Vegetal", "O granito forma-se quando o magma arrefece devagar no interior da Terra."],
  ["O que recolhem as abelhas das flores para fazer mel?", "Néctar", "Resina", "Orvalho", "Seiva", "Ao irem de flor em flor, as abelhas também transportam pólen."],
  ["Qual é o planeta mais próximo do Sol?", "Mercúrio", "Vénus", "Marte", "Terra", "Mercúrio dá uma volta ao Sol em cerca de 88 dias."],
  ["Qual é o ponto mais ocidental da Europa continental?", "Cabo da Roca", "Cabo de São Vicente", "Cabo Espichel", "Cabo Carvoeiro", "O Cabo da Roca fica no concelho de Sintra."],
  ["Qual é a presa principal do lince-ibérico?", "Coelho-bravo", "Javali", "Truta", "Perdiz", "Sem coelhos-bravos, o lince-ibérico dificilmente sobrevive."],
  ["Para onde aponta a agulha de uma bússola?", "Norte magnético", "Nascer do sol", "Mar mais próximo", "Ponto mais alto", "O norte magnético não coincide exatamente com o norte geográfico."]
];
