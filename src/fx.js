/* Рисунки поверх карты: объявленные приёмы, огонь, зараза, дым, щиты, полоски здоровья и короткие эффекты.
 * Глобал: Fx. Только показ: что показывать, решает game.js.
 * box = { s — сторона клетки, ox, oy — начало карты, px — толщина «пикселя» } в пикселях canvas. */
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  /* Объявленный приём: цвет заливки, цвет рамки, узор клетки, значок.
   * Приёмы различаются узором и значком, а не только цветом. */
  const TELEGRAPH = {
    smash: ['255,70,40', '#ff6a4c', 'hatch', 'hit'], spin: ['255,70,40', '#ff6a4c', 'hatch', 'hit'],
    chain: ['205,190,185', '#e6dcd6', 'hatch', 'chain'], knives: ['235,60,95', '#ff8098', 'hatch', 'knife'],
    lightning: ['150,130,255', '#c2b4ff', 'hatch', 'bolt'],
    brazier_throw: ['255,125,20', '#ffb04a', 'flames', 'flame'], dragon_fire: ['255,130,190', '#ff9cc8', 'flames', 'flame'],
    leap: ['110,205,255', '#a8e2ff', 'rings', 'leap'], charge: ['255,205,50', '#ffe066', 'chevrons', 'charge'],
    spit: ['120,220,50', '#b4f060', 'bubbles', 'plague'], tongue: ['225,75,130', '#ff9ab8', 'chevrons', 'tongue'],
    snares: ['190,170,120', '#f0dca0', 'jaws', 'snare'], echo_strike: ['190,205,190', '#dcebd8', 'hatch', 'hit'], echo_push: ['190,205,190', '#dcebd8', 'chevrons', 'charge'],
    echo_shot: ['190,205,190', '#dcebd8', 'hatch', 'arrow'], bone_throw: ['215,205,160', '#f4ecc8', 'hatch', 'bone'], keg_roll: ['190,110,50', '#ffb878', 'chevrons', 'keg'],
    torch: ['255,125,20', '#ffb04a', 'flames', 'flame'], widow_fangs: ['190,60,120', '#ff9cc4', 'hatch', 'claws'],
    web: ['215,210,235', '#f0ecff', 'strands', 'web'], sting: ['235,60,60', '#ff8a80', 'hatch', 'sting'], drop: ['130,90,160', '#d8b4f8', 'shadow', 'leap'],
    flask_acid: ['120,220,50', '#b4f060', 'bubbles', 'flask'], flask_fire: ['255,125,20', '#ffb04a', 'flames', 'flask'], flask_smoke: ['170,165,185', '#dcd8e8', 'puffs', 'flask'],
    cocoons: ['60,40,70', '#d0a8e8', 'hole', 'web'], flasks: ['60,40,70', '#b4f060', 'hole', 'flask'],
    pot_threat: ['255,70,40', '#ff6a4c', 'hatch', 'hit'],
    swell: ['190,215,20', '#eaff5a', 'bubbles', 'pop'],
    hook: ['150,175,200', '#dbe8f4', 'cable', 'hook'], pounce: ['255,110,85', '#ffa08c', 'rings', 'leap'], aim: ['255,225,74', '#ffe14a', 'ray', 'eye'],
    spore: ['170,110,235', '#e2b8ff', 'puffs', 'pop'], spore_jump: ['170,110,235', '#e2b8ff', 'rings', 'pop'], cap_jump: ['255,140,70', '#ffc49a', 'rings', 'leap'],
    angler_hook: ['95,200,185', '#b8f2e6', 'cable', 'hook'], seesaw_jump: ['255,205,50', '#ffe066', 'hatch', 'leap'], seesaw_fling: ['205,150,85', '#ffd2a0', 'rings', 'paw'],
    recruit_charge: ['255,205,50', '#ffe066', 'chevrons', 'charge'], tree_tongue: ['225,75,130', '#ff9ab8', 'chevrons', 'tongue'], tree_chew: ['235,60,60', '#ff8a80', 'jaws', 'claws'],
    gust: ['140,215,240', '#c8f2ff', 'chevrons', 'wind'], crate: ['205,150,85', '#ffd2a0', 'chevrons', 'hit'], shake: ['255,205,50', '#ffe066', 'hatch', 'leap'], landing: ['255,205,50', '#ffe066', 'rings', 'hit'],
    summon: ['60,40,70', '#d0a8e8', 'hole', 'paw'], sack: ['60,40,70', '#d0a8e8', 'hole', 'paw'],
  };
  const lookOf = (attack) => TELEGRAPH[attack] || TELEGRAPH.smash;
  const GLYPHS = {
    hit: ['#.....#', '.#...#.', '..#.#..', '...#...', '..#.#..', '.#...#.', '#.....#'],
    chain: ['###....', '#.#....', '#####..', '..#.#..', '..#####', '....#.#', '....###'],
    knife: ['.....##', '....##.', '...##..', '#.##...', '.##....', '.###...', '#......'],
    bolt: ['...###.', '..###..', '.###...', '.#####.', '...##..', '..##...', '..#....'],
    flame: ['...#...', '...##..', '.#.###.', '.#####.', '#######', '##.#.##', '.##.##.'],
    leap: ['...#...', '...#...', '...#...', '#######', '.#####.', '..###..', '...#...'],
    charge: ['#..#...', '##.##..', '.##.##.', '..##.##', '.##.##.', '##.##..', '#..#...'],
    tongue: ['.#####.', '#.....#', '#######', '..###..', '..###..', '..###..', '...#...'],
    paw: ['.#...#.', '.#.#.#.', '...#...', '#.###.#', '..###..', '.#####.', '..#.#..'],
    snare: ['#.#.#.#', '#######', '.......', '..###..', '.......', '#######', '#.#.#.#'],
    arrow: ['...####', '....###', '...#.##', '..#...#', '##.....', '##.....', '..#....'],
    bone: ['.....##', '....###', '....##.', '...#...', '.##....', '###....', '##.....'],
    keg: ['..###..', '.#####.', '#######', '.#####.', '#######', '.#####.', '..###..'],
    claws: ['#..#..#', '#..#..#', '##.##.#', '.#..#.#', '.##.##.', '..#..#.', '...#..#'],
    web: ['#..#..#', '.#.#.#.', '..###..', '#######', '..###..', '.#.#.#.', '#..#..#'],
    sting: ['.###...', '#...#..', '#...##.', '.....#.', '....##.', '...##..', '...#...'],
    flask: ['..###..', '...#...', '...#...', '..#.#..', '.#...#.', '#######', '.#####.'],
    hook: ['...##..', '...##..', '....#..', '#...##.', '##...#.', '.##.##.', '..###..'],
    eye: ['.......', '.#####.', '##...##', '#..#..#', '##...##', '.#####.', '.......'],
    pop: ['#..#..#', '.#...#.', '..###..', '#.###.#', '..###..', '.#...#.', '#..#..#'],
    wind: ['.####..', '.....#.', '######.', '.......', '#######', '......#', '.#####.'],
    plague: ['.#...#.', '#######', '.##.##.', '.#####.', '.##.##.', '#######', '.#...#.'],
  };
  /* Щит: какая сторона клетки закрыта (как в Combat.DIRS8: 0 вверх, 1 вправо, 2 вниз, 3 влево, дальше углы от правого верхнего). */
  const SIDE = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];

  // ---------- постоянные отметки ----------

  /* Куда направлен рывок: клетки идут по порядку от того, кто рвётся. */
  function heading(cells) {
    const a = cells[0];
    const b = cells[cells.length - 1];
    return Math.atan2(b.y - a.y, b.x - a.x);
  }
  const PATTERN = {
    hatch(g, s, px) {
      g.lineWidth = px * 1.5;
      g.beginPath();
      for (let k = -s; k < s; k += s / 3) { g.moveTo(k, s); g.lineTo(k + s, 0); }
      g.stroke();
    },
    flames(g, s, px, rgb, time, c) {
      const u = s / 8;
      for (const [x, y, k] of [[1, 7, 0], [4.2, 7.6, 2], [2.6, 3.6, 4], [6, 4.2, 1]]) {
        const h = 2.6 + (time ? 0.5 * Math.sin(time / 110 + k + c.x + c.y * 2) : 0);
        g.beginPath();
        g.moveTo(x * u, y * u);
        g.lineTo((x + 0.9) * u, (y - h) * u);
        g.lineTo((x + 1.8) * u, y * u);
        g.closePath();
        g.fill();
      }
    },
    bubbles(g, s, px, rgb, time, c) {
      for (const [x, y, r] of [[0.25, 0.68, 0.13], [0.62, 0.8, 0.09], [0.72, 0.45, 0.14], [0.42, 0.35, 0.08], [0.15, 0.32, 0.06]]) {
        const k = time ? 1 + 0.2 * Math.sin(time / 180 + x * 9 + c.x * 2 + c.y) : 1;
        g.beginPath();
        g.arc(x * s, y * s, r * s * k, 0, TAU);
        g.fill();
      }
    },
    chevrons(g, s, px, rgb, time, c, cells) {
      const run = time ? (time / 420) % 1 : 0;
      g.translate(s / 2, s / 2);
      g.rotate(heading(cells));
      g.lineWidth = px * 2.4;
      g.beginPath();
      for (let k = -1; k < 2; k++) {
        const x = (k + run) * s * 0.5;
        g.moveTo(x - s * 0.18, -s * 0.3);
        g.lineTo(x + s * 0.06, 0);
        g.lineTo(x - s * 0.18, s * 0.3);
      }
      g.stroke();
    },
    cable(g, s, px, rgb, time, c, cells) { // канат крюка с косыми витками: бегут от Крючника
      const run = time ? (time / 420) % 1 : 0;
      g.translate(s / 2, s / 2);
      g.rotate(heading(cells));
      g.fillRect(-s, -px * 1.6, s * 2, px * 3.2);
      g.strokeStyle = '#2a2f38';
      g.lineWidth = px;
      g.beginPath();
      for (let x = -s + run * s / 4; x < s; x += s / 8) { g.moveTo(x, px * 1.6); g.lineTo(x + px * 2, -px * 1.6); }
      g.stroke();
      for (const [w, color] of [[px * 5, '#2a2f38'], [px * 2.6, '#f4f9ff']]) { // куда летит крюк
        g.strokeStyle = color;
        g.lineWidth = w;
        g.beginPath();
        for (const k of [-1, 0, 1]) { const x = (k + run) * s; g.moveTo(x - s * 0.14, -s * 0.3); g.lineTo(x + s * 0.12, 0); g.lineTo(x - s * 0.14, s * 0.3); }
        g.stroke();
      }
    },
    ray() {}, // луч один на всю линию и идёт поверх темноты, см. sight
    hole(g, s, px, rgb, time, c) { // отсюда вылезут: тёмная дыра и глаза в ней
      const k = time ? 1 + 0.08 * Math.sin(time / 200 + c.x + c.y) : 1;
      g.fillStyle = 'rgba(10,6,14,.85)';
      g.beginPath();
      g.ellipse(s / 2, s * 0.62, s * 0.36 * k, s * 0.24 * k, 0, 0, TAU);
      g.fill();
      if (time && (time / 600 + c.x) % 4 < 0.3) return; // моргнули
      g.fillStyle = '#ffb04a';
      g.fillRect(s * 0.38, s * 0.58, px * 1.5, px * 1.5);
      g.fillRect(s * 0.56, s * 0.58, px * 1.5, px * 1.5);
    },
    jaws(g, s, px) { // сюда лягут капканы: раскрытая зубастая пасть
      g.lineWidth = px * 1.6;
      for (const k of [1, -1]) {
        g.beginPath();
        for (let i = 0; i <= 6; i++) {
          const x = s * (0.2 + i * 0.1);
          const y = s * (0.5 + k * (0.27 - (i % 2 ? 0.14 : 0)));
          if (i) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.stroke();
      }
    },
    strands(g, s, px) { // паутина
      g.lineWidth = px;
      g.translate(s / 2, s / 2);
      g.beginPath();
      for (let i = 0; i < 8; i++) { g.moveTo(0, 0); g.lineTo(Math.cos(i * TAU / 8) * s * 0.7, Math.sin(i * TAU / 8) * s * 0.7); }
      for (const r of [0.2, 0.36, 0.52]) for (let i = 0; i <= 8; i++) g[i ? 'lineTo' : 'moveTo'](Math.cos(i * TAU / 8) * s * r, Math.sin(i * TAU / 8) * s * r);
      g.stroke();
    },
    puffs(g, s, px, rgb, time, c) {
      for (const [x, y, r] of [[0.3, 0.65, 0.2], [0.62, 0.72, 0.16], [0.55, 0.42, 0.2], [0.24, 0.36, 0.12]]) {
        g.fillStyle = 'rgba(' + rgb + ',.55)';
        g.beginPath();
        g.arc((x + (time ? 0.03 * Math.sin(time / 300 + x * 9 + c.x) : 0)) * s, y * s, r * s, 0, TAU);
        g.fill();
      }
    },
    shadow() {}, // тень паука одна на всю область, см. telegraph
    rings() {}, // круг приземления один на всю область, см. telegraph
  };

  function telegraph(g, { s, ox, oy, px }, { attack, cells, area = cells }, time) {
    const [rgb, , pattern] = lookOf(attack);
    const pulse = 0.5 + 0.5 * Math.sin(time / 170);
    for (const c of cells) {
      g.save();
      g.translate(ox + c.x * s, oy + c.y * s);
      g.beginPath();
      g.rect(0, 0, s, s);
      g.clip();
      g.fillStyle = 'rgba(' + rgb + ',' + ((pattern === 'hatch' ? 0.5 : pattern === 'ray' ? 0.1 : 0.36) + pulse * (pattern === 'ray' ? 0.1 : 0.2)) + ')';
      g.fillRect(0, 0, s, s);
      g.fillStyle = g.strokeStyle = 'rgba(' + rgb + ',.9)';
      PATTERN[pattern](g, s, px, rgb, time, c, area);
      g.restore();
    }
    if (pattern === 'shadow' && cells.length) return looming(g, { s, ox, oy, px }, cells, area, time);
    if (pattern !== 'rings' || !cells.length) return;
    const xs = area.map((c) => c.x);
    const ys = area.map((c) => c.y);
    const cx = ox + (Math.min(...xs) + Math.max(...xs) + 1) / 2 * s;
    const cy = oy + (Math.min(...ys) + Math.max(...ys) + 1) / 2 * s;
    const reach = (Math.max(...xs) - Math.min(...xs) + 1) / 2 * s;
    g.save();
    g.beginPath();
    for (const c of cells) g.rect(ox + c.x * s, oy + c.y * s, s, s);
    g.clip();
    g.fillStyle = 'rgba(0,0,0,.4)'; // тень того, кто падает сверху
    g.beginPath();
    g.ellipse(cx, cy, reach * (0.4 + pulse * 0.12), reach * (0.3 + pulse * 0.09), 0, 0, TAU);
    g.fill();
    g.strokeStyle = 'rgba(' + rgb + ',.95)';
    g.lineWidth = px * 2;
    for (const k of [0, 0.5]) {
      g.beginPath();
      g.arc(cx, cy, reach * (1 - (time ? (time / 900 + k) % 1 : k) * 0.75), 0, TAU);
      g.stroke();
    }
    g.restore();
  }

  /* Тень того, кто висит на потолке и упадёт сюда: брюхо, голова и лапы. */
  function looming(g, { s, ox, oy, px }, cells, area, time) {
    const xs = area.map((c) => c.x);
    const ys = area.map((c) => c.y);
    const reach = (Math.max(...xs) - Math.min(...xs) + 1) / 2 * s * (0.86 + (time ? 0.05 * Math.sin(time / 260) : 0));
    g.save();
    g.beginPath();
    for (const c of cells) g.rect(ox + c.x * s, oy + c.y * s, s, s);
    g.clip();
    g.translate(ox + (Math.min(...xs) + Math.max(...xs) + 1) / 2 * s, oy + (Math.min(...ys) + Math.max(...ys) + 1) / 2 * s);
    g.fillStyle = g.strokeStyle = 'rgba(8,4,12,.72)';
    g.lineWidth = px * 3;
    g.beginPath();
    for (const side of [-1, 1]) {
      for (const k of [-0.75, -0.25, 0.25, 0.75]) {
        g.moveTo(0, k * reach * 0.3);
        g.lineTo(side * reach * 0.6, k * reach * 0.75 - reach * 0.14);
        g.lineTo(side * reach * 0.95, k * reach * 1.1 + reach * 0.1);
      }
    }
    g.stroke();
    g.beginPath();
    g.ellipse(0, -reach * 0.14, reach * 0.4, reach * 0.44, 0, 0, TAU);
    g.ellipse(0, reach * 0.36, reach * 0.24, reach * 0.22, 0, 0, TAU);
    g.fill();
    g.restore();
  }

  /* Дуга прыжка: от прыгуна к отмеченной клетке, точки бегут к ней. */
  function arc(g, box, from, to, time) {
    const { s, px } = box;
    const [x0, y0] = center(box, from);
    const [x1, y1] = center(box, to);
    const top = Math.min(y0, y1) - s * (0.5 + Math.hypot(to.x - from.x, to.y - from.y) * 0.22);
    const at = (t) => [x0 + (x1 - x0) * t, (1 - t) ** 2 * (y0 - s * 0.3) + 2 * t * (1 - t) * top + t * t * y1];
    const n = Math.max(6, Math.round(Math.hypot(x1 - x0, y1 - y0) / s * 3.5));
    const run = time ? (time / 260) % 1 : 0;
    for (const [grow, color] of [[px * 1.2, '#0d0a0d'], [0, '#ffa08c']]) {
      g.fillStyle = color;
      for (let i = 0; i < n; i++) {
        const t = (i + run) / n;
        if (t > 0.93) continue;
        const [x, y] = at(t);
        g.beginPath();
        g.arc(x, y, px * 1.5 + grow, 0, TAU);
        g.fill();
      }
      const [bx, by] = at(0.9);
      const a = Math.atan2(y1 - by, x1 - bx);
      g.save();
      g.translate(x1, y1);
      g.rotate(a);
      g.beginPath();
      g.moveTo(s * 0.1 + grow, 0);
      g.lineTo(-s * 0.17 - grow, -s * 0.15 - grow);
      g.lineTo(-s * 0.17 - grow, s * 0.15 + grow);
      g.fill();
      g.restore();
    }
  }
  /* Луч прицела от стрелка до конца линии: тонкий пунктир бежит к герою. */
  function sight(g, box, from, cells, time) {
    const { px, s } = box;
    const [x0, y0] = center(box, from);
    const [x1, y1] = center(box, cells[cells.length - 1]);
    const a = Math.atan2(y1 - y0, x1 - x0);
    g.save();
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.strokeStyle = 'rgba(13,10,13,.75)';
    g.lineWidth = px * 3;
    g.stroke();
    g.setLineDash([s * 0.28, s * 0.16]);
    g.lineDashOffset = time ? -(time / 700 % 1) * s * 0.88 : 0;
    g.strokeStyle = '#ffe14a';
    g.lineWidth = px * 1.4;
    g.stroke();
    g.setLineDash([]);
    g.translate(x1, y1);
    g.rotate(a);
    g.fillStyle = '#ffe14a';
    g.beginPath();
    g.moveTo(s * 0.2, 0);
    g.lineTo(-s * 0.12, -s * 0.15);
    g.lineTo(-s * 0.12, s * 0.15);
    g.fill();
    g.restore();
  }
  /* Глаза в темноте: стрелка не видно, только взгляд. */
  function eyes(g, box, p, time) {
    const { s, px } = box;
    const [x, y] = center(box, p);
    const r = s * (0.7 + (time ? 0.08 * Math.sin(time / 150) : 0));
    const light = g.createRadialGradient(x, y, 0, x, y, r);
    light.addColorStop(0, 'rgba(255,205,60,.6)');
    light.addColorStop(1, 'rgba(255,205,60,0)');
    g.fillStyle = light;
    g.fillRect(x - r, y - r, r * 2, r * 2);
    g.fillStyle = 'rgba(8,5,12,.92)'; // клок темноты, из которого смотрят
    g.beginPath();
    g.ellipse(x, y, s * 0.46, s * 0.34, 0, 0, TAU);
    g.fill();
    for (const k of [-1, 1]) {
      const cx = x + k * s * 0.18;
      g.fillStyle = '#ffb52e';
      g.fillRect(cx - s * 0.12, y - s * 0.09, s * 0.24, s * 0.18);
      g.fillStyle = '#fff27a';
      g.fillRect(cx - s * 0.08, y - s * 0.06, s * 0.16, s * 0.12);
    }
  }

  /* Рисунок из строк с решётками, с тёмной обводкой; готовый оттиск хранится. */
  const stamps = new Map();
  function glyph(g, rows, x, y, size, color) {
    const u = Math.max(1, Math.round(size / rows.length));
    const key = rows.join() + u + color;
    let stamp = stamps.get(key);
    if (!stamp) {
      stamp = document.createElement('canvas');
      stamp.width = (rows[0].length + 2) * u;
      stamp.height = (rows.length + 2) * u;
      const q = stamp.getContext('2d');
      const put = (dx, dy) => rows.forEach((row, j) => [...row].forEach((ch, i) => { if (ch === '#') q.fillRect((i + 1) * u + dx, (j + 1) * u + dy, u, u); }));
      q.fillStyle = '#0d0a0d';
      for (const [dx, dy] of [[-u, 0], [u, 0], [0, -u], [0, u]]) put(dx, dy);
      q.fillStyle = color;
      put(0, 0);
      if (stamps.size > 200) stamps.clear(); // размер меняется, пока поле приближают пальцами
      stamps.set(key, stamp);
    }
    g.drawImage(stamp, Math.round(x) - u, Math.round(y) - u);
  }

  /* Рамка, значок приёма и счёт ходов — поверх фигур и темноты.
   * second(c) — клетку уже накрыл другой приём: знаки этого идут ниже. */
  function countdown(g, { s, ox, oy, px }, { attack, cells, in: left }, second) {
    const [, line, pattern, sign] = lookOf(attack);
    const w = pattern === 'ray' ? px * 0.7 : px * 1.5; // у прицела главное луч, рамки тонкие
    for (const c of cells) {
      const low = second && second(c) ? 0.52 : 0;
      const inset = low ? px * 3 : px;
      frame(g, ox + c.x * s + inset, oy + c.y * s + inset, s - inset * 2, w, line);
      glyph(g, GLYPHS[sign], ox + (c.x + 0.09) * s, oy + (c.y + 0.09 + low) * s, s * 0.3, line);
      label(g, String(left), ox + (c.x + 0.83) * s, oy + (c.y + 0.22 + low) * s, s * 0.34, line);
    }
  }
  /* Образец клетки для справки. */
  function sample(attack, size = 88) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d');
    const box = { s: size, ox: 0, oy: 0, px: size / 24 };
    const area = /^(chevrons|cable)$/.test(lookOf(attack)[2]) ? [{ x: 0, y: 0 }, { x: 1, y: 0 }] : [{ x: 0, y: 0 }];
    g.fillStyle = '#3a3238';
    g.fillRect(0, 0, size, size);
    telegraph(g, box, { attack, cells: [{ x: 0, y: 0 }], area }, 0);
    if (attack === 'aim') { sight(g, box, { x: -0.6, y: 0.28 }, [{ x: 0.25, y: 0.28 }], 0); }
    countdown(g, box, { attack, cells: [{ x: 0, y: 0 }], in: 1 });
    return canvas.toDataURL();
  }

  function frame(g, x, y, size, w, color) {
    g.fillStyle = color;
    g.fillRect(x, y, size, w);
    g.fillRect(x, y + size - w, size, w);
    g.fillRect(x, y, w, size);
    g.fillRect(x + size - w, y, w, size);
  }

  function fire(g, { s, ox, oy }, c, time) {
    const u = s / 16;
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    const tongue = (cx, base, h, w, phase) => {
      const k = time ? Math.round(Math.sin(time / 90 + phase + c.x * 2 + c.y * 5) * 1.5) : 0;
      const put = (color, dx, dy, ww, hh) => { g.fillStyle = color; g.fillRect(x + (cx + dx) * u, y + (base - dy) * u, ww * u, hh * u); };
      put('#d9481a', -w, h * 0.55 + k * 0.3, w * 2, h * 0.55 + k * 0.3);
      put('#f58a24', -w * 0.6, h * 0.8 + k * 0.6, w * 1.2, h * 0.75 + k * 0.6);
      put('#ffc94d', -w * 0.3, h + k, w * 0.6, h * 0.8 + k);
      put('#fff0a8', -w * 0.25, h * 0.35, w * 0.5, h * 0.35);
    };
    g.fillStyle = 'rgba(255,110,20,.25)';
    g.fillRect(x, y, s, s);
    tongue(4, 13, 7, 3, 0);
    tongue(11.5, 12, 8, 3, 2);
    tongue(8, 15, 11, 3.5, 4);
  }

  function infection(g, { s, ox, oy }, c, time) {
    const u = s / 16;
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    g.fillStyle = 'rgba(120,40,140,.5)';
    g.fillRect(x, y, s, s);
    for (let i = 0; i < 6; i++) {
      const bx = (c.x * 7 + i * 5) % 14 + 1;
      const by = (c.y * 11 + i * 7) % 14 + 1;
      const r = 1 + (i % 3) * 0.6 + (time ? 0.4 * Math.sin(time / 260 + i * 1.7) : 0);
      g.fillStyle = i % 2 ? '#9bdc4a' : '#c25ad0';
      g.fillRect(x + (bx - r) * u, y + (by - r) * u, r * 2 * u, r * 2 * u);
    }
  }

  /* Вязкая лужа: тягучие нити по всей клетке. */
  function goo(g, { s, ox, oy }, c, time) {
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    const u = s / 16;
    g.fillStyle = 'rgba(190,150,60,.45)';
    g.fillRect(x, y, s, s);
    g.fillStyle = '#d8b860';
    for (let i = 0; i < 5; i++) {
      const sway = time ? Math.round(Math.sin(time / 400 + i * 1.7) * 1) : 0;
      g.fillRect(x + (1 + i * 3) * u, y + (2 + (i * 5) % 7) * u, 2 * u, (6 + (i * 3) % 4 + sway) * u);
      g.fillRect(x + (i * 3) * u, y + (4 + (i * 5) % 9) * u, 4 * u, 2 * u);
    }
    g.fillStyle = '#fff0b8';
    g.fillRect(x + 5 * u, y + 5 * u, 2 * u, u);
    g.fillRect(x + 11 * u, y + 9 * u, 2 * u, u);
  }
  /* Едкая лужа: ядовито-зелёная, с пузырями. Скоро высохнет — бледнее. */
  function acid(g, { s, ox, oy, px }, c, time) {
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    g.save();
    if (c.left === 1) g.globalAlpha = 0.6;
    g.fillStyle = 'rgba(96,190,30,.55)';
    g.fillRect(x, y, s, s);
    frame(g, x, y, s, px, 'rgba(190,255,90,.55)');
    for (let i = 0; i < 6; i++) {
      const k = time ? (time / 900 + i * 0.37 + c.x * 0.21) % 1 : 0.5;
      g.strokeStyle = 'rgba(225,255,140,' + (1 - k) + ')';
      g.lineWidth = px;
      g.beginPath();
      g.arc(x + ((c.y * 7 + i * 5) % 13 + 1.5) / 16 * s, y + ((c.x * 11 + i * 7) % 13 + 1.5) / 16 * s, s * (0.03 + k * 0.08), 0, TAU);
      g.stroke();
    }
    g.restore();
  }
  /* Сияние под ногами: Алхимик выпил зелье. */
  function aura(g, { s, ox, oy }, e, rgb, time) {
    const x = ox + (e.x + (e.dx || 0) + 0.5) * s;
    const y = oy + (e.y + (e.dy || 0) + 0.55) * s;
    const r = s * (1.25 + (time ? 0.12 * Math.sin(time / 170) : 0));
    const light = g.createRadialGradient(x, y, 0, x, y, r);
    light.addColorStop(0, 'rgba(' + rgb + ',.75)');
    light.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = light;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  /* Пряха на потолке: от неё только нить сверху и пятно тени. */
  function thread(g, { s, ox, oy, px }, e, time) {
    const x = ox + (e.x + 0.5) * s;
    const y = oy + (e.y + 0.86) * s;
    const sway = time ? Math.sin(time / 500) * s * 0.05 : 0;
    g.save();
    g.fillStyle = 'rgba(0,0,0,.5)';
    g.beginPath();
    g.ellipse(x, y, s * 0.42, s * 0.14, 0, 0, TAU);
    g.fill();
    for (const [w, color] of [[px * 3, 'rgba(13,10,13,.7)'], [px * 1.2, '#f0ecff']]) {
      g.strokeStyle = color;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x, y - s * 3);
      g.quadraticCurveTo(x + sway, y - s * 1.4, x + sway, y);
      g.stroke();
    }
    g.restore();
  }
  /* Нить от Пряхи к месту плевка. */
  function strand(g, { s, ox, oy, px }, e, to) {
    g.save();
    g.strokeStyle = 'rgba(240,236,255,.75)';
    g.lineWidth = px * 1.5;
    g.setLineDash([px * 5, px * 3]);
    g.beginPath();
    g.moveTo(ox + (e.x + 0.5) * s, oy + (e.y + 0.5) * s);
    g.lineTo(ox + (to.x + 0.5) * s, oy + (to.y + 0.5) * s);
    g.stroke();
    g.restore();
  }
  /* Тело, которое поднимет второй близнец: рамка и сколько ходов осталось. */
  function rising(g, box, c, left, time) {
    const { s, ox, oy, px } = box;
    const color = left <= 1 ? '#ff6a4c' : '#ffc860';
    const lift = time ? Math.abs(Math.sin(time / 260)) * px * 2 : 0;
    frame(g, ox + c.x * s + px, oy + c.y * s + px, s - px * 2, px * 1.5, color);
    glyph(g, ['...#...', '..###..', '.#####.', '#######', '..###..', '..###..', '..###..'], ox + (c.x + 0.08) * s, oy + (c.y + 0.1) * s - lift, s * 0.32, color);
    label(g, String(left), ox + (c.x + 0.8) * s, oy + (c.y + 0.22) * s, s * 0.42, color);
  }
  /* Просит зелье: склянка над головой. */
  const plea = (g, { s, ox, oy }, e) => glyph(g, GLYPHS.flask, ox + (e.x + (e.dx || 0) + 0.68) * s, oy + (e.y + (e.dy || 0) - 0.14) * s, s * 0.34, '#ff9cb4');

  /* Раздутое тельце едкой личинки: img — уже окрашенный рисунок, b.puff — насколько надулось (0..1). */
  function swollen(g, { s, ox, oy, px }, b, img, time) {
    const x = ox + (b.x + (b.dx || 0) + 0.5) * s;
    const y = oy + (b.y + (b.dy || 0) + 0.62) * s;
    const puff = b.puff === undefined ? 1 : b.puff;
    const beat = time ? Math.sin(time / 110) : 0;
    const w = s * (0.72 + puff * 0.4 + beat * 0.05);
    const h = s * (0.72 + puff * 0.8 + beat * 0.08);
    g.save();
    const light = g.createRadialGradient(x, y, 0, x, y, s * 0.62);
    light.addColorStop(0, 'rgba(210,255,70,.75)');
    light.addColorStop(1, 'rgba(210,255,70,0)');
    g.fillStyle = light;
    g.fillRect(x - s * 0.62, y - s * 0.62, s * 1.24, s * 1.24);
    g.imageSmoothingEnabled = false;
    g.drawImage(img, Math.round(x - w / 2), Math.round(y - h * 0.66), Math.round(w), Math.round(h));
    g.fillStyle = '#f6ffc0'; // пузыри под кожей
    for (const [i, j] of [[-0.18, -0.02], [0.02, -0.12], [0.16, 0.02]]) g.fillRect(Math.round(x + i * w - px), Math.round(y + j * h - px + beat * px), px * 2, px * 2);
    g.restore();
  }

  /* Светящаяся личинка: круг, в котором героя видно стрелкам. */
  function glow(g, { s, ox, oy, px }, e, reach, time) {
    const x = ox + (e.x + (e.dx || 0) + 0.5) * s;
    const y = oy + (e.y + (e.dy || 0) + 0.7) * s;
    const r = s * (0.75 + (time ? 0.06 * Math.sin(time / 260 + e.x) : 0));
    const light = g.createRadialGradient(x, y, 0, x, y, r);
    light.addColorStop(0, 'rgba(130,240,220,.5)');
    light.addColorStop(1, 'rgba(130,240,220,0)');
    g.fillStyle = light;
    g.fillRect(x - r, y - r, r * 2, r * 2);
    if (!reach) return;
    g.strokeStyle = 'rgba(143,240,224,.55)';
    g.lineWidth = px;
    g.setLineDash([px * 4, px * 3]);
    g.strokeRect(ox + (e.x - reach) * s, oy + (e.y - reach) * s, (reach * 2 + 1) * s, (reach * 2 + 1) * s);
    g.setLineDash([]);
  }
  /* Кокон: сколько ходов до жука. Чем ближе, тем краснее, под конец дрожит рамка. */
  function ripening(g, { s, ox, oy, px }, e, left, time) {
    const soon = left <= 2;
    const color = soon ? '#ff6a4c' : left <= 4 ? '#ffb04a' : '#ffe27a';
    const shake = soon && time ? Math.sin(time / 45) * px : 0;
    frame(g, ox + e.x * s + px + shake, oy + e.y * s + px, s - px * 2, px * 1.5, color);
    label(g, String(left), ox + (e.x + 0.86) * s, oy + (e.y + 0.08) * s, s * 0.46, color);
  }

  function shield(g, { s, ox, oy, px }, e) {
    const [dx, dy] = SIDE[e.facing];
    const x = ox + (e.x + (e.dx || 0)) * s;
    const y = oy + (e.y + (e.dy || 0)) * s;
    const long = s * 0.86;
    const thick = s * 0.15;
    if (dx && dy) return slanted(g, { s, px }, x + s / 2 + dx * s * 0.33, y + s / 2 + dy * s * 0.33, Math.atan2(dy, dx), long * 0.9, thick, e.low);
    g.save();
    if (e.low) g.globalAlpha = 0.35; // щит опущен
    const cx = x + s / 2 + dx * (s / 2 - thick * 0.45);
    const cy = y + s / 2 + dy * (s / 2 - thick * 0.45);
    const w = dx ? thick : long;
    const h = dx ? long : thick;
    g.fillStyle = '#0d0a0d';
    g.fillRect(cx - w / 2 - px, cy - h / 2 - px, w + px * 2, h + px * 2);
    g.fillStyle = '#a9b9cc';
    g.fillRect(cx - w / 2, cy - h / 2, w, h);
    g.fillStyle = '#e8f0f8';
    g.fillRect(cx - w / 2, cy - h / 2, dx ? w / 3 : w, dx ? h : h / 3);
    g.fillStyle = '#e0b04c';
    const boss = thick * 1.15;
    g.fillRect(cx - boss / 2, cy - boss / 2, boss, boss);
    g.restore();
  }
  /* Щит, повёрнутый в угол клетки. */
  function slanted(g, { px }, cx, cy, angle, long, thick, low) {
    g.save();
    if (low) g.globalAlpha = 0.35;
    g.translate(cx, cy);
    g.rotate(angle);
    for (const [color, w, h, dx] of [['#0d0a0d', thick + px * 2, long + px * 2, 0], ['#a9b9cc', thick, long, 0], ['#e8f0f8', thick / 3, long, -thick / 3], ['#e0b04c', thick * 1.15, thick * 1.15, 0]]) {
      g.fillStyle = color;
      g.fillRect(dx - w / 2, -h / 2, w, h);
    }
    g.restore();
  }

  function health(g, { s, ox, oy, px }, e) {
    const w = Math.round(s * 0.8);
    const h = e.type === 'larva' ? Math.max(2, Math.round(px * 1.2)) : Math.max(3, px * 2); // у личинки тоньше: иначе закрывает её целиком
    const x = Math.round(ox + (e.x + (e.dx || 0)) * s + s * 0.1);
    const y = Math.round(oy + (e.y + (e.dy || 0) + (lowered(e) ? 0.8 : 1)) * s - h - px); // под щитом места нет
    g.fillStyle = '#0d0a0d';
    g.fillRect(x - px, y - px, w + px * 2, h + px * 2);
    g.fillStyle = '#4a1a1c';
    g.fillRect(x, y, w, h);
    g.fillStyle = '#e2523f';
    g.fillRect(x, y, Math.max(px, Math.round(w * e.hp / e.maxHp)), h);
  }

  /* Знак над головой: «z», «?», «!». */
  const CUP = ['..#..#...', '...#..#..', '.........', '#######..', '#######.#', '#######.#', '########.', '.#####...'];
  const cup = (g, { s, ox, oy }, e) => glyph(g, CUP, ox + (e.x + 0.62) * s, oy + (e.y - 0.12) * s, s * 0.42, '#8ff0b0'); // лежит: поднимет чай
  const badge = (g, { s, ox, oy }, e, text, color) =>
    label(g, text, ox + (e.x + (e.dx || 0) + 0.86) * s, oy + (e.y + (e.dy || 0) + 0.06) * s, s * 0.4, color);

  /* Открыт для удара: над головой прыгает стрелка вниз, под ногами светлая рамка. */
  const OPEN = ['.#####.', '.#####.', '.#####.', '#######', '.#####.', '..###..', '...#...'];
  function opening(g, { s, ox, oy, px }, e, time, left) { // left — сколько ещё ваших ходов открыт
    const x = ox + (e.x + (e.dx || 0)) * s;
    const y = oy + (e.y + (e.dy || 0)) * s;
    const jump = time ? Math.abs(Math.sin(time / 190)) * s * 0.1 : 0;
    frame(g, x + px, y + px, s - px * 2, px * 1.5, '#8ff08a');
    glyph(g, OPEN, x + s * 0.33, y - s * 0.34 - jump, s * 0.34, '#8ff08a');
    if (left) label(g, String(left), x + s * 0.86, y + s * 0.1, s * 0.4, '#8ff08a');
  }

  /* Клуб дыма. Фигуры сквозь него видны. */
  function smoke(g, { s, ox, oy }, c, time, thin) {
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    g.save();
    g.globalAlpha = thin ? 0.22 : 0.5;
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4 + c.x * 1.7 + c.y * 2.9;
      const drift = time ? Math.sin(time / 700 + a) * 0.07 : 0;
      const cx = x + (0.5 + Math.cos(a) * 0.3 + drift) * s;
      const cy = y + (0.5 + Math.sin(a * 1.3) * 0.28 - drift * 0.6) * s;
      const u = s / 8;
      g.fillStyle = i % 3 === 0 ? '#5d5964' : i % 3 === 1 ? '#8b8792' : '#aaa6b0';
      g.fillRect(cx - u * 2, cy - u, u * 4, u * 2);
      g.fillRect(cx - u, cy - u * 2, u * 2, u * 4);
      g.fillRect(cx - u * 1.5, cy - u * 1.5, u * 3, u * 3);
    }
    g.restore();
  }

  /* Метка вендетты: ромб слева над головой. */
  const mark = (g, { s, ox, oy }, e) => glyph(g, ['..#..', '.#.#.', '#.#.#', '.#.#.', '..#..'],
    ox + (e.x + (e.dx || 0) + 0.02) * s, oy + (e.y + (e.dy || 0) - 0.12) * s, s * 0.28, '#ffd27a');

  /* Особенности врага: значки столбиком у левого края клетки, над полоской здоровья. */
  const TRAITS = {
    armored: [['#.###.#', '#######', '#######', '.#####.', '.#####.', '..###..', '...#...'], '#c9d6e4'],
    nimble: [['....###', '..####.', '#######', '..####.', '#######', '.####..', '###....'], '#9fe07a'],
    swapper: [['.....#.', '#######', '.....#.', '.......', '.#.....', '#######', '.#.....'], '#8fd0ff'],
    steady: [['...#...', '..###..', '...#...', '#..#..#', '##.#.##', '.#####.', '...#...'], '#e0b04c'],
    fierce: [['#.....#', '##...##', '###.###', '.#####.', '.##.##.', '..###..', '...#...'], '#ff7a5c'],
    sticky: [['...#...', '..###..', '..###..', '.#####.', '#######', '#######', '.#####.'], '#d8b860'],
    acid: [['.#...#.', '...#...', '#.###.#', '..###..', '#.###.#', '...#...', '.#...#.'], '#b4f060'],
    glowing: [['...#...', '.#.#.#.', '..###..', '#######', '..###..', '.#.#.#.', '...#...'], '#8ff0e0'],
    keen: [GLYPHS.eye, '#ffe14a'],
    warden: [['..###..', '.#...#.', '#..#..#', '#.###.#', '#..#..#', '.#...#.', '..###..'], '#ffe27a'],
  };
  const lowered = (e) => e.type === 'shieldbearer' && [2, 5, 6].includes(e.facing); // щит снизу: полоска здоровья выше
  function traits(g, { s, ox, oy, px }, e, list) {
    const size = Math.max(7, Math.round(s * 0.24 / 7) * 7);
    const bottom = oy + (e.y + (e.dy || 0) + (lowered(e) ? 0.8 : 1)) * s - Math.max(3, px * 2) - px * 3;
    list.forEach((id, i) => {
      const [rows, color] = TRAITS[id] || TRAITS.warden;
      glyph(g, rows, ox + (e.x + (e.dx || 0)) * s + px, bottom - (i + 1) * (size + px * 2) + (e.type === 'larva' ? px * 2 : 0), size, color); // у личинки ниже: над ней бывает знак удара
    });
  }
  function traitIcon(id, size = 42) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const [rows, color] = TRAITS[id] || TRAITS.warden;
    glyph(canvas.getContext('2d'), rows, size / 14, size / 14, size * 0.86, color);
    return canvas.toDataURL();
  }

  /* Пометки черт: heard — врага слышно, но не видно; clue — находка «Следопыта». */
  const HEARD = ['..#..#.', '.#..#..', '.#.#..#', '.#.#..#', '.#.#..#', '.#..#..', '..#..#.'];
  const CLUE = { crack: ['...#...', '..##...', '...##..', '....#..', '...##..', '..##...', '...#...'], mimic: ['.......', '#######', '#.#.#.#', '.......', '#.#.#.#', '#######', '.......'] };
  function heard(g, { s, ox, oy }, p, time) {
    g.save();
    g.globalAlpha = 0.65 + 0.25 * Math.sin(time / 260);
    glyph(g, HEARD, ox + (p.x + 0.27) * s, oy + (p.y + 0.27) * s, s * 0.46, '#ff9c88');
    g.restore();
  }
  function clue(g, { s, ox, oy, px }, { what, x, y }) {
    const color = what === 'mimic' ? '#ff7a5c' : '#8fe6d8';
    frame(g, ox + x * s + px, oy + y * s + px, s - px * 2, px * 1.5, color);
    glyph(g, CLUE[what] || CLUE.crack, ox + (x + 0.27) * s, oy + (y + 0.27) * s, s * 0.46, color);
  }

  /* Сбит с толку: звёздочки кружат над головой. */
  function stars(g, { s, ox, oy, px }, e, time) {
    const x = ox + (e.x + (e.dx || 0) + 0.5) * s;
    const y = oy + (e.y + (e.dy || 0) + 0.02) * s;
    const u = px * 1.1;
    for (let i = 0; i < 3; i++) {
      const a = time / 260 + i * TAU / 3;
      const cx = Math.round(x + Math.cos(a) * s * 0.3);
      const cy = Math.round(y + Math.sin(a) * s * 0.1);
      for (const [r, color] of [[u + px, '#0d0a0d'], [u, '#ffe27a']]) {
        g.fillStyle = color;
        g.fillRect(cx - r * 1.5, cy - r * 0.5, r * 3, r);
        g.fillRect(cx - r * 0.5, cy - r * 1.5, r, r * 3);
      }
    }
  }

  function label(g, text, x, y, size, color) {
    g.font = '700 ' + Math.round(size) + 'px Consolas, "Courier New", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, size * 0.24);
    g.strokeStyle = '#0d0a0d';
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  }

  /* Клетка, на которой держат палец: рамка заполняется по кругу. */
  function hold(g, { s, ox, oy, px }, c, part, color = '#ffd27a') {
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    g.fillStyle = 'rgba(255,190,90,' + 0.32 * part + ')';
    g.fillRect(x, y, s, s);
    g.strokeStyle = color;
    g.lineWidth = px * 2.5;
    g.beginPath();
    g.arc(x + s / 2, y + s / 2, s * 0.62, -TAU / 4, -TAU / 4 + TAU * part);
    g.stroke();
  }
  function choice(g, { s, ox, oy, px }, c, time, rgb = '240,160,75') {
    const x = ox + c.x * s;
    const y = oy + c.y * s;
    g.fillStyle = 'rgba(' + rgb + ',' + (0.2 + 0.1 * Math.sin(time / 200)) + ')';
    g.fillRect(x, y, s, s);
    frame(g, x + px, y + px, s - px * 2, px * 1.5, 'rgb(' + rgb + ')');
  }

  /* Враг, до которого достаёт выстрел или копьё: уголки прицела. */
  function aim(g, { s, ox, oy, px }, e, hard) { // hard — выстрел с помехой: рамка красная и стрелка вниз
    const x = Math.round(ox + (e.x + (e.dx || 0)) * s);
    const y = Math.round(oy + (e.y + (e.dy || 0)) * s);
    const len = Math.round(s * 0.22);
    for (const [w, color] of [[px * 2, '#0d0a0d'], [px, hard ? '#ff7a5c' : '#ffd27a']]) {
      g.fillStyle = color;
      for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        g.fillRect(cx ? x + s - len : x, cy ? y + s - w : y, len, w);
        g.fillRect(cx ? x + s - w : x, cy ? y + s - len : y, w, len);
      }
    }
  }

  /* «Размах» через шаг: пунктир от клетки, куда встанет герой, к цели. */
  function lead(g, { s, ox, oy, px }, from, to) {
    const n = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const [dx, dy] = [(to.x - from.x) / n, (to.y - from.y) / n];
    g.save();
    g.lineCap = 'butt';
    g.setLineDash([s * 0.14, s * 0.1]);
    for (const [w, color] of [[px * 4, '#0d0a0d'], [px * 2, '#ffd27a']]) {
      g.lineWidth = w;
      g.strokeStyle = color;
      g.beginPath();
      g.moveTo(ox + (from.x + 0.5 + dx * 0.2) * s, oy + (from.y + 0.5 + dy * 0.2) * s);
      g.lineTo(ox + (to.x + 0.5 - dx * 0.3) * s, oy + (to.y + 0.5 - dy * 0.3) * s);
      g.stroke();
    }
    g.restore();
  }

  const HARD = ['..###..', '..###..', '..###..', '#######', '.#####.', '..###..', '...#...'];
  const hinder = (g, { s, ox, oy }, e) => glyph(g, HARD, ox + (e.x + (e.dx || 0) + 0.7) * s, oy + (e.y + (e.dy || 0) + 0.5) * s, s * 0.26, '#ff7a5c');

  /* Враг виден герою, но не помещается на экран: стрелка у края. */
  function pointerAt({ s, ox, oy }, e, width, height) {
    const x = ox + (e.x + 0.5) * s;
    const y = oy + (e.y + 0.5) * s;
    if (x > 0 && y > 0 && x < width && y < height) return null;
    const r = s * 0.24;
    return { x, y, r, px: Math.min(width - r * 1.6, Math.max(r * 1.6, x)), py: Math.min(height - r * 1.6, Math.max(r * 1.6, y)) };
  }
  const arrows = []; // стрелки последнего кадра: { x, y, r }, игра очищает перед рисованием
  function pointer(g, box, e, width, height, color = '#ff5a3c') {
    const at = pointerAt(box, e, width, height);
    if (!at) return;
    arrows.push({ x: at.px, y: at.py, r: at.r });
    const { x, y, r, px, py } = at;
    g.save();
    g.translate(px, py);
    g.rotate(Math.atan2(y - py, x - px));
    g.beginPath();
    g.moveTo(r * 1.2, 0);
    g.lineTo(-r * 0.8, -r);
    g.lineTo(-r * 0.8, r);
    g.closePath();
    g.lineWidth = r * 0.45;
    g.strokeStyle = '#0d0a0d';
    g.stroke();
    g.fillStyle = color;
    g.fill();
    g.restore();
  }

  /* Стрелка на кучку врагов: внутри сколько их. at — { px, py, r } у края экрана, to — куда смотрит. */
  function crowd(g, box, at, to, n, color) {
    const angle = Math.atan2(box.oy + (to.y + 0.5) * box.s - at.py, box.ox + (to.x + 0.5) * box.s - at.px);
    const r = at.r * 1.15;
    arrows.push({ x: at.px, y: at.py, r });
    g.save();
    g.translate(at.px, at.py);
    g.rotate(angle);
    g.beginPath();
    g.moveTo(r * 1.35, 0);
    g.lineTo(-r * 0.8, -r);
    g.lineTo(-r * 0.8, r);
    g.closePath();
    g.lineJoin = 'round';
    g.lineWidth = r * 0.45;
    g.strokeStyle = '#0d0a0d';
    g.stroke();
    g.fillStyle = color;
    g.fill();
    g.restore();
    if (n > 1) label(g, String(n), at.px - Math.cos(angle) * r * 1.9, at.py - Math.sin(angle) * r * 1.9, box.s * 0.36, color);
  }

  /* Котелок: сколько ещё ударов выдержит — точки сверху; варка — полоска, part от 0 до 1. */
  function pot(g, { s, ox, oy, px }, p, max, part) {
    const x = ox + p.x * s;
    const y = oy + p.y * s;
    const d = Math.round(s * 0.17);
    for (let i = 0; i < max; i++) {
      const left = Math.round(x + s / 2 + (i - max / 2) * d * 1.5 + d * 0.25);
      g.fillStyle = '#0d0a0d';
      g.fillRect(left - px, Math.round(y - s * 0.3) - px, d + px * 2, d + px * 2);
      g.fillStyle = i < p.lives ? '#8ff0b0' : '#5a2a22';
      g.fillRect(left, Math.round(y - s * 0.3), d, d);
    }
    if (part === null) return;
    const h = Math.max(3, px * 2);
    g.fillStyle = '#0d0a0d';
    g.fillRect(x + s * 0.08, y + s - h - px * 2, s * 0.84, h + px * 2);
    g.fillStyle = part >= 1 ? '#fff0a8' : '#5fdc92';
    g.fillRect(x + s * 0.1, y + s - h - px, s * 0.8 * Math.max(0.04, part), h);
  }
  /* Пост союзника: флажок на клетке. */
  function flag(g, { s, ox, oy, px }, c, color) {
    const x = ox + (c.x + 0.42) * s;
    const y = oy + (c.y + 0.2) * s;
    g.fillStyle = '#0d0a0d';
    g.fillRect(x - px, y - px, px * 3, s * 0.66);
    g.fillRect(x, y - px, s * 0.34, s * 0.26);
    g.fillStyle = '#c9b79c';
    g.fillRect(x, y, px, s * 0.6);
    g.fillStyle = color;
    g.fillRect(x + px, y, s * 0.28, s * 0.18);
  }

  // ---------- короткие эффекты: { life, draw(g, box, t) }, t от 0 до 1 ----------

  const center = (box, p) => [box.ox + (p.x + 0.5) * box.s, box.oy + (p.y + 0.5) * box.s];

  /* rest — сколько мс можно не перерисовывать поле, если на нём только такие показы: см. frame в game.js. */
  const RISE = (t) => 0.35 + 0.75 * Math.sqrt(t);
  const text = (p, value, color, size = 0.46, up = 0) => ({ // up — на сколько клеток выше обычного
    life: 950, rest: 15,
    draw(g, box, t) {
      const [x, y] = center(box, p);
      g.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
      label(g, value, x, y - box.s * (RISE(t) + up), box.s * size, color);
    },
  });
  /* Реплика над головой. Говорящий за краем экрана — плашка прижата к краю. */
  const speech = (p, words, color, head = 0, life = 2400, place = null) => ({ // place(w, h, x, y) — куда встать, если на своём месте занято
    life, rest: 32,
    draw(g, box, t) {
      const [cx, cy] = [box.ox + (p.x + (p.dx || 0) + 0.5) * box.s, box.oy + (p.y + (p.dy || 0)) * box.s];
      const size = Math.max(12, Math.round(box.s * 0.36));
      g.globalAlpha = t < 0.06 ? t / 0.06 : t > 0.88 ? (1 - t) / 0.12 : 1;
      g.font = '600 ' + size + 'px "Segoe UI", Roboto, system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const most = Math.min(g.canvas.width * 0.7, size * 13);
      const lines = [''];
      for (const word of words.split(' ')) {
        const last = lines[lines.length - 1];
        if (last && g.measureText(last + ' ' + word).width > most) lines.push(word);
        else lines[lines.length - 1] = last ? last + ' ' + word : word;
      }
      const w = Math.max(...lines.map((q) => g.measureText(q).width)) + size * 1.1;
      const h = lines.length * size * 1.2 + size * 0.6;
      const edge = size * 0.4;
      const own = { x: Math.min(g.canvas.width - w - edge, Math.max(edge, cx - w / 2)), y: Math.min(g.canvas.height - h - size, Math.max(edge + head, cy - h - box.s * 0.42)) };
      const { x, y } = place ? place(w, h, own.x, own.y) : own;
      this.spot = { x, y, w, h };
      g.fillStyle = '#0d0a0d';
      g.fillRect(x - box.px * 2, y - box.px * 2, w + box.px * 4, h + box.px * 4);
      g.fillStyle = '#f4ead8';
      g.fillRect(x, y, w, h);
      g.fillStyle = color;
      g.fillRect(x, y, w, box.px * 2);
      if (cx > x && cx < x + w && cy > y + h) {
        g.fillStyle = '#f4ead8';
        g.beginPath();
        g.moveTo(cx - size * 0.35, y + h - 1);
        g.lineTo(cx + size * 0.35, y + h - 1);
        g.lineTo(cx, y + h + size * 0.55);
        g.fill();
      }
      g.fillStyle = '#241a1c';
      lines.forEach((q, i) => g.fillText(q, x + w / 2, y + size * 0.3 + (i + 0.55) * size * 1.2));
    },
  });
  const ring = (p, radius, color, life = 650) => ({
    life,
    draw(g, box, t) {
      const [x, y] = center(box, p);
      g.globalAlpha = (1 - t) * 0.5;
      g.strokeStyle = color;
      g.lineWidth = box.px * 1.5;
      g.beginPath();
      g.arc(x, y, Math.max(1, radius * box.s * Math.sqrt(t)), 0, TAU);
      g.stroke();
    },
  });
  const burst = (p, colors, count = 14, reach = 0.9, life = 480) => {
    const bits = Array.from({ length: count }, (_, i) => {
      const a = i / count * TAU + Math.random() * 0.5;
      const v = reach * (0.4 + Math.random() * 0.6);
      return [Math.cos(a) * v, Math.sin(a) * v - 0.25, 1 + Math.random() * 1.6, colors[i % colors.length]];
    });
    return {
      life,
      draw(g, box, t) {
        const [x, y] = center(box, p);
        g.globalAlpha = 1 - t * t;
        for (const [dx, dy, r, color] of bits) {
          const k = Math.sqrt(t);
          const size = box.px * r * 1.4;
          g.fillStyle = color;
          g.fillRect(x + dx * k * box.s - size / 2, y + (dy * k + t * t * 0.5) * box.s - size / 2, size, size);
        }
      },
    };
  };
  const slash = (from, to, color = '#ffffff') => ({
    life: 200,
    draw(g, box, t) {
      const [x, y] = center(box, to);
      const a = Math.atan2(to.y - from.y, to.x - from.x);
      g.globalAlpha = 1 - t;
      g.strokeStyle = color;
      g.lineWidth = box.px * 3 * (1 - t * 0.6);
      g.beginPath();
      g.arc(x - Math.cos(a) * box.s * 0.5, y - Math.sin(a) * box.s * 0.5, box.s * 0.62, a - 1.1 + t * 0.9, a - 0.3 + t * 1.4);
      g.stroke();
    },
  });
  /* Монеты взлетают с места находки к герою. */
  const coins = (from, to, count, life = 520) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const [x1, y1] = center(box, to);
      const n = Math.min(8, 2 + Math.floor(count / 4));
      for (let i = 0; i < n; i++) {
        const k = Math.min(1, Math.max(0, t * 1.5 - i / n * 0.5));
        if (k >= 1) continue;
        const size = box.px * 2.6;
        const x = x0 + (x1 - x0) * k * k + Math.sin(i * 2.4) * box.s * 0.3 * (1 - k);
        const y = y0 + (y1 - y0) * k * k - Math.sin(k * Math.PI) * box.s * 0.55;
        g.fillStyle = '#5c3a10';
        g.fillRect(x - size / 2 - 1, y - size / 2 - 1, size + 2, size + 2);
        g.fillStyle = i % 2 ? '#f0cd6a' : '#ffe49a';
        g.fillRect(x - size / 2, y - size / 2, size, size);
      }
    },
  });
  const arrow = (from, to, life) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const [x1, y1] = center(box, to);
      const len = box.s * 0.5;
      g.translate(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      g.rotate(Math.atan2(y1 - y0, x1 - x0));
      g.fillStyle = '#0d0a0d';
      g.fillRect(-len - box.px, -box.px * 1.6, len + box.px * 2, box.px * 3.2);
      g.fillStyle = '#d9b27a';
      g.fillRect(-len, -box.px * 0.6, len, box.px * 1.2);
      g.fillStyle = '#f2f4f6';
      g.fillRect(-box.px * 2, -box.px * 1.2, box.px * 3, box.px * 2.4);
      g.fillStyle = '#c8434f';
      g.fillRect(-len, -box.px * 1.4, box.px * 2, box.px * 2.8);
    },
  });
  const bolt = (p, color = '#d9d0ff') => {
    const zig = Array.from({ length: 7 }, () => Math.random() - 0.5);
    return {
      life: 380,
      draw(g, box, t) {
        const [x, y] = center(box, p);
        g.globalAlpha = Math.floor(t * 8) % 2 ? 0.35 : 1 - t * 0.5;
        g.lineJoin = 'miter';
        for (const [w, c] of [[box.px * 4, '#7a5cff'], [box.px * 1.6, color]]) {
          g.strokeStyle = c;
          g.lineWidth = w;
          g.beginPath();
          zig.forEach((z, i) => g.lineTo(x + (i === 6 ? 0 : z * box.s * 0.55), y - box.s * 2.2 * (1 - i / 6) + box.s * 0.2));
          g.stroke();
        }
      },
    };
  };
  /* Язык мимика: вылетает до конца линии и втягивается обратно. */
  const tongue = (from, to, life = 420) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const [x1, y1] = center(box, to);
      const k = Math.min(1, t * 4, (1 - t) * 2.5);
      const x = x0 + (x1 - x0) * k;
      const y = y0 + (y1 - y0) * k;
      g.lineCap = 'round';
      for (const [w, color] of [[0.24, '#0d0a0d'], [0.17, '#b83a5a'], [0.07, '#ff9ab8']]) {
        g.strokeStyle = color;
        g.lineWidth = box.s * w;
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x, y);
        g.stroke();
      }
      g.fillStyle = '#d8577a';
      g.beginPath();
      g.arc(x, y, box.s * 0.15, 0, TAU);
      g.fill();
    },
  });

  const chain = (from, to, life = 420) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const [x1, y1] = center(box, to);
      const k = Math.min(1, t * 3);
      const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / (box.s * 0.2)));
      g.globalAlpha = t > 0.75 ? (1 - t) * 4 : 1;
      for (let i = 0; i <= n * k; i++) {
        const size = box.px * (i % 2 ? 2 : 3);
        g.fillStyle = i % 2 ? '#6f6a72' : '#c9c4c9';
        g.fillRect(x0 + (x1 - x0) * i / n - size / 2, y0 + (y1 - y0) * i / n - size / 2, size, size);
      }
    },
  });
  /* Крюк на канате: вылетает до to, цепляется и подтягивает хозяина. by — сам Крючник, канат держится за него в полёте. */
  const hook = (by, to, life = 420) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, { x: by.x + (by.dx || 0), y: by.y + (by.dy || 0) });
      const [x1, y1] = center(box, to);
      const k = Math.min(1, t * 3);
      const x = x0 + (x1 - x0) * k;
      const y = y0 + (y1 - y0) * k;
      g.globalAlpha = t > 0.85 ? (1 - t) / 0.15 : 1;
      for (const [w, color, dash] of [[box.px * 4, '#0d0a0d', []], [box.px * 2.2, '#b9a27c', []], [box.px * 2.2, '#7d6a4c', [box.px * 2, box.px * 3]]]) {
        g.strokeStyle = color;
        g.lineWidth = w;
        g.setLineDash(dash);
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x, y);
        g.stroke();
      }
      g.setLineDash([]);
      g.translate(x, y);
      g.rotate(Math.atan2(y1 - y0, x1 - x0));
      for (const [w, color] of [[box.px * 5, '#0d0a0d'], [box.px * 2.6, '#e3ebf2']]) {
        g.strokeStyle = color;
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(-box.s * 0.2, 0);
        g.lineTo(box.s * 0.1, 0);
        g.moveTo(-box.s * 0.1, -box.s * 0.24);
        g.quadraticCurveTo(box.s * 0.28, -box.s * 0.2, box.s * 0.1, 0);
        g.quadraticCurveTo(box.s * 0.28, box.s * 0.2, -box.s * 0.1, box.s * 0.24);
        g.stroke();
      }
    },
  });
  /* Взрыв по клеткам: тонкая заливка и яркие рамки, фигуры под ним видны. */
  const blast = (cells, color, life = 420) => ({
    life,
    draw(g, box, t) {
      for (const c of cells) {
        const x = box.ox + c.x * box.s;
        const y = box.oy + c.y * box.s;
        g.globalAlpha = (1 - t) * 0.26;
        g.fillStyle = color;
        g.fillRect(x, y, box.s, box.s);
        g.globalAlpha = 1 - t;
        frame(g, x, y, box.s, box.px * 2, color);
      }
    },
  });
  /* Летит по дуге: жаровня, плевок, щит. back — возвращается в руку. */
  const lob = (from, to, colors, { life = 220, size = 0.3, high = 0.9, back = false } = {}) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const [x1, y1] = center(box, to);
      const k = back ? 1 - Math.abs(1 - t * 2) : t;
      const r = box.s * size / 2;
      g.translate(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k - Math.sin(k * Math.PI) * box.s * high);
      g.rotate(t * 9);
      g.fillStyle = '#0d0a0d';
      g.fillRect(-r - box.px, -r - box.px, (r + box.px) * 2, (r + box.px) * 2);
      g.fillStyle = colors[0];
      g.fillRect(-r, -r, r * 2, r * 2);
      g.fillStyle = colors[1];
      g.fillRect(-r * 0.45, -r * 0.45, r * 0.9, r * 0.9);
    },
  });
  /* Ножи веером: по одному в каждую клетку. */
  const knives = (from, cells, life = 170) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const len = box.s * 0.34;
      for (const c of cells) {
        const [x1, y1] = center(box, c);
        g.save();
        g.translate(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
        g.rotate(Math.atan2(y1 - y0, x1 - x0));
        g.fillStyle = '#0d0a0d';
        g.fillRect(-len - box.px, -box.px * 2, len + box.px * 2, box.px * 4);
        g.fillStyle = '#e8eef4';
        g.fillRect(-len * 0.6, -box.px, len * 0.6, box.px * 2);
        g.fillStyle = '#8a5a30';
        g.fillRect(-len, -box.px, len * 0.4, box.px * 2);
        g.restore();
      }
    },
  });
  /* Круговой удар цепью. */
  const whirl = (p, radius, life = 260) => ({
    life,
    draw(g, box, t) {
      const [x, y] = center(box, p);
      g.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
      for (let i = 0; i < 16; i++) {
        const a = t * TAU * 1.15 - i * 0.16;
        const size = box.px * (i % 2 ? 2.4 : 3.6) * (1 - i / 22);
        g.fillStyle = i % 2 ? '#8f8a92' : '#e0dbe0';
        g.fillRect(x + Math.cos(a) * radius * box.s - size / 2, y + Math.sin(a) * radius * box.s - size / 2, size, size);
      }
    },
  });
  /* Колонна валится от основания к дальней клетке. */
  const pillar = (from, to, life = 200) => ({
    life,
    draw(g, box, t) {
      const [x, y] = center(box, from);
      const [x1, y1] = center(box, to);
      const end = Math.atan2(y1 - y, x1 - x);
      const up = -TAU / 4;
      const turn = Math.atan2(Math.sin(end - up), Math.cos(end - up));
      const len = (Math.hypot(x1 - x, y1 - y) + box.s * 0.3) * (0.45 + 0.55 * t);
      const w = box.s * 0.36;
      g.translate(x, y);
      g.rotate(up + turn * t * t);
      for (const [color, a, b] of [['#0d0a0d', w + box.px * 2, box.px], ['#847c79', w, 0], ['#aaa29d', w * 0.3, 0]]) {
        g.fillStyle = color;
        g.fillRect(-b, -a / 2, len + b * 2, a);
      }
      g.fillStyle = '#9d9591';
      g.fillRect(len - w * 0.35, -w * 0.65, w * 0.45, w * 1.3);
    },
  });
  /* След рывка. */
  const trail = (from, to, color, life = 260) => ({
    life,
    draw(g, box, t) {
      const [x0, y0] = center(box, from);
      const [x1, y1] = center(box, to);
      g.globalAlpha = (1 - t) * 0.6;
      g.strokeStyle = color;
      g.lineWidth = box.px * 2;
      const n = Math.hypot(x1 - x0, y1 - y0) || 1;
      const [nx, ny] = [(y1 - y0) / n * box.s * 0.24, (x0 - x1) / n * box.s * 0.24];
      g.beginPath();
      for (const k of [-1, 0, 1]) { g.moveTo(x0 + (x1 - x0) * t * 0.8 + nx * k, y0 + (y1 - y0) * t * 0.8 + ny * k); g.lineTo(x1 + nx * k, y1 + ny * k); }
      g.stroke();
    },
  });
  const flash = (cells, color, life = 320) => ({
    life,
    draw(g, box, t) {
      g.globalAlpha = (1 - t) * 0.75;
      g.fillStyle = color;
      for (const c of cells) g.fillRect(box.ox + c.x * box.s, box.oy + c.y * box.s, box.s, box.s);
    },
  });

  root.Fx = {
    TELEGRAPH, GLYPHS, PATTERN,
    acid, aura, thread, strand, rising, plea,
    telegraph, countdown, sight, arc, eyes, sample, fire, infection, goo, glow, swollen, ripening, smoke, shield, health, badge, cup, opening, mark, traits, traitIcon, stars, heard, clue, hold, choice, aim, lead, hinder, pointer, pointerAt,
    crowd, arrows, pot, flag, speech, text, rise: RISE, ring, burst, slash, coins, arrow, bolt, chain, tongue, hook, blast, lob, knives, whirl, pillar, trail, flash,
  };
})(window);
