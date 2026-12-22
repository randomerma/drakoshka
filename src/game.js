/* Игра: ввод, показ событий, экраны. Правил здесь нет — ход считает только Combat.act.
 *
 * run  — настоящее состояние забега (после хода), его и сохраняем.
 * show — то, что сейчас на экране: копия run до хода, которую события по одному доводят до run.
 *        По концу показа show заменяется копией run, поэтому разойтись они не могут. */
(function (root) {
  'use strict';

  const { MapGen, Content, Rules, Items, Combat, MapRender, Dice, Platform, Texts, Fx } = root;
  const { W, H, WALL, FLOOR, CHASM, idx, inside } = MapGen;
  const { OBJECTS, ENEMIES, MARKERS } = Content;
  const $ = (id) => document.getElementById(id);
  const canvas = $('view');
  const stage = $('stage');
  const view = MapRender.createView(canvas);
  const dice = Dice.create(stage);
  const calm = root.matchMedia('(prefers-reduced-motion: reduce)');
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  /* spare — чем заменить рисунок, если файла нет. */
  const picture = (name, className = '', spare = name) => el('img', {
    src: 'assets/textures/' + name + '.png', alt: '', className, draggable: false,
    onerror() { this.onerror = null; this.src = MapRender.spare(spare); },
  });
  const heroPicture = (hero) => picture(hero.kind === 'bow' ? 'hero_bow' : 'hero');

  const HOLD_MS = 450;
  const STEP_MS = 110;
  const PHASE_MS = 1900;  // на столько рассчитан показ бросков стаи, ходьба и эффекты сверх этого
  const SPEEDS = { normal: ['Обычно', 1], fast: ['Быстро', 0.5], off: ['Без анимации', 0] };

  let run = null;
  let show = null;
  let explored = new Uint8Array(W * H);
  let visible = new Uint8Array(W * H);
  let talked = [];        // этажи, где встречный уже высказался
  let game = 0;           // номер забега: показ старого забега прерывается, когда начат новый
  let busy = false;
  let quiet = true;       // в показе нет бросков: новый тап можно запомнить на потом
  let queued = null;
  let walk = null;
  let aiming = false;     // выбор клетки для толчка
  let speed = SPEEDS[Platform.readSpeed()] ? Platform.readSpeed() : 'normal';
  let hurry = false;
  let rate = 1;
  const stats = { foePhase: 0, foeRolls: 0 };

  const cellOf = (p) => idx(p.x, p.y);
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const dist = Combat.dist;
  const sees = (p) => inside(p.x, p.y) && visible[cellOf(p)] === 1;
  const spotted = (e) => !e.disguised && sees(e); // только такого врага интерфейс вправе показать
  const foeAt = (p) => show.enemies.find((e) => same(e, p) && spotted(e));

  // ---------- то, что на экране ----------

  function copy(s) {
    return {
      ...s, hero: { ...s.hero, gear: { ...s.hero.gear }, feats: s.hero.feats.slice() },
      map: { ...s.map, secret: s.map.secret && { ...s.map.secret }, objects: s.map.objects.map((o) => ({ ...o })), dragon: s.map.dragon && { ...s.map.dragon } },
      enemies: s.enemies.map((e) => ({ ...e })), corpses: s.corpses.slice(), fires: s.fires.slice(), infection: s.infection.slice(),
    };
  }

  let shut = new Uint8Array(W * H);
  let lightSign = '';
  const scene = {
    get map() { return show.map; },
    get hero() { return show.hero; },
    get corpses() { return show.corpses; },
    get beings() { return [...show.enemies, show.map.npc, show.map.dragon].filter(Boolean); },
    get explored() { return explored; },
    get visible() { return visible; },
    get target() { return walk && walk.target; },
    get exit() { return show.exitOpen ? show.map.exit : null; },
    get lights() { return show.fires.map((f) => ({ x: f.x, y: f.y, radius: 3.6, power: 0.7 })); },
    opened: new Set(), reveal: false,
    opaque: (x, y) => shut[idx(x, y)] === 1,
    paintGround, paintOver,
  };

  function look() {
    visible = Combat.visible(show);
    visible.forEach((v, c) => { if (v) explored[c] = 1; });
    view.dirty = true;
  }
  /* Свет пересчитывается, только если изменились огни или преграды. */
  function relight(force) {
    const sign = show.map.objects.map((o) => (o.opaque || (OBJECTS[o.type].light && !o.used) ? o.type[0] + cellOf(o) : '')).join('') +
      '|' + show.fires.map(cellOf).join();
    if (!force && sign === lightSign) return;
    lightSign = sign;
    shut = Uint8Array.from(show.map.tiles, (t) => (t === WALL ? 1 : 0));
    for (const o of show.map.objects) if (o.opaque) shut[cellOf(o)] = 1;
    for (const e of show.enemies) if (e.disguised && OBJECTS[e.disguised].opaque) shut[cellOf(e)] = 1;
    if (!force) view.updateLights();
  }

  function adoptFloor(next) {
    show = copy(next);
    explored = new Uint8Array(W * H);
    enterScene();
  }
  function enterScene() {
    look();
    relight(true);
    view.setState(scene);
    effects.length = 0;
    focusHero();
  }
  /* Стены меняются только вместе с тайником: тогда карта рисуется заново. */
  function rebuild(from) {
    Object.assign(show.map, { tiles: from.tiles, walls: from.walls, secret: from.secret && { ...from.secret } });
    look();
    relight(true);
    view.setState(scene);
  }
  function sync() {
    if (show.floor !== run.floor) return adoptFloor(run);
    const opened = !!run.map.secret && run.map.secret.open !== show.map.secret.open;
    show = copy(run);
    if (opened) return rebuild(run.map);
    look();
    relight();
  }

  // ---------- время и анимация ----------

  const ms = (t) => t * SPEEDS[speed][1] * (hurry ? 0.3 : 1) * rate;
  const tweens = new Set();
  /* Срок держит таймер, а не кадры: в скрытой вкладке показ всё равно дойдёт до конца. */
  function tween(time, step) {
    const life = ms(time);
    if (life <= 0 || document.hidden) { step(1); view.dirty = true; return Promise.resolve(); }
    return new Promise((resolve) => {
      const t = { start: performance.now(), life, step };
      t.end = () => {
        if (!tweens.delete(t)) return;
        clearTimeout(t.timer);
        step(1);
        view.dirty = true;
        resolve();
      };
      t.timer = setTimeout(t.end, life);
      tweens.add(t);
      step(0);
    });
  }
  const pause = (time) => tween(time, () => {});
  function rush() {
    if (!busy) return;
    hurry = true;
    for (const t of [...tweens]) t.end();
  }

  const effects = [];
  function effect(fx, always) {
    if ((speed === 'off' || calm.matches) && !always) return;
    effects.push({ ...fx, start: performance.now() });
    view.dirty = true;
  }
  const say = (p, value, color, size) => effect(Fx.text({ x: p.x, y: p.y }, value, color, size), true);

  let flying = [];
  const settle = async () => { const all = flying; flying = []; await Promise.all(all); };

  function slide(b, from, to, time, hop) {
    return tween(time, (t) => {
      b.dx = (from.x - to.x) * (1 - t);
      b.dy = (from.y - to.y) * (1 - t) - (hop ? Math.sin(t * Math.PI) * 0.09 : 0);
      if (t === 1) { delete b.dx; delete b.dy; }
    });
  }
  function lunge(b, to) {
    const k = 0.42 / Math.max(1, Math.hypot(to.x - b.x, to.y - b.y));
    return tween(150, (t) => {
      const push = Math.sin(t * Math.PI) * k;
      b.dx = (to.x - b.x) * push;
      b.dy = (to.y - b.y) * push;
      if (t === 1) { delete b.dx; delete b.dy; }
    });
  }
  function flash(b, color) {
    b.flash = color;
    setTimeout(() => { delete b.flash; view.dirty = true; }, 110);
  }
  function shake(power) {
    if (speed === 'off' || calm.matches) return;
    tween(220, (t) => {
      const k = t === 1 ? 0 : power * (1 - t);
      canvas.style.transform = k ? `translate(${Math.sin(t * 40) * k}px,${Math.cos(t * 33) * k}px)` : '';
    });
  }

  // ---------- показ событий ----------

  const being = (id) => (id === 'hero' ? show.hero : id === 'dragon' ? show.map.dragon : show.enemies.find((e) => e.id === id));
  const noticed = (id) => {
    if (id === 'hero') return true;
    const b = being(id);
    return !!b && (id === 'dragon' ? sees(b) : spotted(b));
  };
  const typeName = (type) => (ENEMIES[type] || MARKERS[type] || OBJECTS[type]).name;
  const SOURCES = { fire: 'огонь', spikes: 'шипы', fall: 'падение', infection: 'зараза', lightning: 'молния', chain: 'цепь', dragon_fire: 'огонь дракошки',
    barrel: 'бочка', collide: 'столкновение', thorns: 'шипы щита', reflect: 'отражённая стрела', splitbow: 'вторая цель', dagger: 'кинжал' };
  const nameOf = (id) => {
    if (id === 'hero') return 'Вы';
    if (id === 'dragon') return 'Дракошка';
    const b = being(id);
    return b ? typeName(b.type) : '';
  };
  const colors = {
    rats: ['#7d6a5e', '#b3261e'], skeleton_archer: ['#e6dfc8', '#a99a82'], slime: ['#7ac74a', '#4e8f30'], ghost: ['#dff2ff', '#93bfdc'],
    microbe: ['#c25ad0', '#9bdc4a'],
  };
  const gore = (type) => colors[type] || ['#b3261e', '#7a1512', '#d8ccb0'];

  let swing = null;       // замах ждёт исхода броска: { who, target, style, from, to }
  let swarm = false;      // вражеских бросков больше двух — показываем пачкой
  async function finishSwing(hit) {
    const a = swing;
    swing = null;
    if (!a) return;
    const b = being(a.who);
    if (a.style === 'shoot') {
      const to = hit ? a.to : { x: a.to.x + (a.to.y === a.from.y ? 0.3 : 0.55), y: a.to.y + (a.to.x === a.from.x ? 0.3 : 0.45) };
      const time = Math.min(260, 60 + dist(a.from, a.to) * 32);
      effect(Fx.arrow(a.from, to, ms(time)));
      return pause(time);
    }
    if (!b || !noticed(a.who)) return;
    if (hit) effect(Fx.slash(a.from, a.to, a.who === 'hero' ? '#ffffff' : '#ff8a70'));
    const move = lunge(b, a.to);
    if (hit) { flying.push(move); await pause(70); } else await move;
  }

  const SHOW = {
    invalid(ev) { hint(Texts.REASONS[ev.reason] || (OBJECTS[ev.reason] ? OBJECTS[ev.reason].name + (/^(crate|urn|column|burrow)$/.test(ev.reason) ? '. Долгое нажатие: разбить' : '') : 'Так нельзя')); },

    async roll(ev) {
      if (ev.path) return SHOW.barrel(ev);
      const shaky = ev.purpose === 'attack' && being(ev.whoId);
      if (shaky && shaky.staggered) { shaky.staggered = false; tags(); }
      const own = ev.side === 'hero';
      if (![ev.whoId, ev.targetId].some((id) => (typeof id === 'number' || id === 'hero' || id === 'dragon') && noticed(id))) return;
      if (own) {
        dice.setSpeed(speed === 'off' ? 'off' : hurry || ev.purpose !== 'attack' ? 'fast' : speed);
        $('pack').classList.remove('on');
        await dice.play(ev);
      } else if (swarm) {
        packRow(ev);
        await pause(ev.purpose === 'attack' ? 200 : 80);
      } else {
        dice.setSpeed(speed === 'off' ? 'off' : 'fast');
        await dice.play(ev);
      }
      if (ev.purpose === 'attack' && ev.outcome === 'miss') {
        await finishSwing(false);
        const b = being(ev.targetId);
        if (b) say(b, 'мимо', '#c9bfc4', 0.36);
        log(ev.whoId === 'hero' ? 'Вы промахнулись' : nameOf(ev.whoId) + ': мимо');
      }
      if (ev.check === 'escape' && ev.outcome === 'success') log('Вы вырвались', 'good');
    },

    async attack(ev, next) {
      if (swing) await finishSwing(false);
      swing = ev;
      if (ev.who === 'hero') Platform.buzz('hit');
      if (next && (next.kind === 'roll' || next.kind === 'reveal')) return;
      await finishSwing(true);
    },

    async damage(ev) {
      const b = being(ev.target);
      if (!b) return;
      if (swing && ev.who === swing.who) await finishSwing(true);
      b.hp = ev.hp;
      if (ev.target === 'hero') {
        flash(b, '#ff3a28');
        say(b, '−' + ev.amount, '#ff5a46', 0.55);
        shake(Math.min(9, 3 + ev.amount * 0.5));
        $('hurt').classList.add('on');
        setTimeout(() => $('hurt').classList.remove('on'), 60);
        Platform.buzz('hurt');
        health();
        const source = SOURCES[ev.cause] || (noticed(ev.who) ? nameOf(ev.who) : 'кто-то из темноты');
        log('Вы: −' + ev.amount + ' здоровья (' + source.toLowerCase() + ')', 'bad');
        return pause(swarm ? 60 : 160);
      }
      if (!noticed(ev.target)) return;
      flash(b, '#ffffff');
      say(b, '−' + ev.amount, '#ffe27a', 0.5);
      effect(Fx.burst(b, gore(b.type), 7, 0.6, 320));
      log(nameOf(ev.target) + ': −' + ev.amount + (SOURCES[ev.cause] ? ' (' + SOURCES[ev.cause] + ')' : ''));
      await pause(110);
    },

    async heal(ev) {
      const b = being(ev.target);
      if (!b) return;
      b.hp = ev.hp;
      if (ev.target === 'hero') health();
      else if (!noticed(ev.target)) return;
      say(b, '+' + ev.amount, '#9fe07a', 0.5);
      log(nameOf(ev.target) + ': +' + ev.amount + ' здоровья', ev.target === 'hero' ? 'good' : '');
      await pause(120);
    },

    async move(ev) {
      const b = being(ev.who);
      if (!b) return;
      const before = sees(ev.from) && !b.disguised;
      b.x = ev.to.x;
      b.y = ev.to.y;
      if (ev.who === 'hero') { look(); following = true; }
      if (ev.who !== 'hero' && !before && !noticed(ev.who)) return;
      const walked = ev.how === 'walk';
      flying.push(slide(b, ev.from, ev.to, walked ? STEP_MS : 170, walked));
      if (!walked) await settle();
    },

    turn(ev) { const b = being(ev.who); if (b) b.facing = ev.facing; },

    async push(ev) {
      if (!noticed(ev.who) && !noticed(ev.target)) return;
      const a = being(ev.who);
      const b = being(ev.target);
      if (a && b) await lunge(a, b);
      if (!ev.success && b) { say(b, 'устоял', '#c9bfc4', 0.34); log(ev.target === 'hero' ? 'Вы устояли на ногах' : nameOf(ev.target) + ': устоял'); }
      if (ev.success && ev.who === 'hero' && b) log('Толчок удался: ' + nameOf(ev.target).toLowerCase());
      if (ev.success && ev.target === 'hero') { log('Вас толкнули', 'bad'); Platform.buzz('hurt'); }
    },

    async pull(ev) {
      const b = being(ev.who);
      if (b) effect(Fx.chain(b, ev.from));
      log('Цепь тащит вас к боссу', 'bad');
      await pause(180);
    },

    async fall(ev) {
      const b = being(ev.who);
      if (!b || (!noticed(ev.who) && !sees(ev))) return;
      log(ev.who === 'hero' ? 'Вы падаете!' : nameOf(ev.who) + ': падает вниз', ev.who === 'hero' ? 'bad' : 'good');
      b.fallen = true;
      await tween(380, (t) => { b.grow = 1 - t * 0.95; b.tilt = t * 3; b.alpha = 1 - t * t; });
    },

    async floor() {
      $('fade').classList.add('on');
      await pause(200);
      adoptFloor(run);
      $('fade').classList.remove('on');
      banner('Этаж ' + run.floor, run.floor === MapGen.MAX_FLOOR ? 'Здесь логово босса' : '');
      log('Этаж ' + run.floor);
    },

    async death(ev) {
      const b = being(ev.who);
      if (!b) return;
      if (ev.who === 'hero') {
        Platform.buzz('bad');
        await tween(500, (t) => { b.tilt = t * 1.45; b.alpha = 1 - t * 0.35; });
        return;
      }
      if (noticed(ev.who)) {
        log('Враг повержен: ' + nameOf(ev.who).toLowerCase(), 'good');
        if (!b.fallen) {
          effect(Fx.burst(b, gore(b.type), 18, 1));
          await tween(200, (t) => { b.alpha = 1 - t; b.grow = 1 - t * 0.35; });
        }
      }
      drop(ev.who);
    },
    corpse(ev) { show.corpses = [...show.corpses, { id: ev.id, x: ev.x, y: ev.y, type: ev.type }]; },
    corpse_gone(ev) {
      show.corpses = show.corpses.filter((k) => k.id !== ev.id);
      if (sees(ev)) effect(Fx.burst(ev, ev.cause === 'burned' ? ['#ffb53d', '#e0561c'] : ['#c9b79c', '#5a1418'], 10, 0.6));
    },
    eat(ev) { if (noticed(ev.who)) { say(ev, 'хрум', '#d8b0a0', 0.32); effect(Fx.burst(ev, ['#b3261e', '#d8ccb0'], 5, 0.4, 350)); } },

    notice(ev) { if (noticed(ev.who)) { say(being(ev.who), '!', '#ff5a3c', 0.8); log(nameOf(ev.who) + ': вас заметили', 'bad'); } },
    lost(ev) { if (noticed(ev.who)) say(being(ev.who), '?', '#ffd27a', 0.6); },
    hear(ev) { if (noticed(ev.who)) say(being(ev.who), '?', '#ffd27a', 0.6); },
    noise(ev) { effect(Fx.ring(ev, Math.min(4, ev.radius * 0.45), '#e9dfd2', ev.radius > 6 ? 900 : 600)); },

    async telegraph(ev) {
      if (ev.who === 'dragon') show.dragonFire = ev.cells;
      else {
        const b = being(ev.who);
        if (b) b.telegraph = { attack: ev.attack, cells: ev.cells, in: ev.in };
      }
      if (!ev.cells.some(sees)) return;
      const inside = ev.cells.some((c) => same(c, show.hero)) && ev.who !== 'dragon';
      if (noticed(ev.who)) log(nameOf(ev.who) + ': ' + { smash: 'замахивается', lightning: 'зовёт молнию', chain: 'раскручивает цепь', dragon_fire: 'набирает огонь' }[ev.attack], inside ? 'bad' : '');
      if (inside) Platform.buzz('hit');
      await pause(160);
    },
    async strike(ev) {
      if (ev.who === 'dragon') show.dragonFire = null;
      else { const b = being(ev.who); if (b) b.telegraph = null; }
      const cells = ev.cells.filter(sees);
      if (!cells.length) return;
      if (ev.attack === 'lightning') { cells.forEach((c) => effect(Fx.bolt(c))); shake(5); } else if (ev.attack === 'chain') {
        const b = being(ev.who);
        if (b) effect(Fx.chain(b, ev.cells[ev.cells.length - 1]));
      } else {
        effect(Fx.flash(cells, ev.attack === 'smash' ? '#ffd9a0' : '#ff9a3d'));
        if (ev.attack === 'smash') { shake(6); cells.forEach((c) => effect(Fx.burst(c, ['#8d8581', '#6b6462'], 8, 0.7))); }
        else cells.forEach((c) => effect(Fx.burst(c, ['#ffb53d', '#e0561c', '#fff0a8'], 8, 0.7)));
      }
      const b = being(ev.who);
      if (b && ev.attack === 'smash' && noticed(ev.who)) flying.push(lunge(b, cells[0]));
      await pause(200);
    },

    async spawn(ev) {
      const born = run.enemies.find((e) => e.id === ev.who);
      const stat = Rules.ENEMIES[ev.type];
      const e = { ...(born || { id: ev.who, type: ev.type, hp: stat.hp, maxHp: stat.hp, mode: 'chase' }), x: ev.x, y: ev.y, telegraph: null };
      if (e.type === 'shieldbearer' && e.facing === undefined) e.facing = 2;
      show.enemies.push(e);
      if (!noticed(ev.who)) return;
      log(ev.cause === 'burrow' ? 'Из норы лезут крысы' : ev.cause === 'story' ? 'Микроб вырвался наружу!' : nameOf(ev.who) + ': разделился', 'bad');
      const effectColors = gore(ev.type);
      effect(Fx.burst(ev, effectColors, 12, 0.8));
      await tween(ev.cause === 'story' ? 500 : 180, (t) => { e.grow = 0.2 + t * 0.8; });
      delete e.grow;
    },
    split(ev) { [ev.who, ev.into].forEach((id, i) => { const b = being(id); if (b) { b.hp = ev.hp[i]; b.maxHp = ev.hp[i]; } }); },

    async reveal(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.disguised = null;
      b.mode = 'chase';
      relight(true);
      view.updateLights();
      look();
      if (!noticed(ev.who)) return;
      say(b, ev.crit ? 'Мимик! Врасплох' : 'Мимик!', '#ff5a3c', 0.5);
      log(ev.crit ? 'Это мимик, и вы ударили первым!' : 'Это мимик!', ev.crit ? 'good' : 'bad');
      effect(Fx.burst(b, ['#8a5a30', '#f2ead2', '#c8434f'], 16, 1));
      shake(5);
      Platform.buzz('hurt');
      await tween(260, (t) => { b.grow = 1 + Math.sin(t * Math.PI) * 0.35; });
      delete b.grow;
    },
    grab(ev) { show.hero.heldBy = ev.who; say(show.hero, 'схвачен', '#ff9c88', 0.36); log('Мимик схватил вас', 'bad'); tags(); },
    release() { show.hero.heldBy = null; tags(); },
    async buff(ev) {
      const b = being(ev.target);
      if (!b) return;
      b.buff = ev.turns;
      if (!noticed(ev.target)) return;
      say(b, 'сила!', '#ffab4a', 0.4);
      effect(Fx.ring(b, 0.9, '#ffab4a'));
      log(nameOf(ev.target) + ': усиление от шамана', 'bad');
      await pause(150);
    },
    async phase(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.telegraph = null;
      b.free = true;
      say(b, 'Цепи порваны!', '#ff5a3c', 0.5);
      log('Босс порвал цепи: быстрее, но броня слабее', 'bad');
      effect(Fx.burst(b, ['#c9c4c9', '#6f6a72'], 22, 1.5, 700));
      shake(9);
      await pause(350);
    },
    steal(ev) {
      show.hero.potions -= ev.count;
      log('Гаррик украл зелье и убегает!', 'bad');
      say(show.hero, '−1 зелье', '#ff9c88', 0.36);
    },
    escape(ev) { if (noticed(ev.who)) log('Гаррик сбежал' + (ev.count ? ' с зельем' : ''), 'bad'); drop(ev.who); },
    offer(ev) { if (noticed(ev.who)) { say(being(ev.who), 'Сдаюсь!', '#ffd27a', 0.42); log('Гаррик сдаётся и предлагает сделку'); } },
    async deal(ev) {
      if (!ev.accepted) return log('Сделка сорвана', 'bad');
      const b = being(ev.who);
      if (b) await tween(250, (t) => { b.alpha = 1 - t; });
      drop(ev.who);
      log('Гаррик откупился и ушёл', 'good');
    },

    loot(ev) {
      if (ev.item === 'gold') {
        show.hero.gold += ev.count;
        const from = ev.x === undefined ? show.hero : { x: ev.x, y: ev.y };
        if (!same(from, show.hero)) effect(Fx.coins({ ...from }, { x: show.hero.x, y: show.hero.y }, ev.count));
        say(show.hero, '+' + ev.count, '#ffe49a', 0.44);
        log('Золото: +' + ev.count, 'good');
        wealth(true);
        return;
      }
      show.hero.potions += ev.count;
      say(show.hero, '+' + ev.count + ' зелье', '#7fe0d0', 0.4);
      log('Добыча: ' + (ev.count > 1 ? ev.count + ' зелья' : 'зелье'), 'good');
      Platform.buzz('good');
    },
    open(ev) { alter(ev, 'chest_open'); effect(Fx.burst(ev, ['#f0cd6a', '#c79a45'], 10, 0.7)); },
    search(ev) {
      const o = show.map.objects.find((q) => same(q, ev) && q.blocks);
      if (o) o.searched = true;
      effect(Fx.burst(ev, ['#b9a98e', '#7d6a55'], 9, 0.6));
      log('Вы обыскали: ' + OBJECTS[ev.what || o.type].name.toLowerCase());
    },
    async secret(ev) {
      rebuild(run.map);
      effect(Fx.burst(ev.lever, ['#c9c4c9', '#8a5a30'], 8, 0.6));
      Platform.buzz('good');
      shake(7);
      log('Рычаг опущен. Где-то сдвинулась стена', 'good');
      await pause(350);
      if (!explored[cellOf(ev.entry)]) return hint('Где-то сдвинулась стена', 2600);
      await glance(ev.entry, () => {
        effect(Fx.flash([ev.entry], '#ffd27a', 700));
        effect(Fx.burst(ev.entry, ['#8d8581', '#6b6462', '#aaa29d'], 22, 1.3, 800));
      });
      hint('Стена открылась', 2600);
    },
    async exit(ev) {
      show.exitOpen = true;
      effect(Fx.ring(ev, 1.8, '#bfe0f5', 900));
      const crying = show.map.secret && !show.map.secret.open;
      banner('Выход открыт', crying ? Texts.CRYING : '');
      log('Выход открыт');
      if (crying) log(Texts.CRYING);
      await pause(400);
    },
    async equip(ev) {
      show.hero.gear[ev.slot] = ev.item;
      const { name, tier } = Items.describe(ev.item, run.hero);
      say(show.hero, name, TIER_COLORS[tier], 0.36);
      log('Надето: ' + name, 'good');
      Platform.buzz('good');
      await pause(200);
    },
    async upgrade(ev) {
      show.hero.gear[ev.slot] = ev.item;
      const { name } = Items.describe(ev.item, run.hero);
      effect(Fx.ring(show.hero, 1.2, '#ffd27a'));
      say(show.hero, name, TIER_COLORS[ev.item.tier], 0.36);
      log('Усилено: ' + name, 'good');
      Platform.buzz('good');
      await pause(200);
    },
    async feat(ev) {
      show.hero.feats = [...show.hero.feats, ev.id];
      effect(Fx.ring(show.hero, 1.6, '#ffd27a', 800));
      say(show.hero, Items.FEATS[ev.id].name, '#ffd27a', 0.38);
      log('Новая черта: ' + Items.FEATS[ev.id].name, 'good');
      Platform.buzz('good');
      await pause(250);
    },
    free_step() { show.hero.freeStep = true; },
    offer_choice() {}, // карточка откроется, когда показ хода закончится

    /* Бочка катится по клеткам path; что с ней стало, скажут следующие события. */
    async barrel(ev) {
      const o = show.map.objects.find((q) => same(q, ev.from) && q.type === 'oil_barrel');
      if (!o) return;
      const cells = ev.path || [];
      log('Бочка покатилась');
      if (cells.length) {
        const end = cells[cells.length - 1];
        await tween(70 + cells.length * 75, (t) => {
          const k = t * cells.length;
          const n = Math.min(cells.length - 1, Math.floor(k));
          const a = n ? cells[n - 1] : ev.from;
          Object.assign(o, { x: end.x, y: end.y });
          o.dx = a.x + (cells[n].x - a.x) * (k - n) - end.x;
          o.dy = a.y + (cells[n].y - a.y) * (k - n) - end.y;
          o.tilt = k * Math.PI * (end.x < ev.from.x ? -1 : 1);
        });
        delete o.dx; delete o.dy; delete o.tilt;
      }
      if (ev.hit === 'pit') {
        await tween(300, (t) => { o.grow = 1 - t; });
        show.map.objects = show.map.objects.filter((q) => q !== o);
        log('Бочка упала вниз');
      } else if (ev.hit !== 'none') shake(5);
    },
    async shift(ev) {
      const o = show.map.objects.find((q) => same(q, ev.from) && q.type === ev.what);
      if (!o) return;
      Object.assign(o, ev.to);
      await slide(o, ev.from, ev.to, 170);
      if (ev.fell) {
        await tween(300, (t) => { o.grow = 1 - t; });
        show.map.objects = show.map.objects.filter((q) => q !== o);
        log(OBJECTS[ev.what].name + ': упал вниз');
      }
      look();
      relight();
    },
    spill(ev) {
      const { blocks, opaque } = OBJECTS.oil_puddle;
      show.map.objects = [...show.map.objects, ...ev.cells.map((c) => ({ type: 'oil_puddle', x: c.x, y: c.y, blocks, opaque }))];
      const cells = ev.cells.filter(sees);
      cells.forEach((c) => effect(Fx.burst(c, ['#14121a', '#4a4658'], 6, 0.6)));
      if (cells.length) log('Масло разлилось');
    },
    pin(ev) { if (noticed(ev.who)) { say(being(ev.who), 'пригвождён', '#ffe27a', 0.36); log(nameOf(ev.who) + ': пропустит шаг', 'good'); } },
    async revive(ev) {
      show.hero.hp = ev.hp;
      const { amulet } = show.hero.gear;
      if (amulet) show.hero.gear.amulet = { ...amulet, spent: true };
      health();
      effect(Fx.ring(show.hero, 2, '#ffb53d', 1000));
      effect(Fx.burst(show.hero, ['#ffb53d', '#e0561c', '#fff0a8'], 26, 1.5, 900));
      banner('Феникс', 'Перо спасло вас от смерти');
      log('Перо феникса спасло вас от смерти', 'good');
      Platform.buzz('good');
      await pause(500);
    },
    async collide(ev) {
      const b = being(ev.who);
      if (!b || !noticed(ev.who)) return;
      await settle();
      const move = lunge(b, ev);
      shake(6);
      effect(Fx.burst(ev, ['#c9c4c9', '#8d8581'], 9, 0.6));
      Platform.buzz(ev.who === 'hero' ? 'hurt' : 'hit');
      const into = ev.into === 'enemy' ? 'во врага' : ev.into === 'wall' ? 'в стену' : 'в преграду';
      log(ev.who === 'hero' ? 'Вы врезались ' + into : nameOf(ev.who) + ': удар ' + into, ev.who === 'hero' ? 'bad' : 'good');
      await move;
    },
    stagger(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.staggered = true;
      if (!noticed(ev.who)) return;
      log(ev.who === 'hero' ? 'Вы сбиты с толку: следующая атака с помехой' : nameOf(ev.who) + ': следующая атака с помехой', ev.who === 'hero' ? 'bad' : 'good');
      if (ev.who === 'hero') tags();
    },
    door(ev) {
      if (ev.how === 'open') alter(ev, 'door_open');
      else {
        show.map.objects = show.map.objects.filter((o) => !(same(o, ev) && /^door/.test(o.type)));
        effect(Fx.burst(ev, ['#7b4a26', '#5c351b'], 18, 1.1));
        log('Дверь выбита, грохот на весь этаж');
        shake(4);
      }
      look();
      relight();
    },
    break(ev) {
      if (ev.what === 'oil_barrel') show.map.objects = show.map.objects.filter((o) => !(same(o, ev) && o.type === 'oil_barrel'));
      else alter(ev, ev.what === 'column' ? 'column_broken' : 'rubble');
      look();
      relight();
      if (!sees(ev)) return;
      effect(Fx.burst(ev, ev.what === 'column' ? ['#847c79', '#aaa29d'] : ['#8a5a30', '#6a4322'], 16, 1));
      if (ev.what === 'column') { shake(6); log('Колонна рухнула с грохотом'); }
      if (ev.what === 'burrow') log('Нора завалена', 'good');
      if (ev.what === 'oil_barrel') log('Бочка разбита');
    },
    async fire(ev) {
      show.fires = [...show.fires, ...ev.cells];
      const oily = new Set(ev.cells.map(cellOf));
      show.map.objects = show.map.objects.filter((o) => !(o.type === 'oil_puddle' && oily.has(cellOf(o))));
      relight();
      if (!ev.cells.some(sees)) return;
      effect(Fx.flash(ev.cells.filter(sees), '#ffb53d', 260));
      log('Вспыхнул огонь');
      await pause(140);
    },
    fire_out(ev) { const out = new Set(ev.cells.map(cellOf)); show.fires = show.fires.filter((f) => !out.has(cellOf(f))); relight(); },
    infect(ev) { show.infection = [...show.infection, ...ev.cells]; if (ev.cells.some(sees)) effect(Fx.flash(ev.cells.filter(sees), '#b04ac0', 300)); },
    cleanse(ev) { const out = new Set(ev.cells.map(cellOf)); show.infection = show.infection.filter((f) => !out.has(cellOf(f))); },

    async levelup(ev) {
      const H0 = Rules.HERO;
      Object.assign(show.hero, { level: ev.level, hp: ev.hp, maxHp: ev.maxHp });
      const news = [];
      if (ev.level === H0.surgeLevel) news.push('открыт Всплеск');
      if (H0.critFrom[ev.level] < H0.critFrom[ev.level - 1]) news.push('крит с ' + H0.critFrom[ev.level]);
      if (ev.level === H0.strGainLevel) news.push('удар сильнее');
      if (H0.attacks[ev.level] > H0.attacks[ev.level - 1]) news.push('два удара за ход');
      if (ev.level === H0.windLevel) news.push('второе дыхание дважды');
      if (H0.featLevels.includes(ev.level)) news.push('новая черта');
      banner('Уровень ' + ev.level, ['больше здоровья', ...news].join(', '));
      log('Уровень ' + ev.level + ': ' + ['больше здоровья', ...news].join(', '), 'good');
      effect(Fx.ring(show.hero, 1.6, '#ffd27a', 800));
      Platform.buzz('good');
      hud();
      await pause(400);
    },
    async rest(ev) {
      if (ev.type === 'short') return log('Привал на лестнице');
      const fire = show.map.objects.find((o) => o.type === 'campfire' && dist(o, show.hero) === 1);
      $('fade').classList.add('on');
      await pause(420);
      if (fire) fire.used = true;
      relight();
      $('fade').classList.remove('on');
      log('Вы отдохнули у костра, он догорел', 'good');
    },
    item() {
      show.map.objects = show.map.objects.filter((o) => o.type !== 'medicine');
      show.story = run.story;
      effect(Fx.ring(show.hero, 1.6, '#f08bb0', 900));
      log('Лекарство у вас!', 'good');
      Platform.buzz('good');
      tags();
    },
    async story(ev) {
      if (ev.id !== 'secret_boss') return;
      show.map.dragon.type = 'dragon';
      show.story = run.story;
      say(show.map.dragon, 'здоров!', '#ff9cc8', 0.5);
      effect(Fx.burst(show.map.dragon, ['#f58fb6', '#fff0f6'], 20, 1.2, 800));
      log('Дракошка выздоровел!', 'good');
      tags();
      await pause(600);
    },
    async message(ev) {
      if (swing) await finishSwing(false);
      if (ev.id === 'luck') {
        log('Удача ' + ev.tier + ' из 4: вещи станут ценнее', 'good');
        return say(show.hero, 'удача растёт', '#ffe49a', 0.38);
      }
      if (ev.id === 'lucky') { say(show.hero, 'переброс', '#ffe49a', 0.38); return log('Везучий: неудачный бросок переброшен', 'good'); }
      if (ev.id === 'pinned') return;
      if (ev.id === 'arrow_wasted') {
        say(ev, 'не мимик', '#c9bfc4', 0.36);
        return log(OBJECTS[ev.what].name + ': ' + Texts.MESSAGES.arrow_wasted);
      }
      if (ev.id === 'resisted') { say(show.hero, 'защита', '#9fe07a', 0.38); return log('Амулет снял весь урон', 'good'); }
      if (ev.id === 'shove_blocked' && ev.what) return log(OBJECTS[ev.what].name + ': дальше не сдвинуть');
      if (Texts.MESSAGES[ev.id]) log(Texts.MESSAGES[ev.id], ev.id === 'boss_dead' || ev.id === 'surge' ? 'good' : '');
      if (ev.id === 'chest_empty' || ev.id === 'nothing_found') say(show.hero, 'пусто', '#c9bfc4', 0.36);
      if (ev.id === 'surge') effect(Fx.ring(show.hero, 1.2, '#8fd0ff', 700));
      if ((ev.id === 'immune' || ev.id === 'shove_blocked') && noticed(ev.who)) say(being(ev.who), ev.id === 'immune' ? 'в стене' : 'не сдвинуть', '#c9bfc4', 0.34);
    },
  };

  const alter = (p, type) => {
    const o = show.map.objects.find((q) => same(q, p) && OBJECTS[q.type].decor !== true);
    if (o) Object.assign(o, { type, blocks: OBJECTS[type].blocks, opaque: OBJECTS[type].opaque });
  };
  /* Камера заглядывает на клетку и возвращается к герою. */
  async function glance(p, action) {
    if (speed === 'off' || calm.matches || document.hidden) return action();
    const from = { x: view.x, y: view.y };
    const go = (a, b) => tween(260, (t) => { const k = t * t * (3 - 2 * t); view.x = a.x + (b.x - a.x) * k; view.y = a.y + (b.y - a.y) * k; });
    const to = { x: p.x + 0.5, y: p.y + 0.5 };
    following = false;
    await go(from, to);
    action();
    await pause(750);
    await go(to, from);
    following = true;
  }
  const drop = (id) => { show.enemies = show.enemies.filter((e) => e.id !== id); view.dirty = true; };

  /* Эти события идут поверх ходьбы, остальные ждут, пока все дойдут. */
  const LOOSE = new Set(['move', 'turn', 'offer_choice', 'noise', 'door', 'hear', 'lost', 'infect', 'fire_out', 'release']);

  const isDice = (e) => e.kind === 'roll' && !e.path; // бочка тоже приходит как roll
  async function play(events, id) {
    const foeRolls = events.filter((e) => isDice(e) && e.side === 'enemy' && (noticed(e.whoId) || e.targetId === 'hero'));
    swarm = foeRolls.length > 2;
    const expected = foeRolls.reduce((sum, e) => sum + (e.purpose === 'attack' ? 350 : 150), 0);
    const foeRate = swarm ? Math.min(1, PHASE_MS / expected) : 1;
    swing = null;
    let foeStart = 0;
    if (swarm) $('pack').replaceChildren();
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const foe = typeof ev.who === 'number' || ev.side === 'enemy';
      rate = foe ? foeRate : 1;
      if (!foeStart && typeof ev.who === 'number' && /^(move|attack|strike|telegraph|notice)$/.test(ev.kind)) foeStart = performance.now();
      if (!LOOSE.has(ev.kind)) await settle();
      if (id !== game) return;
      if (SHOW[ev.kind]) await SHOW[ev.kind](ev, events[i + 1]);
      if (id !== game) return;
      view.dirty = true;
    }
    await settle();
    rate = 1;
    if (foeStart) Object.assign(stats, { foePhase: Math.round(performance.now() - foeStart), foeRolls: foeRolls.length });
  }

  // ---------- ход ----------

  /* Единственный путь изменить забег. Возвращает события или null, если сейчас нельзя. */
  async function perform(action) {
    if (busy || !run || run.over) return null;
    const id = game;
    const before = run;
    const result = Combat.act(run, action);
    const { events } = result;
    run = result.state;
    busy = true;
    hurry = false;
    quiet = !events.some(isDice);
    closeCard();
    closeChoice();
    $('hint').classList.remove('on');
    if (run !== before) save();
    try {
      await play(events, id);
    } finally {
      if (id === game) {
        rate = 1;
        flying = [];
        sync();
        busy = false;
        refresh();
      }
    }
    if (id !== game) return null;
    afterwards(events);
    return events;
  }

  function save() {
    if (run.over) return Platform.clearSave();
    const known = show && show.floor === run.floor ? explored.slice() : new Uint8Array(W * H);
    Combat.visible(run).forEach((v, c) => { if (v) known[c] = 1; });
    Platform.writeSave({ state: run, explored: known.join(''), talked });
  }

  function afterwards(events) {
    const has = (kind) => events.find((e) => e.kind === kind);
    if (run.over) return setTimeout(showEnding, speed === 'off' ? 150 : 700, game);
    if (run.choices.length) return showChoice();
    const story = has('story');
    if (has('item')) return tell('medicine', Texts.STORY.medicine);
    if (story && story.id === 'secret_boss') return tell('microbe', Texts.STORY.secret_boss);
    const { npc } = run.map;
    if (npc && !talked.includes(run.floor) && dist(npc, run.hero) === 1) {
      talked = [...talked, run.floor];
      save();
      talk();
    }
    listen();
  }
  /* На пятом этаже у трещины слышен плач: один раз за этаж. */
  let heard = 0;
  function listen() {
    const crack = crackAt(run.map.secret && run.map.secret.entry);
    if (!crack || run.floor !== MapGen.MAX_FLOOR || heard === game || dist(crack, run.hero) !== 1) return;
    heard = game;
    hint(Texts.CRYING, 3000);
    log(Texts.CRYING);
  }
  function talk() {
    const { NPC } = Texts;
    tell('npc', ['Встречный', run.story.medicine ? NPC.have : run.floor > 3 ? NPC.late : NPC.hint]);
  }
  const tell = (sprite, [title, text]) => card({ sprite, title, text });

  // ---------- ходьба ----------

  const door = (x, y) => { // дверью считается и то, что ею притворяется
    const o = show.map.objects.find((q) => q.x === x && q.y === y && /^door/.test(q.type));
    return !!o || show.enemies.some((e) => e.x === x && e.y === y && e.disguised === 'door');
  };
  function passable(x, y) {
    if (!inside(x, y) || !explored[idx(x, y)]) return false;
    if (door(x, y)) return !foeAt({ x, y });
    if (show.map.tiles[idx(x, y)] !== FLOOR || show.map.objects.some((o) => o.x === x && o.y === y && o.blocks)) return false;
    return !scene.beings.some((e) => e.x === x && e.y === y && (e.disguised || !e.id || sees(e)));
  }
  function risky(x, y) {
    const here = (p) => p.x === x && p.y === y;
    return show.map.objects.some((o) => here(o) && OBJECTS[o.type].trap) || show.fires.some(here) || show.infection.some(here) ||
      show.enemies.some((e) => e.telegraph && e.telegraph.cells.some(here));
  }

  const PASSING = new Set(['luck', 'lucky', 'pinned', 'resisted']); // сообщения, которые не прерывают ходьбу
  const STOP = new Set(['attack', 'telegraph', 'item', 'story', 'loot', 'open', 'reveal', 'grab', 'levelup', 'offer_choice', 'floor', 'end', 'fall', 'push', 'invalid', 'message', 'offer', 'steal']);
  const alarmed = (events) => events.some((e) => (e.kind === 'damage' && e.target === 'hero') ||
    (e.kind === 'notice' && noticed(e.who)) || (STOP.has(e.kind) && e.item !== 'gold' && !PASSING.has(e.id) && (typeof e.who !== 'number' || noticed(e.who) || e.target === 'hero')));
  const awake = (e) => spotted(e) && e.mode !== 'sleep';

  /* last — что сделать на месте вместо обычного подхода. */
  async function goTo(target, last) {
    const me = walk = { target };
    const known = new Set(show.enemies.filter(spotted).map((e) => e.id));
    view.dirty = true;
    for (let steps = 0; walk === me && steps < W * H; steps++) {
      const path = MapGen.findPath(show.hero, target, passable, risky);
      if (!path) { if (!steps) hint('Прохода туда пока не видно'); break; }
      if (!path.length && last) { walk = null; await last(); break; }
      if (!path.length) { // рядом с тем, на что нельзя встать
        if (!same(show.hero, target)) { walk = null; await approach(target); }
        break;
      }
      const [next] = path;
      if (risky(next.x, next.y)) { hint('Дальше опасно. Чтобы шагнуть, нажмите на саму клетку'); break; }
      const near = new Set(show.enemies.filter((e) => awake(e) && dist(e, show.hero) === 1).map((e) => e.id));
      const events = await perform({ type: 'move', ...next });
      if (!events || alarmed(events)) break;
      if (show.enemies.some((e) => spotted(e) && (!known.has(e.id) || (awake(e) && dist(e, show.hero) === 1 && !near.has(e.id))))) break;
      if (!$('card').hidden || run.choices.length) break;
    }
    if (walk === me) walk = null;
    view.dirty = true;
    const later = queued;
    queued = null;
    if (later && !busy) later();
  }

  const BREAKABLE = /^(crate|urn|oil_barrel)$/;
  const secretOf = () => show.map.secret;
  const isLever = (c) => !!secretOf() && same(secretOf().lever, c);
  /* Видимая трещина у закрытого входа. */
  function crackAt(c) {
    const wall = c && secretOf() && !secretOf().open && same(secretOf().entry, c) && show.map.walls.find((w) => same(w, c));
    return wall && wall.overlay === 'wall_crack' ? wall : null;
  }
  const pullLever = (c) => perform({ type: 'move', x: c.x, y: c.y });

  /* Дошли до предмета: сундук открываем, шкаф обыскиваем, ящик ждёт ещё одного нажатия. */
  function approach(c) {
    const o = show.map.objects.find((q) => same(q, c) && q.blocks);
    if (o && o.type === 'campfire') return hint(o.used ? Texts.REASONS.campfire_used : 'Костёр: можно отдохнуть');
    if (o && BREAKABLE.test(o.type)) return hint(OBJECTS[o.type].name + '. Нажмите ещё раз, чтобы разбить');
    return touch(c);
  }

  /* Обычный тап по соседней клетке. */
  function touch(c) {
    const foe = foeAt(c);
    if (foe) return foe.mode === 'deal' ? askDeal(foe) : perform({ type: 'attack', x: c.x, y: c.y });
    const { npc, dragon, tiles, objects } = show.map;
    if (npc && same(npc, c)) return talk();
    if (dragon && same(dragon, c)) return hint(MARKERS[dragon.type].name);
    if (isLever(c)) return pullLever(c);
    if (crackAt(c)) return hint(show.floor === MapGen.MAX_FLOOR ? Texts.CRYING : 'Трещина в стене');
    if (tiles[cellOf(c)] === WALL && !door(c.x, c.y)) return null;
    if (objects.some((o) => same(o, c) && BREAKABLE.test(o.type))) return perform({ type: 'attack', x: c.x, y: c.y });
    if (objects.some((o) => same(o, c) && o.type === 'pit')) return askPit(c);
    return perform({ type: 'move', x: c.x, y: c.y });
  }

  /* Шаг после толчка: ровно один, дальняя клетка задаёт только направление. */
  const pitAt = (p) => show.map.objects.some((o) => same(o, p) && o.type === 'pit');
  const stepCells = () => Combat.DIRS.map(([dx, dy]) => ({ x: show.hero.x + dx, y: show.hero.y + dy }))
    .filter((p) => passable(p.x, p.y) || pitAt(p));
  function stepTo(c) {
    if (same(c, show.hero)) return act('wait');
    if (dist(c, show.hero) === 1) return pitAt(c) ? askPit(c) : perform({ type: 'move', x: c.x, y: c.y });
    const path = MapGen.findPath(show.hero, c, passable, risky);
    if (!path || !path.length) return hint('Прохода туда пока не видно');
    if (risky(path[0].x, path[0].y)) return hint('Там опасно. Чтобы шагнуть, нажмите на саму клетку');
    return perform({ type: 'move', ...path[0] });
  }

  function tap(c) {
    if (!run || run.over || !inside(c.x, c.y)) return;
    if (run.hero.freeStep) return stepTo(c);
    if (aiming) return aimAt(c);
    if (same(c, show.hero)) {
      if (wayOut()) act('descend');
      return;
    }
    if (dist(c, show.hero) === 1) return touch(c);
    const foe = foeAt(c);
    if (foe) {
      if (!Combat.canAttack(run, c.x, c.y)) return foeCard(foe);
      return foe.mode === 'deal' ? askDeal(foe) : perform({ type: 'attack', x: c.x, y: c.y });
    }
    if (!explored[cellOf(c)]) return hint('Эта часть этажа ещё не разведана');
    const tile = show.map.tiles[cellOf(c)];
    if (tile === CHASM) return hint('Пропасть. Не пройти, но стрелы пролетают');
    if (isLever(c)) return goTo({ x: c.x, y: c.y + 1 }, () => pullLever(c));
    if (crackAt(c)) return goTo({ x: c.x, y: c.y + 1 }, () => touch(c));
    if (tile === WALL && !door(c.x, c.y)) return;
    return goTo(c);
  }

  function strikeAt(c) {
    if (!run || run.over || busy) return;
    if (dist(c, show.hero) !== 1 && !(foeAt(c) && Combat.canAttack(run, c.x, c.y)) && !Combat.canProbe(run, c.x, c.y)) return hint(same(c, show.hero) ? 'Себя бить незачем' : Texts.REASONS.not_adjacent);
    setAiming(false);
    return perform({ type: 'attack', x: c.x, y: c.y });
  }

  // ---------- действия с кнопок ----------

  const ICONS = {
    push: ['....#...#', '....##..#', '#######.#', '#########', '#######.#', '....##..#', '....#...#'],
    secondWind: ['.##...##.', '####.####', '#########', '#########', '.#######.', '..#####..', '...###...', '....#....'],
    actionSurge: ['.....##..', '....##...', '...##....', '..######.', '.....##..', '....##...', '...##....', '..#......'],
    potion: ['...###...', '....#....', '...#.#...', '..#...#..', '.#.....#.', '.#######.', '.#######.', '..#####..'],
    wait: ['#######..', '.#...#...', '..###....', '...#.....', '..#.#....', '.#.#.#...', '#######..'],
    rest: ['....#....', '...##....', '...###.#.', '.#.#####.', '.#######.', '.##.####.', '..#..##..', '#########'],
    descend: ['##.......', '.#.......', '.###.....', '...#.....', '...###...', '.....#...', '.....####'],
    speed: ['#...#....', '##..##...', '###.###..', '#######..', '###.###..', '##..##...', '#...#....'],
  };
  function icon(rows) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 9 8');
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('fill', 'currentColor');
    path.setAttribute('d', rows.map((row, y) => [...row].map((ch, x) => (ch === '#' ? `M${x} ${y}h1v1h-1z` : '')).join('')).join(''));
    svg.append(path);
    return svg;
  }

  /* Клетка, с которой уходят с этажа или из подземелья. */
  function wayOut() {
    const { stairs, exit } = run.map;
    if (stairs && same(stairs, run.hero)) return 'stairs';
    return run.exitOpen && exit && same(exit, run.hero) ? 'exit' : null;
  }
  const pushable = () => show.enemies.some((e) => spotted(e) && dist(e, show.hero) === 1) ||
    show.map.objects.some((o) => /^(crate|oil_barrel)$/.test(o.type) && dist(o, show.hero) === 1);

  /* Почему нельзя: спрашиваем сами правила пробным ходом, забег при этом не меняется. */
  function refusal(type) {
    if (run.over) return 'over';
    if (type === 'wait') return null;
    if (run.choices.length) return 'choice';
    if (run.hero.freeStep) return 'step_only';
    if (type === 'push') return pushable() ? null : 'no_push';
    if (type === 'descend') return wayOut() ? null : run.exitOpen ? 'no_exit' : run.map.stairs ? 'no_stairs' : 'exit_shut';
    const bad = Combat.act(run, { type }).events.find((e) => e.kind === 'invalid');
    return bad ? bad.reason : null;
  }

  const buttons = {};
  for (const [type, label] of [['push', 'Толчок'], ['secondWind', 'Второе дыхание'], ['actionSurge', 'Всплеск'], ['potion', 'Зелье'],
    ['wait', 'Ждать'], ['rest', 'Отдых'], ['descend', 'Спуститься'], ['speed', '']]) {
    const text = el('span', { textContent: label });
    const b = el('button', { type: 'button' }, icon(ICONS[type]), text);
    b.dataset.act = type;
    b.onclick = (e) => {
      if (e.detail) b.blur(); // после мыши и пальца пробел снова значит «ждать»
      if (type === 'speed') nextSpeed(); else act(type);
    };
    buttons[type] = { b, text };
    $('actions').append(b);
  }

  function act(type) {
    if (!run || run.over) return;
    if (busy) { if (walk) walk = null; else rush(); return; }
    walk = null;
    const bad = refusal(type);
    if (bad) { setAiming(false); return hint(Texts.REASONS[bad] || 'Сейчас нельзя'); }
    if (type === 'push') return setAiming(!aiming);
    setAiming(false);
    if (type === 'descend' && wayOut() === 'exit') return askExit();
    return perform({ type });
  }
  function setAiming(on) {
    aiming = on;
    if (on) hint('Кого или что толкнуть? Выберите соседнюю клетку', 4000);
    buttons.push.b.classList.toggle('ready', on);
    view.dirty = true;
  }
  function aimAt(c) {
    setAiming(false);
    if (dist(c, show.hero) !== 1) return hint('Толчок отменён');
    $('hint').classList.remove('on');
    return perform({ type: 'push', x: c.x, y: c.y });
  }
  function nextSpeed() {
    const all = Object.keys(SPEEDS);
    speed = all[(all.indexOf(speed) + 1) % all.length];
    Platform.writeSpeed(speed);
    buttons.speed.text.textContent = SPEEDS[speed][0];
  }

  // ---------- верх экрана, журнал, подсказки ----------

  function health() {
    const { hp, maxHp } = show.hero;
    const part = Math.max(0, hp / maxHp);
    $('hpFill').style.width = $('hpLag').style.width = part * 100 + '%';
    $('hpText').textContent = hp + ' / ' + maxHp;
    $('hp').setAttribute('aria-label', 'Здоровье ' + hp + ' из ' + maxHp);
    $('hp').classList.toggle('low', part <= 0.35);
  }
  function hud() {
    const { hero, floor } = show;
    health();
    const need = Rules.HERO.xp[hero.level + 1];
    $('sFloor').textContent = floor;
    $('sLevel').textContent = hero.level;
    $('sXp').textContent = need ? hero.xp + '/' + need : 'макс.';
    wealth();
    tags();
  }
  let shownGold = null;
  function wealth(up) {
    const { hero } = show;
    $('sGold').textContent = hero.gold;
    $('sLuck').textContent = Items.luck(hero).tier + '/4';
    if (up && shownGold !== hero.gold) {
      $('gold').classList.remove('up');
      void $('gold').offsetWidth; // чтобы повторная находка снова подпрыгнула
      $('gold').classList.add('up');
    }
    shownGold = hero.gold;
  }
  function tags() {
    const list = [];
    if (show.story.medicine && show.story.dragon !== 'cured') list.push(['Лекарство у вас', 'pink']);
    if (show.hero.freeStep) list.push(['Можно сделать шаг', '']);
    if (show.hero.surge) list.push(['Всплеск: ход без ответа', '']);
    if (show.hero.staggered) list.push(['Следующая атака с помехой', 'bad']);
    if (show.hero.heldBy !== null) list.push(['Вас держит мимик', 'bad']);
    $('tags').replaceChildren(...list.map(([text, className]) => el('span', { textContent: text, className })));
  }
  let steps = [];           // куда можно шагнуть после толчка
  let targets = new Set(); // до кого достают выстрел и копьё
  function refresh() {
    hud();
    const step = !run.over && !!run.hero.freeStep;
    steps = step ? stepCells() : [];
    buttons.wait.text.textContent = step ? 'Остаться' : 'Ждать';
    if (step && quiet && !run.choices.length) hint('Можно сделать шаг', 4000);
    targets = new Set(run.over || step ? [] : show.enemies.filter((e) => spotted(e) && dist(e, show.hero) > 1 && Combat.canAttack(run, e.x, e.y)).map((e) => e.id));
    buttons.descend.text.textContent = run.map.exit ? 'Выйти' : 'Спуститься';
    for (const [type, { b, text }] of Object.entries(buttons)) {
      if (type === 'speed') continue;
      const bad = refusal(type);
      b.setAttribute('aria-disabled', String(!!bad));
      b.classList.toggle('ready', !bad && (type === 'rest' || type === 'descend' || (type === 'wait' && step)));
      if (type === 'potion') text.textContent = 'Зелье ×' + run.hero.potions;
      if (type === 'secondWind') text.textContent = 'Второе дыхание' + (run.hero.level >= Rules.HERO.windLevel ? ' ×' + run.hero.secondWind : '');
    }
  }

  function log(text, tone = '') {
    const box = $('log');
    const last = box.lastChild;
    if (last && last.dataset.text === text) { // повторы сворачиваются
      last.dataset.count = Number(last.dataset.count || 1) + 1;
      last.textContent = text + ' ×' + last.dataset.count;
    } else {
      const p = el('p', { textContent: text, className: tone });
      p.dataset.text = text;
      box.append(p);
      if (box.childElementCount > 60) box.firstChild.remove();
    }
    box.scrollTop = box.scrollHeight;
  }

  let hintTimer = 0;
  function hint(text, time = 1900) {
    $('hint').textContent = text;
    $('hint').classList.add('on');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => $('hint').classList.remove('on'), time);
  }
  let bannerTimer = 0;
  function banner(title, text) {
    $('banner').replaceChildren(el('b', { textContent: title }), el('span', { textContent: text }));
    $('banner').classList.add('on');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => $('banner').classList.remove('on'), 1700);
  }

  const OUTCOME = { crit: 'крит!', hit: 'попадание', miss: 'мимо', success: 'устоял', fail: 'не вышло' };
  let packTimer = 0;
  function packRow(ev) {
    const box = $('pack');
    const row = [...box.children].reverse().find((r) => r.dataset.who === String(ev.whoId) && !r.dataset.done);
    if (ev.purpose === 'damage' && row) {
      row.dataset.done = '1';
      row.lastChild.textContent = '−' + ev.total;
    } else {
      const d20 = ev.die === 'd20';
      const line = el('div', { className: 'row ' + (ev.outcome || '') }, el('span', { textContent: ev.who }),
        el('span', { className: 'die', textContent: d20 ? ev.used : ev.total }),
        el('span', { className: 'word', textContent: d20 ? OUTCOME[ev.outcome] : ev.purpose === 'heal' ? 'лечение' : 'урон' }), el('span', { className: 'sum' }));
      line.dataset.who = ev.whoId;
      if (!d20 || ev.outcome === 'miss') line.dataset.done = '1';
      box.append(line);
      if (box.childElementCount > 6) box.firstChild.remove();
    }
    box.classList.add('on');
    clearTimeout(packTimer);
    packTimer = setTimeout(() => box.classList.remove('on'), 1700);
  }

  // ---------- карточки ----------

  let asking = false;
  function card({ sprite, title, note = '', text, life = '', choices = [] }) {
    const h = el('h2', { textContent: title });
    if (note) h.append(el('small', { textContent: note }));
    const body = el('p', { textContent: text });
    const box = el('div');
    if (life) box.append(el('p', { className: 'life', textContent: life }));
    box.append(body);
    const nodes = [picture(sprite), h, box];
    if (choices.length) {
      nodes.push(el('div', { className: 'buttons' }, ...choices.map(([label, onclick, primary]) =>
        el('button', { type: 'button', textContent: label, className: primary ? 'primary' : '', onclick: () => { closeCard(); onclick(); } }))));
    }
    asking = choices.length > 0;
    $('hint').classList.remove('on');
    $('card').replaceChildren(...nodes);
    $('card').hidden = false;
    if (asking) $('card').querySelector('button').focus({ preventScroll: true });
  }

  // ---------- вещи и выбор ----------

  const TIER_COLORS = ['#e9dfd2', '#8fd07a', '#7fb8f5', '#ffb84d'];
  const SPARE = { weapon: 'item_weapon', offhand: 'item_offhand', armor: 'item_armor', amulet: 'item_amulet', ring: 'item_ring' };
  const itemPicture = (item) => {
    const { slot, kind } = Items.ITEMS[item.id];
    return picture('item_' + item.id, '', slot === 'weapon' && kind === 'bow' ? 'item_bow' : SPARE[slot]);
  };
  /* Строка вещи: рисунок, имя цветом ступени, ступень и что даёт. */
  function itemRow(item, hero, slot) {
    if (!item) return el('span', { className: 'item' }, el('span', { className: 'none' }), el('span', {}, el('b', { textContent: 'Пусто' }), el('small', { textContent: Items.SLOTS[slot] })));
    const d = Items.describe(item, hero);
    return el('span', { className: 'item t' + d.tier }, itemPicture(item), el('span', {}, el('b', { textContent: d.name }),
      el('small', { textContent: d.slotName + ', ' + d.tierName.toLowerCase() }),
      el('span', { className: 'lines' }, ...d.lines.map((line) => el('span', { textContent: line })))));
  }
  const FROM = { chest: 'В сундуке', elite: 'Добыча с элиты', boss: 'Добыча с босса' };
  const MODES = { equip: 'Надеть', upgrade: 'Усилить надетое', gold: 'В золото' };

  let choiceTime = 0;
  function showChoice() {
    const [choice] = run.choices;
    const { hero } = run;
    const isItem = choice.kind === 'item';
    const single = choice.options.length === 1;
    let picked = single ? 0 : -1;
    choiceTime = performance.now();
    closeCard();
    setAiming(false);
    const worn = el('div', { className: 'worn' });
    const row = el('div', { className: 'buttons' });
    const decide = (mode) => {
      if (busy || picked < 0 || performance.now() - choiceTime < 350) return; // случайное касание в момент появления
      perform(isItem ? { type: 'choose', index: picked, mode } : { type: 'choose', index: picked });
    };
    const list = choice.options.map((option, i) => {
      const inside = isItem ? itemRow(option, hero) : [el('b', { textContent: Items.FEATS[option].name }), Items.FEATS[option].text];
      const b = el('button', { type: 'button', className: isItem ? '' : 'feat', onclick: () => { picked = i; mark(); } }, ...[inside].flat());
      b.setAttribute('role', 'radio');
      return b;
    });
    function mark() {
      list.forEach((b, i) => b.setAttribute('aria-checked', String(i === picked)));
      if (!isItem) return row.replaceChildren(el('button', { type: 'button', className: 'primary', textContent: 'Взять черту', disabled: picked < 0, onclick: () => decide() }));
      const item = choice.options[picked];
      const slot = item && Items.ITEMS[item.id].slot;
      const now = item && hero.gear[slot];
      worn.replaceChildren(!item ? el('p', { textContent: 'Выберите одну вещь, остальные пропадут' })
        : now ? el('div', {}, el('p', { textContent: 'Сейчас надето:' }), itemRow(now, hero)) : el('p', { textContent: 'Сейчас: ' + Items.SLOTS[slot].toLowerCase() + ', пусто' }));
      const modes = item ? Items.modes(hero, item) : [];
      row.replaceChildren(...Object.keys(MODES).map((mode) => {
        const b = el('button', { type: 'button', className: mode === 'equip' ? 'primary' : '', disabled: !modes.includes(mode), onclick: () => decide(mode) }, MODES[mode]);
        if (mode === 'upgrade' && now && modes.includes(mode)) b.append(el('small', { textContent: '+' + now.plus + ' → +' + (now.plus + 1) }));
        if (mode === 'gold' && item) b.append(el('small', { textContent: '+' + Items.meltGold(item) }));
        return b;
      }));
    }
    mark();
    const title = isItem ? FROM[choice.from] || 'Находка' : 'Уровень ' + choice.level;
    const options = el('div', { className: 'options' }, ...list);
    options.setAttribute('role', 'radiogroup');
    $('choice').replaceChildren(el('div', {}, el('header', {}, el('h2', { textContent: title }),
      el('p', { textContent: isItem ? (single ? 'Что сделать с вещью?' : 'Одна вещь из трёх') : 'Выберите одну черту' })),
    options, el('footer', {}, ...(isItem ? [worn] : []), row)));
    $('choice').hidden = false;
    $('app').inert = true;
    $('choice').focus({ preventScroll: true });
  }
  function closeChoice() { $('choice').hidden = true; $('choice').replaceChildren(); $('app').inert = false; }

  function closeCard() { $('card').hidden = true; asking = false; }
  $('card').addEventListener('click', () => { if (!asking) closeCard(); });

  function foeCard(e) {
    const more = [Texts.MODES[e.mode]];
    if (e.buff > 0) more.push('усилен');
    if (e.open) more.push('открыт');
    if (e.staggered) more.push('сбит с толку: следующая атака с помехой');
    card({
      sprite: e.type === 'mimic' ? 'mimic_' + e.disguise : e.type, title: typeName(e.type), note: more.filter(Boolean).join(', '),
      life: 'Здоровье ' + e.hp + ' из ' + e.maxHp, text: Texts.ABOUT[e.type],
    });
  }
  function askPit(c) {
    const [title, text] = Texts.STORY.pit;
    card({ sprite: 'pit', title, text, choices: [['Прыгнуть', () => perform({ type: 'move', x: c.x, y: c.y, confirm: true }), true], ['Остаться', () => {}]] });
  }
  function askExit() {
    const [title, text] = Texts.STORY.exit;
    card({ sprite: 'exit', title, text, choices: [['Выйти', () => perform({ type: 'descend' }), true], ['Остаться', () => {}]] });
  }
  function askDeal(e) {
    const [title, text] = Texts.STORY.offer;
    if (dist(e, show.hero) > 1) {
      return card({ sprite: 'garrick', title, text, choices: [['Подойти', () => goTo({ x: e.x, y: e.y }), true], ['Выстрелить', () => perform({ type: 'attack', x: e.x, y: e.y })]] });
    }
    card({ sprite: 'garrick', title, text, choices: [['Отпустить', () => perform({ type: 'move', x: e.x, y: e.y }), true], ['Добить', () => perform({ type: 'attack', x: e.x, y: e.y })]] });
  }

  // ---------- рисунки поверх карты ----------

  let hold = null; // { cell, start }
  let paintTime = 0;

  /* Отмеченные удары, которые видит герой. */
  function threats() {
    const list = show.enemies.map((e) => e.telegraph).filter(Boolean);
    if (show.dragonFire) list.push({ attack: 'dragon_fire', cells: show.dragonFire, in: 1 });
    return list.map((t) => ({ ...t, cells: t.cells.filter(sees) }));
  }
  function paintGround(g, box) {
    for (const c of show.infection) if (explored[cellOf(c)]) Fx.infection(g, box, c, paintTime);
    for (const t of threats()) Fx.telegraph(g, box, t, paintTime);
  }
  function paintOver(g, box) {
    const now = performance.now();
    for (const f of show.fires) if (sees(f)) Fx.fire(g, box, f, paintTime);
    for (const t of threats()) Fx.countdown(g, box, t);
    for (const e of show.enemies) {
      if (!spotted(e) || e.fallen || e.alpha !== undefined) continue;
      if (e.hp < e.maxHp || e.mode === 'chase') Fx.health(g, box, e);
      if (e.type === 'shieldbearer') Fx.shield(g, box, e);
      if (targets.has(e.id) && !busy) Fx.aim(g, box, e);
      if (e.staggered) Fx.stars(g, box, e, paintTime);
      else if (e.mode === 'sleep') Fx.badge(g, box, e, 'z', '#a9c4e8');
      else if (e.mode === 'search' || e.mode === 'investigate') Fx.badge(g, box, e, '?', '#ffd27a');
      else if (e.mode === 'deal') Fx.badge(g, box, e, '$', '#ffd27a');
      else if (e.buff > 0) Fx.badge(g, box, e, '+', '#ffab4a');
      if (e.mode === 'chase' || targets.has(e.id)) Fx.pointer(g, box, e, canvas.width, canvas.height, targets.has(e.id) ? '#ffd27a' : undefined);
    }
    if (!busy) for (const c of steps) Fx.choice(g, box, c, paintTime);
    if (show.hero.staggered) Fx.stars(g, box, show.hero, paintTime);
    if (aiming) for (const [dx, dy] of Combat.DIRS) Fx.choice(g, box, { x: show.hero.x + dx, y: show.hero.y + dy }, paintTime);
    if (hold) {
      const part = (now - hold.start - 90) / (HOLD_MS - 90);
      if (part > 0) Fx.hold(g, box, hold.cell, Math.min(1, part));
    }
    for (const fx of effects) {
      const t = Math.min(1, (now - fx.start) / Math.max(1, fx.life));
      g.save();
      fx.draw(g, box, t);
      g.restore();
    }
  }

  // ---------- камера ----------

  let fitted = false;
  let following = true;
  function focusHero() {
    fitted = false;
    const dpr = root.devicePixelRatio || 1;
    view.cell = Math.round((canvas.clientWidth < 600 ? (show.hero.kind === 'bow' ? 34 : 40) : 52) * dpr);
    const t = cameraTarget(true);
    view.x = t.x;
    view.y = t.y;
    following = true;
    view.dirty = true;
  }
  /* Герой держится в полосе, которую не закрывают панели кубиков. */
  function cameraTarget(centered) {
    const dpr = root.devicePixelRatio || 1;
    const x = show.hero.x + 0.5 + (show.hero.dx || 0);
    const y = show.hero.y + 0.5 + (show.hero.dy || 0);
    const halfW = canvas.width / view.cell / 2;
    const halfH = canvas.height / view.cell / 2;
    const top = 128 * dpr / view.cell + 0.8;                    // занято сверху, в клетках
    const bottom = halfH * 2 - 196 * dpr / view.cell - 0.8;     // нижний край свободной полосы
    const low = bottom > top ? bottom - halfH : (top + bottom) / 2 - halfH;
    const high = bottom > top ? top - halfH : low;
    const middle = Math.min(low, Math.max(high, 0));
    if (centered) return { x, y: y - middle };
    const slackX = Math.max(0, Math.min(halfW * 0.25, 2));
    return {
      x: Math.min(x + slackX, Math.max(x - slackX, view.x)),
      y: Math.min(y - Math.max(high, middle - 1.2), Math.max(y - Math.min(low, middle + 1.2), view.y)),
    };
  }
  function moveCamera(now, last) {
    if (!following || fitted) return;
    const t = cameraTarget(false);
    const dx = t.x - view.x;
    const dy = t.y - view.y;
    if (Math.abs(dx) + Math.abs(dy) < 0.004) return;
    const k = speed === 'off' ? 1 : 1 - Math.exp(-(now - last) / 70);
    view.x += dx * k;
    view.y += dy * k;
    view.dirty = true;
  }

  // ---------- указатель ----------

  const pointers = new Map();
  let gesture = null; // { moved, done, from, timer, span }
  const toDevice = (e) => {
    const box = canvas.getBoundingClientRect();
    const k = canvas.width / box.width;
    return { x: (e.clientX - box.left) * k, y: (e.clientY - box.top) * k };
  };
  const span = () => {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  function dropHold() {
    if (gesture) clearTimeout(gesture.timer);
    if (hold) { hold = null; view.dirty = true; }
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (!run) return;
    if (document.activeElement) document.activeElement.blur();
    const p = toDevice(e);
    const cell = view.screenToCell(p.x, p.y);
    if (e.pointerType === 'mouse' && e.button !== 0) {
      if (e.button === 2) { closeCard(); if (busy) rush(); else if (inside(cell.x, cell.y)) { Platform.buzz('tap'); strikeAt(cell); } }
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, p);
    if (pointers.size > 1) {
      dropHold();
      gesture.moved = true;
      if (pointers.size === 2) gesture.span = span();
      return;
    }
    gesture = { moved: false, done: false, from: p };
    if (!$('card').hidden) { gesture.done = true; closeCard(); } // касание только закрывает карточку
    if (busy) {
      if (!walk && !quiet) { gesture.done = true; rush(); }
      return;
    }
    if (!inside(cell.x, cell.y) || same(cell, show.hero) || gesture.done) return;
    hold = { cell, start: performance.now() };
    const mine = gesture;
    gesture.timer = setTimeout(() => {
      if (gesture !== mine || mine.moved || pointers.size !== 1) return;
      mine.done = true;
      hold = null;
      const foe = foeAt(cell);
      if (foe) { Platform.buzz('tap'); view.dirty = true; return foeCard(foe); }
      if (dist(cell, show.hero) === 1 || Combat.canProbe(run, cell.x, cell.y)) { effect(Fx.flash([cell], '#ffd27a', 260), true); Platform.buzz('hit'); }
      strikeAt(cell);
    }, HOLD_MS);
  });
  canvas.addEventListener('pointermove', (e) => {
    const old = pointers.get(e.pointerId);
    if (!old) return;
    const p = toDevice(e);
    if (pointers.size === 1) {
      const limit = 10 * (root.devicePixelRatio || 1);
      if (!gesture.moved && Math.hypot(p.x - gesture.from.x, p.y - gesture.from.y) < limit) return;
      if (!gesture.moved) { gesture.moved = true; dropHold(); canvas.classList.add('dragging'); }
      pan(p.x - old.x, p.y - old.y);
      pointers.set(e.pointerId, p);
    } else {
      pointers.set(e.pointerId, p);
      if (pointers.size !== 2 || !gesture.span) return;
      const now = span();
      pan(now.x - gesture.span.x, now.y - gesture.span.y);
      if (gesture.span.d > 0) view.zoomAt(now.x, now.y, now.d / gesture.span.d);
      gesture.span = now;
    }
  });
  function pan(dx, dy) {
    following = false;
    view.x = Math.min(W, Math.max(0, view.x - dx / view.cell));
    view.y = Math.min(H, Math.max(0, view.y - dy / view.cell));
    view.dirty = true;
  }
  function release(e) {
    if (!pointers.delete(e.pointerId) || pointers.size) return;
    canvas.classList.remove('dragging');
    dropHold();
    if (e.type !== 'pointerup' || gesture.moved || gesture.done) return;
    const p = toDevice(e);
    const cell = view.screenToCell(p.x, p.y);
    if (!busy && !aiming && lookAt(p)) return;
    if (busy) { queued = () => tap(cell); if (walk) walk = null; else afterBusy(); } else tap(cell);
  }
  /* Тап по стрелке у края: камера показывает врага за пределами экрана. */
  function lookAt(p) {
    const box = view.origin();
    for (const e of show.enemies) {
      if (!spotted(e) || (e.mode !== 'chase' && !targets.has(e.id))) continue;
      const at = Fx.pointerAt(box, e, canvas.width, canvas.height);
      if (!at || Math.hypot(p.x - at.px, p.y - at.py) > at.r * 2) continue;
      following = false;
      view.x = (e.x + show.hero.x) / 2 + 0.5;
      view.y = (e.y + show.hero.y) / 2 + 0.5;
      view.dirty = true;
      return true;
    }
    return false;
  }
  /* Тап во время короткого показа без бросков не теряется. */
  async function afterBusy() {
    for (let i = 0; busy && i < 60; i++) await new Promise((r) => setTimeout(r, 16));
    const later = queued;
    queued = null;
    if (later && !busy) later();
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('selectstart', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = toDevice(e);
    view.zoomAt(p.x, p.y, Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0016));
  }, { passive: false });

  // ---------- клавиатура ----------

  const ARROWS = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };
  const HOTKEYS = { Space: 'wait', KeyE: 'push', Digit1: 'secondWind', Digit2: 'actionSurge', Digit3: 'potion', KeyR: 'rest', Enter: 'descend' };
  root.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Escape') {
      if (!$('sheet').hidden) closeSheet();
      else { closeCard(); setAiming(false); }
      return;
    }
    if (!run || !$('sheet').hidden || !$('overlay').hidden || !$('choice').hidden) return;
    const onButton = document.activeElement && document.activeElement.tagName === 'BUTTON';
    if (onButton && (e.code === 'Space' || e.code === 'Enter')) return; // кнопка под фокусом сама сработает
    const move = ARROWS[e.code];
    const type = HOTKEYS[e.code];
    if (!move && !type) return;
    e.preventDefault();
    if (busy) {
      if (walk) walk = null;
      else if (!e.repeat && !quiet) { rush(); dice.skip(); }
      return;
    }
    if (type) { if (!e.repeat || type === 'wait') act(type); return; }
    if (asking && e.repeat) return;
    closeCard();
    following = true;
    const c = { x: show.hero.x + move[0], y: show.hero.y + move[1] };
    if (aiming) return aimAt(c);
    if (run.hero.freeStep) return e.repeat ? undefined : stepTo(c);
    if (e.repeat && show.map.objects.some((o) => same(o, c) && o.blocks)) return; // удержание стрелки мебель не ломает
    touch(c);
  });

  // ---------- экраны ----------

  function overlay(kind, nodes) {
    $('overlay').className = kind;
    $('overlay').replaceChildren(...nodes);
    $('overlay').hidden = false;
    $('overlay').scrollTop = 0;
  }
  const bigButton = (label, onclick, primary) => el('button', { type: 'button', textContent: label, className: primary ? 'primary' : '', onclick });

  function showTitle() {
    const saved = Platform.readSave();
    const list = [];
    if (saved) {
      list.push(bigButton('Продолжить: этаж ' + saved.state.floor, () => resume(saved), true));
      const again = bigButton('Начать заново', () => {
        if (again.dataset.sure) return showKinds();
        again.dataset.sure = '1';
        again.textContent = 'Точно? Забег пропадёт';
      });
      list.push(again);
    }
    list.push(bigButton('Управление', openSheet));
    const best = Platform.readBest();
    overlay('title', [
      el('div', { className: 'scene' }, picture('dragon_sick', 'main')),
      el('h1', { textContent: 'Дракошка в подземелье' }), el('p', { textContent: Texts.INTRO }), ...(saved ? [] : [kinds()]),
      el('div', { className: 'buttons' }, ...list), ...(best ? [el('p', { className: 'muted', textContent: 'Лучший результат: ' + best })] : []),
    ]);
  }
  /* Кем идти: нажатие сразу начинает забег. */
  const kinds = () => el('div', { className: 'kinds' }, ...Texts.KINDS.map(([kind, sprite, name, text]) =>
    el('button', { type: 'button', onclick: () => begin(undefined, kind) }, picture(sprite), el('span', {}, el('b', { textContent: name }), el('small', { textContent: text })))));
  function showKinds() {
    overlay('title', [el('h1', { textContent: 'Кем пойдёте?' }), kinds(), el('div', { className: 'buttons' }, bigButton('Назад', showTitle))]);
  }

  function showEnding(id) {
    if (id !== game || !run.over) return;
    const { result, ending, cause, floor } = run.over;
    const note = el('p', { className: 'muted', textContent: 'Этаж ' + floor + ', уровень ' + run.hero.level + ', ходов: ' + run.over.turn });
    const again = el('div', { className: 'buttons' }, bigButton('Новый забег', showKinds, true));
    const score = scoreTable();
    closeCard();
    Platform.buzz(result === 'win' ? 'good' : 'bad');
    if (result === 'win') {
      const { title, sprite, text } = Texts.ENDINGS[ending];
      return overlay('win', [el('div', { className: 'scene' }, picture(sprite, 'main')), el('h1', { textContent: title }), el('p', { textContent: text + (ending === 'left' && run.map.secret && !run.map.secret.open ? ' ' + Texts.CRYING + '.' : '') }), note, ...score, again]);
    }
    overlay('lose', [el('div', { className: 'scene' }, picture(run.hero.kind === 'bow' ? 'hero_bow' : 'hero', 'main')), el('h1', { textContent: 'Вы погибли' }),
      el('p', { textContent: (Texts.DEATHS[cause] || 'Подземелье оказалось сильнее') + '. Это случилось на этаже ' + floor + '.' }), note, ...score, again]);
  }
  /* Счёт забега и рекорд устройства. */
  function scoreTable() {
    const { gold, floors, foes, ending, total } = Combat.score(run);
    const S = Rules.SCORE;
    const best = Platform.readBest();
    if (total > best) Platform.writeBest(total);
    const row = (name, value, className = '') => [el('dt', { textContent: name, className }), el('dd', { textContent: value, className })];
    return [el('dl', { className: 'score' }, ...row('Золото', gold), ...row('Этажи: ' + floors, floors * S.floor), ...row('Враги: ' + foes, foes * S.foe),
      ...(ending ? row('Победа', S.ending[ending]) : []), ...row('Итог', total, 'total')),
    el('p', { className: 'muted', textContent: total > best ? 'Новый рекорд!' : 'Лучший результат: ' + best })];
  }

  function openSheet() {
    const close = el('button', { type: 'button', textContent: 'Закрыть', onclick: closeSheet });
    const body = el('div', {}, el('header', {}, el('h2', { textContent: 'Справка' }), close));
    body.append(el('h3', { textContent: 'Управление' }), el('dl', {}, ...Texts.CONTROLS.flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })])));
    body.append(el('h3', { textContent: 'Бой' }), el('p', {
      textContent: 'Каждый ваш ход враги отвечают. Удар: бросок к20 с прибавкой против брони. Подсвеченные клетки с цифрой: туда придётся удар через столько ходов, уйдите с них. Светлая полоса у щитоносца: сторона щита, бейте с другой. Красная стрелка у края: враг за пределами экрана. Жёлтая: до него достаёт выстрел.',
    }));
    body.append(el('h3', { textContent: 'Толчок' }), el('p', { textContent: Texts.SHOVE }));
    const { FOUND } = Texts;
    const found = [];
    if (run && run.story.medicine) found.push(FOUND.medicine);
    if (run && run.exitOpen) found.push(FOUND.exit);
    if (run && run.map.dragon && run.map.secret && run.map.secret.open) found.push(FOUND.dragon);
    body.append(el('h3', { textContent: 'Что вокруг' }), el('ul', {}, ...[...Texts.LEGEND, ...found].map(([sprite, name, text]) =>
      el('li', {}, picture(sprite), el('span', { textContent: name }, el('small', { textContent: text }))))));
    if (run && !run.over && $('overlay').hidden) {
      const again = el('button', { type: 'button', textContent: 'Начать забег заново', onclick: () => {
        if (again.dataset.sure) { closeSheet(); showKinds(); return; }
        again.dataset.sure = '1';
        again.textContent = 'Точно? Этот забег пропадёт';
      } });
      body.append(el('footer', {}, again));
    }
    openPage('Справка', body, close);
  }
  function openPage(name, body, close) {
    $('sheet').setAttribute('aria-label', name);
    $('sheet').replaceChildren(body);
    $('sheet').hidden = false;
    $('sheet').scrollTop = 0;
    close.focus({ preventScroll: true });
  }

  function factsOf(hero) {
    const s = Combat.heroStats(run);
    const signed = (n) => (n < 0 ? '−' : '+') + Math.abs(n);
    const need = Rules.HERO.xp[hero.level + 1];
    return [
      ['Здоровье', hero.hp + ' из ' + hero.maxHp], ['Защита', s.ac],
      ['Попадание', signed(s.hit)],
      ['Урон', Texts.dice(s.damage)],
      ['Крит с', Rules.HERO.critFrom[hero.level]], ['Ударов за ход', s.attacks],
      ['Дальность', s.range], ['Сила', signed(s.str)], ['Ловкость', signed(s.dex)], ['Телосложение', signed(s.con)],
      ['Кости лечения', hero.hitDice + ' по к' + Rules.HERO.hitDie], ['Опыт', need ? hero.xp + ' из ' + need : hero.xp + ', уровень высший'],
    ];
  }

  /* Экран «Герой»: вещи, черты, показатели, удача. */
  function openHero() {
    if (!run) return;
    const { hero } = run;
    const close = el('button', { type: 'button', textContent: 'Закрыть', onclick: closeSheet });
    const [, , kindName] = Texts.KINDS.find(([kind]) => kind === hero.kind);
    const luck = Items.luck(hero);
    const body = el('div', {}, el('header', {}, el('h2', { textContent: 'Герой' }), close),
      el('div', { className: 'who' }, heroPicture(hero), el('div', {}, el('b', { textContent: kindName + ', уровень ' + hero.level }),
        el('p', { textContent: 'Золото: ' + hero.gold }),
        el('p', { textContent: 'Удача: ' + luck.tier + ' из 4. ' + (luck.next === null ? 'Вещи попадаются самые ценные' : 'До следующей ступени золота: ' + (luck.next - luck.gold)) }))),
      el('h3', { textContent: 'Вещи' }), el('div', { className: 'gear' }, ...Object.keys(Items.SLOTS).map((slot) => itemRow(hero.gear[slot], hero, slot))),
      el('h3', { textContent: 'Черты' }), el('div', { className: 'feats' }, ...(hero.feats.length
        ? hero.feats.map((id) => el('p', {}, el('b', { textContent: Items.FEATS[id].name }), Items.FEATS[id].text))
        : [el('p', { className: 'muted', textContent: 'Пока нет. Первая на уровне ' + Rules.HERO.featLevels[0] })])),
      el('h3', { textContent: 'Показатели' }), el('dl', { className: 'facts' }, ...factsOf(hero).flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })])));
    openPage('Герой', body, close);
  }
  function closeSheet() { $('sheet').hidden = true; $('sheet').replaceChildren(); }
  $('heroButton').onclick = () => { $('heroButton').blur(); openHero(); };
  $('menu').onclick = () => { $('menu').blur(); openSheet(); };

  // ---------- забег ----------

  function enter(state, known, saidOn) {
    game++;
    for (const t of [...tweens]) t.end();
    run = state;
    talked = saidOn;
    busy = false;
    walk = queued = swing = hold = null;
    flying = [];
    setAiming(false);
    show = copy(run);
    explored = known;
    $('log').replaceChildren();
    $('fade').classList.remove('on');
    $('pack').classList.remove('on');
    $('hint').classList.remove('on');
    closeCard();
    closeChoice();
    $('heroButton').replaceChildren(heroPicture(run.hero));
    enterScene();
    view.draw(0); // негодная карта упадёт здесь, до закрытия заставки
    refresh();
    $('overlay').hidden = true;
    if (run.choices.length) showChoice();
  }
  function begin(seed, kind = 'sword') {
    enter(Combat.createRun(seed || String(Math.floor(100000 + Math.random() * 900000)), { kind }), new Uint8Array(W * H), []);
    save();
    log('Вы спускаетесь в подземелье');
    log(kind === 'bow' ? 'Тап по врагу: выстрелить' : 'Тап: идти. Тап по врагу рядом: ударить');
    banner('Этаж 1', 'Найдите лестницу вниз');
  }
  function resume(saved) {
    try {
      enter(saved.state, Uint8Array.from(saved.explored, Number), Array.isArray(saved.talked) ? saved.talked : []);
      log('Забег продолжается');
    } catch (error) {
      run = null;
      Platform.clearSave();
      showTitle();
    }
  }

  // ---------- цикл ----------

  let lastPaint = 0;
  let lastFrame = 0;
  function frame(now) {
    root.requestAnimationFrame(frame);
    if (!run) return;
    const time = performance.now();
    for (const t of tweens) {
      const part = (time - t.start) / t.life;
      if (part < 1) t.step(Math.max(0, part));
    }
    for (let i = effects.length - 1; i >= 0; i--) if (time - effects[i].start >= effects[i].life) { effects.splice(i, 1); view.dirty = true; }
    moveCamera(now, lastFrame);
    lastFrame = now;
    if (view.dirty || tweens.size || effects.length || hold || (!calm.matches && now - lastPaint > 90)) {
      lastPaint = now;
      paintTime = calm.matches ? 0 : now;
      view.draw(paintTime);
    }
  }

  new ResizeObserver(() => { view.resize(); if (run) { following = true; } }).observe(canvas);
  buttons.speed.text.textContent = SPEEDS[speed][0];
  view.resize();
  Platform.initTelegram();
  showTitle();
  root.requestAnimationFrame(frame);

  /* Для проверок из консоли и автотестов. */
  root.game = {
    view, stats, tap, act, perform, begin, strikeAt,
    load(state) { enter(state, new Uint8Array(W * H), []); },
    get run() { return run; }, get show() { return show; }, get busy() { return busy; },
    get visible() { return visible; }, get explored() { return explored; },
  };
})(window);
