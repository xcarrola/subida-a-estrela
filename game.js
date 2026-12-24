/* game.js: rules, scene and screens. Data comes from route.js, questions.js and art.js; storage from store.js. */
const DEFAULT_STYLE = "cartaz"; // "cartaz", "pixel", "papel" or "burel"

/* ================= rules (no page needed; tested in Node) ================= */
const Rules = window.Rules = (function () {
  "use strict";
  const N = 10, LIMIT = 15000;

  // Unbiased integer in 0..n-1: values above the last full multiple of n are thrown away.
  function randomInt(n) {
    const top = Math.floor(0x100000000 / n) * n, buf = new Uint32Array(1);
    do crypto.getRandomValues(buf); while (buf[0] >= top);
    return buf[0] % n;
  }
  // Fisher-Yates on a copy
  function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  // n distinct questions, those not in `previous` (ids) first; option order shuffled too.
  function draw(bank, n, previous) {
    const byId = new Map(bank.map(q => [q.id, q]));
    if (byId.size < n) throw new Error("O banco precisa de pelo menos " + n + " perguntas.");
    const old = new Set(previous || []), all = shuffle([...byId.values()]);
    const picked = all.filter(q => !old.has(q.id)).concat(all.filter(q => old.has(q.id))).slice(0, n);
    return shuffle(picked).map(q => {
      const order = shuffle([0, 1, 2, 3]);
      return { id: q.id, q: q.q, info: q.info || "", options: order.map(i => q.options[i]), answer: order.indexOf(q.answer) };
    });
  }
  // streak = right answers in a row, this one included
  function score(right, elapsedMs, streak) {
    if (!right || elapsedMs >= LIMIT) return 0;
    const speed = Math.round(50 * (1 - Math.max(0, elapsedMs) / LIMIT));
    return 100 + speed + 10 * (streak - 1);
  }
  return { N, LIMIT, randomInt, shuffle, draw, score };
})();

