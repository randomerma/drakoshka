/* Показ Новобранца в ведре и Мимика-попутчика (правила — src/camp-foes.js). Глобал: CampFoesView. Подключать после zone-view.js, до game.js.
 *
 * create(d) → для game.js; d — его функции и геттеры.
 *   shows              показ событий: вливается в SHOW
 *   refresh()          после каждого хода: что можно сделать, первые подсказки
 *   dress(e)           облик врага или null, если враг не отсюда
 *   ghosts()           деревья, которые герой помнит на старом месте, хотя мимик уже отошёл
 *   treeAt(c)          притворщик на клетке, как его видит игрок: дерево с сапогом
 *   tap(c)             касание клетки: true — разобрались; card(c) — карточка по удержанию (мимик назван деревом)
 *   buttons(), aimed(aiming, c)   ряд кнопок и выбор клетки
 *   notes(e), held()   строки карточки врага; метка «вас держат»
 *   strike(ev, by)     удар своих приёмов: true — показан
 *   paintGround / paintOver(g, box)   чего герой не видит спиной; нос ведра, слежение, дрожь у жаровни */
(function (root) {
  'use strict';

  const { CampFoes, Combat, Fx } = root;
  const { TREE, T } = CampFoes;
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const ART = ['recruit', 'recruit_run', 'recruit_stun', 'tree_mimic', 'tree_mimic_open'];
  const GLOW = 3;   // так близко от жаровни видно, что дерево шевелится
  const BACK = 5;   // так далеко закрашено то, что за спиной
  const SAY = {
    recruit: 'Новобранец в ведре. Слышит шаги и удары, постоите — потеряет. Стукните по ведру: нос повернётся вправо',
    gaze: 'Дерево с сапогом ходит, пока вы не смотрите. Смотрите вы туда, куда шагнули; что за спиной — в тени',
    boot: 'С ветки свисает сапог. Откуда он там?',
    raid: 'У края лагеря стало на одно дерево больше',
    tap: ['Стукнуть по ведру', 'нос повернётся '],
    knock: ['Постучать', 'дерево ли это? Хода не тратит'],
    watch: ['Следить', 'пока смотрите, не сдвинется'],
    unwatch: ['Отвернуться', 'снова смотреть, куда шагаете'],
  };

  function create(d) {
    let opts = [];
    const same = (a, b) => a.x === b.x && a.y === b.y;
    const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    const enemies = () => (d.show.camp ? d.show.enemies : []);
    const treeAt = (c) => enemies().find((e) => e.disguised === TREE && same(e, c) && d.remembered(e)) || null;
    const lurking = () => enemies().some((e) => e.type === TREE && e.hp > 0);
    const lit = (e) => d.sees(e) && d.show.map.objects.some((o) => o.type === 'brazier' && dist(o, e) <= GLOW);
    const go = ({ type, x, y }) => d.perform({ type, x, y });
    const buzz = (kind) => root.Platform.buzz(kind);

    function refresh() {
      opts = d.show.camp ? Combat.foeOptions(d.run) : [];
      if (!d.show.camp || d.run.over) return;
      for (const e of enemies()) {
        if (e.type === 'recruit' && d.noticed(e.id) && d.teach('recruit')) d.hint(SAY.recruit, 6000);
        else if (e.disguised === TREE && d.sees(e) && dist(e, d.show.hero) <= 5 && d.teach('gaze')) d.hint(e.raid === undefined ? SAY.gaze : SAY.raid + '. ' + SAY.gaze, 6500);
      }
    }

    // ---------- облик ----------

    function dress(e) {
      if (e.type === 'recruit') return { ...e, look: e.open ? 'recruit_stun' : e.running ? 'recruit_run' : 'recruit', flip: e.nose === 3 }; // нарисован носом вправо
      if (e.type !== TREE) return null;
      if (!e.disguised) return { ...e, look: 'tree_mimic_open', flip: e.x < d.show.hero.x };
      const { hp, ...tree } = e; // полоски и подсветки у дерева нет
      return { ...tree, look: TREE, always: true, ...(lit(e) ? { lean: 0.07 * Math.sin((d.time || 500) / 170) } : {}) };
    }
    /* Ушёл, пока не видели: на экране стоит, где стоял. */
    const ghosts = () => (d.show.camp ? enemies().filter((e) => e.disguised === TREE && !d.remembered(e)).map((e) => d.memory(e)).filter((p) => p && !d.sees(p)).map((p) => ({ ...p, name: TREE, type: TREE, always: true })) : []);

    // ---------- касания ----------

    const option = (type, c) => opts.find((o) => o.type === type && same(o, c));
    const rap = (c) => { const o = option('tree_knock', c); return d.perform(o ? { type: o.type, x: c.x, y: c.y } : { type: 'attack', x: c.x, y: c.y }); };
    const reach = (c) => d.near(c) || !!option('tree_knock', c) || (d.sees(c) && Combat.canAttack(d.run, c.x, c.y));
    function tap(c) {
      if (!treeAt(c)) return false;
      if (d.teach('boot')) { d.hint(SAY.boot, 4500); d.save(); return true; }
      if (d.near(c)) rap(c);
      else d.goTo(c, () => d.hint(SAY.boot));
      return true;
    }
    function card(c) {
      if (!treeAt(c)) return null;
      const list = [];
      if (reach(c)) list.push([d.near(c) ? SAY.knock[0] : 'Выстрелить', () => rap(c), true]);
      const w = option('tree_watch', c);
      if (w) list.push([(w.on ? SAY.unwatch : SAY.watch)[0], () => go(w)]);
      return { at: c, sprite: TREE, title: 'Дерево', note: 'на ветке сапог', text: SAY.boot + ' Деревья сапог не носят. Пока смотрите, стоит смирно.' + (lit(c) ? ' В свете жаровни видно: шевелится.' : ''),
        ...(list.length ? { choices: [...list, ['Закрыть', () => {}]] } : {}) };
    }
    function buttons() {
      const list = [];
      const add = (type, [name, note], pic, some) => list.push([name, note, () => (some.length > 1 ? d.setAiming({ type: 'foes', name, list: some, cells: some.map(({ x, y }) => ({ x, y })) }) : go(some[0])), pic]);
      const taps = opts.filter((o) => o.type === 'recruit_tap');
      if (taps.length) add('recruit_tap', [SAY.tap[0], taps.length > 1 ? 'нос повернётся вправо' : SAY.tap[1] + taps[0].way], 'recruit', taps);
      const seen = opts.filter((o) => d.sees(o));
      const knocks = seen.filter((o) => o.type === 'tree_knock');
      if (knocks.length) add('tree_knock', SAY.knock, 'tree_walker', knocks);
      const watched = seen.find((o) => o.type === 'tree_watch' && o.on);
      const near = seen.filter((o) => o.type === 'tree_watch' && !o.on && treeAt(o)); // с сапогом: на прочие смотреть незачем
      if (watched) add('tree_watch', SAY.unwatch, TREE, [watched]);
      else if (near.length) add('tree_watch', SAY.watch, TREE, near);
      return list;
    }
    function aimed(aiming, c) {
      const o = aiming.list.find((q) => same(q, c));
      if (o) go(o);
      return !!o;
    }

    // ---------- карточка врага ----------

    function notes(e) {
      if (e.type === 'recruit') return ['нос смотрит ' + CampFoes.WAYS[e.nose], e.open ? 'оглушён' : e.telegraph ? '' : e.heard ? 'слышит вас' : 'прислушивается'];
      if (e.type === TREE) return [e.nailed > 0 ? 'язык прибит, ходов: ' + e.nailed : '', e.chew > 0 ? 'жуёт, укусов осталось: ' + e.chew : '', e.lost > 0 ? 'теряет вас из виду' : ''];
      return e.grudge ? ['зол на новобранца'] : [];
    }
    function held() {
      const { hero } = d.show;
      const e = enemies().find((q) => q.id === hero.heldBy);
      if (!e || e.type !== TREE) return null;
      return 'Вас жуёт мимик. Шаг прочь — вырваться: ' + Math.round(100 * Combat.escapeChance(d.show)) + '%';
    }

    // ---------- рисунки ----------

    /* Что у героя за спиной: туда он не смотрит. Видно, только пока здесь есть за кем следить. */
    function paintGround(g, { s, ox, oy, px }) {
      if (!d.show.camp || d.show.over || !lurking()) return;
      const { hero, map } = d.show;
      if (d.placeOf(d.show) !== 'forest' && !enemies().some((e) => e.type === TREE && (d.remembered(e) || !e.disguised))) return;
      if (!CampFoes.gaze(d.show)) return;
      g.save();
      g.fillStyle = 'rgba(24,14,52,.46)';
      for (let y = hero.y - BACK; y <= hero.y + BACK; y++) for (let x = hero.x - BACK; x <= hero.x + BACK; x++) {
        const p = { x, y };
        if (d.known(p) && map.tiles[y * map.w + x] !== 0 && !same(p, hero) && !CampFoes.ahead(d.show, p)) g.fillRect(ox + x * s, oy + y * s, s, s);
      }
      g.restore();
    }
    /* Треугольник у клетки p в сторону way (радианы от севера). */
    function pointer(g, { s, ox, oy, px }, p, angle, size, color, off) {
      g.save();
      g.translate(ox + (p.x + 0.5 + (p.dx || 0)) * s, oy + (p.y + 0.42 + (p.dy || 0)) * s);
      g.rotate(angle);
      g.translate(0, -s * off);
      for (const [w, fill] of [[px * 2, '#0d0a0d'], [0, color]]) {
        g.fillStyle = fill;
        g.beginPath();
        g.moveTo(0, -s * size - w * 1.4);
        g.lineTo(s * size * 0.8 + w, s * size * 0.45 + w);
        g.lineTo(-s * size * 0.8 - w, s * size * 0.45 + w);
        g.fill();
      }
      g.restore();
    }
    function tag(g, { s, ox, oy }, c, text, color) {
      const size = s * 0.28;
      g.save();
      g.font = '700 ' + Math.round(size) + 'px "Segoe UI", Roboto, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const [x, y] = [ox + (c.x + 0.5) * s, oy + (c.y - 0.62) * s];
      const w = g.measureText(text).width + size * 0.6;
      g.fillStyle = 'rgba(13,10,13,.86)';
      g.fillRect(x - w / 2, y - size * 0.62, w, size * 1.24);
      g.fillStyle = color;
      g.fillText(text, x, y);
      g.restore();
    }
    function paintOver(g, box) {
      if (!d.show.camp) return;
      const { hero } = d.show;
      const time = d.time || 0;
      for (const e of enemies()) {
        if (e.type === 'recruit' && e.hp > 0 && d.noticed(e.id) && e.alpha === undefined) {
          const beat = e.telegraph && time ? 0.05 * Math.sin(time / 110) : 0;
          pointer(g, box, e, e.nose * Math.PI / 2, 0.36, e.open ? '#9aa4b4' : e.telegraph ? '#ff6a4c' : '#ffe066', 0.6 + beat);
        }
        if (e.type !== TREE) continue;
        if (e.nailed > 0 && d.noticed(e.id)) tag(g, box, e, 'прибит: ' + e.nailed, '#9fe8f0');
        if (e.disguised && d.remembered(e) && lit(e)) tag(g, box, e, 'шевелится!', '#ffb53d');
      }
      const gaze = d.show.over || !lurking() ? null : CampFoes.gaze(d.show);
      if (!gaze || (d.placeOf(d.show) !== 'forest' && !enemies().some((e) => e.type === TREE && (d.remembered(e) || !e.disguised)))) return;
      if (gaze.dx || gaze.dy) pointer(g, box, hero, Math.atan2(gaze.dx, -gaze.dy), 0.15, '#bfe6ff', 0.66);
      if (!gaze.at || !d.sees(gaze.at)) return;
      g.save();
      g.strokeStyle = 'rgba(190,230,255,.85)';
      g.lineWidth = box.px * 2;
      g.setLineDash([box.s * 0.16, box.s * 0.14]);
      g.beginPath();
      g.moveTo(box.ox + (hero.x + 0.5) * box.s, box.oy + (hero.y + 0.4) * box.s);
      g.lineTo(box.ox + (gaze.at.x + 0.5) * box.s, box.oy + (gaze.at.y + 0.4) * box.s);
      g.stroke();
      g.restore();
      Fx.choice(g, box, gaze.at, time, '190,230,255');
    }

    // ---------- события ----------

    /* true — удар показан, дальше общие события. */
    async function strike(ev, by) {
      if (!/^(recruit_charge|tree_tongue|tree_chew)$/.test(ev.attack)) return false;
      const cells = ev.cells.filter(d.sees);
      if (!cells.length) return true;
      if (ev.attack === 'recruit_charge') {
        if (by) by.running = true;
        d.sound('swing');
        d.effect(Fx.flash(cells, '#ffe066', 220));
        await d.pause(80);
      } else if (ev.attack === 'tree_tongue') {
        const from = by && { x: by.x, y: by.y };
        d.sound('slime');
        if (from) d.effect(Fx.tongue(from, ev.cells.reduce((a, c) => (dist(c, from) > dist(a, from) ? c : a))));
        await d.pause(200);
      } else {
        d.sound('mimic', 0.7);
        for (const c of cells) d.effect(Fx.burst({ x: c.x, y: c.y }, ['#c8434f', '#f2ead2'], 8, 0.7));
        await d.pause(140);
      }
      return true;
    }
    const shows = {
      recruit_hear(ev) { if (d.noticed(ev.who)) { d.say(ev, '?', '#ffd27a', 0.7); d.log('Новобранец услышал шум'); } },
      recruit_face(ev) { const e = d.being(ev.who); if (e) e.nose = ev.nose; },
      async recruit_turn(ev) {
        const e = d.being(ev.who);
        if (!e) return;
        e.nose = ev.nose;
        if (ev.cells && e.telegraph) e.telegraph = { ...e.telegraph, cells: ev.cells, in: ev.in };
        if (!d.noticed(ev.who)) return;
        d.sound('trap', 0.8);
        d.say(e, 'дзынь!', '#ffe066', 0.45);
        d.effect(Fx.ring({ x: e.x, y: e.y }, 0.9, '#ffe066', 260));
        const danger = !!e.telegraph && e.telegraph.cells.some((c) => same(c, d.show.hero));
        d.log('Ведро повернулось ' + CampFoes.WAYS[ev.nose] + (danger ? ': прямо на вас!' : ''), danger ? 'bad' : 'good');
        if (danger) buzz('hit');
        await d.pause(110);
      },
      async recruit_crash(ev) {
        const e = d.being(ev.who);
        if (e) delete e.running;
        if (!d.noticed(ev.who)) return;
        d.sound('collide');
        d.shake(ev.hit ? 5 : 3);
        d.effect(Fx.burst({ x: ev.x, y: ev.y }, ['#c9d6e4', '#8d8581'], 10, 0.9));
        if (!ev.hit) d.say(ev, 'бум!', '#c9d6e4', 0.45);
        d.log(ev.hit ? 'Новобранец налетел с копьём' : 'Новобранец пробежал и оглушил сам себя', ev.hit ? 'bad' : 'good');
        await d.pause(90);
      },
      recruit_grudge(ev) {
        const e = d.being(ev.who);
        if (e) e.grudge = { id: ev.target };
        if (!d.noticed(ev.who)) return;
        d.say(ev, 'Ах ты!', '#ff8a4a', 0.6);
        d.log(d.nameOf(ev.who) + ': теперь бьёт новобранца', 'good');
      },
      async tree_open(ev) {
        const e = d.being(ev.who);
        if (!e) return;
        e.disguised = null;
        e.mode = 'chase';
        d.relight();
        if (!d.noticed(ev.who)) return;
        d.say(e, 'Дупло открылось!', '#ff5a3c', 0.6);
        d.log('Дерево раскрыло пасть: это мимик', 'bad');
        d.sound('mimic');
        buzz('hurt');
        await d.tween(220, (t) => { e.grow = 1 + Math.sin(t * Math.PI) * 0.25; });
        delete e.grow;
      },
      async tree_mask(ev) {
        const e = d.being(ev.who);
        if (!e) return;
        const seen = d.noticed(ev.who);
        Object.assign(e, { disguised: TREE, telegraph: null, open: false });
        d.look();
        if (seen) d.log('Мимик снова притворился деревом');
      },
      async tree_grow(ev) {
        d.look();
        const e = d.being(ev.who);
        if (!e || !d.sees(ev)) return;
        d.effect(Fx.burst({ x: ev.x, y: ev.y }, ['#5d7a48', '#8a5a30'], 14, 1));
        d.log(SAY.raid, 'bad');
        await d.tween(320, (t) => { e.grow = 0.2 + 0.8 * t; });
        delete e.grow;
      },
      tree_creep(ev) {
        d.look();
        const e = d.being(ev.who);
        if (e && lit(e)) d.log('У жаровни шевельнулось дерево', 'bad');
      },
      async tree_nailed(ev) {
        const e = d.being(ev.who);
        if (e) Object.assign(e, { nailed: T.nailed, telegraph: null, open: false });
        if (!d.noticed(ev.who)) return;
        d.say(ev, 'Язык прибит!', '#9fe8f0', 0.6);
        d.sound('arrow_hit');
        d.log('Стрела прибила язык: мимик два хода не опасен', 'good');
        await d.pause(120);
      },
      tree_spit(ev) { if (d.noticed(ev.who)) { d.say(ev, 'тьфу!', '#ff9ab8', 0.5); d.sound('slime'); d.log('Мимик выплюнул добычу: он открыт', 'good'); } },
      async tree_knock(ev) {
        d.sound('break_wood', 0.6);
        d.say(ev, 'тук-тук', '#c9a878', 0.5);
        d.log('Просто дерево');
        await d.pause(90);
      },
      tree_watch(ev) { d.look(); if (ev.on) d.say(ev, 'слежу', '#bfe6ff', 0.4); },
    };

    return { shows, refresh, dress, ghosts, treeAt, tap, card, buttons, aimed, notes, held, strike, paintGround, paintOver };
  }

  root.CampFoesView = { create, ART };
})(typeof self !== 'undefined' ? self : this);
