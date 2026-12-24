/* Звуки (Web Audio). Когда и что звучит, решает game.js; здесь — загрузка, громкость и ограничения.
 * Браузер: глобал Sound (после platform). Node: require('./sound.js'). Файлы и их источники — docs/sounds.md.
 * До первого касания не загружает и не создаёт ничего. Любой сбой — игра идёт дальше молча.
 *
 * play(name, volume = 1)  сыграть звук или набор; true — зазвучало
 * wake()                  вызвать внутри касания: создаёт или оживляет контекст, начинает загрузку
 * loop(name, volume = 1, alone = false)  вести петлю сценки (дождь); null — плавно убрать; alone — фон подземелья на это время молчит
 * set(kind, on), is(kind) kind: 'sounds' | 'music'; хранит настройки Platform
 * sleep(why, on)          пауза по причине why ('hidden', 'inactive'): звучит, когда причин не осталось
 * create(env)             отдельный экземпляр для проверок: env — вместо window */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(null);
  else root.Sound = factory(root);
})(typeof self !== 'undefined' ? self : this, function (page) {
  'use strict';

  /* Имя файла → громкость. Сами файлы выровнены, баланс игры задан здесь. */
  const VOLUME = {
    ambience: 0.16, tap: 0.22, dice: 0.3, step_1: 0.13, step_2: 0.13, step_3: 0.13, swing: 0.3, miss: 0.28, hit_1: 0.5, hit_2: 0.5, crit: 0.62,
    arrow_shot: 0.42, arrow_hit: 0.5, arrow_miss: 0.35, hurt: 0.6, foe_die: 0.5, rat: 0.26, slime: 0.42, growl: 0.45, boss_growl: 0.55, boss_appear: 0.62,
    mimic: 0.55, hook: 0.5, trap: 0.5, push: 0.45, collide: 0.55, break_wood: 0.45, break_stone: 0.55, break_glass: 0.42, fire: 0.42, burst: 0.55, thunder: 0.55,
    door: 0.35, door_break: 0.55, chest: 0.45, gold: 0.36, item: 0.4, potion: 0.45, page: 0.4, stairs: 0.4, secret: 0.5, magic: 0.36,
    level: 0.45, feat: 0.42, win: 0.55, lose: 0.5,
    rain: 0.3, sneeze_1: 0.5, sneeze_2: 0.42,
  };
  const SETS = { step: ['step_1', 'step_2', 'step_3'], hit: ['hit_1', 'hit_2'] };
  const STEADY = new Set(['level', 'feat', 'win', 'lose', 'boss_appear']);           // мелодии высоту не меняют
  const KEY = new Set(['hurt', 'crit', 'boss_appear', 'level', 'feat', 'win', 'lose']); // важные звучат и в толчее
  const LOOP = { from: 0.25, to: 60.25 }; // концы файла повторяют друг друга, стык внутри них: кодек добавляет тишину по краям
  const LOOPS = { ambience: LOOP, rain: { from: 0.25, to: 16.25 } };

  /* Удар объявленного приёма. Чего здесь нет — огонь. '' — звук даст следующее событие. */
  const STRIKE = {
    smash: 'collide', spin: 'swing', chain: 'hook', knives: 'swing', lightning: 'thunder', leap: 'collide', charge: 'collide', spit: 'slime', tongue: 'slime', hook: 'hook',
    pounce: 'collide', snares: 'swing', echo_strike: 'swing', echo_push: 'swing', echo_shot: 'arrow_shot', bone_throw: 'swing', keg_roll: '', widow_fangs: 'swing', web: 'slime', sting: 'swing',
    drop: '', flask_acid: 'break_glass', flask_fire: 'break_glass', flask_smoke: 'break_glass', spore: 'burst', spore_jump: '', cap_jump: '', angler_hook: 'hook', seesaw_jump: '', seesaw_fling: 'push',
    recruit_charge: 'swing', tree_tongue: 'slime', tree_chew: 'mimic',
  };
  const BREAK = { column: 'break_stone', stone_ridge: 'break_stone', burrow: 'break_stone', brazier: 'break_stone', urn: 'break_glass', flask_shelf: 'break_glass', web_cocoon: 'slime' }; // остальное — дерево
  const VOICE = { rats: 'rat', rat_mother: 'rat', slime: 'slime', larva: 'slime', cocoon: 'slime' }; // чем враг бьёт, гибнет и появляется

  const SAME_MS = 60;    // одинаковые звуки ближе этого сливаются в один
  const STEP_GAP = 170;  // ходьба по пути быстрее шагов: звучит не каждая клетка
  const CROWD = 3;       // столько разных звуков помещается в SAME_MS, дальше только важные
  const VOICES = 8;
  const TRIES = 3;

  function create(env) {
    const root = env || {};
    const quiet = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
    const doc = root.document;
    const Audio = root.AudioContext || root.webkitAudioContext;
    const prefs = root.Platform;
    /* Метка сборки в адресе самого скрипта достаётся и звукам: иначе телефон возьмёт старые из кэша. */
    const version = quiet(() => new root.URL(doc.currentScript.src).search, '') || '';
    const able = !!Audio && typeof root.fetch === 'function' && /^https?:$/.test(quiet(() => root.location.protocol, ''));
    const on = { sounds: true, music: true };
    if (prefs && prefs.readSound) for (const kind of Object.keys(on)) on[kind] = prefs.readSound(kind);

    let ctx = null;
    let bus = null;
    let music = null;           // { source, gain }
    let extra = null;           // звучащая петля сценки: { source, gain, name }
    let asked = null;           // какую петлю просят: { name, volume, alone }
    const buffers = {};         // имя → { buffer, from } — from: где кончается тишина в начале
    const tries = {};
    const asleep = new Set();
    const last = {};            // набор → когда звучал
    const turn = {};            // набор → последний вариант
    let recent = [];
    let voices = [];
    const clock = () => (root.performance ? root.performance.now() : Date.now());

    function open() {
      ctx = new Audio();
      bus = ctx.createGain();
      const guard = ctx.createDynamicsCompressor(); // несколько ударов разом не хрипят
      bus.connect(guard);
      guard.connect(ctx.destination);
      const mine = ctx;
      ctx.onstatechange = () => { // звонок прервал звук и кончился
        if (ctx !== mine || mine.state === 'running') { if (ctx === mine) tune(); return; }
        if (mine.state === 'suspended') resume();
      };
    }
    function resume() {
      if (!ctx || asleep.size || ctx.state === 'running' || ctx.state === 'closed') return;
      const p = quiet(() => ctx.resume());
      if (p && p.catch) p.catch(() => {}); // не вышло: оживит следующее касание
    }

    function wake() {
      if (!able || !(on.sounds || on.music)) return;
      asleep.delete('inactive'); // раз касаются, окно открыто
      quiet(() => {
        if (ctx && ctx.state === 'closed') { ctx = null; music = null; extra = null; voices = []; }
        if (!ctx) open();
        if (ctx.state !== 'running') {
          const blank = ctx.createBufferSource(); // iPhone включает звук только так
          blank.buffer = ctx.createBuffer(1, 1, 22050);
          blank.connect(ctx.destination);
          blank.start(0);
          resume();
        }
        load();
        tune();
      });
    }

    // ---------- загрузка ----------

    let loading = false;
    async function load() {
      if (loading) return;
      const wanted = (name) => !buffers[name] && (tries[name] || 0) < TRIES && (name === 'ambience' ? on.music : on.sounds);
      const queue = Object.keys(VOLUME).filter(wanted).sort((a, b) => (a === 'ambience') - (b === 'ambience')); // фон последним
      if (!queue.length) return;
      loading = true;
      const worker = async () => { while (queue.length) await fetchOne(queue.shift()); };
      await Promise.all([worker(), worker(), worker(), worker()]);
      loading = false;
      tune();
      if (Object.keys(VOLUME).some((name) => !tries[name] && wanted(name))) load(); // пока грузили, включили остальное
    }
    async function fetchOne(name) {
      tries[name] = (tries[name] || 0) + 1;
      try {
        const answer = await root.fetch('assets/sounds/' + name + '.mp3' + version);
        if (!answer.ok) return;
        const data = await answer.arrayBuffer();
        const buffer = await new Promise((resolve, reject) => { // старый Safari обещаний не возвращает
          const p = ctx.decodeAudioData(data, resolve, reject);
          if (p && p.catch) p.catch(reject);
        });
        buffers[name] = { buffer, from: LOOPS[name] ? 0 : lead(buffer) };
        if (asked && asked.name === name) tune();
      } catch { /* без этого звука */ }
    }
    function lead(buffer) {
      const data = buffer.getChannelData(0);
      let i = 0;
      while (i < data.length && Math.abs(data[i]) < 0.01) i++;
      return i < data.length ? Math.max(0, i / buffer.sampleRate - 0.002) : 0;
    }

    // ---------- звук ----------

    function voice(name, volume, loop) {
      const { buffer, from } = buffers[name];
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffer;
      gain.gain.value = VOLUME[name] * volume;
      source.connect(gain);
      gain.connect(bus);
      if (loop) Object.assign(source, { loop: true, loopStart: loop.from, loopEnd: loop.to });
      source.start(0, loop ? loop.from : from);
      return { source, gain, name };
    }
    const cut = (v) => quiet(() => v.source.stop());

    function play(name, volume = 1) {
      if (!name || !on.sounds || !ctx || asleep.size || ctx.state !== 'running') return false;
      const now = clock();
      if (now - (last[name] ?? -1e9) < (name === 'step' ? STEP_GAP : SAME_MS)) return false;
      const ready = (SETS[name] || [name]).filter((n) => buffers[n]);
      if (!ready.length) return false;
      recent = recent.filter((t) => now - t < SAME_MS);
      if (recent.length >= CROWD && !KEY.has(name)) return false;
      return quiet(() => {
        if (voices.length >= VOICES) {
          const old = voices.find((v) => !KEY.has(v.name)) || voices[0];
          voices = voices.filter((v) => v !== old);
          cut(old);
        }
        const fresh = ready.length > 1 ? ready.filter((n) => n !== turn[name]) : ready;
        const pick = fresh[Math.floor(Math.random() * fresh.length)]; // не генератор игры
        const v = voice(pick, volume);
        if (!STEADY.has(name)) v.source.playbackRate.value = 0.94 + Math.random() * 0.12;
        v.source.onended = () => { voices = voices.filter((q) => q !== v); };
        voices.push(v);
        last[name] = now;
        turn[name] = pick;
        recent.push(now);
        return true;
      }, false);
    }

    const swell = (v, from, to, time) => {
      v.gain.gain.cancelScheduledValues(ctx.currentTime);
      v.gain.gain.setValueAtTime(from, ctx.currentTime);
      v.gain.gain.linearRampToValueAtTime(to, ctx.currentTime + time);
    };
    function fadeOut(v, time) {
      swell(v, v.gain.gain.value, 0, time);
      v.source.stop(ctx.currentTime + time + 0.05);
    }

    /* Фон и петля сценки: начать, если пора, или плавно убрать. */
    function tune() {
      quiet(() => {
        if (!ctx) return;
        const name = on.sounds && asked ? asked.name : null;
        if (extra && extra.name !== name) { fadeOut(extra, 0.5); extra = null; }
        if (name && !extra && buffers[name] && ctx.state === 'running' && !asleep.size) {
          extra = voice(name, asked.volume, LOOPS[name]);
          swell(extra, 0.0001, VOLUME[name] * asked.volume, 0.6);
        }
        const still = !!(asked && asked.alone);
        if (still && music) { fadeOut(music, 0.5); music = null; }
        if (on.music && !still && !music && buffers.ambience && ctx.state === 'running' && !asleep.size) {
          music = voice('ambience', 1, LOOP);
          swell(music, 0.0001, VOLUME.ambience, 2);
        } else if (!on.music && music) {
          fadeOut(music, 0.25);
          music = null;
        }
      });
    }

    function loop(name, volume = 1, alone = false) {
      asked = name || alone ? { name, volume, alone } : null;
      tune();
    }

    function set(kind, value) {
      on[kind] = !!value;
      if (prefs && prefs.writeSound) prefs.writeSound(kind, on[kind]);
      if (kind === 'sounds' && !value) { voices.forEach(cut); voices = []; }
      if (value) wake();
      tune();
    }

    function sleep(why, value) {
      if (value) asleep.add(why); else asleep.delete(why);
      if (!ctx) return;
      if (!asleep.size) { resume(); tune(); return; }
      voices.forEach(cut);
      voices = [];
      const p = quiet(() => ctx.suspend());
      if (p && p.catch) p.catch(() => {});
    }

    /* Касание засчитывается, когда палец отпущен. Слушаем всегда: после звонка iPhone ждёт нового касания. */
    if (able && doc && doc.addEventListener) {
      const active = () => { const a = root.navigator && root.navigator.userActivation; return !a || a.isActive; };
      for (const event of ['pointerup', 'touchend', 'click', 'keydown']) doc.addEventListener(event, () => { if (active()) wake(); }, { capture: true, passive: true });
      const hidden = () => sleep('hidden', !!doc.hidden);
      doc.addEventListener('visibilitychange', hidden);
      root.addEventListener('pageshow', hidden);
      root.addEventListener('pagehide', () => sleep('hidden', true));
      hidden();
    }

    return {
      play, loop, wake, set, sleep, is: (kind) => on[kind],
      /* Для проверок. */
      get state() { return { able, version, context: ctx ? ctx.state : 'none', ready: Object.keys(buffers), voices: voices.length, music: !!music, loop: extra ? extra.name : null, asleep: [...asleep] }; },
    };
  }

  return Object.assign(page ? create(page) : {}, { VOLUME, SETS, STRIKE, BREAK, VOICE, LOOP, LOOPS, create });
});
