import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Копилка геометрий: складываем примитивы с трансформом и материалом,
 * на build() сливаем в один Mesh на материал (минимум draw call'ов).
 * Все геометрии приводятся к non-indexed, чтобы mergeGeometries не падал
 * на смеси indexed/non-indexed (Octahedron/Icosahedron не индексированы).
 */
export class GeoBatch {
  private readonly buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
  ): this {
    if (sx !== 1 || sy !== 1 || sz !== 1) geo.scale(sx, sy, sz);
    if (rx !== 0) geo.rotateX(rx);
    if (ry !== 0) geo.rotateY(ry);
    if (rz !== 0) geo.rotateZ(rz);
    geo.translate(x, y, z);
    let g = geo;
    if (geo.index) {
      g = geo.toNonIndexed();
      geo.dispose();
    }
    let list = this.buckets.get(mat);
    if (!list) {
      list = [];
      this.buckets.set(mat, list);
    }
    list.push(g);
    return this;
  }

  get empty(): boolean {
    return this.buckets.size === 0;
  }

  /** Сливает корзины в меши и добавляет их в parent. Корзина после этого пуста. */
  build(parent: THREE.Object3D, castShadow = true, receiveShadow = false): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [mat, list] of this.buckets) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) throw new Error('GeoBatch: не удалось слить геометрии (разные атрибуты)');
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      parent.add(mesh);
      out.push(mesh);
    }
    this.buckets.clear();
    return out;
  }
}

/** Освобождает ТОЛЬКО геометрии (материалы в проекте общие и живут весь сеанс). */
export function disposeGeometries(root: THREE.Object3D): void {
  root.traverse((o: THREE.Object3D) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.sharedGeo) m.geometry.dispose();
  });
}

const matCache = new Map<string, THREE.MeshStandardNodeMaterial>();

/** Общий (кэшируемый) PBR-материал. */
export function stdMat(color: number, metalness = 0.1, roughness = 0.5, doubleSide = false): THREE.MeshStandardNodeMaterial {
  const key = `s${color}|${metalness}|${roughness}|${doubleSide ? 1 : 0}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardNodeMaterial({
      color,
      metalness,
      roughness,
      side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    });
    matCache.set(key, m);
  }
  return m;
}

/** Общий светящийся материал (emissive -> Selective Bloom). */
export function glowMat(color: number, intensity = 3): THREE.MeshStandardNodeMaterial {
  const key = `g${color}|${intensity}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardNodeMaterial({
      color,
      emissive: color,
      emissiveIntensity: intensity,
      roughness: 0.4,
      metalness: 0,
    });
    matCache.set(key, m);
  }
  return m;
}
