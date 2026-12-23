/* Показ эффектов луга, обрывов и низины (src/zone-fx.js): что рисовать, куда унесёт, кнопки, подсказки и события. Глобал: ZoneView.
 * Подключать после fx.js, до game.js. Правил здесь нет: что можно и чем кончится, говорит Combat.zoneOptions.
 *
 * create(d) → для game.js; d — его функции и геттеры (show, run, busy, aiming, game).
 *   shows              показ событий: вливается в SHOW
 *   refresh()          после каждого хода: возможности, отметки, пузыри, строка фазы
 *   beings(), flats()  предметы для scene; solid(x, y) — на клетке стоит предмет зоны
 *   paintGround / paintOver(g, box)   отметки и пути
 *   tap(c)             касание клетки: true — разобрались (первое касание предмета — подсказка)
 *   self()             касание себя: true — сделали то, что здесь уместно
 *   buttons()          [[имя, пояснение, действие, рисунок]] для ряда над полем
 *   risk(c)            почему путь сюда опасен, или ''; avoid(c) — сам путь эту клетку обходит
 *   pushes()           пузыри, которые можно толкнуть; aimed(c) — выбрана клетка полёта; shot(c) — по предмету достаёт стрела
 *   В прочих локациях за всё это отвечает src/biome-view.js по их описанию.
 *   teach(what)        true — об этом ещё не говорили (и больше не скажет); trail(g, box, path, rgb, time) — след будущего пути
 *   told               о каких предметах уже сказано: хранится в сохранении */
