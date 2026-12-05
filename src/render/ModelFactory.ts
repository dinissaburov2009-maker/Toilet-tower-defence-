import * as THREE from 'three/webgpu';
import type { EnemyId, UnitId } from '../core/types';
import { UNITS } from '../core/data/units';
import type { EnemyModel, EnemyModelPart } from './EnemyRenderer';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';
import { AssetLoader } from './AssetLoader';

/** Общий загрузчик внешних GLB-моделей (инициализируется в App.tsx). */
export const assetLoader = new AssetLoader();

/** Ревизия загруженных ассетов: растёт при каждой догрузке .glb. */
export function getTowerAssetRev(): number {
  return assetLoader.getRev();
}

/**
 * ModelFactory — процедурные Roblox-style модели без внешних файлов.
 *  • buildTower(unitId, level)  -> TowerRig: 5 визуальных уровней на юнит + анимации.
 *  • buildEnemyModel(enemyId)   -> EnemyModel для EnemyRenderer.registerModel().
 * Все башни моделируются в «пространстве 2.6 ед. высотой» и масштабируются
 * до UnitDef.height. Лицо/ствол смотрит в +Z; yaw = tower.aim = atan2(dx, dz).
 */

// ───────────── примитивы ─────────────
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 12) => new THREE.CylinderGeometry(rt, rb, h, seg);
const sph = (r: number, ws = 12, hs = 8) => new THREE.SphereGeometry(r, ws, hs);
const tor = (r: number, tube: number, seg = 24) => new THREE.TorusGeometry(r, tube, 8, seg);
const oct = (r: number) => new THREE.OctahedronGeometry(r);
const HP = Math.PI / 2;

const M_DARK = stdMat(0x15151c, 0.6, 0.4);
const M_METAL = stdMat(0x6b7285, 0.85, 0.35);
const M_STEEL = stdMat(0xb4bacb, 0.8, 0.3);

/** Цвет неоновых колец основания по уровню 1..5. */
const LV_COLOR = [0x9aa4c0, 0x4de1ff, 0x7dff3d, 0xffc83d, 0xff3df0];

// ───────────── риг башни ─────────────
interface Spinner {
  obj: THREE.Object3D;
  axis: 0 | 1 | 2;
  speed: number;
}
interface Pulser {
  obj: THREE.Object3D;
  amp: number;
  speed: number;
  phase: number;
  fire: boolean;
}
interface Recoil {
  obj: THREE.Object3D;
  z0: number;
  dist: number;
}

export class TowerRig {
  readonly root = new THREE.Group();
  readonly scaleG = new THREE.Group();
  readonly yaw = new THREE.Group();
  readonly stunMark: THREE.Mesh;
  readonly height: number;
  readonly spinners: Spinner[] = [];
  readonly pulsers: Pulser[] = [];
  readonly recoils: Recoil[] = [];
  readonly assetRev: number;
  /** Цельная GLB-модель: слегка наклоняется при выстреле. */
  kickObj: THREE.Object3D | null = null;

  constructor(
    readonly unitId: UnitId,
    readonly level: number,
  ) {
    this.assetRev = assetLoader.getRev();
    const s = UNITS[unitId].height / 2.6;
    this.height = UNITS[unitId].height;
    this.scaleG.scale.set(s, s, s);
    this.scaleG.add(this.yaw);
    this.root.add(this.scaleG);
    this.stunMark = new THREE.Mesh(tor(0.5, 0.06, 16), glowMat(0xffe14a, 3));
    this.stunMark.rotation.x = HP;
    this.stunMark.position.y = 3.15;
    this.stunMark.visible = false;
    this.scaleG.add(this.stunMark);
  }

  /** Вызывать каждый кадр. Без аллокаций. */
  update(t: number, sinceFire: number, stunned: boolean, aim: number, dt: number): void {
    let d = aim - this.yaw.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw.rotation.y += d * Math.min(1, dt * 14);

    const kick = sinceFire < 0.16 ? 1 - sinceFire / 0.16 : 0;
    for (let i = 0; i < this.spinners.length; i++) {
      const s = this.spinners[i];
      if (s.axis === 0) s.obj.rotation.x += s.speed * dt;
      else if (s.axis === 1) s.obj.rotation.y += s.speed * dt;
      else s.obj.rotation.z += s.speed * dt;
    }
    for (let i = 0; i < this.pulsers.length; i++) {
      const p = this.pulsers[i];
      const k = 1 + p.amp * Math.sin(t * p.speed + p.phase) + (p.fire ? kick * 0.45 : 0);
      p.obj.scale.set(k, k, k);
    }
    for (let i = 0; i < this.recoils.length; i++) {
      const r = this.recoils[i];
      r.obj.position.z = r.z0 - kick * r.dist;
    }
    if (this.kickObj) this.kickObj.rotation.x = -kick * 0.08;
    this.stunMark.visible = stunned;
    if (stunned) this.stunMark.rotation.z += 6 * dt;
  }

  setShadows(on: boolean): void {
    this.root.traverse((o: THREE.Object3D) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = on;
    });
  }

  dispose(): void {
    disposeGeometries(this.root);
  }
}

// ───────────── контекст сборки ─────────────
class Ctx {
  readonly rig: TowerRig;
  readonly fixed = new GeoBatch(); // не вращается (основание)
  readonly body = new GeoBatch(); // вращается вместе с yaw
  private readonly subs: Array<{ g: THREE.Group; b: GeoBatch }> = [];

  constructor(unitId: UnitId, readonly level: number) {
    this.rig = new TowerRig(unitId, level);
  }

  /** Подгруппа со своей корзиной геометрий (для анимируемых узлов). */
  sub(x: number, y: number, z: number, parent: THREE.Object3D = this.rig.yaw): { g: THREE.Group; b: GeoBatch } {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    const entry = { g, b: new GeoBatch() };
    this.subs.push(entry);
    return entry;
  }

