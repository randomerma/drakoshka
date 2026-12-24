/* Локация без героя стоит (docs/biomes.md, «Что происходит без героя»): вернулся — враги разом проживают пропущенное.
 * mend(e, turns) — раны, что затянулись у врага за turns ходов; так же лечатся и волки, ждущие налёта в лесу (camp-squads.js).
 * Создаёт модуль camp.js. Числа — Rules.CAMP.still. Браузер: глобал CampStill (после ai, до camp). Node: require('./camp-still.js').
 *
 * back(w, missed) — герой вернулся через missed ходов (places.js). Созревание и лечение — за всё пропущенное, ходьба — за последние walk ходов обычным ходом
 *   врага (AI.takeTurn), только героя никто не видит (w.dream). Кто оказался на виду, встаёт в ближайшее скрытое место, куда успел бы дойти; нет такого —
 *   остаётся, где стоял. e.idle — сколько ходов враг пропустил. Налётчиков это не касается: их налёт доигрывает places.js. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'));
  else root.CampStill = factory(root.MapGen, root.Rules, root.AI);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI) {
  'use strict';

  const { dist, cell, point } = AI;
  const S = R.CAMP.still;
  const SLOW = new Set(['slime', 'larva']);

  const mend = (e, turns) => Math.min(e.maxHp, e.hp + Math.floor(turns / S.heal));

  function create({ sight, lookers }) {
    /* Что видно всем вместе. */
    function eyes(w) {
      const radius = sight(w.s);
      const out = new Uint8Array(w.s.map.w * w.s.map.h);
      for (const p of lookers(w)) M.computeFov(p.x, p.y, radius, (x, y) => w.opaque(x, y)).forEach((v, c) => { if (v) out[c] = 1; });
      return out;
    }
    function back(w, missed) {
      if (missed <= 0) return;
      const foes = w.s.enemies.filter((e) => e.raid === undefined);
      for (const e of foes) e.idle = missed;
      relive(w, foes, w.s.turn);
    }
    /* Враги foes проживают пропущенное (e.idle у каждого) к ходу now. */
    function relive(w, foes, now) {
      const view = eyes(w);
      const seen = (c) => !!view[c] || dist(point(c), w.s.hero) <= 2;
      const from = new Map(foes.map((e) => [e, cell(e)]));
      for (const e of foes) grow(e);
      gather(foes);
      dream(w, foes, now, seen);
      place(w, foes, from, seen);
      for (const e of foes) e.idle = 0;
    }
    /* Всё пропущенное время: раны затягиваются, личинка окукливается и становится жуком. */
    function grow(e) {
      e.hurt = false;
      e.hp = mend(e, e.idle);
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
    /* Последние ходы — обычным поведением. Едят не на глазах. */
    function dream(w, foes, now, seen) {
      const { s } = w;
      const { corpses, turn } = s;
      const { events, done, moved } = w;
      const turns = Math.min(S.walk, Math.max(0, ...foes.map((e) => e.idle)));
      s.corpses = corpses.filter((k) => !seen(cell(k)));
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

    return { back };
  }

  return { create, mend };
});
