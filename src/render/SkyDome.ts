import * as THREE from 'three/webgpu';
import { Fn, float, mix, normalize, positionLocal, pow, smoothstep, uniform } from 'three/tsl';

/**
 * SkyDome — процедурное дневное небо.
 *  - Купол: вертикальный TSL-градиент + солнечный диск и ореол (MeshBasicNodeMaterial,
 *    в emissive-канал не пишет, поэтому блум небо не засвечивает).
 *  - Облака: один InstancedMesh из сплюснутых сфер, плавно дрейфуют по кругу.
 *  - IBL: лёгкая карта окружения (PMREM) запекается один раз из самого купола.
 *
 * Zero-GC: во frame-методе update() никаких аллокаций, только предвыделенные temp-объекты.
 */

export type SkyPreset = 'day' | 'dusk' | 'neon';

interface SkyColors {
  zenith: number;
  mid: number;
  horizon: number;
  sun: number;
  sunGlow: number;
  cloud: number;
}

const SKY_PRESETS: Record<SkyPreset, SkyColors> = {
  day: { zenith: 0x106ce0, mid: 0x45aaff, horizon: 0x9ed8ff, sun: 0xfffce8, sunGlow: 0xffe49e, cloud: 0xffffff },
  dusk: { zenith: 0x2a2a78, mid: 0xc4607a, horizon: 0xffb27a, sun: 0xfff0c0, sunGlow: 0xff9a5a, cloud: 0xffd6c0 },
  neon: { zenith: 0x070320, mid: 0x1a0b4d, horizon: 0x5b2bb0, sun: 0xb9a8ff, sunGlow: 0x7a4dff, cloud: 0x6a4fd0 },
};

const CLOUD_COUNT = 26;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

interface CloudData {
  angle: number;
  radius: number;
  height: number;
  sx: number;
  sy: number;
  sz: number;
  speed: number;
  rot: number;
}

export class SkyDome {
  readonly root = new THREE.Group();

  private readonly dome: THREE.Mesh;
  private readonly clouds: THREE.InstancedMesh;
  private readonly cloudData: CloudData[] = [];
  private readonly cloudMat: THREE.MeshBasicNodeMaterial;
  private readonly domeMat: THREE.MeshBasicNodeMaterial;

  private readonly uZenith = uniform(new THREE.Color(SKY_PRESETS.day.zenith));
  private readonly uMid = uniform(new THREE.Color(SKY_PRESETS.day.mid));
  private readonly uHorizon = uniform(new THREE.Color(SKY_PRESETS.day.horizon));
  private readonly uSun = uniform(new THREE.Color(SKY_PRESETS.day.sun));
  private readonly uSunGlow = uniform(new THREE.Color(SKY_PRESETS.day.sunGlow));
  /** Направление на солнце (нормализовано). */
  readonly sunDir = new THREE.Vector3(0.45, 0.62, 0.32).normalize();
  private readonly uSunDir = uniform(this.sunDir.clone());

  private envTarget: THREE.RenderTarget | null = null;
  private time = 0;
  private cloudCover = 1;

