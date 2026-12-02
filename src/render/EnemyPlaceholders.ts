import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { EnemyId } from '../core/types';
import type { EnemyModel } from './EnemyRenderer';

/**
 * Временные процедурные модели врагов (чаша + бачок + голова + светящиеся глаза).
 * На Этапе 3 их заменит ModelFactory через EnemyRenderer.registerModel().
 */

type Extra = 'bucket' | 'reactor' | 'coils' | 'shades' | 'plates';

interface Style {
  body: number;
  metal: boolean;
  glow: number;
  eyeScale: number;
  extras: Extra[];
}

const STYLES: Record<EnemyId, Style> = {
  basic: { body: 0xf4f4f0, metal: false, glow: 0xffe08a, eyeScale: 1, extras: [] },
  glitch: { body: 0xb79cff, metal: false, glow: 0xd400ff, eyeScale: 1.1, extras: [] },
  armored: { body: 0x565c69, metal: true, glow: 0xff9d3d, eyeScale: 0.9, extras: ['bucket', 'plates'] },
  medic: { body: 0xeafff0, metal: false, glow: 0x37ff7a, eyeScale: 1, extras: ['reactor'] },
  stun: { body: 0xe4e8ff, metal: false, glow: 0x4de1ff, eyeScale: 1, extras: ['coils'] },
  giant: { body: 0x383842, metal: true, glow: 0xff3030, eyeScale: 1.1, extras: ['shades', 'plates'] },
  gman: { body: 0x15151b, metal: true, glow: 0xff2a2a, eyeScale: 1.6, extras: ['plates', 'shades', 'reactor'] },
};

function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  if (!merged) throw new Error('mergeGeometries: несовместимые атрибуты геометрий');
  return merged;
}

export function buildPlaceholderModel(id: EnemyId): EnemyModel {
  const st = STYLES[id];
  const body: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];

  const profile = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(0.32, 0),
    new THREE.Vector2(0.42, 0.12),
    new THREE.Vector2(0.5, 0.38),
    new THREE.Vector2(0.56, 0.62),
    new THREE.Vector2(0.5, 0.66),
  ];
  body.push(new THREE.LatheGeometry(profile, 20));

  const tank = new THREE.BoxGeometry(0.7, 0.55, 0.28);
  tank.translate(0, 0.9, -0.4);
  body.push(tank);

  const head = new THREE.SphereGeometry(0.3, 16, 12);
  head.translate(0, 0.78, 0.05);
  body.push(head);

  const er = 0.07 * st.eyeScale;
  for (const sx of [-0.12, 0.12]) {
    const eye = new THREE.SphereGeometry(er, 8, 6);
    eye.translate(sx, 0.84, 0.3);
    glow.push(eye);
  }

  for (const ex of st.extras) {
    switch (ex) {
      case 'bucket': {
        const g = new THREE.CylinderGeometry(0.34, 0.28, 0.38, 14);
        g.translate(0, 1.12, 0.05);
        body.push(g);
        break;
      }
      case 'reactor': {
        const g = new THREE.BoxGeometry(0.3, 0.3, 0.2);
        g.translate(0, 0.95, -0.62);
        glow.push(g);
        break;
      }
      case 'coils': {
        for (const sx of [-0.5, 0.5]) {
          const g = new THREE.TorusGeometry(0.22, 0.04, 8, 16);
          g.rotateY(Math.PI / 2);
          g.translate(sx, 0.9, -0.4);
          glow.push(g);
        }
        break;
      }
      case 'shades': {
        const g = new THREE.BoxGeometry(0.5, 0.12, 0.12);
        g.translate(0, 0.84, 0.3);
        body.push(g);
        break;
      }
      case 'plates': {
        for (const sx of [-0.52, 0.52]) {
          const g = new THREE.BoxGeometry(0.2, 0.5, 0.1);
          g.translate(sx, 0.4, 0);
          body.push(g);
        }
        break;
      }
    }
  }

  const bodyMat = new THREE.MeshStandardNodeMaterial({
    color: st.body,
    roughness: st.metal ? 0.35 : 0.22,
    metalness: st.metal ? 0.8 : 0.05,
    side: THREE.DoubleSide,
  });
  const glowMat = new THREE.MeshStandardNodeMaterial({
    color: st.glow,
    emissive: st.glow,
    emissiveIntensity: 3.5,
    roughness: 0.4,
  });

  return {
    parts: [
      { geometry: merge(body), material: bodyMat, tint: true },
      { geometry: merge(glow), material: glowMat, tint: false },
    ],
  };
}
