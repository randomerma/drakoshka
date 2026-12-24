/* Лагерь второго уровня (docs/camp-trial.md): союзники, общее зрение, налёты, котелок, мята и чай.
 * Работает, только когда есть state.camp; размеров карты не знает, клетки считает через AI.cell и AI.point. Числа — Rules.CAMP.
 * Подключать после ai.js и items.js, до combat.js. Браузер: глобал Camp. Node: require('./camp.js').
 *
 * init(state, rng) создаёт state.camp: места берёт из state.map.camp = { pot, post, drake, bushes: [{ x, y, herb }] } и map.gates = [{ side, x, y }].
 *   rng — любой с int(от, до). Сверх договора в state.camp лежат: pot.threat { by, x, y } | null — кто и откуда замахнулся на котелок;
 *   pot.tippedAt — ход последнего удара; raid.coming [вид] — кто ещё не вошёл; ally.postAt — ход последнего приказа; drake.cd — ходов до огня;
 *   steppedAt — ход последнего лишнего шага; teaAt — ход, когда выпит чай; seen [id] — локации, где герой уже был; call { ready, phase: null | 'to' | 'back', left } — полёт дракошки. Номера: 'pot', 'tikhon', 'drake'; у кустов 'bush1'...
 *
 * ПОРЯДОК ХОДА: действие героя → раздутые тельца → союзники (сперва Тихон, потом дракошка) → враги → огонь и прочая среда → часы лагеря
 *   (варка, конец налёта, счётчик, выход врагов из ворот). Союзники раньше врагов: замахнувшегося на котелок успевает остановить и герой, и Тихон.
 *
 * КЛЕТКИ. Союзник и котелок стоят в w.who без номера id, как встречный в подземелье: { camp: 'ally' | 'pot', type, ally, x, y }. Поэтому всё, что ищет
 *   врага по id, их не трогает, а всё, что ищет свободную клетку, — обходит.
 *
 * ВРАГ НАЛЁТА (e.raid — номер налёта) каждый ход выбирает цель: рядом с защитником бьёт его; рядом с котелком замахивается на котелок (если рядом и тот
 *   и другой — решает жребий potChance); защитник в lure клетках отвлекает, но не дольше patience ходов погони; иначе идёт к котелку. Стрелок бьёт
 *   ближайшего, кого видит. Против героя работают обычные приёмы из ai.js, против Тихона — простой удар или выстрел (стрелок отступает, щитоносец
 *   сперва поворачивается). Дракошку не бьют: проходя вплотную, враг один раз пугается и теряет ход.
 *   ЖАРОВНИ. Кто не отвлёкся на защитника, вместо котелка идёт греться к жаровне, если она к нему ближе котелка (по прямой, без жребия), не дальше
 *   AI.sight и видна. Места (heat.seats у каждой) достаются ближним; кому не хватило — ищет другую или идёт к котелку. Грелки считаются раз за ход,
 *   после союзников: lures(w) → [{ id, x, y, left }], left — сколько ещё греется, null — в пути. Поля врага: warm { x, y, at, until, hp } — греется,
 *   в ход until опрокинет; cold — жаровни больше не манят (сбили ударом или толчком либо шёл дольше heat.walk ходов). Греясь, никого не бьёт.
 *   Горит только object brazier: опрокинутая — уже rubble. Костёр не манит.
 *   Замах держится, пока враг стоит на той же клетке: толкнули или убили — сорван. Замах один на всех.
 *
 * ПОЛЁТ ДРАКОШКИ. call стоит хода, этот ход — первый из трёх: в конце третьего герой уже у котелка. Пока phase не null, дракошки на карте нет:
 *   клетка свободна, не смотрит, варка стоит, огня нет, врагов не пугает; x, y — место, куда он вернётся (занято — рядом).
 *   Герой, сам дошедший до котелка, остаётся где стоит (без drake_carry). ready возвращается с концом налёта.
 *
 * НАГРАДА. За убийства в лагере ни опыта, ни золота (врезка в Combat: kill). Отбитая волна: raid_end → wave_result → золото и опыт (обычные gold,
 *   levelup, выбор черты) → победа, если волна последняя. Числа — reward. Отметки круга копит camp.round { pot, guards, herb }: опрокинули котелок,
 *   сбили стражника (любого), принёс траву. Принёс — сорвал куст и встал рядом с котелком (или прилетел); одна вылазка засчитывается одному кругу:
 *   camp.fresh — в сумке трава, которую к котелку ещё не приносил. Итоги — camp.results [{ n, xp, gold, marks }].
 * ГЕРОЙ И ВРАГИ. Герой растёт до 12 уровня по Rules.heroOf(state) (таблица HERO_CAMP); camp.steeled — «Несгибаемый» в этой волне истрачен
 *   (message { id: 'steel' }). Враги — с прибавками CAMP.foes, поле e.hard; их числа — hardStats(e).
 * МАРТА И ОСИП — camp-allies.js: приход, их ход, гряда. Урон, пост, чай и зрение у всей стражи общие, приказ за ход один на всех.
 * СТРАЖА. Пост — только внутри лагеря (map.zones, id: camp; на картах без него — где угодно). Сходит с поста лишь к врагу не дальше guard клеток от поста,
 *   сам дальше не отходит; нет такого врага — сразу назад, даже если рядом стоит другой.
 *
 * ТРОПЫ, НАХОДКИ, ЧАЙ. Договор карты — шапка camp-map.js; числа — Rules.CAMP.biomes, teas, chests.
 *   exits(w) — выходы нынешней карты, см. у функции. Куда ведёт тропа, где герой не был, наружу не говорится: имени и травы нет. Наружу — Combat.exits(state).
 *   finds(state) → [{ id, kind, x, y, sign, best?, done, shown }] — done: взято; shown: пора рисовать примету издали. Наружу — Combat.finds(state).
 *   recipes(camp) → [{ herbs, tea }] — что можно сварить из сумки прямо сейчас (занят ли котелок, не смотрит): сперва чай из одной травы.
 *   Сундук в лагере открывает loot: вещь на выбор (offer_choice, from: 'chest'), у брошенного воза — золото и зелье. За охрану награды нет.
 *   Лечит чай событием heal { cause: 'tea' }, герою и стражникам.
 *
 * ОТРЯДЫ — camp-squads.js: волна идёт отрядами, у каждого одна дорога; враг с полем band ходит и ждёт по его правилам, прочее — как описано выше.
 *   Из отряда разом отвлекаются не больше distract. Налёт из старого сохранения (raid.squads нет) доигрывается без отрядов.
 *   Волк, гнавшийся за героем до лагеря, приходит с волной своим отрядом (raid.trackers, там же — «Следопыты»).
 * ВОРОТА — устья двух троп (map.gates); гости из локации, где герой не был, идут своей тропой: их ворота — номер выхода (map.exits). Ближе двух клеток к герою
 *   никто не входит, а в ход, когда герой сам только что вышел из тропы, — не ближе away.calm.
 *
 * ЛОКАЦИИ (places.js, biomes.js, docs/biomes.md). state.place — где герой; нет поля или 'camp' — на этой карте. В локации котелка, стражи и ворот рядом нет: всё,
 *   что ждёт их на карте, молчит, а часы идут (abroad): варка, чай, полёт, счётчик налёта. Налёт, начавшийся без героя, — raid.pending: отряды выйдут из
 *   ворот, когда он вернётся (siege: ход лагеря без героя, w.absent — героя никто не видит и не бьёт). raid.spilled — котелок за это время уже опрокидывали.
 *
 * ОСОБЫЕ ВЕЩИ — camp-items.js: главный сундук локации, приёмы, свет фонаря, рог (horned: отряд идёт на героя и котелок не трогает), restore в конце волны.
 *   rally(w, dry) — «Свисток сержанта»: каждый стоящий стражник бьёт ещё раз того, до кого достаёт. Чай героя (hisTea) кружка усиливает, чай стражи — нет.
 *
 * ДЕЙСТВИЯ (исполняет Combat.act): post { ally, x, y }, brew { herbs }, drink_tea, call. Отказы (invalid): no_ally, bad_post, out_of_camp, no_sight, post_spent, not_by_pot,
 *   pot_busy (варится или готовый чай не выпит), no_herb, no_recipe, no_tea, call_busy (уже летит), call_spent, call_near; для ударов и толчков — ally и pot.
 * СОБЫТИЯ — в договоре. drake_call { left } — один раз, drake_back { to } — когда сел; warm — один раз, сверх договора left; угли — обычное tip. Сверх него: у ally_hurt ещё cause и who, у ally_up — hp, у raid_warn — n; у raid_warn и raid_start — squads [{ role, side, zone, n, x, y }]; у реплики Тихона flank — side; выход врагов — spawn { cause: 'raid' };
 *   замах врага по союзнику — обычное attack с target: номер союзника; отдых после налёта — heal с target: номер союзника;
 *   message { id: 'tea_step' } — лишний шаг от мятного чая. Пятая волна, мох и концовки — camp-final.js. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'), require('./camp-squads.js'), require('./camp-still.js'), require('./camp-allies.js'), require('./camp-items.js'), require('./camp-final.js'));
  else root.Camp = factory(root.MapGen, root.Rules, root.AI, root.CampSquads, root.CampStill, root.CampAllies, root.CampItems, root.CampFinal);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI, CampSquads, CampStill, CampAllies, CampItems, CampFinal) {
  'use strict';

  const { dist, near, around, cell, point } = AI;
  const C = R.CAMP;
  const xy = (p) => ({ x: p.x, y: p.y });
  /* Герой на карте лагеря, а не в биоме. */
  const home = (state) => !state.place || state.place === 'camp';
  const NAMES = { pot: 'Котелок', tikhon: 'Тихон', drake: 'Дракошка', ...CampAllies.NAMES };
  const ours = (id) => id !== 'pot' && Object.prototype.hasOwnProperty.call(NAMES, id);
  /* Рецепты: травы по алфавиту → чай, он же ключ Rules.CAMP.teas. */
  const RECIPES = Object.fromEntries(Object.keys(C.teas).map((tea) => [tea.split('_').join(), tea]));
  const teaOf = (state) => (state.camp && C.teas[state.camp.tea]) || {};
  const hisTea = (state) => CampItems.teaFor(state, teaOf(state)); // чай для самого героя
  const SHOOTERS = new Set(['skeleton_archer', 'shaman']);
  const STRAIGHT = new Set(['larva', 'shieldbearer']); // отвлечённые идут прямо, а не занимают узкие места
  const AIMED = new Set(['aim', 'hook', 'pounce', 'tongue', 'chain', 'charge', 'angler_hook', 'seesaw_jump', 'seesaw_fling', 'recruit_charge', 'tree_tongue', 'tree_chew']); // приёмы в одного героя, не по площади

  // ---------- состояние ----------

  function init(state, rng) {
    const { camp: at, gates } = state.map;
    const ally = (id, type, p, st) => ({ id, type, ...xy(p), hp: st.hp, maxHp: st.hp, ac: st.ac, post: xy(p), down: false, face: 2 });
    state.camp = {
      pot: { id: 'pot', ...xy(at.pot), lives: C.pot.lives, brewing: null, ready: null, threat: null, tippedAt: null },
      tea: null,
      steppedAt: null,
      teaAt: null,
      herbs: Object.fromEntries((at.bushes || []).map((b) => [b.herb, 0])),
      bushes: (at.bushes || []).map((b, i) => ({ id: 'bush' + (i + 1), ...xy(b), herb: b.herb, picked: false })),
      raid: { n: 0, inTurns: C.raid.first, side: sideFor(gates, null, rng), active: false, coming: [], squads: null, trackers: [] },
      allies: [{ ...ally('tikhon', 'guard_tikhon', at.post, C.tikhon), postAt: null }, { ...ally('drake', 'drake', at.drake, C.drake), cd: 0 }],
      call: freshCall(),
      round: freshRound(),
      fresh: false,
      results: [],
      steeled: false,
      seen: [],
      ...CampAllies.fresh(),
    };
    state.enemies.forEach(harden); // поставлены до лагеря
    return state;
  }
  const freshCall = () => ({ ready: true, phase: null, left: 0 });
  const freshRound = () => ({ pot: true, guards: true, herb: false });
  /* Сторона налёта; если ворот несколько — не та, что в прошлый раз. */
  function sideFor(gates, last, rng) {
    const all = [...new Set(gates.map((g) => g.side))];
    const fresh = all.filter((s) => s !== last);
    const list = fresh.length ? fresh : all;
    return list[rng.int(0, list.length - 1)];
  }
  function clone(c) {
    const { pot, raid } = c;
    return {
      ...c, herbs: { ...c.herbs }, bushes: c.bushes.map((b) => ({ ...b })), raid: { ...raid, coming: raid.coming.slice(), squads: raid.squads ? raid.squads.map((q) => ({ ...q })) : null, trackers: (raid.trackers || []).slice() },
      pot: { ...pot, brewing: pot.brewing && { ...pot.brewing }, threat: pot.threat && { ...pot.threat } },
      allies: c.allies.map((a) => ({ ...a, post: { ...a.post } })),
      call: c.call ? { ...c.call } : freshCall(), // в старых сохранениях полёта и отметок нет
      round: c.round ? { ...c.round } : freshRound(), fresh: !!c.fresh, results: (c.results || []).slice(), steeled: !!c.steeled,
      seen: (c.seen || []).slice(), teaAt: c.teaAt === undefined ? null : c.teaAt, ...CampAllies.clone(c), ...CampFinal.clone(c),
    };
  }

  /* Враг лагеря сильнее обычного: прибавки CAMP.foes, отметка e.hard. */
  function harden(e) {
    const add = C.foes[e.type];
    if (!add || e.hard || AI.Movers.keen(e)) return;
    e.hard = true;
    e.hp += add.hp;
    e.maxHp += add.hp;
  }
  function hardStats(e) {
    if (e.type === 'dark') return CampFinal.stats(e);
    const st = R.ENEMIES[e.type];
    const add = C.foes[e.type] || { hp: 0, atk: 0, dmg: 0 }; // сохранение старше таблицы
    const [n, sides, plus] = st.dmg;
    return { ...st, hp: st.hp + add.hp, atk: st.atk + add.atk, dmg: [n, sides, plus + add.dmg], ...(st.weakDmg ? { weakDmg: [st.weakDmg[0], st.weakDmg[1], st.weakDmg[2] + add.dmg] } : {}) };
  }
  /* «Несгибаемый» с 9 уровня: раз за волну проваленный спасбросок перебрасывается сам. true — перебросить. */
  function steel(w) {
    const { camp, hero } = w.s;
    if (!camp || camp.steeled || hero.level < R.HERO_CAMP.steelLevel) return false;
    camp.steeled = true;
    w.emit({ kind: 'message', id: 'steel' });
    return true;
  }

  const token = (a) => ({ camp: 'ally', type: a.type, ally: a.id, ...xy(a) });
  /* Поставить союзников и котелок в таблицу клеток мира. */
  function index(w) {
    const { camp } = w.s;
    if (!camp || !home(w.s)) return;
    w.who[cell(camp.pot)] = { camp: 'pot', type: 'pot', ...xy(camp.pot) };
    for (const a of camp.allies) if (!gone(w, a) && !a.lost) w.who[cell(a)] = token(a);
  }
  /* Дракошка в полёте: на карте его нет. */
  const gone = (w, a) => a.type === 'drake' && !!w.s.camp.call && w.s.camp.call.phase !== null;

  const find = (w, id) => w.s.camp.allies.find((a) => a.id === id);
  const guards = (w) => (home(w.s) ? w.s.camp.allies.filter((a) => a.type !== 'drake') : []);
  const standing = (w) => guards(w).filter((a) => !a.down);
  const acOf = (state, a, alone = false) => a.ac + (teaOf(state).ac || 0) + (alone ? 0 : CampItems.watch(state, a)) + CampFinal.ward(state, a); // alone — героя на карте нет
  const sight = (state) => R.AI.sight + (hisTea(state).sight || 0);
  /* Чай с травами биомов: защита героя; с какого числа на кубике удар по не заметившему — крит; насколько слабее ранит стрела. */
  const guard = (state) => (hisTea(state).guard || 0) + CampItems.watch(state);
  const ambush = (state, from) => Math.min(from, hisTea(state).crit || from);
  const soften = (state, amount) => Math.max(Math.min(1, amount), amount - (hisTea(state).tough || 0));
  /* Прибавки героя: записки и чай. */
  function mind(state, bonuses) {
    const hit = (hisTea(state).hit || 0) + CampFinal.mind(state);
    return hit ? { ...bonuses, hit: bonuses.hit + hit } : bonuses;
  }
  const say = (w, who, line) => w.emit({ kind: 'ally_line', who, line });

  /* Общее зрение: дополнить поле зрения героя тем, что видят союзники на ногах. */
  function look(w, fov, radius) {
    if (!w.s.camp || !home(w.s)) return fov;
    radius = Math.min(radius, R.AI.sight + (teaOf(w.s).sight || 0)); // кружка героя страже зрения не прибавит
    for (const a of w.s.camp.allies) {
      if (a.down || gone(w, a)) continue;
      const seen = M.computeFov(a.x, a.y, radius, (x, y) => w.opaque(x, y));
      for (let c = 0; c < seen.length; c++) if (seen[c]) fov[c] = 1;
    }
    return fov;
  }

  // ---------- движение союзников ----------

  function put(w, a, to) {
    const from = xy(a);
    const old = w.who[cell(a)];
    if (old && old.ally === a.id) w.who[cell(a)] = null; // при обмене там уже герой
    Object.assign(a, xy(to), { face: AI.dirTo(from, to) });
    w.who[cell(a)] = token(a);
    w.fov = null;
    w.emit({ kind: 'ally_move', id: a.id, from, to: xy(to) });
    w.openDoor(cell(to), a.id, 'open');
  }
  /* Герой шагнул на клетку союзника с from: тот встаёт на его место. */
  const trade = (w, being, from) => put(w, find(w, being.ally), from);

  const land = (w) => (c) => w.tiles[c] === M.FLOOR && !w.solid(c) && !w.isTrap(c) && !w.fire[c] && !w.infected[c];
  /* Шаг к клетке goal; fits — где союзнику можно быть. true — сдвинулся. */
  function step(w, a, goal, fits = () => true) {
    const here = cell(a);
    const base = land(w);
    const ok = (c) => base(c) && fits(c);
    for (const pass of [(c) => c === here || (ok(c) && !w.who[c]), (c) => c === here || ok(c)]) { // не обойти стоящих — хотя бы ближе
      const f = AI.field([goal], pass, w, here);
      if (f[here] < 0) continue;
      const next = around(w, here).filter((c) => f[c] >= 0 && f[c] < f[here] && ok(c) && !w.who[c]).sort((p, q) => f[p] - f[q] || p - q)[0];
      if (next !== undefined) { put(w, a, point(next)); return true; }
    }
    return false;
  }
  /* Из огня — на ближайшую к посту свободную клетку. */
  function flee(w, a) {
    if (!w.fire[cell(a)]) return false;
    const ok = land(w);
    const to = around(w, cell(a)).filter((c) => ok(c) && !w.who[c]).sort((p, q) => dist(point(p), a.post) - dist(point(q), a.post) || p - q)[0];
    if (to === undefined) return false;
    put(w, a, point(to));
    return true;
  }

  // ---------- ход союзников ----------

  const threatens = (w, e) => !!w.s.camp.pot.threat && w.s.camp.pot.threat.by === e.id;
  const choose = (w, a, list) => list.sort((p, q) => threatens(w, q) - threatens(w, p) || dist(p, a) - dist(q, a) || p.hp - q.hp || p.id - q.id)[0];

  function guardTurn(w, a) {
    if (Allies.turn(w, a) || a.down || flee(w, a)) return;
    const foes = w.s.enemies.filter((e) => w.fair(e));
    const beside = foes.filter((e) => near(w, e, a));
    const mine = (e) => dist(e, a.post) <= C.tikhon.guard;
    const home = dist(a, a.post) <= C.tikhon.guard;
    const close = home && choose(w, a, dist(a, a.post) > 0 ? beside.filter(mine) : beside);
    if (close) return strike(w, a, close);
    const prey = home && choose(w, a, foes.filter(mine));
    if (prey && step(w, a, cell(prey), (c) => dist(point(c), a.post) <= C.tikhon.guard)) return;
    if (dist(a, a.post) > 0 && step(w, a, cell(a.post))) return;
    if (beside.length) strike(w, a, choose(w, a, beside)); // пора на пост, а не пускают
  }
  function strike(w, a, e) {
    a.face = AI.dirTo(a, e);
    w.emit({ kind: 'ally_attack', id: a.id, target: e.id });
    const outcome = w.attackRoll(a.id, e.id, C.tikhon.atk + (teaOf(w.s).hit || 0) + CampItems.lantern(w, e), w.armor(e, a), e.open ? 1 : 0);
    if (outcome === 'miss') return;
    const [n, sides, plus] = C.tikhon.dmg;
    w.hurtEnemy(e, w.dice('damage', a.id, e.id, [outcome === 'crit' ? n * 2 : n, sides, plus]), 'guard', a.id);
  }
  /* Свисток: каждый стоящий бьёт вне очереди. dry — только узнать, есть ли кому и кого. */
  function rally(w, dry) {
    let any = false;
    for (const a of standing(w)) {
      if (w.s.over) break;
      if (a.id !== 'tikhon') { any = Allies.encore(w, a, dry) || any; continue; }
      const e = choose(w, a, w.s.enemies.filter((q) => w.fair(q) && near(w, q, a)));
      if (e && !dry) strike(w, a, e);
      any = any || !!e;
    }
    return any;
  }
  function drakeTurn(w, a) {
    if (a.cd > 0) a.cd--;
    if (a.cd <= 0 && !w.s.camp.pot.brewing) {
      const prey = choose(w, a, w.s.enemies.filter((e) => (w.fair(e) || Final.smells(w, e)) && dist(e, a) <= C.drake.range && w.clear(a, e)));
      if (prey) {
        Final.lightUp(w, prey);
        a.cd = C.drake.every;
        a.face = AI.dirTo(a, prey);
        w.emit({ kind: 'drake_fire', from: xy(a), to: xy(prey), target: prey.id });
        w.hurtEnemy(prey, w.dice('damage', a.id, prey.id, C.drake.fire), 'dragon_fire', a.id);
        return;
      }
    }
    if (!flee(w, a) && dist(a, a.post) > 0) step(w, a, cell(a.post));
  }
  function before(w) {
    if (!w.s.camp || !home(w.s)) return;
    settle(w);
    Allies.before(w);
    for (const a of w.s.camp.allies) if (!w.s.over && !gone(w, a)) (a.type === 'drake' ? drakeTurn : guardTurn)(w, a);
    w.lured = new Map(lures(w).map((q) => [q.id, q]));
    Squads.pace(w);
  }

  // ---------- урон союзникам ----------

  function hurt(w, a, amount, cause, who) {
    if (a.down || amount <= 0 || w.s.over) return;
    a.hp = Math.max(0, a.hp - amount);
    w.emit({ kind: 'ally_hurt', id: a.id, amount, hp: a.hp, cause, who });
    if (a.hp > 0) return;
    a.down = true;
    w.s.camp.round.guards = false;
    w.emit({ kind: 'ally_down', id: a.id });
    say(w, a.id, 'down');
  }
  /* Поднять сбитых; share — с какой долей здоровья. */
  function raise(w, share) {
    for (const a of guards(w)) {
      if (!a.down || a.lost) continue;
      Object.assign(a, { down: false, hp: Math.max(1, Math.ceil(a.maxHp * share)) });
      w.emit({ kind: 'ally_up', id: a.id, hp: a.hp });
      say(w, a.id, 'up');
    }
    Final.raised(w);
  }
  /* Взрыв: cells — множество клеток, total — общий бросок урона. */
  function blast(w, cells, total, cause) {
    if (w.s.camp) for (const a of standing(w)) if (cells.has(cell(a))) hurt(w, a, total, cause, cause);
  }
  function burn(w) {
    if (!w.s.camp) return;
    for (const a of standing(w)) if (w.fire[cell(a)]) hurt(w, a, w.dice('damage', 'fire', a.id, R.FIRE.damage), 'fire', 'fire');
  }
  /* Объявленный удар врага по площади накрыл Тихона: простой удар того же врага. */
  function struck(w, e, attack, cells) {
    if (!w.s.camp || AIMED.has(attack) || e.hp <= 0) return;
    for (const a of standing(w)) if (cells.some((p) => dist(p, a) === 0)) wound(w, e, a, 0);
  }

  // ---------- враг против союзника ----------

  const statsOf = (e) => (AI.Movers.keen(e) ? AI.Movers.keenStats(e) : e.hard ? hardStats(e) : R.ENEMIES[e.type]);
  /* Бросок на попадание и урон. */
  function wound(w, e, a, adv) {
    const st = statsOf(e);
    const outcome = w.attackRoll(e.id, a.id, st.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), acOf(w.s, a, w.absent), w.edge(e, adv));
    if (outcome === 'miss') {
      if (w.natural !== 1) return;
      const shield = e.type === 'shieldbearer';
      w.emit({ kind: 'fumble', who: e.id, cause: 'attack', effect: shield ? 'guard_down' : 'stagger' });
      if (shield) e.low = true;
      else w.stagger(e);
      return;
    }
    const weak = e.hp * 2 <= e.maxHp;
    const [n, sides, plus] = e.type === 'rats' && weak ? st.weakDmg : st.dmg;
    const rage = AI.trait(e, 'fierce') && e.hp * 2 < e.maxHp ? R.TRAITS.fierce.dmg : 0;
    hurt(w, a, w.bite(e, a.id, [outcome === 'crit' ? n * 2 : n, sides, plus + rage]), e.type, e.id);
  }
  /* Сколько врагов уже бьют этого союзника вплотную: больше трёх не поместится, как и вокруг героя. */
  function room(w, e, a) {
    const mob = (w.mobs || (w.mobs = {}))[a.id] || (w.mobs[a.id] = new Set());
    return mob.has(e.id) || mob.size < R.AI.maxMelee ? mob : null;
  }
  function hit(w, e, a, ranged, adv = 0) {
    if (!ranged) {
      const mob = room(w, e, a);
      if (!mob) return;
      mob.add(e.id);
    }
    w.emit({ kind: 'attack', who: e.id, target: a.id, style: ranged ? 'shoot' : 'melee', from: xy(e), to: xy(a) });
    wound(w, e, a, adv);
  }
  function stepOff(w, e, a) {
    const ok = AI.terrain(w, e);
    const to = around(w, cell(e)).filter((c) => ok(c) && !w.who[c] && dist(point(c), a) > 1 && dist(point(c), w.s.hero) > 1)
      .sort((p, q) => dist(point(q), a) - dist(point(p), a) || p - q)[0];
    return to !== undefined && w.moveEnemy(e, point(to));
  }
  function assault(w, e, a) {
    const close = near(w, e, a);
    if (SHOOTERS.has(e.type)) {
      if (close && !e.retreated && stepOff(w, e, a)) { e.retreated = true; return; }
      e.retreated = false;
      return hit(w, e, a, true, close ? -1 : 0);
    }
    if (!close) return AI.kit.moveToward(w, e, [cell(a)]);
    if (e.type === 'shieldbearer') {
      const want = AI.dirTo(e, a);
      if (want !== e.facing) {
        e.facing = AI.kit.turned(e.facing, want);
        w.emit({ kind: 'turn', who: e.id, facing: e.facing });
      }
      if (AI.turnGap(want, e.facing) > 1) return; // щит ещё не с той стороны
    }
    hit(w, e, a, false);
  }

  // ---------- налётчик ----------

  /* Кого враг видит из защитников: [{ who, p, d }], сперва ближние. */
  function victims(w, e) {
    const { hero, turn } = w.s;
    const out = [];
    const d = dist(e, hero);
    const known = e.prey === 'hero' || d <= Math.max(1, w.noticeRange); // плащ теней
    if (!w.absent && !(hero.unseen > 0) && e.baffled !== turn && known && d <= R.AI.sight && w.heroSees(cell(e)) && (e.type !== 'recruit' || w.loud)) out.push({ who: 'hero', p: hero, d: AI.gap(w, e, hero) });
    for (const a of standing(w)) if (dist(e, a) <= R.AI.sight && w.clear(e, a)) out.push({ who: a.id, p: a, d: AI.gap(w, e, a) });
    return out.sort((a, b) => a.d - b.d); // поровну — герой первый
  }
  const mayTip = (w) => {
    const { pot } = w.s.camp;
    return !pot.threat && spillable(w) && (pot.tippedAt === null || w.s.turn + 1 - pot.tippedAt >= C.pot.rest);
  };
  /* Без героя котелок опрокидывают не больше раза и не в последний раз. */
  const spillable = (w) => !w.absent || (!w.s.camp.raid.spilled && w.s.camp.pot.lives > 1);
  /* Кого враг бьёт в этот ход: защитник, 'pot' или null — ждёт у котелка. */
  function pickPrey(w, e) {
    const seen = victims(w, e);
    if (SHOOTERS.has(e.type) && seen.length) return seen[0];
    const free = (q) => (q.who === 'hero' ? w.strikers.size < R.AI.maxMelee || w.strikers.has(e.id) : !!room(w, e, q.p));
    const close = seen.filter((q) => q.d === 1 && free(q));
    const atPot = near(w, e, w.s.camp.pot);
    if (atPot && mayTip(w) && (!close.length || w.chance(C.raid.potChance))) return 'pot';
    if (close.length) {
      e.lured = 0;
      return close.find((q) => q.who === e.prey) || close[0];
    }
    const far = atPot ? C.raid.wander : C.raid.lure; // у недавно опрокинутого котелка делать нечего
    const squad = Squads.bandOf(w, e);
    const spare = !squad || e.prey === 'hero' || Squads.strayed(w, e, squad) < C.raid.distract; // весь отряд за героем не бежит
    const held = squad && !w.s.camp.raid.go; // ждёт своих: на стражника раньше времени не идёт
    const bait = seen.find((q) => q.d <= far && (q.who !== 'hero' ? !held : (spare && w.meleeCount(e) < R.AI.maxMelee)));
    if (bait && (e.lured || 0) < C.raid.patience) {
      e.lured = (e.lured || 0) + 1;
      return bait;
    }
    return atPot ? null : 'pot';
  }

  /* Ход врага в лагере (AI.HOOKS.camp). false — дальше обычное поведение против героя. */
  function raider(w, e) {
    const { camp, hero } = w.s;
    if (e.raid === undefined) return bystander(w, e);
    const { pot } = camp;
    e.mode = 'chase';
    e.goal = xy(pot);
    if (w.halted === e) return true;
    if (CampItems.horned(w, e)) return charmed(w, e);
    if (threatens(w, e)) {
      const held = dist(pot.threat, e) === 0;
      pot.threat = null;
      if (held) { tip(w, e); return true; }
    }
    if (e.warm && basking(w, e)) return true;
    const squad = Squads.bandOf(w, e);
    if (squad && Squads.shoots(e, squad)) return Squads.shoot(w, e, squad);
    const prey = pickPrey(w, e);
    const id = prey && prey !== 'pot' ? prey.who : null;
    e.prey = id;
    if (id === 'hero' && (prey.d === 1 || !STRAIGHT.has(e.type))) return false;
    e.sniped = false;
    e.hurt = false;
    if (id === 'hero') AI.kit.moveToward(w, e, [cell(hero)]);
    else if (id) assault(w, e, prey.p);
    else if (prey === 'pot') toFire(w, e) || toPot(w, e, squad);
    return true;
  }

  /* Услышал рог: котелок и стража ему не нужны, идёт к герою. Дальше — обычные приёмы, теснятся как всегда не больше трёх. */
  function charmed(w, e) {
    const { camp: { pot }, hero } = w.s;
    if (threatens(w, e)) pot.threat = null;
    Object.assign(e, { warm: null, prey: 'hero', goal: xy(hero), spot: null });
    if (AI.gap(w, e, hero) === 1 || (!STRAIGHT.has(e.type) && w.heroSees(cell(e)))) return false;
    AI.kit.moveToward(w, e, [cell(hero)]);
    return true;
  }

  // ---------- жаровни манят ----------

  const isLit = (o) => !!o && o.type === 'brazier';
  /* Кто из налётчиков греется или свернёт к жаровне, если его не отвлекут: [{ id, x, y, left }]. Жребия нет: экран видит то же, что решит враг. */
  function lures(w) {
    const { camp, enemies, map, turn } = w.s;
    if (!home(w.s)) return [];
    const lamps = map.objects.filter(isLit);
    const out = [];
    const raiders = lamps.length ? enemies.filter((e) => e.raid !== undefined && e.hp > 0 && !e.disguised && !CampItems.horned(w, e)) : [];
    const seats = (o) => C.heat.seats - out.filter((q) => dist(q, o) === 0).length;
    const band = Object.fromEntries(raiders.map((e) => [e.id, e.band]));
    const spare = (e) => e.band === undefined || out.filter((q) => band[q.id] === e.band).length < C.raid.distract;
    for (const e of raiders) if (e.warm && settled(w, e)) out.push({ id: e.id, x: e.warm.x, y: e.warm.y, left: Math.max(0, e.warm.until - turn) });
    const ways = [];
    for (const e of raiders) {
      if (e.cold || out.some((q) => q.id === e.id) || (e.warm && disturbed(e))) continue;
      for (const o of lamps) {
        const d = dist(e, o);
        if (d <= R.AI.sight && d < dist(e, camp.pot) && w.clear(e, o)) ways.push({ e, o, d });
      }
    }
    ways.sort((a, b) => a.d - b.d || a.e.id - b.e.id || cell(a.o) - cell(b.o));
    for (const { e, o } of ways) if (seats(o) > 0 && spare(e) && !out.some((q) => q.id === e.id)) out.push({ id: e.id, ...xy(o), left: null });
    return out;
  }
  const disturbed = (e) => e.hp < e.warm.hp || dist(e, e.warm.at) > 0;
  const settled = (w, e) => !disturbed(e) && isLit(w.obj[cell(e.warm)]);
  /* Греется: true — ход потрачен. */
  function basking(w, e) {
    const { warm } = e;
    if (!settled(w, e)) {
      e.cold = disturbed(e); // сбили, а не жаровня погасла
      e.warm = null;
      return false;
    }
    if (w.s.turn < warm.until) return true;
    e.warm = null;
    w.tipBrazier(w.obj[cell(warm)], Math.sign(warm.x - e.x), Math.sign(warm.y - e.y), e);
    return true;
  }
  /* К жаровне, что его манит; false — не манит или не подойти. */
  function toFire(w, e) {
    const at = !e.cold && w.lured && w.lured.get(e.id);
    if (!at || !isLit(w.obj[cell(at)])) return false;
    if (near(w, e, at)) {
      e.drawn = 0;
      e.warm = { ...xy(at), at: xy(e), until: w.s.turn + C.heat.turns, hp: e.hp };
      w.emit({ kind: 'warm', id: e.id, ...xy(at), left: C.heat.turns });
      return true;
    }
    e.drawn = (e.drawn || 0) + 1;
    if (e.drawn > C.heat.walk) e.cold = true; // дороги нет или она в обход: хватит
    return !e.cold && AI.kit.moveToward(w, e, [cell(at)]);
  }
  function toPot(w, e, squad) {
    const { pot, allies } = w.s.camp;
    if (Allies.maul(w, e)) return;
    if (near(w, e, pot)) {
      pot.threat = { by: e.id, ...xy(e) };
      return w.emit({ kind: 'pot_threat', by: e.id, ...xy(pot) });
    }
    if (!e.wary && allies.some((a) => a.type === 'drake' && !gone(w, a) && near(w, e, a))) {
      e.wary = true;
      return say(w, 'drake', 'growl');
    }
    if (squad ? Squads.follow(w, e, squad) : AI.kit.moveToward(w, e, [cell(pot)])) { e.stuck = 0; return; }
    if (++e.stuck < R.AI.stuckTurns || (squad && Squads.open(w, e))) return; // дорога есть, на ней свои
    // К котелку не пройти: идёт на ближайшего защитника, где бы тот ни был.
    const other = [...(w.absent ? [] : [w.s.hero]), ...standing(w)].sort((a, b) => dist(a, e) - dist(b, e))[0];
    if (other && dist(e, other) > 1) AI.kit.moveToward(w, e, [cell(other)]);
  }
  /* Враг не из налёта: ударит Тихона, если тот рядом, а героя рядом нет. */
  function bystander(w, e) {
    const a = w.dream || e.mode === 'sleep' || near(w, e, w.s.hero) ? null : standing(w).find((q) => near(w, e, q));
    if (!a) return false;
    hit(w, e, a, false);
    return true;
  }
  AI.HOOKS.camp = raider;
  const Squads = CampSquads.create({ victims, assault, march: toPot, toFire, standing, mend: CampStill.mend });
  const Allies = CampAllies.create({ put, step, flee, land, choose, guards, teaOf, say });
  const Final = CampFinal.create({ tip, mayTip, hit, blast, standing, guards, calm: Allies.calm });
  const Still = CampStill.create({ sight, lookers: (w) => [w.s.hero, ...(home(w.s) ? w.s.camp.allies.filter((a) => !a.down && !gone(w, a)) : [])] });

  // ---------- котелок ----------

  function tip(w, e) {
    const { pot, raid } = w.s.camp;
    if (!spillable(w)) return;
    if (w.absent) raid.spilled = true;
    const mossy = !!pot.moss;
    pot.lives--;
    if (!w.absent && CampItems.oath(w.s, w.gear)) w.emit({ kind: 'message', id: 'oath_broken' });
    w.s.camp.round.pot = false;
    Object.assign(pot, { brewing: null, ready: null, threat: null, tippedAt: w.s.turn, ...(mossy ? { moss: false } : {}) });
    w.emit({ kind: 'pot_tipped', by: e.id, lives: pot.lives });
    if (pot.lives <= 0) return w.finish('lose', 'pot', 'pot');
    if (mossy) CampFinal.spare(w);
    say(w, 'drake', 'tipped');
  }
  /* Замахнувшегося убили или сдвинули — замах сорван. */
  function settle(w) {
    const { pot } = w.s.camp;
    const { threat } = pot;
    if (threat && !w.s.enemies.some((e) => e.id === threat.by && dist(e, threat) === 0)) pot.threat = null;
  }

  // ---------- полёт дракошки ----------

  const drakeOf = (w) => find(w, 'drake');
  /* Почему дракошку не позвать; null — можно. */
  function callRefusal(w) {
    const { hero, camp } = w.s;
    const call = camp.call || freshCall();
    if (call.phase !== null) return 'call_busy';
    if (!call.ready) return 'call_spent';
    return home(w.s) && dist(hero, camp.pot) <= C.call.far ? 'call_near' : null;
  }
  function flight(w) {
    const { call } = w.s.camp;
    if (call.phase === null || --call.left > 0) return;
    if (call.phase === 'to' && !home(w.s)) { w.homing = true; return; } // дальше — places.js
    if (call.phase === 'back') {
      alight(w);
      w.emit({ kind: 'drake_back', to: xy(drakeOf(w)) });
    } else if (carry(w)) Object.assign(call, { phase: 'back', left: C.call.back });
    else call.left = 1; // у котелка не протолкнуться: попробует через ход
  }
  /* Герой — на свободную клетку у котелка. */
  function carry(w) {
    const { hero, camp } = w.s;
    if (near(w, hero, camp.pot)) return true;
    const { post } = drakeOf(w);
    const ok = land(w);
    const beside = around(w, cell(camp.pot)).filter((c) => ok(c) && !w.who[c] && dist(point(c), post) > 0)
      .sort((p, q) => dist(point(p), post) - dist(point(q), post) || p - q)[0];
    const to = beside === undefined ? w.freeNear(camp.pot) : point(beside);
    if (!to) return false;
    const from = xy(hero);
    if (hero.heldBy !== null) {
      w.emit({ kind: 'release', who: hero.heldBy, target: 'hero' });
      hero.heldBy = null;
    }
    w.place(hero, to);
    w.emit({ kind: 'drake_carry', from, to: xy(to) });
    say(w, 'drake', 'carry');
    w.enterCell();
    return true;
  }
  /* Дракошка снова на карте: на своём месте, а занято — на ближайшей свободной клетке. */
  function alight(w) {
    const a = drakeOf(w);
    Object.assign(w.s.camp.call, { phase: null, left: 0 });
    if (!home(w.s)) return Object.assign(a, a.post);
    const ok = land(w);
    const f = AI.field([cell(a.post)], (c) => w.tiles[c] === M.FLOOR && !w.solid(c), w);
    let best = -1;
    for (let c = 0; c < f.length; c++) if (f[c] >= 0 && ok(c) && !w.who[c] && (best < 0 || f[c] < f[best])) best = c;
    if (best >= 0) Object.assign(a, point(best));
    w.who[cell(a)] = token(a);
    w.fov = null;
  }
  /* Забег окончен — полёт отменён (Combat: finish). */
  function cancel(w) {
    if (w.s.camp && w.s.camp.call.phase !== null) alight(w);
  }

  // ---------- часы лагеря: в конце хода ----------

  function after(w) {
    if (!w.s.camp || w.s.over) return;
    if (!home(w.s)) return abroad(w);
    const { active } = w.s.camp.raid;
    clock(w);
    if (active) Final.after(w);
  }
  /* Котелок закипает; flying — дракошка в полёте, огня нет. */
  function simmer(w, flying) {
    const { pot } = w.s.camp;
    if (!pot.brewing || flying || --pot.brewing.left > 0) return;
    const { herbs, wave } = pot.brewing;
    pot.ready = RECIPES[herbs.join()];
    pot.brewing = null;
    Allies.brewed(w, wave);
    w.emit({ kind: 'brew_ready', tea: pot.ready });
    if (home(w.s)) say(w, 'drake', 'ready');
  }
  const sips = (w, tea = teaOf(w.s)) => { const { teaAt } = w.s.camp; const { heal, every } = tea; return heal && teaAt !== null && w.s.turn > teaAt && (w.s.turn - teaAt) % every === 0 ? heal : 0; };
  /* Герой в биоме: часы лагеря идут, на карте лагеря всё стоит. */
  function abroad(w) {
    const { camp } = w.s;
    const { raid } = camp;
    const flying = camp.call.phase !== null;
    flight(w);
    simmer(w, flying);
    const heal = sips(w);
    if (heal) {
      w.restore(w.s.hero, sips(w, hisTea(w.s)), 'tea', 'hero');
      for (const a of camp.allies) if (a.type !== 'drake' && !a.down) a.hp = Math.min(a.maxHp, a.hp + heal);
    }
    if (raid.active) return;
    raid.inTurns--;
    if (raid.inTurns === C.raid.warn) w.emit({ kind: 'raid_warn', side: raid.side, inTurns: raid.inTurns, n: raid.n + 1, squads: [] });
    if (CampFinal.fetch(w) || raid.inTurns > 0) return;
    raid.n++;
    Object.assign(raid, { active: true, pending: true, since: w.s.turn, go: false, waited: 0, coming: [] });
    w.emit({ kind: 'raid_start', n: raid.n, side: raid.side, squads: [] });
  }
  /* Герой вернулся в налёт: turns — сколько последних ходов сейчас доиграют. Время отрядов сдвигается, будто остального не было. */
  function muster(w, turns, missed) {
    const { raid } = w.s.camp;
    if (raid.pending) {
      raid.since = w.s.turn - turns;
      if (!raid.squads) Squads.plan(w);
      Squads.launch(w);
      raid.pending = false;
    } else if (raid.since !== undefined) raid.since += missed - turns;
    raid.spilled = false;
  }
  /* Конец хода лагеря без героя. */
  function siege(w) {
    settle(w);
    if (w.s.camp.raid.coming.length) enter(w);
  }
  const raiders = (state) => state.enemies.filter((e) => e.raid !== undefined).length + state.camp.raid.coming.length;
  /* Герой снова здесь: замахов нет, а последнюю жизнь котелка не отнимут раньше, чем он успеет добежать. */
  function relieve(w) {
    const { camp, hero, turn } = w.s;
    const { pot, raid } = camp;
    raid.spilled = false;
    pot.threat = null;
    if (!raid.active || pot.lives > 1) return;
    const way = AI.field([cell(hero)], (c) => w.tiles[c] === M.FLOOR && !w.solid(c), w);
    const steps = Math.min(...around(w, cell(pot)).map((c) => way[c]).filter((n) => n >= 0));
    pot.tippedAt = Math.max(pot.tippedAt === null ? -1 : pot.tippedAt, turn + (Number.isFinite(steps) ? steps : 0) + 2 - C.pot.rest);
  }
  /* Дракошка опускает героя у котелка: он прилетел из биома. */
  function land_(w) {
    const { call } = w.s.camp;
    const from = xy(w.s.hero);
    const said = w.events;
    w.events = [];
    carry(w);
    w.events = [...said, ...w.events.filter((e) => e.kind !== 'drake_carry')];
    Object.assign(call, { ready: false, phase: 'back', left: C.call.back });
    return dist(from, w.s.hero) > 0;
  }
  function clock(w) {
    const { camp } = w.s;
    settle(w);
    const { pot, raid } = camp;
    if (camp.fresh && near(w, w.s.hero, pot)) Object.assign(camp, { fresh: false, round: { ...camp.round, herb: true } });
    const flying = camp.call.phase !== null; // пока его нет, варка стоит
    flight(w);
    simmer(w, flying);
    const heal = sips(w);
    if (heal) for (const b of [w.s.hero, ...standing(w)]) w.restore(b, b.id ? heal : sips(w, hisTea(w.s)), 'tea', b.id || 'hero');
    if (raid.active) {
      if (raid.coming.length) enter(w);
      else if (!CampFinal.on(w.s) && !w.s.enemies.some((e) => e.raid !== undefined)) endRaid(w);
      return;
    }
    raid.inTurns--;
    CampFinal.lastRest(w); // старое сохранение
    if (raid.inTurns === C.raid.warn) {
      Squads.plan(w);
      w.emit({ kind: 'raid_warn', side: raid.side, inTurns: raid.inTurns, n: raid.n + 1, squads: Squads.tell(raid.squads) });
      const flank = raid.squads.find((q) => q.door);
      const crier = standing(w).some((a) => a.id === 'osip') ? 'osip' : 'tikhon'; // о налёте свистит Осип, а нет его — кричит Тихон
      if (flank) w.emit({ kind: 'ally_line', who: crier, line: 'flank', side: flank.side });
      else say(w, crier, 'warn');
      if (crier === 'osip' && !Allies.preview(w, find(w, 'osip').post)) say(w, 'osip', 'far');
    }
    if (raid.inTurns > 0) return;
    raid.n++;
    raid.active = true;
    if (!raid.squads) Squads.plan(w); // предупреждали ещё в старой пробе
    Squads.launch(w);
    Object.assign(raid, { since: w.s.turn, go: false, waited: 0 });
    w.emit({ kind: 'raid_start', n: raid.n, side: raid.side, squads: Squads.tell(raid.squads) });
    if (raid.n > C.raid.waves.length) Final.begin(w);
    enter(w);
  }
  /* Враги входят из ворот по нескольку за ход: на ближайшие к воротам свободные клетки, не вплотную к защитникам. Отряд — когда пришёл его срок. */
  function enter(w) {
    const { raid } = w.s.camp;
    const squadOf = (q) => (raid.squads && raid.squads[q.band]) || null; // в старых сохранениях в очереди просто виды
    const wild = (q) => q.foe !== undefined;
    const sides = [...new Set(raid.coming.filter((q) => !wild(q) && Squads.due(w, squadOf(q))).map((q) => (squadOf(q) || { gate: raid.side }).gate))];
    for (const side of sides) comeIn(w, side, (q) => !wild(q) && Squads.due(w, squadOf(q)) && (squadOf(q) || { gate: raid.side }).gate === side);
    for (const squad of new Set(raid.coming.filter(wild).map(squadOf))) if (Squads.due(w, squad)) prowl(w, squad);
  }
  /* Следопыты: к герою не ближе away.calm. Он всё стоит у их тропы — выйдут ближайшей другой, иначе налёт не кончился бы. */
  function prowl(w, squad) {
    const mine = (q) => q.foe !== undefined && q.band === squad.id;
    if (comeIn(w, squad.gate, mine, C.away.calm)) return;
    squad.blocked = (squad.blocked || 0) + 1;
    if (squad.blocked <= C.raid.trackers.patience) return;
    const { exits: all = [] } = w.s.map;
    const own = all.find((q) => q.id === squad.gate) || w.s.camp.pot;
    all.filter((q) => q !== own).sort((a, b) => dist(a, own) - dist(b, own) || cell(a) - cell(b)).some((q) => comeIn(w, q.id, mine, C.away.calm));
  }
  /* far — не ближе скольких клеток к герою. Вернёт, сколько вошло. */
  function comeIn(w, side, mine, far = w.arrived ? C.away.calm : 1) {
    const { raid, allies, pot } = w.s.camp;
    const gates = Squads.mouths(w.s.map, side).map(cell);
    const exits = new Set((w.s.map.exits || []).map(cell));
    const pass = (c) => w.tiles[c] === M.FLOOR && !w.solid(c) && !w.isTrap(c) && !w.fire[c];
    const f = AI.field(gates, pass, w, -1, C.raid.spread);
    const free = [];
    for (let c = 0; c < f.length; c++) {
      if (f[c] >= 0 && f[c] <= C.raid.spread && pass(c) && !w.who[c] && !exits.has(c) && dist(w.s.hero, point(c)) > (w.absent ? 1 : far) && [...allies, pot].every((p) => dist(p, point(c)) > 1)) free.push(c);
    }
    free.sort((a, b) => f[a] - f[b] || a - b);
    let came = 0;
    for (const c of free.slice(0, C.raid.perTurn)) {
      const k = raid.coming.findIndex(mine);
      if (k < 0) break;
      const [q] = raid.coming.splice(k, 1);
      const own = { raid: raid.n, goal: xy(pot), ...(q.type ? { band: q.band } : {}) };
      const e = q.foe ? Object.assign(Squads.arrive(w, q, point(c)), own) : w.spawn(q.type || q, point(c), 'raid', own);
      if (e.facing !== undefined) e.facing = AI.dirTo(e, pot);
      if (e.disguised) w.emit({ kind: 'tree_grow', who: e.id, x: e.x, y: e.y }); // у края лагеря выросло лишнее дерево
      came++;
    }
    return came;
  }
  /* Награда за отбитую волну: основа по номеру и по доле за каждую отметку. */
  function reward(w) {
    const { camp } = w.s;
    const { n } = camp.raid;
    const marks = ['pot', 'guards', 'herb'].map((id) => ({ id, ok: camp.round[id] }));
    const sum = (bases) => {
      const base = bases[Math.min(n, bases.length) - 1];
      return base + marks.filter((m) => m.ok).length * Math.round(base * C.reward.mark);
    };
    const result = { n, xp: sum(C.reward.xp), gold: sum(C.reward.gold), marks };
    camp.results.push(result);
    camp.round = freshRound();
    w.emit({ kind: 'wave_result', ...result });
    Allies.tally(w, marks[1].ok);
    w.gainGold(result.gold, 'wave', camp.pot);
    w.gainXp(result.xp);
  }
  function endRaid(w) {
    const { raid } = w.s.camp;
    Object.assign(raid, { active: false, squads: null });
    w.s.camp.call.ready = true;
    w.s.camp.steeled = false;
    w.emit({ kind: 'raid_end', n: raid.n });
    CampItems.restore(w);
    Allies.calm(w);
    reward(w);
    raise(w, 1);
    for (const a of guards(w)) if (!a.lost) w.restore(a, a.maxHp, 'rest', a.id);
    raid.side = sideFor(w.s.map.gates, raid.side, w);
    if (raid.n >= C.raid.waves.length) CampFinal.eve(w); // дальше — финал
    raid.inTurns = C.raid.next;
    Allies.arrive(w);
  }

  // ---------- тропы и находки ----------

  const SIDES8 = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'];
  const sideOf = (from, to) => SIDES8[(Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) + 8) % 8];
  /* Выходы нынешней карты: [{ id, to, x, y, name, herb, side, at, way, seen, left }] — side: сторона от героя, at — от котелка (в лагере); way — шагов до выхода,
   * null — не пройти; seen — герой там был; без этого name, herb и left — null. Тайный ход (secret) в списке только после посещения. */
  function exits(w) {
    const { camp, hero, map, places } = w.s;
    const been = (id) => id === 'camp' || camp.seen.includes(id);
    const list = (map.exits || []).filter((q) => !q.secret || been(q.to));
    if (!list.length) return [];
    const f = AI.field([cell(hero)], (c) => w.tiles[c] === M.FLOOR && !w.solid(c), w);
    return list.map(({ id, to, x, y }) => {
      const seen = been(to);
      const { name, herb } = seen ? C.biomes[to] || (to === 'camp' ? { name: 'Лагерь' } : C.secret) : {};
      const there = seen && to !== 'camp' && places && places[to];
      return { id, to, x, y, name: name || null, herb: herb || null, side: sideOf(hero, { x, y }), at: home(w.s) ? sideOf(camp.pot, { x, y }) : null, way: f[cell({ x, y })] < 0 ? null : f[cell({ x, y })], seen,
        left: there ? there.camp.bushes.filter((b) => !b.picked).length : null };
    }).sort((a, b) => (a.way === null) - (b.way === null) || a.way - b.way);
  }
  const TAKEN = {
    chest: (o) => o.type !== 'chest', cart: (o) => o.type !== 'chest', rest: (o) => o.type !== 'campfire' || !!o.used, note: (o) => !o.note,
  };
  function finds(state) {
    return (state.map.finds || []).map((q) => {
      const o = state.map.objects.find((p) => p.x === q.x && p.y === q.y); // зовут каждый кадр
      const done = !o || TAKEN[q.kind](o);
      return { ...q, done, shown: !done && dist(q, state.hero) <= C.sign };
    });
  }
  /* Сундук: в локации — особая вещь и две общие, в лагере — вещи не хуже надетых, у воза — припасы. */
  function loot(w, o) {
    if (o.loot === 'item' && !home(w.s)) return w.offer({ kind: 'item', from: 'chest', options: CampItems.treasure(w.s) });
    const { gold, potions, tier, options } = C.chests[o.loot] || C.chests.item;
    if (options) return w.offer({ kind: 'item', from: 'chest', options: w.wares(options, tier) });
    w.gainGold(w.int(...gold), 'chest', o);
    w.gainPotions(potions, 'chest', o);
  }

  // ---------- герой: травы, чай, приказ ----------

  function recipes(camp) {
    return Object.entries(RECIPES).map(([key, tea]) => ({ herbs: key.split(','), tea })).filter((q) => q.herbs.every((h) => camp.herbs[h] > 0)).sort((a, b) => a.herbs.length - b.herbs.length);
  }

  /* Герой встал на клетку: созревший куст — сорвал. */
  function pick(w) {
    const { camp, hero } = w.s;
    const bush = camp && camp.bushes.find((b) => !b.picked && dist(b, hero) === 0);
    if (!bush || w.s.over) return;
    bush.picked = true;
    camp.fresh = true;
    camp.herbs[bush.herb] = (camp.herbs[bush.herb] || 0) + 1;
    w.emit({ kind: 'herb', bush: bush.id, herb: bush.herb, ...xy(bush) });
  }
  /* Почему Тихона сюда не поставить; null — можно. */
  function postRefusal(w, { ally, x, y }) {
    if (!home(w.s)) return 'no_ally';
    const a = guards(w).find((q) => q.id === ally);
    if (!a || a.lost) return 'no_ally';
    if (!Number.isInteger(x) || !Number.isInteger(y) || !M.inside(x, y, w.s.map)) return 'bad_post';
    const c = cell({ x, y });
    const b = w.who[c];
    if (!land(w)(c) || (b && b.camp && b.ally !== a.id) || dist(drakeOf(w).post, { x, y }) === 0) return 'bad_post';
    const zone = (w.s.map.zones || []).find((z) => z.id === 'camp');
    if (zone && (x < zone.x || y < zone.y || x >= zone.x + zone.w || y >= zone.y + zone.h)) return 'out_of_camp';
    if (!look(w, w.fovFrom(w.s.hero), R.AI.sight)[c]) return 'no_sight';
    return guards(w).some((q) => q.postAt === w.s.turn) ? 'post_spent' : null; // один приказ за ход на всех
  }
  /* Ответ действия: { no: причина } | 'free' — ход не потрачен | true. */
  const ACTIONS = {
    post(w, act) {
      const no = postRefusal(w, act);
      if (no) return { no };
      const a = find(w, act.ally);
      Object.assign(a, { post: xy(act), postAt: w.s.turn });
      w.emit({ kind: 'ally_post', id: a.id, ...xy(act) });
      return 'free';
    },
    brew(w, { herbs }) {
      const { camp, hero } = w.s;
      if (Array.isArray(herbs) && herbs.includes(CampFinal.MOSS)) return CampFinal.brew(w, herbs, byPot(w), ACTIONS.brew);
      if (!home(w.s) || !near(w, hero, camp.pot)) return { no: 'not_by_pot' };
      if (camp.pot.brewing || camp.pot.ready) return { no: 'pot_busy' };
      if (!Array.isArray(herbs) || !herbs.length) return { no: 'no_herb' };
      const list = herbs.map(String).sort();
      const key = list.join();
      if (list.some((h) => !(camp.herbs[h] >= list.filter((q) => q === h).length))) return { no: 'no_herb' };
      if (!Object.prototype.hasOwnProperty.call(RECIPES, key)) return { no: 'no_recipe' };
      for (const h of list) camp.herbs[h]--;
      camp.pot.brewing = { herbs: list, left: C.brew, wave: CampAllies.wave(camp) };
      w.emit({ kind: 'brew', herbs: list });
      return true;
    },
    drink_tea(w) {
      const { camp, hero } = w.s;
      if (!home(w.s) || !near(w, hero, camp.pot)) return { no: 'not_by_pot' };
      if (!camp.pot.ready) return { no: 'no_tea' };
      Object.assign(camp, { tea: camp.pot.ready, steppedAt: null, teaAt: w.s.turn });
      camp.pot.ready = null;
      w.emit({ kind: 'tea', tea: camp.tea });
      CampFinal.drank(w);
      const { temp } = hisTea(w.s);
      if (temp) hero.temp = Math.max(hero.temp || 0, temp);
      raise(w, C.tikhon.up);
      return true;
    },
  };
  const byPot = (w) => home(w.s) && near(w, w.s.hero, w.s.camp.pot);
  ACTIONS.moss = (w) => CampFinal.moss(w, byPot(w));
  ACTIONS.call = (w) => {
    const no = callRefusal(w);
    if (no) return { no };
    const a = drakeOf(w);
    if (home(w.s)) w.who[cell(a)] = null;
    w.fov = null;
    w.s.camp.call = { ready: false, phase: 'to', left: C.call.to };
    w.emit({ kind: 'drake_call', left: C.call.to });
    return true;
  };
  /* Чай с мятой: этот шаг хода не стоит. from — где герой стоял. */
  function swift(w, action, from) {
    const { camp, hero, turn, over } = w.s;
    const { step: every } = hisTea(w.s);
    if (!every || over || hero.surge || action.type !== 'move') return false;
    if (dist(hero, action) > 0 || dist(hero, from) !== 1) return false; // обыскал, увяз, отбросило
    if (camp.steppedAt !== null && turn - camp.steppedAt < every) return false;
    camp.steppedAt = turn;
    w.emit({ kind: 'message', id: 'tea_step' });
    return true;
  }

  /* В ход появления враги стоят (places.js). */
  const skips = (w, e) => !!w.woke && w.woke.has(e.id);

  return { Final: { ...CampFinal, ...Final }, chasers: Squads.chasers, join: Squads.join, progress: CampAllies.progress, hisTea, rally, ridge: Allies.preview, Allies, home, guard, ambush, soften, exits, muster, siege, raiders, relieve, alight, land: land_, back: Still.back, NAMES, RECIPES, ACTIONS, ours, init, clone, index, look, trade, before, after, blast, burn, struck, pick, swift, postRefusal, callRefusal, lures, cancel, finds, loot, recipes, mind, sight, harden, hardStats, steel, acOf, skips, standing, harm: hurt, drag: put };
});
