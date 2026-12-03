import * as THREE from 'three/webgpu';
import { MAPS } from '../core/data/maps';
import type { MapDef, MapId, Vec2 } from '../core/types';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';
import type { ColliderBox } from './PlayerController';
import type { LightingPreset } from './Engine';

/**
 * MapBuilder — процедурные 3D-арены (Toilet City = Neon City Street, Cameraman HQ = Reactor HQ).
 * Дорога строится по MapDef.path, зоны blocked получают реальные объекты
 * (ворота, плаза, киоск, реакторы, канал). Всё статическое сливается в
 * минимум мешей; анимируются только порталы, кристаллы базы и огни.
 * Этап 4: трава, деревья/кусты (InstancedMesh), ящики и смотровые площадки, на которые
 * можно запрыгнуть, коллайдеры для PlayerController (бег персонажа в бою), небо задаёт Engine.
 */
export interface BuiltMap {
  root: THREE.Group;
  /** Цвет фона сцены под эту карту. */
  background: number;
  /** Пресет освещения/неба для Engine.applyLighting. */
  lighting: LightingPreset;
  /** AABB-коллайдеры для PlayerController (стены, реакторы, ящики, ступени, платформы). */
  colliders: ColliderBox[];
  /** Где появляется персонаж в матче. */
  spawn: { x: number; z: number; heading: number };
  /** Граница мира игрока: |x|, |z| <= bound. */
  bound: number;
  /** Высота земли (мосты). Передавать в EnemyRenderer.heightAt. */
  heightAt: (x: number, z: number) => number;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

const HP = Math.PI / 2;
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);
const sph = (r: number, ws = 10, hs = 8) => new THREE.SphereGeometry(r, ws, hs);
const tor = (r: number, tube: number, seg = 28) => new THREE.TorusGeometry(r, tube, 8, seg);
const oct = (r: number) => new THREE.OctahedronGeometry(r);

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

// ───────────── текстуры (Canvas, без файлов) ─────────────
function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d');
  if (g) draw(g);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

function gridTexture(base: string, line: string, repeatX: number, repeatY: number): THREE.CanvasTexture {
  return canvasTexture(
    128,
    128,
    (g) => {
      g.fillStyle = base;
      g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 220; i++) {
        g.fillStyle = `rgba(255,255,255,${0.015 + hash(i) * 0.02})`;
        g.fillRect(hash(i + 7) * 128, hash(i + 31) * 128, 2, 2);
      }
      g.strokeStyle = line;
      g.lineWidth = 3;
      g.strokeRect(1.5, 1.5, 125, 125);
    },
    repeatX,
    repeatY,
  );
}

function roadTexture(base: string, edge: string, dash: string): THREE.CanvasTexture {
  return canvasTexture(64, 128, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 64, 128);
    for (let i = 0; i < 160; i++) {
      g.fillStyle = `rgba(255,255,255,${0.02 + hash(i + 3) * 0.03})`;
      g.fillRect(hash(i + 11) * 64, hash(i + 53) * 128, 2, 3);
    }
    g.fillStyle = edge;
    g.fillRect(3, 0, 2, 128);
    g.fillRect(59, 0, 2, 128);
    g.fillStyle = dash;
    g.fillRect(30, 8, 4, 48);
  });
}

function windowTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 256, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 128, 256);
    const palette = ['#ffd27a', '#7fe9ff', '#ff7ae6', '#fff3c4'];
    for (let r = 0; r < 16; r++) {
      for (let c = 0; c < 8; c++) {
        const h = hash(r * 8 + c + 1);
        if (h < 0.42) continue;
        g.fillStyle = palette[Math.floor(hash(r * 17 + c * 5) * palette.length)];
        g.fillRect(c * 16 + 3, r * 16 + 4, 10, 8);
      }
    }
  });
}

// ───────────── сборщик ─────────────
interface Spin {
  obj: THREE.Object3D;
  axis: 0 | 1 | 2;
  speed: number;
}
interface Pulse {
  obj: THREE.Object3D;
  amp: number;
  speed: number;
  phase: number;
}

class Build {
  readonly root = new THREE.Group();
  readonly spins: Spin[] = [];
  readonly pulses: Pulse[] = [];
  readonly disposables: Array<{ dispose(): void }> = [];
  readonly colliders: ColliderBox[] = [];
  private readonly subs: Array<{ g: THREE.Object3D; b: GeoBatch; shadow: boolean }> = [];

  group(x: number, y: number, z: number, ry = 0, shadow = true, parent: THREE.Object3D = this.root): { g: THREE.Group; b: GeoBatch } {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = ry;
    parent.add(g);
    const b = new GeoBatch();
    this.subs.push({ g, b, shadow });
    return { g, b };
  }

