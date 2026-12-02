import * as THREE from 'three/webgpu';
import { float, length, max, sin, smoothstep, time, uniform, uv, vec3 } from 'three/tsl';
import { EV, PK } from '../core/entities';
import type { Simulation } from '../core/Simulation';

// ───────────── временные объекты (ноль аллокаций в update) ─────────────
const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

// Палитры частиц
const P_FIRE = 0;
const P_CYAN = 1;
const P_GREEN = 2;
const P_PINK = 3;
const P_GOLD = 4;
const PALETTE = [0xff8a2a, 0x4de1ff, 0x45ff8a, 0xff4de0, 0xffd54a];

const RING_POOL = 32;
const CONE_POOL = 8;
const BEAM_POOL = 16;
const NUMBER_POOL = 28;
const PARTICLES_PER_SET = 160;
const PROJECTILES_PER_KIND = 96;
const HITS_PER_FRAME = 6;

function makeFlatPlane(): THREE.PlaneGeometry {
  const g = new THREE.PlaneGeometry(2, 2);
  g.rotateX(-Math.PI / 2);
  return g;
}

// ───────────────────────── Кольца (TSL) ─────────────────────────

class RingFx {
  readonly mesh: THREE.Mesh;
  readonly uProgress = uniform(0);
  readonly uColor = uniform(new THREE.Color(0xffffff));
  readonly uIntensity = uniform(3);
  active = false;
  age = 0;
  life = 0.5;
  radius = 1;

  constructor(geometry: THREE.BufferGeometry) {
    const p = uv().sub(0.5).mul(2);
    const r = length(p);
    const inner = smoothstep(this.uProgress.sub(0.2), this.uProgress.sub(0.02), r);
    const outer = float(1).sub(smoothstep(this.uProgress.sub(0.02), this.uProgress.add(0.02), r));
    const alpha = inner.mul(outer).mul(float(1).sub(this.uProgress));
    const mat = new THREE.MeshStandardNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 1,
      metalness: 0,
    });
    mat.colorNode = vec3(0, 0, 0);
    mat.opacityNode = alpha;
    mat.emissiveNode = this.uColor.mul(this.uIntensity).mul(alpha);
    this.mesh = new THREE.Mesh(geometry, mat);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
}

// ───────────────────────── Конус гипно-луча (TSL) ─────────────────────────

class ConeFx {
  readonly mesh: THREE.Mesh;
  readonly uCosHalf = uniform(0.8);
  readonly uFade = uniform(1);
  readonly uColor = uniform(new THREE.Color(0xb44dff));
  active = false;
  age = 0;
  life = 0.4;

  constructor(geometry: THREE.BufferGeometry) {
    const p = uv().sub(0.5).mul(2);
    const r = length(p);
    const cosA = p.y.div(max(r, 0.0001));
    const angular = smoothstep(this.uCosHalf.sub(0.06), this.uCosHalf, cosA);
    const radial = float(1).sub(smoothstep(0.7, 1.0, r));
    const stripes = sin(r.mul(28).sub(time.mul(14))).mul(0.25).add(0.75);
    const alpha = angular.mul(radial).mul(stripes).mul(this.uFade).mul(0.9);
    const mat = new THREE.MeshStandardNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 1,
      metalness: 0,
    });
    mat.colorNode = vec3(0, 0, 0);
    mat.opacityNode = alpha;
    mat.emissiveNode = this.uColor.mul(2.6).mul(alpha);
    this.mesh = new THREE.Mesh(geometry, mat);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
}

// ───────────────────────── Лазерный луч (TSL) ─────────────────────────

class BeamFx {
  readonly mesh: THREE.Mesh;
  readonly uColor = uniform(new THREE.Color(0x35f0ff));

  constructor(geometry: THREE.BufferGeometry) {
    const pulse = float(2.4).add(sin(time.mul(55)).mul(0.7));
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
    mat.colorNode = this.uColor;
    mat.emissiveNode = this.uColor.mul(pulse);
    this.mesh = new THREE.Mesh(geometry, mat);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }
}

// ───────────────────────── Частицы ─────────────────────────

class ParticleSet {
  readonly mesh: THREE.InstancedMesh;
  n = 0;
  private readonly x: Float32Array;
  private readonly y: Float32Array;
  private readonly z: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly size: Float32Array;

