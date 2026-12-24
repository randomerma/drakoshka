/* Где на поле свободно: один расчёт для всех окон, плашек и реплик. Чистые функции, пиксели страницы.
 * Браузер: глобал UiSpace (до game.js). Node: require('./ui-space.js').
 *
 * place({ w, h, width, height, want, blocks, edge })  куда поставить окно w×h на поле width×height: { x, y, clash }.
 *   want — { x, y } желаемого места; blocks — [{ x, y, w, h, cost }]: что нельзя закрывать и насколько жалко; clash — сколько всё-таки закрыто, 0 — ничего.
 *   Сначала меньше закрыть, при равенстве — ближе к желаемому: на каждом экране одно и то же место, пока оно свободно.
 * clash(rect, blocks)   сколько закрывает прямоугольник
 * side({ height, top, bottom, above, need })  где держать окно бросков: { up, room }. top и bottom — верх и низ героя с соседями, above — занято сверху;
 *   внизу, если туда влезает need; иначе где просторнее. room — сколько там места
 * counts(down, up)      засчитать ли нажатие: палец опустился и поднялся в одном окне и на одной кнопке. { box, b, text, gone }: окно, кнопка, её слова,
 *   gone — кнопку успели перерисовать, тогда годится новая с теми же словами */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UiSpace = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GAP = 4;
  function clash(r, blocks) {
    let sum = 0;
    for (const b of blocks) {
      const w = Math.min(r.x + r.w, b.x + b.w) - Math.max(r.x, b.x);
      const h = Math.min(r.y + r.h, b.y + b.h) - Math.max(r.y, b.y);
      if (w > 0 && h > 0) sum += w * h * (b.cost || 1);
    }
    return sum;
  }
  function place({ w, h, width, height, want, blocks = [], edge = 8 }) {
    const fit = (v, size, whole) => Math.max(Math.min(edge, Math.max(0, (whole - size) / 2)), Math.min(whole - size - edge, v));
    const xs = new Set([fit(want.x, w, width)]);
    const ys = new Set([fit(want.y, h, height), fit(edge, h, height), fit(height, h, height)]);
    for (const b of blocks) {
      for (const v of [b.x - w - GAP, b.x + b.w + GAP]) xs.add(fit(v, w, width));
      for (const v of [b.y - h - GAP, b.y + b.h + GAP]) ys.add(fit(v, h, height));
    }
    let best = null;
    for (const y of ys) for (const x of xs) {
      const lost = clash({ x, y, w, h }, blocks);
      const far = Math.abs(y - want.y) + Math.abs(x - want.x) * 1.5;
      if (!best || lost < best.clash || (lost === best.clash && far < best.far)) best = { x, y, clash: lost, far };
    }
    return { x: Math.round(best.x), y: Math.round(best.y), clash: best.clash };
  }
  function side({ height, top, bottom, above = 0, need = 104, edge = 10 }) {
    const low = height - edge - Math.max(0, bottom) - GAP;
    const high = Math.min(height, top) - Math.max(edge, above) - GAP;
    const up = low < need && high > low;
    return { up, room: Math.max(0, up ? high : low) };
  }

  function counts(down, up) {
    if (down.box !== up.box) return false;
    return !up.b || up.b === down.b || (!!down.b && !!down.gone && down.text === up.text);
  }

  return { place, clash, side, counts, GAP };
});
