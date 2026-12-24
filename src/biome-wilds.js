/* Мокрый луг, Обрывы и Грибная низина (docs/biomes.md): местность, раскладка эффектов, жильцы, тексты. Правила эффектов — src/zone-fx.js, показ — src/zone-view.js.
 * Договор описания — docs/biomes.md, раздел «Как подключить биом». Подключать после biomes.js, до places.js.
 *
 * Устройство общее: три ряда от входа вглубь, в каждом открытая поляна GLADE клеток шириной и боковая часть с рельефом места, стороны чередуются. На каждой поляне
 *   свой набор эффекта (числа Rules.CAMP.fx — на поляну), первая — у входа.
 * Луг: в боковых частях рощи, между частями живая изгородь с просветами. Обрывы: пропасти в две клетки, через них перешейки, у пропастей колонны — лягут мостом.
 * Низина: ходы в одну клетку между узлами, слизь и паутина. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./biomes.js'), require('./zone-fx.js'));
  else factory(root.Biomes, root.ZoneFx);
})(typeof self !== 'undefined' ? self : this, function (Biomes, ZoneFx) {
  'use strict';

  const { kit } = Biomes;
  const { R, FLOOR, WALL, CHASM, DIRS, DIRS8, dist, add, same } = kit;
  const F = R.CAMP.fx;
  const GLADE = 12;
  const GROUND = { grass: 1, puddle: 2, rock: 3, moss: 4 }; // map.ground: чем покрыт пол
  const KEEPERS = [['brute'], ['shieldbearer', 'skeleton_archer'], ['hookman', 'raider'], ['shieldbearer', 'shaman']];
  /* По силам герою 8–9 уровня (числа врагов ещё подняты, Rules.CAMP.foes). */
  const DWELLERS = {
    meadow: [['slime'], ['skeleton_archer'], ['rats', 'rats', 'rats', 'rats'], ['angler'], ['brute'], ['shieldbearer', 'skeleton_archer'], ['shaman', 'raider'], ['rats', 'rats', 'rats', 'raider']],
    cliffs: [['raider'], ['brute_seesaw'], ['hookman', 'skeleton_archer'], ['raider', 'skeleton_archer'], ['hookman', 'raider']],
    lowland: [['slime'], ['beetle', 'larva', 'larva', 'larva'], ['beetle'], ['beetle', 'larva', 'larva', 'larva', 'larva'], ['slime', 'larva', 'larva', 'larva'], ['beetle', 'slime']],
  };

  const within = (z, p) => p.x >= z.x && p.y >= z.y && p.x < z.x + z.w && p.y < z.y + z.h;
  /* Ряды снизу вверх: { glade, side, seam — столбцы между ними, y, h }; gap — толщина границ. У одного края остаётся лишний ряд стены: там место тайной нише реестра. */
  function rowsOf(rng, g, gap) {
    const all = g.h - 4 - 2 * gap;
    const deep = g.w - 5 - gap - GLADE;
    const west = rng.int(2, 3);
    const rows = [];
    let left = rng.chance(0.5);
    let y = g.h - 2;
    for (let i = 0; i < 3; i++) {
      const h = Math.floor(all / 3) + (i < all % 3 ? 1 : 0);
      y -= h;
      const at = (x, w) => ({ x, y, w, h });
      rows.push(left ? { glade: at(west, GLADE), seam: at(west + GLADE, gap), side: at(west + GLADE + gap, deep), y, h } : { side: at(west, deep), seam: at(west + deep, gap), glade: at(west + deep + gap, GLADE), y, h });
      y -= gap;
      left = !left;
    }
    return rows;
  }
  const rounded = (g, z, cut) => g.cells(z).filter((p) => Math.min(p.x - z.x, z.x + z.w - 1 - p.x) + Math.min(p.y - z.y, z.y + z.h - 1 - p.y) >= cut);
  const dug = (g, cells) => { for (const p of cells) g.tiles[g.at(p)] = CHASM; };

  // ---------- местность ----------

  /* Луг: рощи в боковых частях, изгородь с просветами. */
  function meadowLand(rng, g) {
    const rows = rowsOf(rng, g, 1);
    for (const q of rows) {
      q.room = g.room(q.glade.x, q.y, GLADE, q.h, { cut: 2 });
      const s = q.side;
      g.floor(rounded(g, s, 2));
      for (const v of [rng.int(1, 2), q.h - rng.int(3, 4)]) g.floor([0, 1].map((k) => ({ x: q.seam.x, y: q.y + v + k })));
      for (let v = 2 + rng.int(0, 1); v < q.h - 1; v += 3) for (let u = rng.int(0, 2); u < s.w; u += 3 + rng.int(0, 1)) {
        g.wall({ x: s.x + u, y: q.y + v });
        if (rng.chance(0.5)) g.wall({ x: s.x + Math.min(s.w - 1, u + (rng.chance(0.5) ? 1 : 0)), y: q.y + v });
      }
    }
    for (const q of rows.slice(0, 2)) for (const x of [rng.int(4, 8), rng.int(g.w - 11, g.w - 7)]) g.floor([0, 1, 2].map((k) => ({ x: x + k, y: q.y - 1 })));
    return rows;
  }
  /* Обрывы: всё, что не земля, — провал в две клетки и шире. */
  function cliffsLand(rng, g) {
    const rows = rowsOf(rng, g, 2);
    for (const q of rows) {
      const s = q.side;
      const out = q.seam.x > s.x ? s.x : s.x + s.w - 1; // дальний от поляны край
      const near = q.seam.x > s.x ? -1 : 1;
      q.room = g.room(q.glade.x, q.y, GLADE, q.h);
      dug(g, g.floors(q.glade).filter((p) => !rounded(g, q.glade, 2).some((c) => same(c, p)))); // срезанные углы — провал
      g.floor(g.cells(s));
      for (const p of g.cells(q.seam)) if (p.y - q.y < 2 || p.y - q.y >= q.h - 3) g.floor(p); else dug(g, [p]);
      const v = q.y + 3 + (q.h > 8 ? rng.int(0, 1) : 0);
      const neck = rng.chance(0.5) ? s.x + rng.int(1, 2) : s.x + s.w - 1 - rng.int(1, 2);
      dug(g, g.cells({ x: s.x, y: v, w: s.w, h: 2 }).filter((p) => p.x !== neck));
      q.column = { x: rng.pick([1, 2, 3].map((k) => out - near * k).filter((x) => x !== neck)), y: rng.chance(0.5) ? v - 1 : v + 2 };
    }
    for (const q of rows.slice(0, 2)) { // между рядами: перешеек в клетку и земляной мост в три
      const [thin, wide] = rng.shuffle([rng.int(4, 8), rng.int(g.w - 10, g.w - 6)]);
      for (const p of g.cells({ x: 2, y: q.y - 2, w: g.w - 4, h: 2 })) if (p.x === thin || Math.abs(p.x - wide) <= 1) g.floor(p); else dug(g, [p]);
    }
    return rows;
  }
  /* Низина: ходы в одну клетку между узлами, кое-где пошире. */
  function lowlandLand(rng, g) {
    const rows = rowsOf(rng, g, 1);
    const line = (a, b) => {
      for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) g.floor({ x, y: a.y });
      for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) g.floor({ x: b.x, y });
    };
    for (const q of rows) {
      const s = q.side;
      q.room = g.room(q.glade.x, q.y, GLADE, q.h, { cut: 2 });
      const cols = s.w > 9 ? [0, Math.floor((s.w - 1) / 2), s.w - 1] : [0, s.w - 1];
      const nodes = cols.flatMap((u, i) => [0, Math.floor((q.h - 1) / 2), q.h - 1].map((v, j) => ({ x: s.x + u, y: q.y + v, i, j })));
      const ways = nodes.flatMap((a) => nodes.filter((b) => (b.i === a.i + 1 && b.j === a.j) || (b.i === a.i && b.j === a.j + 1)).map((b) => [a, b]));
      const group = new Map(nodes.map((n, k) => [n, k]));
      let spare = 1;
      for (const [a, b] of rng.shuffle(ways)) {
        const [from, to] = [group.get(a), group.get(b)];
        if (from !== to) { for (const n of nodes) if (group.get(n) === from) group.set(n, to); } else if (spare-- <= 0) continue;
        line(a, b);
      }
      for (const n of rng.shuffle(nodes).slice(0, 3)) g.floor([[1, 0], [0, 1], [1, 1]].map(([dx, dy]) => add(n, dx, dy)).filter((p) => within(s, p)));
      const door = q.seam.x > s.x ? s.x + s.w - 1 : s.x;
      const into = q.seam.x > s.x ? 3 : -3;
      for (const j of rng.shuffle([0, 1, 2]).slice(0, 2)) { const n = nodes.find((p) => p.x === door && p.j === j); line(n, { x: n.x + into, y: n.y }); }
    }
    rows.slice(0, 2).forEach((q, i) => { for (const x of [rng.int(5, 8), rng.int(g.w - 9, g.w - 6)]) line({ x, y: q.y + 2 }, { x, y: rows[i + 1].y + rows[i + 1].h - 3 }); });
    return rows;
  }

  // ---------- раскладка эффектов ----------

  /* Клетки поляны z под эффект; own — уже занятые эффектами по всей локации. */
  function layer(rng, g) {
    const own = [];
    const spare = (z, p, gap = 1) => within(z, p) && g.free(p) && dist(p, g.start) >= 3 && own.every((q) => dist(q, p) >= gap);
    const grab = (cells) => { g.take(cells); own.push(...cells); };
    const some = (z) => ({ x: rng.int(z.x, z.x + z.w - 1), y: rng.int(z.y, z.y + z.h - 1) });
    const block = (p) => g.block([p]) && !!own.push(p);
    const dig = (cells) => g.chasm(cells) && !!own.push(...cells);
    /* До n раз найти место: make(p) ставит и отвечает, вышло ли. */
    const plant = (z, n, make) => { let k = 0; for (let i = 0; i < 200 && k < n; i++) if (make(some(z))) k++; return k; };
    return { rng, g, spare, grab, block, dig, plant };
  }
  /* Вокруг кочки открыты все восемь клеток: подойти, толкнуть и сесть можно с любой стороны. */
  const airy = (g, p) => { const near = g.around(p); return near.length === 8 && near.every(g.free); };
  function layMeadow({ rng, g, spare, block, dig, plant }, rows) {
    const toads = [];
    const mounds = [];
    const mound = (z, gap, fits = () => true) => (p) => spare(z, p, 2) && airy(g, p) && fits(p) && mounds.every((q) => dist(q, p) >= gap) && block(p) && !!mounds.push({ ...p, up: 0 }) && (g.take(g.around(p)), true);
    for (const [i, { glade: z }] of rows.entries()) {
      plant(z, F.bubbles.ponds, (p) => { const pond = g.box(p, 2); return pond.every((c) => spare(z, c, 3)) && dig(pond); });
      let left = F.choir.toads;
      for (const gap of [5, 4, 3]) left -= plant(z, left, (p) => spare(z, p, 2) && dist(p, g.start) >= 4 && toads.every((t) => dist(t, p) >= gap) && block(p) && !!toads.push({ ...p, mute: -1 }));
      if (left === F.choir.toads) return null;
      const first = i ? 0 : plant(z, 1, mound(z, 1, (p) => dist(p, g.start) <= 4)); // первый пузырь — у входа
      if (first + plant(z, F.bubbles.mounds - first, mound(z, 3)) < 2) return null;
    }
    return { toads, mounds, fly: [], next: 1 };
  }
  const endOf = (p, side, j = 0) => ({ x: p.x + p.vx * side + p.vy * j, y: p.y + p.vy * side + p.vx * j });
  function layCliffs({ rng, g, spare, grab, block, dig, plant }, rows) {
    const plates = [];
    const vanes = [];
    for (const [i, { glade: z }] of rows.entries()) {
      const pits = i % 2 ? [3, 4] : [2, 3]; // у первой враг падает в провал, у второй перелетает
      const made = plant(z, F.seesaw.plates, (c) => {
        const [vx, vy] = rng.pick(DIRS);
        const p = { ...c, vx, vy, up: 0, shake: null };
        const slab = g.box(add(p, -1, -1), 3);
        const pit = pits.flatMap((n) => [-1, 0, 1].map((j) => endOf(p, n, j)));
        if (![...slab, ...pit].every((q) => spare(z, q, 2)) || !spare(z, endOf(p, 5), 1) || !dig(pit)) return false;
        grab(slab);
        return !!plates.push(p);
      });
      const vane = plant(z, F.vane.count, (p) => spare(z, p, 2) && block(p) && !!vanes.push(p));
      if (!vane || (!i && !made)) return null;
      plant(z, F.vane.cracks, (p) => {
        const len = rng.int(2, 3);
        const crack = rng.chance(0.5) ? g.box(p, len, 1) : g.box(p, 1, len);
        return crack.every((c) => spare(z, c, 2)) && dig(crack);
      });
      plant(z, F.vane.crates, (p) => { if (!spare(z, p, 2) || !g.put('crate', p)) return false; grab([p]); return true; });
    }
    return plates.length < 2 ? null : { vanes, plates, wind: { d: rng.int(0, 3), turned: -1 } };
  }
  function layLowland({ rng, g, spare, grab, dig, plant }, rows) {
    const caps = [];
    for (const [i, { glade: z }] of rows.entries()) {
      let left = F.caps.count;
      const pair = (a, dx, dy) => {
        const b = add(a, dx, dy, F.caps.len);
        if (left < 2 || !spare(z, a, 2) || !spare(z, b, 2)) return false;
        grab([a, b]);
        caps.push({ ...a, up: 0 }, { ...b, up: 0 });
        left -= 2;
        return true;
      };
      const mid = { x: z.x + (z.w >> 1), y: z.y + (z.h >> 1) };
      if (!i) for (const p of rng.shuffle(g.box(add(mid, -2, -2), 5))) if (pair(p, Math.sign(Math.round((g.start.x - mid.x) / 4)), Math.sign(Math.round((g.start.y - mid.y) / 4)))) break; // пара к выходу
      for (let n = 0; n < 200 && left > 1; n++) pair(rng.pick(g.cells(z)), ...rng.pick(DIRS8));
      const own = caps.filter((c) => within(z, c));
      if (own.length < 4) return null;
      let pits = 0;
      for (let n = 0; n < 200 && pits < F.caps.pits; n++) { // ямы — там, куда добрасывает шляпка
        const pit = g.box(add(rng.pick(own), ...rng.pick(DIRS8), F.caps.len), rng.int(1, 2), rng.int(1, 2));
        if (pit.every((q) => spare(z, q, 1) && caps.every((k) => dist(k, q) >= 2)) && dig(pit)) pits++;
      }
    }
    return { caps };
  }

  // ---------- постройка ----------

  const LAND = {
    meadow: { land: meadowLand, lay: layMeadow, junk: ['mushrooms'], cover: 'grass' },
    cliffs: { land: cliffsLand, lay: layCliffs, junk: ['rubble', 'rubble', 'bones'], cover: 'rock' },
    lowland: { land: lowlandLand, lay: layLowland, junk: ['mushrooms'], cover: 'moss' },
  };
  /* Первая встреча на поляне у входа: один Удильщик, лучше у жабы; один Громила у качелей и крыса, которую он подбросит. */
  function greet(g, id, { glade, side }) {
    const { toads, plates } = g.things;
    const own = [...g.cells(glade), ...g.cells(side)];
    if (id === 'meadow') return [own.filter((p) => within(glade, p) && toads.some((t) => dist(t, p) <= 3)), own].some((cells) => g.foes(['angler'], cells, false));
    const near = plates.filter((p) => within(glade, p));
    return g.foes(['brute_seesaw', 'rats'], own.filter((q) => near.some((p) => dist(p, q) <= 4)), false);
  }
  function build(id, rng) {
    const { land, lay, junk, cover } = LAND[id];
    const g = kit.ground(rng, { w: rng.int(26, 28), h: rng.int(32, 34) });
    const rows = land(rng, g);
    if (!g.gate(rows[0].room)) return null;
    for (const q of rows) if (q.column && g.free(q.column)) g.put('column', q.column);
    const kitOf = layer(rng, g);
    const things = lay(kitOf, rows);
    if (!things) return null;
    g.things = things;
    const { herb } = R.CAMP.biomes[id];
    const far = g.steps();
    const sides = rows.flatMap((q) => g.floors(q.side));
    for (let n = 0; n < 2; n++) g.bush(g.spot((p) => far.get(g.at(p)) >= 9 && g.bushes.every((b) => dist(b, p) >= 7), sides), herb); // по кусту в боковых частях
    if (id === 'lowland') for (const q of rows.slice(1)) if (!g.foes(new Array(F.spore.count).fill('sporeling'), g.cells(q.glade), false)) return null;
    if (id !== 'lowland' && !greet(g, id, rows[0])) return null;
    if (!g.dress({ herb, dwellers: DWELLERS[id], groups: id === 'lowland' ? 3 : 2, keepers: KEEPERS, junk })) return null;
    if (id === 'meadow') for (const b of g.bushes) for (const p of rng.shuffle(g.around(b, 2))) if (g.free(p) && airy(g, p) && things.mounds.every((q) => dist(q, p) >= 3) && g.block(p)) { things.mounds.push({ ...p, up: 0 }); break; }
    if (id === 'lowland') {
      const strew = (type, n, cells) => { for (; n > 0; n--) { const p = g.spot(() => true, cells); if (p) g.put(type, p); } };
      strew('mushrooms', rng.int(9, 13), sides);
      strew('mushrooms', rng.int(5, 7), g.cells());
      strew('web_floor', rng.int(6, 9), sides);
      for (let n = rng.int(8, 11); n > 0; n--) { const p = g.spot((q) => dist(q, g.start) > 2); if (p) { g.goo.push(p); g.take(p); } }
    }
    const wet = id === 'meadow' ? rng.shuffle(g.floors()).slice(0, 9) : []; // лужи: пятнами
    for (const p of g.cells()) g.ground[g.at(p)] = wet.some((q) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) <= 1) ? GROUND.puddle : GROUND[cover];
    return g.done();
  }

  // ---------- описания ----------

  const { ride, leap, stomp, vault, sack, bounce } = ZoneFx.ACTIONS;
  const OWN = {
    meadow: {
      ACTIONS: { ride }, texts: { enter: 'Трава по колено, под ней вода' },
      view: { wall: 'forest', edge: '#4f7d4a', floor: 'grass', art: ['puddle', 'flowers', 'reeds', 'toad', 'toad_awake', 'toad_mute', 'mound', 'bubble', 'bubble_big'] },
    },
    cliffs: {
      ACTIONS: { leap, stomp, vault, sack }, texts: { enter: 'Ветер толкает к краю' },
      view: { wall: 'crag', edge: '#a89a84', floor: 'rock', art: ['stones', 'vane_n', 'vane_e', 'vane_s', 'vane_w', 'plate_h', 'plate_v', 'sack'] },
    },
    lowland: {
      ACTIONS: { bounce }, texts: { enter: 'Темно, и шляпки грибов дышат' },
      view: { wall: 'mire', edge: '#3f8f9c', floor: 'moss', art: ['glowcaps', 'cap', 'cap_flat', 'sporeling'] },
    },
  };
  for (const [id, own] of Object.entries(OWN)) {
    Biomes.register(id, { ...ZoneFx.hooks, ...own, build: (rng) => build(id, rng), init: (state) => state.map.things, view: { ...own.view, zone: true } }); // zone: рисует zone-view.js, а не общий показ
  }
  return { GROUND };
});
