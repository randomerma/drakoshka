/* Затопленная часовня (docs/biomes.md): скамьи на приливе и кольца звона. Договор описания — docs/biomes.md, «Как подключить биом».
 * Подключать после biomes.js, до places.js. Логика без DOM; показ — в view, его зовёт только страница.
 *
 * Данные (Biomes.data): naves [{ x, y, w, h, pool: { x, y, w, h }, vx, vy }] — залы с купелью, vx, vy — куда вода течёт при sign = 1;
 *   pews [{ n, x, y }], bells [{ n, x, y, up }] — up: ход, с которого колокол снова звонит; rings [{ n, x, y, born, echo }];
 *   flood, sign — ход, когда начинается (началась) вода, и её сторона. Всё прочее считается от s.turn: tide(d, turn).
 *
 * ВОДА: T.wet ходов есть, T.dry нет, каждый раз в другую сторону. Колокол зовёт её раньше. Скамья плывёт на T.speed клеток и везёт стоящего,
 *   встречного бьёт и сдвигает. В воде каждый шаг со второй попытки: это обычная вязкая лужа (w.goo).
 * КОЛЬЦА: радиус r = turn - born, живут в своём зале. Дошло до готового колокола — тот отзывается (echo, дальше не будит).
 *   Два кольца бьют один раз, в первый ход, когда сошлись: when(). Свежее кольцо в свой ход не бьёт, поэтому встреча видна заранее.
 * ПОРЯДОК before: кольца → скамьи → смена воды. Кольцо судит по клетке, на которой герой закончил ход. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./biomes.js'));
  else factory(root.Biomes);
})(typeof self !== 'undefined' ? self : this, function (Biomes) {
  'use strict';

  const { kit } = Biomes;
  const { dist, same, add, xy, cell, AI } = kit;
  /* first — до первой воды после входа; call — через сколько придёт позванная; cool — отдых колокола; sweep — на сколько клеток несёт сбитого;
   * toll — как часто звонит шаман; strong — с такой Силой скамью двигают на две клетки. */
  const T = { first: 7, wet: 5, dry: 8, call: 3, speed: 2, ram: [3, 8, 2], slide: [2, 8, 2], ring: [3, 8, 0], dc: 13, reach: 8, cool: 6, sweep: 2, noise: 8, toll: 5, strong: 6 };
  const SIDE = ['n', 'e', 's', 'w'];
  const inside = (r, p) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;
  const naveAt = (d, p) => d.naves.find((n) => inside(n, p)) || null;
  const poolAt = (d, p) => d.naves.find((n) => inside(n.pool, p)) || null;
  const pewAt = (d, p) => d.pews.find((q) => same(q, p)) || null;
  const bellAt = (d, p) => d.bells.find((q) => same(q, p)) || null;
  const floorAt = (s, p) => s.map.tiles[p.y * s.map.w + p.x] === kit.FLOOR;

  // ---------- вода ----------

  /* { wet, left — сколько ходов до перемены, sign — куда несёт сейчас или понесёт в следующий раз }. */
  function tide(d, turn) {
    if (turn < d.flood) return { wet: false, left: d.flood - turn, sign: d.sign };
    const round = T.wet + T.dry;
    const k = (turn - d.flood) % round;
    const sign = Math.floor((turn - d.flood) / round) % 2 ? -d.sign : d.sign;
    return k < T.wet ? { wet: true, left: T.wet - k, sign } : { wet: false, left: round - k, sign: -sign };
  }
  const flow = (n, sign) => [n.vx * sign, n.vy * sign];
  const inWater = (d, turn, p) => tide(d, turn).wet && !!poolAt(d, p) && !pewAt(d, p);
  /* Позвать воду: она придёт через T.call хода, если не ждали раньше. */
  function call(d, turn) {
    const q = tide(d, turn);
    if (q.wet || q.left <= T.call) return false;
    Object.assign(d, { flood: turn + T.call, sign: q.sign });
    return true;
  }
  /* Пути скамей зала на steps клеток, будто на воде никого: Map скамья → клетки. shut(p) — занято ещё чем-то. */
  function course(s, d, n, sign, steps, shut = () => false) {
    const [dx, dy] = flow(n, sign);
    const own = d.pews.filter((p) => p.n === d.naves.indexOf(n)).map((pew) => ({ pew, ...xy(pew), path: [] })).sort((a, b) => (b.x - a.x) * dx + (b.y - a.y) * dy);
    const things = s.map.objects.filter((o) => o.blocks && inside(n.pool, o));
    for (let k = 0; k < steps; k++) for (const q of own) {
      const to = add(q, dx, dy);
      if (q.path.length < k || !inside(n.pool, to) || things.some((o) => same(o, to)) || own.some((r) => same(r, to)) || shut(to)) continue;
      Object.assign(q, to);
      q.path.push(to);
    }
    return new Map(own.map((q) => [q.pew, q.path]));
  }
  /* Вода держит за ноги, скамья — нет. */
  function soak(w) {
    const d = kit.data(w);
    if (!tide(d, w.s.turn).wet) return;
    for (const { pool } of d.naves) for (let y = pool.y; y < pool.y + pool.h; y++) for (let x = pool.x; x < pool.x + pool.w; x++) w.goo[cell({ x, y })] = 1;
    for (const p of d.pews) w.goo[cell(p)] = 0;
  }
  /* Течение несёт на far клеток. Унесённый уже на плаву: следующий шаг свободный. */
  function sweep(w, who, far) {
    const d = kit.data(w);
    const n = poolAt(d, who);
    const [dx, dy] = flow(n, tide(d, w.s.turn).sign);
    for (let i = 0; i < far && who.hp > 0 && !w.s.over; i++) {
      const to = add(who, dx, dy);
      if (!inside(n.pool, to) || pewAt(d, to) || !kit.free(w, to)) break;
      kit.put(w, who, to, 'chapel_wash');
    }
    who.mired = true;
  }
  function float(w, sign, spared) {
    const d = kit.data(w);
    const stopped = new Set();
    for (let k = 0; k < T.speed; k++) {
      const ev = { kind: 'chapel_float', list: [] }; // по клетке за раз: ездок едет вместе со скамьёй
      const riders = [];
      const rams = [];
      w.emit(ev);
      for (const n of d.naves) {
        const [dx, dy] = flow(n, sign);
        for (const p of d.pews.filter((q) => d.naves[q.n] === n).sort((a, b) => (b.x - a.x) * dx + (b.y - a.y) * dy)) {
          const to = add(p, dx, dy);
          if (stopped.has(p) || !inside(n.pool, to) || pewAt(d, to) || w.solid(cell(to))) { stopped.add(p); continue; }
          const gone = riders.some((r) => same(r.who, to)); // стоявший там уже уплывает
          if (w.who[cell(to)] && !gone) {
            const at = kit.living(w, cell(to));
            stopped.add(p);
            if (at && !spared.has(at)) rams.push([at, dx, dy]);
            continue;
          }
          const who = kit.living(w, cell(p));
          ev.list.push({ i: d.pews.indexOf(p), from: xy(p), to });
          Object.assign(p, to);
          if (who) riders.push({ who, to });
        }
      }
      if (!ev.list.length) w.events.splice(w.events.indexOf(ev), 1);
      for (const { who, to } of riders) if (who.hp > 0 && !w.s.over && kit.free(w, to)) kit.put(w, who, to, 'chapel_ride');
      for (const [at, dx, dy] of rams) {
        if (w.s.over) return;
        if (at.hp <= 0 || !kit.once(w, 'chapel_pew', at)) continue;
        w.emit({ kind: 'chapel_ram', ...xy(at), who: kit.idOf(w, at) });
        kit.wham(w, at, T.ram, 'chapel_pew');
        const to = add(at, dx, dy);
        if (at.hp > 0 && !w.s.over && kit.free(w, to)) kit.put(w, at, to, 'chapel_wash');
        at.mired = true;
      }
      if (w.s.over) return;
    }
    soak(w);
  }

  // ---------- кольца ----------

  const radius = (r, turn) => turn + 1 - r.born; // в конце хода turn
  /* Клетки, через которые в этот ход прошли оба кольца. */
  function crossing(s, n, a, b, turn) {
    const [ra, rb, far] = [radius(a, turn), radius(b, turn), dist(a, b)];
    if (ra + rb < far || Math.abs(ra - rb) > far) return [];
    const out = [];
    for (let y = n.y; y < n.y + n.h; y++) for (let x = n.x; x < n.x + n.w; x++) {
      const p = { x, y };
      const [i, j] = [ra - dist(a, p), rb - dist(b, p)];
      if (i >= 0 && j >= 0 && i + j <= 1 && floorAt(s, p)) out.push(p);
    }
    return out;
  }
  /* Ход, когда два кольца впервые сойдутся, и где: { turn, cells } | null. Зависит только от зала и сдвига колец, поэтому помним: спрашивают каждый кадр. */
  const known = new Map();
  function when(s, d, a, b) {
    if (a.n !== b.n) return null;
    const late = Math.max(a.born, b.born);
    const key = [s.map.seed, s.map.w, a.x, a.y, late - a.born, b.x, b.y, late - b.born].join();
    if (!known.has(key)) {
      if (known.size > 400) known.clear();
      let found = null;
      for (let turn = late + 1; !found && radius(a, turn) <= T.reach && radius(b, turn) <= T.reach; turn++) {
        const cells = crossing(s, d.naves[a.n], a, b, turn);
        if (cells.length) found = { after: turn - late, cells };
      }
      known.set(key, found);
    }
    const m = known.get(key);
    return m && { turn: late + m.after, cells: m.cells };
  }
  /* Кольца за ход turn: отжившие тают, сошедшиеся бьют, колокола отзываются. d меняется; woke — кто отозвался. → клетки удара. */
  function grow(s, d, turn, woke = []) {
    const hits = [];
    d.rings = d.rings.filter((r) => radius(r, turn) <= T.reach);
    d.rings.forEach((a, i) => d.rings.slice(i + 1).forEach((b) => {
      const m = when(s, d, a, b);
      if (m && m.turn === turn) for (const p of m.cells) if (!hits.some((q) => same(p, q))) hits.push(xy(p));
    }));
    for (const r of d.rings.filter((q) => !q.echo)) for (const b of d.bells) if (b.n === r.n && b.up <= turn && radius(r, turn) >= 1 && dist(b, r) === radius(r, turn)) {
      b.up = turn + T.cool;
      d.rings.push({ n: b.n, ...xy(b), born: turn, echo: true });
      woke.push(b);
    }
    return hits;
  }
  /* Удары колец начиная с хода turn: [{ in, cells }]; more — ещё не прозвеневшее кольцо. */
  function plan(s, d, turn, turns, more = null) {
    if (!d.rings.length && !more) return [];
    const sim = { naves: d.naves, rings: more ? d.rings.concat(more) : d.rings, bells: d.bells.map((b) => (more && same(b, more) ? { ...b, up: turn + T.cool } : { ...b })) };
    const out = [];
    for (let k = 0; k < turns && sim.rings.length; k++) {
      const cells = grow(s, sim, turn + k);
      if (cells.length) out.push({ in: k + 1, cells });
    }
    return out;
  }
  function sound(w, b, by, { echo = false, late = 0 } = {}) {
    const d = kit.data(w);
    b.up = w.s.turn + T.cool;
    d.rings.push({ n: b.n, ...xy(b), born: w.s.turn + late, echo });
    w.emit({ kind: 'chapel_bell', ...xy(b), by, echo });
    if (echo) return;
    if (call(d, w.s.turn)) w.emit({ kind: 'chapel_call' });
    w.noise(b, T.noise, 'bell');
  }
  function strikeRings(w, cells) {
    const swept = new Set();
    w.emit({ kind: 'chapel_meet', cells });
    for (const who of kit.beings(w)) {
      if (w.s.over) break;
      if (!cells.some((p) => same(p, who)) || !kit.once(w, 'chapel_ring', who)) continue;
      if (kit.wham(w, who, T.ring, 'chapel_ring', { kind: 'con', dc: T.dc }) || who.hp <= 0 || w.s.over) continue;
      kit.topple(w, who);
      if (!inWater(kit.data(w), w.s.turn, who)) continue;
      swept.add(who);
      sweep(w, who, T.sweep);
    }
    return swept;
  }

  // ---------- что может герой ----------

  /* Куда уедет скамья от толчка героя: { to, foe, path } или null. */
  function slideOf(w, p) {
    const d = kit.data(w);
    const { hero } = w.s;
    const [dx, dy] = [p.x - hero.x, p.y - hero.y];
    const far = kit.skill(hero).str >= T.strong ? 2 : 1;
    const { pool } = d.naves[p.n];
    const path = [xy(p)];
    for (let i = 1; i <= far; i++) {
      const to = add(p, dx, dy, i);
      if (!inside(pool, to) || pewAt(d, to)) break;
      const foe = kit.living(w, cell(to));
      if (foe) return { to, foe, path: path.concat(to) };
      if (!kit.free(w, to)) break;
      path.push(to);
    }
    return path.length > 1 ? { to: path[path.length - 1], foe: null, path } : null;
  }
  function push(w, a) {
    const d = kit.data(w);
    const p = pewAt(d, a);
    if (!p || w.who[cell(a)]) return null;
    if (tide(d, w.s.turn).wet) return kit.no('chapel_afloat');
    const q = slideOf(w, p);
    if (!q) return kit.no('chapel_tight');
    const [dx, dy] = [p.x - w.s.hero.x, p.y - w.s.hero.y];
    const to = q.foe ? q.path[q.path.length - 2] : q.to;
    w.emit({ kind: 'chapel_heave', i: d.pews.indexOf(p), from: xy(p), to: xy(to) });
    Object.assign(p, xy(to));
    if (!q.foe) return true;
    w.fought = true;
    kit.wham(w, q.foe, T.slide, 'chapel_pew');
    const next = add(q.foe, dx, dy);
    if (q.foe.hp > 0 && kit.free(w, next)) kit.put(w, q.foe, next, 'pushed');
    kit.topple(w, q.foe);
    return true;
  }
  /* Почему до колокола не достать; '' — достаёт. */
  function reach(w, b) {
    const { hero } = w.s;
    if (kit.near(w, b, hero)) return '';
    if (hero.kind !== 'bow' || dist(b, hero) < 2) return 'not_adjacent';
    return dist(b, hero) > w.gear.range ? 'out_of_range' : w.heroSees(cell(b)) ? '' : 'no_sight';
  }
  function strike(w, a) {
    const { hero, turn } = w.s;
    const b = bellAt(kit.data(w), a);
    if (!b) return null;
    const why = reach(w, b) || (b.up > turn ? 'chapel_quiet' : '');
    if (why) return kit.no(why);
    w.emit({ kind: 'attack', who: 'hero', target: null, style: kit.near(w, b, hero) ? 'melee' : 'shoot', from: xy(hero), to: xy(b) });
    sound(w, b, 'hero');
    return true;
  }
  const ACTIONS = {
    /* Раскачать всем телом: этот колокол звонит в любом случае, при успехе — все готовые в зале, по одному за ход. */
    chapel_swing(w, a) {
      const { hero, turn } = w.s;
      const d = kit.data(w);
      const b = bellAt(d, a);
      if (!b || !kit.near(w, b, hero) || !kit.steady(w)) return kit.no('chapel_far');
      if (b.up > turn) return kit.no('chapel_quiet');
      const ok = kit.heroRoll(w, 'str', T.dc);
      sound(w, b, 'hero');
      if (!ok) { kit.topple(w, hero); return true; }
      d.bells.filter((q) => q !== b && q.n === b.n && q.up <= turn).sort((p, q) => dist(p, b) - dist(q, b)).forEach((q, late) => sound(w, q, 'hero', { echo: true, late }));
      return true;
    },
    /* Плыть: шаг без задержки; не вышло — сносит по течению. */
    chapel_swim(w, a) {
      const { hero, turn } = w.s;
      const to = { x: a.x, y: a.y };
      if (!Number.isInteger(a.x) || !Number.isInteger(a.y) || !inWater(kit.data(w), turn, hero) || hero.mired || !kit.steady(w) || !kit.near(w, hero, to) || !kit.free(w, to)) return kit.no('chapel_noswim');
      if (!kit.heroRoll(w, 'best', T.dc)) { sweep(w, hero, 1); return true; }
      kit.put(w, hero, to, 'chapel_wash');
      hero.mired = true;
      return true;
    },
  };
  /* Путь скамьи под героем до конца этой (или следующей) воды; null — он не на скамье. */
  function voyage(w) {
    const { s } = w;
    const d = kit.data(w);
    const p = pewAt(d, s.hero);
    if (!p) return null;
    const q = tide(d, s.turn);
    return [xy(p), ...course(s, d, d.naves[p.n], q.sign, T.speed * (q.wet ? q.left : T.wet)).get(p)];
  }
  function idle(w) {
    const { s } = w;
    if (s.over || s.choices.length || s.hero.heldBy !== null) return false;
    const path = voyage(w);
    if (!path || path.length < 2 || plan(s, kit.data(w), s.turn, 2).some((m) => m.cells.some((c) => dist(c, s.hero) <= T.speed))) return false;
    return !s.enemies.some((e) => e.hp > 0 && !e.disguised && e.mode !== 'sleep' && dist(e, s.hero) <= 6 && w.heroSees(cell(e)));
  }
  function options(w) {
    const { s } = w;
    const { hero, turn } = s;
    const d = kit.data(w);
    const q = tide(d, turn);
    const out = [];
    for (const b of d.bells.filter((p) => p.up <= turn && dist(p, hero) <= (hero.kind === 'bow' ? w.gear.range : 1)).sort((a, c) => dist(a, hero) - dist(c, hero))) {
      if (reach(w, b)) continue;
      out.push({ type: 'attack', ...xy(b), act: 'chapel_ring', wet: q.wet });
      if (kit.near(w, b, hero) && kit.steady(w)) out.push({ type: 'chapel_swing', ...xy(b), chance: kit.chanceOf(hero, 'str', T.dc) });
    }
    const path = voyage(w);
    if (path && path.length > 1) out.push({ type: 'wait', ...xy(hero), act: idle(w) ? 'chapel_path' : 'chapel_ride', action: { type: 'wait' }, path, wet: q.wet, left: q.left, rgb: '127,224,208' });
    if (!q.wet) {
      for (const p of d.pews) {
        if (!kit.near(w, p, hero) || w.who[cell(p)]) continue;
        const m = slideOf(w, p);
        if (m) out.push({ type: 'push', ...xy(p), act: 'chapel_heave', action: { type: 'push', ...xy(p) }, aim: true, to: m.to, path: m.path });
      }
    } else if (inWater(d, turn, hero) && !hero.mired && kit.steady(w)) {
      for (const [dx, dy] of kit.DIRS8) {
        const to = add(hero, dx, dy);
        if (kit.free(w, to) && kit.near(w, hero, to)) out.push({ type: 'chapel_swim', ...to, aim: true, to, chance: kit.chanceOf(hero, 'best', T.dc) });
      }
    }
    return out;
  }

  // ---------- отметки ----------

  /* Клетки, по которым скоро пройдут скамьи: [{ x, y, in, side }]. */
  function lanes(s, d) {
    const q = tide(d, s.turn);
    if (!q.wet && q.left > 1) return [];
    const wait = q.wet ? 0 : q.left;
    const steps = T.speed * (q.wet ? Math.min(2, q.left) : 1);
    const out = [];
    for (const n of d.naves) {
      const [dx, dy] = flow(n, q.sign);
      const side = kit.DIRS.findIndex(([x, y]) => x === dx && y === dy);
      for (const path of course(s, d, n, q.sign, steps).values()) path.forEach((p, i) => {
        if (!pewAt(d, p) && !out.some((m) => same(m, p) && m.in <= wait + 1 + Math.floor(i / T.speed))) out.push({ ...p, in: wait + 1 + Math.floor(i / T.speed), side });
      });
    }
    return out;
  }
  function marks(w) {
    const { s } = w;
    const d = kit.data(w);
    const out = lanes(s, d).map(({ side, ...m }) => ({ ...m, faint: m.in > 1, kind: 'chapel_pew_' + SIDE[side], area: [{ x: 0, y: 0 }, { x: kit.DIRS[side][0], y: kit.DIRS[side][1] }] }));
    for (const m of plan(s, d, s.turn, T.reach + 1)) for (const p of m.cells) out.push({ ...p, in: m.in, faint: m.in > 1, kind: m.in <= 2 ? 'chapel_ring' : 'chapel_echo' });
    return out;
  }

  // ---------- враги ----------

  /* Шаман — звонарь: идёт к готовому колоколу своего зала. Под удар, от которого уже не уйти, не звонит. */
  function toll(w, e) {
    const { hero, turn } = w.s;
    const d = kit.data(w);
    if (!['chase', 'search', 'investigate'].includes(e.mode) || e.telegraph || e.open) return false;
    if (e.tollAt === undefined) e.tollAt = turn + 1;
    if (turn < e.tollAt || dist(e, hero) <= 1) return false;
    const n = naveAt(d, e);
    const b = n && d.bells.filter((q) => d.naves[q.n] === n && q.up <= turn).sort((p, q) => dist(p, e) - dist(q, e) || cell(p) - cell(q))[0];
    if (!b) return false;
    if (!kit.near(w, e, b)) return AI.kit.moveToward(w, e, [cell(b)]);
    if (plan(w.s, d, turn + 1, 1, { n: b.n, ...xy(b), born: turn }).some((m) => m.cells.some((p) => same(p, hero)))) return false;
    e.tollAt = turn + T.toll;
    sound(w, b, e.id);
    return true;
  }
  /* Слизень — утопленник: в воде ходит каждый ход и на клетку дальше, посуху ползёт через ход, как везде. */
  function drowned(w, e) {
    if (!inWater(kit.data(w), w.s.turn, e)) return false;
    e.rested = true;
    e.mired = true;
    if (e.mode === 'chase' && !e.telegraph && !e.pinned && AI.gap(w, e, w.s.hero) > 2) {
      AI.kit.moveToward(w, e, [cell(w.s.hero)]);
      e.mired = true;
    }
    return false;
  }
  /* Скелеты и шаманы под отмеченное не лезут. */
  const WARY = new Set(['skeleton_archer', 'shaman']);
  function shuns(w, e) {
    if (!WARY.has(e.type)) return null;
    const { s } = w;
    const d = kit.data(w);
    const key = [s.turn, d.rings.length, d.flood].join();
    if (!w.chapel || w.chapel.key !== key) {
      const next = { ...s, turn: s.turn + 1 };
      const cells = new Set(plan(s, d, s.turn + 1, 1).flatMap((m) => m.cells).map(cell));
      for (const m of lanes(next, d)) if (m.in === 1) cells.add(cell(m));
      w.chapel = { key, cells };
    }
    const { cells } = w.chapel;
    return cells.size ? (c) => cells.has(c) : null;
  }

  // ---------- карта ----------

  const DWELLERS = [['shaman', 'slime'], ['skeleton_archer', 'skeleton_archer'], ['slime', 'skeleton_archer'], ['slime', 'slime']];
  const KEEPERS = [['shaman', 'skeleton_archer'], ['shaman', 'slime']];

  /* Купель посреди зала: по бокам сухие мостки в две клетки, с торцов в одну. */
  function nave(g, r, more = {}) {
    const tall = r.h > r.w || (r.h === r.w && g.rng.chance(0.5));
    const pool = tall ? { x: r.x + 2, y: r.y + 1, w: r.w - 4, h: r.h - 2 } : { x: r.x + 1, y: r.y + 2, w: r.w - 2, h: r.h - 4 };
    return { x: r.x, y: r.y, w: r.w, h: r.h, pool, vx: tall ? 0 : 1, vy: tall ? 1 : 0, ...more };
  }
  /* Залы. Первым встаёт большой неф — длинный, с одним входом с торца; сундук у другого торца. Прочие вокруг, каждый соединён с ближайшим из уже
   * стоящих. deep(p) — как далеко клетка от торца со входом. null — не уместились или ход прорезал неф сбоку. */
  function layout(g) {
    const { rng } = g;
    const tall = rng.chance(0.5);
    const [w, h] = tall ? [8, 12] : [12, 8];
    const big = g.room(rng.int(2, g.w - 3 - w), rng.int(2, g.h - 3 - h), w, h);
    const halls = [];
    const want = rng.int(3, 4);
    for (let i = 0; i < 200 && halls.length < want; i++) {
      const [rw, rh] = [rng.int(7, 9), rng.int(7, 9)];
      const r = { x: rng.int(2, g.w - 3 - rw), y: rng.int(2, g.h - 3 - rh), w: rw, h: rh };
      if ([big, ...halls].some((q) => r.x < q.x + q.w + 2 && q.x < r.x + r.w + 2 && r.y < q.y + q.h + 2 && q.y < r.y + r.h + 2)) continue;
      halls.push(g.room(r.x, r.y, rw, rh));
    }
    if (halls.length < 3) return null;
    const mid = (r) => ({ x: r.cx, y: r.cy });
    const near = (r, list) => list.slice().sort((a, b) => dist(mid(a), mid(r)) - dist(mid(b), mid(r)))[0];
    halls.forEach((r, i) => { if (i) g.path(mid(r), mid(near(r, halls.slice(0, i))), 3); });
    const to = near(big, halls);
    const low = tall ? to.cy < big.cy : to.cx < big.cx;
    g.path(tall ? { x: big.cx, y: low ? big.y + 1 : big.y + h - 2 } : { x: low ? big.x + 1 : big.x + w - 2, y: big.cy }, mid(to), 3);
    const deep = (p) => (tall ? (low ? p.y - big.y : big.y + h - 1 - p.y) : low ? p.x - big.x : big.x + w - 1 - p.x);
    if (g.box({ x: big.x - 1, y: big.y - 1 }, w + 2, h + 2).some((p) => !inside(big, p) && g.isFloor(p) && deep(p) > 3)) return null;
    const n = nave(g, big);
    if (!low) Object.assign(n, { vx: -n.vx, vy: -n.vy }); // первая вода несёт к сундуку
    return { halls, big: { r: big, n, deep } };
  }
  function build(rng) {
    const g = kit.ground(rng, { w: 28, h: 34 });
    const plot = layout(g);
    if (!plot) return null;
    const { halls, big } = plot;
    if (!g.gate(halls.slice().sort((a, b) => b.y + b.h - a.y - a.h)[0])) return null;
    const first = nave(g, g.entry);
    const [dx, dy] = [g.start.x - g.entry.cx, g.start.y - g.entry.cy];
    if (first.vx * dx + first.vy * dy > 0) Object.assign(first, { vx: -first.vx, vy: -first.vy }); // от входа вглубь
    const rest = halls.filter((r) => r !== g.entry);
    const naves = [first, big.n, nave(g, rest[0])];
    const [pews, bells] = [[], []];
    for (const [n, q] of naves.entries()) {
      const { pool } = q;
      const banks = g.floors(q).filter((p) => !inside(pool, p) && (q.vy ? p.y > q.y && p.y < q.y + q.h - 1 : p.x > q.x && p.x < q.x + q.w - 1));
      const mine = [];
      const want = n === 1 ? 3 : 2;
      for (const p of rng.shuffle(banks)) {
        if (mine.length === want) break;
        if (n === 0 && !mine.length && (dist(p, g.start) < 2 || dist(p, g.start) > 5)) continue; // первый колокол виден от входа
        if (mine.some((b) => dist(b, p) < (n === 1 ? 4 : 5)) || !g.block(p)) continue;
        mine.push({ n, x: p.x, y: p.y, up: 0 });
      }
      if (mine.length < want) return null;
      bells.push(...mine);
      const lines = rng.shuffle(Array.from({ length: q.vy ? pool.w : pool.h }, (_, i) => i));
      for (const i of lines.slice(0, lines.length - 1)) { // по скамье на ряд, один ряд свободен; стоят там, откуда их понесёт
        const back = rng.int(0, 2);
        const a = (q.vy || q.vx) > 0 ? back : (q.vy ? pool.h : pool.w) - 1 - back;
        const p = q.vy ? { x: pool.x + i, y: pool.y + a } : { x: pool.x + a, y: pool.y + i };
        if (!g.isFloor(p)) return null;
        pews.push({ n, ...p });
        if (g.free(p)) g.take(p);
      }
    }
    const pools = naves.flatMap((q) => g.cells(q.pool));
    const end = g.floors(big.r).filter((p) => big.deep(p) >= 9);
    if (!g.foes(['slime', 'skeleton_archer'], g.floors(big.r).filter((p) => big.deep(p) > 3 && big.deep(p) < 8))) return null;
    const packs = rng.shuffle(DWELLERS);
    for (const r of [rest[0], rest[1]]) if (!g.foes(packs.pop(), g.floors(r))) return null; // третья стайка уже в большом нефе
    g.take(pools); // в купели ничего не стоит: скамьям нужен путь
    if (!g.find('chest', end.filter((p) => !inside(big.n.pool, p)), { keepers: rng.pick(KEEPERS) })) return null;
    const way = g.steps();
    const far = (p) => way.get(g.at(p)) || 0;
    const open = g.floors().filter((p) => g.free(p) && !inside(big.r, p) && far(p) >= 7 && g.around(p).filter(g.isFloor).length >= 5);
    for (const gap of [9, 7, 5]) for (let i = 0; i < 30 && g.bushes.length < 3; i++) g.bush(g.spot((p) => g.bushes.every((b) => dist(b, p) >= gap), open), 'moon');
    if (g.bushes.length < 3) return null;
    if (!g.find(rng.pick(['cart', 'rest']), open.filter((p) => !naves.some((q) => inside(q, p))))) return null;
    const dry = g.floors().filter((p) => !naves.some((q) => inside(q, p)));
    for (let i = rng.int(2, 5); i > 0; i--) { const p = g.spot((q) => g.around(q).every(g.isFloor), dry); if (p) g.put(rng.pick(['rubble', 'bones', 'crate']), p); }
    g.things = { naves, pews, bells };
    return g.done();
  }

  // ---------- показ ----------

  const KINDS = SIDE.map((q) => 'chapel_pew_' + q);
  const GOLD = '255,214,120';
  const turns = (n) => n + ' ' + (n % 10 === 1 && n !== 11 ? 'ход' : n % 10 > 1 && n % 10 < 5 && (n < 11 || n > 14) ? 'хода' : 'ходов');
  const flood = { turn: -1, level: 0 }; // вода прибывает на глазах, пока показ не дошёл до нового хода
  const guess = { run: null, list: [] };
  /* 0 — сухо, 1 — пена: вот-вот придёт, 2 — вода стоит. */
  function levelOf(s) {
    if (flood.turn === s.turn) return flood.level;
    const q = tide(Biomes.data(s), s.turn);
    return q.wet ? 2 : q.left <= 2 ? 1 : 0;
  }
  const shut = (g, { s, ox, oy }, p) => ox + (p.x + 1.5) * s < 0 || oy + (p.y + 1.5) * s < 0 || ox + (p.x - 0.5) * s > g.canvas.width || oy + (p.y - 0.5) * s > g.canvas.height;
  function arrow(g, { s, ox, oy }, x, y, dx, dy, size, color) {
    const [cx, cy, r] = [ox + x * s, oy + y * s, size * s];
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(cx + dx * r, cy + dy * r);
    g.lineTo(cx - dx * r * 0.6 + dy * r * 0.9, cy - dy * r * 0.6 + dx * r * 0.9);
    g.lineTo(cx - dx * r * 0.2, cy - dy * r * 0.2);
    g.lineTo(cx - dx * r * 0.6 - dy * r * 0.9, cy - dy * r * 0.6 - dx * r * 0.9);
    g.fill();
  }
  function paintGround(g, box, d) {
    const st = d.show;
    const data = Biomes.data(st);
    if (!data) return;
    const { s, ox, oy, px } = box;
    const { time } = d;
    const q = tide(data, st.turn);
    const level = levelOf(st);
    const [low, high] = [d.sprite('water_low'), d.sprite('water_high')];
    g.save();
    g.imageSmoothingEnabled = false;
    for (const n of data.naves) {
      const { pool } = n;
      const [dx, dy] = flow(n, q.sign);
      const run = time ? (time / (q.wet ? 700 : 1600)) % 1 : 0.5;
      for (let y = pool.y; y < pool.y + pool.h; y++) for (let x = pool.x; x < pool.x + pool.w; x++) {
        const p = { x, y };
        if (!d.known(p) || shut(g, box, p)) continue;
        const [X, Y] = [ox + x * s, oy + y * s];
        g.fillStyle = 'rgba(8,20,34,.62)'; // дно ниже пола
        g.fillRect(X, Y, s, s);
        if (level > 0) { g.globalAlpha = Math.min(1, level); g.drawImage(low, X, Y, s, s); }
        if (level > 1) { g.globalAlpha = Math.min(1, level - 1); g.drawImage(high, X, Y, s, s); }
        g.globalAlpha = 1;
        g.fillStyle = '#9fb4c4'; // каменный борт
        if (y === pool.y) g.fillRect(X, Y, s, px * 1.5);
        if (y === pool.y + pool.h - 1) g.fillRect(X, Y + s - px * 1.5, s, px * 1.5);
        if (x === pool.x) g.fillRect(X, Y, px * 1.5, s);
        if (x === pool.x + pool.w - 1) g.fillRect(X + s - px * 1.5, Y, px * 1.5, s);
        if (level > 0 && level <= 1.5) { // пена ползёт по дну
          g.fillStyle = 'rgba(235,250,255,.6)';
          for (let i = 0; i < 2; i++) {
            const k = (run + i * 0.45 + x * 0.31 + y * 0.17) % 1;
            g.fillRect(X + (dx ? (dx > 0 ? k : 1 - k) : (i * 0.5 + 0.15)) * (s - px * 4), Y + (dy ? (dy > 0 ? k : 1 - k) : (i * 0.5 + 0.15)) * (s - px * 4), px * 3, px * 2);
          }
        }
        if ((x * dx + y * dy + (dx ? y : x) * 2) % 3 === 0) arrow(g, box, x + 0.5 + dx * (run - 0.5) * 0.7, y + 0.5 + dy * (run - 0.5) * 0.7, dx, dy, 0.2, 'rgba(205,240,255,' + (level > 0 ? 0.75 : 0.3) * Math.sin(Math.PI * run) + ')');
      }
    }
    for (const r of data.rings) {
      const now = st.turn - r.born;
      if (now < 1) continue;
      const n = data.naves[r.n];
      for (let y = n.y; y < n.y + n.h; y++) for (let x = n.x; x < n.x + n.w; x++) {
        const p = { x, y };
        const k = dist(p, r) - now;
        if (k < 0 || k > 1 || now + k > T.reach || !floorAt(st, p) || !d.known(p) || shut(g, box, p)) continue;
        g.fillStyle = 'rgba(' + GOLD + ',' + (k ? 0.1 : 0.34 + 0.1 * Math.sin(time / 160)) + ')';
        g.fillRect(ox + x * s, oy + y * s, s, s);
        if (k) continue;
        g.fillStyle = 'rgba(' + GOLD + ',.95)'; // внешний край: туда оно и растёт
        if (x - r.x === now) g.fillRect(ox + (x + 1) * s - px * 2, oy + y * s, px * 2, s);
        if (r.x - x === now) g.fillRect(ox + x * s, oy + y * s, px * 2, s);
        if (y - r.y === now) g.fillRect(ox + x * s, oy + (y + 1) * s - px * 2, s, px * 2);
        if (r.y - y === now) g.fillRect(ox + x * s, oy + y * s, s, px * 2);
      }
    }
    const img = d.sprite('pew');
    for (const p of data.pews) {
      if (!d.known(p) || shut(g, box, p)) continue;
      const [dx, dy] = flow(data.naves[p.n], q.sign);
      const [x, y] = [p.x + (p.dx || 0), p.y + (p.dy || 0) + (level > 1 && time ? 0.03 * Math.sin(time / 260 + p.x * 2 + p.y) : 0)];
      const free = inside(data.naves[p.n].pool, add(p, dx, dy));
      if (level > 1 && free) { // след за кормой
        g.fillStyle = 'rgba(235,250,255,.75)';
        for (const k of [0.3, 0.5, 0.7]) g.fillRect(ox + (x + (dx ? 0.5 - dx * 0.62 : k)) * s - px, oy + (y + (dy ? 0.5 - dy * 0.62 : k)) * s - px, px * 3, px * 3);
      }
      g.drawImage(img, ox + (x - 0.06) * s, oy + (y - 0.06) * s, s * 1.12, s * 1.12);
      if (free) arrow(g, box, x + 0.5 + dx * 0.56, y + 0.5 + dy * 0.56, dx, dy, 0.2, level > 0 ? '#ffffff' : 'rgba(205,240,255,.75)');
    }
    g.restore();
  }
  function paintOver(g, box, d, { rim, tag }) {
    const st = d.show;
    const data = Biomes.data(st);
    if (!data || d.busy) return;
    const middle = (cells) => cells[cells.length >> 1];
    const b = !d.aiming && !st.over && data.bells.find((q) => q.up <= st.turn && d.near(q));
    if (!b) return;
    if (guess.run !== d.run) Object.assign(guess, { run: d.run, list: plan(st, data, st.turn, T.reach + 2, { n: b.n, ...xy(b), born: st.turn }).slice(0, 1) }); // где сойдётся, если ударить сейчас
    for (const m of guess.list) {
      const cells = m.cells.filter(d.known);
      if (!cells.length) continue;
      rim(g, box, cells, GOLD, d.time, false);
      tag(g, box, middle(cells), String(m.in), '#ffd678');
    }
  }
  function shows(d) {
    const { Fx } = typeof window === 'undefined' ? {} : window;
    const own = () => Biomes.data(d.show);
    const move = (i, from, to, ms) => {
      const p = own().pews[i];
      Object.assign(p, xy(to));
      return d.sees(from) || d.sees(to) ? d.slide(p, from, to, ms) : null;
    };
    return {
      chapel_float(ev) {
        const all = ev.list.map((q) => move(q.i, q.from, q.to, 170)).filter(Boolean);
        if (all.length) d.fly(Promise.all(all)); // ездок едет следующим «move»
      },
      async chapel_heave(ev) {
        d.sound('push');
        await move(ev.i, ev.from, ev.to, 200);
      },
      async chapel_ram(ev) {
        if (!d.sees(ev)) return;
        d.sound('collide');
        d.shake(4);
        d.effect(Fx.burst({ x: ev.x, y: ev.y }, ['#c4ecf8', '#c08840', '#ffffff'], 14, 1));
        await d.pause(90);
      },
      async chapel_bell(ev) {
        const b = bellAt(own(), ev);
        b.up = d.show.turn + T.cool;
        if (!d.sees(ev)) return d.sound('secret', 0.35);
        d.sound('secret', ev.echo ? 0.6 : 1);
        d.effect(Fx.ring({ x: ev.x, y: ev.y }, ev.echo ? 1.2 : 1.8, '#ffd678', 520));
        d.say(ev, 'бом', '#ffe9b0', 0.4);
        await d.pause(110);
      },
      async chapel_meet(ev) {
        const seen = ev.cells.filter(d.sees);
        if (!seen.length) return;
        d.sound('thunder', 0.6);
        d.shake(6);
        d.effect(Fx.flash(seen, '#ffd678', 420));
        for (const p of seen) d.effect(Fx.burst(p, ['#ffe9b0', '#ffd678', '#ffffff'], 5, 0.7));
        await d.pause(170);
      },
      async chapel_tide(ev) {
        const from = levelOf(d.show);
        const near = own().naves.some((n) => inside(n, d.show.hero));
        d.sound('slime', near ? 0.7 : 0.2);
        Object.assign(flood, { turn: d.show.turn, level: from });
        const run = d.tween(near ? 420 : 60, (t) => { flood.level = from + ((ev.wet ? 2 : 0) - from) * t; });
        if (near) await run;
      },
    };
  }

  return Biomes.register('chapel', {
    build,
    init: (state) => ({ ...state.map.things, rings: [], flood: state.turn + T.first, sign: 1 }),
    index(w) {
      for (const b of kit.data(w).bells) kit.prop(w, { type: 'bell', ...xy(b) });
      soak(w);
    },
    before(w) {
      const { s } = w;
      const d = kit.data(w);
      const woke = [];
      const cells = grow(s, d, s.turn, woke);
      for (const b of woke) w.emit({ kind: 'chapel_bell', ...xy(b), by: null, echo: true });
      const swept = cells.length ? strikeRings(w, cells) : new Set();
      if (s.over) return;
      const now = tide(d, s.turn);
      if (now.wet) float(w, now.sign, swept);
      if (s.over) return;
      const next = tide(d, s.turn + 1);
      if (next.wet === now.wet) return;
      w.emit({ kind: 'chapel_tide', wet: next.wet });
      if (next.wet && w.anyFire) for (const n of d.naves) for (let y = n.pool.y; y < n.pool.y + n.pool.h; y++) for (let x = n.pool.x; x < n.pool.x + n.pool.w; x++) w.douse(cell({ x, y }));
    },
    turn: (w, e) => (e.type === 'shaman' ? toll(w, e) : e.type === 'slime' ? drowned(w, e) : false),
    shuns,
    /* Столкнули в воду — уже на плаву: следующий шаг без задержки. */
    entered(w, who, from, willed) {
      const last = w.events.filter((e) => e.kind === 'move' && e.who === 'hero').pop();
      const own = kit.isHero(w, who) ? !!last && last.how === 'walk' : willed;
      if (!own && inWater(kit.data(w), w.s.turn, who)) who.mired = true;
    },
    strike, push, ACTIONS, options, marks, idle,
    /* Врага вбили в колокол: звонит сам. */
    bump(w, who, to) {
      const b = bellAt(kit.data(w), to);
      if (b && b.up <= w.s.turn) sound(w, b, kit.idOf(w, who));
      return false;
    },
    /* Без героя: кольца стихли, скамьи доплыли, куда несло. Тех, на ком сидят, не трогаем. */
    wake(w, missed) {
      const { s } = w;
      const d = kit.data(w);
      const busy = (p) => !!w.who[cell(p)] || w.solid(cell(p));
      d.rings = [];
      for (let turn = s.turn - Math.min(missed, 2 * (T.wet + T.dry)); turn < s.turn; turn++) {
        const q = tide(d, turn);
        if (!q.wet) continue;
        for (const n of d.naves) for (const [p, path] of course(s, d, n, q.sign, T.speed, busy)) if (path.length && !busy(p)) {
          const to = path.filter((c, i) => path.slice(0, i + 1).every((k) => !d.pews.some((r) => r !== p && same(r, k)))).pop();
          if (to) Object.assign(p, xy(to));
        }
      }
      w.index();
    },
    status(s) {
      const d = Biomes.data(s);
      const { hero } = s;
      const q = tide(d, s.turn);
      const n = naveAt(d, hero);
      const icon = n ? { icon: 'arrow', turn: kit.DIRS.findIndex(([x, y]) => x === flow(n, q.sign)[0] && y === flow(n, q.sign)[1]) } : { icon: q.wet ? 'water_high' : 'water_low' };
      const head = q.wet ? 'Вода ещё ' + turns(q.left) : 'Вода через ' + turns(q.left);
      const hit = n && plan(s, d, s.turn, 2).find((m) => m.cells.some((p) => same(p, hero)));
      if (hit) return { head: 'Здесь сойдётся звон', note: 'отойдите; устоите: ' + Math.round(kit.chanceOf(hero, 'con', T.dc) * 100) + '%', tone: 'alarm', ...icon };
      const ram = n && lanes(s, d).find((m) => same(m, hero) && m.in <= 2);
      if (ram) return { head, note: 'сюда плывёт скамья, отойдите', tone: 'alarm', ...icon };
      const pew = pewAt(d, hero);
      const note = !n ? 'в залах со скамьями' : pew ? (q.wet ? 'скамья везёт вас по стрелке' : 'скамья повезёт вас по стрелке') : q.wet ? 'в ней шаг за два хода' : 'понесёт скамьи по стрелке';
      return { head, note, tone: q.wet || q.left <= 2 ? 'warn' : '', ...icon };
    },
    props(s) {
      const d = Biomes.data(s);
      const hidden = { name: 'pew', high: 0.01, alpha: 0 }; // скамьи рисует paintGround: поверх воды
      const out = d.bells.map((b) => ({ id: 'bell', name: b.up > s.turn ? 'bell_low' : 'bell', ...xy(b), tall: true, touch: 'attack', left: Math.max(0, b.up - s.turn), color: '#ffd678' }));
      for (const p of d.pews) out.push({ id: 'pew', ...hidden, ...xy(p) });
      if (tide(d, s.turn).wet) for (const m of lanes(s, d)) if (m.in === 2) out.push({ ...hidden, name: 'water_high', x: m.x, y: m.y, avoid: true }); // из воды выходят два хода
      return out;
    },
    NAMES: { chapel_pew: 'Скамья', chapel_ring: 'Звон' },
    texts: {
      enter: 'Колокол зовёт воду',
      names: { bell: 'Колокол', pew: 'Скамья' },
      about: {
        bell: 'Колокол зовёт воду. От него бежит кольцо. Где сойдутся два кольца, всех валит с ног',
        bell_low: 'Колокол отзвонил. Число — через сколько ходов зазвонит снова',
        pew: 'Скамья. Встаньте на неё: придёт вода и повезёт вас по стрелке',
        water_high: 'Здесь скоро проплывёт скамья. Чтобы шагнуть, нажмите на саму клетку',
      },
      acts: {
        lull: ['Плыть', 'скамья довезёт', 'pew'],
        chapel_ride: ['Плыть', (o) => (o.wet ? 'на 2 клетки' : 'вода через ' + turns(o.left)), 'pew'],
        chapel_ring: ['Ударить в колокол', (o) => (o.wet ? 'побежит кольцо' : 'придёт вода'), 'bell'],
        chapel_swing: ['Раскачать', 'отзовутся все', 'bell'],
        chapel_heave: ['Толкнуть скамью', 'выбрать, куда', 'pew'],
        chapel_swim: ['Грести', 'шаг без задержки', 'water_high'],
      },
      risk: { chapel_ring: 'Здесь сейчас сойдётся звон. Чтобы шагнуть, нажмите на саму клетку', ...Object.fromEntries(KINDS.map((k) => [k, 'Сюда сейчас приплывёт скамья. Чтобы шагнуть, нажмите на саму клетку'])) },
      log: {
        chapel_bell: (ev) => (typeof ev.by === 'number' ? ['Шаман звонит в колокол', 'bad'] : ev.echo ? 'Колокол отозвался' : ''),
        chapel_call: 'Вода услышала звон и скоро придёт',
        chapel_tide: (ev) => (ev.wet ? 'Пришла вода: скамьи поплыли' : 'Вода ушла'),
        chapel_meet: '', chapel_float: '', chapel_ram: '', chapel_heave: '',
      },
      reasons: {
        chapel_quiet: 'Колокол ещё гудит, подождите', chapel_far: 'До колокола не достать', chapel_afloat: 'Скамья плывёт сама: встаньте на неё',
        chapel_tight: 'Скамье туда не проехать', chapel_noswim: 'Сейчас не поплыть',
      },
      deaths: { chapel_pew: 'Вас сбила плывущая скамья', chapel_ring: 'Вас сразил звон колоколов' },
    },
    view: {
      edge: '#6d8fb0', art: ['pew', 'bell', 'bell_low', 'water_low', 'water_high'],
      marks: { chapel_echo: { tone: 'calm', rgb: GOLD } },
      looks: { chapel_ring: ['255,80,130', '#ff9ac0', 'hatch', 'pop'], ...Object.fromEntries(KINDS.map((k) => [k, ['255,140,60', '#ffc080', 'chevrons', 'hit']])) },
      shows, paintGround, paintOver,
    },
    parts: { T, tide, plan, lanes, voyage, inWater, pewAt }, // для тестов
  });
});
