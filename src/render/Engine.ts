import * as THREE from 'three/webgpu';
import { pass, mrt, output, emissive } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { SkyDome, type SkyPreset } from './SkyDome';

export type GraphicsPreset = 'high' | 'medium' | 'low';
export type FrameCallback = (dt: number, elapsed: number) => void;
/** Пресеты освещения сцены: дневной (лобби, Reactor HQ), закатный (Neon City), неоновый ночной и индустриальный. */
export type LightingPreset = 'day' | 'sunset' | 'neon' | 'industrial';

interface LightingConfig {
  background: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  /** Смещение солнца относительно цели теней. */
  sunOffset: [number, number, number];
  exposure: number;
  envIntensity: number;
  sky: SkyPreset;
}

const LIGHTING: Record<LightingPreset, LightingConfig> = {
  day: {
    background: 0xcbeeff,
    hemiSky: 0xd6eeff,
    hemiGround: 0x7a7e6e,
    hemiIntensity: 1.25,
    sunColor: 0xfff1d6,
    sunIntensity: 2.3,
    sunOffset: [28, 46, 20],
    exposure: 1.0,
    envIntensity: 0.75,
    sky: 'day',
  },
  sunset: {
    background: 0xffb27a,
    hemiSky: 0xffd2b8,
    hemiGround: 0x4a3a6a,
    hemiIntensity: 1.3,
    sunColor: 0xffd0a0,
    sunIntensity: 2.8,
    sunOffset: [-24, 24, 18],
    exposure: 1.0,
    envIntensity: 0.6,
    sky: 'dusk',
  },
  neon: {
    background: 0x0b0620,
    hemiSky: 0x9bb8ff,
    hemiGround: 0x1a1030,
    hemiIntensity: 1.1,
    sunColor: 0xffffff,
    sunIntensity: 2.2,
    sunOffset: [18, 30, 12],
    exposure: 1.0,
    envIntensity: 0.3,
    sky: 'neon',
  },
  industrial: {
    background: 0x2a1a24,
    hemiSky: 0xffc89a,
    hemiGround: 0x2a1a10,
    hemiIntensity: 1.0,
    sunColor: 0xffd0a0,
    sunIntensity: 2.4,
    sunOffset: [-20, 26, 16],
    exposure: 1.0,
    envIntensity: 0.4,
    sky: 'dusk',
  },
};

// Временные векторы для привязки теней к текселю (Zero-GC).
const _ld = new THREE.Vector3();
const _lr = new THREE.Vector3();
const _lu = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

interface PresetConfig {
  dprCap: number;
  shadows: boolean;
  usePipeline: boolean;
  /** Множитель количества частиц для VfxPool. */
  particles: number;
}

export const PRESETS: Record<GraphicsPreset, PresetConfig> = {
  high: { dprCap: 1.5, shadows: true, usePipeline: true, particles: 1 },
  medium: { dprCap: 1.35, shadows: false, usePipeline: false, particles: 0.7 },
  low: { dprCap: 1, shadows: false, usePipeline: false, particles: 0.35 },
};

interface RenderInfoLike {
  drawCalls?: number;
  calls?: number;
  triangles?: number;
}

export class Engine {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
  readonly hemi = new THREE.HemisphereLight(0x9bb8ff, 0x1a1030, 1.1);
  readonly sun = new THREE.DirectionalLight(0xffffff, 2.2);
  readonly timer = new THREE.Timer();
  /** Процедурное небо (купол + облака). Следует за камерой. */
  readonly sky = new SkyDome();

  backend: 'WebGPU' | 'WebGL2' = 'WebGL2';
  preset: GraphicsPreset = 'high';
  particleScale = 1;
  /** false — кадр не рисуется (например, вкладка скрыта). В лобби и в бою всегда true. */
  rendering = true;
  lighting: LightingPreset = 'neon';

