/* store.js: scores and questions live in a Google Sheet, behind an Apps Script web app (apps-script/Codigo.gs).
 * The address comes from config.js. Another backend only has to keep these methods:
 *   status()             -> "ready" | "none"      none = no address configured
 *   init()               -> Promise<boolean>      also resends scores that failed to save earlier
 *   saveScore(entry)     -> Promise<{ok, reason}> reason: none | invalid | full | timeout | error
 *   questions(ms)        -> Promise<question[]>   the sheet's bank; waits at most ms, then falls back to the copy
 *                                                 kept from the last visit, or [] when there is none
 *   topScores(n)         -> Promise<entry[]>      rejects when the sheet cannot be reached
 * Scores are computed on the phone, so they can be forged. The script only rejects impossible ones.
 */
(function () {
  "use strict";

  var URL_ = String(window.SCORES_URL || "").trim();
  var LIMIT_MS = 25000; // Apps Script can take several seconds to wake up
  var NAME_MAX = 20;
  var KEY = "subida:pending";

  /* ---------- pure helpers ---------- */

  // Trims, collapses spaces, drops control/format characters, caps at 20 characters.
  function cleanName(v) {
    var s = String(v == null ? "" : v).normalize("NFC").replace(/\s/g, " ").replace(/\p{C}/gu, "").replace(/ +/g, " ").trim();
    return Array.from(s).slice(0, NAME_MAX).join("").trim();
  }
  // Case- and accent-insensitive key to group plays by player.
  function nameKey(v) {
    return cleanName(v).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
  }

  function validateQuestion(x) {
    var errors = [];
    var q = String(x && x.q != null ? x.q : "").trim();
    var raw = x && Array.isArray(x.options) ? x.options : [];
    var options = raw.map(function (o) { return String(o == null ? "" : o).trim(); });
    var answer = x ? x.answer : null;
    if (!q) errors.push("Escreve a pergunta.");
    if (q.length > 200) errors.push("A pergunta não pode passar de 200 caracteres.");
    if (options.length !== 4 || options.some(function (o) { return !o; })) errors.push("Preenche as quatro opções.");
    else if (new Set(options.map(function (o) { return o.normalize("NFC").toLowerCase(); })).size !== 4) errors.push("As quatro opções têm de ser diferentes.");
    if (options.some(function (o) { return o.length > 80; })) errors.push("Cada opção pode ter até 80 caracteres.");
    if (!Number.isInteger(answer) || answer < 0 || answer > 3) errors.push("Marca a opção certa.");
    var info = String(x && x.info != null ? x.info : "").trim().slice(0, 240);
    return { ok: !errors.length, errors: errors, value: { q: q, options: options, answer: answer, info: info } };
  }

  // Database rows are untrusted: rebuild every field, return null when it makes no sense.
  function cleanEntry(d, id) {
    if (!d || typeof d !== "object") return null;
    var int = function (v, max) { return Number.isInteger(v) && v >= 0 && v <= max ? v : null; };
    var e = {
      name: cleanName(typeof d.name === "string" ? d.name : ""),
      points: int(d.points, 65535), correct: int(d.correct, 255), total: int(d.total, 255), seconds: int(d.seconds, 65535),
      playedAt: typeof d.playedAt === "string" && !isNaN(Date.parse(d.playedAt)) ? d.playedAt : null,
      bank: typeof d.bank === "string" ? d.bank.slice(0, 12) : "",
      runId: typeof d.runId === "string" ? d.runId.slice(0, 40) : ""
    };
    if (!e.name || e.points === null || e.correct === null || !e.total || e.seconds === null || !e.playedAt || e.correct > e.total) return null;
    if (id) e.id = id;
    return e;
  }

  function byRank(a, b) { return b.points - a.points || a.seconds - b.seconds || Date.parse(a.playedAt) - Date.parse(b.playedAt); }
  function bestPerPlayer(list) {
    var seen = new Set();
    return list.slice().sort(byRank).filter(function (e) {
      var k = nameKey(e.name);
      return seen.has(k) ? false : (seen.add(k), true);
    });
  }

  function newRunId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(10)), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  /* ---------- Google Sheet backend ---------- */

  function ready() { return /^https:\/\/script\.google\.com\/.+\/exec$/.test(URL_) || /^http:\/\/localhost[:/]/.test(URL_); }

  async function call(url, options) {
    var c = new AbortController(), t = setTimeout(function () { c.abort(); }, LIMIT_MS);
    try {
      var r = await fetch(url, Object.assign({ signal: c.signal, redirect: "follow", credentials: "omit" }, options));
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }

  // Scores that could not be sent wait on this device. The script ignores a runId it already has, so resending is safe.
  function pending() { try { var v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function keep(list) { try { localStorage.setItem(KEY, JSON.stringify(list.slice(-20))); } catch (e) { /* private mode */ } }
  function drop(id) { keep(pending().filter(function (e) { return e.runId !== id; })); }

  async function send(e) {
    // text/plain keeps this a "simple" request: Apps Script does not answer CORS preflights.
    try {
      var r = await call(URL_, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(e) });
      return r && r.ok ? { ok: true } : { ok: false, reason: r && r.reason === "invalid" ? "invalid" : r && r.reason === "full" ? "full" : "error" };
    } catch (err) { return { ok: false, reason: err && err.name === "AbortError" ? "timeout" : "error" }; }
  }
  async function saveScore(entry) {
    var e = cleanEntry(entry);
    if (!e) return { ok: false, reason: "invalid" };
    if (!ready()) return { ok: false, reason: "none" };
    keep(pending().filter(function (x) { return x.runId !== e.runId; }).concat(e));
    var r = await send(e);
    if (r.ok || r.reason === "invalid") drop(e.runId);
    return r;
  }
  var started = null;
  function init() {
    return started = started || (async function () {
      if (!ready()) return false;
      loadQuestions();
      for (var e of pending()) {
        var r = await send(e);
        if (r.ok || r.reason === "invalid") drop(e.runId); else break;
      }
      return true;
    })();
  }
  var BANK = "subida:bank", loading = null;
  function cleanBank(list) {
    return (Array.isArray(list) ? list : []).map(function (x) {
      var v = validateQuestion(x);
      return v.ok ? Object.assign({ id: "s:" + v.value.q }, v.value) : null;
    }).filter(Boolean);
  }
  function loadQuestions() {
    return loading = loading || call(URL_ + "?what=questions").then(function (r) {
      if (!r || !r.ok || !Array.isArray(r.questions)) throw new Error("bad answer");
      try { localStorage.setItem(BANK, JSON.stringify(r.questions)); } catch (e) { /* private mode */ }
      return cleanBank(r.questions);
    }).catch(function () { loading = null; return null; }); // the next game tries again
  }
  async function questions(ms) {
    if (!ready()) return [];
    var list = await Promise.race([loadQuestions(), new Promise(function (r) { setTimeout(r, ms, null); })]);
    if (list) return list;
    try { return cleanBank(JSON.parse(localStorage.getItem(BANK))); } catch (e) { return []; }
  }
  async function topScores(n) {
    if (!ready()) throw new Error("no address");
    var r = await call(URL_ + "?n=" + (n || 200));
    if (!r || !r.ok || !Array.isArray(r.scores)) throw new Error("bad answer");
    return r.scores.map(function (d) { return cleanEntry(d, d && d.runId); }).filter(Boolean).sort(byRank);
  }

  window.Store = {
    init: init, questions: questions, saveScore: saveScore, topScores: topScores,
    status: function () { return ready() ? "ready" : "none"; },
    util: { NAME_MAX: NAME_MAX, cleanName: cleanName, nameKey: nameKey, validateQuestion: validateQuestion, cleanEntry: cleanEntry, byRank: byRank, bestPerPlayer: bestPerPlayer, newRunId: newRunId }
  };
})();
