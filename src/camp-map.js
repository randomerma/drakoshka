/* Карта пробы второго уровня (docs/camp-trial.md): лагерь посередине, с одной стороны Мокрый луг, с двух других — ворота для налётов,
 * остальное — лес-стена с тропами в три клетки. Чистая логика, без DOM и Math.random.
 * Браузер: глобал CampMap (после content и mapgen, до combat). Node: require('./camp-map.js').
 *
 * build(rng) → карта SIZE x SIZE в том же виде, что у MapGen.generate, где лестницы, выхода, тайника, босса, встречного и map.dragon нет (null);
 * rng — MapGen.createRng(ключ). Сверх обычного:
 *   map.gates   [{ side: 'n'|'e'|'s'|'w', x, y }] — двое ворот у края карты; тропа за ними шириной в три клетки
 *   map.zones   [{ id: 'camp'|'meadow', x, y, w, h }] — прямоугольники; углы их могут быть лесом
 *   map.ground  по числу на клетку (y * w + x), обычный массив, как tiles: GROUND.grass — трава, GROUND.none — голый пол
 *   map.camp    { pot: {x,y}, post: {x,y}, drake: {x,y}, bushes: [{ x, y, herb: 'mint' }, ...трое] }
 *               pot — котелок, post — пост Тихона на пути к gates[0], drake — дракошка вплотную к котелку. Это только места: на карте там пустой
 *               пол, предметов нет. Кто клетку занимает, решает часть Б. Проходимость проверена так, будто заняты все три.
 * Обитатели луга — в map.enemies, в забеге они, как везде, в state.enemies.
 *
 * Строится всегда с лугом на севере, потом отражается и поворачивается. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./content.js'), require('./mapgen.js'));
  else root.CampMap = factory(root.Content, root.MapGen);
})(typeof self !== 'undefined' ? self : this, function (Content, M) {
  'use strict';

  const SIZE = 34;
  const { WALL, FLOOR } = M;
  const GROUND = { none: 0, grass: 1 };
  const SIDES = ['n', 'e', 's', 'w']; // по часовой стрелке
  const DIRS8 = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];
  const LAST = SIZE - 2;      // последняя клетка перед краем
  const CAMP_R = 5;           // от котелка до опушки
  const MEADOW = { w: [14, 17], h: 7 };
  const LIMITS = { meadow: [12, 15], bush: [12, 22], gate: [12, 20] }; // шагов от котелка
  const FAR_FOE = 11;         // ближе к герою обитатели луга не стоят
  const MAX_ATTEMPTS = 500;
  /* Кто живёт на лугу: по силам герою 8 уровня (числа врагов ещё подняты, Rules.CAMP.foes). */
  const DWELLERS = [
    ['brute', 'slime', 'skeleton_archer'], ['brute', 'raider', 'skeleton_archer'], ['hookman', 'slime', 'skeleton_archer'],
    ['shieldbearer', 'skeleton_archer', 'shaman'], ['shaman', 'brute'],
    ['rats', 'rats', 'rats', 'rats', 'rats', 'raider'], ['rats', 'rats', 'rats', 'rats', 'brute'],
  ];

  const idx = (x, y) => y * SIZE + x;
  const inner = (x, y) => x >= 1 && y >= 1 && x <= LAST && y <= LAST;
  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const add = (p, dx, dy) => ({ x: p.x + dx, y: p.y + dy });

  /* Шаги по восьми сторонам от точки, углы — как в бою (AI.corner); solid — занятые клетки. */
  function steps(tiles, from, solid) {
    const out = new Int16Array(SIZE * SIZE).fill(-1);
    const queue = [from];
    out[idx(from.x, from.y)] = 0;
    for (const p of queue) {
      for (const [dx, dy] of DIRS8) {
        const q = add(p, dx, dy);
        const n = idx(q.x, q.y);
        if (!inner(q.x, q.y) || out[n] >= 0 || tiles[n] === WALL || solid.has(n)) continue;
        const [a, b] = [idx(q.x, p.y), idx(p.x, q.y)];
        if (dx && dy && (tiles[a] === WALL || tiles[b] === WALL || (solid.has(a) && solid.has(b)))) continue;
        out[n] = out[idx(p.x, p.y)] + 1;
        queue.push(q);
      }
    }
    return out;
  }

  /* Одна попытка; null — не сошлось. */
  function attempt(rng) {
    const tiles = new Uint8Array(SIZE * SIZE); // всё — лес
    const isFloor = (p) => inner(p.x, p.y) && tiles[idx(p.x, p.y)] === FLOOR;
    const dig = (p, r) => {
      for (let y = p.y - r; y <= p.y + r; y++) for (let x = p.x - r; x <= p.x + r; x++) if (inner(x, y)) tiles[idx(x, y)] = FLOOR;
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

    // Лагерь: восьмиугольная поляна вокруг котелка.
    const pot = { x: rng.int(15, 18), y: rng.int(19, 20) };
    const inCamp = (p) => dist(p, pot) <= CAMP_R && Math.abs(p.x - pot.x) + Math.abs(p.y - pot.y) <= CAMP_R + 3;
    for (const p of cells) if (inCamp(p)) tiles[idx(p.x, p.y)] = FLOOR;

    // Луг на севере: углы скруглены.
    const wide = rng.int(...MEADOW.w);
    const left = Math.max(2, Math.min(LAST - wide, pot.x - (wide >> 1) + rng.int(-3, 3)));
    const meadow = { id: 'meadow', x: left, y: 1, w: wide, h: MEADOW.h };
    const inMeadow = (p) => {
      const dx = Math.min(p.x - meadow.x, meadow.x + meadow.w - 1 - p.x);
      const dy = Math.min(p.y - meadow.y, meadow.y + meadow.h - 1 - p.y);
      return dx >= 0 && dy >= 0 && dx + dy >= 2;
    };
    for (const p of cells) if (inMeadow(p)) tiles[idx(p.x, p.y)] = FLOOR;

    // Тропы: к лугу и к двум воротам. Изгиб — чтобы опушка не простреливалась насквозь.
    const bend = () => rng.pick([-4, -3, -2, 2, 3, 4]);
    const mouth = { x: Math.max(meadow.x + 3, Math.min(meadow.x + meadow.w - 4, pot.x + bend())), y: MEADOW.h };
    trail([add(pot, 0, -CAMP_R), { x: mouth.x, y: MEADOW.h + 3 }, mouth]);
    const gates = rng.shuffle(['e', 's', 'w']).slice(0, 2).map((side) => {
      const [k, l] = [bend(), rng.int(-3, 3)];
      if (side === 's') return { side, x: pot.x + l, y: LAST, turn: { x: pot.x + k, y: pot.y + CAMP_R + 4 } };
      const east = side === 'e';
      return { side, x: east ? LAST : 1, y: pot.y + l, turn: { x: east ? 27 : 6, y: pot.y + k } };
    });
    const exits = [add(pot, 0, -CAMP_R)];
    for (const g of gates) {
      const exit = add(pot, g.side === 'e' ? CAMP_R : g.side === 'w' ? -CAMP_R : 0, g.side === 's' ? CAMP_R : 0);
      exits.push(exit);
      trail([exit, g.turn, g]);
      dig(g.turn, 2); // полянка: есть где развернуться с бочкой
    }
    // Окольная тропа с луга к боковым воротам: можно выйти налёту в спину.
    const flank = rng.pick(gates.filter((g) => g.side !== 's'));
    const east = flank.side === 'e';
    trail([flank.turn, { x: flank.turn.x, y: MEADOW.h + 3 }, { x: east ? meadow.x + meadow.w - 3 : meadow.x + 2, y: 4 }]);

    // Рваная опушка: одиночные выемки вдоль троп и луга.
    const nibble = cells.filter((p) => !isFloor(p) && dist(p, pot) > CAMP_R + 2 && DIRS8.slice(0, 4).filter(([dx, dy]) => isFloor(add(p, dx, dy))).length === 1);
    for (const p of nibble) if (rng.chance(0.15)) tiles[idx(p.x, p.y)] = FLOOR;

    const taken = new Set(); // занято или должно остаться пустым
    const take = (...list) => { for (const p of list) taken.add(idx(p.x, p.y)); };
    const free = (p) => isFloor(p) && !taken.has(idx(p.x, p.y));
    const around = (p) => DIRS8.map(([dx, dy]) => add(p, dx, dy));
    const objects = [];
    const put = (type, p) => {
      objects.push({ type, x: p.x, y: p.y, blocks: Content.OBJECTS[type].blocks, opaque: Content.OBJECTS[type].opaque });
      take(p);
    };

    // Места в лагере. Прямые от котелка к выходам остаются пустыми.
    const start = add(pot, 0, -2);
    const drake = add(pot, rng.pick([-1, 1]), 1);
    const toward = exits[1];
    const post = add(pot, Math.sign(toward.x - pot.x) * 4, Math.sign(toward.y - pot.y) * 4);
    take(pot, start, post, ...around(pot), ...around(post));
    for (const e of exits) for (let p = pot; dist(p, e) > 0;) { p = add(p, Math.sign(e.x - p.x), Math.sign(e.y - p.y)); take(p); }
    const spots = rng.shuffle(cells.filter((p) => inCamp(p) && dist(p, pot) >= 2 && !exits.some((e) => dist(p, e) <= 1)));
    const hot = (p) => objects.some((o) => ['campfire', 'brazier'].includes(o.type) && dist(o, p) <= 1);
    const fire = spots.find((p) => free(p) && dist(p, pot) === 2);
    if (!fire) return null;
    put('campfire', fire);
    for (const [type, lo, hi] of [['brazier', 2, 3], ['oil_barrel', 3, 4], ['crate', 6, 8]]) {
      for (let n = rng.int(lo, hi); n > 0; n--) {
        const p = spots.find((q) => free(q) && dist(q, pot) >= 3 && (type === 'crate' || !hot(q)) && !objects.some((o) => o.type === type && dist(o, q) <= (type === 'crate' ? 0 : 2)));
        if (!p) return null;
        put(type, p);
      }
    }
    // По бочке на полянке у каждой тропы налёта: скатить навстречу.
    for (const g of gates) {
      const p = rng.pick(around(g.turn).filter(free));
      if (!p) return null;
      put('oil_barrel', p);
    }

    // Луг: пара деревьев, мята, обитатели.
    const field = cells.filter((p) => inMeadow(p) && dist(p, mouth) > 2);
    const lone = rng.shuffle(field.filter((p) => around(p).every(isFloor)));
    const trees = [];
    for (const p of lone) if (trees.length < 3 && trees.every((t) => dist(t, p) > 3)) trees.push(p);
    for (const p of trees) tiles[idx(p.x, p.y)] = WALL;
    const bushes = [];
    for (const p of rng.shuffle(field)) if (bushes.length < 3 && free(p) && bushes.every((b) => dist(b, p) > 4)) bushes.push(p);
    if (bushes.length < 3) return null;
    take(...bushes);
    const enemies = [];
    const pack = rng.pick(DWELLERS);
    for (const type of pack) {
      const same = enemies.find((e) => e.type === type);
      const p = rng.shuffle(field).find((q) => free(q) && dist(q, start) >= FAR_FOE &&
        (type === 'rats' && same ? dist(q, same) <= 2 : enemies.every((e) => dist(e, q) > 2)));
      if (!p) return null;
      enemies.push({ type, x: p.x, y: p.y, ...(type === 'rats' ? { pack: 0 } : {}) });
      take(p);
    }

    // Мелочь под ногами.
    const wild = rng.shuffle(cells.filter((p) => free(p) && !inCamp(p)));
    for (const [type, lo, hi] of [['mushrooms', 4, 6], ['rubble', 3, 5], ['bones', 2, 3]]) for (let n = rng.int(lo, hi); n > 0; n--) put(type, wild.pop());

    // Проверка: всё достижимо и расстояния в пределах, даже если котелок, пост и дракошка заняты.
    const solid = new Set([pot, post, drake, ...objects.filter((o) => o.blocks)].map((p) => idx(p.x, p.y)));
    const far = steps(tiles, start, solid);
    const at = (p) => far[idx(p.x, p.y)];
    if (cells.some((p) => isFloor(p) && !solid.has(idx(p.x, p.y)) && at(p) < 0)) return null;
    const fromPot = steps(tiles, pot, new Set([...solid].filter((c) => c !== idx(pot.x, pot.y))));
    const within = (n, [lo, hi]) => n >= lo && n <= hi;
    const way = (p) => fromPot[idx(p.x, p.y)];
    if (!within(Math.min(...cells.filter((p) => inMeadow(p) && isFloor(p)).map(way)), LIMITS.meadow) ||
      !bushes.every((b) => within(way(b), LIMITS.bush)) || !gates.every((g) => within(way(g), LIMITS.gate))) return null;
    // Ящик или бочку должно быть можно сдвинуть: напротив подхода пусто.
    const movable = (o) => DIRS8.slice(0, 4).some(([dx, dy]) => [add(o, dx, dy), add(o, -dx, -dy)].every((p) => isFloor(p) && !solid.has(idx(p.x, p.y))));
    if (!objects.every((o) => !['crate', 'oil_barrel'].includes(o.type) || movable(o))) return null;

    const ground = new Array(SIZE * SIZE).fill(GROUND.none);
    for (const p of cells) {
      if (!isFloor(p)) continue;
      const edge = around(p).some((q) => !isFloor(q));
      if (inMeadow(p) || rng.chance(inCamp(p) ? (edge ? 0.4 : 0) : edge ? 0.85 : 0.35)) ground[idx(p.x, p.y)] = GROUND.grass;
    }
    const camp = { id: 'camp', x: pot.x - CAMP_R, y: pot.y - CAMP_R, w: 2 * CAMP_R + 1, h: 2 * CAMP_R + 1 };
    return { tiles, ground, start, gates, zones: [camp, meadow], objects, enemies, camp: { pot, post, drake, bushes } };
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
    const zone = (z) => {
      const [a, b] = [spin(z), spin({ x: z.x + z.w - 1, y: z.y + z.h - 1 })];
      return { id: z.id, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 };
    };
    const { pot, post, drake, bushes } = plan.camp;
    return {
      tiles: layer(plan.tiles), ground: layer(plan.ground), start: spin(plan.start),
      gates: plan.gates.map((g) => ({ side: side(g.side), ...spin(g) })), zones: plan.zones.map(zone),
      objects: plan.objects.map(move), enemies: plan.enemies.map(move),
      camp: { pot: spin(pot), post: spin(post), drake: spin(drake), bushes: bushes.map((b) => ({ ...spin(b), herb: 'mint' })) },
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
        if (map.tiles[idx(x, y)] === WALL && map.tiles[idx(x, y + 1)] !== WALL) walls.push({ x, y, front: Content.WALLS.fronts[0].id, overlay: rng.chance(0.15) ? 'wall_roots' : null });
      }
    }
    const spent = map.enemies.reduce((sum, e) => sum + (e.type === 'rats' ? 1 : Content.ENEMIES[e.type].cost), 0);
    return {
      w: SIZE, h: SIZE, floor: 1, ...map, goal: map.camp.pot,
      stairs: null, exit: null, dragon: null, secret: null, boss: null, npc: null, rift: null, trace: null, loops: [], openings: [], walls,
      rooms: map.zones.map((z, id) => ({ ...z, id, role: z.id, theme: null, start: z.id === 'camp', camp: z.id === 'camp', medicine: false, rift: false, secret: false })),
      danger: { budget: spent, spent, swarm: 0 }, goalDistance: 2,
    };
  }

  return { SIZE, GROUND, LIMITS, build };
});
