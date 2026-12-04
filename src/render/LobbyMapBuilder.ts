import * as THREE from 'three/webgpu';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';
import type { ColliderBox } from './PlayerController';
import { getSummonStock } from '../core/data/units';
import type { MapId } from '../core/types';
import {
  PAVE_K,
  asphaltTexture,
  barkTexture,
  brickTexture,
  closedBoardTexture,
  concreteTexture,
  crateTexture,
  drawPodLabel,
  drawSummonBoard,
  drawSummonTitle,
  endlessBoardTexture,
  endlessHeaderTexture,
  foliageTexture,
  grassTexture,
  hash,
  leaderboardTexture,
  mapBoardTexture,
  metalTexture,
  pavingTexture,
  POD_MAX_PLAYERS,
  portalPadTexture,
  portalVortexTexture,
  roofTexture,
  signTexture,
  stoneTexture,
  windowGlassTexture,
  woodTexture,
} from './LobbyTextures';

/**
 * LobbyMapBuilder — 3D-площадь лобби в масштабе 1:1 с оригиналом (эталон роста H = 2.40).
 * Структура и координаты зафиксированы; все статические меши добавляются до единственного stat.build().
 */

export type ZoneKind = 'summon' | 'match' | 'afk' | 'trading' | 'soon';

export interface LobbyZone {
  id: string;
  kind: ZoneKind;
  title: string;
  x: number;
  y: number;
  z: number;
  r: number;
  mapId?: MapId;
  endless?: boolean;
  exit?: { x: number; z: number; heading: number };
  soonTitle?: string;
  pod?: boolean;
}

export interface BuiltLobby {
  root: THREE.Group;
  heightAt: (x: number, z: number) => number;
  colliders: ColliderBox[];
  spawn: { x: number; z: number; heading: number };
  bound: number;
  zones: LobbyZone[];
  setActiveZone(id: string | null): void;
  setPodState(zoneId: string | null, countdown?: number, players?: number): void;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

// ───────────────────────── фиксированная сетка мира (H = 2.40) ─────────────────────────

const AREA_X = 176;
const AREA_Z = 176;
const HALF_X = AREA_X / 2; // 88
const HALF_Z = AREA_Z / 2; // 88
const BOUND = 87.0;

const STREET_W = 14.0;
const STREET_IN = 29.5;
const STREET_OUT = STREET_IN + STREET_W; // 43.5
const STREET_Z = STREET_IN + STREET_W / 2; // 36.5

const PLAZA_X0 = -44;
const PLAZA_X1 = 62;
const PLAZA_Z = 24.5;
const MON_X = 8;

const RAMP_X0 = -64;
const RAMP_L = 16;
const RAMP_H = 3.6;

const WALL_X0 = 81;
const WALL_X1 = 88;
const WALL_H = 10.5;
const TUN_HW = STREET_W / 2; // 7.0
const TUN_H = 8.4;

const STAGE_CX = -51;
const STAGE_R = 9.5;
const STAGE_H = 1.6;
const SUMMON_X = -53;
const TEAL = 0x2cd8ff;

// плиток текстуры на метр (для texBox / scaleUV)
const STONE_K = 1 / 3.2;
const CONC_K = 1 / 4;
const WOOD_K = 1 / 3;
const METAL_K = 1 / 2;

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);

function texBox(w: number, h: number, d: number, k: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const dims: Array<[number, number]> = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * dims[f][0] * k, uv.getY(i) * dims[f][1] * k);
    }
  }
  return g;
}

/** Домножает UV на k (для ExtrudeGeometry, у которой UV заданы в метрах). Позиции не меняются. */
function scaleUV<T extends THREE.BufferGeometry>(g: T, k: number): T {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k);
  uv.needsUpdate = true;
  return g;
}

/** Цилиндр с UV в мировом масштабе камня (u — по окружности, v — по высоте). */
function stoneCyl(rt: number, rb: number, h: number, seg: number): THREE.CylinderGeometry {
  const g = cyl(rt, rb, h, seg);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nor = g.attributes.normal as THREE.BufferAttribute;
  // целое число плиток по окружности — без шва на стыке u = 0 / 1
  const ku = Math.max(1, Math.round(Math.PI * (rt + rb) * STONE_K));
  const kv = h * STONE_K;
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(nor.getY(i)) > 0.5) uv.setXY(i, pos.getX(i) * STONE_K, pos.getZ(i) * STONE_K); // торцы: планарная развёртка, без растяжения
    else uv.setXY(i, uv.getX(i) * ku, uv.getY(i) * kv);
  }
  uv.needsUpdate = true;
  return g;
}

/** Нормализует UV в 0..1 по их bounding box. Позиции не меняются. */
function normalizeUV<T extends THREE.BufferGeometry>(g: T): T {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (u < x0) x0 = u;
    if (u > x1) x1 = u;
    if (v < y0) y0 = v;
    if (v > y1) y1 = v;
  }
  const dx = x1 - x0 || 1;
  const dy = y1 - y0 || 1;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) - x0) / dx, (uv.getY(i) - y0) / dy);
  uv.needsUpdate = true;
  return g;
}

function archGeo(w: number, h: number, depth: number): THREE.ExtrudeGeometry {
  const r = w / 2;
  const s = new THREE.Shape();
  s.moveTo(-r, 0);
  s.lineTo(r, 0);
  s.lineTo(r, h);
  s.absarc(0, h, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10, steps: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Окно-арка с UV 0..1 (под windowGlassTexture). */
function windowGeo(w: number, h: number, depth: number): THREE.ExtrudeGeometry {
  return normalizeUV(archGeo(w, h, depth));
}

function gableGeo(len: number, dep: number, rh: number, ov: number): THREE.ExtrudeGeometry {
  const hw = dep / 2 + ov;
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  s.lineTo(0, rh);
  s.lineTo(-hw, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: len + ov * 2, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -(len / 2 + ov));
  return g;
}

function wedgeGeo(L: number, h0: number, h1: number, width: number): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(L, 0);
  s.lineTo(L, h1);
  s.lineTo(0, h0);
  s.lineTo(0, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -width / 2);
  return g;
}

/** Индекс радиальной грани (0..radial-1) для вершины по её углу. */
function radialIndex(x: number, z: number, radial: number): number {
  const a = Math.atan2(x, z);
  const i = Math.round((a / (Math.PI * 2)) * radial);
  return ((i % radial) + radial) % radial;
}

/**
 * Хвойный ярус: 10-гранный конус, 3 высотных сегмента (60 треугольников).
 * Нижний край зубчатый (чередование радиуса, кончики провисают), средние кольца волнистые,
 * центр яруса смещён по x/z и повёрнут. Нормали пересчитаны, UV под foliageTexture
 * (плотность хвои одинакова у ярусов разного радиуса).
 */
function firTierGeo(r: number, hh: number, ox: number, oz: number, rot: number): THREE.ConeGeometry {
  const radial = 10;
  const g = new THREE.ConeGeometry(r, hh, radial, 3);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const rho = Math.hypot(x, z);
    if (rho < 1e-6) continue;
    const t = (pos.getY(i) + hh / 2) / hh;
    const even = radialIndex(x, z, radial) % 2 === 0;
    let k = 1;
    let dy = 0;
    if (t < 0.01) {
      k = even ? 1.12 : 0.8;
      dy = even ? -0.1 * hh : 0.04 * hh;
    } else if (t < 0.99) {
      k = even ? 1.05 : 0.93;
    }
    pos.setXYZ(i, x * k, pos.getY(i) + dy, z * k);
  }
  g.rotateY(rot);
  g.translate(ox, 0, oz);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // foliageTexture(3, 2): по окружности должно укладываться целое число плиток (3·us — целое), иначе виден шов
  const us = Math.max(1, Math.round((3 * r) / 1.65)) / 3;
  const vs = hh / 2.2;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * us, uv.getY(i) * vs);
  g.computeVertexNormals();
  return g;
}

/** Ствол: конус с расширением у корня и «корневым воротником» (8 граней, 3 сегмента, 64 треугольника). */
function firTrunkGeo(): THREE.CylinderGeometry {
  const radial = 8;
  const g = new THREE.CylinderGeometry(0.2, 0.3, 1.5, radial, 3);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const rho = Math.hypot(x, z);
    if (rho < 1e-6) continue;
    const t = (pos.getY(i) + 0.75) / 1.5;
    const even = radialIndex(x, z, radial) % 2 === 0;
    let k = 1;
    if (t < 0.01) k = even ? 1.55 : 1.3;
    else if (t < 0.4) k = 1.1;
    pos.setXYZ(i, x * k, pos.getY(i), z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** Ручное слияние геометрий (position/normal/uv/color + index) без addons. Входные геометрии освобождаются. */
function mergeGeo(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const names = ['position', 'normal', 'uv', 'color'].filter((n) => list.every((g) => g.attributes[n] !== undefined));
  let vTotal = 0;
  let iTotal = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    vTotal += c;
    iTotal += g.index ? g.index.count : c;
  }
  const out = new THREE.BufferGeometry();
  for (const n of names) {
    const size = list[0].attributes[n].itemSize;
    const arr = new Float32Array(vTotal * size);
    let off = 0;
    for (const g of list) {
      const a = g.attributes[n] as THREE.BufferAttribute;
      for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) arr[off++] = a.getComponent(i, c);
    }
    out.setAttribute(n, new THREE.BufferAttribute(arr, size));
  }
  const idx = vTotal < 65536 ? new Uint16Array(iTotal) : new Uint32Array(iTotal);
  let io = 0;
  let base = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.getX(i) + base;
    else for (let i = 0; i < c; i++) idx[io++] = i + base;
    base += c;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  for (const g of list) g.dispose();
  return out;
}

