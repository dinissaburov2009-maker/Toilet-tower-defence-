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
- [x] Этап 4 — store/ + UI + App.tsx (части 4.1–4.4 готовы; остался финальный тест на телефоне)
  - [x] 4.1 store/{storage,metaStore,matchStore}.ts (+ debug.ts читает флаг eruda через StorageAdapter)
  - [x] 4.2 ui/BattleHud.tsx + ui/TowerInspector.tsx; App.tsx теперь читает матч из matchStore (отладочное меню слева — временное)
  - [x] 4.3 ui/{common.tsx,SummonModal.tsx,SettingsModal.tsx} (Lobby.tsx и InventoryModal.tsx удалены в Этапе 3C) + стили .lb-/.sm-/.st- в index.css
  - [x] 4.4 финальный App.tsx (роутер Lobby <-> Battle по matchStore.sim), ui/InstallCard.tsx (PWA), Engine.rendering, адаптив 375px, .dbg-меню удалено
  - [x] ФИНАЛ: чистая сборка на Actions (коммит `3a9f360`, 04.12.2026; до этого CI падал из-за `LobbyTextures1.ts` — переименован в `LobbyTextures.ts`)
  - [ ] ФИНАЛ: проверка eruda (`?debug=1`) и тест на телефоне, правки по итогам
- Апгрейд до уровня Roblox TTD (мастер-промпт `prompt_upgrade_master.txt`):
  - [x] Этап 1 — SkyDome, PlayerRig, PlayerController, TouchControls, освещение/IBL/тени в Engine, базовая 3D-площадь лобби (`LobbyMapBuilder`)
  - [x] Этап 2 — 3D-площадь лобби по скриншотам Roblox TTD:
    - [x] 2.1 `LobbyMapBuilder`: две широкие улицы (`STREET_W = 14`, `Z = ±36.5`), центральная площадь с монументом, тёмная сцена Summon + живое табло, Top Wins Leaderboard, порталы AFK/Trading, 6 блоков по 4 кабинки-клумбы (`7.2 × 7.2`, 24 шт.), эстакада с туннелями на востоке, пологие пандусы на западе
    - [x] 2.2 кабинки матчей: рамка зелёная/красная, отсчёт `9..1`, нижняя панель `PodBar` (Start / сложность или карта Endless), экран загрузки 0.35 с, `SoonMapModal` для витринных карт; `App.tsx`, `ui/ZoneModals.tsx`, `ui/zones.css`
    - [x] 2.3 админ-панель для тестов (`ui/AdminModal.tsx`, экшены в `metaStore`/`matchStore`, переключатель в Настройках, `?admin=1` / `?debug=1`)
  - [x] Этап 3 — PortraitRenderer + Roblox Comic UI:
    - [x] 3A — `PortraitRenderer`, `Portrait.tsx`, `comic.css`, `icons.tsx`, `rank.ts`, `LobbyHud.tsx`, подключение в `App`
    - [x] 3B — `YourUnitsModal` + новый `SummonModal` + ящики/продажа в `metaStore`
    - [x] 3B (редизайн по скринам) — `YourUnitsModal`, `IndexModal`, `SummonModal`, `QuestsModal`, `ShopModal`, `UnitTip.tsx`, `units.css`; `Modal` получил `left`/`footerClass`/`cardClass`; Daily/Weekly квесты сбрасываются по периодам
    - [x] 3C — `IndexModal`, `ShopModal`, `QuestsModal`, `CrateReveal`, `core/data/quests.ts`
  - [x] Этап 4 — персонаж в бою, переключатель камеры, графика карт:
    - [x] 4.1 персонаж в бою: физика `PlayerController` на `map.colliders` / `heightAt` / `bound`, спавн `map.spawn`, джойстик и прыжок (`TouchControls`), теневая камера следует за игроком
    - [x] 4.2 переключатель «Персонаж/Обзор» (`matchStore.camMode`, кнопка в `BattleHud`); установка и выбор башен работают в обоих режимах (`player.onTap/onMove/onDragEnd` повторяют контракт `TouchCamera`)
    - [x] 4.3 графика карт: трава, деревья/кусты (InstancedMesh), смотровые площадки и ящики с коллайдерами, небо в бою (`setSkyVisible(true)`), пресет освещения по карте (`BuiltMap.lighting`)
    - [ ] 4.4 внешние `.glb` модели: `public/models/` пуст (`.gitkeep`), все модели процедурные; `AssetLoader` (Draco/Meshopt/KTX2) готов — класть `<id>.glb` по ID юнита/врага
