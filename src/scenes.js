/* Сценки: короткие мультики как данные и проигрыватель поверх игры. Три сценки первого уровня — здесь, шесть сценок лагеря — в camp-scenes.js и final-scenes.js.
 * Браузер: глобал Scenes (после sound и final-scenes). Node: require('./scenes.js') — данные и ход времени без DOM.
 *
 * play({ id, kind, still, onEnd, cast, stage })  показать сценку; onEnd зовётся ровно один раз, даже если всё сломалось; cast и stage — состав и карта сценок лагеря
 * preload()                         заранее взять рисунки; pause(on) — остановить время
 *
 * Мир сценки — точки фона 270x480, всё рисуется в них один к одному и увеличивается целиком: пиксели одного размера.
 * Кадр: { id, time, look, lines, sounds, flashes, shakes, layers }; время в секундах от начала кадра.
 * Реплика: [когда, hero | dragon | tikhon | marta | osip, текст]; без говорящего — просто следующий шаг, слова убираются.
 * Слой: { art } — рисунок, x и y — где стоят ноги; { fx } — эффект кодом. Число меняется во времени так: [[t, значение], ...].
 * В имени рисунка: @ — hero или hero_bow, % — sword или bow, # — номер кадра (fps или phase, count). */
(function (root, factory) {
  const api = factory(typeof document === 'undefined' ? null : root, typeof module === 'object' && module.exports ? require('./final-scenes.js') : root.FinalScenes);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Scenes = api;
})(typeof self !== 'undefined' ? self : this, function (page, Final) {
  'use strict';

  const WORLD = { w: 270, h: 480 };
  const FLASH_GAP = 2;        // вспышки молнии не чаще, с
  const HOLD = 0.4;           // первые мгновения касание не считается: палец ещё на кнопке выбора героя
  const TWICE = 0.22;         // второе касание двойного не листает
  const WAIT_MS = 1500;       // дольше рисунков не ждём
  const CLOSE_MS = 400;       // после конца прозрачный слой ещё ловит касания, и каждое продлевает его: частые тапы не станут ходом
  const CLOSE_MAX = 3000;

  // ---------- сценки ----------

  const WALK = { count: 4, fps: 7 };
  const walk = (from, to, ground) => ({ art: 'big_@_walk_#', ...WALK, x: from, y: ground, show: to });
  const STORM = [{ fx: 'rain', power: 1 }, { fx: 'splashes', y: [335, 430] }];
  const CUB = 0.84;           // дракошка меньше героя
  const NIGHT = ['#0a1630', 0.3];
  const GLOOM = ['#0c1420', 0.22];

  const SCENES = {
    intro: {
      back: 'scene_gate_night', loop: 'rain', outside: true,
      frames: [
        { id: 'road', time: 3.6, look: { x: [[0, -9], [3.6, 0]], y: 232 }, flashes: [1.7],
          sounds: [[0.3, 'step', 0.8], [0.9, 'step', 0.8], [1.5, 'step', 0.8], [2.1, 'step', 0.8], [2.15, 'thunder', 0.8], [2.7, 'step', 0.8]],
          layers: [{ ...walk([[0, -42], [3, 88]], [0, 3], [[0, 362], [3, 366]]), tint: NIGHT }, { art: 'big_@', x: 88, y: 366, show: [3, 99], tint: NIGHT }, ...STORM] },
        { id: 'sneeze', time: 3.4, look: { x: [[0, 0], [3.4, 6]], y: 232 }, still: [2.1],
          sounds: [[0.7, 'sneeze_1', 1]],
          lines: [[1.6, 'hero', 'Кто там?']],
          layers: [{ fx: 'ring', x: 204, y: 288, at: 0.8, life: 2.4 }, { fx: 'word', text: 'апчхи!', x: 204, y: 262, at: 0.75, life: 1.3 },
            { art: 'big_@', x: [[0, 88], [0.9, 88], [1.1, 83]], y: 366, tint: NIGHT }, ...STORM] },
        { id: 'again', time: 3.8, look: { x: 6, y: 232 }, flashes: [0.5], still: [2.2],
          sounds: [[1.3, 'thunder', 0.35], [1.1, 'sneeze_2', 0.75]],
          lines: [[1.8, 'hero', 'Для чудовища слишком жалобно']],
          layers: [{ fx: 'ring', x: 204, y: 292, at: 1.2, life: 2, size: 0.6 }, { fx: 'word', text: 'пчхи', x: 204, y: 270, at: 1.15, life: 1.1 },
            { art: 'big_@', x: 83, y: 366, tint: NIGHT }, ...STORM] },
        { id: 'enter', time: 4, look: { x: [[0, 6], [2, 9]], y: 232 }, title: [2.5, 'Этаж 1'], still: [3.4], shakes: [2.3],
          sounds: [[0.2, 'step', 0.8], [0.8, 'step', 0.7], [1.4, 'step', 0.6], [2.2, 'door', 1], [2.32, 'collide', 0.7]],
          mute: 2.3,
          layers: [{ ...walk([[0, 83], [1.7, 200]], [0, 2.1], [[0, 366], [1.1, 345], [1.7, 330]]), size: [[0.5, 1], [1.8, 0.88]], tint: ['#04060b', [[0, 0.3], [1, 0.4], [1.9, 1]]] },
            ...STORM, { fx: 'shade', color: '#000', power: [[1.6, 0], [2.3, 1]] }] },
      ],
    },
    medicine: {
      back: 'scene_cell', mirror: true,
      frames: [
        { id: 'found', time: 4.2, look: { x: [[0, 9], [2.4, 0]], y: 240 }, still: [3.6],
          sounds: [[0.2, 'step'], [0.7, 'step'], [1.2, 'step'], [0.5, 'sneeze_2', 0.4], [1.7, 'step'], [2.4, 'push', 0.5]],
          lines: [[2.7, 'hero', 'Так это ты чихал']],
          layers: [{ art: 'big_dragon_sick', size: CUB, x: 200, y: [[0, 354], [0.5, 354], [0.6, 351], [0.8, 354], [2, 354], [2.1, 352], [2.3, 354]], tint: GLOOM },
            { fx: 'puffs', x: 164, y: 338, at: 0.55, life: 1.8, n: 6, dx: -14, dy: -26 }, { fx: 'puffs', x: 164, y: 338, at: 2.05, life: 1.6, n: 4, dx: -10, dy: -24 },
            { ...walk([[0, -30], [2, 94]], [0, 2.1], 376), tint: GLOOM }, { art: '@_kneel', x: 98, y: 376, show: [2.1, 99], tint: GLOOM }, { fx: 'dust' }] },
        { id: 'drink', time: 3.2, look: { x: 0, y: 240 }, still: [2.4],
          sounds: [[0.5, 'potion', 1]],
          lines: [[1.4, 'dragon', 'Горько…']],
          layers: [{ art: 'big_dragon_sick', size: CUB, x: 200, y: 354, show: [0, 0.6], tint: GLOOM },
            { art: 'dragon_drink', size: CUB, x: 200, y: 356, show: [0.6, 99], shiver: [1.4, 2.2], tint: GLOOM },
            { art: '@_kneel', x: 98, y: 376, show: [0, 0.6], tint: GLOOM }, { art: 'big_@', x: 88, y: 376, show: [0.6, 99], tint: GLOOM }, { fx: 'dust' }] },
        { id: 'fire', time: 5.6, look: { x: [[2.6, 0], [3.4, -9]], y: 240 }, still: [4.9],
          sounds: [[0.9, 'miss', 0.5], [2, 'magic', 0.5], [3.1, 'fire', 0.7], [3.8, 'fire', 1]],
          lines: [[4, 'dragon', 'Получилось!']],
          layers: [{ fx: 'shade', color: '#ff8a3c', power: [[3.6, 0], [4.4, 0.13]] },
            { fx: 'flame', x: 46, y: 298, size: [[3.7, 0], [4, 1.3], [4.4, 1]], w: 18, h: 38 },
            { art: 'dragon_drink', size: CUB, x: 200, y: 356, show: [0, 0.7], tint: GLOOM },
            { art: 'dragon_spark', size: CUB, foot: 109, x: 200, y: 356, show: [0.7, 2.9], tint: ['#0c1420', [[0.7, 0.22], [2, 0.1]]] },
            { art: 'dragon_fire', size: CUB, x: 200, y: 356, show: [2.9, 4.2] }, { art: 'big_dragon', size: CUB, x: 200, y: [[4.2, 356], [4.35, 348], [4.5, 356], [4.65, 351], [4.8, 356]], show: [4.2, 99] },
            { fx: 'puffs', x: 164, y: 306, at: 0.95, life: 1.6, n: 10, dx: -16, dy: -24 }, { fx: 'sparks', x: 164, y: 308, at: 1.95, life: 0.9, n: 14, dx: -30, dy: -26 },
            { fx: 'glow', x: 160, y: 310, r: [[1.95, 0], [2.05, 52], [2.7, 0], [3, 0], [3.1, 60], [4, 50], [4.3, 0]], color: '255,150,60', power: 0.5 },
            { art: 'big_@', x: 88, y: 376, tint: ['#0c1420', [[3.6, 0.22], [4.2, 0.02]]] },
            { fx: 'comet', from: [156, 310], to: [48, 296], rise: 50, at: 3.2, life: 0.6 },
            { fx: 'glow', x: 46, y: 288, r: [[3.7, 0], [4.1, 170], [4.5, 150]], color: '255,140,50', power: 0.42 }, { fx: 'dust' }] },
        { id: 'microbe', time: 4.8, look: { x: [[0, -9], [0.8, 8]], y: 240 }, still: [3, 4.1],
          sounds: [[0.5, 'slime', 1], [1.7, 'growl', 0.9], [3.2, 'step', 1]],
          lines: [[2, 'dragon', 'Ой. Это из меня?'], [3.4, 'hero', 'Держись за мной']],
          layers: [{ fx: 'shade', color: '#ff8a3c', power: [[0, 0.13], [1.2, 0.03]] }, { fx: 'flame', x: 46, y: 298, size: [[0, 1], [0.6, 0.6], [0.9, 0.8], [1.5, 0.45]], w: 18, h: 38 },
            { fx: 'glow', x: 206, y: 280, r: [[0.4, 0], [1.8, 95]], color: '110,220,60', power: 0.4 },
            { art: 'big_microbe', x: 212, y: [[0.4, 372], [1.8, 304]], size: [[0.4, 0.2], [1.8, 1]], alpha: [[0.4, 0], [0.8, 1]], tint: ['#3a1f55', [[1.8, 0.94], [2.2, 0.08]]], noShadow: true, bob: 2 },
            { fx: 'puffs', x: 206, y: 340, at: 0.4, life: 1.9, n: 9, dx: 0, dy: -60, spread: 50, color: '#6b3f94' }, { fx: 'puffs', x: 214, y: 334, at: 0.55, life: 1.8, n: 9, dx: 0, dy: -54, spread: 60, color: '#7fd04a' },
            { art: 'big_dragon', size: CUB, x: 200, y: 358, shiver: [2, 3.2] },
            { art: 'big_@', x: [[3.2, 88], [3.6, 112]], y: 378 },
            { fx: 'glow', x: 46, y: 288, r: [[0, 150], [0.6, 100], [0.9, 125], [1.5, 80]], color: '255,140,50', power: 0.4 },
            { fx: 'shade', color: '#000', power: [[4.4, 0], [4.8, 1]] }] },
      ],
    },
    flight: {
      back: 'scene_gate_dawn', outside: true,
      frames: [
        { id: 'outside', time: 3.3, look: { x: [[0, 9], [3, 0]], y: 232 }, still: [2.8],
          sounds: [[0.3, 'step', 0.6], [0.8, 'step', 0.7], [1.3, 'step', 0.8], [1.9, 'step', 0.8]],
          lines: [[1.9, 'dragon', 'Светло…']],
          layers: [{ fx: 'mist', y: 300, color: '#f3dfe0', alpha: 0.1 },
            { art: 'dragon_walk', flip: true, x: [[0.7, 204], [2.2, 158]], y: [[0.7, 328], [1.3, 346], [2.2, 370]], size: [[0.7, 0.72], [2, CUB]], show: [0.7, 99], hop: [0.7, 2.2], tint: ['#04060b', [[0.7, 1], [1.4, 0]]] },
            { ...walk([[0, 200], [1.8, 74]], [0, 1.8], [[0, 328], [0.6, 344], [1.8, 372]]), flip: true, size: [[0, 0.88], [1.2, 1]], tint: ['#04060b', [[0, 1], [0.8, 0]]] },
            { art: 'big_@', x: 74, y: 372, show: [1.8, 99] }, { fx: 'mist', y: 420, color: '#f3dfe0', alpha: 0.16, depth: 1.6 }] },
        { id: 'takeoff', time: 6.8, look: { x: [[2.6, 0], [3, 4]], y: [[5.2, 232], [6.8, 180]] }, still: [0.9, 2.2, 5.9], shakes: [4.4],
          sounds: [[2.7, 'push', 0.6], [3.1, 'swing', 0.6], [3.4, 'swing', 0.6], [3.7, 'swing', 0.6], [4.35, 'collide', 0.7], [5.1, 'swing', 0.8], [5.4, 'swing', 0.8], [5.7, 'swing', 0.8], [5.8, 'magic', 0.7]],
          lines: [[0, 'dragon', 'Садись, я довезу'], [1.4, 'hero', 'Ты уверен?'], [2.7, null, '']],
          layers: [{ fx: 'mist', y: 300, color: '#f3dfe0', alpha: 0.1 },
            { art: 'big_dragon', size: CUB, x: 158, y: 370, show: [0, 2.7] }, { art: 'big_@', x: [[2, 74], [2.7, 112]], y: 372, show: [0, 2.7] },
            { art: 'fly_%_#', count: 2, phase: [[2.7, 2], [3.1, 2], [4.2, 10], [5, 10], [6.8, 22]], flip: true, show: [2.7, 99],
              x: [[4.9, 142], [6.8, 60]], y: [[2.7, 372], [2.9, 380], [3.05, 380], [3.3, 358], [3.9, 344], [4.15, 346], [4.4, 382], [4.6, 378], [4.95, 380], [5.2, 354], [6.8, 130]] },
            { fx: 'puffs', x: 142, y: 374, at: 4.38, life: 0.9, n: 10, dx: 0, dy: -8, spread: 80, color: '#b7a08c' }, { fx: 'puffs', x: 140, y: 374, at: 5.1, life: 0.8, n: 8, dx: 0, dy: -10, spread: 70, color: '#b7a08c' },
            { fx: 'mist', y: 420, color: '#f3dfe0', alpha: 0.16, depth: 1.6 }] },
        { id: 'sky', back: 'scene_sky', time: 4.2, look: { x: [[0, 6], [4.2, -6]], y: [[0, 190], [4.2, 220]] }, still: [2.4],
          sounds: [[0.2, 'swing', 0.5], [0.8, 'swing', 0.5], [1.4, 'fire', 1], [2.6, 'swing', 0.5]],
          lines: [[1.9, 'dragon', 'Видел? Настоящий!']],
          layers: [{ fx: 'clouds', speed: 14, alpha: 0.6, y: 170, size: 1 },
            { fx: 'glow', x: 58, y: 222, r: [[1.3, 0], [1.6, 165], [2.4, 145], [2.9, 0]], color: '255,180,80', power: 0.75 },
            { art: 'fly_%_#', count: 2, fps: 4, flip: true, noShadow: true, x: [[0, 200], [1.2, 164]], y: [[0, 300], [1.2, 270]], bob: 4 },
            { fx: 'breath', x: 94, y: 223, dx: -72, at: 1.35, till: 2.6 },
            { fx: 'clouds', speed: 60, alpha: 0.92, y: 360, size: 2 }] },
        { id: 'away', back: 'scene_sky', time: 3.6, look: { x: 0, y: [[0, 220], [1.6, 340]] }, still: [1.9],
          sounds: [[0.3, 'swing', 0.3], [0.9, 'swing', 0.15]],
          layers: [{ fx: 'glow', x: 135, y: 420, r: [[0, 60], [2.5, 130]], color: '255,220,150', power: 0.4 },
            { fx: 'glow', x: 96, y: 460, r: 40, color: '255,150,70', power: 0.75 }, { art: 'far_camp', x: 96, y: 472, noShadow: true },
            { art: 'fly_%_#', count: 2, fps: 5, flip: true, noShadow: true, x: [[0, 164], [2.8, 135]], y: [[0, 290], [2.8, 420]], size: [[0, 0.7], [2.8, 0.07]] },
            { fx: 'clouds', speed: 20, alpha: 0.55, y: 330, size: 1 }, { fx: 'shade', color: '#000', power: [[3.1, 0], [3.6, 1]] }] },
      ],
    },
  };
  for (const id of Final.ALL) SCENES[id] = Final.build(id); // обычный состав; настоящий соберёт sceneOf
  const ORDER = Object.keys(SCENES);
  const sceneOf = (id, cast) => (cast && Final.has(id) ? Final.build(id, cast) : SCENES[id]);

  // ---------- время: чистые функции ----------

  /* Значение дорожки в миг t. */
  function track(keys, t) {
    if (!Array.isArray(keys)) return keys;
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [a, from] = keys[i - 1];
      const [b, to] = keys[i];
      if (t < b) return from + (to - from) * (t - a) / (b - a);
    }
    return keys[keys.length - 1][1];
  }

  /* Шаги — то, что листает касание: начало кадра и каждая реплика. still — миг, который стоит на экране без анимации. */
  const plans = new WeakMap();
  function plan(scene) {
    if (plans.has(scene)) return plans.get(scene);
    const steps = [];
    let start = 0;
    scene.frames.forEach((frame, index) => {
      const lines = frame.lines || [];
      const freeze = (i, from, till) => (frame.still && frame.still[i] !== undefined ? frame.still[i] : from + (till - from) * 0.7);
      if (!lines.length || lines[0][0] > 0) steps.push({ start, frame: index, line: null, still: freeze(0, 0, lines.length ? lines[0][0] : frame.time), wordless: lines.length > 0 });
      lines.forEach(([at, who, text], i) => steps.push({ start: start + at, frame: index, line: who ? { who, text } : null, still: freeze(i, at, i + 1 < lines.length ? lines[i + 1][0] : frame.time) }));
      start += frame.time;
    });
    const starts = [];
    let sum = 0;
    for (const f of scene.frames) { starts.push(sum); sum += f.time; }
    const made = { steps, starts, total: sum };
    plans.set(scene, made);
    return made;
  }
  const duration = (scene) => plan(scene).total;

  /* Что на экране в миг t: { done, index, frame, local, line, title, step }. still — застывший кадр: реплика видна сразу. */
  function at(scene, t, still = false) {
    const { steps, starts, total } = plan(scene);
    if (t >= total) return { done: true };
    let i = 0;
    while (i + 1 < steps.length && steps[i + 1].start <= t + 1e-9) i++;
    if (still && steps[i].wordless) i++; // немого начала у кадра с репликой нет
    const step = steps[i];
    const frame = scene.frames[step.frame];
    const local = still ? step.still : t - starts[step.frame];
    return { done: false, index: step.frame, frame, local, clock: starts[step.frame] + local, line: step.line, title: frame.title && local >= frame.title[0] ? frame.title[1] : '', step: i };
  }

  /* Куда ведёт касание: начало следующего шага, после последнего — конец. */
  function next(scene, t, still = false) {
    const { steps, total } = plan(scene);
    const now = at(scene, t, still);
    if (now.done || now.step + 1 >= steps.length) return total;
    return steps[now.step + 1].start;
  }

  /* События (звуки, вспышки, тряска), случившиеся в промежутке [from, to). */
  function events(scene, from, to) {
    const { starts } = plan(scene);
    const out = [];
    scene.frames.forEach((f, i) => {
      const add = (kind, when, more) => { const time = starts[i] + when; if (time >= from && time < to) out.push({ kind, time, ...more }); };
      for (const [when, name, volume = 1] of f.sounds || []) add('sound', when, { name, volume });
      for (const when of f.flashes || []) add('flash', when);
      for (const when of f.shakes || []) add('shake', when);
      if (f.mute !== undefined) add('mute', f.mute);
    });
    return out.sort((a, b) => a.time - b.time);
  }

  const nameOf = (pattern, kind, n = 1) => pattern.replace('@', kind === 'bow' ? 'hero_bow' : 'hero').replace('%', kind === 'bow' ? 'bow' : 'sword').replace('#', n);
  function artAt(layer, kind, t) {
    if (!layer.art.includes('#')) return nameOf(layer.art, kind);
    const n = layer.phase ? track(layer.phase, t) : t * layer.fps;
    return nameOf(layer.art, kind, 1 + (((Math.floor(n + 1e-9) % layer.count) + layer.count) % layer.count));
  }
  /* Все рисунки и звуки сценки: для загрузки и проверок. */
  function artsOf(scene, kind) {
    const files = (name) => !scene.world || /^scene_/.test(name); // фон сценок лагеря — снимок карты, не файл
    const names = new Set([...(files(scene.back) ? [scene.back] : []), ...(scene.needs || [])]);
    for (const f of scene.frames) {
      if (f.back && files(f.back)) names.add(f.back);
      for (const l of f.layers) if (l.art) for (let n = 1; n <= (l.count || 1); n++) names.add(nameOf(l.art, kind, n));
    }
    return [...names];
  }
  const soundsOf = (scene) => [...new Set([...(scene.loop ? [scene.loop] : []), ...scene.frames.flatMap((f) => (f.sounds || []).map(([, name]) => name))])];

  /* Холст в точках фона: фон покрывает сцену без растяжения и с запасом на сдвиг. */
  function fit(width, height, world = WORLD) {
    const k = Math.min((world.w - 18) / width, (world.h - 8) / height);
    return { w: Math.max(1, Math.round(width * k)), h: Math.max(1, Math.round(height * k)) };
  }
  /* Левый верхний угол вида: сдвиг look не выводит за край фона. */
  function camera(look, t, w, h, world = WORLD) {
    const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
    return { x: clamp((world.w - w) / 2 + track(look.x, t), world.w - w), y: clamp(track(look.y, t) - h / 2, world.h - h) };
  }

  const pure = { SCENES, ORDER, sceneOf, WORLD, FLASH_GAP, track, plan, duration, at, next, events, artAt, artsOf, soundsOf, fit, camera };
  if (!page) return pure;

  // ---------- рисунки ----------

  /* Чем заменить рисунок, который не загрузился: [имя из игры, увеличение]. */
  const SPARE = (name) => (/^fly_/.test(name) ? ['dragon', 2] : /_kneel$|^big_hero/.test(name) ? [/bow/.test(name) ? 'hero_bow' : 'hero', 2] : /drink/.test(name) ? ['dragon_sick', 2]
    : /^dragon_/.test(name) ? ['dragon', 2] : name === 'far_camp' ? ['campfire', 1] : /^big_/.test(name) ? [name.slice(4), 2] : null);
  const images = {};  // имя → { img, state: 'wait' | 'ready' | 'none', done }
  function image(name) {
    if (images[name]) return images[name];
    const it = images[name] = { img: new Image(), state: 'wait', foot: 0 };
    it.done = new Promise((resolve) => {
      it.img.onload = () => { it.state = 'ready'; resolve(); };
      it.img.onerror = () => { it.state = 'none'; resolve(); };
    });
    it.img.src = 'assets/textures/' + name + '.png';
    return it;
  }
  const load = (scene, kind) => fetch(artsOf(scene, kind));
  function fetch(names) {
    return Promise.all(names.map((name) => image(name).done.then(() => { // замену берём, только если понадобилась
      const spare = images[name].state === 'none' && SPARE(name);
      return spare ? image(spare[0]).done : null;
    })));
  }
  function preload(kinds = ['sword', 'bow']) { for (const id of ORDER) for (const kind of kinds) load(SCENES[id], kind); }

  function pick(name) {
    if (image(name).state === 'ready') return { img: images[name].img, scale: 1, key: name };
    const spare = SPARE(name);
    if (spare && image(spare[0]).state === 'ready') return { img: images[spare[0]].img, scale: spare[1], key: spare[0] };
    return null;
  }
  const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  /* Где у рисунка ноги: нижняя непрозрачная строка. */
  const feet = {};
  const wide = (img) => img.naturalWidth || img.width;
  const high = (img) => img.naturalHeight || img.height;
  function footOf(img, key) {
    if (feet[key]) return feet[key];
    let foot = high(img) * 0.92;
    try {
      const c = sheet(wide(img), high(img));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const { data } = g.getImageData(0, 0, c.width, c.height);
      for (let i = data.length - 1; i > 0; i -= 4) if (data[i] > 128) { foot = Math.floor(i / 4 / c.width) + 1; break; }
    } catch { /* с диска читать точки нельзя: хватит обычной высоты */ }
    return (feet[key] = foot);
  }

  // ---------- эффекты ----------

  const rnd = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
  const puffs = new Map();
  /* Клуб дыма или облака: круг из точек с редеющим краем. */
  function puff(g, x, y, r, color, alpha) {
    r = Math.round(r);
    if (r < 1 || alpha <= 0.01) return;
    const key = r + color;
    if (!puffs.has(key)) {
      const c = sheet(r * 2 + 1, r * 2 + 1);
      const p = c.getContext('2d');
      p.fillStyle = color;
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
          const d = Math.hypot(i, j) / (r + 0.3);
          if (d > 1 || (d > 0.82 && (i + j) & 1)) continue;
          p.globalAlpha = d > 0.6 ? 0.55 : 0.9;
          p.fillRect(i + r, j + r, 1, 1);
        }
      }
      puffs.set(key, c);
    }
    g.globalAlpha = Math.min(1, alpha);
    g.drawImage(puffs.get(key), Math.round(x) - r, Math.round(y) - r);
    g.globalAlpha = 1;
  }
  /* Сплошная дымка: клубы сливаются на отдельном листе, прозрачность общая — круги не просвечивают друг сквозь друга. */
  const veil = sheet(1, 1);
  function haze(g, v, alpha, draw) {
    if (alpha <= 0.01) return;
    if (veil.width !== v.w || veil.height !== v.h) { veil.width = v.w; veil.height = v.h; }
    const c = veil.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, v.w, v.h);
    c.translate(-v.x, -v.y);
    draw(c);
    g.globalAlpha = alpha;
    g.drawImage(veil, v.x, v.y);
    g.globalAlpha = 1;
  }
  function oval(c, x, y, rx, ry, color) {
    c.fillStyle = color;
    for (let j = -Math.round(ry); j <= ry; j++) {
      const w = Math.round(rx * Math.sqrt(Math.max(0, 1 - (j / (ry + 0.5)) ** 2)));
      if (w > 0) c.fillRect(Math.round(x) - w, Math.round(y) + j, w * 2, 1);
    }
  }
  const part = (l, t) => (t - l.at) / l.life; // доля жизни разового эффекта

  /* (g, слой, t кадра, T сценки, вид { x, y, w, h }) */
  const FX = {
    rain(g, l, t, T, v) {
      for (let i = 0; i < 90; i++) {
        const near = i % 3 === 0;
        const len = near ? 13 : 8;
        const y = ((rnd(i) + T * (near ? 1.5 : 1.05)) % 1) * (v.h + 30) - 15;
        const x = (((rnd(i + 200) * (v.w + 160) - y * 0.36 - v.x * (near ? 1.5 : 0.7)) % (v.w + 20)) + v.w + 20) % (v.w + 20) - 10;
        g.fillStyle = near ? 'rgba(190,214,240,.42)' : 'rgba(150,180,215,.26)';
        for (let k = 0; k < len; k += 3) g.fillRect(v.x + Math.round(x - k * 0.36), v.y + Math.round(y + k), 1, 3);
      }
    },
    splashes(g, l, t, T) {
      g.fillStyle = 'rgba(180,208,236,.5)';
      for (let i = 0; i < 16; i++) {
        const beat = T * 2.4 + rnd(i);
        const p = beat % 1;
        const n = i * 31 + Math.floor(beat);
        if (p > 0.45) continue;
        const [x, y, w] = [Math.round(rnd(n) * WORLD.w), Math.round(l.y[0] + rnd(n + 7) * (l.y[1] - l.y[0])), 1 + Math.round(p * 6)];
        g.fillRect(x - w, y - Math.round(p * 4), 1, 1); g.fillRect(x + w, y - Math.round(p * 4), 1, 1); g.fillRect(x, y, 1, 1);
      }
    },
    mist(g, l, t, T, v) {
      const shift = -v.x * ((l.depth || 1) - 1);
      for (const [grow, alpha] of [[1.25, 0.5], [0.8, 0.6]]) { // широкий край и плотная середина
        haze(g, v, l.alpha * alpha, (c) => {
          for (let i = 0; i < 7; i++) oval(c, ((rnd(i) * 420 + T * (4 + 5 * rnd(i + 5))) % 420) - 75 + shift, l.y + (rnd(i + 9) - 0.5) * 22, (44 + 34 * rnd(i + 3)) * grow, (5 + 5 * rnd(i + 1)) * grow, l.color);
        });
      }
    },
    clouds(g, l, t, T, v) {
      haze(g, v, l.alpha, (c) => {
        for (let i = 0; i < 4; i++) {
          const x = (((i + 0.6 * rnd(i + l.y)) * 130 + T * l.speed) % 520) - 125;
          const y = l.y + (rnd(i + 20) - 0.5) * 60;
          const s = l.size * (0.8 + 0.5 * rnd(i + 3));
          for (const [dx, dy, r] of [[-20, 0, 8], [-9, -5, 11], [5, -8, 13], [18, -2, 9]]) oval(c, x + dx * s, y + dy * s, r * s, r * s, '#b9a5ad');
          for (const [dx, dy, r] of [[-16, 3, 8], [-3, 0, 10], [12, 2, 9]]) oval(c, x + dx * s, y + dy * s, r * s * 1.3, r * s * 0.8, '#e2b3a4');
          oval(c, x, y + 8 * s, 40 * s, 3 * s, '#f0c4a8');
        }
      });
    },
    ring(g, l, t, T, v) {
      const p = part(l, t);
      if (p < 0 || p > 1) return;
      const s = l.size || 1;
      const r = (5 + 17 * Math.sqrt(p)) * s;
      haze(g, v, 0.8 * (1 - p * p), (c) => {
        for (const [grow, color] of [[1, '#8d979f'], [0.55, '#dfe5ea']]) {
          for (let i = 0; i < 20; i++) oval(c, l.x - 8 * p + Math.cos(i / 20 * 6.283) * r, l.y - 34 * p + Math.sin(i / 20 * 6.283) * r * 0.5, (3 * s + 2 * p) * grow, (3 * s + 1.6 * p) * grow, color);
        }
      });
    },
    puffs(g, l, t) {
      for (let i = 0; i < l.n; i++) {
        const p = (t - l.at - i * 0.05) / l.life;
        if (p < 0 || p > 1) continue;
        const side = (rnd(i + 3) - 0.5) * (l.spread || 10);
        puff(g, l.x + side * (0.5 + p) + l.dx * p, l.y + l.dy * p * (0.6 + 0.8 * rnd(i)), 2 + 5 * p + 2 * rnd(i + 8), l.color || '#c3c7cb', 0.7 * (1 - p));
      }
    },
    sparks(g, l, t) {
      const p = part(l, t);
      if (p < 0 || p > 1) return;
      for (let i = 0; i < l.n; i++) {
        g.fillStyle = p < 0.4 ? '#fff2ae' : p < 0.7 ? '#ffb13d' : '#d65a1e';
        g.fillRect(Math.round(l.x + l.dx * p * (0.3 + rnd(i)) + (rnd(i + 4) - 0.5) * 8), Math.round(l.y + l.dy * p * rnd(i + 2) * 1.6 + 26 * p * p), 2, 2);
      }
    },
    comet(g, l, t) {
      for (let i = 0; i < 10; i++) {
        const p = part(l, t - i * 0.022);
        if (p < 0 || p > 1) continue;
        const [x, y] = [l.from[0] + (l.to[0] - l.from[0]) * p, l.from[1] + (l.to[1] - l.from[1]) * p - Math.sin(p * Math.PI) * l.rise];
        g.fillStyle = i < 3 ? '#fff2ae' : i < 6 ? '#ffb13d' : '#d65a1e';
        const s = i < 3 ? 4 : i < 6 ? 3 : 2;
        g.fillRect(Math.round(x - s / 2), Math.round(y - s / 2), s, s);
      }
    },
    flame(g, l, t, T) {
      const size = track(l.size, t);
      if (size <= 0.02) return;
      for (const [part, color] of [[1, '#d6471a'], [0.74, '#ff9426'], [0.46, '#ffe27a']]) {
        g.fillStyle = color;
        const w = Math.round(l.w * part);
        for (let i = -w; i <= w; i += 2) {
          const lick = 0.62 + 0.38 * Math.sin(i * 0.9 + Math.floor(T * 11) * 1.7) * Math.sin(i * 0.37 + T * 6);
          const h = Math.round(l.h * part * size * (1 - (i / (w + 1)) ** 2) * lick);
          if (h > 0) g.fillRect(Math.round(l.x) + i, l.y - h, 2, h);
        }
      }
    },
    /* Выдох огня: клубы от пасти, растут и желтеют к началу. */
    breath(g, l, t, T) {
      if (t < l.at || t > l.till + 0.4) return;
      const born = Math.min(1, (t - l.at) / 0.3);
      const fade = Math.min(1, Math.max(0, (l.till + 0.4 - t) / 0.4));
      for (let i = 13; i >= 0; i--) {
        const p = (i / 14 + T * 1.6) % 1;
        if (p > born) continue;
        puff(g, l.x + l.dx * p, l.y + (l.dy || 0) * p + Math.sin(i * 2.4 + T * 9) * 13 * p - 6 * p, (3 + 21 * p) * fade * (l.size || 1), p < 0.3 ? '#fff0a8' : p < 0.65 ? '#ffb038' : '#e8601f', 0.95 * (1 - p * 0.5));
      }
    },
    glow(g, l, t, T) {
      const r = track(l.r, t) * (1 + 0.03 * Math.sin(T * 13));
      const power = track(l.power, t);
      if (r < 1 || power <= 0) return;
      const paint = g.createRadialGradient(l.x, l.y, 0, l.x, l.y, r);
      paint.addColorStop(0, `rgba(${l.color},${power})`);
      paint.addColorStop(0.45, `rgba(${l.color},${power * 0.4})`);
      paint.addColorStop(1, `rgba(${l.color},0)`);
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = paint;
      g.fillRect(l.x - r, l.y - r, r * 2, r * 2);
      g.globalCompositeOperation = 'source-over';
    },
    shade(g, l, t, T, v) {
      const power = track(l.power, t);
      if (power <= 0) return;
      g.globalAlpha = power;
      g.fillStyle = l.color;
      g.fillRect(v.x, v.y, v.w, v.h);
      g.globalAlpha = 1;
    },
    dust(g, l, t, T) {
      g.fillStyle = 'rgba(214,220,214,.28)';
      for (let i = 0; i < 14; i++) g.fillRect(Math.round(70 + rnd(i) * 130 + Math.sin(T * 0.5 + i) * 6), Math.round(40 + ((rnd(i + 6) * 290 + T * 5) % 290)), 1, 1);
    },
    word(g, l, t) {
      const p = part(l, t);
      if (p < 0 || p > 1) return;
      g.globalAlpha = p < 0.7 ? 1 : (1 - p) / 0.3;
      g.font = 'italic 700 13px "Segoe UI", Roboto, sans-serif';
      g.textAlign = 'center';
      g.lineJoin = 'round';
      g.lineWidth = 3;
      g.strokeStyle = '#0b1220';
      g.fillStyle = '#e6eef6';
      const y = Math.round(l.y - 12 * p);
      g.strokeText(l.text, l.x, y);
      g.fillText(l.text, l.x, y);
      g.globalAlpha = 1;
    },
  };

  const toned = sheet(1, 1);
  /* Рисунок с подмешанным цветом: темнота проёма, силуэт. */
  function tinted(img, color, power) {
    toned.width = wide(img);
    toned.height = high(img);
    const g = toned.getContext('2d');
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.globalAlpha = Math.min(1, power);
    g.fillStyle = color;
    g.fillRect(0, 0, toned.width, toned.height);
    return toned;
  }

  /* Свой рисунок сценки финала: из кода или с карты; мелкий растёт до 64 точек. */
  function ownPick(name, stage) {
    const img = stage && stage.sprite(name, pick);
    return img ? { img, scale: wide(img) < 33 && name !== 'mug' ? 64 / wide(img) : 1, key: 'own:' + name + wide(img) } : null;
  }
  /* Глаза героя на рисунке: [левый, правый, строка, сторона] в долях ширины. */
  const EYES = (big) => (big ? [60, 67, 32, 3] : [31, 35, 17, 1]);

  function actor(g, l, t, T, kind, stage) {
    const found = l.own ? ownPick(l.own, stage) : pick(artAt(l, kind, t));
    if (!found) return;
    const { img } = found;
    const base = l.art && l.art.includes('#') ? pick(nameOf(l.art, kind, 1)) || found : found; // походка не пляшет: ноги считаем по первому кадру
    const size = track(l.size === undefined ? 1 : l.size, t) * found.scale;
    const foot = (l.foot && found.scale === 1 ? l.foot : footOf(base.img, base.key)) * size;
    let [x, y] = [track(l.x, t), track(l.y, t)];
    const ground = y;
    if (l.bob) y += Math.sin(T * 3) * l.bob;
    if (l.hop && t > l.hop[0] && t < l.hop[1]) y -= Math.abs(Math.sin((t - l.hop[0]) * 9)) * 3;
    if (l.shiver && t > l.shiver[0] && t < l.shiver[1]) x += Math.sin(T * 40) > 0 ? 1 : 0;
    const [w, h] = [wide(img) * size, high(img) * size];
    const scaled = !!stage; // у сценок финала фигуры мельче: тень по ширине рисунка
    const alpha = l.alpha === undefined ? 1 : track(l.alpha, t);
    if (alpha <= 0) return;
    if (!l.noShadow) { // тень остаётся на земле, в прыжке бледнеет
      const flies = !!l.art && l.art.startsWith('fly');
      const lift = flies ? Math.max(0, 376 - ground) : 0;
      g.fillStyle = `rgba(0,0,0,${0.34 * alpha / (1 + lift / 14)})`;
      const r = Math.round((flies ? 46 : scaled ? w * 0.3 : 30) * (scaled ? 1 : size / found.scale));
      for (const [k, dy] of [[0.72, -2], [0.92, -1], [1, 0], [0.92, 1], [0.72, 2]]) g.fillRect(Math.round(x - r * k), Math.round(ground + lift - 2 + dy), Math.round(r * 2 * k), 1);
    }
    const mix = l.tint ? track(l.tint[1], t) : 0;
    g.globalAlpha = alpha;
    g.save();
    g.translate(Math.round(x), Math.round(y - foot));
    if (l.flip) g.scale(-1, 1);
    if (l.turn) g.scale(Math.cos((1 - track(l.turn, t)) * Math.PI / 2) || 0.01, 1);
    if (l.tilt) { g.translate(0, foot); g.rotate(track(l.tilt, t)); g.translate(0, -foot); }
    const put = (pic) => g.drawImage(pic, Math.round(-w / 2), 0, Math.round(w), Math.round(h));
    const gloom = l.dark === undefined ? 0 : track(l.dark, t);
    const twin = gloom > 0 && l.twin && stage ? stage.sprite(l.twin, pick) : null; // у Тёмного свои рисунки: герой виден, только когда тьма сходит
    if (!twin || gloom < 1) put(mix > 0.01 ? tinted(img, l.tint[0], mix) : img);
    if (gloom > 0) { g.globalAlpha = alpha * gloom; put(twin || page.FinalArt.dark(img)); }
    const stare = l.glare ? track(l.glare[1], t) : 0;
    if (stare > 0) {
      const [a, b, row, side] = EYES(wide(img) > 64);
      g.fillStyle = l.glare[0];
      for (const at of [a, b]) {
        g.globalAlpha = alpha * stare * 0.35;
        g.fillRect((at - 1) * size - w / 2, (row - 1) * size, (side + 2) * size, (side > 1 ? 4 : 3) * size);
        g.globalAlpha = alpha * stare;
        g.fillRect(at * size - w / 2, row * size, side * size, (side > 1 ? 2 : 1) * size);
      }
    }
    g.restore();
    g.globalAlpha = 1;
  }

  function paint(g, scene, now, kind, extra) {
    const { frame, local, clock } = now;
    const { width: w, height: h } = g.canvas;
    const { stage } = extra;
    const world = scene.world || WORLD;
    const cam = camera(frame.look, local, w, h, world);
    const v = { ...cam, w, h };
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#0b0c12';
    g.fillRect(0, 0, w, h);
    g.translate(-cam.x, -cam.y + (extra.shake || 0));
    const place = frame.back || scene.back;
    const shot = stage && stage.back(place);
    const back = shot ? { img: shot } : scene.world && !/^scene_/.test(place) ? null : pick(place);
    if (back) {
      g.save();
      if (scene.mirror) { g.translate(WORLD.w, 0); g.scale(-1, 1); }
      g.drawImage(back.img, 0, 0, world.w, world.h);
      g.restore();
    } else plainBack(g, place, world);
    for (const l of frame.layers) {
      if (l.show && (local < l.show[0] || local >= l.show[1])) continue;
      if (l.fx) (FX[l.fx] || Final.fx[l.fx])(g, l, local, clock, v, track); else actor(g, l, local, clock, kind, stage);
    }
    if (extra.flash > 0) {
      g.fillStyle = `rgba(190,210,255,${extra.flash})`;
      g.fillRect(cam.x, cam.y - 4, w, h + 8);
    }
  }
  /* Фон не загрузился: небо или стена и земля одним цветом. */
  function plainBack(g, name, world) {
    const [top, low, ground] = /sky/.test(name) ? ['#4a5f96', '#f2b48c', '#f2b48c'] : /dawn/.test(name) ? ['#8f86ad', '#e8b79c', '#3a2f2c'] : /cell/.test(name) ? ['#222a30', '#333c42', '#2c2826'] : ['#0a1222', '#1a2940', '#1e1a18'];
    const sky = g.createLinearGradient(0, 0, 0, 330);
    sky.addColorStop(0, top);
    sky.addColorStop(1, low);
    g.fillStyle = sky;
    g.fillRect(0, 0, world.w, world.h);
    g.fillStyle = /^camp/.test(name) ? '#33422c' : ground;
    g.fillRect(0, /^camp/.test(name) ? 180 : 328, world.w, world.h);
  }

  // ---------- проигрыватель ----------

  let current = null;
  let lastFlash = -1e9;   // между сценками тоже: два нажатия подряд не дают мигания
  let resting = false;    // Telegram свернул окно

  function play({ id, kind = 'sword', still = false, onEnd = () => {}, cast = null, stage = null }) {
    if (current || !SCENES[id]) return onEnd();
    let ended = false;
    const end = () => { if (!ended) { ended = true; onEnd(); } };
    try { current = open(id, kind, still, end, cast, stage); } catch { // не собралась: убрать всё за собой и пустить игру дальше
      const layer = document.getElementById('scene');
      if (layer) layer.remove();
      for (const n of document.body.children) n.inert = false;
      current = null;
      end();
    }
  }

  function open(id, kind, still, end, cast, stage) {
    const scene = sceneOf(id, cast);
    const { Sound, Texts } = page;
    const el = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
    const layer = el('section', still ? 'still' : '');
    layer.id = 'scene';
    layer.tabIndex = -1;
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.setAttribute('aria-label', Texts.SCENES.names[id]);
    const skip = el('button', 'skip', Texts.SCENES.skip);
    skip.type = 'button';
    const canvas = el('canvas', '');
    const title = el('b', 'title');
    const box = el('div', 'show');
    box.append(canvas, title);
    const talk = el('p', 'talk');
    talk.setAttribute('aria-live', 'polite');
    const top = el('header', '');
    top.append(skip);
    layer.append(top, box, talk);

    resting = false;
    const past = document.activeElement;
    const asleep = [...document.body.children].filter((n) => n.tagName !== 'SCRIPT' && !n.inert);
    for (const n of asleep) n.inert = true;
    document.body.append(layer);
    layer.focus({ preventScroll: true });

    const g = canvas.getContext('2d');
    let t = 0;
    let fired = 0;           // события до этого мига уже прозвучали
    let ready = false;
    let over = false;
    let last = performance.now();
    let touched = last;
    let shown = '';
    let shake = -1e9;
    let raf = 0;
    let closed = 0;
    let leaving = 0;
    const born = last;

    function resize() {
      const { width, height } = box.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      const { w, h } = fit(width, height, scene.view);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      shown = '';
    }
    function words(now) {
      const line = now.line;
      talk.className = 'talk' + (line ? ' ' + line.who : '');
      talk.replaceChildren(...(line ? [el('b', '', Texts.SCENES.who[line.who]), line.text] : []));
      title.textContent = now.title;
    }
    function happen(ev) {
      const now = performance.now();
      if (ev.kind === 'sound') Sound.play(ev.name, ev.volume);
      else if (ev.kind === 'mute') Sound.loop(null);
      else if (still) return;
      else if (ev.kind === 'shake') shake = now;
      else if (ev.kind === 'flash' && now - lastFlash >= FLASH_GAP * 1000) lastFlash = now;
    }
    /* Мягкая вспышка: быстро светлеет, полсекунды гаснет. */
    const flashOf = (now) => { const s = (now - lastFlash) / 1000; return still || s > 0.7 ? 0 : 0.3 * (s < 0.1 ? s / 0.1 : 1 - (s - 0.1) / 0.6); };

    function draw(now) {
      const s = at(scene, t, still);
      if (s.done) return close();
      const key = s.step + s.title;
      if (key !== shown.split('|')[0]) words(s);
      if (still && shown === key + '|' + loadedCount()) return; // застывший кадр рисуем один раз
      shown = key + '|' + loadedCount();
      paint(g, scene, s, kind, { stage, flash: flashOf(now), shake: now - shake < 260 ? Math.round(Math.sin(now / 18) * 2.4 * (1 - (now - shake) / 260)) : 0 });
    }
    function tick(now) {
      if (over) return;
      raf = page.requestAnimationFrame(tick);
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); // свёрнутая вкладка кадров не даёт: время стоит
      last = now;
      if (!ready || resting || document.hidden) return;
      try {
        t += dt;
        for (const ev of events(scene, fired, t)) happen(ev);
        fired = Math.max(fired, t);
        draw(performance.now());
      } catch { close(); }
    }
    function forward() {
      const now = performance.now();
      resting = false;
      if (over) return linger();
      if (!ready || now - born < HOLD * 1000 || now - touched < TWICE * 1000) { touched = now; return; }
      touched = now;
      t = fired = next(scene, t, still);
      if (t >= duration(scene)) close();
    }
    function keys(e) {
      if (!layer.isConnected) return page.removeEventListener('keydown', keys, true);
      if (e.ctrlKey || e.metaKey || e.altKey || e.code === 'Tab' || e.code === 'KeyM') return; // M — звук, как в игре
      e.stopImmediatePropagation();
      if (over) { linger(); return e.preventDefault(); }
      Sound.wake();
      if (document.activeElement === skip && /^(Enter|NumpadEnter|Space)$/.test(e.code)) return; // нажмётся сама кнопка
      if (!/^(Escape|Enter|NumpadEnter|Space|ArrowRight)$/.test(e.code)) return;
      e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'Escape') close(); else forward();
    }
    function close() {
      if (over) return;
      over = true;
      page.cancelAnimationFrame(raf);
      watcher.disconnect();
      Sound.loop(null);
      layer.classList.add('off');
      closed = performance.now();
      linger();
      end();
    }
    function linger() {
      clearTimeout(leaving);
      leaving = setTimeout(leave, Math.max(0, Math.min(CLOSE_MS, closed + CLOSE_MAX - performance.now())));
    }
    function leave() {
      page.removeEventListener('keydown', keys, true);
      layer.remove();
      for (const n of asleep) n.inert = false;
      current = null;
      const button = past && past.isConnected && past.closest('#sheet, #overlay, #choice') ? past : null;
      if (button) button.focus({ preventScroll: true });
    }

    layer.addEventListener('click', (e) => { e.stopPropagation(); forward(); });
    skip.addEventListener('click', (e) => { e.stopPropagation(); if (over) linger(); else if (performance.now() - born > HOLD * 1000) close(); });
    page.addEventListener('keydown', keys, true);
    const watcher = new page.ResizeObserver(resize);
    watcher.observe(box);
    resize();
    Sound.loop(scene.loop || null, 1, !!scene.outside);
    const go = () => { if (over || ready) return; ready = true; last = performance.now(); layer.classList.add('on'); };
    load(scene, kind).then(go, go);
    setTimeout(go, WAIT_MS);
    raf = page.requestAnimationFrame(tick);
    return { close, get state() { return { id, kind, still, t, ready, over, ...(({ index, step, local, line, title: head }) => ({ index, step, local, line, title: head }))(at(scene, t, still)) }; },
      /* Для снимков: поставить время и нарисовать. */
      seek(value) { ready = true; resting = true; layer.classList.add('on'); t = fired = value; shown = ''; draw(performance.now()); } };
  }
  const loadedCount = () => Object.values(images).filter((i) => i.state === 'ready').length;

  return { ...pure, play, preload, pick, fetch, pause(on) { resting = on; }, get current() { return current; } };
});
