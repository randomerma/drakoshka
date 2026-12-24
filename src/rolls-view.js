/* Сводка бросков за ход: что показать, когда их много. Чистые функции от событий: ни экрана, ни правил.
 * Браузер: глобал RollsView (до game.js). Node: require('./rolls-view.js').
 *
 * start()              пустой счёт хода; add(turn, ev, { name, big, ally, source }) — учесть событие, true — счёт изменился:
 *                        name — имя бьющего (или источника раны), big — 'elite' или 'boss', ally(id) — это стража, source — чем ранило без броска на попадание
 * lines(turn, max)     сводка в max строк: { head: { text, sum, tone }, rows: [{ name, text, sum, tone }] }; null — говорить не о чем.
 *                        Одинаковые враги — одна строка; крит, добивание, удар элиты и провал — в шапке. sum шапки — всё, что потерял герой
 * items(turn)          каждый бросок отдельной строкой: { name, roll, word, sum, tone }
 * chips(turn)          удары героя за ход: [{ text, tone }]
 * merge(old, next)     одна надпись вместо двух на том же существе: «мимо ×2», «−10»; null — разные
 * lift(live, next)     на сколько клеток поднять новую надпись, чтобы не легла на живые: { x, y, w, h }, y — верх растёт вниз
 * fallTime(n, quick)   показ падения: { hitch, drop, hold, plate } мс; n — который по счёту за ход, с нуля */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RollsView = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MINUS = '−';
  const loss = (n) => (n > 0 ? MINUS + n : '');
  const landed = (r) => r.outcome === 'hit' || r.outcome === 'crit';
  const WORDS = { crit: 'крит!', hit: 'попадание', miss: 'мимо', success: 'успех', fail: 'не вышло' };

  const TRIES = { contest: 'сила', escape: 'рывок', save: 'спасбросок' };

  const start = () => ({ list: [], open: {} });

  function add(turn, ev, { name = '', big = '', ally = () => false, source = '' } = {}) {
    const { list, open } = turn;
    if (ev.kind === 'attack' || ev.kind === 'strike') { delete open[ev.who]; return false; }
    if (ev.kind === 'roll' && !ev.path) {
      if (ev.purpose === 'attack') {
        const foe = typeof ev.whoId === 'number';
        const side = ev.whoId === 'hero' ? 'own' : foe && ev.targetId === 'hero' ? 'foe' : foe && ally(ev.targetId) ? 'guard' : '';
        if (!side) return false;
        const was = open[ev.whoId];
        if (was && !was.closed && was.target === ev.targetId) was.again = true; // тот же удар перебросили: в счёт идёт последний
        const r = { side, who: ev.whoId, target: ev.targetId, name: name || ev.who, big, used: ev.used, bonus: ev.bonus, total: ev.total, vs: ev.vs, outcome: ev.outcome, amount: 0 };
        open[ev.whoId] = r;
        list.push(r);
        return true;
      }
      if (ev.purpose === 'dodge') { // увернулся: удар героя прошёл мимо
        const r = open.hero;
        if (!r || r.target !== ev.whoId || ev.outcome !== 'success') return false;
        r.outcome = 'miss';
        return true;
      }
      if (ev.whoId === 'hero' && ev.die === 'd20' && TRIES[ev.check || ev.purpose]) { // своя проверка — только в строку героя
        list.push({ side: 'own', who: 'hero', try: TRIES[ev.check || ev.purpose], outcome: ev.outcome });
        return false;
      }
      if (ev.side !== 'enemy' || ev.die !== 'd20') return false;
      list.push({ side: 'check', who: ev.whoId, target: ev.targetId, name: name || ev.who, used: ev.used, bonus: ev.bonus, total: ev.total, vs: ev.vs, outcome: ev.outcome, amount: 0 });
      return true;
    }
    if (ev.kind === 'damage' || ev.kind === 'ally_hurt') {
      const guard = ev.kind === 'ally_hurt';
      const r = open[ev.who];
      if (r && !r.again && landed(r) && r.target === (guard ? ev.id : ev.target)) {
        r.amount += ev.amount;
        r.closed = true;
        if (ev.hp <= 0) r.killed = true;
        return true;
      }
      if (guard || ev.target !== 'hero') return false;
      list.push({ side: 'foe', plain: true, who: ev.who, target: 'hero', name: source || name, big, outcome: '', amount: ev.amount, killed: ev.hp <= 0 }); // без броска на попадание: огонь, удар по площади
      return true;
    }
    return false;
  }

  /* «попадание», «2 попадания», «5 попаданий» и короче, если попали не все. */
  function hits(n, of) {
    if (!of) return '';
    if (!n) return 'мимо';
    if (of === 1) return 'попадание';
    if (n === of) return 'все ' + of + ' в цель';
    return n === 1 ? '1 попадание' : n + ' попали';
  }
  function group(list) {
    const out = new Map();
    for (const r of list) {
      if (!out.has(r.name)) out.set(r.name, { name: r.name, who: new Set(), n: 0, hit: 0, sum: 0 });
      const g = out.get(r.name);
      g.who.add(r.who);
      if (!r.plain) g.n++;
      if (landed(r)) g.hit++;
      g.sum += r.amount;
    }
    return [...out.values()].sort((a, b) => b.sum - a.sum || b.hit - a.hit || b.n - a.n);
  }
  /* Все мимо, а рана есть: задело иначе, толчком или огнём, — «мимо» рядом с ней сбивает. */
  const rowOf = (g) => ({ name: g.name + (g.who.size > 1 ? ' ×' + g.who.size : ''), text: !g.hit && g.sum ? 'задело' : hits(g.hit, g.n) + (g.hit && g.n > g.who.size && g.hit < g.n ? ' из ' + g.n : ''), sum: loss(g.sum), tone: g.hit || g.sum ? 'hit' : 'miss' });
  const total = (list) => list.reduce((n, r) => n + r.amount, 0);

  /* Самое важное из бросков по герою: [слово, тон] и чьё оно. */
  const KEY = [['Добил:', 'death', (r) => r.killed], ['Крит!', 'crit', (r) => r.outcome === 'crit'], ['Удар босса:', 'big', (r) => r.big === 'boss' && r.amount > 0], ['Удар элиты:', 'big', (r) => r.big && r.amount > 0], ['Провал:', 'botch', (r) => r.used === 1 && r.outcome === 'miss']];
  function key(foe) {
    for (const [word, tone, is] of KEY) {
      const own = foe.filter(is);
      if (!own.length) continue;
      const names = [...new Set(own.map((r) => r.name))];
      return { text: (own.length > 1 ? word.replace(/[:!]?$/, ' ×' + own.length + '$&') : word) + ' ' + names[0] + (names.length > 1 ? ' и ещё ' + (names.length - 1) : ''), tone, names };
    }
    return null;
  }

  function lines(turn, max = 3) {
    const real = turn.list.filter((r) => !r.again);
    const foe = real.filter((r) => r.side === 'foe');
    const guard = real.filter((r) => r.side === 'guard');
    if (!foe.length) {
      const checks = real.filter((r) => r.side === 'check');
      const c = checks[checks.length - 1];
      return c ? { head: { text: c.name + ': ' + c.used + ', ' + WORDS[c.outcome], sum: '', tone: c.outcome === 'success' ? 'hit' : 'miss' }, rows: [] } : null;
    }
    const all = total(foe);
    const swings = foe.filter((r) => !r.plain);
    const missed = swings.filter((r) => !landed(r)).length;
    const top = key(foe);
    const groups = group(foe).sort((a, b) => (top ? top.names.includes(b.name) - top.names.includes(a.name) : 0)); // о ком шапка, тот и в первой строке
    const lone = groups.length === 1 && !top ? rowOf(groups[0]) : null; // одна кучка: строка и есть сводка
    const head = top ? { text: top.text, sum: loss(all), tone: top.tone }
      : lone ? { text: lone.name + (lone.text ? ': ' + lone.text : ''), sum: lone.sum, tone: lone.tone }
      : { text: 'Попали: ' + (swings.length - missed) + ' · мимо: ' + missed + (foe.length > swings.length ? ' · задело: ' + (foe.length - swings.length) : ''), sum: loss(all), tone: all ? 'hit' : 'miss' };
    const rows = lone ? [] : groups.map(rowOf);
    const left = Math.max(0, max - 1);
    if (rows.length > left) {
      const rest = groups.slice(Math.max(0, left - 1));
      rows.splice(Math.max(0, left - 1));
      if (left) rows.push(rowOf(rest.reduce((a, g) => ({ name: 'Остальные', who: new Set([...a.who, ...g.who]), n: a.n + g.n, hit: a.hit + g.hit, sum: a.sum + g.sum }), { who: new Set(), n: 0, hit: 0, sum: 0 })));
    }
    if (guard.length && rows.length < left) {
      const g = guard.reduce((a, r) => ({ n: a.n + 1, hit: a.hit + (landed(r) ? 1 : 0) }), { n: 0, hit: 0 });
      rows.push({ name: 'По страже', text: hits(g.hit, g.n) + (g.hit && g.hit < g.n ? ' из ' + g.n : ''), sum: loss(total(guard)), tone: 'guard' });
    }
    return { head, rows };
  }

  function items(turn) {
    return turn.list.filter((r) => r.side !== 'own').map((r) => ({
      name: r.name + (r.side === 'guard' ? ' по страже' : ''),
      roll: r.plain ? '' : r.used + (r.bonus ? (r.bonus > 0 ? ' + ' : ' ' + MINUS + ' ') + Math.abs(r.bonus) + ' = ' + r.total : '') + ' против ' + r.vs,
      word: r.again ? 'переброс' : r.plain ? 'рана' : r.side !== 'check' && r.used === 1 ? 'провал' : WORDS[r.outcome],
      sum: loss(r.amount),
      tone: r.again ? 'again' : r.outcome === 'crit' ? 'crit' : r.plain || landed(r) ? 'hit' : 'miss',
    }));
  }

  const chips = (turn) => turn.list.filter((r) => r.side === 'own' && !r.again)
    .map((r) => (r.try ? { text: r.try + ': ' + WORDS[r.outcome], tone: r.outcome === 'success' ? 'hit' : 'miss' } : { text: !landed(r) ? 'мимо' : (r.outcome === 'crit' ? 'крит ' : '') + (loss(r.amount) || 'попал'), tone: !landed(r) ? 'miss' : r.outcome === 'crit' ? 'crit' : 'hit' })); // try — проверка, а не удар

  // ---------- надписи над клетками ----------

  const tally = (text) => { const m = /^мимо(?: ×(\d+))?$/.exec(text); return m ? Number(m[1] || 1) : 0; };
  const wound = (text) => { const m = /^−(\d+)$/.exec(text); return m ? Number(m[1]) : 0; };
  function merge(old, next) {
    if (tally(old) && tally(next)) return 'мимо ×' + (tally(old) + tally(next));
    if (wound(old) && wound(next)) return MINUS + (wound(old) + wound(next));
    return null;
  }
  const HIGHEST = 1.6;
  function lift(live, next) {
    let up = 0;
    for (const q of live.slice().sort((a, b) => b.y - a.y)) { // снизу вверх
      const y = next.y - up;
      if (Math.abs(q.x - next.x) >= (q.w + next.w) / 2 || Math.abs(q.y - y) >= (q.h + next.h) / 2) continue;
      up = next.y - (q.y - (q.h + next.h) / 2);
    }
    return Math.min(HIGHEST, up);
  }

  // ---------- падение стражи ----------

  function fallTime(n = 0, quick = false) {
    if (quick) return { hitch: 0, drop: n ? 0 : 120, hold: 0, plate: 500 };
    return n ? { hitch: 0, drop: 220, hold: 160, plate: 700 } : { hitch: 90, drop: 340, hold: 380, plate: 1000 };
  }

  return { start, add, lines, items, chips, merge, lift, fallTime, HIGHEST };
});
