/* Переходы между лагерем и биомами (docs/biomes.md): срезы состояния, постройка биома, что было без героя. Логика без DOM.
 * Создаёт Combat; подключать после biomes.js, до combat.js. Браузер: глобал Places. Node: require('./places.js').
 *
 * state.place — где герой: 'camp' или id биома; нет поля — 'camp' (старое сохранение, обычное подземелье).
 * state.places { id места: срез } — прочие посещённые места. Срез не правят и в clone не копируют: войдя, герой получает копию, а сам срез уходит.
 *   Срез: turn — ход ухода; поля карты (KEYS); camp { bushes, fx } — то в state.camp, что привязано к карте. Остальное общее: герой, котелок, стража,
 *   травы, чай, полёт, налёт, записки, nextId, жребий.
 *
 * due(w, action, from) → id места, куда уводит клетка под героем, или null. Уводит, когда герой сам на неё пришёл или ждёт на ней (если его туда сдвинули).
 * cross(w, to, how) — генератор: после каждого yield экран может передохнуть, итог в самом w. how: 'walk' — пешком, 'drake' — принёс дракошка, к котелку.
 *   Враги покинутого места прекращают погоню и приёмы. В новом: враги доживают пропущенное (Camp.back), лагерь в налёт — ещё и последние
 *   Rules.CAMP.away.raid ходов настоящими правилами без героя (World.siegeTurn). Ближе away.calm клеток к вошедшему никого нет; в этот ход никто не ходит (w.woke).
 *   Уход в лагерь: волки, что гнались, покидают локацию и придут с налётом (camp-squads.js, «Следопыты»); в срезе их уже нет.
 * СОБЫТИЯ: place { to, from, how, first, missed, x, y } — всё, что в событиях после него, уже на новой карте; дракошка опускает без drake_carry.
 *   away { turns, tipped, down, won, foes } — вернулся в лагерь: опрокинут ли котелок, сбит ли кто из стражи (fallen [id] — кого сбили), перебиты ли налётчики (награда — в конце хода),
 *   сколько налётчиков осталось. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'), require('./camp.js'), require('./biomes.js'), require('./camp-items.js'));
  else root.Places = factory(root.MapGen, root.Rules, root.AI, root.Camp, root.Biomes, root.CampItems);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI, Camp, Biomes, CampItems) {
  'use strict';

  const { dist, cell, point } = AI;
  const A = R.CAMP.away;
  const KEYS = ['map', 'enemies', 'corpses', 'fires', 'infection', 'smoke', 'goo', 'acid', 'swollen', 'lurkers', 'dragonFire', 'dragonCd', 'itemFound', 'exitOpen'];
  const CAMP_KEYS = ['bushes', 'fx'];
  const placeOf = (state) => state.place || 'camp';
  const some = (from, keys) => Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));

  function create({ World, makeEnemy, prepareMap, clone }) {
    function due(w, action, from) {
      const { hero, map, over } = w.s;
      if (!w.s.camp || over || !map.exits || Camp.Final.shut(w.s)) return null;
      const exit = map.exits.find((q) => dist(q, hero) === 0);
      return exit && (dist(from, hero) > 0 || action.type === 'wait') ? exit.to : null;
    }

    /* Герой уходит в to: погоня и приёмы сорваны, чужого на нём не остаётся. Вернёт тех, кто ушёл по его следу. */
    function leave(w, to) {
      const { s } = w;
      const { hero } = s;
      const pack = to === 'camp' ? Camp.chasers(w) : [];
      Biomes.fx.leave(w);
      CampItems.leave(w);
      for (const e of s.enemies) {
        Object.assign(e, { telegraph: null, open: false, hurt: false, sniped: false });
        for (const k of ['rally', 'pinned', 'fear', 'low', 'prone', 'retreated', 'winded', 'warm', 'prey', 'lured']) if (e[k]) e[k] = k === 'warm' || k === 'prey' || k === 'rally' ? null : k === 'fear' || k === 'lured' ? 0 : false;
        if (e.line) e.line = null; // леска удильщика
        if (e.rests) e.rests = 0;
        if (e.raid === undefined && !['sleep', 'patrol', 'eat'].includes(e.mode) && !e.disguised && e.type !== 'cocoon' && !pack.includes(e)) AI.kit.goHome(e);
      }
      if (hero.heldBy !== null) w.emit({ kind: 'release', who: hero.heldBy, target: 'hero' });
      Object.assign(hero, { heldBy: null, mired: false, freeStep: false, sweep: null, surge: false });
      if (hero.run) hero.run = null;
      if (pack.length) s.enemies = s.enemies.filter((e) => !pack.includes(e));
      s.places = { ...s.places, [placeOf(s)]: { turn: s.turn, ...some(s, KEYS), camp: some(s.camp, CAMP_KEYS) } };
      return pack;
    }
    /* Положить в состояние срез (уже свою копию); чего в нём нет — тому на новой карте взяться неоткуда. */
    function lay(s, slice) {
      for (const k of KEYS) s[k] = slice[k] === undefined ? (['dragonFire'].includes(k) ? null : k === 'dragonCd' ? 0 : ['itemFound', 'exitOpen'].includes(k) ? false : []) : slice[k];
      for (const k of CAMP_KEYS) s.camp[k] = slice.camp[k];
      if (s.camp.fx === undefined) delete s.camp.fx;
      M.useMap(s.map);
    }
    function load(s, id) {
      const { [id]: slice, ...rest } = s.places;
      const { turn, camp, ...own } = slice;
      const copy = clone({ ...s, ...own, camp: { ...s.camp, ...camp } });
      lay(s, { ...copy, camp: copy.camp });
      s.places = rest;
      return s.turn - turn;
    }
    /* Биом впервые: карта и обитатели — от зерна забега, свой жребий; остальной забег не сдвигается. */
    function* found(s, id) {
      const rng = M.createRng(s.seed + '|biome|' + id + '|foes');
      const map = prepareMap(yield* Biomes.building(id, s.seed), s);
      yield;
      const { spawn } = map;
      delete map.spawn;
      M.useMap(map);
      lay(s, {
        map, enemies: spawn.map((e) => makeEnemy(s, e, rng)), goo: (map.goo || []).map((p) => ({ x: p.x, y: p.y, left: R.CAMP.goo })),
        camp: { bushes: map.camp.bushes.map((b, i) => ({ id: id + (i + 1), x: b.x, y: b.y, herb: b.herb, picked: false })) },
      });
      s.place = id;
      s.camp.fx = Biomes.init(s, id);
    }

    /* Огонь, дым и слизь без героя догорают и сохнут сами. */
    function age(s, missed) {
      for (const k of ['fires', 'smoke', 'goo', 'infection', 'acid']) s[k] = (s[k] || []).filter((q) => q.left === undefined || q.left > missed).map((q) => (q.left === undefined ? q : { ...q, left: q.left - missed }));
      s.swollen = [];
    }

    /* Клетка рядом с выходом, куда герой ступит. */
    function doorstep(w, exit) {
      const ok = (c) => w.tiles[c] === M.FLOOR && !w.solid(c) && !(w.who[c] && w.who[c].camp);
      const f = AI.field([cell(exit)], ok, w);
      let best = -1;
      for (let c = 0; c < f.length; c++) if (f[c] > 0 && !w.isTrap(c) && !w.fire[c] && !w.infected[c] && (best < 0 || f[c] < f[best])) best = c;
      return best < 0 ? { x: exit.x, y: exit.y } : point(best);
    }
    /* Всех, кто ближе calm клеток к p, — на ближайшее дальнее место, лучше такое, что герою не видно. */
    function clear(w, p) {
      const { hero, enemies } = w.s;
      for (const e of enemies.filter((q) => dist(q, p) <= A.calm).sort((a, b) => a.id - b.id)) {
        const land = AI.terrain(w, e);
        const near = AI.field([cell(e)], (c) => w.tiles[c] === M.FLOOR && !w.solid(c), w);
        const view = w.fovFrom(p);
        let best = -1;
        let worth = Infinity;
        for (let c = 0; c < near.length; c++) {
          if (w.who[c] || !land(c) || dist(point(c), p) <= A.calm || (w.s.map.exits || []).some((q) => cell(q) === c)) continue;
          const n = (near[c] < 0 ? 1000 : near[c]) + (view[c] ? 100 : 0);
          if (n < worth) { worth = n; best = c; }
        }
        if (best < 0) continue;
        w.place(e, point(best));
        if (e.type !== 'cocoon' && e.mode === 'sleep') e.home = point(best);
      }
      w.who[cell(hero)] = hero;
    }

    /* Последние ходы налёта — без героя. Мир на каждый ход свежий: его таблицы живут один ход. */
    function* siege(w, missed) {
      const { s } = w;
      const { camp, turn } = s;
      const { raid, call } = camp;
      const was = { lives: camp.pot.lives, down: camp.allies.filter((a) => a.down).map((a) => a.id) };
      let won = false;
      if (raid.active) {
        const turns = Math.min(A.raid, missed, Math.max(1, turn - (raid.since === undefined ? turn - missed : raid.since)));
        const { phase } = call;
        if (phase === 'to') { call.phase = null; w.index(); } // пока отряды шли, дракошка был здесь
        Camp.muster(w, turns, missed);
        for (let k = turns; k > 0 && !s.over; k--) {
          if (!Camp.raiders(s)) break;
          s.turn = turn - k;
          const now = new World(s);
          now.absent = true;
          now.siegeTurn();
          yield;
        }
        s.turn = turn;
        call.phase = phase;
        won = !Camp.raiders(s);
      }
      const fallen = camp.allies.filter((a) => a.down && !was.down.includes(a.id)).map((a) => a.id);
      return { tipped: camp.pot.lives < was.lives, down: fallen.length > 0, fallen, won, foes: raid.active ? Camp.raiders(s) : 0 };
    }

    function* cross(w, to, how) {
      const { s } = w;
      const { hero } = s;
      const from = placeOf(s);
      const first = to !== 'camp' && !(s.places && s.places[to]);
      if (to !== 'camp') Camp.Final.visit(s, to);
      const pack = leave(w, to);
      let missed = 0;
      if (first) {
        yield* found(s, to);
        s.camp.seen = [...(s.camp.seen || []), to];
      } else {
        missed = load(s, to);
        s.place = to;
        age(s, missed);
      }
      yield;
      const exit = (s.map.exits || []).find((q) => q.to === from) || (s.map.exits || [])[0] || s.map.start;
      Object.assign(hero, { x: exit.x, y: exit.y });
      w.index();
      const said = w.events;
      w.events = [];
      const news = to === 'camp' ? yield* siege(w, missed) : null;
      w.events = [];
      w.absent = false;
      w.index();
      Object.assign(hero, doorstep(w, exit));
      w.index();
      if (to !== 'camp') Biomes.fx.back(w, missed);
      Camp.back(w, missed);
      w.index();
      w.events = said;
      yield;
      if (to === 'camp') {
        if (s.camp.call.phase === null) settleDrake(w);
        Camp.relieve(w);
      }
      if (how === 'drake') Camp.land(w);
      else clear(w, hero);
      w.homing = false;
      w.arrived = true;
      w.woke = new Set(s.enemies.map((e) => e.id));
      w.fov = null;
      w.emit({ kind: 'place', to, from, how, first, missed, x: hero.x, y: hero.y });
      if (news) w.emit({ kind: 'away', turns: missed, ...news });
      if (pack.length) Camp.join(w, from, pack);
    }
    /* Пока его не было, на место дракошки мог встать враг: дракошка садится рядом. */
    function settleDrake(w) {
      const a = w.s.camp.allies.find((q) => q.type === 'drake');
      if (w.s.enemies.some((e) => dist(e, a) === 0)) { w.index(); w.who[cell(a)] = w.s.enemies.find((e) => dist(e, a) === 0); Camp.alight(w); }
    }

    return { due, cross };
  }

  return { KEYS, CAMP_KEYS, placeOf, create };
});
