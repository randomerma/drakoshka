/* Чтение записок на столах и в шкафах: тексты, выбор без повторов, проверка, исходы, эффекты. Договор — docs/reading.md.
 * Чистые функции: вход не меняется, случайность только от seed или от переданного rng { next() → 0..1 }.
 * Браузер: глобал Reading (после content, mapgen и rules, до combat). Node: require('./reading.js').
 *
 * СОСТОЯНИЕ чтения живёт в забеге (state.reading) и переживает JSON:
 *   { known: [id], read: [id], placed: [id], effects: [{ id, stat, left, fresh? }], planFloor, taleFloor }
 *   known — прочитанные в прошлых забегах, по дневнику: за забег список не меняется; read — прочитанные за этот забег; placed — лежат на этом этаже; planFloor — этаж, чей план уже открыт;
 *   taleFloor — этаж, где новая сюжетная записка уже выдана: больше одной на этаж не бывает.
 *
 * fresh(known = [])                        начало забега; known — Diary.known(дневник)
 * foesOf(plan)                             { вид: этаж } элит и босса забега из MapGen.runPlan: о чужих намёков не бывает
 * nextNote(seed, floor, reading, foes)     id следующей записки этажа или null, если кончились
 * place(seed, floor, map, beings, reading, foes)  новый этаж → { notes: [{ x, y, id }], table, reading }
 *   beings — враги этажа; table — { x, y } стола, который надо добавить на карту, или null
 * shelf(luck, seed, floor, reading, foes)  обыск шкафа, luck 0..1 → { id, reading }; id null — книги нет, искать как раньше
 * readable(objects)                        столы и шкафы, где есть что прочитать
 * prompt(hero, floor, id)                  надпись кнопки: { stat, name, dc, bonus, label, note }
 * resolve(reading, { hero, floor, id }, rng) → { reading, rerolls, throws, outcome, effect, replaced, gifts, mishap }
 *   throws — все броски по порядку (не последний — переброс «Везучего»); outcome — crit | success | fail | botch;
 *   effect — для success и fail, gifts — id даров на выбор для crit, mishap — беда для botch
 * takeGift(hero, reading, id, floor) → { hero, reading }
 * tick(reading)                            конец хода → { reading, heal, ended: [id] }
 * bonuses(reading)                         сумма действующего: { hit, contest, notice, calm }
 * describeEffect(effect)                   { id, name, good, left, text } для экрана
 * planOf(map, enemies)                     { cells, chests, lever, stairs } для дара «План этажа» */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'));
  else root.Reading = factory(root.MapGen, root.Rules);
})(typeof self !== 'undefined' ? self : this, function (M, R) {
  'use strict';

  const NUMBERS = R.READING;

  const STATS = { int: 'Интеллект', wis: 'Мудрость', cha: 'Харизма' };
  const OUTCOMES = { crit: 'Озарение!', success: 'Вы всё поняли', fail: 'Лучше бы не читали', botch: 'Беда!' };

  const EFFECTS = {
    insight: { stat: 'int', good: true, name: 'Слабые места' },
    clarity: { stat: 'wis', good: true, name: 'Ясность' },
    poise: { stat: 'cha', good: true, name: 'Уверенность' },
    headache: { stat: 'int', good: false, name: 'Головная боль' },
    dread: { stat: 'wis', good: false, name: 'Тревога' },
    mockery: { stat: 'cha', good: false, name: 'Насмешка' },
  };
  const effectFor = (stat, good) => Object.keys(EFFECTS).find((id) => EFFECTS[id].stat === stat && EFFECTS[id].good === good);

  /* Решение владельца: других даров нет. */
  const GIFTS = {
    plan: { name: 'План этажа', text: 'Сундуки, рычаг и лестница появятся на карте' },
    vigor: { name: 'Крепкое здоровье', text: `+${NUMBERS.gifts.vigor} к здоровью до конца забега` },
  };

  const MISHAPS = {
    fire: 'Книга вспыхнула у вас в руках',
    dream: 'Дурной сон ожил',
    oath: 'Проклятая клятва! Враги знают, где вы',
  };

  // ---------- тексты ----------

  /* story — линия дракошки: from — этаж, с которого попадается; пропущенная может найтись глубже.
   * Намёки: floors — [с, по]; about — элита или босс, намёк бывает только там, где враг ещё впереди.
   * form: note — записка, scroll — свиток, book — книга. */
  const story = (id, from, stat, form, title, text) => ({ id, story: true, floors: [from, M.MAX_FLOOR], stat, form, title, text });
  const hint = (id, floors, stat, form, title, text) => ({ id, floors, stat, form, title, text });
  const foe = (about, stat, form, title, text) => ({ id: 'foe_' + about, about, floors: [1, M.MAX_FLOOR], stat, form, title, text });

  const NOTES = [
    story('tea', 1, 'wis', 'book', 'Журнал караула',
      'К нашему костру повадился дракошка. Греет нам чай, дует осторожно, чтобы не расплескать. Имени у него не было, так и записали: Дракошка. Он очень гордится.'),
    story('rain', 1, 'wis', 'note', 'Размокшая страница',
      'Вечером лил дождь, а дверь наверх забыли открыть. Дракошка просидел под ней до утра. Не стучал. Думал, мы заняты.'),
    story('smoke', 2, 'cha', 'book', 'Болтливая книга',
      'Апчхи! Это я за ним повторяю. Он чихнул, а вместо огня вышел только дым. Стражники засмеялись. Он тоже смеялся, громче всех.'),
    story('cloak', 4, 'wis', 'book', 'Дневник караульного',
      'Третий день не ест. Спит у холодной жаровни, будто она ещё греет. Ночью кто-то укрыл его своим плащом. Утром никто не признался.'),
    story('medicine', 3, 'int', 'note', 'Рецепт от простуды',
      'По ложке утром и вечером. Пузырёк донесли до третьего этажа и поставили на минутку: началась смена. Больше о нём не вспомнили.'),
    story('alchemist', 4, 'int', 'scroll', 'Записи Алхимика',
      'Я обещал его вылечить. Он поверил и сам открывает рот. А я не лечу, я смотрю: в кашле завелось что-то крошечное, и оно растёт.'),
    story('promise', 4, 'cha', 'note', 'Детский почерк',
      'Когда поправлюсь, покажу всем настоящий огонь. И чай согрею. Вы только приходите.'),

    hint('lever', [4, 5], 'wis', 'note', 'Приказ по этажу',
      'Дверь к нему закрыли, чтобы не слышать кашля. Рычаг на стене в другой комнате. Кто скучает, пусть скучает молча.'),
    hint('rats', [1, 5], 'wis', 'note', 'Памятка крысолова',
      'Стая заходит со спины. Встаньте в проход, и всем сразу не подойти. А свежий труп отвлечёт их: сбегутся есть.'),
    hint('slime', [2, 3], 'int', 'scroll', 'Трактат о слизнях',
      'От сильного удара слизень делится надвое. Ходит он через раз: ударьте, отойдите, ударьте снова.'),
    hint('shieldbearer', [2, 4], 'int', 'scroll', 'Чертёж щита',
      'Щит закрывает только перед. Сбоку и сзади броня куда слабее. А толкнёте его в стену, и следующий удар выйдет у него хуже.'),
    hint('mimic', [2, 4], 'cha', 'book', 'Жалоба сундука',
      'Я честный сундук и стою в комнате. А тот, что посреди коридора, вовсе не сундук. Мне за него стыдно.'),
    hint('brute', [3, 5], 'int', 'scroll', 'Схема замаха',
      'Громила бьёт туда, где вы стояли. Уйдите с отметок: дубина застрянет, и он откроется. Тогда и бейте.'),
    hint('ghost', [4, 5], 'wis', 'scroll', 'Заупокойная молитва',
      'Пока он в стене, меч его не берёт. Не гонитесь за ним. Он выйдет сам, когда решит, что вы заняты.'),

    foe('rat_mother', 'wis', 'note', 'Предостережение',
      'Крысиная мать разбегается по прямой. Уйдите с дороги: врежется и откроется. Норы завалите, иначе крысам не будет конца.'),
    foe('garrick', 'cha', 'note', 'Расписка Гаррика',
      'Взял чужое зелье. Верну, если прижмут. Издали кидаю ножи, вблизи пускаю дым. Сдаюсь честно, предложение недолгое.'),
    foe('sister_needle', 'int', 'scroll', 'Схема капканов',
      'Сестра Игла стреляет дважды и меняет место. На пути к себе ставит капканы. Толкните её на её же капкан.'),
    foe('mute_guard', 'wis', 'book', 'Устав молчания',
      'Немой Страж повторяет за вами: удар, толчок, ожидание. Закончите чем-нибудь слабым, и он ответит тем же.'),
    foe('morn_blade', 'cha', 'scroll', 'Клятва близнецов',
      'Упадёт один Морн, второй его поднимет. Так мы поклялись. Одолеет нас тот, кто ранит обоих поровну и добьёт разом.'),
    foe('anselm', 'wis', 'book', 'Молитва голодного',
      'Ансельм ест мёртвых и от этого крепнет. Сжигайте тела. А если заговорит, предложите зелье: он всегда голоден.'),
    foe('cooper_rum', 'int', 'note', 'Счёт за бочки',
      'Рум катает бочки по прямой и поджигает масло. Толкните бочку обратно или разбейте рядом с ним. Тару он не вернёт.'),
    foe('blind_widow', 'wis', 'note', 'Тише',
      'Вдова не видит, она идёт на шум. Замрите, и потеряет вас. Сломайте ящик в стороне, и пойдёт к нему.'),

    foe('boss', 'cha', 'scroll', 'Клятва Палача',
      'Кто далеко, того притяну цепью. Кто близко, того ею же встречу. После прыжка мне надо отдышаться. Этого не записывать.'),
    foe('spinner', 'int', 'book', 'О большой Пряхе',
      'Паутина держит ноги, но хорошо горит. Сожгите её под Пряхой, и та упадёт. Поднялась к потолку? Следите за тенью.'),
    foe('alchemist', 'int', 'scroll', 'Опись склянок',
      'Кислоту, огонь и дым рядом не ставить. Стеллаж не ронять. Хозяина в его собственную лужу не толкать, он очень сердится.'),
  ];
  const BY_ID = Object.fromEntries(NOTES.map((n) => [n.id, n]));
  const FORMS = { note: 'Записка', scroll: 'Свиток', book: 'Книга' };

  // ---------- где что лежит ----------

  const fresh = (known = []) => ({ known: [...known], read: [], placed: [], effects: [], planFloor: 0, taleFloor: 0 });

  /* plan — MapGen.runPlan(seed): elites { этаж: вид }, boss — вид, если боссов несколько. */
  function foesOf(plan) {
    const out = { [plan.boss || 'boss']: M.MAX_FLOOR };
    for (const [floor, type] of Object.entries(plan.elites)) out[type] = Number(floor);
    return out;
  }

  /* Порядок записок этажа. Сперва сюжет, которого игрок ещё не читал ни в одном забеге: свой для этажа, потом
   * пропущенный раньше. Дальше намёки, новые вперёд; уже знакомый сюжет — последним. */
  function queue(seed, floor, foes, known) {
    const rng = M.createRng(seed + '|' + floor + '|notes');
    const fit = NOTES.filter((n) => floor >= n.floors[0] && floor <= n.floors[1] && (!n.about || foes[n.about] >= floor));
    const tale = rng.shuffle(fit.filter((n) => n.story)).sort((a, b) => b.floors[0] - a.floors[0]);
    const hints = rng.shuffle(fit.filter((n) => !n.story));
    const split = (list) => [list.filter((n) => !known.includes(n.id)), list.filter((n) => known.includes(n.id))];
    const [newTale, oldTale] = split(tale);
    return [...newTale, ...split(hints).flat(), ...oldTale].map((n) => n.id);
  }
  function nextNote(seed, floor, reading, foes) {
    const told = reading.taleFloor === floor;
    return queue(seed, floor, foes, reading.known || []).find((id) => !reading.read.includes(id) && !reading.placed.includes(id) &&
      !(told && isNew(reading, id))) || null;
  }
  const isNew = (reading, id) => !!BY_ID[id].story && !(reading.known || []).includes(id);
  /* Записка легла на этаж. */
  const lie = (reading, floor, id) => ({
    ...reading, placed: [...reading.placed, id], taleFloor: isNew(reading, id) ? floor : reading.taleFloor || 0,
  });

  /* Где можно прочесть без тайника и до боя с хозяином этажа: стол в обычной комнате, к которому есть путь от входа
   * без ям, шипов и ломания мебели; и места, где ещё один стол никому не закроет дорогу. */
  function spotsOf(map, beings) {
    const at = (x, y) => M.idx(x, y);
    const things = new Map(map.objects.map((o) => [at(o.x, o.y), o]));
    const busy = new Set([...beings, map.npc, map.dragon, map.start, map.stairs, map.exit].filter(Boolean).map((p) => at(p.x, p.y)));
    const walk = (x, y) => {
      const o = things.get(at(x, y));
      return M.inside(x, y) && map.tiles[at(x, y)] === M.FLOOR && !(o && (o.blocks || o.type === 'pit' || o.type === 'spike_trap'));
    };
    const far = M.distances(map.start.x, map.start.y, walk);
    const rooms = map.rooms.filter((r) => r.role === 'room' && !r.rift && !r.secret && !(map.secret && r.id === map.secret.room));
    const inRoom = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
    const tables = map.objects.filter((o) => o.type === 'table' && rooms.some((r) => inRoom(r, o.x, o.y)) &&
      [[0, -1], [1, 0], [0, 1], [-1, 0]].some(([dx, dy]) => M.inside(o.x + dx, o.y + dy) && far[at(o.x + dx, o.y + dy)] >= 0));
    const empty = [];
    for (const r of rooms) {
      for (let y = r.y + 1; y < r.y + r.h - 1; y++) {
        for (let x = r.x + 1; x < r.x + r.w - 1; x++) {
          if (things.has(at(x, y)) || busy.has(at(x, y)) || far[at(x, y)] < 0) continue;
          let ring = true; // все восемь клеток вокруг проходимы: стол обходят с любой стороны
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) ring = ring && walk(x + dx, y + dy);
          if (ring) empty.push({ x, y });
        }
      }
    }
    return { tables, empty };
  }

  /* Вызывать на каждом новом этаже: непрочитанное с прошлого освобождается и может попасться снова.
   * Пока для этажа есть новый сюжет, одна сюжетная записка лежит наверняка. Подходящего стола нет — его надо поставить:
   * table. Остальные столы получают записку с шансом NUMBERS.table. */
  function place(seed, floor, map, beings, reading, foes) {
    const rng = M.createRng(seed + '|' + floor + '|reading');
    let now = { ...reading, placed: [] };
    const notes = [];
    const lay = (p) => {
      const id = nextNote(seed, floor, now, foes);
      if (!id) return;
      now = lie(now, floor, id);
      notes.push({ x: p.x, y: p.y, id });
    };
    const id = nextNote(seed, floor, now, foes);
    let sure = null;
    let table = null;
    if (id && isNew(now, id)) {
      const own = M.createRng(seed + '|' + floor + '|story');
      const { tables, empty } = spotsOf(map, beings);
      if (tables.length) sure = own.pick(tables);
      else if (empty.length) sure = table = own.pick(empty);
      if (sure) lay(sure);
    }
    for (const o of map.objects) if (o.type === 'table' && rng.chance(NUMBERS.table) && o !== sure) lay(o);
    return { notes, table, reading: now };
  }
  function shelf(luck, seed, floor, reading, foes) {
    const id = luck < NUMBERS.shelf ? nextNote(seed, floor, reading, foes) : null;
    return { id, reading: id ? lie(reading, floor, id) : reading };
  }
  const readable = (objects) => objects.filter((o) => (o.type === 'table' || o.type === 'bookshelf') && !!o.note);

  // ---------- проверка ----------

  const dcOf = (floor) => NUMBERS.dc[floor];
  function bonusOf(hero, stat) {
    const own = NUMBERS.stats[hero.kind];
    return own[stat] + (own.mastery === stat ? R.HERO.proficiency[hero.level] : 0);
  }
  const signed = (n) => (n < 0 ? '−' : '+') + Math.abs(n);
  function prompt(hero, floor, id) {
    const { stat } = BY_ID[id];
    const dc = dcOf(floor);
    const bonus = bonusOf(hero, stat);
    return { stat, name: STATS[stat], dc, bonus, label: `${STATS[stat]}, нужно ${dc}+`, note: `к броску ${signed(bonus)}` };
  }
  const judge = (die, bonus, dc) => (die === 20 ? 'crit' : die === 1 ? 'botch' : die + bonus >= dc ? 'success' : 'fail');

  // ---------- исходы ----------

  const giftsFor = (reading, floor) => Object.keys(GIFTS).filter((id) => id !== 'plan' || reading.planFloor !== floor);

  function mishapOf(stat, floor) {
    const N = NUMBERS;
    if (stat === 'int') return { kind: 'fire', damage: N.fire.damage, turns: N.fire.turns };
    if (stat === 'cha') return { kind: 'oath', radius: N.oath };
    const ghost = floor >= N.dream.ghostFrom;
    return { kind: 'dream', type: ghost ? 'ghost' : 'rats', count: ghost ? 1 : N.dream.rats, distance: N.dream.distance };
  }

  function resolve(reading, { hero, floor, id }, rng) {
    const { stat } = BY_ID[id];
    const bonus = bonusOf(hero, stat);
    const dc = dcOf(floor);
    const throws = [];
    let rerolls = hero.rerolls || 0;
    for (;;) {
      const die = 1 + Math.floor(rng.next() * 20);
      const outcome = judge(die, bonus, dc);
      throws.push({ die: 'd20', rolls: [die], used: die, bonus, total: die + bonus, vs: dc, outcome });
      if (outcome === 'crit' || outcome === 'success' || rerolls <= 0) break;
      rerolls--;
    }
    const { outcome } = throws[throws.length - 1];
    const out = {
      reading: { ...reading, read: [...reading.read, id], placed: reading.placed.filter((q) => q !== id) },
      rerolls, throws, outcome, effect: null, replaced: null, gifts: null, mishap: null,
    };
    if (outcome === 'crit') out.gifts = giftsFor(reading, floor);
    else if (outcome === 'botch') out.mishap = mishapOf(stat, floor);
    else {
      const good = outcome === 'success';
      out.effect = { id: effectFor(stat, good), stat, left: good ? NUMBERS.success : NUMBERS.fail, fresh: true };
      const old = reading.effects.find((e) => e.stat === stat);
      out.replaced = old ? old.id : null;
      out.reading.effects = [...reading.effects.filter((e) => e.stat !== stat), out.effect];
    }
    return out;
  }

  function takeGift(hero, reading, id, floor) {
    if (id === 'plan') return { hero, reading: { ...reading, planFloor: floor } };
    if (id !== 'vigor') throw new RangeError('Нет такого дара: ' + id);
    const add = NUMBERS.gifts.vigor;
    return { hero: { ...hero, maxHp: hero.maxHp + add, hp: hero.hp + add }, reading };
  }

  // ---------- действие эффектов ----------

  /* Ход самого чтения в срок не входит: fresh снимается, а не отсчитывается. */
  function tick(reading) {
    let heal = 0;
    const ended = [];
    const effects = [];
    for (const { fresh: justRead, ...e } of reading.effects) {
      const left = justRead ? e.left : e.left - 1;
      const { regen } = NUMBERS.effects[e.id];
      if (regen && !justRead && (NUMBERS.success - left) % regen === 0) heal++;
      if (left > 0) effects.push({ ...e, left });
      else ended.push(e.id);
    }
    return { reading: { ...reading, effects }, heal, ended };
  }

  function bonuses(reading) {
    const out = { hit: 0, contest: 0, notice: 0, calm: false };
    for (const { id } of reading.effects) {
      const n = NUMBERS.effects[id];
      for (const key of ['hit', 'contest', 'notice']) out[key] += n[key] || 0;
      out.calm = out.calm || !!n.calm;
    }
    return out;
  }

  const cells = (n) => (n === 1 ? 'клетку' : n < 5 ? 'клетки' : 'клеток');
  function textOf(id) {
    const n = NUMBERS.effects[id];
    return [
      n.hit && `${signed(n.hit)} к попаданию`,
      n.regen && `+1 здоровья каждые ${n.regen} хода`,
      n.calm && 'помеха не накладывается',
      n.contest && `${n.contest > 0 ? 'преимущество' : 'помеха'} в толчках и обменах`,
      n.notice && `враги замечают ${n.notice > 0 ? 'дальше' : 'позже'} на ${Math.abs(n.notice)} ${cells(Math.abs(n.notice))}`,
    ].filter(Boolean).join(', ').replace(/^./, (ch) => ch.toUpperCase());
  }
  const describeEffect = (e) => ({ id: e.id, name: EFFECTS[e.id].name, good: EFFECTS[e.id].good, left: e.left, text: textOf(e.id) });

  /* Тайник, пока закрыт, на план не попадает. Мимик-сундук отмечен как сундук: пропуск на плане его бы выдал. */
  function planOf(map, enemies) {
    M.useMap(map);
    const closed = map.secret && !map.secret.open ? map.secret : null;
    const room = closed && map.rooms.find((r) => r.id === closed.room);
    const hidden = (x, y) => !!room && x >= room.x && x < room.x + room.w && y >= room.y && y < room.y + room.h;
    const open = (x, y) => M.inside(x, y) && map.tiles[M.idx(x, y)] !== M.WALL && !hidden(x, y);
    const out = [];
    for (let y = 0; y < M.H; y++) {
      for (let x = 0; x < M.W; x++) {
        if (hidden(x, y)) continue;
        let seen = false;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) seen = seen || open(x + dx, y + dy);
        if (seen) out.push({ x, y });
      }
    }
    const at = (p) => ({ x: p.x, y: p.y });
    const chests = [...map.objects.filter((o) => o.type === 'chest' && !hidden(o.x, o.y)), ...enemies.filter((e) => e.disguised === 'chest')];
    const goal = map.stairs || map.exit;
    return {
      cells: out, stairs: goal ? at(goal) : null, lever: closed ? at(closed.lever) : null,
      chests: chests.map(at).sort((a, b) => a.y - b.y || a.x - b.x), // порядок не выдаёт мимика
    };
  }

  return {
    NUMBERS, STATS, OUTCOMES, EFFECTS, GIFTS, MISHAPS, FORMS, NOTES, BY_ID,
    fresh, foesOf, nextNote, place, shelf, readable, dcOf, bonusOf, prompt, judge, resolve, giftsFor, takeGift,
    tick, bonuses, describeEffect, planOf,
  };
});