  /** Одиночный меш (анимируемый), в yaw-группе. */
  part(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Mesh {
    geo.rotateX(rx);
    geo.rotateY(ry);
    geo.rotateZ(rz);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    this.rig.yaw.add(m);
    return m;
  }

  spin(obj: THREE.Object3D, axis: 0 | 1 | 2, speed: number): void {
    this.rig.spinners.push({ obj, axis, speed });
  }
  pulse(obj: THREE.Object3D, amp: number, speed: number, phase = 0, fire = false): void {
    this.rig.pulsers.push({ obj, amp, speed, phase, fire });
  }
  recoil(obj: THREE.Object3D, dist: number): void {
    this.rig.recoils.push({ obj, z0: obj.position.z, dist });
  }

  finish(): TowerRig {
    this.fixed.build(this.rig.root);
    this.body.build(this.rig.yaw);
    for (const s of this.subs) s.b.build(s.g);
    return this.rig;
  }
}

// ───────────── общие элементы ─────────────
function pad(c: Ctx): void {
  const L = c.level;
  c.fixed.add(cyl(0.95, 1.05, 0.14, 24), M_DARK, 0, 0.07, 0);
  for (let i = 0; i < L; i++) {
    c.fixed.add(tor(0.86 - i * 0.1, 0.022, 28), glowMat(LV_COLOR[L - 1], 2.4), 0, 0.16, 0, HP);
  }
}

/** Горизонтальное кольцо с орбами, вращается вокруг Y. */
function halo(c: Ctx, y: number, r: number, color: number, speed: number, orbs = 3): THREE.Group {
  const s = c.sub(0, y, 0);
  const m = glowMat(color, 3);
  s.b.add(tor(r, 0.03, 32), m, 0, 0, 0, HP);
  for (let i = 0; i < orbs; i++) {
    const a = (i / orbs) * Math.PI * 2;
    s.b.add(sph(0.09, 8, 6), m, Math.cos(a) * r, 0, Math.sin(a) * r);
  }
  c.spin(s.g, 1, speed);
  return s.g;
}

interface Hum {
  suit: number;
  bulk?: number;
  arms?: 'none' | 'right' | 'both';
  legs?: number;
  coat?: boolean;
  trim: number;
}

function humanoid(c: Ctx, o: Hum): void {
  const b = o.bulk ?? 1;
  const suit = stdMat(o.suit, 0.15, 0.55);
  const leg = stdMat(o.legs ?? o.suit, 0.2, 0.6);
  const arms = o.arms ?? 'none';
  for (const sx of [-1, 1]) {
    c.body.add(box(0.26 * b, 0.9, 0.3 * b), leg, sx * 0.2 * b, 0.45, 0);
    c.body.add(box(0.3 * b, 0.14, 0.46 * b), M_DARK, sx * 0.2 * b, 0.07, 0.06);
    // щитки на голенях и наколенники
    c.body.add(box(0.31 * b, 0.34, 0.34 * b), M_METAL, sx * 0.2 * b, 0.34, 0.02);
    c.body.add(box(0.2 * b, 0.05, 0.05), glowMat(o.trim, 2.2), sx * 0.2 * b, 0.46, 0.2 * b);
    c.body.add(box(0.28 * b, 0.14, 0.3 * b), M_DARK, sx * 0.2 * b, 0.76, 0.03);
  }
  c.body.add(box(0.92 * b, 0.86, 0.5 * b), suit, 0, 1.33, 0);
  c.body.add(box(0.96 * b, 0.09, 0.54 * b), M_DARK, 0, 0.95, 0);
  c.body.add(box(0.08, 0.7, 0.03), glowMat(o.trim, 2), 0, 1.33, 0.26 * b);
  c.body.add(box(0.22, 0.14, 0.22), M_DARK, 0, 1.82, 0);
  // жилет: нагрудная пластина, лямки, подсумки и кабели к голове
  c.body.add(box(0.74 * b, 0.5, 0.07), M_DARK, 0, 1.42, 0.27 * b);
  c.body.add(box(0.74 * b, 0.46, 0.07), M_DARK, 0, 1.42, -0.27 * b);
  for (const sx of [-1, 1]) {
    c.body.add(box(0.1, 0.62, 0.55 * b), M_DARK, sx * 0.3 * b, 1.4, 0);
    c.body.add(box(0.16, 0.18, 0.1), M_METAL, sx * 0.24 * b, 1.05, 0.3 * b);
    c.body.add(cyl(0.025, 0.025, 0.46, 6), M_DARK, sx * 0.1, 1.98, -0.12, -0.35, 0, sx * 0.12);
  }
  c.body.add(box(0.5 * b, 0.1, 0.06), glowMat(o.trim, 2.4), 0, 1.62, 0.31 * b);
  if (o.coat) c.body.add(box(0.98 * b, 0.55, 0.56 * b), suit, 0, 0.72, 0);
  const ax = 0.46 * b + 0.13;
  for (const sx of [-1, 1]) {
    const fwd = arms === 'both' || (arms === 'right' && sx > 0);
    c.body.add(box(0.34 * b, 0.14, 0.34 * b), M_METAL, sx * ax, 1.76, 0);
    c.body.add(box(0.36 * b, 0.04, 0.36 * b), glowMat(o.trim, 2.2), sx * ax, 1.84, 0);
    if (fwd) {
      c.body.add(box(0.22 * b, 0.7, 0.24 * b), suit, sx * ax, 1.5, 0.38, HP);
      c.body.add(box(0.2, 0.2, 0.2), M_DARK, sx * ax, 1.5, 0.8);
    } else {
      c.body.add(box(0.22 * b, 0.8, 0.24 * b), suit, sx * ax, 1.3, 0);
      c.body.add(box(0.2, 0.2, 0.2), M_DARK, sx * ax, 0.84, 0);
    }
  }
}

function cameraHead(c: Ctx, lens: number, s = 1, y = 2.17): THREE.Mesh {
  c.body.add(box(0.74 * s, 0.62 * s, 0.66 * s), M_DARK, 0, y, 0);
  c.body.add(box(0.3 * s, 0.12 * s, 0.3 * s), M_METAL, 0, y + 0.37 * s, -0.1 * s);
  c.body.add(cyl(0.22 * s, 0.27 * s, 0.26 * s, 16), M_METAL, 0, y, 0.44 * s, HP);
  c.body.add(sph(0.05, 6, 4), glowMat(0xff3030, 3), 0.28 * s, y + 0.2 * s, 0.34 * s);
  c.body.add(cyl(0.27 * s, 0.31 * s, 0.1 * s, 16), M_DARK, 0, y, 0.6 * s, HP);
  c.body.add(cyl(0.02, 0.02, 0.5 * s, 6), M_METAL, -0.3 * s, y + 0.5 * s, -0.15 * s);
  c.body.add(sph(0.05, 6, 4), glowMat(0x4dff9a, 3), -0.3 * s, y + 0.76 * s, -0.15 * s);
  c.body.add(box(0.06, 0.34 * s, 0.4 * s), M_DARK, 0.4 * s, y - 0.05 * s, 0);
  const glass = c.part(cyl(0.18 * s, 0.18 * s, 0.06, 16), glowMat(lens, 3.6), 0, y, 0.58 * s, HP);
  c.pulse(glass, 0.07, 4);
  return glass;
}

function speakerHead(c: Ctx, color: number, s = 1, y = 2.2): THREE.Mesh {
  c.body.add(box(0.86 * s, 0.96 * s, 0.64 * s), stdMat(0x1a1a24, 0.5, 0.5), 0, y, 0);
  c.body.add(tor(0.3 * s, 0.045, 20), M_METAL, 0, y - 0.08 * s, 0.33 * s);
  c.body.add(sph(0.09 * s, 8, 6), glowMat(color, 3), 0, y + 0.34 * s, 0.33 * s);
  const cone = c.part(cyl(0.25 * s, 0.12 * s, 0.1, 18), glowMat(color, 2.8), 0, y - 0.08 * s, 0.34 * s, HP);
  c.pulse(cone, 0.06, 5, 0, true);
  return cone;
}

function tvHead(c: Ctx, screen: number, s = 1, y = 2.2): THREE.Mesh {
  c.body.add(box(0.98 * s, 0.82 * s, 0.62 * s), M_DARK, 0, y, 0);
  for (const sx of [-1, 1]) {
    c.body.add(cyl(0.015, 0.015, 0.55, 6), M_METAL, sx * 0.18, y + 0.6, -0.05, 0, 0, -sx * 0.45);
    c.body.add(sph(0.045, 6, 4), glowMat(screen, 3), sx * 0.18 + sx * 0.12, y + 0.84, -0.05);
  }
  const scr = c.part(box(0.8 * s, 0.62 * s, 0.04), glowMat(screen, 2.6), 0, y, 0.32 * s);
  c.pulse(scr, 0.03, 3);
  return scr;
}

/** Оружие-подгруппа с отдачей. */
function gun(c: Ctx, x: number, y: number, z: number, len: number, glow: number, recoil: number, scope = false): void {
  const s = c.sub(x, y, z);
  s.b.add(box(0.13, 0.17, len), M_METAL, 0, 0, len / 2 - 0.05);
  s.b.add(box(0.1, 0.2, 0.12), M_DARK, 0, -0.16, 0.1);
  s.b.add(box(0.16, 0.16, 0.05), glowMat(glow, 3.5), 0, 0, len - 0.03);
  if (scope) s.b.add(cyl(0.05, 0.05, 0.34, 8), glowMat(glow, 2.5), 0, 0.14, len * 0.45, HP);
  c.recoil(s.g, recoil);
}

// ───────────── 10 юнитов ─────────────
type Builder = (c: Ctx) => void;

const cameraman: Builder = (c) => {
  const suit = stdMat(0x111319, 0.08, 0.72);
  const black = stdMat(0x0d0e14, 0.1, 0.6);
  const shirt = stdMat(0xf2f5fa, 0.05, 0.7, true);
  const camMat = stdMat(0xe6eaf0, 0.1, 0.45);
  const glass = stdMat(0x0f1a3d, 0.35, 0.15);
  const gunMat = stdMat(0x232732, 0.5, 0.45);

  // ноги и ботинки (без щитков)
  for (const sx of [-1, 1]) {
    c.body.add(box(0.26, 0.9, 0.3), suit, sx * 0.2, 0.45, 0);
    c.body.add(box(0.3, 0.14, 0.46), black, sx * 0.2, 0.07, 0.06);
  }
  // торс
  c.body.add(box(0.92, 0.86, 0.5), suit, 0, 1.33, 0);
  // белая треугольная вставка рубашки + узкий чёрный галстук
  const tri = new THREE.Shape();
  tri.moveTo(-0.3, 0.4);
  tri.lineTo(0.3, 0.4);
  tri.lineTo(0, -0.12);
  tri.lineTo(-0.3, 0.4);
  c.body.add(new THREE.ShapeGeometry(tri), shirt, 0, 1.33, 0.258);
  c.body.add(box(0.07, 0.46, 0.03), black, 0, 1.5, 0.272);
  c.body.add(box(0.09, 0.07, 0.04), black, 0, 1.72, 0.272);
  // шея
  c.body.add(cyl(0.1, 0.12, 0.2, 10), black, 0, 1.86, 0);
  // левая рука опущена вдоль тела
  c.body.add(box(0.22, 0.8, 0.24), suit, -0.59, 1.3, 0);
  c.body.add(box(0.2, 0.2, 0.2), suit, -0.59, 0.84, 0);
  // правая рука согнута вверх-вперёд у плеча
  c.body.add(box(0.22, 0.46, 0.24), suit, 0.59, 1.52, 0);
  c.body.add(box(0.2, 0.2, 0.5), suit, 0.59, 1.45, 0.22, -0.45);
  c.body.add(box(0.2, 0.2, 0.2), suit, 0.59, 1.58, 0.5);
  // пистолет (ствол в +Z, слегка вверх) с группой отдачи
  const g = c.sub(0.59, 1.62, 0.5);
  g.g.rotation.x = -0.12;
  g.b.add(box(0.1, 0.14, 0.42), gunMat, 0, 0.03, 0.2);
  g.b.add(box(0.09, 0.22, 0.12), gunMat, 0, -0.11, 0.05, 0.15);
  g.b.add(cyl(0.035, 0.035, 0.14, 8), gunMat, 0, 0.04, 0.48, HP);
  c.recoil(g.g, 0.1);
  // изогнутый чёрный кабель сзади: камера -> воротник
  c.body.add(cyl(0.028, 0.028, 0.2, 6), black, 0, 2.05, -0.46, HP);
  c.body.add(sph(0.035, 6, 4), black, 0, 2.05, -0.56);
  c.body.add(cyl(0.028, 0.028, 0.34, 6), black, 0, 1.88, -0.56);
  c.body.add(sph(0.035, 6, 4), black, 0, 1.71, -0.56);
  c.body.add(cyl(0.028, 0.028, 0.4, 6), black, 0, 1.74, -0.38, HP);
  // CCTV-камера: матовый бело-серый корпус, козырёк, объектив и тёмно-синее стекло
  c.body.add(box(0.66, 0.54, 0.76), camMat, 0, 2.2, 0.02);
  c.body.add(box(0.72, 0.05, 0.34), camMat, 0, 2.5, 0.3);
  c.body.add(cyl(0.2, 0.22, 0.24, 16), black, 0, 2.18, 0.5, HP);
  c.body.add(cyl(0.15, 0.15, 0.04, 16), glass, 0, 2.18, 0.63, HP);
};

const speakerman: Builder = (c) => {
  const L = c.level;
  humanoid(c, { suit: 0x1f2f6b, trim: 0x4de1ff, arms: 'none' });
  speakerHead(c, 0x4de1ff);
  if (L >= 2) {
    for (const sx of [-1, 1]) {
      c.body.add(box(0.34, 0.34, 0.34), M_DARK, sx * 0.78, 1.85, 0);
      const d = c.part(cyl(0.12, 0.08, 0.06, 12), glowMat(0x4de1ff, 3), sx * 0.78, 1.85, 0.19, HP);
      c.pulse(d, 0.08, 5, sx, true);
    }
  }
  if (L >= 3) for (let i = 0; i < 3; i++) c.body.add(box(0.6, 0.3, 0.26), stdMat(0x23232e, 0.5, 0.5), 0, 1.0 + i * 0.34, -0.4);
  if (L >= 4) halo(c, 1.3, 0.95, 0x4de1ff, 1.6);
  if (L >= 5) {
    for (let i = 0; i < 5; i++) {
      const bar = c.part(box(0.1, 0.34, 0.08), glowMat(0xff3df0, 3), -0.28 + i * 0.14, 1.35, -0.56);
      c.pulse(bar, 0.5, 6, i * 1.3);
    }
    halo(c, 0.5, 0.78, 0xff3df0, -2.2);
  }
};

const tvman: Builder = (c) => {
  const L = c.level;
  humanoid(c, { suit: 0x3a1a5c, trim: 0xb06bff, arms: L >= 2 ? 'both' : 'none' });
  tvHead(c, 0xb06bff);
  if (L >= 2) c.body.add(box(0.4, 0.3, 0.04), glowMat(0xb06bff, 2.4), 0, 1.45, 0.27);
  if (L >= 3) {
    for (const sx of [-1, 1]) {
      c.body.add(box(0.36, 0.3, 0.3), M_DARK, sx * 0.78, 1.85, 0);
      c.body.add(box(0.26, 0.2, 0.04), glowMat(0xff3df0, 2.6), sx * 0.78, 1.85, 0.17);
    }
  }
  if (L >= 4) {
    const r = c.sub(0, 2.2, 0.78);
    r.b.add(tor(0.45, 0.04, 28), glowMat(0xd400ff, 3));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      r.b.add(sph(0.07, 6, 4), glowMat(0xffffff, 3), Math.cos(a) * 0.45, Math.sin(a) * 0.45, 0);
    }
    c.spin(r.g, 2, 2.4);
  }
  if (L >= 5) {
    const r2 = c.sub(0, 2.2, 0.95);
    r2.b.add(tor(0.66, 0.035, 28), glowMat(0x4de1ff, 3));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      r2.b.add(sph(0.06, 6, 4), glowMat(0xffffff, 3), Math.cos(a) * 0.66, Math.sin(a) * 0.66, 0);
    }
    c.spin(r2.g, 2, -3.2);
  }
};

