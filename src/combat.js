/* Пошаговый бой: createRun(seed, { kind, map, floor }) → состояние, act(state, action) → { state, events }.
 * Чистая логика: без DOM, часов и Math.random. Вход не меняется, состояние целиком пишется в JSON.
 * Браузер: глобал Combat (подключать после content, mapgen, camp-map, story, rules, feats, items, bosses, movers, ai, elites, camp, reading). Node: require('./combat.js').
 *
 * Ещё наружу: visible(state) — видимые клетки; canAttack(state, x, y) — достанет ли удар или выстрел до врага
 * (замаскированный мимик врагом не считается); canUse(state, slot, x, y) — примет ли действие use;
 * aim(state, x, y) — будет ли удар или выстрел по врагу с помехой: { adv: -1|0|1, minus?, plus? } или null;
 * canProbe(state, x, y) — можно ли издали проверить ударом клетку, где стоит
 * сундук, дверь или шкаф: для мимика и настоящего предмета ответ одинаков; adopt(state) — сохранение под нынешние числа вещей;
 * score(state) → { gold, floors, foes, ending, total };
 * marks(state) → { foes: [{ id, x, y }], clues: [{ what: crack|mimic, x, y }] } — что отметить чертам watchful и delver (feats.js);
 * canStep(state, from, to) — шагнёт ли герой с клетки from на соседнюю to: угол открыт, пол свободен (яма — нет, ей нужен confirm);
 * bridge(state, x, y) → { cells, to } | null — какой мост ляжет, если толкнуть колонну на x, y;
 * isNear(state, a, b) — соседи ли клетки для удара, толчка и обыска: рядом по 8 направлениям и угол не закрыт;
 * sweep(state) → null или { targets: [{ id, x, y, via, risky }], blows, plain } — кого можно ударить остатком хода: via — клетка, куда герой сперва
 * шагнёт (null — достаёт отсюда), risky — там огонь, ловушка или объявленный удар, а другой клетки нет; blows — сколько ударов в запасе;
 * plain — без черты «Размах»;
 * heroStats(state) → { str, dex, con, proficiency, ac, hit, damage: [n, граней, прибавка], range, attacks } для экрана героя.
 *
 * ДЕЙСТВИЯ { type, ... } — координаты клетки этажа, соседство по восьми сторонам.
 * Наискось нельзя, если хотя бы одна из двух боковых клеток — стена либо обе заняты преградой (invalid, reason corner).
 * Расстояние везде — max(|dx|, |dy|). Стороны (facing, Combat.DIRS8): 0 вверх, 1 вправо, 2 вниз, 3 влево,
 * 4 вверх-вправо, 5 вниз-вправо, 6 вниз-влево, 7 вверх-влево; Combat.DIRS — первые четыре:
 *   move {x,y}          шаг; в сундук — открыть; в шкаф и клетку — обыскать (один раз); в рычаг — потянуть;
 *                       в сдающегося Гаррика — принять сделку; в яму — только с confirm: true
 *   attack {x,y}        удар по любой соседней клетке (существо, труп — сжечь, нора — завалить, рычаг — потянуть,
 *                       дверь — выбить, колонна — обрушить, ящик, урна и бочка — разбить);
 *                       лук и копьё достают врага дальше, см. canAttack. Издали бьют и по сундуку, двери, шкафу (canProbe):
 *                       мимик раскрывается с критом, обычный предмет цел, а ход потрачен (message arrow_wasted)
 *   push {x,y}          толкнуть существо, ящик, бочку с маслом, жаровню или колонну. Толчок удался — в том же ходу один шаг (hero.freeStep):
 *                       принимаются только move на клетку, куда можно встать (яма — с confirm), и wait — остаться;
 *                       прочее — invalid, reason step_only. Враги ходят после шага. Шага нет, если состязание проиграно,
 *                       цель не сдвинуть, шагать некуда или держат
 *             Убил, а удары или стрелы хода ещё есть (атаки по уровню, вторая рука, удачная вторая стрела) — игра ждёт выбора новой цели
 *                       (hero.sweep), враги не ходят. Принимаются attack по цели из sweep(state).targets и wait — закончить; прочее — invalid,
 *                       sweep_only. Удары идут по цели, пока она стоит. Убил — новый выбор, остаток цел; не убил или целей нет — ход кончился.
 *                       Черта cleave («Размах») сверх того: удар за каждое убийство и один шаг за ход — attack по дальней цели (герой сам
 *                       шагнёт и ударит) или move на свободную клетку рядом; отказы ещё sweep_step (шаг истрачен) и cursed
 *   choose {index, mode} ответ на state.choices[0]; для вещи mode: equip | upgrade | gold (см. Items.modes).
 *                       Хода не тратит. Пока choices не пуст, остальное — invalid, reason choice
 *             secondWind      лечит; если на виду бодрый враг или стоять опасно — в том же ходу один шаг, как после push
 *   wait, potion, secondWind, rest (рядом с костром), descend (на лестнице; на открытом выходе — конец забега)
 *   actionSurge         ход не тратит: следующее действие пройдёт без ответа врагов
 *   use {slot, x?, y?}  применить надетую вещь (см. Items.uses); x, y — клетка врага для вещей с use: target.
 *                       Хода не тратят janus и bloodpact; после ramshield и pusher — шаг, как после push.
 *                       Можно ли — canUse(state, slot, x, y)
 *   read {x,y}          прочитать записку на столе или книгу в шкафу рядом (object.note); отказы: nothing_to_read, watched — враги в погоне
 *   stance              включить или выключить черту-переключатель (Feats.toggle(hero)); хода не тратит
 *
 * СОСТОЯНИЕ, важное экрану:
 *   hero: kind sword|bow, gold, gear { weapon, offhand, armor, amulet, ring } (вещь или null), feats [id],
 *         ac (с вещами, но без прибавок против дальних атак), secondWind — счётчик (с 8 уровня 2 на отдых),
 *         rerolls — остаток перебросов «Везучего» на этаже, staggered — следующая атака с помехой,
 *         freeStep — ждём шаг после толчка, «Отскока» или «Второго дыхания» (если есть и choices, сперва выбор)
 *         sweep — null или { step, plain?, left?, arrow?, off?, hush?, spring? }: остаток ударов ждёт цель (если есть и choices, сперва выбор).
 *           plain — черты «Размах» нет; step — цел ли её единственный шаг хода; left — сколько ударов хода осталось, arrow — не пущена удачная
 *           вторая стрела, off — не нанесён удар второй рукой, hush — ход пока тихий, spring — после ударов положен «Отскок»
 *         charges { слот: остаток } — нет записи, значит полные; mark — номер помеченного врага (vendetta) или null;
 *         pact — следующее попадание усилено (bloodpact); spores, unseen — сколько ходов ещё держатся споры и дым кольца;
 *         veilAt — с какого хода снова действует wavercloak; steps — счёт шагов turtleshell в бою (lag − 1 — следующий пропадёт)
 *   враг: staggered — следующая атака с помехой; pinned — пропустит следующий шаг; open — открыт: по нему бьют
 *         с преимуществом, ближайший ход он пропустит; low — щит опущен (защита как сбоку) до своего хода; rally — { left } или null: ранен и бежит за подмогой
 *         traits: [id] — случайные особенности (Content.TRAITS: name, one, many, about, answer), нет поля — нет и их; врождённые
 *         по виду — Content.INNATE. bare — броня «Бронированного» сорвана; steadied — «Стойкий» уже погасил толчок.
 *         Имя с приставкой — titleOf(враг), то же имя стоит в who и target бросков
 *         wound, woundLeft — урон раны и сколько ходов ещё; fear — сколько ходов бежит от героя
 *         мимик: disguised — под чем скрыт сейчас (null — раскрыт), disguise — его вид; bared — уже раскрывался, крита за внезапность больше нет;
 *         shut — захлопнулся: защита от дальних атак +4; swallowed — { item, effect } у сундука: вещь и готовая строка, что она ему даёт
 *         (до раскрытия не показывать!); spores — сколько ходов на нём споры: удары по нему с помехой
 *   hero.wound, woundLeft — рана от мимика или Пряхи, woundBy — вид ранившего; у fires и acid то же поле by: вид врага, который поджёг или разлил.
 *     Без поля — сам герой, случай или старое сохранение: огонь и лужа ничьи; hero.scared — сколько ходов атаки героя с помехой
 *   swollen — раздутые тельца едких личинок [{ id, x, y, at, cells }]: at — ход, когда раздулось, cells — кого заденет; клетку не занимают
 *   lurkers — исчезнувшие мимики-двери; экрану про них знать не положено
 *         Крючник, Налётчица, «Зоркий» — поля в шапке movers.js; Налётчица после отскока open два хода героя подряд;
 *         shown — выдал себя выстрелом из темноты: пока shown >= turn, его клетка есть в visible(state) и лук достаёт до неё с любого расстояния
 *         brood — номер призвавшего (награды нет); fresh — только вышел, первый ход пропустит
 *   map.bridges: [ { from, to, cells } ] — упавшие колонны поперёк пропасти: cells — её клетки, теперь это пол (map.tiles); from — где стояла
 *         колонна (щебень), to — другой берег. Нет поля — мостов нет (и старое сохранение)
 *   goo: [ { x, y, left } ] — вязкие лужи клейких личинок: первая попытка выйти тратит ход (message stuck), вторая удаётся;
 *         mired у героя или врага — уже выдирается, следующий шаг выйдет
 *   acid: [ { x, y, left } ] — едкие лужи Алхимика: урон в конце хода всем, кто в них стоит (cause acid_pool)
 *   враг: aloft — Пряха на потолке: не достать (invalid, reason aloft); sick — больная крыса, след Алхимика на 4 этаже
 *   smoke: [ { x, y, left } ] — дым Гаррика: удары и выстрелы героя с помехой, если в дыму он сам или цель
 *   choices: [ { kind: item, from: chest|elite|boss|mimic, options: [вещь] } | { kind: feat, level, options: [id] } ]
 *   exitOpen — выход map.exit открыт; map.secret.open; foes — счёт убитых; object.searched — шкаф, клетка обысканы
 *
 * Второй уровень: state.camp, действия post, brew, drink_tea, call и их события, exits(state) и finds(state) — docs/camp-trial.md и шапка camp.js;
 *   canPost(state, ally, x, y) — примет ли приказ post; visible там общее: герой, стражники на ногах, дракошка.
 *   jump {x,y} — перепрыгнуть провал шириной ровно в клетку: по прямой или наискось на свободную клетку за ним; один ход, без броска. Отказы, ход цел: jump_far, jump_held,
 *   jump_mired, jump_dizzy (hero.clumsy: сбит с толку, в лагере и локациях проходит за один ход). jumps(state) → [{ x, y, over: {x,y} }] — куда дотянется; сбитому с толку откажет сам прыжок.
 *   refusal(state, type) — почему действие без цели (drink, breath, call…) сейчас невозможно; null — можно. Без хода врагов;
 *   canCall(state) — можно ли позвать дракошку; lures(state) → [{ id, x, y, left }] — кто из налётчиков греется у жаровни x, y (left — ходов до того,
 *   как опрокинет) или свернёт к ней, если его не отвлечёт защитник (left: null); вне лагеря — [].
 * Поля черт третьего выпуска — шапка feats.js; их события — docs/feats-events.md.
 *
 * СОБЫТИЯ { kind, ... } идут в порядке показа. who/target — 'hero', 'dragon', номер врага (enemy.id)
 * или строка-источник ('fire', 'spikes', 'fall', 'infection', 'barrel', 'collide').
 *   invalid   { reason, x?, y? }                 действие невозможно, ход не потрачен. Причины: over, choice, step_only, no_choice,
 *             bad_choice, not_adjacent, corner (угол не срезать), out_of_range, no_sight, no_target, searched, lever_used, exit_closed, wall,
 *             chasm, pit, enemy, npc, dragon, spent, full_hp, no_potion, low_level, no_campfire, campfire_used,
 *             hunted, no_stairs, unknown_action или тип предмета-преграды; у use ещё no_use (в слоте нечего применять),
 *             no_charges, heavy (не сдвинуть); cursed — madaxe не даёт отойти от врага
 *   roll      { side, purpose, who, target, whoId, targetId, die, rolls, bonus, total, ... }  БРОСОК КОСТЕЙ
 *             side — hero|enemy; who/target — имена по-русски для показа, whoId/targetId — ссылки
 *             как в остальных событиях ('area' — удар по площади).
 *             Бросок d20: ещё vs, outcome и used (взятое число: два в rolls — преимущество или помеха);
 *               purpose attack → crit|hit|miss; у атаки героя minus и plus — причины помехи и преимущества, когда они есть:
 *               minus: far (дальше чистой дистанции лука), close (враг вплотную мешает стрелять), smoke, scared, spores, staggered; plus: marked, open.
 *               Гасят друг друга: помеха — если minus больше;
 *               save, check, dodge → success|fail;
 *               dodge — враг увёртывается от стрелы (идёт после попадания в attack): success — damage не будет;
 *               у check поле check: escape (вырваться) | contest (толчок: два события подряд).
 *             Кости: ещё count; purpose damage | heal; у кости лечения на отдыхе hitDie: true
 *   roll      { what: oil_barrel, from, to, path, hit, target }  БОЧКА КАТИТСЯ. Отличие от костей: есть path, нет purpose.
 *             path — пройденные клетки без начальной (пусто — разбилась на месте), to — последняя из них или from;
 *             hit: enemy|hero|wall|object|fire|pit|none; target — номер врага, 'hero', тип предмета или null.
 *             Бочку запускает и враг: замах громилы, таран, цепь; тогда её содержимое пропадает
 *             Личинок бочка давит насквозь: их клетки в path, дальше damage cause barrel.
 *             После hit pit и none события break нет: упала в яму или встала целой перед NPC
 *   Чтение (docs/reading-wiring.md, раздел 5): note_found { x, y, id }, roll check: read, read { x, y, id, outcome }, effect { id, left, replaced },
 *             effect_end { id }, gift { id, plan?, hp?, maxHp? }; в choices — { kind: gift, options: [id] }; state.reading; hero.vigor — здоровье от дара
 *   feat_used { feat, who?, ... }                черта сработала; у бросков атаки героя feats: [id] — какие черты в нём действуют
 *   free_step { }                                после толчка, «Отскока» или «Второго дыхания» можно сделать шаг
 *   sweep     { step, blows }                    убил, удары ещё есть: можно выбрать следующую цель, step — цел ли шаг «Размаха», blows — сколько ударов
 *   shift     { what: crate, from, to, fell }    ящик сдвинут; fell — упал в яму и исчез
 *   tip       { x, y, cells }                    жаровню опрокинули: угли на cells (дальше damage, break crate с добычей, fire); на её месте щебень
 *   topple    { from, cells }                    колонна упала на cells (дальше damage); на её месте обломок (break column)
 *   bridge    { from, to, cells }                колонна достала до другого берега: сразу после topple и break column; cells — теперь пол,
 *             на месте колонны не обломок, а щебень
 *   swap      { who, target, from, to, success } обмен местами: who встал с from на to, target ('hero' или номер врага) — с to на from.
 *             success: false — герой устоял, все на местах. Событий move при обмене нет. Перед swap — два roll contest,
 *             у шамана со своим бойцом и у врага с личинкой (она пропускает своих) бросков нет. После обмена у героя всегда есть ход до удара по области
 *   swell     { x, y, cells, in: 1, from? }      тельце убитой едкой личинки раздулось: лопнет сразу после следующего хода героя и ранит всех
 *             на cells. Приходит снова, если отсрочка продлена (шаг героя пропал) или тельце сдвинули: from — где лежало
 *   swell_gone { x, y }                          тельце столкнули в яму или пропасть, взрыва не будет
 *   burst     { who, x, y }                      тельце лопнуло, дальше damage cause acid всем вплотную
 *   goo { cells }  goo_out { cells }             вязкая лужа появилась, высохла
 *   cocoon    { who, x, y }                      личинка окуклилась (type теперь cocoon, cd — ходов до жука)
 *   hatch     { who, x, y }                      из кокона вышел жук (type теперь beetle, номер прежний)
 *   strip     { who }                            с «Бронированного» сорвало броню
 *   fumble    { who, cause, effect, x?, y? }     критический провал, единица на кубике. cause: attack|push|resist|escape|save|dodge.
 *             effect: stagger — следующая атака с помехой; stray — стрела ушла дальше и попала в клетку x,y (у героя ещё и
 *             помеха); redirect — удар достался своему в x,y; guard_down — щит опущен; open — открыт; no_wall — призрак ход
 *             не уйдёт в стену; tangled — ход без приёмов цепью; recoil — толкавший отступил; far — отлетел на клетку дальше;
 *             escape — следующая попытка вырваться с помехой; full — полный урон от области и помеха
 *   collide   { who, into: wall|object|enemy, x, y, target }  толкнули в преграду x,y; target — номер врага, тип предмета
 *             или null. Дальше обычные damage, break, fire; в клетку разбитого ящика, урны, бочки — move how: pushed
 *   stagger   { who }                            следующая атака who с помехой
 *   pin       { who }                            пропустит следующий шаг (черта pinning)
 *   attack    { who, target, style: melee|shoot, from, to, what? }  замах перед броском; what: book — шкаф-мимик бросил книгу (damage cause book)
 *   damage    { target, amount, hp, cause, who, by } урон врагу от героя: cause — id оружия, blade (клинок лучника), dagger,
 *             fire, splitbow, thorns, reflect (стрела вернулась), barrel, collide, cold, wound, pact, throwshield, blackarrow
 *   heal      { target, amount, hp, cause, who } cause: potion, second_wind, rest, blood, eat, shaman, leech, phoenix (мимик встал снова)
 *   move      { who, from, to, how: walk|pushed|pulled|leap|burrow|blink|dash }   leap — прыжок босса; burrow — Мать Крыс
 *             ушла в нору и вышла из другой либо прорыла ход к стрелку (дальше spawn крыс); blink — Микроб между заражёнными клетками; dash — рывок по прямой: таран
 *             Матери, отскок босса и Гаррика, ответ врага на второй толчок подряд
 *   turn { who, facing }  0 вверх, 1 вправо, 2 вниз, 3 влево
 *   push      { who, target, to, success, steady? }  steady — толчок погасил «Стойкий», success: false.
 *                  pull { who, target, from, to }
 *             success: true бывает и без move: to занята преградой, дальше идёт collide
 *   fall      { who, x, y }                       floor { floor, by: stairs|fall }
 *   death     { who, type, x, y, cause }          corpse { id, x, y, type }
 *   revive    { item: phoenix, hp }               феникс спас героя: death нет, у вещи теперь spent: true
 *   corpse_gone { id, x, y, cause: eaten|burned } eat { who, corpse, x, y }
 *   notice    { who, x, y }  lost { who }  hear { who, x, y }  noise { x, y, radius, cause }
 *   telegraph { who, attack, cells, in, from? }  in — через сколько ходов. attack: smash громила, lightning шаман,
 *             Пряха: web, sting, drop; Алхимик: flask_acid, flask_fire, flask_smoke (from — откуда бросок); их события — docs/bosses-events.md;
 *             chain, spin, brazier_throw, leap босс (from — клетка жаровни, которую он бросит), charge Мать Крыс,
 *             knives Гаррик, spit Микроб, tongue мимик (дальше damage cause tongue, pull, move how: pulled, grab либо opening),
 *             hook Крючник, pounce Налётчица (cells — одна клетка, где стоял герой), aim «Зоркий» из темноты (from — его клетка: там горят глаза), dragon_fire дракошка. Объявлено разом не больше двух, не считая дракошки
 *   strike    { who, attack, cells }              телеграфированный удар состоялся. Дальше: leap — move how: leap (кроме
 *             случая, когда сесть некуда), break разбитой мебели (what — любой тип предмета), damage, opening;
 *             charge — move how: dash, потом collide или damage; brazier_throw — break { what: brazier } на from, fire;
 *             pounce — move how: leap, потом attack и отход dash либо opening; прыжок сорван — ничего;
 *             hook — move how: dash (промах — opening; яма и конец линии над пропастью — fall, death; масло — fire и damage), потом attack; aim — glimpse, attack style: shoot,
 *             а если герой ушёл с линии, после strike ничего нет;
 *             spit — infect. damage героя: cause — имя приёма (lightning, chain, spin, leap...), у smash — brute
 *   opening   { who }                             открыт для удара (e.open): промах громилы, прыжок босса, таран в преграду
 *   glimpse   { who, x, y }                       «Зоркий» выстрелил из темноты: клетка видна до конца следующего хода героя
 *   smoke     { cells }  smoke_out { cells }      дым появился, рассеялся
 *   flee      { who, x, y }                       раненый одиночка побежал за подмогой; добежал — noise cause: rally
 *   summon    { who, what: chains|sack, cells: [{ x, y, type }], in }  босс зовёт мелочь: chains — «Звон цепей» Палача, выйдут из решёток,
 *             sack — мешок Гаррика; через in ходов — spawn с cause chains|sack (место может сдвинуться, если занято). Пока ждём — враг.summon { what, at }
 *   scatter   { who, x, y }                       Гаррик сдался: его крыса убежала (без death и трупа)
 *   spawn     { who, type, x, y, cause: burrow|split|story|chains|sack }  split { who, into, hp }
 *   reveal    { who, x, y, crit }                 мимик раскрыт; crit — первым ударил герой
 *   artifact  { who, item, effect }               сразу после первого reveal мимика-сундука: item — вещь, effect — готовая строка, что она даёт
 *   vanish    { who }                             раскрытая дверь-мимик исчезла; о новом её месте события нет
 *   grab, release { who, target }                 buff { who, target, turns }
 *   phase     { who, id }                         босс сорвался с цепей
 *   steal, escape { who, item, count }            offer { who }  deal { who, accepted }
 *   loot      { item: potion|gold, count, from, x, y }  from — тип предмета или врага, melt — переплавка
 *   offer_choice { choice }                       в очередь state.choices встал выбор
 *   equip, upgrade { slot, item }                 feat { id }
 *   use       { slot, item, x?, y? }              вещь применена (item — вещь целиком, у janus уже переключённая: item.on — защита)
 *   mark      { who }  wound { who, turns }  fear { who, turns }  метка vendetta, рана ragged, бегство от terrorskull
 *   open      { x, y }  сундук                    search { x, y, what: bookshelf|cage }
 *   secret    { lever, entry }                    рычаг потянули, вход в тайник открыт
 *   exit      { x, y }                            босс убит, выход открыт
 *   door      { x, y, how: open|broken, who }     break { x, y, what }
 *   spill     { cells }                           на клетках появились лужи масла (oil_puddle)
 *   fire      { cells }  fire_out { cells }       infect { cells }  cleanse { cells }
 *   levelup   { level, hp, maxHp }                rest { type: short|long }
 *   item      { item: medicine }                  story { id: sick|secret_boss }
 *   message   { id, ... }                         прочее: surge, nothing_found { x, y, what }, attack_empty, immune,
 *             arrow_wasted { x, y, what } — удар издали пришёлся в обычный сундук, дверь или шкаф,
 *             shove_blocked { who | what }, held, no_target, deal_expired, boss_dead, luck { tier } — удача выросла,
 *             stuck { who } — увяз, ход потрачен, lucky { left } — переброс, pinned { who } — шаг пропущен, resisted { cause } — амулет снял весь урон,
 *             mimic_shut { who } — захлопнулся, mimic_spores, mimic_fear { who, turns } — разовые свойства мимика: атаки героя с помехой,
 *             dodged { left } — dodger, caught { who, amount } — catcher погасил столько урона, beheaded { who } — крит lastword,
 *             stumble — turtleshell съел шаг, cloud_out { what: spores|smoke } — облако рассеялось (smoke — и от удара героя)
 *   Элиты третьего выпуска: snare, snare_set, snare_off, echo, vigil, vigil_off, feast, grow, leave, keg — docs/elites-events.md
 *   end       { result: win|lose, ending: left|sick|cured|null, cause, score } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./content.js'), require('./mapgen.js'), require('./story.js'),
      require('./rules.js'), require('./ai.js'), require('./items.js'), require('./feats.js'), require('./reading.js'), require('./elites.js'), require('./camp-map.js'), require('./camp.js'), require('./biomes.js'), require('./places.js'), require('./camp-items.js'), require('./wild-foes.js'));
    for (const name of ['wilds', 'forest', 'glass', 'chapel', 'quarry', 'outpost', 'nest']) require('./biome-' + name + '.js');
  } else root.Combat = factory(root.Content, root.MapGen, root.Story, root.Rules, root.AI, root.Items, root.Feats, root.Reading, root.Elites, root.CampMap, root.Camp, root.Biomes, root.Places, root.CampItems, root.WildFoes);
})(typeof self !== 'undefined' ? self : this, function (Content, M, Story, R, AI, Items, Feats, Reading, Elites, CampMap, Camp, Biomes, Places, CampItems, WildFoes) {
  'use strict';

  const { Foes } = Biomes.kit; // Новобранец и Мимик-попутчик: camp-foes.js
  const ZoneFx = Biomes.fx; // эффекты локаций: чей сейчас, решает biomes.js
  const { WALL, FLOOR } = M;
  const { CHASM, DIRS, DIRS8, STEP, dist, near, around, cell, point } = AI;
  let W, H, N; // размер нынешней карты; его ставит мир, см. World
  M.onSize((w, h) => { W = w; H = h; N = w * h; });
  const { OBJECTS } = Content;
  const UNAWARE = new Set(['sleep', 'patrol', 'return', 'investigate', 'search']);
  const HUNTING = new Set(['chase', 'search']);
  const ELITE = new Set(['rat_mother', 'garrick', ...Elites.TYPES]);
  const NAMES = {
    hero: 'Герой', dragon: 'Дракошка', area: 'Все на клетках', fire: 'Огонь', spikes: 'Шипы',
    fall: 'Падение', infection: 'Зараза', barrel: 'Бочка', collide: 'Столкновение', acid: 'Едкая слизь', snare: 'Капкан', acid_pool: 'Едкая лужа',
    ...Camp.NAMES, ...ZoneFx.NAMES, ...Camp.Final.NAMES,
  };
  const xy = (p) => ({ x: p.x, y: p.y });

  const bonusOf = (level) => R.HERO.proficiency[level];
  /* hero.sweep: step есть всегда, прочие поля — только когда не пусты. */
  const chainOf = ({ step, ...rest }) => ({ step: !!step, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v)) });
  const { strOf, dexOf, mainOf } = Items; // главная характеристика — сила воина, ловкость лучника
  const HEAVY = new Set(['mimic', 'tree_mimic', 'boss', 'spinner', 'ghost', 'cocoon']); // не сдвинуть
  const SEARCHABLE = new Set(['bookshelf', 'cage']);
  const FRAGILE = new Set(['crate', 'urn']);
  const has = (hero, feat) => hero.feats.includes(feat);
  const clamp = (n) => Math.max(-1, Math.min(1, n)); // преимущество и помеха гасят друг друга
  const STRIPS = new Set(['collide', 'barrel', 'column']); // срывают броню; жаровня — в tipBrazier
  /* Имя с приставками особенностей: «Увёртливый скелет-лучник». */
  function titleOf(e) {
    const { name: kind } = Content.ENEMIES[e.type] || Content.MARKERS[e.type];
    const name = e.sick ? 'Больные ' + kind.toLowerCase() : kind; // след Алхимика
    if (!e.traits || !e.traits.length) return name;
    const words = e.traits.map((id) => Content.TRAITS[id][e.type === 'rats' ? 'many' : 'one']);
    const full = [...words, name].join(' ').toLowerCase();
    return full[0].toUpperCase() + full.slice(1);
  }
  const statsOf = (e) => (e.bit ? R.MICROBE_BIT : AI.Movers.keen(e) ? AI.Movers.keenStats(e) : e.hard ? Camp.hardStats(e) : R.ENEMIES[e.type]);

  // ---------- мир: состояние плюс быстрые таблицы клеток на время одного действия ----------

  class World {
    constructor(state) {
      M.useMap(state.map);
      this.s = state;
      this.events = [];
      this.index();
    }

    index() {
      const { map, enemies, hero } = this.s;
      this.tiles = map.tiles;
      this.obj = new Array(N).fill(null);
      this.who = new Array(N).fill(null);
      for (const o of map.objects) this.obj[cell(o)] = o;
      for (const p of [map.npc, map.dragon]) if (p) this.who[cell(p)] = p;
      for (const e of enemies) this.who[cell(e)] = e;
      this.who[cell(hero)] = hero;
      this.fire = new Uint8Array(N);
      this.infected = new Uint8Array(N);
      for (const f of this.s.fires) this.fire[cell(f)] = 1;
      for (const f of this.s.infection) this.infected[cell(f)] = 1;
      this.anyFire = this.s.fires.length > 0;
      this.goo = new Uint8Array(N);
      for (const f of this.s.goo || []) this.goo[cell(f)] = 1; // в старых сохранениях луж нет
      for (const o of map.objects) if (o.type === 'web_floor') this.goo[cell(o)] = 1;
      for (const f of this.s.acid || []) this.infected[cell(f)] = AI.Bosses.ACID;
      this.anyGoo = !!this.s.goo && this.s.goo.length > 0;
      Elites.index(this);
      Camp.index(this);
      ZoneFx.index(this);
      this.fov = null;
      this.strikers = new Set();
      this.fought = false;
      this.moved = false; // сменился этаж
      this.sweeping = null; // убил, и удары ещё есть: цепочка для hero.sweep
      this.sprung = false; // попал вплотную: положен «Отскок»
      this.guarded = false; // «Страж» уже ударил
      this.halted = null; // кого он остановил
      this.scared = null; // кто бежит от ужаса
    }

    emit(event) { this.events.push(event); }

    /* Что дают вещи; пересчитывается, когда их меняют. */
    get gear() { return this.worn || (this.worn = Items.stats(this.s.hero)); }
    /* Действие прочитанных записок. */
    get mind() { return Camp.mind(this.s, Reading.bonuses(this.s.reading || Reading.fresh())); } // и чая, если это лагерь
    /* С какого расстояния герой заметен тому, кто его ещё не преследует (для ai.js). */
    get noticeRange() { return this.s.hero.unseen > 0 ? -1 : this.gear.notice === null ? Infinity : this.gear.notice; }
    /* После смены вещи или характеристик: здоровье и защита. */
    refit(change) {
      const { hero } = this.s;
      const before = this.gear.hp;
      change(hero);
      this.worn = null;
      const add = this.gear.hp - before;
      hero.maxHp += add;
      hero.hp = add > 0 ? hero.hp + add : Math.min(hero.hp, hero.maxHp);
      hero.ac = this.gear.ac;
    }

    // ----- случайность и броски -----

    next() {
      const a = this.s.rng = (this.s.rng + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    int(lo, hi) { return lo + Math.floor(this.next() * (hi - lo + 1)); }
    chance(p) { return this.next() < p; }
    pick(list) { return list[Math.floor(this.next() * list.length)]; }

    /* adv: 1 — преимущество, -1 — помеха. */
    throwD20(bonus, adv = 0) {
      const rolls = adv ? [this.int(1, 20), this.int(1, 20)] : [this.int(1, 20)];
      const used = adv < 0 ? Math.min(...rolls) : Math.max(...rolls);
      return { die: 'd20', rolls, used, bonus, total: used + bonus };
    }
    emitRoll(who, target, purpose, rest) {
      const side = who === 'hero' || who === 'dragon' || Camp.ours(who) ? 'hero' : 'enemy';
      this.emit({
        kind: 'roll', side, who: this.nameOf(who), target: this.nameOf(target),
        whoId: who, targetId: target, purpose, ...rest,
      });
    }
    nameOf(id) {
      if (NAMES[id] || Biomes.NAMES[id]) return NAMES[id] || Biomes.NAMES[id];
      const e = this.s.enemies.find((q) => q.id === id);
      return e ? titleOf(e) : '';
    }
    /* Неудачный d20 «Везучего» перебрасывается сам. */
    reroll(who) {
      const { hero } = this.s;
      if (who !== 'hero' || !(hero.rerolls > 0)) return false;
      hero.rerolls--;
      this.emit({ kind: 'message', id: 'lucky', left: hero.rerolls });
      return true;
    }
    attackRoll(who, target, bonus, vs, adv = 0, critFrom = 20, why = {}) {
      const asked = adv;
      if (target === 'hero') adv = clamp(adv - Math.max(Items.hinder(this, who), CampItems.choked(this, who)));
      else if (this.s.camp) adv = clamp(adv - CampItems.choked(this, who)); // облачко мешает бить и стражу
      const r = this.throwD20(bonus, adv);
      let outcome = r.used >= critFrom ? 'crit' : r.used > 1 && r.total >= vs ? 'hit' : 'miss';
      if (outcome === 'crit' && target === 'hero' && this.gear.tempered) outcome = 'hit';
      const parried = target === 'hero' && outcome === 'hit' ? Feats.parry(this, r.total, vs) : 0;
      if (parried) outcome = 'miss';
      this.emitRoll(who, target, 'attack', { ...r, vs: vs + parried, outcome, ...why });
      if (parried) Feats.tell(this, 'parry', { who });
      if (target === 'hero' && outcome !== 'miss' && Feats.again(this, who)) return this.attackRoll(who, target, bonus, vs, asked, critFrom, why);
      if (outcome === 'miss' && this.reroll(who)) return this.attackRoll(who, target, bonus, vs, adv, critFrom, why);
      this.scored = r.total;
      this.natural = r.used; // единица — критический провал, разбирает вызвавший
      if (this.s.camp && typeof target === 'number') Foes.blow(this, target);
      return outcome;
    }
    check(who, target, purpose, bonus, vs, extra = {}) {
      const { adv = 0, ...show } = extra;
      const r = this.throwD20(bonus, adv);
      const ok = r.used > 1 && r.total >= vs;
      this.emitRoll(who, target, purpose, { ...r, vs, outcome: ok ? 'success' : 'fail', ...show });
      if (!ok && who === 'hero' && purpose === 'save' && Camp.steel(this)) return this.check(who, target, purpose, bonus, vs, extra);
      if (!ok && this.reroll(who)) return this.check(who, target, purpose, bonus, vs, extra);
      if (r.used === 1) this.flubCheck(who, purpose);
      return ok;
    }
    /* Состязание: ничья за тем, кого толкают. */
    contest(who, target, bonus, resist, adv = 0) {
      const mood = this.mind.contest; // только на кубике героя, кто бы ни начал
      const a = this.throwD20(bonus, clamp(adv + (who === 'hero' ? mood : 0)));
      const b = this.throwD20(resist, target === 'hero' ? mood : 0);
      const ok = a.used > 1 && (b.used === 1 || a.total > b.total);
      this.emitRoll(who, target, 'check', { ...a, vs: b.total, outcome: ok ? 'success' : 'fail', check: 'contest' });
      this.emitRoll(target, who, 'check', { ...b, vs: a.total, outcome: ok ? 'fail' : 'success', check: 'contest' });
      if (this.reroll(ok ? target : who)) return this.contest(who, target, bonus, resist, adv);
      this.flub = a.used === 1 ? 'push' : b.used === 1 ? 'resist' : null;
      return ok;
    }
    /* Прибавка преимущества (1) или помехи (-1) для атаки; «сбит с толку» на ней и кончается. */
    edge(being, adv = 0) {
      const rage = AI.trait(being, 'fierce') && being.hp * 2 < being.maxHp ? 1 : 0;
      const out = clamp(adv + rage - (being.staggered ? 1 : 0));
      being.staggered = false;
      return out;
    }
    dice(purpose, who, target, [count, sides, plus = 0], extra = 0, more = {}) {
      const rolls = [];
      const { best, ...show } = more; // best — все кости максимальные
      for (let i = 0; i < count; i++) rolls.push(best ? sides : this.int(1, sides));
      const bonus = plus + extra;
      const total = Math.max(1, rolls.reduce((a, b) => a + b, 0) + bonus);
      this.emitRoll(who, target, purpose, { die: 'd' + sides, count, rolls, bonus, total, ...show });
      return total;
    }

    // ----- клетки -----

    hidden(e) { return !!e.disguised; }
    solid(c) { return !!this.obj[c] && this.obj[c].blocks; }
    isPit(c) { return !!this.obj[c] && this.obj[c].type === 'pit'; }
    isTrap(c) { return !!this.obj[c] && (this.obj[c].type === 'spike_trap' || this.obj[c].type === 'snare_trap'); }
    corpse(id) { return this.s.corpses.find((k) => k.id === id); }
    opaque(x, y) {
      const c = y * W + x;
      if (this.tiles[c] === WALL) return true;
      if (this.obj[c] && this.obj[c].opaque) return true;
      const b = this.who[c];
      return !!b && !!b.disguised && (b.disguised === Foes.TREE || OBJECTS[b.disguised].opaque);
    }
    fovFrom(p) { return M.computeFov(p.x, p.y, R.AI.sight, (x, y) => this.opaque(x, y)); }
    heroSees(c) {
      if (!this.fov) this.fov = this.fovFrom(this.s.hero);
      return this.fov[c] === 1 || AI.Movers.shown(this, c);
    }
    /* Прямая видимость между двумя клетками. */
    clear(a, b) {
      const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      for (let i = 1; i < n; i++) {
        if (this.opaque(Math.round(a.x + (b.x - a.x) * i / n), Math.round(a.y + (b.y - a.y) * i / n))) return false;
      }
      return true;
    }
    dropAt(c) { return this.tiles[c] === CHASM || this.isPit(c); }
    /* Может ли герой сюда шагнуть: пол без преград или яма. */
    canStand(c) { return this.tiles[c] === FLOOR && !this.who[c] && (!this.solid(c) || this.isPit(c)); }
    dangerAt(c) { return this.dropAt(c) || this.isTrap(c) || !!this.fire[c]; }
    /* Можно ли вытолкнуть на клетку: свободный пол, яма или пропасть. */
    canShove(p, from = null) {
      const c = cell(p);
      return (!from || AI.corner(this, cell(from), c) < 0) && !this.who[c] && (this.dropAt(c) || (this.tiles[c] === FLOOR && !this.solid(c)));
    }
    meleeCount(self) {
      let n = 0;
      const h = cell(this.s.hero);
      for (const c of around(this, h)) {
        const e = this.who[c];
        if (e && e !== self && e.mode === 'chase' && !e.disguised && e.type !== 'larva') n++; // личинка места не занимает
      }
      return n;
    }

    // ----- движение -----

    place(being, to) {
      Elites.loose(this, being);
      this.who[cell(being)] = null;
      being.x = to.x;
      being.y = to.y;
      if (being.mired) being.mired = false;
      this.who[cell(being)] = being;
      if (being === this.s.hero) this.fov = null;
    }
    openDoor(c, who, how) {
      const o = this.obj[c];
      if (!o || o.type !== 'door') return;
      o.type = 'door_open';
      o.opaque = false;
      this.fov = null;
      this.emit({ kind: 'door', x: o.x, y: o.y, how, who });
    }
    moveEnemy(e, to, how = 'walk') {
      if (this.halted === e) return true;
      const from = xy(e);
      if (e.pinned) {
        e.pinned = false;
        this.emit({ kind: 'message', id: 'pinned', who: e.id });
        return true;
      }
      if (how === 'walk' && this.goo[cell(e)] && !e.mired && e.type !== 'larva' && e.type !== 'ghost' && !AI.Bosses.WEAVERS.has(e.type)) {
        e.mired = true;
        this.emit({ kind: 'message', id: 'stuck', who: e.id });
        return true;
      }
      const { hero } = this.s;
      if (this.ward(e, !near(this, to, hero)) || Feats.lame(this, e, to)) return true;
      const larva = this.who[cell(to)]; // своих личинка пропускает
      if (larva && larva !== e) {
        this.swapFoes(e, larva);
        if (e.type === 'shieldbearer') e.facing = AI.dirTo(from, to);
        this.openDoor(cell(to), e.id, 'open');
        return true;
      }
      this.place(e, to);
      if (e.type === 'shieldbearer') e.facing = AI.dirTo(from, to);
      Foes.moved(this, e, from, to);
      this.emit({ kind: 'move', who: e.id, from, to: xy(to), how });
      this.openDoor(cell(to), e.id, 'open');
      ZoneFx.entered(this, e, from, how === 'walk');
      return true;
    }

    // ----- шум -----

    noise(p, radius, cause) {
      this.emit({ kind: 'noise', x: p.x, y: p.y, radius, cause });
      const near = this.s.enemies.filter((e) => UNAWARE.has(e.mode) && e.type !== 'mimic' && !AI.MITES.has(e.type) && dist(e, p) <= radius);
      if (!near.length) return;
      const d = AI.smell(this.s.map, p.x, p.y);
      for (const e of near) {
        if (!AI.reached(d[cell(e)]) && e.type !== 'ghost') continue;
        if (d[cell(e)] > radius) continue;
        if (e.mode !== 'investigate') this.emit({ kind: 'hear', who: e.id, x: p.x, y: p.y });
        e.mode = 'investigate';
        e.goal = xy(p);
        e.stuck = 0;
        e.patience = R.AI.travelTurns;
      }
    }

    // ----- урон и смерть -----

    /* by — вид врага, чьи это рана, огонь или лужа: самого его рядом может уже не быть. */
    hurtHero(amount, cause, who, ranged = false, by = null) {
      const { hero } = this.s;
      const { gear } = this;
      if (this.absent) return; // лагерь доигрывает ходы без героя
      if (this.s.camp && ZoneFx.shield(this, hero, cause)) return; // удар достался пузырю
      amount = Items.guard(this, amount, cause, who, ranged);
      if (amount <= 0 || CampItems.bubble(this, amount, cause)) return;
      const soak = gear.soak + Feats.soak(hero);
      if (typeof who === 'number' && soak) amount = Math.max(1, amount - soak);
      amount = Feats.trap(hero, amount, cause);
      if (gear.resist && (cause === 'fire' || cause === 'spikes' || cause === 'infection')) {
        amount = Math.floor(amount * (1 - gear.resist) + 1e-9);
        if (amount <= 0) return this.emit({ kind: 'message', id: 'resisted', cause });
      }
      if (hero.temp > 0) { // сухарный чай
        const took = Math.min(hero.temp, amount);
        hero.temp -= took;
        amount -= took;
        this.emit({ kind: 'temp', amount: took, left: hero.temp });
        if (amount <= 0) return;
      }
      const before = hero.hp;
      hero.hp = Math.max(0, hero.hp - amount);
      this.emit({ kind: 'damage', target: 'hero', amount, hp: hero.hp, cause, who, ...(by ? { by } : {}) });
      if (gear.veil) hero.veilAt = this.s.turn + gear.veil + 1;
      const gone = hero.hp > 0 && !this.s.over ? Feats.fades(this, before) : 0;
      if (gone) Items.slip(this, gone);
      if (hero.hp > 0 || this.s.over) return;
      if (gear.revive) {
        hero.hp = Math.max(1, Math.ceil(hero.maxHp * gear.revive));
        hero.gear = { ...hero.gear, amulet: { ...hero.gear.amulet, spent: true } };
        this.worn = null;
        this.emit({ kind: 'revive', item: 'phoenix', hp: hero.hp });
        return;
      }
      this.emit({ kind: 'death', who: 'hero', type: 'hero', x: hero.x, y: hero.y, cause });
      this.finish('lose', null, cause);
    }
    finish(result, ending, cause) {
      if (this.s.over) return;
      this.s.over = { result, ending, cause, floor: this.s.floor, turn: this.s.turn };
      this.s.choices = [];
      Camp.cancel(this);
      this.emit({ kind: 'end', result, ending, cause, score: score(this.s) });
    }

    hurtEnemy(e, amount, cause, who) {
      if (e.hp <= 0) return;
      if (this.s.camp && ZoneFx.shield(this, e, cause)) return;
      if (e.type === 'ghost' && this.tiles[cell(e)] === WALL) {
        this.emit({ kind: 'message', id: 'immune', who: e.id });
        return;
      }
      if (e.aloft) return; // Пряха на потолке
      if (e.disguised) this.reveal(e, false);
      if (e.type === 'dark') amount = Camp.Final.soak(this, e, amount);
      const before = e.hp;
      e.hp = Math.max(0, e.hp - amount);
      e.hurt = true;
      this.emit({ kind: 'damage', target: e.id, amount, hp: e.hp, cause, who });
      if (e.hp === 0) {
        const gift = this.giftOf(e);
        if (!gift || gift.effect !== 'revive' || e.risen) return this.kill(e, cause);
        e.risen = true; // «Перо феникса»
        this.restore(e, Math.ceil(e.maxHp * gift.revive), 'phoenix', e.id);
        return;
      }
      if (e.type === 'dark') return Camp.Final.hurt(this, e, amount);
      if (STRIPS.has(cause)) this.strip(e);
      if (this.s.camp) Foes.hurt(this, e);
      if (e.type === 'slime' && e.brood === undefined && amount >= R.SLIME.splitDamage && e.hp >= R.SLIME.minHp) this.splitSlime(e);
      if (e.type === 'boss' && !e.free && e.hp <= e.maxHp * R.BOSS.freeBelow) {
        e.free = true;
        e.telegraph = null;
        this.emit({ kind: 'phase', who: e.id, id: 'chains_broken' });
      }
      AI.Bosses.turning(this, e);
      if (e.type === 'microbe' && !e.bit) {
        for (const part of R.MICROBE.splitAt) {
          if (before > e.maxHp * part && e.hp <= e.maxHp * part) {
            const near = this.freeNear(e);
            if (near) this.spawn('microbe', near, 'split', { bit: true, ...bitStats() });
          }
        }
      }
      Elites.hurt(this, e);
      if (e.type === 'garrick') {
        if (e.mode === 'deal') {
          this.emit({ kind: 'deal', who: e.id, accepted: false });
          e.mode = e.stolen ? 'flee' : 'chase';
        } else if (!e.offered && e.hp <= e.maxHp * R.GARRICK.offerBelow) {
          e.offered = true;
          e.sack = true; // в свой ход бросит мешок с крысами, потом предложит сделку
        }
      }
    }

    /* Удар обстановки сорвал броню. */
    strip(e) {
      if (!AI.trait(e, 'armored') || e.bare || e.hp <= 0) return;
      e.bare = true;
      this.emit({ kind: 'strip', who: e.id });
    }

    splitSlime(e) {
      const near = this.freeNear(e);
      if (!near) return;
      const half = Math.floor(e.hp / 2);
      e.hp -= half;
      e.maxHp = e.hp;
      const child = this.spawn('slime', near, 'split', { hp: half, maxHp: half, xp: 1, rested: true, ...(e.raid === undefined ? {} : { raid: e.raid, band: e.band }) });
      e.xp = 1;
      this.emit({ kind: 'split', who: e.id, into: child.id, hp: [e.hp, child.hp] });
    }

    /* Свободная соседняя клетка, а если таких нет — через одну. */
    freeNear(p) {
      const pass = (c) => this.tiles[c] === FLOOR && !this.solid(c) && !this.isTrap(c) && !this.fire[c];
      const f = AI.field([cell(p)], pass);
      for (const d of [1, 2]) {
        for (let c = 0; c < N; c++) if (f[c] === d && !this.who[c]) return point(c);
      }
      return null;
    }

    spawn(type, p, cause, extra = {}) {
      const e = makeEnemy(this.s, { type, x: p.x, y: p.y }, this);
      Object.assign(e, { mode: 'chase', base: 'patrol', goal: xy(this.s.hero) }, extra);
      this.s.enemies.push(e);
      this.who[cell(e)] = e;
      this.emit({ kind: 'spawn', who: e.id, type, x: e.x, y: e.y, cause });
      return e;
    }

    remove(e) {
      this.s.enemies.splice(this.s.enemies.indexOf(e), 1);
      this.who[cell(e)] = null;
      if (this.s.hero.heldBy === e.id) {
        this.s.hero.heldBy = null;
        this.emit({ kind: 'release', who: e.id, target: 'hero' });
      }
      if (e.disguised) this.fov = null;
    }

    kill(e, cause) {
      e.hp = 0;
      this.remove(e);
      this.emit({ kind: 'death', who: e.id, type: e.type, x: e.x, y: e.y, cause });
      if (statsOf(e).corpse !== false && cause !== 'fall') this.leaveCorpse(e);
      CampItems.killed(this, e, cause);
      const { hero } = this.s;
      if (e.xp > 0) this.s.foes += Math.min(1, e.xp); // приплод и осколки не в счёт
      else if (e.type === 'larva' && e.brood === undefined) this.s.foes += R.SCORE.larva;
      if (Elites.mourn(this, e)) { /* близнец ещё жив: добыча — со второго */ }
      else if (ELITE.has(e.type) || R.BOSSES.includes(e.type)) this.eliteLoot(e);
      else if (e.swallowed) { if (!this.s.over) this.offer({ kind: 'item', from: 'mimic', options: [e.swallowed.item] }); }
      else if (this.s.camp) { /* в лагере награда — за волну */ }
      else if (e.xp >= 1 || (e.xp > 0 && this.chance(e.xp))) this.gainGold(this.int(1, Math.max(1, Math.round(e.xp * R.LOOT.foeGold))), e.type, e);
      if (this.gear.killHeal && hero.hp > 0 && !this.absent && e.brood === undefined && !AI.MITES.has(e.type)) this.restore(hero, this.gear.killHeal, 'blood', 'hero');
      if (!this.s.camp) this.gainXp(e.xp);
      if (e.type === 'larva' && cause !== 'fall') this.pop(e);
      if (R.BOSSES.includes(e.type)) {
        this.emit({ kind: 'message', id: 'boss_dead' });
        const { exit } = this.s.map;
        if (exit) {
          this.s.exitOpen = true;
          this.emit({ kind: 'exit', ...xy(exit) });
        }
      }
      if (e.type === 'microbe' && !this.s.enemies.some((a) => a.type === 'microbe')) this.finish('win', 'cured', 'microbe');
      if (e.type === 'dark') Camp.Final.fell(this, e);
    }

    /* Что остаётся от личинки. */
    pop(e) {
      const { s } = this;
      const c = cell(e);
      if (AI.trait(e, 'sticky') && this.blow === 'melee' && this.tiles[c] === FLOOR) {
        s.goo = [...(s.goo || []).filter((q) => cell(q) !== c), { ...xy(e), left: R.LARVA.goo }];
        this.goo[c] = 1;
        this.anyGoo = true;
        this.emit({ kind: 'goo', cells: [xy(e)] });
      }
      if (!AI.trait(e, 'acid') || s.over) return;
      s.swollen = [...s.swollen, this.swell({ id: e.id, ...xy(e) })];
    }
    /* Тельце раздулось: лопнет не раньше, чем герой сделает полный ход. */
    swell({ id, x, y }, from) {
      const cells = [{ x, y }, ...around(this, cell({ x, y })).filter((c) => this.tiles[c] !== WALL).map(point)];
      this.emit({ kind: 'swell', x, y, cells: cells.map(xy), in: 1, ...(from ? { from: xy(from) } : {}) });
      return { id, x, y, at: this.s.turn, cells };
    }
    /* Тельца, пережившие ход героя, лопаются — раньше, чем сдвинется кто-либо ещё. Убитая взрывом едкая раздувается сама. */
    popSwollen() {
      const { s } = this;
      const ripe = s.swollen.filter((b) => b.at < s.turn);
      if (!ripe.length) return;
      s.swollen = s.swollen.filter((b) => b.at >= s.turn);
      for (const b of ripe) {
        const inside = new Set(b.cells.map(cell));
        this.emit({ kind: 'burst', who: b.id, ...xy(b) });
        const total = this.dice('damage', 'acid', 'area', R.LARVA.acid);
        if (inside.has(cell(s.hero))) this.hurtHero(total, 'acid', 'acid');
        Camp.blast(this, inside, total, 'acid');
        for (const a of s.enemies.filter((q) => !q.disguised && !this.walled(q) && inside.has(cell(q)))) {
          if (s.over) return;
          if (a.hp > 0) this.hurtEnemy(a, total, 'acid', 'acid');
        }
        if (s.over) return;
      }
    }
    /* Герой шагнул, но шаг пропал: рядом с тельцем ему дают ещё ход. */
    holdSwollen() {
      const { s } = this;
      s.swollen = s.swollen.map((b) => (b.at < s.turn && b.cells.some((p) => dist(p, s.hero) === 0) ? this.swell(b) : b));
    }
    /* Герой толкнул тельце на клетку дальше; яма и пропасть его глотают. false — некуда. */
    shoveSwollen(b, dx, dy) {
      const { s } = this;
      const to = { x: b.x + dx, y: b.y + dy };
      const c = cell(to);
      if (AI.corner(this, cell(b), c) >= 0 || this.tiles[c] === WALL || (this.solid(c) && !this.isPit(c))) return false;
      s.swollen = s.swollen.filter((q) => q !== b);
      if (this.dropAt(c)) this.emit({ kind: 'swell_gone', x: b.x, y: b.y });
      else s.swollen.push({ ...this.swell({ ...b, ...to }, b), at: b.at });
      return true;
    }
    /* Личинка доела труп и окуклилась; через hatchTurns ходов — жук. */
    turnInto(e, type, more) {
      const st = R.ENEMIES[type];
      Object.assign(e, { type, hp: st.hp, maxHp: st.hp, xp: st.xp, hurt: false, goal: null, stuck: 0, ...more });
      if (e.brood !== undefined) e.xp = 0; // призванный и жуком награды не даст
      for (const k of ['traits', 'meal', 'fed', 'rested']) delete e[k];
    }
    cocoon(e, body) {
      this.dropCorpse(body, 'eaten');
      this.turnInto(e, 'cocoon', { mode: 'sleep', base: 'sleep', cd: R.LARVA.hatchTurns });
      this.emit({ kind: 'cocoon', who: e.id, ...xy(e) });
    }
    hatch(e) {
      this.turnInto(e, 'beetle', { mode: 'patrol', base: 'patrol', cd: 0, home: xy(e) });
      this.emit({ kind: 'hatch', who: e.id, ...xy(e) });
    }
    dryGoo() {
      const { s } = this;
      if (!s.goo || !s.goo.length) return;
      for (const q of s.goo) q.left--;
      const out = s.goo.filter((q) => q.left <= 0).map(xy);
      s.goo = s.goo.filter((q) => q.left > 0);
      if (out.length) this.emit({ kind: 'goo_out', cells: out });
    }

    /* Запах крови чуют все стаи, до которых он доходит. */
    leaveCorpse(e) {
      // Мимик-дверь стоит в стене: тело вываливается на пол рядом, к герою, если он там.
      let at = e;
      if (this.tiles[cell(e)] !== FLOOR) {
        const cells = STEP.map((s) => cell(e) + s).filter((c) => this.tiles[c] === FLOOR && !this.solid(c));
        if (!cells.length) return;
        at = point(cells.sort((a, b) => dist(point(a), this.s.hero) - dist(point(b), this.s.hero))[0]);
      }
      const body = { id: this.s.nextId++, x: at.x, y: at.y, type: e.type, eaten: 0, eatenAt: -1 };
      this.s.corpses.push(body);
      this.emit({ kind: 'corpse', id: body.id, x: body.x, y: body.y, type: body.type });
      const packs = this.s.enemies.filter((a) => a.type === 'rats');
      if (!packs.length) return;
      const d = AI.smell(this.s.map, body.x, body.y);
      for (const a of packs) {
        const far = d[cell(a)];
        if (!AI.reached(far)) continue;
        a.scents = [...a.scents, { id: body.id, at: this.s.turn + Math.ceil(far / R.RATS.smellPerTurn) }];
      }
    }
    dropCorpse(body, cause) {
      this.s.corpses.splice(this.s.corpses.indexOf(body), 1);
      this.emit({ kind: 'corpse_gone', id: body.id, x: body.x, y: body.y, cause });
    }
    eat(e, body) {
      this.emit({ kind: 'eat', who: e.id, corpse: body.id, x: body.x, y: body.y });
      body.owner = -1; // стая успела первой
      if (body.eatenAt !== this.s.turn) { body.eatenAt = this.s.turn; body.eaten++; }
      this.restore(e, R.RATS.eatHeal, 'eat', e.id);
    }
    restore(e, amount, cause, who) {
      const add = Math.min(amount, e.maxHp - e.hp);
      if (add <= 0) return;
      e.hp += add;
      this.emit({ kind: 'heal', target: e.id === undefined ? 'hero' : e.id, amount: add, hp: e.hp, cause, who });
    }

    gainPotions(count, from, at = this.s.hero) {
      if (count <= 0) return;
      this.s.hero.potions += count;
      this.emit({ kind: 'loot', item: 'potion', count, from, ...xy(at) });
    }
    gainGold(count, from, at = this.s.hero) {
      const { hero } = this.s;
      const before = Items.luck(hero).tier;
      hero.gold += count;
      this.emit({ kind: 'loot', item: 'gold', count, from, ...xy(at) });
      const { tier } = Items.luck(hero);
      if (tier > before) this.emit({ kind: 'message', id: 'luck', tier });
    }
    /* Вещи на выбор не ниже ступени least. */
    wares(count, least) { return Items.rollMany(this, this.s.hero, count, { least, skip: this.unfit() }); }
    /* Чего на втором уровне не бывает. */
    unfit() { return this.s.camp ? R.CAMP.treasure.unfit : []; }
    offer(choice) {
      this.s.choices = [...this.s.choices, choice];
      this.emit({ kind: 'offer_choice', choice });
    }
    /* Ящик, урна, шкаф, клетка, бочка. */
    find(o) {
      const { find, gold } = R.LOOT;
      const luck = this.next();
      if (o.type === 'bookshelf') { // книга вместо части золота
        const { s } = this;
        const book = Reading.shelf(luck, s.seed, s.floor, s.reading || Reading.fresh(), Reading.foesOf(M.runPlan(s.seed)));
        s.reading = book.reading;
        if (book.id) {
          o.note = book.id;
          this.emit({ kind: 'note_found', ...xy(o), id: book.id });
          return;
        }
      }
      if (luck < find.gold) this.gainGold(this.int(...gold[o.type]), o.type, o);
      else if (luck < find.gold + find.potion[this.s.floor]) this.gainPotions(1, o.type, o);
      else this.emit({ kind: 'message', id: 'nothing_found', ...xy(o), what: o.type });
    }
    openChest(o) {
      const { s } = this;
      this.changeObject(o, 'chest_open');
      this.emit({ kind: 'open', ...xy(o) });
      if (s.camp) return Camp.loot(this, o);
      const last = !s.map.objects.some((q) => q.type === 'chest');
      if (s.floor > 1 && ((last && !s.itemFound) || this.chance(R.LOOT.chestItem))) {
        s.itemFound = true;
        this.offer({ kind: 'item', from: 'chest', options: [Items.roll(this, s.hero)] });
        return;
      }
      this.gainGold(this.int(...R.LOOT.gold.chest), 'chest', o);
      if (this.chance(R.LOOT.chestPotion[s.floor])) this.gainPotions(1, 'chest', o);
    }
    /* Зелья, золото и вещь на выбор. */
    eliteLoot(e) {
      const boss = R.BOSSES.includes(e.type);
      if (!boss) this.gainPotions(R.LOOT.elitePotions + (e.stolen || 0), e.type, e);
      e.stolen = 0;
      this.gainGold(this.int(...R.LOOT.gold[boss ? 'boss' : e.type]), e.type, e);
      const options = Items.rollMany(this, this.s.hero, R.LOOT.optionsElite, { tierUp: R.LOOT.eliteTier, skip: this.unfit() });
      this.offer({ kind: 'item', from: boss ? 'boss' : 'elite', options: Elites.signature(this, e, options) });
    }
    gainXp(xp) {
      const { hero } = this.s;
      const table = R.heroOf(this.s);
      hero.xp += xp;
      while (hero.level < table.maxLevel && hero.xp >= table.xp[hero.level + 1]) {
        this.refit(() => { hero.level++; });
        hero.hitDice++;
        const add = R.HERO.hpPerLevel + R.HERO.con + (has(hero, 'tough') ? R.FEATS.tough.hp : 0);
        hero.maxHp += add;
        if (hero.hp > 0) hero.hp += add;
        if (hero.level === R.HERO.surgeLevel) hero.actionSurge = 1;
        if (hero.level === R.HERO.windLevel) hero.secondWind = Math.min(2, hero.secondWind + 1); // в старом сохранении могло быть уже два
        this.emit({ kind: 'levelup', level: hero.level, hp: hero.hp, maxHp: hero.maxHp });
        if (table.featLevels.includes(hero.level)) {
          this.offer({ kind: 'feat', level: hero.level, options: Items.rollFeats(this, hero, 3) });
        }
      }
    }
    learn(id) {
      const { hero } = this.s;
      hero.feats = [...hero.feats, id];
      if (id === 'tough') {
        const add = R.FEATS.tough.hp * hero.level;
        hero.maxHp += add;
        hero.hp += add;
      }
      if (id === 'lucky') hero.rerolls = R.FEATS.lucky.rerolls;
      Feats.learned(hero, id);
      this.emit({ kind: 'feat', id });
      // В очереди может ждать ещё одна черта: выбранную и ставшую ненужной там заменяем.
      this.s.choices = this.s.choices.map((c) => (c.kind !== 'feat' ? c : {
        ...c, options: c.options.reduce((list, q) => (Items.suitsFeat(hero, q) ? list
          : list.flatMap((o) => (o === q ? Items.rollFeats(this, hero, 1, list) : [o]))), c.options),
      }));
    }

    // ----- удары героя -----

    /* Удар вплотную: у лучника — короткий клинок, свойства лука на него не действуют. */
    melee() {
      const { hero } = this.s;
      if (hero.kind === 'bow') return { style: 'melee', cause: 'blade', dice: R.HERO.blade, hit: 0, dmg: 0 };
      return this.main('melee');
    }
    main(style) {
      const { weapon, dice, hit, dmg } = this.gear;
      return { style, cause: weapon, dice, hit, dmg, own: true };
    }
    /* Чем герой ударит по цели на расстоянии d. */
    profile(d) {
      const { s } = this;
      const { hero } = s;
      const steady = Feats.steady(this);
      if (hero.kind !== 'bow' || (d === 1 && !steady)) return this.melee();
      const crowded = d > 1 && !steady && s.enemies.some((e) => near(this, e, hero) && e.mode === 'chase' && !e.disguised);
      return { ...this.main('shoot'), crowded };
    }
    /* Враг, которого можно задеть сверх цели. */
    fair(e) { return e.hp > 0 && !e.disguised && !e.aloft && !e.hidden && e.mode !== 'deal' && !this.walled(e); }
    /* Скрыт в стене (призрак). Мимик-дверь тоже стоит в клетке стены, но он снаружи. */
    near(a, b) { return near(this, a, b); }
    isBoss(e) { return Items.isBoss(e); }
    isBig(e) { return Items.isBig(e); }
    /* «Страж»: true — враг не ушёл. */
    ward(e, away) {
      return Feats.ward(this, e, away, () => {
        const p = this.melee();
        return this.swing(e, { ...p, hit: p.hit + R.FEATS.sentinel.hit, dmg: p.dmg + R.FEATS.sentinel.dmg });
      });
    }
    firm(e) { return Feats.firm(this, e) || CampItems.firm(this, e); }
    /* Для особых вещей (camp-items.js) и эффектов локаций. */
    holds(e) { return CampItems.firm(this, e); }
    topple(e) { ZoneFx.topple(this, e); }
    drag(e, to) { ZoneFx.put(this, e, to, 'pulled'); }
    rally(dry) { return Camp.rally(this, dry); }
    props() { return ZoneFx.props(this.s); }
    armor(e, from) { return armorOf(e, from); } // для camp.js
    statsOf(e) { return statsOf(e); }
    walled(e) { return this.tiles[cell(e)] === WALL && e.type !== 'mimic'; }
    /* Похоже на то, чем притворяется мимик: замаскированный мимик или настоящий предмет. */
    suspect(c) {
      const b = this.who[c];
      return b ? !!b.disguised : !!this.obj[c] && Content.DISGUISES.includes(this.obj[c].type);
    }

    /* Преимущество (1) или помеха (-1) удара героя p по врагу e и причины: minus — что мешает, plus — что помогает. */
    aim(e, p) {
      const { hero } = this.s;
      const far = p.own && p.style === 'shoot' && !p.quiet && dist(e, hero) > this.gear.clear;
      const minus = [
        p.crowded && 'close', far && 'far', (this.smoky(hero) || this.smoky(e)) && 'smoke', hero.scared > 0 && 'scared', e.spores > 0 && 'spores',
        hero.staggered && 'staggered', p.style === 'shoot' && ZoneFx.headwind(this, hero, e) && 'wind',
      ].filter(Boolean);
      const plus = [p.marked && 'marked', e.open && 'open', e.prone && near(this, e, hero) && 'prone', CampItems.flanked(this, e) && 'pack', Elites.unaware(e)].filter(Boolean);
      return { adv: clamp(plus.length - minus.length), ...(minus.length ? { minus } : {}), ...(plus.length ? { plus } : {}), ...(p.feats ? { feats: p.feats } : {}) };
    }
    /* Один удар или выстрел: бросок, урон, свойства оружия. true — попал. */
    swing(e, p) {
      p = Feats.sharpen(this, e, Items.sharpen(this, e, p));
      const { s } = this;
      const { hero } = s;
      const { gear } = this;
      this.emit({ kind: 'attack', who: 'hero', target: e.id, style: p.style, from: xy(hero), to: xy(e) });
      const { adv, ...why } = this.aim(e, p);
      hero.staggered = false;
      Feats.swung(this, e, p);
      let outcome = 'crit';
      const surprise = !!e.disguised && !e.bared;
      if (e.disguised) this.reveal(e, surprise);
      if (!near(this, e, hero) && e.type === 'mimic') e.shot = true;
      if (!surprise) { // иначе не ждал удара: крит без броска
        outcome = this.attackRoll('hero', e.id, mainOf(hero) + bonusOf(hero.level) + p.hit + this.mind.hit, armorOf(e, hero),
          adv, s.camp && UNAWARE.has(e.mode) && !e.hurt ? Camp.ambush(s, R.HERO.critFrom[hero.level]) : R.HERO.critFrom[hero.level], why);
      }
      this.shot = { p, crit: outcome === 'crit', total: surprise ? Infinity : this.scored };
      if (outcome === 'miss') {
        if (this.natural === 1) this.flubHero(e, p);
        this.rebound(e, p);
        return false;
      }
      if (p.style === 'shoot' && outcome !== 'miss' && this.dodged(e)) return false;
      const [n, sides, plus = 0] = p.dice;
      const finish = has(hero, 'executioner') && e.hp * 2 < e.maxHp ? R.FEATS.executioner.dmg : 0;
      let rolled = this.dice('damage', 'hero', e.id, [outcome === 'crit' ? n * 2 + Feats.critDice(hero, p) : n, sides, plus],
        mainOf(hero) + p.dmg + gear.might + finish + CampItems.oath(s, gear));
      const gift = this.giftOf(e);
      if (R.SPECIALS.on && (e.type === 'brute' || e.type === 'brute_seesaw') && !e.open) rolled = Math.max(1, rolled - R.BRUTE.hide); // толстая шкура
      if (gift && gift.soak) rolled = Math.max(1, rolled - gift.soak);
      if (gift && gift.absorb && !(e.shut && !near(this, e, hero))) rolled = Math.max(1, rolled - gift.absorb);
      const amount = (p.own && outcome === 'crit' ? Items.crit(this, e, rolled) : rolled) * CampItems.shatter(this, e, p);
      const at = xy(e);
      const beside = p.own && gear.splash ? s.enemies.find((a) => a !== e && this.fair(a) &&
        dist(a, e) === 1) : null;
      this.blow = p.style;
      this.hurtEnemy(e, amount, p.cause, 'hero');
      this.blow = null;
      if (gift && gift.thorns && p.style === 'melee' && e.hp > 0 && near(this, e, hero)) this.hurtHero(gift.thorns, 'thorns', e.id);
      Feats.landed(this, e, p, outcome === 'crit');
      if (!p.own || s.over) return true;
      Items.landed(this, e, at);
      if (s.over) return true;
      if (gear.fire) {
        if (e.hp > 0) this.hurtEnemy(e, this.dice('damage', 'hero', e.id, gear.fire), 'fire', 'hero');
        if (s.over) return true;
        this.scorch(cell(at), gear.burn);
      }
      const { burn } = s.camp ? Camp.hisTea(s) : {};
      if (burn && e.hp > 0) this.hurtEnemy(e, this.dice('damage', 'hero', e.id, burn), 'fire', 'hero'); // жгучий чай
      if (s.over) return true;
      if (beside && beside.hp > 0) this.hurtEnemy(beside, Math.max(1, Math.floor(amount * gear.splash)), gear.weapon, 'hero');
      if (p.style === 'shoot' && has(hero, 'pinning') && e.hp > 0 && !R.BOSSES.includes(e.type) &&
        (e.pinnedAt === undefined || s.turn - e.pinnedAt >= R.FEATS.pinning.every)) {
        e.pinned = true;
        e.pinnedAt = s.turn;
        this.emit({ kind: 'pin', who: e.id });
      }
      return true;
    }
    /* Увернулся ли враг от стрелы. Единица — не увернулся и потерял равновесие. */
    dodged(e) {
      const vs = AI.dodgeOf(this, e);
      if (!vs) return false;
      const r = this.throwD20(0);
      const ok = r.used >= vs;
      this.emitRoll(e.id, 'hero', 'dodge', { ...r, vs, outcome: ok ? 'success' : 'fail' });
      if (r.used === 1) {
        this.emit({ kind: 'fumble', who: e.id, cause: 'dodge', effect: 'stagger' });
        this.stagger(e);
      }
      return ok;
    }
    /* Действие «атака»: все удары хода и черты, которые за ними следуют. */
    assault(e) {
      const { hero } = this.s;
      const { gear } = this;
      const p = this.profile(AI.gap(this, e, hero));
      const arrow = p.style === 'shoot' && !!gear.second && this.chance(gear.second);
      this.volley(e, p, { left: R.HERO.attacks[hero.level], arrow, off: !!gear.extra },
        has(hero, 'cleave') ? { step: true } : { plain: true });
    }
    /* Удары хода по врагу e, пока он стоит; сдаётся — следующий удар придержан. p — первый удар; left — сколько их, arrow — удачная вторая
     * стрела (только из лука), off — удар второй рукой. Убил — остаток ждёт новой цели (sweeping), см. act; chain — что цепочка помнит. */
    volley(e, p, { left = 0, arrow = false, off = false }, chain) {
      const { s } = this;
      const { hero } = s;
      const standing = () => e.hp > 0 && e.mode !== 'deal' && !s.over;
      const hushed = Feats.hush(this, e, p); // тихий выстрел шума не поднимает
      if (!hushed) this.fought = true;
      const close = near(this, e, hero);
      let hit = false;
      let missed = false;
      const blow = (q) => { if (this.swing(e, q)) hit = true; else missed = true; };
      for (let i = 0; (left > 0 || arrow) && (i === 0 || standing()); i++) {
        if (i && p.style === 'shoot' && has(hero, 'pointblank')) p = this.profile(AI.gap(this, e, hero)); // дальше по обычным правилам
        if (left > 0) left--;
        else if (p.style === 'shoot') arrow = false;
        else break;
        blow(p);
      }
      if (off && standing()) {
        off = false;
        blow(this.offhand());
      }
      this.struck = hit;
      if (close && hit) this.sprung = true;
      if (hushed) hushed();
      if (e.hp <= 0 && !s.over) {
        const first = (list) => list.sort((a, b) => dist(a, hero) - dist(b, hero) || a.hp - b.hp || a.id - b.id)[0];
        const flown = Feats.pierce(this, e, this.shot, armorOf, mainOf(hero));
        const next = !flown && p.style === 'shoot' && has(hero, 'ricochet') ? first(s.enemies.filter((a) => this.fair(a) && this.heroSees(cell(a)))) : null;
        if (next) this.swing(next, { ...p, crowded: false });
        if (!chain.plain || left || arrow || off) {
          this.sweeping = chainOf({ ...chain, left, arrow, off, hush: !this.fought, spring: chain.spring || (this.sprung && Feats.rebound(this, true)) });
        }
      }
      if (!standing()) return;
      // Цель выстояла — цепочка кончилась, поэтому толчок «Щитолома» и отскок бывают раз за ход.
      if (hit && s.camp) ZoneFx.hit(this, e); // стоял на шляпке — подбросило
      if (!standing()) return;
      if (hit && has(hero, 'shieldbreaker') && !HEAVY.has(e.type)) this.shove(e);
      else if (missed && p.style === 'melee') AI.hop(this, e);
    }
    /* Удар второй рукой. */
    offhand() { return { style: 'melee', cause: 'dagger', dice: this.gear.extra, hit: 0, dmg: this.gear.extraDmg - mainOf(this.s.hero) }; }
    /* Сколько ударов получит следующая цель: остаток хода, у «Размаха» — и один за убийство. */
    sweepBlows(chain) { return (chain.plain ? 0 : 1) + (chain.left || 0) + (chain.arrow ? 1 : 0) + (chain.off && this.gear.extra ? 1 : 0); }
    /* «Размах»: может ли герой ещё шагнуть в этом ходу. */
    canSweepStep(chain) { return chain.step && this.s.hero.heldBy === null && !Items.rooted(this); }
    /* Кого ударить остатком хода: до кого достаёт обычный удар или выстрел (via: null), у «Размаха» и после одного шага на via.
     * Если шаг заведомо пропадёт — увяз, капкан, Панцирь, — только отсюда. */
    sweepTargets(chain) {
      const { s } = this;
      const { hero } = s;
      const at = cell(hero);
      const foes = s.enemies.filter((e) => this.fair(e));
      const main = !chain.plain || chain.left > 0 || (chain.off && !!this.gear.extra); // иначе осталась одна вторая стрела — вплотную её не пустить
      const direct = foes.filter((e) => (near(this, e, hero) || this.outOfReach(e) === null) && (main || this.profile(AI.gap(this, e, hero)).style === 'shoot'));
      const out = direct.map((e) => ({ id: e.id, ...xy(e), via: null, risky: false }));
      if (!this.canSweepStep(chain) || (this.goo[at] && !hero.mired) || Items.trips(this)) return out;
      const blast = new Set([...s.enemies.filter((e) => e.telegraph).map((e) => e.telegraph), ...s.swollen].flatMap((t) => t.cells.map(cell)));
      const harm = (c) => (this.fire[c] || this.isTrap(c) || blast.has(c) || this.infected[c] ? 2 : this.goo[c] ? 1 : 0);
      const straight = (c) => (point(c).x === hero.x || point(c).y === hero.y ? 0 : 1);
      // дверь-мимик выглядит обычной дверью: шаг в неё предлагаем так же, там он и укусит
      const cells = around(this, at).filter((c) => !this.isPit(c) && (this.canStand(c) || (this.who[c] && this.who[c].disguised === 'door')))
        .sort((a, b) => harm(a) - harm(b) || straight(a) - straight(b) || a - b);
      for (const e of foes) {
        if (direct.includes(e) || dist(e, hero) > 2 || !this.heroSees(cell(e))) continue;
        const c = cells.find((q) => near(this, point(q), e));
        if (c !== undefined) out.push({ id: e.id, ...xy(e), via: point(c), risky: harm(c) > 1 });
      }
      return out;
    }
    /* Остаток хода по выбранной цели, у «Размаха» сперва удар за убийство; убил раньше — остаток цел.
     * К дальней цели «Размаха» герой сперва шагает по обычным правилам; не дошёл — ударов нет. */
    sweepAt(chain, { id, via }) {
      const { s } = this;
      const e = s.enemies.find((q) => q.id === id);
      const next = { ...chain, step: chain.step && !via };
      if (via) {
        ACTIONS.move(this, via);
        if (s.over || this.moved) return;
        this.sweeping = next;
        if (e.hp <= 0 || !this.fair(e) || !near(this, e, s.hero)) return;
      }
      this.sweeping = null;
      const { plain, left = 0, arrow, off } = chain;
      this.volley(e, plain ? this.profile(AI.gap(this, e, s.hero)) : this.melee(), { left: left + (plain ? 0 : 1), arrow, off: !!off && !!this.gear.extra }, next);
    }
    /* Почему до дальней клетки не достать; null — достанет. */
    outOfReach(p) {
      const { hero } = this.s;
      const { gear } = this;
      const d = dist(p, hero);
      const c = cell(p);
      if (hero.kind === 'bow') {
        if (d > gear.range + ZoneFx.tailwind(this, hero, p) && !AI.Movers.shown(this, c)) return 'out_of_range';
      } else {
        const mid = { x: (p.x + hero.x) / 2, y: (p.y + hero.y) / 2 };
        if (d === 1) return 'corner';
        if (gear.reach < 2 || d !== 2 || !AI.aligned(p, hero)) return 'not_adjacent';
        const m = cell(mid);
        if (!near(this, hero, mid) || !near(this, mid, p) || this.tiles[m] === WALL || this.who[m] || (this.solid(m) && !this.isPit(m))) return 'no_sight';
      }
      if (!this.heroSees(c)) return 'no_sight';
      const e = this.who[c];
      if (!e || e.disguised || e.hidden) return 'no_target'; // мимика и Тёмного в темноте ничем не выдаём
      if (e.camp) return e.camp;
      if (!e.id) return e.type === 'npc' ? 'npc' : 'dragon';
      if (e.aloft) return 'aloft';
      return this.walled(e) ? 'no_sight' : null;
    }

    // ----- толчки -----

    /* Герой толкает врага от себя: сдвиг, падение или столкновение. false — враг устоял. */
    shove(e, far = 1, ram = 0) {
      const { hero } = this.s;
      const [dx, dy] = DIRS8[AI.dirTo(hero, e)];
      const to = { x: e.x + dx, y: e.y + dy };
      const won = this.contest('hero', e.id, strOf(hero) + bonusOf(hero.level) + this.gear.push + ram, statsOf(e).str, Feats.momentum(this, e));
      const { flub } = this;
      const steady = won && AI.trait(e, 'steady') && !e.steadied; // первый удачный толчок гасится
      const ok = won && !steady;
      if (steady) e.steadied = true;
      this.emit({ kind: 'push', who: 'hero', target: e.id, to: xy(to), success: ok, ...(steady ? { steady } : {}) });
      e.hurt = true;
      if (flub === 'push') this.recoil(hero, e);
      if (!ok) return false;
      if (e.type === 'larva') { // валит весь ряд
        const row = [];
        for (let p = to; this.who[cell(p)] && this.who[cell(p)].type === 'larva' && AI.corner(this, cell(p) - dy * W - dx, cell(p)) < 0; p = { x: p.x + dx, y: p.y + dy }) row.push(this.who[cell(p)]);
        for (const a of row.reverse()) {
          if (a.hp <= 0 || this.s.over) continue;
          const next = { x: a.x + dx, y: a.y + dy };
          if (this.canShove(next, a)) this.shoved(a, next);
        }
      }
      if (!this.canShove(to, e)) { this.collide(e, to, 'hero'); return true; }
      e.shoves = e.shovedAt !== undefined && this.s.turn - e.shovedAt <= R.AI.shoveMemory ? e.shoves + 1 : 1;
      e.shovedAt = this.s.turn;
      this.shoved(e, to);
      if (flub === 'resist' && e.hp > 0) { this.emit({ kind: 'fumble', who: e.id, cause: 'resist', effect: 'far' }); far++; }
      for (let k = 1; k < far && e.hp > 0 && !this.s.over && !(this.s.camp && ZoneFx.riding(this.s, e.id)); k++) { // летит дальше
        const next = { x: e.x + dx, y: e.y + dy };
        if (!this.canShove(next, e)) { this.collide(e, next, 'hero'); return true; }
        this.shoved(e, next);
      }
      return true;
    }
    movable(e) { return !HEAVY.has(e.type); }
    /* Враг действительно сдвинулся. */
    shoved(e, to) {
      if (this.s.camp && ZoneFx.bump(this, e, to)) return; // влетел в плывущий пузырь
      const from = xy(e);
      this.place(e, to);
      this.emit({ kind: 'move', who: e.id, from, to: xy(to), how: 'pushed' });
      const c = cell(to);
      if (this.dropAt(c)) {
        this.emit({ kind: 'fall', who: e.id, x: to.x, y: to.y });
        this.kill(e, 'fall');
        return;
      }
      // Замах громилы и таран привязаны к месту: сдвинули — удар сорван.
      if (e.telegraph && AI.ROOTED.has(e.telegraph.attack)) e.telegraph = null;
      if (e.type === 'dark') Camp.Final.jolt(this, e);
      this.openDoor(c, e.id, 'open');
      if (this.isTrap(c) && !Elites.spring(this, e)) this.hurtEnemy(e, this.dice('damage', 'spikes', e.id, R.SPIKES), 'spikes', 'spikes');
      AI.Bosses.dunk(this, e);
      ZoneFx.entered(this, e, from, false);
    }
    stagger(being) {
      if (being.hp <= 0 || this.s.over) return;
      if (being === this.s.hero && this.mind.calm) return this.emit({ kind: 'message', id: 'calm' });
      being.staggered = true;
      if (being.type === 'dark') Camp.Final.jolt(this, being);
      this.emit({ kind: 'stagger', who: being === this.s.hero ? 'hero' : being.id });
    }
    /* Кто помешает толчку; призрак внутри стены — это просто стена. */
    inTheWay(c) {
      const b = this.who[c];
      return b && !(b.type === 'ghost' && this.tiles[c] === WALL) ? b : null;
    }
    /* Толкнули в преграду: урон и помеха на следующую атаку. being — враг или герой, by — 'hero' или враг. */
    collide(being, to, by) {
      const mine = being === this.s.hero;
      const id = mine ? 'hero' : being.id;
      const shut = AI.corner(this, cell(being), cell(to));
      if (shut >= 0) to = point(shut); // угол не пускает: удар о то, что сбоку
      else if (this.s.camp && ZoneFx.bump(this, being, to)) return; // влетел в пузырь
      const c = cell(to);
      const other = this.inTheWay(c);
      const o = this.obj[c];
      const foe = other && other.id ? other : null;
      const into = foe ? 'enemy' : this.tiles[c] === WALL && !other ? 'wall' : 'object';
      const target = foe ? foe.id : other ? other.type : into === 'object' ? o.type : null;
      this.emit({ kind: 'collide', who: id, into, x: to.x, y: to.y, target });
      const plus = by === 'hero' ? this.gear.might : 0;
      const slam = (who) => {
        if (who.hp <= 0) return; // лопнула соседняя едкая личинка
        const amount = this.dice('damage', 'collide', who === this.s.hero ? 'hero' : who.id, R.PUSH.collide, plus);
        if (who === this.s.hero) this.hurtHero(amount, by.type, by.id);
        else this.hurtEnemy(who, amount, 'collide', by === 'hero' ? 'hero' : by.id);
      };
      if (!other && o && (FRAGILE.has(o.type) || o.type === 'oil_barrel')) { // разбилось — клетка свободна
        if (o.type === 'oil_barrel') this.removeObject(o);
        else this.smashObject(o);
        if (mine) this.throwHero(to, 'pushed');
        else this.shoved(being, to);
        if (o.type === 'oil_barrel') this.spill(o, to);
      }
      slam(being);
      if (foe && !this.s.over) slam(foe);
      if (this.s.over) return;
      if (!other && o && o.type === 'brazier') {
        this.scorch(cell(being), R.FIRE.turns, by.type);
        for (const d of STEP) this.igniteOil(cell(being) + d, by.type);
      }
      this.stagger(being);
      if (by === 'hero') CampItems.slammed(this, being);
    }
    /* Ящик или урна разбиты: щебень и содержимое. */
    smashObject(o, loot = true) {
      const { type } = o;
      this.changeObject(o, 'rubble');
      this.emit({ kind: 'break', ...xy(o), what: type });
      if (loot) this.find({ ...xy(o), type });
    }
    /* Бочка разбилась: лужа на клетке at и на свободных соседних, содержимое — герою. Бочки на карте уже нет. */
    spill(barrel, at, lit = false, loot = true, by = null) {
      this.emit({ kind: 'break', ...xy(at), what: 'oil_barrel' });
      const c = cell(at);
      const free = (n) => this.tiles[n] === FLOOR && !this.obj[n];
      const cells = [c, ...STEP.map((d) => c + d).filter((n) => !this.who[n])].filter(free);
      for (const n of cells) {
        const o = { type: 'oil_puddle', ...point(n), blocks: false, opaque: false };
        this.s.map.objects.push(o);
        this.obj[n] = o;
      }
      if (cells.length) this.emit({ kind: 'spill', cells: cells.map(point) });
      if (loot && !barrel.own) this.find({ ...xy(at), type: 'oil_barrel' });
      const source = by || this.fireBy(c);
      if (lit) this.scorch(c, R.FIRE.turns, source);
      for (const n of cells) if (lit || this.fire[n]) this.igniteOil(n, this.fireBy(n) || source);
    }
    /* Бочка катится до первой преграды. true — сдвинулась или разбилась. */
    rollBarrel(o, dx, dy, by = 'hero') {
      const mine = by === 'hero';
      const who = mine ? 'hero' : by.id;
      const from = xy(o);
      const path = [];
      let at = from;
      let hit = 'none';
      let target = null;
      let struck = null;
      const crushed = [];
      this.removeObject(o);
      for (;;) {
        const to = { x: at.x + dx, y: at.y + dy };
        const c = cell(to);
        const b = this.inTheWay(c);
        const q = this.obj[c];
        const shut = AI.corner(this, cell(at), c);
        if (shut >= 0) {
          hit = this.tiles[shut] === WALL ? 'wall' : 'object';
          if (hit === 'object' && this.obj[shut]) target = this.obj[shut].type;
          break;
        }
        if (b === this.s.hero) { hit = 'hero'; target = 'hero'; break; }
        if (b && b.type === 'larva' && this.tiles[c] === FLOOR) { // давит и катится дальше
          crushed.push(b);
          path.push(to);
          at = to;
          if (this.fire[c]) { hit = 'fire'; break; }
          continue;
        }
        if (b) {
          if (b.id) { hit = 'enemy'; target = b.id; struck = b; }
          break;
        }
        if (this.dropAt(c)) { path.push(to); at = to; hit = 'pit'; break; }
        if (this.tiles[c] === WALL) { hit = 'wall'; break; }
        if (this.solid(c)) {
          hit = q.type === 'brazier' ? 'fire' : 'object';
          target = q.type;
          struck = FRAGILE.has(q.type) ? q : null;
          break;
        }
        path.push(to);
        at = to;
        if (this.fire[c]) { hit = 'fire'; break; }
      }
      this.emit({ kind: 'roll', what: 'oil_barrel', from, to: xy(at), path: path.map(xy), hit, target });
      for (const p of path) this.openDoor(cell(p), who, 'open');
      for (const a of crushed) if (!this.s.over && a.hp > 0) this.hurtEnemy(a, this.dice('damage', 'barrel', a.id, R.PUSH.barrel), 'barrel', who);
      if (this.s.over) return true;
      if (hit === 'pit') return true;
      if (hit === 'none') { // встала целой; на вещи и ловушки не встаёт
        const spot = [from, ...path].reverse().find((p) => !this.who[cell(p)] && (!this.obj[cell(p)] || OBJECTS[this.obj[cell(p)].type].decor)) || from;
        this.clearDecor(cell(spot));
        o.x = spot.x;
        o.y = spot.y;
        this.s.map.objects.push(o);
        this.obj[cell(o)] = o;
        return dist(o, from) > 0;
      }
      if (hit === 'enemy') {
        const under = this.tiles[cell(struck)] === FLOOR ? xy(struck) : at;
        this.hurtEnemy(struck, this.dice('damage', 'barrel', struck.id, R.PUSH.barrel), 'barrel', who);
        if (!this.s.over) this.spill(o, under, false, mine, by.type);
        return true;
      }
      if (hit === 'hero') {
        this.hurtHero(this.dice('damage', 'barrel', 'hero', R.PUSH.barrel), 'barrel', who);
        if (!this.s.over) this.spill(o, this.s.hero, false, false, by.type);
        return true;
      }
      if (struck) this.smashObject(struck, mine);
      this.spill(o, at, hit === 'fire', mine, by.type);
      return true;
    }
    clearDecor(c) {
      const o = this.obj[c];
      if (o && o.type === 'web_floor') AI.Bosses.tear(this, o, 'cut');
      else if (o && OBJECTS[o.type].decor) this.removeObject(o);
    }
    shiftCrate(o, dx, dy, quiet = false) {
      const from = xy(o);
      const to = { x: o.x + dx, y: o.y + dy };
      const c = cell(to);
      const { exit } = this.s.map;
      const q = this.obj[c];
      const free = this.dropAt(c) || (this.tiles[c] === FLOOR && (!q || (!q.zone && OBJECTS[q.type].decor)) && !(exit && dist(exit, to) === 0));
      if (this.who[c] || !free || AI.corner(this, cell(o), c) >= 0) {
        if (!quiet) this.emit({ kind: 'message', id: 'shove_blocked', what: o.type });
        return false;
      }
      const fell = this.dropAt(c);
      if (fell) this.removeObject(o);
      else {
        this.clearDecor(c);
        this.obj[cell(o)] = null;
        o.x = to.x;
        o.y = to.y;
        this.obj[c] = o;
      }
      this.fov = null;
      this.emit({ kind: 'shift', what: o.type, from, to, fell });
      return true;
    }
    /* Опрокинуть жаровню: угли на клетку за ней и две соседние. */
    tipBrazier(o, dx, dy, by = null) { // by — враг, который её опрокинул; null — герой
      const cells = AI.fan(o, dx, dy).filter((p) => this.tiles[cell(p)] !== WALL && AI.corner(this, cell(o), cell(p)) < 0);
      this.changeObject(o, 'rubble');
      this.emit({ kind: 'tip', ...xy(o), cells: cells.map(xy) });
      for (const p of cells) {
        const e = this.who[cell(p)];
        if (e && e.id && !e.disguised) {
          const who = by ? by.id : 'hero';
          this.hurtEnemy(e, this.dice('damage', who, e.id, R.FIRE.damage), 'fire', who);
        }
        if (e && e.id) this.strip(e);
        if (this.s.over) return;
      }
      for (const p of cells) { // ящики угли прожигают: содержимое — герою, клетка горит как обычная
        const q = this.obj[cell(p)];
        if (q && q.type === 'crate') this.smashObject(q, !by);
      }
      for (const p of cells) {
        const q = this.obj[cell(p)];
        if (q && (q.type === 'oil_puddle' || q.type === 'oil_barrel')) this.igniteOil(cell(p), by && by.type);
        else if (!this.solid(cell(p))) this.scorch(cell(p), R.FIRE.coals, by && by.type);
      }
    }
    /* Мост, который ляжет, если колонну o повалить в сторону dx, dy: { cells — клетки пропасти под ним, to — пол другого берега }.
     * null — падает наискось, пропасти нет, до берега не достаёт или на пути преграда. */
    bridgeFrom(o, dx, dy) {
      if (dx && dy) return null;
      const cells = [];
      for (let k = 1; k <= R.PUSH.columnReach + 1; k++) {
        const to = { x: o.x + dx * k, y: o.y + dy * k };
        const c = cell(to);
        if (this.tiles[c] === CHASM) cells.push(to);
        else if (cells.length) return this.tiles[c] === FLOOR && !this.isPit(c) ? { cells, to } : null;
        else if (this.tiles[c] === WALL || this.solid(c)) return null;
      }
      return null;
    }
    /* Повалить колонну: падает на две клетки от толкнувшего. Дотянулась до другого берега пропасти — остаётся мостом. */
    toppleColumn(o, dx, dy) {
      const cells = [];
      let at = xy(o);
      for (let k = 1; k <= R.PUSH.columnReach; k++) {
        const to = { x: o.x + dx * k, y: o.y + dy * k };
        const c = cell(to);
        if (this.tiles[c] === WALL || AI.corner(this, cell(at), c) >= 0 || (this.solid(c) && !this.isPit(c))) break;
        cells.push(to);
        at = to;
      }
      const bridge = this.bridgeFrom(o, dx, dy);
      this.changeObject(o, bridge ? 'rubble' : 'column_broken');
      this.emit({ kind: 'topple', from: xy(o), cells: cells.map(xy) });
      this.emit({ kind: 'break', ...xy(o), what: 'column' });
      if (bridge) this.layBridge(o, bridge);
      for (const p of cells) {
        const e = this.who[cell(p)];
        if (e && e.id && !this.s.over) this.hurtEnemy(e, this.dice('damage', 'hero', e.id, R.PUSH.column), 'column', 'hero');
      }
      this.noise(this.s.hero, R.NOISE.column, 'column');
    }
    /* Клетки пропасти под колонной становятся полом. Карта общая с прошлым состоянием, поэтому tiles и bridges заменяются целиком. */
    layBridge(from, { cells, to }) {
      const { map } = this.s;
      map.tiles = map.tiles.slice();
      for (const p of cells) map.tiles[cell(p)] = FLOOR;
      this.tiles = map.tiles;
      map.bridges = [...(map.bridges || []), { from: xy(from), to: xy(to), cells: cells.map(xy) }];
      this.emit({ kind: 'bridge', from: xy(from), to: xy(to), cells: cells.map(xy) });
    }
    /* Удар врага по области задел обстановку: бочка улетает в сторону удара (без dx, dy разбивается на месте), хрупкое ломается. */
    wreck(e, cells, dx = 0, dy = 0) {
      for (const p of cells) {
        if (this.s.over || this.moved) return;
        const o = this.obj[cell(p)];
        if (!o) continue;
        if (o.type === 'oil_barrel') {
          if (dx || dy) this.rollBarrel(o, dx, dy, e);
          else { this.removeObject(o); this.spill(o, p, false, false, e.type); }
        } else if (FRAGILE.has(o.type)) this.smashObject(o, false);
      }
    }

    // ----- критический провал -----

    /* Единица героя на атаке: помеха, а стрела летит дальше и бьёт первое, что встретит. */
    flubHero(e, p) {
      const { hero } = this.s;
      const line = p.style === 'shoot' ? this.ray(hero, e).filter((q) => dist(q, hero) > dist(e, hero)) : [];
      const at = line.find((q) => this.who[cell(q)] || (this.solid(cell(q)) && !this.isPit(cell(q))));
      this.emit({ kind: 'fumble', who: 'hero', cause: 'attack', effect: at ? 'stray' : 'stagger', ...(at ? xy(at) : {}) });
      this.stagger(hero);
      if (!at) return;
      const other = this.who[cell(at)];
      const o = this.obj[cell(at)];
      if (other) {
        if (other.id && !other.disguised) this.hurtEnemy(other, this.dice('damage', 'hero', other.id, p.dice, mainOf(hero) + p.dmg + this.gear.might), p.cause, 'hero');
      } else if (o.type === 'oil_barrel') {
        this.removeObject(o);
        this.spill(o, at);
      } else if (FRAGILE.has(o.type)) this.smashObject(o);
    }
    /* Единица врага на атаке: одно наказание, у каждого вида своё. */
    flubEnemy(e, ranged = false) {
      if (this.natural !== 1 || e.hp <= 0 || this.s.over) return;
      const { hero } = this.s;
      const say = (effect, p) => this.emit({ kind: 'fumble', who: e.id, cause: 'attack', effect, ...(p ? xy(p) : {}) });
      const hitFriend = (a, effect) => {
        say(effect, a);
        this.hurtEnemy(a, this.bite(e, a.id, statsOf(e).dmg), e.type, e.id);
      };
      const mate = (a) => !!a && !!a.id && a !== e && this.fair(a);
      if (e.type === 'shieldbearer') { e.low = true; return say('guard_down'); }
      if (e.type === 'brute' || e.type === 'brute_seesaw') { say('open'); return this.expose(e); }
      if (e.type === 'ghost') { e.noWall = true; return say('no_wall'); }
      if (e.type === 'boss') { e.tangled = true; return say('tangled'); }
      const a = ranged
        ? this.ray(e, hero).filter((p) => dist(p, e) < dist(e, hero)).map((p) => this.who[cell(p)]).find(mate)
        : this.s.enemies.find((q) => mate(q) && near(this, q, e) && near(this, q, hero));
      if (a) return hitFriend(a, ranged ? 'stray' : 'redirect');
      say('stagger');
      this.stagger(e);
    }
    flubCheck(who, purpose) {
      const being = who === 'hero' ? this.s.hero : this.s.enemies.find((q) => q.id === who);
      if (!being) return;
      const save = purpose === 'save';
      this.emit({ kind: 'fumble', who, cause: save ? 'save' : 'escape', effect: save ? 'full' : 'escape' });
      if (save) this.stagger(being);
      else if (who === 'hero' && this.mind.calm) this.emit({ kind: 'message', id: 'calm' });
      else being.clumsy = true;
    }
    /* Толкавший сам отступает от цели, если есть куда, и сбит с толку. */
    recoil(being, from) {
      const mine = being === this.s.hero;
      const to = { x: being.x + Math.sign(being.x - from.x), y: being.y + Math.sign(being.y - from.y) };
      this.emit({ kind: 'fumble', who: mine ? 'hero' : being.id, cause: 'push', effect: 'recoil' });
      if (this.canShove(to, being) && !this.dangerAt(cell(to))) {
        if (mine) this.throwHero(to, 'pushed');
        else {
          const was = xy(being);
          this.place(being, to);
          this.emit({ kind: 'move', who: being.id, from: was, to: xy(to), how: 'pushed' });
          this.openDoor(cell(to), being.id, 'open');
        }
      }
      this.stagger(being);
    }

    // ----- тайник -----

    pullLever() {
      const { map } = this.s;
      const { lever, entry } = map.secret;
      map.secret = { ...map.secret, open: true };
      map.tiles = map.tiles.slice();
      map.tiles[cell(entry)] = FLOOR;
      this.tiles = map.tiles;
      this.fov = null;
      const above = { x: entry.x, y: entry.y - 1 }; // стена над входом теперь видна фасадом
      const walls = map.walls.filter((q) => dist(q, entry) > 0)
        .map((q) => (dist(q, lever) === 0 ? { ...q, overlay: 'wall_lever_on' } : q));
      if (this.tiles[cell(above)] === WALL && !walls.some((q) => dist(q, above) === 0)) {
        walls.push({ ...above, front: Content.WALLS.fronts[0].id, overlay: null });
      }
      map.walls = walls;
      this.emit({ kind: 'secret', lever: xy(lever), entry: xy(entry) });
    }

    // ----- приёмы врагов -----

    /* Урон простого удара; у личинки он всегда один и тот же, без кубика. */
    bite(e, target, [n, sides, plus]) { return n ? this.dice('damage', e.id, target, [n, sides, plus]) : plus; }
    /* Удар врага по герою. false — вплотную уже бьют трое. */
    strike(e, { ranged = false, adv = 0, hold = false, dmg = null, what = null } = {}) {
      const { hero } = this.s;
      if (this.halted === e) return false;
      if (!ranged) {
        if (!this.strikers.has(e.id) && this.strikers.size >= R.AI.maxMelee) return false;
        this.strikers.add(e.id);
      }
      this.fought = true;
      if (adv > 0 && has(hero, 'watchful')) adv = 0; // в спину не ударить
      const st = statsOf(e);
      this.emit({ kind: 'attack', who: e.id, target: 'hero', style: ranged ? 'shoot' : 'melee', from: xy(e), to: xy(hero), ...(what ? { what } : {}) });
      this.plain = !ranged; // простой удар вплотную: его можно парировать
      const outcome = this.attackRoll(e.id, 'hero', st.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), this.heroAc(ranged), this.edge(e, adv + (ranged && AI.lit(this) ? 1 : 0) - (ranged && ZoneFx.headwind(this, e, hero) ? 1 : 0)));
      this.plain = false;
      if (outcome === 'miss') {
        if (ranged && this.gear.mirror !== null) {
          this.hurtEnemy(e, this.dice('damage', 'hero', e.id, st.dmg, this.gear.mirror), 'reflect', 'hero');
        } else if (!ranged) this.prick(e);
        this.flubEnemy(e, ranged);
        return true;
      }
      const [n, sides, plus] = dmg ? dmg : e.type === 'rats' && e.hp * 2 <= e.maxHp ? st.weakDmg : st.dmg;
      const gift = ranged ? null : this.giftOf(e);
      const amount = this.bite(e, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus + (gift && gift.effect === 'damage' ? gift.dmg : 0) + (AI.trait(e, 'fierce') && e.hp * 2 < e.maxHp ? R.TRAITS.fierce.dmg : 0)]);
      this.hurtHero(ranged && this.s.camp ? Camp.soften(this.s, amount) : amount, what || e.type, e.id, ranged);
      if (this.s.over) return true;
      if (what === 'book') this.knock(e);
      if (gift) this.savour(e);
      if (this.s.over || this.moved) return true;
      if (hold && hero.heldBy === null && near(this, e, hero) && !(gift && gift.effect === 'push')) {
        hero.heldBy = e.id;
        this.emit({ kind: 'grab', who: e.id, target: 'hero' });
      }
      if (e.type === 'garrick' && hero.potions > 0) {
        hero.potions--;
        e.stolen++;
        e.mode = 'flee';
        e.steps = 0;
        this.emit({ kind: 'steal', who: e.id, item: 'potion', count: 1 });
      }
      if (!ranged) this.prick(e);
      return true;
    }
    heroAc(ranged) {
      const { hero } = this.s;
      return hero.ac + Camp.guard(this.s) + (ranged ? this.gear.ranged + (has(hero, 'arrowbane') ? R.FEATS.arrowbane.ac : 0) : 0);
    }
    /* Шипастый щит. */
    prick(e) {
      if (this.gear.thorns && e.hp > 0) this.hurtEnemy(e, this.gear.thorns, 'thorns', 'hero');
    }

    /* swap — при удаче не отталкивает, а меняется местами. */
    shoveHero(e, to, swap = false) {
      const { hero } = this.s;
      this.fought = true;
      if (this.firm(e)) {
        return this.emit(swap ? { kind: 'swap', who: e.id, target: 'hero', from: xy(e), to: xy(hero), success: false }
          : { kind: 'push', who: e.id, target: 'hero', to: xy(to), success: false });
      }
      if (swap && this.ward(e, true)) return;
      const ok = this.contest(e.id, 'hero', statsOf(e).str, strOf(hero) + bonusOf(hero.level));
      const { flub } = this;
      if (ok && swap) return this.swapped(e, flub);
      this.emit({ kind: 'push', who: e.id, target: 'hero', to: xy(to), success: ok });
      if (flub === 'push') this.recoil(e, hero);
      if (!ok) return;
      const [dx, dy] = [to.x - hero.x, to.y - hero.y];
      if (!this.canShove(to, hero)) return this.collide(hero, to, e);
      this.throwHero(to, 'pushed');
      if (flub !== 'resist' || this.s.over || this.moved || dist(hero, to) > 0) return;
      this.emit({ kind: 'fumble', who: 'hero', cause: 'resist', effect: 'far' });
      const next = { x: to.x + dx, y: to.y + dy };
      if (!AI.fairShove(this, next)) return;
      if (this.canShove(next, hero)) this.throwHero(next, 'pushed');
      else this.collide(hero, next, e);
    }
    /* Поменять двоих клетками, без событий и последствий. */
    exchange(a, b) {
      for (const q of [a, b]) Elites.loose(this, q);
      const [p, q] = [xy(a), xy(b)];
      Object.assign(a, q);
      Object.assign(b, p);
      for (const q of [a, b]) if (q.mired) q.mired = false;
      this.who[cell(a)] = a;
      this.who[cell(b)] = b;
      this.fov = null;
    }
    /* Враг меняется с героем местами: состязание силы, у увёртливых — ловкости. Можно ли — решает ai.js. */
    swapHero(e) {
      const { hero } = this.s;
      this.fought = true;
      if (this.firm(e)) {
        this.emit({ kind: 'swap', who: e.id, target: 'hero', from: xy(e), to: xy(hero), success: false });
        return false;
      }
      if (this.ward(e, true)) return false;
      const agile = AI.trait(e, 'nimble');
      const ok = this.contest(e.id, 'hero', statsOf(e)[agile ? 'dex' : 'str'], (agile ? dexOf : strOf)(hero) + bonusOf(hero.level));
      const { flub } = this;
      if (ok) this.swapped(e, flub);
      else {
        this.emit({ kind: 'swap', who: e.id, target: 'hero', from: xy(e), to: xy(hero), success: false });
        if (flub === 'push') this.recoil(e, hero);
      }
      return ok;
    }
    swapped(e, flub) {
      const { hero } = this.s;
      this.emit({ kind: 'swap', who: e.id, target: 'hero', from: xy(e), to: xy(hero), success: true });
      this.exchange(e, hero);
      if (e.facing !== undefined) e.facing = AI.dirTo(e, hero);
      this.enterCell();
      if (flub !== 'resist' || this.s.over) return;
      this.emit({ kind: 'fumble', who: 'hero', cause: 'resist', effect: 'stagger' });
      this.stagger(hero);
    }
    /* Свои меняются без состязания. */
    swapFoes(e, a) {
      if (this.ward(e, dist(a, this.s.hero) > dist(e, this.s.hero))) return;
      this.emit({ kind: 'swap', who: e.id, target: a.id, from: xy(e), to: xy(a), success: true });
      this.exchange(e, a);
      if (a.facing !== undefined) a.facing = AI.dirTo(a, this.s.hero);
    }
    /* Героя сдвинули не по его воле. */
    throwHero(to, how) {
      const { hero } = this.s;
      const from = xy(hero);
      if (hero.heldBy !== null) {
        this.emit({ kind: 'release', who: hero.heldBy, target: 'hero' });
        hero.heldBy = null;
      }
      this.place(hero, to);
      this.emit({ kind: 'move', who: 'hero', from, to: xy(to), how });
      if (this.dropAt(cell(to))) return this.fallHero(from);
      this.enterCell();
    }
    fallHero(back) {
      const { hero } = this.s;
      this.emit({ kind: 'fall', who: 'hero', x: hero.x, y: hero.y });
      this.hurtHero(this.dice('damage', 'fall', 'hero', R.FALL), 'fall', 'fall');
      if (this.s.over) return;
      if (this.s.floor >= M.MAX_FLOOR || this.s.camp) { // ниже ничего нет — выбирается обратно
        const at = xy(hero);
        this.place(hero, back);
        this.emit({ kind: 'move', who: 'hero', from: at, to: xy(back), how: 'walk' });
        return;
      }
      this.changeFloor('fall');
    }
    /* Что происходит с героем на новой клетке. */
    enterCell() {
      const { hero } = this.s;
      const c = cell(hero);
      this.openDoor(c, 'hero', 'open');
      if (this.isTrap(c) && !Elites.spring(this, hero)) this.hurtHero(this.dice('damage', 'spikes', 'hero', R.SPIKES), 'spikes', 'spikes');
      Camp.pick(this);
      ZoneFx.heroIn(this);
      const o = this.obj[c];
      if (!this.s.over && o && o.type === 'medicine') {
        this.s.story = Story.takeMedicine(this.s.story);
        this.removeObject(o);
        this.emit({ kind: 'item', item: 'medicine' });
      }
    }
    removeObject(o) {
      const list = this.s.map.objects;
      list.splice(list.indexOf(o), 1);
      if (o.type === 'web_floor') this.goo[cell(o)] = 0;
      if (this.obj[cell(o)] === o) this.obj[cell(o)] = null;
      if (o.opaque) this.fov = null;
    }
    changeObject(o, type) {
      if (o.opaque !== OBJECTS[type].opaque) this.fov = null;
      o.type = type;
      o.blocks = OBJECTS[type].blocks;
      o.opaque = OBJECTS[type].opaque;
    }

    /* more — что ещё запомнить о приёме (from — откуда бросок, at — куда прыжок). */
    telegraph(e, attack, cells, delay, more = {}) {
      e.telegraph = { attack, cells, in: delay, ...more };
      this.emit({ kind: 'telegraph', who: e.id, attack, cells: cells.map(xy), in: delay, ...(more.from ? { from: xy(more.from) } : {}) });
    }
    resolveTelegraph(e) {
      this.area = { attack: e.telegraph.attack }; // весь урон герою отсюда — урон по области, см. Items.guard
      this.landTelegraph(e);
      this.area = null;
    }
    landTelegraph(e) {
      const { attack, cells } = e.telegraph;
      const told = e.telegraph;
      e.telegraph = null;
      this.emit({ kind: 'strike', who: e.id, attack, cells: cells.map(xy) });
      if (attack === 'smash') this.smash(e, cells);
      else if (attack === 'lightning') this.lightning(e, cells);
      else if (AI.STRIKES[attack]) AI.STRIKES[attack](this, e, cells, told);
      else this.chain(e, cells);
      Camp.struck(this, e, attack, cells);
    }
    smash(e, cells) {
      const { hero } = this.s;
      const st = statsOf(e);
      let hit = false;
      const adv = this.edge(e);
      if (cells.some((p) => dist(p, hero) === 0)) {
        this.fought = true;
        const outcome = this.attackRoll(e.id, 'hero', st.atk + (e.buff > 0 ? R.SHAMAN.buffBonus : 0), this.heroAc(false), adv);
        hit = outcome !== 'miss';
        if (hit) {
          const [n, sides, plus] = st.dmg;
          this.hurtHero(this.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), 'brute', e.id);
        }
        if (!hit) this.flubEnemy(e);
        if (!this.s.over) this.prick(e);
      }
      for (const a of this.s.enemies.filter((q) => q !== e && !q.disguised && cells.some((p) => dist(p, q) === 0))) { // и своих
        if (this.s.over) return;
        if (this.tiles[cell(a)] === WALL || a.hp <= 0) continue;
        const outcome = this.attackRoll(e.id, a.id, st.atk, armorOf(a, e));
        if (outcome === 'miss') continue;
        const [n, sides, plus] = st.dmg;
        this.hurtEnemy(a, this.dice('damage', e.id, a.id, [outcome === 'crit' ? n * 2 : n, sides, plus]), 'brute', e.id);
      }
      if (!hit && !this.s.over && !e.open) this.expose(e);
      const [dx, dy] = DIRS8[AI.dirTo(e, cells[0])];
      this.wreck(e, cells, dx, dy);
    }
    /* Открыт для удара: по нему бьют с преимуществом, ближайший ход он пропустит. */
    expose(e) {
      if (e.hp <= 0) return;
      e.open = true;
      this.emit({ kind: 'opening', who: e.id });
    }
    /* Удар по области, который задел героя: спасбросок вдвое снижает урон. */
    areaHit(e, dice, dc, cause) {
      const { hero } = this.s;
      this.fought = true;
      const total = this.dice('damage', e.id, 'area', dice);
      this.hurtHero(this.check('hero', e.id, 'save', dexOf(hero) + Feats.brace(hero, cause), dc) ? Math.floor(total / 2) : total, cause, e.id);
    }
    lightning(e, cells) {
      const S = R.SHAMAN;
      e.cd = S.lightningCooldown;
      const total = this.dice('damage', e.id, 'area', S.lightning);
      const inside = new Set(cells.map(cell));
      const suffer = (id, bonus) => (this.check(id, e.id, 'save', bonus, S.lightningDc) ? Math.floor(total / 2) : total);
      if (inside.has(cell(this.s.hero))) {
        this.hurtHero(Math.floor(suffer('hero', dexOf(this.s.hero)) * this.gear.lightning), 'lightning', e.id);
        if (this.s.over) return;
      }
      for (const a of this.s.enemies.filter((q) => inside.has(cell(q)))) {
        if (a.hp <= 0 || this.s.over || (a.type === 'ghost' && this.tiles[cell(a)] === WALL)) continue;
        this.hurtEnemy(a, suffer(a.id, statsOf(a).dex), 'lightning', e.id);
      }
      for (const c of inside) this.igniteOil(c, e.type);
    }
    chain(e, cells) {
      const { hero } = this.s;
      const block = cells.findIndex((p) => dist(p, hero) === 0 || (this.solid(cell(p)) && !this.isPit(cell(p))));
      if (block >= 0 && dist(cells[block], hero) > 0) { // бочка или ящик на пути цепи
        this.fought = true;
        const [dx, dy] = DIRS8[AI.dirTo(e, cells[0])];
        return this.wreck(e, [cells[block]], dx, dy);
      }
      const at = cells.findIndex((p) => dist(p, hero) === 0);
      if (at < 0) return;
      this.fought = true;
      const outcome = this.attackRoll(e.id, 'hero', statsOf(e).atk, this.heroAc(true), this.edge(e, AI.lit(this) ? 1 : 0));
      if (outcome === 'miss') return this.flubEnemy(e, true);
      const [n, sides, plus] = R.BOSS.chain;
      this.hurtHero(this.dice('damage', e.id, 'hero', [outcome === 'crit' ? n * 2 : n, sides, plus]), 'chain', e.id);
      if (this.s.over) return;
      const to = cells.slice(0, at).find((p) => this.canShove(p) && !this.dropAt(cell(p)));
      if (!to || this.firm(e)) return;
      this.emit({ kind: 'pull', who: e.id, target: 'hero', from: xy(hero), to: xy(to) });
      this.throwHero(to, 'pulled');
    }

    /* Напуганный черепом ужаса: шаг прочь от героя, а если некуда — жмётся на месте. */
    panic(e) {
      if (e.type === 'mimic' || e.type === 'cocoon') return;
      const { hero } = this.s;
      const pass = AI.terrain(this, e);
      const free = (c) => pass(c) && !this.who[c];
      const worth = (c) => dist(point(c), hero) * 10 + around(this, c).filter(free).length;
      const best = around(this, cell(e)).filter((c) => free(c) && dist(point(c), hero) > dist(e, hero))
        .sort((a, b) => worth(b) - worth(a) || a - b)[0];
      this.scared = e;
      if (best !== undefined) this.moveEnemy(e, point(best));
      this.scared = null;
    }

    healEnemy(e, ally, dice) {
      this.restore(ally, this.dice('heal', e.id, ally.id, dice), 'shaman', e.id);
    }
    buff(e, ally, turns) {
      ally.buff = turns;
      this.emit({ kind: 'buff', who: e.id, target: ally.id, turns });
    }
    haggle(e) {
      Object.assign(e, { mode: 'deal', dealLeft: R.GARRICK.offerTurns });
      this.emit({ kind: 'offer', who: e.id });
    }
    /* Гаррик сдался — его крысы разбегаются. */
    scatter(e) {
      for (const a of this.s.enemies.filter((q) => q.brood === e.id)) {
        this.emit({ kind: 'scatter', who: a.id, ...xy(a) });
        this.remove(a);
      }
    }
    callRats(e, burrow) {
      const pass = (c) => this.tiles[c] === FLOOR && !this.solid(c) && !this.isTrap(c) && !this.fire[c] && !this.who[c];
      const spot = around(this, cell(burrow)).find(pass);
      if (spot === undefined) return false;
      this.spawn('rats', point(spot), 'burrow', { brood: e.id, xp: 0 });
      return true;
    }
    escape(e) {
      this.emit({ kind: 'escape', who: e.id, item: 'potion', count: e.stolen });
      this.remove(e);
    }

    reveal(e, crit) {
      const first = !e.bared;
      e.disguised = null;
      e.bared = true;
      e.mode = 'chase';
      e.lost = 0;
      this.fov = null;
      this.emit({ kind: 'reveal', who: e.id, x: e.x, y: e.y, crit });
      if (e.type === Foes.TREE) Foes.bared(this, e);
      if (first && e.swallowed) this.emit({ kind: 'artifact', who: e.id, ...e.swallowed });
    }

    // ----- мимик: чем и когда пользуется, решает ai.js -----

    /* Свойство проглоченной вещи (Items.mimicGift) или null. */
    giftOf(e) { return e.swallowed ? Items.mimicGift(e.swallowed.item) : null; }
    /* Снова замер предметом там, где стоит. */
    hide(e) {
      Object.assign(e, { disguised: e.disguise, mode: 'sleep', leapt: false, telegraph: null, open: false });
      this.fov = null;
    }
    clamUp(e) {
      e.shut = true;
      this.emit({ kind: 'message', id: 'mimic_shut', who: e.id });
    }
    /* Разовое свойство: дым вокруг мимика, споры на нём или испуг героя — удары героя с помехой. */
    unleash(e, { effect, turns }) {
      e.used = true;
      if (effect === 'smoke') this.puff(AI.around(this, cell(e)).concat(cell(e)).filter((c) => this.tiles[c] === FLOOR).map(point), turns + 1);
      else if (effect === 'spores') e.spores = turns + 1;
      else this.s.hero.scared = turns + 1;
      if (effect !== 'smoke') this.emit({ kind: 'message', id: 'mimic_' + effect, who: e.id, turns });
    }
    /* Укус попал: что добавляет проглоченная вещь. */
    savour(e) {
      const { hero } = this.s;
      const gift = this.giftOf(e);
      if (!gift) return;
      if (gift.effect === 'heal') this.restore(e, gift.heal, 'leech', e.id);
      else if (gift.effect === 'cold') this.stagger(hero);
      else if (gift.effect === 'fire') this.scorch(cell(hero), gift.burn, e.type);
      else if (gift.effect === 'wound') {
        Object.assign(hero, { wound: gift.wound, woundLeft: gift.woundTurns, woundBy: e.type });
        this.emit({ kind: 'wound', who: 'hero', turns: gift.woundTurns });
      } else if (gift.effect === 'push') {
        const [dx, dy] = DIRS8[AI.dirTo(e, hero)];
        const to = { x: hero.x + dx, y: hero.y + dy };
        if (AI.fairShove(this, to)) this.shoveHero(e, to);
      }
    }
    /* Герой промахнулся по мимику с зеркальным щитом. */
    rebound(e, p) {
      const gift = this.giftOf(e);
      if (!gift || gift.effect !== 'reflect' || this.s.over) return;
      const { hero, turn } = this.s;
      if (p.style !== 'shoot') return this.stagger(hero);
      if (e.backAt !== undefined && turn - e.backAt < gift.every) return;
      e.backAt = turn;
      this.hurtHero(this.dice('damage', e.id, 'hero', p.dice), 'reflect', e.id, true);
    }
    /* Книга сбивает с ног: проверка силы или шаг назад; в яму, огонь и на шипы не толкает. */
    knock(e) {
      const { hero } = this.s;
      if (hero.heldBy !== null || this.firm(e) || this.check('hero', e.id, 'save', strOf(hero) + bonusOf(hero.level), R.MIMIC.bookDc)) return;
      const [dx, dy] = DIRS8[AI.dirTo(e, hero)];
      const to = { x: hero.x + dx, y: hero.y + dy };
      if (this.canShove(to, hero) && !this.dangerAt(cell(to))) this.throwHero(to, 'pushed');
    }
    /* Мимик-дверь исчезает и копит срок; прячется вне списка врагов, в state.lurkers. */
    vanish(e) {
      const { s } = this;
      this.emit({ kind: 'vanish', who: e.id });
      this.remove(e);
      const back = Math.max(s.turn + this.int(...R.MIMIC.lurk), (e.cameAt === undefined ? -R.MIMIC.again : e.cameAt) + R.MIMIC.again);
      s.lurkers = [...(s.lurkers || []), { ...e, telegraph: null, open: false, shut: false, lost: 0, back }];
    }
    /* Срок вышел и место нашлось — встаёт дверью. Без события: заметить должен сам игрок. */
    prowl() {
      const { s } = this;
      for (const old of s.lurkers || []) {
        if (s.turn < old.back) continue;
        const c = AI.ambush(this);
        if (c < 0) continue;
        s.lurkers = s.lurkers.filter((q) => q !== old);
        const { back, ...e } = old;
        Object.assign(e, point(c), { home: point(c), disguised: 'door', mode: 'sleep', cameAt: s.turn });
        s.enemies.push(e);
        this.who[c] = e;
        this.fov = null;
      }
    }

    // ----- огонь и зараза -----

    fireBy(c) {
      const f = this.s.fires.find((q) => cell(q) === c);
      return (f && f.by) || null;
    }
    /* by — вид врага, который поджёг; огонь от огня его наследует. */
    ignite(cells, turns, by = null) {
      const lit = [];
      for (const c of cells) {
        if (this.tiles[c] !== FLOOR || this.fire[c]) continue;
        if (this.done && AI.seals(this, c)) continue; // последний выход из-под удара не загорается
        this.fire[c] = 1;
        this.s.fires.push({ ...point(c), left: turns, ...(by ? { by } : {}) });
        lit.push(point(c));
      }
      if (!lit.length) return;
      this.anyFire = true;
      this.emit({ kind: 'fire', cells: lit });
      for (const p of lit) this.igniteOil(cell(p), by);
      for (const body of this.s.corpses.filter((k) => this.fire[cell(k)])) this.dropCorpse(body, 'burned');
    }
    douse(c) {
      if (!this.fire[c]) return;
      this.fire[c] = 0;
      this.s.fires = this.s.fires.filter((f) => cell(f) !== c);
      this.anyFire = this.s.fires.length > 0;
      this.emit({ kind: 'fire_out', cells: [point(c)] });
    }
    /* Поджечь клетку; если уже горит — не меньше чем на turns. */
    scorch(c, turns, by = null) {
      const old = this.s.fires.find((f) => cell(f) === c);
      if (!old) return this.ignite([c], turns, by);
      old.left = Math.max(old.left, turns);
      if (by) old.by = by;
    }
    /* Лужа вспыхивает на месте, бочка — вместе с соседними клетками. */
    igniteOil(c, by = null) {
      const o = this.obj[c];
      if (AI.Bosses.kindle(this, o, by)) return;
      if (!o || (o.type !== 'oil_puddle' && o.type !== 'oil_barrel')) return;
      this.removeObject(o);
      const cells = [c];
      if (o.type === 'oil_barrel') {
        this.emit({ kind: 'break', x: o.x, y: o.y, what: 'oil_barrel' });
        for (const s of STEP) if (!this.solid(c + s) || this.obj[c + s].type === 'oil_barrel') cells.push(c + s);
      }
      this.fire[c] = 0; // клетка могла уже гореть: масло продлевает огонь
      this.s.fires = this.s.fires.filter((f) => cell(f) !== c);
      this.ignite(cells, R.FIRE.turns, by);
    }
    // ----- дым: в нём герой бьёт с помехой -----

    smoky(p) { return this.s.smoke.some((q) => q.x === p.x && q.y === p.y); }
    puff(cells, turns) {
      this.s.smoke = [...this.s.smoke.filter((q) => !cells.some((p) => dist(p, q) === 0)), ...cells.map((p) => ({ ...xy(p), left: turns }))];
      this.emit({ kind: 'smoke', cells: cells.map(xy) });
    }
    thinSmoke() {
      const { s } = this;
      if (!s.smoke.length) return;
      for (const q of s.smoke) q.left--;
      const out = s.smoke.filter((q) => q.left <= 0).map(xy);
      s.smoke = s.smoke.filter((q) => q.left > 0);
      if (out.length) this.emit({ kind: 'smoke_out', cells: out });
    }
    infect(c) {
      if (this.tiles[c] !== FLOOR) return;
      const old = this.s.infection.find((f) => cell(f) === c);
      if (old) { old.left = R.MICROBE.infectTurns; return; }
      this.infected[c] = 1;
      this.s.infection.push({ ...point(c), left: R.MICROBE.infectTurns });
      this.emit({ kind: 'infect', cells: [point(c)] });
    }

    // ----- конец хода -----

    endTurn() {
      const { s } = this;
      this.guarded = false;
      this.halted = null;
      this.popSwollen();
      if (s.over) return;
      ZoneFx.before(this); // порыв, качели, пузыри — раньше союзников и врагов
      if (s.over) return;
      Camp.before(this);
      const order = s.enemies.slice().sort((a, b) => dist(a, s.hero) - dist(b, s.hero) || (a.type === 'larva') - (b.type === 'larva') || a.id - b.id); // личинки последними: ударят только трое
      if (this.fought) this.fightNoise();
      for (const e of order) {
        if (s.over || this.moved) return;
        if (s.camp && Camp.skips(this, e)) continue; // герой только что пришёл
        if (e.hp > 0 && this.who[cell(e)] === e && !Items.beforeTurn(this, e)) AI.takeTurn(this, e);
      }
      if (s.over || this.moved) return;
      if (this.fought) this.fightNoise();
      this.dragonTurn();
      this.burn();
      if (s.over) return;
      this.sicken();
      if (s.over) return;
      AI.Bosses.upkeep(this);
      if (s.over) return;
      if (s.hero.scared > 0) s.hero.scared--;
      if (s.hero.woundLeft > 0) {
        s.hero.woundLeft--;
        this.hurtHero(s.hero.wound, 'wound', 'wound', false, s.hero.woundBy);
        if (s.over) return;
      }
      this.thinSmoke();
      this.dryGoo();
      this.mull();
      for (const body of s.corpses.filter((k) => k.eaten >= R.RATS.eatTurns)) this.dropCorpse(body, 'eaten');
      Items.afterTurn(this);
      this.prowl();
      ZoneFx.after(this);
      if (s.camp) CampItems.after(this);
      if (s.over) return;
      Camp.after(this);
      s.turn++;
    }
    /* Ход лагеря, пока героя на карте нет: союзники, налётчики, огонь (places.js). Обычные враги доживают отдельно. */
    siegeTurn() {
      const { s } = this;
      const { pot } = s.camp;
      this.absent = true;
      this.popSwollen();
      Camp.before(this);
      for (const e of s.enemies.filter((q) => q.raid !== undefined).sort((a, b) => dist(a, pot) - dist(b, pot) || a.id - b.id)) {
        if (e.hp > 0 && this.who[cell(e)] === e && !Items.beforeTurn(this, e)) AI.takeTurn(this, e);
      }
      this.burn();
      this.thinSmoke();
      this.dryGoo();
      for (const body of s.corpses.filter((k) => k.eaten >= R.RATS.eatTurns)) this.dropCorpse(body, 'eaten');
      Camp.siege(this);
    }
    /* Действие записок идёт к концу. */
    mull() {
      const { s } = this;
      if (!s.reading || !s.reading.effects.length) return;
      const { reading, heal, ended } = Reading.tick(s.reading);
      s.reading = reading;
      if (heal) this.restore(s.hero, heal, 'clarity', 'hero');
      for (const id of ended) this.emit({ kind: 'effect_end', id });
    }
    /* Единица при чтении: шум, огонь или сон наяву. */
    mishap(m) {
      const { hero } = this.s;
      if (m.kind === 'oath') return this.noise(hero, m.radius, 'oath');
      if (m.kind === 'fire') {
        const free = around(this, cell(hero)).filter((c) => this.tiles[c] === FLOOR && !this.obj[c] && !this.who[c] && !this.fire[c]);
        if (free.length) this.ignite([this.pick(free)], m.turns);
        return this.hurtHero(this.dice('damage', 'fire', 'hero', m.damage), 'fire', 'fire');
      }
      const f = AI.field([cell(hero)], (c) => this.tiles[c] === FLOOR && !this.solid(c) && !this.isTrap(c) && !this.fire[c], this);
      const [least, most] = m.distance; // не вплотную: до первого удара у героя есть ход
      for (let i = 0; i < m.count; i++) {
        const spots = [];
        for (let c = 0; c < N; c++) if (f[c] >= least && f[c] <= most && !this.who[c]) spots.push(point(c));
        const at = spots.length ? this.pick(spots) : this.freeNear(hero);
        if (at) this.spawn(m.type, at, 'dream');
      }
    }
    /* Шум боя один на ход, где бы сколько ни били. */
    fightNoise() {
      if (this.noisy) return;
      this.noisy = true;
      this.noise(this.s.hero, R.NOISE.fight, 'fight');
    }
    burn() {
      const { s } = this;
      if (!s.fires.length) return;
      const standing = [s.hero, ...s.enemies].filter((b) => this.fire[cell(b)]);
      for (const b of standing) {
        if (b === s.hero) this.hurtHero(this.dice('damage', 'fire', 'hero', R.FIRE.damage), 'fire', 'fire', false, this.fireBy(cell(b)));
        else if (b.hp > 0) this.hurtEnemy(b, this.dice('damage', 'fire', b.id, R.FIRE.damage), 'fire', 'fire');
        if (s.over) return;
      }
      Camp.burn(this);
      for (const body of s.corpses.filter((k) => this.fire[cell(k)])) this.dropCorpse(body, 'burned');
      const burning = s.fires.slice(); // огонь перекидывается на соседнее масло
      const out = [];
      for (const f of burning) if (--f.left <= 0) out.push(xy(f));
      if (out.length) {
        s.fires = s.fires.filter((f) => f.left > 0);
        for (const p of out) this.fire[cell(p)] = 0;
        this.emit({ kind: 'fire_out', cells: out });
      }
      for (const f of burning) for (const d of STEP) this.igniteOil(cell(f) + d, f.by);
    }
    sicken() {
      const { s } = this;
      if (!s.infection.length) return;
      if (this.infected[cell(s.hero)] === 1) {
        this.hurtHero(this.dice('damage', 'infection', 'hero', R.MICROBE.infect), 'infection', 'infection');
      }
      for (const f of s.infection) f.left--;
      s.infection = s.infection.filter((f) => f.left > 0);
      this.infected.fill(0);
      for (const f of s.infection) this.infected[cell(f)] = 1;
    }

    /* Вылеченный дракошка раз в несколько ходов выжигает линию к ближайшему микробу. Героя не трогает. */
    dragonTurn() {
      const { s } = this;
      const dragon = s.map.dragon;
      const germs = s.enemies.filter((e) => e.type === 'microbe');
      if (!dragon || s.story.dragon !== 'cured' || !germs.length) return;
      if (s.dragonFire) {
        const cells = s.dragonFire;
        s.dragonFire = null;
        this.emit({ kind: 'strike', who: 'dragon', attack: 'dragon_fire', cells: cells.map(xy) });
        const inside = new Set(cells.map(cell));
        const hit = germs.filter((e) => inside.has(cell(e)));
        if (hit.length) {
          const total = this.dice('damage', 'dragon', 'area', R.DRAGON.fire);
          for (const e of hit) this.hurtEnemy(e, total, 'dragon_fire', 'dragon');
        }
        const clean = s.infection.filter((f) => inside.has(cell(f)));
        if (clean.length) {
          s.infection = s.infection.filter((f) => !inside.has(cell(f)));
          for (const f of clean) this.infected[cell(f)] = 0;
          this.emit({ kind: 'cleanse', cells: clean.map(xy) });
        }
      }
      if (--s.dragonCd > 0) return;
      s.dragonCd = R.DRAGON.every;
      const near = s.enemies.filter((e) => e.type === 'microbe')
        .sort((a, b) => dist(a, dragon) - dist(b, dragon) || a.id - b.id)[0];
      if (!near) return;
      s.dragonFire = this.ray(dragon, near);
      this.emit({ kind: 'telegraph', who: 'dragon', attack: 'dragon_fire', cells: s.dragonFire.map(xy), in: 1 });
    }
    /* Клетки по прямой от a через b до стены. */
    ray(a, b) {
      const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      const cells = [];
      for (let i = 1; i < W + H; i++) {
        const p = { x: Math.round(a.x + (b.x - a.x) * i / n), y: Math.round(a.y + (b.y - a.y) * i / n) };
        if (!M.inside(p.x, p.y) || this.tiles[cell(p)] === WALL) break;
        cells.push(p);
      }
      return cells;
    }

    // ----- этажи, отдых, сюжет -----

    changeFloor(by) {
      const { s } = this;
      s.floor++;
      s.hero.heldBy = null;
      s.hero.surge = false;
      if (has(s.hero, 'lucky')) s.hero.rerolls = R.FEATS.lucky.rerolls;
      Items.newFloor(s.hero);
      Feats.newFloor(s.hero);
      setFloor(s, prepareMap(M.generate(s.seed, s.floor), s), this);
      this.index();
      this.moved = true;
      this.emit({ kind: 'floor', floor: s.floor, by });
    }
    shortRest() {
      const { hero } = this.s;
      this.emit({ kind: 'rest', type: 'short' });
      while (hero.hitDice > 0 && hero.maxHp - hero.hp >= R.HERO.restMissing) {
        hero.hitDice--;
        this.restore(hero, Math.floor(this.dice('heal', 'hero', 'hero', [1, R.HERO.hitDie, R.HERO.con], 0, { hitDie: true }) * (this.gear.mend || 1)), 'rest', 'hero');
      }
      this.refresh();
    }
    refresh() {
      const { hero } = this.s;
      hero.secondWind = hero.level >= R.HERO.windLevel ? 2 : 1;
      hero.actionSurge = hero.level >= R.HERO.surgeLevel ? 1 : 0;
    }
    storyStep() {
      const { s } = this;
      const { dragon } = s.map;
      if (!dragon || s.over || s.enemies.some((e) => R.BOSSES.includes(e.type))) return;
      const met = Story.meetDragon(s.story, dragon, s.hero, (x, y) => {
        const c = y * W + x;
        return M.inside(x, y) && this.tiles[c] === FLOOR && !this.solid(c) && !this.who[c];
      });
      s.story = met.run;
      if (!met.event) return;
      this.emit({ kind: 'story', id: met.event });
      if (met.event === 'sick') return this.finish('win', 'sick', 'dragon');
      dragon.type = 'dragon';
      s.dragonCd = R.DRAGON.every;
      this.spawn('microbe', met.run.microbe, 'story');
    }
  }

  // ---------- создание ----------

  const bitStats = () => ({ hp: R.MICROBE_BIT.hp, maxHp: R.MICROBE_BIT.hp, xp: R.MICROBE_BIT.xp });

  /* Мимик-сундук проглотил вещь: ступень как в сундуке, но не ниже необычной; свой генератор — остальные броски не сдвигает. */
  function swallow(s, e) {
    const roll = Items.roll(M.createRng(s.seed + '|' + s.floor + '|mimic'), s.hero, { skip: s.camp ? R.CAMP.treasure.unfit : [] });
    const item = { ...roll, tier: Math.max(R.MIMIC_GIFT.minTier, roll.tier) };
    const { text, hp = 0 } = Items.mimicGift(item);
    e.swallowed = { item, effect: text };
    e.hp += hp;
    e.maxHp += hp;
  }

  function makeEnemy(s, src, rng) {
    const st = R.ENEMIES[src.type];
    const drowsy = !R.BOSSES.includes(src.type) && rng.chance(R.AI.sleepChance);
    const asleep = src.asleep === undefined ? drowsy : src.asleep; // карта лагеря решает сама
    const e = {
      id: s.nextId++, type: src.type, x: src.x, y: src.y, hp: st.hp, maxHp: st.hp, xp: st.xp,
      mode: asleep ? 'sleep' : 'patrol', base: asleep ? 'sleep' : 'patrol',
      home: xy(src), goal: null, stuck: 0, patience: 0, searchLeft: 0, hurt: false,
      telegraph: null, buff: 0, cd: 0, staggered: false,
    };
    if (src.pack !== undefined) e.pack = src.pack;
    if (src.squad !== undefined) e.squad = src.squad;
    if (src.traits && src.traits.length) e.traits = src.traits;
    if (src.type === 'rats') e.scents = [];
    if (src.type === 'mimic') Object.assign(e, { disguised: src.disguise || 'chest', disguise: src.disguise || 'chest', mode: 'sleep', base: 'sleep' });
    if (e.disguise === 'chest') swallow(s, e);
    if (src.type === 'shieldbearer') e.facing = src.facing === undefined ? rng.int(0, 3) : src.facing;
    if (src.type === 'shaman') Object.assign(e, { healCd: 0, buffCd: 0, retreated: false });
    if (src.type === 'garrick') Object.assign(e, { stolen: 0, offered: false, dealLeft: 0, steps: 0 });
    if (R.BOSSES.includes(src.type)) e.free = false;
    if (src.sick) e.sick = true;
    if (src.type === 'slime' || src.type === 'larva') e.rested = false;
    if (src.type === 'larva') Object.assign(e, { meal: 0, fed: 0 });
    if (src.type === 'rats') e.xp = R.RATS.xp[s.floor];
    if (src.type === 'brute' || src.type === 'brute_seesaw') e.open = false;
    if (AI.Movers.keen(e)) AI.Movers.hone(e, s.floor);
    if (e.traits && e.xp) e.xp = Math.round(e.xp * R.TRAITS.reward * (e.xp < 1 ? 4 : 1)) / (e.xp < 1 ? 4 : 1); // мелочь — до четвертей
    if (s.camp) { Foes.born(e, src, rng); Camp.harden(e); }
    return e;
  }

  /* Копия карты с поправкой на сюжет; клетки — обычный массив, чтобы переживать JSON. */
  function prepareMap(map, s) {
    const out = { ...map, tiles: Array.from(map.tiles), objects: map.objects.map((o) => ({ ...o })) };
    if (s.story.medicine) out.objects = out.objects.filter((o) => o.type !== 'medicine');
    if (out.dragon) out.dragon = { ...out.dragon };
    delete out.enemies; // живут в state.enemies
    delete out.boss;
    out.spawn = [...(map.enemies || []), map.boss].filter(Boolean);
    return out;
  }

  function setFloor(s, map, rng) {
    M.useMap(map);
    const { spawn } = map;
    delete map.spawn;
    s.map = map;
    s.hero.x = map.start.x;
    s.hero.y = map.start.y;
    s.enemies = spawn.map((e) => makeEnemy(s, e, rng));
    s.corpses = [];
    s.fires = [];
    s.infection = [];
    s.smoke = [];
    s.goo = [];
    s.acid = [];
    s.swollen = [];
    s.lurkers = [];
    s.hero.scared = 0;
    s.dragonFire = null;
    s.dragonCd = 0;
    s.itemFound = false; // была ли вещь в сундуках этажа
    s.exitOpen = false;
    const laid = Reading.place(s.seed, s.floor, map, s.enemies, s.reading || Reading.fresh(), Reading.foesOf(M.runPlan(s.seed)));
    s.reading = laid.reading;
    if (laid.table) map.objects.push({ type: 'table', ...laid.table, blocks: OBJECTS.table.blocks, opaque: OBJECTS.table.opaque });
    for (const n of laid.notes) map.objects.find((o) => o.type === 'table' && dist(o, n) === 0).note = n.id;
  }

  /* Герой пробы второго уровня: сразу опытный и одетый. Черты выберет первым делом, подряд (owedFeats). */
  function seasoned(hero) {
    const { level, potions, gear } = R.CAMP_HERO;
    hero.level = level; // от уровня зависят характеристики, а от них — числа вещей
    hero.gear = { ...hero.gear };
    for (const [slot, [id, tier]] of Object.entries(gear[hero.kind])) hero.gear[slot] = Items.make(id, tier);
    const st = Items.stats(hero);
    const maxHp = hero.maxHp + (level - 1) * (R.HERO.hpPerLevel + R.HERO.con) + st.hp;
    Object.assign(hero, { potions, xp: R.HERO.xp[level], hitDice: level, actionSurge: level >= R.HERO.surgeLevel ? 1 : 0, secondWind: level >= R.HERO.windLevel ? 2 : 1, ac: st.ac, maxHp, hp: maxHp });
  }

  /* options.fallen — прошлый герой, ставший Тёмным, options.name — имя нынешнего (camp-final.js).
   * options.level — 'camp': проба второго уровня (docs/camp-trial.md) со своей картой и готовым героем; без него — обычное подземелье.
   * options.kind — sword | bow; options.known — id записок, прочитанных в прошлых забегах (Diary.known); options.map — готовая карта вместо сгенерированной, options.floor — её этаж (для тестов и проб). */
  function createRun(seed, options = {}) {
    const max = R.HERO.baseHp + R.HERO.con;
    const kind = options.kind === 'bow' ? 'bow' : 'sword';
    const camp = options.level === 'camp';
    const s = {
      seed: String(seed), rng: M.hashString(String(seed) + '|combat') | 0, floor: options.floor || 1, turn: 0, nextId: 1,
      over: null, story: Story.newRun(), reading: Reading.fresh(options.known),
      hero: {
        kind, x: 0, y: 0, hp: max, maxHp: max, level: 1, xp: 0, ac: 0, hitDice: 1,
        secondWind: 1, actionSurge: 0, surge: false, potions: R.HERO.potions, heldBy: null, mired: false,
        gold: 0, gear: Items.startGear(kind), feats: [], rerolls: 0, staggered: false, freeStep: false, sweep: null,
        charges: {}, mark: null, pact: false, spores: 0, unseen: 0, veilAt: 0, steps: 0, wound: 0, woundLeft: 0, woundBy: null, scared: 0,
      },
      choices: [], foes: 0, itemFound: false, exitOpen: false,
      map: null, enemies: [], corpses: [], fires: [], infection: [], smoke: [], goo: [], swollen: [], lurkers: [], dragonFire: null, dragonCd: 0,
    };
    s.hero.ac = Items.stats(s.hero).ac;
    const rng = { // тот же генератор, что в мире, но до его появления
      chance: (p) => World.prototype.next.call({ s }) < p,
      int: (lo, hi) => lo + Math.floor(World.prototype.next.call({ s }) * (hi - lo + 1)),
      next: () => World.prototype.next.call({ s }),
      pick: (list) => list[Math.floor(World.prototype.next.call({ s }) * list.length)],
    };
    if (camp) seasoned(s.hero);
    const map = options.map || (camp ? CampMap.build(M.createRng(s.seed + '|camp')) : M.generate(s.seed, s.floor));
    setFloor(s, prepareMap(map, s), rng);
    if (!camp) return s;
    Camp.init(s, rng); // кладёт state.camp
    Camp.Final.enlist(s, options.fallen, options.name);
    s.choices = owedFeats(s);
    return s;
  }

  /* Меняющиеся части копируются. Общие (клетки, комнаты, стены, тайник, вещи, черты, очередь выбора)
   * никогда не правятся на месте, только заменяются целиком. */
  function clone(s) {
    const { map } = s;
    return {
      ...s, over: s.over && { ...s.over }, story: { ...s.story }, hero: { ...s.hero },
      map: { ...map, objects: map.objects.map((o) => ({ ...o })), dragon: map.dragon ? { ...map.dragon } : map.dragon },
      enemies: s.enemies.map((e) => ({ ...e, telegraph: e.telegraph && { ...e.telegraph } })), // summon заменяют целиком
      corpses: s.corpses.map((k) => ({ ...k })),
      fires: s.fires.map((f) => ({ ...f })),
      infection: s.infection.map((f) => ({ ...f })),
      goo: (s.goo || []).map((q) => ({ ...q })),
      acid: (s.acid || []).map((q) => ({ ...q })),
      swollen: (s.swollen || []).slice(), // тельца на месте не правят, только заменяют
      smoke: (s.smoke || []).map((q) => ({ ...q })), // в старых сохранениях дыма нет
      lurkers: (s.lurkers || []).map((e) => ({ ...e })),
      ...(s.camp ? { camp: ZoneFx.clone(Camp.clone(s.camp)) } : {}),
    };
  }

  const Travel = Places.create({ World, makeEnemy, prepareMap, clone });

  // ---------- действия героя: true — ход потрачен, false — отказ, FREE — сделано, но ход не потрачен ----------

  const FREE = 'free';
  const STEP_LEFT = 'step'; // толчок, «Отскок» или «Второе дыхание»: дальше может быть шаг

  /* Опасно ли стоять на месте, насколько видит игрок: на виду бодрый враг, сюда придётся объявленный удар, под ногами огонь или зараза.
   * Спрятанных врагов и мимиков не считает: иначе предложение шага их выдало бы. */
  function exposed(w) {
    const { s } = w;
    const here = cell(s.hero);
    const aimed = [...s.enemies.filter((e) => e.telegraph).map((e) => e.telegraph.cells), ...s.enemies.filter((e) => e.summon).map((e) => e.summon.at), ...(s.swollen || []).map((b) => b.cells)];
    return !!w.fire[here] || !!w.infected[here] || aimed.some((cells) => cells.some((p) => cell(p) === here)) ||
      s.enemies.some((e) => e.hp > 0 && !e.disguised && e.mode !== 'sleep' && e.mode !== 'deal' && e.type !== 'cocoon' && w.heroSees(cell(e)));
  }

  const refuse = (w, reason, a) => {
    w.emit(a && a.x !== undefined ? { kind: 'invalid', reason, x: a.x, y: a.y } : { kind: 'invalid', reason });
    return false;
  };
  const adjacent = (w, a) => Number.isInteger(a.x) && Number.isInteger(a.y) && M.inside(a.x, a.y) && near(w, a, w.s.hero);

  /* Постоял рядом с мимиком и уходит на a — тот хватает или отбрасывает: true. */
  function grabbed(w, a) {
    const { hero } = w.s;
    for (const q of around(w, cell(hero))) {
      const e = w.who[q];
      const at = cell(hero);
      if (e && e.disguised && e.disguised !== Foes.TREE && !near(w, e, a) && (bite(w, e) || w.s.over || w.moved || cell(hero) !== at)) return true;
    }
    return false;
  }
  /* Первая клетка провала между героем и a, если через него можно перепрыгнуть, иначе null. Углы — как у шага. «Плащ сквозняка» берёт и две клетки. */
  function gapTo(w, a) {
    const { hero, map } = w.s;
    if (!w.s.camp || !Number.isInteger(a.x) || !Number.isInteger(a.y) || !M.inside(a.x, a.y)) return null;
    const far = dist(a, hero);
    if (far < 2 || far > (w.gear.leap || 1) + 1) return null;
    const [dx, dy] = [(a.x - hero.x) / far, (a.y - hero.y) / far];
    if (!Number.isInteger(dx) || !Number.isInteger(dy)) return null;
    const gap = Array.from({ length: far - 1 }, (_, i) => ({ x: hero.x + dx * (i + 1), y: hero.y + dy * (i + 1) }));
    const [over] = gap;
    const wall = (x, y) => w.tiles[cell({ x, y })] === WALL;
    if (gap.some((p) => w.tiles[cell(p)] !== CHASM) || (dx && dy && [hero, ...gap].some((p) => wall(p.x + dx, p.y) || wall(p.x, p.y + dy)))) return null;
    return w.canStand(cell(a)) && !w.isPit(cell(a)) && !(map.exits || []).some((q) => dist(q, a) === 0) ? over : null;
  }

  /* Рядом, но угол закрыт — или просто далеко. */
  const farOff = (w, a) => (Number.isInteger(a.x) && Number.isInteger(a.y) && dist(a, w.s.hero) === 1 ? 'corner' : 'not_adjacent');

  const atLever = (w, a) => !!w.s.map.secret && dist(w.s.map.secret.lever, a) === 0;
  function lever(w, a) {
    if (w.s.map.secret.open) return refuse(w, 'lever_used', a);
    w.pullLever();
    return true;
  }

  /* Удар издали по сундуку, двери или шкафу: мимик это или нет, станет видно только теперь. */
  function probe(w, a) {
    const c = cell(a);
    if (w.who[c]) {
      w.assault(w.who[c]);
      return true;
    }
    const { hero } = w.s;
    w.emit({ kind: 'attack', who: 'hero', target: null, style: hero.kind === 'bow' ? 'shoot' : 'melee', from: xy(hero), to: xy(a) });
    w.emit({ kind: 'message', id: 'arrow_wasted', ...xy(a), what: w.obj[c].type });
    w.fought = true; // шумит как бой
    return true;
  }

  function bite(w, e) {
    w.reveal(e, false);
    if (Feats.wary(w, e)) return false;
    w.strike(e, { hold: true });
    return w.s.hero.heldBy === e.id;
  }

  /* Защита мимика: вещь внутри, захлопнулся против дальних атак. Герой попадает не реже MIMIC_GIFT.minHit. */
  function mimicAc(e, from) {
    const G = R.MIMIC_GIFT;
    const { ac = 0 } = e.swallowed ? Items.mimicGift(e.swallowed.item) : {};
    const all = R.ENEMIES.mimic.ac + ac + (e.shut && dist(e, from) > 1 ? G.shutAc : 0);
    if (!from.gear) return all;
    const hit = mainOf(from) + bonusOf(from.level) + Items.stats(from).hit;
    return Math.min(all, hit + 21 - Math.round(20 * G.minHit));
  }

  function armorOf(e, from) {
    const st = statsOf(e);
    const plate = AI.trait(e, 'armored') && !e.bare ? R.TRAITS.armored.ac : 0;
    if (e.type === 'shieldbearer') return plate + (!e.low && AI.turnGap(AI.dirTo(e, from), e.facing) <= 1 ? st.ac : st.sideAc);
    if (e.type === 'mimic') return mimicAc(e, from);
    return plate + (e.type === 'boss' && e.free ? st.freeAc : st.ac);
  }

  const ACTIONS = {
    move(w, a) {
      const { s } = w;
      const { hero } = s;
      if (!adjacent(w, a)) return refuse(w, farOff(w, a), a);
      const c = cell(a);
      const being = w.who[c];
      const o = w.obj[c];
      const ally = being && being.camp === 'ally' ? being : null; // с союзником меняется местами
      if (being && !ally) {
        if (being.disguised === Foes.TREE) return refuse(w, 'forest_tree', a);
        if (being.disguised) { bite(w, being); return true; }
        if (being.hidden) { Camp.Final.reveal(w, being); return FREE; } // наткнулся в темноте
        if (being.mode === 'deal' && being.type === 'anselm') return Elites.trade(w, being) || refuse(w, 'no_potion', a);
        if (being.mode === 'deal') {
          w.emit({ kind: 'deal', who: being.id, accepted: true });
          w.scatter(being);
          w.eliteLoot(being);
          w.remove(being);
          w.gainXp(being.xp);
          return true;
        }
        return refuse(w, being.id ? 'enemy' : being.camp || (being.type === 'npc' ? 'npc' : 'dragon'), a);
      }
      if (atLever(w, a)) return lever(w, a);
      const bubble = s.camp && !being && hero.heldBy === null && ZoneFx.barge(w, a); // шагнул в пузырь: тот полетел
      if (bubble) return bubble.no ? refuse(w, bubble.no, a) : true;
      const drop = w.isPit(c);
      if (w.tiles[c] === CHASM) return refuse(w, 'chasm', a);
      if (w.tiles[c] !== FLOOR) return refuse(w, 'wall', a);
      if (drop && !a.confirm) return refuse(w, 'pit', a);
      if (Items.rooted(w) && (ally || w.canStand(c))) return refuse(w, 'cursed', a);
      if (hero.heldBy !== null) {
        const adv = hero.clumsy ? -1 : 0;
        hero.clumsy = false;
        if (!w.check('hero', hero.heldBy, 'check', mainOf(hero) + bonusOf(hero.level), R.MIMIC.escapeDc, { check: 'escape', adv })) {
          w.emit({ kind: 'message', id: 'held' });
          return true;
        }
        w.emit({ kind: 'release', who: hero.heldBy, target: 'hero' });
        hero.heldBy = null;
      }
      if (o && o.type === 'chest') {
        w.openChest(o);
        return true;
      }
      if (o && SEARCHABLE.has(o.type)) {
        if (o.searched) return refuse(w, 'searched', a);
        o.searched = true;
        w.emit({ kind: 'search', x: a.x, y: a.y, what: o.type });
        w.find(o);
        return true;
      }
      if (w.solid(c) && !drop) return refuse(w, o.type, a);
      if (w.goo[cell(hero)] && !hero.mired) {
        hero.mired = true;
        w.emit({ kind: 'message', id: 'stuck', who: 'hero' });
        w.holdSwollen();
        return true;
      }
      if (Items.stumbles(w)) { w.holdSwollen(); return true; }
      if (grabbed(w, a)) return true;
      const from = xy(hero);
      w.place(hero, a);
      w.emit({ kind: 'move', who: 'hero', from, to: xy(a), how: 'walk' });
      if (ally) Camp.trade(w, ally, from);
      if (drop) w.fallHero(from);
      else w.enterCell();
      return true;
    },

    attack(w, a) {
      const zone = w.s.camp && (ZoneFx.strike(w, a) || WildFoes.strike(w, a)); // жаба, флюгер, пузырь; леска удильщика
      if (zone) return zone.no ? refuse(w, zone.no, a) : true;
      if (!adjacent(w, a)) {
        const why = Number.isInteger(a.x) && Number.isInteger(a.y) && M.inside(a.x, a.y) && dist(a, w.s.hero) > 0
          ? w.outOfReach(a) : 'not_adjacent';
        if (why === 'no_target' && w.suspect(cell(a))) return probe(w, a);
        if (why) return refuse(w, why, a);
        w.assault(w.who[cell(a)]);
        return true;
      }
      const c = cell(a);
      const { hero } = w.s;
      const being = w.who[c];
      if (being && !being.id) return refuse(w, being.camp || (being.type === 'npc' ? 'npc' : 'dragon'), a);
      if (being && being.aloft) return refuse(w, 'aloft', a);
      if (being) {
        if (being.type === 'ghost' && w.tiles[c] === WALL) {
          w.emit({ kind: 'attack', who: 'hero', target: being.id, style: 'melee', from: xy(hero), to: xy(a) });
          w.emit({ kind: 'message', id: 'immune', who: being.id });
          w.fought = true;
        } else {
          w.assault(being);
          if (Feats.rebound(w, w.struck)) return STEP_LEFT;
        }
        return true;
      }
      if (atLever(w, a)) return lever(w, a);
      w.emit({ kind: 'attack', who: 'hero', target: null, style: 'melee', from: xy(hero), to: xy(a) });
      const bodies = w.s.corpses.filter((k) => cell(k) === c);
      if (bodies.length) {
        w.ignite([c], R.FIRE.corpseTurns);
        return true;
      }
      const o = w.obj[c];
      const type = o ? o.type : null;
      if (type === 'door') {
        w.openDoor(c, 'hero', 'broken');
        w.removeObject(o);
        w.noise(hero, R.NOISE.door, 'door');
        return true;
      }
      if (type === 'column') {
        w.changeObject(o, 'column_broken');
        w.emit({ kind: 'break', x: a.x, y: a.y, what: type });
        w.noise(hero, R.NOISE.column, 'column');
        return true;
      }
      if (type === 'flask_shelf') AI.Bosses.shatter(w, o, a.x - hero.x, a.y - hero.y);
      else if (type === 'web_floor') AI.Bosses.tear(w, o, 'cut');
      else if (type === 'web_cocoon') {
        w.removeObject(o);
        w.emit({ kind: 'break', x: a.x, y: a.y, what: type });
      } else if (type === 'oil_barrel') {
        w.removeObject(o);
        w.spill(o, a);
      } else if (FRAGILE.has(type)) w.smashObject(o);
      else if (type === 'burrow') {
        w.changeObject(o, 'rubble');
        w.emit({ kind: 'break', x: a.x, y: a.y, what: type });
      } else if (type === 'snare_trap') Elites.disarm(w, [o]);
      else w.emit({ kind: 'message', id: 'attack_empty' });
      w.fought = true; // шумит как бой
      return true;
    },

    push(w, a) {
      if (!adjacent(w, a)) return refuse(w, farOff(w, a), a);
      const { hero } = w.s;
      const e = w.who[cell(a)];
      if (e && !e.id) return refuse(w, e.camp || (e.type === 'npc' ? 'npc' : 'dragon'), a);
      if (e && e.aloft) return refuse(w, 'aloft', a);
      const zone = w.s.camp && ZoneFx.push(w, a);
      if (zone) return zone.no ? refuse(w, zone.no, a) : true;
      w.fought = true;
      let ok = false; // шаг даёт только удавшийся толчок
      if (!e) {
        const o = w.obj[cell(a)];
        const [dx, dy] = [a.x - hero.x, a.y - hero.y];
        if (o && o.type === 'oil_barrel') return w.rollBarrel(o, dx, dy) ? STEP_LEFT : true;
        if (o && o.type === 'crate') return w.shiftCrate(o, dx, dy) ? STEP_LEFT : true;
        if (o && o.type === 'brazier') w.tipBrazier(o, dx, dy);
        else if (o && o.type === 'column') w.toppleColumn(o, dx, dy);
        else if (o && o.type === 'flask_shelf') AI.Bosses.shatter(w, o, dx, dy);
        else {
          const body = w.s.swollen.find((b) => dist(b, a) === 0);
          if (!body || !w.shoveSwollen(body, dx, dy)) w.emit({ kind: 'message', id: 'no_target' });
          return true;
        }
        return STEP_LEFT;
      }
      if (e.disguised === Foes.TREE) { w.reveal(e, false); return true; }
      if (e.disguised) { bite(w, e); return true; }
      if (HEAVY.has(e.type)) {
        w.emit({ kind: 'message', id: 'shove_blocked', who: e.id });
        return true;
      }
      return w.shove(e) ? STEP_LEFT : true; // шаг — только если толчок удался
    },

    /* Ответ на выбор: хода не тратит. */
    choose(w, a) {
      const { s } = w;
      const { hero } = s;
      const choice = s.choices[0];
      if (!choice) return refuse(w, 'no_choice');
      const option = Number.isInteger(a.index) ? choice.options[a.index] : undefined;
      if (option === undefined) return refuse(w, 'bad_choice');
      if (choice.kind === 'item' && !Items.modes(hero, option).includes(a.mode)) return refuse(w, 'bad_choice');
      s.choices = s.choices.slice(1);
      if (choice.kind === 'gift') {
        const got = Reading.takeGift(hero, s.reading, option, s.floor);
        const more = got.hero.maxHp - hero.maxHp;
        Object.assign(hero, got.hero);
        if (more) hero.vigor = (hero.vigor || 0) + more; // помнит adopt
        s.reading = got.reading;
        w.emit({ kind: 'gift', id: option, ...(option === 'plan' ? { plan: Reading.planOf(s.map, s.enemies) } : { hp: hero.hp, maxHp: hero.maxHp }) });
        return FREE;
      }
      if (choice.kind === 'feat') {
        w.learn(option);
        return FREE;
      }
      if (a.mode === 'gold') {
        w.gainGold(Items.meltGold(option), 'melt');
        return FREE;
      }
      const { slot } = Items.ITEMS[option.id];
      const worn = hero.gear[slot];
      const item = a.mode === 'equip' ? option : { ...worn, plus: worn.plus + 1 };
      w.refit(() => { hero.gear = { ...hero.gear, [slot]: item }; });
      Items.received(hero, slot, a.mode === 'equip' ? null : worn);
      w.emit({ kind: a.mode, slot, item });
      return FREE;
    },

    /* Свойство надетой вещи; сами приёмы — в items.js. */
    use(w, a) {
      const why = Items.refusal(w, a.slot, a);
      return why ? refuse(w, why, a) : Items.use(w, a.slot, a);
    },

    /* Прочитать записку на столе или книгу в шкафу рядом. */
    read(w, a) {
      const { s } = w;
      const { hero } = s;
      if (!adjacent(w, a)) return refuse(w, farOff(w, a), a);
      const o = w.obj[cell(a)];
      if (!o || !Reading.readable([o]).length) return refuse(w, 'nothing_to_read', a);
      if (hero.heldBy !== null || s.enemies.some((e) => e.mode === 'chase' && !e.disguised)) return refuse(w, 'watched', a);
      const id = o.note;
      const r = Reading.resolve(s.reading || Reading.fresh(), { hero, floor: s.floor, id }, w);
      const { stat } = Reading.BY_ID[id];
      delete o.note;
      s.reading = r.reading;
      r.throws.forEach((t, i) => {
        const good = t.outcome === 'crit' || t.outcome === 'success';
        w.emitRoll('hero', 'hero', 'check', { ...t, outcome: good ? 'success' : 'fail', check: 'read', stat });
        if (i < r.throws.length - 1) w.emit({ kind: 'message', id: 'lucky', left: hero.rerolls - i - 1 });
      });
      hero.rerolls = r.rerolls;
      w.emit({ kind: 'read', x: a.x, y: a.y, id, outcome: r.outcome });
      if (r.effect) w.emit({ kind: 'effect', id: r.effect.id, left: r.effect.left, replaced: r.replaced });
      if (r.gifts) w.offer({ kind: 'gift', options: r.gifts });
      if (r.mishap) w.mishap(r.mishap);
      return true;
    },

    /* Черта-переключатель: хода не тратит. */
    stance(w) {
      const { hero } = w.s;
      const t = Feats.toggle(hero);
      if (!t) return refuse(w, 'no_use');
      hero.heavy = !t.on;
      Feats.tell(w, t.id, { on: hero.heavy });
      return FREE;
    },

    wait: () => true,

    potion(w) {
      const { hero } = w.s;
      if (hero.potions <= 0) return refuse(w, 'no_potion');
      if (hero.hp >= hero.maxHp) return refuse(w, 'full_hp');
      hero.potions--;
      w.restore(hero, w.dice('heal', 'hero', 'hero', R.HERO.potionHeal, 0, { best: has(hero, 'healer') }), 'potion', 'hero');
      return true;
    },
    secondWind(w) {
      const { hero } = w.s;
      if (!hero.secondWind) return refuse(w, 'spent');
      if (hero.hp >= hero.maxHp) return refuse(w, 'full_hp');
      hero.secondWind--;
      w.restore(hero, w.dice('heal', 'hero', 'hero', R.HERO.secondWind, hero.level), 'second_wind', 'hero');
      return exposed(w) ? STEP_LEFT : true;
    },
    actionSurge(w) {
      const { hero } = w.s;
      if (hero.level < R.HERO.surgeLevel) return refuse(w, 'low_level');
      if (!hero.actionSurge || hero.surge) return refuse(w, 'spent');
      hero.actionSurge = 0;
      hero.surge = true;
      w.emit({ kind: 'message', id: 'surge' });
      return FREE;
    },

    rest(w) {
      const { s } = w;
      const { hero } = s;
      const fire = around(w, cell(hero)).map((c) => w.obj[c]).find((o) => o && o.type === 'campfire');
      if (!fire) return refuse(w, 'no_campfire');
      if (fire.used) return refuse(w, 'campfire_used');
      if (s.enemies.some((e) => HUNTING.has(e.mode))) return refuse(w, 'hunted');
      fire.used = true;
      w.emit({ kind: 'rest', type: 'long' });
      w.restore(hero, hero.maxHp, 'rest', 'hero');
      hero.hitDice = hero.level;
      w.refresh();
      return true;
    },
    descend(w) {
      const { stairs, exit } = w.s.map;
      if (exit && dist(exit, w.s.hero) === 0) {
        if (!w.s.exitOpen) return refuse(w, 'exit_closed');
        w.finish('win', 'left', 'exit');
        return true;
      }
      if (!stairs || dist(stairs, w.s.hero) !== 0) return refuse(w, 'no_stairs');
      w.shortRest();
      w.changeFloor('stairs');
      return true;
    },
  };

  /* Прыжок через одиночный провал: второй уровень. */
  function jump(w, a) {
    const { hero } = w.s;
    if (hero.heldBy !== null) return { no: 'jump_held' };
    if (hero.mired || w.goo[cell(hero)]) return { no: 'jump_mired' };
    if (!gapTo(w, a)) return { no: 'jump_far' };
    if (Items.rooted(w)) return { no: 'cursed' };
    if (hero.clumsy) return { no: 'jump_dizzy' };
    if (Items.stumbles(w) || grabbed(w, a)) return true;
    const from = xy(hero);
    w.place(hero, a);
    w.emit({ kind: 'move', who: 'hero', from, to: xy(a), how: 'jump' });
    w.enterCell();
    return true;
  }
  function jumps(state) {
    const { hero } = state;
    if (!state.camp || state.over || state.choices.length || hero.freeStep || hero.sweep || hero.heldBy !== null || hero.mired || !state.map.tiles.includes(M.CHASM)) return [];
    const w = new World(state);
    if (w.goo[cell(hero)]) return [];
    const far = Array.from({ length: w.gear.leap || 1 }, (_, i) => i + 2);
    return far.flatMap((n) => DIRS8.map(([dx, dy]) => ({ x: hero.x + n * dx, y: hero.y + n * dy }))).map((a) => ({ ...a, over: gapTo(w, a) })).filter((q) => q.over);
  }

  /* Приказ Тихону, варка, чай, зов: сами действия — в camp.js. Прыжок — выше. Затеи локаций — Biomes.actionOf. */
  const OUTDOOR = { ...Camp.ACTIONS, ...WildFoes.ACTIONS, ...Foes.ACTIONS, jump };
  for (const [type, run] of Object.entries(OUTDOOR)) {
    ACTIONS[type] = (w, a) => {
      const out = run(w, a);
      return out.no ? refuse(w, out.no, a) : out;
    };
  }

  /* Можно ли шагнуть, насколько видит игрок: отказ выдал бы дверь-мимика, шаг в неё — укус. */
  const looksFree = (w, c) => w.canStand(c) || (!!w.who[c] && w.who[c].disguised === 'door');

  function act(state, action) {
    const all = parts(state, action);
    let step = all.next();
    while (!step.done) step = all.next();
    return step.value;
  }
  /* То же действие частями: next() до done, в value — ответ act. Кусков больше одного, только если герой переходит на другую карту. */
  function* parts(state, action) {
    if (state.over) return { state, events: [{ kind: 'invalid', reason: 'over' }] };
    if (!state.camp && action && OUTDOOR[action.type]) action = null; // лагерные действия — только в лагере
    const wild = action && state.camp ? Biomes.actionOf(state, action.type) : null; // действие биома
    const run = wild ? (w, a) => { const out = wild(w, a); return out && out.no ? refuse(w, out.no, a) : out; }
      : action && Object.prototype.hasOwnProperty.call(ACTIONS, action.type) ? ACTIONS[action.type] : null;
    if (state.choices.length && !(run && action.type === 'choose')) return { state, events: [{ kind: 'invalid', reason: 'choice' }] };
    if (!run) return { state, events: [{ kind: 'invalid', reason: 'unknown_action' }] };
    const w = new World(clone(state));
    const { hero } = w.s;
    if (hero.freeStep && action.type !== 'choose') {
      if (action.type !== 'wait' && !(action.type === 'move' && adjacent(w, action) && looksFree(w, cell(action)))) {
        return { state, events: [{ kind: 'invalid', reason: 'step_only' }] };
      }
      hero.freeStep = false;
    }
    const chain = hero.sweep;
    let target = null;
    if (chain && action.type !== 'choose') {
      const no = (reason) => ({ state, events: [{ kind: 'invalid', reason }] });
      if (action.type === 'attack') target = w.sweepTargets(chain).find((q) => q.x === action.x && q.y === action.y);
      if (action.type === 'move' && adjacent(w, action) && looksFree(w, cell(action))) {
        if (!w.canSweepStep(chain)) return no(chain.plain ? 'sweep_only' : !chain.step ? 'sweep_step' : hero.heldBy !== null ? 'sweep_only' : 'cursed');
      } else if (!target && action.type !== 'wait') return no('sweep_only');
      hero.sweep = null;
      w.fought = !chain.hush; // шум боя — один, в конце хода
    }
    const from = xy(hero);
    let spent = target ? w.sweepAt(chain, target) || true : run(w, action);
    if (!spent) return { state, events: w.events };
    const beyond = spent !== FREE && Travel.due(w, action, from);
    if (beyond) { // шагнул на выход: новая карта, и ход кончается уже там
      yield* Travel.cross(w, beyond, 'walk');
      w.endTurn();
      if (w.homing) yield* Travel.cross(w, 'camp', 'drake');
      return { state: w.s, events: w.events };
    }
    if (spent !== FREE) Feats.track(w, action, from);
    if (spent !== FREE && w.s.camp) Foes.acted(w, action, from);
    if (spent !== FREE) ZoneFx.acted(w, action, from);
    const swift = !chain && !state.hero.freeStep && Camp.swift(w, action, from); // мятный чай: шаг без хода врагов
    if (spent !== FREE) Elites.note(w, action, state.hero.freeStep || chain);
    if (chain && action.type === 'move') w.sweeping = { ...chain, step: false };
    if (spent !== FREE && w.sweeping && !w.s.over && !w.moved && w.sweepTargets(w.sweeping).length) {
      hero.sweep = w.sweeping;
      w.emit({ kind: 'sweep', step: w.canSweepStep(w.sweeping), blows: w.sweepBlows(w.sweeping) });
      return { state: w.s, events: w.events };
    }
    // После карточки бить некого — цепочка кончается сама.
    const spentUp = spent === FREE && action.type === 'choose' && chain && !w.s.choices.length && !w.sweepTargets(chain).length;
    if (spentUp) {
      hero.sweep = null;
      w.fought = !chain.hush;
    }
    if (chain && (chain.spring || w.sprung) && (spent !== FREE || spentUp) && Feats.rebound(w, true)) spent = STEP_LEFT; // «Отскок» ждал конца ударов
    if (spent === STEP_LEFT && !w.s.over && !w.moved && hero.heldBy === null && !Items.rooted(w) && around(w, cell(hero)).some((c) => looksFree(w, c))) {
      hero.freeStep = true;
      if (action.type === 'attack' || chain) Feats.sprang(w);
      w.emit({ kind: 'free_step' });
      if (w.fought) w.fightNoise(); // шум — от места толчка
      return { state: w.s, events: w.events };
    }
    if ((spent !== FREE || spentUp) && !swift && !w.s.over && !w.moved) {
      w.storyStep();
      if (w.s.hero.surge) w.s.hero.surge = false;
      else if (!w.s.over) {
        const at = xy(hero);
        if (state.camp && state.hero.clumsy && hero.heldBy === null) hero.clumsy = false; // пришёл в себя
        w.endTurn();
        Feats.settle(w, at);
        if (w.homing && !w.s.over) yield* Travel.cross(w, 'camp', 'drake');
      }
    }
    return { state: w.s, events: w.events };
  }

  /* Почему действие type сейчас невозможно; null — можно. Проверка для кнопок: само действие без хода врагов. */
  function refusal(state, type) {
    if (state.over) return 'over';
    if (state.choices.length) return 'choice';
    const why = (events) => (events.find((e) => e.kind === 'invalid') || { reason: null }).reason;
    if (state.hero.freeStep || state.hero.sweep || !ACTIONS[type] || (OUTDOOR[type] && !state.camp)) return why(act(state, { type }).events);
    const w = new World(clone(state));
    ACTIONS[type](w, { type });
    return why(w.events);
  }

  /* Клетки, которые герой видит сейчас (Uint8Array, индекс y * W + x). */
  function visible(state, radius = Camp.sight(state)) {
    const w = new World(state);
    const fov = M.computeFov(state.hero.x, state.hero.y, radius, (x, y) => w.opaque(x, y));
    for (const e of state.enemies) if (AI.Movers.shown(w, cell(e))) fov[cell(e)] = 1;
    return Camp.look(w, fov, radius); // в лагере зрение общее
  }

  function canAttack(state, x, y) {
    M.useMap(state.map);
    if (state.over || state.choices.length || !M.inside(x, y)) return false;
    if (state.hero.sweep) return sweep(state).targets.some((q) => q.x === x && q.y === y);
    const e = state.enemies.find((q) => q.x === x && q.y === y);
    if (!e || e.disguised || e.aloft || e.hidden) return false;
    const w = new World(state);
    return near(w, e, state.hero) || w.outOfReach(e) === null;
  }
  /* Как пойдёт удар или выстрел по видимому врагу на x, y: { adv: -1 помеха | 0 | 1 преимущество, minus?, plus? }; null — не достать. */
  function aim(state, x, y) {
    if (!canAttack(state, x, y)) return null;
    const via = state.hero.sweep && sweep(state).targets.find((q) => q.x === x && q.y === y).via;
    if (via) return aim({ ...state, hero: { ...state.hero, ...via, sweep: { step: false } } }, x, y); // удар будет оттуда
    const w = new World(state);
    const e = w.who[cell({ x, y })];
    return w.aim(e, Feats.sharpen(w, e, Items.sharpen({ s: { ...state, hero: { ...state.hero } }, gear: w.gear, emit() {} }, e, w.profile(AI.gap(w, e, state.hero)))));
  }
  /* Выбор цели на остаток ударов; null — сейчас его нет. */
  function sweep(state) {
    const { hero } = state;
    if (!hero.sweep || state.over || state.choices.length) return null;
    const w = new World(state);
    return { targets: w.sweepTargets(hero.sweep), blows: w.sweepBlows(hero.sweep), plain: !!hero.sweep.plain };
  }
  const isNear = (state, a, b) => near(new World(state), a, b);
  function canStep(state, from, to) {
    const w = new World(state);
    const c = cell(to);
    return near(w, from, to) && w.canStand(c) && !w.isPit(c);
  }

  /* Примет ли действие use; x, y нужны только вещам с use: target. */
  function canUse(state, slot, x, y) {
    if (state.over || state.choices.length || state.hero.freeStep || state.hero.sweep) return false;
    return Items.refusal(new World(state), slot, { x, y }) === null;
  }

  /* Какой мост ляжет, если герой толкнёт колонну на x, y: { cells, to } или null. */
  function bridge(state, x, y) {
    M.useMap(state.map);
    const { hero } = state;
    if (state.over || !M.inside(x, y) || !isNear(state, { x, y }, hero)) return null;
    const w = new World(state);
    const o = w.obj[cell({ x, y })];
    return o && o.type === 'column' ? w.bridgeFrom(o, x - hero.x, y - hero.y) : null;
  }

  function canProbe(state, x, y) {
    M.useMap(state.map);
    if (state.over || state.choices.length || state.hero.freeStep || state.hero.sweep || !M.inside(x, y) || dist({ x, y }, state.hero) < 2) return false;
    const w = new World(state);
    return w.suspect(cell({ x, y })) && w.outOfReach({ x, y }) === 'no_target';
  }

  /* Можно ли приказать союзнику встать на x, y. */
  const canPost = (state, ally, x, y) => !!state.camp && !state.over && !state.choices.length && !state.hero.freeStep && !state.hero.sweep &&
    Camp.postRefusal(new World(state), { ally, x, y }) === null;

  const canCall = (state) => !!state.camp && !state.over && !state.choices.length && !state.hero.freeStep && !state.hero.sweep &&
    Camp.callRefusal(new World(state)) === null;
  /* Находки нынешней карты для экрана: Camp.finds; вне лагеря — пусто. */
  const finds = (state) => (state.camp ? Camp.finds(state) : []);
  /* Выходы нынешней карты в другие места: Camp.exits. crosses — уведёт ли шаг, прыжок или ожидание на выходе в другое место: туда экран зовёт parts, а не act. */
  const exits = (state) => (state.camp ? Camp.exits(new World(state)) : []);
  const crosses = (state, action) => !!state.camp && !state.over && ((['move', 'jump', 'wait'].includes(action.type) && (state.map.exits || []).some((q) => dist(q, action.type === 'wait' ? state.hero : action) === 0)) ||
    (Camp.home(state) ? false : Camp.Final.fetches(state) || (!!state.camp.call && state.camp.call.phase === 'to' && state.camp.call.left <= 1)));
  /* Где встанет гряда Осипа, если поставить его на x, y: { cells, gap } или null. */
  const ridge = (state, x, y) => (state.camp && !state.over && Camp.home(state) ? Camp.ridge(new World(state), { x, y }) : null);
  const lures = (state) => (state.camp && !state.over ? Camp.lures(new World(state)) : []);

  /* Отметки особых вещей для экрана: CampItems.tokens; glassReady(state) — цело ли стекло. */
  const tokens = (state) => (state.camp && !state.over ? CampItems.tokens(new World(state)) : []);

  const marks = (state) => Feats.marks(state, visible(state));
  /* Эффекты локаций для экрана (biomes.js): что можно сделать, отметки, пора ли просто ждать. */
  const zoneOptions = (state) => (state.camp && state.camp.fx ? ZoneFx.options(new World(state)) : []);
  const zoneMarks = (state) => (state.camp && state.camp.fx ? ZoneFx.marks(new World(state)) : []);
  /* Леска удильщика и шанс устоять против новых приёмов: wild-foes.js. */
  const foeDangers = (state) => (state.camp ? WildFoes.dangers(new World(state)) : []);
  const foeOptions = (state) => (state.camp && !state.over && !state.choices.length && !state.hero.freeStep && !state.hero.sweep ? [...WildFoes.options(new World(state)), ...Foes.options(new World(state))] : []);
  const escapeChance = ({ hero }) => { const p = Biomes.kit.odds(mainOf(hero) + bonusOf(hero.level), R.MIMIC.escapeDc); return hero.clumsy ? p * p : p; }; // вырваться из пасти
  const zoneIdle = (state) => !!state.camp && !!state.camp.fx && ZoneFx.idle(new World(state));

  /* Сохранённый забег: числа вещей с тех пор могли измениться, поэтому защита и здоровье считаются заново. */
  function adopt(saved) {
    const state = dropFeats(saved);
    const { hero } = state;
    const g = Items.stats(hero);
    const perLevel = R.HERO.hpPerLevel + R.HERO.con;
    const maxHp = R.HERO.baseHp + R.HERO.con + (hero.level - 1) * perLevel + (has(hero, 'tough') ? hero.level * R.FEATS.tough.hp : 0) + g.hp + (hero.vigor || 0);
    const hp = Math.min(maxHp, hero.hp + Math.max(0, maxHp - hero.maxHp));
    return { ...state, choices: owedFeats(state), hero: { ...hero, ac: g.ac, maxHp, hp } };
  }
  /* Выключенную черту забираем: взятую заменит новый выбор (owedFeats), предложенную — другая из того же набора. */
  function dropFeats(state) {
    const off = (id) => !!R.FEATS[id] && R.FEATS[id].on === false;
    const { hero, choices } = state;
    if (!hero.feats.some(off) && !choices.some((c) => c.kind === 'feat' && c.options.some(off))) return state;
    const next = { ...hero, feats: hero.feats.filter((id) => !off(id)) };
    return { ...state, hero: next, choices: choices.map((c) => (c.kind !== 'feat' || !c.options.some(off) ? c : {
      ...c, options: Items.rollFeats(M.createRng(state.seed + '|feat|' + c.level), next, 3),
    })) };
  }
  /* Уровни черт сдвинулись: если герой уже прошёл уровень, а черты за него не получал, выбор встаёт в очередь. */
  function owedFeats(state) {
    const { hero, choices } = state;
    const waiting = choices.filter((c) => c.kind === 'feat').length;
    const levels = R.heroOf(state).featLevels.filter((l) => l <= hero.level).slice(hero.feats.length + waiting);
    if (state.over || !levels.length) return choices;
    return [...choices, ...levels.map((level) => ({
      kind: 'feat', level, options: Items.rollFeats(M.createRng(state.seed + '|feat|' + level), hero, 3),
    }))];
  }

  function score(state) {
    const { hero, floor, over } = state;
    const foes = Math.floor(state.foes); // мелочь копится долями
    const S = R.SCORE;
    const ending = over ? over.ending : null;
    return { gold: hero.gold, floors: floor, foes, ending, total: hero.gold + floor * S.floor + foes * S.foe + (S.ending[ending] || 0) };
  }

  /* Итоговые числа героя со всеми вещами. */
  function heroStats(state) {
    const { hero } = state;
    const g = Items.stats(hero);
    const main = mainOf(hero);
    const on = Feats.stance(hero) || { hit: 0, dmg: 0 };
    const rage = Items.rage(hero, g);
    return {
      str: strOf(hero), dex: dexOf(hero), con: R.HERO.con, proficiency: bonusOf(hero.level), ac: hero.ac + Camp.guard(state),
      hit: main + bonusOf(hero.level) + g.hit + rage + on.hit + Camp.mind(state, Reading.bonuses(state.reading || Reading.fresh())).hit, damage: [...g.dice, main + g.dmg + g.might + rage + on.dmg + CampItems.oath(state, g)],
      range: g.range || g.reach, attacks: R.HERO.attacks[hero.level],
    };
  }

  return { createRun, act, parts, exits, crosses, visible, canAttack, aim, canStep, isNear, sweep, canUse, canProbe, canPost, canCall, refusal, ridge, lures, tokens, finds, jumps, bridge, marks, zoneOptions, zoneMarks, foeOptions, foeDangers, escapeChance, zoneIdle, adopt, score, heroStats, armorOf, titleOf, dist, DIRS, DIRS8 };
});
