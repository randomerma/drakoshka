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
    proficiency: [0, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4], // индекс — уровень; выше maxLevel — только второй уровень, см. HERO_CAMP
    ac: 18,                // кольчуга 16 + щит 2; складывается из ITEMS
    weapon: [1, 8, 2],     // меч d8; +2 — боевой стиль «Дуэлянт»; сила добавляется отдельно
    blade: [1, 6, 0],      // короткий клинок лучника вплотную
    critFrom: [0, 20, 20, 19, 19, 19, 19, 19, 19, 19, 19, 19, 19],
    attacks: [0, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3, 3],
    surgeLevel: 2,
    featLevels: [4, 6, 7], // на них выбирается черта
    windLevel: 8,          // со второго дыхания — два на отдых
    potions: 2,
    potionHeal: [2, 4, 2],
    secondWind: [1, 10],   // плюс уровень
    hitDie: 10,
    restMissing: 6,        // на лестнице кость тратится, если не хватает хотя бы столько здоровья
    maxLevel: 8,
    xp: [0, 0, 5, 13, 25, 44, 61, 77, 93], // опыт для уровня; индекс — уровень
  };

  /* Герой на втором уровне игры: растёт до 12. Там, где есть state.camp, вместо HERO берут эту таблицу — heroOf(state).
   * strGainLevels — уровни, где главная характеристика растёт на strGain; steelLevel — с него «Несгибаемый». */
  const HERO_CAMP = {
    ...HERO, maxLevel: 12, featLevels: [4, 6, 7, 10, 12], strGainLevels: [HERO.strGainLevel, 12], steelLevel: 9,
    xp: [...HERO.xp, 113, 133, 153, 173],
  };
  const heroOf = (state) => (state.camp ? HERO_CAMP : HERO);

  /* hp, ac, atk — прибавка к попаданию, dmg — кости урона, str — модификатор силы,
   * dex — модификатор спасброска, xp — опыт, corpse: false — тела не остаётся. */
  const ENEMIES = {
    rats:            { hp: 7, ac: 11, atk: 3, dmg: [1, 4, 0], weakDmg: [1, 2, 0], str: -1, dex: 1, xp: 0.5 },
    skeleton_archer: { hp: 8, ac: 12, atk: 3, dmg: [1, 6, 0], str: 0, dex: 2, xp: 2, corpse: false },
    slime:           { hp: 22, ac: 9, atk: 4, dmg: [1, 6, 1], str: 1, dex: -2, xp: 2 },
    mimic:           { hp: 26, ac: 12, atk: 5, dmg: [1, 8, 2], str: 3, dex: 0, xp: 2 },
    shieldbearer:    { hp: 24, ac: 18, sideAc: 14, atk: 6, dmg: [1, 6, 2], str: 2, dex: 0, xp: 3 },
    shaman:          { hp: 39, ac: 12, atk: 5, dmg: [1, 6, 0], str: 0, dex: 1, xp: 3 },
    brute:           { hp: 73, ac: 11, atk: 9, dmg: [2, 8, 8], str: 4, dex: -1, xp: 4 },
    ghost:           { hp: 44, ac: 12, atk: 10, dmg: [3, 6, 3], str: 0, dex: 1, xp: 3, corpse: false },
    rat_mother:      { hp: 26, ac: 12, atk: 3, dmg: [1, 8, 2], str: 3, dex: 0, xp: 5 },
    garrick:         { hp: 28, ac: 14, atk: 6, dmg: [1, 6, 2], str: 1, dex: 3, xp: 4 },
    boss:            { hp: 240, ac: 14, freeAc: 12, atk: 13, dmg: [2, 8, 11], str: 5, dex: 0, xp: 10 },
    hookman:         { hp: 32, ac: 13, atk: 6, dmg: [1, 6, 2], str: 3, dex: 0, xp: 3 },
    raider:          { hp: 20, ac: 13, atk: 5, dmg: [1, 4, 2], str: 0, dex: 3, xp: 2 },
    sister_needle:   { hp: 26, ac: 13, atk: 4, dmg: [1, 6, 2], str: 0, dex: 3, xp: 5 },
    mute_guard:      { hp: 36, ac: 14, atk: 6, dmg: [1, 10, 3], str: 3, dex: -1, xp: 5 },
    morn_blade:      { hp: 14, ac: 12, atk: 3, dmg: [1, 4, 1], str: 1, dex: 2, xp: 3 },
    morn_bow:        { hp: 9, ac: 11, atk: 3, dmg: [1, 4, 0], str: 0, dex: 3, xp: 2 },
    anselm:          { hp: 32, ac: 11, atk: 4, dmg: [1, 8, 2], str: 3, dex: -1, xp: 5 },
    cooper_rum:      { hp: 30, ac: 12, atk: 5, dmg: [1, 8, 2], str: 3, dex: 0, xp: 5 },
    blind_widow:     { hp: 34, ac: 13, atk: 7, dmg: [2, 8, 3], str: 1, dex: 2, xp: 5 },
    spinner:         { hp: 168, ac: 15, atk: 13, dmg: [2, 8, 12], str: 4, dex: 3, xp: 10 },
    alchemist:       { hp: 265, ac: 14, atk: 13, dmg: [2, 8, 7], str: 3, dex: 2, xp: 10 },
    dark:            { hp: 420, ac: 15, atk: 13, dmg: [2, 8, 9], str: 4, dex: 3, xp: 0, corpse: false }, // Тёмный: финал лагеря, camp-final.js
    spiderling:      { hp: 7, ac: 12, atk: 5, dmg: [1, 4, 1], str: -2, dex: 2, xp: 0.5 },
    larva:           { hp: 3, ac: 8, atk: 1, dmg: [0, 0, 1], str: -3, dex: -2, xp: 0, corpse: false },
    cocoon:          { hp: 8, ac: 8, atk: 0, dmg: [0, 0, 0], str: 0, dex: -5, xp: 0, corpse: false },
    beetle:          { hp: 16, ac: 14, atk: 5, dmg: [1, 8, 0], str: 2, dex: 0, xp: 1 },
    microbe:         { hp: 60, ac: 12, atk: 6, dmg: [1, 8, 2], str: 2, dex: 0, xp: 10 },
    sporeling:       { hp: 40, ac: 12, atk: 7, dmg: [1, 6, 2], str: 1, dex: 0, xp: 2, corpse: false }, // только в Грибной низине
    angler:          { hp: 30, ac: 12, atk: 6, dmg: [1, 6, 2], str: 1, dex: 1, xp: 3 }, // только во втором уровне: Мокрый луг и налёты
    brute_seesaw:    { hp: 73, ac: 11, atk: 9, dmg: [2, 8, 8], str: 4, dex: -1, xp: 4 }, // громила: Обрывы и налёты
    wolf:            { hp: 18, ac: 12, atk: 5, dmg: [1, 4, 1], str: 1, dex: 3, xp: 2 }, // только во втором уровне: Старый лес и налёты
    recruit:         { hp: 16, ac: 13, atk: 4, dmg: [1, 6, 1], str: 1, dex: -1, xp: 2, corpse: false }, // Новобранец в ведре: Старая застава и налёты, camp-foes.js
    tree_mimic:      { hp: 30, ac: 12, atk: 6, dmg: [1, 8, 3], str: 4, dex: -2, xp: 3, corpse: false }, // Мимик-попутчик: Старый лес и налёты, camp-foes.js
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
    maxAreas: 2,           // столько ударов по области может быть объявлено разом
    allyRange: 6,          // на таком расстоянии от героя свои считаются участниками боя
    shy: 3,                // столько ходов после выстрела ещё пробирается в укрытие
    coverRange: 8,         // не дальше ищет укрытие от стрел
    shoveMemory: 4,        // второй толчок за столько ходов — отвечает рывком
    lunge: 2,              // длина рывка
  };
  const NOISE = { fight: 6, door: 8, column: 10, rally: 8 };
  const RALLY = { below: 0.3, turns: 8 }; // раненый одиночка: доля здоровья и сколько ходов бежит к своим

  const RATS = { smellPerTurn: 4, eatTurns: 3, eatHeal: 2, xp: [0, 0.5, 0.5, 0.5, 0.25, 0.25] }; // xp — за крысу, по этажам
  const LARVA = {
    plugRange: 8,          // как далеко идёт к узкому месту
    smell: 14,             // за сколько шагов пути чует ничей труп; ползёт вдвое медленнее крыс
    feedTurns: 2,          // столько ходов нетронутая ест труп, потом кокон
    hatchTurns: 3,         // столько ходов из кокона выходит жук
    goo: 3,                // сколько ходов держится клейкая лужа
    acid: [2, 4, 0],       // тельце едкой лопается через ход после смерти
    glow: 2,               // на каком расстоянии от героя светящаяся его выдаёт
  };
  const SLIME = { splitDamage: 9, minHp: 4, plugRange: 4 }; // урон одного удара, от которого делится; далеко ли проём за спиной героя
  const BRUTE = { jab: [1, 8, 3], lag: 4, hide: 2 };        // тычок, когда замах нечестен; сколько ходов ждёт за щитом; вычет шкуры
  const GHOST = { lurk: 3, patience: 6 };                   // на каком расстоянии ждёт в стене и сколько ходов
  const HOOKMAN = { range: 5, every: 4, hook: [2, 6, 4], back: [2, 2], seek: 4 }; // длина крюка; не чаще раза в столько ходов; удар с подлёта; на сколько шагов отходит; за сколько шагов ищет линию для броска
  const RAIDER = { run: 3, back: [2, 3], leap: [2, 5], every: 5 }; // за сколько шагов добегает и бьёт тем же ходом; на сколько отбегает; с какого расстояния прыгает и не чаще раза в столько ходов
  /* Особенность «Зоркий» у скелета-лучника: дальность взгляда и прибавки по этажу. */
  const KEEN = { sight: 10, ranks: [null, null, null, { hp: 0, atk: 0, dmg: 0 }, { hp: 6, atk: 1, dmg: 1 }, { hp: 10, atk: 3, dmg: 2 }] };
  const MIMIC = {
    escapeDc: 12,
    tongue: [1, 4, 1], tongueRange: 4, tongueCd: 3,  // объявляет за ход, бьёт по прямой, подтягивает и хватает
    book: [1, 4, 0], bookRange: 4, bookDc: 12,       // шкаф: при провале проверки силы сдвигает на клетку
    hideAfter: 3,                                    // столько ходов не видел героя — снова замер предметом
    farAway: 5, vanishAfter: 2,                      // дверь исчезает: герой дальше или столько ходов не виден
    lurk: [5, 10], again: 15, ambush: [2, 6],        // через сколько ходов встанет снова, не чаще какого срока, в скольких шагах от героя
  };
  const SHIELD = { chokeRange: 4, pushChance: 0.34, pushCooldown: 3 };
  const SHAMAN = {
    range: 6, heal: [2, 4, 2], healBelow: 0.5, healCooldown: 3,
    buffBonus: 2, buffTurns: 5, buffCooldown: 4,
    lightning: [6, 6, 0], lightningDc: 15, lightningDelay: 2, lightningCooldown: 4, keepAway: 4,
    patience: 12,          // столько ходов держит расстояние без прикрытия, потом идёт вплотную
    retreatCells: 2,       // столько клеток отхода накрывает молния, когда рядом с героем дерутся
    swapCooldown: 4,       // как часто меняется местами со своим бойцом
  };
  const MOTHER = { callEvery: 3, charge: [2, 6, 3], chargeRange: 5, chargeCooldown: 3, burrowCooldown: 5,
    tunnelCooldown: 12, escort: 1 }; // подкоп к стрелку и сколько крыс выходит следом
  /* Боссы зовут мелочь: один ход уходит на зов, место видно за ход. below — доля здоровья, каждый порог один раз;
   * провалился сразу за два — только последний зов. Награды за призванных нет. */
  const SUMMON = {
    max: 4, gap: 3, reach: 12, // живых призванных разом (и у Матери Крыс); не ближе к герою; как далеко от босса
    boss: [
      { below: 2 / 3, types: ['rats', 'rats', 'rats'] },
      { below: 1 / 3, types: ['rats', 'larva', 'rats', 'larva'] }, // личинки — подальше от героя
    ],
    sack: ['rats', 'rats', 'rats'], // Гаррик, на GARRICK.offerBelow: сперва мешок, потом торг
  };
  const GARRICK = {
    offerBelow: 0.5, offerTurns: 3, stumbleEvery: 3,
    knives: [2, 4, 2], knivesRange: 6, knivesCooldown: 3, smokeTurns: 3, smokeCooldown: 5, bounce: 3,
  };
  /* Простых ударов у Палача нет: от каждого объявленного можно уйти, зато пропущенный отнимает около трети здоровья. */
  const BOSS = {
    chainRange: 4, chain: [4, 8, 8], chainCooldown: 0, freeBelow: 0.35,
    areaDc: 15,            // спасбросок вдвое снижает урон от удара по области
    spin: [4, 8, 12], spinChance: 1, freeSpinChance: 0.6,
    brazier: [4, 8, 8], brazierRange: 7, brazierCooldown: 0, brazierFire: 3,
    leap: [4, 10, 12], leapRange: 7, leapCooldown: 2, freeLeapCooldown: 2, bounce: 3,
    combo: 1, freeCombo: 1, // шанс объявить следующий удар сразу за прошлым
    swapCooldown: 5, swapChance: 0.2, // перехват: обмен местами с героем
  };
  /* Финальные боссы: один из них ждёт на 5 этаже, кто — решает seed. */
  const BOSSES = ['boss', 'spinner', 'alchemist'];
  /* call — зов мелочи: below — доля здоровья, count — сколько выйдет (общий закон — SUMMON). */
  const SPINNER = {
    areaDc: 15, freeBelow: 0.5,
    web: [2, 6, 0], webRange: 6, webCooldown: 6, webTurns: 8, webFire: 2,
    sting: [3, 8, 5], stingChance: 0.75, poison: 3, poisonTurns: 3, bounce: 3, clingChance: 0.45,
    drop: [3, 8, 4], dropRange: 7, climbCooldown: 6, freeClimbCooldown: 3,
    fall: [2, 6, 0], fallGap: 4,        // сгорела паутина под ней: урон и не чаще какого срока открывается
    call: [{ below: 0.5, count: 4 }],
  };
  const ALCHEMIST = {
    areaDc: 15, freeBelow: 0.5, range: 6, keep: 3, bounce: 3,
    acid: [2, 8, 4], fire: [2, 8, 4], smoke: [2, 6, 2], fireTurns: 3, smokeTurns: 4,
    vial: [2, 6, 13], vialChance: 0.95,    // простой бросок между колбами
    flaskCooldown: 1, freeFlaskCooldown: 0, kickCooldown: 3,
    pool: [1, 6, 1], poolTurns: 5, dunk: [4, 6, 0], // лужа: урон за ход; dunk — столкнули его самого
    shelf: [3, 8, 0], grief: 7,          // колбы со стеллажа; с какого расстояния бросается его спасать
    brew: 2, brewFloor: 0.1,             // зелье: потеря здоровья за ход, до какой доли
    call: [{ below: 2 / 3, count: 2 }, { below: 1 / 3, count: 2 }], callRange: 5,
  };
  const MICROBE = {
    splitAt: [0.75, 0.5, 0.25], infectTurns: 10, infect: [1, 4, 0],
    spit: [2, 6, 2], spitDc: 13, spitRange: 6, spitCooldown: 4, blinkCooldown: 4,
  };
  /* Элиты третьего выпуска: числа приёмов; поля на Cd — ходов до повтора. */
  const ELITES = {
    sister_needle: { shift: 2, near: 3, far: 6, dash: 3, snare: [1, 6, 1], throws: 2, max: 4, snareCd: 4 }, // shift — выстрелов с одного места; max — капканов разом
    mute_guard: { strike: [2, 8, 2], push: [1, 6, 1], shot: [1, 8, 3], range: 7, stillCd: 4 },             // stillCd — как часто замирает открытым
    morn: { turns: 3, raise: [0.5, 0.25] },                                                         // через сколько ходов и с какой долей здоровья встаёт; дальше — нет
    anselm: { smell: 7, heal: [2, 4, 2], sizes: 3, growHp: 5, growDmg: 1, begRange: 3, begTurns: 3, bone: [1, 8, 2], boneRange: 5, boneCd: 4 },
    cooper_rum: { kegs: 4, kegCd: 3, torch: [2, 6, 0], torchDc: 13, torchRange: 5, torchCd: 3, bounce: 3 },
    blind_widow: { step: 5, crash: 9, search: 4, jab: [1, 10, 4] },                                       // на сколько клеток слышит шаг и треск; сколько ходов ищет
    /* Фирменные вещи: одна из трёх в награде, если подходит оружию героя. */
    signature: {
      sister_needle: ['wraps', 'wavercloak'], mute_guard: ['janus', 'tempered'], morn_blade: ['throwshield', 'pusher'], morn_bow: ['throwshield', 'pusher'],
      anselm: ['leech', 'bonesetter'], cooper_rum: ['ramshield', 'frost'], blind_widow: ['smokering', 'blackarrow'],
    },
  };
  const DRAGON = { every: 4, fire: [2, 8, 0] };

  /* Выключатель врождённых особенностей (увёртка, обмен местами, толстая шкура); случайные — Content.TRAIT_ODDS.on. Меняют вместе. */
  const SPECIALS = { on: true };
  /* Увёртка от стрел: с какого числа на d20; у прочих видов её нет. */
  const DODGE = { rats: 15, skeleton_archer: 16 };
  /* Случайные особенности. reward — во сколько раз больше опыта и золота; 1 — как за обычного. */
  const TRAITS = {
    reward: 1,
    armored: { ac: 2 },
    nimble: { dodge: 14 },
    fierce: { dmg: 3 }, // прибавка к удару, пока здоровья меньше половины
    swapper: { cooldown: 3 },
    warden: { sight: 2, wake: 6 }, // на сколько клеток дальше замечает; в каком радиусе будит
  };

  const FIRE = { turns: 4, damage: [1, 6, 0], corpseTurns: 3, coals: 1 }; // coals — угли на голом полу
  const SPIKES = [1, 6, 0];
  const FALL = [2, 6, 0];

  /* Толчки: урон от удара о преграду и от катящейся бочки. */
  const PUSH = { collide: [1, 6, 0], barrel: [2, 6, 0], column: [3, 6, 0], columnReach: 2 }; // column — упавшая колонна; columnReach — её длина: пропасть не шире накрывает мостом

  /* Добыча. Золото — [от, до]. find — исходы обыска ящика, урны, шкафа, клетки и бочки: остаток — пусто. */
  const LOOT = {
    chestPotion: [0, 0.9, 1, 0.12, 0.12, 0.12], // по этажам: шанс зелья в сундуке без вещи
    chestItem: 0.45,       // со 2 этажа; последний сундук этажа даёт вещь, если её ещё не было
    elitePotions: 1,
    find: { gold: 0.6, potion: [0, 0.08, 0.08, 0.01, 0.01, 0.01] },
    gold: {
      crate: [2, 5], urn: [2, 5], oil_barrel: [2, 5], bookshelf: [3, 7], cage: [3, 7],
      chest: [8, 14], rat_mother: [15, 25], garrick: [15, 25], boss: [40, 60],
      sister_needle: [15, 25], mute_guard: [15, 25], morn_blade: [15, 25], morn_bow: [15, 25], anselm: [15, 25], cooper_rum: [15, 25], blind_widow: [15, 25],
    },
    foeGold: 1,            // враг даёт от 1 до опыта, умноженного на это
    melt: [6, 12, 22, 40], // переплавка вещи, по ступени
    optionsElite: 3, eliteTier: 1,
  };
  /* Готовый герой пробы второго уровня (docs/camp-trial.md): вещи — [id, ступень], примерно как у прошедшего 5 этаж. */
  const CAMP_HERO = {
    level: 8, potions: 3,
    gear: {
      sword: { weapon: ['sword', 2], offhand: ['shield', 2], armor: ['chainmail', 2], amulet: ['health', 1], ring: ['guard', 2] },
      bow: { weapon: ['bow', 2], offhand: ['quiver', 1], armor: ['leather', 2], amulet: ['health', 1], ring: ['guard', 2] },
    },
  };
  /* Удача: с какого собранного золота какой уровень и с какими весами выпадают ступени вещей. */
  const LUCK = {
    gold: [0, 50, 120, 210, 320],
    tiers: [[80, 20, 0, 0], [58, 34, 8, 0], [38, 40, 19, 3], [22, 40, 29, 9], [10, 32, 40, 18]],
  };
  /* foe — за врага; крыса даёт долю по своему опыту, личинка — larva: стая не раздувает счёт. */
  const SCORE = { floor: 100, foe: 10, larva: 0.25, ending: { left: 300, sick: 500, cured: 1000 } };

  /* Вещи. Массивы из 7 чисел — по силе вещи: ступень (0..3) + усиление (0..3).
   * range — дальность лука, clear — до скольких клеток выстрел без помехи (половина дальности вниз);
   * dice — кости оружия, dmg и hit — прибавки к урону и попаданию; ac — защита; ranged — защита ещё и против
   * дальних атак; hp — здоровье. Остальное подписано у вещи.
   * Закон редкости: любая вещь не слабее любой вещи ступенью ниже в том же слоте. Меняете число — прогоните
   * tests/rarity.test.js, а таблицу сил печатает node tests/power.js. */
  const ITEMS = {
    sword:        { dice: [1, 8], dmg: [2, 3, 3, 4, 4, 5, 5], hit: [0, 0, 1, 1, 2, 2, 3] },
    bow:          { dice: [1, 8], dmg: [2, 3, 3, 4, 4, 5, 5], hit: [0, 0, 1, 1, 2, 2, 3], range: 6, clear: 3 },
    axe:          { dice: [1, 12], dmg: [4, 6, 7, 7, 8, 9, 10], hit: [0, 0, 0, 1, 2, 2, 3], twoHanded: true },
    spear:        { dice: [1, 8], dmg: [3, 3, 4, 4, 5, 6, 7], hit: [0, 1, 1, 3, 3, 3, 4], reach: 2 },
    fireblade:    { dice: [1, 8], dmg: [1, 3, 4, 4, 5, 6, 6], hit: [0, 0, 0, 0, 1, 1, 2], fire: [1, 4], burn: [0, 0, 0, 1, 1, 2, 3] },
    longbow:      { dice: [1, 8], dmg: [2, 3, 3, 5, 6, 7, 8], hit: [3, 3, 4, 4, 4, 4, 5], range: [7, 7, 8, 8, 9, 9, 9], clear: [3, 3, 4, 4, 4, 4, 4] },
    firebow:      { dice: [1, 8], dmg: [2, 2, 2, 3, 4, 5, 6], hit: [0, 1, 1, 2, 2, 2, 3], range: 6, clear: 3, fire: [1, 4], burn: [0, 0, 1, 1, 2, 2, 3] },
    splitbow:     { dice: [1, 8], dmg: [4, 4, 5, 6, 7, 8, 9], hit: [0, 2, 2, 3, 3, 3, 4], range: 6, clear: 3, splash: [0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.75] }, // доля урона соседу
    shield:       { ac: [2, 2, 3, 3, 4, 4, 5], ranged: [0, 1, 1, 2, 2, 3, 3] },
    spikeshield:  { ac: [1, 1, 2, 3, 3, 4, 4], thorns: [2, 3, 3, 4, 5, 5, 6] },       // урон ударившему вплотную
    mirrorshield: { ac: [1, 2, 3, 3, 4, 4, 5], mirror: [0, 1, 2, 3, 4, 5, 6], lightning: 0.5, ranged: [2, 2, 2, 2, 2, 3, 3], hp: [4, 4, 5, 8, 8, 10, 12] }, // mirror — прибавка к урону возвращённой стрелы
    dagger:       { extra: [1, 4], extraDmg: [2, 4, 6, 10, 12, 14, 16] },
    quiver:       { second: [0.17, 0.25, 0.46, 0.56, 0.64, 0.72, 0.8] },               // шанс второй стрелы
    chainmail:    { ac: [16, 16, 17, 17, 18, 18, 19], hp: [0, 3, 3, 6, 6, 9, 9] },
    leather:      { ac: [11, 11, 12, 12, 13, 13, 14], hp: [0, 3, 3, 6, 6, 9, 9], dex: true }, // dex — плюс ловкость
    plate:        { ac: [16, 17, 17, 18, 19, 19, 20], hp: [1, 1, 4, 7, 7, 10, 12] },
    slimehide:    { ac: [14, 15, 15, 15, 16, 16, 17], soak: [1, 1, 2, 2, 3, 3, 4], hp: [1, 2, 2, 5, 6, 9, 9] },  // вычет из каждого удара врага
    shadowcloak:  { ac: [15, 15, 16, 17, 17, 18, 18], notice: [5, 4, 4, 3, 3, 2, 2], hp: [3, 6, 6, 7, 10, 10, 14] }, // с какого расстояния замечают
    health:       { hp: [4, 7, 10, 15, 19, 24, 30] },
    purity:       { resist: [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], hp: [1, 3, 6, 11, 14, 17, 21] }, // resist — доля, которую снимает
    phoenix:      { revive: [0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.75], hp: [3, 6, 9, 13, 16, 20, 25] },                      // доля здоровья после спасения
    guard:        { ac: [1, 1, 2, 2, 3, 3, 4], hp: [0, 5, 6, 10, 10, 13, 14] },
    blood:        { killHeal: [1, 2, 3, 4, 5, 6, 7], hp: [0, 4, 8, 9, 11, 13, 15] },
    might:        { might: [1, 2, 2, 3, 3, 4, 4], push: [2, 2, 3, 3, 4, 4, 5], hp: [0, 0, 3, 5, 8, 8, 12] },
    /* Вторая волна. charges — сколько раз за этаж; числа приёмов не складываются с другими вещами. */
    frost:        { dice: [1, 8], dmg: [0, 1, 2, 3, 4, 5, 6], hit: [2, 2, 2, 3, 3, 3, 4], cold: [1, 4], chill: [0.3, 0.3, 0.4, 0.4, 0.5, 0.5, 0.6] }, // chill — доля урона огнём, которую снимает
    ragged:       { dice: [1, 8], dmg: [2, 3, 4, 4, 5, 6, 7], hit: [1, 2, 2, 2, 2, 2, 3], wound: [1, 1, 1, 3, 4, 5, 6], woundTurns: 3 },
    leech:        { dice: [1, 8], dmg: [2, 3, 4, 5, 6, 7, 8], hit: [3, 3, 3, 3, 3, 3, 4], leech: [6, 8, 10, 12, 15, 18, 22] }, // здоровье за крит
    janus:        { dice: [1, 8], dmg: [1, 1, 2, 3, 4, 5, 5], hit: [1, 1, 1, 2, 2, 2, 3], stance: [1, 2, 2, 2, 2, 2, 3] }, // к попаданию и урону либо к защите
    lastword:     { dice: [1, 8], dmg: [4, 5, 5, 7, 8, 9, 10], hit: [0, 0, 2, 2, 2, 2, 3], vorpal: [15, 18, 21, 24, 28, 32, 36] }, // сверх урона крита элите и боссу
    despair:      { dice: [1, 12], dmg: [3, 4, 5, 7, 8, 9, 10], hit: [1, 2, 2, 2, 2, 2, 3], twoHanded: true, rage: [3, 3, 3, 4, 4, 5, 5] }, // к попаданию и урону при половине здоровья
    bloodpact:    { dice: [1, 8], dmg: [3, 4, 5, 6, 7, 8, 9], hit: [1, 1, 2, 2, 2, 2, 3], pact: [2, 6], pactDmg: [0, 0, 2, 2, 4, 4, 6] },
    throwshield:  { ac: [1, 1, 2, 3, 3, 4, 4], toss: [1, 6], tossDmg: [2, 4, 4, 4, 5, 6, 7], aim: 3, hp: [2, 5, 6, 7, 10, 10, 13] },  // aim — дальность приёма
    floatshield:  { ac: [2, 2, 3, 4, 4, 5, 5], ranged: [0, 0, 0, 1, 1, 1, 2], floats: true, hp: [1, 7, 9, 9, 11, 11, 14] },
    ramshield:    { ac: [1, 1, 2, 3, 3, 4, 4], ram: [2, 4, 4, 4, 5, 6, 7], far: [1, 2, 3, 3, 3, 3, 3], aim: 1, charges: 3, hp: [0, 6, 6, 7, 10, 10, 13] }, // ram — к состязанию, far — на сколько клеток
    vendetta:     { dice: [1, 8], dmg: [3, 4, 5, 7, 8, 9, 10], hit: [1, 2, 2, 2, 2, 2, 3], range: 6, clear: 3, mark: [3, 3, 4, 4, 5, 5, 6] },
    wraps:        { dmg: [1, 2, 2, 3, 4, 5, 6], hit: [0, 0, 1, 2, 2, 3, 3], hp: [0, 0, 0, 1, 4, 7, 10] },
    blackarrow:   { arrow: [4, 8], arrowDmg: [0, 3, 6, 9, 12, 15, 18], charges: 1, dmg: [0, 0, 1, 1, 2, 3, 4], hit: [2, 4, 4, 4, 4, 5, 5], hp: [0, 0, 0, 5, 8, 11, 14] },   // вместо костей лука
    catcher:      { absorb: [2, 2, 3, 3, 4, 5, 6], dmg: [1, 2, 2, 2, 3, 4, 5], hit: [0, 0, 0, 1, 1, 2, 2], hp: [0, 0, 1, 5, 8, 11, 14] },
    tempered:     { ac: [15, 16, 16, 17, 18, 18, 19], hp: [1, 2, 6, 9, 9, 12, 12], tempered: true },
    wavercloak:   { ac: [13, 14, 14, 15, 16, 16, 17], hp: [3, 3, 7, 10, 10, 13, 13], veil: 1 }, // veil — сколько ходов врагов нет помехи после раны
    sporeshell:   { ac: [15, 16, 17, 18, 18, 19, 19], spores: [3, 4, 4, 5, 5, 6, 6], charges: 1, hp: [3, 3, 3, 4, 7, 7, 10] }, // ходов держится облако
    bonesetter:   { mend: [2, 2, 2.5, 2.5, 2.75, 3, 3.25], hp: [0, 3, 5, 10, 13, 16, 19] },
    terrorskull:  { fear: [3, 3, 3, 4, 4, 5, 5], hp: [0, 3, 5, 9, 12, 15, 18], charges: 1 },
    pusher:       { ram: [2, 2, 3, 4, 5, 6, 7], far: [1, 1, 1, 2, 2, 2, 3], aim: 4, charges: 3, hp: [0, 3, 8, 10, 13, 16, 19] },
    dodger:       { charges: [3, 3, 4, 4, 5, 5, 6], hp: [2, 7, 7, 12, 15, 18, 21], evade: true, ac: [0, 0, 1, 1, 1, 2, 2] },
    smokering:    { smoke: [4, 4, 6, 6, 6, 7, 7], hp: [1, 6, 10, 16, 19, 22, 25], charges: 1 },
    madaxe:       { dice: [1, 12], dmg: [4, 5, 7, 7, 8, 9, 10], hit: [0, 0, 0, 1, 1, 1, 2], hp: [2, 2, 2, 7, 10, 13, 16], rooted: true },
    turtleshell:  { ac: [17, 18, 19, 20, 21, 21, 22], hp: [2, 2, 2, 2, 2, 5, 5], lag: 5 }, // в бою каждый lag-й шаг пропадает
  };

  /* Особые вещи второго уровня (camp-items.js, docs/camp-items.md): лежат только в главных сундуках локаций, всегда легендарные. Массивы — как в ITEMS.
   * Числа слота — чуть скромнее соседних легендарных: остальное даёт особенность. charges — раз за волну.
   * bubble — гасит удар целиком; leap — через сколько клеток провала прыгает; firm — ветер, толчки и рывки не сдвигают; puff — ходов врагов держится облачко;
   * pack — преимущество рядом со стражей; glass — ходов срастается; bell — радиус; fist — отброшенный в преграду падает; rally — стража бьёт вне очереди;
   * mug — во сколько раз чай сильнее; watch — к защите обоих, watchReach — на каком расстоянии от стража; lantern — к попаданию стражи;
   * vine и sapper — приёмы с целью, aim — дальность; horn — ходов отряд идёт на героя; oath — к урону, пока котелок цел. */
  const CAMP_ITEMS = {
    bubblering:  { hp: [4, 7, 10, 13, 16, 19, 22], charges: 1, bubble: true },
    draftcloak:  { ac: [14, 15, 15, 16, 17, 17, 18], hp: [3, 5, 7, 9, 11, 14, 15], leap: 2, firm: true },
    sporering:   { hp: [2, 5, 8, 10, 13, 16, 19], puff: [1, 2, 2, 2, 3, 3, 4] },
    wolfcloak:   { ac: [14, 15, 15, 16, 17, 17, 18], hp: [3, 5, 7, 10, 12, 15, 16], pack: true },
    glassblade:  { dice: [1, 8], dmg: [2, 3, 4, 5, 6, 7, 8], hit: [1, 1, 2, 2, 2, 3, 3], glass: 3, shatter: 2 }, // shatter — во сколько раз сильнее первый удар
    glassbow:    { dice: [1, 8], dmg: [2, 3, 4, 5, 6, 7, 8], hit: [1, 1, 2, 2, 2, 3, 3], range: 7, clear: 3, glass: 3, shatter: 2 },
    handbell:    { hp: [1, 4, 7, 10, 13, 16, 19], charges: 1, bell: 2 },
    stonefist:   { push: [1, 2, 2, 3, 3, 4, 4], hp: [1, 4, 7, 9, 12, 15, 18], fist: true },
    whistle:     { hp: [1, 4, 7, 10, 13, 16, 19], charges: 1, rally: true },
    mug:         { hp: [3, 6, 9, 12, 15, 18, 21], mug: 1.5 },
    watchcloak:  { ac: [14, 15, 15, 16, 17, 17, 18], hp: [2, 4, 6, 9, 11, 14, 15], watch: 2, watchReach: 3 },
    lantern:     { hp: [2, 5, 8, 11, 14, 17, 20], lantern: 3 },
    livevine:    { hp: [2, 5, 8, 11, 14, 17, 20], charges: 1, aim: 4, vine: true },
    raidhorn:    { hp: [1, 4, 7, 10, 13, 16, 19], charges: 1, horn: 8 },
    sapperpack:  { ac: [15, 16, 16, 17, 18, 18, 19], hp: [2, 4, 6, 8, 10, 13, 14], charges: 1, aim: 1, sapper: true },
    oath:        { hp: [2, 4, 6, 8, 11, 14, 17], oath: 3 },
  };
  Object.assign(ITEMS, CAMP_ITEMS);

  /* Правила второй волны: радиус спор; с какой ступени вещь снимает проклятую; какие объявленные приёмы — броски (их ловят перчатки). */
  const WAVE2 = { sporeRadius: 2, curseTier: 2, thrown: ['knives', 'brazier_throw', 'torch', 'web', 'flask_acid', 'flask_fire', 'flask_smoke'] };

  /* Мимик-сундук, проглотивший вещь (docs/release-3.md, «Мимик»): что даёт ему каждая вещь — items, числа свойства — effects.
   * Массивы из 7 чисел — по силе вещи, как в ITEMS. Мимик получает только это свойство, а не числа самой вещи.
   * Действует и против меча, и против лука; защита такова, что попасть по мимику можно не реже minHit. */
  const MIMIC_GIFT = {
    minHit: 0.35, minTier: 1, shutAc: 4, // shutAc — «захлопнулся»: защита от дальних атак
    effects: {
      damage:  { dmg: [1, 1, 2, 3, 3, 4, 4] },
      health:  { hp: [4, 6, 9, 12, 15, 18, 21] },
      fire:    { burn: [1, 1, 2, 2, 3, 3, 4] },              // ходов горит клетка укушенного
      cold:    { turns: [1, 1, 1, 1, 1, 1, 1] },             // следующих атак героя с помехой
      wound:   { wound: [1, 1, 2, 2, 3, 3, 4], woundTurns: 3 },
      heal:    { heal: [2, 3, 4, 5, 6, 7, 8] },              // за укус
      armor:   { ac: [1, 1, 2, 2, 3, 3, 3] },
      soak:    { soak: [1, 1, 2, 2, 3, 3, 3] },              // вычет из удара, но не меньше 1 урона
      thorns:  { thorns: [1, 2, 2, 3, 3, 4, 4] },
      reflect: { every: 2 },                                 // только промах: стрела назад не чаще раза в every ходов, меч — помеха следующей атаке
      absorb:  { absorb: [1, 1, 2, 2, 3, 3, 3] },            // и стрелы, и меч; не меньше 1 урона
      revive:  { revive: [0.2, 0.25, 0.3, 0.4, 0.45, 0.5, 0.5] },
      push:    { cells: 1 },
      spit:    { dice: [1, 6], dmg: [0, 0, 1, 2, 2, 3, 3], range: 5 },
      smoke:   { turns: [2, 2, 2, 3, 3, 3, 3] },             // smoke, spores, fear — один раз за бой
      spores:  { turns: [2, 2, 3, 3, 3, 4, 4] },
      fear:    { turns: [1, 1, 1, 2, 2, 2, 2] },
    },
    items: {
      sword: 'damage', axe: 'damage', spear: 'damage', dagger: 'damage', quiver: 'damage', janus: 'damage', lastword: 'damage',
      despair: 'damage', bloodpact: 'damage', madaxe: 'damage', wraps: 'damage', blackarrow: 'damage',
      health: 'health', purity: 'health', bonesetter: 'health', shadowcloak: 'health', dodger: 'health',
      fireblade: 'fire', frost: 'cold', ragged: 'wound', leech: 'heal', blood: 'heal',
      shield: 'armor', chainmail: 'armor', leather: 'armor', plate: 'armor', tempered: 'armor', turtleshell: 'armor', wavercloak: 'armor',
      guard: 'armor', throwshield: 'armor', floatshield: 'armor',
      slimehide: 'soak', spikeshield: 'thorns', mirrorshield: 'reflect', catcher: 'absorb', phoenix: 'revive',
      might: 'push', ramshield: 'push', pusher: 'push',
      bow: 'spit', longbow: 'spit', firebow: 'spit', splitbow: 'spit', vendetta: 'spit',
      smokering: 'smoke', sporeshell: 'spores', terrorskull: 'fear',
    },
  };

  const FEATS = {
    tough: { hp: 2 },          // за каждый уровень
    lucky: { rerolls: 2 },     // за этаж
    arrowbane: { ac: 5, thrown: ['brazier_throw', 'spit', 'torch', 'web', 'flask_acid', 'flask_fire', 'flask_smoke'] }, // thrown — броски по области: прибавка к спасброску
    executioner: { dmg: 4 },   // по тем, у кого меньше половины здоровья
    pinning: { every: 3 },     // ходов между захватами одной цели
    pointblank: { dmg: -3 },   // выстрел по врагу вплотную слабее
    sentinel: { hit: -5, dmg: -5 }, // удар вдогонку хуже обычного
    /* Третий выпуск, логика — feats.js. every — раз в сколько ходов; on: false — черту не предлагать, и она не действует. */
    charger: { cells: 2, dmg: 5 },
    watchful: { sight: 2 },    // на сколько клеток дальше обзора отмечены враги
    second: { tries: 3 },      // за этаж
    delver: { factor: 0.5, range: 3, traps: ['spikes', 'fall'] },
    bastion: {},
    spellbreaker: { every: 3 },
    thickskin: { soak: 1 },
    vanish: { below: 0.5, turns: 3 },
    dread: { chance: 0.5, turns: 3 },
    heavyswing: { hit: -4, dmg: 6 },
    parry: { ac: 3, every: 3 },
    hamstring: {},
    deadeye: { hit: -4, dmg: 7 },
    skulker: { dmg: 9 },
    piercer: { on: false, dice: 2 }, // убрана по слову владельца: почти повторяла ricochet
    rebound: { every: 4 },
  };

  /* Чтение записок, логика — reading.js (docs/reading.md). */
  const READING = {
    table: 0.3,                       // доля столов с запиской сверх обещанной сюжетной
    shelf: 0.25,                      // доля обысков шкафа с книгой, за счёт золота
    dc: [0, 11, 11, 13, 13, 15],      // индекс — этаж
    stats: {                          // прибавки героев; mastery — где добавляется мастерство
      sword: { int: 0, wis: 1, cha: 1 },
      bow: { int: 1, wis: 2, cha: 0 },
      warlock: { int: 1, wis: 0, cha: 3, mastery: 'cha' },
    },
    success: 12, fail: 8,             // ходов
    effects: {
      insight: { hit: 2 },
      clarity: { regen: 4, calm: true },   // +1 здоровья раз в столько ходов; помеха не накладывается
      poise: { contest: 1, notice: -2 },
      headache: { hit: -1 },
      dread: { notice: 2 },
      mockery: { contest: -1 },
    },
    gifts: { vigor: 5 },
    fire: { damage: [1, 6, 0], turns: 3 },
    dream: { ghostFrom: 4, rats: 2, distance: [4, 6] },
    oath: 10,                         // в каком радиусе враги узнают, где герой
  };

  const rats = (n) => new Array(n).fill('rats');
  /* Проба второго уровня: лагерь (camp.js, docs/camp-trial.md). Сроки — в ходах, доли — от здоровья. */
  /* Чай: step — раз в сколько ходов шаг бесплатный, ac — к защите Тихона; heal раз в every ходов — герою и Тихону; sight — на сколько
   * клеток дальше видно всем, hit — к попаданию героя и Тихона. Смесь двух трав — оба действия, но слабее.
   * Травы биомов: guard — к защите героя, burn — кости огня к каждому удачному удару, crit — по не заметившему врагу бросок от этого числа — крит
   * (2 — любой, кроме единицы), tough — на сколько слабее ранят стрелы и броски, temp — временное здоровье сразу при чаепитии. */
  const TEAS = {
    mint: { step: 4, ac: 2 }, honey: { heal: 3, every: 4 }, glow: { sight: 3, hit: 3 },
    honey_mint: { step: 6, ac: 1, heal: 2, every: 4 }, glow_mint: { step: 6, ac: 1, sight: 2, hit: 2 }, glow_honey: { heal: 2, every: 4, sight: 2, hit: 2 },
    bark: { guard: 2 }, pepper: { burn: [1, 4, 0] }, moon: { crit: 2 }, iron: { tough: 3 }, rusk: { temp: 12 },
  };
  /* Доля травы в смеси. Чай из двух трав собирается сам: ключ — травы по алфавиту через «_». */
  const HALF = {
    mint: { step: 6, ac: 1 }, honey: { heal: 2, every: 4 }, glow: { sight: 2, hit: 2 },
    bark: { guard: 1 }, pepper: { burn: [1, 2, 0] }, moon: { crit: 11 }, iron: { tough: 2 }, rusk: { temp: 8 },
  };
  const LEAVES = Object.keys(HALF).sort();
  LEAVES.forEach((a, i) => LEAVES.slice(i + 1).forEach((b) => { if (!TEAS[a + '_' + b]) TEAS[a + '_' + b] = { ...HALF[a], ...HALF[b] }; }));
  const CAMP = {
    /* Локации за тропами лагеря — отдельные карты (places.js, biomes.js, docs/biomes.md): имя и трава. Порядок ничего не значит. */
    biomes: {
      meadow: { name: 'Мокрый луг', herb: 'mint' }, cliffs: { name: 'Обрывы', herb: 'honey' }, lowland: { name: 'Грибная низина', herb: 'glow' },
      forest: { name: 'Старый лес', herb: 'bark' }, glass: { name: 'Стеклянная теплица', herb: 'pepper' }, chapel: { name: 'Затопленная часовня', herb: 'moon' },
      quarry: { name: 'Каменоломня', herb: 'iron' }, outpost: { name: 'Старая застава', herb: 'rusk' },
    },
    /* Тайная локация: к ней ведёт ниша за провалом в одной из восьми (biomes.js). */
    secret: { id: 'nest', name: 'Гнездо', herb: null },
    /* Лагерь без героя: raid — сколько последних ходов налёта доигрывается; calm — ближе стольких клеток к вошедшему никого нет. */
    away: { raid: 40, calm: 5 },
    pot: { lives: 2, rest: 6 },       // rest — следующий удар не раньше чем через столько ходов
    raid: {
      first: 120, next: 140, warn: 20, // до первого налёта, после отбитого, за сколько предупреждают
      /* Волны — отрядами (camp-squads.js): role — wedge клин, flank обход, archers стрелки, crawlers ползуны; foes — в каком порядке входят;
       * other: true — из других ворот. guests — обитатели локации, где герой не был (wild), а если был везде — tame; каждый вместо rats крыс и приходит своей тропой. */
      waves: [
        { squads: [{ role: 'wedge', foes: [...rats(8), 'larva', ...rats(7), 'larva', 'larva'] }] },
        {
          squads: [
            { role: 'flank', foes: rats(5) },
            { role: 'wedge', foes: ['shieldbearer', 'shieldbearer', 'shieldbearer', ...rats(11)] },
            { role: 'archers', foes: ['skeleton_archer', 'skeleton_archer', 'skeleton_archer'] },
          ],
          guests: { wild: 3, tame: 1, rats: 2 },
        },
        { // большой обход
          squads: [
            { role: 'flank', foes: ['raider', ...rats(9)] },
            { role: 'wedge', foes: ['brute', 'shieldbearer', 'shieldbearer', 'shieldbearer', ...rats(11)] },
            { role: 'archers', foes: ['skeleton_archer', 'skeleton_archer', 'skeleton_archer', 'skeleton_archer'] },
          ],
          guests: { wild: 4, tame: 1, rats: 2 },
        },
        { // с двух сторон сразу
          squads: [
            { role: 'wedge', foes: ['brute', 'shieldbearer', 'shieldbearer', ...rats(12)] },
            { role: 'archers', foes: ['skeleton_archer', 'skeleton_archer', 'skeleton_archer'] },
            { role: 'wedge', foes: ['brute', 'shieldbearer', 'raider', ...rats(9)], other: true },
            { role: 'archers', foes: ['skeleton_archer', 'skeleton_archer'], other: true },
          ],
          guests: { wild: 4, tame: 2, rats: 2 },
        },
      ],
      guests: { meadow: ['angler', 'slime', 'raider'], cliffs: ['brute_seesaw', 'hookman', 'raider'], lowland: ['beetle', 'slime', 'beetle'], // кто приходит из локации, по порядку
        forest: ['wolf', 'tree_mimic', 'wolf'], glass: ['beetle', 'larva', 'beetle'], chapel: ['skeleton_archer', 'slime', 'skeleton_archer'], quarry: ['hookman', 'skeleton_archer', 'hookman'], outpost: ['recruit', 'shieldbearer', 'skeleton_archer'] },
      wait: 6, lead: 24, mark: 8,     // сколько ходов отряды ждут друг друга у лагеря; насколько раньше может выйти обход; в скольких шагах от входа стрелка
      distract: 3, squeeze: 3,        // скольких из отряда разом отвлекут герой и жаровни; сколько врагов за ход ищут, где обойти своих
      /* Место стрелка: в скольких клетках от цели, как далеко его ищет, с какого расстояния до котелка; ближе push стреляет, наступая. */
      nest: { from: 5, to: 6, seek: 14, near: 14, push: 3 },
      blind: 3, volley: 10,           // ходов без цели и выстрелов с места, после которых стрелок идёт вперёд
      /* Кто погнался за героем до лагеря: виды, сколько их бывает разом, через сколько ходов входят в уже идущий налёт, сколько ждут, пока герой отойдёт от их тропы. */
      trackers: { types: ['wolf'], most: 6, after: [3, 5], patience: 6 },
      perTurn: 12, spread: 4,         // сколько входит за ход; не дальше скольких шагов от ворот
      lure: 2, wander: 4, patience: 2, // с какого расстояния защитник отвлекает; то же у только что опрокинутого котелка; сколько ходов гонится зря
      potChance: 1,                   // рядом и котелок, и защитник: шанс, что замахнётся на котелок
    },
    /* Прибавки врагам лагеря и луга к их обычным числам (ENEMIES): герой здесь 8 уровня и выше. Кого нет — без прибавок. */
    foes: {
      rats: { hp: 3, atk: 5, dmg: 2 },
      skeleton_archer: { hp: 12, atk: 2, dmg: 1 },
      slime: { hp: 14, atk: 4, dmg: 3 },
      shieldbearer: { hp: 24, atk: 2, dmg: 2 },
      raider: { hp: 12, atk: 4, dmg: 3 },
      hookman: { hp: 10, atk: 4, dmg: 3 },
      angler: { hp: 10, atk: 4, dmg: 3 },
      shaman: { hp: 0, atk: 2, dmg: 2 },
      beetle: { hp: 8, atk: 4, dmg: 2 },
      wolf: { hp: 10, atk: 4, dmg: 3 },
      recruit: { hp: 12, atk: 4, dmg: 3 },
      tree_mimic: { hp: 14, atk: 3, dmg: 3 },
    },
    /* Локация без героя (camp-still.js): walk — за сколько последних ходов враги дохаживают; heal — ходов на единицу здоровья; ripe — столько
     * ходов личинка зреет до кокона, apart — зреют вразнобой; pack — за столько ходов крысы сходятся в стаю. */
    still: { walk: 30, heal: 3, ripe: 60, apart: 20, pack: 10 },
    tikhon: { hp: 48, ac: 18, atk: 8, dmg: [1, 8, 6], guard: 3, up: 0.5 }, // guard — на сколько клеток отходит от поста; up — с какой долей встаёт от чая
    /* Подмога (camp-allies.js, docs/camp-allies.md): приходит за две волны подряд. from — за сколько шагов до котелка выходит, post — в скольких шагах от него
     * встаёт, tries — сколько мест примеряет. */
    aid: { from: 7, post: [2, 4], tries: 12 },
    guards: {
      marta: { hp: 34, ac: 15, atk: 8, dmg: [1, 6, 3], arrows: 2, range: 7, guard: 3 }, // стрел за ход; guard — на сколько клеток отступает от поста
      /* whistle — раз в сколько ходов отталкивает. Гряда: reach — не дальше от поста, pot — не ближе к котелку, stones — камней не больше, count — гряд
       * разом, second — через сколько ходов вторая, move — переставить, fall — осыпается без Осипа, detour — обход короче стольких лишних шагов не
       * годится, tries — сколько мест проверяет. */
      osip: { hp: 30, ac: 14, whistle: 4, ridge: { reach: 6, pot: 3, stones: 8, count: 2, second: 4, move: 8, fall: 3, detour: 6, tries: 10 } },
    },
    drake: { hp: 1, ac: 10, every: 4, range: 3, fire: [4, 6, 0] },
    /* Финальная волна (camp-final.js, docs/final-wave.md). Числа самого Тёмного — ENEMIES.dark. */
    final: {
      parts: [2 / 3, 1 / 3],          // доля здоровья, с которой начинаются вторая и третья части
      wave: { squads: [{ role: 'wedge', foes: ['brute', 'shieldbearer', 'shieldbearer', ...rats(6)] }, { role: 'archers', foes: ['skeleton_archer', 'skeleton_archer'] }] },
      traits: 3, fetch: 3, apart: 4,  // черт от прошлого героя; ходов дома, если дракошка принёс из локации; ближе к герою Тёмный не выйдет
      lose: 12, back: 4,              // столько ходов не достал героя — идёт к котелку; герой ближе стольких клеток к котелку — снова за ним
      ring: { radius: [10, 7, 5], turns: 3, wait: 12 }, // клеток от котелка по частям; за сколько ходов видно; дольше отряд на тропе не ждут
      /* every — перерыв приёма в ходах, first — от начала волны или части. */
      every: { push: 4, rush: 5, volley: 5, keg: 5, trip: 4, trick: 6, clot: 5 },
      first: { keg: 3, trick: 4, clot: 4 },
      shot: [2, 6, 7],                // простой выстрел; простой удар — ENEMIES.dark.dmg
      rush: { far: 4, dmg: [3, 8, 8], dc: 15 }, volley: { dmg: [3, 8, 6], dc: 15 },
      keg: { near: 6, far: 7, dmg: [3, 6, 2] }, // до героя и длина качения
      rite: { turns: 2, every: 10, breaks: 12, seek: 5, stains: 5 }, // breaks — урон в 1/12 здоровья срывает; seek — за сколько клеток идёт к лежащему
      potion: { below: 0.2, heal: 45, apart: 3, steps: 3 },
      night: { ac: 3, heal: 2, lamp: 3, fire: 2, glow: 2, lamps: 2 }, // на свету защита ниже на ac; lamp, fire — на сколько клеток светят жаровня и огонь; lamps — меньше жаровен не бывает
      warn: 2,                        // за сколько ходов видны приёмы арены
      wind: { half: 1, far: 2 }, water: { r: 2 }, cart: { dmg: [2, 8, 4], dc: 14 },
      clot: { turns: 4, hit: 3, ac: 3, heal: 12, lies: 8, most: 3 },
      powers: { hp: 40, ac: 1, hit: 2, dmg: 2, push: 2, soak: 2, finish: 4, potion: 20 }, // что дают черты прошлого героя
    },
    reward: { xp: [11, 12, 13, 14], gold: [20, 32, 44, 56], mark: 0.25 }, // за отбитую волну: основа по номеру; доля основы за каждую из трёх отметок
    heat: { seats: 2, turns: 3, walk: 10 }, // жаровня манит налётчиков: сколько мест; сколько ходов греется, прежде чем опрокинуть; дольше не идёт
    call: { far: 6, to: 3, back: 3 },  // позвать дракошку: только если герой дальше far от котелка; сколько летит к нему и назад
    brew: 8,
    teas: TEAS, mint: TEAS.mint,
    /* Сундуки на карте: tier — ступень не ниже, options — вещей на выбор. sign — с какого расстояния видна примета находки. */
    chests: { item: { tier: 2, options: 2 }, best: { tier: 3, options: 3 }, cart: { gold: [25, 40], potions: 1 } },
    /* Главный сундук локации: одна особая вещь и common из общего набора ступенью не ниже least. unfit — чего на втором уровне нет ни в каком сундуке:
     * заразы почти нет, привал редок, кости лечения не пополнить. */
    treasure: { common: 2, least: 2, tier: 3, unfit: ['purity', 'bonesetter', 'bloodpact'] },
    sign: 16, goo: 99999,             // goo — слизь низины не высыхает
    /* Эффекты луга, обрывов и низины (zone-fx.js), числа — с арены, docs/zones-result.md. dc — сложность проверки, r и shot — клетки, остальное — ходы, если не сказано.
     * Сколько чего (toads, mounds, ponds, count, cracks, crates, plates, pits) — на одну поляну локации, а полян три. */
    fx: {
      calm: 6,                        // ближе бодрых врагов нет — экран сам пережидает тишину и полёт
      choir: { toads: 3, sing: 5, hush: 2, r: 2, dmg: [2, 8, 0], pull: 2, dc: 13, sneak: 16 }, // pull — на сколько клеток тянет язык
      bubbles: { mounds: 3, ponds: 1, every: 5, speed: 2, life: 3, hold: 3, dc: 13, rideDc: 13, least: 1, shot: 6 }, // least — короче полёт не предлагаем
      vane: { count: 1, cracks: 1, crates: 1, every: 5, lock: 2, far: 2, dc: 16, leapDc: 13, leap: 4, crate: [3, 8, 0], crateFar: 4, shot: 6, head: 4, tail: 2 },
      seesaw: { plates: 1, far: 3, wind: 2, land: [3, 8, 0], crash: [3, 8, 0], dc: 13, heavyDc: 10, sack: 8, shot: 6 },
      caps: { count: 6, pits: 1, len: 3, fold: 3, chain: 3, hit: [4, 8, 0], dc: 13 },
      spore: { count: 1, near: 2, fuse: 2, dmg: [4, 8, 0], dc: 13 },
    },
    /* Удильщик и Громила на качелях (wild-foes.js). */
    wild: {
      /* len — длина лески; pull — на сколько тянет; every — ходов между замахами; taut — ходов висит; tug — на сколько слетает рыбак; hookless — ходов без крюка после стрелы;
       * seek — за сколько шагов ищет место; patience — столько ходов в налёте ищет стражника; guardStr, guardDmg — спасбросок и урон стражи. */
      angler: { len: 5, dc: 13, dmg: [2, 8, 0], pull: 2, every: 7, taut: 2, tugDc: 13, tug: 2, hookless: 8, seek: 5, patience: 6, guardStr: 3, guardDmg: [2, 6, 0] },
      /* leap — с какого расстояния запрыгивает; every — ходов между прыжками; herd — между загнанными крысами, drive — за сколько шагов загоняет; rest — ходов отдыха;
       * lurk — столько ходов ждёт у плиты героя не дальше watch; fling, flung, dc — бросок крысы в налёте: на сколько клеток, урон, спасбросок Ловкости. */
      brute: { leap: 2, every: 6, herd: 12, drive: 3, rest: 3, lurk: 3, watch: 7, fling: 3, flung: [3, 8, 0], dc: 13 },
    },
  };

  return {
    HERO, HERO_CAMP, heroOf, CAMP_HERO, ENEMIES, MICROBE_BIT, AI, NOISE, RATS, LARVA, SLIME, BRUTE, GHOST, HOOKMAN, RAIDER, KEEN, RALLY, MIMIC, SHIELD, SHAMAN, MOTHER, SUMMON, GARRICK,
    BOSS, MICROBE, DRAGON, FIRE, SPIKES, FALL, PUSH, LOOT, LUCK, SCORE, ITEMS, CAMP_ITEMS, FEATS, DODGE, TRAITS, SPECIALS,
    WAVE2, MIMIC_GIFT, READING, ELITES, BOSSES, SPINNER, ALCHEMIST, CAMP,
  };
});