const laserCameraman: Builder = (c) => {
  const L = c.level;
  humanoid(c, { suit: 0x0f1f2a, trim: 0x35f0ff, arms: L >= 3 ? 'both' : 'right' });
  cameraHead(c, 0x35f0ff, 1 + (L >= 5 ? 0.14 : 0));
  const emitter = (x: number): void => {
    const s = c.sub(x, 1.5, 0.74);
    const len = 0.5 + L * 0.1;
    s.b.add(box(0.15, 0.15, len), M_METAL, 0, 0, len / 2 - 0.05);
    for (let i = 0; i < Math.min(L, 3); i++) s.b.add(tor(0.11, 0.025, 12), glowMat(0x35f0ff, 3), 0, 0, 0.1 + i * 0.16);
    s.b.add(sph(0.1, 8, 6), glowMat(0x35f0ff, 4), 0, 0, len);
    c.recoil(s.g, 0.03);
    c.pulse(s.g, 0.05, 7);
  };
  emitter(0.59);
  if (L >= 3) emitter(-0.59);
  if (L >= 4) {
    for (let i = -1; i <= 1; i++) {
      c.body.add(cyl(0.03, 0.05, 0.9, 6), M_METAL, i * 0.28, 2.0, -0.42, i * 0.2, 0, -i * 0.25);
      c.body.add(sph(0.07, 6, 4), glowMat(0x35f0ff, 4), i * 0.28 + i * 0.22, 2.45, -0.42 - i * 0.0);
    }
  }
  if (L >= 5) {
    halo(c, 2.85, 0.55, 0x35f0ff, 2.2, 4);
    const cr = c.part(oct(0.2), glowMat(0x35f0ff, 4), 0, 3.15, 0);
    c.spin(cr, 1, 2.5);
    c.pulse(cr, 0.1, 3);
  }
};

