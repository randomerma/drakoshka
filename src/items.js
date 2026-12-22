/* Вещи, удача и черты: имена, описания, что на герое сейчас действует, что выпадает. Числа — в rules.js.
 * Чистые функции, вход не меняют. Браузер: глобал Items (после rules, до ai). Node: require('./items.js').
 *
 * Вещь: { id, tier: 0..3, plus: 0..3 }; у сработавшего феникса ещё spent: true.
 * ITEMS[id] = { slot, name, kind, drop }   drop: false — стартовая, из добычи не выпадает
 *                                        condition: { id, text } — есть у вещей, чья полная сила требует трудного условия
 * describe(item, hero) → { name (уже с «+N»), tier, tierName, slotName, lines }
 * modes(hero, item)    → что можно сделать с предложенной вещью: equip, upgrade, gold
 * meltGold(item)       → сколько золота даст переплавка
 * luck(hero)           → { tier: 0..4, gold, next }   next — сколько всего золота нужно до следующего уровня или null
 * stats(hero)          → сумма действующих вещей (поля перечислены у функции)
 * roll(rng, hero, more), rollMany(rng, hero, count, more) — случайная вещь; rng: { next() → 0..1 } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'));
  else root.Items = factory(root.Rules);
})(typeof self !== 'undefined' ? self : this, function (R) {
  'use strict';

  const SLOTS = { weapon: 'Оружие', offhand: 'Вторая рука', armor: 'Доспех', amulet: 'Амулет', ring: 'Кольцо' };
  const TIERS = ['Обычная', 'Необычная', 'Редкая', 'Легендарная'];
  const MAX_PLUS = 3;

  const item = (slot, kind, name, drop = true) => ({ slot, name, kind, drop });
  const ITEMS = {
    sword: item('weapon', 'sword', 'Меч', false),
    shield: item('offhand', 'sword', 'Щит', false),
    chainmail: item('armor', 'sword', 'Кольчуга', false),
    bow: item('weapon', 'bow', 'Лук', false),
    leather: item('armor', 'bow', 'Кожаная броня', false),
    axe: item('weapon', 'sword', 'Секира'),
    spear: item('weapon', 'sword', 'Копьё'),
    fireblade: item('weapon', 'sword', 'Огненный клинок'),
    longbow: item('weapon', 'bow', 'Длинный лук'),
    firebow: item('weapon', 'bow', 'Огненный лук'),
    splitbow: item('weapon', 'bow', 'Лук-двойник'),
    spikeshield: item('offhand', 'sword', 'Шипастый щит'),
    mirrorshield: item('offhand', 'sword', 'Зеркальный щит'),
    dagger: item('offhand', 'sword', 'Кинжал'),
    quiver: item('offhand', 'bow', 'Быстрый колчан'),
    plate: item('armor', 'any', 'Латы'),
    slimehide: item('armor', 'any', 'Шкура слизня'),
    shadowcloak: item('armor', 'any', 'Плащ теней'),
    health: item('amulet', 'any', 'Амулет здоровья'),
    purity: item('amulet', 'any', 'Амулет чистоты'),
    phoenix: item('amulet', 'any', 'Перо феникса'),
    guard: item('ring', 'any', 'Кольцо защиты'),
    blood: item('ring', 'any', 'Кольцо крови'),
    might: item('ring', 'any', 'Кольцо мощи'),
  };
  /* Трудное условие, без которого сила вещи обычная. Только с ним вещь вправе в пике обогнать следующую ступень. */
  const conditional = (id, key, text) => { ITEMS[id].condition = { id: key, text }; };
  conditional('splitbow', 'cluster', 'только если враги стоят вплотную друг к другу');
  conditional('phoenix', 'once', 'спасает один раз, потом сила истрачена');
  const START = {
    sword: { weapon: 'sword', offhand: 'shield', armor: 'chainmail' },
    bow: { weapon: 'bow', offhand: null, armor: 'leather' },
  };

  const F = R.FEATS;
  const feat = (kind, name, text) => ({ name, text, kind });
  const FEATS = {
    tough: feat('any', 'Крепкий', `+${F.tough.hp} к здоровью за каждый уровень, прошлый и будущий`),
    lucky: feat('any', 'Везучий', `${F.lucky.rerolls} раза за этаж ваш неудачный бросок d20 сам перебрасывается`),
    healer: feat('any', 'Лекарь', 'Зелья всегда лечат по максимуму'),
    arrowbane: feat('any', 'Гроза стрел', `+${F.arrowbane.ac} к защите от дальних атак`),
    executioner: feat('any', 'Палач', `+${F.executioner.dmg} к урону по врагам, у которых меньше половины здоровья`),
    cleave: feat('sword', 'Размах', 'Убили вплотную: сразу удар по другому врагу рядом'),
    sentinel: feat('sword', 'Страж', 'Враг, который сам отходит от вас, получает удар'),
    shieldbreaker: feat('sword', 'Щитолом', 'Раз за ход попадание пробует оттолкнуть врага'),
    ricochet: feat('bow', 'Рикошет', 'Убили: стрела летит в ближайшего видимого врага'),
    pointblank: feat('bow', 'В упор', 'Враг рядом не мешает стрелять, и по нему тоже бьёте из лука'),
    pinning: feat('bow', 'Пригвоздить', `Стрела лишает цель следующего шага, не чаще раза в ${F.pinning.every} хода. Босса не держит`),
  };

  const power = (it) => it.tier + it.plus;
  const fits = (kind, id) => ITEMS[id].kind === 'any' || ITEMS[id].kind === kind;
  const make = (id, tier = 0, plus = 0) => ({ id, tier, plus });
  const startGear = (kind) => {
    const gear = {};
    for (const slot of Object.keys(SLOTS)) gear[slot] = START[kind][slot] ? make(START[kind][slot]) : null;
    return gear;
  };

  /* Числа одной вещи при её ступени и усилении: массивы сил сведены к одному числу. */
  function numbers(it) {
    const out = {};
    for (const [key, v] of Object.entries(R.ITEMS[it.id])) out[key] = Array.isArray(v) && v.length === 7 ? v[power(it)] : v;
    return out;
  }

  const gainOf = (hero) => (hero.level >= R.HERO.strGainLevel ? R.HERO.strGain : 0);
  const mainOf = (hero) => R.HERO.str + gainOf(hero);
  const strOf = (hero) => (hero.kind === 'bow' ? R.HERO.dex : mainOf(hero));
  const dexOf = (hero) => (hero.kind === 'bow' ? mainOf(hero) : R.HERO.dex);

  /* Складываются: ac, ranged, hp, hit, dmg, might, push, soak, thorns, killHeal.
   * Берутся у вещи: weapon (id), dice, range, reach, twoHanded, fire, burn, splash, mirror (null — щита нет),
   * lightning (множитель урона), extra и extraDmg (кинжал), second, notice (null — без плаща), resist, revive. */
  const SUM = ['ac', 'ranged', 'hp', 'hit', 'dmg', 'might', 'push', 'soak', 'thorns', 'killHeal'];
  function stats(hero) {
    const out = {
      ac: 0, ranged: 0, hp: 0, hit: 0, dmg: 0, might: 0, push: 0, soak: 0, thorns: 0, killHeal: 0,
      weapon: hero.gear.weapon.id, dice: null, range: 0, reach: 1, twoHanded: false, fire: null, burn: 0, splash: 0,
      mirror: null, lightning: 1, extra: null, extraDmg: 0, second: 0, notice: null, resist: 0, revive: 0,
    };
    for (const slot of Object.keys(SLOTS)) {
      const it = hero.gear[slot];
      if (!it || (slot === 'offhand' && out.twoHanded)) continue;
      const n = numbers(it);
      for (const key of Object.keys(n)) {
        if (key === 'dex') out.ac += dexOf(hero);
        else if (SUM.includes(key)) out[key] += n[key];
        else out[key] = n[key];
      }
      if (it.spent) out.revive = 0;
    }
    return out;
  }

  const dice = ([n, sides], plus = 0) => (n > 1 ? n : '') + 'к' + sides + (plus ? '+' + plus : '');
  const pct = (v) => Math.round(v * 100) + '%';
  /* Строки описания по полям вещи, в порядке показа. */
  const LINES = [
    ['dice', (n) => `Урон ${dice(n.dice, n.dmg)}`],
    ['hit', (n) => n.hit && `+${n.hit} к попаданию`],
    ['twoHanded', () => 'Двуручная: вторая рука не действует'],
    ['reach', (n) => `Достаёт на ${n.reach} клетки по прямой`],
    ['range', (n) => `Дальность ${n.range}`],
    ['fire', (n) => `Ещё ${dice(n.fire)} огнём${n.burn ? `, клетка цели горит (ходов: ${n.burn})` : ''}`],
    ['splash', (n) => `Ещё один враг рядом с целью получает ${pct(n.splash)} урона`],
    ['ac', (n, it, hero) => (ITEMS[it.id].slot === 'armor' ? `Защита ${n.ac + (n.dex && hero ? dexOf(hero) : 0)}${n.dex && !hero ? ' + ловкость' : ''}` : `+${n.ac} к защите`)],
    ['ranged', (n) => n.ranged && `Ещё +${n.ranged} к защите от дальних атак`],
    ['hp', (n) => n.hp && `+${n.hp} к здоровью`],
    ['thorns', (n) => `Ударивший вплотную получает ${n.thorns} урона`],
    ['mirror', (n) => `Стрела при промахе летит обратно${n.mirror ? ` и бьёт на ${n.mirror} сильнее` : ''}`],
    ['lightning', (n) => `Урон молнии: ${pct(n.lightning)}`],
    ['extra', (n) => `Лишний удар за атаку: ${dice(n.extra, n.extraDmg)}`],
    ['second', (n) => `Вторая стрела с шансом ${pct(n.second)}`],
    ['soak', (n) => `Каждый удар врага слабее на ${n.soak}`],
    ['notice', (n) => `Враги замечают только с ${n.notice} клеток`],
    ['resist', (n) => `Урон от заразы, огня и шипов меньше на ${pct(n.resist)}`],
    ['revive', (n, it) => (it.spent ? 'Сила истрачена' : `Один раз спасает от смерти: ${pct(n.revive)} здоровья`)],
    ['killHeal', (n) => `Лечит на ${n.killHeal} за каждого убитого`],
    ['might', (n) => `+${n.might} к урону, в том числе от столкновений`],
    ['push', (n) => `+${n.push} к толчку`],
  ];
  function describe(it, hero = null) {
    const n = numbers(it);
    const { slot, name, condition } = ITEMS[it.id];
    return {
      name: name + (it.plus ? ' +' + it.plus : ''), tier: it.tier, tierName: TIERS[it.tier], slotName: SLOTS[slot],
      lines: LINES.filter(([key]) => n[key] !== undefined).map(([, line]) => line(n, it, hero)).filter(Boolean)
        .concat(condition && !it.spent ? ['Условие: ' + condition.text] : []),
    };
  }

  const usable = (hero, it) => !!it && fits(hero.kind, it.id);
  function modes(hero, it) {
    const worn = hero.gear[ITEMS[it.id].slot];
    return [usable(hero, it) && 'equip', worn && worn.plus < MAX_PLUS && 'upgrade', 'gold'].filter(Boolean);
  }
  const meltGold = (it) => R.LOOT.melt[it.tier];

  function luck(hero) {
    const steps = R.LUCK.gold;
    let tier = 0;
    while (tier + 1 < steps.length && hero.gold >= steps[tier + 1]) tier++;
    return { tier, gold: hero.gold, next: tier + 1 < steps.length ? steps[tier + 1] : null };
  }

  function weighted(rng, weights) {
    let left = rng.next() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < weights.length; i++) if ((left -= weights[i]) < 0) return i;
    return weights.length - 1;
  }
  /* tierUp — насколько ступень выше обычной; skip — какие id уже предложены.
   * То, что на герое уже не хуже, не выпадает. */
  function roll(rng, hero, { tierUp = 0, skip = [] } = {}) {
    const tier = Math.min(TIERS.length - 1, weighted(rng, R.LUCK.tiers[luck(hero).tier]) + tierUp);
    const pool = Object.keys(ITEMS).filter((id) => {
      const worn = hero.gear[ITEMS[id].slot];
      return ITEMS[id].drop && fits(hero.kind, id) && !skip.includes(id) && !(worn && worn.id === id && !worn.spent && power(worn) >= tier);
    });
    return make(pool[Math.floor(rng.next() * pool.length)], tier);
  }
  function rollMany(rng, hero, count, more = {}) {
    const out = [];
    while (out.length < count) out.push(roll(rng, hero, { ...more, skip: out.map((it) => it.id) }));
    return out;
  }
  /* Черты на выбор: подходящие герою, которых у него нет. */
  function rollFeats(rng, hero, count, skip = []) {
    const pool = Object.keys(FEATS).filter((id) => (FEATS[id].kind === 'any' || FEATS[id].kind === hero.kind) &&
      !hero.feats.includes(id) && !skip.includes(id));
    const out = [];
    while (out.length < count && pool.length) out.push(pool.splice(Math.floor(rng.next() * pool.length), 1)[0]);
    return out;
  }

  return {
    ITEMS, TIERS, SLOTS, FEATS, MAX_PLUS, make, startGear, numbers, stats, describe, modes, meltGold, luck,
    roll, rollMany, rollFeats, fits, mainOf, strOf, dexOf,
  };
});
