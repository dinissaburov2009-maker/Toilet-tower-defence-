# CLAUDE.md — архитектурный закон проекта Toilet Tower Defense

Мобильная 3D tower defense (Three.js WebGPU + React 19 + Zustand), деплой на GitHub Pages.
Владелец работает ТОЛЬКО с телефона/планшета: никаких ручных шагов в Blender/CLI.

## Незыблемые правила
1. `vite.config.ts`: `base: './'`. Не менять.
2. `src/core/` — ЧИСТЫЙ TypeScript. Запрещены импорты `three`, `react`, `zustand`, DOM. Только данные и логика симуляции (фикс. тик 20 Hz).
3. `src/render/` читает состояние из `core/`, ничего в нём не меняет.
4. `src/ui/` общается с симуляцией только через `store/matchStore.ts`.
5. Импорт Three.js ТОЛЬКО `from 'three/webgpu'` (и `three/tsl`, `three/addons/...`). Смешивать с `from 'three'` нельзя — разные классы.
6. Постобработка только `THREE.RenderPipeline`. Не использовать `EffectComposer`, `PostProcessing`, `THREE.Clock` (есть `THREE.Timer`), ручной `requestAnimationFrame` (есть `renderer.setAnimationLoop`).
7. Шейдеры — только TSL/NodeMaterial. Никакого сырого GLSL, `ShaderMaterial`, `onBeforeCompile`.
8. Selective Bloom читает канал `emissive` (MRT). Светящееся = `MeshStandardNodeMaterial` с `emissive` + `emissiveIntensity`. `MeshBasicNodeMaterial` в bloom не попадает.
9. Zero-GC в игровом цикле: никаких `new Vector3/Matrix4/Quaternion/Color` внутри `update()`/loop. Временные объекты — на уровне модуля/класса.
10. Враги — `InstancedMesh` (1 draw call на тип). Снаряды/лучи/цифры урона/частицы — Object Pool.
11. Освещение: 1 HemisphereLight + 1 DirectionalLight. Динамические PointLight запрещены.
12. Пресеты графики: HIGH / MEDIUM / LOW (см. `PRESETS` в `Engine.ts`). LOW — без RenderPipeline.
13. Звуки — только процедурный Web Audio (`SoundEngine`). Аудиофайлов нет.
14. Хранилище — через `StorageAdapter` (`store/storage.ts`), чтобы позже заменить на REST/WebSocket.
15. Новые 3D-модели из Tripo/Blockbench: сжатые `.glb` в `public/models/`, подключение по ID юнита через `AssetLoader` (GLTF + Draco + Meshopt + KTX2).
16. Никаких `// TODO`, заглушек и обрезанных файлов. Только законченный код.
17. Типы Three.js не хватает — дописывать в `src/types/three-webgpu.d.ts`, не использовать `any`.

## Проверка перед коммитом
`npx tsc --noEmit` и `npm run build` — 0 ошибок.

## Отладка на телефоне
`?debug=1` в URL или переключатель Eruda в Настройках. HUD: FPS · Backend · Draw Calls.

## Структура
См. ТЗ: `src/{core,audio,render,store,ui}`, `.github/workflows/deploy.yml`, `public/models/`.

## Статус этапов
- [x] Этап 1 — каркас, деплой, Engine (RenderPipeline + Selective Bloom + 3 пресета), TouchCamera, SoundEngine, eruda
- [x] Этап 2 — core/ + EnemyRenderer + VfxPool
  - [x] 2.1 types.ts + data/{units,enemies,maps}.ts
  - [x] 2.2 PathSystem + WaveSystem
  - [x] 2.3 Simulation + CombatSystem (+ core/entities.ts: Enemy/Tower/Projectile/EV)
  - [x] 2.4 EnemyRenderer + VfxPool
- [x] Этап 3 — GeoBatch + ModelFactory + MapBuilder + TowerRenderer (+ превью-App.tsx; EnemyPlaceholders.ts удалён)
- [ ] Этап 4 — store/ + UI + App.tsx
  - [x] 4.1 store/{storage,metaStore,matchStore}.ts (+ debug.ts читает флаг eruda через StorageAdapter)
  - [x] 4.2 ui/BattleHud.tsx + ui/TowerInspector.tsx; App.tsx теперь читает матч из matchStore (отладочное меню слева — временное)
  - [x] 4.3 ui/{common.tsx,SummonModal.tsx,SettingsModal.tsx} (Lobby.tsx и InventoryModal.tsx удалены в Этапе 3C) + стили .lb-/.sm-/.st- в index.css
  - [x] 4.4 финальный App.tsx (роутер Lobby <-> Battle по matchStore.sim), ui/InstallCard.tsx (PWA), Engine.rendering, адаптив 375px, .dbg-меню удалено
  - [ ] ФИНАЛ: проверка eruda (?debug=1), чистая сборка на Actions, правки по итогам теста на телефоне
