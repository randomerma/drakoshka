/* Генератор этажа рогалика: чистая логика, без DOM и без Math.random.
 * Размер карты. Обычный этаж — BASE_W x BASE_H; карта с другим размером несёт его в map.w и map.h. Клетка — одно число (y * W + x),
 * поэтому ширина у всех модулей общая и нынешняя: её ставит useMap(map). Combat зовёт его сам, создавая мир; кто считает клетки
 * вне Combat (бот, экран, проверки) — зовёт перед счётом. W и H здесь — живые: читать их как MapGen.W, а в переменную
 * модуля класть через onSize(fn): fn(w, h) вызывается сразу и при каждой смене размера.
 * Браузер: глобал MapGen. Node: require('./mapgen.js'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./content.js'), require('./rooms.js'));
  else root.MapGen = factory(root.Content, root.Rooms);
})(typeof self !== 'undefined' ? self : this, function (Content, Rooms) {
  'use strict';

  const BASE_W = 24;
  const BASE_H = 32;
  let W = BASE_W;
  let H = BASE_H;
  const WALL = 0;
  const FLOOR = 1;
  const CHASM = 2; // не пройти; обзор, стрельбу и запах не держит
  const MAX_FLOOR = 5;
  const MIN_ENEMY_DISTANCE = 6;
  const MIN_GOAL_DISTANCE = 22;
  const MEDICINE_FLOOR = 3;
  const MIN_MEDICINE_DETOUR = 6; // лишних шагов туда и обратно
  const CAMP_FLOORS = [2, 5];
  const MIN_CHASM_DETOUR = 3;    // во сколько раз обход длиннее прямой через пропасть
  const MIN_COVERS = 2;
  const MIN_EXIT_FROM_BOSS = 3;
  const KEPT_DEAD_ENDS = 2;
  const MAX_ATTEMPTS = 2000;
  const PLAN_PATIENCE = 60;    // столько неудачных раскладок — и планы берутся следующие в очереди
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const DIRS8 = [...DIRS, [1, -1], [1, 1], [-1, 1], [-1, -1]];
  const STEPS = [-W, 1, W, -1]; // те же направления в номерах клеток

  const { OBJECTS, WALLS, ENEMIES, RIFT_ENEMIES, DISGUISES, DANGER_BUDGET, SWARM_BUDGET, SWARMS, SQUADS, TRAITS, TRAIT_ODDS, KEEN, ELITES, KEYS, PLAN_KEYS, PLAN_RULES, THEMES, LAIRS } = Content;
  const { PLANS } = Rooms;

  const idx = (x, y) => y * W + x;
  const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

  // ---------- размер карты ----------

  const watchers = [];
  function useSize(w, h) {
    if (w === W && h === H) return;
    W = w;
    H = h;
    STEPS[0] = -W;
    STEPS[2] = W;
    for (const fn of watchers) fn(W, H);
  }
  /* Считать клетки по размеру этой карты; у карт без размера он обычный. */
  const useMap = (map) => useSize(map.w || BASE_W, map.h || BASE_H);
  const onSize = (fn) => { watchers.push(fn); fn(W, H); };

  // ---------- случайность ----------

  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function createRng(key) {
    let a = hashString(key);
    const next = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
    const chance = (p) => next() < p;
    const pick = (list) => list[Math.floor(next() * list.length)];
    const shuffle = (list) => {
      const out = list.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    };
    return { next, int, chance, pick, shuffle };
  }

  // ---------- план забега ----------

  /* Решения, общие для всех этажей одного seed: где какая элита, где NPC и где разлом. */
  function runPlan(seed) {
    const rng = createRng(String(seed) + '|run');
    rng.next(); // прежний жребий двух элит: остальной план забега от него не сдвигается
    const order = createRng(String(seed) + '|elites').shuffle(Object.keys(ELITES));
    const elites = { 2: order[0] };
    elites[rng.pick([3, 4])] = order[1];
    const npcFloors = rng.shuffle([1, 2, 3, 4]).slice(0, rng.int(2, 3)).sort();
    const riftFloors = rng.shuffle([1, 2, 3, 4]).slice(0, rng.int(1, 2)).sort();
    return { elites, npcFloors, riftFloors, boss: bossOf(seed) };
  }

  /* Кто из финальных боссов ждёт на 5 этаже. Свой поток случайных чисел: остальной план забега от него не зависит. */
  const bossOf = (seed) => createRng(String(seed) + '|boss').pick(Object.keys(LAIRS));

  // ---------- комнаты-планы ----------

  const areaOf = (p) => p.rows.length * p.rows[0].length;
  /* Похожи, если общих меток не меньше половины всех. */
  const alike = (a, b) => {
    const common = a.tags.filter((t) => b.tags.includes(t)).length;
    return common * 2 >= a.tags.length + b.tags.length - common;
  };

  /* Какие планы ждут на каком этаже: у каждого плана в забеге один этаж, поэтому дважды он не встретится.
   * Очереди равной длины: сперва планы, которым подходит меньше этажей. Соседи в очереди и на соседних этажах непохожи. */
  function planQueues(seed) {
    const rng = createRng(seed + '|rooms');
    const fits = PLANS.map((p) => ({ p, floors: [1, 2, 3, 4, 5].filter((f) => f >= p.floors[0] && f <= p.floors[1] && areaOf(p) <= PLAN_RULES.largest[f]) }));
    const queues = [null, [], [], [], [], []];
    const out = new Set(); // похожие на другой план этого забега
    for (const { p } of rng.shuffle(fits)) if (!out.has(p.id)) for (const id of p.twins || []) out.add(id);
    for (const { p, floors } of rng.shuffle(fits.filter((q) => !out.has(q.p.id))).sort((a, b) => a.floors.length - b.floors.length)) {
      const to = rng.shuffle(floors).sort((a, b) => queues[a].length - queues[b].length)[0];
      if (to) queues[to].push(p);
    }
    let last = [];
    return queues.map((queue) => {
      if (!queue) return null;
      const rest = rng.shuffle(queue);
      const out = [];
      while (rest.length) {
        const next = rest.slice(0, 5).find((p) => !last.some((q) => alike(p, q))) || rest[0]; // заглядываем недалеко, иначе редкие метки вытеснят остальные
        rest.splice(rest.indexOf(next), 1);
        out.push(next);
        last = [...last, next].slice(-3);
      }
      last = out.slice(0, 3); // с этим будут сравнивать следующий этаж
      return out;
    });
  }

  /* Планы этажа и кто в них живёт. Опасность берётся из запаса этажа, крысы и личинки глубже второго — из запаса мелочи.
   * Состав не лезет в запас или предел вида — берётся другой, затем часть мест, затем другой план. skip — сколько первых в очереди пропустить. */
  function pickPlans(rng, floor, queue, withRift, skip) {
    const [least, most] = PLAN_RULES.count[floor];
    const wanted = rng.int(least, most);
    const purse = { main: DANGER_BUDGET[floor], swarm: SWARM_BUDGET[floor], used: {}, packs: {} };
    if (withRift) { purse.main -= ENEMIES.skeleton_archer.cost; purse.used.skeleton_archer = 1; }
    let area = withRift ? PLAN_RULES.rift : PLAN_RULES.area[floor];
    let chests = PLAN_RULES.chests;
    const out = [];
    const order = queue.map((_, i) => queue[(i + skip) % queue.length]);
    for (const strict of [true, false]) {
      for (const plan of order) {
        if (out.length >= (strict ? wanted : least)) break;
        const size = (plan.rows.length + 3) * (plan.rows[0].length + 3);
        const loot = plan.rows.join('').split('C').length - 1;
        if (size > area || loot > chests || out.some((o) => o.plan === plan || (strict && alike(o.plan, plan)))) continue;
        const foes = settlers(rng, floor, plan, purse, Math.max(0, least - out.length - 1) * 2);
        if (!foes) continue;
        out.push({ plan, foes });
        area -= size;
        chests -= loot;
      }
    }
    return out;
  }

  /* Состав для плана: [{ at: место, type, swarm }] и списание из запаса purse. keep — сколько оставить следующим планам. */
  function settlers(rng, floor, plan, purse, keep) {
    const take = (list, partly) => {
      const p = { ...purse, used: { ...purse.used }, packs: { ...purse.packs } };
      const got = [];
      for (const [at, type] of list) {
        const { cost, floors, max, maxOn } = ENEMIES[type];
        const herd = SWARMS[type];
        const own = !herd || (herd.core && between(herd.core, floor));
        let from = null;
        if (between(floors, floor) && (!herd || (p.packs[type] || 0) < herd.max[floor])) {
          if (own && cost <= p.main - keep && (p.used[type] || 0) < (maxOn?.[floor] ?? max)) from = 'main';
          else if (herd && cost <= p.swarm) from = 'swarm';
        }
        if (!from) { if (partly) continue; return null; }
        p[from] -= cost;
        if (from === 'main') p.used[type] = (p.used[type] || 0) + 1;
        if (herd) p.packs[type] = (p.packs[type] || 0) + 1;
        got.push({ at, type, swarm: from === 'swarm' });
      }
      return got.length ? { got, p } : null;
    };
    const sets = rng.shuffle(plan.foes.filter((s) => !s.floors || between(s.floors, floor))).map((s) => Object.entries(s).filter(([k]) => k !== 'floors'));
    if (rng.chance(SQUADS.favor)) {
      const paired = (s) => SQUADS.pairs[0].every((t) => s.some(([, type]) => type === t));
      sets.sort((a, b) => paired(b) - paired(a));
    }
    const whole = sets.map((s) => take(s, false)).filter(Boolean);
    if (floor === MAX_FLOOR) whole.sort((a, b) => a.p.main - b.p.main); // комнат мало: план берёт на себя побольше
    const best = whole[0] ||
      sets.map((s) => take(s, true)).filter(Boolean).sort((a, b) => b.got.length - a.got.length)[0];
    if (!best) return null;
    Object.assign(purse, best.p);
    return best.got;
  }

  /* Входы плана, связанные между собой шагами по 4 сторонам в обход предметов: через них комнату можно пройти насквозь. */
  const gates = new Map();
  function gatesOf(plan) {
    if (gates.has(plan)) return gates.get(plan);
    const { rows } = plan;
    const w = rows[0].length;
    const pass = (x, y) => y >= 0 && y < rows.length && x >= 0 && x < w && /[.+1-6*rnwm]/.test(rows[y][x]);
    let best = [];
    const seen = new Set();
    rows.forEach((row, y) => [...row].forEach((k, x) => {
      if (k !== '+' || seen.has(y * w + x)) return;
      const line = [[x, y]];
      seen.add(y * w + x);
      const mine = [];
      for (const [i, j] of line) {
        if (rows[j][i] === '+') mine.push(j * w + i);
        for (const [dx, dy] of DIRS) {
          if (!pass(i + dx, j + dy) || seen.has((j + dy) * w + i + dx)) continue;
          seen.add((j + dy) * w + i + dx);
          line.push([i + dx, j + dy]);
        }
      }
      if (mine.length > best.length) best = mine;
    }));
    gates.set(plan, new Set(best));
    return gates.get(plan);
  }

  // ---------- поиск по сетке ----------

  /* Расстояния в шагах (4 направления) от точки; -1 — недостижимо. */
  const distances = (sx, sy, passable) => spreadFrom([{ x: sx, y: sy }], passable);

  /* То же от ближайшей из нескольких точек. */
  function spreadFrom(sources, passable) {
    const dist = new Int16Array(W * H).fill(-1);
    const queue = sources.map((p) => idx(p.x, p.y));
    for (const c of queue) dist[c] = 0;
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q];
      const x = c % W;
      const y = (c - x) / W;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inside(nx, ny)) continue;
        const n = idx(nx, ny);
        if (dist[n] !== -1 || !passable(nx, ny)) continue;
        dist[n] = dist[c] + 1;
        queue.push(n);
      }
    }
    return dist;
  }

  /* Расстояние запаха: держат только стены; двери, ямы, пропасть и предметы — нет. -1 — не доходит. */
  function smellDistances(map, x, y) {
    const out = new Int16Array(W * H).fill(-1);
    const queue = [idx(x, y)];
    out[queue[0]] = 0;
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q];
      for (const [dx, dy] of DIRS8) {
        const n = c + dy * W + dx;
        if (!inside(c % W + dx, Math.floor(c / W) + dy) || out[n] !== -1 || map.tiles[n] === WALL) continue;
        if (dx && dy && (map.tiles[c + dx] === WALL || map.tiles[c + dy * W] === WALL)) continue; // угол не срезать
        out[n] = out[c] + 1;
        queue.push(n);
      }
    }
    return out;
  }

  /* Ненормальное место для предмета: обычные сундуки, двери и шкафы так не стоят никогда,
   * мимик под их видом — всегда. В комнате-плане он одиночка посреди пола, рядом кости. type — 'chest' | 'door' | 'bookshelf'. */
  function isSuspicious(map, type, x, y) {
    useMap(map);
    const tile = (i, j) => (inside(i, j) ? map.tiles[idx(i, j)] : WALL);
    const inRoom = map.rooms.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
    if (type !== 'door' && map.rooms.some((r) => r.plan && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)) { // посреди пола, рядом кости
      if (tile(x, y) !== FLOOR || !map.objects) return false;
      const beside = (kind) => map.objects.some((o) => o.type === kind && Math.abs(o.x - x) + Math.abs(o.y - y) === 1);
      return DIRS8.every(([dx, dy]) => tile(x + dx, y + dy) !== WALL) && beside('bones') && !beside(type);
    }
    if (type === 'chest') { // посреди коридора
      return tile(x, y) === FLOOR && !inRoom && !map.openings.some((o) => o.x === x && o.y === y);
    }
    if (type === 'door') { // на глухой стене: пол с одной стороны, за стеной две клетки камня
      if (tile(x, y) !== WALL) return false;
      const open = DIRS.filter(([dx, dy]) => tile(x + dx, y + dy) !== WALL);
      if (open.length !== 1) return false;
      const [dx, dy] = open[0];
      return tile(x + dx, y + dy) === FLOOR && tile(x - 2 * dx, y - 2 * dy) === WALL;
    }
    if (type === 'bookshelf') { // посреди комнаты, вокруг ни одной стены
      if (tile(x, y) !== FLOOR || !inRoom) return false;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (tile(x + i, y + j) === WALL) return false;
      return true;
    }
    return false;
  }

  /* Путь без стартовой клетки. Если цель занята — ведёт к соседней.
   * avoid — клетки, на которые наступают только без иного выхода (шипы):
   * сперва наименьшее их число, затем наименьшая длина.
   * near(a, b) — если задана, ходит по 8 направлениям там, где она разрешает (Combat.isNear); без неё — по 4.
   * null — пути нет, [] — уже на месте. */
  function findPath(from, to, passable, avoid = () => false, near = null) {
    const sides = near ? DIRS8 : DIRS;
    const PENALTY = W * H;
    const cost = new Int32Array(W * H).fill(-1);
    const prev = new Int32Array(W * H).fill(-1);
    const closed = new Uint8Array(W * H);
    const open = [idx(from.x, from.y)];
    cost[open[0]] = 0;
    while (open.length) {
      let k = 0;
      for (let i = 1; i < open.length; i++) if (cost[open[i]] < cost[open[k]]) k = i;
      const c = open.splice(k, 1)[0];
      closed[c] = 1;
      const x = c % W;
      const y = (c - x) / W;
      for (const [dx, dy] of sides) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inside(nx, ny) || closed[idx(nx, ny)] || !passable(nx, ny)) continue;
        if (near && !near({ x, y }, { x: nx, y: ny })) continue;
        const n = idx(nx, ny);
        const next = cost[c] + 1 + (avoid(nx, ny) ? PENALTY : 0);
        if (cost[n] !== -1 && cost[n] <= next) continue;
        if (cost[n] === -1) open.push(n);
        cost[n] = next;
        prev[n] = c;
      }
    }
    const goals = passable(to.x, to.y) ? [to] : sides.map(([dx, dy]) => ({ x: to.x + dx, y: to.y + dy })).filter((g) => !near || near(g, to));
    let best = -1;
    for (const g of goals) {
      if (!inside(g.x, g.y)) continue;
      const c = idx(g.x, g.y);
      if (cost[c] >= 0 && (best < 0 || cost[c] < cost[best])) best = c;
    }
    if (best < 0) return null;
    const path = [];
    for (let c = best; prev[c] !== -1; c = prev[c]) path.push({ x: c % W, y: Math.floor(c / W) });
    return path.reverse();
  }

  /* Симметричное поле зрения (shadowcasting): если А видит Б, то и Б видит А. */
  function computeFov(cx, cy, radius, opaque) {
    const seen = new Uint8Array(W * H);
    seen[idx(cx, cy)] = 1;
    const isOpaque = (x, y) => !inside(x, y) || opaque(x, y);
    const quadrants = [
      (d, c) => [cx + c, cy - d],
      (d, c) => [cx + c, cy + d],
      (d, c) => [cx + d, cy + c],
      (d, c) => [cx - d, cy + c],
    ];
    const EPS = 1e-9;
    for (const at of quadrants) {
      const stack = [[1, -1, 1]];
      while (stack.length) {
        const [depth, startSlope, end] = stack.pop();
        if (depth > radius) continue;
        let start = startSlope;
        const lo = Math.floor(depth * start + 0.5 + EPS);
        const hi = Math.ceil(depth * end - 0.5 - EPS);
        let prev = null;
        for (let col = lo; col <= hi; col++) {
          const [x, y] = at(depth, col);
          const wall = isOpaque(x, y);
          const symmetric = col >= depth * start - EPS && col <= depth * end + EPS;
          if ((wall || symmetric) && inside(x, y)) { // дальность — max(|dx|, |dy|)
            seen[idx(x, y)] = 1;
          }
          if (prev === true && !wall) start = (2 * col - 1) / (2 * depth);
          if (prev === false && wall) stack.push([depth + 1, start, (2 * col - 1) / (2 * depth)]);
          prev = wall;
        }
        if (prev === false) stack.push([depth + 1, start, end]);
      }
    }
    return seen;
  }

  // ---------- комнаты и коридоры ----------

  function createLayout(rng, floor, withRift, picks) {
    const tiles = new Uint8Array(W * H);
    const owner = new Int8Array(W * H).fill(-1); // номер комнаты
    const ring = new Uint8Array(W * H);          // стены вокруг комнат
    const corridor = new Uint8Array(W * H);
    const rooms = [];
    const openings = [];

    function addRoom(x, y, w, h, role) {
      const room = { id: rooms.length, x, y, w, h, role };
      rooms.push(room);
      for (let j = y - 1; j <= y + h; j++) {
        for (let i = x - 1; i <= x + w; i++) {
          if (i >= x && i < x + w && j >= y && j < y + h) {
            tiles[idx(i, j)] = FLOOR;
            owner[idx(i, j)] = room.id;
          } else {
            ring[idx(i, j)] = 1;
          }
        }
      }
      return room;
    }

    // Между комнатами минимум 3 клетки: стена, коридор, стена.
    const fits = (x, y, w, h) => rooms.every((r) =>
      x >= r.x + r.w + 3 || r.x >= x + w + 3 || y >= r.y + r.h + 3 || r.y >= y + h + 3);

    if (floor === MAX_FLOOR) addArena();
    const rift = withRift ? addRift() : null;
    const apart = new Uint8Array(W * H); // пол плана, до которого не дойти: острова
    if (picks.length) {
      for (const pick of rng.shuffle(picks)) addPlan(pick);
      if (rooms.filter((r) => r.plan).length < Math.min(picks.length, PLAN_RULES.count[floor][0])) return null;
    }

    const target = floor === MAX_FLOOR ? 8 : rng.int(8, 10);
    for (let t = 0; t < 600 && rooms.length < target; t++) {
      const big = rng.chance(0.25);
      const w = big ? rng.int(6, 8) : rng.int(4, 6);
      const h = big ? rng.int(6, 7) : rng.int(3, 6);
      const x = rng.int(1, W - 1 - w);
      const y = rng.int(1, H - 1 - h);
      if (fits(x, y, w, h)) addRoom(x, y, w, h, 'room');
    }
    if (rooms.length < enough()) return null;

    /* Сколько комнат нужно этажу: на пятом кроме арены, темницы, старта, привала и планов — ещё и на врагов из остатка запаса. */
    function enough() {
      if (floor !== MAX_FLOOR) return picks.length ? 7 : 8;
      const settled = rooms.filter((r) => r.plan);
      const spent = settled.flatMap((r) => r.foes).reduce((sum, e) => sum + (e.swarm ? 0 : ENEMIES[e.type].cost), 0);
      return 4 + settled.length + Math.ceil((DANGER_BUDGET[floor] - spent) / 9);
    }

    /* Комната по плану: поворот, отражение и место случайные. */
    function addPlan({ plan, foes }) {
      for (let t = 0; t < 40; t++) {
        const turn = rng.int(0, 3);
        const flip = rng.chance(0.5);
        const [w, h] = turn % 2 ? [plan.rows.length, plan.rows[0].length] : [plan.rows[0].length, plan.rows.length];
        if (w > W - 2) continue;
        const x = rng.int(1, W - 1 - w);
        const y = rng.int(1, H - 1 - h);
        if (!fits(x, y, w, h)) continue;
        const room = addRoom(x, y, w, h, 'room');
        const { cells } = transformStamp(plan.rows, turn, flip);
        const open = gatesOf(plan);
        Object.assign(room, { plan, turn, flip, foes, spots: {}, items: [], gates: new Set() });
        cells.forEach((c, i) => {
          const p = { x: x + c.x, y: y + c.y };
          const n = idx(p.x, p.y);
          const type = PLAN_KEYS[c.key];
          if (c.key === '#') tiles[n] = WALL;
          else if (c.key === '~' || (type === 'pit' && !between(OBJECTS.pit.floors, floor))) tiles[n] = CHASM;
          else if (type) room.items.push({ type, ...p });
          else if (c.key > '0' && c.key < '7') room.spots[c.key] = p;
          if (open.has(i)) room.gates.add(n);
        });
        const [gate] = room.gates;
        const walk = distances(gate % W, Math.floor(gate / W), (i, j) => tiles[idx(i, j)] === FLOOR && owner[idx(i, j)] === room.id);
        for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (tiles[idx(i, j)] === FLOOR && walk[idx(i, j)] < 0) apart[idx(i, j)] = 1;
        return;
      }
    }


    /* Комната-разлом: пропасть от стены до стены делит её на два берега глубиной от 3 клеток.
     * Для коридоров берега — две отдельные комнаты, напрямую их не соединяют. */
    function addRift() {
      const across = rng.int(5, 6);
      const zone = rng.int(2, 3);
      const long = zone + 6;
      const vertical = rng.chance(0.5); // берега сверху и снизу
      const w = vertical ? across : long;
      const h = vertical ? long : across;
      const room = addRoom(rng.int(1, W - 1 - w), rng.int(1, H - 1 - h), w, h, 'room');
      room.rift = true;
      const lateSide = rng.chance(0.5); // какой берег с уступом
      const notch = zone === 3 ? rng.int(0, 3) : 0;
      const mirrored = rng.chance(0.5);
      const chasm = [];
      for (let k = 0; k < across; k++) {
        const ledge = (mirrored ? across - 1 - k : k) < notch;
        for (let d = 0; d < zone; d++) {
          if (ledge && d === (lateSide ? zone - 1 : 0)) continue;
          const p = vertical ? { x: room.x + k, y: room.y + 3 + d } : { x: room.x + 3 + d, y: room.y + k };
          tiles[idx(p.x, p.y)] = CHASM;
          chasm.push(p);
        }
      }
      const bank = (n) => ({
        id: 100 + n, room, role: 'bank', w: vertical ? w : 3, h: vertical ? 3 : h,
        x: room.x + (vertical ? 0 : n * (zone + 3)), y: room.y + (vertical ? n * (zone + 3) : 0),
      });
      return { room, vertical, chasm, zone, banks: [bank(0), bank(1)] };
    }

    /* Этаж 5: комната дракошки — тупик, вход в неё только через арену.
     * Она глубиной 6: у дальней стены дракошка, перед ним свободно не меньше 5x5. */
    function addArena() {
      const aw = rng.int(11, 13);
      const ah = rng.int(8, 9);
      const ax = rng.int(1, W - 1 - aw);
      const sw = rng.int(5, 7);
      const sh = 6;
      const sx = rng.int(ax + 1, ax + aw - 1 - sw);
      const top = rng.chance(0.5);
      const doorX = rng.int(sx, sx + sw - 1);
      const arena = addRoom(ax, top ? sh + 2 : H - 2 - sh - ah, aw, ah, 'arena');
      const lair = addRoom(sx, top ? 1 : H - 1 - sh, sw, sh, 'lair');
      const y = top ? sh + 1 : H - 2 - sh;
      tiles[idx(doorX, y)] = FLOOR;
      openings.push({
        x: doorX, y, side: top ? 0 : 2, horizontal: false,
        rooms: [arena.id, lair.id],
        inner: [{ x: doorX, y: y + 1 }, { x: doorX, y: y - 1 }],
      });
      lair.back = top ? 1 : H - 2; // ряд у дальней от входа стены
    }

    const center = (r) => ({ x: r.x + (r.w - 1) / 2, y: r.y + (r.h - 1) / 2 });
    const gap = (a, b) => {
      const p = center(a);
      const q = center(b);
      return Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
    };

    /* Сторона плана, где есть вход; первой — обращённая к соседу. */
    function gateSide(room, dx, dy, attempt) {
      const has = (side) => [...room.gates].some((c) => {
        const x = c % W;
        const y = (c - x) / W;
        return side === 0 ? y === room.y : side === 1 ? x === room.x + room.w - 1 : side === 2 ? y === room.y + room.h - 1 : x === room.x;
      });
      const toward = (side) => DIRS[side][0] * dx + DIRS[side][1] * dy;
      const sides = [0, 1, 2, 3].filter(has).sort((a, b) => toward(b) - toward(a) || a - b);
      return sides[attempt % sides.length];
    }

    function pickOpening(room, other, attempt) {
      const p = center(room);
      const q = center(other);
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      // Сторона, обращённая к соседу; на повторных попытках — вторая по близости.
      const horizontalFirst = Math.abs(dx) - (room.w + other.w) / 2 >
                              Math.abs(dy) - (room.h + other.h) / 2;
      const useX = room.plan ? gateSide(room, dx, dy, attempt) % 2 === 1 : attempt % 2 === 0 ? horizontalFirst : !horizontalFirst;
      const side = room.plan ? gateSide(room, dx, dy, attempt) : useX ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
      const same = openings.filter((o) => o.rooms[0] === room.id && o.side === side);
      const reusable = same.filter((o) => o.outer);
      if (reusable.length && rng.chance(0.5)) return rng.pick(reusable);

      const [nx, ny] = DIRS[side];
      const length = useX ? room.h : room.w;
      const found = [];
      for (let k = 1; k < length - 1; k++) {
        const ix = useX ? (side === 1 ? room.x + room.w - 1 : room.x) : room.x + k;
        const iy = useX ? room.y + k : (side === 2 ? room.y + room.h - 1 : room.y);
        const x = ix + nx;
        const y = iy + ny;
        const ox = x + nx;
        const oy = y + ny;
        if (ox < 1 || oy < 1 || ox > W - 2 || oy > H - 2) continue;
        if (ring[idx(ox, oy)] || owner[idx(ox, oy)] >= 0 || (room.plan && !room.gates.has(idx(ix, iy)))) continue;
        if (same.some((o) => Math.abs(o.x - x) + Math.abs(o.y - y) <= 1)) continue;
        found.push({
          x, y, side, horizontal: useX, rooms: [room.id],
          inner: [{ x: ix, y: iy }], outer: { x: ox, y: oy },
        });
      }
      return found.length ? rng.pick(found) : null;
    }

    /* Дейкстра с учётом направления: прямые коридоры дешевле извилистых,
     * готовые коридоры дешевле новых. */
    function route(from, to) {
      const free = (x, y) => x >= 1 && y >= 1 && x <= W - 2 && y <= H - 2 &&
        owner[idx(x, y)] < 0 && !ring[idx(x, y)];
      const cost = new Int32Array(W * H * 4).fill(1e9);
      const prev = new Int32Array(W * H * 4).fill(-1);
      const buckets = [];
      const push = (s, c, p) => {
        if (c >= cost[s]) return;
        cost[s] = c;
        prev[s] = p;
        (buckets[c] = buckets[c] || []).push(s);
      };
      for (let d = 0; d < 4; d++) push(idx(from.x, from.y) * 4 + d, 0, -1);
      const goal = idx(to.x, to.y);
      for (let c = 0; c < buckets.length; c++) {
        const bucket = buckets[c];
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const s = bucket[i];
          if (cost[s] !== c) continue;
          const cell = s >> 2;
          if (cell === goal) {
            const path = [];
            for (let p = s; p !== -1; p = prev[p]) path.push(p >> 2);
            return path;
          }
          const x = cell % W;
          const y = (cell - x) / W;
          for (let d = 0; d < 4; d++) {
            const nx = x + DIRS[d][0];
            const ny = y + DIRS[d][1];
            if (!free(nx, ny)) continue;
            const n = idx(nx, ny);
            push(n * 4 + d, c + (corridor[n] ? 2 : 3) + (d === (s & 3) ? 0 : 3), s);
          }
        }
      }
      return null;
    }

    function connect(a, b) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const oa = pickOpening(a, b, attempt);
        const ob = pickOpening(b, a, attempt >> 1);
        if (!oa || !ob) continue;
        const path = route(oa.outer, ob.outer);
        if (!path) continue;
        for (const c of path) {
          corridor[c] = 1;
          tiles[c] = FLOOR;
        }
        for (const o of [oa, ob]) {
          if (openings.includes(o)) continue;
          openings.push(o);
          tiles[idx(o.x, o.y)] = FLOOR;
        }
        return true;
      }
      return false;
    }

    /* Число независимых петель: комната считается одной точкой. */
    function countLoops() {
      let nodes = rooms.length;
      let edges = 0;
      const isOpening = new Uint8Array(W * H);
      for (const o of openings) isOpening[idx(o.x, o.y)] = 1;
      for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          const c = idx(x, y);
          if (!corridor[c] && !isOpening[c]) continue;
          nodes++;
          if (corridor[c + 1] || isOpening[c + 1]) edges++;
          if (corridor[c + W] || isOpening[c + W]) edges++;
        }
      }
      for (const o of openings) edges += o.rooms.length;
      return edges - nodes + 1;
    }

    // Остовное дерево по ближайшим комнатам.
    const linkable = rooms.filter((r) => r.role !== 'lair' && !r.rift).concat(rift ? rift.banks : []);
    const sameRift = (a, b) => a.role === 'bank' && b.role === 'bank';
    const joined = [linkable[0]];
    const linked = new Set();
    const key = (a, b) => Math.min(a.id, b.id) + '-' + Math.max(a.id, b.id);
    while (joined.length < linkable.length) {
      let best = null;
      for (const a of joined) {
        for (const b of linkable) {
          if (joined.includes(b) || sameRift(a, b)) continue;
          const g = gap(a, b);
          if (!best || g < best.g) best = { a, b, g };
        }
      }
      if (!connect(best.a, best.b)) return null;
      linked.add(key(best.a, best.b));
      joined.push(best.b);
    }

    /* Этаж 3: пара тупиковых комнат со входом сверху или снизу остаётся без петель —
     * одна станет тайником. Сперва те, вход в которые виден снаружи. */
    const deadEnds = floor !== MEDICINE_FLOOR ? [] : linkable
      .filter((r) => r.role === 'room' && !r.plan)
      .map((room) => ({ room, ways: openings.filter((o) => o.rooms[0] === room.id) }))
      .filter(({ ways }) => ways.length === 1 && !ways[0].horizontal)
      .sort((a, b) => (b.ways[0].side === 2) - (a.ways[0].side === 2))
      .slice(0, KEPT_DEAD_ENDS).map((e) => e.room);
    if (floor === MEDICINE_FLOOR && !deadEnds.length) return null;

    // Дополнительные связи дают 1-2 петли. Разлом одну из них разрывает, поэтому с ним их две.
    const wanted = rift ? 2 : rng.int(1, 2);
    const extra = [];
    const loopable = linkable.filter((r) => !deadEnds.includes(r));
    for (const a of loopable) {
      for (const b of loopable) {
        if (a.id < b.id && !linked.has(key(a, b)) && !sameRift(a, b)) extra.push({ a, b, g: gap(a, b) });
      }
    }
    extra.sort((p, q) => p.g - q.g || p.a.id - q.a.id || p.b.id - q.b.id);
    for (const e of rng.shuffle(extra.slice(0, 8))) {
      if (countLoops() >= wanted) break;
      connect(e.a, e.b);
    }
    const loops = countLoops();
    if (loops < (rift ? 2 : 1) || loops > 2) return null;

    // Слипшиеся коридоры 2x2 выглядят случайной дырой — такую раскладку не берём.
    for (let c = 0; c < W * (H - 1) - 1; c++) {
      if (corridor[c] && corridor[c + 1] && corridor[c + W] && corridor[c + W + 1]) return null;
    }

    const reserved = new Uint8Array(W * H);
    for (const o of openings) {
      reserved[idx(o.x, o.y)] = 1;
      for (const p of o.inner) reserved[idx(p.x, p.y)] = 1;
    }
    shapeRooms();
    return { tiles, rooms, openings, corridor, reserved, loops, rift, apart };

    /* Срезанные углы и опоры арены, чтобы комнаты не были одинаковыми коробками. */
    function shapeRooms() {
      const fill = (cells) => {
        if (cells.some(([x, y]) => reserved[idx(x, y)])) return;
        for (const [x, y] of cells) tiles[idx(x, y)] = WALL;
      };
      for (const r of rooms) {
        if (r.role === 'lair' || r.rift || r.plan || r.w < 5 || r.h < 5) continue;
        const x2 = r.x + r.w - 1;
        const y2 = r.y + r.h - 1;
        const corners = [[r.x, r.y, 1, 1], [x2, r.y, -1, 1], [r.x, y2, 1, -1], [x2, y2, -1, -1]];
        const cut = rng.chance(0.55);
        for (const [cx, cy, sx, sy] of corners) {
          if (!cut || !rng.chance(0.6)) continue;
          const cells = [[cx, cy]];
          if (rng.chance(0.5)) cells.push([cx + sx, cy]);
          if (r.h > 5 && rng.chance(0.5)) cells.push([cx, cy + sy]);
          fill(cells);
        }
        if (r.role === 'arena') {
          for (const x of [r.x + 2, x2 - 2]) for (const y of [r.y + 2, y2 - 2]) fill([[x, y]]);
        }
      }
    }
  }

  // ---------- наполнение ----------

  const between = (range, v) => v >= range[0] && v <= range[1];

  /* Поворот и отражение схемы расстановки: turn 0-3 — четверти, flip — зеркало. */
  function transformStamp(rows, turn, flip) {
    const h = rows.length;
    const w = rows[0].length;
    const cells = [];
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        let x = flip ? w - 1 - i : i;
        let y = j;
        let cw = w;
        let ch = h;
        for (let t = 0; t < turn; t++) {
          [x, y] = [ch - 1 - y, x];
          [cw, ch] = [ch, cw];
        }
        cells.push({ x, y, key: rows[j][i] });
      }
    }
    return { w: turn % 2 ? h : w, h: turn % 2 ? w : h, cells };
  }

  function populate(rng, floor, plan, layout, swarmRng) {
    const { tiles, rooms, openings, reserved, corridor, loops, rift, apart } = layout;
    const planned = rooms.filter((r) => r.plan);
    const isFloor = (x, y) => inside(x, y) && tiles[idx(x, y)] === FLOOR;
    const isWall = (x, y) => !inside(x, y) || tiles[idx(x, y)] === WALL;
    const taken = new Uint8Array(W * H);   // клетка занята чем угодно
    const blocked = new Uint8Array(W * H); // клетку надо обходить (преграда, существо, шипы)
    const objects = [];
    const enemies = [];
    const mustReach = [];

    const contains = (r, p) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
    const available = (x, y) => isFloor(x, y) && !taken[idx(x, y)] && !reserved[idx(x, y)];
    const cellsOf = (r) => {
      const out = [];
      for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) if (available(x, y)) out.push({ x, y });
      }
      return out;
    };
    const middle = (r) => {
      const mx = r.x + (r.w - 1) / 2;
      const my = r.y + (r.h - 1) / 2;
      const d = (p) => Math.abs(p.x - mx) + Math.abs(p.y - my);
      return cellsOf(r).reduce((a, b) => (d(b) < d(a) ? b : a));
    };
    const walled = (p, [dx, dy]) => isWall(p.x + dx, p.y + dy);
    const byWall = (p) => DIRS.some((d) => walled(p, d));
    const inCorner = (p) => DIRS.some((d, i) => walled(p, d) && walled(p, DIRS[(i + 1) % 4]));
    const RULES = { wall: byWall, corner: inCorner, center: (p) => !byWall(p), any: () => true };
    const weighted = (list, weight) => {
      let roll = rng.next() * list.reduce((sum, item) => sum + weight(item), 0);
      for (const item of list) {
        roll -= weight(item);
        if (roll < 0) return item;
      }
      return list[list.length - 1];
    };

    const lanes = []; // клетки коридоров
    corridor.forEach((c, i) => { if (c) lanes.push({ x: i % W, y: Math.floor(i / W) }); });

    // ----- старт и цель: самая далёкая пара комнат (цель 1-4 — лестница, 5 — выход в арене) -----
    if (rooms.some((r) => !cellsOf(r).length)) return null;
    const centers = rooms.map(middle);
    const lair = rooms.find((r) => r.role === 'lair');
    const arena = rooms.find((r) => r.role === 'arena');
    if (lair) centers[lair.id] = { x: lair.x + (lair.w >> 1), y: lair.back };
    const fields = rooms.map((r) => (r.role === 'room' && !r.rift && !r.plan ? distances(centers[r.id].x, centers[r.id].y, isFloor) : null));
    const farthest = (skip) => {
      let top = null;
      for (const a of rooms) {
        if (!fields[a.id] || a === skip) continue;
        for (const b of rooms) {
          if (floor === MAX_FLOOR ? b !== lair : b.id <= a.id || b.rift || b.plan || b === skip) continue;
          const d = fields[a.id][idx(centers[b.id].x, centers[b.id].y)];
          if (!top || d > top.d) top = { a, b, d };
        }
      }
      return top;
    };
    const hideout = floor === MEDICINE_FLOOR ? pickHideout() : null;
    if (floor === MEDICINE_FLOOR && !hideout) return null;
    const best = hideout ? hideout.pair : farthest(null);
    if (best.d < 0) return null;

    /* Этаж 3: тайник — тупиковая комната в стороне от кратчайшего пути. Старт и лестницу выбираем
     * среди остальных. Вход только сверху или снизу: тогда, открывшись, он не рождает новых фасадов.
     * Комнаты, у которых трещину видно снаружи, предпочтительнее. */
    function pickHideout() {
      const options = [];
      for (const room of rooms) {
        const ways = openings.filter((o) => o.rooms.includes(room.id));
        if (!fields[room.id] || ways.length !== 1 || ways[0].horizontal) continue;
        const pair = farthest(room);
        if (pair.d < MIN_GOAL_DISTANCE) continue;
        const from = fields[pair.a.id];
        const to = fields[pair.b.id];
        const detour = Math.min(...cellsOf(room).map((p) => from[idx(p.x, p.y)] + to[idx(p.x, p.y)] - pair.d));
        if (detour >= MIN_MEDICINE_DETOUR) options.push({ room, way: ways[0], pair, detour, cracked: ways[0].side === 2 });
      }
      options.sort((a, b) => b.cracked - a.cracked || b.detour - a.detour || a.room.id - b.room.id);
      return options[0];
    }

    let startRoom = best.a;
    let goalRoom = best.b;
    if (floor !== MAX_FLOOR && rng.chance(0.5)) [startRoom, goalRoom] = [goalRoom, startRoom];
    const start = centers[startRoom.id];
    reserved[idx(start.x, start.y)] = 1;

    const fromStart = distances(start.x, start.y, isFloor);
    let totalFloor = tiles.reduce((n, t, c) => n + (t === FLOOR && !apart[c] ? 1 : 0), 0);
    if (fromStart.reduce((n, d) => n + (d >= 0 ? 1 : 0), 0) !== totalFloor) return null;
    const dragon = lair ? { type: 'dragon_sick', ...centers[lair.id] } : null;
    const goal = arena ? pickExit() : centers[goalRoom.id];
    if (!goal) return null;
    const goalDistance = fromStart[idx(goal.x, goal.y)];
    if (goalDistance < MIN_GOAL_DISTANCE) return null;

    /* Выход из подземелья: в арене, поодаль от босса. */
    function pickExit() {
      const p = centers[arena.id];
      const cells = cellsOf(arena).filter((q) => fromStart[idx(q.x, q.y)] >= MIN_GOAL_DISTANCE &&
        Math.abs(p.x - q.x) + Math.abs(p.y - q.y) >= MIN_EXIT_FROM_BOSS);
      return cells.length ? rng.pick(cells) : null;
    }

    // ----- тайник: дальше всё строится при закрытом входе -----
    let secret = null;
    let medicine = null;
    if (lair) sealRoom(lair, openings.find((o) => o.rooms.includes(lair.id)));
    if (hideout) {
      sealRoom(hideout.room, hideout.way);
      medicine = { type: 'medicine', ...rng.pick(cellsOf(hideout.room)) };
    }

    function sealRoom(room, way) {
      secret = { room, entry: { x: way.x, y: way.y }, cracked: !contains(room, { x: way.x, y: way.y + 1 }) };
      tiles[idx(way.x, way.y)] = WALL;
      if (way.outer) reserved[idx(way.outer.x, way.outer.y)] = 1; // перед входом ничего не ставим
      const shut = distances(start.x, start.y, isFloor);
      totalFloor = shut.reduce((n, d) => n + (d >= 0 ? 1 : 0), 0);
    }
    const banks = rift && splitBanks();
    if (rift && !banks) return null;

    /* Берега разлома: near — ближний к герою. null — обход слишком короткий. */
    function splitBanks() {
      const parts = rift.banks.map(() => []);
      const { room, vertical } = rift;
      for (const p of cellsOf(room).concat(openings.flatMap((o) => o.inner).filter((q) => contains(room, q)))) {
        if (parts.some((part) => part.some((q) => q.x === p.x && q.y === p.y))) continue;
        const line = rift.chasm.find((c) => (vertical ? c.x === p.x : c.y === p.y));
        parts[(vertical ? p.y > line.y : p.x > line.x) ? 1 : 0].push(p);
      }
      const closest = parts.map((part) => Math.min(...part.map((p) => fromStart[idx(p.x, p.y)])));
      const [near, far] = closest[0] <= closest[1] ? parts : [parts[1], parts[0]];
      const around = spreadFrom(near, isFloor);
      const detour = Math.min(...far.map((p) => around[idx(p.x, p.y)]));
      return detour < MIN_CHASM_DETOUR * (rift.zone + 1) ? null : { near, far };
    }

    // ----- постановка -----

    /* Ставит всё разом или ничего. Строже, чем требуется: весь свободный пол остаётся
     * связным, даже если обходить шипы и существ, и к важному есть подход. */
    let blockedCount = 0;
    const free = (x, y) => isFloor(x, y) && !blocked[idx(x, y)];
    const accessible = (p) => DIRS.some(([dx, dy]) => free(p.x + dx, p.y + dy));
    const queue = new Int16Array(W * H);
    const mark = new Int32Array(W * H);
    let round = 0;
    /* Сколько клеток доступно от старта. Самое горячее место генератора, поэтому без общих функций;
     * край карты — всегда стена, границы проверять не нужно. */
    function countReached() {
      round++;
      let size = 1;
      queue[0] = idx(start.x, start.y);
      mark[queue[0]] = round;
      for (let q = 0; q < size; q++) {
        for (let d = 0; d < 4; d++) {
          const n = queue[q] + STEPS[d];
          if (mark[n] === round || tiles[n] !== FLOOR || blocked[n]) continue;
          mark[n] = round;
          queue[size++] = n;
        }
      }
      return size;
    }
    function occupy(items) { // items: [{ x, y, solid, reach }]
      const solid = items.filter((i) => i.solid);
      for (const i of solid) blocked[idx(i.x, i.y)] = 1;
      if (solid.length) {
        const ok = countReached() === totalFloor - blockedCount - solid.length &&
          mustReach.every(accessible) && items.every((i) => !i.reach || accessible(i));
        if (!ok) {
          for (const i of solid) blocked[idx(i.x, i.y)] = 0;
          return false;
        }
      }
      blockedCount += solid.length;
      for (const i of items) {
        taken[idx(i.x, i.y)] = 1;
        if (i.reach) mustReach.push(i);
      }
      return true;
    }
    const asItem = (type, x, y) => {
      const o = OBJECTS[type];
      return { type, x, y, solid: o.blocks || !!o.trap, reach: !!o.reach };
    };
    const record = (i) => objects.push({
      type: i.type, x: i.x, y: i.y, blocks: OBJECTS[i.type].blocks, opaque: OBJECTS[i.type].opaque,
    });
    /* Предмет в комнату по его правилу размещения. */
    function putObject(type, room, filter = () => true) {
      if (!between(OBJECTS[type].floors, floor)) return null;
      const rule = RULES[OBJECTS[type].place];
      for (const p of rng.shuffle(cellsOf(room).filter((q) => rule(q) && filter(q)))) {
        const item = asItem(type, p.x, p.y);
        if (occupy([item])) {
          record(item);
          return item;
        }
      }
      return null;
    }
    function putActor(cells) {
      for (const p of rng.shuffle(cells)) {
        if (occupy([{ x: p.x, y: p.y, solid: true, reach: true }])) return p;
      }
      return null;
    }

    // Цель считается преградой, чтобы лестницу и выход всегда можно было обойти.
    if (!occupy([{ x: goal.x, y: goal.y, solid: true, reach: true }])) return null;

    const inPlan = new Uint8Array(W * H);
    for (const r of planned) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) inPlan[idx(x, y)] = 1;
    /* Внутри плана проход могут закрывать ящики и враги — так задумано. Снаружи всё обязано остаться доступным, в обход и без мостов. */
    function settle(solid) {
      for (const p of solid) blocked[idx(p.x, p.y)] = 1;
      const reached = countReached();
      const ok = tiles.every((t, c) => t !== FLOOR || blocked[c] || mark[c] === round || inPlan[c] || (secret && contains(secret.room, { x: c % W, y: Math.floor(c / W) }))) &&
        mustReach.every(accessible);
      if (!ok) for (const p of solid) blocked[idx(p.x, p.y)] = 0;
      else {
        blockedCount += solid.length;
        totalFloor = reached + blockedCount;
      }
      return ok;
    }
    for (const r of planned) {
      const items = r.items.map((i) => asItem(i.type, i.x, i.y));
      if (!settle(items.filter((i) => i.solid))) return null;
      for (const i of items) { taken[idx(i.x, i.y)] = 1; record(i); }
    }

    const ordinary = rooms.filter((r) => r.role === 'room' && r !== startRoom && !r.rift && !r.plan && r !== secret?.room);
    const inner = ordinary.filter((r) => r !== goalRoom);
    if (!inner.length) return null;

    if (medicine) {
      occupy([{ x: medicine.x, y: medicine.y }]);
      record(medicine);
    }

    // Безопасная комната с костром, без врагов. На этаже 5 до неё можно дойти, минуя арену.
    let campRoom = null;
    if (CAMP_FLOORS.includes(floor)) {
      const early = distances(start.x, start.y, (x, y) => isFloor(x, y) && !(arena && contains(arena, { x, y })));
      const places = inner.filter((r) => cellsOf(r).some((p) => early[idx(p.x, p.y)] >= 0));
      if (!places.length) return null;
      campRoom = rng.pick(places);
      if (!putObject('campfire', campRoom)) return null;
    }

    const covers = [];
    if (rift && !furnishRift()) return null;

    /* Укрытия на ближнем берегу: за каждым есть клетка, которую не видно с берега напротив. */
    function furnishRift() {
      const { room, vertical } = rift;
      const step = Math.sign((vertical ? banks.near[0].y - rift.chasm[0].y : banks.near[0].x - rift.chasm[0].x));
      const behind = (p) => (vertical ? { x: p.x, y: p.y + step } : { x: p.x + step, y: p.y });
      const wanted = rng.int(MIN_COVERS, 3);
      for (const p of rng.shuffle(banks.near)) {
        if (covers.length === wanted) break;
        const back = behind(p);
        const type = rng.chance(0.7) ? 'column' : 'bookshelf';
        if (!available(p.x, p.y) || !available(back.x, back.y) || !RULES[OBJECTS[type].place](p)) continue;
        if (covers.some((c) => Math.abs(c.x - p.x) + Math.abs(c.y - p.y) < 2 || idx(c.x, c.y) === idx(back.x, back.y))) continue;
        const item = asItem(type, p.x, p.y);
        if (!occupy([item])) continue;
        reserved[idx(back.x, back.y)] = 1; // место для героя
        record(item);
        covers.push({ x: p.x, y: p.y });
      }
      if (covers.length < MIN_COVERS) return false;
      for (let n = rng.int(1, 3); n > 0; n--) putObject(rng.pick(['rubble', 'bones']), room);
      return true;
    }

    /* Клетки дальнего берега, откуда простреливается ближний, но не весь: герою есть где укрыться. */
    function firingCells() {
      const shut = new Set(objects.filter((o) => o.opaque).map((o) => idx(o.x, o.y)));
      const opaque = (x, y) => isWall(x, y) || shut.has(idx(x, y));
      return banks.far.filter((p) => {
        if (!available(p.x, p.y)) return false;
        const seen = computeFov(p.x, p.y, 9, opaque);
        const stands = banks.near.filter((q) => free(q.x, q.y));
        const open = stands.filter((q) => seen[idx(q.x, q.y)]).length;
        return open >= 3 && open < stands.length;
      });
    }

    let boss = null;
    if (arena) {
      const p = middle(arena);
      if (!occupy([{ x: p.x, y: p.y, solid: true, reach: true }])) return null;
      boss = { type: plan.boss, x: p.x, y: p.y };
      const x2 = arena.x + arena.w - 1;
      const y2 = arena.y + arena.h - 1;
      for (const [cx, cy] of [[arena.x, arena.y], [x2, arena.y], [arena.x, y2], [x2, y2]]) {
        putObject('brazier', arena, (q) => Math.abs(q.x - cx) + Math.abs(q.y - cy) <= 2);
      }
    }

    // ----- тематические комнаты -----
    const elite = plan.elites[floor];
    const hostile = ordinary.filter((r) => r !== campRoom);
    if (hostile.length < (floor === MAX_FLOOR ? 1 : 2)) return null; // планы заняли почти все комнаты
    const usedThemes = new Set();
    let den = null;
    if (elite === 'rat_mother') {
      den = rng.shuffle(hostile).find((r) => applyTheme('rat_den', r));
      if (!den) return null;
    }
    const wantedThemes = Math.min(rng.int(3, 5), hostile.length - (floor === MAX_FLOOR && planned.length ? 0 : 1)); // на 5 этаже простой остаётся комната с костром
    for (const room of rng.shuffle(hostile)) {
      if (usedThemes.size >= wantedThemes) break;
      if (room.theme) continue;
      let options = Object.keys(THEMES).filter((t) => !usedThemes.has(t) && between(THEMES[t].floors, floor));
      while (options.length) {
        const pick = weighted(options, (t) => THEMES[t].weight);
        if (applyTheme(pick, room)) break;
        options = options.filter((t) => t !== pick);
      }
    }

    if ((!usedThemes.size && floor !== MAX_FLOOR) || usedThemes.size + planned.length < 2) return null; // безликий этаж не берём

    function applyTheme(id, room) {
      const theme = THEMES[id];
      if (!between(theme.size.short, Math.min(room.w, room.h)) ||
          !between(theme.size.long, Math.max(room.w, room.h))) return false;
      for (let s = 0; s < theme.stamps.length; s++) {
        const stamp = theme.stamps[s];
        for (let n = 0; n < stamp.times; n++) {
          const done = rng.shuffle(stamp.variants).some((rows) => putStamp(rows, stamp.at, room));
          if (!done && s === 0 && n === 0) return false;
        }
      }
      for (const [type, min, max] of theme.items) {
        for (let n = rng.int(min, max); n > 0; n--) putObject(type, room);
      }
      room.theme = id;
      usedThemes.add(id);
      return true;
    }

    function putStamp(rows, at, room) {
      const spots = [];
      for (let turn = 0; turn < 4; turn++) {
        for (const flip of [false, true]) {
          const t = transformStamp(rows, turn, flip);
          const mx = room.w - t.w;
          const my = room.h - t.h;
          if (mx < 0 || my < 0) continue;
          let xs = Array.from({ length: mx + 1 }, (_, i) => i);
          let ys = Array.from({ length: my + 1 }, (_, i) => i);
          if (at === 'center') {
            xs = [...new Set([mx >> 1, (mx + 1) >> 1])];
            ys = [...new Set([my >> 1, (my + 1) >> 1])];
          } else if (at === 'wall') { // верх схемы после поворота смотрит на эту стену
            if (turn === 0) ys = [0];
            if (turn === 1) xs = [mx];
            if (turn === 2) ys = [my];
            if (turn === 3) xs = [0];
          } else {
            const c = t.cells[0]; // угловой символ схемы
            xs = [c.x === 0 ? 0 : mx];
            ys = [c.y === 0 ? 0 : my];
          }
          for (const x of xs) for (const y of ys) spots.push({ t, x: room.x + x, y: room.y + y });
        }
      }
      for (const { t, x, y } of rng.shuffle(spots)) {
        const items = t.cells.filter((c) => c.key !== '.').map((c) => asItem(KEYS[c.key], x + c.x, y + c.y));
        if (!items.every((i) => available(i.x, i.y) && between(OBJECTS[i.type].floors, floor))) continue;
        if (!occupy(items)) continue;
        items.forEach(record);
        return true;
      }
      return false;
    }

    // ----- NPC, элита, сундуки, враги -----
    let npc = null;
    if (plan.npcFloors.includes(floor)) {
      const p = putActor(cellsOf(campRoom && rng.chance(0.5) ? campRoom : rng.pick(inner)));
      if (!p) return null;
      npc = { type: 'npc', x: p.x, y: p.y };
    }

    const far = (p) => fromStart[idx(p.x, p.y)] >= MIN_ENEMY_DISTANCE;
    const groups = new Map(hostile.map((r) => [r, 0]));
    const capacity = (r) => Math.max(1, Math.floor((r.w * r.h) / 10)) + (floor >= 4 ? 1 : 0);

    let trace = [];
    if (elite) {
      const largest = hostile.slice().sort((a, b) => b.w * b.h - a.w * a.h || a.id - b.id);
      const room = den || largest[rng.int(0, 1)];
      const p = putActor(cellsOf(room).filter(far));
      if (!p) return null;
      enemies.push({ type: elite, x: p.x, y: p.y, elite: true });
      groups.set(room, 1);
      const { with: second } = ELITES[elite];
      if (second) {
        const q = putActor(cellsOf(room).filter((c) => far(c) && Math.max(Math.abs(c.x - p.x), Math.abs(c.y - p.y)) <= SQUADS.near));
        if (!q) return null;
        enemies[enemies.length - 1].squad = 'morn';
        enemies.push({ type: second, x: q.x, y: q.y, elite: true, squad: 'morn' });
      }
      trace = placeTrace(ELITES[elite], room);
      if (den) for (let n = rng.int(2, 3); n > 0; n--) if (!putObject('burrow', den)) return null;
    }

    /* Приметы элиты: в её комнате и поодаль, чтобы игрок догадался заранее. Клетки поставленного. */
    function placeTrace({ stamp = [], room: scatter = [], floor: abroad = [] }, home) {
      const from = objects.length;
      stamp.some((rows) => putStamp(rows, 'wall', home));
      for (const [type, min, max] of scatter) for (let n = rng.int(min, max); n > 0; n--) putObject(type, home);
      let others = inner.filter((r) => r !== home && r !== campRoom);
      if (!others.length) others = hostile.filter((r) => r !== home); // планы заняли этаж: годится и комната с лестницей
      for (const [type, n] of abroad) for (let k = 0; k < n && others.length; k++) rng.shuffle(others).some((r) => putObject(type, r));
      return objects.slice(from).map((o) => ({ x: o.x, y: o.y }));
    }
    /* Парные знамёна близнецов: в их комнате и ещё в одной. Прочие украшения рядом снимаются. */
    function markWalls(list) {
      const pairs = elite ? ELITES[elite].marks || 0 : 0;
      if (!pairs) return list;
      const home = rooms.find((r) => contains(r, enemies.find((e) => e.type === elite)));
      const keep = (w) => !!w.overlay && (WALLS.overlays[w.overlay].weight === 0 || !!WALLS.overlays[w.overlay].light);
      const close = (a, b, d) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= d;
      const special = secret ? [lever, secret.entry] : [];
      let left = pairs;
      for (const r of [home, ...rng.shuffle(inner.filter((q) => q !== home))]) {
        if (!left) break;
        const fit = list.filter((w) => contains(r, { x: w.x, y: w.y + 1 }) && !keep(w) && !list.some((q) => keep(q) && close(q, w, 1)) &&
          !special.some((q) => close(q, w, 1)) && !openings.some((o) => o.x === w.x && o.y === w.y + 1) &&
          !enemies.some((e) => e.disguise === 'door' && e.x === w.x && e.y === w.y) && !trace.some((q) => close(q, w, 1)));
        const pair = fit.flatMap((a) => fit.filter((b) => b.y === a.y && b.x === a.x + 2).map((b) => [a, b]))[0];
        if (!pair) continue;
        for (const w of list) if (!pair.includes(w) && !keep(w) && pair.some((q) => close(q, w, 1))) w.overlay = null;
        for (const w of pair) { w.overlay = 'wall_banner'; trace.push({ x: w.x, y: w.y }); }
        left--;
      }
      return list;
    }

    const count = (type) => objects.filter((o) => o.type === type).length;
    for (let n = rng.int(2, 3), tries = 0; count('chest') < n && tries < 12; tries++) {
      putObject('chest', rng.pick(inner));
    }
    if (!count('chest')) return null;

    const budget = DANGER_BUDGET[floor];
    let left = budget;
    let packs = 0;
    let squads = 0;
    const used = {};
    const limit = (type) => ENEMIES[type].maxOn?.[floor] ?? ENEMIES[type].max;
    let options = Object.keys(ENEMIES).filter((t) => !SWARMS[t] || (SWARMS[t].core && between(SWARMS[t].core, floor)));
    const firing = rift ? firingCells().filter(far) : [];
    let snipers = 0;
    const spend = (type) => {
      used[type] = (used[type] || 0) + 1;
      left -= ENEMIES[type].cost;
    };
    let herds = 0; // цена мелочи в планах
    if (!planned.every(settlePlan)) return null;

    /* Враги плана — на свои места. Пара из списка связок — отряд. */
    function settlePlan(room) {
      const safe = (p) => {
        const d = fromStart[idx(p.x, p.y)];
        return (d < 0 ? Math.abs(p.x - start.x) + Math.abs(p.y - start.y) : d) >= MIN_ENEMY_DISTANCE;
      };
      const here = [];
      for (const { at, type, swarm } of room.foes) {
        const p = room.spots[at];
        if (!safe(p) || taken[idx(p.x, p.y)]) return false;
        let group = [p];
        if (SWARMS[type]) {
          const [lo, hi] = SWARMS[type].size[floor];
          const size = rng.int(lo, hi);
          for (let q = 0; q < group.length; q++) {
            for (const [dx, dy] of rng.shuffle(DIRS)) {
              const n = { x: group[q].x + dx, y: group[q].y + dy };
              if (group.length < size && contains(room, n) && available(n.x, n.y) && safe(n) && !Object.values(room.spots).some((s) => s.x === n.x && s.y === n.y) &&
                !group.some((g) => g.x === n.x && g.y === n.y)) group.push(n);
            }
          }
          if (group.length < lo) return false;
          packs++;
          group = group.map((g) => ({ ...g, pack: packs, ...(swarm ? { swarm } : {}) }));
          if (type === 'larva') { const traits = [rng.pick(Object.keys(TRAITS).filter((id) => TRAITS[id].only === 'larva'))]; for (const g of group) g.traits = traits.slice(); }
        }
        if (type === 'mimic') {
          const has = (t) => room.items.some((i) => i.type === t);
          p.disguise = has('bookshelf') && !has('chest') ? 'bookshelf' : 'chest';
          if (!isSuspicious({ tiles, rooms, openings, objects }, p.disguise, p.x, p.y)) return false; // притвориться нечем
        }
        if (!swarm && !settle(group)) return false;
        for (const g of group) taken[idx(g.x, g.y)] = 1;
        here.push(...group.map((g) => ({ type, ...g })));
        if (swarm) herds += ENEMIES[type].cost;
        else spend(type);
      }
      for (const [a, b] of SQUADS.pairs) {
        const one = here.find((e) => e.type === a && !e.squad);
        const two = one && here.find((e) => e.type === b && !e.squad && Math.max(Math.abs(e.x - one.x), Math.abs(e.y - one.y)) <= PLAN_RULES.near);
        if (two) one.squad = two.squad = ++squads;
      }
      enemies.push(...here);
      return true;
    }

    if (rift && between(ENEMIES.skeleton_archer.floors, floor)) { // разлом без стрелка — просто дыра
      if (!placeSniper('skeleton_archer')) return null;
      spend('skeleton_archer');
    }
    for (;;) {
      options = options.filter((t) => between(ENEMIES[t].floors, floor) &&
        ENEMIES[t].cost <= left && (used[t] || 0) < limit(t));
      if (!options.length) break;
      if (rng.chance(SQUADS.chance) && placeSquad()) continue;
      const type = rng.pick(options);
      if (type === 'mimic' || (rift && RIFT_ENEMIES.includes(type) && type !== 'skeleton_archer' && rng.chance(0.4))) { // лучник у разлома уже есть, прочие живут в других комнатах
        if (type === 'mimic' ? placeMimic() : placeSniper(type)) spend(type);
        else if (type === 'mimic') options = options.filter((t) => t !== type);
        continue;
      }
      const open = rng.shuffle(hostile.filter((r) => groups.get(r) < capacity(r) &&
        (!r.theme || THEMES[r.theme].enemies.includes(type))))
        .sort((a, b) => groups.get(a) - groups.get(b));
      const room = open.find((r) => placeGroup(type, r));
      if (!room) { // этому виду негде жить — добираем бюджет другими
        options = options.filter((t) => t !== type);
        continue;
      }
      groups.set(room, groups.get(room) + 1);
      spend(type);
    }
    if (left > 1) return null;
    if (enemies.length + [boss, npc, dragon].filter(Boolean).length > SWARMS.limit) return null; // мелочь из планов

    /* Двое, которым есть что делать вместе, — в одну комнату и рядом. */
    function placeSquad() {
      const pairs = SQUADS.pairs.filter((pair) => pair.every((t) => options.includes(t)) &&
        pair.reduce((sum, t) => sum + ENEMIES[t].cost, 0) <= left);
      if (!pairs.length) return false;
      const pair = pairs[0] === SQUADS.pairs[0] && rng.chance(SQUADS.favor) ? pairs[0] : rng.pick(pairs);
      const homes = rng.shuffle(hostile.filter((r) => (groups.get(r) === 0 || groups.get(r) + 2 <= capacity(r)) &&
        (!r.theme || pair.every((t) => THEMES[r.theme].enemies.includes(t))))).sort((a, b) => groups.get(a) - groups.get(b));
      const room = homes.find((r) => placeGroup(pair[0], r));
      if (!room) return false;
      const first = enemies[enemies.length - 1];
      groups.set(room, groups.get(room) + 1);
      spend(pair[0]);
      const p = putActor(cellsOf(room).filter((q) => far(q) && Math.abs(q.x - first.x) + Math.abs(q.y - first.y) <= SQUADS.near));
      if (!p) return true; // второму не нашлось места — остался одиночка
      first.squad = ++squads;
      enemies.push({ type: pair[1], x: p.x, y: p.y, squad: squads });
      groups.set(room, groups.get(room) + 1);
      spend(pair[1]);
      return true;
    }

    function placeSniper(type) {
      const p = snipers < 3 && putActor(firing.filter((q) => available(q.x, q.y)));
      if (!p) return false;
      snipers++;
      enemies.push({ type, x: p.x, y: p.y });
      return true;
    }

    /* Мимик стоит там, где настоящему предмету не место. Обойти его можно всегда. */
    function placeMimic() {
      const nearSecret = (p) => secret && Math.abs(p.x - secret.entry.x) <= 1 && Math.abs(p.y - secret.entry.y) <= 1;
      const odd = (disguise) => (p) => !nearSecret(p) && isSuspicious({ tiles, rooms, openings }, disguise, p.x, p.y);
      const homes = hostile.filter((r) => !r.theme || THEMES[r.theme].enemies.includes('mimic'));
      const spots = {
        chest: () => putActor(lanes.filter((p) => available(p.x, p.y) && far(p) && odd('chest')(p) &&
          DIRS.slice(0, 2).some(([dx, dy]) => corridor[idx(p.x + dx, p.y + dy)] && corridor[idx(p.x - dx, p.y - dy)]))),
        bookshelf: () => putActor(homes.flatMap(cellsOf).filter((p) => far(p) && odd('bookshelf')(p))),
        door: () => { // на фасаде, под ним остаётся свободная клетка
          const front = homes.flatMap(cellsOf).filter((p) => far(p) && odd('door')({ x: p.x, y: p.y - 1 }));
          const p = rng.shuffle(front)[0];
          return p && occupy([{ x: p.x, y: p.y }]) ? { x: p.x, y: p.y - 1 } : null;
        },
      };
      for (const disguise of rng.shuffle(DISGUISES)) {
        const p = spots[disguise]();
        if (!p) continue;
        enemies.push({ type: 'mimic', disguise, x: p.x, y: p.y });
        return true;
      }
      return false;
    }

    function placeGroup(type, room) {
      const cells = cellsOf(room).filter(far);
      if (type !== 'rats') {
        const p = putActor(cells);
        if (p) enemies.push({ type, x: p.x, y: p.y });
        return !!p;
      }
      return placePack(rng, type, cells, rng.int(...SWARMS.rats.size[floor]), SWARMS.rats.size[floor][0]);
    }
    /* Стая из size особей на соседних клетках, не меньше least. */
    function placePack(rng, type, cells, size, least, more = {}) {
      for (const first of rng.shuffle(cells)) {
        const pack = [first];
        while (pack.length < size) {
          const next = cells.filter((q) => !pack.includes(q) &&
            pack.some((m) => Math.abs(m.x - q.x) + Math.abs(m.y - q.y) === 1));
          if (!next.length) break;
          pack.push(rng.pick(next));
        }
        if (pack.length < least) continue;
        if (more.swarm) for (const p of pack) taken[idx(p.x, p.y)] = 1; // затор из мелочи пробивается: обход не нужен
        else if (!occupy(pack.map((p) => ({ x: p.x, y: p.y, solid: true, reach: true })))) continue;
        packs++;
        for (const p of pack) enemies.push({ type, x: p.x, y: p.y, pack: packs, ...more });
        return true;
      }
      return false;
    }

    /* Стаи сверх основного запаса. Идут последними и со своими случайными числами: план этажа от них не зависит.
     * Стоящая стая может перекрыть проход: мелочь убивают с одного-двух ударов. */
    function placeSwarms() {
      const rng = swarmRng;
      const groupsOf = (t) => new Set(enemies.filter((e) => e.type === t).map((e) => e.pack)).size;
      const total = () => enemies.length + [boss, npc, dragon].filter(Boolean).length;
      let left = SWARM_BUDGET[floor] - herds;
      let kinds = ['rats', 'larva'];
      const strays = Object.keys(TRAITS).filter((id) => TRAITS[id].only === 'larva');
      for (let turn = 0; ; turn++) {
        kinds = kinds.filter((t) => ENEMIES[t].cost <= left && groupsOf(t) < SWARMS[t].max[floor] &&
          SWARMS[t].size[floor][0] <= SWARMS.limit - total());
        if (!kinds.length) break;
        const type = turn < kinds.length ? kinds[turn] : rng.pick(kinds); // сперва по одной каждого вида
        const [lo, hi] = SWARMS[type].size[floor];
        const size = Math.min(rng.int(lo, hi), SWARMS.limit - total());
        const more = { swarm: true, ...(type === 'larva' ? { traits: [rng.pick(strays)] } : {}) };
        const crowd = (r) => enemies.filter((e) => e.swarm && contains(r, e)).length;
        const plugged = (r) => type === 'larva' && enemies.some((e) => e.type === 'larva' && contains(r, e)); // две кучки в одной комнате — уже стена
        const room = rng.shuffle(hostile).filter((r) => !plugged(r)).sort((a, b) => crowd(a) - crowd(b))
          .find((r) => placePack(rng, type, cellsOf(r).filter(far), size, lo, more));
        if (room) left -= ENEMIES[type].cost;
        else kinds = kinds.filter((t) => t !== type);
      }
      return SWARM_BUDGET[floor] - left;
    }

    // ----- обстановка обычных комнат и коридоров -----
    const common = Object.keys(OBJECTS).filter((t) => OBJECTS[t].weight > 0 && between(OBJECTS[t].floors, floor));
    const plain = rooms.filter((r) => r.role === 'room' && !r.theme && !r.rift && !r.plan && r !== secret?.room);
    for (const room of plain) {
      const types = room === startRoom ? common.filter((t) => !OBJECTS[t].hazard) : common;
      const amount = Math.max(2, Math.round((room.w * room.h) / 9)) + rng.int(0, 1);
      for (let n = 0; n < amount; n++) putObject(weighted(types, (t) => OBJECTS[t].weight), room);
    }
    for (const type of ['brazier', 'oil_barrel', 'pit']) { // есть на каждом этаже, где разрешены
      if (between(OBJECTS[type].floors, floor) && !count(type) && !rng.shuffle(ordinary).some((r) => putObject(type, r))) return null;
    }
    const decor = common.filter((t) => OBJECTS[t].decor && t !== 'cobweb');
    for (const p of rng.shuffle(lanes).slice(0, rng.int(2, 5))) {
      const item = asItem(rng.pick(decor), p.x, p.y);
      if (available(p.x, p.y) && occupy([item])) record(item);
    }

    if (medicine) { // в тайнике только мелочь под ногами
      for (let n = rng.int(1, 3); n > 0; n--) putObject(rng.pick(decor), secret.room);
    }

    if (medicine) { // преграды могли сдвинуть кратчайший путь — перепроверяем по готовой карте
      const solid = new Set(objects.filter((o) => o.blocks).map((o) => idx(o.x, o.y)));
      const entry = idx(secret.entry.x, secret.entry.y);
      const walkable = (x, y) => (isFloor(x, y) && !solid.has(idx(x, y))) || idx(x, y) === entry;
      const a = distances(start.x, start.y, walkable);
      const b = distances(goal.x, goal.y, walkable);
      const m = idx(medicine.x, medicine.y);
      if (a[m] + b[m] - a[idx(goal.x, goal.y)] < MIN_MEDICINE_DETOUR) return null;
    }

    if (campRoom && arena) { // обстановка могла оставить к костру только путь через арену
      const early = distances(start.x, start.y, (x, y) => free(x, y) && !contains(arena, { x, y }));
      const fire = objects.find((o) => o.type === 'campfire');
      if (!DIRS.some(([dx, dy]) => early[idx(fire.x + dx, fire.y + dy)] >= 0)) return null;
    }

    const lever = secret && placeLever();
    if (secret && !lever) return null;

    /* Рычаг — на фасаде в другой комнате, под ним остаётся свободная клетка. */
    function placeLever() {
      const { entry } = secret;
      const spots = rooms.filter((r) => r !== startRoom && r !== secret.room && !r.plan).map((r) => cellsOf(r).filter((p) =>
        isWall(p.x, p.y - 1) && free(p.x, p.y) && Math.max(Math.abs(p.x - entry.x), Math.abs(p.y - 1 - entry.y)) > 1))
        .filter((cells) => cells.length);
      if (!spots.length) return null;
      const p = rng.pick(rng.pick(spots));
      reserved[idx(p.x, p.y)] = 1;
      return { x: p.x, y: p.y - 1 };
    }

    const passages = secret ? openings.filter((o) => o.x !== secret.entry.x || o.y !== secret.entry.y) : openings;
    const doors = passages.filter(() => rng.chance(0.75));
    if (!doors.length) return null;
    for (const o of doors) {
      objects.push({ type: 'door', x: o.x, y: o.y, blocks: false, opaque: true, horizontal: o.horizontal });
    }

    if (!noteSpot()) return null;

    const swarm = placeSwarms();
    if (floor >= MAX_FLOOR - 1 && !dress(LAIRS[plan.boss], createRng(plan.dress))) return null;

    /* Есть ли где лежать записке: стол, к которому подойдёшь, или пустые 3x3 под новый (см. Reading.place). */
    function noteSpot() {
      countReached();
      const seen = (c) => mark[c] === round;
      const things = new Set(objects.map((o) => idx(o.x, o.y)));
      const solid = new Set(objects.filter((o) => o.blocks || o.type === 'spike_trap').map((o) => idx(o.x, o.y)));
      return rooms.some((r) => {
        if (r.role !== 'room' || r.rift || r === secret?.room) return false;
        if (objects.some((o) => o.type === 'table' && contains(r, o) && STEPS.some((s) => seen(idx(o.x, o.y) + s)))) return true;
        for (let y = r.y + 1; y < r.y + r.h - 1; y++) {
          for (let x = r.x + 1; x < r.x + r.w - 1; x++) {
            if (available(x, y) && seen(idx(x, y)) && !things.has(idx(x, y)) &&
              DIRS8.every(([dx, dy]) => isFloor(x + dx, y + dy) && !solid.has(idx(x + dx, y + dy)))) return true;
          }
        }
        return false;
      });
    }

    /* Обстановка босса в арене и его след этажом выше. Идёт последней и со своими случайными числами. */
    function dress(lair, rng) {
      for (const [type, min, max] of arena ? lair.arena : lair.trace) {
        let left = rng.int(min, max);
        for (const p of rng.shuffle((arena ? [arena] : ordinary).flatMap(cellsOf))) {
          if (!left) break;
          const item = asItem(type, p.x, p.y);
          if (!RULES[OBJECTS[type].place](p) || !occupy([item])) continue;
          record(item);
          left--;
        }
        if (left && OBJECTS[type].blocks) return false;
      }
      return true;
    }
    const walls = markWalls(decorateWalls());
    const signs = elite ? ELITES[elite] : {};
    if (!trace.length && (signs.stamp || signs.room || signs.floor || signs.marks)) return null; // об элите ничто не предупредит
    return {
      w: W, h: H, floor, tiles, start, goal, objects,
      stairs: lair ? null : goal, exit: lair ? { x: goal.x, y: goal.y } : null, dragon,
      secret: secret && { lever, entry: secret.entry, room: secret.room.id, open: false },
      enemies, boss, npc, loops,
      rooms: rooms.map((r) => ({
        id: r.id, x: r.x, y: r.y, w: r.w, h: r.h, role: r.role, theme: r.theme || null,
        start: r === startRoom, camp: r === campRoom, medicine: !!medicine && r === secret.room, rift: !!r.rift,
        secret: r === secret?.room, ...(r.plan ? { plan: r.plan.id, turn: r.turn, flip: r.flip } : {}),
      })),
      rift: rift ? {
        room: rift.room.id, chasm: rift.chasm, covers,
        near: banks.near.map(({ x, y }) => ({ x, y })), far: banks.far.map(({ x, y }) => ({ x, y })),
      } : null,
      walls,
      trace: trace.length ? { elite, cells: trace } : null,
      openings: passages.map((o) => ({ x: o.x, y: o.y, horizontal: o.horizontal })),
      danger: { budget, spent: budget - left, swarm },
      goalDistance,
    };

    /* Фасады — стены, под которыми пол или пропасть. Накладки не стоят рядом и над проёмами, факелы — не гуще 4 клеток. */
    function decorateWalls() {
      const list = [];
      const overlays = Object.keys(WALLS.overlays).filter((o) => WALLS.overlays[o].weight > 0);
      const marks = secret ? [ // рычаг и вход в тайник; рядом с ними других накладок нет
        { ...lever, overlay: 'wall_lever' }, { ...secret.entry, overlay: secret.cracked ? 'wall_crack' : null }] : [];
      for (let y = 0; y < H - 1; y++) {
        for (let x = 0; x < W; x++) {
          if (!isWall(x, y) || isWall(x, y + 1)) continue;
          const wall = { x, y, front: weighted(WALLS.fronts, (f) => f.weight).id, overlay: null };
          const close = (w, d) => w.overlay && Math.max(Math.abs(w.x - x), Math.abs(w.y - y)) <= d;
          const mark = marks.find((m) => m.x === x && m.y === y);
          if (mark) wall.overlay = mark.overlay;
          const nearMark = marks.some((m) => Math.max(Math.abs(m.x - x), Math.abs(m.y - y)) <= 1);
          const overOpening = openings.some((o) => o.x === x && o.y === y + 1);
          const fakeDoor = enemies.some((e) => e.disguise === 'door' && e.x === x && e.y === y);
          if (!nearMark && !overOpening && !fakeDoor && rng.chance(WALLS.chance) && !list.some((w) => close(w, 1))) {
            const allowed = overlays.filter((o) => !WALLS.overlays[o].light ||
              !list.some((w) => WALLS.overlays[w.overlay]?.light && close(w, 4)));
            wall.overlay = weighted(allowed, (o) => WALLS.overlays[o].weight);
          }
          list.push(wall);
        }
      }
      return list;
    }
  }

  // ---------- вход ----------

  /* Случайные особенности обычных врагов. Свой поток случайных чисел: план этажа от них не зависит. */
  function giveTraits(map, seed, floor) {
    if (!TRAIT_ODDS.on) return;
    const rng = createRng(seed + '|' + floor + '|traits');
    const marked = new Set(); // стаи, где особая крыса уже есть: больше одной на стаю не бывает
    for (const e of map.enemies) {
      if (!ENEMIES[e.type] || e.type === 'mimic' || e.type === 'larva' || !rng.chance(TRAIT_ODDS.chance[floor])) continue;
      if (e.type === 'rats' && e.pack !== undefined) {
        if (marked.has(e.pack)) continue;
        marked.add(e.pack);
      }
      const fit = rng.shuffle(Object.keys(TRAITS).filter((id) => !TRAITS[id].only && !(TRAIT_ODDS.never[e.type] || []).includes(id)));
      e.traits = fit.slice(0, floor >= TRAIT_ODDS.twiceFrom && rng.chance(TRAIT_ODDS.twice) ? 2 : 1);
    }
  }

  /* «Зоркий» достаётся одному лучнику этажа вместо прочих особенностей; свой поток случайных чисел. */
  function giveKeen(map, seed, floor) {
    const archers = map.enemies.filter((e) => e.type === 'skeleton_archer');
    if (!TRAIT_ODDS.on || !archers.length || (KEEN.alone.includes(floor) && map.enemies.some((e) => e.type === 'hookman'))) return;
    const rng = createRng(seed + '|' + floor + '|keen');
    if (rng.chance(KEEN.chance[floor])) rng.pick(archers).traits = ['keen'];
  }

  /* След босса на 4 этаже, который не предмет: цепи на стенах (без Палача их там нет), больная стая. */
  function leaveTrace(map, boss) {
    if (map.floor !== MAX_FLOOR - 1) return;
    let { chains = 0 } = LAIRS[boss];
    const plain = ['wall_banner', 'wall_grate', 'wall_roots'];
    for (const w of map.walls) {
      if (!LAIRS[boss].chains && w.overlay === 'wall_chains') w.overlay = 'wall_roots';
      else if (chains > 0 && plain.includes(w.overlay)) { w.overlay = 'wall_chains'; chains--; }
    }
    const rat = LAIRS[boss].sick && map.enemies.find((e) => e.type === 'rats');
    if (rat) for (const e of map.enemies) if (e.type === 'rats' && e.pack === rat.pack) e.sick = true;
  }

  /* options — для проверок: boss — кто ждёт на 5 этаже вместо выбранного по seed; plans — id планов вместо очереди забега. */
  function generate(seed, floor, options = {}) {
    useSize(BASE_W, BASE_H);
    const s = String(seed);
    const f = Number(floor);
    if (!Number.isInteger(f) || f < 1 || f > MAX_FLOOR) throw new RangeError('Этаж должен быть от 1 до 5');
    const plan = Object.assign(runPlan(s), { dress: s + '|' + f + '|dress' }, options.boss && { boss: options.boss });
    const queue = options.plans ? options.plans.map((id) => PLANS.find((p) => p.id === id)) : planQueues(s)[f];
    let picks = [];
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (attempt % PLAN_PATIENCE === 0) picks = pickPlans(createRng(s + '|' + f + '|plans'), f, queue, plan.riftFloors.includes(f), attempt / PLAN_PATIENCE);
      const rng = createRng(s + '|' + f + '|' + attempt);
      const layout = createLayout(rng, f, plan.riftFloors.includes(f), picks);
      const map = layout && populate(rng, f, plan, layout, createRng(s + '|' + f + '|swarm'));
      if (map) {
        giveTraits(map, s, f);
        giveKeen(map, s, f);
        leaveTrace(map, plan.boss);
        return Object.assign(map, { seed: s, attempt });
      }
    }
    throw new Error('Не удалось построить этаж ' + f + ' для seed ' + s);
  }

  return {
    get W() { return W; }, get H() { return H; }, BASE_W, BASE_H, useMap, onSize,
    WALL, FLOOR, CHASM, MAX_FLOOR, MIN_ENEMY_DISTANCE, MIN_GOAL_DISTANCE,
    generate, runPlan, bossOf, distances, smellDistances, isSuspicious, findPath, computeFov, createRng, hashString, idx, inside,
  };
});
