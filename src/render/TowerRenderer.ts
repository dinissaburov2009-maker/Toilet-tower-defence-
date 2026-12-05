import * as THREE from 'three/webgpu';
import { UNITS } from '../core/data/units';
import type { Simulation } from '../core/Simulation';
import type { UnitId } from '../core/types';
import { TowerRig, buildTower, getTowerAssetRev } from './ModelFactory';

interface Entry {
  uid: number;
  level: number;
  assetRev: number;
  rig: TowerRig;
  /** Анимация появления/апгрейда: 0 -> 1. */
  pop: number;
  stamp: number;
}

const GHOST_OK = 0x35ff8a;
const GHOST_BAD = 0xff3a4a;

/**
 * Рендер башен: создаёт/удаляет модели по sim.towers, пересобирает при апгрейде,
 * поворачивает к цели, анимирует отдачу/ядра/стан. Также владеет призраком
 * установки и кольцом радиуса атаки.
 * Читает Simulation, ничего в нём не меняет.
 */
export class TowerRenderer {
  private readonly root = new THREE.Group();
  private readonly entries = new Map<number, Entry>();
  private readonly pickables: THREE.Object3D[] = [];
  private readonly gone: number[] = [];
  private stamp = 0;
  private shadows = false;

  private selectedUid = 0;

  // призрак установки
  private readonly ghostRigs = new Map<UnitId, TowerRig>();
  private ghostRig: TowerRig | null = null;
  private ghostUnit: UnitId | null = null;
  private ghostAssetRev = -1;
  private readonly ghostMatOk = new THREE.MeshBasicNodeMaterial({ color: GHOST_OK, transparent: true, opacity: 0.5, depthWrite: false });
  private readonly ghostMatBad = new THREE.MeshBasicNodeMaterial({ color: GHOST_BAD, transparent: true, opacity: 0.5, depthWrite: false });

  // кольцо радиуса: заливка + контур
  private readonly rangeGroup = new THREE.Group();
  private readonly rangeFill: THREE.Mesh;
  private readonly rangeLine: THREE.Mesh;
  private readonly rangeFillMat = new THREE.MeshBasicNodeMaterial({ color: 0x4de1ff, transparent: true, opacity: 0.12, depthWrite: false });
  private readonly rangeLineMat = new THREE.MeshBasicNodeMaterial({ color: 0x4de1ff, transparent: true, opacity: 0.8, depthWrite: false });

  constructor(private readonly scene: THREE.Scene) {
    const fill = new THREE.CircleGeometry(1, 48);
    fill.rotateX(-Math.PI / 2);
    const line = new THREE.RingGeometry(0.97, 1, 64);
    line.rotateX(-Math.PI / 2);
    this.rangeFill = new THREE.Mesh(fill, this.rangeFillMat);
    this.rangeLine = new THREE.Mesh(line, this.rangeLineMat);
    this.rangeFill.position.y = 0.05;
    this.rangeLine.position.y = 0.06;
    this.rangeGroup.add(this.rangeFill, this.rangeLine);
    this.rangeGroup.visible = false;
    this.root.add(this.rangeGroup);
    this.scene.add(this.root);
  }

  setShadows(on: boolean): void {
    this.shadows = on;
    for (const e of this.entries.values()) e.rig.setShadows(on);
  }

  /** Корневые группы башен для TouchCamera.pick(). Массив живой — не копируй. */
  getPickables(): THREE.Object3D[] {
    return this.pickables;
  }

  /** uid башни по пересечению луча (поднимается по родителям). 0 — не башня. */
  uidFromObject(obj: THREE.Object3D | null): number {
    let o: THREE.Object3D | null = obj;
    while (o) {
      const u = o.userData.towerUid as number | undefined;
      if (u) return u;
      o = o.parent;
    }
    return 0;
  }

  /** Подсветить радиус выбранной башни (0 — снять выбор). */
  setSelected(uid: number): void {
    this.selectedUid = uid;
  }