const rocketCameraman: Builder = (c) => {
  const L = c.level;
  humanoid(c, { suit: 0x3b2c1d, trim: 0xff8a2a, arms: 'none' });
  cameraHead(c, 0xff8a2a, 1.02);
  const tube = (x: number): void => {
    const s = c.sub(x, 1.98, 0.2);
    const len = 1.2 + L * 0.06;
    s.b.add(cyl(0.17, 0.17, len, 14), M_STEEL, 0, 0, 0.3, HP);
    s.b.add(cyl(0.21, 0.19, 0.16, 14), M_DARK, 0, 0, len / 2 + 0.28, HP);
    s.b.add(tor(0.19, 0.03, 14), glowMat(0xff8a2a, 3), 0, 0, len / 2 + 0.38);
    s.b.add(box(0.12, 0.12, 0.3), M_DARK, 0, -0.2, 0.1);
    c.recoil(s.g, 0.22);
  };
  tube(0.58);
  if (L >= 3) tube(-0.58);
  if (L >= 2) c.body.add(box(0.6, 0.6, 0.3), stdMat(0x5a4630, 0.4, 0.5), 0, 1.4, -0.42);
  if (L >= 4) {
    const p = c.sub(-0.9, 1.7, 0.1);
    p.b.add(box(0.5, 0.5, 0.5), M_DARK, 0, 0, 0);
    for (let i = 0; i < 4; i++) {
      p.b.add(cyl(0.08, 0.08, 0.06, 10), glowMat(0xff8a2a, 3.2), (i % 2 ? 1 : -1) * 0.12, (i < 2 ? 1 : -1) * 0.12, 0.27, HP);
    }
  }
  if (L >= 5) {
    for (const sx of [-1, 1]) c.body.add(box(0.06, 0.8, 0.5), glowMat(0xff8a2a, 2.4), sx * 0.3, 1.5, -0.7, 0, 0, sx * 0.3);
    halo(c, 0.4, 0.9, 0xff8a2a, 2.0);
  }
};

