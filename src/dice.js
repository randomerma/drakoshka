/* Визуализация бросков кубиков. Ничего не бросает: показывает переданные числа.
 *
 * Dice.create(container, options?) → { play(rollEvent) → Promise, skip(), setSpeed('normal'|'fast'|'brief'|'off'), hide(), landed, destroy() }
 * Окно одно: следующий бросок приходит на смену прежнему. brief — второй и следующие удары хода; landed — когда встал последний свой кубик.
 * options.room() — сколько пикселей высоты есть под окно: кубик становится меньше, а совсем в тесноте — слева от слов.
 * options.isOwn(ev) → true для броска игрока; по умолчанию ev.side === 'hero' или ev.who — «hero»/«Герой»/«Вы».
 * Где стоит окно, решает container: карточка занимает его по ширине.
 */
(function (root) {
  'use strict';

  const GRID = 48;      // пиксельное поле одного кубика
  const RADIUS = 21;
  const OWN = { tumble: 900, hold: 500, linger: 1800, size: 96 };
  const FOE = { tumble: 450, hold: 300, linger: 1200, size: 62 };
  const PACE = { fast: .5, brief: .34 }; // доля обычного времени
  const TIGHT = 44;     // меньше кубик не бывает: дальше он встаёт слева от слов
  const OWN_NAMES = /^(hero|player|you|герой|вы|ты)$/i;

  const PURPOSES = { attack: 'атака', damage: 'урон', save: 'спасбросок', saving_throw: 'спасбросок',
    check: 'проверка', initiative: 'инициатива', heal: 'лечение', healing: 'лечение', dodge: 'увёртка' };
  const MINUS = { far: 'далеко', close: 'враг вплотную', smoke: 'дым', scared: 'страх', spores: 'споры', staggered: 'сбит с толку' };
  const PLUS = { marked: 'цель помечена', open: 'враг открыт' };
  const OUTCOMES = { crit: 'критический удар!', hit: 'попал', miss: 'промах', success: 'успех', fail: 'провал' };

  /* Силуэты в координатах -1..1: points — вершины, faces — [номера вершин, яркость], at — место числа. */
  const SHAPES = {
    d20: {
      points: [[0, -1], [.9, -.5], [.9, .5], [0, 1], [-.9, .5], [-.9, -.5], [0, -.66], [.62, .36], [-.62, .36]],
      faces: [[[6, 7, 8], 1], [[6, 0, 1], .82], [[6, 1, 7], .66], [[7, 1, 2], .5], [[7, 2, 3], .38],
        [[8, 7, 3], .56], [[8, 3, 4], .34], [[8, 4, 5], .7], [[6, 8, 5], .86], [[6, 5, 0], .96]],
      at: [0, .02],
    },
    d12: {
      points: [[0, -1], [.59, -.81], [.95, -.31], [.95, .31], [.59, .81], [0, 1], [-.59, .81], [-.95, .31], [-.95, -.31], [-.59, -.81],
        [0, -.62], [.59, -.19], [.36, .5], [-.36, .5], [-.59, -.19]],
      faces: [[[10, 11, 12, 13, 14], 1], [[10, 0, 1, 2, 11], .72], [[11, 2, 3, 4, 12], .48], [[12, 4, 5, 6, 13], .36],
        [[13, 6, 7, 8, 14], .56], [[14, 8, 9, 0, 10], .88]],
      at: [0, .02],
    },
    d10: {
      points: [[0, -1], [.98, -.06], [0, 1], [-.98, -.06], [.6, .24], [0, .52], [-.6, .24]],
      faces: [[[0, 4, 5, 6], 1], [[0, 3, 6], .76], [[0, 1, 4], .58], [[3, 6, 5, 2], .48], [[4, 1, 2, 5], .34]],
      at: [0, -.07],
    },
    d8: {
      points: [[0, -1], [.9, .2], [0, 1], [-.9, .2]],
      faces: [[[0, 1, 3], 1], [[3, 1, 2], .46]],
      at: [0, -.19],
    },
    d6: {
      points: [[-.86, -.48], [.48, -.48], [.48, .86], [-.86, .86], [-.48, -.86], [.86, -.86], [.86, .48]],
      faces: [[[0, 1, 2, 3], 1], [[0, 4, 5, 1], .74], [[1, 5, 6, 2], .46]],
      at: [-.19, .19],
    },
    d4: {
      points: [[-.12, -1], [-1, .76], [.56, .76], [1, .44]],
      faces: [[[0, 2, 1], 1], [[0, 3, 2], .48]],
      at: [-.19, .25],
    },
  };

  const PALETTES = {
    own: { face: [176, 112, 52], edge: '#f6c27a', line: '#1d0f07', text: '#fff6e4', shadow: '#2a1306' },
    foe: { face: [132, 40, 52], edge: '#d86a70', line: '#17060a', text: '#ffe4e0', shadow: '#26070c' },
    crit: { face: [222, 168, 38], edge: '#fff2ae', line: '#3a2400', text: '#ffffff', shadow: '#5a3700' },
    botch: { face: [86, 78, 98], edge: '#8d83a0', line: '#09070d', text: '#ff6b5e', shadow: '#1a0306' },
  };

  const FONT = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001',
    '111100111001111', '111100111101111', '111001010010010', '111101111101111', '111101111001111'];

  const CRACK = [[30, 4], [28, 9], [32, 13], [29, 17], [34, 22], [33, 26], [37, 30], [36, 35]];

  const CSS = `
.rdc-root{font:14px/1.3 "Segoe UI",Roboto,system-ui,sans-serif;pointer-events:none}
.rdc-card{display:none;box-sizing:border-box;width:100%;text-align:center;border:2px solid;border-radius:4px;box-shadow:0 0 0 2px #000,0 8px 24px rgba(0,0,0,.7)}
.rdc-card.rdc-on{display:block}
.rdc-own{padding:8px 10px 10px;background:rgba(21,15,12,.95);border-color:#a8672c;color:#f1e3cd}
.rdc-foe{padding:4px 8px 6px;background:rgba(22,9,14,.95);border-color:#8c2f3c;color:#f0d2d2;font-size:12px}
.rdc-card.rdc-on.rdc-tight{display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 10px;align-items:center;padding:3px 8px 4px;text-align:left}
.rdc-tight .rdc-dice{grid-row:1/3;max-width:140px}
.rdc-card.rdc-tight .rdc-line{min-height:0;flex-flow:row wrap;justify-content:flex-start;align-items:baseline;gap:0 8px}
.rdc-card.rdc-tight .rdc-sum{font-size:15px}
.rdc-card.rdc-tight .rdc-word{font-size:12px;letter-spacing:.04em}
.rdc-head{color:#b9a595;font-size:12px;letter-spacing:.03em;line-height:1.35;overflow:hidden;white-space:pre;text-overflow:ellipsis}
.rdc-foe .rdc-head{color:#d59a9e}
.rdc-dice{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:0 2px}
.rdc-dice canvas{position:static;inset:auto;flex:none;touch-action:auto;cursor:default;display:block;image-rendering:pixelated;filter:drop-shadow(0 4px 0 rgba(0,0,0,.45))}
.rdc-dice canvas.rdc-dim{opacity:.38}
.rdc-line{min-height:40px;display:flex;flex-direction:column;justify-content:center;font-variant-numeric:tabular-nums}
.rdc-sum{font-size:18px;font-weight:700}
.rdc-foe .rdc-line{min-height:32px}
.rdc-foe .rdc-sum{font-size:14px}
.rdc-word{font:700 13px/1.2 Consolas,"Courier New",monospace;letter-spacing:.12em;text-transform:uppercase;color:#b9a595}
.rdc-good .rdc-word{color:#9fd67a}
.rdc-bad .rdc-word{color:#e08a7c}
.rdc-card.rdc-crit{border-color:#ffd54a;box-shadow:0 0 0 2px #000,0 0 22px 4px rgba(255,196,50,.55);
  background:radial-gradient(ellipse at 50% 45%,rgba(120,82,8,.97),rgba(30,19,5,.96) 72%)}
.rdc-crit .rdc-word{color:#ffe27a;font-size:17px;text-shadow:2px 2px 0 #5a3000}
.rdc-crit .rdc-dice canvas{filter:drop-shadow(0 0 7px #ffc83c)}
.rdc-card.rdc-botch{border-color:#c9342c;box-shadow:0 0 0 2px #000,0 0 20px 3px rgba(190,30,25,.5);
  background:radial-gradient(ellipse at 50% 45%,rgba(62,10,14,.97),rgba(12,8,12,.97) 72%)}
.rdc-botch .rdc-word{color:#ff6b5e;font-size:17px;text-shadow:2px 2px 0 #2a0000}
.rdc-foe.rdc-crit .rdc-word,.rdc-foe.rdc-botch .rdc-word{font-size:13px}
.rdc-crit .rdc-dice{animation:rdc-pop .35s steps(5) 1}
.rdc-botch .rdc-dice{animation:rdc-shake .4s steps(8) 1}
@keyframes rdc-pop{40%{transform:scale(1.18)}}
@keyframes rdc-shake{20%,60%{transform:translateX(-5px)}40%,80%{transform:translateX(5px)}}
@media (prefers-reduced-motion:reduce){.rdc-crit .rdc-dice,.rdc-botch .rdc-dice{animation:none}}
`;

  let styleNode = null;
  let instances = 0;

  /* poly — вершины подряд: x, y, x, y… */
  function inside(x, y, poly) {
    let hit = false;
    for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
      const ay = poly[i + 1];
      const by = poly[j + 1];
      if ((ay > y) !== (by > y) && x < (poly[j] - poly[i]) * (y - ay) / (by - ay) + poly[i]) hit = !hit;
    }
    return hit;
  }
  /* Кубик крутится каждый кадр: грани и дальность вершин считаем один раз. */
  const solids = new Map();
  function solidOf(shape) {
    if (!solids.has(shape)) {
      solids.set(shape, {
        polys: shape.faces.map(([ids]) => Float64Array.from(ids.flatMap((i) => shape.points[i]))),
        reach: Math.max(...shape.points.map(([x, y]) => x * x + y * y)) + 1e-6,
      });
    }
    return solids.get(shape);
  }
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

  /* Пиксельный кубик: каждая точка поля относится к грани, границы граней — рёбра. */
  function drawDie(canvas, die, value, palette, angle, cracked) {
    const shape = SHAPES[die] || SHAPES.d20;
    const g = canvas.getContext('2d');
    const half = GRID / 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const { polys, reach } = solidOf(shape);
    const map = new Int8Array(GRID * GRID).fill(-1);
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const dx = (x + .5 - half) / RADIUS;
        const dy = (y + .5 - half) / RADIUS;
        if (dx * dx + dy * dy > reach) continue;
        const u = dx * cos + dy * sin;
        const v = dy * cos - dx * sin;
        for (let f = 0; f < polys.length; f++) {
          if (inside(u, v, polys[f])) { map[y * GRID + x] = f; break; }
        }
      }
    }
    const at = (x, y) => (x < 0 || y < 0 || x >= GRID || y >= GRID ? -1 : map[y * GRID + x]);
    const image = g.createImageData(GRID, GRID);
    const [line, rib] = [rgb(palette.line), rgb(palette.edge)];
    const tones = shape.faces.map(([, k]) => [k, k * .82].map((m) => palette.face.map((c) => Math.round(c * m))));
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const f = at(x, y);
        if (f < 0) continue;
        const outline = at(x - 1, y) < 0 || at(x + 1, y) < 0 || at(x, y - 1) < 0 || at(x, y + 1) < 0;
        const edge = at(x + 1, y) !== f || at(x, y + 1) !== f;
        // редкий крап — шероховатый камень
        const color = outline ? line : edge ? rib : tones[f][(x * 7 + y * 13) % 17 === 0 ? 1 : 0];
        const q = (y * GRID + x) * 4;
        image.data[q] = color[0];
        image.data[q + 1] = color[1];
        image.data[q + 2] = color[2];
        image.data[q + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
    const [ax, ay] = shape.at;
    drawNumber(g, value, Math.round(half + (ax * cos - ay * sin) * RADIUS),
      Math.round(half + (ax * sin + ay * cos) * RADIUS), palette);
    if (cracked) {
      g.fillStyle = '#000';
      for (let i = 1; i < CRACK.length; i++) {
        const [x0, y0] = CRACK[i - 1];
        const [x1, y1] = CRACK[i];
        for (let t = 0; t <= 1; t += .2) g.fillRect(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), 1, 1);
      }
    }
    canvas.dataset.value = String(value);
  }

  function drawNumber(g, value, cx, cy, palette) {
    const text = String(value);
    const k = 2;
    const left = cx - Math.floor((text.length * 4 - 1) * k / 2);
    const top = cy - 5;
    // сначала тёмная обводка, потом сами цифры
    for (const [color, offsets] of [[palette.shadow, [[-1, 0], [1, 0], [0, -1], [0, 1], [2, 2]]], [palette.text, [[0, 0]]]]) {
      g.fillStyle = color;
      for (const [ox, oy] of offsets) {
        [...text].forEach((ch, n) => {
          const glyph = FONT[ch];
          if (!glyph) return;
          for (let i = 0; i < 15; i++) {
            if (glyph[i] === '1') g.fillRect(left + n * 4 * k + (i % 3) * k + ox, top + Math.floor(i / 3) * k + oy, k, k);
          }
        });
      }
    }
  }

  /* Всё, что нужно знать о событии до показа. */
  function describe(ev) {
    const die = SHAPES[ev.die] ? ev.die : 'd20';
    const rolls = Array.isArray(ev.rolls) ? ev.rolls.slice() : [];
    const bonus = Number(ev.bonus) || 0;
    const hasVs = ev.vs !== undefined && ev.vs !== null;
    // d20 с двумя кубиками — преимущество/помеха: в счёт идёт один
    let kept = -1;
    if (die === 'd20' && rolls.length > 1) kept = rolls.findIndex((r) => r + bonus === ev.total);
    const natural = die === 'd20' ? (kept >= 0 ? rolls[kept] : rolls.length === 1 ? rolls[0] : null) : null;
    const crit = ev.outcome === 'crit' || (natural === 20 && ev.outcome !== 'miss' && ev.outcome !== 'fail');
    const botch = !crit && natural === 1;

    const used = kept >= 0 ? [rolls[kept]] : rolls;
    const computed = used.reduce((a, b) => a + b, 0) + bonus;
    let sum = used.join(' + ');
    if (bonus) sum += (bonus > 0 ? ' + ' : ' − ') + Math.abs(bonus);
    if (!used.length) sum = String(ev.total);
    else if (computed !== ev.total) sum += ' → ' + ev.total; // например, урон не меньше 1
    else if (used.length > 1 || bonus) sum += ' = ' + ev.total;

    if (hasVs) sum += ' против ' + ev.vs;
    else if (/damage|dmg|урон/i.test(ev.purpose || '')) sum += '\u00a0урона';
    else if (/heal|леч/i.test(ev.purpose || '')) sum += '\u00a0лечения';
    else if (!/[=→]/.test(sum)) sum = 'итого ' + sum;

    let word = ev.outcome ? OUTCOMES[ev.outcome] || String(ev.outcome) : '';
    if (crit) word = natural === 20 ? 'натуральная 20 — ' + (ev.purpose === 'attack' ? 'крит!' : 'успех!') : 'критический удар!';
    if (ev.purpose === 'dodge') word = ev.outcome === 'success' ? 'увернулся' : 'не увернулся';
    if (botch) word = 'натуральная 1' + (word ? ' — ' + word : '');

    const purpose = PURPOSES[ev.purpose] || ev.purpose || '';
    const head = [ev.who, ev.target === ev.who ? '' : ev.target].filter(Boolean).join(' → ') + (purpose ? ' · ' + purpose : '');
    /* Почему кубиков два: причины помехи и преимущества прямо в шапке. */
    const say = (codes, words) => (codes || []).map((c) => words[c]).filter(Boolean).join(', ');
    const minus = say(ev.minus, MINUS);
    const plus = say(ev.plus, PLUS);
    const lean = (ev.plus || []).length - (ev.minus || []).length;
    const why = minus && lean < 0 ? 'помеха: ' + minus : plus && lean > 0 ? 'преимущество: ' + plus : minus && plus ? minus + ', но ' + plus : '';
    const tone = ev.outcome === 'hit' || ev.outcome === 'success' ? 'rdc-good'
      : ev.outcome === 'miss' || ev.outcome === 'fail' ? 'rdc-bad' : '';
    return { die, rolls, kept, crit, botch, sum, word, head: head + (why ? '\n' + why : ''), tone };
  }

  function create(container, options = {}) {
    const doc = container.ownerDocument;
    const calm = root.matchMedia('(prefers-reduced-motion: reduce)');
    const isOwn = options.isOwn ||
      ((ev) => ev.side === 'hero' || OWN_NAMES.test(String(ev.who || '').trim()));

    if (!styleNode) {
      styleNode = doc.createElement('style');
      styleNode.textContent = CSS;
      doc.head.append(styleNode);
    }
    instances++;

    const el = (tag, cls, parent) => {
      const node = doc.createElement(tag);
      node.className = cls;
      parent.append(node);
      return node;
    };
    const layer = el('div', 'rdc-root', container);
    const card = el('div', 'rdc-card', layer);
    card.setAttribute('role', 'status');
    const box = { card, head: el('div', 'rdc-head', card), dice: el('div', 'rdc-dice', card), line: el('div', 'rdc-line', card), linger: 0 };
    Object.assign(box, { sum: el('div', 'rdc-sum', box.line), word: el('div', 'rdc-word', box.line) });

    const queue = [];
    let now = null;   // { job, side, info, canvases, time, phase: 'tumble' | 'hold' }
    let landed = -1e9;
    let timer = 0;
    let raf = 0;
    let speed = 'normal';
    let dead = false;

    const paint = (run, i, value, angle, final) => {
      const { info } = run;
      const special = final && i === (info.kept >= 0 ? info.kept : 0) && (info.crit || info.botch);
      const allCrit = final && info.crit && info.die !== 'd20';
      const palette = PALETTES[special || allCrit ? (info.crit ? 'crit' : 'botch') : run.side];
      drawDie(run.canvases[i], info.die, value, palette, angle, special && info.botch);
    };

    function start() {
      if (dead || now || !queue.length) return;
      const job = queue.shift();
      const info = describe(job.ev);
      const side = isOwn(job.ev) ? 'own' : 'foe';
      const time = side === 'own' ? OWN : FOE;
      clearTimeout(box.linger);

      box.card.className = 'rdc-card rdc-' + side + ' rdc-on';
      box.card.dataset.state = 'tumble';
      box.head.textContent = info.head;
      box.sum.textContent = '';
      box.word.textContent = '';
      box.dice.textContent = '';
      const n = info.rolls.length;
      const room = (options.room ? options.room() : 1e3) - (side === 'own' ? 62 : 46) - info.head.split('\n').length * 17;
      const tight = room < TIGHT;
      const width = tight ? 140 : Math.max(200, box.card.clientWidth - 24);
      const size = Math.min(tight ? TIGHT : room, time.size, Math.max(tight ? 26 : 34, Math.floor(width / Math.min(Math.max(n, 1), 8)) - 2));
      box.card.classList.toggle('rdc-tight', tight);
      const canvases = info.rolls.map(() => {
        const c = el('canvas', '', box.dice);
        c.width = c.height = GRID;
        c.style.width = c.style.height = size + 'px';
        return c;
      });
      now = { job, side, info, canvases, time, phase: 'tumble' };
      doc.addEventListener('pointerdown', onTap, true);

      if (speed === 'off') return reveal(0);
      if (calm.matches) return reveal(time.hold + time.tumble / 2);
      const duration = time.tumble * (PACE[speed] || 1);
      tumble(now, duration);
      // таймер, а не rAF, решает, когда всё: в скрытой вкладке кадров нет
      timer = setTimeout(() => reveal(time.hold * (PACE[speed] || 1)), duration);
    }

    function tumble(run, duration) {
      const begin = performance.now();
      const sides = Number(run.info.die.slice(1));
      let lastSwap = -1;
      let shown = [];
      const frame = () => {
        if (now !== run || run.phase !== 'tumble') return;
        const t = Math.min(1, Math.max(0, (performance.now() - begin) / duration));
        const left = Math.pow(1 - t, 2);
        const swap = Math.floor(t * t * -6 + t * 16); // грани мелькают всё реже
        if (swap !== lastSwap) {
          lastSwap = swap;
          shown = run.canvases.map((_, i) => 1 + ((shown[i] || 0) + Math.floor(Math.random() * (sides - 1))) % sides);
        }
        run.canvases.forEach((c, i) => {
          const dir = i % 2 ? -1 : 1;
          const done = t > .82;
          paint(run, i, done ? run.info.rolls[i] : shown[i], dir * left * Math.PI * 4, false);
          const hop = Math.abs(Math.sin(t * Math.PI * 3)) * (1 - t) * 8;
          c.style.transform = 'translate(' + Math.round(-left * 36) + 'px,' + -Math.round(hop) + 'px)';
        });
        raf = requestAnimationFrame(frame);
      };
      frame();
    }

    /* Кубики встали на переданные числа; hold — сколько держать до следующего броска. */
    function reveal(hold) {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      const run = now;
      run.phase = 'hold';
      const { info } = run;
      if (run.side === 'own') landed = performance.now();
      run.canvases.forEach((c, i) => {
        c.style.transform = '';
        c.classList.toggle('rdc-dim', info.kept >= 0 && i !== info.kept);
        paint(run, i, info.rolls[i], 0, true);
      });
      box.sum.textContent = info.sum;
      box.word.textContent = info.word;
      for (const cls of [info.crit ? 'rdc-crit' : info.botch ? 'rdc-botch' : '', info.tone]) {
        if (cls) box.card.classList.add(cls);
      }
      box.card.dataset.state = 'result';
      timer = setTimeout(finish, hold);
    }

    function finish() {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      const { job, time } = now;
      now = null;
      doc.removeEventListener('pointerdown', onTap, true);
      box.linger = setTimeout(() => box.card.classList.remove('rdc-on'), time.linger);
      job.resolve(job.ev);
      start();
    }

    /* Первый вызов — сразу к результату (и коротко показать его), второй — закончить. */
    function skip() {
      if (!now) return;
      if (now.phase === 'tumble') reveal(250);
      else finish();
    }

    // Только слушаем: событие идёт дальше к карте и кнопкам.
    function onTap() { skip(); }

    return {
      play(ev) {
        if (dead || !ev) return Promise.resolve(ev);
        return new Promise((resolve) => {
          queue.push({ ev, resolve });
          start();
        });
      },
      skip,
      get landed() { return landed; },
      /* Убрать окно, которое уже отыграло и просто догорает на экране. */
      hide() { if (!now) { clearTimeout(box.linger); box.card.classList.remove('rdc-on'); } },
      setSpeed(value) {
        if (value === 'normal' || value === 'fast' || value === 'brief' || value === 'off') speed = value;
      },
      destroy() {
        if (dead) return;
        dead = true;
        clearTimeout(timer);
        cancelAnimationFrame(raf);
        clearTimeout(box.linger);
        doc.removeEventListener('pointerdown', onTap, true);
        const waiting = now ? [now.job, ...queue] : queue.slice();
        now = null;
        queue.length = 0;
        layer.remove();
        if (!--instances) { styleNode.remove(); styleNode = null; }
        for (const job of waiting) job.resolve(job.ev);
      },
    };
  }

  root.Dice = { create, MINUS, PLUS };
})(window);
