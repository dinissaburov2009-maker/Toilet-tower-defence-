import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { UNIT_IDS, UNITS } from '../core/data/units';
import { ENEMIES, ENEMY_IDS } from '../core/data/enemies';
import type { EnemyId, Rarity, UnitId } from '../core/types';
import { buildEnemyModel, buildTower } from './ModelFactory';
import { disposeGeometries } from './GeoBatch';

/**
 * 3D-портреты юнитов и врагов (160x160 PNG dataURL, прозрачный фон, ракурс 3/4, студийный свет).
 *
 * Безопасно для WebGPU: рендер идёт НЕ в основной canvas и БЕЗ readRenderTargetPixelsAsync.
 * Отдельный компактный WebGPURenderer({ forceWebGL: true }) рисует модель, и СРАЗУ ЖЕ (в том же
 * тике) кадр копируется через ctx2d.drawImage -> toDataURL. Пустой кадр отлавливается проверкой
 * альфа-канала; тогда подставляется 2D-заглушка (буква на цветной плашке, без эмодзи).
 * Генерация идёт по одному портрету за задачу (setTimeout 0), UI не подвисает; готовность
 * публикуется через subscribePortraits (React подписывается через useSyncExternalStore).
 */

export type PortraitKind = 'unit' | 'enemy';

export const PORTRAIT_SIZE = 160;
const FOV = 26;

const RARITY_COLOR: Record<Rarity, string> = {
  basic: '#9aa7b8',
  uncommon: '#4fd36a',
  rare: '#3fa2ff',
  epic: '#b45cff',
  legendary: '#ffd23d',
  mythic: '#ff4d5e',
  godly: '#ffc83d',
  exclusive: '#ff3df0',
};

const cache = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;
let job: Promise<void> | null = null;

const keyOf = (kind: PortraitKind, id: string): string => `${kind}:${id}`;

/** dataURL готового портрета или undefined, если он ещё не отрисован. */
export function getPortrait(kind: PortraitKind, id: string): string | undefined {
  return cache.get(keyOf(kind, id));
}

/** Растёт на каждый новый портрет (снимок для useSyncExternalStore). */
export function getPortraitVersion(): number {
  return version;
}

export function subscribePortraits(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function publish(): void {
  version++;
  for (const l of listeners) l();
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

// ───────── компоновка кадра ─────────
const _box = new THREE.Box3();
const _tmp = new THREE.Box3();
const _c = new THREE.Vector3();
const _s = new THREE.Vector3();
const _dir = new THREE.Vector3(0.72, 0.4, 1).normalize();

/** Камера 3/4 на всю видимую геометрию модели. */
function frame(root: THREE.Object3D, camera: THREE.PerspectiveCamera): void {
  root.updateMatrixWorld(true);
  _box.makeEmpty();
  root.traverse((o: THREE.Object3D) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible) return;
    const g = m.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingBox) return;
    _tmp.copy(g.boundingBox).applyMatrix4(m.matrixWorld);
    _box.union(_tmp);
  });
  if (_box.isEmpty()) _box.set(_c.set(-1, 0, -1), _s.set(1, 2, 1));
  _box.getCenter(_c);
  _box.getSize(_s);
  const r = Math.max(_s.y, Math.hypot(_s.x, _s.z)) * 0.5 * 1.12;
  const dist = r / Math.sin(THREE.MathUtils.degToRad(FOV / 2));
  camera.position.copy(_c).addScaledVector(_dir, dist);
  camera.near = Math.max(0.05, dist - r * 2);
  camera.far = dist + r * 3;
  camera.updateProjectionMatrix();
  camera.lookAt(_c);
}

/** true — в кадре есть хоть один непрозрачный пиксель. */
function hasPixels(ctx: CanvasRenderingContext2D): boolean {
  const d = ctx.getImageData(0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 8) return true;
  return false;
}

/** 2D-заглушка: буква на цветном круге (если WebGL-рендер портрета недоступен). */
function fallbackPortrait(ctx: CanvasRenderingContext2D, out: HTMLCanvasElement, label: string, color: string): string {
  const h = PORTRAIT_SIZE / 2;
  ctx.clearRect(0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);
  const g = ctx.createRadialGradient(h, h - 14, 8, h, h, h);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(1, color);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(h, h, h - 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#0a0a1a';
  ctx.stroke();
  ctx.font = '900 74px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#0a0a1a';
  ctx.strokeText(label, h, h + 5);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, h, h + 5);
  return out.toDataURL('image/png');
}

