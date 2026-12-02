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
  - [x] 2.4 EnemyRenderer + VfxPool (+ EnemyPlaceholders.ts — временные модели, заменит ModelFactory)
- [ ] Этап 3 — ModelFactory + MapBuilder + TowerRenderer
- [ ] Этап 4 — store/ + UI + App.tsx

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