const scientist: Builder = (c) => {
  const L = c.level;
  humanoid(c, { suit: 0xeef0f6, trim: 0x7dff3d, coat: true, legs: 0x3a3f50, arms: 'none' });
  cameraHead(c, 0x7dff3d);
  c.body.add(box(0.76, 0.1, 0.1), M_DARK, 0, 2.3, 0.32);
  // колба в руке
  const flask = (x: number, color: number): void => {
    c.body.add(cyl(0.05, 0.05, 0.2, 8), M_STEEL, x, 1.5, 0.45);
    const f = c.part(sph(0.15, 10, 8), glowMat(color, 3), x, 1.7, 0.45);
    c.pulse(f, 0.12, 3, x * 3);
  };
  flask(0.6, 0x7dff3d);
  if (L >= 2) flask(-0.6, 0xb06bff);
  // радар
  const dish = c.sub(0, 1.95, -0.38);
  dish.b.add(cyl(0.04, 0.04, 0.4, 6), M_METAL, 0, -0.2, 0);
  const dr = L >= 3 ? 0.5 : 0.36;
  dish.b.add(cyl(dr, 0.05, 0.18, 14), M_STEEL, 0, 0.1, 0, -0.6);
  dish.b.add(sph(0.06, 6, 4), glowMat(0x7dff3d, 4), 0, 0.22, 0.14);
  c.spin(dish.g, 1, 1.8);
  if (L >= 4) {
    const orb = c.sub(0, 1.4, 0);
    const n = L >= 5 ? 6 : 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      orb.b.add(cyl(0.16, 0.16, 0.05, 14), glowMat(0xffc83d, 3), Math.cos(a) * 1.1, Math.sin(i * 1.7) * 0.12, Math.sin(a) * 1.1, HP, -a);
    }
    c.spin(orb.g, 1, 1.4);
  }
  if (L >= 5) {
    const cr = c.part(oct(0.24), glowMat(0xffc83d, 4), 0, 3.0, 0);
    c.spin(cr, 1, 2.2);
    c.pulse(cr, 0.1, 3);
  }
};

const titanSpeakerman: Builder = (c) => {
  const L = c.level;
  humanoid(c, { suit: 0xb3141c, trim: 0xffc83d, bulk: 1.35, arms: 'both' });
  speakerHead(c, 0xff3030, 1.25, 2.28);
  const core = c.part(sph(0.2, 12, 8), glowMat(0xff2a2a, 4), 0, 1.4, 0.34);
  c.pulse(core, 0.15 + L * 0.03, 3.5);
  // реактивный ранец
  for (const sx of [-1, 1]) {
    c.body.add(cyl(0.18, 0.2, 0.8, 12), M_DARK, sx * 0.26, 1.35, -0.55);
    c.body.add(cyl(0.12, 0.17, 0.12, 12), glowMat(0xff8a2a, 3), sx * 0.26, 0.9, -0.55);
    if (L >= 3) c.body.add(box(0.05, 0.6, 0.35), M_METAL, sx * 0.5, 1.3, -0.62);
  }
  if (L >= 2) for (const sx of [-1, 1]) c.body.add(box(0.42, 0.26, 0.55), stdMat(0xd82a30, 0.4, 0.4), sx * 0.88, 1.95, 0);
  const blaster = (x: number): void => {
    const s = c.sub(x, 1.5, 0.8);
    const len = 0.5 + L * 0.08;
    s.b.add(cyl(0.12, 0.14, len, 12), M_METAL, 0, 0, len / 2, HP);
    s.b.add(tor(0.14, 0.03, 12), glowMat(0xffc83d, 3), 0, 0, 0.1);
    s.b.add(sph(0.1, 8, 6), glowMat(0xff3030, 4), 0, 0, len + 0.02);
    c.recoil(s.g, 0.16);
  };
  blaster(0.78 * 1.35 * 0.8);
  blaster(-0.78 * 1.35 * 0.8);
  if (L >= 5) {
    for (const sx of [-1, 1]) {
      const f = c.part(cyl(0.02, 0.13, 0.55, 8), glowMat(0xff8a2a, 3.5), sx * 0.26, 0.62, -0.55);
      c.pulse(f, 0.2, 14, sx * 2);
    }
    halo(c, 0.45, 1.2, 0xff3030, 1.8, 4);
  }
};

