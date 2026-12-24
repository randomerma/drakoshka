/* Локации второго уровня — отдельные карты вокруг лагеря: реестр, врезки эффектов, помощники (docs/biomes.md, раздел «Как подключить биом»). Логика без DOM.
 * Подключать после zone-fx.js; за ним файлы локаций biome-*.js, потом places.js и combat.js. Браузер: глобал Biomes. Node: require('./biomes.js').
 *
 * IDS — локации, к которым ведут тропы лагеря. register(id, def) — локация объявляет себя сама; повторный вызов заменяет прежнее описание. get(id) → def | null;
 *   here(state) → def места, где герой, | null: в лагере эффектов нет.
 * Тайная локация (Rules.CAMP.secret) — девятая: тем же описанием, но без тропы. hostOf(seed) → в какой из восьми к ней ход: реестр сам пристраивает к готовой карте нишу —
 *   ход в клетку, провал в клетку map.gap { x, y }, за ним выход { to: 'nest', secret: true }. Описание локации о нише не знает.
 * build(id, seed) → карта (одно зерно — одна карта); building(id, seed) — то же генератором: передышка после каждой попытки. init(state, id) → state.camp.fx места: { hits, rolled, [id]: данные эффекта }.
 * actionOf(state, type) — действие места, пока герой в нём. NAMES — причины урона всех локаций.
 * fx — врезки: Combat и AI зовут их и не знают, где герой; отвечает def места, а в лагере — никто.
 * kit — помощники для def: правила (из zone-fx.js) и ground(rng, size) — постройка карты. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./rules.js'), require('./ai.js'), require('./items.js'), require('./camp.js'), require('./zone-fx.js'), require('./camp-foes.js'));
  else root.Biomes = factory(root.Content, root.MapGen, root.Rules, root.AI, root.Items, root.Camp, root.ZoneFx, root.CampFoes);
})(typeof self !== 'undefined' ? self : this, function (Content, M, R, AI, Items, Camp, ZoneFx, Foes) {
  'use strict';

  const { WALL, FLOOR, CHASM } = M;
  const { DIRS, DIRS8, cell, dist } = AI;
  const IDS = Object.keys(R.CAMP.biomes);
  const SECRET = R.CAMP.secret.id;
  const NICHE = { before: [2, 4], after: [2, 3], from: 6 }; // клеток до провала и за ним; начало не ближе стольких шагов от входа
  const DETOUR = 8; // прыжок через провал в клетку не должен экономить больше шагов
  const SIZE = [24, 34]; // этаж первого уровня — 24 x 32
  const TRIES = 400;
  const defs = {};
  const NAMES = { ...Foes.NAMES };
  const xy = (p) => ({ x: p.x, y: p.y });

  // ---------- реестр ----------

  function register(id, def) {
    if (!IDS.includes(id) && id !== SECRET) throw new Error('Нет такого биома: ' + id);
    if (typeof def.build !== 'function') throw new Error(id + ': нет build');
    const old = defs[id];
    if (old) for (const k of Object.keys(old.STRIKES || {})) delete AI.STRIKES[k];
    for (const k of Object.keys(def.STRIKES || {})) if (AI.STRIKES[k]) throw new Error(`${id}: приём ${k} уже есть`);
    Object.assign(AI.STRIKES, def.STRIKES);
    Object.assign(NAMES, def.NAMES);
    defs[id] = { id, ...(R.CAMP.biomes[id] || R.CAMP.secret), ...def };
    return defs[id];
  }
  const get = (id) => defs[id] || null;
  const here = (state) => (state.camp && defs[state.place]) || null;
  const data = (at) => { const s = at.s || at; return (s.camp && s.camp.fx && s.camp.fx[s.place]) || null; };
  function actionOf(state, type) {
    const { ACTIONS } = here(state) || {};
    return ACTIONS && Object.prototype.hasOwnProperty.call(ACTIONS, type) ? ACTIONS[type] : null;
  }

  function build(id, seed) {
    const all = building(id, seed);
    let step = all.next();
    while (!step.done) step = all.next();
    return step.value;
  }
  function* building(id, seed) {
    const rng = M.createRng(seed + '|biome|' + id);
    const host = hostOf(seed);
    for (let n = 0; n < TRIES; n++) {
      const map = defs[id].build(rng, kit);
      yield;
      if (!map) continue;
      const flaw = check(map, id);
      if (flaw) throw new Error(`${id}: ${flaw}`);
      if (shortcut(map)) continue;
      if (id === SECRET) map.exits[0].to = host;
      if (id === host && !niche(map, M.createRng(seed + '|niche|' + n))) continue;
      return { ...map, biome: id, seed: seed + '|' + id };
    }
    throw new Error('Не удалось построить биом ' + id);
  }
  /* Чего карте не хватает по договору; '' — всё на месте. */
  function check(map, id) {
    const { w, h, tiles, exits = [], camp = {} } = map;
    if (id !== SECRET && [w, h].some((n) => n < SIZE[0] || n > SIZE[1])) return 'размер ' + w + 'x' + h;
    if (tiles.length !== w * h) return 'клеток не w * h';
    if (exits.filter((q) => !q.secret).length !== 1 || (id !== SECRET && exits[0].to !== 'camp')) return 'нужен один выход в лагерь';
    if (id === SECRET) return map.enemies.length || (camp.bushes || []).length ? 'в тайной локации ни врагов, ни трав' : '';
    if ((camp.bushes || []).length !== 3 || camp.bushes.some((b) => b.herb !== defs[id].herb)) return 'нужно три куста травы ' + defs[id].herb;
    return map.enemies.some((e) => dist(e, exits[0]) <= R.CAMP.away.calm + 1) ? 'враг у входа' : '';
  }
  /* Есть ли в карте одиночный провал, прыжок через который срезает долгий обход. */
  function shortcut({ w, tiles }) {
    const turn = DIRS8.map(([dx, dy]) => [dy * w + dx, dx, dy * w]);
    const pass = (c, [step, dx, dy]) => (tiles[c + step] === FLOOR && (step === dx || step === dy || (tiles[c + dx] !== WALL && tiles[c + dy] !== WALL)) ? c + step : -1);
    const reach = (from, to) => { // дошёл ли за DETOUR шагов
      const seen = new Set([from]);
      let edge = [from];
      for (let n = 0; n < DETOUR && edge.length; n++) {
        const next = [];
        for (const c of edge) for (const t of turn) { const q = pass(c, t); if (q >= 0 && !seen.has(q)) { if (q === to) return true; seen.add(q); next.push(q); } }
        edge = next;
      }
      return false;
    };
    return tiles.some((t, c) => t === CHASM && turn.some(([step, dx, dy]) => {
      if (step < 0 || tiles[c - step] !== FLOOR || tiles[c + step] !== FLOOR) return false; // пару считаем один раз
      if (step !== dx && step !== dy && [c - step + dx, c - step + dy, c + dx, c + dy].some((q) => tiles[q] === WALL)) return false;
      return !reach(c - step, c + step);
    }));
  }
  const hostOf = (seed) => M.createRng(seed + '|niche').pick(IDS);
  /* Ниша с провалом: одинокий ход от зала в толще стены. Ничего готового не задевает: только стены, вокруг которых стены. false — некуда. */
  function niche(map, rng) {
    const { w, h, tiles } = map;
    const at = (p) => p.y * w + p.x;
    const step = (p, [dx, dy]) => ({ x: p.x + dx, y: p.y + dy });
    const inner = (p) => p.x >= 1 && p.y >= 1 && p.x <= w - 2 && p.y <= h - 2;
    const open = (p) => tiles[at(p)] !== WALL;
    const ring = (p) => DIRS8.map((d) => step(p, d));
    /* Предметы, враги, кусты и всё, что локация разложила сама (map.things). */
    const near = [...map.objects, ...map.enemies, ...map.camp.bushes, ...map.exits];
    (function dig(v) { if (v && typeof v === 'object') { if (Number.isInteger(v.x) && Number.isInteger(v.y)) near.push(v); Object.values(v).forEach(dig); } })(map.things);
    const busy = new Set(near.map(at));
    const far = new Int16Array(w * h).fill(-1);
    const queue = [map.start];
    far[at(map.start)] = 0;
    for (const p of queue) for (const d of DIRS) {
      const q = step(p, d);
      if (tiles[at(q)] === FLOOR && far[at(q)] < 0) { far[at(q)] = far[at(p)] + 1; queue.push(q); }
    }
    const starts = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = { x, y };
      if (open(p)) continue;
      const sides = DIRS.filter((d) => open(step(p, d)));
      if (sides.length !== 1) continue;
      const q = step(p, sides[0]);
      if (tiles[at(q)] !== FLOOR || far[at(q)] < NICHE.from || busy.has(at(q)) || ring(p).some((c) => open(c) && (tiles[at(c)] !== FLOOR || dist(c, q) > 1))) continue;
      starts.push({ p, d: [-sides[0][0], -sides[0][1]] });
    }
    let [before, size, left] = [0, 0, 0]; // клеток до провала, всего, предел перебора
    /* path — уже прорытое; провал стоит на прямой: через угол не прыгнуть. */
    const grow = (path, d) => {
      if (path.length === size) return path;
      if (left-- < 0) return null;
      const last = path[path.length - 1];
      const straight = path.length === 1 || path.length === before || path.length === before + 1;
      const turns = rng.shuffle([[d[1], d[0]], [-d[1], -d[0]]]);
      for (const way of straight ? [d] : [d, ...turns]) {
        const q = step(last, way);
        if (!inner(q) || open(q) || ring(q).some((c) => open(c) || path.slice(0, -2).some((o) => o.x === c.x && o.y === c.y))) continue;
        const done = grow([...path, q], way);
        if (done) return done;
      }
      return null;
    };
    rng.shuffle(starts);
    for (const n of rng.shuffle([2, 3, 4].filter((k) => k >= NICHE.before[0] && k <= NICHE.before[1]))) for (const { p, d } of starts) {
      [before, size, left] = [n, n + 2 + rng.int(...NICHE.after), 400];
      const path = grow([p], d);
      if (!path) continue;
      path.forEach((q, i) => { tiles[at(q)] = i === before ? CHASM : FLOOR; });
      map.gap = xy(path[before]);
      map.exits.push({ id: 'exit2', to: SECRET, secret: true, ...xy(path[size - 1]) });
      map.walls = map.walls.filter((q) => !open(q));
      for (const q of path) {
        const above = step(q, [0, -1]);
        if (tiles[at(q)] === FLOOR && !open(above) && !map.walls.some((o) => o.x === above.x && o.y === above.y)) map.walls.push({ ...above, front: Content.WALLS.fronts[0].id, overlay: null });
      }
      return true;
    }
    return false;
  }
  /* Глубокая копия данных эффекта: они переживают JSON, поэтому хватает массивов и простых объектов. */
  const copyOf = (v) => (Array.isArray(v) ? v.map(copyOf) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, q]) => [k, copyOf(q)])) : v);
  function init(state, id) {
    const fx = { hits: null, rolled: null };
    const def = defs[id];
    fx[id] = copyOf((def.init && def.init(state, M.createRng(state.seed + '|biome|' + id + '|fx'), kit)) || {}); // с картой общих ссылок нет
    return fx;
  }

  // ---------- врезки ----------

  /* Отвечает def[name] места, а нет его — other. */
  const ask = (name, other) => (w, ...rest) => {
    const def = here(w.s);
    return def && def[name] && w.s.camp.fx ? def[name](w, ...rest) : other;
  };
  const fx = {
    NAMES: ZoneFx.NAMES, entered: ZoneFx.entered, heroIn: ZoneFx.heroIn, chanceOf: ZoneFx.chanceOf, topple: ZoneFx.kit.topple, put: ZoneFx.kit.put,
    clone(camp) {
      if (camp.fx) camp.fx = copyOf(camp.fx);
      return camp;
    },
    /* heroAt — откуда герой шагнёт: по нему ZoneFx.heroIn узнаёт, что клетка сменилась. */
    index(w) { ask('index')(w); if (here(w.s)) w.heroAt = xy(w.s.hero); },
    /* В ход появления удар локации не приходит. */
    before(w) { if (!w.arrived) ask('before')(w); },
    after: ask('after'),
    acted(w, action, from) { if (!w.s.over) ask('acted')(w, action, from); },
    strike: ask('strike', null),
    push: ask('push', null),
    barge: ask('barge', null), // герой шагнул на предмет эффекта: пузырь от этого летит
    riding: (s, id) => (here(s) && s.camp.fx ? ZoneFx.riding(s, id) : null), // кто летит в пузыре
    bump: ask('bump', false),
    shield: ask('shield', false),
    hit: ask('hit'),
    headwind: ask('headwind', false),
    tailwind: ask('tailwind', 0),
    options: ask('options', []),
    marks: ask('marks', []),
    idle: ask('idle', false),
    status: (s) => { const def = here(s); return def && def.status && s.camp.fx ? def.status(s) : null; },
    props: (s) => { const def = here(s); return def && def.props && s.camp.fx ? def.props(s) : []; },
    /* Герой вернулся через missed ходов, раньше врагов; уходит. */
    back(w, missed) { if (missed > 0) ask('wake')(w, missed); },
    leave(w) { Foes.leave(w); ask('leave')(w); },
  };
  ZoneFx.outside.entered = ask('entered');
  AI.HOOKS.shuns = (w, e) => (w.dream ? null : ask('shuns', null)(w, e)); // dream — враг доживает ходы, пропущенные без героя: эффект его не касается
  AI.HOOKS.zone = (w, e) => ZoneFx.rise(w, e) || Foes.turn(w, e) || (!w.dream && !!ask('turn', false)(w, e));

  // ---------- постройка карты ----------

  const KEEPERS = [['brute'], ['shieldbearer', 'skeleton_archer'], ['hookman', 'raider']];

  /* Участок w x h: сначала всюду стена. Все методы — в docs/biomes.md. */
  function ground(rng, { w = 26, h = 32 } = {}) {
    const tiles = new Array(w * h).fill(WALL);
    const at = (p) => p.y * w + p.x;
    const spot = (c) => ({ x: c % w, y: Math.floor(c / w) });
    const inner = (p) => p.x >= 1 && p.y >= 1 && p.x <= w - 2 && p.y <= h - 2;
    const isFloor = (p) => inner(p) && tiles[at(p)] === FLOOR;
    const list = (p) => (Array.isArray(p) ? p : [p]);
    const g = { rng, w, h, tiles, rooms: [], objects: [], enemies: [], bushes: [], finds: [], things: {}, exit: null, start: null, goo: [], ground: new Array(w * h).fill(0) };
    const taken = new Set();
    const shut = new Set(); // непроходимое: преграды и предметы эффекта
    let packs = 0;
    const around = (p, r = 1) => { const out = []; for (let y = p.y - r; y <= p.y + r; y++) for (let x = p.x - r; x <= p.x + r; x++) if ((x !== p.x || y !== p.y) && inner({ x, y })) out.push({ x, y }); return out; };
    const box = (p, n, m = n) => { const out = []; for (let y = 0; y < m; y++) for (let x = 0; x < n; x++) out.push({ x: p.x + x, y: p.y + y }); return out; };

    /* Шаги от входа по клеткам, -1 — не дойти. */
    function flood(more) {
      const no = new Uint8Array(w * h);
      for (const c of shut) no[c] = 1;
      for (const p of list(more)) no[at(p)] = 1;
      const out = new Int16Array(w * h).fill(-1);
      const queue = [at(g.start)];
      out[queue[0]] = 0;
      for (let i = 0; i < queue.length; i++) {
        const c = queue[i];
        for (const [dx, dy] of DIRS8) {
          const n = c + dy * w + dx; // край карты — всегда стена
          if (tiles[n] !== FLOOR || no[n] || out[n] >= 0) continue;
          if (dx && dy) {
            const [a, b] = [c + dx, c + dy * w];
            if (tiles[a] === WALL || tiles[b] === WALL || (no[a] && no[b])) continue;
          }
          out[n] = out[c] + 1;
          queue.push(n);
        }
      }
      return out;
    }

    Object.assign(g, {
      at, isFloor, around, box, inner,
      cells: (area = { x: 1, y: 1, w: w - 2, h: h - 2 }) => box(area, area.w, area.h).filter(inner),
      floors: (area) => g.cells(area).filter(isFloor),
      floor: (p) => list(p).forEach((q) => { if (inner(q)) tiles[at(q)] = FLOOR; }),
      wall: (p) => list(p).forEach((q) => { if (inner(q)) tiles[at(q)] = WALL; }),
      take: (p) => list(p).forEach((q) => taken.add(at(q))),
      free: (p) => isFloor(p) && !taken.has(at(p)) && !shut.has(at(p)),
      /* Зал; cut — сколько срезать с углов. */
      room(x, y, rw, rh, { cut = 0, role = 'hall' } = {}) {
        const r = { x, y, w: rw, h: rh, role, cx: x + (rw >> 1), cy: y + (rh >> 1) };
        g.floor(box(r, rw, rh).filter((p) => Math.min(p.x - x, x + rw - 1 - p.x) + Math.min(p.y - y, y + rh - 1 - p.y) >= cut));
        g.rooms.push(r);
        return r;
      },
      /* Ход из a в b шириной width с одним поворотом. Вернёт свою середину по клеткам. */
      path(a, b, width = 3) {
        const flat = rng.chance(0.5);
        const turn = flat ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
        const line = [xy(a)];
        const lo = -((width - 1) >> 1);
        for (const to of [turn, b]) for (let p = line[line.length - 1]; p.x !== to.x || p.y !== to.y;) {
          p = { x: p.x + Math.sign(to.x - p.x), y: p.y + Math.sign(to.y - p.y) };
          line.push(p);
        }
        for (const p of line) g.floor(box({ x: p.x + lo, y: p.y + lo }, width));
        return line;
      },
      /* Залы врозь, соединённые ходами: дерево и loops лишних. size — [от, до] по стороне, gap — стена между ними. null — не уместились. */
      halls({ count = 5, size = [6, 8], gap = 2, width = 3, loops = 2, cut = 1 } = {}) {
        const made = [];
        for (let i = 0; i < 400 && made.length < count; i++) {
          const [rw, rh] = [rng.int(...size), rng.int(...size)];
          const r = { x: rng.int(2, w - 3 - rw), y: rng.int(2, h - 3 - rh), w: rw, h: rh };
          if (made.some((q) => r.x < q.x + q.w + gap && q.x < r.x + r.w + gap && r.y < q.y + q.h + gap && q.y < r.y + r.h + gap)) continue;
          made.push(g.room(r.x, r.y, rw, rh, { cut }));
        }
        if (made.length < count) return null;
        const mid = (r) => ({ x: r.cx, y: r.cy });
        const far = (a, b) => dist(mid(a), mid(b));
        const inside = [made[0]];
        const joined = new Set();
        const join = (a, b) => { joined.add(made.indexOf(a) + ',' + made.indexOf(b)); g.path(mid(a), mid(b), width); };
        while (inside.length < made.length) {
          let best = null;
          for (const a of inside) for (const b of made) if (!inside.includes(b) && (!best || far(a, b) < far(best[0], best[1]))) best = [a, b];
          join(...best);
          inside.push(best[1]);
        }
        const more = made.flatMap((a, i) => made.slice(i + 1).map((b) => [a, b])).filter(([a, b]) => ![[a, b], [b, a]].some(([p, q]) => joined.has(made.indexOf(p) + ',' + made.indexOf(q)))).sort((p, q) => far(...p) - far(...q));
        for (const pair of more.slice(0, loops)) join(...pair);
        return made;
      },
      /* Выход в лагерь — ниша в стене зала r (по умолчанию самого южного); перед ней чисто. false — не нашлось. */
      gate(r) {
        const room = r || g.rooms.slice().sort((a, b) => b.y + b.h - a.y - a.h)[0];
        const spots = [];
        for (const p of g.cells({ x: room.x - 1, y: room.y - 1, w: room.w + 2, h: room.h + 2 })) {
          if (isFloor(p)) continue;
          const open = around(p).filter(isFloor);
          const side = DIRS.map(([dx, dy]) => ({ x: p.x + dx, y: p.y + dy })).filter(isFloor);
          if (side.length === 1 && open.length === 3) spots.push({ p, side: side[0] });
        }
        if (!spots.length) return false;
        const { p, side } = rng.pick(spots);
        g.floor(p);
        g.exit = { id: 'exit1', to: 'camp', ...p };
        g.start = xy(side);
        g.entry = room;
        g.take([p, side, ...around(side)]);
        return true;
      },
      /* Шаги от входа по проходимому: Map клетка → шаги. more — клетки, будто тоже закрыты. Углы — как в бою. */
      steps: (more = []) => { const far = flood(more); const out = new Map(); for (let c = 0; c < far.length; c++) if (far[c] >= 0) out.set(c, far[c]); return out; },
      /* Можно ли закрыть клетки: всё, до чего доходили, по-прежнему достижимо, у ящиков и бочек есть куда катиться. */
      passable(cells) {
        const own = new Set(list(cells).map(at));
        const now = flood(cells);
        if (flood([]).some((n, c) => n >= 0 && now[c] < 0 && !own.has(c))) return false;
        const open = (p) => isFloor(p) && !shut.has(at(p)) && !own.has(at(p));
        return g.objects.every((o) => !['crate', 'oil_barrel'].includes(o.type) || [[1, 0], [0, 1]].some(([dx, dy]) => open({ x: o.x + dx, y: o.y + dy }) && open({ x: o.x - dx, y: o.y - dy }))) &&
          g.objects.every((o) => !o.blocks || around(o).some((q) => now[at(q)] >= 0));
      },
      /* Непроходимый предмет эффекта на клетках: false — заперло бы проход или занято. */
      block(cells) {
        const own = list(cells);
        if (!own.every(g.free) || !g.passable(own)) return false;
        own.forEach((p) => { shut.add(at(p)); taken.add(at(p)); });
        return true;
      },
      /* Провал: то же, но клетка перестаёт быть полом. */
      chasm(cells) {
        if (!g.block(cells)) return false;
        for (const p of list(cells)) { tiles[at(p)] = CHASM; shut.delete(at(p)); }
        return true;
      },
      /* Обычный предмет (Content.OBJECTS). */
      put(type, p, more = {}) {
        const { blocks, opaque } = Content.OBJECTS[type];
        const o = { type, x: p.x, y: p.y, blocks, opaque, ...more };
        if (!g.free(p)) return null;
        g.objects.push(o);
        if (blocks ? !g.block(p) : false) { g.objects.pop(); return null; }
        g.take(p);
        return o;
      },
      /* Случайная свободная клетка, подходящая под fits; из cells или любая. null — нет. */
      spot: (fits = () => true, cells = g.cells()) => rng.shuffle(cells.filter((p) => g.free(p) && fits(p)))[0] || null,
      bush(p, herb) {
        if (!p || !g.free(p)) return false;
        g.bushes.push({ x: p.x, y: p.y, herb });
        g.take(p);
        return true;
      },
      /* Враги рядом друг с другом на клетках cells; ближе calm + 2 клеток к входу не встанут. asleep — спят ли. false — не уместились. */
      foes(types, cells = g.cells(), asleep = rng.chance(0.5)) {
        const own = [];
        const herd = types.some((t) => t === 'rats' || t === 'wolf') ? packs++ : null;
        for (const type of types) {
          const p = rng.shuffle(cells).find((q) => g.free(q) && dist(q, g.exit) > R.CAMP.away.calm + 2 && (own.length ? own.some((e) => dist(e, q) <= 3) : g.enemies.every((e) => dist(e, q) > 4)));
          if (!p) { for (const e of own) { taken.delete(at(e)); g.enemies.splice(g.enemies.indexOf(e), 1); } return false; }
          const e = { type, ...xy(p), asleep, ...(type === 'rats' || type === 'wolf' ? { pack: herd } : {}) };
          own.push(e);
          g.enemies.push(e);
          g.take(p);
        }
        return true;
      },
      /* Находка: chest — сундук с вещью (best — лучшая), cart — припасы, rest — костёр. keepers — кто стережёт. */
      find(kind, cells = g.cells(), { best = false, keepers = null } = {}) {
        const type = { chest: 'chest', cart: 'chest', rest: 'campfire' }[kind];
        for (const p of rng.shuffle(cells.filter((q) => g.free(q) && around(q).filter(isFloor).length >= 5)).slice(0, 12)) {
          const o = g.put(type, p, kind === 'chest' ? { loot: best ? 'best' : 'item' } : kind === 'cart' ? { loot: 'cart' } : {});
          if (!o) continue;
          if (keepers && !g.foes(keepers, around(p, 3))) { g.objects.splice(g.objects.indexOf(o), 1); shut.delete(at(p)); taken.delete(at(p)); continue; }
          g.finds.push({ id: 'find' + (g.finds.length + 1), kind, ...xy(p), sign: kind === 'chest' ? 'light' : 'smoke', ...(best ? { best } : {}) });
          return true;
        }
        return false;
      },
      /* Обычное убранство: три куста вдали друг от друга, сундук под охраной подальше от входа, ещё одна находка, жильцы. false — не сошлось.
       * dwellers — стайки [[вид, ...], ...], groups — сколько из них поселить. */
      dress({ herb, dwellers, groups = 3, keepers = KEEPERS, second = ['cart', 'rest'], junk = ['rubble', 'bones', 'crate'] }) {
        const way = g.steps();
        const far = (p) => way.get(at(p)) || 0;
        const deep = Math.max(...way.values());
        for (const gap of [9, 7, 5]) for (let i = 0; i < 40 && g.bushes.length < 3; i++) {
          g.bush(g.spot((p) => far(p) >= 10 && around(p).filter(isFloor).length >= 5 && g.bushes.every((b) => dist(b, p) >= gap)), herb);
        }
        if (g.bushes.length < 3) return false;
        if (!g.find('chest', g.cells().filter((p) => far(p) >= deep * 0.6), { keepers: rng.pick(keepers) })) return false;
        if (!g.find(rng.pick(second), g.cells().filter((p) => far(p) >= 8 && g.finds.every((f) => dist(f, p) >= 8)))) return false;
        const queue = [...rng.shuffle(dwellers), ...rng.shuffle(dwellers)];
        for (let n = 0; n < groups;) { if (!queue.length) return false; if (g.foes(queue.shift())) n++; }
        for (let i = rng.int(4, 7); i > 0; i--) { const p = g.spot((q) => around(q).every(isFloor)); if (p) g.put(rng.pick(junk), p); }
        return true;
      },
      /* Готовая карта; null — что-то недостижимо или не хватает входа. */
      done() {
        if (!g.exit) return null;
        const way = g.steps();
        const lost = g.cells().filter((p) => isFloor(p) && !shut.has(at(p)) && !way.has(at(p)));
        if (lost.some((p) => taken.has(at(p)))) return null;
        g.wall(lost); // глухие карманы зарастают
        const near = (p) => way.has(at(p)) || around(p).some((q) => way.has(at(q)));
        if (![...g.objects, ...g.bushes, ...g.enemies].every(near)) return null;
        const walls = [];
        for (let y = 0; y < h - 1; y++) for (let x = 0; x < w; x++) if (tiles[at({ x, y })] === WALL && tiles[at({ x, y: y + 1 })] === FLOOR) walls.push({ x, y, front: Content.WALLS.fronts[0].id, overlay: null });
        return {
          w, h, floor: 1, tiles, ground: g.ground, goo: g.goo, start: g.start, goal: g.start, exits: [g.exit], gates: [], zones: [], finds: g.finds,
          objects: g.objects, enemies: g.enemies, camp: { bushes: g.bushes }, things: g.things,
          stairs: null, exit: null, dragon: null, secret: null, boss: null, npc: null, rift: null, trace: null, loops: [], openings: [], walls,
          rooms: g.rooms.map((r, id) => ({ x: r.x, y: r.y, w: r.w, h: r.h, id, role: r.role, theme: null, start: r === g.entry, camp: false, medicine: false, rift: false, secret: false })),
          danger: { budget: 0, spent: 0, swarm: 0 }, goalDistance: 1,
        };
      },
    });
    return g;
  }

  /* Поставить непроходимый предмет эффекта в таблицы хода (зовут из def.index). size: 3 — занимает 3x3 вокруг x, y. */
  function prop(w, { type, x, y, size = 1, opaque = false }) {
    const r = (size - 1) >> 1;
    for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) {
      if (!M.inside(i, j)) continue;
      const c = cell({ x: i, y: j });
      if (!w.obj[c] && !w.who[c]) w.obj[c] = { type, x: i, y: j, blocks: true, opaque, zone: true };
    }
  }
  const kit = {
    ...ZoneFx.kit, Foes, M, R, AI, Items, FLOOR, WALL, CHASM, DIRS, DIRS8, dist, near: AI.near, cell, point: AI.point, data, prop, ground,
    /* Урон стрелы или броска по герою: железный чай его убавляет. */
    soften: (w, amount) => Camp.soften(w.s, amount),
  };

  return { IDS, SECRET, NAMES, hostOf, register, get, here, data, actionOf, build, building, check, init, fx, kit };
});
