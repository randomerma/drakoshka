/* Пошаговый бой: createRun(seed, { kind, map, floor }) → состояние, act(state, action) → { state, events }.
 * Чистая логика: без DOM, часов и Math.random. Вход не меняется, состояние целиком пишется в JSON.
 * Браузер: глобал Combat (подключать после content, mapgen, story, rules, items, ai). Node: require('./combat.js').
 *
 * Ещё наружу: visible(state) — видимые клетки; canAttack(state, x, y) — достанет ли удар или выстрел до врага
 * (замаскированный мимик врагом не считается); canProbe(state, x, y) — можно ли издали проверить ударом клетку, где стоит
 * сундук, дверь или шкаф: для мимика и настоящего предмета ответ одинаков; adopt(state) — сохранение под нынешние числа вещей;
 * score(state) → { gold, floors, foes, ending, total };
 * heroStats(state) → { str, dex, con, proficiency, ac, hit, damage: [n, граней, прибавка], range, attacks } для экрана героя.
 *
 * ДЕЙСТВИЯ { type, ... } — координаты клетки этажа, соседство по четырём сторонам:
 *   move {x,y}          шаг; в сундук — открыть; в шкаф и клетку — обыскать (один раз); в рычаг — потянуть;
 *                       в сдающегося Гаррика — принять сделку; в яму — только с confirm: true
 *   attack {x,y}        удар по любой соседней клетке (существо, труп — сжечь, нора — завалить, рычаг — потянуть,
 *                       дверь — выбить, колонна — обрушить, ящик, урна и бочка — разбить);
 *                       лук и копьё достают врага дальше, см. canAttack. Издали бьют и по сундуку, двери, шкафу (canProbe):
 *                       мимик раскрывается с критом, обычный предмет цел, а ход потрачен (message arrow_wasted)
 *   push {x,y}          толкнуть существо, ящик или бочку с маслом. Удалось (враг проиграл состязание, ящик или бочка
 *                       сдвинулись или разбились) — в том же ходу один шаг (hero.freeStep):
 *                       принимаются только move на клетку, куда можно встать (яма — с confirm), и wait — остаться;
 *                       прочее — invalid, reason step_only. Враги ходят после шага. Шага нет, если некуда или держат
 *   choose {index, mode} ответ на state.choices[0]; для вещи mode: equip | upgrade | gold (см. Items.modes).
 *                       Хода не тратит. Пока choices не пуст, остальное — invalid, reason choice
 *   wait, potion, secondWind, rest (рядом с костром), descend (на лестнице; на открытом выходе — конец забега)
 *   actionSurge         ход не тратит: следующее действие пройдёт без ответа врагов
 *
 * СОСТОЯНИЕ, важное экрану:
 *   hero: kind sword|bow, gold, gear { weapon, offhand, armor, amulet, ring } (вещь или null), feats [id],
 *         ac (с вещами, но без прибавок против дальних атак), secondWind — счётчик (с 7 уровня 2 на отдых),
 *         rerolls — остаток перебросов «Везучего» на этаже, staggered — следующая атака с помехой,
 *         freeStep — ждём шаг после толчка (если есть и choices, сперва выбор)
 *   враг: staggered — следующая атака с помехой; pinned — пропустит следующий шаг
 *   choices: [ { kind: item, from: chest|elite|boss, options: [вещь] } | { kind: feat, level, options: [id] } ]
 *   exitOpen — выход map.exit открыт; map.secret.open; foes — счёт убитых; object.searched — шкаф, клетка обысканы
 *
 * СОБЫТИЯ { kind, ... } идут в порядке показа. who/target — 'hero', 'dragon', номер врага (enemy.id)
 * или строка-источник ('fire', 'spikes', 'fall', 'infection', 'barrel', 'collide').
 *   invalid   { reason, x?, y? }                 действие невозможно, ход не потрачен. Причины: over, choice, step_only, no_choice,
 *             bad_choice, not_adjacent, out_of_range, no_sight, no_target, searched, lever_used, exit_closed, wall,
 *             chasm, pit, enemy, npc, dragon, spent, full_hp, no_potion, low_level, no_campfire, campfire_used,
 *             hunted, no_stairs, unknown_action или тип предмета-преграды
 *   roll      { side, purpose, who, target, whoId, targetId, die, rolls, bonus, total, ... }  БРОСОК КОСТЕЙ
 *             side — hero|enemy; who/target — имена по-русски для показа, whoId/targetId — ссылки
 *             как в остальных событиях ('area' — удар по площади).
 *             Бросок d20: ещё vs, outcome и used (взятое число: два в rolls — преимущество или помеха);
 *               purpose attack → crit|hit|miss; save, check → success|fail;
 *               у check поле check: escape (вырваться) | contest (толчок: два события подряд).
 *             Кости: ещё count; purpose damage | heal; у кости лечения на отдыхе hitDie: true
 *   roll      { what: oil_barrel, from, to, path, hit, target }  БОЧКА КАТИТСЯ. Отличие от костей: есть path, нет purpose.
 *             path — пройденные клетки без начальной (пусто — разбилась на месте), to — последняя из них или from;
 *             hit: enemy|wall|object|fire|pit|none; target — номер врага, тип предмета или null.
 *             После hit pit и none события break нет: упала в яму или встала целой перед NPC
 *   free_step { }                                после удачного толчка можно сделать шаг
 *   shift     { what: crate, from, to, fell }    ящик сдвинут; fell — упал в яму и исчез
 *   collide   { who, into: wall|object|enemy, x, y, target }  толкнули в преграду x,y; target — номер врага, тип предмета
 *             или null. Дальше обычные damage, break, fire; в клетку разбитого ящика, урны, бочки — move how: pushed
 *   stagger   { who }                            следующая атака who с помехой
 *   pin       { who }                            пропустит следующий шаг (черта pinning)
 *   attack    { who, target, style: melee|shoot, from, to }  замах перед броском
 *   damage    { target, amount, hp, cause, who } урон врагу от героя: cause — id оружия, blade (клинок лучника), dagger,
 *             fire, splitbow, thorns, reflect (стрела вернулась), barrel, collide
 *   heal      { target, amount, hp, cause, who } cause: potion, second_wind, rest, blood, eat, shaman
 *   move      { who, from, to, how: walk|pushed|pulled }   turn { who, facing }  0 вверх, 1 вправо, 2 вниз, 3 влево
 *   push      { who, target, to, success }        pull { who, target, from, to }
 *             success: true бывает и без move: to занята преградой, дальше идёт collide
 *   fall      { who, x, y }                       floor { floor, by: stairs|fall }
 *   death     { who, type, x, y, cause }          corpse { id, x, y, type }
 *   revive    { item: phoenix, hp }               феникс спас героя: death нет, у вещи теперь spent: true
 *   corpse_gone { id, x, y, cause: eaten|burned } eat { who, corpse, x, y }
 *   notice    { who, x, y }  lost { who }  hear { who, x, y }  noise { x, y, radius, cause }
 *   telegraph { who, attack: smash|lightning|chain|dragon_fire, cells, in }  in — через сколько ходов
 *   strike    { who, attack, cells }              телеграфированный удар состоялся
 *   spawn     { who, type, x, y, cause: burrow|split|story }  split { who, into, hp }
 *   reveal    { who, x, y, crit }                 мимик раскрыт; crit — первым ударил герой
 *   grab, release { who, target }                 buff { who, target, turns }
 *   phase     { who, id }                         босс сорвался с цепей
 *   steal, escape { who, item, count }            offer { who }  deal { who, accepted }
 *   loot      { item: potion|gold, count, from, x, y }  from — тип предмета или врага, melt — переплавка
 *   offer_choice { choice }                       в очередь state.choices встал выбор
 *   equip, upgrade { slot, item }                 feat { id }
 *   open      { x, y }  сундук                    search { x, y, what: bookshelf|cage }
 *   secret    { lever, entry }                    рычаг потянули, вход в тайник открыт
 *   exit      { x, y }                            босс убит, выход открыт
 *   door      { x, y, how: open|broken, who }     break { x, y, what }
 *   spill     { cells }                           на клетках появились лужи масла (oil_puddle)
 *   fire      { cells }  fire_out { cells }       infect { cells }  cleanse { cells }
 *   levelup   { level, hp, maxHp }                rest { type: short|long }
 *   item      { item: medicine }                  story { id: sick|secret_boss }
 *   message   { id, ... }                         прочее: surge, nothing_found { x, y, what }, attack_empty, immune,
 *             arrow_wasted { x, y, what } — удар издали пришёлся в обычный сундук, дверь или шкаф,
 *             shove_blocked { who | what }, held, no_target, deal_expired, boss_dead, luck { tier } — удача выросла,
 *             lucky { left } — переброс, pinned { who } — шаг пропущен, resisted { cause } — амулет снял весь урон
 *   end       { result: win|lose, ending: left|sick|cured|null, cause, score } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./story.js'),
      require('./rules.js'), require('./ai.js'), require('./items.js'));
  } else root.Combat = factory(root.Content, root.MapGen, root.Story, root.Rules, root.AI, root.Items);
})(typeof self !== 'undefined' ? self : this, function (Content, M, Story, R, AI, Items) {
  'use strict';

  const { W, H, WALL, FLOOR } = M;
  const { CHASM, DIRS, STEP, dist, cell, point } = AI;
  const N = W * H;
  const { OBJECTS } = Content;
  const UNAWARE = new Set(['sleep', 'patrol', 'return', 'investigate', 'search']);
  const HUNTING = new Set(['chase', 'search']);
  const ELITE = new Set(['rat_mother', 'garrick']);
  const NAMES = {
    hero: 'Герой', dragon: 'Дракошка', area: 'Все на клетках', fire: 'Огонь', spikes: 'Шипы',
    fall: 'Падение', infection: 'Зараза', barrel: 'Бочка', collide: 'Столкновение',
  };
  const xy = (p) => ({ x: p.x, y: p.y });

  const bonusOf = (level) => R.HERO.proficiency[level];
  const { strOf, dexOf, mainOf } = Items; // главная характеристика — сила воина, ловкость лучника
  const HEAVY = new Set(['mimic', 'boss', 'ghost']); // не сдвинуть
  const SEARCHABLE = new Set(['bookshelf', 'cage']);
  const FRAGILE = new Set(['crate', 'urn']);
  const has = (hero, feat) => hero.feats.includes(feat);
  const clamp = (n) => Math.max(-1, Math.min(1, n)); // преимущество и помеха гасят друг друга
  const statsOf = (e) => (e.bit ? R.MICROBE_BIT : R.ENEMIES[e.type]);

  // ---------- мир: состояние плюс быстрые таблицы клеток на время одного действия ----------

  class World {
    constructor(state) {
      this.s = state;
      this.events = [];
      this.index();
    }

    index() {
      const { map, enemies, hero } = this.s;
      this.tiles = map.tiles;
      this.obj = new Array(N).fill(null);
      this.who = new Array(N).fill(null);
      for (const o of map.objects) this.obj[cell(o)] = o;
      for (const p of [map.npc, map.dragon]) if (p) this.who[cell(p)] = p;
      for (const e of enemies) this.who[cell(e)] = e;
      this.who[cell(hero)] = hero;
      this.fire = new Uint8Array(N);
      this.infected = new Uint8Array(N);
      for (const f of this.s.fires) this.fire[cell(f)] = 1;
      for (const f of this.s.infection) this.infected[cell(f)] = 1;
      this.anyFire = this.s.fires.length > 0;
      this.fov = null;
      this.strikers = new Set();
      this.fought = false;
      this.moved = false; // сменился этаж
    }

    emit(event) { this.events.push(event); }

    /* Что дают вещи; пересчитывается, когда их меняют. */
    get gear() { return this.worn || (this.worn = Items.stats(this.s.hero)); }
    /* С какого расстояния герой заметен тому, кто его ещё не преследует (для ai.js). */
    get noticeRange() { return this.gear.notice === null ? Infinity : this.gear.notice; }
    /* После смены вещи или характеристик: здоровье и защита. */
    refit(change) {
      const { hero } = this.s;
      const before = this.gear.hp;
      change(hero);
      this.worn = null;
      const add = this.gear.hp - before;
      hero.maxHp += add;
      hero.hp = add > 0 ? hero.hp + add : Math.min(hero.hp, hero.maxHp);
      hero.ac = this.gear.ac;
    }

    // ----- случайность и броски -----

    next() {
      const a = this.s.rng = (this.s.rng + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    int(lo, hi) { return lo + Math.floor(this.next() * (hi - lo + 1)); }
    chance(p) { return this.next() < p; }
    pick(list) { return list[Math.floor(this.next() * list.length)]; }

    /* adv: 1 — преимущество, -1 — помеха. */
    throwD20(bonus, adv = 0) {
      const rolls = adv ? [this.int(1, 20), this.int(1, 20)] : [this.int(1, 20)];
      const used = adv < 0 ? Math.min(...rolls) : Math.max(...rolls);
      return { die: 'd20', rolls, used, bonus, total: used + bonus };
    }
    emitRoll(who, target, purpose, rest) {
      const side = who === 'hero' || who === 'dragon' ? 'hero' : 'enemy';
      this.emit({
        kind: 'roll', side, who: this.nameOf(who), target: this.nameOf(target),
        whoId: who, targetId: target, purpose, ...rest,
      });
    }
    nameOf(id) {
      if (NAMES[id]) return NAMES[id];
      const e = this.s.enemies.find((q) => q.id === id);
      if (!e) return '';
      return (Content.ENEMIES[e.type] || Content.MARKERS[e.type]).name;
    }
    /* Неудачный d20 «Везучего» перебрасывается сам. */
    reroll(who) {
      const { hero } = this.s;
      if (who !== 'hero' || !(hero.rerolls > 0)) return false;
      hero.rerolls--;
      this.emit({ kind: 'message', id: 'lucky', left: hero.rerolls });
      return true;
    }
    attackRoll(who, target, bonus, vs, adv = 0, critFrom = 20) {
      const r = this.throwD20(bonus, adv);
      const outcome = r.used >= critFrom ? 'crit' : r.used > 1 && r.total >= vs ? 'hit' : 'miss';
      this.emitRoll(who, target, 'attack', { ...r, vs, outcome });
      if (outcome === 'miss' && this.reroll(who)) return this.attackRoll(who, target, bonus, vs, adv, critFrom);
      return outcome;
    }
    check(who, target, purpose, bonus, vs, extra = {}) {
      const r = this.throwD20(bonus);
      const ok = r.total >= vs;
      this.emitRoll(who, target, purpose, { ...r, vs, outcome: ok ? 'success' : 'fail', ...extra });
      if (!ok && this.reroll(who)) return this.check(who, target, purpose, bonus, vs, extra);
      return ok;
    }
    /* Состязание: ничья за тем, кого толкают. */
    contest(who, target, bonus, resist) {
      const a = this.throwD20(bonus);
      const b = this.throwD20(resist);
      const ok = a.total > b.total;
      this.emitRoll(who, target, 'check', { ...a, vs: b.total, outcome: ok ? 'success' : 'fail', check: 'contest' });
      this.emitRoll(target, who, 'check', { ...b, vs: a.total, outcome: ok ? 'fail' : 'success', check: 'contest' });
      if (this.reroll(ok ? target : who)) return this.contest(who, target, bonus, resist);
      return ok;
    }
    /* Прибавка преимущества (1) или помехи (-1) для атаки; «сбит с толку» на ней и кончается. */
    edge(being, adv = 0) {
      const out = clamp(adv - (being.staggered ? 1 : 0));
      being.staggered = false;
      return out;
    }
    dice(purpose, who, target, [count, sides, plus = 0], extra = 0, more = {}) {
      const rolls = [];
      const { best, ...show } = more; // best — все кости максимальные
      for (let i = 0; i < count; i++) rolls.push(best ? sides : this.int(1, sides));
      const bonus = plus + extra;
      const total = Math.max(1, rolls.reduce((a, b) => a + b, 0) + bonus);
      this.emitRoll(who, target, purpose, { die: 'd' + sides, count, rolls, bonus, total, ...show });
      return total;
    }

    // ----- клетки -----

    hidden(e) { return !!e.disguised; }
    solid(c) { return !!this.obj[c] && this.obj[c].blocks; }
    isPit(c) { return !!this.obj[c] && this.obj[c].type === 'pit'; }
    isTrap(c) { return !!this.obj[c] && this.obj[c].type === 'spike_trap'; }
    corpse(id) { return this.s.corpses.find((k) => k.id === id); }
    opaque(x, y) {
      const c = y * W + x;
      if (this.tiles[c] === WALL) return true;
      if (this.obj[c] && this.obj[c].opaque) return true;
      const b = this.who[c];
      return !!b && !!b.disguised && OBJECTS[b.disguised].opaque;
    }
    fovFrom(p) { return M.computeFov(p.x, p.y, R.AI.sight, (x, y) => this.opaque(x, y)); }
    heroSees(c) {
      if (!this.fov) this.fov = this.fovFrom(this.s.hero);
      return this.fov[c] === 1;
    }
    /* Прямая видимость между двумя клетками. */
    clear(a, b) {
      const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      for (let i = 1; i < n; i++) {
        if (this.opaque(Math.round(a.x + (b.x - a.x) * i / n), Math.round(a.y + (b.y - a.y) * i / n))) return false;
      }
      return true;
    }
    dropAt(c) { return this.tiles[c] === CHASM || this.isPit(c); }
    /* Может ли герой сюда шагнуть: пол без преград или яма. */
    canStand(c) { return this.tiles[c] === FLOOR && !this.who[c] && (!this.solid(c) || this.isPit(c)); }
    dangerAt(c) { return this.dropAt(c) || this.isTrap(c) || !!this.fire[c]; }
    /* Можно ли вытолкнуть на клетку: свободный пол, яма или пропасть. */
    canShove(p) {
      const c = cell(p);
      return !this.who[c] && (this.dropAt(c) || (this.tiles[c] === FLOOR && !this.solid(c)));
    }
    meleeCount(self) {
      let n = 0;
      const h = cell(this.s.hero);
      for (const s of STEP) {
        const e = this.who[h + s];
        if (e && e !== self && e.mode === 'chase' && !e.disguised) n++;
      }
      return n;
    }

    // ----- движение -----

    place(being, to) {
      this.who[cell(being)] = null;
      being.x = to.x;
      being.y = to.y;
      this.who[cell(being)] = being;
      if (being === this.s.hero) this.fov = null;
    }
    openDoor(c, who, how) {
      const o = this.obj[c];
      if (!o || o.type !== 'door') return;
      o.type = 'door_open';
      o.opaque = false;
      this.fov = null;
      this.emit({ kind: 'door', x: o.x, y: o.y, how, who });
    }
    moveEnemy(e, to) {
      const from = xy(e);
      if (e.pinned) {
        e.pinned = false;
        this.emit({ kind: 'message', id: 'pinned', who: e.id });
        return true;
      }
      const { hero } = this.s;
      if (has(hero, 'sentinel') && dist(e, hero) === 1 && dist(to, hero) > 1 && this.tiles[cell(e)] !== WALL) {
        this.fought = true;
        this.swing(e, this.melee());
        if (this.s.over || e.hp <= 0 || e.mode === 'deal') return true; // не ушёл
      }
      this.place(e, to);
      if (e.type === 'shieldbearer') e.facing = AI.dirTo(from, to);
      this.emit({ kind: 'move', who: e.id, from, to: xy(to), how: 'walk' });
      this.openDoor(cell(to), e.id, 'open');
      return true;
    }

    // ----- шум -----

    noise(p, radius, cause) {
      this.emit({ kind: 'noise', x: p.x, y: p.y, radius, cause });
      const near = this.s.enemies.filter((e) => UNAWARE.has(e.mode) && e.type !== 'mimic' && dist(e, p) <= radius);
      if (!near.length) return;
      const d = AI.smell(this.s.map, p.x, p.y);
      for (const e of near) {
        if (!AI.reached(d[cell(e)]) && e.type !== 'ghost') continue;
        if (d[cell(e)] > radius) continue;
        if (e.mode !== 'investigate') this.emit({ kind: 'hear', who: e.id, x: p.x, y: p.y });
        e.mode = 'investigate';
        e.goal = xy(p);
        e.stuck = 0;
        e.patience = R.AI.travelTurns;
      }
    }

    // ----- урон и смерть -----

    hurtHero(amount, cause, who) {
      const { hero } = this.s;
      const { gear } = this;
      if (typeof who === 'number' && gear.soak) amount = Math.max(1, amount - gear.soak);
      if (gear.resist && (cause === 'fire' || cause === 'spikes' || cause === 'infection')) {
        amount = Math.floor(amount * (1 - gear.resist) + 1e-9);
        if (amount <= 0) return this.emit({ kind: 'message', id: 'resisted', cause });
      }
      hero.hp = Math.max(0, hero.hp - amount);
      this.emit({ kind: 'damage', target: 'hero', amount, hp: hero.hp, cause, who });
      if (hero.hp > 0 || this.s.over) return;
      if (gear.revive) {
        hero.hp = Math.max(1, Math.ceil(hero.maxHp * gear.revive));
        hero.gear = { ...hero.gear, amulet: { ...hero.gear.amulet, spent: true } };
        this.worn = null;
        this.emit({ kind: 'revive', item: 'phoenix', hp: hero.hp });
        return;
      }
      this.emit({ kind: 'death', who: 'hero', type: 'hero', x: hero.x, y: hero.y, cause });
      this.finish('lose', null, cause);
    }
    finish(result, ending, cause) {
      if (this.s.over) return;
      this.s.over = { result, ending, cause, floor: this.s.floor, turn: this.s.turn };
      this.s.choices = [];
      this.emit({ kind: 'end', result, ending, cause, score: score(this.s) });
    }

    hurtEnemy(e, amount, cause, who) {
      if (e.hp <= 0) return;
      if (e.type === 'ghost' && this.tiles[cell(e)] === WALL) {
        this.emit({ kind: 'message', id: 'immune', who: e.id });
        return;
      }
      if (e.disguised) this.reveal(e, false);
      const before = e.hp;
      e.hp = Math.max(0, e.hp - amount);
      e.hurt = true;
      this.emit({ kind: 'damage', target: e.id, amount, hp: e.hp, cause, who });
      if (e.hp === 0) return this.kill(e, cause);
      if (e.type === 'slime' && amount >= R.SLIME.splitDamage && e.hp >= R.SLIME.minHp) this.splitSlime(e);
      if (e.type === 'boss' && !e.free && e.hp <= e.maxHp * R.BOSS.freeBelow) {
        e.free = true;
        e.telegraph = null;
        this.emit({ kind: 'phase', who: e.id, id: 'chains_broken' });
      }
      if (e.type === 'microbe' && !e.bit) {
        for (const part of R.MICROBE.splitAt) {
          if (before > e.maxHp * part && e.hp <= e.maxHp * part) {
            const near = this.freeNear(e);
            if (near) this.spawn('microbe', near, 'split', { bit: true, ...bitStats() });
          }
        }
      }
      if (e.type === 'garrick') {
        if (e.mode === 'deal') {
          this.emit({ kind: 'deal', who: e.id, accepted: false });
          e.mode = e.stolen ? 'flee' : 'chase';
        } else if (!e.offered && e.hp <= e.maxHp * R.GARRICK.offerBelow) {
          e.offered = true;
          e.mode = 'deal';
          e.dealLeft = R.GARRICK.offerTurns;
          this.emit({ kind: 'offer', who: e.id });
        }
      }
    }

    splitSlime(e) {
      const near = this.freeNear(e);
      if (!near) return;
      const half = Math.floor(e.hp / 2);
      e.hp -= half;
      e.maxHp = e.hp;
      const child = this.spawn('slime', near, 'split', { hp: half, maxHp: half, xp: 1, rested: true });
      e.xp = 1;
      this.emit({ kind: 'split', who: e.id, into: child.id, hp: [e.hp, child.hp] });
    }

    /* Свободная соседняя клетка, а если таких нет — через одну. */
    freeNear(p) {
      const pass = (c) => this.tiles[c] === FLOOR && !this.solid(c) && !this.isTrap(c) && !this.fire[c];
      const f = AI.field([cell(p)], pass);
      for (const d of [1, 2]) {
        for (let c = 0; c < N; c++) if (f[c] === d && !this.who[c]) return point(c);
      }
      return null;
    }

    spawn(type, p, cause, extra = {}) {
      const e = makeEnemy(this.s, { type, x: p.x, y: p.y }, this);
      Object.assign(e, { mode: 'chase', base: 'patrol', goal: xy(this.s.hero) }, extra);
      this.s.enemies.push(e);
      this.who[cell(e)] = e;
      this.emit({ kind: 'spawn', who: e.id, type, x: e.x, y: e.y, cause });
      return e;
    }

    remove(e) {
      this.s.enemies.splice(this.s.enemies.indexOf(e), 1);
      this.who[cell(e)] = null;
      if (this.s.hero.heldBy === e.id) {
        this.s.hero.heldBy = null;
        this.emit({ kind: 'release', who: e.id, target: 'hero' });
      }
      if (e.disguised) this.fov = null;
    }

    kill(e, cause) {
      e.hp = 0;
      this.remove(e);
      this.emit({ kind: 'death', who: e.id, type: e.type, x: e.x, y: e.y, cause });
      if (statsOf(e).corpse !== false && cause !== 'fall') this.leaveCorpse(e);
      const { hero } = this.s;
      if (e.xp > 0) this.s.foes++; // приплод и осколки не в счёт
      if (ELITE.has(e.type) || e.type === 'boss') this.eliteLoot(e);
      else if (e.xp > 0) this.gainGold(this.int(1, Math.max(1, Math.round(e.xp * R.LOOT.foeGold))), e.type, e);
      if (this.gear.killHeal && hero.hp > 0) this.restore(hero, this.gear.killHeal, 'blood', 'hero');
      this.gainXp(e.xp);
      if (e.type === 'boss') {
        this.emit({ kind: 'message', id: 'boss_dead' });
        const { exit } = this.s.map;
        if (exit) {
          this.s.exitOpen = true;
          this.emit({ kind: 'exit', ...xy(exit) });
        }
      }
      if (e.type === 'microbe' && !this.s.enemies.some((a) => a.type === 'microbe')) this.finish('win', 'cured', 'microbe');
    }

    /* Запах крови чуют все стаи, до которых он доходит. */
    leaveCorpse(e) {
      // Мимик-дверь стоит в стене: тело вываливается на пол рядом, к герою, если он там.
      let at = e;
      if (this.tiles[cell(e)] !== FLOOR) {
        const cells = STEP.map((s) => cell(e) + s).filter((c) => this.tiles[c] === FLOOR && !this.solid(c));
        if (!cells.length) return;
        at = point(cells.sort((a, b) => dist(point(a), this.s.hero) - dist(point(b), this.s.hero))[0]);
      }
      const body = { id: this.s.nextId++, x: at.x, y: at.y, type: e.type, eaten: 0, eatenAt: -1 };
      this.s.corpses.push(body);
      this.emit({ kind: 'corpse', id: body.id, x: body.x, y: body.y, type: body.type });
      const packs = this.s.enemies.filter((a) => a.type === 'rats');
      if (!packs.length) return;
      const d = AI.smell(this.s.map, body.x, body.y);
      for (const a of packs) {
        const far = d[cell(a)];
        if (!AI.reached(far)) continue;
        a.scents = [...a.scents, { id: body.id, at: this.s.turn + Math.ceil(far / R.RATS.smellPerTurn) }];
      }
    }
    dropCorpse(body, cause) {
      this.s.corpses.splice(this.s.corpses.indexOf(body), 1);
      this.emit({ kind: 'corpse_gone', id: body.id, x: body.x, y: body.y, cause });
    }
    eat(e, body) {
      this.emit({ kind: 'eat', who: e.id, corpse: body.id, x: body.x, y: body.y });
      if (body.eatenAt !== this.s.turn) { body.eatenAt = this.s.turn; body.eaten++; }
      this.restore(e, R.RATS.eatHeal, 'eat', e.id);
    }
    restore(e, amount, cause, who) {
      const add = Math.min(amount, e.maxHp - e.hp);
      if (add <= 0) return;
      e.hp += add;
      this.emit({ kind: 'heal', target: e.id === undefined ? 'hero' : e.id, amount: add, hp: e.hp, cause, who });
    }

    gainPotions(count, from, at = this.s.hero) {
      if (count <= 0) return;
      this.s.hero.potions += count;
      this.emit({ kind: 'loot', item: 'potion', count, from, ...xy(at) });
    }
    gainGold(count, from, at = this.s.hero) {
      const { hero } = this.s;
      const before = Items.luck(hero).tier;
      hero.gold += count;
      this.emit({ kind: 'loot', item: 'gold', count, from, ...xy(at) });
      const { tier } = Items.luck(hero);
      if (tier > before) this.emit({ kind: 'message', id: 'luck', tier });
    }
    offer(choice) {
      this.s.choices = [...this.s.choices, choice];
      this.emit({ kind: 'offer_choice', choice });
    }
    /* Ящик, урна, шкаф, клетка, бочка. */
    find(o) {
      const { find, gold } = R.LOOT;
      const luck = this.next();
      if (luck < find.gold) this.gainGold(this.int(...gold[o.type]), o.type, o);
      else if (luck < find.gold + find.potion) this.gainPotions(1, o.type, o);
      else this.emit({ kind: 'message', id: 'nothing_found', ...xy(o), what: o.type });
    }
    openChest(o) {
      const { s } = this;
      this.changeObject(o, 'chest_open');
      this.emit({ kind: 'open', ...xy(o) });
      const last = !s.map.objects.some((q) => q.type === 'chest');
      if (s.floor > 1 && ((last && !s.itemFound) || this.chance(R.LOOT.chestItem))) {
        s.itemFound = true;
        this.offer({ kind: 'item', from: 'chest', options: [Items.roll(this, s.hero)] });
        return;
      }
      this.gainGold(this.int(...R.LOOT.gold.chest), 'chest', o);
      if (s.floor > 1 || this.chance(R.LOOT.chestPotion)) this.gainPotions(1, 'chest', o);
    }
    /* Зелья, золото и вещь на выбор. */
    eliteLoot(e) {
      const boss = e.type === 'boss';
      if (!boss) this.gainPotions(R.LOOT.elitePotions + (e.stolen || 0), e.type, e);
      e.stolen = 0;
      this.gainGold(this.int(...R.LOOT.gold[e.type]), e.type, e);
      const options = Items.rollMany(this, this.s.hero, R.LOOT.optionsElite, { tierUp: R.LOOT.eliteTier });
      this.offer({ kind: 'item', from: boss ? 'boss' : 'elite', options });
    }
    gainXp(xp) {
      const { hero } = this.s;
      hero.xp += xp;
      while (hero.level < R.HERO.maxLevel && hero.xp >= R.HERO.xp[hero.level + 1]) {
        this.refit(() => { hero.level++; });
        hero.hitDice++;
        const add = R.HERO.hpPerLevel + R.HERO.con + (has(hero, 'tough') ? R.FEATS.tough.hp : 0);
        hero.maxHp += add;
        if (hero.hp > 0) hero.hp += add;
        if (hero.level === R.HERO.surgeLevel) hero.actionSurge = 1;
        if (hero.level === R.HERO.windLevel) hero.secondWind++;
        this.emit({ kind: 'levelup', level: hero.level, hp: hero.hp, maxHp: hero.maxHp });
        if (R.HERO.featLevels.includes(hero.level)) {
          this.offer({ kind: 'feat', level: hero.level, options: Items.rollFeats(this, hero, 3) });
        }
      }
    }
    learn(id) {
      const { hero } = this.s;
      hero.feats = [...hero.feats, id];
      if (id === 'tough') {
        const add = R.FEATS.tough.hp * hero.level;
        hero.maxHp += add;
        hero.hp += add;
      }
      if (id === 'lucky') hero.rerolls = R.FEATS.lucky.rerolls;
      this.emit({ kind: 'feat', id });
      // В очереди может ждать ещё одна черта: выбранную там заменяем.
      this.s.choices = this.s.choices.map((c) => (c.kind !== 'feat' || !c.options.includes(id) ? c : {
        ...c, options: c.options.flatMap((q) => (q === id ? Items.rollFeats(this, hero, 1, c.options) : [q])),
      }));
    }

    // ----- удары героя -----

    /* Удар вплотную: у лучника — короткий клинок, свойства лука на него не действуют. */
    melee() {
      const { hero } = this.s;
      if (hero.kind === 'bow') return { style: 'melee', cause: 'blade', dice: R.HERO.blade, hit: 0, dmg: 0 };
      return this.main('melee');
    }
    main(style) {
      const { weapon, dice, hit, dmg } = this.gear;
      return { style, cause: weapon, dice, hit, dmg, own: true };
    }
    /* Чем герой ударит по цели на расстоянии d. */
    profile(d) {
      const { s } = this;
      const { hero } = s;
      const steady = has(hero, 'pointblank');
      if (hero.kind !== 'bow' || (d === 1 && !steady)) return this.melee();
      const crowded = d > 1 && !steady && s.enemies.some((e) => dist(e, hero) === 1 && e.mode === 'chase' && !e.disguised);
      return { ...this.main('shoot'), adv: crowded ? -1 : 0 };
    }
    /* Враг, которого можно задеть сверх цели. */
    fair(e) { return e.hp > 0 && !e.disguised && e.mode !== 'deal' && !this.walled(e); }
    /* Скрыт в стене (призрак). Мимик-дверь тоже стоит в клетке стены, но он снаружи. */
    walled(e) { return this.tiles[cell(e)] === WALL && e.type !== 'mimic'; }
    /* Похоже на то, чем притворяется мимик: замаскированный мимик или настоящий предмет. */
    suspect(c) {
      const b = this.who[c];
      return b ? !!b.disguised : !!this.obj[c] && Content.DISGUISES.includes(this.obj[c].type);
    }

    /* Один удар или выстрел: бросок, урон, свойства оружия. true — попал. */
    swing(e, p) {
      const { s } = this;
      const { hero } = s;
      const { gear } = this;
      this.emit({ kind: 'attack', who: 'hero', target: e.id, style: p.style, from: xy(hero), to: xy(e) });
      const adv = this.edge(hero, (p.adv || 0) + (e.open ? 1 : 0));
      let outcome = 'crit';
      if (e.disguised) this.reveal(e, true); // не ждал удара: крит без броска
      else {
        outcome = this.attackRoll('hero', e.id, mainOf(hero) + bonusOf(hero.level) + p.hit, armorOf(e, hero),
          adv, R.HERO.critFrom[hero.level]);
      }
      if (outcome === 'miss') return false;
      const [n, sides, plus = 0] = p.dice;
      const finish = has(hero, 'executioner') && e.hp * 2 < e.maxHp ? R.FEATS.executioner.dmg : 0;
      const amount = this.dice('damage', 'hero', e.id, [outcome === 'crit' ? n * 2 : n, sides, plus],
        mainOf(hero) + p.dmg + gear.might + finish);
      const at = xy(e);
      const beside = p.own && gear.splash ? s.enemies.find((a) => a !== e && this.fair(a) &&
        Math.max(Math.abs(a.x - e.x), Math.abs(a.y - e.y)) === 1) : null;
      this.hurtEnemy(e, amount, p.cause, 'hero');
      if (!p.own || s.over) return true;
      if (gear.fire) {
        if (e.hp > 0) this.hurtEnemy(e, this.dice('damage', 'hero', e.id, gear.fire), 'fire', 'hero');
        if (s.over) return true;
        this.scorch(cell(at), gear.burn);
      }
      if (beside && beside.hp > 0) this.hurtEnemy(beside, Math.max(1, Math.floor(amount * gear.splash)), gear.weapon, 'hero');
      if (p.style === 'shoot' && has(hero, 'pinning') && e.hp > 0 && e.type !== 'boss' &&
        (e.pinnedAt === undefined || s.turn - e.pinnedAt >= R.FEATS.pinning.every)) {
        e.pinned = true;
        e.pinnedAt = s.turn;
        this.emit({ kind: 'pin', who: e.id });
      }
      return true;
    }
    /* Действие «атака»: все удары хода и черты, которые за ними следуют. */
    assault(e) {
      const { s } = this;
      const { hero } = s;
      const { gear } = this;
      const p = this.profile(dist(e, hero));
      const standing = () => e.hp > 0 && e.mode !== 'deal' && !s.over; // сдаётся — следующий удар придержан
      this.fought = true;
      let hit = false;
      let shots = R.HERO.attacks[hero.level];
      if (p.style === 'shoot' && gear.second && this.chance(gear.second)) shots++;
      for (let i = 0; i < shots && (i === 0 || standing()); i++) hit = this.swing(e, p) || hit;
      if (gear.extra && standing()) hit = this.swing(e, { style: 'melee', cause: 'dagger', dice: gear.extra, hit: 0, dmg: gear.extraDmg - mainOf(hero) }) || hit;
      if (s.over) return;
      if (e.hp <= 0) {
        const near = (list) => list.sort((a, b) => dist(a, hero) - dist(b, hero) || a.hp - b.hp || a.id - b.id)[0];
        const next = p.style === 'melee' && has(hero, 'cleave') ? near(s.enemies.filter((a) => this.fair(a) && dist(a, hero) === 1))
          : p.style === 'shoot' && has(hero, 'ricochet') ? near(s.enemies.filter((a) => this.fair(a) && this.heroSees(cell(a)))) : null;
        if (next) this.swing(next, { ...p, adv: 0 });
      } else if (hit && standing() && has(hero, 'shieldbreaker') && !HEAVY.has(e.type)) this.shove(e);
    }
    /* Почему до дальней клетки не достать; null — достанет. */
    outOfReach(p) {
      const { hero } = this.s;
      const { gear } = this;
      const d = dist(p, hero);
      const c = cell(p);
      if (hero.kind === 'bow') {
        if (d > gear.range) return 'out_of_range';
      } else {
        const mid = { x: (p.x + hero.x) / 2, y: (p.y + hero.y) / 2 };
        if (gear.reach < 2 || d !== 2 || (p.x !== hero.x && p.y !== hero.y)) return 'not_adjacent';
        const m = cell(mid);
        if (this.tiles[m] === WALL || this.who[m] || (this.solid(m) && !this.isPit(m))) return 'no_sight';
      }
      if (!this.heroSees(c)) return 'no_sight';
      const e = this.who[c];
      if (!e || e.disguised) return 'no_target'; // мимика ничем не выдаём
      if (!e.id) return e.type === 'npc' ? 'npc' : 'dragon';
      return this.walled(e) ? 'no_sight' : null;
    }

    // ----- толчки -----

    /* Герой толкает врага от себя: сдвиг, падение или столкновение. false — враг устоял. */
    shove(e) {
      const { hero } = this.s;
      const [dx, dy] = [Math.sign(e.x - hero.x), Math.sign(e.y - hero.y)];
      const to = { x: e.x + dx, y: e.y + dy };
      const ok = this.contest('hero', e.id, strOf(hero) + bonusOf(hero.level) + this.gear.push, statsOf(e).str);
      this.emit({ kind: 'push', who: 'hero', target: e.id, to: xy(to), success: ok });
      e.hurt = true;
      if (!ok) return false;
      if (this.canShove(to)) this.shoved(e, to);
      else this.collide(e, to, 'hero');
      return true;
    }
    /* Враг действительно сдвинулся. */
    shoved(e, to) {
      const from = xy(e);
      this.place(e, to);
      this.emit({ kind: 'move', who: e.id, from, to: xy(to), how: 'pushed' });
      const c = cell(to);
      if (this.dropAt(c)) {
        this.emit({ kind: 'fall', who: e.id, x: to.x, y: to.y });
        this.kill(e, 'fall');
        return;
      }
      // Замах громилы привязан к месту: сдвинули — удар сорван.
      if (e.telegraph && e.telegraph.attack === 'smash') e.telegraph = null;
      this.openDoor(c, e.id, 'open');
      if (this.isTrap(c)) this.hurtEnemy(e, this.dice('damage', 'spikes', e.id, R.SPIKES), 'spikes', 'spikes');
    }
    stagger(being) {
      if (being.hp <= 0 || this.s.over) return;
      being.staggered = true;
      this.emit({ kind: 'stagger', who: being === this.s.hero ? 'hero' : being.id });
    }
    /* Кто помешает толчку; призрак внутри стены — это просто стена. */
    inTheWay(c) {
      const b = this.who[c];
      return b && !(b.type === 'ghost' && this.tiles[c] === WALL) ? b : null;
    }
    /* Толкнули в преграду: урон и помеха на следующую атаку. being — враг или герой, by — 'hero' или враг. */
    collide(being, to, by) {
      const mine = being === this.s.hero;
      const id = mine ? 'hero' : being.id;
      const c = cell(to);
      const other = this.inTheWay(c);
      const o = this.obj[c];
      const foe = other && other.id ? other : null;
      const into = foe ? 'enemy' : this.tiles[c] === WALL && !other ? 'wall' : 'object';
      const target = foe ? foe.id : other ? other.type : into === 'object' ? o.type : null;
      this.emit({ kind: 'collide', who: id, into, x: to.x, y: to.y, target });
      const plus = by === 'hero' ? this.gear.might : 0;
      const slam = (who) => {
        const amount = this.dice('damage', 'collide', who === this.s.hero ? 'hero' : who.id, R.PUSH.collide, plus);
        if (who === this.s.hero) this.hurtHero(amount, by.type, by.id);
        else this.hurtEnemy(who, amount, 'collide', by === 'hero' ? 'hero' : by.id);
      };
      if (!other && o && (FRAGILE.has(o.type) || o.type === 'oil_barrel')) { // разбилось — клетка свободна
        if (o.type === 'oil_barrel') this.removeObject(o);
        else this.smashObject(o);
        if (mine) this.throwHero(to, 'pushed');
        else this.shoved(being, to);
        if (o.type === 'oil_barrel') this.spill(o, to);
      }
      slam(being);
      if (foe && !this.s.over) slam(foe);
      if (this.s.over) return;
      if (!other && o && o.type === 'brazier') {
        this.scorch(cell(being), R.FIRE.turns);
        for (const d of STEP) this.igniteOil(cell(being) + d);
      }
      this.stagger(being);
    }
    /* Ящик или урна разбиты: щебень и содержимое. */
    smashObject(o) {
      const { type } = o;
      this.changeObject(o, 'rubble');
      this.emit({ kind: 'break', ...xy(o), what: type });
      this.find({ ...xy(o), type });
    }
    /* Бочка разбилась: лужа на клетке at и на свободных соседних, содержимое — герою. Бочки на карте уже нет. */
    spill(barrel, at, lit = false) {
      this.emit({ kind: 'break', ...xy(at), what: 'oil_barrel' });
      const c = cell(at);
      const free = (n) => this.tiles[n] === FLOOR && !this.obj[n];
      const cells = [c, ...STEP.map((d) => c + d).filter((n) => !this.who[n])].filter(free);
      for (const n of cells) {
        const o = { type: 'oil_puddle', ...point(n), blocks: false, opaque: false };
        this.s.map.objects.push(o);
        this.obj[n] = o;
      }
      if (cells.length) this.emit({ kind: 'spill', cells: cells.map(point) });
      this.find({ ...xy(at), type: 'oil_barrel' });
      if (lit) this.scorch(c, R.FIRE.turns);
      for (const n of cells) if (lit || this.fire[n]) this.igniteOil(n);
    }
    /* Бочка катится до первой преграды. true — сдвинулась или разбилась. */
    rollBarrel(o, dx, dy) {
      const from = xy(o);
      const path = [];
      let at = from;
      let hit = 'none';
      let target = null;
      let struck = null;
      this.removeObject(o);
      for (;;) {
        const to = { x: at.x + dx, y: at.y + dy };
        const c = cell(to);
        const b = this.inTheWay(c);
        const q = this.obj[c];
        if (b) {
          if (b.id) { hit = 'enemy'; target = b.id; struck = b; }
          break;
        }
        if (this.dropAt(c)) { path.push(to); at = to; hit = 'pit'; break; }
        if (this.tiles[c] === WALL) { hit = 'wall'; break; }
        if (this.solid(c)) {
          hit = q.type === 'brazier' ? 'fire' : 'object';
          target = q.type;
          struck = FRAGILE.has(q.type) ? q : null;
          break;
        }
        path.push(to);
        at = to;
        if (this.fire[c]) { hit = 'fire'; break; }
      }
      this.emit({ kind: 'roll', what: 'oil_barrel', from, to: xy(at), path: path.map(xy), hit, target });
      for (const p of path) this.openDoor(cell(p), 'hero', 'open');
      if (hit === 'pit') return true;
      if (hit === 'none') { // встала целой; на вещи и ловушки не встаёт
        const spot = [from, ...path].reverse().find((p) => !this.obj[cell(p)] || OBJECTS[this.obj[cell(p)].type].decor) || from;
        this.clearDecor(cell(spot));
        o.x = spot.x;
        o.y = spot.y;
        this.s.map.objects.push(o);
        this.obj[cell(o)] = o;
        return dist(o, from) > 0;
      }
      if (hit === 'enemy') {
        const under = this.tiles[cell(struck)] === FLOOR ? xy(struck) : at;
        this.hurtEnemy(struck, this.dice('damage', 'barrel', struck.id, R.PUSH.barrel), 'barrel', 'hero');
        if (!this.s.over) this.spill(o, under);
        return true;
      }
      if (struck) this.smashObject(struck);
      this.spill(o, at, hit === 'fire');
      return true;
    }
    clearDecor(c) {
      const o = this.obj[c];
      if (o && OBJECTS[o.type].decor) this.removeObject(o);
    }
    shiftCrate(o, dx, dy) {
      const from = xy(o);
      const to = { x: o.x + dx, y: o.y + dy };
      const c = cell(to);
      const { exit } = this.s.map;
      const q = this.obj[c];
      const free = this.dropAt(c) || (this.tiles[c] === FLOOR && (!q || OBJECTS[q.type].decor) && !(exit && dist(exit, to) === 0));
      if (this.who[c] || !free) {
        this.emit({ kind: 'message', id: 'shove_blocked', what: o.type });
        return false;
      }
      const fell = this.dropAt(c);
      if (fell) this.removeObject(o);
      else {
        this.clearDecor(c);
        this.obj[cell(o)] = null;
        o.x = to.x;
        o.y = to.y;
        this.obj[c] = o;
      }
      this.fov = null;
      this.emit({ kind: 'shift', what: o.type, from, to, fell });
      return true;
    }

    // ----- тайник -----

    pullLever() {
      const { map } = this.s;
      const { lever, entry } = map.secret;
      map.secret = { ...map.secret, open: true };
      map.tiles = map.tiles.slice();
      map.tiles[cell(entry)] = FLOOR;
      this.tiles = map.tiles;
      this.fov = null;
      const above = { x: entry.x, y: entry.y - 1 }; // стена над входом теперь видна фасадом
      const walls = map.walls.filter((q) => dist(q, entry) > 0)
        .map((q) => (dist(q, lever) === 0 ? { ...q, overlay: 'wall_lever_on' } : q));
      if (this.tiles[cell(above)] === WALL && !walls.some((q) => dist(q, above) === 0)) {
        walls.push({ ...above, front: Content.WALLS.fronts[0].id, overlay: null });
      }
      map.walls = walls;
      this.emit({ kind: 'secret', lever: xy(lever), entry: xy(entry) });
    }

    // ----- приёмы врагов -----

    /* Удар врага по герою. false — вплотную уже бьют трое. */
    strike(e, { ranged = false, adv = 0, hold = false } = {}) {
      const { hero } = this.s;
      if (!ranged) {
        if (!this.strikers.has(e.id) && this.strikers.size >= R.AI.maxMelee) return false;
        this.strikers.add(e.id);
      }
      this.fought = true;
      const st = statsOf(e);
      this.emit({ kind: 'attack', who: e.id, target: 'hero', style: ranged ? 'shoot' : 'melee', from: xy(e), to: xy(hero) });
      const outcome = this.attackRoll(e.id, 'hero', st.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), this.heroAc(ranged), this.edge(e, adv));
      if (outcome === 'miss') {
        if (ranged && this.gear.mirror !== null) {
          this.hurtEnemy(e, this.dice('damage', 'hero', e.id, st.dmg, this.gear.mirror), 'reflect', 'hero');
        } else if (!ranged) this.prick(e);
        return true;
      }
      const [n, sides, plus] = e.type === 'rats' && e.hp * 2 <= e.maxHp ? st.weakDmg : st.dmg;
      const amount = this.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]);
      this.hurtHero(amount, e.type, e.id);
      if (this.s.over) return true;
      if (hold && hero.heldBy === null) {
        hero.heldBy = e.id;
        this.emit({ kind: 'grab', who: e.id, target: 'hero' });
      }
      if (e.type === 'garrick' && hero.potions > 0) {
        hero.potions--;
        e.stolen++;
        e.mode = 'flee';
        e.steps = 0;
        this.emit({ kind: 'steal', who: e.id, item: 'potion', count: 1 });
      }
      if (!ranged) this.prick(e);
      return true;
    }
    heroAc(ranged) {
      const { hero } = this.s;
      return hero.ac + (ranged ? this.gear.ranged + (has(hero, 'arrowbane') ? R.FEATS.arrowbane.ac : 0) : 0);
    }
    /* Шипастый щит. */
    prick(e) {
      if (this.gear.thorns && e.hp > 0) this.hurtEnemy(e, this.gear.thorns, 'thorns', 'hero');
    }

    shoveHero(e, to) {
      const { hero } = this.s;
      this.fought = true;
      const ok = this.contest(e.id, 'hero', statsOf(e).str, strOf(hero) + bonusOf(hero.level));
      this.emit({ kind: 'push', who: e.id, target: 'hero', to: xy(to), success: ok });
      if (!ok) return;
      if (this.canShove(to)) this.throwHero(to, 'pushed');
      else this.collide(hero, to, e);
    }
    /* Героя сдвинули не по его воле. */
    throwHero(to, how) {
      const { hero } = this.s;
      const from = xy(hero);
      if (hero.heldBy !== null) {
        this.emit({ kind: 'release', who: hero.heldBy, target: 'hero' });
        hero.heldBy = null;
      }
      this.place(hero, to);
      this.emit({ kind: 'move', who: 'hero', from, to: xy(to), how });
      if (this.dropAt(cell(to))) return this.fallHero(from);
      this.enterCell();
    }
    fallHero(back) {
      const { hero } = this.s;
      this.emit({ kind: 'fall', who: 'hero', x: hero.x, y: hero.y });
      this.hurtHero(this.dice('damage', 'fall', 'hero', R.FALL), 'fall', 'fall');
      if (this.s.over) return;
      if (this.s.floor >= M.MAX_FLOOR) { // ниже ничего нет — выбирается обратно
        const at = xy(hero);
        this.place(hero, back);
        this.emit({ kind: 'move', who: 'hero', from: at, to: xy(back), how: 'walk' });
        return;
      }
      this.changeFloor('fall');
    }
    /* Что происходит с героем на новой клетке. */
    enterCell() {
      const { hero } = this.s;
      const c = cell(hero);
      this.openDoor(c, 'hero', 'open');
      if (this.isTrap(c)) this.hurtHero(this.dice('damage', 'spikes', 'hero', R.SPIKES), 'spikes', 'spikes');
      const o = this.obj[c];
      if (!this.s.over && o && o.type === 'medicine') {
        this.s.story = Story.takeMedicine(this.s.story);
        this.removeObject(o);
        this.emit({ kind: 'item', item: 'medicine' });
      }
    }
    removeObject(o) {
      const list = this.s.map.objects;
      list.splice(list.indexOf(o), 1);
      if (this.obj[cell(o)] === o) this.obj[cell(o)] = null;
      if (o.opaque) this.fov = null;
    }
    changeObject(o, type) {
      if (o.opaque !== OBJECTS[type].opaque) this.fov = null;
      o.type = type;
      o.blocks = OBJECTS[type].blocks;
      o.opaque = OBJECTS[type].opaque;
    }

    telegraph(e, attack, cells, delay) {
      e.telegraph = { attack, cells, in: delay };
      this.emit({ kind: 'telegraph', who: e.id, attack, cells: cells.map(xy), in: delay });
    }
    resolveTelegraph(e) {
      const { attack, cells } = e.telegraph;
      e.telegraph = null;
      this.emit({ kind: 'strike', who: e.id, attack, cells: cells.map(xy) });
      if (attack === 'smash') this.smash(e, cells);
      else if (attack === 'lightning') this.lightning(e, cells);
      else this.chain(e, cells);
    }
    smash(e, cells) {
      const { hero } = this.s;
      const st = statsOf(e);
      let hit = false;
      const adv = this.edge(e);
      if (cells.some((p) => dist(p, hero) === 0)) {
        this.fought = true;
        const outcome = this.attackRoll(e.id, 'hero', st.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), this.heroAc(false), adv);
        hit = outcome !== 'miss';
        if (hit) {
          const [n, sides, plus] = st.dmg;
          this.hurtHero(this.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), 'brute', e.id);
        }
        if (!this.s.over) this.prick(e);
      }
      if (!hit) e.open = true;
    }
    lightning(e, cells) {
      const S = R.SHAMAN;
      e.cd = S.lightningCooldown;
      const total = this.dice('damage', e.id, 'area', S.lightning);
      const inside = new Set(cells.map(cell));
      const suffer = (id, bonus) => (this.check(id, e.id, 'save', bonus, S.lightningDc) ? Math.floor(total / 2) : total);
      if (inside.has(cell(this.s.hero))) {
        this.hurtHero(Math.floor(suffer('hero', dexOf(this.s.hero)) * this.gear.lightning), 'lightning', e.id);
        if (this.s.over) return;
      }
      for (const a of this.s.enemies.filter((q) => inside.has(cell(q)))) {
        if (a.type === 'ghost' && this.tiles[cell(a)] === WALL) continue;
        this.hurtEnemy(a, suffer(a.id, statsOf(a).dex), 'lightning', e.id);
      }
      for (const c of inside) this.igniteOil(c);
    }
    chain(e, cells) {
      const { hero } = this.s;
      const at = cells.findIndex((p) => dist(p, hero) === 0);
      if (at < 0) return;
      this.fought = true;
      const outcome = this.attackRoll(e.id, 'hero', statsOf(e).atk, this.heroAc(true), this.edge(e));
      if (outcome === 'miss') return;
      const [n, sides, plus] = R.BOSS.chain;
      this.hurtHero(this.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), 'chain', e.id);
      if (this.s.over) return;
      const to = cells.slice(0, at).find((p) => this.canShove(p) && !this.dropAt(cell(p)));
      if (!to) return;
      this.emit({ kind: 'pull', who: e.id, target: 'hero', from: xy(hero), to: xy(to) });
      this.throwHero(to, 'pulled');
    }

    healEnemy(e, ally, dice) {
      this.restore(ally, this.dice('heal', e.id, ally.id, dice), 'shaman', e.id);
    }
    buff(e, ally, turns) {
      ally.buff = turns;
      this.emit({ kind: 'buff', who: e.id, target: ally.id, turns });
    }
    callRats(e, burrow) {
      const pass = (c) => this.tiles[c] === FLOOR && !this.solid(c) && !this.isTrap(c) && !this.fire[c] && !this.who[c];
      const spot = STEP.map((s) => cell(burrow) + s).find(pass);
      if (spot === undefined) return false;
      this.spawn('rats', point(spot), 'burrow', { brood: e.id, xp: 0 });
      return true;
    }
    escape(e) {
      this.emit({ kind: 'escape', who: e.id, item: 'potion', count: e.stolen });
      this.remove(e);
    }

    reveal(e, crit) {
      e.disguised = null;
      e.mode = 'chase';
      this.fov = null;
      this.emit({ kind: 'reveal', who: e.id, x: e.x, y: e.y, crit });
    }

    // ----- огонь и зараза -----

    ignite(cells, turns) {
      const lit = [];
      for (const c of cells) {
        if (this.tiles[c] !== FLOOR || this.fire[c]) continue;
        this.fire[c] = 1;
        this.s.fires.push({ ...point(c), left: turns });
        lit.push(point(c));
      }
      if (!lit.length) return;
      this.anyFire = true;
      this.emit({ kind: 'fire', cells: lit });
      for (const p of lit) this.igniteOil(cell(p));
      for (const body of this.s.corpses.filter((k) => this.fire[cell(k)])) this.dropCorpse(body, 'burned');
    }
    /* Поджечь клетку; если уже горит — не меньше чем на turns. */
    scorch(c, turns) {
      const old = this.s.fires.find((f) => cell(f) === c);
      if (old) old.left = Math.max(old.left, turns);
      else this.ignite([c], turns);
    }
    /* Лужа вспыхивает на месте, бочка — вместе с соседними клетками. */
    igniteOil(c) {
      const o = this.obj[c];
      if (!o || (o.type !== 'oil_puddle' && o.type !== 'oil_barrel')) return;
      this.removeObject(o);
      const cells = [c];
      if (o.type === 'oil_barrel') {
        this.emit({ kind: 'break', x: o.x, y: o.y, what: 'oil_barrel' });
        for (const s of STEP) if (!this.solid(c + s) || this.obj[c + s].type === 'oil_barrel') cells.push(c + s);
      }
      this.fire[c] = 0; // клетка могла уже гореть: масло продлевает огонь
      this.s.fires = this.s.fires.filter((f) => cell(f) !== c);
      this.ignite(cells, R.FIRE.turns);
    }
    infect(c) {
      if (this.tiles[c] !== FLOOR) return;
      const old = this.s.infection.find((f) => cell(f) === c);
      if (old) { old.left = R.MICROBE.infectTurns; return; }
      this.infected[c] = 1;
      this.s.infection.push({ ...point(c), left: R.MICROBE.infectTurns });
      this.emit({ kind: 'infect', cells: [point(c)] });
    }

    // ----- конец хода -----

    endTurn() {
      const { s } = this;
      const order = s.enemies.slice().sort((a, b) => dist(a, s.hero) - dist(b, s.hero) || a.id - b.id);
      if (this.fought) this.fightNoise();
      for (const e of order) {
        if (s.over || this.moved) return;
        if (e.hp > 0 && this.who[cell(e)] === e) AI.takeTurn(this, e);
      }
      if (s.over || this.moved) return;
      if (this.fought) this.fightNoise();
      this.dragonTurn();
      this.burn();
      if (s.over) return;
      this.sicken();
      if (s.over) return;
      for (const body of s.corpses.filter((k) => k.eaten >= R.RATS.eatTurns)) this.dropCorpse(body, 'eaten');
      s.turn++;
    }
    /* Шум боя один на ход, где бы сколько ни били. */
    fightNoise() {
      if (this.noisy) return;
      this.noisy = true;
      this.noise(this.s.hero, R.NOISE.fight, 'fight');
    }
    burn() {
      const { s } = this;
      if (!s.fires.length) return;
      const standing = [s.hero, ...s.enemies].filter((b) => this.fire[cell(b)]);
      for (const b of standing) {
        if (b === s.hero) this.hurtHero(this.dice('damage', 'fire', 'hero', R.FIRE.damage), 'fire', 'fire');
        else if (b.hp > 0) this.hurtEnemy(b, this.dice('damage', 'fire', b.id, R.FIRE.damage), 'fire', 'fire');
        if (s.over) return;
      }
      for (const body of s.corpses.filter((k) => this.fire[cell(k)])) this.dropCorpse(body, 'burned');
      const burning = s.fires.slice(); // огонь перекидывается на соседнее масло
      const out = [];
      for (const f of burning) if (--f.left <= 0) out.push(xy(f));
      if (out.length) {
        s.fires = s.fires.filter((f) => f.left > 0);
        for (const p of out) this.fire[cell(p)] = 0;
        this.emit({ kind: 'fire_out', cells: out });
      }
      for (const f of burning) for (const d of STEP) this.igniteOil(cell(f) + d);
    }
    sicken() {
      const { s } = this;
      if (!s.infection.length) return;
      if (this.infected[cell(s.hero)]) {
        this.hurtHero(this.dice('damage', 'infection', 'hero', R.MICROBE.infect), 'infection', 'infection');
      }
      for (const f of s.infection) f.left--;
      s.infection = s.infection.filter((f) => f.left > 0);
      this.infected.fill(0);
      for (const f of s.infection) this.infected[cell(f)] = 1;
    }

    /* Вылеченный дракошка раз в несколько ходов выжигает линию к ближайшему микробу. Героя не трогает. */
    dragonTurn() {
      const { s } = this;
      const dragon = s.map.dragon;
      const germs = s.enemies.filter((e) => e.type === 'microbe');
      if (!dragon || s.story.dragon !== 'cured' || !germs.length) return;
      if (s.dragonFire) {
        const cells = s.dragonFire;
        s.dragonFire = null;
        this.emit({ kind: 'strike', who: 'dragon', attack: 'dragon_fire', cells: cells.map(xy) });
        const inside = new Set(cells.map(cell));
        const hit = germs.filter((e) => inside.has(cell(e)));
        if (hit.length) {
          const total = this.dice('damage', 'dragon', 'area', R.DRAGON.fire);
          for (const e of hit) this.hurtEnemy(e, total, 'dragon_fire', 'dragon');
        }
        const clean = s.infection.filter((f) => inside.has(cell(f)));
        if (clean.length) {
          s.infection = s.infection.filter((f) => !inside.has(cell(f)));
          for (const f of clean) this.infected[cell(f)] = 0;
          this.emit({ kind: 'cleanse', cells: clean.map(xy) });
        }
      }
      if (--s.dragonCd > 0) return;
      s.dragonCd = R.DRAGON.every;
      const near = s.enemies.filter((e) => e.type === 'microbe')
        .sort((a, b) => dist(a, dragon) - dist(b, dragon) || a.id - b.id)[0];
      if (!near) return;
      s.dragonFire = this.ray(dragon, near);
      this.emit({ kind: 'telegraph', who: 'dragon', attack: 'dragon_fire', cells: s.dragonFire.map(xy), in: 1 });
    }
    /* Клетки по прямой от a через b до стены. */
    ray(a, b) {
      const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      const cells = [];
      for (let i = 1; i < W + H; i++) {
        const p = { x: Math.round(a.x + (b.x - a.x) * i / n), y: Math.round(a.y + (b.y - a.y) * i / n) };
        if (!M.inside(p.x, p.y) || this.tiles[cell(p)] === WALL) break;
        cells.push(p);
      }
      return cells;
    }

    // ----- этажи, отдых, сюжет -----

    changeFloor(by) {
      const { s } = this;
      s.floor++;
      s.hero.heldBy = null;
      s.hero.surge = false;
      if (has(s.hero, 'lucky')) s.hero.rerolls = R.FEATS.lucky.rerolls;
      setFloor(s, prepareMap(M.generate(s.seed, s.floor), s), this);
      this.index();
      this.moved = true;
      this.emit({ kind: 'floor', floor: s.floor, by });
    }
    shortRest() {
      const { hero } = this.s;
      this.emit({ kind: 'rest', type: 'short' });
      while (hero.hitDice > 0 && hero.maxHp - hero.hp >= R.HERO.restMissing) {
        hero.hitDice--;
        this.restore(hero, this.dice('heal', 'hero', 'hero', [1, R.HERO.hitDie, R.HERO.con], 0, { hitDie: true }), 'rest', 'hero');
      }
      this.refresh();
    }
    refresh() {
      const { hero } = this.s;
      hero.secondWind = hero.level >= R.HERO.windLevel ? 2 : 1;
      hero.actionSurge = hero.level >= R.HERO.surgeLevel ? 1 : 0;
    }
    storyStep() {
      const { s } = this;
      const { dragon } = s.map;
      if (!dragon || s.over || s.enemies.some((e) => e.type === 'boss')) return;
      const met = Story.meetDragon(s.story, dragon, s.hero, (x, y) => {
        const c = y * W + x;
        return M.inside(x, y) && this.tiles[c] === FLOOR && !this.solid(c) && !this.who[c];
      });
      s.story = met.run;
      if (!met.event) return;
      this.emit({ kind: 'story', id: met.event });
      if (met.event === 'sick') return this.finish('win', 'sick', 'dragon');
      dragon.type = 'dragon';
      s.dragonCd = R.DRAGON.every;
      this.spawn('microbe', met.run.microbe, 'story');
    }
  }

  // ---------- создание ----------

  const bitStats = () => ({ hp: R.MICROBE_BIT.hp, maxHp: R.MICROBE_BIT.hp, xp: R.MICROBE_BIT.xp });

  function makeEnemy(s, src, rng) {
    const st = R.ENEMIES[src.type];
    const asleep = src.type !== 'boss' && rng.chance(R.AI.sleepChance);
    const e = {
      id: s.nextId++, type: src.type, x: src.x, y: src.y, hp: st.hp, maxHp: st.hp, xp: st.xp,
      mode: asleep ? 'sleep' : 'patrol', base: asleep ? 'sleep' : 'patrol',
      home: xy(src), goal: null, stuck: 0, patience: 0, searchLeft: 0, hurt: false,
      telegraph: null, buff: 0, cd: 0, staggered: false,
    };
    if (src.pack !== undefined) e.pack = src.pack;
    if (src.type === 'rats') e.scents = [];
    if (src.type === 'mimic') Object.assign(e, { disguised: src.disguise || 'chest', disguise: src.disguise || 'chest', mode: 'sleep', base: 'sleep' });
    if (src.type === 'shieldbearer') e.facing = src.facing === undefined ? rng.int(0, 3) : src.facing;
    if (src.type === 'shaman') Object.assign(e, { healCd: 0, buffCd: 0, retreated: false });
    if (src.type === 'garrick') Object.assign(e, { stolen: 0, offered: false, dealLeft: 0, steps: 0 });
    if (src.type === 'boss') e.free = false;
    if (src.type === 'slime') e.rested = false;
    if (src.type === 'brute') e.open = false;
    return e;
  }

  /* Копия карты с поправкой на сюжет; клетки — обычный массив, чтобы переживать JSON. */
  function prepareMap(map, s) {
    const out = { ...map, tiles: Array.from(map.tiles), objects: map.objects.map((o) => ({ ...o })) };
    if (s.story.medicine) out.objects = out.objects.filter((o) => o.type !== 'medicine');
    if (out.dragon) out.dragon = { ...out.dragon };
    delete out.enemies; // живут в state.enemies
    delete out.boss;
    out.spawn = [...(map.enemies || []), map.boss].filter(Boolean);
    return out;
  }

  function setFloor(s, map, rng) {
    const { spawn } = map;
    delete map.spawn;
    s.map = map;
    s.hero.x = map.start.x;
    s.hero.y = map.start.y;
    s.enemies = spawn.map((e) => makeEnemy(s, e, rng));
    s.corpses = [];
    s.fires = [];
    s.infection = [];
    s.dragonFire = null;
    s.dragonCd = 0;
    s.itemFound = false; // была ли вещь в сундуках этажа
    s.exitOpen = false;
  }

  /* options.kind — sword | bow; options.map — готовая карта вместо сгенерированной, options.floor — её этаж (для тестов и проб). */
  function createRun(seed, options = {}) {
    const max = R.HERO.baseHp + R.HERO.con;
    const kind = options.kind === 'bow' ? 'bow' : 'sword';
    const s = {
      seed: String(seed), rng: M.hashString(String(seed) + '|combat') | 0, floor: options.floor || 1, turn: 0, nextId: 1,
      over: null, story: Story.newRun(),
      hero: {
        kind, x: 0, y: 0, hp: max, maxHp: max, level: 1, xp: 0, ac: 0, hitDice: 1,
        secondWind: 1, actionSurge: 0, surge: false, potions: R.HERO.potions, heldBy: null,
        gold: 0, gear: Items.startGear(kind), feats: [], rerolls: 0, staggered: false, freeStep: false,
      },
      choices: [], foes: 0, itemFound: false, exitOpen: false,
      map: null, enemies: [], corpses: [], fires: [], infection: [], dragonFire: null, dragonCd: 0,
    };
    s.hero.ac = Items.stats(s.hero).ac;
    const rng = { // тот же генератор, что в мире, но до его появления
      chance: (p) => World.prototype.next.call({ s }) < p,
      int: (lo, hi) => lo + Math.floor(World.prototype.next.call({ s }) * (hi - lo + 1)),
    };
    setFloor(s, prepareMap(options.map || M.generate(s.seed, s.floor), s), rng);
    return s;
  }

  /* Меняющиеся части копируются. Общие (клетки, комнаты, стены, тайник, вещи, черты, очередь выбора)
   * никогда не правятся на месте, только заменяются целиком. */
  function clone(s) {
    const { map } = s;
    return {
      ...s, over: s.over && { ...s.over }, story: { ...s.story }, hero: { ...s.hero },
      map: { ...map, objects: map.objects.map((o) => ({ ...o })), dragon: map.dragon ? { ...map.dragon } : map.dragon },
      enemies: s.enemies.map((e) => ({ ...e, telegraph: e.telegraph && { ...e.telegraph } })),
      corpses: s.corpses.map((k) => ({ ...k })),
      fires: s.fires.map((f) => ({ ...f })),
      infection: s.infection.map((f) => ({ ...f })),
    };
  }

  // ---------- действия героя: true — ход потрачен, false — отказ, FREE — сделано, но ход не потрачен ----------

  const FREE = 'free';
  const STEP_LEFT = 'step'; // толчок сделан, за ним может быть шаг

  const refuse = (w, reason, a) => {
    w.emit(a && a.x !== undefined ? { kind: 'invalid', reason, x: a.x, y: a.y } : { kind: 'invalid', reason });
    return false;
  };
  const adjacent = (w, a) => Number.isInteger(a.x) && Number.isInteger(a.y) && M.inside(a.x, a.y) && dist(a, w.s.hero) === 1;

  const atLever = (w, a) => !!w.s.map.secret && dist(w.s.map.secret.lever, a) === 0;
  function lever(w, a) {
    if (w.s.map.secret.open) return refuse(w, 'lever_used', a);
    w.pullLever();
    return true;
  }

  /* Удар издали по сундуку, двери или шкафу: мимик это или нет, станет видно только теперь. */
  function probe(w, a) {
    const c = cell(a);
    if (w.who[c]) {
      w.assault(w.who[c]);
      return true;
    }
    const { hero } = w.s;
    w.emit({ kind: 'attack', who: 'hero', target: null, style: hero.kind === 'bow' ? 'shoot' : 'melee', from: xy(hero), to: xy(a) });
    w.emit({ kind: 'message', id: 'arrow_wasted', ...xy(a), what: w.obj[c].type });
    w.fought = true; // шумит как бой
    return true;
  }

  function bite(w, e) {
    w.reveal(e, false);
    w.strike(e, { hold: true });
    return w.s.hero.heldBy === e.id;
  }

  function armorOf(e, from) {
    const st = statsOf(e);
    if (e.type === 'shieldbearer') return AI.dirTo(e, from, e.facing) === e.facing ? st.ac : st.sideAc;
    return e.type === 'boss' && e.free ? st.freeAc : st.ac;
  }

  const ACTIONS = {
    move(w, a) {
      const { s } = w;
      const { hero } = s;
      if (!adjacent(w, a)) return refuse(w, 'not_adjacent', a);
      const c = cell(a);
      const being = w.who[c];
      const o = w.obj[c];
      if (being) {
        if (being.disguised) { bite(w, being); return true; }
        if (being.mode === 'deal') {
          w.emit({ kind: 'deal', who: being.id, accepted: true });
          w.eliteLoot(being);
          w.remove(being);
          w.gainXp(being.xp);
          return true;
        }
        return refuse(w, being.id ? 'enemy' : being.type === 'npc' ? 'npc' : 'dragon', a);
      }
      if (atLever(w, a)) return lever(w, a);
      const drop = w.isPit(c);
      if (w.tiles[c] === CHASM) return refuse(w, 'chasm', a);
      if (w.tiles[c] !== FLOOR) return refuse(w, 'wall', a);
      if (drop && !a.confirm) return refuse(w, 'pit', a);
      if (hero.heldBy !== null) {
        if (!w.check('hero', hero.heldBy, 'check', mainOf(hero) + bonusOf(hero.level), R.MIMIC.escapeDc, { check: 'escape' })) {
          w.emit({ kind: 'message', id: 'held' });
          return true;
        }
        w.emit({ kind: 'release', who: hero.heldBy, target: 'hero' });
        hero.heldBy = null;
      }
      if (o && o.type === 'chest') {
        w.openChest(o);
        return true;
      }
      if (o && SEARCHABLE.has(o.type)) {
        if (o.searched) return refuse(w, 'searched', a);
        o.searched = true;
        w.emit({ kind: 'search', x: a.x, y: a.y, what: o.type });
        w.find(o);
        return true;
      }
      if (w.solid(c) && !drop) return refuse(w, o.type, a);
      // Постоял рядом с мимиком и уходит — тот хватает.
      for (const step of STEP) {
        const e = w.who[cell(hero) + step];
        if (e && e.disguised && dist(e, a) > 1 && (bite(w, e) || s.over)) return true;
      }
      const from = xy(hero);
      w.place(hero, a);
      w.emit({ kind: 'move', who: 'hero', from, to: xy(a), how: 'walk' });
      if (drop) w.fallHero(from);
      else w.enterCell();
      return true;
    },

    attack(w, a) {
      if (!adjacent(w, a)) {
        const why = Number.isInteger(a.x) && Number.isInteger(a.y) && M.inside(a.x, a.y) && dist(a, w.s.hero) > 0
          ? w.outOfReach(a) : 'not_adjacent';
        if (why === 'no_target' && w.suspect(cell(a))) return probe(w, a);
        if (why) return refuse(w, why, a);
        w.assault(w.who[cell(a)]);
        return true;
      }
      const c = cell(a);
      const { hero } = w.s;
      const being = w.who[c];
      if (being && !being.id) return refuse(w, being.type === 'npc' ? 'npc' : 'dragon', a);
      if (being) {
        if (being.type === 'ghost' && w.tiles[c] === WALL) {
          w.emit({ kind: 'attack', who: 'hero', target: being.id, style: 'melee', from: xy(hero), to: xy(a) });
          w.emit({ kind: 'message', id: 'immune', who: being.id });
          w.fought = true;
        } else w.assault(being);
        return true;
      }
      if (atLever(w, a)) return lever(w, a);
      w.emit({ kind: 'attack', who: 'hero', target: null, style: 'melee', from: xy(hero), to: xy(a) });
      const bodies = w.s.corpses.filter((k) => cell(k) === c);
      if (bodies.length) {
        w.ignite([c], R.FIRE.corpseTurns);
        return true;
      }
      const o = w.obj[c];
      const type = o ? o.type : null;
      if (type === 'door') {
        w.openDoor(c, 'hero', 'broken');
        w.removeObject(o);
        w.noise(hero, R.NOISE.door, 'door');
        return true;
      }
      if (type === 'column') {
        w.changeObject(o, 'column_broken');
        w.emit({ kind: 'break', x: a.x, y: a.y, what: type });
        w.noise(hero, R.NOISE.column, 'column');
        return true;
      }
      if (type === 'oil_barrel') {
        w.removeObject(o);
        w.spill(o, a);
      } else if (FRAGILE.has(type)) w.smashObject(o);
      else if (type === 'burrow') {
        w.changeObject(o, 'rubble');
        w.emit({ kind: 'break', x: a.x, y: a.y, what: type });
      } else w.emit({ kind: 'message', id: 'attack_empty' });
      w.fought = true; // шумит как бой
      return true;
    },

    push(w, a) {
      if (!adjacent(w, a)) return refuse(w, 'not_adjacent', a);
      const { hero } = w.s;
      const e = w.who[cell(a)];
      if (e && !e.id) return refuse(w, e.type === 'npc' ? 'npc' : 'dragon', a);
      w.fought = true;
      let ok = false; // шаг даёт только удавшийся толчок
      if (!e) {
        const o = w.obj[cell(a)];
        const [dx, dy] = [a.x - hero.x, a.y - hero.y];
        if (o && o.type === 'oil_barrel') ok = w.rollBarrel(o, dx, dy);
        else if (o && o.type === 'crate') ok = w.shiftCrate(o, dx, dy);
        else w.emit({ kind: 'message', id: 'no_target' });
      } else if (e.disguised) bite(w, e);
      else if (HEAVY.has(e.type)) w.emit({ kind: 'message', id: 'shove_blocked', who: e.id });
      else ok = w.shove(e);
      return ok ? STEP_LEFT : true;
    },

    /* Ответ на выбор: хода не тратит. */
    choose(w, a) {
      const { s } = w;
      const { hero } = s;
      const choice = s.choices[0];
      if (!choice) return refuse(w, 'no_choice');
      const option = Number.isInteger(a.index) ? choice.options[a.index] : undefined;
      if (option === undefined) return refuse(w, 'bad_choice');
      if (choice.kind === 'item' && !Items.modes(hero, option).includes(a.mode)) return refuse(w, 'bad_choice');
      s.choices = s.choices.slice(1);
      if (choice.kind === 'feat') {
        w.learn(option);
        return FREE;
      }
      if (a.mode === 'gold') {
        w.gainGold(Items.meltGold(option), 'melt');
        return FREE;
      }
      const { slot } = Items.ITEMS[option.id];
      const worn = hero.gear[slot];
      const item = a.mode === 'equip' ? option : { ...worn, plus: worn.plus + 1 };
      w.refit(() => { hero.gear = { ...hero.gear, [slot]: item }; });
      w.emit({ kind: a.mode, slot, item });
      return FREE;
    },

    wait: () => true,

    potion(w) {
      const { hero } = w.s;
      if (hero.potions <= 0) return refuse(w, 'no_potion');
      if (hero.hp >= hero.maxHp) return refuse(w, 'full_hp');
      hero.potions--;
      w.restore(hero, w.dice('heal', 'hero', 'hero', R.HERO.potionHeal, 0, { best: has(hero, 'healer') }), 'potion', 'hero');
      return true;
    },
    secondWind(w) {
      const { hero } = w.s;
      if (!hero.secondWind) return refuse(w, 'spent');
      if (hero.hp >= hero.maxHp) return refuse(w, 'full_hp');
      hero.secondWind--;
      w.restore(hero, w.dice('heal', 'hero', 'hero', R.HERO.secondWind, hero.level), 'second_wind', 'hero');
      return true;
    },
    actionSurge(w) {
      const { hero } = w.s;
      if (hero.level < R.HERO.surgeLevel) return refuse(w, 'low_level');
      if (!hero.actionSurge || hero.surge) return refuse(w, 'spent');
      hero.actionSurge = 0;
      hero.surge = true;
      w.emit({ kind: 'message', id: 'surge' });
      return FREE;
    },

    rest(w) {
      const { s } = w;
      const { hero } = s;
      const fire = STEP.map((d) => w.obj[cell(hero) + d]).find((o) => o && o.type === 'campfire');
      if (!fire) return refuse(w, 'no_campfire');
      if (fire.used) return refuse(w, 'campfire_used');
      if (s.enemies.some((e) => HUNTING.has(e.mode) && e.type !== 'mimic')) return refuse(w, 'hunted');
      fire.used = true;
      w.emit({ kind: 'rest', type: 'long' });
      w.restore(hero, hero.maxHp, 'rest', 'hero');
      hero.hitDice = hero.level;
      w.refresh();
      return true;
    },
    descend(w) {
      const { stairs, exit } = w.s.map;
      if (exit && dist(exit, w.s.hero) === 0) {
        if (!w.s.exitOpen) return refuse(w, 'exit_closed');
        w.finish('win', 'left', 'exit');
        return true;
      }
      if (!stairs || dist(stairs, w.s.hero) !== 0) return refuse(w, 'no_stairs');
      w.shortRest();
      w.changeFloor('stairs');
      return true;
    },
  };

  function act(state, action) {
    if (state.over) return { state, events: [{ kind: 'invalid', reason: 'over' }] };
    const run = action && Object.prototype.hasOwnProperty.call(ACTIONS, action.type) ? ACTIONS[action.type] : null;
    if (state.choices.length && !(run && action.type === 'choose')) return { state, events: [{ kind: 'invalid', reason: 'choice' }] };
    if (!run) return { state, events: [{ kind: 'invalid', reason: 'unknown_action' }] };
    const w = new World(clone(state));
    const { hero } = w.s;
    if (hero.freeStep && action.type !== 'choose') {
      const fake = (e) => !!e && e.disguised === 'door'; // отказ выдал бы мимика: шаг в него — укус
      if (action.type !== 'wait' && !(action.type === 'move' && adjacent(w, action) &&
        (w.canStand(cell(action)) || fake(w.who[cell(action)])))) {
        return { state, events: [{ kind: 'invalid', reason: 'step_only' }] };
      }
      hero.freeStep = false;
    }
    const spent = run(w, action);
    if (!spent) return { state, events: w.events };
    if (spent === STEP_LEFT && !w.s.over && hero.heldBy === null && STEP.some((d) => w.canStand(cell(hero) + d))) {
      hero.freeStep = true;
      w.emit({ kind: 'free_step' });
      w.fightNoise(); // шум — от места толчка
      return { state: w.s, events: w.events };
    }
    if (spent !== FREE && !w.s.over && !w.moved) {
      w.storyStep();
      if (w.s.hero.surge) w.s.hero.surge = false;
      else if (!w.s.over) w.endTurn();
    }
    return { state: w.s, events: w.events };
  }

  /* Клетки, которые герой видит сейчас (Uint8Array, индекс y * W + x). */
  function visible(state, radius = R.AI.sight) {
    const w = new World(state);
    return M.computeFov(state.hero.x, state.hero.y, radius, (x, y) => w.opaque(x, y));
  }

  function canAttack(state, x, y) {
    if (state.over || state.choices.length || !M.inside(x, y)) return false;
    const e = state.enemies.find((q) => q.x === x && q.y === y);
    if (!e || e.disguised) return false;
    return dist(e, state.hero) === 1 || new World(state).outOfReach(e) === null;
  }

  function canProbe(state, x, y) {
    if (state.over || state.choices.length || state.hero.freeStep || !M.inside(x, y) || dist({ x, y }, state.hero) < 2) return false;
    const w = new World(state);
    return w.suspect(cell({ x, y })) && w.outOfReach({ x, y }) === 'no_target';
  }

  /* Сохранённый забег: числа вещей с тех пор могли измениться, поэтому защита и здоровье считаются заново. */
  function adopt(state) {
    const { hero } = state;
    const g = Items.stats(hero);
    const perLevel = R.HERO.hpPerLevel + R.HERO.con;
    const maxHp = R.HERO.baseHp + R.HERO.con + (hero.level - 1) * perLevel + (has(hero, 'tough') ? hero.level * R.FEATS.tough.hp : 0) + g.hp;
    const hp = Math.min(maxHp, hero.hp + Math.max(0, maxHp - hero.maxHp));
    return { ...state, hero: { ...hero, ac: g.ac, maxHp, hp } };
  }

  function score(state) {
    const { hero, floor, foes, over } = state;
    const S = R.SCORE;
    const ending = over ? over.ending : null;
    return { gold: hero.gold, floors: floor, foes, ending, total: hero.gold + floor * S.floor + foes * S.foe + (S.ending[ending] || 0) };
  }

  /* Итоговые числа героя со всеми вещами. */
  function heroStats(state) {
    const { hero } = state;
    const g = Items.stats(hero);
    const main = mainOf(hero);
    return {
      str: strOf(hero), dex: dexOf(hero), con: R.HERO.con, proficiency: bonusOf(hero.level), ac: hero.ac,
      hit: main + bonusOf(hero.level) + g.hit, damage: [...g.dice, main + g.dmg + g.might],
      range: g.range || g.reach, attacks: R.HERO.attacks[hero.level],
    };
  }

  return { createRun, act, visible, canAttack, canProbe, adopt, score, heroStats, armorOf, dist, DIRS };
});