  private pipeline: THREE.RenderPipeline | null = null;
  private callbacks: FrameCallback[] = [];
  private resizeObserver: ResizeObserver;
  private elapsed = 0;
  /** Статистика ПОСЛЕДНЕГО отрисованного кадра (снимается сразу после render). */
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private disposed = false;
  private readonly sunOffset = new THREE.Vector3(18, 30, 12);

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly host: HTMLElement,
    forceWebGL: boolean,
  ) {
    this.renderer = new THREE.WebGPURenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      forceWebGL,
    });

    this.scene.background = new THREE.Color(0x0b0620);
    this.scene.add(this.hemi);

    this.sun.position.copy(this.sunOffset);
    this.scene.add(this.sun.target);
    this.scene.add(this.sky.root);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = -42;
    sc.right = 42;
    sc.top = 42;
    sc.bottom = -42;
    sc.near = 1;
    sc.far = 120;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun);

    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
  }

  /** Асинхронная фабрика: WebGPURenderer требует await init(). */
  static async create(
    canvas: HTMLCanvasElement,
    host: HTMLElement,
    preset: GraphicsPreset = 'high',
    forceWebGL = false,
  ): Promise<Engine> {
    const engine = new Engine(canvas, host, forceWebGL);
    await engine.renderer.init();
    const backendInfo = engine.renderer.backend as unknown as { isWebGPUBackend?: boolean };
    engine.backend = backendInfo.isWebGPUBackend ? 'WebGPU' : 'WebGL2';
    engine.setPreset(preset);
    engine.applyLighting('day');
    await engine.bakeEnvironment();
    engine.resize();
    engine.start();
    return engine;
  }

  /**
   * Применяет пресет освещения: цвета и силу света, смещение солнца, экспозицию,
   * палитру неба и силу IBL. Вызывать при смене экрана (лобби — 'day', матч — по карте).
   */
  applyLighting(preset: LightingPreset): void {
    const c = LIGHTING[preset];
    this.lighting = preset;
    this.hemi.color.set(c.hemiSky);
    this.hemi.groundColor.set(c.hemiGround);
    this.hemi.intensity = c.hemiIntensity;
    this.sun.color.set(c.sunColor);
    this.sun.intensity = c.sunIntensity;
    this.sunOffset.set(c.sunOffset[0], c.sunOffset[1], c.sunOffset[2]);
    this.renderer.toneMappingExposure = c.exposure;
    this.scene.environmentIntensity = c.envIntensity;
    this.sky.setPreset(c.sky);
    this.sky.setSunDirection(c.sunOffset[0], c.sunOffset[1], c.sunOffset[2]);
    if (!(this.scene.background instanceof THREE.Color)) this.scene.background = new THREE.Color(c.background);
    else this.scene.background.set(c.background);
    this.setShadowFocus(this.sun.target.position.x, this.sun.target.position.y, this.sun.target.position.z);
  }

  /** Показать/скрыть небо (в бою до Этапа 4 небо не нужно — фон задаёт карта). */
  setSkyVisible(on: boolean): void {
    this.sky.root.visible = on;
  }

  /**
   * Запекает лёгкую IBL-карту (PMREM) из процедурного неба ОДИН раз при старте —
   * металл, стекло и реакторы получают сочные отражения.
   */
  async bakeEnvironment(): Promise<void> {
    try {
      this.scene.environment = await this.sky.bakeEnvironment(this.renderer);
    } catch (e) {
      // IBL — улучшение, а не необходимость: без него сцена остаётся рабочей.
      console.warn('IBL bake failed', e);
    }
  }

  /**
   * Центрирует теневую камеру солнца на (x, y, z) с привязкой к текселю карты теней —
   * тени чёткие по всей площади и не мерцают при ходьбе. Zero-GC.
   */
  setShadowFocus(x: number, y: number, z: number): void {
    const sc = this.sun.shadow.camera;
    const texel = (sc.right - sc.left) / this.sun.shadow.mapSize.x;
    _ld.copy(this.sunOffset).normalize();
    _lr.crossVectors(_up, _ld).normalize();
    _lu.crossVectors(_ld, _lr);
    const a = x * _lr.x + y * _lr.y + z * _lr.z;
    const b = x * _lu.x + y * _lu.y + z * _lu.z;
    const da = Math.round(a / texel) * texel - a;
    const db = Math.round(b / texel) * texel - b;
    const tx = x + _lr.x * da + _lu.x * db;
    const ty = y + _lr.y * da + _lu.y * db;
    const tz = z + _lr.z * da + _lu.z * db;
    this.sun.target.position.set(tx, ty, tz);
    this.sun.target.updateMatrixWorld();
    this.sun.position.set(tx + this.sunOffset.x, ty + this.sunOffset.y, tz + this.sunOffset.z);
  }

  onFrame(cb: FrameCallback): () => void {
    this.callbacks.push(cb);
    return () => {
      const i = this.callbacks.indexOf(cb);
      if (i >= 0) this.callbacks.splice(i, 1);
    };
  }

  setPreset(preset: GraphicsPreset): void {
    this.preset = preset;
    const cfg = PRESETS[preset];
    this.particleScale = cfg.particles;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.dprCap));
    this.renderer.shadowMap.enabled = cfg.shadows;
    this.sun.castShadow = cfg.shadows;

    if (cfg.usePipeline) {
      if (!this.pipeline) this.buildPipeline();
    } else {
      this.destroyPipeline();
    }
    this.resize();
  }

  /**
   * Selective Bloom: свечение берётся ТОЛЬКО из emissive-канала MRT.
   * Для светящихся объектов используй MeshStandardNodeMaterial с
   * emissive / emissiveIntensity (MeshBasicNodeMaterial в emissive-канал не пишет).
   */
  private buildPipeline(): void {
    const scenePass = pass(this.scene, this.camera);
    scenePass.setMRT(mrt({ output, emissive }));
    const colorTex = scenePass.getTextureNode('output');
    const glowTex = scenePass.getTextureNode('emissive');
    const bloomNode = bloom(glowTex, 0.24, 0.20, 0.90);

    const p = new THREE.RenderPipeline(this.renderer);
    p.outputNode = colorTex.add(bloomNode);
    this.pipeline = p;
  }

  private destroyPipeline(): void {
    if (!this.pipeline) return;
    const maybe = this.pipeline as unknown as { dispose?: () => void };
    maybe.dispose?.();
    this.pipeline = null;
  }

  resize(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    // Как в Roblox: вертикальный FOV 70° (в портрете чуть шире 72°, чтобы карта помещалась по ширине).
    this.camera.fov = aspect < 1 ? 72 : 70;
    this.camera.updateProjectionMatrix();
  }

  private start(): void {
    this.renderer.setAnimationLoop((time: number) => {
      if (this.disposed) return;
      this.timer.update(time);
      const dt = Math.min(this.timer.getDelta(), 0.1);
      this.elapsed += dt;
      const cbs = this.callbacks;
      for (let i = 0; i < cbs.length; i++) cbs[i](dt, this.elapsed);
      if (!this.rendering) return;
      this.sky.update(dt);
      this.sky.follow(this.camera);
      // Пайплайн делает несколько проходов: авто-сброс info между ними обнулял бы счётчик.
      // Сбрасываем вручную раз в кадр и снимаем значения СРАЗУ после отрисовки.
      const info = this.renderer.info as unknown as { autoReset?: boolean; reset?: () => void };
      if (info.autoReset !== false) info.autoReset = false;
      info.reset?.();
      if (this.pipeline) this.pipeline.render();
      else this.renderer.render(this.scene, this.camera);
      const r = this.renderer.info.render as unknown as RenderInfoLike;
      this.lastDrawCalls = r.drawCalls ?? r.calls ?? 0;
      this.lastTriangles = r.triangles ?? 0;
    });
  }

  getDrawCalls(): number {
    return this.lastDrawCalls;
  }

  getTriangles(): number {
    return this.lastTriangles;
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.destroyPipeline();
    this.callbacks.length = 0;
    this.scene.environment = null;
    this.sky.dispose();
    this.renderer.dispose();
  }

  get domElement(): HTMLCanvasElement {
    return this.canvas;
  }
}
