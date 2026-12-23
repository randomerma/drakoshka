/* Стеклянная теплица (docs/biomes.md): стеклянное домино, опора — лоза на поводке. Правила, тексты и показ. Подключать после biomes.js, до places.js.
 * Перенос с арены: docs/zones-result.md; числа те же.
 *
 * Данные state.camp.fx.glass:
 *   frames [{ x, y, at, dx, dy, k, arms }]  рама стоит на клетке. at — ход, в конце которого упадёт (0 — стоит), dx, dy — куда, k — какая она в волне;
 *                                           arms — у угловой: два рукава [[dx, dy], [dx, dy]], волна уходит в другой рукав; у прочих null
 *   shards [{ x, y }]                       осколки: первый вошедший порежется и растопчет их
 *   vines  [{ c, next, nap, bud, prey, hold, at, until, last, rest, burn }]  c — клетки от корня к кончику; next — ход роста; nap — до какого хода спит;
 *                                           bud — клетка ближайшего роста, назначена за ход; prey, hold, last — 'hero' | номер | null
 *   gap                                     ход, в который герой встал в проём
 * ВОЛНА: удар → в конце следующего хода рама падает на 2 клетки от ударившего и толкает раму, до которой достала. Вторая падает ещё через ход, дальше по две
 *   за ход. Каждая следующая бьёт на кость сильнее, до шести. Всю волну наперёд считает run(): её же показывают отметки и бледный след. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./biomes.js'));
  else factory(root.Biomes);
})(typeof self !== 'undefined' ? self : this, function (Biomes) {
  'use strict';

  const { kit } = Biomes;
  const { DIRS, DIRS8, WALL, FLOOR, dist, same, cell, xy, add, no } = kit;
  const LEN = 2;                                                  // сколько клеток накрывает рама
  const MAIN = (k) => [Math.min(6, 3 + k), 8, 0];                 // под рамой
  const SIDE = (k) => [Math.ceil(MAIN(k)[0] / 2), 8, 0];          // осколки по бокам
  const SAVE = { kind: 'dex', dc: 13 };
  const HEAVE = 13;                                               // навалиться, дёрнуть лозу, встать в проём
  const SHARD = [1, 4, 0];
  const VINE = { every: 3, max: 7, start: 3, nap: 6, bite: [1, 8, 0], hold: 3, sense: 7, rest: 6, fire: [3, 8, 0] };
  const PUSHERS = new Set(['beetle', 'brute']);                   // кто из врагов роняет рамы нарочно
  const data = (at) => kit.data(at);

  // ---------- волна: чистый счёт по карте и рамам ----------

  const inside = (s, p) => p.x >= 0 && p.y >= 0 && p.x < s.map.w && p.y < s.map.h;
  const wall = (s, p) => !inside(s, p) || s.map.tiles[p.y * s.map.w + p.x] === WALL;
  const frameAt = (d, p) => d.frames.find((f) => f.x === p.x && f.y === p.y) || null;
  const has = (list, p) => list.some((q) => q.x === p.x && q.y === p.y);
  /* Куда ляжет рама f: клетки и рама, которую она заденет. */
  function reach(s, d, f, dx, dy, gone) {
    const cells = [];
    let next = null;
    for (let i = 1, at = f; i <= LEN && !next; i++) {
      const p = { x: at.x + dx, y: at.y + dy };
      if (wall(s, p) || (dx && dy && (wall(s, { x: p.x, y: at.y }) || wall(s, { x: at.x, y: p.y })))) break;
      cells.push(p);
      const hit = frameAt(d, p);
      if (hit && hit !== f && !gone.has(hit)) next = hit;
      at = p;
    }
    return { cells, next };
  }
  /* Клетки сбоку от упавшей рамы: туда летят осколки. */
  function sidesOf(s, f, dx, dy, cells) {
    const out = [];
    for (const c of cells) for (const [a, b] of DIRS) {
      const p = { x: c.x + a, y: c.y + b };
      const [i, j] = [(p.x - f.x) * dx, (p.y - f.y) * dy];
      if (i + j <= 0 || wall(s, p) || has(cells, p) || has(out, p)) continue;
      if (dx && dy ? Math.abs(i - j) > 1 : (dx ? i : j) > LEN) continue;
      out.push(p);
    }
    return out;
  }
  /* Обычная рама падает дальше по волне, угловая — в свой второй рукав. */
  function turned(f, dx, dy) {
    if (!f.arms || !f.arms.some(([a, b]) => a === -dx && b === -dy)) return [dx, dy];
    return f.arms.find(([a, b]) => a !== -dx || b !== -dy);
  }
  /* Вся волна от рам seeds [{ f, t, k, dx, dy }]: по порядку падения { f, t — ход, k, dx, dy, cells, sides, next }. */
  function run(s, d, seeds) {
    const queue = seeds.map((q, n) => ({ ...q, n }));
    const told = new Set(seeds.map((q) => q.f));
    const gone = new Set();
    const out = [];
    let n = queue.length;
    while (queue.length) {
      let i = 0;
      for (let j = 1; j < queue.length; j++) if (queue[j].t < queue[i].t || (queue[j].t === queue[i].t && queue[j].n < queue[i].n)) i = j;
      const [e] = queue.splice(i, 1);
      gone.add(e.f);
      const { cells, next } = reach(s, d, e.f, e.dx, e.dy, gone);
      out.push({ ...e, cells, sides: sidesOf(s, e.f, e.dx, e.dy, cells), next });
      if (!next || told.has(next)) continue;
      told.add(next);
      const [dx, dy] = turned(next, e.dx, e.dy);
      queue.push({ f: next, t: e.t + (e.k % 2 ? 0 : 1), k: e.k + 1, dx, dy, n: n++ });
    }
    return out;
  }
  /* Волна, которая уже идёт. */
  const wave = (s, d) => (d.frames.some((f) => f.at) ? run(s, d, d.frames.filter((f) => f.at).map((f) => ({ f, t: Math.max(f.at, s.turn), k: f.k, dx: f.dx, dy: f.dy }))) : []);
  /* Куда качнётся рама p от того, кто стоит в a: одна из восьми сторон. */
  function way(a, p) {
    const [dx, dy] = [p.x - a.x, p.y - a.y];
    const n = Math.max(Math.abs(dx), Math.abs(dy)) || 1;
    return [Math.round(dx / n), Math.round(dy / n)];
  }
  function rock(w, f, dx, dy, who, at = w.s.turn + 1, k = 0) {
    Object.assign(f, { at, dx, dy, k });
    w.emit({ kind: 'glass_tap', x: f.x, y: f.y, dx, dy, who });
  }

  // ---------- падение ----------

  const clear = (w, p, type) => { const o = w.obj[cell(p)]; if (o && o.zone && o.type === type) w.obj[cell(p)] = null; };
  function strew(w, d, cells) {
    const { exits } = w.s.map;
    const fresh = cells.filter((p) => w.tiles[cell(p)] === FLOOR && !w.obj[cell(p)] && !w.who[cell(p)] && !has(d.shards, p) && !has(exits, p));
    d.shards.push(...fresh.map(xy));
    return fresh.map(xy);
  }
  function smash(w, e) {
    const d = data(w);
    d.frames.splice(d.frames.indexOf(e.f), 1);
    clear(w, e.f, 'glass_frame');
    const ev = { kind: 'glass_fall', x: e.f.x, y: e.f.y, dx: e.dx, dy: e.dy, k: e.k, cells: e.cells.map(xy), sides: e.sides.map(xy), shards: [] };
    w.emit(ev);
    for (const [cells, dice] of [[e.cells, MAIN(e.k)], [e.sides, SIDE(e.k)]]) for (const p of cells) {
      const who = kit.living(w, cell(p));
      if (!who || !kit.once(w, 'glass', who)) continue;
      if (kit.isHero(w, who) && d.gap === w.s.turn) { w.emit({ kind: 'glass_through', x: p.x, y: p.y }); continue; }
      if (!kit.wham(w, who, dice, 'glass_frame', SAVE) && cells === e.cells) kit.topple(w, who);
      if (w.s.over) return;
    }
    for (const p of e.cells) {
      const o = w.obj[cell(p)];
      if (o && (o.type === 'crate' || o.type === 'urn')) w.smashObject(o);
      else if (o && o.type === 'oil_barrel') { w.removeObject(o); w.spill(o, p); }
    }
    for (const v of d.vines) {
      const j = v.c.findIndex((p, i) => i && has(e.cells, p));
      if (j > 0) chop(w, v, j);
    }
    ev.shards = strew(w, d, e.cells);
  }
  /* Рамы, чей срок пришёл в этот ход. */
  function fallDue(w) {
    const d = data(w);
    const all = wave(w.s, d);
    for (const e of all) {
      if (e.t > w.s.turn) { if (e.t === w.s.turn + 1 && !e.f.at) Object.assign(e.f, { at: e.t, dx: e.dx, dy: e.dy, k: e.k }); continue; }
      smash(w, e);
      if (w.s.over) return;
    }
  }

  // ---------- лоза ----------

  const tip = (v) => v.c[v.c.length - 1];
  const vineAt = (d, p) => d.vines.find((v) => has(v.c, p)) || null;
  const asleep = (s, v) => v.nap > s.turn;
  const holds = (w, d, who) => d.vines.find((v) => v.hold === kit.idOf(w, who)) || null;
  function release(w, v) {
    const who = v.hold === null ? null : kit.byId(w, v.hold);
    if (who) {
      if (kit.isHero(w, who)) { who.mired = false; w.goo[cell(v.at)] = (w.s.goo || []).some((q) => same(q, v.at)) ? 1 : 0; } else who.pinned = false;
      w.emit({ kind: 'glass_loose', who: v.hold });
    }
    Object.assign(v, { last: v.hold, rest: w.s.turn + VINE.rest, hold: null, at: null, until: 0, prey: null, bud: null, next: w.s.turn + VINE.every });
  }
  function trim(w, v, n) {
    for (const p of v.c.splice(n)) clear(w, p, 'glass_vine');
  }
  /* Срубить от n-й клетки; пойманный свободен. */
  function chop(w, v, n) {
    const at = xy(v.c[Math.min(n, v.c.length - 1)]);
    trim(w, v, Math.max(1, n));
    if (!n) v.nap = w.s.turn + VINE.nap;
    if (v.hold !== null) release(w, v);
    Object.assign(v, { bud: null, burn: 0, next: w.s.turn + VINE.every });
    w.emit({ kind: 'glass_cut', id: data(w).vines.indexOf(v), left: v.c.length, ...at });
  }
  function grip(w, v, who) {
    const d = data(w);
    if (!kit.once(w, 'glass_vine', who) || holds(w, d, who) || kit.R.BOSSES.includes(who.type)) return;
    w.emit({ kind: 'glass_grip', who: kit.idOf(w, who), from: xy(tip(v)), x: who.x, y: who.y });
    kit.hurt(w, who, w.dice('damage', 'glass_vine', kit.idOf(w, who), VINE.bite), 'glass_vine');
    if (who.hp <= 0 || w.s.over) return;
    Object.assign(v, { hold: kit.idOf(w, who), at: xy(who), until: w.s.turn + VINE.hold, bud: null });
    if (kit.isHero(w, who)) { who.mired = false; w.goo[cell(who)] = 1; } else who.telegraph = null;
  }
  /* К кому тянется: ближайший бодрствующий; поровну — враг, а не герой. Цель меняется только после роста. */
  function preyOf(w, v) {
    const d = data(w);
    const p = tip(v);
    const ok = (who) => (kit.isHero(w, who) || who.mode !== 'sleep') && dist(who, p) <= VINE.sense && !holds(w, d, who) && !(v.last === kit.idOf(w, who) && w.s.turn < v.rest);
    const old = v.prey === null ? null : kit.byId(w, v.prey);
    if (old && old.hp > 0 && ok(old)) return old;
    let best = null;
    for (const who of kit.beings(w)) if (ok(who) && (!best || dist(who, p) < dist(best, p) || (dist(who, p) === dist(best, p) && kit.isHero(w, best)))) best = who;
    return best;
  }
  /* Закрыв клетку, не разорвать проход: свободные соседи остаются связаны вокруг неё. */
  function roomy(w, p) {
    const ring = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]].map(([x, y]) => { const c = cell(add(p, x, y)); return w.tiles[c] === FLOOR && !w.solid(c); });
    let parts = 0;
    for (let i = 0; i < 8; i += 2) if (ring[i] && !(ring[(i + 7) % 8] && ring[(i + 6) % 8])) parts++;
    return parts <= 1 && ring.some(Boolean);
  }
  const PLAIN = new Set(['rubble', 'bones', 'oil_puddle', 'cobweb']);
  /* Клетка роста к who: на живого, на раму (повалит) или на пустой пол; null — некуда. */
  function budOf(w, v, who) {
    const d = data(w);
    const { map, camp } = w.s;
    const p = tip(v);
    const near = DIRS8.map(([dx, dy]) => ({ q: add(p, dx, dy), dx, dy })).filter(({ q, dx, dy }) => kit.M.inside(q.x, q.y) && w.tiles[cell(q)] === FLOOR && !kit.cut(w, p, dx, dy) && kit.near(w, p, q))
      .sort((a, b) => dist(a.q, who) - dist(b.q, who) || Math.hypot(a.q.x - who.x, a.q.y - who.y) - Math.hypot(b.q.x - who.x, b.q.y - who.y));
    for (const { q, dx, dy } of near) {
      if (dist(q, who) > dist(p, who)) break;
      if (same(q, who)) return xy(q);
      const f = frameAt(d, q);
      if (f && !f.at && reach(w.s, d, f, dx, dy, new Set()).cells.length) return xy(q);
      const o = w.obj[cell(q)];
      if (f || w.who[cell(q)] || (o && !PLAIN.has(o.type)) || w.solid(cell(q))) continue;
      if (map.exits.some((e) => dist(e, q) <= 2) || camp.bushes.some((b) => dist(b, q) <= 1) || (map.finds || []).some((b) => dist(b, q) <= 1) || !roomy(w, q)) continue;
      return xy(q);
    }
    return null;
  }
  /* Предмет эффекта в таблицы хода. Кости и мусор под ним не мешают ему держать клетку. */
  function stand(w, type, p) {
    const o = w.obj[cell(p)];
    if (o && PLAIN.has(o.type)) w.obj[cell(p)] = null;
    kit.prop(w, { type, x: p.x, y: p.y });
  }
  /* Вырасти в клетку q. true — лоза стала длиннее. */
  function grow(w, v, q) {
    const d = data(w);
    const p = tip(v);
    const who = kit.living(w, cell(q));
    if (who) { grip(w, v, who); return false; }
    const f = frameAt(d, q);
    if (f) { if (!f.at) rock(w, f, q.x - p.x, q.y - p.y, 'vine'); return false; }
    const o = w.obj[cell(q)];
    if (w.who[cell(q)] || w.solid(cell(q)) || (o && !PLAIN.has(o.type)) || !roomy(w, q)) return false;
    v.c.push(xy(q));
    d.shards = d.shards.filter((s) => !same(s, q));
    stand(w, 'glass_vine', q);
    w.emit({ kind: 'glass_grow', id: d.vines.indexOf(v), x: q.x, y: q.y });
    if (v.c.length < VINE.max) return true;
    v.nap = w.s.turn + VINE.nap;
    return false;
  }
  const blaze = (s, v) => { const out = []; for (const p of v.c) for (const [dx, dy] of [[0, 0], ...DIRS8]) { const q = { x: p.x + dx, y: p.y + dy }; if (!wall(s, q) && !has(out, q)) out.push(q); } return out; };
  /* Рядом огонь: лоза тлеет ход, потом вспыхивает. */
  function kindle(w, v, id) {
    if (v.burn || v.c.length < 2 || !w.s.fires.length || !v.c.some((p) => w.s.fires.some((f) => dist(f, p) <= 1))) return;
    Object.assign(v, { burn: w.s.turn + 1, bud: null });
    w.emit({ kind: 'glass_smolder', id, ...xy(tip(v)) });
  }
  function growAll(w) {
    const d = data(w);
    for (const [id, v] of d.vines.entries()) {
      if (w.s.over) return;
      kindle(w, v, id); // угли жаровни к концу хода погаснут
      if (v.burn) {
        if (v.burn > w.s.turn) continue;
        const cells = blaze(w.s, v);
        w.emit({ kind: 'glass_blaze', id, cells });
        trim(w, v, 1);
        if (v.hold !== null) release(w, v);
        Object.assign(v, { burn: 0, bud: null, prey: null, nap: w.s.turn + VINE.nap, next: w.s.turn + VINE.nap + VINE.every });
        for (const who of kit.beings(w)) if (!w.s.over && has(cells, who) && kit.once(w, 'glass_fire', who)) kit.wham(w, who, VINE.fire, 'glass_fire', SAVE);
        continue;
      }
      if (v.next !== w.s.turn || v.hold !== null || asleep(w.s, v)) continue;
      if (v.bud) grow(w, v, v.bud);
      Object.assign(v, { bud: null, prey: null, next: w.s.turn + VINE.every });
    }
  }
  /* После врагов: кого держит, к кому тянется, куда вырастет в следующий ход. */
  function plan(w) {
    const d = data(w);
    const { turn } = w.s;
    for (const [id, v] of d.vines.entries()) {
      kindle(w, v, id);
      if (v.burn) continue;
      if (v.hold !== null) {
        const who = kit.byId(w, v.hold);
        if (!who || who.hp <= 0 || !same(who, v.at) || turn >= v.until) release(w, v);
        else continue;
      }
      if (v.nap > turn) continue;
      if (v.nap) { // проснулась
        if (v.c.length >= VINE.max) trim(w, v, VINE.start);
        Object.assign(v, { nap: 0, next: turn + VINE.every });
      }
      if (v.next <= turn) Object.assign(v, { next: turn + VINE.every, bud: null, prey: null });
      const who = preyOf(w, v);
      v.prey = who ? kit.idOf(w, who) : null;
      v.bud = who && v.next === turn + 1 ? budOf(w, v, who) : null;
    }
  }

  // ---------- действия героя ----------

  const ints = (a) => Number.isInteger(a.x) && Number.isInteger(a.y) && kit.M.inside(a.x, a.y);
  const what = (d, a) => ({ f: frameAt(d, a), v: vineAt(d, a) });
  /* Удар или стрела: рама качнётся, лоза срублена. */
  function strike(w, a) {
    if (!ints(a)) return null;
    const { hero } = w.s;
    const d = data(w);
    const { f, v } = what(d, a);
    if (!f && !v) return null;
    const close = kit.near(w, a, hero);
    if (!close) {
      if (hero.kind !== 'bow' || dist(a, hero) < 2) return no('not_adjacent');
      if (dist(a, hero) > w.gear.range) return no('out_of_range');
      if (!w.heroSees(cell(a))) return no('no_sight');
    }
    if (f && f.at) return no('glass_shaking');
    if (v && v.c.length === 1 && asleep(w.s, v)) return no('glass_stump');
    w.emit({ kind: 'attack', who: 'hero', target: null, style: close ? 'melee' : 'shoot', from: xy(hero), to: xy(a) }); // звон боем не считается: спящие спят
    if (f) rock(w, f, ...way(hero, f), 'hero');
    else chop(w, v, v.c.findIndex((p) => same(p, a)));
    return true;
  }
  /* Толчок: навалиться — рама падает сразу; лозу — дёрнуть, и она бросается на врага. */
  function push(w, a) {
    if (!ints(a)) return null;
    const { hero } = w.s;
    const d = data(w);
    const { f, v } = what(d, a);
    if (!f && !v) return null;
    if (!kit.near(w, a, hero)) return no('not_adjacent');
    if (v) {
      const foe = lured(w, v);
      if (!foe) return no('glass_nobody');
      const id = d.vines.indexOf(v);
      w.emit({ kind: 'glass_yank', id, x: a.x, y: a.y });
      if (!kit.heroRoll(w, 'best', HEAVE)) grip(w, v, hero);
      else for (let i = 0; i < 2; i++) { const q = budOf(w, v, foe); if (!q || !grow(w, v, q)) break; }
      Object.assign(v, { bud: null, prey: null, next: w.s.turn + VINE.every });
      return true;
    }
    if (f.at) return no('glass_shaking');
    const [dx, dy] = way(hero, f);
    if (!kit.heroRoll(w, 'str', HEAVE)) {
      rock(w, f, dx, dy, 'hero');
      w.stagger(hero);
      return true;
    }
    const [e] = run(w.s, d, [{ f, t: w.s.turn, k: 0, dx, dy }]);
    smash(w, e);
    if (e.next && !e.next.at) rock(w, e.next, ...turned(e.next, dx, dy), 'glass', w.s.turn + 1, 1);
    return true;
  }
  /* Враг, на которого лоза бросится, если дёрнуть. */
  function lured(w, v) {
    if (asleep(w.s, v) || v.burn || v.hold !== null) return null;
    const d = data(w);
    const p = tip(v);
    const foe = kit.beings(w).slice(1).filter((e) => dist(e, p) <= 2 && !holds(w, d, e)).sort((a, b) => dist(a, p) - dist(b, p) || a.id - b.id)[0];
    return foe && budOf(w, v, foe) ? foe : null;
  }
  const falling = (s, d) => wave(s, d).filter((e) => e.t === s.turn && (has(e.cells, s.hero) || has(e.sides, s.hero)));

  /* Что можно сейчас. У каждой рамы — вся её будущая волна: экран рисует бледный след. */
  let shown = { s: null, list: [] }; // последний расчёт для экрана; правила его не читают
  const FAR = 3; // столько дальних рам предлагаем лучнику
  function options(w) {
    const { s } = w;
    const { hero } = s;
    const out = [];
    shown = { s, list: [] };
    if (s.over || s.choices.length || hero.freeStep || hero.sweep) return out;
    const d = data(w);
    const awake = (p) => { const e = kit.living(w, cell(p)); return !!e && !kit.isHero(w, e) && !e.disguised; };
    const tell = (f) => {
      const [dx, dy] = way(hero, f);
      const list = run(s, d, [{ f, t: s.turn + 1, k: 0, dx, dy }]);
      const foes = new Set(list.flatMap((e) => [...e.cells, ...e.sides]).filter(awake).map(cell));
      return { f, list, foes: foes.size, near: kit.near(w, f, hero), first: foes.size * 10 + list.length };
    };
    const still = d.frames.filter((f) => !f.at && dist(f, hero) <= (hero.kind === 'bow' ? w.gear.range : 1));
    const close = still.filter((f) => kit.near(w, f, hero)).map(tell).sort((a, b) => b.first - a.first);
    const far = [];
    if (hero.kind === 'bow') {
      const taken = new Set(close.flatMap((q) => q.list.map((e) => e.f)));
      for (const q of still.filter((f) => dist(f, hero) > 1 && w.heroSees(cell(f))).map(tell).sort((a, b) => b.first - a.first || dist(b.f, hero) - dist(a.f, hero))) {
        if (far.length >= FAR || q.list.some((e) => taken.has(e.f)) || (!q.foes && q.list.length < 2)) continue;
        far.push(q);
        for (const e of q.list) taken.add(e.f);
      }
    }
    if (!close.length && !far.length) { // мечнику издали видно, что будет, если дойти и ударить
      const lure = d.frames.filter((f) => !f.at && dist(f, hero) > 1 && dist(f, hero) <= 3 && kit.AI.aligned(f, hero) && w.heroSees(cell(f))).map(tell).filter((q) => q.foes).sort((a, b) => dist(a.f, hero) - dist(b.f, hero) || b.first - a.first)[0];
      if (lure) far.push({ ...lure, faint: true });
    }
    if (falling(s, d).length) out.push({ type: 'glass_gap', chance: kit.chanceOf(hero, 'best', HEAVE) });
    for (const q of [...close, ...far]) if (!q.faint) out.push({ type: 'attack', x: q.f.x, y: q.f.y, act: 'glass_hit', foes: q.foes, len: q.list.length });
    for (const q of close) if (q.foes) out.push({ type: 'push', x: q.f.x, y: q.f.y, act: 'glass_heave', foes: q.foes, chance: kit.chanceOf(hero, 'str', HEAVE) });
    shown.list = [...close, ...far];
    for (const v of d.vines) {
      const at = v.c.filter((p) => kit.near(w, p, hero)).sort((a, b) => v.c.indexOf(a) - v.c.indexOf(b));
      if (!at.length || (v.c.length === 1 && asleep(s, v))) continue;
      if (lured(w, v)) out.push({ type: 'push', x: at[0].x, y: at[0].y, act: 'glass_yank', chance: kit.chanceOf(hero, 'best', HEAVE) });
      if (v.hold === 'hero' || v.prey === 'hero') out.push({ type: 'attack', x: at[0].x, y: at[0].y, act: 'glass_chop' });
    }
    return out;
  }

  // ---------- враги ----------

  function turn(w, e) {
    const d = data(w);
    const { s } = w;
    const { hero } = s;
    const v = holds(w, d, e);
    if (v) {
      if (!same(e, v.at)) release(w, v);
      else if (e.telegraph || kit.near(w, e, hero)) e.pinned = true; // бить может, уйти — нет
      else return true;
      return false;
    }
    if (!PUSHERS.has(e.type) || e.mode !== 'chase' || e.telegraph || e.open || e.staggered || e.pinned || hero.staggered || hero.heldBy !== null || holds(w, d, hero)) return false;
    if (dist(e, hero) < 2 || dist(e, hero) > 3 || !w.heroSees(cell(e))) return false;
    for (const f of d.frames) {
      if (f.at || !kit.near(w, e, f)) continue;
      const [dx, dy] = way(e, f);
      const [hit] = run(s, d, [{ f, t: s.turn + 1, k: 0, dx, dy }]);
      if (!has(hit.cells, hero) || !escape(w, d, [...hit.cells, ...hit.sides])) continue;
      rock(w, f, dx, dy, e.id);
      return true;
    }
    return false;
  }
  /* Есть ли герою куда шагнуть из-под рамы. */
  function escape(w, d, cells) {
    const { hero } = w.s;
    const bad = [...cells, ...wave(w.s, d).filter((e) => e.t <= w.s.turn + 1).flatMap((e) => [...e.cells, ...e.sides])];
    return DIRS8.some(([dx, dy]) => { const p = add(hero, dx, dy); return kit.free(w, p) && kit.near(w, hero, p) && !has(bad, p) && !w.isTrap(cell(p)) && !w.fire[cell(p)]; });
  }

  // ---------- что показать ----------

  function marks(w) {
    const { s } = w;
    const d = data(w);
    const best = new Map();
    const put = (p, m) => { const c = cell(p); const old = best.get(c); if (!old || m.in < old.in) best.set(c, { x: p.x, y: p.y, ...m }); };
    const all = wave(s, d);
    for (const e of all) for (const p of e.cells) put(p, { in: e.t - s.turn + 1, kind: e.t === s.turn ? 'glass_fall' : 'glass_next' });
    for (const e of all) if (e.t === s.turn) for (const p of e.sides) put(p, { in: 1, kind: 'glass_spray' });
    const out = [...best.values()];
    for (const v of d.vines) {
      if (v.burn) { for (const p of blaze(s, v)) out.push({ ...p, in: Math.max(1, v.burn - s.turn + 1), kind: 'glass_fire' }); continue; }
      if (v.hold !== null || asleep(s, v)) continue;
      if (v.bud) { out.push({ ...v.bud, in: 1, kind: 'glass_bud' }); continue; }
      const who = v.next > s.turn ? preyOf(w, v) : null;
      const q = who && budOf(w, v, who);
      if (q) out.push({ ...q, in: v.next - s.turn + 1, kind: 'glass_sprout' });
    }
    return out;
  }
  function status(s) {
    const d = data(s);
    if (!d) return null;
    const all = wave(s, d);
    const { hero } = s;
    if (all.some((e) => e.t === s.turn && (has(e.cells, hero) || has(e.sides, hero)))) return { head: 'Рама падает на вас', note: 'отойдите с красного', tone: 'alarm', icon: 'glass_shake' };
    const { vines } = d;
    if (vines.some((v) => v.burn && has(blaze(s, v), hero))) return { head: 'Лоза сейчас вспыхнет', note: 'отойдите', tone: 'alarm', icon: 'vine_bud' };
    if (vines.some((v) => v.hold === 'hero')) return { head: 'Лоза держит вас', note: 'ударьте её или рвитесь прочь', tone: 'alarm', icon: 'vine_bud' };
    if (vines.some((v) => v.bud && same(v.bud, hero))) return { head: 'Лоза схватит вас', note: 'отойдите', tone: 'alarm', icon: 'vine_bud' };
    if (all.length) return { head: 'Рамы падают', note: all.length > 1 ? 'ещё ' + all.length : 'последняя', tone: 'warn', icon: 'glass_shake' };
    if (vines.some((v) => v.prey === 'hero' && !v.nap)) return { head: 'Лоза тянется к вам', note: 'пусть враг будет ближе', tone: 'warn', icon: 'vine_bud' };
    return null;
  }
  function idle(w) {
    const { s } = w;
    const all = wave(s, data(w));
    return all.length > 0 && !all.some((e) => has(e.cells, s.hero) || has(e.sides, s.hero)) && !s.enemies.some((e) => e.mode === 'chase' && !e.prone && dist(e, s.hero) <= 3);
  }
  let clock = 0; // время кадра: рама качается
  function props(s) {
    const d = data(s);
    if (!d) return [];
    const out = d.shards.map((p) => ({ id: 'shards', name: 'glass_shards', x: p.x, y: p.y, avoid: true }));
    for (const f of d.frames) out.push(f.at
      ? { id: 'frame', name: 'glass_shake', x: f.x, y: f.y, tall: true, touch: 'attack', flip: f.dx < 0, tilt: 0.12 * f.dx + 0.05 * Math.sin(clock / 70 + f.x) || 0.001 }
      : { id: 'frame', name: 'glass_frame', x: f.x, y: f.y, tall: true, touch: 'attack' });
    for (const v of d.vines) v.c.forEach((p, i) => out.push({ id: 'vine', name: i === v.c.length - 1 ? 'vine_bud' : 'vine', x: p.x, y: p.y, tall: true, touch: 'attack', ...(v.nap > s.turn ? { alpha: 0.6 } : {}) }));
    return out;
  }

  // ---------- карта ----------

  const DWELLERS = [['beetle', 'larva', 'larva', 'larva'], ['beetle', 'beetle'], ['larva', 'larva', 'larva', 'larva'], ['brute']];
  const KEEPERS = [['brute'], ['beetle', 'beetle']];
  const FRAMES = 16;

  /* Одна попытка; null — не сошлось, реестр зовёт снова. */
  function build(rng) {
    const g = kit.ground(rng, { w: rng.int(26, 28), h: rng.int(31, 34) });
    if (!g.halls({ count: rng.int(4, 5), size: [7, 10], width: 3, loops: 1, cut: 0 })) return null;
    const frames = [];
    if (!first(g, frames)) return null;
    if (!g.dress({ herb: 'pepper', dwellers: DWELLERS, groups: 2, keepers: KEEPERS })) return null;
    const chest = g.finds.find((f) => f.kind === 'chest');
    const guards = g.enemies.filter((e) => dist(e, chest) <= 3);
    if (!guards.some((e) => row(g, frames, e, true))) return null; // к сундуку ведёт ряд с поворотом или длинный
    let rows = 0;
    for (const e of rng.shuffle(g.enemies.filter((q) => !guards.includes(q) && q !== g.first))) if (rows < 2 && !frames.some((f) => dist(f, e) <= 2) && row(g, frames, e, false)) rows++;
    if (!rows) return null;
    const vines = [];
    for (let i = 0; i < 2; i++) vine(g, frames, vines);
    if (vines.length < 2) return null;
    for (let i = 0; i < 3 && frames.length < FRAMES; i++) { // одиночки: уронить на того, кто гонится
      const p = g.spot((q) => dist(q, g.start) > 4 && g.around(q).every(g.isFloor) && lonely(frames, [q]));
      if (p && g.block(p)) frames.push({ ...p, arms: null });
    }
    g.things = { frames, vines };
    return g.done();
  }
  const lonely = (frames, cells) => cells.every((p) => frames.every((f) => dist(f, p) >= 3));
  /* Вход и первый ряд: три рамы от входа вглубь, за последней спят жук и личинки. */
  function first(g, frames) {
    const spots = [];
    for (const r of g.rooms) if (r.y + r.h > g.h / 2) for (const [dx, dy] of DIRS) {
      const along = dx ? r.h : r.w;
      for (let i = 2; i < along - 2; i++) {
        const p = dx ? { x: dx > 0 ? r.x - 1 : r.x + r.w, y: r.y + i } : { x: r.x + i, y: dy > 0 ? r.y - 1 : r.y + r.h };
        const deep = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => add(p, dx, dy, n));
        if (g.isFloor(p) || !g.inner(p) || !deep.every((q) => g.isFloor(q) && g.isFloor(add(q, dy, dx)) && g.isFloor(add(q, -dy, -dx)))) continue;
        if (g.around(p).filter(g.isFloor).length !== 3) continue;
        spots.push({ p, r, dx, dy, deep });
      }
    }
    const up = spots.filter((q) => q.dy < 0); // вверх по экрану ряд виден целиком: внизу кнопки, вбок узко
    if (!up.length) return false;
    const { p, r, dx, dy, deep } = g.rng.pick(up);
    g.floor(p);
    g.exit = { id: 'exit1', to: 'camp', ...p };
    g.start = xy(deep[0]);
    g.entry = r;
    g.take([p, deep[0], ...g.around(deep[0])]);
    const own = [deep[2], deep[4], deep[6]];
    if (!g.block(own)) return false;
    if (!g.foes(['beetle'], [deep[7]], true)) return false;
    g.first = g.enemies[g.enemies.length - 1];
    const flank = [add(deep[7], dy, dx), add(deep[7], -dy, -dx), add(deep[7], dx, dy)];
    for (const q of flank) if (g.free(q) && dist(q, g.exit) > 7) { g.enemies.push({ type: 'larva', ...q, asleep: true }); g.take(q); }
    g.take(deep.filter((q) => g.free(q)));
    frames.push(...own.map((q) => ({ ...xy(q), arms: null })));
    return true;
  }
  /* Ряд рам, который кончается на враге e; голова — с той стороны, откуда приходит герой. long — для сундука: не короче трёх, поворот приветствуется. */
  function row(g, frames, e, long) {
    const steps = g.steps();
    const far = (p) => steps.get(g.at(p));
    let best = null;
    const fit = (p) => g.free(p) && g.around(p).filter(g.isFloor).length >= 5 && dist(p, g.start) >= 4;
    const leg = (p, dx, dy) => g.isFloor(add(p, dx, dy)); // между рамами чисто
    const weigh = (cells, dx, dy) => { // cells — от хвоста к голове; бить будут с клетки перед головой
      const head = cells[cells.length - 1];
      const by = add(head, -dx, -dy);
      if (!g.isFloor(by) || !g.free(by) || far(by) === undefined || far(e) === undefined || cells.length < (long ? 3 : 2) || cells.length + frames.length > FRAMES) return;
      const v = cells.length * 4 + (cells.some((c) => c.arms) ? 5 : 0) + (dy ? 3 : 0) + Math.min(8, far(e) - far(by)) + g.rng.next() * 3;
      if (!best || v > best.v) best = { v, cells: cells.map((c) => ({ x: c.x, y: c.y, arms: c.arms || null })), by };
    };
    for (const [dx, dy] of DIRS8) for (const gap of [1, 2]) {
      const cells = [];
      for (let i = 0; i < 4; i++) {
        const p = add(e, -dx, -dy, gap + 2 * i);
        if (!fit(p) || !lonely(frames, [p]) || !leg(p, dx, dy) || (dx && dy && !DIRS.every(([a, b]) => g.isFloor(add(p, a, b))))) break;
        cells.push(p);
        weigh(cells, dx, dy);
        if ((dx && dy) || i < 1) continue;
        for (const s of [-1, 1]) { // угловая: волна приходит сбоку
          const [ax, ay] = [dy * s, dx * s];
          const bent = cells.slice(0, -1).concat({ ...p, arms: [[-ax, -ay], [dx, dy]] });
          for (let j = 1; j <= 3; j++) {
            const q = add(p, -ax, -ay, 2 * j);
            if (!fit(q) || !lonely(frames, [q]) || !leg(q, ax, ay)) break;
            bent.push(q);
            weigh(bent, ax, ay);
          }
        }
      }
    }
    if (!best || !g.block(best.cells.map(xy))) return false;
    g.take([best.by, ...best.cells.flatMap((c) => g.around(c)).filter((p) => best.cells.filter((c) => dist(c, p) <= 1).length > 1)].filter(g.free));
    frames.push(...best.cells);
    for (const q of g.enemies) if (dist(q, e) <= 3) q.asleep = true;
    return true;
  }
  /* Корень с лозой в три клетки недалеко от рам; рядом жаровня. */
  function vine(g, frames, vines) {
    for (let i = 0; i < 60; i++) {
      const p = g.spot((q) => dist(q, g.start) >= 9 && frames.some((f) => dist(f, q) <= 5) && vines.every((v) => dist(v[0], q) >= 7) && g.bushes.every((b) => dist(b, q) >= 3) && g.finds.every((b) => dist(b, q) >= 3));
      if (!p) return false;
      const [dx, dy] = g.rng.pick(DIRS);
      const cells = [p, add(p, dx, dy), add(p, dx, dy, 2)];
      if (!cells.every((q) => g.free(q) && frames.every((f) => dist(f, q) >= 2) && g.around(q).filter(g.isFloor).length >= 7) || !g.block(cells)) continue;
      vines.push(cells);
      const fire = g.spot((q) => dist(q, cells[1]) === 2 && g.around(q).every(g.isFloor) && frames.every((f) => dist(f, q) >= 2), g.around(cells[1], 2));
      if (fire) g.put('brazier', fire);
      return true;
    }
    return false;
  }
  function init(state) {
    const { frames, vines } = state.map.things;
    return {
      frames: frames.map((f) => ({ ...f, at: 0, dx: 0, dy: 0, k: 0 })), shards: [], gap: -1,
      vines: vines.map((c, i) => ({ c, next: state.turn + VINE.every + i, nap: 0, bud: null, prey: null, hold: null, at: null, until: 0, last: null, rest: 0, burn: 0 })),
    };
  }

  // ---------- показ ----------

  const GLASS = ['#eaffff', '#a8e4ee', '#ffffff', '#7fd8e8'];
  const LEAF = ['#57983a', '#8cc252', '#37722a'];
  const mid = (box, p) => [box.ox + (p.x + 0.5) * box.s, box.oy + (p.y + 0.5) * box.s];
  /* Лежащая рама: полотно стекла от клетки f вдоль dx, dy на len клеток. up — на сколько ещё не легла (1 — стоит). */
  function sheet(g, box, f, dx, dy, len, alpha, up = 0) {
    const n = Math.hypot(dx, dy);
    const [ux, uy] = [dx / n, dy / n];
    const [x, y] = mid(box, f);
    const far = (len * n + 0.42) * box.s * (1 - up);
    const half = 0.42 * box.s;
    const from = 0.1 * box.s;
    const lift = -up * box.s * 1.05;
    const at = (a, b) => [x + ux * a - uy * b, y + uy * a + ux * b + (a > from ? lift : 0)];
    const quad = (a0, a1, b0, b1) => { g.beginPath(); for (const [i, q] of [at(a0, b0), at(a1, b0), at(a1, b1), at(a0, b1)].entries()) g[i ? 'lineTo' : 'moveTo'](...q); g.closePath(); };
    g.save();
    g.globalAlpha = alpha;
    g.fillStyle = 'rgba(168,232,245,.5)';
    quad(from, far, -half, half);
    g.fill();
    g.lineWidth = box.px * 2.5;
    g.strokeStyle = '#dffaff';
    g.stroke();
    g.lineWidth = box.px * 1.5;
    g.beginPath();
    g.moveTo(...at(from, 0));
    g.lineTo(...at(far, 0));
    g.moveTo(...at((from + far) / 2, -half));
    g.lineTo(...at((from + far) / 2, half));
    g.stroke();
    g.restore();
  }
  function chevron(g, box, p, dx, dy, color, size) {
    const [x, y] = mid(box, p);
    const a = Math.atan2(dy, dx);
    const r = box.s * size;
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.lineJoin = 'miter';
    for (const [w, c] of [[box.px * 5, 'rgba(10,20,26,.85)'], [box.px * 2.5, color]]) {
      g.lineWidth = w;
      g.strokeStyle = c;
      g.beginPath();
      g.moveTo(-r * 0.5, -r);
      g.lineTo(r * 0.5, 0);
      g.lineTo(-r * 0.5, r);
      g.stroke();
    }
    g.restore();
  }
  const offered = (d) => (!d.busy && !d.aiming && shown.s === d.run ? shown.list : []);
  /* До удара: бледный след всей волны, стрелки бегут по ней. */
  function paintGround(g, box, d) {
    clock = d.time;
    const list = offered(d);
    for (const [i, q] of list.entries()) for (const e of q.list) {
      if (!d.known(e.f)) continue;
      sheet(g, box, e.f, e.dx, e.dy, e.next ? 1 : e.cells.length, i || q.faint ? 0.35 : 0.7);
    }
    for (const f of data(d.show).frames) if (f.arms && d.known(f)) for (const [dx, dy] of f.arms) { // угловая: медные полозья показывают оба рукава
      const [x, y] = mid(box, f);
      g.fillStyle = '#c98a3c';
      g.fillRect(x + dx * box.s * 0.3 - box.s * (dx ? 0.2 : 0.06), y + dy * box.s * 0.3 - box.s * (dy ? 0.2 : 0.06), box.s * (dx ? 0.4 : 0.12), box.s * (dy ? 0.4 : 0.12));
    }
  }
  function paintOver(g, box, d) {
    const { Fx } = window;
    const list = offered(d);
    for (const [i, q] of list.entries()) {
      const beat = Math.floor(d.time / 170) % (q.list.length + 2);
      q.list.forEach((e, n) => {
        const p = e.cells[0];
        if (!p || !d.known(p)) return;
        const lit = n === beat;
        chevron(g, box, p, e.dx, e.dy, lit ? '#ffffff' : i || q.faint ? 'rgba(160,226,240,.75)' : '#ffd27a', lit ? 0.24 : 0.18);
      });
      const hit = q.list.flatMap((e) => [...e.cells, ...e.sides]);
      for (const e of d.show.enemies) if (d.sees(e) && !e.disguised && has(hit, e)) Fx.aim(g, box, e);
    }
    for (const e of wave(d.show, data(d.show))) if (e.cells[0] && d.known(e.f)) chevron(g, box, e.cells[0], e.dx, e.dy, '#ffffff', 0.16 + 0.04 * Math.sin(d.time / 90)); // волна идёт: куда
    for (const v of data(d.show).vines) { // к кому тянется
      const who = v.prey === null || v.nap > d.show.turn ? null : d.being(v.prey);
      if (!who || !d.sees(tip(v)) || !d.sees(who)) continue;
      const [x0, y0] = mid(box, tip(v));
      const [x1, y1] = mid(box, { x: who.x + (who.dx || 0), y: who.y + (who.dy || 0) });
      g.save();
      g.strokeStyle = v.prey === 'hero' ? 'rgba(255,120,150,.8)' : 'rgba(140,210,90,.8)';
      g.lineWidth = box.px * 1.5;
      g.setLineDash([box.s * 0.1, box.s * 0.12]);
      g.lineDashOffset = -d.time / 60;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
      g.restore();
    }
  }
  function shows(d) {
    const own = () => data(d.show);
    const hit = (p) => (own() ? own().frames.find((f) => same(f, p)) : null);
    return {
      async glass_tap(ev) {
        const f = hit(ev);
        if (f) Object.assign(f, { at: d.show.turn + 1, dx: ev.dx, dy: ev.dy });
        if (!d.sees(ev)) return;
        d.sound('break_glass', 0.35);
        d.effect(window.Fx.ring({ x: ev.x, y: ev.y }, 0.8, '#dffaff', 300));
        if (ev.who !== 'glass') await d.pause(110);
      },
      async glass_fall(ev) {
        const s = own();
        const f = hit(ev);
        if (s && f) s.frames.splice(s.frames.indexOf(f), 1);
        if (![ev, ...ev.cells].some((p) => d.sees(p))) { if (s) s.shards.push(...ev.shards); return; }
        const life = 170;
        d.effect({ life: d.ms ? d.ms(life) : life, draw: (g, box, t) => sheet(g, box, ev, ev.dx, ev.dy, ev.cells.length || 0.3, 0.95, 1 - t * t) });
        await d.pause(life);
        if (s) s.shards.push(...ev.shards);
        const { Fx } = window;
        for (const p of ev.cells) d.effect(Fx.burst({ x: p.x, y: p.y }, GLASS, 14, 1.1, 520));
        d.effect(Fx.flash([...ev.cells], 'rgba(223,250,255,.8)', 220));
        d.effect(Fx.ring(ev.cells[0] || { x: ev.x, y: ev.y }, 1.5, '#dffaff', 380));
        d.sound('break_glass', Math.min(1.3, 0.8 + 0.12 * ev.k));
        d.shake(Math.min(7, 3 + ev.k));
        await d.pause(70);
      },
      glass_through(ev) { d.say(ev, 'мимо!', '#dffaff'); d.sound('miss'); },
      glass_crunch(ev) {
        const s = own();
        if (s) s.shards = s.shards.filter((p) => !same(p, ev));
        if (!d.sees(ev)) return;
        d.effect(window.Fx.burst({ x: ev.x, y: ev.y }, GLASS, 8, 0.6));
        d.sound('break_glass', 0.4);
      },
      async glass_grow(ev) {
        const v = own() && own().vines[ev.id];
        if (v) v.c.push({ x: ev.x, y: ev.y });
        if (!d.sees(ev)) return;
        d.effect(window.Fx.burst({ x: ev.x, y: ev.y }, LEAF, 8, 0.6));
        d.sound('slime', 0.4);
        await d.pause(70);
      },
      async glass_grip(ev) {
        if (!d.sees(ev)) return;
        d.effect(window.Fx.tongue(ev.from, { x: ev.x, y: ev.y }, 300));
        d.say(ev, 'схвачен', '#8cc252');
        d.sound('slime');
        await d.pause(140);
      },
      glass_cut(ev) {
        const v = own() && own().vines[ev.id];
        if (v) v.c.length = Math.min(v.c.length, ev.left);
        if (!d.sees(ev)) return;
        d.effect(window.Fx.burst({ x: ev.x, y: ev.y }, LEAF, 14, 0.9));
        d.sound('swing');
      },
      async glass_blaze(ev) {
        const v = own() && own().vines[ev.id];
        if (v) v.c.length = 1;
        if (!ev.cells.some((p) => d.sees(p))) return;
        d.effect(window.Fx.blast(ev.cells, '#ffb04a'));
        d.sound('fire');
        d.shake(4);
        await d.pause(160);
      },
    };
  }

  const count = (n, one, few, many) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 11 || n % 100 > 14) ? few : many);
  const prey = (o) => (o.foes ? 'заденет ' + count(o.foes, 'врага', 'врагов', 'врагов') : 'упадёт ' + count(o.len, 'рама', 'рамы', 'рам'));

  return Biomes.register('glass', {
    build, init, strike, push, options, marks, status, idle, props, turn,
    index(w) {
      const d = data(w);
      for (const f of d.frames) stand(w, 'glass_frame', f);
      for (const v of d.vines) {
        for (const p of v.c) stand(w, 'glass_vine', p);
        if (v.hold === 'hero' && same(v.at, w.s.hero)) w.goo[cell(v.at)] = 1; // первый шаг прочь уйдёт на то, чтобы вырваться
      }
    },
    before(w) {
      fallDue(w);
      if (!w.s.over) growAll(w);
    },
    after(w) { if (!w.s.over) plan(w); },
    entered(w, who) {
      const d = data(w);
      const i = d.shards.findIndex((p) => same(p, who));
      if (i < 0 || w.dream || who.hp <= 0 || w.s.over) return;
      d.shards.splice(i, 1);
      w.emit({ kind: 'glass_crunch', x: who.x, y: who.y });
      kit.hurt(w, who, w.dice('damage', 'glass_shard', kit.idOf(w, who), SHARD), 'glass_shard');
    },
    /* Влетел в раму — она закачалась от него; влетел в лозу — та схватила. */
    bump(w, who, to) {
      const d = data(w);
      const f = frameAt(d, to);
      const v = f ? null : vineAt(d, to);
      if (f && !f.at) rock(w, f, to.x - who.x, to.y - who.y, kit.idOf(w, who));
      if (!v || v.hold !== null || v.burn || asleep(w.s, v) || holds(w, d, who)) return false;
      grip(w, v, who);
      return true;
    },
    ACTIONS: {
      glass_gap(w) {
        const d = data(w);
        if (!falling(w.s, d).length) return no('glass_calm');
        if (kit.heroRoll(w, 'best', HEAVE)) d.gap = w.s.turn;
        return true;
      },
    },
    /* Без героя: начатая волна допадала, лоза отпустила всех и сжалась. */
    wake(w) {
      const d = data(w);
      const all = wave(w.s, d);
      for (const e of all) { d.frames.splice(d.frames.indexOf(e.f), 1); clear(w, e.f, 'glass_frame'); }
      for (const e of all) strew(w, d, e.cells);
      for (const v of d.vines) {
        if (v.hold !== null) release(w, v);
        trim(w, v, v.burn ? 1 : VINE.start);
        Object.assign(v, { nap: 0, next: w.s.turn + VINE.every, bud: null, prey: null, last: null, rest: 0, burn: 0 });
      }
    },
    leave(w) {
      for (const v of data(w).vines) {
        if (v.hold === 'hero') release(w, v);
        if (v.prey === 'hero') Object.assign(v, { prey: null, bud: null });
      }
    },
    NAMES: { glass_frame: 'Стеклянная рама', glass_shard: 'Осколки', glass_vine: 'Лоза', glass_fire: 'Горящая лоза' },
    texts: {
      enter: 'Под ногами хрустит стекло',
      names: { frame: 'Стеклянная рама', vine: 'Лоза', shards: 'Осколки' },
      about: {
        frame: 'Ударьте раму: через ход она упадёт от вас и повалит следующую',
        vine: 'Лоза растёт к тому, кто ближе, и хватает его. Её можно срубить',
        shards: 'Осколки: первый, кто наступит, порежется',
      },
      acts: {
        glass_gap: ['Встать в проём', 'рама упадёт вокруг вас', 'glass_frame'],
        glass_heave: ['Навалиться', (o) => 'рама упадёт сразу', 'glass_shake'],
        glass_hit: ['Ударить раму', prey, 'glass_frame'],
        glass_yank: ['Дёрнуть лозу', 'схватит врага, а сорвётся — вас', 'vine_bud'],
        glass_chop: ['Рубить лозу', 'отпустит и станет короче', 'vine'],
        lull: ['Смотреть', 'пока рамы падают', 'glass_shards'],
      },
      risk: {
        glass_fall: 'Сейчас сюда упадёт рама. Чтобы шагнуть, нажмите на саму клетку',
        glass_spray: 'Сейчас сюда полетят осколки. Чтобы шагнуть, нажмите на саму клетку',
        glass_bud: 'Сейчас сюда вырастет лоза. Чтобы шагнуть, нажмите на саму клетку',
        glass_fire: 'Сейчас здесь вспыхнет лоза. Чтобы шагнуть, нажмите на саму клетку',
      },
      log: {
        glass_tap: (ev) => (ev.who === 'vine' ? ['Лоза навалилась на раму', 'bad'] : typeof ev.who === 'number' ? ['Рама закачалась: её толкнул враг', 'bad'] : ''),
        glass_fall: '',
        glass_through: ['Рама упала вокруг вас', 'good'],
        glass_crunch: '',
        glass_grow: '',
        glass_grip: (ev) => (ev.who === 'hero' ? ['Лоза схватила вас', 'bad'] : ['Лоза схватила врага', 'good']),
        glass_loose: (ev) => (ev.who === 'hero' ? ['Лоза отпустила вас', 'good'] : ''),
        glass_cut: '',
        glass_yank: 'Вы дёрнули лозу',
        glass_smolder: ['Лоза тлеет и сейчас вспыхнет', 'bad'],
        glass_blaze: 'Лоза сгорела',
      },
      reasons: { glass_shaking: 'Эта рама уже падает', glass_stump: 'Лоза срублена, остался корень', glass_nobody: 'Рядом с кончиком лозы нет врага', glass_calm: 'На вас ничего не падает' },
      deaths: { glass_frame: 'На вас упала стеклянная рама', glass_shard: 'Вы изрезались об осколки', glass_vine: 'Вас задушила лоза', glass_fire: 'Вы сгорели вместе с лозой' },
    },
    view: {
      edge: '#7fb8a8',
      art: ['glass_frame', 'glass_shake', 'glass_shards', 'vine', 'vine_bud'],
      scale: { glass_frame: 1.3, glass_shake: 1.3, vine: 1.1, vine_bud: 1.1 },
      marks: { glass_sprout: { tone: 'calm', rgb: '140,210,90' } },
      looks: {
        glass_fall: ['255,70,40', '#ff8a6c', 'hatch', 'hit'],
        glass_next: ['120,205,230', '#c8f2ff', 'rings', 'hit'],
        glass_spray: ['214,196,150', '#e9dcbc', 'bubbles', 'pop'],
        glass_bud: ['190,60,120', '#ff9cc4', 'jaws', 'claws'],
        glass_fire: ['255,125,20', '#ffb04a', 'flames', 'flame'],
      },
      paintGround, paintOver, shows,
    },
  });
});
