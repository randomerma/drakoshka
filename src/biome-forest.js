/* Старый лес (docs/biomes.md): лес идёт по следам героя, подрубленные деревья падают, волки. Договор описания — docs/biomes.md, «Как подключить биом».
 * Подключать после biomes.js, до places.js.
 *
 * ДАННЫЕ (state.camp.fx.forest)
 *   trees [{ id, x, y, cut, woke }] — cut: подрублено, больше не ходит; woke — ход, когда шагнуло; next — следующий номер
 *   steps [{ x, y }] — последние следы, свежий в конце; old — те, что были раньше: дорога героя сюда; still — сколько ходов герой не сходит с места
 *   spot { x, y, at, from, id } | null — на этом следе лезут корни, в ход at здесь встанет дерево id (null — выйдет из чащи) с клетки from
 *   down [{ id, dx, dy, at, n }] — дерево валится, ствол на n клеток; logs [{ x, y, dx, dy, n }] — лежащие стволы, только вид; grips [{ x, y, till }] — корни держат: первый шаг пропадёт
 *   rest — раньше этого хода лес не шагает; loot: 0 | 1 — сундук открыт, лес торопится | 2; lurk, chop — раньше этих ходов не затаиться, врагу не рубить
 *   fires — горящие жаровни; keep [{ x, y, r }] — сюда деревья не встают; chest, exit
 *
 * ПРАВИЛА. Дерево встаёт на след, только пока герой его не видит: увидел его — замерло (того, кто выходит из чащи, взглядом не остановить). Проход целиком не запирается никогда (keeps).
 * У огня лес не шагает, а волки подходят только прыжком. Корни видно за два хода (под ногами — за три), падение — за ход. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./biomes.js'));
  else factory(root.Biomes);
})(typeof self !== 'undefined' ? self : this, function (Biomes) {
  'use strict';

  const { kit } = Biomes;
  const { AI, R, Items, Foes, dist, near, cell, point, same, xy, add, DIRS8, FLOOR } = kit;

  const T = {
    first: 3, warn: 2, under: 3,        // первый шаг леса; за сколько ходов видно корни; то же под ногами
    calm: 4, hunt: 1,                   // передышка между шагами: тихо; погоня или добыча
    steps: 8, old: 60, back: 2, far: 7, // сколько следов видно и помнится; след не ближе и не дальше от героя
    still: 3, alarm: 8,                 // застоялся; в скольких клетках должен быть враг
    seek: 14, thicket: 6, max: 16,      // откуда приходит дерево, из чащи; сколько их бывает
    root: [1, 8, 0], rootDc: 16, grip: 2,
    fall: [4, 8, 0], fallDc: 13, len: 3, heaveDc: 13, shot: 6,
    lurkDc: 13, lurk: 3, lurkEvery: 4, chopEvery: 6,
    fire: 3, scare: 2,                  // ближе к огню не встают деревья; не подходят волки
    leap: 3, scent: 2,
  };
  const DWELLERS = [['wolf', 'wolf', 'wolf'], ['wolf', 'wolf'], ['rats', 'rats', 'rats', 'rats']];
  const KEEPERS = [['wolf', 'wolf'], ['raider']];
  AI.ROOTED.add('forest_leap'); // сдвинули волка — прыжок сорван

  // ---------- карта ----------

  function build(rng) {
    const g = kit.ground(rng, { w: 28, h: 34 });
    const rooms = g.halls({ count: 5, size: [6, 8], width: 3, loops: 1, cut: 2 });
    if (!rooms || !g.gate()) return null;
    // узкая тропка: её лес закрывает одним деревом, обход есть всегда
    const [a, b] = rng.shuffle(rooms.filter((r) => r !== g.entry)).slice(0, 2);
    g.path({ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }, 1);
    const trees = [];
    const plant = (p, cut) => !!p && g.block(p) && !!trees.push({ ...p, cut });
    const airy = (p) => g.around(p).every(g.isFloor);
    // у входа — подрубленные: первый урок без врагов
    const door = g.floors({ x: g.start.x - 6, y: g.start.y - 6, w: 13, h: 13 });
    for (let i = 0; i < 3; i++) plant(g.spot((p) => dist(p, g.start) >= 2 && dist(p, g.start) <= 5 && trees.every((t) => dist(t, p) >= 2), door), true);
    if (trees.length < 2) return null;
    const fires = [];
    for (const r of rng.shuffle(rooms.filter((q) => q !== g.entry)).slice(0, 2)) {
      const p = g.spot((q) => airy(q) && dist(q, g.start) > 7, g.floors(r));
      if (p && g.put('brazier', p)) fires.push(xy(p));
    }
    for (const r of rooms) for (let i = 0, n = r === g.entry ? 1 : 2; i < n; i++) {
      plant(g.spot((p) => airy(p) && dist(p, g.exit) > 3 && fires.every((f) => dist(f, p) > 2) && trees.every((t) => dist(t, p) >= 2), g.floors(r)), i > 0);
    }
    for (let i = 0; i < 3; i++) plant(g.spot((p) => dist(p, g.exit) > 6 && fires.every((f) => dist(f, p) > 2) && trees.every((t) => dist(t, p) >= 4)), rng.chance(0.3));
    if (trees.length < 9 || !fires.length) return null;
    g.things = { trees, fires };
    // лишнее дерево — мимик: один, на открытом месте, среди настоящих
    const airier = g.floors().filter((p) => airy(p) && trees.every((t) => dist(t, p) >= 2) && fires.every((f) => dist(f, p) > 3));
    if (!g.foes([Foes.TREE], airier.filter((p) => trees.some((t) => dist(t, p) <= 4)), false) && !g.foes([Foes.TREE], airier, false)) return null;
    return g.dress({ herb: 'bark', dwellers: DWELLERS, groups: 2, keepers: KEEPERS }) ? g.done() : null;
  }

  function init(state) {
    const { map } = state;
    const { trees, fires } = map.things;
    const chest = map.finds.find((f) => f.kind === 'chest');
    const [exit] = map.exits;
    return {
      trees: trees.map((t, i) => ({ id: i + 1, x: t.x, y: t.y, cut: !!t.cut, woke: -9 })), next: trees.length + 1,
      steps: [], old: [], still: 0, spot: null, down: [], logs: [], grips: [], rest: state.turn + T.first, loot: 0, lurk: 0, chop: 0,
      fires, chest: xy(chest), exit: xy(exit),
      keep: [{ ...xy(exit), r: 2 }, ...map.camp.bushes.map((b) => ({ ...xy(b), r: 1 })), ...map.objects.filter((o) => o.blocks && o.type !== 'crate').map((o) => ({ ...xy(o), r: 1 }))],
    };
  }

  // ---------- общее ----------

  const data = kit.data;
  const treeAt = (d, p) => d.trees.find((t) => same(t, p)) || null;
  const falling = (d, t) => d.down.some((f) => f.id === t.id);
  const lit = (d, p, r) => d.fires.some((f) => dist(f, p) <= r);
  const hunted = (w) => w.s.enemies.some((e) => e.mode === 'chase' && !e.disguised && dist(e, w.s.hero) <= T.alarm);
  const dirOf = (a, b) => (dist(a, b) === 1 ? [b.x - a.x, b.y - a.y] : DIRS8[AI.dirTo(a, b)]);

  /* Целое дерево заслоняет взгляд, подрубленное — нет: видно, на кого оно упадёт. */
  const stand = (w, t) => kit.prop(w, { type: 'forest_tree', x: t.x, y: t.y, opaque: !t.cut });
  function lift(w, p) {
    const c = cell(p);
    if (w.obj[c] && w.obj[c].type === 'forest_tree') w.obj[c] = null;
    w.fov = null;
  }
  function index(w) {
    const d = data(w);
    for (const t of d.trees) stand(w, t);
    for (const q of d.grips) if (q.till >= w.s.turn) w.goo[cell(q)] = 1; // держит, как вязкая лужа
  }

  // ---------- падение ----------

  /* Куда ляжет дерево: ствол до преграды; не упёрся — ещё и крона вокруг макушки. */
  function falls(w, t, dx, dy) {
    const d = data(w);
    const out = [];
    const shut = (p) => kit.wallish(w, p) || !!treeAt(d, p);
    for (let k = 1; k <= T.len; k++) {
      const p = add(t, dx, dy, k);
      if (shut(p)) break;
      out.push(p);
    }
    out.trunk = out.length;
    if (out.length === T.len) for (const [x, y] of DIRS8) {
      const p = add(out[T.len - 1], x, y);
      if (!shut(p) && !out.some((q) => same(q, p))) out.push(p);
    }
    return out;
  }
  function fell(w, t, dx, dy, by) {
    data(w).down.push({ id: t.id, dx, dy, at: w.s.turn + 1, n: falls(w, t, dx, dy).trunk });
    w.fought = true;
    w.emit({ kind: 'forest_lean', x: t.x, y: t.y, id: t.id, dx, dy, by });
  }
  function crash(w, f) {
    const d = data(w);
    const t = d.trees.find((q) => q.id === f.id);
    d.down.splice(d.down.indexOf(f), 1);
    if (!t) return;
    const cells = falls(w, t, f.dx, f.dy);
    d.trees.splice(d.trees.indexOf(t), 1);
    lift(w, t);
    if (d.spot && d.spot.id === t.id) d.spot.id = null;
    d.logs = [...d.logs, { ...xy(t), dx: f.dx, dy: f.dy, n: cells.trunk }].slice(-10);
    w.emit({ kind: 'forest_fall', ...xy(t), id: t.id, dx: f.dx, dy: f.dy, cells: cells.map(xy), n: cells.trunk });
    for (const who of [...kit.beings(w), ...Foes.pretenders(w)]) {
      if (w.s.over) return;
      if (who.hp <= 0 || !cells.some((p) => same(p, who)) || !kit.once(w, 'forest_fall', who)) continue;
      if (!kit.wham(w, who, T.fall, 'forest_fall', { kind: 'dex', dc: T.fallDc })) kit.topple(w, who);
    }
    if (!w.s.over) w.noise(t, R.NOISE.column, 'column');
  }

  // ---------- шаг леса ----------

  /* Встанет ли дерево на p, никого и ничего не отрезав. Соседи p связаны между собой — хватает взгляда вокруг, иначе считаем всю карту. */
  const RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
  function keeps(w, p) {
    const open = (c) => w.tiles[c] === FLOOR && !w.solid(c);
    const ring = RING.map(([x, y]) => open(cell(add(p, x, y))));
    let parts = 0;
    for (let i = 0; i < 8; i++) if (ring[i] && !ring[(i + 7) % 8]) parts++;
    if (parts <= 1) return true;
    const c = cell(p);
    const count = () => { let n = 0; for (const v of AI.field([cell(data(w).exit)], open, w)) if (v >= 0) n++; return n; };
    const was = w.obj[c];
    const before = count();
    w.obj[c] = { type: 'forest_tree', ...xy(p), blocks: true, opaque: true, zone: true };
    const after = count();
    w.obj[c] = was;
    return after === before - 1;
  }
  const holds = (w, p) => {
    const d = data(w);
    const c = cell(p);
    return w.tiles[c] === FLOOR && !w.obj[c] && !d.keep.some((k) => dist(k, p) <= k.r) && !lit(d, p, T.fire) && keeps(w, p);
  };
  /* Кто придёт на p: ближайшее дерево вне взгляда, нет такого — новое из чащи. null — некому. */
  function walker(w, p) {
    const d = data(w);
    let best = null;
    for (const t of d.trees) {
      if (t.cut || falling(d, t) || dist(t, p) > T.seek || dist(t, p) < 1 || w.heroSees(cell(t))) continue;
      if (!best || dist(t, p) < dist(best, p)) best = t;
    }
    if (best) return { id: best.id, from: xy(best) };
    if (d.trees.length >= T.max) return null;
    let edge = null;
    for (let y = p.y - T.thicket; y <= p.y + T.thicket; y++) for (let x = p.x - T.thicket; x <= p.x + T.thicket; x++) {
      const q = { x, y };
      if (!kit.M.inside(x, y) || w.tiles[cell(q)] === FLOOR || w.heroSees(cell(q)) || (edge && dist(q, p) >= dist(edge, p))) continue;
      if (DIRS8.some(([i, j]) => kit.M.inside(x + i, y + j) && w.tiles[cell({ x: x + i, y: y + j })] === FLOOR)) edge = q;
    }
    return edge && { id: null, from: edge };
  }
  /* Следующий след. Стоит в бою — под ногами; с добычей — через раз впереди, на дороге домой; обычно — ближайший за спиной. */
  function pickSpot(w) {
    const d = data(w);
    const { hero, turn } = w.s;
    const fits = (p) => { const n = dist(p, hero); return n >= T.back && n <= T.far && holds(w, p); };
    if (d.still >= T.still && hunted(w) && !hero.staggered && holds(w, hero)) return { ...xy(hero), at: turn + T.under };
    if (d.loot === 1 && turn % 2) {
      const home = dist(hero, d.exit);
      const ahead = d.old.filter((p) => dist(p, hero) >= 3 && dist(p, hero) <= 6 && dist(p, d.exit) < home).sort((a, b) => dist(a, hero) - dist(b, hero)).slice(0, 6).find(fits);
      if (ahead) return { ...xy(ahead), at: turn + T.warn };
    }
    for (let k = d.steps.length - 1; k >= 0; k--) if (fits(d.steps[k])) return { ...xy(d.steps[k]), at: turn + T.warn };
    return null;
  }
  const pause = (w) => (data(w).loot === 1 || hunted(w) ? T.hunt : T.calm);
  function calmDown(w, why) {
    const d = data(w);
    const { spot } = d;
    d.spot = null;
    d.rest = w.s.turn + 2;
    w.emit({ kind: 'forest_still', ...xy(spot), from: spot.from, why });
  }
  const grow = (p) => [p, ...DIRS8.map(([x, y]) => add(p, x, y))];
  function rise(w) {
    const d = data(w);
    const { spot } = d;
    if (spot.id !== null && w.heroSees(cell(spot.from))) return calmDown(w, 'seen');
    let who = spot.id === null ? null : d.trees.find((t) => t.id === spot.id && !t.cut && !falling(d, t));
    if (spot.id !== null && !who) return calmDown(w, 'gone');
    if (!holds(w, spot)) return calmDown(w, 'shut');
    const on = kit.living(w, cell(spot)) || Foes.pretenders(w).find((e) => same(e, spot));
    if (on) {
      const aside = AI.around(w, cell(spot)).map(point).filter((p) => kit.free(w, p) && !w.isTrap(cell(p)) && !w.fire[cell(p)]).sort((a, b) => dist(b, spot.from) - dist(a, spot.from))[0];
      if (!aside) return calmDown(w, 'shut');
      spot.aside = aside;
    }
    d.spot = null;
    d.still = 0;
    d.rest = w.s.turn + pause(w);
    w.emit({ kind: 'forest_rise', ...xy(spot), id: who ? who.id : d.next, from: spot.from });
    if (on) kit.put(w, on, spot.aside, 'pushed');
    if (w.s.over || w.who[cell(spot)]) return;
    if (who) lift(w, who);
    else d.trees.push(who = { id: d.next++, cut: false });
    Object.assign(who, xy(spot), { woke: w.s.turn });
    stand(w, who);
    w.fov = null;
    for (const b of [...kit.beings(w), ...Foes.pretenders(w)]) {
      if (w.s.over) return;
      if (b.hp <= 0 || dist(b, spot) > 1 || !kit.once(w, 'forest_roots', b)) continue;
      if (kit.wham(w, b, T.root, 'forest_roots', { kind: 'str', dc: T.rootDc }) || b.hp <= 0 || w.s.over) continue;
      d.grips.push({ ...xy(b), till: w.s.turn + T.grip });
      w.goo[cell(b)] = 1;
      b.mired = false;
      if (!kit.isHero(w, b)) { b.pinned = true; Foes.tangle(w, b); }
      w.emit({ kind: 'forest_grip', who: kit.idOf(w, b), ...xy(b) });
    }
  }

  // ---------- врезки хода ----------

  function acted(w, action, from) {
    const d = data(w);
    if (same(from, w.s.hero)) { d.still++; return; }
    d.still = 0;
    d.steps = d.steps.filter((p) => !same(p, from));
    d.steps.push(xy(from));
    while (d.steps.length > T.steps) {
      const p = d.steps.shift();
      d.old = [...d.old.filter((q) => !same(q, p)), p].slice(-T.old);
    }
  }
  function before(w) {
    const d = data(w);
    for (const f of d.down.filter((q) => q.at <= w.s.turn)) { if (w.s.over) return; crash(w, f); }
    if (d.spot && d.spot.at <= w.s.turn && !w.s.over) rise(w);
  }
  function after(w) {
    const d = data(w);
    if (w.s.over) return;
    d.grips = d.grips.filter((q) => q.till > w.s.turn);
    d.fires = d.fires.filter((f) => { const o = w.obj[cell(f)]; return o && o.type === 'brazier'; });
    const box = w.obj[cell(d.chest)];
    if (!d.loot && !(box && box.type === 'chest')) {
      d.loot = 1;
      d.rest = Math.min(d.rest, w.s.turn);
      w.emit({ kind: 'forest_loot' });
    }
    if (d.spot || w.s.turn < d.rest) return;
    const p = pickSpot(w);
    const by = p && walker(w, p);
    if (!by) return;
    d.spot = { ...p, ...by };
    w.emit({ kind: 'forest_sprout', x: p.x, y: p.y, from: by.from, under: same(p, w.s.hero) });
  }

  // ---------- герой ----------

  const reach = (w, p) => near(w, p, w.s.hero) || (w.s.hero.kind === 'bow' && dist(p, w.s.hero) > 1 && dist(p, w.s.hero) <= T.shot && w.heroSees(cell(p)));
  function strike(w, a) {
    const d = data(w);
    const { hero } = w.s;
    if (d.spot && same(d.spot, a) && !same(a, hero) && !w.who[cell(a)] && reach(w, a)) {
      swing(w, a);
      w.emit({ kind: 'forest_cut', ...xy(a) });
      d.spot = null;
      d.rest = w.s.turn + 2;
      return true;
    }
    const t = treeAt(d, a);
    if (!t) return null;
    if (falling(d, t)) return kit.no('forest_falling');
    if (!reach(w, t)) return kit.no('forest_far');
    if (!t.cut && dist(t, hero) > 1) return kit.no('forest_whole');
    const [dx, dy] = dirOf(hero, t);
    if (t.cut && !falls(w, t, dx, dy).length) return kit.no('forest_tight');
    swing(w, t);
    w.fought = true;
    if (t.cut) fell(w, t, dx, dy, 'hero');
    else { t.cut = true; w.obj[cell(t)].opaque = false; w.fov = null; w.emit({ kind: 'forest_chop', ...xy(t), id: t.id }); }
    return true;
  }
  const swing = (w, p) => w.emit({ kind: 'attack', who: 'hero', target: null, style: w.s.hero.kind === 'bow' && dist(p, w.s.hero) > 1 ? 'shoot' : 'melee', from: xy(w.s.hero), to: xy(p) });
  /* Навалиться: целое дерево падает сразу, если хватит силы; нет — герой теряет равновесие. */
  function push(w, a) {
    const d = data(w);
    const t = treeAt(d, a);
    if (!t) return null;
    if (falling(d, t)) return kit.no('forest_falling');
    const [dx, dy] = dirOf(w.s.hero, t);
    if (!falls(w, t, dx, dy).length) return kit.no('forest_tight');
    w.fought = true;
    if (t.cut || kit.heroRoll(w, 'str', T.heaveDc)) fell(w, t, dx, dy, 'hero');
    else { w.emit({ kind: 'forest_firm', ...xy(t) }); kit.topple(w, w.s.hero); }
    return true;
  }
  /* Прижаться к стволу: погоня теряет героя, след остывает. */
  const eyed = (w) => w.s.enemies.some((e) => e.mode === 'chase' && !e.disguised && w.heroSees(cell(e)));
  function lurkable(w) {
    const d = data(w);
    const { hero, turn } = w.s;
    return turn >= d.lurk && !(hero.unseen > 0) && hero.heldBy === null && [...d.trees, ...Foes.pretenders(w)].some((t) => near(w, t, hero)) && w.s.enemies.some((e) => e.mode === 'chase' || e.mode === 'search') && !eyed(w);
  }
  function lurk(w) {
    const d = data(w);
    if (!lurkable(w)) return kit.no('forest_eyed');
    d.lurk = w.s.turn + T.lurkEvery;
    const ok = kit.heroRoll(w, 'stealth', T.lurkDc);
    w.emit({ kind: 'forest_lurk', ok });
    if (!ok) return true;
    Items.slip(w, T.lurk);
    d.steps = [];
    d.spot = null;
    for (const e of w.s.enemies) if (e.scent) e.scent = false;
    return true;
  }

  // ---------- враги ----------

  const heat = (w, c) => { let n = 9; for (const f of data(w).fires) n = Math.min(n, dist(f, point(c))); return n; };
  /* Волк сам к огню не подходит, а от огня отойти может. */
  function shuns(w, e) {
    if (e.type !== 'wolf' || !data(w).fires.length) return null;
    const now = heat(w, cell(e));
    return (c) => { const n = heat(w, c); return n <= T.scare && n <= now; };
  }
  /* До двух клеток за ход, рядом с героем останавливается. */
  function run(w, e, goals) {
    let moved = false;
    for (let k = 0; k < 2; k++) {
      const at = cell(e);
      if (!AI.kit.moveToward(w, e, goals)) break;
      moved = true;
      if (w.s.over || e.hp <= 0 || cell(e) === at || dist(e, w.s.hero) <= 1) break;
    }
    return moved;
  }
  const spying = (w, e) => w.heroSees(cell(e)) && dist(e, w.s.hero) <= R.AI.sight && e.baffled !== w.s.turn;
  /* Потерял героя, но рядом его след: идёт по следу. */
  function track(w, e) {
    const { steps } = data(w);
    if (AI.HOOKS.wolf(w, e)) return true; // свои уже гонятся
    if (w.s.hero.unseen > 0) return false;
    let k = steps.length - 1;
    while (k >= 0 && dist(steps[k], e) > T.scent) k--;
    if (k < 0) return false;
    const to = steps[Math.min(k + 2, steps.length - 1)];
    if (same(to, e)) return false;
    if (!e.scent) { e.scent = true; w.emit({ kind: 'forest_scent', who: e.id }); }
    Object.assign(e, { mode: 'search', goal: xy(to), stuck: 0, patience: R.AI.travelTurns, searchLeft: R.AI.searchTurns });
    run(w, e, [cell(to)]);
    return true;
  }
  function leap(w, e) {
    const { hero } = w.s;
    const n = dist(e, hero);
    if (n < 2 || n > T.leap || e.pinned || (w.goo[cell(e)] && !e.mired) || w.meleeCount(e) >= R.AI.maxMelee || !w.clear(e, hero) || !landing(w, e, hero)) return false;
    return AI.kit.announce(w, e, 'forest_leap', [xy(hero)], 1);
  }
  const landing = (w, e, p) => AI.around(w, cell(p)).map(point).filter((q) => kit.free(w, q) && !w.isTrap(cell(q)) && !w.fire[cell(q)]).sort((a, b) => dist(a, e) - dist(b, e))[0] || null;
  function wolf(w, e) {
    const { hero } = w.s;
    if (e.telegraph || e.open || e.mode === 'sleep') return false;
    if (!spying(w, e)) return e.mode !== 'chase' && track(w, e);
    if (e.mode !== 'chase') return false; // заметит обычным порядком
    e.scent = false;
    e.goal = xy(hero);
    e.hurt = false;
    const leapt = e.last === 'forest_leap';
    if (near(w, e, hero)) {
      e.last = null;
      if (leapt && lit(data(w), e, T.scare) && AI.kit.stepAway(w, e)) { w.emit({ kind: 'forest_fear', who: e.id }); return true; }
      w.emit({ kind: 'forest_bite', who: e.id });
      w.strike(e);
      return true;
    }
    if (leap(w, e)) return true;
    e.last = null;
    // обходит: встаёт с другой стороны, чем свои
    const mates = w.s.enemies.filter((a) => a !== e && a.type === 'wolf' && a.mode === 'chase' && dist(a, hero) <= 2);
    if (mates.length && w.meleeCount(e) < R.AI.maxMelee) {
      const spots = AI.around(w, cell(hero)).filter((c) => kit.free(w, point(c)) && mates.every((a) => dist(a, point(c)) >= 2));
      if (spots.length && run(w, e, spots)) return true;
    }
    if (heat(w, cell(hero)) <= T.scare + 1) { // герой у огня: кружит на расстоянии прыжка
      const ring = [];
      for (let y = hero.y - T.leap; y <= hero.y + T.leap; y++) for (let x = hero.x - T.leap; x <= hero.x + T.leap; x++) {
        const p = { x, y };
        if (kit.M.inside(x, y) && dist(p, hero) >= 2 && heat(w, cell(p)) > T.scare && (same(p, e) || kit.free(w, p)) && w.clear(p, hero)) ring.push(cell(p));
      }
      if (ring.length) {
        if (!ring.includes(cell(e))) run(w, e, ring);
        else w.emit({ kind: 'forest_fear', who: e.id });
        return true;
      }
    }
    const at = cell(e);
    if (AI.kit.approach(w, e) && !w.s.over && e.hp > 0 && cell(e) !== at && dist(e, hero) > 1) AI.kit.approach(w, e);
    return true;
  }
  /* Налётчица роняет на героя подрубленное дерево. */
  function chop(w, e) {
    const d = data(w);
    if (e.mode !== 'chase' || e.telegraph || e.open || e.winded || w.s.turn < d.chop || d.down.length || !spying(w, e) || dist(e, w.s.hero) < 2) return false;
    for (const t of d.trees) {
      if (!t.cut || !near(w, e, t)) continue;
      const [dx, dy] = [t.x - e.x, t.y - e.y];
      const cells = falls(w, t, dx, dy);
      if (!cells.some((p) => same(p, w.s.hero)) || !AI.escapable(w, cells, 1)) continue;
      d.chop = w.s.turn + T.chopEvery;
      fell(w, t, dx, dy, e.id);
      return true;
    }
    return false;
  }
  const turn = (w, e) => (e.type === 'wolf' ? wolf(w, e) : e.type === 'raider' ? chop(w, e) : false);
  const STRIKES = {
    /* Герой на месте — волк садится рядом и кусает; ушёл — проскочил и открыт. */
    forest_leap(w, e, [p]) {
      const { hero } = w.s;
      const hit = same(p, hero);
      const to = near(w, e, p) && hit ? null : hit ? landing(w, e, p) : kit.free(w, p) ? p : null;
      if (to && dist(e, p) <= T.leap + 1) w.moveEnemy(e, to, 'leap');
      if (w.s.over || e.hp <= 0) return;
      if (hit && near(w, e, hero)) { w.emit({ kind: 'forest_bite', who: e.id }); w.strike(e); } else w.expose(e);
    },
  };

  // ---------- для экрана ----------

  function marks(w) {
    const d = data(w);
    const out = [];
    const { turn: now } = w.s;
    for (const f of d.down) {
      const t = d.trees.find((q) => q.id === f.id);
      if (t) for (const p of falls(w, t, f.dx, f.dy)) out.push({ ...xy(p), in: f.at - now + 1, kind: 'forest_fall' });
    }
    if (d.spot) {
      const area = grow(xy(d.spot));
      const left = d.spot.at - now + 1; // пока далеко, число одно — на самих корнях, круг рисует показ
      for (const p of left > 1 ? area.slice(0, 1) : area) if (!kit.wallish(w, p) && !treeAt(d, p)) out.push({ ...p, in: left, kind: 'forest_roots', area });
    }
    return out;
  }
  function options(w) {
    const d = data(w);
    const { hero, enemies } = w.s;
    const out = [];
    const shown = enemies.filter((e) => !e.disguised && w.heroSees(cell(e)));
    const alert = shown.some((e) => e.mode !== 'sleep' && dist(e, hero) <= T.shot) || hunted(w);
    for (const t of [...d.trees, ...Foes.pretenders(w).map((e) => ({ ...xy(e), cut: false }))]) { // мимик с виду такое же дерево
      if (falling(d, t) || !reach(w, t) || (!t.cut && dist(t, hero) > 1)) continue;
      const [dx, dy] = dirOf(hero, t);
      const cells = falls(w, t, dx, dy);
      if (t.cut && !cells.length) continue;
      const foes = shown.filter((e) => cells.some((p) => same(p, e))).length;
      const path = [xy(t), ...cells.slice(0, cells.trunk)];
      const by = dist(t, hero) === 1;
      if (t.cut) out.push({ type: 'attack', x: t.x, y: t.y, foes, what: 'tree', ...(by || foes ? { act: 'forest_fell', path } : {}) });
      else {
        out.push({ type: 'attack', x: t.x, y: t.y, foes: 0, what: 'tree', ...(alert ? { act: 'forest_chop' } : {}) });
        if (cells.length && alert) out.push({ type: 'push', x: t.x, y: t.y, foes, what: 'tree', act: 'forest_heave', chance: kit.chanceOf(hero, 'str', T.heaveDc), ...(foes ? { path } : {}) });
      }
    }
    out.sort((a, b) => b.foes - a.foes); // первым — то, что придавит больше
    if (d.spot && !same(d.spot, hero) && !w.who[cell(d.spot)] && reach(w, d.spot)) out.push({ type: 'attack', x: d.spot.x, y: d.spot.y, act: 'forest_cut', what: 'sprout' });
    if (lurkable(w)) out.push({ type: 'forest_lurk', chance: kit.chanceOf(hero, 'stealth', T.lurkDc) });
    return out;
  }
  const turns = (n) => (n === 1 ? 'сейчас' : 'через ' + n);
  function status(s) {
    const d = data(s);
    if (!d) return null;
    const { spot } = d;
    const icon = 'tree_walker';
    if (spot) {
      const n = spot.at - s.turn + 1;
      const under = dist(spot, s.hero) <= 1;
      return { head: 'Лес шагнёт ' + turns(n), note: under ? 'корни под вами, отойдите' : 'туда, где корни', tone: under ? 'alarm' : 'warn', icon };
    }
    if (d.grips.some((q) => same(q, s.hero))) return { head: 'Корни держат', note: 'первый шаг уйдёт, чтобы вырваться', tone: 'warn', icon };
    if (lit(d, s.hero, T.fire)) return { head: 'Лес боится огня', note: 'сюда деревья не встанут', tone: '', icon: 'brazier' };
    return { head: 'Лес идёт по следу', note: d.loot === 1 ? 'спешит закрыть дорогу' : '', tone: d.loot === 1 ? 'warn' : '', icon };
  }
  function props(s) {
    const d = data(s);
    const out = [];
    for (const q of d.grips) out.push({ id: 'grip', name: 'roots', x: q.x, y: q.y });
    if (d.spot) out.push({ id: 'sprout', name: 'roots', x: d.spot.x, y: d.spot.y });
    for (const t of d.trees) {
      const f = d.down.find((q) => q.id === t.id);
      out.push({ id: 'tree', name: t.cut || f ? 'tree_cut' : 'tree_walker', x: t.x, y: t.y, tall: true, touch: 'attack', key: t.id,
        ...(f ? { tilt: 0.2 * (f.dx || 0.5) } : {}), ...(t.grow === undefined ? {} : { grow: t.grow }), ...(t.lean === undefined ? {} : { tilt: t.lean }) });
    }
    return out;
  }

  // ---------- без героя ----------

  function leave(w) {
    const d = data(w);
    Object.assign(d, { steps: [], old: [], still: 0, spot: null, grips: [], loot: d.loot ? 2 : 0 });
    for (const e of w.s.enemies) if (e.scent) e.scent = false;
  }
  function wake(w) {
    const d = data(w);
    for (const f of d.down) {
      const t = d.trees.find((q) => q.id === f.id);
      if (!t) continue;
      d.logs = [...d.logs, { ...xy(t), dx: f.dx, dy: f.dy, n: falls(w, t, f.dx, f.dy).trunk }].slice(-10);
      d.trees.splice(d.trees.indexOf(t), 1);
      lift(w, t);
    }
    Object.assign(d, { down: [], steps: [], old: [], still: 0, spot: null, grips: [], rest: w.s.turn + T.first });
  }

  // ---------- показ ----------

  const WOOD = ['#75502e', '#c9a06a', '#e6c286'];
  const PINE = ['#1e4a2c', '#3f7a45', '#8cc252'];
  const awake = (d, t, now) => (d.spot && d.spot.id === t.id) || now - t.woke <= 2;

  /* Отпечатки ног: пара пятен вдоль хода, свежие ярче. */
  function prints(g, box, list, next, alpha) {
    const { s, ox, oy } = box;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const to = list[i + 1] || next;
      const turnBy = to ? Math.atan2(to.y - p.y, to.x - p.x) : 0;
      const a = alpha(i);
      g.save();
      g.translate(ox + (p.x + 0.5) * s, oy + (p.y + 0.5) * s);
      g.rotate(turnBy);
      for (const [x, y] of [[-0.17, -0.13], [0.17, 0.13]]) {
        for (const [grown, color] of [[0.035, 'rgba(10,14,8,' + a + ')'], [0, 'rgba(232,240,170,' + a + ')']]) {
          g.fillStyle = color;
          g.beginPath();
          g.ellipse(x * s, y * s, (0.13 + grown) * s, (0.075 + grown) * s, 0, 0, 7);
          g.ellipse((x - 0.17) * s, y * s, (0.055 + grown) * s, (0.06 + grown) * s, 0, 0, 7);
          g.fill();
        }
      }
      g.restore();
    }
  }
  /* Ствол поперёк клеток от комля t на n клеток. */
  function trunk(g, box, d, q, alpha) {
    if (!q.n) return;
    const { s, ox, oy } = box;
    const long = (q.n + 0.5) * (q.dx && q.dy ? 1.38 : 1) * s;
    g.save();
    g.imageSmoothingEnabled = false;
    g.globalAlpha = alpha;
    g.translate(ox + (q.x + 0.5) * s, oy + (q.y + 0.5) * s);
    g.rotate(Math.atan2(q.dy, q.dx));
    if (q.dx < 0) g.scale(1, -1);
    g.drawImage(d.sprite('tree_fallen'), 0, -s * 0.85, long, s * 1.5);
    g.restore();
  }
  function paintGround(g, box, d, { rim }) {
    const f = d.show.camp.fx.forest;
    const { hero } = d.show;
    for (const q of f.logs) if (d.known(q)) trunk(g, box, d, q, 0.75);
    const old = f.old.filter(d.known);
    for (const p of old) prints(g, box, [p], null, () => (f.loot === 1 ? 0.34 : 0.16));
    prints(g, box, f.steps, hero, (i) => 0.4 + 0.5 * (i + 1) / f.steps.length);
    for (const q of f.down) {
      const t = f.trees.find((k) => k.id === q.id);
      if (t && q.n) trunk(g, box, d, { ...q, x: t.x, y: t.y }, 0.6 + 0.15 * Math.sin(d.time / 170));
    }
    if (f.spot && f.spot.at >= d.show.turn) {
      const { map } = d.show;
      const ring = grow(xy(f.spot)).filter((p) => d.sees(p) && map.tiles[p.y * map.w + p.x] === FLOOR);
      if (ring.length) rim(g, box, ring, '255,170,90', d.time, false);
    }
  }
  function paintOver(g, box, d) {
    const f = d.show.camp.fx.forest;
    const { s, ox, oy } = box;
    const size = Math.round(s * SCALE);
    for (const t of f.trees) { // спящее дерево — глаза закрыты
      if (t.cut || t.grow !== undefined || !d.known(t) || awake(f, t, d.show.turn) || f.down.some((q) => q.id === t.id)) continue;
      const below = { x: t.x, y: t.y + 1 };
      if (same(below, d.show.hero) || d.foeAt(below) || f.trees.some((q) => same(q, below))) continue;
      const left = ox + (t.x + 0.5) * s - size / 2;
      const top = oy + (t.y + 0.93) * s - size * FOOT;
      for (const x of [27, 37]) {
        g.fillStyle = '#5c3b22';
        g.beginPath();
        g.ellipse(left + x / 64 * size, top + 40 / 64 * size, 5 / 64 * size, 4.6 / 64 * size, 0, 0, 7);
        g.fill();
        g.fillStyle = '#1a0e08';
        g.fillRect(left + (x - 4) / 64 * size, top + 40 / 64 * size, 8 / 64 * size, 1.6 / 64 * size);
      }
    }
    if (f.spot && f.spot.from) { // глаза того, кто сейчас придёт: видно и из темноты
      const { from } = f.spot;
      if (!d.sees(from) || f.spot.id === null) window.Fx.eyes(g, box, from, d.time);
      const [ax, ay, bx, by] = [from.x, from.y, f.spot.x, f.spot.y];
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) * 1.6));
      const go = d.time ? (d.time / 500) % 1 : 0.5;
      g.fillStyle = 'rgba(255,190,70,.8)';
      for (let i = 1; i < n; i++) {
        const k = Math.min(1, (i + go) / n);
        g.beginPath();
        g.arc(ox + (ax + (bx - ax) * k + 0.5) * s, oy + (ay + (by - ay) * k + 0.5) * s, s * 0.055, 0, 7);
        g.fill();
      }
    }
  }
  const SCALE = 1.6;
  const FOOT = 0.94;

  const foes = (n) => (n > 1 ? 'придавит врагов: ' + n : 'придавит врага');
  const texts = {
    enter: 'Деревья здесь ходят по вашим следам',
    names: { tree: 'Дерево', sprout: 'Корни', grip: 'Корни' },
    about: {
      tree_walker: 'Пока вы не смотрите, дерево встаёт на ваш след. Два удара, и оно упадёт от вас',
      tree_cut: 'Подрублено. Ударьте, и оно упадёт от вас на 3 клетки',
      sprout: 'Сейчас здесь встанет дерево и ударит корнями всех рядом. Корни можно срезать',
      grip: 'Корни держат: первый шаг пропадёт',
    },
    acts: {
      forest_fell: ['Повалить', (o) => (o.foes ? foes(o.foes) : 'упадёт от вас'), 'tree_fallen'],
      forest_cut: ['Срезать корни', 'дерево не придёт', 'roots'],
      forest_heave: ['Навалиться', (o) => (o.foes ? foes(o.foes) : 'упадёт сразу'), 'tree_walker'],
      forest_chop: ['Подрубить', 'потом свалит один удар', 'tree_cut'],
      forest_lurk: ['Затаиться', 'погоня потеряет след', 'tree_walker'],
    },
    risk: {
      forest_roots: 'Здесь встанет дерево и ударит корнями. Чтобы шагнуть, нажмите на саму клетку',
      forest_fall: 'Сюда падает дерево. Чтобы шагнуть, нажмите на саму клетку',
    },
    log: {
      forest_sprout: (ev) => (ev.under ? ['Корни лезут под ноги: отойдите', 'bad'] : ''),
      forest_rise: (ev, d) => (d.sees(ev) ? 'Дерево встало на ваш след' : ''),
      forest_still: (ev) => (ev.why === 'seen' ? ['Вы смотрите, и дерево замерло', 'good'] : ''),
      forest_grip: (ev, d) => (ev.who === 'hero' ? ['Корни схватили вас: первый шаг пропадёт', 'bad'] : d.noticed(ev.who) ? [d.nameOf(ev.who) + ': в корнях', 'good'] : ''),
      forest_lean: (ev) => (ev.by === 'hero' ? 'Дерево кренится' : ['Враг роняет на вас дерево: отойдите', 'bad']),
      forest_fall: (ev, d) => (d.sees(ev) ? 'Дерево рухнуло' : ''),
      forest_chop: 'Дерево подрублено, больше оно не пойдёт',
      forest_firm: ['Дерево устояло, вы потеряли равновесие', 'bad'],
      forest_cut: ['Корни срезаны', 'good'],
      forest_loot: ['Лес проснулся: он спешит закрыть вам дорогу', 'bad'],
      forest_lurk: (ev) => (ev.ok ? ['Вас потеряли', 'good'] : ['Ветка хрустнула: затаиться не вышло', 'bad']),
      forest_scent: (ev, d) => (d.noticed(ev.who) ? ['Волк взял ваш след', 'bad'] : ''),
      forest_fear: '', forest_bite: '',
    },
    reasons: {
      forest_tree: 'Здесь дерево', forest_far: 'До дерева не достать', forest_whole: 'Целое дерево стрелой не свалить. Подойдите и подрубите',
      forest_tight: 'Дереву некуда падать', forest_falling: 'Оно уже падает', forest_eyed: 'Сейчас не спрятаться',
    },
    deaths: { forest_roots: 'Вас задушили корни', forest_fall: 'Вас придавило деревом' },
    moves: { forest_leap: { name: 'Бросок', who: 'Волк', sign: 'готовится прыгнуть', answer: 'Уйдите с клетки: волк промахнётся и откроется.' } },
  };

  const shows = (d) => {
    const fx = () => d.show.camp.fx.forest;
    const real = () => (d.run.camp.fx.forest || fx());
    const tree = (id) => fx().trees.find((t) => t.id === id);
    const bits = (p, colors, n = 12) => d.effect(window.Fx.burst({ x: p.x, y: p.y }, colors, n, 1));
    return {
      async forest_sprout(ev) {
        const { spot } = real();
        if (spot && same(spot, ev)) fx().spot = { ...spot };
        if (!d.sees(ev)) return;
        d.sound('door', 0.7);
        bits(ev, WOOD, 8);
        if (ev.under) { d.say(d.show.hero, 'корни!', '#ffb070', 0.42); d.shake(2); }
        await d.pause(90);
      },
      async forest_rise(ev) {
        const f = fx();
        f.spot = null;
        let t = tree(ev.id);
        const seen = d.sees(ev);
        if (!t) f.trees.push(t = { id: ev.id, cut: false });
        Object.assign(t, { x: ev.x, y: ev.y, woke: d.show.turn });
        if (!seen) return;
        d.sound('break_wood');
        d.shake(4);
        bits(ev, WOOD, 18);
        t.grow = 0.2;
        try { await d.tween(260, (k) => { t.grow = 0.2 + 0.95 * k - 0.15 * k * k; }); } finally { delete t.grow; }
        d.effect(window.Fx.ring({ x: ev.x, y: ev.y }, 1.5, '#e8c08a', 380));
        d.say(ev, 'хрусть!', '#ffd23f', 0.44);
        await d.pause(110);
      },
      async forest_still(ev) {
        fx().spot = null;
        if (ev.why === 'seen') { d.say(ev.from, 'замерло', '#c8f0a0', 0.4); d.sound('miss', 0.5); await d.pause(80); }
      },
      async forest_grip(ev) {
        const who = ev.who === 'hero' ? d.show.hero : d.being(ev.who);
        fx().grips = [...fx().grips, { x: ev.x, y: ev.y, till: d.show.turn + 2 }];
        if (!who || !d.sees(ev)) return;
        d.say(who, 'в корнях', '#e8c08a', 0.38);
        await d.pause(60);
      },
      async forest_chop(ev) {
        const t = tree(ev.id);
        if (t) t.cut = true;
        d.sound('break_wood', 0.8);
        bits(ev, WOOD);
        d.shake(2);
        await d.pause(90);
      },
      async forest_firm(ev) { d.sound('push'); bits(ev, PINE, 8); await d.pause(80); },
      async forest_cut(ev) { fx().spot = null; d.sound('break_wood', 0.6); bits(ev, WOOD, 14); await d.pause(80); },
      async forest_lean(ev) {
        const t = tree(ev.id);
        const now = real().down.find((q) => q.id === ev.id);
        if (t) { t.cut = true; fx().down.push(now ? { ...now } : { id: ev.id, dx: ev.dx, dy: ev.dy, at: d.show.turn + 1, n: 0 }); }
        if (!d.sees(ev)) return;
        d.sound('door');
        d.say(ev, 'трещит!', '#ffd2a0', 0.42);
        bits(ev, PINE, 10);
        await d.pause(110);
      },
      async forest_fall(ev) {
        const f = fx();
        const t = tree(ev.id);
        f.down = f.down.filter((q) => q.id !== ev.id);
        const seen = d.sees(ev) || ev.cells.some(d.sees);
        if (t && seen) await d.tween(200, (k) => { t.lean = (ev.dx || 0.4) * (0.2 + 1.2 * k * k); });
        f.trees = f.trees.filter((q) => q !== t);
        f.logs = [...f.logs, { x: ev.x, y: ev.y, dx: ev.dx, dy: ev.dy, n: ev.n }];
        if (!seen) return;
        d.sound('collide');
        d.sound('break_wood', 0.7);
        d.shake(6);
        d.effect(window.Fx.flash(ev.cells.filter(d.sees), '#ffd2a0', 260));
        for (const c of ev.cells.filter(d.sees)) bits(c, PINE, 5);
        await d.pause(110);
      },
      forest_loot() { d.sound('growl', 0.8); d.shake(3); d.hint('Лес проснулся: он спешит закрыть вам дорогу', 3500); },
      async forest_lurk(ev) { d.say(d.show.hero, ev.ok ? 'тсс' : 'хрусть', ev.ok ? '#c8f0a0' : '#ff9a7c', 0.42); if (ev.ok) fx().steps = []; await d.pause(100); },
      forest_scent(ev) { const b = d.being(ev.who); if (b && d.noticed(ev.who)) { d.say(b, 'чует след', '#ffd27a', 0.4); d.sound('growl', 0.6); } },
      forest_fear(ev) { const b = d.being(ev.who); if (b && d.noticed(ev.who)) d.say(b, 'боится огня', '#ffb04a', 0.36); },
      forest_bite(ev) { const b = d.being(ev.who); if (b) { b.snap = true; setTimeout(() => { delete b.snap; }, 420); } },
    };
  };

  return Biomes.register('forest', {
    build, init, index, acted, before, after, turn, shuns, strike, push, wake, leave, STRIKES, ACTIONS: { forest_lurk: lurk },
    NAMES: { forest_roots: 'Корни', forest_fall: 'Падающее дерево' },
    options, marks, status, props, texts,
    view: {
      edge: '#5d7a48', wall: 'oldwood', art: ['tree_walker', 'tree_cut', 'tree_fallen', 'roots'],
      scale: { tree_walker: SCALE, tree_cut: SCALE, roots: 1.15 }, foot: { tree_walker: FOOT, tree_cut: FOOT },
      lights: (s) => { const d = data(s); return d.trees.filter((t) => awake(d, t, s.turn)).map((t) => ({ x: t.x, y: t.y, radius: 2, power: 0.6 })); },
      looks: { forest_roots: ['200,120,50', '#ffc27a', 'rings', 'claws'], forest_fall: ['255,120,60', '#ffc49a', 'hatch', 'hit'], forest_leap: ['255,110,85', '#ffa08c', 'rings', 'claws'] },
      strikes: { forest_leap: 'growl' },
      shows, paintGround, paintOver,
    },
  });
});
