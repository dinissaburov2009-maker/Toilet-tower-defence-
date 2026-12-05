import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { EnemyModel, EnemyModelPart } from './EnemyRenderer';

export const CAMERAMAN_GLB_CFG = {
  /** Разворот вокруг Y, чтобы пистолет и объектив смотрели строго в +Z (если смотрит назад — Math.PI, вправо/влево — ±Math.PI/2). */
  yawOffset: 0,
  /** Снять грязную текстуру/наклейки DDRCAMERA с мешей камеры, оставив чистый бело-серый корпус как в CTD. */
  cleanCameraTexture: true,
};

/**
 * Универсальный загрузчик внешних моделей: GLTF + Draco + Meshopt + KTX2.
 *
 * Как подключить свою модель: положи сжатый файл в `public/models/<id>.glb`,
 * где <id> — ID юнита или врага (например `titan_cameraman.glb`, `basic.glb`).
 * Если файла нет — вернётся null, и игра использует процедурную модель.
 *
 * Декодеры Draco/KTX2 грузятся с CDN (нужен интернет при первом запуске модели).
 */
const DRACO_PATH = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/';
const BASIS_PATH = 'https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/libs/basis/';

export class AssetLoader {
  private readonly gltf = new GLTFLoader();
  private readonly draco = new DRACOLoader();
  private readonly ktx2 = new KTX2Loader();
  private readonly cache = new Map<string, Promise<THREE.Group | null>>();
  private readonly ready = new Map<string, THREE.Group | null>();
  private rev = 0;
  private readonly baseUrl: string;

  constructor(baseUrl: string = `${import.meta.env.BASE_URL}models/`) {
    this.baseUrl = baseUrl;
    this.draco.setDecoderPath(DRACO_PATH);
    this.ktx2.setTranscoderPath(BASIS_PATH);
    this.gltf.setDRACOLoader(this.draco);
    this.gltf.setKTX2Loader(this.ktx2);
    this.gltf.setMeshoptDecoder(MeshoptDecoder);
  }

  /** Вызвать один раз после Engine.create(): KTX2 определяет поддерживаемые форматы GPU. */
  init(renderer: THREE.WebGPURenderer): void {
    this.ktx2.detectSupport(renderer as never);
  }

  getRev(): number {
    return this.rev;
  }

  getCached(id: string): THREE.Group | null {
    return this.ready.get(id) ?? null;
  }

  /** Загружает public/models/<id>.glb. null — если файла нет или он битый. */
  load(id: string): Promise<THREE.Group | null> {
    const hit = this.cache.get(id);
    if (hit) return hit;
    const p: Promise<THREE.Group | null> = this.gltf
      .loadAsync(`${this.baseUrl}${id}.glb`)
      .then((g: { scene: THREE.Group }) => {
        this.prepareModel(id, g.scene);
        this.ready.set(id, g.scene);
        this.rev++;
        return g.scene;
      })
      .catch(() => null);
    this.cache.set(id, p);
    return p;
  }

  /** Адаптация загруженной сцены под WebGPU и вид CTD (материалы, тени, чистка камеры). */
  private prepareModel(id: string, scene: THREE.Group): void {
    const converted = new Map<THREE.Material, THREE.MeshStandardNodeMaterial>();
    const meshes: THREE.Mesh[] = [];
    scene.traverse((o: THREE.Object3D) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const out = list.map((src: THREE.Material) => {
        let m = converted.get(src);
        if (!m) {
          m = AssetLoader.toNodeMaterial(src);
          converted.set(src, m);
        }
        return m;
      });
      mesh.material = Array.isArray(mesh.material) ? out : out[0];
      meshes.push(mesh);
    });

    if (id !== 'cameraman') return;

    console.info(
      '[GLB cameraman] meshes:',
      meshes.map((m: THREE.Mesh) => {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        return `${m.name || '(no name)'} -> [${mats.map((x: THREE.Material) => x.name || '(no name)').join(', ')}]`;
      }),
    );

    if (!CAMERAMAN_GLB_CFG.cleanCameraTexture) return;
    const single = meshes.length === 1 && !Array.isArray(meshes[0].material);
    if (single) return;