const titanCameraman: Builder = (c) => {
  const L = c.level;
  humanoid(c, { suit: 0x1a2a6c, trim: 0x4a7bff, bulk: 1.45, arms: 'none' });
  cameraHead(c, 0x4a7bff, 1.3, 2.28);
  // вращающееся ядро
  const core = c.sub(0, 1.4, 0.36);
  core.b.add(tor(0.26, 0.045, 20), glowMat(0x4a7bff, 4));
  core.b.add(oct(0.14), glowMat(0x9ad0ff, 4));
  c.spin(core.g, 2, 1.2 + L * 0.8);
  c.pulse(core.g, 0.08, 4);
  // наплечные рельсотроны
  const rail = (x: number): void => {
    const s = c.sub(x, 2.1, 0.15);
    s.b.add(box(0.2, 0.2, 1.3), M_STEEL, 0, 0, 0.5);
    s.b.add(box(0.05, 0.05, 1.25), glowMat(0x4a7bff, 3.5), 0.12, 0, 0.5);
    s.b.add(box(0.05, 0.05, 1.25), glowMat(0x4a7bff, 3.5), -0.12, 0, 0.5);
    s.b.add(sph(0.09, 8, 6), glowMat(0x9ad0ff, 4), 0, 0, 1.18);
    c.recoil(s.g, 0.05);
  };
  rail(0.8);
  if (L >= 2) rail(-0.8);
  if (L >= 3) {
    const sh = c.sub(-1.05, 1.3, 0.25);
    sh.b.add(cyl(0.62, 0.62, 0.1, 20), stdMat(0x2a3f9a, 0.7, 0.3), 0, 0, 0, HP);
    sh.b.add(tor(0.62, 0.04, 28), glowMat(0x4a7bff, 3));
    sh.b.add(sph(0.12, 8, 6), glowMat(0x9ad0ff, 4), 0, 0, 0.08);
  }
  if (L >= 4) {
    const h = c.sub(1.05, 1.2, 0.3);
    h.b.add(cyl(0.05, 0.05, 1.6, 8), M_METAL, 0, 0.3, 0);
    h.b.add(box(0.62, 0.42, 0.42), M_STEEL, 0, 1.15, 0);
    h.b.add(box(0.5, 0.1, 0.44), glowMat(0x4a7bff, 3.2), 0, 1.15, 0);
  }
  if (L >= 5) {
    halo(c, 3.0, 0.8, 0x4a7bff, 1.6, 4);
    for (const sx of [-1, 1]) {
      const bl = c.part(box(0.08, 0.9, 0.22), glowMat(0x9ad0ff, 3.5), sx * 1.25, 2.4, -0.5, 0, 0, sx * 0.25);
      c.pulse(bl, 0.08, 3, sx);
    }
  }
};

const tvWoman: Builder = (c) => {
  const L = c.level;
  humanoid(c, { suit: 0x2a1f4d, trim: 0xb45cff, arms: L >= 4 ? 'both' : 'right', coat: true });
  tvHead(c, 0xff9d3d, 1.02, 2.2);
  // антенны-«заколки» и гипно-проектор над экраном
  for (const sx of [-1, 1]) {
    c.body.add(cyl(0.03, 0.03, 0.42, 6), M_METAL, sx * 0.34, 2.72, -0.08, 0, 0, sx * 0.3);
    c.body.add(sph(0.06, 6, 4), glowMat(0xb45cff, 3.4), sx * 0.4, 2.92, -0.08);
  }
  const lens = c.sub(0, 2.2, 0.36);
  lens.b.add(tor(0.3 + L * 0.015, 0.03, 24), glowMat(0xff9d3d, 3.4), 0, 0, 0.02);
  lens.b.add(cyl(0.12, 0.2, 0.2, 14), M_METAL, 0, 0, 0.12, HP);
  lens.b.add(sph(0.08, 8, 6), glowMat(0xffe08a, 4), 0, 0, 0.26);
  c.spin(lens.g, 2, 1.6 + L * 0.5);
  c.pulse(lens.g, 0.06, 4, 0, true);
  // пояс с кристаллами
  c.body.add(box(0.98, 0.1, 0.56), glowMat(0xb45cff, 2.2), 0, 0.98, 0);
  for (const sx of [-1, 1]) c.body.add(oct(0.09), glowMat(0xb45cff, 3.2), sx * 0.34, 0.98, 0.3);
  if (L >= 2) for (const sx of [-1, 1]) c.body.add(box(0.3, 0.2, 0.42), M_STEEL, sx * 0.62, 1.98, 0);
  if (L >= 3) {
    const wing = (sx: number): void => {
      const w = c.sub(sx * 0.62, 1.7, -0.45);
      w.b.add(box(0.06, 0.9, 0.3), glowMat(0xb45cff, 2.8), 0, 0.1, 0, 0, 0, sx * 0.35);
      w.b.add(box(0.06, 0.6, 0.22), glowMat(0xff9d3d, 2.8), sx * 0.14, -0.3, 0, 0, 0, sx * 0.55);
    };
    wing(-1);
    wing(1);
  }
  if (L >= 4) halo(c, 1.5, 0.95, 0xff9d3d, -1.4, 4);
  if (L >= 5) {
    const cr = c.part(oct(0.22), glowMat(0xffc83d, 4), 0, 3.1, 0);
    c.spin(cr, 1, 2.4);
    c.pulse(cr, 0.12, 3);
    halo(c, 2.2, 0.7, 0xff3df0, 2.2, 3);
  }
};

