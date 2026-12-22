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
    str: 3, dex: 1, con: 2,
    strGainLevel: 4, strGain: 1, // +2 к силе = +1 к модификатору
    proficiency: [0, 2, 2, 2, 2, 3], // индекс — уровень
    ac: 18,                // кольчуга 16 + щит 2
    weapon: [1, 8, 2],     // меч d8; +2 — боевой стиль «Дуэлянт»; сила добавляется отдельно
    critFrom: [0, 20, 20, 19, 19, 19],
    attacks: [0, 1, 1, 1, 1, 2],
    surgeLevel: 2,
    potions: 2,
    potionHeal: [2, 4, 2],
    secondWind: [1, 10],   // плюс уровень
    hitDie: 10,
    restMissing: 6,        // на лестнице кость тратится, если не хватает хотя бы столько здоровья
    maxLevel: 5,
    xp: [0, 0, 5, 14, 27, 42], // опыт для уровня; индекс — уровень
  };

  /* hp, ac, atk — прибавка к попаданию, dmg — кости урона, str — модификатор силы,
   * dex — модификатор спасброска, xp — опыт, corpse: false — тела не остаётся. */
  const ENEMIES = {
    rats:            { hp: 7, ac: 11, atk: 3, dmg: [1, 4, 0], weakDmg: [1, 2, 0], str: -1, dex: 1, xp: 1 },
    skeleton_archer: { hp: 9, ac: 12, atk: 3, dmg: [1, 6, 0], str: 0, dex: 2, xp: 2, corpse: false },
    slime:           { hp: 22, ac: 9, atk: 4, dmg: [1, 6, 1], str: 1, dex: -2, xp: 2 },
    mimic:           { hp: 26, ac: 12, atk: 5, dmg: [1, 8, 2], str: 3, dex: 0, xp: 2 },
    shieldbearer:    { hp: 19, ac: 18, sideAc: 14, atk: 4, dmg: [1, 6, 2], str: 2, dex: 0, xp: 3 },
    shaman:          { hp: 18, ac: 12, atk: 3, dmg: [1, 6, 0], str: 0, dex: 1, xp: 3 },
    brute:           { hp: 42, ac: 11, atk: 7, dmg: [2, 8, 4], str: 4, dex: -1, xp: 4 },
    ghost:           { hp: 22, ac: 12, atk: 7, dmg: [2, 6, 0], str: 0, dex: 1, xp: 3, corpse: false },
    rat_mother:      { hp: 34, ac: 12, atk: 5, dmg: [1, 8, 2], str: 3, dex: 0, xp: 5 },
    garrick:         { hp: 28, ac: 14, atk: 6, dmg: [1, 6, 2], str: 1, dex: 3, xp: 4 },
    boss:            { hp: 120, ac: 16, freeAc: 13, atk: 8, dmg: [2, 6, 3], str: 5, dex: 0, xp: 10 },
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
    lightning: [4, 6, 0], lightningDc: 13, lightningDelay: 2, lightningCooldown: 4, keepAway: 4,
  };
  const MOTHER = { callEvery: 3, maxBrood: 6 };
  const GARRICK = { offerBelow: 0.5, offerTurns: 3, stumbleEvery: 3 };
  const BOSS = { chainRange: 4, chain: [1, 6, 2], chainCooldown: 4, freeBelow: 0.5 };
  const MICROBE = { splitAt: [0.75, 0.5, 0.25], infectTurns: 10, infect: [1, 4, 0] };
  const DRAGON = { every: 4, fire: [2, 8, 0] };

  const FIRE = { turns: 4, damage: [1, 6, 0], corpseTurns: 3 };
  const SPIKES = [1, 6, 0];
  const FALL = [2, 6, 0];
  const LOOT = { chestPotion: 0.6, elitePotions: 1 };

  return {
    HERO, ENEMIES, MICROBE_BIT, AI, NOISE, RATS, SLIME, MIMIC, SHIELD, SHAMAN, MOTHER, GARRICK,
    BOSS, MICROBE, DRAGON, FIRE, SPIKES, FALL, LOOT,
  };
});