  /** AABB-коллайдер по центру основания (cx, cz), размерам w×d и высоте h от y0. */
  col(cx: number, cz: number, w: number, d: number, h: number, y0 = 0): void {
    this.colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minY: y0, maxY: y0 + h, minZ: cz - d / 2, maxZ: cz + d / 2 });
  }

  spin(obj: THREE.Object3D, axis: 0 | 1 | 2, speed: number): void {
    this.spins.push({ obj, axis, speed });
  }
  pulse(obj: THREE.Object3D, amp: number, speed: number, phase = 0): void {
    this.pulses.push({ obj, amp, speed, phase });
  }

  finish(): void {
    for (const s of this.subs) s.b.build(s.g, s.shadow, true);
  }
}

/** Ориентация «лицом по +Z» -> по вектору (dx,dz). */
const headingOf = (dx: number, dz: number): number => Math.atan2(dx, dz);

function roadQuad(a: Vec2, b: Vec2, half: number): THREE.BufferGeometry {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz) || 1;
  const nx = dx / len;
  const nz = dz / len;
  const px = nz;
  const pz = -nx;
  const ax = a.x - nx * half;
  const az = a.z - nz * half;
  const bx = b.x + nx * half;
  const bz = b.z + nz * half;
  const v1 = (len + half * 2) / 4;
  const y = 0.03;
  // P0..P3
  const p = [
    [ax - px * half, y, az - pz * half, 0, 0],
    [ax + px * half, y, az + pz * half, 1, 0],
    [bx + px * half, y, bz + pz * half, 1, v1],
    [bx - px * half, y, bz - pz * half, 0, v1],
  ];
  const order = [0, 2, 1, 0, 3, 2];
  const pos = new Float32Array(18);
  const nor = new Float32Array(18);
  const uv = new Float32Array(12);
  for (let i = 0; i < 6; i++) {
    const v = p[order[i]];
    pos[i * 3] = v[0];
    pos[i * 3 + 1] = v[1];
    pos[i * 3 + 2] = v[2];
    nor[i * 3 + 1] = 1;
    uv[i * 2] = v[3];
    uv[i * 2 + 1] = v[4];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

function scaleUv(g: THREE.BufferGeometry, su: number, sv: number): void {
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
}

// ───────────── общие элементы арены ─────────────
/** Палитра карты: трава, плитка, листва, цвет неоновой отделки. */
interface Theme {
  grass: string;
  grassDark: string;
  grassLight: string;
  tileBase: string;
  tileLine: string;
  leaf: [number, number, number];
  trim: number;
  wood: number;
}

const THEME_NEON: Theme = {
  grass: '#3f9a5c',
  grassDark: '#2c7a47',
  grassLight: '#67c47a',
  tileBase: '#5b5f9a',
  tileLine: '#9aa0e0',
  leaf: [0x3fbf6a, 0x57d17a, 0x2f9a58],
  trim: 0xff3df0,
  wood: 0x7a5a3a,
};

const THEME_REACTOR: Theme = {
  grass: '#5fae3c',
  grassDark: '#459428',
  grassLight: '#8bd25a',
  tileBase: '#8d98ad',
  tileLine: '#667388',
  leaf: [0x5fbf3a, 0x7ad04a, 0x3f9a2c],
  trim: 0xff9d3d,
  wood: 0x6b5a46,
};

function grassTexture(theme: Theme, rep: number): THREE.CanvasTexture {
  return canvasTexture(
    128,
    128,
    (g) => {
      g.fillStyle = theme.grass;
      g.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 300; i++) {
        g.fillStyle = hash(i + 5) < 0.5 ? theme.grassDark : theme.grassLight;
        g.globalAlpha = 0.25 + hash(i + 61) * 0.3;
        g.fillRect(hash(i + 13) * 128, hash(i + 37) * 128, 2, 4 + hash(i + 71) * 4);
      }
      g.globalAlpha = 1;
    },
    rep,
    rep,
  );
}

function addGround(bd: Build, def: MapDef, theme: Theme): void {
  const gtex = grassTexture(theme, 32);
  const big = new THREE.Mesh(
    new THREE.PlaneGeometry(160, 160).rotateX(-HP),
    new THREE.MeshStandardNodeMaterial({ map: gtex, roughness: 0.95, metalness: 0 }),
  );
  big.position.y = -0.02;
  big.receiveShadow = true;
  bd.root.add(big);
  bd.disposables.push(big.material as THREE.Material, gtex);

  const b = def.bounds;
  const tex = gridTexture(theme.tileBase, theme.tileLine, b.w / 4, b.d / 4);
  const mat = new THREE.MeshStandardNodeMaterial({ map: tex, roughness: 0.85, metalness: 0.1 });
  const zone = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.d).rotateX(-HP), mat);
  zone.position.set(b.x + b.w / 2, 0, b.z + b.d / 2);
  zone.receiveShadow = true;
  bd.root.add(zone);
  bd.disposables.push(tex, mat);
}

