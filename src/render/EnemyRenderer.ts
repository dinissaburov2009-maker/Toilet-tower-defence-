import * as THREE from 'three/webgpu';
import { ENEMIES, ENEMY_IDS } from '../core/data/enemies';
import type { Simulation } from '../core/Simulation';
import type { EnemyId } from '../core/types';
import { buildEnemyModel } from './ModelFactory';

/** Одна часть модели врага = один InstancedMesh (1 draw call на часть). */
export interface EnemyModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** Получает ли часть цветовой оттенок статусов (slow/burn) через instanceColor. */
  tint: boolean;
}

export interface EnemyModel {
  parts: EnemyModelPart[];
}

interface TypeSlot {
  meshes: THREE.InstancedMesh[];
  tinted: boolean[];
  count: number;
}

// Временные объекты на уровне модуля — ноль аллокаций в sync().
const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3(0, 0, 1);
const _right = new THREE.Vector3(1, 0, 0);
const _qTilt = new THREE.Quaternion();
const _col = new THREE.Color();

/**
 * Толпы врагов через InstancedMesh: N врагов одного типа = 1 draw call на часть модели.
 * Читает состояние Simulation, ничего в нём не меняет.
 * Модели можно подменить через registerModel() (.glb через AssetLoader).
 */
export class EnemyRenderer {
  /** Высота земли в точке (для мостов/платформ карты). По умолчанию 0. */
  heightAt: (x: number, z: number) => number = () => 0;

  private readonly slots = {} as Record<EnemyId, TypeSlot>;
  private shadows = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly capacity = 400,
  ) {
    for (const id of ENEMY_IDS) {
      this.slots[id] = { meshes: [], tinted: [], count: 0 };
      this.registerModel(id, buildEnemyModel(id));
    }
  }

  registerModel(id: EnemyId, model: EnemyModel): void {
    const slot = this.slots[id];
    this.disposeSlot(slot);
    for (const part of model.parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, this.capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.castShadow = this.shadows;
      mesh.receiveShadow = false;
      if (part.tint) {
        _col.setRGB(1, 1, 1);
        mesh.setColorAt(0, _col);
        mesh.instanceColor?.setUsage(THREE.DynamicDrawUsage);
      }
      this.scene.add(mesh);
      slot.meshes.push(mesh);
      slot.tinted.push(part.tint);
    }
  }

  setShadows(enabled: boolean): void {
    this.shadows = enabled;
    for (const id of ENEMY_IDS) for (const m of this.slots[id].meshes) m.castShadow = enabled;
  }

  /** Вызывать каждый кадр после sim.update(). */
  sync(sim: Simulation, elapsed: number): void {
    for (let k = 0; k < ENEMY_IDS.length; k++) this.slots[ENEMY_IDS[k]].count = 0;

    const a = sim.alpha;
    const list = sim.enemies;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.hp <= 0) continue;
      const slot = this.slots[e.typeId];
      const idx = slot.count;
      if (idx >= this.capacity) continue;
      slot.count = idx + 1;

      const x = e.px + (e.x - e.px) * a;
      const z = e.pz + (e.z - e.pz) * a;
      const def = ENEMIES[e.typeId];
      const big = def.scale > 1.5;
      const bobAmp = big ? 0.04 : 0.1;
      const ph = elapsed * (big ? 4.5 : 8) + e.uid * 1.7;
      const bob = Math.abs(Math.sin(ph)) * bobAmp;
      const pop = e.dist < 1.5 ? 0.3 + e.dist * 0.467 : 1; // «выпрыгивает» из портала
      const s = def.scale * pop;

      // переваливание: крен с боку на бок + лёгкий наклон вперёд в такт шагу; рывок (dash) наклоняет сильнее
      const roll = Math.sin(ph) * (big ? 0.05 : 0.11);
      const pitch = (e.dashing ? 0.28 : 0.05) + Math.cos(ph * 2) * 0.03;

      _pos.set(x, this.heightAt(x, z) + bob, z);
      _quat.setFromAxisAngle(_up, e.heading);
      _qTilt.setFromAxisAngle(_fwd, roll);
      _quat.multiply(_qTilt);
      _qTilt.setFromAxisAngle(_right, pitch);
      _quat.multiply(_qTilt);
      _scl.set(s, s, s);
      _mat.compose(_pos, _quat, _scl);

      let r = 1;
      let g = 1;
      let b = 1;
      if (e.slowTimer > 0) {
        r = 0.55;
        g = 0.8;
        b = 1.15;
      }
      if (e.burnTimer > 0) {
        r = 1.2;
        g *= 0.65;
        b *= 0.4;
      }
      if (e.hitFlash > 0) {
        // короткая яркая вспышка при получении урона
        const f = 1 + e.hitFlash * 2.2;
        r = r * f + e.hitFlash * 0.5;
        g = g * f + e.hitFlash * 0.5;
        b = b * f + e.hitFlash * 0.5;
      }
      _col.setRGB(r, g, b);

      const meshes = slot.meshes;
      for (let m = 0; m < meshes.length; m++) {
        meshes[m].setMatrixAt(idx, _mat);
        if (slot.tinted[m]) meshes[m].setColorAt(idx, _col);
      }
    }

    for (let k = 0; k < ENEMY_IDS.length; k++) {
      const slot = this.slots[ENEMY_IDS[k]];
      for (let m = 0; m < slot.meshes.length; m++) {
        const mesh = slot.meshes[m];
        mesh.count = slot.count;
        mesh.instanceMatrix.needsUpdate = true;
        if (slot.tinted[m] && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private disposeSlot(slot: TypeSlot): void {
    for (const m of slot.meshes) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
    slot.meshes.length = 0;
    slot.tinted.length = 0;
  }

  dispose(): void {
    for (const id of ENEMY_IDS) this.disposeSlot(this.slots[id]);
  }
}
