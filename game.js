/* game.js: scene and screens. Data comes from route.js and art.js. Questions, answer checks and saved scores go through store.js. */
const DEFAULT_STYLE = "cartaz"; // "cartaz", "pixel", "papel" or "burel"

/* The same limits as QUESTIONS and LIMIT in apps-script/Codigo.gs */
const Rules = window.Rules = { N: 10, LIMIT: 15000 };

/* ================= scene ================= */
const Scene = window.Scene = (function () {
  "use strict";
  const SEG = 560, STEP = 4, PAD = 900; // world units (hiker = 64 high); one question = SEG units
  const W = SEG * Rules.N;
  let cv, ctx, art, route, S = 1, dpr = 1, vw = 0, vh = 0;
  let heights, pois, props, homes, flocks, sprites = {}, layers = [], clouds, flakes;
  let x = 0, target = 0, mood = "", moodT = 0, stride = 0, clock = 0, calm = false, dirty = true;
  let onStop = null, hurrying = false, stops;
  let climb = [], folk = [], group = []; // neighbours: every kind there is, and those climbing with the player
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
  // The stops are evenly spaced on screen, whatever the real distance: between two of them, the kilometres stretch or shrink.
  // The altitude matches the note at each stop, and follows the real profile in between.
  function between(p) {
    const f = clamp(p, 0, 1) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(f)), t = f - i, a = stops[i], b = stops[i + 1];
    const lo = altAt(a.at), hi = altAt(b.at);
    return { i, t, real: (altAt(a.at + (b.at - a.at) * t) - lo) / (hi - lo) };
  }
  const altitude = p => { const q = between(p); return stops[q.i].alt + (stops[q.i + 1].alt - stops[q.i].alt) * q.real; };
  const altP = wx => { const a = altitude(wx / W), lo = route.points[0][1]; return clamp((a - lo) / (1993 - lo), 0, 1); };

  function groundY(wx) { // world height, up is positive
    const f = clamp((wx + PAD) / STEP, 0, heights.length - 1.001), i = Math.floor(f);
    return heights[i] + (heights[i + 1] - heights[i]) * (f - i);
  }

  function buildWorld() {
    altAt = curve(route.points);
    stops = route.pois.filter(p => !p.scenery).map(p => ({ ...p, at: p.km }));
    stops[0].at = 0; stops[0].alt = route.start.alt; // the village itself
    // Height on screen: long climbs are toned down and short ones raised, so every stretch goes up at a walkable slope.
    const rise = [0];
    for (let i = 1; i < stops.length; i++) rise.push(rise[i - 1] + 50 + 0.34 * (stops[i].alt - stops[i - 1].alt));
    const profile = wx => { const q = between(wx / W); return rise[q.i] + (rise[q.i + 1] - rise[q.i]) * (0.3 * q.real + 0.7 * q.t); };
    heights = [];
    for (let wx = -PAD; wx <= W + PAD; wx += STEP) {
      let h = profile(wx);
      if (wx < 0) h = wx * 0.06;
      if (wx > W + 330) h -= Math.pow((wx - W - 330) / 40, 2) * 1.6;
      heights.push(h);
    }
    // Each stop is a small flat platform with its landmark beside the hiker
    const size = p => (art.sprites[p.sprite] || { w: 60 }).w, last = stops.length - 1;
    pois = stops.map((p, i) => ({ ...p, w: size(p), stand: i * SEG, x: i * SEG + (i === 0 ? size(p) / 2 + 34 : i === last ? size(p) / 2 + 44 : Math.min(90, size(p) / 2 + 30)) }));
    const src = heights.slice(), BLEND = 110;
    for (const p of pois) {
      const h0 = src[Math.round((p.stand + PAD) / STEP)], from = p.stand - 34, to = p === pois[last] ? p.x + p.w / 2 : Math.max(p.stand + 40, p.x + p.w * 0.36);
      for (let i = 0; i < heights.length; i++) {
        const wx = i * STEP - PAD, far = wx < from ? from - wx : wx > to ? wx - to : 0;
        if (far < BLEND) heights[i] += (h0 - heights[i]) * (1 - smooth(far / BLEND));
      }
      p.y = h0;
    }
    for (let k = 0; k < 6; k++) heights = heights.map((h, i) => (heights[Math.max(0, i - 3)] + h + heights[Math.min(heights.length - 1, i + 3)]) / 3); // round off the edges
    for (const p of pois) p.y = Math.min(groundY(p.x - p.w * 0.3), groundY(p.x), groundY(p.x + p.w * 0.3)) + 1;
    for (const q of route.pois.filter(p => p.scenery)) {
      const i = stops.findIndex(p => p.km > q.km) - 1, w = size(q), wx = (i + 0.67) * SEG;
      pois.push({ ...q, w, x: wx, y: groundY(wx - w * 0.3) });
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
    // The village around the church, set back from the trail
    homes = [{ x: -168, k: 0.92 }, { x: pois[0].x + 205, k: 0.8 }].filter(() => art.sprites.village);
    props = props.filter(q => q.x < -330 || q.x > pois[0].x + 330 || (q.x > pois[0].x + 80 && q.x < pois[0].x + 100));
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
    const one = z => Object.assign(load(z.svg, z.w, z.h), { ax: z.ax, ay: z.ay, k: 1 }), steps = l => (l || []).map(c => ({ up: c.up, walk: c.walk.map(one) }));
    for (const [key, sp] of Object.entries(art.sprites)) {
      sprites[key] = Array.isArray(sp) ? sp.map(one) : one(sp);
    }
    climb = steps(art.climb);
    folk = (art.folk || []).map(q => ({ who: q.who, k: q.k, climb: steps(q.climb), walk: q.walk.map(one), idle: one(q.idle), cheer: one(q.cheer) }));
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
    if (again) { for (const k in sprites) [].concat(sprites[k]).forEach(raster); layers.forEach(raster); for (const q of folk) [...q.walk, q.idle, q.cheer].forEach(raster); for (const c of [climb, ...folk.map(q => q.climb)].flat()) c.walk.forEach(raster); }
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
  // The walking step for this ground: the steeper it is, the more the back leans forward and the knees bend
  function pace(flat, climbs, wx, n) {
    const g = slope(wx);
    let walk = flat, best = Math.abs(g);
    for (const c of climbs) if (Math.abs(g - c.up) < best) { best = Math.abs(g - c.up); walk = c.walk; }
    return walk[((n % 4) + 4) % 4];
  }
  // Drops of sweat fly off the hiker's forehead on steep ground
  function sweat(cam) {
    const hard = clamp((slope(x) - 0.28) / 0.2, 0, 1);
    if (!hard || calm) return;
    const [sx, sy] = toScreen(x, groundY(x), cam);
    ctx.fillStyle = "#E4F3F2"; ctx.strokeStyle = "#1D5663"; ctx.lineWidth = 0.9 * S;
    for (let i = 0; i < 3; i++) {
      const t = (clock * 1.15 + i / 3) % 1, dx = 6 - t * (17 + i * 5), dy = 53 + t * 20 - t * t * 24, r = 2.5 * S * hard;
      ctx.globalAlpha = Math.min(1, 3 * (1 - t));
      ctx.save(); ctx.translate(sx + dx * S, sy - dy * S); ctx.rotate(0.9 - t * 0.9);
      ctx.beginPath(); ctx.moveTo(0, -2.1 * r); ctx.quadraticCurveTo(1.5 * r, 0, 0, r); ctx.quadraticCurveTo(-1.5 * r, 0, 0, -2.1 * r); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  // Lettering is drawn here because an SVG image cannot use the page's fonts
  function lettering(text, sx, sy, w, h, colour) {
    ctx.save(); ctx.fillStyle = colour; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    ctx.font = `400 100px ${art.fonts.display}`;
    const m = ctx.measureText(text), k = Math.min(w / m.width, h / 72);
    ctx.font = `400 ${100 * k}px ${art.fonts.display}`;
    ctx.fillText(text, sx, sy + 36 * k); ctx.restore();
  }
  const toScreen = (wx, wy, cam) => [(wx - cam.x) * S + cam.sx, cam.sy - (wy - cam.y) * S];
  function townSign(cam) {
    const [sx, sy] = toScreen(-82, groundY(-82) - 3, cam), w = 112 * S, h = 34 * S, top = sy - 74 * S;
    if (sx + w < 0) return;
    ctx.fillStyle = "#46646C"; for (const d of [-36, 33]) ctx.fillRect(sx + d * S, top + h - 2, 4 * S, sy - top - h + 4);
    ctx.fillStyle = art.ui.ink; ctx.fillRect(sx - w / 2, top, w, h);
    ctx.fillStyle = art.ui.panel; ctx.fillRect(sx - w / 2 + 2.5 * S, top + 2.5 * S, w - 5 * S, h - 5 * S);
    lettering("UNHAIS DA SERRA", sx, top + h / 2, w - 16 * S, h - 14 * S, art.ui.ink);
  }
  // At the top: the board with the summit's name, and the village flag above it
  function summitSign(cam) {
    const [sx, sy] = toScreen(W + 30, groundY(W + 30), cam), w = 84 * S, h = 38 * S, top = sy - 118 * S, l = sx - w + 10 * S;
    if (l > vw) return;
    ctx.fillStyle = "#6B3A20"; ctx.fillRect(sx - 1.5 * S, top - 34 * S, 3.5 * S, sy - top + 36 * S);
    const wave = calm ? 0 : Math.sin(clock * 2.4) * 2 * S, fw = 56 * S, fh = 19 * S, ft = top - 30 * S, fl = sx - fw;
    ctx.beginPath(); ctx.moveTo(sx, ft); ctx.quadraticCurveTo(sx - fw / 2, ft + wave, fl, ft); ctx.lineTo(fl + 6 * S, ft + fh / 2); ctx.lineTo(fl, ft + fh); ctx.quadraticCurveTo(sx - fw / 2, ft + fh + wave, sx, ft + fh); ctx.closePath();
    ctx.fillStyle = art.ui.accent; ctx.fill();
    lettering("UNHAIS", sx - fw / 2 + 2 * S, ft + fh / 2 + wave / 2, fw - 18 * S, fh - 8 * S, art.ui.panel);
    ctx.fillStyle = art.ui.ink; ctx.fillRect(l, top, w, h);
    ctx.fillStyle = art.ui.panel; ctx.fillRect(l + 2.5 * S, top + 2.5 * S, w - 5 * S, h - 5 * S);
    lettering("TORRE", l + w / 2, top + 14.5 * S, w - 14 * S, 17 * S, art.ui.ink);
    lettering("1993 m", l + w / 2, top + 29 * S, w - 14 * S, 8.5 * S, art.ui.ink);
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
    for (const q of homes) if (near(q.x, 220)) put(sprites.village, q.x, Math.min(groundY(q.x - 60), groundY(q.x + 60)), cam, q.k);
    for (const q of props) if (near(q.x, 160)) put(sprites[q.key], q.x, lean(q), cam, q.scale);
    for (const q of pois) if (near(q.x, 320)) put(sprites[q.sprite], q.x, q.y, cam);
    summitSign(cam); townSign(cam);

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

    // Neighbours, a step behind; newcomers run up from the left
    for (let i = group.length - 1; i >= 0; i--) {
      const q = group[i], f = folk[q.kind], wx = x - q.gap, moving = q.gap > q.slot + 1 || (!mood && x < target - 0.5);
      const joy = mood === "cheer" && q.gap <= q.slot + 1;
      const hop = joy && !calm ? Math.abs(Math.sin(moodT * 8 + i)) * 8 : 0;
      put(joy ? f.cheer : moving ? pace(f.walk, f.climb, wx, Math.floor((stride + q.run) / 15 + i)) : f.idle, wx, groundY(wx) + hop - 1, cam, f.k);
    }
    // Hiker
    let key = sprites.hiker_idle, back = 0, up = 0, toil = false;
    if (mood === "slip") { key = sprites.hiker_slip; back = Math.sin(Math.min(1, moodT / 0.45) * Math.PI / 2) * 12; }
    else if (mood === "cheer") { key = sprites.hiker_cheer; up = calm ? 0 : Math.abs(Math.sin(moodT * 8)) * 9; }
    else if (x < target - 0.5) { key = pace(sprites.hiker_walk, climb, x, Math.floor(stride / 15)); toil = true; }
    put(key, x - back, groundY(x - back) + up - 1, cam);
    if (toil) sweat(cam);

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

  // Slope under the hiker, averaged over a couple of steps
  const slope = wx => (groundY(wx + 18) - groundY(wx - 18)) / 36;
  function arrive() {
    hurrying = false; dirty = true;
    if (x >= W) { mood = "cheer"; moodT = 0; }
    if (onStop) onStop(pois[Math.round(x / SEG)]);
  }
  function step(dt) { // seconds
    if (calm) {
      if (x !== target) { x = target; arrive(); }
      if (mood) { moodT += dt; if (moodT > 1.4) { mood = ""; dirty = true; } }
      if (dirty) render();
      return;
    }
    clock += dt;
    for (const q of group) if (q.gap > q.slot) { const d = Math.min(q.gap - q.slot, 230 * dt); q.gap -= d; q.run += d; }
    if (mood) { moodT += dt; if (moodT > (mood === "slip" ? 0.95 : x >= W ? 2.6 : 0.75) || hurrying) { mood = ""; } }
    if (!mood && x < target) {
      // Same pace on every stretch; the steeper the ground, the slower the walk
      // On hard ground each step is a push and a pause, and shorter
      const g = Math.max(0, slope(x)), hard = Math.min(1, g / 0.45);
      const v = 235 / (1 + 3.6 * g) * (1 + 0.5 * hard * Math.cos(stride / 15 * Math.PI)) * (hurrying ? 5 : 1);
      const d = Math.min(target - x, v * dt);
      x += d; stride += d * (1 + 0.25 * hard);
      if (x >= target) arrive();
    }
    render();
  }
  return {
    init(canvas, style, r, stop) {
      cv = canvas; ctx = cv.getContext("2d"); art = style; route = r; onStop = stop;
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      calm = mq.matches; mq.addEventListener("change", () => { calm = mq.matches; dirty = true; });
      buildWorld(); resize(); loadArt();
      new ResizeObserver(resize).observe(cv);
    },
    // progress 0..1: puts the hiker there without walking or announcing the stop
    place(p) { x = target = p * W; mood = ""; group = []; hurrying = false; dirty = true; },
    // Walks to the next stop, and calls the stop function on arrival
    advance(p, right) { target = p * W; mood = right ? "cheer" : "slip"; moodT = 0; dirty = true; },
    hurry() { hurrying = true; },
    // One more neighbour joins. Returns who it is.
    join() {
      if (!folk.length) return "";
      const i = group.length, kind = i % folk.length, slot = 27 + i * 16;
      group.push({ kind, slot, gap: calm ? slot : slot + 230, run: 0 }); dirty = true;
      return folk[kind].who;
    },
    redraw() { dirty = true; },
    step, altitude,
    progress: () => x / W, slope,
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
  const TITLE = "És mesmo de Unhais?";
  const fmt = n => String(n).replace(/\B(?=(\d{3})+$)/g, "\u202f");
  const day = iso => new Date(iso).toLocaleDateString("pt-PT", { day: "numeric", month: "short", year: "numeric" });
  const clockText = s => s < 60 ? s + " s" : Math.floor(s / 60) + " min " + (s % 60) + " s";

  let screen = "start", overlay = null, run = null, armedAt = 0;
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
      const wait = () => Promise.all([art.fonts.display, art.fonts.body].map(f => document.fonts.load("700 20px " + font(f), TITLE))).then(() => { fitType(); Scene.redraw(); }, () => {});
      wait(); const l = document.head.lastElementChild; if (l && l.rel === "stylesheet") l.onload = wait;
    }
    addEventListener("resize", fitType);
  }
  // Display fonts differ a lot in width: scale them to the body font, and fit the title on one line.
  function fitType() {
    const r = document.documentElement.style, cs = getComputedStyle(document.documentElement), g = document.createElement("canvas").getContext("2d"), text = TITLE;
    const width = v => { g.font = "700 100px " + cs.getPropertyValue(v); return g.measureText(text).width; };
    const d = width("--display"), room = $("scene").clientWidth - 40;
    r.setProperty("--dk", Math.min(1.4, Math.max(0.8, width("--body") / d)).toFixed(3));
    r.setProperty("--title", Math.min(84, $("scene").clientHeight * 0.15, 100 * room / d).toFixed(1) + "px");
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
  // The note about a landmark: shown on arrival, gone when the next question comes
  function note(q) {
    const t = $("toast");
    t.children[0].textContent = q.name + ", " + fmt(Math.round(q.alt)) + " m";
    t.children[1].textContent = q.blurb || "";
    t.classList.add("on");
  }
  function clearNote() { $("toast").classList.remove("on"); }
  function arrived(q) {
    if (!run || run.phase !== "feedback") return;
    run.there = true; note(q); nextLabel();
    armedAt = performance.now() + 500; // a tap meant for the walk must not skip the note
  }
  function nextLabel() {
    const b = $("next");
    b.classList.toggle("main", run.there);
    b.textContent = !run.there ? "Saltar a caminhada" : run.i === N - 1 ? "Ver resultado" : "Continuar";
  }

  /* ---------- screens ---------- */
  function go(name, focus) {
    screen = name;
    for (const s of ["start", "play", "result"]) show($(s), s === name);
    show($("head"), name === "start"); show($("hud"), name !== "start"); show($("profile"), name !== "start");
    if (focus !== false) ({ start: $("title"), play: $("q"), result: $("rtitle") })[name].focus({ preventScroll: true });
  }
  function open(name) {
    if (screen === "play") return;
    opener = document.activeElement;
    overlay = name; $("app").inert = true; show($(name), true); $(name).scrollTop = 0;
    $(name + "h").focus({ preventScroll: true });
    if (name === "board") watchScores(); else $("sugdone").hidden = true;
  }
  function close() {
    if (!overlay) return;
    show($(overlay), false); overlay = null; $("app").inert = false;
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  }

  /* ---------- a run ---------- */
  const START_FAIL = {
    none: "O jogo ainda não está ligado às perguntas.", few: "Ainda não há perguntas suficientes para jogar.",
    network: "Não foi possível ir buscar as perguntas. Confirma a ligação à internet e tenta de novo."
  };
  // Names already used on this device belong to whoever plays here, so they are never questioned
  const mine = () => new Set([...box.get("names", []), ...box.get("results", []).map(e => U.nameKey(e && e.name))]);
  const known = name => mine().has(U.nameKey(name));
  function checkName() { // while the player is still on the start screen, so that starting stays quick
    const name = U.cleanName($("name").value);
    if (name && !known(name)) Store.nameTaken(name);
  }
  function askWho(name) {
    $("takenq").textContent = "Já há alguém na classificação com o nome «" + name + "». És tu?";
    show($("taken"), true); $("takenq").focus();
  }
  let starting = false;
  async function begin(sure) {
    if (starting) return;
    const name = U.cleanName($("name").value), err = $("nameerr");
    const fail = m => { err.textContent = m; show(err, true); $("name").focus(); };
    if (!name) return fail("Escreve o teu nome para começares.");
    show(err, false); show($("taken"), false);
    const b = $("startform").querySelector("button[type=submit]");
    starting = true; b.textContent = "A preparar a mochila…";
    const taken = !sure && !known(name) && await Store.nameTaken(name);
    const r = taken ? null : await Store.startGame(box.get("last", []));
    starting = false; b.textContent = "Começar";
    if (taken) return askWho(name);
    if (!r.ok) return fail(START_FAIL[r.reason] || START_FAIL.network);
    if (overlay) close();
    $("name").value = name; box.set("name", name);
    box.set("names", [...new Set([U.nameKey(name), ...box.get("names", [])])].slice(0, 30));
    run = { id: r.id, name, qs: r.questions, q: r.questions[0], asked: [], answers: [], correct: 0, streak: 0, i: 0, phase: "question", elapsed: 0, chosen: null, points: 0, reply: null };
    clearNote(); Scene.place(0); go("play"); question();
  }
  function question() {
    const q = run.q;
    clearNote();
    run.asked.push(q.q); box.set("last", run.asked); // the next game prefers other questions
    $("play").classList.remove("fb"); $("play").scrollTop = 0;
    for (const id of ["verdict", "info", "note", "next"]) show($(id), false);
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
    run.chosen = i; run.elapsed = Math.min(run.elapsed, LIMIT);
    check();
  }
  // Checked on the device, against the hash that came with the question
  async function check() {
    const mine = run, q = mine.q, a = mine.chosen === null ? null : q.options[mine.chosen];
    mine.phase = "checking";
    const c = await Store.check(q, a);
    if (run !== mine) return;
    const ms = Math.round(mine.elapsed), ok = c.correct && ms < LIMIT;
    // Same sum as in Codigo.gs, which works out the saved score from these answers
    mine.streak = ok ? mine.streak + 1 : 0;
    const gained = ok ? 100 + Math.round(50 * (1 - ms / LIMIT)) + 10 * (mine.streak - 1) : 0;
    mine.points += gained; mine.correct += ok ? 1 : 0; mine.answers.push({ q: q.q, a, ms });
    mine.reply = { correct: ok, gained, streak: mine.streak, info: ok ? c.info : "" };
    mine.phase = "feedback"; mine.there = false;
    mine.reply.note = ok ? joined(Scene.join(), mine.correct) : a === null ? "O tempo fugiu. À próxima é mais depressa." : ASK[mine.i % ASK.length];
    Scene.advance((mine.i + 1) / N, ok);
    if (mine.i === N - 1) finish();
    feedback();
  }
  const ASK = ["Esta é para perguntar aos mais velhos.", "Dá uma volta pela vila e pergunta.", "Alguém lá em casa há de saber.", "Boa pergunta para levar ao café."];
  const joined = (who, n) => !who ? "" : who + " junta-se à subida. " + (n === 1 ? "Já não vais só." : "Já são " + n + " contigo.");
  function feedback() {
    const q = run.q, r = run.reply, v = $("verdict");
    $("play").classList.add("fb"); $("play").scrollTop = 0; show($("clock"), false);
    v.textContent = r.correct ? "Certo! +" + r.gained + " pontos" : run.chosen === null ? "Acabou o tempo" : "Não é essa";
    if (r.correct && r.streak > 1) v.textContent += " (" + r.streak + " seguidas)";
    v.style.color = r.correct ? "var(--good)" : "var(--bad)"; show(v, true);
    $("q").classList.add("long");
    const list = [];
    if (run.chosen !== null) {
      const b = el("button", null, r.correct ? "right" : "wrong"); b.type = "button"; b.disabled = true;
      b.append(el("span", q.options[run.chosen]), el("small", r.correct ? "Resposta certa" : "A tua resposta")); list.push(b);
    }
    $("options").replaceChildren(...list);
    $("info").textContent = r.info || ""; show($("info"), !!r.info);
    $("note").textContent = r.note || ""; show($("note"), !!r.note);
    nextLabel(); show($("next"), true);
    $("count").textContent = (run.i + 1) + " de " + N; $("pts").textContent = fmt(run.points) + " pts";
    armedAt = performance.now() + 700;
    v.focus({ preventScroll: true });
  }
  function restart() { run = null; clearNote(); Scene.place(0); go("start"); }
  function next() {
    if (!run || performance.now() < armedAt) return;
    if (run.phase !== "feedback") return;
    if (!run.there) return Scene.hurry();
    if (run.i === N - 1) { run.phase = "done"; clearNote(); go("result"); return result(); }
    Object.assign(run, { q: run.qs[run.i + 1], i: run.i + 1, phase: "question", elapsed: 0, chosen: null, reply: null });
    question();
  }

  /* ---------- result: saved in the background as soon as the last answer is in ---------- */
  async function finish() {
    const mine = run, seconds = Math.round(mine.answers.reduce((t, a) => t + a.ms, 0) / 1000);
    mine.entry = { name: mine.name, points: mine.points, correct: mine.correct, total: N, seconds, playedAt: new Date().toISOString(), runId: mine.id };
    mine.saved = "A guardar a pontuação…"; keep(mine.entry);
    Store.prepare(); // questions for "Jogar outra vez"
    const r = await Store.saveScore({ id: mine.id, name: mine.name, answers: mine.answers });
    if (r.ok) {
      // The sheet has the last word: a question may have been corrected during the game
      Object.assign(mine.entry, { points: r.result.points, correct: r.result.correct }); keep(mine.entry);
      mine.saved = r.result.saved ? "Pontuação guardada na classificação." : "A classificação está cheia. A pontuação ficou só neste dispositivo.";
    } else mine.saved = r.reason === "network" ? "Sem ligação à classificação. A pontuação será enviada quando voltares a abrir o jogo." : "Não foi possível guardar a pontuação na classificação.";
    if (run === mine && mine.phase === "done") result();
  }
  const LEVELS = [
    [10, "De Unhais, de gema!", "Tudo certo. A vila inteira subiu contigo."],
    [8, "Gente da casa", "Conheces a vila como poucos."],
    [5, "Já és da terra", "Falta pouco para saberes as histórias todas."],
    [2, "Visita de domingo", "Já reconheces umas caras. Volta mais vezes."],
    [0, "De passagem", "Está na hora de vires conhecer Unhais."]
  ];
  const level = n => LEVELS.find(l => n >= l[0]);
  async function share(ev) { // from the result screen with the score, from the start screen as a plain invitation
    const e = screen === "result" && run && run.entry, b = ev.currentTarget.lastElementChild, url = location.origin + location.pathname;
    const text = !e ? "És mesmo de Unhais? Põe à prova o que sabes sobre a vila neste quiz." : "Acertei " + e.correct + " de " + e.total + " no quiz de Unhais da Serra: «" + level(e.correct)[1] + "». E tu, és mesmo de Unhais?";
    try {
      if (navigator.share) return await navigator.share({ title: TITLE, text, url });
      await navigator.clipboard.writeText(text + " " + url); b.textContent = "Convite copiado";
    } catch (err) {
      if (err && err.name === "AbortError") return; // closed the share sheet
      b.textContent = "Não foi possível partilhar";
    }
    setTimeout(() => { b.textContent = "Desafiar amigos"; }, 2500);
  }
  function keep(entry) { box.set("results", [entry, ...box.get("results", []).filter(x => x && x.runId !== entry.runId)].slice(0, 50)); }
  function result() {
    const e = run.entry;
    $("rtitle").textContent = "Chegaste à Torre, " + e.name + "!";
    const l = level(e.correct);
    $("rlevel").textContent = l[1]; $("rline").textContent = l[2];
    $("rpoints").textContent = fmt(e.points);
    $("rdetail").textContent = "pontos, " + e.correct + " de " + e.total + " certas em " + clockText(e.seconds);
    $("rsave").textContent = run.saved;
  }

  /* ---------- suggest a question: it goes to the sheet for review, never straight into the game ---------- */
  function buildSuggest() {
    $("sugopts").append(...[0, 1, 2, 3].map(i => {
      const row = el("div"), r = el("input"), t = el("input"), name = "Resposta " + (i + 1);
      Object.assign(r, { type: "radio", name: "right", value: i }); r.setAttribute("aria-label", name + " é a certa");
      Object.assign(t, { type: "text", maxLength: 80, placeholder: name, autocomplete: "off" }); t.setAttribute("aria-label", name);
      row.append(r, t); return row;
    }));
    $("sugform").onsubmit = ev => { ev.preventDefault(); sendSuggestion(); };
  }
  let sending = false;
  async function sendSuggestion() {
    if (sending) return;
    const tidy = v => v.replace(/\s+/g, " ").trim(), texts = [...$("sugopts").querySelectorAll("[type=text]")], radios = [...$("sugopts").querySelectorAll("[type=radio]")];
    const q = tidy($("sugq").value), options = texts.map(t => tidy(t.value)), right = radios.findIndex(r => r.checked), err = $("sugerr"), b = $("sugsend");
    const fail = (m, at) => { err.textContent = m; show(err, true); if (at) at.focus(); };
    show($("sugdone"), false);
    if (!q) return fail("Escreve a pergunta.", $("sugq"));
    const empty = options.findIndex(o => !o);
    if (empty >= 0) return fail("Escreve as quatro respostas.", texts[empty]);
    if (new Set(options.map(o => o.toLowerCase())).size < 4) return fail("As quatro respostas têm de ser diferentes.", texts[0]);
    if (right < 0) return fail("Marca a resposta certa no círculo ao lado.", radios[0]);
    show(err, false); sending = true; b.textContent = "A enviar…";
    const r = await Store.suggest({ name: screen === "result" ? run.name : U.cleanName($("name").value), q, options, right });
    sending = false; b.textContent = "Enviar sugestão";
    if (!r.ok) return fail(r.reason === "full" ? "Já há muitas sugestões à espera. Tenta daqui a uns dias." : r.reason === "invalid" ? "Não foi possível aceitar esta pergunta. Confirma os textos." : "Não foi possível enviar. O texto continua aqui: tenta de novo.");
    $("sugform").reset(); show($("sugdone"), true); $("sugdone").focus();
  }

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
  $("name").onchange = checkName;
  const count = n => { if (n >= N) $("bank").textContent = n; }; // the last known number shows until the sheet answers
  count(box.get("count", 0));
  Store.prepare().then(r => { if (r.ok && Number.isInteger(r.total)) { box.set("count", r.total); count(r.total); } });
  $("name").oninput = () => show($("taken"), false);
  $("itsme").onclick = () => begin(true);
  $("notme").onclick = () => { show($("taken"), false); $("name").focus(); $("name").select(); };
  $("next").onclick = next;
  $("again").onclick = restart; $("share").onclick = $("invite").onclick = share;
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
      if (screen !== "start") { hud(); }
    }
    requestAnimationFrame(frame);
  }

  applyStyle();
  Scene.init($("canvas"), art, window.ROUTE, arrived);
  buildProfile(); buildSuggest();
  $("name").value = box.get("name", "") || ""; checkName();
  requestAnimationFrame(frame);
  Store.prepare();
})();