- Апгрейд до уровня Roblox TTD (мастер-промпт `prompt_upgrade_master.txt`):
  - [x] Этап 1 — SkyDome, PlayerRig, PlayerController, TouchControls, освещение/IBL/тени в Engine, базовая 3D-площадь лобби (`LobbyMapBuilder`) (код написан; `tsc`/`build` ещё НЕ прогонялись — нужен запуск в Actions/Codespaces)
  - [x] Этап 2 — 3D-площадь лобби по скриншотам Roblox TTD (код написан; `tsc`/`build` ещё НЕ прогонялись — нужен `npm ci` + запуск в Actions/Codespaces):
    - [x] 2.1 `LobbyMapBuilder`: две улицы (Z = ±21), центральная площадь с монументом, сцена Summon + живое табло, Top Wins Leaderboard, порталы AFK/Trading, 6 блоков по 4 кабинки (24), эстакада с туннелями на востоке, пандусы на западе
    - [x] 2.2 кабинки матчей: рамка зелёная/красная, отсчёт `9..1`, нижняя панель `PodBar` (Start / сложность или карта Endless), экран загрузки 0.35 с, `SoonMapModal` для витринных карт; `App.tsx`, `ui/ZoneModals.tsx`, `ui/zones.css`
    - [x] 2.3 админ-панель для тестов (`ui/AdminModal.tsx`, экшены в `metaStore`/`matchStore`, переключатель в Настройках, `?admin=1` / `?debug=1`)
  - [x] Этап 3 — PortraitRenderer + Roblox Comic UI (делится на 3 части; код написан, `tsc`/`build` НЕ прогонялись):
    - [x] 3A — `PortraitRenderer`, `Portrait.tsx`, `comic.css`, `icons.tsx`, `rank.ts`, `LobbyHud.tsx`, подключение в `App` (код написан; `tsc`/`build` НЕ прогонялись)
    - [x] 3B — `YourUnitsModal` + новый `SummonModal` + ящики/продажа в `metaStore` (код написан; `tsc`/`build` НЕ прогонялись)
    - [x] 3B (редизайн по скринам) — `YourUnitsModal`, `IndexModal`, `SummonModal`, `QuestsModal`, `ShopModal`, `UnitTip.tsx`, `units.css`; `Modal` получил `left`/`footerClass`/`cardClass`; Daily/Weekly квесты сбрасываются по периодам (`metaStore.questBase`, `rollQuests`, `questProgress`, `questResetIn`) (код написан; `tsc`/`build` НЕ прогонялись)
    - [x] 3C — `IndexModal`, `ShopModal`, `QuestsModal`, `CrateReveal`, `core/data/quests.ts`; эмодзи `UNIT_ICON`, 2D-`Lobby` и `InventoryModal` удалены; в `metaStore`: статистика, квесты, бустеры, Titan/Spider Crate (код написан; `tsc`/`build` НЕ прогонялись)
  - [ ] Этап 4 — персонаж в бою, переключатель камеры, графика карт/моделей
  - [ ] Этап 5 — metaStore v2 (инстансы юнитов, XP/ранг, бустеры, квесты) — заменён новым планом (см. «Состояние Этапа 1 (1.1–1.4)»)
- Новый план (редизайн под Roblox TTD): Этап 1 (части 1.1–1.4) — данные, сторы, потребители; Этапы 2–4 — визуальный редизайн 3D-лобби, UI-окон и боевого HUD
  - [x] 1.1–1.3 `core/types.ts`, `core/data/*` (units, maps, ranks, quests), `store/*` (metaStore v3, matchStore)
  - [x] 1.4 потребители обновлены: `render/`, `App.tsx`, `index.css`, `ui/` (код написан; `npm ci` + `tsc`/`build` нужно прогнать в Actions — локально без node_modules проверен только tsc с шимами)

## API ядра (для render/ и store/)
- `new Simulation(mapId, difficulty)`; каждый кадр `sim.update(realDt)`. Фикс. тик 20 Hz, `sim.alpha` — интерполяция.
- Команды: `placeTower/upgradeTower/sellTower/setTargetMode`, `startNextWave`, `setSpeed(1|2|3)`, `setPaused`, `setAutoSkip`.
- Проверки: `placeError(id,x,z)` -> 'cash'|'limit'|'blocked'|'over'|null, `nextUpgradeCost(t)`, `sellValue(t)`, `canStartWave`.
- Состояние: `sim.enemies` (Enemy[], у каждого x,z,px,pz,heading,hp,maxHp,typeId), `sim.towers`, `sim.projectiles`, `sim.boss`, `cash/baseHp/wave/totalWaves/status`.
- События VFX/звука: читать `sim.events[0..eventCount)` (коды в `EV`), затем `sim.clearEvents()`.
- Beam-луч рисовать по `tower.beamEnemy` (не null = луч активен). Итог матча: `sim.result()`.

