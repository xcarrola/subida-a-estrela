/* store.js: talks to the Apps Script web app (apps-script/Codigo.gs) at the address in config.js.
 *   status()                         -> "ready" | "none"   none = no address configured
 *   startGame(name, avoid)           -> {ok, game, question:{q, options}}
 *   answer(game, n, choice, ms)      -> {ok, correct, gained, streak, points, info, next | result}
 *   topScores(n)                     -> entry[], rejects when the sheet cannot be reached
 * Failures are {ok:false, reason}: none | network | expired | few | invalid
 * The right answers and the scoring stay in the script. This page never receives them.
 */
(function () {
  "use strict";

  var URL_ = String(window.SCORES_URL || "").trim();
  var LIMIT_MS = 25000; // Apps Script can take several seconds to wake up
  var NAME_MAX = 20;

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
  // One silent retry is safe: the script gives the same reply to an answer it has already judged.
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
  function validQuestion(q) { return !!q && typeof q.q === "string" && Array.isArray(q.options) && q.options.length === 4 && q.options.every(function (o) { return typeof o === "string"; }); }
  async function startGame(name, avoid) {
    var r = await post({ what: "start", name: name, avoid: avoid });
    return !r.ok || validQuestion(r.question) ? r : { ok: false, reason: "network" };
  }
  async function answer(game, n, choice, ms) {
    var r = await post({ what: "answer", game: game, n: n, choice: choice, ms: Math.round(ms) });
    return !r.ok || r.result || validQuestion(r.next) ? r : { ok: false, reason: "network" };
  }
  async function topScores(n) {
    if (!ready()) throw new Error("no address");
    var r = await call(URL_ + "?n=" + (n || 200));
    if (!r || !r.ok || !Array.isArray(r.scores)) throw new Error("bad answer");
    return r.scores.map(function (d) { return cleanEntry(d, d && d.runId); }).filter(Boolean).sort(byRank);
  }

  // Left over from the version that kept questions and unsent scores on the device
  try { localStorage.removeItem("subida:bank"); localStorage.removeItem("subida:pending"); } catch (e) { /* private mode */ }

  window.Store = {
    startGame: startGame, answer: answer, topScores: topScores,
    status: function () { return ready() ? "ready" : "none"; },
    util: { cleanName: cleanName, nameKey: nameKey, cleanEntry: cleanEntry, byRank: byRank, bestPerPlayer: bestPerPlayer }
  };
})();