/** Расстояние от точки до ломаной пути. */
function distToPath(def: MapDef, x: number, z: number): number {
  let best = 1e9;
  for (let i = 0; i < def.path.length - 1; i++) {
    const a = def.path[i];
    const c = def.path[i + 1];
    const dx = c.x - a.x;
    const dz = c.z - a.z;
    const l2 = dx * dx + dz * dz || 1;
    let t = ((x - a.x) * dx + (z - a.z) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
    if (d < best) best = d;
  }
  return best;
}

/** Зоны, где нельзя сажать деревья (смотровые площадки и ящики): [x0, x1, z0, z1]. */
const KEEP_OUT: Array<[number, number, number, number]> = [
  [-16.5, -7.5, 18.6, 25],
  [7.5, 16.5, 18.6, 25],
  [-19, -15, 19.6, 24],
  [15, 19, 19.6, 24],
  [-7, -3, 19.6, 24],
  [3, 7, 19.6, 24],
];

/** Деревья и кусты (InstancedMesh: ствол + ветви + 4 яруса кроны), кольцо вокруг поля + дальний лес. */
function addTrees(bd: Build, def: MapDef, theme: Theme, avoid: Array<[number, number, number]>): void {
  interface Spot {
    x: number;
    z: number;
    s: number;
    tree: boolean;
    solid: boolean;
  }
  const spots: Spot[] = [];
  const free = (x: number, z: number, margin: number): boolean => {
    if (distToPath(def, x, z) < def.roadHalfWidth + 3.2) return false;
    for (const r of def.blocked) {
      if (x > r.x - 2 && x < r.x + r.w + 2 && z > r.z - 2 && z < r.z + r.d + 2) return false;
    }
    for (const k of KEEP_OUT) {
      if (x > k[0] - margin && x < k[1] + margin && z > k[2] - margin && z < k[3] + margin) return false;
    }
    for (const a of avoid) {
      if (Math.hypot(x - a[0], z - a[1]) < a[2]) return false;
    }
    return true;
  };

  // кольцо у границы поля
  const b = def.bounds;
  const x0 = b.x - 2.3;
  const x1 = b.x + b.w + 2.3;
  const z0 = b.z - 2.3;
  const z1 = b.z + b.d + 2.3;
  const per = 2 * (x1 - x0) + 2 * (z1 - z0);
  const step = 4.4;
  let k = 0;
  for (let d = 0; d < per; d += step) {
    const j = d + (hash(k * 3 + 1) - 0.5) * 1.6;
    const wrap = ((j % per) + per) % per;
    let x: number;
    let z: number;
    const w = x1 - x0;
    const h = z1 - z0;
    if (wrap < w) {
      x = x0 + wrap;
      z = z0;
    } else if (wrap < w + h) {
      x = x1;
      z = z0 + (wrap - w);
    } else if (wrap < 2 * w + h) {
      x = x1 - (wrap - w - h);
      z = z1;
    } else {
      x = x0;
      z = z1 - (wrap - 2 * w - h);
    }
    const s = 0.9 + hash(k + 17) * 0.45;
    if (free(x, z, 0.8)) spots.push({ x, z, s, tree: true, solid: true });
    // куст между деревьями
    const bx = x + (hash(k + 29) - 0.5) * 2.2;
    const bz = z + (hash(k + 41) > 0.5 ? 1 : -1) * 0.5;
    if (free(bx, bz, 0.3)) spots.push({ x: bx, z: bz, s: 0.5 + hash(k + 53) * 0.3, tree: false, solid: false });
    k++;
  }
  // дальний лес
  for (let i = 0; i < 64; i++) {
    const x = (hash(i * 2 + 100) * 2 - 1) * 76;
    const z = (hash(i * 2 + 101) * 2 - 1) * 76;
    if (Math.abs(x) < 42 && Math.abs(z) < 42) continue;
    spots.push({ x, z, s: 1.3 + hash(i + 200) * 0.9, tree: true, solid: false });
  }

  // Пышные деревья: ствол + 2 ветви + 4 скруглённых яруса (тёмный снизу -> светлый сверху).
  // Всего 3 InstancedMesh на все деревья (ствол, ветви, кроны), цвет яруса — через instanceColor.
  const trees = spots.filter((p) => p.tree);
  const bushCount = spots.length - trees.length;
  // [радиус, высота центра, сжатие по Y]
  const TIERS: Array<[number, number, number]> = [
    [1.7, 2.1, 0.82],
    [1.4, 3.0, 0.8],
    [1.1, 3.8, 0.8],
    [0.75, 4.5, 0.85],
  ];
  const TIER_SHADE = [0.6, 0.8, 1.0, 1.0];
  const TIER_LIGHT = [0, 0, 0, 0.2];
  // дальний лес — 3 яруса (без верхушки), ближние деревья — 4
  const crownTotal = trees.reduce((n, p) => n + (p.solid ? TIERS.length : TIERS.length - 1), 0) + bushCount;
  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.3, 1.9, 8);
  const branchGeo = new THREE.CylinderGeometry(0.07, 0.12, 1.0, 6);
  const crownGeo = new THREE.SphereGeometry(1, 10, 7);
  const trunkMat = new THREE.MeshStandardNodeMaterial({ color: 0x6b4423, roughness: 0.9, metalness: 0 });
  const crownMat = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, trees.length));
  const branches = new THREE.InstancedMesh(branchGeo, trunkMat, Math.max(1, trees.length * 2));
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, Math.max(1, crownTotal));
  trunks.castShadow = true;
  branches.castShadow = true;
  crowns.castShadow = true;
  crowns.receiveShadow = false;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const AX_Y = new THREE.Vector3(0, 1, 0);
  const AX_Z = new THREE.Vector3(0, 0, 1);
  const pos = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  const white = new THREE.Color(1, 1, 1);
  let ti = 0;
  let bi = 0;
  let ci = 0;
  const putCrown = (x: number, y: number, z: number, rx: number, ry: number, hex: number, tier: number): void => {
    q.identity();
    pos.set(x, y, z);
    sc.set(rx, ry, rx);
    m.compose(pos, q, sc);
    crowns.setMatrixAt(ci, m);
    col.setHex(hex).multiplyScalar(TIER_SHADE[tier]);
    if (TIER_LIGHT[tier] > 0) col.lerp(white, TIER_LIGHT[tier]);
    crowns.setColorAt(ci, col);
    ci++;
  };
  spots.forEach((p, i) => {
    if (p.tree) {
      const s = p.s;
      const hex = theme.leaf[i % 3];
      q.identity();
      sc.set(s, s, s);
      m.compose(pos.set(p.x, 0.95 * s, p.z), q, sc);
      trunks.setMatrixAt(ti++, m);
      // две ветви под кроной
      qa.setFromAxisAngle(AX_Y, hash(i * 3 + 1) * Math.PI * 2);
      for (let k2 = 0; k2 < 2; k2++) {
        const tilt = k2 === 0 ? 0.75 : -0.75;
        qb.setFromAxisAngle(AX_Z, tilt);
        q.copy(qa).multiply(qb);
        pos.set(-Math.sin(tilt) * 0.5 * s, Math.cos(tilt) * 0.5 * s, 0).applyQuaternion(qa);
        pos.x += p.x;
        pos.y += 1.3 * s;
        pos.z += p.z;
        sc.set(s, s, s);
        m.compose(pos, q, sc);
        branches.setMatrixAt(bi++, m);
      }
      const tiers = p.solid ? TIERS.length : TIERS.length - 1;
      for (let t2 = 0; t2 < tiers; t2++) {
        const [r, ty, flat] = TIERS[t2];
        putCrown(
          p.x + (hash(i * 7 + t2) - 0.5) * 0.35 * s,
          ty * s,
          p.z + (hash(i * 11 + t2) - 0.5) * 0.35 * s,
          r * s,
          r * s * flat,
          hex,
          t2,
        );
      }
      if (p.solid) bd.col(p.x, p.z, 1.6 * s, 1.6 * s, 4 * s);
    } else {
      putCrown(p.x, 0.32, p.z, p.s, p.s * 0.75, theme.leaf[i % 3], 2);
    }
  });
  trunks.count = ti;
  branches.count = bi;
  crowns.count = ci;
  trunks.instanceMatrix.needsUpdate = true;
  branches.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  bd.root.add(trunks, branches, crowns);
  bd.disposables.push(trunkGeo, branchGeo, crownGeo, trunkMat, crownMat, trunks, branches, crowns);
}

