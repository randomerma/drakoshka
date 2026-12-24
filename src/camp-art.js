/* Временные рисунки лагеря (docs/camp-trial.md): рисует код, пока в assets/textures нет файла с тем же именем. Глобал: CampArt.
 * Настоящий файл подхватывает render.js, здесь ничего менять не надо.
 *
 * NAMES                все имена из договора
 * draw(name)           рисунок 32x32 (canvas); рисунки биомов — 64x64
 * add(painters)        чем ещё рисовать: { имя: () => canvas }
 * late(name)           рисунок биома: готовить только к своему месту; forget(name) — место позади, рисунок не нужен
 * dress(name, img)     стражник из готового рисунка щитоносца: синий щит и плащ; null — перекрасить нельзя (страница открыта с диска)
 * glow()               пятно холодного света (canvas): грибы низины и приметы
 * title(g, text, x, y, size, color)   подпись с тёмной обводкой, по центру
 * chart(state, view)   карта разведанного (canvas): view = { explored, exits, finds, chosen, wide }; тропа, где герой был, подписана, увиденное устье — «?», остальных на карте нет
 * files(root)          какие файлы запрашивать: сборка вписывает в <meta name="camp-art"> те, что есть; «?» — список неизвестен, пробуем все */
(function (root) {
  'use strict';

  const N = 32;
  const NAMES = ['grass_1', 'grass_2', 'grass_3', 'path_1', 'forest_top', 'forest_front', 'reeds', 'puddle', 'tent', 'pot', 'pot_brewing', 'pot_cracked', 'pot_tipped',
    'mint_bush', 'mint_bush_picked', 'item_mint', 'honey_bush', 'honey_bush_picked', 'item_honey', 'glow_bush', 'glow_bush_picked', 'item_glow',
    'rock_1', 'rock_2', 'rock_3', 'moss_1', 'moss_2', 'moss_3', 'crag_top', 'crag_front', 'mire_top', 'mire_front', 'flowers', 'stones', 'glowcaps', 'cart', 'cart_empty', 'sign_light', 'sign_smoke', 'guard_tikhon', 'guard_tikhon_attack', 'guard_tikhon_down',
    'toad', 'toad_awake', 'toad_mute', 'mound', 'bubble', 'bubble_big', 'vane_n', 'vane_e', 'vane_s', 'vane_w', 'plate_h', 'plate_v', 'sack', 'cap', 'cap_flat', 'sporeling',
    'angler', 'angler_cast', 'angler_down', 'brute_seesaw', 'brute_seesaw_jump', // wild-foes.js
    // биомы (docs/biomes.md): рисует src/biome-art.js
    'forest_floor_1', 'forest_floor_2', 'forest_floor_3', 'oldwood_top', 'oldwood_front',
    'glass_floor_1', 'glass_floor_2', 'glass_floor_3', 'glass_top', 'glass_front',
    'chapel_floor_1', 'chapel_floor_2', 'chapel_floor_3', 'chapel_top', 'chapel_front',
    'quarry_floor_1', 'quarry_floor_2', 'quarry_floor_3', 'quarry_top', 'quarry_front',
    'outpost_floor_1', 'outpost_floor_2', 'outpost_floor_3', 'outpost_top', 'outpost_front',
    'bark_bush', 'bark_bush_picked', 'item_bark', 'pepper_bush', 'pepper_bush_picked', 'item_pepper', 'moon_bush', 'moon_bush_picked', 'item_moon', 'iron_bush', 'iron_bush_picked', 'item_iron', 'rusk_bush', 'rusk_bush_picked', 'item_rusk',
    'signpost', 'tree_walker', 'tree_cut', 'tree_fallen', 'roots', 'glass_frame', 'glass_shake', 'glass_shards', 'vine', 'vine_bud',
    'pew', 'bell', 'bell_low', 'water_low', 'water_high', 'rail_ns', 'rail_ew', 'rail_ne', 'rail_se', 'rail_sw', 'rail_nw', 'switch', 'switch_on', 'minecart', 'palm', 'palm_shut',
    'plate_drum', 'banner_post', 'drum', 'wolf', 'wolf_attack', 'nest_bed', 'moss_warm', 'item_moss', 'nest_note', 'nest_hoard', 'steam',
    'recruit', 'recruit_run', 'recruit_stun', 'tree_mimic', 'tree_mimic_open', // Новобранец и Мимик-попутчик: src/camp-foes.js
    // особые вещи (docs/camp-items.md): рисует src/camp-items-view.js
    'item_bubblering', 'item_draftcloak', 'item_sporering', 'item_wolfcloak', 'item_glassblade', 'item_glassbow', 'item_handbell', 'item_stonefist', 'item_whistle', 'item_mug', 'item_watchcloak', 'item_lantern', 'item_livevine', 'item_raidhorn', 'item_sapperpack', 'item_oath',
    // подмога (docs/camp-allies.md): рисует src/camp-allies-view.js
    'guard_marta', 'guard_marta_attack', 'guard_marta_down', 'guard_osip', 'guard_osip_cast', 'guard_osip_down', 'stone_ridge', 'stone_ridge_crack'];
  const GUARDS = ['guard_tikhon', 'guard_tikhon_attack', 'guard_tikhon_down'];
  const noise = (x, y, k) => (root.MapGen.hashString(x + ',' + y + ',' + k) % 1000) / 1000;

  /* p: r — прямоугольник, blob — ком с тенью снизу и светом сверху (цвета: тень, основа, свет), line — отрезок. wrap — рисунок продолжается за край. */
  function paint(draw, { outline = true, wrap = false } = {}) {
    const grid = new Array(N * N).fill(null);
    const set = (x, y, color) => {
      if (wrap) { x = (x + N) % N; y = (y + N) % N; }
      if (x >= 0 && y >= 0 && x < N && y < N) grid[y * N + x] = color;
    };
    const p = {
      set,
      r(x, y, w, h, color) { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) set(i, j, color); },
      blob(cx, cy, rx, ry, [dark, base, light]) {
        for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
          for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
            const [u, v] = [(x - cx) / rx, (y - cy) / ry];
            const rough = (noise(x, y, cx) - 0.5) * 0.3;
            if (u * u + v * v > 1 + rough * 0.6) continue;
            const k = u * 0.45 + v + rough;
            set(x, y, k > 0.42 ? dark : k < -0.45 ? light : base);
          }
        }
      },
      line(x0, y0, x1, y1, color, w = 1) {
        const n = Math.max(1, Math.abs(x1 - x0), Math.abs(y1 - y0));
        for (let i = 0; i <= n; i++) p.r(Math.round(x0 + (x1 - x0) * i / n), Math.round(y0 + (y1 - y0) * i / n), w, 1, color);
      },
    };
    draw(p);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = N;
    const g = canvas.getContext('2d');
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const at = (i, j) => i >= 0 && j >= 0 && i < N && j < N && grid[j * N + i];
        const color = at(x, y) || (outline && (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1)) ? '#0d0a0d' : null);
        if (!color) continue;
        g.fillStyle = color;
        g.fillRect(x, y, 1, 1);
      }
    }
    return canvas;
  }

  const TILE = { outline: false, wrap: true };
  /* Трава тёмная и ровная: на ней должны читаться фигуры. */
  const grass = (k) => [(p) => {
    p.r(0, 0, N, N, '#33422c');
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const n = noise(x, y, 'g' + k); if (n < 0.09) p.set(x, y, '#2b3926'); else if (n > 0.95) p.set(x, y, '#3d4e33'); }
    for (let i = 0; i < 3 + k; i++) {
      const [x, y] = [Math.floor(noise(i, k, 'bx') * N), Math.floor(noise(i, k, 'by') * N)];
      p.r(x, y, 1, 3, '#475b39'); p.r(x + 2, y + 1, 1, 2, '#475b39'); p.set(x + 1, y + 3, '#263322');
    }
    if (k === 3) for (const [x, y] of [[8, 9], [22, 20]]) { p.set(x, y, '#b9b48c'); p.set(x + 1, y, '#8d8a68'); }
  }, TILE];

  const LEAF = ['#0d1911', '#1a3322', '#2f5a38'];
  const LEAF2 = ['#0b160f', '#17301f', '#28503a'];
  const canopy = (p) => {
    p.r(0, 0, N, N, '#070d09');
    for (const [x, y, r, dark] of [[8, 27, 9, 1], [25, 25, 9, 0], [16, 17, 10, 1], [2, 13, 9, 0], [28, 10, 9, 1], [11, 6, 9, 0]]) p.blob(x, y, r, r * 0.85, dark ? LEAF2 : LEAF);
  };
  /* Обрывы: светлый сухой камень со слоями и трещинами. */
  const rock = (k) => [(p) => {
    p.r(0, 0, N, N, '#6f6557');
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const n = noise(x, y, 'rk' + k); if (n < 0.1) p.set(x, y, '#625849'); else if (n > 0.94) p.set(x, y, '#7f7464'); }
    let y = 6 + k * 5;
    for (let x = 0; x < N; x++) { if (noise(x, k, 'layer') < 0.3) y += noise(x, k, 'up') < 0.5 ? 1 : -1; if (k !== 2 || x < 18) { p.set(x, y, '#4d4438'); p.set(x, y + 1, '#85796a'); } }
    if (k > 1) { p.line(22, 3, 17, 13, '#4d4438'); p.line(17, 13, 20, 20, '#4d4438'); }
    for (let i = 0; i < k; i++) p.r(Math.floor(noise(i, k, 'px') * 28), Math.floor(noise(i, k, 'py') * 28), 3, 2, '#918574');
  }, TILE];
  /* Низина: сырой сине-лиловый мох. */
  const moss = (k) => [(p) => {
    p.r(0, 0, N, N, '#2b2f45');
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const n = noise(x, y, 'ms' + k); if (n < 0.14) p.set(x, y, '#232638'); else if (n > 0.93) p.set(x, y, '#3a4262'); }
    for (let i = 0; i < 3 + k; i++) { const [x, y] = [Math.floor(noise(i, k, 'mx') * N), Math.floor(noise(i, k, 'my') * N)]; p.r(x, y, 4, 2, '#36405c'); p.r(x + 1, y - 1, 2, 1, '#43507a'); }
    if (k > 1) for (const [x, y] of [[6, 22], [21, 9], [27, 26]].slice(0, k)) { p.set(x, y, '#7fe4ea'); p.set(x, y + 1, '#3d8f98'); }
  }, TILE];
  const CRAG = ['#3d362d', '#675c4e', '#9c8f7b'];
  const MIRE = ['#141226', '#241f40', '#3a3262'];
  const cap = (p, x, y, r) => { p.r(x - 1, y, 2, Math.max(3, r + 1), '#b9d6d2'); p.blob(x, y, r, Math.max(2, r * 0.6), ['#1f7f92', '#46c3d4', '#c4fbff']); p.r(x - r + 1, y + 1, r * 2 - 1, 1, '#bff8f4'); };
  const comb = (p, x, y) => { p.r(x + 1, y, 3, 1, '#ffe9a0'); p.r(x, y + 1, 5, 3, '#ffc031'); p.r(x + 1, y + 4, 3, 1, '#b86f12'); p.r(x + 2, y + 2, 1, 1, '#8a4d0c'); };
  const cartBody = (p) => {
    p.r(3, 14, 25, 9, '#6b4526'); for (const y of [14, 17, 20]) p.r(3, y, 25, 1, '#9a683a'); p.r(3, 22, 25, 1, '#3f2714'); p.line(27, 20, 31, 27, '#8a5a30', 2);
    p.blob(9, 25, 5, 5, ['#2b1a0e', '#7c4f2a', '#b5753a']); p.r(8, 24, 3, 3, '#2b1a0e');
  };

  const POT = ['#17171b', '#33343d', '#6c7080'];
  const flames = (p, y) => { for (const [x, h] of [[8, 4], [12, 6], [16, 5], [20, 6], [23, 4]]) { p.r(x, y - h + 3, 2, h, '#e0561c'); p.r(x, y - h + 5, 2, h - 3, '#ffb53d'); } p.r(6, y + 3, 20, 2, '#5b321a'); p.r(9, y + 2, 14, 1, '#7c4723'); };
  const pot = (p, inside, shine) => {
    flames(p, 26);
    p.blob(16, 17, 11, 9, POT);
    p.r(4, 9, 24, 3, '#8a8f9f'); p.r(4, 11, 24, 1, '#4a4c58');
    p.r(6, 8, 20, 2, inside); p.r(9, 8, 8, 1, shine);
    p.r(2, 11, 2, 5, '#8a8f9f'); p.r(28, 11, 2, 5, '#8a8f9f');
  };
  const MINT = ['#1f6b45', '#3fbf78', '#b4ffcf'];
  const sprig = (p, x, y, big) => { p.r(x, y, 1, 7, '#2a7a4c'); for (const [dx, dy] of [[-3, 1], [2, 0], [-3, 4], [2, 3]]) p.blob(x + dx, y + dy, big ? 3 : 2, 2, MINT); p.blob(x, y - 2, 2, 2, ['#3fbf78', '#8ff0b0', '#e6fff0']); };

  const guard = (p, dx = 0) => {
    p.r(13 + dx, 4, 8, 7, '#8fa2bd'); p.r(15 + dx, 7, 6, 2, '#1a2130'); p.r(13 + dx, 3, 8, 2, '#c5d2e6'); p.r(16 + dx, 1, 3, 2, '#f0cd6a');
    p.r(12 + dx, 11, 11, 11, '#2f63b8'); p.r(12 + dx, 11, 11, 2, '#5f95ea'); p.r(12 + dx, 20, 11, 2, '#8a5a30');
    p.r(13 + dx, 22, 4, 7, '#3a4456'); p.r(19 + dx, 22, 4, 7, '#3a4456');
    p.r(4 + dx, 9, 10, 16, '#2a5cc0'); p.r(5 + dx, 10, 8, 13, '#4c86e6'); p.r(8 + dx, 10, 2, 14, '#f0cd6a'); p.r(5 + dx, 15, 8, 2, '#f0cd6a');
  };

  /* Эффекты зон: src/zone-fx.js, показ — src/zone-view.js. */
  const TOAD = { toad: ['#2c5a1e', '#5c9c34', '#a4d85a'], toad_awake: ['#7a2440', '#c2486c', '#ff9ab8'], toad_mute: ['#33403a', '#56685e', '#7f9488'] };
  const toad = (look) => [(p) => {
    p.blob(16, 21, 13, 9, TOAD[look]);
    p.r(3, 26, 7, 4, TOAD[look][1]); p.r(22, 26, 7, 4, TOAD[look][1]);
    for (const x of [6, 20]) {
      p.blob(x + 3, 10, 4, 4, TOAD[look]);
      if (look === 'toad_mute') p.r(x + 1, 10, 5, 1, '#1b231f');
      else { p.r(x + 1, 8, 5, 5, '#fff3b0'); p.r(x + 2, 9, 2, 3, '#1b120a'); }
    }
    if (look === 'toad') { p.blob(16, 25, 7, 5, ['#c9b45c', '#f0dc84', '#fff6c4']); p.r(9, 17, 14, 1, '#1d3a14'); } // раздутое горло: поёт
    else if (look === 'toad_awake') { p.r(6, 17, 20, 6, '#3a0c1c'); p.r(12, 19, 8, 9, '#ff6f9c'); p.r(13, 19, 2, 8, '#ffc0d4'); } // раскрытая пасть с языком
    else { p.r(8, 19, 16, 1, '#1b231f'); p.r(9, 20, 14, 2, '#8f7a52'); }
  }];
  const bubble = (r) => [(p) => {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const d = Math.hypot(x - 15.5, y - 15.5);
      if (d <= r && d > r - 2) p.set(x, y, x + y < 24 ? '#f2ffff' : '#7fd8e8');
      else if (d <= r - 2 && d > r - 3.4 && (x + y) % 2) p.set(x, y, 'rgba(150,230,240,.55)');
      else if (d <= r - 2) p.set(x, y, 'rgba(140,225,240,.2)');
    }
    const k = Math.round(r * 0.5);
    p.r(15 - k, 14 - k, 4, 2, '#ffffff'); p.r(14 - k, 16 - k, 2, 3, '#ffffff'); p.r(16 + k, 17 + k, 2, 2, '#d8ffff');
  }, { outline: false }];
  /* Железный петух на шесте: крупная стрела показывает, куда дует. */
  const vane = (d) => [(p) => {
    p.r(15, 14, 3, 17, '#6f7a88'); p.r(15, 14, 1, 17, '#b9c6d4'); p.r(10, 29, 13, 2, '#4a5260');
    const put = (x, y, c) => { const [u, v] = d === 'e' ? [x, y] : d === 'w' ? [-x, y] : d === 's' ? [y, x] : [y, -x]; p.r(16 + u * 2, 11 + v * 2, 2, 2, c); };
    for (let x = -6; x <= 3; x++) put(x, 0, '#ffd75c');
    for (let y = -3; y <= 3; y++) for (let x = 0; x <= 3 - Math.abs(y); x++) put(3 + x, y, y < 0 ? '#ffe89a' : '#e0982c');
    for (const y of [-2, -1, 1, 2]) { put(-6, y, '#d2452f'); put(-5, y, '#d2452f'); }
  }];
  /* Плита три на три клетки: рисунок растягивается на все девять. */
  const plate = (flat) => [(p) => {
    const at = (x, y, w, h, c) => (flat ? p.r(x, y, w, h, c) : p.r(y, x, h, w, c));
    at(0, 0, 32, 32, '#a3947d'); at(0, 0, 32, 1, '#d2c3a8'); at(0, 31, 32, 1, '#4a4034'); at(0, 0, 1, 32, '#d2c3a8'); at(31, 0, 1, 32, '#4a4034');
    for (const x of [0, 21]) { at(x, 1, 11, 30, '#b5a68d'); at(x === 0 ? 10 : 21, 1, 1, 30, '#7d6f5b'); } // два края, между ними ось
    at(14, 0, 4, 32, '#3b332a'); at(15, 0, 1, 32, '#8a7a64');
    for (const [x, s] of [[3, 1], [27, -1]]) for (const y of [7, 16, 25]) { at(x, y - 2, 1, 4, '#7d6f5b'); at(x + s, y - 1, 1, 2, '#7d6f5b'); } // насечки
    for (const [x, y] of [[5, 12], [24, 4], [26, 20], [7, 28]]) at(x, y, 2, 1, '#8c7d67');
  }, { outline: false }];

  /* Удильщик: соломенная шляпа, кочка, длинная удочка. pose: sit | cast */
  const angler = (cast) => [(p) => {
    p.blob(15, 27, 11, 4, ['#2c4426', '#4f7d4a', '#7da35a']);
    p.r(8, 23, 6, 3, '#4a3424'); p.r(17, 23, 6, 3, '#4a3424');
    p.blob(15, 18, 6, 6, ['#27485a', '#3f6d82', '#6d9db0']);
    p.r(12, 11, 7, 5, '#d8a878'); p.r(17, 13, 1, 1, '#1b1024'); p.r(14, 13, 1, 1, '#1b1024');
    p.r(6, 9, 19, 2, '#a8873c'); p.r(6, 9, 19, 1, '#e8cf7a'); p.r(11, 5, 9, 4, '#d8b85a'); p.r(12, 4, 7, 1, '#f4e09a'); p.r(11, 8, 9, 1, '#8a3b2a');
    if (cast) { p.line(20, 18, 30, 8, '#8a5a30', 2); p.line(30, 9, 31, 20, '#eafff6'); } else { p.line(20, 19, 27, 2, '#8a5a30', 2); p.line(28, 3, 29, 22, '#dbe8f4'); p.r(28, 22, 2, 2, '#dbe8f4'); }
  }];
  /* Громила: колени согнуты, щёки надуты; в прыжке ноги поджаты, руки вверх. */
  const bruteSeesaw = (up) => [(p) => {
    const y = up ? -3 : 3;
    p.blob(16, 18 + y, 11, 8, ['#4a3424', '#8a5a3c', '#b98a5e']);
    p.r(9, 23 + y, 14, 3, '#3a291c');
    if (up) { p.r(3, 3, 5, 12, '#a87850'); p.r(24, 3, 5, 12, '#a87850'); p.r(8, 23, 6, 4, '#5b4632'); p.r(18, 23, 6, 4, '#5b4632'); } else { p.r(3, 18, 5, 9, '#a87850'); p.r(24, 18, 5, 9, '#a87850'); p.r(6, 27, 8, 4, '#5b4632'); p.r(18, 27, 8, 4, '#5b4632'); }
    p.blob(16, 9 + y, 7, 6, ['#8a5a3c', '#c98f66', '#e0b48c']);
    p.blob(10, 11 + y, 3, 3, ['#b0563c', '#e08a6a', '#f4b090']); p.blob(22, 11 + y, 3, 3, ['#b0563c', '#e08a6a', '#f4b090']);
    p.r(12, 7 + y, 3, 2, '#1b1024'); p.r(18, 7 + y, 3, 2, '#1b1024'); p.r(15, 12 + y, 3, 2, '#5a1418'); p.r(11, 3 + y, 11, 2, '#3a291c');
  }];
  const ART = {
    angler: angler(false), angler_cast: angler(true),
    angler_down: [(p) => {
      p.blob(15, 23, 11, 5, ['#27485a', '#3f6d82', '#6d9db0']); p.r(23, 20, 6, 6, '#d8a878'); p.r(25, 22, 1, 1, '#1b1024'); p.r(1, 21, 5, 3, '#4a3424'); p.r(2, 25, 5, 3, '#4a3424');
      p.r(18, 13, 13, 2, '#d8b85a'); p.r(21, 10, 7, 3, '#e8cf7a'); p.line(2, 30, 26, 29, '#8a5a30');
    }],
    brute_seesaw: bruteSeesaw(false), brute_seesaw_jump: bruteSeesaw(true),
    toad: toad('toad'), toad_awake: toad('toad_awake'), toad_mute: toad('toad_mute'),
    mound: [(p) => { p.blob(16, 24, 12, 5, ['#1a3a34', '#2f5f50', '#55917a']); p.blob(16, 21, 5, 2, ['#0d2024', '#1c4048', '#6fc4d0']); for (const x of [5, 9, 24, 27]) p.line(x, 24, x + 1, 17, '#6d9a52'); }],
    bubble: bubble(13), bubble_big: bubble(15.5),
    vane_n: vane('n'), vane_e: vane('e'), vane_s: vane('s'), vane_w: vane('w'), plate_h: plate(true), plate_v: plate(false),
    sack: [(p) => { p.line(16, 0, 16, 10, '#c9a86a'); p.blob(16, 19, 9, 10, ['#6b4a26', '#a8763c', '#d8a860']); p.r(12, 9, 9, 3, '#e8d2a0'); p.r(11, 20, 10, 1, '#6b4a26'); }],
    /* Раскрытая шляпка — тугая и яркая, сжатая — тёмный блин. */
    cap: [(p) => { p.r(12, 22, 8, 7, '#e8d8c0'); p.blob(16, 16, 15, 9, ['#a02c1c', '#f0603a', '#ffb070']); for (const [x, y, r] of [[9, 15, 2], [17, 11, 3], [24, 16, 2]]) p.blob(x, y, r, r * 0.8, ['#ffe8c8', '#fff6e4', '#ffffff']); p.r(4, 21, 24, 2, '#ffd8a0'); }],
    cap_flat: [(p) => { p.blob(16, 24, 13, 4, ['#3a1c22', '#63303a', '#8a4a50']); p.r(10, 23, 3, 1, '#a88078'); p.r(19, 24, 3, 1, '#a88078'); }],
    /* Споровик: лиловый гриб-дождевик на ножках. */
    sporeling: [(p) => {
      p.r(9, 25, 4, 5, '#cdbfe0'); p.r(19, 25, 4, 5, '#cdbfe0');
      p.blob(16, 16, 13, 12, ['#5a2f80', '#9455c4', '#d49cf4']);
      for (const [x, y] of [[8, 9], [15, 6], [22, 9], [5, 16], [25, 17], [11, 23], [20, 24]]) { p.r(x, y, 3, 3, '#e8ff7a'); p.r(x, y, 1, 1, '#ffffff'); }
      p.r(9, 14, 5, 5, '#1b1024'); p.r(18, 14, 5, 5, '#1b1024'); p.r(11, 15, 2, 2, '#ffffff'); p.r(20, 15, 2, 2, '#ffffff'); p.r(13, 21, 6, 1, '#1b1024');
    }],
    grass_1: grass(1), grass_2: grass(2), grass_3: grass(3),
    path_1: [(p) => {
      p.r(0, 0, N, N, '#5d4d3a');
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const n = noise(x, y, 'path'); if (n < 0.12) p.set(x, y, '#524331'); else if (n > 0.93) p.set(x, y, '#6b5a45'); }
      for (const [x, y, w] of [[5, 6, 3], [22, 11, 4], [12, 21, 3], [26, 27, 3]]) { p.r(x, y, w, 2, '#7d6d58'); p.r(x, y + 2, w, 1, '#3f3325'); }
    }, TILE],
    forest_top: [canopy, TILE],
    /* Опушка: кроны, под ними стволы и чёрная чаща. */
    forest_front: [(p) => {
      p.r(0, 0, N, N, '#060a07');
      for (const x of [4, 14, 25]) { p.r(x, 14, 4, 17, '#4a3424'); p.r(x, 14, 1, 17, '#6d4d34'); p.r(x + 3, 14, 1, 17, '#2c1f16'); p.r(x - 1, 29, 6, 2, '#3a291c'); }
      for (const [x, y, r] of [[5, 5, 9], [27, 6, 9], [16, 9, 10], [16, 1, 8]]) p.blob(x, y, r, r * 0.85, LEAF);
      p.r(0, 31, N, 1, '#0a0f0b');
    }, { outline: false }],
    reeds: [(p) => { for (const [x, y] of [[4, 12], [8, 7], [13, 10], [18, 5], [23, 11], [27, 8]]) { p.line(x, 31, x + 1, y + 5, '#6d8a4a'); p.r(x, y, 2, 6, '#8a5a30'); p.r(x, y, 1, 6, '#b5753a'); } }],
    puddle: [(p) => { p.blob(16, 18, 13, 7, ['#1c3440', '#27485a', '#3f6d82']); p.r(9, 15, 8, 1, '#8fc0d0'); p.r(19, 20, 5, 1, '#6d9db0'); }, { outline: false }],
    tent: [(p) => { for (let y = 4; y < 29; y++) { const w = Math.round((y - 3) * 0.56); p.r(16 - w, y, w, 1, '#a08a62'); p.r(16, y, w, 1, '#7d6a4a'); } for (let y = 13; y < 29; y++) { const w = Math.round((y - 12) * 0.3); p.r(16 - w, y, w * 2, 1, '#1d1610'); } p.r(15, 1, 2, 5, '#5b321a'); p.r(17, 1, 6, 3, '#3f7ad8'); }],
    pot: [(p) => pot(p, '#1a2a30', '#3f5a62')],
    pot_brewing: [(p) => {
      pot(p, '#5fdc92', '#d0ffe0');
      for (const [x, y] of [[8, 6], [14, 5], [20, 6]]) p.r(x, y, 3, 2, '#a8f5c4');
      for (const [x, y] of [[10, 1], [11, 3], [18, 0], [17, 2], [22, 2]]) p.r(x, y, 2, 1, '#dfeee6');
    }],
    pot_cracked: [(p) => { pot(p, '#1a2a30', '#3f5a62'); for (const [x, y] of [[15, 11], [14, 12], [14, 13], [15, 14], [16, 15], [16, 16], [15, 17], [14, 18], [14, 19], [15, 20], [16, 21], [17, 15], [18, 14], [19, 14], [13, 18], [12, 19]]) p.r(x, y, 2, 1, '#ff7a3c'); }],
    pot_tipped: [(p) => { p.blob(9, 26, 8, 3, ['#2a7a4c', '#3fae70', '#8ff0b0']); p.blob(19, 19, 10, 9, POT); p.r(8, 11, 4, 16, '#8a8f9f'); p.r(9, 13, 3, 12, '#0c0f12'); p.r(3, 25, 6, 3, '#5fdc92'); p.r(18, 9, 5, 2, '#8a8f9f'); }],
    mint_bush: [(p) => { p.blob(16, 23, 13, 7, ['#17452c', '#25683f', '#358a55']); for (const [x, y] of [[7, 15], [13, 10], [19, 14], [25, 16], [16, 18]]) sprig(p, x, y, true); }],
    mint_bush_picked: [(p) => { p.blob(16, 26, 11, 4, ['#1b2a1e', '#27402c', '#33553a']); for (const x of [9, 14, 19, 23]) p.r(x, 20, 1, 5, '#4a5a3c'); }],
    item_mint: [(p) => { p.line(16, 30, 16, 6, '#2a7a4c', 2); for (const [x, y, rx, ry] of [[9, 22, 7, 4], [24, 21, 7, 4], [10, 13, 6, 4], [23, 12, 6, 4], [16, 5, 4, 5]]) p.blob(x, y, rx, ry, MINT); }],
    /* Улей в расколотом камне: соты золотые, видно издали. */
    honey_bush: [(p) => { p.blob(16, 20, 13, 11, CRAG); p.blob(16, 18, 9, 8, ['#8a4d0c', '#e09a1c', '#ffd35c']); for (const [x, y] of [[9, 13], [15, 11], [12, 17], [18, 16], [14, 22], [20, 21]]) comb(p, x, y); p.r(17, 26, 2, 4, '#ffc031'); for (const [x, y] of [[4, 6], [27, 8], [22, 3]]) { p.r(x, y, 2, 1, '#ffe14a'); p.set(x, y - 1, '#ffffff'); } }],
    honey_bush_picked: [(p) => { p.blob(16, 21, 13, 10, CRAG); p.blob(16, 20, 8, 7, ['#1d140c', '#33241a', '#4a3524']); }],
    item_honey: [(p) => { p.blob(16, 19, 10, 10, ['#a8640f', '#f0a820', '#ffe08a']); p.r(9, 6, 14, 4, '#c9b79c'); p.r(8, 9, 16, 2, '#8a5a30'); p.r(11, 15, 3, 6, '#fff3c0'); }],
    glow_bush: [(p) => { p.blob(16, 27, 12, 4, MIRE); for (const [x, y, r] of [[9, 17, 5], [23, 15, 6], [16, 8, 7], [15, 22, 4]]) { p.r(x - 1, y, 3, 28 - y, '#a9cfd0'); cap(p, x, y, r); } }],
    glow_bush_picked: [(p) => { p.blob(16, 27, 11, 3, MIRE); for (const [x, y] of [[9, 23], [16, 21], [22, 23]]) p.r(x, y, 2, 5, '#5a7276'); }],
    item_glow: [(p) => { p.r(13, 14, 6, 15, '#c9e4e2'); p.r(17, 14, 2, 15, '#8fb5b8'); p.blob(16, 11, 12, 8, ['#1f7f92', '#46c3d4', '#c4fbff']); p.r(10, 8, 3, 2, '#ffffff'); p.r(19, 11, 3, 2, '#e6ffff'); }],
    rock_1: rock(1), rock_2: rock(2), rock_3: rock(3), moss_1: moss(1), moss_2: moss(2), moss_3: moss(3),
    crag_top: [(p) => { p.r(0, 0, N, N, '#332c25'); for (const [x, y, r] of [[8, 25, 9], [25, 26, 8], [16, 15, 9], [2, 11, 8], [28, 9, 9], [11, 4, 8]]) p.blob(x, y, r, r * 0.8, ['#2b251f', '#4a4137', '#63584a']); }, TILE],
    crag_front: [(p) => {
      p.r(0, 0, N, N, '#574d41');
      for (const [y, c] of [[0, '#8c7f6c'], [1, '#756a59'], [9, '#3d352c'], [10, '#7d7160'], [18, '#362f27'], [19, '#6f6454'], [26, '#2e2821']]) p.r(0, y, N, 1, c);
      for (const [x, y, h] of [[6, 1, 8], [21, 2, 7], [13, 10, 8], [28, 11, 7], [4, 19, 8], [18, 20, 7]]) { p.r(x, y, 1, h, '#332c25'); p.r(x + 1, y, 1, h, '#7d7160'); }
      p.r(0, 29, N, 3, '#1f1a15');
    }, { outline: false }],
    mire_top: [(p) => { p.r(0, 0, N, N, '#0b0a16'); for (const [x, y, r] of [[8, 26, 9], [25, 25, 9], [16, 16, 10], [2, 12, 9], [28, 9, 9], [11, 5, 9]]) p.blob(x, y, r, r * 0.85, ['#100e1f', '#1b1832', '#2b2650']); }, TILE],
    /* Край низины: корни-стволы в сизом мху. */
    mire_front: [(p) => {
      p.r(0, 0, N, N, '#08070f');
      for (const [x, w] of [[2, 5], [11, 4], [19, 6], [28, 3]]) { p.r(x, 8, w, 24, '#2f2747'); p.r(x, 8, 1, 24, '#564a80'); p.r(x + w - 1, 8, 1, 24, '#191430'); p.r(x - 1, 29, w + 2, 3, '#241d3a'); }
      for (const [x, y, r] of [[5, 5, 8], [27, 6, 8], [16, 7, 9]]) p.blob(x, y, r, r * 0.8, MIRE);
    }, { outline: false }],
    flowers: [(p) => { for (const [x, y, c] of [[6, 8, '#f4f0d8'], [20, 5, '#e88fb8'], [12, 20, '#f4f0d8'], [25, 22, '#ffd75c']]) { p.r(x + 1, y + 3, 1, 4, '#5f8a48'); p.r(x, y + 1, 3, 1, c); p.r(x + 1, y, 1, 3, c); p.set(x + 1, y + 1, '#c98a20'); } }, { outline: false }],
    stones: [(p) => { for (const [x, y, r] of [[8, 12, 4], [22, 21, 5], [24, 8, 2]]) p.blob(x, y, r, r * 0.7, CRAG); }],
    glowcaps: [(p) => { for (const [x, y, r] of [[9, 15, 5], [21, 10, 6], [23, 23, 4], [13, 25, 3]]) cap(p, x, y, r); }],
    cart: [(p) => { cartBody(p); p.blob(11, 11, 6, 6, ['#7d6a4a', '#a89268', '#d2bd8e']); p.r(18, 7, 9, 8, '#8a5a30'); p.r(18, 7, 9, 1, '#c28a4e'); p.r(18, 11, 9, 1, '#5b321a'); p.r(22, 9, 2, 3, '#f0cd6a'); }],
    cart_empty: [cartBody],
    sign_light: [(p) => { for (const [a, b] of [[16, 3], [16, 27]]) p.r(a - 1, b, 2, 4, '#ffe49a'); p.r(3, 15, 4, 2, '#ffe49a'); p.r(25, 15, 4, 2, '#ffe49a'); for (const [x, y] of [[7, 7], [23, 7], [7, 23], [23, 23]]) p.r(x, y, 2, 2, '#f0b24a'); p.blob(16, 16, 7, 7, ['#f0a030', '#ffd35c', '#fffbe0']); }],
    sign_smoke: [(p) => { const S = ['#6d6978', '#a6a2b0', '#dcd9e4']; p.blob(15, 27, 4, 4, S); p.blob(18, 20, 5, 4, S); p.blob(14, 13, 6, 5, S); p.blob(19, 6, 7, 5, S); }],
    guard_tikhon: [(p) => { guard(p); p.r(26, 6, 2, 13, '#dfe6ec'); p.r(24, 18, 6, 2, '#f0cd6a'); }],
    guard_tikhon_attack: [(p) => { guard(p, -2); p.r(20, 13, 12, 2, '#eef3f7'); p.r(20, 11, 2, 6, '#f0cd6a'); }],
    guard_tikhon_down: [(p) => {
      p.r(11, 10, 8, 7, '#8fa2bd'); p.r(12, 13, 5, 2, '#1a2130'); p.r(11, 9, 8, 2, '#c5d2e6');
      p.r(10, 17, 11, 9, '#2f63b8'); p.r(10, 17, 11, 2, '#5f95ea'); p.r(8, 25, 17, 4, '#3a4456'); p.r(23, 23, 4, 6, '#2b3342');
      p.r(1, 26, 9, 3, '#4c86e6'); p.r(4, 25, 3, 4, '#f0cd6a');
    }],
  };
  const made = new Map();
  const more = {}; // имя → функция, возвращающая готовый canvas (src/biome-art.js)
  const add = (painters) => Object.assign(more, painters);
  function draw(name) {
    if (!made.has(name)) made.set(name, ART[name] ? paint(...ART[name]) : more[name]());
    return made.get(name);
  }

  const PLACE = /^(mound|bubble|vane|plate|sack|cap|toad|honey_bush|glow_bush)(_|$)/; // нужны только в своём месте, у троп в лагере их не видно
  const late = (name) => PLACE.test(name) || (!ART[name] && !!more[name]);
  const forget = (name) => made.delete(name);

  /* Щитоносец смотрит влево и стоит слева за щитом: дерево щита и одежда становятся синими, сталь светлее. */
  function dress(name, img) {
    try {
      const S = 64;
      const base = document.createElement('canvas');
      base.width = base.height = S;
      const g = base.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, S, S);
      const image = g.getImageData(0, 0, S, S);
      const d = image.data;
      for (let i = 0; i < d.length; i += 4) {
        if (!d[i + 3]) continue;
        const light = (d[i] * 3 + d[i + 1] * 5 + d[i + 2] * 2) / 10;
        const warm = d[i] - d[i + 2];
        const x = (i / 4) % S;
        const k = warm > 12 ? (x < 34 ? 0.85 : 0.6) : 0.12; // дерево и кожа — в синее, сталь только холоднее
        const lift = x < 34 ? 1.35 : 1.6;
        const to = [light * 0.5 * lift, light * 0.82 * lift + 4, light * 1.45 * lift + 20];
        for (let c = 0; c < 3; c++) d[i + c] = Math.min(255, d[i + c] * lift * (1 - k) + to[c] * k);
      }
      g.putImageData(image, 0, 0);
      const out = document.createElement('canvas');
      out.width = out.height = S;
      const q = out.getContext('2d');
      q.imageSmoothingEnabled = false;
      if (name === 'guard_tikhon_down') { // сидит: ноги подогнуты, щит лежит рядом
        q.drawImage(base, 30, 6, 32, 34, 20, 24, 32, 34);
        q.save();
        q.translate(14, 54);
        q.rotate(-1.35);
        q.drawImage(base, 8, 8, 26, 50, -8, -12, 15, 28);
        q.restore();
      } else if (name === 'guard_tikhon_attack') {
        q.translate(32, 60);
        q.rotate(-0.16);
        q.drawImage(base, -36, -58, S, S);
      } else q.drawImage(base, 0, 0);
      return out;
    } catch {
      return null;
    }
  }

  let spot = null;
  function glow() {
    if (spot) return spot;
    spot = document.createElement('canvas');
    spot.width = spot.height = 64;
    const g = spot.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(90,220,235,.5)');
    grad.addColorStop(1, 'rgba(40,120,200,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return spot;
  }

  /* Значок отряда в кружке: клин, дуга обхода, лук, ползуны; color — откуда пришли. */
  function role(g, id, x, y, size, color) {
    const r = size / 2;
    const line = (...points) => { g.beginPath(); points.forEach(([i, j], k) => (k ? g.lineTo(i * r, j * r) : g.moveTo(i * r, j * r))); g.stroke(); };
    const arc = (i, j, k, from, to) => { g.beginPath(); g.arc(i * r, j * r, k * r, from, to); g.stroke(); };
    g.save();
    g.translate(x, y);
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fillStyle = '#1a1217';
    g.fill();
    g.lineWidth = Math.max(1.5, r * 0.18);
    g.strokeStyle = color;
    g.stroke();
    g.strokeStyle = g.fillStyle = '#fff4e2';
    g.lineCap = g.lineJoin = 'round';
    if (id === 'flank') { arc(0, 0.15, 0.45, Math.PI, Math.PI * 1.95); line([0.2, 0], [0.46, 0.2], [0.66, -0.08]); }
    else if (id === 'archers') { arc(-0.25, 0, 0.55, -Math.PI / 2.4, Math.PI / 2.4); line([-0.5, 0], [0.6, 0]); line([0.38, -0.2], [0.6, 0], [0.38, 0.2]); }
    else if (id === 'wolf') { // морда анфас: уши, скулы, нос
      g.beginPath();
      [[-0.55, -0.62], [-0.2, -0.3], [0.2, -0.3], [0.55, -0.62], [0.56, 0.06], [0.16, 0.6], [-0.16, 0.6], [-0.56, 0.06]].forEach(([i, j], k) => (k ? g.lineTo(i * r, j * r) : g.moveTo(i * r, j * r)));
      g.closePath();
      g.fill();
      g.fillStyle = '#1a1217';
      for (const [i, j, k] of [[-0.24, 0, 0.1], [0.24, 0, 0.1], [0, 0.44, 0.12]]) { g.beginPath(); g.arc(i * r, j * r, k * r, 0, Math.PI * 2); g.fill(); }
    } else if (id === 'crawlers') for (const i of [-0.42, 0, 0.42]) { g.beginPath(); g.arc(i * r, (i ? 0.08 : -0.08) * r, r * 0.2, 0, Math.PI * 2); g.fill(); }
    else { g.beginPath(); g.moveTo(0, -0.5 * r); g.lineTo(0.5 * r, 0.4 * r); g.lineTo(-0.5 * r, 0.4 * r); g.closePath(); g.fill(); }
    g.restore();
  }
  function title(g, text, x, y, size, color) {
    g.save();
    g.font = '700 ' + Math.round(size) + 'px "Segoe UI", Roboto, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(3, size * 0.3);
    g.strokeStyle = '#0d0a0d';
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
    g.restore();
  }

  const INDOORS = '#6a6259'; // пол локации
  const UNSURE = '#5a5148'; // конец тропы: цвет одинаков у всех, чтобы карта не выдала, куда она ведёт
  const PLAN = ['#6b5a45', '#4d6b40', '#3f6d82', '#8f8370', '#454d78']; // по кодам map.ground
  function chart({ map, hero, camp }, { explored, exits = [], finds, chosen, wide }) {
    const { trailOf } = root.CampView;
    const s = Math.max(2, Math.floor(wide / map.w));
    const canvas = document.createElement('canvas');
    canvas.width = map.w * s;
    canvas.height = map.h * s;
    const g = canvas.getContext('2d');
    g.fillStyle = '#0b0d0b';
    g.fillRect(0, 0, canvas.width, canvas.height);
    const { FLOOR, CHASM } = root.MapGen;
    map.tiles.forEach((t, c) => {
      if (!explored[c] || (t !== FLOOR && t !== CHASM)) return;
      g.fillStyle = t === CHASM ? '#1d1a22' : map.biome && !map.ground[c] ? INDOORS : map.lands && map.lands[c] ? UNSURE : PLAN[map.ground[c]] || PLAN[1];
      g.fillRect((c % map.w) * s, Math.floor(c / map.w) * s, s, s);
    });
    const at = (p) => [(p.x + 0.5) * s, (p.y + 0.5) * s];
    const badge = (name, p, k) => { const [x, y] = at(p); g.imageSmoothingEnabled = false; g.drawImage(draw(name), x - k / 2, y - k / 2, k, k); };
    const k = Math.max(16, canvas.width / 18);
    for (const b of camp.bushes) if (!b.picked && explored[b.y * map.w + b.x]) badge('item_' + b.herb, b, k);
    for (const f of finds) if (f.shown || (!f.done && explored[f.y * map.w + f.x])) badge('sign_' + f.sign, f, k);
    if (!map.biome) badge('pot', camp.pot, k * 1.3);
    const size = canvas.width / 23;
    for (const q of exits) {
      if (!q.seen && !q.spotted && q.to !== 'camp') continue;
      const [x, y] = at(q);
      const { name, color } = trailOf(q);
      if (q.to === chosen) { g.strokeStyle = color; g.lineWidth = Math.max(2, s / 2); g.strokeRect(x - k * 0.7, y - k * 0.7, k * 1.4, k * 1.4); }
      if (!q.seen) { title(g, '?', x, y, size * 1.6, color); continue; }
      g.fillStyle = color; // цвет тот же, что у строки в списке
      g.fillRect(x - k * 0.55, y + k * 0.42, k * 1.1, Math.max(3, k * 0.16));
      badge('signpost', q, k * 1.1);
      if (q.to === 'camp') continue;
      g.font = '700 ' + Math.round(size * 0.85) + 'px "Segoe UI", Roboto, sans-serif';
      const half = g.measureText(name).width / 2 + 4;
      title(g, name, Math.min(canvas.width - half, Math.max(half, x)), Math.min(canvas.height - size, y + k), size * 0.85, color);
    }
    const [x, y] = at(hero);
    g.beginPath();
    g.arc(x, y, k * 0.32, 0, 7);
    g.lineWidth = k * 0.16;
    g.strokeStyle = '#0d0a0d';
    g.stroke();
    g.fillStyle = '#7fb4e8';
    g.fill();
    return canvas;
  }

  function files() {
    const meta = document.querySelector('meta[name="camp-art"]');
    const text = meta ? meta.content.trim() : '?';
    return text === '?' ? NAMES : text.split(/\s+/).filter((name) => NAMES.includes(name));
  }

  root.CampArt = { NAMES, GUARDS, add, draw, late, forget, dress, glow, role, title, chart, files };
})(typeof self !== 'undefined' ? self : this);
