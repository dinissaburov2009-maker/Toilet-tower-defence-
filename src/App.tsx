import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three/webgpu';
import { Engine, PRESETS, type GraphicsPreset } from './render/Engine';
import { TouchCamera } from './render/TouchCamera';
import { EnemyRenderer } from './render/EnemyRenderer';
import { VfxPool } from './render/VfxPool';
import { TowerRenderer } from './render/TowerRenderer';
import { buildMap } from './render/MapBuilder';
import { buildLobby } from './render/LobbyMapBuilder';
import { PlayerController } from './render/PlayerController';
import { EV } from './core/entities';
import { sound } from './audio/SoundEngine';
import { useMatchStore } from './store/matchStore';
import { useMetaStore, type GraphicsLevel } from './store/metaStore';
import { BattleHud } from './ui/BattleHud';
import { InstallCard } from './ui/InstallCard';
import { Lobby } from './ui/Lobby';
import { TouchControls } from './ui/TouchControls';

/**
 * Корень: один движок на всё время жизни приложения.
 * Экран выбирается по matchStore.sim: нет матча — 3D-лобби (игрок бегает по площади) + меню,
 * есть — сцена боя + BattleHud. Кадр рисуется всегда (engine.rendering = true).
 */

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
  /** Открыто ли 2D-меню лобби поверх 3D-площади. */
  const [menuOpen, setMenuOpen] = useState(false);

  const sim = useMatchStore((s) => s.sim);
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

    const off = eng.onFrame((dt, t) => {
      player.update(dt);
      eng.setShadowFocus(player.position.x, player.position.y, player.position.z);
      lobby.update(dt, t);
    });

    return () => {
      off();
      player.setActive(false);
      player.colliders = [];
      player.heightAt = () => 0;
      lobby.dispose();
      eng.setSkyVisible(false);
      cam.enabled = true;
    };
  }, [ready, sim]);

  // ───────── сцена матча: карта, башни, кадр ─────────
  useEffect(() => {
    const g = gameRef.current;
    if (!ready || !g || !sim) return;
    const { eng, cam, enemies, vfx } = g;
    const store = useMatchStore;
    const def = sim.map;
    const map = buildMap(def.id);
    const towers = new TowerRenderer(eng.scene);
    towers.setShadows(PRESETS[presetRef.current].shadows);
    eng.rendering = true;
    eng.applyLighting('neon');
    eng.setSkyVisible(false);
    eng.setShadowFocus(0, 0, 0);
    eng.scene.add(map.root);
    eng.scene.background = new THREE.Color(map.background);
    enemies.heightAt = map.heightAt;
    towersRef.current = towers;
    cam.setView(def.cameraTarget.x, def.cameraTarget.z, def.cameraDistance);
    cam.placementMode = false;

    const hit = new THREE.Vector3();
    let moves = 0;
    const ground = (cx: number, cy: number, offset: boolean): boolean => cam.raycastGround(cx, cy - (offset ? 70 : 0), hit);

    // Состояние HUD -> 3D: режим установки, призрак, радиус выбранной башни.
    const unsub = store.subscribe((s, prev) => {
      if (s.placing !== prev.placing) {
        cam.placementMode = s.placing !== null;
        moves = 0;
        if (s.placing === null) towers.setGhost(null, 0, 0, false);
      }
      if (s.selectedUid !== prev.selectedUid) towers.setSelected(s.selectedUid ?? 0);
    });

    cam.onMove = (cx, cy) => {
      const u = store.getState().placing;
      if (!u || !ground(cx, cy, moves > 0)) return;
      moves++;
      towers.setGhost(u, hit.x, hit.z, store.getState().placeCheck(hit.x, hit.z) === null);
    };
    const place = (cx: number, cy: number, offset: boolean): void => {
      const u = store.getState().placing;
      if (!u) return;
      moves = 0;
      if (!ground(cx, cy, offset)) return;
      if (!store.getState().placeAt(hit.x, hit.z)) {
        towers.setGhost(u, hit.x, hit.z, false);
        sound.play('hit');
      }
    };
    cam.onTap = (cx, cy) => {
      sound.unlock();
      if (store.getState().placing) {
        place(cx, cy, false);
        return;
      }
      const h = cam.pick(cx, cy, towers.getPickables());
      const uid = h ? towers.uidFromObject(h.object) : 0;
      store.getState().selectTower(uid > 0 ? uid : null);
    };
    cam.onDragEnd = (cx, cy) => place(cx, cy, true);

    let frames = 0;
    let fpsAcc = 0;
    const off = eng.onFrame((dt, t) => {
      cam.update(dt);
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
      towers.dispose();
      map.dispose();
      enemies.heightAt = () => 0;
      towersRef.current = null;
    };
  }, [ready, sim]);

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
          {showFps && (
            <div className="chip fps" ref={statsRef}>
              …
            </div>
          )}
        </>
      ) : menuOpen ? (
        <Lobby onGraphicsChange={applyGraphics} canPlay={ready} extra={<InstallCard />} onClose={() => setMenuOpen(false)} />
      ) : (
        <>
          <button type="button" className="lb-menu-btn" onClick={() => setMenuOpen(true)}>
            ☰ Меню
          </button>
          <TouchControls
            onMove={(x, y) => gameRef.current?.player.setJoystick(x, y)}
            onJump={() => gameRef.current?.player.jump()}
          />
        </>
      )}

      {error && <div className="chip err">Ошибка запуска: {error}</div>}
    </>
  );
}