const pumpkinFarmer: Builder = (c) => {
  const L = c.level;
  const wood = stdMat(0x3b2a1c, 0.15, 0.8);
  const soil = stdMat(0x24160e, 0.1, 0.9);
  const orange = stdMat(0xe8731a, 0.1, 0.6);
  // грядка-ящик
  c.body.add(box(1.5, 0.3, 1.1), wood, 0, 0.3, 0);
  c.body.add(box(1.36, 0.1, 0.96), soil, 0, 0.5, 0);
  for (const sx of [-1, 1]) c.body.add(box(0.1, 0.42, 1.2), M_DARK, sx * 0.78, 0.36, 0);
  // тыквы: больше с уровнем
  const spots: Array<[number, number, number]> = [
    [-0.4, 0.78, 0.1],
    [0.38, 0.74, -0.1],
    [0, 0.72, 0.32],
    [-0.15, 0.7, -0.3],
    [0.45, 0.7, 0.3],
  ];
  const count = Math.min(spots.length, 2 + L);
  for (let i = 0; i < count; i++) {
    const [x, y, z] = spots[i];
    const k = 0.9 + (i % 2) * 0.2;
    const pk = c.part(sph(0.3 * k, 12, 8), orange, x, y, z);
    pk.scale.set(1, 0.82, 1);
    c.pulse(pk, 0.025, 2 + i * 0.4, i);
    c.body.add(box(0.06, 0.14, 0.06), stdMat(0x3a7a2a, 0.1, 0.7), x, y + 0.26 * k, z);
  }
  // пугало-фермер: столб, перекладина, голова-тыква, шляпа
  c.body.add(cyl(0.05, 0.05, 1.6, 8), wood, 0, 1.3, -0.45);
  c.body.add(box(1.1, 0.07, 0.07), wood, 0, 1.55, -0.45);
  c.body.add(box(0.5, 0.55, 0.22), stdMat(0x5a3a22, 0.1, 0.8), 0, 1.3, -0.45);
  const head = c.part(sph(0.28, 12, 8), orange, 0, 1.95, -0.45);
  c.pulse(head, 0.03, 2.6);
  c.body.add(box(0.1, 0.1, 0.04), glowMat(0xffd23d, 3.4), -0.1, 1.98, -0.18);
  c.body.add(box(0.1, 0.1, 0.04), glowMat(0xffd23d, 3.4), 0.1, 1.98, -0.18);
  c.body.add(cyl(0.34, 0.34, 0.05, 14), M_DARK, 0, 2.2, -0.45);
  c.body.add(cyl(0.18, 0.2, 0.28, 12), M_DARK, 0, 2.36, -0.45);
  // фонарь и приносимые монеты (визуальный индикатор дохода)
  const lamp = c.sub(0.62, 1.4, -0.45);
  lamp.b.add(cyl(0.02, 0.02, 0.5, 6), M_METAL, 0, 0.25, 0);
  lamp.b.add(sph(0.12, 8, 6), glowMat(0xff8a2a, 3.6), 0, -0.05, 0);
  c.pulse(lamp.g, 0.1, 3.2);
  if (L >= 2) halo(c, 0.95, 0.95, 0xffc83d, 1.2, 3);
  if (L >= 3) for (const sx of [-1, 1]) c.body.add(cyl(0.06, 0.06, 0.9, 8), wood, sx * 0.9, 0.55, 0.5);
  if (L >= 4) {
    const coin = c.sub(0, 2.9, -0.45);
    coin.b.add(cyl(0.2, 0.2, 0.05, 16), glowMat(0xffc83d, 3.6), 0, 0, 0, HP);
    c.spin(coin.g, 1, 2);
  }
  if (L >= 5) halo(c, 1.8, 1.15, 0xff8a2a, -1.8, 5);
};

const BUILDERS: Record<UnitId, Builder> = {
  cameraman,
  speakerman,
  tvman,
  laser_cameraman: laserCameraman,
  rocket_cameraman: rocketCameraman,
  scientist,
  titan_speakerman: titanSpeakerman,
  titan_cameraman: titanCameraman,
  tv_woman: tvWoman,
  pumpkin_farmer: pumpkinFarmer,
};

/** Собирает модель башни заданного уровня (1..5). Геометрии уникальны — dispose() у рига. */
export function buildTower(unitId: UnitId, level: number): TowerRig {
  const lv = Math.max(1, Math.min(5, Math.round(level)));
  const c = new Ctx(unitId, lv);
  if (unitId !== 'cameraman') {
    pad(c);
    if (lv >= 3) halo(c, 0.24, 1.14, LV_COLOR[lv - 1], 1.2);
  }
  if (assetLoader.getCached(unitId) !== null) {
    const glb = assetLoader.instantiateSync(unitId, 2.6);
    if (glb) {
      c.fixed.build(c.rig.root);
      c.rig.yaw.add(glb);
      c.rig.kickObj = glb;
      return c.rig;
    }
  }
  BUILDERS[unitId](c);
  return c.finish();
}

// ───────────── враги ─────────────
function enemyMat(color: number, metal: number, rough: number): THREE.MeshStandardNodeMaterial {
  return new THREE.MeshStandardNodeMaterial({ color, metalness: metal, roughness: rough, side: THREE.DoubleSide });
}

interface EStyle {
  body: number;
  metal: boolean;
  glow: number;
  eye: number;
  dark: number;
}

const E_STYLES: Record<EnemyId, EStyle> = {
  basic: { body: 0xf4f4f0, metal: false, glow: 0xffe08a, eye: 1, dark: 0x2a2a33 },
  glitch: { body: 0xb79cff, metal: false, glow: 0xd400ff, eye: 1.2, dark: 0x2a1a44 },
  armored: { body: 0x5a606d, metal: true, glow: 0xff9d3d, eye: 0.9, dark: 0x2c2f38 },
  medic: { body: 0xeafff0, metal: false, glow: 0x37ff7a, eye: 1, dark: 0x2a3a2f },
  stun: { body: 0xe4e8ff, metal: false, glow: 0x4de1ff, eye: 1, dark: 0x1f2a44 },
  giant: { body: 0x3a3a46, metal: true, glow: 0xff3030, eye: 1.1, dark: 0x14141a },
  gman: { body: 0x15151b, metal: true, glow: 0xff2a2a, eye: 1.7, dark: 0x0a0a0e },
};

