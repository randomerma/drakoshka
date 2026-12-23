/* Показ биомов по их описаниям (src/biomes.js; договор — docs/biomes.md, «Как подключить биом»). Глобал: BiomeView.
 * Подключать после fx.js и render.js, до zone-view.js: ZoneView зовёт его, пока герой в биоме, а game.js о биомах не знает.
 * Луг, обрывы и низину (def.view.zone) показывает сам ZoneView: у них свои отметки и строка фазы; отсюда у них только рисунки и слова. Правил здесь нет.
 *
 * install(tables)      однажды: тексты, причины урона, приёмы и отметки всех биомов — в общие таблицы (sources, looks, moves, deaths, reasons, strikes)
 * artOf(id)            какие рисунки нужны месту: пол, стены, куст, предметы (def.view.art); 'camp' — устья всех троп
 * create(d, tools)     d — то же, что получает ZoneView; tools — его кисти { rim, tag, trail } и told — о чём уже сказано. Методы — как у ZoneView, отвечают за место, где герой */
(function (root) {
  'use strict';

  const { Biomes, Combat, Texts, Fx, Sound } = root;
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const defs = () => [...Biomes.IDS, Biomes.SECRET].map(Biomes.get).filter(Boolean);
  const viewOf = (def) => def.view || {};
  const wordsOf = (def) => def.texts || {};

  function install({ sources }) {
    for (const def of defs()) {
      const [t, v] = [wordsOf(def), viewOf(def)];
      Object.assign(sources, def.NAMES);
      Object.assign(Texts.DEATHS, t.deaths);
      Object.assign(Texts.REASONS, t.reasons);
      Object.assign(Texts.MOVES, t.moves);
      for (const [kind, [, , pattern, glyph]] of Object.entries(v.looks || {})) if (!Fx.PATTERN[pattern] || !Fx.GLYPHS[glyph]) throw new Error(`${def.id}: у отметки ${kind} нет штриховки ${pattern} или значка ${glyph}`);
      Object.assign(Fx.TELEGRAPH, v.looks);
      Object.assign(Sound.STRIKE, v.strikes);
    }
  }
  const wallOf = (id) => viewOf(Biomes.get(id) || {}).wall || id;
  function artOf(id) {
    if (id === 'camp') return ['signpost', ...Biomes.IDS.flatMap(root.MapRender.mouthArt)];
    const def = Biomes.get(id);
    if (!def) return [];
    const { herb } = def; // в тайной локации трав нет
    return [1, 2, 3].map((n) => (viewOf(def).floor || id + '_floor') + '_' + n).concat(wallOf(id) + '_top', wallOf(id) + '_front', herb ? [herb + '_bush', herb + '_bush_picked', 'item_' + herb] : [], 'signpost', viewOf(def).art || []);
  }

  function create(d, { rim, tag, trail, told }) {
    let opts = [];
    let marks = [];
    const land = () => Biomes.here(d.show);
    const words = () => wordsOf(land());
    const view = () => viewOf(land());
    const at = (c) => marks.filter((m) => same(m, c));

    /* Предметы собираем раз на кадр. */
    let ready = null;
    const props = () => {
      if (!ready) {
        ready = Biomes.fx.props(d.show);
        queueMicrotask(() => { ready = null; });
      }
      return ready;
    };
    const covers = (p, c) => Math.max(Math.abs(p.x - c.x), Math.abs(p.y - c.y)) <= ((p.size || 1) - 1) / 2;
    /* Что под касанием: сперва стоящее, потом мелкое, потом большое. */
    const propAt = (c) => props().filter((p) => p.id && covers(p, c)).sort((a, b) => !!b.tall - !!a.tall || (a.size || 1) - (b.size || 1))[0];
    const aboutOf = (p) => { const { about = {} } = words(); return about[p.name] || about[p.id]; };

    const beings = () => props().filter((p) => p.tall).map((p) => ({ ...p, id: undefined, type: p.name, always: true }));
    const flats = () => props().filter((p) => !p.tall && !p.high);
    const solid = (x, y) => props().some((p) => p.tall && covers(p, { x, y }));

    /* Строка над полем: def.status отдаёт готовые слова. */
    const status = () => (d.show.over ? null : Biomes.fx.status(d.show));

    function refresh() {
      opts = Combat.zoneOptions(d.run);
      marks = Combat.zoneMarks(d.run);
    }

    // ---------- касания ----------

    const tone = (m) => ((view().marks || {})[m.kind] || {}).tone || 'danger';
    const harm = (c) => at(c).find((m) => m.in <= 1 && tone(m) === 'danger');
    const wary = (c) => props().find((p) => p.avoid && covers(p, c));
    function risk(c) {
      const m = harm(c);
      const p = !m && wary(c);
      return m ? (words().risk || {})[m.kind] || 'Сюда придётся удар. Чтобы шагнуть, нажмите на саму клетку' : p ? aboutOf(p) || 'Там опасно. Чтобы шагнуть, нажмите на саму клетку' : '';
    }
    const avoid = (c) => !!harm(c) || !!wary(c);
    const actionOf = (o) => o.action || { type: o.type, x: o.x, y: o.y, ...(o.d === undefined ? {} : { d: o.d }) };
    const go = (o) => d.perform(actionOf(o));
    function tap(c) {
      const p = d.known(c) && propAt(c);
      if (!p || d.foeAt(c)) return false;
      const kind = land().id + ':' + p.id;
      const about = aboutOf(p);
      if (about && !told.has(kind)) {
        told.add(kind);
        d.hint(about, 5000);
        d.save();
        return true;
      }
      const o = opts.find((q) => q.x !== undefined && covers(p, q) && !q.aim && (q.what === undefined || q.what === p.id));
      if (o && (same(o, c) || (p.size || 1) > 1)) { go(o); return true; }
      if (!p.touch) {
        if (!p.tall) return false; // по плоскому ходят
        if (d.near(c)) d.hint(about || (words().names || {})[p.id] || 'Преграда');
        else d.goTo(c, () => {});
        return true;
      }
      if (d.near(c)) d.perform({ type: p.touch, x: c.x, y: c.y }); // правила объяснят отказ
      else d.goTo(c, () => d.hint(Texts.CAMP.zone.again));
      return true;
    }
    const idle = () => Combat.zoneIdle(d.run);
    function self() {
      const o = opts.find((q) => q.self);
      if (o) go(o);
      else if (idle()) d.lull();
      else return false;
      return true;
    }
    /* acts: { вид возможности: [имя, пояснение, рисунок] }; имя и пояснение можно функцией от возможности. lull — переждать. */
    function buttons() {
      const { acts = {} } = words();
      const list = [];
      const say = (v, o) => (typeof v === 'function' ? v(o) : v) || '';
      const add = (type, o, run) => {
        const [name, note, pic] = acts[type];
        list.push([say(name, o), [say(note, o), o && o.chance !== undefined ? Texts.CAMP.zone.sure(o.chance) : ''].filter(Boolean).join(', '), run, pic]);
      };
      if (acts.lull && idle()) add('lull', null, () => d.lull());
      for (const type of Object.keys(acts)) {
        const some = opts.filter((o) => (o.act || o.type) === type);
        if (!some.length) continue;
        const aim = some.filter((o) => o.aim);
        if (aim.length) add(type, aim[0], () => d.setAiming({ type: 'zone', name: say(acts[type][0], aim[0]), list: aim, cells: aim.map((o) => o.to) }));
        else add(type, some[0], () => go(some[0]));
      }
      return list.slice(0, 4);
    }
    function aimed(aiming, c) {
      const o = aiming.list.find((q) => same(q.to, c)) || aiming.list.find((q) => (q.path || []).some((p, i) => i && same(p, c)));
      if (o) go(o);
      return !!o;
    }

    // ---------- рисунки ----------

    function paintGround(g, box) {
      const seen = marks.filter((m) => d.seen(m));
      const kinds = [...new Set(seen.map((m) => m.kind))];
      for (const kind of kinds) {
        const look = (view().marks || {})[kind] || {};
        const cells = seen.filter((m) => m.kind === kind);
        if (tone(cells[0]) === 'calm') rim(g, box, cells, look.rgb || '160,220,190', d.time, cells[0].in <= 1);
        else for (const faint of [true, false]) { // faint — ещё далеко до удара: бледно и без числа
          const some = cells.filter((m) => !!m.faint === faint);
          if (!some.length) continue;
          g.save();
          if (faint) g.globalAlpha = 0.45;
          Fx.telegraph(g, box, { attack: kind, cells: some, area: some[0].area || cells }, d.time);
          g.restore();
        }
      }
      if (view().paintGround) view().paintGround(g, box, d, { rim, tag, trail });
    }
    const drawn = (g, box, p) => {
      const n = (p.size || 1) * box.s;
      g.save();
      g.imageSmoothingEnabled = false;
      if (p.alpha !== undefined) g.globalAlpha = p.alpha;
      g.drawImage(d.sprite(p.name), box.ox + (p.x + 0.5 + (p.dx || 0)) * box.s - n / 2, box.oy + (p.y + 0.5 + (p.dy || 0) - (p.high === true ? 0.5 : p.high)) * box.s - n / 2, n, n);
      g.restore();
    };
    function paintOver(g, box) {
      const { busy, aiming } = d;
      for (const p of props()) {
        if (!d.known(p)) continue;
        if (p.high) drawn(g, box, p); // над фигурами
        if (p.left > 0 && Number.isFinite(p.left) && d.sees(p)) tag(g, box, p, String(p.left), p.color || '#ffe0b0');
      }
      const count = marks.filter((m) => d.seen(m) && !m.faint && tone(m) === 'danger');
      for (const m of count) Fx.countdown(g, box, { attack: m.kind, cells: [m], in: m.in });
      if (view().paintOver) view().paintOver(g, box, d, { rim, tag, trail });
      if (busy) return;
      const list = aiming && aiming.type === 'zone' ? aiming.list : aiming ? [] : opts.filter((o) => !o.aim && o.path && o.path.length > 1);
      for (const o of list) if (o.path) trail(g, box, o.path, o.rgb || (aiming ? '127,224,208' : '255,210,122'), d.time, !!aiming); else Fx.choice(g, box, o.to, d.time);
    }

    // ---------- события ----------

    /* Свои события биома. Нет своего показа — хватит строки журнала: texts.log[вид] = 'слова' | ['слова', тон] | (ev, d) => слова | [слова, тон] | ''. */
    const shows = {};
    for (const def of defs()) {
      const { log = {} } = wordsOf(def);
      const own = typeof viewOf(def).shows === 'function' ? viewOf(def).shows(d, { rim, tag, trail }) : {};
      for (const kind of new Set([...Object.keys(log), ...Object.keys(own)])) {
        if (shows[kind]) throw new Error(def.id + ': событие ' + kind + ' уже показывает другой биом');
        shows[kind] = async (ev, next) => {
          const line = typeof log[kind] === 'function' ? log[kind](ev, d) : log[kind];
          if (line) d.log(...[].concat(line));
          if (own[kind]) await own[kind](ev, next);
        };
      }
    }

    return {
      on: () => !!land() && !view().zone, shows, status, refresh, beings, flats, solid, paintGround, paintOver, tap, self, buttons, risk, avoid, aimed,
      pushes: () => opts.filter((o) => o.type === 'push').map(({ x, y }) => ({ x, y })),
      shot: (c) => opts.some((o) => o.type === 'attack' && same(o, c)),
    };
  }

  root.BiomeView = { install, artOf, wallOf, create };
})(window);
