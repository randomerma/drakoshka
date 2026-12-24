/* Показ Удильщика и Громилы на качелях (src/wild-foes.js): леска, шанс устоять, кнопки, события. Глобал: WildFoesView.
 * Подключать после zone-view.js, до game.js. Правил здесь нет: что можно, говорят Combat.foeOptions и Combat.foeDangers.
 * create(d) → { shows, refresh(), buttons(), tap(c), shot(c), strike(ev), paintOver(g, box) }; d — то же, что у ZoneView, и ещё teach(what) — true, если об этом ещё не говорили.
 * lookOf(e) — какой рисунок у врага сейчас; note(e, turn) — строка для карточки по удержанию. */
(function (root) {
  'use strict';

  const { Combat, Texts, Fx, CampArt, WildFoes } = root;
  const same = (a, b) => a.x === b.x && a.y === b.y;
  const T = () => Texts.CAMP.wild;

  function lookOf(e) {
    if (e.type === 'angler') return e.prone ? 'angler_down' : WildFoes.taut(e) || e.telegraph ? 'angler_cast' : 'angler';
    return e.lift > 0 ? 'brute_seesaw_jump' : 'brute_seesaw';
  }
  function note(e, turn) {
    const out = [];
    if (WildFoes.taut(e)) out.push(T().taut + e.line.left);
    if (e.hookless > turn) out.push(T().hookless + (e.hookless - turn));
    if (e.open && e.rests) out.push(T().rests + e.rests);
    return out;
  }

  function create(d) {
    let opts = [];
    let risks = [];
    function refresh() {
      opts = Combat.foeOptions(d.run);
      risks = Combat.foeDangers(d.run);
    }
    const perform = (o) => d.perform({ type: o.type, x: o.x, y: o.y });
    function buttons() {
      const list = [];
      const pull = opts.find((o) => o.type === 'line_pull');
      const shot = opts.find((o) => o.type === 'attack');
      if (shot) list.push([T().cut, T().cutNote, () => perform(shot), 'angler_down']);
      if (pull) list.push([T().pull, Texts.CAMP.zone.sure(pull.chance), () => perform(pull), 'angler_cast']);
      return list;
    }
    const hit = (c) => opts.find((o) => o.type === 'attack' && o.cells.some((p) => same(p, c)));
    /* Лучник касается лески издали — стреляет по ней; рядом — шагает, как обычно. */
    function tap(c) {
      if (d.near(c) || !hit(c) || d.foeAt(c)) return false;
      d.perform({ type: 'attack', x: c.x, y: c.y });
      return true;
    }

    // ---------- рисунки ----------

    const mid = ({ s, ox, oy }, p, up = 0.5) => [ox + (p.x + (p.dx || 0) + 0.5) * s, oy + (p.y + (p.dy || 0) + up) * s];
    function rope(g, box, e, cells) {
      const [x0, y0] = mid(box, e, 0.1);
      const [x1, y1] = mid(box, cells[cells.length - 1], 0.6);
      const shake = d.time ? Math.sin(d.time / 45) * box.px * 0.8 : 0;
      g.save();
      g.lineCap = 'round';
      for (const [w, color] of [[box.px * 4, '#0d0a0d'], [box.px * 2, '#eafff6']]) {
        g.lineWidth = w;
        g.strokeStyle = color;
        g.beginPath();
        g.moveTo(x0, y0);
        g.quadraticCurveTo((x0 + x1) / 2 + shake, (y0 + y1) / 2 - shake, x1, y1);
        g.stroke();
      }
      g.fillStyle = '#dbe8f4';
      g.fillRect(x1 - box.px * 2, y1 - box.px, box.px * 4, box.px * 4);
      g.restore();
    }
    function paintOver(g, box) {
      const { show, time } = d;
      for (const e of show.enemies) {
        const line = WildFoes.taut(e);
        if (!line || !line.cells.some(d.seen)) continue;
        rope(g, box, e, line.cells);
        if (d.seen(e)) CampArt.title(g, String(line.left), ...mid(box, e, 0.02), box.s * 0.32, '#b8f2e6');
      }
      for (const m of risks) {
        if (m.to && d.seen(m)) Fx.arc(g, box, m, m.to, time);
        if (m.chance !== undefined) CampArt.title(g, (m.over ? T().over : T().stand) + Math.round(m.chance * 100) + '%', ...mid(box, show.hero, -0.12), box.s * 0.3, m.over ? '#ff7a5c' : '#ffe066');
      }
      if (d.busy || d.aiming) return;
      const shot = opts.find((o) => o.type === 'attack');
      if (shot) { // лучнику: прицел на леске и что будет
        Fx.aim(g, box, shot);
        CampArt.title(g, T().cutMark, ...mid(box, shot, 1.02), box.s * 0.27, '#ffd27a');
      }
    }

    // ---------- события ----------

    const seen = (id) => { const b = d.being(id); return b && d.noticed(id) ? b : null; };
    const teach = (what, text) => { if (d.teach(what)) { d.hint(text, 5500); d.save(); } };
    const slack = (ev) => { const b = d.being(ev.who); if (b) b.line = null; return b; };
    const shows = {
      line(ev) {
        const b = d.being(ev.who);
        if (!b) return;
        b.line = { cells: ev.cells, left: ev.left, x: b.x, y: b.y };
        if (!ev.cells.some(d.sees)) return;
        d.log(T().log.line, 'good');
        if (d.show.hero.kind === 'bow') teach('line_bow', T().teachBow); else teach('line_sword', T().teachSword);
      },
      line_end(ev) { slack(ev); if (seen(ev.who)) d.log(T().log.end); },
      async line_cut(ev) {
        const b = slack(ev);
        d.effect(Fx.burst({ x: ev.x, y: ev.y }, ['#eafff6', '#b8f2e6', '#ffffff'], 14, 0.9));
        d.sound('arrow_hit');
        d.log(T().log.cut, 'good');
        if (b) d.say(b, T().cutWord, '#b8f2e6', 0.4);
        await d.pause(140);
      },
      async line_tug(ev) {
        d.sound('push');
        const b = d.being(ev.who);
        if (ev.ok) slack(ev);
        d.log(ev.ok ? T().log.tug : T().log.held, ev.ok ? 'good' : 'bad');
        d.say(d.show.hero, ev.ok ? T().tugWord : T().heldWord, ev.ok ? '#b8f2e6' : '#ffd27a', 0.4);
        if (b && ev.ok) d.effect(Fx.burst({ x: b.x, y: b.y }, ['#6d8a4a', '#8d8581'], 10, 0.8));
        await d.pause(120);
      },
      snag(ev) { if (d.sees(ev)) d.log(T().log.snag, 'good'); },
      herd(ev) {
        const b = seen(ev.who);
        if (!b) return;
        d.say(b, T().herdWord, '#ffd2a0', 0.4);
        d.log(T().log.herd, 'bad');
        teach('herd', T().teachHerd);
      },
      fling_lost(ev) { if (seen(ev.who)) d.log(T().log.lost, 'good'); },
    };
    /* Удар приёма: полёт крюка; прыжок и бросок дальше покажут сами движения. */
    async function strike(ev) {
      const b = d.being(ev.who);
      if (ev.attack !== 'angler_hook' || !b) return;
      const on = (p) => [d.show.hero, ...d.show.enemies.filter((e) => e !== b), ...((d.show.camp && (d.show.place || 'camp') === 'camp' && d.show.camp.allies) || [])].some((q) => same(q, p));
      const end = ev.cells.find(on) || ev.cells[ev.cells.length - 1];
      if (!end) return;
      d.effect(Fx.hook(b, { x: end.x, y: end.y }, d.ms(260)));
      await d.pause(170);
    }

    return { shows, refresh, buttons, tap, shot: (c) => !!hit(c), strike, paintOver };
  }

  root.WildFoesView = { create, lookOf, note };
})(window);
