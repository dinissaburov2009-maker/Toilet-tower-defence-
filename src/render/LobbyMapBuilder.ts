import * as THREE from 'three/webgpu';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';
import type { ColliderBox } from './PlayerController';

/**
 * LobbyMapBuilder — 3D-площадь лобби (основа, на которой Этап 2 строит сцену Summon,
 * билборды карт, порталы и здания). Возвращает корень сцены, функцию высоты земли и
 * массив коллайдеров для PlayerController.
 *
 * Сейчас: солнечная площадь с брусчаткой, бордюром, деревянными ящиками (на них можно
 * запрыгнуть), ступенчатым пьедесталом с золотым кубком и кольцом, деревьями и фонарями.
 */

export interface BuiltLobby {
  root: THREE.Group;
  heightAt: (x: number, z: number) => number;
  colliders: ColliderBox[];
  /** Точка появления игрока (x, z) и курс (рад., 0 = смотрит в +Z). */
  spawn: { x: number; z: number; heading: number };
  /** Половина стороны площади — граница мира. */
  bound: number;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

const SIZE = 64;
const HALF = SIZE / 2;

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);

function pavingTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = '#8f89a8';
    g.fillRect(0, 0, 256, 256);
    // плитка 4x4 с неравномерным тоном и швами
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const t = hash(x * 7 + y * 13 + 1);
        const l = 58 + t * 8;
        g.fillStyle = `hsl(262, 14%, ${l}%)`;
        g.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
        for (let i = 0; i < 18; i++) {
          g.fillStyle = `rgba(255,255,255,${0.03 + hash(i + x * 31 + y * 17) * 0.04})`;
          g.fillRect(x * 64 + 4 + hash(i * 3 + x) * 54, y * 64 + 4 + hash(i * 5 + y) * 54, 2, 2);
        }
      }
    }
    g.strokeStyle = 'rgba(40, 30, 70, 0.55)';
    g.lineWidth = 3;
    for (let i = 0; i <= 4; i++) {
      g.beginPath();
      g.moveTo(i * 64, 0);
      g.lineTo(i * 64, 256);
      g.moveTo(0, i * 64);
      g.lineTo(256, i * 64);
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(SIZE / 8, SIZE / 8);
  tex.anisotropy = 4;
  return tex;
}

function grassTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = '#4fae45';
    g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(${30 + hash(i) * 40}, ${120 + hash(i + 9) * 80}, 50, 0.35)`;
      g.fillRect(hash(i + 3) * 128, hash(i + 21) * 128, 2, 4);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(10, 10);
  return tex;
}

export function buildLobby(): BuiltLobby {
  const root = new THREE.Group();
  const colliders: ColliderBox[] = [];
  const disposables: THREE.Texture[] = [];
  const addCollider = (cx: number, cz: number, w: number, d: number, y0: number, y1: number): void => {
    colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minY: y0, maxY: y1, minZ: cz - d / 2, maxZ: cz + d / 2 });
  };

  // ───── земля ─────
  const paving = pavingTexture();
  disposables.push(paving);
  const floorMat = new THREE.MeshStandardNodeMaterial({ map: paving, roughness: 0.85, metalness: 0 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // газон за бордюром (под площадью, чтобы не было пустоты у горизонта)
  const grass = grassTexture();
  disposables.push(grass);
  const grassMat = new THREE.MeshStandardNodeMaterial({ map: grass, roughness: 1, metalness: 0 });
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), grassMat);
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.06;
  lawn.receiveShadow = true;
  root.add(lawn);

  const stat = new GeoBatch();
  const curb = stdMat(0xd9d4e6, 0.05, 0.8);
  const wood = stdMat(0xb7793a, 0, 0.8);
  const woodDark = stdMat(0x7a4d22, 0, 0.85);
  const stone = stdMat(0xbdb6d4, 0.05, 0.75);
  const gold = stdMat(0xffc933, 0.9, 0.25);
  const pole = stdMat(0x2b2b3a, 0.5, 0.5);

  // бордюр по периметру
  const t = 0.8;
  stat.add(box(SIZE + t * 2, 0.35, t), curb, 0, 0.175, -HALF - t / 2);
  stat.add(box(SIZE + t * 2, 0.35, t), curb, 0, 0.175, HALF + t / 2);
  stat.add(box(t, 0.35, SIZE), curb, -HALF - t / 2, 0.175, 0);
  stat.add(box(t, 0.35, SIZE), curb, HALF + t / 2, 0.175, 0);

  // ───── ящики (запрыгиваем!) ─────
  const crates: Array<[number, number, number]> = [
    [-10, -6, 1.2],
    [-8.6, -6, 1.2],
    [-9.3, -6, 2.4],
    [12, 8, 1.2],
    [13.4, 8.4, 1.2],
    [-14, 10, 1.2],
    [6, -14, 1.2],
    [7.4, -14, 1.2],
    [8.8, -14, 1.2],
    [8.1, -14, 2.4],
  ];
  // [x, z, верх]: верх 2.4 — ящик ставится сверху на нижний
  for (const [x, z, top] of crates) {
    const size = 1.2;
    const y0 = top - size;
    stat.add(box(size, size, size), wood, x, y0 + size / 2, z);
    // рамка ящика
    stat.add(box(size + 0.06, 0.12, size + 0.06), woodDark, x, y0 + 0.06, z);
    stat.add(box(size + 0.06, 0.12, size + 0.06), woodDark, x, top - 0.06, z);
    stat.add(box(0.12, size, size + 0.06), woodDark, x - size / 2, y0 + size / 2, z);
    stat.add(box(0.12, size, size + 0.06), woodDark, x + size / 2, y0 + size / 2, z);
    addCollider(x, z, size, size, y0, top);
  }

  // ───── ступенчатый пьедестал в центре ─────
  const steps: Array<[number, number]> = [
    [7, 0.4],
    [5, 0.8],
    [3.2, 1.2],
  ];
  for (const [w, top] of steps) {
    stat.add(box(w, top, w), stone, 0, top / 2, 0);
    stat.add(box(w + 0.1, 0.1, w + 0.1), curb, 0, top - 0.05, 0);
    addCollider(0, 0, w, w, 0, top);
  }
  // золотой постамент и неоновое кольцо вокруг
  stat.add(cyl(0.7, 0.9, 0.6, 20), gold, 0, 1.5, 0);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(4.6, 0.12, 8, 48), glowMat(0xffd24a, 2.4));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.46;
  root.add(ring);

  // кубок (вращается)
  const cup = new THREE.Group();
  const cb = new GeoBatch();
  cb.add(cyl(0.12, 0.2, 0.5, 14), gold, 0, 0.25, 0);
  cb.add(cyl(0.55, 0.2, 0.7, 18), gold, 0, 0.85, 0);
  cb.add(new THREE.TorusGeometry(0.34, 0.07, 8, 16), gold, 0.62, 0.9, 0, 0, Math.PI / 2, 0);
  cb.add(new THREE.TorusGeometry(0.34, 0.07, 8, 16), gold, -0.62, 0.9, 0, 0, Math.PI / 2, 0);
  cb.add(new THREE.SphereGeometry(0.16, 12, 8), glowMat(0xfff0a0, 2.2), 0, 1.4, 0);
  cb.build(cup, true, false);
  cup.position.y = 1.8;
  root.add(cup);

  // ───── фонари ─────
  const lampSpots: Array<[number, number]> = [
    [-20, -20],
    [20, -20],
    [-20, 20],
    [20, 20],
    [0, -26],
    [0, 26],
  ];
  const lampGlow = glowMat(0xfff2c0, 2.6);
  for (const [x, z] of lampSpots) {
    stat.add(cyl(0.09, 0.12, 4.2, 8), pole, x, 2.1, z);
    stat.add(box(0.7, 0.1, 0.1), pole, x + 0.3, 4.2, z);
    stat.add(new THREE.SphereGeometry(0.2, 10, 8), lampGlow, x + 0.62, 4.1, z);
    addCollider(x, z, 0.3, 0.3, 0, 4.2);
  }

  // ───── скамейки ─────
  const benchSpots: Array<[number, number, number]> = [
    [-6, 12, 0],
    [6, 12, 0],
    [-6, -12, Math.PI],
    [-22, 0, Math.PI / 2],
  ];
  for (const [x, z, ry] of benchSpots) {
    const bg = new GeoBatch();
    bg.add(box(2.0, 0.12, 0.6), wood, 0, 0.5, 0);
    bg.add(box(2.0, 0.5, 0.1), wood, 0, 0.9, -0.28);
    bg.add(box(0.1, 0.5, 0.5), pole, -0.9, 0.25, 0);
    bg.add(box(0.1, 0.5, 0.5), pole, 0.9, 0.25, 0);
    const holder = new THREE.Group();
    bg.build(holder, true, false);
    holder.position.set(x, 0, z);
    holder.rotation.y = ry;
    root.add(holder);
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    // AABB для повёрнутой на 0/90/180 скамейки
    const w = Math.abs(c) * 2.0 + Math.abs(s) * 0.6;
    const d = Math.abs(s) * 2.0 + Math.abs(c) * 0.6;
    addCollider(x, z, w, d, 0, 0.56);
  }

  stat.build(root, true, true);

  // ───── деревья по краям (InstancedMesh) ─────
  const treeSpots: Array<[number, number, number]> = [];
  for (let i = 0; i < 22; i++) {
    const side = i % 4;
    const u = (hash(i + 5) - 0.5) * (SIZE - 6);
    const off = HALF - 1.8 - hash(i + 40) * 2.2;
    const x = side === 0 ? u : side === 1 ? u : side === 2 ? -off : off;
    const z = side === 0 ? -off : side === 1 ? off : u;
    treeSpots.push([x, z, 0.85 + hash(i + 70) * 0.55]);
  }
  const trunkGeo = cyl(0.22, 0.3, 1.6, 8);
  const leafGeo = new THREE.ConeGeometry(1.5, 3.2, 9);
  const trunkMesh = new THREE.InstancedMesh(trunkGeo, stdMat(0x6b4423, 0, 0.9), treeSpots.length);
  const leafLow = new THREE.InstancedMesh(leafGeo, stdMat(0x2f9a45, 0, 0.8), treeSpots.length);
  const leafHigh = new THREE.InstancedMesh(leafGeo, stdMat(0x3fb857, 0, 0.8), treeSpots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  for (let i = 0; i < treeSpots.length; i++) {
    const [x, z, s] = treeSpots[i];
    q.identity();
    sc.set(s, s, s);
    m.compose(p.set(x, 0.8 * s, z), q, sc);
    trunkMesh.setMatrixAt(i, m);
    m.compose(p.set(x, 2.6 * s, z), q, sc);
    leafLow.setMatrixAt(i, m);
    sc.set(s * 0.72, s * 0.8, s * 0.72);
    m.compose(p.set(x, 4.1 * s, z), q, sc);
    leafHigh.setMatrixAt(i, m);
    addCollider(x, z, 0.5 * s, 0.5 * s, 0, 3 * s);
  }
  for (const im of [trunkMesh, leafLow, leafHigh]) {
    im.castShadow = true;
    im.receiveShadow = false;
    im.instanceMatrix.needsUpdate = true;
    root.add(im);
  }

  const heightAt = (): number => 0;

  return {
    root,
    heightAt,
    colliders,
    spawn: { x: 0, z: -9, heading: 0 },
    bound: HALF - 0.6,
    update(dt: number, elapsed: number): void {
      cup.rotation.y += dt * 0.9;
      cup.position.y = 1.8 + Math.sin(elapsed * 1.6) * 0.06;
      ring.rotation.z += dt * 0.25;
    },
    dispose(): void {
      disposeGeometries(root);
      for (const t2 of disposables) t2.dispose();
      floorMat.dispose();
      grassMat.dispose();
      trunkMesh.dispose();
      leafLow.dispose();
      leafHigh.dispose();
      root.removeFromParent();
    },
  };
}
