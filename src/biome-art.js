/* Временные рисунки биомов (docs/biomes.md, «Рисунки»): 64x64, как настоящие в assets/textures. Имена перечислены в CampArt.NAMES,
 * здесь только кисти. Свет сверху слева, тёмный контур у предметов, полы и вода бесшовные. Случайность — от постоянного зерна. */
(function (root) {
  'use strict';

  const N = 64;
  const INK = '#120d0e';
  const rgbs = new Map();
  const rgb = (hex) => {
    if (!rgbs.has(hex)) rgbs.set(hex, [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
    return rgbs.get(hex);
  };
  const hash = (x, y, s) => {
    let n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  /* Мягкие пятна: решётка с шагом cell, замкнутая по краям клетки. */
  const soft = (x, y, cell, s) => {
    const m = N / cell;
    const [u, v] = [x / cell, y / cell];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [a, b] = [u - i, v - j];
    const at = (p, q) => hash(((p % m) + m) % m, ((q % m) + m) % m, s);
    const k = a * a * (3 - 2 * a);
    const l = b * b * (3 - 2 * b);
    return (at(i, j) * (1 - k) + at(i + 1, j) * k) * (1 - l) + (at(i, j + 1) * (1 - k) + at(i + 1, j + 1) * k) * l;
  };

  /* Кисть. wrap — рисунок продолжается за край клетки. */
  function brush(wrap) {
    const d = new Uint8ClampedArray(N * N * 4);
    function px(x, y, color, a = 1) {
      x = Math.floor(x);
      y = Math.floor(y);
      if (wrap) { x &= N - 1; y &= N - 1; } else if (x < 0 || y < 0 || x >= N || y >= N) return;
      const i = (y * N + x) * 4;
      const c = typeof color === 'string' ? rgb(color) : color;
      if (a === 1) { d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; return; } // сплошной цвет без смешивания — самый частый случай
      const under = d[i + 3] / 255;
      const out = a + under * (1 - a);
      if (!out) return;
      for (let k = 0; k < 3; k++) d[i + k] = (c[k] * a + d[i + k] * under * (1 - a)) / out;
      d[i + 3] = out * 255;
    }
    /* Все точки прямоугольника, где test вернул цвет. Центр точки — (x + .5, y + .5). */
    function area(x0, y0, x1, y1, test, a) {
      for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
        for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
          const c = test(x + 0.5, y + 0.5, x, y);
          if (c) px(x, y, c, a);
        }
      }
    }
    /* Цвет из лесенки [тень … блик] по освещённости -1…1, с лёгкой рябью на переходах. */
    const tone = (ramp, light, x, y) => {
      const k = (light + 1) / 2 * ramp.length + (hash(x, y, 7) - 0.5) * 0.7;
      return ramp[Math.max(0, Math.min(ramp.length - 1, Math.floor(k)))];
    };
    const p = {
      d, px, tone,
      fill(color, a) { area(0, 0, N, N, () => color, a); },
      rect(x, y, w, h, color, a) { area(x, y, x + w, y + h, () => color, a); },
      /* Брусок: светлый верх и левый край, тёмный низ и правый. */
      block(x, y, w, h, [dark, base, light], a) {
        area(x, y, x + w, y + h, (i, j) => (j < y + 2 || i < x + 1 ? light : j > y + h - 2 || i > x + w - 1 ? dark : base), a);
      },
      ell(cx, cy, rx, ry, color, a) { area(cx - rx, cy - ry, cx + rx, cy + ry, (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1 && color, a); },
      /* Ком: объём и неровный край. */
      ball(cx, cy, rx, ry, ramp, rough = 0.18, a) {
        area(cx - rx * 1.2, cy - ry * 1.2, cx + rx * 1.2, cy + ry * 1.2, (x, y, i, j) => {
          const [u, v] = [(x - cx) / rx, (y - cy) / ry];
          const jag = (hash(i >> 1, j >> 1, Math.round(cx * 7 + cy)) - 0.5) * rough * 2;
          return u * u + v * v <= 1 + jag && tone(ramp, -(u * 0.55 + v * 0.8) + jag * 0.8, i, j);
        }, a);
      },
      /* Сужающийся отрезок круглого сечения: ствол, лапа, корень, лоза. */
      limb(x0, y0, x1, y1, w0, w1, ramp, a) {
        const [vx, vy] = [x1 - x0, y1 - y0];
        const len = vx * vx + vy * vy || 1;
        const norm = Math.hypot(vx, vy) || 1;
        let [nx, ny] = [-vy / norm, vx / norm];
        if (nx + ny > 0) { nx = -nx; ny = -ny; } // нормаль смотрит на свет
        const wide = Math.max(w0, w1) / 2 + 1;
        area(Math.min(x0, x1) - wide, Math.min(y0, y1) - wide, Math.max(x0, x1) + wide, Math.max(y0, y1) + wide, (x, y, i, j) => {
          const t = Math.max(0, Math.min(1, ((x - x0) * vx + (y - y0) * vy) / len));
          const [ex, ey] = [x - x0 - vx * t, y - y0 - vy * t];
          const r = (w0 + (w1 - w0) * t) / 2;
          return ex * ex + ey * ey <= r * r && tone(ramp, (ex * nx + ey * ny) / r * 0.95, i, j);
        }, a);
      },
      /* Ломаная из отрезков: точки [x, y], толщина от w0 к w1. */
      vein(pts, w0, w1, ramp, a) {
        const n = pts.length - 1;
        for (let k = 0; k < n; k++) p.limb(...pts[k], ...pts[k + 1], w0 + (w1 - w0) * k / n, w0 + (w1 - w0) * (k + 1) / n, ramp, a);
      },
      line(x0, y0, x1, y1, color, w = 1, a) { p.limb(x0, y0, x1, y1, w, w, [color], a); },
      /* Заливка по строкам: пересечения сторон считаются раз на строку. */
      poly(pts, color, a) {
        const ys = pts.map((q) => q[1]);
        for (let y = Math.floor(Math.min(...ys)); y < Math.ceil(Math.max(...ys)); y++) {
          const cross = [];
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [ax, ay] = pts[i];
            const [bx, by] = pts[j];
            if ((ay > y + 0.5) !== (by > y + 0.5)) cross.push((bx - ax) * (y + 0.5 - ay) / (by - ay) + ax);
          }
          cross.sort((u, v) => u - v);
          for (let k = 0; k + 1 < cross.length; k += 2) for (let x = Math.ceil(cross[k] - 0.5); x + 0.5 < cross[k + 1]; x++) px(x, y, color, a);
        }
      },
      /* Рябь и пятна по уже нарисованному полу: светлее и темнее основы. */
      mottle(seed, dark, light, strength = 1) {
        area(0, 0, N, N, (x, y, i, j) => {
          const n = soft(i, j, 16, seed) * 0.65 + soft(i, j, 8, seed + 1) * 0.35 + (hash(i, j, seed + 2) - 0.5) * 0.35;
          if (n > 0.62) px(i, j, light, Math.min(1, (n - 0.62) * 2.2) * strength);
          else if (n < 0.4) px(i, j, dark, Math.min(1, (0.4 - n) * 2.2) * strength);
          return null;
        });
      },
      speck(seed, density, color, a) { area(0, 0, N, N, (x, y, i, j) => hash(i, j, seed) < density && color, a); },
      /* Свечение: гаснет к краю, контура не получает. */
      glow(cx, cy, r, color, a) {
        area(cx - r, cy - r, cx + r, cy + r, (x, y, i, j) => {
          const k = 1 - Math.hypot(x - cx, y - cy) / r;
          if (k > 0) px(i, j, color, a * k);
          return null;
        });
      },
      /* Тень предмета на полу. */
      shade(cx, cy, rx, ry) { p.ell(cx, cy, rx, ry, '#000000', 0.3); },
      /* Контур по силуэту: тень под предметом (полупрозрачная) его не получает. */
      ink(color = INK) {
        const solid = new Uint8Array(N * N);
        for (let i = 0; i < N * N; i++) solid[i] = d[i * 4 + 3] > 170 ? 1 : 0;
        for (let y = 0; y < N; y++) {
          for (let x = 0; x < N; x++) {
            const i = y * N + x;
            if (!solid[i] && ((x && solid[i - 1]) || (x < N - 1 && solid[i + 1]) || (y && solid[i - N]) || (y < N - 1 && solid[i + N]))) px(x, y, color, 0.95);
          }
        }
      },
    };
    return p;
  }

  /* kind: 'item' — предмет с контуром, 'tile' — бесшовная плитка, 'flat' — без контура. */
  const make = (draw, kind = 'item') => () => {
    const p = brush(kind === 'tile');
    draw(p);
    if (kind === 'item') p.ink();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = N;
    const g = canvas.getContext('2d');
    const image = g.createImageData(N, N);
    image.data.set(p.d);
    g.putImageData(image, 0, 0);
    return canvas;
  };
  const art = {};
  const item = (name, draw) => { art[name] = make(draw); };
  const tile = (name, draw) => { art[name] = make(draw, 'tile'); };
  const flat = (name, draw) => { art[name] = make(draw, 'flat'); };

  /* ---------- лесенки цветов: тень, основа, свет, блик ---------- */
  const BARK = ['#2a1a12', '#46301f', '#664830', '#86643f'];
  const WOOD = ['#4a2e18', '#73491f', '#9c6a30', '#c49250'];
  const PALEWOOD = ['#8a6030', '#c29455', '#e6c286', '#f7deac'];
  const PINE = ['#163425', '#2a5638', '#41784a', '#72a862'];
  const LEAF = ['#163a20', '#2b5e2e', '#47863c', '#77b155'];
  const STONE = ['#37383e', '#5a5c62', '#818389', '#aaaaac'];
  const PALE = ['#5f584c', '#8d8472', '#b8ad96', '#ddd2b8'];
  const IRON = ['#1b1d22', '#353a43', '#5a626f', '#8d97a6'];
  const BRASS = ['#6a430f', '#a8711c', '#dda534', '#ffdd7a'];
  const RUST = ['#4a1f14', '#7a3520', '#a85430', '#cf7d48'];
  const CLOTH = ['#4a1016', '#8a1f24', '#bd3730', '#e2644a'];

  /* ---------- полы ---------- */
  const needles = (p, seed, n, color, len = 5) => {
    for (let i = 0; i < n; i++) {
      const [x, y, a] = [hash(i, 0, seed) * N, hash(i, 1, seed) * N, hash(i, 2, seed) * Math.PI];
      for (let k = 0; k < len; k++) p.px(x + Math.cos(a) * k, y + Math.sin(a) * k, color, 0.8);
    }
  };
  const pebbles = (p, seed, n, ramp, r0 = 1.5, r1 = 3) => {
    for (let i = 0; i < n; i++) {
      const [x, y, r] = [hash(i, 0, seed) * N, hash(i, 1, seed) * N, r0 + hash(i, 2, seed) * (r1 - r0)];
      p.ell(x + 0.7, y + 1, r, r * 0.75, '#000000', 0.28);
      p.ball(x, y, r, r * 0.75, ramp, 0.25);
    }
  };
  const root_ = (p, pts, w) => {
    const ramp = ['#171009', '#2a1e14', '#3b2b1c'];
    p.vein(pts.map(([x, y]) => [x + 1, y + 2]), w, 1, ['#000000'], 0.25);
    p.vein(pts, w, 1, ramp);
    for (let k = 1; k < pts.length - 1; k++) {
      const [x, y] = pts[k];
      const [dx, dy] = [pts[k + 1][0] - x, pts[k + 1][1] - y];
      const s = k % 2 ? 1 : -1;
      p.vein([[x, y], [x + dx * 0.3 - dy * 0.5 * s, y + dy * 0.3 + dx * 0.5 * s], [x + dx * 0.8 - dy * 0.7 * s, y + dy * 0.8 + dx * 0.7 * s]], w * 0.45, 1, ramp);
    }
  };
  for (let v = 0; v < 3; v++) {
    tile('forest_floor_' + (v + 1), (p) => {
      p.fill('#212a1e');
      p.mottle(11, '#161d16', '#32392a');
      needles(p, 20 + v, 90, '#3b4630');
      needles(p, 30 + v, 50, '#4b3a24');
      needles(p, 40 + v, 30, '#111810');
      if (v === 1) root_(p, [[6, 46], [18, 38], [30, 41], [42, 31], [56, 28]], 4.5);
      if (v === 2) {
        root_(p, [[40, 8], [36, 18], [42, 28], [38, 38]], 4);
        for (const [x, y] of [[16, 46], [23, 51]]) { p.ball(x, y, 3, 4, BARK); for (let k = -2; k <= 2; k += 2) p.rect(x - 2, y + k, 4, 1, '#1f140e', 0.6); }
      }
    });
    /* Плитка теплицы: по четыре на клетку, мох в швах. */
    tile('glass_floor_' + (v + 1), (p) => {
      p.fill('#2a3431');
      for (let j = 0; j < 2; j++) {
        for (let i = 0; i < 2; i++) {
          const base = (i + j) % 2 ? '#52655f' : '#5d6f66';
          p.block(i * 32 + 1, j * 32 + 1, 30, 30, ['#3d4d48', base, '#728579']);
        }
      }
      p.mottle(51 + v, '#34423e', '#718478', 0.55);
      for (let k = 0; k < 14 + v * 12; k++) {
        const along = hash(k, 0, 60 + v) * N;
        const seam = hash(k, 1, 60 + v) < 0.5 ? 0 : 32;
        const off = (hash(k, 2, 60 + v) - 0.5) * 4;
        const [x, y] = k % 2 ? [along, seam + off] : [seam + off, along];
        p.ball(x, y, 1.5 + hash(k, 3, 60) * 2, 1.5 + hash(k, 4, 60), ['#263f22', '#3a5a2c', '#527536'], 0.5);
      }
      if (v === 1) for (const [a, b] of [[[40, 6], [46, 14]], [[46, 14], [44, 22]], [[46, 14], [56, 18]]]) p.line(...a, ...b, '#34423e', 1.2, 0.8);
      if (v === 2) { p.ball(17, 46, 7, 5, ['#2c4a26', '#42652f', '#5d853d'], 0.6, 0.9); for (const [x, y] of [[13, 44], [20, 48], [23, 42]]) p.ell(x, y, 2.5, 1.5, '#6f9a48'); }
    });
    /* Мокрые плиты часовни: крупные, с лужами и бликами. */
    tile('chapel_floor_' + (v + 1), (p) => {
      p.fill('#1e232e');
      for (const [x, y, w, h, c] of [[1, 1, 62, 30, '#48515f'], [33, 33, 62, 30, '#404958']]) p.block(x, y, w, h, ['#2e3542', c, '#66727f']);
      p.mottle(71 + v, '#2a313e', '#626e80', 0.7);
      const [x, y] = [[18, 45], [46, 14], [30, 18]][v];
      p.ell(x, y, 15, 8, '#233a52', 0.6);
      p.ell(x + 5, y + 4, 8, 4, '#233a52', 0.5);
      p.line(x - 8, y - 3, x + 2, y - 4, '#a8c8dc', 1.4, 0.65);
      p.line(x + 5, y + 2, x + 9, y + 2, '#a8c8dc', 1.2, 0.5);
      for (let k = 0; k < 7; k++) p.rect(hash(k, 0, 75 + v) * N, hash(k, 1, 75 + v) * N, 2, 1, '#8fa8bc', 0.55);
      if (v === 2) p.vein([[44, 38], [48, 46], [45, 52], [52, 60]], 1.5, 1, ['#232936']);
    });
    /* Светлый щебень. */
    tile('quarry_floor_' + (v + 1), (p) => {
      p.fill('#8d826c');
      p.mottle(81, '#6f6655', '#a69b84', 0.8);
      p.speck(83 + v, 0.09, '#736a58');
      p.speck(86 + v, 0.07, '#aba08a');
      pebbles(p, 90 + v, 22, ['#6b6252', '#908670', '#ada28b', '#c2b8a1'], 1, 2.6);
      if (v === 1) pebbles(p, 95, 3, ['#655d4f', '#857c69', '#a89e88', '#c7bea8'], 3.5, 5);
      if (v === 2) p.vein([[10, 14], [22, 20], [28, 32], [40, 36]], 1.5, 1, ['#645b4b']);
    });
    /* Утоптанная земля, на третьей плитке — настил из досок. */
    tile('outpost_floor_' + (v + 1), (p) => {
      p.fill('#66503a');
      p.mottle(101, '#4f3d2c', '#7b634a', 0.8);
      p.speck(103 + v, 0.05, '#4d3b2a');
      p.speck(106 + v, 0.03, '#8a7358');
      pebbles(p, 110 + v, 6, ['#4a3b2c', '#6e5c47', '#8c7a60', '#a08f72'], 1, 2);
      if (v === 1) for (const [x, y] of [[18, 20], [28, 38], [42, 44]]) { p.ell(x, y, 3.5, 5, '#46362a', 0.55); p.ell(x, y + 7, 2.5, 2, '#46362a', 0.55); } // следы сапог
      if (v === 2) {
        for (let k = 0; k < 4; k++) {
          const y = k * 16;
          p.block(0, y, N, 15, ['#453222', k % 2 ? '#644a31' : '#6b5036', '#7c6043']);
          p.rect(0, y + 15, N, 1, '#2e2117');
          const cut = 12 + Math.floor(hash(k, 0, 119) * 40);
          p.rect(cut, y, 1, 15, '#2e2117');
          for (let i = 0; i < 4; i++) p.rect(hash(i, k, 120) * 54, y + 4 + hash(i, k, 121) * 8, 4 + hash(i, k, 122) * 10, 1, '#4c3824', 0.8);
          for (const i of [cut - 4, cut + 3]) p.rect(i, y + 6, 2, 2, '#22180f');
        }
        p.mottle(123, '#3f2e1f', '#7b634a', 0.45);
      }
    });
  }

  /* ---------- стены: top — толща, front — лицо у пола. forest_top и forest_front рисует camp-art.js ---------- */
  tile('glass_top', (p) => {
    p.fill('#101a1a');
    for (let k = 0; k < 14; k++) p.ball(hash(k, 0, 130) * N, hash(k, 1, 130) * N, 9, 7, ['#0f2118', '#163020', '#1f4029'], 0.6);
    p.fill('#7fc0c8', 0.1);
    p.line(8, 26, 24, 8, '#9fd4d8', 2, 0.25);
    p.line(40, 58, 56, 40, '#9fd4d8', 2, 0.18);
    for (const k of [0, 32]) { p.rect(k, 0, 3, N, '#2b3138'); p.rect(k, 0, 1, N, '#56616c'); p.rect(0, k, N, 3, '#2b3138'); p.rect(0, k, N, 1, '#56616c'); }
  });
  flat('glass_front', (p) => {
    p.fill('#1c2f31');
    for (const [x, y, c] of [[10, 34, '#1d3f28'], [24, 40, '#24482c'], [48, 30, '#1d3f28'], [56, 42, '#24482c']]) p.ball(x, y, 11, 13, ['#132a1c', c, '#2f5c34'], 0.6);
    p.rect(0, 0, N, 50, '#8fd0d6', 0.16);
    for (const [x, y] of [[8, 30], [38, 34]]) { p.line(x, y, x + 16, y - 18, '#d4f4f4', 3, 0.3); p.line(x + 7, y + 3, x + 18, y - 9, '#d4f4f4', 1.5, 0.3); }
    for (const x of [0, 30, 60]) p.block(x, 0, 4, 52, ['#14161b', '#333944', '#6b7684']);
    p.block(0, 0, N, 6, ['#14161b', '#3a404b', '#8a96a6']);
    p.block(0, 24, N, 3, ['#14161b', '#333944', '#6b7684']);
    for (const x of [4, 34]) { // кованые завитки
      for (const [i, d] of [[x, 1], [x + 26, -1]]) p.vein([[i, 16], [i + 5 * d, 14], [i + 7 * d, 9], [i + 4 * d, 8], [i + 3 * d, 11]], 2, 2, ['#414957']);
    }
    for (let k = 0; k < 16; k++) { const x = k * 4; p.block(x, 50 + (k % 2), 4, 14, ['#3f241c', '#70412e', '#90584a']); } // кирпичный цоколь
    p.block(0, 49, N, 4, ['#4f514c', '#8a8d84', '#b4b7ab']);
    p.rect(0, 58, N, 1, '#33201a');
    for (let k = 0; k < 9; k++) p.ball(hash(k, 0, 133) * N, 52 + hash(k, 1, 133) * 3, 3, 2, ['#2c4a26', '#42652f', '#5d853d'], 0.6);
  });
  tile('chapel_top', (p) => {
    p.fill('#14161e');
    for (let row = 0; row < 4; row++) for (let i = 0; i < 2; i++) p.block(i * 32 + (row % 2) * 16 + 1, row * 16 + 1, 30, 14, ['#1c1f29', row % 2 ? '#2b303c' : '#282c38', '#3a4150']);
    p.mottle(141, '#10121a', '#3c4454', 0.6);
  });
  const candle = (p, x, y, h) => {
    p.glow(x, y - h - 4, 11, '#ffb040', 0.55);
    p.block(x - 2, y - h, 4, h, ['#a89878', '#e6d8b4', '#fff4d8']);
    p.ball(x, y - h - 3.5, 2.2, 3.8, ['#e8701c', '#ffb030', '#ffe488', '#fffbe0'], 0.1);
  };
  flat('chapel_front', (p) => {
    p.fill('#171a22');
    for (let row = 0; row < 5; row++) {
      for (let i = -1; i < 3; i++) {
        const x = i * 26 + (row % 2) * 13 + 3;
        const c = ['#565c6a', '#4c525f', '#5d6370'][Math.floor(hash(((i % 3) + 3) % 3, row, 145) * 3)];
        p.block(x, 3 + row * 12, 24, 11, ['#353a47', c, '#777f8e']);
      }
    }
    p.mottle(146, '#262a36', '#737b8a', 0.45);
    p.block(0, 0, N, 5, ['#2c303b', '#6d7482', '#98a0ae']);
    for (const [x, h] of [[9, 20], [52, 14]]) p.rect(x, 5, 2, h, '#20303e', 0.55); // потёки
    p.rect(23, 20, 18, 25, '#0c0d12'); // ниша со свечами
    p.ell(32, 21, 9, 7, '#0c0d12');
    p.glow(32, 30, 22, '#e08a30', 0.4);
    p.block(21, 43, 22, 4, ['#2c303b', '#6d7482', '#9aa2b0']);
    candle(p, 28, 43, 11);
    candle(p, 36, 43, 7);
    for (const x of [27, 35, 38]) p.rect(x, 46, 2, 3, '#d8caa8');
    p.rect(0, 58, N, 6, '#15222e', 0.6);
    for (let k = 0; k < 8; k++) p.ball(hash(k, 0, 148) * N, 61, 4, 2.5, ['#1a3a34', '#2c5548', '#44725c'], 0.6);
  });
  tile('quarry_top', (p) => {
    p.fill('#4c463b');
    for (const [x, y, rx, ry] of [[10, 12, 15, 12], [40, 8, 17, 11], [58, 30, 14, 15], [24, 34, 18, 13], [6, 52, 14, 13], [42, 52, 18, 13]]) {
      p.ell(x + 1.5, y + 2.5, rx, ry, '#2c281f', 0.8);
      p.ball(x, y, rx - 1, ry - 1, ['#5f574a', '#736a5a', '#877d6b', '#988e7a'], 0.25);
    }
    p.speck(151, 0.08, '#5b5346');
  });
  flat('quarry_front', (p) => {
    p.fill('#b3a78d');
    p.mottle(155, '#8f846e', '#cfc4aa', 0.8);
    // срез уступами: светлые полки, тёмные щели, следы буров
    for (const [y, shift] of [[0, 0], [21, 19], [42, 6]]) {
      p.rect(0, y, N, 3, '#e4dac2');
      p.rect(0, y + 3, N, 1, '#cabfa5');
      p.rect(0, y + 19, N, 2, '#5d5444');
      for (const x of [shift + 4, shift + 36]) { p.rect(x % N, y + 2, 2, 19, '#5d5444'); p.rect((x + 2) % N, y + 3, 1, 16, '#ddd2b9'); }
      for (const x of [shift + 16, shift + 24, shift + 50]) { p.rect(x % N, y + 4, 2, 11, '#857a65'); p.rect((x + 2) % N, y + 4, 1, 11, '#d2c7ad'); }
    }
    p.speck(156, 0.05, '#7d735f', 0.8);
    p.rect(0, 61, N, 3, '#453e32');
    pebbles(p, 157, 5, PALE, 2, 4);
  });
  tile('outpost_top', (p) => {
    p.fill('#1b120c');
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const [x, y] = [i * 16 + 8 + (j % 2) * 8, j * 16 + 8];
        p.ball(x, y, 7.5, 7.5, ['#24170d', '#33230f', '#442e19'], 0.1);
        p.ball(x - 1, y - 1, 4.5, 4.5, ['#453019', '#573d22', '#69492a'], 0.1);
        p.ell(x - 1, y - 1, 1.6, 1.6, '#382513');
      }
    }
  });
  /* Частокол: заострённые брёвна, перехваченные верёвкой. */
  flat('outpost_front', (p) => {
    p.fill('#170f0a');
    for (let i = 0; i < 4; i++) {
      const [x, tip] = [i * 16 + 8, 1 + (i % 2) * 4];
      p.limb(x, tip + 14, x, 66, 15, 15, BARK);
      p.poly([[x - 7.5, tip + 16], [x, tip], [x + 7.5, tip + 16]], '#a67a48');
      p.poly([[x, tip], [x + 7.5, tip + 16], [x + 1, tip + 13]], '#76522e');
      p.line(x - 6, tip + 14, x, tip + 2, '#d0a46c', 1.5);
      for (let k = 0; k < 4; k++) p.rect(x - 5 + hash(i, k, 160) * 9, 20 + k * 10 + hash(i, k, 161) * 6, 1, 6, '#2a1a10');
    }
    for (const y of [26, 50]) {
      p.rect(0, y, N, 5, '#5e4a2a');
      p.rect(0, y, N, 2, '#b49a62');
      for (let x = 0; x < N; x += 4) p.line(x, y + 4, x + 3, y, '#8a7044', 1.2);
      p.rect(0, y + 5, N, 2, '#000000', 0.45);
    }
    p.rect(0, 61, N, 3, '#2c1f14');
  });

  /* ---------- травы: куст, обобранный куст, значок ---------- */
  const leaf = (p, x, y, x1, y1, w, ramp) => {
    const [mx, my] = [(x + x1) / 2, (y + y1) / 2];
    p.limb(x, y, mx, my, 1.5, w, ramp);
    p.limb(mx, my, x1, y1, w, 1, ramp);
  };
  /* Горькая кора: коряга, с которой кора сходит рыжими завитками. */
  const curl = (p, x, y, r) => {
    p.ball(x, y, r, r, RUST, 0.1);
    p.ell(x, y, r * 0.62, r * 0.62, '#f0c890');
    p.ell(x + 0.5, y + 0.5, r * 0.34, r * 0.34, '#7a3520');
  };
  const stump = (p, bare) => {
    p.shade(32, 56, 24, 6);
    for (const [a, b] of [[[24, 50], [8, 57]], [[40, 50], [57, 58]], [[32, 52], [30, 60]]]) p.limb(...a, ...b, 9, 2, BARK);
    p.limb(32, 54, 31, 22, 22, 17, bare ? PALEWOOD : BARK);
    p.ell(31, 22, 8.5, 4, bare ? '#f7deac' : '#c29455');
    p.ell(31, 22, 4, 1.8, '#8a6030');
  };
  item('bark_bush', (p) => {
    stump(p, false);
    for (const [a, b, c] of [[[23, 30], [12, 26], [12, 33]], [[40, 34], [52, 30], [52, 38]], [[28, 40], [22, 50], [15, 46]]]) {
      p.vein([a, b, c], 7, 5, RUST);
      curl(p, c[0], c[1], 5.5);
    }
    p.ball(40, 46, 5, 7, RUST);
    for (const [x, y] of [[27, 30], [35, 26], [34, 44]]) p.rect(x, y, 2, 9, '#c07040');
  });
  item('bark_bush_picked', (p) => {
    stump(p, true);
    for (const [x, y] of [[26, 30], [35, 36], [29, 44]]) p.rect(x, y, 2, 6, '#8a6030');
  });
  item('item_bark', (p) => {
    for (const [pts, end] of [[[[8, 30], [22, 20], [38, 17], [50, 12]], [50, 16]], [[[10, 52], [26, 46], [40, 36], [54, 33]], [53, 38]]]) {
      p.vein(pts, 17, 14, ['#2a1a12', '#4a2c1a', '#6e4228', '#8e5a36']);
      p.vein(pts.map(([x, y]) => [x + 1, y + 4]), 7, 6, ['#a85430', '#cf7d48', '#eaa868']);
      for (let k = 0; k < 3; k++) p.line(pts[k][0] + 2, pts[k][1] - 4, pts[k + 1][0] - 3, pts[k + 1][1] - 4, '#24150c', 1.4);
      curl(p, ...end, 9);
    }
    leaf(p, 24, 34, 8, 40, 8, LEAF);
  });

  /* Жгучий корень: раскалённые клубни под острыми листьями. */
  const HOT = ['#8a1a10', '#d0341a', '#ff7a1e', '#ffd04a'];
  const pepperLeaf = (p, ramp) => {
    for (const [x, y] of [[8, 24], [16, 10], [32, 6], [48, 11], [56, 26]]) leaf(p, 32, 40, x, y, 9, ramp);
  };
  item('pepper_bush', (p) => {
    p.shade(32, 56, 24, 6);
    pepperLeaf(p, ['#1d3a1a', '#335a22', '#4f7c2c', '#7aa23c']);
    p.glow(32, 46, 30, '#ff6a1e', 0.5);
    for (const [a, b, c] of [[[20, 38], [13, 48], [16, 58]], [[32, 36], [32, 50], [27, 60]], [[43, 38], [51, 47], [48, 58]], [[38, 40], [41, 52], [39, 57]]]) {
      p.vein([a, b, c], 11, 2, HOT);
      p.line(a[0] - 2, a[1] + 1, b[0] - 2, b[1] - 1, '#ffe88a', 1.5);
    }
    p.ball(32, 39, 18, 6, ['#2b1c10', '#4a3019', '#6a4626']);
  });
  item('pepper_bush_picked', (p) => {
    p.shade(32, 56, 22, 5);
    for (const [x, y] of [[16, 38], [30, 32], [48, 40]]) leaf(p, 32, 52, x, y, 6, ['#27341c', '#3c4a26', '#566232']);
    p.ball(32, 52, 19, 7, ['#2b1c10', '#4a3019', '#6a4626']);
    for (const x of [24, 40]) { p.ell(x, 50, 4.5, 2.5, '#140c08'); p.rect(x - 2, 49, 4, 1, '#8a3a1a'); }
  });
  item('item_pepper', (p) => {
    p.glow(32, 34, 31, '#ff6a1e', 0.55);
    p.vein([[40, 16], [44, 30], [38, 43], [27, 52], [14, 55]], 19, 2, HOT);
    p.vein([[36, 17], [39, 29], [34, 39], [27, 45]], 3, 1.5, ['#ffe88a']);
    p.limb(40, 17, 46, 6, 9, 4, LEAF);
    for (const [x, y] of [[24, 12], [56, 20]]) leaf(p, 41, 15, x, y, 8, LEAF);
  });

  /* Лунный цвет: бледные цветы-полумесяцы, светятся. */
  const MOON = ['#6a86c0', '#a8c4f0', '#dcecff', '#ffffff'];
  const moonBloom = (p, x, y, r) => {
    p.glow(x, y, r * 1.9, '#9cc4ff', 0.42);
    for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 - 0.3; p.ball(x + Math.cos(a) * r * 0.66, y + Math.sin(a) * r * 0.66, r * 0.5, r * 0.5, MOON, 0.08); }
    p.ball(x, y, r * 0.42, r * 0.42, ['#c8922a', '#ffd860', '#fff4b0'], 0.1);
  };
  const moonStem = (p, pts) => { p.vein(pts, 4, 2.5, ['#1c4448', '#2f6660', '#4e8a7c']); };
  item('moon_bush', (p) => {
    p.shade(32, 57, 22, 5);
    for (const [x, y] of [[8, 46], [18, 36], [46, 36], [56, 48], [32, 34]]) leaf(p, 32, 56, x, y, 9, ['#16343a', '#24524e', '#387066', '#569080']);
    moonStem(p, [[30, 54], [20, 38], [17, 24]]);
    moonStem(p, [[32, 54], [34, 30], [33, 14]]);
    moonStem(p, [[34, 54], [46, 40], [49, 28]]);
    moonBloom(p, 17, 24, 10);
    moonBloom(p, 49, 27, 9);
    moonBloom(p, 33, 13, 11);
  });
  item('moon_bush_picked', (p) => {
    p.shade(32, 57, 20, 5);
    for (const [x, y] of [[10, 48], [20, 42], [46, 42], [54, 50]]) leaf(p, 32, 56, x, y, 8, ['#16343a', '#24524e', '#387066', '#569080']);
    for (const [x, y] of [[22, 34], [33, 30], [44, 36]]) { moonStem(p, [[32, 55], [x, y]]); p.ell(x, y, 2, 2, '#6a86c0'); }
  });
  item('item_moon', (p) => {
    moonStem(p, [[24, 60], [30, 46], [32, 30]]);
    leaf(p, 29, 48, 48, 42, 10, LEAF);
    moonBloom(p, 32, 25, 21);
  });

  /* Железный мох: стальные игольчатые подушки с ржавыми коробочками на камне. */
  const FERRUM = ['#1f3038', '#38545e', '#5c808a', '#a9c8cc'];
  const cushion = (p, x, y, r) => {
    for (let k = 0; k < 14; k++) {
      const a = Math.PI * (0.85 + k / 10.5);
      p.limb(x, y, x + Math.cos(a) * r * 1.3, y + Math.sin(a) * r * 1.2, 4, 1, FERRUM);
    }
    p.ball(x, y, r, r * 0.75, FERRUM, 0.45);
    for (let k = 0; k < r * 1.4; k++) {
      const [i, j] = [x + (hash(k, r, x) - 0.5) * r * 1.6, y + (hash(k, r + 1, y) - 0.5) * r * 1.1];
      p.rect(i, j, 1, 2, '#c4dce0');
    }
    for (const [i, j] of [[-0.5, -0.9], [0.3, -1.15], [0.75, -0.3]]) { p.line(x + i * r * 0.6, y + j * r * 0.4, x + i * r, y + j * r, '#6a3a22', 1.4); p.ball(x + i * r, y + j * r, 2.4, 2.4, ['#7a3520', '#c8642a', '#f0a050'], 0); }
  };
  const boulder = (p) => { p.shade(32, 56, 26, 6); p.ball(32, 45, 24, 14, STONE, 0.2); };
  item('iron_bush', (p) => {
    boulder(p);
    for (const [x, y, r] of [[18, 36, 11], [44, 38, 12], [31, 26, 13], [30, 45, 9], [51, 50, 6]]) cushion(p, x, y, r);
  });
  item('iron_bush_picked', (p) => {
    boulder(p);
    for (const [x, y] of [[22, 38], [38, 36], [32, 47], [45, 46]]) p.ell(x, y, 4, 2.5, '#4a3a30', 0.8);
    p.ball(17, 49, 4, 3, FERRUM, 0.4);
  });
  item('item_iron', (p) => {
    cushion(p, 24, 38, 17);
    cushion(p, 43, 40, 15);
    cushion(p, 34, 23, 16);
  });

  /* Сухарь: мешок заставных сухарей. */
  const rusk = (p, x, y, w, h) => {
    const slab = (dx, dy, k, color) => {
      const [rx, ry] = [w * k, h * k];
      p.poly([[x - rx + dx, y + ry + dy], [x - rx + dx, y - ry * 0.3 + dy], [x - rx * 0.6 + dx, y - ry + dy], [x + rx * 0.6 + dx, y - ry + dy], [x + rx + dx, y - ry * 0.3 + dy], [x + rx + dx, y + ry + dy]], color);
    };
    slab(2, 3, 1, '#6a3c10');
    slab(0, 0, 1, '#a8641c');
    slab(0, 0.5, 0.74, '#efc468');
    for (let k = 0; k < 5; k++) p.rect(x - w * 0.55 + hash(k, x, 170) * w, y - h * 0.4 + hash(k, y, 171) * h * 0.85, 2, 2, k % 2 ? '#c88a30' : '#fbe09a');
  };
  const sack = (p, x, y, rx, ry) => p.ball(x, y, rx, ry, ['#4f3c22', '#7d6238', '#a58950', '#c9ae72'], 0.08);
  item('rusk_bush', (p) => {
    p.shade(32, 57, 26, 6);
    sack(p, 30, 43, 21, 16);
    p.ell(30, 30, 17, 6, '#3a2a16');
    for (const [x, y, w, h] of [[22, 25, 9, 7], [36, 22, 10, 8], [29, 17, 9, 7], [30, 30, 11, 6]]) rusk(p, x, y, w, h);
    p.vein([[13, 31], [30, 36], [47, 31]], 6, 6, ['#6a5230', '#a58950', '#d8c088']);
    rusk(p, 52, 54, 9, 6);
  });
  item('rusk_bush_picked', (p) => {
    p.shade(32, 57, 24, 5);
    sack(p, 32, 50, 22, 9);
    p.vein([[14, 46], [30, 50], [50, 45]], 5, 5, ['#5a4426', '#8a7044', '#b49a62']);
    for (const [x, y] of [[50, 58], [56, 55], [12, 58]]) p.rect(x, y, 3, 2, '#e2ab4c');
  });
  item('item_rusk', (p) => {
    rusk(p, 40, 22, 17, 16);
    rusk(p, 25, 41, 18, 17);
  });

  /* ---------- указатель ---------- */
  item('signpost', (p) => {
    p.shade(32, 58, 17, 5);
    p.limb(32, 60, 32, 6, 8, 7, WOOD);
    for (const [pts, y] of [[[[10, 12], [46, 12], [58, 19], [46, 26], [10, 26]], 19], [[[54, 31], [18, 31], [6, 38], [18, 45], [54, 45]], 38]]) {
      p.poly(pts, '#a87438');
      p.rect(y === 19 ? 10 : 18, y - 7, 36, 3, '#d8a862');
      p.rect(y === 19 ? 10 : 18, y + 4, 36, 3, '#73491f');
      for (const x of [17, 26, 35]) p.rect(x + (y === 19 ? 0 : 6), y - 1, 6, 2, '#3a2410');
      p.rect(31, y - 1, 2, 2, '#d8d8e0');
    }
    for (const x of [24, 37, 42]) p.ball(x, 58, 4, 3, LEAF, 0.5);
  });

  /* ---------- старый лес: стены, деревья и корни ---------- */
  /* Ярусы хвои сверху вниз. */
  const fir = (p, cx, top, wide, tiers, step) => {
    for (let k = tiers - 1; k >= 0; k--) {
      const [y, w] = [top + k * step, wide * (0.45 + 0.55 * (k + 1) / tiers)];
      const teeth = [[cx, y], [cx + w, y + step * 1.7]];
      for (let i = 3; i >= -3; i--) teeth.push([cx + w * i / 3.6, y + step * (i % 2 ? 1.25 : 1.8)]);
      teeth.push([cx - w, y + step * 1.7]);
      p.poly(teeth, PINE[1]);
      p.poly([[cx, y], [cx - w, y + step * 1.7], [cx - w * 0.25, y + step * 1.3]], PINE[2]);
      p.line(cx - 1, y + 2, cx - w * 0.7, y + step * 1.35, PINE[3], 1.6);
      p.poly([[cx + 2, y + step * 0.6], [cx + w, y + step * 1.7], [cx + w * 0.3, y + step * 1.5]], PINE[0]);
    }
  };
  /* Стены старого леса: сверху сплошная хвоя, у пола толстые стволы с корнями. forest_* (кроны большой карты) не тронуты. */
  tile('oldwood_top', (p) => {
    p.fill('#07100c');
    for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++) fir(p, i * 21 + (j % 2) * 11 + 6, j * 16 - 4, 12 + hash(i, j, 200) * 3, 2, 8);
    p.fill('#050c09', 0.42);
  });
  flat('oldwood_front', (p) => {
    p.fill('#070c09');
    for (const [x, w] of [[11, 20], [43, 24], [63, 9], [-1, 9]]) {
      p.limb(x, 8, x, 56, w, w + 1, BARK);
      for (let k = 0; k < w / 3; k++) p.vein([[x - w / 2 + 3 + k * 3, 18 + hash(k, x, 201) * 8], [x - w / 2 + 2 + k * 3, 36], [x - w / 2 + 4 + k * 3, 46 + hash(k, x, 202) * 10]], 1.6, 1, ['#1c100a']);
      for (const d of [-1, 1]) p.vein([[x + d * (w / 2 - 4), 50], [x + d * (w / 2 + 2), 58], [x + d * (w / 2 + 7), 63]], 7, 2, BARK);
    }
    for (let i = 0; i < 4; i++) fir(p, i * 17 + 5, -9 + (i % 2) * 4, 13, 2, 8);
    p.rect(0, 62, N, 2, '#0a0f0b');
  });
  /* Ходячее дерево: корни-ноги врозь, в стволе горят глаза. */
  item('tree_walker', (p) => {
    p.shade(32, 58, 26, 5);
    for (const [a, b, c] of [[[27, 46], [15, 50], [6, 60]], [[37, 46], [48, 49], [59, 59]], [[30, 48], [25, 55], [22, 62]], [[36, 48], [39, 56], [46, 61]]]) p.vein([a, b, c], 9, 3, BARK);
    p.limb(32, 52, 32, 24, 18, 13, BARK);
    fir(p, 32, 0, 27, 3, 10);
    for (const x of [27, 37]) { p.ell(x, 40, 4.5, 4, '#1a0e08'); p.ell(x, 40, 2.6, 2.4, '#ffd23f'); p.rect(x - 1, 39, 2, 2, '#fff6c0'); }
    p.line(22, 34, 31, 37, '#1a0e08', 2.5);
    p.line(42, 34, 33, 37, '#1a0e08', 2.5);
    p.line(28, 47, 36, 47, '#1a0e08', 2);
  });
  /* Подрубленное: стоит прямо, в комле светлый клин. */
  item('tree_cut', (p) => {
    p.shade(32, 58, 22, 5);
    for (const [a, b] of [[[28, 54], [14, 60]], [[36, 54], [50, 60]]]) p.limb(...a, ...b, 8, 3, BARK);
    p.limb(32, 58, 32, 22, 20, 14, BARK);
    fir(p, 32, 0, 24, 3, 9);
    p.poly([[43, 34], [27, 45], [43, 54]], '#1a0e08');
    p.poly([[42, 36], [29, 45], [42, 47]], '#f7deac');
    p.poly([[42, 47], [29, 45], [42, 52]], '#c29455');
    for (const [x, y] of [[48, 56], [54, 60], [45, 61], [57, 54]]) p.poly([[x - 3, y], [x + 1, y - 3], [x + 4, y], [x, y + 2]], '#e6c286');
  });
  /* Мимик-попутчик: ель как ель, но на ветке сапог. Глаз не видно, пока дупло закрыто. */
  const boot = (p, x, y) => {
    p.line(x, y - 14, x, y - 4, '#c9b48a', 1.6);
    p.limb(x, y - 4, x, y + 6, 10, 9, ['#3a1512', '#7a2c22', '#b04a34', '#d87a54']);
    p.limb(x, y + 7, x - 9, y + 8, 9, 7, ['#3a1512', '#7a2c22', '#b04a34', '#d87a54']);
    p.rect(x - 14, y + 11, 19, 3, '#24120e');
    p.rect(x - 5, y - 6, 11, 3, '#e8cf9a');
  };
  const disguise = (p) => {
    p.shade(32, 58, 26, 5);
    for (const [a, b, c] of [[[27, 46], [15, 50], [6, 60]], [[37, 46], [48, 49], [59, 59]], [[30, 48], [25, 55], [22, 62]], [[36, 48], [39, 56], [46, 61]]]) p.vein([a, b, c], 9, 3, BARK);
    p.limb(32, 52, 32, 24, 18, 13, BARK);
    fir(p, 32, 0, 27, 3, 10);
    p.limb(40, 30, 56, 27, 5, 3, BARK);
  };
  item('tree_mimic', (p) => {
    disguise(p);
    p.line(25, 42, 30, 43, '#1a0e08', 1.4); // веки
    p.line(35, 43, 40, 42, '#1a0e08', 1.4);
    boot(p, 54, 40);
  });
  item('tree_mimic_open', (p) => {
    disguise(p);
    p.ball(31, 45, 13, 12, ['#1c0808', '#3a0f14', '#5a1820'], 0.08);
    for (const [x, d] of [[22, 1], [28, 1], [34, 1], [40, 1]]) { p.poly([[x - 3, 35], [x + 3, 35], [x, 42]], '#f2ead2'); p.poly([[x - 3, 56], [x + 3, 56], [x, 50]], '#d8ccb0'); }
    p.vein([[31, 47], [24, 53], [13, 54], [6, 60]], 8, 4, ['#8a2440', '#c8436a', '#f07a9a']);
    for (const x of [24, 40]) { p.ell(x, 28, 4.5, 4, '#1a0e08'); p.ell(x, 28, 2.8, 2.6, '#ffd23f'); p.rect(x - 1, 27, 2, 3, '#7a1512'); }
    boot(p, 55, 40);
  });
  /* Новобранец: ведро на голове по самые плечи, ноги в больших сапогах, копьё. Смотрит влево; куда нос на самом деле, рисует стрелка кода. */
  const PAIL = ['#4a525e', '#76808e', '#a4b0be', '#d8e2ea'];
  const TUNIC = ['#23324e', '#36507a', '#5478a8', '#7a9ccc'];
  const LEATHER = ['#2a1a12', '#4a2f1e', '#6e4a30', '#94694a'];
  const pail = (p, x, y, lean = 0) => {
    p.poly([[x - 11 + lean, y - 11], [x + 9 + lean, y - 11], [x + 13, y + 9], [x - 14, y + 9]], PAIL[1]);
    p.poly([[x - 11 + lean, y - 11], [x - 4 + lean, y - 11], [x - 6, y + 9], [x - 14, y + 9]], PAIL[2]);
    p.poly([[x + 4 + lean, y - 11], [x + 9 + lean, y - 11], [x + 13, y + 9], [x + 6, y + 9]], PAIL[0]);
    p.rect(x - 15, y + 7, 29, 3, PAIL[3]);
    p.rect(x - 11 + lean, y - 12, 21, 3, PAIL[3]);
    p.vein([[x - 14, y + 7], [x - 2, y + 15], [x + 12, y + 7]], 2, 2, [PAIL[0], PAIL[2]]);
    p.ell(x + 2 + lean / 2, y - 1, 3, 2.4, PAIL[0]); // вмятина
  };
  const body = (p, legs) => {
    p.shade(33, 59, 20, 4);
    for (const [a, b] of legs) { p.limb(...a, ...b, 7, 6, ['#2b2a30', '#45434c', '#63606c']); p.ball(b[0] - 2, b[1] + 1, 6, 3.5, LEATHER, 0.1); }
    p.ball(33, 41, 11, 11, TUNIC, 0.08);
    p.rect(23, 45, 21, 3, '#8a6030');
    p.rect(31, 45, 4, 3, '#e6c286');
  };
  const spear = (p, x0, y0, x1, y1) => {
    p.limb(x0, y0, x1, y1, 3, 3, ['#5a3a20', '#8a6030', '#c29455']);
    const n = Math.hypot(x1 - x0, y1 - y0);
    const [u, v] = [(x1 - x0) / n, (y1 - y0) / n];
    p.poly([[x1 + u * 9, y1 + v * 9], [x1 - v * 4, y1 + u * 4], [x1 + v * 4, y1 - u * 4]], '#d8e2ea');
  };
  item('recruit', (p) => {
    body(p, [[[28, 49], [26, 57]], [[38, 49], [40, 57]]]);
    pail(p, 33, 20);
    spear(p, 56, 45, 11, 42);
    p.limb(27, 38, 22, 43, 6, 5, TUNIC); p.ball(21, 43, 3.5, 3.5, ['#a87a5a', '#dcae88', '#f2cfae'], 0);
    p.limb(41, 38, 43, 44, 6, 5, TUNIC); p.ball(43, 45, 3.5, 3.5, ['#a87a5a', '#dcae88', '#f2cfae'], 0);
  });
  item('recruit_run', (p) => {
    body(p, [[[28, 49], [17, 55]], [[38, 49], [51, 53]]]);
    pail(p, 29, 21, -4);
    spear(p, 55, 41, 10, 40);
    p.limb(27, 37, 19, 41, 6, 5, TUNIC); p.ball(18, 41, 3.5, 3.5, ['#a87a5a', '#dcae88', '#f2cfae'], 0);
    p.limb(41, 37, 42, 41, 6, 5, TUNIC); p.ball(42, 42, 3.5, 3.5, ['#a87a5a', '#dcae88', '#f2cfae'], 0);
    for (const y of [30, 38, 46]) p.line(56, y, 62, y, '#c9d6e4', 1.6, 0.7);
  });
  item('recruit_stun', (p) => {
    p.shade(33, 59, 24, 4);
    spear(p, 60, 59, 20, 60);
    for (const x of [22, 45]) { p.limb(33, 50, x, 55, 8, 7, ['#2b2a30', '#45434c', '#63606c']); p.ball(x + (x < 33 ? -3 : 3), 54, 4.5, 6, LEATHER, 0.1); }
    p.ball(33, 45, 11, 9, TUNIC, 0.08);
    for (const [x, y] of [[21, 49], [45, 49]]) { p.limb(x < 33 ? 26 : 40, 42, x, y, 6, 5, TUNIC); p.ball(x, y + 1, 3.5, 3.5, ['#a87a5a', '#dcae88', '#f2cfae'], 0); }
    pail(p, 34, 28, 5);
    for (const [x, y] of [[14, 14], [32, 6], [52, 13]]) { p.poly([[x, y - 5], [x + 2, y], [x, y + 5], [x - 2, y]], '#ffe066'); p.poly([[x - 5, y], [x, y - 2], [x + 5, y], [x, y + 2]], '#ffe066'); }
  });
  /* Поваленное: лежит поперёк клетки от комля до макушки. */
  item('tree_fallen', (p) => {
    p.shade(32, 48, 31, 8);
    for (let k = 0; k < 3; k++) {
      const x = 62 - k * 10;
      const w = 9 + k * 5;
      p.poly([[x, 37], [x - 17, 37 - w - 4], [x - 12, 37], [x - 17, 37 + w + 2]], PINE[1]);
      p.line(x - 2, 36, x - 15, 34 - w, PINE[3], 2);
      p.line(x - 3, 39, x - 14, 37 + w - 3, PINE[0], 2);
    }
    p.limb(8, 37, 50, 37, 18, 11, BARK);
    for (let x = 15; x < 44; x += 7) p.line(x, 32 + (x % 3), x + 5, 33 + (x % 3), '#2a1a12', 1.5);
    p.ball(9, 37, 6, 9.5, PALEWOOD, 0.05);
    p.ell(9, 37, 3.5, 6, '#c29455');
    p.ell(9, 37, 1.5, 2.5, '#8a6030');
    for (const [a, b] of [[[9, 29], [3, 22]], [[9, 45], [4, 53]]]) p.limb(...a, ...b, 4, 1, BARK);
    p.limb(27, 31, 23, 19, 5, 2, BARK);
  });
  /* Корни под ногами: перекрученные плети петлями, в которых вязнут. */
  item('roots', (p) => {
    const ROOT = ['#4a2e1a', '#75502e', '#a27848', '#c9a06a'];
    p.ell(32, 36, 28, 20, '#120c08', 0.45);
    for (const pts of [
      [[4, 44], [12, 30], [23, 27], [30, 38], [42, 44], [52, 36], [60, 40]],
      [[10, 54], [18, 45], [21, 34], [31, 22], [43, 24], [46, 35], [39, 47], [42, 58]],
      [[6, 22], [16, 22], [26, 46], [34, 54], [50, 50], [59, 55]],
      [[28, 8], [34, 17], [49, 19], [58, 27]],
    ]) p.vein(pts, 7, 2.5, ROOT);
    for (const [x, y, dx, dy] of [[12, 30, -6, -7], [52, 36, 5, -8], [43, 24, 3, -9], [18, 45, -9, 1], [34, 54, -3, 7]]) p.vein([[x, y], [x + dx, y + dy]], 4, 1, ROOT);
  });

  /* ---------- теплица: рамы и лоза ---------- */
  const pane = (p, top, lean) => {
    const at = (x, y) => [x + lean * (56 - y) / 46, y];
    p.poly([at(14, top), at(50, top), at(50, 54), at(14, 54)], '#9fe0ea', 0.55);
    p.poly([at(17, 46), at(34, top + 4), at(42, top + 4), at(17, 52)], '#eaffff', 0.55);
    p.poly([at(36, 52), at(47, 40), at(47, 46), at(41, 52)], '#eaffff', 0.45);
    const bar = (a, b, w) => { p.limb(...at(...a), ...at(...b), w, w, IRON); };
    bar([13, top], [13, 56], 6);
    bar([51, top], [51, 56], 6);
    bar([12, top], [52, top], 6);
    bar([12, 54], [52, 54], 5);
    bar([32, top], [32, 54], 3);
    bar([13, 34], [51, 34], 3);
    for (const x of [13, 51]) p.ball(...at(x, top - 3), 3.5, 3.5, BRASS, 0.05);
  };
  const feet = (p) => { p.shade(32, 58, 27, 5); for (const x of [13, 51]) p.block(x - 7, 56, 14, 5, ['#1b1d22', '#454c58', '#8d97a6']); };
  item('glass_frame', (p) => { feet(p); pane(p, 9, 0); });
  /* Качается: накренилась, по стеклу трещины, по бокам штрихи движения. */
  item('glass_shake', (p) => {
    feet(p);
    pane(p, 12, 9);
    for (const pts of [[[38, 24], [30, 30], [34, 38], [24, 46]], [[30, 30], [22, 27]], [[34, 38], [44, 43]]]) p.vein(pts, 1.6, 1.6, ['#ffffff']);
    for (const [x, y, s] of [[10, 16, -1], [8, 30, -1], [57, 36, 1], [57, 49, 1]]) p.vein([[x, y], [x + 3 * s, y + 4], [x + 2 * s, y + 9]], 2.6, 2, ['#ffe9a0']);
  });
  item('glass_shards', (p) => {
    for (const [a, b] of [[[8, 48], [34, 56]], [[30, 16], [58, 26]]]) p.limb(...a, ...b, 5, 5, IRON);
    const shard = (x, y, r, a) => {
      const q = (k, d) => [x + Math.cos(a + k) * r * d, y + Math.sin(a + k) * r * d * 0.75];
      p.poly([q(0, 1.3), q(2.3, 0.8), q(4.1, 0.9)], '#a8e4ee', 0.9);
      p.poly([q(0, 1.3), q(2.3, 0.8), [x, y]], '#effeff');
    };
    [[18, 22, 11, 0.4], [42, 40, 13, 2.6], [20, 42, 8, 4.4], [50, 18, 8, 1.3], [32, 30, 7, 3.3], [50, 54, 7, 5.1], [10, 34, 5, 2], [36, 10, 5, 4], [56, 36, 5, 0.9], [30, 50, 4, 1.8]].forEach((s) => shard(...s));
    for (const [x, y] of [[14, 12], [46, 30], [26, 58], [60, 46], [6, 56]]) p.rect(x, y, 2, 2, '#eaffff');
  });
  const VINE = ['#1e4a1c', '#37722a', '#57983a', '#8cc252'];
  const thorns = (p, spots) => { for (const [x, y, dx, dy] of spots) p.poly([[x - dy * 0.5, y + dx * 0.5], [x + dx, y + dy], [x + dy * 0.5, y - dx * 0.5]], '#e8d8a8'); };
  item('vine', (p) => {
    p.vein([[2, 34], [14, 24], [27, 36], [40, 42], [50, 28], [62, 31]], 9, 9, VINE);
    p.vein([[31, 2], [37, 16], [26, 30], [28, 48], [33, 62]], 7, 7, VINE);
    for (const [x, y, x1, y1] of [[14, 25, 8, 9], [44, 38, 54, 52], [28, 46, 13, 52], [37, 16, 52, 10]]) leaf(p, x, y, x1, y1, 12, LEAF);
    thorns(p, [[20, 28, 3, -7], [44, 45, -2, 8], [56, 27, 1, -7], [8, 33, 2, 8], [34, 9, -8, -1], [27, 40, -8, 1]]);
  });
  /* Кончик лозы: пасть-бутон, куда она ударит. */
  item('vine_bud', (p) => {
    p.shade(32, 56, 22, 5);
    p.vein([[8, 60], [20, 52], [34, 56], [34, 40]], 10, 7, VINE);
    for (const [x, y] of [[7, 40], [57, 42], [14, 24], [52, 56]]) leaf(p, 33, 46, x, y, 10, LEAF);
    p.ball(32, 27, 18, 19, ['#6a1030', '#a8204a', '#dc4468', '#ff8a9a'], 0.08);
    p.poly([[18, 16], [32, 30], [46, 16], [40, 34], [32, 40], [24, 34]], '#2c0614');
    for (const [x, y, x1] of [[21, 19, 25], [26, 25, 30], [43, 19, 39], [38, 25, 34]]) p.poly([[x, y], [x1 + 1, y + 4], [x1 - 3, y + 7]], '#fff4d8');
    for (const [x, y, x1, y1] of [[20, 38, 9, 22], [44, 38, 55, 24], [32, 44, 32, 52]]) leaf(p, x, y, x1, y1, 7, VINE);
    thorns(p, [[17, 30, -7, -1], [47, 30, 7, -1], [32, 10, 0, -7]]);
  });

  /* ---------- часовня: скамья, колокол, вода ---------- */
  item('pew', (p) => {
    p.shade(32, 51, 32, 8);
    p.block(5, 17, 54, 8, ['#4a2a12', '#86521f', '#c08840']); // спинка
    for (let x = 14; x < 54; x += 12) p.block(x, 25, 4, 9, ['#3a2010', '#6a3e1c', '#9a6430']);
    p.block(4, 33, 56, 11, ['#6a3e1c', '#b0742f', '#e4ac62']); // сиденье
    p.rect(6, 44, 52, 4, '#4a2a12');
    for (const x of [6, 58]) { p.block(x - 5, 21, 10, 33, ['#3a2010', '#6a3e1c', '#9a6430']); p.ball(x, 20, 5, 5, WOOD, 0.05); p.rect(x - 1, 33, 2, 10, '#dda534'); p.rect(x - 3, 36, 6, 2, '#dda534'); }
  });

  const belfry = (p) => {
    p.shade(32, 59, 27, 4);
    for (const x of [8, 56]) p.block(x - 4, 8, 8, 52, ['#3a2414', '#66431f', '#96693a']);
    p.block(2, 4, 60, 9, ['#3a2414', '#73491f', '#a87438']);
  };
  const bellBody = (p, y, ramp) => {
    const half = [8, 11, 12.5, 13.5, 15, 17, 20];
    for (let k = 0; k < 28; k++) {
      const i = Math.min(5, Math.floor(k / 5));
      const w = half[i] + (half[i + 1] - half[i]) * (k / 5 - i);
      for (let x = Math.floor(-w); x < w; x++) p.px(32 + x, y + k, p.tone(ramp, -x / w * 0.85 + (k < 4 ? 0.3 : 0), 32 + x, y + k));
    }
    p.ball(32, y + 2, 8, 6, ramp, 0.05);
  };
  item('bell', (p) => {
    belfry(p);
    p.line(32, 12, 32, 19, '#8d97a6', 4);
    bellBody(p, 18, BRASS);
    p.rect(15, 42, 34, 3, '#ffdd7a');
    p.rect(20, 33, 24, 2, '#8a5a14');
    p.ball(32, 51, 5, 5, IRON, 0.05);
    for (const [x, y, s] of [[14, 24, -1], [50, 24, 1]]) p.vein([[x, y], [x + 4 * s, y + 7], [x + 2 * s, y + 14]], 2.4, 2.4, ['#fff0b0']);
  });
  /* Отзвонил: осел на пол, тусклый и позеленевший, верёвка провисла. */
  item('bell_low', (p) => {
    belfry(p);
    p.vein([[32, 12], [40, 20], [30, 28], [32, 34]], 2.5, 2.5, ['#a58950']);
    bellBody(p, 33, ['#1e2a2a', '#36484a', '#52686a', '#70888a']);
    p.rect(14, 57, 36, 3, '#2a3a3a');
    for (const [x, y] of [[24, 44], [38, 50], [34, 40]]) p.ball(x, y, 3.5, 2.5, ['#2c5a48', '#4a8a6a'], 0.6);
  });
  /* Вода: прозрачная плёнка поверх пола, волны сходятся на краях клеток. */
  const wave = (p, x, y, len, color, a, w) => {
    for (let k = 0; k <= len; k++) {
      const j = y + Math.sin(k / len * Math.PI) * -3;
      for (let t = 0; t < w; t++) p.px(x + k, j + t, color, a);
    }
  };
  tile('water_low', (p) => {
    p.fill('#3f86b8', 0.36);
    for (const [x, y] of [[4, 10], [36, 24], [14, 40], [46, 54]]) { wave(p, x, y, 16, '#c4ecf8', 0.75, 2); wave(p, x + 2, y + 3, 12, '#1c4a70', 0.35, 1); }
  });
  tile('water_high', (p) => {
    p.fill('#1d5a94', 0.76);
    p.mottle(181, '#0c2c52', '#3a86bc', 0.6);
    for (const [x, y] of [[2, 10], [36, 24], [12, 42], [46, 56]]) {
      wave(p, x, y + 3, 22, '#0b2a4c', 0.8, 3);
      wave(p, x, y, 22, '#78bce0', 0.85, 2);
      wave(p, x + 7, y - 1, 8, '#d8f2fc', 0.9, 1);
    }
  });

  /* ---------- каменоломня: рельсы, стрелка, вагонетка, ладонь ---------- */
  /* Колея одна на все шесть видов: рельсы на 22 и 42 от края, насыпь 14…50 — стыки совпадают. */
  const gravel = (p, x, y) => p.px(x, y, hash(x, y, 190) < 0.5 ? '#5c5446' : '#6c6352', 0.85);
  const RAIL = (p, x, y, off) => { // off — расстояние от оси рельса
    if (Math.abs(off) <= 2.6) p.px(x, y, off < -0.9 ? '#e8eef4' : off < 1 ? '#8d97a6' : '#2c313a');
    else if (off > 0 && off <= 4) p.px(x, y, '#000000', 0.35);
  };
  const SLEEPER = (p, x, y, s, u) => { // s — поперёк шпалы (-3.5…3.5), u — вдоль (расстояние от оси пути)
    if (Math.abs(s) <= 3.6 && Math.abs(u) <= 17) p.px(x, y, Math.abs(u) > 15.5 || s > 1.8 ? '#3a2414' : s < -1.8 ? '#a87438' : '#73491f');
  };
  const straight = (swap) => (p) => {
    const each = (f) => { for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) f(swap ? v : u, swap ? u : v, u + 0.5, v + 0.5); };
    each((x, y, u) => { if (Math.abs(u - 32) <= 19) gravel(p, x, y); });
    each((x, y, u, v) => SLEEPER(p, x, y, (v % 16) - 8, u - 32));
    each((x, y, u) => { RAIL(p, x, y, u - 22); RAIL(p, x, y, u - 42); });
  };
  /* Поворот — четверть круга вокруг угла клетки (cx, cy). */
  const curve = (cx, cy) => (p) => {
    const each = (f) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const [u, v] = [x + 0.5 - cx, y + 0.5 - cy]; f(x, y, Math.hypot(u, v), Math.atan2(Math.abs(v), Math.abs(u))); } };
    each((x, y, r) => { if (Math.abs(r - 32) <= 19) gravel(p, x, y); });
    each((x, y, r, a) => { for (let k = 0; k < 3; k++) SLEEPER(p, x, y, (a - (k + 0.5) * Math.PI / 6) * r, r - 32); });
    each((x, y, r) => { RAIL(p, x, y, r - 22); RAIL(p, x, y, r - 42); });
  };
  flat('rail_ns', straight(false));
  flat('rail_ew', straight(true));
  flat('rail_ne', curve(N, 0));
  flat('rail_se', curve(N, N));
  flat('rail_sw', curve(0, N));
  flat('rail_nw', curve(0, 0));
  /* Стрелка: рычаг и крупный указатель. Выключена — красный, влево; переведена — зелёный, вправо. */
  const lever = (s, ramp) => (p) => {
    p.shade(32, 56, 24, 6);
    p.block(14, 46, 36, 13, ['#26282e', '#4b515d', '#8d97a6']);
    p.rect(20, 50, 24, 3, '#1b1d22');
    p.limb(32, 52, 32 + 17 * s, 26, 6, 5, IRON);
    p.ball(32 + 18 * s, 23, 8, 8, ramp, 0.05);
    const at = (x) => 32 - x * s;
    p.poly([[at(-27), 12], [at(-12), 1], [at(-12), 7], [at(8), 7], [at(8), 17], [at(-12), 17], [at(-12), 23]].map(([x, y]) => [x, y]), ramp[2]);
    p.line(at(-10), 9, at(6), 9, ramp[3], 2);
  };
  item('switch', lever(-1, ['#6a1410', '#b02a1c', '#ea4a30', '#ff9a70']));
  item('switch_on', lever(1, ['#14501c', '#2a8a30', '#4cc44c', '#b0f890']));
  item('minecart', (p) => {
    p.shade(32, 57, 28, 6);
    for (const [x, y, r] of [[20, 19, 10], [35, 15, 12], [47, 21, 9], [28, 23, 9]]) p.ball(x, y, r, r * 0.8, PALE, 0.35);
    p.poly([[5, 24], [59, 24], [51, 49], [13, 49]], '#73491f');
    p.poly([[5, 24], [32, 24], [32, 49], [13, 49]], '#8a5a28');
    for (const y of [32, 40]) p.line(9, y, 55, y, '#4a2e18', 1.5);
    p.block(3, 22, 58, 6, ['#1b1d22', '#454c58', '#aab4c2']);
    p.block(12, 46, 40, 5, ['#1b1d22', '#353a43', '#6b7480']);
    for (const x of [15, 32, 49]) p.line(x - (x - 32) * 0.05, 28, x - (x - 32) * 0.18, 46, '#353a43', 3);
    for (const x of [18, 46]) { p.ball(x, 52, 9, 9, IRON, 0.04); p.ball(x, 52, 3, 3, ['#8d97a6', '#c5cdd6'], 0); }
  });
  /* Ладонь великана вровень с полом: пальцы вверх, сжатая — кулак, выросший из камня. Растягивается на 3x3 клетки. */
  const HAND = ['#423d38', '#69625a', '#928a7e', '#bab2a2'];
  const moss = (p, spots) => { for (const [x, y] of spots) p.ball(x, y, 4, 2.5, ['#2c4a26', '#4a7232', '#6d963e'], 0.7); };
  item('palm', (p) => {
    p.ell(32, 36, 31, 28, '#241f1a', 0.45);
    const fingers = [[[21, 32], [14, 9], 11], [[29, 29], [27, 4], 11.5], [[38, 29], [41, 5], 11.5], [[46, 33], [54, 12], 10], [[20, 46], [5, 33], 12]];
    for (const [a, b, w] of fingers) p.limb(...a, ...b, w + 2, w - 2, HAND);
    p.ball(33, 42, 19, 18, HAND, 0.06);
    for (const [a, b] of fingers) {
      for (const t of [0.45, 0.72]) {
        const [x, y, dx, dy] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[1] - a[1]), -(b[0] - a[0])];
        const n = Math.hypot(dx, dy);
        p.line(x - dx / n * 4, y - dy / n * 4, x + dx / n * 4, y + dy / n * 4, '#423d38', 1.6);
      }
    }
    for (const pts of [[[20, 38], [32, 35], [47, 38]], [[22, 47], [32, 43], [43, 46]], [[28, 57], [26, 46], [20, 39]]]) p.vein(pts, 1.8, 1.8, ['#423d38']);
    moss(p, [[44, 52], [12, 40], [29, 9]]);
  });
  item('palm_shut', (p) => {
    p.shade(33, 54, 30, 9);
    p.limb(34, 62, 33, 46, 30, 26, HAND); // запястье из пола
    p.ball(32, 33, 26, 21, ['#2e2a26', '#423d38', '#69625a', '#928a7e'], 0.06);
    for (let k = 0; k < 4; k++) { // согнутые пальцы: костяшка сверху, ноготь внизу
      const x = 13 + k * 12.5;
      p.limb(x, 17 + (k % 3 ? 0 : 3), x, 38, 13.5, 13.5, ['#2e2a26', '#201c19']);
      p.limb(x, 17 + (k % 3 ? 0 : 3), x, 37, 11, 11, HAND);
      p.line(x - 5, 26, x + 5, 26, '#2e2a26', 2);
      p.block(x - 3, 34, 7, 7, ['#8d8578', '#c9c1b1', '#e6dfd0']);
    }
    p.limb(7, 39, 42, 48, 17, 12, ['#201c19']);
    p.limb(7, 39, 41, 48, 14, 10, HAND); // большой палец поперёк
    p.ball(40, 48, 3.5, 3, ['#8d8578', '#c9c1b1', '#e6dfd0'], 0);
    for (const [a, b] of [[[5, 60], [13, 55]], [[60, 58], [52, 53]], [[58, 44], [63, 41]]]) p.line(...a, ...b, '#e6dcc4', 3); // пол треснул
    moss(p, [[48, 13], [14, 14]]);
  });

  /* ---------- застава: плита, знамя, барабан ---------- */
  /* Пост на полу: кованая плита с нарисованным барабаном и палками. */
  flat('plate_drum', (p) => {
    p.rect(3, 3, 58, 58, INK, 0.9);
    p.block(5, 5, 54, 54, ['#4a3c2c', '#8f8270', '#c8bba2']);
    p.block(9, 9, 46, 46, ['#b8ab92', '#776b5a', '#4a3c2c']);
    p.ell(32, 35, 16, 14, '#d8b45a');
    p.ell(32, 35, 12, 10, '#5c4f40');
    p.ell(32, 35, 9, 7, '#d8b45a');
    for (const [a, b] of [[[18, 15], [34, 33]], [[46, 15], [30, 33]]]) { p.line(...a, ...b, '#e8cc7a', 3.5); p.ball(...a, 3.5, 3.5, BRASS, 0); }
    for (const x of [11, 50]) for (const y of [11, 50]) p.ball(x + 1.5, y + 1.5, 2.5, 2.5, IRON, 0);
  });
  item('banner_post', (p) => {
    p.shade(30, 59, 18, 4);
    for (const x of [18, 24, 31]) p.ball(x, 57, 6, 4, STONE, 0.2);
    p.limb(22, 58, 22, 5, 5, 4, WOOD);
    p.ball(22, 4, 4, 4, BRASS, 0);
    p.limb(20, 9, 54, 9, 3.5, 3.5, WOOD);
    p.poly([[25, 10], [53, 10], [51, 24], [54, 42], [46, 36], [39, 44], [33, 36], [25, 40]], CLOTH[2]);
    p.poly([[39, 10], [44, 10], [46, 36], [39, 44], [37, 40]], CLOTH[1]);
    p.poly([[25, 10], [29, 10], [28, 38], [25, 40]], CLOTH[3]);
    p.ball(39, 22, 7, 7, BRASS, 0.05);
    p.poly([[39, 17], [43, 26], [35, 26]], CLOTH[1]);
  });
  item('drum', (p) => {
    p.shade(32, 56, 26, 7);
    for (let x = 11; x < 53; x++) { const u = (x - 31.5) / 21; for (let y = 24; y < 49 + Math.sqrt(Math.max(0, 1 - u * u)) * 9; y++) p.px(x, y, p.tone(CLOTH, -u * 0.8, x, y)); }
    for (let k = 0; k < 4; k++) { const x = 13 + k * 10; p.line(x, 29, x + 5, 50, '#e8d8a8', 2); p.line(x + 10, 29, x + 5, 50, '#e8d8a8', 2); }
    p.vein([[11, 49], [20, 55], [32, 57], [44, 55], [53, 49]], 5, 5, BRASS);
    p.ell(32, 25, 22, 11, '#8a5a14');
    p.ell(32, 24, 22, 10, '#dda534');
    p.ell(32, 24, 18, 7.5, '#efe2c0');
    p.ell(34, 25, 9, 3.5, '#d6c498');
    for (const [a, b] of [[[9, 6], [30, 22]], [[55, 6], [35, 23]]]) { p.line(...a, ...b, '#c49250', 3.5); p.ball(...a, 3.5, 3.5, PALEWOOD, 0); }
  });

  /* ---------- волк: сбоку, мордой влево ---------- */
  const FUR = ['#34343c', '#585862', '#82818a', '#aeaaac'];
  const FAR_FUR = ['#24242c', '#3a3a44', '#52525c'];
  const paw = (p, x, y) => { p.ball(x - 1.5, y, 4.5, 3, FUR, 0.05); p.rect(x - 5, y + 1, 1, 2, INK); p.rect(x - 2, y + 1, 1, 2, INK); };
  const ear = (p, x, y, x1, y1) => { p.poly([[x, y], [x1, y1], [x + 9, y + 1]], FUR[1]); p.poly([[x + 2, y - 1], [x1 + 1, y1 + 4], [x + 6, y]], '#a8786a'); };
  item('wolf', (p) => {
    p.shade(34, 60, 29, 4);
    for (const pts of [[[30, 42], [32, 52], [30, 59]], [[50, 42], [56, 50], [52, 59]]]) p.vein(pts, 8, 4.5, FAR_FUR);
    p.vein([[50, 34], [57, 33], [61, 40], [60, 50]], 10, 5, FUR); // хвост поленом
    p.ball(60, 50, 3, 4, ['#1c1c22', '#2e2e36'], 0.2);
    p.ball(37, 37, 18, 10.5, FUR, 0.1);
    p.ball(49, 36, 10, 11, FUR, 0.1);
    p.vein([[22, 46], [21, 53], [19, 59]], 8, 5, FUR);
    p.vein([[47, 40], [52, 49], [45, 52], [44, 59]], 10, 5, FUR);
    paw(p, 19, 59);
    paw(p, 44, 59);
    p.ball(25, 36, 11, 13, FUR, 0.22); // грудь и загривок
    p.ball(21, 42, 6, 8, ['#8a8688', '#b4aeac', '#d8d2ca'], 0.35);
    ear(p, 20, 17, 27, 3);
    ear(p, 12, 18, 13, 4);
    p.ball(19, 25, 11, 10, FUR, 0.1);
    p.limb(17, 27, 3, 31, 10, 6, FUR);
    p.limb(16, 31, 6, 34, 4, 2.5, ['#b4aeac', '#d8d2ca']);
    p.ball(3, 30, 3, 2.8, ['#0c0a0c', '#24202a'], 0);
    p.line(6, 33, 15, 33, INK, 1.2);
    p.line(10, 20, 18, 23, '#24242c', 2.5);
    p.rect(13, 23, 4, 3, '#ffd23f');
    p.rect(13, 23, 2, 3, '#7a3a0c');
  });
  item('wolf_attack', (p) => {
    p.shade(34, 60, 28, 4);
    for (const pts of [[[30, 38], [20, 48], [8, 50]], [[50, 40], [58, 48], [58, 59]]]) p.vein(pts, 8, 4.5, FAR_FUR);
    p.vein([[50, 33], [56, 23], [62, 17]], 10, 4, FUR);
    p.ball(37, 35, 18, 11, FUR, 0.1);
    p.ball(48, 39, 11, 11, FUR, 0.1);
    p.vein([[47, 42], [50, 52], [43, 54], [45, 60]], 10, 5, FUR);
    p.vein([[26, 40], [16, 50], [7, 58]], 9, 5, FUR);
    paw(p, 45, 60);
    paw(p, 7, 58);
    p.ball(26, 33, 11, 12, FUR, 0.28); // шерсть дыбом
    for (const x of [27, 34, 41]) p.poly([[x - 4, 25], [x + 2, 17], [x + 5, 27]], FUR[1]);
    ear(p, 20, 17, 32, 8);
    ear(p, 13, 16, 18, 5);
    p.poly([[18, 27], [3, 41], [9, 46], [23, 35]], '#4a0c14'); // пасть
    p.limb(19, 24, 3, 25, 10, 6, FUR);
    p.limb(21, 35, 8, 45, 7, 4, FUR);
    p.ball(19, 23, 10, 9, FUR, 0.1);
    p.vein([[17, 33], [11, 37], [9, 41]], 3.5, 3, ['#e0607a']);
    for (const [x, y, d] of [[5, 27, 1], [10, 27, 1], [15, 28, 1], [9, 43, -1], [13, 40, -1]]) p.poly([[x - 1.8, y], [x + 1.8, y], [x, y + 5 * d]], '#fff6e0');
    p.ball(3, 23, 3, 2.8, ['#0c0a0c', '#24202a'], 0);
    p.line(11, 17, 20, 22, '#24242c', 3);
    p.rect(13, 21, 5, 3, '#ff5a2a');
    p.rect(13, 21, 2, 3, '#ffe060');
  });

  /* ---------- Гнездо ---------- */
  const STRAW = ['#4a3216', '#7d5a28', '#b08a44', '#dcbc74'];
  const WARM = ['#5a2a1c', '#9a4a26', '#d8803a', '#ffc070'];
  const warmMoss = (p, x, y, r) => {
    p.ball(x, y, r, r * 0.62, ['#2c3a1a', '#4d6a28', '#7d9c3c', '#b4cc62'], 0.3);
    for (let i = 0; i < r; i++) {
      const [a, k] = [hash(i, r, 901) * Math.PI * 2, 0.35 + hash(i, r, 902) * 0.5];
      const [u, v] = [x + Math.cos(a) * r * k, y + Math.sin(a) * r * k * 0.6];
      p.line(u, v, u, v - 4, '#8a4a24', 1.2);
      p.ball(u, v - 5, 1.9, 1.9, WARM.slice(1), 0);
    }
  };
  flat('nest_bed', (p) => {
    p.ell(33, 36, 29, 24, '#000000', 0.32);
    p.ball(32, 34, 28, 23, STRAW, 0.12);
    p.ell(32, 35, 18, 14, '#3a2612');
    p.ball(32, 37, 16, 11, ['#5f4420', '#8a672f', '#a98444'], 0.2);
    for (let i = 0; i < 90; i++) { // солома кругами
      const [a, k] = [hash(i, 0, 911) * Math.PI * 2, 19 + hash(i, 1, 911) * 8];
      const [x, y] = [32 + Math.cos(a) * k, 34 + Math.sin(a) * k * 0.82];
      const t = a + Math.PI / 2 + (hash(i, 2, 911) - 0.5) * 0.9;
      p.line(x, y, x + Math.cos(t) * 6, y + Math.sin(t) * 5, STRAW[1 + i % 3], 1);
    }
    p.ell(30, 38, 7, 4, '#6a6262', 0.55); // зола
    for (const [x, y] of [[25, 33], [39, 40], [36, 31]]) { p.ball(x, y, 2.6, 2, ['#a84a6a', '#e88aa8', '#ffc4d4'], 0); }
    for (const [x, y] of [[29, 38], [33, 37]]) p.px(x, y, '#ff9a4a');
  });
  item('moss_warm', (p) => {
    p.shade(32, 50, 24, 7);
    p.ball(32, 46, 22, 9, STONE, 0.2);
    warmMoss(p, 24, 40, 12);
    warmMoss(p, 42, 41, 11);
    warmMoss(p, 33, 34, 12);
    p.glow(33, 34, 26, '#ffb060', 0.28);
  });
  item('item_moss', (p) => {
    warmMoss(p, 22, 42, 15);
    warmMoss(p, 43, 43, 14);
    warmMoss(p, 32, 28, 16);
    p.glow(32, 34, 26, '#ffb060', 0.25);
  });
  item('nest_note', (p) => {
    p.shade(32, 57, 20, 5);
    p.ball(32, 48, 19, 11, STONE, 0.18);
    p.poly([[17, 20], [44, 14], [48, 41], [21, 46]], '#e4cf9c');
    p.poly([[44, 14], [48, 41], [44, 42], [40, 15]], '#c4a870');
    for (const [y, n] of [[23, 18], [28, 21], [33, 16], [38, 12]]) p.line(22, y + 1, 22 + n, y - 3, '#5a3a24', 1.4);
    p.vein([[39, 36], [43, 33], [42, 38]], 2, 1, ['#a8324a']);
  });
  item('nest_hoard', (p) => {
    p.shade(32, 56, 23, 6);
    p.ball(32, 48, 22, 9, STRAW, 0.2);
    p.block(18, 28, 16, 17, ['#5a6a7a', '#8a9cae', '#c4d2de']); // кружка без ручки
    p.ell(26, 28, 8, 3, '#2a3038');
    p.line(38, 46, 53, 22, '#c8ccd4', 2.6); // ложка
    p.ball(54, 19, 4.5, 6, ['#8a8f9a', '#c8ccd4', '#f4f6fa'], 0);
    p.ball(40, 45, 6, 5.5, ['#7a2430', '#c04450', '#f08088'], 0); // пуговица
    for (const [x, y] of [[38, 44], [42, 44], [38, 47], [42, 47]]) p.px(x, y, '#3a1016');
  });
  flat('steam', (p) => {
    for (const [x, y, r, a] of [[24, 46, 11, 0.46], [38, 36, 12, 0.4], [28, 24, 10, 0.32], [37, 13, 8, 0.22]]) p.glow(x, y, r * 1.4, '#ffe8d0', a);
  });

  root.CampArt.add(art);
  /* Та же кисть для соседнего модуля (camp-allies-view.js): item кладёт рисунок в art. */
  root.CampArt.pen = { art: {}, item(name, draw) { this.art[name] = make(draw); } };
})(typeof self !== 'undefined' ? self : this);