## Рендер-контракты (Этап 2.4)
- Порядок кадра: `sim.update(dt)` -> `enemyRenderer.sync(sim, elapsed)` -> `vfx.handleEvents(sim)` -> `vfx.update(dt, sim)` -> звук читает те же события -> `sim.clearEvents()`.
- `EnemyRenderer.registerModel(id, { parts: [{geometry, material, tint}] })` — подмена модели врага (ModelFactory / .glb). 1 InstancedMesh на часть. `heightAt(x,z)` — высота земли для мостов.
- `VfxPool`: снаряды читаются из `sim.projectiles`, лучи из `tower.beamEnemy`; кольца/конус/луч — TSL; цифры урона — Sprite-пул; частицы — 5 палитр InstancedMesh.
- `setParticleScale(Engine.particleScale)` при смене пресета графики.

## AssetLoader (внешние .glb)
- `src/render/AssetLoader.ts`: GLTF + Draco + Meshopt + KTX2. Файл `public/models/<id>.glb` (id юнита/врага) подхватывается автоматически, если есть; иначе — процедурная модель.
- `assets.init(engine.renderer)` один раз после создания Engine. Враги: `assets.applyEnemyModel(id, height, m => enemyRenderer.registerModel(id, m))`. Башни: `assets.instantiate(id, height)`.
- Декодеры Draco/KTX2 грузятся с CDN (gstatic / jsdelivr, версия three зашита в BASIS_PATH).

