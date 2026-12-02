import * as THREE from 'three/webgpu';
import { MAPS } from '../core/data/maps';
import type { MapDef, MapId, Vec2 } from '../core/types';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';

/**
 * MapBuilder — процедурные 3D-арены (Neon City Street, Cameraman Reactor HQ).
 * Дорога строится по MapDef.path, зоны blocked получают реальные объекты
 * (ворота, плаза, киоск, реакторы, канал). Всё статическое сливается в
 * минимум мешей; анимируются только порталы, кристаллы базы и огни.
 */
export interface BuiltMap {
  root: THREE.Group;
  /** Цвет фона сцены под эту карту. */
  background: number;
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
function addGround(bd: Build, def: MapDef, outer: number, tileBase: string, tileLine: string): void {
  const big = new THREE.Mesh(
    new THREE.PlaneGeometry(160, 160).rotateX(-HP),
    new THREE.MeshStandardNodeMaterial({ color: outer, roughness: 0.95, metalness: 0.05 }),
  );
  big.position.y = -0.02;
  bd.root.add(big);
  bd.disposables.push(big.material as THREE.Material);

  const b = def.bounds;
  const tex = gridTexture(tileBase, tileLine, b.w / 4, b.d / 4);
  const mat = new THREE.MeshStandardNodeMaterial({ map: tex, roughness: 0.85, metalness: 0.1 });
  const zone = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.d).rotateX(-HP), mat);
  zone.position.set(b.x + b.w / 2, 0, b.z + b.d / 2);
  zone.receiveShadow = true;
  bd.root.add(zone);
  bd.disposables.push(tex, mat);
}

function addRoad(bd: Build, def: MapDef, base: string, edgeCol: string, dash: string, neon: number): void {
  const tex = roadTexture(base, edgeCol, dash);
  const mat = new THREE.MeshStandardNodeMaterial({ map: tex, roughness: 0.7, metalness: 0.15, side: THREE.DoubleSide });
  bd.disposables.push(tex, mat);
  const { b } = bd.group(0, 0, 0, 0, false);
  const half = def.roadHalfWidth;
  const edge = glowMat(neon, 2.2);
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
  const { g, b } = bd.group(a.x + dx * 0.6, 0, a.z + dz * 0.6, headingOf(dx, dz));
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
  const { b } = bd.group(c.x, 0, c.z, headingOf(dx, dz));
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
  addGround(bd, def, 0x0a0818, '#1b1638', '#37307a');
  addRoad(bd, def, '#0f0e1c', '#3a3a5a', '#8a8aa8', 0x35f0ff);
  addPortal(bd, def, 0x35f0ff);
  addGate(bd, def, 0x4dff9a);
  addLamps(bd, def, 0xffd27a);

  // небоскрёбы: высокие — сзади/слева (камера смотрит с +x/+z), низкие — спереди
  const winTex = windowTexture();
  const winMat = new THREE.MeshStandardNodeMaterial({
    color: 0x14122a,
    roughness: 0.6,
    metalness: 0.3,
    emissive: 0xffffff,
    emissiveMap: winTex,
    emissiveIntensity: 1.25,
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
  f.b.add(cyl(2.3, 2.45, 0.4, 28), stdMat(0x2a2a40, 0.4, 0.5), 0, 0.2, 0);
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
  ks.b.add(box(3.4, 2.3, 3.0), stdMat(0x2a1f4a, 0.4, 0.5), 0, 1.15, 0);
  ks.b.add(box(4.0, 0.22, 3.6), stdMat(0x15101f, 0.5, 0.4), 0, 2.4, 0);
  ks.b.add(box(4.05, 0.08, 3.65), glowMat(0xff3df0, 2.8), 0, 2.22, 0);
  ks.b.add(box(2.6, 0.9, 0.05), glowMat(0x35f0ff, 2.2), 0, 1.35, 1.53);
  ks.b.add(box(1.6, 0.35, 0.06), glowMat(0xffd27a, 2.6), 0, 2.0, 1.54);
}

// ───────────── Cameraman Reactor HQ ─────────────
const BRIDGE = { x: 6, z0: 4.2, z1: 9.8, h: 0.36, ramp: 1.2, half: 2.2 };

function reactor(bd: Build, cx: number, cz: number, r: number, h: number, core: number): void {
  const s = bd.group(cx, 0, cz, 0, true);
  const steel = stdMat(0x2b3140, 0.8, 0.35);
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
  addGround(bd, def, 0x090b11, '#1b2130', '#364360');
  addRoad(bd, def, '#12151d', '#4a5570', '#d8a640', 0xff9d3d);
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

  if (id === 'neon_city') {
    buildNeonCity(bd, def);
    background = 0x0a0618;
  } else {
    buildReactorHq(bd, def);
    background = 0x080c14;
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
