/* Финальные боссы 5 этажа, кроме Цепного Палача (он в ai.js): Пряха и Алхимик (docs/elites-bosses.md).
 * Поведение, их приёмы и обстановка: паутина, коконы, едкие лужи, стеллажи с колбами. Числа — в rules.js.
 * Своего состояния модуль не держит; w — мир из combat.js, kit — общие приёмы из ai.js.
 * Браузер: глобал Bosses (после mapgen и rules, до ai). Node: require('./bosses.js'). Наружу его выдаёт ai.js: AI.Bosses.
 *
 * Поля Пряхи: aloft — на потолке, её не достать; fellAt — ход последнего падения; hid — герой прятался.
 * Поля Алхимика: kickCd, flaskCd — перезарядки. У обоих free — перелом на половине здоровья позади, called — сколько порогов зова прошло.
 * Паутина — предмет web_floor с полем left (ходов до распада; без него висит всегда), вязкая, как лужа личинки.
 * Едкие лужи — state.acid [{ x, y, left, by }], by — вид разлившего, у лужи от героя его нет; в быстрой таблице w.infected они отмечены числом 2: враги их обходят, выходом они не считаются. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./rules.js'));
  } else root.Bosses = factory(root.Content, root.MapGen, root.Rules);
})(typeof self !== 'undefined' ? self : this, function (Content, M, R) {
  'use strict';

  const { W, WALL, FLOOR } = M;
  const ACID = 2;
  const FLASKS = ['acid', 'fire', 'smoke'];
  const WEAVERS = new Set(['spinner', 'spiderling']); // в паутине не вязнут

  function create(kit) {
    const { DIRS8, near, around, dist, cell, point, corner, fan, dirTo, areas, leaves, seals, announce, square, approach, bounce,
      stepAway, canSwap, swapPays, sheltered, landing, trample, tick, ready, appear, doors, muster, shift, blast, SMASHED, BREAKS } = kit;
    const S = R.SPINNER;
    const A = R.ALCHEMIST;
    const inside = (w, cells) => cells.some((p) => dist(p, w.s.hero) === 0);
    const webAt = (w, c) => !!w.obj[c] && w.obj[c].type === 'web_floor';

    // ---------- общее ----------

    /* Менять пол так, чтобы не отнять у героя последний выход из-под уже объявленного удара. */
    function gently(w, change, undo) {
      const all = areas(w);
      const had = all.length > 0 && leaves(w, all);
      change();
      if (!had || leaves(w, all)) return true;
      undo();
      return false;
    }
    /* Герой в вязком: шаг из-под удара займёт на ход больше. */
    const lead = (w) => (w.goo[cell(w.s.hero)] && !w.s.hero.mired ? 2 : 1);
    /* Зов мелочи на пороге здоровья: каждый порог один раз. */
    function call(w, e, what, steps, type, spotsOf) {
      const passed = steps.filter((s) => e.hp <= e.maxHp * s.below).length;
      if (passed <= (e.called || 0)) return false;
      const { count } = steps[passed - 1];
      const spots = spotsOf(count);
      if (!spots) { e.called = passed; return false; } // звать больше не из чего
      if (!muster(w, e, what, Array(count).fill(type), spots)) return false;
      e.called = passed;
      e.plain = 0;
      return true;
    }
    /* Перелом на половине здоровья. */
    function turning(w, e) {
      if ((e.type !== 'spinner' && e.type !== 'alchemist') || e.free || e.hp > e.maxHp * (e.type === 'spinner' ? S : A).freeBelow) return;
      e.free = true;
      e.telegraph = null;
      w.emit({ kind: 'phase', who: e.id, id: e.type === 'spinner' ? 'cocoons_burst' : 'potion' });
    }

    // ---------- паутина ----------

    /* Затянуть клетки паутиной. Где лежит что-то кроме мелочи под ногами, горит или шипы — не ложится. */
    function weave(w, cells) {
      const { objects } = w.s.map;
      const done = [];
      for (const p of cells) {
        const c = cell(p);
        const o = w.obj[c];
        if (w.tiles[c] !== FLOOR || w.fire[c] || w.infected[c]) continue;
        if (webAt(w, c)) { if (o.left !== undefined) o.left = S.webTurns; continue; }
        if (o && !Content.OBJECTS[o.type].decor) continue;
        const was = w.goo[c];
        if (!gently(w, () => { w.goo[c] = 1; }, () => { w.goo[c] = was; })) continue;
        w.clearDecor(c);
        const web = { type: 'web_floor', x: p.x, y: p.y, blocks: false, opaque: false, left: S.webTurns };
        objects.push(web);
        w.obj[c] = web;
        w.goo[c] = 1;
        w.anyGoo = true;
        done.push({ x: p.x, y: p.y });
      }
      if (done.length) w.emit({ kind: 'web', cells: done });
    }
    function tear(w, o, cause) {
      w.removeObject(o);
      w.emit({ kind: 'web_out', cells: [{ x: o.x, y: o.y }], cause });
    }
    /* Огонь дошёл до паутины или кокона: сгорает и горит сама. true — это были они. */
    function kindle(w, o, by) {
      if (!o || (o.type !== 'web_floor' && o.type !== 'web_cocoon')) return false;
      const c = cell(o);
      if (o.type === 'web_floor') tear(w, o, 'burned');
      else {
        w.removeObject(o);
        w.emit({ kind: 'break', x: o.x, y: o.y, what: 'web_cocoon' });
      }
      w.ignite([c], S.webFire, by);
      const e = w.who[c];
      if (e && e.type === 'spinner') plunge(w, e);
      return true;
    }
    /* Паутина под Пряхой сгорела: падает и открыта. */
    function plunge(w, e) {
      if (e.hp <= 0 || (e.fellAt !== undefined && w.s.turn - e.fellAt < S.fallGap)) return;
      e.fellAt = w.s.turn;
      e.telegraph = null;
      if (e.aloft) {
        e.aloft = false;
        w.emit({ kind: 'climb', who: e.id, up: false });
        w.hurtEnemy(e, w.dice('damage', 'fall', e.id, S.fall), 'fall', 'fall');
      }
      if (!w.s.over) w.expose(e);
    }

    // ---------- Пряха ----------

    /* «Плевок паутиной»: 3×3, клетки становятся вязкими. */
    function spitWeb(w, e) {
      if (!ready(e, 'webCd') || e.last === 'web' || dist(e, w.s.hero) > S.webRange || w.goo[cell(w.s.hero)]) return false;
      const sq = square(w, e);
      if (!sq || !announce(w, e, 'web', sq.cells, 1)) return false;
      e.webCd = S.webCooldown + 1;
      return true;
    }
    /* «Укол»: замах на три клетки в сторону героя, потом отскок. */
    function sting(w, e) {
      const cells = fan(e, ...DIRS8[dirTo(e, w.s.hero)]).filter((p) => w.tiles[cell(p)] !== WALL);
      return announce(w, e, 'sting', cells, lead(w));
    }
    /* Отскок; к стрелку то и дело заходит с другого бока, чтобы не давать простора. */
    const hop = (w, e) => (w.s.hero.kind === 'bow' && !w.chance(S.clingChance) ? bounce(w, e, S.bounce) : shift(w, e));
    /* На потолок: под ней остаётся паутина, тень показывает, куда упадёт. */
    function climb(w, e) { // исчезает, а не отходит: «Страж» здесь не бьёт, как и у норы Крысиной матери
      const c = cell(e);
      if (!ready(e, 'climbCd') || e.last === 'drop' || dist(e, w.s.hero) > S.dropRange || w.fire[c] || w.infected[c]) return false;
      const fits = landing(w, e);
      const delay = lead(w);
      const sq = square(w, e, (q) => q === cell(w.s.hero) || (fits(q) && !w.solid(q)), delay);
      if (!sq || !announce(w, e, 'drop', sq.cells, delay, { at: sq.at })) return false;
      e.climbCd = (e.free ? S.freeClimbCooldown : S.climbCooldown) + 1;
      e.hid = false;
      weave(w, [e]);
      e.aloft = true;
      w.emit({ kind: 'climb', who: e.id, up: true });
      return true;
    }
    /* Коконы лопаются там, откуда паучата выйдут; разбитые и сожжённые заранее молчат. */
    function hatchery(w, e) {
      return (count) => {
        const all = w.s.map.objects.filter((o) => o.type === 'web_cocoon' && dist(o, e) <= R.SUMMON.reach)
          .sort((a, b) => dist(b, w.s.hero) - dist(a, w.s.hero) || cell(a) - cell(b)).slice(0, count);
        if (!all.length) return null;
        for (const o of all) {
          w.removeObject(o);
          w.emit({ kind: 'break', x: o.x, y: o.y, what: 'web_cocoon' });
        }
        const free = doors(w, e);
        const spots = [];
        for (const o of all) {
          const c = free.filter((q) => !spots.includes(q)).sort((a, b) => dist(point(a), o) - dist(point(b), o) || a - b)[0];
          if (c !== undefined) spots.push(c);
        }
        return spots;
      };
    }
    function spinner(w, e) {
      const { hero } = w.s;
      tick(e, 'webCd', 'climbCd');
      e.aloft = false;
      if (e.free && call(w, e, 'cocoons', S.call, 'spiderling', hatchery(w, e))) return;
      if ((e.hid || sheltered(w, e)) && climb(w, e)) { e.plain = 0; return; }
      if (near(w, e, hero)) {
        const plain = e.plain || 0;
        if ((plain || w.chance(S.stingChance)) && sting(w, e)) { e.plain = 0; return; }
        if (!plain) { e.plain = 1; return w.strike(e); }
        e.plain = 0; // одного простого удара хватит: приём или смена места
        return climb(w, e) || hop(w, e) || w.strike(e);
      }
      e.plain = 0;
      if (spitWeb(w, e)) return;
      if ((e.free || dist(e, hero) > 2) && climb(w, e)) return;
      return approach(w, e);
    }

    // ---------- едкие лужи и колбы ----------

    function pour(w, cells, by = null) {
      const done = [];
      for (const p of cells) {
        const c = cell(p);
        if (w.tiles[c] !== FLOOR || w.solid(c) || w.fire[c] || w.infected[c] === 1) continue;
        const old = (w.s.acid || []).find((q) => cell(q) === c);
        if (old) {
          old.left = A.poolTurns;
          if (by) old.by = by;
          continue;
        }
        if (!gently(w, () => { w.infected[c] = ACID; }, () => { w.infected[c] = 0; })) continue;
        w.s.acid = [...(w.s.acid || []), { x: p.x, y: p.y, left: A.poolTurns, ...(by ? { by } : {}) }];
        done.push({ x: p.x, y: p.y });
      }
      if (done.length) w.emit({ kind: 'acid', cells: done });
    }
    /* Врага столкнули в едкую лужу; хозяин луж к этому не готов. */
    function dunk(w, e) {
      if (w.infected[cell(e)] !== ACID || e.hp <= 0 || w.s.over) return;
      const own = e.type === 'alchemist';
      w.hurtEnemy(e, w.dice('damage', 'acid_pool', e.id, own ? A.dunk : A.pool), 'acid_pool', 'acid_pool');
      if (!own || e.hp <= 0 || w.s.over) return;
      e.telegraph = null;
      w.expose(e);
    }
    /* Стеллаж разбит. dx, dy — куда летят колбы; без них во все стороны. Алхимик, если видит это, бросается спасать остальное. */
    function shatter(w, o, dx = 0, dy = 0) {
      const from = { x: o.x, y: o.y };
      w.changeObject(o, 'broken_flasks');
      w.emit({ kind: 'break', ...from, what: 'flask_shelf' });
      const cells = (dx || dy ? fan(from, dx, dy).filter((p) => corner(w, cell(from), cell(p)) < 0) : around(w, cell(from)).map(point))
        .filter((p) => w.tiles[cell(p)] !== WALL);
      w.emit({ kind: 'splash', from, cells: cells.map((p) => ({ ...p })) });
      for (const e of w.s.enemies.filter((q) => !q.disguised && cells.some((p) => dist(p, q) === 0))) {
        if (w.s.over) return;
        if (e.hp > 0 && !w.walled(e)) w.hurtEnemy(e, w.dice('damage', 'acid_pool', e.id, A.shelf), 'acid_pool', dx || dy ? 'hero' : 'acid_pool');
      }
      if (w.s.over) return;
      if (dx || dy) pour(w, cells.filter((p) => dist(p, w.s.hero) > 0));
      for (const e of w.s.enemies.filter((q) => q.type === 'alchemist' && q.mode === 'chase' && !q.open && dist(q, from) <= A.grief && w.clear(q, from))) {
        e.telegraph = null;
        w.expose(e);
      }
    }
    /* Распад паутины и луж, урон от луж — раз в ход. */
    function upkeep(w) {
      const { s } = w;
      const old = s.map.objects.filter((o) => o.type === 'web_floor' && o.left !== undefined && --o.left <= 0);
      for (const o of old) {
        const b = w.who[cell(o)];
        if (b && b.aloft) o.left = 1; // нить, на которой висит Пряха, держится
        else tear(w, o, 'age');
      }
      if (!s.acid || !s.acid.length) return;
      for (const b of [s.hero, ...s.enemies].filter((q) => w.infected[cell(q)] === ACID)) {
        const total = w.dice('damage', 'acid_pool', b === s.hero ? 'hero' : b.id, A.pool);
        if (b === s.hero) w.hurtHero(total, 'acid_pool', 'acid_pool', false, (s.acid.find((q) => dist(q, b) === 0) || {}).by);
        else if (b.hp > 0) w.hurtEnemy(b, total, 'acid_pool', 'acid_pool');
        if (s.over) return;
      }
      for (const q of s.acid) q.left--;
      const out = s.acid.filter((q) => q.left <= 0);
      s.acid = s.acid.filter((q) => q.left > 0);
      for (const q of out) w.infected[cell(q)] = 0;
      if (out.length) w.emit({ kind: 'acid_out', cells: out.map((q) => ({ x: q.x, y: q.y })) });
    }

    // ---------- Алхимик ----------

    /* Бросает колбу 3×3. Кто спрятался за мебелью — тому кислота: она её разъедает. */
    function lob(w, e) {
      const { hero } = w.s;
      if (!ready(e, 'flaskCd') || dist(e, hero) > A.range) return false;
      const hides = e.hid || sheltered(w, e);
      const list = FLASKS.filter((f) => e.last !== 'flask_' + f && !(f === 'smoke' && w.smoky(hero)));
      const first = hides && list.includes('acid') ? 'acid' : w.pick(list);
      const delay = lead(w);
      const sq = square(w, e, (c) => dist(point(c), e) > 1, delay); // себя не заливает
      if (!sq || !announce(w, e, 'flask_' + first, sq.cells, delay, { from: { x: e.x, y: e.y } })) return false;
      e.flaskCd = (e.free ? A.freeFlaskCooldown : A.flaskCooldown) + 1;
      e.hid = false;
      return true;
    }
    /* Честно ли толкнуть героя на p: не в яму и не тогда, когда ему надо уходить из-под объявленного удара. */
    function fairPush(w, p) {
      return !areas(w).length && !(w.canShove(p, w.s.hero) && w.dropAt(cell(p)));
    }
    /* Вплотную: меняется местами, если это ставит героя в плохое место, иначе отталкивает. Решает состязание. */
    function repel(w, e) {
      const { hero } = w.s;
      if (!ready(e, 'kickCd') || e.last === 'repel') return false;
      const [dx, dy] = DIRS8[dirTo(e, hero)];
      const behind = { x: hero.x + dx, y: hero.y + dy };
      const swap = canSwap(w, e) && (swapPays(w, e) || around(w, cell(e)).some((c) => w.infected[c] || w.fire[c]));
      if (!swap && (!fairPush(w, behind) || (!w.canShove(behind, hero) && w.chance(0.5)))) return false;
      e.kickCd = A.kickCooldown + 1;
      e.last = 'repel';
      if (swap) w.swapHero(e);
      else w.shoveHero(e, behind);
      return true;
    }
    /* Держит дистанцию, но не бегает вечно: шаг прочь — не чаще чем через ход. */
    function backOff(w, e) {
      if (e.retreated || dist(e, w.s.hero) > A.keep) { e.retreated = false; return false; }
      e.retreated = stepAway(w, e);
      return e.retreated;
    }
    /* Стеклянная мелочь под ногами: слизни выходят рядом с ним. */
    const spill = (w, e) => () => doors(w, e).filter((c) => dist(point(c), e) <= A.callRange);
    function alchemist(w, e) {
      const { hero } = w.s;
      tick(e, 'flaskCd', 'kickCd');
      if (e.free && e.hp > e.maxHp * A.brewFloor) { // зелье жжёт изнутри, но само не убьёт
        w.hurtEnemy(e, Math.min(A.brew, e.hp - 1), 'brew', e.id);
        e.hurt = false;
      }
      if (call(w, e, 'flasks', A.call, 'slime', spill(w, e))) return;
      if (near(w, e, hero)) {
        const plain = e.plain || 0;
        if (repel(w, e)) { e.plain = 0; return; }
        if (plain && lob(w, e)) { e.plain = 0; return; }
        if (!plain) { e.plain = 1; return w.strike(e); }
        e.plain = 0;
        return bounce(w, e, A.bounce) || w.strike(e);
      }
      e.plain = 0;
      if (lob(w, e)) return;
      if (!e.threw && dist(e, hero) <= A.range && w.chance(A.vialChance)) { // между колбами — склянка в лицо, не два раза подряд
        e.threw = true;
        return w.strike(e, { ranged: true, dmg: A.vial, what: 'vial' });
      }
      e.threw = false;
      if (backOff(w, e)) return;
      if (dist(e, hero) > A.keep + 1 || hero.kind !== 'bow') return approach(w, e);
      circle(w, e);
    }
    /* От стрелка не стоит на месте: переходит вбок. */
    function circle(w, e) {
      const { hero } = w.s;
      const side = around(w, cell(e)).filter((c) => !w.who[c] && w.tiles[c] === FLOOR && !w.solid(c) && !w.isTrap(c) && !w.fire[c] && !w.infected[c] &&
        !blast(w, e, c) && !seals(w, c) && w.heroSees(c) && dist(point(c), hero) === dist(e, hero));
      return side.length > 0 && w.moveEnemy(e, point(w.pick(side)));
    }

    // ---------- исполнение приёмов: событие strike уже отправлено ----------

    /* После броска Алхимик, выпивший зелье, успевает ещё шаг. */
    const after = (w, e) => {
      w.area = null; // бросок кончился, шаг — его собственный уход
      if (e.free && e.hp > 0 && !e.open && !w.s.over && !w.moved && dist(e, w.s.hero) <= A.keep) stepAway(w, e);
    };
    const STRIKES = {
      web(w, e, cells) {
        if (inside(w, cells)) w.areaHit(e, S.web, S.areaDc, 'web');
        if (w.s.over) return;
        weave(w, cells);
        if (dist(e, w.s.hero) > 1) approach(w, e);
      },
      sting(w, e, cells) {
        const { hero } = w.s;
        if (inside(w, cells)) {
          w.fought = true;
          const outcome = w.attackRoll(e.id, 'hero', R.ENEMIES.spinner.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), w.heroAc(false), w.edge(e));
          if (outcome === 'miss') w.flubEnemy(e);
          else {
            const [n, sides, plus] = S.sting;
            w.hurtHero(w.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), 'sting', e.id);
            if (w.s.over) return;
            Object.assign(hero, { wound: S.poison, woundLeft: S.poisonTurns, woundBy: e.type });
            w.emit({ kind: 'wound', who: 'hero', turns: S.poisonTurns });
          }
          w.prick(e);
        }
        w.area = null; // укол кончился, отскок — уже её собственный уход
        if (e.hp > 0 && !w.s.over && !w.moved) hop(w, e);
      },
      drop(w, e, cells, { at }) {
        const fits = landing(w, e);
        const risk = (c) => (w.isTrap(c) || w.infected[c] ? 1 : 0);
        const to = cells.filter((p) => fits(cell(p)) && !w.solid(cell(p)))
          .sort((a, b) => risk(cell(a)) - risk(cell(b)) || dist(a, at) - dist(b, at) || cell(a) - cell(b))[0];
        e.aloft = false;
        w.emit({ kind: 'climb', who: e.id, up: false });
        if (to && dist(to, e) > 0) appear(w, e, to, 'drop');
        w.wreck(e, cells);
        if (inside(w, cells)) w.areaHit(e, S.drop, S.areaDc, 'drop');
        trample(w, e, cells, S.drop, 'drop');
        if (!w.s.over && w.fire[cell(e)]) plunge(w, e); // приземлилась в огонь
      },
      flask_acid(w, e, cells) {
        if (inside(w, cells)) w.areaHit(e, A.acid, A.areaDc, 'flask_acid');
        if (w.s.over) return;
        burst(w, e, cells);
        for (const p of cells) {
          const o = w.obj[cell(p)];
          if (!o || !SMASHED.has(o.type) || BREAKS.has(o.type)) continue;
          const what = o.type;
          w.changeObject(o, 'rubble');
          w.emit({ kind: 'break', x: p.x, y: p.y, what });
        }
        if (w.s.over) return;
        pour(w, cells, e.type);
        after(w, e);
      },
      flask_fire(w, e, cells) {
        if (inside(w, cells)) w.areaHit(e, A.fire, A.areaDc, 'flask_fire');
        if (w.s.over) return;
        burst(w, e, cells);
        for (const p of cells) w.igniteOil(cell(p), e.type);
        w.ignite(cells.map(cell).filter((c) => !w.solid(c) && !w.infected[c]), A.fireTurns, e.type);
        after(w, e);
      },
      flask_smoke(w, e, cells) {
        if (inside(w, cells)) w.areaHit(e, A.smoke, A.areaDc, 'flask_smoke');
        if (w.s.over) return;
        burst(w, e, cells);
        w.puff(cells.filter((p) => w.tiles[cell(p)] === FLOOR && !w.solid(cell(p))), A.smokeTurns);
        after(w, e);
      },
    };
    /* Колба попала в обстановку: хрупкое бьётся, стеллаж тоже. */
    function burst(w, e, cells) {
      w.wreck(e, cells);
      for (const p of cells) {
        const o = w.obj[cell(p)];
        if (o && o.type === 'flask_shelf' && !w.s.over) shatter(w, o);
      }
    }

    return {
      KINDS: { spinner, alchemist }, STRIKES, WEAVERS, ACID, turning, kindle, tear, dunk, shatter, upkeep, weave, pour,
    };
  }

  return { create };
});
