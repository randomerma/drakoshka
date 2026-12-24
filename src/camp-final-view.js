/* Показ финальной волны (docs/final-wave.md, «События») и качения бочки — и в финале, и в обычной игре. Глобал: FinalView. Правил здесь нет.
 * Подключать после camp-final-art.js, fx.js и texts.js, до game.js.
 *
 * create(d) → для game.js; d — его функции и геттеры (show, run, time, calm).
 *   shows               показ событий: вливается в SHOW
 *   roll(ev)            бочка катится (roll с path): толкает тот, кто стоит за ней
 *   grand(ev)           большой показ: общее ускорение затянувшейся вражеской фазы его не сжимает
 *   dress(e)            враг для рисования: Тёмный — в облике героя; остальные — null
 *   veiled(e)           Тёмный скрыт темнотой: выдавать его клетку нельзя
 *   beings()            предметы на поле: мечи на месте потерянных, вагонетка
 *   night               0…1 — насколько темно; sign() — для пересчёта света
 *   strike(ev)          удары dark_rush и dark_volley
 *   blazed(cells)       огонь на этих клетках уже показан вспышкой бочки
 *   goal()              строка тревоги над полем или null
 *   refresh()           после каждого хода: отметки, которых уже нет, убрать
 *   paintGround / paintOver(g, box)
 * Чего нет в state.camp.final, экран помнит сам до загрузки сохранения: final.keg, final.hidden, final.clots[].in — см. шапку refresh. */
