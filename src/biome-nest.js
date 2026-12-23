/* Гнездо (docs/biomes.md, «Слово владельца (третье)») — тайная локация за провалом: лежанка дракошки, его вещи и тёплый мох. Врагов, трав и опасностей нет.
 * Договор описания — docs/biomes.md, раздел «Как подключить биом». Подключать после biomes.js, до places.js. Куда ведёт выход, вписывает реестр.
 * Мох один на забег: state.camp.moss = true, событие nest_moss { x, y }. Пока он только лежит в сумке. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./biomes.js'));
  else factory(root.Biomes);
})(typeof self !== 'undefined' ? self : this, function (Biomes) {
  'use strict';

  const { kit } = Biomes;

  /* Пещера в одну комнату: вход снизу, лежанка в глубине, мох за ней. */
  function build(rng) {
    const g = kit.ground(rng, { w: 17, h: 16 });
    const cave = g.room(4, 3, 9, 9, { cut: 3 });
    g.floor(g.cells({ x: 3, y: 5, w: 11, h: 4 }).filter(() => rng.chance(0.6)));
    if (!g.gate({ x: 6, y: 9, w: 5, h: 3 })) return null;
    g.entry = cave;
    const bed = { x: 8, y: 5 };
    const lair = [bed, ...g.around(bed)];
    if (!lair.every(g.free)) return null;
    g.take(lair);
    const beside = g.cells({ x: 5, y: 3, w: 7, h: 6 }).filter((p) => kit.dist(p, bed) === 2);
    const moss = g.spot((p) => p.y <= bed.y && g.around(p).filter(g.isFloor).length >= 4, beside);
    if (!moss) return null;
    g.take(moss);
    const stand = (fits) => { const p = g.spot((q) => fits(q) && kit.dist(q, moss) > 1 && g.around(q).filter(g.isFloor).length >= 5, g.floors({ x: 3, y: 3, w: 11, h: 8 })); return p && g.block(p) ? p : null; };
    const note = stand((p) => p.y >= bed.y);
    const hoard = note && stand((p) => kit.dist(p, note) > 2);
    if (!hoard) return null;
    g.things = { bed, moss, note, hoard };
    for (const type of ['bones', 'rubble']) { const p = g.spot(); if (p) g.put(type, p); }
    return g.done();
  }

  return Biomes.register(Biomes.SECRET, {
    build,
    init: (state) => ({ ...state.map.things }),
    index(w) {
      const { note, hoard } = kit.data(w);
      kit.prop(w, { type: 'nest_note', ...note });
      kit.prop(w, { type: 'nest_hoard', ...hoard });
    },
    entered(w, who) {
      const d = kit.data(w);
      if (!d.moss || !kit.isHero(w, who) || !kit.same(who, d.moss)) return;
      w.emit({ kind: 'nest_moss', x: d.moss.x, y: d.moss.y });
      d.moss = null;
      w.s.camp.moss = true;
    },
    props(s) {
      const { bed, moss, note, hoard } = Biomes.data(s);
      return [{ id: 'bed', name: 'nest_bed', ...bed, size: 3 }, ...(moss ? [{ id: 'moss', name: 'moss_warm', ...moss }] : []),
        { id: 'note', name: 'nest_note', ...note, tall: true }, { id: 'hoard', name: 'nest_hoard', ...hoard, tall: true }];
    },
    texts: {
      enter: 'Тепло. Здесь кто-то спал, свернувшись',
      about: {
        bed: 'Лежанка дракошки: сухая трава, зола и розовая чешуйка',
        moss: 'Тёплый мох. Он греет, как печка. Шагните на него, чтобы взять',
        note: 'Записка когтем: «Мох не топтать. Он помнит тепло. Вернусь, когда всё кончится. Д.»',
        hoard: 'Вещи дракошки: пуговица, ложка, кружка с отбитой ручкой. Своё он бережёт',
      },
      log: { nest_moss: ['Тёплый мох в сумке. Его надо беречь', 'good'] },
    },
    view: {
      wall: 'crag', edge: '#d8996a', floor: 'rock', art: ['nest_bed', 'moss_warm', 'item_moss', 'nest_note', 'nest_hoard'],
      scale: { nest_note: 1.1, nest_hoard: 1.1 },
      lights: (s) => { const { bed, moss } = Biomes.data(s) || {}; return bed ? [{ ...bed, radius: 6, power: 0.75 }, ...(moss ? [{ ...moss, radius: 3, power: 0.8 }] : [])] : []; },
      shows: (d) => ({
        nest_moss(ev) {
          d.show.camp.fx.nest.moss = null;
          d.show.camp.moss = true;
          d.effect(window.Fx.burst({ x: ev.x, y: ev.y }, ['#ffb46a', '#ff8a5c', '#a8d06a'], 16, 0.9));
          d.effect(window.Fx.ring({ x: ev.x, y: ev.y }, 1.3, '#ffb46a', 700));
          d.say(d.show.hero, 'тёплый!', '#ffc98a', 0.42);
          d.sound('item');
          d.hint('Тёплый мох. Его надо беречь', 4000);
        },
      }),
    },
  });
});