  constructor(
    geometry: THREE.BufferGeometry,
    color: number,
    private readonly cap: number,
    private readonly gravity: number,
  ) {
    const mat = new THREE.MeshStandardNodeMaterial({
      color,
      emissive: color,
      emissiveIntensity: 3,
      roughness: 0.5,
    });
    this.mesh = new THREE.InstancedMesh(geometry, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.x = new Float32Array(cap);
    this.y = new Float32Array(cap);
    this.z = new Float32Array(cap);
    this.vx = new Float32Array(cap);
    this.vy = new Float32Array(cap);
    this.vz = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap);
    this.size = new Float32Array(cap);
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number): void {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
    this.life[i] = this.maxLife[i] = life;
    this.size[i] = size;
  }

  update(dt: number): void {
    let i = 0;
    while (i < this.n) {
      const l = this.life[i] - dt;
      if (l <= 0) {
        const last = --this.n;
        this.x[i] = this.x[last];
        this.y[i] = this.y[last];
        this.z[i] = this.z[last];
        this.vx[i] = this.vx[last];
        this.vy[i] = this.vy[last];
        this.vz[i] = this.vz[last];
        this.life[i] = this.life[last];
        this.maxLife[i] = this.maxLife[last];
        this.size[i] = this.size[last];
        continue;
      }
      this.life[i] = l;
      this.vy[i] -= this.gravity * dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      this.z[i] += this.vz[i] * dt;
      if (this.y[i] < 0.03) {
        this.y[i] = 0.03;
        this.vy[i] = -this.vy[i] * 0.3;
      }
      const s = this.size[i] * (l / this.maxLife[i]);
      _pos.set(this.x[i], this.y[i], this.z[i]);
      _scl.set(s, s, s);
      _mat.compose(_pos, _quat.identity(), _scl);
      this.mesh.setMatrixAt(i, _mat);
      i++;
    }
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ───────────────────────── Цифры урона (Sprite-пул) ─────────────────────────

class NumberFx {
  readonly sprite: THREE.Sprite;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  active = false;
  age = 0;
  life = 0.9;
  vy = 2.4;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 128;
    this.canvas.height = 64;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D недоступен');
    this.ctx = ctx;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteNodeMaterial({ map: this.tex, transparent: true, depthWrite: false, depthTest: false });
    this.sprite = new THREE.Sprite(mat);
    this.sprite.scale.set(1.8, 0.9, 1);
    this.sprite.visible = false;
    this.sprite.renderOrder = 20;
  }

  show(text: string, color: string, x: number, y: number, z: number): void {
    const c = this.ctx;
    c.clearRect(0, 0, 128, 64);
    c.font = 'bold 44px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 7;
    c.strokeStyle = 'rgba(0,0,0,0.85)';
    c.strokeText(text, 64, 34);
    c.fillStyle = color;
    c.fillText(text, 64, 34);
    this.tex.needsUpdate = true;
    this.sprite.position.set(x, y, z);
    (this.sprite.material as THREE.SpriteNodeMaterial).opacity = 1;
    this.sprite.visible = true;
    this.active = true;
    this.age = 0;
  }

  dispose(): void {
    this.tex.dispose();
    (this.sprite.material as THREE.Material).dispose();
  }
}

function formatNumber(v: number): string {
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(1) + 'M';
  if (v >= 1000) return (v / 1000).toFixed(1) + 'k';
  return String(Math.round(v));
}

// ───────────────────────── VfxPool ─────────────────────────

/**
 * Object Pool визуальных эффектов: снаряды, TSL-кольца/конусы/лучи, частицы, цифры урона.
 * Всё создаётся один раз в конструкторе; в кадре только переиспользование.
 *
 * Порядок кадра: sim.update -> vfx.handleEvents(sim) -> vfx.update(dt, sim) ->
 * (звук читает те же события) -> sim.clearEvents().
 */
export class VfxPool {
  private readonly root = new THREE.Group();
  private readonly flat = makeFlatPlane();
  private readonly rings: RingFx[] = [];
  private readonly cones: ConeFx[] = [];
  private readonly beams: BeamFx[] = [];
  private readonly numbers: NumberFx[] = [];
  private readonly particles: ParticleSet[] = [];
  private readonly beamGeo: THREE.CylinderGeometry;
  private readonly projGeos: THREE.BufferGeometry[] = [];
  private readonly projMeshes: THREE.InstancedMesh[] = [];
  private readonly particleGeo = new THREE.BoxGeometry(1, 1, 1);
  private particleScale: number;
  private hitBudget = HITS_PER_FRAME;

