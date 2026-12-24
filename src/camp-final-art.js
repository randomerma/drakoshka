/* Временные рисунки финальной волны (docs/final-wave.md): бочка в объёме, Тёмный, корни, Росток, сгустки, меч, круг. Глобал: FinalArt.
 * Правил и событий здесь нет, их ведёт camp-final-view.js. Подключать после biome-art.js. Счёт движения — чистый, в Node: require('./camp-final-art.js').
 *
 * roll(n, t, soft)       качение на n клеток, t от 0 до 1: { s — пройдено клеток, spin — поворот, lie — насколько легла на бок, lift — подпрыгнула }; soft — остановится сама
 * shove(t), recoil(t)    куда подан толкающий: доля клетки к бочке; at 1 у shove — касание
 * axes(dir, lie)         оси бочки: { a — вдоль неё, u, v — поперёк }; лежащая катится по dir
 * edge(cells, open)      какие из закрытых клеток граничат со свободными
 * keg(canvas, how)       бочка 64x64: how = { dir, lie, spin, squash — сжата вдоль dir, rise — насколько вышла из земли, lean — [x, y] покачнулась }
 * twin(name, act)        рисунок Тёмного для облика героя (hero, hero_bow), act — '', 'attack', 'kneel'; файла ещё нет — null, тогда dark(img)
 * dark(img)              тёмная копия рисунка героя; get(name) — рисунок отсюда: root_1..3, creep_1..3, stain_1..3, grave_<стражник>
 * circle, sword, sprout, clot, eyes, rune   рисуют прямо на поле; Росток — из файлов first_sprout*, пока их нет — кодом */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(null);
  else root.FinalArt = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const smooth = (t) => t * t * (3 - 2 * t);

  // ---------- движение ----------

  const SPIN = 2.6;  // поворот на клетку: настоящий вдвое быстрее, но на телефоне он сливается
  function roll(n, t, soft = false) {
    const s = n * (soft ? 1 - (1 - t) ** 1.7 : t ** 1.35);
    const i = Math.min(n - 1, Math.floor(s));
    const f = s - i;
    const hop = i > 0 && i % 2 === 1 && !(soft && i >= n - 1) ? 0.16 * Math.sin(Math.PI * clamp(f)) : 0;
    const down = clamp(s / 0.45);
    return { s, spin: s * SPIN, lie: soft ? Math.min(down, clamp((1 - t) / 0.12)) : down, lift: hop };
  }
  function shove(t) {
    if (t < 0.5) return -0.17 * smooth(t / 0.5);       // замах: корпус назад
    if (t < 0.62) return -0.17;                        // упёрся
    const k = (t - 0.62) / 0.38;
    return -0.17 + 0.59 * k * k;                       // рывок
  }
  const recoil = (t) => 0.42 * (1 - t) ** 2 - 0.13 * Math.sin(Math.PI * t) * t;

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  /* x вправо, y к зрителю, z вверх. Встаёт и ложится поперёк dir, поэтому u всегда смотрит по ходу. */
  function axes(dir, lie) {
    const len = Math.hypot(dir.x, dir.y) || 1;
    const u = [dir.x / len, dir.y / len, 0];
    const side = [-u[1], u[0], 0];
    const q = lie * Math.PI / 2;
    const a = [side[0] * Math.sin(q), side[1] * Math.sin(q), Math.cos(q)];
    return { a, u, v: cross(a, u) };
  }
  function edge(cells, open) {
    const shut = new Set(cells.map((c) => c.x + ',' + c.y));
    const near = (c) => { for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if ((x || y) && !shut.has((c.x + x) + ',' + (c.y + y)) && open({ x: c.x + x, y: c.y + y })) return true; return false; };
    return new Set(cells.filter(near).map((c) => c.x + ',' + c.y));
  }
  const pure = { roll, shove, recoil, axes, edge, SPIN };
  if (!root) return pure;

  // ---------- бочка ----------

  const WOOD = ['#24150d', '#3c2517', '#583820', '#764c2c', '#9c6b3f']; // тона рисунка oil_barrel.png
  const IRON = ['#25242a', '#46454e', '#74737e', '#a9a8b4'];
  const [R, L] = [17.5, 19.5];   // размер того же рисунка: подмена незаметна
  const EYE = [0, 0.866, 0.5];     // откуда смотрим
  const SUN = [-0.45, 0.25, 0.86]; // откуда свет
  const TONES = [1, 0, 2, 0, 1, 0, 0, -1, 1, 0]; // клёпки разного тона: видно, как крутится
  const HOOPS = [[-0.96, -0.76], [-0.4, -0.24], [0.24, 0.4], [0.76, 0.96]];
  const bulge = (t) => R * (1 - 0.2 * t * t);
  function keg(canvas, { dir = { x: 1, y: 0 }, lie = 0, spin = 0, squash = 0, rise = 1, lean = null } = {}) {
    if (canvas.width !== 64) canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, 64, 64);
    let { a, u, v } = axes(dir, lie);
    if (lean) { // покачнулась стоя
      a = [lean[0], lean[1], 1];
      const n = Math.hypot(...a);
      a = a.map((k) => k / n);
      u = cross([0, 1, 0], a);
      v = cross(a, u);
    }
    const FLOOR = 58;
    const up = R * Math.sqrt(Math.max(0, 1 - a[2] * a[2])) + L * Math.abs(a[2]); // середина над землёй
    const cy = FLOOR - 7 * Math.abs(a[2]) - 3 - up * 0.866 + (1 - rise) * 54;
    const at = (p) => [32 + p[0], cy + p[1] * 0.5 - p[2] * 0.866];
    const on = (f, t, r) => { const [c, s] = [Math.cos(f) * r, Math.sin(f) * r]; return at([0, 1, 2].map((k) => a[k] * t * L + u[k] * c + v[k] * s)); };
    const face = (pts, color) => { g.fillStyle = color; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };
    g.save();
    if (rise < 1) { g.beginPath(); g.rect(0, 0, 64, FLOOR - 9); g.ellipse(32, FLOOR - 9, 23, 9, 0, 0, TAU); g.clip(); }
    if (squash) { // сжата вдоль хода, раздалась поперёк
      const w = Math.abs(dir.x) >= Math.abs(dir.y) ? 1 - squash : 1 + squash * 0.7;
      g.translate(32, FLOOR);
      g.scale(w, 2 - w);
      g.translate(-32, -FLOOR);
    }
    const TS = [-1, -0.5, 0, 0.5, 1];
    const step = TAU / TONES.length;
    const strip = (f0, f1, ts, grow, color) => face([...ts.map((t) => on(f0, t, bulge(t) + grow)), ...ts.slice().reverse().map((t) => on(f1, t, bulge(t) + grow))], color);
    const shown = [];
    TONES.forEach((tone, i) => {
      const f = spin + i * step;
      const mid = f + step / 2;
      const n = [0, 1, 2].map((k) => u[k] * Math.cos(mid) + v[k] * Math.sin(mid));
      if (dot(n, EYE) > -0.32) shown.push({ i, f, tone, light: dot(n, SUN) });
    });
    for (const q of shown) strip(q.f - 0.05, q.f + step + 0.05, TS, 1.6, '#120b08'); // контур
    for (const s of [-1, 1]) face(Array.from({ length: 18 }, (_, i) => on(i / 18 * TAU, s, bulge(1) + 1.4)), '#120b08');
    for (const q of shown) {
      strip(q.f, q.f + step, TS, 0, WOOD[clamp(Math.round(1.6 + q.light * 1.5 + q.tone * 0.8), 0, 4)]);
      strip(q.f, q.f + 0.09, TS, 0.1, WOOD[0]);
    }
    for (const q of shown) for (const h of HOOPS) {
      strip(q.f - 0.02, q.f + step + 0.02, h, 0.7, IRON[clamp(Math.round(1.1 + q.light * 1.5), 0, 3)]);
      if (q.i === 2 || q.i === 7) strip(q.f + 0.15, q.f + 0.38, h, 0.9, '#d8d2c0'); // заклёпка бежит вместе с обручем
    }
    const s = dot(a, EYE) >= 0 ? 1 : -1; // видимое дно
    if (Math.abs(dot(a, EYE)) > 0.06) {
      const disc = (r, color) => face(Array.from({ length: 20 }, (_, i) => on(i / 20 * TAU, s, r)), color);
      disc(bulge(1), WOOD[3]);
      disc(bulge(1) - 2, WOOD[lie > 0.2 ? 2 : 1]);
      g.lineWidth = 1.3;
      g.strokeStyle = WOOD[0];
      const r = bulge(1) - 2;
      for (const k of [-0.5, 0, 0.5]) { // доски дна
        const w = Math.sqrt(1 - k * k) * r;
        const f = (x, y) => on(Math.atan2(y, x) + spin, s, Math.hypot(x, y));
        g.beginPath();
        g.moveTo(...f(-w, k * r));
        g.lineTo(...f(w, k * r));
        g.stroke();
      }
      const [x, y] = on(spin + 0.9, s, r * 0.55);
      g.fillStyle = '#d9b070'; // затычка: по ней виден поворот
      g.fillRect(x - 1.7, y - 1.7, 3.4, 3.4);
    }
    g.restore();
    return canvas;
  }

  // ---------- Тёмный ----------

  const RIM = '#a3223f'; // багровый контур: на тёмном полу фигура не теряется
  const layer = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d')); return c; };
  function rimmed(img, body) {
    const [w, h] = [img.width, img.height];
    const flat = layer(w, h, (g) => { g.drawImage(img, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = RIM; g.fillRect(0, 0, w, h); });
    return layer(w, h, (g) => {
      const k = w / 64;
      for (const [x, y] of [[-k, 0], [k, 0], [0, -k], [0, k]]) g.drawImage(flat, x, y);
      g.drawImage(body, 0, 0);
    });
  }
  const FILES = { hero: 'dark_sword', hero_bow: 'dark_bow' };
  const twins = {};
  function twin(name, act = '') {
    const file = FILES[name] + (act && '_' + act);
    if (!twins[file]) { const img = image(file); if (img) twins[file] = rimmed(img, img); }
    return twins[file] || null;
  }
  const copies = new WeakMap();
  function dark(img) {
    if (!img || !(img.width > 0)) return img;
    if (copies.has(img)) return copies.get(img);
    const [w, h] = [img.width, img.height];
    const body = layer(w, h, (g) => {
      g.drawImage(img, 0, 0);
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = 'rgba(48,22,70,.36)';
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = '#9a7ab8';
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'destination-in'; // multiply закрасил и пустое место
      g.drawImage(img, 0, 0);
    });
    const out = rimmed(img, body);
    copies.set(img, out);
    return out;
  }
  /* Котелок над погасшим костром: низ рисунка в золе. */
  const colds = new WeakMap();
  function cold(img) {
    if (!img || !(img.width > 0)) return img;
    if (!colds.has(img)) {
      const c = document.createElement('canvas');
      [c.width, c.height] = [img.width, img.height];
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = 'rgba(30,27,34,.86)';
      g.fillRect(0, c.height * 0.74, c.width, c.height);
      colds.set(img, c);
    }
    return colds.get(img);
  }
  const images = {};
  /* Рисунок из файла, который поле само не загружает: герой на колене, Тёмный, Росток. */
  function image(name) {
    if (!images[name]) { images[name] = new Image(); images[name].src = 'assets/textures/' + name + '.png'; }
    return images[name].complete && images[name].naturalWidth ? images[name] : null;
  }

  // ---------- готовые рисунки ----------

  const own = {};
  const made = {};
  const item = (name, draw) => { const { pen } = root.CampArt; pen.item(name, draw); own[name] = pen.art[name]; delete pen.art[name]; };
  const get = (name) => made[name] || (made[name] = own[name]());
  const SHEETS = [...['dark_sword', 'dark_bow'].flatMap((name) => [name, name + '_attack', name + '_kneel']), 'first_sprout', 'first_sprout_awake'];
  /* Впрок, по одному: рисунок на телефоне стоит несколько миллисекунд. */
  function warm() {
    for (const name of SHEETS) image(name);
    const name = Object.keys(own).find((q) => !made[q]);
    if (name) { get(name); setTimeout(warm, 40); }
  }
  const BARK = ['#170e16', '#2f1d2a', '#4c3140', '#74505a'];
  const thorn = (p, x, y, dx, dy) => p.poly([[x - 2, y], [x + 2, y + 1], [x + dx, y + dy]], '#a88478');
  const WALLS = [
    [[[8, 62], [12, 44], [5, 28], [14, 8]], [[30, 63], [22, 46], [31, 26], [24, 3]], [[44, 63], [52, 42], [41, 24], [49, 6]], [[58, 62], [55, 46], [62, 30], [55, 14]]],
    [[[4, 62], [13, 48], [10, 26], [2, 10]], [[22, 63], [32, 44], [21, 28], [31, 6]], [[42, 63], [36, 46], [48, 28], [40, 2]], [[60, 62], [52, 44], [58, 26], [51, 9]]],
    [[[10, 63], [4, 42], [15, 24], [8, 5]], [[27, 62], [34, 46], [25, 22], [34, 9]], [[47, 63], [41, 44], [52, 30], [45, 4]], [[61, 62], [57, 40], [63, 22], [58, 8]]],
  ];
  WALLS.forEach((stems, i) => item('root_' + (i + 1), (p) => {
    p.shade(32, 58, 31, 6);
    stems.forEach((s, k) => p.vein(s, 13 - (k % 2) * 3, 4, BARK));
    p.vein([[1, 44 - i * 4], [20, 36], [40, 42], [63, 34 + i * 4]], 7, 6, BARK);
    p.vein([[1, 24 + i * 3], [24, 18], [44, 26], [63, 17]], 5, 4, BARK);
    for (const [x, y, dx, dy] of [[12, 40, -7, -5], [28, 22, 7, -6], [48, 34, 8, -4], [40, 14, -6, -6], [18, 52, 7, -6], [54, 50, -6, -6]]) thorn(p, x, y, dx, dy);
    for (const [x, y] of [[20, 30], [46, 46], [34, 52]]) p.ell(x, y, 2, 2, '#9f5cd0');
  }));
  const RUNS = [[[2, 40], [16, 34], [28, 42]], [[62, 22], [48, 28], [38, 20]], [[30, 62], [34, 50], [26, 44]]];
  for (const n of [1, 2, 3]) item('creep_' + n, (p) => {
    RUNS.slice(0, n).forEach((r) => p.vein(r, 3 + n * 1.3, 2, BARK));
    if (n > 1) { p.vein([[28, 42], [40, 36], [52, 46]], 4 + n, 2, BARK); thorn(p, 40, 36, 5, -7); thorn(p, 16, 34, -4, -7); }
    if (n > 2) { p.vein([[8, 60], [12, 46], [22, 38], [20, 24]], 8, 3, BARK); p.vein([[60, 56], [50, 44], [38, 40], [42, 14]], 8, 3, BARK); thorn(p, 20, 26, -8, -5); thorn(p, 41, 18, 7, -6); }
  });
  /* Пятно: не алое и без капель на фигурах, скорее пролитая ночь. */
  const BLOTS = [[[30, 34, 15, 9], [45, 26, 6, 4], [14, 44, 5, 3], [40, 47, 5, 3]], [[36, 30, 13, 10], [18, 26, 6, 4], [24, 46, 7, 4], [52, 44, 4, 3]], [[28, 40, 14, 8], [44, 34, 8, 6], [20, 22, 5, 3], [50, 18, 3, 2]]];
  BLOTS.forEach((blots, i) => item('stain_' + (i + 1), (p) => {
    for (const [x, y, rx, ry] of blots) { p.ell(x, y, rx, ry, '#4a0a1c', 0.5); p.ell(x - rx * 0.2, y - ry * 0.25, rx * 0.55, ry * 0.45, '#7c1a30', 0.28); }
  }));
  const CLOAKS = { tikhon: ['#1c2e54', '#2f4c86', '#4c72b8'], marta: ['#123a30', '#1f6450', '#33917a'], osip: ['#2c2748', '#463e74', '#665ba4'] };
  for (const [id, cloak] of Object.entries(CLOAKS)) item('grave_' + id, (p) => { // остались плащ и меч
    p.ell(32, 54, 25, 8, '#3a0716', 0.6);
    p.ball(32, 52, 21, 7, cloak, 0.2);
    p.limb(14, 53, 28, 49, 7, 5, cloak);
    p.limb(36, 49, 52, 55, 6, 6, cloak);
    p.poly([[28, 18], [36, 18], [35, 50], [32, 54], [29, 50]], '#5e1226');
    p.poly([[32, 18], [36, 18], [35, 50], [32, 54]], '#a22c42');
    p.rect(30, 20, 1, 28, '#e06a78');
    p.rect(21, 14, 22, 5, '#2b2430');
    p.rect(21, 14, 22, 1, '#7d6d86');
    p.rect(30, 3, 4, 11, '#4a2c28');
    p.ball(32, 3, 3.5, 3, ['#3a0a18', '#8a1a30', '#d84a60'], 0);
  });

  // ---------- рисуют на поле ----------

  /* Круг на земле. k — насколько проступил, rgb — цвет, points — лучей в звезде. */
  function circle(g, x, y, r, time, k, { rgb = '196,28,58', points = 8, hop = 3, hot = 0 } = {}) {
    if (k <= 0) return;
    const turn = time / 1900;
    g.save();
    g.translate(x, y);
    g.scale(1, 0.62);
    g.fillStyle = 'rgba(14,3,14,' + 0.62 * k + ')';
    g.beginPath();
    g.arc(0, 0, r * k, 0, TAU);
    g.fill();
    g.lineCap = 'round';
    for (const [w, a] of [[r * 0.13, 0.3 + hot * 0.25], [r * 0.045, 1]]) {
      g.strokeStyle = 'rgba(' + rgb + ',' + a * k + ')';
      g.lineWidth = w;
      g.beginPath();
      g.arc(0, 0, r * 0.95 * k, 0, TAU);
      g.stroke();
      g.beginPath();
      for (let i = 0; i <= points; i++) { const f = turn + i * hop / points * TAU; g[i ? 'lineTo' : 'moveTo'](Math.cos(f) * r * 0.72 * k, Math.sin(f) * r * 0.72 * k); }
      g.stroke();
    }
    g.fillStyle = 'rgba(255,150,150,' + (0.55 + hot * 0.4) * k + ')';
    for (let i = 0; i < 10; i++) { const f = -turn * 1.4 + i / 10 * TAU; g.save(); g.rotate(f); g.fillRect(r * 0.8 * k, -r * 0.03, r * 0.09, r * (i % 3 ? 0.06 : 0.14)); g.restore(); }
    g.restore();
  }
  /* Меч: (x, y) — остриё, angle — куда смотрит остриё, len — длина. */
  function sword(g, x, y, len, angle, glow = 0) {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    const w = len * 0.075;
    const blade = (e) => { g.beginPath(); g.moveTo(e, 0); g.lineTo(-len * 0.12, -w - e); g.lineTo(-len * 0.7, -w - e); g.lineTo(-len * 0.7, w + e); g.lineTo(-len * 0.12, w + e); g.closePath(); g.fill(); };
    if (glow > 0) { g.fillStyle = 'rgba(255,50,80,' + glow * 0.3 + ')'; blade(len * 0.07); }
    g.fillStyle = '#120509';
    blade(len * 0.025);
    g.fillRect(-len * 0.77, -len * 0.21, len * 0.1, len * 0.42);
    g.fillRect(-len * 1.02, -len * 0.05, len * 0.3, len * 0.1);
    g.fillStyle = '#6a1428';
    blade(0);
    g.fillStyle = '#c23a50';
    g.beginPath(); g.moveTo(0, 0); g.lineTo(-len * 0.12, -w); g.lineTo(-len * 0.7, -w); g.lineTo(-len * 0.7, 0); g.fill();
    g.fillStyle = '#ff9aa4';
    g.fillRect(-len * 0.66, -w * 0.7, len * 0.5, w * 0.28);
    g.fillStyle = '#5d5168';
    g.fillRect(-len * 0.75, -len * 0.185, len * 0.055, len * 0.37);
    g.fillStyle = '#4a2c28';
    g.fillRect(-len * 0.96, -len * 0.028, len * 0.21, len * 0.056);
    g.fillStyle = '#c23a50';
    g.fillRect(-len * 1.01, -len * 0.045, len * 0.07, len * 0.09);
    g.restore();
  }
  /* Росток: силуэт за опушкой, (x, y) — откуда растёт. life — 0 дремлет, 1 тянется на арену. */
  const BUD = { size: 2.8, foot: 0.96, ground: 0.53 }; // сторона рисунка в r; где на нём земля; насколько она ниже y
  function sprout(g, x, y, r, time, life, look = 0) {
    const img = image(life > 0.4 ? 'first_sprout_awake' : 'first_sprout');
    if (img) {
      const size = r * BUD.size * (1 + life * 0.05);
      g.save();
      g.imageSmoothingEnabled = false;
      g.translate(x, y + r * BUD.ground);
      g.transform(1, 0, Math.sin(time / (900 - life * 560)) * (0.02 + life * 0.03), 1, 0, 0); // корни на месте, качается верх
      g.drawImage(img, -size / 2, -size * BUD.foot, size, size);
      g.restore();
      return;
    }
    const wave = (k) => Math.sin(time / (900 - life * 560) + k);
    const [hx, hy] = [wave(0) * r * (0.06 + life * 0.1), -r * (1.05 + life * 0.2)]; // бутон
    const leaf = (side, y0, long, k) => {
      const [tx, ty] = [side * r * long, y0 - r * (0.42 + life * 0.25) + wave(k) * r * 0.1];
      g.beginPath();
      g.moveTo(0, y0);
      g.quadraticCurveTo(side * r * long * 0.35, y0 - r * 0.75, tx, ty);
      g.quadraticCurveTo(side * r * long * 0.6, y0 + r * 0.12, 0, y0);
    };
    const stem = () => { g.beginPath(); g.moveTo(0, r * 0.35); g.bezierCurveTo(-r * 0.22, -r * 0.2, r * 0.2, -r * 0.5, hx, hy); };
    const bud = () => { g.beginPath(); g.moveTo(hx, hy - r * 0.85); g.bezierCurveTo(hx + r * 0.2, hy - r * 0.5, hx + r * 0.62, hy - r * 0.25, hx, hy + r * 0.3); g.bezierCurveTo(hx - r * 0.62, hy - r * 0.25, hx - r * 0.2, hy - r * 0.5, hx, hy - r * 0.85); };
    g.save();
    g.translate(x, y);
    g.lineCap = g.lineJoin = 'round';
    for (const [color, grow] of [['rgba(134,200,96,' + (0.35 + life * 0.5) + ')', r * 0.045], ['#101a12', 0]]) { // зеленоватая кромка, внутри темно
      g.strokeStyle = g.fillStyle = color;
      g.beginPath(); // бугор земли, из которого он лезет
      g.ellipse(0, r * 0.4, r * 0.42 + grow, r * 0.13 + grow, 0, 0, TAU);
      g.fill();
      g.lineWidth = r * 0.2 + grow * 2;
      stem();
      g.stroke();
      g.lineWidth = grow * 2 || 1;
      for (const [side, y0, long, k] of [[-1, r * 0.02, 1.15, 1], [1, -r * 0.18, 1.05, 2.4], [-1, -r * 0.5, 0.6, 3.5]]) { leaf(side, y0, long * (0.9 + life * 0.25), k); g.fill(); g.stroke(); }
      bud();
      g.fill();
      g.stroke();
    }
    g.strokeStyle = 'rgba(134,200,96,.4)'; // складки лепестков
    g.lineWidth = r * 0.03;
    for (const k of [-1, 1]) { g.beginPath(); g.moveTo(hx, hy - r * 0.8); g.quadraticCurveTo(hx + k * r * 0.24, hy - r * 0.35, hx + k * r * 0.1, hy + r * 0.2); g.stroke(); }
    for (const side of [-1, 1]) { // сонный или злой взгляд
      g.save();
      g.translate(hx + side * r * 0.17 + look * r * 0.03, hy - r * 0.12);
      g.rotate(side * 0.45);
      g.fillStyle = life > 0.4 ? '#e2ff7a' : '#8fb060';
      g.fillRect(-r * 0.09, -r * 0.05 * (0.4 + life), r * 0.18, r * 0.1 * (0.4 + life));
      g.restore();
    }
    g.restore();
  }
  /* Сгусток: зелёный — круглая почка с листком, лиловый — колючая звезда. */
  function clot(g, x, y, r, color, time) {
    const k = 1 + 0.07 * Math.sin(time / 170 + x);
    g.save();
    g.translate(x, y);
    g.scale(k, 2 - k);
    if (color === 'green') {
      for (const [e, c] of [[r * 0.16, '#0c1f0e'], [0, '#3fa04a']]) { g.fillStyle = c; g.beginPath(); g.arc(0, 0, r * 0.62 + e, 0, TAU); g.fill(); }
      for (const [e, c] of [[r * 0.12, '#0c1f0e'], [0, '#a8f07a']]) { g.fillStyle = c; g.beginPath(); g.ellipse(r * 0.26, -r * 0.82, r * 0.42 + e, r * 0.2 + e, -0.6, 0, TAU); g.fill(); }
      g.fillStyle = '#eaffd0';
      g.fillRect(-r * 0.1, -r * 0.36, r * 0.2, r * 0.72);
      g.fillRect(-r * 0.36, -r * 0.1, r * 0.72, r * 0.2);
    } else {
      for (const [e, c] of [[r * 0.17, '#170820'], [0, '#8a3fc0']]) {
        g.fillStyle = c;
        g.beginPath();
        for (let i = 0; i < 16; i++) { const q = (i % 2 ? r * 0.5 : r) + e; g[i ? 'lineTo' : 'moveTo'](Math.cos(i / 16 * TAU + 0.2) * q, Math.sin(i / 16 * TAU + 0.2) * q); }
        g.closePath();
        g.fill();
      }
      g.fillStyle = '#f3d0ff';
      g.fillRect(-r * 0.32, -r * 0.1, r * 0.64, r * 0.2);
    }
    g.restore();
  }
  function eyes(g, x, y, s, alpha) {
    g.save();
    g.globalAlpha = alpha;
    for (const k of [-1, 1]) for (const [w, h, c] of [[0.17, 0.12, 'rgba(255,30,50,.4)'], [0.11, 0.07, '#ff3a48'], [0.05, 0.035, '#ffe0d0']]) {
      g.fillStyle = c;
      g.beginPath();
      g.ellipse(x + k * s * 0.15, y, s * w, s * h, k * 0.4, 0, TAU);
      g.fill();
    }
    g.restore();
  }
  /* Счёт ходов ритуала: большой знак над лежащим. */
  function count(g, x, y, r, n, time) {
    const k = 1 + 0.08 * Math.sin(time / 130);
    g.save();
    g.translate(x, y);
    g.scale(k, k);
    for (const [q, c] of [[r * 1.18, '#0d0306'], [r * 1.04, '#ff5a66'], [r * 0.86, '#5c0c1c']]) { g.fillStyle = c; g.beginPath(); g.moveTo(0, -q); g.lineTo(q, 0); g.lineTo(0, q); g.lineTo(-q, 0); g.fill(); }
    root.CampArt.title(g, String(n), 0, r * 0.03, r * 1.15, '#ffffff');
    g.restore();
  }

  return { ...pure, SHEETS, keg, dark, twin, cold, image, get, warm, circle, sword, sprout, clot, eyes, count };
});
