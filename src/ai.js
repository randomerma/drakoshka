/* Поведение врагов. Решает, что делает существо в свой ход; сами действия (шаг, удар, урон,
 * события) выполняет мир w из combat.js. Своего состояния модуль не держит.
 * Браузер: глобал AI. Node: require('./ai.js').
 *
 * Режимы существа (e.mode): sleep, patrol — не знает о герое; investigate — идёт на шум;
 * chase — преследует; search — потерял и ищет; return — идёт домой;
 * scent, eat — крысы идут к трупу и едят; flee, deal — Гаррик убегает и торгуется.
 *
 * Приёмы. Удар по области объявляет только announce: он проверяет законы честности (docs/release-3.md).
 * Прежние удары (smash, lightning, chain) исполняет combat.js, новые — таблица STRIKES отсюда.
 * Память приёмов на существе: last — прошлый особый приём, пока после него не сделано ничего другого;
 * swapCd, passed — обмены местами (раздел «обмен местами»); bare, steadied — отработавшие особенности;
 * plain — простых ударов подряд (у Цепного Палача простых нет: ход вплотную не первый); lag — сколько ходов ждёт удобного мига; поля на Cd — перезарядки. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./rules.js'), require('./bosses.js'), require('./movers.js'));
  } else root.AI = factory(root.Content, root.MapGen, root.Rules, root.Bosses, root.Movers);
})(typeof self !== 'undefined' ? self : this, function (Content, M, R, BossKit, MoverKit) {
  'use strict';

  const { WALL, FLOOR } = M;
  const CHASM = M.CHASM === undefined ? 2 : M.CHASM;
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const STEP = [0, 1, 0, -1]; // DIRS в номерах клеток
  /* Восемь сторон: первые четыре — прямые, как в DIRS, дальше вверх-вправо, вниз-вправо, вниз-влево, вверх-влево. */
  const DIRS8 = [...DIRS, [1, -1], [1, 1], [-1, 1], [-1, -1]];
  const RING = [0, 4, 1, 5, 2, 6, 3, 7]; // стороны по часовой стрелке
  const PLACE = RING.map((_, d) => RING.indexOf(d));
  let W, N; // ширина и число клеток нынешней карты
  M.onSize((w, h) => { W = w; N = w * h; STEP[0] = -w; STEP[2] = w; });

  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)); // шагов по 8 направлениям
  const cell = (p) => p.y * W + p.x;
  const point = (c) => ({ x: c % W, y: Math.floor(c / W) });
  const interior = (c) => {
    const x = c % W;
    return x > 0 && x < W - 1 && c >= W && c < N - W;
  };
  /* Ближайшая из восьми сторон, в которой b лежит от a. */
  function dirTo(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const h = Math.abs(dx) > 2 * Math.abs(dy);
    const v = Math.abs(dy) > 2 * Math.abs(dx);
    const [i, j] = [v ? 0 : Math.sign(dx), h ? 0 : Math.sign(dy)];
    return DIRS8.findIndex(([x, y]) => x === i && y === j) & 7;
  }
  /* На сколько восьмых оборота расходятся две стороны: 0–4. */
  function turnGap(a, b) {
    const d = Math.abs(PLACE[a] - PLACE[b]);
    return Math.min(d, 8 - d);
  }
  /* Повернуться к стороне want не больше чем на четверть. */
  function turned(facing, want) {
    const right = (PLACE[want] - PLACE[facing] + 8) % 8;
    const step = right <= 4 ? Math.min(2, right) : -Math.min(2, 8 - right);
    return RING[(PLACE[facing] + step + 8) % 8];
  }
  /* На одной из восьми прямых. */
  const aligned = (a, b) => a.x === b.x || a.y === b.y || Math.abs(a.x - b.x) === Math.abs(a.y - b.y);

  /* Клетка, которая не даёт срезать угол между соседними c и n: любая стена сбоку либо одна из двух преград; -1 — угол открыт. */
  function corner(w, c, n) {
    const dx = n % W - c % W;
    if (!dx || Math.abs(n - c) === 1) return -1;
    const a = c + dx;
    const b = n - dx;
    if (w.tiles[a] === WALL) return a;
    if (w.tiles[b] === WALL) return b;
    return barrier(w, a) && barrier(w, b) ? a : -1;
  }
  /* Мебель, закрытая дверь и мимик под их видом; яма угла не держит. */
  function barrier(w, c) {
    const o = w.obj[c];
    return (!!o && ((o.blocks && o.type !== 'pit') || o.type === 'door')) || !!(w.who[c] && w.who[c].disguised);
  }
  /* Соседние клетки, между которыми можно шагнуть, ударить, толкнуть. */
  const near = (w, a, b) => dist(a, b) === 1 && corner(w, cell(a), cell(b)) < 0;
  /* Соседи клетки, до которых угол открыт. */
  function around(w, c) {
    const x = c % W;
    const y = (c - x) / W;
    const out = [];
    for (const [dx, dy] of DIRS8) if (M.inside(x + dx, y + dy) && corner(w, c, c + dy * W + dx) < 0) out.push(c + dy * W + dx);
    return out;
  }
  /* Расстояние для ближнего боя: за закрытым углом — уже 2. */
  const gap = (w, a, b) => (near(w, a, b) ? 1 : Math.max(2, dist(a, b)));

  // ---------- мелочь ----------

  const MITES = new Set(['larva', 'cocoon']); // свои их не лечат, не зовут и не ждут
  /* Свободна ли клетка для e: личинки своих пропускают, меняясь местами, призванные — того, кто призвал. */
  const vacant = (w, e, c) => !w.who[c] || ((w.who[c].type === 'larva' || (w.who[c].brood === e.id && w.who[c].type !== 'cocoon')) && !MITES.has(e.type) && w.tiles[cell(e)] === FLOOR && !w.solid(cell(e))); // призрак в мебели местами не меняется
  /* Светящаяся личинка выдаёт героя. */
  const lit = (w) => w.s.enemies.some((e) => e.type === 'larva' && trait(e, 'glowing') && dist(e, w.s.hero) <= R.LARVA.glow);

  // ---------- путь ----------

  /* Запах идёт через ямы и пропасть, но не сквозь стены. */
  function smell(map, x, y) {
    if (M.smellDistances) return M.smellDistances(map, x, y);
    return M.distances(x, y, (i, j) => map.tiles[j * W + i] !== WALL);
  }
  const reached = (d) => d !== undefined && d >= 0 && Number.isFinite(d);

  /* Шаги до ближайшей из целей; pass(c) — можно ли стоять на клетке. С миром w — по 8 направлениям, без него по 4.
   * Дальше, чем нужно, не считает: until — клетка, на которой можно остановиться (все, кто ближе к цели, уже посчитаны), limit — предел шагов. */
  function field(goals, pass, w = null, until = -1, limit = Infinity) {
    const out = new Int16Array(N).fill(-1);
    const queue = [];
    const sides = w ? 8 : 4;
    for (const g of goals) if (out[g] < 0) { out[g] = 0; queue.push(g); }
    for (let q = 0; q < queue.length && (until < 0 || out[until] < 0) && out[queue[q]] < limit; q++) {
      const c = queue[q];
      const x = c % W;
      for (let d = 0; d < sides; d++) {
        const dx = DIRS8[d][0];
        const n = c + DIRS8[d][1] * W + dx;
        if (n < 0 || n >= N || out[n] !== -1 || x + dx < 0 || x + dx >= W || !pass(n) || (d > 3 && corner(w, c, n) >= 0)) continue;
        out[n] = out[c] + 1;
        queue.push(n);
      }
    }
    return out;
  }

  const nearFire = (w, c) => STEP.some((s) => w.fire[c + s]);

  /* Куда существо готово наступить по своей воле, если не считать других существ. */
  function terrain(w, e) {
    const land = footing(w, e);
    const shun = w.s.camp && HOOKS.shuns ? HOOKS.shuns(w, e) : null; // отметки эффекта зоны: zone-fx.js
    return shun ? (c) => land(c) && !shun(c) : land;
  }
  function footing(w, e) {
    if (e.type === 'ghost') {
      return (c) => interior(c) && !(e.noWall && w.tiles[c] === WALL) && !w.fire[c] && (w.tiles[c] !== FLOOR || !w.solid(c) || w.isPit(c));
    }
    const rat = e.type === 'rats' || e.type === 'rat_mother';
    const germ = e.type === 'microbe';
    return (c) => w.tiles[c] === FLOOR && !w.solid(c) && !w.isTrap(c) && !w.fire[c] &&
      (germ || !w.infected[c]) && !(rat && w.anyFire && nearFire(w, c));
  }

  const CARELESS = new Set(['rats', 'larva', 'cocoon']); // раздутых телец не замечают
  /* Клетка, которую заденет раздутое тельце: своей волей туда не идут. */
  const blast = (w, e, c) => w.s.swollen.length > 0 && !CARELESS.has(e.type) && w.tiles[c] !== WALL && w.s.swollen.some((b) => b.cells.some((p) => cell(p) === c));

  /* Шаг к ближайшей из целей. Другие существа — преграда; если из-за них прохода нет,
   * встаёт за ними. Возвращает true, если сдвинулся. */
  function moveToward(w, e, goals, extra, how) {
    const land = terrain(w, e);
    const base = extra ? (c) => land(c) && extra(c) : land;
    const here = cell(e);
    const own = (c) => vacant(w, e, c);
    const ways = [(c) => base(c) && (own(c) || c === here), (c) => base(c) || c === here];
    if (w.s.swollen.length && !CARELESS.has(e.type)) ways.unshift((c) => c === here || (base(c) && own(c) && !blast(w, e, c))); // сперва в обход телец
    const beside = around(w, here);
    for (const pass of ways) {
      if (!goals.includes(here) && !beside.some((n) => goals.includes(n) || pass(n))) continue; // зажат: поле до него не дойдёт
      const f = field(goals, pass, w, here);
      let best = -1;
      for (const n of beside) {
        if (f[n] < 0 || !base(n) || !own(n) || blast(w, e, n) || seals(w, n)) continue;
        if (best < 0 || f[n] < f[best]) best = n;
      }
      if (f[here] < 0) continue;
      if (best >= 0 && f[best] < f[here]) return w.moveEnemy(e, point(best), how);
    }
    return false;
  }

  /* Свободные соседние клетки, на которые существо согласно встать. */
  function openSteps(w, e) {
    const pass = terrain(w, e);
    const here = cell(e);
    return around(w, here).filter((n) => pass(n) && !w.who[n] && !blast(w, e, n) && !seals(w, n));
  }

  function stepAway(w, e) {
    const hero = w.s.hero;
    const now = dist(e, hero);
    let best = null;
    for (const c of openSteps(w, e)) {
      const p = point(c);
      const d = dist(p, hero);
      if (d <= now) continue;
      const exits = around(w, c).filter((n) => terrain(w, e)(n) && !w.who[n]).length;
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
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== 2) continue;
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
    if (near(w, e, w.s.hero)) return w.strike(e);
    return approach(w, e);
  }
  /* Волк: до двух клеток за ход, но на бегу не кусает. */
  function wolf(w, e) {
    if (near(w, e, w.s.hero)) return w.strike(e);
    const from = cell(e);
    approach(w, e);
    if (!w.s.over && e.hp > 0 && !e.telegraph && cell(e) !== from && !near(w, e, w.s.hero) && dist(e, w.s.hero) > 1) approach(w, e);
  }
  /* Стая бросается вместе: кто-то из своих уже гонится, и он недалеко. */
  function pack(w, e) {
    if (w.dream || e.pack === undefined || !RESTING.has(e.mode) || e.raid !== undefined) return false;
    if (!w.s.enemies.some((a) => a !== e && a.type === 'wolf' && a.pack === e.pack && a.mode === 'chase' && dist(a, e) <= R.NOISE.fight)) return false;
    notice(w, e);
    return true;
  }

  // ---------- особенности ----------

  const trait = (e, id) => !!e.traits && e.traits.includes(id);
  /* Настороже: знает о герое и твёрдо стоит на ногах. */
  const alert = (e) => e.mode === 'chase' && !e.disguised && !e.open && !e.staggered && !e.pinned;
  /* С какого числа на d20 увернётся от стрелы; 0 — не умеет или не может. Вплотную не увёртываются. */
  function dodgeOf(w, e) {
    if (!R.SPECIALS.on || !alert(e) || near(w, e, w.s.hero)) return 0;
    const all = [R.DODGE[e.type], trait(e, 'nimble') && R.TRAITS.nimble.dodge].filter(Boolean);
    return all.length ? Math.min(...all) : 0;
  }
  /* Увёртливый после промаха героя отскакивает на клетку; прижатому к стене некуда. */
  function hop(w, e) {
    const { hero } = w.s;
    if (!trait(e, 'nimble') || !alert(e) || e.telegraph || !near(w, e, hero)) return;
    const c = openSteps(w, e).filter((n) => dist(point(n), hero) > 1 && !areaAt(w, n, e))[0];
    if (c === undefined) return;
    w.moveEnemy(e, point(c), 'dash');
    if (e.facing !== undefined) e.facing = dirTo(e, hero);
  }

  // ---------- честность ударов по области ----------

  const ROOTED = new Set(['smash', 'charge']); // сдвинули с места — удар сорван
  /* Ходил ли уже враг в эту вражескую фазу; в ход героя done ещё нет. */
  const acted = (w, e) => !!w.done && w.done.has(e.id);

  /* Объявленные удары и раздутые тельца: клетки и сколько действий героя до каждого. Те, что сработают ещё в эту вражескую фазу, не в счёт. */
  function areas(w) {
    return w.s.enemies.filter((e) => e.telegraph).map((e) => ({
      cells: new Set(e.telegraph.cells.map(cell)), in: e.telegraph.in - (acted(w, e) ? 0 : 1),
    })).concat(w.s.swollen.map((b) => ({ cells: new Set(b.cells.map(cell)), in: b.at === w.s.turn ? 1 : 0, body: true })), w.s.camp && HOOKS.final ? HOOKS.final(w) : []) // бочка и вагонетка финала
      .filter((a) => a.in > 0);
  }
  /* Успеет ли герой уйти и от этой области, и от уже объявленных: идёт по безопасному полу, шаг за ход. */
  function escapable(w, cells, delay) {
    const { hero } = w.s;
    if (hero.heldBy !== null) return false;
    const all = areas(w);
    if (all.filter((a) => !a.body).length >= R.AI.maxAreas) return false;
    return leaves(w, [...all, { cells: new Set(cells.map(cell)), in: delay }]);
  }
  function leaves(w, all, shut = -1) {
    const { hero } = w.s;
    const { lag = 1, rooted } = w.gear; // «Панцирь черепахи» теряет каждый lag-й шаг, «Топор безумца» не отпускает от врага
    const stuck = (c) => !!rooted && w.s.enemies.some((e) => (w.fair(e) && near(w, e, point(c))) || (shut >= 0 && dist(point(shut), point(c)) === 1));
    const safe = (c) => c !== shut && w.tiles[c] === FLOOR && !w.solid(c) && !w.who[c] && !w.isTrap(c) && !w.fire[c] && !w.infected[c];
    // Узел — клетка, «уже выдирается из лужи» и счёт шагов.
    const size = 2 * lag;
    let at = new Set([cell(hero) * size + (hero.mired ? lag : 0) + (lag > 1 ? hero.steps || 0 : 0)]);
    for (let t = 1; t <= Math.max(...all.map((a) => a.in)); t++) {
      const next = new Set(at);
      for (const q of at) {
        const c = Math.floor(q / size);
        const mired = q % size >= lag;
        const step = (q % lag + 1) % lag;
        if (stuck(c)) continue;
        if (w.goo[c] && !mired) next.add(q + lag); // из лужи уходят со второй попытки
        else if (lag > 1 && !step) next.add(c * size + (mired ? lag : 0)); // этот шаг пропадёт
        else for (const n of around(w, c)) if (safe(n)) next.add(n * size + step);
      }
      for (const a of all) if (a.in === t) for (const q of next) if (a.cells.has(Math.floor(q / size))) next.delete(q);
      if (!next.size) return false;
      at = next;
    }
    return true;
  }
  /* Заняв клетку c, существо отрежет герою последний выход из-под уже объявленного удара: своей волей туда не идут. */
  function seals(w, c) {
    if (dist(point(c), w.s.hero) > 2) return false;
    const all = areas(w);
    return all.length > 0 && leaves(w, all) && !leaves(w, all, c);
  }
  /* Объявить удар по области; false — нечестно, из невидимости или второй раз подряд. */
  function announce(w, e, attack, cells, delay, more) {
    if (e.last === attack || !w.heroSees(cell(e)) || !escapable(w, cells, delay)) return false;
    w.telegraph(e, attack, cells, delay, more);
    if (attack !== 'smash') e.last = attack; // для громилы это обычный удар
    return true;
  }
  /* Клетки не дальше r по каждой оси, кроме стен. */
  function block(w, p, r) {
    const out = [];
    for (let y = p.y - r; y <= p.y + r; y++) {
      for (let x = p.x - r; x <= p.x + r; x++) if (M.inside(x, y) && w.tiles[y * W + x] !== WALL) out.push({ x, y });
    }
    return out;
  }
  /* Честный квадрат 3×3 на героя: из возможных тот, что закрывает больше путей прочь от e. */
  function square(w, e, fits = () => true, delay = 1) {
    const { hero } = w.s;
    let best = null;
    for (const at of block(w, hero, 1)) {
      if (w.tiles[cell(at)] !== FLOOR || !fits(cell(at))) continue;
      const cells = block(w, at, 1);
      if (!escapable(w, cells, delay)) continue;
      const score = cells.filter((p) => w.canStand(cell(p)) && dist(p, e) > dist(hero, e)).length;
      if (!best || score > best.score) best = { at, cells, score };
    }
    return best;
  }
  // ---------- обмен местами ----------

  /* Можно ли честно поменяться с героем: обе клетки годятся, удар по области не накроет его до его хода,
   * и из объявленных областей он ещё успеет уйти. */
  function canSwap(w, e) {
    const { hero } = w.s;
    const c = cell(e);
    if (!R.SPECIALS.on || e.pinned || hero.heldBy !== null || !near(w, e, hero)) return false;
    if (w.tiles[c] !== FLOOR || w.solid(c) || !terrain(w, e)(cell(hero))) return false;
    if (w.s.enemies.some((a) => a !== e && a.telegraph && !acted(w, a) && a.telegraph.in <= 1 &&
      a.telegraph.cells.some((p) => cell(p) === c))) return false;
    const all = areas(w);
    if (!all.length) return true;
    const was = [e, hero].map((q) => ({ q, mired: q.mired, snared: q.snared, goo: w.goo[cell(q)] })); // примерка не должна никого высвободить
    w.exchange(e, hero);
    const fair = leaves(w, all);
    w.exchange(e, hero);
    for (const { q, mired, snared, goo } of was) {
      if (mired) q.mired = true;
      if (snared) q.snared = true;
      w.goo[cell(q)] = goo;
    }
    return fair;
  }
  /* Честно ли столкнуть героя на to: удар не накроет его там до его хода, и из объявленных областей он ещё успеет уйти. */
  function fairShove(w, to) {
    const { hero } = w.s;
    const c = cell(to);
    const all = areas(w);
    if (!w.canShove(to, hero) || w.dropAt(c)) return true;
    if (w.s.enemies.some((a) => a.telegraph && !acted(w, a) && a.telegraph.in <= 1 && a.telegraph.cells.some((p) => cell(p) === c))) return false;
    if (!all.length) return true;
    const was = { x: hero.x, y: hero.y, mired: hero.mired };
    w.who[cell(hero)] = null;
    Object.assign(hero, { x: to.x, y: to.y, mired: false });
    const fair = leaves(w, all);
    Object.assign(hero, was);
    w.who[cell(hero)] = hero;
    return fair;
  }
  /* Выгодно ли: герой окажется под ударом, в огне, у масла, в толпе или заперт в комнате. */
  function swapPays(w, e) {
    const c = cell(e);
    const h = cell(w.s.hero);
    if (areaAt(w, c, e) || w.fire[c]) return true;
    const back = h * 2 - c;
    if (w.tiles[back] === WALL || w.solid(back)) return false; // сам встал бы спиной к стене: герой его прижмёт
    if (w.obj[c] && w.obj[c].type === 'oil_puddle') return true;
    if (around(w, c).some((n) => w.obj[n] && w.obj[n].type === 'oil_barrel')) return true;
    const crowd = (n) => w.s.enemies.filter((a) => a !== e && fighting(a) && near(w, a, point(n))).length;
    return crowd(c) > crowd(h) || (isChoke(w, h) && !isChoke(w, c)); // вытащил из прохода и встал в нём сам
  }
  /* Ловкач. true — ход потрачен. */
  function swapper(w, e) {
    if (!trait(e, 'swapper') || !ready(e, 'swapCd') || !canSwap(w, e) || !swapPays(w, e)) return false;
    e.swapCd = R.TRAITS.swapper.cooldown;
    w.swapHero(e);
    return true;
  }

  const tick = (e, ...keys) => { for (const k of keys) if (e[k] > 0) e[k]--; };
  const ready = (e, key) => !(e[key] > 0);

  /* Оказаться на клетке без ходьбы: прыжок, нора, перенос. */
  function appear(w, e, to, how) {
    if (how === 'blink' && w.ward(e, !near(w, to, w.s.hero))) return true;
    const from = { x: e.x, y: e.y };
    w.place(e, to);
    w.emit({ kind: 'move', who: e.id, from, to: { x: to.x, y: to.y }, how });
    w.openDoor(cell(to), e.id, 'open');
    return true;
  }
  /* Отскок от героя, лучше на одну с ним прямую. */
  function bounce(w, e, range) {
    const { hero } = w.s;
    const land = terrain(w, e);
    const f = field([cell(e)], (c) => land(c) && !w.who[c], w);
    let best = null;
    for (let c = 0; c < N; c++) {
      const p = point(c);
      if (f[c] < 1 || f[c] > range || dist(p, hero) <= dist(e, hero) || !w.heroSees(c) || blast(w, e, c)) continue;
      const score = dist(p, hero) * 2 + (aligned(p, hero) ? 1 : 0);
      if (!best || score > best.score) best = { p, score };
    }
    return !!best && w.moveEnemy(e, best.p, 'dash');
  }
  /* Второй толчок подряд: упёрся, рванул к герою и ударил. */
  function lunge(w, e) {
    const { hero } = w.s;
    e.shoves = 0;
    const land = terrain(w, e);
    const f = field([cell(e)], (c) => land(c) && !w.who[c], w);
    const spot = around(w, cell(hero)).filter((c) => f[c] > 0 && f[c] <= R.AI.lunge && !blast(w, e, c)).sort((a, b) => f[a] - f[b])[0];
    if (spot === undefined || w.meleeCount(e) >= R.AI.maxMelee) return false;
    w.moveEnemy(e, point(spot), 'dash');
    if (w.s.over || e.hp <= 0 || e.mode !== 'chase' || !near(w, e, hero)) return true;
    if (e.facing !== undefined) e.facing = dirTo(e, hero);
    w.strike(e, /^brute/.test(e.type) ? { dmg: R.BRUTE.jab } : {});
    return true;
  }

  // ---------- свои в бою ----------

  const SHOOTERS = new Set(['skeleton_archer', 'shaman']);
  const fighting = (a) => a.mode === 'chase' && !a.disguised && !a.rally;
  /* Кто ещё в бою рядом с героем. */
  const allies = (w, e) => w.s.enemies.filter((a) => a !== e && fighting(a) && dist(a, w.s.hero) <= R.AI.allyRange);
  /* Кто связал героя ближним боем. */
  const grips = (w, e) => allies(w, e).filter((a) => near(w, a, w.s.hero));
  const nearest = (list, p) => list.slice().sort((a, b) => dist(a, p) - dist(b, p) || a.id - b.id)[0];
  const areaAt = (w, c, self) => w.s.enemies.some((a) => a !== self && a.telegraph && a.telegraph.cells.some((p) => cell(p) === c)) ||
    w.s.swollen.some((b) => b.cells.some((p) => cell(p) === c));

  /* Обстреливают, а подойти нельзя: прочь с глаз. */
  function takeCover(w, e) {
    const pass = terrain(w, e);
    const f = field([cell(e)], (c) => pass(c) && !w.who[c], w);
    let best = -1;
    for (let c = 0; c < N; c++) {
      if (f[c] < 1 || f[c] > R.AI.coverRange || w.heroSees(c)) continue;
      if (best < 0 || f[c] < f[best]) best = c;
    }
    return best >= 0 && moveToward(w, e, [best]);
  }

  const LONERS = new Set(['rats', 'shieldbearer', 'shaman', 'brute', 'hookman', 'raider']); // живые: нежить и слизень не боятся
  const RESTING = new Set(['sleep', 'patrol', 'return', 'investigate', 'search']);
  /* Клетка ближайшей группы, до которой раненый добежит, не задев героя; -1 — некуда. */
  function helpAt(w, e, left) {
    const { hero } = w.s;
    const pass = terrain(w, e);
    const f = field([cell(e)], (c) => pass(c) && !w.who[c] && dist(point(c), hero) > 1, w);
    let best = null;
    for (const a of w.s.enemies) {
      if (a === e || a.type === 'mimic' || MITES.has(a.type) || !RESTING.has(a.mode)) continue;
      const d = Math.min(999, ...around(w, cell(a)).filter((c) => f[c] >= 0).map((c) => f[c]));
      if (d <= left && (!best || d < best.d)) best = { d, c: cell(a) };
    }
    return best ? best.c : -1;
  }
  /* true — раненый одиночка занят бегством. */
  function rally(w, e) {
    const { hero } = w.s;
    if (!e.rally) {
      if (e.fled || !LONERS.has(e.type) || e.hp >= e.maxHp * R.RALLY.below || allies(w, e).length) return false;
      if (helpAt(w, e, R.RALLY.turns) < 0) return false;
      e.fled = true;
      e.rally = { left: R.RALLY.turns };
      w.emit({ kind: 'flee', who: e.id, x: e.x, y: e.y });
    }
    const goal = helpAt(w, e, 999);
    if (goal >= 0 && dist(e, point(goal)) <= 2) {
      e.rally = null;
      w.noise(e, R.NOISE.rally, 'rally');
      for (const a of w.s.enemies) { // ведёт к герою, а не к себе
        if (a.mode === 'investigate' && a.goal && dist(a.goal, e) === 0) a.goal = { x: hero.x, y: hero.y };
      }
      return true;
    }
    const left = e.rally.left - 1;
    if (left < 0 || goal < 0 || !moveToward(w, e, [goal], (c) => dist(point(c), hero) > 1)) {
      e.rally = null;
      return false;
    }
    e.rally = { left };
    return true;
  }

  /* Крысы: каждая вторая в стае обходит героя и встаёт на пути отхода. */
  function rats(w, e) {
    const { hero } = w.s;
    if (near(w, e, hero)) return w.strike(e);
    const pack = w.s.enemies.filter((a) => a.type === 'rats' && fighting(a) && dist(a, hero) <= R.AI.allyRange)
      .sort((a, b) => a.id - b.id);
    const front = pack.filter((a, i) => i % 2 === 0);
    const crowd = (c) => front.reduce((n, a) => n + dist(point(c), a), 0);
    if (pack.indexOf(e) % 2 === 1 && w.meleeCount(e) < R.AI.maxMelee) {
      const land = terrain(w, e);
      const back = around(w, cell(hero)).filter((c) => land(c) && !w.who[c])
        .sort((a, b) => crowd(b) - crowd(a) || a - b)[0];
      if (back !== undefined && moveToward(w, e, [back], (c) => c === back || dist(point(c), hero) > 1)) return true;
    }
    return approach(w, e);
  }

  /* Слизень: пока героя держат другие, затыкает проём у него за спиной. */
  function slime(w, e) {
    const { hero } = w.s;
    if (near(w, e, hero)) return w.strike(e);
    const grip = nearest(grips(w, e), hero);
    if (grip && !e.sniped) {
      const here = cell(e);
      const land = terrain(w, e);
      const f = field([here], (c) => land(c) && !w.who[c] && dist(point(c), hero) > 1, w);
      const behind = (c) => dist(point(c), hero) <= R.SLIME.plugRange && dist(point(c), hero) < dist(point(c), grip);
      if (isChoke(w, here) && behind(here)) return true;
      let best = -1;
      for (let c = W; c < N - W; c++) {
        if (f[c] < 1 || !isChoke(w, c) || !behind(c)) continue;
        if (best < 0 || f[c] < f[best]) best = c;
      }
      if (best >= 0 && f[best] <= R.SLIME.plugRange * 2) return moveToward(w, e, [best], (c) => dist(point(c), hero) > 1);
    }
    return approach(w, e);
  }

  // ---------- осведомлённость ----------

  function sees(w, e) {
    if (w.dream || w.absent) return false; // доживает ходы, пропущенные без героя: camp-still.js
    if (e.baffled === w.s.turn) return false; // «Тихая тетива»: ещё не понял, откуда стреляли
    const d = dist(e, w.s.hero);
    const shift = e.mode === 'chase' ? 0 : w.mind.notice; // «Уверенность» и «Тревога» (reading.js)
    const extra = (trait(e, 'warden') ? R.TRAITS.warden.sight : 0) + shift;
    if (shift < 0 && d > Math.max(1, R.AI.sight + extra, Movers.keenSight(e) + shift)) return false;
    if (e.mode !== 'chase' && d > (w.noticeRange < 0 ? w.noticeRange + extra - shift : Math.max(1, w.noticeRange + extra)) && !lit(w)) return false; // плащ теней
    if (e.type === 'ghost') return d <= R.AI.sight + extra; // стены призраку не мешают
    if (e.mode === 'sleep' && d > Math.max(1, R.AI.sleepSight + extra)) return false;
    if (d > R.AI.sight) return d <= Math.max(R.AI.sight + extra, Movers.keenSight(e) + shift) && w.clear(e, w.s.hero);
    return w.heroSees(cell(e));
  }

  function notice(w, e) {
    e.mode = 'chase';
    e.goal = { x: w.s.hero.x, y: w.s.hero.y };
    e.stuck = 0;
    w.emit({ kind: 'notice', who: e.id, x: e.x, y: e.y });
    const wakes = trait(e, 'warden');
    if (e.squad === undefined && !wakes) return;
    for (const a of w.s.enemies) { // связка поднимается вместе, сторож будит всех соседей
      const called = (wakes && a.type !== 'mimic' && !MITES.has(a.type) && dist(a, e) <= R.TRAITS.warden.wake) ||
        (e.squad !== undefined && a.squad === e.squad && dist(a, e) <= R.NOISE.fight);
      if (!called || a === e || !RESTING.has(a.mode) || a.mode === 'investigate') continue;
      w.emit({ kind: 'hear', who: a.id, x: e.goal.x, y: e.goal.y });
      Object.assign(a, { mode: 'investigate', goal: { ...e.goal }, stuck: 0, patience: R.AI.travelTurns });
    }
  }

  function goHome(e) {
    e.mode = 'return';
    e.goal = null;
    e.stuck = 0;
    for (const k of ['bare', 'steadied', 'passed']) if (e[k]) e[k] = false; // бой окончен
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
    if (R.BOSSES.includes(e.type) && e.goal && --e.patience > 0) { // укрылся — выходит на линию за два шага
      e.goal = { x: w.s.hero.x, y: w.s.hero.y };
      e.hid = true;
      if (seekPosition(w, e)) {
        if (e.hp > 0 && !sees(w, e)) seekPosition(w, e);
        return;
      }
    }
    if (e.goal) {
      if (e.type === 'skeleton_archer' && --e.patience > 0 && seekPosition(w, e)) return;
      if (e.goal && !walkGoal(w, e, 0)) return;
      e.goal = null;
      e.stuck = 0;
    } else wander(w, e);
    if (--e.searchLeft <= 0) goHome(e);
  }

  const SITTERS = new Set(['angler', 'brute_seesaw']); // ждут на своём месте: wild-foes.js
  function patrol(w, e) {
    if (SITTERS.has(e.type)) return;
    if (!e.goal || walkGoal(w, e, 0)) {
      e.stuck = 0;
      const f = field([cell(e.home)], terrain(w, e), w, -1, R.AI.patrolRadius);
      const spots = [];
      for (let c = 0; c < N; c++) if (f[c] >= 0 && f[c] <= R.AI.patrolRadius && !w.who[c]) spots.push(c);
      e.goal = spots.length ? point(w.pick(spots)) : null;
    }
  }

  function calm(w, e) {
    if (e.type === 'larva') { plug(w, e); return; }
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
    const ready = left.filter((s) => s.at <= w.s.turn && !(w.corpse(s.id).owner > 0)).sort((a, b) => a.at - b.at || a.id - b.id);
    if (!ready.length) {
      if (e.mode === 'scent' || e.mode === 'eat') goHome(e);
      return false;
    }
    const beside = ready.find((s) => dist(w.corpse(s.id), e) === 0 || near(w, w.corpse(s.id), e));
    if (beside) {
      e.mode = 'eat';
      w.eat(e, w.corpse(beside.id));
      return true;
    }
    e.mode = 'scent';
    moveToward(w, e, [cell(w.corpse(ready[0].id))]);
    return true;
  }

  // ---------- личинки ----------

  const WARDS = new Set(['skeleton_archer', 'shaman', 'rat_mother', 'garrick', ...R.BOSSES]); // кого прикрывают
  /* Занять ближайшее узкое место; занятое держит. false — рядом такого нет. */
  function plug(w, e) {
    const here = cell(e);
    if (isChoke(w, here)) return true;
    const land = terrain(w, e);
    const f = field([here], (c) => land(c) && !w.who[c], w, -1, R.LARVA.plugRange);
    let best = -1;
    for (let c = W; c < N - W; c++) {
      if (f[c] < 1 || f[c] > R.LARVA.plugRange || !isChoke(w, c)) continue;
      if (best < 0 || f[c] < f[best]) best = c;
    }
    return best >= 0 && moveToward(w, e, [best]);
  }
  function larva(w, e) {
    const { hero } = w.s;
    if (near(w, e, hero)) return w.strike(e);
    const ward = nearest(allies(w, e).filter((a) => WARDS.has(a.type) && dist(a, hero) > 1), e);
    if (ward) { // живая стена: клетки на линии и сбоку от неё
      const land = terrain(w, e);
      const n = dist(ward, hero);
      const spots = new Set();
      for (let i = 1; i < n; i++) {
        const c = cell({ x: Math.round(hero.x + (ward.x - hero.x) * i / n), y: Math.round(hero.y + (ward.y - hero.y) * i / n) });
        for (const q of [c, ...STEP.map((d) => c + d)]) if (land(q) && dist(point(q), hero) < dist(ward, hero)) spots.add(q);
      }
      if (spots.has(cell(e))) return true;
      const free = [...spots].filter((c) => !w.who[c]);
      if (free.length && moveToward(w, e, free)) return true;
    }
    return plug(w, e) || approach(w, e);
  }
  /* Труп: первая добравшаяся ест его и окукливается. true — занята этим. */
  function feed(w, e) {
    const { hurt } = e;
    if (e.meal) {
      const body = w.corpse(e.meal);
      e.hurt = false;
      if (body && body.owner === e.id && (dist(body, e) === 0 || near(w, body, e))) {
        e.fed = hurt ? 0 : e.fed + 1;
        if (e.fed >= R.LARVA.feedTurns) w.cocoon(e, body);
        return true;
      }
      if (body && body.owner === e.id) body.owner = 0;
      Object.assign(e, { meal: 0, fed: 0, mode: 'search', goal: null, searchLeft: 1 });
    }
    const at = w.s.corpses.find((k) => !k.owner && (dist(k, e) === 0 || near(w, k, e)));
    if (!at) return false;
    at.owner = e.id;
    Object.assign(e, { meal: at.id, fed: 0, mode: 'eat' });
    return true;
  }
  /* Ползёт к ближайшему по пути ничьему трупу. */
  function crawl(w, e) {
    const bodies = w.s.corpses.filter((k) => !k.owner);
    if (!bodies.length) return false;
    const land = terrain(w, e);
    const f = field([cell(e)], land, w, -1, R.LARVA.smell);
    const body = bodies.map((k) => ({ k, d: f[cell(k)] })).filter((q) => q.d > 0 && q.d <= R.LARVA.smell).sort((a, b) => a.d - b.d || a.k.id - b.k.id)[0];
    return !!body && !!moveToward(w, e, [cell(body.k)]);
  }

  // ---------- виды ----------

  /* Нет линии: ближайшее место, откуда просматривается цель; край пропасти предпочтительнее. */
  function seekPosition(w, e) {
    const here = cell(e);
    const pass = terrain(w, e);
    const steps = field([here], (c) => pass(c) && vacant(w, e, c), w);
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
    const close = near(w, e, w.s.hero);
    if (close && !e.retreated && stepAway(w, e)) { // два раза подряд не отходит, иначе его не догнать
      e.retreated = true;
      return;
    }
    e.retreated = false;
    if (!close && !e.shifted && behindShield(w, e)) { // место занял — со следующего хода стреляет
      e.shifted = true;
      return;
    }
    e.shifted = false;
    w.strike(e, { ranged: true, adv: close ? -1 : 0 });
  }
  /* Шаг на место за щитоносцем: в 1–3 клетках от него, дальше от героя, с обзором. */
  function behindShield(w, e) {
    const { hero } = w.s;
    const guard = nearest(allies(w, e).filter((a) => a.type === 'shieldbearer' && dist(a, e) <= R.AI.allyRange), e);
    if (!guard) return false;
    const off = (p) => Math.max(0, dist(p, guard) - 3) + Math.max(0, dist(guard, hero) + 1 - dist(p, hero));
    let best = { p: null, v: off(e) };
    for (const c of openSteps(w, e)) {
      const p = point(c);
      if (w.heroSees(c) && off(p) < best.v) best = { p, v: off(p) };
    }
    return !!best.p && w.moveEnemy(e, best.p);
  }

  const wallAt = (w, c) => w.tiles[c] === WALL;
  const isChoke = (w, c) => w.tiles[c] === FLOOR &&
    ((wallAt(w, c - 1) && wallAt(w, c + 1)) || (wallAt(w, c - W) && wallAt(w, c + W)));

  function shieldbearer(w, e) {
    const hero = w.s.hero;
    const want = dirTo(e, hero);
    if (want !== e.facing) { // за ход поворачивается на четверть
      e.facing = turned(e.facing, want);
      w.emit({ kind: 'turn', who: e.id, facing: e.facing });
    }
    if (e.cd > 0) e.cd--;
    if (near(w, e, hero)) {
      if (turnGap(want, e.facing) > 1) return;
      const behind = { x: hero.x + DIRS8[want][0], y: hero.y + DIRS8[want][1] };
      if (e.cd === 0) { // в преграду тоже толкает: удар о неё ранит
        const deadly = w.canShove(behind, hero) && w.dangerAt(cell(behind));
        const swap = !deadly && canSwap(w, e) && swapPays(w, e);
        if ((swap || fairShove(w, behind)) && (deadly || swap || trap(w, e, behind) || w.chance(R.SHIELD.pushChance))) {
          e.cd = R.SHIELD.pushCooldown;
          return w.shoveHero(e, behind, swap);
        }
      }
      return w.strike(e);
    }
    const here = cell(e);
    if (isChoke(w, here) && !e.sniped) return; // держит проём
    if (coverShooter(w, e)) return;
    const pass = terrain(w, e);
    const mine = field([here], (c) => pass(c) && !w.who[c], w, -1, R.SHIELD.chokeRange);
    const his = field([cell(hero)], (c) => pass(c) || c === here, w);
    let best = -1;
    for (let c = W; c < N - W; c++) {
      if (mine[c] < 0 || mine[c] > R.SHIELD.chokeRange || !isChoke(w, c)) continue;
      if (his[c] < 1 || his[c] < mine[c]) continue;
      if (best < 0 || mine[c] < mine[best]) best = c;
    }
    if (best >= 0 && moveToward(w, e, [best])) return;
    approach(w, e);
  }

  /* Стоит ли толкать: за героем объявленный удар, горючее у огня, а если рядом громила или шаман — любая преграда. */
  function trap(w, e, behind) {
    const c = cell(behind);
    if (w.canShove(behind, w.s.hero)) {
      if (areaAt(w, c, e)) return true;
      const beside = STEP.map((s) => w.obj[c + s]).filter(Boolean);
      const oil = (w.obj[c] && w.obj[c].type === 'oil_puddle') || beside.some((o) => o.type === 'oil_barrel');
      return oil && (nearFire(w, c) || beside.some((o) => o.type === 'brazier'));
    }
    return allies(w, e).some((a) => a.type === 'brute' || a.type === 'shaman');
  }
  /* Встать на линию между героем и ближайшим своим стрелком. true — занят этим. */
  function coverShooter(w, e) {
    const { hero } = w.s;
    const ward = nearest(allies(w, e).filter((a) => SHOOTERS.has(a.type)), e);
    if (!ward || e.sniped) return false;
    const n = Math.max(Math.abs(ward.x - hero.x), Math.abs(ward.y - hero.y));
    const land = terrain(w, e);
    for (let i = 1; i < n; i++) { // ближе к герою — лучше
      const c = cell({ x: Math.round(hero.x + (ward.x - hero.x) * i / n), y: Math.round(hero.y + (ward.y - hero.y) * i / n) });
      if (c === cell(e)) return dist(e, hero) <= 2; // уже прикрывает; издалека идёт вперёд
      if (land(c) && !w.who[c] && moveToward(w, e, [c])) return true;
    }
    return false;
  }

  function shaman(w, e) {
    const hero = w.s.hero;
    const S = R.SHAMAN;
    for (const k of ['cd', 'healCd', 'buffCd']) if (e[k] > 0) e[k]--;
    const mates = w.s.enemies.filter((a) => a !== e && !w.hidden(a) && !MITES.has(a.type) &&
      dist(a, e) <= S.range && w.clear(e, a));
    if (R.SPECIALS.on && near(w, e, hero) && ready(e, 'swapCd') && !e.pinned) { // герой вплотную — подставляет ему бойца
      const land = terrain(w, e);
      const guard = nearest(mates.filter((a) => fighting(a) && !SHOOTERS.has(a.type) && !R.BOSSES.includes(a.type) && !a.telegraph && !a.open &&
        !a.pinned && dist(a, hero) > 1 && w.tiles[cell(a)] === FLOOR && land(cell(a)) && terrain(w, a)(cell(e))), e);
      if (guard) {
        e.swapCd = S.swapCooldown;
        return w.swapFoes(e, guard);
      }
    }
    const hurt = mates.filter((a) => a.hp <= a.maxHp * S.healBelow)
      .sort((a, b) => (dist(a, hero) > 1) - (dist(b, hero) > 1) || a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id)[0]; // сперва связанного боем
    if (hurt && e.healCd === 0) {
      e.healCd = S.healCooldown;
      return w.healEnemy(e, hurt, S.heal);
    }
    const swings = (a) => a.type === 'brute' && (!!a.telegraph || dist(a, hero) <= 2); // вот-вот ударит
    const fighter = mates.filter((a) => a.mode === 'chase' && !a.buff && a.type !== 'shaman')
      .sort((a, b) => swings(b) - swings(a) || dist(a, hero) - dist(b, hero) || a.id - b.id)[0];
    if (fighter && e.buffCd === 0) {
      e.buffCd = S.buffCooldown;
      return w.buff(e, fighter, S.buffTurns);
    }
    const d = gap(w, e, hero);
    if (e.cd === 0 && d >= 2 && !(e.lag > S.patience)) {
      const cells = [hero, ...DIRS.map(([dx, dy]) => ({ x: hero.x + dx, y: hero.y + dy }))]
        .filter((p) => !wallAt(w, cell(p))).map((p) => ({ x: p.x, y: p.y }));
      const wide = [...cells, ...retreat(w, e, cells)]; // сперва с путём отхода, нечестно — только крест
      if (announce(w, e, 'lightning', wide, S.lightningDelay) || announce(w, e, 'lightning', cells, S.lightningDelay)) return;
    }
    if (d === 1 && (e.retreated || e.lag > S.patience || !stepAway(w, e))) {
      e.retreated = false;
      e.lag = 0;
      return w.strike(e);
    }
    e.retreated = d === 1;
    if (d === 1) return;
    // Прикрывать некому, а бой затянулся: идёт в рукопашную, иначе двое шаманов водят героя вечно.
    const covered = w.s.enemies.some((a) => a !== e && fighting(a) && !SHOOTERS.has(a.type));
    e.lag = covered ? 0 : (e.lag || 0) + 1;
    if (e.lag > S.patience) { approach(w, e); return; }
    keepBehind(w, e);
  }

  /* Куда герой вероятнее уйдёт от тех, кто с ним дерётся: клетки за крестом, дальше прочих от ближайшего из них. */
  function retreat(w, e, cross) {
    const { hero } = w.s;
    const foe = nearest(allies(w, e).filter((a) => !SHOOTERS.has(a.type) && dist(a, hero) <= 2), hero);
    if (!foe) return [];
    const inside = new Set(cross.map(cell));
    const first = around(w, cell(hero)).filter((c) => w.canStand(c));
    const out = new Set([...first, ...first.flatMap((c) => around(w, c).filter((n) => w.canStand(n)))]
      .filter((c) => !inside.has(c) && dist(point(c), foe) > dist(hero, foe)));
    return [...out].map(point).sort((a, b) => dist(a, hero) - dist(b, hero) || dist(b, foe) - dist(a, foe) || cell(a) - cell(b))
      .slice(0, R.SHAMAN.retreatCells);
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

  /* Три клетки в сторону удара от p: прямо — цель и её бока, наискось — уголок. */
  function fan(p, dx, dy) {
    const cells = dx && dy ? [[dx, dy], [dx, 0], [0, dy]] : [[dx, dy], [dx - dy, dy - dx], [dx + dy, dy + dx]];
    return cells.map(([i, j]) => ({ x: p.x + i, y: p.y + j }));
  }
  const smashCells = (w, p) => fan(p, ...DIRS8[dirTo(p, w.s.hero)]).filter((q) => !wallAt(w, cell(q)));
  function brute(w, e) {
    const hero = w.s.hero;
    if (!near(w, e, hero)) {
      const guard = nearest(allies(w, e).filter((a) => a.type === 'shieldbearer' && dist(a, e) <= R.AI.allyRange), e);
      // Щитоносец ещё не дошёл: громила держится у него за спиной.
      if (guard && !e.sniped && dist(guard, hero) > 1 && dist(e, hero) - 1 <= dist(guard, hero) && (e.lag || 0) < R.BRUTE.lag) {
        e.lag = (e.lag || 0) + 1;
        const back = openSteps(w, e).filter((c) => dist(point(c), hero) > dist(guard, hero) && dist(point(c), guard) < dist(e, guard))[0];
        return back !== undefined && dist(e, hero) <= dist(guard, hero) ? w.moveEnemy(e, point(back)) : true;
      }
      return approach(w, e);
    }
    e.lag = 0;
    e.facing = dirTo(e, hero);
    const crowd = (p) => smashCells(w, p).filter((q) => { const a = w.who[cell(q)]; return a && a.id && a !== e && !a.disguised; }).length;
    if (crowd(e) && !e.shifted) { // свои под ударом: обойти героя, если рядом есть место без них
      const land = terrain(w, e);
      const free = around(w, cell(hero)).filter((c) => land(c) && !w.who[c] && !crowd(point(c)));
      if (free.length && moveToward(w, e, free)) { e.shifted = true; return; }
    }
    e.shifted = false;
    if (!announce(w, e, 'smash', smashCells(w, e), 1)) w.strike(e, { dmg: R.BRUTE.jab }); // уйти некуда — короткий тычок
  }

  function ghost(w, e) {
    const hero = w.s.hero;
    const inWall = wallAt(w, cell(e));
    if (e.retreated) { // ударил — прячется в ближайшую стену
      e.retreated = false;
      const walls = openSteps(w, e).filter((c) => wallAt(w, c));
      if (walls.length) return w.moveEnemy(e, point(walls[0]));
    }
    if (!inWall && near(w, e, hero)) {
      let adv = 0;
      if (!e.passed && canSwap(w, e)) { // раз за бой — сквозь героя и в спину
        e.passed = true;
        if (w.swapHero(e)) adv = 1;
        if (w.s.over || e.hp <= 0 || !near(w, e, hero)) return;
      }
      if (w.strike(e, { adv })) e.retreated = true;
      return;
    }
    const mates = allies(w, e).filter((a) => a.type !== 'ghost' && !SHOOTERS.has(a.type));
    const grip = nearest(mates.filter((a) => near(w, a, hero)), hero);
    if (mates.length && !grip && (e.lag || 0) < R.GHOST.patience) { // ждёт в стене, пока героя свяжут
      e.lag = (e.lag || 0) + 1;
      if (inWall && dist(e, hero) <= R.GHOST.lurk) return;
      const walls = [];
      for (let c = 0; c < N; c++) if (interior(c) && wallAt(w, c) && !w.who[c] && dist(point(c), hero) <= R.GHOST.lurk) walls.push(c);
      if (walls.length) moveToward(w, e, walls, (c) => wallAt(w, c) || dist(point(c), hero) > 1);
      return;
    }
    if (grip) e.lag = 0;
    if (w.meleeCount(e) >= R.AI.maxMelee) return;
    const pass = terrain(w, e);
    const spots = around(w, cell(hero)).filter((c) => pass(c) && !wallAt(w, c) && !w.who[c]);
    const far = grip && spots.find((c) => c === cell(hero) * 2 - cell(grip)); // с противоположной стороны
    if (far !== undefined && far && moveToward(w, e, [far], (c) => c === far || wallAt(w, c) || dist(point(c), hero) > 1)) return;
    if (spots.length) moveToward(w, e, spots);
  }

  // ---------- Мать Крыс ----------

  /* Прямая от e через героя до преграды; null — не на прямой или путь к герою закрыт. */
  function chargeLine(w, e, from = e) {
    const { hero } = w.s;
    if (!aligned(from, hero) || dist(from, hero) < 2) return null;
    const land = terrain(w, e);
    const [dx, dy] = DIRS8[dirTo(from, hero)];
    const cells = [];
    for (let x = from.x + dx, y = from.y + dy; ; x += dx, y += dy) {
      const c = y * W + x;
      const b = w.who[c];
      if ((b !== hero && ((b && b !== e) || !land(c))) || corner(w, c - dy * W - dx, c) >= 0) break;
      cells.push({ x, y });
    }
    return cells.some((p) => dist(p, hero) === 0) ? cells : null;
  }
  /* Свободные клетки у нор. */
  function burrowSides(w, e, burrows) {
    const land = terrain(w, e);
    return burrows.flatMap((o) => around(w, cell(o))).filter((c) => land(c) && !w.who[c]);
  }
  /* Нырнуть в нору рядом и выйти из другой, лучше на прямой для тарана. */
  function dive(w, e, burrows) {
    if (!ready(e, 'burrowCd') || !burrows.some((o) => near(w, o, e))) return false;
    const exits = burrowSides(w, e, burrows.filter((o) => !near(w, o, e))).map(point)
      .map((p) => ({ p, v: (chargeLine(w, e, p) ? 20 : 0) + dist(p, w.s.hero) })).filter((q) => dist(q.p, w.s.hero) > 1);
    if (!exits.length) return false;
    e.burrowCd = R.MOTHER.burrowCooldown;
    e.plain = 0;
    return appear(w, e, exits.sort((a, b) => b.v - a.v)[0].p, 'burrow');
  }
  /* Подкоп к стрелку: выходит рядом с ним, следом — крысы. Там, где она стояла, ход осыпается. */
  function tunnel(w, e) {
    const { hero } = w.s;
    const land = terrain(w, e);
    const near2 = field([cell(hero)], (c) => land(c) && !w.who[c], w);
    const free = (d) => {
      let best = -1;
      for (let c = 0; c < N; c++) {
        if (near2[c] < 1 || near2[c] > d || w.who[c] || areaAt(w, c, e) || seals(w, c)) continue;
        if (best < 0 || near2[c] < near2[best] || (near2[c] === near2[best] && dist(point(c), e) > dist(point(best), e))) best = c;
      }
      return best;
    };
    const to = free(2);
    if (to < 0) return false;
    e.tunnelCd = R.MOTHER.tunnelCooldown;
    e.plain = 0;
    appear(w, e, point(to), 'burrow');
    for (let k = brood(w, e), n = 0; n < R.MOTHER.escort && k < R.SUMMON.max; n++, k++) {
      const c = free(3);
      if (c < 0) break;
      w.spawn('rats', point(c), 'burrow', { brood: e.id, xp: 0 });
    }
    return true;
  }
  function ratMother(w, e) {
    const { hero } = w.s;
    const archer = hero.kind === 'bow'; // от стрелка не отходит: ему это только на руку
    const burrows = w.s.map.objects.filter((o) => o.type === 'burrow');
    tick(e, 'burrowCd', 'chargeCd', 'tunnelCd');
    if (gap(w, e, hero) > 2 && (archer || e.sniped) && ready(e, 'tunnelCd') && !e.pinned && tunnel(w, e)) return;
    if (burrows.length && --e.cd <= 0) {
      e.cd = R.MOTHER.callEvery;
      if (brood(w, e) < R.SUMMON.max && w.callRats(e, w.pick(burrows))) return;
    }
    const d = gap(w, e, hero);
    if (((d <= 2 && !archer) || e.sniped) && dive(w, e, burrows)) return;
    if (ready(e, 'chargeCd') && d <= R.MOTHER.chargeRange) {
      const line = chargeLine(w, e);
      if (line && announce(w, e, 'charge', line, 1)) { e.plain = 0; e.chargeCd = R.MOTHER.chargeCooldown + 1; return; }
    }
    if (burrows.length && d <= 2 && !e.retreated && !archer) { // отходит к норе
      const sides = burrowSides(w, e, burrows);
      const away = (c) => dist(point(c), hero) > 1;
      if ((sides.length && !burrows.some((o) => near(w, o, e)) && moveToward(w, e, sides, away)) || stepAway(w, e)) {
        e.retreated = true;
        e.plain = 0;
        return;
      }
    }
    e.retreated = false;
    if (d === 1) {
      if ((e.plain || 0) >= 2 && !archer) { e.plain = 0; if (bounce(w, e, 3)) return; }
      e.plain = (e.plain || 0) + 1;
      return w.strike(e);
    }
    e.plain = 0;
    if (!burrows.length || archer) return approach(w, e);
    if (d > R.MOTHER.chargeRange && !e.sniped) return; // у нор ждёт, пока стая работает
    const spots = [];
    for (let k = 2; k <= R.MOTHER.chargeRange; k++) {
      for (const [dx, dy] of DIRS8) {
        const p = { x: hero.x + dx * k, y: hero.y + dy * k };
        if (M.inside(p.x, p.y) && !w.who[cell(p)] && terrain(w, e)(cell(p)) && chargeLine(w, e, p)) spots.push(cell(p));
      }
    }
    if (spots.length && !spots.includes(cell(e)) && moveToward(w, e, spots, (c) => dist(point(c), hero) > 1)) return;
    if (e.sniped) approach(w, e);
  }

  // ---------- зов мелочи ----------

  const brood = (w, e) => w.s.enemies.filter((a) => a.brood === e.id).length;
  /* Куда может выйти призванный: не ближе gap от героя, до героя есть дорога, последнего выхода не занимает. */
  function doors(w, e) {
    const { hero, map } = w.s;
    const S = R.SUMMON;
    const walk = (c) => w.tiles[c] === FLOOR && !w.solid(c);
    const f = field([cell(hero)], walk, w);
    const hall = map.rooms.find((r) => e.x >= r.x && e.x < r.x + r.w && e.y >= r.y && e.y < r.y + r.h);
    const out = [];
    for (let c = 0; c < N; c++) {
      const p = point(c);
      if (f[c] < S.gap || dist(p, hero) < S.gap || dist(p, e) > S.reach || w.who[c] || w.isTrap(c) || w.fire[c] || w.infected[c] || w.goo[c]) continue;
      if (hall && (p.x < hall.x || p.x >= hall.x + hall.w || p.y < hall.y || p.y >= hall.y + hall.h)) continue;
      out.push(c);
    }
    return out;
  }
  /* Объявить зов: места видны ход, потом выходят. false — некому или негде. */
  function muster(w, e, what, types, spots) {
    const { hero } = w.s;
    const list = types.slice(0, Math.max(0, R.SUMMON.max - brood(w, e)));
    const at = [];
    for (const type of list) {
      const free = spots.filter((c) => !at.some((p) => cell(p) === c));
      if (!free.length) break;
      const c = type === 'larva' ? free.reduce((a, b) => (dist(point(b), hero) > dist(point(a), hero) ? b : a)) : w.pick(free);
      at.push({ ...point(c), type });
    }
    if (!at.length) return false;
    e.summon = { what, at };
    w.emit({ kind: 'summon', who: e.id, what, cells: at.map((p) => ({ ...p })), in: 1 });
    return true;
  }
  /* Мелочь выходит. Место занято или герой подошёл — рядом с ним; негде — не выходит. true — Гаррик занялся торгом. */
  function arrive(w, e) {
    const { what, at } = e.summon;
    e.summon = null;
    for (const p of at) {
      if (brood(w, e) >= R.SUMMON.max) break;
      const c = doors(w, e).filter((q) => !seals(w, q)).sort((a, b) => dist(point(a), p) - dist(point(b), p) || a - b)[0];
      if (c !== undefined) w.spawn(p.type, point(c), what, { brood: e.id, xp: 0, fresh: true });
    }
    if (what !== 'sack') return false;
    w.haggle(e);
    return true;
  }
  /* «Звон цепей»: порог здоровья пройден — ход на зов из решёток в стенах. */
  function ring(w, e) {
    const passed = R.SUMMON.boss.filter((s) => e.hp <= e.maxHp * s.below).length;
    if (passed <= (e.called || 0)) return false;
    const all = doors(w, e);
    const grates = all.filter((c) => STEP.some((d) => wallAt(w, c + d)));
    if (!muster(w, e, 'chains', R.SUMMON.boss[passed - 1].types, grates.length ? grates : all)) return false;
    e.called = passed;
    e.plain = 0;
    return true;
  }
  /* «Мешок»: Гаррик бросает его на видимую клетку; негде — сразу торгуется. */
  function sack(w, e) {
    e.sack = false;
    const seen = doors(w, e).filter((c) => w.heroSees(c));
    const room = (c) => seen.filter((n) => dist(point(n), point(c)) <= 1);
    const best = seen.slice().sort((a, b) => room(b).length - room(a).length || a - b)[0];
    if (best === undefined || !muster(w, e, 'sack', R.SUMMON.sack, room(best))) w.haggle(e);
  }

  // ---------- Гаррик ----------

  function garrick(w, e) {
    const { hero } = w.s;
    const G = R.GARRICK;
    tick(e, 'knivesCd', 'smokeCd');
    const d = gap(w, e, hero);
    if (d === 1) {
      if (e.plain > 0) {
        if (ready(e, 'smokeCd')) { // дым и отскок
          e.smokeCd = G.smokeCooldown;
          e.plain = 0;
          w.puff(block(w, e, 1).filter((p) => w.tiles[cell(p)] === FLOOR && !w.solid(cell(p))), G.smokeTurns);
          bounce(w, e, G.bounce);
          return;
        }
        if (e.plain >= 2) { e.plain = 0; if (bounce(w, e, G.bounce)) return; }
      }
      e.plain = (e.plain || 0) + 1;
      return w.strike(e);
    }
    e.plain = 0;
    if (d > 2 && d <= G.knivesRange && ready(e, 'knivesCd')) {
      const [dx, dy] = DIRS8[dirTo(e, hero)];
      const cells = [-1, 0, 1].map((k) => ({ x: hero.x - dy * k, y: hero.y + dx * k })).filter((p) => !wallAt(w, cell(p)));
      if (announce(w, e, 'knives', cells, 1)) { e.knivesCd = G.knivesCooldown + 1; return; }
    }
    return approach(w, e);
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

  // ---------- Цепной Палач ----------

  const SMASHED = new Set(['column', 'column_broken', 'table', 'bookshelf', 'cage', 'crate', 'urn', 'oil_barrel']); // ломает прыжком
  /* Можно ли приземлиться: свободный пол или то, что прыжок сломает. */
  const landing = (w, e) => (c) => w.tiles[c] === FLOOR && (!w.who[c] || w.who[c] === e) &&
    (!w.solid(c) || SMASHED.has(w.obj[c].type));

  /* delay 2 — по загнанному в угол: за один ход ему не уйти. */
  function leap(w, e, delay = 1) {
    if (!ready(e, 'leapCd') || e.last === 'leap' || dist(e, w.s.hero) > R.BOSS.leapRange) return false;
    const fits = landing(w, e);
    const sq = square(w, e, (c) => fits(c) || c === cell(w.s.hero), delay);
    if (!sq || !announce(w, e, 'leap', sq.cells, delay, { at: sq.at })) return false;
    e.leapCd = (e.free ? R.BOSS.freeLeapCooldown : R.BOSS.leapCooldown) + 1;
    e.hid = false;
    return true;
  }
  const BREAKS = new Set(['oil_barrel', 'crate', 'urn']); // разлетается от любого удара по области
  function chainPull(w, e) {
    const { hero } = w.s;
    const B = R.BOSS;
    if (e.tangled || e.cd > 0 || !aligned(e, hero) || dist(e, hero) > B.chainRange) return false;
    const [dx, dy] = DIRS8[dirTo(e, hero)];
    const cells = [];
    for (let k = 1; k <= B.chainRange; k++) {
      const p = { x: e.x + dx * k, y: e.y + dy * k };
      // Бочка, ящик и урна цепь не держат: ударит по ним.
      if (corner(w, cell(p) - dy * W - dx, cell(p)) >= 0 || w.tiles[cell(p)] === WALL ||
        (w.solid(cell(p)) && !w.isPit(cell(p)) && !BREAKS.has(w.obj[cell(p)].type))) break;
      cells.push(p);
    }
    if (!cells.some((p) => dist(p, hero) === 0) || !announce(w, e, 'chain', cells, 1)) return false;
    e.cd = B.chainCooldown + 1;
    return true;
  }
  /* Подцепить цепью жаровню поблизости и бросить в героя. */
  function throwBrazier(w, e) {
    if (e.tangled || !ready(e, 'brazierCd') || e.last === 'brazier_throw') return false;
    const from = nearest(w.s.map.objects.filter((o) => o.type === 'brazier' && dist(o, e) <= R.BOSS.brazierRange && w.clear(e, o))
      .map((o) => ({ x: o.x, y: o.y, id: cell(o) })), e);
    const sq = from && square(w, e);
    if (!sq || !announce(w, e, 'brazier_throw', sq.cells, 1, { from: { x: from.x, y: from.y } })) return false;
    e.brazierCd = R.BOSS.brazierCooldown + 1;
    return true;
  }
  function spin(w, e) {
    if (e.tangled) return false;
    const r = e.free ? 2 : 1;
    return announce(w, e, 'spin', block(w, e, r).filter((p) => dist(p, e) > 0), r); // шире круг — дольше замах
  }
  /* Герой прижался к мебели или колонне со стороны босса. */
  function sheltered(w, e) {
    const { hero } = w.s;
    return DIRS8.some(([dx, dy]) => {
      const c = (hero.y + dy) * W + hero.x + dx;
      return w.solid(c) && SMASHED.has(w.obj[c].type) && dist(point(c), e) < dist(hero, e);
    });
  }
  /* Смена места: без цепей от мечника отскакивает, а на цепях и лучнику простора не даёт — заходит с другого бока. */
  function shift(w, e) {
    const { hero } = w.s;
    if (hero.kind === 'bow' || (e.type === 'boss' && !e.free)) {
      const land = terrain(w, e);
      const f = field([cell(e)], (c) => land(c) && !w.who[c], w);
      const side = around(w, cell(hero)).filter((c) => f[c] > 0 && f[c] <= R.BOSS.bounce && !blast(w, e, c)).sort((a, b) => f[a] - f[b] || a - b);
      if (side.length) return w.moveEnemy(e, point(w.pick(side)), 'dash');
    }
    return bounce(w, e, R.BOSS.bounce);
  }
  /* Перехват: меняется с героем местами, ставя его к жаровне, к стене или под свой прыжок, и сразу замахивается.
   * forced — герой в углу, где его ничем честно не достать: вытаскивает, не выбирая места. */
  function intercept(w, e, forced = false) {
    if (!ready(e, 'swapCd') || e.last === 'swap' || !canSwap(w, e)) return false;
    const c = cell(e);
    const back = c * 2 - cell(w.s.hero);
    const brazier = around(w, c).some((n) => w.obj[n] && w.obj[n].type === 'brazier');
    if (!forced && !brazier && w.tiles[back] !== WALL && !w.solid(back) && !(ready(e, 'leapCd') && e.last !== 'leap')) return false;
    if (!forced && !w.chance(R.BOSS.swapChance)) return false;
    e.swapCd = R.BOSS.swapCooldown;
    e.last = 'swap';
    if (w.swapHero(e) && !w.s.over && e.hp > 0) leap(w, e) || throwBrazier(w, e);
    return true;
  }
  /* Связка: сразу после удара объявляет следующий, другой. Уйти от него ход есть, как от любого. */
  function combo(w, e) {
    const B = R.BOSS;
    if (w.s.over || w.moved || e.hp <= 0 || e.open || e.telegraph || e.mode !== 'chase' || !sees(w, e) || !w.chance(e.free ? B.freeCombo : B.combo)) return;
    const next = near(w, e, w.s.hero) ? [spin, e.free ? leap : chainPull, throwBrazier] : [e.free ? leap : chainPull, throwBrazier];
    next.some((move) => move(w, e));
  }
  /* Простых ударов у него нет: любой урон объявлен за ход. Ход без приёма — смена места или шаг. */
  function boss(w, e) {
    const { hero } = w.s;
    const B = R.BOSS;
    tick(e, 'cd', 'brazierCd', 'leapCd');
    if (ring(w, e)) return;
    if (near(w, e, hero)) {
      const settled = e.plain > 0;
      e.plain = 1;
      if (settled && intercept(w, e)) return;
      if (w.chance(e.free ? B.freeSpinChance : B.spinChance) && spin(w, e)) return;
      if (e.free ? leap(w, e) : chainPull(w, e)) return;
      if (throwBrazier(w, e) || spin(w, e)) return;
      if (e.tangled || e.last === 'spin') { shift(w, e); return; } // между двумя кругами — другой ход
      // Герою некуда уйти, замах был бы нечестным: отступить и прыгнуть с разбега либо вытащить его из угла.
      if (bounce(w, e, B.bounce)) e.hid = true;
      else intercept(w, e, true);
      return;
    }
    e.plain = 0;
    if ((e.free || e.hid || sheltered(w, e)) && (leap(w, e) || (e.hid && leap(w, e, 2)))) return;
    if ((!e.free && chainPull(w, e)) || throwBrazier(w, e)) return;
    approach(w, e);
    if (e.free && e.hp > 0 && !near(w, e, hero)) approach(w, e); // без цепей — два шага
  }

  // ---------- Микроб ----------

  /* Перенестись с заражённой клетки на другую: подходит та, что нравится want. */
  function blink(w, e, want) {
    if (!ready(e, 'blinkCd') || !w.infected[cell(e)]) return false;
    const land = terrain(w, e);
    const { hero } = w.s;
    const spots = w.s.infection.map((q) => ({ x: q.x, y: q.y })).filter((p) => land(cell(p)) && !w.who[cell(p)] && w.heroSees(cell(p)) && want(dist(p, hero)));
    if (!spots.length) return false;
    e.blinkCd = R.MICROBE.blinkCooldown;
    e.plain = 0;
    return appear(w, e, spots.sort((a, b) => dist(b, hero) - dist(a, hero) || cell(a) - cell(b))[0], 'blink');
  }
  function microbe(w, e) {
    if (e.bit) return melee(w, e);
    const pass = terrain(w, e);
    w.infect(cell(e));
    const clean = around(w, cell(e)).filter((c) => pass(c) && !w.infected[c]);
    if (clean.length) w.infect(w.pick(clean));
    tick(e, 'spitCd', 'blinkCd');
    const d = gap(w, e, w.s.hero);
    if (d === 1) {
      if ((e.plain || 0) < 2) { e.plain = (e.plain || 0) + 1; if (e.plain < 2 || !blink(w, e, (k) => k > 1)) return w.strike(e); return; }
      if (blink(w, e, (k) => k > 1) || spit(w, e)) return;
      e.plain = 0;
      return bounce(w, e, 2);
    }
    e.plain = 0;
    if (d <= R.MICROBE.spitRange && spit(w, e)) return;
    if (d > 2 && blink(w, e, (k) => k === 1)) return;
    return approach(w, e);
  }
  function spit(w, e) {
    if (!ready(e, 'spitCd') || e.last === 'spit') return false;
    const sq = square(w, e);
    if (!sq || !announce(w, e, 'spit', sq.cells, 1)) return false;
    e.spitCd = R.MICROBE.spitCooldown + 1;
    e.plain = 0;
    return true;
  }

  // ---------- исполнение приёмов: событие strike уже отправлено ----------

  const inside = (w, cells) => cells.some((p) => dist(p, w.s.hero) === 0);
  /* Круг и прыжок босса бьют и мелочь. */
  function trample(w, e, cells, dice, cause) {
    for (const a of w.s.enemies.filter((q) => q !== e && !q.disguised && cells.some((p) => dist(p, q) === 0))) {
      if (w.s.over) return;
      if (a.hp > 0 && !w.walled(a)) w.hurtEnemy(a, w.dice('damage', e.id, a.id, dice), cause, e.id);
    }
  }
  const STRIKES = {
    spin(w, e, cells) {
      if (inside(w, cells)) w.areaHit(e, R.BOSS.spin, R.BOSS.areaDc, 'spin');
      trample(w, e, cells, R.BOSS.spin, 'spin');
      w.wreck(e, cells);
    },
    brazier_throw(w, e, cells, { from }) {
      const o = w.obj[cell(from)];
      if (o && o.type === 'brazier') {
        w.removeObject(o);
        w.emit({ kind: 'break', x: from.x, y: from.y, what: 'brazier' });
      }
      if (inside(w, cells)) w.areaHit(e, R.BOSS.brazier, R.BOSS.areaDc, 'brazier_throw');
      if (w.s.over) return;
      for (const p of cells) if (w.obj[cell(p)] && w.obj[cell(p)].type === 'crate') w.smashObject(w.obj[cell(p)], false); // угли сжигают ящики
      for (const p of cells) w.igniteOil(cell(p), e.type);
      w.ignite(cells.map(cell).filter((c) => !w.solid(c)), R.BOSS.brazierFire, e.type);
    },
    leap(w, e, cells, { at }) {
      const fits = landing(w, e);
      const calm = (c) => (w.fire[c] || w.isTrap(c) ? 1 : 0);
      const to = cells.filter((p) => fits(cell(p))).sort((a, b) => calm(cell(a)) - calm(cell(b)) || dist(a, at) - dist(b, at) || cell(a) - cell(b))[0];
      if (to && dist(to, e) > 0) appear(w, e, to, 'leap');
      for (const p of cells) {
        const o = w.obj[cell(p)];
        if (!o || !SMASHED.has(o.type)) continue;
        if (BREAKS.has(o.type)) w.wreck(e, [p]);
        else {
          const what = o.type;
          w.changeObject(o, 'rubble');
          w.emit({ kind: 'break', x: p.x, y: p.y, what });
        }
      }
      if (inside(w, cells)) w.areaHit(e, R.BOSS.leap, R.BOSS.areaDc, 'leap');
      trample(w, e, cells, R.BOSS.leap, 'leap');
      if (!w.s.over) w.expose(e);
    },
    charge(w, e, cells) {
      const { hero } = w.s;
      const land = terrain(w, e);
      let last = null;
      let next = null;
      const [dx, dy] = DIRS8[dirTo(e, cells[0])];
      for (const p of cells) {
        if (w.who[cell(p)] || !land(cell(p)) || corner(w, cell(p) - dy * W - dx, cell(p)) >= 0) { next = p; break; }
        last = p;
      }
      const hit = !!next && dist(next, hero) === 0;
      if (last) {
        w.moveEnemy(e, last, 'dash');
        if (w.s.over || e.hp <= 0 || dist(e, last) > 0) return; // пригвоздили
      }
      if (hit) {
        w.fought = true;
        const outcome = w.attackRoll(e.id, 'hero', R.ENEMIES.rat_mother.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), w.heroAc(false), w.edge(e));
        if (outcome === 'miss') { w.prick(e); return w.flubEnemy(e); }
        const [n, sides, plus] = R.MOTHER.charge;
        w.hurtHero(w.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), 'charge', e.id);
        if (!w.s.over) w.prick(e);
        return;
      }
      const wall = next || { x: e.x + dx, y: e.y + dy };
      const o = w.obj[cell(wall)];
      if (o && BREAKS.has(o.type) && corner(w, cell(e), cell(wall)) < 0) { // бочка улетает, ящик разлетается
        w.wreck(e, [wall], dx, dy);
        if (!w.s.over && !w.moved) w.expose(e);
        return;
      }
      if (dist(wall, e) === 1 && !w.canShove(wall, e)) w.collide(e, wall, e);
      if (!w.s.over) w.expose(e);
    },
    knives(w, e, cells) {
      if (!inside(w, cells)) return;
      w.fought = true;
      const outcome = w.attackRoll(e.id, 'hero', R.ENEMIES.garrick.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), w.heroAc(true), w.edge(e, lit(w) ? 1 : 0));
      if (outcome === 'miss') return w.flubEnemy(e, true);
      const [n, sides, plus] = R.GARRICK.knives;
      w.hurtHero(w.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), 'knives', e.id);
    },
    tongue(w, e, cells) {
      const { hero } = w.s;
      const stop = cells.find((p) => w.who[cell(p)] || (w.solid(cell(p)) && !w.isPit(cell(p))));
      if (!stop || dist(stop, hero) > 0) return w.expose(e); // увернулся или встал за преграду
      w.fought = true;
      const outcome = w.attackRoll(e.id, 'hero', R.ENEMIES.mimic.atk, w.heroAc(true), w.edge(e, lit(w) ? 1 : 0));
      if (outcome === 'miss') {
        w.flubEnemy(e, true);
        return w.expose(e);
      }
      const [n, sides, plus] = R.MIMIC.tongue;
      w.hurtHero(w.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), 'tongue', e.id, true);
      if (w.s.over || e.hp <= 0) return;
      const to = cells[0];
      if (!near(w, e, hero)) {
        if (!w.canShove(to) || w.dropAt(cell(to)) || w.firm(e)) return;
        w.emit({ kind: 'pull', who: e.id, target: 'hero', from: { x: hero.x, y: hero.y }, to: { x: to.x, y: to.y } });
        w.throwHero(to, 'pulled');
      }
      if (w.s.over || w.moved || !near(w, e, hero) || hero.heldBy !== null) return;
      hero.heldBy = e.id;
      w.emit({ kind: 'grab', who: e.id, target: 'hero' });
    },
    spit(w, e, cells) {
      if (inside(w, cells)) w.areaHit(e, R.MICROBE.spit, R.MICROBE.spitDc, 'spit');
      if (!w.s.over) for (const p of cells) if (!w.solid(cell(p))) w.infect(cell(p));
    },
  };

  // ---------- мимик ----------

  const ONCE = new Set(['smoke', 'spores', 'fear']);
  /* Раскрытый мимик. Вплотную кусает и держит; издали бьёт языком, прыгает через ход, кидается, захлопывается.
   * Поля: leapt — прыгал в прошлый ход; shot — его обстреляли; shut — захлопнулся; lost — сколько ходов не видит героя;
   * bared — уже раскрывался; swallowed — проглоченная вещь; used — разовое свойство потрачено. */
  function mimic(w, e) {
    if (e.disguised) return;
    const { hero } = w.s;
    const G = R.MIMIC;
    const door = e.disguise === 'door';
    const gift = w.giftOf(e);
    const { shut, shot } = e;
    e.shut = false;
    e.shot = false;
    e.hurt = false;
    tick(e, 'tongueCd', 'spores');
    if (e.telegraph) {
      if (--e.telegraph.in <= 0) w.resolveTelegraph(e);
      return;
    }
    if (e.open) { // язык на полу
      e.open = false;
      return;
    }
    if (near(w, e, hero)) {
      e.lost = 0;
      e.leapt = false;
      w.strike(e, { hold: true });
      return;
    }
    const seen = w.heroSees(cell(e));
    e.lost = seen ? 0 : (e.lost || 0) + 1;
    if (door && (dist(e, hero) > G.farAway || e.lost >= G.vanishAfter)) return w.vanish(e);
    if (!seen) {
      if (!door && e.lost >= G.hideAfter && !w.obj[cell(e)] && !w.fire[cell(e)]) w.hide(e);
      return;
    }
    if (gift && ONCE.has(gift.effect) && !e.used && dist(e, hero) <= G.farAway) return w.unleash(e, gift);
    if (lick(w, e)) return;
    if (!door && !e.leapt && moveToward(w, e, [cell(hero)], null, 'leap')) {
      e.leapt = true;
      return;
    }
    e.leapt = false;
    if (e.disguise === 'bookshelf' && dist(e, hero) <= G.bookRange) return w.strike(e, { ranged: true, dmg: G.book, what: 'book' });
    if (gift && gift.effect === 'spit' && dist(e, hero) <= gift.range) return w.strike(e, { ranged: true, dmg: [...gift.dice, gift.dmg] });
    if (shot && !shut) w.clamUp(e);
  }
  /* Объявляет удар языком по прямой до первой преграды. */
  function lick(w, e) {
    const { hero } = w.s;
    const G = R.MIMIC;
    if (e.tongueCd > 0 || !aligned(e, hero) || dist(e, hero) > G.tongueRange) return false;
    const [dx, dy] = DIRS8[dirTo(e, hero)];
    const cells = [];
    for (let k = 1; k <= G.tongueRange; k++) {
      const p = { x: e.x + dx * k, y: e.y + dy * k };
      const c = cell(p);
      if (!M.inside(p.x, p.y) || w.tiles[c] === WALL || corner(w, c - dy * W - dx, c) >= 0 || (w.solid(c) && !w.isPit(c)) || (w.who[c] && w.who[c] !== hero)) break;
      cells.push(p);
    }
    if (!cells.some((p) => dist(p, hero) === 0) || !w.canStand(cell(cells[0])) || w.dropAt(cell(cells[0]))) return false;
    if (!announce(w, e, 'tongue', cells, 1)) return false;
    e.tongueCd = G.tongueCd + 1;
    return true;
  }
  /* Где исчезнувшая дверь подстережёт героя: узкое место коридора в нескольких шагах, которого он сейчас не видит; -1 — негде. */
  function ambush(w) {
    const { hero, map, corpses } = w.s;
    const [from, to] = R.MIMIC.ambush;
    const inRoom = (p) => map.rooms.some((r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h);
    const shy = [map.start, map.stairs, map.exit, map.npc, map.dragon, map.secret && map.secret.lever,
      ...map.objects.filter((o) => o.type === 'campfire' || o.type === 'campfire_out')].filter(Boolean);
    const walk = (c) => w.tiles[c] === FLOOR && (!w.solid(c) || (!!w.obj[c] && w.obj[c].type === 'door')) && !w.isPit(c);
    const f = field([cell(hero)], walk, w);
    const spots = [];
    for (let c = W; c < N - W; c++) {
      if (f[c] < from || f[c] > to || w.who[c] || w.obj[c] || w.fire[c] || w.infected[c] || w.goo[c] || w.heroSees(c)) continue;
      const p = point(c);
      const pipe = [[1, W], [W, 1]].some(([a, b]) => wallAt(w, c - a) && wallAt(w, c + a) && walk(c - b) && walk(c + b));
      if (!pipe || inRoom(p) || map.openings.some((o) => dist(o, p) === 0) || shy.some((q) => dist(q, p) <= 2) || corpses.some((k) => dist(k, p) === 0)) continue;
      spots.push(c);
    }
    return spots.length ? w.pick(spots) : -1;
  }

  // ---------- Пряха и Алхимик — в bosses.js ----------

  const Bosses = BossKit.create({ DIRS8, near, around, dist, cell, point, corner, fan, dirTo, areas, leaves, seals, announce, square, approach, bounce,
    stepAway, canSwap, swapPays, sheltered, landing, trample, tick, ready, appear, doors, muster, shift, blast, SMASHED, BREAKS });
  Object.assign(STRIKES, Bosses.STRIKES);

  // ---------- Крючник, Налётчица, «Зоркий» — в movers.js ----------

  const Movers = MoverKit.create({ DIRS8, near, around, dist, cell, point, corner, dirTo, aligned, field, terrain, approach, moveToward, seals, areaAt,
    announce, escapable, isChoke, trait });
  Object.assign(STRIKES, Movers.STRIKES);
  for (const id of Object.keys(Movers.STRIKES)) ROOTED.add(id);

  const KINDS = {
    ...Bosses.KINDS, spiderling: melee, ...Movers.KINDS,
    larva, beetle: melee, sporeling: melee, wolf, rats, slime, skeleton_archer: archer, shieldbearer, shaman, brute, ghost,
    rat_mother: ratMother, garrick, boss, microbe,
  };

  /* Перед обычным ходом вида: true — ход потрачен. Наполняет elites.js. */
  const HOOKS = { wolf: pack };

  // ---------- ход ----------

  const PRESSING = new Set(['chain', 'spin', 'brazier_throw', 'knives', 'spit']); // после такого удара ещё и шагает к герою
  const LUNGERS = new Set(['rats', 'shieldbearer', 'brute', 'brute_seesaw', 'rat_mother', 'garrick', 'hookman']);
  const COVERS = new Set(['rats', 'slime', 'shieldbearer', 'brute', 'hookman', 'raider']);
  /* Ход преследователя, который видит героя. */
  function fight(w, e) {
    if (e.shoves >= 2 && LUNGERS.has(e.type) && dist(e, w.s.hero) > 1 && lunge(w, e)) return;
    tick(e, 'swapCd');
    if (Movers.snipe(w, e)) return;
    if (dist(e, w.s.hero) > R.AI.sight) { moveToward(w, e, [cell(w.s.hero)]); return; } // сторож видит дальше, чем виден сам
    if (swapper(w, e)) return;
    const here = cell(e);
    const said = w.events.length;
    KINDS[e.type](w, e);
    if (e.sniped) e.shy = R.AI.shy;
    else tick(e, 'shy');
    if (e.shy > 0 && COVERS.has(e.type) && e.hp > 0 && cell(e) === here && w.events.length === said) takeCover(w, e);
  }

  function takeTurn(w, e) {
    (w.done || (w.done = new Set())).add(e.id);
    if (e.fresh) { e.fresh = false; return; } // призванный: первый ход осматривается
    if (w.s.camp && HOOKS.zone(w, e)) return; // лежит, в пузыре, замер в тишине, готовит прыжок: zone-fx.js
    if (e.brood !== undefined && w.s.enemies.some((a) => a.id === e.brood && a.mode === 'deal')) return; // пока Гаррик торгуется, его крысы ждут
    const busy = !!e.telegraph || !!e.open;
    const { noWall, tangled, last } = e;
    if (e.low) e.low = false; // поднял щит
    ownTurn(w, e);
    if (noWall) e.noWall = false; // провал прошлого хода отработан
    if (tangled) e.tangled = false;
    if (e.last && e.last === last && !busy && !e.telegraph) e.last = null; // сделал что-то другое — приём снова доступен
  }
  function ownTurn(w, e) {
    if (e.buff > 0) e.buff--;
    if (e.summon && arrive(w, e)) return;
    if (e.type === 'mimic') return mimic(w, e);
    if (e.type === 'cocoon') {
      if (--e.cd <= 0) w.hatch(e);
      return;
    }
    if (e.type === 'larva' && feed(w, e)) return;
    if (e.type === 'slime' || e.type === 'larva') { // ходит через ход
      e.rested = !e.rested;
      if (e.rested) return;
    }
    if (e.type === 'larva' && crawl(w, e)) return;
    if (e.telegraph) {
      e.telegraph.in--;
      if (e.telegraph.in > 0) return;
      const { attack } = e.telegraph;
      w.resolveTelegraph(e);
      if (PRESSING.has(attack) && !w.s.over && !w.moved && e.hp > 0 && e.mode === 'chase' && dist(e, w.s.hero) > 1) approach(w, e);
      if (e.type === 'boss') combo(w, e);
      return;
    }
    if (Movers.resting(e)) return;
    if (e.open) { // промахнулся с размаха — открыт
      if (e.rests > 1) { e.rests--; return; } // громила на качелях переводит дух дольше: wild-foes.js
      e.open = false;
      return;
    }
    if (e.sack && (e.mode === 'flee' || e.mode === 'chase')) return sack(w, e);
    if (e.mode === 'flee') return garrickFlee(w, e);
    if (e.mode === 'deal') return garrickDeal(w, e);
    if (HOOKS[e.type] && HOOKS[e.type](w, e)) return;
    if (w.s.camp && HOOKS.camp(w, e)) return; // враг в лагере выбирает цель сам: camp.js

    const seen = sees(w, e);
    const hurt = e.hurt;
    e.hurt = false;
    e.sniped = hurt && dist(e, w.s.hero) > 1;
    if (e.mode === 'chase' && (e.rally || seen) && rally(w, e)) return;
    if (e.mode === 'chase') {
      if (seen) {
        e.goal = { x: w.s.hero.x, y: w.s.hero.y };
        return fight(w, e);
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
      if (quick) fight(w, e); // ищущий настороже и хода не теряет
      else if (seen) Movers.greet(w, e);
      return;
    }
    if (e.type === 'rats' && followScent(w, e)) return;
    if (e.mode === 'search') return search(w, e);
    calm(w, e);
  }

  const kit = { announce, approach, moveToward, stepAway, bounce, archer, melee, calm, goHome, wander, tick, ready, blast, turned }; // для elites.js и camp.js
  return { KINDS, HOOKS, LUNGERS, PRESSING, kit, CHASM, DIRS, DIRS8, STEP, near, around, corner, gap, fan, aligned, turnGap, dist, cell, point, dirTo, smell, reached, field, terrain, isChoke, ambush, takeTurn, ROOTED, STRIKES, escapable, fairShove, seals, trait, dodgeOf, hop, lit, MITES, Bosses, Movers };
});
