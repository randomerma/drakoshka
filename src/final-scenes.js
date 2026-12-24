/* Сценки на карте лагеря (docs/cutscenes.md): приход Тёмного, «Победа?…..», «Все согрелись» и три из camp-scenes.js. Глобал: FinalScenes. Показывает их scenes.js.
 * Подключать после combat, render и camp-scenes.js, до scenes.js; camp-art.js и camp-final-art.js нужны только к показу. Node: require('./final-scenes.js') — состав и кадры без DOM.
 *
 * IDS                      имена сценок: final_in, final_dark, final_warm; ALL — вместе со сценками начала и подмоги, в порядке истории
 * СОСТАВ { kind, dark, past, guards } — kind: оружие героя; dark: оружие Тёмного; past: { name, wave } прошлого героя или null;
 *                          guards: { tikhon | marta | osip: 'up' | 'down' | 'lost' } — кто пришёл в лагерь; потерянный — меч на его месте
 *                          для подмоги ещё why: 'tea' | 'light' — почему пришёл
 * helpCast(state, why, id)  состав для прихода помощника id, без него самого: сбитые лежат, прошлого героя нет
 * castOf(state)            состав из состояния боя; cleanCast(q) — из хранилища, негодное дополняется обычным
 * build(id, cast)          сценка в виде, который понимает scenes.js. Сверх обычного: world — свой размер мира,
 *                          слой { own } — рисунок из stage.sprite, dark — насколько фигура тёмная, glare — [цвет, сила] глаз, turn — поворот вокруг оси, tilt — наклон
 * stage({ view, canvas, state, after })  { back(name), sprite(name, pick) } — снимок этой самой карты; state — null, если забега в лагере нет: берётся карта от зерна
 * fx                       эффекты: росток, сгусток, имя над головой
 * picture(ending, cast, view)  рисунок итогового экрана (canvas) */