- Новый план (редизайн под Roblox TTD): Этап 1 (части 1.1–1.4) — данные, сторы, потребители; Этапы 2–4 — визуальный редизайн 3D-лобби, UI-окон и боевого HUD
  - [x] 1.1–1.4 выполнены и доведены в 3D-лобби (мир `176 × 176`, рост `2.40`)

### Заметки к статусу (04.12.2026)
- CI: сборка зелёная с коммита `3a9f360`; падения 01–03.12 были из-за имени `LobbyTextures1.ts` (импорт ждёт `./LobbyTextures`).
- Корневой `index.css` — легаси-дубликат, НЕ подключён: `index.html` грузит только `/src/main.tsx`, стили идут из `src/index.css` + `src/ui/*.css`. Править только их; корневой файл — кандидат на удаление.
- `README.md` почти пуст (один заголовок) — заполнить при случае.
- Автопроверка 17 правил grep'ом по `src/` (04.12.2026): нарушений нет (нет `TODO`, `any`, голого `from 'three'`, `EffectComposer`, `THREE.Clock`, ручного `requestAnimationFrame`, прямого `localStorage` вне `storage.ts`, `ShaderMaterial`/GLSL).

## API ядра (для render/ и store/)
- `new Simulation(mapId, difficulty)`; каждый кадр `sim.update(realDt)`. Фикс. тик 20 Hz, `sim.alpha` — интерполяция.
- Команды: `placeTower/upgradeTower/sellTower/setTargetMode`, `startNextWave`, `setSpeed(1|1.5|2)`, `setPaused`, `setAutoSkip`.
- Проверки: `placeError(id,x,z)` -> 'cash'|'limit'|'map_limit'|'blocked'|'over'|null, `nextUpgradeCost(t)`, `sellValue(t)`, `canStartWave`.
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
- `MapBuilder.buildMap(mapId)` -> `{ root, background, lighting, colliders, spawn, bound, heightAt, update(dt, elapsed), dispose }`. `heightAt` передавать в `EnemyRenderer.heightAt` (мост на cameraman_hq); `colliders/spawn/bound` — в `PlayerController` (персонаж в бою); `lighting` — в `Engine.applyLighting`. Объекты зон `blocked` привязаны к их индексам в `maps.ts`. При смене порядка `blocked` обновить MapBuilder.
- `TowerRenderer(scene)`: `sync(sim, elapsed, dt)` каждый кадр после `sim.update`; `setGhost(unitId|null, x, z, valid, rotation?)` — призрак + радиус; `setSelected(uid)` — радиус выбранной башни; `getPickables()` + `uidFromObject(obj)` — тап по башне через `TouchCamera.pick()`.
- Порядок кадра: `cam.update` -> `sim.update` -> `enemyRenderer.sync` -> `towers.sync` -> `vfx.handleEvents` -> `vfx.update` -> звук по событиям -> `sim.clearEvents` -> `map.update`.

## Контракты store/ и ui/
- `storage.ts`: `StorageAdapter {getItem,setItem,removeItem}` (синхронный), `getStorageAdapter()/setStorageAdapter()`, `loadJSON/saveJSON`. Прямой `localStorage` вне этого файла запрещён.
- `metaStore.ts` (`useMetaStore`, ключ `ttd_profile_v3`): `instances`, `loadout` (uid экземпляров до 5), `stats.totalDamage` (ранги), `autoSell`, `CRATES` (`basic/mythic/spider/titan`), бустеры, квесты.
- `matchStore.ts` (`useMatchStore`): `startMatch(map, diff)` создаёт Simulation (`cashMul`), скорость `1 | 1.5 | 2`, лимит `15` башен на карте, `placeRotation`; камера `camMode: 'char' | 'view'` (`toggleCamMode`); установка `placing/startPlacing/placeCheck/placeAt`; выбор `selectedUid/selectTower`; админ-экшены `adminAddCash/adminHealBase/adminSkipWaves/adminWin`.
- `BattleHud` и `TowerInspector` читают ТОЛЬКО `useMatchStore`.
- `InstallCard` показывается в `SettingsModal`.

