import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three/webgpu';
import { Engine, PRESETS, type GraphicsPreset } from './render/Engine';
import { TouchCamera } from './render/TouchCamera';
import { EnemyRenderer } from './render/EnemyRenderer';
import { VfxPool } from './render/VfxPool';
import { TowerRenderer } from './render/TowerRenderer';
import { buildMap } from './render/MapBuilder';
import { MAP_IDS } from './core/data/maps';
import { EV } from './core/entities';
import type { Difficulty, MapId } from './core/types';
import { sound } from './audio/SoundEngine';
import { isErudaWanted, setEruda } from './debug';
import { useMatchStore } from './store/matchStore';
import { useMetaStore } from './store/metaStore';
import { BattleHud } from './ui/BattleHud';

/**
 * ЭТАП 4.2 — временный корень: сцена + боевой HUD из store/ и ui/.
 * Отладочное меню слева (карта, сложность, графика, eruda, +5000) заменится
 * Лобби/Настройками в Этапах 4.3–4.4 вместе с роутером Lobby <-> Battle.
 */

interface Game {
  eng: Engine;
  cam: TouchCamera;
  enemies: EnemyRenderer;
  vfx: VfxPool;
}

const PRESET_ORDER: GraphicsPreset[] = ['low', 'medium', 'high'];
const DIFF_ORDER: Difficulty[] = ['easy', 'normal', 'nightmare', 'endless'];

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statsRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const towersRef = useRef<TowerRenderer | null>(null);
  const presetRef = useRef<GraphicsPreset>(useMetaStore.getState().graphics);

  const [ready, setReady] = useState(false);
  const [pickMap, setPickMap] = useState<MapId>('neon_city');
  const [pickDiff, setPickDiff] = useState<Difficulty>('easy');
  const [preset, setPreset] = useState<GraphicsPreset>(presetRef.current);
  const [eruda, setErudaState] = useState<boolean>(isErudaWanted());
  const [error, setError] = useState<string | null>(null);

  const sim = useMatchStore((s) => s.sim);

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
        gameRef.current = { eng: engine, cam, enemies, vfx };
        setReady(true);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
      setReady(false);
      gameRef.current = null;
      vfx?.dispose();
      enemies?.dispose();
      cam?.dispose();
      engine?.dispose();
    };
  }, []);

  // ───────── пока нет матча (старт или «Выйти») — запускаем выбранный ─────────
  useEffect(() => {
    if (!ready || sim) return;
    const store = useMatchStore.getState();
    if (store.sim) return;
    if (!store.startMatch(pickMap, pickDiff)) store.startMatch('neon_city', pickDiff);
  }, [ready, sim, pickMap, pickDiff]);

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

  // ───────── отладочное меню ─────────
  const begin = (m: MapId, d: Difficulty): void => {
    const store = useMatchStore.getState();
    if (!store.startMatch(m, d)) store.startMatch('neon_city', d);
  };

  const cycleMap = () => {
    sound.unlock();
    sound.play('ui');
    const meta = useMetaStore.getState();
    const open = MAP_IDS.filter((id) => meta.isMapUnlocked(id));
    const next = open[(open.indexOf(pickMap) + 1) % open.length];
    setPickMap(next);
    begin(next, pickDiff);
  };

  const cycleDiff = () => {
    sound.unlock();
    sound.play('ui');
    const next = DIFF_ORDER[(DIFF_ORDER.indexOf(pickDiff) + 1) % DIFF_ORDER.length];
    setPickDiff(next);
    begin(pickMap, next);
  };

  const cyclePreset = () => {
    sound.unlock();
    sound.play('ui');
    const next = PRESET_ORDER[(PRESET_ORDER.indexOf(preset) + 1) % PRESET_ORDER.length];
    presetRef.current = next;
    setPreset(next);
    useMetaStore.getState().setGraphics(next);
    const g = gameRef.current;
    if (!g) return;
    g.eng.setPreset(next);
    g.enemies.setShadows(PRESETS[next].shadows);
    towersRef.current?.setShadows(PRESETS[next].shadows);
    g.vfx.setParticleScale(g.eng.particleScale);
  };

  const cheat = () => {
    sound.unlock();
    useMatchStore.getState().sim?.addCash(5000);
    sound.play('coin');
  };

  const toggleEruda = () => {
    sound.unlock();
    const next = !eruda;
    setErudaState(next);
    void setEruda(next);
  };

  return (
    <>
      <div className="stage" ref={hostRef}>
        <canvas ref={canvasRef} />
      </div>

      <BattleHud />

      <div className="dbg">
        <div className="chip" ref={statsRef}>
          init…
        </div>
        <button className="btn" onClick={cycleMap}>
          Карта
        </button>
        <button className="btn" onClick={cycleDiff}>
          {pickDiff}
        </button>
        <button className="btn" onClick={cyclePreset}>
          Графика: {preset}
        </button>
        <button className="btn" onClick={cheat}>
          +5000
        </button>
        <button className={`btn ${eruda ? 'on' : ''}`} onClick={toggleEruda}>
          eruda
        </button>
      </div>

      {error && (
        <div className="chip" style={{ position: 'fixed', top: '30%', left: 16, right: 16, whiteSpace: 'pre-wrap' }}>
          Ошибка запуска: {error}
        </div>
      )}
    </>
  );
}
