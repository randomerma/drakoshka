/* Уровни игры: всё, чем один отличается от другого на экране выбора. Глобал: Levels. Подключать после rules.js. Node: require('./levels.js').
 *
 * LIST — по порядку на карусели. Новый уровень — одна запись:
 *   id          имя в хранилище; name, about — на карточке; hint — строка, пока не пройден предыдущий уровень; rule — под «Кем пойдёте?»
 *   slot        под каким ключом лежит забег, см. Platform.keyOf; owns(state) — чей это забег (у первого уровня не нужно)
 *   where(state)  где остановились: дописывается к «Продолжить: »
 *   record(n)   строка лучшего результата; most — больше этого не бывает; beaten(state) — сколько засчитать забегу (нет — счёт ведёт сам уровень)
 *   proofs      сценки, которые видит только победитель: по ним узнаём победы, одержанные до появления отметок
 *   old         что сказать, если сохранение осталось от прежней карты
 *   start(game, kind)  начать забег
 *   art         картинка 270x180 из готовых рисунков: back — фон сценки, at — левый верхний угол вырезки, mirror — фон из полос такой ширины, каждая вторая отражена,
 *               shade — [цвет, сила], glow — [x, y, радиус], figures — [рисунок, x, y ног, отразить, увеличение] от дальних к ближним
 * of(state) — запись, которой принадлежит забег; get(id); after(level) — следующая или null */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./rules.js') : root.Rules);
  if (node) module.exports = api;
  else root.Levels = api;
})(typeof self !== 'undefined' ? self : this, function (Rules) {
  'use strict';

  const RAIDS = Rules.CAMP.raid.waves.length + 1; // последний — финал

  const LIST = [
    {
      id: 'dungeon', name: 'Подземелье',
      about: 'Пять этажей вниз, в конце ждёт босс. Соберите добычу и выберитесь живым.',
      where: (state) => 'этаж\u00a0' + state.floor,
      record: (n) => 'Лучший результат: ' + n,
      proofs: ['flight'],
      start: (game, kind) => game.begin(undefined, kind),
      art: { back: 'scene_gate_night', at: [0, 188], shade: ['#0a1630', 0.08], figures: [['big_hero', 92, 176]] },
    },
    {
      id: 'camp', slot: true, name: 'Лагерь у котелка',
      about: 'Пять налётов на котелок, восемь неизвестных троп и травы для чая.',
      hint: 'Герой уже опытный, ' + Rules.CAMP_HERO.level + ' уровня. Лучше начать с подземелья.',
      rule: 'Отбейте пять налётов: опрокинут котелок дважды, и лагерь погас.',
      old: 'Лагерь перестроен: теперь вокруг него восемь троп. Прежний забег продолжить нельзя, начните новый.',
      owns: (state) => !!state.camp,
      where: ({ camp: { raid } }) => 'налёт\u00a0' + Math.min(RAIDS, raid.n + (raid.active ? 0 : 1)),
      record: (n) => 'Отбито налётов: ' + n + ' из ' + RAIDS,
      most: RAIDS,
      beaten: ({ over, camp: { raid } }) => (over && over.result === 'win' ? RAIDS : Math.min(RAIDS - 1, Math.max(0, raid.n - (raid.active ? 1 : 0)))),
      proofs: ['final_warm', 'final_dark'],
      start: (game, kind) => game.beginTrial(undefined, kind),
      art: { back: 'scene_gate_night', at: [22, 160], mirror: 90, shade: ['#0a1230', 0.2], glow: [135, 134, 120],
        figures: [['tent', 78, 112], ['tent', 196, 112, true], ['guard_marta', 184, 138], ['guard_tikhon', 84, 140, true], ['pot_brewing', 135, 156], ['guard_osip', 194, 172], ['dragon_fire', 82, 182, true, 0.7]] },
    },
  ];

  const get = (id) => LIST.find((q) => q.id === id) || null;
  const of = (state) => LIST.find((q) => q.owns && q.owns(state)) || LIST[0];
  const after = (level) => LIST[LIST.indexOf(level) + 1] || null;

  return { LIST, get, of, after };
});
