/* Что говорит экран лагеря (docs/camp-trial.md): счётчики, цель, тревога, кнопки. Чистые функции от состояния: ни экрана, ни хранилища.
 * Браузер: глобал CampView (после camp.js). Node: require('./camp-view.js').
 *
 * sideTo(from, to)         сторона света, куда смотреть: 'n' | 'e' | 's' | 'w'
 * status(state)            { raid, pot, herbs, tea } — четыре ячейки верхней строки, каждая { big, small, tone, ... }
 * goal(state, seen, zones, chosen)  { level: 0 | 1 | 2, text, more, look, to, zone, map } | null: 0 — чем заняться, 1 — предупреждение, 2 — тревога;
 *                          look — куда глянуть камере, to — куда ведёт стрелка, zone — стрелка ведёт в эту зону, more — вторая строка, map — касание открывает карту.
 *                          seen(p) — видна ли клетка: врага, которого не видит никто, экран не выдаёт. zones — Combat.zones(state), chosen — зона, выбранная игроком
 * HERBS, ZONES             слова и цвета трав и зон; side8(from, to) — одна из восьми сторон
 * zoneSpot(map, z), zoneSide(from, map, z) — середина зоны и сторона, где она: одни и те же для строки цели, стрелки и списка на карте
 * ROLES, squads(state, seen)  отряды налёта, которых ещё не видно: [{ role, name, x, y, zone, color, k }] — на каждого стрелка у края; color — цвет зоны-источника,
 *                          k — который по счёту на той же дороге. flankNews(squads) — строка об обходе и гостях из зон, '' — сказать нечего
 * marks(state, own)       отметки волны [{ id, name, ok }]; tally(own, state, events) — свой счёт экрана, пока логика их не ведёт
 * nextXp(state), byLevel(table, level), levelNews(was, now, about, feat) — уровни 9–12 на экране
 * potView(pot, turn)       имя рисунка котелка
 * brews(state)             чаи, которые можно сварить сейчас: [{ herbs, tea, name, short, about }]; котелок занят — пусто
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
  const NAMES = { mint: ['Мятный', 'лишний шаг'], honey: ['Медовый', 'лечит'], glow: ['Светлый', 'видно дальше'],
    honey_mint: ['Бодрящий', 'шаг, лечит'], glow_mint: ['Зоркий', 'шаг, свет'], glow_honey: ['Янтарный', 'лечит, свет'] };
  /* Что даст чай — словами из чисел правил. */
  const effect = ({ step, ac, heal, every, sight, hit }) => [step && `Раз в ${turns(step)} ваш шаг не тратит ход. Защита Тихона +${ac}.`,
    heal && `Раз в ${turns(every)} лечит вас и Тихона на ${heal}.`, sight && `Видно на ${sight} клетки дальше, вы и Тихон попадаете чаще: +${hit}.`].filter(Boolean).join(' ');
  const HERBS = { mint: { name: 'мята', of: 'мяты', color: '#8ff0b0' }, honey: { name: 'дикий мёд', of: 'мёда', color: '#ffc94d' }, glow: { name: 'светящийся гриб', of: 'грибов', color: '#7fe4ea' } };
  const ZONES = { meadow: { color: '#8ff0b0' }, cliffs: { color: '#ffd9a0' }, lowland: { color: '#7fe4ea' } };
  const AT8 = { ...AT, ne: 'на северо-востоке', se: 'на юго-востоке', sw: 'на юго-западе', nw: 'на северо-западе' };
  const TURN8 = { ...TURN, ne: -45, se: 45, sw: 135, nw: -135 };
  const SIGN8 = Object.fromEntries(['n↑', 'ne↗', 'e→', 'se↘', 's↓', 'sw↙', 'w←', 'nw↖'].map((q) => [q.slice(0, -1), q.slice(-1) + '\uFE0E'])); // FE0E — знаком, а не картинкой
  const SIDES8 = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'];
  const side8 = (from, to) => SIDES8[(Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) + 8) % 8];
  const CALL_FROM = 6; // ближе к котелку дракошку не зовут

  const ROLES = { wedge: 'Клин', flank: 'Обход', archers: 'Стрелки', crawlers: 'Ползуны' };

  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  function sideTo(from, to) {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'e' : 'w') : dy > 0 ? 's' : 'n';
  }
  /* 1 ход, 2 хода, 5 ходов. */
  const turns = (n) => n + ' ' + (n % 100 > 10 && n % 100 < 20 ? 'ходов' : n % 10 === 1 ? 'ход' : n % 10 > 1 && n % 10 < 5 ? 'хода' : 'ходов');
  const TEAS = Object.fromEntries(Object.entries(NAMES).map(([id, [name, short]]) => [id, { name, short, about: effect(C.teas[id]) }]));
  const total = () => C.raid.waves.length;
  const raiders = (s) => s.enemies.filter((e) => e.raid !== undefined).length + s.camp.raid.coming.length;

  function status(s) {
    const { raid, pot, tea, herbs } = s.camp;
    return {
      raid: raid.active ? { big: 'Врагов: ' + raiders(s), small: FROM[raid.side], tone: 'bad', turn: TURN[raid.side] }
        : { big: 'Налёт: ' + Math.max(0, raid.inTurns), small: FROM[raid.side], tone: raid.inTurns <= C.raid.warn ? 'warn' : '', turn: TURN[raid.side] },
      pot: { lives: pot.lives, max: C.pot.lives, tone: pot.threat ? 'bad' : pot.ready ? 'good' : '',
        small: pot.threat ? 'под ударом' : pot.ready ? 'чай готов' : pot.brewing ? 'варится: ' + pot.brewing.left : pot.lives < C.pot.lives ? 'треснул' : 'пуст' },
      herbs: { list: Object.keys(HERBS).filter((id) => herbs[id] !== undefined).map((id) => ({ id, n: herbs[id] })), tone: '' },
      tea: tea ? { big: TEAS[tea].name, small: TEAS[tea].short, tone: 'good' } : { big: 'Чая нет', small: 'ещё не пили', tone: '' },
    };
  }

  function goal(s, seen = () => true, zones = [], chosen = null) {
    const { raid, pot } = s.camp;
    const { hero } = s;
    const far = dist(hero, pot);
    if (s.over) return null;
    if (pot.threat) return { level: 2, look: pot, text: far > 2 ? 'Котелок под ударом! До него шагов: ' + far : 'Замах на котелок! Бейте или толкайте' };
    if (raid.active) {
      const close = s.enemies.some((e) => e.raid !== undefined && dist(e, pot) <= 4 && seen(e));
      if (close && far > 5) return { level: 1, look: pot, text: 'Враги у котелка! До него шагов: ' + far };
      return raid.n === 1 ? { level: 0, text: 'Не дайте опрокинуть котелок' } : null;
    }
    if (raid.inTurns <= C.raid.warn) return { level: 1, look: pot, text: 'Налёт ' + FROM[raid.side] + ' через ' + turns(raid.inTurns) + (far > 5 ? '. Пора к котелку' : ''), more: flankNews(raid.squads || []) };
    return { level: 0, map: zones.length > 0, ...guide(s, zones, chosen) };
  }
  function squads(s, seen = () => true) {
    const { raid } = s.camp;
    if (s.over || !raid.squads) return [];
    const hidden = raid.squads.filter((q) => !raid.active || !s.enemies.some((e) => e.raid !== undefined && e.band === q.id && seen(e)))
      .filter((q) => !raid.active || raid.coming.some((c) => c.band === q.id) || s.enemies.some((e) => e.raid !== undefined && e.band === q.id));
    return hidden.map((q, i) => ({ role: q.role, name: ROLES[q.role], x: q.x, y: q.y, zone: q.zone, color: q.zone ? ZONES[q.zone].color : '#ff9a3d',
      k: hidden.slice(0, i).filter((p) => p.x === q.x && p.y === q.y).length }));
  }
  function flankNews(list) {
    const flank = list.find((q) => q.role === 'flank');
    const zone = (list.find((q) => q.zone) || {}).zone;
    return [flank && flank.side !== (list.find((q) => q !== flank) || {}).side && 'обход ' + FROM[flank.side], zone && 'с ними твари: ' + C.zones[zone].name].filter(Boolean).join(', ');
  }
  /* Спокойное время: чай, травы под рукой, а потом — куда идти. Сторона — от героя: туда же смотрит стрелка у края. */
  function guide(s, zones, chosen) {
    const { hero, camp: { pot }, map } = s;
    const rect = (id) => (map.zones || []).find((z) => z.id === id);
    const here = zones.find((z) => within(rect(z.id), hero));
    const middleOf = (z) => zoneSpot(map, z);
    const where = (z) => z.name + ' ' + AT8[zoneSide(hero, map, z)];
    const sign = (z) => SIGN8[zoneSide(hero, map, z)] + ' ' + z.name;
    const other = zones.filter((z) => z !== here);
    const next = other.find((z) => z.id === chosen) || other.find((z) => !z.seen) || other.find((z) => z.left > 0);
    const rest = other.filter((z) => z !== next && !z.seen).map(sign);
    const lead = next && { to: middleOf(next), zone: next.id };
    const home = dist(hero, pot) > 2 ? { to: pot, zone: null } : {};
    const onward = next ? [(next.id === chosen ? 'потом: ' : 'дальше: ') + sign(next)] : [];
    if (pot.ready) return { text: 'Чай готов: выпейте у котелка', more: '', ...home };
    if (here && here.left && here.id !== chosen) return { text: here.name + ': осталось ' + HERBS[here.herb].of + ', кустов: ' + here.left, more: onward.join(''), ...lead };
    if (worthBrewing(s) && !(next && next.id === chosen)) return { text: dist(hero, pot) > 2 ? 'Травы в сумке: котелок ' + AT8[side8(hero, pot)] : 'Сварите чай в котелке', more: onward.length ? onward[0] : '', ...home };
    if (next) return { text: (next.id === chosen ? 'Идём: ' : next.seen ? 'Ещё травы: ' : 'Куда идти: ') + where(next), more: rest.length ? 'или ' + rest.join('  ') : '', ...lead };
    return { text: 'Все травы собраны', more: 'готовьтесь к налёту', ...home };
  }
  /* Звать ли к котелку: чая ещё нет или выйдет не слабее нынешнего и с новой травой. Остаток от прошлой варки не повод возвращаться. */
  function worthBrewing(s) {
    const now = s.camp.tea ? s.camp.tea.split('_') : [];
    return brews(s).some((q) => q.herbs.length >= now.length && q.herbs.some((h) => !now.includes(h)));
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

  const within = (z, p) => !!z && p.x >= z.x && p.y >= z.y && p.x < z.x + z.w && p.y < z.y + z.h;
  const middle = (z) => ({ x: z.x + Math.floor(z.w / 2), y: z.y + Math.floor(z.h / 2) });

  const zoneSpot = (map, z) => middle(z.site || map.zones.find((q) => q.id === z.id));
  const zoneSide = (from, map, z) => side8(from, zoneSpot(map, z));

  function potView(pot, turn) {
    if (pot.lives <= 0 || (pot.tippedAt !== null && turn - pot.tippedAt < 2)) return 'pot_tipped';
    if (pot.brewing || pot.ready) return 'pot_brewing';
    return pot.lives < C.pot.lives ? 'pot_cracked' : 'pot';
  }

  function brews(s) {
    const { pot } = s.camp;
    return pot.brewing || pot.ready ? [] : Camp.recipes(s.camp).map((q) => ({ ...q, ...TEAS[q.tea] }));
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

  return { FROM, AT, AT8, TURN, TURN8, TEAS, HERBS, ZONES, ROLES, squads, flankNews, zoneSpot, zoneSide, side8, CALL_FROM, byLevel, nextXp, levelNews, MARKS, freshMarks, tally, marks, sideTo, turns, total, status, goal, potView, brews, call, flight, glide, wings, group };
});
