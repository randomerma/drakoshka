/* Рисунки поверх карты: телеграфы, огонь, зараза, щиты, полоски здоровья и короткие эффекты.
 * Глобал: Fx. Только показ: что показывать, решает game.js.
 * box = { s — сторона клетки, ox, oy — начало карты, px — толщина «пикселя» } в пикселях canvas. */
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const TELEGRAPH = {
    smash: ['255,70,40', '#ff5a3c'], lightning: ['150,130,255', '#c2b4ff'],
    chain: ['255,140,40', '#ffab4a'], dragon_fire: ['255,130,190', '#ff9cc8'],
  };
  /* Щит: какая сторона клетки закрыта (0 вверх, 1 вправо, 2 вниз, 3 влево). */
  const SIDE = [[0, -1], [1, 0], [0, 1], [-1, 0]];

  // ---------- постоянные отметки ----------

  function telegraph(g, { s, ox, oy, px }, { attack, cells }, time) {
    const [rgb] = TELEGRAPH[attack] || TELEGRAPH.smash;
    const pulse = 0.5 + 0.5 * Math.sin(time / 170);
    for (const c of cells) {
      const x = ox + c.x * s;
      const y = oy + c.y * s;
      g.fillStyle = 'rgba(' + rgb + ',' + (0.5 + pulse * 0.25) + ')';
      g.fillRect(x, y, s, s);
      g.save();
      g.beginPath();
      g.rect(x, y, s, s);
      g.clip();
      g.strokeStyle = 'rgba(' + rgb + ',.9)';
      g.lineWidth = px * 1.5;
      g.beginPath();
      for (let k = -s; k < s; k += s / 3) { g.moveTo(x + k, y + s); g.lineTo(x + k + s, y); }
      g.stroke();
      g.restore();
    }
  }
  /* Рамка и счёт ходов — поверх фигур и темноты. */
  function countdown(g, { s, ox, oy, px }, { attack, cells, in: left }) {
    const line = (TELEGRAPH[attack] || TELEGRAPH.smash)[1];
    for (const c of cells) {
      frame(g, ox + c.x * s + px, oy + c.y * s + px, s - px * 2, px * 1.5, line);
      label(g, String(left), ox + (c.x + 0.83) * s, oy + (c.y + 0.22) * s, s * 0.34, line);
    }
  }

  function frame(g, x, y, size, w, color) {
    g.fillStyle = color;
    g.fillRect(x, y, size, w);
    g.fillRect(x, y + size - w, size, w);
    g.fillRect(x, y, w, size);
    g.fillRect(x + size - w, y, w, size);
  }

  function fire(g, { s, ox, oy }, c, time) {
    const u = s / 16;
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    const tongue = (cx, base, h, w, phase) => {
      const k = time ? Math.round(Math.sin(time / 90 + phase + c.x * 2 + c.y * 5) * 1.5) : 0;
      const put = (color, dx, dy, ww, hh) => { g.fillStyle = color; g.fillRect(x + (cx + dx) * u, y + (base - dy) * u, ww * u, hh * u); };
      put('#d9481a', -w, h * 0.55 + k * 0.3, w * 2, h * 0.55 + k * 0.3);
      put('#f58a24', -w * 0.6, h * 0.8 + k * 0.6, w * 1.2, h * 0.75 + k * 0.6);
      put('#ffc94d', -w * 0.3, h + k, w * 0.6, h * 0.8 + k);
      put('#fff0a8', -w * 0.25, h * 0.35, w * 0.5, h * 0.35);
    };
    g.fillStyle = 'rgba(255,110,20,.25)';
    g.fillRect(x, y, s, s);
    tongue(4, 13, 7, 3, 0);
    tongue(11.5, 12, 8, 3, 2);
    tongue(8, 15, 11, 3.5, 4);
  }

  function infection(g, { s, ox, oy }, c, time) {
    const u = s / 16;
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    g.fillStyle = 'rgba(120,40,140,.5)';
    g.fillRect(x, y, s, s);
    for (let i = 0; i < 6; i++) {
      const bx = (c.x * 7 + i * 5) % 14 + 1;
      const by = (c.y * 11 + i * 7) % 14 + 1;
      const r = 1 + (i % 3) * 0.6 + (time ? 0.4 * Math.sin(time / 260 + i * 1.7) : 0);
      g.fillStyle = i % 2 ? '#9bdc4a' : '#c25ad0';
      g.fillRect(x + (bx - r) * u, y + (by - r) * u, r * 2 * u, r * 2 * u);
    }
  }

  function shield(g, { s, ox, oy, px }, e) {
    const [dx, dy] = SIDE[e.facing];
    const x = ox + (e.x + (e.dx || 0)) * s;
    const y = oy + (e.y + (e.dy || 0)) * s;
    const long = s * 0.86;
    const thick = s * 0.15;
    const cx = x + s / 2 + dx * (s / 2 - thick * 0.45);
    const cy = y + s / 2 + dy * (s / 2 - thick * 0.45);
    const w = dx ? thick : long;
    const h = dx ? long : thick;
    g.fillStyle = '#0d0a0d';
    g.fillRect(cx - w / 2 - px, cy - h / 2 - px, w + px * 2, h + px * 2);
    g.fillStyle = '#a9b9cc';
    g.fillRect(cx - w / 2, cy - h / 2, w, h);
    g.fillStyle = '#e8f0f8';
    g.fillRect(cx - w / 2, cy - h / 2, dx ? w / 3 : w, dx ? h : h / 3);
    g.fillStyle = '#e0b04c';
    const boss = thick * 1.15;
    g.fillRect(cx - boss / 2, cy - boss / 2, boss, boss);
  }

  function health(g, { s, ox, oy, px }, e) {
    const w = Math.round(s * 0.8);
    const h = Math.max(3, px * 2);
    const x = Math.round(ox + (e.x + (e.dx || 0)) * s + s * 0.1);
    const y = Math.round(oy + (e.y + (e.dy || 0) + (e.facing === 2 && e.type === 'shieldbearer' ? 0.8 : 1)) * s - h - px); // под щитом места нет
    g.fillStyle = '#0d0a0d';
    g.fillRect(x - px, y - px, w + px * 2, h + px * 2);
    g.fillStyle = '#4a1a1c';
    g.fillRect(x, y, w, h);
    g.fillStyle = '#e2523f';
    g.fillRect(x, y, Math.max(px, Math.round(w * e.hp / e.maxHp)), h);
  }

  /* Знак над головой: «z», «?», «!». */
  const badge = (g, { s, ox, oy }, e, text, color) =>
    label(g, text, ox + (e.x + (e.dx || 0) + 0.86) * s, oy + (e.y + (e.dy || 0) + 0.06) * s, s * 0.4, color);

  /* Сбит с толку: звёздочки кружат над головой. */
  function stars(g, { s, ox, oy, px }, e, time) {
    const x = ox + (e.x + (e.dx || 0) + 0.5) * s;
    const y = oy + (e.y + (e.dy || 0) + 0.02) * s;
    const u = px * 1.1;
    for (let i = 0; i < 3; i++) {
      const a = time / 260 + i * TAU / 3;
      const cx = Math.round(x + Math.cos(a) * s * 0.3);
      const cy = Math.round(y + Math.sin(a) * s * 0.1);
      for (const [r, color] of [[u + px, '#0d0a0d'], [u, '#ffe27a']]) {
        g.fillStyle = color;
        g.fillRect(cx - r * 1.5, cy - r * 0.5, r * 3, r);
        g.fillRect(cx - r * 0.5, cy - r * 1.5, r, r * 3);
      }
    }
  }

  function label(g, text, x, y, size, color) {
    g.font = '700 ' + Math.round(size) + 'px Consolas, "Courier New", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, size * 0.24);
    g.strokeStyle = '#0d0a0d';
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  }

  /* Клетка, на которой держат палец: рамка заполняется по кругу. */
  function hold(g, { s, ox, oy, px }, c, part, color = '#ffd27a') {
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    g.fillStyle = 'rgba(255,190,90,' + 0.32 * part + ')';
    g.fillRect(x, y, s, s);
    g.strokeStyle = color;
    g.lineWidth = px * 2.5;
    g.beginPath();
    g.arc(x + s / 2, y + s / 2, s * 0.62, -TAU / 4, -TAU / 4 + TAU * part);
    g.stroke();
  }
  function choice(g, { s, ox, oy, px }, c, time) {
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    g.fillStyle = 'rgba(240,160,75,' + (0.2 + 0.1 * Math.sin(time / 200)) + ')';
    g.fillRect(x, y, s, s);
    frame(g, x + px, y + px, s - px * 2, px * 1.5, '#f0a04b');
  }

  /* Враг, до которого достаёт выстрел или копьё: уголки прицела. */
  function aim(g, { s, ox, oy, px }, e) {
    const x = Math.round(ox + (e.x + (e.dx || 0)) * s);
    const y = Math.round(oy + (e.y + (e.dy || 0)) * s);
    const len = Math.round(s * 0.22);
    for (const [w, color] of [[px * 2, '#0d0a0d'], [px, '#ffd27a']]) {
      g.fillStyle = color;
      for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        g.fillRect(cx ? x + s - len : x, cy ? y + s - w : y, len, w);
        g.fillRect(cx ? x + s - w : x, cy ? y + s - len : y, w, len);
      }
    }
  }

  /* Враг виден герою, но не помещается на экран: стрелка у края. */
  function pointerAt({ s, ox, oy }, e, width, height) {
    const x = ox + (e.x + 0.5) * s;
    const y = oy + (e.y + 0.5) * s;
    if (x > 0 && y > 0 && x < width && y < height) return null;
    const r = s * 0.24;
    return { x, y, r, px: Math.min(width - r * 1.6, Math.max(r * 1.6, x)), py: Math.min(height - r * 1.6, Math.max(r * 1.6, y)) };
  }
  function pointer(g, box, e, width, height, color = '#ff5a3c') {
    const at = pointerAt(box, e, width, height);
    if (!at) return;
    const { x, y, r, px, py } = at;
    g.save();
    g.translate(px, py);
    g.rotate(Math.atan2(y - py, x - px));
    g.beginPath();
    g.moveTo(r * 1.2, 0);
    g.lineTo(-r * 0.8, -r);
    g.lineTo(-r * 0.8, r);
    g.closePath();
    g.lineWidth = r * 0.45;
    g.strokeStyle = '#0d0a0d';
    g.stroke();
    g.fillStyle = color;
    g.fill();
    g.restore();
  }

  // ---------- короткие эффекты: { life, draw(g, box, t) }, t от 0 до 1 ----------

  const center = (box, p) => [box.ox + (p.x + 0.5) * box.s, box.oy + (p.y + 0.5) * box.s];

  const text = (p, value, color, size = 0.46) => ({
    life: 950,
    draw(g, box, t) {
      const [x, y] = center(box, p);
      g.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
      label(g, value, x, y - box.s * (0.35 + 0.75 * Math.sqrt(t)), box.s * size, color);
    },
  });
  const ring = (p, radius, color, life = 650) => ({
    life,
    draw(g, box, t) {
      const [x, y] = center(box, p);
      g.globalAlpha = (1 - t) * 0.5;
      g.strokeStyle = color;
      g.lineWidth = box.px * 1.5;
      g.beginPath();
      g.arc(x, y, Math.max(1, radius * box.s * Math.sqrt(t)), 0, TAU);
      g.stroke();
    },
  });
  const burst = (p, colors, count = 14, reach = 0.9, life = 480) => {
    const bits = Array.from({ length: count }, (_, i) => {
      const a = i / count * TAU + Math.random() * 0.5;
      const v = reach * (0.4 + Math.random() * 0.6);
      return [Math.cos(a) * v, Math.sin(a) * v - 0.25, 1 + Math.random() * 1.6, colors[i % colors.length]];
    });
    return {
      life,
      draw(g, box, t) {
        const [x, y] = center(box, p);
        g.globalAlpha = 1 - t * t;
        for (const [dx, dy, r, color] of bits) {
          const k = Math.sqrt(t);
          const size = box.px * r * 1.4;
          g.fillStyle = color;
          g.fillRect(x + dx * k * box.s - size / 2, y + (dy * k + t * t * 0.5) * box.s - size / 2, size, size);
        }
      },
    };
  };
  const slash = (from, to, color = '#ffffff') => ({
    life: 200,
    draw(g, box, t) {
      const [x, y] = center(box, to);
      const a = Math.atan2(to.y - from.y, to.x - from.x);
      g.globalAlpha = 1 - t;
      g.strokeStyle = color;
      g.lineWidth = box.px * 3 * (1 - t * 0.6);
      g.beginPath();
      g.arc(x - Math.cos(a) * box.s * 0.5, y - Math.sin(a) * box.s * 0.5, box.s * 0.62, a - 1.1 + t * 0.9, a - 0.3 + t * 1.4);
      g.stroke();
    },
  });
  /* Монеты взлетают с места находки к герою. */
  const coins = (from, to, count, life = 520) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const [x1, y1] = center(box, to);
      const n = Math.min(8, 2 + Math.floor(count / 4));
      for (let i = 0; i < n; i++) {
        const k = Math.min(1, Math.max(0, t * 1.5 - i / n * 0.5));
        if (k >= 1) continue;
        const size = box.px * 2.6;
        const x = x0 + (x1 - x0) * k * k + Math.sin(i * 2.4) * box.s * 0.3 * (1 - k);
        const y = y0 + (y1 - y0) * k * k - Math.sin(k * Math.PI) * box.s * 0.55;
        g.fillStyle = '#5c3a10';
        g.fillRect(x - size / 2 - 1, y - size / 2 - 1, size + 2, size + 2);
        g.fillStyle = i % 2 ? '#f0cd6a' : '#ffe49a';
        g.fillRect(x - size / 2, y - size / 2, size, size);
      }
    },
  });
  const arrow = (from, to, life) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const [x1, y1] = center(box, to);
      const len = box.s * 0.5;
      g.translate(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      g.rotate(Math.atan2(y1 - y0, x1 - x0));
      g.fillStyle = '#0d0a0d';
      g.fillRect(-len - box.px, -box.px * 1.6, len + box.px * 2, box.px * 3.2);
      g.fillStyle = '#d9b27a';
      g.fillRect(-len, -box.px * 0.6, len, box.px * 1.2);
      g.fillStyle = '#f2f4f6';
      g.fillRect(-box.px * 2, -box.px * 1.2, box.px * 3, box.px * 2.4);
      g.fillStyle = '#c8434f';
      g.fillRect(-len, -box.px * 1.4, box.px * 2, box.px * 2.8);
    },
  });
  const bolt = (p, color = '#d9d0ff') => {
    const zig = Array.from({ length: 7 }, () => Math.random() - 0.5);
    return {
      life: 380,
      draw(g, box, t) {
        const [x, y] = center(box, p);
        g.globalAlpha = Math.floor(t * 8) % 2 ? 0.35 : 1 - t * 0.5;
        g.lineJoin = 'miter';
        for (const [w, c] of [[box.px * 4, '#7a5cff'], [box.px * 1.6, color]]) {
          g.strokeStyle = c;
          g.lineWidth = w;
          g.beginPath();
          zig.forEach((z, i) => g.lineTo(x + (i === 6 ? 0 : z * box.s * 0.55), y - box.s * 2.2 * (1 - i / 6) + box.s * 0.2));
          g.stroke();
        }
      },
    };
  };
  const chain = (from, to, life = 420) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const [x1, y1] = center(box, to);
      const k = Math.min(1, t * 3);
      const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / (box.s * 0.2)));
      g.globalAlpha = t > 0.75 ? (1 - t) * 4 : 1;
      for (let i = 0; i <= n * k; i++) {
        const size = box.px * (i % 2 ? 2 : 3);
        g.fillStyle = i % 2 ? '#6f6a72' : '#c9c4c9';
        g.fillRect(x0 + (x1 - x0) * i / n - size / 2, y0 + (y1 - y0) * i / n - size / 2, size, size);
      }
    },
  });
  const flash = (cells, color, life = 320) => ({
    life,
    draw(g, box, t) {
      g.globalAlpha = (1 - t) * 0.75;
      g.fillStyle = color;
      for (const c of cells) g.fillRect(box.ox + c.x * box.s, box.oy + c.y * box.s, box.s, box.s);
    },
  });

  root.Fx = {
    telegraph, countdown, fire, infection, shield, health, badge, stars, hold, choice, aim, pointer, pointerAt,
    text, ring, burst, slash, coins, arrow, bolt, chain, flash,
  };
})(window);
