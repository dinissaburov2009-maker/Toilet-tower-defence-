import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three/webgpu';
import { Engine, type GraphicsPreset } from './render/Engine';
import { TouchCamera } from './render/TouchCamera';
import { sound } from './audio/SoundEngine';
import { isErudaWanted, setEruda } from './debug';

/**
 * ЭТАП 1 — демо-сцена, доказывающая работу каркаса:
 * WebGPU/WebGL2, Selective Bloom, 3 пресета, тач-камера, звук, eruda.
 * В Этапе 4 этот файл заменится роутером Lobby <-> Battle.
 */
export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statsRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [preset, setPreset] = useState<GraphicsPreset>('high');
  const [eruda, setErudaState] = useState<boolean>(isErudaWanted());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    let cancelled = false;
    let engine: Engine | null = null;
    let cam: TouchCamera | null = null;

    (async () => {
      try {
        engine = await Engine.create(canvas, host, 'high');
        if (cancelled) {
          engine.dispose();
          return;
        }
        engineRef.current = engine;
        const eng = engine;

        // Земля
        const ground = new THREE.Mesh(
          new THREE.PlaneGeometry(60, 60),
          new THREE.MeshStandardNodeMaterial({ color: 0x1b1438, roughness: 0.9, metalness: 0.1 }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.receiveShadow = true;
        eng.scene.add(ground);

        // Светящиеся кубы (emissive -> Selective Bloom)
        const glowColors = [0x00f0ff, 0xff3df0, 0x7dff3d];
        const cubes: THREE.Mesh[] = [];
        for (let i = 0; i < glowColors.length; i++) {
          const m = new THREE.Mesh(
            new THREE.BoxGeometry(2, 2, 2),
            new THREE.MeshStandardNodeMaterial({
              color: 0x222233,
              roughness: 0.4,
              metalness: 0.6,
              emissive: glowColors[i],
              emissiveIntensity: 3,
            }),
          );
          m.position.set((i - 1) * 6, 1.2, 0);
          m.castShadow = true;
          eng.scene.add(m);
          cubes.push(m);
        }

        cam = new TouchCamera(eng.camera, canvas);
        cam.setView(0, 0, 26);
        const hit = new THREE.Vector3();
        cam.onTap = (x, y) => {
          sound.unlock();
          if (cam && cam.raycastGround(x, y, hit)) {
            cubes[0].position.set(hit.x, 1.2, hit.z);
            sound.play('place');
          }
        };

        // Нативный HUD-монитор: обновляется 2 раза в секунду без React-рендера.
        let frames = 0;
        let acc = 0;
        eng.onFrame((dt, t) => {
          cam?.update(dt);
          for (let i = 0; i < cubes.length; i++) {
            cubes[i].rotation.y = t * (0.6 + i * 0.3);
          }
          frames++;
          acc += dt;
          if (acc >= 0.5) {
            const el = statsRef.current;
            if (el) {
              el.textContent = `${Math.round(frames / acc)} FPS · ${eng.backend} · ${eng.getDrawCalls()} DC`;
            }
            frames = 0;
            acc = 0;
          }
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
      cam?.dispose();
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  const choosePreset = (p: GraphicsPreset) => {
    sound.unlock();
    sound.play('ui');
    setPreset(p);
    engineRef.current?.setPreset(p);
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
        <div className="chip">Этап 1 · тапни по земле</div>
      </div>
      {error && (
        <div className="chip" style={{ position: 'fixed', top: '30%', left: 16, right: 16, whiteSpace: 'pre-wrap' }}>
          Ошибка запуска: {error}
        </div>
      )}
      <div className="bar">
        {(['low', 'medium', 'high'] as GraphicsPreset[]).map((p) => (
          <button key={p} className={`btn ${preset === p ? 'on' : ''}`} onClick={() => choosePreset(p)}>
            {p.toUpperCase()}
          </button>
        ))}
        <button
          className="btn"
          onClick={() => {
            sound.unlock();
            sound.play('explosion');
          }}
        >
          🔊 Звук
        </button>
        <button className={`btn ${eruda ? 'on' : ''}`} onClick={toggleEruda}>
          Eruda
        </button>
      </div>
    </>
  );
}
