/* Окружение: сохранение, вибрация, Telegram. Глобал: Platform.
 * Вне Telegram модуль ничего не загружает; любой сбой здесь игру не останавливает. */
(function (root) {
  'use strict';

  const SAVE_KEY = 'dungeon.save';
  const TRIAL_KEY = 'dungeon.trial'; // второй уровень, лагерь: своё место, забег в подземелье не трогает
  const PREF_KEY = 'dungeon.speed';
  const SOUND_KEYS = { sounds: 'dungeon.sounds', music: 'dungeon.music' };
  const BEST_KEY = 'dungeon.best';
  const DIARY_KEY = 'dungeon.diary';
  const SCENES_KEY = 'dungeon.scenes';
  const CASTS_KEY = 'dungeon.casts';
  const FALLEN_KEY = 'dungeon.fallen'; // прошлый герой, ставший Тёмным
  const WIN_KEY = 'dungeon.win';
  const LEVELS_KEY = 'dungeon.levels'; // что пройдено, лучшее по уровням и последний сыгранный
  const SAVE_VERSION = 2;
  const SCRIPT = 'https://telegram.org/js/telegram-web-app.js';
  const COLOR = { header: '#17131a', back: '#08070a' };

  let app = null; // Telegram.WebApp после загрузки

  const quiet = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

  // ---------- сохранение ----------

  /* trial — slot из levels.js: ничего — подземелье, true — лагерь, строка — место следующих уровней. */
  const keyOf = (trial) => (typeof trial === 'string' ? SAVE_KEY + '.' + trial : trial ? TRIAL_KEY : SAVE_KEY);
  /* data: { state, explored, talked }. Возвращает false, если браузер не дал записать. */
  const writeSave = (data, trial) => quiet(() => {
    root.localStorage.setItem(keyOf(trial), JSON.stringify({ v: SAVE_VERSION, ...data }));
    return true;
  }, false);
  const clearSave = (trial) => quiet(() => root.localStorage.removeItem(keyOf(trial)));

  /* Негодное сохранение удаляется и считается отсутствующим. */
  function readSave(trial) {
    const text = quiet(() => root.localStorage.getItem(keyOf(trial)), null);
    if (!text) return null;
    const data = quiet(() => check(JSON.parse(text), trial === true), null);
    if (!data) clearSave(trial);
    return data;
  }

  const itemOk = (item) => !!root.Items.ITEMS[item.id] && Number.isInteger(item.tier) && Number.isInteger(item.plus);
  const gearOk = (hero) => ['sword', 'bow'].includes(hero.kind) && Number.isFinite(hero.gold) &&
    Object.keys(root.Items.SLOTS).every((slot) => hero.gear[slot] === null || itemOk(hero.gear[slot])) &&
    Array.isArray(hero.feats) && hero.feats.every((id) => root.Items.FEATS[id]);
  const choiceOk = (c) => c.options.length > 0 &&
    (c.kind === 'item' ? c.options.every(itemOk)
    : c.kind === 'gift' ? c.options.every((id) => root.Reading.GIFTS[id])
    : c.kind === 'feat' && c.options.every((id) => root.Items.FEATS[id]));

  const campOk = (c, cellOk) => !!c && [c.pot, ...c.allies, ...c.bushes].every(cellOk) && c.allies.length > 0 &&
    [c.pot.lives, c.raid.n, c.raid.inTurns, ...c.allies.map((a) => a.hp)].every(Number.isFinite) && root.CampMap.SIDES.includes(c.raid.side);

  /* Карта лагеря — нынешнего вида? У прежней, большой, местности троп (lands) нет. */
  const campMap = ({ place = 'camp', places = {}, map }) => (place === 'camp' ? map : (places.camp || {}).map);
  const newMap = (state) => Array.isArray((campMap(state) || {}).lands);
  /* Записан лагерь на прежней большой карте: продолжить его нельзя, readSave сочтёт запись негодной. Спрашивать до readSave. */
  const oldTrial = () => quiet(() => { const { state } = JSON.parse(root.localStorage.getItem(TRIAL_KEY)); return !!state.camp && !state.over && !newMap(state); }, false);

  /* Лагерь и локации: у каждого места своя карта, свои кусты и туман. Срез лагеря нужен всегда. */
  function placesOk({ state, fogs = {} }) {
    const { place = 'camp', places = {} } = state;
    const names = Object.keys(root.Rules.CAMP.biomes).concat(root.Rules.CAMP.secret.id, 'camp');
    const sizeOf = (id) => (places[id] ? places[id].map.w * places[id].map.h : -1);
    return newMap(state) && names.includes(place) && (place === 'camp' || !!places.camp) && !places[place] &&
      Object.entries(places).every(([id, q]) => {
        const { w, h, tiles } = q.map;
        const ok = (p) => Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x < w && p.y < h;
        return names.includes(id) && tiles.length === w * h && Number.isFinite(q.turn) && [...q.enemies, ...q.map.objects, ...q.camp.bushes].every(ok) && q.enemies.every((e) => root.Rules.ENEMIES[e.type]);
      }) &&
      Object.entries(fogs).every(([id, f]) => typeof f.explored === 'string' && f.explored.length === sizeOf(id) && Array.isArray(f.noted) && Array.isArray(f.tipped));
  }
  function check(data, trial) {
    const { state, explored } = data;
    const { hero, map, enemies } = state;
    const { w: W = root.MapGen.BASE_W, h: H = root.MapGen.BASE_H } = map;
    const within = (w, h) => (p) => Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x < w && p.y < h;
    const cellOk = within(W, H);
    const ok = data.v === SAVE_VERSION && !state.over && [W, H].every((n) => Number.isInteger(n) && n > 0) && map.tiles.length === W * H &&
      typeof explored === 'string' && explored.length === W * H &&
      [hero.hp, hero.maxHp, hero.level, hero.xp, hero.potions, state.floor, state.rng].every(Number.isFinite) &&
      hero.hp > 0 && [hero, ...enemies, ...map.objects].every(cellOk) &&
      gearOk(hero) && Array.isArray(state.choices) && state.choices.every(choiceOk) &&
      enemies.every((e) => root.Rules.ENEMIES[e.type] && Number.isFinite(e.hp)) &&
      map.objects.every((o) => root.Content.OBJECTS[o.type]) && Array.isArray(map.walls) && Array.isArray(map.rooms);
    if (!ok || (trial && !placesOk(data))) return null;
    const home = trial && state.place && state.place !== 'camp' ? state.places.camp.map : { w: W, h: H }; // котелок и стража — на карте лагеря
    if (trial && !(campOk({ ...state.camp, bushes: [] }, within(home.w, home.h)) && state.camp.bushes.every(cellOk))) return null;
    data.state = root.Combat.adopt(state);
    root.Combat.visible(data.state);
    root.Combat.act(data.state, { type: 'wait' }); // пробный ход: состояние не меняется, но негодное упадёт здесь
    return data;
  }

  const readSpeed = () => quiet(() => root.localStorage.getItem(PREF_KEY), null);
  const writeSpeed = (value) => quiet(() => root.localStorage.setItem(PREF_KEY, value));

  /* Звуки и фон: включены, пока игрок сам не выключил. */
  const readSound = (kind) => quiet(() => root.localStorage.getItem(SOUND_KEYS[kind]), null) !== 'off';
  const writeSound = (kind, on) => quiet(() => root.localStorage.setItem(SOUND_KEYS[kind], on ? 'on' : 'off'));

  /* Лучший результат на этом устройстве: число очков. */
  const readBest = () => { const n = Number(quiet(() => root.localStorage.getItem(BEST_KEY), 0)); return Number.isFinite(n) ? n : 0; };
  const writeBest = (value) => quiet(() => root.localStorage.setItem(BEST_KEY, String(value)));

  /* Успехи по уровням: { last, won: { id: да или нет }, best: { id: число } }. Непонятное в записи отбрасывается. Победы, одержанные раньше самой записи,
   * видны по сценкам победителя; лучший счёт подземелья лежит там же, где всегда. */
  function readProgress() {
    const raw = quiet(() => JSON.parse(root.localStorage.getItem(LEVELS_KEY)), null);
    const part = (name) => { const q = raw && typeof raw === 'object' ? raw[name] : null; return q && typeof q === 'object' ? q : {}; };
    const [wins, bests] = [part('won'), part('best')];
    const seen = readScenes();
    const won = {};
    const best = {};
    for (const { id, most, proofs = [] } of root.Levels.LIST) {
      won[id] = wins[id] === true || proofs.some((film) => !!seen[film]);
      best[id] = !most ? readBest() : won[id] ? most : Number.isInteger(bests[id]) && bests[id] > 0 ? Math.min(most, bests[id]) : 0;
    }
    return { last: raw && root.Levels.get(raw.last) ? raw.last : null, won, best };
  }
  /* Дописать успех: победа и лучшее назад не откатываются. */
  function noteLevel(id, { won = false, best = 0 } = {}) {
    const old = readProgress();
    const next = { last: id, won: { ...old.won, [id]: old.won[id] || won }, best: { ...old.best, [id]: Math.max(old.best[id], best) } };
    if (JSON.stringify(next) !== JSON.stringify(old)) quiet(() => root.localStorage.setItem(LEVELS_KEY, JSON.stringify(next)));
  }

  /* Дневник живёт отдельно от забега: clearSave его не трогает. Битый читается как пустой. */
  const readDiary = () => root.Diary.parse(quiet(() => root.localStorage.getItem(DIARY_KEY), null));
  const writeDiary = (diary) => quiet(() => { root.localStorage.setItem(DIARY_KEY, root.Diary.serialize(diary)); return true; }, false);

  /* Увиденные сценки: { имя: 'sword' | 'bow' } — кем их смотрели. Живут отдельно от забега. */
  const readScenes = () => {
    const seen = quiet(() => JSON.parse(root.localStorage.getItem(SCENES_KEY)), null);
    return Object.fromEntries(Object.entries(seen && typeof seen === 'object' ? seen : {}).filter(([, kind]) => ['sword', 'bow'].includes(kind)));
  };
  const writeScenes = (seen) => quiet(() => root.localStorage.setItem(SCENES_KEY, JSON.stringify(seen)));

  /* Кто был в сценках финала: { имя сценки: состав } — чтобы дневник повторял их такими же. Состав — final-scenes.js. */
  const readCasts = () => {
    const casts = quiet(() => JSON.parse(root.localStorage.getItem(CASTS_KEY)), null);
    return Object.fromEntries(Object.entries(casts && typeof casts === 'object' ? casts : {}).filter(([id, q]) => root.FinalScenes.has(id) && q && typeof q === 'object').map(([id, q]) => [id, root.FinalScenes.cleanCast(q)]));
  };
  const writeCast = (id, cast) => quiet(() => root.localStorage.setItem(CASTS_KEY, JSON.stringify({ ...readCasts(), [id]: cast })));

  /* Прошлый герой: { kind, name, wave, traits, item }. Непонятное в записи отбрасывается, негодная запись удаляется целиком. */
  function readFallen() {
    const text = quiet(() => root.localStorage.getItem(FALLEN_KEY), null);
    if (!text) return null;
    const q = quiet(() => fallenOf(JSON.parse(text)), null);
    if (!q) writeFallen(null);
    return q;
  }
  function fallenOf({ v, kind, name, wave, traits, item }) {
    if (v !== 1 || !['sword', 'bow'].includes(kind)) return null;
    const has = (table, id) => typeof id === 'string' && Object.hasOwn(table, id);
    const small = (n) => Number.isInteger(n) && n >= 0 && n < 100;
    const thing = !!item && has(root.Items.ITEMS, item.id) && small(item.tier) && small(item.plus) && has(root.Items.SLOTS, item.slot);
    return {
      kind, name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : null, wave: small(wave) && wave ? wave : null,
      traits: (Array.isArray(traits) ? traits : []).filter((id) => has(root.Items.FEATS, id)).slice(0, 3),
      item: thing ? { id: item.id, tier: item.tier, plus: item.plus, slot: item.slot } : null,
    };
  }
  /* null — спасён, записи больше нет. */
  const writeFallen = (q) => quiet(() => (q ? root.localStorage.setItem(FALLEN_KEY, JSON.stringify({ v: 1, ...q })) : root.localStorage.removeItem(FALLEN_KEY)));

  /* Победа, чей экран ещё не показан: забег уже стёрт, а перед экраном идёт сценка. null — убрать. */
  const writeWin = (win) => quiet(() => (win ? root.localStorage.setItem(WIN_KEY, JSON.stringify(win)) : root.localStorage.removeItem(WIN_KEY)));
  function readWin() {
    const win = quiet(() => JSON.parse(root.localStorage.getItem(WIN_KEY)), null);
    const ok = quiet(() => win.result === 'win' && !!root.Texts.ENDINGS[win.ending] && ['sword', 'bow'].includes(win.kind) &&
      [win.floor, win.level, win.turn, ...['gold', 'floors', 'foes', 'total'].map((k) => win.score[k])].every(Number.isFinite), false);
    if (win && !ok) writeWin(null);
    return ok ? win : null;
  }

  // ---------- вибрация ----------

  const BUZZ = {
    tap: ['impactOccurred', 'light', 12], hit: ['impactOccurred', 'medium', 25], hurt: ['impactOccurred', 'heavy', 45],
    good: ['notificationOccurred', 'success', [20, 40, 20]], bad: ['notificationOccurred', 'error', [60, 50, 90]],
  };
  function buzz(kind) {
    const [method, style, pattern] = BUZZ[kind];
    quiet(() => {
      if (app && app.HapticFeedback) app.HapticFeedback[method](style);
      else if (root.navigator.vibrate && root.navigator.userActivation && root.navigator.userActivation.hasBeenActive) root.navigator.vibrate(pattern);
    });
  }

  // ---------- Telegram ----------

  function initTelegram() {
    if (!/tgWebApp(Data|Platform)=/.test(root.location.hash + root.location.search)) return;
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => quiet(connect);
    script.onerror = () => {}; // без моста игра работает как обычная страница
    document.head.append(script);
  }

  function connect() {
    app = root.Telegram && root.Telegram.WebApp;
    if (!app) return;
    const call = (name, ...args) => quiet(() => { if (typeof app[name] === 'function') app[name](...args); });
    call('ready');
    call('expand');
    call('disableVerticalSwipes'); // иначе перетаскивание карты сворачивает окно
    call('setHeaderColor', COLOR.header);
    call('setBackgroundColor', COLOR.back);
    call('setBottomBarColor', COLOR.header);
    const style = document.documentElement.style;
    const insets = () => {
      const a = app.safeAreaInset || {};
      const b = app.contentSafeAreaInset || {};
      for (const side of ['top', 'bottom', 'left', 'right']) {
        style.setProperty('--tg-' + side, ((a[side] || 0) + (b[side] || 0)) + 'px');
      }
    };
    insets();
    for (const event of ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged']) call('onEvent', event, insets);
    for (const [event, on] of [['activated', false], ['deactivated', true]]) call('onEvent', event, () => { if (root.Sound) root.Sound.sleep('inactive', on); if (root.Scenes) root.Scenes.pause(on); });
  }

  root.Platform = { writeSave, readSave, oldTrial, clearSave, readSpeed, writeSpeed, readSound, writeSound, readBest, writeBest, readProgress, noteLevel, readDiary, writeDiary, readScenes, writeScenes, readCasts, writeCast, readFallen, writeFallen, readWin, writeWin, buzz, initTelegram, SAVE_KEY, TRIAL_KEY, LEVELS_KEY, SAVE_VERSION };
})(window);
