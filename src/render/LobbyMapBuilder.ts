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
  podPadTexture,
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

const AREA_X = 136;
const AREA_Z = 136;
const HALF_X = AREA_X / 2; // 68
const HALF_Z = AREA_Z / 2; // 68
const BOUND = 67.0;

const STREET_W = 12.2; // ~5.1 H
const STREET_IN = 22.5;
const STREET_OUT = STREET_IN + STREET_W; // 34.7
const STREET_Z = STREET_IN + STREET_W / 2; // 28.6

const PLAZA_X0 = -30;
const PLAZA_X1 = 41; // ширина 71
const PLAZA_Z = 18.5; // глубина 37
const MON_X = 6;

const RAMP_X0 = -45;
const RAMP_L = 13;
const RAMP_H = 2.8;

const WALL_X0 = 56;
const WALL_X1 = 68;
const WALL_H = 8.4;
const TUN_HW = STREET_W / 2; // 6.1
const TUN_H = 6.0;

const STAGE_CX = -36.5;
const STAGE_R = 6.5; // полукруг смотрит ВПЕРЁД на площадь: X ∈ [-36.5, -30.0]; прямая часть позади: X ∈ [-43.0, -36.5]
const STAGE_H = 1.1;
const SUMMON_X = -34.5;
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

  // декоративный городской забор: каменная стенка h + карниз 0.25 (h..h+0.25), коллайдер до 9.0 (не перепрыгнуть с ящиков)
  const fence = (x0: number, x1: number, z0: number, z1: number, h = 3.8): void => {
    tblock(x0, x1, z0, z1, 0, h, stoneMat, STONE_K, false);
    stat.add(texBox(x1 - x0 + 0.2, 0.25, z1 - z0 + 0.2, STONE_K), stoneMat, (x0 + x1) / 2, h + 0.125, (z0 + z1) / 2);
    addCollider((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, 0, 9.0);
  };
  // симметрично на север (+Z) и юг (−Z): z0 < z1 заданы для +Z
  const fenceNS = (x0: number, x1: number, z0: number, z1: number, h = 3.8): void => {
    fence(x0, x1, z0, z1, h);
    fence(x0, x1, -z1, -z0, h);
  };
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
  const asphaltMat = texMat(asphaltTexture(streetLen / 15), 0.9);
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

  tblock(-HALF_X, WALL_X0, STREET_OUT, 47.0, 0, 0.22, walkMat, PAVE_K);
  tblock(-HALF_X, WALL_X0, -47.0, -STREET_OUT, 0, 0.22, walkMat, PAVE_K);

  tblock(-49.5, WALL_X0, PLAZA_Z, STREET_IN, 0, 0.22, walkMat, PAVE_K);
  tblock(-49.5, WALL_X0, -STREET_IN, -PLAZA_Z, 0, 0.22, walkMat, PAVE_K);

  const CURB_W = 0.7;
  const CURB_TOP = 0.32;
  tblock(RAMP_X0, WALL_X0, STREET_IN - CURB_W, STREET_IN, 0.22, CURB_TOP, stoneMat, STONE_K, false);
  tblock(RAMP_X0, WALL_X0, -STREET_IN, -STREET_IN + CURB_W, 0.22, CURB_TOP, stoneMat, STONE_K, false);
  tblock(RAMP_X0, WALL_X0, STREET_OUT, STREET_OUT + CURB_W, 0.22, CURB_TOP, stoneMat, STONE_K, false);
  tblock(RAMP_X0, WALL_X0, -STREET_OUT - CURB_W, -STREET_OUT, 0.22, CURB_TOP, stoneMat, STONE_K, false);

  const jerseyBarrier = (x: number, z: number, ry = 0): void => {
    const len = 2.4;
    stat.add(texBox(0.85, 0.35, len, CONC_K), concreteMat, x, 0.175, z, 0, ry, 0);
    stat.add(texBox(0.47, 0.6, len, CONC_K), concreteMat, x, 0.65, z, 0, ry, 0);
    const cos = Math.abs(Math.cos(ry));
    const sin = Math.abs(Math.sin(ry));
    const bw = 0.85 * cos + len * sin;
    const bd = len * cos + 0.85 * sin;
    addCollider(x, z, bw, bd, 0, 0.95);
  };

  // оливковые столбики по пояс (1.05 ед.)
  const bollardXs: number[] = [];
  for (let x = -42; x <= 52; x += 4.0) {
    if (Math.abs(x + 30) < 2.0 || Math.abs(x - 37) < 2.0 || Math.abs(x + 43.5) < 2.9) continue; // не пересекать баки и ящики
    bollardXs.push(x);
  }
  const bollardZ = 21.2;
  const BOLLARD_R = 0.22;
  const BOLLARD_H = 1.05;
  const bollardMesh = new THREE.InstancedMesh(
    new THREE.CapsuleGeometry(BOLLARD_R, BOLLARD_H - BOLLARD_R * 2, 4, 12),
    stdMat(0x999138, 0.04, 0.82),
    bollardXs.length * 2,
  );

  // ───── ящики, стеллажи, контейнеры (под рост H = 2.40) ─────
  const crateMat = texMat(crateTexture());
  const CRATE = 1.4;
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
  const shelf = (x: number, z: number, y0: number, w = 3.8, d = 1.4): void => {
    const h = 3.0;
    for (const px of [-w / 2 + 0.1, w / 2 - 0.1]) {
      for (const pz of [-d / 2 + 0.1, d / 2 - 0.1]) stat.add(texBox(0.16, h, 0.16, WOOD_K), woodMat, x + px, y0 + h / 2, z + pz);
    }
    for (const py of [0.16, 1.2, 2.2, 2.9]) stat.add(texBox(w, 0.1, d, WOOD_K), woodMat, x, y0 + py, z);
    stat.add(box(0.9, 0.9, 0.9), crateMat, x - w * 0.28, y0 + 0.16 + 0.05 + 0.45, z);
    stat.add(box(0.9, 0.9, 0.9), crateMat, x + w * 0.1, y0 + 0.16 + 0.05 + 0.45, z);
    stat.add(box(0.9, 0.9, 0.9), crateMat, x + w * 0.28, y0 + 1.2 + 0.05 + 0.45, z);
    addCollider(x, z, w, d, y0, y0 + h);
  };

  const dumpster = (x: number, z: number, y0 = 0): void => {
    tblock(x - 1.6, x + 1.6, z - 0.8, z + 0.8, y0, y0 + 1.7, metalMat, METAL_K);
    stat.add(texBox(3.35, 0.12, 1.7, METAL_K), metalMat, x, y0 + 1.76, z);
    for (let k = -3; k <= 3; k++) stat.add(texBox(0.1, 1.48, 1.66, METAL_K), metalMat, x + k * 0.45, y0 + 0.85, z);
  };

  // ───── ёлки ─────
  const treeSpots: Array<[number, number, number, number]> = [];
  const addTree = (x: number, z: number, hScale: number, y0: number, collide = true): void => {
    treeSpots.push([x, z, hScale, y0]);
    if (collide) addCollider(x, z, 0.7 * hScale, 0.7 * hScale, y0, y0 + 5.2 * hScale);
  };

  // ───── газоны площади ─────
  const BED_W = 8.8;
  const BED_D = 5.8;
  const BED_TOP = 0.36;
  const GRASS_TOP = 0.3;
  const bed = (bx: number, bz: number, bw: number, bd: number): void => {
    const t = 0.35;
    const x0 = bx - bw / 2;
    const x1 = bx + bw / 2;
    const z0 = bz - bd / 2;
    const z1 = bz + bd / 2;
    stat.add(box(bw - t * 2, GRASS_TOP, bd - t * 2), bedGrassMat, bx, GRASS_TOP / 2, bz);
    tblock(x0, x1, z1 - t, z1, 0, BED_TOP, stoneMat, STONE_K, false);
    tblock(x0, x1, z0, z0 + t, 0, BED_TOP, stoneMat, STONE_K, false);
    tblock(x0, x0 + t, z0, z1, 0, BED_TOP, stoneMat, STONE_K, false);
    tblock(x1 - t, x1, z0, z1, 0, BED_TOP, stoneMat, STONE_K, false);
    addCollider(bx, bz, bw, bd, 0, BED_TOP);
  };
  // южные: 3 ёлочки + стеллаж / стопка ящиков сбоку
  bed(-19.0, -13.2, BED_W, BED_D);
  addTree(-21.8, -12.2, 0.95, GRASS_TOP);
  addTree(-21.0, -14.6, 0.85, GRASS_TOP);
  addTree(-19.6, -11.8, 0.78, GRASS_TOP);
  shelf(-16.8, -13.2, GRASS_TOP);
  bed(28.0, -13.2, BED_W, BED_D);
  addTree(25.2, -12.2, 0.92, GRASS_TOP);
  addTree(26.0, -14.6, 0.82, GRASS_TOP);
  addTree(27.4, -11.8, 0.78, GRASS_TOP);
  crateStack(30.4, -13.2, 2, GRASS_TOP);
  // северные между порталами: компактные газоны с 2 ёлочками, порталы AFK и Trading остаются открытыми
  bed(-4.5, 13.8, 6.6, 4.6);
  addTree(-5.7, 14.3, 0.92, GRASS_TOP);
  addTree(-3.5, 13.5, 0.78, GRASS_TOP);
  bed(15.5, 13.8, 6.6, 4.6);
  addTree(14.3, 14.3, 0.88, GRASS_TOP);
  addTree(16.5, 13.5, 0.8, GRASS_TOP);

  // стопки ящиков по углам площади и у проулков (часть сдвинута, чтобы не пересекать газоны и цоколи кабин)
  crateStack(-12, -15.5, 3);
  crateStack(-15, 16.0, 2);
  crateStack(21, 15.5, 3);
  crateStack(20.5, -15.5, 2);
  crateStack(36.5, 0, 3);
  crateStack(-43.5, -20.5, 3);
  crateStack(-43.5, 20.5, 2);
  crateStack(-24, -42.7, 2, 0.22);
  crateStack(20, -42.7, 2, 0.22);
  crateStack(-24, 42.7, 2, 0.22);
  crateStack(20, 42.7, 3, 0.22);

  dumpster(-30, -20.4, 0.22);
  dumpster(-30, 20.4, 0.22);
  dumpster(37, -20.4, 0.22);
  dumpster(37, 20.4, 0.22);
  dumpster(-24.5, -45.2, 0.22);
  dumpster(26.0, 45.2, 0.22);

  // ───── центральная терраса и монумент ─────
  tblock(MON_X - 11, MON_X + 11, -9, 9, 0, 0.28, terraceMat, PAVE_K);
  tblock(MON_X - 8, MON_X + 8, -6.5, 6.5, 0.28, 0.56, terraceMat, PAVE_K);
  const ringO = 4.6;
  const ringT = 0.5;
  block(MON_X - ringO, MON_X + ringO, -ringO, -ringO + ringT, 0.56, 0.6, darkTile, false);
  block(MON_X - ringO, MON_X + ringO, ringO - ringT, ringO, 0.56, 0.6, darkTile, false);
  block(MON_X - ringO, MON_X - ringO + ringT, -ringO, ringO, 0.56, 0.6, darkTile, false);
  block(MON_X + ringO - ringT, MON_X + ringO, -ringO, ringO, 0.56, 0.6, darkTile, false);

  tblock(MON_X - 1.4, MON_X + 1.4, -1.4, 1.4, 0.56, 0.88, stoneMat, STONE_K);
  tblock(MON_X - 1.1, MON_X + 1.1, -1.1, 1.1, 0.88, 1.2, stoneMat, STONE_K);
  tblock(MON_X - 0.8, MON_X + 0.8, -0.8, 0.8, 1.2, 1.48, stoneMat, STONE_K);
  stat.add(texBox(1.65, 3.2, 1.65, STONE_K), stoneMat, MON_X, 1.48 + 1.6, 0); // до 4.68
  stat.add(box(2.0, 0.16, 2.0), gold, MON_X, 4.76, 0);
  stat.add(texBox(2.3, 0.41, 2.3, STONE_K), stoneMat, MON_X, 5.045, 0); // капитель до 5.25
  addCollider(MON_X, 0, 1.8, 1.8, 1.48, 5.25);

  // табличка-барельеф на лицевой (-z, к спавну) грани постамента (масштаб ~0.8)
  const plqY = 2.8;
  const plqZ = -0.85;
  stat.add(box(1.2, 0.8, 0.05), gold, MON_X, plqY, plqZ - 0.025);
  stat.add(box(1.36, 0.08, 0.08), gold, MON_X, plqY + 0.44, plqZ - 0.04);
  stat.add(box(1.36, 0.08, 0.08), gold, MON_X, plqY - 0.44, plqZ - 0.04);
  stat.add(box(0.08, 0.8, 0.08), gold, MON_X - 0.64, plqY, plqZ - 0.04);
  stat.add(box(0.08, 0.8, 0.08), gold, MON_X + 0.64, plqY, plqZ - 0.04);
  for (let r = 0; r < 5; r++) {
    const ang = (r * Math.PI * 2) / 5;
    stat.add(box(0.12, 0.34, 0.05), gold, MON_X - Math.sin(ang) * 0.14, plqY + Math.cos(ang) * 0.14, plqZ - 0.07, 0, 0, ang);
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
  statue.scale.setScalar(1.1);
  statue.position.set(MON_X, 5.25, 0);
  root.add(statue);

  // ───── уличные фонари (столб ~6.2, масштаб LS) ─────
  const lampSpots: Array<[number, number]> = [
    [-26, 19.6],
    [6, 19.6],
    [34, 19.6],
    [-26, -19.6],
    [6, -19.6],
    [34, -19.6],
    [-38, 35.4],
    [-10, 35.4],
    [18, 35.4],
    [46, 35.4],
    [-38, -35.4],
    [-10, -35.4],
    [18, -35.4],
    [46, -35.4],
  ];
  const lampGlow = glowMat(0xfff2c0, 1.4);
  const LS = 0.73;
  // дуга подкоса консоли (локальные x от столба, y от основания)
  const LAMP_ARC: Array<[number, number]> = [
    [0.1 * LS, 7.1 * LS],
    [0.32 * LS, 7.7 * LS],
    [0.65 * LS, 8.1 * LS],
    [0.98 * LS, 8.28 * LS],
  ];
  for (const [x, z] of lampSpots) {
    const base = 0.22;
    stat.add(cyl(0.36 * LS, 0.4 * LS, 0.2 * LS, 8), pole, x, base + 0.1 * LS, z);
    stat.add(cyl(0.28 * LS, 0.34 * LS, 0.2 * LS, 8), pole, x, base + 0.3 * LS, z);
    stat.add(cyl(0.22 * LS, 0.27 * LS, 0.18 * LS, 8), pole, x, base + 0.49 * LS, z);
    stat.add(cyl(0.3 * LS, 0.3 * LS, 0.04, 8), pole, x, base + 0.4 * LS, z);
    stat.add(cyl(0.12 * LS, 0.18 * LS, 7.82 * LS, 8), pole, x, base + 4.49 * LS, z);
    stat.add(cyl(0.23 * LS, 0.23 * LS, 0.12, 8), pole, x, base + 0.65 * LS, z);
    stat.add(cyl(0.2 * LS, 0.2 * LS, 0.1, 8), pole, x, base + 3.9 * LS, z);
    stat.add(cyl(0.1 * LS, 0.22 * LS, 0.3 * LS, 6), pole, x, base + 8.5 * LS, z);
    stat.add(box(0.96 * LS, 0.1, 0.1), pole, x + 0.58 * LS, base + 8.3 * LS, z);
    for (let k = 0; k < LAMP_ARC.length - 1; k++) {
      const [ax, ay] = LAMP_ARC[k];
      const [bx, by] = LAMP_ARC[k + 1];
      stat.add(box(Math.hypot(bx - ax, by - ay), 0.08, 0.08), pole, x + (ax + bx) / 2, base + (ay + by) / 2, z, 0, 0, Math.atan2(by - ay, bx - ax));
    }
    stat.add(new THREE.TorusGeometry(0.09 * LS, 0.02, 3, 6), pole, x + 0.5 * LS, base + 7.95 * LS, z);
    const lx = x + 1.25 * LS;
    const ly = base + 8.2 * LS;
    stat.add(cyl(0.28 * LS, 0.1 * LS, 0.14, 6), pole, lx, ly - 0.4 * LS, z);
    stat.add(cyl(0.25 * LS, 0.25 * LS, 0.62 * LS, 6), lampGlow, lx, ly, z);
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      stat.add(cyl(0.02, 0.02, 0.7 * LS, 3), pole, lx + Math.sin(a) * 0.27 * LS, ly, z + Math.cos(a) * 0.27 * LS);
    }
    stat.add(cyl(0.5 * LS, 0.5 * LS, 0.04, 6), pole, lx, ly + 0.37 * LS, z);
    stat.add(cyl(0.08 * LS, 0.46 * LS, 0.22 * LS, 6), pole, lx, ly + 0.46 * LS, z);
    stat.add(cyl(0, 0.06 * LS, 0.16 * LS, 4), pole, lx, ly + 0.65 * LS, z);
    addCollider(x, z, 0.4, 0.4, base, base + 8.4 * LS);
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
      const segL = RAMP_L / 4;
      for (let i = 0; i < 4; i++) {
        const cx0 = RAMP_X0 - i * segL;
        const topY = RAMP_H * (((i + 1) * segL) / RAMP_L) + 1.1;
        colliders.push({ minX: cx0 - segL, maxX: cx0, minY: 0, maxY: topY, minZ: zw - 0.35, maxZ: zw + 0.35 });
      }
      // визуально борт RAMP_H + 1.1, коллайдер верхней площадки поднят до RAMP_H + 6.0 (нельзя выпрыгнуть за карту)
      tblock(-HALF_X, RAMP_X0 - RAMP_L, zw - 0.35, zw + 0.35, 0, RAMP_H + 1.1, concreteMat, CONC_K, false);
      addCollider((-HALF_X + RAMP_X0 - RAMP_L) / 2, zw, RAMP_X0 - RAMP_L + HALF_X, 0.7, 0, RAMP_H + 6.0);
    }
    // невысокий бетонный парапет в конце верхней площадки пандуса (сверху видно небо)
    tblock(-67.9, -67.1, zc - (STREET_W + 1.4) / 2, zc + (STREET_W + 1.4) / 2, RAMP_H, RAMP_H + 1.2, concreteMat, CONC_K, false);
    addCollider(-67.5, zc, 0.8, STREET_W + 1.4, RAMP_H, RAMP_H + 6.0);
    stat.add(wedgeGeo(RAMP_L, 0.02, RAMP_H + 0.02, 0.25), whiteTile, RAMP_X0, 0, zc - 1.0, 0, Math.PI);
    stat.add(wedgeGeo(RAMP_L, 0.02, RAMP_H + 0.02, 0.25), whiteTile, RAMP_X0, 0, zc + 1.0, 0, Math.PI);
    // ящики наверху пандуса по бокам и 3 отбойника на въезде
    crateStack(-63, zc - 3.8, 2, RAMP_H);
    crateStack(-63, zc + 3.8, 1, RAMP_H);
    jerseyBarrier(-43.8, zc - 3.6, 0.1);
    jerseyBarrier(-43.8, zc, 0);
    jerseyBarrier(-43.8, zc + 3.6, -0.1);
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
    jerseyBarrier(53.2, zc - 3.2, 0);
    jerseyBarrier(53.2, zc + 3.2, 0);
  }
  // пилястры по бокам туннелей и пояс-карниз на западной лицевой грани эстакады (X = WALL_X0)
  for (const sz of [-1, 1]) {
    const zc = sz * STREET_Z;
    for (const side of [-1, 1]) {
      const pz = zc + side * (TUN_HW + 0.6);
      tblock(WALL_X0 - 0.5, WALL_X0, pz - 0.5, pz + 0.5, 0, WALL_H, concreteMat, CONC_K);
    }
    tblock(WALL_X0 - 0.6, WALL_X0, zc - (TUN_HW + 1.3), zc + (TUN_HW + 1.3), TUN_H + 0.3, TUN_H + 0.65, concreteMat, CONC_K, false);
  }
  // козырёк 0.45 м + парапет 1.1 м
  stat.add(texBox(WALL_X1 - WALL_X0 + 0.8, 0.45, AREA_Z, CONC_K), concreteMat, (WALL_X0 + WALL_X1) / 2 - 0.2, WALL_H + 0.225, 0);
  stat.add(texBox(0.65, 1.1, AREA_Z, CONC_K), concreteMat, WALL_X0 + 0.15, WALL_H + 0.45 + 0.55, 0);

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
  const FH = 3.7;
  let bi = 0;

  type PutFn = (geo: THREE.BufferGeometry, mat: THREE.Material, a: number, y: number, u: number) => void;

  // водосточные трубы по углам фасада: воронка у карниза, кольцевые хомуты с кронштейнами каждые 1.0 м, колено у земли
  const downpipes = (put: PutFn, len: number, wallU: number, inset: number, topY: number): void => {
    const pu = wallU + 0.27;
    const shaftTop = topY - 0.3;
    const shaftBot = 0.32;
    for (const sa of [-1, 1]) {
      const a = sa * (len / 2 - inset);
      put(cyl(0.075, 0.075, shaftTop - shaftBot, 6), pole, a, (shaftTop + shaftBot) / 2, pu);
      put(cyl(0.16, 0.09, 0.3, 6), pole, a, topY - 0.15, pu);
      for (let y = 1.0; y < topY - 0.5; y += 1.0) {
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
    const stem = cyl(0.03, 0.03, 0.14, 6);
    stem.rotateX(Math.PI / 2);
    put(stem, gold, ha, hy, face + 0.07);
    put(new THREE.IcosahedronGeometry(0.06, 0), gold, ha, hy, face + 0.16);
    const cy = 3.55;
    const cw = doorW + 1.0;
    put(box(cw, 0.14, 1.1), fachwerkTimber, 0, cy, wallU + 0.55);
    const dy = 0.48;
    const du = 0.95;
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
    const floors = floorsOverride ?? 4;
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

    const ov = 0.65;
    const rh = Math.min(5.0, 0.36 * dep + 0.5);
    stat.add(gableGeo(len, dep, rh, ov), roofMat, cx, h + 0.55, cz, 0, alongX ? Math.PI / 2 : 0, 0);

    const dormers = Math.max(2, Math.round(len / 9));
    const eave = dep / 2 + ov;
    const uF = dep / 2 - 1.1;
    const dormerBase = h + 0.45 + rh * (1 - (uF + 0.9) / eave) - 0.1;
    for (let k = 0; k < dormers; k++) {
      const a = -len / 2 + (len * (k + 0.5)) / dormers;
      putBox(2.1, 1.8, 2.0, wallMat, a, dormerBase + 0.9, uF - 0.4);
      const cone = new THREE.ConeGeometry(0.7071, 0.95, 4);
      cone.rotateY(Math.PI / 4);
      stat.add(cone, roofMat, px(a, uF - 0.4), dormerBase + 1.8 + 0.475, pz(a, uF - 0.4), 0, 0, 0, alongX ? 2.4 : 2.2, 1, alongX ? 2.2 : 2.4);
      const rFrame = cyl(0.65, 0.65, 0.14, 16);
      rFrame.rotateX(Math.PI / 2);
      put(rFrame, frameWood, a, dormerBase + 0.9, uF + 0.62);
      const rGlass = cyl(0.5, 0.5, 0.18, 16);
      rGlass.rotateX(Math.PI / 2);
      put(normalizeUV(rGlass), windowGlass, a, dormerBase + 0.9, uF + 0.64);
    }
    if (idx % 2 === 0) {
      putBox(1.5, 3.0, 1.5, wallMat, len * 0.25, h + rh + 0.6, 0);
      putTBox(1.8, 0.35, 1.8, stoneMat, STONE_K, len * 0.25, h + rh + 2.2, 0);
    }

    const cols = Math.max(2, Math.round(len / 5.5));
    const span = len / cols;
    const winW = Math.min(2.0, span * 0.5);
    const rectH = 1.7;
    const wallU = dep / 2;
    for (let f = 0; f < floors; f++) {
      const wy = f * FH + 0.75;
      for (let c = 0; c < cols; c++) {
        const a = -len / 2 + span * (c + 0.5);
        if (f === 0 && Math.abs(a) < 1.8) continue;
        put(archGeo(winW + 0.36, rectH + 0.08, 0.12), frameWood, a, wy - 0.04, wallU + 0.04);
        put(windowGeo(winW, rectH, 0.16), windowGlass, a, wy, wallU + 0.07);
        putBox(0.09, rectH + winW * 0.42, 0.2, frameWood, a, wy + (rectH + winW * 0.42) / 2, wallU + 0.09);
        putBox(winW, 0.09, 0.2, frameWood, a, wy + rectH, wallU + 0.09);
        putTBox(winW + 0.5, 0.18, 0.34, stoneMat, STONE_K, a, wy - 0.09, wallU + 0.13);
      }
    }
    for (let c = 0; c <= cols; c++) {
      const a = -len / 2 + span * c;
      putBox(0.38, h, 0.22, pilasterMat, a, h / 2, wallU + 0.04);
    }
    put(scaleUV(archGeo(2.3, 2.0, 0.14), STONE_K), stoneMat, 0, 0.2, wallU + 0.04);
    put(archGeo(1.9, 1.8, 0.2), doorMat, 0, 0.2, wallU + 0.07);
    putTBox(3.0, 0.16, 1.0, stoneMat, STONE_K, 0, 0.08, wallU + 0.5);
    downpipes(put, len, wallU, 0.55, h - 0.15);
    ridgeBeam(cx, cz, h + 0.55 + rh, alongX, len + ov * 2 + 0.6);
    doorDetails(put, wallU, 1.9, 1.8);

    // окна на боковых торцах угловых зданий (убирает глухие стены на поворотах улиц)
    if (sideWindows) {
      const sCols = 2;
      const sSpan = dep / sCols;
      const sWinW = Math.min(1.85, sSpan * 0.45);
      const sRectH = 1.55;
      for (const endSign of [-1, 1]) {
        const ex = alongX ? endSign : 0;
        const ez = alongX ? 0 : endSign;
        const ryEnd = alongX ? (endSign > 0 ? Math.PI / 2 : -Math.PI / 2) : endSign > 0 ? 0 : Math.PI;
        const bx = cx + ex * (len / 2);
        const bz = cz + ez * (len / 2);
        for (let f = 0; f < floors; f++) {
          const wy = f * FH + 0.78;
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
    const floors = 4; // h = 14.8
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

    const rh = 4.6;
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
      const wy = f * FH + 0.78;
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
        put(archGeo(1.95, 1.55, 0.11), fachwerkTimber, a, wy - 0.04, wallU + 0.04);
        put(windowGeo(1.72, 1.44, 0.15), windowGlass, a, wy, wallU + 0.07);
        putBox(0.1, 2.16, 0.2, fachwerkTimber, a, wy + 1.08, wallU + 0.09);
        putBox(1.72, 0.1, 0.2, fachwerkTimber, a, wy + 1.44, wallU + 0.09);
      }
    }
    put(archGeo(2.7, 2.1, 0.14), fachwerkTimber, 0, 0.2, wallU + 0.04);
    put(archGeo(2.2, 1.9, 0.2), doorMat, 0, 0.2, wallU + 0.07);
    downpipes(put, len, wallU, 0.8, h - 0.05);
    ridgeBeam(cx, cz, h + 0.2 + rh, alongX, len + 1.8 + 0.6);
    doorDetails(put, wallU, 2.2, 1.9);
    // веранда: пол 0..0.28 (<= STEP), 5 стоек, навес ровно под карнизом 2-го этажа
    const pX0 = cx - dep / 2 - 2.3;
    const pX1 = cx - dep / 2;
    tblock(pX0, pX1, cz - len * 0.46, cz + len * 0.46, 0, 0.28, woodMat, WOOD_K);
    for (let pz0 = cz - len * 0.42; pz0 <= cz + len * 0.42 + 0.1; pz0 += (len * 0.84) / 4) {
      stat.add(box(0.24, 3.2, 0.24), fachwerkTimber, pX0 + 0.3, 0.28 + 1.6, pz0);
      addCollider(pX0 + 0.3, pz0, 0.3, 0.3, 0.28, 3.48);
    }
    stat.add(box(3.1, 0.22, len * 0.94), roofTerra, (pX0 + pX1) / 2, 3.65, cz, 0, 0, 0.12);
  };

  // северный и южный ряды зданий (Z = ±53.5, dep = 13 -> фасад на ±47.0, задняя стена ±60.0)
  const rowXs = [-37, -12, 13, 38];
  for (let i = 0; i < rowXs.length; i++) {
    const bx = rowXs[i];
    const side = i === 0 || i === 3;
    building(bx, 53.5, 22, 13, '-z', i % 3, 4, i % 2 === 0, side);
    building(bx, -53.5, 22, 13, '+z', (i + 1) % 3, 4, i % 2 !== 0, side);
  }
  for (const sz of [-1, 1]) {
    stat.add(box(128, 0.25, 13), bedGrassMat, 0, 0.2, sz * 62.5);
    for (const ax of [-48, -24, 0, 24, 48]) {
      addTree(ax, sz * 61.5, 1.05, 0.32, false);
    }
  }

  // западные дома (dep = 12): внутренние по бокам от Summon и внешние фланги за пандусами
  building(-56, -13.0, 13, 12, '+x', 2, 4, false, true);
  building(-56, 13.0, 13, 12, '+x', 0, 4, true, true);
  building(-58, -41.0, 10, 12, '+x', 0, 4, true, true);
  building(-58, 41.0, 10, 12, '+x', 1, 4, false, true);

  // восточная сторона площади (фасад на X = 41.0): центральный фахверк + два кирпичных крыла
  fachwerkBuilding(47, 0, 18, 12, '-x');
  building(47, -14.0, 9.0, 12, '-x', 1, 4, true, true);
  building(47, 14.0, 9.0, 12, '-x', 0, 4, false, true);

  // ═════════════ замкнутый периметр: заборы в проулках и щелях, ёлки у стен ═════════════
  // проулки между домами северного и южного рядов (просветы [-26,-23], [-1,2], [24,27]): перегородка в глубине
  for (const [gx0, gx1] of [[-26, -23], [-1, 2], [24, 27]]) fenceNS(gx0, gx1, 49.8, 51.2, 3.8);
  // восточные проходы между крайним домом и эстакадой
  fenceNS(48.8, 56.2, 47.2, 49.0, 4.2);
  addTree(54.6, 45.4, 1.0, 0.22);
  addTree(52.4, 45.9, 0.85, 0.22);
  addTree(54.6, -45.4, 1.0, 0.22);
  addTree(52.4, -45.9, 0.85, 0.22);
  // коридор позади восточных домов: торцы
  fenceNS(52.8, 56.2, 17.2, 18.6, 4.2);
  // западные углы и зона позади Summon
  fenceNS(-52.3, -47.7, 45.8, 47.4, 4.2);
  fenceNS(-52.6, -51.2, 34.5, 36.2, 4.2);
  fenceNS(-51.0, -49.5, 19.3, 22.4, 4.0);
  fenceNS(-50.6, -48.4, 6.4, 10.0, 4.5);
  // снаружи у западных домов: ёлочки у бортов верхней площадки пандусов
  for (const sz of [-1, 1]) {
    addTree(-65, sz * 20, 1.0, 0.02);
    addTree(-66.3, sz * 21.8, 0.85, 0.02);
    addTree(-65, sz * 36, 1.0, 0.02);
    addTree(-66.3, sz * 37.6, 0.85, 0.02);
  }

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
  stageGeo.rotateY(Math.PI); // полукруг смотрит вперёд на площадь (+X)
  stat.add(stageGeo, stageMat, STAGE_CX, 0, 0);
  for (let i = 0; i < Math.ceil(STAGE_R); i++) {
    const d2 = STAGE_R * STAGE_R - (i + 0.5) * (i + 0.5);
    if (d2 <= 0) continue;
    addCollider(STAGE_CX + i + 0.5, 0, 1, Math.sqrt(d2) * 2, 0, STAGE_H);
  }
  // прямая часть сцены позади полукруга (под колонками и табло); полукруг доходит до края площади X = PLAZA_X0 = -30.0
  block(-43.0, STAGE_CX, -STAGE_R, STAGE_R, 0, STAGE_H, stageMat);
  const arcGlow = new THREE.TorusGeometry(STAGE_R - 0.14, 0.06, 6, 36, Math.PI);
  arcGlow.rotateZ(-Math.PI / 2);
  arcGlow.rotateX(-Math.PI / 2);
  stat.add(arcGlow, tealGlow, STAGE_CX, STAGE_H + 0.03, 0);

  // 4 ступеньки (по 0.275) спускаются на площадь
  for (let i = 0; i < 4; i++) {
    const x1 = -26.4 - i * 0.9;
    const top = 0.275 * (i + 1);
    block(x1 - 0.9, x1, -5.0, 5.0, 0, top, stageMat);
    stat.add(box(0.1, 0.05, 10.0), tealGlow, x1 - 0.05, top + 0.025, 0);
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
    const flow = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 9.5), flowMat);
    flow.position.set(-42.5, 5.6, sz * 10.2);
    flow.rotation.y = Math.PI / 2;
    root.add(flow);
  }

  floorDisc(SUMMON_X, STAGE_H, 0, 2.4, TEAL);
  addZone({ id: 'summon', kind: 'summon', title: 'Summon!', x: SUMMON_X, y: STAGE_H, z: 0, r: 2.8 }, TEAL, 2.6);

  block(-46.0, -43.0, -9.8, 9.8, 0, 16.5, wallMetal);
  block(-49.0, -46.0, -7.5, 7.5, 0, 16.5, wallMetal);
  // колонки по бокам сцены: лицевая грань на X = SPX
  const SPX = -40.2;
  for (const sz of [-1, 1]) {
    const cz = sz * 7.4;
    const swH = 8.2;
    tblock(-43.0, SPX, cz - 2.0, cz + 2.0, 0, swH, speakerMat, METAL_K);
    for (const ez of [-1.95, 1.95]) stat.add(box(0.06, swH, 0.06), tealGlow, SPX + 0.04, swH / 2, cz + ez);
    stat.add(box(0.06, 0.06, 4.0), tealGlow, SPX + 0.04, swH, cz);
    for (const [fy, fr] of [
      [2.6, 1.3],
      [5.8, 1.0],
    ] as Array<[number, number]>) {
      stat.add(cyl(fr * 0.45, fr * 0.92, 0.35, 16), stageMat, SPX - 0.1, fy, cz, 0, 0, Math.PI / 2);
      stat.add(new THREE.SphereGeometry(fr * 0.28, 12, 8), pole, SPX + 0.08, fy, cz);
      const rimGeo = new THREE.TorusGeometry(fr, 0.07, 6, 20);
      rimGeo.rotateY(Math.PI / 2);
      const rim = new THREE.Mesh(rimGeo, tealGlow);
      rim.position.set(SPX + 0.12, fy, cz);
      root.add(rim);
      woofers.push(rim);
      // защитная решётка: тонкие планки по кругу радиусом 1.25·fr перед вуфером
      const gr = fr * 1.25;
      const gStep = 0.4;
      const gN = Math.floor((gr - 0.2) / gStep);
      for (let k = -gN; k <= gN; k++) {
        const dy = k * gStep;
        stat.add(box(0.04, 0.04, 2 * Math.sqrt(gr * gr - dy * dy)), steelMat, SPX + 0.24, fy + dy, cz);
      }
    }
    // фазоинверторы: трубка-порт с фланцем и тёмным внутренним кругом
    for (const pz of [-0.95, 0.95]) {
      const tube = new THREE.CylinderGeometry(0.3, 0.3, 0.3, 10, 1, true);
      tube.rotateZ(Math.PI / 2);
      stat.add(tube, pole, SPX + 0.175, 7.4, cz + pz);
      const flange = cyl(0.38, 0.38, 0.05, 10);
      flange.rotateZ(Math.PI / 2);
      stat.add(flange, steelMat, SPX + 0.03, 7.4, cz + pz);
      const inner = cyl(0.24, 0.24, 0.04, 10);
      inner.rotateZ(Math.PI / 2);
      stat.add(inner, darkMat, SPX + 0.06, 7.4, cz + pz);
    }
    // угловые металлические накладки на лицевых углах корпуса
    for (const ez of [-1, 1]) for (const ey of [0.4, swH - 0.4]) stat.add(box(0.1, 0.7, 0.55), steelMat, SPX + 0.06, ey, cz + ez * 1.6);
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
  const titlePlane = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 2.6), titleMat);
  titlePlane.position.set(-42.9, 5.8, 0);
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
  makeBoard(boardTex, 11.5, 6.2, -42.8, 11.4, 0, Math.PI / 2, 0, TEAL);

  const LB_X = -29.5;
  const LB_Z = 14.0;
  const lbYaw = Math.PI * 0.72;
  makeBoard(leaderboardTexture(), 8.6, 6.2, LB_X, 5.6, LB_Z, lbYaw, 0.16, 0x4aa3ff);
  for (const side of [-1, 1]) {
    const lbx = LB_X + Math.cos(lbYaw) * side * 3.1 - Math.sin(lbYaw) * 0.5;
    const lbz = LB_Z - Math.sin(lbYaw) * side * 3.1 - Math.cos(lbYaw) * 0.5;
    stat.add(cyl(0.2, 0.25, 4.2, 10), pole, lbx, 2.1, lbz);
    addCollider(lbx, lbz, 0.6, 0.6, 0, 4.2);
  }

  // ───── порталы AFK World и Trading Plaza (не перекрыты ёлкой, сочный цвет внутри кольца) ─────
  const portalStone = stdMat(0x3a4154, 0.45, 0.55);
  const RING_R = 2.35;
  const RING_CY = 3.0;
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
    // двухступенчатый восьмиугольный пьедестал 0..0.32..0.60 (радиус <= 1.58 — внутри коллайдера 3.2×3.2)
    stat.add(stoneCyl(1.52, 1.55, 0.32, 8), stoneMat, ringX, 0.16, ringZ);
    stat.add(stoneCyl(1.0, 1.2, 0.28, 8), stoneMat, ringX, 0.46, ringZ);
    addCollider(ringX, ringZ, 3.2, 3.2, 0, 0.6);
    // боковые контрфорсы (~0.75): целиком внутри коллайдера
    for (const sx of [-1, 1]) {
      const px = ringX + sx * 1.17 * cosY;
      const pz = ringZ - sx * 1.17 * sinY;
      const fx = ringX + sx * 1.34 * cosY;
      const fz = ringZ - sx * 1.34 * sinY;
      stat.add(texBox(0.42, 0.29, 0.75, STONE_K), stoneMat, px, 0.455, pz, 0, yaw, 0);
      stat.add(texBox(0.23, 0.15, 0.52, STONE_K), stoneMat, fx, 0.41, fz, 0, yaw, 0);
    }
    // арка
    stat.add(new THREE.TorusGeometry(RING_R, 0.41, 8, 12), portalStone, ringX, RING_CY, ringZ, 0, yaw, 0);
    stat.add(new THREE.TorusGeometry(RING_R - 0.35, 0.06, 6, 24), glowMat(color, 1.45), ringX, RING_CY, ringZ, 0, yaw, 0);
    stat.add(new THREE.TorusGeometry(RING_R - 1.0, 0.034, 6, 24), glowMat(color, 1.35), ringX, RING_CY, ringZ, 0, yaw, 0);
    // внешняя сегментированная окантовка: 16 каменных блоков на радиусе 2.85 (низ скрыт пьедесталом, верх — замковый камень)
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8;
      if (k === 4 || RING_CY + 2.85 * Math.sin(a) < 0.8) continue;
      const blk = texBox(0.94, 0.22, k % 2 === 0 ? 0.97 : 0.86, STONE_K);
      blk.rotateZ(a - Math.PI / 2);
      blk.translate(2.85 * Math.cos(a), 2.85 * Math.sin(a), 0);
      stat.add(blk, stoneMat, ringX, RING_CY, ringZ, 0, yaw, 0);
    }
    // 8 рунических светящихся вставок по окружности (сквозные, видны с обеих сторон)
    for (let k = 0; k < 8; k++) {
      const a = (22.5 + k * 45) * (Math.PI / 180);
      const rune = box(0.17, 0.41, 0.88);
      rune.rotateZ(a - Math.PI / 2);
      rune.translate(RING_R * Math.cos(a), RING_R * Math.sin(a), 0);
      stat.add(rune, glowMat(color, 1.45), ringX, RING_CY, ringZ, 0, yaw, 0);
    }
    // замковый камень наверху
    stat.add(texBox(1.05, 0.45, 1.1, STONE_K), stoneMat, ringX, RING_CY + RING_R - 0.3, ringZ, 0, yaw, 0);
    stat.add(texBox(1.4, 0.5, 1.25, STONE_K), stoneMat, ringX, RING_CY + RING_R + 0.25, ringZ, 0, yaw, 0);

    // вращающийся вихрь внутри кольца
    const vmat = new THREE.MeshBasicNodeMaterial({
      map: vortexTex,
      color,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    ownMats.push(vmat);
    const fill = new THREE.Mesh(new THREE.CircleGeometry(RING_R - 0.36, 24), vmat);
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
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.75), smat);
    sign.rotation.y = Math.atan2(toX, toZ);
    sign.position.set(ringX, RING_CY + RING_R + 1.15, ringZ);
    root.add(sign);

    floorDisc(discX, 0, discZ, 3.0, color);
    // круг активации с рунами (чуть над полом, под радиус зоны)
    const padMat = new THREE.MeshBasicNodeMaterial({ map: padTex, color, transparent: true, depthWrite: false, toneMapped: false });
    ownMats.push(padMat);
    const padGeo = new THREE.CircleGeometry(2.9, 48);
    padGeo.rotateX(-Math.PI / 2);
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(discX, 0.03, discZ);
    pad.renderOrder = 2;
    root.add(pad);
    addZone({ id, kind, title, x: discX, y: 0, z: discZ, r: 2.9, exit }, color, 2.9);
  };
  makePortal(
    'afk',
    'afk',
    'AFK World',
    'Stand in AFK for Free Coins!',
    -19.0,
    12.5,
    -14.5,
    7.8,
    0x19c8ff,
    '#52dfff',
    { x: -10.0, z: 4.0, heading: Math.atan2(-4.5, 3.8) },
  );
  makePortal('trading', 'trading', 'Trading Plaza', '50 Players', 29.0, 12.5, 24.5, 7.8, 0xffd02a, '#ffd84a');

  // ═════════════ 24 кабинки на металлических подиумах и наклонённые билборды ═════════════
  const POD_SIZE = 5.4;
  const POD_BASE = 0.22;
  const POD_H = 0.28;
  const POD_TOP = POD_BASE + POD_H; // 0.50 (перепад от цоколя 0.38 <= STEP)
  const POD_Z = 38.2;
  const POD_OFFSETS = [-8.7, -2.9, 2.9, 8.7];

  const BOARD_W = 14.5;
  const BOARD_H = 7.2;
  const BOARD_Y = 10.2;
  const BOARD_Z = 41.5;
  const POST_Z = 44.3;
  const POST_H = 10.8;
  const ARC_R = 2.6;
  const BOARD_TILT = 0.42;

  const podGreen = glowMat(0x22ee44, 1.35);
  const podRed = glowMat(0xff2222, 1.35);
  const podPadMat = texMat(podPadTexture(), 0.45);
  podPadMat.metalness = 0.25;
  const beamMat = stdMat(0x32374a, 0.5, 0.5);

  const BLOCKS: BlockSpec[] = [
    {
      key: 'desert',
      title: 'Desert',
      cx: -24,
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
      cx: 32,
      sz: -1,
      kind: 'match',
      mapId: 'cameraman_hq',
      board: mapBoardTexture('cameraman_hq', '#3fc2ff', 'CAMERAMAN HQ SIEGE'),
      neon: 0x2fa8ff,
    },
    {
      key: 'toilet_hq',
      title: 'Toilet HQ',
      cx: -24,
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
      cx: 32,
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
  squareRing(frameGb, podGreen, 0, 0, 0, POD_SIZE / 2 - 0.32, 0.3, 0.07);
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

  const foliageMat = texMat(foliageTexture(3, 2), 0.85);
  // кусты только на разделителях между блоками: координаты копятся здесь, InstancedMesh создаётся ровно под их число
  const bushSpots: Array<[number, number, number, number]> = [];

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  const AX_Y = new THREE.Vector3(0, 1, 0);

  const makePod = (spec: BlockSpec, index: number, x: number, atlas: LabelAtlas): void => {
    const z = spec.sz * POD_Z;
    const fwd = -spec.sz;
    const endless = spec.endless === true;
    // металлическая плита 0.38..0.50 поверх общего цоколя блока
    stat.add(box(POD_SIZE, 0.12, POD_SIZE), podPadMat, x, POD_BASE + 0.22, z);
    addCollider(x, z, POD_SIZE, POD_SIZE, POD_BASE, POD_TOP);

    const idx = pods.length;
    const fy = POD_TOP + 0.035;
    q.identity();
    frameGreen.setMatrixAt(idx, m.compose(p.set(x, fy, z), q, sc.set(1, 1, 1)));
    frameRed.setMatrixAt(idx, m.compose(p.set(x, fy, z), q, sc.set(0, 0, 0)));

    // ячейка подписи в атласе блока: UV-окно [index/4, (index+1)/4], геометрия сразу в мировых координатах
    const labelGeo = new THREE.PlaneGeometry(4.4, 2.2);
    const luv = labelGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < luv.count; i++) luv.setX(i, (index + luv.getX(i)) / POD_OFFSETS.length);
    labelGeo.rotateY(fwd > 0 ? 0 : Math.PI);
    labelGeo.translate(x, POD_TOP + 2.3, z - fwd * 1.9);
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
      r: 2.4,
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
      const px = cx + side * 8.4;
      stat.add(cyl(0.30, 0.36, POST_H, 10), beamMat, px, POD_BASE + POST_H / 2, zp);
      addCollider(px, zp, 0.8, 0.8, POD_BASE, POD_BASE + POST_H);
      const arc = new THREE.TorusGeometry(ARC_R, 0.28, 8, 16, Math.PI / 2);
      if (side < 0) stat.add(arc, beamMat, px + ARC_R, POD_BASE + POST_H, zp, 0, 0, Math.PI / 2);
      else stat.add(arc, beamMat, px - ARC_R, POD_BASE + POST_H, zp);
      const hx = cx + side * 3.8;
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
    stat.add(box(10.8, 0.45, 0.45), beamMat, cx, barY, zp);
  };

  const endlessHeader = endlessHeaderTexture();
  textures.push(endlessHeader);
  const headerMat = new THREE.MeshBasicNodeMaterial({ map: endlessHeader, transparent: true, depthWrite: false, toneMapped: false });
  ownMats.push(headerMat);

  for (const spec of BLOCKS) {
    makeBoardRig(spec);
    // общий цоколь блока: 4 кабинки вплотную (0.22..0.38)
    tblock(spec.cx - 11.6, spec.cx + 11.6, spec.sz * POD_Z - 2.9, spec.sz * POD_Z + 2.9, POD_BASE, POD_BASE + 0.16, stoneMat, STONE_K);
    const atlas = makeAtlas();
    for (let i = 0; i < POD_OFFSETS.length; i++) makePod(spec, i, spec.cx + POD_OFFSETS[i], atlas);
    root.add(new THREE.Mesh(mergeGeo(atlas.parts), atlas.mat));
    if (spec.kind === 'match' && spec.endless) {
      const header = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 2.6), headerMat);
      header.position.set(spec.cx, BOARD_Y + 5.0, spec.sz * POST_Z);
      header.rotation.y = spec.sz > 0 ? Math.PI : 0;
      root.add(header);
    }
  }

  // ───── разделители между блоками и по внешним краям (Z = ±38.2) ─────
  const rockMat = stdMat(0x7a563c, 0.05, 0.92);
  // глыбы: [dx, dz, ширина, высота, поворот Y, наклон Z]
  const ROCK_CHUNKS: Array<[number, number, number, number, number, number]> = [
    [-0.7, 0.4, 2.0, 1.6, 0.4, 0.08],
    [0.9, -0.6, 1.6, 1.1, -0.7, -0.12],
    [0.3, 1.3, 1.4, 0.8, 1.1, 0.1],
  ];
  const rockSep = (x: number, z: number, variant: number): void => {
    const n = variant % 2 === 0 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const [dx, dz, w, h, ry, rz] = ROCK_CHUNKS[i];
      const k = 0.9 + hash(variant * 7 + i) * 0.2;
      const geo = new THREE.IcosahedronGeometry(1, 0);
      stat.add(geo, rockMat, x + dx, POD_BASE + h * k * 0.4, z + dz * (variant % 2 === 0 ? 1 : -1), 0, ry, rz, (w * k) / 2, (h * k) / 2, (w * k * 0.85) / 2);
    }
    addCollider(x, z, 3.4, 4.6, POD_BASE, POD_BASE + 1.6);
  };
  const curbSep = (x: number, z: number): void => {
    tblock(x - 1.7, x + 1.7, z - 2.3, z + 2.3, 0, 0.32, stoneMat, STONE_K);
    stat.add(box(2.8, 0.06, 4.0), bedGrassMat, x, 0.32 + 0.03, z);
    bushSpots.push([x - 0.6, 0.35, z - 0.7, 0.85]);
    bushSpots.push([x + 0.55, 0.35, z + 0.75, 0.78]);
  };
  const SEP_X = [-38.5, -10.0, 18.0, 46.0];
  for (let i = 0; i < SEP_X.length; i++) {
    const x = SEP_X[i];
    // север: у Endless (X = 18, 46) — скалы, западнее — бордюры; юг: бордюры везде
    if (x >= 18) rockSep(x, POD_Z, i);
    else curbSep(x, POD_Z);
    curbSep(x, -POD_Z);
  }

  const bushMesh = new THREE.InstancedMesh(bushGeo(), foliageMat, bushSpots.length);
  q.identity();
  for (let i = 0; i < bushSpots.length; i++) {
    const [bx, by, bz, bs] = bushSpots[i];
    const s = bs * (0.92 + hash(i * 13 + 5) * 0.2);
    bushMesh.setMatrixAt(i, m.compose(p.set(bx, by + 0.35 * s, bz), q, sc.set(s, s * 0.75, s)));
    bushMesh.setColorAt(i, col.setHex(i % 2 === 0 ? 0xe2ffd8 : 0xc6f5bc));
  }

  stat.build(root, true, true);

  bushMesh.castShadow = false;
  bushMesh.receiveShadow = true;
  bushMesh.instanceMatrix.needsUpdate = true;
  if (bushMesh.instanceColor) bushMesh.instanceColor.needsUpdate = true;
  frameGreen.instanceMatrix.needsUpdate = true;
  frameRed.instanceMatrix.needsUpdate = true;
  root.add(bushMesh, frameGreen, frameRed);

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
    spawn: { x: MON_X, z: -12.5, heading: 0 },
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
      trunkMesh.dispose();
      for (const tm of tierMeshes) tm.dispose();
      bollardMesh.dispose();
      frameGreen.dispose();
      frameRed.dispose();
      root.removeFromParent();
    },
  };
}