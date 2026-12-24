/* Показ особых вещей второго уровня (src/camp-items.js) и их временные рисунки. Глобал: ItemsView. Правил здесь нет.
 * Подключать после fx.js, texts.js, biome-art.js и camp-allies-view.js, до game.js.
 *
 * create(d) → для game.js; d — его функции и геттеры (show, run, time).
 *   shows               показ событий puff, horn, barrel_set: вливается в SHOW
 *   message(ev)         сообщения особых вещей; false — не наше
 *   used(id, at)        вспышка приёма
 *   tags()              строки состояния: [[текст, класс]]
 *   refresh()           отметки пересчитаны после хода
 *   paintOver(g, box)   облачка спор и значки у врагов: фонарь — свет по нему, волк — рядом стража, рог — идёт на вас */
(function (root) {
  'use strict';

  const { Combat, Items, Texts, Fx, CampArt, CampItems, Rules } = root;
  const N = Rules.CAMP_ITEMS;
  const SPORE = ['#9bdc4a', '#d8ccb0', '#5f958f'];
  const SIGN = { lit: 'item_lantern', pack: 'item_wolfcloak', horned: 'item_raidhorn' };

  function create(d) {
    let marks = [];
    const T = () => Texts.ITEMS;
    const wears = (id) => Object.values(d.show.hero.gear).find((it) => it && it.id === id);
    const nameOf = (id) => (Items.ITEMS[id] || Items.FEATS[id]).name;

    const shows = {
      puff(ev) {
        d.show.camp.puffs = [...(d.show.camp.puffs || []).filter((p) => p.x !== ev.x || p.y !== ev.y), { x: ev.x, y: ev.y, left: ev.left }];
        if (d.known(ev)) d.effect(Fx.burst({ x: ev.x, y: ev.y }, SPORE, 16, 1.1, 600));
      },
      async horn(ev) {
        d.effect(Fx.ring(d.show.hero, 6, '#ffb84d', 900));
        d.banner(T().horn, T().hornMore + ev.left);
        d.log(T().horn + '. ' + T().hornMore + ev.left, 'good');
        d.sound('boss_growl', 0.6);
        d.buzz('hurt');
        await d.pause(200);
      },
      barrel_set(ev) {
        d.show.map.objects = [...d.show.map.objects, { ...(d.run.map.objects.find((o) => o.type === 'oil_barrel' && o.x === ev.x && o.y === ev.y) || { type: 'oil_barrel', blocks: true, opaque: false }), x: ev.x, y: ev.y }];
        d.look();
        d.effect(Fx.burst({ x: ev.x, y: ev.y }, ['#c79a45', '#7d5a2a'], 10, 0.8));
        d.sound('collide', 0.6);
        d.log(T().barrel);
      },
    };

    const hero = () => d.show.hero;
    const MESSAGES = {
      bubble(ev) { d.say(hero(), 'пузырь −' + ev.amount, '#8fe0ff', 0.42); d.effect(Fx.ring(hero(), 1.1, '#8fe0ff', 600)); d.effect(Fx.burst(hero(), ['#d8f4ff', '#8fe0ff'], 14, 1)); d.sound('magic', 0.7); return 'good'; },
      firm_cloak() { d.say(hero(), 'устоял', '#a8d0f0', 0.4); return 'good'; },
      glass(ev) {
        const b = d.being(ev.who);
        if (b) { d.say(b, '×' + (wears('glassbow') ? N.glassbow : N.glassblade).shatter, '#bff4ff', 0.5); d.effect(Fx.burst({ x: b.x, y: b.y }, ['#ffffff', '#bff4ff', '#6ac0d8'], 18, 1.2)); }
        d.sound('break_stone', 0.5);
        return 'good';
      },
      glass_whole() { d.say(hero(), 'стекло цело', '#bff4ff', 0.36); return ''; },
      puff_out() { return ''; },
      recharged(ev) { d.effect(Fx.ring(hero(), 1.3, '#ffd27a', 700)); d.log(T().recharged + ev.items.map(nameOf).join(', '), 'good'); return null; },
      oath_broken() { d.say(hero(), 'клятва сорвана', '#ff8a70', 0.4); return 'bad'; },
    };
    function message(ev) {
      const run = MESSAGES[ev.id];
      if (!run) return false;
      const tone = run(ev);
      if (tone !== null) d.log(T().messages[ev.id], tone);
      return true;
    }
    function used(id, at) {
      const h = hero();
      if (id === 'handbell') { d.effect(Fx.ring(h, N.handbell.bell + 0.5, '#ffe49a', 800)); d.sound('feat', 0.8); }
      if (id === 'whistle') for (const a of d.show.camp.allies) if (a.type !== 'drake' && !a.down) { d.say(a, 'бей!', '#a9c4e8', 0.4); d.effect(Fx.ring({ x: a.x, y: a.y }, 0.9, '#5f95ea', 500)); }
      if (id === 'livevine' && at) d.effect(Fx.trail({ x: h.x, y: h.y }, at, '#7fdc5a', 420));
    }

    function tags() {
      const { show } = d;
      if (!show.camp) return [];
      const out = [];
      const t = T().tags;
      if (wears('glassblade') || wears('glassbow')) { const left = (show.hero.glassAt || 0) - show.turn; out.push(left > 0 ? [t.mending + left, ''] : [t.glass, 'good']); }
      const { horn } = show.camp.raid;
      if (horn && horn.until > show.turn) out.push([t.horn + (horn.until - show.turn), '']);
      if (wears('bubblering')) { const c = Items.charge(show.hero, 'ring'); if (c && c.left > 0) out.push([t.bubble, 'good']); }
      if (wears('oath') && show.camp.round) out.push(show.camp.round.pot ? [t.oath + Items.numbers(wears('oath')).oath, 'good'] : [t.broken, 'bad']);
      if (wears('watchcloak') && CampItems.watch(show)) out.push([t.watch + CampItems.watch(show), 'good']);
      return out;
    }

    const refresh = () => { marks = d.run.camp && !d.run.over ? Combat.tokens(d.run) : []; };
    /* Зеленоватое облачко: дышит, клетку под собой не прячет. */
    function cloud(g, { s, ox, oy }, p) {
      g.save();
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4 + p.x * 1.3 + p.y;
        const sway = d.time ? Math.sin(d.time / 800 + a) * 0.08 : 0;
        const r = i ? 0.75 : 0;
        g.globalAlpha = 0.2;
        g.fillStyle = SPORE[i % 3];
        g.beginPath();
        g.arc(ox + (p.x + 0.5 + Math.cos(a) * r + sway) * s, oy + (p.y + 0.5 + Math.sin(a) * r - sway) * s, s * (i ? 0.42 : 0.6), 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
      CampArt.title(g, String(p.left), ox + (p.x + 0.5) * s, oy + (p.y + 0.62) * s, s * 0.32, '#e4ffc0');
    }
    function paintOver(g, box) {
      const { show } = d;
      for (const p of show.camp.puffs || []) if (d.known(p)) cloud(g, box, p);
      const seat = new Map(); // значки одного врага — в ряд
      for (const m of marks) {
        const pic = SIGN[m.kind] && d.being(m.id);
        if (!pic || !d.spotted(pic)) continue;
        const k = seat.get(m.id) || 0;
        seat.set(m.id, k + 1);
        const size = box.s * 0.42;
        const [x, y] = [box.ox + (pic.x + (pic.dx || 0) + 0.02) * box.s + k * size * 0.8, box.oy + (pic.y + (pic.dy || 0) + 0.02) * box.s];
        g.save();
        g.fillStyle = 'rgba(13,10,13,0.62)';
        g.beginPath();
        g.arc(x + size / 2, y + size / 2, size * 0.52, 0, Math.PI * 2);
        g.fill();
        g.drawImage(d.sprite(SIGN[m.kind]), x, y, size, size);
        g.restore();
      }
    }
    return { shows, message, used, tags, refresh, paintOver };
  }

  // ---------- рисунки: 64x64 на прозрачном, свет сверху слева, как у прочих вещей ----------

  const item = (name, draw) => CampArt.pen.item(name, draw);
  const GOLD = ['#6a4316', '#a8742a', '#dba84a', '#ffe49a'];
  const STEEL = ['#3a414c', '#66707e', '#9aa6b4', '#dde6ee'];
  const WOOD = ['#3a2212', '#64401e', '#8e6230', '#b88a4c'];
  const GLASS = ['#2f7f98', '#6ac0d8', '#b4ecf8', '#ffffff'];
  const LEAF = ['#1f4a1c', '#38762a', '#5fa83c', '#9bdc5a'];
  /* Кольцо спереди: обод и просвет. */
  function band(p, ramp, y = 42) {
    p.ball(32, y, 18, 15, ramp, 0.04);
    for (let j = -11; j <= 11; j++) for (let i = -14; i <= 14; i++) if ((i / 13) ** 2 + (j / 10) ** 2 <= 1) { const k = ((y + j) * 64 + 32 + i) * 4; p.d[k + 3] = 0; }
    p.vein([[21, y + 8], [32, y + 13], [43, y + 8]], 1.6, 1.6, [ramp[3]], 0.7);
  }
  /* Плащ на застёжке: полотно волной, складки. */
  function cloak(p, ramp, clasp) {
    p.poly([[22, 9], [43, 9], [50, 26], [57, 53], [45, 57], [36, 53], [27, 59], [17, 54], [7, 57], [13, 28]], ramp[1]);
    p.poly([[24, 10], [32, 10], [27, 34], [23, 56], [17, 53], [10, 55], [15, 29]], ramp[2]);
    for (const [a, b, c] of [[[27, 13], [22, 34], [17, 53]], [[34, 13], [34, 34], [35, 53]], [[40, 13], [46, 32], [50, 54]]]) p.vein([a, b, c], 2, 4, [ramp[0]]);
    for (const [a, b, c] of [[[24, 14], [18, 34], [12, 53]], [[31, 14], [29, 35], [28, 55]], [[38, 14], [41, 34], [43, 54]]]) p.vein([a, b, c], 1.5, 2.6, [ramp[3]]);
    p.vein([[20, 13], [32, 17], [45, 13]], 6, 6, ramp);
    p.ball(32, 15, 5, 5, clasp, 0.04);
  }
  const chain = (p, y = 20) => { for (let k = 0; k <= 10; k++) { const t = k / 10 * Math.PI; p.ball(32 - Math.cos(t) * 18, y - Math.sin(t) * 13, 2.4, 2.4, GOLD, 0); } };

  item('item_bubblering', (p) => {
    band(p, ['#1d4a6a', '#3a7ca4', '#6cb4d8', '#c4ecff'], 45);
    p.glow(32, 20, 20, '#8fe0ff', 0.5);
    p.ell(32, 19, 15, 15, '#d8f6ff', 0.95);
    p.ell(32.5, 19.5, 13, 13, '#5aa8d0', 0.8);
    p.ell(34, 22, 9, 8, '#8fd8f0', 0.7);
    p.vein([[23, 17], [25, 11], [31, 8]], 3, 1.6, ['#ffffff']);
    p.ell(40, 26, 2, 2, '#ffffff');
  });
  item('item_draftcloak', (p) => {
    cloak(p, ['#3c5570', '#6d8dac', '#a0bcd4', '#dcecf8'], STEEL);
    for (const pts of [[[3, 22], [12, 19], [18, 23]], [[45, 40], [55, 36], [62, 40]], [[2, 44], [9, 41], [15, 45]]]) p.vein(pts, 2.4, 1, ['#f4fbff']);
  });
  item('item_sporering', (p) => {
    band(p, ['#3a2a1c', '#6a4c30', '#947048', '#c8a878'], 46);
    p.limb(32, 32, 32, 22, 9, 7, ['#8a7a5c', '#c4b48c', '#f0e4c0']);
    p.ball(32, 18, 16, 10, ['#2c5a54', '#4a8a80', '#7cc4b0', '#c4f0d8'], 0.06);
    for (const [x, y, r] of [[25, 17, 2.6], [35, 13, 3], [41, 20, 2]]) p.ell(x, y, r, r * 0.8, '#e8ffd0');
    for (const [x, y] of [[10, 12], [52, 9], [55, 26], [8, 28], [47, 32]]) { p.glow(x, y, 5, '#b4f060', 0.7); p.ell(x, y, 1.5, 1.5, '#e8ffb0'); }
  });
  item('item_wolfcloak', (p) => {
    cloak(p, ['#2c2e38', '#4c505e', '#747a8a', '#a8aebc'], GOLD);
    p.ball(32, 15, 14, 9, ['#3a3d48', '#5c6070', '#868c9c', '#c0c6d2'], 0.24);
    for (const s of [-1, 1]) { p.poly([[32 + s * 7, 9], [32 + s * 15, 1], [32 + s * 14, 14]], '#5c6070'); p.poly([[32 + s * 9, 9], [32 + s * 13, 4], [32 + s * 13, 12]], '#c08a86'); p.ell(32 + s * 5, 14, 2, 1.5, '#ffd84a'); }
    p.ball(32, 21, 5, 5, ['#6a6e7c', '#a0a4b0', '#dadde4'], 0.1);
    p.ell(32, 19, 2.4, 1.6, '#17131a');
  });
  item('item_glassblade', (p) => {
    p.glow(37, 25, 26, '#8fe6ff', 0.35);
    p.poly([[57, 5], [60, 9], [27, 45], [19, 38]], '#6ac0d8');
    p.poly([[57, 5], [23, 41], [19, 38]], '#d4f6ff');
    p.line(55, 9, 24, 40, '#ffffff', 1.4);
    p.vein([[42, 20], [45, 25], [41, 29], [43, 32]], 1.2, 1, ['#2f7f98']);
    p.vein([[14, 33], [22, 41], [31, 49]], 6, 6, GOLD);
    p.limb(21, 43, 10, 54, 6, 6, ['#2a1c2e', '#4a3450', '#705478']);
    p.ball(9, 55, 5, 5, GLASS, 0.05);
  });
  item('item_glassbow', (p) => {
    p.glow(28, 32, 28, '#8fe6ff', 0.35);
    p.vein([[47, 4], [30, 10], [18, 22], [16, 32], [18, 42], [30, 54], [47, 60]], 5, 5, GLASS);
    p.vein([[43, 6], [29, 13], [20, 24]], 1.6, 1.4, ['#ffffff']);
    p.line(47, 5, 47, 59, '#f2f6e8', 1.3);
    p.limb(17, 25, 17, 39, 9, 9, ['#2a1c2e', '#4a3450', '#705478']);
    for (const y of [23, 41]) p.limb(13, y, 22, y, 3, 3, GOLD);
    p.line(8, 32, 55, 32, '#b4ecf8', 2.2);
    p.poly([[2, 32], [11, 27], [11, 37]], '#ffffff');
    p.poly([[50, 32], [58, 26], [61, 26], [55, 32], [61, 38], [58, 38]], '#6ac0d8');
  });
  item('item_handbell', (p) => {
    p.limb(32, 18, 32, 4, 7, 6, WOOD);
    p.ball(32, 5, 5, 4, WOOD, 0.05);
    for (let y = 17; y < 48; y++) { const t = (y - 17) / 31; const w = 8 + t * 6 + t ** 5 * 7; for (let x = 32 - w; x < 32 + w; x++) p.px(x, y, p.tone(GOLD, 0.75 - 1.7 * ((x - 32 + w) / (2 * w)), x, y)); }
    p.limb(12, 48, 52, 48, 5, 5, GOLD);
    p.ball(32, 54, 5, 5, ['#5a3a16', '#94682a', '#d8a84c'], 0.05);
    p.line(22, 34, 41, 34, '#7a5018', 1.6);
    for (const [a, b] of [[[6, 28], [3, 38]], [[58, 28], [61, 38]]]) p.vein([a, [(a[0] + b[0]) / 2 + (a[0] < 32 ? -2 : 2), 33], b], 1.8, 1.8, ['#ffe49a']);
  });
  item('item_stonefist', (p) => {
    const ROCK = ['#3c3d44', '#62646c', '#8c8e96', '#c4c5ca'];
    band(p, ['#4a3a2c', '#7a6248', '#a88c68', '#d8c09a'], 47);
    p.ball(32, 24, 19, 14, ROCK, 0.1);
    for (let k = 0; k < 4; k++) { p.ball(18 + k * 9.3, 14, 5.6, 7, ROCK, 0.08); p.line(23 + k * 9.2, 12, 23 + k * 9.2, 24, '#2a2b30', 1.4); }
    p.limb(14, 28, 32, 30, 8, 7, ROCK);
    p.vein([[40, 21], [44, 27], [41, 33]], 1.4, 1, ['#2a2b30']);
  });
  item('item_whistle', (p) => {
    chain(p, 19);
    p.block(23, 21, 32, 13, [STEEL[0], STEEL[1], STEEL[3]]);
    p.ball(22, 37, 15, 15, STEEL, 0.04);
    p.ell(22, 37, 7, 7, '#20242c');
    p.ball(23, 39, 4, 4, ['#8a3020', '#c85a34', '#f0a060'], 0.05);
    p.rect(34, 19, 7, 8, '#20242c');
    p.block(52, 19, 6, 17, [GOLD[0], GOLD[1], GOLD[3]]);
    p.ball(14, 20, 3, 3, GOLD, 0);
  });
  item('item_mug', (p) => {
    for (const x of [22, 31, 40]) p.vein([[x, 15], [x + 3, 10], [x - 1, 5], [x + 2, 1]], 3, 1.4, ['#ffffff'], 0.6);
    p.vein([[44, 26], [57, 28], [57, 43], [44, 47]], 6, 6, ['#8a3a5c', '#c4608a', '#f08bb0']);
    for (let y = 20; y < 55; y++) for (let x = 11; x < 48; x++) p.px(x, y, p.tone(['#8a3a5c', '#c4608a', '#f08bb0', '#ffc4d8'], 0.7 - (x - 11) / 24, x, y));
    p.ball(29.5, 55, 18, 4, ['#6a2a48', '#a84c74'], 0);
    p.ell(29.5, 20, 18.5, 6, '#ffd4e4');
    p.ell(29.5, 20.5, 15.5, 4.2, '#8a5a24');
    p.ell(27, 19.6, 8, 1.8, '#d89a48');
    p.poly([[22, 32], [26, 38], [33, 38], [37, 32], [36, 45], [29.5, 50], [23, 45]], '#ffe8f0'); // мордочка
    for (const x of [26, 33]) p.ell(x, 42, 1.5, 2, '#3a1a2c');
  });
  item('item_watchcloak', (p) => {
    cloak(p, ['#142c5c', '#2858a4', '#4c86d8', '#94bcf4'], GOLD);
    p.poly([[23, 26], [42, 26], [41, 40], [32.5, 48], [24, 40]], '#e8eef6');
    p.poly([[26, 29], [39, 29], [38, 39], [32.5, 44], [27, 39]], '#2858a4');
    p.line(32.5, 30, 32.5, 42, '#ffdc7a', 2.4);
    p.line(28, 34, 37, 34, '#ffdc7a', 2.4);
  });
  item('item_lantern', (p) => {
    p.glow(32, 36, 31, '#ffc860', 0.6);
    p.vein([[21, 17], [22, 6], [32, 2], [42, 6], [43, 17]], 2.6, 2.6, STEEL);
    p.poly([[32, 9], [47, 20], [17, 20]], STEEL[1]);
    p.poly([[32, 9], [32, 20], [17, 20]], STEEL[2]);
    p.rect(19, 21, 26, 28, '#ffb83c');
    p.ell(32, 37, 10, 13, '#ffe07a');
    p.poly([[32, 25], [38, 39], [32, 46], [26, 39]], '#ffffff');
    for (const x of [18, 43]) p.block(x, 20, 3, 30, STEEL.slice(0, 3));
    p.block(30.5, 20, 2, 30, STEEL.slice(0, 3), 0.6);
    p.block(15, 49, 34, 7, [STEEL[0], STEEL[1], STEEL[3]]);
  });
  item('item_livevine', (p) => {
    band(p, LEAF, 43);
    p.vein([[16, 47], [12, 36], [19, 26], [32, 24], [43, 18], [42, 8], [33, 7], [32, 13]], 6, 2.4, LEAF);
    for (const [x, y, u, v] of [[14, 33, 3, 25], [44, 17, 57, 13], [24, 25, 21, 13], [48, 44, 61, 38], [30, 58, 40, 62]]) { p.poly([[x, y], [(x + u) / 2 - (v - y) / 3, (y + v) / 2 + (u - x) / 3], [u, v], [(x + u) / 2 + (v - y) / 3, (y + v) / 2 - (u - x) / 3]], LEAF[2]); p.line(x, y, u, v, LEAF[3], 1.2); }
    p.ball(32, 25, 6, 6, ['#a83a7a', '#e070a8', '#ffc0dc'], 0.14);
    p.ell(32, 25, 2, 2, '#ffe07a');
  });
  item('item_raidhorn', (p) => {
    p.vein([[57, 12], [49, 27], [37, 39], [23, 43], [11, 38]], 21, 5, ['#4a3420', '#8a6a44', '#c8a878', '#f4e4c0']);
    p.ell(56, 13, 8, 10, '#6a4a2a');
    p.ell(57, 13, 5.5, 7.5, '#1c120c');
    for (const [x, y, r] of [[47, 28, 9], [30, 41.5, 6.5]]) p.limb(x - r * 0.6, y - r, x + r * 0.7, y + r, 4, 4, GOLD);
    p.ball(10, 37, 4, 4, GOLD, 0);
    p.vein([[14, 41], [20, 57], [40, 57], [47, 35]], 2.6, 2.6, ['#6a1a14', '#a83020', '#e05a38']);
  });
  item('item_sapperpack', (p) => {
    p.vein([[14, 24], [6, 40], [15, 54]], 5, 5, WOOD);
    p.vein([[50, 24], [58, 40], [49, 54]], 5, 5, WOOD);
    p.ball(32, 14, 19, 9, ['#4a2c14', '#7a4e24', '#a87438', '#d8a45c'], 0.04); // бочонок сверху
    for (const x of [20, 44]) p.limb(x, 7, x, 21, 3, 3, STEEL);
    p.ell(32, 14, 3, 3, '#1c120c');
    p.block(14, 22, 36, 36, ['#3c4a24', '#667a3a', '#92a858']);
    p.poly([[14, 22], [50, 22], [47, 38], [17, 38]], '#7c9246');
    p.line(17, 38, 47, 38, '#2c3818', 1.6);
    for (const x of [22, 39]) { p.rect(x, 24, 4, 24, '#5a3a1c'); p.block(x - 1, 38, 6, 6, [GOLD[0], GOLD[1], GOLD[3]]); }
    p.vein([[36, 13], [44, 4], [53, 5]], 1.8, 1.4, ['#e8dcc0']);
    p.glow(54, 5, 7, '#ff9a3c', 0.9);
    p.ell(54, 5, 2, 2, '#fff0b0');
  });
  item('item_oath', (p) => {
    band(p, STEEL, 45);
    p.block(20, 13, 24, 21, [GOLD[0], GOLD[1], GOLD[3]]);
    p.rect(23, 16, 18, 15, '#26365c');
    p.ball(32, 25, 6, 5, ['#30343c', '#5c626e', '#98a0ac'], 0.04); // котелок на печатке
    p.rect(25, 20, 14, 2, '#c8d0da');
    p.vein([[26, 20], [32, 15.5], [38, 20]], 1.4, 1.4, ['#c8d0da']);
    for (const [x, y] of [[29, 30], [32, 31], [35, 30]]) p.ell(x, y, 1.4, 1.4, '#ff8a3c');
  });
  CampArt.add(CampArt.pen.art);

  root.ItemsView = { create };
})(window);