/** Сглаженные нормали: вершины с одинаковой позицией усредняют нормали соседних граней. */
function smoothNormals(g: THREE.BufferGeometry): void {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const idx = g.index as THREE.BufferAttribute;
  const key = (i: number): string => `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
  const acc = new Map<string, [number, number, number]>();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let t = 0; t < idx.count; t += 3) {
    const i0 = idx.getX(t);
    const i1 = idx.getX(t + 1);
    const i2 = idx.getX(t + 2);
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1).sub(a);
    c.fromBufferAttribute(pos, i2).sub(a);
    b.cross(c);
    for (const i of [i0, i1, i2]) {
      const k = key(i);
      const v = acc.get(k);
      if (v) {
        v[0] += b.x;
        v[1] += b.y;
        v[2] += b.z;
      } else acc.set(k, [b.x, b.y, b.z]);
    }
  }
  const nor = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const v = acc.get(key(i)) ?? [0, 1, 0];
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    nor[i * 3] = v[0] / len;
    nor[i * 3 + 1] = v[1] / len;
    nor[i * 3 + 2] = v[2] / len;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
}

/**
 * Куст: 3 пересекающихся, смещённых IcosahedronGeometry(r, 1) (по 80 треугольников = 240) с мягким
 * детерминированным шумом вершин, слитые в одну геометрию, нормали сглажены.
 */
function bushGeo(): THREE.BufferGeometry {
  const blobs: Array<[number, number, number, number, number]> = [
    [0.82, 0.0, 0.05, 0.0, 1],
    [0.55, 0.38, -0.08, 0.12, 2],
    [0.5, -0.35, -0.05, -0.25, 3],
  ];
  const parts = blobs.map(([r, bx, by, bz, seed]) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const n = hash(Math.round((x / r) * 50) * 131 + Math.round((y / r) * 50) * 37 + Math.round((z / r) * 50) * 17 + seed * 101);
      const k = 1 + (n - 0.5) * 0.2;
      pos.setXYZ(i, x * k, y * k, z * k);
    }
    g.translate(bx, by, bz);
    return g;
  });
  const merged = mergeGeo(parts);
  smoothNormals(merged);
  return merged;
}

/** Плоский ромб-лист/лепесток длиной len вдоль +x: 2 треугольника сверху и 2 снизу (4 всего), нормали по граням. */
function diamondGeo(len: number, wid: number): THREE.BufferGeometry {
  const base = [0, 0, 0];
  const left = [len * 0.45, 0, -wid / 2];
  const tip = [len, 0, 0];
  const right = [len * 0.45, 0, wid / 2];
  const verts = [...base, ...tip, ...left, ...base, ...right, ...tip, ...base, ...left, ...tip, ...base, ...tip, ...right];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(24), 2));
  g.computeVertexNormals();
  return g;
}

function paintGeo(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/**
 * Цветок, меш 1: ножка (10 тр.) + 2 листика (8) + сердцевина (20) = 38 треугольников, цвета в vertexColors.
 * Геометрия заранее компенсирует прежнюю матрицу экземпляра (y = POD_TOP + 0.22, масштаб y 0.7),
 * поэтому основание цветка стоит ровно на POD_TOP.
 */
function flowerStemGeo(): THREE.BufferGeometry {
  const stem = new THREE.CylinderGeometry(0.018, 0.024, 0.45, 5, 1, true);
  stem.translate(0, 0.225, 0);
  const leaves = [0, 1].map((k) => {
    const g = diamondGeo(0.2, 0.09);
    g.translate(0.02, 0, 0);
    g.rotateZ(0.6);
    g.rotateY(1.1 + k * Math.PI);
    g.translate(0, 0.12 + k * 0.12, 0);
    return paintGeo(g, 0x4cae38);
  });
  const core = new THREE.IcosahedronGeometry(0.055, 0);
  core.scale(1, 0.7, 1);
  core.translate(0, 0.46, 0);
  const g = mergeGeo([paintGeo(stem, 0x3a8f2e), ...leaves, paintGeo(core, 0xe8a31a)]);
  g.translate(0, -0.22, 0);
  g.scale(1, 1 / 0.7, 1);
  return g;
}

/** Цветок, меш 2: венчик из 5 лепестков (по 4 треугольника, 20 всего); цвет через instanceColor. */
function flowerPetalsGeo(): THREE.BufferGeometry {
  const petals: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const g = diamondGeo(0.17, 0.12);
    g.translate(0.025, 0, 0);
    g.rotateZ(0.28);
    g.rotateY((i * Math.PI * 2) / 5);
    g.translate(0, 0.45, 0);
    petals.push(g);
  }
  const g = mergeGeo(petals);
  g.translate(0, -0.22, 0);
  g.scale(1, 1 / 0.7, 1);
  return g;
}

// ───────────────────────── сборка лобби ─────────────────────────

type Face = '+x' | '-x' | '+z' | '-z';

interface Ring {
  mesh: THREE.Mesh;
  id: string;
  s: number;
}

interface Pulse {
  mat: THREE.MeshStandardNodeMaterial;
  base: number;
  amp: number;
  phase: number;
}

interface Pod {
  idx: number; // индекс экземпляра рамки в frameGreen / frameRed
  fx: number;
  fy: number;
  fz: number;
  tex: THREE.CanvasTexture; // атлас подписей блока (4 кабинки)
  g: CanvasRenderingContext2D | null;
  ox: number; // смещение ячейки подписи в атласе, px
  title: string;
  endless: boolean;
  cd: number;
  pl: number;
}

interface LabelAtlas {
  tex: THREE.CanvasTexture;
  g: CanvasRenderingContext2D | null;
  mat: THREE.MeshBasicNodeMaterial;
  parts: THREE.BufferGeometry[];
}

interface BlockSpec {
  key: string;
  title: string;
  cx: number;
  sz: 1 | -1;
  kind: ZoneKind;
  mapId?: MapId;
  endless?: boolean;
  soonTitle?: string;
  board: THREE.CanvasTexture;
  neon: number;
}

export function buildLobby(): BuiltLobby {
  const root = new THREE.Group();
  const colliders: ColliderBox[] = [];
  const textures: THREE.Texture[] = [];
  const ownMats: THREE.Material[] = [];
  const zones: LobbyZone[] = [];
  const rings: Ring[] = [];
  const vortices: THREE.Mesh[] = [];
  const woofers: THREE.Mesh[] = [];
  const pulses: Pulse[] = [];
  const pods: Pod[] = [];
  const podById = new Map<string, Pod>();
  let activeId: string | null = null;
  let lastSec = -1;

  const addCollider = (cx: number, cz: number, w: number, d: number, y0: number, y1: number): void => {
    colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minY: y0, maxY: y1, minZ: cz - d / 2, maxZ: cz + d / 2 });
  };

  const texMat = (tex: THREE.CanvasTexture, roughness = 0.88): THREE.MeshStandardNodeMaterial => {
    textures.push(tex);
    const m = new THREE.MeshStandardNodeMaterial({ map: tex, roughness, metalness: 0 });
    ownMats.push(m);
    return m;
  };

  const stat = new GeoBatch();

  const block = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    y0: number,
    y1: number,
    mat: THREE.Material,
    collide = true,
  ): void => {
    const w = x1 - x0;
    const d = z1 - z0;
    stat.add(box(w, y1 - y0, d), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    if (collide) addCollider((x0 + x1) / 2, (z0 + z1) / 2, w, d, y0, y1);
  };

  const tblock = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    y0: number,
    y1: number,
    mat: THREE.Material,
    k: number,
    collide = true,
  ): void => {
    const w = x1 - x0;
    const d = z1 - z0;
    stat.add(texBox(w, y1 - y0, d, k), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    if (collide) addCollider((x0 + x1) / 2, (z0 + z1) / 2, w, d, y0, y1);
  };

  // ───── материалы ─────
  const stoneMat = texMat(stoneTexture(), 0.8);
  const concreteMat = texMat(concreteTexture(), 0.9);
  const woodMat = texMat(woodTexture(), 0.84);
  const metalTex = metalTexture();
  const metalMat = texMat(metalTex, 0.65); // зелёный металл контейнеров (color задаёт цвет)
  metalMat.color.set(0x229e3b);
  metalMat.metalness = 0.15;
  const speakerMat = texMat(metalTex, 0.45); // корпуса колонок: тёмный color + текстура металла
  textures.pop(); // metalTex уже зарегистрирована первым texMat
  speakerMat.color.set(0x232a3a);
  speakerMat.metalness = 0.55;
  // тёплое насыщенное золото (без белого пересвета от IBL неба)
  const gold = stdMat(0xe59c14, 0.32, 0.44);
  const pole = stdMat(0x282c3a, 0.5, 0.5);
  const steelMat = stdMat(0x8a93a3, 0.75, 0.38);
  const darkMat = stdMat(0x0c0d14, 0, 0.95);
  const darkTile = stdMat(0x2d314c, 0, 0.85);
  const whiteTile = stdMat(0xe5e6f0, 0, 0.78);
  const windowGlassTex = windowGlassTexture();
  textures.push(windowGlassTex);
  const windowGlass = new THREE.MeshStandardNodeMaterial({
    map: windowGlassTex,
    color: 0xf2ffff,
    emissive: 0x2299aa,
    emissiveIntensity: 0.3,
    roughness: 0.2,
    metalness: 0.15,
  });
  ownMats.push(windowGlass);

  const walkMat = texMat(pavingTexture(230, 14, 62, 1, 1, 54), 0.9);
  const terraceMat = texMat(pavingTexture(231, 14, 69, 1, 1, 61), 0.9);
  const bedGrassMat = texMat(grassTexture('#3e9f3a', 1), 1);

  // ───── земля ─────
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(AREA_X, AREA_Z),
    texMat(pavingTexture(230, 14, 60, AREA_X * PAVE_K, AREA_Z * PAVE_K, 52), 0.92),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  const plazaW = PLAZA_X1 - PLAZA_X0;
  const plazaD = PLAZA_Z * 2;
  const plaza = new THREE.Mesh(
    new THREE.PlaneGeometry(plazaW, plazaD),
    texMat(pavingTexture(230, 14, 63, plazaW * PAVE_K, plazaD * PAVE_K, 55), 0.9),
  );
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.set((PLAZA_X0 + PLAZA_X1) / 2, 0.015, 0);
  plaza.receiveShadow = true;
  root.add(plaza);

  const streetLen = HALF_X - RAMP_X0;
  const asphaltMat = texMat(asphaltTexture(streetLen / 18), 0.9);
  for (const sz of [-1, 1]) {
    const street = new THREE.Mesh(new THREE.PlaneGeometry(streetLen, STREET_W), asphaltMat);
    street.rotation.x = -Math.PI / 2;
    street.position.set((RAMP_X0 + HALF_X) / 2, 0.02, sz * STREET_Z);
    street.receiveShadow = true;
    root.add(street);
  }

  const lawnMat = texMat(grassTexture('#479f42', 14), 1);
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(520, 520), lawnMat);
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.06;
  lawn.receiveShadow = true;
  root.add(lawn);

  const perT = 1.0;
  stat.add(texBox(AREA_X + perT * 2, 0.45, perT, STONE_K), stoneMat, 0, 0.225, -HALF_Z - perT / 2);
  stat.add(texBox(AREA_X + perT * 2, 0.45, perT, STONE_K), stoneMat, 0, 0.225, HALF_Z + perT / 2);
  stat.add(texBox(perT, 0.45, AREA_Z, STONE_K), stoneMat, -HALF_X - perT / 2, 0.225, 0);
  stat.add(texBox(perT, 0.45, AREA_Z, STONE_K), stoneMat, HALF_X + perT / 2, 0.225, 0);

  tblock(-HALF_X, WALL_X0, STREET_OUT, 62.0, 0, 0.22, walkMat, PAVE_K);
  tblock(-HALF_X, WALL_X0, -62.0, -STREET_OUT, 0, 0.22, walkMat, PAVE_K);

  tblock(-67, WALL_X0, PLAZA_Z, STREET_IN, 0, 0.22, walkMat, PAVE_K);
  tblock(-67, WALL_X0, -STREET_IN, -PLAZA_Z, 0, 0.22, walkMat, PAVE_K);

  const CURB_W = 0.85;
  const CURB_TOP = 0.34;
  tblock(RAMP_X0, WALL_X0, STREET_IN - CURB_W, STREET_IN, 0.22, CURB_TOP, stoneMat, STONE_K, false);
  tblock(RAMP_X0, WALL_X0, -STREET_IN, -STREET_IN + CURB_W, 0.22, CURB_TOP, stoneMat, STONE_K, false);
  tblock(RAMP_X0, WALL_X0, STREET_OUT, STREET_OUT + CURB_W, 0.22, CURB_TOP, stoneMat, STONE_K, false);
  tblock(RAMP_X0, WALL_X0, -STREET_OUT - CURB_W, -STREET_OUT, 0.22, CURB_TOP, stoneMat, STONE_K, false);

  const jerseyBarrier = (x: number, z: number, ry = 0): void => {
    const len = 3.8;
    stat.add(texBox(1.0, 0.45, len, CONC_K), concreteMat, x, 0.225, z, 0, ry, 0);
    stat.add(texBox(0.55, 0.7, len, CONC_K), concreteMat, x, 0.8, z, 0, ry, 0);
    const cos = Math.abs(Math.cos(ry));
    const sin = Math.abs(Math.sin(ry));
    const bw = 1.0 * cos + len * sin;
    const bd = len * cos + 1.0 * sin;
    addCollider(x, z, bw, bd, 0, 1.15);
  };

  // оливковые столбики по пояс (1.05 ед.)
  const bollardXs: number[] = [];
  for (let x = -60; x <= 75; x += 4.5) bollardXs.push(x);
  const bollardZ = 28.0;
  const BOLLARD_R = 0.24;
  const BOLLARD_H = 1.05;
  const bollardMesh = new THREE.InstancedMesh(
    new THREE.CapsuleGeometry(BOLLARD_R, BOLLARD_H - BOLLARD_R * 2, 4, 12),
    stdMat(0x999138, 0.04, 0.82),
    bollardXs.length * 2,
  );

  // ───── ящики, стеллажи, контейнеры ─────
  const crateMat = texMat(crateTexture());
  const CRATE = 2.1;
  const crateAt = (x: number, y0: number, z: number): void => {
    stat.add(box(CRATE, CRATE, CRATE), crateMat, x, y0 + CRATE / 2, z);
    addCollider(x, z, CRATE, CRATE, y0, y0 + CRATE);
  };
  const crateStack = (x: number, z: number, n: number, y0 = 0): void => {
    if (n === 1) {
      crateAt(x, y0, z);
      return;
    }
    crateAt(x - CRATE * 0.52, y0, z);
    crateAt(x + CRATE * 0.52, y0, z);
    if (n >= 3) crateAt(x, y0 + CRATE, z);
  };
  const shelf = (x: number, z: number, y0: number, w = 5.4, d = 1.8): void => {
    const h = 4.2;
    for (const px of [-w / 2 + 0.12, w / 2 - 0.12]) {
      for (const pz of [-d / 2 + 0.12, d / 2 - 0.12]) stat.add(texBox(0.22, h, 0.22, WOOD_K), woodMat, x + px, y0 + h / 2, z + pz);
    }
    for (const py of [0.22, 1.7, 3.15, 4.1]) stat.add(texBox(w, 0.12, d, WOOD_K), woodMat, x, y0 + py, z);
    stat.add(box(1.3, 1.3, 1.3), crateMat, x - w * 0.28, y0 + 0.94, z);
    stat.add(box(1.3, 1.3, 1.3), crateMat, x + w * 0.1, y0 + 0.94, z);
    stat.add(box(1.15, 1.15, 1.15), crateMat, x + w * 0.28, y0 + 2.34, z);
    addCollider(x, z, w, d, y0, y0 + h);
  };

  const dumpster = (x: number, z: number, y0 = 0): void => {
    tblock(x - 2.2, x + 2.2, z - 1.1, z + 1.1, y0, y0 + 2.3, metalMat, METAL_K);
    stat.add(texBox(4.55, 0.18, 2.35, METAL_K), metalMat, x, y0 + 2.39, z);
    for (let k = -3; k <= 3; k++) stat.add(texBox(0.14, 2.0, 2.28, METAL_K), metalMat, x + k * 0.62, y0 + 1.15, z);
  };

  // ───── ёлки ─────
  const treeSpots: Array<[number, number, number, number]> = [];
  const addTree = (x: number, z: number, hScale: number, y0: number, collide = true): void => {
    treeSpots.push([x, z, hScale, y0]);
    if (collide) addCollider(x, z, 0.7 * hScale, 0.7 * hScale, y0, y0 + 5.2 * hScale);
  };

  // ───── 4 угловые клумбы площади (у порталов AFK и Trading ближний угол без ёлки!) ─────
  const BED_W = 14;
  const BED_D = 9;
  const BED_TOP = 0.42;
  const GRASS_TOP = 0.34;
  const bed = (bx: number, bz: number, index: number): void => {
    const ix = bx < MON_X ? 1 : -1;
    const sz = bz > 0 ? 1 : -1;
    const x0 = bx - BED_W / 2;
    const x1 = bx + BED_W / 2;
    const z0 = bz - BED_D / 2;
    const z1 = bz + BED_D / 2;
    stat.add(box(BED_W - 0.8, GRASS_TOP, BED_D - 0.8), bedGrassMat, bx, GRASS_TOP / 2, bz);
    tblock(x0, x1, z1 - 0.45, z1, 0, BED_TOP, stoneMat, STONE_K, false);
    tblock(x0, x1, z0, z0 + 0.45, 0, BED_TOP, stoneMat, STONE_K, false);
    tblock(x0, x0 + 0.45, z0, z1, 0, BED_TOP, stoneMat, STONE_K, false);
    tblock(x1 - 0.45, x1, z0, z1, 0, BED_TOP, stoneMat, STONE_K, false);
    addCollider(bx, bz, BED_W, BED_D, 0, BED_TOP);

    const px = (lx: number): number => bx + ix * lx;
    const pz = (lz: number): number => bz + sz * lz;
    addTree(px(-5.0), pz(2.2), 1.0 + hash(index * 5 + 1) * 0.25, GRASS_TOP);
    addTree(px(-2.2), pz(2.6), 0.9 + hash(index * 5 + 2) * 0.25, GRASS_TOP);
    addTree(px(-5.2), pz(-1.8), 0.95 + hash(index * 5 + 3) * 0.25, GRASS_TOP);
    // северные клумбы (index 0 и 2) рядом с порталами AFK/Trading оставляют ближний к порталу угол открытым
    if (index === 1 || index === 3) addTree(px(4.8), pz(2.2), 0.9 + hash(index * 5 + 4) * 0.2, GRASS_TOP);
    shelf(px(-0.6), pz(-1.5), GRASS_TOP);
    crateStack(px(4.2), pz(-2.0), 3, GRASS_TOP);
  };
  bed(-32, 18.5, 0);
  bed(-32, -18.5, 1);
  bed(46, 18.5, 2);
  bed(46, -18.5, 3);

  crateStack(-22, -19.5, 3);
  crateStack(-21, 20.0, 2);
  crateStack(28, 19.5, 3);
  crateStack(30, -19.5, 2);
  crateStack(56, 0, 3);
  crateStack(-60.5, -26.5, 3, 0.22);
  crateStack(-60.5, 26.5, 2, 0.22);
  crateStack(-21, -46.2, 3, 0.22);
  crateStack(27, -46.2, 2, 0.22);
  crateStack(-21, 46.2, 2, 0.22);
  crateStack(29, 46.2, 3, 0.22);

  dumpster(-42, -26.2, 0.22);
  dumpster(-42, 26.2, 0.22);
  dumpster(58, -26.2, 0.22);
  dumpster(58, 26.2, 0.22);
  dumpster(-27, -46.0, 0.22);
  dumpster(33, 46.0, 0.22);

  // ───── центральная терраса и монумент ─────
  tblock(MON_X - 18, MON_X + 18, -15, 15, 0, 0.35, terraceMat, PAVE_K);
  tblock(MON_X - 14, MON_X + 14, -11, 11, 0.35, 0.70, terraceMat, PAVE_K);
  const ringO = 5.8;
  const ringT = 0.6;
  block(MON_X - ringO, MON_X + ringO, -ringO, -ringO + ringT, 0.70, 0.74, darkTile, false);
  block(MON_X - ringO, MON_X + ringO, ringO - ringT, ringO, 0.70, 0.74, darkTile, false);
  block(MON_X - ringO, MON_X - ringO + ringT, -ringO, ringO, 0.70, 0.74, darkTile, false);
  block(MON_X + ringO - ringT, MON_X + ringO, -ringO, ringO, 0.70, 0.74, darkTile, false);

  tblock(MON_X - 3.6, MON_X + 3.6, -3.6, 3.6, 0.70, 1.10, stoneMat, STONE_K);
  tblock(MON_X - 2.8, MON_X + 2.8, -2.8, 2.8, 1.10, 1.50, stoneMat, STONE_K);
  tblock(MON_X - 2.0, MON_X + 2.0, -2.0, 2.0, 1.50, 1.85, stoneMat, STONE_K);
  stat.add(texBox(2.1, 4.8, 2.1, STONE_K), stoneMat, MON_X, 1.85 + 2.4, 0);
  stat.add(box(2.6, 0.22, 2.6), gold, MON_X, 6.45, 0);
  stat.add(texBox(3.0, 0.45, 3.0, STONE_K), stoneMat, MON_X, 7.175, 0);
  addCollider(MON_X, 0, 2.2, 2.2, 1.85, 7.4);

  // табличка-барельеф на лицевой (-z, к спавну) грани постамента
  const plqY = 3.6;
  const plqZ = -1.05;
  stat.add(box(1.5, 1.0, 0.06), gold, MON_X, plqY, plqZ - 0.03);
  stat.add(box(1.7, 0.1, 0.1), gold, MON_X, plqY + 0.55, plqZ - 0.05);
  stat.add(box(1.7, 0.1, 0.1), gold, MON_X, plqY - 0.55, plqZ - 0.05);
  stat.add(box(0.1, 1.0, 0.1), gold, MON_X - 0.8, plqY, plqZ - 0.05);
  stat.add(box(0.1, 1.0, 0.1), gold, MON_X + 0.8, plqY, plqZ - 0.05);
  for (let r = 0; r < 5; r++) {
    const ang = (r * Math.PI * 2) / 5;
    stat.add(box(0.15, 0.42, 0.06), gold, MON_X - Math.sin(ang) * 0.17, plqY + Math.cos(ang) * 0.17, plqZ - 0.09, 0, 0, ang);
  }

  const statue = new THREE.Group();
  const sg = new GeoBatch();
  sg.add(cyl(0.85, 0.55, 0.9, 20), gold, 0, 0.45, -0.3, 0, 0, 0, 1, 1, 1.3);
  sg.add(new THREE.TorusGeometry(0.82, 0.1, 8, 24), gold, 0, 0.95, -0.3, Math.PI / 2, 0, 0, 1, 1.3, 1);
  sg.add(box(1.7, 1.4, 0.7), gold, 0, 1.15, 0.8);
  sg.add(box(1.85, 0.14, 0.85), gold, 0, 1.92, 0.8);
  sg.add(cyl(0.1, 0.1, 0.25, 8), gold, 1.0, 1.7, 0.8, 0, 0, Math.PI / 2);
  for (const sx of [-1, 1]) {
    sg.add(box(0.34, 0.34, 1.2), gold, sx * 0.55, 1.15, -0.5, 0, -sx * 0.3, 0);
    sg.add(box(0.32, 1.1, 0.32), gold, sx * 0.85, 0.6, -1.0);
    sg.add(box(0.4, 0.2, 0.7), gold, sx * 0.85, 0.1, -1.2);
    sg.add(box(0.3, 1.2, 0.3), gold, sx * 0.7, 2.0, -0.1, -0.6, 0, 0);
  }
  sg.add(box(1.0, 0.4, 0.8), gold, 0, 1.2, 0.0);
  sg.add(box(1.0, 1.5, 0.6), gold, 0, 2.05, 0.2);
  sg.add(box(0.18, 1.0, 0.05), gold, 0, 2.1, -0.12);
  sg.add(box(1.1, 0.85, 1.0), gold, 0, 3.3, 0.2);
  sg.add(cyl(0.32, 0.32, 0.55, 14), gold, 0, 3.3, -0.55, Math.PI / 2, 0, 0);
  sg.add(new THREE.TorusGeometry(0.34, 0.06, 8, 16), gold, 0, 3.3, -0.84);
  sg.add(box(0.5, 0.25, 0.5), gold, 0, 3.85, 0.3);
  sg.add(cyl(0.04, 0.04, 0.5, 6), gold, 0.4, 3.95, 0.2);
  sg.build(statue, true, false);
  statue.scale.setScalar(1.35);
  statue.position.set(MON_X, 7.4, 0);
  root.add(statue);

  // ───── уличные фонари ─────
  const lampSpots: Array<[number, number]> = [
    [-22, 26.2],
    [10, 26.2],
    [42, 26.2],
    [-22, -26.2],
    [10, -26.2],
    [42, -26.2],
    [-58, 45.2],
    [-16, 45.2],
    [28, 45.2],
    [72, 45.2],
    [-58, -45.2],
    [-16, -45.2],
    [28, -45.2],
    [72, -45.2],
  ];
  const lampGlow = glowMat(0xfff2c0, 1.4);
  // дуга подкоса консоли (локальные x от столба, y от основания)
  const LAMP_ARC: Array<[number, number]> = [
    [0.1, 7.1],
    [0.32, 7.7],
    [0.65, 8.1],
    [0.98, 8.28],
  ];
  for (const [x, z] of lampSpots) {
    const base = 0.22;
    // ступенчатое чугунное основание (3 ступени, 8 граней)
    stat.add(cyl(0.36, 0.4, 0.2, 8), pole, x, base + 0.1, z);
    stat.add(cyl(0.28, 0.34, 0.2, 8), pole, x, base + 0.3, z);
    stat.add(cyl(0.22, 0.27, 0.18, 8), pole, x, base + 0.49, z);
    stat.add(cyl(0.3, 0.3, 0.05, 8), pole, x, base + 0.4, z);
    // сужающийся столб, манжеты на стыках, навершие
    stat.add(cyl(0.12, 0.18, 7.82, 8), pole, x, base + 4.49, z);
    stat.add(cyl(0.23, 0.23, 0.14, 8), pole, x, base + 0.65, z);
    stat.add(cyl(0.2, 0.2, 0.12, 8), pole, x, base + 3.9, z);
    stat.add(cyl(0.1, 0.22, 0.3, 6), pole, x, base + 8.5, z);
    // консоль: балка + дуга из 3 сегментов + завиток-перемычка (вынос до x + 1.25)
    stat.add(box(0.96, 0.14, 0.14), pole, x + 0.58, base + 8.3, z);
    for (let k = 0; k < LAMP_ARC.length - 1; k++) {
      const [ax, ay] = LAMP_ARC[k];
      const [bx, by] = LAMP_ARC[k + 1];
      stat.add(box(Math.hypot(bx - ax, by - ay), 0.1, 0.1), pole, x + (ax + bx) / 2, base + (ay + by) / 2, z, 0, 0, Math.atan2(by - ay, bx - ax));
    }
    stat.add(new THREE.TorusGeometry(0.09, 0.02, 3, 6), pole, x + 0.5, base + 7.95, z);
    // шестигранный фонарь: центр свечения прежний (x + 1.25, base + 8.2, z)
    const lx = x + 1.25;
    const ly = base + 8.2;
    stat.add(cyl(0.28, 0.1, 0.18, 6), pole, lx, ly - 0.4, z);
    stat.add(cyl(0.25, 0.25, 0.62, 6), lampGlow, lx, ly, z);
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      stat.add(cyl(0.022, 0.022, 0.7, 3), pole, lx + Math.sin(a) * 0.27, ly, z + Math.cos(a) * 0.27);
    }
    stat.add(cyl(0.5, 0.5, 0.04, 6), pole, lx, ly + 0.37, z);
    stat.add(cyl(0.08, 0.46, 0.22, 6), pole, lx, ly + 0.46, z);
    stat.add(cyl(0, 0.06, 0.16, 4), pole, lx, ly + 0.65, z);
    addCollider(x, z, 0.45, 0.45, base, base + 8.4);
  }

  // ───── западные пологие пандусы + закрытые кирпичные торцы за ними ─────
  const rampWallMat = texMat(brickTexture(8, 34, 48), 0.9);
  for (const sz of [-1, 1]) {
    const zc = sz * STREET_Z;
    stat.add(scaleUV(wedgeGeo(RAMP_L, 0, RAMP_H, STREET_W), CONC_K), concreteMat, RAMP_X0, 0, zc, 0, Math.PI);
    tblock(-HALF_X, RAMP_X0 - RAMP_L, zc - STREET_W / 2, zc + STREET_W / 2, 0, RAMP_H, concreteMat, CONC_K);
    for (const side of [-1, 1]) {
      const zw = zc + side * (STREET_W / 2 + 0.35);
      stat.add(scaleUV(wedgeGeo(RAMP_L, 1.1, RAMP_H + 1.1, 0.7), CONC_K), concreteMat, RAMP_X0, 0, zw, 0, Math.PI);
      for (let i = 0; i < 4; i++) {
        const cx0 = RAMP_X0 - i * 4;
        const topY = RAMP_H * (((i + 1) * 4) / RAMP_L) + 1.1;
        colliders.push({ minX: cx0 - 4, maxX: cx0, minY: 0, maxY: topY, minZ: zw - 0.35, maxZ: zw + 0.35 });
      }
      tblock(-HALF_X, RAMP_X0 - RAMP_L, zw - 0.35, zw + 0.35, 0, RAMP_H + 1.1, concreteMat, CONC_K);
    }
    // глухой кирпичный фасад-торец за верхней площадкой пандуса (убирает вид на пустой газон)
    stat.add(texBox(1.8, 15.0, STREET_W + 1.4, 1 / 3.2), rampWallMat, -HALF_X + 0.5, RAMP_H + 7.5, zc);
    addCollider(-HALF_X + 0.5, zc, 1.8, STREET_W + 1.4, RAMP_H, RAMP_H + 15.0);
    stat.add(wedgeGeo(RAMP_L, 0.02, RAMP_H + 0.02, 0.25), whiteTile, RAMP_X0, 0, zc - 1.0, 0, Math.PI);
    stat.add(wedgeGeo(RAMP_L, 0.02, RAMP_H + 0.02, 0.25), whiteTile, RAMP_X0, 0, zc + 1.0, 0, Math.PI);
    // ящики наверху пандуса по бокам и бетонные отбойники у въезда
    crateStack(-83.5, zc - 4.6, 2, RAMP_H);
    crateStack(-83.5, zc + 4.6, 1, RAMP_H);
    jerseyBarrier(-62.5, zc - 3.2, 0.22);
    jerseyBarrier(-62.5, zc + 3.2, -0.22);
  }

  // ───── восточная эстакада с двумя широкими туннелями ─────
  const wallSeg = (z0: number, z1: number): void => tblock(WALL_X0, WALL_X1, z0, z1, 0, WALL_H, concreteMat, CONC_K);
  wallSeg(-HALF_Z, -(STREET_Z + TUN_HW));
  wallSeg(-(STREET_Z - TUN_HW), STREET_Z - TUN_HW);
  wallSeg(STREET_Z + TUN_HW, HALF_Z);
  for (const sz of [-1, 1]) {
    const zc = sz * STREET_Z;
    tblock(WALL_X0, WALL_X1, zc - TUN_HW, zc + TUN_HW, TUN_H, WALL_H, concreteMat, CONC_K, false);
    stat.add(box(WALL_X1 - WALL_X0 - 0.6, 0.08, TUN_HW * 2), darkMat, (WALL_X0 + WALL_X1) / 2 - 0.3, TUN_H - 0.04, zc);
    for (const side of [-1, 1]) {
      stat.add(box(WALL_X1 - WALL_X0 - 0.6, TUN_H, 0.08), darkMat, (WALL_X0 + WALL_X1) / 2 - 0.3, TUN_H / 2, zc + side * (TUN_HW - 0.04));
    }
    block(WALL_X1 - 0.8, WALL_X1, zc - TUN_HW, zc + TUN_HW, 0, TUN_H, darkMat);
    jerseyBarrier(76.5, zc - 8.6, 0);
    jerseyBarrier(76.5, zc + 8.6, 0);
  }
  stat.add(texBox(7.8, 0.55, AREA_Z, CONC_K), concreteMat, (WALL_X0 + WALL_X1) / 2 - 0.2, WALL_H + 0.275, 0);
  stat.add(texBox(0.65, 1.35, AREA_Z, CONC_K), concreteMat, WALL_X0 + 0.15, WALL_H + 1.2, 0);

  // ───── здания: панельно-кирпичные (мягкие пилястры, окна на торцах при sideWindows) + фахверк ─────
  const wallMats = [
    texMat(brickTexture(11, 32, 54), 0.9),
    rampWallMat,
    texMat(brickTexture(15, 28, 57), 0.9),
  ];
  const roofTerra = texMat(roofTexture(15, 50, 39), 0.82);
  const roofSlate = texMat(roofTexture(212, 24, 34), 0.82);
  // более мягкий серо-коричневый камень пилястр (без чёрных полос) и тёмное дерево для фахверка
  const pilasterMat = stdMat(0x826356, 0.04, 0.85);
  const frameWood = stdMat(0x6e4a38, 0.04, 0.82);
  const fachwerkTimber = stdMat(0x4f2e1c, 0, 0.82);
  const plaster = stdMat(0xdfccb0, 0, 0.85);
  const doorMat = stdMat(0x462613, 0, 0.82);
  const FH = 5.2;
  let bi = 0;

  type PutFn = (geo: THREE.BufferGeometry, mat: THREE.Material, a: number, y: number, u: number) => void;

  // водосточные трубы по углам фасада: воронка у карниза, кольцевые хомуты с кронштейнами каждые 1.2 м, колено у земли
  const downpipes = (put: PutFn, len: number, wallU: number, inset: number, topY: number): void => {
    const pu = wallU + 0.27;
    const shaftTop = topY - 0.3;
    const shaftBot = 0.32;
    for (const sa of [-1, 1]) {
      const a = sa * (len / 2 - inset);
      put(cyl(0.075, 0.075, shaftTop - shaftBot, 6), pole, a, (shaftTop + shaftBot) / 2, pu);
      put(cyl(0.16, 0.09, 0.3, 6), pole, a, topY - 0.15, pu);
      for (let y = 1.0; y < topY - 0.5; y += 1.2) {
        put(new THREE.CylinderGeometry(0.1, 0.1, 0.07, 6, 1, true), pole, a, y, pu); // кольцевой хомут
        put(box(0.06, 0.06, 0.2), pole, a, y, wallU + 0.1); // кронштейн к стене
      }
      const spout = cyl(0.075, 0.075, 0.5, 6);
      spout.rotateX(Math.PI / 2);
      put(spout, pole, a, shaftBot, pu + 0.25);
      put(cyl(0.1, 0.1, 0.1, 6), pole, a, 0.55, pu);
    }
  };

  // коньковая балка с выступом на торцах (0.3 м с каждой стороны от кровли)
  const ridgeBeam = (cx: number, cz: number, ridgeY: number, alongX: boolean, beamLen: number): void => {
    const half = beamLen / 2;
    stat.add(alongX ? box(beamLen, 0.5, 0.5) : box(0.5, 0.5, beamLen), fachwerkTimber, cx, ridgeY + 0.02, cz);
    for (const e of [-1, 1]) {
      stat.add(
        alongX ? box(0.2, 0.7, 0.7) : box(0.7, 0.7, 0.2),
        fachwerkTimber,
        cx + (alongX ? e * (half + 0.1) : 0),
        ridgeY + 0.02,
        cz + (alongX ? 0 : e * (half + 0.1)),
      );
    }
  };

  // филёнчатая дверь (4 филёнки), латунная ручка (стержень + шарик) и козырёк на двух кронштейнах
  const doorDetails = (put: PutFn, wallU: number, doorW: number, rectH: number): void => {
    const face = wallU + 0.18;
    const pw = doorW * 0.37;
    for (const ca of [-1, 1]) {
      put(box(pw, rectH * 0.4, 0.08), frameWood, ca * doorW * 0.235, 0.2 + rectH * 0.3, face + 0.03);
      put(box(pw, rectH * 0.3, 0.08), frameWood, ca * doorW * 0.235, 0.2 + rectH * 0.76, face + 0.03);
    }
    const ha = doorW * 0.36;
    const hy = 0.2 + rectH * 0.555;
    const stem = cyl(0.035, 0.035, 0.16, 6);
    stem.rotateX(Math.PI / 2);
    put(stem, gold, ha, hy, face + 0.08);
    put(new THREE.IcosahedronGeometry(0.07, 0), gold, ha, hy, face + 0.18);
    const cy = 4.95;
    const cw = doorW + 1.0;
    put(box(cw, 0.14, 1.5), fachwerkTimber, 0, cy, wallU + 0.7);
    const dy = 0.63;
    const du = 1.3;
    for (const sa of [-1, 1]) {
      const br = box(0.1, 0.1, Math.hypot(du, dy));
      br.rotateX(-Math.atan2(dy, du));
      put(br, fachwerkTimber, sa * (cw / 2 - 0.35), cy - 0.07 - dy / 2, wallU + du / 2);
    }
  };

  const building = (
    cx: number,
    cz: number,
    len: number,
    dep: number,
    face: Face,
    matIdx?: number,
    floorsOverride?: number,
    slateRoof = false,
    sideWindows = false,
  ): void => {
    const idx = bi++;
    const floors = floorsOverride ?? (idx % 2 === 0 ? 5 : 4);
    const h = floors * FH;
    const alongX = face === '+z' || face === '-z';
    const nx = face === '+x' ? 1 : face === '-x' ? -1 : 0;
    const nz = face === '+z' ? 1 : face === '-z' ? -1 : 0;
    const wx = alongX ? len : dep;
    const wz = alongX ? dep : len;
    const wallMat = wallMats[matIdx ?? idx % 3];
    const roofMat = slateRoof ? roofSlate : roofTerra;
    const px = (a: number, u: number): number => cx + (alongX ? a : nx * u);
    const pz = (a: number, u: number): number => cz + (alongX ? nz * u : a);
    const ry = face === '+z' ? 0 : face === '-z' ? Math.PI : face === '+x' ? Math.PI / 2 : -Math.PI / 2;
    const bw = (wa: number, hh: number, wu: number): THREE.BoxGeometry => (alongX ? box(wa, hh, wu) : box(wu, hh, wa));
    const put = (geo: THREE.BufferGeometry, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(geo, mat, px(a, u), y, pz(a, u), 0, ry, 0);
    };
    const putBox = (wa: number, hh: number, wu: number, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(bw(wa, hh, wu), mat, px(a, u), y, pz(a, u));
    };
    const putTBox = (wa: number, hh: number, wu: number, mat: THREE.Material, k: number, a: number, y: number, u: number): void => {
      stat.add(alongX ? texBox(wa, hh, wu, k) : texBox(wu, hh, wa, k), mat, px(a, u), y, pz(a, u));
    };

    stat.add(texBox(wx, h, wz, 1 / 3.2), wallMat, cx, h / 2, cz);
    addCollider(cx, cz, wx, wz, 0, h);
    stat.add(texBox(wx + 0.25, 0.85, wz + 0.25, STONE_K), stoneMat, cx, 0.425, cz);
    for (let f = 1; f < floors; f++) stat.add(texBox(wx + 0.36, 0.28, wz + 0.36, STONE_K), stoneMat, cx, f * FH, cz);
    stat.add(texBox(wx + 0.9, 0.55, wz + 0.9, STONE_K), stoneMat, cx, h + 0.275, cz);

    const ov = 0.8;
    const rh = Math.min(8.2, 0.44 * dep + 0.6);
    stat.add(gableGeo(len, dep, rh, ov), roofMat, cx, h + 0.55, cz, 0, alongX ? Math.PI / 2 : 0, 0);

    const dormers = Math.max(2, Math.round(len / 9));
    const eave = dep / 2 + ov;
    const uF = dep / 2 - 1.4;
    const dormerBase = h + 0.55 + rh * (1 - (uF + 1.1) / eave) - 0.15;
    for (let k = 0; k < dormers; k++) {
      const a = -len / 2 + (len * (k + 0.5)) / dormers;
      putBox(2.8, 2.5, 2.6, wallMat, a, dormerBase + 1.25, uF - 0.5);
      const cone = new THREE.ConeGeometry(0.7071, 1.3, 4);
      cone.rotateY(Math.PI / 4);
      stat.add(cone, roofMat, px(a, uF - 0.5), dormerBase + 2.5 + 0.65, pz(a, uF - 0.5), 0, 0, 0, alongX ? 3.2 : 3.0, 1, alongX ? 3.0 : 3.2);
      const rFrame = cyl(0.95, 0.95, 0.16, 16);
      rFrame.rotateX(Math.PI / 2);
      put(rFrame, frameWood, a, dormerBase + 1.25, uF + 0.82);
      const rGlass = cyl(0.72, 0.72, 0.2, 16);
      rGlass.rotateX(Math.PI / 2);
      put(normalizeUV(rGlass), windowGlass, a, dormerBase + 1.25, uF + 0.84);
    }
    if (idx % 2 === 0) {
      putBox(1.5, 3.0, 1.5, wallMat, len * 0.25, h + rh + 0.6, 0);
      putTBox(1.8, 0.35, 1.8, stoneMat, STONE_K, len * 0.25, h + rh + 2.2, 0);
    }

    const cols = Math.max(2, Math.round(len / 5.5));
    const span = len / cols;
    const winW = Math.min(2.6, span * 0.5);
    const rectH = 2.3;
    const wallU = dep / 2;
    for (let f = 0; f < floors; f++) {
      const wy = f * FH + 1.0;
      for (let c = 0; c < cols; c++) {
        const a = -len / 2 + span * (c + 0.5);
        if (f === 0 && Math.abs(a) < 1.8) continue;
        put(archGeo(winW + 0.36, rectH + 0.08, 0.12), frameWood, a, wy - 0.04, wallU + 0.04);
        put(windowGeo(winW, rectH, 0.16), windowGlass, a, wy, wallU + 0.07);
        putBox(0.12, rectH + winW * 0.42, 0.2, frameWood, a, wy + (rectH + winW * 0.42) / 2, wallU + 0.09);
        putBox(winW, 0.12, 0.2, frameWood, a, wy + rectH, wallU + 0.09);
        putTBox(winW + 0.7, 0.24, 0.44, stoneMat, STONE_K, a, wy - 0.12, wallU + 0.16);
      }
    }
    for (let c = 0; c <= cols; c++) {
      const a = -len / 2 + span * c;
      putBox(0.38, h, 0.22, pilasterMat, a, h / 2, wallU + 0.04);
    }
    put(scaleUV(archGeo(3.2, 2.7, 0.16), STONE_K), stoneMat, 0, 0.2, wallU + 0.04);
    put(archGeo(2.6, 2.4, 0.22), doorMat, 0, 0.2, wallU + 0.07);
    putTBox(4.2, 0.25, 1.3, stoneMat, STONE_K, 0, 0.125, wallU + 0.65);
    downpipes(put, len, wallU, 0.55, h - 0.2);
    ridgeBeam(cx, cz, h + 0.55 + rh, alongX, len + ov * 2 + 0.6);
    doorDetails(put, wallU, 2.6, 2.4);

    // окна на боковых торцах угловых зданий (убирает глухие стены на поворотах улиц)
    if (sideWindows) {
      const sCols = 2;
      const sSpan = dep / sCols;
      const sWinW = Math.min(2.3, sSpan * 0.45);
      const sRectH = 2.0;
      for (const endSign of [-1, 1]) {
        const ex = alongX ? endSign : 0;
        const ez = alongX ? 0 : endSign;
        const ryEnd = alongX ? (endSign > 0 ? Math.PI / 2 : -Math.PI / 2) : endSign > 0 ? 0 : Math.PI;
        const bx = cx + ex * (len / 2);
        const bz = cz + ez * (len / 2);
        for (let f = 0; f < floors; f++) {
          const wy = f * FH + 1.05;
          for (let sc = 0; sc < sCols; sc++) {
            const ac = -dep / 2 + sSpan * (sc + 0.5);
            const wxp = alongX ? bx : cx + ac;
            const wzp = alongX ? cz + ac : bz;
            stat.add(archGeo(sWinW + 0.32, sRectH + 0.08, 0.12), frameWood, wxp + ex * 0.04, wy - 0.04, wzp + ez * 0.04, 0, ryEnd, 0);
            stat.add(windowGeo(sWinW, sRectH, 0.16), windowGlass, wxp + ex * 0.07, wy, wzp + ez * 0.07, 0, ryEnd, 0);
            stat.add(box(0.11, sRectH + sWinW * 0.42, 0.2), frameWood, wxp + ex * 0.09, wy + (sRectH + sWinW * 0.42) / 2, wzp + ez * 0.09, 0, ryEnd, 0);
            stat.add(box(sWinW, 0.11, 0.2), frameWood, wxp + ex * 0.09, wy + sRectH, wzp + ez * 0.09, 0, ryEnd, 0);
            stat.add(texBox(sWinW + 0.6, 0.22, 0.42, STONE_K), stoneMat, wxp + ex * 0.16, wy - 0.11, wzp + ez * 0.16, 0, ryEnd, 0);
          }
        }
      }
    }
  };

  const fachwerkBuilding = (cx: number, cz: number, len: number, dep: number, face: Face): void => {
    const floors = 4;
    const h = floors * FH;
    const alongX = face === '+z' || face === '-z';
    const nx = face === '+x' ? 1 : face === '-x' ? -1 : 0;
    const nz = face === '+z' ? 1 : face === '-z' ? -1 : 0;
    const wx = alongX ? len : dep;
    const wz = alongX ? dep : len;
    const px = (a: number, u: number): number => cx + (alongX ? a : nx * u);
    const pz = (a: number, u: number): number => cz + (alongX ? nz * u : a);
    const ry = face === '+z' ? 0 : face === '-z' ? Math.PI : face === '+x' ? Math.PI / 2 : -Math.PI / 2;
    const bw = (wa: number, hh: number, wu: number): THREE.BoxGeometry => (alongX ? box(wa, hh, wu) : box(wu, hh, wa));
    const put = (geo: THREE.BufferGeometry, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(geo, mat, px(a, u), y, pz(a, u), 0, ry, 0);
    };
    const putBox = (wa: number, hh: number, wu: number, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(bw(wa, hh, wu), mat, px(a, u), y, pz(a, u));
    };

    stat.add(box(wx, h, wz), plaster, cx, h / 2, cz);
    addCollider(cx, cz, wx, wz, 0, h);
    stat.add(texBox(wx + 0.3, 0.9, wz + 0.3, STONE_K), stoneMat, cx, 0.45, cz);
    for (let f = 1; f <= floors; f++) stat.add(box(wx + 0.36, 0.34, wz + 0.36), fachwerkTimber, cx, f * FH, cz);

    const rh = 7.4;
    stat.add(gableGeo(len, dep, rh, 0.9), roofTerra, cx, h + 0.2, cz, 0, alongX ? Math.PI / 2 : 0, 0);

    const cols = 4;
    const span = len / cols;
    const wallU = dep / 2;
    for (let c = 0; c <= cols; c++) {
      const a = -len / 2 + span * c;
      putBox(0.45, h, 0.24, fachwerkTimber, a, h / 2, wallU + 0.06);
    }
    const diagLen = Math.hypot(span, FH) * 0.86;
    const diagAng = Math.atan2(FH, span);
    for (let f = 0; f < floors; f++) {
      const wy = f * FH + 1.05;
      for (let c = 0; c < cols; c++) {
        const a = -len / 2 + span * (c + 0.5);
        if (f === 0 && (c === 1 || c === 2)) continue;
        if (f === floors - 1 && (c === 0 || c === cols - 1)) {
          const b1 = box(diagLen, 0.26, 0.18);
          b1.rotateZ(diagAng);
          put(b1, fachwerkTimber, a, f * FH + FH / 2, wallU + 0.05);
          const b2 = box(diagLen, 0.26, 0.18);
          b2.rotateZ(-diagAng);
          put(b2, fachwerkTimber, a, f * FH + FH / 2, wallU + 0.05);
          continue;
        }
        put(archGeo(2.5, 2.0, 0.12), fachwerkTimber, a, wy - 0.04, wallU + 0.04);
        put(windowGeo(2.2, 1.85, 0.16), windowGlass, a, wy, wallU + 0.07);
        putBox(0.11, 2.8, 0.2, fachwerkTimber, a, wy + 1.4, wallU + 0.09);
        putBox(2.2, 0.11, 0.2, fachwerkTimber, a, wy + 1.85, wallU + 0.09);
      }
    }
    put(archGeo(3.6, 2.8, 0.16), fachwerkTimber, 0, 0.2, wallU + 0.04);
    put(archGeo(3.0, 2.5, 0.22), doorMat, 0, 0.2, wallU + 0.07);
    downpipes(put, len, wallU, 0.8, h - 0.05);
    ridgeBeam(cx, cz, h + 0.2 + rh, alongX, len + 1.8 + 0.6);
    doorDetails(put, wallU, 3.0, 2.5);
    const pX0 = cx - dep / 2 - 3.2;
    const pX1 = cx - dep / 2;
    tblock(pX0, pX1, cz - len * 0.46, cz + len * 0.46, 0, 0.35, woodMat, WOOD_K);
    for (let pz0 = cz - len * 0.42; pz0 <= cz + len * 0.42 + 0.1; pz0 += (len * 0.84) / 4) {
      stat.add(box(0.36, 4.4, 0.36), fachwerkTimber, pX0 + 0.35, 0.35 + 2.2, pz0);
      addCollider(pX0 + 0.35, pz0, 0.4, 0.4, 0.35, 4.75);
    }
    stat.add(box(4.0, 0.26, len * 0.94), roofTerra, (pX0 + pX1) / 2, 5.1, cz, 0, 0, 0.16);
  };

  // северный и южный ряды зданий (Z = ±72)
  const perimeterRow: Array<[number, number, number, boolean]> = [
    [-68, 24, 5, true],
    [-38, 30, 4, false],
    [-4, 32, 5, false],
    [32, 32, 4, true],
    [66, 28, 5, false],
  ];
  for (let i = 0; i < perimeterRow.length; i++) {
    const [bx, len, fl, slate] = perimeterRow[i];
    building(bx, 72, len, 18, '-z', i % 3, fl, slate, i === 0 || i === 4);
    building(bx, -72, len, 18, '+z', (i + 1) % 3, fl === 5 ? 4 : 5, !slate, i === 0 || i === 4);
  }
  for (const sz of [-1, 1]) {
    tblock(-HALF_X, WALL_X0, sz > 0 ? 63.0 : -64.4, sz > 0 ? 64.4 : -63.0, 0.22, 1.55, stoneMat, STONE_K);
    stat.add(box(160, 0.25, 22), bedGrassMat, 0, 0.2, sz * 75);
    for (const ax of [-54.5, -21.5, 14, 50]) {
      addTree(ax, sz * 67.5, 1.05, 0.32, false);
    }
  }

  // западные дома (X = -77): центр (Z = ±18.5) И внешние фланги (Z = ±53.5), закрывающие западные углы за пандусами!
  building(-77, -18.5, 19, 18, '+x', 2, 4, false, true);
  building(-77, 18.5, 19, 18, '+x', 0, 5, true, true);
  building(-77, -53.5, 19, 18, '+x', 0, 5, true, true);
  building(-77, 53.5, 19, 18, '+x', 1, 4, false, true);

  // восточная сторона площади: центральный фахверк + два кирпичных крыла с окнами на торцах
  fachwerkBuilding(71, 0, 22, 16, '-x');
  building(71, -20, 18, 16, '-x', 1, 5, true, true);
  building(71, 20, 18, 16, '-x', 0, 4, false, true);

  // ═════════════ тёмная сцена Summon, Leaderboard, порталы AFK / Trading ═════════════
  const stageMat = stdMat(0x141824, 0.55, 0.48);
  const wallMetal = stdMat(0x1b2030, 0.5, 0.5);
  const tealGlow = glowMat(TEAL, 1.15);

  const addZone = (zone: LobbyZone, color: number, ringR: number): void => {
    zones.push(zone);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.11, 8, 64), glowMat(color, 1.15));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(zone.x, zone.y + 0.05, zone.z);
    root.add(ring);
    rings.push({ mesh: ring, id: zone.id, s: 1 });
  };

  const floorDisc = (x: number, y: number, z: number, r: number, color: number): void => {
    const mat = new THREE.MeshStandardNodeMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.95,
      transparent: true,
      opacity: 0.48,
      roughness: 0.45,
      metalness: 0,
      depthWrite: false,
    });
    ownMats.push(mat);
    pulses.push({ mat, base: 0.95, amp: 0.10, phase: pulses.length * 1.3 });
    const geo = new THREE.CircleGeometry(r, 48);
    geo.rotateX(-Math.PI / 2);
    const disc = new THREE.Mesh(geo, mat);
    disc.position.set(x, y + 0.035, z);
    root.add(disc);
  };

  const makeBoard = (
    tex: THREE.CanvasTexture,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    rotY: number,
    tilt: number,
    neon: number,
  ): void => {
    textures.push(tex);
    const mat = new THREE.MeshBasicNodeMaterial({ map: tex, toneMapped: false });
    ownMats.push(mat);
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.set(tilt, rotY, 0, 'YXZ');
    grp.add(new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat));
    const gb = new GeoBatch();
    gb.add(box(w + 1.0, h + 1.0, 0.4), stdMat(0x161229, 0.3, 0.6), 0, 0, -0.24);
    const frameGlow = glowMat(neon, 1.05);
    gb.add(box(w + 0.8, 0.24, 0.24), frameGlow, 0, h / 2 + 0.24, 0.05);
    gb.add(box(w + 0.8, 0.24, 0.24), frameGlow, 0, -h / 2 - 0.24, 0.05);
    gb.add(box(0.24, h + 0.8, 0.24), frameGlow, -w / 2 - 0.24, 0, 0.05);
    gb.add(box(0.24, h + 0.8, 0.24), frameGlow, w / 2 + 0.24, 0, 0.05);
    // 3 козырька-прожектора над постером: кронштейн, корпус с козырьком, светящаяся линза.
    // Геометрия переводится в мировые координаты один раз при создании и уходит в общий stat
    // (материалы pole/lampGlow общие -> новых draw calls нет). Угол наклона считается один раз.
    const spY = h / 2 + 0.7;
    const spZ = 1.1;
    const aim = Math.atan2(spZ, spY - (h / 2 - 1.5));
    const boardM = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, rotY, 0, 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    );
    const addSpot = (geo: THREE.BufferGeometry, mat: THREE.Material): void => {
      geo.applyMatrix4(boardM);
      stat.add(geo, mat);
    };
    for (const sx of [-w / 3, 0, w / 3]) {
      addSpot(box(0.16, 0.6, 0.16).translate(sx, h / 2 + 0.63, 0.05), pole);
      addSpot(box(0.14, 0.14, 1.1).translate(sx, h / 2 + 0.98, 0.55), pole);
      addSpot(cyl(0.3, 0.36, 0.62, 8).rotateX(aim).translate(sx, spY, spZ), pole);
      // козырёк-«шляпка» сверху по ходу луча: пластина вдоль оси корпуса, линзу не закрывает
      addSpot(box(0.62, 0.3, 0.04).translate(0, -0.42, -0.38).rotateX(aim).translate(sx, spY, spZ), pole);
      addSpot(cyl(0.26, 0.26, 0.05, 8).translate(0, -0.325, 0).rotateX(aim).translate(sx, spY, spZ), lampGlow);
    }
    gb.build(grp, true, false);
    root.add(grp);
  };

  const stageShape = new THREE.Shape();
  stageShape.moveTo(0, -STAGE_R);
  stageShape.absarc(0, 0, STAGE_R, -Math.PI / 2, -Math.PI * 1.5, true);
  stageShape.lineTo(0, -STAGE_R);
  const stageGeo = new THREE.ExtrudeGeometry(stageShape, { depth: STAGE_H, bevelEnabled: false, curveSegments: 32, steps: 1 });
  stageGeo.rotateX(-Math.PI / 2);
  stat.add(stageGeo, stageMat, STAGE_CX, 0, 0);
  for (let i = 0; i < Math.ceil(STAGE_R); i++) {
    const d2 = STAGE_R * STAGE_R - (i + 0.5) * (i + 0.5);
    if (d2 <= 0) continue;
    addCollider(STAGE_CX - i - 0.5, 0, 1, Math.sqrt(d2) * 2, 0, STAGE_H);
  }
  block(-60.5, -58, -6.5, 6.5, 0, STAGE_H, stageMat);
  const arcGlow = new THREE.TorusGeometry(STAGE_R - 0.14, 0.06, 6, 36, Math.PI);
  arcGlow.rotateZ(Math.PI / 2);
  arcGlow.rotateX(-Math.PI / 2);
  stat.add(arcGlow, tealGlow, STAGE_CX, STAGE_H + 0.03, 0);

  for (let i = 0; i < 5; i++) {
    const x1 = -41 - i * 1.2;
    const top = 0.32 * (i + 1);
    block(x1 - 1.2, x1, -6.6, 6.6, 0, top, stageMat);
    stat.add(box(0.10, 0.05, 13.0), tealGlow, x1 - 0.05, top + 0.025, 0);
  }
  for (const sz of [-1, 1]) {
    const flowMat = new THREE.MeshStandardNodeMaterial({
      color: TEAL,
      emissive: TEAL,
      emissiveIntensity: 1.0,
      transparent: true,
      opacity: 0.22,
      roughness: 0.4,
      metalness: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    ownMats.push(flowMat);
    pulses.push({ mat: flowMat, base: 1.0, amp: 0.25, phase: pulses.length * 1.7 });
    const flow = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 13.5), flowMat);
    flow.position.set(-59.5, 7.2, sz * 13.5);
    flow.rotation.y = Math.PI / 2;
    root.add(flow);
  }

  floorDisc(SUMMON_X, STAGE_H, 0, 2.8, TEAL);
  addZone({ id: 'summon', kind: 'summon', title: 'Summon!', x: SUMMON_X, y: STAGE_H, z: 0, r: 3.4 }, TEAL, 3.0);

  block(-64.0, -60.5, -13.0, 13.0, 0, 22.0, wallMetal);
  block(-68.0, -64.0, -9.5, 9.5, 0, 22.0, wallMetal);
  for (const sz of [-1, 1]) {
    const cz = sz * 10.2;
    const swH = 11.5;
    tblock(-60.5, -57.2, cz - 2.6, cz + 2.6, 0, swH, speakerMat, METAL_K);
    for (const ez of [-2.55, 2.55]) stat.add(box(0.08, swH, 0.08), tealGlow, -57.16, swH / 2, cz + ez);
    stat.add(box(0.08, 0.08, 5.2), tealGlow, -57.16, swH, cz);
    for (const [fy, fr] of [
      [3.6, 1.75],
      [8.0, 1.35],
    ] as Array<[number, number]>) {
      stat.add(cyl(fr * 0.45, fr * 0.92, 0.45, 16), stageMat, -57.3, fy, cz, 0, 0, Math.PI / 2);
      stat.add(new THREE.SphereGeometry(fr * 0.28, 12, 8), pole, -57.12, fy, cz);
      const rimGeo = new THREE.TorusGeometry(fr, 0.08, 6, 20);
      rimGeo.rotateY(Math.PI / 2);
      const rim = new THREE.Mesh(rimGeo, tealGlow);
      rim.position.set(-57.08, fy, cz);
      root.add(rim);
      woofers.push(rim);
      // защитная решётка: тонкие планки по кругу радиусом 1.25·fr перед вуфером (пульсация обода остаётся видна)
      const gr = fr * 1.25;
      const gStep = fr > 1.5 ? 0.45 : 0.42;
      const gN = Math.floor((gr - 0.2) / gStep);
      for (let k = -gN; k <= gN; k++) {
        const dy = k * gStep;
        stat.add(box(0.05, 0.05, 2 * Math.sqrt(gr * gr - dy * dy)), steelMat, -56.96, fy + dy, cz);
      }
    }
    // фазоинверторы: трубка-порт с фланцем и тёмным внутренним кругом
    for (const pz of [-1.3, 1.3]) {
      const tube = new THREE.CylinderGeometry(0.38, 0.38, 0.35, 10, 1, true);
      tube.rotateZ(Math.PI / 2);
      stat.add(tube, pole, -57.025, 10.6, cz + pz);
      const flange = cyl(0.48, 0.48, 0.06, 10);
      flange.rotateZ(Math.PI / 2);
      stat.add(flange, steelMat, -57.17, 10.6, cz + pz);
      const inner = cyl(0.3, 0.3, 0.04, 10);
      inner.rotateZ(Math.PI / 2);
      stat.add(inner, darkMat, -57.14, 10.6, cz + pz);
    }
    // угловые металлические накладки на лицевых углах корпуса (рельсы свечения не закрываются)
    for (const ez of [-1, 1]) for (const ey of [0.45, swH - 0.45]) stat.add(box(0.12, 0.9, 0.7), steelMat, -57.14, ey, cz + ez * 2.1);
  }

  const boardCv = document.createElement('canvas');
  boardCv.width = 1152;
  boardCv.height = 624;
  const boardG = boardCv.getContext('2d');
  const boardTex = new THREE.CanvasTexture(boardCv);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  boardTex.anisotropy = 4;

  const titleCv = document.createElement('canvas');
  titleCv.width = 1024;
  titleCv.height = 320;
  const titleG = titleCv.getContext('2d');
  const titleTex = new THREE.CanvasTexture(titleCv);
  titleTex.colorSpace = THREE.SRGBColorSpace;
  titleTex.anisotropy = 4;
  textures.push(titleTex);
  const titleMat = new THREE.MeshBasicNodeMaterial({ map: titleTex, transparent: true, depthWrite: false, toneMapped: false });
  ownMats.push(titleMat);
  const titlePlane = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 3.2), titleMat);
  titlePlane.position.set(-60.35, 8.4, 0);
  titlePlane.rotation.y = Math.PI / 2;
  root.add(titlePlane);

  const redrawBoard = (): void => {
    const stock = getSummonStock(Date.now());
    if (boardG) {
      drawSummonBoard(boardG, boardCv.width, boardCv.height, stock);
      boardTex.needsUpdate = true;
    }
    if (titleG) {
      drawSummonTitle(titleG, titleCv.width, titleCv.height, stock.resetInSec);
      titleTex.needsUpdate = true;
    }
  };
  redrawBoard();
  makeBoard(boardTex, 16.0, 8.5, -60.2, 16.5, 0, Math.PI / 2, 0, TEAL);

  const LB_X = -47;
  const LB_Z = 17.5;
  const lbYaw = Math.PI * 0.72;
  makeBoard(leaderboardTexture(), 12.5, 9.5, LB_X, 8.8, LB_Z, lbYaw, 0.16, 0x4aa3ff);
  for (const side of [-1, 1]) {
    const lbx = LB_X + Math.cos(lbYaw) * side * 4.5 - Math.sin(lbYaw) * 0.6;
    const lbz = LB_Z - Math.sin(lbYaw) * side * 4.5 - Math.cos(lbYaw) * 0.6;
    stat.add(cyl(0.28, 0.34, 6.2, 10), pole, lbx, 3.1, lbz);
    addCollider(lbx, lbz, 0.8, 0.8, 0, 6.2);
  }

  // ───── порталы AFK World и Trading Plaza (не перекрыты ёлкой, сочный цвет внутри кольца) ─────
  const portalStone = stdMat(0x3a4154, 0.45, 0.55);
  const RING_R = 3.2;
  const RING_CY = 4.2;
  const vortexTex = portalVortexTexture();
  const padTex = portalPadTexture();
  textures.push(vortexTex, padTex);
  const makePortal = (
    id: string,
    kind: ZoneKind,
    title: string,
    sub: string,
    ringX: number,
    ringZ: number,
    discX: number,
    discZ: number,
    color: number,
    css: string,
    exit?: { x: number; z: number; heading: number },
  ): void => {
    const yaw = Math.atan2(discX - ringX, discZ - ringZ);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    // двухступенчатый восьмиугольный пьедестал (радиус ≤ 1.98 — целиком внутри коллайдера 4.0×4.0)
    stat.add(stoneCyl(1.95, 1.98, 0.45, 8), stoneMat, ringX, 0.225, ringZ);
    stat.add(stoneCyl(1.5, 1.75, 0.4, 8), stoneMat, ringX, 0.65, ringZ);
    addCollider(ringX, ringZ, 4.0, 4.0, 0, 0.85);
    // боковые ступенчатые контрфорсы по бокам арки: целиком внутри коллайдера (радиус ≤ 1.96, высота ≤ 0.85)
    for (const sx of [-1, 1]) {
      const px = ringX + sx * 1.55 * cosY;
      const pz = ringZ - sx * 1.55 * sinY;
      const fx = ringX + sx * 1.78 * cosY;
      const fz = ringZ - sx * 1.78 * sinY;
      stat.add(texBox(0.56, 0.39, 1.0, STONE_K), stoneMat, px, 0.645, pz, 0, yaw, 0);
      stat.add(texBox(0.3, 0.2, 0.7, STONE_K), stoneMat, fx, 0.55, fz, 0, yaw, 0);
    }
    // арка
    stat.add(new THREE.TorusGeometry(RING_R, 0.55, 8, 12), portalStone, ringX, RING_CY, ringZ, 0, yaw, 0);
    stat.add(new THREE.TorusGeometry(RING_R - 0.46, 0.08, 6, 24), glowMat(color, 1.45), ringX, RING_CY, ringZ, 0, yaw, 0);
    stat.add(new THREE.TorusGeometry(RING_R - 1.35, 0.045, 6, 24), glowMat(color, 1.35), ringX, RING_CY, ringZ, 0, yaw, 0);
    // внешняя сегментированная окантовка из каменных блоков (низ скрыт пьедесталом, верх — замковый камень)
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8;
      if (k === 4 || RING_CY + 3.9 * Math.sin(a) < 1.1) continue;
      const blk = texBox(1.25, 0.3, k % 2 === 0 ? 1.3 : 1.15, STONE_K);
      blk.rotateZ(a - Math.PI / 2);
      blk.translate(3.9 * Math.cos(a), 3.9 * Math.sin(a), 0);
      stat.add(blk, stoneMat, ringX, RING_CY, ringZ, 0, yaw, 0);
    }
    // 8 рунических светящихся вставок по окружности (сквозные, видны с обеих сторон)
    for (let k = 0; k < 8; k++) {
      const a = (22.5 + k * 45) * (Math.PI / 180);
      const rune = box(0.22, 0.55, 1.18);
      rune.rotateZ(a - Math.PI / 2);
      rune.translate(RING_R * Math.cos(a), RING_R * Math.sin(a), 0);
      stat.add(rune, glowMat(color, 1.45), ringX, RING_CY, ringZ, 0, yaw, 0);
    }
    // массивный замковый камень наверху (верх ≤ 8.0 — не закрывает текст вывески)
    stat.add(texBox(1.4, 0.8, 1.5, STONE_K), stoneMat, ringX, RING_CY + RING_R - 0.4, ringZ, 0, yaw, 0);
    stat.add(texBox(1.9, 0.6, 1.7, STONE_K), stoneMat, ringX, RING_CY + RING_R + 0.3, ringZ, 0, yaw, 0);

    // вращающийся вихрь внутри кольца (вместо прежнего плоского круга)
    const vmat = new THREE.MeshBasicNodeMaterial({
      map: vortexTex,
      color,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    ownMats.push(vmat);
    const fill = new THREE.Mesh(new THREE.CircleGeometry(RING_R - 0.48, 24), vmat);
    fill.rotation.set(0, yaw, 0, 'YXZ');
    fill.position.set(ringX, RING_CY, ringZ);
    root.add(fill);
    vortices.push(fill);

    const toX = MON_X - discX;
    const toZ = -discZ;
    const tex = signTexture(title, css, sub);
    textures.push(tex);
    const smat = new THREE.MeshBasicNodeMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
    ownMats.push(smat);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 2.25), smat);
    sign.rotation.y = Math.atan2(toX, toZ);
    sign.position.set(ringX, RING_CY + RING_R + 1.5, ringZ);
    root.add(sign);

    floorDisc(discX, 0, discZ, 4.0, color);
    // круг активации с рунами (чуть над полом, под радиус зоны)
    const padMat = new THREE.MeshBasicNodeMaterial({ map: padTex, color, transparent: true, depthWrite: false, toneMapped: false });
    ownMats.push(padMat);
    const padGeo = new THREE.CircleGeometry(3.8, 48);
    padGeo.rotateX(-Math.PI / 2);
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(discX, 0.03, discZ);
    pad.renderOrder = 2;
    root.add(pad);
    addZone({ id, kind, title, x: discX, y: 0, z: discZ, r: 3.8, exit }, color, 3.8);
  };
  makePortal(
    'afk',
    'afk',
    'AFK World',
    'Stand in AFK for Free Coins!',
    -26,
    15.2,
    -20,
    8.8,
    0x19c8ff,
    '#52dfff',
    { x: -14.0, z: 3.5, heading: Math.atan2(6.0, -5.3) },
  );
  makePortal('trading', 'trading', 'Trading Plaza', '50 Players', 42, 15.2, 36, 8.8, 0xffd02a, '#ffd84a');

  // ═════════════ 24 кабинки-клумбы и наклонённые билборды ═════════════
  const POD_SIZE = 7.2;
  const POD_BASE = 0.22;
  const POD_H = 0.35;
  const POD_TOP = POD_BASE + POD_H;
  const POD_Z = 50.2;
  const POD_OFFSETS = [-12.6, -4.2, 4.2, 12.6];

  const BOARD_W = 16.5;
  const BOARD_H = 9.0;
  const BOARD_Y = 14.0;
  const BOARD_Z = 53.6;
  const POST_Z = 57.8;
  const POST_H = 14.8;
  const ARC_R = 3.8;
  const BOARD_TILT = 0.42;

  const podGreen = glowMat(0x2ee84a, 1.3);
  const podRed = glowMat(0xff2a2a, 1.35);
  const soilMat = stdMat(0x3c2b21, 0, 0.95);
  const beamMat = stdMat(0x32374a, 0.5, 0.5);

  const BLOCKS: BlockSpec[] = [
    {
      key: 'desert',
      title: 'Desert',
      cx: -44,
      sz: -1,
      kind: 'soon',
      soonTitle: 'Desert',
      board: closedBoardTexture('desert', 'Desert', '#fff1b0'),
      neon: 0xffc84a,
    },
    {
      key: 'toilet_city',
      title: 'Toilet City',
      cx: 4,
      sz: -1,
      kind: 'match',
      mapId: 'toilet_city',
      board: mapBoardTexture('toilet_city', '#ff7aa8', 'TOILET CITY DEFENSE'),
      neon: 0xff7aa8,
    },
    {
      key: 'cameraman_hq',
      title: 'Cameraman HQ',
      cx: 52,
      sz: -1,
      kind: 'match',
      mapId: 'cameraman_hq',
      board: mapBoardTexture('cameraman_hq', '#3fc2ff', 'CAMERAMAN HQ SIEGE'),
      neon: 0x2fa8ff,
    },
    {
      key: 'toilet_hq',
      title: 'Toilet HQ',
      cx: -44,
      sz: 1,
      kind: 'soon',
      soonTitle: 'Toilet HQ',
      board: closedBoardTexture('hq', 'Toilet HQ', '#ffb199'),
      neon: 0xff3b2a,
    },
    {
      key: 'toilet_lab',
      title: 'Toilet Lab',
      cx: 4,
      sz: 1,
      kind: 'soon',
      soonTitle: 'Toilet Lab',
      board: closedBoardTexture('lab', 'Toilet Lab', '#b8f0ff'),
      neon: 0x7fe8ff,
    },
    {
      key: 'endless',
      title: 'Endless',
      cx: 52,
      sz: 1,
      kind: 'match',
      endless: true,
      board: endlessBoardTexture(),
      neon: 0xff2233,
    },
  ];

  const squareRing = (b: GeoBatch, mat: THREE.Material, x: number, y: number, z: number, hw: number, t: number, hh: number): void => {
    b.add(box(hw * 2, hh, t), mat, x, y, z - hw + t / 2);
    b.add(box(hw * 2, hh, t), mat, x, y, z + hw - t / 2);
    b.add(box(t, hh, hw * 2 - t * 2), mat, x - hw + t / 2, y, z);
    b.add(box(t, hh, hw * 2 - t * 2), mat, x + hw - t / 2, y, z);
  };

  // рамки кабинок: две InstancedMesh (зелёная / красная) вместо 24 отдельных мешей; состояние = scale 1 / 0
  const podCount = BLOCKS.length * POD_OFFSETS.length;
  const frameGb = new GeoBatch();
  squareRing(frameGb, podGreen, 0, 0, 0, POD_SIZE / 2 - 0.14, 0.16, 0.08);
  const frameGeo = frameGb.build(new THREE.Group(), false, false)[0].geometry;
  const frameGreen = new THREE.InstancedMesh(frameGeo, podGreen, podCount);
  const frameRed = new THREE.InstancedMesh(frameGeo, podRed, podCount);
  frameGreen.frustumCulled = false;
  frameRed.frustumCulled = false;

  // подписи кабинок: один атлас 4 × (512×256) на блок и один слитый меш на блок вместо 24 отдельных
  const LABEL_W = 512;
  const LABEL_H = 256;
  const makeAtlas = (): LabelAtlas => {
    const cv = document.createElement('canvas');
    cv.width = LABEL_W * POD_OFFSETS.length;
    cv.height = LABEL_H;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    textures.push(tex);
    const mat = new THREE.MeshBasicNodeMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
    ownMats.push(mat);
    return { tex, g: cv.getContext('2d'), mat, parts: [] };
  };
  const paintLabel = (pod: Pod, cd: number, pl: number): void => {
    const g = pod.g;
    if (!g) return;
    g.save();
    g.translate(pod.ox, 0);
    g.beginPath();
    g.rect(0, 0, LABEL_W, LABEL_H);
    g.clip();
    drawPodLabel(g, LABEL_W, LABEL_H, pod.title, pod.endless, cd, pl);
    g.restore();
  };

  const BUSH_OFFSETS: Array<[number, number, number]> = [
    [-2.1, -2.1, 1.0],
    [2.1, -2.1, 0.95],
    [-2.1, 2.1, 0.95],
    [2.1, 2.1, 1.05],
    [0.0, 2.2, 0.85],
    [-2.3, 0.0, 0.85],
    [2.3, 0.0, 0.85],
  ];
  const bushCount = BLOCKS.length * 4 * BUSH_OFFSETS.length;
  const foliageMat = texMat(foliageTexture(3, 2), 0.85);
  const bushMesh = new THREE.InstancedMesh(bushGeo(), foliageMat, bushCount);
  const flowerSpots = BLOCKS.length * 4 * 4;
  const flowerStemMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
  ownMats.push(flowerStemMat);
  const flowerMesh = new THREE.InstancedMesh(flowerStemGeo(), flowerStemMat, flowerSpots);
  const petalMesh = new THREE.InstancedMesh(flowerPetalsGeo(), stdMat(0xffffff, 0, 0.75), flowerSpots);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  const AX_Y = new THREE.Vector3(0, 1, 0);
  let bushIdx = 0;
  let flowerIdx = 0;

  const makePod = (spec: BlockSpec, index: number, x: number, atlas: LabelAtlas): void => {
    const z = spec.sz * POD_Z;
    const fwd = -spec.sz;
    const endless = spec.endless === true;
    stat.add(texBox(POD_SIZE, POD_H, POD_SIZE, STONE_K), stoneMat, x, POD_BASE + POD_H / 2, z);
    addCollider(x, z, POD_SIZE, POD_SIZE, POD_BASE, POD_TOP);
    stat.add(box(POD_SIZE - 0.9, 0.08, POD_SIZE - 0.9), soilMat, x, POD_TOP - 0.01, z);

    q.identity();
    for (let k = 0; k < BUSH_OFFSETS.length; k++) {
      const [ox, oz, s0] = BUSH_OFFSETS[k];
      const s = s0 * (0.9 + hash(index * 11 + k * 7 + x) * 0.25);
      m.compose(p.set(x + ox, POD_TOP + 0.35 * s, z + oz), q, sc.set(s, s * 0.75, s));
      bushMesh.setMatrixAt(bushIdx, m);
      col.setHex((k + index) % 2 === 0 ? 0xe2ffd8 : 0xc6f5bc);
      bushMesh.setColorAt(bushIdx, col);
      bushIdx++;
    }
    for (let f = 0; f < 4; f++) {
      const fx = x + (f % 2 === 0 ? -1.4 : 1.4) + (hash(f + index) - 0.5) * 0.6;
      const fz = z + (f < 2 ? -1.4 : 1.4) + (hash(f * 3 + x) - 0.5) * 0.6;
      m.compose(p.set(fx, POD_TOP + 0.22, fz), q, sc.set(1, 0.7, 1));
      flowerMesh.setMatrixAt(flowerIdx, m);
      petalMesh.setMatrixAt(flowerIdx, m);
      col.setHex(f % 3 === 0 ? 0xfff08a : f % 3 === 1 ? 0xff85b3 : 0xffffff);
      petalMesh.setColorAt(flowerIdx, col);
      flowerIdx++;
    }

    const idx = pods.length;
    const fy = POD_TOP + 0.04;
    q.identity();
    frameGreen.setMatrixAt(idx, m.compose(p.set(x, fy, z), q, sc.set(1, 1, 1)));
    frameRed.setMatrixAt(idx, m.compose(p.set(x, fy, z), q, sc.set(0, 0, 0)));

    // ячейка подписи в атласе блока: UV-окно [index/4, (index+1)/4], геометрия сразу в мировых координатах
    const labelGeo = new THREE.PlaneGeometry(5.6, 2.8);
    const luv = labelGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < luv.count; i++) luv.setX(i, (index + luv.getX(i)) / POD_OFFSETS.length);
    labelGeo.rotateY(fwd > 0 ? 0 : Math.PI);
    labelGeo.translate(x, POD_TOP + 3.4, z - fwd * 2.5);
    atlas.parts.push(labelGeo);

    const id = `${spec.key}_${index}`;
    const title = spec.title;
    const pod: Pod = { idx, fx: x, fy, fz: z, tex: atlas.tex, g: atlas.g, ox: index * LABEL_W, title, endless, cd: -1, pl: 0 };
    paintLabel(pod, -1, 0);
    atlas.tex.needsUpdate = true;
    pods.push(pod);
    podById.set(id, pod);
    zones.push({
      id,
      kind: spec.kind,
      title,
      x,
      y: POD_TOP,
      z,
      r: 3.1,
      mapId: spec.mapId,
      endless: spec.endless,
      soonTitle: spec.soonTitle,
      pod: true,
    });
  };

  const makeBoardRig = (spec: BlockSpec): void => {
    const { cx, sz } = spec;
    const fwd = -sz;
    const zb = sz * BOARD_Z;
    const zp = sz * POST_Z;
    makeBoard(spec.board, BOARD_W, BOARD_H, cx, BOARD_Y, zb, fwd > 0 ? 0 : Math.PI, BOARD_TILT, spec.neon);
    const barY = POST_H + ARC_R + POD_BASE;
    for (const side of [-1, 1]) {
      const px = cx + side * 9.8;
      stat.add(cyl(0.30, 0.36, POST_H, 10), beamMat, px, POD_BASE + POST_H / 2, zp);
      addCollider(px, zp, 0.8, 0.8, POD_BASE, POD_BASE + POST_H);
      const arc = new THREE.TorusGeometry(ARC_R, 0.28, 8, 16, Math.PI / 2);
      if (side < 0) stat.add(arc, beamMat, px + ARC_R, POD_BASE + POST_H, zp, 0, 0, Math.PI / 2);
      else stat.add(arc, beamMat, px - ARC_R, POD_BASE + POST_H, zp);
      const hx = cx + side * 4.5;
      stat.add(box(0.4, 0.4, Math.abs(zp - zb) + 0.6), beamMat, hx, barY, (zp + zb) / 2);
      stat.add(box(0.34, 1.4, 0.34), beamMat, hx, barY - 0.7, zb + fwd * 0.5);
      // угловые крепёжные пластины с заклёпками на стыках балок: у поперечины и у конца над билбордом
      for (const [gy, gz] of [
        [barY, zp + fwd * 0.4],
        [barY - 0.1, zb + fwd * 0.5],
      ] as Array<[number, number]>) {
        const gx = hx + side * 0.23;
        stat.add(box(0.06, 0.9, 0.9), steelMat, gx, gy, gz);
        for (const [dy, dz] of [
          [-0.3, -0.3],
          [-0.3, 0.3],
          [0.3, -0.3],
          [0.3, 0.3],
        ] as Array<[number, number]>) {
          const rv = cyl(0.06, 0.06, 0.06, 6);
          rv.rotateZ(Math.PI / 2);
          stat.add(rv, steelMat, gx + side * 0.05, gy + dy, gz + dz);
        }
      }
    }
    stat.add(box(12.2, 0.55, 0.55), beamMat, cx, barY, zp);
  };

  const endlessHeader = endlessHeaderTexture();
  textures.push(endlessHeader);
  const headerMat = new THREE.MeshBasicNodeMaterial({ map: endlessHeader, transparent: true, depthWrite: false, toneMapped: false });
  ownMats.push(headerMat);

  for (const spec of BLOCKS) {
    makeBoardRig(spec);
    const atlas = makeAtlas();
    for (let i = 0; i < POD_OFFSETS.length; i++) makePod(spec, i, spec.cx + POD_OFFSETS[i], atlas);
    root.add(new THREE.Mesh(mergeGeo(atlas.parts), atlas.mat));
    if (spec.kind === 'match' && spec.endless) {
      const header = new THREE.Mesh(new THREE.PlaneGeometry(14, 3.2), headerMat);
      header.position.set(spec.cx, BOARD_Y + 7.2, spec.sz * POST_Z);
      header.rotation.y = spec.sz > 0 ? Math.PI : 0;
      root.add(header);
    }
  }

  stat.build(root, true, true);

  bushMesh.castShadow = false;
  bushMesh.receiveShadow = true;
  bushMesh.instanceMatrix.needsUpdate = true;
  if (bushMesh.instanceColor) bushMesh.instanceColor.needsUpdate = true;
  flowerMesh.instanceMatrix.needsUpdate = true;
  petalMesh.instanceMatrix.needsUpdate = true;
  if (petalMesh.instanceColor) petalMesh.instanceColor.needsUpdate = true;
  frameGreen.instanceMatrix.needsUpdate = true;
  frameRed.instanceMatrix.needsUpdate = true;
  root.add(bushMesh, flowerMesh, petalMesh, frameGreen, frameRed);

  const treeCount = treeSpots.length;
  const trunkMat = texMat(barkTexture(2, 3), 0.9);
  const trunkMesh = new THREE.InstancedMesh(firTrunkGeo(), trunkMat, treeCount);
  const TIERS: Array<[number, number, number, number]> = [
    [1.65, 2.2, 2.2, 0x236b32],
    [1.30, 1.9, 3.3, 0x2c7f3c],
    [0.92, 1.8, 4.3, 0x379147],
  ];
  // смещение центра (x, z) и поворот каждого яруса: силуэт не «стопка одинаковых конусов»
  const TIER_SHAPE: Array<[number, number, number]> = [
    [0.1, 0.06, 0],
    [-0.08, 0.07, 0.31],
    [0.05, -0.08, -0.22],
  ];
  // базовая светлота яруса для setColorAt (все оттенки светлые, ≥ ~0.8)
  const TIER_SHADE = [0.86, 0.93, 1.0];
  const tierMeshes = TIERS.map(
    ([r, hh], k) => new THREE.InstancedMesh(firTierGeo(r, hh, TIER_SHAPE[k][0], TIER_SHAPE[k][1], TIER_SHAPE[k][2]), foliageMat, treeCount),
  );
  for (let i = 0; i < treeCount; i++) {
    const [x, z, s, y0] = treeSpots[i];
    q.setFromAxisAngle(AX_Y, hash(i * 3 + 1) * Math.PI * 2);
    sc.set(s, s, s);
    m.compose(p.set(x, y0 + 0.75 * s, z), q, sc);
    trunkMesh.setMatrixAt(i, m);
    for (let k = 0; k < TIERS.length; k++) {
      m.compose(p.set(x, y0 + TIERS[k][2] * s, z), q, sc);
      tierMeshes[k].setMatrixAt(i, m);
      const b = TIER_SHADE[k] + (hash(i * 7 + k * 13 + 5) - 0.5) * 0.1;
      col.setRGB(b * (0.95 + 0.05 * hash(i * 11 + k)), b, b * (0.9 + 0.1 * hash(i * 5 + k * 3)));
      tierMeshes[k].setColorAt(i, col);
    }
  }
  for (const im of [trunkMesh, ...tierMeshes]) {
    im.castShadow = true;
    im.receiveShadow = false;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    root.add(im);
  }

  q.identity();
  sc.set(1, 1, 1);
  let bn = 0;
  for (const sz of [-1, 1]) {
    for (const bx of bollardXs) {
      const bz = sz * bollardZ;
      bollardMesh.setMatrixAt(bn++, m.compose(p.set(bx, 0.22 + BOLLARD_H / 2, bz), q, sc));
      addCollider(bx, bz, BOLLARD_R * 2 + 0.06, BOLLARD_R * 2 + 0.06, 0, BOLLARD_H + 0.22);
    }
  }
  bollardMesh.castShadow = true;
  bollardMesh.instanceMatrix.needsUpdate = true;
  root.add(bollardMesh);

  const heightAt = (x: number, z: number): number => {
    if (x >= RAMP_X0) return 0;
    const az = Math.abs(z);
    if (az < STREET_IN || az > STREET_OUT) return 0;
    if (x <= RAMP_X0 - RAMP_L) return RAMP_H;
    return ((RAMP_X0 - x) / RAMP_L) * RAMP_H;
  };

  const applyPod = (pod: Pod, cd: number, pl: number): void => {
    const wasRed = pod.cd >= 0;
    const isRed = cd >= 0;
    if (wasRed !== isRed) {
      q.identity();
      const gs = isRed ? 0 : 1;
      const rs = isRed ? 1 : 0;
      frameGreen.setMatrixAt(pod.idx, m.compose(p.set(pod.fx, pod.fy, pod.fz), q, sc.set(gs, gs, gs)));
      frameRed.setMatrixAt(pod.idx, m.compose(p.set(pod.fx, pod.fy, pod.fz), q, sc.set(rs, rs, rs)));
      frameGreen.instanceMatrix.needsUpdate = true;
      frameRed.instanceMatrix.needsUpdate = true;
    }
    if (pod.cd === cd && pod.pl === pl) return;
    pod.cd = cd;
    pod.pl = pl;
    if (!pod.g) return;
    paintLabel(pod, cd, pl);
    pod.tex.needsUpdate = true;
  };

  return {
    root,
    heightAt,
    colliders,
    spawn: { x: MON_X, z: -18, heading: 0 },
    bound: BOUND,
    zones,
    setActiveZone(id: string | null): void {
      activeId = id;
    },
    setPodState(zoneId: string | null, countdown?: number, players?: number): void {
      if (zoneId === null) {
        for (let i = 0; i < pods.length; i++) applyPod(pods[i], -1, 0);
        return;
      }
      const pod = podById.get(zoneId);
      if (!pod) return;
      applyPod(
        pod,
        countdown === undefined ? -1 : Math.max(0, Math.floor(countdown)),
        Math.max(0, Math.min(POD_MAX_PLAYERS, Math.floor(players ?? 0))),
      );
    },
    update(dt: number, elapsed: number): void {
      const k = Math.min(1, dt * 8);
      for (let i = 0; i < rings.length; i++) {
        const r = rings[i];
        const target = r.id === activeId ? 1.14 : 1;
        r.s += (target - r.s) * k;
        const pulse = 1 + Math.sin(elapsed * 2.4 + i) * 0.03;
        r.mesh.scale.setScalar(r.s * pulse);
        r.mesh.rotation.z += dt * 0.45;
      }
      const beat = 1 + Math.max(0, Math.sin(elapsed * 7.5)) * 0.08;
      for (let i = 0; i < woofers.length; i++) woofers[i].scale.setScalar(beat);
      for (let i = 0; i < vortices.length; i++) vortices[i].rotation.z += dt * 0.6;
      for (let i = 0; i < pulses.length; i++) {
        const pl = pulses[i];
        pl.mat.emissiveIntensity = pl.base + Math.sin(elapsed * 3 + pl.phase) * pl.amp;
      }
      const sec = Math.floor(elapsed);
      if (sec !== lastSec) {
        lastSec = sec;
        redrawBoard();
      }
    },
    dispose(): void {
      disposeGeometries(root);
      for (const tx of textures) tx.dispose();
      for (const mt of ownMats) mt.dispose();
      bushMesh.dispose();
      flowerMesh.dispose();
      petalMesh.dispose();
      trunkMesh.dispose();
      for (const tm of tierMeshes) tm.dispose();
      bollardMesh.dispose();
      frameGreen.dispose();
      frameRed.dispose();
      root.removeFromParent();
    },
  };
}