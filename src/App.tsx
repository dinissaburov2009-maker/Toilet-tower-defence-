import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three/webgpu';
import { Engine, PRESETS, type GraphicsPreset } from './render/Engine';
import { TouchCamera } from './render/TouchCamera';
import { EnemyRenderer } from './render/EnemyRenderer';
import { VfxPool } from './render/VfxPool';
import { TowerRenderer } from './render/TowerRenderer';
import { buildMap } from './render/MapBuilder';
import { Simulation } from './core/Simulation';
import { UNITS } from './core/data/units';
import { MAPS, MAP_IDS } from './core/data/maps';
import { EV } from './core/entities';
import type { MapId, UnitId } from './core/types';
import { sound } from './audio/SoundEngine';
import { isErudaWanted, setEruda } from './debug';

/**
 * ЭТАП 3 — превью: реальная симуляция + ModelFactory + MapBuilder + TowerRenderer.
 * Минимальный интерфейс для проверки на устройстве. В Этапе 4 этот файл
 * заменится роутером Lobby <-> Battle (store/ + ui/).
 */

interface Game {
  eng: Engine;
  cam: TouchCamera;
  enemies: EnemyRenderer;
  vfx: VfxPool;
}

interface Sel {
  uid: number;
  name: string;
  level: number;
  upCost: number;
  sell: number;
}