/* ================= scene ================= */
const Scene = window.Scene = (function () {
  "use strict";
  const SEG = 560, STEP = 4, PAD = 900; // world units (hiker = 64 high); one question = SEG units
  const W = SEG * Rules.N;
  let cv, ctx, art, route, S = 1, dpr = 1, vw = 0, vh = 0;
  let heights, pois, props, flocks, sprites = {}, layers = [], clouds, flakes;
  let x = 0, target = 0, pace = 1, mood = "", moodT = 0, stride = 0, clock = 0, calm = false, dirty = true;
  let onPass = null, passed = new Set();
  const cache = new Map();

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  function rng(seed) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // Altitude along the route: monotone cubic (no overshoot between points)
  function curve(pts) {
    const n = pts.length, d = [], m = [];
    for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / Math.max(1e-6, pts[i + 1][0] - pts[i][0]));
    for (let i = 0; i < n; i++) {
      const a = d[i - 1], b = d[i];
      m.push(a === undefined ? b : b === undefined ? a : a * b <= 0 ? 0 : (2 * a * b) / (a + b));
    }
    let k = 0;
    return km => {
      if (km <= pts[0][0]) return pts[0][1];
      if (km >= pts[n - 1][0]) return pts[n - 1][1];
      if (pts[k][0] > km) k = 0;
      while (pts[k + 1][0] < km) k++;
      const h = pts[k + 1][0] - pts[k][0], t = (km - pts[k][0]) / h, t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * pts[k][1] + (t3 - 2 * t2 + t) * h * m[k] + (3 * t2 - 2 * t3) * pts[k + 1][1] + (t3 - t2) * h * m[k + 1];
    };
  }
  let altAt;
  const kmMax = () => route.points[route.points.length - 1][0];
  const altitude = p => altAt(clamp(p, 0, 1) * kmMax());
  const altP = wx => { const a = altitude(wx / W), lo = route.points[0][1]; return clamp((a - lo) / (1993 - lo), 0, 1); };

  function groundY(wx) { // world height, up is positive
    const f = clamp((wx + PAD) / STEP, 0, heights.length - 1.001), i = Math.floor(f);
    return heights[i] + (heights[i + 1] - heights[i]) * (f - i);
  }

  function buildWorld() {
    altAt = curve(route.points);
    const base = route.points[0][1], range = 1993 - base;
    // Vertical exaggeration: about 0.42 average slope, less when a stretch would look like a wall.
    let steep = 0;
    for (let a = 0; a < W; a += 40) steep = Math.max(steep, Math.abs(altitude((a + 40) / W) - altitude(a / W)) / 40);
    const k = Math.max(0.24 * W / range, Math.min(0.42 * W / range, 0.95 / steep));
    heights = [];
    for (let wx = -PAD; wx <= W + PAD; wx += STEP) {
      let h = (altitude(wx / W) - base) * k;
      if (wx < 0) h = wx * 0.06;
      if (wx > W + 330) h -= Math.pow((wx - W - 330) / 40, 2) * 1.6;
      heights.push(h);
    }
    // Landmarks at their km, nudged apart where they would overlap; each gets a small flat platform.
    const size = p => (art.sprites[p.sprite] || { w: 60 }).w;
    pois = route.pois.map(p => ({ ...p, x: clamp(p.km / kmMax(), 0, 1) * W, w: size(p) }));
    pois[0].x = Math.max(pois[0].x, pois[0].w / 2 + 34); // the hiker starts beside the first landmark and ends beside the last
    for (let i = 1; i < pois.length; i++) pois[i].x = Math.max(pois[i].x, pois[i - 1].x + (pois[i - 1].w + pois[i].w) / 2 + 24);
    for (let i = pois.length - 1; i >= 0; i--) {
      if (i === pois.length - 1) { pois[i].x = W + pois[i].w / 2 + 44; continue; }
      const max = pois[i + 1].x - (pois[i + 1].w + pois[i].w) / 2 - 24;
      pois[i].x = Math.min(pois[i].x, max);
    }
    const src = heights.slice();
    for (const p of pois) {
      const h0 = src[Math.round((p.x + PAD) / STEP)], half = p.w / 2 + 6;
      for (let i = 0; i < heights.length; i++) {
        const far = Math.abs(i * STEP - PAD - p.x) - half;
        if (far < 130) heights[i] += (h0 - heights[i]) * (1 - smooth(far / 130));
      }
      p.y = h0;
    }
    // Vegetation by altitude
    const r = rng(1993), free = (wx, w) => pois.every(p => Math.abs(p.x - wx) > (p.w + w) / 2 + 4);
    const kinds = [["tree_chestnut", 0, 950], ["tree_oak", 600, 1250], ["tree_pine", 700, 1500], ["bush_broom", 950, 1750], ["bush_juniper", 1450, 1960], ["boulder", 900, 1993]];
    props = [];
    for (let wx = -PAD + 60; wx < W + 420; wx += 44 + r() * 86) {
      const a = altitude(wx / W), can = (art.vegetation ? art.vegetation(altP(wx)) : kinds.filter(q => a >= q[1] && a <= q[2]).map(q => q[0])).filter(k => art.sprites[k]);
      if (a > 1500 && r() < 0.35 || !can.length) continue;
      const key = can[Math.floor(r() * can.length)], sp = art.sprites[key], scale = 0.8 + r() * 0.4;
      if (free(wx, sp.w * scale)) props.push({ key, x: wx, scale, half: /^tree/.test(key) ? 7 : sp.w * scale * 0.4 });
    }
    flocks = [];
    for (const at of [0.3, 0.5, 0.66]) { // each flock on the gentlest free stretch nearby
      let best = null;
      for (let wx = W * at; wx < W * at + 700; wx += 20) {
        if (!free(wx + 78, 190)) continue;
        let steepest = 0;
        for (let u = 0; u < 160; u += 20) steepest = Math.max(steepest, Math.abs(groundY(wx + u + 20) - groundY(wx + u)) / 20);
        if (!best || steepest < best.steepest) best = { wx, steepest };
      }
      if (best && best.steepest < 0.6) for (let i = 0; i < 4; i++) flocks.push({ key: i === 3 && at !== 0.5 ? "sheepdog" : "sheep", x: best.wx + i * 46 + r() * 16, t: r() * 9 });
    }
    clouds = Array.from({ length: 7 }, (_, i) => ({ x: i * 210 + r() * 90, y: 0.08 + r() * 0.3, s: 0.6 + r() * 0.6, v: 4 + r() * 5 }));
    flakes = Array.from({ length: 26 }, () => ({ x: r(), y: r(), v: 0.05 + r() * 0.07, s: 0.4 + r() * 0.5, w: r() * 6 }));
  }

  // Each SVG becomes one Image, then one canvas at the size drawn on screen.
  function load(svg, w, h) {
    const s = { w, h, img: new Image(), c: null, ready: false, under: null };
    if (!/<svg[^>]*\swidth=/.test(svg)) svg = svg.replace("<svg", `<svg width="${w}" height="${h}"`);
    s.img.onload = () => { s.ready = true; raster(s); dirty = true; };
    s.img.onerror = () => console.warn("Imagem SVG inválida");
    s.img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    return s;
  }
  function raster(s) {
    if (!s.ready || !S) return;
    const c = s.c = s.c || document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(s.w * s.k * S * dpr)); c.height = Math.max(1, Math.ceil(s.h * s.k * S * dpr));
    const g = c.getContext("2d");
    g.drawImage(s.img, 0, 0, c.width, c.height);
    if (s.layer) try { // colour of the tile's bottom row fills the space under it
      const d = g.getImageData(c.width >> 1, c.height - 2, 1, 1).data;
      s.under = d[3] > 200 ? `rgb(${d[0]},${d[1]},${d[2]})` : null;
    } catch (e) { s.under = null; }
  }
  function loadArt() {
    sprites = {}; layers = [];
    for (const [key, sp] of Object.entries(art.sprites)) {
      const one = q => Object.assign(load(q.svg, q.w, q.h), { ax: q.ax, ay: q.ay, k: 1 });
      sprites[key] = Array.isArray(sp) ? sp.map(one) : one(sp);
    }
    for (const l of art.layers) layers.push(Object.assign(load(l.svg, l.w, l.h), { k: 1, layer: true, parallax: l.parallax, y: l.y }));
  }
  function resize() {
    const b = cv.getBoundingClientRect();
    if (!b.width || !b.height) return;
    vw = b.width; vh = b.height; dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(vw * dpr); cv.height = Math.round(vh * dpr);
    const s = clamp(Math.min(vh / 370, vw / 330), 0.72, 2.1);
    const again = s !== S || !raster.dpr || raster.dpr !== dpr;
    S = s; raster.dpr = dpr;
    if (again) { for (const k in sprites) [].concat(sprites[k]).forEach(raster); layers.forEach(raster); }
    cache.clear(); dirty = true;
    render();
  }

  function put(sp, wx, wy, cam, scale, flip) { // wx, wy = world position of the contact point
    if (!sp || !sp.c) return;
    const k = S * (scale || 1), sx = (wx - cam.x) * S + cam.sx, sy = cam.sy - (wy - cam.y) * S;
    const l = sx - (flip ? sp.w - sp.ax : sp.ax) * k;
    if (l > vw || l + sp.w * k < 0) return;
    if (flip) { ctx.save(); ctx.translate(sx, 0); ctx.scale(-1, 1); ctx.drawImage(sp.c, -sp.ax * k, sy - sp.ay * k, sp.w * k, sp.h * k); ctx.restore(); }
    else ctx.drawImage(sp.c, l, sy - sp.ay * k, sp.w * k, sp.h * k);
  }
  const memo = (kind, p) => { const id = kind + Math.round(p * 100); if (!cache.has(id)) cache.set(id, art[kind](Math.round(p * 100) / 100)); return cache.get(id); };

  function render() {
    if (!vw || !heights) return;
    const p = altP(x), cam = { x, y: groundY(x), sx: vw < 700 ? vw * 0.4 : vw * 0.36, sy: vh * 0.7 };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [top, bottom] = memo("sky", p), sky = ctx.createLinearGradient(0, 0, 0, vh * 0.8);
    sky.addColorStop(0, top); sky.addColorStop(1, bottom);
    ctx.fillStyle = sky; ctx.fillRect(0, 0, vw, vh);

    if (sprites.sun && sprites.sun.c) { const u = sprites.sun; ctx.drawImage(u.c, vw * 0.84 - u.w * S / 2, vh * 0.4 - u.h * S / 2, u.w * S, u.h * S); }
    const span = Math.max(vw + 260 * S, 1000 * S);
    for (const c of clouds) {
      const sp = sprites.cloud;
      if (!sp || !sp.c) break;
      let cx = (c.x * S + clock * c.v * S - x * 0.08 * S) % span; if (cx < 0) cx += span;
      ctx.drawImage(sp.c, cx - 220 * S, c.y * vh, sp.w * c.s * S, sp.h * c.s * S);
    }
    for (const l of layers) {
      if (!l.c) continue;
      const w = l.w * S, h = l.h * S, y = l.y * vh - h + Math.max(0, l.parallax - 0.12) * 0.5 * p * vh; // near ridges sink as we climb
      let ox = -(x * l.parallax * S) % w; if (ox > 0) ox -= w;
      for (; ox < vw; ox += w) ctx.drawImage(l.c, Math.floor(ox), y, Math.ceil(w) + 1, h);
      if (l.under && y + h < vh) { ctx.fillStyle = l.under; ctx.fillRect(0, y + h - 1, vw, vh - y - h + 1); }
    }

    // Behind the ground line, so slopes hide the feet of trees and buildings
    const lean = q => Math.min(groundY(q.x - q.half), groundY(q.x), groundY(q.x + q.half));
    const near = (wx, m) => { const sx = (wx - x) * S + cam.sx; return sx > -m * S && sx < vw + m * S; };
    for (const q of props) if (near(q.x, 160)) put(sprites[q.key], q.x, lean(q), cam, q.scale);
    for (const q of pois) if (near(q.x, 320)) put(sprites[q.sprite], q.x, q.y, cam);
    put(sprites.flag, W + 26, groundY(W + 26), cam);

    // Ground
    const wl = x - cam.sx / S, wr = wl + vw / S;
    const gl = memo("ground", altP(wl)), gr = memo("ground", altP(wr)), gm = memo("ground", p);
    const mix = key => { const g = ctx.createLinearGradient(0, 0, vw, 0); g.addColorStop(0, gl[key]); g.addColorStop(1, gr[key]); return g; };
    const line = off => {
      ctx.beginPath();
      for (let sx = -8; sx <= vw + 8; sx += 6) {
        const sy = cam.sy - (groundY(wl + sx / S) - cam.y - off) * S;
        sx === -8 ? ctx.moveTo(sx, sy) : ctx.lineTo(sx, sy);
      }
    };
    line(0); ctx.lineTo(vw + 8, vh + 4); ctx.lineTo(-8, vh + 4); ctx.closePath();
    ctx.fillStyle = mix("fill"); ctx.fill();
    ctx.lineJoin = "round"; ctx.strokeStyle = mix("detail"); ctx.globalAlpha = 0.45; ctx.lineWidth = 3 * S;
    for (const off of [26, 58, 98]) { line(off); ctx.stroke(); }
    ctx.globalAlpha = 1; ctx.strokeStyle = mix("edge"); ctx.lineWidth = 7 * S; line(3); ctx.stroke();
    ctx.fillStyle = gm.detail;
    for (let c = Math.floor(wl / 38); c * 38 < wr; c++) { // pebbles, fixed to the ground
      const r = Math.abs(Math.sin(c * 91.7) * 1000) % 1, px = c * 38 + r * 30, off = 12 + r * 70;
      ctx.beginPath(); ctx.ellipse((px - wl) * S, cam.sy - (groundY(px) - cam.y - off) * S, (3 + r * 4) * S, 2 * S, 0, 0, 7); ctx.fill();
    }

    for (const q of flocks) if (near(q.x, 60)) {
      const hop = calm ? 0 : Math.max(0, Math.sin(clock * 1.7 + q.t)) * 1.5;
      put(sprites[q.key], q.x, groundY(q.x) + hop - 2, cam, 1, q.t > 5);
    }

    // Hiker
    let key = sprites.hiker_idle, back = 0, up = 0;
    if (mood === "slip") { key = sprites.hiker_slip; back = Math.sin(Math.min(1, moodT / 0.45) * Math.PI / 2) * 12; }
    else if (mood === "cheer") { key = sprites.hiker_cheer; up = calm ? 0 : Math.abs(Math.sin(moodT * 8)) * 9; }
    else if (x < target - 0.5) key = sprites.hiker_walk[Math.floor(stride / 15) % sprites.hiker_walk.length];
    put(key, x - back, groundY(x - back) + up - 1, cam);

    if (altitude(x / W) > 1650 && !calm && sprites.snowflake && sprites.snowflake.c) {
      const sp = sprites.snowflake, a = smooth((altitude(x / W) - 1650) / 200);
      ctx.globalAlpha = a;
      for (const f of flakes) {
        const fy = ((f.y + clock * f.v) % 1.1) * vh, fx = ((((f.x * vw + Math.sin(clock + f.w) * 14 - x * 0.5 * S) % vw) + vw) % vw);
        ctx.drawImage(sp.c, fx, fy - 10, sp.w * f.s * S, sp.h * f.s * S);
      }
      ctx.globalAlpha = 1;
    }
    dirty = false;
  }

  function checkPassed() {
    for (const q of pois) if (!passed.has(q.id) && x >= Math.min(q.x - 20, W - 60)) { passed.add(q.id); if (onPass) onPass(q); }
  }
  function step(dt) { // seconds
    if (calm) {
      if (x !== target) { x = target; dirty = true; checkPassed(); }
      if (mood) { moodT += dt; if (moodT > 1.4) { mood = ""; dirty = true; } }
      if (dirty) render();
      return;
    }
    clock += dt;
    if (mood) { moodT += dt; if (moodT > (mood === "slip" ? 0.95 : x >= W ? 2.6 : 0.75)) { mood = ""; } }
    if (!mood && x < target) {
      const v = 215 * pace * (target - x > SEG * 1.05 ? 2.4 : 1);
      const d = Math.min(target - x, v * dt);
      x += d; stride += d;
      checkPassed();
      if (x >= W) { mood = "cheer"; moodT = 0; }
    }
    render();
  }
  return {
    init(canvas, style, r, pass) {
      cv = canvas; ctx = cv.getContext("2d"); art = style; route = r; onPass = pass;
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      calm = mq.matches; mq.addEventListener("change", () => { calm = mq.matches; dirty = true; });
      buildWorld(); resize(); loadArt();
      new ResizeObserver(resize).observe(cv);
    },
    // progress 0..1: puts the hiker there without walking or announcing landmarks
    place(p) { x = target = p * W; mood = ""; passed = new Set(pois.filter(q => p > 0 && q.x - 20 <= x).map(q => q.id)); dirty = true; },
    begin() { checkPassed(); },
    advance(p, right) { target = p * W; pace = right ? 1.15 : 0.8; mood = right ? "cheer" : "slip"; moodT = 0; dirty = true; },
    step, altitude,
    progress: () => x / W,
    where: q => q.x / W,
    whereId: id => { const q = pois.find(p => p.id === id); return q ? q.x / W : 0; },
    points: () => route.points
  };
})();

