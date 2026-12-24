/* Вещи, удача и черты: имена, описания, что на герое сейчас действует, что выпадает. Числа — в rules.js.
 * Чистые функции, вход не меняют; исключение — раздел «Вещи в бою» внизу, его зовёт combat.js. Браузер: глобал Items (после rules и feats, до ai). Node: require('./items.js').
 *
 * Вещь: { id, tier: 0..3, plus: 0..3 }; у сработавшего феникса ещё spent: true, у «Двуликого» в защите — on: true.
 * ITEMS[id] = { slot, name, kind, drop, use, charges, cursed }   drop: false — стартовая, из добычи не выпадает;
 *                        use: null | self | target | toggle; charges — раз за этаж у обычной ступени, 0 — без зарядов
 *                        camp: true — особая вещь второго уровня (camp-items.js); spot: true — приём ставит что-то на клетку, а не бьёт врага
 *                        condition: { id, text } — есть у вещей, чья полная сила требует трудного условия
 * describe(item, hero, camp) → { name (уже с «+N»), tier, tierName, slotName, cursed, special, lines }; проклятие — отдельной строкой;
 *                        camp: true — второй уровень, там вместо «за этаж» везде «за волну» (waved(text) — эта же замена)
 * teach({ id: { refuse, use } }) — приёмы вещей из другого модуля; refuse(w, n, a, e) → причина | null, use(w, n, it, a, e) → как USE
 * tierOf(rng, hero, least) — ступень по прежней удаче
 * uses(hero)           → [{ slot, id, name, use, left, max, active }] что можно применить действием use;
 *                        left и max — null, если без счёта; у «Кровавого договора» это кости лечения
 * charge(hero, slot)   → { left, max } или null; годится и для вещей, которые срабатывают сами (кольцо ловкача)
 * mimicGift(item)      → { effect, text, …числа } что вещь даёт проглотившему её мимику; таблица — MIMIC_GIFT в rules.js
 * modes(hero, item)    → что можно сделать с предложенной вещью: equip, upgrade, gold
 * meltGold(item)       → сколько золота даст переплавка
 * luck(hero)           → { tier: 0..4, gold, next }   next — сколько всего золота нужно до следующего уровня или null
 * stats(hero)          → сумма действующих вещей (поля перечислены у функции)
 * roll(rng, hero, more), rollMany(rng, hero, count, more) — случайная вещь; rng: { next() → 0..1 } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'), require('./feats.js'));
  else root.Items = factory(root.Rules, root.Feats);
})(typeof self !== 'undefined' ? self : this, function (R, Feats) {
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
    frost: item('weapon', 'sword', 'Стужа'),
    ragged: item('weapon', 'sword', 'Рваный клинок'),
    leech: item('weapon', 'sword', 'Пиявка'),
    janus: { ...item('weapon', 'sword', 'Двуликий'), use: 'toggle' },
    lastword: item('weapon', 'sword', 'Последний довод'),
    despair: item('weapon', 'sword', 'Секира отчаяния'),
    bloodpact: { ...item('weapon', 'sword', 'Кровавый договор'), use: 'self' },
    throwshield: { ...item('offhand', 'sword', 'Летучий щит'), use: 'target' },
    floatshield: item('offhand', 'sword', 'Парящий щит'),
    ramshield: { ...item('offhand', 'sword', 'Щит-таран'), use: 'target' },
    vendetta: item('weapon', 'bow', 'Лук вендетты'),
    wraps: item('offhand', 'bow', 'Обмотки стрелка'),
    blackarrow: { ...item('offhand', 'bow', 'Чёрная стрела'), use: 'target' },
    catcher: item('offhand', 'bow', 'Перчатки ловца'),
    tempered: item('armor', 'any', 'Закалённые латы'),
    wavercloak: item('armor', 'any', 'Зыбкий плащ'),
    sporeshell: { ...item('armor', 'any', 'Споровый панцирь'), use: 'self' },
    bonesetter: item('amulet', 'any', 'Амулет костоправа'),
    terrorskull: { ...item('amulet', 'any', 'Череп ужаса'), use: 'self' },
    pusher: { ...item('ring', 'any', 'Кольцо толкача'), use: 'target' },
    dodger: item('ring', 'any', 'Кольцо ловкача'),
    smokering: { ...item('ring', 'any', 'Дымное кольцо'), use: 'self' },
    madaxe: { ...item('weapon', 'sword', 'Топор безумца'), cursed: true },
    turtleshell: { ...item('armor', 'any', 'Панцирь черепахи'), cursed: true },
  };
  /* Особые вещи второго уровня: в подземелье не выпадают, мимик их не глотает. */
  const special = (slot, name, use = null, kind = 'any') => ({ ...item(slot, kind, name, false), use, camp: true });
  Object.assign(ITEMS, {
    bubblering: special('ring', 'Кольцо пузыря'),
    draftcloak: special('armor', 'Плащ сквозняка'),
    sporering: special('ring', 'Кольцо спор'),
    wolfcloak: special('armor', 'Волчий плащ'),
    glassblade: special('weapon', 'Стеклянный клинок', null, 'sword'),
    glassbow: special('weapon', 'Стеклянный лук', null, 'bow'),
    handbell: special('amulet', 'Колокольчик', 'self'),
    stonefist: special('ring', 'Каменный кулак'),
    whistle: special('amulet', 'Свисток сержанта', 'self'),
    mug: special('amulet', 'Кружка дракошки'),
    watchcloak: special('armor', 'Плащ часового'),
    lantern: special('amulet', 'Фонарь смотрителя'),
    livevine: special('ring', 'Живая лоза', 'target'),
    raidhorn: special('amulet', 'Рог налёта', 'self'),
    sapperpack: { ...special('armor', 'Сапёрный ранец', 'target'), spot: true },
    oath: special('ring', 'Обет караульного'),
  });
  for (const [id, it] of Object.entries(ITEMS)) {
    const n = R.ITEMS[id].charges || 0;
    ITEMS[id] = { use: null, cursed: false, ...it, charges: Array.isArray(n) ? n[0] : n };
  }
  /* Трудное условие, без которого сила вещи обычная. Только с ним вещь вправе в пике обогнать следующую ступень. */
  const conditional = (id, key, text) => { ITEMS[id].condition = { id: key, text }; };
  conditional('splitbow', 'cluster', 'только если враги стоят вплотную друг к другу');
  conditional('phoenix', 'once', 'спасает один раз, потом сила истрачена');
  conditional('leech', 'crit', 'лечит только критический удар');
  conditional('lastword', 'crit', 'только критический удар');
  conditional('despair', 'lowhp', 'только пока здоровья половина или меньше');
  conditional('bloodpact', 'spend', 'за каждый сильный удар платите костью лечения');
  conditional('vendetta', 'first', 'только по первой цели на этаже');
  conditional('blackarrow', 'charge', 'один особый выстрел за этаж');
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
    arrowbane: feat('any', 'Гроза стрел', `+${F.arrowbane.ac} к защите от стрел, бросков, языка мимика и цепи`),
    executioner: feat('any', 'Палач', `+${F.executioner.dmg} к урону по врагам, у которых меньше половины здоровья`),
    cleave: feat('sword', 'Размах', 'Убили вплотную: ещё удар по другому, оставшиеся удары не сгорают. Раз за ход — шаг к цели'),
    sentinel: feat('sword', 'Страж', `Враг рядом сам уходит: удар первым (−${-F.sentinel.dmg} к броску и урону), попали — остался. Раз за ход`),
    shieldbreaker: feat('sword', 'Щитолом', 'Раз за ход попадание пробует оттолкнуть врага'),
    ricochet: feat('bow', 'Рикошет', 'Убили: стрела летит в ближайшего видимого врага'),
    pointblank: feat('bow', 'В упор', `Первый выстрел за ход: враг рядом не мешает; по нему самому тоже, но урон −${-F.pointblank.dmg}`),
    pinning: feat('bow', 'Пригвоздить', `Стрела лишает цель следующего шага, не чаще раза в ${F.pinning.every} хода. Босса не держит`),
    ...Feats.FEATS,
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
    return at(R.ITEMS[it.id], it);
  }
  function at(table, it) {
    const out = {};
    for (const [key, v] of Object.entries(table)) out[key] = Array.isArray(v) && v.length === 7 ? v[power(it)] : v;
    return out;
  }

  /* Действует ли вещь слота: двуручное оружие занимает вторую руку, парящему щиту это не мешает. */
  const active = (hero, slot) => !!hero.gear[slot] && (slot !== 'offhand' ||
    !R.ITEMS[hero.gear.weapon.id].twoHanded || !!R.ITEMS[hero.gear.offhand.id].floats);

  const gainOf = (hero) => R.HERO_CAMP.strGainLevels.filter((l) => l <= hero.level).length * R.HERO.strGain;
  const mainOf = (hero) => R.HERO.str + gainOf(hero);
  const strOf = (hero) => (hero.kind === 'bow' ? R.HERO.dex : mainOf(hero));
  const dexOf = (hero) => (hero.kind === 'bow' ? mainOf(hero) : R.HERO.dex);

  /* Складываются: ac, ranged, hp, hit, dmg, might, push, soak, thorns, killHeal.
   * Берутся у вещи: weapon (id), dice, range, reach, twoHanded, fire, burn, splash, mirror (null — щита нет),
   * lightning (множитель урона), extra и extraDmg (кинжал), second, notice (null — без плаща), resist, revive.
   * Поля второй волны попадают сюда под именами из rules.js и есть, только когда вещь надета. */
  const SUM = ['ac', 'ranged', 'hp', 'hit', 'dmg', 'might', 'push', 'soak', 'thorns', 'killHeal'];
  function stats(hero) {
    const out = {
      ac: 0, ranged: 0, hp: 0, hit: 0, dmg: 0, might: 0, push: 0, soak: 0, thorns: 0, killHeal: 0,
      weapon: hero.gear.weapon.id, dice: null, range: 0, clear: 0, reach: 1, twoHanded: false, fire: null, burn: 0, splash: 0,
      mirror: null, lightning: 1, extra: null, extraDmg: 0, second: 0, notice: null, resist: 0, revive: 0,
    };
    for (const slot of Object.keys(SLOTS)) {
      const it = hero.gear[slot];
      if (!it || !active(hero, slot)) continue;
      const n = numbers(it);
      if (n.stance) { // «Двуликий»: удар либо защита
        if (it.on) out.ac += n.stance;
        else { out.hit += n.stance; out.dmg += n.stance; }
      }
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
    ['range', (n) => `Дальность ${n.range}, дальше ${n.clear} — с помехой`],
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
    ['dmg', (n) => !n.dice && n.dmg > 0 && `+${n.dmg} к урону стрел`],
    ['cold', (n) => `Ещё ${dice(n.cold)} холодом, огонь под целью гаснет`],
    ['chill', (n) => `Урон от огня меньше на ${pct(n.chill)}`],
    ['wound', (n) => `Рана: цель теряет ${n.wound} здоровья в начале каждого из ${n.woundTurns} своих ходов`],
    ['leech', (n) => `Критический удар лечит на ${n.leech} (кроме скелетов и призраков)`],
    ['stance', (n) => `Переключается, хода не тратит: +${n.stance} к попаданию и урону либо +${n.stance} к защите`],
    ['vorpal', (n) => `Критический удар убивает обычного врага, а сильному и боссу наносит ещё ${n.vorpal} урона`],
    ['rage', (n) => `Пока здоровья половина или меньше: +${n.rage} к попаданию и урону`],
    ['pact', (n) => `Потратить кость лечения, хода не тратит: следующее попадание сильнее на ${dice(n.pact, n.pactDmg)}`],
    ['toss', (n) => `Бросок щита до ${n.aim} клеток: ${dice(n.toss, n.tossDmg)} и ваша сила, щит возвращается`],
    ['floats', () => 'Держится в воздухе: защищает и с двуручным оружием'],
    ['ram', (n) => (n.aim > 1 ? `Толчок издали, до ${n.aim} клеток: +${n.ram} к толчку, отбрасывает на клеток: ${n.far}`
      : `Удар щитом: +${n.ram} к толчку, отбрасывает на клеток: до ${n.far}`)],
    ['mark', (n) => `Первая цель на этаже помечена: стреляете по ней с преимуществом и +${n.mark} к урону`],
    ['arrow', (n) => `Особый выстрел: ${dice(n.arrow, n.arrowDmg)} вместо костей лука. Промах заряда не тратит`],
    ['absorb', (n) => `Стрелы и броски слабее на ${n.absorb}; погашенное целиком летит обратно`],
    ['tempered', () => 'Критические удары по вам становятся обычными'],
    ['veil', (n) => `Враги бьют с помехой. После вашей раны помехи нет ещё ${n.veil} ход`],
    ['spores', (n) => `Облако спор вокруг вас: враги не дальше ${R.WAVE2.sporeRadius} клеток бьют с помехой (ходов: ${n.spores})`],
    ['mend', (n) => `Кости лечения лечат сильнее в ${String(n.mend).replace('.', ',')} раза`],
    ['fear', (n) => `Все, кого видите, бегут от вас (ходов: ${n.fear}). Босс не боится`],
    ['evade', () => 'Сам избегает урона от удара по области'],
    ['smoke', (n) => `Дым: враги теряют вас из виду (ходов: ${n.smoke}). Ваша атака его развеет`],
    ['bubble', () => 'Раз за волну сам целиком гасит первый удар по вам. Огонь, раны и падение не гасит'],
    ['leap', (n) => `Прыжок через провал до ${n.leap} клеток шириной`],
    ['firm', () => 'Ветер, толчки и рывки не сдвигают вас'],
    ['puff', (n) => `Убитый враг оставляет облачко: враги в нём и вплотную к нему бьют с помехой (ходов: ${n.puff})`],
    ['pack', () => 'Преимущество по врагу, рядом с которым стоит стражник'],
    ['glass', (n) => `Удар по целому врагу сильнее в ${n.shatter} раза. Потом стекло срастается, ходов: ${n.glass}`],
    ['bell', (n) => `Валит с ног всех, кого видите в ${n.bell} клетках: они теряют ход, бить их легче. Хода не тратит. Босс устоит`],
    ['fist', () => 'Враг, которого вы отбросили в преграду, падает и теряет ход'],
    ['rally', () => 'Вся стража сразу бьёт ещё раз — каждый, кто достаёт до врага. Хода не тратит'],
    ['mug', (n) => `Чай действует на вас сильнее в ${String(n.mug).replace('.', ',')} раза`],
    ['watch', (n) => `Ближе ${n.watchReach + 1} клеток от стражника защита +${n.watch} и вам, и ему`],
    ['lantern', (n) => `По врагам, которых видите вы сами, стража попадает чаще: +${n.lantern}`],
    ['vine', (n) => `Подтягивает врага за ${n.aim} клетки вплотную к вам. Хода не тратит`],
    ['horn', (n) => `Ближайший отряд налёта бросает котелок и идёт на вас, ходов: ${n.horn}`],
    ['sapper', () => 'Ставит рядом с вами бочку с маслом'],
    ['oath', (n) => `+${n.oath} к урону, пока котелок цел с начала волны`],
    ['charges', (n) => `Зарядов на этаж: ${n.charges}`],
    ['rooted', () => 'Проклятие: рядом с врагом нельзя отойти'],
    ['lag', (n) => `Проклятие: в бою каждый ${n.lag}-й шаг пропадает, ход потрачен`],
  ];
  /* На втором уровне этажей нет: заряды и метки возвращает отбитая волна. */
  const waved = (text) => text.replace(/за этаж|на этаже/g, 'за волну').replace(/на этаж/g, 'на волну');
  function describe(it, hero = null, camp = false) {
    const n = numbers(it);
    const { slot, name, cursed, condition } = ITEMS[it.id];
    const text = camp ? waved : (line) => line;
    const stuck = cursed ? ['Снять можно, только заменив вещью редкой ступени или выше'] : [];
    if (condition && !it.spent) stuck.unshift('Условие: ' + condition.text);
    return {
      name: name + (it.plus ? ' +' + it.plus : ''), tier: it.tier, tierName: TIERS[it.tier], slotName: SLOTS[slot], cursed, special: !!ITEMS[it.id].camp,
      lines: LINES.filter(([key]) => n[key] !== undefined).map(([, line]) => line(n, it, hero)).filter(Boolean).concat(stuck).map(text),
    };
  }

  /* Что проглоченная вещь даёт мимику: строка для карточки врага. */
  const GIFTS = {
    damage: (n) => `Кусает сильнее на ${n.dmg}`,
    health: (n) => `+${n.hp} к здоровью`,
    fire: (n) => `Укус поджигает (ходов: ${n.burn})`,
    cold: () => 'После укуса ваша следующая атака с помехой',
    wound: (n) => `Укус оставляет рану: ${n.wound} урона (ходов: ${n.woundTurns})`,
    heal: (n) => `Укус лечит его на ${n.heal}`,
    armor: (n) => `+${n.ac} к защите`,
    soak: (n) => `Каждый ваш удар слабее на ${n.soak}`,
    thorns: (n) => `Ударивший вплотную получает ${n.thorns} урона`,
    reflect: () => 'Промах опасен: стрела летит обратно, меч отскакивает',
    absorb: (n) => `Гасит ${n.absorb} урона и у стрел, и у меча`,
    revive: (n) => `Один раз встаёт снова: ${pct(n.revive)} здоровья`,
    push: () => 'Укус отбрасывает',
    spit: (n) => `Плюётся стрелой издали: ${dice(n.dice, n.dmg)}, до ${n.range} клеток`,
    smoke: (n) => `Один раз напускает дым (ходов: ${n.turns})`,
    spores: (n) => `Один раз выпускает споры (ходов: ${n.turns})`,
    fear: (n) => `Один раз пугает вас (ходов: ${n.turns})`,
  };
  function mimicGift(it) {
    const effect = R.MIMIC_GIFT.items[it.id];
    const n = at(R.MIMIC_GIFT.effects[effect], it);
    return { effect, text: GIFTS[effect](n), ...n };
  }

  const usable = (hero, it) => !!it && fits(hero.kind, it.id);
  function modes(hero, it) {
    const worn = hero.gear[ITEMS[it.id].slot];
    const stuck = worn && ITEMS[worn.id].cursed && it.tier < R.WAVE2.curseTier; // проклятую так просто не снять
    return [usable(hero, it) && !stuck && 'equip', worn && worn.plus < MAX_PLUS && 'upgrade', 'gold'].filter(Boolean);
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
  /* tierUp — насколько ступень выше обычной; least — не ниже какой; skip — какие id уже предложены.
   * То, что на герое уже не хуже, не выпадает. */
  const tierOf = (rng, hero, least = 0, tierUp = 0) => Math.max(least, Math.min(TIERS.length - 1, weighted(rng, R.LUCK.tiers[luck(hero).tier]) + tierUp));
  function roll(rng, hero, { tierUp = 0, least = 0, skip = [] } = {}) {
    const tier = tierOf(rng, hero, least, tierUp);
    const pool = Object.keys(ITEMS).filter((id) => {
      const worn = hero.gear[ITEMS[id].slot];
      return ITEMS[id].drop && fits(hero.kind, id) && !skip.includes(id) && !(worn && worn.id === id && !worn.spent && power(worn) >= tier);
    });
    return make(pool[Math.floor(rng.next() * pool.length)], tier);
  }
  function rollMany(rng, hero, count, more = {}) {
    const out = [];
    while (out.length < count) out.push(roll(rng, hero, { ...more, skip: [...(more.skip || []), ...out.map((it) => it.id)] }));
    return out;
  }
  /* Черты на выбор: подходящие герою, которых у него нет. */
  function rollFeats(rng, hero, count, skip = []) {
    return Feats.roll(FEATS, rng, hero, count, skip);
  }

  const suitsFeat = (hero, id) => Feats.suits(FEATS, hero, id);

  // ---------- заряды ----------

  const maxCharge = (it) => (it && numbers(it).charges) || 0;
  function charge(hero, slot) {
    const max = maxCharge(hero.gear[slot]);
    if (!max || !active(hero, slot)) return null;
    const kept = hero.charges && hero.charges[slot]; // в старых сохранениях записи нет: заряды полные
    return { left: kept === undefined ? max : Math.min(kept, max), max };
  }
  const setCharge = (hero, slot, left) => { hero.charges = { ...hero.charges, [slot]: left }; };
  function uses(hero) {
    return Object.keys(SLOTS).filter((slot) => active(hero, slot) && ITEMS[hero.gear[slot].id].use).map((slot) => {
      const it = hero.gear[slot];
      const { id } = it;
      const { name, use } = ITEMS[id];
      const { left, max } = id === 'bloodpact' ? { left: hero.hitDice, max: hero.level } : charge(hero, slot) || { left: null, max: null };
      const on = { janus: it.on, bloodpact: hero.pact, sporeshell: hero.spores > 0, smokering: hero.unseen > 0 }[id];
      return { slot, id, name, use, left, max, active: !!on };
    });
  }

  // ---------- Вещи в бою: w — мир из combat.js, его состояние здесь меняется ----------

  const UNDEAD = new Set(['skeleton_archer', 'ghost']);
  const isBoss = (e) => R.BOSSES.includes(e.type) || e.type === 'dark' || (e.type === 'microbe' && !e.bit);
  const isBig = (e) => isBoss(e) || e.type === 'rat_mother' || e.type === 'garrick' || !!R.ELITES.signature[e.type];
  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)); // как в бою: 8 направлений
  const cellOf = (w, p) => p.y * w.s.map.w + p.x;
  const inWall = (w, e) => w.tiles[cellOf(w, e)] === 0;
  /* Можно добить: жив, не сдаётся, забег идёт. */
  const alive = (w, e) => e.hp > 0 && e.mode !== 'deal' && !w.s.over;
  const say = (w, id, more) => w.emit({ kind: 'message', id, ...more });

  /* Прибавка «Секиры отчаяния» к попаданию и урону. */
  const rage = (hero, gear) => (gear.rage && hero.hp * 2 <= hero.maxHp ? gear.rage : 0);

  /* Перед ударом героя: чем он на самом деле бьёт. */
  function sharpen(w, e, p) {
    const { hero } = w.s;
    const { gear } = w;
    if (hero.unseen > 0) {
      hero.unseen = 0;
      say(w, 'cloud_out', { what: 'smoke' });
    }
    if (!p.own) return p;
    if (gear.mark && typeof hero.mark !== 'number') {
      hero.mark = e.id;
      w.emit({ kind: 'mark', who: e.id });
    }
    const marked = !!gear.mark && hero.mark === e.id;
    const plus = rage(hero, gear);
    return { ...p, hit: p.hit + plus, dmg: p.dmg + plus + (marked ? gear.mark : 0), marked };
  }
  /* Критический удар своим оружием: сколько урона он нанесёт. */
  function crit(w, e, amount) {
    const { gear } = w;
    if (gear.leech && !UNDEAD.has(e.type)) w.restore(w.s.hero, gear.leech, 'leech', 'hero');
    if (!gear.vorpal) return amount;
    if (isBig(e)) return amount + gear.vorpal;
    say(w, 'beheaded', { who: e.id });
    return Math.max(amount, e.hp);
  }
  /* После попадания своим оружием; at — где стояла цель. */
  function landed(w, e, at) {
    const { hero } = w.s;
    const { gear } = w;
    const more = (roll, cause) => w.hurtEnemy(e, w.dice('damage', 'hero', e.id, roll), cause, 'hero');
    if (gear.cold) {
      if (alive(w, e)) more(gear.cold, 'cold');
      w.douse(cellOf(w, at));
    }
    if (gear.wound && alive(w, e)) {
      e.wound = gear.wound;
      e.woundLeft = gear.woundTurns;
      w.emit({ kind: 'wound', who: e.id, turns: e.woundLeft });
    }
    if (gear.pact && hero.pact && alive(w, e)) {
      hero.pact = false;
      more([...gear.pact, gear.pactDmg], 'pact');
    }
  }

  /* 1 — враг who бьёт героя с помехой: зыбкий плащ или споры. */
  function hinder(w, who) {
    const { hero, turn } = w.s;
    if (w.gear.veil && !(turn < hero.veilAt)) return 1;
    const e = hero.spores > 0 && w.s.enemies.find((q) => q.id === who);
    return e && dist(e, hero) <= R.WAVE2.sporeRadius ? 1 : 0;
  }
  /* Урон, который дойдёт до героя. w.area — сейчас срабатывает объявленный удар по области, какой угодно. */
  function guard(w, amount, cause, who, ranged) {
    const { hero } = w.s;
    const { gear, area } = w;
    if (area && gear.evade) {
      const { left } = charge(hero, 'ring');
      if (!area.dodged && left > 0) { // один заряд на весь удар
        area.dodged = true;
        setCharge(hero, 'ring', left - 1);
        say(w, 'dodged', { left: left - 1 });
      }
      if (area.dodged) return 0;
    }
    if (gear.absorb && typeof who === 'number' && (ranged || (area && R.WAVE2.thrown.includes(area.attack)))) {
      say(w, 'caught', { who, amount: Math.min(amount, gear.absorb) });
      amount -= gear.absorb;
      if (amount <= 0) {
        const e = w.s.enemies.find((q) => q.id === who);
        if (e) w.hurtEnemy(e, w.dice('damage', 'hero', e.id, R.ENEMIES[e.type].dmg), 'reflect', 'hero');
        return 0;
      }
    }
    if (gear.chill && cause === 'fire') amount = Math.max(1, Math.floor(amount * (1 - gear.chill) + 1e-9));
    return amount;
  }

  /* Начало хода врага: рана и страх. true — своего хода у него уже не будет. */
  function beforeTurn(w, e) {
    if (e.woundLeft > 0 && e.mode !== 'deal' && !(e.type === 'ghost' && inWall(w, e))) {
      const { hurt } = e;
      e.woundLeft--;
      w.hurtEnemy(e, e.wound, 'wound', 'hero');
      if (e.hp <= 0 || w.s.over) return true;
      e.hurt = hurt; // рана не выдаёт, где герой
    }
    if (!(e.fear > 0)) return false;
    e.fear--;
    w.panic(e);
    return true;
  }
  function afterTurn(w) {
    const { hero } = w.s;
    for (const [key, what] of [['spores', 'spores'], ['unseen', 'smoke']]) {
      if (hero[key] > 0 && --hero[key] === 0) say(w, 'cloud_out', { what });
    }
  }
  function newFloor(hero) {
    Object.assign(hero, { charges: {}, mark: null, spores: 0, unseen: 0 });
  }
  /* Вещь надета (was — null) или усилена (was — какой была): новая приходит с полными зарядами. */
  function received(hero, slot, was) {
    const max = maxCharge(hero.gear[slot]);
    const kept = was && hero.charges ? hero.charges[slot] : undefined;
    const { [slot]: old, ...rest } = hero.charges || {};
    hero.charges = kept === undefined ? rest : { ...rest, [slot]: kept + max - maxCharge(was) };
    if (was) return;
    if (slot === 'weapon') Object.assign(hero, { mark: null, pact: false, ...(hero.glassAt ? { glassAt: 0 } : {}) });
    if (slot === 'armor') Object.assign(hero, { spores: 0, steps: 0 });
  }

  /* «Топор безумца» не отпускает от врага. */
  const rooted = (w) => !!w.gear.rooted && w.s.enemies.some((e) => w.near(e, w.s.hero) && w.fair(e));
  /* Бой: герой видит раскрытого врага, который о нём знает. */
  const inFight = (w) => w.s.enemies.some((e) => (e.mode === 'chase' || e.mode === 'flee') && w.fair(e) && w.heroSees(cellOf(w, e)));
  /* «Панцирь черепахи»: этот шаг пропадает. Вне боя шаги не считаются. */
  function stumbles(w) {
    const { hero } = w.s;
    if (!w.gear.lag || !inFight(w)) return false;
    hero.steps = ((hero.steps || 0) + 1) % w.gear.lag;
    if (hero.steps) return false;
    say(w, 'stumble');
    return true;
  }

  /* Пропадёт ли следующий шаг из-за «Панциря черепахи»; счёт не меняет. */
  const trips = (w) => !!w.gear.lag && ((w.s.hero.steps || 0) + 1) % w.gear.lag === 0 && inFight(w);

  const scared = (w) => w.s.enemies.filter((e) => !e.disguised && !isBoss(e) && e.type !== 'cocoon' && e.mode !== 'deal' && e.mode !== 'sleep' &&
    !inWall(w, e) && w.heroSees(cellOf(w, e)));

  /* Почему вещь слота не применить; null — можно. */
  function refusal(w, slot, a) {
    const { hero, map } = w.s;
    const u = uses(hero).find((q) => q.slot === slot);
    if (!u) return 'no_use';
    if (u.left === 0) return 'no_charges';
    if (u.use === 'self' && u.active) return 'spent';
    if (u.id === 'terrorskull' && !scared(w).length) return 'no_target';
    const own = TAUGHT[u.id];
    if (u.use !== 'target') return own ? own.refuse(w, numbers(hero.gear[slot]), a) : null;
    if (!Number.isInteger(a.x) || !Number.isInteger(a.y) || a.x < 0 || a.y < 0 || a.x >= map.w || a.y >= map.h) return 'no_target';
    const n = numbers(hero.gear[slot]);
    const d = dist(a, hero);
    if (d > (n.aim || w.gear.range)) return n.aim === 1 ? 'not_adjacent' : 'out_of_range';
    if (n.aim === 1 && d === 1 && !w.near(hero, a)) return 'corner';
    const c = cellOf(w, a);
    if (!w.heroSees(c)) return 'no_sight';
    if (ITEMS[u.id].spot) return own.refuse(w, n, a);
    const e = w.who[c];
    if (!e || e === hero || e.disguised) return 'no_target'; // мимика ничем не выдаём
    if (e.camp) return e.camp; // союзник или котелок
    if (!e.id) return e.type === 'npc' ? 'npc' : 'dragon';
    if (e.aloft) return 'aloft'; // Пряха на потолке
    if (inWall(w, e) && (d > 1 || e.type === 'ghost')) return 'no_sight';
    if (own) return own.refuse(w, n, a, e);
    return n.ram && !w.movable(e) ? 'heavy' : null;
  }

  /* Герой пропал из виду: преследователи ищут его там, где видели. */
  function slip(w, turns) {
    const { hero, enemies } = w.s;
    hero.unseen = Math.max(hero.unseen || 0, turns);
    for (const e of enemies.filter((q) => q.mode === 'chase' && q.type !== 'mimic')) {
      Object.assign(e, { mode: 'search', goal: { x: hero.x, y: hero.y }, stuck: 0, hurt: false, patience: R.AI.travelTurns, searchLeft: R.AI.searchTurns });
      w.emit({ kind: 'lost', who: e.id });
    }
  }

  /* Приёмы. Ответ — чем кончилось действие: true — ход потрачен, 'free' — нет, 'step' — потрачен, но можно шагнуть. */
  const USE = {
    janus(w, n, it) {
      w.refit((hero) => { hero.gear = { ...hero.gear, weapon: { ...it, on: !it.on } }; });
      return 'free';
    },
    bloodpact(w) {
      w.s.hero.hitDice--;
      w.s.hero.pact = true;
      return 'free';
    },
    throwshield(w, n, it, e) {
      w.fought = true;
      w.swing(e, { style: 'shoot', cause: it.id, dice: n.toss, hit: 0, dmg: n.tossDmg });
      return true;
    },
    ramshield(w, n, it, e) {
      w.fought = true;
      return w.shove(e, n.far, n.ram) ? 'step' : true; // шаг — только если толчок удался
    },
    blackarrow(w, n, it, e) {
      const p = w.profile(2); // выстрел из лука, даже вплотную
      const after = Feats.hush(w, e, p);
      if (!after) w.fought = true;
      if (!w.swing(e, { ...p, cause: it.id, dice: n.arrow, dmg: p.dmg + n.arrowDmg })) setCharge(w.s.hero, 'offhand', charge(w.s.hero, 'offhand').left + 1);
      if (after) after();
      return true;
    },
    sporeshell(w, n) {
      w.s.hero.spores = n.spores;
      return true;
    },
    terrorskull(w, n) {
      for (const e of scared(w)) {
        e.fear = n.fear;
        e.telegraph = null; // не до замаха
        w.emit({ kind: 'fear', who: e.id, turns: n.fear });
      }
      return true;
    },
    smokering(w, n) {
      slip(w, n.smoke);
      return true;
    },
  };
  USE.pusher = USE.ramshield;
  const TAUGHT = {};
  const teach = (tricks) => Object.assign(TAUGHT, tricks);
  /* Применить; refusal уже вернул null. */
  function use(w, slot, a) {
    const { hero } = w.s;
    const it = hero.gear[slot];
    const aimed = ITEMS[it.id].use === 'target';
    const has = charge(hero, slot);
    if (has) setCharge(hero, slot, has.left - 1);
    w.emit({ kind: 'use', slot, item: it.id === 'janus' ? { ...it, on: !it.on } : it, ...(aimed ? { x: a.x, y: a.y } : {}) });
    if (TAUGHT[it.id]) return TAUGHT[it.id].use(w, numbers(it), it, a, aimed ? w.who[cellOf(w, a)] : null);
    return USE[it.id](w, numbers(it), it, aimed ? w.who[cellOf(w, a)] : null);
  }

  return {
    charge, uses, rage, sharpen, crit, landed, hinder, guard, beforeTurn, afterTurn, newFloor, received, rooted, stumbles, trips, refusal, use, teach, waved, tierOf, setCharge,
    ITEMS, TIERS, SLOTS, FEATS, MAX_PLUS, make, startGear, numbers, stats, describe, mimicGift, modes, meltGold, luck,
    roll, rollMany, rollFeats, fits, mainOf, strOf, dexOf, suitsFeat, slip, isBoss, isBig,
  };
});
