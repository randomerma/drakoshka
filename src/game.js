/* Игра: ввод, показ событий, экраны. Правил здесь нет — ход считает только Combat.act.
 *
 * run  — настоящее состояние забега (после хода), его и сохраняем.
 * show — то, что сейчас на экране: копия run до хода, которую события по одному доводят до run.
 *        По концу показа show заменяется копией run, поэтому разойтись они не могут. */
(function (root) {
  'use strict';

  const { MapGen, Content, Rules, Items, AI, Combat, MapRender, Dice, Platform, Texts, Fx } = root;
  const { Feats, Reading, Diary, Sound, Scenes, Camp, CampView, CampArt, AlliesView, RollsView, ItemsView, FinalView, FinalScenes, ZoneView, Biomes, BiomeView, WildFoesView, CampFoesView, UiSpace } = root;
  const { WALL, FLOOR, CHASM } = MapGen;
  let W = MapGen.BASE_W; // размер карты забега, см. measure
  let H = MapGen.BASE_H;
  const idx = (x, y) => y * W + x;
  const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const { OBJECTS, ENEMIES, MARKERS, TRAITS = {}, INNATE = {} } = Content;
  const TONGUED = !!(AI.STRIKES && AI.STRIKES.tongue); // умеет ли уже мимик бить языком
  const CALLING = !!(Rules.BOSS.call || Rules.BOSS.summon || TONGUED); // зовут ли уже боссы мелочь
  Object.assign(Dice.PLUS, { feast: 'враг ест', unheard: 'не слышит вас', prone: 'враг лежит', pack: 'рядом стража' });
  Object.assign(Dice.MINUS, { wind: 'ветер в лицо' });
  const $ = (id) => document.getElementById(id);
  const canvas = $('view');
  const stage = $('stage');
  const view = MapRender.createView(canvas);
  const calm = root.matchMedia('(prefers-reduced-motion: reduce)');
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  /* spare — чем заменить рисунок, если файла нет. */
  /* Нажатие засчитывается там, где палец опустился: окно, открывшееся под пальцем (карточка по удержанию, выбор), отпускание не закроет и ничего в нём не нажмёт. */
  let pressed = null;
  const windowOf = (node) => (node.closest ? node.closest('#card, #choice, #sheet, #overlay, #brew, #pack, #scene') : null);
  const buttonOf = (node) => (node.closest ? node.closest('button') : null);
  document.addEventListener('pointerdown', (e) => { const b = buttonOf(e.target); pressed = { box: windowOf(e.target), b, text: b && b.textContent }; }, true);
  document.addEventListener('click', (e) => {
    if (!e.detail || !pressed) return; // с клавиатуры
    const b = buttonOf(e.target);
    if (UiSpace.counts({ ...pressed, gone: !!pressed.b && !pressed.b.isConnected }, { box: windowOf(e.target), b, text: b && b.textContent })) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  /* Все броски — в одном окне на одном месте: полоска своих итогов, под ней кубик или сводка. */
  const rolls = el('div', { id: 'rolls' }, el('div', { id: 'mine' }));
  $('pack').before(rolls);
  const dice = Dice.create(rolls, { room: () => rollRoom() });
  rolls.append($('pack'));
  const picture = (name, className = '', spare = name) => el('img', {
    src: 'assets/textures/' + name + '.png', alt: '', className, draggable: false,
    onerror() { this.onerror = null; this.src = MapRender.spare(spare); },
  });
  const heroPicture = (hero) => picture(hero.kind === 'bow' ? 'hero_bow' : 'hero');

  const HOLD_MS = 450;
  const STEP_MS = 110;
  const PHASE_MS = 1900;  // на столько рассчитан показ бросков стаи, ходьба и эффекты сверх этого
  const CALLS = new Set(['summon', 'sack', 'cocoons', 'flasks']); // зов мелочи: клетки показывают место появления, а не удар
  const callOf = (what) => (CALLS.has(what) ? what : 'summon');
  const LATE_MS = 1000;   // после этого остаток вражеской фазы идёт свёрнуто
  const SPEEDS = { normal: ['Обычно', 1], fast: ['Быстро', 0.5], off: ['Без анимации', 0] };

  let run = null;
  let show = null;
  let explored = new Uint8Array(W * H);
  let visible = new Uint8Array(W * H);
  let own = visible;      // что видит сам герой; в лагере visible — ещё и глаза союзников
  let talked = [];        // этажи, где встречный уже высказался
  let game = 0;           // номер забега: показ старого забега прерывается, когда начат новый
  let busy = false;
  let quiet = true;       // в показе нет бросков: новый тап можно запомнить на потом
  let queued = null;
  let walk = null;
  let aiming = null;      // выбор клетки: { type: 'push' } или { type: 'use', slot, name, cells }
  let speed = SPEEDS[Platform.readSpeed()] ? Platform.readSpeed() : 'normal';
  let hurry = false;
  let rate = 1;
  const stats = { foePhase: 0, foeRolls: 0 };

  const cellOf = (p) => idx(p.x, p.y);
  /* Замаскированный мимик, которого герой видел своими глазами: номер → клетка. Подмену, случившуюся в темноте
   * на уже разведанной клетке, экран не показывает и в пути не учитывает. */
  let noted = new Map();
  const known = (e) => !e.disguised || noted.get(e.id) === cellOf(e);
  let diary = Platform.readDiary();
  let tipped = new Set(); // клетки опрокинутых жаровен: в правилах это обычный щебень
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const dist = Combat.dist;
  const DIRS = Combat.DIRS8 || Combat.DIRS;
  /* Соседняя клетка, до которой можно дотянуться: угол стены её не закрывает. */
  const near = (p, from = show.hero) => dist(p, from) === 1 && (!Combat.isNear || Combat.isNear(run, from, p));
  const sees = (p) => inside(p.x, p.y) && visible[cellOf(p)] === 1;
  const spotted = (e) => !e.disguised && !e.hidden && sees(e) && !finale.veiled(e); // только такого врага интерфейс вправе показать
  const foeAt = (p) => show.enemies.find((e) => same(e, p) && spotted(e));

  // ---------- то, что на экране ----------

  function copy(s) {
    return {
      ...s, hero: { ...s.hero, gear: { ...s.hero.gear }, feats: s.hero.feats.slice(), charges: { ...s.hero.charges } },
      map: { ...s.map, secret: s.map.secret && { ...s.map.secret }, objects: s.map.objects.map((o) => (o.type === 'rubble' && tipped.has(cellOf(o)) ? { ...o, tipped: true } : { ...o })), dragon: s.map.dragon && { ...s.map.dragon } },
      enemies: s.enemies.map((e) => ({ ...e })), corpses: s.corpses.slice(), fires: s.fires.slice(), infection: s.infection.slice(),
      swollen: (s.swollen || []).map((b) => ({ ...b })), goo: (s.goo || []).slice(), smoke: (s.smoke || []).slice(), acid: (s.acid || []).slice(), // луж и в старых сохранениях дыма нет
      ...(s.camp ? { camp: Biomes.fx.clone(Camp.clone(s.camp)) } : {}),
    };
  }

  /* Где герой: 'camp' или id биома (docs/biomes.md). Туман и пометки прочих посещённых мест ждут в fogs: id → { explored, noted, tipped }. */
  const placeOf = (s) => s.place || 'camp';
  const spotOf = (s) => s.floor + ':' + placeOf(s);
  const atCamp = () => !!show && !!show.camp && placeOf(show) === 'camp';
  let fogs = {};
  let covered = false; // поле закрыто плашкой: рисовать незачем
  const exitsNow = () => (show.camp && show.map.exits) || [];
  const exitAt = (c) => exitsNow().find((q) => same(q, c));
  const been = (id) => id === 'camp' || show.camp.seen.includes(id); // чужие имена экран называет только после посещения
  const glowing = () => { const def = show.camp && Biomes.here(show); return def && def.view && def.view.lights ? def.view.lights(show) : []; };

  let marks = { foes: [], clues: [] }; // что подсказывают «Чуткий» и «Следопыт»
  const clueAt = (c) => marks.clues.find((q) => same(q, c));
  let shut = new Uint8Array(W * H);
  let lightSign = '';
  const scene = {
    get map() { return show.map; },
    /* Скрытый дымным кольцом герой полупрозрачен. */
    get hero() {
      const { hero } = show;
      return { ...hero, ...(hero.unseen > 0 && hero.alpha === undefined ? { alpha: 0.5 } : {}), flip: heroLeft, pose: heroPose() };
    },
    get corpses() { return show.corpses; },
    get beings() { return [...show.enemies.filter((e) => known(e) && !e.aloft).map(dressed), ...foesView.ghosts(), show.map.npc, show.map.dragon, ...campBeings(), ...(show.camp ? [...zoneFx.beings(), ...finale.beings()] : [])].filter(Boolean); },
    get flyer() { return flyer(); },
    get flats() { return show.camp ? show.camp.bushes.map((b) => ({ x: b.x, y: b.y, name: b.herb + (b.picked ? '_bush_picked' : '_bush') })).concat(zoneFx.flats(), exitsNow().filter((q) => been(q.to)).map((q) => ({ x: q.x, y: q.y, name: 'signpost' }))) : []; },
    get explored() { return explored; },
    get visible() { return visible; },
    get target() { return walk && walk.target; },
    get exit() { return show.exitOpen ? show.map.exit : null; },
    get lights() { return [...show.fires.map((f) => ({ x: f.x, y: f.y, radius: 3.6, power: 0.7 })), ...glowing(), ...(atCamp() && !finale.sign() ? [{ x: show.camp.pot.x, y: show.camp.pot.y, radius: 5, power: 0.8 }] : [])]; },
    get night() { return finale.night; },
    opened: new Set(), reveal: false,
    opaque: (x, y) => shut[idx(x, y)] === 1,
    paintGround, paintOver,
  };

  const keen = (e) => (e.traits || []).includes('keen');
  const lookOf = (e) => (e.type === 'dark' ? (finale.kindOf(e) === 'bow' ? 'dark_bow' : 'dark_sword') : e.type === 'mimic' ? 'mimic_' + e.disguise : keen(e) ? 'keen_archer' : e.type);
  /* Враг для рисования: окраска личинок, облик «Зоркого»; подвижные враги повёрнуты к герою. */
  function dressed(e) {
    const own = finale.dress(e);
    if (own) return own;
    if (e.type === 'angler') return { ...e, look: WildFoesView.lookOf(e), flip: e.x < show.hero.x }; // нарисован лицом влево, лежачий — свой рисунок
    const odd = foesView.dress(e);
    if (odd) return e.prone && !e.fallen ? { ...odd, tilt: 1.35 } : odd;
    if (e.prone && !e.fallen) return { ...e, look: lookOf(e), tilt: 1.35 }; // лежит на боку
    if (e.type === 'larva') return active(e).length ? { ...e, tint: active(e)[0] } : e;
    if (e.type === 'brute_seesaw') return { ...e, look: WildFoesView.lookOf(e), flip: e.x > show.hero.x };
    if (e.type === 'wolf') return { ...e, look: e.telegraph || e.snap || e.blow !== undefined ? 'wolf_attack' : 'wolf', flip: e.x < show.hero.x }; // нарисован мордой влево
    if (e.type === 'hookman' || e.type === 'raider' || keen(e)) return { ...e, look: lookOf(e), flip: e.x > show.hero.x };
    return e;
  }

  /* Что делает герой: [действие, доля]. Кадры только читают ход показа и сами ничего не ждут и не перерисовывают. */
  const HURT_MS = 260;
  const IDLE_MS = 1600;
  let heroLeft = false;  // рисунок смотрит вправо
  let heroHurt = -1e9;
  let heroAct = null;    // шаг или удар, пока он идёт
  let strideOdd = false; // шаги чередуют ноги: первый — кадры 1–2, второй — 3–4
  function heroPose() {
    if (speed === 'off' || calm.matches || show.hero.hp <= 0) return null;
    const now = performance.now();
    if (now - heroHurt < HURT_MS) return ['hurt', (now - heroHurt) / HURT_MS];
    if (carrying) return ['walk', (now % 640) / 640]; // болтает ногами
    if (heroAct) return heroAct;
    if (swing && swing.who === 'hero') return ['attack', 0]; // замах, пока катится кубик
    return ['idle', (now % IDLE_MS) / IDLE_MS];
  }
  const turnHero = (from, to) => { if (to.x !== from.x) heroLeft = to.x < from.x; };

  function look() {
    visible = Combat.visible(show);
    own = show.camp ? Combat.visible({ ...show, camp: undefined }) : visible;
    visible.forEach((v, c) => { if (v) explored[c] = 1; });
    for (const e of show.enemies) if (e.disguised && sees(e)) noted.set(e.id, cellOf(e));
    marks = Combat.marks(show);
    view.dirty = true;
  }
  /* Свет пересчитывается, только если изменились огни или преграды. */
  function relight(force) {
    const sign = show.map.objects.map((o) => (o.opaque || (OBJECTS[o.type].light && !o.used) ? o.type[0] + cellOf(o) : '')).join('') +
      '|' + show.fires.map(cellOf).join() + '|' + glowing().map(cellOf).join() + finale.sign();
    if (!force && sign === lightSign) return;
    lightSign = sign;
    shut = Uint8Array.from(show.map.tiles, (t) => (t === WALL ? 1 : 0));
    for (const o of show.map.objects) if (o.opaque) shut[cellOf(o)] = 1;
    for (const e of show.enemies) if (e.disguised && known(e) && (!OBJECTS[e.disguised] || OBJECTS[e.disguised].opaque)) shut[cellOf(e)] = 1;
    if (!force) view.updateLights();
  }

  /* Экран считает клетки по размеру карты этого забега. */
  function measure(map) {
    MapGen.useMap(map);
    W = MapGen.W;
    H = MapGen.H;
  }
  function adoptFloor(next) {
    if (show.camp) stash();
    unfold(next);
    enterScene();
  }
  /* Туман и пометки покидаемого места — в сторону; показать место, где герой теперь. */
  function stash() { fogs[placeOf(show)] = { explored, noted, tipped }; }
  function unfold(next) {
    measure(next.map);
    const fog = (next.camp && fogs[placeOf(next)]) || {};
    noted = fog.noted || new Map();
    tipped = fog.tipped || new Set();
    explored = fog.explored || new Uint8Array(W * H);
    delete fogs[placeOf(next)];
    show = copy(next);
    air = home = null; // дракошка остался на прежней карте
    goalNow = null;
  }
  function enterScene() {
    look();
    relight(true);
    view.setState(scene);
    effects.length = 0;
    dice.skip(); // броски остались в прежнем месте
    dice.skip();
    dice.hide();
    focusHero();
  }
  /* Стены и пол меняются только вместе с тайником и мостом: тогда карта рисуется заново. */
  function rebuild(from) {
    Object.assign(show.map, { tiles: from.tiles, bridges: from.bridges, walls: from.walls, secret: from.secret && { ...from.secret } });
    look();
    relight(true);
    view.setState(scene);
  }
  function sync() {
    if (spotOf(show) !== spotOf(run)) return adoptFloor(run);
    const spans = (m) => (m.bridges || []).length;
    const opened = (!!run.map.secret && run.map.secret.open !== show.map.secret.open) || spans(run.map) !== spans(show.map);
    for (const e of show.enemies) if (e.disguised === null && hiding(e.id)) noted.delete(e.id); // спрятался снова: пока не увидим, не знаем где
    show = copy(run);
    if (opened) return rebuild(run.map);
    look();
    relight();
  }

  const hiding = (id) => run.enemies.some((e) => e.id === id && e.disguised);
  /* Особенности, которые ещё действуют: сорванная броня и погашенный толчок уже нет. */
  const active = (e) => (e.traits || []).filter((id) => TRAITS[id] && !(id === 'armored' && e.bare) && !(id === 'steady' && e.steadied));

  // ---------- время и анимация ----------

  const ms = (t) => t * SPEEDS[speed][1] * (hurry ? 0.3 : 1) * rate;
  const tweens = new Set();
  /* Срок держит таймер, а не кадры: в скрытой вкладке показ всё равно дойдёт до конца. */
  function tween(time, step, still = false) { // still — только ждём: на поле ничего не движется
    const life = ms(time);
    if (life <= 0 || document.hidden) { step(1); view.dirty = true; return Promise.resolve(); }
    return new Promise((resolve) => {
      const t = { start: performance.now(), life, step, still };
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
  const pause = (time) => tween(time, () => {}, true);
  function rush() {
    if (!busy) return;
    hurry = true;
    allies.skip();
    for (const t of [...tweens]) t.end();
  }

  const effects = [];
  function effect(fx, always) {
    if ((speed === 'off' || calm.matches) && !always) return;
    effects.push({ ...fx, start: performance.now() });
    view.dirty = true;
  }
  /* Надписи над клетками. sum — одинаковые на том же существе складываются; остальные встают выше живых. */
  function say(p, value, color, size = 0.46, sum = false) {
    const now = performance.now();
    const at = { x: p.x, y: p.y };
    if (sum) {
      const i = effects.findIndex((q) => q.words && same(q.words.at, at) && RollsView.merge(q.words.value, value));
      if (i >= 0) value = RollsView.merge(effects.splice(i, 1)[0].words.value, value);
    }
    const spot = (words, t) => ({ x: words.at.x, y: words.at.y - Fx.rise(t) - words.up, w: words.value.length * words.size * 0.56 + 0.06, h: words.size * 1.05 });
    const words = { at, value, size, up: 0 };
    words.up = RollsView.lift(effects.filter((q) => q.words).map((q) => spot(q.words, Math.min(1, (now - q.start) / q.life))), spot(words, 0));
    effect({ ...Fx.text(at, value, color, size, words.up), words }, true);
  }

  let flying = [];
  const moved = new Set(); // кто сейчас в пути
  const settle = async () => { const all = flying; flying = []; moved.clear(); await Promise.all(all); };

  function slide(b, from, to, time, hop) {
    const mine = b === show.hero && hop;
    if (mine) { strideOdd = !strideOdd; turnHero(from, to); }
    return tween(time, (t) => {
      if (mine) heroAct = t === 1 ? null : ['walk', (strideOdd ? 0 : 0.5) + t / 2];
      b.dx = (from.x - to.x) * (1 - t);
      b.dy = (from.y - to.y) * (1 - t) - (hop ? Math.sin(t * Math.PI) * 0.09 : 0);
      if (t === 1) { delete b.dx; delete b.dy; }
    });
  }
  function lunge(b, to) {
    const k = 0.42 / Math.max(1, Math.hypot(to.x - b.x, to.y - b.y));
    const mine = b === show.hero;
    if (mine) turnHero(b, to);
    return tween(150, (t) => {
      if (mine) heroAct = t === 1 ? null : ['attack', 0.2 + t * 0.79]; // удар — на втором кадре
      b.blow = t;
      const push = Math.sin(t * Math.PI) * k;
      b.dx = (to.x - b.x) * push;
      b.dy = (to.y - b.y) * push;
      if (t === 1) { delete b.dx; delete b.dy; delete b.blow; }
    });
  }
  /* Мгновенные перемещения: прыжок по дуге, рывок со следом, нырок под землю, перенос. */
  const SWAP_MS = 200;
  const LEAPS = { leap: 240, dash: 150, burrow: 200, blink: 200, drop: 240, cap: 280, toss: 300, jump: 260 };
  const DUST = { burrow: ['#7d6a55', '#4a3a2c', '#a08a6c'], blink: ['#aaa6b0', '#5d5964'], microbe: ['#9bdc4a', '#c25ad0'] };
  async function vault(b, { from, to, how }) {
    const puff = (p) => { if (sees(p)) effect(Fx.burst({ ...p }, how === 'blink' && b.type === 'microbe' ? DUST.microbe : DUST[how], 12, 0.8, 380)); };
    if (how === 'cap' || how === 'toss' || how === 'jump') { // подбросила шляпка или плита; прыгнул сам
      const far = dist(from, to);
      if (b === show.hero) turnHero(from, to);
      await tween(LEAPS[how], (t) => {
        b.dx = (from.x - to.x) * (1 - t);
        b.dy = (from.y - to.y) * (1 - t);
        b.lift = Math.sin(t * Math.PI) * (0.5 + far * 0.2);
      });
      for (const key of ['dx', 'dy', 'lift']) delete b[key];
      if (sees(to)) effect(Fx.burst({ ...to }, ['#8d8581', '#c9bfa8'], 8, 0.8));
      return;
    }
    if (how === 'leap' && b.type === 'mimic') { // скачок на клетку: невысокий, без грохота
      await tween(140, (t) => {
        b.dx = (from.x - to.x) * (1 - t);
        b.dy = (from.y - to.y) * (1 - t);
        b.lift = Math.sin(t * Math.PI) * 0.35;
      });
      for (const key of ['dx', 'dy', 'lift']) delete b[key];
      return;
    }
    if (how === 'leap' && b.type === 'raider') { // лёгкий прыжок по дуге, без грохота
      if (sees(from)) effect(Fx.burst({ ...from }, ['#8d8581', '#6b6462'], 6, 0.6));
      await tween(LEAPS.leap, (t) => {
        b.dx = (from.x - to.x) * (1 - t);
        b.dy = (from.y - to.y) * (1 - t);
        b.lift = Math.sin(t * Math.PI) * 0.8;
      });
      for (const key of ['dx', 'dy', 'lift']) delete b[key];
      if (sees(to)) effect(Fx.burst({ ...to }, ['#8d8581', '#6b6462'], 10, 0.8));
      return;
    }
    if (how === 'leap') {
      await tween(LEAPS.leap, (t) => {
        b.dx = (from.x - to.x) * (1 - t);
        b.dy = (from.y - to.y) * (1 - t);
        b.lift = Math.sin(t * Math.PI) * 1.1;
        b.grow = 1 + Math.sin(t * Math.PI) * 0.2;
      });
      for (const key of ['dx', 'dy', 'lift', 'grow']) delete b[key];
      if (!sees(to)) return;
      sound('collide');
      effect(Fx.ring({ ...to }, 1.7, '#e9dfd2', 380));
      effect(Fx.burst({ ...to }, ['#8d8581', '#6b6462'], 16, 1.3));
      return shake(7);
    }
    if (how === 'drop') return land(b);
    if (how === 'dash') {
      if (b.type === 'hookman') { // едет на канате, над пропастью — по воздуху
        const n = dist(from, to);
        const over = Array.from({ length: n }, (_, i) => idx(Math.round(from.x + (to.x - from.x) * (i + 1) / n), Math.round(from.y + (to.y - from.y) * (i + 1) / n))).some((c) => show.map.tiles[c] === CHASM);
        await Promise.all([slide(b, from, to, 60 + n * 35), over && tween(60 + n * 35, (t) => { b.lift = Math.sin(t * Math.PI) * 0.3; })]);
        delete b.lift;
        return;
      }
      const fast = b.type === 'raider'; // подбег, удар и отбег — одно движение
      sound('swing', 0.7);
      effect(Fx.trail({ ...from }, { ...to }, fast ? '#ff8a70' : '#ffe066'));
      return slide(b, from, to, fast ? 110 : LEAPS.dash);
    }
    /* Исчез на старом месте, появился на новом. */
    let there = false;
    puff(from);
    if (sees(from) || sees(to)) sound(how === 'burrow' ? 'break_stone' : 'magic', 0.7);
    await tween(LEAPS[how], (t) => {
      if (t >= 0.5 && !there) { there = true; puff(to); }
      Object.assign(b, t < 0.5 ? { x: from.x, y: from.y } : { x: to.x, y: to.y });
      const k = Math.abs(1 - t * 2);
      b.alpha = k;
      if (how === 'burrow') b.grow = 0.3 + 0.7 * k;
    });
    delete b.alpha;
    delete b.grow;
  }
  /* Пряха падает с потолка на свою клетку. */
  async function land(b) {
    const { landing = [] } = b;
    delete b.landing;
    await tween(LEAPS.drop, (t) => { b.lift = 3 * (1 - t * t); b.alpha = Math.min(1, 0.3 + t); });
    delete b.lift;
    delete b.alpha;
    if (!sees(b)) return;
    sound('collide');
    const at = { x: b.x, y: b.y };
    if (landing.some(sees)) effect(Fx.flash(landing.filter(sees), '#d8b4f8', 260));
    effect(Fx.ring(at, 1.7, '#e9dfd2', 380));
    effect(Fx.burst(at, ['#8d8581', '#6b6462', '#f0ecff'], 16, 1.3));
    shake(7);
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

  // ---------- звук ----------

  const sound = (name, volume) => Sound.play(name, volume);
  const voiceOf = (b) => Sound.VOICE[b.type];
  const growl = (b) => { if (Items.isBig(b)) sound(Items.isBoss(b) ? 'boss_growl' : 'growl'); };
  let blow = null;     // чем нанесён удар, урон от которого ещё впереди: { who, sound }
  let sharp = false;   // последний бросок атаки героя — крит
  let greeted = null;  // босс, чьё появление уже прозвучало

  // ---------- показ событий ----------

  const being = (id) => (id === 'hero' ? show.hero : id === 'dragon' ? show.map.dragon : allied(id) ? ally(id) : show.enemies.find((e) => e.id === id));
  const noticed = (id) => {
    if (id === 'hero' || allied(id)) return true;
    const b = being(id);
    return !!b && (id === 'dragon' ? sees(b) : spotted(b));
  };
  const typeName = (type) => (ENEMIES[type] || MARKERS[type] || OBJECTS[type] || { name: type }).name;
  const SOURCES = { acid: 'едкий взрыв', fire: 'огонь', spikes: 'шипы', fall: 'падение', infection: 'зараза', lightning: 'молния', chain: 'цепь', dragon_fire: 'огонь дракошки',
    barrel: 'бочка', column: 'колонна', collide: 'столкновение', spin: 'круговой удар', leap: 'прыжок', charge: 'таран', knives: 'ножи', spit: 'плевок', brazier_throw: 'жаровня', brazier: 'жаровня', thorns: 'шипы щита', reflect: 'отражённая стрела', cold: 'холод', wound: 'рана', bloodpact: 'кровавый договор', tongue: 'язык', book: 'книга', books: 'книга', throwshield: 'летучий щит', blackarrow: 'чёрная стрела', splitbow: 'вторая цель', dagger: 'кинжал',
    snare: 'капкан', echo_strike: 'ответный удар', echo_push: 'ответный толчок', echo_shot: 'ответный выстрел', bone_throw: 'кость', torch: 'горящее масло', widow_fangs: 'клинки', anselm: 'Ансельм',
    guard: 'Тихон', marta: 'Марта', web: 'паутина', sting: 'жало', drop: 'прыжок с потолка', vial: 'склянка', flask_acid: 'кислота', flask_fire: 'огонь', flask_smoke: 'едкий дым', acid_pool: 'едкая лужа', brew: 'зелье',
    choir: 'язык жабы', wind: 'ветер', crate: 'ящик', seesaw: 'каменные качели', cap: 'падение со шляпки', sack: 'мешок', sporeling: 'облако спор', angler: 'крюк удильщика' };
  Object.assign(SOURCES, { recruit_charge: 'копьё новобранца', tree_tongue: 'язык мимика', tree_chew: 'зубы мимика' });
  BiomeView.install({ sources: SOURCES });
  const nameOf = (id) => {
    if (id === 'hero') return 'Вы';
    if (id === 'dragon') return 'Дракошка';
    if (allied(id)) return Camp.NAMES[id];
    const b = being(id);
    return b ? titled(b) : '';
  };
  const titled = (e) => (Combat.titleOf ? Combat.titleOf(e) : typeName(e.type)); // «Увёртливый скелет-лучник»
  const colors = {
    recruit: ['#c9d6e4', '#5478a8', '#b3261e'], tree_mimic: ['#664830', '#41784a', '#c8436a'],
    rats: ['#7d6a5e', '#b3261e'], skeleton_archer: ['#e6dfc8', '#a99a82'], slime: ['#7ac74a', '#4e8f30'], ghost: ['#dff2ff', '#93bfdc'],
    microbe: ['#c25ad0', '#9bdc4a'], larva: ['#e8dcbc', '#b8a67e'], cocoon: ['#d8ccb0', '#8a7f66'], beetle: ['#2c3444', '#4a566c', '#b3402e'],
    mute_guard: ['#a9a594', '#6f6c60', '#d5d2c4'], spinner: ['#7a6570', '#b3261e', '#e0cdc4'], spiderling: ['#d8d0b8', '#b3261e'],
  };
  const gore = (type) => colors[type] || ['#b3261e', '#7a1512', '#d8ccb0'];

  let swing = null;       // замах ждёт исхода броска: { who, target, style, from, to }
  let brisk = false;      // стая ходит: проверки героя показываем сразу итогом
  let swarm = false;      // вражеских бросков больше двух — показываем пачкой
  let fumbled = null;     // чей провал только что назван: событие stagger следом не повторяем
  let poisoned = false;   // последний урон герою — жало: рана от него ядовитая
  let popped = -1;        // клетка только что погибшей едкой: там новое тельце, даже если одно уже лежит
  let thrown = false;     // замах — бросок щита: летит щит, а не стрела
  async function finishSwing(hit) {
    const a = swing;
    swing = null;
    if (!a) return;
    const b = being(a.who);
    const heard = b && noticed(a.who); // выстрел из темноты слышен только попаданием
    blow = hit ? { who: a.who, sound: a.style === 'shoot' && !thrown && !a.what ? 'arrow_hit' : 'hit' } : null;
    if (a.style === 'shoot') {
      if (heard) sound(thrown || a.what ? 'swing' : 'arrow_shot');
      const flown = (time) => (a.who !== 'hero' ? pause(time) : tween(time, (t) => { heroAct = t === 1 ? null : ['attack', 0.34 + t * 0.65]; }));
      const fly = async (time) => { await flown(time); if (!hit && speed !== 'off') sound('arrow_miss'); };
      if (a.who === 'hero') turnHero(a.from, a.to);
      const to = hit ? a.to : { x: a.to.x + (a.to.y === a.from.y ? 0.3 : 0.55), y: a.to.y + (a.to.x === a.from.x ? 0.3 : 0.45) };
      const time = Math.min(260, 60 + dist(a.from, a.to) * 32);
      if (thrown && a.who === 'hero') {
        thrown = false;
        effect(Fx.lob(a.from, to, ['#a9b9cc', '#e0b04c'], { life: ms(time * 2), size: 0.5, high: 0.15, back: true }));
        return fly(time);
      }
      if (a.what === 'book') effect(Fx.lob(a.from, to, ['#8c4a3a', '#e8dcbc'], { life: ms(time * 1.4), size: 0.36, high: 0.25 }));
      else if (a.what === 'vial') effect(Fx.lob(a.from, to, ['#7fe04a', '#dff2ff'], { life: ms(time * 1.4), size: 0.32, high: 0.35 }));
      else effect(Fx.arrow(a.from, to, ms(time)));
      return fly(time);
    }
    if (!b || !noticed(a.who)) return;
    sound(hit ? (a.who !== 'hero' && voiceOf(b)) || 'swing' : 'miss');
    if (hit) effect(Fx.slash(a.from, a.to, a.who === 'hero' ? '#ffffff' : '#ff8a70'));
    const move = lunge(b, a.to);
    if (hit) { flying.push(move); await pause(70); } else await move;
  }

  /* Подпись кубика: чем читают и какие черты в ударе. */
  const captioned = (ev) => (ev.check === 'read' ? { ...ev, purpose: Reading.STATS[ev.stat].toLowerCase() }
    : ev.feats ? { ...ev, target: ev.target + ' (' + featNames(ev.feats) + ')' } : ev);
  const featNames = (list) => list.map((id) => Items.FEATS[id].name.toLowerCase()).join(', ');
  const effectOf = (e) => { const d = Reading.describeEffect(e); return { ...d, text: d.text[0].toLowerCase() + d.text.slice(1) }; };
  /* Чем обернулась единица: по событию сразу после чтения. */
  const mishapOf = (next) => (!next ? '' : next.cause === 'oath' ? 'oath' : next.cause === 'dream' ? 'dream' : next.kind === 'fire' || (next.kind === 'roll' && next.purpose === 'damage') ? 'fire' : '');

  const SHOW = {
    /* Черта сработала. */
    async feat_used(ev) {
      const { hero } = show;
      const b = being(ev.who);
      if (ev.on !== undefined) {
        hero.heavy = ev.on;
        const state = Texts.STANCE[ev.on ? 'on' : 'off'];
        const { name } = Items.FEATS[ev.feat];
        say(hero, name, ev.on ? '#ffd27a' : '#c9bfc4', 0.36);
        const { hit, dmg } = Rules.FEATS[ev.feat];
        hint(name + ': ' + state + (ev.on ? ', попадание −' + Math.abs(hit) + ', урон +' + dmg : ''));
        return log(name + ': ' + state);
      }
      const [word, text, foe] = Texts.FEAT_USED[ev.feat] || [];
      if (!text || (foe && !noticed(ev.who))) return;
      if (ev.feat === 'spellbreaker' && b) { b.telegraph = null; effect(Fx.burst({ x: b.x, y: b.y }, ['#ffd27a', '#c2a0ff'], 14, 1)); }
      if (ev.feat === 'vanish') { hero.unseen = ev.turns; tags(); effect(Fx.burst({ x: hero.x, y: hero.y }, ['#aaa6b0', '#5d5964'], 18, 1.1)); }
      if (word) say(foe ? { x: b.x, y: b.y + 1.3 } : hero, word, '#ffd27a', 0.38);
      if (ev.feat === 'spellbreaker' || ev.feat === 'vanish') sound('magic');
      log(text + (ev.left === undefined ? '' : ', осталось ' + ev.left), 'good');
      if (ev.feat === 'piercer' && !ev.hit) {
        effect(Fx.arrow(ev.from, ev.to, ms(160)));
        sound('arrow_miss');
        if (noticed(ev.who)) say(b, 'мимо', '#c9bfc4', 0.36);
        return pause(160);
      }
      await pause(90);
    },
    /* Чтение: сами записки показывает карточка после хода. */
    note_found(ev) {
      const o = show.map.objects.find((q) => same(q, ev) && q.type === 'bookshelf');
      if (o) o.note = ev.id;
      say(ev, 'книга!', '#ffe49a', 0.4);
      log('Между полок нашлась книга', 'good');
      sound('page');
    },
    read(ev, next) {
      const [o] = Reading.readable(show.map.objects).filter((q) => same(q, ev));
      if (o) delete o.note;
      const good = /crit|success/.test(ev.outcome);
      log(Reading.BY_ID[ev.id].title + '. ' + Reading.OUTCOMES[ev.outcome], good ? 'good' : 'bad');
      const trouble = ev.outcome === 'botch' && mishapOf(next);
      if (trouble) log(Reading.MISHAPS[trouble], 'bad');
      if (!good) Platform.buzz('hurt'); else Platform.buzz('good');
      sound('page');
    },
    effect(ev) {
      show.reading = run.reading;
      const { name, good, text } = effectOf(ev);
      say(show.hero, name, good ? '#9fe07a' : '#ff9c88', 0.38);
      log(name + ': ' + text, good ? 'good' : 'bad');
      tags();
    },
    effect_end(ev) { log(Reading.EFFECTS[ev.id].name + ': действие прошло'); },
    gift(ev) {
      effect(Fx.ring(show.hero, 1.6, '#ffd27a', 800));
      log('Озарение: ' + Reading.GIFTS[ev.id].name.toLowerCase(), 'good');
      Platform.buzz('good');
      sound('feat');
      if (!ev.plan) { Object.assign(show.hero, { hp: ev.hp, maxHp: ev.maxHp }); return health(); }
      const { cells, chests, lever, stairs } = ev.plan;
      const open = new Set(cells.map(cellOf));
      for (const c of open) explored[c] = 1;
      for (const e of run.enemies) if (e.disguised && open.has(cellOf(e))) noted.set(e.id, cellOf(e)); // пропуск на плане выдал бы мимика
      view.setState(scene);
      relight(true);
      view.updateLights();
      effect(Fx.flash([...chests, lever, stairs].filter(Boolean), '#ffd27a', 2400), true);
      hint('План этажа открыт: перетащите карту, чтобы осмотреть', 3500);
      save(); // забег сохранён до показа, без открытой карты
    },
    /* Критический провал: единица на кубике. */
    async fumble(ev) {
      const b = being(ev.who);
      if (!b) return;
      if (ev.effect === 'guard_down') b.low = true;
      if (ev.effect !== 'far' && ev.effect !== 'escape') fumbled = ev.who; // помеху уже назвали здесь
      if (!noticed(ev.who)) return;
      const own = ev.who === 'hero';
      const text = Texts.FUMBLES[own ? 'hero' : 'foe'][ev.effect] || 'провал';
      say(b, 'провал!', own ? '#ff9c88' : '#ffe27a', 0.42);
      log(own ? text : nameOf(ev.who) + ': ' + text, own ? 'bad' : 'good');
      if (own) Platform.buzz('hurt');
      if (ev.x === undefined) return;
      const from = { x: b.x, y: b.y };
      if (ev.effect === 'stray') effect(Fx.arrow(from, { x: ev.x, y: ev.y }, ms(160)));
      else flying.push(lunge(b, ev));
      await pause(100);
    },
    /* Жаровню опрокинули: угли летят дальше. */
    async tip(ev) {
      tipped.add(cellOf(ev));
      alter(ev, 'rubble');
      const bowl = show.map.objects.find((o) => same(o, ev) && o.type === 'rubble');
      if (bowl) bowl.tipped = true;
      relight();
      if (!sees(ev)) return;
      ev.cells.forEach((c) => effect(Fx.lob({ x: ev.x, y: ev.y }, c, ['#e0561c', '#ffc94d'], { life: ms(170), size: 0.22, high: 0.5 })));
      effect(Fx.burst(ev, ['#ffb53d', '#6b6462', '#e0561c'], 14, 0.9));
      shake(4);
      sound('break_stone', 0.8);
      const crates = show.map.objects.filter((o) => o.type === 'crate' && ev.cells.some((c) => same(c, o))).length;
      log('Жаровня опрокинута, угли ' + (crates ? 'прожгли ' + (crates > 1 ? 'ящики' : 'ящик') : 'рассыпались'));
      await pause(150);
    },
    async topple(ev) {
      if (!sees(ev.from) && !ev.cells.some(sees)) return;
      const end = ev.cells[ev.cells.length - 1] || ev.from;
      effect(Fx.pillar(ev.from, end, ms(200)));
      await pause(180);
      sound('break_stone');
      ev.cells.filter(sees).forEach((c) => effect(Fx.burst(c, ['#847c79', '#aaa29d', '#6b6462'], 12, 0.9)));
      shake(7);
    },
    /* Колонна достала до другого берега: клетки пропасти теперь пол. */
    async bridge(ev) {
      alter(ev.from, 'rubble');
      const tiles = show.map.tiles.slice(); // карта на экране и в забеге общая: на месте не правим
      for (const c of ev.cells) tiles[cellOf(c)] = FLOOR;
      Object.assign(show.map, { tiles, bridges: [...(show.map.bridges || []), { from: ev.from, to: ev.to, cells: ev.cells }] });
      look();
      relight();
      view.setState(scene);
      if (!ev.cells.some(sees)) return;
      log('Колонна легла через пропасть: теперь это мост', 'good');
      await pause(120);
    },

    invalid(ev) { hint(Texts.REASONS[ev.reason] || (OBJECTS[ev.reason] ? OBJECTS[ev.reason].name + (/^(crate|urn|column|burrow)$/.test(ev.reason) ? '. Долгое нажатие: разбить' : '') : 'Так нельзя')); },

    async roll(ev) {
      if (ev.path) return finale.roll(ev); // бочка
      if (allied(ev.whoId) || allied(ev.targetId)) return allyRoll(ev);
      const shaky = ev.purpose === 'attack' && being(ev.whoId);
      if (shaky && shaky.staggered) { shaky.staggered = false; tags(); }
      const own = ev.side === 'hero';
      if (ev.purpose === 'attack') sharp = own && ev.outcome === 'crit';
      if (![ev.whoId, ev.targetId].some((id) => (typeof id === 'number' || id === 'hero' || id === 'dragon') && noticed(id))) return;
      if (own) {
        const more = ownBlows > 1 || (ownBlows === 1 && ev.purpose === 'attack'); // после первого удара кубики короче
        if (ev.purpose === 'attack') ownBlows++;
        mine(ev.purpose === 'attack' ? RollsView.chips(turnRolls).slice(0, -1) : ownBlows > 1 ? RollsView.chips(turnRolls) : []);
        dice.setSpeed(speed === 'off' || brisk ? 'off' : more ? 'brief' : hurry || ev.purpose !== 'attack' ? 'fast' : speed);
        closePack();
        if (speed !== 'off' && !brisk) sound('dice');
        const shown = dice.play(captioned(ev));
        reseat();
        await shown;
        if (ownBlows > 1 && ev.outcome === 'miss') mine(RollsView.chips(turnRolls));
        dueling = ev.check === 'contest';
        if (brisk) await pause(260);
      } else if (((swarm || darting(ev)) && ev.purpose !== 'dodge') || ev.check === 'contest') {
        if (ev.check === 'contest' && dueling) { // ответ на толчок героя — строкой у его же кубика
          mine([{ text: nameOf(ev.whoId) + ': ' + ev.total + (ev.outcome === 'success' ? ', устоял' : ', не устоял'), tone: ev.outcome === 'success' ? 'miss' : 'hit' }]);
          reseat();
          return pause(80);
        }
        await readable();
        showPack();
        const beat = ev.purpose === 'attack' ? 200 : 80;
        const paid = Math.min(debt, beat / 2);
        debt -= paid;
        await pause(beat - paid);
      } else {
        await readable();
        dice.setSpeed(speed === 'off' ? 'off' : 'fast');
        closePack();
        mine(RollsView.chips(turnRolls));
        if (speed !== 'off') sound('dice', 0.6);
        const shown = dice.play(ev);
        reseat();
        await shown;
      }
      if (ev.purpose === 'attack' && ev.outcome === 'miss') {
        await finishSwing(false);
        const b = being(ev.targetId);
        if (b) say(b, 'мимо', '#c9bfc4', 0.36, !own);
        log(ev.whoId === 'hero' ? 'Вы промахнулись' : nameOf(ev.whoId) + ': мимо');
      }
      if (ev.purpose === 'dodge' && ev.outcome === 'success') {
        await finishSwing(false);
        const b = being(ev.whoId);
        if (b) say(b, b.type === 'rats' ? 'увернулись' : 'увернулся', '#9fe07a', 0.38);
        log(nameOf(ev.whoId) + ': увёртка, стрела мимо');
      }
      if (ev.check === 'escape' && ev.outcome === 'success') log('Вы вырвались', 'good');
    },

    /* «Зоркий» выстрелил из темноты: его клетка открыта до конца следующего хода героя. */
    async glimpse(ev) {
      const b = being(ev.who);
      if (!b) return;
      const now = run.enemies.find((e) => e.id === ev.who);
      b.shown = now && now.shown !== undefined ? now.shown : run.turn + 1;
      look();
      effect(Fx.blast([{ x: ev.x, y: ev.y }], '#ffe14a', 700));
      effect(Fx.ring({ x: ev.x, y: ev.y }, 1.6, '#ffe14a', 600));
      log(nameOf(ev.who) + ': выдал себя выстрелом, стреляйте в ответ', 'good');
      await pause(140);
    },
    async attack(ev, next) {
      if (swing) await finishSwing(false);
      swing = ev;
      if (ev.who === 'hero') { Platform.buzz('hit'); turnHero(ev.from, ev.to); }
      if (next && (next.kind === 'roll' || next.kind === 'reveal')) return;
      await finishSwing(true);
    },

    async damage(ev) {
      const b = being(ev.target);
      if (!b) return;
      if (swing && ev.who === swing.who) await finishSwing(true);
      b.hp = ev.hp;
      const by = blow && blow.who === ev.who ? blow.sound : '';
      blow = null;
      if (ev.target === 'hero') {
        sound('hurt');
        flash(b, '#ff3a28');
        heroHurt = performance.now();
        poisoned = ev.cause === 'sting';
        say(b, '−' + ev.amount, '#ff5a46', 0.55, true);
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
      sound(by && sharp ? 'crit' : by || (voiceOf(b) === 'slime' ? 'slime' : 'hit'), by ? 1 : 0.6);
      sharp = false;
      flash(b, '#ffffff');
      say(b, '−' + ev.amount, '#ffe27a', 0.5, ev.who !== 'hero');
      if (ev.who === 'hero' && ownBlows > 1) mine(RollsView.chips(turnRolls));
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
      if (ev.cause === 'potion') sound('potion');
      else if (/^(second_wind|clarity|shaman|phoenix)$/.test(ev.cause)) sound('magic');
      say(b, '+' + ev.amount, '#9fe07a', 0.5);
      if (ev.cause === 'tea') return; // понемногу и часто: журнал и ходьбу не занимает
      if (ev.cause === 'phoenix' && ev.target !== 'hero') { effect(Fx.ring({ x: b.x, y: b.y }, 1.6, '#ffb53d', 800)); log(nameOf(ev.target) + ': встал снова', 'bad'); }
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
      if (LEAPS[ev.how]) { await settle(); return vault(b, ev); }
      const walked = ev.how === 'walk';
      if (walked && ev.who === 'hero') sound('step');
      moved.add(b);
      flying.push(slide(b, ev.from, ev.to, walked ? STEP_MS : 170, walked));
      if (!walked) await settle();
    },

    /* С «Бронированного» сорвало броню. */
    async strip(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.bare = true;
      if (!noticed(ev.who)) return;
      say({ x: b.x, y: b.y + 1.3 }, 'броня слетела!', '#8ff08a', 0.4); // ниже числа урона
      effect(Fx.burst({ x: b.x, y: b.y }, ['#c9d6e4', '#6f7a88'], 14, 1));
      sound('trap');
      log(typeName(b.type) + ': броня сорвана до конца боя', 'good');
      await pause(120);
    },
    /* Обмен местами: оба скользят навстречу друг другу. */
    async swap(ev) {
      const a = being(ev.who);
      const b = being(ev.target);
      if (!a || !b) return;
      const mine = ev.target === 'hero';
      const seen = noticed(ev.who) || noticed(ev.target);
      if (!ev.success) {
        if (!seen) return;
        await lunge(a, b);
        say(mine ? b : a, 'устоял', '#c9bfc4', 0.34);
        return log(nameOf(ev.who) + ': обмен местами не удался', mine ? 'good' : '');
      }
      if (!mine && moved.has(b)) await settle();
      Object.assign(a, { x: ev.to.x, y: ev.to.y });
      Object.assign(b, { x: ev.from.x, y: ev.from.y });
      if (mine) { look(); following = true; }
      if (!seen && !noticed(ev.who)) return;
      if (!mine) { // свои меняются на ходу, вместе со всей стаей
        [a, b].forEach((q) => moved.add(q));
        flying.push(slide(a, ev.from, ev.to, STEP_MS), slide(b, ev.to, ev.from, STEP_MS));
        if (a.type !== 'larva' && b.type !== 'larva') { effect(Fx.trail({ ...ev.from }, { ...ev.to }, '#8fd0ff', 320)); log(nameOf(ev.who) + ': обмен местами со своим'); }
        return;
      }
      effect(Fx.trail({ ...ev.from }, { ...ev.to }, '#8fd0ff', 320));
      sound('push');
      await Promise.all([slide(a, ev.from, ev.to, SWAP_MS), slide(b, ev.to, ev.from, SWAP_MS)]);
      say(b, 'поменялись местами', '#ff9c88', 0.36);
      Platform.buzz('hurt');
      log(nameOf(ev.who) + ': обмен местами с вами', 'bad');
    },

    /* Тельце убитой едкой раздулось. from — его столкнули; та же клетка второй раз — отсрочка на ход. */
    async swell(ev) {
      const old = popped !== cellOf(ev) && show.swollen.find((b) => same(b, ev.from || ev));
      popped = -1;
      const b = old || { x: ev.x, y: ev.y };
      Object.assign(b, { x: ev.x, y: ev.y, cells: ev.cells });
      if (!old) show.swollen = [...show.swollen, b];
      if (!sees(ev)) return;
      if (old && ev.from) {
        log('Тельце откатилось');
        return slide(b, ev.from, ev, 170);
      }
      if (old) return;
      log('Тельце раздулось: отойдите', ev.cells.some((c) => same(c, show.hero)) ? 'bad' : '');
      await tween(170, (t) => { b.puff = t; });
      delete b.puff;
    },
    async swell_gone(ev) {
      const b = show.swollen.find((q) => same(q, ev));
      show.swollen = show.swollen.filter((q) => q !== b);
      if (!sees(ev)) return;
      log('Тельце упало вниз', 'good');
      effect(Fx.burst({ x: ev.x, y: ev.y }, ['#b4f060', '#e8dcbc'], 6, 0.5));
      await pause(100);
    },
    async burst(ev) {
      const body = show.swollen.find((b) => same(b, ev));
      show.swollen = show.swollen.filter((b) => b !== body);
      const cells = body ? body.cells.filter(sees) : [];
      if (cells.length) effect(Fx.blast(cells, '#d8f53a', 420));
      if (!sees(ev)) return;
      sound('burst');
      effect(Fx.ring({ x: ev.x, y: ev.y }, 1.6, '#b4f060', 380));
      effect(Fx.burst({ x: ev.x, y: ev.y }, ['#b4f060', '#7fc23a', '#e8dcbc'], 16, 1.3));
      shake(4);
      log('Тельце лопнуло');
      await pause(170); // несколько телец лопаются по очереди
    },
    goo(ev) {
      const fresh = new Set(ev.cells.map(cellOf));
      show.goo = [...show.goo.filter((c) => !fresh.has(cellOf(c))), ...ev.cells];
      if (!ev.cells.some(sees)) return;
      sound('slime', 0.6);
      log('Осталась вязкая лужа');
    },
    goo_out(ev) { const out = new Set(ev.cells.map(cellOf)); show.goo = show.goo.filter((c) => !out.has(cellOf(c))); },
    cocoon(ev) { return become(ev, 'cocoon', 'Личинка окуклилась: разбейте кокон, пока не вышел жук'); },
    hatch(ev) { return become(ev, 'beetle', 'Из кокона вышел жук'); },

    turn(ev) { const b = being(ev.who); if (b) b.facing = ev.facing; },

    async push(ev) {
      if (!noticed(ev.who) && !noticed(ev.target)) return;
      const a = being(ev.who);
      const b = being(ev.target);
      sound(ev.success ? 'push' : 'miss');
      if (a && b) await lunge(a, b);
      if (ev.steady && b) {
        b.steadied = true;
        say(b, 'устоял', '#e0b04c', 0.4);
        return log(nameOf(ev.target) + ': первый толчок не взял, толкните ещё раз');
      }
      if (!ev.success && b) { say(b, 'устоял', '#c9bfc4', 0.34); log(ev.target === 'hero' ? 'Вы устояли на ногах' : nameOf(ev.target) + ': устоял'); }
      if (ev.success && ev.who === 'hero' && b) log('Толчок удался: ' + nameOf(ev.target).toLowerCase());
      if (ev.success && ev.target === 'hero') { log('Вас толкнули', 'bad'); Platform.buzz('hurt'); }
    },

    async pull(ev) {
      const b = being(ev.who);
      const licked = b && /^(tree_)?mimic$/.test(b.type);
      if (b) effect(licked ? Fx.tongue(b, ev.from) : Fx.chain(b, ev.from));
      log(licked ? 'Язык тащит вас к мимику' : 'Цепь тащит вас к боссу', 'bad');
      await pause(180);
    },

    async fall(ev) {
      const b = being(ev.who);
      if (!b || (!noticed(ev.who) && !sees(ev))) return;
      log(ev.who === 'hero' ? 'Вы падаете!' : nameOf(ev.who) + ': падает вниз', ev.who === 'hero' ? 'bad' : 'good');
      b.fallen = true;
      sound('miss');
      await tween(380, (t) => { b.grow = 1 - t * 0.95; b.tilt = t * 3; b.alpha = 1 - t * t; });
    },

    async floor() {
      $('fade').classList.add('on');
      sound(show.hero.fallen ? 'collide' : 'stairs');
      await pause(200);
      adoptFloor(run);
      $('fade').classList.remove('on');
      banner('Этаж ' + run.floor, run.floor === MapGen.MAX_FLOOR ? 'Здесь логово босса' : '');
      log('Этаж ' + run.floor);
    },

    async death(ev) {
      const b = being(ev.who);
      if (!b) return;
      if ((b.traits || []).includes('acid')) popped = cellOf(b);
      if (ev.who === 'hero') {
        Platform.buzz('bad');
        await tween(500, (t) => { b.tilt = t * 1.45; b.alpha = 1 - t * 0.35; });
        return;
      }
      if (noticed(ev.who)) {
        log('Враг повержен: ' + nameOf(ev.who).toLowerCase(), 'good');
        if (!b.fallen) {
          sound(voiceOf(b) || 'foe_die');
          effect(Fx.burst(b, gore(b.type), 18, 1));
          const gone = tween(200, (t) => { b.alpha = 1 - t; b.grow = 1 - t * 0.35; });
          if (b.type === 'larva') { flying.push(gone.then(() => { show.enemies = show.enemies.filter((e) => e !== b); })); return; } // кучка гибнет разом
          await gone;
        }
      }
      drop(ev.who);
    },
    corpse(ev) { show.corpses = [...show.corpses, { id: ev.id, x: ev.x, y: ev.y, type: ev.type }]; },
    corpse_gone(ev) {
      show.corpses = show.corpses.filter((k) => k.id !== ev.id);
      for (const e of show.enemies) if (e.dish === ev.id) e.dish = 0;
      if (sees(ev)) effect(Fx.burst(ev, ev.cause === 'burned' ? ['#ffb53d', '#e0561c'] : ev.cause === 'raised' ? ['#ffc860', '#fff0a8'] : ['#c9b79c', '#5a1418'], 10, 0.6));
    },
    eat(ev) { if (noticed(ev.who)) { say(ev, 'хрум', '#d8b0a0', 0.32); effect(Fx.burst(ev, ['#b3261e', '#d8ccb0'], 5, 0.4, 350)); } },

    notice(ev) { if (noticed(ev.who)) { greet(being(ev.who)); say(being(ev.who), '!', '#ff5a3c', 0.8); log(nameOf(ev.who) + (being(ev.who).type === 'blind_widow' ? ': слышит вас' : ': вас заметили'), 'bad'); } },
    lost(ev) { if (noticed(ev.who)) say(being(ev.who), '?', '#ffd27a', 0.6); },
    hear(ev) { if (noticed(ev.who)) say(being(ev.who), '?', '#ffd27a', 0.6); },
    noise(ev) { effect(Fx.ring(ev, Math.min(4, ev.radius * 0.45), '#e9dfd2', ev.radius > 6 ? 900 : 600)); },

    async telegraph(ev) {
      if (ev.who === 'dragon') show.dragonFire = ev.cells;
      else {
        const b = being(ev.who);
        if (b) b.telegraph = { attack: ev.attack, cells: ev.cells, in: ev.in, from: ev.from };
      }
      if (ev.attack === 'aim' && !noticed(ev.who)) {
        const { sign, answer } = Texts.MOVES.aim;
        log('В темноте загорелись глаза: кто-то ' + sign, 'bad');
        hint('Кто-то ' + sign + '. ' + answer, 3500);
        Platform.buzz('hit');
        return pause(260);
      }
      if (!ev.cells.some(sees)) return;
      const inside = ev.cells.some((c) => same(c, show.hero)) && ev.who !== 'dragon' && !CALLS.has(ev.attack);
      if (noticed(ev.who)) { log(nameOf(ev.who) + ': ' + moveOf(ev.attack).sign, inside ? 'bad' : ''); growl(being(ev.who)); }
      if (inside && !CALLS.has(ev.attack)) Platform.buzz('hit');
      await pause(160);
    },
    /* Босс зовёт мелочь: отмечаем, откуда она выйдет через ход. */
    async summon(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.summon = { what: ev.what, at: ev.cells };
      const call = callOf(ev.what);
      const sack = call === 'sack';
      if (noticed(ev.who)) {
        log(nameOf(ev.who) + ': ' + moveOf(call).sign, 'bad');
        if (call === 'summon') sound('hook'); else growl(b);
        if (call === 'flasks') effect(Fx.burst({ x: b.x, y: b.y }, ['#7fe04a', '#dff2ff'], 16, 1));
        if (call === 'summon') { effect(Fx.ring({ x: b.x, y: b.y }, 2.4, '#c9c4c9', 600)); say(b, 'звон цепей', '#e6dcd6', 0.42); }
      }
      const seen = ev.cells.filter(sees);
      if (!sack || !seen.length) return pause(160);
      const to = seen[Math.floor(seen.length / 2)];
      effect(Fx.lob({ x: b.x, y: b.y }, to, ['#8a6a44', '#5c4327'], { life: ms(200), size: 0.55 }));
      await pause(190);
      effect(Fx.burst({ x: to.x, y: to.y }, ['#8a6a44', '#5c4327', '#c9a878'], 12, 0.8));
    },
    /* Гаррик сдался: его крысы разбегаются. */
    scatter(ev) {
      const b = being(ev.who);
      if (!b) return;
      if (!noticed(ev.who)) return drop(ev.who);
      if (!show.camp) log('Крысы разбежались');
      flying.push(tween(200, (t) => { b.alpha = 1 - t; }).then(() => drop(ev.who)));
    },
    async strike(ev, next) {
      const mark = being(ev.who) && being(ev.who).telegraph;
      if (ev.who === 'dragon') show.dragonFire = null;
      else { const b = being(ev.who); if (b) b.telegraph = null; }
      if (ev.attack === 'aim') { // дальше glimpse и сам выстрел; без них он сорван
        if (next && next.who === ev.who && (next.kind === 'glimpse' || next.kind === 'attack')) return;
        log('Глаза погасли: выстрел сорван', 'good');
        return pause(60);
      }
      if (/^dark_/.test(ev.attack)) return finale.strike(ev);
      if (await foesView.strike(ev, being(ev.who))) return;
      const cells = ev.cells.filter(sees);
      if (!cells.length) return;
      const noise = Sound.STRIKE[ev.attack] ?? 'fire';
      const later = /^(web$|flask_|spit$|brazier_throw$)/.test(ev.attack); // сперва полёт, звук при падении
      const by = being(ev.who);
      const from = by && { x: by.x, y: by.y };
      const middle = ev.cells[Math.floor(ev.cells.length / 2)];
      const debris = () => cells.forEach((c) => effect(Fx.burst(c, ['#8d8581', '#6b6462'], 6, 0.7)));
      const jumps = next && next.kind === 'move' && next.who === ev.who && LEAPS[next.how]; // дальше сам полёт, ждать нечего
      if (!later && !jumps) sound(noise);
      if (ev.attack === 'lightning') { cells.forEach((c) => effect(Fx.bolt(c))); shake(5); } else if (ev.attack === 'chain') {
        if (by) effect(Fx.chain(by, ev.cells[ev.cells.length - 1]));
      } else if (ev.attack === 'tongue') {
        if (by) effect(Fx.tongue({ ...from }, ev.cells.reduce((a, c) => (dist(c, from) > dist(a, from) ? c : a))));
      } else if (ev.attack === 'hook') {
        const caught = ev.cells.some((c) => same(c, show.hero));
        const flight = next && next.kind === 'move' && next.who === ev.who ? 60 + dist(next.from, next.to) * 35 : 0;
        if (by) effect(Fx.hook(by, caught ? { x: show.hero.x, y: show.hero.y } : (flight && next.to) || ev.cells[ev.cells.length - 1], ms(150 + flight + 60)));
        if (caught) log('Крюк зацепил вас', 'bad');
        else { log('Крюк пролетел мимо', 'good'); say(show.hero, 'мимо', '#c9bfc4', 0.36); }
        return pause(150);
      } else if (ev.attack === 'pounce') { // дальше полёт, удар или отдых; ничего — прыжок сорван
        const goes = next && next.who === ev.who && /^(move|attack|opening|message)$/.test(next.kind);
        if (!goes) { log(nameOf(ev.who) + ': прыжок сорван', 'good'); return pause(60); }
        if (!ev.cells.some((c) => same(c, show.hero))) { log('Прыжок мимо', 'good'); say(show.hero, 'мимо', '#c9bfc4', 0.36); }
        return;
      } else if (ev.attack === 'spin') {
        const wide = Math.max(1, ...ev.cells.map((c) => (from ? Math.max(Math.abs(c.x - from.x), Math.abs(c.y - from.y)) : 1)));
        if (from) for (let r = 1; r <= wide; r++) effect(Fx.whirl(from, r));
        effect(Fx.flash(cells, '#ffd9a0', 240));
        shake(5);
      } else if (ev.attack === 'leap' || ev.attack === 'charge') {
        if (jumps) return;
        effect(Fx.flash(cells, ev.attack === 'leap' ? '#a8e2ff' : '#ffe066', 240));
        debris();
        shake(6);
        return pause(90);
      } else if (ev.attack === 'knives') {
        if (from) effect(Fx.knives(from, cells, ms(170)));
      } else if (ev.attack === 'keg_roll' || ev.attack === 'drop' || ev.attack === 'snares') { // дальше покажут качение, падение и сами капканы
        if (by && ev.attack === 'drop') by.landing = ev.cells;
        if (from && ev.attack === 'snares') for (const c of cells) effect(Fx.lob(from, c, ['#b9b2a8', '#6f6a62'], { life: ms(170), size: 0.34 }));
        return ev.attack === 'keg_roll' ? undefined : pause(ev.attack === 'drop' ? 0 : 120); // толчок покажет сама бочка
      } else if (/^(echo_|widow_fangs|sting|bone_throw)/.test(ev.attack)) {
        const color = { widow_fangs: '#ff9cc4', sting: '#ff8a80', bone_throw: '#f4ecc8' }[ev.attack] || '#dcebd8';
        effect(Fx.flash(cells, color, 260));
        if (from && ev.attack === 'bone_throw') effect(Fx.lob(from, middle, ['#e8dcbc', '#b8a67e'], { life: ms(170), size: 0.4, high: 0.3 }));
        else if (from && ev.attack === 'echo_shot') effect(Fx.arrow(from, ev.cells[ev.cells.length - 1], ms(170)));
        else if (from) { cells.forEach((c) => effect(Fx.slash(from, c, color))); if (noticed(ev.who)) flying.push(lunge(by, middle)); }
        return pause(150);
      } else if (/^(web$|flask_)/.test(ev.attack)) {
        const colors = { web: ['#f0ecff', '#a9a4b2'], flask_acid: ['#7fe04a', '#dff2ff'], flask_fire: ['#ff9a3d', '#dff2ff'], flask_smoke: ['#aaa6b0', '#dff2ff'] }[ev.attack];
        if (from) effect(Fx.lob((mark && mark.from) || from, middle, colors, { life: ms(140), size: 0.42 }));
        await pause(130);
        sound(noise);
        effect(Fx.flash(cells, colors[0]));
        cells.forEach((c) => effect(Fx.burst(c, colors, 6, 0.7)));
        return pause(40);
      } else if (ev.attack === 'spit' || ev.attack === 'brazier_throw') {
        const fire = ev.attack === 'brazier_throw';
        if (from) effect(Fx.lob((fire && mark && mark.from) || from, middle, fire ? ['#6b6462', '#ffb53d'] : ['#7fc23a', '#c25ad0'], { life: ms(120), size: 0.42 }));
        await pause(110);
        sound(noise);
        effect(Fx.flash(cells, fire ? '#ff9a3d' : '#9bdc4a'));
        cells.forEach((c) => effect(Fx.burst(c, fire ? ['#ffb53d', '#e0561c', '#fff0a8'] : ['#9bdc4a', '#c25ad0', '#4f8a22'], 7, 0.7)));
        if (fire) shake(4);
        return pause(40);
      } else if (ev.attack === 'spore') {
        effect(Fx.flash(cells, '#c88cff', 360));
        cells.forEach((c) => effect(Fx.burst(c, ['#9455c4', '#d49cf4', '#e8ff7a'], 9, 0.8)));
        shake(5);
        return pause(140);
      } else if (ev.attack === 'angler_hook' || /^seesaw_/.test(ev.attack)) {
        return wildFoes.strike(ev);
      } else if (ev.attack === 'spore_jump' || ev.attack === 'cap_jump') {
        return; // дальше сам полёт
      } else {
        effect(Fx.flash(cells, ev.attack === 'smash' ? '#ffd9a0' : '#ff9a3d'));
        if (ev.attack === 'smash') { shake(6); cells.forEach((c) => effect(Fx.burst(c, ['#8d8581', '#6b6462'], 8, 0.7))); }
        else cells.forEach((c) => effect(Fx.burst(c, ['#ffb53d', '#e0561c', '#fff0a8'], 8, 0.7)));
      }
      const b = by;
      if (b && ev.attack === 'smash' && noticed(ev.who)) flying.push(lunge(b, cells[0]));
      await pause(200);
    },

    async spawn(ev) {
      const born = run.enemies.find((e) => e.id === ev.who);
      const stat = Rules.ENEMIES[ev.type];
      const e = { ...(born || { id: ev.who, type: ev.type, hp: stat.hp, maxHp: stat.hp, mode: 'chase' }), x: ev.x, y: ev.y, telegraph: null };
      if (e.type === 'shieldbearer' && e.facing === undefined) e.facing = 2;
      show.enemies.push(e);
      for (const q of show.enemies) if (q.summon && q.summon.what === ev.cause) q.summon = null;
      if (!noticed(ev.who)) return;
      sound(ev.cause === 'raised' ? 'magic' : Sound.VOICE[ev.type] || 'push', 0.8);
      if (Items.isBoss(e)) greet(e);
      log(Texts.SPAWNS[ev.cause] || (ev.cause === 'split' ? nameOf(ev.who) + ': разделился' : 'Подмога: ' + nameOf(ev.who).toLowerCase()), 'bad');
      const effectColors = ev.cause === 'raised' ? ['#ffc860', '#fff0a8'] : ev.cause === 'cocoons' ? ['#f0ecff', '#a9a4b2'] : ev.cause === 'flasks' ? gore('slime') : /^(split|story)$/.test(ev.cause) ? gore(ev.type) : ['#8d8581', '#6b6462', '#a08a6c'];
      effect(Fx.burst(ev, effectColors, 12, 0.8));
      const grown = tween(ev.cause === 'story' ? 500 : 180, (t) => { e.grow = 0.2 + t * 0.8; if (t === 1) delete e.grow; });
      if (ev.cause === 'story') return grown;
      moved.add(e);
      flying.push(grown); // стая вылезает разом
    },
    split(ev) { [ev.who, ev.into].forEach((id, i) => { const b = being(id); if (b) { b.hp = ev.hp[i]; b.maxHp = ev.hp[i]; } }); },

    async reveal(ev) {
      const b = being(ev.who);
      if (!b) return;
      if (swing && swing.style === 'shoot') await finishSwing(true); // стрела долетает, потом видно, что это было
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
      sound('mimic');
      await tween(260, (t) => { b.grow = 1 + Math.sin(t * Math.PI) * 0.35; });
      delete b.grow;
    },
    /* Дверь-мимик исчезла. О том, где она встанет снова, событий нет и быть не должно. */
    vanish(ev) {
      const b = being(ev.who);
      const seen = b && noticed(ev.who);
      noted.delete(ev.who);
      if (seen) {
        effect(Fx.burst({ x: b.x, y: b.y }, ['#7b4a26', '#aaa6b0', '#5d5964'], 18, 1));
        log('Мимик исчез. Он ещё где-то здесь', 'bad');
        sound('magic');
      }
      drop(ev.who);
      look();
      relight();
    },
    /* Что проглотил мимик-сундук и чем это ему помогает. */
    async artifact(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.swallowed = { item: ev.item, effect: ev.effect };
      if (!noticed(ev.who)) return;
      const { name, tier } = loadOf(b);
      say({ x: b.x, y: b.y + 1.3 }, name, TIER_COLORS[tier], 0.38); // ниже, чем «Мимик!»
      log('Мимик проглотил: ' + name, 'bad');
      await pause(200);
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
      sound('magic');
      log(nameOf(ev.target) + ': усиление от шамана', 'bad');
      await pause(150);
    },
    async phase(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.telegraph = null;
      b.free = true;
      if (noticed(ev.who)) sound('boss_growl', 1.1);
      if (ev.id === 'cocoons_burst' || ev.id === 'potion') {
        const potion = ev.id === 'potion';
        const colors = potion ? ['#7fe04a', '#dff2ff', '#b4f060'] : ['#f0ecff', '#a9a4b2', '#b3261e'];
        say(b, potion ? 'выпил зелье!' : 'в ярости!', potion ? '#b4f060' : '#ff5a3c', 0.5);
        log(potion ? 'Алхимик выпил зелье: бросает чаще, но слабеет' : 'Пряха в ярости: коконы вот-вот лопнут', 'bad');
        effect(Fx.ring({ x: b.x, y: b.y }, 2, colors[0], 800));
        effect(Fx.burst({ x: b.x, y: b.y }, colors, 22, 1.5, 700));
        shake(6);
        return pause(350);
      }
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
    offer(ev) {
      if (ev.price !== 'potion') return SHOW.surrender(ev);
      const b = being(ev.who);
      if (!b) return;
      b.mode = 'deal';
      if (noticed(ev.who)) { say(b, 'дай зелье!', '#ff9cb4', 0.42); log('Ансельм просит зелье. Подойдите, чтобы ответить'); }
    },
    surrender(ev) { if (noticed(ev.who)) { say(being(ev.who), 'Сдаюсь!', '#ffd27a', 0.42); log('Гаррик сдаётся и предлагает сделку'); } },
    async deal(ev) {
      if (!ev.accepted) return log('Сделка сорвана', 'bad');
      if (ev.price === 'potion') { // уход покажет событие leave
        show.hero.potions--;
        say(show.hero, '−1 зелье', '#ff9cb4', 0.36);
        return pause(150);
      }
      const b = being(ev.who);
      if (b) await tween(250, (t) => { b.alpha = 1 - t; });
      drop(ev.who);
      log('Гаррик откупился и ушёл', 'good');
    },

    async leave(ev) {
      const b = being(ev.who);
      if (b && noticed(ev.who)) {
        log(nameOf(ev.who) + ' взял зелье и ушёл', 'good');
        await tween(350, (t) => { b.alpha = 1 - t; });
      }
      drop(ev.who);
    },

    // ----- капканы, Страж, близнецы, Ансельм, Рум -----
    snare_set(ev) {
      const { blocks, opaque } = OBJECTS.snare_trap;
      show.map.objects = [...bare(ev.cells), ...ev.cells.map((c) => ({ type: 'snare_trap', x: c.x, y: c.y, blocks, opaque, by: ev.who }))];
      const cells = ev.cells.filter(sees);
      cells.forEach((c) => effect(Fx.burst(c, ['#b9b2a8', '#6f6a62'], 6, 0.5)));
      if (cells.length) { log('Капканы легли на пол', 'bad'); sound('trap', 0.6); }
    },
    async snare(ev) {
      const own = ev.who === 'hero';
      const b = being(ev.who);
      await settle();
      show.map.objects = show.map.objects.filter((o) => !(same(o, ev) && o.type === 'snare_trap'));
      if (b) b.snared = true;
      if (own) tags();
      if (!sees(ev)) return;
      effect(Fx.burst(ev, ['#e8e0d0', '#8d8581'], 12, 0.7));
      sound('trap');
      say(ev, 'щёлк!', own ? '#ff9c88' : '#ffe27a', 0.42);
      log(own ? 'Вы попали в капкан' : nameOf(ev.who) + ': в капкане', own ? 'bad' : 'good');
      await pause(120);
    },
    snare_off(ev) {
      const out = new Set(ev.cells.map(cellOf));
      show.map.objects = show.map.objects.filter((o) => !(o.type === 'snare_trap' && out.has(cellOf(o))));
      const cells = ev.cells.filter(sees);
      cells.forEach((c) => effect(Fx.burst(c, ['#b9b2a8', '#6f6a62'], 8, 0.6)));
      if (cells.length) log(cells.length > 1 ? 'Капканы захлопнулись' : 'Капкан сломан', 'good');
      if (cells.length) sound('trap', 0.8);
    },
    echo(ev) {
      if (!noticed(ev.who)) return;
      say(being(ev.who), 'замер', '#dcebd8', 0.4);
      log(nameOf(ev.who) + ': замер вслед за вами');
    },
    async vigil(ev) {
      const b = being(ev.who);
      if (b) b.vigil = { body: ev.corpse, left: ev.in };
      if (sees(ev)) effect(Fx.ring({ x: ev.x, y: ev.y }, 1, '#ffc860', 600));
      log('Ходов до подъёма близнеца: ' + ev.in + '. Сожгите тело', 'bad');
      await pause(150);
    },
    vigil_off(ev) {
      const b = being(ev.who);
      if (b) b.vigil = null;
      log('Тела больше нет: близнец не встанет', 'good');
    },
    feast(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.dish = ev.corpse;
      if (!noticed(ev.who)) return;
      say(b, 'ест', '#8ff08a', 0.42);
      log(nameOf(ev.who) + ': взялся за труп, бейте', 'good');
    },
    async grow(ev) {
      const b = being(ev.who);
      if (!b) return;
      Object.assign(b, { grown: ev.size, maxHp: ev.maxHp, dish: 0 });
      if (!noticed(ev.who)) return;
      say({ x: b.x, y: b.y + 1.3 }, 'вырос', '#ffab4a', 0.42); // ниже числа лечения
      log(nameOf(ev.who) + ': вырос, бьёт больнее', 'bad');
      effect(Fx.ring({ x: b.x, y: b.y }, 1.2, '#ffab4a'));
      await pause(150);
    },
    async keg(ev) {
      const { blocks, opaque } = OBJECTS.oil_barrel;
      const o = { type: 'oil_barrel', x: ev.x, y: ev.y, blocks, opaque };
      show.map.objects = [...bare([ev]), o];
      const b = being(ev.who);
      if (b) b.kegs = ev.left;
      if (!sees(ev)) return;
      log('Рум ставит бочку, осталось: ' + ev.left, 'bad');
      await tween(140, (t) => { o.lift = 0.6 * (1 - t); });
      delete o.lift;
    },

    // ----- Пряха и Алхимик -----
    async climb(ev, next) {
      const b = being(ev.who);
      if (!b) return;
      if (ev.up) {
        if (noticed(ev.who)) await tween(LEAPS.drop, (t) => { b.lift = t * t * 3; b.alpha = 1 - t * 0.9; });
        delete b.lift;
        delete b.alpha;
        b.aloft = true;
        return;
      }
      b.aloft = false;
      if (next && next.kind === 'move' && next.how === 'drop') return; // упадёт в другом месте: покажет сам переход
      if (noticed(ev.who)) await land(b);
    },
    web(ev) {
      const { blocks, opaque } = OBJECTS.web_floor;
      show.map.objects = [...bare(ev.cells), ...ev.cells.map((c) => ({ type: 'web_floor', x: c.x, y: c.y, blocks, opaque }))];
      if (ev.cells.some(sees)) log('Пол затянуло паутиной');
    },
    web_out(ev) {
      const out = new Set(ev.cells.map(cellOf));
      show.map.objects = show.map.objects.filter((o) => !(o.type === 'web_floor' && out.has(cellOf(o))));
      const cells = ev.cells.filter(sees);
      if (!cells.length || ev.cause === 'age') return;
      cells.forEach((c) => effect(Fx.burst(c, ev.cause === 'burned' ? ['#ffb53d', '#e0561c'] : ['#f0ecff', '#a9a4b2'], 8, 0.6)));
      log(ev.cause === 'burned' ? 'Паутина горит' : 'Паутина порвана');
    },
    acid(ev) {
      const fresh = new Set(ev.cells.map(cellOf));
      show.acid = [...show.acid.filter((c) => !fresh.has(cellOf(c))), ...ev.cells];
      if (ev.cells.some(sees)) log('Осталась едкая лужа', 'bad');
    },
    acid_out(ev) { const out = new Set(ev.cells.map(cellOf)); show.acid = show.acid.filter((c) => !out.has(cellOf(c))); },
    async splash(ev) {
      const cells = ev.cells.filter(sees);
      if (!cells.length && !sees(ev.from)) return;
      log('Стеллаж разбит, колбы разлетелись');
      cells.forEach((c) => effect(Fx.lob({ ...ev.from }, c, ['#7fe04a', '#dff2ff'], { life: ms(170), size: 0.3, high: 0.5 })));
      await pause(160);
      sound('burst', 0.8);
      effect(Fx.flash(cells, '#7fe04a'));
      cells.forEach((c) => effect(Fx.burst(c, ['#7fe04a', '#dff2ff', '#b4f060'], 7, 0.7)));
      shake(4);
    },

    loot(ev) {
      if (ev.item === 'gold') {
        show.hero.gold += ev.count;
        const from = ev.x === undefined ? show.hero : { x: ev.x, y: ev.y };
        if (!same(from, show.hero)) effect(Fx.coins({ ...from }, { x: show.hero.x, y: show.hero.y }, ev.count));
        say(show.hero, '+' + ev.count, '#ffe49a', 0.44);
        log('Золото: +' + ev.count, 'good');
        sound('gold');
        wealth(true);
        return;
      }
      show.hero.potions += ev.count;
      say(show.hero, '+' + ev.count + ' зелье', '#7fe0d0', 0.4);
      log('Добыча: ' + (ev.count > 1 ? ev.count + ' зелья' : 'зелье'), 'good');
      sound('item');
      Platform.buzz('good');
    },
    open(ev) { sound('chest'); alter(ev, 'chest_open'); effect(Fx.burst(ev, ['#f0cd6a', '#c79a45'], 10, 0.7)); },
    search(ev) {
      const o = show.map.objects.find((q) => same(q, ev) && q.blocks);
      if (o) o.searched = true;
      effect(Fx.burst(ev, ['#b9a98e', '#7d6a55'], 9, 0.6));
      sound('item', 0.6);
      log('Вы обыскали: ' + OBJECTS[ev.what || o.type].name.toLowerCase());
    },
    async secret(ev) {
      rebuild(run.map);
      effect(Fx.burst(ev.lever, ['#c9c4c9', '#8a5a30'], 8, 0.6));
      Platform.buzz('good');
      shake(7);
      sound('secret');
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
      sound('secret');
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
      sound('item');
      Platform.buzz('good');
      await pause(200);
    },
    async upgrade(ev) {
      show.hero.gear[ev.slot] = ev.item;
      const { name } = Items.describe(ev.item, run.hero);
      effect(Fx.ring(show.hero, 1.2, '#ffd27a'));
      say(show.hero, name, TIER_COLORS[ev.item.tier], 0.36);
      log('Усилено: ' + name, 'good');
      sound('item');
      Platform.buzz('good');
      await pause(200);
    },
    async feat(ev) {
      show.hero.feats = [...show.hero.feats, ev.id];
      effect(Fx.ring(show.hero, 1.6, '#ffd27a', 800));
      say(show.hero, Items.FEATS[ev.id].name, '#ffd27a', 0.38);
      log('Новая черта: ' + Items.FEATS[ev.id].name, 'good');
      sound('feat');
      Platform.buzz('good');
      await pause(250);
    },
    opening(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.open = true;
      if (!noticed(ev.who)) return;
      const now = b.type === 'raider' && run.enemies.find((e) => e.id === b.id);
      const tired = !!now && !!now.winded; // после удара отдыхает два хода, после промаха прыжком — один
      if (tired) b.winded = true;
      say(b, tired ? 'догоняйте!' : 'бейте!', '#8ff08a', 0.42);
      log(nameOf(ev.who) + (tired ? ': переводит дух, догоняйте' : ': не успевает закрыться, бейте'), 'good');
    },
    smoke(ev) {
      const known = new Set(show.smoke.map(cellOf));
      show.smoke = [...show.smoke, ...ev.cells.filter((c) => !known.has(cellOf(c)))];
      const cells = ev.cells.filter(sees);
      cells.forEach((c) => effect(Fx.burst(c, ['#aaa6b0', '#5d5964'], 6, 0.6)));
      if (cells.length) log('Всё затянуло дымом');
    },
    smoke_out(ev) { const out = new Set(ev.cells.map(cellOf)); show.smoke = show.smoke.filter((c) => !out.has(cellOf(c))); },
    /* Вещь применена; что из этого вышло, скажут следующие события. */
    async use(ev) {
      const id = ev.item && ev.item.id ? ev.item.id : ev.item || show.hero.gear[ev.slot].id;
      const { hero } = show;
      const { name, use } = Items.ITEMS[id];
      const now = usesOf(run.hero).find((u) => u.slot === ev.slot);
      const mode = use === 'toggle' && now ? modeName(now) : '';
      say(hero, mode || name, '#8fe6d8', 0.36);
      log(name + (mode ? ': ' + mode.toLowerCase() : ''), 'good');
      Platform.buzz('hit');
      const at = ev.x === undefined ? null : { x: ev.x, y: ev.y };
      thrown = id === 'throwshield';
      if (!thrown) sound(use === 'toggle' ? 'item' : 'magic');
      special.used(id, at);
      if (id === 'pusher' && at) { effect(Fx.trail({ x: hero.x, y: hero.y }, at, '#8fe6d8', 300)); return pause(120); }
      if (id === 'sporeshell') effect(Fx.burst(hero, ['#9bdc4a', '#d8ccb0', '#5f958f'], 30, 1.8, 800));
      else if (id === 'terrorskull') effect(Fx.ring(hero, 5, '#c2a0ff', 900));
      else if (id === 'bloodpact') effect(Fx.burst(hero, ['#b3261e', '#ff5a46'], 16, 0.9));
      if (!at) { effect(Fx.ring(hero, 1.1, '#8fe6d8', 500)); await pause(150); }
    },
    mark(ev) {
      show.hero.mark = ev.who;
      if (noticed(ev.who)) { say(being(ev.who), 'помечен', '#ffd27a', 0.38); log(nameOf(ev.who) + ': цель вендетты ' + (run.camp ? 'до конца волны' : 'на этом этаже'), 'good'); }
    },
    wound(ev) {
      if (ev.who === 'hero') {
        Object.assign(show.hero, { woundLeft: ev.turns });
        say(show.hero, poisoned ? 'яд' : 'рана', poisoned ? '#b4f060' : '#ff8a70', 0.36);
        log((poisoned ? 'Яд жжёт, ходов: ' : 'Рана кровоточит, ходов: ') + ev.turns, 'bad');
        return tags();
      }
      const b = being(ev.who); if (b) b.woundLeft = ev.turns; if (noticed(ev.who)) say(b, 'рана', '#ff8a70', 0.36); },
    fear(ev) {
      const b = being(ev.who);
      if (!b) return;
      Object.assign(b, { fear: ev.turns, telegraph: null });
      if (noticed(ev.who)) { say(b, 'ужас!', '#c2a0ff', 0.42); log(nameOf(ev.who) + ': бежит в ужасе', 'good'); }
    },
    flee(ev) { if (noticed(ev.who)) { say(being(ev.who), 'на помощь!', '#ffd27a', 0.38); log(nameOf(ev.who) + ': бежит за подмогой', 'bad'); } },
    free_step() { show.hero.freeStep = true; },
    sweep(ev) { show.hero.sweep = { step: ev.step }; },
    offer_choice() {}, // карточка откроется, когда показ хода закончится

    async shift(ev) {
      const o = show.map.objects.find((q) => same(q, ev.from) && q.type === ev.what);
      if (!o) return;
      Object.assign(o, ev.to);
      if (sees(ev.from) || sees(ev.to)) sound('push');
      await (ev.how === 'toss' ? vault(o, { ...ev, how: 'toss' }) : slide(o, ev.from, ev.to, 170));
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
      sound('level');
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
      sound('collide');
      const into = ev.into === 'enemy' ? 'во врага' : ev.into === 'wall' ? 'в стену' : 'в преграду';
      log(ev.who === 'hero' ? 'Вы врезались ' + into : nameOf(ev.who) + ': удар ' + into, ev.who === 'hero' ? 'bad' : 'good');
      await move;
    },
    stagger(ev) {
      const b = being(ev.who);
      if (!b) return;
      b.staggered = true;
      const told = fumbled === ev.who;
      fumbled = null;
      if (ev.who === 'hero') tags();
      if (told || !noticed(ev.who)) return;
      log(ev.who === 'hero' ? 'Вы сбиты с толку: следующая атака с помехой' : nameOf(ev.who) + ': следующая атака с помехой', ev.who === 'hero' ? 'bad' : 'good');
    },
    door(ev) {
      if (ev.who === 'hero' || sees(ev)) sound(ev.how === 'open' ? 'door' : 'door_break');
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
      else if (ev.what === 'web_cocoon') show.map.objects = show.map.objects.filter((o) => !(same(o, ev) && o.type === 'web_cocoon'));
      else alter(ev, ev.what === 'column' ? 'column_broken' : ev.what === 'flask_shelf' ? 'broken_flasks' : 'rubble');
      look();
      relight();
      if (!sees(ev)) return;
      sound(Sound.BREAK[ev.what] || 'break_wood');
      effect(Fx.burst(ev, ev.what === 'column' ? ['#847c79', '#aaa29d'] : ev.what === 'web_cocoon' ? ['#f0ecff', '#a9a4b2'] : ['#8a5a30', '#6a4322'], 16, 1));
      if (ev.what === 'column') { shake(6); log('Колонна рухнула с грохотом'); }
      if (ev.what === 'web_cocoon') log('Кокон лопнул');
      if (ev.what === 'burrow') log('Нора завалена', 'good');
      if (ev.what === 'oil_barrel') log('Бочка разбита');
    },
    async fire(ev) {
      if (finale.blazed(ev.cells)) return; // уже вспыхнуло
      show.fires = [...show.fires, ...ev.cells];
      const oily = new Set(ev.cells.map(cellOf));
      show.map.objects = show.map.objects.filter((o) => !(o.type === 'oil_puddle' && oily.has(cellOf(o))));
      relight();
      if (!ev.cells.some(sees)) return;
      effect(Fx.flash(ev.cells.filter(sees), '#ffb53d', 260));
      log('Вспыхнул огонь');
      sound('fire');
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
      if (ev.level <= 8 && H0.featLevels.includes(ev.level)) news.push('новая черта');
      if (ev.level > 8) {
        const at = (level) => Combat.heroStats({ ...run, hero: { ...run.hero, level } });
        news.length = 0;
        news.push(...CampView.levelNews(at(ev.level - 1), at(ev.level), Texts.CAMP.levels[ev.level], run.choices.some((c) => c.kind === 'feat')));
      }
      banner('Уровень ' + ev.level, ['больше здоровья', ...news].join(', '));
      log('Уровень ' + ev.level + ': ' + ['больше здоровья', ...news].join(', '), 'good');
      effect(Fx.ring(show.hero, 1.6, '#ffd27a', 800));
      Platform.buzz('good');
      sound('level');
      hud();
      await pause(400);
    },
    async rest(ev) {
      if (ev.type === 'short') return log('Привал на лестнице');
      const fire = show.map.objects.find((o) => o.type === 'campfire' && dist(o, show.hero) === 1);
      $('fade').classList.add('on');
      sound('fire', 0.6);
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
      sound('feat');
      Platform.buzz('good');
      tags();
    },
    async story(ev) {
      if (ev.id !== 'secret_boss') return;
      told = await new Promise((done) => firstTime('medicine', done)); // бой уже сохранён: перезагрузка его не отменит
      show.map.dragon.type = 'dragon';
      show.story = run.story;
      say(show.map.dragon, 'здоров!', '#ff9cc8', 0.5);
      effect(Fx.burst(show.map.dragon, ['#f58fb6', '#fff0f6'], 20, 1.2, 800));
      log('Дракошка выздоровел!', 'good');
      sound('level');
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
      if (ev.id === 'stuck') {
        const b = being(ev.who);
        if (!b) return;
        b.mired = true;
        const { snared } = b;
        if (noticed(ev.who)) say(b, snared ? 'капкан держит' : ev.who === 'hero' ? 'увязли!' : 'вязнет', '#d8b860', 0.4);
        if (ev.who !== 'hero') return;
        tags();
        log(snared ? Texts.MESSAGES.snared : Texts.MESSAGES.stuck, 'bad');
        return pause(120);
      }
      if (/^mimic_/.test(ev.id)) {
        const b = being(ev.who);
        if (b && ev.id === 'mimic_shut') b.shut = true;
        if (b && ev.id === 'mimic_spores') b.spores = ev.turns;
        if (ev.id === 'mimic_fear') show.hero.scared = ev.turns;
        tags();
        if (!noticed(ev.who)) return;
        say(b, { mimic_shut: 'захлопнулся', mimic_spores: 'споры', mimic_fear: 'ужас!' }[ev.id], '#ffd27a', 0.4);
        if (ev.id === 'mimic_fear') effect(Fx.ring({ x: b.x, y: b.y }, 3, '#c2a0ff', 700));
        if (ev.id === 'mimic_spores') effect(Fx.burst({ x: b.x, y: b.y }, ['#9bdc4a', '#d8ccb0', '#5f958f'], 24, 1.4, 700));
        return log(Texts.MESSAGES[ev.id], 'bad');
      }
      if (special.message(ev)) return ev.id === 'oath_broken' ? pause(120) : undefined;
      if (ev.id === 'arrow_wasted') {
        const text = show.hero.kind === 'bow' ? Texts.MESSAGES.arrow_wasted : 'Обычный предмет, удар впустую'; // копьём
        hint(text);
        return log(text);
      }
      if (ev.id === 'dodged') { say(show.hero, 'увернулись', '#8fe6d8', 0.4); return log('Кольцо ловкача: вы увернулись, осталось ' + ev.left, 'good'); }
      if (ev.id === 'caught') { say(show.hero, 'поймали −' + ev.amount, '#8fe6d8', 0.38); return log('Перчатки ловца погасили урон: ' + ev.amount, 'good'); }
      if (ev.id === 'beheaded') { if (noticed(ev.who)) say(being(ev.who), 'последний довод', '#ffd54a', 0.42); return; }
      if (ev.id === 'stumble') { say(show.hero, 'шаг пропал', '#e08cff', 0.4); log('Панцирь черепахи: шаг пропал', 'bad'); return pause(120); }
      if (ev.id === 'cloud_out') return log(ev.what === 'spores' ? 'Споры осели' : 'Дым рассеялся, вас снова видно');
      if (ev.id === 'resisted') { say(show.hero, 'защита', '#9fe07a', 0.38); return log('Амулет снял весь урон', 'good'); }
      if (ev.id === 'shove_blocked' && ev.what) return log(OBJECTS[ev.what].name + ': дальше не сдвинуть');
      if (ev.id === 'deal_expired' && being(ev.who) && being(ev.who).type === 'anselm') { being(ev.who).mode = 'chase'; return log(Texts.MESSAGES.plea_expired, 'bad'); }
      if (Texts.MESSAGES[ev.id]) log(Texts.MESSAGES[ev.id], ev.id === 'boss_dead' || ev.id === 'surge' ? 'good' : '');
      if (ev.id === 'chest_empty' || ev.id === 'nothing_found') say(show.hero, 'пусто', '#c9bfc4', 0.36);
      if (ev.id === 'steel') { say(show.hero, 'Несгибаемый', '#ffd27a', 0.38); effect(Fx.ring(show.hero, 1, '#ffd27a', 500)); }
      if (ev.id === 'tea_step') { say(show.hero, 'лишний шаг', '#8ff0b0', 0.38); effect(Fx.ring(show.hero, 0.9, '#8ff0b0', 450)); }
      if (ev.id === 'surge') effect(Fx.ring(show.hero, 1.2, '#8fd0ff', 700));
      if ((ev.id === 'immune' || ev.id === 'shove_blocked') && noticed(ev.who)) say(being(ev.who), ev.id === 'immune' ? 'в стене' : 'не сдвинуть', '#c9bfc4', 0.34);
    },

    // ----- места -----
    /* Герой на другой карте: всё, что в событиях дальше, уже там. */
    async place(ev) {
      const id = game;
      awaySaid = '';
      walk = null;
      const carriedOff = ev.how === 'drake';
      if (carriedOff) await liftOff();
      if (id !== game) return;
      sound(carriedOff ? 'swing' : 'stairs');
      if (!await curtain(ev.to)) return;
      stash();
      view.release(artOf(placeOf(show)).filter((name) => !artOf(ev.to).includes(name)));
      if (!await inParts(view.prepare(artOf(ev.to)), id)) return;
      if (!await settleIn(id)) return;
      $('fade').classList.remove('on');
      const { enter } = (Biomes.get(ev.to) || {}).texts || {};
      log(ev.to === 'camp' ? 'Вы вернулись в лагерь' : CampView.placeName(ev.to) + (ev.first && enter ? '. ' + enter : ''));
      if (carriedOff) {
        dust(show.hero, 14);
        effect(Fx.ring({ x: show.hero.x, y: show.hero.y }, 1.4, '#f08bb0', 500));
        sound('collide', 0.6);
        log('Дракошка принёс вас в лагерь', 'good');
      } else if (ev.first && Rules.CAMP.biomes[ev.to]) log(Texts.CAMP.grows + CampView.HERBS[Rules.CAMP.biomes[ev.to].herb].name);
      Platform.buzz('tap');
    },
    away(ev) {
      const news = CampView.awayNews(ev);
      if (!news) return;
      const text = news[0] + (ev.down ? ' Сбитых ' + Texts.CAMP.rise[0].toLowerCase() + Texts.CAMP.rise.slice(1) + '.' : '');
      awaySaid = text + ' ';
      hint(text, 5000);
      log(text, ev.tipped || ev.down ? 'bad' : ev.won ? 'good' : '');
    },
    /* Волки пошли за героем; что было в лагере без него, не стирать. */
    trackers(ev) {
      syncCamp('raid');
      const news = CampView.trackersNews(ev);
      hint(awaySaid + news, 5000);
      log(news, 'bad');
      sound('growl');
      Platform.buzz('hit');
    },
    /* Удар пришёлся во временное здоровье сухарного чая. */
    temp(ev) {
      show.hero.temp = ev.left;
      health();
      say(show.hero, 'запас −' + ev.amount, '#e8c98a', 0.38);
    },

    // ----- лагерь -----
    raid_warn(ev) {
      syncCamp('raid');
      const from = CampView.FROM[ev.side];
      const news = CampView.flankNews(show, ev.squads || []);
      banner('Скоро налёт', Texts.CAMP.warn + ' ' + from);
      log('Налёт ' + from + ', ходов: ' + ev.inTurns + (news ? '; ' + news : ''), 'bad');
      sound('growl');
      Platform.buzz('hit');
    },
    async raid_start(ev) {
      syncCamp('raid');
      banner('Налёт ' + ev.n + ' из ' + CampView.total(), 'Враги ' + CampView.FROM[ev.side]);
      log('Начался налёт ' + CampView.FROM[ev.side], 'bad');
      sound('boss_growl');
      Platform.buzz('hurt');
      await pause(250);
    },
    async raid_end(ev, next) {
      syncCamp('raid');
      const card = next && next.kind === 'wave_result'; // итог волны покажет окно
      if (!card) banner('Налёт отбит', ev.n < CampView.total() ? 'Следующий будет сильнее' : '');
      log('Налёт отбит', 'good');
      if (!card) { sound('level'); Platform.buzz('good'); }
      await pause(300);
    },
    async wave_result(ev, next) {
      if (speed !== 'off') await pause(350);
      sound('level');
      Platform.buzz('good');
      log(Texts.CAMP.wave.title(ev.n) + ': опыт +' + (ev.xp || 0) + ', золото +' + (ev.gold || 0), 'good');
      await waveCard(ev, next);
    },
    ally_move(ev) {
      const a = ally(ev.id);
      if (!a) return;
      Object.assign(a, ev.to);
      if (ev.to.x !== ev.from.x) a.left = ev.to.x < ev.from.x;
      look();
      moved.add(a);
      flying.push(slide(a, ev.from, ev.to, STEP_MS, true));
    },
    ally_attack(ev) {
      const a = ally(ev.id);
      const b = being(ev.target);
      if (!a || !b) return;
      if (b.x !== a.x) a.left = b.x < a.x;
      strikePose(a);
      flying.push(lunge(a, b));
      sound('swing', loudness(a));
    },
    async ally_hurt(ev) {
      const a = ally(ev.id);
      if (!a) return;
      blowAtAlly(true);
      a.hp = ev.hp;
      flash(a, '#ff3a28');
      say(a, '−' + ev.amount, '#ff9c88', 0.46, true);
      sound('hit', 0.6 * loudness(a));
      log(Camp.NAMES[ev.id] + ': −' + ev.amount + ' здоровья', 'bad');
      await pause(70);
    },
    async ally_down(ev) {
      lost('guards');
      campBar();
      await allies.falls(ev);
    },
    ally_up(ev) { allies.rises(ev); },
    ally_post(ev) {
      const a = ally(ev.id);
      if (a) a.post = { x: ev.x, y: ev.y };
      effect(Fx.ring({ x: ev.x, y: ev.y }, 0.9, '#5f95ea', 600), true);
      sound('push', 0.6);
      log(Camp.NAMES[ev.id] + ' идёт на новый пост');
    },
    async drake_fire(ev) {
      const a = ally('drake');
      if (a) await touchDown(a);
      if (a) { if (ev.to.x !== a.x) a.left = ev.to.x < a.x; a.act = 'dragon_fire'; setTimeout(() => { delete a.act; view.dirty = true; }, ms(420)); }
      effect(Fx.lob({ ...ev.from }, { ...ev.to }, ['#ff9a3d', '#fff0a8'], { life: ms(170), size: 0.45, high: 0.2 }));
      await pause(150);
      sound('fire', loudness(ev.to));
      effect(Fx.burst({ ...ev.to }, ['#ffb53d', '#e0561c', '#fff0a8'], 14, 0.9));
    },
    herb(ev) {
      const { bushes, herbs } = show.camp;
      const { name, color } = CampView.HERBS[ev.herb];
      const bush = bushes.find((b) => b.id === ev.bush);
      if (bush) bush.picked = true;
      herbs[ev.herb] = (herbs[ev.herb] || 0) + 1;
      say(show.hero, '+1 ' + name, color, 0.42);
      effect(Fx.burst({ x: ev.x, y: ev.y }, [color, '#ffffff', '#1f6b45'], 14, 0.8));
      sound('item');
      Platform.buzz('good');
      log(Texts.CAMP.herb(name), 'good');
      campBar();
    },
    async brew() {
      syncCamp('pot', 'herbs');
      effect(Fx.burst({ x: show.camp.pot.x, y: show.camp.pot.y }, ['#5fdc92', '#b4ffcf'], 12, 0.7));
      sound('slime', 0.7);
      log('Чай варится, ходов: ' + (show.camp.pot.brewing ? show.camp.pot.brewing.left : 0));
      await pause(150);
    },
    async brew_ready(ev) {
      Object.assign(show.camp.pot, { brewing: null, ready: ev.tea });
      syncCamp('aid');
      if (!atCamp()) return log('Чай в лагере готов', 'good');
      effect(Fx.ring({ x: show.camp.pot.x, y: show.camp.pot.y }, 1.6, '#8ff0b0', 900));
      sound('potion');
      log('Чай готов', 'good');
      await pause(120);
    },
    async tea(ev) {
      Object.assign(show.camp, { tea: ev.tea });
      show.camp.pot.ready = null;
      campBar();
      effect(Fx.ring(show.hero, 1.6, '#8ff0b0', 800));
      say(show.hero, 'вкусно!', '#8ff0b0', 0.42);
      sound('potion');
      Platform.buzz('good');
      const { name, about } = CampView.TEAS[ev.tea];
      log(name + ' чай. ' + about, 'good');
      await pause(200);
    },
    async pot_threat(ev) {
      const by = being(ev.by);
      show.camp.pot.threat = { by: ev.by, x: by ? by.x : ev.x, y: by ? by.y : ev.y };
      campBar();
      if (by) flying.push(lunge(by, ev));
      sound('growl');
      say(ev, 'замах!', '#ff8a70', 0.44);
      Platform.buzz('hurt');
      log((by ? nameOf(ev.by) : 'Враг') + ': замахивается на котелок', 'bad');
      await pause(200);
    },
    moss_back() { log('Мох уцелел', 'good'); },
    async pot_tipped(ev) {
      const { pot } = show.camp;
      const by = being(ev.by);
      lost('pot');
      const fall = () => {
        Object.assign(pot, { lives: ev.lives, brewing: null, ready: null, threat: null, tippedAt: show.turn });
        campBar();
        if (by) flying.push(lunge(by, pot));
        effect(Fx.burst({ x: pot.x, y: pot.y }, ['#5fdc92', '#8a8f9f', '#ff9a3d'], 24, 1.4, 700));
        shake(9);
        sound('break_glass');
        Platform.buzz('bad');
        banner('Котелок опрокинут', ev.lives > 0 ? 'Второй раз он не выдержит' : '');
        log(ev.lives > 0 ? 'Котелок опрокинут: чай пропал, на боку трещина' : 'Котелок опрокинут', 'bad');
      };
      if (Fx.pointerAt(view.origin(), pot, canvas.width, canvas.height)) return glance(pot, fall);
      fall();
      await pause(400);
    },
    ally_line(ev) {
      if (ev.line === 'carry' && carried) { carried = false; return; } // уже сказано на подъёме
      const words = (Texts.ALLY_LINES[ev.who] || {})[ev.line];
      speak(ev.who, typeof words === 'function' ? words(CampView.FROM[ev.side]) : words);
    },
      /* Враг греется у жаровни. */
    warm(ev) {
      const b = being(ev.id);
      if (!b) return;
      b.warm = { x: ev.x, y: ev.y }; // значок над греющимся рисует paintCamp
      if (!noticed(ev.id)) return;
      say(b, 'греется', '#ffb53d', 0.36);
      sound('fire', 0.4 * loudness(b));
      log(nameOf(ev.id) + ': греется у жаровни', 'good');
    },
    async drake_call(ev) {
      show.camp.call = { ready: false, phase: 'to', left: ev.left === undefined ? 3 : ev.left };
      const a = ally('drake');
      if (a && !still()) air = atCamp() ? { ...onAir(a, 0), left: !!a.left, crouch: performance.now() } : onAir(gateway(), 0.9);
      speak('drake', Texts.CAMP.drake.fly);
      sound('magic');
      log('Дракошка летит к вам', 'good');
      await pause(150);
    },
    async drake_carry(ev) {
      const { hero } = show;
      const id = game;
      following = true;
      carried = true;
      if (still()) speak('drake', Texts.ALLY_LINES.drake.carry);
      else await ride(hero, ev);
      if (id !== game) return; // забег сменился
      Object.assign(hero, ev.to);
      if (air) home = { ...ev.to };
      if (run.camp.call) syncCamp('call');
      look();
      dust(ev.to, 14);
      effect(Fx.ring({ ...ev.to }, 1.4, '#f08bb0', 500));
      sound('collide', 0.6);
      Platform.buzz('good');
      log('Дракошка принёс вас в лагерь', 'good');
    },
    drake_back(ev) {
      const a = ally('drake');
      if (a && ev.to) Object.assign(a, ev.to);
      if (run.camp.call) syncCamp('call');
      look();
      log('Дракошка снова у котелка', 'good');
    },
  };

  // ---------- лагерь: союзники и котелок ----------

  const allied = Camp.ours;
  const ally = (id) => (show && show.camp ? show.camp.allies.find((a) => a.id === id) : undefined);
  const allyAt = (c) => (atCamp() ? show.camp.allies.find((a) => same(a, c) && !(a.type === 'drake' && show.camp.call && show.camp.call.phase)) : undefined); // в полёте клетка дракошки свободна
  const potAt = (c) => atCamp() && same(show.camp.pot, c);
  const heroSees = (p) => inside(p.x, p.y) && own[cellOf(p)] === 1;
  let carried = false;     // «Держись крепче!» уже прозвучало
  let carrying = false;    // дракошка несёт героя

  /* Полёт дракошки. Место в ход даёт CampView.flight, экран плавно ведёт его туда между ходами и ничего не ждёт.
   * air — где он сейчас: { x, y, lift, vx, vy, vl — скорости, beat — фаза взмаха, left, lean, alpha, crouch | sat — с какого мига присел перед взлётом | сел }. */
  let air = null;
  let home = null;         // где опустил героя: оттуда летит на пост
  const GRIP = 0.7;        // лапы над ногами героя, клеток
  const CROUCH_MS = 170;
  const still = () => speed === 'off' || calm.matches;
  const onAir = (p, lift) => ({ x: p.x, y: p.y, lift, vx: 0, vy: 0, vl: 0, beat: 0, left: false, lean: 0, alpha: 1, crouch: 0, sat: 0 });
  const dust = (p, n) => { if (heroSees(p)) effect(Fx.burst({ x: p.x, y: p.y + 0.35 }, ['#b7a08c', '#8d7a66', '#d8c8b0'], n, 0.8, 420)); };
  /* Над биомом виден только прилёт: от выхода к герою. */
  const gateway = () => exitsNow()[0] || show.map.start;
  const course = () => (!show || !show.camp ? null : atCamp() ? CampView.flight(show.camp, show.hero, home)
    : show.camp.call && show.camp.call.phase === 'to' ? CampView.flight(show.camp, show.hero, null, gateway()) : null);
  /* Что рисовать; null — сидит на месте как обычный союзник. */
  function flyer() {
    const at = air || course();
    if (!at) return null;
    if (still() || !air) return { x: at.x, y: at.y, lift: at.lift, frame: 2, left: at.left };
    const low = air.crouch || air.sat;
    if (low) return { x: air.x, y: air.y, lift: 0, left: air.left, pose: 'dragon', squash: Math.sin(Math.min(1, (performance.now() - low) / (CROUCH_MS * SPEEDS[speed][1])) * Math.PI) };
    const { frame: wing, bob } = CampView.wings(air.beat);
    return { ...air, lift: Math.max(0, air.lift + bob * Math.min(1, air.lift * 2)), frame: wing };
  }
  /* Над врагами и героем полупрозрачен, над котелком — чуть. */
  function clearness() {
    const over = (p) => Math.abs(p.x - air.x) < 1.2 && Math.abs(p.y - (air.y - air.lift - 0.3)) < 1.2;
    if (over(show.hero) || show.enemies.some((e) => spotted(e) && over(e))) return 0.5;
    return atCamp() && over(show.camp.pot) ? 0.75 : 1;
  }
  /* Один шаг полёта; true — на экране что-то изменилось. dt в секундах. */
  function soar(now, dt) {
    if (!show.camp) { air = home = null; return false; }
    const goal = course();
    if (!goal && !atCamp()) { air = home = null; return false; }
    const a = ally('drake');
    if (!a || (!goal && !air)) return false;
    if (air && (carrying || air.dive)) { air.beat += dt / 0.36; return true; } // место задаёт показ подъёма или посадки
    if (still()) {
      const was = air;
      air = goal ? { ...onAir(goal, goal.lift), left: (show.camp.call.phase === 'to' ? show.hero.x : a.x) < goal.x } : null;
      if (!goal) home = null;
      return !was !== !air || (!!air && (was.x !== air.x || was.y !== air.y));
    }
    if (!air) air = onAir(goal, goal.lift); // продолжили сохранённый забег посреди полёта
    const k = SPEEDS[speed][1];
    air.beat += dt / (k * (air.vl > 0.6 ? 0.36 : 0.52));
    if (air.crouch) {
      if (now - air.crouch < CROUCH_MS * k) return true;
      Object.assign(air, { crouch: 0, vl: 5, beat: 0.25 });
      dust(air, 12);
      return true;
    }
    if (air.sat) {
      if (now - air.sat >= CROUCH_MS * k) air = home = null;
      return true;
    }
    const to = goal || { x: a.x, y: a.y, lift: 0 };
    const far = Math.hypot(to.x - air.x, to.y - air.y);
    const high = !goal ? Math.min(0.9, Math.max(0, far - 0.4)) : to.lift + Math.min(0.7, far * 0.14); // по дуге: чем дальше, тем выше; садится полого, не поверх героя
    [air.x, air.vx] = CampView.glide(air.x, air.vx, to.x, 0.32 * k, dt);
    [air.y, air.vy] = CampView.glide(air.y, air.vy, to.y, 0.32 * k, dt);
    [air.lift, air.vl] = CampView.glide(air.lift, air.vl, high, 0.2 * k, dt);
    const ahead = Math.abs(air.vx) > 0.5 ? air.vx : (show.camp.call && show.camp.call.phase === 'to' ? show.hero.x : a.x) - air.x;
    if (Math.abs(ahead) > 0.3) air.left = ahead < 0;
    air.lean += (Math.max(-0.16, Math.min(0.24, Math.abs(air.vx) * 0.035 - air.vl * 0.05)) - air.lean) * Math.min(1, dt * 10);
    air.alpha += (clearness() - air.alpha) * Math.min(1, dt * 8);
    if (!goal && far < 0.08 && air.lift < 0.06) {
      Object.assign(air, { x: a.x, y: a.y, lift: 0, sat: now });
      a.left = air.left;
      dust(a, 10);
    }
    return true;
  }
  /* Пора дышать огнём, а он ещё снижается: садится сразу. */
  async function touchDown(a) {
    if (!air) return;
    const id = game;
    const start = air;
    if (!start.sat && !still()) {
      start.dive = true;
      const { x, y, lift } = start;
      await tween(130, (t) => Object.assign(start, { x: x + (a.x - x) * t, y: y + (a.y - y) * t, lift: lift * (1 - t * t), lean: 0, alpha: 1 }));
      if (id !== game) return;
      dust(a, 10);
    }
    air = home = null;
  }
  const airborne = () => !!air && Math.abs(air.x + 0.5 - view.x) < canvas.width / view.cell / 2 + 2 && Math.abs(air.y - view.y) < canvas.height / view.cell / 2 + 3;
  /* Подлетел, подхватил, отнёс, опустил. */
  async function ride(hero, { from, to }) {
    if (!air || air.crouch || air.sat) air = onAir(course() || from, 0.9);
    const id = game;
    const start = { ...air };
    const smooth = (t) => t * t * (3 - 2 * t);
    const path = Math.hypot(to.x - from.x, to.y - from.y);
    const left = to.x === from.x ? start.left : to.x < from.x;
    const hang = () => Object.assign(air, { x: hero.x + (hero.dx || 0), y: hero.y + (hero.dy || 0), lift: (hero.lift || 0) + GRIP });
    carrying = true;
    if (Math.abs(from.x - start.x) > 0.3) air.left = from.x < start.x;
    air.alpha = 1;
    try {
      sound('swing', 0.6);
      await tween(300, (t) => { // подлёт сверху
        const k = smooth(t);
        Object.assign(air, { x: start.x + (from.x - start.x) * k, y: start.y + (from.y - start.y) * k, lift: start.lift + (GRIP - start.lift) * k + Math.sin(t * Math.PI) * 0.25, lean: Math.sin(t * Math.PI) * 0.2 });
      });
      if (id !== game) return; // забег сменился
      speak('drake', Texts.ALLY_LINES.drake.carry);
      hero.held = true;
      air.left = left;
      turnHero(from, to);
      await tween(110, (t) => { hero.lift = -0.05 * Math.sin(t * Math.PI); hang(); air.lean = 0; });
      if (id !== game) return;
      dust(from, 12);
      sound('swing');
      await tween(740, (t) => {
        const k = smooth(t);
        const up = Math.min(1, t / 0.3);
        const down = Math.min(1, (1 - t) / 0.32);
        Object.assign(hero, { dx: (to.x - from.x) * k, dy: (to.y - from.y) * k, lift: smooth(Math.min(up, down)) * (0.7 + Math.min(0.5, path * 0.05)), sway: Math.sin(t * Math.PI * 4) * 0.16 * Math.min(up, down) });
        hang();
        air.lean = Math.sin(t * Math.PI) * (to.x === from.x ? 0.05 : 0.2);
      });
    } finally {
      carrying = false;
      for (const key of ['dx', 'dy', 'lift', 'sway', 'held']) delete hero[key];
    }
    if (id === game) Object.assign(air, { vx: 0, vy: 0, vl: 2.5 });
  }
  /* Подхватил и унёс: дальше плашка и лагерь. */
  async function liftOff() {
    carried = true;
    if (still()) return;
    const { hero } = show;
    if (!air || air.crouch || air.sat) air = onAir(course() || hero, 0.9);
    const start = { ...air };
    carrying = true;
    speak('drake', Texts.ALLY_LINES.drake.carry);
    try {
      sound('swing', 0.6);
      await tween(300, (t) => Object.assign(air, { x: start.x + (hero.x - start.x) * t, y: start.y + (hero.y - start.y) * t, lift: start.lift + (GRIP - start.lift) * t }));
      hero.held = true;
      await tween(420, (t) => { hero.lift = 1.6 * t * t; Object.assign(air, { x: hero.x, y: hero.y, lift: hero.lift + GRIP }); });
    } finally {
      carrying = false;
      for (const key of ['lift', 'held']) delete hero[key];
    }
  }
  /* Части лагеря, которые событие не описывает целиком, берём из забега. */
  function syncCamp(...keys) {
    const fresh = Camp.clone(run.camp);
    for (const key of keys) show.camp[key] = fresh[key];
    campBar();
  }
  const loudness = (p) => (heroSees(p) || dist(p, show.hero) < 8 ? 1 : 0.4); // бой в лагере слышен и с луга, но тише
  function speak(id, words) {
    const a = ally(id);
    if (!a || !words || (!atCamp() && !(id === 'drake' && air))) return; // из лагеря в биом не докричаться
    const up = id === 'drake' && air; // говорит оттуда, где летит
    const talk = {};
    effect({ ...Fx.speech(up ? { get x() { return up.x; }, get y() { return up.y - up.lift - 0.5; } } : a, words, id === 'drake' ? '#f08bb0' : '#5f95ea', 0, 2400, (...a) => speechSpot(talk, ...a)), talk }, true);
    log(Camp.NAMES[id] + ': «' + words + '»');
  }
  function strikePose(a) {
    if (a.type === 'drake') return;
    a.act = allies.pose(a);
    setTimeout(() => { delete a.act; view.dirty = true; }, Math.max(80, ms(260)));
  }
  /* Удар врага по союзнику: без кубиков, чтобы дальний бой не держал ход героя. */
  function blowAtAlly(hit) {
    const a = swing;
    swing = null;
    if (!a) return;
    const b = being(a.who);
    if (!b) return;
    if (a.style === 'shoot') {
      effect(Fx.arrow({ ...a.from }, hit ? { ...a.to } : { x: a.to.x + 0.5, y: a.to.y + 0.4 }, ms(140)));
      return sound('arrow_shot', loudness(b));
    }
    if (hit) effect(Fx.slash({ ...a.from }, { ...a.to }, '#ff8a70'));
    flying.push(lunge(b, a.to));
  }
  async function allyRoll(ev) {
    if (ev.purpose !== 'attack' || ev.outcome !== 'miss') return;
    blowAtAlly(false);
    const b = being(ev.targetId);
    if (b && noticed(ev.targetId)) say(b, 'мимо', '#c9bfc4', 0.34, true);
    await pause(60);
  }
  function campBeings() {
    const { camp } = show;
    if (!atCamp()) return [];
    return [{ x: camp.pot.x, y: camp.pot.y, name: CampView.potView(camp.pot, show.turn), type: CampView.potView(camp.pot, show.turn), always: true, ...(finale.sign() ? { art: finale.cold(CampView.potView(camp.pot, show.turn)) } : {}) },
      ...camp.allies.filter((a) => !a.lost && (a.type !== 'drake' || !flyer())).map((a) => {
        const drake = a.type === 'drake';
        const flip = drake ? !!a.left !== (a.act === 'dragon_fire') : a.left === false; // с огнём он нарисован влево
        return { ...a, always: true, look: a.act || (drake ? 'dragon' : allies.look(a)), flip, ...(drake ? {} : allies.lie(a)) };
      })];
  }

  let awaySaid = '';                 // «Пока тебя не было…» этого возвращения
  let wave = CampView.freshMarks();  // отметки волны, как их видит игрок
  let earned = wave;                 // они же после хода, который ещё показывается
  function lost(id) {
    wave = { ...wave, [id]: false };
    if (show.camp.round) show.camp.round = { ...show.camp.round, [id]: false };
  }
  /* Окно итога волны: отметки, награда и одна кнопка. Показ хода ждёт нажатия: за ним идут новый уровень и черта. */
  function waveCard(ev, help) {
    const T = Texts.CAMP.wave;
    const at = performance.now();
    return new Promise((done) => {
      const next = el('button', { type: 'button', className: 'primary', textContent: T.next, onclick: () => {
        if (performance.now() - at < 350 && speed !== 'off') return; // случайное касание в момент появления
        closeChoice();
        done();
      } });
      const list = (ev.marks || []).map(({ id, ok }) => el('li', { className: ok ? 'ok' : '' }, el('span', { textContent: CampView.MARKS[id] || id }), el('b', { textContent: ok ? T.yes : T.no })));
      const prize = (name, n) => el('div', {}, el('dt', { textContent: name }), el('dd', { textContent: '+' + (n || 0) }));
      $('choice').replaceChildren(el('div', { className: 'wave' }, el('header', {}, el('h2', { textContent: T.title(ev.n) })),
        el('div', { className: 'options' }, el('ul', {}, ...list), el('dl', {}, prize(T.xp, ev.xp), prize(T.gold, ev.gold)), ...allies.aid(help)), el('footer', {}, next)));
      $('choice').hidden = false;
      $('app').inert = true;
      $('choice').focus({ preventScroll: true });
    });
  }

  const chip = (cls) => { const small = el('small'); const big = el('b'); const pic = el('i'); return { box: el('span', { className: 'chip ' + cls }, pic, big, small), pic, big, small }; };
  const chips = { raid: chip('raid'), pot: chip('pot'), herbs: chip('herbs'), tea: chip('tea') };
  const bar = el('button', { id: 'camp', type: 'button', hidden: true, onclick: () => { bar.blur(); if (!busy && run && run.camp && !run.over) potCard(); } }, ...Object.values(chips).map((c) => c.box));
  bar.setAttribute('aria-label', 'Состояние лагеря');
  $('stats').after(bar);
  /* Эффекты локаций: предметы, отметки, пути и строка фазы — src/zone-view.js. */
  const zoneFx = ZoneView.create({
    get show() { return show; }, get run() { return run; }, get busy() { return busy; }, get aiming() { return aiming; }, get time() { return paintTime; },
    being, noticed, sees, seen: sees, near: (c) => near(c), foeAt, nameOf, effect, say, log, hint, shake, sound, tween, pause, slide, ms, save,
    known: (c) => inside(c.x, c.y) && explored[cellOf(c)] === 1, fly: (move) => { flying.push(move); },
    drawn: (name) => drawn(name), arrow: () => icon(ARROW), sprite: (name) => view.sprite(name),
    perform: (a) => perform(a), goTo: (c, last) => goTo(c, last), setAiming: (a) => setAiming(a), lull: () => lull(),
  });
  /* Новобранец в ведре и Мимик-попутчик — src/camp-foes-view.js. */
  const foesView = CampFoesView.create({
    get show() { return show; }, get run() { return run; }, get time() { return paintTime; },
    being, noticed, sees, near: (c) => near(c), nameOf, effect, say, log, hint, shake, sound, tween, pause, save, placeOf, look, relight: () => { relight(true); view.updateLights(); look(); },
    known: (c) => inside(c.x, c.y) && explored[cellOf(c)] === 1, remembered: known, memory: (e) => (noted.has(e.id) ? { x: noted.get(e.id) % W, y: Math.floor(noted.get(e.id) / W) } : null), teach: (what) => zoneFx.teach(what),
    perform: (a) => perform(a), goTo: (c, last) => goTo(c, last), setAiming: (a) => setAiming(a),
  });
  Object.assign(SHOW, foesView.shows);
  /* Марта, Осип и гряда — src/camp-allies-view.js. */
  const allies = AlliesView.create({
    get show() { return show; }, get run() { return run; }, get aiming() { return aiming; }, get time() { return paintTime; },
    ally, atCamp, strike: strikePose, el, stage, seat: (node, about) => seat(node, about), drawn: (name) => drawn(name), tween, quick: () => hurry || speed !== 'normal', edge: (box, p) => edgeAt(box, p), fly: (move) => { flying.push(move); }, effect, say, log, banner, sound, shake, pause, ms, look, bare: (cells) => bare(cells), glance, lookFrom, inView: (c) => { const { s, ox, oy } = view.origin(); const [x, y] = [ox + c.x * s, oy + c.y * s]; return x >= 0 && y >= 0 && x + s <= canvas.width && y + s <= canvas.height; },
    follow: () => { following = true; }, loudness, buzz: (kind) => Platform.buzz(kind),
    known: (c) => inside(c.x, c.y) && explored[cellOf(c)] === 1, sprite: (name) => view.sprite(name),
  });
  Object.assign(SHOW, allies.shows);
  const special = ItemsView.create({
    get show() { return show; }, get run() { return run; }, get time() { return paintTime; },
    being, spotted, effect, say, log, banner, sound, pause, look, buzz: (kind) => Platform.buzz(kind),
    known: (c) => inside(c.x, c.y) && explored[cellOf(c)] === 1, sprite: (name) => view.sprite(name),
  });
  Object.assign(SHOW, special.shows);
  /* Финальная волна и бочка — src/camp-final-view.js. */
  const finale = FinalView.create({
    get show() { return show; }, get run() { return run; }, get time() { return paintTime; }, get calm() { return calm.matches; }, stage, el,
    being, ally, noticed, sees, spotted, nameOf, atCamp, effect, say, log, hint, banner, sound, shake, tween, pause, slide, ms, look, glance, drop: (id) => drop(id), turnHero,
    relight: () => relight(), bare: (cells) => bare(cells), goal: () => campBar(), fly: (move) => { flying.push(move); }, heroAct: (pose) => { heroAct = pose; }, buzz: (kind) => Platform.buzz(kind),
    known: (c) => inside(c.x, c.y) && explored[cellOf(c)] === 1, floor: (c) => inside(c.x, c.y) && show.map.tiles[cellOf(c)] === FLOOR,
    inView: (c) => { const { s, ox, oy } = view.origin(); const [x, y] = [ox + c.x * s, oy + c.y * s]; return x >= 0 && y >= 0 && x + s <= canvas.width && y + s <= canvas.height; },
    sprite: (name) => view.sprite(name), has: (name) => !!view.sprites[name], reseat: () => reseat(),
  });
  for (const kind of Object.keys(finale.shows)) if (!SHOW[kind]) SHOW[kind] = finale.shows[kind]; // мох может показать и сама варка
  /* Перед выходом Тёмного — короткая сценка; ход уже сохранён, показ её ждёт. */
  const { final_start: darkComes } = SHOW;
  SHOW.final_start = async (ev) => {
    const id = game;
    await new Promise((next) => firstTime('final_in', next, FinalScenes.castOf(run)));
    if (id === game) await darkComes(ev);
  };
  /* Помощник пришёл: сперва сценка, потом он на карте. Состав — кто уже в лагере, без него. */
  const { ally_come: helpComes } = SHOW;
  let helpWhy = 'light';
  SHOW.wave_help = (ev) => { helpWhy = ev.marks.some((m) => m.id === 'tea' && m.run > 1) ? 'tea' : 'light'; };
  SHOW.ally_come = async (ev) => {
    const id = game;
    await new Promise((next) => firstTime('ally_' + ev.id, next, FinalScenes.helpCast(show, helpWhy, ev.id)));
    if (id === game) await helpComes(ev);
  };
  bar.after(zoneFx.bar);
  for (const kind of Object.keys(zoneFx.shows)) if (SHOW[kind]) throw new Error('Событие ' + kind + ' уже показывает сама игра');
  Object.assign(SHOW, zoneFx.shows);
  /* Леска Удильщика и прыжки Громилы — src/wild-foes-view.js. */
  const wildFoes = WildFoesView.create({
    get show() { return show; }, get run() { return run; }, get busy() { return busy; }, get aiming() { return aiming; }, get time() { return paintTime; },
    being, noticed, sees, seen: sees, near: (c) => near(c), foeAt, effect, say, log, hint, sound, pause, ms, save, perform: (a) => perform(a), teach: (what) => zoneFx.teach(what),
  });
  Object.assign(SHOW, wildFoes.shows);
  const goalBox = el('button', { id: 'goal', type: 'button', hidden: true, onclick: () => { goalBox.blur(); if (goalBox.look) lookFrom(goalBox.look); else if (goalBox.chart) afterWalk(openChart); } }, el('span'), el('small'));
  let goalSign = '';
  bar.after(goalBox); // над полем, а не на нём: ни касаний, ни врагов не заслоняет
  const ARROW = ['....#...', '....##..', '#######.', '########', '#######.', '....##..', '....#...'];
  chips.raid.pic.append(icon(ARROW));
  let barSign = '';
  let chosen = null;    // локация, которую игрок выбрал на карте: туда ведёт стрелка
  let goalNow = null;   // цель, посчитанная последней: её же рисует стрелка у края
  let leaps = [];      // куда можно перепрыгнуть: Combat.jumps
  let exitsKnown = []; // выходы с расстояниями: Combat.exits; spotted — игрок видел устье
  let exitsSign = '';
  let signs = new Set(); // приметы находок, о которых уже сказано
  const NOTICE = 2; // увидел клетку ближе стольких шагов от выхода — увидел устье
  const spottedExit = (q) => { for (let y = q.y - NOTICE; y <= q.y + NOTICE; y++) for (let x = q.x - NOTICE; x <= q.x + NOTICE; x++) if (inside(x, y) && explored[idx(x, y)] && show.map.tiles[idx(x, y)] === FLOOR) return true; return false; };
  /* Выходы с расстояниями: поиск пути, поэтому заново — только когда герой сошёл с места или сорвал куст. */
  function exitList() {
    const sign = [game, show.turn, placeOf(show), cellOf(show.hero), show.camp.seen, show.camp.bushes.filter((b) => b.picked).length].join();
    if (sign !== exitsSign) { exitsSign = sign; exitsKnown = Combat.exits(show).map((q) => ({ ...q, spotted: spottedExit(q) })); }
    return exitsKnown;
  }
  /* Примета показалась впервые: сказать словами. */
  function newSigns() {
    const { gap } = show.map;
    const calmNow = !show.camp.raid.active; // в налёт поле не заслоняем: хватит журнала
    if (gap && sees(gap) && !signs.has('gap')) {
      signs.add('gap');
      if (calmNow) hint(Texts.CAMP.steam, 1500);
      log(Texts.CAMP.steam);
    }
    for (const f of Combat.finds(show)) {
      const key = placeOf(show) + f.id;
      if (!f.shown || signs.has(key)) continue;
      signs.add(key);
      if (sees(f)) continue;
      const words = Texts.CAMP.signs[f.sign] + ' ' + CampView.AT[CampView.side8(show.hero, f)];
      if (calmNow) hint(words, 1500);
      log(words);
    }
  }
  /* Верхняя строка лагеря и цель под ней. */
  function campBar() {
    const on = !!show.camp;
    $('app').classList.toggle('camp', on);
    bar.hidden = !on;
    if (!on) { goalBox.hidden = true; barSign = ''; return; }
    const s = CampView.status(show);
    const sign = JSON.stringify(s);
    if (sign !== barSign) {
      barSign = sign;
      for (const [key, c] of Object.entries(chips)) {
        const q = s[key];
        c.box.className = 'chip ' + key + ' ' + q.tone;
        c.small.textContent = q.small || '';
        if (key === 'pot') c.big.replaceChildren(...Array.from({ length: q.max }, (_, i) => el('u', { className: i < q.lives ? 'on' : '' })));
        else if (key === 'herbs') c.big.replaceChildren(...q.list.map(({ id, n }) => el('span', { className: n ? 'on' : '' }, el('img', { src: drawn('item_' + id), alt: '' }), String(n))));
        else c.big.textContent = q.big;
      }
      chips.raid.pic.style.transform = 'rotate(' + s.raid.turn + 'deg)';
      bar.setAttribute('aria-label', `${s.raid.big}${show.camp.raid.active ? '' : ' ходов'}, ${s.raid.small}. Котелок: жизней ${s.pot.lives}, ${s.pot.small}. ${s.herbs.list.map(({ id, n }) => CampView.HERBS[id].name + ': ' + n).join(', ')}. Чай: ${s.tea.big}, ${s.tea.small}`);
    }
    const goal = goalNow = finale.goal() || CampView.goal(show, sees, chosen, exitList());
    const marks = show.camp.raid.active && !show.over ? CampView.strip(show, wave) : []; // пока идёт волна, видно, что ещё в силе
    goalBox.hidden = !goal && !marks.length;
    goalBox.look = (goal && goal.look) || null;
    goalBox.chart = !!(goal && goal.map);
    goalBox.className = ['calm', 'warn', 'alarm'][goal ? goal.level : 0] + (goal && goal.map ? ' map' : '');
    goalBox.style.borderLeftColor = (goal && goal.color) || '';
    const line = JSON.stringify([goal && goal.text, goal && goal.more, marks]);
    if (line === goalSign) return;
    goalSign = line;
    goalBox.firstChild.textContent = goal ? goal.text : '';
    goalBox.lastChild.replaceChildren(...(goal && goal.more ? [goal.more] : []), ...marks.map((m) => el('i', { className: m.ok ? 'ok' : '', textContent: m.name })));
  }
  /* Рисунки в карточках и счётчиках: файл, если он загружен, иначе нарисованный кодом. */
  const urls = new WeakMap(); // перевод рисунка в адрес дорог, а рисунок не меняется
  const artUrls = new Map(); // имя → адрес, который сейчас на экране
  const drawn = (name) => {
    const img = view.sprite(name);
    if (urls.has(img)) { artUrls.set(name, urls.get(img)); return urls.get(img); }
    let url;
    try { url = view.loaded[name] || !img.toDataURL ? 'assets/textures/' + name + '.png' : img.toDataURL(); } catch { url = MapRender.spare(name); }
    if (img) urls.set(img, url);
    artUrls.set(name, url);
    return url;
  };
  function campPictures() {
    chips.pot.pic.replaceChildren(el('img', { src: drawn('pot'), alt: '' }));
    barSign = ''; // рисунки трав — в самой строке
    campBar();
  }
  /* Файл пришёл позже, чем нарисовали кнопку или строку: меняем в них временный рисунок на настоящий. */
  view.onTexture = (name) => {
    const old = artUrls.get(name);
    if (!old) return;
    const url = drawn(name);
    if (url === old) return;
    for (const img of document.querySelectorAll('img')) if (img.getAttribute('src') === old) img.src = url;
    for (const node of document.querySelectorAll('[style*="background-image"]')) if (node.style.backgroundImage.includes(old)) node.style.backgroundImage = 'url(' + url + ')';
  };
  function lookFrom(p) {
    if (!p) return;
    following = false;
    view.x = p.x + 0.5;
    view.y = p.y + 0.5;
    view.dirty = true;
  }

  // ----- карточки и кнопки лагеря -----
  /* Панель смешивания на месте кнопок — src/camp-brew-view.js. */
  const { BrewView } = root;
  const brew = BrewView.create({
    get run() { return run; }, get game() { return game; }, el, sprite: (name) => view.sprite(name),
    ms, still: () => still(), sound, log, buzz: (kind) => Platform.buzz(kind), perform: (a) => perform(a), whenFree: (then) => afterWalk(then),
    changed: () => campButtons(), focusBack: () => { const b = campRow.querySelector('button'); if (b) b.focus({ preventScroll: true }); },
  });
  $('actions').after(brew.box);
  const brewNow = (e) => { setAiming(null); brew.open(); if (e && !e.detail) brew.focus(); };
  /* Окно поверх экрана: заголовок, содержимое и «Закрыть». */
  let closeWindow = null;
  function openWindow(cls, title, text, body) {
    closeCard();
    setAiming(null);
    closeWindow = () => { closeWindow = null; closeChoice(); };
    $('choice').replaceChildren(el('div', { className: cls }, el('header', {}, el('h2', { textContent: title }), ...(text ? [el('p', { textContent: text })] : [])),
      el('div', { className: 'options' }, ...body), el('footer', {}, el('button', { type: 'button', textContent: 'Закрыть', onclick: () => closeWindow && closeWindow() }))));
    $('choice').hidden = false;
    $('app').inert = true;
    $('choice').focus({ preventScroll: true });
  }
  /* Герой в пути — остановить и открыть, когда ход доиграет. */
  function afterWalk(then) {
    if (!busy) return then();
    queued = then;
    if (walk) walk = null;
    else afterBusy();
    return null;
  }
  /* Карта разведанного и выбор, куда вести стрелку. */
  function openChart() {
    if (!run || !run.camp || run.over || run.choices.length) return;
    const T = Texts.CAMP.chart;
    const exits = exitList();
    const wide = Math.round(Math.min(root.innerWidth - 48, 400, Math.max(180, (root.innerHeight - 520) * show.map.w / show.map.h)));
    const map = CampArt.chart(show, { explored, exits, finds: Combat.finds(show), chosen: goalNow && goalNow.exit, wide: wide * (root.devicePixelRatio || 1) });
    map.setAttribute('role', 'img');
    map.setAttribute('aria-label', T.title);
    map.style.width = wide + 'px';
    /* Выход: из лагеря — выбрать, куда вести стрелку; из локации — сразу в путь. */
    const trails = exits.map((q) => {
      const arrow = el('i');
      arrow.style.transform = 'rotate(' + CampView.TURN[CampView.side8(show.hero, q)] + 'deg)';
      const { name, note, color } = CampView.trailOf(q);
      const about = [q.herb && (q.left ? T.left(CampView.HERBS[q.herb].name, q.left) : T.done), !q.seen && (note || T.dark), q.way !== null && CampView.paces(q.way)].filter(Boolean).join(', ');
      const b = el('button', { type: 'button', onclick: () => { closeWindow(); if (atCamp()) point(q); else leadTo(q); } },
        arrow, el('span', {}, el('b', { textContent: name }), el('small', { textContent: about })));
      b.style.setProperty('--zone', color);
      if (goalNow && goalNow.exit === q.to) b.setAttribute('aria-current', 'true');
      return b;
    });
    openWindow('chart', atCamp() ? T.title : CampView.placeName(placeOf(show)), atCamp() ? T.text : '', [map, ...trails]);
  }
  /* Стрелка ведёт к выходу q. */
  function point(q) {
    chosen = q.to;
    save();
    campBar();
    view.dirty = true;
    const { name, note } = CampView.trailOf(q);
    hint(Texts.CAMP.chart.led + name[0].toLowerCase() + name.slice(1) + (note ? ': ' + note : ''), 2500);
  }
  /* Идти к выходу: пока тропа не разведана, туда ведёт стрелка. */
  function leadTo(q) {
    const path = explored[cellOf(q)] && route(show.hero, q);
    if (path) { following = true; return goTo({ x: q.x, y: q.y }); }
    if (!atCamp()) { lookFrom(q); return hint('Прохода туда пока не видно'); }
    return point(exitList().find((o) => o.id === q.id) || q);
  }
  const drinkNow = () => perform({ type: 'drink_tea' });
  function potCard() {
    const T = Texts.CAMP.pot;
    const { pot, tea } = run.camp;
    const here = atCamp();
    const by = here && near(pot, run.hero);
    const herbs = CampView.brews(run).length > 0;
    const list = [];
    if (by && pot.ready) list.push(['Выпить чай', drinkNow, true]);
    if (by && BrewView.mayOpen(run)) list.push([herbs ? 'Положить травы' : 'Положить мох', brewNow, true]);
    if (here && !by && (pot.ready || herbs)) list.push(['Подойти', () => goTo({ x: pot.x, y: pot.y }, () => refresh()), true]);
    if (list.length) list.push(['Закрыть', () => {}]);
    const text = pot.ready ? T.ready : pot.brewing ? T.brewing + ' Осталось ходов: ' + pot.brewing.left + '.' : T.empty + (herbs ? '' : ' ' + T.need);
    card({ at: here ? { x: pot.x, y: pot.y } : null, sprite: CampView.potView(pot, run.turn), title: T.title, note: pot.threat ? 'под ударом' : '', life: T.lives(pot.lives), text,
      extra: [...(tea ? [el('p', { className: 'result good' }, el('b', { textContent: 'Действует ' + CampView.TEAS[tea].name.toLowerCase() + ' чай' }), CampView.TEAS[tea].about)] : []), ...allies.progress()], choices: list });
  }
  function allyCard(a) {
    const T = Texts.CAMP[a.id];
    const swap = near(a, run.hero) ? [['Поменяться', () => perform({ type: 'move', x: a.x, y: a.y })]] : [];
    if (a.type === 'drake') {
      const c = CampView.call(run);
      return card({ at: { x: a.x, y: a.y }, sprite: 'dragon', title: T.title, text: T.text + (run.camp.call ? ' ' + T.call : ''), note: run.camp.call && run.camp.call.phase ? c.text.toLowerCase() : '', choices: swap.length ? [...swap, ['Закрыть', () => {}]] : [] });
    }
    card({ at: { x: a.x, y: a.y }, sprite: allies.look(a), title: T.title, life: 'Здоровье ' + a.hp + ' из ' + a.maxHp, note: a.down ? T.fell : '', text: a.down ? T.down : T.text,
      choices: [...(a.down ? [] : [['Встать здесь', () => order(a), true]]), ...swap, ['Закрыть', () => {}]] });
  }
  /* «Встать здесь»: клетки, которые примут правила. */
  function order(a) {
    if (run.camp.allies.some((q) => q.postAt === run.turn)) return hint(Texts.REASONS.post_spent);
    const cells = [];
    visible.forEach((v, c) => {
      const p = { x: c % W, y: Math.floor(c / W) };
      if (v && show.map.tiles[c] === FLOOR && Combat.canPost(run, a.id, p.x, p.y)) cells.push(p);
    });
    if (!cells.length) return hint(Texts.REASONS.bad_post);
    setAiming({ type: 'post', ally: a.id, cells, ...allies.plan(a) });
  }
  /* Касание котелка или союзника; true — разобрались. */
  function campTap(c) {
    if (!atCamp()) return false;
    const a = allyAt(c);
    if (a) { allyCard(run.camp.allies.find((q) => q.id === a.id)); return true; }
    if (!potAt(c)) return false;
    if (near(c) || show.enemies.some(awakeRaider)) potCard();
    else goTo(c, () => potCard());
    return true;
  }
  const awakeRaider = (e) => e.raid !== undefined && spotted(e);
  const campRow = el('div', { id: 'campActs', hidden: true });
  $('hint').before(campRow);
  function campButtons() {
    const list = [];
    if (run.camp && placeOf(run) === 'camp' && !run.over && !run.choices.length && !run.hero.freeStep && !run.hero.sweep && !aiming && near(run.camp.pot, run.hero)) {
      const teas = brew.shown ? [] : CampView.brews(run);
      const { ready } = run.camp.pot;
      if (ready) list.push(['Выпить чай', CampView.TEAS[ready].name + ': ' + CampView.TEAS[ready].short, drinkNow, 'pot_brewing']);
      if (teas.length) list.push(['Положить травы', teas.length > 1 ? 'чаёв на выбор: ' + teas.length : teas[0].name + ' чай: ' + teas[0].short, brewNow, 'pot']);
      else if (!brew.shown && BrewView.mayOpen(run)) list.push(['Положить мох', 'пока чай не выпит', brewNow, 'item_moss']);
    }
    if (run.camp && !run.over && !run.choices.length && !run.hero.freeStep && !run.hero.sweep && !aiming) list.push(...wildFoes.buttons(), ...zoneFx.buttons(), ...foesView.buttons());
    campRow.classList.toggle('many', list.length > 1);
    campRow.hidden = !list.length;
    campRow.replaceChildren(...list.map(([name, about, go, pic]) => el('button', { type: 'button', onclick: (e) => { if (e.detail) document.activeElement.blur(); if (!busy) go(e); } },
      el('img', { src: drawn(pic), alt: '' }), el('span', {}, el('b', { textContent: name }), el('small', { textContent: about })))));
  }
  /* Стрелки у края: враги, которых герой или союзники видят за экраном, кучками; цвета локации — куда идти; значок со стрелкой — дым или свет находки. */
  const edgeAt = (box, p) => Fx.pointerAt(box, p, canvas.width, canvas.height);
  const awayFoes = () => show.enemies.filter((e) => spotted(e) && (e.raid !== undefined || e.mode === 'chase' || !heroSees(e)) && e.alpha === undefined);
  function crowds(box) {
    const points = awayFoes().map((e) => ({ ...edgeAt(box, e), e })).filter((p) => p.px !== undefined);
    return CampView.group(points, box.s * 1.1);
  }
  function paintCamp(g, box) {
    const { camp } = show;
    const { pot } = camp;
    const full = Rules.CAMP.brew;
    const here = atCamp();
    if (here && explored[cellOf(pot)]) Fx.pot(g, box, pot, Rules.CAMP.pot.lives, pot.ready ? 1 : pot.brewing ? 1 - pot.brewing.left / full : null);
    if (here && pot.threat) {
      const by = being(pot.threat.by);
      if (by) Fx.lead(g, box, by, pot);
      Fx.countdown(g, box, { attack: 'pot_threat', cells: [pot], in: 1 });
    }
    for (const a of here ? camp.allies : []) {
      if (a.type === 'drake' || a.lost) continue;
      if (dist(a, a.post) > 0 && !a.down) Fx.flag(g, box, a.post, '#5f95ea');
      if (!a.down) Fx.health(g, box, a);
    }
    for (const e of show.enemies) if (e.warm && spotted(e)) Fx.badge(g, box, e, '~', '#ffb53d');
    for (const q of crowds(box)) Fx.crowd(g, box, { px: q.px, py: q.py, r: q.first.r }, q.first.e, q.n, heroSees(q.first.e) ? '#ff5a3c' : '#ff9a3d');
    const edge = (p, color) => { const at = edgeAt(box, p); if (at) Fx.crowd(g, box, at, p, 1, color); };
    if (here && pot.threat && (paintTime === 0 || Math.sin(paintTime / 120) > -0.4)) edge(pot, '#ffffff');
    if (goalNow && goalNow.to) edge(goalNow.to, goalNow.color || '#8ff0b0');
    for (const q of CampView.squads(show, spotted)) paintSquad(g, box, q);
    if (show.map.gap && explored[cellOf(show.map.gap)]) paintSteam(g, box, show.map.gap);
    if (!busy && !aiming) for (const q of leaps) zoneFx.trail(g, box, [show.hero, q], '255,196,140', paintTime, false);
    paintSigns(g, box);
    paintExits(g, box);
    allies.paintDown(g, box);
  }
  /* Тонкий пар над провалом: две струйки поднимаются и тают. */
  function paintSteam(g, box, p) {
    const img = view.sprite('steam');
    for (const shift of [0, 0.5]) {
      const k = paintTime ? (paintTime / 2600 + shift) % 1 : 0.3 + shift / 2;
      g.save();
      g.globalAlpha = Math.sin(k * Math.PI) * (sees(p) ? 1 : 0.5);
      g.drawImage(img, box.ox + (p.x + 0.08 * Math.sin(k * 6 + shift * 9)) * box.s, box.oy + (p.y + 0.15 - k * 0.9) * box.s, box.s, box.s);
      g.restore();
    }
  }
  /* Выходы: имя у указателя, а за краем экрана — указатель со стрелкой, если тропа разведана и недалеко или к ней ведёт цель. */
  const NEAR_EXIT = 14;
  const exitsAway = (box) => exitsNow().map((q) => ({ q, at: edgeAt(box, q) })).filter(({ q, at }) => at && (!q.secret || been(q.to)) && ((goalNow && goalNow.exit === q.to) || (explored[cellOf(q)] && dist(q, show.hero) <= NEAR_EXIT)));
  const signOf = (q) => CampView.trailOf({ ...q, seen: been(q.to) });
  function paintExits(g, box) {
    const dpr = root.devicePixelRatio || 1;
    for (const q of exitsNow()) if (explored[cellOf(q)] && !edgeAt(box, q) && (been(q.to) || !q.secret)) { // тайный ход ничем не помечен
      const { name, color } = signOf(q);
      const [x, y] = [box.ox + (q.x + 0.5) * box.s, box.oy + q.y * box.s];
      if (been(q.to)) CampArt.title(g, q.to === 'camp' ? 'Лагерь' : name, x, y + (inside(q.x, q.y - 1) && show.map.tiles[idx(q.x, q.y - 1)] === FLOOR ? 1.25 : -0.3) * box.s, 13 * dpr, color); // имя — со стороны стены
      else CampArt.title(g, '?', x, y + 0.5 * box.s, 0.62 * box.s, color);
    }
    for (const { q, at } of exitsAway(box)) {
      const { px, py } = signSpot(box, { f: q, at });
      const k = box.s * 0.8;
      if (!goalNow || goalNow.exit !== q.to) Fx.crowd(g, box, at, q, 1, signOf(q).color); // стрелку цели уже нарисовали
      if (been(q.to)) g.drawImage(view.sprite('signpost'), px - k / 2, py - k / 2, k, k);
      else CampArt.title(g, '?', px, py, k * 0.75, signOf(q).color);
    }
  }
  /* Отряд, которого ещё не видно: стрелка к его дороге со значком роли; с одной дороги — в ряд вдоль края. */
  function paintSquad(g, box, q) {
    const size = box.s * 0.62;
    const at = edgeAt(box, q);
    if (!at) return CampArt.role(g, q.role, box.ox + (q.x + 0.5) * box.s + q.k * size * 1.1, box.oy + (q.y + 0.5) * box.s, size, q.color);
    const wall = at.px < at.r * 2 || at.px > canvas.width - at.r * 2;
    const step = q.k * size * 1.5 * (wall ? (at.py > canvas.height / 2 ? -1 : 1) : at.px > canvas.width / 2 ? -1 : 1);
    const to = { ...at, px: at.px + (wall ? 0 : step), py: at.py + (wall ? step : 0) };
    const a = Math.atan2(at.y - at.py, at.x - at.px);
    Fx.crowd(g, box, to, q, 1, q.color);
    CampArt.role(g, q.role, to.px - Math.cos(a) * size * 0.95, to.py - Math.sin(a) * size * 0.95, size, q.color);
    return null;
  }
  /* Находки издали: дым или свет поднимается над темнотой, а за краем экрана — значок и стрелка. */
  const signsAway = (box) => Combat.finds(show).filter((f) => f.shown && !sees(f)).map((f) => ({ f, at: edgeAt(box, f) }));
  const signSpot = (box, { f, at }) => { // значок чуть глубже стрелки
    const a = Math.atan2(at.y - at.py, at.x - at.px);
    return { px: at.px - Math.cos(a) * box.s * 0.55, py: at.py - Math.sin(a) * box.s * 0.55, f };
  };
  function paintSigns(g, box) {
    for (const q of signsAway(box)) {
      const img = view.sprite('sign_' + q.f.sign);
      if (q.at) {
        const { px, py } = signSpot(box, q);
        const k = box.s * 0.7;
        Fx.crowd(g, box, q.at, q.f, 1, q.f.sign === 'light' ? '#ffd35c' : '#cfcbd8');
        g.drawImage(img, px - k / 2, py - k / 2, k, k);
        continue;
      }
      const k = box.s * 1.15;
      const wave1 = paintTime ? Math.sin(paintTime / 380 + q.f.x) : 0;
      g.globalAlpha = 0.8 + wave1 * 0.15;
      g.drawImage(img, box.ox + (q.f.x + 0.5) * box.s - k / 2 + (q.f.sign === 'smoke' ? wave1 * box.s * 0.05 : 0), box.oy + (q.f.y + 0.5) * box.s - k * (q.f.sign === 'smoke' ? 0.9 : 0.6), k, k);
      g.globalAlpha = 1;
    }
  }

  /* Первая встреча: босс звучит один раз, элита рычит. */
  function greet(b) {
    if (!Items.isBig(b)) return sound(voiceOf(b));
    if (!Items.isBoss(b)) return growl(b);
    if (greeted === game + ':' + b.id) return;
    greeted = game + ':' + b.id;
    sound('boss_appear');
  }
  /* Личинка → кокон → жук: номер прежний, тело другое. */
  async function become(ev, type, text) {
    const b = being(ev.who);
    if (!b) return;
    const now = run.enemies.find((e) => e.id === ev.who) || b;
    const hp = now.type === type ? now.maxHp : Rules.ENEMIES[type].hp; // в лагере враги крепче
    Object.assign(b, { type, hp, maxHp: hp, mode: now.mode, cd: now.cd, traits: now.traits });
    if (!noticed(ev.who)) return;
    log(text, 'bad');
    sound('slime');
    effect(Fx.burst({ x: b.x, y: b.y }, gore('cocoon'), 14, 0.9));
    await tween(180, (t) => { b.grow = 0.6 + t * 0.4; });
    delete b.grow;
  }
  /* Предметы без мелочи под ногами на этих клетках: её место займёт новое. */
  const bare = (cells) => show.map.objects.filter((o) => !(OBJECTS[o.type].decor && cells.some((c) => same(c, o))));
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
  const LOOSE = new Set(['spawn', 'move', 'ally_move', 'turn', 'smoke', 'smoke_out', 'offer_choice', 'noise', 'door', 'hear', 'lost', 'infect', 'fire_out', 'release']);

  const loose = (e) => LOOSE.has(e.kind) || (e.kind === 'swap' && e.target !== 'hero' && e.success);
  /* В толпе одни бьют, пока другие идут: ждём, только если идёт сам участник события. */
  const apart = (e) => /^(attack|roll|damage|heal|stagger|collide)$/.test(e.kind) && ![e.who, e.whoId, e.target, e.targetId].some((id) => moved.has(being(id)));
  const darting = (e) => e.side === 'enemy' && !!being(e.whoId) && being(e.whoId).type === 'raider'; // её бросок не останавливает рывок
  const isDice = (e) => e.kind === 'roll' && !e.path; // бочка тоже приходит как roll
  /* Сколько займёт приём врага на экране сверх бросков и ходьбы. */
  const trickTime = (e) => (typeof e.who !== 'number' ? 0 : e.kind === 'telegraph' ? 160 : e.kind === 'summon' ? 190 : e.kind === 'climb' ? LEAPS.drop : /^(keg|splash|grow|vigil)$/.test(e.kind) ? 150 : e.kind === 'strike' ? 200 : e.kind === 'move' ? LEAPS[e.how] || 0 : e.kind === 'swap' && e.target === 'hero' ? SWAP_MS : /^(cocoon|hatch)$/.test(e.kind) ? 180 : 0);
  async function play(events, id) {
    const foeRolls = events.filter((e) => isDice(e) && e.side === 'enemy' && e.purpose !== 'dodge' && (noticed(e.whoId) || e.targetId === 'hero') && !allied(e.targetId));
    swarm = foeRolls.length > 2;
    if (!chained) { turnRolls = RollsView.start(); ownBlows = 0; mine([]); }
    answered = dueling = false;
    debt = 0;
    if (!chained) dice.hide(); // прошлый ход уже прочитан
    placeRolls();
    chained = false;
    allies.reset();
    const crowd = new Set(events.filter((e) => typeof e.who === 'number').map((e) => e.who)).size > 4;
    const expected = foeRolls.reduce((sum, e) => sum + (e.purpose === 'attack' ? 350 : 150), 0);
    const tricks = events.reduce((sum, e) => sum + trickTime(e), 0);
    const foeRate = Math.min(1, PHASE_MS / Math.max(1, (swarm ? expected : 0) + tricks));
    swing = null;
    thrown = false;
    blow = null;
    sharp = false;
    fumbled = null;
    brisk = false;
    let foeStart = 0;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      brew.saw(ev);
      const foe = typeof ev.who === 'number' || ev.side === 'enemy';
      rate = foe ? foeRate : 1;
      if (foeStart && performance.now() - foeStart > LATE_MS) { // затянулось: остальное сворачиваем
        swarm = brisk = true;
        rate = Math.min(rate, 0.3);
      }
      if (!foeStart && typeof ev.who === 'number' && /^(move|attack|strike|telegraph|summon|notice)$/.test(ev.kind)) { foeStart = performance.now(); brisk = crowd; }
      if (!loose(ev) && !(crowd && apart(ev))) await settle();
      if (id !== game) return;
      if (count(ev) && swarm && /^(damage|ally_hurt)$/.test(ev.kind) && $('pack').classList.contains('on')) showPack(); // рана дописывается к удару
      const grand = finale.grand(ev); // большой показ не сжимаем и в срок вражеской фазы не считаем
      const since = performance.now();
      if (grand) rate = 1;
      if (SHOW[ev.kind]) await SHOW[ev.kind](ev, events[i + 1]);
      if (grand && foeStart) foeStart += performance.now() - since;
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
    closePack();
    const before = run;
    const result = Combat.crosses(run, action) ? await cross(action, id) : Combat.act(run, action);
    if (!result || id !== game) return null;
    const { events } = result;
    chained = !!before.hero.sweep && action.type !== 'wait'; // добивает остаток ударов: счёт тот же
    run = result.state;
    remember(before, events);
    if (run.camp && run !== before) earned = CampView.tally(earned, run, events);
    busy = true;
    $('read').hidden = true;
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
        wave = earned;
        sync();
        busy = false;
        refresh();
      }
    }
    if (id !== game) return null;
    afterwards(events);
    return events;
  }

  // ---------- переход в другое место ----------

  const breath = () => new Promise((r) => setTimeout(r, 0));
  const SLICE_MS = 9; // столько считаем или рисуем подряд, потом даём странице передохнуть
  /* Генератор до конца, с передышками. Вернёт { value } или null, если забег сменился. */
  async function inParts(all, id) {
    let since = performance.now();
    for (let step = all.next(); ; step = all.next()) {
      if (step.done) return { value: step.value };
      if (performance.now() - since < SLICE_MS) continue;
      await breath();
      if (id !== game) return null;
      since = performance.now();
    }
  }
  /* Ход с переходом: постройку биома и налёт без героя считаем частями. Долго — плашка закроет поле уже сейчас. */
  async function cross(action, id) {
    busy = true;
    const exit = action.type === 'move' && exitAt(action);
    const late = setTimeout(() => curtain(exit ? exit.to : 'camp'), 140);
    let done = null;
    try {
      done = await inParts(Combat.parts(run, action), id);
    } finally {
      clearTimeout(late);
      if (id === game) busy = false;
    }
    if (done && !done.value.events.some((e) => e.kind === 'place')) lift(); // переход сорвался
    return done && done.value;
  }
  /* Плашка с названием места поверх поля. false — забег сменился. */
  async function curtain(to) {
    const id = game;
    const box = $('fade');
    if (!box.classList.contains('on')) {
      box.replaceChildren(el('b', { textContent: CampView.placeName(to) }));
      box.classList.add('on');
      if (speed !== 'off' && !document.hidden) await new Promise((r) => setTimeout(r, 190)); // длина затемнения в game.css
      if (id !== game) return false;
    }
    covered = true;
    return true;
  }
  function lift() {
    covered = false;
    view.dirty = true;
    $('fade').classList.remove('on');
  }
  /* Рисунки, без которых место не показать. */
  const artOf = (id) => [...BiomeView.artOf(id), 'wolf', 'wolf_attack', ...CampFoesView.ART, 'angler', 'angler_cast', 'angler_down', 'brute_seesaw', 'brute_seesaw_jump'];
  /* Новая карта на экране — тоже частями: поле закрыто, и порядок безразличен. */
  async function settleIn(id) {
    const steps = [() => unfold(run), look, () => relight(true), () => view.setState(scene), () => { effects.length = 0; focusHero(); campBar(); }, () => view.draw(performance.now())];
    for (const step of steps) {
      step();
      await breath();
      if (id !== game) return false;
    }
    if (speed === 'normal') await pause(260); // название успеть прочесть
    if (id !== game) return false;
    covered = false;
    return true;
  }

  /* Дневник пишется сразу, вместе с сохранением забега; точка на «?» появится после показа хода. */
  function remember(before, events) {
    if (run.camp) return; // лагерь дневник не трогает
    const next = Diary.record(diary, { before, after: run, events, was: before && Combat.visible(before), now: Combat.visible(run) });
    if (next === diary) return;
    diary = next;
    Platform.writeDiary(diary);
  }

  function save() {
    const level = Levels.of(run);
    Platform.noteLevel(level.id, { won: !!run.over && run.over.result === 'win', best: level.beaten ? level.beaten(run) : 0 });
    if (run.over) {
      if (run.camp && run.over.ending === 'dark' && run.over.fallen) Platform.writeFallen(run.over.fallen); // следующий Тёмный — он
      if (run.camp && run.over.ending === 'warm') Platform.writeFallen(null);
      if (run.over.ending === 'cured') Platform.writeWin(outcomeOf(run)); // впереди сценка, а сохранения уже нет
      return Platform.clearSave(level.slot);
    }
    const still = !!show && spotOf(show) === spotOf(run); // показ ещё может стоять на прежней карте
    const fog = still ? { explored, noted, tipped } : (run.camp && fogs[placeOf(run)]) || {};
    const { w } = run.map.w ? run.map : { w: W };
    const now = Combat.visible(run);
    const known = fog.explored ? fog.explored.slice() : new Uint8Array(now.length);
    now.forEach((v, c) => { if (v) known[c] = 1; });
    const seen = new Map(fog.noted || []);
    for (const e of run.enemies) if (e.disguised && now[e.y * w + e.x]) seen.set(e.id, e.y * w + e.x);
    const others = { ...fogs, ...(still || !show || !show.camp ? {} : { [placeOf(show)]: { explored, noted, tipped } }) };
    delete others[placeOf(run)];
    const places = Object.fromEntries(Object.entries(others).map(([id, f]) => [id, { explored: f.explored.join(''), noted: [...f.noted], tipped: [...f.tipped] }]));
    Platform.writeSave({ state: run, explored: known.join(''), talked, noted: [...seen], tipped: [...(fog.tipped || [])], ...(run.camp ? { wave: earned, chosen, taught: zoneFx.told, fogs: places } : {}) }, level.slot);
  }

  function afterwards(events) {
    const has = (kind) => events.find((e) => e.kind === kind);
    if (run.over) return setTimeout(showEnding, speed === 'off' ? 150 : 700, game);
    if (told) { told = false; hint(Texts.SCENES.fight, 4500); log(Texts.SCENES.fight); if (run.choices.length) showChoice(); return; }
    if (has('read')) return noteCard(events);
    if (run.choices.length) return showChoice();
    if (run.camp && has('feat') && run.turn === 0) banner(...Texts.CAMP.banner);
    const story = has('story');
    if (has('item')) return tell('medicine', Texts.STORY.medicine);
    if (story && story.id === 'secret_boss') return tell('microbe', Texts.STORY.secret_boss);
    const { npc } = run.map;
    if (npc && !talked.includes(run.floor) && dist(npc, run.hero) === 1) {
      talked = [...talked, run.floor];
      save();
      talk();
    }
    if (run.camp) newSigns();
    listen();
  }
  /* Прочитанная записка: текст, исход и что от него осталось. */
  function noteCard(events) {
    const i = events.findIndex((e) => e.kind === 'read');
    const { id, outcome } = events[i];
    const { title, text, form } = Reading.BY_ID[id];
    const got = events.find((e) => e.kind === 'effect');
    const trouble = outcome === 'botch' && mishapOf(events[i + 1]);
    const about = got && effectOf(got);
    const line = about ? about.name + ': ' + about.text + ', ходов: ' + about.left : trouble ? Reading.MISHAPS[trouble] : '';
    const good = /crit|success/.test(outcome);
    dice.hide();
    const at = run.map.objects.find((o) => same(o, events[i]));
    card({
      sprite: at && at.type === 'bookshelf' ? 'bookshelf' : 'table_note', title, note: Reading.FORMS[form], text,
      extra: [el('p', { className: 'result' + (good ? ' good' : '') }, el('b', { textContent: Reading.OUTCOMES[outcome] }), line)],
      choices: run.choices.length ? [['Дальше', () => {}, true]] : [],
    });
    afterCard = () => { if (run.choices.length) showChoice(); };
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
  // ---------- сценки ----------

  let told = false; // только что показана сценка про лекарство: карточка уже не нужна
  /* Лагерь этого забега, даже если герой сейчас в другой местности; null — забега в лагере нет. */
  const campNow = () => (atCamp() ? show : show && show.camp && show.places && show.places.camp ? { map: show.places.camp.map, camp: show.camp } : null);
  function watch(id, kind, onEnd, cast) {
    const more = FinalScenes.has(id) ? { cast: FinalScenes.cleanCast(cast || Platform.readCasts()[id] || { kind }), stage: FinalScenes.stage({ view, canvas, state: campNow(), after: () => { if (run && show) view.setState(scene); } }) } : {};
    Scenes.play({ id, kind: more.cast ? more.cast.kind : kind, still: speed === 'off' || calm.matches, onEnd, ...more });
  }
  /* Сама сценка идёт один раз на устройстве. Отметка ставится в начале: перезагрузка посреди её пропустит, но в дневнике она есть.
   * cast — состав сценки финала: когда в ней впервые появляется прошлый герой, это уже другая сценка, и она идёт ещё раз.
   * then(true) — после показа, then(false) — сразу. */
  function firstTime(id, then, cast = null) {
    const seen = Platform.readScenes();
    if (seen[id] && !(cast && cast.past && !(Platform.readCasts()[id] || {}).past)) return then(false);
    Platform.writeScenes({ ...seen, [id]: run.hero.kind });
    if (cast) Platform.writeCast(id, cast);
    watch(id, run.hero.kind, () => then(true), cast);
  }

  const tell = (sprite, [title, text]) => card({ sprite, title, text });

  // ---------- ходьба ----------

  const door = (x, y) => { // дверью считается и то, что ею притворяется
    const o = show.map.objects.find((q) => q.x === x && q.y === y && /^door/.test(q.type));
    return !!o || show.enemies.some((e) => known(e) && e.x === x && e.y === y && e.disguised === 'door');
  };
  function passable(x, y) {
    if (!inside(x, y) || !explored[idx(x, y)]) return false;
    if (door(x, y)) return !foeAt({ x, y }) && !clueAt({ x, y });
    if (show.map.tiles[idx(x, y)] !== FLOOR || show.map.objects.some((o) => o.x === x && o.y === y && o.blocks)) return false;
    if (exitAt({ x, y }) && !(walk && same(walk.target, { x, y }))) return false; // через выход мимоходом не ведём
    if (show.camp && (potAt({ x, y }) || allyAt({ x, y }))) return false; // с союзником меняются отдельно: canStep о нём говорит «нет»
    return !scene.beings.some((e) => e.x === x && e.y === y && (e.disguised || !e.id || sees(e)));
  }
  function risky(x, y) {
    const here = (p) => p.x === x && p.y === y;
    return (!!show.camp && zoneFx.avoid({ x, y })) || show.map.objects.some((o) => here(o) && (OBJECTS[o.type].trap || o.type === 'web_floor')) || show.acid.some(here) || show.fires.some(here) || show.infection.some(here) || show.goo.some(here) || show.swollen.some((b) => b.cells.some(here)) ||
      show.enemies.some((e) => e.telegraph && !CALLS.has(e.telegraph.attack) && e.telegraph.cells.some(here));
  }

  const PASSING = new Set(['stuck', 'luck', 'lucky', 'pinned', 'resisted', 'stumble', 'cloud_out', 'tea_step']); // сообщения, которые не прерывают ходьбу
  const STOP = new Set(['attack', 'telegraph', 'swell', 'summon', 'item', 'story', 'loot', 'open', 'reveal', 'grab', 'levelup', 'offer_choice', 'floor', 'end', 'fall', 'push', 'invalid', 'message', 'offer', 'steal',
    'raid_warn', 'raid_start', 'pot_threat', 'pot_tipped', 'ally_down', 'ally_come', 'ridge_mark', 'drake_carry', 'place']);
  /* В лагере герой видит чужими глазами: бой вдали от него ходьбу не прерывает, а бегущего к котелку не держит и замах на котелок. */
  const beside = (id) => !show.camp || id === 'hero' || !being(id) || heroSees(being(id));
  const elsewhere = (e) => !!show.camp && (allied(e.target) || (typeof e.who === 'number' && e.target !== 'hero' && !beside(e.who)) ||
    (e.kind === 'pot_threat' && !!walk && dist(walk.target, show.camp.pot) <= 2));
  const alarmed = (events) => events.some((e) => !elsewhere(e) && isAlarm(e));
  const isAlarm = (e) => ((e.kind === 'damage' && e.target === 'hero') ||
    (e.kind === 'notice' && noticed(e.who)) || (e.kind === 'move' && e.who === 'hero' && /^(blown|tongue|cap|toss)$/.test(e.how)) || (STOP.has(e.kind) && e.item !== 'gold' && !PASSING.has(e.id) && (typeof e.who !== 'number' || noticed(e.who) || e.target === 'hero' || e.attack === 'aim')));
  const awake = (e) => spotted(e) && e.mode !== 'sleep';

  /* Путь по восьми сторонам; при равной длине прямые шаги лучше косых. Срез угла решают правила (AI.corner),
   * а мимо неразведанной клетки наискось не ведём, чтобы путь её не выдал. */
  function route(from, to, trade = !!show.camp) { // trade — можно пройти, поменявшись местами с союзником
    if (!Combat.DIRS8) return MapGen.findPath(from, to, passable, risky);
    MapGen.useMap(show.map); // AI.corner считает по нему
    const world = { tiles: show.map.tiles, obj: new Array(W * H).fill(null), who: new Array(W * H).fill(null) };
    for (const o of show.map.objects) world.obj[cellOf(o)] = o;
    for (const e of show.enemies) if (e.disguised && known(e)) world.who[cellOf(e)] = e;
    if (show.camp) for (const p of zoneFx.beings()) world.obj[cellOf(p)] = { type: 'crate', x: p.x, y: p.y, blocks: true };
    const free = (a, b) => inside(b.x, b.y) && (a.x === b.x || a.y === b.y ||
      (explored[idx(a.x, b.y)] && explored[idx(b.x, a.y)] && AI.corner(world, cellOf(a), cellOf(b)) < 0));
    const STEP = 1000;
    const cost = new Map([[cellOf(from), 0]]);
    const prev = new Map();
    const open = [cellOf(from)];
    const closed = new Set();
    while (open.length) {
      let k = 0;
      for (let i = 1; i < open.length; i++) if (cost.get(open[i]) < cost.get(open[k])) k = i;
      const c = open.splice(k, 1)[0];
      closed.add(c);
      const a = { x: c % W, y: Math.floor(c / W) };
      for (const [dx, dy] of DIRS) {
        const b = { x: a.x + dx, y: a.y + dy };
        const swap = trade && !!allyAt(b);
        if (!free(a, b) || !(passable(b.x, b.y) || swap) || closed.has(cellOf(b))) continue;
        const next = cost.get(c) + STEP * (swap ? 3 : 1) + (dx && dy ? 1 : 0) + (risky(b.x, b.y) ? STEP * W * H : 0);
        const n = cellOf(b);
        if (cost.has(n) && cost.get(n) <= next) continue;
        if (!cost.has(n)) open.push(n);
        cost.set(n, next);
        prev.set(n, c);
      }
    }
    const goals = passable(to.x, to.y) ? [to] : DIRS.map(([dx, dy]) => ({ x: to.x + dx, y: to.y + dy })).filter((p) => inside(p.x, p.y) && free(p, to));
    const best = goals.map(cellOf).filter((c) => cost.has(c)).sort((a, b) => cost.get(a) - cost.get(b))[0];
    if (best === undefined) return null;
    const path = [];
    for (let c = best; prev.has(c); c = prev.get(c)) path.unshift({ x: c % W, y: Math.floor(c / W) });
    return path;
  }

  /* last — что сделать на месте вместо обычного подхода. */
  async function goTo(target, last) {
    const me = walk = { target };
    const near = (e) => spotted(e) && (!show.camp || heroSees(e)); // увиденный союзником не останавливает
    const known = new Set(show.enemies.filter(near).map((e) => e.id));
    view.dirty = true;
    for (let steps = 0; walk === me && steps < W * H; steps++) {
      const path = route(show.hero, target);
      if (!path) { if (!steps) hint('Прохода туда пока не видно'); break; }
      if (!path.length && last) { walk = null; await last(); break; }
      if (!path.length) { // рядом с тем, на что нельзя встать
        if (!same(show.hero, target)) { walk = null; await approach(target); }
        break;
      }
      const [next] = path;
      const why = show.camp && zoneFx.risk(next);
      if (why || risky(next.x, next.y)) { hint(why || 'Дальше опасно. Чтобы шагнуть, нажмите на саму клетку', why ? 3500 : undefined); break; }
      const beside = new Set(show.enemies.filter((e) => awake(e) && dist(e, show.hero) === 1).map((e) => e.id));
      const events = await perform({ type: 'move', ...next });
      if (!events || alarmed(events)) break;
      if (show.enemies.some((e) => near(e) && (!known.has(e.id) || (awake(e) && dist(e, show.hero) === 1 && !beside.has(e.id))))) break;
      if (!$('card').hidden || run.choices.length) break;
    }
    if (walk === me) walk = null;
    view.dirty = true;
    const later = queued;
    queued = null;
    if (later && !busy) later();
  }

  const BREAKABLE = /^(crate|urn|oil_barrel|web_cocoon|flask_shelf)$/;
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
    if (o && noteAt(c)) return; // кнопка «Прочитать» уже перед глазами
    if (o && BREAKABLE.test(o.type)) return hint(OBJECTS[o.type].name + '. Нажмите ещё раз, чтобы разбить');
    return touch(c);
  }

  /* Обычный тап по соседней клетке. */
  function touch(c) {
    const foe = foeAt(c);
    if (foe) return foe.mode === 'deal' ? askDeal(foe) : perform({ type: 'attack', x: c.x, y: c.y });
    const { npc, dragon, tiles, objects } = show.map;
    if (allyAt(c)) return perform({ type: 'move', x: c.x, y: c.y }); // с клавиатуры: сразу обмен местами
    if (potAt(c)) return potCard();
    if (npc && same(npc, c)) return talk();
    if (dragon && same(dragon, c)) return hint(MARKERS[dragon.type].name);
    if (isLever(c)) return pullLever(c);
    if (noteAt(c)) return perform({ type: 'read', x: c.x, y: c.y });
    if (clueAt(c) && clueAt(c).what === 'mimic') return perform({ type: 'attack', x: c.x, y: c.y });
    if (crackAt(c)) return hint(show.floor === MapGen.MAX_FLOOR ? Texts.CRYING : 'Трещина в стене');
    if (clueAt(c)) return hint(Texts.CLUES.crack);
    if (tiles[cellOf(c)] === WALL && !door(c.x, c.y)) return null;
    if (objects.some((o) => same(o, c) && BREAKABLE.test(o.type))) return perform({ type: 'attack', x: c.x, y: c.y });
    if (objects.some((o) => same(o, c) && o.type === 'pit')) return askPit(c);
    return perform({ type: 'move', x: c.x, y: c.y });
  }

  /* Шаг после толчка, «Отскока» и «Второго дыхания»: ровно один, дальняя клетка задаёт только направление. */
  const pitAt = (p) => show.map.objects.some((o) => same(o, p) && o.type === 'pit');
  const around = (at = show.hero) => DIRS.map(([dx, dy]) => ({ x: at.x + dx, y: at.y + dy })).filter((p) => inside(p.x, p.y) && near(p, at));
  const stepCells = () => around().filter((p) => passable(p.x, p.y) || pitAt(p));
  function stepTo(c) {
    if (same(c, show.hero)) return act('wait');
    if (near(c)) return pitAt(c) ? askPit(c) : perform({ type: 'move', x: c.x, y: c.y });
    const path = route(show.hero, c, false);
    if (!path || !path.length) return hint('Прохода туда пока не видно');
    if (risky(path[0].x, path[0].y)) return hint('Там опасно. Чтобы шагнуть, нажмите на саму клетку');
    return perform({ type: 'move', ...path[0] });
  }

  /* Остаток ударов: касание цели — удар или выстрел, себя — закончить. У «Размаха» до дальней цели герой дойдёт сам, свободная клетка рядом — шаг. */
  const sweepAt = (c) => sweeps.find((q) => same(q, c));
  function sweepTo(c) {
    if (sweepAt(c)) return perform({ type: 'attack', x: c.x, y: c.y });
    if (performance.now() - sweepTime < 300) return null; // касание, которым торопили кубики, шаг не тратит
    if (same(c, show.hero)) return act('wait');
    if (near(c) && pitAt(c) && run.hero.sweep.step) return askPit(c);
    if (near(c) && passable(c.x, c.y) && !foeAt(c)) return perform({ type: 'move', x: c.x, y: c.y });
    return hint(Texts.REASONS.sweep_only);
  }

  /* Переждать одним касанием, пока вокруг ничего не происходит: тишина на лугу, полёт в пузыре. */
  async function lull() {
    const me = walk = { target: { x: show.hero.x, y: show.hero.y } };
    for (let i = 0; walk === me && i < 12; i++) {
      const events = await perform({ type: 'wait' });
      if (!events || alarmed(events) || run.over || !Combat.zoneIdle(run)) break;
    }
    if (walk === me) walk = null;
    view.dirty = true;
    const later = queued;
    queued = null;
    if (later && !busy) later();
  }

  /* Провал в клетку: касание его самого или места за ним. Первое — подсказка, дальше прыжок; издали — сперва подойти к краю. true — разобрались. */
  function overGap(c) {
    const { map } = show;
    if (foeAt(c)) return false;
    const hole = map.tiles[cellOf(c)] === MapGen.CHASM;
    const span = (q) => dist(show.hero, q);
    const under = (q, k) => ({ x: show.hero.x + (q.x - show.hero.x) / span(q) * k, y: show.hero.y + (q.y - show.hero.y) / span(q) * k });
    const j = leaps.find((q) => same(q.over, c)) || leaps.find((q) => span(q) > 2 && same(under(q, 2), c)) || leaps.find((q) => same(q, c) && !route(show.hero, c));
    if (j) {
      const wide = span(j) > 2;
      if (zoneFx.teach(wide ? 'leap' : 'jump')) { hint(Texts.CAMP[wide ? 'leap' : 'jump'], 5000); save(); } else perform({ type: 'jump', x: j.x, y: j.y });
      return true;
    }
    const { gap } = map;
    if (!gap || !explored[cellOf(gap)] || (hole ? !same(c, gap) : !explored[cellOf(c)] || map.tiles[cellOf(c)] !== FLOOR || dist(c, gap) > 5 || route(show.hero, c))) return false;
    const edge = around(gap).filter((p) => route(show.hero, p)).sort((a, b) => dist(a, show.hero) - dist(b, show.hero))[0];
    if (!edge || same(edge, show.hero)) return false;
    goTo(edge, () => hint(Texts.CAMP.jump, 5000));
    return true;
  }

  function tap(c) {
    if (!run || run.over || !inside(c.x, c.y)) return;
    if (run.hero.freeStep) return stepTo(c);
    if (run.hero.sweep) return sweepTo(c);
    if (aiming) return aimAt(c);
    if (same(c, show.hero)) {
      if (show.camp && zoneFx.self()) return;
      if (exitAt(c)) return act('wait'); // столкнули на выход: уйти, не сходя с места
      if (wayOut()) act('descend');
      return;
    }
    if (campTap(c)) return;
    if (show.camp && overGap(c)) return;
    if (show.camp && foesView.tap(c)) return;
    if (show.camp && zoneFx.tap(c)) return;
    if (show.camp && wildFoes.tap(c)) return;
    if (near(c)) return touch(c);
    const foe = foeAt(c);
    if (foe) {
      if (!Combat.canAttack(run, c.x, c.y)) return foeCard(foe);
      return foe.mode === 'deal' ? askDeal(foe) : perform({ type: 'attack', x: c.x, y: c.y });
    }
    if (clueAt(c) && !crackAt(c)) return hint(Texts.CLUES[clueAt(c).what]);
    if (!explored[cellOf(c)]) return hint(show.camp ? Texts.CAMP.dark : 'Эта часть этажа ещё не разведана');
    const tile = show.map.tiles[cellOf(c)];
    if (tile === CHASM) return hint('Пропасть. Не пройти, но стрелы пролетают');
    if (isLever(c)) return goTo({ x: c.x, y: c.y + 1 }, () => pullLever(c));
    if (crackAt(c)) return goTo({ x: c.x, y: c.y + 1 }, () => touch(c));
    if (tile === WALL && !door(c.x, c.y)) return;
    return goTo(c);
  }

  function strikeAt(c) {
    if (!run || run.over || busy) return;
    if (run.hero.sweep) return sweepAt(c) ? sweepTo(c) : hint(Texts.REASONS.sweep_only);
    /* Сундук, дверь или шкаф издали проверяют стрелой. Мимик это или нет, до выстрела не выдаём. */
    const probe = !!Combat.canProbe && Combat.canProbe(run, c.x, c.y);
    if (!near(c) && !probe && !(show.camp && (zoneFx.shot(c) || wildFoes.shot(c))) && !(foeAt(c) && Combat.canAttack(run, c.x, c.y))) {
      return hint(same(c, show.hero) ? 'Себя бить незачем' : dist(c, show.hero) === 1 ? Texts.REASONS.corner : Texts.REASONS.not_adjacent);
    }
    setAiming(null);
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
    stance: ['.......##', '......##.', '.#...##..', '.##.##...', '..###....', '..##.....', '.#.##....', '#........'],
    call: ['#.......#', '##..#..##', '###.#.###', '.#######.', '..#####..', '...###...', '....#....'],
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
  const PUSHED = Combat.DIRS8 ? /^(crate|oil_barrel|brazier|column|flask_shelf)$/ : /^(crate|oil_barrel)$/;
  const pushCells = () => around().filter((p) => (show.camp && zoneFx.pushes().some((q) => same(q, p))) || (foeAt(p) && !foeAt(p).aloft) || show.swollen.some((b) => same(b, p)) || show.map.objects.some((o) => same(o, p) && PUSHED.test(o.type)));

  /* Мосты, которые лягут, если толкнуть колонны на этих клетках; колонна заслоняет, что за ней, поэтому рисуем и поверх темноты. */
  const spansAt = (cells) => cells.map((p) => ({ from: p, ...Combat.bridge(run, p.x, p.y) })).filter((b) => b.cells);

  /* Почему нельзя: спрашиваем сами правила пробным ходом, забег при этом не меняется. */
  function refusal(type) {
    if (run.over) return 'over';
    if (type === 'descend' && run.camp) return run.choices.length ? 'choice' : run.hero.freeStep ? 'step_only' : run.hero.sweep ? 'sweep_only' : callRefusal();
    if (type === 'wait') return null;
    if (run.choices.length) return 'choice';
    if (run.hero.freeStep) return 'step_only';
    if (run.hero.sweep) return 'sweep_only';
    if (type === 'push') return pushCells().length ? null : 'no_push';
    if (type === 'descend') return wayOut() ? null : run.exitOpen ? 'no_exit' : run.map.stairs ? 'no_stairs' : 'exit_shut';
    return Combat.refusal(run, type);
  }

  /* В лагере спускаться некуда: на месте «Спуститься» — «Позвать». Готовый текст, почему нельзя, или null. */
  function callRefusal() {
    const { no } = CampView.call(run);
    if (no) return no;
    return Combat.refusal(run, 'call');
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
    if (type === 'read') return readNear();
    const bad = refusal(type);
    if (bad) { setAiming(null); return hint(Texts.REASONS[bad] || (/[а-я]/.test(bad) ? bad : 'Сейчас нельзя')); }
    if (type === 'descend' && run.camp) { setAiming(null); return perform({ type: 'call' }); }
    if (type === 'push') return setAiming(aiming && aiming.type === 'push' ? null : { type: 'push', cells: pushCells() });
    setAiming(null);
    if (type === 'descend' && wayOut() === 'exit') return askExit();
    return perform({ type });
  }
  function setAiming(next) {
    aiming = next;
    if (next) { dice.hide(); if (!packOpen) closePack(); } // догорающее окно закрыло бы клетки для выбора
    if (next) hint(next.type === 'post' ? next.say || Texts.CAMP[next.ally].post || Texts.CAMP.post : next.type === 'zone' ? next.name + ': ' + Texts.CAMP.zone.where : next.type === 'push' ? 'Кого или что толкнуть? Выберите подсвеченную клетку' + (spansAt(next.cells).length ? '. Бирюзовым показан мост, которым ляжет колонна' : '') : next.name + ': выберите подсвеченную клетку', 4000);
    buttons.push.b.classList.toggle('ready', !!next && next.type === 'push');
    if (run) { useButtons(); tags(); campButtons(); }
    view.dirty = true;
  }
  function aimAt(c) {
    const { type, slot, cells } = aiming;
    const { ally: who } = aiming;
    const was = aiming;
    setAiming(null);
    if (type === 'foes') return foesView.aimed(was, c) ? undefined : hint('Отменено, ход не потрачен');
    if (type === 'zone') return zoneFx.aimed(was, c) ? undefined : hint('Отменено, ход не потрачен');
    if (type === 'post') {
      if (!cells.some((p) => same(p, c))) return hint(Texts.CAMP.cancelled);
      const more = allies.confirm(was, c); // Осип сперва показывает, где встанут камни
      if (more) return setAiming(more);
      $('hint').classList.remove('on');
      return perform({ type: 'post', ally: who, x: c.x, y: c.y });
    }
    if (type === 'use') {
      if (!cells.some((p) => same(p, c))) { // особая вещь объясняет, чем цель не подошла
        const { id } = run.hero.gear[slot];
        const no = Items.ITEMS[id].camp && !same(c, run.hero) && Combat.act(run, { type: 'use', slot, x: c.x, y: c.y }).events.find((e) => e.kind === 'invalid');
        return hint((no && (Texts.USE_REASONS[id] || {})[no.reason]) || 'Отменено, ход не потрачен');
      }
      $('hint').classList.remove('on');
      return perform({ type: 'use', slot, x: c.x, y: c.y });
    }
    if (!cells.some((p) => same(p, c))) return hint('Толчок отменён');
    $('hint').classList.remove('on');
    return perform({ type: 'push', x: c.x, y: c.y });
  }

  // ---------- вещи с действием ----------

  /* Пока правила вещей не знают, список пуст и кнопок нет. */
  const usesOf = (hero) => (Items.uses ? Items.uses(hero) : []);
  const modeName = (u) => (Texts.TOGGLES[u.id] || ['Выключено', 'Включено'])[u.active ? 1 : 0];
  const limited = (u) => Number.isFinite(u.max) && u.max > 0;
  /* Клетки, куда вещь сработает; только те, что герой видит. */
  function useCells(slot) {
    const cells = [];
    visible.forEach((v, c) => {
      const p = { x: c % W, y: Math.floor(c / W) };
      if (v && Combat.canUse(run, slot, p.x, p.y)) cells.push(p);
    });
    return cells;
  }
  function useRefusal(u) {
    if (run.over) return 'over';
    if (run.choices.length) return 'choice';
    if (run.hero.freeStep) return 'step_only';
    if (run.hero.sweep) return 'sweep_only';
    if (limited(u) && !(u.left > 0)) return 'no_charges';
    if (u.use === 'target') return null;
    if (u.use === 'self' && u.active) return 'active';
    const bad = Combat.act(run, { type: 'use', slot: u.slot }).events.find((e) => e.kind === 'invalid');
    return bad ? bad.reason : null;
  }
  function useItem(slot) {
    if (!run || run.over) return;
    if (busy) { if (walk) walk = null; else rush(); return; }
    walk = null;
    closeCard();
    const u = usesOf(run.hero).find((q) => q.slot === slot);
    const again = aiming && aiming.slot === slot;
    setAiming(null);
    if (!u) return;
    if (again) return hint('Отменено, ход не потрачен');
    const bad = useRefusal(u);
    if (bad) return hint((Texts.USE_REASONS[u.id] || {})[bad] || (run.camp && bad === 'no_charges' && Texts.ITEMS.spent) || Texts.REASONS[bad] || 'Сейчас нельзя');
    if (u.use !== 'target') return perform({ type: 'use', slot });
    const cells = useCells(slot);
    if (!cells.length) return hint((Texts.USE_REASONS[u.id] || {}).no_target || u.name + ': подходящей цели не видно');
    return setAiming({ type: 'use', slot, name: u.name, cells });
  }
  /* Записка: на столе лежит сразу, в шкафу её находят обыском. */
  const noteAt = (c) => Reading.readable(show.map.objects).find((o) => same(o, c));
  const noteNear = () => Reading.readable(show.map.objects).find((o) => near(o));
  function readNear() {
    const o = noteNear();
    if (!o) return hint(Texts.REASONS.nothing_to_read);
    setAiming(null);
    return perform({ type: 'read', x: o.x, y: o.y });
  }
  const readButton = el('button', { id: 'read', type: 'button', hidden: true, onclick: (e) => { if (e.detail) readButton.blur(); act('read'); } });
  $('hint').before(readButton);
  function offerRead() {
    const o = run.over || run.choices.length ? null : noteNear();
    const can = !!o && !Combat.act(run, { type: 'read', x: o.x, y: o.y }).events.some((e) => e.kind === 'invalid');
    readButton.hidden = !can;
    if (!can) return;
    const { label, note } = Reading.prompt(run.hero, run.floor, o.note);
    readButton.replaceChildren(picture(o.type === 'table' ? 'table_note' : 'bookshelf'), el('span', {}, el('b', { textContent: 'Прочитать' }), el('small', { textContent: label }), el('small', { textContent: note })));
  }
  /* Кнопка «Стойка» для «Тяжёлого замаха» и «Меткого глаза». */
  function stanceButton(few) {
    const t = Feats.toggle(run.hero);
    if (!t) return [];
    const state = Texts.STANCE[t.on ? 'on' : 'off'];
    const b = el('button', { type: 'button', className: t.on ? 'on' : '', onclick: (e) => { if (e.detail) b.blur(); act('stance'); } },
      el('span', { className: 'pic' }, icon(ICONS.stance)), el('span', { className: 'name' }, 'Стойка', el('small', { textContent: few ? t.name + ': ' + state : state })));
    b.dataset.slot = 'stance';
    b.setAttribute('aria-pressed', String(t.on));
    b.setAttribute('aria-label', 'Стойка, ' + t.name + ': ' + state);
    b.setAttribute('aria-disabled', String(!!refusal('stance')));
    if (document.activeElement && document.activeElement.dataset.slot === 'stance') setTimeout(() => b.isConnected && b.focus({ preventScroll: true }));
    return [b];
  }
  const usesRow = el('div', { id: 'uses', hidden: true });
  usesRow.setAttribute('role', 'group');
  usesRow.setAttribute('aria-label', 'Вещи');
  $('actions').prepend(usesRow);
  function useButtons() {
    const list = usesOf(run.hero);
    const held = document.activeElement && document.activeElement.dataset.slot;
    const stance = stanceButton(list.length < 2);
    const total = list.length + stance.length;
    usesRow.hidden = !total;
    usesRow.classList.toggle('many', total > 3);
    usesRow.style.setProperty('--n', total);
    usesRow.replaceChildren(...list.map((u) => {
      const chosen = !!aiming && aiming.slot === u.slot;
      const toggle = u.use === 'toggle';
      const count = limited(u) ? '×' + u.left : '';
      const note = chosen ? 'Отмена' : toggle ? modeName(u) : u.active && total < 4 ? 'Действует' : '';
      const b = el('button', { type: 'button', onclick: (e) => { if (e.detail) b.blur(); useItem(u.slot); } },
        el('span', { className: 'pic' }, itemPicture(run.hero.gear[u.slot]), ...(count ? [el('b', { textContent: count })] : [])),
        el('span', { className: 'name' }, u.name, ...(note ? [el('small', { textContent: note })] : [])));
      b.dataset.slot = u.slot;
      b.className = chosen ? 'ready' : u.active ? 'on' : '';
      if (toggle) b.setAttribute('aria-pressed', String(!!u.active));
      b.setAttribute('aria-label', [u.name, note, count && 'осталось: ' + u.left].filter(Boolean).join(', '));
      b.setAttribute('aria-disabled', String(!!useRefusal(u)));
      if (held === u.slot) setTimeout(() => b.isConnected && b.focus({ preventScroll: true }));
      return b;
    }), ...stance);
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
    $('hpText').textContent = hp + ' / ' + maxHp + (show.hero.temp > 0 ? ' +' + show.hero.temp : '');
    $('hp').setAttribute('aria-label', 'Здоровье ' + hp + ' из ' + maxHp);
    $('hp').classList.toggle('low', part <= 0.35);
  }
  function hud() {
    const { hero, floor } = show;
    health();
    const need = CampView.nextXp(show);
    $('sFloor').textContent = floor;
    $('sLevel').textContent = hero.level;
    $('sXp').textContent = need ? Math.floor(hero.xp) + '/' + need : 'макс.';
    wealth();
    tags();
    campBar();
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
    if (aiming && aiming.type === 'use') list.push(['Цель для вещи: ' + aiming.name, '']);
    if (show.hero.freeStep) list.push(['Можно сделать шаг', '']);
    if (show.hero.sweep && Combat.sweep(run)) list.push([Texts.sweep(Combat.sweep(run), run.hero.kind === 'bow'), '']);
    if (show.hero.surge) list.push(['Всплеск: ход без ответа', '']);
    if (Feats.has(show.hero, 'charger') && show.hero.run && show.hero.run.n >= Rules.FEATS.charger.cells) list.push(['Разбег готов', '']);
    for (const q of (show.reading ? show.reading.effects : []).map(Reading.describeEffect)) list.push([q.name + ': ' + q.left, q.good ? '' : 'bad']);
    list.push(...special.tags());
    if (show.hero.pact) list.push(['Следующее попадание сильнее', '']);
    if (show.hero.unseen > 0) list.push(['Вас не видят, ходов: ' + show.hero.unseen, '']);
    if (show.hero.spores > 0) list.push(['Споры вокруг вас, ходов: ' + show.hero.spores, '']);
    if (show.hero.snared && !show.hero.mired) list.push(['Вы в капкане: первый шаг уйдёт, чтобы выбраться', 'bad']);
    if (show.hero.mired) list.push(['Вы увязли: следующий шаг выйдет', 'bad']);
    if (show.hero.woundLeft > 0) list.push(['Рана, ходов: ' + show.hero.woundLeft, 'bad']);
    if (show.hero.scared > 0) list.push(['Страх: атаки с помехой, ходов: ' + show.hero.scared, 'bad']);
    if (show.hero.staggered) list.push(['Следующая атака с помехой', 'bad']);
    if (show.hero.heldBy !== null) list.push([(show.camp && foesView.held()) || 'Вас держит мимик', 'bad']);
    $('tags').replaceChildren(...list.map(([text, className]) => el('span', { textContent: text, className })));
    reseat();
  }
  let calling = false;      // на кнопке «Спуститься» сейчас «Позвать»
  let steps = [];           // куда можно шагнуть бесплатно
  let sweeps = [];          // цели на остаток ударов: via — куда для «Размаха» встанет герой
  let sweepTime = 0;        // когда выбор появился
  let targets = new Map(); // дальние, до кого достают выстрел и копьё: номер → с помехой ли
  const aimOf = (e) => (Combat.aim && !run.over ? Combat.aim(run, e.x, e.y) : null);
  function refresh() {
    zoneFx.refresh();
    if (run.camp) wildFoes.refresh();
    foesView.refresh();
    finale.refresh();
    leaps = show.camp ? Combat.jumps(run) : [];
    special.refresh();
    hud();
    mark($('menu'));
    offerRead();
    const step = !run.over && !!run.hero.freeStep;
    steps = step ? stepCells() : [];
    const sweep = Combat.sweep(run);
    if (sweeps.length && !sweep && /выберите цель/.test($('hint').textContent)) $('hint').classList.remove('on'); // выбор сделан
    sweeps = sweep ? sweep.targets.map((q) => { const a = aimOf(q); return { ...q, hard: !!a && a.adv < 0 }; }) : [];
    buttons.wait.text.textContent = step ? 'Остаться' : run.hero.sweep ? 'Закончить' : 'Ждать';
    if (sweep) {
      sweepTime = performance.now();
      dice.hide(); // догорающая панель закрыла бы цели
      hint(Texts.sweep(sweep, run.hero.kind === 'bow'), 4000);
    }
    if (step && quiet && !run.choices.length) hint('Можно сделать шаг', 4000);
    targets = new Map(run.hero.sweep ? sweeps.filter((q) => !q.via && !near(q)).map((q) => [q.id, q.hard]) : run.over || step ? [] : show.enemies.filter((e) => spotted(e) && !near(e) && Combat.canAttack(run, e.x, e.y)).map((e) => { const a = aimOf(e); return [e.id, !!a && a.adv < 0]; }));
    useButtons();
    brew.refresh();
    campButtons();
    yieldRolls();
    reseat();
    const call = run.camp && CampView.call(run);
    buttons.descend.text.textContent = call ? call.text : run.map.exit ? 'Выйти' : 'Спуститься';
    if (!!call !== calling) { calling = !!call; buttons.descend.b.firstChild.replaceWith(icon(ICONS[calling ? 'call' : 'descend'])); }
    for (const [type, { b, text }] of Object.entries(buttons)) {
      if (type === 'speed') continue;
      const bad = refusal(type);
      b.setAttribute('aria-disabled', String(!!bad));
      b.classList.toggle('ready', !bad && (type === 'rest' || type === 'descend' || (type === 'wait' && (step || sweep))));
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
    seat($('hint'));
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => $('hint').classList.remove('on'), time);
  }
  let bannerTimer = 0;
  function banner(title, text, about = []) { // about — клетки, о которых речь
    $('banner').replaceChildren(el('b', { textContent: title }), el('span', { textContent: text }));
    $('banner').classList.add('on');
    seat($('banner'), about);
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => $('banner').classList.remove('on'), 1700);
  }

  /* Сводка бросков врагов: src/rolls-view.js. Стрелка рядом открывает каждый бросок. */
  let turnRolls = RollsView.start();
  let ownBlows = 0;      // ударов героя показано за ход
  let dueling = false;   // герой только что толкал: следом бросок того, кого толкали
  let debt = 0;          // сколько ждали лишнего: паузы между ответами врагов короче, ход не длиннее прежнего
  let answered = true;   // враги уже отвечают: свой итог прочитан
  let chained = false;   // ход продолжает удары прошлого
  let packTimer = 0;
  let packOpen = false;
  let packSign = '';
  const pack = $('pack');
  const packMore = el('button', { id: 'packMore', type: 'button' }, el('i'));
  packMore.setAttribute('aria-label', 'Все броски');
  packMore.setAttribute('aria-expanded', 'false');
  pack.after(packMore);
  const READ_MS = 600;   // столько виден свой итог, прежде чем его сменит ответ врага
  function readable() {
    if (answered) return undefined;
    answered = true;
    const k = ms(1);
    const left = dice.landed + READ_MS * SPEEDS[speed][1] - performance.now();
    if (!(k > 0) || hurry || left <= 0) return undefined;
    debt = left / k;
    return pause(debt);
  }
  /* Свои итоги хода короткой строкой над кубиком врага или сводкой. */
  function mine(chips) {
    $('mine').replaceChildren(...(chips.length ? [el('b', { textContent: 'Вы' })] : []), ...chips.map((c) => el('span', { className: c.tone, textContent: c.text })));
  }
  function count(ev) {
    if (!/^(attack|strike|roll|damage|ally_hurt)$/.test(ev.kind)) return false;
    if (ev.kind === 'roll' && ![ev.whoId, ev.targetId].some((id) => (typeof id === 'number' || id === 'hero') && noticed(id))) return false;
    const id = ev.kind === 'roll' ? ev.whoId : ev.who;
    const b = typeof id === 'number' ? being(id) : null;
    const caps = (text) => String(text || '').replace(/^./, (ch) => ch.toUpperCase());
    const name = !b ? SOURCES[ev.cause] || ev.who : noticed(id) ? nameOf(id) : 'кто-то из темноты';
    return RollsView.add(turnRolls, ev, { name: caps(name), source: caps(SOURCES[ev.cause]), big: !b ? '' : Items.isBoss(b) ? 'boss' : Items.isBig(b) ? 'elite' : '', ally: allied });
  }
  function closePack() {
    clearTimeout(packTimer);
    packOpen = false;
    packSign = '';
    pack.classList.remove('on', 'open');
    packMore.classList.remove('on', 'open');
    packMore.setAttribute('aria-expanded', 'false');
  }

  // ---------- места на поле: расчёт — src/ui-space.js ----------

  const page = () => root.devicePixelRatio || 1;
  /* Клетка в пикселях поля: где она будет, когда камера догонит героя. */
  function onStage(c, grow = 0) {
    const dpr = page();
    const s = Math.max(4, Math.round(view.cell));
    const to = following && !fitted ? cameraTarget(false) : view;
    return { x: (canvas.width / 2 + (c.x - grow - to.x) * s) / dpr, y: (canvas.height / 2 + (c.y - grow - to.y) * s) / dpr, w: (1 + grow * 2) * s / dpr, h: (1 + grow * 2) * s / dpr };
  }
  const boxOf = (node) => ({ x: node.offsetLeft, y: node.offsetTop, w: node.offsetWidth, h: node.offsetHeight });
  const heroEnd = () => (spotOf(run) === spotOf(show) ? run.hero : show.hero); // где он окажется к концу показа
  const above = () => Math.max($('tags').childElementCount ? $('tags').offsetTop + $('tags').offsetHeight + 4 : 0, stage.classList.contains('dark') ? 32 : 0);
  let rollSpot = { up: false, room: 200 };
  function placeRolls() {
    const h = onStage(heroEnd(), 1);
    rollSpot = UiSpace.side({ height: stage.clientHeight, top: h.y, bottom: h.y + h.h, above: Math.max(above(), 36) }); // место под строку меток: они появляются и посреди хода
    rolls.classList.toggle('up', rollSpot.up);
    rolls.style.top = rollSpot.up ? Math.max(36, above()) + 'px' : '';
  }
  const rollRoom = () => rollSpot.room - ($('mine').childElementCount ? 26 : 0);
  const rolling = () => rolls.offsetHeight > 0;
  const live = (node) => (node === $('hint') || node === $('banner') || node.id === 'fallen' ? node.classList.contains('on') : !node.hidden && node.offsetHeight > 0);
  const floating = () => [$('hint'), $('banner'), $('fallen'), campRow, readButton, $('card')].filter(Boolean);
  /* Что нельзя закрывать: метки, окна, герой с соседями, фигуры и стрелки у края. keep — о ком речь. */
  function windowsBut(node) {
    const list = [...$('tags').children].map((q) => ({ x: $('tags').offsetLeft + q.offsetLeft, y: $('tags').offsetTop + q.offsetTop, w: q.offsetWidth, h: q.offsetHeight, cost: 20 }));
    if (stage.classList.contains('dark')) list.push({ x: 0, y: 0, w: stage.clientWidth, h: 27, cost: 60 });
    if (rolling()) { const b = boxOf(rolls); const grow = Math.max(0, packMore.offsetHeight - pack.offsetHeight); list.push({ ...b, y: b.y - grow, h: b.h + grow, cost: 20 }); } // стрелка бывает выше самой сводки
    else if (busy && !quiet) { const h = Math.min(150, rollSpot.room); list.push({ x: rolls.offsetLeft, w: rolls.offsetWidth, y: rollSpot.up ? rolls.offsetTop : stage.clientHeight - 10 - h, h, cost: 10 }); } // броски ещё впереди
    if (brew.shown) { const y = brew.box.getBoundingClientRect().top - stage.getBoundingClientRect().top; list.push({ x: 0, y, w: stage.clientWidth, h: stage.clientHeight, cost: 30 }); }
    for (const q of floating()) if (q !== node && live(q)) list.push({ ...boxOf(q), cost: 20 });
    return list;
  }
  function figures(keep = []) {
    const list = [{ ...onStage(heroEnd(), 1), cost: 12 }, { ...onStage(show.hero), cost: 10 }, ...keep.map((c) => ({ ...onStage(c), cost: 30 }))];
    if (!same(show.hero, heroEnd())) list.push({ ...onStage(show.hero, 1), cost: 3 });
    for (const e of show.enemies) if (spotted(e)) list.push({ ...onStage(e), cost: 2 });
    if (atCamp()) for (const c of [show.camp.pot, ...show.camp.allies]) list.push({ ...onStage(c), cost: 2 });
    const dpr = page();
    for (const a of Fx.arrows) list.push({ x: (a.x - a.r * 1.4) / dpr, y: (a.y - a.r * 1.4) / dpr, w: a.r * 2.8 / dpr, h: a.r * 2.8 / dpr, cost: 4 });
    for (const q of effects) if (q.spot) list.push({ x: q.spot.x / dpr - 4, y: q.spot.y / dpr - 4, w: q.spot.w / dpr + 8, h: q.spot.h / dpr + 8, cost: 6 }); // с рамкой
    return list;
  }
  const nearby = (node) => [...windowsBut(node), { ...onStage(show.hero, 1), cost: 30 }]; // кнопкам важно постоянное место: уступают только герою и окнам
  const WANT = { banner: (h, all) => all * 0.24, fallen: () => 8 }; // остальные — у нижнего края
  function seat(node, keep) {
    if (!show || !live(node)) return;
    if (keep) node.keep = keep;
    const [width, height] = [stage.clientWidth, stage.clientHeight];
    const [w, h] = [node.offsetWidth, node.offsetHeight];
    const at = UiSpace.place({ w, h, width, height, want: { x: (width - w) / 2, y: (WANT[node.id] || (() => height - h - 12))(h, height) }, blocks: node === $('card') ? [...keep.map((c) => ({ ...onStage(c), cost: 60 })), { ...onStage(show.hero), cost: 5 }] : node === campRow || node === readButton ? nearby(node) : [...windowsBut(node), ...figures(node.keep)] }); // карточка поверх всего: беречь того, о ком она
    Object.assign(node.style, { left: at.x + 'px', top: at.y + 'px', bottom: 'auto', transform: 'none' });
    node.sized = sizeOf(node);
  }
  const sizeOf = (node) => [node.offsetWidth, node.offsetHeight, stage.clientWidth, stage.clientHeight].join(); // сменились слова или поле — место считать заново
  /* Поле сдвинулось или появилось новое окно: переставить только те, что теперь мешают. */
  function reseat() {
    if (!show) return;
    const tags = $('tags');
    if (tags.childElementCount) { // метки в углу; герой там — под ним
      tags.style.top = '';
      const h = onStage(show.hero, 1);
      if (UiSpace.clash(boxOf(tags), [h])) {
        tags.style.top = Math.ceil(h.y + h.h + UiSpace.GAP) + 'px';
        if (rolling() && UiSpace.clash(boxOf(tags), [boxOf(rolls)])) tags.style.top = ''; // тесно: броски важнее
      }
      if (rollSpot.up && !tags.style.top) rolls.style.top = Math.max(36, above()) + 'px';
    }
    for (const q of floating()) if (q !== $('card') && live(q) && (q.sized !== sizeOf(q) || UiSpace.clash(boxOf(q), q === campRow || q === readButton ? nearby(q) : [...windowsBut(q), ...figures(q.keep)]) > 0)) seat(q);
  }
  /* Реплика рисуется на холсте: x, y — где она встала бы сама, всё в точках холста. */
  let walls = { at: -1e9, tall: 0, list: [] };
  function speechSpot(me, w, h, x, y) {
    const now = performance.now();
    const tall = rolls.offsetHeight;
    if (now - walls.at > 150 || tall !== walls.tall) walls = { at: now, tall, list: [...windowsBut(null), ...weighty()] };
    const dpr = page();
    const rim = 5; // рамка и просвет
    const talk = effects.filter((q) => q.talk);
    const others = talk.slice(0, Math.max(0, talk.findIndex((q) => q.talk === me))).map((q) => q.talk.spot).filter(Boolean); // уступает сказанному раньше
    const at = UiSpace.place({ w: w / dpr + rim * 2, h: h / dpr + rim * 2, width: stage.clientWidth, height: stage.clientHeight, edge: 3, want: { x: x / dpr - rim, y: y / dpr - rim }, blocks: [...walls.list, { ...onStage(heroEnd(), 1), cost: 6 }, ...others] });
    me.spot = { x: at.x, y: at.y, w: w / dpr + rim * 2, h: h / dpr + rim * 2, cost: 12 };
    return { x: (at.x + rim) * dpr, y: (at.y + rim) * dpr };
  }
  /* О чём игроку сейчас решать: котелок под ударом или опрокинутый, упавшие, кого добивает Тёмный. */
  function weighty() {
    if (!atCamp()) return [];
    const { pot, allies: team } = show.camp;
    const list = team.filter((a) => a.down);
    if (pot.threat || CampView.potView(pot, show.turn) === 'pot_tipped') list.push(pot);
    return list.map((c) => ({ ...onStage(c), cost: 5 }));
  }
  /* Ход игрока: окно бросков уступает место кнопкам у котелка и записки, едва его успели прочитать. */
  let rollTimer = 0;
  function yieldRolls() {
    clearTimeout(rollTimer);
    if (!rolling() || packOpen) return;
    const box = boxOf(rolls);
    if (UiSpace.clash(box, [onStage(show.hero, 1), ...weighty()]) || [campRow, readButton].some((q) => !q.hidden)) rollTimer = setTimeout(() => { if (!busy) { dice.hide(); if (!packOpen) closePack(); reseat(); } }, 500);
  }

  function showPack() {
    const sum = RollsView.lines(turnRolls, Math.max(1, Math.min(3, 1 + Math.floor((rollRoom() - 34) / 20))));
    if (!sum) return;
    if (!packOpen) {
      const sign = JSON.stringify(sum);
      if (sign !== packSign) {
        packSign = sign;
        const row = (r, cls) => el('div', { className: cls + ' ' + r.tone }, el('span', { textContent: r.name === undefined ? r.text : r.name }), ...(r.name === undefined ? [] : [el('span', { className: 'word', textContent: r.text })]), el('b', { textContent: r.sum }));
        pack.replaceChildren(row(sum.head, 'head'), ...sum.rows.map((r) => row(r, 'row')));
      }
    } else listPack();
    mine(RollsView.chips(turnRolls));
    if (!pack.classList.contains('on')) {
      dice.hide(); // окно одно
      pack.classList.add('on');
      packMore.classList.add('on');
      reseat();
    }
    clearTimeout(packTimer);
    if (!packOpen) packTimer = setTimeout(closePack, 2400);
  }
  function listPack() {
    pack.replaceChildren(...RollsView.items(turnRolls).map((r) => el('div', { className: 'item ' + r.tone }, el('span', { textContent: r.name }), el('span', { className: 'word', textContent: r.word }), el('b', { textContent: r.sum }), el('small', { textContent: r.roll }))));
  }
  /* Тело сводки касаний не ловит: под ней поле. Список открывает стрелка у края. */
  packMore.addEventListener('click', () => {
    if (packOpen) return closePack();
    packOpen = true;
    clearTimeout(packTimer);
    rolls.style.setProperty('--tall', stage.clientHeight - 24 - $('mine').offsetHeight - (rollSpot.up ? Math.max(36, above()) : 0) + 'px');
    pack.classList.add('open');
    packMore.classList.add('open');
    packMore.setAttribute('aria-expanded', 'true');
    packMore.blur();
    listPack();
    pack.scrollTop = 0;
  });

  // ---------- карточки ----------

  let asking = false;
  function card({ sprite, title, note = '', text, life = '', warn = '', chance = null, extra = [], choices = [], at = null }) { // at — о ком карточка: его не закрывать
    const h = el('h2', { textContent: title });
    if (note) h.append(el('small', { textContent: note }));
    const body = el('p', { textContent: text });
    const box = el('div');
    if (life) box.append(el('p', { className: 'life', textContent: life }));
    if (chance) box.append(el('p', { className: 'chance' + (chance[1] ? ' hard' : ''), textContent: chance[0] }));
    if (warn) box.append(el('p', { className: 'warn', textContent: warn }));
    box.append(body);
    const nodes = [run && run.camp && view.sprites[sprite] ? el('img', { src: drawn(sprite), alt: '', draggable: false }) : picture(sprite), h, box, ...extra];
    if (choices.length) {
      nodes.push(el('div', { className: 'buttons' }, ...choices.map(([label, onclick, primary]) =>
        el('button', { type: 'button', textContent: label, className: primary ? 'primary' : '', onclick: () => { closeCard(); onclick(); } }))));
    }
    asking = choices.length > 0;
    $('hint').classList.remove('on');
    $('card').replaceChildren(...nodes);
    $('card').hidden = false;
    $('hint').classList.remove('on');
    dice.hide();
    seat($('card'), at ? [at] : []);
    if (asking) $('card').querySelector('button').focus({ preventScroll: true });
  }

  // ---------- вещи и выбор ----------

  const TIER_COLORS = ['#e9dfd2', '#8fd07a', '#7fb8f5', '#ffb84d'];
  const SPARE = { weapon: 'item_weapon', offhand: 'item_offhand', armor: 'item_armor', amulet: 'item_amulet', ring: 'item_ring' };
  const itemPicture = (item) => {
    const { slot, kind, camp } = Items.ITEMS[item.id];
    if (camp) return el('img', { src: drawn('item_' + item.id), alt: '', draggable: false }); // файла пока нет: рисует код
    return picture('item_' + item.id, '', slot === 'weapon' && kind === 'bow' ? 'item_bow' : SPARE[slot]);
  };
  /* Строка вещи: рисунок, имя цветом ступени, ступень и что даёт. */
  function itemRow(item, hero, slot, worn) {
    if (!item) return el('span', { className: 'item' }, el('span', { className: 'none' }), el('span', {}, el('b', { textContent: 'Пусто' }), el('small', { textContent: Items.SLOTS[slot] })));
    const d = Items.describe(item, hero, !!run.camp);
    const cursed = isCursed(item);
    const curse = cursed ? d.lines.filter((line) => CURSE.test(line)) : [];
    const left = worn && Items.charge ? Items.charge(hero, slot) : null;
    return el('span', { className: 'item t' + d.tier + (cursed ? ' cursed' : '') }, itemPicture(item), el('span', {}, el('b', { textContent: d.name }),
      el('small', {}, d.slotName + ', ' + d.tierName.toLowerCase(), ...(d.special ? [el('em', { className: 'special', textContent: Texts.ITEMS.special })] : [])),
      el('span', { className: 'lines' }, ...d.lines.filter((line) => !curse.includes(line)).map((line) => el('span', { textContent: line })), ...(left ? [el('span', { textContent: 'Осталось зарядов: ' + left.left })] : [])),
      ...(cursed ? [el('span', { className: 'curse' }, el('b', { textContent: 'Проклятие' }),
        ...curse.map((line) => el('span', { textContent: line.replace(/^Проклятие:\s*/, '').replace(/^./, (ch) => ch.toUpperCase()) })))] : [])));
  }
  const CURSE = /^(Проклятие:|Снять можно)/; // строки описания о проклятии
  const isCursed = (item) => !!item && !!Items.ITEMS[item.id].cursed;
  const FROM = { chest: 'В сундуке', elite: 'Добыча с элиты', boss: 'Добыча с босса', mimic: 'Мимик её проглотил' };
  const MODES = { equip: 'Надеть', upgrade: 'Усилить надетое', gold: 'В золото' };

  /* «За этаж» на втором уровне — «за волну». */
  const aboutFeat = (text) => (run.camp ? Items.waved(text) : text);
  let choiceTime = 0;
  function showChoice() {
    const [choice] = run.choices;
    const { hero } = run;
    const isItem = choice.kind === 'item';
    const isGift = choice.kind === 'gift';
    const table = isGift ? Reading.GIFTS : Items.FEATS;
    const single = choice.options.length === 1;
    const feats = run.camp ? run.choices.filter((c) => c.kind === 'feat').length : 0; // в начале лагеря черт несколько подряд
    let picked = single ? 0 : -1;
    choiceTime = performance.now();
    closeCard();
    setAiming(null);
    const worn = el('div', { className: 'worn' });
    const row = el('div', { className: 'buttons' });
    const decide = (mode) => {
      if (busy || picked < 0 || performance.now() - choiceTime < 350) return; // случайное касание в момент появления
      perform(isItem ? { type: 'choose', index: picked, mode } : { type: 'choose', index: picked });
    };
    const list = choice.options.map((option, i) => {
      const inside = isItem ? itemRow(option, hero) : [el('b', { textContent: table[option].name }), aboutFeat(table[option].text)];
      const b = el('button', { type: 'button', className: isItem ? '' : 'feat', onclick: () => { picked = i; mark(); } }, ...[inside].flat());
      b.setAttribute('role', 'radio');
      return b;
    });
    function mark() {
      list.forEach((b, i) => b.setAttribute('aria-checked', String(i === picked)));
      if (!isItem) return row.replaceChildren(el('button', { type: 'button', className: 'primary', textContent: isGift ? 'Взять' : 'Взять черту', disabled: picked < 0, onclick: () => decide() }));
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
      if (isCursed(now) && !modes.includes('equip')) worn.append(el('p', { className: 'why', textContent: Texts.CURSE.locked }));
    }
    mark();
    const title = isItem ? FROM[choice.from] || 'Находка' : isGift ? 'Озарение' : 'Уровень ' + choice.level;
    const options = el('div', { className: 'options' }, ...list);
    options.setAttribute('role', 'radiogroup');
    $('choice').replaceChildren(el('div', {}, el('header', {}, el('h2', { textContent: title }),
      el('p', { textContent: isItem ? (single ? 'Что сделать с вещью?' : choice.options.length === 2 ? 'Одна вещь из двух' : 'Одна вещь из трёх') : isGift ? 'Выберите один дар' : 'Выберите одну черту' + (feats > 1 ? ', потом ещё: ' + (feats - 1) : '') })),
    options, el('footer', {}, ...(isItem ? [worn] : []), row)));
    $('choice').hidden = false;
    $('app').inert = true;
    $('choice').focus({ preventScroll: true });
  }
  function closeChoice() { closeWindow = null; $('choice').hidden = true; $('choice').replaceChildren(); $('app').inert = false; }

  let afterCard = null; // что открыть, когда карточку закроют
  function closeCard() {
    $('card').hidden = true;
    asking = false;
    const next = afterCard;
    afterCard = null;
    if (next) next();
  }
  $('card').addEventListener('click', () => { if (!asking) closeCard(); });

  /* Проглоченная мимиком вещь: имя, ступень и что она ему даёт. */
  function loadOf(e) {
    const { item, effect: gives } = e.swallowed;
    const about = Items.describe(typeof item === 'string' ? { id: item, tier: 1, plus: 0 } : item, run.hero);
    return { name: about.name, tier: about.tier, gives: gives || '' };
  }
  function traitRow(name, { about, answer }, id) {
    const p = el('p', { className: 'trait' });
    if (id) p.append(el('img', { src: Fx.traitIcon(id), alt: '' }));
    if (name) p.append(el('b', { textContent: name + '. ' }));
    p.append(about + ' ', el('span', { textContent: answer }));
    return p;
  }
  function foeCard(e) {
    const more = [e.type === 'cocoon' ? 'ходов до жука: ' + e.cd : e.mode === 'deal' && e.type === 'anselm' ? 'просит зелье' : e.aloft ? 'на потолке' : Texts.MODES[e.mode]];
    if (show.camp) more.push(...foesView.notes(e));
    if (e.mired) more.push('в вязкой луже');
    if (e.snared) more.push('в капкане');
    if (e.dish) more.push('ест труп');
    if (e.grown) more.push('вырос, раз: ' + e.grown);
    if (e.vigil) more.push('поднимет тело, ходов: ' + e.vigil.left);
    if (e.kegs !== undefined) more.push('бочек осталось: ' + e.kegs);
    if (e.free && e.type === 'alchemist') more.push('выпил зелье');
    if (e.buff > 0) more.push('усилен');
    if (e.open) more.push(e.type === 'raider' ? 'открыта для удара, ваших ходов: ' + restOf(e) : 'открыт для удара');
    more.push(...WildFoesView.note(e, run.turn));
    if (e.bare) more.push('броня сорвана');
    if (e.steadied) more.push('толчок теперь пройдёт');
    if (e.shut) more.push('захлопнулся: стрелы почти не берут');
    if (e.spores > 0) more.push('в спорах: удары по нему с помехой');
    if (e.low) more.push('щит опущен');
    if (e.tangled) more.push('цепь запуталась');
    if (e.noWall) more.push('в стену не уйдёт');
    if (e.fear > 0) more.push('в ужасе');
    if (e.rally) more.push('бежит за подмогой');
    if (e.woundLeft > 0) more.push('истекает кровью');
    if (run.hero.mark === e.id) more.push('помечен');
    if (e.prone) more.push('лежит: ход пропустит, вплотную по нему легче попасть');
    if (e.staggered) more.push('сбит с толку: следующая атака с помехой');
    const t = e.telegraph || (e.summon && { attack: callOf(e.summon.what), in: 1 });
    const rows = active(e).map((id) => traitRow(TRAITS[id].name, TRAITS[id], id));
    if (INNATE[e.type]) rows.unshift(traitRow('', INNATE[e.type]));
    if (e.swallowed) { const { name, gives } = loadOf(e); rows.push(traitRow('Проглотил: ' + name, { about: gives, answer: '' })); }
    card({
      at: { x: e.x, y: e.y },
      warn: t ? moveOf(t.attack).name + (CALLS.has(t.attack) ? ', ходов до появления: ' : ', ходов до удара: ') + t.in + '. ' + moveOf(t.attack).answer : '',
      sprite: e.type === 'tree_mimic' ? 'tree_mimic_open' : lookOf(e), title: titled(e), extra: rows, note: more.filter(Boolean).join(', '),
      life: 'Здоровье ' + e.hp + ' из ' + e.maxHp, chance: chanceOf(e), text: (TONGUED && e.type === 'mimic' && Texts.MIMICS[e.disguise]) || Texts.ABOUT[e.type],
    });
  }
  /* Как пойдёт удар героя по этому врагу: чисто, с помехой или с преимуществом. */
  function chanceOf(e) {
    const a = aimOf(e);
    if (!a) return null;
    const why = (codes, words) => (codes || []).map((c) => words[c]).filter(Boolean).join(', ');
    const shot = run.hero.kind === 'bow' && dist(e, run.hero) > 1;
    const extra = a.feats ? featNames(a.feats) : '';
    const text = a.adv < 0 ? why(a.minus, Dice.MINUS) + ': помеха' : a.adv > 0 ? why(a.plus, Dice.PLUS) + ': преимущество' : shot ? 'выстрел чистый' : '';
    const all = [text, extra].filter(Boolean).join('. С чертой: ');
    return all ? [all[0].toUpperCase() + all.slice(1), a.adv < 0] : null;
  }
  const moveOf = (attack) => Texts.MOVES[attack] || { name: 'Удар', sign: 'готовит удар', answer: 'Уйдите с отмеченных клеток' };
  function askPit(c) {
    const [title, text] = Texts.STORY.pit;
    card({ at: c, sprite: 'pit', title, text, choices: [['Прыгнуть', () => perform({ type: 'move', x: c.x, y: c.y, confirm: true }), true], ['Остаться', () => {}]] });
  }
  function askExit() {
    const [title, text] = Texts.STORY.exit;
    card({ sprite: 'exit', title, text, choices: [['Выйти', () => perform({ type: 'descend' }), true], ['Остаться', () => {}]] });
  }
  function askDeal(e) {
    if (e.type === 'anselm') {
      const [name, words] = Texts.STORY[run.hero.potions > 0 ? 'plea' : 'plea_empty'];
      const hit = () => perform({ type: 'attack', x: e.x, y: e.y });
      const give = !near(e) ? [['Подойти', () => goTo({ x: e.x, y: e.y }), true]] : run.hero.potions > 0 ? [['Отдать зелье', () => perform({ type: 'move', x: e.x, y: e.y }), true]] : [];
      return card({ at: { x: e.x, y: e.y }, sprite: 'anselm', title: name, text: words, choices: [...give, [near(e) ? 'Ударить' : 'Выстрелить', hit]] });
    }
    const [title, text] = Texts.STORY.offer;
    if (!near(e)) {
      return card({ at: { x: e.x, y: e.y }, sprite: 'garrick', title, text, choices: [['Подойти', () => goTo({ x: e.x, y: e.y }), true], ['Выстрелить', () => perform({ type: 'attack', x: e.x, y: e.y })]] });
    }
    card({ at: { x: e.x, y: e.y }, sprite: 'garrick', title, text, choices: [['Отпустить', () => perform({ type: 'move', x: e.x, y: e.y }), true], ['Добить', () => perform({ type: 'attack', x: e.x, y: e.y })]] });
  }

  // ---------- рисунки поверх карты ----------

  let hold = null; // { cell, start }
  let paintTime = 0;

  /* Сколько ещё ходов героя Налётчица открыта. */
  const restOf = (e) => (e.type === 'raider' ? (e.winded ? 2 : 1) : 0);
  /* Отмеченные удары, которые видит герой. */
  function threats() {
    const list = show.enemies.filter((e) => e.telegraph).map((e) => {
      const { cells } = e.telegraph;
      const away = cells.length > 1 && dist(e, cells[0]) > dist(e, cells[cells.length - 1]); // стрелки рывка идут от врага
      return { ...e.telegraph, by: e, area: away ? cells.slice().reverse() : cells };
    });
    for (const e of show.enemies) if (e.summon) list.push({ attack: callOf(e.summon.what), cells: e.summon.at, area: e.summon.at, in: 1 });
    if (show.swollen.length) { // общие клетки нескольких телец отмечаем один раз
      const cells = [...new Map(show.swollen.flatMap((b) => b.cells).map((c) => [cellOf(c), c])).values()];
      list.push({ attack: 'swell', cells, area: cells, in: 1 });
    }
    if (show.dragonFire) list.push({ attack: 'dragon_fire', cells: show.dragonFire, area: show.dragonFire, in: 1 });
    return list.map((t) => ({ ...t, cells: t.cells.filter(sees) }));
  }
  function paintGround(g, box) {
    for (const c of show.infection) if (explored[cellOf(c)]) Fx.infection(g, box, c, paintTime);
    for (const c of show.goo) if (explored[cellOf(c)]) Fx.goo(g, box, c, paintTime);
    for (const c of show.acid) if (explored[cellOf(c)]) Fx.acid(g, box, c, paintTime);
    for (const e of show.enemies) if (e.type === 'alchemist' && e.free && spotted(e)) Fx.aura(g, box, e, '127,224,74', paintTime);
    for (const t of threats()) {
      Fx.telegraph(g, box, t, paintTime);
      if (t.attack === 'web' && t.cells.length && spotted(t.by)) Fx.strand(g, box, t.by, t.cells[Math.floor(t.cells.length / 2)]);
    }
    if (show.camp) { foesView.paintGround(g, box); zoneFx.paintGround(g, box); finale.paintGround(g, box); }
    if (atCamp() && show.camp.pot.threat) Fx.telegraph(g, box, { attack: 'pot_threat', cells: [show.camp.pot] }, paintTime);
    paintSwollen(g, box, true);
  }
  /* Тельце лежит под ногами: на нём могут стоять. Свободное рисуем поверх темноты, чтобы не терялось. */
  function paintSwollen(g, box, under) {
    const taken = new Set([...show.enemies.filter(spotted), show.hero].map(cellOf));
    for (const b of show.swollen) if (sees(b) && taken.has(cellOf(b)) === under) Fx.swollen(g, box, b, MapRender.tinted(view.sprites.larva, 'acid'), paintTime);
  }
  /* Цели на остаток ударов: достаёт отсюда — залитая рамка; через шаг — уголки, пунктир и клетка, куда встанет герой (красная — там опасно). */
  function paintSweep(g, box) {
    const via = new Map(sweeps.filter((q) => q.via).map((q) => [cellOf(q.via), q]));
    for (const q of via.values()) Fx.choice(g, box, q.via, paintTime, q.risky ? '226,82,63' : '127,224,208');
    for (const q of sweeps) {
      if (q.via) { Fx.lead(g, box, q.via, q); Fx.aim(g, box, q); } else Fx.choice(g, box, q, paintTime);
      if (q.hard && !targets.has(q.id)) Fx.hinder(g, box, q); // дальним стрелку рисует рамка прицела
    }
  }
  function paintOver(g, box) {
    const now = performance.now();
    paintSwollen(g, box, false);
    for (const f of show.fires) if (sees(f)) Fx.fire(g, box, f, paintTime);
    const veil = new Set([...show.enemies.filter(spotted), show.hero].map(cellOf)); // над фигурами дым реже
    for (const c of show.smoke) if (sees(c)) Fx.smoke(g, box, c, paintTime, veil.has(cellOf(c)));
    if (show.hero.unseen > 0) Fx.smoke(g, box, show.hero, paintTime, true);
    for (const p of marks.foes) if (!sees(p)) Fx.heard(g, box, p, paintTime);
    for (const p of marks.clues) Fx.clue(g, box, p);
    const marked = new Set();
    /* Знак особенности есть у каждой личинки, а большой круг света — только у ближайшей светящейся. */
    const heads = new Map();
    for (const e of show.enemies) {
      if (e.type !== 'larva' || !spotted(e) || e.alpha !== undefined) continue;
      const id = active(e)[0];
      if (id && (!heads.has(id) || dist(e, show.hero) < dist(heads.get(id), show.hero))) heads.set(id, e);
    }
    for (const e of show.enemies) if (e.type === 'larva' && spotted(e) && active(e).includes('glowing')) Fx.glow(g, box, e, heads.get('glowing') === e && Rules.LARVA.glow, paintTime);
    for (const t of threats()) {
      Fx.countdown(g, box, t, (c) => marked.has(cellOf(c)));
      for (const c of t.cells) marked.add(cellOf(c));
    }
    for (const e of show.enemies) { // «Зоркий» целится: луч и глаза поверх темноты, самого не видно
      const t = e.telegraph;
      if (!t || t.attack !== 'aim' || !t.cells.length) continue;
      const from = t.from || e;
      Fx.sight(g, box, from, t.cells, paintTime);
      if (sees(from)) continue;
      const edge = Fx.pointerAt(box, from, canvas.width, canvas.height);
      const at = edge ? { x: (edge.px - box.ox) / box.s - 0.5, y: (edge.py - box.oy) / box.s - 0.5 } : from;
      const back = edge && Math.hypot(show.hero.x - at.x, show.hero.y - at.y);
      Fx.eyes(g, box, edge ? { x: at.x + (show.hero.x - at.x) / back * 0.8, y: at.y + (show.hero.y - at.y) / back * 0.8 } : from, paintTime);
      if (edge) Fx.pointer(g, box, from, canvas.width, canvas.height, '#ffe14a');
    }
    for (const e of show.enemies) if (e.telegraph && e.telegraph.attack === 'pounce' && spotted(e) && !e.lift) Fx.arc(g, box, e, e.telegraph.cells[0], paintTime);
    const using = aiming && aiming.type !== 'push' ? aiming : null;
    const aimed = (e) => (using ? using.cells.some((c) => same(c, e)) : targets.has(e.id));
    for (const e of show.enemies) {
      if (!spotted(e) || e.fallen || e.alpha !== undefined || e.lift) continue;
      if (e.aloft) { Fx.thread(g, box, e, paintTime); continue; }
      const grub = e.type === 'larva';
      if (e.hp < e.maxHp || (e.mode === 'chase' && !grub)) Fx.health(g, box, e);
      if (e.type === 'shieldbearer') Fx.shield(g, box, e);
      if (e.traits) Fx.traits(g, box, e, active(e));
      if (show.hero.mark === e.id) Fx.mark(g, box, e);
      const hard = !using && targets.get(e.id);
      if (aimed(e) && !busy) { Fx.aim(g, box, e, hard); if (hard) Fx.hinder(g, box, e); }
      if (e.open || e.dish) Fx.opening(g, box, e, paintTime, e.open ? restOf(e) : 0);
      else if (e.staggered) Fx.stars(g, box, e, paintTime);
      else if (e.type === 'cocoon') Fx.ripening(g, box, e, e.cd, paintTime);
      else if (e.fear > 0) Fx.badge(g, box, e, '!!', '#c2a0ff');
      else if (e.mode === 'sleep') Fx.badge(g, box, e, 'z', '#a9c4e8');
      else if (e.mode === 'search' || e.mode === 'investigate') Fx.badge(g, box, e, '?', '#ffd27a');
      else if (e.type === 'blind_widow' && e.mode !== 'chase') Fx.badge(g, box, e, '?', '#ffd27a'); // пока не слышит
      else if (e.mode === 'deal' && e.type === 'anselm') Fx.plea(g, box, e);
      else if (e.mode === 'deal') Fx.badge(g, box, e, '$', '#ffd27a');
      else if (e.buff > 0) Fx.badge(g, box, e, '+', '#ffab4a');
      if ((e.mode === 'chase' && !grub) || aimed(e)) if (!show.camp || aimed(e)) Fx.pointer(g, box, e, canvas.width, canvas.height, aimed(e) ? (hard ? '#ff9a7c' : '#ffd27a') : undefined);
    }
    for (const e of show.enemies) {
      const body = e.vigil && show.corpses.find((k) => k.id === e.vigil.body);
      if (body && sees(body)) Fx.rising(g, box, body, e.vigil.left, paintTime);
    }
    if (!busy) for (const c of steps) Fx.choice(g, box, c, paintTime);
    if (!busy) paintSweep(g, box);
    if (show.hero.staggered) Fx.stars(g, box, show.hero, paintTime);
    if (show.camp) { zoneFx.paintOver(g, box); wildFoes.paintOver(g, box); foesView.paintOver(g, box); special.paintOver(g, box); allies.paintOver(g, box); finale.paintOver(g, box); paintCamp(g, box); }
    if (using && using.type !== 'zone') for (const c of using.cells) Fx.choice(g, box, c, paintTime, using.type === 'post' ? '95,149,234' : '127,224,208');
    else if (aiming && !using) {
      for (const b of spansAt(aiming.cells)) { // куда ляжет мост
        for (const c of b.cells) Fx.choice(g, box, c, paintTime, '127,224,208');
        view.drawBridge(g, box, b, 0.6);
      }
      for (const c of aiming.cells) Fx.choice(g, box, c, paintTime);
    }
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
    if (packOpen) { gesture.done = true; closePack(); }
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
      const odd = show.camp && !run.over && foesView.card(cell);
      if (odd) { Platform.buzz('tap'); view.dirty = true; return card(odd); }
      if (allyAt(cell) || potAt(cell)) { Platform.buzz('tap'); view.dirty = true; return potAt(cell) ? potCard() : campTap(cell); }
      if (near(cell)) { effect(Fx.flash([cell], '#ffd27a', 260), true); Platform.buzz('hit'); }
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
    if (gesture.moved) reseat();
    if (e.type !== 'pointerup' || gesture.moved || gesture.done) return;
    const p = toDevice(e);
    const cell = view.screenToCell(p.x, p.y);
    if (!busy && !(aiming && aiming.type !== 'use') && lookAt(p)) return;
    if (busy) { queued = () => { if (!run.hero.sweep || sweepAt(cell)) tap(cell); }; if (walk) walk = null; else afterBusy(); } else tap(cell);
  }
  /* Тап по стрелке у края: камера показывает врага за пределами экрана. */
  function lookAt(p) {
    const box = view.origin();
    if (show.camp) {
      const q = crowds(box).find((o) => Math.hypot(p.x - o.px, p.y - o.py) <= o.first.r * 2);
      if (q) { lookFrom(q.first.e); return true; }
      const way = exitsAway(box).find((o) => { const m = signSpot(box, { f: o.q, at: o.at }); return Math.hypot(p.x - m.px, p.y - m.py) <= box.s * 0.7; });
      if (way) { leadTo(way.q); return true; }
      const sign = signsAway(box).filter((o) => o.at).find((o) => { const m = signSpot(box, o); return Math.hypot(p.x - m.px, p.y - m.py) <= box.s * 0.6; });
      if (sign) { lookFrom(sign.f); hint(Texts.CAMP.signs[sign.f.sign]); return true; }
    }
    for (const e of show.enemies) {
      if (!spotted(e) || ((e.mode !== 'chase' || e.type === 'larva') && !targets.has(e.id) && !aiming)) continue;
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

  const ARROWS = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
    Numpad8: [0, -1], Numpad2: [0, 1], Numpad4: [-1, 0], Numpad6: [1, 0], ...(Combat.DIRS8 ? { Numpad7: [-1, -1], Numpad9: [1, -1], Numpad1: [-1, 1], Numpad3: [1, 1],
      Home: [-1, -1], PageUp: [1, -1], End: [-1, 1], PageDown: [1, 1], KeyY: [-1, -1], KeyU: [1, -1], KeyB: [-1, 1], KeyN: [1, 1] } : {}) };
  const HOTKEYS = { Space: 'wait', Numpad5: 'wait', KeyE: 'push', Digit1: 'secondWind', Digit2: 'actionSurge', Digit3: 'potion', KeyQ: 'stance', KeyF: 'read', KeyR: 'rest', Enter: 'descend' };
  root.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyM') return e.repeat ? undefined : muteAll();
    if (run && $('sheet').hidden && $('overlay').hidden && $('choice').hidden && $('card').hidden && brew.key(e)) return;
    if (e.code === 'Escape') {
      if (!$('sheet').hidden) closeSheet();
      else if (closeWindow && !$('choice').hidden) closeWindow();
      else { closeCard(); setAiming(null); }
      return;
    }
    if (carousel && !$('overlay').hidden && $('sheet').hidden && /^Arrow(Left|Right)$/.test(e.code)) { e.preventDefault(); return carousel.step(e.code === 'ArrowLeft' ? -1 : 1); }
    if (!run || !$('sheet').hidden || !$('overlay').hidden || !$('choice').hidden) return;
    const onButton = document.activeElement && document.activeElement.tagName === 'BUTTON';
    if (onButton && (e.code === 'Space' || e.code === 'Enter')) return; // кнопка под фокусом сама сработает
    const move = ARROWS[e.code];
    const type = HOTKEYS[e.code];
    const use = /^Digit[4-8]$/.test(e.code) && usesOf(run.hero)[e.code.slice(5) - 4];
    if (!move && !type && !use) return;
    e.preventDefault();
    if (busy) {
      if (walk) walk = null;
      else if (!e.repeat && !quiet) { rush(); dice.skip(); }
      return;
    }
    if (use) { if (!e.repeat) useItem(use.slot); return; }
    if (type) { if (!e.repeat || (type === 'wait' && !run.hero.sweep)) act(type); return; }
    if (asking && e.repeat) return;
    closeCard();
    if (!$('choice').hidden) return; // за карточкой записки открылся выбор дара
    following = true;
    const c = { x: show.hero.x + move[0], y: show.hero.y + move[1] };
    if (aiming) return aimAt(c);
    if (run.hero.freeStep) return e.repeat ? undefined : stepTo(c);
    if (run.hero.sweep) return e.repeat ? undefined : sweepTo(c);
    if (e.repeat && show.map.objects.some((o) => same(o, c) && o.blocks)) return; // удержание стрелки мебель не ломает
    if (!near(c)) return hint(Texts.REASONS.corner);
    touch(c);
  });

  // ---------- экраны ----------

  function overlay(kind, nodes) {
    carousel = null;
    $('overlay').className = kind;
    $('overlay').replaceChildren(...nodes);
    $('overlay').hidden = false;
    $('overlay').scrollTop = 0;
  }
  const bigButton = (label, onclick, primary) => el('button', { type: 'button', textContent: label, className: primary ? 'primary' : '', onclick });

  /* Читают ли новый экран вслух: фокус — на его заголовок. Первый экран игры фокус не забирает. */
  function overlayFocus() {
    const head = $('overlay').querySelector('h1');
    head.tabIndex = -1;
    head.focus({ preventScroll: true });
  }

  // ---------- выбор уровня ----------

  let shown = null;    // id уровня, чья карточка по центру
  let carousel = null; // { step(±1) }, пока открыт выбор уровня

  /* Первый экран: карусель уровней, см. levels.js. */
  function showTitle() {
    const won = Platform.readWin(); // закрыли игру между победой и её экраном
    if (won) { shown = Levels.LIST[0].id; return showOutcome(won); }
    const progress = Platform.readProgress();
    const { LIST } = Levels;
    const cards = LIST.map((level, i) => {
      const old = !!level.old && Platform.oldTrial(); // забег на прежней карте не трогаем, пока не начнут новый
      return { level, saved: old ? null : Platform.readSave(level.slot), old, node: null, hint: i > 0 && !!level.hint && !progress.won[LIST[i - 1].id] && !progress.won[level.id] };
    });
    const first = !shown && !$('overlay').childElementCount;
    if (!shown) shown = progress.last || (cards.find((c) => c.saved) || cards[0]).level.id;
    let at = LIST.findIndex((q) => q.id === shown);
    let aim = null; // куда листаем сами: карточки по пути не считаются
    for (const [i, c] of cards.entries()) c.node = levelCard(c, i, progress);
    const track = el('div', { className: 'track' }, ...cards.map((c) => c.node));
    const arrow = (way, label) => {
      const b = el('button', { type: 'button', className: way < 0 ? 'prev' : 'next', onclick: () => go(at + way) }, el('i'));
      b.setAttribute('aria-label', label);
      return b;
    };
    const [prev, next] = [arrow(-1, 'Предыдущий уровень'), arrow(1, 'Следующий уровень')];
    const dots = LIST.map((level, i) => {
      const b = el('button', { type: 'button', onclick: () => go(i) }, el('i'));
      b.setAttribute('aria-label', 'Уровень ' + (i + 1) + ': ' + level.name);
      return b;
    });
    const spoken = el('p', { className: 'spoken' });
    spoken.setAttribute('role', 'status');
    const box = el('section', { className: 'carousel' }, track, prev, next, el('div', { className: 'dots' }, ...dots), spoken);
    box.setAttribute('aria-label', 'Выбор уровня');
    box.setAttribute('aria-roledescription', 'карусель');

    const place = (i) => { const { node } = cards[i]; return node.offsetLeft - (track.clientWidth - node.offsetWidth) / 2; };
    const nearest = () => cards.reduce((best, c, i) => (Math.abs(place(i) - track.scrollLeft) < Math.abs(place(best) - track.scrollLeft) ? i : best), 0);
    function mark() {
      cards.forEach((c, i) => { c.node.inert = i !== at; });
      track.style.touchAction = ['pan-y', ...(at > 0 ? ['pan-left'] : []), ...(at < LIST.length - 1 ? ['pan-right'] : [])].join(' '); // за край не тянем: браузер принял бы это за «назад»
      dots.forEach((b, i) => { if (i === at) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
      prev.setAttribute('aria-disabled', String(at === 0));
      next.setAttribute('aria-disabled', String(at === LIST.length - 1));
      const spare = document.activeElement === prev && at === 0 ? next : document.activeElement === next && at === LIST.length - 1 ? prev : null; // крайняя стрелка прячется
      if (spare) spare.focus({ preventScroll: true });
    }
    function settle(i) {
      if (i === at) return;
      const held = cards[at].node.contains(document.activeElement);
      cards[at].node.dispatchEvent(new Event('away'));
      at = i;
      shown = LIST[i].id;
      mark();
      if (held) cards[i].node.querySelector('.primary').focus({ preventScroll: true });
      spoken.textContent = 'Уровень ' + (i + 1) + ' из ' + LIST.length + ': ' + LIST[i].name;
    }
    function go(i) {
      if (!LIST[i]) return;
      settle(i);
      aim = i;
      track.scrollTo({ left: place(i), behavior: calm.matches ? 'instant' : 'smooth' });
      check();
    }
    /* Лента остановилась. Свой же прокат браузер мог бросить на полпути (частые нажатия): тогда доводим сразу. */
    let rest = 0;
    function check() {
      clearTimeout(rest);
      rest = setTimeout(() => {
        if (!track.isConnected) return;
        const to = aim;
        aim = null;
        if (to !== null && nearest() !== to) track.scrollTo({ left: place(to), behavior: 'instant' });
        else settle(nearest());
      }, 200);
    }
    track.addEventListener('scroll', () => {
      const i = nearest();
      check();
      if (aim !== null && i !== aim) return;
      aim = null;
      settle(i);
    }, { passive: true });
    for (const kind of ['pointerdown', 'wheel']) track.addEventListener(kind, () => { aim = null; }, { passive: true }); // дальше ведёт палец
    /* Короткое смахивание браузер иногда возвращает назад: сдвинули заметно и вбок — значит, листаем. */
    let down = null;
    track.addEventListener('touchstart', (e) => { const [t] = e.touches; down = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, at } : null; }, { passive: true });
    track.addEventListener('touchend', (e) => {
      const [t] = e.changedTouches;
      if (!down || !t) return;
      const [dx, dy] = [t.clientX - down.x, t.clientY - down.y];
      if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy)) go(Math.max(0, Math.min(LIST.length - 1, down.at - Math.sign(dx))));
      down = null;
    }, { passive: true });
    track.addEventListener('click', (e) => { // край соседней карточки
      if (e.target !== track) return;
      const { left, right } = cards[at].node.getBoundingClientRect();
      if (e.clientX < left) go(at - 1); else if (e.clientX > right) go(at + 1);
    });

    overlay('title levels', [el('h1', { textContent: 'Дракошка в подземелье' }), box, el('div', { className: 'buttons pair' }, journalButton(), bigButton('Управление', openSheet))]);
    carousel = { step: (way) => go(at + way) };
    mark();
    /* Встать на свою карточку сразу и заново после поворота экрана. */
    new ResizeObserver(() => { if (track.clientWidth) { aim = null; track.scrollTo({ left: place(at), behavior: 'instant' }); } }).observe(track);
    if (!first) overlayFocus();
  }

  function levelCard({ level, saved, old, hint: early }, i, { won, best }) {
    const buttons = [];
    if (saved) {
      const text = 'Начать заново';
      const again = bigButton(text, () => {
        if (again.dataset.sure) return showKinds(level);
        again.dataset.sure = '1';
        again.textContent = 'Точно? Забег пропадёт';
      });
      buttons.push(bigButton('Продолжить: ' + level.where(saved.state), () => resume(saved), true), again);
    } else buttons.push(bigButton('Играть', () => showKinds(level), true));
    const line = (className, textContent) => el('p', { className, textContent });
    const card = el('article', { className: 'level' },
      el('div', { className: 'pic' }, levelArt(level), ...(won[level.id] ? [el('b', { textContent: 'Пройден' })] : [])),
      el('div', { className: 'about' }, line('num', 'Уровень ' + (i + 1)), el('h2', { textContent: level.name }), line('', old ? level.old : level.about),
        ...(early ? [line('hint', level.hint)] : []), ...(best[level.id] ? [line('muted', level.record(best[level.id]))] : [])),
      el('div', { className: 'buttons' }, ...buttons));
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', 'Уровень ' + (i + 1) + ' из ' + Levels.LIST.length + ': ' + level.name);
    card.addEventListener('away', () => { const b = buttons[1]; if (b && b.dataset.sure) { delete b.dataset.sure; b.textContent = 'Начать заново'; } }); // пролистнули — переспросим снова
    return card;
  }
  /* Картинка уровня из готовых рисунков: появится сразу или когда догрузятся файлы. */
  function levelArt({ art }) {
    const [W0, H0] = [270, 180];
    const canvas = el('canvas', { width: W0, height: H0 });
    canvas.setAttribute('aria-hidden', 'true');
    const g = canvas.getContext('2d');
    const files = CampArt.files();
    const coded = (name) => CampArt.NAMES.includes(name) && !files.includes(name); // файла нет, рисует код
    const find = (name) => { const q = coded(name) ? null : Scenes.pick(name); return q ? q.img : CampArt.NAMES.includes(name) ? CampArt.draw(name) : null; };
    const paint = () => {
      const [x, y] = art.at;
      const back = find(art.back);
      g.imageSmoothingEnabled = false;
      g.fillStyle = '#0d1016';
      g.fillRect(0, 0, W0, H0);
      if (back && art.mirror) {
        const w = art.mirror;
        for (let k = 0; k * w < W0; k++) {
          g.save();
          g.translate(k % 2 ? (k + 1) * w : k * w, 0);
          if (k % 2) g.scale(-1, 1);
          g.drawImage(back, x, y, w, H0, 0, 0, w, H0);
          g.restore();
        }
      } else if (back) g.drawImage(back, x, y, W0, H0, 0, 0, W0, H0);
      g.globalAlpha = art.shade[1];
      g.fillStyle = art.shade[0];
      g.fillRect(0, 0, W0, H0);
      g.globalAlpha = 1;
      if (art.glow) {
        const [gx, gy, r] = art.glow;
        const light = g.createRadialGradient(gx, gy, 0, gx, gy, r);
        light.addColorStop(0, 'rgba(255,160,70,.55)');
        light.addColorStop(1, 'rgba(255,150,60,0)');
        g.fillStyle = light;
        g.fillRect(0, 0, W0, H0);
      }
      for (const [name, fx, fy, flip, size = 1] of art.figures) {
        const img = find(name);
        if (!img) continue;
        const [w, h] = [img.naturalWidth || img.width, img.naturalHeight || img.height];
        const k = size * (w === 32 ? 2 : 1);
        g.save();
        g.translate(fx, fy);
        g.fillStyle = 'rgba(0,0,0,.35)';
        g.beginPath();
        g.ellipse(0, -2, w * k * 0.26, w * k * 0.07, 0, 0, Math.PI * 2);
        g.fill();
        if (flip) g.scale(-1, 1);
        g.drawImage(img, -w * k / 2, -h * k, w * k, h * k);
        g.restore();
      }
    };
    paint();
    Scenes.fetch([art.back, ...art.figures.map(([name]) => name)].filter((name) => !coded(name))).then(paint, () => {});
    return canvas;
  }

  /* Кем идти: нажатие сразу начинает забег. */
  const kinds = (start) => el('div', { className: 'kinds' }, ...Texts.KINDS.map(([kind, sprite, name, text]) =>
    el('button', { type: 'button', onclick: () => start(kind) }, picture(sprite), el('span', {}, el('b', { textContent: name }), el('small', { textContent: text })))));
  function showKinds(level) {
    shown = level.id;
    overlay('title', [el('p', { className: 'num', textContent: 'Уровень ' + (Levels.LIST.indexOf(level) + 1) + ': ' + level.name }), el('h1', { textContent: 'Кем пойдёте?' }), ...(level.rule ? [el('p', { textContent: level.rule })] : []),
      kinds((kind) => level.start(root.game, kind)), el('div', { className: 'buttons' }, bigButton('Назад', showTitle))]);
    overlayFocus();
  }
  /* Кнопки итогового экрана: победителя зовём на следующий уровень. */
  function endButtons(level, won) {
    const next = won ? Levels.after(level) : null;
    shown = level.id;
    return el('div', { className: 'buttons' }, ...(next ? [bigButton('Уровень ' + (Levels.LIST.indexOf(next) + 1) + ': ' + next.name, () => { shown = next.id; showTitle(); }, true)] : []),
      bigButton('Ещё раз', () => showKinds(level), !next), el('div', { className: 'pair' }, bigButton('К уровням', showTitle), journalButton()));
  }

  function showTrialEnd() {
    const { over, camp, hero, foes } = run;
    const T = Texts.CAMP.ends[over.ending] || Texts.CAMP.ends.hero;
    const won = over.result === 'win';
    closeCard();
    Platform.buzz(won ? 'good' : 'bad');
    sound(won ? 'win' : 'lose');
    const results = Array.isArray(camp.results) ? camp.results : [];
    const row = (name, value) => [el('dt', { textContent: name }), el('dd', { textContent: value })];
    const beaten = Levels.of(run).beaten(run);
    const cast = won ? FinalScenes.castOf(run) : null;
    const main = won ? FinalScenes.picture(over.ending, cast, view) : el('img', { src: drawn(over.ending === 'pot' ? 'pot_tipped' : hero.kind === 'bow' ? 'hero_bow' : 'hero'), alt: '', className: 'main', draggable: false });
    overlay((won ? 'win' : 'lose') + (over.ending === 'pot' ? ' still' : ''), [el('div', { className: 'scene' }, main), el('h1', { textContent: T.title }),
      el('p', { textContent: over.ending ? T.text + (over.ending === 'warm' && cast.past ? ' ' + T.past(cast.past.name) : '') : (Texts.DEATHS[over.cause] || 'Враги оказались сильнее') + '. ' + T.text }),
      el('dl', { className: 'score' }, ...row('Налётов отбито', beaten + ' из ' + CampView.total()), ...row('Котелок выдержал бы ещё', camp.pot.lives), ...(results.length ? row('Отметок за волны', results.reduce((n, r) => n + (r.marks || []).filter((m) => m.ok).length, 0) + ' из ' + 3 * CampView.total()) : []), ...row('Трав собрано', camp.bushes.filter((b) => b.picked).length + ' из ' + camp.bushes.length), ...row('Врагов', Math.floor(foes)), ...row('Ходов', over.turn)),
      endButtons(Levels.of(run), won)]);
  }

  function showEnding(id) {
    if (id !== game || !run.over) return;
    if (run.camp) {
      if (run.over.result !== 'win') return showTrialEnd();
      const cast = FinalScenes.castOf(run);
      if (run.over.ending === 'dark') cast.past = null; // здесь прошлого героя не видно: повторять сценку ради него незачем
      return firstTime('final_' + run.over.ending, () => { if (id === game && run && run.over) showTrialEnd(); }, cast);
    }
    const end = outcomeOf(run);
    if (end.ending !== 'cured') return showOutcome(end);
    firstTime('flight', () => { if (id === game) showOutcome(end); });
  }
  /* Всё, что нужно экрану конца: без самого забега, чтобы пережить перезагрузку. */
  function outcomeOf({ over, hero, map }) {
    const { result, ending, cause, floor, turn } = over;
    return { result, ending, cause, floor, turn, level: hero.level, kind: hero.kind, crying: !!map.secret && !map.secret.open, score: Combat.score(run) };
  }
  function showOutcome({ result, ending, cause, floor, turn, level, kind, crying, score: points }) {
    Platform.writeWin(null);
    const note = el('p', { className: 'muted', textContent: 'Этаж ' + floor + ', уровень ' + level + ', ходов: ' + turn });
    const again = endButtons(Levels.LIST[0], result === 'win');
    const score = scoreTable(points);
    closeCard();
    Platform.buzz(result === 'win' ? 'good' : 'bad');
    sound(result === 'win' ? 'win' : 'lose');
    if (result === 'win') {
      const { title, sprite, text } = Texts.ENDINGS[ending];
      return overlay('win', [el('div', { className: 'scene' }, picture(sprite, 'main')), el('h1', { textContent: title }), el('p', { textContent: text + (ending === 'left' && crying ? ' ' + Texts.CRYING + '.' : '') }), note, ...score, again]);
    }
    overlay('lose', [el('div', { className: 'scene' }, picture(kind === 'bow' ? 'hero_bow' : 'hero', 'main')), el('h1', { textContent: 'Вы погибли' }),
      el('p', { textContent: (Texts.DEATHS[cause] || 'Подземелье оказалось сильнее') + '. Это случилось на этаже ' + floor + '.' }), note, ...score, again]);
  }
  /* Счёт забега и рекорд устройства. */
  function scoreTable({ gold, floors, foes, ending, total }) {
    const S = Rules.SCORE;
    const best = Platform.readBest();
    if (total > best) Platform.writeBest(total);
    const row = (name, value, className = '') => [el('dt', { textContent: name, className }), el('dd', { textContent: value, className })];
    return [el('dl', { className: 'score' }, ...row('Золото', gold), ...row('Этажи: ' + floors, floors * S.floor), ...row('Враги: ' + foes, foes * S.foe),
      ...(ending ? row('Победа', S.ending[ending]) : []), ...row('Итог', total, 'total')),
    el('p', { className: 'muted', textContent: total > best ? 'Новый рекорд!' : 'Лучший результат: ' + best })];
  }

  // ---------- выключатели звука ----------

  /* Стоят первыми в справке: из забега это «?» и одно нажатие. */
  function soundSwitch(kind) {
    const state = el('b');
    const b = el('button', { type: 'button', onclick: () => { Sound.set(kind, !Sound.is(kind)); showSwitches(); sound('tap'); } }, Texts.SOUNDS[kind] + ': ', state);
    b.dataset.sound = kind;
    return b;
  }
  function showSwitches() {
    for (const b of document.querySelectorAll('[data-sound]')) {
      const on = Sound.is(b.dataset.sound);
      b.setAttribute('aria-pressed', String(on));
      b.querySelector('b').textContent = Texts.SOUNDS[on ? 'on' : 'off'];
    }
  }
  function muteAll() {
    const on = !(Sound.is('sounds') || Sound.is('music'));
    for (const kind of ['sounds', 'music']) Sound.set(kind, on);
    showSwitches();
    if (run) hint('Звук: ' + Texts.SOUNDS[on ? 'on' : 'off']);
  }
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('button:not([aria-disabled="true"])')) sound('tap'); }, true);

  function openSheet() {
    const close = el('button', { type: 'button', textContent: 'Закрыть', onclick: closeSheet });
    const body = el('div', {}, el('header', {}, el('h2', { textContent: 'Справка' }), close));
    body.append(el('div', { className: 'buttons' }, el('div', { className: 'switches' }, soundSwitch('sounds'), soundSwitch('music')), diaryButton()));
    if (run && run.camp) body.append(el('h3', { textContent: Levels.of(run).name }), ...Texts.CAMP.help.map((textContent) => el('p', { textContent })),
      el('h3', { textContent: 'Уровни героя' }), el('dl', {}, ...Object.entries(Texts.CAMP.levels).flatMap(([level, q]) => [el('dt', { textContent: 'Уровень ' + level }), el('dd', { textContent: (q.name ? q.name + '. ' : '') + q.text })])));
    body.append(el('h3', { textContent: 'Управление' }), el('dl', {}, ...Texts.CONTROLS.flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })])));
    body.append(el('h3', { textContent: 'Бой' }), el('p', {
      textContent: 'Каждый ваш ход враги отвечают. Ходить и бить можно в восемь сторон, но угол стены наискось не срезать. Удар: бросок к20 с прибавкой против брони. Единица на кубике: провал, у врагов тоже, чаще всего следующая атака с помехой. Подсвеченные клетки с цифрой: туда придётся удар через столько ходов, уйдите с них. Зелёная стрелка над врагом: он открыт, бейте с преимуществом. Светлая полоса у щитоносца: сторона щита, бейте с другой. Красная стрелка у края: враг за пределами экрана. Жёлтая: до него достаёт выстрел.',
    }));
    const li = (pic, name, text) => el('li', {}, pic, el('span', { textContent: name }, el('small', { textContent: text })));
    if (Combat.aim) body.append(el('h3', { textContent: 'Стрельба' }), el('p', { textContent: Texts.FAR }));
    body.append(el('h3', { textContent: 'Приёмы врагов' }), el('ul', { className: 'moves' }, ...Object.entries(Texts.MOVES).filter(([attack]) => (attack !== 'tongue' || TONGUED) && (!CALLS.has(attack) || CALLING)).map(([attack, m]) =>
      li(el('img', { src: Fx.sample(attack), alt: '' }), m.name + ' (' + m.who + ')', m.answer))));
    if (Object.keys(TRAITS).length && Content.TRAIT_ODDS && Content.TRAIT_ODDS.on !== false) { // выключенное справка не обещает
      body.append(el('h3', { textContent: 'Особые враги' }), el('p', { textContent: 'Значок слева у врага и приставка к имени. Такие враги опаснее' + (run && run.camp ? '.' : ', но дают больше опыта и золота.') }),
        el('ul', { className: 'moves' }, ...Object.entries(TRAITS).map(([id, t]) => li(el('img', { src: Fx.traitIcon(id, 84), alt: '' }), t.name, t.about + ' ' + t.answer))));
    }
    body.append(...[['Толчок', Texts.SHOVE], Texts.WIND, Texts.LEFTOVER].flatMap(([textContent, text]) => [el('h3', { textContent }), el('p', { textContent: text })]));
    const { FOUND } = Texts;
    const found = [];
    if (run && run.story.medicine) found.push(FOUND.medicine);
    if (run && run.exitOpen) found.push(FOUND.exit);
    if (run && run.map.dragon && run.map.secret && run.map.secret.open) found.push(FOUND.dragon);
    body.append(el('h3', { textContent: 'Что вокруг' }), el('ul', {}, ...[...Texts.LEGEND, ...found].map(([sprite, name, text]) => li(picture(sprite), name, text))));
    body.append(el('h3', { textContent: 'Вещи' }), el('p', { textContent: run && run.camp ? Texts.USES.replace(', на новом этаже они полные', '') + ' ' + Texts.ITEMS.whole : Texts.USES }));
    if (run && !run.over && $('overlay').hidden) {
      const level = Levels.of(run);
      const again = el('button', { type: 'button', textContent: 'Начать забег заново', onclick: () => {
        if (again.dataset.sure) { closeSheet(); return leave(() => showKinds(level)); }
        again.dataset.sure = '1';
        again.textContent = 'Точно? Этот забег пропадёт';
      } });
      body.append(el('footer', {}, el('button', { type: 'button', textContent: 'К уровням, забег сохранится', onclick: () => { closeSheet(); leave(); } }), again));
    }
    openPage('Справка', body, close);
    showSwitches();
  }
  const dot = () => { const d = el('span', { className: 'dot' }); d.setAttribute('role', 'img'); d.setAttribute('aria-label', 'есть новое'); return d; };
  const mark = (b) => { b.querySelector('.dot')?.remove(); if (Diary.hasNew(diary)) b.append(dot()); };
  const diaryButton = () => { const b = bigButton('Дневник', () => openDiary()); mark(b); return b; };

  /* На экранах титула и конца забега: точку снимет openDiary. */
  const journalButton = () => { const b = diaryButton(); b.dataset.diary = '1'; return b; };

  function openDiary(id = 'story') {
    const seen = Platform.readScenes();
    const films = Scenes.ORDER.map((film) => ({ id: film, known: !!seen[film] }));
    const all = [...Diary.sections(diary), { id: 'scenes', title: Texts.SCENES.tab, note: films.filter((f) => f.known).length + ' из ' + films.length, isNew: false, rows: films }];
    const close = el('button', { type: 'button', textContent: 'Закрыть', onclick: closeSheet });
    const tabs = el('div', { className: 'tabs' }, ...all.map((s) => {
      const b = el('button', { type: 'button', onclick: () => openDiary(s.id) }, s.title, ...(s.isNew && s.id !== id ? [dot()] : []), el('small', { textContent: s.note.replace(' из ', '/') }));
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(s.id === id));
      return b;
    }));
    tabs.setAttribute('role', 'tablist');
    const p = (textContent, className = '') => el('p', { textContent, className });
    const news = (r) => (r.isNew ? [dot()] : []);
    const noteRow = (r, n) => (r.known
      ? el('li', { className: 'note' }, el('b', { textContent: (id === 'story' ? n + 1 + '. ' : '') + r.title }), ...news(r), p(r.text))
      : el('li', { className: 'note blank' }, n + 1 + '. ' + Texts.DIARY.blank));
    const foeRow = (r) => {
      const box = el('div', {}, el('b', { textContent: r.name }), ...news(r), el('small', { textContent: r.floors + (r.state === 'hidden' ? '' : `. Побеждено: ${r.beaten}. Погубил вас: ${r.lost}`) }));
      if (r.line) box.append(p(r.line));
      if (r.moves) box.append(p(r.moves), p(r.answer, 'answer'));
      else if (r.state === 'met') box.append(p(Texts.DIARY.locked, 'muted'));
      return el('li', { className: r.state }, picture(r.sprite), box);
    };
    const filmRow = (f) => (f.known
      ? el('li', { className: 'film' }, el('b', { textContent: Texts.SCENES.names[f.id] }), bigButton(Texts.SCENES.watch, () => watch(f.id, run ? run.hero.kind : seen[f.id])))
      : el('li', { className: 'film blank' }, Texts.SCENES.blank));
    const now = all.find((s) => s.id === id);
    const isNotes = id === 'story' || id === 'notes';
    const list = now.rows.length ? el('ul', { className: 'diary' }, ...now.rows.map(id === 'scenes' ? filmRow : isNotes ? noteRow : foeRow)) : p(Texts.DIARY.empty, 'muted');
    openPage('Дневник', el('div', {}, el('header', {}, el('h2', { textContent: 'Дневник' }), close), tabs, list), close);
    diary = Diary.seen(diary, id);
    Platform.writeDiary(diary);
    mark($('menu'));
    const old = $('overlay').querySelector('[data-diary]');
    if (old) mark(old);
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
    const need = CampView.nextXp(run);
    return [
      ['Здоровье', hero.hp + ' из ' + hero.maxHp], ['Защита', s.ac],
      ['Попадание', signed(s.hit)],
      ['Урон', Texts.dice(s.damage)],
      ['Крит с', CampView.byLevel(Rules.HERO.critFrom, hero.level)], ['Ударов за ход', s.attacks || '?'], ...(hero.level > 8 ? [['Мастерство', signed(s.proficiency)]] : []),
      ['Дальность', s.range], ['Сила', signed(s.str)], ['Ловкость', signed(s.dex)], ['Телосложение', signed(s.con)],
      ['Кости лечения', hero.hitDice + ' по к' + Rules.HERO.hitDie], ['Опыт', need ? Math.floor(hero.xp) + ' из ' + need : Math.floor(hero.xp) + ', уровень высший'],
    ];
  }

  /* Умения: второе дыхание, остаток ударов — когда удар за ход не один, и умения уровней выше восьмого. */
  function skills(hero) {
    const list = Object.entries(Texts.CAMP.levels).filter(([level, q]) => q.name && hero.level >= level);
    const { gear } = hero;
    const many = Rules.HERO.attacks[hero.level] > 1 || Object.values(gear).some((it) => it && (Rules.ITEMS[it.id].extra || Rules.ITEMS[it.id].second));
    const all = [Texts.WIND, ...(many ? [Texts.LEFTOVER] : []), ...list.map(([, q]) => [q.name, q.text])];
    return [el('h3', { textContent: 'Умения' }), el('div', { className: 'feats' }, ...all.map(([name, text]) => el('p', {}, el('b', { textContent: name }), text)))];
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
      el('h3', { textContent: 'Вещи' }), el('div', { className: 'gear' }, ...Object.keys(Items.SLOTS).map((slot) => itemRow(hero.gear[slot], hero, slot, true))),
      ...(run.camp && run.camp.moss ? [el('h3', { textContent: 'В сумке' }), el('div', { className: 'gear' }, el('div', { className: 'moss' }, el('img', { src: drawn('item_moss'), alt: '' }), el('span', {}, el('b', { textContent: Texts.CAMP.moss[0] }), el('small', { textContent: Texts.CAMP.moss[1] }))))] : []),
      el('h3', { textContent: 'Черты' }), el('div', { className: 'feats' }, ...(hero.feats.length
        ? hero.feats.map((id) => el('p', {}, el('b', { textContent: Items.FEATS[id].name }), aboutFeat(Items.FEATS[id].text)))
        : [el('p', { className: 'muted', textContent: 'Пока нет. Первая на уровне ' + Rules.HERO.featLevels[0] })])),
      ...skills(hero),
      el('h3', { textContent: 'Показатели' }), el('dl', { className: 'facts' }, ...factsOf(hero).flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })])));
    openPage('Герой', body, close);
  }
  function closeSheet() { $('sheet').hidden = true; $('sheet').replaceChildren(); }
  $('heroButton').onclick = () => { $('heroButton').blur(); openHero(); };
  $('menu').onclick = () => { $('menu').blur(); openSheet(); };

  // ---------- забег ----------

  /* seen — разведанные клетки; null — забег только начат. */
  function enter(state, seen, saidOn, marks = {}) {
    game++;
    measure(state.map);
    const known = seen || new Uint8Array(W * H);
    for (const t of [...tweens]) t.end();
    run = state;
    remember(null, []);
    talked = saidOn;
    busy = false;
    walk = queued = swing = hold = heroAct = null;
    heroHurt = -1e9;
    flying = [];
    aiming = null;
    tipped = new Set(marks.tipped);
    carrying = false;
    air = home = null;
    wave = earned = { ...CampView.freshMarks(), ...marks.wave };
    chosen = CampView.LANDS[marks.chosen] ? marks.chosen : null;
    signs = new Set();
    covered = false;
    fogs = Object.fromEntries(Object.entries(marks.fogs || {}).map(([id, f]) => [id, { explored: Uint8Array.from(f.explored, Number), noted: new Map(f.noted), tipped: new Set(f.tipped) }]));
    zoneFx.told = marks.taught;
    closeWindow = null;
    /* В старых сохранениях пометок нет: там мимик ещё не умел прятаться заново, и разведанный значит увиденный. */
    noted = new Map(marks.noted || run.enemies.filter((e) => e.disguised && known[cellOf(e)]).map((e) => [e.id, cellOf(e)]));
    show = copy(run);
    explored = known;
    $('log').replaceChildren();
    $('fade').classList.remove('on');
    closePack();
    allies.hide();
    $('hint').classList.remove('on');
    afterCard = null;
    closeCard();
    closeChoice();
    $('heroButton').replaceChildren(heroPicture(run.hero));
    enterScene();
    if (run.camp) campPictures();
    view.draw(0); // негодная карта упадёт здесь, до закрытия заставки
    refresh();
    $('overlay').hidden = true;
    if (run.choices.length) showChoice();
  }
  function begin(seed, kind = 'sword') {
    enter(Combat.createRun(seed || String(Math.floor(100000 + Math.random() * 900000)), { kind, known: Diary.known(diary) }), null, []);
    save();
    firstTime('intro', () => started(kind));
  }
  function beginTrial(seed, kind = 'sword') {
    enter(Combat.createRun(seed || String(Math.floor(100000 + Math.random() * 900000)), { kind, level: 'camp', fallen: Platform.readFallen(), name: Texts.SCENES.who.hero }), null, []);
    log('Отбейте пять налётов, берегите котелок');
    save();
    firstTime('camp_start', () => {}); // под ней уже ждёт выбор черты
  }
  /* К выбору уровня посреди забега: он уже записан, а показ прерываем. */
  function leave(then = showTitle) {
    brew.close();
    game++;
    for (const t of [...tweens]) t.end();
    busy = false;
    walk = queued = null;
    run = null;
    closeCard();
    closeChoice();
    then();
  }
  function started(kind) {
    log('Вы спускаетесь в подземелье');
    if (kind === 'bow' && Combat.aim) log('Дальше 3 клеток выстрел с помехой: подходите ближе');
    log(kind === 'bow' ? 'Тап по врагу: выстрелить' : 'Тап: идти. Тап по врагу рядом: ударить');
    banner('Этаж 1', 'Найдите лестницу вниз');
  }
  function resume(saved) {
    try {
      Platform.noteLevel(Levels.of(saved.state).id);
      enter(saved.state, Uint8Array.from(saved.explored, Number), Array.isArray(saved.talked) ? saved.talked : [], saved);
      log('Забег продолжается');
    } catch (error) {
      run = null;
      Platform.clearSave(Levels.of(saved.state).slot);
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
    if (soar(time, Math.min(1, Math.max(0, now - lastFrame) / 1000)) && (still() || (airborne() && now - lastPaint > 24))) view.dirty = true;
    moveCamera(now, lastFrame);
    lastFrame = now;
    if (covered) return; // под плашкой рисовать нечего
    /* Движение — каждый кадр; одни надписи и реплики — реже; покой и ожидание кубиков — раз в 90 мс. */
    let rest = calm.matches ? Infinity : 90;
    for (const fx of effects) rest = Math.min(rest, fx.rest || 0);
    for (const t of tweens) if (!t.still) rest = 0;
    if (view.dirty || hold || rest === 0 || now - heroHurt < HURT_MS || now - lastPaint > rest) {
      lastPaint = now;
      paintTime = calm.matches ? 0 : now;
      Fx.arrows.length = 0;
      view.draw(paintTime);
    }
  }

  new ResizeObserver(() => { view.resize(); if (run) { following = true; reseat(); } }).observe(canvas); // поле стало другим: и окнам место другое
  buttons.speed.text.textContent = SPEEDS[speed][0];
  view.resize();
  Platform.initTelegram();
  showTitle();
  root.requestAnimationFrame(frame);
  /* Рисунки сценок — после первого экрана и того, что нужно самой игре. */
  const ahead = () => setTimeout(() => Scenes.preload(), 300);
  if (document.readyState === 'complete') ahead(); else root.addEventListener('load', ahead, { once: true });

  /* Для проверок из консоли и автотестов. */
  root.game = {
    view, stats, play: (events) => play(events, game), tap, act, useItem, perform, begin, beginTrial, campTap, strikeAt, get aiming() { return aiming; },
    load(state) { enter(state, null, []); },
    get run() { return run; }, get show() { return show; }, get busy() { return busy; },
    get visible() { return visible; }, get explored() { return explored; }, get fogs() { return fogs; }, get goal() { return goalNow; }, leadTo, openChart, brew,
  };
})(window);
