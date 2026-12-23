/* Зона без героя замирает (docs/next-level.md, «Скорость на большой карте»): враги стоят, а когда её снова видно — проживают пропущенное.
 * Создаёт модуль camp.js. Числа — Rules.CAMP.still. Браузер: глобал CampStill (после ai, до camp). Node: require('./camp-still.js').
 *
 * camp.still { id зоны: ход, с которого она стоит } — записи нет, значит, зона живёт. e.idle — сколько ходов пропустил этот враг.
 * Зона живёт, пока хоть одну клетку её пола видит герой, стражник или дракошка. Замирают те, чей дом в этой зоне и кто сейчас в ней; гонится за
 *   героем, готовит удар или стоит у огня — живёт как обычно. Ищущие героя бросают поиски и вернутся на место при дохаживании.
 * ПРОБУЖДЕНИЕ (wake) — сразу после действия героя, до врагов. Созревание и лечение — за всё пропущенное, ходьба — за последние walk ходов обычным
 *   ходом врага (AI.takeTurn), только героя никто не видит (w.dream). Кто оказался на виду, встаёт в ближайшее скрытое место, куда успел бы дойти;
 *   нет такого — остаётся, где замер. В этот ход проснувшиеся не ходят: ни удара, ни готового приёма в миг появления.
 * Событие zone_wake { id, missed, foes: [{ id, type, x, y, hp, maxHp, mode }], gone: [id съеденных тел] } встаёт в начало событий хода: переставить
 *   врагов надо раньше, чем герой на глазах у игрока шагнёт и увидит зону.
 *
 * КРЮЧОК ДЛЯ ЭФФЕКТОВ ЗОН. hooks.wake — список функций (w, { id, missed, zone }), наружу — Camp.HOOKS.wake. Зовутся по порядку, один раз за
 *   пробуждение и только при missed > 0, раньше врагов: те доживают уже на новой местности. События крючка встают перед zone_wake.
 *   awake(state, id) — живёт ли зона сейчас: пока нет, эффект не считают вовсе. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'));
  else root.CampStill = factory(root.MapGen, root.Rules, root.AI);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI) {
  'use strict';

  const { dist, cell, point } = AI;
  const S = R.CAMP.still;
  const BUSY = new Set(['chase', 'flee', 'deal']);
  const LOST = new Set(['search', 'investigate']);
  const SLOW = new Set(['slime', 'larva']);

  function create({ sight, lookers }) {
    const hooks = { wake: [] };
    const zonesOf = (map) => (map.zones || []).filter((z) => z.id !== 'camp');
    const within = (z, p) => p.x >= z.x && p.y >= z.y && p.x < z.x + z.w && p.y < z.y + z.h;
    const far = (z, p) => Math.max(z.x - p.x, p.x - z.x - z.w + 1, z.y - p.y, p.y - z.y - z.h + 1, 0);
    const awake = (state, id) => !state.camp || !state.camp.still || state.camp.still[id] === undefined;
    const asleep = (map) => Object.fromEntries(zonesOf(map).map((z) => [z.id, 0]));

    /* Что видно всем вместе; near — только глаза, которым до одной из этих зон рукой подать; null — таких нет. */
    function eyes(w, near) {
      const radius = sight(w.s);
      let out = null;
      for (const p of lookers(w)) {
        if (near && !near.some((z) => far(z, p) <= radius)) continue;
        const f = M.computeFov(p.x, p.y, radius, (x, y) => w.opaque(x, y));
        if (!out) out = f;
        else for (let c = 0; c < f.length; c++) if (f[c]) out[c] = 1;
      }
      return out;
    }
    function shown(w, z, view) {
      if (view) for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) { const c = cell({ x, y }); if (view[c] && w.tiles[c] !== M.WALL) return true; }
      return false;
    }
    /* Пропускает ли враг этот ход. */
    function skips(w, e) {
      if (w.woke && w.woke.has(e.id)) return true;
      const { still } = w.s.camp;
      const z = e.raid === undefined && !BUSY.has(e.mode) && !e.telegraph && !w.fire[cell(e)] && zonesOf(w.s.map).find((q) => within(q, e) && within(q, e.home));
      if (!z || still[z.id] === undefined) { if (e.idle) e.idle = 0; return false; }
      if (LOST.has(e.mode)) AI.kit.goHome(e);
      e.idle = (e.idle || 0) + 1;
      return true;
    }

    /* late — враги в этот ход уже ходили (героя унесло или отбросило). */
    function wake(w, late = 0) {
      const { still } = w.s.camp;
      const list = zonesOf(w.s.map).filter((z) => still[z.id] !== undefined);
      const view = list.length && !w.s.over ? eyes(w, list) : null;
      for (const z of list) if (shown(w, z, view)) rouse(w, z, late);
    }
    /* Конец хода: кого больше не видно — замирает. */
    function rest(w) {
      if (w.s.over) return;
      wake(w, 1);
      const { still } = w.s.camp;
      const list = zonesOf(w.s.map).filter((z) => still[z.id] === undefined);
      const view = list.length ? eyes(w, list) : null;
      for (const z of list) if (!shown(w, z, view)) still[z.id] = w.s.turn + 1;
    }

    function rouse(w, zone, late) {
      const { camp, turn } = w.s;
      const missed = turn + late - camp.still[zone.id];
      delete camp.still[zone.id];
      if (missed <= 0) return;
      const said = w.events;
      w.events = [];
      for (const hook of hooks.wake) hook(w, { id: zone.id, missed, zone });
      const foes = w.s.enemies.filter((e) => e.idle > 0 && within(zone, e));
      const view = eyes(w, null);
      const seen = (c) => !!view[c] || dist(point(c), w.s.hero) <= 2;
      const from = new Map(foes.map((e) => [e, cell(e)]));
      const bodies = w.s.corpses.map((k) => k.id);
      for (const e of foes) grow(e);
      gather(foes);
      dream(w, zone, foes, turn + late, seen);
      place(w, foes, from, seen);
      if (!late) w.woke = new Set([...(w.woke || []), ...foes.map((e) => e.id)]);
      for (const e of foes) e.idle = 0;
      w.emit({
        kind: 'zone_wake', id: zone.id, missed, foes: foes.map(({ id, type, x, y, hp, maxHp, mode }) => ({ id, type, x, y, hp, maxHp, mode })),
        gone: bodies.filter((id) => !w.corpse(id)),
      });
      w.events = [...w.events, ...said];
    }
    /* Всё пропущенное время: раны затягиваются, личинка окукливается и становится жуком. */
    function grow(e) {
      e.hurt = false;
      e.hp = Math.min(e.maxHp, e.hp + Math.floor(e.idle / S.heal));
      if (e.type !== 'larva') return;
      e.grown = (e.grown || 0) + e.idle;
      const over = e.grown - S.ripe - (e.id % 4) * S.apart; // зреют вразнобой
      if (over < 0) return;
      const become = (type, more) => {
        const st = R.ENEMIES[type];
        Object.assign(e, { type, hp: st.hp, maxHp: st.hp, xp: st.xp, goal: null, stuck: 0, ...more });
        for (const k of ['traits', 'meal', 'fed', 'rested', 'grown']) delete e[k];
      };
      const left = R.LARVA.hatchTurns - over;
      if (left > 0) become('cocoon', { mode: 'sleep', base: 'sleep', cd: left });
      else become('beetle', { mode: 'patrol', base: 'patrol', cd: 0, home: { x: e.x, y: e.y } });
    }
    /* Бодрые крысы сходятся в одну стаю. */
    function gather(foes) {
      const rats = foes.filter((e) => e.type === 'rats' && e.base !== 'sleep' && e.idle >= S.pack).sort((a, b) => a.id - b.id);
      for (const e of rats.slice(1)) {
        e.home = { ...rats[0].home };
        e.pack = rats[0].pack;
        if (dist(e, e.home) > R.AI.patrolRadius) AI.kit.goHome(e);
      }
    }
    /* Последние ходы — обычным поведением. Еда — только в своей зоне и не на глазах. */
    function dream(w, zone, foes, now, seen) {
      const { s } = w;
      const { corpses, turn } = s;
      const { events, done, moved } = w;
      const turns = Math.min(S.walk, Math.max(0, ...foes.map((e) => e.idle)));
      s.corpses = corpses.filter((k) => within(zone, k) && !seen(cell(k)));
      const others = corpses.filter((k) => !s.corpses.includes(k));
      Object.assign(w, { events: [], done: undefined, dream: true });
      const order = foes.slice().sort((a, b) => a.id - b.id);
      for (let t = turns; t > 0; t--) {
        s.turn = now - t;
        for (const e of order) if (e.idle >= t && w.who[cell(e)] === e) AI.takeTurn(w, e);
        for (const body of s.corpses.filter((k) => k.eaten >= R.RATS.eatTurns)) w.dropCorpse(body, 'eaten');
      }
      const kept = new Set([...others, ...s.corpses]);
      s.corpses = corpses.filter((k) => kept.has(k));
      s.turn = turn;
      Object.assign(w, { events, done, moved, dream: false });
    }
    function place(w, foes, from, seen) {
      const home = new Set(from.values());
      const failed = [];
      for (const e of foes) {
        const start = from.get(e);
        if (cell(e) === start || !seen(cell(e))) continue;
        const steps = Math.floor(Math.min(S.walk, e.idle) / (SLOW.has(e.type) ? 2 : 1));
        const land = AI.terrain(w, e);
        const f = AI.field([start], land, w, -1, steps);
        let best = -1;
        for (let c = 0; c < f.length; c++) {
          if (f[c] < 0 || seen(c) || w.who[c] || !land(c) || (home.has(c) && c !== start)) continue;
          if (best < 0 || dist(point(c), e) < dist(point(best), e)) best = c;
        }
        if (best >= 0) w.place(e, point(best));
        else failed.push(e);
      }
      /* Назад, где замер; занял место другой проснувшийся — он тоже возвращается на своё. */
      const back = (e) => {
        const c = from.get(e);
        if (cell(e) === c) return;
        if (w.who[cell(e)] === e) w.who[cell(e)] = null;
        if (w.who[c]) back(w.who[c]);
        Object.assign(e, point(c));
        w.who[c] = e;
      };
      failed.forEach(back);
    }

    return { hooks, awake, asleep, skips, wake, rest };
  }

  return { create };
});