## Рендер-контракты (3D-лобби, масштаб 1:1)
- `render/SkyDome.ts`: `new SkyDome(radius=300)`; `root` (купол `MeshBasicNodeMaterial` с TSL-градиентом + солнечный диск; облака — `InstancedMesh`), `setPreset('day'|'dusk'|'neon')`, `setSunDirection`, `follow(camera)` + `update(dt)`, `bakeEnvironment(renderer)` (PMREM IBL). Небо не пишет в emissive.
- `Engine`: `applyLighting`, `setSkyVisible`, `bakeEnvironment`, `setShadowFocus(x,y,z)` (теневая камера солнца `±42`, `sunOffset [28, 46, 20]`). Selective Bloom: `bloom(glowTex, 0.24, 0.20, 0.90)`.
- `render/PlayerRig.ts`: `new PlayerRig()`; `root` (лицо в +Z), `update(dt, speedRatio 0..1, grounded, vy)`, `setShadows(on)`, `dispose()`. Рост строго **2.40** (`PLAYER_HEIGHT = 2.4`, `PLAYER_RADIUS = 0.44`, `RIG_SCALE = 1.0`, `HIP_Y = 0.96`).
- `render/PlayerController.ts`: `new PlayerController(camera, canvas)`; `RUN_SPEED = 9.8`, `distance = 8.4` (`3.0..20`), `pitch = 0.22`, `chestHeight = 1.55`. Ступени ≤ 0.45 берутся шагом, луч грудь→камера по коллайдерам.
- `ui/TouchControls.tsx`: джойстик слева снизу и прыжок справа снизу (стили `.tc-*` в `src/index.css`).
- `render/LobbyMapBuilder.ts`: `buildLobby()` -> `{ root, heightAt, colliders, spawn, bound, zones, setActiveZone, setPodState, update, dispose }`. Мир **176 × 176** (`X ∈ [-88, 88]`, `Z ∈ [-88, 88]`, `bound = 87.0`). Две улицы вдоль X (`STREET_W = 14.0`, `Z = ±36.5`); восток (`X = 81..88`) эстакада с 2 туннелями и отбойниками; запад (`X = -64..-80`) пологие пандусы (`heightAt`). Площадь `X ∈ [-44, 62]`, `Z ∈ [-24.5, 24.5]`: терраса со ступенями `0.35`, монумент (`X = 8, Z = 0`), 4 угловые клумбы, оливковые столбики по пояс (`BOLLARD_H = 1.05`). Тёмная сцена `Summon` (`X = -51`) с живым табло и `Top Wins Leaderboard`. Порталы `AFK World` и `Trading Plaza`. Периметр: панельно-кирпичные дома 4–5 этажей (`FH = 5.2`, окна `2.6 × 3.6`, круглые чердачные окна, 2 цвета крыш) и фахверк на востоке. Кабинки-клумбы с кустами (`7.2 × 7.2`, 6 блоков по 4, `Z = ±50.2`, прозрачные подписи `0/5`, билборды `16.5 × 9.0` с наклоном `0.42`): юг `Desert` -> `Toilet City` -> `Cameraman HQ`; север `Toilet HQ` -> `Toilet Lab` -> `Endless` (`Alpha Hills`). Все статические объекты добавляются строго до `stat.build()`.

## Контракты зон лобби и UI
- `LobbyZone {id, kind: summon|match|afk|trading|soon, title, x, y, z, r, mapId?, endless?, exit?, soonTitle?, pod?}`. Кабинки: `pod: true`, `r = 3.1`.
- `App` проверяет круги `lobby.zones` (выход `r + 0.3` у кабинок, `r + 0.9` у остальных).
- Контракты `PodBar`, `AdminModal`, `PortraitRenderer`, `LobbyHud`, `YourUnitsModal`, `SummonModal`, `IndexModal`, `ShopModal`, `QuestsModal`, `UnitTip` — без изменений.
