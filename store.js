/* store.js: talks to the Apps Script web app (apps-script/Codigo.gs) at the address in config.js.
 *   status()                         -> "ready" | "none"   none = no address configured
 *   prepare()                        fetches questions ahead of time, so that starting is instant
 *   startGame(avoid)                 -> {ok, id, questions:[{q, options, salt, hash, info}]}
 *   check(question, option)          -> {correct, info}    on the device, no network
 *   saveScore({id, name, answers})   -> {ok, result}       kept on the device and sent later when it fails
 *   nameTaken(name)                  -> true | false      false too when the sheet does not answer in time
 *   suggest({name, q, options, right}) -> {ok}         a player's question, for review in the sheet
 *   topScores(n)                     -> entry[], rejects when the sheet cannot be reached
 * Failures are {ok:false, reason}: none | network | few | invalid | full
 */
(function () {
  "use strict";

  var URL_ = String(window.SCORES_URL || "").trim();
  var LIMIT_MS = 25000; // Apps Script can take several seconds to wake up
  var NAME_MAX = 20;
  var N = 10; // questions per game, as Rules.N in game.js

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

  // text/plain keeps this a "simple" request: Apps Script does not answer CORS preflights.
  // One silent retry is safe: the script saves each game id only once.
  async function post(body) {
    if (!ready()) return { ok: false, reason: "none" };
    for (var attempt = 0; ; attempt++) {
      try {
        var r = await call(URL_, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
        if (r && (r.ok || (r.reason !== "busy" && r.reason !== "error"))) return r;
      } catch (err) { /* offline, timeout or an error page */ }
      if (attempt) return { ok: false, reason: "network" };
      await new Promise(function (ok) { setTimeout(ok, 800); });
    }
  }
  function validQuestion(q) {
    return !!q && Array.isArray(q.options) && q.options.length === 4 &&
      [q.q, q.salt, q.hash, q.info].concat(q.options).every(function (v) { return typeof v === "string"; });
  }

  // Each draw serves one game. An old one is fetched again, so that corrections in the sheet reach the next game.
  var FRESH_MS = 10 * 60000, draw = null;
  function prepare() {
    if (draw && Date.now() - draw.at < FRESH_MS) return draw.reply;
    var mine = draw = { at: Date.now(), reply: fetchDraw() };
    mine.reply.then(function (r) { if (!r.ok && draw === mine) draw = null; });
    return mine.reply;
  }
  async function fetchDraw() {
    if (!ready()) return { ok: false, reason: "none" };
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        var r = await call(URL_ + "?what=questions");
        if (r && r.reason === "few") return { ok: false, reason: "few" };
        if (r && r.ok && Array.isArray(r.questions) && r.questions.length >= N && r.questions.every(validQuestion)) return r;
      } catch (err) { /* offline, timeout or an error page */ }
    }
    return { ok: false, reason: "network" };
  }
  function shuffle(list) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function newId() { return Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return b.toString(16).padStart(2, "0"); }).join(""); }
  // Questions of the last game ("avoid") only fill the gaps
  async function startGame(avoid) {
    var r = await prepare();
    if (!r.ok) return r;
    draw = null;
    var old = new Set(Array.isArray(avoid) ? avoid : []), all = shuffle(r.questions);
    var picked = all.filter(function (q) { return !old.has(q.q); }).concat(all.filter(function (q) { return old.has(q.q); })).slice(0, N);
    return { ok: true, id: newId(), questions: shuffle(picked) };
  }

  async function digest(salt, k, text) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + "|" + k + "|" + text)));
  }
  async function check(q, option) {
    if (option === null) return { correct: false, info: "" };
    if (btoa(String.fromCharCode.apply(null, await digest(q.salt, 0, option))) !== q.hash) return { correct: false, info: "" };
    var bytes = Uint8Array.from(atob(q.info), function (c) { return c.charCodeAt(0); }); // sealed with the right answer
    for (var i = 0, key; i < bytes.length; i++) {
      if (i % 32 === 0) key = await digest(q.salt, i / 32 + 1, option);
      bytes[i] ^= key[i % 32];
    }
    return { correct: true, info: new TextDecoder().decode(bytes) };
  }

  /* ---------- scores: kept on the device until the sheet has them ---------- */
  var PENDING = "subida:unsent";
  function pending() { try { var l = JSON.parse(localStorage.getItem(PENDING)); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
  function setPending(l) { try { localStorage.setItem(PENDING, JSON.stringify(l.slice(-20))); } catch (e) { /* private mode */ } }
  function drop(id) { setPending(pending().filter(function (g) { return g && g.id !== id; })); }
  async function saveScore(game) {
    drop(game.id); setPending(pending().concat(game));
    var r = await post(Object.assign({ what: "score" }, game));
    if (r.ok || r.reason === "invalid") drop(game.id);
    return r;
  }
  async function sendPending() {
    for (var g of pending()) if (g && !(await saveScore(g)).ok) return;
  }

  // Each name is asked once per visit. A slow or missing answer must not keep anyone from playing.
  var asked = {};
  function nameTaken(name) {
    var k = nameKey(name);
    if (!k) return Promise.resolve(false);
    if (!asked[k]) {
      asked[k] = post({ what: "name", name: name }).then(function (r) { if (!r.ok) delete asked[k]; return !!r.taken; });
    }
    return Promise.race([asked[k], new Promise(function (ok) { setTimeout(ok, 6000, false); })]);
  }
  // The id stays the same while the player retries the same text, so it is saved only once
  var lastTry = { text: "", id: "" };
  function suggest(s) {
    var text = JSON.stringify(s);
    if (lastTry.text !== text) lastTry = { text: text, id: newId() };
    return post(Object.assign({ what: "suggest", id: lastTry.id }, s));
  }
  async function topScores(n) {
    if (!ready()) throw new Error("no address");
    var r = await call(URL_ + "?n=" + (n || 200));
    if (!r || !r.ok || !Array.isArray(r.scores)) throw new Error("bad answer");
    return r.scores.map(function (d) { return cleanEntry(d, d && d.runId); }).filter(Boolean).sort(byRank);
  }

  // Left over from the version that kept questions and unsent scores on the device
  try { localStorage.removeItem("subida:bank"); localStorage.removeItem("subida:pending"); } catch (e) { /* private mode */ }

  addEventListener("online", sendPending);
  sendPending();

  window.Store = {
    prepare: prepare, startGame: startGame, check: check, saveScore: saveScore, nameTaken: nameTaken, suggest: suggest, topScores: topScores,
    status: function () { return ready() ? "ready" : "none"; },
    util: { cleanName: cleanName, nameKey: nameKey, cleanEntry: cleanEntry, byRank: byRank, bestPerPlayer: bestPerPlayer }
  };
})();
