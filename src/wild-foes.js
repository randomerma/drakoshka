/* Крючник-удильщик (angler, Мокрый луг) и Громила на качелях (brute_seesaw, Обрывы): правила и поведение. Логика без DOM; числа — Rules.CAMP.wild.
 * Подключать после biomes.js, до combat.js. Браузер: глобал WildFoes. Node: require('./wild-foes.js'). Показ — src/wild-foes-view.js.
 *
 * УДИЛЬЩИК. Замах (telegraph angler_hook): прямая в len клеток, крюк летит ровно через ход, счёт песни ни при чём. Цепляет первого на прямой, и своего тоже:
 *   спасбросок Силы, провал — урон и тянет на pull клеток, но героя не ставит в круг жабы перед тишиной и в тишину. Пузырь на прямой крюк лопает и застревает в нём.
 *   Не зацепил никого — леска натянута: e.line { cells, left, x, y }, left — ходов героя, пока она висит; x, y — где он сидел: сдвинули, сбили — лески нет.
 *   castAt — ход замаха, следующий не раньше чем через every; hookless — до какого хода без крюка; flat — раньше этого хода не встанет.
 *   line_pull { x, y } — дёрнуть леску (стоя на ней или рядом); x, y — чья. Стрела (attack) в клетку лески рвёт её.
 * ГРОМИЛА. Замах seesaw_jump: дальний край плиты и клетки падения того, что на нём стоит, без поправки на ветер. Сам бросок — ZoneFx (swing). Прыгнул — rests ходов стоит
 *   открытый. jumpAt, herdAt — когда прыгал и когда загонял крысу; lurk — сколько ходов ждал у плиты.
 *   telegraph.rat — крыса, которая ждёт прыжка или броска: своего хода она не делает.
 * НАЛЁТ. Удильщик выдёргивает стражника с поста (леска потом натянута), Громила бросает крысу через заслон (seesaw_fling): одна за волну, raid.flung — номер волны.
 *
 * options(w) → [{ type: 'line_pull' | 'attack', who, x, y, cells, chance? }]; dangers(w) → [{ x, y, who, attack, chance, to?, over? }] — шанс устоять там, где стоит герой.
 * СОБЫТИЯ: line { who, cells, left }, line_end { who }, line_cut { who, x, y }, line_tug { who, ok }, snag { who, x, y }, herd { who, rat }, fling_lost { who }. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'), require('./camp.js'), require('./zone-fx.js'), require('./biomes.js'));
  else root.WildFoes = factory(root.MapGen, root.Rules, root.AI, root.Camp, root.ZoneFx);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI, Camp, ZoneFx) {
  'use strict';

  const { dist, near, cell, point, DIRS8 } = AI;
  const { kit, parts: P } = ZoneFx;
  const { xy, add, same, no } = kit;
  const A = R.CAMP.wild.angler;
  const B = R.CAMP.wild.brute;
  const fx = (w) => w.s.camp && w.s.camp.fx;
  const safe = (w, p) => kit.free(w, p) && !w.isTrap(cell(p)) && !w.fire[cell(p)] && !w.infected[cell(p)];
  const since = (w, at) => (at === undefined ? Infinity : w.s.turn - at);
  /* Проверка героя: в локации одна на ход, как у всех её эффектов. */
  const heroRoll = (w, kind, dc, purpose) => (fx(w) ? kit.heroRoll(w, kind, dc, purpose) : w.check('hero', 'hero', purpose, kit.skill(w.s.hero)[kind], dc, { check: 'zone_' + kind }));
  const allyAt = (w, p) => { const a = w.who[cell(p)]; return (a && a.camp === 'ally' && Camp.standing(w).find((q) => q.id === a.ally)) || null; };
  const raiding = (w, e) => e.raid !== undefined && !w.absent && !w.dream && Camp.home(w.s);

  // ---------- удильщик: леска ----------

  /* Прямая от from в сторону dx, dy: до стены или преграды, не длиннее len. */
  function ray(w, from, dx, dy) {
    const out = [];
    for (let k = 1; k <= A.len; k++) {
      const p = add(from, dx, dy, k);
      const c = cell(p);
      if (kit.wallish(w, p) || AI.corner(w, cell(add(from, dx, dy, k - 1)), c) >= 0 || (w.solid(c) && !w.isPit(c) && !P.bubbleAt(w, p))) break;
      out.push(p);
    }
    return out;
  }
  /* Прямая, на которой цель to — первая; null — не достать. Вплотную не бросает. */
  function lineTo(w, e, from, to) {
    const d = dist(from, to);
    if (d < 2 || d > A.len || !AI.aligned(from, to)) return null;
    const cells = ray(w, from, Math.sign(to.x - from.x), Math.sign(to.y - from.y));
    if (cells.length < d) return null;
    return cells.slice(0, d - 1).some((p) => (w.who[cell(p)] && w.who[cell(p)] !== e) || P.bubbleAt(w, p)) ? null : cells;
  }
  const ready = (w, e) => since(w, e.castAt) >= A.every && w.s.turn >= (e.hookless || 0);
  const taut = (e) => (e.hp > 0 && e.line && !e.prone && same(e.line, e) ? e.line : null);
  function stretch(w, e, cells) {
    if (!cells.length || e.hp <= 0 || w.s.over) return;
    e.line = { cells: cells.map(xy), left: A.taut, ...xy(e) };
    w.emit({ kind: 'line', who: e.id, cells: cells.map(xy), left: A.taut });
  }
  /* Не перед тишиной и не в тишину: в круг жабы крюк героя не ставит. */
  const underTongue = (w, p) => !!P.toadNear(w.s, p) && P.quiet(w.s);
  /* Куда подтянет с конца прямой cells; null — стоит, где стоял. */
  function haul(w, cells, fits) {
    let to = null;
    for (let k = 1; k <= A.pull; k++) {
      const p = cells[cells.length - 1 - k];
      if (!p || !safe(w, p) || !fits(p)) break;
      to = p;
    }
    return to;
  }
  function snatch(w, e, who, cells) {
    const hero = kit.isHero(w, who);
    const { riding } = ZoneFx;
    const b = fx(w) && riding(w.s, kit.idOf(w, who));
    if (b) { P.pop(w, b); return stretch(w, e, cells); } // первый удар достаётся пузырю
    if (hero ? heroRoll(w, 'str', A.dc, 'save') : w.check(who.id, e.id, 'save', w.statsOf(who).str, A.dc, { check: 'zone_str' })) return stretch(w, e, cells);
    const amount = w.dice('damage', e.id, kit.idOf(w, who), A.dmg);
    if (hero) w.hurtHero(amount, 'angler', e.id); else w.hurtEnemy(who, amount, 'angler', e.id);
    if (w.s.over || who.hp <= 0 || (hero && w.holds())) return;
    const to = haul(w, cells, (p) => !hero || !underTongue(w, p));
    if (!to) return;
    if (hero && fx(w)) kit.once(w, 'choir', who); // чужой крюк языка не будит
    kit.put(w, who, to, 'pulled');
  }
  /* Стражника выдернуло с поста; леска висит до него: её ещё можно дёрнуть. */
  function pluck(w, e, a, cells) {
    if (w.check(a.id, e.id, 'save', A.guardStr, A.dc, { check: 'zone_str' })) return stretch(w, e, cells);
    Camp.harm(w, a, w.dice('damage', e.id, a.id, A.guardDmg), 'angler', e.id);
    if (a.down || w.s.over) return;
    const zone = (w.s.map.zones || []).find((z) => z.id === 'camp');
    const to = haul(w, cells, (p) => !zone || (p.x >= zone.x && p.y >= zone.y && p.x < zone.x + zone.w && p.y < zone.y + zone.h));
    if (to) Camp.drag(w, a, to);
    stretch(w, e, cells.slice(0, cells.findIndex((p) => same(p, a)) + 1));
  }
  function hook(w, e, cells) {
    w.fought = true;
    const out = [];
    for (const p of cells) {
      const c = cell(p);
      const b = P.bubbleAt(w, p);
      if (kit.wallish(w, p) || (w.solid(c) && !w.isPit(c) && !b)) break;
      out.push(p);
      if (b) {
        P.burst(w, p);
        w.emit({ kind: 'snag', who: e.id, ...xy(p) });
        break;
      }
      const a = allyAt(w, p);
      if (a) return pluck(w, e, a, out);
      const who = kit.living(w, c);
      if (who && who !== e) return snatch(w, e, who, out);
      if (w.who[c] && w.who[c] !== e) break;
    }
    stretch(w, e, out);
  }

  // ---------- удильщик: ход ----------

  function cast(w, e, cells, announce) {
    if (!cells || !announce(cells)) return false;
    e.castAt = w.s.turn;
    return true;
  }
  /* Шаг к ближайшему месту, откуда крюк достанет до to. */
  function toLine(w, e, to) {
    const land = AI.terrain(w, e);
    const f = AI.field([cell(e)], (c) => land(c) && !w.who[c], w, -1, A.seek);
    let best = -1;
    for (let c = 0; c < f.length; c++) if (f[c] > 0 && f[c] <= A.seek && (best < 0 || f[c] < f[best]) && lineTo(w, e, point(c), to)) best = c;
    return best >= 0 && AI.kit.moveToward(w, e, [best]);
  }
  AI.KINDS.angler = (w, e) => {
    const { hero } = w.s;
    if (near(w, e, hero)) return w.strike(e);
    if (ready(w, e)) {
      if (cast(w, e, lineTo(w, e, e, hero), (cells) => AI.kit.announce(w, e, 'angler_hook', cells, 1))) return true;
      if (!lineTo(w, e, e, hero) && toLine(w, e, hero)) return true;
    }
    return dist(e, hero) > A.len ? AI.kit.approach(w, e) : true; // между бросками сидит
  };
  /* Держит леску; в налёте сперва ищет стражника на посту. */
  AI.HOOKS.angler = (w, e) => {
    if (e.line) {
      if (taut(e)) {
        const left = e.line.left - 1;
        e.line = left > 0 ? { ...e.line, left } : null;
        if (!e.line) w.emit({ kind: 'line_end', who: e.id });
        return true;
      }
      e.line = null;
    }
    if (!raiding(w, e) || !ready(w, e) || near(w, e, w.s.hero) || w.halted === e) return false;
    const { raid, pot } = w.s.camp;
    if ((pot.threat && pot.threat.by === e.id) || !(raid.go || e.inside || !raid.squads)) return false;
    const prey = Camp.standing(w).filter((a) => dist(a, e) <= A.len + 2 && w.clear(e, a)).sort((a, b) => dist(a, e) - dist(b, e));
    for (const a of prey) {
      const tell = (cells) => {
        if (cells.some((p) => same(p, w.s.hero)) && (!w.heroSees(cell(e)) || !AI.escapable(w, cells, 1))) return false;
        w.telegraph(e, 'angler_hook', cells, 1);
        return true;
      };
      if (cast(w, e, lineTo(w, e, e, a), tell)) return true;
    }
    if (!prey.length || (e.lurk || 0) >= A.patience) return false;
    e.lurk = (e.lurk || 0) + 1;
    return !!toLine(w, e, prey[0]);
  };

  // ---------- удильщик: ответы героя ----------

  const holding = (w) => w.s.enemies.filter(taut);
  const reach = (w, e) => e.line.cells.some((p) => same(p, w.s.hero) || near(w, p, w.s.hero));
  /* Рыбак валится и лежит ещё весь следующий ход героя: встанет только потом. */
  function flatten(w, e) {
    kit.topple(w, e);
    if (e.prone) e.flat = w.s.turn + 1;
  }
  function pull(w, a) {
    const { hero } = w.s;
    if (hero.heldBy !== null) return no('no_line');
    const e = holding(w).filter((q) => reach(w, q) && (a.x === undefined || same(q, a)))[0];
    if (!e) return no('no_line');
    const ok = heroRoll(w, 'str', A.tugDc, 'check');
    w.fought = true;
    w.emit({ kind: 'line_tug', who: e.id, ok });
    if (!ok) return true;
    const { cells } = e.line;
    e.line = null;
    let to = null;
    for (const p of cells.slice(0, A.tug)) { if (!safe(w, p)) break; to = p; }
    if (to) kit.put(w, e, to, 'pulled');
    if (e.hp > 0 && fx(w)) P.lash(w, e, e); // в тишине рядом с жабой: язык хватает рыбака
    flatten(w, e);
    return true;
  }
  /* Стрела в клетку лески; null — лески тут нет. */
  function strike(w, a) {
    const { hero } = w.s;
    if (hero.kind !== 'bow' || !Number.isInteger(a.x) || !Number.isInteger(a.y) || !M.inside(a.x, a.y) || w.who[cell(a)]) return null;
    const e = holding(w).find((q) => q.line.cells.some((p) => same(p, a)));
    if (!e) return null;
    if (dist(a, hero) > w.gear.range) return no('out_of_range');
    if (!w.heroSees(cell(a))) return no('no_sight');
    w.emit({ kind: 'attack', who: 'hero', target: null, style: 'shoot', from: xy(hero), to: { x: a.x, y: a.y } });
    w.fought = true;
    e.line = null;
    e.hookless = w.s.turn + A.hookless;
    w.emit({ kind: 'line_cut', who: e.id, x: a.x, y: a.y });
    flatten(w, e);
    return true;
  }

  // ---------- громила: качели ----------

  const plates = (w) => (fx(w) && w.s.camp.fx.cliffs ? w.s.camp.fx.cliffs.plates : []);
  /* Куда он может запрыгнуть на край side, сперва ближние. */
  const seats = (w, e, p, side) => P.edge(p, side).filter((q) => same(q, e) || (dist(e, q) <= B.leap && safe(w, q) && w.clear(e, q))).sort((a, b) => dist(a, e) - dist(b, e));
  const load = (w, e, p, side) => P.edge(p, side).filter((q) => { const who = kit.living(w, cell(q)); return who ? who !== e && !R.BOSSES.includes(who.type) : !!P.crateAt(w, q); });
  function jumpCells(w, e, p, side) {
    const out = P.edge(p, side).filter((q) => !kit.wallish(w, q));
    for (const q of load(w, e, p, side)) { const L = xy(P.arc(w, p, side, q, true)); if (!out.some((o) => same(o, L))) out.push(L); }
    return out;
  }
  /* Плита, прыжок на которую бросит героя или груз на него. */
  function plan(w, e) {
    const { hero } = w.s;
    let best = null;
    for (const p of plates(w)) for (const side of [-1, 1]) {
      if (dist(p, e) > B.leap + 1 || p.shake || !seats(w, e, p, side).length) continue;
      const up = load(w, e, p, -side);
      const worth = up.some((q) => same(q, hero)) ? 2 : up.some((q) => same(P.arc(w, p, -side, q, true), hero)) ? 1 : 0;
      if (worth && (!best || worth > best.worth)) best = { p, side, worth };
    }
    return best;
  }
  function crouch(w, e, { p, side }, rat) {
    if (!AI.kit.announce(w, e, 'seesaw_jump', jumpCells(w, e, p, -side), 1, { plate: xy(p), side, ...(rat ? { rat: rat.id } : {}) })) return false;
    e.jumpAt = w.s.turn;
    return true;
  }
  /* Загнать крысу на дальний край, если с него она упадёт на героя. Не чаще, чем через раз. */
  function herd(w, e) {
    if (since(w, e.herdAt) < B.herd) return false;
    const rats = w.s.enemies.filter((q) => q.type === 'rats' && q.hp > 0 && q.mode === 'chase' && !q.telegraph && !q.prone && !q.pinned && !ZoneFx.riding(w.s, q.id));
    if (!rats.length) return false;
    for (const p of plates(w)) for (const side of [-1, 1]) {
      if (dist(p, e) > B.leap + 1 || p.shake || !seats(w, e, p, side).length) continue;
      for (const q of P.edge(p, -side)) {
        if (!safe(w, q) || !same(P.arc(w, p, -side, q, true), w.s.hero)) continue;
        const f = AI.field([cell(q)], (c) => { const o = point(c); return safe(w, o) || same(o, q); }, w, -1, B.drive);
        const steps = (r) => (dist(r, q) === 1 && near(w, r, q) ? 1 : Math.min(99, ...AI.around(w, cell(r)).filter((c) => f[c] >= 0).map((c) => f[c] + 1)));
        const rat = rats.filter((r) => steps(r) <= B.drive).sort((a, b) => steps(a) - steps(b) || a.id - b.id)[0];
        const cells = [...P.edge(p, -side), xy(w.s.hero)];
        if (!rat || e.last === 'seesaw_jump' || !AI.escapable(w, cells, 1)) continue;
        w.emit({ kind: 'herd', who: e.id, rat: rat.id });
        w.moveEnemy(rat, q, 'dash');
        if (rat.hp <= 0 || !same(rat, q) || w.s.over) return true;
        e.herdAt = w.s.turn;
        return crouch(w, e, { p, side }, rat) || true;
      }
    }
    return false;
  }
  /* Герой по ту сторону плиты: занять свой край и немного подождать. */
  function lurk(w, e) {
    const { hero } = w.s;
    if ((e.lurk || 0) >= B.lurk || dist(e, hero) < 3 || dist(e, hero) > B.watch) return false;
    for (const p of plates(w)) for (const side of [-1, 1]) {
      if (dist(p, e) > 4 || (hero.x - p.x) * p.vx * side + (hero.y - p.y) * p.vy * side > -2) continue;
      if (dist(p, hero) > B.watch - 1) continue;
      e.lurk = (e.lurk || 0) + 1;
      if (seats(w, e, p, side).length) return true;
      return AI.kit.moveToward(w, e, P.edge(p, side).map(cell));
    }
    return false;
  }
  AI.KINDS.brute_seesaw = (w, e) => {
    if (plates(w).length && since(w, e.jumpAt) >= B.every) {
      const best = plan(w, e);
      if ((best && crouch(w, e, best)) || herd(w, e) || lurk(w, e)) return true;
    }
    return AI.KINDS.brute(w, e);
  };
  function jump(w, e, cells, { plate, side }) {
    w.fought = true;
    const p = plates(w).find((q) => same(q, plate));
    const seat = p && seats(w, e, p, side)[0];
    if (seat && !same(seat, e)) {
      const from = xy(e);
      w.place(e, seat);
      w.emit({ kind: 'move', who: e.id, from, to: xy(seat), how: 'leap' });
    }
    if (seat) P.swing(w, p, -side, true);
    e.lurk = 0;
    if (e.hp <= 0 || w.s.over) return;
    e.rests = B.rest;
    w.expose(e); // переводит дух: AI.ownTurn считает rests
  }

  // ---------- громила: налёт ----------

  const ratBy = (w, e) => w.s.enemies.filter((q) => q.type === 'rats' && q.raid !== undefined && q.hp > 0 && !q.telegraph && near(w, q, e)).sort((a, b) => a.id - b.id)[0];
  /* Клетка за заслоном: между ней и Громилой стоит защитник или преграда, и до котелка оттуда ближе. */
  function overWall(w, e) {
    const { pot } = w.s.camp;
    let best = null;
    for (const [dx, dy] of DIRS8) {
      const to = add(e, dx, dy, B.fling);
      const way = Array.from({ length: B.fling - 1 }, (_, i) => add(e, dx, dy, i + 1));
      if (way.some((p) => kit.wallish(w, p)) || !safe(w, to) || dist(to, pot) >= dist(e, pot)) continue;
      if (!way.some((p) => allyAt(w, p) || same(p, w.s.hero) || w.solid(cell(p)) || w.isPit(cell(p)))) continue;
      if (!best || dist(to, pot) < dist(best, pot)) best = to;
    }
    return best;
  }
  AI.HOOKS.brute_seesaw = (w, e) => {
    if (e.rests) e.rests = 0;
    if (!raiding(w, e) || w.halted === e) return false;
    const { raid, pot } = w.s.camp;
    if (raid.flung === raid.n || (pot.threat && pot.threat.by === e.id)) return false;
    const rat = ratBy(w, e);
    const to = rat && overWall(w, e);
    if (!to) return false;
    raid.flung = raid.n;
    w.telegraph(e, 'seesaw_fling', [to], 1, { rat: rat.id });
    return true;
  };
  function fling(w, e, [to], told) {
    const rat = kit.byId(w, told.rat);
    if (!rat || rat.hp <= 0 || !near(w, rat, e)) return w.emit({ kind: 'fling_lost', who: e.id });
    w.fought = true;
    const a = allyAt(w, to);
    const who = kit.living(w, cell(to));
    if (a) Camp.harm(w, a, w.dice('damage', e.id, a.id, B.flung), 'seesaw', e.id);
    else if (who && who !== rat) {
      const n = w.dice('damage', e.id, kit.idOf(w, who), B.flung);
      if (!kit.isHero(w, who)) w.hurtEnemy(who, n, 'seesaw', e.id);
      else w.hurtHero(heroRoll(w, 'dex', B.dc, 'save') ? Math.max(1, Math.floor(n / 2)) : n, 'seesaw', e.id);
    }
    const land = !w.s.over && kit.berth(w, to);
    if (land && rat.hp > 0) kit.put(w, rat, land, 'toss');
  }

  /* Крыса на краю плиты или на доске ждёт: своего хода не делает. */
  const kept = (w, e) => e.type === 'rats' && !e.prone && w.s.enemies.some((b) => b.telegraph && b.telegraph.rat === e.id);
  const { zone } = AI.HOOKS;
  const lies = (w, e) => e.prone && e.type === 'angler' && w.s.turn < (e.flat || 0);
  AI.HOOKS.zone = (w, e) => kept(w, e) || lies(w, e) || zone(w, e);
  Object.assign(AI.STRIKES, { angler_hook: hook, seesaw_jump: jump, seesaw_fling: fling });
  for (const attack of ['angler_hook', 'seesaw_jump', 'seesaw_fling']) AI.ROOTED.add(attack); // сдвинули с места — сорвано

  // ---------- для экрана ----------

  function options(w) {
    const { hero, over, choices } = w.s;
    const out = [];
    if (over || choices.length || hero.freeStep || hero.sweep) return out;
    for (const e of holding(w)) {
      const { cells } = e.line;
      if (reach(w, e) && hero.heldBy === null) out.push({ type: 'line_pull', who: e.id, ...xy(e), cells, chance: kit.chanceOf(hero, 'str', A.tugDc) });
      if (hero.kind !== 'bow') continue;
      const open = cells.filter((p) => !w.who[cell(p)] && dist(p, hero) <= w.gear.range && w.heroSees(cell(p)));
      if (open.length) out.push({ type: 'attack', who: e.id, ...open.slice().sort((a, b) => dist(a, hero) - dist(b, hero))[0], cells: open });
    }
    return out;
  }
  function dangers(w) {
    const { hero, over, enemies } = w.s;
    const out = [];
    if (over) return out;
    for (const e of enemies) {
      if (!e.telegraph || !e.telegraph.cells.some((p) => same(p, hero))) continue;
      const { attack, plate, side } = e.telegraph;
      if (attack === 'angler_hook') out.push({ ...xy(hero), who: e.id, attack, chance: kit.chanceOf(hero, 'str', A.dc) });
      if (attack === 'seesaw_fling') out.push({ ...xy(hero), who: e.id, attack, chance: kit.chanceOf(hero, 'dex', B.dc) });
      if (attack !== 'seesaw_jump') continue;
      const p = plates(w).find((q) => same(q, plate));
      if (!p || !P.edge(p, -side).some((q) => same(q, hero))) continue; // внизу спасброска нет: только уйти
      const to = xy(P.arc(w, p, -side, hero, true));
      out.push({ ...xy(hero), who: e.id, attack, chance: kit.chanceOf(hero, 'dex', R.CAMP.fx.seesaw.dc), to, ...(kit.drop(w, to) ? { over: true } : {}) });
    }
    return out;
  }

  return { ACTIONS: { line_pull: pull }, strike, options, dangers, taut };
});
