import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three/webgpu';
import { Engine, PRESETS, type GraphicsPreset } from './render/Engine';
import { TouchCamera } from './render/TouchCamera';
import { EnemyRenderer } from './render/EnemyRenderer';
import { VfxPool } from './render/VfxPool';
import { TowerRenderer } from './render/TowerRenderer';
import { buildMap } from './render/MapBuilder';
import { buildLobby, type LobbyZone } from './render/LobbyMapBuilder';
import { PlayerController } from './render/PlayerController';
import { generatePortraits } from './render/PortraitRenderer';
import { EV } from './core/entities';
import type { MapId, UnitId } from './core/types';
import { sound } from './audio/SoundEngine';
import { useMatchStore, type CamMode } from './store/matchStore';
import { useMetaStore, type GraphicsLevel } from './store/metaStore';
import { BattleHud } from './ui/BattleHud';
import { LobbyHud } from './ui/LobbyHud';
import { IndexModal } from './ui/IndexModal';
import { SummonModal } from './ui/SummonModal';
import { AfkHud, MatchModal, TradingModal } from './ui/ZoneModals';
import { TouchControls } from './ui/TouchControls';

/**
 * Корень: один движок на всё время жизни приложения.
 * Экран выбирается по matchStore.sim: нет матча — 3D-лобби (игрок бегает по площади) + LobbyHud,
 * есть — сцена боя + BattleHud. Кадр рисуется всегда (engine.rendering = true).
 */

/** Окно, открытое входом в зону 3D-лобби. */
type ZoneModal = { kind: 'summon' } | { kind: 'index' } | { kind: 'match'; mapId?: MapId; endless: boolean } | { kind: 'trading' };