    for (const mesh of meshes) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const multi = mats.length > 1;
      for (const mat of mats) {
        const m = mat as THREE.MeshStandardNodeMaterial;
        const key = `${mesh.name} ${m.name}`.toLowerCase();
        if (/lens|glass|eye/.test(key)) {
          m.map = null;
          m.color.set(0x141824);
          m.roughness = 0.15;
          m.metalness = 0.35;
          m.needsUpdate = true;
        } else if (multi || /cam|cctv|head|lens|ddrcamera/.test(key)) {
          m.map = null;
          m.color.set(0xe6eaf0);
          m.roughness = 0.45;
          m.metalness = 0.1;
          m.needsUpdate = true;
        }
      }
    }
  }

  private static toNodeMaterial(src: THREE.Material): THREE.MeshStandardNodeMaterial {
    const s = src as THREE.MeshStandardMaterial;
    const m = new THREE.MeshStandardNodeMaterial();
    m.name = s.name;
    if (s.color) m.color.copy(s.color);
    if (s.map) {
      s.map.colorSpace = THREE.SRGBColorSpace;
      m.map = s.map;
    }
    m.normalMap = s.normalMap ?? null;
    m.roughnessMap = s.roughnessMap ?? null;
    m.metalnessMap = s.metalnessMap ?? null;
    m.transparent = s.transparent;
    m.opacity = s.opacity;
    m.alphaTest = s.alphaTest;
    m.side = s.side;
    m.roughness = Math.max(0.35, s.roughness ?? 0.6);
    m.metalness = Math.min(0.6, s.metalness ?? 0.1);
    return m;
  }

  /**
   * Синхронная независимая копия уже загруженной модели, отмасштабированная до
   * targetHeight и поставленная ногами на y=0 с центром в x=z=0. null — если модель не загружена.
   */
  instantiateSync(id: string, targetHeight: number): THREE.Group | null {
    const src = this.ready.get(id);
    if (!src) return null;
    const inner = cloneSkinned(src) as THREE.Object3D;
    if (id === 'cameraman' && CAMERAMAN_GLB_CFG.yawOffset !== 0) {
      inner.rotation.y = CAMERAMAN_GLB_CFG.yawOffset;
    }
    inner.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(inner);
    const size = box.getSize(new THREE.Vector3());
    const k = size.y > 0 ? targetHeight / size.y : 1;
    inner.scale.multiplyScalar(k);
    const wrap = new THREE.Group();
    wrap.add(inner);
    wrap.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(wrap);
    const c = b2.getCenter(new THREE.Vector3());
    inner.position.set(-c.x, -b2.min.y, -c.z);
    wrap.traverse((o: THREE.Object3D) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.userData.sharedGeo = true;
    });
    return wrap;
  }

  /** Загружает модель (если ещё нет) и возвращает её независимую копию. null — если модели нет. */
  async instantiate(id: string, targetHeight: number): Promise<THREE.Group | null> {
    await this.load(id);
    return this.instantiateSync(id, targetHeight);
  }

  /**
   * Превращает загруженную модель врага в части для EnemyRenderer.registerModel()
   * (каждый Mesh = один InstancedMesh). Скелетная анимация не поддерживается.
   */
  static toEnemyModel(root: THREE.Object3D): EnemyModel {
    root.updateMatrixWorld(true);
    const parts: EnemyModelPart[] = [];
    root.traverse((o: THREE.Object3D) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const geometry = mesh.geometry.clone();
      geometry.applyMatrix4(mesh.matrixWorld);
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      parts.push({ geometry, material: mat, tint: false });
    });
    return { parts };
  }

  /** Загрузить модель врага и сразу подключить к рендереру. true — если файл найден. */
  async applyEnemyModel(
    id: string,
    targetHeight: number,
    register: (model: EnemyModel) => void,
  ): Promise<boolean> {
    const g = await this.instantiate(id, targetHeight);
    if (!g) return false;
    register(AssetLoader.toEnemyModel(g));
    return true;
  }

  dispose(): void {
    this.draco.dispose();
    this.ktx2.dispose();
    this.cache.clear();
  }
}
