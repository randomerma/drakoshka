/* Старая застава (docs/biomes.md): «В ногу!» и перекличка. Перенос с арены (zones-final/outpost-*). Подключать после biomes.js, до places.js.
 *
 * ПРИКАЗЫ одни на всю заставу и идут от номера хода: шаг, шаг, «по местам» — 4 + 4 + 6 ходов, снова. beat(s) — какой сейчас и сколько ходов осталось.
 * ШАГ. В срок все солдаты (щитоносцы и скелеты-стрелки) разом шагают по стрелке. Герой не дальше NEAR клеток и на виду: шагнул с ними — свой,
 *   нет — чужой. Кого строй застал на своей клетке, того сметает: урон и толчок, спасбросок Силы; крыс тоже. Солдат, которому помешали ящик,
 *   герой или подножка, сам на HOLD ходов чужой, и свои бьют его. Стена не мешает: шаг на месте засчитан.
 * МЕСТА. У каждого отряда плит столько, сколько живых солдат. В срок герой на плите — свой; солдат без плиты — чужой.
 * ГЕРОЙ (data.hero): 'new' — не проверяли, не трогают; 'own' — свой: не трогают, отгоняют крыс, отдают сундук; 'out' — чужой: обычный бой.
 *   Сделать вид, что выполнил (проверка), можно на любом приказе, но не на двух подряд.
 *   Раскрывает: пропущенный приказ, удар по солдату, неудачная хитрость, сундук на глазах у солдат, если не свой. Прощает следующий приказ,
 *   но не того, кто с прошлого приказа бил солдат (sin): нельзя разом и драться, и прятаться.
 * Чужого стрелка встречают щитами: первую стрелу хода издалека по скелету рядом со щитоносцем щитоносец ловит.
 *
 * Данные: dirs — стрелки по кругу; yards [{ drum, banner, plates }]; crew { номер врага: отряд }; out { номер: по какой ход чужой };
 *   late { номер: приказ, который он пропустит }; step '' | 'yes' | 'line' (шагнёт вместе со строем); used — плита прошлой переклички;
 *   bluff — приказ, на котором герой только сделал вид; fired — ход последнего приказа; caught — ход, в который поймали стрелу; chest;
 *   near — к концу прошлого хода приказ уже касался героя; met — отряд уже встречен, first — приказ, который герой увидел первым: за него не раскроют. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./biomes.js'));
  else factory(root.Biomes);
})(typeof self !== 'undefined' ? self : this, function (Biomes) {
  'use strict';

  const { kit } = Biomes;
  const { AI, DIRS, dist, near, cell, same, add, data } = kit;
  const STEP = 4;
  const POST = 6;
  const ROUND = STEP * 2 + POST;
  const RING = 16;              // через сколько кругов стрелки повторяются
  const NEAR = 5;               // дальше приказ героя не касается
  const HOLD = 3;
  const LIT = 4;                // за сколько ходов до переклички солдаты идут по местам
  const FIELD = 8;              // дальше от героя строй никого не сметает и своих не винит
  const DC = 13;
  const SWEEP = [2, 8, 0];
  const SOLDIERS = new Set(['shieldbearer', 'skeleton_archer']);
  const HUNT = new Set(['chase', 'search', 'investigate']);

  // ---------- приказ ----------

  /* n — номер приказа, left — ходов до него (1 — в конце этого хода), d — куда шаг, у переклички null. */
  function orderAt(dirs, n) {
    const k = n % 3;
    return k === 2 ? null : dirs[(Math.floor(n / 3) % RING) * 2 + k];
  }
  function beat(s, f = data(s)) {
    const r = Math.floor(s.turn / ROUND);
    const q = s.turn % ROUND;
    const k = q < STEP ? 0 : q < STEP * 2 ? 1 : 2;
    const n = r * 3 + k;
    return { n, d: orderAt(f.dirs, n), left: k < 2 ? STEP * (k + 1) - q : ROUND - q };
  }
  const lit = (b) => b.d === null && b.left <= LIT;

  // ---------- кто есть кто ----------

  const isSoldier = (e) => SOLDIERS.has(e.type) && e.hp > 0;
  const troop = (s) => s.enemies.filter(isSoldier);
  const outcast = (s, f, e) => f.out[e.id] >= s.turn;
  const loyal = (s, f, e) => isSoldier(e) && !outcast(s, f, e);
  const watches = (w, e, r) => dist(e, w.s.hero) <= r && w.heroSees(cell(e));
  const close = (w, r = NEAR) => w.s.enemies.some((e) => isSoldier(e) && watches(w, e, r));
  const crewOf = (s, f, i) => troop(s).filter((e) => f.crew[e.id] === i);
  /* Мест столько, сколько живых солдат отряда. */
  const seats = (s, f, i) => f.yards[i].plates.slice(0, crewOf(s, f, i).length);
  const seatAt = (s, f, p) => { for (let i = 0; i < f.yards.length; i++) { const q = seats(s, f, i).find((c) => same(c, p)); if (q) return q; } return null; };
  const wornOut = (f, p) => f.used !== null && same(f.used, p); // на этой плите герой стоял в прошлую перекличку
  function yardNear(s, f, p = s.hero, r = 9) {
    let best = null;
    for (const y of f.yards) { const n = dist(y.drum, p); if (n <= r && (!best || n < best.n)) best = { n, y }; }
    return best && best.y;
  }

  /* Опомнился: снова на службе. */
  function settle(e) {
    e.mode = 'patrol';
    e.goal = null;
    e.stuck = 0;
    if (e.telegraph && e.telegraph.attack !== 'outpost_shove') e.telegraph = null;
  }
  function expose(w, why) {
    const f = data(w);
    if (f.hero !== 'out') {
      f.hero = 'out';
      w.emit({ kind: 'outpost_out', why, x: w.s.hero.x, y: w.s.hero.y });
    }
    for (const e of w.s.enemies) if (loyal(w.s, f, e) && e.mode !== 'chase' && watches(w, e, 7)) Object.assign(e, { mode: 'chase', goal: { x: w.s.hero.x, y: w.s.hero.y }, stuck: 0 });
  }
  function accept(w, by) {
    const f = data(w);
    const was = f.hero;
    f.hero = 'own';
    for (const e of troop(w.s)) if (e.mode !== 'sleep') settle(e);
    w.emit({ kind: 'outpost_own', was, by, x: w.s.hero.x, y: w.s.hero.y });
  }
  function brand(w, e, why) {
    const f = data(w);
    f.out[e.id] = w.s.turn + HOLD;
    e.telegraph = null;
    if (e.type === 'shieldbearer') e.low = true; // растерялся, щит опущен
    w.emit({ kind: 'outpost_stray', who: e.id, x: e.x, y: e.y, why });
  }
  const blameable = (w, e) => dist(e, w.s.hero) <= FIELD;

  // ---------- шаг строя ----------

  /* Что впереди солдата: 'go' — свободно, 'wall', 'mate', 'body' (герой, крыса), 'thing'. */
  function ahead(w, e, d) {
    const to = add(e, ...DIRS[d]);
    if (kit.wallish(w, to)) return 'wall';
    const who = w.who[cell(to)];
    if (who) return isSoldier(who) || who.type === 'recruit' ? 'mate' : 'body'; // новобранца строй обходит
    return w.solid(cell(to)) ? 'thing' : 'go';
  }
  function trample(w, who, d) {
    if (!kit.once(w, 'outpost_sweep', who)) return;
    if (!kit.isHero(w, who)) who.mode = who.mode === 'sleep' ? 'patrol' : who.mode;
    const firm = kit.wham(w, who, SWEEP, 'outpost_sweep', { kind: 'str', dc: DC });
    if (firm || who.hp <= 0 || w.s.over || (kit.isHero(w, who) && w.holds())) return;
    const to = add(who, ...DIRS[d]);
    if (kit.free(w, to) && !w.dangerAt(cell(to))) kit.put(w, who, to, 'pushed');
    else kit.topple(w, who);
  }
  function march(w, b) {
    const { s } = w;
    const { hero } = s;
    const f = data(w);
    const [dx, dy] = DIRS[b.d];
    const front = (p) => p.x * dx + p.y * dy;
    const list = troop(s);
    if (f.step === 'line') list.push(hero);
    list.sort((p, q) => front(q) - front(p) || (p.id || 0) - (q.id || 0));
    for (const e of list) {
      if (s.over || e.hp <= 0) continue;
      const to = add(e, dx, dy);
      if (e === hero) { // шагает вместе со строем; упёрся в спину или стену — всё равно шагал
        f.step = 'yes';
        if (kit.free(w, to) && kit.steady(w) && !s.map.exits.some((q) => same(q, to))) kit.put(w, hero, to, 'walk');
        continue;
      }
      if (e.telegraph) e.telegraph = null;
      const late = f.late[e.id] === b.n || e.prone || e.pinned;
      const what = ahead(w, e, b.d);
      if (late) { if (blameable(w, e)) brand(w, e, 'late'); e.pinned = false; continue; }
      if (what === 'body') {
        const who = w.who[cell(to)];
        if (!blameable(w, e) || !who.hp) continue;
        if (who === hero && f.step === 'yes') { brand(w, e, 'blocked'); continue; }
        trample(w, who, b.d);
      } else if (what === 'thing' && blameable(w, e)) { brand(w, e, 'blocked'); continue; }
      delete f.out[e.id];
      if (!s.over && !s.map.exits.some((q) => same(q, to)) && kit.free(w, to)) kit.put(w, e, to, 'walk', true);
      if (e.type === 'shieldbearer') { e.facing = b.d; e.low = false; }
    }
  }
  function rollCall(w, b) {
    const { s } = w;
    const { hero } = s;
    const f = data(w);
    for (let i = 0; i < f.yards.length; i++) {
      const crew = crewOf(s, f, i);
      const places = seats(s, f, i);
      const lost = crew.filter((e) => !places.some((p) => same(p, e))).sort((p, q) => dist(p, hero) - dist(q, hero) || p.id - q.id);
      let room = places.filter((p) => !w.who[cell(p)] && !w.solid(cell(p))).length; // свободная плита прощает того, кто не дошёл
      for (const e of crew) { e.telegraph = null; if (!lost.includes(e)) delete f.out[e.id]; }
      for (const e of lost) {
        if (f.late[e.id] !== b.n && room > 0) { room--; continue; }
        if (blameable(w, e)) brand(w, e, 'seat');
      }
    }
    const seat = seatAt(s, f, hero);
    if (seat && !wornOut(f, seat)) f.step = 'yes';
    f.used = seat ? { x: seat.x, y: seat.y } : null;
  }

  // ---------- солдаты между приказами ----------

  function duel(w, e, t) {
    const st = w.statsOf(e);
    const ranged = !near(w, e, t);
    if (e.facing !== undefined) e.facing = AI.dirTo(e, t);
    w.emit({ kind: 'attack', who: e.id, target: t.id, style: ranged ? 'shoot' : 'melee', from: kit.xy(e), to: kit.xy(t) });
    const hit = w.attackRoll(e.id, t.id, st.atk, w.armor(t, e), 0);
    if (hit === 'miss') return;
    const [n, sides, plus] = st.dmg;
    w.hurtEnemy(t, w.bite(e, t.id, [hit === 'crit' ? n * 2 : n, sides, plus]), e.type, e.id);
    t.hurt = false; // ударил не герой
  }
  const nearest = (list, p) => list.sort((a, b) => dist(a, p) - dist(b, p) || a.id - b.id)[0];
  const reaches = (w, e, t, r = 5) => near(w, e, t) || (e.type === 'skeleton_archer' && dist(e, t) <= r && w.clear(e, t));
  const walk = (w, e, p) => AI.kit.moveToward(w, e, [cell(p)]);

  function takeSeat(w, e, b) {
    const { s } = w;
    const f = data(w);
    const { hero } = s;
    const places = seats(s, f, f.crew[e.id]);
    if (places.some((p) => same(p, e)) || f.late[e.id] === b.n) return;
    const spare = places.filter((p) => !w.who[cell(p)] && !w.solid(cell(p))).sort((p, q) => dist(p, e) - dist(q, e))[0];
    if (spare) return walk(w, e, spare);
    if (!places.some((p) => same(p, hero))) return;
    if (!near(w, e, hero)) return walk(w, e, hero);
    if (b.left === 3 && !s.enemies.some((a) => a.telegraph && a.telegraph.attack === 'outpost_shove')) w.telegraph(e, 'outpost_shove', [kit.xy(hero)], 1);
  }
  /* Служба: стоит, идёт на место, готовится к шагу. */
  function serve(w, e, b) {
    const { s } = w;
    const f = data(w);
    if (e.mode !== 'patrol' || e.goal) settle(e);
    if (e.low) e.low = false;
    const rats = s.enemies.filter((a) => a.type === 'rats' && a.hp > 0 && a.mode !== 'sleep' && dist(a, e) <= 5);
    if (rats.length) {
      const prey = nearest(rats.filter((a) => reaches(w, e, a)), e);
      if (prey) return duel(w, e, prey);
      const pest = f.hero === 'own' && !lit(b) && b.left > 2 && rats.find((a) => a.mode === 'chase' && dist(a, s.hero) <= 2 && dist(a, e) <= 3);
      if (pest && walk(w, e, pest)) return;
    }
    if (lit(b)) return takeSeat(w, e, b);
    if (dist(e, e.home) > 3) return walk(w, e, e.home);
    if (b.d !== null && b.left === 3 && ahead(w, e, b.d) === 'thing') { // чтобы было куда шагнуть
      const c = AI.around(w, cell(e)).find((q) => kit.free(w, kit.point(q)) && !w.dangerAt(q) && dist(kit.point(q), s.hero) > 1 && ahead(w, { ...e, ...kit.point(q) }, b.d) === 'go');
      if (c !== undefined) w.moveEnemy(e, kit.point(c));
    }
  }
  function turn(w, e) {
    if (!SOLDIERS.has(e.type)) return false;
    const { s } = w;
    const f = data(w);
    if (f.crew[e.id] === undefined) return false;
    if (f.fired === s.turn) return true; // только что шагнул
    if (e.telegraph) return false;
    const b = beat(s, f);
    const { hero } = s;
    const mates = s.enemies.filter((a) => a !== e && isSoldier(a));
    if (outcast(s, f, e)) {
      e.hurt = false;
      if (e.type === 'shieldbearer') e.low = true;
      const foe = nearest(mates.filter((a) => near(w, e, a)), e);
      if (foe) duel(w, e, foe);
      return true;
    }
    const stray = nearest(mates.filter((a) => outcast(s, f, a) && dist(a, e) <= 6), e);
    const hunts = f.hero === 'out' && (watches(w, e, 7) || e.hurt || HUNT.has(e.mode)); // и того, кто стреляет издалека
    if (stray && !(hunts && dist(e, hero) < dist(e, stray))) {
      if (reaches(w, e, stray)) duel(w, e, stray);
      else walk(w, e, stray);
      return true;
    }
    if (hunts) {
      if (e.mode === 'patrol' && watches(w, e, 7)) Object.assign(e, { mode: 'chase', goal: kit.xy(hero), stuck: 0 });
      return false;
    }
    e.hurt = false;
    serve(w, e, b);
    return true;
  }

  // ---------- действия героя ----------

  const due = (b) => b.d !== null && b.left === 1;
  const mayBluff = (f, b) => b.left === 1 && (f.bluff === null || b.n - f.bluff > 1); // два приказа подряд не поверят
  const tricky = (w, e, f, b) => loyal(w.s, f, e) && f.crew[e.id] !== undefined && f.late[e.id] !== b.n && !e.prone && near(w, e, w.s.hero);
  const canTrip = (w, e, f, b) => tricky(w, e, f, b) && f.hero === 'own' && b.left >= 2 && (b.d !== null || !seatAt(w.s, f, e));
  const canSwap = (w, e, f, b) => tricky(w, e, f, b) && lit(b) && kit.steady(w) && !seatAt(w.s, f, w.s.hero) && !!seatAt(w.s, f, e) && !wornOut(f, e);
  const target = (w, a) => w.s.enemies.find((e) => same(e, a) && isSoldier(e)) || null;

  const ACTIONS = {
    outpost_step(w) {
      const f = data(w);
      if (!due(beat(w.s, f)) || !kit.steady(w)) return kit.no('outpost_wait');
      f.step = 'line';
      return true;
    },
    outpost_bluff(w) {
      const f = data(w);
      const b = beat(w.s, f);
      if (b.left > 1) return kit.no('outpost_wait');
      if (!mayBluff(f, b)) return kit.no('outpost_again');
      f.bluff = b.n;
      const ok = kit.heroRoll(w, 'best', DC);
      f.step = ok ? 'yes' : '';
      w.emit({ kind: 'outpost_bluff', ok, x: w.s.hero.x, y: w.s.hero.y });
      return true;
    },
    outpost_trip(w, a) {
      const f = data(w);
      const b = beat(w.s, f);
      const e = target(w, a);
      if (!e || !canTrip(w, e, f, b)) return kit.no('outpost_trick');
      const ok = kit.heroRoll(w, 'best', DC);
      w.emit({ kind: 'outpost_trip', who: e.id, ok, x: e.x, y: e.y });
      if (ok) f.late[e.id] = b.n;
      else expose(w, 'trick');
      return true;
    },
    outpost_swap(w, a) {
      const f = data(w);
      const b = beat(w.s, f);
      const e = target(w, a);
      if (!e || !canSwap(w, e, f, b)) return kit.no('outpost_trick');
      const ok = kit.heroRoll(w, 'best', DC);
      const [from, to] = [kit.xy(e), kit.xy(w.s.hero)];
      if (ok) {
        w.exchange(e, w.s.hero);
        e.telegraph = null;
        f.late[e.id] = b.n;
      }
      w.emit({ kind: 'swap', who: e.id, target: 'hero', from, to, success: ok });
      if (ok) w.enterCell();
      else expose(w, 'trick');
      return true;
    },
  };
  const STRIKES = {
    /* Сталкивает героя с плиты: без урона. */
    outpost_shove(w, e, cells) {
      const { hero } = w.s;
      const [p] = cells;
      if (same(hero, p) && near(w, e, hero)) {
        if (w.holds(e)) return undefined;
        if (kit.heroRoll(w, 'best', DC)) return w.emit({ kind: 'outpost_firm', x: hero.x, y: hero.y });
        const c = AI.around(w, cell(hero)).filter((q) => kit.free(w, kit.point(q)) && !w.dangerAt(q) && !w.s.map.exits.some((x) => cell(x) === q)).sort((q, r) => dist(kit.point(r), e) - dist(kit.point(q), e) || q - r)[0];
        if (c === undefined) return undefined;
        kit.put(w, hero, kit.point(c), 'pushed');
      }
      if (near(w, e, p) && kit.free(w, p)) kit.put(w, e, p, 'walk', true);
      return undefined;
    },
  };

  /* Удар по солдату выдаёт, даже мимо. Сами враги проснутся в acted: удар исподтишка остаётся ударом исподтишка. */
  function sinAt(w, a) {
    const e = w.s.enemies.find((q) => same(q, a));
    const f = data(w);
    if (e && f.crew[e.id] !== undefined && loyal(w.s, f, e)) f.sin = true;
    return null;
  }
  function guardOf(w, who) {
    const f = data(w);
    if (who.type !== 'skeleton_archer' || dist(who, w.s.hero) < 3 || !loyal(w.s, f, who)) return null;
    return w.s.enemies.find((e) => e.type === 'shieldbearer' && loyal(w.s, f, e) && !e.low && !e.prone && dist(e, who) <= 2) || null;
  }
  function shield(w, who) {
    if (w.outpostDone || !who.id || !isSoldier(who)) return false;
    const f = data(w);
    if (f.crew[who.id] === undefined || !loyal(w.s, f, who)) return false;
    f.sin = true;
    if (w.blow !== 'shoot' || f.hero !== 'out' || f.caught === w.s.turn) return false;
    const guard = guardOf(w, who);
    if (!guard) return false;
    f.caught = w.s.turn;
    w.emit({ kind: 'outpost_cover', who: guard.id, target: who.id, x: guard.x, y: guard.y });
    return true;
  }
  function acted(w, action, from) {
    const { s } = w;
    const { hero } = s;
    const f = data(w);
    const b = beat(s, f);
    if (due(b) && action.type === 'move' && same(hero, add(from, ...DIRS[b.d]))) f.step = 'yes';
    if (f.chest && s.map.objects.some((o) => same(o, f.chest) && o.type === 'chest_open')) {
      f.chest = null;
      if (f.hero === 'own') w.emit({ kind: 'outpost_gift', x: hero.x, y: hero.y });
      else if (close(w)) expose(w, 'loot');
    }
    if (f.sin && f.hero !== 'out') expose(w, 'hit');
  }

  function before(w) {
    const { s } = w;
    const f = data(w);
    w.outpostDone = true; // дальше раны не от руки героя
    const b = beat(s, f);
    if (b.left > 1) return;
    const seen = f.near || close(w);
    const asked = f.near && b.n !== f.first; // подошёл в последний миг или видит приказ впервые — не спросят
    const yard = yardNear(s, f);
    if (yard) w.emit({ kind: 'outpost_beat', d: b.d, x: yard.drum.x, y: yard.drum.y });
    f.fired = s.turn;
    if (b.d === null) rollCall(w, b); else march(w, b);
    if (s.over) return;
    const { sin } = f;
    const stepped = f.step === 'yes';
    Object.assign(f, { step: '', sin: false });
    f.late = {};
    if (stepped && !sin && (seen || f.hero === 'out')) accept(w, b.d === null ? 'seat' : 'step');
    else if (asked || (f.hero === 'out' && (sin || close(w, 7)))) {
      if (f.hero !== 'out') expose(w, 'order');
      else w.emit({ kind: 'outpost_deny', sin, x: s.hero.x, y: s.hero.y });
    } else if (f.hero === 'out' || !seen) f.hero = 'new';
    if (yard) w.emit({ kind: 'outpost_order', d: orderAt(f.dirs, b.n + 1), n: b.n + 1, x: yard.drum.x, y: yard.drum.y });
  }
  function after(w) {
    const { s } = w;
    const f = data(w);
    for (const e of s.enemies) if (e.mode === 'sleep' && f.crew[e.id] !== undefined) e.mode = 'patrol';
    for (const id of Object.keys(f.out)) if (f.out[id] <= s.turn) {
      delete f.out[id];
      const e = s.enemies.find((q) => q.id === +id);
      if (e && e.low) e.low = false;
    }
    f.near = !s.over && close(w);
    if (!f.met && close(w, 7)) {
      f.met = true;
      f.first = beat({ turn: s.turn + 1 }, f).n;
      w.emit({ kind: 'outpost_meet' });
    }
  }

  /* Без героя застава просто служила: все на местах. Сон держит их там, пока остальные враги доживают пропущенное. */
  function wake(w) {
    const { s } = w;
    const f = data(w);
    Object.assign(f, { hero: 'new', step: '', sin: false, out: {}, late: {}, used: null, bluff: null, fired: -1, caught: -1, near: false });
    f.yards.forEach((y, i) => {
      for (const e of crewOf(s, f, i)) {
        Object.assign(e, { telegraph: null, low: false, prone: false, hurt: false });
        const p = y.plates.find((q) => same(q, e)) || y.plates.find((q) => !w.who[cell(q)] && !w.solid(cell(q)));
        if (p && !same(p, e)) w.place(e, p);
        settle(e);
        e.mode = 'sleep';
        if (p) e.home = kit.xy(p);
      }
    });
  }
  function leave(w) {
    const f = data(w);
    Object.assign(f, { hero: 'new', step: '', sin: false, out: {}, late: {}, used: null });
    for (const e of troop(w.s)) e.low = false;
  }

  // ---------- для экрана ----------

  function options(w) {
    const { s } = w;
    const f = data(w);
    const { hero } = s;
    const b = beat(s, f);
    const out = [];
    const nearby = f.near || f.hero === 'out';
    if (nearby && due(b) && kit.steady(w)) {
      const to = add(hero, ...DIRS[b.d]);
      out.push({ type: 'outpost_step', act: 'outpost_step', self: true, d: b.d, sin: !!f.sin, ...(kit.free(w, to) ? { to } : {}) });
    }
    const chance = kit.chanceOf(hero, 'best', DC);
    const seated = b.d === null && seatAt(s, f, hero);
    if (nearby && !f.sin && mayBluff(f, b) && !(seated && !wornOut(f, seated))) out.push({ type: 'outpost_bluff', chance, post: b.d === null });
    const beside = s.enemies.filter((e) => isSoldier(e) && dist(e, hero) === 1);
    for (const [type, fits] of [['outpost_swap', canSwap], ['outpost_trip', canTrip]]) {
      const list = beside.filter((e) => fits(w, e, f, b));
      for (const e of list) out.push({ type, x: e.x, y: e.y, chance, ...(list.length > 1 ? { aim: true, to: kit.xy(e) } : {}) });
    }
    return out;
  }
  function marks(w) {
    const { s } = w;
    const f = data(w);
    const b = beat(s, f);
    const out = [];
    if (b.d !== null) {
      if (b.left > 2) return out;
      for (const e of troop(s)) {
        if (dist(e, s.hero) > FIELD + 1 || e.prone || f.late[e.id] === b.n) continue;
        const to = add(e, ...DIRS[b.d]);
        const what = ahead(w, e, b.d);
        if (what === 'go' || what === 'body') out.push({ ...to, in: b.left, kind: 'outpost_sweep', area: [kit.xy(e), to] });
      }
    } else if (lit(b)) {
      for (let i = 0; i < f.yards.length; i++) for (const p of seats(s, f, i)) {
        const who = w.who[cell(p)];
        if ((!who || who === s.hero) && !wornOut(f, p) && !w.solid(cell(p))) out.push({ x: p.x, y: p.y, in: b.left, kind: 'outpost_seat' });
      }
    }
    return out;
  }
  const WAYS = ['вверх', 'вправо', 'вниз', 'влево'];
  function status(s) {
    const f = data(s);
    if (!f) return null;
    const b = beat(s, f);
    if (f.hero === 'new' && !s.enemies.some((e) => isSoldier(e) && dist(e, s.hero) <= 7)) return null;
    const when = b.left === 1 ? 'сейчас!' : 'через ' + b.left;
    const seat = b.d === null && seatAt(s, f, s.hero);
    const note = f.hero === 'out' ? (f.sin ? 'Вы чужой. После драки не простят' : 'Вы чужой! Выполните приказ — простят')
      : seat ? (wornOut(f, seat) ? 'Тут вы уже стояли, нужна другая плита' : 'Место ваше, стойте')
        : f.hero === 'own' ? 'Вы свой' + (b.d === null ? ', займите плиту' : b.left === 1 ? ', шагайте' : '') : b.d === null ? 'Займите плиту с барабаном' : 'Шагните вместе со всеми';
    return { head: (b.d === null ? 'По местам ' : 'Шаг ' + WAYS[b.d] + ' ') + when, note, tone: f.hero === 'out' ? 'alarm' : b.left === 1 && !seat ? 'warn' : '', icon: b.d === null ? 'plate_drum' : 'arrow', ...(b.d === null ? {} : { turn: b.d }) };
  }
  /* Ждать приказа, пока рядом тихо. */
  function idle(w) {
    const { s } = w;
    const f = data(w);
    if (f.hero === 'out' || f.sin || !close(w, 7) || s.enemies.some((e) => (e.mode === 'chase' || e.telegraph) && dist(e, s.hero) <= 7)) return false;
    const b = beat(s, f);
    if (b.d !== null) return b.left > 1;
    const seat = seatAt(s, f, s.hero);
    return b.left > LIT + 1 || !close(w) || (!!seat && !wornOut(f, seat));
  }
  function props(s) {
    const f = data(s);
    if (!f) return [];
    const out = [];
    const on = lit(beat(s, f));
    f.yards.forEach((y, i) => {
      const n = s.enemies.filter((e) => isSoldier(e) && f.crew[e.id] === i).length;
      out.push({ id: 'drum', name: 'drum', ...y.drum, tall: true }, { id: 'banner', name: 'banner_post', ...y.banner, tall: true });
      y.plates.forEach((p, k) => out.push({ id: k < n ? 'plate' : 'spare', name: 'plate_drum', x: p.x, y: p.y, alpha: k < n ? (on ? 1 : 0.8) : 0.3 }));
    });
    return out;
  }

  // ---------- карта ----------

  const [S, A] = ['shieldbearer', 'skeleton_archer'];
  /* Отряды: где плиты, барабан, знамя, сундук. Два шага от плит никого не приводят к преграде отряда. */
  const FORMS = {
    line: { size: [5, 3], plates: [[0, 2], [2, 2], [4, 2]], drum: [2, 0], banner: [4, 0], foes: [A, S, A] },
    ward: { size: [5, 7], plates: [[0, 2], [4, 2], [4, 6]], drum: [2, 0], banner: [4, 0], chest: [2, 4], foes: [S, A, S] },
  };
  function muster(g, rng, room, form, top = false) {
    const [fw, fh] = form.size;
    if (room.w < fw + 2 || room.h < fh + 1) return false;
    const spots = [];
    for (let y = room.y; y <= room.y + room.h - fh - 1; y++) for (let x = room.x + 1; x <= room.x + room.w - fw - 1; x++) spots.push({ x, y });
    for (const o of (top ? spots.filter((p) => p.y <= room.y + 1) : rng.shuffle(spots)).slice(0, 12)) {
      const at = ([x, y]) => ({ x: o.x + x, y: o.y + y });
      const [drum, banner, plates, chest] = [at(form.drum), at(form.banner), form.plates.map(at), form.chest && at(form.chest)];
      const all = [drum, banner, ...plates, ...(chest ? [chest] : [])];
      if (!all.every(g.free) || (g.exit && plates.some((p) => dist(p, g.exit) < 8))) continue;
      if (!g.block([drum, banner])) continue;
      if (chest) {
        if (!g.put('chest', chest, { loot: 'item' })) return false;
        g.finds.push({ id: 'find1', kind: 'chest', ...chest, sign: 'light' });
        g.things.chest = chest;
      }
      plates.forEach((p, i) => { g.take(p); g.enemies.push({ type: form.foes[i], ...p, asleep: false }); });
      g.things.yards.push({ drum, banner, plates });
      return true;
    }
    return false;
  }
  /* Крепость из шести участков, 2 на 3: внизу зал входа с первым отрядом, выше четыре или пять залов. */
  function build(rng) {
    const g = kit.ground(rng, { w: 27, h: 34 });
    const gate = 4 + rng.int(0, 1);
    const X = [1, 14];
    const Y = [1, 11, 21];
    const hall = (k, rw, rh) => g.room(X[k % 2] + rng.int(0, 12 - rw), Y[k >> 1] + rng.int(0, (k > 3 ? 11 : 9) - rh), rw, rh);
    const entry = hall(gate, rng.int(9, 11), 11);
    for (const k of rng.shuffle([0, 1, 2, 3, 9 - gate]).slice(0, rng.int(4, 5))) hall(k, rng.int(8, 11), rng.int(8, 9));
    const mid = (r) => ({ x: r.cx, y: r.cy });
    const far = (a, b) => Math.abs(a.cx - b.cx) + Math.abs(a.cy - b.cy);
    const inside = [entry];
    const join = (a, b) => g.path(mid(a), mid(b), 3);
    const pairs = [];
    while (inside.length < g.rooms.length) {
      let best = null;
      for (const a of inside) for (const b of g.rooms) if (!inside.includes(b) && (!best || far(a, b) < far(...best))) best = [a, b];
      join(...best);
      pairs.push(best);
      inside.push(best[1]);
    }
    const loose = g.rooms.flatMap((a, i) => g.rooms.slice(i + 1).map((b) => [a, b])).filter(([a, b]) => !pairs.some((p) => p.includes(a) && p.includes(b))).sort((p, q) => far(...p) - far(...q));
    for (const p of loose.slice(0, 1)) join(...p);
    if (!g.gate({ x: entry.x, y: entry.y + entry.h - 1, w: entry.w, h: 1 })) return null;
    g.entry = entry;
    g.things = { yards: [] };
    const way = g.steps();
    const deep = (r) => way.get(g.at(mid(r))) || 0;
    const others = g.rooms.filter((r) => r !== entry).sort((a, b) => deep(b) - deep(a));
    if (!muster(g, rng, entry, FORMS.line, true)) return null;
    const vault = others.slice(0, 2).find((r) => muster(g, rng, r, FORMS.ward));
    if (!vault) return null;
    const yard = others.filter((r) => r !== vault).reverse().find((r) => muster(g, rng, r, FORMS.line));
    if (!yard) return null;
    // дальше — обычное убранство
    const steps = g.steps();
    const deepAt = (p) => steps.get(g.at(p)) || 0;
    const airy = (p) => g.around(p).filter(g.isFloor).length >= 5;
    const post = (p, r) => g.things.yards.some((y) => [y.drum, ...y.plates].some((q) => dist(p, q) <= r));
    g.bush(g.spot((p) => airy(p), g.floors(yard)), 'rusk');
    for (const gap of [9, 7, 5]) for (let i = 0; i < 40 && g.bushes.length < 3; i++) g.bush(g.spot((p) => deepAt(p) >= 10 && airy(p) && !post(p, 1) && g.bushes.every((b) => dist(b, p) >= gap)), 'rusk');
    if (g.bushes.length < 3) return null;
    if (!g.find(rng.pick(['cart', 'rest']), g.cells().filter((p) => deepAt(p) >= 8 && !post(p, 2) && dist(p, g.things.chest) >= 7))) return null;
    const lairs = g.cells().filter((p) => !post(p, 4));
    // новобранец стоит один, но недалеко от отряда: солдаты попадут под его копьё
    const alone = lairs.filter((p) => airy(p) && deepAt(p) >= 8);
    const beside = alone.filter((p) => post(p, 7));
    if (!g.foes(['recruit'], beside, false) && !g.foes(['recruit'], alone, false)) return null;
    if (!g.foes(['rats', 'rats'], lairs)) return null;
    for (const r of [entry, yard]) { const p = g.spot((q) => g.around(q).every(g.isFloor) && !post(q, 2), g.floors(r)); if (p) g.put('crate', p); }
    for (let i = rng.int(2, 4); i > 0; i--) { const p = g.spot((q) => g.around(q).every(g.isFloor) && !post(q, 3)); if (p) g.put(rng.pick(['rubble', 'bones', 'crate']), p); }
    return g.done();
  }
  function init(state, rng) {
    const { yards, chest } = state.map.things;
    const dirs = [rng.int(0, 3)];
    while (dirs.length < RING * 2) { // не гоняет туда-обратно
      const last = dirs[dirs.length - 1];
      dirs.push((last + rng.pick([0, 1, 3])) % 4);
    }
    const crew = {};
    for (const e of state.enemies) { const i = yards.findIndex((y) => y.plates.some((p) => same(p, e))); if (i >= 0 && SOLDIERS.has(e.type)) crew[e.id] = i; }
    return { dirs, yards, chest, crew, hero: 'new', out: {}, late: {}, step: '', sin: false, used: null, bluff: null, fired: -1, caught: -1, met: false, near: false, first: -1 };
  }

  // ---------- слова ----------

  const SHOUT = ['Шаг вверх!', 'Шаг вправо!', 'Шаг вниз!', 'Шаг влево!'];
  const WHY = { order: 'Все шагнули, а вы нет: вас раскрыли', hit: 'Вы ударили солдата: вас раскрыли', trick: 'Не вышло: вас раскрыли', loot: 'Чужой у сундука: вас раскрыли' };
  const texts = {
    enter: 'Сержант давно умер, а учения всё идут',
    names: { drum: 'Барабан', banner: 'Знамя', plate: 'Место солдата', spare: 'Пустое место' },
    about: {
      drum: 'Барабан командует. Стрелка велит шагнуть, плита — занять место',
      plate: 'Место солдата. По приказу «По местам» встаньте на плиту, и вас примут за своего',
      banner: 'Знамя заставы. Своих тут не трогают',
    },
    acts: {
      outpost_step: ['Шагнуть в ногу', (o) => (o.sin ? 'строй не собьёт' : 'примут за своего'), 'drum'],
      outpost_bluff: [(o) => (o.post ? 'Встать смирно' : 'Топнуть на месте'), 'сделать вид', 'banner_post'],
      outpost_swap: ['Занять его место', 'не выйдет — раскроют', 'plate_drum'],
      outpost_trip: ['Подставить ногу', 'собьётся, и свои побьют', 'banner_post'],
      lull: ['Ждать приказа', '', 'drum'],
    },
    risk: { outpost_sweep: 'Сюда сейчас шагнёт строй. Чтобы встать, нажмите на саму клетку' },
    log: {
      outpost_own: (ev) => (ev.was === 'own' ? '' : ['Скелеты приняли вас за своего', 'good']),
      outpost_out: (ev) => [WHY[ev.why], 'bad'],
      outpost_deny: (ev) => [ev.sin ? 'Вы дрались с солдатами: этот приказ не спасёт' : 'Приказ пропущен, вы чужой', 'bad'],
      outpost_stray: (ev, d) => (d.sees(ev) ? ['Солдат сбился, свои бьют его', 'good'] : ''),
      outpost_bluff: (ev) => (ev.ok ? ['Скелеты поверили', 'good'] : ['Скелеты не поверили', 'bad']),
      outpost_trip: (ev) => (ev.ok ? ['Подножка удалась, солдат собьётся', 'good'] : ''),
      outpost_cover: ['Щитоносец поймал стрелу. Подойдите ближе', 'bad'],
      outpost_firm: ['Вы удержались на плите', 'good'],
      outpost_gift: ['Своему сундук отдали без слов', 'good'],
      outpost_meet: '', outpost_beat: '', outpost_order: '',
    },
    reasons: { outpost_wait: 'Приказ ещё не прозвучал', outpost_again: 'Два раза подряд не поверят', outpost_trick: 'Сейчас не выйдет' },
    deaths: { outpost_sweep: 'Вас смёл шагающий строй' },
    moves: { outpost_shove: { name: 'Моё место!', who: 'солдат без плиты', sign: 'идёт толкать вас', answer: 'Удержитесь или займите другую плиту' } },
  };

  // ---------- показ ----------

  const GREEN = '#8fe07a';
  const RED = '#ff6a4c';
  const GOLD = '#ffd76a';
  /* Стрелка с центром x, y; d — сторона DIRS. */
  function arrow(g, x, y, size, d, color) {
    g.save();
    g.translate(x, y);
    g.rotate(d * Math.PI / 2);
    g.beginPath();
    for (const [a, b] of [[0, -0.5], [0.46, 0], [0.18, 0], [0.18, 0.48], [-0.18, 0.48], [-0.18, 0], [-0.46, 0]]) g.lineTo(a * size, b * size);
    g.closePath();
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, size * 0.16);
    g.strokeStyle = '#0d0a0d';
    g.stroke();
    g.fillStyle = color;
    g.fill();
    g.restore();
  }
  function seatSign(g, x, y, size, color) {
    g.fillStyle = '#0d0a0d';
    g.fillRect(x - size * 0.5, y - size * 0.5, size, size);
    g.fillStyle = color;
    g.fillRect(x - size * 0.4, y - size * 0.4, size * 0.8, size * 0.8);
    g.fillStyle = '#3a2c1c';
    g.beginPath();
    g.arc(x, y, size * 0.24, 0, 7);
    g.fill();
  }
  const sign = (g, x, y, size, d, color) => (d === null ? seatSign(g, x, y, size * 0.9, color) : arrow(g, x, y, size, d, color));
  function figure(g, text, x, y, size, color) {
    g.font = '700 ' + Math.round(size) + 'px Consolas, "Courier New", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, size * 0.24);
    g.strokeStyle = '#0d0a0d';
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  }
  /* Доска над барабаном: приказ, счёт и два следующих помельче. */
  function board(g, box, p, f, b) {
    const { s, ox, oy, px } = box;
    const [w, h] = [s * 2.3, s * 1.42];
    const x = ox + (p.x + 0.5) * s - w / 2;
    const y = Math.max(px * 3, oy + (p.y + 0.02) * s - h);
    const now = b.left === 1;
    g.fillStyle = '#0d0a0d';
    g.fillRect(x - px * 2, y - px * 2, w + px * 4, h + px * 4);
    g.fillStyle = now ? '#6a4a12' : '#33291f';
    g.fillRect(x, y, w, h);
    g.fillStyle = now ? GOLD : '#8a6a3a';
    for (const [a, c, e, i] of [[x, y, w, px], [x, y + h - px, w, px], [x, y, px, h], [x + w - px, y, px, h]]) g.fillRect(a, c, e, i);
    g.fillStyle = now ? '#fff2b0' : '#f0dcb0';
    g.font = '700 ' + Math.round(s * 0.31) + 'px "Segoe UI", Roboto, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(SHOUT[b.d] || 'По местам!', x + w / 2, y + s * 0.25);
    sign(g, x + s * 0.62, y + s * 0.92, s * 0.76, b.d, now ? '#fff2b0' : GOLD);
    figure(g, now ? '!' : String(b.left), x + s * 1.3, y + s * 0.92, s * 0.62, now ? '#fff2b0' : '#ffffff');
    for (const k of [1, 2]) sign(g, x + s * 1.95, y + s * (0.32 + 0.36 * k), s * 0.27, orderAt(f.dirs, b.n + k), '#c9b79c');
  }
  /* Ведро с пером: по нему видно, что герой сейчас свой. */
  function helmet(g, { s, ox, oy, px }, p, time) {
    const x = ox + (p.x + (p.dx || 0) + 0.5) * s;
    const y = oy + (p.y + (p.dy || 0) + 0.02) * s;
    const r = s * 0.2;
    const sway = Math.sin(time / 260) * r * 0.25;
    g.lineWidth = px * 5;
    g.lineCap = 'round';
    for (const [w, color] of [[px * 5, '#0d0a0d'], [px * 3, '#e0483a']]) {
      g.lineWidth = w;
      g.strokeStyle = color;
      g.beginPath();
      g.moveTo(x, y - r * 0.7);
      g.quadraticCurveTo(x + sway, y - r * 2.1, x + r * 1.1 + sway, y - r * 1.9);
      g.stroke();
    }
    g.fillStyle = '#0d0a0d';
    g.fillRect(x - r - px, y - r * 0.8 - px, r * 2 + px * 2, r * 1.5 + px * 2);
    g.fillStyle = '#a9b2bd';
    g.fillRect(x - r, y - r * 0.8, r * 2, r * 1.5);
    g.fillStyle = '#d9e0e8';
    g.fillRect(x - r * 0.8, y - r * 0.8, r * 0.4, r * 1.5);
    g.fillStyle = '#1b1a20';
    g.fillRect(x - r * 0.75, y - r * 0.15, r * 1.5, r * 0.3);
  }

  function paintOver(g, box, d, { tag }) {
    const s = d.show;
    const f = data(s);
    if (!f || s.over) return;
    const b = beat(s, f);
    const { hero } = s;
    const at = (p) => ({ x: p.x + (p.dx || 0), y: p.y + (p.dy || 0) });
    g.save();
    const nearby = s.enemies.some((e) => isSoldier(e) && dist(e, hero) <= NEAR);
    if (!d.busy && b.d !== null && b.left === 1 && (nearby || f.hero === 'out')) {
      const [dx, dy] = DIRS[b.d];
      const k = 0.72 + 0.08 * Math.sin(d.time / 140);
      if (kit.M.inside(hero.x + dx, hero.y + dy) && s.map.tiles[(hero.y + dy) * s.map.w + hero.x + dx] === kit.FLOOR) window.Fx.choice(g, box, { x: hero.x + dx, y: hero.y + dy }, d.time, '143,224,122');
      arrow(g, box.ox + (hero.x + 0.5 + dx * k) * box.s, box.oy + (hero.y + 0.5 + dy * k) * box.s, box.s * 0.8, b.d, GREEN);
    }
    if (f.hero === 'own') { helmet(g, box, hero, d.time); tag(g, box, at(hero), 'свой', GREEN); }
    if (f.hero === 'out') tag(g, box, at(hero), 'чужой', RED);
    for (const e of s.enemies) {
      if (!isSoldier(e) || !d.sees(e)) continue;
      if (outcast(s, f, e)) { window.Fx.flag(g, box, { x: at(e).x + 0.25, y: at(e).y - 0.45 }, RED); tag(g, box, at(e), 'сбился', RED); }
      else if (f.late[e.id] === b.n) tag(g, box, at(e), 'споткнётся', GOLD);
      else if (f.hero === 'out' && hero.kind === 'bow' && e.type === 'skeleton_archer' && dist(e, hero) >= 3 && s.enemies.some((a) => a.type === 'shieldbearer' && loyal(s, f, a) && !a.low && dist(a, e) <= 2)) tag(g, box, at(e), 'за щитом', '#c9d6e4');
    }
    for (const y of f.yards) if (d.sees(y.drum)) board(g, box, y.drum, f, b);
    g.restore();
  }
  const shows = (d) => {
    const mine = () => data(d.show) || {};
    return {
      outpost_meet() { d.hint('Скелеты шагают по стрелке. Шагните вместе с ними, и вас примут за своего', 5500); },
      async outpost_beat(ev) {
        d.sound('collide', 0.6);
        if (d.sees(ev)) { d.effect(window.Fx.ring({ x: ev.x, y: ev.y }, 1.4, GOLD, 420)); d.shake(2); }
        await d.pause(60);
      },
      outpost_order(ev) { if (d.sees(ev)) d.effect(window.Fx.ring({ x: ev.x, y: ev.y }, 0.8, GOLD, 300)); }, // слова — на доске
      async outpost_own(ev) {
        mine().hero = 'own';
        if (ev.was === 'own') { d.say(d.show.hero, 'в ногу!', GREEN, 0.36); return; }
        d.say(d.show.hero, 'свой!', GREEN, 0.55);
        d.effect(window.Fx.burst(d.show.hero, [GREEN, '#ffffff'], 10, 0.8));
        d.sound('push', 0.8);
        await d.pause(180);
      },
      async outpost_out(ev) {
        const was = mine().hero;
        mine().hero = 'out';
        d.say(d.show.hero, 'чужой!', RED, 0.6);
        if (was === 'own') d.effect(window.Fx.burst(d.show.hero, ['#a9b2bd', '#e0483a'], 12, 1.1, 600)); // ведро слетело
        d.sound('growl');
        d.hint(WHY[ev.why], 3000);
        await d.pause(220);
      },
      async outpost_deny(ev) { d.say(d.show.hero, ev.sin ? 'не верят' : 'чужой!', RED, 0.45); },
      async outpost_stray(ev) {
        mine().out[ev.who] = d.show.turn + HOLD;
        if (!d.sees(ev)) return;
        d.say(ev, 'сбился!', RED, 0.45);
        d.sound('trap', 0.6);
        await d.pause(120);
      },
      async outpost_bluff(ev) { d.say(ev, ev.ok ? 'раз-два!' : 'ой', ev.ok ? GREEN : RED, 0.45); d.sound('step'); await d.pause(100); },
      async outpost_trip(ev) { d.say(ev, ev.ok ? 'ой!' : 'эй!', ev.ok ? GREEN : RED, 0.45); d.sound(ev.ok ? 'swing' : 'miss'); await d.pause(120); },
      async outpost_cover(ev) {
        if (!d.sees(ev)) return;
        d.effect(window.Fx.ring({ x: ev.x, y: ev.y }, 0.8, '#c9d6e4', 350));
        d.say(ev, 'поймал!', '#c9d6e4', 0.42);
        d.sound('collide', 0.7);
        await d.pause(140);
      },
      outpost_firm(ev) { d.say(ev, 'устоял', GREEN, 0.4); },
      outpost_gift(ev) { d.say(ev, 'забирай, боец', GREEN, 0.4); },
    };
  };

  return Biomes.register('outpost', {
    build, init,
    index(w) {
      const f = data(w);
      if (f) for (const y of f.yards) { kit.prop(w, { type: 'drum', ...y.drum }); kit.prop(w, { type: 'banner', ...y.banner }); }
    },
    acted, before, after, turn, wake, leave, shield, strike: sinAt, push: sinAt,
    ACTIONS, STRIKES, NAMES: { outpost_sweep: 'Строй' },
    options, marks, status, idle, props, texts,
    view: {
      edge: '#a88b6a', art: ['drum', 'banner_post', 'plate_drum'],
      marks: { outpost_seat: { tone: 'calm', rgb: '255,215,106' } },
      looks: { outpost_sweep: ['225,150,60', '#ffcf8a', 'chevrons', 'charge'], outpost_shove: ['225,150,60', '#ffcf8a', 'chevrons', 'hit'] },
      strikes: { outpost_shove: 'push' },
      shows, paintOver,
    },
  });
});
