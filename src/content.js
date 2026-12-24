/* Данные подземелья: предметы, стены, враги, тематические комнаты. Логики здесь нет.
 * Браузер: глобал Content. Node: require('./content.js'). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Content = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* Предметы на полу.
   * blocks — нельзя пройти; opaque — закрывает обзор; floors — [с, по] этаж;
   * weight — частота в обычных комнатах (0 — ставится только особыми правилами);
   * place — wall (у стены) | corner (в углу) | center (не у стены) | any;
   * reach — к предмету всегда должен быть подход; hazard — опасность, не для стартовой комнаты;
   * light — источник света; group — раздел легенды;
   * secret — в легенде и справке только после того, как найдено. */
  const OBJECTS = {
    stairs_down:   { name: 'Лестница вниз', blocks: false, opaque: false, floors: [1, 4], weight: 0, place: 'any', reach: true, group: 'Путь', hint: 'Спуск на следующий этаж' },
    door:          { name: 'Дверь', blocks: false, opaque: true, floors: [1, 5], weight: 0, place: 'any', group: 'Путь', hint: 'Закрывает обзор, пока не открыта' },
    door_open:     { name: 'Открытая дверь', blocks: false, opaque: false, floors: [1, 5], weight: 0, place: 'any', group: 'Путь', hint: 'Проход свободен' },
    campfire:      { name: 'Костёр', blocks: true, opaque: false, floors: [2, 5], weight: 0, place: 'center', reach: true, light: { radius: 6, power: 1.15 }, group: 'Путь', hint: 'Безопасная комната, этажи 2 и 5' },

    medicine:      { name: 'Лекарство', blocks: false, opaque: false, floors: [3, 3], weight: 0, place: 'any', reach: true, group: 'Сюжет', secret: true, hint: 'Поможет больному' },

    chest:         { name: 'Сундук', blocks: true, opaque: false, floors: [1, 5], weight: 0, place: 'wall', reach: true, group: 'Предметы', hint: 'Добыча' },
    chest_open:    { name: 'Пустой сундук', blocks: false, opaque: false, floors: [1, 5], weight: 1, place: 'wall', group: 'Предметы', hint: 'Уже обобран' },
    altar:         { name: 'Алтарь', blocks: true, opaque: false, floors: [2, 5], weight: 1, place: 'wall', reach: true, group: 'Предметы', hint: 'Преграда, можно подойти' },
    bookshelf:     { name: 'Книжный шкаф', blocks: true, opaque: true, floors: [1, 5], weight: 2, place: 'wall', group: 'Предметы', hint: 'Можно обыскать, закрывает обзор' },
    table:         { name: 'Стол', blocks: true, opaque: false, floors: [1, 5], weight: 2, place: 'center', group: 'Предметы', hint: 'Преграда' },
    crate:         { name: 'Ящик', blocks: true, opaque: false, floors: [1, 5], weight: 4, place: 'wall', group: 'Предметы', hint: 'Можно разбить или сдвинуть' },
    urn:           { name: 'Урна', blocks: true, opaque: false, floors: [1, 5], weight: 3, place: 'wall', group: 'Предметы', hint: 'Можно разбить' },
    cage:          { name: 'Клетка', blocks: true, opaque: false, floors: [1, 5], weight: 1, place: 'wall', group: 'Предметы', hint: 'Можно обыскать' },
    column:        { name: 'Колонна', blocks: true, opaque: true, floors: [1, 5], weight: 2, place: 'center', group: 'Предметы', hint: 'Преграда, закрывает обзор. Толчком ложится мостом через пропасть' },
    column_broken: { name: 'Обломок колонны', blocks: true, opaque: false, floors: [1, 5], weight: 2, place: 'center', group: 'Предметы', hint: 'Преграда, видно поверх' },

    stone_ridge:   { name: 'Каменная гряда', blocks: true, opaque: false, floors: [1, 5], weight: 0, place: 'any', group: 'Предметы', hint: 'Поднял Осип. Видно поверх, проход один' },
    final_roots:   { name: 'Корни Ростка', blocks: true, opaque: false, floors: [1, 5], weight: 0, place: 'any', group: 'Предметы', hint: 'Не пройти и не сломать. Видно поверх' },

    oil_barrel:    { name: 'Бочка с маслом', blocks: true, opaque: false, floors: [1, 5], weight: 5, place: 'wall', hazard: true, group: 'Опасности', hint: 'Горючее. Можно разбить или сдвинуть' },
    oil_puddle:    { name: 'Лужа масла', blocks: false, opaque: false, floors: [1, 5], weight: 2, place: 'any', hazard: true, group: 'Опасности', hint: 'Можно пройти, горючее' },
    brazier:       { name: 'Жаровня', blocks: true, opaque: false, floors: [1, 5], weight: 6, place: 'wall', light: { radius: 4.6, power: 0.95 }, group: 'Опасности', hint: 'Преграда, источник света' },
    pit:           { name: 'Яма', blocks: true, opaque: false, floors: [1, 4], weight: 4, place: 'any', hazard: true, group: 'Опасности', hint: 'Пройти нельзя' },
    spike_trap:    { name: 'Шипы', blocks: false, opaque: false, floors: [2, 5], weight: 3, place: 'any', hazard: true, trap: true, group: 'Опасности', hint: 'Путь по тапу их обходит' },
    snare_trap:    { name: 'Капкан', blocks: false, opaque: false, floors: [2, 4], weight: 0, place: 'any', hazard: true, trap: true, group: 'Опасности', hint: 'Держит ход любого, кто наступит. Можно сломать ударом' },
    guard_statue:  { name: 'Статуя стража', blocks: true, opaque: false, floors: [2, 4], weight: 0, place: 'wall', group: 'Предметы', hint: 'Преграда. Одна из них может быть живой' },
    burrow:        { name: 'Крысиная нора', blocks: true, opaque: false, floors: [2, 4], weight: 0, place: 'wall', reach: true, group: 'Опасности', hint: 'Только в логове крысиной матери' },

    web_floor:     { name: 'Липкая паутина', blocks: false, opaque: false, floors: [4, 5], weight: 0, place: 'any', decor: true, group: 'Опасности', hint: 'Держит на ход, хорошо горит' },
    web_cocoon:    { name: 'Кокон', blocks: true, opaque: false, floors: [4, 5], weight: 0, place: 'wall', group: 'Опасности', hint: 'Внутри кто-то шевелится. Можно разбить или сжечь' },
    flask_shelf:   { name: 'Стеллаж с колбами', blocks: true, opaque: false, floors: [5, 5], weight: 0, place: 'wall', group: 'Опасности', hint: 'Разбейте: колбы полетят от вас' },
    broken_flasks: { name: 'Разбитые колбы', blocks: false, opaque: false, floors: [4, 5], weight: 0, place: 'any', decor: true, group: 'Декор', hint: 'Не мешают' },

    bones:         { name: 'Кости', blocks: false, opaque: false, floors: [1, 5], weight: 3, place: 'any', decor: true, group: 'Декор', hint: 'Не мешают' },
    rubble:        { name: 'Щебень', blocks: false, opaque: false, floors: [1, 5], weight: 3, place: 'any', decor: true, group: 'Декор', hint: 'Не мешает' },
    cobweb:        { name: 'Паутина', blocks: false, opaque: false, floors: [1, 5], weight: 3, place: 'corner', decor: true, group: 'Декор', hint: 'Не мешает' },
    mushrooms:     { name: 'Грибы', blocks: false, opaque: false, floors: [1, 5], weight: 2, place: 'wall', decor: true, group: 'Декор', hint: 'Не мешают' },
  };

  /* Фасады стен и накладки поверх них. chance — доля фасадов с накладкой;
   * weight 0 — накладка ставится только правилами тайника. */
  const WALLS = {
    fronts: [
      { id: 'wall_front', weight: 8 },
      { id: 'wall_front_2', weight: 1 },
      { id: 'wall_front_3', weight: 1 },
    ],
    chance: 0.24,
    overlays: {
      wall_torch:  { name: 'Факел', weight: 5, hint: 'Освещает как жаровня', light: { radius: 4.6, power: 0.95 } },
      wall_chains: { name: 'Цепи', weight: 2, hint: 'Украшение стены' },
      wall_banner: { name: 'Знамя', weight: 2, hint: 'Украшение стены' },
      wall_grate:  { name: 'Решётка', weight: 2, hint: 'Украшение стены' },
      wall_roots:  { name: 'Корни', weight: 2, hint: 'Украшение стены' },
      wall_lever:    { name: 'Рычаг', weight: 0, hint: 'Можно потянуть' },
      wall_lever_on: { name: 'Опущенный рычаг', weight: 0, hint: 'Уже сработал' },
      wall_crack:    { name: 'Трещина', weight: 0, hint: 'Кладка здесь треснула' },
    },
  };

  /* cost — цена в бюджете опасности (у крыс — за всю стаю), max — групп на этаж, maxOn — предел для отдельных этажей. */
  const ENEMIES = {
    rats:            { name: 'Крысы', floors: [1, 5], cost: 3, max: 2, hint: 'Стаи, чем глубже, тем больше' },
    skeleton_archer: { name: 'Скелет-лучник', floors: [1, 5], cost: 2, max: 3, maxOn: { 1: 1, 4: 1, 5: 1 }, hint: 'Глубже третьего этажа — только зоркий' },
    slime:           { name: 'Слизень', floors: [2, 3], cost: 2, max: 3, hint: 'Этажи 2-3' },
    mimic:           { name: 'Мимик', floors: [2, 4], cost: 2, max: 1, hint: 'Сундук, дверь или шкаф не на своём месте' },
    shieldbearer:    { name: 'Щитоносец', floors: [2, 4], cost: 3, max: 3, hint: 'Этажи 2-4' },
    shaman:          { name: 'Шаман', floors: [3, 5], cost: 3, max: 2, hint: 'Этажи 3-5' },
    brute:           { name: 'Громила', floors: [3, 5], cost: 4, max: 3, hint: 'Этажи 3-5' },
    ghost:           { name: 'Призрак', floors: [4, 5], cost: 3, max: 3, hint: 'Этажи 4-5' },
    raider:          { name: 'Налётчица', floors: [2, 4], cost: 2, max: 2, hint: 'Этажи 2-4' },
    hookman:         { name: 'Крючник', floors: [3, 5], cost: 3, max: 2, hint: 'Этажи 3-5' },
    larva:           { name: 'Личинка', floors: [2, 5], cost: 2, max: 2, hint: 'Кучка забивает проход' },
  };
  /* Кто селится на дальнем берегу комнаты-разлома: те, кому пропасть не помеха. */
  const RIFT_ENEMIES = ['skeleton_archer', 'shaman', 'ghost'];
  /* Под что маскируется мимик. */
  const DISGUISES = ['chest', 'door', 'bookshelf'];
  const DANGER_BUDGET = [0, 6, 9, 12, 24, 25]; // индекс — номер этажа
  /* Связки: селятся рядом в одной комнате, цена — сумма. Второй стоит не дальше near клеток от первого. */
  const SQUADS = {
    chance: 0.6, near: 3, favor: 0.9, // favor — как часто первую пару списка предпочитают прочим, если она возможна
    pairs: [
      ['shieldbearer', 'skeleton_archer'], ['shieldbearer', 'brute'],
      ['shaman', 'brute'], ['shaman', 'shieldbearer'], ['shaman', 'ghost'],
    ],
  };

  /* Случайные особенности обычных врагов; only — достаётся только этому виду, одна на всю кучку. name — сама особенность; one и many — приставка к имени врага
   * («Увёртливый скелет-лучник», «Увёртливые крысы»); about — что делает; answer — чем ответить. */
  const TRAITS = {
    armored: { name: 'Бронированный', one: 'Бронированный', many: 'Бронированные', about: 'Защита выше на 2.', answer: 'Столкните его с преградой, прокатите в него бочку, опрокиньте жаровню или колонну — броня слетит до конца боя.' },
    nimble:  { name: 'Увёртливый', one: 'Увёртливый', many: 'Увёртливые', about: 'Уклоняется от стрел, а после промаха вблизи отскакивает.', answer: 'Стреляйте, пока не заметил или сбит с толку. Вблизи прижмите к стене.' },
    swapper: { name: 'Ловкач', one: 'Ловкий', many: 'Ловкие', about: 'Вблизи меняется с вами местами: под удар, в огонь, к маслу или в толпу.', answer: 'Держитесь спиной к стене и не деритесь у огня.' },
    steady:  { name: 'Стойкий', one: 'Стойкий', many: 'Стойкие', about: 'Первый удачный толчок его не сдвинет.', answer: 'Толкните второй раз или стреляйте.' },
    fierce:  { name: 'Яростный', one: 'Яростный', many: 'Яростные', about: 'Когда здоровья меньше половины, бьёт с преимуществом и сильнее на 3.', answer: 'Добивайте сразу, не оставляйте раненым.' },
    sticky:  { only: 'larva', name: 'Клейкая', one: 'Клейкая', many: 'Клейкие', about: 'Убитая вплотную оставляет вязкую лужу: выйти из неё стоит лишний ход.', answer: 'Не наступайте в лужу 3 хода или убивайте издали.' },
    acid:    { only: 'larva', name: 'Едкая', one: 'Едкая', many: 'Едкие', about: 'Убитая раздувается и через ход лопается: обжигает всех вплотную, своих тоже.', answer: 'Отойдите на клетку. Тельце можно столкнуть к врагам или в яму.' },
    glowing: { only: 'larva', name: 'Светящаяся', one: 'Светящаяся', many: 'Светящиеся', about: 'Рядом с ней по вам стреляют с преимуществом, скрытность не работает.', answer: 'Раздавите её первой или отойдите.' },
    keen:    { only: 'skeleton_archer', name: 'Зоркий', one: 'Зоркий', many: 'Зоркие', about: 'Видит на 10 клеток и стреляет из темноты. Перед выстрелом там загораются глаза и видна линия.', answer: 'Уйдите с линии или за угол. После выстрела его видно ход: стреляйте в ответ.' },
    warden:  { name: 'Сторож', one: 'Сторожевой', many: 'Сторожевые', about: 'Замечает на 2 клетки дальше и будит соседей.', answer: 'Стреляйте издали или подкрадывайтесь в плаще теней.' },
  };
  /* Врождённые особенности видов: для карточки врага. */
  const INNATE = {
    rats:            { about: 'Мелкие: уклоняются от стрел.', answer: 'Бейте вблизи или стреляйте, пока не заметили.' },
    skeleton_archer: { about: 'Иногда уклоняется от стрел.', answer: 'Подойдите вплотную.' },
    shieldbearer:    { about: 'Вместо толчка может поменяться с вами местами.', answer: 'Держитесь спиной к стене, подальше от огня и масла.' },
    brute:           { about: 'Толстая шкура: каждый удар слабее на 2.', answer: 'Бейте, когда он промахнулся и открыт.' },
    shaman:          { about: 'Когда вы рядом, меняется местами со своим бойцом.', answer: 'Сначала уберите бойцов или стреляйте.' },
    hookman:         { about: 'Сразу бросает крюк по прямой до 5 клеток и подтягивает себя к вам, даже над пропастью.', answer: 'Уйдите с линии: пролетит мимо и откроется, а над пропастью или ямой упадёт.' },
    raider:          { about: 'Заметив вас, прыгает с 5 клеток, даже через пропасть. Бьёт, отбегает и отдыхает открытой.', answer: 'Сойдите с отмеченной клетки: промахнётся и откроется. Догоняйте, пока отдыхает.' },
    ghost:           { about: 'Раз за бой проходит сквозь вас и бьёт в спину.', answer: 'Устоять помогает сила: проход решает состязание.' },
    boss:            { about: 'Перехватывает вас и меняется местами: к жаровне, к стене или под прыжок.', answer: 'После перехвата сразу уходите с отмеченных клеток.' },
    sister_needle:   { about: 'После двух выстрелов меняет место и ставит капканы там, куда вы отступите.', answer: 'Столкните её на капкан или зажмите в углу.' },
    mute_guard:      { about: 'Повторяет ваше последнее действие: удар, толчок, выстрел. Вы замерли — замрёт и он, и открыт.', answer: 'Подождите ход рядом с ним, затем бейте. От ответного удара отойдите.' },
    morn_blade:      { about: 'Через 3 хода после гибели брата или сестры поднимает тело.', answer: 'Раньте обоих поровну и добейте почти разом либо сожгите тело.' },
    morn_bow:        { about: 'Через 3 хода после гибели брата или сестры поднимает тело.', answer: 'Раньте обоих поровну и добейте почти разом либо сожгите тело.' },
    anselm:          { about: 'Ест трупы: лечится и растёт. За труп дерётся с крысами.', answer: 'Сожгите трупы ударом. Просит зелье — отдайте, и он уйдёт без боя и добычи.' },
    cooper_rum:      { about: 'Катает бочки по прямой и поджигает разлитое масло факелом.', answer: 'Разбейте бочку рядом с ним или толкните её обратно. Не стойте в масле.' },
    blind_widow:     { about: 'Не видит, идёт на шум. Шаги слышит за 5 клеток, треск — за 9. Бьёт очень больно.', answer: 'Замрите — потеряет вас. Приманите треском ящика или двери и бейте, пока не слышит.' },
    spinner:         { about: 'В паутине не вязнет. На потолке её не достать.', answer: 'Сожгите паутину под ней: упадёт и откроется.' },
    alchemist:       { about: 'Отталкивает вас или меняется с вами местами.', answer: 'Толкните его в едкую лужу или разбейте стеллаж: он откроется.' },
    rat_mother:      { about: 'От стрел уходит под землю и вылезает рядом с вами, а за ней крысы.', answer: 'Держите рядом свободное место и бейте её вблизи.' },
  };
  /* chance — доля врагов с особенностью, индекс — этаж; twice — у какой доли из них две, с этажа twiceFrom.
   * never — что виду не подходит: призрака и так не сдвинуть. */
  const TRAIT_ODDS = { on: true, chance: [0, 0, 0.2, 0.3, 0.4, 0.5], twice: 0.25, twiceFrom: 4, never: { ghost: ['steady'] } };

  /* «Зоркий»: не больше одного на этаж. chance — выпадает ли одному из лучников этажа, индекс — этаж; alone — этажи, где его нет рядом с Крючником. */
  const KEEN = { chance: [0, 0, 0, 0.6, 1, 1], alone: [3] };

  /* Стаи мелочи сверх DANGER_BUDGET: свой запас, крупных врагов не вытесняет. Индекс — этаж.
   * max — групп на этаж вместе с теми, что пришли из основного запаса; core — на каких этажах вид есть и в основном;
   * limit — всего существ на этаже при создании. */
  const SWARM_BUDGET = [0, 3, 5, 8, 10, 10];
  const SWARMS = {
    limit: 26,
    rats: { core: [1, 2], max: [0, 2, 2, 3, 3, 3], size: [null, [3, 4], [4, 5], [4, 5], [5, 7], [5, 7]] },
    larva: { core: null, max: [0, 0, 1, 2, 2, 2], size: [null, null, [4, 6], [4, 6], [4, 6], [4, 6]] },
  };

  /* Элиты забега: две из этих на этажи 2–4, какие — решает seed. with — второй в паре. Приметы: stamp — схема у стены в её комнате,
   * room — россыпь там же, floor — по предмету в других комнатах, marks — парные знамёна на стенах. Мать Крыс живёт в логове. */
  const ELITES = {
    rat_mother: {},
    garrick: {},
    sister_needle: { room: [['snare_trap', 1, 2]], floor: [['snare_trap', 2]] },
    mute_guard: { stamp: [['s.s.s'], ['s.s'], ['ss']], room: [['guard_statue', 0, 1]], floor: [['guard_statue', 1]] },
    morn_blade: { with: 'morn_bow', marks: 2 },
    anselm: { room: [['bones', 3, 4]], floor: [['bones', 3]] },
    cooper_rum: { stamp: [['o~', '~r'], ['o~']], room: [['rubble', 1, 2]], floor: [['oil_puddle', 1], ['rubble', 1]] },
    blind_widow: { room: [['cobweb', 2, 3]], floor: [['cobweb', 3]] },
  };

  /* Финальные боссы: чем обставлена арена и какой след остаётся на 4 этаже: [предмет, минимум, максимум].
   * chains — след на стенах: цепи вместо других украшений; sick — больная стая крыс. */
  const LAIRS = {
    boss:      { arena: [], trace: [], chains: 4 },
    spinner:   { arena: [['web_cocoon', 4, 4], ['web_floor', 3, 5]], trace: [['web_cocoon', 2, 3], ['web_floor', 2, 3]] },
    alchemist: { arena: [['flask_shelf', 3, 3], ['broken_flasks', 2, 3]], trace: [['broken_flasks', 3, 5]], sick: true },
  };

  const MARKERS = {
    hero:       { name: 'Герой', hint: 'Это вы' },
    npc:        { name: 'Встречный', hint: 'С ним можно поговорить' },
    rat_mother: { name: 'Крысиная мать', hint: 'Элита, живёт в логове' },
    garrick:    { name: 'Гаррик', hint: 'Элита' },
    sister_needle: { name: 'Сестра Игла', hint: 'Элита, ставит капканы' },
    mute_guard: { name: 'Немой Страж', hint: 'Элита, повторяет за вами' },
    morn_blade: { name: 'Морн с саблей', hint: 'Элита, один из близнецов' },
    morn_bow:   { name: 'Морн с луком', hint: 'Элита, один из близнецов' },
    anselm:     { name: 'Голодный Ансельм', hint: 'Элита, ест трупы' },
    cooper_rum: { name: 'Бочкарь Рум', hint: 'Элита, катает бочки' },
    blind_widow: { name: 'Слепая Вдова', hint: 'Элита, идёт на шум' },
    boss:       { name: 'Цепной Палач', hint: 'Хозяин арены на этаже 5' },
    spinner:    { name: 'Пряха', hint: 'Хозяйка арены на этаже 5' },
    alchemist:  { name: 'Алхимик', hint: 'Хозяин арены на этаже 5' },
    dark:       { name: 'Тёмный', hint: 'Похож на вас', secret: true },
    spiderling: { name: 'Паучок', hint: 'Вылез из кокона Пряхи' },
    dragon_sick: { name: 'Больной дракошка', hint: 'Ему нужна помощь', secret: true },
    dragon:      { name: 'Дракошка', hint: 'Здоров и на вашей стороне', secret: true },
    cocoon:     { name: 'Кокон', hint: 'Скоро из него выйдет жук' },
    beetle:     { name: 'Жук', hint: 'Вырос из личинки' },
    sporeling:  { name: 'Споровик', hint: 'Раздувается и лопается', secret: true },
    angler:     { name: 'Крючник-удильщик', hint: 'Далеко достаёт удочкой', secret: true },
    brute_seesaw: { name: 'Громила на качелях', hint: 'Прыгает на плиту и подбрасывает', secret: true },
    wolf:       { name: 'Волк', hint: 'Быстрый, ходит стаей', secret: true },
    recruit:    { name: 'Новобранец', hint: 'Ведро на глазах, бежит на звук', secret: true },
    tree_mimic: { name: 'Мимик-попутчик', hint: 'Притворяется деревом', secret: true },
    microbe:     { name: 'Микроб', hint: 'Тайный босс', secret: true }, // secret — в легенде только после открытия
  };

  /* Клетки карты, которые не пол и не стена. */
  const TERRAIN = {
    chasm: { name: 'Пропасть', hint: 'Не пройти, но видно и стрелять можно' },
  };

  /* Облики без собственных правил: раскрытый мимик, останки, золото, выход после победы над боссом. */
  const LOOKS = {
    mimic_chest:     { name: 'Мимик', hint: 'Притворялся сундуком' },
    mimic_door:      { name: 'Мимик', hint: 'Притворялся дверью' },
    mimic_bookshelf: { name: 'Мимик', hint: 'Притворялся шкафом' },
    corpse:          { name: 'Труп', hint: 'Останки врага' },
    gold:            { name: 'Золото', hint: 'Чем его больше, тем ценнее находки' },
    exit:            { name: 'Выход', hint: 'Путь наружу', secret: true },
  };

  /* Символы для схем расстановки; точка — свободная клетка пола. */
  const KEYS = {
    x: 'crate', o: 'oil_barrel', u: 'urn', B: 'bookshelf', t: 'table', A: 'altar', I: 'column',
    i: 'column_broken', g: 'cage', b: 'brazier', '~': 'oil_puddle', '^': 'spike_trap', r: 'rubble', n: 'bones', s: 'guard_statue',
  };

  /* Предметы на схемах комнат-планов (src/rooms.js). Яма на этаже, где ям нет, становится пропастью. */
  const PLAN_KEYS = {
    O: 'pit', I: 'column', i: 'column_broken', x: 'crate', o: 'oil_barrel', b: 'brazier', '*': 'oil_puddle', '^': 'spike_trap', u: 'urn',
    B: 'bookshelf', t: 'table', A: 'altar', g: 'cage', C: 'chest', r: 'rubble', n: 'bones', w: 'cobweb', m: 'mushrooms',
  };
  /* Сколько планов на этаже (индекс — этаж): [не меньше, не больше]; area — сколько клеток карты они могут занять вместе с запасом вокруг,
   * при разломе меньше; largest — площадь самого большого; chests — сундуков в планах на этаж; near — на каком расстоянии пара из состава ещё отряд. */
  const PLAN_RULES = {
    count: [null, [2, 2], [2, 3], [2, 3], [2, 4], [1, 2]],
    area: [0, 360, 360, 360, 400, 170], rift: 280, largest: [0, 90, 90, 90, 90, 56], chests: 2, near: 5,
  };

  /* Тематические комнаты.
   * size — [мин, макс] короткой и длинной стороны.
   * stamps — схемы, которые поворачиваются и отражаются:
   *   at: wall (верхняя строка схемы прижата к стене) | corner (левый верхний символ в углу) | center;
   *   times — сколько раз ставить; из нескольких variants берётся один.
   *   Первая схема обязательна, без неё тема в комнату не ставится.
   * items — россыпь: [предмет, минимум, максимум], место по правилу предмета.
   * enemies — кто может жить в комнате. */
  const THEMES = {
    storage: {
      name: 'Склад', floors: [1, 4], weight: 3, size: { short: [3, 6], long: [4, 8] },
      stamps: [
        { at: 'corner', times: 1, variants: [['xx', 'x.'], ['xxo', 'x..'], ['xo', 'x.']] },
        { at: 'wall', times: 1, variants: [['xox'], ['xx'], ['ox']] },
      ],
      items: [['chest', 0, 1], ['urn', 0, 1], ['cobweb', 0, 1]],
      enemies: ['rats', 'slime', 'mimic', 'skeleton_archer', 'shieldbearer', 'raider'],
    },
    library: {
      name: 'Библиотека', floors: [1, 5], weight: 3, size: { short: [4, 7], long: [5, 8] },
      stamps: [
        { at: 'wall', times: 2, variants: [['BBB'], ['BB.BB'], ['BB']] },
        { at: 'center', times: 1, variants: [['t'], ['tt']] },
      ],
      items: [['bookshelf', 0, 1], ['cobweb', 0, 2]],
      enemies: ['skeleton_archer', 'mimic', 'shaman', 'ghost'],
    },
    chapel: {
      name: 'Часовня', floors: [2, 5], weight: 3, size: { short: [4, 7], long: [5, 8] },
      stamps: [
        { at: 'wall', times: 1, variants: [['b.A.b'], ['bAb'], ['uAu', '...', 'I.I']] },
        { at: 'center', times: 1, variants: [['I.I'], ['i.I']] },
      ],
      items: [['urn', 0, 2]],
      enemies: ['skeleton_archer', 'shieldbearer', 'shaman', 'ghost'],
    },
    prison: {
      name: 'Тюрьма', floors: [1, 4], weight: 3, size: { short: [3, 6], long: [5, 8] },
      stamps: [
        { at: 'wall', times: 2, variants: [['g.g'], ['gg'], ['g.g.g']] },
      ],
      items: [['bones', 1, 3], ['urn', 0, 1]],
      enemies: ['skeleton_archer', 'shieldbearer', 'brute', 'hookman', 'raider'],
    },
    rat_den: {
      name: 'Крысиное логово', floors: [1, 4], weight: 2, size: { short: [4, 7], long: [5, 8] },
      stamps: [
        { at: 'corner', times: 1, variants: [['rn', 'n.'], ['nr', 'r.']] },
      ],
      items: [['bones', 1, 3], ['mushrooms', 1, 2], ['rubble', 0, 2], ['cobweb', 0, 1]],
      enemies: ['rats', 'slime', 'mimic'],
    },
    guard_mess: {
      name: 'Столовая стражи', floors: [1, 4], weight: 3, size: { short: [4, 7], long: [5, 8] },
      stamps: [
        { at: 'center', times: 1, variants: [['tt'], ['t.t'], ['ttt']] },
        { at: 'wall', times: 1, variants: [['ox'], ['bx'], ['xo']] },
      ],
      items: [['brazier', 0, 1], ['crate', 0, 1], ['bones', 0, 1]],
      enemies: ['skeleton_archer', 'shieldbearer', 'brute', 'hookman', 'raider'],
    },
    crypt: {
      name: 'Склеп', floors: [2, 5], weight: 3, size: { short: [3, 6], long: [5, 8] },
      stamps: [
        { at: 'wall', times: 1, variants: [['u.u.u'], ['u.A.u'], ['uAu']] },
        { at: 'wall', times: 1, variants: [['u.u'], ['uu']] },
      ],
      items: [['bones', 1, 3], ['cobweb', 1, 2], ['column_broken', 0, 1]],
      enemies: ['skeleton_archer', 'mimic', 'shaman', 'ghost'],
    },
    column_hall: {
      name: 'Колонный зал', floors: [1, 5], weight: 4, size: { short: [5, 7], long: [6, 8] },
      stamps: [
        { at: 'center', times: 1, variants: [['I..I', '....', 'I..I'], ['I..I', '....', 'I..i'], ['I.I', '...', 'I.I'], ['I..I', '....', '....', 'I..I']] },
      ],
      items: [['rubble', 0, 2], ['brazier', 0, 1]],
      enemies: ['skeleton_archer', 'shieldbearer', 'shaman', 'brute', 'ghost', 'hookman', 'raider'],
    },
    collapse: {
      name: 'Обвал', floors: [1, 4], weight: 3, size: { short: [4, 7], long: [4, 8] },
      stamps: [
        { at: 'corner', times: 1, variants: [['ir', 'r.'], ['rr', 'ri'], ['irr', 'r..']] },
      ],
      items: [['pit', 1, 2], ['rubble', 1, 3], ['column_broken', 0, 1], ['mushrooms', 0, 1]],
      enemies: ['rats', 'skeleton_archer', 'slime', 'brute', 'ghost', 'raider'],
    },
    oil_trap: {
      name: 'Масляная ловушка', floors: [2, 5], weight: 3, size: { short: [4, 7], long: [5, 8] },
      stamps: [
        { at: 'center', times: 1, variants: [['~~.', '~^~'], ['~^~'], ['~~', '^~', '.~']] },
        { at: 'wall', times: 1, variants: [['oo'], ['o.o']] },
      ],
      items: [['brazier', 1, 1], ['oil_barrel', 0, 1], ['oil_puddle', 0, 1]],
      enemies: ['skeleton_archer', 'slime', 'shaman', 'brute', 'ghost', 'hookman'],
    },
  };

  return { OBJECTS, WALLS, ENEMIES, RIFT_ENEMIES, DISGUISES, DANGER_BUDGET, SWARM_BUDGET, SWARMS, SQUADS, TRAITS, INNATE, TRAIT_ODDS, KEEN, ELITES, LAIRS, MARKERS, TERRAIN, LOOKS, KEYS, PLAN_KEYS, PLAN_RULES, THEMES };
});
