/* Отрисовка этажа на canvas. Глобал: MapRender.
 * Текстуры берутся из assets/textures/<имя>.png; пока файла нет — пиксельная замена 16x16.
 *
 * Состояние вида: { map, hero, explored, visible, opened, reveal, opaque(x, y), target? } и необязательное для игры:
 *   beings   существа вместо map.enemies/boss/npc/dragon; corpses — тела; lights — [{ x, y, radius, power }]
 *   exit     клетка открытого выхода или null
 *   flats    плоские рисунки на полу: [{ name, x, y }]; у существа always — рисовать и на разведанной, но не видимой клетке
 *   paintGround(g, box), paintOver(g, box) — свои рисунки под фигурами и поверх света; box = { s, ox, oy, px }
 * Карта с map.ground (лагерь) рисуется лесом, травой и тропой; временные рисунки к ней — camp-art.js.
 * Карта с map.biome — полом и стенами биома; размеры его предметов — def.view (docs/biomes.md). У плоских рисунков бывают size (в клетках, вокруг x, y), alpha и glow.
 * У существа и героя могут быть поля анимации: dx, dy (сдвиг в клетках), alpha, grow, tilt, flash (цвет); lying — лежит: тусклее и без уголков. */
(function (root) {
  'use strict';

  const { WALL, FLOOR, CHASM, hashString, computeFov, useMap } = root.MapGen;
  const { OBJECTS, WALLS, ENEMIES, MARKERS, LOOKS } = root.Content;
  const PX = 16;         // сторона процедурного спрайта
  const SUB = 4;         // ячеек карты света на клетку
  const VIEW_RADIUS = 9;
  const TEXTURES = [...new Set(['floor_1', 'floor_2', 'floor_3', 'wall_top', ...WALLS.fronts.map((f) => f.id),
    ...Object.keys(WALLS.overlays), ...Object.keys(OBJECTS), ...Object.keys(MARKERS),
    ...Object.keys(LOOKS), 'hero_bow', 'exit', ...Object.keys(ENEMIES).filter((id) => id !== 'mimic'), 'brazier_tipped', 'table_note', 'larva', 'cocoon', 'beetle', 'keen_archer'])].filter((id) => id !== 'sporeling' && id !== 'angler' && id !== 'brute_seesaw' && id !== 'wolf' && id !== 'recruit' && id !== 'tree_mimic' && id !== 'stone_ridge' && id !== 'final_roots' && id !== 'dark'); // у мимика облик по disguise, споровик, волк и гряда — в рисунках лагеря
  /* Кадры героя: сколько рисунков есть у каждого действия (assets/textures/<облик>_<действие>_<номер>.png).
   * 0 — рисунков нет, стоит обычная картинка. Номер вписываем, когда файлы готовы: запрос отсутствующего файла — ошибка в консоли. */
  const FRAMES = {
    hero: { idle: 4, walk: 4, attack: 3, hurt: 2 },
    hero_bow: { idle: 4, walk: 4, attack: 3, hurt: 2 },
  };
  /* pose = [действие, доля 0..1] → имя рисунка или '', если кадров нет. */
  function frameOf(name, pose) {
    const count = pose && FRAMES[name] ? FRAMES[name][pose[0]] : 0;
    return count ? name + '_' + pose[0] + '_' + (1 + Math.min(count - 1, Math.floor(pose[1] * count))) : '';
  }
  const BACKGROUND = '#08070a';

  // ---------- процедурные спрайты ----------

  /* Рисование прямоугольниками по сетке 16x16; тёмный контур добавляется сам. */
  function makeSprite(draw, { outline = true, alpha = 1 } = {}) {
    const grid = new Array(PX * PX).fill(null);
    const r = (x, y, w, h, color) => {
      for (let j = y; j < y + h; j++) {
        for (let i = x; i < x + w; i++) {
          if (i >= 0 && j >= 0 && i < PX && j < PX) grid[j * PX + i] = color;
        }
      }
    };
    draw(r);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = PX;
    const g = canvas.getContext('2d');
    for (let y = 0; y < PX; y++) {
      for (let x = 0; x < PX; x++) {
        let color = grid[y * PX + x];
        g.globalAlpha = alpha;
        if (!color && outline) {
          const near = (i, j) => i >= 0 && j >= 0 && i < PX && j < PX && grid[j * PX + i];
          if (near(x - 1, y) || near(x + 1, y) || near(x, y - 1) || near(x, y + 1)) {
            color = '#0d0a0d';
            g.globalAlpha = 0.9;
          }
        }
        if (!color) continue;
        g.fillStyle = color;
        g.fillRect(x, y, 1, 1);
      }
    }
    return canvas;
  }

  const noise = (x, y, k) => (hashString(x + ',' + y + ',' + k) % 1000) / 1000;

  function floorTile(variant) {
    return (r) => {
      r(0, 0, 16, 16, '#4b474c');
      const slabs = [
        [[0, 0, 9, 7], [10, 0, 6, 7], [0, 8, 5, 8], [6, 8, 10, 8]],
        [[0, 0, 5, 8], [6, 0, 10, 8], [0, 9, 10, 7], [11, 9, 5, 7]],
        [[0, 0, 16, 7], [0, 8, 7, 8], [8, 8, 8, 8]],
      ][variant];
      r(0, 0, 16, 16, '#343138');
      slabs.forEach(([x, y, w, h], i) => {
        const base = ['#514d53', '#4b474e', '#555055', '#4e4a50'][(i + variant) % 4];
        r(x, y, w, h, base);
        r(x, y, w, 1, '#5f5a5f');
        r(x, y + h - 1, w, 1, '#423e45');
      });
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const n = noise(x, y, variant);
          if (n < 0.035) r(x, y, 1, 1, '#3c3940');
          else if (n > 0.975) r(x, y, 1, 1, '#66605f');
        }
      }
      if (variant === 2) { // трещина
        [[3, 2], [4, 3], [5, 3], [6, 4], [6, 5], [10, 10], [11, 11], [11, 12], [12, 13]]
          .forEach(([x, y]) => r(x, y, 1, 1, '#2b282f'));
      }
    };
  }

  const bricks = (r) => {
    r(0, 0, 16, 16, '#1f1a20');
    for (let row = 0; row < 4; row++) {
      const shift = row % 2 ? -4 : 0;
      for (let k = 0; k < 3; k++) {
        const x = k * 8 + shift;
        const y = row * 4;
        r(x, y, 7, 3, ['#6a5f5f', '#625757', '#706462'][(k * 2 + row) % 3]);
        r(x, y, 7, 1, '#81736d');
      }
    }
    r(0, 14, 16, 2, '#2b242a');
    r(0, 0, 16, 1, '#8d7e76');
  };

  const wallTop = (r) => {
    r(0, 0, 16, 16, '#29252d');
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const n = noise(x, y, 'top');
        if (n < 0.07) r(x, y, 1, 1, '#221e26');
        else if (n > 0.95) r(x, y, 1, 1, '#332e37');
      }
    }
  };

  const humanoid = (r, c) => { // общий силуэт: голова, торс, ноги
    r(6, 2, 4, 4, c.head);
    r(5, 6, 6, 5, c.body);
    r(5, 11, 2, 3, c.legs);
    r(9, 11, 2, 3, c.legs);
  };

  const dragon = (r, light, dark) => {
    r(7, 2, 6, 5, light);
    r(8, 0, 1, 2, '#ffe0b0');
    r(11, 0, 1, 2, '#ffe0b0');
    r(12, 5, 2, 2, light);
    r(4, 7, 8, 6, light);
    r(7, 8, 4, 5, '#ffe0d4');
    r(2, 4, 4, 4, dark);
    r(1, 11, 4, 2, light);
    r(0, 9, 2, 3, dark);
    r(5, 13, 2, 2, dark);
    r(9, 13, 2, 2, dark);
  };

  const flame = (r, x, y, s) => {
    r(x - s, y, s * 2 + 2, 3, '#e0561c');
    r(x - s + 1, y - 2, s * 2, 4, '#f58a24');
    r(x, y - 4, 2, 5, '#ffb53d');
    r(x, y, 2, 3, '#fff0a8');
  };

  /* Клетка пропасти 64x64: каменный край, обрыв под дальним краем и темнота.
   * open(dx, dy) — есть ли пропасть в соседней клетке; x, y задают рисунок камней. */
  function chasmTile(open, x, y) {
    const N = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = N;
    const g = canvas.getContext('2d');
    const image = g.createImageData(N, N);
    const shade = (hex, k) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) * k);
    const VOID = shade('#050407', 1);
    const far = 999;
    const top = !open(0, -1) ? 0 : !open(0, -2) ? N : far; // обрыв виден и на второй клетке вниз
    // Камни кладки: длина 11-16, неровный внутренний край; along — координата вдоль края.
    const stone = (along, side) => {
      let n = Math.floor(along / 13);
      const shift = Math.floor(noise(n, side, 'joint') * 5);
      const start = n * 13 + shift;
      if (along < start) n--;
      return { joint: along === start, width: 7 + Math.floor(noise(n, side, 'width') * 4), tone: 0.82 + noise(n, side, 'tone') * 0.3 };
    };
    /* Камень зависит только от места вдоль края, зерно — от точки 2×2, трещины — от полосы в 8 точек: считаем их по разу, а не для каждой точки. */
    const row = (from, side) => Array.from({ length: N }, (_, i) => stone(from * N + i, side));
    const edges = []; // [камни вдоль края, сторона, расстояние до края, вдоль чего идут камни]
    if (!open(0, -1)) edges.push({ stones: row(x, y * 4), side: 'top', d: (i, j) => j });
    if (!open(0, 1)) edges.push({ stones: row(x, y * 4 + 1), side: 'bottom', d: (i, j) => N - 1 - j });
    if (!open(-1, 0)) edges.push({ stones: row(y, x * 4 + 1002), side: 'left', d: (i) => i, down: true });
    if (!open(1, 0)) edges.push({ stones: row(y, x * 4 + 1003), side: 'right', d: (i) => N - 1 - i, down: true });
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { // внутренний угол
      if (open(dx, dy) || !open(dx, 0) || !open(0, dy)) continue;
      edges.push({ stones: row(x, 7), side: dy < 0 ? 'top' : 'bottom', d: (i, j) => Math.max(dx < 0 ? i : N - 1 - i, dy < 0 ? j : N - 1 - j) });
    }
    const flanks = edges.filter((e) => e.side === 'left' || e.side === 'right');
    const lit = top !== far || flanks.length > 0;
    const DARK = shade('#1b171c', 1);
    const [LIP, LOW, MID] = ['#a29387', '#8d7f76', '#766b66'].map((c) => shade(c, 1));
    const CLIFF = Array.from({ length: 16 }, (_, k) => shade('#6d5f5d', k / 9).map((v, n) => Math.max(v, VOID[n])));
    const grains = new Float64Array(N * N / 4).fill(-1);
    const grainAt = (i, j) => {
      const k = (j >> 1) * (N / 2) + (i >> 1);
      if (grains[k] < 0) grains[k] = noise((x * N + i) >> 1, (y * N + j) >> 1, 'rock');
      return grains[k];
    };
    const cracks = new Map();
    const strips = top === far ? [] : Array.from({ length: N / 8 }, (_, k) => Math.floor(noise((x * N >> 3) + k, 0, 'ledge') * 9));
    const crackAt = (wx3, depth) => {
      const level = (depth + wx3 * 5) >> 4;
      const key = wx3 + ',' + level;
      let v = cracks.get(key);
      if (v === undefined) cracks.set(key, v = noise(wx3, level, 'crack'));
      return v;
    };
    const data = image.data;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        let rim = null;
        let s = null;
        let d = far;
        for (const e of edges) {
          const away = e.d(i, j);
          const st = e.stones[e.down ? j : i];
          if (away < st.width && away < d) { rim = e; s = st; d = away; }
        }
        const q = (j * N + i) * 4;
        let color = VOID;
        let k = 1;
        if (rim) {
          if (s.joint || d === s.width - 1) color = DARK;
          else {
            color = d < 2 ? LIP : rim.side === 'bottom' && d > s.width - 4 ? LOW : MID;
            k = s.tone * (0.88 + grainAt(i, j) * 0.24);
          }
        } else if (lit) {
          let light = 0;
          const depth = top + j;
          if (top !== far && depth < 84) { // слоистый обрыв, уходящий в темноту
            const ledge = (depth + strips[i >> 3]) % 15 === 0;
            light = Math.max(0, 1 - depth / 84) ** 1.7 * (0.7 + crackAt((x * N + i) >> 3, depth) * 0.45) * (ledge ? 0.45 : 1);
          }
          for (const e of flanks) light = Math.max(light, (1 - e.d(i, j) / 26) * 0.5);
          if (light > 0) {
            const step = Math.round(light * (0.85 + grainAt(i, j) * 0.3) * 9);
            if (step > 0) color = CLIFF[step];
          }
        }
        data[q] = color[0] * k;
        data[q + 1] = color[1] * k;
        data[q + 2] = color[2] * k;
        data[q + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
    return canvas;
  }

  const teeth = (r, x, y, w) => { // пасть мимика: тёмный провал, зубы сверху и снизу
    r(x, y, w, 4, '#3a0d12');
    for (let i = 0; i < w; i += 2) { r(x + i, y, 1, 1, '#f2ead2'); r(x + i, y + 3, 1, 1, '#f2ead2'); }
    r(x + (w >> 1) - 1, y + 2, 3, 3, '#c8434f');
  };
  const eyes = (r, x, y, gap) => { for (const i of [x, x + gap]) { r(i, y, 2, 2, '#ffd23f'); r(i + 1, y, 1, 2, '#7a1010'); } };

  const PROCEDURAL = {
    mimic_chest: [(r) => { r(2, 2, 12, 5, '#9a5e2c'); r(3, 1, 10, 1, '#b5753a'); r(2, 10, 12, 4, '#7a4620'); r(3, 2, 1, 12, '#c79a45'); r(12, 2, 1, 12, '#c79a45'); teeth(r, 3, 7, 10); eyes(r, 5, 3, 4); }],
    mimic_door: [(r) => { r(1, 1, 14, 14, '#4a3f3c'); r(3, 2, 10, 13, '#7b4a26'); r(3, 2, 3, 13, '#8c5730'); r(3, 13, 10, 1, '#8f8a86'); teeth(r, 3, 8, 10); eyes(r, 5, 4, 4); }],
    mimic_bookshelf: [(r) => { r(2, 1, 12, 14, '#5c3a20'); r(3, 2, 10, 4, '#1c130f'); r(3, 12, 10, 2, '#1c130f'); ['#a5432f', '#4a7a5a', '#c79a45', '#4f6796', '#8c4a78'].forEach((c, i) => r(3 + i * 2, 12, 1, 2, c)); teeth(r, 3, 7, 10); eyes(r, 5, 3, 4); }],
    corpse: [(r) => { r(2, 9, 12, 4, '#5a1418'); r(4, 12, 9, 2, '#45100f'); r(3, 8, 3, 3, '#c9b79c'); r(6, 8, 5, 3, '#6a5a4c'); r(11, 9, 3, 1, '#c9b79c'); r(11, 11, 3, 1, '#a99a82'); r(7, 11, 3, 1, '#c9b79c'); }],
    floor_1: [floorTile(0), { outline: false }],
    floor_2: [floorTile(1), { outline: false }],
    floor_3: [floorTile(2), { outline: false }],
    wall_front: [bricks, { outline: false }],
    wall_top: [wallTop, { outline: false }],
    wall_front_2: [(r) => { bricks(r); r(8, 8, 7, 3, '#241d23'); r(9, 10, 5, 1, '#3a3036'); }, { outline: false }],
    wall_front_3: [(r) => { bricks(r); [[4, 2], [5, 3], [5, 4], [6, 5], [6, 6], [7, 7]].forEach(([x, y]) => r(x, y, 1, 1, '#1f1a20')); r(11, 9, 3, 2, '#4d5a3c'); }, { outline: false }],
    wall_torch: [(r) => { r(7, 8, 2, 6, '#7a4a26'); r(6, 10, 4, 1, '#8f8a86'); r(6, 5, 4, 3, '#f58a24'); r(7, 2, 2, 5, '#ffcf5a'); }],
    wall_chains: [(r) => { for (const x of [4, 10]) { for (let y = 1; y < 11; y += 2) r(x, y, 1, 1, '#a9a3a0'), r(x + 1, y + 1, 1, 1, '#85807e'); r(x - 1, 11, 4, 1, '#a9a3a0'); r(x - 1, 12, 1, 2, '#a9a3a0'); r(x + 2, 12, 1, 2, '#a9a3a0'); } }],
    wall_banner: [(r) => { r(2, 1, 12, 1, '#8a8480'); r(4, 2, 8, 10, '#9a2f2c'); r(4, 12, 2, 2, '#9a2f2c'); r(10, 12, 2, 2, '#9a2f2c'); r(7, 4, 2, 5, '#d8a848'); }],
    wall_grate: [(r) => { r(3, 3, 10, 10, '#08070a'); r(3, 3, 10, 1, '#8b7a6e'); r(3, 12, 10, 1, '#8b7a6e'); for (const x of [3, 6, 9, 12]) r(x, 3, 1, 10, '#8b7a6e'); }],
    wall_lever: [(r) => { r(5, 7, 6, 6, '#5a5356'); r(6, 8, 4, 4, '#2b262c'); r(8, 3, 2, 6, '#8a5a30'); r(8, 2, 3, 2, '#d9634a'); }],
    wall_lever_on: [(r) => { r(5, 5, 6, 6, '#5a5356'); r(6, 6, 4, 4, '#2b262c'); r(8, 8, 2, 5, '#8a5a30'); r(8, 13, 3, 2, '#8fd07a'); }],
    wall_crack: [(r) => { [[8, 1], [8, 2], [7, 3], [7, 4], [8, 5], [9, 6], [9, 7], [8, 8], [7, 9], [7, 10], [6, 11], [6, 12], [10, 8], [11, 9], [6, 5], [5, 6]].forEach(([x, y]) => r(x, y, 1, 1, '#0a080b')); }, { outline: false }],
    exit: [(r) => { r(1, 1, 14, 14, '#857b76'); r(3, 3, 10, 12, '#bfe0f5'); r(5, 5, 6, 10, '#f2fbff'); r(3, 12, 10, 1, '#93bfdc'); r(3, 9, 10, 1, '#d5ecf9'); }],
    gold: [(r) => { r(2, 10, 6, 3, '#c79a45'); r(2, 9, 6, 1, '#f0cd6a'); r(8, 8, 6, 5, '#c79a45'); r(8, 7, 6, 1, '#f0cd6a'); r(5, 6, 6, 2, '#d8a848'); r(5, 5, 6, 1, '#ffe49a'); }],
    item_weapon: [(r) => { for (let i = 0; i < 9; i++) r(12 - i, 2 + i, 2, 2, '#c5cdd6'); r(3, 9, 5, 2, '#b9853c'); r(2, 12, 2, 2, '#8a5a30'); }],
    item_bow: [(r) => { r(6, 1, 3, 1, '#a9672f'); r(9, 2, 2, 3, '#a9672f'); r(11, 5, 1, 6, '#a9672f'); r(9, 11, 2, 3, '#a9672f'); r(6, 14, 3, 1, '#a9672f'); r(6, 2, 1, 12, '#d8ccb0'); r(2, 7, 9, 1, '#e8e8e8'); }],
    item_offhand: [(r) => { r(3, 2, 10, 8, '#8b97a6'); r(4, 10, 8, 2, '#8b97a6'); r(6, 12, 4, 2, '#8b97a6'); r(7, 3, 2, 9, '#c3a350'); r(4, 6, 8, 2, '#c3a350'); }],
    item_armor: [(r) => { r(3, 2, 10, 4, '#8f8a86'); r(6, 2, 4, 1, '#17131a'); r(4, 6, 8, 8, '#746c6a'); r(7, 5, 2, 8, '#aaa29d'); }],
    item_amulet: [(r) => { r(4, 1, 1, 5, '#c79a45'); r(11, 1, 1, 5, '#c79a45'); r(5, 6, 2, 1, '#c79a45'); r(9, 6, 2, 1, '#c79a45'); r(6, 7, 4, 5, '#d9628f'); r(7, 8, 1, 2, '#ffd0e0'); }],
    item_ring: [(r) => { r(5, 5, 6, 2, '#e0b04c'); r(5, 12, 6, 2, '#c79a45'); r(3, 7, 2, 5, '#e0b04c'); r(11, 7, 2, 5, '#c79a45'); r(6, 2, 4, 3, '#7fe0d0'); }],
    hero_bow: [(r) => { humanoid(r, { head: '#4f7a5c', body: '#6b5236', legs: '#3c3539' }); r(7, 4, 3, 2, '#d8b08c'); r(5, 9, 6, 1, '#2b1a10'); r(12, 2, 1, 2, '#a9672f'); r(13, 4, 1, 6, '#a9672f'); r(12, 10, 1, 2, '#a9672f'); r(9, 7, 4, 1, '#e8e8e8'); }],
    wall_roots: [(r) => { r(4, 1, 8, 2, '#6b5236'); [[4, 9], [6, 6], [8, 11], [10, 7], [11, 4]].forEach(([x, h]) => r(x, 2, 1, h, '#7d6242')); }],
    altar: [(r) => { r(1, 6, 14, 3, '#9a918c'); r(2, 9, 12, 5, '#6d6562'); r(3, 3, 1, 3, '#efe3c0'); r(12, 3, 1, 3, '#efe3c0'); r(3, 2, 1, 1, '#ffb53d'); r(12, 2, 1, 1, '#ffb53d'); r(6, 5, 4, 1, '#a4502c'); }],
    column: [(r) => { r(3, 1, 10, 3, '#9d9591'); r(5, 4, 6, 8, '#847c79'); r(6, 4, 1, 8, '#aaa29d'); r(3, 12, 10, 3, '#746c6a'); }],
    column_broken: [(r) => { r(5, 5, 5, 7, '#847c79'); r(6, 4, 2, 2, '#aaa29d'); r(3, 12, 10, 2, '#746c6a'); r(11, 9, 4, 3, '#8d8581'); }],
    bookshelf: [(r) => { r(2, 1, 12, 14, '#5c3a20'); for (const y of [2, 6, 10]) { r(3, y, 10, 3, '#1c130f'); ['#a5432f', '#4a7a5a', '#c79a45', '#4f6796', '#8c4a78'].forEach((c, i) => r(3 + i * 2, y, 1, 3, c)); } }],
    cage: [(r) => { r(2, 2, 12, 1, '#8b7a6e'); r(2, 13, 12, 1, '#8b7a6e'); for (const x of [2, 5, 8, 11, 13]) r(x, 2, 1, 12, '#8b7a6e'); }],
    chest_open: [(r) => { r(2, 2, 12, 4, '#7a4620'); r(3, 3, 10, 3, '#2a1a10'); r(2, 7, 12, 7, '#8a5227'); r(3, 7, 10, 2, '#1a100a'); r(7, 9, 2, 2, '#c79a45'); }],
    door_open: [(r) => { r(1, 1, 14, 3, '#7d746f'); r(1, 1, 2, 14, '#7d746f'); r(13, 1, 2, 14, '#7d746f'); r(3, 4, 2, 11, '#7b4a26'); }],
    oil_puddle: [(r) => { r(3, 6, 10, 5, '#14121a'); r(5, 5, 7, 7, '#14121a'); r(2, 8, 12, 2, '#14121a'); r(5, 7, 3, 1, '#4a4658'); }],
    spike_trap: [(r) => { r(2, 2, 12, 12, '#4f4c52'); for (const x of [4, 7, 10]) for (const y of [4, 7, 10]) { r(x, y, 2, 2, '#1c1a1f'); r(x, y - 1, 1, 2, '#d5d2d0'); } }],
    crate: [(r) => { r(2, 2, 12, 12, '#8a5a30'); r(3, 3, 10, 10, '#a06c3b'); r(2, 7, 12, 1, '#6a4322'); for (let i = 0; i < 9; i++) r(3 + i, 3 + i, 2, 1, '#6a4322'); }],
    urn: [(r) => { r(6, 2, 4, 1, '#b5724d'); r(7, 3, 2, 2, '#8d5438'); r(4, 5, 8, 6, '#a4643f'); r(5, 11, 6, 3, '#8d5438'); r(5, 6, 1, 4, '#c98a62'); }],
    table: [(r) => { r(1, 5, 14, 5, '#8a5a30'); r(1, 5, 14, 1, '#a9743f'); r(2, 10, 2, 4, '#5c3a20'); r(12, 10, 2, 4, '#5c3a20'); r(5, 4, 2, 2, '#d8ccb0'); }],
    table_note: [(r) => { r(1, 5, 14, 5, '#8a5a30'); r(1, 5, 14, 1, '#a9743f'); r(2, 10, 2, 4, '#5c3a20'); r(12, 10, 2, 4, '#5c3a20'); r(5, 3, 6, 5, '#f2ead2'); r(6, 4, 4, 1, '#8a7f66'); r(6, 6, 3, 1, '#8a7f66'); }],
    bones: [(r) => { r(4, 5, 5, 4, '#d8ccb0'); r(5, 7, 1, 1, '#17131a'); r(7, 7, 1, 1, '#17131a'); r(3, 11, 9, 1, '#c2b598'); r(9, 9, 5, 1, '#c2b598'); }],
    brazier_tipped: [(r) => { r(3, 6, 6, 6, '#55504f'); r(4, 7, 3, 4, '#17120f'); r(9, 7, 4, 1, '#74706f'); r(9, 10, 4, 1, '#74706f'); r(1, 11, 3, 2, '#6b6462'); }],
    larva: [(r) => { r(3, 9, 9, 4, '#d8c9a3'); r(5, 8, 6, 1, '#e8dcbc'); r(2, 11, 2, 2, '#5b3a2c'); r(6, 9, 1, 4, '#b8a67e'); r(9, 9, 1, 4, '#b8a67e'); }],
    cocoon: [(r) => { r(5, 2, 6, 12, '#d8ccb0'); r(4, 4, 8, 9, '#c4b896'); r(6, 5, 4, 6, '#2b2622'); r(3, 13, 10, 1, '#b9ad8c'); }],
    beetle: [(r) => { r(4, 3, 8, 7, '#2c3444'); r(5, 4, 2, 5, '#4a566c'); r(5, 10, 6, 3, '#222836'); r(4, 13, 2, 2, '#b3402e'); r(10, 13, 2, 2, '#b3402e'); r(2, 6, 2, 1, '#222836'); r(12, 6, 2, 1, '#222836'); r(2, 9, 2, 1, '#222836'); r(12, 9, 2, 1, '#222836'); }],
    rubble: [(r) => { r(4, 8, 4, 3, '#7d7572'); r(8, 9, 5, 3, '#6b6462'); r(6, 6, 3, 2, '#8d8581'); r(3, 11, 2, 2, '#6b6462'); }],
    cobweb: [(r) => { for (let i = 0; i < 12; i++) { r(i, 0, 1, 1, '#b9b4b2'); r(0, i, 1, 1, '#b9b4b2'); if (i < 9) r(i, i, 1, 1, '#8f8a88'); if (i < 7) r(i, 6 - i, 1, 1, '#8f8a88'); if (i < 11) r(i, 10 - i, 1, 1, '#8f8a88'); } }, { outline: false, alpha: 0.7 }],
    mushrooms: [(r) => { r(3, 7, 6, 3, '#7fb5ae'); r(5, 10, 2, 4, '#d8ccb0'); r(9, 9, 5, 2, '#5f958f'); r(11, 11, 1, 3, '#d8ccb0'); r(4, 7, 2, 1, '#b9e2da'); }],
    medicine: [(r) => { r(6, 1, 4, 2, '#8a5a30'); r(7, 3, 2, 3, '#cfe3ea'); r(4, 6, 8, 8, '#cfe3ea'); r(5, 8, 6, 5, '#f0629a'); r(7, 8, 2, 5, '#fff'); r(5, 10, 6, 1, '#fff'); }],
    dragon_sick: [(r) => { dragon(r, '#c58a9c', '#a26c80'); r(9, 4, 2, 1, '#2a1a22'); r(12, 1, 1, 2, '#8fc6e8'); }],
    dragon: [(r) => { dragon(r, '#f58fb6', '#d9628f'); r(9, 3, 1, 2, '#2a1a22'); r(11, 3, 1, 2, '#2a1a22'); }],
    microbe: [(r) => { r(4, 4, 8, 8, '#7fc23a'); r(3, 5, 10, 6, '#7fc23a'); for (const [x, y] of [[7, 1], [7, 13], [1, 7], [13, 7], [3, 3], [12, 3], [3, 12], [12, 12]]) r(x, y, 2, 2, '#4f8a22'); r(5, 6, 2, 2, '#fff'); r(9, 6, 2, 2, '#fff'); r(6, 7, 1, 1, '#a01c1c'); r(9, 7, 1, 1, '#a01c1c'); r(5, 10, 6, 1, '#274a10'); }],
    pit: [(r) => {
      r(0, 0, 16, 16, '#3a3439');
      r(1, 1, 14, 14, '#231d25');
      r(2, 2, 12, 3, '#54484a');
      r(2, 5, 12, 2, '#2f272d');
      r(2, 7, 12, 7, '#050407');
      r(4, 5, 1, 3, '#54484a');
      r(10, 5, 2, 2, '#54484a');
    }, { outline: false }],
    door: [(r) => {
      r(1, 1, 14, 14, '#4a3f3c');
      r(3, 2, 10, 13, '#7b4a26');
      r(3, 2, 3, 13, '#8c5730');
      r(9, 2, 1, 13, '#5c351b');
      r(6, 2, 1, 13, '#5c351b');
      r(3, 4, 10, 1, '#8f8a86');
      r(3, 11, 10, 1, '#8f8a86');
      r(10, 7, 2, 2, '#e0b04c');
    }],
    chest: [(r) => {
      r(2, 4, 12, 5, '#9a5e2c');
      r(3, 3, 10, 1, '#b5753a');
      r(2, 9, 12, 5, '#7a4620');
      r(2, 8, 12, 1, '#3a2314');
      r(3, 4, 1, 10, '#c79a45');
      r(12, 4, 1, 10, '#c79a45');
      r(7, 7, 2, 4, '#f0cd6a');
      r(7, 9, 2, 1, '#3a2314');
    }],
    oil_barrel: [(r) => {
      r(4, 2, 8, 12, '#6d4122');
      r(3, 4, 10, 8, '#7d4c28');
      r(5, 3, 2, 11, '#93602f');
      r(3, 5, 10, 1, '#8a8a90');
      r(3, 10, 10, 1, '#8a8a90');
      r(5, 2, 6, 2, '#171319');
      r(9, 4, 2, 5, '#171319');
      r(9, 9, 1, 2, '#171319');
    }],
    brazier: [(r) => {
      r(3, 8, 10, 2, '#74706f');
      r(4, 10, 8, 1, '#55504f');
      r(7, 11, 2, 2, '#55504f');
      r(4, 13, 2, 2, '#55504f');
      r(10, 13, 2, 2, '#55504f');
      r(6, 12, 4, 1, '#55504f');
      flame(r, 7, 5, 2);
    }],
    campfire: [(r) => {
      r(2, 12, 12, 2, '#6b6464');
      r(1, 10, 2, 3, '#827a78');
      r(13, 10, 2, 3, '#827a78');
      r(3, 10, 10, 2, '#5b321a');
      r(5, 9, 6, 2, '#7c4723');
      flame(r, 7, 7, 3);
    }],
    stairs_down: [(r) => {
      r(1, 1, 14, 14, '#857b76');
      r(3, 3, 10, 11, '#070609');
      r(3, 3, 10, 2, '#6f6763');
      r(3, 6, 9, 2, '#544d4c');
      r(3, 9, 7, 2, '#3a3436');
      r(3, 12, 5, 1, '#262125');
    }],
    burrow: [(r) => {
      r(2, 6, 12, 8, '#5a4433');
      r(4, 4, 8, 3, '#6d5440');
      r(5, 7, 6, 7, '#060405');
      r(4, 9, 8, 5, '#060405');
      r(2, 13, 3, 1, '#d8ccb0');
      r(12, 12, 2, 1, '#d8ccb0');
    }],
    hero: [(r) => {
      humanoid(r, { head: '#c5cdd6', body: '#3f6fa8', legs: '#5a3d28' });
      r(7, 4, 3, 1, '#20242c');
      r(7, 1, 2, 1, '#d94c3a');
      r(5, 9, 6, 1, '#8a5a30');
      r(2, 6, 3, 5, '#b9853c');
      r(3, 7, 1, 3, '#f0cd6a');
      r(12, 3, 1, 7, '#eef3f7');
      r(11, 9, 3, 1, '#b9853c');
    }],
    rats: [(r) => {
      r(4, 8, 8, 4, '#7d6a5e');
      r(5, 7, 5, 1, '#8f7b6d');
      r(11, 7, 3, 4, '#8f7b6d');
      r(11, 5, 1, 2, '#c98a86');
      r(13, 8, 1, 1, '#ff4a3a');
      r(14, 10, 1, 1, '#c98a86');
      r(1, 11, 3, 1, '#c98a86');
      r(5, 12, 1, 2, '#5b4b42');
      r(10, 12, 1, 2, '#5b4b42');
    }],
    skeleton_archer: [(r) => {
      r(5, 1, 5, 4, '#e6dfc8');
      r(6, 3, 1, 1, '#17131a');
      r(8, 3, 1, 1, '#17131a');
      r(7, 5, 1, 6, '#e6dfc8');
      r(5, 6, 5, 1, '#cfc6ab');
      r(5, 8, 5, 1, '#cfc6ab');
      r(5, 11, 1, 4, '#cfc6ab');
      r(9, 11, 1, 4, '#cfc6ab');
      r(6, 10, 3, 1, '#e6dfc8');
      r(12, 2, 1, 2, '#a9672f');
      r(13, 4, 1, 6, '#a9672f');
      r(12, 10, 1, 2, '#a9672f');
      r(9, 7, 4, 1, '#e8e8e8');
    }],
    slime: [(r) => {
      r(5, 5, 6, 2, '#7ac74a');
      r(3, 7, 10, 3, '#62ab3a');
      r(2, 10, 12, 4, '#4e8f30');
      r(5, 6, 2, 1, '#c8f59a');
      r(5, 9, 2, 2, '#10200c');
      r(9, 9, 2, 2, '#10200c');
      r(6, 12, 5, 1, '#376c22');
    }],
    shieldbearer: [(r) => {
      humanoid(r, { head: '#8b8f98', body: '#6b3434', legs: '#3c3539' });
      r(7, 4, 2, 1, '#ff7a4a');
      r(2, 5, 7, 9, '#6f7a88');
      r(3, 6, 5, 7, '#8b97a6');
      r(5, 6, 1, 7, '#c3a350');
      r(3, 9, 5, 1, '#c3a350');
      r(13, 1, 1, 13, '#8a5a30');
      r(13, 1, 1, 2, '#e4e8ec');
    }],
    shaman: [(r) => {
      r(5, 2, 6, 5, '#6a3f86');
      r(6, 4, 4, 2, '#140c1a');
      r(6, 4, 1, 1, '#7dffce');
      r(9, 4, 1, 1, '#7dffce');
      r(4, 7, 8, 4, '#7d4d9c');
      r(3, 11, 10, 3, '#5a3473');
      r(7, 8, 2, 4, '#d8b45a');
      r(13, 4, 1, 10, '#8a5a30');
      r(12, 1, 3, 3, '#4fe3b0');
    }],
    brute: [(r) => {
      r(6, 1, 5, 4, '#a5714e');
      r(7, 3, 1, 1, '#ffdf5a');
      r(9, 3, 1, 1, '#ffdf5a');
      r(2, 5, 12, 5, '#a5714e');
      r(3, 5, 10, 1, '#c08a62');
      r(2, 10, 2, 2, '#8a5a3c');
      r(4, 9, 8, 3, '#5a3a28');
      r(4, 12, 3, 3, '#8a5a3c');
      r(9, 12, 3, 3, '#8a5a3c');
      r(13, 3, 2, 10, '#6c4524');
      r(13, 2, 3, 4, '#8a5a30');
    }],
    ghost: [(r) => {
      r(5, 2, 6, 3, '#dff2ff');
      r(4, 4, 8, 7, '#bfe0f5');
      r(3, 7, 10, 3, '#bfe0f5');
      r(4, 11, 2, 3, '#93bfdc');
      r(7, 11, 2, 2, '#93bfdc');
      r(10, 11, 2, 3, '#93bfdc');
      r(5, 5, 2, 2, '#12202e');
      r(9, 5, 2, 2, '#12202e');
      r(7, 8, 2, 2, '#12202e');
    }, { alpha: 0.82 }],
    rat_mother: [(r) => {
      r(2, 6, 10, 7, '#6d5750');
      r(3, 5, 8, 1, '#84695f');
      r(9, 3, 6, 6, '#84695f');
      r(9, 1, 2, 2, '#d1908a');
      r(13, 1, 2, 2, '#d1908a');
      r(12, 5, 2, 1, '#ff3626');
      r(14, 7, 2, 1, '#d1908a');
      r(13, 9, 1, 2, '#f0ead8');
      r(0, 11, 2, 1, '#d1908a');
      r(0, 9, 1, 2, '#d1908a');
      r(3, 13, 2, 2, '#4b3b36');
      r(9, 13, 2, 2, '#4b3b36');
      r(4, 11, 6, 1, '#c98a86');
    }],
    /* Плейсхолдеры финала. */
    dark: [(r) => { humanoid(r, { head: '#241a30', body: '#3a2a4a', legs: '#1c1626' }); r(6, 4, 1, 1, '#ff5a66'); r(9, 4, 1, 1, '#ff5a66'); r(13, 3, 1, 8, '#7a6a8a'); }],
    final_roots: [(r) => { r(2, 11, 12, 2, '#4a3426'); r(4, 6, 2, 6, '#6a4a34'); r(9, 4, 2, 8, '#5a3e2c'); r(12, 8, 2, 4, '#6a4a34'); r(3, 13, 4, 1, '#36261c'); }],
    hookman: [(r) => { humanoid(r, { head: '#a8322e', body: '#c08a68', legs: '#8a7350' }); r(4, 9, 8, 1, '#4a3020'); r(12, 5, 1, 6, '#5d5964'); r(12, 2, 3, 1, '#c5cdd6'); r(14, 3, 1, 3, '#c5cdd6'); r(12, 5, 2, 1, '#c5cdd6'); }],
    raider: [(r) => { humanoid(r, { head: '#b3261e', body: '#d8c8a4', legs: '#5b4536' }); r(4, 6, 8, 1, '#b3261e'); r(1, 5, 3, 2, '#b3261e'); r(12, 8, 3, 1, '#dfe6ec'); r(1, 10, 3, 1, '#dfe6ec'); }],
    keen_archer: [(r) => { humanoid(r, { head: '#2f4a78', body: '#cfc6ab', legs: '#cfc6ab' }); r(6, 3, 1, 1, '#ffe14a'); r(9, 3, 1, 1, '#ffe14a'); r(4, 10, 8, 2, '#2f4a78'); r(12, 2, 1, 2, '#c9a36a'); r(13, 4, 1, 6, '#c9a36a'); r(12, 10, 1, 2, '#c9a36a'); }],
    garrick: [(r) => {
      humanoid(r, { head: '#5b606c', body: '#4a4f5c', legs: '#2f323b' });
      r(3, 5, 10, 2, '#737987');
      r(7, 4, 3, 1, '#ff9a2e');
      r(5, 1, 1, 2, '#d8cfb8');
      r(10, 1, 1, 2, '#d8cfb8');
      r(3, 7, 2, 7, '#962c2c');
      r(11, 7, 1, 6, '#962c2c');
      r(14, 1, 1, 10, '#dfe6ec');
      r(13, 1, 1, 10, '#aeb8c2');
      r(12, 11, 4, 1, '#c79a45');
    }],
    boss: [(r) => {
      r(5, 2, 6, 5, '#3b2430');
      r(3, 0, 2, 4, '#d8ccb0');
      r(11, 0, 2, 4, '#d8ccb0');
      r(6, 4, 1, 1, '#ff4a2a');
      r(9, 4, 1, 1, '#ff4a2a');
      r(2, 6, 12, 6, '#542c38');
      r(1, 7, 2, 6, '#70394a');
      r(13, 7, 2, 6, '#70394a');
      r(6, 7, 4, 4, '#c43d2a');
      r(7, 8, 2, 2, '#ffb03a');
      r(4, 12, 3, 3, '#3b2430');
      r(9, 12, 3, 3, '#3b2430');
    }],
    /* Элиты и боссы третьего выпуска, их обстановка: запасные рисунки. */
    sister_needle: [(r) => { humanoid(r, { head: '#e6e2ea', body: '#4a2f4e', legs: '#38243c' }); r(7, 4, 3, 2, '#d8b08c'); r(4, 9, 8, 5, '#4a2f4e'); r(11, 7, 4, 1, '#8a5a30'); r(13, 5, 1, 5, '#c9c4c9'); }],
    mute_guard: [(r) => { humanoid(r, { head: '#a9a594', body: '#8d8a7c', legs: '#6f6c60' }); r(3, 5, 10, 2, '#a9a594'); r(6, 4, 4, 1, '#1b191d'); r(7, 7, 2, 8, '#d5d2c4'); r(5, 7, 6, 1, '#6f6c60'); }],
    morn_blade: [(r) => { humanoid(r, { head: '#d8d2c4', body: '#7a4a26', legs: '#4a3020' }); r(5, 5, 6, 2, '#d99a2a'); r(11, 6, 3, 4, '#6f5a48'); r(1, 9, 5, 1, '#dfe6ec'); }],
    morn_bow: [(r) => { humanoid(r, { head: '#d99a2a', body: '#7a4a26', legs: '#4a3020' }); r(7, 4, 2, 2, '#d8b08c'); r(5, 8, 6, 1, '#d99a2a'); r(12, 2, 1, 2, '#a9672f'); r(13, 4, 1, 6, '#a9672f'); r(12, 10, 1, 2, '#a9672f'); }],
    anselm: [(r) => { humanoid(r, { head: '#b9b592', body: '#a39f7c', legs: '#4a4438' }); r(6, 4, 1, 1, '#17131a'); r(9, 4, 1, 1, '#17131a'); r(3, 6, 2, 6, '#a39f7c'); r(11, 6, 2, 6, '#a39f7c'); r(1, 11, 5, 1, '#efe6cc'); }],
    cooper_rum: [(r) => { r(6, 2, 5, 3, '#d8a07a'); r(5, 5, 7, 3, '#c8502a'); r(3, 7, 10, 5, '#7a4a26'); r(5, 12, 3, 3, '#4a3020'); r(9, 12, 3, 3, '#4a3020'); r(2, 4, 1, 5, '#8a5a30'); r(1, 1, 3, 3, '#ffb53d'); }],
    blind_widow: [(r) => { r(6, 1, 4, 6, '#c9c4c9'); r(7, 3, 2, 2, '#e8d8d0'); r(5, 6, 6, 5, '#2b2730'); r(4, 11, 8, 4, '#2b2730'); r(1, 9, 4, 1, '#c5cdd6'); r(11, 9, 4, 1, '#c5cdd6'); }],
    snare_trap: [(r) => { r(3, 5, 10, 1, '#b9b2a8'); r(3, 11, 10, 1, '#b9b2a8'); r(2, 6, 1, 5, '#b9b2a8'); r(13, 6, 1, 5, '#b9b2a8'); for (const x of [4, 7, 10]) { r(x, 6, 1, 1, '#e8e0d0'); r(x + 1, 10, 1, 1, '#e8e0d0'); } r(6, 7, 4, 3, '#8d8581'); }],
    guard_statue: [(r) => { humanoid(r, { head: '#6f756c', body: '#5d635b', legs: '#4e534c' }); r(3, 5, 10, 2, '#6f756c'); r(7, 7, 2, 6, '#858b80'); r(3, 13, 10, 2, '#4e534c'); }],
    spinner: [(r) => { r(4, 1, 8, 6, '#7a6570'); r(6, 2, 4, 4, '#a8322e'); r(5, 7, 6, 5, '#8f7a84'); r(6, 9, 4, 3, '#e0cdc4'); for (const y of [4, 7, 10]) { r(1, y, 4, 1, '#5b4a54'); r(11, y, 4, 1, '#5b4a54'); r(0, y + 1, 1, 3, '#5b4a54'); r(15, y + 1, 1, 3, '#5b4a54'); } }],
    alchemist: [(r) => { humanoid(r, { head: '#5b3f28', body: '#6d4a2c', legs: '#3c2a1c' }); r(4, 9, 8, 4, '#6d4a2c'); r(6, 4, 1, 1, '#8ff05a'); r(9, 4, 1, 1, '#8ff05a'); r(2, 3, 3, 3, '#7fe04a'); r(5, 8, 6, 1, '#7fe04a'); }],
    spiderling: [(r) => { r(5, 7, 6, 5, '#d8d0b8'); r(7, 8, 2, 2, '#b3261e'); for (const y of [8, 10, 12]) { r(2, y, 3, 1, '#6a5a4c'); r(11, y, 3, 1, '#6a5a4c'); } }],
    web_floor: [(r) => { for (let i = 1; i < 15; i++) { r(i, i, 1, 1, '#c9c4d2'); r(15 - i, i, 1, 1, '#c9c4d2'); r(i, 7, 1, 1, '#c9c4d2'); r(7, i, 1, 1, '#c9c4d2'); } for (const k of [3, 5]) { r(8 - k, 8 - k, k * 2, 1, '#a9a4b2'); r(8 - k, 7 + k, k * 2, 1, '#a9a4b2'); r(8 - k, 8 - k, 1, k * 2, '#a9a4b2'); r(7 + k, 8 - k, 1, k * 2, '#a9a4b2'); } }, { outline: false, alpha: 0.8 }],
    web_cocoon: [(r) => { r(6, 1, 4, 13, '#dcd8e0'); r(4, 4, 8, 8, '#c9c4d2'); r(5, 5, 2, 6, '#efecf4'); r(4, 7, 8, 1, '#a09aab'); r(5, 10, 6, 1, '#a09aab'); r(8, 5, 2, 2, '#5b4a54'); r(3, 13, 10, 1, '#a9a4b2'); }],
    flask_shelf: [(r) => { r(2, 1, 12, 14, '#5c3a20'); for (const y of [2, 6, 10]) { r(3, y, 10, 3, '#1c130f'); ['#7fe04a', '#8fd0ff', '#ff9a3d', '#7fe04a', '#8fd0ff'].forEach((c, i) => r(3 + i * 2, y + 1, 1, 2, c)); } }],
    broken_flasks: [(r) => { r(3, 9, 10, 3, '#7fc23a'); r(5, 7, 3, 3, '#bfe0f5'); r(9, 5, 2, 4, '#bfe0f5'); r(4, 11, 2, 1, '#dff2ff'); }],
    npc: [(r) => {
      r(6, 2, 4, 5, '#c79a74');
      r(5, 1, 6, 3, '#4f7a5c');
      r(5, 4, 1, 3, '#4f7a5c');
      r(10, 4, 1, 3, '#4f7a5c');
      r(4, 7, 8, 7, '#416a4e');
      r(7, 7, 2, 7, '#5f9470');
      r(5, 10, 6, 1, '#b9853c');
      r(12, 8, 2, 3, '#ffd46a');
    }],
  };

  function createSprites(onLoad) {
    const sprites = {};
    const loaded = {};
    for (const name of TEXTURES) {
      sprites[name] = makeSprite(...PROCEDURAL[name]);
      const img = new Image();
      img.onload = () => {
        sprites[name] = RIM[name] ? rimmed(img, RIM[name]) : img;
        loaded[name] = true;
        if (name === 'campfire') { sprites.campfire_out = coldFire(img); loaded.campfire_out = true; }
        onLoad(name);
      };
      img.onerror = () => {}; // файла нет — остаётся замена
      img.src = 'assets/textures/' + name + '.png';
    }
    for (const name of ['dark', 'final_roots']) sprites[name] = makeSprite(...PROCEDURAL[name]); // файлов нет
    for (const [hero, acts] of Object.entries(FRAMES)) {
      for (const [act, count] of Object.entries(acts)) {
        for (let i = 1; i <= count; i++) {
          const name = hero + '_' + act + '_' + i;
          const img = new Image();
          img.onload = () => { sprites[name] = img; onLoad(name); };
          img.onerror = () => {};
          img.src = 'assets/textures/' + name + '.png';
        }
      }
    }
    sprites.campfire_out = coldFire(sprites.campfire);
    sprites.chasm = chasmTile(() => false, 0, 0); // только для легенды
    return { sprites, loaded };
  }

  /* Рисунок биома появляется, когда его впервые попросят; тогда же запрашивается файл. */
  function lazy(sprites, name) {
    const set = (value) => { Object.defineProperty(sprites, name, { value, writable: true, configurable: true, enumerable: true }); return value; };
    Object.defineProperty(sprites, name, { configurable: true, enumerable: true, set, get: () => { if (sprites.fetch) sprites.fetch(name); return set(root.CampArt.draw(name)); } });
  }
  /* Имени нет вовсе: заметная заплата вместо падения. */
  let patch = null;
  const blank = () => patch || (patch = makeSprite((r) => { r(3, 3, 10, 10, '#7a4a86'); r(6, 5, 4, 1, '#ffd9ff'); r(9, 6, 1, 2, '#ffd9ff'); r(7, 8, 2, 1, '#ffd9ff'); r(7, 10, 2, 1, '#ffd9ff'); }));

  const FLY = [1, 2, 3, 4].map((n) => 'dragon_fly_' + n); // взмах: вверх, середина, вниз, середина
  /* Рисунки лагеря нужны только в лагере: до него не запрашиваются. Нет файла — рисунок из camp-art.js. */
  function campSprites(sprites, loaded, onLoad) {
    const Art = root.CampArt;
    const fetchOne = (name) => {
      const img = new Image();
      img.onload = () => { sprites[name] = img; loaded[name] = true; onLoad(name); };
      img.onerror = () => {};
      img.src = 'assets/textures/' + name + '.png';
    };
    for (const name of Art.NAMES) {
      if (Art.late(name)) lazy(sprites, name);
      else sprites[name] = Art.draw(name);
    }
    sprites.dragon_fire = sprites.dragon_walk = sprites.dragon;
    [...Art.files().filter((name) => !Art.late(name)), 'dragon_fire', 'dragon_walk', ...FLY].forEach(fetchOne);
    const asked = new Set();
    sprites.fetch = (name) => { if (Art.late(name) && !asked.has(name) && Art.files().includes(name)) { asked.add(name); fetchOne(name); } };
    Art.NAMES.filter((name) => /^(guard_|wolf|angler|brute_seesaw)/.test(name)).forEach(sprites.fetch); // фигуры — заранее, чтобы не подменялись на глазах
    /* Стражник перекрашен из щитоносца, когда тот загружен. */
    return () => { if (loaded.shieldbearer) for (const name of Art.GUARDS) if (!loaded[name]) sprites[name] = Art.dress(name, sprites.shieldbearer) || sprites[name]; };
  }
  /* Облик локаций: чем покрыт пол и чем сложены стены, говорит их описание (def.view), а мелочь здесь. Она только нарисована: на ходьбу не влияет, место — от зерна.
   * floor, wall — [рисунок, доля клеток] на полу и на стене у пола; far — как часто мелочь пола в самой локации (0 — только у тропы в лагере: внутри свои предметы);
   * mark — что стоит в стене у выхода; rail — от выхода по тропе идут рельсы. */
  const BITS = {
    meadow: { floor: [['puddle', 0.2], ['flowers', 0.16]], wall: [['reeds', 0.4]], far: 0.6 },
    cliffs: { floor: [['stones', 0.2]], wall: [], far: 0.5 },
    lowland: { floor: [['glowcaps', 0.16]], wall: [['glowcaps', 0.35]], far: 0.35 },
    forest: { floor: [['roots', 0.24]], wall: [], far: 0, mark: ['tree_walker'] },
    glass: { floor: [['glass_shards', 0.3]], wall: [['vine', 0.16]], far: 0, mark: ['glass_frame', 'glass_frame'] },
    chapel: { floor: [['water_low', 0.55]], wall: [], far: 0, mark: ['bell'] },
    quarry: { floor: [['stones', 0.14]], wall: [], far: 0, mark: ['palm'], rail: true },
    outpost: { floor: [['stones', 0.06]], wall: [], far: 0, mark: ['banner_post', 'banner_post', 'drum'] },
  };
  const viewOf = (id) => ((root.Biomes && root.Biomes.get(id)) || {}).view || {};
  const landOf = (map) => viewOf(map.biome);
  const floorOf = (id) => viewOf(id).floor || id + '_floor';
  const wallOf = (id) => ({ wall: viewOf(id).wall || id, edge: viewOf(id).edge || '#8d7f76' });
  const WOODS = { wall: 'forest', edge: '#4f7d4a' };
  const SOIL = ['path', 'grass', 'grass', 'rock', 'moss']; // по кодам map.ground
  /* Рисунки, нужные устью тропы к локации id. */
  function mouthArt(id) {
    const { floor = [], wall = [], mark = [], rail } = BITS[id] || {};
    return [1, 2, 3].map((n) => floorOf(id) + '_' + n).concat(wallOf(id).wall + '_top', wallOf(id).wall + '_front', [...floor, ...wall].map(([name]) => name), mark, rail ? ['rail_ns', 'rail_ew'] : []);
  }
  /* Клетка → рисунок поверх; base — рисунок пола по клеткам; wall — чем сложены стены; glow — холодный свет грибов [{ x, y, r }];
   * seams — клетка → [[рисунок соседа, с какой стороны]]: чужая местность заходит рваным краем. */
  function scenery(map) {
    const out = new Map();
    const { w, lands } = map;
    const own = (c) => (lands ? (lands[c] ? map.exits[lands[c] - 1].to : null) : map.biome);
    out.base = map.tiles.map((t, c) => soilName(map, c, own(c)));
    out.wall = map.tiles.map((t, c) => (own(c) ? wallOf(own(c)) : WOODS));
    out.glow = [];
    out.seams = new Map();
    const busy = new Set([...map.objects, ...((map.camp && map.camp.bushes) || []), ...(map.exits || [])].map((p) => p.y * w + p.x));
    const roll = (c, what) => noise(c % w, Math.floor(c / w), map.seed + what);
    const front = new Set(map.walls.map((q) => q.y * w + q.x));
    map.tiles.forEach((t, c) => {
      const set = BITS[own(c)];
      if (!set || busy.has(c) || (t !== FLOOR && !front.has(c))) return;
      if (t === FLOOR && map.ground[c] === 2 && set.far) { out.set(c, 'puddle'); return; }
      let n = roll(c, 'bits') / (t !== FLOOR || lands ? 1 : set.far || 1e-6);
      for (const [name, part] of t === FLOOR ? set.floor : set.wall) {
        if (n < part) { out.set(c, name); return; }
        n -= part;
      }
    });
    if (lands) mouths(map, out);
    for (const [c, name] of out) if (name === 'glowcaps') out.glow.push({ x: c % w, y: Math.floor(c / w), r: 2 });
    for (const o of map.objects) if (o.type === 'mushrooms' && own(o.y * w + o.x) === 'lowland') out.glow.push({ x: o.x, y: o.y, r: 1.4 });
    return out;
  }
  /* Лагерь: приметы у выходов, палатка и швы между местностями. */
  function mouths(map, out) {
    const { w, h, lands, tiles } = map;
    const at = (x, y) => y * w + x;
    const front = new Set(map.walls.map((q) => at(q.x, q.y)));
    map.exits.forEach(({ to, x, y }, i) => {
      const { mark = [], rail } = BITS[to] || {};
      const mine = (p) => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h && lands[at(p.x, p.y)] === i + 1;
      const [dx, dy] = [[0, 1], [0, -1], [1, 0], [-1, 0]].find(([a, b]) => tiles[at(x + a, y + b)] === FLOOR) || [0, 1];
      if (rail) for (let p = { x: x + dx, y: y + dy }; mine(p) && tiles[at(p.x, p.y)] === FLOOR; p = { x: p.x + dx, y: p.y + dy }) out.set(at(p.x, p.y), dx ? 'rail_ew' : 'rail_ns');
      const spots = map.walls.filter((q) => mine(q) && front.has(at(q.x, q.y))).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
      mark.forEach((name, n) => { const q = spots[n * 2] || spots[n]; if (q) out.set(at(q.x, q.y), name); });
    });
    const camp = map.zones[0];
    const edge = map.walls.filter((q) => !lands[at(q.x, q.y)] && q.x >= camp.x - 1 && q.y >= camp.y - 1 && q.x <= camp.x + camp.w && q.y <= camp.y + camp.h);
    if (edge.length) { const q = edge[Math.floor(noise(1, 1, map.seed + 'tent') * edge.length)]; out.set(at(q.x, q.y), 'tent'); }
    const face = (c) => (tiles[c] === FLOOR ? out.base[c] : out.wall[c].wall + (front.has(c) ? '_front' : '_top'));
    tiles.forEach((t, c) => {
      const [x, y] = [c % w, Math.floor(c / w)];
      const list = [];
      for (const [dir, a, b] of [[0, 0, -1], [1, 1, 0], [2, 0, 1], [3, -1, 0]]) {
        if (x + a < 0 || y + b < 0 || x + a >= w || y + b >= h) continue;
        const n = at(x + a, y + b);
        if ((tiles[n] === FLOOR) === (t === FLOOR) && lands[n] > lands[c] && (t === FLOOR || front.has(n) === front.has(c))) list.push([face(n), dir]); // заходит тот, чей номер больше
      }
      if (list.length) out.seams.set(c, list);
    });
  }
  /* Рваный край соседней местности: рисунок, от которого осталась полоса у стороны dir (0 — север, дальше по часовой). */
  const fringes = new WeakMap();
  function fringe(img, dir) {
    if (!fringes.has(img)) fringes.set(img, []);
    const made = fringes.get(img);
    if (made[dir]) return made[dir];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, 64, 64);
    for (let i = 0; i < 32; i++) for (let j = 0; j < 32; j++) { // i — вдоль края, j — вглубь клетки
      const deep = 5 + 7 * noise(i >> 2, dir, 'fringe') + 4 * noise(i, dir, 'fringe2');
      if (j < deep && (j < deep - 4 || noise(i, j, 'fringe3') < 0.6)) continue;
      const [x, y] = [[i, j], [31 - j, i], [i, 31 - j], [j, i]][dir];
      g.clearRect(x * 2, y * 2, 2, 2);
    }
    return (made[dir] = canvas);
  }

  /* Обысканная мебель темнее нетронутой. */
  const searched = new Map();
  const pale = new Map(); // лежащие: чуть тусклее
  function dim(img, light) {
    const dimmed = light ? pale : searched;
    if (!dimmed.has(img)) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const g = canvas.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, 64, 64);
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = light ? 'rgba(40,36,48,.1)' : 'rgba(14,11,18,.5)';
      g.fillRect(0, 0, 64, 64);
      dimmed.set(img, canvas);
    }
    return dimmed.get(img);
  }

  /* Тёмные рисунки, которые сливаются с полом: светлый контур по силуэту. [цвет, толщина в пикселях рисунка] */
  const RIM = { blind_widow: ['#cfc6dc', 1], snare_trap: ['#f0e2c0', 1], keen_archer: ['#ffe9a0', 1] };
  function rimmed(img, [color, wide]) {
    const n = img.width;
    const shape = document.createElement('canvas');
    const canvas = document.createElement('canvas');
    shape.width = shape.height = canvas.width = canvas.height = n;
    const s = shape.getContext('2d');
    s.drawImage(img, 0, 0);
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = color;
    s.fillRect(0, 0, n, n);
    const g = canvas.getContext('2d');
    for (let y = -wide; y <= wide; y++) for (let x = -wide; x <= wide; x++) if (x || y) g.drawImage(shape, x, y);
    g.drawImage(img, 0, 0);
    return canvas;
  }
  /* Больная стая, след Алхимика: зелёный оттенок. */
  const sickly = new Map();
  function sick(img) {
    if (!sickly.has(img)) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const g = canvas.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, 64, 64);
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = 'rgba(120,220,50,.42)';
      g.fillRect(0, 0, 64, 64);
      sickly.set(img, canvas);
    }
    return sickly.get(img);
  }

  /* Личинка с особенностью: тело окрашено, чтобы её было видно и в кучке. */
  const TINTS = { acid: 'rgba(120,235,30,.62)', sticky: 'rgba(255,165,20,.6)', glowing: 'rgba(60,225,255,.62)' };
  const tints = new Map();
  function tinted(img, id) {
    if (!TINTS[id]) return img;
    if (!tints.has(img)) tints.set(img, {});
    const made = tints.get(img);
    if (!made[id]) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const g = canvas.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, 64, 64);
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = TINTS[id];
      g.fillRect(0, 0, 64, 64);
      made[id] = canvas;
    }
    return made[id];
  }

  /* Запасной значок для рисунка на странице, если файла нет. */
  const spare = (name) => (root.CampArt && root.CampArt.NAMES.includes(name) ? root.CampArt.draw(name).toDataURL() : PROCEDURAL[name] ? makeSprite(...PROCEDURAL[name]).toDataURL() : '');

  /* Погашенный костёр: тот же круг камней, вместо пламени зола. */
  function coldFire(img) {
    const canvas = document.createElement('canvas');
    const n = canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, n, n);
    g.clearRect(0, 0, n, 23);
    g.fillStyle = '#6a6262'; // дальний край круга, который закрывало пламя
    g.fillRect(24, 23, 17, 4);
    g.fillStyle = '#17131a';
    g.fillRect(23, 27, 19, 10);
    g.fillStyle = '#3c3638';
    for (const [x, y, w] of [[25, 31, 14], [27, 28, 9], [22, 34, 19], [30, 27, 4]]) g.fillRect(x, y, w, 2);
    g.fillStyle = '#5a5353';
    for (const [x, y] of [[27, 32], [35, 30], [31, 35], [38, 34]]) g.fillRect(x, y, 2, 1);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(24,22,34,.42)';
    g.fillRect(0, 0, n, n);
    return canvas;
  }

  /* Мост — упавшая колонна: тот же рисунок, положенный набок и вытянутый на n клеток, основание слева, верхушка справа. */
  const spans = new Map();
  function spanOf(img, n, leaning) {
    if (!spans.has(img)) spans.set(img, {});
    const made = spans.get(img);
    if (made[n]) return made[n];
    const flat = document.createElement('canvas');
    flat.width = flat.height = 64;
    const f = flat.getContext('2d');
    f.imageSmoothingEnabled = false;
    f.translate(32, 32);
    f.rotate(Math.PI / 2 + (leaning ? -0.22 : 0)); // на рисунке колонна чуть наклонена
    f.drawImage(img, -32, -32.5, 64, 64);
    const canvas = document.createElement('canvas');
    const [w, h] = [canvas.width, canvas.height] = [Math.round((n + 0.7) * 64), 46];
    const g = canvas.getContext('2d');
    g.imageSmoothingEnabled = false;
    const [top, tall] = leaning ? [20, 28] : [12, 40];
    const [side, thick] = leaning ? [25, 15] : [20, 24]; // ствол без полей
    const parts = Math.round((w - 32) / 50); // повторы ствола
    const step = (w - 32) / parts;
    for (let i = 0; i < parts; i++) g.drawImage(flat, 17, side, 29, thick, 16 + Math.floor(i * step), 7, Math.ceil(step), h - 14);
    g.drawImage(flat, 4, top, 14, tall, 0, 0, 20, h);
    g.drawImage(flat, 46, top, 14, tall, w - 20, 0, 20, h);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(214,200,186,.24)'; // светлее пропасти: по нему ходят
    g.fillRect(0, 0, w, h);
    return (made[n] = canvas);
  }

  // ---------- вид ----------

  /* Поправка размера: у рисунков разные поля, а крупные враги должны читаться крупными. */
  const SCALE = {
    boss: 1.8, rat_mother: 1.45, garrick: 1.35, brute: 1.35, npc: 1.2, hero: 1.2, hero_bow: 1.2, exit: 1.15, rats: 1.2, skeleton_archer: 1.2,
    hookman: 1.3, raider: 1.25, keen_archer: 1.25,
    slime: 1.15, shieldbearer: 1.2, shaman: 1.25, ghost: 1.2, bookshelf: 1.3, column: 1.3, column_broken: 1.1,
    brazier: 1.25, campfire: 1.4, campfire_out: 1.4, chest: 1.15, altar: 1.2, urn: 1.05, table: 1.2, table_note: 1.2, cage: 1.15,
    stairs_down: 1.15, medicine: 1.1, dragon_sick: 1.4, dragon: 1.5, microbe: 1.5, spike_trap: 1.25, cobweb: 1.15, bones: 1.05,
    larva: 0.72, cocoon: 1.15, beetle: 1.25, brazier_tipped: 1.15,
    mimic_chest: 1.25, mimic_door: 1.22, mimic_bookshelf: 1.35, corpse: 1.1,
    sister_needle: 1.35, mute_guard: 1.4, morn_blade: 1.3, morn_bow: 1.3, anselm: 1.35, cooper_rum: 1.35, blind_widow: 1.4,
    guard_statue: 1.3, spinner: 1.9, alchemist: 1.7, spiderling: 1, web_floor: 1.08, web_cocoon: 1.2, flask_shelf: 1.35,
    honey_bush: 1.15, honey_bush_picked: 1.15, glow_bush: 1.15, glow_bush_picked: 1.1, cart: 1.4, cart_empty: 1.4,
    guard_tikhon: 1.25, guard_tikhon_attack: 1.25, guard_tikhon_down: 1.2, pot: 1.25, pot_brewing: 1.25, pot_cracked: 1.25, pot_tipped: 1.25, mint_bush: 1.1, mint_bush_picked: 1.1,
    dragon_fire: 1.6, dragon_walk: 1.6,
    guard_marta: 1.25, guard_marta_attack: 1.25, guard_marta_down: 1.2, guard_osip: 1.25, guard_osip_cast: 1.25, guard_osip_down: 1.2, stone_ridge: 1.2, stone_ridge_crack: 1.2,
    wolf: 1.5, wolf_attack: 1.5, signpost: 1.35, bark_bush: 1.15, pepper_bush: 1.15, moon_bush: 1.15, iron_bush: 1.15, rusk_bush: 1.15,
    recruit: 1.4, recruit_run: 1.4, recruit_stun: 1.4, tree_mimic: 1.6, tree_mimic_open: 1.6,
    toad: 1.35, toad_awake: 1.35, toad_mute: 1.35, vane_n: 1.4, vane_e: 1.4, vane_s: 1.4, vane_w: 1.4, bubble: 1.05, sporeling: 1.5,
    angler: 1.35, angler_cast: 1.35, angler_down: 1.3, brute_seesaw: 1.4, brute_seesaw_jump: 1.4,
  };
  /* Где у рисунка «ноги» (доля высоты); без этого низкие предметы висят над тенью. */
  const FOOT = { hookman: 0.92, raider: 0.9, keen_archer: 0.98, rats: 0.78, larva: 1.06, /* выше полоски здоровья */ cocoon: 0.92, beetle: 0.92, slime: 0.75, bookshelf: 0.86, column_broken: 0.84, campfire: 0.75, campfire_out: 0.75, chest: 0.8, altar: 0.83, table: 0.75, table_note: 0.75, burrow: 0.78, dragon_sick: 0.81, dragon: 0.86, mimic_chest: 0.8, mimic_door: 0.93, mimic_bookshelf: 0.86,
    mute_guard: 0.95, morn_bow: 0.96, anselm: 0.95, cooper_rum: 0.93, blind_widow: 0.94, spinner: 0.95, alchemist: 0.95, spiderling: 0.95, flask_shelf: 0.95, guard_statue: 0.93,
    dragon_fire: 0.92, dragon_walk: 0.92, guard_tikhon: 0.92, guard_tikhon_attack: 0.92, guard_tikhon_down: 0.9, cart: 0.92, cart_empty: 0.92,
    guard_marta: 0.92, guard_marta_attack: 0.92, guard_marta_down: 0.84, guard_osip: 0.91, guard_osip_cast: 0.91, guard_osip_down: 0.87, stone_ridge: 0.92, stone_ridge_crack: 0.92,
    recruit: 0.94, recruit_run: 0.93, recruit_stun: 0.95, tree_mimic: 0.94, tree_mimic_open: 0.94,
    wolf: 0.82, wolf_attack: 0.8, toad: 0.86, toad_awake: 0.86, toad_mute: 0.86, sporeling: 0.8,
    angler: 0.94, angler_cast: 0.94, angler_down: 0.9, brute_seesaw: 0.94, brute_seesaw_jump: 0.94 };
  const FOOT_DEFAULT = 0.9;
  let landFoot = {}; // то же у крупных рисунков кодом: называет сама локация
  const MARK = { hero: '#7fb4e8', hero_bow: '#7fb4e8', exit: '#bfe0f5', boss: '#e2452f', rat_mother: '#e6a73a', garrick: '#e6a73a', npc: '#58b6a2',
    medicine: '#f08bb0', dragon_sick: '#f08bb0', dragon: '#f08bb0', microbe: '#9bdc4a',
    spinner: '#e2452f', alchemist: '#e2452f', sister_needle: '#e6a73a', mute_guard: '#e6a73a', morn_blade: '#e6a73a', morn_bow: '#e6a73a', anselm: '#e6a73a', cooper_rum: '#e6a73a', blind_widow: '#e6a73a',
    guard_tikhon: '#5f95ea', guard_tikhon_attack: '#5f95ea', guard_tikhon_down: '#5f95ea', pot: '#8ff0b0', pot_brewing: '#8ff0b0', pot_cracked: '#ff9a5c', pot_tipped: '#ff5a3c', mint_bush: '#8ff0b0', honey_bush: '#ffc94d', glow_bush: '#7fe4ea', dragon_fire: '#f08bb0', dragon_walk: '#f08bb0',
    toad: '#a4d85a', toad_awake: '#ff6f9c', bubble: '#9fe8f0', vane_n: '#c8f2ff', vane_e: '#c8f2ff', vane_s: '#c8f2ff', vane_w: '#c8f2ff',
    guard_marta: '#5f95ea', guard_marta_attack: '#5f95ea', guard_marta_down: '#5f95ea', guard_osip: '#5f95ea', guard_osip_cast: '#5f95ea', guard_osip_down: '#5f95ea' };

  function createView(canvas) {
    const g = canvas.getContext('2d', { alpha: false });
    let dressUp = null; // есть, когда рисунки лагеря уже просили
    let drawings = 0;   // растёт с каждым загруженным рисунком и новой картой: земля рисуется заново
    let wild = null;    // мелочь лесной карты: клетка → рисунок; null — обычное подземелье
    const { sprites, loaded } = createSprites((name) => { drawings++; if (dressUp && name === 'shieldbearer') dressUp(); view.dirty = true; if (view.onTexture) view.onTexture(); });
    const lightCanvas = document.createElement('canvas');
    const lightCtx = lightCanvas.getContext('2d');
    let lightImage;
    let W; // размер показанной карты, см. fit
    let H;
    let rock; // толща скалы: не рисуется и не освещается
    const idx = (x, y) => y * W + x;
    const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
    function fit(w, h) {
      if (w === W && h === H) return;
      W = w;
      H = h;
      lightCanvas.width = W * SUB;
      lightCanvas.height = H * SUB;
      lightImage = lightCtx.createImageData(W * SUB, H * SUB);
      rock = new Uint8Array(W * H);
    }
    fit(root.MapGen.BASE_W, root.MapGen.BASE_H);
    let glowLayers = [];
    let warmAt; // клетка: сюда достаёт огонь
    let plain;  // что лежит в карте света у клеток без огня: 1 — темнота, 2 — разведано; они не меняются, второй раз не считаем
    const tint = document.createElement('canvas'); // фигура, залитая цветом вспышки
    tint.width = tint.height = 64;
    const tintCtx = tint.getContext('2d');
    tintCtx.imageSmoothingEnabled = false;

    const view = {
      sprites, loaded, dirty: true, onTexture: null,
      cell: 32, x: W / 2, y: H / 2, // cell — пиксели экрана на клетку, x/y — клетка в центре
      sprite: (name) => sprites[name] || blank(), prepare, release,
      setState, updateLights, resize, screenToCell, zoomAt, fitCell, draw, drawBridge, origin: () => origin(),
    };
    let state = null; // { map, hero, explored, visible, opened, reveal }

    const land = { canvas: document.createElement('canvas'), s: 0, drawings: -1 }; // готовая земля видимого куска карты, см. paintLand
    const facades = new Map();
    const chasms = new Map(); // готовые рисунки клеток пропасти
    const touchesFloor = (x, y) => {
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          if (inside(x + i, y + j) && state.map.tiles[idx(x + i, y + j)] !== WALL) return true;
        }
      }
      return false;
    };
    /* Рисунки места — заранее, под плашкой: генератор, после каждого next() можно передохнуть. */
    function* prepare(names) {
      for (const name of names) {
        if (sprites.fetch) sprites.fetch(name);
        void sprites[name];
        yield;
      }
    }
    /* Герой ушёл: рисунки места больше не держим. Загруженные из файлов остаются. */
    function release(names) {
      for (const name of names) if (root.CampArt.late(name) && !loaded[name]) { lazy(sprites, name); root.CampArt.forget(name); }
    }
    function setState(next) {
      state = next;
      drawings++;
      useMap(state.map);
      fit(root.MapGen.W, root.MapGen.H);
      facades.clear();
      if (state.map.ground && !dressUp) { dressUp = campSprites(sprites, loaded, (name) => { drawings++; view.dirty = true; if (view.onTexture) view.onTexture(name); }); dressUp(); }
      wild = state.map.ground ? scenery(state.map) : null;
      if (state.map.biome) { const { scale, foot, mark } = landOf(state.map); Object.assign(SCALE, scale); landFoot = foot || {}; Object.assign(FOOT, foot); Object.assign(MARK, mark); }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rock[idx(x, y)] = touchesFloor(x, y) ? 0 : 1;
      for (const w of state.map.walls) facades.set(idx(w.x, w.y), w);
      chasms.clear();
      const bridged = new Set((state.map.bridges || []).flatMap((b) => b.cells).map((p) => idx(p.x, p.y))); // под мостом видна пропасть
      const gap = (c) => state.map.tiles[c] === CHASM || bridged.has(c);
      state.map.tiles.forEach((t, c) => {
        if (!gap(c)) return;
        const x = c % W;
        const y = (c - x) / W;
        const open = (dx, dy) => inside(x + dx, y + dy) && gap(idx(x + dx, y + dy));
        chasms.set(c, wild ? () => chasmTile(open, x, y) : chasmTile(open, x, y));
      });
      if (wild) ahead([...[...chasms.keys()].map((c) => () => chasmAt(c)), ...(state.map.lands ? state.map.exits.flatMap((q) => mouthArt(q.to)).map((name) => () => sprites[name]) : [])], state.map);
      updateLights();
    }

    /* Пропастей и местностей бывает много: рисуем понемногу впрок, а увиденное раньше — сразу. */
    function chasmAt(c) {
      const t = chasms.get(c);
      if (typeof t !== 'function') return t;
      const made = t();
      chasms.set(c, made);
      return made;
    }
    function ahead(list, map) {
      if (state.map.seed !== map.seed || !wild) return;
      const until = performance.now() + 4; // не дольше четверти кадра за раз
      while (list.length && performance.now() < until) list.shift()();
      if (list.length) setTimeout(ahead, 30, list, map);
    }

    /* Темнота финала: насколько фигуру подсвечивать. Герой различим всегда, остальные — у огня. */
    function shine(a) {
      const p = (Math.floor((a.y + 0.5) * SUB)) * W * SUB + Math.floor((a.x + 0.5) * SUB);
      const near = Math.hypot(a.x - state.hero.x, a.y - state.hero.y) < 1.6 ? 0.6 : 0;
      return 1 - state.night * (1 - Math.min(1, Math.max(0.12, near, (glowLayers[0][p] + glowLayers[1][p] + glowLayers[2][p]) * 2.2)));
    }

    /* Свет каждого огня считается с учётом стен и закрытых дверей. */
    function updateLights() {
      useMap(state.map); // для computeFov
      const opaque = (x, y) => state.opaque(x, y);
      glowLayers = [0, 1, 2].map(() => new Float32Array(W * H * SUB * SUB));
      warmAt = new Uint8Array(W * H);
      plain = new Uint8Array(W * H);
      const add = (x, y, cy, light, n) => {
        const fov = computeFov(x, y, Math.ceil(light.radius), opaque);
        spread(glowLayers[n % 3], fov, x + 0.5, cy, light.radius, light.power);
      };
      state.map.objects.forEach((o, n) => {
        if (OBJECTS[o.type]?.light && !o.used) add(o.x, o.y, o.y + 0.5, OBJECTS[o.type].light, n);
      });
      state.map.walls.forEach((w, n) => { // факел висит на фасаде, светит в клетку под собой
        const light = w.overlay && WALLS.overlays[w.overlay].light;
        if (light) add(w.x, w.y + 1, w.y + 1, light, n);
      });
      (state.lights || []).forEach((l, n) => add(l.x, l.y, l.y + 0.5, l, n));
      view.dirty = true;
    }

    function spread(layer, fov, cx, cy, radius, power) {
      for (let c = 0; c < fov.length; c++) {
        if (!fov[c]) continue;
        warmAt[c] = 1;
        const x = c % W;
        const y = (c - x) / W;
        for (let j = 0; j < SUB; j++) {
          for (let i = 0; i < SUB; i++) {
            const d = Math.hypot(x + (i + 0.5) / SUB - cx, y + (j + 0.5) / SUB - cy) / radius;
            if (d < 1) layer[(y * SUB + j) * W * SUB + x * SUB + i] += power * (1 - d) * (1 - d * 0.4);
          }
        }
      }
    }

    /* Мост b — { from, cells }; box — как в paintGround; alpha меньше 1 — только намечен. */
    function drawBridge(g, { s, ox, oy }, { from, cells }, alpha = 1) {
      const img = spanOf(sprites.column, cells.length, !!loaded.column);
      const [a, z] = [cells[0], cells[cells.length - 1]];
      const [w, h] = [img.width / 64 * s, img.height / 64 * s];
      g.save();
      g.globalAlpha = alpha;
      g.imageSmoothingEnabled = false;
      g.translate(ox + ((a.x + z.x) / 2 + 0.5) * s, oy + ((a.y + z.y) / 2 + 0.5) * s);
      if (alpha === 1) { // тень уходит вниз, в пропасть
        g.fillStyle = 'rgba(0,0,0,.5)';
        const wide = a.x !== from.x;
        g.fillRect(-(wide ? w : h) / 2 + s * 0.06, -(wide ? h : w) / 2 + s * 0.12, wide ? w : h, wide ? h : w);
      }
      g.rotate(Math.atan2(a.y - from.y, a.x - from.x));
      g.drawImage(img, -w / 2, -h / 2, w, h);
      g.restore();
    }

    function resize() {
      const dpr = root.devicePixelRatio || 1;
      const box = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(box.width * dpr));
      canvas.height = Math.max(1, Math.round(box.height * dpr));
      view.dirty = true;
    }

    const origin = () => ({
      s: Math.max(4, Math.round(view.cell)),
      get ox() { return Math.round(canvas.width / 2 - view.x * this.s); },
      get oy() { return Math.round(canvas.height / 2 - view.y * this.s); },
    });

    function screenToCell(px, py) {
      const o = origin();
      return { x: Math.floor((px - o.ox) / o.s), y: Math.floor((py - o.oy) / o.s) };
    }

    function zoomAt(px, py, factor) {
      const before = view.cell;
      const dpr = root.devicePixelRatio || 1;
      view.cell = Math.min(96 * dpr, Math.max(Math.min(fitCell(), 12 * dpr), before * factor));
      const k = 1 / before - 1 / view.cell;
      view.x += (px - canvas.width / 2) * k;
      view.y += (py - canvas.height / 2) * k;
      view.dirty = true;
    }

    function fitCell() {
      return Math.max(4, Math.floor(Math.min(canvas.width / W, canvas.height / H)));
    }

    /* Только клетки, попавшие на экран: x0..x1, y0..y1. */
    function paintLight(time, x0, y0, x1, y1) {
      const { hero, explored, visible, reveal } = state;
      const night = state.night || 0; // темнота финала: гаснет всё, кроме огней
      const [low, near] = [1 - 0.72 * night, 1 - 0.45 * night];
      const data = lightImage.data;
      const flick = [0, 1, 2].map((k) =>
        time ? 1 + 0.07 * Math.sin(time / 130 + k * 2.1) + 0.05 * Math.sin(time / 53 + k * 4.4) : 1);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const c = idx(x, y);
          const lit = visible[c];
          const known = !rock[c] && (explored[c] || reveal);
          const same = !known ? 1 : lit || reveal || warmAt[c] ? 0 : 2;
          if (same && plain[c] === same) continue;
          plain[c] = same;
          for (let j = 0; j < SUB; j++) {
            for (let i = 0; i < SUB; i++) {
              const p = (y * SUB + j) * W * SUB + x * SUB + i;
              let r = 1;
              let gr = 1;
              let b = 1;
              if (known) {
                const warm = glowLayers[0][p] * flick[0] + glowLayers[1][p] * flick[1] + glowLayers[2][p] * flick[2];
                if (lit) {
                  const d = Math.hypot(x + (i + 0.5) / SUB - hero.x - 0.5, y + (j + 0.5) / SUB - hero.y - 0.5);
                  const torch = Math.max(0, 1 - d / (7.5 - 4.5 * night)) * near;
                  r = 0.72 * low + torch * 0.36 + warm * 0.9;
                  gr = 0.7 * low + torch * 0.32 + warm * 0.6;
                  b = 0.76 * (low + night * 0.1) + torch * 0.18 + warm * 0.22;
                } else if (reveal) {
                  r = 0.66 + warm * 0.8;
                  gr = 0.66 + warm * 0.52;
                  b = 0.76 + warm * 0.16;
                } else {
                  r = 0.32 * low + warm * 0.1;
                  gr = 0.33 * low + warm * 0.05;
                  b = 0.45 * low;
                }
              }
              const peak = Math.max(1, r, gr, b); // пересвет не меняет оттенок
              r /= peak;
              gr /= peak;
              b /= peak;
              const q = p * 4;
              data[q] = Math.round(r * 24) * 10.625;
              data[q + 1] = Math.round(gr * 24) * 10.625;
              data[q + 2] = Math.round(b * 24) * 10.625;
              data[q + 3] = 255;
            }
          }
        }
      }
      lightCtx.putImageData(lightImage, 0, 0, x0 * SUB, y0 * SUB, (x1 - x0 + 1) * SUB, (y1 - y0 + 1) * SUB);
    }

    function draw(time) {
      if (!state) return;
      view.dirty = false;
      const { map, hero, explored, visible, opened, reveal } = state;
      const o = origin();
      const { s, ox, oy } = o;
      g.imageSmoothingEnabled = false;
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      g.fillStyle = BACKGROUND;
      g.fillRect(0, 0, canvas.width, canvas.height);

      const known = (x, y) => inside(x, y) && (reveal || explored[idx(x, y)]);
      const isFloor = (x, y) => inside(x, y) && map.tiles[idx(x, y)] === FLOOR;
      const isWall = (x, y) => !inside(x, y) || map.tiles[idx(x, y)] === WALL;
      const tile = (name, x, y) => g.drawImage(view.sprite(name), ox + x * s, oy + y * s, s, s);
      const x0 = Math.max(0, Math.floor(-ox / s) - 1);
      const y0 = Math.max(0, Math.floor(-oy / s) - 1);
      const x1 = Math.min(W - 1, Math.ceil((canvas.width - ox) / s) + 1);
      const y1 = Math.min(H - 1, Math.ceil((canvas.height - oy) / s) + 1);
      const px = Math.max(1, Math.round(s / PX));

      const paintCells = (g, ox, oy) => {
      const tile = (name, x, y) => g.drawImage(view.sprite(name), ox + x * s, oy + y * s, s, s);
      const seams = (x, y) => { for (const [name, dir] of wild.seams.get(idx(x, y)) || []) g.drawImage(fringe(view.sprite(name), dir), ox + x * s, oy + y * s, s, s); };
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (!known(x, y)) continue;
          if (isFloor(x, y) && !chasms.has(idx(x, y))) {
            tile(wild ? wild.base[idx(x, y)] : floorName(map, x, y), x, y);
            if (wild) seams(x, y);
            if (wild && wild.has(idx(x, y))) tile(wild.get(idx(x, y)), x, y);
            g.fillStyle = 'rgba(6,4,8,.42)'; // тень под стеной
            if (isWall(x, y - 1)) g.fillRect(ox + x * s, oy + y * s, s, px * 3);
            if (isWall(x - 1, y)) g.fillRect(ox + x * s, oy + y * s, px, s);
            continue;
          }
          if (!isWall(x, y)) {
            g.drawImage(chasmAt(idx(x, y)), ox + x * s, oy + y * s, s, s);
            continue;
          }
          if (wild) { // лес: у пола стволы, дальше кроны
            if (rock[idx(x, y)]) continue;
            const { wall, edge } = wild.wall[idx(x, y)];
            tile(wall + (isWall(x, y + 1) ? '_top' : '_front'), x, y);
            seams(x, y);
            if (wild.has(idx(x, y))) tile(wild.get(idx(x, y)), x, y);
            g.fillStyle = edge; // светлая опушка: граница проходимого видна
            if (!isWall(x, y - 1)) g.fillRect(ox + x * s, oy + y * s, s, px);
            if (!isWall(x - 1, y)) g.fillRect(ox + x * s, oy + y * s, px, s);
            if (!isWall(x + 1, y)) g.fillRect(ox + (x + 1) * s - px, oy + y * s, px, s);
            continue;
          }
          if (!isWall(x, y + 1)) {
            const wall = facades.get(idx(x, y));
            tile(wall ? wall.front : 'wall_front', x, y); // над открытым тайником фасада в данных нет
            if (wall && wall.overlay) {
              if (wall.overlay === 'wall_crack') g.globalAlpha = 0.6; // намёк, а не вывеска
              tile(wall.overlay, x, y);
              g.globalAlpha = 1;
            }
            continue;
          }
          if (rock[idx(x, y)]) continue;
          tile('wall_top', x, y);
          // светлая кромка со стороны пола или пропасти
          g.fillStyle = 'rgba(150,132,122,.4)';
          if (!isWall(x, y - 1)) g.fillRect(ox + x * s, oy + y * s, s, px);
          if (!isWall(x - 1, y)) g.fillRect(ox + x * s, oy + y * s, px, s);
          if (!isWall(x + 1, y)) g.fillRect(ox + (x + 1) * s - px, oy + y * s, px, s);
        }
      }
      };
      paintLand();

      for (const b of map.bridges || []) {
        g.save();
        g.beginPath();
        for (const p of [b.from, ...b.cells, b.to]) if (known(p.x, p.y)) g.rect(ox + p.x * s, oy + p.y * s, s, s);
        g.clip();
        drawBridge(g, o, b);
        g.restore();
      }

      const { stairs } = map;
      if (stairs && known(stairs.x, stairs.y)) scaled('stairs_down', stairs.x, stairs.y);

      const { exit } = state;
      if (exit && known(exit.x, exit.y)) scaled('exit', exit.x, exit.y);

      const actors = [];
      const moves = ({ dx, dy, lift, grow, tilt, art }) => (dx === undefined && lift === undefined && grow === undefined && !art ? null : { dx, dy, lift, grow, tilt, art }); // предмет в пути
      for (const obj of map.objects) {
        if (!known(obj.x, obj.y) || obj.type === 'final_roots') continue; // корни рисует показ финала
        if (obj.type === 'door' || obj.type === 'door_open') drawDoor(obj);
        else if (obj.type === 'pit') tile('pit', obj.x, obj.y);
        else if (obj.type === 'cobweb') drawCobweb(obj);
        else if (obj.tipped) scaled('brazier_tipped', obj.x, obj.y);
        else if (obj.loot === 'cart') actors.push({ name: obj.type === 'chest' ? 'cart' : 'cart_empty', x: obj.x, y: obj.y });
        else if (!obj.blocks && obj.type !== 'chest_open') scaled(obj.type, obj.x, obj.y);
        else actors.push({ ...moves(obj), name: obj.used ? 'campfire_out' : obj.note && obj.type === 'table' ? 'table_note' : obj.crack ? obj.type + '_crack' : obj.type, x: obj.x, y: obj.y, searched: obj.searched && !obj.note });
      }
      for (const f of state.flats || []) if (known(f.x, f.y)) {
        if (f.alpha !== undefined) g.globalAlpha = f.alpha;
        scaled(f.name, f.x, f.y, f.size);
        g.globalAlpha = 1;
      }
      for (const k of state.corpses || []) if (known(k.x, k.y)) scaled('corpse', k.x, k.y);
      if (state.paintGround) state.paintGround(g, { s, ox, oy, px });
      for (const e of state.beings || [...map.enemies, map.boss, map.npc, map.dragon, state.microbe]) {
        if (!e) continue;
        const c = idx(e.x, e.y);
        if (isHiddenMimic(e)) { // неотличим от предмета, под который маскируется
          if (!known(e.x, e.y)) continue;
          if (e.disguise === 'door') {
            tile(floorName(map, e.x, e.y), e.x, e.y); // под настоящей дверью пол
            drawDoor({ x: e.x, y: e.y, horizontal: isWall(e.x, e.y - 1) && isWall(e.x, e.y + 1) });
          } else actors.push({ name: e.disguise, x: e.x, y: e.y });
        } else if (visible[c] || reveal || ((e === map.dragon || e.always) && explored[c])) {
          actors.push({ ...e, name: e.look || (e.type === 'mimic' ? 'mimic_' + e.disguise : e.type) });
        }
      }
      actors.push({ ...hero, name: hero.kind === 'bow' ? 'hero_bow' : 'hero' });
      actors.sort((a, b) => a.y + (a.dy || 0) - b.y - (b.dy || 0));
      const { flyer } = state; // дракошка в полёте: тень на земле, сам поверх всех
      if (flyer && known(Math.round(flyer.x), Math.round(flyer.y))) flyerShade(flyer);
      for (const a of actors) drawActor(a);

      const [wide, high] = [x1 - x0 + 1, y1 - y0 + 1];
      if (wide > 0 && high > 0) {
        paintLight(time, x0, y0, x1, y1);
        g.globalCompositeOperation = 'multiply';
        g.drawImage(lightCanvas, x0 * SUB, y0 * SUB, wide * SUB, high * SUB, ox + x0 * s, oy + y0 * s, wide * s, high * s);
      }
      // Фигуры чуть светлее пола, иначе тёмные рисунки теряются.
      g.globalCompositeOperation = 'source-over';
      for (const a of actors) if (visible[idx(a.x, a.y)] || reveal) drawActor(state.night ? { ...a, alpha: (a.alpha === undefined ? 1 : a.alpha) * shine(a) } : a, true);
      if (flyer) drawFlyer(flyer);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'lighter';
      for (const a of actors) if (OBJECTS[a.name] && OBJECTS[a.name].light) drawGlow(a.x, a.y + 0.4, a.name === 'campfire' ? 1.7 : 1.25, visible[idx(a.x, a.y)] || reveal);
      for (const w of map.walls) {
        if (w.overlay && WALLS.overlays[w.overlay].light && known(w.x, w.y)) drawGlow(w.x, w.y + 0.3, 1.25, visible[idx(w.x, w.y)] || reveal);
      }
      if (wild) {
        const spot = root.CampArt.glow();
        for (const q of [...wild.glow, ...(state.flats || []).filter((f) => f.glow || f.name === 'glow_bush').map((f) => ({ x: f.x, y: f.y, r: f.glow || 1.7 }))]) {
          if (q.x < x0 - 2 || q.x > x1 + 2 || q.y < y0 - 2 || q.y > y1 + 2 || !known(q.x, q.y)) continue;
          g.globalAlpha = visible[idx(q.x, q.y)] || reveal ? 0.6 : 0.35;
          const r = q.r * s * (time ? 1 + 0.05 * Math.sin(time / 420 + q.x * 2 + q.y) : 1);
          g.drawImage(spot, ox + (q.x + 0.5) * s - r, oy + (q.y + 0.5) * s - r, r * 2, r * 2);
        }
        g.globalAlpha = 1;
      }
      g.globalCompositeOperation = 'source-over';
      if (state.target) drawTarget(state.target);
      if (state.paintOver) state.paintOver(g, { s, ox, oy, px });

      /* Земля и стены: сотни клеток, которые от кадра к кадру не меняются. Готовый кусок хранится, пока не сменились карта, рисунки,
       * приближение и разведанное; пока поле приближают пальцами, рисуем напрямую. */
      function paintLand() {
        const seenIn = (q) => { let n = 0; for (let y = q.y0; y <= q.y1; y++) for (let x = q.x0; x <= q.x1; x++) if (explored[idx(x, y)]) n++; return n; };
        const ready = land.s === s && land.drawings === drawings && land.explored === explored && land.reveal === !!reveal &&
          land.x0 <= Math.max(0, Math.floor(-ox / s)) && land.x1 >= Math.min(W, Math.ceil((canvas.width - ox) / s)) - 1 &&
          land.y0 <= Math.max(0, Math.floor(-oy / s)) && land.y1 >= Math.min(H, Math.ceil((canvas.height - oy) / s)) - 1 && land.seen === seenIn(land);
        if (!ready) {
          const zooming = land.s !== s;
          Object.assign(land, { s, drawings, explored, reveal: !!reveal, x0, y0, x1, y1, seen: seenIn({ x0, y0, x1, y1 }) });
          if (zooming || x1 < x0 || y1 < y0) { land.drawings = -1; paintCells(g, ox, oy); return; }
          const [wide, high] = [(x1 - x0 + 1) * s, (y1 - y0 + 1) * s];
          if (land.canvas.width < wide) land.canvas.width = wide;
          if (land.canvas.height < high) land.canvas.height = high;
          const q = land.canvas.getContext('2d', { alpha: false });
          q.imageSmoothingEnabled = false;
          q.fillStyle = BACKGROUND;
          q.fillRect(0, 0, wide, high);
          paintCells(q, -x0 * s, -y0 * s);
        }
        const [wide, high] = [(land.x1 - land.x0 + 1) * s, (land.y1 - land.y0 + 1) * s];
        g.drawImage(land.canvas, 0, 0, wide, high, ox + land.x0 * s, oy + land.y0 * s, wide, high);
      }

      function scaled(name, x, y, wide = 1) { // плоский предмет по центру клетки; wide — сколько клеток занимает
        const size = Math.round(s * wide * (SCALE[name] || 1));
        const shift = Math.round((s - size) / 2);
        if (MARK[name]) drawBrackets(ox + x * s, oy + y * s, s, MARK[name]);
        g.drawImage(view.sprite(name), ox + x * s + shift, oy + y * s + shift, size, size);
      }

      function flyerShade({ x, y, lift }) {
        const r = s * 0.5 * Math.max(0.35, 1 - lift * 0.32);
        g.fillStyle = `rgba(0,0,0,${Math.max(0.16, 0.36 - lift * 0.09)})`;
        g.beginPath();
        g.ellipse(ox + (x + 0.5) * s, oy + (y + 0.9) * s, r, r * 0.3, 0, 0, 7);
        g.fill();
      }
      /* pose — сидит на земле; squash — насколько присел (0..1), lean — наклон вперёд. Рисунок смотрит вправо. */
      function drawFlyer({ x, y, lift, frame, left, lean = 0, squash = 0, alpha = 1, pose }) {
        const name = pose || (loaded['dragon_fly_' + frame] ? 'dragon_fly_' + frame : 'dragon_walk');
        const size = Math.round(s * (pose ? SCALE[pose] : 1.7));
        const foot = pose ? FOOT[pose] : 0.86;
        g.save();
        g.globalAlpha = alpha;
        g.translate(ox + Math.round((x + 0.5) * s), oy + Math.round((y + 0.93 - lift) * s));
        g.scale((left ? -1 : 1) * (1 + squash * 0.18), 1 - squash * 0.24);
        if (Math.abs(lean) > 0.02) {
          g.translate(0, -size * 0.45);
          g.rotate(lean);
          g.translate(0, size * 0.45);
        }
        g.drawImage(sprites[name], -(size >> 1), -Math.round(size * foot), size, size);
        g.restore();
      }

      function drawActor(a, highlight) {
        const { dx = 0, dy = 0, lift = 0, alpha = 1, grow = 1, tilt = 0, sway = 0, lean = 0, squash = 0, flash } = a; // lift — подпрыгнул: тень остаётся на полу; sway — висит и качается
        if (alpha <= 0 || grow <= 0) return;
        const size = Math.round(s * (SCALE[a.name] || 1) * grow * (1 + 0.09 * (a.grown || 0))); // grown — отъелся на трупах
        const middleX = ox + Math.round((a.x + dx + 0.5) * s);
        const foot = loaded[a.name] ? FOOT[a.name] || FOOT_DEFAULT : landFoot[a.name] || 0.94;
        const shade = oy + Math.round((a.y + dy + 0.93) * s);
        const ground = shade - Math.round(lift * s);
        g.globalAlpha = alpha;
        if (!highlight && !a.held) { // у того, кого несут, тень общая с несущим
          g.fillStyle = 'rgba(0,0,0,.3)';
          g.beginPath();
          g.ellipse(middleX, shade - size * 0.03, size * 0.32, size * 0.08, 0, 0, 7);
          g.fill();
        }
        if (highlight) g.globalAlpha = alpha * (a.hp === undefined ? 0.45 : 0.75); // живых видно лучше обстановки
        if ((a.mark || MARK[a.name]) && !a.lying && !dx && !dy && !lift) drawBrackets(ox + a.x * s, oy + a.y * s, s, a.mark || MARK[a.name]);
        let img = a.art ? a.art : a.searched || a.lying ? dim(view.sprite(a.name), a.lying) : sprites[frameOf(a.name, a.pose)] || view.sprite(a.name);
        if (a.sick) img = sick(img);
        if (a.tint) img = tinted(img, a.tint);
        const mirrored = a.flip && !tilt;
        if (mirrored) { // зеркально вокруг середины фигуры
          g.save();
          g.translate(middleX * 2, 0);
          g.scale(-1, 1);
        }
        if (lean || squash) { // упёрся: наклон и присед от ступней
          g.save();
          g.translate(middleX, shade);
          g.rotate(mirrored ? -lean : lean);
          g.scale(1 + squash * 0.6, 1 - squash);
          g.translate(-middleX, -shade);
        }
        if (sway) { // качается вокруг плеч
          g.save();
          g.translate(middleX, ground - size * 0.75);
          g.rotate(sway);
          g.translate(-middleX, size * 0.75 - ground);
        }
        if (flash && highlight) {
          tintCtx.globalCompositeOperation = 'copy';
          tintCtx.drawImage(img, 0, 0, 64, 64);
          tintCtx.globalCompositeOperation = 'source-atop';
          tintCtx.fillStyle = flash;
          tintCtx.fillRect(0, 0, 64, 64);
          img = tint;
          g.globalAlpha = alpha * 0.8;
        }
        if (tilt) {
          g.save();
          g.translate(middleX, ground - size * 0.35);
          g.rotate(tilt);
          g.drawImage(img, -size / 2, -size * (foot - 0.35), size, size);
          g.restore();
        } else g.drawImage(img, middleX - (size >> 1), ground - Math.round(size * foot), size, size);
        if (highlight && a.hp !== undefined && !flash && !tilt) { // тёмные доспехи на тёмном полу
          g.globalCompositeOperation = 'screen';
          g.globalAlpha = alpha * 0.4;
          g.drawImage(img, middleX - (size >> 1), ground - Math.round(size * foot), size, size);
          g.globalCompositeOperation = 'source-over';
        }
        if (sway) g.restore();
        if (lean || squash) g.restore();
        if (mirrored) g.restore();
        g.globalAlpha = 1;
      }

      /* Паутина нарисована для левого верхнего угла — отражаем под нужный. */
      function drawCobweb(c) {
        const right = isFloor(c.x - 1, c.y) && !isFloor(c.x + 1, c.y);
        const bottom = isFloor(c.x, c.y - 1) && !isFloor(c.x, c.y + 1);
        g.save();
        g.translate(ox + (c.x + (right ? 1 : 0)) * s, oy + (c.y + (bottom ? 1 : 0)) * s);
        g.scale(right ? -1 : 1, bottom ? -1 : 1);
        g.drawImage(sprites.cobweb, -px, -px, s, s);
        g.restore();
      }

      function drawBrackets(x, y, size, color) {
        const len = px * 4;
        g.fillStyle = color;
        for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          g.fillRect(cx ? x + size - len : x, cy ? y + size - px : y, len, px);
          g.fillRect(cx ? x + size - px : x, cy ? y + size - len : y, px, len);
        }
      }

      /* Рисунок двери — фасад с аркой. В горизонтальной стене он вписан в кладку.
       * В боковом проёме закрытая дверь видна с торца, а открытая — повёрнута лицом
       * и прислонена к стене над проёмом. */
      function drawDoor(d) {
        const x = ox + d.x * s;
        const y = oy + d.y * s;
        const isOpen = d.type === 'door_open' || opened.has(idx(d.x, d.y));
        if (!d.horizontal) {
          const side = Math.round(s * 0.2);
          const size = Math.round(s * 1.22);
          const w = sprites.wall_front;
          const k = w.width;
          g.drawImage(w, 0, 0, k * 0.2, k, x, y, side, s);
          g.drawImage(w, k * 0.8, 0, k * 0.2, k, x + s - side, y, side, s);
          g.drawImage(w, 0, 0, k, k * 0.2, x, y, s, side);
          g.drawImage(sprites[isOpen ? 'door_open' : 'door'], x + ((s - size) >> 1), y + s - Math.round(size * 0.93), size, size);
          return;
        }
        const img = sprites.door;
        const k = img.width;
        const leaf = (lx, ly, lw, lh) => {
          g.fillStyle = '#120c0a';
          g.fillRect(lx - px, ly - px, lw + px * 2, lh + px * 2);
          g.drawImage(img, k * 0.36, k * 0.34, k * 0.28, k * 0.5, lx, ly, lw, lh);
        };
        if (isOpen) leaf(x + Math.round(s * 0.5), y - Math.round(s * 0.74), Math.round(s * 0.42), Math.round(s * 0.8));
        else leaf(x + Math.round(s * 0.39), y + px, Math.round(s * 0.22), s - px * 2);
      }

      function drawGlow(cx, cy, reach, strong) {
        const x = ox + (cx + 0.5) * s;
        const y = oy + cy * s;
        const pulse = time ? 1 + 0.06 * Math.sin(time / 110 + cx * 3) : 1;
        const radius = s * reach * pulse;
        const grad = g.createRadialGradient(x, y, 0, x, y, radius);
        grad.addColorStop(0, strong ? 'rgba(255,140,40,.38)' : 'rgba(255,120,30,.1)');
        grad.addColorStop(1, 'rgba(255,90,10,0)');
        g.fillStyle = grad;
        g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      }

      function drawTarget(t) {
        drawBrackets(ox + t.x * s, oy + t.y * s, s, '#f2c877');
      }
    }

    return view;
  }

  /* Мимик скрыт, пока бой не снял маскировку (disguised === null); потом он может спрятаться снова. */
  const isHiddenMimic = (e) => e.type === 'mimic' && (!!e.disguised || (e.disguised === undefined && !e.revealed));

  /* land — чья местность в клетке, null — лес вокруг лагеря. */
  function soilName(map, c, land = map.biome) {
    const n = noise(c % map.w, Math.floor(c / map.w), map.seed + map.floor);
    if (land && !(map.biome && map.ground[c])) return floorOf(land) + '_' + (n < 0.6 ? 1 : n < 0.85 ? 2 : 3);
    const soil = SOIL[map.ground[c]] || 'grass';
    return soil === 'path' ? 'path_1' : soil + (n < 0.5 ? '_1' : n < 0.85 ? '_2' : '_3');
  }
  function floorName(map, x, y) {
    const n = noise(x, y, map.seed + map.floor);
    if (map.ground) return soilName(map, y * map.w + x);
    return n < 0.7 ? 'floor_1' : n < 0.88 ? 'floor_2' : 'floor_3';
  }

  root.MapRender = { createView, mouthArt, spare, tinted, isHiddenMimic, VIEW_RADIUS, TEXTURES };
})(typeof self !== 'undefined' ? self : this);
