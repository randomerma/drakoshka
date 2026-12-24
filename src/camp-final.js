/* Финальная, пятая волна лагеря (docs/final-wave.md): Тёмный, Росток, граница, бочка, ритуал, темнота, мох и развязка. Чистая логика, без DOM.
 * Числа — Rules.CAMP.final. Браузер: глобал CampFinal (после ai.js, до camp.js). Node: require('./camp-final.js').
 *
 * СОСТОЯНИЕ state.camp.final (нет — финал ещё далеко; появляется с последней паузой, part: 0):
 *   part 0..3; from { id, x, y } — тропа Тёмного; moss — чай с мхом выпит; ending null | 'warm' | 'dark'
 *   dark  { id, kind: 'sword'|'bow', name, wave, traits, item — чей это облик; goal: 'hero'|'pot', idle, drank, shy, cd { приём: с какого хода можно }, at — ход последнего приёма }
 *   ring  [{ x, y }] — всё, что заросло; на краю стоят предметы карты final_roots; ringMark { cells, turns, part, wait } | null
 *   keg   { x, y, dx, dy, cells, puddle, from } | null — метка бочки; rite { who, ally, left, hurt } | null; drink true | false — пьёт прямо сейчас
 *   clots [{ id, color, x, y, in, left }] — in: ходов до падения, 0 — лежит; marks [{ trick, cells, turns, dx, dy }]; graves [{ ally, x, y, cells }]
 *   moods [{ id, up, left }] — кого усилил или ослабил сгусток; glow { x, y, left } | null — свет от огня дракошки; night, hidden; lamps — где стояли жаровни
 *   tricks, next { trick, clot }, made — счёт сгустков
 * camp.visits { место: сколько раз входил }, camp.moss — мох у героя, camp.pot.moss — уже в котелке, camp.fallen — запись о прошлом герое.
 * У врага dark: kind, own { hp, ac, atk, dmg, str } — его числа, lit — стоит на свету, hidden — не виден.
 *
 * ПОРЯДОК. Ход Тёмного — в общей очереди врагов (AI.HOOKS.dark). Остальное (граница, приёмы арены, сгустки, свет, смена частей) — after, в конце хода.
 * Прошлый герой: createRun(…, { fallen: { kind, name, wave, traits, item } }); такую же запись отдаёт state.over.fallen, когда концовка dark. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'), require('./content.js'));
  else root.CampFinal = factory(root.MapGen, root.Rules, root.AI, root.Content);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI, Content) {
  'use strict';

  const { dist, near, around, cell, point, kit } = AI;
  const F = R.CAMP.final;
  const LAST = R.CAMP.raid.waves.length; // после скольких обычных волн финал
  const ROOTS = 'final_roots';
  const DARK = 'dark';
  const DIRS4 = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const TRICKS = { cliffs: 'wind', chapel: 'water', quarry: 'cart' };
  const NAMES = { final_cart: 'Вагонетка' };
  const xy = (p) => ({ x: p.x, y: p.y });
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const inside = (cells, p) => cells.some((c) => same(c, p));
  /* Чем черта прошлого героя становится у Тёмного: то, чего враг не может честно, заменено похожим. */
  const POWERS = {
    tough: 'hp', healer: 'potion', arrowbane: 'ac', parry: 'ac', delver: 'ac', thickskin: 'soak', second: 'soak', spellbreaker: 'soak',
    lucky: 'hit', watchful: 'hit', pointblank: 'hit', executioner: 'finish', shieldbreaker: 'push', bastion: 'push',
    charger: 'dash', vanish: 'dash', rebound: 'dash', pinning: 'trip', hamstring: 'trip', dread: 'trip',
  }; // остальные — 'dmg'
  const powerOf = (feat) => POWERS[feat] || 'dmg';
  const has = (dark, power) => dark.traits.some((t) => powerOf(t) === power);

  // ---------- состояние ----------

  const copyOf = (list) => list.map((q) => ({ ...q }));
  /* Клетки в метках не правят на месте, только заменяют. */
  function clone(c) {
    const f = c.final;
    if (!f) return {};
    return {
      final: {
        ...f, dark: { ...f.dark, cd: { ...f.dark.cd } }, ringMark: f.ringMark && { ...f.ringMark }, keg: f.keg && { ...f.keg }, rite: f.rite && { ...f.rite },
        clots: copyOf(f.clots), marks: copyOf(f.marks), moods: copyOf(f.moods), graves: f.graves.slice(), glow: f.glow && { ...f.glow }, next: { ...f.next },
      },
    };
  }
  const on = (state) => !!state.camp && !!state.camp.final && state.camp.final.part > 0;
  const finalOf = (w) => (on(w.s) ? w.s.camp.final : null);
  const darkOf = (w) => { const f = finalOf(w); return (f && w.s.enemies.find((e) => e.id === f.dark.id)) || null; };

  /* Запись о прошлом герое: только понятное; негодная — null. */
  function recordOf(q) {
    if (!q || typeof q !== 'object' || !['sword', 'bow'].includes(q.kind)) return null;
    const { item } = q;
    return {
      kind: q.kind, name: typeof q.name === 'string' ? q.name.slice(0, 40) : null, wave: Number.isInteger(q.wave) ? q.wave : null,
      traits: (Array.isArray(q.traits) ? q.traits : []).filter((t) => typeof t === 'string').slice(0, F.traits),
      item: item && typeof item.id === 'string' ? { id: item.id, tier: item.tier || 0, plus: item.plus || 0, slot: item.slot || null } : null,
    };
  }
  function enlist(state, fallen, name) {
    const q = recordOf(fallen);
    if (q) state.camp.fallen = q;
    if (typeof name === 'string' && name) state.camp.name = name.slice(0, 40);
  }
  /* Каким герой станет следующим Тёмным: оружие, последние черты, самая ценная вещь. */
  function legacy(state) {
    const { hero, camp } = state;
    const best = Object.entries(hero.gear).filter(([, it]) => it).sort(([, a], [, b]) => b.tier + b.plus - a.tier - a.plus)[0];
    return recordOf({ kind: hero.kind, name: camp.name, wave: camp.raid.n, traits: hero.feats.slice(-F.traits), item: best && { ...best[1], slot: best[0] } });
  }

  /* Числа Тёмного: основа боссов плюс черты и вещь прошлого героя. */
  function numbers(dark) {
    const st = R.ENEMIES[DARK];
    const P = F.powers;
    const own = { hp: st.hp, ac: st.ac, atk: st.atk, dmg: 0, str: st.str };
    for (const t of dark.traits) {
      const p = powerOf(t);
      if (p === 'push') own.str += P.push;
      else if (P[p] && own[p === 'hit' ? 'atk' : p] !== undefined) own[p === 'hit' ? 'atk' : p] += P[p];
    }
    if (dark.item) {
      const n = 1 + Math.floor(dark.item.tier / 2);
      const { slot } = dark.item;
      if (slot === 'weapon') own.dmg += n;
      else if (slot === 'armor' || slot === 'offhand') own.ac += 1;
      else if (slot === 'amulet') own.hp += 10 * n;
      else own.atk += 1;
    }
    return own;
  }
  function stats(e) {
    const st = R.ENEMIES[DARK];
    const own = e.own || {};
    const [n, sides, plus] = st.dmg;
    return { ...st, ...own, ac: own.ac - (e.lit ? F.night.ac : 0), dmg: [n, sides, plus + own.dmg] };
  }

  // ---------- канун: последняя пауза ----------

  /* С какой тропы выйдет: где герой бывал чаще, поровну — жребий от зерна. */
  function trail(state) {
    const { camp, map, seed } = state;
    const visits = camp.visits || Object.fromEntries((camp.seen || []).map((id) => [id, 1]));
    const all = (map.exits && map.exits.length ? map.exits : map.gates.map((g) => ({ ...g, id: g.side }))).filter((q) => !q.secret);
    const most = Math.max(...all.map((q) => visits[q.to] || 0));
    const list = all.filter((q) => (visits[q.to] || 0) === most);
    const q = list[M.createRng(seed + '|dark').int(0, list.length - 1)];
    return { id: q.id, ...xy(q) };
  }
  /* Отбита последняя обычная волна: тропа Тёмного известна, отряд придёт с другой стороны. */
  function eve(w) {
    const { camp, map, hero } = w.s;
    const { raid } = camp;
    const from = trail(w.s);
    const gates = map.gates.filter((g) => (g.id || g.side) !== from.id);
    const far = (gates.length ? gates : map.gates).slice().sort((a, b) => dist(b, from) - dist(a, from) || cell(a) - cell(b))[0];
    raid.side = far.side;
    const { kind, name, wave, traits, item } = camp.fallen || { kind: hero.kind === 'bow' ? 'sword' : 'bow', name: null, wave: null, traits: [], item: null };
    camp.final = {
      part: 0, from, dark: { id: null, kind, name, wave, traits, item, goal: 'hero', idle: 0, drank: false, shy: 0, cd: {}, at: -1 },
      ring: [], ringMark: null, keg: null, rite: null, drink: false, clots: [], marks: [], graves: [], moods: [], glow: null,
      night: false, hidden: false, lamps: [], tricks: [], next: { trick: 0, clot: 0 }, made: 0, moss: false, ending: null,
    };
  }
  /* Последняя пауза; старое сохранение без final получает его здесь. */
  function lastRest(w) {
    const { camp } = w.s;
    if (!camp.final && camp.raid.n >= LAST && (!camp.raid.active || camp.raid.n > LAST)) eve(w);
    return !!camp.final;
  }
  /* Герой в локации, а пауза вышла: дракошка сам несёт его домой. true — волна подождёт. */
  function fetch(w) {
    const { raid } = w.s.camp;
    if (raid.n < LAST || raid.inTurns > 0) return false;
    lastRest(w);
    raid.inTurns = F.fetch;
    w.homing = true;
    w.emit({ kind: 'final_fetch', turns: F.fetch });
    return true;
  }
  const fetches = (state) => { const { camp } = state; return !!camp && !camp.raid.active && camp.raid.n >= LAST && camp.raid.inTurns <= 1; };
  /* Тропы закрыты: уйти из лагеря в финале нельзя. */
  const shut = (state) => on(state);
  function visit(state, id) {
    const { camp } = state;
    const was = camp.visits || Object.fromEntries((camp.seen || []).map((q) => [q, 1]));
    camp.visits = { ...was, [id]: (was[id] || 0) + 1 };
  }

  function create({ tip, mayTip, hit, blast, standing, guards, calm }) {
    const ready = (w, f, id) => w.s.turn >= (f.dark.cd[id] || 0);
    const spend = (w, f, id) => { f.dark.cd[id] = w.s.turn + F.every[id] - (id === 'push' && has(f.dark, 'push') ? 1 : 0) - (id === 'rush' && has(f.dark, 'dash') ? 2 : 0); };

    // ---------- начало ----------

    function begin(w) {
      const { camp, map, hero } = w.s;
      lastRest(w);
      if (!camp.final) return;
      const f = camp.final;
      f.part = 1;
      f.lamps = map.objects.filter((o) => o.type === 'brazier').map(xy);
      const exits = new Set((map.exits || []).map(cell));
      const ways = AI.field([cell(f.from)], (c) => w.tiles[c] === M.FLOOR && !w.solid(c), w);
      let at = -1;
      for (let c = 0; c < ways.length; c++) {
        if (ways[c] < 0 || w.who[c] || exits.has(c) || w.isTrap(c) || w.fire[c] || dist(point(c), hero) < F.apart) continue;
        if (at < 0 || ways[c] < ways[at]) at = c;
      }
      const p = at < 0 ? w.freeNear(f.from) || w.freeNear(hero) : point(at);
      const own = numbers(f.dark);
      w.emit({ kind: 'final_start', from: xy(f.from), side: f.from.id });
      const e = w.spawn(DARK, p, 'final', { hard: true, own, hp: own.hp, maxHp: own.hp, kind: f.dark.kind });
      f.dark.id = e.id;
      f.dark.cd = { rite: w.s.turn + 1, keg: w.s.turn + F.first.keg, rush: w.s.turn + 2, volley: w.s.turn + 2, push: w.s.turn + 1 };
      startPart(w, f, e, 1);
      w.emit({ kind: 'dark_target', goal: 'hero' });
    }
    function startPart(w, f, e, part) {
      f.part = part;
      w.emit({ kind: 'dark_part', part });
      markRing(w, f);
      const { turn, camp } = w.s;
      if (part === 2) {
        const been = (id) => (camp.seen || []).includes(id);
        f.tricks = Object.keys(TRICKS).sort((a, b) => been(b) - been(a)).map((id) => TRICKS[id]);
        f.next = { trick: turn + F.first.trick, clot: turn + F.first.clot };
      }
      if (part === 3) dusk(w, f);
    }

    // ---------- граница ----------

    const open = (w) => (c) => w.tiles[c] === M.FLOOR && !w.solid(c);
    /* Что останется внутри: связная с котелком земля в круге; лежащий вне круга стражник — вместе с дорогой к нему. */
    function core(w, f, part) {
      const { camp } = w.s;
      const pot = cell(camp.pot);
      const pass = open(w);
      const wide = AI.field([pot], pass, w);
      const extra = new Set();
      for (const a of guards(w)) if (a.down && !a.lost && dist(a, camp.pot) > F.ring.radius[part - 1]) {
        for (let c = cell(a); c !== undefined && dist(point(c), camp.pot) > F.ring.radius[part - 1];) {
          for (const n of [c, ...around(w, c)]) extra.add(n);
          const now = wide[c];
          c = around(w, c).filter((n) => wide[n] >= 0 && wide[n] < now).sort((p, q) => wide[p] - wide[q] || p - q)[0];
        }
      }
      const fits = (c) => dist(point(c), camp.pot) <= F.ring.radius[part - 1] || extra.has(c);
      const f0 = AI.field([pot], (c) => pass(c) && fits(c), w);
      const inner = new Set();
      for (let c = 0; c < f0.length; c++) if (f0[c] >= 0) inner.add(c);
      for (const o of w.s.map.objects) { // предметы на краю и посреди остаются, где стоят
        const c = cell(o);
        if (o.blocks && fits(c) && around(w, c).some((n) => f0[n] >= 0)) inner.add(c);
      }
      return inner;
    }
    function markRing(w, f) {
      const inner = core(w, f, f.part);
      const had = new Set(f.ring.map(cell));
      const cells = [];
      for (let c = 0; c < w.tiles.length; c++) if (w.tiles[c] === M.FLOOR && !inner.has(c) && !had.has(c)) cells.push(point(c));
      f.ringMark = { cells, turns: F.ring.turns, part: f.part, wait: 0 };
      w.emit({ kind: 'ring_mark', cells: cells.map(xy), turns: F.ring.turns, part: f.part });
    }
    function tickRing(w, f) {
      const m = f.ringMark;
      if (!m) return;
      m.turns--;
      if (m.turns > 0) return;
      const { raid } = w.s.camp;
      if (raid.coming.length && m.wait++ < F.ring.wait) { m.turns = 1; return; } // отряд ещё на тропе
      raid.coming = [];
      closeRing(w, f, m);
    }
    function closeRing(w, f, m) {
      calm(w);
      const { map } = w.s;
      f.ring = [...f.ring, ...m.cells];
      f.ringMark = null;
      const shutCells = new Set(f.ring.map(cell));
      map.objects = map.objects.filter((o) => o.type !== ROOTS);
      const edge = f.ring.filter((p) => map.tiles[cell(p)] === M.FLOOR && AI.DIRS8.some(([dx, dy]) => { const q = { x: p.x + dx, y: p.y + dy }; return M.inside(q.x, q.y, map) && map.tiles[cell(q)] === M.FLOOR && !shutCells.has(cell(q)); }));
      const rooted = new Set(edge.map(cell));
      map.objects = map.objects.filter((o) => !rooted.has(cell(o)));
      const { blocks, opaque } = Content.OBJECTS[ROOTS];
      for (const p of edge) map.objects.push({ type: ROOTS, ...xy(p), blocks, opaque });
      for (const p of edge) w.douse(cell(p));
      w.index();
      w.emit({ kind: 'ring_close', cells: m.cells.map(xy), part: m.part, moved: contain(w, f) });
    }
    /* Кто оказался за корнями — на ближайшую свободную клетку внутри, без урона. */
    function contain(w, f) {
      if (!f.ring.length) return [];
      const { s } = w;
      const closed = new Set(f.ring.map(cell));
      const danger = new Set([...threats(w).flatMap((a) => [...a.cells]), ...s.enemies.filter((e) => e.telegraph).flatMap((e) => e.telegraph.cells.map(cell))]);
      const moved = [];
      for (const b of [s.hero, ...s.camp.allies.filter((a) => !a.lost && !(a.type === 'drake' && s.camp.call && s.camp.call.phase !== null)), ...s.enemies.slice()]) {
        if (!closed.has(cell(b)) || b.hp <= 0 && b === s.hero) continue;
        const ways = AI.field([cell(b)], (c) => w.tiles[c] === M.FLOOR, w);
        const free = (c) => ways[c] >= 0 && !closed.has(c) && !w.solid(c) && !w.who[c] && !w.isTrap(c) && !w.fire[c] && !w.infected[c];
        let best = -1;
        for (const safe of [true, false]) {
          for (let c = 0; c < ways.length; c++) if (free(c) && (best < 0 || ways[c] < ways[best]) && !(safe && danger.has(c))) best = c;
          if (best >= 0) break;
        }
        if (best < 0) continue; // тесно: вытолкнут следующим ходом
        const from = xy(b);
        const ally = b !== s.hero && s.camp.allies.includes(b);
        if (ally) {
          const token = w.who[cell(b)];
          w.who[cell(b)] = null;
          Object.assign(b, point(best));
          w.who[best] = { ...token, ...point(best) };
        } else {
          if (b === s.hero && b.heldBy !== null) { w.emit({ kind: 'release', who: b.heldBy, target: 'hero' }); b.heldBy = null; }
          w.place(b, point(best));
          if (b.telegraph && AI.ROOTED.has(b.telegraph.attack)) b.telegraph = null;
          if (b.type === DARK) jolt(w, b);
        }
        w.fov = null;
        moved.push({ id: b === s.hero ? 'hero' : b.id, from, to: point(best) });
      }
      return moved;
    }

    // ---------- честность: объявленное кроме обычных замахов ----------

    /* Клетки и сколько действий героя до удара — для AI.escapable. */
    function threats(w) {
      const f = finalOf(w);
      if (!f) return [];
      const out = [];
      const { done } = w;
      if (f.keg) out.push({ cells: new Set([f.keg, ...f.keg.cells, ...f.keg.puddle].map(cell)), in: done && done.has(f.dark.id) ? 1 : w.ticked ? 1 : 0, body: true });
      for (const m of f.marks) if (m.trick === 'cart') out.push({ cells: new Set(m.cells.map(cell)), in: m.turns - (w.ticked ? 0 : 1), body: true });
      return out;
    }

    // ---------- видно ли Тёмного ----------

    function litAt(w, p) {
      const { map, fires, camp: { final: f } } = w.s;
      return map.objects.some((o) => o.type === 'brazier' && dist(o, p) <= F.night.lamp && w.clear(o, p)) || fires.some((q) => dist(q, p) <= F.night.fire && w.clear(q, p)) ||
        (!!f.glow && dist(f.glow, p) <= F.night.fire);
    }
    function reveal(w, e) {
      const f = finalOf(w);
      if (!f || !f.hidden) return;
      f.hidden = e.hidden = false;
      w.emit({ kind: 'dark_seen', id: e.id, ...xy(e) });
    }
    function veil(w, f, e) {
      if (!f.night) return;
      e.lit = litAt(w, e);
      const shown = e.lit || f.dark.at === w.s.turn || !!e.telegraph || !!f.rite || !!f.keg || f.drink;
      if (shown) return reveal(w, e);
      if (f.hidden) return;
      f.hidden = e.hidden = true;
      w.emit({ kind: 'dark_hide', id: e.id });
    }
    function dusk(w, f) {
      const { map } = w.s;
      f.night = true;
      map.objects = map.objects.map((o) => (o.type === 'campfire' && dist(o, w.s.camp.pot) <= F.ring.radius[2] ? { ...o, used: true } : o));
      w.index();
      w.emit({ kind: 'night', on: true });
      let lit = map.objects.filter((o) => o.type === 'brazier' && dist(o, w.s.camp.pot) <= F.ring.radius[2]).length;
      for (const p of f.lamps) { // опрокинутые жаровни дракошка зажигает снова, чтобы свет был
        if (lit >= F.night.lamps) break;
        const o = w.obj[cell(p)];
        if (dist(p, w.s.camp.pot) > F.ring.radius[2] || w.who[cell(p)] || w.tiles[cell(p)] !== M.FLOOR || (o && (o.blocks || !Content.OBJECTS[o.type].decor))) continue;
        w.clearDecor(cell(p));
        const lamp = { type: 'brazier', ...xy(p), blocks: Content.OBJECTS.brazier.blocks, opaque: Content.OBJECTS.brazier.opaque };
        w.s.map.objects.push(lamp);
        w.obj[cell(p)] = lamp;
        lit++;
        w.emit({ kind: 'lamp', ...xy(p) });
      }
    }
    /* Дракошка чует скрытого и дышит в его сторону. */
    const smells = (w, e) => e.type === DARK && !!e.hidden && e.hp > 0;
    function lightUp(w, p) {
      const f = finalOf(w);
      if (f) f.glow = { ...xy(p), left: F.night.glow };
    }

    // ---------- удары по Тёмному ----------

    const soak = (w, e, amount) => { const f = finalOf(w); return f && has(f.dark, 'soak') ? Math.max(1, amount - F.powers.soak) : amount; };
    function hurt(w, e, amount) {
      const f = finalOf(w);
      if (!f) return;
      f.dark.hitAt = w.s.turn;
      reveal(w, e);
      if (f.drink) spoil(w, f);
      if (!f.rite) return;
      f.rite.hurt += amount;
      if (f.rite.hurt >= e.maxHp / F.rite.breaks) breakRite(w, f, 'hurt');
    }
    /* Толкнули, сдвинули или ошеломили: всё, что он готовил, сорвано. */
    function jolt(w, e) {
      const f = e.type === DARK && finalOf(w);
      if (!f) return;
      if (f.keg) { f.keg = null; w.emit({ kind: 'keg_call_break', who: e.id }); }
      if (f.rite) breakRite(w, f, 'push');
      if (f.drink) spoil(w, f);
    }
    function spoil(w, f) {
      f.drink = false;
      w.emit({ kind: 'dark_drink', stage: 'break' });
    }
    function breakRite(w, f, why) {
      const { who, ally } = f.rite;
      f.rite = null;
      f.dark.cd.rite = w.s.turn + F.rite.every;
      w.emit({ kind: 'rite_break', who, ally, why });
    }
    /* Чай поднял стражу. */
    function raised(w) {
      const f = finalOf(w);
      if (!f || !f.rite) return;
      const a = w.s.camp.allies.find((q) => q.id === f.rite.ally);
      if (a && !a.down) breakRite(w, f, 'tea');
    }
    function fell(w, e) {
      const f = w.s.camp && w.s.camp.final;
      if (!f || f.ending || w.s.over) return;
      w.emit({ kind: 'dark_fall', id: e.id, ...xy(e) });
      for (const q of w.s.enemies.slice()) {
        w.remove(q);
        w.emit({ kind: 'scatter', who: q.id });
      }
      w.s.camp.raid.coming = [];
      Object.assign(f, { ending: f.moss ? 'warm' : 'dark', keg: null, rite: null, drink: false, ringMark: null, clots: [], marks: [], hidden: false });
      w.emit({ kind: 'ending', ending: f.ending });
      const record = f.ending === 'dark' ? legacy(w.s) : null;
      w.finish('win', f.ending, DARK);
      if (record) w.s.over.fallen = record;
    }

    // ---------- ход Тёмного ----------

    const strikes = (w, f, e) => { f.dark.at = w.s.turn; f.dark.idle = 0; reveal(w, e); };
    function turn(w, e) {
      const f = finalOf(w);
      if (!f) return false;
      const { dark } = f;
      Object.assign(e, { mode: 'chase', goal: xy(w.s.hero), hurt: false });
      if (f.keg && !same(f.keg.from, e)) jolt(w, e);
      if (f.keg) { roll(w, f, e); return true; }
      if (f.rite && rite(w, f, e)) return true;
      if (f.drink) { drinkUp(w, f, e); return true; }
      aimAt(w, f, e);
      if (dark.goal === 'hero') dark.idle++; // любой удар сбросит
      if (!retire(w, f, e) && !startRite(w, f, e)) (dark.goal === 'pot' ? siege : hunt)(w, f, e);
      if (near(w, e, w.s.hero)) dark.idle = 0;
      if (!w.s.over && e.hp > 0) markKeg(w, f, e);
      return true;
    }
    AI.HOOKS[DARK] = turn;
    AI.HOOKS.final = threats;

    function aimAt(w, f, e) {
      const { dark } = f;
      const { hero, camp } = w.s;
      const goal = dark.goal === 'hero' ? (dark.idle >= F.lose ? 'pot' : 'hero') : dist(hero, camp.pot) <= F.back || near(w, e, hero) ? 'hero' : 'pot';
      if (goal === dark.goal) return;
      Object.assign(dark, { goal, idle: 0 });
      if (goal === 'hero' && camp.pot.threat && camp.pot.threat.by === e.id) camp.pot.threat = null;
      w.emit({ kind: 'dark_target', goal });
    }
    const sees = (w, e) => !(w.s.hero.unseen > 0) && dist(e, w.s.hero) <= R.AI.sight && w.heroSees(cell(e));

    function hunt(w, f, e) {
      const { hero } = w.s;
      const bow = f.dark.kind === 'bow';
      const d = dist(e, hero);
      if (near(w, e, hero) && !(hero.unseen > 0)) {
        if (ready(w, f, 'push') && shovable(w, e)) {
          strikes(w, f, e);
          spend(w, f, 'push');
          return w.shoveHero(e, beyond(e, hero));
        }
        if (bow && !f.dark.shy && kit.stepAway(w, e)) { f.dark.shy = 1; return; }
        f.dark.shy = 0;
        strikes(w, f, e);
        return blow(w, f, e, false);
      }
      f.dark.shy = 0;
      const guard = standing(w).find((a) => near(w, e, a));
      if (guard && !bow) { strikes(w, f, e); return hit(w, e, guard, false); }
      if (sees(w, e)) {
        const heavy = bow ? ['volley', 'rush'] : ['rush', 'volley'];
        for (const id of heavy) if (ready(w, f, id) && (id === 'rush' ? rush : volley)(w, f, e, d)) { spend(w, f, id); return strikes(w, f, e); }
        if (bow) { strikes(w, f, e); return blow(w, f, e, true); }
      }
      step(w, e, [cell(hero)]);
    }
    const beyond = (e, hero) => ({ x: hero.x + Math.sign(hero.x - e.x), y: hero.y + Math.sign(hero.y - e.y) });
    function shovable(w, e) {
      const to = beyond(e, w.s.hero);
      return M.inside(to.x, to.y, w.s.map) && !w.firm(e) && AI.fairShove(w, to) && !w.fire[cell(to)];
    }
    function step(w, e, goals) {
      const p = w.s.camp.final.clots.find((c) => c.color === 'green' && c.in <= 0 && near(w, e, c) && !w.who[cell(c)]);
      if (p && AI.terrain(w, e)(cell(p))) return w.moveEnemy(e, xy(p));
      return kit.moveToward(w, e, goals);
    }
    /* Простой удар или выстрел. */
    function blow(w, f, e, ranged) {
      const { hero } = w.s;
      const [n, sides, plus] = ranged ? F.shot : R.ENEMIES[DARK].dmg;
      const finish = has(f.dark, 'finish') && hero.hp * 2 < hero.maxHp ? F.powers.finish : 0;
      const was = hero.hp;
      w.strike(e, { ranged, dmg: [n, sides, plus + e.own.dmg + finish] });
      if (!w.s.over && hero.hp < was && has(f.dark, 'trip') && ready(w, f, 'trip')) { spend(w, f, 'trip'); w.stagger(hero); }
    }
    function rush(w, f, e, d) {
      const { hero } = w.s;
      if (d < 2 || d > F.rush.far || !AI.aligned(e, hero)) return false;
      const cells = lineTo(w, e, Math.sign(hero.x - e.x), Math.sign(hero.y - e.y), F.rush.far);
      return cells.length >= d && kit.announce(w, e, 'dark_rush', cells, 1);
    }
    function volley(w, f, e, d) {
      if (d < 2) return false;
      const cells = w.ray(e, w.s.hero).slice(0, R.AI.sight);
      const stop = cells.findIndex((p) => w.opaque(p.x, p.y));
      return kit.announce(w, e, 'dark_volley', stop < 0 ? cells : cells.slice(0, stop), 1);
    }
    /* Свободные клетки по прямой от p: до стены, корней, предмета, котелка или дракошки. */
    function lineTo(w, p, dx, dy, far) {
      const out = [];
      for (let k = 1, at = p; k <= far; k++) {
        const to = { x: at.x + dx, y: at.y + dy };
        const c = cell(to);
        const b = M.inside(to.x, to.y, w.s.map) ? w.who[c] : null;
        if (!M.inside(to.x, to.y, w.s.map) || w.tiles[c] !== M.FLOOR || w.solid(c) || AI.corner(w, cell(at), c) >= 0 || (b && (b.camp === 'pot' || b.type === 'drake'))) break;
        out.push(to);
        at = to;
      }
      return out;
    }

    // ---------- котелок ----------

    function siege(w, f, e) {
      const { pot } = w.s.camp;
      if (pot.threat && pot.threat.by === e.id) {
        const held = same(pot.threat, e);
        pot.threat = null;
        if (held) { strikes(w, f, e); return tip(w, e); }
      }
      if (near(w, e, pot)) {
        if (mayTip(w)) {
          strikes(w, f, e);
          pot.threat = { by: e.id, ...xy(e) };
          return w.emit({ kind: 'pot_threat', by: e.id, ...xy(pot) });
        }
        const a = standing(w).find((q) => near(w, e, q));
        if (a) { strikes(w, f, e); hit(w, e, a, false); }
        return;
      }
      if (step(w, e, [cell(pot)])) return;
      const a = standing(w).find((q) => near(w, e, q));
      if (a) { strikes(w, f, e); hit(w, e, a, false); }
    }

    // ---------- бочка: метка за ход, потом призыв, толчок и огонь одним ходом ----------

    const burnable = (w, p) => { const c = cell(p); const o = w.obj[c]; return M.inside(p.x, p.y, w.s.map) && w.tiles[c] === M.FLOOR && !(o && !Content.OBJECTS[o.type].decor) && !(w.who[c] && (w.who[c].camp === 'pot' || w.who[c].type === 'drake')); };
    const splash = (w, p) => [p, ...AI.STEP.map((d) => point(cell(p) + d))].filter((q) => dist(q, p) <= 1 && burnable(w, q));
    function markKeg(w, f, e) {
      const { hero, camp } = w.s;
      const d = dist(e, hero);
      if (e.telegraph || f.rite || f.drink || e.staggered || !ready(w, f, 'keg') || d < 2 || d > F.keg.near || !AI.aligned(e, hero) || !sees(w, e)) return;
      if (camp.pot.threat && camp.pot.threat.by === e.id) return;
      const [dx, dy] = [Math.sign(hero.x - e.x), Math.sign(hero.y - e.y)];
      const all = lineTo(w, e, dx, dy, F.keg.far + 1);
      const [at, ...cells] = all;
      if (!at || !spot(w, at) || cells.length < d - 1) return;
      const puddle = splash(w, cells[cells.length - 1]);
      if (!AI.escapable(w, [at, ...cells, ...puddle], 1)) return;
      spend(w, f, 'keg');
      f.keg = { ...at, dx, dy, cells, puddle, from: xy(e) };
      reveal(w, e);
      w.emit({ kind: 'keg_mark', who: e.id, ...at, cells: cells.map(xy), puddle: puddle.map(xy) });
    }
    const spot = (w, p) => { const c = cell(p); return w.tiles[c] === M.FLOOR && !w.who[c] && !w.fire[c] && !w.isTrap(c) && !(w.obj[c] && !Content.OBJECTS[w.obj[c].type].decor); };
    function roll(w, f, e) {
      const { keg } = f;
      const { hero, camp } = w.s;
      strikes(w, f, e);
      f.keg = null;
      if (!spot(w, keg)) return w.emit({ kind: 'keg_call_break', who: e.id });
      const id = w.s.nextId++;
      w.emit({ kind: 'keg_call', who: e.id, id, ...xy(keg), cells: keg.cells.map(xy) });
      w.emit({ kind: 'keg_shove', who: e.id, id, dx: keg.dx, dy: keg.dy });
      const path = [];
      let met = null;
      let block = null;
      for (const p of keg.cells) {
        const c = cell(p);
        met = w.who[c] || null;
        if (!met && w.solid(c)) block = w.obj[c]; // ящик или жаровню сдвинули на линию после метки
        if (met || block || w.tiles[c] !== M.FLOOR) break;
        path.push(xy(p));
      }
      const end = path.length ? path[path.length - 1] : xy(keg);
      const target = !met ? (block ? block.type : null) : met === hero ? 'hero' : met.id || met.ally || met.type;
      w.emit({ kind: 'roll', what: 'oil_barrel', id, from: xy(keg), to: end, path, hit: met === hero ? 'hero' : met && met.id ? 'enemy' : met || block ? 'object' : 'wall', target });
      const wound = (who) => w.dice('damage', 'barrel', who, F.keg.dmg);
      if (met === hero) { w.fought = true; w.hurtHero(wound('hero'), 'barrel', e.id); }
      else if (met && met.id) w.hurtEnemy(met, wound(met.id), 'barrel', e.id);
      else if (met && met.ally) blast(w, new Set([cell(met)]), wound(met.ally), 'barrel');
      if (w.s.over) return;
      w.emit({ kind: 'break', ...end, what: 'oil_barrel' });
      // Масло — только там, где было показано: до конца докатилась — вся отмеченная лужа, встретила кого — его клетка и клетка перед ним.
      const planned = met || block ? [...(met ? [met] : []), end] : keg.puddle;
      const cells = [];
      for (const p of planned) if (burnable(w, p) && !inside(cells, p) && !traps(w, [...cells, p]) && !(w.done && AI.seals(w, cell(p)))) cells.push(xy(p));
      if (!cells.length) return;
      w.emit({ kind: 'spill', cells: cells.map(xy) });
      w.emit({ kind: 'keg_blaze', cells: cells.map(xy) });
      for (const p of cells) { w.clearDecor(cell(p)); w.scorch(cell(p), R.FIRE.turns, DARK); }
    }
    /* Отрежет ли огонь герою или стоящему стражнику последний выход. */
    function traps(w, cells) {
      const hot = new Set(cells.map(cell));
      const free = (c) => w.canStand(c) && !w.fire[c] && !hot.has(c);
      return [w.s.hero].some((b) => !around(w, cell(b)).some(free) && around(w, cell(b)).some((c) => w.canStand(c) && !w.fire[c]));
    }

    // ---------- ритуал ----------

    const lying = (w) => guards(w).filter((a) => a.down && !a.lost);
    function startRite(w, f, e) {
      if (!ready(w, f, 'rite') || w.s.camp.pot.threat && w.s.camp.pot.threat.by === e.id) return false;
      const all = lying(w).sort((a, b) => dist(a, e) - dist(b, e) || (a.id < b.id ? -1 : 1));
      const a = all.find((q) => near(w, e, q));
      if (a) {
        strikes(w, f, e);
        f.rite = { who: e.id, ally: a.id, left: F.rite.turns, hurt: 0 };
        w.emit({ kind: 'rite_start', who: e.id, ally: a.id, ...xy(a), turns: F.rite.turns });
        return true;
      }
      const goal = all.find((q) => dist(q, e) <= F.rite.seek);
      return !!goal && !near(w, e, w.s.hero) && !!kit.moveToward(w, e, [cell(goal)]);
    }
    /* true — ход ушёл на ритуал. */
    function rite(w, f, e) {
      const a = w.s.camp.allies.find((q) => q.id === f.rite.ally);
      if (!a || !a.down || !near(w, e, a)) { breakRite(w, f, a && a.down ? 'push' : 'tea'); return false; }
      strikes(w, f, e);
      f.rite.left--;
      if (f.rite.left > 0) {
        w.emit({ kind: 'rite_step', who: e.id, ally: a.id, left: f.rite.left });
        return true;
      }
      const rng = M.createRng(w.s.seed + '|rite|' + a.id);
      const cells = [xy(a), ...rng.shuffle(around(w, cell(a)).filter((c) => w.tiles[c] === M.FLOOR && !w.solid(c)).map(point)).slice(0, F.rite.stains)];
      a.lost = true;
      f.rite = null;
      f.dark.cd.rite = w.s.turn + F.rite.every;
      f.graves = [...f.graves, { ally: a.id, ...xy(a), cells }];
      w.who[cell(a)] = null;
      w.emit({ kind: 'rite_done', who: e.id, ally: a.id, ...xy(a), cells: cells.map(xy) });
      return true;
    }

    // ---------- зелье ----------

    function retire(w, f, e) {
      const { dark } = f;
      if (!f.night || dark.drank || e.hp > e.maxHp * F.potion.below) return false;
      dark.back = (dark.back || 0) + 1;
      if (dist(e, w.s.hero) < F.potion.apart && dark.back <= F.potion.steps && kit.stepAway(w, e)) return true;
      strikes(w, f, e);
      dark.drank = f.drink = true;
      w.emit({ kind: 'dark_drink', stage: 'start' });
      return true;
    }
    function drinkUp(w, f, e) {
      strikes(w, f, e);
      f.drink = false;
      w.emit({ kind: 'dark_drink', stage: 'done' });
      w.restore(e, F.potion.heal + (has(f.dark, 'potion') ? F.powers.potion : 0), 'potion', e.id);
    }

    // ---------- Росток: приёмы арены и сгустки ----------

    const grass = (w, f) => { const closed = new Set(f.ring.map(cell)); return (p) => M.inside(p.x, p.y, w.s.map) && w.tiles[cell(p)] === M.FLOOR && !closed.has(cell(p)); };
    function layTrick(w, f) {
      const trick = f.tricks[0];
      const { hero, map } = w.s;
      const free = grass(w, f);
      const clear = (p) => free(p) && !w.solid(cell(p));
      let cells = [];
      let [dx, dy] = [0, 0];
      if (trick === 'wind') {
        [dx, dy] = w.pick(DIRS4);
        for (let c = 0; c < map.tiles.length; c++) { const p = point(c); if (clear(p) && Math.abs(dx ? p.y - hero.y : p.x - hero.x) <= F.wind.half) cells.push(p); }
      } else if (trick === 'water') {
        for (let y = -F.water.r; y <= F.water.r; y++) for (let x = -F.water.r; x <= F.water.r; x++) { const p = { x: hero.x + x, y: hero.y + y }; if (Math.abs(x) + Math.abs(y) <= F.water.r + 1 && clear(p)) cells.push(p); }
      } else {
        [dx, dy] = w.pick(DIRS4);
        const back = lineTo(w, hero, -dx, -dy, 99).filter(free).reverse();
        cells = [...back, xy(hero), ...lineTo(w, hero, dx, dy, 99).filter(free)];
        if (cells.length < 3 || !AI.escapable(w, cells, F.warn)) return false; // повторит через ход
      }
      if (!cells.length) return false;
      f.tricks = [...f.tricks.slice(1), trick];
      f.marks.push({ trick, cells, turns: F.warn, dx, dy });
      w.emit({ kind: 'arena_mark', trick, cells: cells.map(xy), turns: F.warn, ...(dx || dy ? { dx, dy } : {}) });
      return true;
    }
    const TRICK = {
      /* Несёт героя и врагов на две клетки по ветру; в огонь, на шипы и под объявленный удар не заносит. */
      wind(w, m) {
        const bodies = [w.s.hero, ...w.s.enemies.filter((e) => !e.disguised && w.movable(e))].filter((b) => inside(m.cells, b))
          .sort((a, b) => (b.x - a.x) * m.dx + (b.y - a.y) * m.dy || cell(a) - cell(b));
        for (const b of bodies) for (let k = 0; k < F.wind.far && b.hp > 0 && !w.s.over; k++) {
          const to = { x: b.x + m.dx, y: b.y + m.dy };
          const c = cell(to);
          if (!M.inside(to.x, to.y, w.s.map) || !w.canShove(to, b) || w.dropAt(c) || w.isTrap(c) || w.fire[c] || w.infected[c]) break;
          if (b !== w.s.hero) w.shoved(b, to);
          else if (AI.fairShove(w, to) && !threats(w).some((q) => q.cells.has(c))) w.throwHero(to, 'pushed');
          else break;
        }
      },
      /* Гасит огонь и сбивает с толку: следующий удар с помехой, а Тёмному срывает задуманное. */
      water(w, m) {
        for (const p of m.cells) w.douse(cell(p));
        for (const b of [w.s.hero, ...w.s.enemies.filter((e) => !e.disguised)]) if (inside(m.cells, b)) w.stagger(b);
      },
      cart(w, m) {
        if (inside(m.cells, w.s.hero)) w.areaHit({ id: 'final_cart' }, F.cart.dmg, F.cart.dc, 'final_cart');
        if (w.s.over) return;
        const total = w.dice('damage', 'final_cart', 'area', F.cart.dmg);
        blast(w, new Set(m.cells.map(cell)), total, 'final_cart');
        for (const e of w.s.enemies.filter((q) => !q.disguised && inside(m.cells, q))) if (!w.s.over && e.hp > 0) w.hurtEnemy(e, total, 'final_cart', 'final_cart');
      },
    };
    function tickTricks(w, f) {
      for (const m of f.marks.slice()) {
        if (--m.turns > 0) continue;
        f.marks = f.marks.filter((q) => q !== m);
        w.emit({ kind: 'arena_act', trick: m.trick, cells: m.cells.map(xy) });
        TRICK[m.trick](w, m);
        if (w.s.over) return;
      }
      if (f.part === 2 && !f.marks.length && !f.ringMark && w.s.turn >= f.next.trick && layTrick(w, f)) f.next.trick = w.s.turn + F.every.trick;
    }

    const bodyAt = (w, p) => { const b = w.who[cell(p)]; return !b || b.camp === 'pot' || b.type === 'drake' ? null : b === w.s.hero ? 'hero' : b.camp ? b.ally : b.id || null; };
    function mood(w, f, id, up) {
      f.moods = [...f.moods.filter((q) => q.id !== id), { id, up, left: F.clot.turns }];
      const e = w.s.enemies.find((q) => q.id === id);
      const a = w.s.camp.allies.find((q) => q.id === id);
      if (up) {
        const b = id === 'hero' ? w.s.hero : a && !a.down ? a : null;
        if (b) w.restore(b, F.clot.heal, 'clot', id);
        if (e) e.buff = Math.max(e.buff || 0, F.clot.turns);
      } else if (e) { e.buff = 0; w.stagger(e); }
    }
    function tickClots(w, f) {
      for (const q of f.moods) q.left--;
      f.moods = f.moods.filter((q) => q.left > 0);
      for (const c of f.clots.slice()) {
        const drop = () => { f.clots = f.clots.filter((q) => q !== c); };
        if (c.in > 0) {
          if (--c.in > 0) continue;
          const id = bodyAt(w, c);
          w.emit({ kind: 'clot_land', id: c.id, color: c.color, ...xy(c), on: id });
          if (c.color === 'purple') { drop(); if (id !== null) mood(w, f, id, false); continue; }
        }
        const id = bodyAt(w, c);
        if (id !== null) {
          drop();
          w.emit({ kind: 'clot_take', id: c.id, who: id });
          mood(w, f, id, true);
        } else if (--c.left <= 0) { drop(); w.emit({ kind: 'clot_fade', id: c.id }); }
      }
      if (f.part !== 2 || f.ringMark || w.s.turn < f.next.clot || f.clots.length >= F.clot.most) return;
      const { hero } = w.s;
      const color = f.made % 2 ? 'purple' : 'green';
      let at = xy(hero);
      if (color === 'green') {
        const free = grass(w, f);
        const ways = AI.field([cell(hero)], (c) => free(point(c)) && !w.solid(c), w, -1, 5);
        const spots = [];
        for (let c = 0; c < ways.length; c++) if (ways[c] >= 2 && !w.who[c] && !w.obj[c] && !w.fire[c]) spots.push(c);
        if (!spots.length) return;
        at = point(w.pick(spots));
      }
      const id = 'clot' + ++f.made;
      f.next.clot = w.s.turn + F.every.clot;
      f.clots.push({ id, color, ...at, in: 1, left: F.clot.lies });
      w.emit({ kind: 'clot_mark', id, color, ...at });
    }

    // ---------- конец хода ----------

    function after(w) {
      const f = finalOf(w);
      if (!f || w.s.over) return;
      w.ticked = true; // дальше считаем так, будто ход Тёмного уже был
      for (const { id, ...way } of contain(w, f)) w.emit(w.s.camp.allies.some((a) => a.id === id) ? { kind: 'ally_move', id, ...way } : { kind: 'move', who: id, ...way, how: 'pushed' });
      tickRing(w, f);
      tickTricks(w, f);
      if (w.s.over) return;
      tickClots(w, f);
      const e = darkOf(w);
      if (!e || w.s.over) return;
      if (f.glow && --f.glow.left <= 0) f.glow = null;
      const cap = Math.floor(e.maxHp * F.parts[1]);
      if (f.hidden && f.dark.hitAt !== w.s.turn && e.hp < cap) e.hp = Math.min(cap, e.hp + F.night.heal); // молча: где он, не видно
      if (f.part < 3 && !f.ringMark && e.hp <= e.maxHp * F.parts[f.part - 1]) startPart(w, f, e, f.part + 1);
      veil(w, f, e);
    }

    return { begin, after, threats, soak, hurt, jolt, raised, fell, reveal, smells, lightUp, core, litAt };
  }

  // ---------- особые удары Тёмного (исполняет Combat.landTelegraph) ----------

  Object.assign(AI.STRIKES, {
    dark_rush(w, e, cells) {
      const { hero } = w.s;
      let to = null;
      let met = false;
      for (const p of cells) {
        const c = cell(p);
        if (same(p, hero)) { met = true; break; }
        if (w.who[c] || w.solid(c) || w.tiles[c] !== M.FLOOR || w.fire[c]) break;
        to = p;
      }
      if (to) w.moveEnemy(e, xy(to), 'charge');
      if (met && !w.s.over) w.areaHit(e, bonus(e, F.rush.dmg), F.rush.dc, 'dark_rush');
    },
    dark_volley(w, e, cells) {
      if (inside(cells, w.s.hero)) w.areaHit(e, bonus(e, F.volley.dmg), F.volley.dc, 'dark_volley');
    },
  });
  AI.ROOTED.add('dark_rush');
  AI.ROOTED.add('dark_volley');
  const bonus = (e, [n, sides, plus]) => [n, sides, plus + (e.own ? e.own.dmg : 0)];

  // ---------- мох ----------

  const MOSS = 'moss';
  /* Почему мох сейчас не положить; null — можно. herbs — сколько обычных трав идёт с ним. */
  function mossRefusal(w, byPot) {
    const { camp } = w.s;
    if (!camp.moss) return 'no_herb';
    if (!lastRest(w)) return 'moss_keep';
    if (!byPot) return 'not_by_pot';
    return camp.pot.moss ? 'pot_busy' : null;
  }
  function steep(w) {
    const { camp } = w.s;
    camp.moss = false;
    camp.pot.moss = true;
    w.emit({ kind: 'moss_in', ...xy(camp.pot) });
  }
  /* brew с мхом в списке: он третий, поверх двух обычных трав. */
  function brew(w, herbs, byPot, plain) {
    const rest = herbs.filter((h) => h !== MOSS);
    const no = herbs.length - rest.length > 1 ? 'no_herb' : mossRefusal(w, byPot) || (rest.length !== 2 ? 'moss_third' : null);
    if (no) return { no };
    const out = plain(w, { herbs: rest });
    if (out === true) steep(w);
    return out;
  }
  /* moss: добавить в уже варящийся или готовый чай из двух трав. */
  function moss(w, byPot) {
    const { pot } = w.s.camp;
    const no = mossRefusal(w, byPot);
    if (no) return { no };
    const herbs = pot.brewing ? pot.brewing.herbs.length : pot.ready ? pot.ready.split('_').length : 0;
    if (herbs !== 2) return { no: 'moss_third' };
    steep(w);
    return true;
  }
  function drank(w) {
    const { camp } = w.s;
    if (!camp.pot.moss) return;
    camp.pot.moss = false;
    lastRest(w);
    if (camp.final) camp.final.moss = true;
    w.emit({ kind: 'moss_tea' });
  }

  const moodOf = (state, id) => (on(state) && state.camp.final.moods.find((q) => q.id === id)) || null;
  const swing = (state, id, n) => { const q = moodOf(state, id); return q ? (q.up ? n : -n) : 0; };
  const mind = (state) => swing(state, 'hero', F.clot.hit);
  const ward = (state, a) => swing(state, a.id, F.clot.ac);

  /* Котелок опрокинут: чай пропал, а мох вернулся герою в сумку — хорошая концовка от одного удара не пропадает. */
  function spare(w) {
    const { camp } = w.s;
    camp.moss = true;
    w.emit({ kind: 'moss_back', ...xy(camp.pot) });
  }

  return { create, NAMES, ROOTS, DARK, MOSS, POWERS, clone, on, enlist, legacy, recordOf, numbers, stats, eve, fetch, fetches, shut, visit, lastRest, brew, moss, spare, drank, mind, ward };
});