const UNIT_IDS = Object.keys(UNITS) as UnitId[];
const PRESET_ORDER: GraphicsPreset[] = ['low', 'medium', 'high'];

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statsRef = useRef<HTMLDivElement>(null);
  const hudRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const simRef = useRef<Simulation | null>(null);
  const towersRef = useRef<TowerRenderer | null>(null);
  const placeRef = useRef<UnitId | null>(null);
  const presetRef = useRef<GraphicsPreset>('high');

  const [ready, setReady] = useState(false);
  const [mapId, setMapId] = useState<MapId>('neon_city');
  const [matchKey, setMatchKey] = useState(0);
  const [preset, setPreset] = useState<GraphicsPreset>('high');
  const [placeUnit, setPlaceUnit] = useState<UnitId | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [speed, setSpeed] = useState<1 | 2 | 3>(1);
  const [eruda, setErudaState] = useState<boolean>(isErudaWanted());
  const [error, setError] = useState<string | null>(null);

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

  const stopPlacing = useCallback(() => {
    placeRef.current = null;
    setPlaceUnit(null);
    const g = gameRef.current;
    if (g) g.cam.placementMode = false;
    towersRef.current?.setGhost(null, 0, 0, false);
  }, []);

  const select = useCallback((uid: number) => {
    const sim = simRef.current;
    towersRef.current?.setSelected(uid);
    const t = sim && uid ? sim.findTower(uid) : null;
    if (!sim || !t) {
      setSel(null);
      return;
    }
    setSel({ uid: t.uid, name: t.unit.name, level: t.level, upCost: sim.nextUpgradeCost(t), sell: sim.sellValue(t) });
  }, []);

  // ───────── матч: карта + симуляция ─────────
  useEffect(() => {
    const g = gameRef.current;
    if (!ready || !g) return;
    const { eng, cam, enemies, vfx } = g;
    const def = MAPS[mapId];
    const sim = new Simulation(mapId, 'easy');
    const map = buildMap(mapId);
    const towers = new TowerRenderer(eng.scene);
    towers.setShadows(PRESETS[presetRef.current].shadows);
    eng.scene.add(map.root);
    eng.scene.background = new THREE.Color(map.background);
    enemies.heightAt = map.heightAt;
    simRef.current = sim;
    towersRef.current = towers;
    cam.setView(def.cameraTarget.x, def.cameraTarget.z, def.cameraDistance);
    cam.placementMode = false;
    placeRef.current = null;
    setPlaceUnit(null);
    setSel(null);
    setSpeed(1);

    const hit = new THREE.Vector3();
    let moves = 0;
    const ground = (cx: number, cy: number, offset: boolean): boolean => cam.raycastGround(cx, cy - (offset ? 70 : 0), hit);

    cam.onMove = (cx, cy) => {
      const u = placeRef.current;
      if (!u || !ground(cx, cy, moves > 0)) return;
      moves++;
      towers.setGhost(u, hit.x, hit.z, sim.placeError(u, hit.x, hit.z) === null);
    };
    const place = (cx: number, cy: number, offset: boolean): void => {
      const u = placeRef.current;
      if (!u) return;
      moves = 0;
      if (!ground(cx, cy, offset)) return;
      if (sim.placeError(u, hit.x, hit.z) === null) {
        sim.placeTower(u, hit.x, hit.z);
        stopPlacing();
      } else {
        towers.setGhost(u, hit.x, hit.z, false);
        sound.play('hit');
      }
    };
    cam.onTap = (cx, cy) => {
      sound.unlock();
      if (placeRef.current) {
        place(cx, cy, false);
        return;
      }
      const h = cam.pick(cx, cy, towers.getPickables());
      select(h ? towers.uidFromObject(h.object) : 0);
    };
    cam.onDragEnd = (cx, cy) => place(cx, cy, true);

    let hudAcc = 0;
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

      frames++;
      fpsAcc += dt;
      hudAcc += dt;
      if (hudAcc >= 0.3) {
        const fps = statsRef.current;
        if (fps) fps.textContent = `${Math.round(frames / fpsAcc)} FPS · ${eng.backend} · ${eng.getDrawCalls()} DC`;
        frames = 0;
        fpsAcc = 0;
        hudAcc = 0;
        const hud = hudRef.current;
        if (hud) {
          const total = sim.totalWaves > 0 ? String(sim.totalWaves) : '∞';
          const state = sim.status === 'won' ? ' · ПОБЕДА' : sim.status === 'playing' ? '' : ' · ПОРАЖЕНИЕ';
          hud.textContent = `${def.name} · Волна ${sim.wave}/${total} · 💰${Math.floor(sim.cash)} · ❤${Math.max(0, Math.ceil(sim.baseHp))}${state}`;
        }
      }
    });

    return () => {
      off();
      cam.onTap = null;
      cam.onMove = null;
      cam.onDragEnd = null;
      cam.placementMode = false;
      towers.dispose();
      map.dispose();
      enemies.heightAt = () => 0;
      simRef.current = null;
      towersRef.current = null;
    };
  }, [ready, mapId, matchKey, select, stopPlacing]);

  // ───────── кнопки ─────────
  const chooseUnit = (id: UnitId) => {
    sound.unlock();
    sound.play('ui');
    const g = gameRef.current;
    if (!g) return;
    select(0);
    if (placeRef.current === id) {
      stopPlacing();
      return;
    }
    placeRef.current = id;
    setPlaceUnit(id);
    g.cam.placementMode = true;
  };

  const nextWave = () => {
    sound.unlock();
    simRef.current?.startNextWave();
  };

  const cycleSpeed = () => {
    sound.unlock();
    const n = (speed % 3 + 1) as 1 | 2 | 3;
    setSpeed(n);
    simRef.current?.setSpeed(n);
  };

  const cheat = () => {
    sound.unlock();
    simRef.current?.addCash(5000);
    sound.play('coin');
  };

  const upgrade = () => {
    const sim = simRef.current;
    if (!sim || !sel) return;
    if (!sim.upgradeTower(sel.uid)) sound.play('hit');
    select(sel.uid);
  };

  const sell = () => {
    const sim = simRef.current;
    if (!sim || !sel) return;
    sim.sellTower(sel.uid);
    select(0);
  };

  const switchMap = () => {
    sound.unlock();
    sound.play('ui');
    const i = MAP_IDS.indexOf(mapId);
    setMapId(MAP_IDS[(i + 1) % MAP_IDS.length]);
  };

  const cyclePreset = () => {
    sound.unlock();
    sound.play('ui');
    const next = PRESET_ORDER[(PRESET_ORDER.indexOf(preset) + 1) % PRESET_ORDER.length];
    presetRef.current = next;
    setPreset(next);
    const g = gameRef.current;
    if (!g) return;
    g.eng.setPreset(next);
    g.enemies.setShadows(PRESETS[next].shadows);
    towersRef.current?.setShadows(PRESETS[next].shadows);
    g.vfx.setParticleScale(g.eng.particleScale);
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
      <div className="hud-top">
        <div className="chip" ref={statsRef}>
          init…
        </div>
        <div className="chip" ref={hudRef}>
          Этап 3 · превью
        </div>
      </div>
      {error && (
        <div className="chip" style={{ position: 'fixed', top: '30%', left: 16, right: 16, whiteSpace: 'pre-wrap' }}>
          Ошибка запуска: {error}
        </div>
      )}

      {sel && (
        <div className="panel">
          <b>
            {sel.name} · Lvl {sel.level}
          </b>
          <button className="btn" onClick={upgrade} disabled={sel.upCost < 0}>
            {sel.upCost < 0 ? 'MAX' : `Улучшить 💰${sel.upCost}`}
          </button>
          <button className="btn" onClick={sell}>
            Продать 💰{sel.sell}
          </button>
          <button className="btn" onClick={() => select(0)}>
            ✕
          </button>
        </div>
      )}

      <div className="dock">
        <div className="units">
          {UNIT_IDS.map((id) => (
            <button key={id} className={`btn unit ${placeUnit === id ? 'on' : ''}`} onClick={() => chooseUnit(id)}>
              {UNITS[id].name}
              <small>💰{UNITS[id].placeCost}</small>
            </button>
          ))}
        </div>
        <div className="bar">
          <button className="btn" onClick={nextWave}>
            ▶ Волна
          </button>
          <button className="btn" onClick={cycleSpeed}>
            x{speed}
          </button>
          <button className="btn" onClick={cheat}>
            +5000
          </button>
          <button className="btn" onClick={switchMap}>
            Карта
          </button>
          <button className="btn" onClick={() => setMatchKey((k) => k + 1)}>
            ↻
          </button>
          <button className="btn" onClick={cyclePreset}>
            {preset.toUpperCase()}
          </button>
          <button className={`btn ${eruda ? 'on' : ''}`} onClick={toggleEruda}>
            Eruda
          </button>
        </div>
      </div>
    </>
  );
}
