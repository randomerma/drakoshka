/* Что говорит экран лагеря (docs/camp-trial.md): счётчики, цель, тревога, кнопки. Чистые функции от состояния: ни экрана, ни хранилища.
 * Браузер: глобал CampView (после camp.js). Node: require('./camp-view.js').
 *
 * sideTo(from, to)         сторона света, куда смотреть: 'n' | 'e' | 's' | 'w'
 * status(state)            { raid, pot, herbs, tea } — четыре ячейки верхней строки, каждая { big, small, tone, ... }
 * goal(state, seen, chosen, exits)  { level: 0 | 1 | 2, text, more, look, to, exit, color, map } | null: 0 — чем заняться, 1 — предупреждение, 2 — тревога;
 *                          look — куда глянуть камере, to — куда ведёт стрелка, exit — она ведёт к этому выходу, color — её цвет, more — вторая строка, map — касание открывает карту.
 *                          seen(p) — видна ли клетка: врага, которого не видит никто, экран не выдаёт. chosen — локация, выбранная игроком,
 *                          exits — Combat.exits(state), у увиденных устий ещё spotted: true; в локации строка ведёт домой
 * trailOf(exit)            как назвать выход: { name, note, color }. Где герой был — имя; устье видел — примета словами; иначе только «Тропа на север»
 * awayNews(ev)             строки «Пока тебя не было» из события away: [заголовок, что случилось]; null — говорить не о чем
 * fell(ids)                кто из стражи лежит: «Тихон и Марта сбиты с ног»
 * placeName(id)            имя места: 'camp' или id локации. Показывать, только если герой там был или входит
 * HERBS, LANDS             слова и цвета трав, цвета локаций; side8(from, to) — одна из восьми сторон
 * ROLES, squads(state, seen)  отряды налёта, которых ещё не видно: [{ role, name, x, y, zone, color, k }] — на каждого стрелка у края; color — цвет локации-источника, если герой там был,
 *                          k — который по счёту на той же дороге. flankNews(state, squads) — строка об обходе и гостях из локаций, '' — сказать нечего
 * strip(state, own)       те же отметки короткими словами для строки во время волны и ещё чай, пока есть кого ждать в подмогу
 * help(state)             что выполнено для подмоги к этой волне: [{ id, ok, run }]; null — оба уже пришли
 * trackersNews({ n, late }) волки идут за героем: строка сразу при выходе
 * marks(state, own)       отметки волны [{ id, name, ok }]; tally(own, state, events) — свой счёт экрана, пока логика их не ведёт
 * nextXp(state), byLevel(table, level), levelNews(was, now, about, feat) — уровни 9–12 на экране
 * potView(pot, turn)       имя рисунка котелка
 * brews(state)             чаи, которые можно сварить сейчас: [{ herbs, tea, name, short, about }]; котелок занят — пусто
 * call(state)              { text, no } — подпись кнопки дракошки и почему нельзя (null — можно). Старое состояние без camp.call — нельзя
 * flight(camp, hero, from) куда дракошке лететь в этот ход: { x, y, lift } | null; from — откуда он возвращается (опустил героя); gate — откуда влетает на карту биома.
 *                          На обратном пути героя и котелок собой не закрывает: держится сбоку
 * glide(at, v, to, time, dt) плавное движение к цели, которая может сдвинуться: [где, скорость]; wings(beat) — { frame: 1..4, bob } по фазе взмаха
 * group(points, reach)     соседние точки собрать в кучки [{ px, py, n, first }] — стрелки у края */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'), require('./camp.js'), require('./camp-items.js'));
  else root.CampView = factory(root.Rules, root.Camp, root.CampItems);
})(typeof self !== 'undefined' ? self : this, function (R, Camp, CampItems) {
  'use strict';

  const C = R.CAMP;
  const FROM = { n: 'с севера', ne: 'с северо-востока', e: 'с востока', se: 'с юго-востока', s: 'с юга', sw: 'с юго-запада', w: 'с запада', nw: 'с северо-запада' };
  const AT = { n: 'на севере', ne: 'на северо-востоке', e: 'на востоке', se: 'на юго-востоке', s: 'на юге', sw: 'на юго-западе', w: 'на западе', nw: 'на северо-западе' };
  const TO = { n: 'на север', ne: 'на северо-восток', e: 'на восток', se: 'на юго-восток', s: 'на юг', sw: 'на юго-запад', w: 'на запад', nw: 'на северо-запад' };
  const TURN = { n: -90, ne: -45, e: 0, se: 45, s: 90, sw: 135, w: 180, nw: -135 }; // поворот стрелки, смотрящей вправо
  const NAMES = { mint: ['Мятный', 'лишний шаг'], honey: ['Медовый', 'лечит'], glow: ['Светлый', 'видно дальше'],
    bark: ['Терпкий', 'защита'], pepper: ['Жгучий', 'огонь'], moon: ['Лунный', 'крит'], iron: ['Железный', 'от стрел'], rusk: ['Сухарный', 'запас'],
    honey_mint: ['Бодрящий', 'шаг, лечит'], glow_mint: ['Зоркий', 'шаг, свет'], glow_honey: ['Янтарный', 'лечит, свет'] };
  /* Остальные смеси зовутся по обеим травам: «Мятно-терпкий». */
  for (const id of Object.keys(C.teas)) if (!NAMES[id]) {
    const [a, b] = id.split('_').map((h) => NAMES[h]);
    NAMES[id] = [a[0].slice(0, -2) + (a[0] === 'Жгучий' ? 'е-' : 'о-') + b[0].toLowerCase(), a[1] + ', ' + b[1]];
  }
  /* Что даст чай — словами из чисел правил. */
  const effect = ({ step, ac, heal, every, sight, hit, guard, burn, crit, tough, temp }) => [step && `Раз в ${turns(step)} ваш шаг не тратит ход. Защита стражи +${ac}.`,
    heal && `Раз в ${turns(every)} лечит вас и стражу на ${heal}.`, sight && `Видно на ${sight} клетки дальше, вы и стража попадаете чаще: +${hit}.`,
    guard && `Ваша защита +${guard}.`, burn && `Ваши удары добавляют ${burn[0]}к${burn[1]} огнём.`,
    crit && (crit <= 2 ? 'Удар по врагу, который вас не заметил, — крит, если не выпала единица.' : `По врагу, который вас не заметил, крит при броске от ${crit}.`),
    tough && `Стрелы и броски ранят вас слабее на ${tough}.`, temp && `Сразу даёт ${temp} временного здоровья: раны сначала снимают его.`].filter(Boolean).join(' ');
  const HERBS = { mint: { name: 'мята', of: 'мяты', color: '#8ff0b0' }, honey: { name: 'дикий мёд', of: 'мёда', color: '#ffc94d' }, glow: { name: 'светящийся гриб', of: 'грибов', color: '#7fe4ea' },
    bark: { name: 'горькая кора', of: 'коры', color: '#c99a6a' }, pepper: { name: 'жгучий корень', of: 'корня', color: '#ff8a5c' }, moon: { name: 'лунный цвет', of: 'лунного цвета', color: '#c4c8ff' },
    iron: { name: 'железный мох', of: 'железного мха', color: '#a8bccb' }, rusk: { name: 'сухарь', of: 'сухарей', color: '#e8c98a' } };
  const LANDS = { ...Object.fromEntries(Object.entries(C.biomes).map(([id, { herb }]) => [id, HERBS[herb].color])), nest: '#ffb38a', camp: '#8ff0b0' };
  const UNKNOWN = '#d8c9a4'; // тропа, по которой герой ещё не ходил
  /* Приметы устья: что видно и слышно, но не имя. */
  const HINTS = {
    meadow: 'мокрая трава, кто-то квакает', cliffs: 'голый камень, гудит ветер', lowland: 'сыро, во мху светятся грибы', forest: 'толстые корни, далёкий вой',
    glass: 'под ногами битое стекло', chapel: 'холодная вода, гулкий звон', quarry: 'рельсы в каменной пыли', outpost: 'рваное знамя, стук барабана',
  };
  const placeName = (id) => (id === C.secret.id ? C.secret : C.biomes[id] || { name: 'Лагерь' }).name;
  const known = (s, id) => s.camp.seen.includes(id);
  const SIGN8 = Object.fromEntries(['n↑', 'ne↗', 'e→', 'se↘', 's↓', 'sw↙', 'w←', 'nw↖'].map((q) => [q.slice(0, -1), q.slice(-1) + '\uFE0E'])); // FE0E — знаком, а не картинкой
  const trailOf = (q) => (q.to === 'camp' ? { name: 'Домой, в лагерь', note: '', color: LANDS.camp } : q.seen ? { name: q.name || placeName(q.to), note: '', color: LANDS[q.to] }
    : { name: 'Тропа ' + (TO[q.at] || 'дальше'), note: (q.spotted && HINTS[q.to]) || '', color: UNKNOWN });
  const SIDES8 = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'];
  const side8 = (from, to) => SIDES8[(Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) + 8) % 8];
  const CALL_FROM = 6; // ближе к котелку дракошку не зовут

  const ROLES = { wedge: 'Клин', flank: 'Обход', archers: 'Стрелки', crawlers: 'Ползуны', wolf: 'Волки' };

  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  function sideTo(from, to) {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'e' : 'w') : dy > 0 ? 's' : 'n';
  }
  /* 1 ход, 2 хода, 5 ходов. */
  const turns = (n) => n + ' ' + (n % 100 > 10 && n % 100 < 20 ? 'ходов' : n % 10 === 1 ? 'ход' : n % 10 > 1 && n % 10 < 5 ? 'хода' : 'ходов');
  const paces = (n) => n + ' ' + (n % 100 > 10 && n % 100 < 20 ? 'шагов' : n % 10 === 1 ? 'шаг' : n % 10 > 1 && n % 10 < 5 ? 'шага' : 'шагов');
  const abroad = (s) => !!s.place && s.place !== 'camp';
  const TEAS = Object.fromEntries(Object.entries(NAMES).map(([id, [name, short]]) => [id, { name, short, about: effect(C.teas[id]) }]));
  const total = () => C.raid.waves.length + 1; // пятая — финал
  const raiders = (s) => s.enemies.filter((e) => e.raid !== undefined).length + s.camp.raid.coming.length;

  function status(s) {
    const { raid, pot, tea, herbs } = s.camp;
    const own = s.camp.seen.map((id) => (C.biomes[id] || {}).herb); // травы посещённых мест видны и пустыми
    const kept = Object.keys(HERBS).filter((id) => herbs[id] > 0 || own.includes(id));
    const shown = kept.length > 4 ? kept.filter((id) => herbs[id] > 0) : kept; // места мало: пустые прячем
    return {
      raid: raid.active && abroad(s) ? { big: 'Налёт идёт', small: FROM[raid.side], tone: 'bad', turn: TURN[raid.side] }
        : raid.active ? { big: 'Врагов: ' + raiders(s), small: FROM[raid.side], tone: 'bad', turn: TURN[raid.side] }
        : { big: 'Налёт: ' + Math.max(0, raid.inTurns), small: FROM[raid.side], tone: raid.inTurns <= C.raid.warn ? 'warn' : '', turn: TURN[raid.side] },
      pot: { lives: pot.lives, max: C.pot.lives, tone: pot.threat ? 'bad' : pot.ready ? 'good' : '',
        small: pot.threat ? 'под ударом' : pot.ready ? 'чай готов' : pot.brewing ? 'варится: ' + pot.brewing.left : pot.lives < C.pot.lives ? 'треснул' : 'пуст' },
      herbs: { list: shown.map((id) => ({ id, n: herbs[id] || 0 })), small: shown.length ? '' : 'трав нет', tone: shown.length > 4 ? 'many' : shown.length === 4 ? 'four' : shown.length ? '' : 'none' },
      tea: tea ? { big: TEAS[tea].name, small: TEAS[tea].short, tone: 'good' } : { big: 'Чая нет', small: 'ещё не пили', tone: '' },
    };
  }

  function goal(s, seen = () => true, chosen = null, exits = []) {
    const { raid, pot } = s.camp;
    const { hero } = s;
    const far = dist(hero, pot);
    if (s.over) return null;
    if (abroad(s)) return homeward(s, exits);
    if (pot.threat) return { level: 2, look: pot, text: far > 2 ? 'Котелок под ударом! До него шагов: ' + far : 'Замах на котелок! Бейте или толкайте' };
    if (raid.active) {
      const close = s.enemies.some((e) => e.raid !== undefined && dist(e, pot) <= 4 && seen(e));
      if (close && far > 5) return { level: 1, look: pot, text: 'Враги у котелка! До него шагов: ' + far };
      return raid.n === 1 ? { level: 0, text: 'Не дайте опрокинуть котелок' } : null;
    }
    if (raid.inTurns <= C.raid.warn) return { level: 1, look: pot, text: 'Налёт ' + FROM[raid.side] + ' через ' + turns(raid.inTurns) + (far > 5 ? '. Пора к котелку' : ''), more: flankNews(s, raid.squads || [], true) };
    return { level: 0, map: exits.length > 0, ...guide(s, chosen, exits) };
  }
  /* В локации: дорога домой, а в налёт — тревога. Из Гнезда — туда, откуда пришёл. */
  function homeward(s, exits) {
    const { raid, bushes } = s.camp;
    const exit = exits.find((q) => q.to === 'camp') || exits[0];
    const home = exit && exit.to !== 'camp' ? 'Обратно' : 'Домой';
    const way = exit && exit.way !== null ? ', ' + paces(exit.way) : '';
    const to = exit ? { to: { x: exit.x, y: exit.y }, exit: exit.to, color: LANDS.camp } : {};
    if (raid.active) return { level: 2, map: true, text: 'Лагерь атакуют, ' + home.toLowerCase() + way, more: '', ...to };
    if (raid.inTurns <= C.raid.warn) return { level: 1, map: true, text: 'Налёт ' + FROM[raid.side] + ' через ' + turns(Math.max(0, raid.inTurns)), more: home.toLowerCase() + way, ...to };
    const left = bushes.filter((b) => !b.picked);
    const herbs = !bushes.length ? '' : left.length ? ': осталось ' + HERBS[left[0].herb].of + ', кустов: ' + left.length : ': травы собраны';
    return { level: 0, map: true, text: home + way, more: placeName(s.place) + herbs, ...to };
  }
  const FELL = { tikhon: ['Тихон', 'сбит'], marta: ['Марта', 'сбита'], osip: ['Осип', 'сбит'] };
  /* Кто из стражи лежит: «Тихон сбит с ног», «Тихон и Марта сбиты с ног». */
  function fell(ids) {
    const list = ids.map((id) => FELL[id]).filter(Boolean);
    return list.length > 1 ? list.slice(0, -1).map(([name]) => name).join(', ') + ' и ' + list[list.length - 1][0] + ' сбиты с ног' : (list[0] || FELL.tikhon).join(' ') + ' с ног';
  }
  function awayNews({ turns: gone, tipped, down, fallen = [], won, foes }) {
    const list = [tipped && 'котелок опрокинут', down && fell(fallen), won && 'стража отбила налёт', !won && foes > 0 && 'налёт идёт, врагов: ' + foes].filter(Boolean);
    return list.length ? ['Пока тебя не было: ' + list.join(', ') + '.', turns(gone)] : null;
  }
  const trackersNews = ({ n, late }) => (n > 1 ? (late ? `Волки бегут за вами: ${n}. Скоро будут в лагере` : `Волки взяли ваш след: ${n}. Придут с налётом`)
    : late ? 'Волк бежит за вами. Скоро будет в лагере' : 'Волк взял ваш след. Придёт с налётом');
  function squads(s, seen = () => true) {
    const { raid } = s.camp;
    if (s.over || !raid.squads) return [];
    const hidden = raid.squads.filter((q) => !raid.active || !s.enemies.some((e) => e.raid !== undefined && e.band === q.id && seen(e)))
      .filter((q) => !raid.active || raid.coming.some((c) => c.band === q.id) || s.enemies.some((e) => e.raid !== undefined && e.band === q.id));
    const role = (q) => (q.track ? 'wolf' : q.role);
    return hidden.map((q, i) => ({ role: role(q), name: ROLES[role(q)], x: q.x, y: q.y, zone: q.zone, color: q.zone && known(s, q.zone) ? LANDS[q.zone] : '#ff9a3d',
      k: hidden.slice(0, i).filter((p) => p.x === q.x && p.y === q.y).length }));
  }
  function flankNews(s, all, brief = false) { // brief — для строки цели: при волках чужих тварей называет только стрелка
    const list = all.filter((q) => !q.track);
    const wolves = all.find((q) => q.track);
    const flank = list.find((q) => q.role === 'flank');
    const guest = list.find((q) => q.zone);
    const main = list.find((q) => q.role !== 'flank') || {};
    const other = list.find((q) => q.role !== 'flank' && q.side !== main.side);
    const round = flank && flank.side !== (list.find((q) => q !== flank) || {}).side;
    const both = wolves && round && wolves.side === flank.side;
    return [wolves && (both ? 'волки и обход ' : 'волки ') + FROM[wolves.side], round && !both && 'обход ' + FROM[flank.side], other && 'и ' + FROM[other.side], guest && !(brief && wolves) && (known(s, guest.zone) ? 'с ними твари: ' + placeName(guest.zone) : 'с ними чужие твари ' + FROM[guest.side])].filter(Boolean).join(', ');
  }
  /* Спокойное время: чай, травы в сумке, а потом — куда идти. Не хоженые тропы раньше прочих, ближние вперёд. */
  function guide(s, chosen, exits) {
    const { hero, camp: { pot } } = s;
    const home = dist(hero, pot) > 2 ? { to: pot } : {};
    const sign = (q) => SIGN8[side8(hero, q)] + (q.seen ? ' ' + q.name : '');
    const toward = (q, more) => {
      const { name, note, color } = trailOf(q);
      return { text: name + (q.way === null ? '' : ' — ' + paces(q.way)), more: note || more, to: { x: q.x, y: q.y }, exit: q.to, color };
    };
    if (pot.ready) return { text: 'Чай готов: выпейте у котелка', more: '', ...home };
    const picked = exits.find((q) => q.to === chosen);
    if (picked) return toward(picked, !picked.seen ? 'вы там ещё не были' : picked.left ? 'осталось ' + HERBS[picked.herb].of + ', кустов: ' + picked.left : 'травы там собраны');
    const next = exits.find((q) => q.way !== null && !q.seen) || exits.find((q) => q.way !== null && q.left > 0);
    if (worthBrewing(s)) return { text: dist(hero, pot) > 2 ? 'Травы в сумке: котелок ' + AT[side8(hero, pot)] : 'Сварите чай в котелке', more: next ? 'дальше: ' + sign(next) : '', ...home };
    if (next) return toward(next, next.seen ? 'осталось ' + HERBS[next.herb].of + ', кустов: ' + next.left : 'вы там ещё не были');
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
  const marks = (state, own) => { const m = { ...freshMarks(), ...own, ...state.camp.round }; if (state.camp.allies.some((a) => a.lost)) m.guards = false; return Object.keys(MARKS).map((id) => ({ id, name: MARKS[id], ok: !!m[id] })); };

  const SHORT = { pot: 'Котелок цел', guards: 'Стража цела', herb: 'Ингредиент' };
  const help = (state) => Camp.progress(state.camp);
  function strip(state, own) {
    const tea = (help(state) || []).find((q) => q.id === 'tea');
    return [...marks(state, own).map((q) => ({ ...q, name: SHORT[q.id] })), ...(tea ? [{ id: 'tea', name: 'Чай сварен', ok: tea.ok }] : [])];
  }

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

  function potView(pot, turn) {
    if (pot.lives <= 0 || (pot.tippedAt !== null && turn - pot.tippedAt < 2)) return 'pot_tipped';
    if (pot.brewing || pot.ready) return 'pot_brewing';
    return pot.lives < C.pot.lives ? 'pot_cracked' : 'pot';
  }

  /* «Кружка дракошки»: сколько даст герою. */
  function mugged(s, tea) {
    const his = CampItems.teaFor(s, tea);
    return his === tea ? {} : { about: effect(his) + (tea.heal || tea.hit ? ' Прибавка от кружки — только вам.' : '') };
  }
  function brews(s) {
    const { pot } = s.camp;
    return pot.brewing || pot.ready ? [] : Camp.recipes(s.camp).map((q) => ({ ...q, ...TEAS[q.tea], ...mugged(s, C.teas[q.tea]) }));
  }

  function call(s) {
    const c = s.camp.call;
    if (!c) return { text: 'Дракошка', no: 'Сейчас дракошка не прилетит' };
    if (c.phase === 'to') return { text: 'Летит: ' + c.left, no: 'Дракошка уже летит к вам' };
    if (c.phase === 'back') return { text: 'Вернётся: ' + c.left, no: 'Дракошка возвращается на место' };
    if (!c.ready) return { text: 'Дракошка', no: 'Дракошка уже прилетал. Снова сможет после налёта' };
    return { text: 'Позвать', no: !abroad(s) && dist(s.hero, s.camp.pot) <= CALL_FROM ? 'Лагерь рядом. Дракошку зовут издалека' : null };
  }
  /* Летящий закрывает собой клетку выше и край следующей. Ближайшее место в том же ряду, откуда не закрыт никто из keep. */
  const WIDE = 1.3;
  function aside(at, keep) {
    const near = keep.filter((p) => p.y > at.y - 1.95 && p.y < at.y - 0.05);
    const free = (x) => near.every((p) => Math.abs(p.x - x) > WIDE - 1e-6);
    return [at.x, ...near.flatMap((p) => [p.x - WIDE, p.x + WIDE])].filter(free).sort((a, b) => Math.abs(a - at.x) - Math.abs(b - at.x))[0];
  }
  function flight(camp, hero, from, gate) {
    const { call: c } = camp;
    const a = camp.allies.find((q) => q.type === 'drake');
    if (!c || !c.phase || !a) return null;
    const back = c.phase === 'back';
    const k = Math.min(1, Math.max(0, back ? 1 - (c.left - 1) / C.call.back : 1 - c.left / C.call.to)); // назад — на шаг вперёд: сразу в путь
    const [p, q] = back ? [from || a, a] : [gate || a.post, hero];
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

  return { strip, help, trackersNews, FROM, AT, TO, TURN, TEAS, HERBS, LANDS, HINTS, ROLES, squads, flankNews, trailOf, side8, placeName, paces, fell, awayNews, CALL_FROM, byLevel, nextXp, levelNews, MARKS, freshMarks, tally, marks, sideTo, turns, total, status, goal, potView, brews, call, flight, glide, wings, group };
});
