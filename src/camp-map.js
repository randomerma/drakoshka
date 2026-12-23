/* Карта пробы второго уровня (docs/camp-trial.md): лагерь посередине, три зоны в разных сторонах, двое ворот для налётов, между зонами
 * окольная тропа, по дороге находки. Остальное — лес-стена. Чистая логика, без DOM и Math.random.
 * Браузер: глобал CampMap (после content, mapgen и rules, до combat). Node: require('./camp-map.js').
 *
 * build(rng) → карта SIZE x SIZE в том же виде, что у MapGen.generate, где лестницы, выхода, тайника, босса, встречного и map.dragon нет (null);
 * rng — MapGen.createRng(ключ). Сверх обычного:
 *   map.gates   [{ side: 'n'|'e'|'s'|'w', x, y }] — двое ворот: тупики троп в лесу, шириной в три клетки
 *   map.zones   [{ id: 'camp'|'meadow'|'cliffs'|'lowland', x, y, w, h, ... }] — прямоугольники; углы их могут быть лесом. У трёх зон ещё:
 *               name, herb; near — ближняя; steps — шагов от котелка до её края; entry { x, y } — где в неё входит тропа;
 *               site { x, y, w, h } — открытая площадка SITE x SITE без узких мест: сюда встанет эффект зоны (углы скруглены)
 *   map.finds   [{ id, kind: 'chest'|'cart'|'rest'|'note', x, y, sign: 'light'|'smoke', best? }] — находки: сундук с вещью (best — лучшая вещь карты,
 *               она в самом дальнем месте), брошенный воз, привал с костром, записка на столе. x, y — главный предмет, он в map.objects
 *   map.ground  по числу на клетку (y * w + x), обычный массив, как tiles: GROUND; none — голая тропа
 *   map.goo     [{ x, y }] — слизь низины: Camp.init кладёт её в state.goo
 *   map.camp    { pot: {x,y}, post: {x,y}, drake: {x,y}, bushes: [{ x, y, herb }, ...по три на зону] }
 *               pot — котелок, post — пост Тихона на пути к gates[0], drake — дракошка вплотную к котелку. Это только места: на карте там пустой
 *               пол, предметов нет. Кто клетку занимает, решает camp.js. Проходимость проверена так, будто заняты все три.
 * Обитатели — в map.enemies, в забеге они, как везде, в state.enemies; asleep — спит или нет.
 *
 * Строится всегда с ближней зоной на севере, дальними на юго-востоке и юго-западе, потом отражается и поворачивается. Зона рисуется в своих
 * клетках (u, v): v растёт к лагерю, площадка справа, слева — боковая часть с рельефом зоны: рощи, пропасти с перешейками или ходы. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./rules.js'));
  else root.CampMap = factory(root.Content, root.MapGen, root.Rules);
})(typeof self !== 'undefined' ? self : this, function (Content, M, R) {
  'use strict';

  const SIZE = 54;
  const { WALL, FLOOR, CHASM } = M;
  const GROUND = { none: 0, grass: 1, puddle: 2, rock: 3, moss: 4 };
  const SIDES = ['n', 'e', 's', 'w']; // по часовой стрелке
  const DIRS8 = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];
  const LAST = SIZE - 2;      // последняя клетка перед краем
  const CAMP_R = 5;           // от котелка до опушки
  const SITE = 14;
  const LIMITS = { near: [12, 15], far: [15, 22], gate: [14, 20] }; // шагов от котелка
  const DARK = 9;             // ближе к воротам жаровню у находки не ставят: сманит налёт
  const MAX_ATTEMPTS = 500;
  const { zones: ZONES } = R.CAMP;
  /* Кто живёт в зонах: front — на площадке, deep — в боковой части. По силам герою 8–9 уровня (числа врагов ещё подняты, Rules.CAMP.foes). */
  const DWELLERS = {
    meadow: {
      front: [['slime'], ['skeleton_archer'], ['rats', 'rats', 'rats', 'rats'], ['raider']],
      deep: [['brute'], ['shieldbearer', 'skeleton_archer'], ['shaman', 'raider'], ['rats', 'rats', 'rats', 'raider']],
    },
    cliffs: {
      front: [['raider'], ['hookman']],
      deep: [['hookman', 'skeleton_archer'], ['raider', 'skeleton_archer'], ['hookman', 'raider']],
    },
    lowland: {
      front: [['slime'], ['beetle', 'larva', 'larva', 'larva'], ['beetle']],
      deep: [['beetle', 'larva', 'larva', 'larva', 'larva'], ['slime', 'larva', 'larva', 'larva'], ['beetle', 'slime']],
    },
  };
  const KEEPERS = [['brute'], ['shieldbearer', 'skeleton_archer'], ['hookman', 'raider'], ['shieldbearer', 'shaman']]; // стерегут сундук
  const SLEEPY = { front: 0.4, deep: 0.6, keep: 0.5 };
  const SIGNS = { chest: 'light', note: 'light', cart: 'smoke', rest: 'smoke' };

  const idx = (x, y) => y * SIZE + x;
  const inner = (x, y) => x >= 1 && y >= 1 && x <= LAST && y <= LAST;
  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const add = (p, dx, dy) => ({ x: p.x + dx, y: p.y + dy });
  const within = (z, p, pad = 0) => p.x >= z.x - pad && p.y >= z.y - pad && p.x < z.x + z.w + pad && p.y < z.y + z.h + pad;

  /* Шаги по восьми сторонам от точки, углы — как в бою (AI.corner); solid — занятые клетки. */
  function steps(tiles, from, solid) {
    const out = new Int16Array(SIZE * SIZE).fill(-1);
    const queue = [from];
    out[idx(from.x, from.y)] = 0;
    for (const p of queue) {
      for (const [dx, dy] of DIRS8) {
        const q = add(p, dx, dy);
        const n = idx(q.x, q.y);
        if (!inner(q.x, q.y) || out[n] >= 0 || tiles[n] !== FLOOR || solid.has(n)) continue;
        const [a, b] = [idx(q.x, p.y), idx(p.x, q.y)];
        if (dx && dy && (tiles[a] === WALL || tiles[b] === WALL || (solid.has(a) && solid.has(b)))) continue;
        out[n] = out[idx(p.x, p.y)] + 1;
        queue.push(q);
      }
    }
    return out;
  }

  // ---------- рельеф зон: рисуется в клетках зоны (u, v), side — ширина боковой части вместе с границей ----------

  /* Луг: в боковой части рощи, граница — живая изгородь с двумя просветами. */
  function meadowSide(rng, z, set) {
    const { w, h, side } = z;
    for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) if (u < side || v < h - SITE) if (Math.min(u, w - 1 - u) + Math.min(v, h - 1 - v) >= 2) set(u, v, FLOOR);
    const gaps = [rng.int(1, 4), rng.int(h - 6, h - 4)];
    for (let v = 0; v < h; v++) if (gaps.every((g) => v < g || v > g + 1)) set(side - 1, v, WALL);
    for (let v = 2 + rng.int(0, 1); v < h - 1; v += 3) {
      for (let u = rng.int(0, 2); u < side - 2; u += 3 + rng.int(0, 1)) {
        set(u, v, WALL);
        if (rng.chance(0.5)) set(u + (rng.chance(0.5) && u + 1 < side - 2 ? 1 : 0), v, WALL);
      }
    }
  }
  /* Обрывы: пропасти в две клетки поперёк боковой части, через каждую — перешеек в клетку и колонна, которая ляжет мостом.
   * От площадки боковую часть отделяет провал, обойти его можно с обоих концов. */
  function cliffsSide(rng, z, set, thing) {
    const { w, h, side } = z;
    const last = side - 2;
    for (let v = 0; v < h; v++) {
      for (let u = 0; u < w; u++) {
        if (u <= last) set(u, v, FLOOR);
        else if (u === side - 1) set(u, v, v <= h - SITE + 3 || v >= h - 4 ? FLOOR : CHASM);
        else if (v < h - SITE || Math.min(u - side, w - 1 - u) + Math.min(v - h + SITE, h - 1 - v) < 2) set(u, v, CHASM);
      }
    }
    let left = rng.chance(0.5);
    const bands = h > 15 ? [3, 8, 13] : [3, 7, 11];
    for (const v of bands) {
      const neck = left ? rng.int(0, 1) : last - rng.int(0, 1);
      for (let u = 0; u <= last; u++) if (u !== neck) { set(u, v, CHASM); set(u, v + 1, CHASM); }
      thing('column', left ? last - rng.int(0, 1) : rng.int(0, 1), rng.chance(0.5) ? v - 1 : v + 2);
      left = !left;
    }
  }
  /* Низина: ходы в одну клетку между узлами, кое-где пошире; к площадке — с двух концов. */
  function lowlandSide(rng, z, set) {
    const { h, side } = z;
    const cols = side > 7 ? [1, 4, 7] : [1, 5];
    const rows = h > 15 ? [1, 4, 8, 11, 15] : [1, 4, 7, 10, 13];
    const line = (a, b) => {
      for (let u = Math.min(a.u, b.u); u <= Math.max(a.u, b.u); u++) set(u, a.v, FLOOR);
      for (let v = Math.min(a.v, b.v); v <= Math.max(a.v, b.v); v++) set(b.u, v, FLOOR);
    };
    const nodes = cols.flatMap((u, i) => rows.map((v, j) => ({ u, v, i, j })));
    const ways = nodes.flatMap((a) => nodes.filter((b) => (b.i === a.i + 1 && b.j === a.j) || (b.i === a.i && b.j === a.j + 1)).map((b) => [a, b]));
    const group = new Map(nodes.map((n, k) => [n, k]));
    let spare = 1;
    for (const [a, b] of rng.shuffle(ways)) {
      if (group.get(a) !== group.get(b)) {
        const [from, to] = [group.get(a), group.get(b)];
        for (const n of nodes) if (group.get(n) === from) group.set(n, to);
      } else if (spare-- <= 0) continue;
      line(a, b);
    }
    for (const n of rng.shuffle(nodes).slice(0, 3)) for (const [du, dv] of [[1, 0], [0, 1], [1, 1], [0, 0]]) if (n.u + du < side - 1 && n.v + dv < h) set(n.u + du, n.v + dv, FLOOR);
    const to = cols[cols.length - 1];
    for (const v of [rows[1], rows[rows.length - 2]]) line({ u: to, v }, { u: side + 1, v });
  }
  const SIDE = { meadow: meadowSide, cliffs: cliffsSide, lowland: lowlandSide };

  /* Одна попытка; null — не сошлось. */
  function attempt(rng) {
    const tiles = new Uint8Array(SIZE * SIZE); // всё — лес
    const kept = new Uint8Array(SIZE * SIZE);  // рельеф зон: тропы и опушка его не трогают
    const isFloor = (p) => inner(p.x, p.y) && tiles[idx(p.x, p.y)] === FLOOR;
    const dig = (p, r) => {
      for (let y = p.y - r; y <= p.y + r; y++) for (let x = p.x - r; x <= p.x + r; x++) if (inner(x, y) && !kept[idx(x, y)]) tiles[idx(x, y)] = FLOOR;
    };
    /* Тропа через точки, шириной в три клетки. */
    const trail = (points) => {
      let p = points[0];
      dig(p, 1);
      for (const to of points.slice(1)) {
        while (dist(p, to) > 0) {
          p = add(p, Math.sign(to.x - p.x), Math.sign(to.y - p.y));
          dig(p, 1);
        }
      }
    };
    const cells = [];
    for (let y = 1; y <= LAST; y++) for (let x = 1; x <= LAST; x++) cells.push({ x, y });

    const taken = new Set(); // занято или должно остаться пустым
    const take = (...list) => { for (const p of list) taken.add(idx(p.x, p.y)); };
    const free = (p) => isFloor(p) && !taken.has(idx(p.x, p.y));
    const around = (p) => DIRS8.map(([dx, dy]) => add(p, dx, dy));
    const objects = [];
    const put = (type, p, more) => {
      objects.push({ type, x: p.x, y: p.y, blocks: Content.OBJECTS[type].blocks, opaque: Content.OBJECTS[type].opaque, ...more });
      take(p);
    };

    // Лагерь: восьмиугольная поляна вокруг котелка.
    const pot = { x: rng.int(26, 27), y: rng.int(27, 28) };
    const inCamp = (p) => dist(p, pot) <= CAMP_R && Math.abs(p.x - pot.x) + Math.abs(p.y - pot.y) <= CAMP_R + 3;
    for (const p of cells) if (inCamp(p)) tiles[idx(p.x, p.y)] = FLOOR;

    // Зоны: ближняя на севере, дальние внизу по углам; кто где — жребий.
    const [north, east, west] = rng.shuffle(Object.keys(SIDE));
    const zones = [
      { id: north, near: true, x: pot.x - 11 + rng.int(-2, 2), y: 1, w: 23, h: 15, flip: rng.chance(0.5), up: false },
      { id: east, near: false, x: LAST - 20, y: LAST - 16, w: 21, h: 17, flip: true, up: true },
      { id: west, near: false, x: 1, y: LAST - 16, w: 21, h: 17, flip: false, up: true },
    ];
    for (const z of zones) {
      z.side = z.w - SITE;
      z.at = (u, v) => ({ x: z.flip ? z.x + z.w - 1 - u : z.x + u, y: z.up ? z.y + z.h - 1 - v : z.y + v });
      const set = (u, v, tile) => { const p = z.at(u, v); tiles[idx(p.x, p.y)] = tile; };
      for (let v = z.h - SITE; v < z.h; v++) for (let u = z.side; u < z.w; u++) if (Math.min(u - z.side, z.w - 1 - u) + Math.min(v - z.h + SITE, z.h - 1 - v) >= 2) set(u, v, FLOOR);
      SIDE[z.id](rng, z, set, (type, u, v) => put(type, z.at(u, v)));
      const [a, b] = [z.at(z.side, z.h - SITE), z.at(z.w - 1, z.h - 1)];
      z.site = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: SITE, h: SITE };
      for (let v = -1; v <= z.h; v++) for (let u = -1; u <= z.w; u++) {
        const p = z.at(u, v);
        if (inner(p.x, p.y) && (u < z.side || v < z.h - SITE)) kept[idx(p.x, p.y)] = 1;
      }
      z.floor = [];
      for (let v = 0; v < z.h; v++) for (let u = 0; u < z.w; u++) { const p = z.at(u, v); if (isFloor(p)) z.floor.push(p); }
    }
    const [zn, ze, zw] = zones;

    // Перекрёстки на трёх сторонах, у двух из них ворота. Изгиб — чтобы опушка не простреливалась насквозь.
    const bend = () => rng.pick([-3, -2, 2, 3]);
    const cross = {
      e: { x: pot.x + 13, y: pot.y + rng.int(-2, 0) }, w: { x: pot.x - 13, y: pot.y + rng.int(-2, 0) }, s: { x: pot.x + rng.int(-1, 1), y: pot.y + 13 },
    };
    const OUT = { e: [1, 0], w: [-1, 0], s: [0, 1] };
    const sides = rng.shuffle(['e', 's', 'w']);
    const exits = [add(pot, 0, -CAMP_R)];
    zn.entry = { x: zn.site.x + rng.int(4, SITE - 5), y: zn.y + zn.h - 1 };
    trail([exits[0], { x: Math.round((pot.x + zn.entry.x) / 2), y: zn.y + zn.h + 3 }, zn.entry]);
    const gates = sides.slice(0, 2).map((side) => {
      const [dx, dy] = OUT[side];
      const exit = add(pot, dx * CAMP_R, dy * CAMP_R);
      const k = side === 's' ? rng.pick([-2, -1, 1, 2]) : bend(); // южная тропа идёт между зонами
      exits.push(exit);
      trail([exit, add(pot, dx * 9 + dy * k, dy * 9 + dx * k), cross[side]]);
      dig(cross[side], 2); // полянка: есть где развернуться с бочкой
      const l = rng.int(-1, 1);
      const g = { side, ...add(cross[side], dx * 5 + dy * l, dy * 5 + dx * l) };
      trail([cross[side], g]);
      return g;
    });
    // Окольная тропа: от ближней зоны через перекрёстки к дальним и между ними.
    const glades = []; // полянки у тропы
    for (const [z, side, dx] of [[ze, 'e', 1], [zw, 'w', -1]]) {
      const turn = { x: cross[side].x + dx * rng.int(0, 2), y: zn.y + zn.h + 5 };
      trail([cross[side], turn, { x: zn.entry.x + dx * 3, y: zn.y + zn.h + 2 }, { x: zn.entry.x, y: zn.y + zn.h }]);
      z.entry = { x: z.site.x + (dx > 0 ? rng.int(4, 9) : SITE - 1 - rng.int(4, 9)), y: z.y };
      const half = { x: cross[side].x + dx * rng.int(2, 4), y: z.y - 5 };
      trail([cross[side], half, z.entry]);
      trail([cross.s, { x: pot.x + dx * 4, y: cross.s.y + rng.int(0, 3) }, { x: dx > 0 ? z.site.x : z.site.x + SITE - 1, y: z.site.y + rng.int(4, 9) }]);
      glades.push({ x: turn.x + dx * 2, y: turn.y + 1 }, { x: half.x + dx * 3, y: half.y });
    }
    // Тупики для находок: два верхних угла и сторона без ворот.
    const third = sides[2];
    const nooks = [
      { from: { x: cross.e.x + 1, y: zn.y + zn.h + 5 }, turn: { x: LAST - 3, y: zn.y + zn.h + rng.int(0, 2) }, x: rng.int(LAST - 6, LAST - 4), y: rng.int(4, 7) },
      { from: { x: cross.w.x - 1, y: zn.y + zn.h + 5 }, turn: { x: 4, y: zn.y + zn.h + rng.int(0, 2) }, x: rng.int(5, 7), y: rng.int(4, 7) },
      third === 's' ? { from: cross.s, turn: add(cross.s, rng.int(-1, 1), 4), x: pot.x + rng.int(-1, 1), y: LAST - 3 }
        : { from: cross[third], turn: add(cross[third], OUT[third][0] * 4, rng.int(-3, 3)), x: third === 'e' ? LAST - 3 : 4, y: pot.y + rng.int(-3, 1) },
    ];
    for (const n of nooks) {
      trail([n.from, n.turn, n]);
      dig(n, 2);
      dig(add(n, rng.int(-1, 1), rng.int(-1, 1)), 2);
    }

    // Рваная опушка: одиночные выемки вдоль троп.
    const nibble = cells.filter((p) => !isFloor(p) && !kept[idx(p.x, p.y)] && !zones.some((z) => within(z.site, p, 1)) && dist(p, pot) > CAMP_R + 2 &&
      DIRS8.slice(0, 4).filter(([dx, dy]) => isFloor(add(p, dx, dy))).length === 1);
    for (const p of nibble) if (rng.chance(0.15)) tiles[idx(p.x, p.y)] = FLOOR;

    // Места в лагере. Прямые от котелка к выходам остаются пустыми.
    const start = add(pot, 0, -2);
    const drake = add(pot, rng.pick([-1, 1]), 1);
    const toward = exits[1];
    const post = add(pot, Math.sign(toward.x - pot.x) * 4, Math.sign(toward.y - pot.y) * 4);
    take(pot, start, post, ...around(pot), ...around(post));
    for (const e of exits) for (let p = pot; dist(p, e) > 0;) { p = add(p, Math.sign(e.x - p.x), Math.sign(e.y - p.y)); take(p); }
    /* Ящик или бочку должно быть можно сдвинуть: напротив подхода пусто. */
    const movable = (o, shut) => DIRS8.slice(0, 4).some(([dx, dy]) => [add(o, dx, dy), add(o, -dx, -dy)].every((p) => isFloor(p) && !shut.has(idx(p.x, p.y))));
    const solid = () => new Set([pot, post, drake, ...objects.filter((o) => o.blocks)].map((p) => idx(p.x, p.y)));
    const spots = rng.shuffle(cells.filter((p) => inCamp(p) && dist(p, pot) >= 2 && !exits.some((e) => dist(p, e) <= 1)));
    const hot = (p) => objects.some((o) => ['campfire', 'brazier'].includes(o.type) && dist(o, p) <= 1);
    const fire = spots.find((p) => free(p) && dist(p, pot) === 2);
    if (!fire) return null;
    put('campfire', fire);
    for (const [type, lo, hi] of [['brazier', 2, 3], ['oil_barrel', 3, 4], ['crate', 6, 8]]) {
      for (let n = rng.int(lo, hi); n > 0; n--) {
        const p = spots.find((q) => free(q) && dist(q, pot) >= 3 && (type === 'crate' || !hot(q)) && (type === 'brazier' || movable(q, solid())) && !objects.some((o) => o.type === type && dist(o, q) <= (type === 'crate' ? 0 : 2)));
        if (!p) return null;
        put(type, p);
      }
    }
    // По бочке на полянке у каждой тропы налёта: скатить навстречу.
    for (const g of gates) {
      const p = rng.pick(around(cross[g.side]).filter(free));
      if (!p) return null;
      put('oil_barrel', p);
    }
    const fromPot = steps(tiles, pot, new Set([post, drake, ...objects.filter((o) => o.blocks)].map((p) => idx(p.x, p.y))));
    const way = (p) => fromPot[idx(p.x, p.y)];
    const fits = (n, [lo, hi]) => n >= lo && n <= hi;
    for (const z of zones) {
      z.steps = Math.min(...z.floor.map(way).filter((d) => d >= 0));
      if (!fits(z.steps, z.near ? LIMITS.near : LIMITS.far)) return null;
    }
    if (!gates.every((g) => fits(way(g), LIMITS.gate))) return null;

    // Обитатели: стая вместе, остальные врозь.
    const enemies = [];
    let packs = 0;
    const settle = (types, field, asleep) => {
      const own = [];
      const pack = types.includes('rats') ? packs++ : null;
      for (const type of types) {
        const p = rng.shuffle(field).find((q) => free(q) && (own.length ? own.some((e) => dist(e, q) <= 3) : enemies.every((e) => dist(e, q) > 4)));
        if (!p) return false;
        const e = { type, x: p.x, y: p.y, asleep, ...(type === 'rats' ? { pack } : {}) };
        own.push(e);
        enemies.push(e);
        take(p);
      }
      return true;
    };
    // Зоны: по три куста, один на площадке, два в боковой части; потом жильцы и мелочь.
    const bushes = [];
    const goo = [];
    for (const z of zones) {
      const onSite = (p) => within(z.site, p);
      const site = z.floor.filter((p) => onSite(p) && dist(p, z.entry) >= 5 && around(p).every(isFloor));
      const deep = z.floor.filter((p) => !onSite(p) && !within(z.site, p, 1));
      const own = [];
      const edge = rng.shuffle(site).find(free);
      if (!edge) return null;
      own.push(edge);
      for (const p of rng.shuffle(deep)) if (own.length < 3 && free(p) && own.every((b) => dist(b, p) > 5)) own.push(p);
      if (own.length < 3) return null;
      take(...own);
      bushes.push(...own.map((p) => ({ ...p, herb: ZONES[z.id].herb })));
      if (!settle(rng.pick(DWELLERS[z.id].front), site, rng.chance(SLEEPY.front)) || !settle(rng.pick(DWELLERS[z.id].deep), deep, rng.chance(SLEEPY.deep))) return null;
      const strew = (type, n, field) => { for (const p of rng.shuffle(field.filter(free)).slice(0, n)) put(type, p); };
      if (z.id === 'lowland') {
        strew('mushrooms', rng.int(9, 12), deep);
        strew('mushrooms', rng.int(5, 7), z.floor.filter(onSite));
        strew('web_floor', rng.int(4, 6), deep);
        for (const p of rng.shuffle(z.floor.filter((q) => free(q) && dist(q, z.entry) > 2)).slice(0, rng.int(5, 7))) { goo.push({ x: p.x, y: p.y }); take(p); }
      }
      if (z.id === 'cliffs') { strew('rubble', rng.int(3, 5), z.floor); strew('bones', rng.int(1, 2), z.floor); }
      if (z.id === 'meadow') strew('mushrooms', rng.int(1, 2), z.floor);
    }

    // Находки: три в тупиках — лучший сундук в самом дальнем — и до двух на полянках у тропы.
    const finds = [];
    nooks.sort((a, b) => way(b) - way(a));
    const rest = rng.shuffle(['cart', 'rest', 'note']);
    const second = rng.chance(0.5) ? 'chest' : rest.pop();
    const plans = [[nooks[0], 'chest', true], [nooks[1], second], [nooks[2], rest.pop()]];
    for (const p of rng.shuffle(glades).slice(0, rng.int(0, Math.min(2, rest.length)))) plans.push([p, rest.pop()]);
    for (const [spot, kind, best] of plans) {
      if (finds.every((f) => dist(f, spot) > 6)) dig(spot, 2);
      const near = rng.shuffle(cells.filter((p) => dist(p, spot) <= 2 && free(p)));
      const room = (p) => around(p).every((q) => isFloor(q) && !solid().has(idx(q.x, q.y)));
      const main = near.find((p) => dist(p, spot) <= 1 && room(p));
      if (!main) return null;
      const type = { chest: 'chest', cart: 'chest', rest: 'campfire', note: 'table' }[kind];
      put(type, main, kind === 'chest' ? { loot: best ? 'best' : 'item' } : kind === 'cart' ? { loot: 'cart' } : {});
      finds.push({ id: 'find' + (finds.length + 1), kind, x: main.x, y: main.y, sign: SIGNS[kind], ...(best ? { best } : {}) });
      const beside = (what, n) => { for (const p of near) if (n > 0 && free(p) && dist(p, main) <= 2) { put(what, p); n--; } };
      if (kind === 'chest') {
        if (gates.every((g) => dist(g, main) > DARK)) beside('brazier', 1);
        if (!settle(rng.pick(KEEPERS), cells.filter((p) => dist(p, main) <= 3), rng.chance(SLEEPY.keep))) return null;
      }
      if (kind === 'cart') { beside('crate', rng.int(1, 2)); beside('oil_barrel', 1); beside('urn', 1); beside('rubble', 1); }
      if (kind === 'rest') beside('bones', 1);
      if (kind === 'note') beside('mushrooms', 2);
    }

    // Мелочь под ногами.
    const wild = rng.shuffle(cells.filter((p) => free(p) && !inCamp(p) && !zones.some((z) => within(z, p))));
    for (const [type, lo, hi] of [['mushrooms', 3, 5], ['rubble', 4, 6], ['bones', 3, 4]]) for (let n = rng.int(lo, hi); n > 0; n--) put(type, wild.pop());

    // Проверка: всё достижимо, даже если котелок, пост и дракошка заняты. Глухие выемки опушки зарастают.
    const shut = solid();
    const far = steps(tiles, start, shut);
    const cut = (p) => isFloor(p) && !shut.has(idx(p.x, p.y)) && far[idx(p.x, p.y)] < 0;
    for (const p of nibble) if (cut(p) && free(p)) tiles[idx(p.x, p.y)] = WALL;
    if (cells.some(cut)) return null;
    const open = (p) => around(p).some((q) => far[idx(q.x, q.y)] >= 0);
    if (!objects.every((o) => !o.blocks || open(o))) return null;
    if (!objects.every((o) => !['crate', 'oil_barrel'].includes(o.type) || movable(o, shut))) return null;

    const ground = new Array(SIZE * SIZE).fill(GROUND.none);
    const wet = zones.filter((z) => z.id === 'meadow').flatMap((z) => rng.shuffle(z.floor).slice(0, 5)); // лужи: пятнами
    for (const p of cells) {
      if (!isFloor(p)) continue;
      const home = zones.find((z) => within(z, p));
      const edge = around(p).some((q) => !isFloor(q));
      ground[idx(p.x, p.y)] = !home ? (rng.chance(inCamp(p) ? (edge ? 0.4 : 0) : edge ? 0.85 : 0.35) ? GROUND.grass : GROUND.none)
        : home.id === 'cliffs' ? GROUND.rock : home.id === 'lowland' ? GROUND.moss
        : wet.some((q) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) <= 1) ? GROUND.puddle : GROUND.grass;
    }
    const camp = { id: 'camp', name: 'Лагерь', x: pot.x - CAMP_R, y: pot.y - CAMP_R, w: 2 * CAMP_R + 1, h: 2 * CAMP_R + 1 };
    const told = zones.map(({ id, near, x, y, w, h, steps: far0, entry, site }) => ({ id, ...ZONES[id], near, x, y, w, h, steps: far0, entry, site }));
    return { tiles, ground, goo, start, gates, zones: [camp, ...told], finds, objects, enemies, camp: { pot, post, drake, bushes } };
  }

  /* Отразить слева направо и повернуть на turns четвертей по часовой стрелке. */
  function turned(plan, mirror, turns) {
    const spin = ({ x, y }) => {
      let p = { x: mirror ? SIZE - 1 - x : x, y };
      for (let n = 0; n < turns; n++) p = { x: SIZE - 1 - p.y, y: p.x };
      return p;
    };
    const move = (o) => ({ ...o, ...spin(o) });
    const layer = (cells) => {
      const out = cells.slice();
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) { const p = spin({ x, y }); out[idx(p.x, p.y)] = cells[idx(x, y)]; }
      return out;
    };
    const side = (s) => SIDES[((mirror ? 4 - SIDES.indexOf(s) : SIDES.indexOf(s)) + turns) % 4];
    const rect = (z) => {
      const [a, b] = [spin(z), spin({ x: z.x + z.w - 1, y: z.y + z.h - 1 })];
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 };
    };
    const zone = (z) => ({ ...z, ...rect(z), ...(z.site ? { site: rect(z.site), entry: spin(z.entry) } : {}) });
    const { pot, post, drake, bushes } = plan.camp;
    return {
      tiles: layer(plan.tiles), ground: layer(plan.ground), start: spin(plan.start),
      gates: plan.gates.map((g) => ({ side: side(g.side), ...spin(g) })), zones: plan.zones.map(zone),
      objects: plan.objects.map(move), enemies: plan.enemies.map(move), finds: plan.finds.map(move), goo: plan.goo.map(move),
      camp: { pot: spin(pot), post: spin(post), drake: spin(drake), bushes: bushes.map(move) },
    };
  }

  function build(rng) {
    let plan = null;
    for (let n = 0; n < MAX_ATTEMPTS && !plan; n++) plan = attempt(rng);
    if (!plan) throw new Error('Не удалось построить лагерь');
    const map = turned(plan, rng.chance(0.5), rng.int(0, 3));
    const walls = []; // опушка: стены, под которыми пол
    for (let y = 0; y < SIZE - 1; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (map.tiles[idx(x, y)] === WALL && map.tiles[idx(x, y + 1)] === FLOOR) walls.push({ x, y, front: Content.WALLS.fronts[0].id, overlay: rng.chance(0.15) ? 'wall_roots' : null });
      }
    }
    const spent = map.enemies.reduce((sum, e) => sum + (e.type === 'rats' ? 1 : (Content.ENEMIES[e.type] || { cost: 2 }).cost), 0);
    return {
      w: SIZE, h: SIZE, floor: 1, ...map, goal: map.camp.pot,
      stairs: null, exit: null, dragon: null, secret: null, boss: null, npc: null, rift: null, trace: null, loops: [], openings: [], walls,
      // Поляна с запиской — обычная комната: Reading кладёт на её стол записку о дракошке.
      rooms: [...map.zones, ...map.finds.filter((f) => f.kind === 'note').map((f) => ({ id: 'room', x: f.x - 1, y: f.y - 1, w: 3, h: 3 }))].map((z, id) => ({ x: z.x, y: z.y, w: z.w, h: z.h, id, role: z.id, theme: null, start: z.id === 'camp', camp: z.id === 'camp', medicine: false, rift: false, secret: false })),
      danger: { budget: spent, spent, swarm: 0 }, goalDistance: 2,
    };
  }

  return { SIZE, SITE, GROUND, LIMITS, build };
});