/** Смотровые площадки со ступенями и стопки ящиков (на них можно запрыгнуть). */
function addDecksAndCrates(bd: Build, theme: Theme): void {
  const wood = stdMat(theme.wood, 0.1, 0.85);
  const dark = stdMat(0x23232e, 0.5, 0.5);
  const trim = glowMat(theme.trim, 2.6);
  const dk = bd.group(0, 0, 0, 0, true);

  const deck = (cx: number, cz: number, dir: number): void => {
    const w = 5;
    const d = 3.6;
    const h = 2.1;
    dk.b.add(box(w, h, d), wood, cx, h / 2, cz);
    dk.b.add(box(w + 0.2, 0.14, d + 0.2), dark, cx, h + 0.05, cz);
    for (const s of [-1, 1]) {
      dk.b.add(box(w + 0.2, 0.06, 0.08), trim, cx, h + 0.13, cz + (s * (d + 0.2)) / 2);
      dk.b.add(box(0.08, 0.06, d + 0.2), trim, cx + (s * (w + 0.2)) / 2, h + 0.13, cz);
    }
    bd.col(cx, cz, w, d, h);
    const s2 = cx + dir * 3.1;
    const s1 = cx + dir * 4.3;
    dk.b.add(box(1.2, 1.4, d), wood, s2, 0.7, cz);
    dk.b.add(box(1.25, 0.06, d + 0.05), trim, s2, 1.43, cz);
    bd.col(s2, cz, 1.2, d, 1.4);
    dk.b.add(box(1.2, 0.7, d), wood, s1, 0.35, cz);
    dk.b.add(box(1.25, 0.06, d + 0.05), trim, s1, 0.73, cz);
    bd.col(s1, cz, 1.2, d, 0.7);
  };
  deck(-10, 21.8, -1);
  deck(10, 21.8, 1);

  const crate = (cx: number, cz: number): void => {
    dk.b.add(box(1.5, 1.5, 1.5), wood, cx, 0.75, cz);
    dk.b.add(box(1.56, 0.14, 1.56), dark, cx, 0.1, cz);
    dk.b.add(box(1.56, 0.14, 1.56), dark, cx, 1.4, cz);
    dk.b.add(box(0.7, 0.4, 0.04), trim, cx, 0.78, cz + 0.77);
    bd.col(cx, cz, 1.5, 1.5, 1.5);
    dk.b.add(box(1.2, 1.2, 1.2), wood, cx + 0.12, 2.1, cz - 0.08);
    dk.b.add(box(1.26, 0.12, 1.26), dark, cx + 0.12, 2.64, cz - 0.08);
    dk.b.add(box(0.5, 0.3, 0.04), trim, cx + 0.12, 2.1, cz + 0.53);
    bd.col(cx + 0.12, cz - 0.08, 1.2, 1.2, 1.2, 1.5);
  };
  for (const x of [-17, -5, 5, 17]) crate(x, 21.6);
}