/* ================= screens ================= */
(function () {
  "use strict";
  if (typeof document === "undefined") return;
  const $ = id => document.getElementById(id), U = Store.util, { N, LIMIT } = Rules;
  const show = (el, on) => el.toggleAttribute("hidden", !on); // the attribute also works on SVG
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const box = {
    get(k, d) { try { const v = localStorage.getItem("subida:" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("subida:" + k, JSON.stringify(v)); } catch (e) { /* private mode: play on */ } }
  };
  const fmt = n => String(n).replace(/\B(?=(\d{3})+$)/g, "\u202f");
  const day = iso => new Date(iso).toLocaleDateString("pt-PT", { day: "numeric", month: "short", year: "numeric" });
  const clockText = s => s < 60 ? s + " s" : Math.floor(s / 60) + " min " + (s % 60) + " s";

  let screen = "start", overlay = null, run = null, armedAt = 0, saveState = "";
  let boardMode = "best", rows = null, opener = null;

  /* ---------- style ---------- */
  const art = window.ART[DEFAULT_STYLE] || Object.values(window.ART)[0];
  function applyStyle() {
    const r = document.documentElement.style, ui = art.ui;
    const font = f => (/[,"']/.test(f) ? f : `"${f}"`) + ",system-ui,sans-serif";
    for (const k of ["bg", "panel", "ink", "muted", "accent", "good", "bad"]) r.setProperty("--" + k, ui[k]);
    r.setProperty("--accent-ink", ui.accentInk);
    r.setProperty("--radius", typeof ui.radius === "number" ? ui.radius + "px" : ui.radius);
    r.setProperty("--display", font(art.fonts.display)); r.setProperty("--body", font(art.fonts.body));
    // Title over the sky: whichever interface colour reads best there
    const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const lum = c => { g.fillStyle = "#000"; g.fillStyle = c; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).reduce((s, v, i) => { v /= 255; return s + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0); };
    const sky = lum(art.sky(0)[0]), ratio = c => { const a = lum(c); return (Math.max(a, sky) + 0.05) / (Math.min(a, sky) + 0.05); };
    r.setProperty("--on-sky", ratio(ui.ink) >= ratio(ui.panel) ? ui.ink : ui.panel);
    if (/^https:\/\/fonts\.googleapis\.com\//.test(art.fonts.href || "")) {
      const l = el("link"); l.rel = "stylesheet"; l.href = art.fonts.href; document.head.append(l);
    }
    fitType();
    if (document.fonts && document.fonts.load) {
      const wait = () => Promise.all([art.fonts.display, art.fonts.body].map(f => document.fonts.load("700 20px " + font(f), "Subida à Estrela"))).then(fitType, () => {});
      wait(); const l = document.head.lastElementChild; if (l && l.rel === "stylesheet") l.onload = wait;
    }
    addEventListener("resize", fitType);
  }
  // Display fonts differ a lot in width: scale them to the body font, and fit the title on one line.
  function fitType() {
    const r = document.documentElement.style, cs = getComputedStyle(document.documentElement), g = document.createElement("canvas").getContext("2d"), text = "Subida à Estrela";
    const width = v => { g.font = "700 100px " + cs.getPropertyValue(v); return g.measureText(text).width; };
    const d = width("--display"), room = $("scene").clientWidth - 40;
    r.setProperty("--dk", Math.min(1.4, Math.max(0.8, width("--body") / d)).toFixed(3));
    r.setProperty("--title", Math.min(84, $("scene").clientHeight * 0.24, 100 * room / d).toFixed(1) + "px");
  }

  /* ---------- head-up display ---------- */
  const NS = "http://www.w3.org/2000/svg";
  let dot, clip, prof, lastAlt = "";
  function buildProfile() {
    const pts = Scene.points(), lo = Math.min(...pts.map(p => p[1])), svg = $("profile");
    prof = p => [8 + p * 384, 32 - 26 * (Scene.altitude(p) - lo) / (1993 - lo)];
    svg.setAttribute("viewBox", "0 0 400 36"); svg.setAttribute("preserveAspectRatio", "none");
    const node = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
    let d = "M8 36"; for (let i = 0; i <= 80; i++) d += "L" + prof(i / 80).map(v => v.toFixed(1)).join(" "); d += "L392 36Z";
    const cp = node("clipPath", { id: "pclip" }); clip = node("rect", { x: 0, y: 0, width: 0, height: 36 }); cp.append(clip);
    dot = node("circle", { r: 5 });
    svg.append(cp, node("path", { d, class: "base" }), node("path", { d, class: "done", "clip-path": "url(#pclip)" }), dot);
  }
  function hud() {
    const p = Scene.progress(), alt = fmt(Math.round(Scene.altitude(p))) + " m";
    if (alt !== lastAlt) {
      lastAlt = alt; $("alt").textContent = alt;
      const [x, y] = prof(p); clip.setAttribute("width", x); dot.setAttribute("cx", x); dot.setAttribute("cy", y);
    }
  }
  const queue = []; let toastEnd = 0;
  function landmark(q) { queue.push(q); }
  function toastTick(now) {
    if (now < toastEnd && !(queue.length && now > toastEnd - 3500)) return;
    // Someone tapping fast can outrun the notes: skip landmarks left more than one question behind.
    while (queue.length > 1 && Scene.progress() - Scene.where(queue[0]) > 1 / N) queue.shift();
    const q = queue.shift(), t = $("toast");
    if (q) {
      t.children[0].textContent = q.name + ", " + fmt(Math.round(q.alt)) + " m";
      t.children[1].textContent = q.blurb || "";
      t.classList.add("on"); toastEnd = now + 7000;
    } else if (toastEnd) { t.classList.remove("on"); toastEnd = 0; }
  }
  function clearToast() { queue.length = 0; toastEnd = 0; $("toast").classList.remove("on"); }

  /* ---------- screens ---------- */
  function go(name, focus) {
    screen = name;
    for (const s of ["start", "play", "result"]) show($(s), s === name);
    show($("title"), name === "start"); show($("hud"), name !== "start"); show($("profile"), name !== "start");
    if (focus !== false) ({ start: $("title"), play: $("q"), result: $("rtitle") })[name].focus({ preventScroll: true });
  }
  function open(name) {
    if (screen === "play") return;
    opener = document.activeElement;
    overlay = name; $("app").inert = true; show($(name), true); $(name).scrollTop = 0;
    $("boardh").focus({ preventScroll: true });
    watchScores();
  }
  function close() {
    if (!overlay) return;
    show($(overlay), false); overlay = null; $("app").inert = false;
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  }

  /* ---------- a run ---------- */
  // The sheet's questions when it has enough of them, otherwise the bundled reserve
  async function bank() {
    const sheet = await Store.questions(6000);
    if (sheet.length >= N) return { list: sheet, version: "folha" };
    return { list: (window.QUESTIONS || []).filter(q => U.validateQuestion(q).ok), version: String(window.QUESTIONS_VERSION || "").slice(0, 12) };
  }
  let starting = false;
  async function begin() {
    if (starting) return;
    const name = U.cleanName($("name").value), err = $("nameerr");
    const fail = m => { err.textContent = m; show(err, true); $("name").focus(); };
    if (!name) return fail("Escreve o teu nome para começares.");
    show(err, false);
    const b = $("startform").querySelector("button[type=submit]");
    starting = true; b.textContent = "A preparar a mochila…";
    const { list, version } = await bank();
    starting = false; b.textContent = "Começar";
    if (overlay) close();
    let qs;
    try { qs = Rules.draw(list, N, box.get("last", [])); } catch (e) { return fail("Ainda não há perguntas suficientes para jogar."); }
    show(err, false); $("name").value = name; box.set("name", name); box.set("last", qs.map(q => q.id));
    run = { id: U.newRunId(), name, qs, bank: version, i: 0, phase: "question", elapsed: 0, chosen: null, gained: 0, points: 0, correct: 0, streak: 0, ms: 0, entry: null };
    clearToast(); Scene.place(0); go("play"); question(); Scene.begin();
  }
  function question() {
    const q = run.qs[run.i];
    $("play").classList.remove("fb"); $("play").scrollTop = 0;
    for (const id of ["verdict", "info", "next"]) show($(id), false);
    show($("clock"), true);
    $("q").textContent = q.q; $("q").classList.toggle("long", q.q.length > 90);
    $("options").replaceChildren(...q.options.map((o, i) => { const b = el("button", o); b.type = "button"; b.onclick = () => answer(i); return b; }));
    $("count").textContent = (run.i + 1) + " de " + N; $("pts").textContent = fmt(run.points) + " pts";
    armedAt = performance.now() + 500; // a double tap on "Continuar" must not choose an answer
    tickClock(); $("q").focus({ preventScroll: true });
  }
  let shownSec = -1;
  function tickClock() {
    const left = Math.max(0, LIMIT - run.elapsed), s = Math.ceil(left / 1000);
    $("clock").querySelector("i").style.transform = "scaleX(" + left / LIMIT + ")";
    if (s !== shownSec) { shownSec = s; $("clock").querySelector("span").textContent = s + " s"; $("clock").classList.toggle("low", s <= 5); }
  }
  function answer(i) { // i = option, or null when time ran out
    if (!run || run.phase !== "question" || (i !== null && performance.now() < armedAt)) return;
    if (run.elapsed >= LIMIT) i = null;
    const q = run.qs[run.i], right = i === q.answer;
    run.phase = "feedback"; run.chosen = i; run.elapsed = Math.min(run.elapsed, LIMIT); run.ms += run.elapsed;
    run.streak = right ? run.streak + 1 : 0;
    run.gained = Rules.score(right, run.elapsed, run.streak);
    run.points += run.gained; if (right) run.correct++;
    Scene.advance((run.i + 1) / N, right);
    if (run.i === N - 1) finish();
    feedback();
  }
  function feedback() {
    const q = run.qs[run.i], right = run.chosen === q.answer, v = $("verdict");
    $("play").classList.add("fb"); $("play").scrollTop = 0; show($("clock"), false);
    v.textContent = right ? "Certo! +" + run.gained + " pontos" : run.chosen === null ? "Acabou o tempo" : "Não é essa";
    if (right && run.streak > 1) v.textContent += " (" + run.streak + " seguidas)";
    v.style.color = right ? "var(--good)" : "var(--bad)"; show(v, true);
    $("q").textContent = q.q; $("q").classList.add("long");
    const btn = (i, cls, note) => { const b = el("button", null, cls); b.type = "button"; b.disabled = true; b.append(el("span", q.options[i]), el("small", note)); return b; };
    const list = [btn(q.answer, "right", "Resposta certa")];
    if (!right && run.chosen !== null) list.push(btn(run.chosen, "wrong", "A tua resposta"));
    $("options").replaceChildren(...list);
    $("info").textContent = q.info; show($("info"), !!q.info);
    $("next").textContent = run.i === N - 1 ? "Ver resultado" : "Continuar"; show($("next"), true);
    $("count").textContent = (run.i + 1) + " de " + N; $("pts").textContent = fmt(run.points) + " pts";
    armedAt = performance.now() + 700;
    v.focus({ preventScroll: true });
  }
  function next() {
    if (!run || run.phase !== "feedback" || performance.now() < armedAt) return;
    if (run.i === N - 1) { run.phase = "done"; go("result"); return result(); }
    Object.assign(run, { i: run.i + 1, phase: "question", elapsed: 0, chosen: null, gained: 0 });
    question();
  }

  /* ---------- result and saving ---------- */
  function finish() { // the entry exists as soon as the last answer is given
    run.entry = {
      name: run.name, points: run.points, correct: run.correct, total: N, seconds: Math.round(run.ms / 1000),
      playedAt: new Date().toISOString().replace(/\.\d+Z$/, ".000Z"),
      bank: run.bank, runId: run.id
    };
    box.set("results", [run.entry, ...box.get("results", []).filter(e => e && e.runId !== run.id)].slice(0, 50));
    save();
  }
  async function save() {
    const mine = run;
    if (!mine || !mine.entry || mine.saved || mine.saving) return;
    mine.saving = true; saveState = "saving"; drawSave();
    const r = await Store.saveScore(mine.entry);
    mine.saving = false; mine.saved = r.ok;
    if (run !== mine) return;
    saveState = r.ok ? "saved" : r.reason === "none" ? "off" : r.reason === "full" || r.reason === "invalid" ? "refused" : "later"; drawSave();
  }
  function result() {
    const e = run.entry;
    $("rtitle").textContent = "Chegaste à Estrela, " + e.name + "!";
    $("rpoints").textContent = fmt(e.points);
    $("rdetail").textContent = "pontos, com " + e.correct + " de " + e.total + " respostas certas em " + clockText(e.seconds);
    drawSave();
  }
  const SAVE_TEXT = {
    saving: "A guardar a pontuação…", saved: "Pontuação guardada na classificação.",
    later: "Não foi possível guardar agora. A pontuação fica neste dispositivo e é enviada quando voltares a abrir o jogo.",
    off: "A classificação ainda não está ligada. A pontuação ficou só neste dispositivo.",
    refused: "A classificação não aceitou esta pontuação. Ficou só neste dispositivo."
  };
  function drawSave() { $("rsave").textContent = SAVE_TEXT[saveState] || ""; show($("retry"), saveState === "later"); }
  $("retry").onclick = save;

  /* ---------- leaderboard ---------- */
  let boardFail = "", boardCall = 0;
  async function watchScores() {
    const mine = ++boardCall;
    rows = null; boardFail = Store.status() === "ready" ? "" : "off"; drawBoards();
    if (boardFail) return;
    try { const list = await Store.topScores(200); if (mine === boardCall) rows = list; }
    catch (e) { if (mine === boardCall) boardFail = "error"; }
    if (mine === boardCall) drawBoards();
  }
  function drawBoards() { if (overlay === "board") drawBoard(); }
  function drawBoard() {
    $("tabbest").setAttribute("aria-pressed", boardMode === "best"); $("taball").setAttribute("aria-pressed", boardMode === "all");
    const local = box.get("results", []).map(e => U.cleanEntry(e)).filter(Boolean).sort(U.byRank);
    let list = rows || [], note = "";
    if (!rows) {
      if (!boardFail) note = "A carregar a classificação…";
      else {
        list = local;
        note = "Não foi possível abrir a classificação geral." + (local.length ? " Estes são os resultados deste dispositivo." : " Tenta de novo daqui a pouco.");
      }
    } else if (!rows.length) note = "Ainda ninguém chegou ao cume. Sê a primeira pessoa!";
    else if (rows.length >= 200) note = "As 200 melhores partidas.";
    if (boardMode === "best") list = U.bestPerPlayer(list);
    $("boardnote").textContent = note; show($("boardnote"), !!note);
    $("boardlist").replaceChildren(...list.map((e, i) => {
      const li = el("li"), who = el("span", e.name, "who");
      who.append(el("small", e.correct + "/" + e.total + " certas, " + day(e.playedAt)));
      if (run && e.runId === run.id) li.className = "me";
      li.append(el("span", i + 1, "rank num"), who, el("span", fmt(e.points), "pts num"));
      return li;
    }));
  }

  /* ---------- wiring ---------- */
  $("startform").onsubmit = ev => { ev.preventDefault(); begin(); };
  $("next").onclick = next;
  $("again").onclick = () => { if (run && run.saving) run.saving = false; run = null; clearToast(); Scene.place(0); go("start"); };
  $("tabbest").onclick = () => { boardMode = "best"; drawBoard(); };
  $("taball").onclick = () => { boardMode = "all"; drawBoard(); };
  document.querySelectorAll("[data-open]").forEach(b => { b.onclick = () => open(b.dataset.open); });
  document.querySelectorAll("[data-close]").forEach(b => { b.onclick = close; });
  addEventListener("keydown", e => { if (e.key === "Escape") close(); });

  // One loop. The question timer only runs here, and time spent hidden never counts.
  let last = 0;
  document.addEventListener("visibilitychange", () => { last = 0; });
  function frame(now) {
    const dt = last && !document.hidden ? Math.min(1000, now - last) : 0; last = now;
    if (!overlay && !document.hidden) {
      if (screen === "play" && run && run.phase === "question" && now >= armedAt) {
        run.elapsed += dt; tickClock();
        if (run.elapsed >= LIMIT) answer(null);
      }
      Scene.step(Math.min(0.1, dt / 1000));
      if (screen !== "start") { hud(); toastTick(now); }
    }
    requestAnimationFrame(frame);
  }

  applyStyle();
  Scene.init($("canvas"), art, window.ROUTE, landmark);
  buildProfile();
  $("name").value = box.get("name", "") || "";
  requestAnimationFrame(frame);
  Store.init();
})();
