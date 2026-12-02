import * as THREE from 'three/webgpu';
import { pass, mrt, output, emissive } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

export type GraphicsPreset = 'high' | 'medium' | 'low';
export type FrameCallback = (dt: number, elapsed: number) => void;

interface PresetConfig {
  dprCap: number;
  shadows: boolean;
  usePipeline: boolean;
  /** Множитель количества частиц для VfxPool. */
  particles: number;
}

export const PRESETS: Record<GraphicsPreset, PresetConfig> = {
  high: { dprCap: 2, shadows: true, usePipeline: true, particles: 1 },
  medium: { dprCap: 1.5, shadows: false, usePipeline: true, particles: 0.6 },
  low: { dprCap: 1, shadows: false, usePipeline: false, particles: 0.3 },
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

  backend: 'WebGPU' | 'WebGL2' = 'WebGL2';
  preset: GraphicsPreset = 'high';
  particleScale = 1;
  /** false — кадр не рисуется (лобби без сцены): экономит батарею. Колбэки кадра продолжают работать. */
  rendering = true;

  private pipeline: THREE.RenderPipeline | null = null;
  private callbacks: FrameCallback[] = [];
  private resizeObserver: ResizeObserver;
  private elapsed = 0;
  private disposed = false;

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

    this.sun.position.set(18, 30, 12);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = -30;
    sc.right = 30;
    sc.top = 30;
    sc.bottom = -30;
    sc.near = 1;
    sc.far = 90;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun);

    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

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
    engine.resize();
    engine.start();
    return engine;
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
    const bloomNode = bloom(glowTex, 1.15, 0.55, 0.0);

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
    // В портретной ориентации расширяем FOV, чтобы карта помещалась по ширине.
    this.camera.fov = aspect < 1 ? 64 : 50;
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
      if (this.pipeline) this.pipeline.render();
      else this.renderer.render(this.scene, this.camera);
    });
  }

  getDrawCalls(): number {
    const info = this.renderer.info.render as unknown as RenderInfoLike;
    return info.drawCalls ?? info.calls ?? 0;
  }

  getTriangles(): number {
    const info = this.renderer.info.render as unknown as RenderInfoLike;
    return info.triangles ?? 0;
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.destroyPipeline();
    this.callbacks.length = 0;
    this.renderer.dispose();
  }

  get domElement(): HTMLCanvasElement {
    return this.canvas;
  }
}
