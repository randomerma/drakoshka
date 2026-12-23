/* Черты третьего выпуска: описания, набор тройки и правила действия (docs/feats.md). Числа — в rules.js, FEATS.
 * Прежние черты описаны в items.js и работают в combat.js; Items.FEATS — все вместе.
 * Браузер: глобал Feats (после rules, до items). Node: require('./feats.js').
 *
 * Функции с миром w зовёт combat.js, они меняют его состояние; остальные вход не меняют.
 * Поля героя (в старых сохранениях их нет, это нормально): run { dx, dy, n } — разбег; again — остаток перебросов «Не сегодня»;
 * heavy — «Тяжёлый замах» или «Меткий глаз» включён; vanished — «Исчезновение» на этаже потрачено; shotAt — ход последнего
 * выстрела; brokeAt, parryAt, reboundAt — ход последнего срабатывания.
 * Поля врага: awed — первое попадание уже было; lameAt — ход, в который он не может отойти; baffled — ход, в который
 * тихий выстрел сбил его с толку и героя он не замечает. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'));
  else root.Feats = factory(root.Rules);
})(typeof self !== 'undefined' ? self : this, function (R) {
  'use strict';

  const F = R.FEATS;
  const feat = (kind, name, text, more) => ({ name, text, kind, ...more });
  const signed = (n) => (n < 0 ? '−' + -n : '+' + n);
  const heavy = (f, what) => `Включается, хода не тратит: ${signed(f.hit)} к попаданию и ${signed(f.dmg)} к урону ${what}`;
  const FEATS = {
    charger: feat('any', 'Разбег', `${F.charger.cells} шага по прямой: следующий удар или выстрел +${F.charger.dmg} к урону, толчок точнее`),
    watchful: feat('any', 'Чуткий', `Не застать врасплох; враги видны на ${F.watchful.sight} клетки дальше обзора и за углом`),
    second: feat('any', 'Не сегодня', `${F.second.tries} раза за этаж враг перебрасывает попадание по вам`),
    delver: feat('any', 'Следопыт', `Шипы и падения ранят вдвое слабее; трещина и чужая дверь видны за ${F.delver.range} клетки`),
    bastion: feat('any', 'Глыба', 'Вас не толкнуть, не притянуть и не поменять с вами местами'),
    spellbreaker: feat('any', 'Гроза шаманов', `Попали по готовящему особый удар: удар сорван. Раз в ${F.spellbreaker.every} хода`),
    thickskin: feat('any', 'Толстокожий', `Каждый удар врага слабее на ${F.thickskin.soak}`),
    vanish: feat('any', 'Исчезновение', `Здоровья меньше половины: враги теряют вас, ходов: ${F.vanish.turns}. Раз за этаж`),
    dread: feat('any', 'Гроза', `Первое попадание с шансом ${Math.round(F.dread.chance * 100)}% обращает в бегство, ходов: ${F.dread.turns}. Не босса`),
    heavyswing: feat('sword', 'Тяжёлый замах', heavy(F.heavyswing, 'оружия'), { toggle: true }),
    parry: feat('sword', 'Парирование', `Раз в ${F.parry.every} хода +${F.parry.ac} к защите от удара вплотную, который бы попал`),
    hamstring: feat('sword', 'Подрезать', 'Раненный мечом враг ход не может отойти; крит — ещё и помеха его атаке'),
    deadeye: feat('bow', 'Меткий глаз', heavy(F.deadeye, 'стрел'), { toggle: true }),
    skulker: feat('bow', 'Тихая тетива', `По не заметившему врагу: +${F.skulker.dmg} к урону, без шума и без помехи за дальность`),
    piercer: feat('bow', 'Навылет', `Убили: стрела летит дальше по линии. Крит: ещё костей урона: ${F.piercer.dice}`),
    rebound: feat('bow', 'Отскок', `Попали по врагу вплотную: бесплатный шаг. Раз в ${F.rebound.every} хода`),
  };
  /* Вторая из пары герою почти ничего не даст: обе про вторую цель. */
  const RIVALS = [['piercer', 'ricochet']];

  const has = (hero, id) => hero.feats.includes(id) && !(F[id] && F[id].on === false);
  const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const xy = (p) => ({ x: p.x, y: p.y });
  /* Черта сработала — единое событие для экрана. */
  const tell = (w, feat, more) => w.emit({ kind: 'feat_used', feat, ...more });
  /* Отдохнула ли черта; key — поле героя с ходом прошлого срабатывания. */
  const rested = (w, key, every) => w.s.hero[key] === undefined || w.s.turn - w.s.hero[key] >= every;

  // ---------- выбор ----------

  /* Нужна ли черта герою; table — все черты. */
  function suits(table, hero, id) {
    return !!table[id] && (table[id].kind === 'any' || table[id].kind === hero.kind) && !hero.feats.includes(id) &&
      !(F[id] && F[id].on === false) && !RIVALS.some((pair) => pair.includes(id) && pair.some((q) => hero.feats.includes(q)));
  }
  /* Случайные черты на выбор: не больше одного переключателя, хотя бы одна своя и одна общая.
   * skip — уже предложенные рядом: не повторяются и идут в счёт этих правил. */
  function roll(table, rng, hero, count, skip = []) {
    const kept = skip.filter((id) => suits(table, hero, id));
    const all = Object.keys(table).filter((id) => suits(table, hero, id) && !skip.includes(id));
    const out = [];
    while (out.length < count) {
      const trio = [...kept, ...out];
      let pool = all.filter((id) => !out.includes(id) && !(table[id].toggle && trio.some((q) => table[q].toggle)));
      const need = [true, false].filter((common) => !trio.some((q) => (table[q].kind === 'any') === common));
      if (count - out.length <= need.length) {
        const strict = pool.filter((id) => need.includes(table[id].kind === 'any'));
        if (strict.length) pool = strict;
      }
      if (!pool.length) break;
      out.push(pool[Math.floor(rng.next() * pool.length)]);
    }
    return out;
  }
  function learned(hero, id) {
    if (id === 'second') hero.again = F.second.tries;
  }
  function newFloor(hero) {
    if (has(hero, 'second')) hero.again = F.second.tries;
    if (hero.vanished) hero.vanished = false;
    if (hero.run) hero.run = null;
  }

  // ---------- переключатель ----------

  /* Черта-переключатель героя: { id, name, on } или null. */
  function toggle(hero) {
    const id = ['heavyswing', 'deadeye'].find((q) => has(hero, q));
    return id ? { id, name: FEATS[id].name, on: !!hero.heavy } : null;
  }
  /* Прибавки включённого переключателя к своему оружию. */
  function stance(hero) {
    const t = toggle(hero);
    return t && t.on ? { id: t.id, hit: F[t.id].hit, dmg: F[t.id].dmg } : null;
  }

  // ---------- удар героя ----------

  const ready = (hero) => has(hero, 'charger') && !!hero.run && hero.run.n >= F.charger.cells;
  const unaware = (e) => !['chase', 'flee', 'deal'].includes(e.mode);
  const quiet = (hero, e, p) => has(hero, 'skulker') && !!p.own && p.style === 'shoot' && unaware(e);

  /* Чем черты меняют удар p; состояние не трогает — её зовёт и подсказка aim. */
  function sharpen(w, e, p) {
    const { hero } = w.s;
    const out = { ...p, feats: [] };
    const add = (id, dmg, hit = 0) => {
      out.feats.push(id);
      out.dmg += dmg;
      out.hit += hit;
    };
    if (ready(hero)) add('charger', F.charger.dmg);
    const on = stance(hero);
    if (on && p.own && p.style === (on.id === 'deadeye' ? 'shoot' : 'melee')) add(on.id, on.dmg, on.hit);
    const close = p.own && p.style === 'shoot' && has(hero, 'pointblank') && w.near(e, hero);
    if (close) out.dmg += F.pointblank.dmg;
    if (quiet(hero, e, p)) {
      add('skulker', F.skulker.dmg);
      out.quiet = true;
    }
    return out.feats.length || close ? out : p;
  }
  /* Замах сделан: разбег и первый выстрел хода потрачены. */
  function swung(w, e, p) {
    const { hero } = w.s;
    for (const id of p.feats || []) if (id !== 'heavyswing' && id !== 'deadeye') tell(w, id, { who: e.id });
    if (hero.run) hero.run = null;
    if (p.own && p.style === 'shoot' && has(hero, 'pointblank')) hero.shotAt = w.s.turn;
  }
  /* «В упор» действует только на первый выстрел за ход. */
  const steady = (w) => has(w.s.hero, 'pointblank') && w.s.hero.shotAt !== w.s.turn;
  const critDice = (hero, p) => (has(hero, 'piercer') && p.own && p.style === 'shoot' ? F.piercer.dice : 0);

  /* Удар попал, цель жива. */
  function landed(w, e, p, crit) {
    const { hero, turn } = w.s;
    if (e.hp <= 0 || w.s.over || e.mode === 'deal') return;
    if (e.telegraph && has(hero, 'spellbreaker') && rested(w, 'brokeAt', F.spellbreaker.every)) {
      hero.brokeAt = turn;
      const { attack } = e.telegraph;
      e.telegraph = null;
      tell(w, 'spellbreaker', { who: e.id, attack });
    }
    if (has(hero, 'dread') && !e.awed) {
      e.awed = true;
      if (!w.isBoss(e) && e.type !== 'mimic' && e.type !== 'cocoon' && w.chance(F.dread.chance)) {
        e.fear = Math.max(e.fear || 0, F.dread.turns);
        e.telegraph = null;
        tell(w, 'dread', { who: e.id });
        w.emit({ kind: 'fear', who: e.id, turns: e.fear });
      }
    }
    if (has(hero, 'hamstring') && p.own && p.style === 'melee') {
      e.lameAt = turn;
      if (crit) w.stagger(e);
    }
  }
  /* «Страж»: враг вплотную сам уходит — шагом, рывком, переносом или обменом; удар blow() идёт до перемещения, раз за вражескую
   * фазу (w.guarded). away — станет ли враг дальше. Не уход: бегство от ужаса (w.scared) и часть объявленного приёма (w.area).
   * true — уйти не вышло: убит, сдался или остановлен; остановленный до конца фазы ничего не делает (w.halted). */
  function ward(w, e, away, blow) {
    const { hero } = w.s;
    if (!away || w.guarded || w.area || w.scared === e || !has(hero, 'sentinel') || !w.near(e, hero) || w.walled(e)) return false;
    w.guarded = true;
    w.fought = true;
    const { x, y } = e;
    const hit = blow();
    if (w.s.over || e.hp <= 0 || e.mode === 'deal') return true;
    if (!hit || w.isBig(e) || e.type === 'mimic') return e.x !== x || e.y !== y; // ударом сбили с места: уходить уже не оттуда
    w.halted = e;
    tell(w, 'sentinel', { who: e.id });
    return true;
  }
  /* true — подрезанный враг хотел отойти и остался на месте. */
  function lame(w, e, to) {
    const { hero, turn } = w.s;
    if (e.lameAt !== turn || !has(hero, 'hamstring') || !w.near(e, hero) || w.near(to, hero)) return false;
    tell(w, 'hamstring', { who: e.id });
    return true;
  }

  /* Тихий выстрел по не заметившему врагу шума не поднимает. Ответ — что сделать после выстрелов; null — выстрел обычный.
   * Раненый в первый раз ищет, откуда прилетело, и ход героя не видит; во второй уже понимает. */
  function hush(w, e, p) {
    if (!quiet(w.s.hero, e, p)) return null;
    return () => {
      if (e.hp <= 0 || !e.hurt || !unaware(e) || e.baffled !== undefined) return;
      e.baffled = w.s.turn;
      e.hurt = false;
      if (e.type === 'cocoon' || e.type === 'larva') return;
      Object.assign(e, { mode: 'search', goal: null, stuck: 0, searchLeft: R.AI.searchTurns });
    };
  }

  /* Стрела, убившая e, летит дальше по линии с тем же броском; увернуться от неё нельзя. shot — { p, crit, total } последнего
   * выстрела, armorOf — защита врага, main — главная характеристика. true — кого-то встретила. */
  function pierce(w, e, shot, armorOf, main) {
    const { hero } = w.s;
    const { p, crit, total } = shot;
    if (!has(hero, 'piercer') || !p.own || p.style !== 'shoot') return false;
    let from = e;
    let met = false;
    for (const q of w.ray(hero, e)) {
      if (dist(q, hero) <= dist(e, hero)) continue;
      if (w.s.over || dist(q, hero) > w.gear.range || w.opaque(q.x, q.y)) break;
      const foe = w.s.enemies.find((a) => dist(a, q) === 0 && w.fair(a));
      if (!foe) continue;
      met = true;
      const hit = crit || total >= armorOf(foe, hero);
      tell(w, 'piercer', { who: foe.id, from: xy(from), to: xy(foe), hit });
      if (!hit) break;
      const [n, sides, plus = 0] = p.dice;
      w.emit({ kind: 'attack', who: 'hero', target: foe.id, style: 'shoot', from: xy(from), to: xy(foe) });
      w.hurtEnemy(foe, w.dice('damage', 'hero', foe.id, [crit ? n * 2 + F.piercer.dice : n, sides, plus], main + p.dmg + w.gear.might), p.cause, 'hero');
      if (foe.hp > 0) break;
      from = foe;
    }
    return met;
  }

  // ---------- шаги героя ----------

  /* После действия, потратившего ход: разбег растёт только от шагов в одну сторону. from — где герой стоял. */
  function track(w, action, from) {
    const { hero } = w.s;
    if (!has(hero, 'charger')) return;
    const [dx, dy] = [hero.x - from.x, hero.y - from.y];
    const walked = action.type === 'move' && !w.moved && (dx || dy) && hero.x === action.x && hero.y === action.y;
    const { run } = hero;
    hero.run = !walked ? null : { dx, dy, n: run && run.dx === dx && run.dy === dy ? run.n + 1 : 1 };
  }
  /* Враги сдвинули героя: разбега больше нет. */
  function settle(w, at) {
    const { hero } = w.s;
    if (hero.run && (w.moved || dist(at, hero) > 0)) hero.run = null;
  }
  /* Толчок с разбега: 1 — с преимуществом. */
  function momentum(w, e) {
    if (!ready(w.s.hero)) return 0;
    w.s.hero.run = null;
    tell(w, 'charger', { who: e.id });
    return 1;
  }
  /* Положен ли «Отскок» после удара по врагу вплотную; потраченным его считает sprang, когда шаг и правда есть. */
  const rebound = (w, hit) => hit && has(w.s.hero, 'rebound') && rested(w, 'reboundAt', F.rebound.every);
  function sprang(w) {
    w.s.hero.reboundAt = w.s.turn;
    tell(w, 'rebound');
  }

  // ---------- защита героя ----------

  /* Прибавка к защите, если она превращает попадание total в промах; простой удар вплотную отмечает w.plain. */
  function parry(w, total, vs) {
    const { hero, turn } = w.s;
    if (!w.plain || w.area || !has(hero, 'parry') || total >= vs + F.parry.ac || !rested(w, 'parryAt', F.parry.every)) return 0;
    hero.parryAt = turn;
    return F.parry.ac;
  }
  /* «Не сегодня»: враг перебросит попадание. */
  function again(w, who) {
    const { hero } = w.s;
    if (!has(hero, 'second') || !(hero.again > 0)) return false;
    hero.again--;
    tell(w, 'second', { who, left: hero.again });
    return true;
  }
  /* «Глыба»: с места не сдвинуть. */
  function firm(w, e) {
    if (!has(w.s.hero, 'bastion')) return false;
    tell(w, 'bastion', { who: e.id });
    return true;
  }
  /* Раскрывшийся мимик не застал врасплох: укуса не будет. */
  function wary(w, e) {
    if (!has(w.s.hero, 'watchful')) return false;
    tell(w, 'watchful', { who: e.id });
    return true;
  }
  /* Прибавка к спасброску от брошенного по области. */
  const brace = (hero, cause) => (has(hero, 'arrowbane') && F.arrowbane.thrown.includes(cause) ? F.arrowbane.ac : 0);
  const soak = (hero) => (has(hero, 'thickskin') ? F.thickskin.soak : 0);
  const trap = (hero, amount, cause) => (has(hero, 'delver') && F.delver.traps.includes(cause) ? Math.ceil(amount * F.delver.factor) : amount);
  /* Рана уронила здоровье ниже порога; before — сколько было. Ответ — на сколько ходов исчезнуть. */
  function fades(w, before) {
    const { hero } = w.s;
    const edge = hero.maxHp * F.vanish.below;
    if (!has(hero, 'vanish') || hero.vanished || before < edge || hero.hp >= edge) return 0;
    hero.vanished = true;
    tell(w, 'vanish', { turns: F.vanish.turns });
    return F.vanish.turns + 1; // текущий ход не в счёт
  }

  // ---------- пометки для экрана ----------

  /* visible — видимые клетки (Combat.visible). foes — враги вне обзора, которых слышит «Чуткий»;
   * clues — что нашёл «Следопыт»: crack — скрытый вход, mimic — чужая дверь. Прочих мимиков не выдаёт. */
  function marks(state, visible) {
    const { hero, map, enemies } = state;
    const foes = !has(hero, 'watchful') ? [] : enemies.filter((e) => !e.disguised && !visible[e.y * map.w + e.x] &&
      dist(e, hero) <= R.AI.sight + F.watchful.sight).map((e) => ({ id: e.id, ...xy(e) }));
    const clues = [];
    if (has(hero, 'delver')) {
      const close = (p) => dist(p, hero) <= F.delver.range;
      if (map.secret && !map.secret.open && close(map.secret.entry)) clues.push({ what: 'crack', ...xy(map.secret.entry) });
      for (const e of enemies) if (e.disguised === 'door' && close(e)) clues.push({ what: 'mimic', ...xy(e) });
    }
    return { foes, clues };
  }

  return {
    FEATS, RIVALS, has, tell, suits, roll, learned, newFloor, toggle, stance, sharpen, swung, steady, critDice, landed, ward, lame, hush, quiet, pierce,
    track, settle, momentum, rebound, sprang, parry, again, firm, wary, brace, soak, trap, fades, marks,
  };
});
