/* Показ Марты, Осипа и каменной гряды (src/camp-allies.js) и их временные рисунки. Глобал: AlliesView. Правил здесь нет.
 * Подключать после fx.js, texts.js и biome-art.js, до game.js.
 *
 * create(d) → для game.js; d — его функции и геттеры (show, run, aiming, time).
 *   shows               показ событий: вливается в SHOW
 *   look(a)             имя рисунка союзника; pose(a) — рисунок удара; words(a) — слова карточки (Texts.CAMP[a.id])
 *   aid(ev)             строки о подмоге для окна итога волны; ev — wave_help
 *   progress()          счёт подмоги к ближайшей волне для карточки котелка
 *   plan(a, at)         прибавка к выбору поста: у Осипа — где встанет гряда; confirm(aiming, c) — новый выбор, пока касание не повторили, иначе null
 *   falls(ev), rises(ev)  сбит с ног и поднялся: фигура валится набок, плашка с портретом; reset() — новый ход, skip() — касание
 *   lie(a)              как рисовать падающего и лежащего; paintDown(g, box) — чашка над лежащим и значок у края, если он за экраном
 *   paintOver(g, box)   отметки камней, проход и показ гряды */
(function (root) {
  'use strict';

  const { Combat, Texts, Fx, CampArt, CampView, RollsView, Camp } = root;
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const T = () => Texts.CAMP;
  const GAP = '143,240,176';
  const ROCK = '216,196,160';

  function create(d) {
    const POSE = { osip: '_cast' };
    let shown = 0; // в какой волне гряду уже показали
    const look = (a) => a.type + (a.down ? '_down' : '');
    const pose = (a) => a.type + (POSE[a.id] || '_attack');
    const words = (a) => T()[a.id] || T().tikhon;
    const ridges = () => (d.show.camp && d.show.camp.ridges) || [];
    const known = (cells) => cells.some((c) => d.known(c));
    const face = (a, to) => { if (to.x !== a.x) a.left = to.x < a.x; };
    const cast = (id) => { const a = d.ally(id); if (a) d.strike(a); return a; };
    const drop = (id) => { d.show.camp.ridges = ridges().filter((r) => r.id !== id); };
    const stone = (p) => d.show.map.objects.find((o) => o.type === 'stone_ridge' && same(o, p));

    // ---------- события ----------

    const shows = {
      wave_help() {}, // показало окно итога волны
      async ally_come(ev) {
        d.show.camp.allies.push({ ...d.run.camp.allies.find((a) => a.id === ev.id), x: ev.x, y: ev.y, down: false });
        d.look();
        const { came } = T()[ev.id];
        d.banner(came, T().aid.arrived);
        d.log(came + '. ' + T().aid.arrived, 'good');
        d.sound('magic');
        d.buzz('good');
        await d.glance(ev, () => d.effect(Fx.ring({ x: ev.x, y: ev.y }, 1.4, '#8ff0b0', 900)));
      },
      async ally_shot(ev) {
        const a = d.ally(ev.id);
        if (!a) return;
        face(a, ev.to);
        d.strike(a);
        d.effect(Fx.arrow({ ...ev.from }, { ...ev.to }, d.ms(130)));
        d.sound('arrow_shot', d.loudness(a));
        await d.pause(90);
      },
      ally_push(ev) {
        const a = cast(ev.id);
        if (!a) return;
        face(a, ev.to);
        d.effect(Fx.ring({ x: a.x, y: a.y }, 1.3, '#e8dcb0', 420));
        d.say(a, T().osip.whistle, '#ffe9a8', 0.4);
        d.sound('push', d.loudness(a));
      },
      async ridge_mark(ev) {
        d.show.camp.ridges = [...ridges(), { id: ev.id, cells: ev.cells, gap: ev.gap, up: false, falls: null }];
        cast('osip');
        d.log(T().ridge.mark);
        d.sound('magic', 0.6);
        const dust = () => { if (known(ev.cells)) for (const c of ev.cells) d.effect(Fx.burst({ ...c }, ['#d8c4a0', '#8d8472'], 5, 0.5)); };
        const { n } = d.show.camp.raid;
        const { hero } = d.show;
        const first = shown !== n; // первую гряду волны камера показывает, если она в стороне
        shown = n;
        if (first && d.atCamp() && Math.max(Math.abs(hero.x - ev.gap.x), Math.abs(hero.y - ev.gap.y)) > 4) await d.glance(ev.gap, dust);
        else dust();
        await d.pause(120);
      },
      async ridge_rise(ev) {
        drop(ev.id);
        d.show.camp.ridges = [...ridges(), { id: ev.id, cells: ev.cells, gap: ev.gap, up: true, falls: null }];
        d.show.map.objects = d.bare(ev.cells).concat(ev.cells.map((c) => ({ type: 'stone_ridge', ...c, blocks: true, opaque: false, ridge: ev.id })));
        cast('osip');
        d.look();
        d.log(T().ridge.rise, 'good');
        d.sound('break_stone');
        if (known(ev.cells)) {
          for (const c of ev.cells) d.effect(Fx.burst({ ...c }, ['#aaaaac', '#818389', '#5a5c62'], 9, 0.8));
          d.shake(3);
        }
        await d.pause(160);
      },
      ridge_shake(ev) {
        for (const r of ridges()) if (r.id === ev.id) for (const c of r.cells) { const o = stone(c); if (o) o.crack = true; }
        d.look();
        d.log(T().ridge.shake(ev.left), 'bad');
        d.sound('collide');
      },
      async ridge_fall(ev) {
        drop(ev.id);
        const seen = known(ev.cells);
        d.show.map.objects = d.show.map.objects.filter((o) => !(o.type === 'stone_ridge' && ev.cells.some((c) => same(c, o))));
        d.look();
        d.log(T().ridge[ev.why] || T().ridge.end, ev.why === 'down' ? 'bad' : '');
        if (!seen || !ev.cells.length) return;
        for (const c of ev.cells) d.effect(Fx.burst({ ...c }, ['#818389', '#5a5c62'], 7, 0.7));
        d.sound('break_stone', 0.6);
        await d.pause(100);
      },
      async ridge_crack(ev) {
        const o = stone(ev);
        if (o) o.crack = true;
        d.look();
        const at = { x: ev.x, y: ev.y };
        if (!d.known(at)) return;
        d.effect(Fx.burst(at, ['#ffb08a', '#818389'], 8, 0.6));
        d.sound('collide');
        d.log(T().ridge.crack, 'bad');
        await d.pause(90);
      },
    };

    // ---------- падение ----------

    const FLAT = 1.42; // поворот лежащего
    const plate = d.el('div', { id: 'fallen' });
    plate.setAttribute('role', 'status');
    d.stage.append(plate);
    let felled = []; // кто упал за этот ход
    let timer = 0;
    const lie = (a) => { const k = a.fall === undefined ? (a.down ? 1 : 0) : a.fall; return !k ? null : a.fall === undefined ? { look: look(a), flip: false, lying: true, dy: 0.05 } : { look: a.type, tilt: FLAT * k, lying: true, dy: 0.12 * k }; }; // пока падает — валится набок, упал — свой рисунок лёжа
    const hide = () => { clearTimeout(timer); plate.classList.remove('on'); };
    function announce(time) {
      const ids = felled.map((a) => a.id);
      plate.replaceChildren(d.el('span', { className: 'faces' }, ...felled.map((a) => d.el('img', { src: d.drawn(a.type), alt: '' }))),
        d.el('span', {}, d.el('b', { textContent: CampView.fell(ids) }), d.el('small', { textContent: T().rise })));
      plate.classList.add('on');
      d.seat(plate, felled.map((a) => ({ x: a.x, y: a.y })));
      clearTimeout(timer);
      timer = setTimeout(hide, time);
    }
    async function falls(ev) {
      const a = d.ally(ev.id);
      if (!a) return;
      const time = RollsView.fallTime(felled.length, d.quick());
      felled.push(a);
      const at = { x: a.x, y: a.y };
      d.log(CampView.fell([ev.id]) + '. ' + T().rise, 'bad');
      d.sound('collide');
      d.buzz('hurt');
      announce(time.plate);
      if (time.hitch) await d.pause(time.hitch);
      a.fall = 0;
      a.down = true;
      d.look();
      await d.tween(time.drop, (t) => { a.fall = t < 0.75 ? (t / 0.75) ** 2 : 1 - 0.09 * Math.sin((t - 0.75) * 4 * Math.PI); }); // ударился и качнулся
      delete a.fall;
      d.effect(Fx.burst({ x: at.x, y: at.y + 0.25 }, ['#b09a78', '#7d6a55', '#d8c4a0'], 16, 0.9));
      if (time.hold) await d.pause(time.hold);
    }
    function rises(ev) {
      const a = d.ally(ev.id);
      if (!a) return;
      Object.assign(a, { down: false, hp: ev.hp, fall: 1 });
      d.look();
      d.sound('magic');
      d.effect(Fx.ring({ x: a.x, y: a.y }, 1.3, '#8ff0b0', 700));
      d.log(Camp.NAMES[ev.id] + ' снова на ногах', 'good');
      d.fly(d.tween(260, (t) => { a.fall = 1 - t * t * (3 - 2 * t); }).then(() => { delete a.fall; }));
    }
    function paintDown(g, box) {
      if (!d.atCamp()) return;
      for (const a of d.show.camp.allies) {
        if (!a.down || a.type === 'drake') continue;
        const at = d.edge(box, a);
        if (!at) { if (a.fall === undefined) Fx.cup(g, box, a); continue; }
        const turn = Math.atan2(at.y - at.py, at.x - at.px);
        const k = box.s * 0.78;
        const [x, y] = [at.px - Math.cos(turn) * box.s * 0.6, at.py - Math.sin(turn) * box.s * 0.6];
        Fx.crowd(g, box, at, a, 1, '#5f95ea');
        g.save();
        g.fillStyle = '#0d0a0d';
        g.fillRect(x - k / 2 - box.px, y - k / 2 - box.px, k + box.px * 2, k + box.px * 2);
        g.fillStyle = '#5a1418';
        g.fillRect(x - k / 2, y - k / 2, k, k);
        g.translate(x, y);
        g.rotate(FLAT);
        g.drawImage(d.sprite(a.type), -k / 2, -k / 2, k, k);
        g.restore();
      }
    }

    // ---------- итог волны ----------

    function aid(ev) {
      if (!ev || ev.kind !== 'wave_help' || (!ev.came && !ev.next)) return [];
      const { el } = d;
      const A = T().aid;
      const row = ({ id, ok, run }) => el('li', { className: ok ? 'ok' : '' }, el('span', { textContent: A.marks[id] }), el('b', { textContent: A.run(Math.min(2, run)) }));
      return [el('h3', { textContent: A.title }), el('ul', { className: 'aid' }, ...ev.marks.map(row)), el('p', { className: 'aid', textContent: ev.came ? A.came : A[ev.next] })];
    }

    /* В карточке котелка: что уже выполнено к этой волне и сколько волн подряд до неё. Оба пришли — пусто. */
    function progress() {
      const list = d.run.camp.raid.active ? null : CampView.help(d.run); // в налёт — отметки в строке цели
      if (!list) return [];
      const { el } = d;
      const A = T().aid;
      const row = ({ id, ok, run }) => el('li', { className: ok ? 'ok' : '' }, el('span', {}, A.now[id] + ': ', el('b', { textContent: A.state[id][ok ? 0 : 1] })), el('small', { textContent: A.streak + run }));
      return [el('div', { className: 'aid' }, el('h3', { textContent: A.title }), el('ul', {}, ...list.map(row)), el('p', { textContent: A.rule }))];
    }

    // ---------- «Встать здесь» ----------

    const plan = (a, at = a.post) => (a.id === 'osip' ? { spot: { x: at.x, y: at.y }, ridge: Combat.ridge(d.run, at.x, at.y) } : {});
    function confirm(was, c) {
      if (was.ally !== 'osip') return null;
      if (same(was.spot, c)) { d.follow(); return null; }
      const next = { ...was, ...plan({ id: 'osip' }, c) };
      if (next.ridge && ![c, next.ridge.gap, ...next.ridge.cells].every(d.inView)) d.lookFrom({ x: (c.x + next.ridge.gap.x) / 2, y: (c.y + next.ridge.gap.y) / 2 }); // чтобы были видны и пост, и камни
      return { ...next, say: next.ridge ? T().ridge.here : T().ridge.none };
    }

    // ---------- отметки на карте ----------

    function stones(g, box, cells, alpha) {
      const pic = d.sprite('stone_ridge');
      if (!pic) return;
      const { s, ox, oy } = box;
      g.save();
      g.globalAlpha = alpha;
      g.imageSmoothingEnabled = false;
      for (const c of cells) g.drawImage(pic, ox + (c.x - 0.1) * s, oy + (c.y - 0.2) * s, s * 1.2, s * 1.2);
      g.restore();
    }
    /* Проход: зелёные уголки, клетку не закрашивают. */
    function gate(g, { s, ox, oy, px }, c) {
      const [x, y, k] = [ox + c.x * s, oy + c.y * s, s * 0.26];
      g.save();
      for (const [w, color] of [[px * 3.5, '#0d0a0d'], [px * 2, 'rgb(' + GAP + ')']]) {
        g.strokeStyle = color;
        g.lineWidth = w;
        g.beginPath();
        for (const [a, b, u, v] of [[0, 0, 1, 1], [1, 0, -1, 1], [0, 1, 1, -1], [1, 1, -1, -1]]) {
          g.moveTo(x + a * s + u * k, y + b * s);
          g.lineTo(x + a * s, y + b * s);
          g.lineTo(x + a * s, y + b * s + v * k);
        }
        g.stroke();
      }
      g.restore();
    }
    function paintOver(g, box) {
      if (!d.atCamp()) return;
      const { aiming } = d;
      for (const r of ridges()) {
        if (d.known(r.gap)) gate(g, box, r.gap);
        if (r.up) continue;
        const cells = r.cells.filter(d.known);
        for (const c of cells) Fx.choice(g, box, c, d.time, ROCK);
        stones(g, box, cells, 0.45);
        for (const c of cells) CampArt.title(g, '1', box.ox + (c.x + 0.82) * box.s, box.oy + (c.y + 0.2) * box.s, box.s * 0.34, '#fff0c8');
      }
      if (!aiming || !aiming.spot) return;
      Fx.flag(g, box, aiming.spot, '#5f95ea');
      if (!aiming.ridge) return;
      for (const c of aiming.ridge.cells) Fx.choice(g, box, c, d.time, ROCK);
      stones(g, box, aiming.ridge.cells, 0.7);
      gate(g, box, aiming.ridge.gap);
    }

    return { shows, look, pose, words, aid, progress, plan, confirm, paintOver, falls, rises, lie, paintDown, reset: () => { felled = []; }, skip: () => { if (plate.classList.contains('on')) { clearTimeout(timer); timer = setTimeout(hide, 250); } }, hide, look, pose, words, aid, plan, confirm, paintOver };
  }

  // ---------- рисунки: 64x64, лицом влево, как Тихон; свет сверху слева ----------

  const item = (name, draw) => CampArt.pen.item(name, draw);
  const SKIN = ['#8a5238', '#c98a62', '#eab98c', '#f8d8b0'];
  const CLOAK = ['#123a30', '#1f6450', '#33917a', '#66c4a4'];
  const HAIR = ['#5a2412', '#934020', '#c86430', '#eb9450'];
  const ROBE = ['#2c2748', '#463e74', '#665ba4', '#9489d0'];
  const SCARF = ['#7a1c18', '#b83428', '#e25c3c', '#f79a64'];
  const BEARD = ['#6e6a72', '#a09ca4', '#cfccd2', '#f2f0f4'];
  const BOOT = ['#241812', '#3f2a1c', '#5f402a', '#86603e'];
  const WOOD = ['#4a2e18', '#73491f', '#9c6a30', '#c49250'];
  const STONE = ['#37383e', '#5a5c62', '#818389', '#b4b4b6'];
  const face = (p, x, y) => {
    p.ball(x, y, 7, 7, SKIN, 0.04);
    p.rect(x - 5, y - 1, 2, 3, '#20161a');
    p.rect(x + 1, y - 1, 2, 3, '#20161a');
  };
  const bow = (p, x, y, pull) => {
    p.vein([[x + 6, y - 21], [x, y - 13], [x - 2, y], [x, y + 13], [x + 6, y + 21]], 3.4, 3.4, WOOD);
    p.line(x + 6, y - 20, x + 6 + pull, y, '#f2ead8', 1);
    p.line(x + 6 + pull, y, x + 6, y + 20, '#f2ead8', 1);
  };
  function marta(p, pull) {
    p.shade(34, 59, 17, 4);
    p.limb(38, 14, 50, 32, 7, 3, HAIR); // коса по ветру
    p.poly([[27, 26], [43, 25], [54, 55], [44, 58], [24, 57]], CLOAK[0]);
    p.limb(28, 46, 27, 57, 7, 7, BOOT);
    p.limb(38, 46, 39, 57, 7, 7, BOOT);
    p.ball(33, 37, 10, 13, CLOAK, 0.06);
    p.limb(44, 28, 49, 53, 9, 11, CLOAK);
    p.rect(24, 41, 18, 3, '#7a4a24');
    p.rect(31, 41, 4, 3, '#f0cd6a');
    p.limb(43, 21, 51, 36, 7, 7, WOOD); // колчан
    for (const [x, y] of [[40, 15], [44, 13], [47, 17]]) { p.line(x, y, x + 3, y + 7, '#e8dcc0', 1.5); p.rect(x - 1, y - 2, 3, 4, '#e25c3c'); }
    p.ball(33, 16, 10, 10, HAIR, 0.08);
    face(p, 30, 19);
    p.poly([[22, 14], [30, 7], [41, 9], [42, 15], [32, 13]], HAIR[2]);
    p.rect(26, 23, 5, 1, '#8a3428'); // улыбка
    bow(p, 13, 34, pull);
    if (pull) {
      p.line(3, 34, 28, 34, '#e8dcc0', 2);
      p.poly([[1, 34], [7, 30], [7, 38]], '#dfe6ec');
      p.limb(38, 30, 26, 34, 6, 5, CLOAK);
      p.ball(25, 34, 3, 3, SKIN, 0);
    } else p.limb(39, 31, 31, 39, 6, 5, CLOAK);
    p.limb(26, 31, 13, 34, 6, 5, CLOAK);
    p.ball(12, 34, 3.2, 3.2, SKIN, 0);
  }
  function osip(p, up) {
    p.shade(34, 59, 17, 4);
    p.poly([[25, 27], [43, 27], [50, 58], [20, 58]], ROBE[1]);
    p.limb(29, 30, 25, 55, 9, 10, ROBE);
    p.limb(39, 30, 43, 55, 9, 11, ROBE);
    p.limb(34, 30, 34, 56, 12, 12, ROBE);
    p.rect(20, 55, 30, 2, '#c49250');
    p.ball(33, 17, 9, 10, BEARD, 0.06);
    face(p, 31, 18);
    p.ball(31, 27, 7, 7, BEARD, 0.22);
    p.poly([[21, 12], [43, 12], [40, 7], [33, 3], [25, 6]], ROBE[2]); // шапка
    p.rect(20, 11, 24, 3, '#c49250');
    p.limb(24, 28, 43, 28, 7, 7, SCARF);
    p.limb(42, 29, 48, 46, 6, 7, SCARF);
    for (const x of [45, 48, 51]) p.rect(x, 47, 2, 4, '#f79a64');
    p.line(31, 31, 30, 38, '#f2ead8', 1); // свисток на шнурке
    if (!up) { p.rect(27, 37, 7, 4, '#ffdd7a'); p.rect(28, 38, 2, 2, '#6a430f'); }
    if (up) {
      p.limb(12, 6, 16, 40, 4, 4, WOOD);
      p.glow(12, 7, 13, '#ffe9a8', 0.8);
      p.ball(12, 7, 5, 5, ['#c98a20', '#ffd75c', '#fff6cc'], 0);
      p.limb(27, 33, 15, 25, 7, 5, ROBE);
      p.ball(14, 24, 3.4, 3.4, SKIN, 0);
      p.limb(41, 33, 28, 24, 7, 5, ROBE);
      p.ball(26, 24, 3, 3, SKIN, 0);
      p.rect(20, 22, 7, 4, '#ffdd7a'); // свистит
      for (const [x, y] of [[4, 48], [9, 54], [3, 57]]) p.ball(x + 2, y, 3, 2.5, STONE, 0.1);
    } else {
      p.limb(13, 13, 14, 59, 4, 4, WOOD);
      p.ball(13, 11, 5, 5, STONE, 0.12);
      p.rect(11, 8, 2, 2, '#ffe9a8');
      p.limb(27, 33, 15, 37, 7, 5, ROBE);
      p.ball(14, 37, 3.4, 3.4, SKIN, 0);
    }
  }
  const wall = (p, crack) => {
    p.shade(32, 56, 29, 6);
    p.ball(14, 43, 13, 15, STONE, 0.14);
    p.ball(50, 42, 13, 16, STONE, 0.14);
    p.ball(32, 31, 16, 25, STONE, 0.12);
    p.ball(25, 50, 11, 9, STONE, 0.12);
    p.ball(42, 52, 10, 7, STONE, 0.12);
    for (const [x, y, w] of [[23, 13, 10], [6, 32, 8], [46, 29, 8], [20, 44, 7]]) { p.rect(x, y, w, 3, '#6f9a4c'); p.rect(x + 1, y, w - 3, 1, '#a4c870'); }
    if (!crack) return;
    for (const line of [[[35, 8], [29, 20], [36, 30], [28, 42], [33, 57]], [[36, 30], [48, 36], [52, 52]], [[29, 20], [18, 34], [10, 50]]]) {
      p.vein(line, 4, 3, ['#14100f']);
      for (const [x, y] of line.slice(1, -1)) p.rect(x + 1, y + 1, 2, 2, '#e0b890');
    }
  };
  item('guard_marta', (p) => marta(p, 0));
  item('guard_marta_attack', (p) => marta(p, 14));
  item('guard_marta_down', (p) => {
    p.shade(33, 58, 25, 4);
    p.limb(40, 48, 14, 55, 8, 7, BOOT);
    p.limb(42, 52, 22, 58, 8, 7, BOOT);
    p.ball(42, 43, 11, 13, CLOAK, 0.06);
    p.limb(49, 36, 54, 55, 9, 11, CLOAK);
    p.limb(45, 24, 54, 42, 7, 3, HAIR);
    p.ball(40, 24, 10, 10, HAIR, 0.08);
    face(p, 37, 28);
    p.rect(31, 26, 4, 3, SKIN[2]);
    p.rect(31, 28, 3, 1, '#20161a');
    p.limb(37, 40, 27, 47, 6, 5, CLOAK);
    p.ball(26, 47, 3, 3, SKIN, 0);
    p.vein([[2, 47], [10, 52], [24, 53], [33, 48]], 3, 3, WOOD);
    p.line(3, 47, 33, 48, '#f2ead8', 1);
  });
  item('guard_osip', (p) => osip(p, false));
  item('guard_osip_cast', (p) => osip(p, true));
  item('guard_osip_down', (p) => {
    p.shade(33, 58, 26, 4);
    p.limb(4, 57, 58, 53, 4, 4, WOOD); // посох рядом
    p.ball(5, 57, 4.5, 4.5, STONE, 0.12);
    p.ball(37, 46, 15, 12, ROBE, 0.06);
    p.limb(34, 52, 16, 54, 11, 8, ROBE);
    p.ball(37, 25, 9, 10, BEARD, 0.06);
    face(p, 35, 27);
    p.ball(34, 36, 7, 6, BEARD, 0.22);
    p.poly([[26, 20], [47, 21], [45, 15], [38, 11], [30, 14]], ROBE[2]);
    p.rect(25, 19, 23, 3, '#c49250');
    p.limb(27, 38, 46, 38, 7, 7, SCARF);
    p.limb(46, 39, 53, 53, 6, 7, SCARF);
    p.rect(27, 44, 7, 4, '#ffdd7a');
  });
  item('stone_ridge', (p) => wall(p, false));
  item('stone_ridge_crack', (p) => wall(p, true));
  CampArt.add(CampArt.pen.art);

  root.AlliesView = { create };
})(window);