function addRoad(bd: Build, def: MapDef, base: string, edgeCol: string, dash: string, neon: number): void {
  const tex = roadTexture(base, edgeCol, dash);
  const mat = new THREE.MeshStandardNodeMaterial({ map: tex, roughness: 0.7, metalness: 0.15, side: THREE.DoubleSide });
  bd.disposables.push(tex, mat);
  const { b } = bd.group(0, 0, 0, 0, false);
  const half = def.roadHalfWidth;
  const edge = glowMat(neon, 1.1);
  for (let i = 0; i < def.path.length - 1; i++) {
    const a = def.path[i];
    const c = def.path[i + 1];
    b.add(roadQuad(a, c, half), mat);
    const dx = c.x - a.x;
    const dz = c.z - a.z;
    const len = Math.hypot(dx, dz);
    const ry = headingOf(dx / len, dz / len);
    const px = dz / len;
    const pz = -dx / len;
    const mx = (a.x + c.x) / 2;
    const mz = (a.z + c.z) / 2;
    for (const s of [-1, 1]) b.add(box(0.12, 0.07, len + 0.1), edge, mx + px * (half + 0.06) * s, 0.06, mz + pz * (half + 0.06) * s, 0, ry);
  }
}

/** Портал спавна в начале пути. */
function addPortal(bd: Build, def: MapDef, color: number): void {
  const a = def.path[0];
  const c = def.path[1];
  const len = Math.hypot(c.x - a.x, c.z - a.z) || 1;
  const dx = (c.x - a.x) / len;
  const dz = (c.z - a.z) / len;
  const ph = headingOf(dx, dz);
  const { g, b } = bd.group(a.x + dx * 0.6, 0, a.z + dz * 0.6, ph);
  for (const s of [-1, 1]) bd.col(a.x + dx * 0.6 + Math.cos(ph) * 2.3 * s, a.z + dz * 0.6 - Math.sin(ph) * 2.3 * s, 0.7, 0.7, 4.6);
  const m = glowMat(color, 3);
  b.add(box(5.8, 0.2, 2.4), stdMat(0x1a1a26, 0.7, 0.4), 0, 0.1, 0);
  for (const s of [-1, 1]) b.add(box(0.45, 4.6, 0.45), stdMat(0x24243a, 0.7, 0.35), s * 2.3, 2.3, 0);
  b.add(tor(2.25, 0.13, 36), m, 0, 2.3, 0);
  const swirl = new THREE.Mesh(
    new THREE.CircleGeometry(2.05, 32),
    new THREE.MeshStandardNodeMaterial({
      color,
      emissive: color,
      emissiveIntensity: 1.1,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  swirl.position.set(0, 2.3, 0);
  g.add(swirl);
  bd.disposables.push(swirl.material as THREE.Material, swirl.geometry);
  bd.pulse(swirl, 0.05, 2.4);

  const inner = bd.group(0, 2.3, 0.02, 0, false, g);
  inner.b.add(tor(1.75, 0.05, 32), m);
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    inner.b.add(sph(0.13, 8, 6), m, Math.cos(ang) * 1.75, Math.sin(ang) * 1.75, 0);
  }
  bd.spin(inner.g, 2, 1.4);
}

/** Ворота базы в конце пути + вращающийся кристалл. */
function addGate(bd: Build, def: MapDef, color: number): void {
  const n = def.path.length;
  const a = def.path[n - 2];
  const c = def.path[n - 1];
  const len = Math.hypot(c.x - a.x, c.z - a.z) || 1;
  const dx = (c.x - a.x) / len;
  const dz = (c.z - a.z) / len;
  const gh = headingOf(dx, dz);
  const { b } = bd.group(c.x, 0, c.z, gh);
  for (const s of [-1, 1]) bd.col(c.x + Math.cos(gh) * 2.7 * s, c.z - Math.sin(gh) * 2.7 * s, 0.9, 0.9, 3.8);
  const m = glowMat(color, 2.8);
  for (const s of [-1, 1]) {
    b.add(box(0.7, 3.8, 0.8), stdMat(0x23283a, 0.7, 0.35), s * 2.7, 1.9, 0);
    b.add(box(0.12, 3.2, 0.12), m, s * 2.7, 1.9, 0.45);
  }
  b.add(box(6.6, 0.55, 0.9), stdMat(0x2c3248, 0.7, 0.35), 0, 3.9, 0);
  b.add(box(5.6, 0.12, 0.95), m, 0, 3.9, 0);
  b.add(tor(1.2, 0.05, 28), m, 0, 0.12, 1.2, HP);

  const crystal = bd.group(c.x + dx * 1.3, 1.8, c.z + dz * 1.3, 0, false);
  crystal.b.add(oct(0.6), m);
  crystal.b.add(tor(0.9, 0.03, 24), m, 0, 0, 0, HP);
  bd.spin(crystal.g, 1, 1.3);
  bd.pulse(crystal.g, 0.08, 3);
}

function addLamps(bd: Build, def: MapDef, color: number): void {
  const { b } = bd.group(0, 0, 0, 0, false);
  const post = stdMat(0x23232e, 0.6, 0.4);
  const lamp = glowMat(color, 3);
  const off = def.roadHalfWidth + 0.75;
  let side = 1;
  for (let i = 0; i < def.path.length - 1; i++) {
    const a = def.path[i];
    const c = def.path[i + 1];
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    const dx = (c.x - a.x) / len;
    const dz = (c.z - a.z) / len;
    for (let d = 3; d < len - 1.5; d += 6) {
      const x = a.x + dx * d + dz * off * side;
      const z = a.z + dz * d - dx * off * side;
      side = -side;
      b.add(cyl(0.05, 0.07, 1.9, 6), post, x, 0.95, z);
      b.add(sph(0.14, 8, 6), lamp, x, 1.95, z);
    }
  }
}

// ───────────── Neon City Street ─────────────
function buildNeonCity(bd: Build, def: MapDef): void {
  addGround(bd, def, THEME_NEON);
  addTrees(bd, def, THEME_NEON, []);
  addDecksAndCrates(bd, THEME_NEON);
  addRoad(bd, def, '#25253d', '#5a5a86', '#b0b0d0', 0x35f0ff);
  addPortal(bd, def, 0x35f0ff);
  addGate(bd, def, 0x4dff9a);
  addLamps(bd, def, 0xffd27a);

  // небоскрёбы: высокие — сзади/слева (камера смотрит с +x/+z), низкие — спереди
  const winTex = windowTexture();
  const winMat = new THREE.MeshStandardNodeMaterial({
    color: 0x2b2a5c,
    roughness: 0.6,
    metalness: 0.3,
    emissive: 0xffffff,
    emissiveMap: winTex,
    emissiveIntensity: 0.55,
  });
  bd.disposables.push(winTex, winMat);
  const sky = bd.group(0, 0, 0, 0, false);
  const trims = [glowMat(0x35f0ff, 2.6), glowMat(0xff3df0, 2.6), glowMat(0x7dff3d, 2.2)];
  const red = glowMat(0xff3030, 3);
  let n = 0;
  const tower = (x: number, z: number, w: number, d: number): void => {
    const i = n++;
    const tall = x + z < 0;
    const h = tall ? 8 + hash(i + 2) * 14 : 3 + hash(i + 5) * 4;
    const g = box(w, h, d);
    scaleUv(g, Math.max(w, d) / 3, h / 4);
    sky.b.add(g, winMat, x, h / 2, z);
    sky.b.add(box(w + 0.15, 0.18, d + 0.15), trims[i % trims.length], x, h + 0.09, z);
    if (tall && h > 14) {
      sky.b.add(cyl(0.05, 0.05, 2.2, 5), stdMat(0x333344, 0.6, 0.4), x, h + 1.2, z);
      sky.b.add(sph(0.12, 6, 4), red, x, h + 2.3, z);
    }
  };
  for (let z = -33; z <= 33; z += 7) {
    tower(-28.5, z, 5 + hash(z + 40) * 2, 6);
    tower(28.5, z, 5 + hash(z + 90) * 2, 6);
  }
  for (let x = -21; x <= 21; x += 7.5) {
    tower(x, -27.5, 6, 5 + hash(x + 70) * 2);
    tower(x, 27.5, 6, 5 + hash(x + 20) * 2);
  }

  // плаза (blocked[1]) — фонтан
  const plz = def.blocked[1];
  const px = plz.x + plz.w / 2;
  const pz = plz.z + plz.d / 2;
  const f = bd.group(px, 0, pz, 0, true);
  bd.col(px, pz, 4.9, 4.9, 0.42);
  bd.col(px, pz, 0.8, 0.8, 1.9);
  f.b.add(cyl(2.3, 2.45, 0.4, 28), stdMat(0x3a3a5a, 0.4, 0.5), 0, 0.2, 0);
  f.b.add(cyl(2.0, 2.0, 0.06, 28), glowMat(0x35c8ff, 1.4), 0, 0.42, 0);
  f.b.add(cyl(0.22, 0.3, 1.6, 10), stdMat(0x3a3a55, 0.5, 0.4), 0, 1.0, 0);
  f.b.add(tor(1.2, 0.05, 24), glowMat(0x35f0ff, 2.6), 0, 0.5, 0, HP);
  const orb = bd.group(px, 2.0, pz, 0, false);
  orb.b.add(oct(0.32), glowMat(0xff3df0, 3.2));
  bd.spin(orb.g, 1, 2);
  bd.pulse(orb.g, 0.1, 3);

  // киоск (blocked[2])
  const k = def.blocked[2];
  const kx = k.x + k.w / 2;
  const kz = k.z + k.d / 2;
  const ks = bd.group(kx, 0, kz, 0, true);
  bd.col(kx, kz, 3.4, 3.0, 2.3);
  bd.col(kx, kz, 4.0, 3.6, 0.25, 2.3);
  ks.b.add(box(3.4, 2.3, 3.0), stdMat(0x4a3a7a, 0.4, 0.5), 0, 1.15, 0);
  ks.b.add(box(4.0, 0.22, 3.6), stdMat(0x15101f, 0.5, 0.4), 0, 2.4, 0);
  ks.b.add(box(4.05, 0.08, 3.65), glowMat(0xff3df0, 2.8), 0, 2.22, 0);
  ks.b.add(box(2.6, 0.9, 0.05), glowMat(0x35f0ff, 2.2), 0, 1.35, 1.53);
  ks.b.add(box(1.6, 0.35, 0.06), glowMat(0xffd27a, 2.6), 0, 2.0, 1.54);
}

// ───────────── Cameraman Reactor HQ ─────────────
const BRIDGE = { x: 6, z0: 4.2, z1: 9.8, h: 0.36, ramp: 1.2, half: 2.2 };

function reactor(bd: Build, cx: number, cz: number, r: number, h: number, core: number): void {
  const s = bd.group(cx, 0, cz, 0, true);
  bd.col(cx, cz, r * 2.4, r * 2.4, 0.5 + h + 0.4);
  const steel = stdMat(0x3a4256, 0.8, 0.35);
  s.b.add(cyl(r * 1.12, r * 1.2, 0.5, 24), stdMat(0x1b1f2b, 0.7, 0.4), 0, 0.25, 0);
  s.b.add(cyl(r, r * 1.05, h, 24), steel, 0, 0.5 + h / 2, 0);
  s.b.add(cyl(r * 0.55, r * 0.55, h * 0.92, 16), glowMat(core, 1.8), 0, 0.5 + h / 2, 0);
  for (let i = 1; i <= 3; i++) s.b.add(tor(r * 1.02, 0.09, 28), glowMat(core, 3), 0, 0.5 + (h * i) / 4, 0, HP);
  s.b.add(cyl(r * 0.9, r, 0.4, 24), steel, 0, 0.5 + h + 0.2, 0);
  s.b.add(cyl(0.18, 0.18, 1.4, 8), steel, r * 0.5, 0.5 + h + 0.9, 0);
  const top = bd.group(cx, 0.5 + h + 0.7, cz, 0, false);
  top.b.add(tor(r * 0.7, 0.06, 24), glowMat(core, 3.2), 0, 0, 0, HP);
  top.b.add(oct(0.3), glowMat(core, 3.4));
  bd.spin(top.g, 1, 1.6);
}

function buildReactorHq(bd: Build, def: MapDef): void {
  addGround(bd, def, THEME_REACTOR);
  addTrees(bd, def, THEME_REACTOR, [
    [-24.5, -21, 2],
    [24.5, -21, 2],
    [-24.5, 21, 2],
    [24.5, 21, 2],
  ]);
  addDecksAndCrates(bd, THEME_REACTOR);
  addRoad(bd, def, '#2a2f3c', '#5a6580', '#e6b84a', 0xff9d3d);
  addPortal(bd, def, 0xff9d3d);
  addGate(bd, def, 0x35f0ff);
  addLamps(bd, def, 0xff9d3d);

  const ra = def.blocked[2];
  reactor(bd, ra.x + ra.w / 2, ra.z + ra.d / 2, 2.6, 4.6, 0xff9d3d);
  const rb = def.blocked[3];
  const bx = rb.x + rb.w / 2;
  const bz = rb.z + rb.d / 2;
  reactor(bd, bx, bz, 2.3, 3.0, 0x35f0ff);
  reactor(bd, bx - 3.2, bz, 0.9, 2.0, 0x7dff3d);
  reactor(bd, bx + 3.2, bz, 0.9, 2.0, 0x7dff3d);

  // охлаждающий канал + мост (blocked[4])
  const ch = def.blocked[4];
  const cx = ch.x + ch.w / 2;
  const cz = ch.z + ch.d / 2;
  const c = bd.group(0, 0, 0, 0, true);
  const metal = stdMat(0x2b3140, 0.8, 0.35);
  c.b.add(box(ch.w, 0.05, ch.d), glowMat(0x35c8ff, 1.5), cx, 0.03, cz);
  for (const s of [-1, 1]) c.b.add(box(ch.w, 0.32, 0.18), metal, cx, 0.16, cz + (s * ch.d) / 2);
  c.b.add(box(0.18, 0.32, ch.d), metal, ch.x, 0.16, cz);
  c.b.add(box(0.18, 0.32, ch.d), metal, ch.x + ch.w, 0.16, cz);
  const bz0 = BRIDGE.z0 + BRIDGE.ramp;
  const bz1 = BRIDGE.z1 - BRIDGE.ramp;
  const deckW = (BRIDGE.half + 0.1) * 2;
  const deck = stdMat(0x3a4152, 0.7, 0.4);
  c.b.add(box(deckW, 0.14, bz1 - bz0), deck, BRIDGE.x, BRIDGE.h - 0.07, (bz0 + bz1) / 2);
  const ang = Math.atan2(BRIDGE.h, BRIDGE.ramp);
  const rl = Math.hypot(BRIDGE.h, BRIDGE.ramp);
  c.b.add(box(deckW, 0.14, rl), deck, BRIDGE.x, BRIDGE.h / 2 - 0.07, BRIDGE.z0 + BRIDGE.ramp / 2, -ang);
  c.b.add(box(deckW, 0.14, rl), deck, BRIDGE.x, BRIDGE.h / 2 - 0.07, BRIDGE.z1 - BRIDGE.ramp / 2, ang);
  for (const s of [-1, 1]) {
    c.b.add(box(0.08, 0.34, bz1 - bz0), glowMat(0xffd04a, 2.4), BRIDGE.x + s * (BRIDGE.half + 0.05), BRIDGE.h + 0.17, (bz0 + bz1) / 2);
  }

  // трубы, дымовые трубы, ящики за пределами поля
  const env = bd.group(0, 0, 0, 0, false);
  const pipe = stdMat(0x3a4152, 0.8, 0.35);
  bd.col(0, -25.3, 52, 4.6, 5);
  for (let i = 0; i < 3; i++) {
    env.b.add(cyl(0.6, 0.6, 52, 12), pipe, 0, 1.2 + i * 1.3, -23.5 - i * 1.6, 0, 0, HP);
  }
  for (let x = -18; x <= 18; x += 9) {
    env.b.add(cyl(1.0, 1.3, 9 + hash(x + 3) * 4, 12), pipe, x, 5, -28);
    env.b.add(tor(1.05, 0.08, 20), glowMat(0xff9d3d, 3), x, 9.2, -28, HP);
  }
  for (let i = 0; i < 14; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const x = 25 * side + hash(i) * 3;
    const z = -22 + i * 3.4;
    env.b.add(box(1.6, 1.4, 1.6), stdMat(0x4a3a24, 0.3, 0.6), x, 0.7, z, 0, hash(i + 9) * 3);
  }
  for (const [x, z] of [
    [-24.5, -21],
    [24.5, -21],
    [-24.5, 21],
    [24.5, 21],
  ]) {
    env.b.add(cyl(0.35, 0.45, 3.2, 8), pipe, x, 1.6, z);
    env.b.add(tor(0.5, 0.06, 16), glowMat(0xff9d3d, 3), x, 3.2, z, HP);
  }
}

// ───────────── публичный API ─────────────
export function buildMap(id: MapId): BuiltMap {
  const def = MAPS[id];
  const bd = new Build();
  let heightAt = (_x: number, _z: number): number => 0;
  let background = 0x0b0620;
  let lighting: LightingPreset = 'day';
  let spawn = { x: 4.5, z: 15.5, heading: Math.PI };

  if (id === 'toilet_city') {
    buildNeonCity(bd, def);
    background = 0xffb27a;
    lighting = 'sunset';
  } else {
    buildReactorHq(bd, def);
    background = 0xbfe6ff;
    lighting = 'day';
    spawn = { x: -9, z: 10.5, heading: Math.PI };
    heightAt = (x: number, z: number): number => {
      if (Math.abs(x - BRIDGE.x) > BRIDGE.half + 0.4 || z < BRIDGE.z0 || z > BRIDGE.z1) return 0;
      const k = Math.min(z - BRIDGE.z0, BRIDGE.z1 - z) / BRIDGE.ramp;
      return BRIDGE.h * (k >= 1 ? 1 : k);
    };
  }
  bd.finish();

  return {
    root: bd.root,
    background,
    lighting,
    colliders: bd.colliders,
    spawn,
    bound: 24.5,
    heightAt,
    update(dt: number, elapsed: number): void {
      for (let i = 0; i < bd.spins.length; i++) {
        const s = bd.spins[i];
        if (s.axis === 0) s.obj.rotation.x += s.speed * dt;
        else if (s.axis === 1) s.obj.rotation.y += s.speed * dt;
        else s.obj.rotation.z += s.speed * dt;
      }
      for (let i = 0; i < bd.pulses.length; i++) {
        const p = bd.pulses[i];
        const k = 1 + p.amp * Math.sin(elapsed * p.speed + p.phase);
        p.obj.scale.set(k, k, k);
      }
    },
    dispose(): void {
      disposeGeometries(bd.root);
      for (const d of bd.disposables) d.dispose();
      bd.root.removeFromParent();
    },
  };
}