interface Game {
  eng: Engine;
  cam: TouchCamera;
  enemies: EnemyRenderer;
  vfx: VfxPool;
  player: PlayerController;
}

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statsRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const towersRef = useRef<TowerRenderer | null>(null);
  const presetRef = useRef<GraphicsPreset>(useMetaStore.getState().graphics);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Окно зоны (Summon / Matchmaking / Trading) и режим AFK World. */
  const [zoneModal, setZoneModal] = useState<ZoneModal | null>(null);
  const [afk, setAfk] = useState(false);
  /** Открыто окно HUD лобби (Units, Settings, Matchmaking …): джойстик прячем. */
  const [hudBusy, setHudBusy] = useState(false);
  const afkZoneRef = useRef<LobbyZone | null>(null);

  const sim = useMatchStore((s) => s.sim);
  const camMode = useMatchStore((s) => s.camMode);
  const matchPaused = useMatchStore((s) => s.paused);
  const matchOver = useMatchStore((s) => s.outcome !== null);
  const showFps = useMetaStore((s) => s.showFps);

  // ───────── движок: один раз ─────────
  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    let cancelled = false;
    let engine: Engine | null = null;
    let cam: TouchCamera | null = null;
    let enemies: EnemyRenderer | null = null;
    let vfx: VfxPool | null = null;
    let player: PlayerController | null = null;

    const meta = useMetaStore.getState();
    sound.setVolume(meta.volume);
    sound.setMuted(meta.muted);

    (async () => {
      try {
        engine = await Engine.create(canvas, host, presetRef.current);
        if (cancelled) {
          engine.dispose();
          return;
        }
        cam = new TouchCamera(engine.camera, canvas);
        enemies = new EnemyRenderer(engine.scene);
        enemies.setShadows(PRESETS[presetRef.current].shadows);
        vfx = new VfxPool(engine.scene, engine.particleScale);
        player = new PlayerController(engine.camera, canvas);
        player.rig.setShadows(PRESETS[presetRef.current].shadows);
        player.setActive(false);
        engine.scene.add(player.rig.root);
        gameRef.current = { eng: engine, cam, enemies, vfx, player };
        setReady(true);
        // 3D-портреты юнитов/врагов: по одному за задачу, не блокируют кадр
        void generatePortraits();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
      setReady(false);
      gameRef.current = null;
      player?.dispose();
      vfx?.dispose();
      enemies?.dispose();
      cam?.dispose();
      engine?.dispose();
    };
  }, []);

  // ───────── 3D-лобби: площадь + бегающий игрок ─────────
  useEffect(() => {
    const g = gameRef.current;
    if (!ready || !g || sim) return;
    const { eng, cam, player } = g;
    const lobby = buildLobby();
    eng.rendering = true;
    eng.applyLighting('day');
    eng.setSkyVisible(true);
    eng.scene.add(lobby.root);
    cam.enabled = false;
    player.heightAt = lobby.heightAt;
    player.colliders = lobby.colliders;
    player.worldBound = lobby.bound;
    player.placementMode = false;
    player.teleport(lobby.spawn.x, 0, lobby.spawn.z, lobby.spawn.heading);
    player.setActive(true);

    // ── триггеры зон: вход в круг -> окно/режим; повторно сработает только после выхода из круга ──
    const zones = lobby.zones;
    afkZoneRef.current = zones.find((z) => z.kind === 'afk') ?? null;
    let active: LobbyZone | null = null;
    const enter = (z: LobbyZone): void => {
      sound.unlock();
      switch (z.kind) {
        case 'summon':
          setZoneModal({ kind: 'summon' });
          break;
        case 'match':
          setZoneModal({ kind: 'match', mapId: z.mapId, endless: z.endless === true });
          break;
        case 'trading':
          setZoneModal({ kind: 'trading' });
          break;
        case 'afk':
          setAfk(true);
          break;
      }
    };

    const off = eng.onFrame((dt, t) => {
      player.update(dt);
      const px = player.position.x;
      const py = player.position.y;
      const pz = player.position.z;
      eng.setShadowFocus(px, py, pz);
      lobby.update(dt, t);

      if (active) {
        const dx = px - active.x;
        const dz = pz - active.z;
        const lr = active.r + 0.9;
        if (dx * dx + dz * dz > lr * lr || Math.abs(py - active.y) > 2.2) {
          if (active.kind === 'afk') setAfk(false);
          active = null;
          lobby.setActiveZone(null);
        }
      }
      if (!active) {
        for (let i = 0; i < zones.length; i++) {
          const z = zones[i];
          const dx = px - z.x;
          const dz = pz - z.z;
          if (dx * dx + dz * dz < z.r * z.r && Math.abs(py - z.y) < 1.6) {
            active = z;
            lobby.setActiveZone(z.id);
            enter(z);
            break;
          }
        }
      }
    });

    return () => {
      off();
      setZoneModal(null);
      setAfk(false);
      afkZoneRef.current = null;
      player.setActive(false);
      player.colliders = [];
      player.heightAt = () => 0;
      lobby.dispose();
      eng.setSkyVisible(false);
      cam.enabled = true;
    };
  }, [ready, sim]);

  // ───────── сцена матча: карта, башни, персонаж/обзор, кадр ─────────
  useEffect(() => {
    const g = gameRef.current;
    if (!ready || !g || !sim) return;
    const { eng, cam, enemies, vfx, player } = g;
    const store = useMatchStore;
    const def = sim.map;
    const map = buildMap(def.id);
    const towers = new TowerRenderer(eng.scene);
    towers.setShadows(PRESETS[presetRef.current].shadows);
    eng.rendering = true;
    eng.applyLighting(map.lighting);
    eng.setSkyVisible(true);
    eng.setShadowFocus(def.cameraTarget.x, 0, def.cameraTarget.z);
    eng.scene.add(map.root);
    enemies.heightAt = map.heightAt;
    towersRef.current = towers;
    cam.setView(def.cameraTarget.x, def.cameraTarget.z, def.cameraDistance);
    cam.placementMode = false;

    // персонаж: физика на карте боя (коллайдеры — стены, реакторы, ящики, платформы)
    player.heightAt = map.heightAt;
    player.colliders = map.colliders;
    player.worldBound = map.bound;
    player.placementMode = false;
    player.teleport(map.spawn.x, map.heightAt(map.spawn.x, map.spawn.z), map.spawn.z, map.spawn.heading);

    const hit = new THREE.Vector3();
    let moves = 0;
    let mode: CamMode = store.getState().camMode;
    const ground = (cx: number, cy: number, offset: boolean): boolean => {
      const y = cy - (offset ? 70 : 0);
      return mode === 'char' ? player.raycastGround(cx, y, hit) : cam.raycastGround(cx, y, hit);
    };

    /** Переключение «Персонаж» <-> «Обзор». Установка башен работает в обоих режимах одинаково. */
    const applyMode = (m: CamMode): void => {
      mode = m;
      const placingNow = store.getState().placing !== null;
      moves = 0;
      if (m === 'char') {
        cam.enabled = false;
        cam.placementMode = false;
        player.setActive(true);
        player.placementMode = placingNow;
      } else {
        player.setActive(false);
        // в обзоре аватар остаётся стоять на поле (в позе покоя)
        player.rig.root.visible = true;
        player.rig.update(1, 0, true, 0);
        player.placementMode = false;
        cam.enabled = true;
        cam.placementMode = placingNow;
        cam.setView(def.cameraTarget.x, def.cameraTarget.z, def.cameraDistance);
      }
    };

    // Состояние HUD -> 3D: режим камеры, режим установки, призрак, радиус выбранной башни.
    // Последняя позиция призрака — чтобы перерисовать его при повороте (rotatePlacing).
    let ghostAt: { x: number; z: number; valid: boolean } | null = null;
    const showGhost = (u: UnitId, x: number, z: number, valid: boolean): void => {
      ghostAt = { x, z, valid };
      towers.setGhost(u, x, z, valid, store.getState().placeRotation);
    };
    const unsub = store.subscribe((s, prev) => {
      if (s.placeRotation !== prev.placeRotation && s.placing !== null && ghostAt) {
        towers.setGhost(s.placing, ghostAt.x, ghostAt.z, ghostAt.valid, s.placeRotation);
      }
      if (s.camMode !== prev.camMode) applyMode(s.camMode);
      if (s.placing !== prev.placing) {
        const on = s.placing !== null;
        if (mode === 'char') player.placementMode = on;
        else cam.placementMode = on;
        moves = 0;
        if (!on) {
          ghostAt = null;
          towers.setGhost(null, 0, 0, false);
        }
      }
      if (s.selectedUid !== prev.selectedUid) towers.setSelected(s.selectedUid ?? 0);
    });

    const onMove = (cx: number, cy: number): void => {
      const u = store.getState().placing;
      if (!u || !ground(cx, cy, moves > 0)) return;
      moves++;
      showGhost(u, hit.x, hit.z, store.getState().placeCheck(hit.x, hit.z) === null);
    };
    const place = (cx: number, cy: number, offset: boolean): void => {
      const u = store.getState().placing;
      if (!u) return;
      moves = 0;
      if (!ground(cx, cy, offset)) return;
      if (!store.getState().placeAt(hit.x, hit.z)) {
        showGhost(u, hit.x, hit.z, false);
        sound.play('hit');
      }
    };
    const onTap = (cx: number, cy: number): void => {
      sound.unlock();
      if (store.getState().placing) {
        place(cx, cy, false);
        return;
      }
      const objs = towers.getPickables();
      const h = mode === 'char' ? player.pick(cx, cy, objs) : cam.pick(cx, cy, objs);
      const uid = h ? towers.uidFromObject(h.object) : 0;
      store.getState().selectTower(uid > 0 ? uid : null);
    };
    const onDragEnd = (cx: number, cy: number): void => place(cx, cy, true);
    cam.onMove = onMove;
    cam.onTap = onTap;
    cam.onDragEnd = onDragEnd;
    player.onMove = onMove;
    player.onTap = onTap;
    player.onDragEnd = onDragEnd;
    applyMode(mode);

    let frames = 0;
    let fpsAcc = 0;
    const off = eng.onFrame((dt, t) => {
      if (mode === 'char') {
        player.update(dt);
        eng.setShadowFocus(player.position.x, player.position.y, player.position.z);
      } else {
        cam.update(dt);
        eng.setShadowFocus(def.cameraTarget.x, 0, def.cameraTarget.z);
      }
      sim.update(dt);
      enemies.sync(sim, t);
      towers.sync(sim, t, dt);
      vfx.handleEvents(sim);
      vfx.update(dt, sim);
      for (let i = 0; i < sim.eventCount; i++) {
        switch (sim.events[i].kind) {
          case EV.Shot:
            sound.play('shoot');
            break;
          case EV.Explosion:
            sound.play('explosion');
            break;
          case EV.Kill:
            sound.play('die');
            break;
          case EV.Leak:
            sound.play('hit');
            break;
          case EV.WaveStart:
            sound.play('wave');
            break;
          case EV.Cash:
            sound.play('coin');
            break;
          case EV.Place:
            sound.play('place');
            break;
          case EV.Upgrade:
            sound.play('upgrade');
            break;
          case EV.Sell:
            sound.play('sell');
            break;
          case EV.TowerStun:
            sound.play('stun');
            break;
          case EV.Heal:
            sound.play('heal');
            break;
          case EV.Victory:
            sound.play('win');
            break;
          case EV.GameOver:
            sound.play('lose');
            break;
          default:
            break;
        }
      }
      sim.clearEvents();
      map.update(dt, t);
      store.getState().sync(sim);

      frames++;
      fpsAcc += dt;
      if (fpsAcc >= 0.5) {
        const el = statsRef.current;
        if (el) el.textContent = `${Math.round(frames / fpsAcc)} FPS · ${eng.backend} · ${eng.getDrawCalls()} DC`;
        frames = 0;
        fpsAcc = 0;
      }
    });

    return () => {
      off();
      unsub();
      cam.onTap = null;
      cam.onMove = null;
      cam.onDragEnd = null;
      cam.placementMode = false;
      cam.enabled = true;
      player.onTap = null;
      player.onMove = null;
      player.onDragEnd = null;
      player.placementMode = false;
      player.setActive(false);
      player.colliders = [];
      player.heightAt = () => 0;
      towers.dispose();
      map.dispose();
      enemies.heightAt = () => 0;
      towersRef.current = null;
    };
  }, [ready, sim]);

  // ───────── выход из AFK World: телепорт перед порталом (зона отпустит режим сама) ─────────
  const exitAfk = (): void => {
    const g = gameRef.current;
    const z = afkZoneRef.current;
    if (g && z?.exit) g.player.teleport(z.exit.x, 0, z.exit.z, z.exit.heading);
  };

  // ───────── графика из Настроек -> живой движок ─────────
  const applyGraphics = (g: GraphicsLevel): void => {
    presetRef.current = g;
    const game = gameRef.current;
    if (!game) return;
    game.eng.setPreset(g);
    game.enemies.setShadows(PRESETS[g].shadows);
    game.player.rig.setShadows(PRESETS[g].shadows);
    towersRef.current?.setShadows(PRESETS[g].shadows);
    game.vfx.setParticleScale(game.eng.particleScale);
  };

  return (
    <>
      <div className="stage" ref={hostRef}>
        <canvas ref={canvasRef} />
      </div>

      {sim ? (
        <>
          <BattleHud />
          <TouchControls
            hidden={camMode !== 'char' || matchPaused || matchOver}
            onMove={(x, y) => gameRef.current?.player.setJoystick(x, y)}
            onJump={() => gameRef.current?.player.jump()}
          />
          {showFps && (
            <div className="chip fps" ref={statsRef}>
              …
            </div>
          )}
        </>
      ) : (
        <>
          {zoneModal === null && (
            <LobbyHud canPlay={ready} onGraphicsChange={applyGraphics} onBusy={setHudBusy} />
          )}
          <TouchControls
            hidden={zoneModal !== null || hudBusy}
            onMove={(x, y) => gameRef.current?.player.setJoystick(x, y)}
            onJump={() => gameRef.current?.player.jump()}
          />
          {afk && zoneModal === null && <AfkHud onExit={exitAfk} />}
          {zoneModal?.kind === 'summon' && <SummonModal onClose={() => setZoneModal(null)} onOpenIndex={() => setZoneModal({ kind: 'index' })} />}
          {zoneModal?.kind === 'index' && <IndexModal onClose={() => setZoneModal({ kind: 'summon' })} />}
          {zoneModal?.kind === 'match' && (
            <MatchModal
              mapId={zoneModal.mapId}
              endlessOnly={zoneModal.endless}
              canPlay={ready}
              onClose={() => setZoneModal(null)}
            />
          )}
          {zoneModal?.kind === 'trading' && <TradingModal onClose={() => setZoneModal(null)} />}
        </>
      )}

      {error && <div className="chip err">Ошибка запуска: {error}</div>}
    </>
  );
}