(function (root) {
  'use strict';

  const { Texts, Fx, FinalArt: Art, CampView, CampArt, Content } = root;
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const key = (c) => c.x + ',' + c.y;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const T = () => Texts.CAMP.final;
  const TAU = Math.PI * 2;
  const KEG = 'oil_barrel';
  const SMOKE = ['#2a1a34', '#4a2f5c', '#6b4a80'];
  const BLOOD = ['#5a0e20', '#8a1a30', '#3a0716'];
  const DUST = ['#b7a184', '#8c7860', '#6d5c4a'];
  Object.assign(Fx.GLYPHS, { wave: ['.......', '.##...#', '#..#.#.', '....#..', '.##...#', '#..#.#.', '....#..'] });
  Object.assign(Fx.TELEGRAPH, { final_blaze: ['255,80,20', '#ffd04a', 'flames', 'flame'], final_water: ['70,150,235', '#a8e0ff', 'bubbles', 'wave'], final_cart: ['255,96,60', '#ff9a6a', 'hatch', 'charge'],
    dark_rush: ['210,40,80', '#ff6a86', 'chevrons', 'charge'], dark_volley: ['210,40,80', '#ff6a86', 'cable', 'arrow'] });
  const TRICKS = { wind: 'gust', water: 'final_water', cart: 'final_cart' };

  function create(d) {
    const final = () => (d.atCamp() ? d.show.camp.final : null) || null;
    const set = (patch) => { d.show.camp.final = { ...(d.show.camp.final || {}), ...patch }; }; // снимок общий с забегом: меняем только копию
    const same2 = (list, id) => (list || []).filter((q) => q.id !== id);
    const known = (cells) => (cells || []).some((c) => d.known(c));
    const middle = (cells) => ({ x: cells.reduce((s, c) => s + c.x, 0) / cells.length, y: cells.reduce((s, c) => s + c.y, 0) / cells.length });
    const kegAt = (p) => d.show.map.objects.find((o) => o.type === KEG && same(o, p));

    // ---------- Тёмный ----------

    const idOf = (f) => (f && f.dark && typeof f.dark === 'object' ? f.dark.id : f ? f.dark : null);
    const isDark = (e) => { const f = final(); return !!f && (e.type === 'dark' || e.id === idOf(f)); };
    const dark = () => (final() ? d.show.enemies.find(isDark) : null) || null;
    const kindOf = (e) => { const f = final(); return (e && e.kind) || (f && f.dark && f.dark.kind) || d.show.hero.kind; };
    let hidden = false;     // скрыт темнотой
    let glare = null;       // глаза в темноте: { x, y }
    let stance = null;      // что делает: { pose: [действие, доля] | 'kneel', ... }
    let nightNow = 0;
    const reachOf = (o) => (Content.OBJECTS[o.type] || {}).light;
    /* Светло ли на клетке. Решают правила (final.hidden), это — для загрузки и глаз. */
    function litAt(c) {
      const near = (p, r) => Math.hypot(p.x - c.x, p.y - c.y) <= r;
      return d.show.fires.some((f) => near(f, 2.6)) || d.show.map.objects.some((o) => { const l = reachOf(o); return l && !o.used && near(o, l.radius * 0.75); });
    }
    const veiled = (e) => hidden && isDark(e);
    function dress(e) {
      if (!isDark(e)) return null;
      const name = kindOf(e) === 'bow' ? 'hero_bow' : 'hero';
      const s = stance || {};
      const pose = e.blow !== undefined ? ['attack', 0.2 + e.blow * 0.79] : s.pose || (e.dx !== undefined && !e.held ? ['walk', (d.time % 420) / 420] : ['idle', (d.time % 1600) / 1600]);
      const n = { idle: 4, walk: 4, attack: 3, hurt: 2 };
      const img = pose === 'kneel' ? Art.image(name + '_kneel') || d.sprite(name) : d.has(name + '_' + pose[0] + '_1') ? d.sprite(name + '_' + pose[0] + '_' + (1 + Math.min(n[pose[0]] - 1, Math.floor(pose[1] * n[pose[0]])))) : d.sprite(name);
      const bow = name === 'hero_bow';
      const aims = bow && e.telegraph && e.telegraph.attack === 'dark_volley';
      const act = pose === 'kneel' ? 'kneel' : aims || (pose[0] === 'attack' && pose[1] > (bow ? 0.1 : 0.3) && pose[1] < 0.8) ? 'attack' : '';
      const f = final();
      const look = f && f.rite && d.ally(f.rite.ally) ? d.ally(f.rite.ally) : d.show.hero;
      return { ...e, look: name, mark: '#c0263a', art: Art.twin(name, act) || Art.dark(img), flip: s.flip !== undefined ? s.flip : look.x < e.x,
        ...(s.dx !== undefined && e.dx === undefined ? { dx: s.dx, dy: s.dy } : {}), ...(hidden ? { alpha: 0 } : {}) };
    }
    const hand = (e) => ({ x: e.x + (e.dx || 0), y: e.y + (e.dy || 0) - 0.75 });

    // ---------- бочка ----------

    let keg = null;       // метка: { x, y, cells, puddle }
    let shoved = null;    // клетка бочки, которую только что толкнули
    let blaze = null;     // что показала вспышка: следующие за ней fire об этих же клетках молчат
    let rising = null;    // круг призыва: { x, y, k }
    const dirOf = (from, to) => ({ x: Math.sign(to.x - from.x), y: Math.sign(to.y - from.y) });

    /* Замах корпусом, упор, рывок; отдача идёт сама, показа не держит. */
    async function push(b, o, dir, time) {
      if (!b || d.calm) return;
      const mine = b === d.show.hero;
      if (mine) d.turnHero(b, { x: b.x + dir.x, y: b.y });
      const own = isDark(b);
      const pose = (v) => { if (mine) d.heroAct(v); else if (own) stance = v ? { pose: v, flip: dir.x ? dir.x < 0 : undefined } : null; };
      const put = (k) => { b.dx = dir.x * k; b.dy = dir.y * k; b.lean = dir.x * k * 0.75; };
      const art = document.createElement('canvas');
      await d.tween(time, (t) => {
        const k = Art.shove(t);
        put(k);
        b.squash = k < 0 ? -k * 0.75 : 0;
        pose(['attack', t < 0.62 ? 0.1 : 0.5]);
        if (o) o.art = Art.keg(art, { dir, squash: t > 0.8 ? (t - 0.8) * 1.1 : 0 });
      });
      d.effect(puffs([{ x: b.x - dir.x * 0.1, y: b.y + 0.3 }], 6));
      d.tween(190, (t) => {
        put(Art.recoil(t));
        b.squash = 0;
        pose(t < 1 ? ['attack', 0.8] : null);
        if (t === 1) for (const q of ['dx', 'dy', 'lean', 'squash']) delete b[q];
      });
    }
    const behind = (o, dir) => { const p = { x: o.x - dir.x, y: o.y - dir.y }; return same(d.show.hero, p) ? d.show.hero : d.show.enemies.find((e) => same(e, p) && d.noticed(e.id)) || null; };

    async function roll(ev) {
      const o = kegAt(ev.from);
      if (!o) return;
      const cells = ev.path || [];
      const end = cells[cells.length - 1] || ev.from;
      const into = ev.hit === 'hero' ? d.show.hero : typeof ev.target === 'number' ? d.being(ev.target) : null;
      const ahead = cells[0] || into;
      const grand = !!shoved;
      let dir = ahead ? dirOf(ev.from, ahead) : grand ? shoved.dir : null;
      if (!dir) { const h = d.show.hero; dir = Math.max(Math.abs(h.x - o.x), Math.abs(h.y - o.y)) === 1 ? dirOf(h, o) : { x: 1, y: 0 }; }
      d.log(T().keg.rolls);
      if (!grand) await push(behind(o, dir), o, dir, 115);
      shoved = null;
      if (d.sees(ev.from)) d.sound('push');
      const n = cells.length;
      const hard = !/^(none|pit)$/.test(ev.hit);
      const art = o.art || document.createElement('canvas');
      if (n) {
        const time = grand ? Math.min(400, 90 + n * 62) : 70 + n * 75;
        const track = [ev.from, ...cells];
        const gone = { s: 0 };
        if (!d.calm) d.effect(dust(track, d.ms(time), gone));
        await d.tween(time, (t) => {
          const m = Art.roll(n, t, !hard);
          const i = Math.min(n - 1, Math.floor(m.s));
          const [a, b] = [track[i], track[i + 1]];
          Object.assign(o, { x: a.x, y: a.y, dx: (b.x - a.x) * (m.s - i), dy: (b.y - a.y) * (m.s - i), lift: d.calm ? 0 : m.lift });
          if (!d.calm) o.art = Art.keg(art, { dir, lie: m.lie, spin: m.spin, squash: Math.max(0, 0.2 * (1 - t * 6)) });
          gone.s = m.s;
        });
        Object.assign(o, { x: end.x, y: end.y });
      }
      for (const q of ['dx', 'dy', 'lift']) delete o[q];
      if (ev.hit === 'pit') {
        await d.tween(300, (t) => { o.grow = 1 - t; if (!d.calm) o.art = Art.keg(art, { dir, lie: 1, spin: n * Art.SPIN + t * 3 }); });
        d.show.map.objects = d.show.map.objects.filter((q) => q !== o);
        return d.log(T().keg.fell);
      }
      if (ev.hit === 'none') { delete o.art; return; }
      /* Удар: сплющилась о преграду, отскочила; щепки разлетаются уже поверх следующих событий. */
      const spin = n * Art.SPIN;
      if (!d.calm) {
        d.shake(grand ? 9 : 6);
        if (d.sees(end)) { d.sound('collide'); d.effect(Fx.ring({ x: end.x + dir.x * 0.45, y: end.y + dir.y * 0.45 }, 1.1, '#ffe2b0', 240)); d.effect(splinters(end, dir)); }
        await d.tween(60, (t) => {
          const k = t < 0.45 ? 0.24 * (t / 0.45) : 0.24 - 0.4 * (t - 0.45) / 0.55;
          Object.assign(o, { dx: dir.x * k, dy: dir.y * k, art: Art.keg(art, { dir, lie: n ? 1 : 0, spin: spin - Math.max(0, t - 0.45), squash: 0.34 * Math.sin(Math.PI * Math.min(1, t * 1.2)) }) });
        });
      } else d.shake(5);
    }

    // ---------- короткие эффекты ----------

    /* Пыль за бочкой: клубы рождаются там, где она уже прошла. gone.s — где она сейчас, пишет показ. */
    function dust(track, time, gone) {
      const spots = [];
      for (let s = 0.1; s < track.length - 1; s += 0.3) { const i = Math.floor(s); const f = s - i; const [a, b] = [track[i], track[i + 1]]; spots.push({ s, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, j: (spots.length * 7 % 5 - 2) / 14, born: 0 }); }
      const life = time + 300;
      return { life, draw(g, box, t) {
        const now = t * life;
        for (const p of spots) {
          if (gone.s < p.s) continue;
          if (!p.born) p.born = now || 1;
          const age = (now - p.born) / 300;
          if (age >= 1) continue;
          g.globalAlpha = 0.75 * (1 - age);
          g.fillStyle = DUST[Math.abs(Math.round(p.j * 14)) % 3];
          g.beginPath();
          g.arc(box.ox + (p.x + 0.5 + p.j) * box.s, box.oy + (p.y + 0.86 + p.j * 0.5 - age * 0.3) * box.s, box.s * (0.09 + age * 0.17), 0, TAU);
          g.fill();
        }
      } };
    }
    /* Клубы дыма или пыли на месте. */
    function puffs(cells, count, colors = DUST, size = 0.15, life = 340) {
      const bits = cells.flatMap((c) => Array.from({ length: count }, (_, i) => { const a = i / count * TAU + Math.random(); return { x: c.x, y: c.y, vx: Math.cos(a) * (0.2 + Math.random() * 0.4), vy: Math.sin(a) * 0.22 - 0.25 * Math.random(), r: size * (0.7 + Math.random() * 0.8), c: colors[i % colors.length] }; }));
      return { life, draw(g, box, t) {
        const k = Math.sqrt(t);
        g.globalAlpha = 0.75 * (1 - t);
        for (const b of bits) { g.fillStyle = b.c; g.beginPath(); g.arc(box.ox + (b.x + 0.5 + b.vx * k) * box.s, box.oy + (b.y + 0.5 + b.vy * k) * box.s, box.s * b.r * (0.5 + k), 0, TAU); g.fill(); }
      } };
    }
    /* Щепки и обруч летят назад и вверх, вращаясь. */
    function splinters(at, dir) {
      const bits = Array.from({ length: 13 }, (_, i) => ({ vx: -dir.x * 0.5 + (Math.random() - 0.5) * 2.4, vy: -dir.y * 0.4 + (Math.random() - 0.5) * 1.3, h: 0.5 + Math.random() * 0.7, a: Math.random() * 6, w: (Math.random() - 0.5) * 16, hoop: i < 2, c: ['#8a5932', '#6a4226', '#b27a48'][i % 3], l: 0.09 + Math.random() * 0.12 }));
      return { life: 520, draw(g, box, t) {
        g.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
        for (const b of bits) {
          g.save();
          g.translate(box.ox + (at.x + 0.5 + b.vx * t) * box.s, box.oy + (at.y + 0.6 + b.vy * t - Math.sin(Math.PI * Math.min(1, t * 1.15)) * b.h) * box.s);
          g.rotate(b.a + b.w * t);
          if (b.hoop) { g.strokeStyle = '#8d8c98'; g.lineWidth = box.px * 1.6; g.beginPath(); g.ellipse(0, 0, box.s * 0.2, box.s * 0.11, 0, 0, TAU); g.stroke(); } else {
            g.fillStyle = '#1c0f08'; g.fillRect(-b.l * box.s - box.px * 0.7, -box.px * 1.5, b.l * 2 * box.s + box.px * 1.4, box.px * 3);
            g.fillStyle = b.c; g.fillRect(-b.l * box.s, -box.px * 0.8, b.l * 2 * box.s, box.px * 1.6);
          }
          g.restore();
        }
      } };
    }
    /* Капли летят из середины и ложатся на клетки. */
    const splash = (from, cells) => {
      const bits = cells.flatMap((c) => [0, 1, 2].map((i) => ({ x: c.x + (Math.random() - 0.5) * 0.7, y: c.y + (Math.random() - 0.5) * 0.7, h: 0.5 + Math.random() * 0.6, r: 0.9 + i * 0.45, c: BLOOD[i] })));
      return { life: 330, draw(g, box, t) {
        for (const b of bits) { g.fillStyle = b.c; const s = box.px * b.r * 1.5; g.fillRect(box.ox + (from.x + (b.x - from.x) * t + 0.5) * box.s - s / 2, box.oy + (from.y + (b.y - from.y) * t + 0.5 - Math.sin(t * Math.PI) * b.h) * box.s - s / 2, s, s * (1 + (1 - t) * 0.8)); }
      } };
    };
    /* Меч разлетается на осколки. */
    const shards = (p) => Fx.burst(p, ['#c23a50', '#ff9aa4', '#6a1428', '#5d5168'], 20, 1.3, 560);

    // ---------- корни ----------

    let ringOf = null;
    let ringEdge = new Set();
    let sorted = [];
    let growth = null;   // { cells: Set, t, far }
    let creep = 1;       // насколько выползли корни отметки
    const potOf = () => d.show.camp.pot;
    function ringNow() {
      const f = final();
      const list = (f && f.ring) || [];
      if (ringOf !== list) {
        ringOf = list;
        sorted = list.slice().sort((a, b) => a.y - b.y || a.x - b.x);
        ringEdge = Art.edge(list, d.floor);
      }
      return sorted;
    }
    function growOf(c) {
      if (!growth || !growth.cells.has(key(c))) return 1;
      const p = potOf();
      return clamp(growth.t * 1.7 - (1 - Math.hypot(c.x - p.x, c.y - p.y) / growth.far) * 1.1);
    }
    const inView = ({ s, ox, oy }, g, c) => { const [x, y] = [ox + c.x * s, oy + c.y * s]; return x > -s * 1.5 && y > -s * 1.5 && x < g.canvas.width + s && y < g.canvas.height + s; };

    // ---------- арена ----------

    let alive = 0;       // Росток тянется на арену
    let act = null;      // идущий приём: { trick, cells, t }
    const wake = (time) => { alive = 1; d.tween(time, (t) => { alive = t < 0.75 ? 1 : 1 - (t - 0.75) * 4; }); };
    /* Росток стоит за верхним краем арены; пока действует, выглядывает из-за края экрана. */
    function sproutAt(box, g) {
      const p = potOf();
      let y = p.y;
      while (y > 0 && d.floor({ x: p.x, y }) && !(ringOf || []).some((c) => c.x === p.x && c.y === y)) y--;
      const r = box.s * 1.35;
      const [x, top] = [box.ox + (p.x + 0.5) * box.s, box.oy + (y - 0.55) * box.s];
      return { r, x: Math.max(r, Math.min(g.canvas.width - r, x)), y: alive > 0 ? Math.max(top, r * (0.2 + alive * 2.3)) : top };
    }

    // ---------- ритуал ----------

    let rite = null;     // показ: { ally, x, y, k — круг, blade — 0 в руке, 1 над лежащим, 2 воткнут, left, fade }
    const graves = new Map(); // потерянный стражник → клетки с пятнами
    const around = (a) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ x: a.x + [0, 1, 0, -1, 1, 1, -1, -1][i], y: a.y + [-1, 0, 1, 0, -1, 1, 1, -1][i] })).filter(d.floor);
    const lost = () => (d.atCamp() ? d.show.camp.allies.filter((a) => a.lost) : []);
    const stains = (a) => graves.get(a.id) || (graves.set(a.id, around(a)), graves.get(a.id));
    const standOver = (e, a) => { stance = { pose: ['attack', 0], dx: (a.x - e.x) * 0.3, dy: (a.y - e.y) * 0.3 - 0.02 }; };
    const riteOf = (a, left) => ({ ally: a.id, x: a.x, y: a.y, left, k: 1, blade: left <= 1 ? 1 : 0 });

    // ---------- события ----------

    const smokeAt = (p, n = 12) => { if (d.sees(p)) d.effect(puffs([p], n, SMOKE, 0.2, 520)); };
    const who = (id) => T().guards[id] || T().guards.tikhon;
    /* Крупные слова не закрывают того, о ком они. */
    const shout = (p, title, text) => d.banner(title, text, p ? [{ x: p.x, y: p.y }] : []);
    const setHidden = (on) => { hidden = on; set({ hidden: on }); const b = dark(); if (b && b.hidden !== undefined) b.hidden = on; };
    async function dusk(to, time) {
      const from = nightNow;
      if (from === to) return;
      await d.tween(time, (t) => { nightNow = from + (to - from) * t; });
      nightNow = to;
      d.relight();
    }

    const shows = {
      moss_in(ev) {
        d.show.camp.moss = false;
        d.effect(Fx.ring({ x: ev.x, y: ev.y }, 1.8, '#ffb46a', 900));
        d.effect(Fx.burst({ x: ev.x, y: ev.y }, ['#ffb46a', '#ffe2b0', '#b4ffcf'], 18, 1));
        d.sound('magic');
        d.log(T().moss.into, 'good');
      },
      async moss_tea() {
        const { hero } = d.show;
        d.effect(Fx.ring({ x: hero.x, y: hero.y }, 2.4, '#ffb46a', 1000));
        d.say(hero, T().moss.word, '#ffd29a', 0.42);
        d.log(T().moss.tea, 'good');
        await d.pause(120);
      },
      final_fetch() { d.banner(...T().fetch); d.log(T().fetch.join('. '), 'bad'); },
      async final_start(ev) {
        if (!final()) set({ part: 1 });
        Art.warm();
        d.banner(T().start[0], T().start[1]);
        d.log(T().start[0], 'bad');
        d.sound('boss_appear');
        d.buzz('hurt');
        const b = dark();
        await d.glance(ev.from, () => {
          smokeAt(ev.from, 18);
          d.effect(Fx.ring({ ...ev.from }, 2, '#a3223f', 900));
          if (b) d.tween(600, (t) => { b.alpha = t; if (t === 1) delete b.alpha; });
        });
      },
      async dark_part(ev) {
        set({ part: ev.part });
        const [title, text] = T().parts[ev.part] || T().start;
        d.banner(title, text);
        d.log(title + '. ' + text, 'bad');
        d.sound('boss_growl');
        d.buzz('hit');
        const b = dark();
        if (b && !hidden) { d.effect(Fx.ring({ x: b.x, y: b.y }, 1.8, '#a3223f', 600)); smokeAt(b, 8); }
        if (ev.part > 1) wake(1300);
        await d.pause(320);
      },
      dark_target(ev) {
        d.log(T().target[ev.goal], ev.goal === 'pot' ? 'bad' : '');
        const b = dark();
        if (b && !hidden) d.say(b, ev.goal === 'pot' ? T().target.potWord : T().target.heroWord, '#ff8a98', 0.38);
        if (ev.goal === 'pot') d.effect(Fx.ring({ x: potOf().x, y: potOf().y }, 1.6, '#ff5a3c', 700));
      },

      // бочка: метка — за ход, остальное одним движением
      async keg_mark(ev) {
        keg = { x: ev.x, y: ev.y, cells: ev.cells || [], puddle: ev.puddle || [] };
        set({ keg: { who: ev.who, ...keg } });
        const at = { x: ev.x, y: ev.y };
        d.log(T().keg.mark, 'bad');
        d.goal();
        if (!known([at, ...keg.cells])) return;
        rising = { ...at, k: 0 };
        d.sound('magic', 0.7);
        d.fly(d.tween(170, (t) => { if (rising) rising.k = t; }));
      },
      async keg_call(ev) {
        const at = { x: ev.x, y: ev.y };
        const { blocks, opaque } = Content.OBJECTS[KEG];
        const o = { type: KEG, ...at, blocks, opaque };
        d.show.map.objects = [...d.bare([at]), o];
        const b = d.being(ev.who);
        const dir = ev.cells && ev.cells.length ? dirOf(at, ev.cells[ev.cells.length - 1]) : b ? dirOf(b, at) : { x: 1, y: 0 };
        d.log(T().keg.call, 'bad');
        if (!d.sees(at) || d.calm) { rising = null; return; }
        rising = rising || { ...at, k: 0 };
        const art = document.createElement('canvas');
        const glow = b && isDark(b) ? b : null;
        if (glow) d.effect({ life: d.ms(300), draw(g, box, t) { // вскинутая рука светится, дым тянется к кругу
          const h = hand(glow);
          const [x, y] = [box.ox + (h.x + 0.5) * box.s, box.oy + (h.y + 0.5) * box.s];
          for (let i = 0; i < 7; i++) { const q = clamp(t * 1.5 - i * 0.07); g.globalAlpha = 0.75 * (1 - t); g.fillStyle = i % 2 ? '#c06aff' : '#ff5a78'; g.beginPath(); g.arc(x + (at.x - h.x) * box.s * q, y + ((at.y - h.y) * q - Math.sin(q * Math.PI) * 0.5) * box.s, box.s * 0.09, 0, TAU); g.fill(); }
        } });
        d.sound('burst', 0.7);
        d.effect(puffs([{ x: at.x - 0.38, y: at.y + 0.3 }, { x: at.x + 0.38, y: at.y + 0.3 }], 5, SMOKE, 0.12, d.ms(420))); // дым по бокам: бочка видна
        await d.tween(290, (t) => {
          const k = 1 - (1 - clamp(t / 0.75)) ** 2.4;
          rising.k = Math.max(rising.k, clamp(t * 5));
          const w = t > 0.6 ? 0.22 * Math.sin((t - 0.6) * 24) * (1 - t) * 2.5 : 0; // встала и качнулась
          o.art = Art.keg(art, { dir, rise: k, lean: [w * (dir.x || 0.6), w * 0.4] });
          o.lift = t > 0.5 && t < 0.9 ? 0.12 * Math.sin((t - 0.5) / 0.4 * Math.PI) : 0;
          if (glow) { stance = { pose: ['attack', 0.05], flip: dir.x ? dir.x < 0 : undefined }; glow.lean = -dir.x * 0.1 * Math.sin(t * Math.PI); }
        });
        delete o.lift;
      },
      async keg_shove(ev) {
        const b = d.being(ev.who);
        const dir = { x: ev.dx, y: ev.dy };
        const o = b && kegAt({ x: b.x + ev.dx, y: b.y + ev.dy });
        shoved = { dir };
        if (o && d.sees(o)) await push(b, o, dir, 210);
        const r = rising;
        if (r) d.tween(300, (t) => { r.k = 1 - t; if (t === 1 && rising === r) rising = null; });
        keg = keg && { ...keg, gone: true }; // линию больше не рисуем, пятно огня — до самой вспышки
      },
      keg_call_break() {
        const at = keg;
        keg = rising = stance = null;
        set({ keg: null });
        d.log(T().keg.broken, 'good');
        if (at && d.sees(at)) { smokeAt(at, 8); d.say(at, T().keg.brokenWord, '#8ff0b0', 0.38); }
      },
      /* Искра пробегает по маслу, огонь идёт волной от середины. */
      async keg_blaze(ev) {
        keg = null;
        set({ keg: null });
        blaze = new Set(ev.cells.map(key));
        const list = ev.cells.filter((c) => !d.show.fires.some((f) => same(f, c)));
        const mid = middle(ev.cells);
        const far = Math.max(1, ...ev.cells.map((c) => Math.hypot(c.x - mid.x, c.y - mid.y)));
        const was = d.show.fires;
        d.log(T().keg.blaze, 'bad');
        if (known(ev.cells) && !d.calm) {
          const start = { x: mid.x - 0.9, y: mid.y + 0.5 };
          d.effect({ life: d.ms(130), draw(g, box, t) {
            for (let i = 0; i < 6; i++) {
              const q = clamp(t - i * 0.05);
              const x = box.ox + (start.x + (mid.x - start.x) * q + 0.5) * box.s;
              const y = box.oy + (start.y + (mid.y - start.y) * q + 0.5 + Math.sin(q * 14) * 0.08) * box.s;
              g.fillStyle = i ? '#ff9a2e' : '#fff6c8';
              const s = box.s * (i ? 0.13 - i * 0.012 : 0.2);
              g.fillRect(x - s / 2, y - s / 2, s, s);
            }
          } });
          await d.pause(110);
          d.sound('fire');
          d.effect({ life: d.ms(260), draw(g, box, t) { // фронт огня
            g.globalAlpha = 0.8 * (1 - t);
            g.strokeStyle = '#ffd04a';
            g.lineWidth = box.s * 0.22 * (1 - t * 0.6);
            g.beginPath();
            g.ellipse(box.ox + (mid.x + 0.5) * box.s, box.oy + (mid.y + 0.5) * box.s, box.s * (0.2 + (far + 0.5) * t), box.s * (0.15 + (far + 0.5) * t * 0.85), 0, 0, TAU);
            g.stroke();
          } });
          const lit = new Set();
          await d.tween(170, (t) => {
            for (const c of list) if (!lit.has(c) && Math.hypot(c.x - mid.x, c.y - mid.y) <= far * t + 0.05) { lit.add(c); d.effect(Fx.burst({ ...c }, ['#ffb53d', '#e0561c', '#fff0a8'], 5, 0.8, 380)); }
            d.show.fires = [...was, ...lit];
          });
        }
        d.show.fires = [...was, ...list];
        const oily = new Set(ev.cells.map(key));
        d.show.map.objects = d.show.map.objects.filter((o) => !(o.type === 'oil_puddle' && oily.has(key(o))));
        d.relight();
      },

      // граница
      async ring_mark(ev) {
        set({ ringMark: { cells: ev.cells, turns: ev.turns, part: ev.part } });
        d.log(T().ring.mark(CampView.turns(ev.turns)), 'bad');
        d.goal();
        if (ev.cells.some((c) => same(c, d.show.hero))) d.hint(T().ring.here, 3500);
        d.sound('growl', 0.7);
        wake(900);
        creep = 0;
        d.effect(Fx.flash(ev.cells.filter(d.known), '#8a5a9c', 420));
        await d.tween(260, (t) => { creep = t; });
      },
      async ring_close(ev) {
        const p = potOf();
        const old = (final() && final().ring) || [];
        const had = new Set(old.map(key));
        const fresh = ev.cells.filter((c) => !had.has(key(c)));
        growth = { cells: new Set(fresh.map(key)), t: 0, far: Math.max(1, ...fresh.map((c) => Math.hypot(c.x - p.x, c.y - p.y))) };
        set({ ring: [...old, ...fresh], ringMark: null });
        d.log(T().ring.close, 'bad');
        d.sound('break_stone');
        wake(1000);
        d.shake(5);
        if (known(fresh)) d.effect(puffs(fresh.filter((c, i) => i % 5 === 0 && d.sees(c)), 3, DUST, 0.2, 500));
        for (const m of ev.moved || []) { // корни выталкивают: плавно едут внутрь
          const b = d.being(m.id);
          if (!b) continue;
          Object.assign(b, m.to);
          if (b.post) b.post = { ...m.to };
          d.fly(d.slide(b, m.from, m.to, 420));
          if (m.id === 'hero') d.hint(T().ring.pushed, 3000);
        }
        const g = growth;
        await d.tween(480, (t) => { g.t = t; });
        if (growth === g) growth = null;
        d.look();
      },

      // ритуал
      async rite_start(ev) {
        const a = d.ally(ev.ally);
        const b = d.being(ev.who);
        if (!a) return;
        set({ rite: { ally: ev.ally, who: ev.who, left: ev.turns || 2 } });
        const { whom } = who(ev.ally);
        rite = { ...riteOf(a, ev.turns || 2), k: 0 };
        shout(a, T().rite.title(whom), T().rite.stop(CampView.turns(ev.turns || 2)));
        d.log(T().rite.line(whom, CampView.turns(ev.turns || 2)), 'bad');
        d.sound('boss_growl');
        d.buzz('hurt');
        d.goal();
        const show = () => {
          smokeAt(a, 12);
          if (!b) return d.tween(420, (t) => { if (rite) rite.k = t; });
          const [dx, dy] = [(a.x - b.x) * 0.3, (a.y - b.y) * 0.3];
          return d.tween(420, (t) => { stance = { pose: t < 0.7 ? ['walk', t] : ['attack', 0], dx: dx * t, dy: dy * t - Math.sin(t * Math.PI) * 0.12 }; if (rite) rite.k = t; });
        };
        if (d.inView(a)) await show(); else await d.glance(a, show);
        if (b) standOver(b, a);
      },
      async rite_step(ev) {
        const a = d.ally(ev.ally);
        if (!a) return;
        rite = rite || riteOf(a, 2);
        set({ rite: { ally: ev.ally, who: ev.who, left: ev.left } });
        d.log(T().rite.line(who(ev.ally).whom, CampView.turns(ev.left)), 'bad');
        shout(a, T().rite.title(who(ev.ally).whom), T().rite.stop(CampView.turns(ev.left)));
        d.sound('magic');
        d.buzz('hurt');
        d.goal();
        const r = rite;
        await d.tween(380, (t) => { r.blade = t * t * (3 - 2 * t); if (t > 0.5) r.left = ev.left; });
        r.left = ev.left;
        d.effect(Fx.ring({ x: a.x, y: a.y }, 1.7, '#ff5a66', 500));
        d.shake(3);
      },
      async rite_break(ev) {
        const a = d.ally(ev.ally);
        const r = rite;
        set({ rite: null });
        stance = null;
        d.goal();
        d.log(T().rite.broken[ev.why] || T().rite.broken.push, 'good');
        shout(a, T().rite.saved(who(ev.ally).name), '');
        d.buzz('good');
        if (!r || !a) { rite = null; return; }
        d.sound('break_glass');
        d.effect(shards({ x: r.x, y: r.y - 0.9 }));
        r.gone = true;
        await d.tween(340, (t) => { r.k = 1 - t; });
        if (rite === r) rite = null;
      },
      async rite_done(ev) {
        const a = d.ally(ev.ally);
        const r = rite || (a && riteOf(a, 1));
        const at = { x: ev.x, y: ev.y };
        rite = r;
        d.log(T().rite.done(who(ev.ally)), 'bad');
        const cells = (ev.cells || []).slice();
        if (r) {
          const from = r.blade;
          await d.tween(140, (t) => { r.blade = Math.max(from, 1) + t * t * t; });
        }
        d.sound('crit');
        d.shake(10);
        d.buzz('hurt');
        d.effect(Fx.ring({ ...at }, 2.1, '#c23a50', 480));
        d.effect(splash(at, cells));
        await d.pause(200);
        graves.set(ev.ally, cells);
        if (a) Object.assign(a, { lost: true, down: true });
        smokeAt(at, 16);
        set({ rite: null });
        stance = null;
        d.look();
        d.goal();
        shout(at, who(ev.ally).lost, T().rite.lostMore);
        if (r) await d.tween(420, (t) => { r.k = 1 - t; r.gone = true; });
        rite = null;
      },

      // сгустки
      async clot_mark(ev) {
        const f = final() || {};
        set({ clots: [...same2(f.clots, ev.id), { id: ev.id, color: ev.color, x: ev.x, y: ev.y, in: 1 }] });
        d.log(T().clot[ev.color].mark, ev.color === 'green' ? '' : 'bad');
        wake(500);
        d.effect(Fx.ring({ x: ev.x, y: ev.y }, 1, ev.color === 'green' ? '#a8f07a' : '#c87aff', 400));
        await d.pause(60);
      },
      async clot_land(ev) {
        const f = final() || {};
        const taken = ev.on !== undefined && ev.on !== null;
        const at = { x: ev.x, y: ev.y };
        if (d.sees(at)) {
          wake(500);
          d.effect({ life: d.ms(230), draw(g, box, t) {
            const from = sproutAt(box, g);
            const [x, y] = [box.ox + (at.x + 0.5) * box.s, box.oy + (at.y + 0.5) * box.s];
            Art.clot(g, from.x + (x - from.x) * t, from.y + (y - from.y) * t - Math.sin(t * Math.PI) * box.s * 0.9, box.s * 0.36, ev.color, t * 900);
          } });
          await d.pause(220);
          d.sound('slime');
          d.effect(Fx.burst(at, ev.color === 'green' ? ['#a8f07a', '#3fa04a'] : ['#c87aff', '#8a3fc0'], 12, 0.9));
        }
        set({ clots: taken ? same2(f.clots, ev.id) : [...same2(f.clots, ev.id), { id: ev.id, color: ev.color, ...at, in: 0 }] });
        if (taken) touched(ev.color, ev.on);
      },
      clot_take(ev) {
        const f = final() || {};
        const c = (f.clots || []).find((q) => q.id === ev.id);
        set({ clots: same2(f.clots, ev.id) });
        touched(c ? c.color : ev.color || 'green', ev.who);
      },

      clot_fade(ev) {
        const f = final() || {};
        const c = (f.clots || []).find((q) => q.id === ev.id);
        set({ clots: same2(f.clots, ev.id) });
        if (c && d.sees(c)) d.effect(Fx.burst({ x: c.x, y: c.y }, ['#a8f07a', '#3fa04a'], 6, 0.5));
      },

      // приёмы арены
      async arena_mark(ev) {
        const f = final() || {};
        set({ marks: [...(f.marks || []).filter((m) => m.trick !== ev.trick), { trick: ev.trick, cells: ev.cells, turns: ev.turns, dx: ev.dx, dy: ev.dy }] });
        d.log(T().tricks[ev.trick][0] + CampView.turns(ev.turns), 'bad');
        d.sound('growl', 0.5);
        wake(800);
        await d.pause(120);
      },
      async arena_act(ev) {
        const f = final() || {};
        const mark = (f.marks || []).find((m) => m.trick === ev.trick) || {};
        set({ marks: (f.marks || []).filter((m) => m.trick !== ev.trick) });
        d.log(T().tricks[ev.trick][1], 'bad');
        const cells = ev.cells.filter(d.sees);
        wake(700);
        if (!cells.length) return;
        const way = heading({ dx: mark.dx, dy: mark.dy, ...ev }); // куда — сказала метка
        if (ev.trick === 'wind') {
          d.sound('swing');
          cells.forEach((c, i) => { if (i % 2 === 0) d.effect(Fx.trail({ x: c.x - way.x, y: c.y - way.y }, { x: c.x + way.x * 1.6, y: c.y + way.y * 1.6 }, '#c8f2ff', 320)); });
          d.shake(3);
          await d.pause(170);
        } else if (ev.trick === 'water') {
          d.sound('slime');
          const a = act = { trick: 'water', cells: ev.cells, t: 0 };
          for (const c of cells) if ((c.x + c.y) % 2) d.effect(Fx.burst({ ...c }, ['#c4ecf8', '#5aa8d8', '#ffffff'], 5, 0.9, 520));
          await d.tween(420, (t) => { a.t = t; });
          act = null;
        } else {
          d.sound('push');
          const n = ev.cells.length;
          const a = act = { trick: 'cart', cells: ev.cells, t: 0 };
          d.effect(dustAll(ev.cells));
          await d.tween(90 + n * 34, (t) => { a.t = t; });
          act = null;
          d.shake(5);
          d.sound('collide', 0.7);
          d.effect(Fx.burst({ ...ev.cells[n - 1] }, ['#5a626f', '#8d97a6', '#ffb04a'], 14, 1));
        }
      },

      // темнота
      async night(ev) {
        set({ night: ev.on });
        d.banner(...T().night[ev.on ? 'on' : 'off']);
        d.log(T().night[ev.on ? 'on' : 'off'].join('. '), ev.on ? 'bad' : 'good');
        d.sound(ev.on ? 'burst' : 'fire', 0.6);
        const p = potOf();
        if (ev.on && d.sees(p)) d.effect(puffs([{ x: p.x, y: p.y }], 12, ['#8a8690', '#55515c'], 0.2, 900));
        d.relight();
        await dusk(ev.on ? 1 : 0, 700);
        d.goal();
      },
      async dark_seen(ev) {
        const b = d.being(ev.id);
        const at = { x: ev.x, y: ev.y };
        if (!nightNow || litAt(at) || !b) { // вышел на свет
          glare = null;
          setHidden(false);
          if (b && !d.calm) { smokeAt(at, 8); d.fly(d.tween(200, (t) => { b.alpha = t; if (t === 1) delete b.alpha; })); }
          return;
        }
        glare = at;
        setHidden(true);
        d.sound('growl', 0.8);
        d.effect({ life: 900, draw(g, box, t) { Art.eyes(g, box.ox + (at.x + 0.5) * box.s, box.oy + (at.y + 0.2) * box.s, box.s * (1 + 0.5 * (1 - clamp(t * 4))), t > 0.6 ? (1 - t) / 0.4 : 1); } }, true);
        await d.pause(110);
        glare = null;
        setHidden(false); // выдал себя: дальше его видно, пока правила снова не скроют
        d.fly(d.tween(160, (t) => { b.alpha = t; if (t === 1) delete b.alpha; }));
      },
      /* Дракошка снова зажёг жаровню, чтобы в темноте был свет. */
      lamp(ev) {
        const at = { x: ev.x, y: ev.y };
        const { blocks, opaque } = Content.OBJECTS.brazier;
        d.show.map.objects = [...d.bare([at]), { type: 'brazier', ...at, blocks, opaque }];
        d.relight();
        if (d.sees(at)) d.effect(Fx.burst(at, ['#ffb53d', '#e0561c', '#fff0a8'], 10, 0.8));
      },
      async dark_hide(ev) {
        const b = d.being(ev.id);
        glare = null;
        if (hidden) return;
        if (b && !d.calm) { smokeAt(b, 10); await d.tween(180, (t) => { b.alpha = 1 - t; }); delete b.alpha; }
        setHidden(true);
        d.log(T().night.hide, 'bad');
      },
      async dark_drink(ev) {
        const b = dark();
        const [text, tone] = T().drink[ev.stage] || T().drink.start;
        d.log(text, tone);
        if (!b) return;
        const at = { x: b.x, y: b.y };
        if (ev.stage === 'start') {
          stance = { pose: 'kneel' };
          set({ drink: true });
          d.goal();
          d.banner(text, T().drink.stop);
          d.sound('potion');
          d.effect(Fx.ring(at, 1.2, '#5fe0c0', 600));
          return void await d.pause(200);
        }
        set({ drink: false });
        if (ev.stage === 'done') {
          d.sound('potion');
          for (let i = 0; i < 3; i++) d.effect(Fx.burst({ x: at.x, y: at.y - 0.2 * i }, ['#5fe0c0', '#c4fff0', '#c23a50'], 8, 0.9, 500 + i * 160));
          await d.pause(180);
        } else {
          d.banner(text, '');
          d.sound('break_glass');
          d.effect(Fx.burst(at, ['#5fe0c0', '#dff2ff', '#ffffff'], 18, 1.1));
          d.shake(3);
          await d.pause(100);
        }
        stance = null;
        d.goal();
      },
      async dark_fall(ev) {
        const b = d.being(ev.id) || dark();
        const at = { x: ev.x, y: ev.y };
        rite = keg = rising = null;
        hidden = false;
        if (b) {
          stance = { pose: 'kneel' };
          d.sound('foe_die');
          d.shake(8);
          d.effect(Fx.ring(at, 2.4, '#a3223f', 900));
          await d.pause(380);
          smokeAt(at, 20);
          await d.tween(620, (t) => { b.alpha = 1 - t; b.lift = t * 0.35; });
          d.drop(b.id);
        }
        d.effect(Fx.ring(at, 3, '#ffe2b0', 1100));
        stance = null;
        d.banner(...T().fall);
        d.log(T().fall.join('. '), 'good');
        d.sound('win');
        d.buzz('good');
        alive = 0;
        await dusk(0, 500);
      },
      async ending(ev) {
        const how = ev.ending || ((d.run.camp || {}).final || {}).ending; // ev.kind занят видом события
        set({ ending: how });
        const p = potOf();
        const warm = how === 'warm';
        d.log(T().ending[how] || T().ending.dark, warm ? 'good' : 'bad');
        d.effect({ life: 1500, draw(g, box, t) { // тепло или тень расходится от котелка
          const [x, y] = [box.ox + (p.x + 0.5) * box.s, box.oy + (p.y + 0.5) * box.s];
          const r = box.s * (1 + 11 * Math.sqrt(t));
          const q = g.createRadialGradient(x, y, 0, x, y, r);
          const rgb = warm ? '255,190,90' : '70,10,40';
          q.addColorStop(0, 'rgba(' + rgb + ',' + 0.55 * (1 - t) + ')');
          q.addColorStop(1, 'rgba(' + rgb + ',0)');
          g.fillStyle = q;
          g.fillRect(x - r, y - r, r * 2, r * 2);
        } });
        await d.pause(500);
      },
    };
    /* Удары, которые Тёмный объявляет заранее: рывок (дальше само движение) и тяжёлый выстрел. */
    function strike(ev) {
      const b = d.being(ev.who);
      const cells = ev.cells.filter(d.sees);
      if (!cells.length) return undefined;
      const last = ev.cells[ev.cells.length - 1];
      d.effect(Fx.flash(cells, '#ff6a86', 260));
      if (ev.attack === 'dark_volley') {
        d.sound('arrow_shot');
        if (b) d.effect(Fx.arrow({ x: b.x, y: b.y }, last, d.ms(170)));
        return d.pause(170).then(() => { d.shake(4); d.effect(Fx.burst({ ...last }, ['#ff6a86', '#5a2440', '#ffd0d8'], 10, 0.8)); });
      }
      d.sound('swing');
      if (b) d.effect(Fx.trail({ x: b.x, y: b.y }, last, '#ff6a86', 320));
      d.effect(puffs(cells, 3, SMOKE, 0.1, 420));
      d.shake(4);
      return d.pause(70);
    }
    function touched(color, id) {
      const b = d.being(id);
      if (!b || !d.noticed(id)) return;
      const green = color === 'green';
      d.say(b, green ? T().clot.up : T().clot.down, green ? '#a8f07a' : '#d6a4ff', 0.4);
      d.effect(Fx.ring({ x: b.x, y: b.y }, 1.2, green ? '#a8f07a' : '#c87aff', 500));
      d.sound(green ? 'magic' : 'slime');
      d.log((id === 'hero' ? 'Вы' : d.nameOf(id)) + ': ' + (green ? T().clot.up : T().clot.down), (id === 'hero') === green ? 'good' : 'bad');
    }
    const dustAll = (cells) => puffs(cells.filter((c, i) => i % 2 === 0 && d.sees(c)), 3, DUST, 0.12, 460);
    /* Куда дует и едет: по полям события, а без них — по порядку клеток. */
    const heading = (ev) => {
      if (ev.dx || ev.dy) return { x: ev.dx || 0, y: ev.dy || 0 };
      const [a, b] = [ev.cells[0], ev.cells[ev.cells.length - 1]];
      const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) || 1;
      if (ev.cells.length > n + 1) return { x: 0, y: 1 }; // не линия, а пятно: от Ростка вниз
      return { x: Math.round((b.x - a.x) / n) || (a.x === b.x && a.y === b.y ? 1 : 0), y: Math.round((b.y - a.y) / n) };
    };

    // ---------- после хода ----------

    /* Состояние сменилось на настоящее. Поля сверх договора правила могут вести сами: final.keg — метка бочки { x, y, cells, puddle } или null,
     * final.hidden — Тёмный скрыт темнотой, clots[].in — ходов до падения (0 — лежит), rite.left, ringMark.turns, marks[].turns. */
    function refresh() {
      const f = final();
      growth = null;
      creep = 1;
      act = blaze = null;
      if (!f) { keg = rising = rite = stance = null; hidden = false; nightNow = 0; return bar(); }
      if (f.keg !== undefined) keg = f.keg || null;
      if (keg && keg.gone) keg = null;
      rising = keg ? { x: keg.x, y: keg.y, k: 1 } : null;
      const night = f.night ? 1 : 0;
      if (nightNow !== night) { nightNow = night; d.relight(); }
      for (const q of f.graves || []) graves.set(q.ally, q.cells);
      if (f.hidden !== undefined) hidden = !!f.hidden && !!night;
      else { const b = dark(); hidden = !!night && !!b && !litAt(b); }
      const a = f.rite && d.ally(f.rite.ally);
      const b = dark();
      rite = a ? riteOf(a, f.rite.left === undefined ? 2 : f.rite.left) : null;
      stance = f.drink ? { pose: 'kneel' } : null;
      if (a && b) standOver(b, a);
      if (f.ending) alive = 0;
      if (!made) { made = true; Art.warm(); }
      bar();
    }
    let made = false;

    function goal() {
      const f = final();
      if (!f || d.show.over) return null;
      const { hero } = d.show;
      if (f.rite) {
        const a = d.ally(f.rite.ally);
        return { level: 2, look: a && { x: a.x, y: a.y }, to: a && { x: a.x, y: a.y }, color: '#ff5a66', text: T().rite.line(who(f.rite.ally).whom, CampView.turns(f.rite.left === undefined ? 2 : f.rite.left)) };
      }
      const on = (cells) => (cells || []).some((c) => same(c, hero));
      if (keg && !keg.gone && on([...keg.cells, ...keg.puddle])) return { level: 2, text: T().keg.goal };
      if (f.ringMark && on(f.ringMark.cells)) return { level: 1, look: potOf(), text: T().ring.goal(CampView.turns(f.ringMark.turns)) };
      if (f.drink) { const b = dark(); return { level: 1, look: b && !hidden ? { x: b.x, y: b.y } : null, text: T().drink.goal }; }
      if (f.night) return { level: 0, text: T().night.goal };
      return null;
    }

    // ---------- полоса здоровья ----------

    const fill = d.el('i');
    const name = d.el('b');
    const box = d.el('div', { id: 'darkbar', hidden: true }, name, d.el('span', {}, fill, d.el('u'), d.el('u')));
    d.stage.append(box);
    let sign = '';
    function bar() {
      const b = d.show && d.show.camp ? dark() : null;
      const on = !!b && b.hp > 0 && !d.show.over;
      const now = on ? [Math.max(0, b.hp), b.maxHp, final().part].join() : '';
      if (now === sign) return;
      sign = now;
      box.hidden = !on;
      d.stage.classList.toggle('dark', on);
      if (d.reseat) d.reseat(); // полоса заняла верх поля
      if (!on) return;
      name.textContent = T().name;
      fill.style.transform = 'scaleX(' + clamp(b.hp / b.maxHp) + ')';
      box.setAttribute('role', 'img');
      box.setAttribute('aria-label', T().name + ', здоровье ' + Math.max(0, b.hp) + ' из ' + b.maxHp);
    }

    // ---------- поле ----------

    const beings = () => {
      const list = lost().map((a) => ({ x: a.x, y: a.y, name: 'final_grave', type: 'final_grave', art: Art.get(who(a.id) && T().guards[a.id] ? 'grave_' + a.id : 'grave_tikhon'), always: true }));
      if (act && act.trick === 'cart') {
        const f = act.t * (act.cells.length - 1);
        const i = Math.min(act.cells.length - 1, Math.floor(f));
        const [a, b] = [act.cells[i], act.cells[Math.min(act.cells.length - 1, i + 1)]];
        list.push({ x: a.x, y: a.y, dx: (b.x - a.x) * (f - i), dy: (b.y - a.y) * (f - i), grow: 1.3, name: 'minecart', type: 'minecart', always: true });
      }
      return list;
    };
    const tileAt = (g, { s, ox, oy }, img, c, grow = 1, k = 1) => { // k — насколько вырос из земли
      if (k <= 0) return;
      const size = s * grow;
      const x = ox + (c.x + 0.5) * s - size / 2;
      const y = oy + (c.y + 1) * s - size * k;
      if (k < 1) g.drawImage(img, 0, 0, img.width, img.height * k, x, y, size, size * k); else g.drawImage(img, x, y, size, size);
    };
    const pick = (c, n = 3) => 1 + (c.x * 7 + c.y * 13) % n;

    function paintGround(g, box) {
      const f = final();
      bar();
      if (!f) return;
      g.save();
      g.imageSmoothingEnabled = false;
      for (const a of lost()) [{ x: a.x, y: a.y }, ...stains(a)].forEach((c) => { if (d.known(c)) g.drawImage(Art.get('stain_' + pick(c)), box.ox + (c.x - 0.1) * box.s, box.oy + (c.y - 0.1) * box.s, box.s * 1.2, box.s * 1.2); });
      const list = ringNow();
      for (const c of list) if (inView(box, g, c) && d.known(c)) {
        const k = growOf(c);
        if (k <= 0) { tileAt(g, box, Art.get('creep_3'), c); continue; }
        tileAt(g, box, Art.get((ringEdge.has(key(c)) ? 'root_' : 'creep_') + pick(c)), c, ringEdge.has(key(c)) ? 1.25 : 1, k);
      }
      if (f.ringMark) {
        const stage = Math.max(1, Math.min(3, 4 - f.ringMark.turns));
        const pulse = d.time ? 0.5 + 0.5 * Math.sin(d.time / 260) : 0.5;
        for (const c of f.ringMark.cells) {
          if (!inView(box, g, c) || !d.known(c)) continue;
          g.fillStyle = 'rgba(150,60,190,' + (0.2 + 0.09 * stage + pulse * 0.1) + ')';
          g.fillRect(box.ox + c.x * box.s, box.oy + c.y * box.s, box.s, box.s);
          tileAt(g, box, Art.get('creep_' + stage), c, 1, creep);
        }
      }
      for (const m of f.marks || []) trickGround(g, box, m);
      if (act && act.trick === 'water') {
        const img = d.sprite('water_high');
        g.globalAlpha = 0.85 * Math.sin(act.t * Math.PI);
        for (const c of act.cells) if (d.known(c)) g.drawImage(img, box.ox + c.x * box.s, box.oy + (c.y - 0.12 * Math.sin(act.t * 9 + c.x)) * box.s, box.s, box.s);
        g.globalAlpha = 1;
      }
      if (act && act.trick === 'cart') rails(g, box, act.cells);
      g.restore();
      for (const c of f.clots || []) if (c.in > 0 && d.known(c)) clotMark(g, box, c);
      if (keg) {
        const wet = new Set(keg.puddle.map(key));
        if (!keg.gone) Fx.telegraph(g, box, { attack: 'keg_roll', cells: keg.cells.filter((c) => d.sees(c) && !wet.has(key(c))), area: [{ x: keg.x, y: keg.y }, ...keg.cells] }, d.time);
        Fx.telegraph(g, box, { attack: 'final_blaze', cells: keg.puddle.filter(d.sees) }, d.time);
      }
      const [mx, my] = [(p) => box.ox + (p.x + 0.5) * box.s, (p) => box.oy + (p.y + 0.68) * box.s];
      if (rising) Art.circle(g, mx(rising), my(rising), box.s * 0.62, d.time, rising.k, { rgb: '170,70,230', points: 7, hop: 2 });
      if (rite) Art.circle(g, mx(rite), my(rite), box.s * 1.5, d.time * (rite.left <= 1 ? 2.4 : 1), rite.k, { hot: rite.left <= 1 ? 1 : 0 });
    }
    function rails(g, box, cells) {
      const way = heading({ cells });
      const img = d.sprite(way.x ? 'rail_ew' : 'rail_ns');
      for (const c of cells) if (d.known(c)) g.drawImage(img, box.ox + c.x * box.s, box.oy + c.y * box.s, box.s, box.s);
    }
    function trickGround(g, box, m) {
      const cells = m.cells.filter((c) => d.known(c) && inView(box, g, c));
      if (m.trick === 'cart') rails(g, box, cells.length ? m.cells : []);
      const way = heading(m);
      Fx.telegraph(g, box, { attack: TRICKS[m.trick] || 'gust', cells, area: [{ x: 0, y: 0 }, way] }, d.time);
    }
    function clotMark(g, box, c) { // круг у зелёного, зубцы у лилового
      const [x, y, r] = [box.ox + (c.x + 0.5) * box.s, box.oy + (c.y + 0.5) * box.s, box.s * 0.42];
      const green = c.color === 'green';
      const turn = d.time / 700;
      g.save();
      g.fillStyle = green ? 'rgba(90,200,90,.28)' : 'rgba(150,60,210,.4)';
      g.strokeStyle = green ? '#a8f07a' : '#d08aff';
      g.lineWidth = box.px * 1.6;
      g.beginPath();
      if (green) g.arc(x, y, r, 0, TAU); else { for (let i = 0; i < 16; i++) { const q = i % 2 ? r * 0.62 : r * 1.08; g[i ? 'lineTo' : 'moveTo'](x + Math.cos(i / 16 * TAU + turn) * q, y + Math.sin(i / 16 * TAU + turn) * q); } g.closePath(); }
      g.fill();
      g.stroke();
      g.restore();
    }

    function paintOver(g, box) {
      const f = final();
      if (!f) return;
      const { s, ox, oy } = box;
      /* Закрытое темнее: за стеной — почти чернота. */
      const list = ringNow();
      if (list.length) {
        for (const [on, a] of [[true, 0.16], [false, 0.62]]) {
          g.fillStyle = 'rgba(8,4,14,' + a + ')';
          for (const c of list) if (ringEdge.has(key(c)) === on && inView(box, g, c) && growOf(c) > 0.5) g.fillRect(ox + c.x * s, oy + c.y * s, s, s);
        }
      }
      if (f.ringMark) for (const c of f.ringMark.cells) {
        if (!inView(box, g, c) || !d.known(c)) continue;
        if ((c.x + c.y * 2) % 3 === 0 || same(c, d.show.hero)) CampArt.title(g, String(f.ringMark.turns), ox + (c.x + 0.8) * s, oy + (c.y + 0.22) * s, s * 0.32, '#e6b8ff');
      }
      if (f.part > 1 && !f.ending) {
        const p = sproutAt(box, g);
        if (p.y > -p.r * 1.5 && p.y < g.canvas.height + p.r) { g.save(); g.globalAlpha = 0.7 + alive * 0.3; Art.sprout(g, p.x, p.y, p.r, d.time, alive, Math.sign(d.show.hero.x - potOf().x)); g.restore(); }
      }
      for (const m of f.marks || []) Fx.countdown(g, box, { attack: TRICKS[m.trick] || 'gust', cells: m.cells.filter((c) => d.known(c) && inView(box, g, c)), in: m.turns });
      for (const c of f.clots || []) if (!(c.in > 0) && d.sees(c)) Art.clot(g, ox + (c.x + 0.5) * s, oy + (c.y + 0.55) * s, s * 0.36, c.color, d.time);
      if (keg && !keg.gone) {
        const wet = new Set(keg.puddle.map(key));
        Fx.countdown(g, box, { attack: 'keg_roll', cells: keg.cells.filter((c) => d.sees(c) && !wet.has(key(c))), in: 1 });
        Fx.countdown(g, box, { attack: 'final_blaze', cells: keg.puddle.filter(d.sees), in: 1 });
        if (d.sees(keg) && !kegAt(keg)) Fx.badge(g, box, keg, '!', '#d08aff');
      }
      if (glare) Art.eyes(g, ox + (glare.x + 0.5) * s, oy + (glare.y + 0.2) * s, s, 1);
      if (rite) paintRite(g, box, dark());
    }
    function paintRite(g, box, b) {
      const { s, ox, oy } = box;
      const [x, y] = [ox + (rite.x + 0.5) * s, oy + (rite.y + 0.5) * s];
      if (!rite.gone) {
        const h = b ? { x: ox + (b.x + 0.5 + (rite.x - b.x) * 0.3) * s, y: oy + (b.y + 0.35 + (rite.y - b.y) * 0.3) * s } : { x, y: y - s };
        const up = clamp(rite.blade);       // из руки — над лежащим
        const down = clamp(rite.blade - 1); // и вниз
        const shiver = d.time && up === 1 && !down ? Math.sin(d.time / 28) * s * 0.02 : 0;
        const side = rite.x < (b ? b.x : rite.x + 1) ? -1 : 1;
        const tip = { x: h.x + side * s * 0.62, y: h.y + s * 0.3 };
        const high = { x, y: y - s * 0.62 };
        const at = { x: tip.x + (high.x - tip.x) * up + shiver, y: tip.y + (high.y - tip.y) * up + (y + s * 0.2 - high.y) * down };
        const a0 = side > 0 ? Math.PI * 0.2 : Math.PI * 0.8;
        g.save();
        g.globalAlpha = clamp(rite.k * 2);
        Art.sword(g, at.x, at.y, s * (0.95 + up * 0.35), a0 + (Math.PI / 2 - a0) * up, up * (d.time ? 0.7 + 0.3 * Math.sin(d.time / 90) : 1));
        g.restore();
        if (up > 0 && !down) for (let i = 0; i < 6; i++) { // искры тянутся к мечу
          const q = ((d.time || 0) / 700 + i / 6) % 1;
          g.globalAlpha = (1 - q) * up;
          g.fillStyle = i % 2 ? '#ff5a66' : '#ffb0a0';
          g.fillRect(x + Math.cos(i * 2.4) * s * (1 - q) * 0.9, y + s * 0.2 - q * s * 1.2, box.px * 2, box.px * 3);
        }
        g.globalAlpha = 1;
        if (!down) Art.count(g, x + (side > 0 ? 1 : -1) * s * 0.85, Math.max(26 * (root.devicePixelRatio || 1) + s * 0.5, y - s * 1.1), s * 0.42, rite.left, d.time);
      }
    }

    return { shows, kindOf, roll, strike, blazed: (cells) => !!blaze && cells.every((c) => blaze.has(key(c))), cold: (name) => Art.cold(d.sprite(name)), dress, veiled, beings, goal, refresh, paintGround, paintOver,
      grand: (ev) => /^(keg_(call|shove|blaze)|rite_|ring_|final_|dark_(part|fall|drink)|night|ending)/.test(ev.kind) || (ev.kind === 'roll' && !!ev.path && !!shoved),
      get night() { return d.atCamp() ? nightNow : 0; }, sign: () => (d.atCamp() && nightNow ? 'n' : '') };
  }

  root.FinalView = { create };
})(window);