## Рендер-контракты (Этап 3)
- `render/GeoBatch.ts`: `GeoBatch` (слияние примитивов по материалу, всё приводится к non-indexed), `stdMat()/glowMat()` — общие кэшируемые материалы (не dispose'ить), `disposeGeometries(root)`.
- `ModelFactory.buildTower(unitId, level 1..5)` -> `TowerRig` (`root`, `yaw`, `update(t, sinceFire, stunned, aim, dt)`, `setShadows`, `dispose`). Модель строится в пространстве высотой 2.6 и масштабируется до `UnitDef.height`; морда/ствол смотрят в +Z, `yaw = tower.aim`. Уровни реально меняют модель (оружие, броня, ядра, кольца).
- `ModelFactory.buildEnemyModel(enemyId)` -> `EnemyModel` (EnemyRenderer использует его по умолчанию; `.glb` подменяет через AssetLoader).
- `MapBuilder.buildMap(mapId)` -> `{ root, background, heightAt, update(dt, elapsed), dispose }`. `heightAt` передавать в `EnemyRenderer.heightAt` (мост на reactor_hq). Объекты зон `blocked` привязаны к их индексам в `maps.ts` (neon_city: [0] ворота, [1] плаза, [2] киоск; reactor_hq: [0] портал, [1] база, [2] реактор A, [3] реактор B, [4] охлаждающий канал). При смене порядка `blocked` обновить MapBuilder.
- `TowerRenderer(scene)`: `sync(sim, elapsed, dt)` каждый кадр после `sim.update`; `setGhost(unitId|null, x, z, valid)` — призрак + радиус; `setSelected(uid)` — радиус выбранной башни; `getPickables()` + `uidFromObject(obj)` — тап по башне через `TouchCamera.pick()`.
- Порядок кадра: `cam.update` -> `sim.update` -> `enemyRenderer.sync` -> `towers.sync` -> `vfx.handleEvents` -> `vfx.update` -> звук по событиям -> `sim.clearEvents` -> `map.update`.

## Контракты store/ (Этап 4.1)
- `storage.ts`: `StorageAdapter {getItem,setItem,removeItem}` (синхронный), `getStorageAdapter()/setStorageAdapter()`, `loadJSON/saveJSON`. Прямой `localStorage` вне этого файла запрещён.
- `metaStore.ts` (`useMetaStore`, ключ `ttd_profile_v1`, автосохранение, `sanitize` при загрузке): coins, gems, owned, loadout (до 5, без дыр), cleared (`map:diff`), bestEndless, pity, redeemed, daily, настройки (graphics/volume/muted/showFps).
  Действия: `summon(1|10, rng?)` -> `SummonResult[] | null` (100 / 900 Gems; дубликат = монеты; pity 50 Mythic / 150 Godly), `redeemCode`, `claimDaily/canClaimDaily`, `toggleLoadout/setLoadoutSlot`, `isMapUnlocked` (reactor_hq открывается победой на neon_city), `applyMatchResult`, `resetProfile`.
  Промокоды: PEAK2026, TITAN, SKIBIDI. Старт: 500 Coins, 300 Gems, Cameraman + Speakerman.
- `matchStore.ts` (`useMatchStore`): `startMatch(map, diff)` создаёт Simulation и кладёт в `sim` (рендер читает `sim`, UI — нет), `matchId` растёт на каждый матч. Рендер-цикл каждый кадр вызывает `sync(sim)` (снимок обновляется ~10 раз/с). Команды для UI: startPlacing/cancelPlacing/placeAt/placeCheck, selectTower/upgradeSelected/sellSelected/setTargetMode, startWave/setSpeed/togglePause/toggleAutoSkip, quit/leave. Итог матча применяется к метапрофилю ровно один раз и лежит в `outcome`.

## Контракты ui/ и App (Этап 4.2)
- `BattleHud` (весь боевой интерфейс) и `TowerInspector` (вложен в BattleHud) читают ТОЛЬКО `useMatchStore`. Статические данные (`UNITS`, `MAPS`) читать можно.
- `App.tsx` (рендер-сторона): сцена пересобирается при смене `matchStore.sim`; `matchStore.subscribe` переносит `placing`/`selectedUid` в 3D (режим установки камеры, призрак, радиус); кадр заканчивается `matchStore.sync(sim)`; тап по карте -> `placeAt`, тап по башне -> `selectTower`.
- Роутер: `matchStore.sim === null` -> `<Lobby/>`, иначе `<BattleHud/>`. «Выйти» в итогах = `matchStore.leave()` -> снова лобби. App больше не стартует матч сам.
- Колода матча берётся из метапрофиля (`metaStore.loadout`); новых юнитов открывает Summon.

## Контракты ui/ лобби (Этап 4.3)
- `ui/common.tsx`: `Modal` (title/onClose/wide/lockBackdrop), `RARITIES`, `RARITY_NAMES`, `ATTACK_NAMES`, `unitStatLines(id, level)`, `fmtNum`, `dec`, `uiClick`. (`UNIT_ICON` удалён в 3C — везде `UnitIcon`/`EnemyIcon` из `ui/Portrait.tsx`.)
- 2D-`Lobby` удалён в Этапе 3C: лобби = 3D-площадь + `LobbyHud`; «ИГРАТЬ» заменили платформы Matchmaking, окно Matchmaking в HUD и `MatchModal`; все вызывают `matchStore.startMatch(map, diff)`.
- Ежедневная награда и промокоды теперь в `ShopModal` (вкладка Daily).
- `SettingsModal` пишет в metaStore (graphics/volume/muted/showFps), звук применяет сам (`sound.setVolume/setMuted`); пресет графики на живой движок применяет App через `onGraphicsChange`. `showFps` читает App (4.4).
- Тексты ввода (`.rw-input`) требуют `user-select: text` — на body стоит `user-select: none`; прокручиваемым зонам нужен `touch-action: pan-y` (на body `touch-action: none`).

## Контракты App (Этап 4.4)
- Один `Engine` на всё время жизни приложения. `engine.rendering = true` ВСЕГДА (и в лобби, и в матче) — лобби теперь живая 3D-площадь (см. «Рендер-контракты (Этап 1 апгрейда)»).
- `applyGraphics(g)` в App: `eng.setPreset` + `enemies/towers.setShadows` + `vfx.setParticleScale`; вызывается из Настроек через `LobbyHud.onGraphicsChange`. Пресет читается из `presetRef` при сборке сцены матча.
- Счётчик FPS/Backend/DC показывается только в матче и только если `metaStore.showFps`.
- `InstallCard` (beforeinstallprompt на Android, подсказка Safari на iOS; скрытие — ключ `ttd_install_dismissed`) теперь показывается вверху `SettingsModal`; событие `beforeinstallprompt` ловится на уровне модуля `InstallCard.tsx`, поэтому не теряется, пока окно Настроек закрыто.

## Рендер-контракты (Этап 1 апгрейда)
- `render/SkyDome.ts`: `new SkyDome(radius=300)`; `root` (купол `MeshBasicNodeMaterial` с TSL-градиентом + солнечный диск; облака — один `InstancedMesh`), `setPreset('day'|'dusk'|'neon')`, `setSunDirection(x,y,z)`, `follow(camera)` + `update(dt)` каждый кадр (делает Engine), `bakeEnvironment(renderer)` — PMREM IBL из купола ОДИН раз (через `fromSceneAsync`). Небо не пишет в emissive, блум его не засвечивает.
- `Engine`: `applyLighting('day'|'neon'|'industrial')` (hemi/sun/экспозиция/небо/`environmentIntensity`), `setSkyVisible(bool)`, `bakeEnvironment()` (вызывается в `Engine.create`), `setShadowFocus(x,y,z)` — центр теневой камеры солнца со snap к текселю карты теней (вызывать каждый кадр с позицией игрока/цели камеры; в бою — `(0,0,0)`). `sun.target` добавлен в сцену. В бою пока `applyLighting('neon')` + `setSkyVisible(false)` (небо в бою включается в Этапе 4).
- `render/PlayerRig.ts`: `new PlayerRig()`; `root` (лицо в +Z), `update(dt, speedRatio 0..1, grounded, vy)` — Idle/Walk/Run/Jump/Fall, `setShadows(on)`, `dispose()`. Рост ≈ 2.0 (`PLAYER_HEIGHT`, `PLAYER_RADIUS`). Части (торс/голова/руки/ноги) — по одному слитому мешу через `GeoBatch`.
- `render/PlayerController.ts`: `new PlayerController(camera, canvas)`; `rig`, `position`, `velocity`, `grounded`, `heightAt`, `colliders: ColliderBox[]` (AABB `{minX,maxX,minY,maxY,minZ,maxZ}`), `worldBound`, `setJoystick(x,y)` (x вправо, y вперёд), `jump()`, `teleport(x,y,z,heading)`, `setActive(bool)`, `update(dt)` (физика + модель + камера 3-го лица), `dispose()`. Ступени ≤ 0.45 берутся шагом, на ящики/пьедесталы можно запрыгнуть. Камера: свайп 1 пальцем — поворот, щипок — зум, луч грудь→камера по коллайдерам (не уходит в стены/под пол). Публичные `onTap/onMove/onDragEnd/placementMode/raycastGround/pick` совместимы с `TouchCamera` (для установки башен в Этапе 4).
- `TouchCamera` и `PlayerController` висят на одном canvas; активный выбирается флагами: лобби — `cam.enabled=false` + `player.setActive(true)`, бой (пока) — наоборот.
- `ui/TouchControls.tsx`: `<TouchControls onMove(x,y) onJump hidden?/>` — джойстик слева снизу (свой `pointerId`, knob двигается через ref без перерисовок) и кнопка прыжка справа снизу (`onPointerDown`). Стили `.tc-*` в `src/index.css`.
- `render/LobbyMapBuilder.ts` (Этап 2): `buildLobby()` -> `{ root, heightAt, colliders, spawn, bound, zones, setActiveZone, setPodState, update, dispose }`. Мир 108 × 100 (X ∈ [-54, 54], Z ∈ [-50, 50], `bound` 49.4). Две асфальтовые улицы вдоль X (южная Z = -21, северная Z = +21, ширина 10); на востоке (X = +50) эстакада с двумя туннелями, на западе бетонные пандусы (`heightAt`). Центральная площадь X ∈ [-28, 38], Z ∈ [-15.5, 15.5]: терраса со ступенями 0.25, монумент (X = 4, Z = 0) с золотой статуей Камерамена на унитазе и 8 белыми плитами, 4 угловые клумбы (ёлки `InstancedMesh`, стеллажи, ящики), ряды жёлтых столбиков (`InstancedMesh` + коллайдеры). Сцена Summon на западе (X = -32, смотрит на +X) с живым табло шансов (`getSummonStock`, перерисовка существующего `CanvasTexture` раз в секунду) и билбордом Top Wins Leaderboard. Порталы: `AFK World` (северо-запад площади, голубой круг), `Trading Plaza` (северо-восток, жёлтый круг). Кабинки (по 4 в блоке, подиум со светящейся рамкой, табличка «название + N/5 / отсчёт», наклонный билборд на изогнутой балке): южная улица Z = -30, с запада на восток `Desert` (soon) -> `Toilet City` -> `Cameraman HQ`; северная Z = +30: `Toilet HQ` (soon) -> `Toilet Lab` (soon) -> `Endless` (Alpha Hills). Сезонных декораций нет. Статика слита через `GeoBatch`, все объекты дают `ColliderBox`.
- Лобби: HUD (`LobbyHud`) поверх 3D-площади; 2D-меню и «☰ Меню» удалены (3C).

## Контракты зон лобби (Этап 2)
- `LobbyZone {id, kind: summon|match|afk|trading|soon, title, x, y, z, r, mapId?, endless?, exit?, soonTitle?, pod?}`. Кабинки (`pod: true`, r = 2.3, id вида `<block>_<index>`): `match` (Cameraman HQ, Toilet City, Endless) и `soon` (Desert, Toilet HQ, Toilet Lab).
- `App` (эффект лобби) каждый кадр проверяет круги `lobby.zones` (XZ + |y - zone.y| < 1.6). Выход шире входа (гистерезис): `r + 0.9`, у кабинок `r + 0.3` (подиум 5.6 × 5.6). Повторный триггер только после выхода из круга, поэтому закрытое окно внутри круга не переоткрывается.
- `summon` -> `<SummonModal/>` (Index из него — `<IndexModal/>`), `trading` -> `<TradingModal/>`, `soon` -> `<SoonMapModal/>` (быстрый старт Cameraman HQ / Toilet City, Easy), `afk` -> режим AFK (`<AfkHud/>`; выход телепортирует к `zone.exit`).
- `match`: полноэкранного окна НЕТ. Игрок остаётся на подиуме и видит свою кабинку; `App` ведёт отсчёт `9..1` (`lobby.setPodState(id, countdown, 1)` — рамка красная, число на 3D-табличке) и показывает нижнюю панель `PodBar` (`Starting In N`, кнопка `Start` стартует сразу, `Players 1/5 >` раскрывает выбор сложности; на Endless — выбор карты). На `0` или по `Start` — экран загрузки `MapLoading` 0.35 с, затем `matchStore.startMatch(mapId, diff)` (Endless всегда `endless`, обычные кабинки — Easy по умолчанию). Сошёл с подиума до старта — отсчёт отменён, рамка снова зелёная, `PodBar` исчезает (`setPodState(null)`). Закрытая карта / пустая колода блокируют старт (`startProblem`), отсчёт при этом не идёт.
- `TouchControls` скрываются только при `zoneModal !== null`, `hudBusy`, экране загрузки или открытой админ-панели; под `PodBar` джойстик остаётся активным. Пока открыта админ-панель или окно HUD, отсчёт кабинки стоит.
- Стили `.zm-*` / `.afk-*` / `.pod-*` лежат в `ui/zones.css` (импортируется из `ZoneModals.tsx`).

## Админ-панель для тестов (Этап 2.3)
- Флаг `metaStore.adminEnabled` (не входит в профиль и не сбрасывается «Сбросить прогресс»): ключ `ttd_admin` в `StorageAdapter`, по умолчанию `false`; `?admin=1` или `?debug=1` в URL включают панель без записи в хранилище (`isAdminForcedByUrl()`). Переключатель «Админ-панель (тест)» — в блоке «Отладка» `SettingsModal`.
- `App.tsx`: плавающая кнопка `Admin` (`.adm-fab`; в лобби справа под карточкой ранга, в бою слева под счётчиком FPS) открывает `<AdminModal/>`. Пока окно открыто, `TouchControls` скрыты и отсчёт кабинки стоит.
- `ui/AdminModal.tsx`: вкладка «Лобби» — `+1,000/+50,000 Coins`, `+500/+10,000 Gems`, `+10M/+100M/+1B/+5B Damage` (Total Damage для рангов), выдать всех юнитов (+1 копия каждого), 10 случайных, `+5x` бустеров 2x Coins и 2x Luck в запас, сброс Daily. Вкладка «Бой» (активна, пока `matchStore.sim !== null` и матч идёт) — `+1,000/+50,000 Cash`, восстановить Base HP, `+1 волна (Skip)` / `+5 волн`, мгновенная победа. Каждое действие играет `sound.play('coin' | 'upgrade')` и показывает короткий статус.
- `metaStore` (админ-экшены): `adminAddCoins/AddGems/AddDamage`, `adminGrantAllUnits`, `adminGrantRandomUnits(n)`, `adminGrantBoosters(n)`, `adminResetDaily`, `setAdminEnabled`. `matchStore`: `adminAddCash`, `adminHealBase`, `adminSkipWaves(n)` (ставит `sim.wave = target - 1` и штатно запускает волну `target`; работает только когда `sim.canStartWave`, возвращает номер волны или 0), `adminWin` (`sim.status = 'won'` + `sync` -> `finalize` применяет итоги и открывает экран итогов). `core/` не менялся.

## Контракты Этапа 3A (портреты + Comic UI + LobbyHud)
- `render/PortraitRenderer.ts`: `generatePortraits()` (один раз за сеанс, вызывается из `App` сразу после `setReady(true)`), `getPortrait('unit'|'enemy', id)` -> dataURL | undefined, `getPortraitVersion()` / `subscribePortraits(cb)` (для `useSyncExternalStore`). Рисует 160x160 PNG отдельным `WebGPURenderer({ forceWebGL: true, alpha: true })` на собственном canvas, кадр копируется `drawImage` в том же тике (без `readRenderTargetPixelsAsync`), IBL из `RoomEnvironment`. Пустой кадр (нет альфы) или падение рендера -> 2D-заглушка с буквой. После всех портретов рендерер `dispose()`.
- `ui/Portrait.tsx`: `<UnitIcon id size? equipped? locked? />` (круглая плашка цвета редкости + галочка `✓`), `<EnemyIcon id size? locked? />`. Пока портрет не готов — буква, эмодзи нет. Везде, где нужен юнит, использовать ЭТИ компоненты, а не `UNIT_ICON`.
- `ui/comic.css` (импортируется из `common.tsx`): классы `.cx-btn` (+ `.blue/.green/.red/.yellow/.purple/.orange/.gray/.yr`), `.cx-sq` (квадратная кнопка меню), `.cx-x` (красная круглая «✕»), `.cx-title`, `.cx-pill`, `.cx-coin/.cx-gem`; переопределяет `.lb-modal .lb-card` (синий комикс-узор), поэтому ВСЕ `Modal` из `common.tsx` уже в новом стиле. Обводка текста — многослойный `text-shadow` (одинаково в Safari/Chrome).
- `ui/icons.tsx`: векторные иконки HUD (`IconUnits/Shop/Trading/Quests/Gear/Scroll/Globe`).
- `ui/rank.ts`: ВРЕМЕННЫЙ ранг по `cleared`/`bestEndless`/`owned` (`computeRank`, `RANKS`). В Этапе 5 заменяется настоящим XP из `metaStore v2`.
- `ui/LobbyHud.tsx`: `<LobbyHud canPlay onGraphicsChange onBusy />`. Сверху слева Settings / Update Log / Matchmaking (быстрый выбор карты+сложности со стартом сразу), столбец Units / Shop / Trading / Quests, справа карточка ранга с кнопкой `i`, снизу валюта (Coins, Gems, кубки = пройденные карты) и 5 слотов колоды с 3D-портретами и ценой `$N`. Units -> `YourUnitsModal`, Shop -> `ShopModal`, Quests -> `QuestsModal`, Trading -> `TradingModal`, Index открывается из Summon. Красная точка: на Shop — ежедневная награда доступна, на Quests — есть квест к получению (`useClaimableQuests`). `onBusy(true)` пока открыто любое окно HUD — `App` прячет джойстик.
- `App.tsx`: кнопка «☰ Меню» удалена, вместо неё `LobbyHud` (скрывается, пока открыто окно зоны). На портрете HUD-низ поднят над джойстиком (`bottom: sab + 176px`), в альбомной ориентации стоит по центру между джойстиком и прыжком.

## Контракты Этапа 3B (Your Units + Summon)
- `store/metaStore.ts` (всё ещё `ttd_profile_v1`): `CRATES: Record<'basic'|'mythic', {name, currency, cost, cost10, chance}>` — Basic Crate 100 Coins (обычные шансы), Mythic Crate 100 Gems (basic 10 / rare 25 / epic 38 / mythic 22 / godly 5); x10 = 900 (скидка 10%). `summon(count, rng?, crate = 'basic')` списывает нужную валюту, pity общий. `sellUnits(ids)` -> монеты (`sellPrice` = `DUPLICATE_COINS[rarity]`; стартовые и экипированные не продаются), `clearLoadout()`.
- `ui/YourUnitsModal.tsx` (`<YourUnitsModal onClose onOpenSummon/>`): вкладки Units/Items, сетка `UnitIcon` (галочка = в колоде, закрытые — силуэт), карточка статов `Damage X → Y` (Lvl 1 → Lvl 5; Cooldown/DPS/Range, у Farm — Cash), Equip/Unequip, Sell Units (мульти-выбор + подтверждение), Unequip All, Search. Вкладка Items: бустеры из запаса с кнопкой Activate (15 минут, таймер, повторная активация добавляет время).
- `ui/SummonModal.tsx` (`<SummonModal onClose onOpenIndex?/>`): 3 зоны (шансы выбранного ящика + pity / выбор ящика + Summon 1 / Summon 10 / Index! / Auto Sell), результат с 3D-портретами. Кнопка Index! появляется только если передан `onOpenIndex` (LobbyHud и App передают). При активном 2x Luck шансы показываются пересчитанными (`luckChance`). Auto Sell пока информационный (дубликаты и так продаются); переключатели по редкостям — с экземплярами в Этапе 5.
- `ui/units.css` — стили `.yu-*`, `.sc-*`, а с 3C ещё `.sh-*` (Shop) и `.qs-*` (Quests).


## Контракты Этапа 3C (Index + Shop + Quests)
- `core/data/quests.ts` (чистые данные): `QUESTS` (16 разовых квестов: убийства, пройденные волны, победы, призывы, волна Endless, коллекция), `QuestInput`, `questValue`, `isQuestDone`, типы `BoosterKind`/`QuestReward`. Награда: `coins`, `gems`, `xp` (очки ВРЕМЕННОГО ранга), `booster`.
- `Simulation`: `kills`, `killsByType`; `result()` отдаёт `kills` и `killedTypes`. `matchStore.finalize` передаёт их в `metaStore.applyMatchResult(..., { kills, killedTypes })`, итоговые монеты берутся из ответа (учитывает 2x Coins).
- `metaStore` (формат сохранения остаётся `ttd_profile_v1`, новые поля необязательные и чинятся в `sanitize`): `stats {kills, wavesCleared, wins, summons}`, `questsClaimed`, `rankXp`, `seenEnemies`, `boosters {coins, luck}` (в запасе), `boostUntil {coins, luck}` (мс, `Date.now()`). Действия: `buyBooster(kind, 'coins'|'gems', n)`, `activateBooster(kind)`, `isBoostActive(kind)`, `questInput()`, `isQuestClaimed(id)`, `claimQuest(id)`. `CrateKind = basic | mythic | spider | titan`; `summon(count: 1|3|10, rng, crate)`; `crateCost(def, count)` (x3 -5%, x10 -10%); `luckChance` (2x Luck удваивает шанс Epic+). 2x Coins удваивает монеты матча и AFK (`AfkHud`).
- `ui/IndexModal.tsx` (`<IndexModal onClose/>`): вкладки Units/Enemies; юниты — силуэт, пока не открыты, но цена и статы видны; враги открываются первым убийством (`seenEnemies`), до этого «???».
- `ui/ShopModal.tsx` (`<ShopModal onClose/>`): вкладки Crates (Injured Titan Crate 600/1800/6000 Gems, Exclusive Spider Crate 100/300/1000 Gems; Buy 1/3/10, таблица шансов), Boosters (за Coins или Gems), Daily (ежедневная награда + промокоды PEAK2026/TITAN/SKIBIDI). Открытие ящиков — `ui/CrateReveal.tsx`.
- `ui/QuestsModal.tsx` (`<QuestsModal onClose/>`, `useClaimableQuests()`): список с прогресс-барами, готовые вверху, `Claim`.
- Index из зоны Summon: `App` держит `ZoneModal {kind:'index'}`, закрытие возвращает в Summon; в `LobbyHud` — `indexBack`.
- (Устарело: экземпляры юнитов, Auto Sell и ранг по Total Damage реализованы в Этапе 1, см. раздел ниже.)

## Состояние Этапа 1 (1.1–1.4)
- Типы: 8 редкостей (`basic, uncommon, rare, epic, legendary, mythic, godly, exclusive`), 6 сложностей (`easy, normal, hard, insane, nightmare, endless`), 10 юнитов (+ `tv_woman`, `pumpkin_farmer`), `MapId = 'cameraman_hq' | 'toilet_city'` (старые `reactor_hq`/`neon_city` переименованы миграцией в `metaStore`), `TARGET_MODES = first/last/closest/strongest`.
- `metaStore` (ключ `ttd_profile_v3`): коллекция — `instances: {uid, unitId}[]`, колода `loadout` хранит uid экземпляров (до 5), `loadoutUnitIds()` даёт unitId по слотам, `copies`/`owned` производные. Ранг считается по `stats.totalDamage` (`core/data/ranks.ts`: `rankProgress`, `rankBonus`), `claimRank` выдаёт награды. Auto Sell — 5 редкостей (`AUTO_SELL_RARITIES`).
- Ящики (`CRATES`): Basic 100/900 Coins, Mythic 900/8100 Coins, Exclusive Spider 100/300/1000 Gems, Injured Titan 600/1800/6000 Gems; `crateCost(def, 1|3|10)`. Скидки нет у Spider/Titan; Summon x10 для Basic/Mythic — 10% OFF.
- `matchStore`: скорость `SimSpeed = 1 | 1.5 | 2` (цикл 1 -> 1.5 -> 2 -> 1), `loadout: UnitId[]`, `totalPlaced`/`maxUnits` (15), `placeRotation` + `rotatePlacing()`.
- render: `ModelFactory.BUILDERS` — все 10 юнитов (TV Woman: фиолетовый костюм, оранжевый гипно-проектор; Pumpkin Farmer: грядка с тыквами и пугалом, число тыкв растёт с уровнем); `PortraitRenderer.RARITY_COLOR` на 8 редкостей; `TowerRenderer.setGhost(unitId, x, z, valid, rotation = 0)`; `LobbyMapBuilder.RARITY_ROWS` — 8 редкостей, табло рисует только строки с шансом > 0 (Exclusive скрыт).
- ui: общие `RARITIES`, `RARITY_NAMES`, `RARITY_RANK`, `revealSound` — в `ui/common.tsx`; CSS-классы `.r-<rarity>` для всех 8 редкостей в `index.css`; `ui/rank.ts` `computeRank(totalDamage)`; `BattleHud`/`ZoneModals`/`LobbyHud` показывают все 6 сложностей; `QuestsModal` берёт снимок из `metaStore.questInput()`.
- Не входит в Этап 1: кнопка поворота призрака в боевом HUD (в сторе `rotatePlacing` есть), визуальный редизайн лобби/окон/HUD (Этапы 2–4).

## Контракты Этапа 3B (редизайн по скриншотам)
- `ui/common.tsx` `Modal`: новые необязательные пропсы `left` (вкладки за левой рамкой), `footerClass` (`yu-foot` — прозрачная подложка с отдельными кнопками), `cardClass` (`qs-win` — белая панель Quests!, `sc-win`, `sh-win`, `yu-card-win`).
- `ui/UnitTip.tsx`: `UnitTip` (белый тултип юнита: имя, редкость, тип Farm/AOE/Splash/Beam/Single, `Damage/Cooldown/DPS/Range: X -> Y`, `children` — кнопки) и `TipShell` (произвольное содержимое, позиционируется у `DOMRect` нажатого элемента, тап мимо — закрыть).
- `YourUnitsModal`: сетка по экземплярам `instances`, галочка = uid в `loadout`; Equip/Unequip — `toggleLoadoutInstance(uid)`, продажа — `sellInstances(uids)` (экипированные не продаются, последний юнит коллекции остаётся).
- `SummonModal`: левая колонка — `getSummonStock(now)` выбранного ящика, таймер `Resetting in: MM:SS` в шапке, Auto Sell — `side` за рамкой (на ≤780px дублируется внутри карточки), `Index` — `footer`.
- Квесты: `QUESTS` (Daily: Kill 500 Toilets, Place 25 Units, Beat 100 Waves; Weekly: Kill 5000 Toilets, Beat 500 Waves, Beat Insane Mode, Place 125 Units). Прогресс Daily/Weekly = статистика минус снимок `questBase[period].input`; период меняется в полночь / в понедельник 00:00 по локальному времени, `rollQuests()` обнуляет прогресс и забранные награды периода (вызывается при открытии Quests, каждую секунду в окне и при изменении статистики в `useClaimableQuests`).
- Shop: одна панель — Injured Titan Crate / Exclusive Spider Crate (Buy 1/3/10), Potions, Daily & Codes.
