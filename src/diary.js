/* Дневник между забегами: прочитанные записки, встреченные и побеждённые враги. Договор — docs/diary.md.
 * Чистые функции: ни экрана, ни хранилища, вход не меняется. Текст в хранилище кладёт platform.js.
 * Браузер: глобал Diary (после rules и reading). Node: require('./diary.js').
 *
 * ДНЕВНИК { v, notes: [id], foes: { вид: { met, open, beaten, lost } }, fresh: [метка] }
 *   met — герой видел его раскрытым; open — побеждён хоть раз, приёмы открыты; beaten — сколько раз побеждён;
 *   lost — сколько раз погубил героя; fresh — ещё не просмотренное: 'note:id' или 'foe:вид'
 *
 * empty()                     пустой дневник
 * parse(text)                 из хранилища; null, битое, чужое и старое ошибки не дают: берётся всё, что годится
 * serialize(diary)            текст для хранилища
 * record(diary, { before, after, events, was, now })  после каждого действия и при входе в забег
 *   before, after — состояния боя; was, now — Combat.visible для них. Ничего нового — возвращает тот же объект
 * known(diary), unread(diary) id прочитанных (для Combat.createRun) и непрочитанных записок; сперва сюжет, по порядку
 * sections(diary)             всё для показа, см. у функции
 * hasNew(diary), seen(diary, section?)  точка «новое» и её снятие: по разделу или целиком */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'), require('./reading.js'));
  else root.Diary = factory(root.Rules, root.Reading);
})(typeof self !== 'undefined' ? self : this, function (R, Reading) {
  'use strict';

  const VERSION = 1;
  const LIMIT = 999999;

  // ---------- карточки ----------

  /* line — видно после встречи; moves и answer — после победы. secret — до встречи в дневнике нет и строки. */
  const card = (group, name, floors, line, moves, answer, more = {}) => ({ group, name, floors, line, moves, answer, ...more });
  const CARDS = {
    rats: card('foes', 'Крысы', [1, 5], 'Мелкие, зато приходят стаей.',
      'Обходят и занимают путь назад. Уклоняются от стрел. Сбегаются на свежий труп и лечатся им.',
      'Встаньте в проход, бейте вблизи. Труп отвлечёт всю стаю.'),
    skeleton_archer: card('foes', 'Скелет-лучник', [1, 5], 'Стреляет издалека.',
      'Прячется за щитоносцем. Иногда уклоняется от стрел. Зоркий стреляет из темноты.',
      'Уйдите за угол или подойдите вплотную: вблизи целится хуже.'),
    slime: card('foes', 'Слизень', [2, 3], 'Медленный: ходит через ход.',
      'От сильного удара делится надвое. Может перекрыть проём у вас за спиной.',
      'Ударьте и отойдите. Бейте слабее или сразу насмерть.'),
    mimic: card('foes', 'Мимик', [2, 4], 'Притворяется сундуком, дверью или шкафом.',
      'Хватает и держит: чтобы уйти, надо вырваться.',
      'Смотрите, на месте ли вещь: сундук в коридоре подозрителен. Луком или копьём проверьте издали.', { sprite: 'mimic_chest' }),
    shieldbearer: card('foes', 'Щитоносец', [2, 4], 'Закрыт щитом спереди.',
      'Прикрывает стрелков, толкает под чужой удар. Может поменяться с вами местами.',
      'Бейте сбоку и сзади. Не стойте у ям, огня и отметок.'),
    shaman: card('foes', 'Шаман', [3, 5], 'Держится позади и помогает своим.',
      'Лечит и усиливает бойцов. Молния бьёт туда, куда вы отходите. Рядом с вами меняется местами со своим.',
      'Уйдите с отметок. Его убейте первым.'),
    brute: card('foes', 'Громила', [3, 5], 'Замахивается долго, бьёт страшно.',
      'Удар дубиной по отмеченным клеткам, своих тоже заденет. Толстая шкура смягчает ваши удары.',
      'Отойдите с отметок. Промахнётся и откроется: тогда бейте.'),
    ghost: card('foes', 'Призрак', [4, 5], 'Проходит сквозь стены.',
      'Ждёт в стене и нападает, когда вы заняты. Раз за бой проходит сквозь вас и бьёт в спину.',
      'В стене его не ранить. Бейте, когда выйдет.'),
    larva: card('foes', 'Личинка', [2, 5], 'Слабая, но их целая кучка.',
      'Забивает проход. У трупа окукливается в жука. Убитая едкая раздувается и через ход лопается.',
      'Толкните: сдвинется весь ряд. Бочка проходит насквозь. Трупы сжигайте. От раздутой отойдите.'),
    raider: card('foes', 'Налётчица', [2, 4], 'Быстрая и нетерпеливая.',
      'Заметив вас, сразу прыгает, даже через пропасть. Бьёт и отбегает, потом переводит дух.',
      'Сойдите с отмеченной клетки: промахнётся и откроется. Догоняйте, пока отдыхает.'),
    hookman: card('foes', 'Крючник', [3, 5], 'Раскручивает крюк на верёвке.',
      'Сразу бросает крюк по прямой и подтягивает себя к вам, даже над пропастью. Потом отходит.',
      'Уйдите с линии: пролетит мимо и откроется, а если дальше пропасть, упадёт.'),
    spiderling: card('foes', 'Паучок', [5, 5], 'Выбрался из кокона Пряхи.',
      'Лезет из лопнувших коконов, когда Пряха ранена. В первый ход не нападает.',
      'Бейте сразу, пока не двинулся. Не давайте им собраться.'),
    cocoon: card('foes', 'Кокон', [2, 5], 'Не двигается и не бьёт. Пока.',
      'Через несколько ходов из него выходит жук.', 'Разбейте раньше.'),
    beetle: card('foes', 'Жук', [2, 5], 'Бывшая личинка, крепкая и злая.',
      'Просто бьёт, зато больно. Панцирь держит удар.', 'Не дайте личинке дойти до трупа, и жука не будет.'),

    rat_mother: card('elites', 'Крысиная мать', [2, 4], 'Живёт в логове среди нор.',
      'Таранит по прямой. Зовёт крыс, ныряет в норы, от стрел уходит под землю.',
      'Уйдите с линии: врежется и откроется. Норы завалите ударом.'),
    garrick: card('elites', 'Гаррик', [2, 4], 'Вор. Берегите зелья.',
      'Издали бросает ножи, вблизи пускает дым и отскакивает. Раненый предлагает сделку.',
      'К ножам шагните навстречу. Из дыма выйдите: в нём трудно попасть.'),
    sister_needle: card('elites', 'Сестра Игла', [2, 4], 'Там, где она, на полу капканы.',
      'После двух выстрелов меняет место. Ставит капканы там, куда вы отступаете.',
      'Зажмите в углу или толкните на её же капкан.'),
    mute_guard: card('elites', 'Немой Страж', [2, 4], 'Стоит среди одинаковых статуй.',
      'Повторяет ваше последнее действие: удар, толчок, выстрел, ожидание.',
      'Закончите чем-нибудь слабым, а потом бейте.'),
    morn_blade: card('elites', 'Близнецы Морн', [2, 4], 'Один с клинком, другой с луком.',
      'Если погиб один, через 3 хода второй его поднимет.',
      'Раньте обоих поровну и добейте почти разом. Или сожгите тело.'),
    anselm: card('elites', 'Голодный Ансельм', [2, 4], 'После него остаются обглоданные кости.',
      'Ест трупы: лечится и растёт. Спорит за них с крысами.',
      'Сожгите трупы или уведите его от них. Можно откупиться зельем.'),
    cooper_rum: card('elites', 'Бочкарь Рум', [2, 4], 'Вокруг него лужи масла.',
      'Катает бочки по прямой и поджигает масло факелом.',
      'Разбейте бочку рядом с ним, толкните её обратно или загоните его в огонь.'),
    blind_widow: card('elites', 'Слепая Вдова', [2, 4], 'Не видит вас, но слышит.',
      'Идёт на шум и бьёт очень больно.',
      'Замрите, и потеряет. Сломайте ящик в стороне и бейте со спины.'),

    boss: card('bosses', 'Цепной Палач', [5, 5], 'Хозяин арены, прикован цепями.',
      'Простых ударов нет, каждый видно заранее. Крутит цепь, тянет ею, бросает жаровню, прыгает. Раненый срывается с цепей.',
      'Уходите с отметок. После прыжка он открыт. Без цепей быстрее, но защита слабее.'),
    spinner: card('bosses', 'Пряха', [5, 5], 'Ткёт паутину по всей арене.',
      'Плюёт паутиной, жалит ядом и отскакивает. Уходит на потолок. Из коконов лезут паучата.',
      'Сожгите паутину под ней: упадёт и откроется. Где упадёт, подскажет тень.'),
    alchemist: card('bosses', 'Алхимик', [5, 5], 'Вокруг него колбы и больные крысы.',
      'Бросает кислоту, огонь и дым. Толкает и меняется с вами местами. Раненый пьёт зелье: быстрее, но теряет здоровье.',
      'Толкните его в его же лужу. Разбейте стеллаж с колбами.'),
    microbe: card('bosses', 'Микроб', [5, 5], 'Вырос из чужой простуды.',
      'Плюёт заразой и появляется из заражённых клеток. Раненый делится.',
      'Уходите с отметок. Огонь дракошки выжигает заразу.', { secret: true }),
  };
  const GROUPS = { foes: 'Враги', elites: 'Элиты', bosses: 'Боссы' };
  /* Двое на одной карточке: победа — когда не осталось ни одного. */
  const SAME = { morn_bow: 'morn_blade' };
  const own = (o, key) => Object.prototype.hasOwnProperty.call(o, key);
  const kindOf = (type) => (own(SAME, type) ? SAME[type] : own(CARDS, type) ? type : null);
  /* Урон без номера врага, который всё же чей-то. Чьи рана, огонь и лужа, скажет поле by события; рана — запас для старых сохранений. */
  const CAUSES = { acid: 'larva', infection: 'microbe', wound: 'mimic' };
  const OWN = new Set(['split', 'dream', 'story']); // spawn cause: остальные пришли по зову, за них не награждают

  // ---------- хранение ----------

  const empty = () => ({ v: VERSION, notes: [], foes: {}, fresh: [] });
  const count = (n) => (Number.isFinite(n) && n > 0 ? Math.min(LIMIT, Math.floor(n)) : 0);
  const isMap = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
  const blank = () => ({ met: false, open: false, beaten: 0, lost: 0 });

  function parse(text) {
    let raw = null;
    try { raw = JSON.parse(text); } catch { return empty(); }
    if (!isMap(raw)) return empty();
    const out = empty();
    if (Array.isArray(raw.notes)) out.notes = Reading.NOTES.map((n) => n.id).filter((id) => raw.notes.includes(id));
    if (isMap(raw.foes)) {
      for (const id of Object.keys(CARDS)) {
        const f = own(raw.foes, id) ? raw.foes[id] : null;
        if (!isMap(f)) continue;
        const beaten = count(f.beaten);
        const lost = count(f.lost);
        const open = f.open === true || beaten > 0;
        if (open || lost || f.met === true) out.foes[id] = { met: true, open, beaten, lost };
      }
    }
    if (Array.isArray(raw.fresh)) {
      const real = new Set([...out.notes.map((id) => 'note:' + id), ...Object.keys(out.foes).map((id) => 'foe:' + id)]);
      out.fresh = [...new Set(raw.fresh)].filter((key) => real.has(key));
    }
    return out;
  }
  const serialize = (diary) => JSON.stringify(diary);

  // ---------- запись ----------

  /* Призванные, приплод и осколки: карточку открывают, в счёт побед не идут — как и в счёте забега. */
  function extra(e) {
    if (e.bit || e.brood !== undefined || e.summoned) return true;
    const st = R.ENEMIES[e.type];
    return e.xp === 0 && !(st && st.xp === 0);
  }

  function record(diary, { before, after, events = [], was = null, now = null }) {
    let foes = diary.foes;
    let notes = diary.notes;
    const news = [];
    const change = (id, more) => {
      const old = foes[id] || blank();
      const next = { ...old, met: true, ...more(old) };
      if (Object.keys(next).every((key) => next[key] === old[key])) return;
      if (!old.met || next.open !== old.open) news.push('foe:' + id);
      foes = { ...foes, [id]: next };
    };
    const meet = (type) => { const id = kindOf(type); if (id) change(id, () => ({})); };
    const lit = (mask, p) => !!mask && mask[p.y * after.map.w + p.x] === 1;

    const old = new Map((before ? before.enemies : []).map((e) => [e.id, e]));
    const live = new Map(after.enemies.map((e) => [e.id, e]));
    const born = new Map(events.filter((e) => e.kind === 'spawn').map((e) => [e.who, e]));
    const shown = new Set(events.filter((e) => e.kind === 'reveal').map((e) => e.who));
    /* Притворяется и не раскрылся: для дневника его нет, что бы ни случилось. */
    const masked = (id) => {
      const [a, b] = [old.get(id), live.get(id)];
      return !shown.has(id) && !!((a && a.disguised) || (b && b.disguised));
    };

    if (was) for (const e of old.values()) if (!e.disguised && lit(was, e)) meet(e.type);
    for (const e of live.values()) if (!e.disguised && !masked(e.id) && lit(now, e)) meet(e.type);

    const paired = new Set();
    const win = (id, unit) => {
      const kind = kindOf(unit.type);
      if (!kind || masked(id)) return;
      if (Object.values(SAME).includes(kind)) {
        if (paired.has(kind) || after.enemies.some((e) => kindOf(e.type) === kind)) return;
        paired.add(kind);
      }
      if (unit.bit) return; // осколок — ещё не победа над целым
      const more = extra(unit) ? 0 : 1;
      change(kind, (f) => ({ open: true, beaten: count(f.beaten + more) }));
    };
    let wound = null;
    /* Чей капкан сработал: поле by у предмета или событие, которым его поставили в этот же ход. */
    const trapper = (at) => {
      const laid = events.find((q) => q.kind === 'snare_set' && q.cells.some((c) => c.x === at.x && c.y === at.y));
      const trap = before && before.map.objects && before.map.objects.find((o) => o.type === 'snare_trap' && o.x === at.x && o.y === at.y);
      return laid ? laid.who : trap ? trap.by : undefined;
    };
    let trapBy;
    for (const ev of events) {
      if (ev.kind === 'reveal' && (lit(was, ev) || lit(now, ev))) meet((live.get(ev.who) || old.get(ev.who) || { type: 'mimic' }).type);
      else if (ev.kind === 'read' && own(Reading.BY_ID, ev.id) && !notes.includes(ev.id)) {
        notes = [...notes, ev.id];
        news.push('note:' + ev.id);
      } else if (ev.kind === 'snare' && ev.who === 'hero') trapBy = trapper(ev);
      else if (ev.kind === 'damage' && ev.target === 'hero') wound = ev.cause === 'snare' && trapBy !== undefined ? { ...ev, who: trapBy } : ev;
      else if (ev.kind === 'death' && ev.who !== 'hero') {
        const kind = kindOf(ev.type);
        const witnessed = lit(was, ev) || lit(now, ev);
        if (!kind || masked(ev.who) || !(witnessed || (foes[kind] && foes[kind].met))) continue;
        if (witnessed) meet(ev.type);
        const birth = born.get(ev.who);
        const unit = old.get(ev.who) || { xp: 1, brood: birth && !OWN.has(birth.cause) ? 0 : undefined, bit: !!birth && birth.type === 'microbe' && birth.cause === 'split' };
        win(ev.who, { ...unit, type: ev.type });
      } else if (ev.kind === 'deal' && ev.accepted && old.has(ev.who)) win(ev.who, old.get(ev.who));
      else if (ev.kind === 'end' && ev.result === 'lose' && wound) {
        const killer = typeof wound.who === 'number' ? live.get(wound.who) || old.get(wound.who) || born.get(wound.who) : null;
        // Старое сохранение не помнит, кто ранил, мимик или Пряха: рядом с Пряхой не гадаем.
        const unsure = !wound.by && wound.cause === 'wound' && [...old.values(), ...live.values()].some((e) => e.type === 'spinner');
        const kind = unsure ? null : kindOf(killer ? killer.type : wound.by || CAUSES[wound.cause]);
        const blind = !killer && !wound.by && kind === 'mimic' && !(foes.mimic && foes.mimic.met); // рана от того, кого не разглядели
        if (kind && !blind && !(killer && masked(wound.who))) change(kind, (f) => ({ lost: count(f.lost + 1) }));
      }
    }
    if (foes === diary.foes && notes === diary.notes) return diary;
    return { ...diary, notes, foes, fresh: [...new Set([...diary.fresh, ...news])] };
  }

  // ---------- показ ----------

  const known = (diary) => Reading.NOTES.filter((n) => diary.notes.includes(n.id)).map((n) => n.id);
  const unread = (diary) => [...Reading.NOTES].sort((a, b) => !!b.story - !!a.story)
    .filter((n) => !diary.notes.includes(n.id)).map((n) => n.id);

  const floorsOf = ([from, to]) => (from === to ? 'Этаж ' + from : `Этажи ${from}–${to}`);

  /* [{ id, title, note, isNew, rows }]. Строка записки: { id, known, isNew, title, form, text };
   * врага: { id, state: hidden | met | open, isNew, sprite, name, line, moves, answer, floors, beaten, lost }.
   * У неизвестного ни имени, ни текстов в данных нет, только силуэт и этажи. */
  function sections(diary) {
    const isNew = (key) => diary.fresh.includes(key);
    const noteRow = (n) => (diary.notes.includes(n.id)
      ? { id: n.id, known: true, isNew: isNew('note:' + n.id), title: n.title, form: Reading.FORMS[n.form], text: n.text }
      : { id: null, known: false, isNew: false });
    const foeRow = (id) => {
      const c = CARDS[id];
      const f = foes(id);
      const state = f.open ? 'open' : f.met ? 'met' : 'hidden';
      const row = { id, state, isNew: isNew('foe:' + id), sprite: c.sprite || id, name: '???', floors: floorsOf(c.floors), beaten: f.beaten, lost: f.lost };
      if (state !== 'hidden') Object.assign(row, { name: c.name, line: c.line });
      if (state === 'open') Object.assign(row, { moves: c.moves, answer: c.answer });
      return row;
    };
    const foes = (id) => diary.foes[id] || blank();
    const tale = Reading.NOTES.filter((n) => n.story).map(noteRow);
    const rest = Reading.NOTES.filter((n) => !n.story);
    const read = rest.map(noteRow).filter((r) => r.known);
    const wrap = (id, title, rows, got, all) => ({ id, title, note: `${got} из ${all}`, isNew: rows.some((r) => r.isNew), rows });
    const groups = Object.entries(GROUPS).map(([group, title]) => {
      const rows = Object.keys(CARDS).filter((id) => CARDS[id].group === group && !(CARDS[id].secret && !foes(id).met)).map(foeRow);
      return wrap(group, title, rows, rows.filter((r) => r.state !== 'hidden').length, rows.length);
    });
    return [wrap('story', 'История', tale, tale.filter((r) => r.known).length, tale.length),
      wrap('notes', 'Записки', read, read.length, rest.length), ...groups];
  }

  const sectionOf = (key) => {
    const [kind, id] = key.split(':');
    return kind === 'foe' ? CARDS[id].group : Reading.BY_ID[id].story ? 'story' : 'notes';
  };
  const hasNew = (diary) => diary.fresh.length > 0;
  function seen(diary, section = null) {
    const fresh = section ? diary.fresh.filter((key) => sectionOf(key) !== section) : [];
    return fresh.length === diary.fresh.length ? diary : { ...diary, fresh };
  }

  return { VERSION, CARDS, GROUPS, empty, parse, serialize, record, known, unread, sections, hasNew, seen, kindOf };
});
