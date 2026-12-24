/* Два врага второго уровня: Новобранец в ведре (recruit, Старая застава) и Мимик-попутчик (tree_mimic, Старый лес). Оба приходят и в налётах.
 * Логика без DOM; показ — src/camp-foes-view.js. Подключать после zone-fx.js, до biomes.js. Браузер: глобал CampFoes. Node: require('./camp-foes.js').
 *
 * НОВОБРАНЕЦ. Слеп. Слышит героя не дальше hear клеток, если тот в этот ход шагнул или ударил; постоял — тишина. Поворачивается носом к звуку (nose — номер DIRS).
 *   Звук на одной линии с носом и не дальше run — опускает копьё (приём recruit_charge, отмечена прямая), через ход бежит до первой преграды. Первый на пути, свой или
 *   чужой, получает 3к8, Ловкость 13 — половина. Потом оглушён (open). ЛЮБОЙ удар по нему (попал или нет, чей угодно) поворачивает нос на четверть по часовой, отметка
 *   перерисовывается сразу. Повернулся на героя — у героя всегда есть полный ход уйти. Солдат, которого он сбил, 3 хода бьёт его (grudge { id, till }).
 *   heard { x, y, till } — откуда был звук. Приказам строя и рогу не подчиняется: он их не слышит в ведре.
 *
 * МИМИК. disguised: 'tree_mimic' — стоит деревом. ВЗГЛЯД (camp.gaze): герой смотрит туда, куда шагнул, ударил или выстрелил; видит половину поля перед собой.
 *   { dx, dy, place } — сторона; { at, place } — не сводит глаз с клетки at, даже когда отступает (tree_watch, хода не тратит), пока не ударит в другую сторону или не потеряет из виду.
 *   Под взглядом мимик не шевелится и не раскрывается. Вне взгляда подходит на клетку за ход, а с reach клеток открывает дупло: отмечена прямая (tree_tongue).
 *   Через ход язык: первый на прямой получает урон, подтянут и схвачен (hero.heldBy, вырваться — R.MIMIC.escapeDc). Дальше два укуса, каждый отмечен (tree_chew), и он выплёвывает.
 *   Ударили по дереву — вскрыт и теряет ход. Стрела в открытое дупло — язык прибит (nailed) на 2 хода. Корни леса его путают. Потерял героя на 3 хода — снова дерево.
 *   rest — ходов до нового языка; mouth — кого держит ('hero' или номер), chew — сколько укусов осталось; lost — ходов без героя; still — ходов под взглядом (в налёте).
 *
 * ДЕЙСТВИЯ: tree_knock {x,y} — постучать: обычное дерево хода не тратит (раз в ход), мимик получает удар; tree_watch {x,y} — следить, хода не тратит;
 *   recruit_tap {x,y} — один удар или стрела: ровно четверть оборота. Отказы: tree_none, tree_again, recruit_far.
 * СОБЫТИЯ: recruit_hear, recruit_face { who, nose }, recruit_turn { who, nose, cells, in }, recruit_crash { who, x, y, hit }, recruit_grudge { who, target },
 *   tree_open, tree_mask, tree_grow { who, x, y }, tree_creep { who, from, to }, tree_nailed, tree_spit { who }, tree_knock, tree_watch { x, y, on }. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'), require('./camp.js'), require('./zone-fx.js'));
  else root.CampFoes = factory(root.MapGen, root.Rules, root.AI, root.Camp, root.ZoneFx);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI, Camp, ZoneFx) {
  'use strict';

  const { DIRS, dist, near, cell } = AI;
  const { kit } = ZoneFx;
  const { xy, same } = kit;
  const TREE = 'tree_mimic';
  const T = {
    hear: 6, run: 4, charge: [3, 8, 0], chargeDc: 13, grudge: 3, recall: 3,
    creep: 8, reach: 3, tongue: 4, bite: [1, 6, 2], chews: 2, rest: 2, nailed: 2, lost: 3, still: 6, // still — столько ходов налёта терпит взгляд
    knock: 6, watch: 8,
  };
  const SOLDIERS = new Set(['shieldbearer', 'skeleton_archer']);
  const NOISY = new Set(['attack', 'push', 'jump', 'recruit_tap', 'tree_knock']);

  const placeOf = (s) => s.place || 'camp';
  const raids = (w, e) => e.raid !== undefined && placeOf(w.s) === 'camp';
  const pretends = (e) => e.disguised === TREE && e.hp > 0;
  const heroHere = (w) => !w.absent && !w.dream;
  const says = (w, kind, e, more = {}) => w.emit({ kind, who: e.id, x: e.x, y: e.y, ...more });
  /* Стражники, до которых есть дело: стоят на своих клетках. */
  const standing = (w) => (placeOf(w.s) === 'camp' ? w.s.camp.allies.filter((a) => !a.down && w.who[cell(a)] && w.who[cell(a)].ally === a.id) : []);

  // ---------- взгляд ----------

  /* Куда смотрит герой: { dx, dy, at? } или null — только пришёл, оглядывается. */
  function gaze(s) {
    const g = s.camp && s.camp.gaze;
    if (!g || g.place !== placeOf(s)) return null;
    return g.at ? { dx: g.at.x - s.hero.x, dy: g.at.y - s.hero.y, at: g.at } : { dx: g.dx, dy: g.dy };
  }
  const ahead = (s, p) => { const g = gaze(s); return !g || (p.x - s.hero.x) * g.dx + (p.y - s.hero.y) * g.dy >= 0; };
  const gazed = (w, p) => heroHere(w) && w.heroSees(cell(p)) && ahead(w.s, p);

  function acted(w, action, from) {
    const { hero, camp } = w.s;
    const moved = !same(from, hero);
    w.loud = moved || NOISY.has(action.type) || !!w.fought;
    const place = placeOf(w.s);
    const g = gaze(w.s);
    const aim = Number.isInteger(action.x) && NOISY.has(action.type) && action.type !== 'jump' && !same(action, hero) ? action : null;
    const look = (dx, dy) => { camp.gaze = { dx: Math.sign(dx), dy: Math.sign(dy), place }; };
    if (aim) { if (!g || !g.at || !same(g.at, aim)) look(aim.x - hero.x, aim.y - hero.y); }
    else if (g && g.at && (same(g.at, hero) || !w.heroSees(cell(g.at)))) look(moved ? hero.x - from.x : g.dx, moved ? hero.y - from.y : g.dy);
    else if (moved && !(g && g.at)) look(hero.x - from.x, hero.y - from.y);
  }

  // ---------- новобранец ----------

  const open = (w, p) => M.inside(p.x, p.y) && w.tiles[cell(p)] === M.FLOOR && !w.solid(cell(p));
  /* Прямая по носу до преграды; упёрся носом — своя же клетка. */
  function lane(w, e) {
    const [dx, dy] = DIRS[e.nose];
    const out = [];
    for (let k = 1; k <= T.run; k++) {
      const p = { x: e.x + dx * k, y: e.y + dy * k };
      if (!open(w, p)) break;
      out.push(p);
    }
    return out.length ? out : [xy(e)];
  }
  const noseTo = (a, b) => (Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? (b.x > a.x ? 1 : 3) : b.y > a.y ? 2 : 0);
  const has = (cells, p) => cells.some((q) => same(q, p));
  function face(w, e, nose) {
    if (e.nose === nose) return;
    e.nose = nose;
    w.emit({ kind: 'recruit_face', who: e.id, nose });
  }
  /* По ведру попали или промахнулись рядом: четверть оборота по часовой. */
  function blow(w, id) {
    const e = w.s.enemies.find((q) => q.id === id);
    if (!e || e.type !== 'recruit' || e.hp <= 0) return;
    e.nose = (e.nose + 1) % 4;
    const t = e.telegraph;
    if (t && t.attack === 'recruit_charge') {
      const cells = lane(w, e);
      const soon = w.done && w.done.has(e.id) ? 1 : 2; // полный ход, чтобы уйти
      e.telegraph = { ...t, cells, in: has(cells, w.s.hero) && !has(t.cells, w.s.hero) ? Math.max(t.in, soon) : t.in };
    }
    w.emit({ kind: 'recruit_turn', who: e.id, nose: e.nose, ...(e.telegraph ? { cells: e.telegraph.cells.map(xy), in: e.telegraph.in } : {}) });
  }
  function listen(w, e) {
    const { hero, turn } = w.s;
    const loud = heroHere(w) && w.loud && !(hero.unseen > 0) && dist(e, hero) <= T.hear;
    const at = loud ? hero : e.mode === 'investigate' && e.goal ? e.goal : null; // шум боя
    if (at) {
      if (!e.heard) says(w, 'recruit_hear', e);
      e.heard = { x: at.x, y: at.y, till: turn + T.recall };
    } else if (e.heard && (turn > e.heard.till || same(e.heard, e))) e.heard = null;
    e.mode = e.heard ? 'chase' : 'patrol';
    e.goal = e.heard ? xy(e.heard) : null;
    return e.heard;
  }
  const lined = (a, b) => (a.x === b.x) !== (a.y === b.y);
  /* К цели: на линии — копьё вниз, иначе шаг туда, откуда линия есть. false — некуда. */
  function stalk(w, e, goal) {
    const { hero } = w.s;
    if (lined(e, goal) && dist(e, goal) <= T.run) {
      const was = e.nose;
      e.nose = noseTo(e, goal);
      const cells = lane(w, e);
      e.nose = was;
      if (has(cells, goal)) {
        face(w, e, noseTo(e, goal));
        const at = heroHere(w) && has(cells, hero);
        if (at && (!w.heroSees(cell(e)) || !AI.escapable(w, cells, 1))) return true; // нечестно: ждёт
        w.telegraph(e, 'recruit_charge', cells, 1);
        return true;
      }
    }
    const ok = AI.terrain(w, e);
    const side = AI.around(w, cell(e)).filter((c) => ok(c) && !w.who[c]).map(AI.point).filter((p) => lined(p, goal) && dist(p, goal) <= T.run && w.clear(p, goal))
      .sort((a, b) => dist(a, goal) - dist(b, goal) || cell(a) - cell(b))[0];
    const from = xy(e);
    const went = side && !w.goo[cell(e)] ? w.moveEnemy(e, side) : AI.kit.moveToward(w, e, [cell(goal)]);
    if (e.hp > 0 && went) face(w, e, noseTo(same(from, e) || lined(e, goal) ? e : from, same(from, e) || lined(e, goal) ? goal : e));
    return went;
  }
  function recruit(w, e) {
    if (w.dream) return true;
    if (e.telegraph) {
      if (--e.telegraph.in <= 0) w.resolveTelegraph(e);
      return true;
    }
    if (e.open) { e.open = false; return true; }
    e.hurt = false;
    const heard = listen(w, e);
    if (heard) { stalk(w, e, heard); return true; }
    if (!raids(w, e)) return true; // стоит и слушает
    const guard = standing(w).filter((a) => dist(a, e) <= T.run && w.clear(e, a)).sort((a, b) => dist(a, e) - dist(b, e))[0];
    if (guard && !near(w, e, w.s.camp.pot) && stalk(w, e, guard)) return true;
    return false;
  }
  function smite(w, e, who) {
    const { hero } = w.s;
    if (who === hero) return w.areaHit(e, T.charge, T.chargeDc, 'recruit_charge');
    if (!who.id && !who.ally) return undefined; // котелок и прочее: просто упёрся
    const id = who.ally || who.id;
    const total = w.dice('damage', e.id, id, T.charge);
    const ok = w.check(id, e.id, 'save', who.ally ? 2 : w.statsOf(who).dex, T.chargeDc);
    const amount = ok ? Math.floor(total / 2) : total;
    if (who.ally) return Camp.blast(w, new Set([cell(who)]), amount, 'recruit_charge');
    w.hurtEnemy(who, amount, 'recruit_charge', e.id);
    who.hurt = false; // ударил не герой
    if (who.hp <= 0 || !SOLDIERS.has(who.type)) return undefined;
    who.grudge = { id: e.id, till: w.s.turn + T.grudge };
    return w.emit({ kind: 'recruit_grudge', who: who.id, target: e.id, x: who.x, y: who.y });
  }
  function charge(w, e, cells) {
    let last = null;
    let hit = null;
    if (near(w, e, cells[0])) for (const p of cells) {
      const who = w.who[cell(p)];
      if (who && who !== e && !(who === w.s.hero && w.absent)) { hit = who; break; }
      if (!open(w, p)) break;
      last = p;
    }
    if (last) w.moveEnemy(e, last, 'dash');
    e.heard = null;
    if (e.hp <= 0 || w.s.over) return;
    if (hit && !near(w, e, hit)) hit = null; // его остановили на полпути
    says(w, 'recruit_crash', e, { hit: !!hit });
    if (hit) smite(w, e, hit);
    if (!w.s.over) w.expose(e);
  }

  /* Солдат, которого сбил новобранец, бьёт его как чужого. */
  function avenge(w, e) {
    const { turn, enemies, camp } = w.s;
    const foe = enemies.find((q) => q.id === e.grudge.id && q.hp > 0);
    if (!foe || turn > e.grudge.till) { e.grudge = null; return false; }
    const yard = placeOf(w.s) === 'outpost' && camp.fx && camp.fx.outpost;
    if (w.dream || e.telegraph || e.open || e.mode === 'sleep' || (yard && yard.fired === turn)) return false;
    const close = near(w, e, foe);
    if (!close && !(e.type === 'skeleton_archer' && dist(e, foe) <= 5 && w.clear(e, foe))) { AI.kit.moveToward(w, e, [cell(foe)]); return true; }
    if (e.facing !== undefined) e.facing = AI.dirTo(e, foe);
    const st = w.statsOf(e);
    w.emit({ kind: 'attack', who: e.id, target: foe.id, style: close ? 'melee' : 'shoot', from: xy(e), to: xy(foe) });
    const out = w.attackRoll(e.id, foe.id, st.atk, w.armor(foe, e), 0);
    if (out === 'miss') return true;
    const [n, sides, plus] = st.dmg;
    w.hurtEnemy(foe, w.bite(e, foe.id, [out === 'crit' ? n * 2 : n, sides, plus]), e.type, e.id);
    foe.hurt = false;
    return true;
  }

  // ---------- мимик-попутчик ----------

  function unmask(w, e) {
    Object.assign(e, { disguised: null, bared: true, mode: 'chase', lost: 0, still: 0, hurt: false });
    w.fov = null;
    says(w, 'tree_open', e);
  }
  function mask(w, e) {
    Object.assign(e, { disguised: TREE, mode: 'sleep', base: 'sleep', telegraph: null, open: false, lost: 0, still: 0, goal: null });
    w.fov = null;
    says(w, 'tree_mask', e);
  }
  /* Вскрыли ударом (World.reveal): ход потерян. */
  function bared(w, e) {
    Object.assign(e, { open: true, telegraph: null, still: 0 });
    w.freshTree = e;
  }
  function letGo(w, e) {
    const { hero } = w.s;
    if (hero.heldBy === e.id) {
      hero.heldBy = null;
      w.emit({ kind: 'release', who: e.id, target: 'hero' });
    }
    e.mouth = null;
    e.chew = 0;
  }
  /* Рана мимика: стрела в открытое дупло прибивает язык. */
  function hurt(w, e) {
    if (e.type !== TREE || e.hp <= 0 || w.blow !== 'shoot' || w.freshTree === e || !(e.telegraph || e.open)) return;
    letGo(w, e);
    Object.assign(e, { telegraph: null, open: false, nailed: T.nailed });
    says(w, 'tree_nailed', e);
  }
  /* Корни леса: замах сорван, добыча упущена. */
  function tangle(w, e) {
    if (e.type !== TREE || e.hp <= 0) return;
    letGo(w, e);
    e.telegraph = null;
  }
  /* Прямая через p на длину языка, до стены или преграды; null — до p не достать. */
  function line(w, e, p) {
    const n = dist(e, p);
    const out = [];
    let prev = cell(e);
    for (let k = 1; k <= T.tongue; k++) {
      const q = { x: Math.round(e.x + (p.x - e.x) * k / n), y: Math.round(e.y + (p.y - e.y) * k / n) };
      if (!M.inside(q.x, q.y) || w.tiles[cell(q)] === M.WALL || AI.corner(w, prev, cell(q)) >= 0 || (w.solid(cell(q)) && !w.isPit(cell(q)))) break;
      out.push(q);
      prev = cell(q);
    }
    return has(out, p) ? out : null;
  }
  function preyOf(w, e) {
    const { hero } = w.s;
    const list = raids(w, e) ? standing(w) : [];
    if (heroHere(w) && !(hero.unseen > 0) && w.heroSees(cell(e))) list.unshift(hero);
    return list.filter((p) => dist(p, e) <= T.reach && w.clear(e, p)).sort((a, b) => dist(a, e) - dist(b, e));
  }
  /* Дупло открылось: отметить прямую. */
  function lick(w, e) {
    if (e.rest > 0) return false;
    const { hero } = w.s;
    for (const p of preyOf(w, e)) {
      const cells = line(w, e, p);
      if (!cells || (heroHere(w) && has(cells, hero) && (!w.heroSees(cell(e)) || !AI.escapable(w, cells, 1)))) continue;
      if (e.disguised) unmask(w, e);
      w.telegraph(e, 'tree_tongue', cells, 1);
      return true;
    }
    return false;
  }
  function creep(w, e, goal) {
    const from = xy(e);
    const before = heroHere(w) && w.heroSees(cell(e));
    if (!AI.kit.moveToward(w, e, [cell(goal)], null, e.disguised ? 'creep' : 'walk')) return false;
    w.fov = null;
    if (e.disguised && !same(from, e) && (before || (heroHere(w) && w.heroSees(cell(e))))) w.emit({ kind: 'tree_creep', who: e.id, from, to: xy(e) });
    return true;
  }
  function lurk(w, e) {
    const { hero, camp } = w.s;
    const watched = gazed(w, e);
    const raid = raids(w, e);
    if (!watched && lick(w, e)) return true;
    if (raid) {
      e.inside = true; // отряд его не ждёт
      const arrived = near(w, e, camp.pot) || standing(w).some((a) => near(w, e, a));
      const stuck = watched || !creep(w, e, camp.pot);
      e.still = stuck ? (e.still || 0) + 1 : 0;
      if (arrived || e.still >= T.still) unmask(w, e); // притворяться больше незачем
      return true;
    }
    if (!watched && heroHere(w) && !(hero.unseen > 0) && dist(e, hero) <= T.creep) creep(w, e, hero);
    return true;
  }
  function tree(w, e) {
    if (w.dream) { if (!e.disguised) mask(w, e); return true; }
    if (e.nailed > 0) { e.nailed--; return true; }
    if (e.telegraph) {
      if (--e.telegraph.in <= 0) w.resolveTelegraph(e);
      return true;
    }
    if (e.open) { e.open = false; return true; }
    if (e.pinned) { e.pinned = false; return true; }
    if (e.rest > 0) e.rest--;
    e.hurt = false;
    if (e.disguised) return lurk(w, e);
    if (lick(w, e)) return true;
    if (raids(w, e)) { e.inside = true; return false; } // бредёт к котелку, как все
    const { hero } = w.s;
    const seen = w.heroSees(cell(e)) && !(hero.unseen > 0);
    e.lost = seen ? 0 : (e.lost || 0) + 1;
    if (e.lost >= T.lost) mask(w, e);
    else if (seen && dist(e, hero) > 1) creep(w, e, hero);
    return true;
  }
  const chewOn = (w, e, who) => w.telegraph(e, 'tree_chew', [xy(who)], 1);
  function seize(w, e, who) {
    e.mouth = who === w.s.hero ? 'hero' : who.id;
    e.chew = T.chews;
    chewOn(w, e, who);
  }
  function tongue(w, e, cells) {
    const { hero } = w.s;
    e.rest = T.rest;
    let who = null;
    for (const p of cells) {
      const q = w.who[cell(p)];
      if (q && q !== e && !(q === hero && w.absent)) { who = q; break; }
      if (w.solid(cell(p)) && !w.isPit(cell(p))) break;
    }
    if (!who || (who !== hero && !who.id && !who.ally)) return w.expose(e);
    const st = w.statsOf(e);
    const [n, sides, plus] = st.dmg;
    const [to] = cells;
    if (who.ally) { // стражника не утащить
      const a = w.s.camp.allies.find((q) => q.id === who.ally);
      Camp.blast(w, new Set([cell(a)]), w.dice('damage', e.id, a.id, st.dmg), 'tree_tongue');
      return w.expose(e);
    }
    const mine = who === hero;
    if (mine) w.fought = true;
    const out = w.attackRoll(e.id, mine ? 'hero' : who.id, st.atk, mine ? w.heroAc(true) : w.armor(who, e), mine ? w.edge(e) : 0);
    if (out === 'miss') return w.expose(e);
    const amount = w.dice('damage', e.id, mine ? 'hero' : who.id, [out === 'crit' ? n * 2 : n, sides, plus]);
    if (mine) w.hurtHero(amount, 'tree_tongue', e.id, true);
    else { w.hurtEnemy(who, amount, 'tree_tongue', e.id); who.hurt = false; }
    if (w.s.over || w.moved || e.hp <= 0) return undefined;
    if (who.hp <= 0) return w.expose(e);
    if (!near(w, e, who)) {
      const clear = kit.free(w, to) && !w.dropAt(cell(to));
      if (!clear || (mine ? w.firm(e) : !w.movable(who))) return w.expose(e);
      if (mine) {
        w.emit({ kind: 'pull', who: e.id, target: 'hero', from: xy(hero), to: xy(to) });
        w.throwHero(to, 'pulled');
      } else kit.put(w, who, to, 'pulled');
    }
    if (w.s.over || w.moved || who.hp <= 0 || !near(w, e, who) || (mine && hero.heldBy !== null)) return w.s.over ? undefined : w.expose(e);
    if (mine) {
      hero.heldBy = e.id;
      w.emit({ kind: 'grab', who: e.id, target: 'hero' });
    } else who.pinned = true;
    return seize(w, e, who);
  }
  function chew(w, e) {
    const { hero } = w.s;
    const who = e.mouth === 'hero' ? (hero.heldBy === e.id && !w.absent ? hero : null) : w.s.enemies.find((q) => q.id === e.mouth && q.hp > 0);
    if (!who || !near(w, e, who)) { letGo(w, e); return w.expose(e); }
    const mine = who === hero;
    const amount = w.dice('damage', e.id, mine ? 'hero' : who.id, T.bite);
    if (mine) { w.fought = true; w.hurtHero(amount, 'tree_chew', e.id); } else { w.hurtEnemy(who, amount, 'tree_chew', e.id); who.hurt = false; }
    if (w.s.over || w.moved || e.hp <= 0) return undefined;
    e.chew--;
    if (who.hp > 0 && e.chew > 0) {
      if (!mine) who.pinned = true;
      return chewOn(w, e, who);
    }
    letGo(w, e);
    e.rest = T.rest;
    says(w, 'tree_spit', e);
    return w.expose(e);
  }

  // ---------- врезки ----------

  /* Перед ходом врага (AI.HOOKS.zone): true — ход потрачен. */
  function turn(w, e) {
    if (e.type === 'recruit') return recruit(w, e);
    if (e.type === TREE) return tree(w, e);
    return !!e.grudge && avenge(w, e);
  }
  /* Новобранец в налёте шагнул как все: нос туда же. */
  function moved(w, e, from, to) { if (e.type === 'recruit' && !(e.telegraph) && !same(from, to)) e.nose = noseTo(from, to); }
  /* Герой уходит из места: никто никого не держит, вскрытый снова дерево. */
  function leave(w) {
    for (const e of w.s.enemies) {
      if (e.grudge) e.grudge = null;
      if (e.type === 'recruit') Object.assign(e, { heard: null });
      if (e.type !== TREE) continue;
      Object.assign(e, { mouth: null, chew: 0, nailed: 0, rest: 0, still: 0 });
      if (e.raid === undefined) Object.assign(e, { disguised: TREE, mode: 'sleep', base: 'sleep', lost: 0 });
    }
  }
  /* Поля новичка (Combat.makeEnemy). */
  function born(e, src, rng) {
    if (e.type === 'recruit') Object.assign(e, { nose: src.nose === undefined ? rng.int(0, 3) : src.nose, mode: 'patrol', base: 'patrol' });
    if (e.type === TREE) Object.assign(e, { disguised: TREE, disguise: TREE, mode: 'sleep', base: 'sleep', rest: 0 });
  }

  // ---------- действия героя ----------

  const forest = (w) => (placeOf(w.s) === 'forest' && w.s.camp.fx && w.s.camp.fx.forest) || null;
  const pretenders = (w) => w.s.enemies.filter(pretends);
  /* Всё, что выглядит целым деревом: в лесу и настоящие. Пусто, если живого мимика здесь нет: тогда и проверять нечего. */
  function trees(w) {
    const mine = pretenders(w);
    if (!w.s.enemies.some((e) => e.type === TREE)) return [];
    const d = forest(w);
    return [...(d ? d.trees.filter((t) => !t.cut && !d.down.some((f) => f.id === t.id)) : []), ...mine].map(xy);
  }
  const reachable = (w, p) => near(w, p, w.s.hero) || (w.s.hero.kind === 'bow' && dist(p, w.s.hero) > 1 && dist(p, w.s.hero) <= T.knock && w.heroSees(cell(p)));
  const watchable = (w, p) => dist(p, w.s.hero) <= T.watch && w.heroSees(cell(p));
  const free = (w) => forest(w) !== null;
  const FREE = 'free';
  const treeAt = (w, a) => (Number.isInteger(a.x) && Number.isInteger(a.y) && trees(w).find((p) => same(p, a))) || null;
  const bucket = (w, a) => { const e = Number.isInteger(a.x) && Number.isInteger(a.y) && M.inside(a.x, a.y) && w.who[cell(a)]; return e && e.type === 'recruit' && (near(w, e, w.s.hero) || w.outOfReach(e) === null) ? e : null; };
  const ACTIONS = {
    tree_knock(w, a) {
      const { hero, camp, turn: now } = w.s;
      const p = free(w) && treeAt(w, a);
      if (!p || !reachable(w, p)) return { no: 'tree_none' };
      if (camp.knocked === now) return { no: 'tree_again' }; // раньше, чем станет видно, кто это
      const e = w.who[cell(p)];
      if (e && pretends(e)) { w.assault(e); return true; }
      camp.knocked = now;
      w.emit({ kind: 'attack', who: 'hero', target: null, style: near(w, p, hero) ? 'melee' : 'shoot', from: xy(hero), to: xy(p) });
      w.emit({ kind: 'tree_knock', ...p });
      return FREE;
    },
    tree_watch(w, a) {
      const p = treeAt(w, a);
      if (!p || !watchable(w, p)) return { no: 'tree_none' };
      const g = gaze(w.s);
      const off = !!g && !!g.at && same(g.at, p);
      w.s.camp.gaze = { ...(off ? { dx: Math.sign(g.dx), dy: Math.sign(g.dy) } : { at: xy(p) }), place: placeOf(w.s) };
      w.emit({ kind: 'tree_watch', ...p, on: !off });
      return FREE;
    },
    recruit_tap(w, a) {
      const e = bucket(w, a);
      if (!e) return { no: 'recruit_far' };
      w.fought = true;
      w.swing(e, w.profile(AI.gap(w, e, w.s.hero)));
      return true;
    },
  };
  const WAYS = ['вверх', 'вправо', 'вниз', 'влево'];
  /* Что можно сделать с этими двумя сейчас: [{ type, x, y, ... }]. Дерево и мимик в списке неотличимы. */
  function options(w) {
    const { hero, camp, turn: now, enemies, over } = w.s;
    if (over || !enemies.some((e) => e.type === 'recruit' || e.type === TREE)) return [];
    const out = [];
    for (const e of enemies) if (e.type === 'recruit' && bucket(w, e)) out.push({ type: 'recruit_tap', x: e.x, y: e.y, way: WAYS[(e.nose + 1) % 4], nose: (e.nose + 1) % 4 });
    const list = trees(w).sort((a, b) => dist(a, hero) - dist(b, hero) || cell(a) - cell(b));
    if (free(w) && camp.knocked !== now) for (const p of list) if (reachable(w, p)) out.push({ type: 'tree_knock', ...p });
    const g = gaze(w.s);
    for (const p of list) if (watchable(w, p)) out.push({ type: 'tree_watch', ...p, on: !!g && !!g.at && same(g.at, p) });
    return out;
  }

  Object.assign(AI.STRIKES, { recruit_charge: charge, tree_tongue: tongue, tree_chew: chew });
  AI.ROOTED.add('recruit_charge');
  AI.ROOTED.add('tree_tongue');
  AI.KINDS.recruit = AI.KINDS[TREE] = AI.KINDS.beetle; // раскрытый в налёте вплотную бьёт просто
  const NAMES = { recruit_charge: 'Копьё новобранца', tree_tongue: 'Язык мимика', tree_chew: 'Зубы мимика' };

  return { TREE, T, NAMES, ACTIONS, WAYS, gaze, gazed, ahead, acted, blow, bared, hurt, tangle, turn, moved, leave, born, pretends, pretenders, trees, lane, options };
});
