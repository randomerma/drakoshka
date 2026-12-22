/* Поведение врагов. Решает, что делает существо в свой ход; сами действия (шаг, удар, урон,
 * события) выполняет мир w из combat.js. Своего состояния модуль не держит.
 * Браузер: глобал AI. Node: require('./ai.js').
 *
 * Режимы существа (e.mode): sleep, patrol — не знает о герое; investigate — идёт на шум;
 * chase — преследует; search — потерял и ищет; return — идёт домой;
 * scent, eat — крысы идут к трупу и едят; flee, deal — Гаррик убегает и торгуется. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./rules.js'));
  } else root.AI = factory(root.Content, root.MapGen, root.Rules);
})(typeof self !== 'undefined' ? self : this, function (Content, M, R) {
  'use strict';

  const { W, H, WALL, FLOOR } = M;
  const CHASM = M.CHASM === undefined ? 2 : M.CHASM;
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const STEP = [-W, 1, W, -1];
  const N = W * H;

  const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const cell = (p) => p.y * W + p.x;
  const point = (c) => ({ x: c % W, y: Math.floor(c / W) });
  const interior = (c) => {
    const x = c % W;
    return x > 0 && x < W - 1 && c >= W && c < N - W;
  };
  /* Сторона, в которой b лежит от a. При равенстве осей сохраняет prefer, если та подходит. */
  function dirTo(a, b, prefer = -1) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const h = dx > 0 ? 1 : 3;
    const v = dy > 0 ? 2 : 0;
    if (Math.abs(dx) === Math.abs(dy) && (prefer === h || prefer === v)) return prefer;
    return Math.abs(dx) >= Math.abs(dy) ? h : v;
  }

  // ---------- путь ----------

  /* Запах идёт через ямы и пропасть, но не сквозь стены. */
  function smell(map, x, y) {
    if (M.smellDistances) return M.smellDistances(map, x, y);
    return M.distances(x, y, (i, j) => map.tiles[j * W + i] !== WALL);
  }
  const reached = (d) => d !== undefined && d >= 0 && Number.isFinite(d);

  /* Шаги до ближайшей из целей; pass(c) — можно ли стоять на клетке. */
  function field(goals, pass) {
    const out = new Int16Array(N).fill(-1);
    const queue = [];
    for (const g of goals) if (out[g] < 0) { out[g] = 0; queue.push(g); }
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q];
      for (let d = 0; d < 4; d++) {
        const n = c + STEP[d];
        if (n < 0 || n >= N || out[n] !== -1 || !pass(n)) continue;
        out[n] = out[c] + 1;
        queue.push(n);
      }
    }
    return out;
  }

  const nearFire = (w, c) => STEP.some((s) => w.fire[c + s]);

  /* Куда существо готово наступить по своей воле, если не считать других существ. */
  function terrain(w, e) {
    if (e.type === 'ghost') {
      return (c) => interior(c) && !w.fire[c] && (w.tiles[c] !== FLOOR || !w.solid(c) || w.isPit(c));
    }
    const rat = e.type === 'rats' || e.type === 'rat_mother';
    const germ = e.type === 'microbe';
    return (c) => w.tiles[c] === FLOOR && !w.solid(c) && !w.isTrap(c) && !w.fire[c] &&
      (germ || !w.infected[c]) && !(rat && w.anyFire && nearFire(w, c));
  }

  /* Шаг к ближайшей из целей. Другие существа — преграда; если из-за них прохода нет,
   * встаёт за ними. Возвращает true, если сдвинулся. */
  function moveToward(w, e, goals, extra) {
    const land = terrain(w, e);
    const base = extra ? (c) => land(c) && extra(c) : land;
    const here = cell(e);
    const own = (c) => !w.who[c];
    for (const pass of [(c) => base(c) && (own(c) || c === here), (c) => base(c) || c === here]) {
      const f = field(goals, pass);
      let best = -1;
      for (let d = 0; d < 4; d++) {
        const n = here + STEP[d];
        if (n < 0 || n >= N || f[n] < 0 || !base(n) || !own(n)) continue;
        if (best < 0 || f[n] < f[best]) best = n;
      }
      if (f[here] < 0) continue;
      if (best >= 0 && f[best] < f[here]) return w.moveEnemy(e, point(best));
    }
    return false;
  }

  /* Свободные соседние клетки, на которые существо согласно встать. */
  function openSteps(w, e) {
    const pass = terrain(w, e);
    const here = cell(e);
    return STEP.map((s) => here + s).filter((n) => n >= 0 && n < N && pass(n) && !w.who[n]);
  }

  function stepAway(w, e) {
    const hero = w.s.hero;
    const now = dist(e, hero);
    let best = null;
    for (const c of openSteps(w, e)) {
      const p = point(c);
      const d = dist(p, hero);
      if (d <= now) continue;
      const exits = STEP.filter((s) => terrain(w, e)(c + s) && !w.who[c + s]).length;
      const score = d * 10 + exits;
      if (!best || score > best.score) best = { p, score };
    }
    return !!best && w.moveEnemy(e, best.p);
  }

  /* Идёт вплотную к герою; если там уже трое — занимает место во втором ряду. */
  function approach(w, e) {
    const hero = w.s.hero;
    const h = cell(hero);
    if (w.meleeCount(e) < R.AI.maxMelee) return moveToward(w, e, [h]);
    if (dist(e, hero) === 2) return false;
    const land = terrain(w, e);
    const ring = [];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) !== 2) continue;
        const x = hero.x + dx;
        const y = hero.y + dy;
        if (!M.inside(x, y)) continue;
        const c = y * W + x;
        if (land(c) && !w.who[c]) ring.push(c);
      }
    }
    return ring.length > 0 && moveToward(w, e, ring, (c) => dist(point(c), hero) > 1);
  }

  function melee(w, e) {
    if (dist(e, w.s.hero) === 1) return w.strike(e);
    return approach(w, e);
  }

  // ---------- осведомлённость ----------

  function sees(w, e) {
    const d = dist(e, w.s.hero);
    if (e.mode !== 'chase' && d > w.noticeRange) return false; // плащ теней
    if (e.type === 'ghost') return d <= R.AI.sight; // стены призраку не мешают
    if (e.mode === 'sleep' && d > R.AI.sleepSight) return false;
    return w.heroSees(cell(e));
  }

  function notice(w, e) {
    e.mode = 'chase';
    e.goal = { x: w.s.hero.x, y: w.s.hero.y };
    e.stuck = 0;
    w.emit({ kind: 'notice', who: e.id, x: e.x, y: e.y });
  }

  function goHome(e) {
    e.mode = 'return';
    e.goal = null;
    e.stuck = 0;
  }

  function wander(w, e) {
    const steps = openSteps(w, e);
    if (steps.length) w.moveEnemy(e, point(w.pick(steps)));
  }

  /* Идёт к e.goal; true — пришёл или дороги нет. */
  function walkGoal(w, e, near) {
    if (!e.goal || dist(e, e.goal) <= near) return true;
    if ((e.mode === 'investigate' || e.mode === 'search') && --e.patience <= 0) return true;
    if (moveToward(w, e, [cell(e.goal)])) { e.stuck = 0; return false; }
    e.stuck++;
    return e.stuck >= R.AI.stuckTurns;
  }

  function search(w, e) {
    if (e.goal) {
      if (e.type === 'skeleton_archer' && --e.patience > 0 && seekPosition(w, e)) return;
      if (e.goal && !walkGoal(w, e, 0)) return;
      e.goal = null;
      e.stuck = 0;
    } else wander(w, e);
    if (--e.searchLeft <= 0) goHome(e);
  }

  function patrol(w, e) {
    if (!e.goal || walkGoal(w, e, 0)) {
      e.stuck = 0;
      const f = field([cell(e.home)], terrain(w, e));
      const spots = [];
      for (let c = 0; c < N; c++) if (f[c] >= 0 && f[c] <= R.AI.patrolRadius && !w.who[c]) spots.push(c);
      e.goal = spots.length ? point(w.pick(spots)) : null;
    }
  }

  function calm(w, e) {
    if (e.mode === 'patrol') return patrol(w, e);
    if (e.mode === 'investigate') {
      if (!walkGoal(w, e, 1)) return;
      e.mode = 'search';
      e.goal = null;
      e.stuck = 0;
      e.searchLeft = R.AI.searchTurns;
    } else if (e.mode === 'return') {
      e.goal = e.home;
      if (!walkGoal(w, e, 0)) return;
      e.mode = e.base;
      e.goal = null;
      e.stuck = 0;
    }
  }

  // ---------- крысы и труп ----------

  /* true — крысы заняты трупом. */
  function followScent(w, e) {
    const left = e.scents.filter((s) => w.corpse(s.id));
    if (left.length !== e.scents.length) e.scents = left;
    const ready = left.filter((s) => s.at <= w.s.turn).sort((a, b) => a.at - b.at || a.id - b.id);
    if (!ready.length) {
      if (e.mode === 'scent' || e.mode === 'eat') goHome(e);
      return false;
    }
    const near = ready.find((s) => dist(w.corpse(s.id), e) <= 1);
    if (near) {
      e.mode = 'eat';
      w.eat(e, w.corpse(near.id));
      return true;
    }
    e.mode = 'scent';
    moveToward(w, e, [cell(w.corpse(ready[0].id))]);
    return true;
  }

  // ---------- виды ----------

  /* Нет линии: ближайшее место, откуда просматривается цель; край пропасти предпочтительнее. */
  function seekPosition(w, e) {
    const here = cell(e);
    const pass = terrain(w, e);
    const steps = field([here], (c) => pass(c) && !w.who[c]);
    const view = w.fovFrom(e.goal);
    let best = null;
    for (let c = 0; c < N; c++) {
      if (steps[c] < 0 || !view[c] || dist(point(c), e.goal) < 2) continue;
      const edge = STEP.some((s) => w.tiles[c + s] === CHASM);
      const score = steps[c] - (edge ? 6 : 0);
      if (!best || score < best.score) best = { c, score };
    }
    if (!best || best.c === here) return false;
    return moveToward(w, e, [best.c]);
  }

  function archer(w, e) {
    const close = dist(e, w.s.hero) === 1;
    if (close && !e.retreated && stepAway(w, e)) { // два раза подряд не отходит, иначе его не догнать
      e.retreated = true;
      return;
    }
    e.retreated = false;
    w.strike(e, { ranged: true, adv: close ? -1 : 0 });
  }

  const wallAt = (w, c) => w.tiles[c] === WALL;
  const isChoke = (w, c) => w.tiles[c] === FLOOR &&
    ((wallAt(w, c - 1) && wallAt(w, c + 1)) || (wallAt(w, c - W) && wallAt(w, c + W)));

  function shieldbearer(w, e) {
    const hero = w.s.hero;
    const want = dirTo(e, hero, e.facing);
    if (want !== e.facing) { // за ход поворачивается на четверть
      e.facing = (e.facing + ((want - e.facing + 4) % 4 === 3 ? 3 : 1)) % 4;
      w.emit({ kind: 'turn', who: e.id, facing: e.facing });
    }
    if (e.cd > 0) e.cd--;
    if (dist(e, hero) === 1) {
      if (dirTo(e, hero) !== e.facing) return;
      const behind = { x: hero.x + DIRS[e.facing][0], y: hero.y + DIRS[e.facing][1] };
      if (e.cd === 0) { // в преграду тоже толкает: удар о неё ранит
        const deadly = w.canShove(behind) && w.dangerAt(cell(behind));
        if (deadly || w.chance(R.SHIELD.pushChance)) {
          e.cd = R.SHIELD.pushCooldown;
          return w.shoveHero(e, behind);
        }
      }
      return w.strike(e);
    }
    const here = cell(e);
    if (isChoke(w, here)) return; // держит проём
    const pass = terrain(w, e);
    const mine = field([here], (c) => pass(c) && !w.who[c]);
    const his = field([cell(hero)], (c) => pass(c) || c === here);
    let best = -1;
    for (let c = W; c < N - W; c++) {
      if (mine[c] < 0 || mine[c] > R.SHIELD.chokeRange || !isChoke(w, c)) continue;
      if (his[c] < 1 || his[c] < mine[c]) continue;
      if (best < 0 || mine[c] < mine[best]) best = c;
    }
    if (best >= 0 && moveToward(w, e, [best])) return;
    approach(w, e);
  }

  function shaman(w, e) {
    const hero = w.s.hero;
    const S = R.SHAMAN;
    for (const k of ['cd', 'healCd', 'buffCd']) if (e[k] > 0) e[k]--;
    const allies = w.s.enemies.filter((a) => a !== e && !w.hidden(a) &&
      dist(a, e) <= S.range && w.clear(e, a));
    const hurt = allies.filter((a) => a.hp <= a.maxHp * S.healBelow)
      .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id)[0];
    if (hurt && e.healCd === 0) {
      e.healCd = S.healCooldown;
      return w.healEnemy(e, hurt, S.heal);
    }
    const fighter = allies.filter((a) => a.mode === 'chase' && !a.buff && a.type !== 'shaman')
      .sort((a, b) => dist(a, hero) - dist(b, hero) || a.id - b.id)[0];
    if (fighter && e.buffCd === 0) {
      e.buffCd = S.buffCooldown;
      return w.buff(e, fighter, S.buffTurns);
    }
    const d = dist(e, hero);
    if (e.cd === 0 && d >= 2) {
      const cells = [hero, ...DIRS.map(([dx, dy]) => ({ x: hero.x + dx, y: hero.y + dy }))]
        .filter((p) => !wallAt(w, cell(p))).map((p) => ({ x: p.x, y: p.y }));
      return w.telegraph(e, 'lightning', cells, S.lightningDelay);
    }
    if (d === 1 && (e.retreated || !stepAway(w, e))) {
      e.retreated = false;
      return w.strike(e);
    }
    e.retreated = d === 1;
    if (d === 1) return;
    keepBehind(w, e);
  }

  /* Держит расстояние и старается, чтобы между ним и героем стоял свой. */
  function keepBehind(w, e) {
    const hero = w.s.hero;
    const guards = w.s.enemies.filter((a) => a !== e && !w.hidden(a) && a.mode === 'chase' && a.type !== 'shaman');
    const score = (p) => {
      const d = dist(p, hero);
      const covered = guards.some((g) => dist(g, hero) < d && dist(g, p) < d);
      return -Math.abs(d - R.SHAMAN.keepAway) * 2 + (covered ? 3 : 0) + (w.heroSees(cell(p)) ? 1 : 0);
    };
    let best = { p: null, v: score(e) };
    for (const c of openSteps(w, e)) {
      const p = point(c);
      const v = score(p);
      if (v > best.v) best = { p, v };
    }
    if (best.p) w.moveEnemy(e, best.p);
  }

  function brute(w, e) {
    const hero = w.s.hero;
    if (dist(e, hero) !== 1) return approach(w, e);
    e.facing = dirTo(e, hero);
    const [dx, dy] = DIRS[e.facing];
    const cells = [0, -1, 1].map((k) => ({ x: e.x + dx + dy * k, y: e.y + dy + dx * k }))
      .filter((p) => !wallAt(w, cell(p)));
    w.telegraph(e, 'smash', cells, 1);
  }

  function ghost(w, e) {
    const hero = w.s.hero;
    const inWall = wallAt(w, cell(e));
    if (e.retreated) { // ударил — прячется в ближайшую стену
      e.retreated = false;
      const walls = openSteps(w, e).filter((c) => wallAt(w, c));
      if (walls.length) return w.moveEnemy(e, point(walls[0]));
    }
    if (!inWall && dist(e, hero) === 1) {
      if (w.strike(e)) e.retreated = true;
      return;
    }
    if (w.meleeCount(e) >= R.AI.maxMelee) return;
    const pass = terrain(w, e);
    const spots = STEP.map((s) => cell(hero) + s).filter((c) => pass(c) && !wallAt(w, c) && !w.who[c]);
    if (spots.length) moveToward(w, e, spots);
  }

  function ratMother(w, e) {
    const burrows = w.s.map.objects.filter((o) => o.type === 'burrow');
    if (!burrows.length) return melee(w, e);
    if (--e.cd <= 0) {
      e.cd = R.MOTHER.callEvery;
      const brood = w.s.enemies.filter((a) => a.brood === e.id).length;
      if (brood < R.MOTHER.maxBrood && w.callRats(e, w.pick(burrows))) return;
    }
    const d = dist(e, w.s.hero);
    if (d <= 2 && !e.retreated && stepAway(w, e)) { e.retreated = true; return; }
    e.retreated = false;
    if (d === 1) w.strike(e);
  }

  function garrickFlee(w, e) {
    const { stairs } = w.s.map;
    if (!stairs) { e.mode = 'chase'; return; }
    if (dist(e, stairs) === 0) return w.escape(e);
    e.steps++;
    if (e.steps % R.GARRICK.stumbleEvery === 0) return; // оглядывается: тут его и догоняют
    moveToward(w, e, [cell(stairs)]);
    if (dist(e, stairs) === 0) w.escape(e);
  }

  function garrickDeal(w, e) {
    if (--e.dealLeft > 0) return;
    e.mode = e.stolen ? 'flee' : 'chase';
    w.emit({ kind: 'message', id: 'deal_expired', who: e.id });
  }

  function boss(w, e) {
    const hero = w.s.hero;
    const B = R.BOSS;
    if (e.cd > 0) e.cd--;
    if (dist(e, hero) === 1) return w.strike(e);
    if (e.free) { // без цепей: два шага либо шаг и удар
      approach(w, e);
      if (e.hp <= 0) return; // получил от «Стража»
      if (dist(e, hero) === 1) return w.strike(e);
      return approach(w, e);
    }
    const straight = e.x === hero.x || e.y === hero.y;
    if (straight && e.cd === 0 && dist(e, hero) <= B.chainRange) {
      const [dx, dy] = DIRS[dirTo(e, hero)];
      const cells = [];
      for (let k = 1; k <= B.chainRange; k++) {
        const p = { x: e.x + dx * k, y: e.y + dy * k };
        if (w.tiles[cell(p)] === WALL || (w.solid(cell(p)) && !w.isPit(cell(p)))) break;
        cells.push(p);
      }
      if (cells.some((p) => dist(p, hero) === 0)) {
        e.cd = B.chainCooldown + 1;
        return w.telegraph(e, 'chain', cells, 1);
      }
    }
    approach(w, e);
  }

  function microbe(w, e) {
    if (!e.bit) {
      const pass = terrain(w, e);
      w.infect(cell(e));
      const around = STEP.map((s) => cell(e) + s).filter((c) => pass(c) && !w.infected[c]);
      if (around.length) w.infect(w.pick(around));
    }
    melee(w, e);
  }

  const KINDS = {
    rats: melee, slime: melee, skeleton_archer: archer, shieldbearer, shaman, brute, ghost,
    rat_mother: ratMother, garrick: melee, boss, microbe,
  };

  // ---------- ход ----------

  function takeTurn(w, e) {
    if (e.buff > 0) e.buff--;
    if (e.type === 'mimic') { // с места не сходит
      if (!e.disguised && dist(e, w.s.hero) === 1) w.strike(e, { hold: true });
      return;
    }
    if (e.type === 'slime') { // ходит через ход
      e.rested = !e.rested;
      if (e.rested) return;
    }
    if (e.telegraph) {
      e.telegraph.in--;
      if (e.telegraph.in <= 0) w.resolveTelegraph(e);
      return;
    }
    if (e.open) { // промахнулся с размаха — открыт
      e.open = false;
      return;
    }
    if (e.mode === 'flee') return garrickFlee(w, e);
    if (e.mode === 'deal') return garrickDeal(w, e);

    const seen = sees(w, e);
    const hurt = e.hurt;
    e.hurt = false;
    if (e.mode === 'chase') {
      if (seen) {
        e.goal = { x: w.s.hero.x, y: w.s.hero.y };
        return KINDS[e.type](w, e);
      }
      w.emit({ kind: 'lost', who: e.id });
      e.mode = 'search';
      e.goal = { x: w.s.hero.x, y: w.s.hero.y }; // видел, куда тот свернул
      e.stuck = 0;
      e.patience = R.AI.travelTurns;
      e.searchLeft = R.AI.searchTurns;
    }
    if (e.mode === 'eat' && !hurt && followScent(w, e)) return;
    if (seen || hurt) {
      const quick = e.mode === 'search' && seen;
      notice(w, e);
      if (quick) KINDS[e.type](w, e); // ищущий настороже и хода не теряет
      return;
    }
    if (e.type === 'rats' && followScent(w, e)) return;
    if (e.mode === 'search') return search(w, e);
    calm(w, e);
  }

  return { CHASM, DIRS, STEP, dist, cell, point, dirTo, smell, reached, field, terrain, isChoke, takeTurn };
});