  constructor(
    private readonly scene: THREE.Scene,
    particleScale = 1,
  ) {
    this.particleScale = particleScale;

    for (let i = 0; i < RING_POOL; i++) {
      const r = new RingFx(this.flat);
      this.rings.push(r);
      this.root.add(r.mesh);
    }
    for (let i = 0; i < CONE_POOL; i++) {
      const c = new ConeFx(this.flat);
      this.cones.push(c);
      this.root.add(c.mesh);
    }

    this.beamGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 1, true);
    this.beamGeo.rotateX(Math.PI / 2);
    this.beamGeo.translate(0, 0, 0.5);
    for (let i = 0; i < BEAM_POOL; i++) {
      const b = new BeamFx(this.beamGeo);
      this.beams.push(b);
      this.root.add(b.mesh);
    }

    for (let i = 0; i < NUMBER_POOL; i++) {
      const n = new NumberFx();
      this.numbers.push(n);
      this.root.add(n.sprite);
    }

    for (let i = 0; i < PALETTE.length; i++) {
      const set = new ParticleSet(this.particleGeo, PALETTE[i], PARTICLES_PER_SET, i === P_GREEN ? -1.5 : 7);
      this.particles.push(set);
      this.root.add(set.mesh);
    }

    // Снаряды: пуля, ракета, залп титана — по одному InstancedMesh
    const bullet = new THREE.SphereGeometry(0.18, 8, 6);
    const rocket = new THREE.CapsuleGeometry(0.14, 0.5, 4, 8);
    rocket.rotateX(Math.PI / 2);
    const burst = new THREE.SphereGeometry(0.26, 8, 6);
    const looks: Array<[THREE.BufferGeometry, number]> = [
      [bullet, 0xfff2a8],
      [rocket, 0xff7a2a],
      [burst, 0x6ad8ff],
    ];
    for (const [geo, color] of looks) {
      this.projGeos.push(geo);
      const mat = new THREE.MeshStandardNodeMaterial({
        color,
        emissive: color,
        emissiveIntensity: 3.2,
        roughness: 0.4,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, PROJECTILES_PER_KIND);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.projMeshes.push(mesh);
      this.root.add(mesh);
    }

    this.scene.add(this.root);
  }

  setParticleScale(s: number): void {
    this.particleScale = s;
  }

  // ───────────────────── события -> эффекты ─────────────────────

