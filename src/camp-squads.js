/* Налёт отрядами (docs/next-level.md, «Налёт отрядами»): состав волны, дороги отрядов, ожидание у опушки, места стрелков.
 * Части налёта, которые не касаются отрядов, — в camp.js: он и создаёт модуль. Числа — Rules.CAMP.raid.
 * Браузер: глобал CampSquads (после ai, до camp). Node: require('./camp-squads.js').
 *
 * muster(wave, zones, seen, pick) → [{ role, foes: [вид], zone, other }] — состав волны, чистая функция: wave — запись Rules.CAMP.raid.waves,
 *   zones — id локаций за тропами, seen — где герой был, pick(список) — жребий. Гости (wave.guests) приходят из непосещённой локации вместо крыс, своими
 *   отрядами; а если герой был везде — их мало. zone — откуда отряд гостей, у прочих null.
 * plan(w) кладёт в camp.raid.squads отряды [{ id, role, side, gate, zone, n, foes, x, y, door, hold, delay }]: gate — ворота: сторона из map.gates, а у гостей
 *   номер выхода из map.exits, их тропы; side — с какой стороны котелка ударит, x, y — место на его дороге, откуда ждать; door — вход в лагерь, к которому идёт обход, у прочих null; hold — в скольких шагах
 *   от котелка ждут остальных; delay — через сколько ходов после начала налёта выходят из ворот. tell(squads) — то же для событий.
 * Поля налёта: since — ход начала; go — ждать больше некого; waited — сколько ходов ждали.
 * Поля врага: band — номер отряда; inside — обход дошёл до входа; spot — место стрелка; blind — ходов без цели; volley — выстрелов с места;
 *   march — ходов до места; push — стрелок наступает.
 *
 * СЛЕДОПЫТЫ. Герой ушёл из локации в лагерь, а за ним гнались (Rules.CAMP.raid.trackers): chasers(w) — кто именно, пока он ещё там; places.js убирает их из локации, а
 *   join(w, from, list) — уже в лагере — кладёт в raid.trackers [{ from, at, foe }]: foe — сам враг, каким был, at — ход ухода. Нигде больше их нет. Идёт налёт — сразу
 *   в очередь. Отряд: role flank, track: true, zone — откуда, ворота — устье их тропы; сверх состава волны, всегда последним в списке. at — в какой ход войдёт (опоздавшие к
 *   началу), blocked — сколько ходов герой не даёт войти: ближе away.calm клеток не выходят, а не отойдёт — выйдут соседней тропой. У врага — tracker: true.
 *   launch(w) — волна началась: очередь из отрядов, ждавшие выходят. arrive(w, q, p) — следопыт входит со своими ранами, что не успели затянуться.
 *   Событие trackers { n, from, late } — сразу после place и away; late — налёт уже идёт.
 *
 * ДОРОГА у отряда общая: поле шагов считается раз за ход (w.roads), враг только спускается по нему. Дорога к котелку: в обход союзников; если
 *   нельзя — сквозь них; отрезал огонь — ждут, пока догорит; иначе нельзя никак — через преграды, их ломают. Обход идёт мимо лагеря к door; закрыт этот вход — к другому. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'));
  else root.CampSquads = factory(root.MapGen, root.Rules, root.AI);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI) {
  'use strict';

  const { dist, around, cell, point } = AI;
  const C = R.CAMP.raid;
  const ORDER = ['flank', 'wedge', 'archers', 'crawlers']; // в каком порядке выходят из ворот
  /* В какой отряд идёт гость. */
  const ROLE = { raider: 'flank', hookman: 'flank', wolf: 'flank', angler: 'flank', tree_mimic: 'flank', skeleton_archer: 'archers', shaman: 'archers', slime: 'crawlers', larva: 'crawlers' };
  const SHOOTERS = new Set(['skeleton_archer', 'shaman']);
  const BREAKS = new Set(['crate', 'urn', 'oil_barrel', 'brazier', 'table', 'bookshelf', 'cage', 'column', 'column_broken']);
  const WAIT_AT = 3; // за сколько шагов до входа в лагерь ждёт обход

  function muster(wave, zones, seen, pick) {
    const squads = wave.squads.map((q) => ({ role: q.role, foes: q.foes.slice(), zone: null, other: !!q.other }));
    const known = zones.filter((id) => C.guests[id]);
    const wild = known.filter((id) => !seen.includes(id));
    if (!wave.guests || !known.length) return squads;
    const zone = pick(wild.length ? wild : known);
    const rats = (q) => q.foes.filter((t) => t === 'rats').length;
    for (let i = 0; i < (wild.length ? wave.guests.wild : wave.guests.tame); i++) {
      const type = C.guests[zone][i % C.guests[zone].length];
      const role = ROLE[type] || 'wedge';
      const many = wave.guests.rats;
      const own = squads.find((q) => q.role === role && !q.zone);
      const from = own && rats(own) >= 2 * many ? own : squads.slice().sort((a, b) => rats(b) - rats(a))[0]; // из своего отряда, а мало в нём крыс — где их больше
      if (rats(from) < many) break;
      for (let k = 0; k < many; k++) from.foes.splice(from.foes.lastIndexOf('rats'), 1);
      let to = squads.find((q) => q.role === role && q.zone);
      if (!to) squads.push(to = { role, foes: [], zone, other: false });
      if (type === 'recruit') to.foes.unshift(type); else to.foes.push(type); // новобранец бежит первым
    }
    return squads.filter((q) => q.foes.length).sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role));
  }

  /* Клетки ворот key: сторона или номер выхода. */
  function mouths(map, key) {
    const own = map.gates.filter((g) => g.side === key);
    return own.length ? own : (map.exits || []).filter((q) => q.id === key);
  }

  function create({ victims, assault, march, toFire, standing, mend }) {
    const { kit } = AI;

    // ---------- дороги ----------

    const plain = (w) => (c) => w.tiles[c] === M.FLOOR && !w.solid(c) && !w.isTrap(c) && !w.fire[c] && !w.infected[c];
    function road(w, key, build) {
      const all = w.roads || (w.roads = new Map());
      if (!all.has(key)) all.set(key, build());
      return all.get(key);
    }
    const breakable = (w, c) => !!w.obj[c] && BREAKS.has(w.obj[c].type);
    const PASS = [
      (w) => { const ok = plain(w); return (c) => ok(c) && !(w.who[c] && w.who[c].camp); },
      plain,
      (w) => (c) => w.tiles[c] === M.FLOOR && !w.solid(c) && !w.isTrap(c), // огонь догорит: подождут
      (w) => (c) => w.tiles[c] === M.FLOOR && (!w.solid(c) || breakable(w, c)) && !w.isTrap(c),
    ];
    /* Дорога к котелку от клетки c: { f, raze } — raze: на ней ломают; null — нет никакой. */
    function potRoad(w, c) {
      for (let k = 0; k < PASS.length; k++) {
        const f = road(w, 'pot' + k, () => AI.field([cell(w.s.camp.pot)], PASS[k](w), w));
        if (f[c] >= 0) return { f, raze: k === PASS.length - 1 };
      }
      return null;
    }
    const campZone = (w) => (w.s.map.zones || []).find((z) => z.id === 'camp');
    const within = (z, p) => p.x >= z.x && p.y >= z.y && p.x < z.x + z.w && p.y < z.y + z.h;
    /* Мимо лагеря. */
    const outside = (w) => { const ok = plain(w); const z = campZone(w); return (c) => ok(c) && !within(z, point(c)); };
    /* Входы в лагерь: клетки сразу за его краем, соседние — один вход; из каждого берётся середина. */
    function doors(w) {
      const z = campZone(w);
      if (!z) return [];
      const ok = plain(w);
      const left = new Set();
      for (let y = z.y - 1; y <= z.y + z.h; y++) {
        for (let x = z.x - 1; x <= z.x + z.w; x++) {
          if (!M.inside(x, y, w.s.map) || within(z, { x, y })) continue;
          const c = cell({ x, y });
          if (ok(c) && around(w, c).some((n) => ok(n) && within(z, point(n)))) left.add(c);
        }
      }
      const out = [];
      for (const c of left) { // Set обходит и то, что из него ещё не убрали
        const own = [c];
        left.delete(c);
        for (const q of own) for (const n of left) if (dist(point(n), point(q)) === 1) { own.push(n); left.delete(n); }
        const mid = { x: own.reduce((s, q) => s + point(q).x, 0) / own.length, y: own.reduce((s, q) => s + point(q).y, 0) / own.length };
        const off = (q) => Math.hypot(point(q).x - mid.x, point(q).y - mid.y);
        out.push(point(own.sort((a, b) => off(a) - off(b) || a - b)[0]));
      }
      return out;
    }
    /* Поле обхода; вход закрыт — выбирает другой, никакого нет — door: null, дальше прямо. */
    function detour(w, sq) {
      return road(w, 'door' + sq.id, () => {
        const own = members(w, sq).filter((e) => !e.inside).map(cell);
        const to = (d) => AI.field([cell(d)], outside(w), w);
        const reach = (f) => own.some((c) => f[c] >= 0);
        const now = to(sq.door);
        if (!own.length || reach(now)) return now;
        const ways = doors(w).map((d) => ({ d, f: to(d) })).filter((q) => reach(q.f));
        const near = (q) => Math.min(...own.map((c) => q.f[c]).filter((n) => n >= 0));
        const best = ways.sort((a, b) => near(a) - near(b))[0];
        sq.door = best ? best.d : null;
        return best ? best.f : null;
      });
    }

    // ---------- замысел волны ----------

    const sideOf = (a, b) => (Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? (b.x > a.x ? 'e' : 'w') : b.y > a.y ? 's' : 'n');
    /* Клетка на дороге от door в n шагах назад, к воротам: f — шаги от ворот. */
    function back(w, f, door, n) {
      let c = cell(door);
      for (; n > 0 && f[c] > 0; n--) c = around(w, c).filter((q) => f[q] >= 0).sort((a, b) => f[a] - f[b] || a - b)[0];
      return point(c);
    }
    /* Чем станет отряд на этой карте: (отряд, номер) → запись raid.squads. */
    function scheme(w) {
      const { camp, map } = w.s;
      const { raid, pot } = camp;
      const inner = AI.field([cell(pot)], plain(w), w);
      const spare = map.gates.map((g) => g.side).find((s) => s !== raid.side) || raid.side;
      const all = doors(w);
      const routes = {};
      const route = (gate) => routes[gate] || (routes[gate] = (() => {
        const at = mouths(map, gate);
        const f = all.length ? AI.field(at.map(cell), outside(w), w) : null;
        const ways = all.filter((d) => f[cell(d)] >= 0).map((d) => ({ d, n: f[cell(d)] })).sort((a, b) => a.n - b.n);
        return { at: at[0], f, near: ways[0], far: ways.slice(1).find((q) => dist(q.d, ways[0].d) > 4) };
      })());
      return (q, id) => {
        const gate = q.zone ? map.exits.find((e) => e.to === q.zone).id : q.other ? spare : raid.side;
        const r = route(gate);
        const way = q.role === 'flank' && r.far ? r.far : r.near;
        const mark = way ? back(w, r.f, way.d, C.mark) : r.at;
        return {
          id, role: q.role, zone: q.zone, gate, side: way && (q.zone || way === r.far) ? sideOf(pot, way.d) : gate, n: q.foes.length, foes: q.foes, x: mark.x, y: mark.y,
          door: way && way === r.far ? way.d : null, hold: way ? inner[cell(way.d)] + WAIT_AT : 0, delay: 0, way: way ? way.n : 0,
        };
      };
    }
    function plan(w) {
      const { camp, map } = w.s;
      const { raid } = camp;
      const zones = (map.exits || []).map((q) => q.to);
      const list = muster(C.waves[raid.n - (raid.active ? 1 : 0)] || R.CAMP.final.wave, zones, camp.seen, (all) => w.pick(all));
      raid.squads = list.map(scheme(w));
      trail(w);
    }
    /* Отряды следопытов — заново, по тем, кто ждёт; потом сроки всем. */
    function trail(w) {
      const { raid } = w.s.camp;
      raid.squads = raid.squads.filter((q) => !q.track);
      const from = [...new Set(waiting(raid).map((q) => q.from))];
      const shape = from.length ? scheme(w) : null;
      for (const zone of from) raid.squads.push(pack(shape, raid.squads.length, zone, waiting(raid).filter((q) => q.from === zone)));
      const flank = raid.squads.find((q) => q.door);
      if (flank) for (const q of raid.squads) if (q !== flank) q.delay = Math.min(C.lead, Math.max(0, flank.way - q.way - 1));
    }
    const pack = (shape, id, zone, list) => ({ ...shape({ role: 'flank', foes: list.map((q) => q.foe.type), zone }, id), track: true });
    const tell = (squads) => (squads || []).map(({ role, side, zone, n, x, y, track }) => ({ role, side, zone, n, x, y, ...(track ? { track } : {}) }));
    /* Кто войдёт: очередь { type, band }, у следопыта ещё foe и at. */
    function launch(w) {
      const { raid } = w.s.camp;
      raid.coming = raid.squads.flatMap((q) => (q.track ? waiting(raid).filter((t) => t.from === q.zone).map((t) => ticket(t, q.id)) : q.foes.map((type) => ({ type, band: q.id }))));
      raid.trackers = [];
    }

    // ---------- следопыты ----------

    const waiting = (raid) => raid.trackers || []; // в старых сохранениях их нет
    const ticket = ({ foe, at }, band) => ({ type: foe.type, band, foe, at });
    function chasers(w) {
      const { hero, enemies, camp: { raid }, places } = w.s;
      const camp = (places && places.camp) || { enemies: [] };
      const room = C.trackers.most - waiting(raid).length - raid.coming.filter((q) => q.foe).length - camp.enemies.filter((e) => e.tracker).length;
      return enemies.filter((e) => C.trackers.types.includes(e.type) && e.mode === 'chase' && e.hp > 0)
        .sort((a, b) => dist(a, hero) - dist(b, hero) || a.id - b.id).slice(0, Math.max(0, room));
    }
    function join(w, from, list) {
      const { turn, camp: { raid } } = w.s;
      const fresh = list.map((foe) => ({ from, at: turn, foe }));
      const late = raid.active && (raid.coming.length > 0 || w.s.enemies.some((e) => e.raid !== undefined)); // перебили без героя — ждать следующей
      if (late) {
        raid.squads = raid.squads || [];
        const squad = { ...pack(scheme(w), raid.squads.length, from, fresh), at: turn + w.int(...C.trackers.after) };
        raid.squads.push(squad);
        raid.coming.push(...fresh.map((q) => ticket(q, squad.id)));
      } else {
        raid.trackers = [...waiting(raid), ...fresh];
        if (raid.active) { /* налёт кончится в этот же ход */ } else if (raid.squads) trail(w);
        else if (raid.inTurns <= C.warn) plan(w); // предупредили без героя: теперь ему видны и стрелки
      }
      w.emit({ kind: 'trackers', n: list.length, from, late });
    }
    function arrive(w, { foe, at }, p) {
      const e = { ...foe, x: p.x, y: p.y, home: { x: p.x, y: p.y }, hp: mend(foe, w.s.turn - at), mode: 'chase', base: 'patrol', tracker: true };
      w.s.enemies.push(e);
      w.who[cell(e)] = e;
      w.emit({ kind: 'spawn', who: e.id, type: e.type, x: e.x, y: e.y, cause: 'raid' });
      return e;
    }

    // ---------- ход отряда ----------

    const bandOf = (w, e) => { const { squads } = w.s.camp.raid; return (squads && e.raid !== undefined && squads[e.band]) || null; };
    const members = (w, sq) => w.s.enemies.filter((e) => e.raid !== undefined && e.band === sq.id && e.hp > 0);
    const alive = (w, sq) => w.s.camp.raid.coming.some((q) => q.band === sq.id) || members(w, sq).length > 0;
    const due = (w, sq) => { const { raid } = w.s.camp; if (sq && sq.at !== undefined) return w.s.turn >= sq.at; return !sq || raid.go || w.s.turn - raid.since >= sq.delay; };
    /* Раз за ход, до врагов: не пора ли всем вперёд. */
    function pace(w) {
      const { raid } = w.s.camp;
      if (!raid.active || !raid.squads || raid.go) return;
      const packs = raid.squads.filter((q) => (q.role === 'flank' ? q.door : q.role === 'wedge') && alive(w, q));
      const there = (q) => members(w, q).filter((e) => {
        if (e.inside) return true;
        if (!q.door) { const r = potRoad(w, cell(e)); return !!r && r.f[cell(e)] <= q.hold + 1; }
        const f = detour(w, q);
        return !f || (f[cell(e)] >= 0 && f[cell(e)] <= WAIT_AT + 1);
      });
      const ready = packs.map((q) => ({ q, list: there(q) })).filter(({ q, list }) => list.length && (!q.door || list.length * 2 >= members(w, q).length)).map((r) => r.list); // обход — хотя бы половиной
      const hit = ready.some((list) => list.some((e) => e.hp < e.maxHp)); // по ожидающим уже бьют
      if (packs.length < 2 || !packs.some((q) => q.door) || ready.length === packs.length || hit) raid.go = true;
      else if (ready.length && ++raid.waited > C.wait) raid.go = true;
    }
    const lying = (w, c) => !!w.who[c] && w.s.camp.allies.some((a) => a.down && a.id === w.who[c].ally);
    /* Шаг вниз по полю f к цели goal. raze — преграду на дороге ломает. true — ход занят. */
    function down(w, e, f, goal, raze) {
      const here = cell(e);
      const land = AI.terrain(w, e);
      const larva = (c) => w.who[c].type === 'larva' && !AI.MITES.has(e.type);
      const free = (c) => land(c) && (!w.who[c] || larva(c)) && !kit.blast(w, e, c) && !AI.seals(w, c);
      const off = (c) => { const p = point(c); return (p.x - goal.x) ** 2 + (p.y - goal.y) ** 2; };
      const beside = around(w, here).filter((c) => f[c] >= 0 && f[c] <= f[here]).sort((a, b) => f[a] - f[b] || off(a) - off(b) || a - b);
      const lower = (c, of) => f[c] >= 0 && f[c] < f[of];
      const to = beside.find((c) => lower(c, here) && free(c));
      if (to !== undefined) return w.moveEnemy(e, point(to));
      const wall = raze ? beside.find((c) => lower(c, here) && w.solid(c) && breakable(w, c)) : undefined;
      if (wall !== undefined) return smash(w, e, w.obj[wall]);
      // Впереди свои: вбок, если оттуда есть куда дальше.
      const aside = beside.find((c) => f[c] === f[here] && !w.who[c] && free(c) && around(w, c).some((n) => lower(n, c) && land(n) && !w.who[n]));
      if (aside !== undefined) return w.moveEnemy(e, point(aside));
      // В проходе лежит сбитый стражник: через него перешагивают, иначе он запер бы вход до следующего чая.
      const over = beside.filter((c) => lower(c, here) && land(c) && lying(w, c))
        .flatMap((c) => around(w, c).filter((n) => lower(n, c) && land(n) && !w.who[n] && !kit.blast(w, e, n)))[0];
      if (over !== undefined) return w.moveEnemy(e, point(over));
      // На дороге чужой, из зоны: он может спать или стоять замерев. Протискивается мимо, иначе налёт встал бы навсегда.
      const alien = (q) => !!q && q.id !== undefined && q.raid === undefined && !q.camp && q !== w.s.hero && !q.telegraph && !q.disguised;
      const past = e.stuck >= 2 ? beside.find((c) => lower(c, here) && land(c) && alien(w.who[c])) : undefined;
      if (past === undefined) return false;
      w.swapFoes(e, w.who[past]);
      return true;
    }
    function smash(w, e, o) {
      if (AI.MITES.has(e.type)) return false;
      w.roads = null;
      const p = { x: o.x, y: o.y };
      if (o.type === 'oil_barrel') { w.removeObject(o); w.spill(o, p, false, false, e.type); }
      else if (o.type === 'crate' || o.type === 'urn') w.smashObject(o, false);
      else if (o.type === 'brazier') w.tipBrazier(o, Math.sign(o.x - e.x), Math.sign(o.y - e.y), e);
      else {
        const what = o.type;
        w.changeObject(o, 'rubble');
        w.emit({ kind: 'break', ...p, what });
      }
      w.fov = null;
      return true;
    }
    /* Дорогой отряда к котелку. true — сдвинулся, ломает или ждёт своих; false — не пройти. */
    function follow(w, e, sq) {
      const { raid, pot } = w.s.camp;
      const here = cell(e);
      if (sq.door && !e.inside) {
        const f = detour(w, sq);
        if (!f || f[here] < 0) e.inside = true; // отбился от своих: прямо
        else if (f[here] > (raid.go ? 1 : WAIT_AT)) return down(w, e, f, sq.door, false) || squeeze(w, e, cell(sq.door));
        else if (!raid.go) return true;
        else e.inside = true;
      }
      const r = potRoad(w, here);
      if (!r) return false;
      if (!raid.go && !sq.door && r.f[here] <= sq.hold + (sq.role === 'wedge' ? 0 : 2)) return true;
      return down(w, e, r.f, pot, r.raze) || squeeze(w, e, cell(pot));
    }
    /* Стоят на дороге: поискать, где их обойти. Поиск дорог, поэтому не всем сразу. */
    function squeeze(w, e, goal) {
      if (e.stuck < 2 || (w.squeezed || 0) >= C.squeeze) return false;
      w.squeezed = (w.squeezed || 0) + 1;
      return kit.moveToward(w, e, [goal]);
    }
    const open = (w, e) => potRoad(w, cell(e)) !== null;
    /* Скольких из отряда уже отвлекли герой и жаровни, не считая e. */
    const strayed = (w, e, sq) => members(w, sq).filter((a) => a !== e && (a.prey === 'hero' || a.warm || (w.lured && w.lured.has(a.id)))).length;

    // ---------- стрелки ----------

    const wedgeGone = (w) => !w.s.camp.raid.squads.some((q) => q.role === 'wedge' && alive(w, q));
    /* Место в nest шагах от цели с прямым видом на неё, врозь с другими стрелками; away — от кого подальше. null — нет. */
    function pickSpot(w, e, marks, away = null) {
      const ok = plain(w);
      const f = AI.field([cell(e)], (c) => ok(c) && !w.who[c], w, -1, C.nest.seek);
      const taken = w.s.enemies.filter((a) => a !== e && a.spot).map((a) => a.spot);
      let best = null;
      for (let c = 0; c < f.length; c++) {
        if (f[c] < 0 || (best && f[c] >= best.d)) continue;
        const p = point(c);
        if (taken.some((q) => dist(q, p) < 2) || (away && dist(p, away) <= 3)) continue;
        if (marks.some((m) => dist(p, m) >= C.nest.from && dist(p, m) <= C.nest.to && w.clear(p, m))) best = { p, d: f[c] };
      }
      return best && best.p;
    }
    /* По кому стреляют: стража и герой, если он у лагеря. */
    const targets = (w) => { const { hero, camp } = w.s; return [...standing(w), ...(dist(hero, camp.pot) <= C.nest.to + 2 && !(hero.unseen > 0) ? [hero] : [])]; };
    function shot(w, e, q) {
      e.blind = 0;
      e.volley = (e.volley || 0) + 1;
      if (e.volley >= C.volley) e.push = true;
      e.prey = q.who;
      if (q.who === 'hero') { e.shifted = true; return false; } // дальше — обычный лучник, но с места за щитом не сходит
      e.sniped = e.hurt = false;
      assault(w, e, q.p);
      return true;
    }
    /* Ход стрелка: true — ход потрачен, false — стреляет в героя обычным приёмом. */
    function shoot(w, e, sq) {
      const [q] = victims(w, e);
      e.prey = null;
      if (wedgeGone(w)) e.push = true;
      if (e.push) {
        e.spot = null;
        if (q && q.d <= C.nest.push) return shot(w, e, q);
        if (!toFire(w, e)) march(w, e, sq);
        return true;
      }
      if (q && q.d <= 2 && !e.retreated) { // подошли: на другое место
        const to = pickSpot(w, e, [w.s.camp.pot, ...targets(w)], q.p);
        if (to && kit.moveToward(w, e, [cell(to)], (c) => dist(point(c), q.p) >= q.d)) {
          Object.assign(e, { spot: to, march: 0, retreated: true });
          return true;
        }
      }
      if (q && q.d <= 2) { const out = shot(w, e, q); if (out) e.retreated = false; return out; }
      e.retreated = false;
      if (!e.spot) {
        const r = potRoad(w, cell(e));
        if (toFire(w, e)) return true;
        if (!r || !w.s.camp.raid.go || r.f[cell(e)] > C.nest.near || !settle(w, e, [w.s.camp.pot, ...standing(w).map((a) => a.post)])) {
          if (r && w.s.camp.raid.go && r.f[cell(e)] <= C.nest.to) e.push = true; // уже у котелка, а места нет
          march(w, e, sq);
          return true;
        }
      }
      if (dist(e, e.spot) > 0) {
        if (q && q.d < C.nest.from) return shot(w, e, q);
        e.march = (e.march || 0) + 1;
        if (e.march > C.nest.seek || !kit.moveToward(w, e, [cell(e.spot)])) { e.spot = null; blink(e); }
        return true;
      }
      if (q) return shot(w, e, q);
      if (!blink(e)) settle(w, e, targets(w));
      return true;
    }
    /* Ход без цели; true — терпение кончилось. */
    function blink(e) {
      e.blind = (e.blind || 0) + 1;
      if (e.blind >= C.blind) e.push = true;
      return !!e.push;
    }
    function settle(w, e, marks) {
      const spot = marks.length ? pickSpot(w, e, marks) : null;
      if (spot) Object.assign(e, { spot, march: 0 });
      return !!spot;
    }
    const shoots = (e, sq) => sq.role === 'archers' && SHOOTERS.has(e.type);

    return { plan, tell, launch, chasers, join, arrive, bandOf, due, pace, follow, open, strayed, shoot, shoots, doors, mouths };
  }

  return { ORDER, muster, create };
});