  constructor(radius = 300) {
    // ───── купол ─────
    const zenith = this.uZenith;
    const mid = this.uMid;
    const horizon = this.uHorizon;
    const sunC = this.uSun;
    const glowC = this.uSunGlow;
    const sunDir = this.uSunDir;

    const skyColor = Fn(() => {
      const dir = normalize(positionLocal);
      const h = dir.y.max(0.0);
      // вертикальный градиент: горизонт -> середина -> зенит
      const t1 = smoothstep(float(0.0), float(0.35), h);
      const t2 = smoothstep(float(0.25), float(0.95), h);
      const base = mix(mix(horizon, mid, t1), zenith, t2);
      // солнце: резкий диск + мягкий ореол
      const sd = dir.dot(sunDir).max(0.0);
      const disc = smoothstep(float(0.9988), float(0.9996), sd);
      const halo = pow(sd, float(60.0)).mul(0.55).add(pow(sd, float(8.0)).mul(0.18));
      const withHalo = base.add(glowC.mul(halo));
      return mix(withHalo, sunC, disc);
    });

    this.domeMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
    this.domeMat.colorNode = skyColor();
    const domeGeo = new THREE.SphereGeometry(radius, 32, 20);
    this.dome = new THREE.Mesh(domeGeo, this.domeMat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    this.root.add(this.dome);

    // ───── облака ─────
    this.cloudMat = new THREE.MeshBasicNodeMaterial({
      color: SKY_PRESETS.day.cloud,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const puff = new THREE.SphereGeometry(1, 10, 7);
    this.clouds = new THREE.InstancedMesh(puff, this.cloudMat, CLOUD_COUNT * 4);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -9;
    this.clouds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this.clouds);

    for (let i = 0; i < CLOUD_COUNT; i++) {
      this.cloudData.push({
        angle: hash(i + 1) * Math.PI * 2,
        radius: radius * (0.45 + hash(i + 17) * 0.4),
        height: radius * (0.14 + hash(i + 33) * 0.2),
        sx: 14 + hash(i + 5) * 16,
        sy: 4 + hash(i + 9) * 3,
        sz: 9 + hash(i + 13) * 7,
        speed: 0.004 + hash(i + 21) * 0.006,
        rot: hash(i + 77) * Math.PI,
      });
    }
    this.updateClouds(0);
  }

  /** Меняет палитру неба и облаков под пресет освещения. */
  setPreset(preset: SkyPreset): void {
    const c = SKY_PRESETS[preset];
    (this.uZenith.value as THREE.Color).set(c.zenith);
    (this.uMid.value as THREE.Color).set(c.mid);
    (this.uHorizon.value as THREE.Color).set(c.horizon);
    (this.uSun.value as THREE.Color).set(c.sun);
    (this.uSunGlow.value as THREE.Color).set(c.sunGlow);
    this.cloudMat.color.set(c.cloud);
    this.cloudCover = preset === 'neon' ? 0.6 : 1;
    this.cloudMat.opacity = preset === 'neon' ? 0.5 : preset === 'day' ? 1 : 0.92;
  }

  /** Задать направление солнца (синхронно с DirectionalLight). */
  setSunDirection(x: number, y: number, z: number): void {
    this.sunDir.set(x, y, z).normalize();
    (this.uSunDir.value as THREE.Vector3).copy(this.sunDir);
  }

  /** Купол и облака следуют за камерой, чтобы горизонт был бесконечным. */
  follow(camera: THREE.Camera): void {
    this.root.position.x = camera.position.x;
    this.root.position.z = camera.position.z;
    this.root.position.y = 0;
  }

  update(dt: number): void {
    this.time += dt;
    this.updateClouds(this.time);
  }

  private updateClouds(t: number): void {
    const n = this.cloudData.length;
    let idx = 0;
    for (let i = 0; i < n; i++) {
      const c = this.cloudData[i];
      const a = c.angle + t * c.speed;
      const cx = Math.cos(a) * c.radius;
      const cz = Math.sin(a) * c.radius;
      // каждое облако — 4 «шапки» разного размера
      for (let k = 0; k < 4; k++) {
        const ox = (k - 1.5) * c.sx * 0.45;
        const oy = (k === 1 || k === 2 ? 0.35 : 0) * c.sy;
        const sc = k === 1 || k === 2 ? 1 : 0.7;
        _e.set(0, c.rot + a, 0);
        _q.setFromEuler(_e);
        _p.set(cx, c.height + oy, cz);
        // сдвиг вдоль локальной оси X облака (повёрнутой на c.rot + a)
        const ca = Math.cos(c.rot + a);
        const sa = Math.sin(c.rot + a);
        _p.x += ox * ca;
        _p.z += -ox * sa;
        _s.set(c.sx * 0.5 * sc * this.cloudCover, c.sy * sc * this.cloudCover, c.sz * 0.5 * sc * this.cloudCover);
        _m.compose(_p, _q, _s);
        this.clouds.setMatrixAt(idx++, _m);
      }
    }
    this.clouds.instanceMatrix.needsUpdate = true;
  }

  /**
   * Запекает IBL-карту окружения (PMREM) из купола. Вызывается ОДИН раз при старте
   * (и при смене пресета неба). Возвращает текстуру для scene.environment.
   */
  async bakeEnvironment(renderer: THREE.WebGPURenderer): Promise<THREE.Texture> {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    // отдельная копия купола в корне envScene (без облаков — они мелкие для IBL)
    const domeCopy = new THREE.Mesh(this.dome.geometry, this.domeMat);
    domeCopy.frustumCulled = false;
    envScene.add(domeCopy);
    const old = this.envTarget;
    const target = await pmrem.fromSceneAsync(envScene, 0, 0.1, 1000);
    this.envTarget = target;
    old?.dispose();
    pmrem.dispose();
    return target.texture;
  }

  dispose(): void {
    this.envTarget?.dispose();
    this.envTarget = null;
    this.dome.geometry.dispose();
    this.domeMat.dispose();
    this.clouds.geometry.dispose();
    this.cloudMat.dispose();
    this.clouds.dispose();
    this.root.removeFromParent();
  }
}