  handleEvents(sim: Simulation): void {
    this.hitBudget = HITS_PER_FRAME;
    const evs = sim.events;
    for (let i = 0; i < sim.eventCount; i++) {
      const e = evs[i];
      switch (e.kind) {
        case EV.Shot:
          this.burst(e.w === PK.Rocket ? P_FIRE : P_GOLD, e.x, 1.6, e.z, 6, 3.4, 0.28, 0.2);
          this.ring(e.x, e.z, 0.9, e.w === PK.Rocket ? 0xff8a2a : 0xffe27a, 0.16, 3);
          break;
        case EV.Pulse:
          this.ring(e.x, e.z, e.v, 0x4de1ff, 0.55, 3);
          break;
        case EV.Cone: {
          const t = sim.findTower(e.id);
          this.cone(e.x, e.z, e.v, e.w, t ? t.stats.coneHalfAngle : 0.5);
          break;
        }
        case EV.Explosion:
          this.ring(e.x, e.z, e.v * 1.15, 0xff8a2a, 0.4, 4);
          this.ring(e.x, e.z, e.v * 0.6, 0xffe27a, 0.28, 5);
          this.burst(P_FIRE, e.x, 0.6, e.z, 22, 5 + e.v, 0.6, 0.34);
          this.burst(P_GOLD, e.x, 0.9, e.z, 10, 7 + e.v, 0.45, 0.16);
          break;
        case EV.Hit:
          if (this.hitBudget > 0 && e.v >= 1) {
            this.hitBudget--;
            this.number(formatNumber(e.v), e.v >= 500 ? '#ffd54a' : '#ffffff', e.x, 2.2, e.z);
          }
          this.burst(P_CYAN, e.x, 0.9, e.z, 2, 2, 0.25, 0.1);
          break;
        case EV.Kill:
          this.burst(P_PINK, e.x, 0.8, e.z, e.w > 0 ? 60 : 12, e.w > 0 ? 8 : 4.2, 0.7, 0.22);
          if (e.w > 0) this.ring(e.x, e.z, 7, 0xffd54a, 0.9, 4);
          break;
        case EV.Leak:
          this.ring(e.x, e.z, 3, 0xff3030, 0.7, 4);
          this.burst(P_FIRE, e.x, 1, e.z, 12, 4, 0.5, 0.25);
          break;
        case EV.Heal:
          this.ring(e.x, e.z, e.v, 0x45ff8a, 0.7, 2.5);
          this.burst(P_GREEN, e.x, 0.4, e.z, 6, 1.5, 0.9, 0.14);
          break;
        case EV.StunPulse:
          this.ring(e.x, e.z, e.v, 0xffe14d, 0.6, 3);
          break;
        case EV.TowerStun:
          this.burst(P_GOLD, e.x, 2.4, e.z, 5, 2.5, 0.5, 0.12);
          break;
        case EV.Place:
          this.ring(e.x, e.z, 1.8, 0xffffff, 0.5, 2.5);
          this.burst(P_CYAN, e.x, 0.3, e.z, 10, 3, 0.5, 0.16);
          break;
        case EV.Upgrade:
          this.ring(e.x, e.z, 2.4, 0xffd54a, 0.7, 3.5);
          this.burst(P_GOLD, e.x, 0.4, e.z, 16, 4, 0.7, 0.18);
          break;
        case EV.Sell:
          this.burst(P_GOLD, e.x, 0.8, e.z, 10, 3, 0.6, 0.16);
          break;
        case EV.Cash:
          this.number('+' + formatNumber(e.v), '#7dff7d', e.x, 3.2, e.z);
          break;
        default:
          break;
      }
    }
  }

  // ───────────────────── спавн эффектов ─────────────────────

  private ring(x: number, z: number, radius: number, color: number, life: number, intensity: number): void {
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (r.active) continue;
      r.active = true;
      r.age = 0;
      r.life = life;
      r.radius = radius;
      r.uColor.value.setHex(color);
      r.uIntensity.value = intensity;
      r.uProgress.value = 0;
      r.mesh.position.set(x, 0.08, z);
      r.mesh.scale.set(radius, 1, radius);
      r.mesh.visible = true;
      return;
    }
  }

  private cone(x: number, z: number, aim: number, range: number, half: number): void {
    for (let i = 0; i < this.cones.length; i++) {
      const c = this.cones[i];
      if (c.active) continue;
      c.active = true;
      c.age = 0;
      c.uCosHalf.value = Math.cos(half);
      c.uFade.value = 1;
      c.mesh.position.set(x, 0.1, z);
      c.mesh.rotation.set(0, aim + Math.PI, 0);
      c.mesh.scale.set(range, 1, range);
      c.mesh.visible = true;
      return;
    }
  }

  private number(text: string, color: string, x: number, y: number, z: number): void {
    for (let i = 0; i < this.numbers.length; i++) {
      const n = this.numbers[i];
      if (n.active) continue;
      n.show(text, color, x + (Math.random() - 0.5) * 0.8, y, z + (Math.random() - 0.5) * 0.8);
      return;
    }
  }

