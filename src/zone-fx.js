/* Эффекты трёх зон второго уровня (перенос с арены, docs/zones-result.md): логика без DOM. Числа — Rules.CAMP.fx.
 * Подключать после camp.js, до combat.js. Браузер: глобал ZoneFx. Node: require('./zone-fx.js').
 *
 * Всё лежит в state.camp.fx; нет поля (старое сохранение, карта без площадок) — эффектов нет, остальное работает.
 *   at — какая зона сейчас живёт (в ней герой) | null; left [зона] — ход, когда герой из неё вышел;
 *   hits { turn, list } — кого какой источник уже задел в этом ходу; rolled { turn, ok } — проверка героя в этом ходу: вторая зона не бросает,
 *     а берёт её исход; wind { d, turned } — куда дует (DIRS) и в каком круге флюгер уже повернули;
 *   meadow { toads [{ x, y, mute }], mounds [{ x, y, up }], fly [{ id, x, y, dx, dy, left, load, pilot }], next }
 *   cliffs { vanes [{ x, y }], plates [{ x, y, vx, vy, up, shake }] } — vx, vy — ось; край «+» смотрит на провал, над краем «-» мешок;
 *     shake { side, by, turn } — плита дрожит, сторону side подбросит в следующий ход
 *   lowland { caps [{ x, y, up }] }; up — ход, с которого пузырь вырос, мешок подняли, шляпка раскрылась.
 * Место эффекта — площадка зоны (map.zones[].site). Работает, пока герой в прямоугольнике зоны, и одинаково для всех на площадке.
 *
 * ФАЗЫ берутся от номера хода, копить нечего: песня — turn % 7 (5 поют, 2 молчат), порыв — в ход turn % 5 === 4.
 * wake(w, id, missed) — зона проснулась, пропустив missed ходов. Рост и сжатие и так записаны номером хода, досчитывать нечего; обрываются
 *   только незаконченные полёты пузырей и дрожь плит. Повторный вызов безвреден. Зовёт её Camp.HOOKS.wake (если он есть) и сам модуль, когда
 *   герой входит в зону. Пока Camp.awake(state, id) === false, эффект зоны не считается.
 *
 * ПОРЯДОК ХОДА: действие героя (acted) → before: порыв, дрожащие плиты, пузыри → враги (turn перед ходом каждого) → after: проснулась ли зона.
 * ЗАКОНЫ: удар зоны отмечен за ход (marks); источник бьёт одного раз за ход; в провал — только через спасбросок; у героя одна проверка за ход;
 *   НАД ПРОВАЛОМ: порыв сносит — Сила 16, устоял: упал у края без урона; качели подбросили — Ловкость 13 (тяжёлым 10), устоял: повис на краю, 3к8 и упал.
 *   провал проверки меняет положение: упавший герой сбит с толку, упавший враг лежит (e.prone): пропускает ход, вплотную по нему легче попасть;
 *   снова упадёт не раньше хода e.sure.
 *
 * ДЕЙСТВИЯ: ride { x, y, d } — сесть в пузырь, готовый или плывущий, и лететь; leap — прыжок по ветру; stomp — топнуть по плите; vault — прыжок с края плиты;
 *   sack { x, y } — сбить мешок; bounce { x, y, d } — со шляпки в любую сторону. Удар по жабе, флюгеру, пузырю и стрела — обычное attack,
 *   толчок пузыря — push или шаг в него (move), прижаться к земле в порыв — wait. options(w) — что можно сейчас и чем кончится.
 * СОБЫТИЯ: hush { on }, toad { x, y }, tongue { who, from, saved, soft }, bubble { id, x, y, to }, bubble_pop { id, x, y, who }, vane { d, x, y }, gust { d },
 *   seesaw { x, y, side }, shake { cells, to }, sack { x, y }, cap { x, y }, prone { who }, rise { who }; движение — move с how:
 *   bubble, blown, tongue, cap, toss. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'), require('./items.js'), require('./camp.js'));
  else root.ZoneFx = factory(root.MapGen, root.Rules, root.AI, root.Items, root.Camp);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI, Items, Camp) {
  'use strict';

  const { dist, near, cell, point, DIRS, DIRS8, CHASM } = AI;
  const { FLOOR, WALL } = M;
  const F = R.CAMP.fx;
  const xy = (p) => ({ x: p.x, y: p.y });
  const add = (p, dx, dy, n = 1) => ({ x: p.x + dx * n, y: p.y + dy * n });
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const NAMES = { choir: 'Язык жабы', wind: 'Порыв ветра', crate: 'Летящий ящик', seesaw: 'Каменные качели', cap: 'Пружинная шляпка', bubble: 'Пузырь', sack: 'Мешок' };
  const HEAVY = new Set(['brute', 'shieldbearer', 'slime']);

  // ---------- где и что живёт ----------

  const inside = (z, p) => p.x >= z.x && p.y >= z.y && p.x < z.x + z.w && p.y < z.y + z.h;
  const zoneAt = (s, p) => (s.map.zones || []).find((z) => z.site && inside(z, p)) || null;
  /* Часть состояния зоны id, если она сейчас живёт. */
  function live(s, id) {
    const fx = s.camp && s.camp.fx;
    if (!fx || !fx[id]) return null;
    const z = zoneAt(s, s.hero);
    return z && z.id === id && (!Camp.awake || Camp.awake(s, id)) ? fx[id] : null;
  }
  const onSite = (s, id, p) => { const z = s.map.zones.find((q) => q.id === id); return !!z && inside(z.site, p); };
  const beings = (w) => [w.s.hero, ...w.s.enemies].filter((b) => b.hp > 0 && !b.aloft && !b.disguised);
  const isHero = (w, b) => b === w.s.hero;
  const idOf = (w, b) => (isHero(w, b) ? 'hero' : b.id);
  const byId = (w, id) => (id === 'hero' ? w.s.hero : w.s.enemies.find((e) => e.id === id) || null);
  const living = (w, c) => { const b = w.who[c]; return b && (b === w.s.hero || b.id) && b.hp > 0 && !b.disguised ? b : null; };
  const wallish = (w, p) => !M.inside(p.x, p.y) || w.tiles[cell(p)] === WALL;
  /* Стена сбоку не даёт пройти наискось. */
  const cut = (w, p, dx, dy) => !!dx && !!dy && (wallish(w, { x: p.x + dx, y: p.y }) || wallish(w, { x: p.x, y: p.y + dy }));
  const drop = (w, p) => w.dropAt(cell(p));
  const free = (w, p) => M.inside(p.x, p.y) && w.tiles[cell(p)] === FLOOR && !w.solid(cell(p)) && !w.isPit(cell(p)) && !w.who[cell(p)];

  // ---------- броски ----------

  const skill = (hero) => { const m = R.HERO.proficiency[hero.level]; return { str: Items.strOf(hero) + m, dex: Items.dexOf(hero), con: R.HERO.con + m, stealth: Items.dexOf(hero) + m, best: Math.max(Items.strOf(hero), Items.dexOf(hero)) + m }; };
  /* Доля успеха: единица — всегда провал. */
  const odds = (bonus, dc) => Math.max(0, Math.min(19, 21 + bonus - dc)) / 20;
  const chanceOf = (hero, kind, dc) => odds(skill(hero)[kind], dc);
  function heroRoll(w, kind, dc, purpose = 'check') {
    const { fx } = w.s.camp;
    if (fx.rolled && fx.rolled.turn === w.s.turn) return fx.rolled.ok;
    const ok = w.check('hero', 'hero', purpose, skill(w.s.hero)[kind], dc, { check: 'zone_' + kind });
    fx.rolled = { turn: w.s.turn, ok };
    return ok;
  }
  function saves(w, who, kind, dc) {
    if (isHero(w, who)) return heroRoll(w, kind, dc, 'save');
    const st = w.statsOf(who);
    return w.check(who.id, who.id, 'save', kind === 'con' ? st.str : st[kind], dc, { check: 'zone_' + kind });
  }
  /* Источник бьёт одного раз за ход: true — ещё не бил. */
  function once(w, source, who) {
    const { fx } = w.s.camp;
    if (!fx.hits || fx.hits.turn !== w.s.turn) fx.hits = { turn: w.s.turn, list: [] };
    const key = source + ':' + idOf(w, who);
    if (fx.hits.list.includes(key)) return false;
    fx.hits.list.push(key);
    return true;
  }
  const hurt = (w, who, amount, cause) => (isHero(w, who) ? w.hurtHero(amount, cause, cause) : w.hurtEnemy(who, amount, cause, cause));
  /* Удар зоны: урон, со спасброском — половина и на ногах. true — устоял. */
  function wham(w, who, dice, cause, save) {
    const ok = !!save && saves(w, who, save.kind, save.dc);
    const total = w.dice('damage', cause, idOf(w, who), dice);
    hurt(w, who, ok ? Math.max(1, Math.floor(total / 2)) : total, cause);
    return ok;
  }
  /* Сбить с ног. Врага — не чаще раза в REST ходов: иначе его можно валить без ответа. */
  const REST = 3;
  function topple(w, who) {
    if (who.hp <= 0 || w.s.over) return;
    if (isHero(w, who)) return w.stagger(who);
    if (who.prone || R.BOSSES.includes(who.type) || w.s.turn < (who.sure || 0)) return;
    who.prone = true;
    who.sure = w.s.turn + REST;
    who.telegraph = null;
    w.emit({ kind: 'prone', who: who.id });
  }

  // ---------- движение силой зоны ----------

  /* Поставить на свободную клетку: ловушки, шляпки и плиты под ногами срабатывают. */
  function put(w, who, to, how, willed = false) {
    if (isHero(w, who)) return w.throwHero(to, how);
    if (!willed && bump(w, who, to)) return;
    const from = xy(who);
    if (who.telegraph && AI.ROOTED.has(who.telegraph.attack)) who.telegraph = null;
    w.place(who, to);
    w.emit({ kind: 'move', who: who.id, from, to: xy(to), how });
    w.openDoor(cell(to), who.id, 'open');
    if (w.isTrap(cell(to))) w.hurtEnemy(who, w.dice('damage', 'spikes', who.id, R.SPIKES), 'spikes', 'spikes');
    if (who.hp > 0) entered(w, who, from, willed);
  }
  /* Сорвался: враг гибнет, герой падает и выбирается обратно на край. */
  function plunge(w, who, to, how) {
    if (isHero(w, who)) return w.throwHero(to, how);
    const from = xy(who);
    w.place(who, to);
    w.emit({ kind: 'move', who: who.id, from, to: xy(to), how });
    w.emit({ kind: 'fall', who: who.id, x: to.x, y: to.y });
    w.kill(who, 'fall');
  }
  /* Ближайшая к p свободная клетка. */
  function berth(w, p) {
    if (free(w, p)) return p;
    for (let r = 1; r <= 5; r++) {
      let best = null;
      for (let y = p.y - r; y <= p.y + r; y++) for (let x = p.x - r; x <= p.x + r; x++) {
        const q = { x, y };
        if (dist(p, q) === r && free(w, q) && !w.isTrap(cell(q)) && !w.fire[cell(q)] && (!best || Math.hypot(x - p.x, y - p.y) < Math.hypot(best.x - p.x, best.y - p.y))) best = q;
      }
      if (best) return best;
    }
    return null;
  }

  // ---------- луг: хор ----------

  const ROUND = F.choir.sing + F.choir.hush;
  const beat = (s) => s.turn % ROUND;
  const silent = (s) => beat(s) >= F.choir.sing;
  const muted = (s, t) => t.mute === Math.floor(s.turn / ROUND);
  function toadNear(s, p) {
    const f = live(s, 'meadow');
    let best = null;
    if (f) for (const t of f.toads) if (!muted(s, t) && dist(t, p) <= F.choir.r && (!best || dist(t, p) < dist(best, p))) best = t;
    return best;
  }
  /* Язык. soft — сдвинули чужой волей: только тянет. plain — без спасброска (лучник не прокрался). */
  function lash(w, who, from, { soft = false, plain = false } = {}) {
    if (!silent(w.s) || who.hp <= 0 || w.s.over || riding(w.s, idOf(w, who))) return;
    const t = toadNear(w.s, from) || toadNear(w.s, who);
    if (!t || !once(w, 'choir', who)) return;
    w.emit({ kind: 'tongue', who: idOf(w, who), from: xy(t), to: xy(who), soft });
    if (!isHero(w, who)) who.telegraph = null;
    if (!soft && wham(w, who, F.choir.dmg, 'choir', plain ? null : { kind: 'str', dc: F.choir.dc })) return;
    for (let k = 0; k < F.choir.pull && who.hp > 0 && !w.s.over && dist(t, who) > 1; k++) {
      const to = add(who, Math.sign(t.x - who.x), Math.sign(t.y - who.y));
      if (AI.corner(w, cell(who), cell(to)) >= 0 || bump(w, who, to)) break;
      if (!free(w, to)) break; // в топь язык не роняет
      put(w, who, to, 'tongue');
    }
  }

  // ---------- луг: пузыри ----------

  const riding = (s, id) => { const f = live(s, 'meadow'); return f ? f.fly.find((b) => b.load === id) || null : null; };
  const grown = (w, m) => w.s.turn >= m.up;
  /* Клетка впереди пузыря закрыта. */
  const stops = (w, b, dx, dy) => { const p = add(b, dx, dy); return wallish(w, p) || (w.solid(cell(p)) && !w.isPit(cell(p))) || cut(w, b, dx, dy) || (!!w.who[cell(p)] && !living(w, cell(p))); };
  function launch(w, m, dx, dy, more = {}) {
    const f = w.s.camp.fx.meadow;
    m.up = w.s.turn + F.bubbles.every;
    if (w.obj[cell(m)] && w.obj[cell(m)].type === 'bubble') w.obj[cell(m)] = null;
    const b = { id: f.next++, x: m.x, y: m.y, dx, dy, left: F.bubbles.life, load: null, pilot: false, ...more };
    f.fly.push(b);
    return b;
  }
  function pop(w, b, quiet = false) {
    const f = w.s.camp.fx.meadow;
    if (!f.fly.includes(b)) return;
    f.fly.splice(f.fly.indexOf(b), 1);
    w.emit({ kind: 'bubble_pop', id: b.id, x: b.x, y: b.y, who: b.load });
    for (let y = b.y - 1; y <= b.y + 1; y++) for (let x = b.x - 1; x <= b.x + 1; x++) if (M.inside(x, y)) w.douse(cell({ x, y }));
    const who = b.load === null ? null : byId(w, b.load);
    if (!who || who.hp <= 0 || !same(who, b)) return;
    if (drop(w, b)) { // лопнул над топью
      const shore = berth(w, b);
      if (!shore) return;
      if (!isHero(w, who) && !saves(w, who, 'str', F.bubbles.dc)) { w.emit({ kind: 'fall', who: who.id, x: b.x, y: b.y }); return w.kill(who, 'fall'); }
      put(w, who, shore, 'walk');
      return topple(w, who);
    }
    if (!quiet) topple(w, who);
  }
  function seize(w, b, who) {
    b.load = who.id;
    b.left = F.bubbles.hold;
    who.telegraph = null;
    if (!same(who, b)) {
      const from = xy(who);
      w.place(who, b);
      w.emit({ kind: 'move', who: who.id, from, to: xy(b), how: 'bubble' });
    }
  }
  /* Пузырь на клетку вперёд. false — дальше не летит. */
  function drift(w, b) {
    if (stops(w, b, b.dx, b.dy)) { pop(w, b); return false; }
    const to = add(b, b.dx, b.dy);
    const at = living(w, cell(to));
    if (at && (b.load !== null || isHero(w, at) || riding(w.s, at.id))) { pop(w, b); return false; } // занято: лопается перед ним
    const from = xy(b);
    const load = b.load === null ? null : byId(w, b.load);
    b.x = to.x;
    b.y = to.y;
    w.emit({ kind: 'bubble', id: b.id, ...from, to, who: b.load });
    if (at) { seize(w, b, at); return true; }
    if (load) {
      w.place(load, to);
      w.emit({ kind: 'move', who: b.load, from, to: xy(to), how: 'bubble' });
      if (isHero(w, load) && !drop(w, to)) w.enterCell();
      return true;
    }
    const aside = DIRS.map(([x, y]) => add(b, x, y)).filter((p) => M.inside(p.x, p.y)).map((p) => living(w, cell(p)))
      .find((e) => e && !isHero(w, e) && !riding(w.s, e.id) && !R.BOSSES.includes(e.type));
    if (aside && !w.who[cell(b)]) seize(w, b, aside); // бока липкие
    return true;
  }
  /* Толкнуть пузырь: сразу на клетку вперёд, дальше сам. */
  const float = (w, x, y, dx, dy) => drift(w, send(w, bubbleAt(w, { x, y }), dx, dy));
  function floatAll(w) {
    const f = live(w.s, 'meadow');
    if (!f) return;
    for (const b of f.fly.slice()) {
      if (!f.fly.includes(b)) continue;
      const load = b.load === null ? null : byId(w, b.load);
      if (b.load !== null && (!load || load.hp <= 0 || !same(load, b))) { pop(w, b, true); continue; } // седок выбрался
      const hold = b.load !== null && b.load !== 'hero' && !b.pilot;
      for (let k = 0; k < (hold ? 1 : F.bubbles.speed) && f.fly.includes(b) && !w.s.over; k++) {
        if (!drift(w, b)) break;
        if (b.pilot && dist(b, w.s.hero) <= 1 && !drop(w, b)) { pop(w, b, true); break; }
        if (b.load !== null && b.load !== 'hero' && !b.pilot && !hold) break; // только что поймал
      }
      if (f.fly.includes(b) && --b.left <= 0) pop(w, b, b.load === 'hero' || b.pilot);
    }
  }
  /* Первый удар достаётся пузырю. true — урона нет. */
  function shield(w, who, cause) {
    if (cause === 'fall') return false;
    const b = riding(w.s, idOf(w, who));
    if (!b) return false;
    pop(w, b);
    return true;
  }
  /* Пустой пузырь на клетке p: плывущий { fly } или готовый на кочке { mound }; null — его нет. */
  function bubbleAt(w, p) {
    const f = live(w.s, 'meadow');
    if (!f || w.who[cell(p)]) return null;
    const fly = f.fly.find((b) => b.load === null && same(b, p));
    if (fly) return { fly };
    const o = w.obj[cell(p)];
    const mound = o && o.type === 'bubble' && f.mounds.find((m) => same(m, p));
    return mound ? { mound } : null;
  }
  /* Пустить его в сторону dx, dy: сошёл с кочки или повернул на лету. */
  const send = (w, { fly: b, mound }, dx, dy, more = {}) => (b ? Object.assign(b, { dx, dy, left: F.bubbles.life, load: null, pilot: false }, more) : launch(w, mound, dx, dy, more));
  /* Врага толкнули в пузырь, готовый или плывущий: улетает в нём. */
  function bump(w, who, to) {
    const at = !isHero(w, who) && dist(who, to) === 1 && !riding(w.s, who.id) && bubbleAt(w, to);
    if (!at) return false;
    seize(w, send(w, at, to.x - who.x, to.y - who.y), who);
    return true;
  }
  /* Где кончится полёт героя: { x, y, n, path }. Своя клетка ему не помеха: он уже в пузыре. */
  function rideTo(w, m, dx, dy) {
    const path = [xy(m)];
    let b = xy(m);
    for (let i = 0; i < F.bubbles.speed * F.bubbles.life; i++) {
      if (stops(w, b, dx, dy)) break;
      const who = living(w, cell(add(b, dx, dy)));
      if (who && !isHero(w, who)) break;
      b = add(b, dx, dy);
      path.push(b);
    }
    return { ...b, n: path.length - 1, path };
  }
  /* Путь толкнутого пузыря до первой преграды. */
  function floatPath(w, p, dx, dy) {
    const out = [];
    let b = xy(p);
    for (let i = 0; i < 1 + F.bubbles.speed * F.bubbles.life && !stops(w, b, dx, dy); i++) {
      b = add(b, dx, dy);
      out.push(b);
      const at = living(w, cell(b));
      if (at) break;
    }
    return out;
  }

  // ---------- обрывы: флюгер ----------

  const V = F.vane;
  const phase = (s) => s.turn % V.every;
  const until = (s) => V.every - phase(s); // 1 — порыв в конце этого действия
  const round = (s) => Math.floor(s.turn / V.every);
  const wind = (s) => DIRS[s.camp.fx.wind.d];
  const loose = (s) => until(s) > V.lock && s.camp.fx.wind.turned !== round(s);
  /* Куда подует, если ударить флюгер p с места a: от ударившего; наискосок — сторона дальше по часовой. */
  function wayFrom(a, p) {
    const dx = p.x - a.x;
    const dy = p.y - a.y;
    const X = dx > 0 ? 1 : 3;
    const Y = dy > 0 ? 2 : 0;
    if (Math.abs(dx) !== Math.abs(dy)) return Math.abs(dx) > Math.abs(dy) ? X : Y;
    return (Y + 1) % 4 === X ? X : Y;
  }
  /* Клетка провала, куда снесёт с p за n шагов, или null. */
  function fallsTo(w, p, n = V.far) {
    const [dx, dy] = wind(w.s);
    for (let i = 1; i <= n; i++) {
      const q = add(p, dx, dy, i);
      if (!M.inside(q.x, q.y)) return null;
      if (drop(w, q)) return q;
      if (wallish(w, q) || w.solid(cell(q))) return null;
    }
    return null;
  }
  const crates = (w) => w.s.map.objects.filter((o) => o.type === 'crate' && onSite(w.s, 'cliffs', o));
  function cratePath(w, o) {
    const [dx, dy] = wind(w.s);
    const out = [];
    for (let i = 1; i <= V.crateFar; i++) {
      const q = add(o, dx, dy, i);
      if (wallish(w, q) || drop(w, q) || w.solid(cell(q))) break;
      out.push(q);
    }
    return out;
  }
  function gust(w) {
    const { fx } = w.s.camp;
    const [dx, dy] = wind(w.s);
    const front = (p, q) => (q.x * dx + q.y * dy) - (p.x * dx + p.y * dy) || cell(p) - cell(q);
    const kept = new Set(); // ящик и срыв в один порыв не складываются
    w.emit({ kind: 'gust', d: fx.wind.d });
    for (const o of crates(w).sort(front)) {
      for (let i = 0; i < V.crateFar && !w.s.over; i++) {
        const to = add(o, dx, dy);
        const who = M.inside(to.x, to.y) && living(w, cell(to));
        if (who) {
          if (once(w, 'crate', who)) { hurt(w, who, w.dice('damage', 'crate', idOf(w, who), V.crate), 'crate'); kept.add(who); }
          break;
        }
        if (!w.shiftCrate(o, dx, dy, true) || !w.s.map.objects.includes(o)) break;
      }
    }
    for (const who of beings(w).filter((b) => onSite(w.s, 'cliffs', b)).sort(front)) {
      if (w.s.over) return;
      if (who.hp <= 0 || kept.has(who) || who.prone || who.mode === 'sleep' || R.BOSSES.includes(who.type) || (isHero(w, who) && (w.braced || w.flown))) continue;
      for (let i = 0; i < (HEAVY.has(who.type) ? 1 : V.far) && who.hp > 0 && !w.s.over; i++) {
        const to = add(who, dx, dy);
        if (M.inside(to.x, to.y) && drop(w, to)) {
          if (saves(w, who, 'str', V.dc)) topple(w, who);
          else plunge(w, who, to, 'blown');
          break;
        }
        if (!free(w, to)) break;
        put(w, who, to, 'blown');
        if (!same(who, to)) break; // подхватило что-то ещё
      }
    }
  }
  /* +1 — стрела летит по ветру, -1 — против. */
  function along(w, a, b) {
    if (!w.s.camp || !live(w.s, 'cliffs')) return 0;
    const [dx, dy] = wind(w.s);
    const n = dist(a, b);
    const c = (b.x - a.x) * dx + (b.y - a.y) * dy;
    return c === n ? 1 : c === -n ? -1 : 0;
  }
  const headwind = (w, a, b) => dist(a, b) > V.head && along(w, a, b) < 0;
  const tailwind = (w, a, b) => (along(w, a, b) > 0 ? V.tail : 0);
  function leapTo(w) {
    const { hero } = w.s;
    if (!live(w.s, 'cliffs') || until(w.s) !== 1 || !onSite(w.s, 'cliffs', hero)) return null;
    const [dx, dy] = wind(w.s);
    for (let i = 1; i < V.leap; i++) { const q = add(hero, dx, dy, i); if (wallish(w, q) || (w.solid(cell(q)) && !w.isPit(cell(q)))) return null; }
    const to = add(hero, dx, dy, V.leap);
    return free(w, to) ? to : null;
  }

  // ---------- обрывы: качели ----------

  const S = F.seesaw;
  const endOf = (p, side, j = 0) => ({ x: p.x + p.vx * side + p.vy * j, y: p.y + p.vy * side + p.vx * j });
  const edge = (p, side) => [-1, 0, 1].map((j) => endOf(p, side, j));
  function endAt(s, q) {
    const f = live(s, 'cliffs');
    if (f) for (const p of f.plates) for (const side of [-1, 1]) if (edge(p, side).some((e) => same(e, q))) return { p, side };
    return null;
  }
  /* Куда забросит с клетки края e. */
  function arc(w, p, side, e) {
    const dx = p.vx * side;
    const dy = p.vy * side;
    const [wx, wy] = wind(w.s);
    let q = xy(e);
    for (let i = 0; i < S.far + (wx === dx && wy === dy ? S.wind : 0); i++) {
      if (wallish(w, add(q, dx, dy))) return { ...q, wall: true };
      q = add(q, dx, dy);
    }
    return { ...q, wall: false };
  }
  const crateAt = (w, q) => { const o = w.obj[cell(q)]; return o && o.type === 'crate' ? o : null; };
  const loaded = (w, p, side) => edge(p, side).some((e) => living(w, cell(e)) || crateAt(w, e));
  function toss(w, p, side, e) {
    const who = living(w, cell(e));
    const o = who ? null : crateAt(w, e);
    if (!who && !o) return;
    const L = arc(w, p, side, e);
    if (same(L, e)) return;
    const over = drop(w, L);
    const hit = living(w, cell(L));
    if (o) {
      const from = xy(o);
      const lands = !hit && !over && free(w, L);
      w.emit({ kind: 'shift', what: 'crate', from, to: xy(L), fell: over, how: 'toss' });
      if (lands) { w.obj[cell(o)] = null; Object.assign(o, xy(L)); w.obj[cell(o)] = o; } else w.removeObject(o);
      if (hit && once(w, 'seesaw', hit)) { wham(w, hit, S.crash, 'crate'); topple(w, hit); }
      return;
    }
    if (R.BOSSES.includes(who.type) || !once(w, 'seesaw', who)) return;
    if (over) {
      if (!saves(w, who, 'dex', HEAVY.has(who.type) ? S.heavyDc : S.dc)) return plunge(w, who, xy(L), 'toss');
      hurt(w, who, w.dice('damage', 'seesaw', idOf(w, who), S.land), 'seesaw'); // повис на краю
      return topple(w, who);
    }
    if (hit) {
      wham(w, hit, S.crash, 'seesaw');
      topple(w, hit);
      if (w.s.over) return;
      const to = berth(w, L);
      if (to) put(w, who, to, 'toss');
      wham(w, who, S.crash, 'seesaw');
      return topple(w, who);
    }
    const to = berth(w, L);
    if (to) put(w, who, to, 'toss');
    if (who.hp <= 0 || w.s.over) return;
    const ok = wham(w, who, S.land, 'seesaw', { kind: 'dex', dc: S.dc });
    if (!ok || L.wall) topple(w, who);
  }
  /* Подбросить всех со стороны side. */
  function swing(w, p, side) {
    if ((w.tossing || 0) > 2) return;
    w.tossing = (w.tossing || 0) + 1;
    p.shake = null;
    w.emit({ kind: 'seesaw', x: p.x, y: p.y, side, cells: edge(p, side) });
    for (const e of edge(p, side)) if (!w.s.over) toss(w, p, side, e);
    w.tossing--;
  }
  function stepOn(w, who, willed) {
    const e = endAt(w.s, who);
    if (!e || !loaded(w, e.p, -e.side)) return;
    if (isHero(w, who)) return swing(w, e.p, -e.side);
    if (edge(e.p, -e.side).some((q) => same(q, w.s.hero))) { // под героем плита сперва дрожит ход
      if (e.p.shake) return;
      e.p.shake = { side: -e.side, by: who.id, turn: w.s.turn };
      return w.emit({ kind: 'shake', cells: edge(e.p, -e.side), to: xy(arc(w, e.p, -e.side, w.s.hero)) });
    }
    if (!willed) swing(w, e.p, -e.side); // свои своих нарочно не бросают
  }
  function shakeAll(w) {
    const f = live(w.s, 'cliffs');
    if (!f) return;
    for (const p of f.plates) {
      const q = p.shake;
      if (!q || q.turn >= w.s.turn) continue;
      p.shake = null;
      const by = byId(w, q.by);
      if (by && by.hp > 0 && edge(p, -q.side).some((c) => same(c, by))) swing(w, p, q.side);
      if (w.s.over) return;
    }
  }

  // ---------- низина: шляпки ----------

  const C = F.caps;
  const capAt = (s, p) => { const f = live(s, 'lowland'); return f ? f.caps.find((q) => same(q, p)) || null : null; };
  const open = (s, c) => !!c && s.turn >= c.up;
  /* Полёт со шляпки at: over стены не летит; чужой волей (willed: false) в яму падают, своей садятся перед ней.
   * → { x, y, k — клеток, wall, pit — над чем повис, bump — на кого упал, tx, ty — конец дуги, path }. */
  function flight(w, who, at, dx, dy, willed) {
    let k = 0;
    while (k < C.len && !wallish(w, add(at, dx, dy, k + 1)) && !cut(w, add(at, dx, dy, k), dx, dy)) k++;
    const wall = k < C.len;
    const end = add(at, dx, dy, k);
    const other = living(w, cell(end));
    const bump = other && other !== who ? other : null;
    const pit = drop(w, end) && !willed ? end : null;
    while (k > 0 && !(free(w, add(at, dx, dy, k)) || (who && same(who, add(at, dx, dy, k))))) k--;
    return { ...add(at, dx, dy, k), k, wall, pit, bump, tx: end.x, ty: end.y, path: Array.from({ length: k + 1 }, (_, i) => add(at, dx, dy, i)) };
  }
  /* who стоит на раскрытой шляпке: пружинит в сторону dx, dy. */
  function fly(w, who, dx, dy, willed, aim = null) {
    const c = capAt(w.s, who);
    if (!open(w.s, c) || who.hp <= 0 || (!dx && !dy) || (w.chained || 0) >= C.chain) return;
    c.up = w.s.turn + C.fold;
    w.chained = (w.chained || 0) + 1;
    w.emit({ kind: 'cap', x: c.x, y: c.y });
    const e = flight(w, who, who, dx, dy, willed);
    if (!isHero(w, who)) who.telegraph = null;
    land(w, who, e, willed, aim);
    w.chained--;
  }
  function land(w, who, e, willed, aim) {
    if (e.pit) {
      if (!saves(w, who, 'dex', C.dc)) return plunge(w, who, e.pit, 'cap');
      if (e.k > 0) put(w, who, xy(e), 'cap');
      return topple(w, who);
    }
    let { bump } = e;
    if (bump && isHero(w, bump) && !aim) bump = null; // на героя падают только объявленным прыжком
    if (e.k > 0) put(w, who, xy(e), 'cap', willed);
    if (w.s.over) return;
    if (bump && bump.hp > 0 && once(w, 'cap', bump)) {
      const ok = wham(w, bump, C.hit, 'cap', { kind: 'dex', dc: C.dc });
      if (!ok || !isHero(w, bump)) topple(w, bump);
    }
    if (!willed && (e.wall || bump) && who.hp > 0 && !w.s.over) {
      hurt(w, who, w.dice('damage', 'cap', idOf(w, who), C.hit), 'cap');
      topple(w, who);
    }
    if (who.type === 'sporeling' && !willed && who.hp > 0 && !w.s.over) { // брошенный лопается, где упал; рядом с героем — раздувается
      if (dist(who, w.s.hero) <= 1) swell(w, who);
      else burst(w, who);
    }
  }
  /* Удачный удар героя по стоящему на раскрытой шляпке. */
  function hit(w, e) {
    if (e.hp <= 0 || !open(w.s, capAt(w.s, e))) return;
    fly(w, e, Math.sign(e.x - w.s.hero.x), Math.sign(e.y - w.s.hero.y), false);
  }

  // ---------- споровик ----------

  const P = F.spore;
  const around9 = (w, p) => { const out = []; for (let y = p.y - 1; y <= p.y + 1; y++) for (let x = p.x - 1; x <= p.x + 1; x++) if (!wallish(w, { x, y })) out.push({ x, y }); return out; };
  function swell(w, e) {
    if (e.prone || e.telegraph) return;
    w.telegraph(e, 'spore', around9(w, e), P.fuse);
  }
  function burst(w, e) {
    w.emit({ kind: 'strike', who: e.id, attack: 'spore', cells: around9(w, e) });
    boom(w, e, around9(w, e));
  }
  function boom(w, e, cells) {
    w.popped = true;
    w.fought = true;
    const total = w.dice('damage', e.id, 'area', P.dmg);
    for (const p of cells) {
      const who = living(w, cell(p));
      if (!who || who === e || w.s.over) continue;
      const ok = saves(w, who, 'con', P.dc);
      const n = ok ? Math.floor(total / 2) : total;
      if (isHero(w, who)) w.hurtHero(n, 'sporeling', e.id);
      else w.hurtEnemy(who, n, 'sporeling', e.id);
    }
    if (e.hp > 0 && !w.s.over) w.kill(e, 'burst');
  }
  const STRIKES = {
    spore(w, e, cells) {
      if (w.popped) return w.telegraph(e, 'spore', around9(w, e), 1); // двое в один ход не лопаются
      boom(w, e, cells);
    },
    spore_jump(w, e, cells, told) {
      const c = capAt(w.s, told.cap);
      if (open(w.s, c) && near(w, e, c) && !w.who[cell(c)]) {
        spring(w, e, c);
        if (e.hp > 0 && !w.s.over && same(e, told.at) && !w.popped) return boom(w, e, cells);
      }
      if (e.hp > 0 && !w.s.over && !e.prone) w.telegraph(e, 'spore', around9(w, e), 1);
    },
    cap_jump(w, e, cells, told) {
      const c = capAt(w.s, told.cap);
      if (!open(w.s, c) || !near(w, e, c) || w.who[cell(c)]) return;
      w.fought = true;
      spring(w, e, c, true);
    },
  };
  /* Своей волей на шляпку и дальше. aim — летит на героя. */
  function spring(w, e, c, aim = null) {
    const from = xy(e);
    w.place(e, c);
    w.emit({ kind: 'move', who: e.id, from, to: xy(c), how: 'walk' });
    fly(w, e, Math.sign(c.x - from.x), Math.sign(c.y - from.y), true, aim);
  }

  // ---------- крючки мира ----------

  /* Непроходимое: жабы, готовые пузыри и флюгеры стоят в w.obj, в map.objects их нет. */
  function index(w) {
    const { s } = w;
    if (!s.camp || !s.camp.fx) return;
    const { meadow, cliffs } = s.camp.fx;
    const set = (p, type) => { if (!w.obj[cell(p)] && !w.who[cell(p)]) w.obj[cell(p)] = { type, x: p.x, y: p.y, blocks: true, opaque: false, zone: true }; };
    if (meadow) {
      for (const t of meadow.toads) set(t, 'toad');
      for (const m of meadow.mounds) if (grown(w, m)) set(m, 'bubble');
    }
    if (cliffs) for (const v of cliffs.vanes) set(v, 'vane');
    w.heroAt = xy(s.hero);
  }
  /* Кто-то встал на клетку. from — откуда, willed — сам. */
  function entered(w, who, from, willed) {
    if (w.dream || !w.s.camp || !w.s.camp.fx || who.hp <= 0 || w.s.over) return;
    const dx = Math.sign(who.x - from.x);
    const dy = Math.sign(who.y - from.y);
    if (capAt(w.s, who) && !riding(w.s, idOf(w, who))) return fly(w, who, dx, dy, willed);
    stepOn(w, who, willed);
    if (!isHero(w, who) && who.hp > 0) lash(w, who, from);
  }
  /* Герой встал на клетку, как угодно: чужой волей он на шляпке садится перед ямой, без урона. */
  function heroIn(w) {
    const from = w.heroAt || xy(w.s.hero);
    w.heroAt = xy(w.s.hero);
    if (!same(from, w.s.hero)) entered(w, w.s.hero, from, true);
  }
  /* После действия героя, до хода врагов. */
  function acted(w, action, from) {
    const { s } = w;
    if (!s.camp || !s.camp.fx || s.over) return;
    if (action.type === 'wait') w.braced = true;
    const b = riding(s, 'hero');
    if (b && !same(b, s.hero)) pop(w, b, true);
    if (!same(from, s.hero) && action.type !== 'ride' && silent(s) && (toadNear(s, from) || toadNear(s, s.hero)) && !w.tongued) {
      w.tongued = true;
      if (s.hero.kind !== 'bow') lash(w, s.hero, from);
      else if (!heroRoll(w, 'stealth', F.choir.sneak)) lash(w, s.hero, from, { plain: true });
    }
    w.heroStood = xy(s.hero);
  }
  /* После действия героя, перед врагами. */
  function before(w) {
    if (!w.s.camp || !w.s.camp.fx) return;
    if (live(w.s, 'cliffs')) {
      if (until(w.s) === 1) gust(w);
      if (!w.s.over) shakeAll(w);
    }
    if (!w.s.over) floatAll(w);
    w.heroStood = xy(w.s.hero);
  }
  /* Клетки, с которых умные враги держатся подальше, или null. */
  const CAREFUL = new Set(['skeleton_archer', 'shieldbearer', 'rats', 'raider', 'hookman', 'shaman']);
  const FROZEN = new Set(['skeleton_archer', 'shieldbearer', 'shaman']);
  const SHY = new Set(['rats', 'skeleton_archer', 'shaman', 'sporeling']);
  function shuns(w, e) {
    const { s } = w;
    if (!s.camp || !s.camp.fx) return null;
    const id = (zoneAt(s, s.hero) || {}).id;
    if (id === 'meadow') return FROZEN.has(e.type) && beat(s) >= F.choir.sing - 1 ? (c) => !!toadNear(s, point(c)) : null;
    if (id === 'cliffs' && s.camp.fx.cliffs) {
      const shaking = s.camp.fx.cliffs.plates.filter((p) => p.shake).flatMap((p) => edge(p, p.shake.side));
      const windy = CAREFUL.has(e.type) && until(s) > 1 && until(s) <= V.lock + 1;
      if (!windy && !shaking.length) return null;
      const flying = windy ? crates(w).flatMap((o) => cratePath(w, o)) : [];
      return (c) => { const p = point(c); return shaking.some((q) => same(p, q)) || (windy && onSite(s, 'cliffs', p) && (!!fallsTo(w, p) || flying.some((q) => same(p, q)))); };
    }
    if (id === 'lowland' && s.camp.fx.lowland) {
      const cells = new Set(s.enemies.filter((q) => q !== e && q.telegraph && /^(spore|cap_jump)/.test(q.telegraph.attack)).flatMap((q) => q.telegraph.cells.map(cell)));
      const shy = SHY.has(e.type);
      return cells.size || shy ? (c) => cells.has(c) || (shy && open(s, capAt(s, point(c)))) : null;
    }
    return null;
  }
  AI.HOOKS.shuns = shuns;
  AI.HOOKS.zone = (w, e) => turn(w, e);
  Object.assign(AI.STRIKES, STRIKES);

  /* Перед ходом врага: true — ход потрачен. */
  function turn(w, e) {
    const { s } = w;
    if (e.prone) {
      e.prone = false;
      w.emit({ kind: 'rise', who: e.id });
      return true;
    }
    if (w.dream || !s.camp || !s.camp.fx) return false; // dream — враг доживает ходы, пропущенные без героя: зона его не бьёт
    if (riding(s, e.id)) return true;
    const awake = e.mode === 'chase' && !e.open && w.heroSees(cell(e));
    if (live(s, 'meadow')) {
      if (silent(s) && e.mode !== 'sleep' && toadNear(s, e)) {
        if (e.telegraph) { lash(w, e, e); return true; } // замах — тоже движение: язык его срывает
        if (FROZEN.has(e.type)) return true;
      }
      return awake && !e.telegraph && (e.type === 'rats' || e.type === 'larva') && s.turn % 2 === 1 && board(w, e);
    }
    if (live(s, 'cliffs') && awake && !e.telegraph && CAREFUL.has(e.type)) return until(s) === 2 && onSite(s, 'cliffs', e) && !!fallsTo(w, e) ? dodge(w, e) : rock(w, e);
    if (live(s, 'lowland') && awake && !e.telegraph) {
      if (e.type === 'sporeling') return ripen(w, e);
      if (HEAVY.has(e.type) && (e.type !== 'slime' || e.rested)) return crouch(w, e);
    }
    return false;
  }
  /* От края перед порывом. */
  function dodge(w, e) {
    const ok = AI.terrain(w, e);
    const to = AI.around(w, cell(e)).filter((c) => ok(c) && !w.who[c]).sort((a, b) => dist(point(a), w.s.hero) - dist(point(b), w.s.hero) || a - b)[0];
    return to !== undefined && !near(w, e, w.s.hero) && w.moveEnemy(e, point(to));
  }
  /* Герой на краю плиты, а другой край рядом: наступить. */
  function rock(w, e) {
    const h = endAt(w.s, w.s.hero);
    if (!h || h.p.shake || near(w, e, w.s.hero)) return false;
    const ok = AI.terrain(w, e);
    const to = edge(h.p, -h.side).find((q) => near(w, e, q) && ok(cell(q)) && !w.who[cell(q)]);
    return !!to && w.moveEnemy(e, to);
  }
  /* Крысы и личинки садятся в готовый пузырь и плывут к герою. */
  function board(w, e) {
    const { hero } = w.s;
    if (dist(e, hero) < 4) return false;
    const m = w.s.camp.fx.meadow.mounds.find((q) => near(w, e, q) && w.obj[cell(q)] && w.obj[cell(q)].type === 'bubble' && AI.aligned(q, hero));
    if (!m) return false;
    const dx = Math.sign(hero.x - m.x);
    const dy = Math.sign(hero.y - m.y);
    for (let p = xy(m); dist(p, hero) > 1; p = add(p, dx, dy)) if (stops(w, p, dx, dy) || living(w, cell(add(p, dx, dy)))) return false;
    const b = launch(w, m, dx, dy, { load: e.id, pilot: true });
    const from = xy(e);
    w.place(e, b);
    w.emit({ kind: 'move', who: e.id, from, to: xy(b), how: 'walk' });
    w.emit({ kind: 'bubble', id: b.id, x: b.x, y: b.y, to: xy(b), who: e.id });
    return true;
  }
  /* Раскрытые шляпки рядом с e и куда с них улетишь по прямой. */
  function* arcs(w, e) {
    for (const [dx, dy] of DIRS8) {
      const c = capAt(w.s, add(e, dx, dy));
      if (open(w.s, c) && near(w, e, c) && !w.who[cell(c)]) yield { c, f: flight(w, e, c, dx, dy, true) };
    }
  }
  /* Тяжёлый приседает перед прыжком на героя: клетка посадки отмечена за ход. */
  function crouch(w, e) {
    if (dist(e, w.s.hero) < 2) return false;
    for (const { c, f } of arcs(w, e)) {
      if (!f.bump || !isHero(w, f.bump)) continue;
      const cells = [xy(w.s.hero)];
      if (!AI.escapable(w, cells, 1)) continue;
      w.telegraph(e, 'cap_jump', cells, 1, { cap: xy(c), at: xy(w.s.hero) });
      return true;
    }
    return false;
  }
  /* Споровик рядом с героем раздувается; у шляпки, чья дуга кончается у героя, готовит прыжок. */
  function ripen(w, e) {
    if (dist(e, w.s.hero) <= P.near) {
      if (!AI.escapable(w, around9(w, e), P.fuse)) return false;
      swell(w, e);
      return true;
    }
    for (const { c, f } of arcs(w, e)) {
      const cells = around9(w, f);
      if (f.k < 1 || dist(f, w.s.hero) > 1 || capAt(w.s, f) || !AI.escapable(w, cells, P.fuse)) continue;
      w.telegraph(e, 'spore_jump', cells, P.fuse, { cap: xy(c), at: xy(f) });
      return true;
    }
    return false;
  }

  /* Конец хода: герой вошёл в зону или вышел; кого сдвинули в тишине, того тянет язык. */
  function after(w) {
    const { s } = w;
    const fx = s.camp && s.camp.fx;
    if (!fx || s.over) return;
    if (w.heroStood && !same(w.heroStood, s.hero)) lash(w, s.hero, w.heroStood, { soft: true });
    const z = zoneAt(s, s.hero);
    const id = z && fx[z.id] ? z.id : null;
    if (fx.at !== id) {
      if (fx.at) fx.left = { ...fx.left, [fx.at]: s.turn };
      if (id) wake(w, id, fx.left[id] === undefined ? s.turn : s.turn - fx.left[id]);
      fx.at = id;
    }
    if (id === 'meadow') {
      const next = (s.turn + 1) % ROUND;
      if (next === F.choir.sing || next === 0) w.emit({ kind: 'hush', on: next === F.choir.sing });
    }
  }
  function wake(w, id, missed) {
    const fx = w.s.camp && w.s.camp.fx;
    if (!fx || !fx[id] || !(missed > 0)) return;
    if (id === 'meadow') fx.meadow.fly = [];
    if (id === 'cliffs') for (const p of fx.cliffs.plates) p.shake = null;
  }
  if (Camp.HOOKS && Camp.HOOKS.wake) Camp.HOOKS.wake.push((w, { id, missed }) => wake(w, id, missed));

  // ---------- действия героя ----------

  const no = (reason) => ({ no: reason });
  const steady = (w) => w.s.hero.heldBy === null && !Items.rooted(w);
  /* Удар или стрела по предмету зоны; null — предмета тут нет. */
  function strike(w, a) {
    const { s } = w;
    const { hero } = s;
    if (!s.camp || !s.camp.fx || !Number.isInteger(a.x) || !Number.isInteger(a.y) || !M.inside(a.x, a.y)) return null;
    const c = cell(a);
    const o = w.obj[c];
    const f = live(s, 'meadow');
    const loose_ = f && f.fly.find((b) => b.load === null && same(b, a));
    if (w.who[c] || !((o && o.zone) || loose_)) return null;
    const type = loose_ ? 'bubble' : o.type;
    if (!f && type !== 'vane') return null; // герой за границей зоны: там всё спит
    const close = near(w, a, hero);
    if (!close) {
      const reach = type === 'vane' ? V.shot : type === 'bubble' ? F.bubbles.shot : w.gear.range;
      if (hero.kind !== 'bow' || dist(a, hero) < 2) return no('not_adjacent');
      if (dist(a, hero) > reach) return no('out_of_range');
      if (!w.heroSees(c)) return no('no_sight');
    }
    if (type === 'vane' && !loose(s)) return no('vane_stuck');
    if (type === 'vane' && wayFrom(hero, a) === s.camp.fx.wind.d) return no('vane_same');
    w.emit({ kind: 'attack', who: 'hero', target: null, style: close ? 'melee' : 'shoot', from: xy(hero), to: xy(a) });
    w.fought = true;
    if (type === 'toad') {
      f.toads.find((t) => same(t, a)).mute = Math.floor(s.turn / ROUND);
      w.emit({ kind: 'toad', ...xy(a) });
    } else if (type === 'vane') {
      s.camp.fx.wind = { d: wayFrom(hero, a), turned: round(s) };
      w.emit({ kind: 'vane', d: s.camp.fx.wind.d, ...xy(a) });
    } else if (!close) float(w, a.x, a.y, Math.sign(a.x - hero.x), Math.sign(a.y - hero.y));
    else pop(w, loose_ || launch(w, f.mounds.find((m) => same(m, a)), 0, 0));
    return true;
  }
  /* Толчок пузыря от себя или шаг в него; null — не пузырь. Клетка за ним закрыта — ход не тратится. */
  function push(w, a) {
    if (!w.s.camp.fx || !bubbleAt(w, a)) return null;
    const [dx, dy] = [a.x - w.s.hero.x, a.y - w.s.hero.y];
    if (stops(w, a, dx, dy)) return no('bubble_stuck');
    float(w, a.x, a.y, dx, dy);
    return true;
  }
  const fits = (list, a) => list.find((q) => q.type === a.type && (a.x === undefined || (q.x === a.x && q.y === a.y)) && (a.d === undefined || q.d === a.d));
  const act = (run) => (w, a) => {
    if (!w.s.camp.fx || !steady(w)) return no('no_zone');
    const q = fits(options(w), a);
    if (!q || (q.d !== undefined && a.d === undefined)) return no('no_zone');
    run(w, a, q);
    return true;
  };
  const ACTIONS = {
    ride: act((w, a) => {
      const { hero } = w.s;
      const [dx, dy] = DIRS8[a.d];
      const ok = heroRoll(w, 'best', F.bubbles.rideDc);
      const b = send(w, bubbleAt(w, a), dx, dy, { load: 'hero' });
      const from = xy(hero);
      w.place(hero, b);
      w.heroAt = xy(hero);
      w.emit({ kind: 'move', who: 'hero', from, to: xy(b), how: 'walk' });
      w.emit({ kind: 'bubble', id: b.id, x: b.x, y: b.y, to: xy(b), who: 'hero' });
      if (!ok) topple(w, hero);
    }),
    leap: act((w, a, q) => {
      const ok = heroRoll(w, 'best', V.leapDc);
      w.flown = true;
      w.throwHero(q.to, 'toss');
      if (!ok) topple(w, w.s.hero);
    }),
    stomp: act((w) => {
      const e = endAt(w.s, w.s.hero);
      swing(w, e.p, -e.side);
    }),
    vault: act((w, a, q) => {
      const ok = heroRoll(w, 'best', S.dc);
      const { hero } = w.s;
      const foe = living(w, cell(q.to));
      w.flown = true;
      if (foe && once(w, 'seesaw', foe)) { wham(w, foe, S.crash, 'seesaw'); topple(w, foe); }
      const to = berth(w, q.to);
      if (to && !w.s.over) w.throwHero(to, 'toss');
      if (!ok) topple(w, hero);
    }),
    sack: act((w, a) => {
      const p = w.s.camp.fx.cliffs.plates.find((q) => same(endOf(q, -1), a));
      p.up = w.s.turn + S.sack;
      w.fought = true;
      w.emit({ kind: 'sack', ...xy(a) });
      const under = living(w, cell(a));
      if (under && once(w, 'sack', under)) { wham(w, under, S.crash, 'sack'); topple(w, under); }
      if (!w.s.over) swing(w, p, 1);
    }),
    bounce: act((w, a) => {
      const { hero } = w.s;
      const [dx, dy] = DIRS8[a.d];
      const ok = heroRoll(w, 'best', C.dc);
      const from = xy(hero);
      w.place(hero, a);
      w.heroAt = xy(hero);
      w.emit({ kind: 'move', who: 'hero', from, to: xy(a), how: 'walk' });
      fly(w, hero, dx, dy, true);
      if (!ok) topple(w, hero);
    }),
  };

  // ---------- для экрана ----------

  /* Что герой может сделать с зоной прямо сейчас: [{ type, x, y, d?, to?, path?, chance?, way? }]. push и attack — обычные действия. */
  function options(w) {
    const { s } = w;
    const { hero } = s;
    const out = [];
    const fx = s.camp && s.camp.fx;
    if (!fx || s.over || s.choices.length || hero.freeStep || hero.sweep) return out;
    const bow = hero.kind === 'bow';
    const can = steady(w);
    const best = (dc) => chanceOf(hero, 'best', dc);
    const seen = (p, far) => bow && dist(p, hero) > 1 && dist(p, hero) <= far && w.heroSees(cell(p));
    const f = live(s, 'meadow');
    if (f) {
      for (const t of f.toads) if (!muted(s, t) && (near(w, t, hero) || seen(t, w.gear.range))) out.push({ type: 'attack', what: 'toad', ...xy(t) });
      const ready = [...f.mounds.filter((m) => w.obj[cell(m)] && w.obj[cell(m)].type === 'bubble').map(xy), ...f.fly.filter((b) => b.load === null).map(xy)];
      for (const m of ready) {
        const close = near(w, m, hero);
        if (!close && !seen(m, F.bubbles.shot)) continue;
        const path = floatPath(w, m, Math.sign(m.x - hero.x), Math.sign(m.y - hero.y));
        if (path.length) out.push({ type: close ? 'push' : 'attack', what: 'bubble', x: m.x, y: m.y, path, to: path[path.length - 1] });
        if (close && can) DIRS8.forEach(([dx, dy], d) => { const e = rideTo(w, m, dx, dy); if (e.n >= F.bubbles.least && (free(w, e) || same(e, hero))) out.push({ type: 'ride', x: m.x, y: m.y, d, to: xy(e), path: e.path, chance: best(F.bubbles.rideDc) }); });
      }
    }
    const q = live(s, 'cliffs');
    if (q) {
      if (loose(s)) for (const v of q.vanes) if (wayFrom(hero, v) !== fx.wind.d && (near(w, v, hero) || seen(v, V.shot))) out.push({ type: 'attack', what: 'vane', ...xy(v), way: wayFrom(hero, v) });
      const to = can && leapTo(w);
      if (to) out.push({ type: 'leap', x: hero.x, y: hero.y, to, path: [xy(hero), to], chance: best(V.leapDc) });
      for (const p of q.plates) {
        const e = endOf(p, -1);
        if (s.turn >= p.up && (near(w, e, hero) || seen(e, S.shot)) && (loaded(w, p, 1) || living(w, cell(e)))) out.push({ type: 'sack', ...e, to: xy(arc(w, p, 1, endOf(p, 1))) });
      }
      const at = endAt(s, hero);
      if (at && can) {
        if (loaded(w, at.p, -at.side)) {
          const from = edge(at.p, -at.side).find((e) => living(w, cell(e)) || crateAt(w, e));
          out.push({ type: 'stomp', x: hero.x, y: hero.y, to: xy(arc(w, at.p, -at.side, from)) });
        }
        const L = arc(w, at.p, at.side, hero);
        if (!L.wall && !drop(w, L) && (free(w, L) || living(w, cell(L)))) out.push({ type: 'vault', x: hero.x, y: hero.y, to: xy(L), path: [xy(hero), xy(L)], chance: best(S.dc) });
      }
    }
    const l = live(s, 'lowland');
    if (l && can) {
      for (const c of l.caps) {
        if (!open(s, c) || !near(w, c, hero) || !free(w, c)) continue;
        out.push({ type: 'move', what: 'cap', ...xy(c), ...route(w, c, c.x - hero.x, c.y - hero.y) });
        DIRS8.forEach(([dx, dy], d) => {
          if (dx === c.x - hero.x && dy === c.y - hero.y) return;
          if (flight(w, hero, c, dx, dy, true).k >= 2) out.push({ type: 'bounce', ...xy(c), d, ...route(w, c, dx, dy), chance: best(C.dc) });
        });
      }
    }
    if (l) for (const e of s.enemies) { // удар собьёт врага со шляпки: куда он улетит
      if (e.hp <= 0 || e.disguised || !open(s, capAt(s, e)) || !(near(w, e, hero) || seen(e, w.gear.range))) continue;
      const f = flight(w, e, e, Math.sign(e.x - hero.x), Math.sign(e.y - hero.y), false);
      const end = f.pit || { x: f.tx, y: f.ty };
      const path = Array.from({ length: dist(e, end) + 1 }, (_, i) => add(e, Math.sign(end.x - e.x), Math.sign(end.y - e.y), i));
      if (path.length > 1) out.push({ type: 'attack', what: 'foe', ...xy(e), to: xy(end), path, ...(f.pit ? { pit: true } : {}) });
    }
    return out;
  }
  /* Весь путь героя цепочкой шляпок: где сядет и на каких клетках коснётся. */
  function route(w, at, dx, dy) {
    const path = [xy(at)];
    const used = [];
    let p = xy(at);
    let foe = null;
    for (let i = 0; i < C.chain; i++) {
      const c = capAt(w.s, p);
      if (!open(w.s, c) || used.includes(c)) break;
      used.push(c);
      const f = flight(w, w.s.hero, p, dx, dy, true);
      if (f.bump) foe = { x: f.tx, y: f.ty };
      if (!f.k) break;
      p = { x: f.x, y: f.y };
      path.push(p);
    }
    return { to: p, path, ...(foe ? { foe } : {}) };
  }

  /* Отметки зоны: [{ x, y, in — ходов до удара, kind: hush | gust | crate | shake | landing, chance? }]. */
  function marks(w) {
    const { s } = w;
    const fx = s.camp && s.camp.fx;
    const out = [];
    if (!fx || s.over) return out;
    const site = (id) => s.map.zones.find((z) => z.id === id).site;
    const scan = (z, take) => { for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) take({ x, y }); };
    if (live(s, 'meadow') && beat(s) >= F.choir.sing - 1) {
      const chance = s.hero.kind === 'bow' ? chanceOf(s.hero, 'stealth', F.choir.sneak) : chanceOf(s.hero, 'str', F.choir.dc);
      const late = beat(s) >= F.choir.sing ? 1 : 2;
      for (const t of fx.meadow.toads) {
        if (muted(s, t)) continue;
        scan({ x: t.x - F.choir.r, y: t.y - F.choir.r, w: 2 * F.choir.r + 1, h: 2 * F.choir.r + 1 }, (p) => {
          if (!wallish(w, p) && !drop(w, p) && !w.solid(cell(p)) && !out.some((q) => same(q, p))) out.push({ ...p, in: late, kind: 'hush', chance });
        });
      }
    }
    if (live(s, 'cliffs')) {
      if (until(s) <= V.lock) {
        const chance = chanceOf(s.hero, 'str', V.dc);
        scan(site('cliffs'), (p) => { if (w.tiles[cell(p)] === FLOOR && !w.solid(cell(p)) && fallsTo(w, p)) out.push({ ...p, in: until(s), kind: 'gust', chance }); });
        for (const o of crates(w)) for (const p of cratePath(w, o)) out.push({ ...p, in: until(s), kind: 'crate' });
      }
      for (const p of fx.cliffs.plates) if (p.shake) {
        const chance = chanceOf(s.hero, 'dex', S.dc);
        for (const e of edge(p, p.shake.side)) {
          const over = drop(w, arc(w, p, p.shake.side, e));
          out.push({ ...e, in: 1, kind: 'shake', chance, ...(over ? { over } : {}) });
        }
        for (const e of edge(p, p.shake.side)) if (same(e, s.hero)) out.push({ ...xy(arc(w, p, p.shake.side, e)), in: 1, kind: 'landing' });
      }
    }
    return out;
  }
  /* Счётчик фазы: { zone, kind: sing | hush | wind, left, d?, stuck? }; null — считать нечего. */
  function status(s) {
    if (live(s, 'meadow')) return silent(s) ? { zone: 'meadow', kind: 'hush', left: ROUND - beat(s) } : { zone: 'meadow', kind: 'sing', left: F.choir.sing - beat(s) };
    if (live(s, 'cliffs')) return { zone: 'cliffs', kind: 'wind', left: until(s), d: s.camp.fx.wind.d, stuck: !loose(s) };
    return null;
  }
  /* Герою остаётся только ждать, и ничто не торопит: экран сам повторит ожидание. */
  function idle(w) {
    const { s } = w;
    if (!s.camp || !s.camp.fx || s.over || s.choices.length) return false;
    if (s.enemies.some((e) => e.hp > 0 && !e.disguised && e.mode !== 'sleep' && dist(e, s.hero) <= F.calm && w.heroSees(cell(e)))) return false;
    return !!riding(s, 'hero') || (silent(s) && !!toadNear(s, s.hero));
  }
  /* Что нарисовать: [{ name, x, y, ... }]. */
  function props(s) {
    const out = [];
    const fx = s.camp && s.camp.fx;
    if (!fx) return out;
    if (fx.meadow) {
      const on = silent(s) && !!live(s, 'meadow');
      for (const t of fx.meadow.toads) out.push({ id: 'toad', name: muted(s, t) ? 'toad_mute' : on ? 'toad_awake' : 'toad', ...xy(t), tall: true });
      for (const m of fx.meadow.mounds) {
        out.push({ id: 'mound', name: 'mound', ...xy(m), left: Math.max(0, m.up - s.turn) });
        if (s.turn >= m.up && ![s.hero, ...s.enemies].some((b) => same(b, m))) out.push({ id: 'bubble', name: 'bubble', ...xy(m), tall: true });
      }
      if (live(s, 'meadow')) for (const b of fx.meadow.fly) out.push({ id: 'bubble', name: b.load === null ? 'bubble' : 'bubble_big', ...xy(b), tall: true, fly: b.id, load: b.load, dx: b.dx, dy: b.dy });
    }
    if (fx.cliffs) {
      const w = live(s, 'cliffs');
      for (const p of fx.cliffs.plates) {
        out.push({ id: 'plate', name: p.vx ? 'plate_h' : 'plate_v', ...xy(p), vx: p.vx, vy: p.vy, shake: !!p.shake });
        if (s.turn >= p.up) out.push({ id: 'sack', name: 'sack', ...endOf(p, -1), tall: true, high: true });
      }
      for (const v of fx.cliffs.vanes) out.push({ id: 'vane', name: 'vane_' + 'nesw'[fx.wind.d], ...xy(v), tall: true, d: fx.wind.d, frozen: !!w && until(s) <= V.lock, left: w ? until(s) : 0 });
    }
    if (fx.lowland) for (const c of fx.lowland.caps) out.push({ id: 'cap', name: s.turn >= c.up ? 'cap' : 'cap_flat', ...xy(c), left: Math.max(0, c.up - s.turn) });
    return out;
  }

  // ---------- раскладка ----------

  /* Расставить эффекты на площадках. Свой поток случайных чисел: остальной забег от раскладки не сдвигается. Вернёт места споровиков. */
  function init(state) {
    const { map, camp } = state;
    const zones = (map.zones || []).filter((z) => z.site);
    if (!zones.length) return [];
    M.useMap(map);
    map.tiles = map.tiles.slice();
    const fx = { at: null, left: {}, hits: null, rolled: null, wind: { d: 0, turned: -1 } };
    const brood = [];
    for (const z of zones) {
      const rng = M.createRng(state.seed + '|zone-fx|' + z.id);
      const lay = LAY[z.id];
      if (lay) fx[z.id] = lay(plot(state, z), rng, fx, brood);
    }
    camp.fx = fx;
    return brood;
  }
  /* Площадка z: что занято, что можно вырыть. */
  function plot(state, z) {
    const { map } = state;
    const W = map.w;
    const taken = [];       // занятые эффектами клетки
    const shut = new Set(); // из них непроходимые
    const at = (p) => p.y * W + p.x;
    const solid = new Set(map.objects.filter((o) => o.blocks).map(at));
    const things = [...map.objects, ...state.enemies, ...(map.goo || [])];
    const bushes = state.camp.bushes;
    const bush = bushes.find((b) => inside(z.site, b)) || z.entry;
    /* Свободная клетка: не ближе gap к занятым, не у входа и не у куста. */
    const spare = (p, gap = 1) => inside(z.site, p) && map.tiles[at(p)] === FLOOR && !things.some((o) => same(o, p)) && bushes.every((b) => dist(b, p) >= 2) &&
      dist(z.entry, p) >= 3 && taken.every((q) => dist(q, p) >= gap);
    function reach(blocked) {
      const seen = new Set([at(state.hero)]);
      const queue = [at(state.hero)];
      for (const c of queue) for (const d of [1, -1, W, -W]) {
        const n = c + d;
        if (!seen.has(n) && map.tiles[n] === FLOOR && !solid.has(n) && !blocked.has(n)) { seen.add(n); queue.push(n); }
      }
      return seen;
    }
    /* Станут ли клетки cells непроходимыми, никого и ничего не заперев. */
    function harmless(cells) {
      const now = new Set([...shut, ...cells.map(at)]);
      const was = reach(shut);
      const after = reach(now);
      return [...was].every((c) => after.has(c) || now.has(c)) && pushable(now);
    }
    /* У каждого ящика и бочки остаётся прямая, по которой их можно толкнуть. */
    function pushable(now) {
      const open = (c) => map.tiles[c] === FLOOR && !solid.has(c) && !now.has(c);
      return map.objects.every((o) => !['crate', 'oil_barrel'].includes(o.type) || [1, W].some((d) => open(at(o) - d) && open(at(o) + d)));
    }
    const grab = (cells) => taken.push(...cells.map(xy));
    function wall(p) {
      if (!harmless([p])) return false;
      shut.add(at(p));
      grab([p]);
      return true;
    }
    function crate(p) {
      map.objects.push({ type: 'crate', ...p, blocks: true, opaque: false });
      return wall(p) || !map.objects.pop();
    }
    function dig(cells) {
      if (!harmless(cells)) return false;
      for (const c of cells) { map.tiles[at(c)] = CHASM; }
      grab(cells);
      return true;
    }
    /* Все восемь клеток вокруг открыты: подойти можно с любой стороны. */
    const airy = (p) => DIRS8.every(([dx, dy]) => { const q = add(p, dx, dy); return inside(z, q) && map.tiles[at(q)] === FLOOR && !solid.has(at(q)) && !shut.has(at(q)); });
    const some = (rng) => ({ x: rng.int(z.site.x, z.site.x + z.site.w - 1), y: rng.int(z.site.y, z.site.y + z.site.h - 1) });
    return { z, map, bush, spare, airy, wall, crate, dig, grab, some, taken };
  }
  const box = (p, w, h) => { const out = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.push(add(p, x, y)); return out; };
  const LAY = {
    meadow(g, rng) {
      const toads = [];
      const mounds = [];
      for (let i = 0, n = 0; i < 200 && n < F.bubbles.ponds; i++) {
        const pond = box(g.some(rng), 2, 2);
        if (pond.every((c) => g.spare(c, 4)) && g.dig(pond)) n++;
      }
      for (const gap of [5, 4, 3]) for (let i = 0; i < 200 && toads.length < F.choir.toads; i++) {
        const p = g.some(rng);
        if (g.spare(p, 2) && dist(p, g.z.entry) >= 4 && toads.every((t) => dist(t, p) >= gap) && g.wall(p)) toads.push({ ...p, mute: -1 });
      }
      const plant = (fits, gap) => { for (let i = 0; i < 200; i++) { const p = g.some(rng); if (g.spare(p, 2) && g.airy(p) && fits(p) && mounds.every((q) => dist(q, p) >= gap) && g.wall(p)) return mounds.push({ ...p, up: 0 }); } return 0; };
      plant((p) => dist(p, g.z.entry) <= 4, 1);
      plant((p) => dist(p, g.bush) <= 3, 2);
      while (mounds.length < F.bubbles.mounds && plant(() => true, 3));
      return { toads, mounds, fly: [], next: 1 };
    },
    cliffs(g, rng, fx) {
      const vanes = [];
      const plates = [];
      fx.wind.d = rng.int(0, 3);
      for (let i = 0; i < 400 && plates.length < S.plates; i++) {
        const [vx, vy] = rng.pick(DIRS);
        const p = { ...g.some(rng), vx, vy, up: 0, shake: null };
        const slab = box(add(p, -1, -1), 3, 3);
        const at = plates.length ? [2, 3] : [3, 4]; // у первой враг падает в провал, у второй перелетает
        const pit = at.flatMap((n) => [-1, 0, 1].map((j) => endOf(p, n, j)));
        if (!slab.every((c) => g.spare(c, 2)) || !pit.every((c) => g.spare(c, 2)) || !g.spare(endOf(p, 5), 1)) continue;
        if (!g.dig(pit)) continue;
        g.grab(slab);
        plates.push(p);
      }
      for (const gap of [6, 4, 2]) for (let i = 0; i < 200 && vanes.length < V.count; i++) {
        const p = g.some(rng);
        if (g.spare(p, 2) && vanes.every((q) => dist(q, p) >= gap) && g.wall(p)) vanes.push(p);
      }
      for (let i = 0, n = 0; i < 300 && n < V.cracks; i++) {
        const flat = rng.chance(0.5);
        const len = rng.int(2, 4);
        const crack = box(g.some(rng), flat ? len : 1, flat ? 1 : len);
        if (crack.every((c) => g.spare(c, 2)) && g.dig(crack)) n++;
      }
      for (let i = 0, n = 0; i < 200 && n < V.crates; i++) {
        const p = g.some(rng);
        if (g.spare(p, 2) && g.crate(p)) n++;
      }
      return { vanes, plates };
    },
    lowland(g, rng, fx, brood) {
      const caps = [];
      const cap = (p) => { g.grab([p]); caps.push({ ...p, up: 0 }); };
      const pair = (a, b) => {
        if (!g.spare(a, 2) || !g.spare(b, 2) || caps.length + 2 > C.count) return false;
        cap(a);
        cap(b);
        return true;
      };
      // две пары на дороге от куста к выходу, цепочкой к нему
      for (const part of [0.2, 0.55]) {
        const way = [Math.sign(Math.round((g.z.entry.x - g.bush.x) / 4)), Math.sign(Math.round((g.z.entry.y - g.bush.y) / 4))];
        const mid = { x: Math.round(g.bush.x + (g.z.entry.x - g.bush.x) * part), y: Math.round(g.bush.y + (g.z.entry.y - g.bush.y) * part) };
        const spots = box(add(mid, -2, -2), 5, 5).sort((p, q) => dist(p, mid) - dist(q, mid));
        if (way[0] || way[1]) spots.some((p) => pair(p, add(p, way[0], way[1], C.len)));
      }
      for (let i = 0; i < 500 && caps.length < C.count; i++) {
        const a = g.some(rng);
        const [dx, dy] = rng.pick(DIRS8);
        pair(a, add(a, dx, dy, C.len));
      }
      for (let i = 0, n = 0; i < 300 && n < C.pits; i++) { // ямы — там, куда добрасывает шляпка
        const c = rng.pick(caps.length ? caps : [g.some(rng)]);
        const [dx, dy] = rng.pick(DIRS8);
        const pit = box(add(c, dx, dy, C.len), rng.int(1, 2), rng.int(1, 2));
        if (pit.every((q) => g.spare(q, 1) && caps.every((k) => dist(k, q) >= 2)) && g.dig(pit)) n++;
      }
      for (const gap of [5, 3]) for (let i = 0; i < 200 && brood.length < P.count; i++) {
        const p = g.some(rng);
        if (g.spare(p, 2) && dist(p, g.z.entry) >= 6 && brood.every((q) => dist(p, q) >= gap)) brood.push(p);
      }
      return { caps };
    },
  };

  /* Копия эффектов в уже скопированном state.camp; в старых сохранениях их нет. */
  function clone(camp) {
    const { fx } = camp;
    if (!fx) return camp;
    const copy = (list) => list.map((q) => ({ ...q }));
    const { meadow, cliffs, lowland } = fx;
    camp.fx = {
      ...fx, wind: { ...fx.wind }, hits: fx.hits && { turn: fx.hits.turn, list: fx.hits.list.slice() },
      ...(meadow ? { meadow: { ...meadow, toads: copy(meadow.toads), mounds: copy(meadow.mounds), fly: copy(meadow.fly) } } : {}),
      ...(cliffs ? { cliffs: { ...cliffs, plates: copy(cliffs.plates) } } : {}),
      ...(lowland ? { lowland: { ...lowland, caps: copy(lowland.caps) } } : {}),
    };
    return camp;
  }

  return { NAMES, ACTIONS, init, clone, index, wake, before, after, acted, turn, strike, push, bump, riding, shield, hit, entered, heroIn, headwind, tailwind, options, marks, status, idle, props, chanceOf };
});
