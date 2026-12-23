/* Карта лагеря (docs/biomes.md): поляна с котелком посередине и восемь троп к восьми выходам, между тропами перемычки и полянки, одна-две простые находки.
 * Не больше этажа первого уровня. Остальное — лес-стена. Врагов тут нет: они живут в локациях за тропами. Чистая логика, без DOM и Math.random.
 * Браузер: глобал CampMap (после content, mapgen и rules, до combat). Node: require('./camp-map.js').
 *
 * build(rng) → карта W x H в том же виде, что у MapGen.generate, где лестницы, выхода, тайника, босса, встречного и map.dragon нет (null);
 * rng — MapGen.createRng(ключ). Сверх обычного:
 *   map.exits   [{ id, to, x, y }] — концы троп: ниша в опушке, WAY шагов от котелка, по одной в каждую из восьми сторон света; to — локация из Rules.CAMP.biomes
 *   map.gates   [{ side: 'n'|'ne'|'e'..., id, x, y }] — двое ворот налёта: устья двух троп врозь; id — номер выхода, x, y — последняя клетка тропы перед ним.
 *               Гости из локации, где герой не был, идут от своего выхода (camp-squads.js)
 *   map.lands   по числу на клетку: 0 — здешний лес, n — пол или стена той локации, куда ведёт exits[n - 1]: конец тропы и опушка вокруг. Только для рисунка
 *   map.zones   [{ id: 'camp', x, y, w, h }] — прямоугольник лагеря; углы его — лес
 *   map.finds   [{ id, kind: 'cart'|'rest'|'note', x, y, sign: 'light'|'smoke' }] — брошенный воз, привал с костром, записка на столе; x, y — главный предмет
 *   map.ground  по числу на клетку (y * w + x): 1 — трава, 0 — голая тропа
 *   map.camp    { pot: {x,y}, post: {x,y}, drake: {x,y}, bushes: [] } — котелок, пост Тихона на пути к gates[0], дракошка вплотную к котелку. Это только места:
 *               предметов там нет, кто клетку занимает, решает camp.js. Проходимость проверена так, будто заняты все три.
 *
 * Лагерь открыт на четыре стороны. Прямые тропы идут от своих проёмов, угловые ответвляются от соседнего: от какого — жребий. К другому соседу угловую ведёт
 *   перемычка (их три из четырёх): по ней обходят лагерь. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./rules.js'));
  else root.CampMap = factory(root.Content, root.MapGen, root.Rules);
})(typeof self !== 'undefined' ? self : this, function (Content, M, R) {
  'use strict';

  const [W, H] = [28, 34];
  const { WALL, FLOOR } = M;
  const DIRS8 = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];
  const SIDES = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']; // по часовой стрелке
  const CAMP_R = 5;           // от котелка до опушки
  const WAY = [9, 16];        // шагов от котелка до выхода
  const LAND = [6, 9];        // столько последних клеток тропы — уже чужая местность
  const MAX_ATTEMPTS = 500;
  const SIGNS = { note: 'light', cart: 'smoke', rest: 'smoke' };

  const idx = (x, y) => y * W + x;
  const inner = (x, y) => x >= 1 && y >= 1 && x <= W - 2 && y <= H - 2;
  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const add = (p, dx, dy) => ({ x: p.x + dx, y: p.y + dy });
  const around = (p) => DIRS8.map(([dx, dy]) => add(p, dx, dy));

  /* Шаги по восьми сторонам от точки, углы — как в бою (AI.corner); solid — занятые клетки. */
  function steps(tiles, from, solid) {
    const out = new Int16Array(W * H).fill(-1);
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

  /* Одна попытка; null — не сошлось. */
  function attempt(rng) {
    const tiles = new Array(W * H).fill(WALL); // всё — лес
    const isFloor = (p) => inner(p.x, p.y) && tiles[idx(p.x, p.y)] === FLOOR;
    const cells = [];
    for (let y = 1; y <= H - 2; y++) for (let x = 1; x <= W - 2; x++) cells.push({ x, y });

    // Лагерь: восьмиугольная поляна вокруг котелка.
    const pot = { x: rng.int(13, 14), y: rng.int(16, 17) };
    const inCamp = (p) => dist(p, pot) <= CAMP_R && Math.abs(p.x - pot.x) + Math.abs(p.y - pot.y) <= CAMP_R + 3;
    for (const p of cells) if (inCamp(p)) tiles[idx(p.x, p.y)] = FLOOR;
    const dig = (p, r) => {
      for (let y = p.y - r; y <= p.y + r; y++) for (let x = p.x - r; x <= p.x + r; x++) if (x >= 2 && y >= 2 && x <= W - 3 && y <= H - 3) tiles[idx(x, y)] = FLOOR;
    };
    /* Тропа через точки, шириной в три клетки. */
    const trail = (points) => {
      let p = points[0];
      dig(p, 1);
      for (const to of points.slice(1)) while (dist(p, to) > 0) {
        p = add(p, Math.sign(to.x - p.x), Math.sign(to.y - p.y));
        dig(p, 1);
      }
    };

    // Тропы: end — последняя клетка, out — куда за ней ниша, mid — середина, где её режет перемычка.
    const at = (dx, dy) => add(pot, dx, dy);
    const mouths = {};
    const bend = () => rng.int(-2, 2);
    for (const [side, dx, dy] of [['n', 0, -1], ['e', 1, 0], ['s', 0, 1], ['w', -1, 0]]) {
      const mid = dx ? at(dx * 8, bend()) : at(bend(), dy * 9);
      const end = dx ? { x: dx > 0 ? W - 3 : 2, y: mid.y + bend() } : { x: mid.x + rng.int(-1, 1), y: dy > 0 ? H - 3 : 2 };
      trail([at(dx * CAMP_R, dy * CAMP_R), mid, end]);
      mouths[side] = { end, mid, out: [dx, dy] };
    }
    const links = [];
    for (const [side, sx, sy] of [['ne', 1, -1], ['se', 1, 1], ['sw', -1, 1], ['nw', -1, -1]]) {
      const tall = rng.chance(0.5); // ответвляется от верхнего или нижнего проёма, иначе от бокового
      const mid = tall ? at(sx * 6, sy * rng.int(9, 10)) : at(sx * 9, sy * 6);
      const end = tall ? at(sx * rng.int(8, 10), sy * rng.int(12, 13)) : at(sx * rng.int(10, 11), sy * rng.int(8, 10));
      trail([tall ? at(sx, sy * CAMP_R) : at(sx * CAMP_R, sy), mid, end]);
      mouths[side] = { end, mid, out: rng.chance(0.5) ? [sx, 0] : [0, sy] };
      const to = tall ? mouths[sx > 0 ? 'e' : 'w'].mid : mouths[sy > 0 ? 's' : 'n'].mid;
      links.push({ from: mid, turn: tall ? at(sx * 9, sy * 6) : at(sx * 5, sy * 9), to });
    }
    const glades = [];
    for (const { from, turn, to } of rng.shuffle(links).slice(0, 3)) {
      trail([from, turn, to]);
      glades.push(turn);
    }
    rng.shuffle(glades);
    for (const p of glades.slice(0, 2)) dig(p, 2);

    // Рваная опушка: одиночные выемки вдоль троп.
    const nibble = cells.filter((p) => !isFloor(p) && dist(p, pot) > CAMP_R + 2 && p.x > 1 && p.y > 1 && p.x < W - 2 && p.y < H - 2 && DIRS8.slice(0, 4).filter(([dx, dy]) => isFloor(add(p, dx, dy))).length === 1);
    for (const p of nibble) if (rng.chance(0.12)) tiles[idx(p.x, p.y)] = FLOOR;

    // Выходы — ниши за концом троп.
    const names = rng.shuffle(Object.keys(R.CAMP.biomes));
    const exits = [];
    for (const [i, side] of SIDES.entries()) {
      const { end, out: [dx, dy] } = mouths[side];
      let p = xy(end);
      while (isFloor(p)) p = add(p, dx, dy);
      if (!inner(p.x, p.y) || around(p).filter(isFloor).length > 3 || DIRS8.slice(0, 4).filter(([a, b]) => isFloor(add(p, a, b))).length !== 1) return null; // ниша, а не проход
      mouths[side].end = add(p, -dx, -dy);
      exits.push({ id: 'exit' + (i + 1), to: names[i], ...p });
    }
    for (const q of exits) tiles[idx(q.x, q.y)] = FLOOR;
    const first = rng.int(0, 7);
    const gates = [first, (first + rng.int(3, 5)) % 8].map((i) => ({ side: SIDES[i], id: exits[i].id, ...mouths[SIDES[i]].end }));

    const taken = new Set(); // занято или должно остаться пустым
    const take = (...list) => { for (const p of list) taken.add(idx(p.x, p.y)); };
    const free = (p) => isFloor(p) && !taken.has(idx(p.x, p.y));
    const objects = [];
    const put = (type, p, more) => {
      objects.push({ type, x: p.x, y: p.y, blocks: Content.OBJECTS[type].blocks, opaque: Content.OBJECTS[type].opaque, ...more });
      take(p);
    };
    for (const q of exits) take(q, ...around(q));

    // Места в лагере. Прямые от котелка к проёмам остаются пустыми.
    const doors = [at(0, -CAMP_R), at(CAMP_R, 0), at(0, CAMP_R), at(-CAMP_R, 0)];
    const start = at(0, -2);
    const drake = at(rng.pick([-1, 1]), 1);
    const toward = doors.slice().sort((a, b) => Math.hypot(a.x - gates[0].x, a.y - gates[0].y) - Math.hypot(b.x - gates[0].x, b.y - gates[0].y))[0];
    const post = at(Math.sign(toward.x - pot.x) * 4, Math.sign(toward.y - pot.y) * 4);
    take(pot, start, post, ...around(pot), ...around(post));
    for (const e of doors) for (let p = pot; dist(p, e) > 0;) { p = add(p, Math.sign(e.x - p.x), Math.sign(e.y - p.y)); take(p); }
    /* Ящик или бочку должно быть можно сдвинуть: напротив подхода пусто. */
    const movable = (o, shut) => DIRS8.slice(0, 4).some(([dx, dy]) => [add(o, dx, dy), add(o, -dx, -dy)].every((p) => isFloor(p) && !shut.has(idx(p.x, p.y))));
    const solid = () => new Set([pot, post, drake, ...objects.filter((o) => o.blocks)].map((p) => idx(p.x, p.y)));
    const spots = rng.shuffle(cells.filter((p) => inCamp(p) && dist(p, pot) >= 2 && !doors.some((e) => dist(p, e) <= 1)));
    const hot = (p) => objects.some((o) => ['campfire', 'brazier'].includes(o.type) && dist(o, p) <= 1);
    const fire = spots.find((p) => free(p) && dist(p, pot) === 2);
    if (!fire) return null;
    put('campfire', fire);
    for (const [type, lo, hi] of [['brazier', 2, 3], ['oil_barrel', 3, 4], ['crate', 5, 7]]) {
      for (let n = rng.int(lo, hi); n > 0; n--) {
        const p = spots.find((q) => free(q) && dist(q, pot) >= 3 && (type === 'crate' || !hot(q)) && (type === 'brazier' || movable(q, solid())) && !objects.some((o) => o.type === type && dist(o, q) <= (type === 'crate' ? 0 : 2)));
        if (!p) return null;
        put(type, p);
      }
    }
    // По бочке у середины каждой тропы налёта: скатить навстречу.
    for (const g of gates) {
      const p = rng.pick(around(mouths[g.side].mid).filter(free));
      if (!p) return null;
      put('oil_barrel', p);
    }

    // Находки на полянках у перемычек.
    const finds = [];
    const kinds = rng.shuffle(['cart', 'rest', 'note']);
    for (const spot of glades.slice(0, rng.int(1, 2))) {
      const kind = kinds.pop();
      const near = rng.shuffle(cells.filter((p) => dist(p, spot) <= 2 && !inCamp(p) && free(p)));
      const main = near.find((p) => dist(p, spot) <= 1 && around(p).every((q) => isFloor(q) && !solid().has(idx(q.x, q.y))));
      if (!main) return null;
      put({ cart: 'chest', rest: 'campfire', note: 'table' }[kind], main, kind === 'cart' ? { loot: 'cart' } : {});
      finds.push({ id: 'find' + (finds.length + 1), kind, x: main.x, y: main.y, sign: SIGNS[kind] });
      const beside = (what, n) => { for (const p of near) if (n > 0 && free(p)) { put(what, p); n--; } };
      if (kind === 'cart') { beside('crate', 1); beside('urn', 1); beside('rubble', 1); }
      if (kind === 'rest') beside('bones', 1);
      if (kind === 'note') beside('mushrooms', 2);
    }
    const wild = rng.shuffle(cells.filter((p) => free(p) && !inCamp(p)));
    for (const [type, lo, hi] of [['mushrooms', 2, 4], ['rubble', 2, 3], ['bones', 1, 2]]) for (let n = rng.int(lo, hi); n > 0; n--) put(type, wild.pop());

    // Проверка: всё достижимо, даже если котелок, пост и дракошка заняты. Глухие выемки опушки зарастают.
    const shut = solid();
    const far = steps(tiles, start, shut);
    const cut = (p) => isFloor(p) && !shut.has(idx(p.x, p.y)) && far[idx(p.x, p.y)] < 0;
    for (const p of nibble) if (cut(p) && free(p)) tiles[idx(p.x, p.y)] = WALL;
    if (cells.some(cut)) return null;
    if (!objects.every((o) => !o.blocks || around(o).some((q) => far[idx(q.x, q.y)] >= 0))) return null;
    if (!objects.every((o) => !['crate', 'oil_barrel'].includes(o.type) || movable(o, shut))) return null;
    const fromPot = steps(tiles, pot, new Set([post, drake, ...objects.filter((o) => o.blocks)].map((p) => idx(p.x, p.y))));
    const way = (p) => fromPot[idx(p.x, p.y)];
    if (!exits.every((q) => way(q) >= WAY[0] && way(q) <= WAY[1])) return null;

    // Чья местность у конца троп: пол — по шагам от выхода, к лесу граница рваная; стены — у такого пола.
    const lands = new Array(W * H).fill(0);
    const reach = exits.map((q) => steps(tiles, q, new Set()));
    const deep = exits.map((q) => Math.max(LAND[0], Math.min(LAND[1], way(q) - CAMP_R - 1)));
    const near = (p) => reach.map((f, i) => ({ i, n: f[idx(p.x, p.y)] })).filter(({ i, n }) => n >= 0 && n < deep[i]).sort((a, b) => a.n - b.n)[0];
    for (const p of cells) if (isFloor(p) && !inCamp(p)) { const q = near(p); if (q && (q.n < deep[q.i] - 2 || rng.chance(0.55))) lands[idx(p.x, p.y)] = q.i + 1; }
    const floorLands = lands.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (tiles[idx(x, y)] === WALL) {
      const own = around({ x, y }).filter((q) => q.x >= 0 && q.y >= 0 && q.x < W && q.y < H).map((q) => floorLands[idx(q.x, q.y)]).filter(Boolean);
      if (own.length) lands[idx(x, y)] = own.sort((a, b) => own.filter((q) => q === b).length - own.filter((q) => q === a).length || a - b)[0];
    }
    const ground = new Array(W * H).fill(0);
    for (const p of cells) if (isFloor(p)) {
      const edge = around(p).some((q) => !isFloor(q));
      ground[idx(p.x, p.y)] = rng.chance(inCamp(p) ? (edge ? 0.4 : 0) : edge ? 0.85 : 0.35) ? 1 : 0;
    }
    return { tiles, ground, lands, start, gates, exits, finds, objects, zones: [{ id: 'camp', name: 'Лагерь', x: pot.x - CAMP_R, y: pot.y - CAMP_R, w: 2 * CAMP_R + 1, h: 2 * CAMP_R + 1 }], camp: { pot, post, drake, bushes: [] } };
  }
  const xy = (p) => ({ x: p.x, y: p.y });

  function build(rng) {
    let plan = null;
    for (let n = 0; n < MAX_ATTEMPTS && !plan; n++) plan = attempt(rng);
    if (!plan) throw new Error('Не удалось построить лагерь');
    const walls = []; // опушка: стены, под которыми пол
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) {
      if (plan.tiles[idx(x, y)] === WALL && plan.tiles[idx(x, y + 1)] === FLOOR) walls.push({ x, y, front: Content.WALLS.fronts[0].id, overlay: rng.chance(0.15) ? 'wall_roots' : null });
    }
    return {
      w: W, h: H, floor: 1, ...plan, goal: plan.camp.pot, enemies: [],
      stairs: null, exit: null, dragon: null, secret: null, boss: null, npc: null, rift: null, trace: null, loops: [], openings: [], walls,
      // Поляна с запиской — обычная комната: Reading кладёт на её стол записку о дракошке.
      rooms: [...plan.zones, ...plan.finds.filter((f) => f.kind === 'note').map((f) => ({ id: 'room', x: f.x - 1, y: f.y - 1, w: 3, h: 3 }))].map((z, id) => ({ x: z.x, y: z.y, w: z.w, h: z.h, id, role: z.id, theme: null, start: z.id === 'camp', camp: z.id === 'camp', medicine: false, rift: false, secret: false })),
      danger: { budget: 0, spent: 0, swarm: 0 }, goalDistance: 2,
    };
  }

  return { W, H, WAY, LAND, SIDES, build };
});
