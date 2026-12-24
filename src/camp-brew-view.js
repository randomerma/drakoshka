/* Панель смешивания чая: по краям кружки с травами героя, в середине котелок сверху. Глобал: BrewView. Правил здесь нет:
 * что из чего варится, решает Camp, слова о чае — CampView. До «Варить» всё происходит только на экране: ход не тратится, травы в сумке.
 * Подключать после combat.js и camp-view.js, до game.js.
 *
 * Чистые функции (без браузера):
 *   cups(state, picked)     кружки по порядку: [{ id, n, taken, name, gives, color }] — n: сколько в сумке; чего нет — нет и кружки; мох последний, taken — лежит в котле
 *   toggle(state, picked, id) { picked, no } — положить или достать; no — почему нельзя, словами
 *   preview(state, picked)  { title, text, ok } — какой чай выйдет и что даст
 *   action(state, picked)   действие Combat.act: на все травы разом — одно
 *   inside(state)           что уже лежит в котле: травы чая, который варится или готов, и мох
 *   mayOpen(state)          есть ли что положить: герой у котелка, котелок свободен и трав хватает на чай — или в чай ещё можно добавить мох
 *   interrupts(ev)          событие, от которого панель закрывается: бросают кости герой или по герою, на котелок замахнулись, начался налёт
 *   mix(colors)             средний цвет '#rrggbb'
 *
 * create(d) → для game.js; d — его функции и геттеры.
 *   box                     разметка панели, встаёт на место #actions
 *   open(), close(quiet), shown, key(e) — клавиша панели, true — занята ею; saw(ev) — событие хода; refresh() — после каждого хода */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root, require('./rules.js'), require('./camp.js'), require('./combat.js'), require('./camp-view.js'));
  else root.BrewView = factory(root, root.Rules, root.Camp, root.Combat, root.CampView);
})(typeof self !== 'undefined' ? self : this, function (root, R, Camp, Combat, CampView) {
  'use strict';

  const LIMIT = 2;            // трав в одном чае
  const WATER = '#5d7f8c';    // котелок без трав
  const MOSS = { id: 'moss', name: 'тёплый мох', gives: 'тепло', color: '#ffb35c' };
  const T = {
    title: 'Что положить в котелок?', empty: 'Одна трава действует в полную силу, две разные — обе, но слабее.', swap: 'Новый чай сменит прежний: ',
    full: 'В котелок идут только две травы. Коснитесь лишней, чтобы достать', brew: 'Варить', back: 'Назад', turns: 'ходов: ', label: 'Котелок: выберите травы',
    kept: 'Травы остались в сумке', taken: 'в котле', none: 'Такого чая не выйдет', third: 'Мох кладут третьим, к двум травам', more: 'Чай уже в котле. К нему можно положить тёплый мох.', put: 'Положить', moss: 'Его надо беречь', warm: 'С тёплым мхом: он греет, как печка.',
  };
  /* Коротко, что даёт трава: подпись под кружкой. */
  const GIVES = { mint: 'шаг', honey: 'лечит', glow: 'обзор', bark: 'защита', pepper: 'огонь', moon: 'крит', iron: 'от стрел', rusk: 'запас' };

  const near = (s) => (!s.place || s.place === 'camp') && Math.max(Math.abs(s.hero.x - s.camp.pot.x), Math.abs(s.hero.y - s.camp.pot.y)) <= 1;
  const herbsOf = (picked) => picked.filter((id) => id !== MOSS.id);
  const same = (a, b) => a.length === b.length && a.every((id) => b.includes(id));
  const teaIn = ({ camp: { pot } }) => (pot.brewing ? Camp.RECIPES[pot.brewing.herbs.join()] : pot.ready) || null;
  const inside = (s) => { const tea = teaIn(s); return [...(tea ? tea.split('_') : []), ...(s.camp.pot.moss ? [MOSS.id] : [])]; };

  /* Мох кладут, только если правила это умеют (действие moss): null — не умеют или мха нет, иначе { no: почему сейчас нельзя | null }.
   * moss_third — мох можно, но к двум травам. */
  function mossOf(s) {
    if (!s.camp.moss || !Camp.ACTIONS.moss) return null;
    const why = Combat.refusal(s, 'moss');
    return { why, no: why && why !== 'moss_third' ? T.moss : null };
  }
  function cups(s, picked = []) {
    const list = Object.keys(CampView.HERBS).filter((id) => s.camp.herbs[id] > 0 && !teaIn(s))
      .map((id) => ({ id, n: s.camp.herbs[id], taken: picked.includes(id), name: CampView.HERBS[id].name, gives: GIVES[id], color: CampView.HERBS[id].color }));
    const moss = mossOf(s);
    return moss ? [...list, { ...MOSS, n: 1, taken: picked.includes(MOSS.id), no: moss.no }] : list;
  }
  function toggle(s, picked, id) {
    if (picked.includes(id)) return { picked: picked.filter((q) => q !== id), no: null };
    const cup = cups(s).find((q) => q.id === id);
    if (!cup) return { picked, no: null };
    if (cup.no) return { picked, no: cup.no };
    if (id === MOSS.id ? herbsOf([...inside(s), ...picked]).length < LIMIT : herbsOf(picked).length >= LIMIT) return { picked, no: id === MOSS.id ? T.third : T.full };
    return { picked: [...picked, id], no: null };
  }
  function preview(s, picked) {
    const herbs = herbsOf(picked);
    const moss = picked.includes(MOSS.id);
    const now = teaIn(s) && CampView.TEAS[teaIn(s)];
    if (now) return { title: now.name + ' чай', text: moss ? now.about + ' ' + T.warm : T.more, ok: moss };
    if (moss && herbs.length < LIMIT) return { title: T.third, text: '', ok: false };
    const old = s.camp.tea && CampView.TEAS[s.camp.tea];
    if (!herbs.length) return { title: T.title, text: T.empty + (old ? ' ' + T.swap + old.name.toLowerCase() + '.' : ''), ok: false };
    const tea = CampView.brews(s).find((q) => same(q.herbs, herbs));
    return tea ? { title: tea.name + ' чай', text: tea.about + (moss ? ' ' + T.warm : ''), ok: true } : { title: T.none, text: '', ok: false };
  }
  const action = (s, picked) => (teaIn(s) ? { type: 'moss' } : { type: 'brew', herbs: picked.slice() });
  function mayOpen(s) {
    if (!s.camp || s.over || s.choices.length || !near(s)) return false;
    if (!teaIn(s)) return CampView.brews(s).length > 0;
    const moss = mossOf(s);
    return !!moss && moss.why === null;
  }
  const interrupts = (ev) => (ev.kind === 'roll' && !ev.path && (ev.whoId === 'hero' || ev.targetId === 'hero')) || (ev.kind === 'damage' && ev.target === 'hero')
    || ev.kind === 'raid_start' || ev.kind === 'final_start' || ev.kind === 'pot_threat' || ev.kind === 'pot_tipped';

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const hexOf = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const mix = (colors) => hexOf([0, 1, 2].map((i) => colors.reduce((sum, c) => sum + rgb(c)[i], 0) / colors.length));

  // ---------- поверхность чая ----------

  const N = 104;           // сторона рисунка в точках; на экране каждая крупнее
  const MID = N / 2;
  const TEA_R = 40;        // до сюда чай, дальше медный борт
  const RIM_R = 48;
  const FRAME_MS = 38;
  const SINK_MS = 1700;
  const RING_MS = 520;
  const TURN = 1 / 9000;   // оборотов водоворота за мс
  const BANDS = 8;

  function createSurface(canvas, sprite) {
    canvas.width = canvas.height = N;
    const g = canvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    /* Для каждой точки чая заранее: место на спирали и глубина. В кадре остаётся сдвинуть спираль. */
    const spots = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const [dx, dy] = [x + 0.5 - MID, y + 0.5 - MID];
      const r = Math.hypot(dx, dy);
      if (r > TEA_R) continue;
      const ang = Math.atan2(dy, dx) / (Math.PI * 2);
      const rough = ((x * 7 + y * 13) % 5) * 2; // рваный край полос
      spots.push([y * N + x, Math.round((ang * 2 + Math.log(r + 5) * 1.05) * 256 + rough) & 255, r < 5 ? 3 : r < 12 ? 2 : r > TEA_R - 4 ? 3 : r > TEA_R - 9 ? 1 : 0]);
    }
    const at = Uint32Array.from(spots, (q) => q[0]);
    const phase = Uint8Array.from(spots, (q) => q[1]);
    const depth = Uint8Array.from(spots, (q) => q[2]);
    const layer = Object.assign(document.createElement('canvas'), { width: N, height: N });
    const lg = layer.getContext('2d');
    const image = lg.createImageData(N, N);
    const dots = new Uint32Array(image.data.buffer);
    const paints = new Uint32Array(BANDS * 4);
    const rim = drawRim();

    /* Медный борт: свет сверху слева, заклёпки по кругу, тень внутрь. */
    function drawRim() {
      const c = Object.assign(document.createElement('canvas'), { width: N, height: N });
      const q = c.getContext('2d');
      const tones = ['#4a2114', '#7a3a1c', '#a8552a', '#cf7a3c', '#f0a860'];
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const [dx, dy] = [x + 0.5 - MID, y + 0.5 - MID];
        const r = Math.hypot(dx, dy);
        if (r <= TEA_R || r > RIM_R) continue;
        const light = -(dx + dy * 1.4) / (r * 1.72);
        const part = (r - TEA_R) / (RIM_R - TEA_R);
        let tone = part < 0.16 || part > 0.9 ? 0 : 2 + light * 1.7 + (part > 0.35 && part < 0.6 ? 0.8 : 0);
        const lap = ((Math.atan2(dy, dx) / (Math.PI * 2) + 1) * 12) % 1;
        if (part > 0.35 && part < 0.75 && (lap < 0.07 || lap > 0.93)) tone += 1;
        q.fillStyle = tones[Math.max(0, Math.min(4, Math.round(tone)))];
        q.fillRect(x, y, 1, 1);
      }
      return c;
    }

    let looks = { base: rgb(WATER), arms: [rgb(WATER), rgb(WATER)] }; // сейчас
    let goal = looks;                                                   // к чему идёт цвет
    let warm = 0;
    let warmGoal = 0;
    let shift = 0;
    let kick = 0;
    let falls = [];  // тонущие травы
    let rings = [];
    let drops = [];
    let bubbles = [];
    let last = 0;

    function setColors(colors, moss) {
      const base = colors.length ? mix(colors) : WATER;
      const arms = colors.length ? [colors[0], colors[colors.length - 1]] : [WATER, WATER];
      goal = { base: rgb(base), arms: arms.map((c) => lerp(rgb(base), rgb(c), 0.55)) };
      warmGoal = moss ? 1 : 0;
    }
    function palette() {
      for (let b = 0; b < BANDS; b++) {
        const color = lerp(looks.arms[b < BANDS / 2 ? 0 : 1], [255, 176, 92], warm * 0.35);
        const light = [0.62, 0.78, 0.96, 0.74][b % 4];
        for (let q = 0; q < 4; q++) {
          const k = light * [1, 0.86, 0.72, 0.5][q];
          const [r, gr, bl] = color.map((v) => Math.min(255, v * k) | 0);
          paints[b * 4 + q] = (255 << 24) | (bl << 16) | (gr << 8) | r;
        }
      }
    }
    /* Трава коснулась чая. */
    function drop(id, now) {
      const a = Math.random() * Math.PI * 2;
      falls.push({ id, at: now, a, r: 17 });
      rings.push({ at: now, x: MID + Math.cos(a) * 17, y: MID + Math.sin(a) * 17 });
      kick = 1;
      for (let i = 0; i < 10; i++) {
        const w = (i / 10) * Math.PI * 2 + Math.random() * 0.5;
        drops.push({ at: now, life: 300 + Math.random() * 220, x: MID + Math.cos(a) * 17, y: MID + Math.sin(a) * 17, vx: Math.cos(w) * (9 + Math.random() * 9), vy: Math.sin(w) * 8, up: 20 + Math.random() * 16 });
      }
    }
    function paint(now, still) {
      const dt = still ? 0 : Math.min(100, Math.max(0, now - last));
      last = now;
      const k = still ? 1 : 1 - Math.exp(-dt / 420);
      looks = { base: lerp(looks.base, goal.base, k), arms: looks.arms.map((c, i) => lerp(c, goal.arms[i], k)) };
      warm += (warmGoal - warm) * k;
      kick *= Math.exp(-dt / 700);
      shift = (shift + dt * TURN * 512 * (1 + kick * 3)) % 256; // рукавов два: полный оборот — 512
      palette();
      const s = 256 - Math.floor(shift);
      for (let i = 0; i < at.length; i++) dots[at[i]] = paints[(((phase[i] + s) & 255) >> 5) * 4 + depth[i]];
      lg.putImageData(image, 0, 0);
      g.clearRect(0, 0, N, N);
      const beat = still ? 0.8 : 0.75 + 0.25 * Math.sin(now / 420);
      if (warm > 0.02) halo(warm * beat);
      g.drawImage(layer, 0, 0);
      if (warm > 0.02) glow(warm * beat);
      if (!still) { sink(now); foam(now, dt); }
      g.drawImage(rim, 0, 0);
      if (!still) { splash(now); steam(now); }
    }
    function halo(k) {
      const q = g.createRadialGradient(MID, MID, RIM_R - 4, MID, MID, MID);
      q.addColorStop(0, `rgba(255,190,96,${k})`);
      q.addColorStop(1, 'rgba(255,150,60,0)');
      g.fillStyle = q;
      g.fillRect(0, 0, N, N);
    }
    function glow(k) {
      const q = g.createRadialGradient(MID, MID, 2, MID, MID, TEA_R);
      q.addColorStop(0, `rgba(255,226,150,${0.55 * k})`);
      q.addColorStop(0.5, `rgba(255,190,90,${0.18 * k})`);
      q.addColorStop(1, 'rgba(255,170,70,0)');
      g.fillStyle = q;
      g.beginPath();
      g.arc(MID, MID, TEA_R, 0, 7);
      g.fill();
    }
    /* Трава кружит к середине, уменьшается и темнеет под водой. */
    function sink(now) {
      falls = falls.filter((f) => now - f.at < SINK_MS);
      for (const f of falls) {
        const p = (now - f.at) / SINK_MS;
        const a = f.a + p * p * 5 + p * 2.6;
        const r = f.r * (1 - p * 0.85);
        const size = Math.round(24 * (1 - p * 0.55));
        g.save();
        g.translate(Math.round(MID + Math.cos(a) * r), Math.round(MID + Math.sin(a) * r));
        g.rotate(Math.round((a - f.a) * 4) / 4);
        g.globalAlpha = p < 0.35 ? 1 : 1 - (p - 0.35) / 0.65;
        g.drawImage(sprite('item_' + f.id), -size / 2, -size / 2, size, size);
        g.restore();
      }
    }
    function dot(x, y, r, color) {
      g.fillStyle = color;
      for (let i = 0, n = Math.max(8, Math.round(r * 6)); i < n; i++) g.fillRect(Math.round(x + Math.cos((i / n) * 6.283) * r), Math.round(y + Math.sin((i / n) * 6.283) * r), 1, 1);
    }
    function foam(now, dt) {
      if (Math.random() < dt / 260 && bubbles.length < 9) {
        const a = Math.random() * 6.283;
        bubbles.push({ at: now, life: 700 + Math.random() * 900, a, r: 8 + Math.random() * 27, size: 1 + Math.random() * 2 });
      }
      bubbles = bubbles.filter((b) => now - b.at < b.life);
      for (const b of bubbles) {
        const p = (now - b.at) / b.life;
        const a = b.a + (now - b.at) * TURN * 6.283;
        const [x, y] = [MID + Math.cos(a) * b.r, MID + Math.sin(a) * b.r];
        if (p > 0.88) dot(x, y, b.size + 1.5, 'rgba(255,255,255,.28)');
        else { dot(x, y, b.size * (0.4 + p * 0.6), 'rgba(255,255,255,.5)'); g.fillStyle = '#ffffff'; g.fillRect(Math.round(x - 1), Math.round(y - 1), 1, 1); }
      }
    }
    function splash(now) {
      rings = rings.filter((q) => now - q.at < RING_MS);
      for (const q of rings) {
        const p = (now - q.at) / RING_MS;
        dot(q.x, q.y, 3 + p * 13, `rgba(255,255,255,${0.75 * (1 - p)})`);
        if (p > 0.18) dot(q.x, q.y, 1 + p * 8, `rgba(255,255,255,${0.5 * (1 - p)})`);
      }
      drops = drops.filter((q) => now - q.at < q.life);
      const color = hexOf(lerp(looks.base, [255, 255, 255], 0.45));
      for (const q of drops) {
        const p = (now - q.at) / q.life;
        g.fillStyle = color;
        g.fillRect(Math.round(q.x + q.vx * p), Math.round(q.y + q.vy * p - q.up * p * (1 - p) * 2.4), 2, 2);
      }
    }
    /* Клуб без углов. */
    function puff(x, y, size) {
      const cut = Math.max(1, Math.round(size * 0.28));
      for (let i = 0; i < size; i++) { const w = size - 2 * Math.max(0, cut - Math.min(i, size - 1 - i)); g.fillRect(x - (w >> 1), y - (size >> 1) + i, w, 1); }
    }
    function steam(now) {
      for (let i = 0; i < 4; i++) {
        const p = ((now / 3600 + i * 0.27) % 1);
        const x = MID + [-20, 13, -4, 24][i] + Math.sin(p * 5 + i * 2) * 4;
        const y = MID + 14 - p * 50;
        const size = Math.round(4 + p * 6);
        g.fillStyle = `rgba(255,246,232,${0.2 * Math.sin(p * Math.PI)})`;
        for (const [ox, oy, k] of [[0, 0, 1], [size * 0.8, -size * 0.7, 0.7], [-size * 0.6, -size, 0.8]]) puff(Math.round(x + ox), Math.round(y + oy), Math.round(size * k));
      }
    }
    return { paint, drop, setColors, clear() { falls = []; rings = []; drops = []; } };
  }

  // ---------- панель ----------

  function create(d) {
    const { el } = d;
    const canvas = el('canvas', {});
    canvas.setAttribute('aria-hidden', 'true');
    const surface = createSurface(canvas, d.sprite);
    const title = el('b');
    const text = el('span');
    const words = el('p', { className: 'words' }, title, text);
    words.setAttribute('role', 'status');
    const left = el('div', { className: 'side' });
    const right = el('div', { className: 'side' });
    const back = el('button', { type: 'button', textContent: T.back, onclick: () => close() });
    const cook = el('button', { type: 'button', className: 'primary', onclick: () => d.whenFree(go) });
    const kettle = el('div', { className: 'pot' }, canvas);
    const box = el('section', { id: 'brew', hidden: true }, words, el('div', { className: 'table' }, left, kettle, right), el('div', { className: 'buttons' }, back, cook));
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', T.label);

    let shown = false;
    let game = null;       // для какого забега открыта
    let picked = [];
    let landed = [];       // что уже упало в котёл: по ним цвет чая
    let flights = new Map(); // трава → её полёт
    let nodes = new Map();
    let shelf = '';
    let frame = 0;
    let painted = 0;
    let note = 0;          // до какого времени вместо чая показана причина отказа

    function tint() {
      const all = [...inside(d.run), ...landed];
      surface.setColors(herbsOf(all).map((id) => CampView.HERBS[id].color), all.includes(MOSS.id));
      kettle.classList.toggle('warm', all.includes(MOSS.id));
    }

    /* Кадры идут, только пока панель видна. */
    function tick(now) {
      frame = 0;
      if (!shown || document.hidden) return;
      const still = d.still();
      if (still || now - painted >= FRAME_MS) { painted = now; surface.paint(now, still); }
      if (!still) frame = root.requestAnimationFrame(tick);
    }
    const wake = () => { if (shown && !frame && !document.hidden) frame = root.requestAnimationFrame(tick); };
    document.addEventListener('visibilitychange', wake);
    root.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', wake);
    root.addEventListener('resize', () => land());
    if (root.ResizeObserver) new root.ResizeObserver(() => { if (shown) document.getElementById('app').style.setProperty('--brew', box.offsetHeight + 'px'); }).observe(box);

    /* Кружка: дерево с ободом, трава торчит из неё. */
    function mug(id) {
      const c = el('canvas', { width: 40, height: 40 });
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = false;
      const r = (x, y, w, h, color) => { g.fillStyle = color; g.fillRect(x, y, w, h); };
      r(6, 19, 26, 5, '#1c0f0a');
      g.drawImage(d.sprite('item_' + id), 5, 0, 28, 28);
      r(6, 23, 26, 15, '#5b3520');
      r(8, 38, 22, 2, '#3a2013');
      for (const [x, color] of [[8, '#7c4c2c'], [14, '#8d5a35'], [20, '#7c4c2c'], [26, '#66401f']]) r(x, 23, 5, 15, color);
      r(5, 22, 28, 2, '#e09a52');
      r(6, 33, 26, 2, '#b8672f');
      r(33, 25, 4, 2, '#8d5a35');
      r(35, 27, 2, 6, '#8d5a35');
      r(33, 33, 4, 2, '#66401f');
      return c;
    }

    function shelve() {
      const list = cups(d.run, picked);
      const sign = JSON.stringify(list.map((q) => q.id));
      if (sign !== shelf) {
        shelf = sign;
        nodes = new Map(list.map((q) => {
          const count = el('i');
          const pic = mug(q.id);
          const b = el('button', { type: 'button', className: 'cup' + (q.id === MOSS.id ? ' moss' : ''), onclick: (e) => { if (e.detail) b.blur(); tap(q.id); } }, pic, count, el('small', { textContent: q.gives }));
          b.style.setProperty('--herb', q.color);
          return [q.id, { b, count, pic }];
        }));
        const half = Math.ceil(list.length / 2);
        left.replaceChildren(...list.slice(0, half).map((q) => nodes.get(q.id).b));
        right.replaceChildren(...list.slice(half).map((q) => nodes.get(q.id).b));
        for (const side of [left, right]) side.classList.toggle('two', half > 3);
        box.classList.toggle('many', half > 3);
      }
      for (const q of list) {
        const { b, count } = nodes.get(q.id);
        const rest = q.n - (q.taken ? 1 : 0);
        count.textContent = q.id === MOSS.id ? '' : String(rest);
        b.classList.toggle('on', q.taken);
        b.classList.toggle('empty', rest === 0);
        b.classList.toggle('no', !!q.no);
        b.setAttribute('aria-pressed', String(q.taken));
        b.setAttribute('aria-label', q.name + ', ' + q.gives + (q.id === MOSS.id ? '' : ', в сумке: ' + rest) + (q.taken ? ', ' + T.taken : '') + (q.no ? '. ' + q.no : ''));
      }
    }
    function speak(why) {
      clearTimeout(note);
      const q = why ? { title: why, text: '' } : preview(d.run, picked);
      words.classList.toggle('why', !!why);
      title.textContent = q.title;
      text.textContent = q.text;
      cook.setAttribute('aria-disabled', String(!preview(d.run, picked).ok));
      const add = !!teaIn(d.run); // чай уже в котле: кладём только мох
      cook.replaceChildren(add ? T.put : T.brew, ...(add ? [] : [el('small', { textContent: T.turns + R.CAMP.brew })]));
      cook.setAttribute('aria-label', add ? T.put : T.brew + ', ' + T.turns + R.CAMP.brew);
      if (why) note = setTimeout(() => { if (shown) speak(); }, 2600);
    }

    function tap(id) {
      if (!shown) return;
      const next = toggle(d.run, picked, id);
      if (next.no) { d.buzz('hurt'); return speak(next.no); }
      const put = next.picked.length > picked.length;
      picked = next.picked;
      d.buzz('tap');
      shelve();
      speak();
      fly(id, put);
    }
    /* Дуга от кружки к чаю или обратно. Цвет меняется, когда трава упала. */
    function fly(id, put) {
      const old = flights.get(id);
      if (old) { flights.delete(id); old.stop(); }
      const done = () => {
        flights.delete(id);
        if (!shown) return;
        if (put && picked.includes(id) && !landed.includes(id)) {
          landed.push(id);
          if (!d.still()) surface.drop(id, performance.now());
          d.sound('slime', 0.45);
        }
        tint();
        wake();
      };
      if (!put) {
        landed = landed.filter((q) => q !== id);
        tint();
        if (old) return wake(); // передумал, пока летела
      }
      const cup = nodes.get(id);
      if (d.still() || !cup || !cup.b.animate) return done();
      const [a, b] = [cup.pic, canvas].map((n) => { const q = n.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; });
      const [from, to] = put ? [a, b] : [b, a];
      const img = el('canvas', { className: 'fly', width: 36, height: 36 });
      const g = img.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(d.sprite('item_' + id), 0, 0, 36, 36);
      const high = 46 + Math.abs(to.x - from.x) * 0.12;
      const path = Array.from({ length: 9 }, (_, i) => {
        const p = i / 8;
        const scale = put ? 1 + Math.sin(p * Math.PI) * 0.35 - p * 0.2 : 0.8 + p * 0.1;
        return { transform: `translate(${from.x + (to.x - from.x) * p - 18}px, ${from.y + (to.y - from.y) * p - Math.sin(p * Math.PI) * high - 18}px) rotate(${Math.round((put ? 260 : -200) * p)}deg) scale(${scale})`, opacity: put || p < 0.8 ? 1 : 0.2 };
      });
      box.append(img);
      const move = img.animate(path, { duration: d.ms(put ? 460 : 320), easing: 'linear', fill: 'both' });
      let over = false;
      const stop = (finish) => { if (over) return; over = true; clearTimeout(guard); move.cancel(); img.remove(); if (finish) done(); };
      const guard = setTimeout(() => stop(true), 900); // вкладку прятали: полёт мог не кончиться
      move.onfinish = () => stop(true);
      flights.set(id, { stop });
      return undefined;
    }
    /* Все полёты сразу закончить: экран повернули или панель закрыли. */
    function land() { for (const f of [...flights.values()]) f.stop(true); }

    function open() {
      if (shown || !mayOpen(d.run)) return;
      shown = true;
      game = d.game;
      picked = [];
      landed = [];
      shelf = '';
      surface.clear();
      box.hidden = false;
      const app = document.getElementById('app');
      app.classList.add('brewing');
      shelve();
      speak();
      app.style.setProperty('--brew', box.offsetHeight + 'px');
      tint();
      surface.paint(performance.now(), true);
      wake();
      d.changed();
    }
    function close() {
      if (!shown) return;
      const held = box.contains(document.activeElement);
      shown = false;
      land();
      flights.clear();
      clearTimeout(note);
      if (frame) root.cancelAnimationFrame(frame);
      frame = 0;
      picked = [];
      landed = [];
      box.hidden = true;
      document.getElementById('app').classList.remove('brewing');
      d.changed();
      if (held) d.focusBack();
    }
    /* «Варить»: одно действие на все травы сразу. */
    function go() {
      if (!shown) return;
      const { ok, title: why } = preview(d.run, picked);
      if (!ok) { d.buzz('hurt'); speak(why); return; }
      const act = action(d.run, picked);
      close();
      d.perform(act);
    }

    function saw(ev) {
      if (!shown || !interrupts(ev)) return;
      if (picked.length) d.log(T.kept);
      close();
    }
    function refresh() {
      if (!shown) return;
      if (d.game !== game || !mayOpen(d.run)) return close();
      picked = picked.filter((id) => cups(d.run).some((q) => q.id === id && !q.no));
      landed = landed.filter((id) => picked.includes(id));
      tint();
      shelve();
      if (!words.classList.contains('why')) speak();
    }
    /* Пока панель открыта, кнопок под ней нет — и их клавиши молчат. Стрелки уводят героя, как обычно. */
    function key(e) {
      if (!shown) return false;
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      if (e.code === 'Escape') close();
      else if (digit && e.code.startsWith('Digit')) { const q = cups(d.run)[digit[1] - 1]; if (q && !e.repeat) tap(q.id); } else if (e.code === 'Enter' || e.code === 'Space') {
        if (box.contains(document.activeElement)) return false; // сработает сама кнопка
        if (e.code === 'Enter' && !e.repeat) d.whenFree(go);
      } else if (!/^(Key[EQFR]|Numpad5)$/.test(e.code)) return false;
      e.preventDefault();
      return true;
    }
    return { box, open, close, key, saw, refresh, focus: () => { const b = box.querySelector('.cup'); if (b) b.focus({ preventScroll: true }); }, get shown() { return shown; }, get picked() { return picked.slice(); }, get painted() { return painted; } };
  }

  return { create, createSurface, cups, toggle, preview, action, inside, mayOpen, interrupts, mix, mossOf, LIMIT, GIVES, MOSS, WORDS: T };
});