function bake(b: GeoBatch, tint: boolean, out: EnemyModelPart[]): void {
  const tmp = new THREE.Group();
  b.build(tmp, false);
  for (const ch of tmp.children) {
    const m = ch as THREE.Mesh;
    out.push({ geometry: m.geometry, material: m.material as THREE.Material, tint });
  }
}

/** Процедурная модель Скибиди-туалета: чаша (Lathe) + бачок + голова + типовые детали. */
export function buildEnemyModel(id: EnemyId): EnemyModel {
  const st = E_STYLES[id];
  const body = new GeoBatch();
  const skin = new GeoBatch();
  const dark = new GeoBatch();
  const glow = new GeoBatch();
  const mBody = enemyMat(st.body, st.metal ? 0.8 : 0.05, st.metal ? 0.35 : 0.22);
  const mSkin = enemyMat(id === 'gman' ? 0xd8c4b0 : 0xe8b999, 0, 0.7);
  const mDark = enemyMat(st.dark, 0.6, 0.45);
  const mGlow = glowMat(st.glow, 3.6);

  const profile = [
    new THREE.Vector2(0.001, 0.02),
    new THREE.Vector2(0.3, 0.02),
    new THREE.Vector2(0.4, 0.1),
    new THREE.Vector2(0.52, 0.34),
    new THREE.Vector2(0.6, 0.62),
    new THREE.Vector2(0.54, 0.68),
    new THREE.Vector2(0.46, 0.6),
    new THREE.Vector2(0.36, 0.38),
    new THREE.Vector2(0.001, 0.32),
  ];
  body.add(new THREE.LatheGeometry(profile, 22), mBody);
  body.add(tor(0.52, 0.05, 22), mBody, 0, 0.68, 0, HP);
  body.add(box(0.78, 0.6, 0.3), mBody, 0, 0.95, -0.46);
  dark.add(cyl(0.06, 0.06, 0.08, 8), mDark, 0.22, 1.27, -0.46);

  // голова
  skin.add(sph(0.3, 16, 12), mSkin, 0, 0.88, 0.06);
  const er = 0.07 * st.eye;
  for (const sx of [-1, 1]) {
    glow.add(sph(er, 8, 6), mGlow, sx * 0.12, 0.93, 0.31);
    dark.add(box(0.15, 0.04, 0.05), mDark, sx * 0.12, 0.93 + er + 0.05, 0.31, 0, 0, sx * 0.35);
  }
  dark.add(box(0.18, 0.05, 0.05), mDark, 0, 0.78, 0.34);

  switch (id) {
    case 'glitch':
      for (let i = -1; i <= 1; i++) glow.add(oct(0.08), mGlow, i * 0.15, 1.22, 0.02, 0, 0, i * 0.4);
      for (const sx of [-1, 1]) glow.add(box(0.05, 0.4, 0.5), mGlow, sx * 0.6, 0.4, 0);
      break;
    case 'armored':
      dark.add(cyl(0.36, 0.3, 0.4, 14), mDark, 0, 1.18, 0.06);
      dark.add(tor(0.36, 0.04, 14), mDark, 0, 1.38, 0.06, HP);
      for (const sx of [-1, 1]) dark.add(box(0.2, 0.5, 0.12), mDark, sx * 0.58, 0.4, 0);
      glow.add(box(0.5, 0.05, 0.04), mGlow, 0, 1.05, 0.38);
      break;
    case 'medic':
      glow.add(cyl(0.16, 0.16, 0.1, 12), mGlow, 0, 1.0, -0.66, HP);
      dark.add(tor(0.2, 0.04, 12), mDark, 0, 1.0, -0.62);
      glow.add(box(0.22, 0.07, 0.03), mGlow, 0, 0.95, -0.3);
      glow.add(box(0.07, 0.22, 0.03), mGlow, 0, 0.95, -0.3);
      body.add(box(0.36, 0.1, 0.3), mBody, 0, 1.2, 0.08);
      break;
    case 'stun':
      for (const sx of [-1, 1]) {
        glow.add(tor(0.22, 0.04, 14), mGlow, sx * 0.5, 0.9, -0.4, 0, HP);
        dark.add(cyl(0.02, 0.02, 0.55, 6), mDark, sx * 0.3, 1.45, -0.4);
        glow.add(sph(0.06, 6, 4), mGlow, sx * 0.3, 1.74, -0.4);
      }
      break;
    case 'giant':
      dark.add(box(0.56, 0.13, 0.12), mDark, 0, 0.93, 0.3);
      for (const sx of [-1, 1]) dark.add(box(0.26, 0.5, 0.14), mDark, sx * 0.6, 0.45, 0);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        dark.add(cyl(0, 0.07, 0.3, 6), mDark, Math.cos(a) * 0.58, 0.68, Math.sin(a) * 0.58);
      }
      break;
    case 'gman':
      dark.add(box(0.62, 0.13, 0.12), mDark, 0, 0.93, 0.3);
      for (const sx of [-1, 1]) {
        dark.add(box(0.3, 0.6, 0.16), mDark, sx * 0.62, 0.45, 0);
        glow.add(box(0.06, 0.04, 0.5), mGlow, sx * 0.12, 0.93, 0.55);
      }
      glow.add(cyl(0.16, 0.16, 0.1, 12), mGlow, 0, 1.0, -0.66, HP);
      for (let i = 0; i < 5; i++) {
        const a = -0.8 + i * 0.4;
        dark.add(cyl(0, 0.06, 0.34, 6), mDark, Math.sin(a) * 0.3, 1.22, Math.cos(a) * 0.2 + 0.06);
      }
      dark.add(box(0.5, 0.5, 0.06), mDark, 0, 0.55, 0.62);
      break;
    default:
      break;
  }

  const parts: EnemyModelPart[] = [];
  bake(body, true, parts);
  bake(skin, true, parts);
  bake(dark, true, parts);
  bake(glow, false, parts);
  return { parts };
}