  private burst(
    palette: number,
    x: number,
    y: number,
    z: number,
    count: number,
    speed: number,
    life: number,
    size: number,
  ): void {
    const set = this.particles[palette];
    const n = Math.max(1, Math.round(count * this.particleScale));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random() * 0.8);
      set.spawn(x, y, z, Math.cos(a) * s, (0.4 + Math.random()) * speed * 0.8, Math.sin(a) * s, life * (0.7 + Math.random() * 0.6), size);
    }
  }

  // ───────────────────── покадровое обновление ─────────────────────

  update(dt: number, sim: Simulation): void {
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      r.age += dt;
      const p = r.age / r.life;
      if (p >= 1) {
        r.active = false;
        r.mesh.visible = false;
      } else {
        r.uProgress.value = p;
      }
    }

    for (let i = 0; i < this.cones.length; i++) {
      const c = this.cones[i];
      if (!c.active) continue;
      c.age += dt;
      const p = c.age / c.life;
      if (p >= 1) {
        c.active = false;
        c.mesh.visible = false;
      } else {
        c.uFade.value = 1 - p;
      }
    }

    for (let i = 0; i < this.numbers.length; i++) {
      const n = this.numbers[i];
      if (!n.active) continue;
      n.age += dt;
      const p = n.age / n.life;
      if (p >= 1) {
        n.active = false;
        n.sprite.visible = false;
      } else {
        n.sprite.position.y += n.vy * dt * (1 - p);
        (n.sprite.material as THREE.SpriteNodeMaterial).opacity = p < 0.6 ? 1 : 1 - (p - 0.6) / 0.4;
      }
    }

    this.syncProjectiles(sim);
    this.syncBeams(sim);
    for (let i = 0; i < this.particles.length; i++) this.particles[i].update(dt);
  }

  private syncProjectiles(sim: Simulation): void {
    const counts = [0, 0, 0];
    const list = sim.projectiles;
    const a = sim.alpha;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const k = p.kind;
      const idx = counts[k];
      if (idx >= PROJECTILES_PER_KIND) continue;
      counts[k] = idx + 1;
      const x = p.px + (p.x - p.px) * a;
      const z = p.pz + (p.z - p.pz) * a;
      _pos.set(x, p.y0 * 0.55 + 0.4, z);
      _quat.setFromAxisAngle(_up, Math.atan2(p.tx - x, p.tz - z));
      _scl.set(1, 1, 1);
      _mat.compose(_pos, _quat, _scl);
      this.projMeshes[k].setMatrixAt(idx, _mat);
      if (k === PK.Rocket) this.particles[P_FIRE].spawn(x, _pos.y, z, 0, 0.4, 0, 0.35, 0.18);
    }
    for (let k = 0; k < 3; k++) {
      const m = this.projMeshes[k];
      m.count = counts[k];
      m.instanceMatrix.needsUpdate = true;
    }
  }

  private syncBeams(sim: Simulation): void {
    let used = 0;
    const towers = sim.towers;
    const a = sim.alpha;
    for (let i = 0; i < towers.length && used < this.beams.length; i++) {
      const t = towers[i];
      const tg = t.beamEnemy;
      if (t.unit.attack !== 'beam' || !tg || t.stunLeft > 0 || tg.hp <= 0 || tg.uid !== t.beamUid) continue;
      const beam = this.beams[used++];
      const sx = t.x + Math.sin(t.aim) * 0.5;
      const sz = t.z + Math.cos(t.aim) * 0.5;
      const sy = t.unit.height * 0.78;
      const ex = tg.px + (tg.x - tg.px) * a;
      const ez = tg.pz + (tg.z - tg.pz) * a;
      const dx = ex - sx;
      const dy = 0.9 - sy;
      const dz = ez - sz;
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const ramp = t.beamTime >= 3 ? 1 : t.beamTime / 3;
      const titan = t.unitId === 'titan_cameraman';
      const thick = (0.1 + ramp * 0.12) * (titan ? 2 : 1);
      beam.uColor.value.setHex(titan ? 0x4a7bff : 0x35f0ff);
      beam.mesh.position.set(sx, sy, sz);
      beam.mesh.lookAt(ex, 0.9, ez);
      beam.mesh.scale.set(thick, thick, len);
      beam.mesh.visible = true;
    }
    for (let i = used; i < this.beams.length; i++) this.beams[i].mesh.visible = false;
  }

  dispose(): void {
    this.scene.remove(this.root);
    for (const r of this.rings) (r.mesh.material as THREE.Material).dispose();
    for (const c of this.cones) (c.mesh.material as THREE.Material).dispose();
    for (const b of this.beams) (b.mesh.material as THREE.Material).dispose();
    for (const n of this.numbers) n.dispose();
    for (const p of this.particles) {
      (p.mesh.material as THREE.Material).dispose();
      p.mesh.dispose();
    }
    for (const m of this.projMeshes) {
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
    for (const g of this.projGeos) g.dispose();
    this.flat.dispose();
    this.beamGeo.dispose();
    this.particleGeo.dispose();
  }
}
