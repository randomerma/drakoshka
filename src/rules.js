/* Числа боя: герой, враги, среда. Логики здесь нет, баланс настраивается только тут.
 * Браузер: глобал Rules. Node: require('./rules.js'). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Rules = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* Кости записаны как [сколько, граней, прибавка]. */
  const HERO = {
    baseHp: 12,            // плюс телосложение на 1 уровне
    hpPerLevel: 6,         // плюс телосложение за каждый следующий (среднее d10)
    str: 3, dex: 1, con: 2, // у лучника сила и ловкость поменяны местами
    strGainLevel: 4, strGain: 1, // +2 к главной характеристике = +1 к модификатору
    proficiency: [0, 2, 2, 2, 2, 3, 3, 3, 3], // индекс — уровень
    ac: 18,                // кольчуга 16 + щит 2; складывается из ITEMS
    weapon: [1, 8, 2],     // меч d8; +2 — боевой стиль «Дуэлянт»; сила добавляется отдельно
    blade: [1, 6, 0],      // короткий клинок лучника вплотную
    critFrom: [0, 20, 20, 19, 19, 19, 19, 19, 19],
    attacks: [0, 1, 1, 1, 1, 2, 2, 2, 2],
    surgeLevel: 2,
    featLevels: [4, 6, 8], // на них выбирается черта
    windLevel: 7,          // со второго дыхания — два на отдых
    potions: 2,
    potionHeal: [2, 4, 2],
    secondWind: [1, 10],   // плюс уровень
    hitDie: 10,
    restMissing: 6,        // на лестнице кость тратится, если не хватает хотя бы столько здоровья
    maxLevel: 8,
    xp: [0, 0, 5, 13, 22, 32, 43, 55, 66], // опыт для уровня; индекс — уровень
  };

  /* hp, ac, atk — прибавка к попаданию, dmg — кости урона, str — модификатор силы,
   * dex — модификатор спасброска, xp — опыт, corpse: false — тела не остаётся. */
  const ENEMIES = {
    rats:            { hp: 7, ac: 11, atk: 3, dmg: [1, 4, 0], weakDmg: [1, 2, 0], str: -1, dex: 1, xp: 1 },
    skeleton_archer: { hp: 9, ac: 12, atk: 3, dmg: [1, 6, 0], str: 0, dex: 2, xp: 2, corpse: false },
    slime:           { hp: 22, ac: 9, atk: 4, dmg: [1, 6, 1], str: 1, dex: -2, xp: 2 },
    mimic:           { hp: 26, ac: 12, atk: 5, dmg: [1, 8, 2], str: 3, dex: 0, xp: 2 },
    shieldbearer:    { hp: 24, ac: 18, sideAc: 14, atk: 6, dmg: [1, 6, 2], str: 2, dex: 0, xp: 3 },
    shaman:          { hp: 34, ac: 12, atk: 5, dmg: [1, 6, 0], str: 0, dex: 1, xp: 3 },
    brute:           { hp: 66, ac: 11, atk: 9, dmg: [2, 8, 8], str: 4, dex: -1, xp: 4 },
    ghost:           { hp: 38, ac: 12, atk: 9, dmg: [3, 6, 3], str: 0, dex: 1, xp: 3, corpse: false },
    rat_mother:      { hp: 34, ac: 12, atk: 5, dmg: [1, 8, 2], str: 3, dex: 0, xp: 5 },
    garrick:         { hp: 28, ac: 14, atk: 6, dmg: [1, 6, 2], str: 1, dex: 3, xp: 4 },
    boss:            { hp: 210, ac: 16, freeAc: 13, atk: 11, dmg: [2, 8, 5], str: 5, dex: 0, xp: 10 },
    microbe:         { hp: 60, ac: 12, atk: 6, dmg: [1, 8, 2], str: 2, dex: 0, xp: 10 },
  };
  /* Осколок микроба. */
  const MICROBE_BIT = { hp: 8, ac: 11, atk: 4, dmg: [1, 4, 0], str: 0, dex: 0, xp: 0 };

  const AI = {
    sight: 7,
    sleepSight: 3,         // спящий чует героя только так близко
    sleepChance: 0.5,      // остальные патрулируют
    patrolRadius: 4,
    searchTurns: 5,
    travelTurns: 40,       // дольше к шуму или последнему месту героя не идёт
    stuckTurns: 4,         // столько ходов нет прохода — бросает эту цель
    maxMelee: 3,
  };
  const NOISE = { fight: 6, door: 8, column: 10 };

  const RATS = { smellPerTurn: 4, eatTurns: 3, eatHeal: 2 };
  const SLIME = { splitDamage: 9, minHp: 4 }; // урон одного удара, от которого делится
  const MIMIC = { escapeDc: 12 };
  const SHIELD = { chokeRange: 4, pushChance: 0.34, pushCooldown: 3 };
  const SHAMAN = {
    range: 6, heal: [2, 4, 2], healBelow: 0.5, healCooldown: 3,
    buffBonus: 2, buffTurns: 5, buffCooldown: 4,
    lightning: [6, 6, 0], lightningDc: 15, lightningDelay: 2, lightningCooldown: 4, keepAway: 4,
  };
  const MOTHER = { callEvery: 3, maxBrood: 6 };
  const GARRICK = { offerBelow: 0.5, offerTurns: 3, stumbleEvery: 3 };
  const BOSS = { chainRange: 4, chain: [2, 6, 4], chainCooldown: 4, freeBelow: 0.5 };
  const MICROBE = { splitAt: [0.75, 0.5, 0.25], infectTurns: 10, infect: [1, 4, 0] };
  const DRAGON = { every: 4, fire: [2, 8, 0] };

  const FIRE = { turns: 4, damage: [1, 6, 0], corpseTurns: 3 };
  const SPIKES = [1, 6, 0];
  const FALL = [2, 6, 0];

  /* Толчки: урон от удара о преграду и от катящейся бочки. */
  const PUSH = { collide: [1, 6, 0], barrel: [2, 6, 0] };

  /* Добыча. Золото — [от, до]. find — исходы обыска ящика, урны, шкафа, клетки и бочки: остаток — пусто. */
  const LOOT = {
    chestPotion: 0.6,      // этаж 1: зелье сверх золота
    chestItem: 0.45,       // со 2 этажа; последний сундук этажа даёт вещь, если её ещё не было
    elitePotions: 1,
    find: { gold: 0.6, potion: 0.08 },
    gold: {
      crate: [2, 5], urn: [2, 5], oil_barrel: [2, 5], bookshelf: [3, 7], cage: [3, 7],
      chest: [8, 14], rat_mother: [15, 25], garrick: [15, 25], boss: [40, 60],
    },
    foeGold: 1,            // враг даёт от 1 до опыта, умноженного на это
    melt: [6, 12, 22, 40], // переплавка вещи, по ступени
    optionsElite: 3, eliteTier: 1,
  };
  /* Удача: с какого собранного золота какой уровень и с какими весами выпадают ступени вещей. */
  const LUCK = {
    gold: [0, 50, 120, 210, 320],
    tiers: [[80, 20, 0, 0], [58, 34, 8, 0], [38, 40, 19, 3], [22, 40, 29, 9], [10, 32, 40, 18]],
  };
  const SCORE = { floor: 100, foe: 10, ending: { left: 300, sick: 500, cured: 1000 } };

  /* Вещи. Массивы из 7 чисел — по силе вещи: ступень (0..3) + усиление (0..3).
   * dice — кости оружия, dmg и hit — прибавки к урону и попаданию; ac — защита; ranged — защита ещё и против
   * дальних атак; hp — здоровье. Остальное подписано у вещи.
   * Закон редкости: любая вещь не слабее любой вещи ступенью ниже в том же слоте. Меняете число — прогоните
   * tests/rarity.test.js, а таблицу сил печатает node tests/power.js. */
  const ITEMS = {
    sword:        { dice: [1, 8], dmg: [2, 3, 3, 4, 4, 5, 5], hit: [0, 0, 1, 1, 2, 2, 3] },
    bow:          { dice: [1, 8], dmg: [0, 1, 1, 2, 2, 3, 3], hit: [0, 0, 1, 1, 2, 2, 3], range: 6 },
    axe:          { dice: [1, 12], dmg: [4, 6, 7, 7, 8, 9, 10], hit: [0, 0, 0, 1, 2, 2, 3], twoHanded: true },
    spear:        { dice: [1, 8], dmg: [3, 3, 4, 4, 5, 6, 7], hit: [0, 1, 1, 3, 3, 3, 4], reach: 2 },
    fireblade:    { dice: [1, 8], dmg: [1, 3, 4, 4, 5, 6, 6], hit: [0, 0, 0, 0, 1, 1, 2], fire: [1, 4], burn: [0, 0, 0, 1, 1, 2, 3] },
    longbow:      { dice: [1, 8], dmg: [0, 1, 1, 3, 4, 5, 6], hit: [3, 3, 4, 4, 4, 4, 5], range: [7, 7, 8, 8, 9, 9, 9] },
    firebow:      { dice: [1, 8], dmg: [0, 0, 0, 1, 2, 3, 4], hit: [0, 1, 1, 2, 2, 2, 3], range: 6, fire: [1, 4], burn: [0, 0, 1, 1, 2, 2, 3] },
    splitbow:     { dice: [1, 8], dmg: [2, 2, 3, 4, 5, 6, 7], hit: [0, 2, 2, 3, 3, 3, 4], range: 6, splash: [0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.75] }, // доля урона соседу
    shield:       { ac: [2, 2, 3, 3, 4, 4, 5], ranged: [0, 1, 1, 2, 2, 3, 3] },
    spikeshield:  { ac: [1, 1, 2, 3, 3, 4, 4], thorns: [2, 3, 3, 4, 5, 5, 6] },       // урон ударившему вплотную
    mirrorshield: { ac: [1, 2, 3, 3, 4, 4, 5], mirror: [0, 1, 2, 3, 4, 5, 6], lightning: 0.5, ranged: [2, 2, 2, 2, 2, 3, 3], hp: [4, 4, 5, 8, 8, 10, 12] }, // mirror — прибавка к урону возвращённой стрелы
    dagger:       { extra: [1, 4], extraDmg: [2, 4, 6, 10, 12, 14, 16] },
    quiver:       { second: [0.25, 0.32, 0.4, 0.48, 0.56, 0.64, 0.75] },               // шанс второй стрелы
    chainmail:    { ac: [16, 16, 17, 17, 18, 18, 19], hp: [0, 3, 3, 6, 6, 9, 9] },
    leather:      { ac: [11, 11, 12, 12, 13, 13, 14], hp: [0, 3, 3, 6, 6, 9, 9], dex: true }, // dex — плюс ловкость
    plate:        { ac: [16, 17, 17, 18, 19, 19, 20], hp: [1, 2, 4, 7, 7, 10, 12] },
    slimehide:    { ac: [14, 15, 15, 15, 16, 16, 17], soak: [1, 1, 2, 2, 3, 3, 4], hp: [2, 2, 2, 4, 6, 9, 9] },  // вычет из каждого удара врага
    shadowcloak:  { ac: [15, 15, 16, 17, 17, 18, 18], notice: [5, 4, 4, 3, 3, 2, 2], hp: [4, 6, 6, 7, 10, 10, 14] }, // с какого расстояния замечают
    health:       { hp: [4, 7, 10, 15, 19, 24, 30] },
    purity:       { resist: [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], hp: [1, 3, 6, 11, 14, 17, 21] }, // resist — доля, которую снимает
    phoenix:      { revive: [0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.75], hp: [3, 6, 9, 13, 16, 20, 25] },                      // доля здоровья после спасения
    guard:        { ac: [1, 1, 2, 2, 3, 3, 4], hp: [0, 5, 6, 10, 10, 13, 14] },
    blood:        { killHeal: [1, 2, 3, 4, 5, 6, 7], hp: [0, 4, 8, 9, 11, 13, 15] },
    might:        { might: [1, 2, 2, 3, 3, 4, 4], push: [2, 2, 3, 3, 4, 4, 5], hp: [0, 0, 3, 5, 8, 8, 12] },
  };

  const FEATS = {
    tough: { hp: 2 },          // за каждый уровень
    lucky: { rerolls: 2 },     // за этаж
    arrowbane: { ac: 4 },
    executioner: { dmg: 4 },   // по тем, у кого меньше половины здоровья
    pinning: { every: 3 },     // ходов между захватами одной цели
  };

  return {
    HERO, ENEMIES, MICROBE_BIT, AI, NOISE, RATS, SLIME, MIMIC, SHIELD, SHAMAN, MOTHER, GARRICK,
    BOSS, MICROBE, DRAGON, FIRE, SPIKES, FALL, PUSH, LOOT, LUCK, SCORE, ITEMS, FEATS,
  };
});