(function (root) {
  'use strict';

  const { Biomes, Combat, Texts, Fx, Rules, MapGen, BiomeView } = root;
  const F = Rules.CAMP.fx;
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const WAYS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const T = () => Texts.CAMP.zone;

  function create(d) {
    const told = new Set();
    let opts = [];
    let marks = [];
    let balls = new Map();  // летящие пузыри: номер → { x, y, load, dx, dy — сдвиг показа }
    const plates = new Map(); // качнувшиеся плиты: клетка → { side, t }
    const camp = () => d.show.camp;
    const fx = () => camp() && camp().fx;
    const key = (p) => p.x + ',' + p.y;
    const at = (c, kind) => marks.find((m) => same(m, c) && (!kind || m.kind === kind));
    const percent = (p) => Math.round(p * 100);

    // ---------- предметы ----------

    /* За кадр список нужен раз шесть: собираем однажды и забываем, как только кадр (или шаг показа) отработал. */
    let ready = null;
    const props = () => {
      if (!fx()) return [];
      if (!ready) {
        ready = Biomes.fx.props(d.show);
        queueMicrotask(() => { ready = null; });
      }
      return ready;
    };
    const kindOf = (p) => (p.name === 'cap_flat' ? 'cap_flat' : p.id);
    const covers = (p, c) => (p.id === 'plate' ? Math.max(Math.abs(p.x - c.x), Math.abs(p.y - c.y)) <= 1 : same(p, c));
    const ORDER = ['toad', 'vane', 'bubble', 'sack', 'cap', 'mound', 'plate'];
    const propAt = (c) => props().filter((p) => covers(p, c)).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id))[0];
    const standing = (p) => p.tall && !p.high && p.fly === undefined;
    const beings = () => [...props().filter(standing).map((p) => ({ x: p.x, y: p.y, name: p.name, type: p.name, always: true })),
      ...[...balls.values()].filter((b) => b.load === null && d.sees(b)).map((b) => ({ x: b.x, y: b.y, dx: b.dx, dy: b.dy, lift: 0.08, name: 'bubble', type: 'bubble' }))];
    const flats = () => props().filter((p) => /^(mound|cap)$/.test(p.id)).map(({ x, y, name }) => ({ x, y, name }));
    const solid = (x, y) => props().some((p) => standing(p) && p.x === x && p.y === y);

    /* Топь луга: в правилах это та же пропасть, а с виду — вода. */
    let pools = [null, []];
    function bogs() {
      const { map } = d.show;
      if (!fx() || !fx().meadow || land.on()) return [];
      if (pools[0] !== map.tiles) {
        const cells = [];
        map.tiles.forEach((t, c) => { if (t === MapGen.CHASM && !(map.gap && map.gap.y * map.w + map.gap.x === c)) cells.push({ x: c % map.w, y: Math.floor(c / map.w) }); });
        pools = [map.tiles, cells];
      }
      return pools[1];
    }

    // ---------- строка фазы ----------

    const pic = document.createElement('i');
    const head = document.createElement('b');
    const note = document.createElement('small');
    const bar = Object.assign(document.createElement('div'), { id: 'zonebar', hidden: true });
    bar.setAttribute('role', 'status');
    bar.append(pic, head, note);
    let sign = '';
    function phase() {
      const away = land.on();
      const s = camp() && !d.show.over ? (away ? land.status() : Biomes.fx.status(d.show)) : null;
      const line = s && (away ? s : words(s));
      const now = JSON.stringify(line || null);
      if (now === sign) return;
      sign = now;
      bar.hidden = !line;
      if (!line) return;
      bar.className = line.tone || '';
      head.textContent = line.head;
      note.textContent = line.note || '';
      if (away) { // icon — рисунок или 'arrow'; turn — куда повернуть стрелку, 0 — на север
        const arrow = s.icon === 'arrow';
        pic.className = '';
        pic.style.transform = arrow ? 'rotate(' + ((s.turn || 0) * 90 - 90) + 'deg)' : '';
        pic.style.backgroundImage = s.icon && !arrow ? 'url(' + d.drawn(s.icon) + ')' : '';
        pic.replaceChildren(...(arrow ? [d.arrow()] : []));
        return;
      }
      pic.className = s.kind === 'wind' ? 'arrow' : 'toad';
      pic.style.transform = s.kind === 'wind' ? 'rotate(' + (s.d * 90 - 90) + 'deg)' : ''; // значок смотрит вправо
      pic.style.backgroundImage = s.kind === 'wind' ? '' : 'url(' + d.drawn(s.kind === 'hush' ? 'toad_awake' : 'toad') + ')';
      pic.replaceChildren(...(s.kind === 'wind' ? [d.arrow()] : []));
    }
    function words(s) {
      const t = T();
      const { hero } = d.show;
      if (s.kind === 'wind') {
        const cliff = at(hero, 'gust');
        const box = at(hero, 'crate');
        const lift = at(hero, 'shake');
        return { head: t.wind + ' ' + (s.left === 1 ? t.now : t.after(s.left)), tone: cliff || box || lift ? 'alarm' : s.left <= F.vane.lock ? 'warn' : '',
          note: lift && !(cliff && s.left === 1) ? (lift.over ? t.flung : t.thrown)(percent(lift.chance)) : cliff ? t.brink(percent(cliff.chance)) : s.stuck ? t.stuck : t.turn };
      }
      const by = at(hero, 'hush');
      const p = by && percent(by.chance);
      if (s.kind === 'sing') return { head: t.sing + ' ' + t.left(s.left), tone: s.left === 1 ? 'warn' : '', note: t.soon };
      return { head: t.hush + ' ' + t.left(s.left), tone: by ? 'alarm' : 'warn', note: !by ? t.calm : hero.kind === 'bow' ? t.sneak(p) : t.near(p) };
    }

    // ---------- после хода ----------

    function refresh() {
      if (land.on()) { opts = []; marks = []; balls = new Map(); land.refresh(); return phase(); }
      opts = Combat.zoneOptions(d.run);
      marks = Combat.zoneMarks(d.run);
      const f = fx() && fx().meadow;
      balls = new Map((f ? f.fly : []).map((b) => [b.id, { x: b.x, y: b.y, load: b.load }]));
      plates.clear();
      return phase();
    }

    // ---------- касания ----------

    const RISKY = { hush: 1, gust: 1, crate: 1, shake: 1 };
    /* Чем опасна клетка c на ближайший ход. */
    function risk(c) {
      if (!fx()) return '';
      const p = propAt(c);
      if (p && p.id === 'cap') { const o = opts.find((q) => q.what === 'cap' && same(q, c)); return p.name === 'cap' ? T().about.cap + '. ' + (o ? T().again : '') : ''; }
      const m = marks.find((q) => same(q, c) && q.in <= 1 && RISKY[q.kind]);
      return m ? T().risk[m.kind] : at(d.show.hero, 'hush') && at(d.show.hero, 'hush').in <= 1 ? T().risk.hush : '';
    }
    /* Путь сам туда не ведёт: опасно или подбросит. */
    const avoid = (c) => !!fx() && (marks.some((q) => same(q, c) && q.in <= 1 && q.kind !== 'hush' && RISKY[q.kind]) || fx().lowland !== undefined && fx().lowland.caps.some((q) => same(q, c) && d.show.turn >= q.up));
    const actionOf = ({ type, x, y, d: way }) => ({ type, x, y, ...(way === undefined ? {} : { d: way }) });
    const go = (o) => d.perform(actionOf(o));
    function tap(c) {
      const p = fx() && d.known(c) && propAt(c);
      if (!p && bogs().some((q) => same(q, c)) && d.known(c)) { d.hint(T().bog); return true; }
      if (!p || d.foeAt(c)) return false;
      const kind = kindOf(p);
      const first = !told.has(kind);
      if (kind === 'bubble' && (d.near(c) || d.show.hero.kind !== 'bow')) { // рядом — сразу толкаем, издали — подходим; слова не вместо дела, а поверх него
        told.add(kind);
        const words = () => { if (first) d.hint(T().about.bubble, 5000); };
        if (!d.near(c)) { d.goTo(c, () => d.hint(first ? T().about.bubble : T().again, first ? 5000 : undefined)); return true; }
        const open = opts.some((q) => same(q, c) && q.type === 'push');
        d.perform({ type: 'push', x: c.x, y: c.y }); // правила объяснят отказ
        if (open) words();
        return true;
      }
      if (first) {
        told.add(kind);
        d.hint(T().about[kind], 5000);
        d.save();
        return true;
      }
      if (kind === 'mound' && !p.left) return false;
      if (kind === 'mound' || kind === 'cap_flat') { if (!d.near(c)) return false; d.hint(T().about[kind] + ': ' + T().after(p.left), 2500); return kind === 'mound'; }
      if (!/^(toad|vane|bubble)$/.test(kind)) return false;
      const o = opts.find((q) => same(q, c) && q.what !== 'foe' && (q.type === 'attack' || q.type === 'push'));
      if (o) { go(o); return true; }
      if (p.name === 'toad_mute') { d.hint(T().log.toad); return true; }
      if (d.near(c)) { d.perform({ type: kind === 'bubble' ? 'push' : 'attack', x: c.x, y: c.y }); return true; } // правила объяснят отказ
      d.goTo(c, () => d.hint(T().again));
      return true;
    }
    const idle = () => !!fx() && Combat.zoneIdle(d.run);
    function self() {
      if (!fx()) return false;
      const { hero } = d.show;
      const blown = marks.some((m) => same(m, hero) && m.kind === 'gust' && m.in <= 1);
      const stomp = opts.find((o) => o.type === 'stomp');
      if (blown) d.perform({ type: 'wait' });
      else if (stomp) go(stomp);
      else if (idle()) d.lull();
      else return false;
      return true;
    }
    function buttons() {
      if (!fx()) return [];
      const t = T();
      const list = [];
      const add = (type, run, name, chance) => list.push([t.acts[type], [t.notes[type], chance === undefined ? '' : t.sure(chance)].filter(Boolean).join(', '), run, name]);
      const { hero } = d.show;
      if (marks.some((m) => same(m, hero) && m.in <= 1 && m.kind === 'gust')) add('brace', () => d.perform({ type: 'wait' }), 'vane_' + 'nesw'[fx().cliffs.wind.d]);
      if (idle()) add([...balls.values()].some((b) => b.load === 'hero') ? 'drift' : 'lull', d.lull, [...balls.values()].some((b) => b.load === 'hero') ? 'bubble_big' : 'toad_awake');
      for (const type of ['leap', 'stomp', 'sack', 'vault']) {
        const o = opts.find((q) => q.type === type);
        if (o) add(type, () => go(o), type === 'sack' ? 'sack' : type === 'leap' ? 'vane_' + 'nesw'[fx().cliffs.wind.d] : 'plate_h', o.chance);
      }
      const by = [...Biomes.fx.props(d.run).filter((p) => p.name === 'bubble' && d.near(p)).map(({ x, y }) => ({ x, y }))];
      if (by.length) add('push', () => (by.length > 1 ? d.setAiming({ type: 'push', cells: by }) : d.perform({ type: 'push', ...by[0] })), 'bubble');
      if (by.length && !opts.some((q) => q.type === 'ride')) add('ride', () => d.hint(hero.heldBy !== null ? t.held : t.no_ride), 'bubble');
      for (const type of ['ride', 'bounce']) {
        const some = opts.filter((q) => q.type === type);
        if (some.length) add(type, () => d.setAiming({ type: 'zone', name: t.acts[type], list: some, cells: some.map((q) => q.to) }), type === 'ride' ? 'bubble' : 'cap', some[0].chance);
      }
      return list.slice(0, 4);
    }
    /* Касание при выборе полёта; false — мимо. */
    function aimed(aiming, c) {
      const o = aiming.list.find((q) => same(q.to, c)) || aiming.list.find((q) => q.path.some((p, i) => i && same(p, c)));
      if (o) go(o);
      return !!o;
    }

    // ---------- рисунки ----------

    /* Подпись на клетке: тёмная подложка и крупные цифры. */
    function tag(g, box, c, text, color) {
      const size = box.s * 0.3;
      const x = box.ox + (c.x + 0.5) * box.s;
      const y = box.oy + (c.y + 0.82) * box.s;
      g.save();
      g.font = '700 ' + Math.round(size) + 'px "Segoe UI", Roboto, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const w = g.measureText(text).width + size * 0.5;
      g.fillStyle = 'rgba(13,10,13,.86)';
      g.fillRect(x - w / 2, y - size * 0.62, w, size * 1.24);
      g.fillStyle = color;
      g.fillText(text, x, y);
      g.restore();
    }
    const has = (list, x, y) => list.some((q) => q.x === x && q.y === y);
    /* Круги жаб: обвод и лёгкая заливка. */
    function rim(g, { s, ox, oy, px }, cells, rgb, time, loud) {
      g.save();
      g.fillStyle = 'rgba(' + rgb + ',' + (loud ? 0.16 + 0.07 * Math.sin(time / 200) : 0.05) + ')';
      for (const c of cells) g.fillRect(ox + c.x * s, oy + c.y * s, s, s);
      g.fillStyle = 'rgba(' + rgb + ',' + (loud ? 0.95 : 0.6) + ')';
      const w = px * (loud ? 2.5 : 1.5);
      for (const c of cells) {
        const [x, y] = [ox + c.x * s, oy + c.y * s];
        if (!has(cells, c.x, c.y - 1)) g.fillRect(x, y, s, w);
        if (!has(cells, c.x, c.y + 1)) g.fillRect(x, y + s - w, s, w);
        if (!has(cells, c.x - 1, c.y)) g.fillRect(x, y, w, s);
        if (!has(cells, c.x + 1, c.y)) g.fillRect(x + s - w, y, w, s);
      }
      g.restore();
    }
    function mire(g, { s, ox, oy }, c, time) {
      const u = s / 16;
      const [x, y] = [ox + c.x * s, oy + c.y * s];
      const pools = bogs();
      g.fillStyle = '#15302f';
      g.fillRect(x, y, s, s);
      g.fillStyle = '#1f4642';
      for (let i = 0; i < 4; i++) g.fillRect(x + ((c.x * 5 + i * 7) % 12) * u, y + (2 + i * 4) * u, (3 + (c.y + i) % 3) * u, u);
      g.fillStyle = '#3f6b4a'; // берег
      if (!has(pools, c.x, c.y - 1)) { g.fillRect(x, y, s, 2 * u); g.fillStyle = '#0c1c1c'; g.fillRect(x, y + 2 * u, s, u); g.fillStyle = '#3f6b4a'; }
      if (!has(pools, c.x, c.y + 1)) g.fillRect(x, y + s - 1.5 * u, s, 1.5 * u);
      if (!has(pools, c.x - 1, c.y)) g.fillRect(x, y, 1.5 * u, s);
      if (!has(pools, c.x + 1, c.y)) g.fillRect(x + s - 1.5 * u, y, 1.5 * u, s);
      const k = time ? (time / 1400 + (c.x * 3 + c.y * 5) * 0.17) % 1 : 0.4; // пузырьки
      g.fillStyle = 'rgba(159,232,240,' + 0.7 * (1 - k) + ')';
      g.fillRect(x + (5 + (c.x * 3 + c.y) % 6) * u, y + (12 - 6 * k) * u, 2 * u, 2 * u);
    }
    /* Путь полёта: точки по клеткам и рамка в конце. */
    function trail(g, box, path, rgb, time, strong) {
      g.save();
      g.fillStyle = 'rgba(' + rgb + ',' + (strong ? 0.95 : 0.85) + ')';
      for (let i = 1; i < path.length; i++) for (const k of [0.33, 0.67, 1]) {
        const x = path[i - 1].x + (path[i].x - path[i - 1].x) * k;
        const y = path[i - 1].y + (path[i].y - path[i - 1].y) * k;
        if (i === path.length - 1 && k === 1) continue;
        const r = box.s * (0.075 + (time ? 0.03 * Math.sin(time / 140 - i * 3 - k * 3) : 0));
        g.beginPath();
        g.arc(box.ox + (x + 0.5) * box.s, box.oy + (y + 0.5) * box.s, r, 0, 7);
        g.fill();
      }
      g.restore();
      if (strong) Fx.choice(g, box, path[path.length - 1], time, rgb);
      else {
        const { s, ox, oy, px } = box;
        const c = path[path.length - 1];
        g.save();
        g.strokeStyle = 'rgba(' + rgb + ',.75)';
        g.lineWidth = px * 1.5;
        g.setLineDash([s * 0.14, s * 0.1]);
        g.strokeRect(ox + c.x * s + px * 2, oy + c.y * s + px * 2, s - px * 4, s - px * 4);
        g.restore();
      }
    }
    const TEAL = '127,224,208';
    const GOLD = '255,210,122';
    /* Предложения рядом с героем: у каждого предмета один путь — тот, что сработает от простого касания. */
    const shown = () => opts.filter((o) => o.path && o.path.length > 1 && !/^(ride|bounce)$/.test(o.type) && Math.max(Math.abs(o.x - d.show.hero.x), Math.abs(o.y - d.show.hero.y)) <= 1);

    function paintGround(g, box) {
      if (!fx()) return;
      const time = d.time;
      for (const c of bogs()) if (d.known(c)) mire(g, box, c, time);
      for (const p of props()) {
        if (p.id !== 'plate' || !d.known(p)) continue;
        const k = plates.get(key(p));
        const n = 3 * box.s;
        const wob = p.shake && time ? Math.sin(time / 28) * box.s * 0.04 : 0;
        g.save();
        g.imageSmoothingEnabled = false;
        g.translate(box.ox + (p.x + 0.5) * box.s + wob, box.oy + (p.y + 0.5) * box.s);
        if (k) g.scale(p.vx ? 1 - 0.12 * k.t : 1, p.vy ? 1 - 0.12 * k.t : 1);
        g.drawImage(d.sprite(p.name), -n / 2, -n / 2, n, n);
        if (k) { g.fillStyle = 'rgba(255,235,190,' + 0.5 * k.t + ')'; g.fillRect(p.vx ? (k.side > 0 ? n / 6 : -n / 2) : -n / 2, p.vy ? (k.side > 0 ? n / 6 : -n / 2) : -n / 2, p.vx ? n / 3 : n, p.vy ? n / 3 : n); }
        g.restore();
      }
      const mine = marks.filter((m) => d.seen(m));
      const hush = mine.filter((m) => m.kind === 'hush');
      if (hush.length) rim(g, box, hush, '255,110,160', time, hush[0].in <= 1);
      const [wx, wy] = WAYS[fx().cliffs ? fx().cliffs.wind.d : 0];
      for (const kind of ['crate', 'gust', 'shake', 'landing']) {
        const cells = mine.filter((m) => m.kind === kind);
        if (cells.length) Fx.telegraph(g, box, { attack: kind, cells, area: /crate|gust/.test(kind) ? [{ x: 0, y: 0 }, { x: wx, y: wy }] : cells }, time);
      }
    }
    function paintOver(g, box) {
      if (!fx()) return;
      const time = d.time;
      const { busy, aiming } = d;
      for (const p of props()) {
        if (!d.known(p)) continue;
        if (p.id === 'sack') g.drawImage(d.sprite('sack'), box.ox + (p.x + 0.12) * box.s, box.oy + (p.y - 0.42) * box.s, box.s * 0.76, box.s * 0.76); // висит над клеткой
        if (p.id === 'cap' && p.left > 0 && d.sees(p)) tag(g, box, p, String(p.left), '#ffb070');
        if (p.id === 'mound' && p.left > 0 && d.sees(p) && Number.isFinite(p.left)) tag(g, box, p, String(p.left), '#9fe8f0');
        if (p.id === 'vane' && p.frozen) { Fx.choice(g, box, p, time, '170,225,255'); tag(g, box, p, String(p.left), '#c8f2ff'); }
      }
      for (const kind of ['shake', 'landing', 'gust']) {
        const cells = marks.filter((m) => m.kind === kind && d.seen(m));
        if (cells.length) Fx.countdown(g, box, { attack: kind, cells, in: cells[0].in });
      }
      for (const b of balls.values()) if (b.load !== null && d.sees(b)) {
        const [x, y] = [b.x + (b.dx || 0), b.y + (b.dy || 0)];
        const k = 1.24;
        g.drawImage(d.sprite('bubble_big'), box.ox + (x + 0.5 - k / 2) * box.s, box.oy + (y + 0.44 - k / 2) * box.s, k * box.s, k * box.s);
      }
      if (busy) return;
      if (aiming && aiming.type === 'zone') {
        for (const o of aiming.list) trail(g, box, o.path, TEAL, time, true);
        return;
      }
      if (aiming) return;
      for (const o of shown()) {
        trail(g, box, o.path, o.what === 'bubble' ? TEAL : o.pit ? '255,122,92' : GOLD, time, false);
        if (o.foe && d.seen(o.foe)) Fx.aim(g, box, o.foe);
      }
      for (const o of opts) { // чем кончится качок и куда повернёт ветер
        if (/^(sack|stomp)$/.test(o.type) && o.to) { Fx.arc(g, box, o, o.to, time); }
        if (o.way !== undefined && d.near(o)) arrow(g, box, o, o.way);
      }
    }
    /* Стрелка у флюгера: туда подует после удара. */
    function arrow(g, { s, ox, oy, px }, p, way) {
      const [dx, dy] = WAYS[way];
      g.save();
      g.translate(ox + (p.x + 0.5 + dx * 0.95) * s, oy + (p.y + 0.5 + dy * 0.95) * s);
      g.rotate(way * Math.PI / 2);
      for (const [w, color] of [[px * 1.5, '#0d0a0d'], [0, '#c8f2ff']]) {
        g.fillStyle = color;
        g.beginPath();
        g.moveTo(0, -s * 0.34 - w);
        g.lineTo(s * 0.24 + w, w);
        g.lineTo(-s * 0.24 - w, w);
        g.fill();
        g.fillRect(-s * 0.08 - w, -w, s * 0.16 + 2 * w, s * 0.26 + 2 * w);
      }
      g.restore();
    }

    // ---------- события ----------

    const L = () => T().log;
    const DROPS = ['#d8ffff', '#7fd8e8', '#ffffff'];
    const shows = {
      hush(ev) {
        const f = fx() && fx().meadow;
        if (!f) return;
        d.log(ev.on ? L().hush : L().sing, ev.on ? 'bad' : 'good');
        for (const t of f.toads) if (d.sees(t)) d.say(t, ev.on ? '...' : 'ква', ev.on ? '#ff9ab8' : '#a4d85a', 0.4);
        if (f.toads.some(d.sees)) d.sound('mimic', ev.on ? 0.25 : 0.15);
        if (ev.on) root.Platform.buzz('tap');
      },
      toad(ev) {
        const f = fx() && fx().meadow;
        const t = f && f.toads.find((q) => same(q, ev));
        if (t) t.mute = Math.floor(d.show.turn / (F.choir.sing + F.choir.hush));
        d.effect(Fx.burst({ ...ev }, ['#5c9c34', '#a4d85a'], 10, 0.8));
        d.sound('hit', 0.7);
        d.log(L().toad, 'good');
      },
      async tongue(ev) {
        if (!d.sees(ev.from) && !d.sees(ev.to)) return;
        d.effect(Fx.tongue(ev.from, ev.to, d.ms(300)));
        d.sound('slime');
        await d.pause(120);
      },
      bubble(ev) {
        const f = fx() && fx().meadow;
        const m = f && f.mounds.find((q) => q.x === ev.x && q.y === ev.y && q.up <= d.show.turn);
        if (m) m.up = Infinity; // пузырь сошёл с кочки
        const b = balls.get(ev.id) || { x: ev.x, y: ev.y };
        balls.set(ev.id, b);
        b.load = ev.who;
        Object.assign(b, { x: ev.to.x, y: ev.to.y });
        if (same(ev, ev.to) || !(d.sees(ev) || d.sees(ev.to))) return null;
        const move = d.slide(b, ev, ev.to, ev.who === null ? 110 : 170);
        return ev.who === null ? move : void d.fly(move); // седок едет вместе со своим «move»
      },
      bubble_pop(ev) {
        balls.delete(ev.id);
        if (!d.sees(ev)) return;
        d.effect(Fx.burst({ x: ev.x, y: ev.y }, DROPS, 16, 1.1));
        d.effect(Fx.ring({ x: ev.x, y: ev.y }, 0.9, '#bff4ff', 260));
        d.sound('slime', 0.6);
        d.log(L().pop);
      },
      async vane(ev) {
        if (fx() && fx().cliffs) fx().cliffs.wind.d = ev.d;
        d.effect(Fx.ring({ x: ev.x, y: ev.y }, 1.3, '#c8f2ff', 420));
        d.sound('trap', 0.7);
        d.log(L().vane + T().way[ev.d], 'good');
        phase();
        await d.pause(120);
      },
      async gust(ev) {
        const { w, h } = d.show.map;
        const [dx, dy] = WAYS[ev.d];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          if ((x * 7 + y * 5) % 9 || !d.sees({ x, y }) || d.show.map.tiles[y * w + x] === MapGen.WALL) continue;
          d.effect(Fx.trail({ x: x - dx, y: y - dy }, { x: x + dx * 2, y: y + dy * 2 }, '#c8f2ff', 300));
        }
        d.sound('swing');
        d.shake(3);
        d.log(L().gust + T().way[ev.d]);
        await d.pause(150);
      },
      async seesaw(ev) {
        const f = fx() && fx().cliffs;
        const p = f && f.plates.find((q) => same(q, ev));
        if (p) p.shake = null;
        if (!d.sees(ev)) return;
        const k = { side: ev.side, t: 1 };
        plates.set(key(ev), k);
        d.sound('collide');
        d.shake(4);
        d.fly(d.tween(260, (t) => { k.t = 1 - t; }));
        await d.pause(60);
      },
      shake(ev) {
        const f = fx() && fx().cliffs;
        const mine = ev.cells.some((c) => same(c, d.show.hero));
        const p = f && f.plates.find((q) => ev.cells.every((c) => Math.max(Math.abs(q.x - c.x), Math.abs(q.y - c.y)) === 1));
        if (p) p.shake = {};
        d.sound('push', 0.6);
        d.effect(Fx.flash(ev.cells, '#ffe066', 400));
        d.log(L().shake, 'bad');
        if (mine) d.hint(L().shake, 3000);
      },
      async sack(ev) {
        const f = fx() && fx().cliffs;
        const p = f && f.plates.find((q) => q.x - q.vx === ev.x && q.y - q.vy === ev.y);
        if (p) p.up = Infinity;
        d.effect(Fx.lob({ x: ev.x, y: ev.y - 0.8 }, { x: ev.x, y: ev.y }, ['#a8763c', '#e8d2a0'], { life: d.ms(150), size: 0.6, high: 0 }));
        await d.pause(140);
        d.effect(Fx.burst({ x: ev.x, y: ev.y }, ['#a8763c', '#8d8581'], 14, 1));
        d.log(L().sack);
      },
      cap(ev) {
        const f = fx() && fx().lowland;
        const c = f && f.caps.find((q) => same(q, ev));
        if (c) c.up = d.show.turn + F.caps.fold;
        if (!d.sees(ev)) return;
        d.effect(Fx.ring({ x: ev.x, y: ev.y }, 1.1, '#ffb070', 300));
        d.sound('push');
      },
      prone(ev) {
        const b = d.being(ev.who);
        if (!b) return;
        b.prone = true;
        b.telegraph = null;
        if (!d.noticed(ev.who)) return;
        d.say(b, 'упал', '#ffd27a', 0.38);
        d.log(d.nameOf(ev.who) + ': ' + L().prone, 'good');
      },
      rise(ev) {
        const b = d.being(ev.who);
        if (!b) return;
        b.prone = false;
        if (d.noticed(ev.who)) d.log(d.nameOf(ev.who) + ': ' + L().rise);
      },
    };

    const land = BiomeView.create(d, { rim, tag, trail, told });
    /* У локации своё описание показа — отвечает оно. */
    const either = (name, own) => (...rest) => (land.on() ? land[name](...rest) : own(...rest));
    const own = { beings, flats, solid, paintGround, paintOver, tap, self, buttons, risk, avoid, aimed,
      pushes: () => opts.filter((o) => o.type === 'push').map(({ x, y }) => ({ x, y })),
      shot: (c) => opts.some((o) => o.type === 'attack' && same(o, c)) };
    return {
      bar, shows: { ...shows, ...land.shows }, refresh, ...Object.fromEntries(Object.entries(own).map(([name, run]) => [name, either(name, run)])),
      trail,
      teach(what) { const fresh = !told.has(what); told.add(what); return fresh; },
      get told() { return [...told]; },
      set told(list) { told.clear(); for (const kind of Array.isArray(list) ? list : []) told.add(kind); },
    };
  }

  root.ZoneView = { create };
})(window);
