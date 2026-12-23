/* Подвижные враги (docs/release-3.md): Крючник (hookman), Налётчица (raider) и особенность «Зоркий» (keen) у скелета-лучника.
 * Числа — в rules.js. Своего состояния модуль не держит; w — мир из combat.js, kit — общие приёмы из ai.js.
 * Браузер: глобал Movers (после mapgen и rules, до ai). Node: require('./movers.js'). Наружу его выдаёт ai.js: AI.Movers.
 *
 * Поля Крючника: hookAt — ход, когда крюк объявлен; back — зацепил героя, следующим ходом отойдёт; lined — в прошлый ход выходил на линию.
 * Поля Налётчицы: winded — отбежала и ближайший ход отдыхает; retreated — после отскока героя ещё не била.
 * Она открыта (open) и до отдыха, и после него — до своего следующего дела: иначе мечник не успевал бы дойти.
 * Поля Зоркого: rank — этаж, по нему его прибавки; shown — до какого хода включительно его клетку видно после выстрела из темноты. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'));
  else root.Movers = factory(root.MapGen, root.Rules);
})(typeof self !== 'undefined' ? self : this, function (M, R) {
  'use strict';

  const { W, H, WALL, FLOOR } = M;
  const N = W * H;

  function create(kit) {
    const { DIRS8, near, around, dist, cell, point, corner, dirTo, aligned, field, terrain, openSteps, approach, seals, areaAt,
      announce, escapable, isChoke, trait } = kit;
    const onHero = (w, cells) => cells.some((p) => dist(p, w.s.hero) === 0);
    const done = (w, e) => w.s.over || w.moved || e.hp <= 0;

    /* Отбежать на back[0]–back[1] шагов и встать в 2–3 клетках от героя, куда он дойдёт за столько же шагов.
     * В узком проходе и в тупике отбегать некуда. far — подальше и на линию, иначе куда придётся. true — отбежал. */
    function retreat(w, e, back, far) {
      const { hero } = w.s;
      const here = cell(e);
      if (isChoke(w, here) || e.pinned || (w.goo[here] && !e.mired)) return false;
      const land = terrain(w, e);
      const free = (c) => land(c) && !w.who[c];
      const mine = field([here], free, w);
      const his = field([cell(hero)], (c) => free(c) || c === here, w);
      const spots = [];
      for (let c = 0; c < N; c++) {
        const d = dist(point(c), hero);
        if (mine[c] < back[0] || mine[c] > back[1] || d < 2 || d > 3 || his[c] < 2 || his[c] > 3) continue;
        if (w.heroSees(c) && !areaAt(w, c, e) && !seals(w, c)) spots.push(c);
      }
      if (!spots.length) return false;
      const worth = (c) => dist(point(c), hero) * 2 + (aligned(point(c), hero) ? 1 : 0);
      w.moveEnemy(e, point(far ? spots.reduce((a, b) => (worth(b) > worth(a) ? b : a)) : w.pick(spots)), 'dash');
      return !done(w, e) && dist(e, hero) > 1; // «Страж» или стрела могли не пустить
    }

    // ---------- Крючник ----------

    /* Линия крюка из from через героя: до преграды, но не дальше range. null — героя не достать. Яму и масло на пути не замечает. */
    function hookLine(w, e, from) {
      const { hero } = w.s;
      const d = dist(from, hero);
      if (d < 2 || d > R.HOOKMAN.range || !aligned(from, hero)) return null;
      const [dx, dy] = DIRS8[dirTo(from, hero)];
      const cells = [];
      for (let k = 1; k <= R.HOOKMAN.range; k++) {
        const p = { x: from.x + dx * k, y: from.y + dy * k };
        const c = cell(p);
        if (w.tiles[c] !== FLOOR || corner(w, c - dy * W - dx, c) >= 0 || (w.solid(c) && !w.isPit(c)) ||
          (w.who[c] && w.who[c] !== hero && w.who[c] !== e)) break;
        cells.push(p);
      }
      return onHero(w, cells) ? cells : null;
    }
    function throwHook(w, e) {
      const line = w.meleeCount(e) < R.AI.maxMelee && hookLine(w, e, e);
      if (!line || !announce(w, e, 'hook', line, 1)) return false;
      e.hookAt = w.s.turn;
      return true;
    }
    function hookman(w, e) {
      const { hero } = w.s;
      const Q = R.HOOKMAN;
      const { back, lined } = e;
      e.back = e.lined = false;
      if (back && retreat(w, e, Q.back, true)) return;
      if (done(w, e)) return;
      if (near(w, e, hero)) return w.strike(e);
      const ready = e.hookAt === undefined || w.s.turn - e.hookAt >= Q.every;
      if (ready && throwHook(w, e)) return;
      if (!e.sniped && !ready && dist(e, hero) <= 3) return; // сматывает крюк
      if (!e.sniped && ready && !lined && !hookLine(w, e, e)) { // выйти на линию, не отдаляясь
        const spot = openSteps(w, e).filter((c) => dist(point(c), hero) <= dist(e, hero) && hookLine(w, e, point(c)))[0];
        if (spot !== undefined) {
          e.lined = true;
          return w.moveEnemy(e, point(spot));
        }
      }
      return approach(w, e);
    }
    /* Подтягивает себя: до героя или, если тот ушёл, до конца линии. Яма — падает, масло и огонь на пути — горит. */
    function hook(w, e, cells) {
      const { hero } = w.s;
      if (dist(e, cells[0]) !== 1) return;
      const [dx, dy] = DIRS8[dirTo(e, cells[0])];
      const path = [];
      for (const p of cells) {
        const c = cell(p);
        if (w.who[c] || w.tiles[c] !== FLOOR || (w.solid(c) && !w.isPit(c)) || corner(w, c - dy * W - dx, c) >= 0) break;
        path.push(p);
        if (w.isPit(c)) break;
      }
      const last = path[path.length - 1];
      if (last) {
        w.moveEnemy(e, last, 'dash');
        if (done(w, e) || dist(e, last) > 0) return; // пригвоздили
        if (w.isPit(cell(last))) {
          w.emit({ kind: 'fall', who: e.id, x: e.x, y: e.y });
          return w.kill(e, 'fall');
        }
        const oily = (c) => !!w.obj[c] && w.obj[c].type === 'oil_puddle';
        const hot = path.map(cell).filter((c) => w.fire[c] || oily(c));
        for (const c of hot) w.igniteOil(c, e.type); // крюк высекает искры
        if (hot.length) w.hurtEnemy(e, w.dice('damage', 'fire', e.id, R.FIRE.damage), 'fire', 'fire');
        if (!done(w, e) && w.isTrap(cell(last))) w.hurtEnemy(e, w.dice('damage', 'spikes', e.id, R.SPIKES), 'spikes', 'spikes');
        if (done(w, e)) return;
      }
      if (!onHero(w, cells) || !near(w, e, hero)) return w.expose(e);
      w.strike(e, { dmg: R.HOOKMAN.hook });
      e.back = true;
    }

    // ---------- Налётчица ----------

    /* Свободное место рядом с героем, до которого она добежит за ход; -1 — далеко или занято. */
    function runTo(w, e) {
      if (w.meleeCount(e) >= R.AI.maxMelee || e.pinned || (w.goo[cell(e)] && !e.mired)) return -1;
      const land = terrain(w, e);
      const f = field([cell(e)], (c) => land(c) && !w.who[c], w);
      const spots = around(w, cell(w.s.hero)).filter((c) => f[c] > 0 && f[c] <= R.RAIDER.run && !seals(w, c) && !areaAt(w, c, e));
      return spots.length ? spots.reduce((a, b) => (f[b] < f[a] ? b : a)) : -1;
    }
    function raider(w, e) {
      const { hero } = w.s;
      const caught = e.retreated && near(w, e, hero); // догнали: этот ход дерётся на месте
      e.retreated = false;
      if (!near(w, e, hero)) {
        const spot = runTo(w, e);
        if (spot < 0) return approach(w, e);
        w.moveEnemy(e, point(spot), 'dash');
        if (done(w, e) || !near(w, e, hero)) return;
      }
      if (w.strike(e) === false || done(w, e) || caught || !near(w, e, hero)) return;
      if (!retreat(w, e, R.RAIDER.back, false)) return;
      e.retreated = e.winded = true;
      w.expose(e);
    }
    /* true — отдыхает, хода нет. После отдыха снова в деле и больше не открыта. */
    function resting(e) {
      if (e.type !== 'raider' || !e.open) return false;
      if (e.winded) { e.winded = false; return true; }
      e.open = false;
      return false;
    }

    // ---------- «Зоркий» ----------

    const keen = (e) => trait(e, 'keen');
    /* Прибавки по этажу — при создании; бьёт он числами keenStats. */
    function hone(e, floor) {
      e.rank = floor;
      e.hp = e.maxHp = keenStats(e).hp;
    }
    function keenStats(e) {
      const st = R.ENEMIES[e.type];
      const add = R.KEEN.ranks[e.rank];
      if (!add) return st;
      const [n, sides, plus] = st.dmg;
      return { ...st, hp: st.hp + add.hp, atk: st.atk + add.atk, dmg: [n, sides, plus + add.dmg] };
    }
    const keenSight = (e) => (keen(e) ? R.KEEN.sight : 0);
    /* Клетки от стрелка через героя до стены, не дальше его взгляда. */
    function aimLine(w, e) {
      const { hero } = w.s;
      const n = dist(e, hero);
      const cells = [];
      for (let i = 1; i <= R.KEEN.sight; i++) { // счёт клеток как в w.clear
        const p = { x: Math.round(e.x + (hero.x - e.x) * i / n), y: Math.round(e.y + (hero.y - e.y) * i / n) };
        if (!M.inside(p.x, p.y) || w.tiles[cell(p)] === WALL) break;
        cells.push(p);
      }
      return cells;
    }
    /* Герой дальше обычного обзора: прицелиться из темноты. false — слишком далеко или герою некуда уйти с линии. */
    function snipe(w, e) {
      const d = dist(e, w.s.hero);
      if (!keen(e) || d <= R.AI.sight || d > R.KEEN.sight || !w.clear(e, w.s.hero)) return false;
      const cells = aimLine(w, e);
      if (!escapable(w, cells, 1)) return false;
      w.telegraph(e, 'aim', cells, 1, { from: { x: e.x, y: e.y } });
      return true;
    }
    function aim(w, e, cells, { from }) {
      const { hero } = w.s;
      if (dist(from, e) > 0 || !onHero(w, cells) || !w.clear(e, hero)) return; // ушёл с линии или за угол: стрелы нет
      const d = dist(e, hero);
      if (d > R.AI.sight) {
        e.shown = w.s.turn + 1;
        w.emit({ kind: 'glimpse', who: e.id, x: e.x, y: e.y });
      }
      w.strike(e, { ranged: true, adv: d > R.AI.sight || near(w, e, hero) ? -1 : 0 });
    }
    /* Выдал себя выстрелом: клетку видно до конца следующего хода героя, стрелять в неё можно на любом расстоянии. */
    function shown(w, c) {
      const e = w.who[c];
      return !!e && e.shown >= w.s.turn && w.clear(e, w.s.hero);
    }

    return { KINDS: { hookman, raider }, STRIKES: { hook, aim }, resting, hone, keen, keenStats, keenSight, snipe, shown };
  }

  return { create };
});
