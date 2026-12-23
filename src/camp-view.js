/* Что говорит экран лагеря (docs/camp-trial.md): счётчики, цель, тревога, кнопки. Чистые функции от состояния: ни экрана, ни хранилища.
 * Браузер: глобал CampView (после camp.js). Node: require('./camp-view.js').
 *
 * sideTo(from, to)         сторона света, куда смотреть: 'n' | 'e' | 's' | 'w'
 * status(state)            { raid, pot, herbs, tea } — четыре ячейки верхней строки, каждая { big, small, tone, ... }
 * goal(state, seen)        { level: 0 | 1 | 2, text, look } | null: 0 — чем заняться, 1 — предупреждение, 2 — тревога; look — куда глянуть камере.
 *                          seen(p) — видна ли клетка: врага, которого не видит никто, экран не выдаёт
 * marks(state, own)       отметки волны [{ id, name, ok }]; tally(own, state, events) — свой счёт экрана, пока логика их не ведёт
 * nextXp(state), byLevel(table, level), levelNews(was, now, about, feat) — уровни 9–12 на экране
 * potView(pot, turn)       имя рисунка котелка
 * recipe(state)            травы для чая, который можно сварить сейчас, или null
 * call(state)              { text, no } — подпись кнопки дракошки и почему нельзя (null — можно). Старое состояние без camp.call — нельзя
 * flight(camp, hero, from) куда дракошке лететь в этот ход: { x, y, lift } | null; from — откуда он возвращается (опустил героя).
 *                          На обратном пути героя и котелок собой не закрывает: держится сбоку
 * glide(at, v, to, time, dt) плавное движение к цели, которая может сдвинуться: [где, скорость]; wings(beat) — { frame: 1..4, bob } по фазе взмаха
 * group(points, reach)     соседние точки собрать в кучки [{ px, py, n, first }] — стрелки у края */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'), require('./camp.js'));
  else root.CampView = factory(root.Rules, root.Camp);
})(typeof self !== 'undefined' ? self : this, function (R, Camp) {
  'use strict';

  const C = R.CAMP;
  const FROM = { n: 'с севера', e: 'с востока', s: 'с юга', w: 'с запада' };
  const AT = { n: 'на севере', e: 'на востоке', s: 'на юге', w: 'на западе' };
  const TURN = { n: -90, e: 0, s: 90, w: 180 }; // поворот стрелки, смотрящей вправо
  const TEAS = { mint: { name: 'Мятный', short: 'лишний шаг', about: `Раз в ${C.mint.step} хода ваш шаг не тратит ход. Защита Тихона +${C.mint.ac}.` } };
  const CALL_FROM = 6; // ближе к котелку дракошку не зовут

  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  function sideTo(from, to) {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'e' : 'w') : dy > 0 ? 's' : 'n';
  }
  /* 1 ход, 2 хода, 5 ходов. */
  const turns = (n) => n + ' ' + (n % 100 > 10 && n % 100 < 20 ? 'ходов' : n % 10 === 1 ? 'ход' : n % 10 > 1 && n % 10 < 5 ? 'хода' : 'ходов');
  const total = () => C.raid.waves.length;
  const raiders = (s) => s.enemies.filter((e) => e.raid !== undefined).length + s.camp.raid.coming.length;

  function status(s) {
    const { raid, pot, tea, herbs } = s.camp;
    return {
      raid: raid.active ? { big: 'Врагов: ' + raiders(s), small: FROM[raid.side], tone: 'bad', turn: TURN[raid.side] }
        : { big: 'Налёт: ' + Math.max(0, raid.inTurns), small: FROM[raid.side], tone: raid.inTurns <= C.raid.warn ? 'warn' : '', turn: TURN[raid.side] },
      pot: { lives: pot.lives, max: C.pot.lives, tone: pot.threat ? 'bad' : pot.ready ? 'good' : '',
        small: pot.threat ? 'под ударом' : pot.ready ? 'чай готов' : pot.brewing ? 'варится: ' + pot.brewing.left : pot.lives < C.pot.lives ? 'треснул' : 'пуст' },
      herbs: { big: '×' + (herbs.mint || 0), small: 'мята', tone: herbs.mint ? 'good' : '' },
      tea: tea ? { big: TEAS[tea].name, small: TEAS[tea].short, tone: 'good' } : { big: 'Чая нет', small: 'ещё не пили', tone: '' },
    };
  }

  function goal(s, seen = () => true) {
    const { raid, pot, tea, herbs } = s.camp;
    const { hero } = s;
    const far = dist(hero, pot);
    if (s.over) return null;
    if (pot.threat) return { level: 2, look: pot, text: far > 2 ? 'Котелок под ударом! До него шагов: ' + far : 'Замах на котелок: ударьте или толкните врага' };
    if (raid.active) {
      const close = s.enemies.some((e) => e.raid !== undefined && dist(e, pot) <= 4 && seen(e));
      if (close && far > 5) return { level: 1, look: pot, text: 'Враги у котелка! До него шагов: ' + far };
      return raid.n === 1 ? { level: 0, text: 'Не дайте опрокинуть котелок' } : null;
    }
    if (raid.inTurns <= C.raid.warn) return { level: 1, look: pot, text: 'Налёт ' + FROM[raid.side] + ' через ' + turns(raid.inTurns) + (far > 5 ? '. Пора к котелку' : '') };
    if (pot.ready) return { level: 0, text: 'Чай готов: выпейте у котелка' };
    if (raid.n > 0 || tea || pot.brewing) return null;
    if (herbs.mint) return { level: 0, text: 'Сварите чай в котелке' };
    const meadow = (s.map.zones || []).find((z) => z.id === 'meadow');
    if (!meadow || s.camp.bushes.every((b) => b.picked)) return null;
    return { level: 0, text: 'Соберите мяту: луг ' + AT[sideTo(pot, middle(meadow))], to: middle(meadow) };
  }
  /* Отметки волны. Если их ведёт логика (camp.round: { pot, guards, herb }), верим ей; иначе экран считает сам по событиям хода:
   * котелок не опрокинут, никто из стражи не сбит, ингредиент донесён до котелка (подошёл с мятой или сварил чай). */
  const MARKS = { pot: 'Котелок цел', guards: 'Стража на ногах', herb: 'Принёс ингредиент' };
  const freshMarks = () => ({ pot: true, guards: true, herb: false });
  function tally(old, state, events) {
    if (events.some((e) => e.kind === 'raid_end')) return freshMarks();
    const m = { ...freshMarks(), ...old };
    for (const e of events) {
      if (e.kind === 'pot_tipped') m.pot = false;
      if (e.kind === 'ally_down') m.guards = false;
      if (e.kind === 'brew') m.herb = true;
    }
    if (Object.values(state.camp.herbs).some((n) => n > 0) && dist(state.hero, state.camp.pot) <= 1) m.herb = true;
    return m;
  }
  const marks = (state, own) => { const m = { ...freshMarks(), ...own, ...state.camp.round }; return Object.keys(MARKS).map((id) => ({ id, name: MARKS[id], ok: !!m[id] })); };

  /* Значение таблицы по уровням; таблица короче уровня — берём последнее. */
  const byLevel = (table, level) => table[Math.min(level, table.length - 1)];
  /* Сколько опыта до следующего уровня; null — выше некуда. */
  function nextXp(state) {
    const H = R.heroOf ? R.heroOf(state) : R.HERO; // у второго уровня своя таблица
    return (state.hero.level < H.maxLevel && H.xp[state.hero.level + 1]) || null;
  }
  const BLOWS = ['', 'один удар', 'два удара', 'три удара', 'четыре удара'];
  /* Что нового на уровне выше восьмого: was и now — Combat.heroStats до и после, about — Texts.CAMP.levels[уровень], feat — ждёт ли выбор черты. */
  function levelNews(was, now, about, feat) {
    const main = (s) => Math.max(s.str, s.dex);
    return [now.proficiency > was.proficiency && 'мастерство +' + now.proficiency, about && about.news,
      now.attacks > was.attacks && (BLOWS[now.attacks] || 'ударов: ' + now.attacks) + ' за ход', main(now) > main(was) && 'удар сильнее', feat && 'новая черта'].filter(Boolean);
  }

  const middle = (z) => ({ x: z.x + Math.floor(z.w / 2), y: z.y + Math.floor(z.h / 2) });

  function potView(pot, turn) {
    if (pot.lives <= 0 || (pot.tippedAt !== null && turn - pot.tippedAt < 2)) return 'pot_tipped';
    if (pot.brewing || pot.ready) return 'pot_brewing';
    return pot.lives < C.pot.lives ? 'pot_cracked' : 'pot';
  }

  function recipe(s) {
    const { pot, herbs } = s.camp;
    if (pot.brewing || pot.ready) return null;
    const key = Object.keys(Camp.RECIPES).find((k) => k.split(',').every((h, i, all) => (herbs[h] || 0) >= all.filter((q) => q === h).length));
    return key ? key.split(',') : null;
  }

  function call(s) {
    const c = s.camp.call;
    if (!c) return { text: 'Дракошка', no: 'Сейчас дракошка не прилетит' };
    if (c.phase === 'to') return { text: 'Летит: ' + c.left, no: 'Дракошка уже летит к вам' };
    if (c.phase === 'back') return { text: 'Вернётся: ' + c.left, no: 'Дракошка возвращается на место' };
    if (!c.ready) return { text: 'Дракошка', no: 'Дракошка уже прилетал. Снова сможет после налёта' };
    return { text: 'Позвать', no: dist(s.hero, s.camp.pot) <= CALL_FROM ? 'Лагерь рядом. Дракошку зовут издалека' : null };
  }
  /* Летящий закрывает собой клетку выше и край следующей. Ближайшее место в том же ряду, откуда не закрыт никто из keep. */
  const WIDE = 1.3;
  function aside(at, keep) {
    const near = keep.filter((p) => p.y > at.y - 1.95 && p.y < at.y - 0.05);
    const free = (x) => near.every((p) => Math.abs(p.x - x) > WIDE - 1e-6);
    return [at.x, ...near.flatMap((p) => [p.x - WIDE, p.x + WIDE])].filter(free).sort((a, b) => Math.abs(a - at.x) - Math.abs(b - at.x))[0];
  }
  function flight(camp, hero, from) {
    const { call: c } = camp;
    const a = camp.allies.find((q) => q.type === 'drake');
    if (!c || !c.phase || !a) return null;
    const back = c.phase === 'back';
    const k = Math.min(1, Math.max(0, back ? 1 - (c.left - 1) / C.call.back : 1 - c.left / C.call.to)); // назад — на шаг вперёд: сразу в путь
    const [p, q] = back ? [from || a, a] : [a.post, hero];
    const at = { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, lift: 0.9 };
    return back ? { ...at, x: aside(at, [hero, camp.pot]) } : at;
  }
  /* Пружина без перелёта: устойчива при любом dt. time и dt — в секундах. */
  function glide(at, v, to, time, dt) {
    const w = 2 / Math.max(time, 1e-3);
    const x = w * dt;
    const fade = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const off = at - to;
    const push = (v + w * off) * dt;
    return [to + (off + push) * fade, (v - w * push) * fade];
  }
  /* Кадры: крылья вверх, середина, вниз, середина. На махе вниз тело подбрасывает. */
  function wings(beat) {
    const part = beat - Math.floor(beat);
    return { frame: 1 + Math.floor(part * 4), bob: 0.06 * Math.cos((part - 0.7) * Math.PI * 2) };
  }

  function group(points, reach) {
    const out = [];
    for (const p of points) {
      const near = out.find((q) => Math.hypot(q.px - p.px, q.py - p.py) < reach);
      if (near) near.n++;
      else out.push({ px: p.px, py: p.py, n: 1, first: p });
    }
    return out;
  }

  return { FROM, AT, TURN, TEAS, CALL_FROM, byLevel, nextXp, levelNews, MARKS, freshMarks, tally, marks, sideTo, turns, total, status, goal, potView, recipe, call, flight, glide, wings, group };
});
