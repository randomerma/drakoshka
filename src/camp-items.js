/* Особые вещи второго уровня (docs/camp-items.md): раздача в главных сундуках локаций и что вещи делают в бою. Числа — Rules.CAMP_ITEMS и CAMP.treasure.
 * Имена, слоты и строки карточки — в items.js. Подключать после items.js и ai.js, до camp-allies.js. Браузер: глобал CampItems. Node: require('./camp-items.js').
 *
 * СУНДУК. treasure(state) → три вещи на выбор, первая — особая. Очередь особых (roster) — жребий от зерна забега: не зависит ни от локаций, ни от порядка посещений,
 *   camp.trove — сколько главных сундуков уже открыто. Общие две — из разных слотов между собой и с особой, не та же вещь и не слабее надетой; свой генератор.
 *
 * СОСТОЯНИЕ, всё необязательное (в старых сохранениях нет): camp.trove; camp.puffs [{ x, y, left }] — облачка «Кольца спор», пропадают при переходе на другую карту;
 *   raid.horn { band, until } — отряд, что идёт на рог (band null — весь налёт старого сохранения); hero.glassAt — с какого хода стекло снова целое.
 *   Метка barrel.own — бочка из ранца: внутри пусто.
 *
 * ЗА ВОЛНУ. restore(w) зовёт camp.js в конце отбитой волны: заряды вещей, метка вендетты, стекло, переброски «Везучего», «Не сегодня», «Исчезновение». «Перо феникса» спасает один раз за забег.
 *
 * СОБЫТИЯ: message { id }: bubble { amount } — кольцо погасило удар; glass { who } — удвоенный удар, glass_whole — срослось; firm_cloak { who? } — плащ удержал;
 *   recharged { items: [id] } — волна вернула силы; oath_broken — котелок опрокинут, клятва не действует; puff_out — облачко осело. Ещё puff { x, y, left } — появилось облачко;
 *   horn { band, who: [id], left } — отряд повернул; barrel_set { x, y } — бочка поставлена. Приёмы начинаются обычным use.
 * tokens(state) → [{ kind, x, y, left? }] отметки для экрана: puff — облачко, lit — враг в свете фонаря, horned — идёт на рог, pack — рядом стража. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mapgen.js'), require('./rules.js'), require('./ai.js'), require('./items.js'), require('./feats.js'));
  else root.CampItems = factory(root.MapGen, root.Rules, root.AI, root.Items, root.Feats);
})(typeof self !== 'undefined' ? self : this, function (M, R, AI, Items, Feats) {
  'use strict';

  const { dist, near, around, cell, point } = AI;
  const T = R.CAMP.treasure;
  const xy = (p) => ({ x: p.x, y: p.y });
  const say = (w, id, more) => w.emit({ kind: 'message', id, ...more });
  const home = (s) => !!s.camp && (!s.place || s.place === 'camp');

  // ---------- сундук ----------

  const GLASS = { sword: 'glassblade', bow: 'glassbow' };
  /* Пятнадцать особых: стеклянное оружие — одна вещь, вид по герою. */
  const ROSTER = Object.keys(R.CAMP_ITEMS).map((id) => (id === GLASS.sword ? 'glass' : id)).filter((id) => id !== GLASS.bow);
  function roster(seed, kind) {
    const rng = M.createRng(seed + '|treasure');
    const list = ROSTER.slice();
    for (let i = list.length - 1; i > 0; i--) { const k = rng.int(0, i); [list[i], list[k]] = [list[k], list[i]]; }
    return list.map((id) => (id === 'glass' ? GLASS[kind] : id));
  }
  /* Две общие вещи не слабее надетого. Ступень — по удаче; если ей все слоты уже переросли — ступень и усиление как у надетого. */
  function commons(rng, hero, taken) {
    const out = [];
    const slots = [taken];
    const doubles = !!R.ITEMS[hero.gear.weapon.id].twoHanded;
    while (out.length < T.common) {
      const tier = Items.tierOf(rng, hero, T.least);
      const all = Object.keys(Items.ITEMS).filter((id) => {
        const { slot, drop } = Items.ITEMS[id];
        const worn = hero.gear[slot];
        return drop && Items.fits(hero.kind, id) && !T.unfit.includes(id) && !slots.includes(slot) && !(worn && worn.id === id) &&
          !(slot === 'offhand' && doubles && !R.ITEMS[id].floats); // рука занята двуручным
      });
      const need = (id) => { const worn = hero.gear[Items.ITEMS[id].slot]; return worn ? worn.tier + worn.plus : 0; };
      const pool = all.filter((id) => need(id) <= tier);
      const list = pool.length ? pool : all;
      const id = list[Math.floor(rng.next() * list.length)];
      const best = Math.max(tier, Math.min(3, need(id)));
      out.push(Items.make(id, best, Math.max(0, need(id) - best)));
      slots.push(Items.ITEMS[id].slot);
    }
    return out;
  }
  function treasure(state) {
    const { seed, hero, camp } = state;
    const n = camp.trove || 0;
    const list = roster(seed, hero.kind);
    const first = Items.make(list[n % list.length], T.tier);
    camp.trove = n + 1;
    return [first, ...commons(M.createRng(seed + '|find|' + n), hero, Items.ITEMS[first.id].slot)];
  }

  // ---------- стража рядом ----------

  const guardsUp = (s) => (home(s) ? s.camp.allies.filter((a) => a.type !== 'drake' && !a.down) : []);
  /* «Волчий плащ»: рядом с врагом стоит стражник. */
  const flanked = (w, e) => !!w.gear.pack && !!w.s.camp && !w.absent && guardsUp(w.s).some((a) => near(w, e, a));
  /* «Плащ часового»: прибавка к защите героя или стражника a. */
  function watch(state, a = null) {
    if (!home(state)) return 0;
    const it = state.hero.gear.armor;
    if (!it || it.id !== 'watchcloak') return 0;
    const n = Items.numbers(it);
    const close = (q) => dist(q, state.hero) <= n.watchReach;
    return (a ? close(a) : guardsUp(state).some(close)) ? n.watch : 0;
  }
  /* «Фонарь смотрителя»: прибавка страже по врагу, которого видит сам герой, а не общее зрение лагеря. */
  function sees(w, c) {
    w.heroSees(c); // поле зрения мира пересчитано, если что-то сдвинулось
    if (!w.lamp || w.lamp.of !== w.fov) w.lamp = { of: w.fov, own: w.fovFrom(w.s.hero) };
    return !!w.lamp.own[c];
  }
  const lantern = (w, e) => (w.gear.lantern && !w.absent && sees(w, cell(e)) ? w.gear.lantern : 0);
  /* «Кружка дракошки»: чай сильнее, но только для героя. */
  function stronger(tea, k) {
    const up = (n) => Math.round(n * k);
    const out = { ...tea };
    for (const key of ['heal', 'sight', 'hit', 'guard', 'tough', 'temp']) if (tea[key]) out[key] = up(tea[key]);
    if (tea.step) out.step = Math.max(2, Math.round(tea.step / k));
    if (tea.burn) out.burn = [tea.burn[0], up(tea.burn[1]), tea.burn[2]];
    if (tea.crit) out.crit = Math.max(2, 20 - up(20 - tea.crit));
    return out;
  }
  const mug = (state) => { const { amulet } = state.hero.gear; return amulet && amulet.id === 'mug' ? Items.numbers(amulet).mug : 0; };
  const teaFor = (state, tea) => { const k = mug(state); return k ? stronger(tea, k) : tea; };
  /* «Обет караульного»: котелок цел с начала волны. */
  const oath = (state, gear) => (gear.oath && state.camp && (!state.camp.round || state.camp.round.pot) ? gear.oath : 0);

  // ---------- удары по герою и врагам ----------

  /* Не удар: само горит, болит или герой упал. */
  const NO_BLOW = new Set(['fire', 'wound', 'infection', 'acid_pool', 'fall', 'spikes', 'thorns']);
  /* «Кольцо пузыря»: true — удар погашен целиком. */
  function bubble(w, amount, cause) {
    if (!w.gear.bubble || NO_BLOW.has(cause)) return false;
    const { hero } = w.s;
    const { left } = Items.charge(hero, 'ring');
    if (left < 1) return false;
    Items.setCharge(hero, 'ring', left - 1);
    say(w, 'bubble', { amount });
    return true;
  }
  /* «Плащ сквозняка» удержал героя. */
  function firm(w, e) {
    if (!w.gear.firm) return false;
    say(w, 'firm_cloak', e && e.id ? { who: e.id } : {});
    return true;
  }
  /* Стекло: во сколько раз сильнее удар p по врагу e, пока не нанесён. */
  const glassReady = (state) => !(state.turn < (state.hero.glassAt || 0));
  function shatter(w, e, p) {
    if (!p.own || !w.gear.glass || e.hp < e.maxHp || !glassReady(w.s)) return 1;
    w.s.hero.glassAt = w.s.turn + w.gear.glass + 1;
    say(w, 'glass', { who: e.id });
    return w.gear.shatter;
  }
  /* 1 — враг who бьёт с помехой: рядом облачко спор. */
  function choked(w, who) {
    const { puffs } = w.s.camp || {};
    const e = puffs && puffs.length && typeof who === 'number' && w.s.enemies.find((q) => q.id === who);
    return e && puffs.some((p) => dist(p, e) <= 1) ? 1 : 0;
  }
  function killed(w, e, cause) {
    if (!w.gear.puff || !w.s.camp || w.absent || cause === 'fall') return;
    const { camp } = w.s;
    camp.puffs = [...(camp.puffs || []).filter((p) => dist(p, e) > 0), { ...xy(e), left: w.gear.puff }];
    w.emit({ kind: 'puff', ...xy(e), left: w.gear.puff });
  }
  /* «Каменный кулак»: враг ударился о преграду. */
  const slammed = (w, e) => { if (w.gear.fist && w.s.camp && e !== w.s.hero) w.topple(e); };

  /* Конец хода: облачка оседают, стекло срастается. */
  function after(w) {
    const { camp, hero, turn } = w.s;
    if (camp.puffs && camp.puffs.length) {
      const puffs = camp.puffs.map((p) => ({ ...p, left: p.left - 1 })).filter((p) => p.left > 0);
      if (!puffs.length) say(w, 'puff_out');
      camp.puffs = puffs;
    }
    if (w.gear.glass && hero.glassAt === turn + 1) say(w, 'glass_whole');
  }
  /* Герой ушёл с карты: облачка и рог остались позади. */
  function leave(w) {
    const { camp } = w.s;
    if (camp.puffs && camp.puffs.length) camp.puffs = [];
    if (camp.raid.horn) camp.raid.horn = null;
  }

  // ---------- рог ----------

  /* Идёт ли враг на рог: только к герою, который на карте и не пропал из виду. */
  function horned(w, e) {
    const { camp, hero, turn } = w.s;
    const { horn } = camp.raid;
    return !!horn && turn < horn.until && e.raid !== undefined && e.type !== 'recruit' && !e.disguised && !w.absent && !(hero.unseen > 0) && (horn.band === null || e.band === horn.band);
  }
  function nearestBand(w) {
    const { raid } = w.s.camp;
    if (!home(w.s) || !raid.active) return null;
    const e = w.s.enemies.filter((q) => q.raid !== undefined && q.hp > 0).sort((a, b) => dist(a, w.s.hero) - dist(b, w.s.hero) || a.id - b.id)[0];
    return e ? { band: e.band === undefined ? null : e.band } : null;
  }

  // ---------- приёмы ----------

  /* Кого свалит колокольчик: видит герой, стоит на ногах и не босс. */
  const shaken = (w, n) => w.s.enemies.filter((e) => w.fair(e) && dist(e, w.s.hero) <= n.bell && w.heroSees(cell(e)) && !w.isBoss(e) && !e.prone && !(w.s.turn < (e.sure || 0)));
  /* Клетка рядом с героем, куда лоза притянет врага: ближайшая к нему, без ловушек и огня. */
  function lasso(w, e) {
    const { hero } = w.s;
    const off = (c) => { const p = point(c); return Math.hypot(p.x - e.x, p.y - e.y); };
    const c = around(w, cell(hero)).filter((q) => w.canStand(q) && !w.isPit(q) && !w.isTrap(q) && !w.fire[q] && !w.infected[q] && near(w, point(q), hero)).sort((a, b) => off(a) - off(b) || a - b)[0];
    return c === undefined ? null : point(c);
  }
  /* Встанет ли на клетку бочка. */
  function roomy(w, a) {
    const { map, camp, hero } = w.s;
    const c = cell(a);
    const at = (q) => dist(q, a) === 0;
    return near(w, a, hero) && w.tiles[c] === M.FLOOR && !w.who[c] && !w.obj[c] && !w.fire[c] && !w.infected[c] && !(map.exits || []).some(at) && !(map.gates || []).some(at) &&
      !camp.bushes.some(at) && !w.props().some(at);
  }
  Items.teach({
    handbell: {
      refuse: (w, n) => (shaken(w, n).length ? null : 'no_target'),
      use(w, n) { for (const e of shaken(w, n)) w.topple(e); return 'free'; },
    },
    whistle: {
      refuse(w) {
        if (!home(w.s)) return 'not_home';
        return !guardsUp(w.s).length ? 'no_guard' : w.rally(true) ? null : 'no_target';
      },
      use(w) { w.rally(false); return 'free'; },
    },
    raidhorn: {
      refuse: (w) => (nearestBand(w) ? null : 'no_raid'),
      use(w, n) {
        const { band } = nearestBand(w);
        w.s.camp.raid.horn = { band, until: w.s.turn + n.horn };
        const list = w.s.enemies.filter((e) => horned(w, e));
        w.emit({ kind: 'horn', band, who: list.map((e) => e.id), left: n.horn });
        return true;
      },
    },
    livevine: {
      refuse(w, n, a, e) {
        if (dist(e, w.s.hero) <= 1) return 'beside';
        if (!w.movable(e)) return 'heavy';
        return !w.clear(w.s.hero, e) ? 'no_sight' : lasso(w, e) ? null : 'no_room';
      },
      use(w, n, it, a, e) {
        e.hurt = true;
        w.fought = true;
        w.drag(e, lasso(w, e));
        return 'free';
      },
    },
    sapperpack: {
      refuse: (w, n, a) => (roomy(w, a) ? null : 'no_room'),
      use(w, n, it, a) {
        const barrel = { type: 'oil_barrel', ...xy(a), blocks: true, opaque: false, own: true };
        w.s.map.objects.push(barrel);
        w.obj[cell(a)] = barrel;
        w.emit({ kind: 'barrel_set', ...xy(a) });
        return true;
      },
    },
  });

  // ---------- волна отбита ----------

  /* Всё, что «за волну», снова полно. Облачко спор, дым и чай, которые ещё действуют, не трогаем. */
  function restore(w) {
    const { hero } = w.s;
    const back = Object.keys(Items.SLOTS).filter((slot) => { const c = Items.charge(hero, slot); return c && c.left < c.max; }).map((slot) => hero.gear[slot].id);
    if (typeof hero.mark === 'number') back.push('vendetta');
    Object.assign(hero, { charges: {}, mark: null });
    if (hero.glassAt) hero.glassAt = 0;
    if (hero.feats.includes('lucky')) {
      if (hero.rerolls < R.FEATS.lucky.rerolls) back.push('lucky');
      hero.rerolls = R.FEATS.lucky.rerolls;
    }
    if (hero.feats.includes('second') && hero.again < R.FEATS.second.tries) back.push('second');
    if (hero.vanished) back.push('vanish');
    Feats.newFloor(hero);
    w.s.camp.raid.horn = null;
    if (back.length) say(w, 'recharged', { items: [...new Set(back)] });
  }

  // ---------- для экрана ----------

  function tokens(w) {
    const { s } = w;
    const seen = (e) => w.fair(e) && sees(w, cell(e));
    const out = (s.camp.puffs || []).map((p) => ({ kind: 'puff', ...p }));
    for (const e of s.enemies) {
      if (horned(w, e)) out.push({ kind: 'horned', id: e.id, ...xy(e), left: s.camp.raid.horn.until - s.turn });
      if (w.gear.lantern && home(s) && seen(e)) out.push({ kind: 'lit', id: e.id, ...xy(e) });
      if (w.gear.pack && w.fair(e) && flanked(w, e)) out.push({ kind: 'pack', id: e.id, ...xy(e) });
    }
    return out;
  }

  return { ROSTER, roster, treasure, flanked, watch, lantern, teaFor, stronger, oath, bubble, firm, glassReady, shatter, choked, killed, slammed, after, leave, horned, restore, tokens };
});
