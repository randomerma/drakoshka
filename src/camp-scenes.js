/* Сценки лагеря (docs/cutscenes.md): начало второго уровня, приход Марты и Осипа. Глобал: CampScenes. Входят в FinalScenes: те же карта, состав и рисунки.
 * Подключать после texts, до final-scenes.js. Node: require('./camp-scenes.js'). Слова — Texts.SCENES.camp.
 *
 * IDS          camp_start, ally_marta, ally_osip
 * create(kit)  { имя: (состав) => сценка }; kit — места, фигуры и слои из final-scenes.js
 * fx           эффекты: глаза в лесу, стрела
 * paint        свои рисунки: { имя: (pen) => ... } — ель */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./texts.js') : root.Texts);
  if (node) module.exports = api;
  else root.CampScenes = api;
})(typeof self !== 'undefined' ? self : this, function (Texts) {
  'use strict';

  const IDS = ['camp_start', 'ally_marta', 'ally_osip'];
  const T = Texts.SCENES.camp;
  const COLD = ['#0a1630', 0.34];

  /* Опушка: ели сверху и по бокам. Рисунок уже ночной. */
  const FIRS = [[34, 196, 1.7], [92, 172, 1.5], [150, 186, 1.8], [214, 168, 1.6], [272, 188, 1.8], [330, 172, 1.5], [378, 200, 1.7]];
  const SIDES = [[36, 288, 1.7], [376, 292, 1.7], [28, 372, 1.6]];
  const VIEW = { w: 330, h: 590 }; // ближе, чем в финале: Ростка здесь нет
  const firs = (list) => list.map(([x, y, size]) => ({ own: 'fir', x, y, size, noShadow: true }));

  function create({ POT, SPOT, NIGHT, RAIN, FIRE, NEEDS, idle, walk, guards, byRow, nameOf }) {
    const wood = [...firs(FIRS), ...firs(SIDES)];
    const cup = (x, y, more) => ({ own: 'mug', x, y, noShadow: true, ...more });

    // ---------- начало ----------

    const ME = { x: 288, y: 428, flip: true };
    const CUB = { x: 276, y: 498 };
    function start({ kind }) {
      const deep = { ...NIGHT, power: 0.74 };
      const tikhon = (more) => ({ own: 'guard_tikhon', ...SPOT.tikhon, flip: true, tint: COLD, ...more });
      const me = (more) => idle(kind, { ...ME, tint: COLD, ...more });
      const big = 'big_' + nameOf(kind);
      const path = { x: [[0.2, 296], [2.4, 178]], y: [[0.2, 500], [0.9, 528], [2.4, 556]] };
      const rider = { x: [[0.2, 316], [2.4, 198]], y: [[0.2, 402], [0.9, 430], [2.4, 458]] };
      const gloom = ['#04060b', [[0.3, 0.95], [1.3, 0.3]]];
      const mouth = { x: CUB.x - 22, y: CUB.y - 38 };
      const lit = { ...FIRE, r: [[2.55, 0], [2.8, 190], [3.3, 150]] };
      const spark = (more) => ({ own: 'drake_spark', ...CUB, ...more });
      return { view: VIEW, loop: 'rain', needs: [...NEEDS, 'scene_gate_night', 'dragon_spark', big], frames: [
        { id: 'gate', back: 'scene_gate_night', time: 3.3, look: { x: 24, y: 372 }, still: [1.2, 2.8], flashes: [0.2],
          sounds: [[0.3, 'step', 0.6], [0.6, 'thunder', 0.5], [0.8, 'step', 0.7], [1.3, 'step', 0.8], [1.8, 'step', 0.8], [2.3, 'step', 0.8]],
          lines: [[1.4, 'dragon', T.rain]],
          layers: [{ art: 'big_dragon', size: 0.95, flip: true, noShadow: true, ...rider, tint: gloom, shiver: [1.4, 2] },
            { art: big + '_walk_#', count: 4, fps: 7, size: 1.5, flip: true, ...path, show: [0, 2.4], tint: gloom },
            { art: big, size: 1.5, flip: true, x: 178, y: 556, show: [2.4, 99], tint: gloom }, RAIN] },
        { id: 'meet', time: 5.8, look: { x: 0, y: 380 }, still: [2.6, 5],
          sounds: [[0.1, 'step', 0.7], [0.5, 'step', 0.7], [0.9, 'step', 0.7], [2.2, 'sneeze_1', 0.9]],
          lines: [[0.9, 'tikhon', T.found], [3.1, 'tikhon', T.others]],
          layers: [deep, ...wood,
            ...byRow([tikhon({ hop: [0.7, 1.4], shiver: [2.1, 2.7] }), { own: 'pot_out', x: POT.x, y: POT.y, tint: COLD },
              walk(kind, { x: [[0, 384], [1.2, ME.x]], y: ME.y, flip: true, show: [0, 1.2], tint: COLD }), me({ show: [1.2, 99] }),
              { own: 'drake_walk', flip: true, x: [[0, 412], [1.7, CUB.x]], y: CUB.y, hop: [0, 1.7], show: [0, 1.7], tint: COLD }, { own: 'drake', ...CUB, show: [1.7, 99], tint: COLD }]),
            { fx: 'word', text: 'апчхи!', x: SPOT.tikhon.x + 20, y: SPOT.tikhon.y - 66, at: 2.15, life: 1.3 }, RAIN] },
        { id: 'spark', time: 4.9, look: { x: 0, y: 372 }, still: [1.1, 4],
          sounds: [[0.6, 'miss', 0.5], [2.2, 'magic', 0.6], [2.6, 'fire', 0.9]],
          lines: [[3.1, 'dragon', T.light]],
          layers: [{ ...deep, power: [[2.55, 0.74], [2.9, 0.5]] }, ...wood, lit,
            ...byRow([tikhon({ tint: [COLD[0], [[2.6, 0.34], [2.9, 0.05]]], hop: [2.8, 3.4] }), me({ tint: [COLD[0], [[2.6, 0.34], [2.9, 0.05]]] }),
              { own: 'pot_out', x: POT.x, y: POT.y, tint: COLD, show: [0, 2.6] }, { own: 'pot', x: POT.x, y: POT.y, show: [2.6, 99] },
              { own: 'drake', ...CUB, tint: COLD, show: [0, 0.4] }, spark({ tint: COLD, show: [0.4, 1.4] }), { own: 'drake', ...CUB, tint: COLD, show: [1.4, 1.9] }, spark({ show: [1.9, 2.3] }),
              { own: 'drake_fire', ...CUB, show: [2.3, 2.9] }, { own: 'drake', ...CUB, show: [2.9, 99], hop: [2.9, 3.9] }]),
            { fx: 'puffs', x: mouth.x, y: mouth.y, at: 0.6, life: 1.5, n: 12, dx: -34, dy: -26 }, { fx: 'sparks', x: mouth.x, y: mouth.y, at: 2.15, life: 0.8, n: 16, dx: -52, dy: 6 },
            { fx: 'comet', from: [mouth.x, mouth.y], to: [POT.x + 6, POT.y - 6], rise: 14, at: 2.3, life: 0.3 }, RAIN] },
        { id: 'eyes', time: 3.9, look: { x: 0, y: 330 }, title: [0.5, T.task], still: [1.4, 3.1],
          sounds: [[0.5, 'growl', 0.5], [1.3, 'growl', 0.35]],
          lines: [[1.5, 'tikhon', T.seen]],
          layers: [{ ...NIGHT, power: 0.6 }, ...wood, FIRE,
            ...[[62, 150, 0.2], [121, 136, 0.9], [182, 146, 0.45], [243, 134, 1.1], [301, 150, 0.3], [340, 152, 0.8], [343, 262, 0.6], [62, 262, 1.2], [58, 344, 0.5]].map(([x, y, at], i) => ({ fx: 'eyes', x, y, at, color: i % 3 ? '#ffd23c' : '#ff7a4a' })),
            ...byRow([tikhon({ tint: undefined }), me({ tint: undefined }), { own: 'pot', x: POT.x, y: POT.y }, { own: 'drake', ...CUB, shiver: [0.8, 2.2] }]), RAIN,
            { fx: 'shade', color: '#000', power: [[3.5, 0], [3.9, 1]] }] },
      ] };
    }

    // ---------- подмога ----------

    /* Кто скажет, что умеет пришедший: первый помощник, Тихон, а если некому — дракошка. */
    function herald(cast, id) {
      const other = id === 'marta' ? 'osip' : 'marta';
      if (cast.guards[other] === 'up') return [other, T.skill[id][other]];
      if (cast.guards.tikhon === 'up') return ['tikhon', T.skill[id].tikhon];
      if (cast.guards.tikhon === 'down') return ['tikhon', T.skill[id].lying];
      return ['dragon', T.skill[id].dragon];
    }
    function help(cast, id, { at, enter, before, scenery = [] }) {
      const look = { x: 0, y: 366 };
      const others = Object.fromEntries(Object.entries(cast.guards).filter(([who]) => who !== id));
      const crowd = (more = {}) => [idle(cast.kind, { x: 164, y: 388 }), ...guards({ guards: others }), { own: cast.why === 'tea' ? 'pot_brewing' : 'pot', x: POT.x, y: POT.y }, { own: 'drake', ...SPOT.drake, flip: true, ...more }];
      const come = T.come[id][cast.guards.tikhon === 'lost' ? 'lost' : 'why'][cast.why || 'light'];
      const me = (more) => ({ own: 'guard_' + id, ...at, ...more });
      const hand = { x: at.x - 24, y: at.y - 14 };
      const frame = (f) => ({ ...f, look, layers: [NIGHT, FIRE, ...wood, ...f.layers, RAIN] });
      const [first, firstMore, over] = before;
      return { view: VIEW, loop: 'rain', needs: [...NEEDS, 'larva'], frames: [
        frame({ ...first, layers: [...byRow([...crowd(firstMore.drake), ...firstMore.layers]), ...over] }),
        frame({ id: 'out', time: 3.3, still: [0.6, 2.7], sounds: [[0.1, 'step', 0.7], [0.5, 'step', 0.7], [2.1, 'sneeze_2', 1]], lines: [[0.8, id, come]],
          layers: [...byRow([...crowd(), ...scenery, me({ ...enter, hop: [0, 0.9], shiver: [2.05, 2.6] })]), ...(id === 'marta' ? firs([[368, 446, 1.8]]) : []),
            { fx: 'word', text: 'апчхи!', x: at.x, y: at.y - 70, at: 2.05, life: 1.2 }] }),
        frame({ id: 'mug', time: 3.1, still: [2], sounds: [[0.2, 'potion', 0.6], [1.2, 'item', 0.8]], lines: [[0, ...herald(cast, id)]],
          layers: [...byRow([...crowd({ hop: [0.1, 0.8] }), ...scenery, me({ hop: [1.2, 1.8] })]), ...(id === 'marta' ? firs([[368, 446, 1.8]]) : []),
            cup([[0.6, SPOT.drake.x + 30], [1.2, hand.x]], [[0.6, SPOT.drake.y - 22], [0.9, POT.y - 74], [1.2, hand.y]]),
            { fx: 'puffs', x: hand.x, y: hand.y - 22, at: 1.2, life: 1.7, n: 6, dx: 4, dy: -26, color: '#f3e6da' }] }),
      ] };
    }

    /* Последний ползун почти у котелка — и тут стрела из-за елей. */
    const marta = (cast) => help(cast, 'marta', {
      at: SPOT.marta, enter: { x: [[0, 366], [0.9, SPOT.marta.x]] },
      before: [{ id: 'shot', time: 2.5, still: [1.2], sounds: [[0.3, 'slime', 0.6], [1.3, 'arrow_shot', 1], [1.48, 'foe_die', 0.8]] },
        { drake: { shiver: [0.6, 1.5] }, layers: [{ art: 'larva', x: [[0, 262], [1.3, 234]], y: [[0, 322], [1.3, 396]], tilt: [[1.48, 0], [1.75, 1.4]], alpha: [[1.9, 1], [2.4, 0]] }] },
        [...firs([[368, 446, 1.8]]), { fx: 'arrow', from: [352, 390], to: [240, 380], at: 1.3, life: 0.18 }, { fx: 'puffs', x: 236, y: 384, at: 1.48, life: 0.9, n: 12, dx: -14, dy: -18, spread: 34, color: '#d8c79a' }]],
    });

    /* Камни сползаются к проходу и встают стеной; из прохода выходит Осип. */
    const WALL = [[88, 0.2], [142, 0.6], [316, 0.4], [262, 0.8]];
    const ROW = 322;
    const wall = WALL.map(([x]) => ({ own: 'stone_ridge', x, y: ROW }));
    const osip = (cast) => help(cast, 'osip', {
      at: { x: 238, y: 374 }, enter: { x: [[0, 202], [0.4, 202], [0.9, 238]], y: [[0, 288], [0.4, 330], [0.9, 374]] }, scenery: wall,
      before: [{ id: 'stones', time: 2.6, still: [2.3], shakes: [1.2, 1.7], sounds: [[0.2, 'push', 0.7], [0.7, 'push', 0.8], [1.2, 'break_stone', 0.7], [1.7, 'break_stone', 0.8], [2, 'magic', 0.5]] },
        { drake: { shiver: [0.7, 1.8] }, layers: WALL.map(([x, t]) => ({ own: 'stone_ridge', x: [[t, x < 202 ? x - 130 : x + 130], [t + 0.8, x]], y: ROW, size: [[t + 0.8, 0.5], [t + 1.05, 1]], hop: [t, t + 0.8] })) },
        [...WALL.map(([x, t]) => ({ fx: 'puffs', x, y: ROW, at: t + 0.85, life: 0.8, n: 7, dx: 0, dy: -12, spread: 60, color: '#a89c8c' })), { fx: 'word', text: 'фью-ю!', x: 202, y: 300, at: 1.95, life: 1.2 }]],
    });

    return { camp_start: start, ally_marta: marta, ally_osip: osip };
  }

  // ---------- эффекты: (g, слой, t кадра, T сценки) ----------

  const fx = {
    /* Пара глаз в темноте: загорается и изредка моргает. */
    eyes(g, l, t, now) {
      const p = (t - l.at) / 0.35;
      if (p <= 0 || (now * 0.7 + l.x * 0.13) % 2.6 < 0.12) return;
      g.fillStyle = l.color;
      for (const dx of [-6, 3]) {
        g.globalAlpha = 0.25 * Math.min(1, p);
        g.fillRect(l.x + dx - 1, l.y - 1, 6, 5);
        g.globalAlpha = Math.min(1, p);
        g.fillRect(l.x + dx, l.y, 4, 3);
      }
      g.globalAlpha = 1;
    },
    arrow(g, l, t) {
      const p = (t - l.at) / l.life;
      if (p < 0 || p > 1) return;
      const way = Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]);
      const [ux, uy] = [(l.to[0] - l.from[0]) / way, (l.to[1] - l.from[1]) / way];
      const [x, y] = [l.from[0] + ux * way * p, l.from[1] + uy * way * p];
      for (let i = 0; i < 26; i += 2) {
        g.fillStyle = i < 5 ? '#eef4fa' : i > 20 ? '#e8573f' : '#b98a52';
        const r = i < 5 ? 2 : i > 20 ? 2 : 1;
        g.fillRect(Math.round(x - ux * i) - 1, Math.round(y - uy * i) - r, 2, r * 2);
      }
    },
  };

  const paint = {
    fir(p) {
      p.shade(32, 60, 20, 4);
      p.rect(29, 50, 6, 11, '#2b2018');
      p.rect(33, 50, 2, 11, '#1a130f');
      for (const [top, low, half] of [[30, 54, 25], [17, 40, 20], [4, 26, 14]]) {
        p.poly([[32, top], [32 + half, low], [32, low + 3], [32 - half, low]], '#0f2a26');
        p.poly([[32, top], [32 - half * 0.2, low], [32 - half, low]], '#1c4238');
        for (let i = -half; i < half; i += 6) p.poly([[32 + i, low - 1], [32 + i + 6, low - 1], [32 + i + 3, low + 4]], i < 0 ? '#16362f' : '#0c211f');
      }
    },
  };

  return { IDS, create, fx, paint };
});