(function (root, factory) {
  const page = typeof document === 'undefined' ? null : root;
  if (typeof module === 'object' && module.exports) module.exports = factory(page, require('./camp-scenes.js'));
  else root.FinalScenes = factory(page, root.CampScenes);
})(typeof self !== 'undefined' ? self : this, function (page, Camp) {
  'use strict';

  const IDS = ['final_in', 'final_dark', 'final_warm'];
  const ALL = [...Camp.IDS, ...IDS];
  const GUARDS = ['tikhon', 'marta', 'osip'];
  const TO = { tikhon: 'Тихону', marta: 'Марте', osip: 'Осипу' };
  const WORLD = { w: 405, h: 720 };
  const VIEW = { w: 396, h: 590 }; // столько мира видно самое большее: остальное — запас для камеры
  const CELL = 52;
  const POT = { x: 202, y: 452 };
  const SPOT = { tikhon: { x: 106, y: 428 }, marta: { x: 296, y: 424 }, osip: { x: 302, y: 494 }, drake: { x: 122, y: 496 } };

  // ---------- состав ----------

  const kindOk = (k) => k === 'sword' || k === 'bow';
  function cleanCast(q) {
    const c = q && typeof q === 'object' ? q : {};
    const kind = kindOk(c.kind) ? c.kind : 'sword';
    const p = c.past && typeof c.past === 'object' && typeof c.past.name === 'string' && c.past.name.trim() ? c.past : null;
    const g = c.guards && typeof c.guards === 'object' ? c.guards : { tikhon: 'up', marta: 'up', osip: 'up' };
    return {
      kind, dark: kindOk(c.dark) ? c.dark : kind === 'bow' ? 'sword' : 'bow',
      past: p && { name: p.name.trim().slice(0, 40), wave: Number.isInteger(p.wave) && p.wave > 0 ? p.wave : null },
      guards: Object.fromEntries(GUARDS.filter((id) => ['up', 'down', 'lost'].includes(g[id])).map((id) => [id, g[id]])),
      ...(c.why === 'tea' || c.why === 'light' ? { why: c.why } : {}),
    };
  }
  function castOf({ hero, camp }) {
    const { fallen, final } = camp;
    return cleanCast({
      kind: hero.kind, dark: (final && final.dark && final.dark.kind) || (fallen && fallen.kind), past: fallen || null,
      guards: Object.fromEntries(camp.allies.filter((a) => GUARDS.includes(a.id)).map((a) => [a.id, a.lost ? 'lost' : 'up'])),
    });
  }

  function helpCast({ hero, camp }, why, id) {
    const stand = (a) => (a.lost ? 'lost' : a.down ? 'down' : 'up');
    return cleanCast({ kind: hero.kind, why, guards: Object.fromEntries(camp.allies.filter((a) => GUARDS.includes(a.id) && a.id !== id).map((a) => [a.id, stand(a)])) });
  }

  // ---------- кадры ----------

  const list = (names) => (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' и ' + names[names.length - 1]);
  const NIGHT = { fx: 'shade', color: '#0a1230', power: 0.5 };
  const RAIN = { fx: 'rain', power: 1 };
  const FIRE = { fx: 'glow', x: POT.x, y: POT.y - 12, r: 150, color: '255,150,60', power: 0.34 };
  const nameOf = (kind) => (kind === 'bow' ? 'hero_bow' : 'hero');
  const idle = (kind, more) => ({ art: nameOf(kind) + '_idle_#', count: 4, fps: 3, ...more });
  const walk = (kind, more) => ({ art: nameOf(kind) + '_walk_#', count: 4, fps: 6, ...more });
  const GREEN = '#a6ff5a';

  /* Стража у котелка: spots — кто куда сместился. Все смотрят вверх, к Тёмному; рисунки стражи повёрнуты влево. */
  function guards(cast, { shift = null, mugs = false } = {}) {
    return Object.keys(cast.guards).flatMap((id) => {
      const { x, y } = SPOT[id];
      if (cast.guards[id] === 'lost') return [{ own: 'rest_' + id, x, y, noShadow: true }];
      const flip = id === 'tikhon';
      const moved = shift ? [[shift[0], x], [shift[1], x + (flip ? -26 : 26)]] : x;
      const back = shift && { hop: shift, shiver: [shift[1], 99] };
      return [{ own: 'guard_' + id + (cast.guards[id] === 'down' ? '_down' : ''), x: moved, y, flip, ...back }, ...(mugs ? [{ own: 'mug', x: x + (flip ? 24 : -24), y: y - 14, noShadow: true }] : [])];
    });
  }
  const pot = { own: 'pot_brewing', x: POT.x, y: POT.y };
  const drake = (more = {}) => ({ own: 'drake', ...SPOT.drake, flip: true, ...more });
  /* Ниже на экране — ближе: рисуем по порядку y. */
  const byRow = (layers) => layers.map((l, i) => [l, i, Array.isArray(l.y) ? l.y[l.y.length - 1][1] : l.y]).sort((a, b) => a[2] - b[2] || a[1] - b[1]).map(([l]) => l);
  const tag = (cast, more) => (cast.past ? [{ fx: 'tag', text: cast.past.name, note: cast.past.wave ? 'пал на ' + cast.past.wave + '-й волне' : 'прошлый герой', ...more }] : []);

  const BUILD = {
    final_in: (cast) => ({
      loop: 'rain', frames: [
        { id: 'dark', time: 3.5, look: { x: 0, y: [[0, 340], [1, 275]] }, still: [1, 2.9],
          sounds: [[0.4, 'boss_appear', 0.8], [1, 'step', 0.6], [1.5, 'step', 0.7], [2, 'step', 0.8]],
          lines: [[1.5, cast.past ? 'dragon' : 'hero', cast.past ? cast.past.name + '? Это ты?' : 'Кто это? Похож на меня']],
          layers: [NIGHT, FIRE,
            { fx: 'puffs', x: 202, y: 170, at: 0.3, life: 1.8, n: 16, dx: 0, dy: -30, spread: 70, color: '#3a2348' },
            walk(cast.dark, { x: 202, y: [[0.4, 176], [2.2, 256]], alpha: [[0.4, 0], [1, 1]], dark: 1, twin: 'twin_' + cast.dark, glare: ['#ff4a58', 1], hop: [0.4, 2.2], show: [0, 2.2] }),
            idle(cast.dark, { x: 202, y: 256, dark: 1, twin: 'twin_' + cast.dark, glare: ['#ff4a58', 1], show: [2.2, 99] }),
            ...tag(cast, { x: 202, y: 272, power: [[1.4, 0], [1.8, 1]] }),
            ...byRow([idle(cast.kind, { x: 164, y: 388 }), ...guards(cast), pot, drake()]), RAIN] },
        { id: 'sprout', time: 3.7, look: { x: 0, y: 275 }, shakes: [0.3], still: [1, 3],
          sounds: [[0.2, 'break_stone', 0.7], [0.9, 'boss_growl', 0.8]],
          lines: [[1.4, 'dragon', 'Там ещё кто-то. Большой!']],
          layers: [NIGHT, FIRE,
            { fx: 'sprout', x: 202, y: 178, r: 60, rise: [[0.2, 0], [1.5, 1]], life: [[1.2, 0.1], [1.9, 1]] },
            { fx: 'puffs', x: 202, y: 186, at: 0.2, life: 1.3, n: 14, dx: 0, dy: -24, spread: 120, color: '#6d5c4a' },
            idle(cast.dark, { x: 202, y: 256, dark: 1, twin: 'twin_' + cast.dark, glare: ['#ff4a58', 1] }),
            ...tag(cast, { x: 202, y: 272, power: 1 }),
            ...byRow([idle(cast.kind, { x: 164, y: 388 }), ...guards(cast), pot, drake({ shiver: [1.2, 3] })]), RAIN, { fx: 'shade', color: '#000', power: [[3.2, 0], [3.7, 1]] }] },
      ],
    }),

    final_dark: (cast) => {
      const stay = (more) => byRow([...guards(cast, more), pot]);
      return { loop: 'rain', frames: [
        { id: 'fall', time: 3.2, look: { x: 0, y: 275 }, still: [1.2], shakes: [1.5],
          sounds: [[0.3, 'hurt', 0.5], [1.5, 'collide', 0.6], [1.7, 'foe_die', 0.9]],
          layers: [NIGHT, FIRE,
            { own: 'kneel_' + cast.dark, x: 202, y: 262, dark: 1, twin: 'twin_kneel_' + cast.dark, tilt: [[1, 0], [1.6, 0.5]], alpha: [[1.5, 1], [2.5, 0]], shiver: [0.3, 1] },
            { fx: 'puffs', x: 204, y: 254, at: 1.45, life: 1.6, n: 18, dx: 0, dy: -46, spread: 70, color: '#4a2f5c' },
            ...byRow([idle(cast.kind, { x: 202, y: 344 }), ...guards(cast), pot, drake()]), RAIN] },
        { id: 'clot', time: 3.8, look: { x: 0, y: 275 }, still: [1.8], shakes: [0.3, 2.9],
          sounds: [[0.2, 'break_stone', 0.6], [1, 'boss_growl', 0.7], [1.9, 'slime', 0.9], [2.85, 'magic', 1]],
          layers: [NIGHT, FIRE,
            { fx: 'sprout', x: 202, y: 178, r: 60, rise: [[0.1, 0], [1.2, 1]], life: [[1, 0.1], [1.7, 1], [3, 0.6]] },
            { fx: 'puffs', x: 202, y: 186, at: 0.1, life: 1.2, n: 14, dx: 0, dy: -24, spread: 120, color: '#6d5c4a' },
            ...byRow([idle(cast.kind, { x: 202, y: 344, shiver: [2.9, 3.8] }), ...guards(cast), pot, drake()]),
            { fx: 'clot', from: [202, 106], to: [202, 316], rise: 30, at: 1.9, life: 1 },
            { fx: 'glow', x: 202, y: 316, r: [[2.8, 0], [3, 110], [3.8, 60]], color: '120,255,80', power: 0.6 }, RAIN] },
        { id: 'eyes', back: 'camp_close', time: 3.8, look: { x: 0, y: 360 }, still: [1.8],
          sounds: [[0.7, 'magic', 0.6], [2.2, 'step', 0.5]],
          layers: [{ fx: 'shade', color: '#070c20', power: 0.62 },
            { fx: 'glow', x: 202, y: 320, r: [[0.4, 0], [1.6, 170]], color: '90,220,70', power: 0.3 },
            { art: 'big_' + nameOf(cast.kind), size: 3, x: 202, y: 570, noShadow: true, tint: ['#0d2412', [[0.5, 0.1], [2, 0.5]]], glare: [GREEN, [[0.6, 0], [1.5, 1]]], turn: [[2.1, 1], [3.1, -1]] }, RAIN] },
        { id: 'camp', time: 3, look: { x: 0, y: 275 }, title: [1.2, 'Победа?…..'], still: [1.9],
          sounds: [[0.3, 'step', 0.6], [0.9, 'step', 0.7], [0.5, 'growl', 0.6]],
          layers: [NIGHT, { ...FIRE, r: [[0, 150], [2.5, 100]] }, { fx: 'sprout', x: 202, y: 178, r: 60, rise: 1, life: 0.7 },
            walk(cast.kind, { x: 202, y: [[0, 330], [1.3, 356]], show: [0, 1.3], dark: [[0, 0.3], [1.3, 0.8]], glare: [GREEN, 1] }),
            idle(cast.kind, { x: 202, y: 356, show: [1.3, 99], dark: 0.8, glare: [GREEN, 1] }),
            ...stay({ shift: [0.4, 1.1] }), drake({ x: [[0.5, SPOT.drake.x], [1.2, SPOT.drake.x - 22]], hop: [0.5, 1.2] }), RAIN] },
        { id: 'word', time: 3.9, look: { x: 0, y: 275 }, still: [2],
          sounds: [[3, 'growl', 0.4]],
          lines: [[0, 'dragon', 'Он не согрелся. Чего-то не хватило…']],
          layers: [NIGHT, { ...FIRE, r: 100 }, { fx: 'sprout', x: 202, y: 178, r: 60, rise: 1, life: 0.7 },
            idle(cast.kind, { x: 202, y: 356, dark: [[0, 0.8], [2, 1]], glare: [GREEN, 1] }),
            ...stay({ shift: [-1, -0.5] }), drake({ x: SPOT.drake.x - 22 }), RAIN, { fx: 'shade', color: '#000', power: [[3.2, 0], [3.9, 1]] }] },
      ] };
    },

    final_warm: (cast) => {
      const lost = Object.keys(cast.guards).filter((id) => cast.guards[id] === 'lost');
      const him = { x: 262, y: 330 };
      const me = { x: 158, y: 376 };
      const DAWN = { fx: 'shade', color: '#ffb070', power: 0.17 };
      const sun = { fx: 'glow', x: 202, y: 90, r: 330, color: '255,196,120', power: 0.32 };
      const settled = { x: 262, y: 382 };
      const steam = (x, y) => ({ fx: 'puffs', x, y, at: 0.2, life: 3, n: 5, dx: 6, dy: -26, spread: 10, color: '#f3e6da' });
      const cup = (x, y, more) => ({ own: 'mug', x, y, noShadow: true, ...more });
      return { loop: 'rain', frames: [
        { id: 'warmth', time: 3.6, look: { x: 0, y: 275 }, still: [1.9],
          sounds: [[0.3, 'boss_growl', 0.6], [0.8, 'slime', 0.9], [1.75, 'fire', 1], [1.85, 'magic', 0.8]],
          layers: [NIGHT, FIRE,
            { fx: 'sprout', x: 202, y: 178, r: 60, rise: [[1.9, 1], [3.3, 0]], life: [[0, 1], [1.8, 1], [2.4, 0]] },
            ...byRow([{ own: 'kneel_' + cast.dark, ...him, flip: true, twin: 'twin_kneel_' + cast.dark, dark: 1 }, idle(cast.kind, me), ...guards(cast), pot, drake()]),
            { fx: 'glow', x: me.x, y: me.y - 28, r: [[0.7, 0], [1.6, 86], [2.1, 130], [3.4, 60]], color: '255,170,80', power: 0.6 },
            { fx: 'clot', from: [202, 106], to: [me.x + 14, me.y - 62], rise: 26, at: 0.8, life: 1 },
            { fx: 'sparks', x: me.x + 14, y: me.y - 62, at: 1.78, life: 1.1, n: 26, dx: 40, dy: -40 }, { fx: 'sparks', x: me.x + 14, y: me.y - 62, at: 1.82, life: 1.2, n: 26, dx: -50, dy: -30 }, RAIN] },
        { id: 'mug', time: 4.6, look: { x: 0, y: 304 }, still: [1.1, 3.2],
          sounds: [[0.6, 'collide', 0.4], [1.2, 'magic', 0.6], [2.2, 'step', 0.6], [2.6, 'step', 0.6], [3, 'item', 0.8]],
          lines: [[1.7, 'dragon', cast.past ? cast.past.name + ', с возвращением! Держи кружку' : 'Держи кружку. Она тёплая']],
          layers: [{ ...NIGHT, power: [[0, 0.5], [4.6, 0.36]] }, FIRE,
            { fx: 'puffs', x: him.x, y: him.y - 26, at: 0.8, life: 1.6, n: 16, dx: 0, dy: -50, spread: 50, color: '#4a2f5c' },
            ...byRow([{ own: 'kneel_' + cast.dark, ...him, flip: true, twin: 'twin_kneel_' + cast.dark, dark: [[0.8, 1], [1.9, 0]] },
              { own: 'weapon_' + cast.dark, x: [[0.2, him.x + 24], [0.7, him.x + 44]], y: [[0.2, him.y - 26], [0.7, him.y + 8]], tilt: [[0.2, -0.6], [0.7, 0.8]], noShadow: true },
              walk(cast.kind, { x: [[2, me.x], [2.9, him.x - 56]], y: [[2, me.y], [2.9, him.y + 6]], show: [2, 2.9] }), idle(cast.kind, { ...me, show: [0, 2] }), idle(cast.kind, { x: him.x - 56, y: him.y + 6, show: [2.9, 99] }),
              ...guards(cast), pot, drake()]),
            cup([[2, me.x + 18], [2.9, him.x - 36], [3.2, him.x - 19]], [[2, me.y - 20], [2.9, him.y - 14], [3.2, him.y - 22]], { show: [1.9, 99] }),
            { fx: 'puffs', x: him.x - 19, y: him.y - 44, at: 3.3, life: 1.6, n: 5, dx: 4, dy: -24, color: '#f3e6da' }, RAIN] },
        { id: 'fire', time: 3.6, look: { x: 0, y: 330 }, still: [2],
          sounds: [[0.9, 'fire', 1], [1.6, 'fire', 0.8]], mute: 1.4,
          lines: [[0, 'dragon', 'А теперь — настоящий огонь!']],
          layers: [{ ...NIGHT, power: [[0, 0.36], [1, 0.36], [1.6, 0.05]] }, { fx: 'shade', color: '#ff9a4a', power: [[0.9, 0], [1.5, 0.18]] }, FIRE,
            ...byRow([{ own: 'kneel_' + cast.dark, ...settled, flip: true }, cup(settled.x - 19, settled.y - 22), idle(cast.kind, me), ...guards(cast), pot,
              drake({ show: [0, 0.9], y: [[0, 496], [0.5, 499], [0.9, 490]] }), drake({ own: 'drake_fire', show: [0.9, 99] })]),
            { fx: 'breath', x: SPOT.drake.x + 20, y: SPOT.drake.y - 36, dx: 130, dy: -330, size: 2.2, at: 0.95, till: 2.9 },
            { fx: 'glow', x: 220, y: 250, r: [[0.9, 0], [1.4, 330], [2.8, 300], [3.5, 170]], color: '255,170,80', power: 0.6 },
            { fx: 'rain', power: 1, show: [0, 1.5] }] },
        { id: 'morning', time: 3.6, look: { x: 0, y: 338 }, still: [2],
          sounds: [[0.6, 'potion', 0.7], ...(lost.length ? [[1.6, 'item', 0.6]] : [])],
          lines: [[0.4, 'dragon', lost.length ? (lost.length > 1 ? 'Эти кружки — ' : 'Эта кружка — ') + list(lost.map((id) => TO[id])) : 'Дождь кончился!']],
          layers: [DAWN, sun, { fx: 'mist', y: 250, color: '#ffe6cc', alpha: 0.14 }, { ...FIRE, r: 90 },
            ...byRow([{ own: 'kneel_' + cast.dark, ...settled, flip: true }, cup(settled.x - 19, settled.y - 22), idle(cast.kind, me), ...guards(cast, { mugs: true }), pot, drake({ y: [[0, 496], [0.3, 488], [0.6, 496]] })]),
            ...lost.map((id) => cup([[0.8, POT.x], [1.6, SPOT[id].x + 22]], [[0.8, POT.y - 26], [1.2, SPOT[id].y - 42], [1.6, SPOT[id].y + 4]], { show: [0.8, 99] })),
            steam(settled.x - 19, settled.y - 44), ...lost.map((id) => ({ ...steam(SPOT[id].x + 22, SPOT[id].y - 18), at: 1.7 }))] },
        { id: 'last', time: 4.4, look: { x: 0, y: 338 }, title: [2, 'Все согрелись'], still: [2.6],
          sounds: [[1.2, 'item', 0.8], [1.9, 'win', 0.7]],
          lines: [[0.2, 'dragon', 'А последняя — тебе']],
          layers: [DAWN, sun, { fx: 'mist', y: 250, color: '#ffe6cc', alpha: 0.14 }, { ...FIRE, r: 90 },
            ...byRow([{ own: 'kneel_' + cast.dark, ...settled, flip: true }, cup(settled.x - 19, settled.y - 22), idle(cast.kind, me), ...guards(cast, { mugs: true }), pot, drake()]),
            ...lost.map((id) => cup(SPOT[id].x + 22, SPOT[id].y + 4)),
            cup([[0.2, SPOT.drake.x + 26], [0.6, SPOT.drake.x + 26], [1.2, me.x + 18]], [[0.2, SPOT.drake.y - 22], [0.6, SPOT.drake.y - 22], [1.2, me.y - 20]]),
            { fx: 'glow', x: me.x, y: me.y - 26, r: [[1.2, 0], [2, 80]], color: '255,190,110', power: 0.45 }, steam(settled.x - 19, settled.y - 44), { ...steam(me.x + 18, me.y - 42), at: 1.3 },
            { fx: 'shade', color: '#000', power: [[3.9, 0], [4.4, 1]] }] },
      ] };
    },
  };
  /* Файлы, из которых собраны свои рисунки. */
  const NEEDS = ['dragon_fire', 'dragon_walk', 'big_dragon', 'hero_kneel', 'hero_bow_kneel', 'item_sword', 'item_bow', 'dark_sword', 'dark_bow', 'dark_sword_kneel', 'dark_bow_kneel', 'first_sprout', 'first_sprout_awake'];
  Object.assign(BUILD, Camp.create({ POT, SPOT, NIGHT, RAIN, FIRE, NEEDS, idle, walk, guards, byRow, nameOf }));
  const build = (id, cast) => ({ back: 'camp', outside: true, world: WORLD, view: VIEW, needs: NEEDS, ...BUILD[id](cleanCast(cast)) });

  const pure = { IDS, ALL, GUARDS, WORLD, cleanCast, castOf, helpCast, build, has: (id) => ALL.includes(id) };
  if (!page) return pure;

  // ---------- рисунки ----------

  const sheet = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')); return c; };
  /* Уменьшенный без зубцов: остальные фигуры сценки — 64 точки. */
  const small = (img, n, draw = () => {}) => {
    const whole = sheet(img.naturalWidth, img.naturalHeight, (g) => { g.drawImage(img, 0, 0); draw(g); });
    return sheet(n, n, (g) => { g.imageSmoothingQuality = 'high'; g.drawImage(whole, 0, 0, n, n); });
  };
  const kneel = (img) => small(img, 64, (g) => g.clearRect(91, 52, 18, 22)); // пузырёк из руки убран
  const RECIPES = { drake: ['big_dragon', (i) => small(i, 84)], drake_fire: ['dragon_fire', (i) => small(i, 84)], drake_walk: ['dragon_walk', (i) => small(i, 84)], drake_spark: ['dragon_spark', (i) => small(i, 84)], kneel_sword: ['hero_kneel', kneel], kneel_bow: ['hero_bow_kneel', kneel],
    weapon_sword: ['item_sword', (i) => small(i, 40)], weapon_bow: ['item_bow', (i) => small(i, 40)] };
  const made = {};
  /* Меч на месте стражника: чистый, воткнут в траву, рядом сложен плащ. */
  const CLOAKS = { tikhon: ['#1c2e54', '#2f4c86', '#4c72b8', '#86a8e0'], marta: ['#123a30', '#1f6450', '#33917a', '#66c4a4'], osip: ['#2c2748', '#463e74', '#665ba4', '#9489d0'] };
  function drawn(name, draw) {
    const { pen } = page.CampArt;
    pen.item(name, draw);
    const out = pen.art[name]();
    delete pen.art[name];
    return out;
  }
  /* Котелок над потухшим костром: огонь на рисунке — серая зола. */
  const ashes = (img) => sheet(img.naturalWidth || img.width, img.naturalHeight || img.height, (g) => {
    g.drawImage(img, 0, 0);
    try {
      const top = Math.floor(g.canvas.height * 0.6);
      const bits = g.getImageData(0, top, g.canvas.width, g.canvas.height - top);
      for (let i = 0; i < bits.data.length; i += 4) if (bits.data[i] > 170 && bits.data[i] - bits.data[i + 2] > 80) bits.data.set([58, 54, 60], i);
      g.putImageData(bits, 0, top);
    } catch { /* с диска точки не прочесть: останется как есть */ }
  });
  const rest = (id) => {
    return drawn('rest_' + id, (p) => {
      p.shade(32, 56, 20, 5);
      p.poly([[29, 16], [35, 16], [35, 50], [32, 55], [29, 50]], '#8a93a4');
      p.poly([[32, 16], [35, 16], [35, 50], [32, 55]], '#c8d0dc');
      p.rect(30, 18, 1, 30, '#eef4fa');
      p.rect(22, 13, 20, 4, '#8a6a34');
      p.rect(22, 13, 20, 1, '#e0bc70');
      p.rect(30, 4, 4, 9, '#5a3a24');
      p.ball(32, 4, 3.2, 3, ['#8a6a34', '#c49a50', '#f4d890'], 0);
      p.ball(32, 54, 17, 5, CLOAKS[id], 0.12);
      p.limb(18, 54, 30, 51, 6, 5, CLOAKS[id]);
      p.limb(34, 51, 46, 54, 5, 6, CLOAKS[id]);
    });
  };
  function own(name, pick, view) {
    if (made[name]) return made[name];
    if (RECIPES[name]) {
      const [file, draw] = RECIPES[name];
      const found = pick(file);
      if (!found) return null;
      return found.key === file ? (made[name] = draw(found.img)) : found.img; // замену не запоминаем: файл ещё может прийти
    }
    if (name.startsWith('twin_')) {
      const [, kneels, kind] = name.match(/^twin_(kneel_)?(\w+)$/);
      const img = page.FinalArt.twin(nameOf(kind), kneels ? 'kneel' : '');
      return img && kneels ? (made[name] = sheet(64, 64, (g) => { g.drawImage(img, 0, 0); g.clearRect(46, 26, 8, 10); })) : img; // пузырёк из руки убран
    }
    if (name.startsWith('rest_')) return (made[name] = rest(name.slice(5)));
    if (Camp.paint[name]) return (made[name] = drawn(name, Camp.paint[name]));
    if (name === 'pot_out') return ashes(view.sprite('pot'));
    if (name === 'mug') {
      const img = page.CampArt.draw('item_mug');
      return (made.mug = sheet(24, 24, (g) => { g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, 24, 24); }));
    }
    return view.sprite(name);
  }

  /* Снимок карты тем же рисовальщиком: на миг отдаём ему свой холст и своё состояние, потом возвращаем всё на место. */
  function shoot(view, canvas, state) {
    const s = state || page.Combat.createRun('костёр', { kind: 'sword', level: 'camp' });
    const at = s.camp.pot;
    const clear = (o) => Math.abs(o.x - at.x) > 3 || o.y < at.y - 6 || o.y > at.y + 3;
    const map = { ...s.map, objects: s.map.objects.filter((o) => clear(o) && o.type !== 'final_roots') };
    const all = new Uint8Array(map.w * map.h).fill(1);
    const was = { cell: view.cell, x: view.x, y: view.y };
    try {
      [canvas.width, canvas.height] = [WORLD.w, WORLD.h];
      Object.assign(view, { cell: CELL, x: at.x + 0.5 + (WORLD.w / 2 - POT.x) / CELL, y: at.y + 0.93 + (WORLD.h / 2 - POT.y) / CELL });
      view.setState({ map, hero: { x: 0, y: 0, alpha: 0, kind: 'sword' }, beings: [], corpses: [], flats: [], lights: [{ x: at.x, y: at.y, radius: 5, power: 0.5 }], explored: all, visible: all, opened: new Set(), reveal: false, opaque: () => false });
      view.draw(0);
      return sheet(WORLD.w, WORLD.h, (g) => g.drawImage(canvas, 0, 0));
    } finally {
      Object.assign(view, was);
      view.resize();
    }
  }
  function stage({ view, canvas, state, after }) {
    page.FinalArt.SHEETS.forEach(page.FinalArt.image);
    let base = null;
    try { base = shoot(view, canvas, state); } catch { /* без карты сценка пойдёт на простом фоне */ } finally { after(); }
    const close = base && sheet(WORLD.w, WORLD.h, (g) => { g.imageSmoothingEnabled = false; g.drawImage(base, 101, 230, 203, 360, 0, 0, WORLD.w, WORLD.h); });
    return { back: (name) => (/^scene_/.test(name) ? null : name === 'camp_close' ? close : base), sprite: (name, pick) => own(name, pick, view) };
  }

  // ---------- эффекты: (g, слой, t кадра, T сценки, вид, track) ----------

  const fx = {
    ...Camp.fx,
    /* Росток вылезает из земли: ниже неё не виден. */
    sprout(g, l, t, T, v, track) {
      const rise = track(l.rise, t);
      if (rise <= 0) return;
      g.save();
      g.beginPath();
      g.rect(v.x, v.y - 8, v.w, l.y + l.r * 0.5 - v.y + 8);
      g.clip();
      page.FinalArt.sprout(g, l.x, l.y + (1 - rise) * l.r * 2.4, l.r, T * 1000, track(l.life, t), 0);
      g.restore();
    },
    clot(g, l, t, T) {
      for (let i = 5; i >= 0; i--) {
        const p = (t - l.at - i * 0.05) / l.life;
        if (p < 0 || p > 1) continue;
        const [x, y] = [l.from[0] + (l.to[0] - l.from[0]) * p + Math.sin(p * Math.PI) * l.rise, l.from[1] + (l.to[1] - l.from[1]) * p];
        if (i) { g.globalAlpha = 0.5 - i * 0.07; g.fillStyle = '#7fe05a'; g.fillRect(Math.round(x) - 6 + i, Math.round(y) - 6 + i, 12 - i * 2, 12 - i * 2); g.globalAlpha = 1; } else page.FinalArt.clot(g, x, y, 15, 'green', T * 1000);
      }
    },
    /* Имя и строка под ним — на плашке у ног. */
    tag(g, l, t, T, v, track) {
      const power = track(l.power, t);
      if (power <= 0) return;
      g.save();
      g.globalAlpha = power;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const font = (n, bold) => (bold ? '700 ' : '') + n + 'px "Segoe UI", Roboto, sans-serif';
      let n = 17;
      g.font = font(n, true);
      while (n > 9 && g.measureText(l.text).width > 330) g.font = font(--n, true);
      let w = g.measureText(l.text).width;
      g.font = font(14);
      w = Math.round(Math.max(w, g.measureText(l.note).width) / 2 + 9);
      g.fillStyle = 'rgba(12,6,14,.82)';
      g.fillRect(l.x - w, l.y, w * 2, 42);
      g.fillStyle = '#a3223f';
      g.fillRect(l.x - w, l.y, w * 2, 2);
      g.fillStyle = '#f0c8cc';
      g.fillText(l.note, l.x, l.y + 31);
      g.fillStyle = '#ffffff';
      g.font = font(n, true);
      g.fillText(l.text, l.x, l.y + 13);
      g.restore();
    },
  };

  // ---------- итоговый экран ----------

  /* Рисунок появится сразу или когда догрузятся файлы. */
  function picture(ending, cast, view) {
    const c = cleanCast(cast);
    const { Scenes, FinalArt } = page;
    const hero = 'big_' + nameOf(c.kind);
    const n = ending === 'dark' ? 128 : 176;
    const canvas = sheet(n, n, () => {});
    canvas.className = 'main';
    Object.assign(canvas.style, { position: 'absolute', imageRendering: 'pixelated' });
    canvas.setAttribute('role', 'img');
    const paint = () => {
      const g = canvas.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, n, n);
      const put = (img, x, y, flip) => { if (!img) return; const [w, h] = [img.naturalWidth || img.width, img.naturalHeight || img.height]; const k = w === 32 ? 2 : 1; g.save(); g.translate(x, y); if (flip) g.scale(-1, 1); g.drawImage(img, -w * k / 2, -h * k, w * k, h * k); g.restore(); };
      if (ending === 'dark') {
        const found = Scenes.pick(hero);
        if (!found) return;
        g.drawImage(FinalArt.dark(found.img), 0, 0, n, n);
        g.fillStyle = GREEN;
        for (const x of [60, 67]) g.fillRect(x, 32, 3, 2);
        return;
      }
      const sprite = (name) => own(name, Scenes.pick, view);
      const past = Scenes.pick(nameOf(c.dark));
      const me = Scenes.pick(nameOf(c.kind));
      const row = Object.keys(c.guards);
      row.forEach((id, i) => put(sprite((c.guards[id] === 'lost' ? 'rest_' : 'guard_') + id), 88 + (i - (row.length - 1) / 2) * 56, 72, i < row.length / 2 - 0.5));
      put(me && me.img, 82, 130);
      put(past && past.img, 148, 146, true);
      put(sprite('pot_brewing'), 108, 176);
      put(sprite('drake_fire'), 46, 180, true);
    };
    paint();
    Scenes.fetch([hero, nameOf(c.kind), nameOf(c.dark), ...NEEDS]).then(paint, () => {});
    return canvas;
  }

  return { ...pure, stage, fx, picture };
});