  /**
   * Призрак установки: полупрозрачная модель + кольцо радиуса.
   * valid=true — зелёный, false — красный. unitId=null — скрыть.
   */
  setGhost(unitId: UnitId | null, x: number, z: number, valid: boolean, rotation = 0): void {
    if (!unitId) {
      this.hideGhost();
      return;
    }
    const assetRev = getTowerAssetRev();
    if (assetRev !== this.ghostAssetRev) {
      this.hideGhost();
      for (const r of this.ghostRigs.values()) r.dispose();
      this.ghostRigs.clear();
      this.ghostAssetRev = assetRev;
    }
    if (this.ghostUnit !== unitId) {
      this.hideGhost();
      let rig = this.ghostRigs.get(unitId);
      if (!rig) {
        rig = buildTower(unitId, 1);
        rig.setShadows(false);
        this.ghostRigs.set(unitId, rig);
      }
      this.ghostRig = rig;
      this.ghostUnit = unitId;
      this.root.add(rig.root);
    }
    const rig = this.ghostRig;
    if (!rig) return;
    const mat = valid ? this.ghostMatOk : this.ghostMatBad;
    rig.root.traverse((o: THREE.Object3D) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.material !== mat) m.material = mat;
    });
    rig.root.position.set(x, 0, z);
    rig.yaw.rotation.y = rotation;
    const col = valid ? GHOST_OK : GHOST_BAD;
    this.rangeFillMat.color.setHex(col);
    this.rangeLineMat.color.setHex(col);
    this.showRange(x, z, UNITS[unitId].levels[0].range);
  }

  private hideGhost(): void {
    if (this.ghostRig) this.root.remove(this.ghostRig.root);
    this.ghostRig = null;
    this.ghostUnit = null;
    if (this.selectedUid === 0) this.rangeGroup.visible = false;
  }

  private showRange(x: number, z: number, r: number): void {
    this.rangeGroup.position.set(x, 0, z);
    this.rangeGroup.scale.set(r, 1, r);
    this.rangeGroup.visible = true;
  }

  /** Каждый кадр после sim.update(). */
  sync(sim: Simulation, elapsed: number, dt: number): void {
    const stamp = ++this.stamp;
    const towers = sim.towers;

    for (let i = 0; i < towers.length; i++) {
      const t = towers[i];
      let e = this.entries.get(t.uid);
      if (!e) {
        e = this.create(t.uid, t.unitId, t.level, t.x, t.z, stamp);
      } else if (e.level !== t.level || e.assetRev !== getTowerAssetRev()) {
        this.remove(e);
        e = this.create(t.uid, t.unitId, t.level, t.x, t.z, stamp);
      }
      e.stamp = stamp;

      if (e.pop < 1) {
        e.pop = Math.min(1, e.pop + dt * 3.2);
        const k = 0.55 + 0.45 * this.easeOutBack(e.pop);
        e.rig.root.scale.set(k, k, k);
      }

      const farm = t.unit.attack === 'farm';
      const aim = farm ? elapsed * 0.5 : t.aim;
      e.rig.update(elapsed, sim.time - t.lastFire, t.stunLeft > 0, aim, dt);
    }

    // удалённые (проданные) башни
    this.gone.length = 0;
    for (const e of this.entries.values()) if (e.stamp !== stamp) this.gone.push(e.uid);
    for (let i = 0; i < this.gone.length; i++) {
      const e = this.entries.get(this.gone[i]);
      if (e) this.remove(e);
      if (this.gone[i] === this.selectedUid) this.selectedUid = 0;
    }

    // кольцо радиуса выбранной башни (если нет призрака)
    if (!this.ghostRig) {
      const sel = this.selectedUid !== 0 ? sim.findTower(this.selectedUid) : null;
      if (sel) {
        this.rangeFillMat.color.setHex(0x4de1ff);
        this.rangeLineMat.color.setHex(0x4de1ff);
        this.showRange(sel.x, sel.z, sel.stats.range);
      } else {
        this.rangeGroup.visible = false;
      }
    }
  }

  private easeOutBack(x: number): number {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    const p = x - 1;
    return 1 + c3 * p * p * p + c1 * p * p;
  }

  private create(uid: number, unitId: UnitId, level: number, x: number, z: number, stamp: number): Entry {
    const rig = buildTower(unitId, level);
    rig.setShadows(this.shadows);
    rig.root.position.set(x, 0, z);
    rig.root.scale.set(0.55, 0.55, 0.55);
    rig.root.userData.towerUid = uid;
    // невидимый «толстый» хит-прокси: попасть пальцем в тонкую модель трудно.
    const proxy = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, rig.height, 8), this.ghostMatOk);
    proxy.position.y = rig.height / 2;
    proxy.visible = false;
    rig.root.add(proxy);
    this.root.add(rig.root);
    this.pickables.push(rig.root);
    const e: Entry = { uid, level, assetRev: rig.assetRev, rig, pop: 0, stamp };
    this.entries.set(uid, e);
    return e;
  }

  private remove(e: Entry): void {
    this.root.remove(e.rig.root);
    const i = this.pickables.indexOf(e.rig.root);
    if (i >= 0) this.pickables.splice(i, 1);
    e.rig.dispose();
    this.entries.delete(e.uid);
  }

  dispose(): void {
    for (const e of [...this.entries.values()]) this.remove(e);
    for (const r of this.ghostRigs.values()) r.dispose();
    this.ghostRigs.clear();
    this.rangeFill.geometry.dispose();
    this.rangeLine.geometry.dispose();
    this.rangeFillMat.dispose();
    this.rangeLineMat.dispose();
    this.ghostMatOk.dispose();
    this.ghostMatBad.dispose();
    this.scene.remove(this.root);
  }
}
