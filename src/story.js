/* Сюжетное состояние забега: лекарство, дракошка, тайный босс. Чистые функции без DOM.
 * Браузер: глобал Story. Node: require('./story.js'). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Story = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* medicine — лекарство у героя; dragon — null | 'sick' (найден больным) | 'cured';
   * microbe — клетка тайного босса после открытия. */
  const newRun = () => ({ medicine: false, dragon: null, microbe: null });

  const takeMedicine = (run) => ({ ...run, medicine: true });

  /* Ближайшая к дракошке свободная клетка, где не стоит герой. */
  function microbeCell(dragon, hero, isFree) {
    let best = null;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const cell = { x: dragon.x + dx, y: dragon.y + dy };
        const d = Math.abs(dx) + Math.abs(dy);
        if (!d || (cell.x === hero.x && cell.y === hero.y) || !isFree(cell.x, cell.y)) continue;
        if (!best || d < best.d) best = { ...cell, d };
      }
    }
    return best && { x: best.x, y: best.y };
  }

  /* Герой рядом с дракошкой. Возвращает новое состояние и событие:
   * 'sick' — спасён, но болен; 'secret_boss' — вылечен, открыт Микроб; null — ничего нового. */
  function meetDragon(run, dragon, hero, isFree) {
    const near = Math.abs(dragon.x - hero.x) + Math.abs(dragon.y - hero.y) === 1;
    if (!near || run.dragon === 'cured') return { run, event: null };
    if (!run.medicine) {
      return run.dragon === 'sick' ? { run, event: null } : { run: { ...run, dragon: 'sick' }, event: 'sick' };
    }
    const microbe = microbeCell(dragon, hero, isFree);
    if (!microbe) return { run, event: null };
    return { run: { ...run, dragon: 'cured', microbe }, event: 'secret_boss' };
  }

  return { newRun, takeMedicine, meetDragon };
});
