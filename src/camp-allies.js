/* Марта и Осип (docs/camp-allies.md): награда за две волны подряд, ход лучницы и мага, каменная гряда. Числа — Rules.CAMP.guards и aid.
 * Модуль создаёт camp.js, остальное о страже (урон, посты, чай, зрение) — там, общее для всех. Размеров и формы карты не знает.
 * Браузер: глобал CampAllies (после ai и camp-items, до camp). Node: require('./camp-allies.js').
 *
 * state.camp.aid { tea, guards, teas, came } — tea: к этой волне чай уже поспел (весь счёт — teaDone: чай на огне тоже засчитан); guards, teas — сколько волн подряд выполнено условие; came [id] — кто пришёл.
 * state.camp.ridges [{ id, gap, cells, up, at, falls }] — гряды: gap — проход, cells — где камни; up: false — пока отметка; falls — ход, в который осыпется.
 *   castAt, castNext — ход последней постановки и с какого хода можно думать о новой. Сами камни — предметы карты stone_ridge с полем ridge (id гряды)
 *   и crack (треснул): проходимость, толчки, бочки и взгляд решают общие правила. У союзника: cd — ходов до свистка, off — пост, от которого отступила Марта.
 *   У громилы crush { x, y, at } — камень, на который он замахнулся.
 *
 * ГРЯДА. Ищется прямая линия поперёк дороги отряда от стены до стены: ближе всех к посту reach, от котелка не ближе pot, камней поменьше. Годится, если в
 *   обход неё нет дороги короче лишних detour шагов, а каждая клетка карты осталась достижима. Стоит на линии чей-то пост — проход там; иначе — где идёт дорога.
 *   Поиск — только в ход постановки. Отметка → через ход камни (кто стоит на клетке — на неё не встанет) → конец волны, либо через fall ходов после того,
 *   как Осипа сбили. Отряд не идёт через проход (или пост увели) — новая: вторая сразу после second ходов, вместо ненужной — не раньше move.
 * Чай: попадание и защита — как у всех; жгучий поджигает стрелы Марты; с мятой Осип свистит на ход чаще.
 *
 * ЧЬЕЙ ВОЛНЕ ЧАЙ. Той, к которой поставлен: pot.brewing.wave — её номер (wave(camp): идущая, а в затишье — следующая). Поставил — засчитано сразу; опрокинули, пока варился, —
 *   уже нет; поспел — засчитан насовсем. Доварился после конца своей волны — остаётся ей. Без номера (старое сохранение) — нынешней.
 * progress(camp) → [{ id: 'tea'|'guards', ok, run }] — что выполнено к этой волне и сколько волн подряд до неё; null — оба уже пришли.
 *
 * СОБЫТИЯ: wave_help { n, marks: [{ id: 'guards'|'tea', ok, run }], came, next: 'one'|'two'|null } — сразу после wave_result, пока есть кого ждать; run — волн
 *   подряд, next — сколько ещё таких волн до подмоги; ally_come { id, type, x, y, post }; ally_shot { id, target, from, to }; ally_push { id, target, to };
 *   ridge_mark, ridge_rise { id, cells, gap }; ridge_shake { id, left } — Осипа сбили; ridge_fall { id, cells, why: 'end'|'down'|'move' };
 *   ridge_crack { who, x, y } — следующим ходом громила разобьёт (обычное break, what: 'stone_ridge'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./rules.js'), require('./ai.js'), require('./camp-items.js'));
  else root.CampAllies = factory(root.Content, root.MapGen, root.Rules, root.AI, root.CampItems);
})(typeof self !== 'undefined' ? self : this, function (Content, M, R, AI, CampItems) {
  'use strict';

  const { dist, near, around, cell, point } = AI;
  const C = R.CAMP;
  const G = C.guards;
  const RIDGE = G.osip.ridge;
  const STONE = 'stone_ridge';
  const xy = (p) => ({ x: p.x, y: p.y });
  const NAMES = { marta: 'Марта', osip: 'Осип' };
  const ROSTER = Object.keys(NAMES);
  const LINES = [[1, 0], [0, 1], [1, 1], [1, -1]];

  const fresh = () => ({ aid: { tea: false, guards: 0, teas: 0, came: [] }, ridges: [], castAt: null, castNext: 0 });
  const wave = ({ raid }) => raid.n + (raid.active ? 0 : 1);
  function teaDone(camp, n = wave(camp)) {
    const { brewing } = camp.pot;
    return camp.aid.tea || (!!brewing && (brewing.wave === undefined || brewing.wave === n));
  }
  function progress(camp) {
    const c = camp.aid ? camp : { ...camp, ...clone(camp) };
    if (ROSTER.every((id) => c.aid.came.includes(id))) return null;
    return [{ id: 'tea', ok: teaDone(c), run: c.aid.teas }, { id: 'guards', ok: !c.round || c.round.guards, run: c.aid.guards }];
  }
  function clone(c) {
    const last = (c.results || []).slice(-1)[0]; // в старых сохранениях волны подряд не считали
    const held = !!last && last.marks.some((m) => m.id === 'guards' && m.ok);
    return {
      aid: c.aid ? { ...c.aid, came: c.aid.came.slice() } : { ...fresh().aid, tea: !!(c.pot && c.pot.ready), guards: held ? 1 : 0 },
      ridges: (c.ridges || []).map((r) => ({ ...r })), castAt: c.castAt === undefined ? null : c.castAt, castNext: c.castNext || 0,
    };
  }

  function create({ put, step, flee, land, choose, guards, teaOf, say }) {

    // ---------- награда ----------

    /* Чай поспел; to — номер волны, к которой его ставили. */
    function brewed(w, to = wave(w.s.camp)) {
      if (to === wave(w.s.camp)) w.s.camp.aid.tea = true;
    }
    /* Волна отбита: guardsOk — никого из стражи не сбили. */
    function tally(w, guardsOk) {
      const { camp, seed } = w.s;
      const { aid, raid: { n } } = camp;
      const teaOk = teaDone(camp, n);
      if (camp.pot.brewing) camp.pot.brewing.wave = n; // ещё на огне: этой волне уже засчитан, следующей — нет
      Object.assign(aid, { tea: false, guards: guardsOk ? aid.guards + 1 : 0, teas: teaOk ? aid.teas + 1 : 0 });
      const left = ROSTER.filter((id) => !aid.came.includes(id));
      if (!left.length) return;
      const came = aid.guards > 1 || aid.teas > 1 ? left[left.length > 1 ? M.createRng(seed + '|allies').int(0, left.length - 1) : 0] : null;
      if (came) aid.came.push(came);
      const more = n < C.raid.waves.length && left.length > (came ? 1 : 0);
      w.emit({ kind: 'wave_help', n, marks: [{ id: 'guards', ok: guardsOk, run: aid.guards }, { id: 'tea', ok: teaOk, run: aid.teas }], came,
        next: !more ? null : aid.guards || aid.teas ? 'one' : 'two' });
    }
    /* Кто заслужен, но ещё не в лагере, выходит из леса к котелку; дальше до поста идёт сам. */
    function arrive(w) {
      const { camp, map } = w.s;
      for (const id of camp.aid.came) {
        if (camp.allies.some((a) => a.id === id)) continue;
        const zone = (map.zones || []).find((z) => z.id === 'camp');
        const inside = (p) => !zone || (p.x >= zone.x && p.y >= zone.y && p.x < zone.x + zone.w && p.y < zone.y + zone.h);
        const ok = land(w);
        const free = (c) => ok(c) && !w.who[c] && !(map.exits || []).some((q) => cell(q) === c);
        const f = AI.field([cell(camp.pot)], ok, w, -1, C.aid.from);
        const cells = [];
        for (let c = 0; c < f.length; c++) if (f[c] > 0 && free(c)) cells.push(c);
        const posts = camp.allies.map((a) => a.post);
        const open = (c) => around(w, c).filter(ok).length;
        const roomy = cells.filter((c) => f[c] >= C.aid.post[0] && f[c] <= C.aid.post[1] && inside(point(c)) && posts.every((p) => dist(p, point(c)) > 1))
          .sort((a, b) => (open(b) > 5) - (open(a) > 5) || f[b] - f[a] || a - b);
        const post = (id === 'osip' && lookout(w, roomy)) || (roomy.length ? point(roomy[0]) : cells.length ? point(cells[0]) : w.freeNear(camp.pot));
        if (!post) continue; // ступить некуда: придёт после следующей волны
        const from = cells.length ? point(cells.sort((a, b) => f[b] - f[a] || a - b)[0]) : post;
        const st = G[id];
        const a = { id, type: 'guard_' + id, ...xy(from), hp: st.hp, maxHp: st.hp, ac: st.ac, post: xy(post), down: false, face: 2, postAt: null, cd: 0 };
        camp.allies.push(a);
        w.index();
        w.fov = null;
        w.emit({ kind: 'ally_come', id, type: a.type, ...xy(a), post: xy(post) });
        say(w, id, 'come');
      }
    }
    /* Первый пост Осипа — откуда он достаёт до ближайшего налёта, а лучше и до других ворот. */
    function lookout(w, cells) {
      const sides = [...new Set(w.s.map.gates.map((g) => g.side))];
      let best = null;
      for (const c of cells.slice(0, C.aid.tries)) {
        const p = point(c);
        const score = sides.filter((side) => find(w, p, sideRoutes(w, side))).reduce((sum, side) => sum + (side === w.s.camp.raid.side ? sides.length : 1), 0);
        if (score && (!best || score > best.score)) best = { p, score };
        if (best && best.score === 2 * sides.length - 1) break;
      }
      return best && best.p;
    }

    // ---------- Марта ----------

    const canShoot = (w, a, e) => w.fair(e) && (e.raid !== undefined || e.mode === 'chase') && dist(a, e) <= G.marta.range && w.clear(a, e);
    const threatens = (w, e) => !!w.s.camp.pot.threat && w.s.camp.pot.threat.by === e.id;
    function mark(w, a) {
      return w.s.enemies.filter((e) => canShoot(w, a, e))
        .sort((p, q) => threatens(w, q) - threatens(w, p) || (q.hp < q.maxHp) - (p.hp < p.maxHp) || dist(p, a) - dist(q, a) || p.hp - q.hp || p.id - q.id)[0];
    }
    function shoot(w, a, e) {
      const st = G.marta;
      const tea = teaOf(w.s);
      a.face = AI.dirTo(a, e);
      w.emit({ kind: 'ally_shot', id: a.id, target: e.id, from: xy(a), to: xy(e) });
      const adv = (e.open ? 1 : 0) - (near(w, a, e) ? 1 : 0);
      const outcome = w.attackRoll(a.id, e.id, st.atk + (tea.hit || 0) + CampItems.lantern(w, e), w.armor(e, a), adv);
      if (outcome === 'miss') return;
      const [n, sides, plus] = st.dmg;
      w.hurtEnemy(e, w.dice('damage', a.id, e.id, [outcome === 'crit' ? n * 2 : n, sides, plus]), 'marta', a.id);
      if (tea.burn && e.hp > 0) w.hurtEnemy(e, w.dice('damage', a.id, e.id, tea.burn), 'fire', a.id);
    }
    function marta(w, a) {
      const { guard, arrows } = G.marta;
      const beside = () => w.s.enemies.filter((e) => w.fair(e) && near(w, e, a));
      const away = dist(a, a.post);
      const ordered = away > 0 && a.off !== cell(a.post); // сама не отступала: идёт на новый пост
      if (ordered && !beside().length && step(w, a, cell(a.post))) return;
      let shot = false;
      for (let k = 0; k < arrows && !w.s.over; k++) {
        const e = mark(w, a);
        if (!e) break;
        shot = true;
        shoot(w, a, e);
      }
      if (w.s.over) return;
      const foes = beside();
      if (foes.length) {
        const ok = land(w);
        const gap = (c) => Math.min(...foes.map((e) => dist(point(c), e)));
        const to = around(w, cell(a)).filter((c) => ok(c) && !w.who[c] && gap(c) > 1 && dist(point(c), a.post) <= guard)
          .sort((p, q) => gap(q) - gap(p) || dist(point(p), a.post) - dist(point(q), a.post) || p - q)[0];
        if (to !== undefined) { a.off = cell(a.post); put(w, a, point(to)); }
      } else if (!shot && away > 0) step(w, a, cell(a.post));
    }

    // ---------- Осип ----------

    /* Свистнул — ближнего врага отбросило на клетку. extra — вне очереди, по свистку героя: свой отдых не трогает; dry — только узнать, есть ли кого. */
    function whistle(w, a, extra = false, dry = false) {
      if (!extra && a.cd > 0) a.cd--;
      if (!extra && a.cd > 0) return false;
      const spots = (e) => around(w, cell(e)).map(point).filter((p) => dist(p, a) > 1 && w.canShove(p, e))
        .sort((p, q) => Math.hypot(q.x - a.x, q.y - a.y) - Math.hypot(p.x - a.x, p.y - a.y) || cell(p) - cell(q));
      const e = choose(w, a, w.s.enemies.filter((q) => w.fair(q) && near(w, q, a) && w.movable(q) && spots(q).length));
      if (!e || dry) return !!e;
      const [to] = spots(e);
      if (!extra) a.cd = G.osip.whistle - (teaOf(w.s).step ? 1 : 0);
      a.face = AI.dirTo(a, e);
      w.emit({ kind: 'ally_push', id: a.id, target: e.id, to });
      e.hurt = true;
      w.shoved(e, to);
      return true;
    }
    function osip(w, a) {
      if (whistle(w, a) || w.s.over || cast(w, a)) return;
      if (dist(a, a.post) > 0) step(w, a, cell(a.post));
    }
    /* Удар вне очереди (Свисток сержанта): true — было кого. dry — только проверить. */
    function encore(w, a, dry) {
      if (a.id === 'osip') return whistle(w, a, true, dry);
      const e = mark(w, a);
      if (e && !dry) shoot(w, a, e);
      return !!e;
    }
    /* Ход Марты или Осипа; false — это не они. */
    const TURNS = { marta, osip };
    function turn(w, a) {
      if (!TURNS[a.id]) return false;
      if (!a.down && !flee(w, a)) TURNS[a.id](w, a);
      return true;
    }

    // ---------- гряда: дороги ----------

    const own = (c, ridge) => ridge.cells.map(cell).includes(c);
    /* Посчитать fn так, будто камни на add стоят, а гряд drop нет. */
    function pretend(w, add, drop, fn) {
      const was = new Map();
      const set = (c, o) => { if (!was.has(c)) was.set(c, w.obj[c]); w.obj[c] = o; };
      for (const r of drop) for (const c of r.cells.map(cell)) if (w.obj[c] && w.obj[c].ridge === r.id) set(c, null);
      for (const c of add) if (!w.solid(c)) set(c, { type: STONE, blocks: true, opaque: false });
      try { return fn(); } finally { for (const [c, o] of was) w.obj[c] = o; }
    }
    const marked = (w, drop) => w.s.camp.ridges.filter((r) => !r.up && !drop.includes(r)).flatMap((r) => r.cells.map(cell));
    const floor = (w) => (c) => w.tiles[c] === M.FLOOR && !w.solid(c);
    const dry = (w) => { const ok = floor(w); return (c) => ok(c) && !w.isTrap(c) && !w.infected[c]; }; // огонь догорит
    const toPot = (w, until = -1, limit = Infinity) => AI.field([cell(w.s.camp.pot)], dry(w), w, until, limit);
    function descend(w, f, from) {
      const path = [from];
      for (let c = from; f[c] > 1;) {
        c = around(w, c).filter((n) => f[n] >= 0 && f[n] < f[c]).sort((a, b) => f[a] - f[b] || a - b)[0];
        path.push(c);
      }
      return path;
    }
    /* Откуда идут отряды: { starts: [клетки], lead } — lead: ближе стольких шагов к первому ставить поздно. */
    function squadRoutes(w) {
      const { raid } = w.s.camp;
      const gate = (side) => w.s.map.gates.filter((g) => g.side === side).slice(0, 1).map(cell);
      if (!raid.squads) {
        const foes = w.s.enemies.filter((e) => e.raid !== undefined && e.hp > 0).map(cell);
        return [foes.length ? { starts: foes, lead: 3 } : { starts: gate(raid.side), lead: 1 }];
      }
      return raid.squads.slice().sort((a, b) => !!a.door - !!b.door || a.id - b.id).map((q) => {
        const foes = w.s.enemies.filter((e) => e.raid !== undefined && e.band === q.id && e.hp > 0);
        const inside = foes.filter((e) => !q.door || e.inside);
        if (inside.length) return { starts: inside.map(cell), lead: 3 };
        if (!foes.length && raid.active && !raid.coming.some((e) => e.band === q.id)) return null;
        return { starts: q.door ? [cell(q.door)] : gate(q.gate), lead: 1 };
      }).filter(Boolean);
    }
    const sideRoutes = (w, side) => [{ starts: w.s.map.gates.filter((g) => g.side === side).slice(0, 1).map(cell), lead: 1 }];

    // ---------- гряда: место ----------

    function placeable(w, c) {
      const { camp, map } = w.s;
      const p = point(c);
      const o = w.obj[c];
      const on = (list) => (list || []).some((q) => dist(q, p) === 0);
      return w.tiles[c] === M.FLOOR && (!o || !!Content.OBJECTS[o.type].decor) && !w.infected[c] && !on(map.exits) && !on(map.gates) && !on(camp.bushes);
    }
    /* Линия через клетку g от стены до стены: { cells, gap } или null. */
    function line(w, g, [dx, dy], post) {
      const { camp } = w.s;
      const cells = [];
      const across = (p) => {
        if (!M.inside(p.x, p.y) || w.tiles[cell(p)] !== M.FLOOR) return 'end';
        if (w.solid(cell(p))) return 'skip'; // дерево, ящик, палатка: камень тут не нужен
        if (!placeable(w, cell(p)) || dist(p, post) > RIDGE.reach || dist(p, camp.pot) < RIDGE.pot || cells.length > RIDGE.stones) return 'no';
        cells.push(p);
        return 'go';
      };
      if (across(g) !== 'go') return null;
      for (const k of [1, -1]) {
        for (let i = 1; ; i++) {
          const out = across({ x: g.x + dx * k * i, y: g.y + dy * k * i });
          if (out === 'no') return null;
          if (out === 'end') break;
        }
      }
      const posts = cells.filter((p) => camp.allies.some((a) => dist(a.id === 'osip' ? post : a.post, p) === 0));
      if (cells.length < 2 || posts.length > 1) return null;
      const gap = posts[0] || g;
      return { gap, cells: cells.filter((p) => p !== gap).sort((a, b) => cell(a) - cell(b)) };
    }
    /* Все клетки, что были достижимы, достижимы и с этими камнями. */
    function whole(w, stones, before) {
      const taken = new Set(stones);
      const after = pretend(w, stones, [], () => AI.field([cell(w.s.camp.pot)], floor(w), w));
      return before.every((n, c) => n < 0 || taken.has(c) || after[c] >= 0);
    }
    /* Где встанет гряда, если Осип стоит в post: по первой дороге, для которой нашлось место. */
    function find(w, post, routes, drop = []) {
      return pretend(w, marked(w, drop), drop, () => {
        const f = toPot(w);
        const before = AI.field([cell(w.s.camp.pot)], floor(w), w);
        for (const { starts, lead } of routes) {
          const from = starts.filter((c) => f[c] > 0).sort((a, b) => f[a] - f[b] || a - b)[0];
          if (from === undefined) continue;
          const path = descend(w, f, from);
          const seen = new Set();
          const all = [];
          path.forEach((c, i) => {
            if (i < lead || dist(point(c), post) > RIDGE.reach) return;
            LINES.forEach((dir, k) => {
              const q = line(w, point(c), dir, post);
              const key = q && k + ':' + [...q.cells, q.gap].map(cell).sort().join();
              if (!q || seen.has(key)) return;
              seen.add(key);
              all.push({ ...q, prev: path[i - 1], i });
            });
          });
          all.sort((a, b) => a.cells.length - b.cells.length || dist(a.gap, post) - dist(b.gap, post) || a.i - b.i);
          for (const { cells, gap, prev } of all.slice(0, RIDGE.tries)) {
            const stones = cells.map(cell);
            const round = pretend(w, [...stones, cell(gap)], [], () => toPot(w, prev, f[prev] + RIDGE.detour));
            if (round[prev] >= 0 || !whole(w, stones, before)) continue;
            const narrow = pretend(w, [cell(gap)], [], () => toPot(w, prev, f[prev] + RIDGE.detour))[prev] < 0; // дорога тут и без камней в одну клетку
            if (!narrow) return { cells, gap };
          }
        }
        return null;
      });
    }
    /* Показ до приказа: { cells, gap } или null. Сторона налёта известна заранее. */
    function preview(w, post) {
      const { camp } = w.s;
      return find(w, xy(post), camp.raid.squads ? squadRoutes(w) : sideRoutes(w, camp.raid.side), camp.ridges);
    }

    // ---------- гряда: жизнь ----------

    function cast(w, a) {
      const { camp, turn } = w.s;
      const { raid, ridges } = camp;
      if (!raid.active || raid.pending || (camp.final && camp.final.part) /* корни рушат гряду */ || turn < camp.castNext || dist(a, a.post) > 2) return false;
      const routes = squadRoutes(w);
      const used = pretend(w, marked(w, []), [], () => { // какими проходами идёт каждый отряд
        const f = toPot(w);
        return routes.map(({ starts }) => {
          const ways = starts.filter((c) => f[c] > 0).map((c) => descend(w, f, c));
          return ridges.filter((r) => ways.some((way) => way.includes(cell(r.gap))));
        });
      });
      const stale = (r) => r.falls !== null || dist(r.gap, a.post) > RIDGE.reach || !used.some((list) => list.includes(r));
      const loose = routes.filter((q, i) => !used[i].some((r) => !stale(r)));
      if (!loose.length) return false;
      const old = ridges.find(stale);
      const instead = !!old && turn - camp.castAt >= RIDGE.move;
      if (!instead && ridges.length >= RIDGE.count) return false;
      const spot = find(w, a.post, loose, instead ? [old] : []);
      camp.castNext = turn + RIDGE.second;
      if (!spot) return false;
      if (instead) crumble(w, old, 'move');
      const ridge = { id: 'ridge' + turn, gap: xy(spot.gap), cells: spot.cells.map(xy), up: false, at: turn, falls: null };
      camp.ridges.push(ridge);
      camp.castAt = turn;
      w.emit({ kind: 'ridge_mark', id: ridge.id, cells: ridge.cells.map(xy), gap: xy(ridge.gap) });
      return true;
    }
    function rise(w, r) {
      const { camp, map } = w.s;
      const cells = r.cells.filter((p) => !w.who[cell(p)] && placeable(w, cell(p)));
      const before = AI.field([cell(camp.pot)], floor(w), w);
      if (!cells.length || w.solid(cell(r.gap)) || !whole(w, cells.map(cell), before)) { // пока отметка висела, проход завалили
        camp.ridges = camp.ridges.filter((q) => q !== r);
        w.emit({ kind: 'ridge_fall', id: r.id, cells: [], why: 'move' });
        return;
      }
      for (const p of cells) {
        w.clearDecor(cell(p));
        const o = { type: STONE, ...xy(p), blocks: true, opaque: false, ridge: r.id };
        map.objects.push(o);
        w.obj[cell(p)] = o;
      }
      Object.assign(r, { up: true, cells: cells.map(xy) });
      w.roads = null;
      w.emit({ kind: 'ridge_rise', id: r.id, cells: cells.map(xy), gap: xy(r.gap) });
    }
    function crumble(w, r, why) {
      const { camp, map } = w.s;
      const stones = map.objects.filter((o) => o.ridge === r.id);
      for (const o of stones) w.removeObject(o);
      camp.ridges = camp.ridges.filter((q) => q !== r);
      w.roads = null;
      w.emit({ kind: 'ridge_fall', id: r.id, cells: stones.map(xy), why });
    }
    /* Начало хода союзников: отметки становятся камнями; без Осипа камни держатся недолго. */
    function before(w) {
      const { camp, turn } = w.s;
      if (!camp.ridges.length) return;
      const a = guards(w).find((q) => q.id === 'osip');
      for (const r of camp.ridges.slice()) {
        if (a && !a.down && r.falls === null) { if (!r.up) rise(w, r); continue; }
        if (!r.up) crumble(w, r, 'down');
        else if (r.falls === null) {
          r.falls = turn + RIDGE.fall - 1; // сбили в прошлый ход
          for (const o of w.s.map.objects) if (o.ridge === r.id) o.crack = true;
          w.emit({ kind: 'ridge_shake', id: r.id, left: RIDGE.fall - 1 });
        } else if (turn >= r.falls) crumble(w, r, 'down');
      }
    }
    /* Налёт кончился. */
    function calm(w) {
      const { camp } = w.s;
      for (const r of camp.ridges.slice()) crumble(w, r, 'end');
      Object.assign(camp, { castAt: null, castNext: 0 });
    }

    /* Громила идёт к котелку напрямик и камень на дороге разбивает: ход замахивается, следующим бьёт. true — ход потрачен. */
    function maul(w, e) {
      const { camp, map, turn } = w.s;
      if (e.type !== 'brute' && e.type !== 'brute_seesaw') return false;
      const stone = (c) => !!w.obj[c] && w.obj[c].ridge !== undefined;
      if (e.crush) {
        const { at } = e.crush;
        const o = w.obj[cell(e.crush)];
        e.crush = null;
        if (o && o.ridge !== undefined && near(w, e, o) && turn - at === 1) {
          delete o.ridge;
          delete o.crack;
          w.changeObject(o, 'rubble');
          w.roads = w.maulRoads = null;
          w.emit({ kind: 'break', ...xy(o), what: STONE });
          return true;
        }
      }
      if (!camp.ridges.some((r) => r.up) || (camp.raid.squads && !camp.raid.go)) return false;
      if (!w.maulRoads) w.maulRoads = [toPot(w), pretend(w, [], camp.ridges, () => toPot(w))];
      const [f, straight] = w.maulRoads;
      const here = cell(e);
      if (straight[here] < 0 || (f[here] >= 0 && f[here] <= straight[here])) return false;
      const ok = AI.terrain(w, e);
      const next = around(w, here).filter((c) => straight[c] >= 0 && straight[c] < straight[here]).sort((a, b) => straight[a] - straight[b] || stone(a) - stone(b) || a - b)[0];
      if (next === undefined) return false;
      if (!stone(next)) return ok(next) && !w.who[next] && w.moveEnemy(e, point(next));
      const p = point(next);
      e.crush = { ...p, at: turn };
      e.facing = AI.dirTo(e, p);
      map.objects.find((o) => o.ridge !== undefined && dist(o, p) === 0).crack = true;
      w.emit({ kind: 'ridge_crack', who: e.id, ...p });
      return true;
    }

    return { brewed, tally, arrive, turn, encore, before, calm, maul, preview, find, own };
  }

  return { NAMES, ROSTER, STONE, fresh, clone, create, wave, teaDone, progress };
});
