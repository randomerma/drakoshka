/* Шесть элит третьего выпуска: Сестра Игла, Немой Страж, Близнецы Морн, Голодный Ансельм, Бочкарь Рум, Слепая Вдова.
 * Подключать после ai.js и до combat.js. Браузер: глобал Elites. Node: require('./elites.js').
 *
 * Поведение добавляется в таблицы ai.js: KINDS — ход того, кто видит героя; HOOKS — то, что делается до обычного хода
 * (true — ход потрачен); STRIKES — исполнение объявленных ударов. Числа — Rules.ELITES, данные для карты — Content.ELITES.
 * Остальное наружу — врезки для combat.js. Законы честности — docs/release-3.md, события и поля — docs/elites-events.md.
 *
 * Память на существе: shots — выстрелов с одного места (Игла); saw — последнее действие героя (Страж);
 * vigil { body, left }, raises — тело близнеца, сколько ходов до подъёма, сколько раз пара вставала (Морн);
 * dish, grown, begged — какой труп начал есть, сколько раз вырос, просил ли зелье (Ансельм); kegs — осталось бочек (Рум);
 * heard, bait — откуда последний звук и треск этого хода (Вдова); snared — в капкане: первый шаг уходит на то, чтобы выбраться (кто угодно). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./rules.js'), require('./items.js'), require('./ai.js'));
  } else root.Elites = factory(root.Content, root.MapGen, root.Rules, root.Items, root.AI);
})(typeof self !== 'undefined' ? self : this, function (Content, M, R, Items, AI) {
  'use strict';

  const { WALL, FLOOR } = M;
  const { DIRS8, STEP, near, around, corner, gap, fan, aligned, dist, cell, point, dirTo, field, terrain } = AI;
  const { announce, approach, moveToward, stepAway, bounce, archer, melee, calm, goHome, wander, tick, ready, blast } = AI.kit;
  const E = R.ELITES;
  const TYPES = Object.keys(E.signature);

  const xy = (p) => ({ x: p.x, y: p.y });
  const inside = (w, cells) => cells.some((p) => dist(p, w.s.hero) === 0);
  const open = (w, p) => w.tiles[cell(p)] !== WALL;
  const typeAt = (w, c) => (w.obj[c] ? w.obj[c].type : null);

  /* Бросок атаки объявленного удара по герою. true — попал. */
  function blow(w, e, [n, sides, plus], cause, ranged = false) {
    w.fought = true;
    const outcome = w.attackRoll(e.id, 'hero', R.ENEMIES[e.type].atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), w.heroAc(ranged), w.edge(e));
    if (outcome === 'miss') {
      w.flubEnemy(e, ranged);
      if (!ranged && !w.s.over) w.prick(e);
      return false;
    }
    w.hurtHero(w.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), cause, e.id, ranged);
    if (!ranged && !w.s.over) w.prick(e);
    return true;
  }
  /* Три клетки в ряд поперёк линии от e к герою. */
  function row(w, e) {
    const { hero } = w.s;
    const [dx, dy] = DIRS8[dirTo(e, hero)];
    return [-1, 0, 1].map((k) => ({ x: hero.x - dy * k, y: hero.y + dx * k })).filter((p) => M.inside(p.x, p.y) && open(w, p));
  }

  // ---------- капканы ----------

  /* Наступили на капкан: рана, а выбраться стоит хода; враг ещё и открыт. false — капкана тут нет. */
  function spring(w, being) {
    const c = cell(being);
    if (typeAt(w, c) !== 'snare_trap') return false;
    const mine = being === w.s.hero;
    const id = mine ? 'hero' : being.id;
    w.removeObject(w.obj[c]);
    w.emit({ kind: 'snare', who: id, ...xy(being) });
    const amount = w.dice('damage', 'snare', id, E.sister_needle.snare);
    if (mine) w.hurtHero(amount, 'snare', 'snare');
    else w.hurtEnemy(being, amount, 'snare', 'snare');
    if (w.s.over || being.hp <= 0) return true;
    being.snared = true;
    being.mired = false;
    w.goo[c] = 1; // держит как вязкая лужа
    if (!mine) w.expose(being);
    return true;
  }
  /* Попавшие в капкан — при сборке таблиц клеток. */
  function index(w) {
    for (const b of [w.s.hero, ...w.s.enemies]) if (b.snared) w.goo[cell(b)] = 1;
  }
  /* Сдвинулся с места — свободен. */
  function loose(w, being) {
    if (!being.snared) return;
    being.snared = false;
    w.goo[cell(being)] = (w.s.goo || []).some((q) => cell(q) === cell(being)) || typeAt(w, cell(being)) === 'web_floor' ? 1 : 0;
  }
  const snares = (w, e) => w.s.map.objects.filter((o) => o.type === 'snare_trap' && o.by === e.id);
  /* Капканы погибшей Иглы захлопываются. */
  function disarm(w, list) {
    if (!list.length) return;
    for (const o of list) w.removeObject(o);
    w.emit({ kind: 'snare_off', cells: list.map(xy) });
  }

  // ---------- Сестра Игла ----------

  const snareFits = (w, c) => {
    const { stairs, exit } = w.s.map;
    return w.tiles[c] === FLOOR && !w.who[c] && !w.fire[c] && (!w.obj[c] || !!Content.OBJECTS[w.obj[c].type].decor) &&
      !AI.isChoke(w, c) && ![stairs, exit].some((p) => p && cell(p) === c);
  };
  /* Два капкана туда, куда герой отступит от неё. */
  function setSnares(w, e) {
    const N = E.sister_needle;
    const { hero } = w.s;
    if (!ready(e, 'snareCd') || snares(w, e).length + N.throws > N.max) return false;
    const aside = (c) => Math.abs((point(c).x - hero.x) * (hero.y - e.y) - (point(c).y - hero.y) * (hero.x - e.x)); // в стороне от линии отхода
    const cells = [];
    const spots = [...new Set(around(w, cell(hero)).flatMap((c) => [c, ...around(w, c)]))]
      .filter((c) => snareFits(w, c) && dist(point(c), e) > dist(hero, e))
      .sort((a, b) => dist(point(a), hero) - dist(point(b), hero) || aside(a) - aside(b) || a - b);
    for (const c of spots) if (cells.length < N.throws && !cells.some((p) => dist(p, point(c)) < 2)) cells.push(point(c));
    if (!cells.length || !announce(w, e, 'snares', cells, 1)) return false;
    e.snareCd = N.snareCd + 1;
    return true;
  }
  /* Рывок на другое место, откуда видно героя; подальше от прежнего. */
  function relocate(w, e) {
    const N = E.sister_needle;
    const { hero } = w.s;
    const land = terrain(w, e);
    const f = field([cell(e)], (c) => land(c) && !w.who[c], w);
    let best = null;
    for (let c = 0; c < f.length; c++) {
      const p = point(c);
      const d = dist(p, hero);
      if (f[c] < 1 || f[c] > N.dash || d < N.near || d > N.far || !w.heroSees(c) || blast(w, e, c) || AI.seals(w, c)) continue;
      const score = f[c] * 2 - Math.abs(d - N.near);
      if (!best || score > best.score) best = { p, score };
    }
    return !!best && w.moveEnemy(e, best.p, 'dash');
  }
  function sister(w, e) {
    tick(e, 'snareCd');
    const close = near(w, e, w.s.hero);
    if (close && !e.retreated && stepAway(w, e)) { // дважды подряд не отходит; в углу отойти некуда
      e.retreated = true;
      return;
    }
    e.retreated = false;
    if (!close && setSnares(w, e)) return;
    if (!close && (e.shots || 0) >= E.sister_needle.shift) {
      e.shots = 0;
      if (relocate(w, e)) return;
    }
    e.shots = (e.shots || 0) + 1;
    w.strike(e, { ranged: true, adv: close ? -1 : 0 });
  }

  // ---------- Немой Страж ----------

  /* Что сделал герой, глазами Стража. */
  function deedOf(w, a) {
    const far = Number.isInteger(a.x) && dist(a, w.s.hero) > 1;
    if (a.type === 'attack') return far ? 'shoot' : 'strike';
    if (a.type === 'push') return 'push';
    if (a.type === 'move') return 'move';
    if (a.type === 'use' && a.x !== undefined) return ['ramshield', 'pusher'].includes((w.s.hero.gear[a.slot] || {}).id) ? 'push' : 'shoot';
    return 'wait'; // постоял, выпил, перевёл дух
  }
  /* Запомнить действие: Стражу — какое, Вдове — треск, который иначе заслонит шаг после толчка. Сам этот шаг толчка не заслоняет. */
  function note(w, action, freeStep) {
    if (w.moved || w.s.over) return; // на новом этаже прошлый ход никто не слышал
    for (const e of w.s.enemies) {
      const sound = e.type === 'blind_widow' && listen(w, e);
      if (sound && sound.rank === 3) e.bait = xy(sound);
    }
    if (freeStep) return;
    for (const e of w.s.enemies) if (e.type === 'mute_guard') e.saw = deedOf(w, action);
  }
  function guard(w, e) {
    const N = E.mute_guard;
    const { hero } = w.s;
    const close = near(w, e, hero);
    tick(e, 'stillCd');
    const dir = DIRS8[dirTo(e, hero)];
    if (e.saw === 'strike' && close && announce(w, e, 'echo_strike', fan(e, ...dir).filter((p) => open(w, p)), 1)) return;
    if (e.saw === 'push' && close) {
      const behind = { x: hero.x + dir[0], y: hero.y + dir[1] };
      if (announce(w, e, 'echo_push', [xy(hero), behind].filter((p) => open(w, p)), 1)) return;
    }
    if (e.saw === 'shoot' && !close) {
      const cells = [];
      for (const p of w.ray(e, hero).slice(0, N.range)) {
        if (w.solid(cell(p)) && !w.isPit(cell(p))) break;
        cells.push(p);
      }
      if (inside(w, cells) && announce(w, e, 'echo_shot', cells, 1)) return;
    }
    if (e.saw === 'wait' && ready(e, 'stillCd')) { // замер вместе с героем: открыт
      e.stillCd = N.stillCd;
      w.emit({ kind: 'echo', who: e.id, deed: 'wait' });
      w.expose(e);
      return;
    }
    if (close) w.strike(e);
    else approach(w, e);
  }

  // ---------- Близнецы Морн ----------

  const TWIN = { morn_blade: 'morn_bow', morn_bow: 'morn_blade' };
  const partner = (w, e) => (TWIN[e.type] ? w.s.enemies.find((a) => a.type === TWIN[e.type]) : null);
  /* Погиб один из двух: второй готовится его поднять, добычи пока нет. false — это не близнец или он последний. */
  function mourn(w, e) {
    if (e.type === 'sister_needle') disarm(w, snares(w, e));
    const twin = partner(w, e);
    if (!twin) return false;
    const done = e.raises || 0;
    const body = w.s.corpses.find((k) => k.type === e.type && dist(k, e) === 0);
    if (!w.s.over && !['chase', 'search'].includes(twin.mode)) Object.assign(twin, { mode: 'chase', goal: xy(w.s.hero) });
    if (!body || done >= E.morn.raise.length) return true;
    twin.vigil = { body: body.id, left: E.morn.turns + 1 };
    twin.raises = done;
    w.emit({ kind: 'vigil', who: twin.id, corpse: body.id, ...xy(body), in: E.morn.turns });
    return true;
  }
  function vigil(w, e) {
    if (!e.vigil) return false;
    const body = w.corpse(e.vigil.body);
    if (!body) { // сожгли или съели
      e.vigil = null;
      w.emit({ kind: 'vigil_off', who: e.id });
      return false;
    }
    if (e.vigil.left > 1) {
      e.vigil = { ...e.vigil, left: e.vigil.left - 1 };
      return false;
    }
    const c = cell(body);
    const spot = !w.who[c] && w.tiles[c] === FLOOR && !w.solid(c) && !w.fire[c] ? xy(body) : w.freeNear(body);
    if (!spot || AI.seals(w, cell(spot))) return false; // негде встать — ждёт
    const done = e.raises || 0;
    const { hp } = R.ENEMIES[body.type];
    e.vigil = null;
    e.raises = done + 1;
    w.dropCorpse(body, 'raised');
    w.spawn(body.type, spot, 'raised', { hp: Math.ceil(hp * E.morn.raise[done]), xp: 0, raises: done + 1, fresh: true, squad: 'morn' });
    return true;
  }

  // ---------- Голодный Ансельм ----------

  const RIVALS = new Set(['rats', 'larva']);
  /* Ест трупы: дойти, ход на то, чтобы взяться, на следующий — съел. Крыс и личинок от трупа отгоняет. true — занят едой. */
  function hunger(w, e) {
    const N = E.anselm;
    const { hero } = w.s;
    if (e.mode === 'sleep') return false;
    const beside = (k) => dist(k, e) === 0 || near(w, k, e);
    if (e.dish) {
      const body = w.corpse(e.dish);
      e.dish = 0;
      if (body && beside(body)) {
        w.dropCorpse(body, 'eaten');
        if ((e.grown || 0) < N.sizes) {
          e.grown = (e.grown || 0) + 1;
          e.maxHp += N.growHp;
          w.emit({ kind: 'grow', who: e.id, size: e.grown, maxHp: e.maxHp });
        }
        w.restore(e, w.dice('heal', e.id, e.id, N.heal), 'eat', e.id);
        return true;
      }
    }
    if (!w.s.corpses.length || (e.hp >= e.maxHp && (e.grown || 0) >= N.sizes)) return false;
    const land = terrain(w, e);
    const f = field([cell(e)], land, w);
    const far = near(w, e, hero) ? 1 : N.smell; // связан боем — только то, что под рукой
    const steps = (k) => (beside(k) ? 0 : Math.min(999, ...around(w, cell(k)).filter((c) => f[c] >= 0).map((c) => f[c])));
    const body = w.s.corpses.map((k) => ({ k, d: steps(k) })).filter((q) => q.d <= far).sort((a, b) => a.d - b.d || a.k.id - b.k.id)[0];
    if (!body) return false;
    const { k } = body;
    if (body.d > 0) return moveToward(w, e, [cell(k)]);
    const rival = w.s.enemies.find((a) => RIVALS.has(a.type) && a.hp > 0 && near(w, a, e) && (dist(a, k) === 0 || near(w, a, k)));
    if (rival) {
      w.emit({ kind: 'attack', who: e.id, target: rival.id, style: 'melee', from: xy(e), to: xy(rival) });
      w.hurtEnemy(rival, w.dice('damage', e.id, rival.id, R.ENEMIES.anselm.dmg), 'anselm', e.id);
      return true;
    }
    e.dish = k.id;
    w.emit({ kind: 'feast', who: e.id, corpse: k.id, ...xy(k), in: 1 });
    return true;
  }
  function anselm(w, e) {
    const N = E.anselm;
    const { hero } = w.s;
    tick(e, 'boneCd');
    const d = gap(w, e, hero);
    if (!e.begged && hero.potions > 0 && d <= N.begRange) { // просит зелье; отдали — уходит
      Object.assign(e, { begged: true, mode: 'deal', dealLeft: N.begTurns });
      w.emit({ kind: 'offer', who: e.id, price: 'potion' });
      return;
    }
    if (d === 1) {
      const [n, sides, plus] = R.ENEMIES.anselm.dmg;
      w.strike(e, { dmg: [n, sides, plus + N.growDmg * (e.grown || 0)] });
      return;
    }
    if (d > 2 && d <= N.boneRange && ready(e, 'boneCd') && announce(w, e, 'bone_throw', row(w, e), 1)) {
      e.boneCd = N.boneCd + 1;
      return;
    }
    approach(w, e);
  }
  /* Герой подошёл к просящему: отдать зелье. false — отдать нечего. */
  function trade(w, e) {
    const { hero } = w.s;
    if (hero.potions <= 0) return false;
    hero.potions--;
    w.emit({ kind: 'deal', who: e.id, accepted: true, price: 'potion' });
    w.emit({ kind: 'leave', who: e.id, ...xy(e) });
    w.remove(e);
    w.gainXp(e.xp);
    return true;
  }
  /* Ударили того, кто просит. */
  function hurt(w, e) {
    if (e.type !== 'anselm' || e.mode !== 'deal') return;
    e.mode = 'chase';
    w.emit({ kind: 'deal', who: e.id, accepted: false });
  }

  // ---------- Бочкарь Рум ----------

  /* Ставит перед собой бочку (или берёт ту, что уже стоит) и объявляет, куда она покатится. */
  function keg(w, e) {
    const N = E.cooper_rum;
    const { hero } = w.s;
    const left = e.kegs === undefined ? N.kegs : e.kegs;
    if (!ready(e, 'kegCd') || e.last === 'keg_roll' || !aligned(e, hero) || !w.heroSees(cell(e))) return false;
    const [dx, dy] = DIRS8[dirTo(e, hero)];
    const at = { x: e.x + dx, y: e.y + dy };
    const c = cell(at);
    const own = typeAt(w, c) === 'oil_barrel';
    if (corner(w, cell(e), c) >= 0 || (!own && (!left || w.tiles[c] !== FLOOR || w.who[c] || w.fire[c] || (w.obj[c] && !Content.OBJECTS[w.obj[c].type].decor)))) return false;
    const cells = [at];
    for (let p = { x: at.x + dx, y: at.y + dy }; ; p = { x: p.x + dx, y: p.y + dy }) {
      const q = cell(p);
      if (!M.inside(p.x, p.y) || w.tiles[q] === WALL || corner(w, q - dy * M.W - dx, q) >= 0 || (w.solid(q) && !w.isPit(q)) || (w.who[q] && w.who[q] !== hero)) break;
      cells.push(p);
    }
    if (!inside(w, cells)) return false;
    let barrel = null;
    const decor = own ? null : w.obj[c];
    if (!own) { // бочка сама закрывает клетку: выход считается уже с ней
      barrel = { type: 'oil_barrel', ...at, blocks: true, opaque: false };
      w.obj[c] = barrel;
    }
    if (!AI.escapable(w, cells, 1) || (!own && AI.seals(w, c))) {
      if (!own) w.obj[c] = decor;
      return false;
    }
    if (!own) {
      w.obj[c] = decor;
      w.clearDecor(c);
      w.s.map.objects.push(barrel);
      w.obj[c] = barrel;
      e.kegs = left - 1;
      w.emit({ kind: 'keg', who: e.id, ...at, left: e.kegs });
    }
    e.kegCd = N.kegCd + 1;
    return announce(w, e, 'keg_roll', cells, 1, { at });
  }
  /* Масло, связанное с клеткой героя: всё это вспыхнет разом. */
  function slick(w) {
    const oil = (c) => ['oil_puddle', 'oil_barrel'].includes(typeAt(w, c));
    const h = cell(w.s.hero);
    const queue = [h, ...STEP.map((s) => h + s)].filter(oil);
    const seen = new Set(queue);
    const burns = new Set(queue);
    for (const c of queue) {
      const barrel = typeAt(w, c) === 'oil_barrel';
      for (const s of STEP) {
        if (barrel && w.tiles[c + s] === FLOOR && !w.solid(c + s)) burns.add(c + s);
        if (oil(c + s) && !seen.has(c + s)) { seen.add(c + s); burns.add(c + s); queue.push(c + s); }
      }
    }
    return burns;
  }
  function torch(w, e) {
    const N = E.cooper_rum;
    const { hero } = w.s;
    if (!ready(e, 'torchCd') || dist(e, hero) > N.torchRange || !w.clear(e, hero)) return false;
    const burns = slick(w);
    if (!burns.has(cell(hero)) || burns.has(cell(e)) || !announce(w, e, 'torch', [...burns].map(point), 1)) return false;
    e.torchCd = N.torchCd + 1;
    return true;
  }
  function cooper(w, e) {
    tick(e, 'kegCd', 'torchCd');
    if (torch(w, e)) { e.plain = 0; return; }
    const close = near(w, e, w.s.hero);
    if (!close && dist(e, w.s.hero) > 1 && keg(w, e)) { e.plain = 0; return; }
    if (close) {
      if ((e.plain || 0) >= 2) { // двух ударов хватит: отскок на место для бочки
        e.plain = 0;
        if (bounce(w, e, E.cooper_rum.bounce)) return;
      }
      e.plain = (e.plain || 0) + 1;
      w.strike(e);
      return;
    }
    e.plain = 0;
    approach(w, e);
  }

  // ---------- Слепая Вдова ----------

  /* Откуда донёсся самый заметный звук этого хода: сломанное и упавшее громче драки, драка громче шагов. null — тишина. */
  function listen(w, e) {
    const N = E.blind_widow;
    const { hero } = w.s;
    let best = e.bait ? { ...e.bait, rank: 3 } : null;
    const add = (p, radius, rank) => {
      if (best && best.rank > rank) return;
      const path = AI.smell(w.s.map, p.x, p.y)[cell(e)];
      if (dist(e, p) <= radius && AI.reached(path) && path <= radius) best = { ...xy(p), rank };
    };
    for (const v of w.events) {
      if (v.who === e.id) continue;
      if (v.kind === 'break' || v.kind === 'collide' || (v.kind === 'door' && v.how === 'broken') || (v.kind === 'message' && v.id === 'arrow_wasted')) add(v, N.crash, 3);
      else if (v.kind === 'roll' && v.path) add(v.to, N.crash, 3);
      else if (v.kind === 'shift') add(v.to, N.crash, 3);
      else if (v.kind === 'noise') add(v, v.radius, 2);
      else if (v.kind === 'move' && v.who === 'hero') add(v.to, Math.min(N.step, w.noticeRange), 1);
    }
    if (!best && e.mode === 'investigate' && e.goal) best = { ...xy(e.goal), rank: 2 }; // толкнули кого-то перед этим шагом
    if (e.hurt && near(w, e, hero)) best = { ...xy(hero), rank: 2 }; // ударили вплотную — тут не обмануть
    return best;
  }
  /* Весь её ход: глаз нет, поэтому обычного «вижу — преследую» тоже нет. */
  function widow(w, e) {
    const N = E.blind_widow;
    const { hero } = w.s;
    const heard = listen(w, e);
    const sound = heard && xy(heard);
    e.hurt = false;
    e.bait = null;
    if (sound) {
      if (e.mode !== 'chase') w.emit({ kind: 'notice', who: e.id, x: e.x, y: e.y });
      Object.assign(e, { mode: 'chase', heard: sound, goal: sound, stuck: 0, searchLeft: N.search });
      const there = dist(sound, hero) === 0;
      if (near(w, e, sound)) {
        const cells = fan(e, ...DIRS8[dirTo(e, sound)]).filter((p) => open(w, p));
        if (announce(w, e, 'widow_fangs', cells, 1)) return true;
        if (there) w.strike(e, { dmg: N.jab });
        return true;
      }
      moveToward(w, e, [cell(sound)]);
      return true;
    }
    if (e.mode === 'chase') {
      e.mode = 'search';
      w.emit({ kind: 'lost', who: e.id });
    }
    if (e.mode !== 'search' || !e.heard) {
      calm(w, e);
      return true;
    }
    if (dist(e, e.heard) <= 1 || !moveToward(w, e, [cell(e.heard)])) { // пришла, а там тихо
      if (--e.searchLeft <= 0) {
        e.heard = null;
        goHome(e);
      } else wander(w, e);
    }
    return true;
  }

  // ---------- исполнение объявленных ударов ----------

  const missed = (w, e) => { if (!w.s.over && !w.moved && e.hp > 0 && !e.open) w.expose(e); };
  Object.assign(AI.STRIKES, {
    snares(w, e, cells) {
      const set = [];
      for (const p of cells) {
        const c = cell(p);
        const hero = w.who[c] === w.s.hero;
        if (!hero && (!snareFits(w, c) || AI.seals(w, c))) continue;
        if (hero && w.obj[c] && !Content.OBJECTS[w.obj[c].type].decor) continue;
        w.clearDecor(c);
        const o = { type: 'snare_trap', ...xy(p), blocks: false, opaque: false, by: e.id };
        w.s.map.objects.push(o);
        w.obj[c] = o;
        set.push(xy(p));
      }
      if (!set.length) return;
      w.emit({ kind: 'snare_set', who: e.id, cells: set });
      if (inside(w, set)) spring(w, w.s.hero); // сам встал туда, куда она целилась
    },
    echo_strike(w, e, cells) {
      if (!inside(w, cells) || !blow(w, e, E.mute_guard.strike, 'echo_strike')) missed(w, e);
    },
    echo_push(w, e, cells) {
      const { hero } = w.s;
      if (!inside(w, cells)) return missed(w, e);
      if (!blow(w, e, E.mute_guard.push, 'echo_push') || w.s.over || w.moved || e.hp <= 0 || !near(w, e, hero)) return;
      const [dx, dy] = DIRS8[dirTo(e, hero)];
      const to = { x: hero.x + dx, y: hero.y + dy };
      if (AI.fairShove(w, to)) w.shoveHero(e, to);
    },
    echo_shot(w, e, cells) {
      if (inside(w, cells)) blow(w, e, E.mute_guard.shot, 'echo_shot', true);
    },
    bone_throw(w, e, cells) {
      if (inside(w, cells)) blow(w, e, E.anselm.bone, 'bone_throw', true);
    },
    keg_roll(w, e, cells, { at }) {
      const o = w.obj[cell(at)];
      if (!o || o.type !== 'oil_barrel' || !near(w, e, at)) return missed(w, e); // бочку разбили, укатили или оттеснили его самого
      w.rollBarrel(o, at.x - e.x, at.y - e.y, e);
    },
    torch(w, e, cells) {
      if (inside(w, cells)) w.areaHit(e, E.cooper_rum.torch, E.cooper_rum.torchDc, 'torch');
      if (w.s.over) return;
      for (const p of cells) w.igniteOil(cell(p), e.type);
    },
    widow_fangs(w, e, cells) {
      if (inside(w, cells)) blow(w, e, R.ENEMIES.blind_widow.dmg, 'widow_fangs'); // промах её не открывает: услышит, куда отошли
    },
  });
  Object.assign(AI.KINDS, { sister_needle: sister, mute_guard: guard, morn_blade: melee, morn_bow: archer, anselm, cooper_rum: cooper });
  Object.assign(AI.HOOKS, { morn_blade: vigil, morn_bow: vigil, anselm: hunger, blind_widow: widow });
  for (const attack of ['echo_strike', 'echo_push', 'widow_fangs']) AI.ROOTED.add(attack); // столкнули с места — удар сорван
  AI.PRESSING.add('echo_shot');
  for (const type of ['mute_guard', 'morn_blade', 'anselm', 'cooper_rum']) AI.LUNGERS.add(type);

  // ---------- прочие врезки боя ----------

  /* Почему по нему бьют с преимуществом, хотя он не «открыт»: ест или не слышит героя. */
  const unaware = (e) => (e.type === 'anselm' && e.dish ? 'feast' : e.type === 'blind_widow' && e.mode !== 'chase' ? 'unheard' : false);

  /* Одна из вещей награды — фирменная, если подходит герою и на нём нет такой же или лучше. */
  function signature(w, e, options) {
    const { hero } = w.s;
    const ids = (E.signature[e.type] || []).filter((id) => ['any', hero.kind].includes(Items.ITEMS[id].kind));
    if (!ids.length || options.some((o) => ids.includes(o.id))) return options;
    const id = w.pick(ids);
    const at = w.int(0, options.length - 1);
    const worn = hero.gear[Items.ITEMS[id].slot];
    if (worn && worn.id === id && worn.tier + worn.plus >= options[at].tier) return options;
    return options.map((o, k) => (k === at ? Items.make(id, o.tier) : o));
  }

  return { TYPES, spring, index, loose, disarm, note, mourn, trade, hurt, unaware, signature, partner };
});