interface Stage {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
}

async function createStage(): Promise<Stage | null> {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = PORTRAIT_SIZE;
    canvas.height = PORTRAIT_SIZE;
    const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: true, forceWebGL: true });
    await renderer.init();
    renderer.setPixelRatio(1);
    renderer.setSize(PORTRAIT_SIZE, PORTRAIT_SIZE, false);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a96b8, 1.5));
    const key = new THREE.DirectionalLight(0xfff3dc, 3.2);
    key.position.set(4, 6, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fd0ff, 1.6);
    rim.position.set(-5, 3, -4);
    scene.add(rim);

    // Лёгкая студийная IBL-карта для металла; если не вышло — портреты рисуются и без неё.
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const rt = await pmrem.fromSceneAsync(new RoomEnvironment(), 0.04);
      scene.environment = rt.texture;
      scene.environmentIntensity = 0.9;
      pmrem.dispose();
    } catch {
      scene.environment = null;
    }

    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
    return { renderer, scene, camera, canvas };
  } catch {
    return null;
  }
}

/** Рисует одну модель и возвращает dataURL (или null, если кадр пустой / рендер упал). */
function renderOne(
  st: Stage,
  ctx: CanvasRenderingContext2D,
  out: HTMLCanvasElement,
  kind: PortraitKind,
  id: string,
): string | null {
  let root: THREE.Object3D;
  let dispose: () => void;
  if (kind === 'unit') {
    const rig = buildTower(id as UnitId, 1);
    rig.update(0.4, 99, false, 0, 0.016);
    root = rig.root;
    dispose = () => rig.dispose();
  } else {
    const model = buildEnemyModel(id as EnemyId);
    const grp = new THREE.Group();
    for (const p of model.parts) grp.add(new THREE.Mesh(p.geometry, p.material));
    root = grp;
    dispose = () => disposeGeometries(grp);
  }
  try {
    st.scene.add(root);
    frame(root, st.camera);
    st.renderer.render(st.scene, st.camera);
    // копируем кадр СРАЗУ, пока drawing buffer не очищен композитором
    ctx.clearRect(0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);
    ctx.drawImage(st.canvas, 0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);
    if (!hasPixels(ctx)) return null;
    return out.toDataURL('image/png');
  } catch {
    return null;
  } finally {
    st.scene.remove(root);
    dispose();
  }
}

async function run(): Promise<void> {
  const out = document.createElement('canvas');
  out.width = PORTRAIT_SIZE;
  out.height = PORTRAIT_SIZE;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const st = await createStage();
  const tasks: { kind: PortraitKind; id: string; label: string; color: string }[] = [];
  for (const id of UNIT_IDS) {
    tasks.push({ kind: 'unit', id, label: UNITS[id].name.charAt(0), color: RARITY_COLOR[UNITS[id].rarity] });
  }
  for (const id of ENEMY_IDS) {
    tasks.push({ kind: 'enemy', id, label: ENEMIES[id].name.charAt(0), color: '#c9d4e6' });
  }

  for (const t of tasks) {
    let url: string | null = st ? renderOne(st, ctx, out, t.kind, t.id) : null;
    if (!url) url = fallbackPortrait(ctx, out, t.label, t.color);
    cache.set(keyOf(t.kind, t.id), url);
    publish();
    await tick();
  }
  st?.renderer.dispose();
}

/** Запускает генерацию всех портретов (один раз за сеанс). Повторные вызовы возвращают тот же промис. */
export function generatePortraits(): Promise<void> {
  if (!job) job = run().catch(() => undefined);
  return job;
}

/** Перерисовывает один портрет (например, когда догрузился .glb) и публикует обновление. */
export async function refreshPortrait(kind: PortraitKind, id: string): Promise<void> {
  if (job) await job;
  const st = await createStage();
  if (!st) return;
  try {
    const out = document.createElement('canvas');
    out.width = PORTRAIT_SIZE;
    out.height = PORTRAIT_SIZE;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const url = renderOne(st, ctx, out, kind, id);
    if (url) {
      cache.set(keyOf(kind, id), url);
      publish();
    }
  } finally {
    st.renderer.dispose();
  }
}
