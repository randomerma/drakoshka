/* Каменоломня (docs/biomes.md): вагонетка на рельсах между залами, стрелка, ладонь каменного великана. Правила, слова и показ биома — всё здесь.
 * Договор описания — docs/biomes.md, раздел «Как подключить биом». Подключать после biomes.js, до places.js.
 *
 * КАРТА. Два пути буквой «Т». Первый: вход → левый или правый зал; второй: зал сундука → те же два зала. Пересадка: доехал первым путём, два шага, сел
 *   на второй. Рельсы неизменны и лежат в map.things: lines [{ stem, routes: [влево, вправо], fork, lever }], palms [{ x, y }]. Маршрут — клетки подряд
 *   от конца у стрелки (stem) до дальнего конца; fork — номер клетки развилки. routes[0] уходит на экране влево, routes[1] — вправо.
 * СОСТОЯНИЕ (state.camp.fx.quarry): sw [0 | 1] — куда смотрит стрелка каждого пути;
 *   carts [{ x, y, at, back, go, cool, calm }] — по одной на путь: at — у какого конца стоит (-1 — у стрелки, 0, 1 — дальние);
 *     back — встала посреди пути: клетки, по которым вернётся к концу at; go — в конце какого хода поедет сама; cool — до какого хода не трогается; calm — до какого хода её не тронут враги;
 *   palms [{ x, y, clench, open, calm }] — в конце какого хода сожмётся и разожмётся.
 * ПРАВИЛА. Сама по себе вагонетка не ездит. Толкнул вплотную — едет сразу; стрела или враг сбивают тормоз — поедет в конце следующего хода. Весь путь — за один ход.
 *   Кто на рельсах — 5к8 (Ловкость 13 — половина), упал и отлетел вбок; некуда отлететь — вагонетка встала. Бодрый громила ловит её (Сила 16) и отправляет назад.
 *   Пустая через BACK ходов один раз возвращается сама. С седоком остаётся там, куда приехала.
 *   Ладонь: удар — сожмётся через 2 хода, проехала вагонетка — через 3: 6к8 всем внутри (Сила или Ловкость 13 — половина), потом выбрасывает к запястью.
 *   Кулак HOLD ходов — преграда, рельсы под ним закрыты. Вагонетка и ладонь вместе ранят одного не чаще раза за ход. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./biomes.js'));
  else factory(root.Biomes);
})(typeof self !== 'undefined' ? self : this, function (Biomes) {
  'use strict';

  const { kit } = Biomes;
  const { same, dist, cell } = kit;
  const CART = [5, 8, 0];
  const FIST = [6, 8, 0];
  const DC = 13;
  const CATCH = 16;   // громила ловит вагонетку
  const BACK = 4;     // пустая возвращается
  const COOL = 2;     // после поездки
  const HOLD = 4;     // сколько стоит кулак
  const SHOT = 6;     // с такого расстояния стрела сбивает тормоз, переводит стрелку, будит ладонь
  const CALM = 8;     // не чаще враги трогают одно и то же
  const FRAGILE = new Set(['crate', 'urn', 'oil_barrel', 'web_cocoon']);

  // ---------- карта ----------

  const DWELLERS = [['brute'], ['hookman'], ['skeleton_archer', 'skeleton_archer'], ['hookman', 'skeleton_archer']];
  const KEEPERS = [['brute'], ['hookman', 'skeleton_archer']];
  /* Клетки ломаной по прямым отрезкам, концы включены. */
  function walk(...pts) {
    const out = [pts[0]];
    for (const to of pts.slice(1)) for (let p = out[out.length - 1]; !same(p, to);) {
      p = { x: p.x + Math.sign(to.x - p.x), y: p.y + Math.sign(to.y - p.y) };
      out.push(p);
    }
    return out;
  }

  /* Одна попытка; null — не сошлось, реестр зовёт снова. Чертёж один, разнообразие — отражение, сдвиги путей, жильцы и находки. */
  function build(rng) {
    const [w, h] = [28, 34];
    const g = kit.ground(rng, { w, h });
    const mx = rng.chance(0.5); // вход всегда внизу: первая развилка видна над героем, а не под кнопками
    const P = (x, y) => ({ x: mx ? w - 1 - x : x, y });
    const area = (x, y, x2, y2) => { const [a, b] = [P(x, y), P(x2, y2)]; return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: x2 - x + 1, h: y2 - y + 1 }; };
    const room = (...at) => { const r = area(...at); return g.room(r.x, r.y, r.w, r.h, { cut: rng.int(1, 2) }); };
    const way = (x, y, x2, y2) => { const r = area(Math.min(x, x2) - 1, Math.min(y, y2) - 1, Math.max(x, x2) + 1, Math.max(y, y2) + 1); g.floor(g.box(r, r.w, r.h)); };

    const cx = rng.int(13, 14);
    const [near, over, right, side] = [rng.int(3, 4), rng.int(7, 8), rng.int(20, 21), 24]; // где пути входят в залы
    const entry = room(cx - 4, 25, cx + 4, 31);
    const vault = room(cx - 4, 2, cx + 4, 8);
    const change = room(2, 11, 9, 22);                              // пересадка
    const hand = room(18, 11, 25, 22);                              // рельсы через ладонь
    room(11, 12, 16, 20);                                           // пешая дорога через вторую ладонь
    way(cx, 20, cx, 26);
    way(cx, 7, cx, 13);
    for (const [x, x2] of [[8, 12], [15, 19]]) { const y = rng.int(14, 18); way(x, y, x2, y); }
    const lines = [
      { stem: [cx, 30], routes: [walk({ x: cx, y: 30 }, { x: cx, y: 27 }, { x: near, y: 27 }, { x: near, y: 19 }), walk({ x: cx, y: 30 }, { x: cx, y: 27 }, { x: right, y: 27 }, { x: right, y: 15 })] },
      { stem: [cx, 3], routes: [walk({ x: cx, y: 3 }, { x: cx, y: 6 }, { x: over, y: 6 }, { x: over, y: 14 }), walk({ x: cx, y: 3 }, { x: cx, y: 6 }, { x: side, y: 6 }, { x: side, y: 13 })] },
    ].map(({ stem, routes }) => {
      for (const p of routes.flat()) way(p.x, p.y, p.x, p.y);
      const own = routes.map((r) => r.map((p) => P(p.x, p.y)));
      return { stem: P(...stem), routes: mx ? own.reverse() : own, fork: 3, lever: P(stem[0] + (rng.chance(0.5) ? 2 : -2), stem[1]) };
    });
    const palms = [P(right, 18), P(cx, 16)];
    const rails = lines.flatMap((l) => l.routes.flat());
    const byRail = (p, n) => rails.some((q) => dist(p, q) <= n);

    if (!g.gate(entry) || dist(g.exit, lines[0].stem) < 3 || byRail(g.start, 0)) return null;
    if (!lines.every((l) => g.block(l.lever))) return null;
    // Первый урок: на одной ветке спит враг, стрелка смотрит на другую, а там ящик.
    const prey = rng.int(0, 1);
    const spots = (l, k, from, to) => l.routes[k].slice(l.fork + from, l.fork + to);
    if (!g.foes(['hookman'], spots(lines[0], prey, 5, 13), true)) return null;
    for (const p of spots(lines[0], 1 - prey, 4, 6)) if (g.put('crate', p)) break;
    const groups = rng.shuffle(DWELLERS);
    if (!g.foes(groups[0], g.box({ x: palms[1].x - 1, y: palms[1].y - 1 }, 3))) return null;
    // Ни мебели, ни находок на рельсах, рядом с ними и вокруг ладоней: вагонетка и кулак прохода не запрут.
    for (const p of rails) g.take([p, ...g.around(p)]);
    for (const p of palms) g.take([p, ...g.around(p, 2)]);

    const cells = (r) => g.floors(r);
    const bare = (p) => g.around(p).filter(g.isFloor).length >= 5;
    for (const r of [hand, change, vault]) if (!g.bush(g.spot((p) => bare(p) && dist(p, g.start) > 8, cells(r)), 'iron')) return null;
    if (!g.find('chest', cells(vault), { keepers: rng.pick(KEEPERS) })) return null;
    if (!g.find(rng.pick(['cart', 'rest']), cells(rng.pick([change, hand])))) return null;
    if (!g.foes(groups[1], cells(hand))) return null;
    for (let i = rng.int(2, 4); i > 0; i--) { const p = g.spot((q) => g.around(q).every(g.isFloor)); if (p) g.put(rng.pick(['rubble', 'bones', 'crate']), p); }
    g.things = { lines, palms, first: 1 - prey, home: mx ? 1 : 0 };
    return g.done();
  }
  function init(state, rng) {
    const { lines, palms, first, home } = state.map.things; // второй путь ждёт героя на пересадке
    const cart = (p, at) => ({ x: p.x, y: p.y, at, back: null, go: null, cool: 0, calm: 0 });
    return {
      sw: [first, rng.int(0, 1)],
      carts: [cart(lines[0].stem, -1), cart(lines[1].routes[home][lines[1].routes[home].length - 1], home)],
      palms: palms.map((p) => ({ x: p.x, y: p.y, clench: null, open: null, calm: 0 })),
    };
  }

  // ---------- где что ----------

  const linesOf = (s) => s.map.things.lines;
  const inPalm = (p, q) => dist(p, q) <= 1;
  const fisted = (d, q) => d.palms.some((p) => p.open !== null && inPalm(p, q));
  /* Весь путь вагонетки i, первая клетка — где стоит; sw — будто стрелка смотрит туда. */
  function routeOf(s, i, sw = Biomes.data(s).sw[i]) {
    const c = Biomes.data(s).carts[i];
    const { routes } = linesOf(s)[i];
    return c.back || (c.at < 0 ? routes[sw] : routes[c.at].slice().reverse());
  }
  /* Докуда доедет, если никто не остановит: до конца или до кулака. */
  function reach(s, i, sw) {
    const d = Biomes.data(s);
    const r = routeOf(s, i, sw);
    const n = r.findIndex((q) => fisted(d, q));
    return n < 0 ? r : r.slice(0, Math.max(1, n));
  }
  const crosses = (cells, p) => cells.some((q, k) => k > 0 && same(q, p));
  const palmCells = (p) => { const out = []; for (let y = p.y - 1; y <= p.y + 1; y++) for (let x = p.x - 1; x <= p.x + 1; x++) out.push({ x, y }); return out; };
  const turns = (s, at) => at - s.turn + 1; // 1 — в конце этого действия

  function clear(w, p) { const o = w.obj[cell(p)]; if (o && o.zone) w.obj[cell(p)] = null; }
  function index(w) {
    const d = kit.data(w);
    if (!d) return;
    linesOf(w.s).forEach((l) => kit.prop(w, { type: 'quarry_lever', ...l.lever }));
    for (const p of d.palms) if (p.open !== null) kit.prop(w, { type: 'quarry_fist', x: p.x, y: p.y, size: 3, opaque: true });
    for (const c of d.carts) kit.prop(w, { type: 'quarry_cart', x: c.x, y: c.y });
  }

  // ---------- вагонетка ----------

  /* Кто на пути: удар и в сторону. 'caught' — поймал, 'jam' — отлететь некуда, '' — путь свободен. */
  function ram(w, who, q, from) {
    if (who.type === 'brute' && who.mode !== 'sleep' && !who.prone && !who.staggered && w.check(who.id, who.id, 'save', w.statsOf(who).str, CATCH, { check: 'zone_str' })) return 'caught';
    if (kit.once(w, 'quarry', who) && !kit.wham(w, who, CART, 'quarry_cart', { kind: 'dex', dc: DC })) kit.topple(w, who);
    if (w.s.over || who.hp <= 0 || !same(who, q)) return '';
    const [dx, dy] = [q.x - from.x, q.y - from.y];
    const sides = [kit.add(q, dy, dx), kit.add(q, -dy, -dx)];
    if (w.s.turn % 2) sides.reverse();
    const to = sides.find((p) => kit.free(w, p));
    if (!to) return 'jam';
    kit.put(w, who, to, 'quarry');
    return '';
  }
  /* Вагонетка i едет сейчас. rider — в ней герой; auto — поехала сама, без толчка героя. */
  function run(w, i, { rider = false, auto = false } = {}) {
    const { s } = w;
    const { hero } = s;
    const d = kit.data(w);
    const c = d.carts[i];
    const path = routeOf(s, i);
    const target = c.back ? c.at : c.at < 0 ? d.sw[i] : -1;
    let k = 0;
    let why = 'end';
    let by = null;
    let part = [path[0]];
    const flush = () => {
      if (part.length < 2) return;
      w.emit({ kind: 'quarry_roll', id: i, path: part, rider });
      if (rider) w.emit({ kind: 'move', who: 'hero', from: part[0], to: part[part.length - 1], how: 'walk' });
      part = [part[part.length - 1]];
    };
    if (rider) {
      const from = kit.xy(hero);
      w.place(hero, path[0]);
      w.emit({ kind: 'move', who: 'hero', from, to: path[0], how: 'walk' });
    }
    while (k < path.length - 1 && !s.over) {
      const q = path[k + 1];
      if (fisted(d, q)) { why = 'fist'; break; }
      const o = w.obj[cell(q)];
      if (o && o.blocks) {
        if (!FRAGILE.has(o.type)) { why = 'jam'; break; }
        flush();
        if (o.type === 'oil_barrel') { w.removeObject(o); w.spill(o, q); } else w.smashObject(o);
      }
      const who = kit.living(w, cell(q));
      if (who) {
        flush();
        const end = ram(w, who, q, path[k]);
        if (end === 'caught') by = who.id;
        if (end) { why = end; break; }
        if (s.over) break;
      }
      if (w.who[cell(q)]) { why = 'jam'; break; }
      clear(w, c);
      Object.assign(c, kit.xy(q));
      kit.prop(w, { type: 'quarry_cart', ...q });
      k++;
      part.push(q);
      if (rider) { w.place(hero, q); if (part.length > 2) flush(); }
      for (const p of d.palms) if (p.open === null && inPalm(p, q) && (p.clench === null || p.clench > s.turn + 3)) rouse(w, p, 3);
    }
    flush();
    const arrived = k === path.length - 1;
    if (arrived) Object.assign(c, { at: target, back: null });
    else if (c.back || (auto && k)) Object.assign(c, { at: target, back: path.slice(k) }); // сама доедет, куда ехала
    else if (k) c.back = path.slice(0, k + 1).reverse();
    c.go = arrived ? (rider || auto ? null : s.turn + BACK) : c.back || auto ? s.turn + (why === 'caught' && !auto ? 1 : BACK) : null;
    c.cool = s.turn + (rider ? COOL + 1 : 0);
    w.emit({ kind: 'quarry_stop', id: i, x: c.x, y: c.y, why, by, rider });
    if (!rider || s.over) return;
    const to = kit.berth(w, kit.xy(c));
    if (to) kit.put(w, hero, to, 'walk');
  }
  function brake(w, i, who) {
    const c = kit.data(w).carts[i];
    c.go = w.s.turn + 1;
    w.emit({ kind: 'quarry_brake', id: i, x: c.x, y: c.y, by: who });
  }

  // ---------- ладонь ----------

  function rouse(w, p, n, who = null) {
    p.clench = p.clench === null ? w.s.turn + n : Math.min(p.clench, w.s.turn + n);
    w.emit({ kind: 'quarry_wake', x: p.x, y: p.y, in: p.clench - w.s.turn, by: who });
  }
  function clench(w, p) {
    const inside = kit.beings(w).filter((b) => inPalm(p, b));
    p.clench = null;
    p.open = w.s.turn + HOLD;
    w.emit({ kind: 'quarry_fist', x: p.x, y: p.y, n: inside.length });
    for (const q of palmCells(p)) { const o = w.obj[cell(q)]; if (o && FRAGILE.has(o.type)) { if (o.type === 'oil_barrel') { w.removeObject(o); w.spill(o, q); } else w.smashObject(o); } }
    for (const b of inside) {
      if (w.s.over) return;
      const { str, dex } = kit.isHero(w, b) ? {} : w.statsOf(b);
      if (kit.once(w, 'quarry', b) && !kit.wham(w, b, FIST, 'quarry_palm', { kind: kit.isHero(w, b) ? 'best' : str >= dex ? 'str' : 'dex', dc: DC })) kit.topple(w, b);
    }
    if (w.s.over) return;
    const shut = () => { kit.prop(w, { type: 'quarry_fist', x: p.x, y: p.y, size: 3, opaque: true }); w.fov = null; };
    shut(); // пустые клетки уже закрыты: выбросит наружу
    for (const b of inside) {
      if (b.hp <= 0 || w.s.over || !inPalm(p, b)) continue;
      const to = kit.berth(w, { x: p.x, y: p.y + 2 });
      if (to) kit.put(w, b, to, 'quarry');
      shut();
    }
  }

  // ---------- порядок хода ----------

  function before(w) {
    const d = kit.data(w);
    d.carts.forEach((c, i) => { if (!w.s.over && c.go !== null && c.go <= w.s.turn) run(w, i, { auto: true }); });
    for (const p of d.palms) if (!w.s.over && p.clench !== null && p.clench <= w.s.turn) clench(w, p);
  }
  function after(w) {
    const d = kit.data(w);
    for (const p of d.palms) {
      if (p.open === null || p.open > w.s.turn) continue;
      p.open = null;
      for (const q of palmCells(p)) clear(w, q);
      for (const c of d.carts) if (inPalm(p, c)) kit.prop(w, { type: 'quarry_cart', x: c.x, y: c.y });
      w.fov = null;
      w.emit({ kind: 'quarry_open', x: p.x, y: p.y });
    }
  }
  /* Без героя всё встаёт на места: ладони раскрыты, вагонетки у концов пути. */
  function wake(w) {
    const d = kit.data(w);
    for (const p of d.palms) { if (p.open !== null) for (const q of palmCells(p)) clear(w, q); p.clench = p.open = null; }
    d.carts.forEach((c) => {
      c.go = null;
      if (!c.back) return;
      const home = c.back[c.back.length - 1];
      if (w.who[cell(home)] || w.solid(cell(home))) return; // занято: стоит, где встала, толкнуть можно и отсюда
      clear(w, c);
      Object.assign(c, kit.xy(home), { back: null });
    });
    w.fov = null;
    index(w);
  }

  // ---------- враги ----------

  const SHOOTS = new Set(['skeleton_archer']);
  const canUse = (w, e, p) => kit.near(w, e, p) || (SHOOTS.has(e.type) && dist(e, p) <= SHOT && w.heroSees(cell(p)));
  /* Герой на рельсах — отпустит тормоз, на ладони — разбудит её. Удар придёт не раньше, чем через ход героя. */
  function turn(w, e) {
    const { s } = w;
    const { hero } = s;
    if (e.mode !== 'chase' || e.telegraph || e.open || e.staggered || e.prone || dist(e, hero) <= 1 || !w.heroSees(cell(e)) || !kit.steady(w)) return false;
    const d = kit.data(w);
    for (const p of d.palms) {
      if (p.clench !== null || p.open !== null || p.calm > s.turn || !inPalm(p, hero) || inPalm(p, e) || !palmCells(p).some((q) => canUse(w, e, q))) continue;
      if (!kit.AI.escapable(w, palmCells(p), 2)) continue;
      p.calm = s.turn + CALM;
      rouse(w, p, 2, e.id);
      return true;
    }
    for (let i = 0; i < d.carts.length; i++) {
      const c = d.carts[i];
      if (c.go !== null || Math.max(c.calm, c.cool) > s.turn || !canUse(w, e, c)) continue;
      const cells = reach(s, i);
      if (!crosses(cells, hero) || !kit.AI.escapable(w, cells, 1)) continue;
      c.calm = s.turn + CALM;
      brake(w, i, e.id);
      return true;
    }
    return false;
  }
  /* Стрелки смотрят под ноги: туда, где сейчас ударит, не ступят. Остальные бегут напролом. */
  function shuns(w, e) {
    if (!SHOOTS.has(e.type)) return null;
    if (w.quarryBad === undefined || w.quarryFor !== w.events.length) {
      const d = kit.data(w);
      const bad = new Set();
      d.carts.forEach((c, i) => { if (c.go !== null && c.go <= w.s.turn + 1) for (const q of reach(w.s, i)) bad.add(cell(q)); });
      for (const p of d.palms) if (p.clench !== null && p.clench <= w.s.turn + 1) for (const q of palmCells(p)) bad.add(cell(q));
      w.quarryBad = bad;
      w.quarryFor = w.events.length;
    }
    const bad = w.quarryBad;
    return bad.size ? (c) => bad.has(c) : null;
  }

  // ---------- действия героя ----------

  const by = (w, p) => kit.near(w, p, w.s.hero);
  /* Почему до p не достать рукой или стрелой; '' — достанет. */
  function far(w, p) {
    const { hero } = w.s;
    if (by(w, p)) return '';
    if (hero.kind !== 'bow' || dist(p, hero) < 2) return 'not_adjacent';
    return dist(p, hero) > SHOT ? 'out_of_range' : w.heroSees(cell(p)) ? '' : 'no_sight';
  }
  const swing = (w, a) => { w.emit({ kind: 'attack', who: 'hero', target: null, style: by(w, a) ? 'melee' : 'shoot', from: kit.xy(w.s.hero), to: kit.xy(a) }); w.fought = true; };
  /* Почему вагонетку i сейчас не пустить. */
  function stuck(w, i, ride) {
    const { s } = w;
    const c = kit.data(w).carts[i];
    if (c.cool > s.turn) return 'quarry_hot';
    const cells = reach(s, i);
    if (cells.length < (ride ? 3 : 2)) return 'quarry_shut';
    if (ride) return kit.steady(w) ? '' : 'quarry_held';
    if (by(w, c)) return crosses(cells, s.hero) ? 'quarry_onrail' : '';
    return c.go !== null && c.go <= s.turn + 1 ? 'quarry_going' : '';
  }
  /* Перевод стрелки не должен в этот же ход пустить вагонетку по самому герою: это был бы удар без отметки. */
  const backfires = (w, i) => { const d = kit.data(w); const c = d.carts[i]; return c.go !== null && c.go <= w.s.turn && crosses(reach(w.s, i, 1 - d.sw[i]), w.s.hero); };
  function strike(w, a) {
    if (!Number.isInteger(a.x) || !Number.isInteger(a.y)) return null;
    const d = kit.data(w);
    const i = d.carts.findIndex((c) => same(c, a) && !fisted(d, c));
    if (i >= 0) {
      const why = far(w, a) || stuck(w, i, false);
      if (why) return kit.no(why);
      swing(w, a);
      if (by(w, a)) run(w, i); else brake(w, i, 'hero');
      return true;
    }
    const n = linesOf(w.s).findIndex((l) => same(l.lever, a));
    if (n < 0) return null;
    const why = far(w, a) || (backfires(w, n) ? 'quarry_self' : '');
    if (why) return kit.no(why);
    swing(w, a);
    d.sw[n] = 1 - d.sw[n];
    w.emit({ kind: 'quarry_switch', id: n, x: a.x, y: a.y, on: d.sw[n] });
    return true;
  }
  /* До какой клетки ладони p достать; null — ни до какой. */
  const touchable = (w, p) => (inPalm(p, w.s.hero) ? kit.xy(p) : palmCells(p).filter((q) => !far(w, q)).sort((a, b) => dist(a, w.s.hero) - dist(b, w.s.hero))[0] || null);
  const drowsy = (w, p) => p.open === null && (p.clench === null || p.clench > w.s.turn + 2);
  const ACTIONS = {
    quarry_ride(w, a) {
      const i = kit.data(w).carts.findIndex((c) => same(c, { x: a.x, y: a.y }));
      if (i < 0 || !by(w, kit.data(w).carts[i])) return kit.no('quarry_away');
      const why = stuck(w, i, true);
      if (why) return kit.no(why);
      const ok = kit.heroRoll(w, 'best', DC);
      run(w, i, { rider: true });
      if (!ok) kit.topple(w, w.s.hero);
      return true;
    },
    quarry_wake(w, a) {
      const p = kit.data(w).palms.find((q) => same(q, { x: a.x, y: a.y }));
      const at = p && touchable(w, p);
      if (!at) return kit.no('quarry_away');
      if (!drowsy(w, p)) return kit.no('quarry_woken');
      swing(w, at);
      rouse(w, p, 2, 'hero');
      return true;
    },
  };

  function options(w) {
    const { s } = w;
    const { hero } = s;
    const d = kit.data(w);
    const out = [];
    d.carts.forEach((c, i) => {
      if (fisted(d, c) || dist(c, hero) > SHOT || far(w, c)) return;
      const close = by(w, c);
      if (!stuck(w, i, false)) out.push({ type: 'attack', x: c.x, y: c.y, act: close ? 'launch' : 'brake' });
      if (close && !stuck(w, i, true)) out.push({ type: 'quarry_ride', x: c.x, y: c.y, act: 'ride', chance: kit.chanceOf(hero, 'best', DC) });
    });
    linesOf(s).forEach((l, i) => { if (dist(l.lever, hero) <= SHOT && !far(w, l.lever) && !backfires(w, i)) out.push({ type: 'attack', x: l.lever.x, y: l.lever.y, act: d.sw[i] ? 'left' : 'right' }); });
    for (const p of d.palms) if (dist(p, hero) <= SHOT + 1 && drowsy(w, p) && touchable(w, p)) out.push({ type: 'quarry_wake', act: 'wake', action: { type: 'quarry_wake', x: p.x, y: p.y } }); // без x, y: касание ладони — шаг
    return out;
  }
  function marks(w) {
    const { s } = w;
    const d = kit.data(w);
    const out = [];
    d.carts.forEach((c, i) => {
      if (c.go === null) return;
      const n = Math.max(1, turns(s, c.go));
      for (const q of reach(s, i).slice(1)) out.push({ x: q.x, y: q.y, in: n, kind: n > 1 ? 'quarry_soon' : 'quarry_cart' });
    });
    for (const p of d.palms) if (p.clench !== null) {
      const n = Math.max(1, turns(s, p.clench));
      for (const q of palmCells(p)) out.push({ ...q, in: n, kind: n > 1 ? 'quarry_stir' : 'quarry_palm' });
    }
    return out;
  }
  /* Есть чего ждать, и герою ничто не грозит. */
  function idle(w) {
    const { s } = w;
    const d = kit.data(w);
    if (!d.carts.some((c) => c.go !== null) && !d.palms.some((p) => p.clench !== null || p.open !== null)) return false;
    if (d.palms.some((p) => p.clench !== null && inPalm(p, s.hero)) || d.carts.some((c, i) => c.go !== null && crosses(reach(s, i), s.hero))) return false;
    return !s.enemies.some((e) => e.mode === 'chase' && dist(e, s.hero) <= 9);
  }

  // ---------- показ: что где стоит ----------

  /* Рельсы не меняются: рисунки клеток считаем раз на карту. → по пути: [{ x, y, name, side }]; side -1 — общая часть, 0, 1 — ветки. */
  const known = new WeakMap();
  const BEND = { '0,2': 'rail_ns', '1,3': 'rail_ew', '0,1': 'rail_ne', '1,2': 'rail_se', '2,3': 'rail_sw', '0,3': 'rail_nw' };
  const sideOf = (p, q) => kit.DIRS.findIndex(([x, y]) => q.x - p.x === x && q.y - p.y === y);
  function tracks(s) {
    const { things } = s.map;
    if (known.has(things)) return known.get(things);
    const out = things.lines.map(({ routes, fork }) => {
      const name = (r, k) => {
        const ends = [r[k - 1], r[k + 1]].filter(Boolean).map((q) => sideOf(r[k], q));
        if (ends.length < 2) ends.push((ends[0] + 2) % 4);
        return BEND[ends.sort().join()];
      };
      return routes.flatMap((r, side) => r.map((p, k) => ({ x: p.x, y: p.y, name: name(r, k), side: k < fork ? -1 : side, fork: k === fork })).filter((q) => q.side >= 0 || side === 0));
    });
    known.set(things, out);
    return out;
  }
  function props(s) {
    const d = Biomes.data(s);
    const out = [];
    for (const p of d.palms) if (p.open === null) out.push({ id: 'palm', name: 'palm', x: p.x, y: p.y, size: 3, ...(p.clench !== null && turns(s, p.clench) > 1 ? { left: turns(s, p.clench) } : {}) });
    tracks(s).forEach((list, i) => {
      for (const q of list) {
        const on = q.side < 0 || q.side === d.sw[i];
        if (!q.fork || on) out.push({ name: q.name, x: q.x, y: q.y, ...(on ? {} : { alpha: 0.45 }) });
      }
    });
    linesOf(s).forEach((l, i) => out.push({ id: 'lever', name: d.sw[i] ? 'switch_on' : 'switch', x: l.lever.x, y: l.lever.y, tall: true, touch: 'attack' }));
    for (const p of d.palms) if (p.open !== null) {
      out.push({ id: 'fist', name: 'palm_shut', x: p.x, y: p.y, size: 3, tall: true, alpha: 0, left: p.open - s.turn + 1, color: '#b9c4d0' }); // рисует paintFists
      for (const q of palmCells(p)) if (!same(p, q)) out.push({ name: 'palm_shut', ...q, tall: true, alpha: 0 }); // невидимые: чтобы путь их обходил
    }
    for (const c of d.carts) if (!fisted(d, c)) out.push({ id: 'cart', name: 'minecart', x: c.x, y: c.y, tall: true, touch: 'attack', ...(c.dx || c.dy ? { dx: c.dx || 0, dy: c.dy || 0 } : {}), ...(c.go !== null ? { left: Math.max(1, turns(s, c.go)) } : {}) });
    return out;
  }
  const LEFT = 3;
  const RIGHT = 1;
  const inTurns = (n) => (n <= 1 ? 'сейчас' : 'через ' + n);
  function status(s) {
    const d = Biomes.data(s);
    const { hero } = s;
    const p = d.palms.find((q) => q.clench !== null && inPalm(q, hero));
    if (p) return { head: 'Ладонь сожмётся ' + inTurns(turns(s, p.clench)), note: 'Сойдите с неё', tone: 'alarm', icon: 'palm' };
    const soon = d.carts.map((c, i) => ({ c, i })).filter(({ c }) => c.go !== null).sort((a, b) => a.c.go - b.c.go);
    const hit = soon.find(({ i }) => crosses(reach(s, i), hero));
    if (hit) return { head: 'Вагонетка ' + inTurns(turns(s, hit.c.go)), note: 'Вы на её пути', tone: turns(s, hit.c.go) <= 1 ? 'alarm' : 'warn', icon: 'minecart' };
    const q = d.palms.find((r) => r.clench !== null && dist(r, hero) <= 8);
    if (q) return { head: 'Ладонь сожмётся ' + inTurns(turns(s, q.clench)), note: '', tone: 'warn', icon: 'palm' };
    const held = soon.find(({ c, i }) => dist(c, hero) <= 14 && reach(s, i).length < 2);
    if (held) return { head: 'Вагонетка ждёт', note: 'Путь закрыт', tone: '', icon: 'minecart' };
    if (soon.length && dist(soon[0].c, hero) <= 14) return { head: 'Вагонетка поедет ' + inTurns(turns(s, soon[0].c.go)), note: '', tone: 'warn', icon: 'minecart' };
    const i = linesOf(s).findIndex((l, n) => d.carts[n].at < 0 && Math.min(dist(l.lever, hero), dist(d.carts[n], hero)) <= 8);
    return i < 0 ? null : { head: d.sw[i] ? 'Стрелка направо' : 'Стрелка налево', note: '', tone: '', icon: 'arrow', turn: d.sw[i] ? RIGHT : LEFT };
  }

  // ---------- показ: рисунки и движение ----------

  /* Путь стоящей вагонетки: бегущие золотые уголки, у развилки — крупная стрелка, в конце — рамка. Видно и там, где герой ещё не был. */
  const NEAR = 11;
  /* Кулак сам себя заслоняет от героя, и общий свет оставил бы его чёрным. Рисуем сами: виден хоть край — виден весь, с цифрой. */
  function paintFists(g, { s, ox, oy, px }, d, tag) {
    for (const p of Biomes.data(d.show).palms) {
      if (p.open === null || !d.known(p)) continue;
      const seen = palmCells(p).some((q) => d.sees(q));
      const size = s * 3;
      g.save();
      g.imageSmoothingEnabled = false;
      g.globalAlpha = seen ? 1 : 0.35;
      g.drawImage(d.sprite('palm_shut'), ox + (p.x + 0.5) * s - size / 2, oy + (p.y + 0.93) * s - size * 0.68, size, size);
      g.restore();
      if (seen && !d.sees(p)) tag(g, { s: s * 1.5, ox: ox - p.x * s / 2 - s / 4, oy: oy - p.y * s / 2 - s / 4, px }, p, String(Math.max(1, p.open - d.show.turn + 1)), '#b9c4d0');
    }
  }
  /* Ладонь проснулась: на ней прыгает щебень. */
  function paintGround(g, { s, ox, oy, px }, d) {
    for (const p of Biomes.data(d.show).palms) {
      if (p.clench === null || !d.sees(p)) continue;
      if (p.clench <= d.show.turn) { // под отметкой удара ладонь должна остаться ладонью
        g.save();
        g.imageSmoothingEnabled = false;
        g.globalAlpha = 0.6;
        g.drawImage(d.sprite('palm'), ox + (p.x - 1) * s, oy + (p.y - 1) * s, s * 3, s * 3);
        g.restore();
      }
      for (let i = 0; i < 10; i++) {
        const hop = Math.abs(Math.sin((d.time || 0) / 90 + i * 1.7)) * s * 0.16;
        const [x, y] = [ox + (p.x - 0.9 + (i * 0.61) % 2.8) * s, oy + (p.y - 0.8 + (i * 0.83) % 2.6) * s];
        g.fillStyle = 'rgba(0,0,0,.35)';
        g.fillRect(x, y, px * 3, px * 1.5);
        g.fillStyle = i % 2 ? '#e6d9bd' : '#b5a88c';
        g.fillRect(x, y - hop - px * 2, px * 3, px * 3);
      }
    }
  }
  function paintOver(g, box, d, { tag }) {
    if (d.show.map.things) paintFists(g, box, d, tag);
    if (d.busy || !d.show.map.things) return;
    const { s, ox, oy, px } = box;
    const { show, time } = d;
    const fx = Biomes.data(show);
    const { hero } = show;
    const [w, h] = [g.canvas.width, g.canvas.height];
    fx.carts.forEach((c, i) => {
      const line = linesOf(show)[i];
      if (fisted(fx, c) || Math.min(dist(c, hero), dist(line.lever, hero)) > NEAR || !(d.known(c) || d.known(line.lever))) return;
      const path = reach(show, i);
      if (path.length < 2) return;
      const hot = c.go !== null;
      const rgb = hot ? '255,122,72' : '255,210,122';
      const chevron = (x, y, a, size) => {
        g.save();
        g.translate(x, y);
        g.rotate(a);
        for (const [wide, color] of [[px * 4, 'rgba(13,10,13,.75)'], [px * 2, `rgba(${rgb},.95)`]]) {
          g.lineWidth = wide;
          g.strokeStyle = color;
          g.beginPath();
          g.moveTo(-size, -size);
          g.lineTo(0, 0);
          g.lineTo(-size, size);
          g.stroke();
        }
        g.restore();
      };
      const run = time ? (time / 260) % 2 : 0;
      for (let k = 0; k < path.length - 1; k++) {
        const f = k + (run % 1);
        if (Math.floor(k - Math.floor(run)) % 2) continue;
        if (f < 0.6) continue; // не поверх самой вагонетки
        const [a, b] = [path[Math.floor(f)], path[Math.floor(f) + 1]];
        const x = ox + (a.x + (b.x - a.x) * (f % 1) + 0.5) * s;
        const y = oy + (a.y + (b.y - a.y) * (f % 1) + 0.5) * s;
        if (x < -s || y < -s || x > w + s || y > h + s) continue;
        chevron(x, y, Math.atan2(b.y - a.y, b.x - a.x), s * 0.13);
      }
      const end = path[path.length - 1];
      g.save();
      g.strokeStyle = `rgba(${rgb},.9)`;
      g.lineWidth = px * 2;
      g.setLineDash([s * 0.16, s * 0.1]);
      g.strokeRect(ox + end.x * s + px * 2, oy + end.y * s + px * 2, s - px * 4, s - px * 4);
      g.restore();
      if (c.at >= 0 || c.back) return;
      const [j, n] = [line.routes[0][line.fork], line.routes[fx.sw[i]][line.fork + 1]]; // крупная стрелка на развилке
      const way = Math.sign(n.x - j.x);
      g.save();
      g.translate(ox + (j.x + 0.5) * s, oy + (j.y + 0.5) * s);
      g.scale(way, 1);
      for (const [grow, color] of [[px * 2, '#0d0a0d'], [0, fx.sw[i] ? '#4cc44c' : '#ea4a30']]) {
        g.fillStyle = color;
        g.beginPath();
        g.moveTo(s * 0.46 + grow, 0);
        g.lineTo(s * 0.06, -s * 0.36 - grow);
        g.lineTo(s * 0.06, -s * 0.13 - grow);
        g.lineTo(-s * 0.36 - grow, -s * 0.13 - grow);
        g.lineTo(-s * 0.36 - grow, s * 0.13 + grow);
        g.lineTo(s * 0.06, s * 0.13 + grow);
        g.lineTo(s * 0.06, s * 0.36 + grow);
        g.closePath();
        g.fill();
      }
      g.restore();
    });
  }
  const DUST = ['#c9b48c', '#8d8578', '#5c5446'];
  const shows = (d) => {
    const F = () => window.Fx;
    const mine = () => Biomes.data(d.show);
    const palmAt = (ev) => mine().palms.find((p) => same(p, ev));
    return {
      async quarry_switch(ev) {
        mine().sw[ev.id] = ev.on;
        if (!d.sees(ev)) return;
        d.effect(F().ring({ x: ev.x, y: ev.y }, 1.1, ev.on ? '#4cc44c' : '#ea4a30', 420));
        d.sound('trap');
        await d.pause(120);
      },
      async quarry_brake(ev) {
        const c = mine().carts[ev.id];
        c.go = d.show.turn + 1;
        d.sound('trap', 0.7);
        if (d.sees(ev)) { d.say(ev, 'щёлк!', '#ffb070'); d.effect(F().burst({ x: ev.x, y: ev.y }, ['#ffd27a', '#ff8a4a'], 8, 0.6)); }
        await d.pause(120);
      },
      async quarry_roll(ev) {
        const c = mine().carts[ev.id];
        const { path } = ev;
        const last = path[path.length - 1];
        c.go = null;
        const seen = ev.rider || path.some((p) => d.sees(p));
        const go = d.tween(!seen ? 0 : ev.rider ? 110 : 34 * (path.length - 1), (t) => {
          const f = t * (path.length - 1);
          const k = Math.min(path.length - 2, Math.floor(f));
          const [a, b] = [path[k], path[k + 1]];
          Object.assign(c, t === 1 ? { x: last.x, y: last.y, dx: 0, dy: 0 } : { x: a.x, y: a.y, dx: (b.x - a.x) * (f - k), dy: (b.y - a.y) * (f - k) });
        });
        if (!seen) return;
        if (!ev.rider) d.sound('push', 0.8);
        d.effect(F().burst({ x: path[0].x, y: path[0].y + 0.3 }, DUST, 6, 0.6));
        if (ev.rider) { d.show.hero.lift = 0.3; d.fly(go); } else await go; // героя везёт следующее за этим движение
      },
      async quarry_stop(ev) {
        delete d.show.hero.lift;
        if (!ev.rider && !d.sees(ev)) return;
        d.sound('collide', 0.6);
        d.shake(ev.why === 'end' ? 2 : 4);
        d.effect(F().burst({ x: ev.x, y: ev.y }, DUST, 10, 0.8));
        if (ev.why === 'caught') d.say(d.being(ev.by) || ev, 'поймал!', '#ffb070');
        await d.pause(80);
      },
      async quarry_wake(ev) {
        const p = palmAt(ev);
        if (p) p.clench = d.show.turn + ev.in;
        if (!d.sees(ev)) return;
        d.sound('growl', 0.6);
        d.shake(2);
        d.effect(F().burst({ x: ev.x, y: ev.y }, DUST, 16, 1.6));
        await d.pause(120);
      },
      async quarry_fist(ev) {
        const p = palmAt(ev);
        if (p) { p.clench = null; p.open = d.show.turn + HOLD; }
        if (!d.sees(ev) && !d.sees({ x: ev.x, y: ev.y + 1 })) return;
        d.sound('break_stone');
        d.shake(6);
        d.effect(F().ring({ x: ev.x, y: ev.y }, 2.2, '#ffe0b0', 420));
        d.effect(F().burst({ x: ev.x, y: ev.y }, DUST, 26, 2));
        await d.pause(220);
      },
      async quarry_open(ev) {
        const p = palmAt(ev);
        if (p) p.open = null;
        if (!d.sees(ev)) return;
        d.sound('push', 0.5);
        d.effect(F().burst({ x: ev.x, y: ev.y }, DUST, 12, 1.5));
        await d.pause(60);
      },
    };
  };

  return Biomes.register('quarry', {
    build, init, index, before, after, wake, turn, shuns, strike, push: strikeNear, ACTIONS, options, marks, idle, status, props,
    NAMES: { quarry_cart: 'Вагонетка', quarry_palm: 'Каменный кулак' },
    texts: {
      enter: 'Где-то скрипят рельсы',
      names: { cart: 'Вагонетка', lever: 'Стрелка', palm: 'Ладонь великана', fist: 'Каменный кулак' },
      about: {
        cart: 'Вагонетка собьёт всех на светлом пути. Толкните её или садитесь сами',
        lever: 'Это стрелка. Ударьте, и вагонетка свернёт в другую сторону',
        palm: 'Ладонь каменного великана. Ударьте: через 2 хода она сожмёт всех, кто на ней',
        fist: 'Кулак скоро разожмётся',
      },
      acts: {
        launch: ['Пустить', 'собьёт всех на пути', 'minecart'],
        brake: ['Сбить тормоз', 'поедет через ход', 'minecart'],
        ride: ['Поехать', 'до конца пути', 'minecart'],
        left: ['Налево', 'перевести стрелку', 'switch'],
        right: ['Направо', 'перевести стрелку', 'switch_on'],
        wake: ['Ударить ладонь', 'сожмётся через 2 хода', 'palm'],
        lull: ['Подождать', 'пока всё остановится', 'minecart'],
      },
      risk: {
        quarry_cart: 'Сейчас здесь проедет вагонетка. Чтобы шагнуть, нажмите на саму клетку',
        quarry_palm: 'Ладонь вот-вот сожмётся. Чтобы шагнуть, нажмите на саму клетку',
      },
      log: {
        quarry_switch: (ev) => (ev.on ? 'Стрелка переведена направо' : 'Стрелка переведена налево'),
        quarry_brake: (ev) => (ev.by === 'hero' ? 'Тормоз сбит: поедет через ход' : ['Враг отпустил вагонетку!', 'bad']),
        quarry_stop: (ev) => (ev.why === 'caught' ? ['Громила поймал вагонетку и сейчас толкнёт назад', 'bad'] : ev.why === 'fist' ? 'Вагонетка упёрлась в кулак' : ev.rider ? 'Приехали' : ''),
        quarry_wake: (ev) => (typeof ev.by === 'number' ? ['Враг разбудил ладонь!', 'bad'] : 'Пальцы дрожат: ладонь скоро сожмётся'),
        quarry_fist: 'Ладонь сжалась в кулак',
      },
      reasons: {
        quarry_onrail: 'Вы стоите на её пути. Сойдите с рельсов', quarry_hot: 'Вагонетка только что приехала. Подождите ход', quarry_shut: 'Путь закрыт',
        quarry_held: 'Вас держат', quarry_going: 'Она уже едет', quarry_self: 'Тогда вагонетка поедет на вас', quarry_away: 'Не достать', quarry_woken: 'Ладонь уже проснулась',
      },
      deaths: { quarry_cart: 'Вас сбила вагонетка', quarry_palm: 'Вас сжал каменный кулак' },
    },
    view: {
      edge: '#b39a78',
      art: ['rail_ns', 'rail_ew', 'rail_ne', 'rail_se', 'rail_sw', 'rail_nw', 'switch', 'switch_on', 'minecart', 'palm', 'palm_shut'],
      scale: { minecart: 1.1, switch: 1, switch_on: 1 },
      foot: { minecart: 0.92, switch: 0.93, switch_on: 0.93 },
      marks: { quarry_soon: { tone: 'calm', rgb: '255,150,80' }, quarry_stir: { tone: 'calm', rgb: '255,150,60' } },
      looks: { quarry_cart: ['255,96,60', '#ff9a6a', 'hatch', 'charge'], quarry_palm: ['255,150,60', '#ffc07a', 'jaws', 'hit'] },
      lights: (s) => (s.map.things ? linesOf(s).map((l) => ({ ...l.lever, radius: 4, power: 0.7 })) : []),
      shows, paintGround, paintOver,
    },
  });

  /* Толчок вплотную — то же, что удар. */
  function strikeNear(w, a) { return strike(w, a); }
});
