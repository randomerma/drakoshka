/* Пошаговый бой: createRun(seed) → состояние, act(state, action) → { state, events }.
 * Чистая логика: без DOM, часов и Math.random. Вход не меняется, состояние целиком пишется в JSON.
 * Браузер: глобал Combat (подключать после content, mapgen, story, rules, ai). Node: require('./combat.js').
 *
 * ДЕЙСТВИЯ { type, ... } — координаты клетки этажа, соседство по четырём сторонам:
 *   move {x,y}          шаг; в сундук — открыть; в сдающегося Гаррика — принять сделку;
 *                       в яму — только с confirm: true
 *   attack {x,y}        удар по любой соседней клетке (существо, труп — сжечь, нора — завалить,
 *                       дверь — выбить, колонна — обрушить, ящик и урна — разбить)
 *   push {x,y}          толкнуть существо
 *   wait, potion, secondWind, rest (рядом с костром), descend (на лестнице)
 *   actionSurge         ход не тратит: следующее действие пройдёт без ответа врагов
 *
 * СОБЫТИЯ { kind, ... } идут в порядке показа. who/target — 'hero', 'dragon', номер врага (enemy.id)
 * или строка-источник ('fire', 'spikes', 'fall', 'infection').
 *   invalid   { reason, x?, y? }                 действие невозможно, ход не потрачен
 *   roll      { side, purpose, who, target, whoId, targetId, die, rolls, bonus, total, ... }
 *             side — hero|enemy; who/target — имена по-русски для показа, whoId/targetId — ссылки
 *             как в остальных событиях ('area' — удар по площади).
 *             Бросок d20: ещё vs, outcome и used (взятое число: два в rolls — преимущество или помеха);
 *               purpose attack → crit|hit|miss; save, check → success|fail;
 *               у check поле check: escape (вырваться) | contest (толчок: два события подряд).
 *             Кости: ещё count; purpose damage | heal; у кости лечения на отдыхе hitDie: true
 *   attack    { who, target, style: melee|shoot, from, to }  замах перед броском
 *   damage    { target, amount, hp, cause, who }  heal { target, amount, hp, cause, who }
 *   move      { who, from, to, how: walk|pushed|pulled }   turn { who, facing }  0 вверх, 1 вправо, 2 вниз, 3 влево
 *   push      { who, target, to, success }        pull { who, target, from, to }
 *   fall      { who, x, y }                       floor { floor, by: stairs|fall }
 *   death     { who, type, x, y, cause }          corpse { id, x, y, type }
 *   corpse_gone { id, x, y, cause: eaten|burned } eat { who, corpse, x, y }
 *   notice    { who, x, y }  lost { who }  hear { who, x, y }  noise { x, y, radius, cause }
 *   telegraph { who, attack: smash|lightning|chain|dragon_fire, cells, in }  in — через сколько ходов
 *   strike    { who, attack, cells }              телеграфированный удар состоялся
 *   spawn     { who, type, x, y, cause: burrow|split|story }  split { who, into, hp }
 *   reveal    { who, x, y, crit }                 мимик раскрыт; crit — первым ударил герой
 *   grab, release { who, target }                 buff { who, target, turns }
 *   phase     { who, id }                         босс сорвался с цепей
 *   steal, escape { who, item, count }            offer { who }  deal { who, accepted }
 *   loot      { item, count, from }               open { x, y }  сундук
 *   door      { x, y, how: open|broken, who }     break { x, y, what }
 *   fire      { cells }  fire_out { cells }       infect { cells }  cleanse { cells }
 *   levelup   { level, hp, maxHp }                rest { type: short|long }
 *   item      { item: medicine }                  story { id: sick|secret_boss }
 *   message   { id, ... }                         прочее: surge, chest_empty, attack_empty, immune,
 *             shove_blocked, held, no_target, deal_expired, boss_dead, npc
 *   end       { result: win|lose, ending, cause } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./story.js'),
      require('./rules.js'), require('./ai.js'));
  } else root.Combat = factory(root.Content, root.MapGen, root.Story, root.Rules, root.AI);
})(typeof self !== 'undefined' ? self : this, function (Content, M, Story, R, AI) {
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
    fall: 'Падение', infection: 'Зараза',
  };
  const xy = (p) => ({ x: p.x, y: p.y });

  const bonusOf = (level) => R.HERO.proficiency[level];
  const strOf = (hero) => R.HERO.str + (hero.level >= R.HERO.strGainLevel ? R.HERO.strGain : 0);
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
    attackRoll(who, target, bonus, vs, adv = 0, critFrom = 20) {
      const r = this.throwD20(bonus, adv);
      const outcome = r.used >= critFrom ? 'crit' : r.used > 1 && r.total >= vs ? 'hit' : 'miss';
      this.emitRoll(who, target, 'attack', { ...r, vs, outcome });
      return outcome;
    }
    check(who, target, purpose, bonus, vs, extra = {}) {
      const r = this.throwD20(bonus);
      const ok = r.total >= vs;
      this.emitRoll(who, target, purpose, { ...r, vs, outcome: ok ? 'success' : 'fail', ...extra });
      return ok;
    }
    /* Состязание: ничья за тем, кого толкают. */
    contest(who, target, bonus, resist) {
      const a = this.throwD20(bonus);
      const b = this.throwD20(resist);
      const ok = a.total > b.total;
      this.emitRoll(who, target, 'check', { ...a, vs: b.total, outcome: ok ? 'success' : 'fail', check: 'contest' });
      this.emitRoll(target, who, 'check', { ...b, vs: a.total, outcome: ok ? 'fail' : 'success', check: 'contest' });
      return ok;
    }
    dice(purpose, who, target, [count, sides, plus = 0], extra = 0, more = {}) {
      const rolls = [];
      for (let i = 0; i < count; i++) rolls.push(this.int(1, sides));
      const bonus = plus + extra;
      const total = Math.max(1, rolls.reduce((a, b) => a + b, 0) + bonus);
      this.emitRoll(who, target, purpose, { die: 'd' + sides, count, rolls, bonus, total, ...more });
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
      hero.hp = Math.max(0, hero.hp - amount);
      this.emit({ kind: 'damage', target: 'hero', amount, hp: hero.hp, cause, who });
      if (hero.hp > 0 || this.s.over) return;
      this.emit({ kind: 'death', who: 'hero', type: 'hero', x: hero.x, y: hero.y, cause });
      this.finish('lose', null, cause);
    }
    finish(result, ending, cause) {
      if (this.s.over) return;
      this.s.over = { result, ending, cause, floor: this.s.floor, turn: this.s.turn };
      this.emit({ kind: 'end', result, ending, cause });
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
      if (ELITE.has(e.type)) {
        this.gainPotions(R.LOOT.elitePotions + (e.stolen || 0), e.type);
        e.stolen = 0;
      }
      this.gainXp(e.xp);
      if (e.type === 'boss') this.emit({ kind: 'message', id: 'boss_dead' });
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

    gainPotions(count, from) {
      if (count <= 0) return;
      this.s.hero.potions += count;
      this.emit({ kind: 'loot', item: 'potion', count, from });
    }
    gainXp(xp) {
      const { hero } = this.s;
      hero.xp += xp;
      while (hero.level < R.HERO.maxLevel && hero.xp >= R.HERO.xp[hero.level + 1]) {
        hero.level++;
        hero.hitDice++;
        const add = R.HERO.hpPerLevel + R.HERO.con;
        hero.maxHp += add;
        if (hero.hp > 0) hero.hp += add;
        if (hero.level === R.HERO.surgeLevel) hero.actionSurge = 1;
        this.emit({ kind: 'levelup', level: hero.level, hp: hero.hp, maxHp: hero.maxHp });
      }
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
      const outcome = this.attackRoll(e.id, 'hero', st.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), hero.ac, adv);
      if (outcome === 'miss') return true;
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
      return true;
    }

    shoveHero(e, to) {
      const { hero } = this.s;
      this.fought = true;
      const ok = this.contest(e.id, 'hero', statsOf(e).str, strOf(hero) + bonusOf(hero.level));
      this.emit({ kind: 'push', who: e.id, target: 'hero', to: xy(to), success: ok });
      if (ok) this.throwHero(to, 'pushed');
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
      if (cells.some((p) => dist(p, hero) === 0)) {
        this.fought = true;
        const outcome = this.attackRoll(e.id, 'hero', st.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), hero.ac);
        hit = outcome !== 'miss';
        if (hit) {
          const [n, sides, plus] = st.dmg;
          this.hurtHero(this.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), 'brute', e.id);
        }
      }
      if (!hit) e.open = true;
    }
    lightning(e, cells) {
      const S = R.SHAMAN;
      e.cd = S.lightningCooldown;
      const total = this.dice('damage', e.id, 'area', S.lightning);
      const inside = new Set(cells.map(cell));
      const suffer = (id, bonus) => (this.check(id, e.id, 'save', bonus, S.lightningDc) ? Math.floor(total / 2) : total);
      if (inside.has(cell(this.s.hero))) this.hurtHero(suffer('hero', R.HERO.dex), 'lightning', e.id);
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
      const outcome = this.attackRoll(e.id, 'hero', statsOf(e).atk, hero.ac);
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
      hero.secondWind = 1;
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
      telegraph: null, buff: 0, cd: 0,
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
  }

  /* options.map — готовая карта вместо сгенерированной, options.floor — её этаж (для тестов и проб). */
  function createRun(seed, options = {}) {
    const max = R.HERO.baseHp + R.HERO.con;
    const s = {
      seed: String(seed), rng: M.hashString(String(seed) + '|combat') | 0, floor: options.floor || 1, turn: 0, nextId: 1,
      over: null, story: Story.newRun(),
      hero: {
        x: 0, y: 0, hp: max, maxHp: max, level: 1, xp: 0, ac: R.HERO.ac, hitDice: 1,
        secondWind: 1, actionSurge: 0, surge: false, potions: R.HERO.potions, heldBy: null,
      },
      map: null, enemies: [], corpses: [], fires: [], infection: [], dragonFire: null, dragonCd: 0,
    };
    const rng = { // тот же генератор, что в мире, но до его появления
      chance: (p) => World.prototype.next.call({ s }) < p,
      int: (lo, hi) => lo + Math.floor(World.prototype.next.call({ s }) * (hi - lo + 1)),
    };
    setFloor(s, prepareMap(options.map || M.generate(s.seed, s.floor), s), rng);
    return s;
  }

  /* Меняющиеся части копируются, неизменные (клетки, комнаты, стены) — общие. */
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

  // ---------- действия героя: возвращают true, если ход потрачен ----------

  const refuse = (w, reason, a) => {
    w.emit(a && a.x !== undefined ? { kind: 'invalid', reason, x: a.x, y: a.y } : { kind: 'invalid', reason });
    return false;
  };
  const adjacent = (w, a) => Number.isInteger(a.x) && Number.isInteger(a.y) && M.inside(a.x, a.y) && dist(a, w.s.hero) === 1;

  function bite(w, e) {
    w.reveal(e, false);
    w.strike(e, { hold: true });
    return w.s.hero.heldBy === e.id;
  }

  function strikeEnemy(w, e) {
    const { hero } = w.s;
    const [n, sides, plus] = R.HERO.weapon;
    w.fought = true;
    for (let i = 0; i < R.HERO.attacks[hero.level] && e.hp > 0; i++) {
      w.emit({ kind: 'attack', who: 'hero', target: e.id, style: 'melee', from: xy(hero), to: xy(e) });
      let outcome = 'crit';
      if (e.disguised) w.reveal(e, true); // не ждал удара: крит без броска
      else {
        outcome = w.attackRoll('hero', e.id, strOf(hero) + bonusOf(hero.level), armorOf(e, hero),
          e.open ? 1 : 0, R.HERO.critFrom[hero.level]);
      }
      if (outcome === 'miss') continue;
      const amount = w.dice('damage', 'hero', e.id, [outcome === 'crit' ? n * 2 : n, sides, plus], strOf(hero));
      w.hurtEnemy(e, amount, 'sword', 'hero');
      if (e.mode === 'deal') break; // сдаётся — второй удар придержан
    }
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
          w.gainPotions(being.stolen + R.LOOT.elitePotions, 'garrick');
          w.remove(being);
          w.gainXp(being.xp);
          return true;
        }
        return refuse(w, being.id ? 'enemy' : being.type === 'npc' ? 'npc' : 'dragon', a);
      }
      const drop = w.isPit(c);
      if (w.tiles[c] === CHASM) return refuse(w, 'chasm', a);
      if (w.tiles[c] !== FLOOR) return refuse(w, 'wall', a);
      if (drop && !a.confirm) return refuse(w, 'pit', a);
      if (hero.heldBy !== null) {
        if (!w.check('hero', hero.heldBy, 'check', strOf(hero) + bonusOf(hero.level), R.MIMIC.escapeDc, { check: 'escape' })) {
          w.emit({ kind: 'message', id: 'held' });
          return true;
        }
        w.emit({ kind: 'release', who: hero.heldBy, target: 'hero' });
        hero.heldBy = null;
      }
      if (o && o.type === 'chest') {
        w.changeObject(o, 'chest_open');
        w.emit({ kind: 'open', x: a.x, y: a.y });
        if (w.chance(R.LOOT.chestPotion)) w.gainPotions(1, 'chest');
        else w.emit({ kind: 'message', id: 'chest_empty' });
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
      if (!adjacent(w, a)) return refuse(w, 'not_adjacent', a);
      const c = cell(a);
      const { hero } = w.s;
      const being = w.who[c];
      if (being && !being.id) return refuse(w, being.type === 'npc' ? 'npc' : 'dragon', a);
      if (being) {
        if (being.type === 'ghost' && w.tiles[c] === WALL) {
          w.emit({ kind: 'attack', who: 'hero', target: being.id, style: 'melee', from: xy(hero), to: xy(a) });
          w.emit({ kind: 'message', id: 'immune', who: being.id });
          w.fought = true;
        } else strikeEnemy(w, being);
        return true;
      }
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
      if (type === 'crate' || type === 'urn' || type === 'burrow') {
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
      if (!e) { w.emit({ kind: 'message', id: 'no_target' }); return true; }
      if (e.disguised) { bite(w, e); return true; }
      const to = { x: a.x * 2 - hero.x, y: a.y * 2 - hero.y };
      const heavy = e.type === 'mimic' || e.type === 'boss' || e.type === 'ghost';
      if (heavy || !M.inside(to.x, to.y) || !w.canShove(to)) {
        w.emit({ kind: 'message', id: 'shove_blocked', who: e.id });
        return true;
      }
      const ok = w.contest('hero', e.id, strOf(hero) + bonusOf(hero.level), statsOf(e).str);
      w.emit({ kind: 'push', who: 'hero', target: e.id, to: xy(to), success: ok });
      e.hurt = true;
      if (!ok) return true;
      const from = xy(e);
      w.place(e, to);
      w.emit({ kind: 'move', who: e.id, from, to: xy(to), how: 'pushed' });
      const c = cell(to);
      if (w.dropAt(c)) {
        w.emit({ kind: 'fall', who: e.id, x: to.x, y: to.y });
        w.kill(e, 'fall');
        return true;
      }
      w.openDoor(c, e.id, 'open');
      if (w.isTrap(c)) w.hurtEnemy(e, w.dice('damage', 'spikes', e.id, R.SPIKES), 'spikes', 'spikes');
      // Замах громилы привязан к месту: сдвинули — удар сорван.
      if (e.telegraph && e.telegraph.attack === 'smash') e.telegraph = null;
      return true;
    },

    wait: () => true,

    potion(w) {
      const { hero } = w.s;
      if (hero.potions <= 0) return refuse(w, 'no_potion');
      if (hero.hp >= hero.maxHp) return refuse(w, 'full_hp');
      hero.potions--;
      w.restore(hero, w.dice('heal', 'hero', 'hero', R.HERO.potionHeal), 'potion', 'hero');
      return true;
    },
    secondWind(w) {
      const { hero } = w.s;
      if (!hero.secondWind) return refuse(w, 'spent');
      if (hero.hp >= hero.maxHp) return refuse(w, 'full_hp');
      hero.secondWind = 0;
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
      return false;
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
      const { stairs } = w.s.map;
      if (!stairs || dist(stairs, w.s.hero) !== 0) return refuse(w, 'no_stairs');
      w.shortRest();
      w.changeFloor('stairs');
      return true;
    },
  };

  function act(state, action) {
    if (state.over) return { state, events: [{ kind: 'invalid', reason: 'over' }] };
    const run = action && Object.prototype.hasOwnProperty.call(ACTIONS, action.type) ? ACTIONS[action.type] : null;
    if (!run) return { state, events: [{ kind: 'invalid', reason: 'unknown_action' }] };
    const w = new World(clone(state));
    const spent = run(w, action);
    if (!spent && !w.s.hero.surge) return { state, events: w.events };
    if (spent && !w.s.over && !w.moved) {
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

  return { createRun, act, visible, armorOf, dist, DIRS };
});
