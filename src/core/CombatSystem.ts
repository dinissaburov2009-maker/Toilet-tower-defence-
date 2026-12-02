import { Enemy, EV, PK, Projectile, Tower } from './entities';
import type { TargetMode } from './types';

export interface CombatHost {
  readonly enemies: Enemy[];
  readonly towers: Tower[];
  readonly time: number;
  emit(kind: number, x: number, z: number, v: number, w: number, id: number): void;
  addCash(n: number): void;
}

const BEAM_RAMP_TIME = 3;
const BEAM_NUMBER_EVERY = 0.5;

/**
 * Боёвка: статусы врагов (burn/slow/dash/heal/stun), башни, снаряды.
 * Убитые враги только получают hp <= 0 — удаляет их Simulation.reap().
 * Zero-GC: пулы снарядов, никаких аллокаций в update().
 */
export class CombatSystem {
  /** Активные снаряды (плотный список). */
  readonly projectiles: Projectile[] = [];
  private pool: Projectile[] = [];

  constructor(private readonly host: CombatHost) {}

  update(dt: number): void {
    this.updateEnemies(dt);
    this.updateTowers(dt);
    this.updateProjectiles(dt);
  }

  // ───────────────────────── урон и статусы ─────────────────────────

  damage(e: Enemy, amount: number, src: Tower | null, ignoreArmor: boolean): number {
    if (e.hp <= 0) return 0;
    const final = ignoreArmor ? amount : amount * (1 - e.def.armor);
    if (src) src.totalDamage += final > e.hp ? e.hp : final;
    e.hp -= final;
    if (!ignoreArmor && final > 0) {
      // сила вспышки зависит от доли удара в HP, но слабая вспышка видна всегда
      const f = final / (e.maxHp * 0.03 + 1e-6);
      const v = f < 0.3 ? 0.3 : f > 1 ? 1 : f;
      if (v > e.hitFlash) e.hitFlash = v;
    }
    return final;
  }

  private applySlow(e: Enemy, slow: number, dur: number): void {
    if (slow <= 0) return;
    const s = e.def.boss ? slow * 0.5 : slow;
    if (s >= e.slow) {
      e.slow = s;
      e.slowTimer = dur;
    }
  }

  private applyBurn(e: Enemy, dps: number, dur: number, src: Tower): void {
    if (dps <= 0) return;
    if (dps >= e.burnDps || e.burnTimer <= 0) {
      e.burnDps = dps;
      e.burnTower = src;
    }
    if (dur > e.burnTimer) e.burnTimer = dur;
  }

  // ───────────────────────── таргетинг ─────────────────────────

  findTarget(tx: number, tz: number, range: number, mode: TargetMode): Enemy | null {
    const list = this.host.enemies;
    let best: Enemy | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.hp <= 0) continue;
      const dx = e.x - tx;
      const dz = e.z - tz;
      const r = range + e.def.radius;
      const d2 = dx * dx + dz * dz;
      if (d2 > r * r) continue;
      let score: number;
      switch (mode) {
        case 'first':
          score = e.dist;
          break;
        case 'last':
          score = -e.dist;
          break;
        case 'strongest':
          score = e.hp;
          break;
        default:
          score = -d2;
          break;
      }
      if (score > bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  // ───────────────────────── враги ─────────────────────────

  private updateEnemies(dt: number): void {
    const list = this.host.enemies;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.hp <= 0) continue;
      const def = e.def;
      e.clock += dt;
      if (e.hitFlash > 0) e.hitFlash = e.hitFlash > dt * 8 ? e.hitFlash - dt * 8 : 0;

      if (e.burnTimer > 0) {
        e.burnTimer -= dt;
        this.damage(e, e.burnDps * dt, e.burnTower, true);
        if (e.burnTimer <= 0) {
          e.burnDps = 0;
          e.burnTower = null;
        }
        if (e.hp <= 0) continue;
      }
      if (e.slowTimer > 0) {
        e.slowTimer -= dt;
        if (e.slowTimer <= 0) e.slow = 0;
      }
      if (def.dashEvery > 0) e.dashing = e.clock % def.dashEvery < def.dashDur;

      if (def.healEvery > 0) {
        e.healClock += dt;
        if (e.healClock >= def.healEvery) {
          e.healClock -= def.healEvery;
          this.healAround(e);
        }
      }
      if (def.stunEvery > 0) {
        e.stunClock += dt;
        if (e.stunClock >= def.stunEvery) {
          e.stunClock -= def.stunEvery;
          this.stunTowersAround(e);
        }
      }
    }
  }

  private healAround(src: Enemy): void {
    const list = this.host.enemies;
    const r = src.def.healRadius;
    const r2 = r * r;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === src || o.hp <= 0) continue;
      const dx = o.x - src.x;
      const dz = o.z - src.z;
      if (dx * dx + dz * dz > r2) continue;
      const h = o.hp + o.maxHp * src.def.healPct;
      o.hp = h > o.maxHp ? o.maxHp : h;
    }
    this.host.emit(EV.Heal, src.x, src.z, r, 0, src.uid);
  }

  private stunTowersAround(src: Enemy): void {
    const towers = this.host.towers;
    const r = src.def.stunRadius;
    const r2 = r * r;
    for (let i = 0; i < towers.length; i++) {
      const t = towers[i];
      const dx = t.x - src.x;
      const dz = t.z - src.z;
      if (dx * dx + dz * dz > r2) continue;
      if (src.def.stunDur > t.stunLeft) t.stunLeft = src.def.stunDur;
      this.host.emit(EV.TowerStun, t.x, t.z, src.def.stunDur, 0, t.uid);
    }
    this.host.emit(EV.StunPulse, src.x, src.z, r, 0, src.uid);
  }

  // ───────────────────────── башни ─────────────────────────

  private updateTowers(dt: number): void {
    const towers = this.host.towers;
    for (let i = 0; i < towers.length; i++) {
      const t = towers[i];
      if (t.stunLeft > 0) {
        t.stunLeft -= dt;
        t.beamEnemy = null;
        t.beamUid = 0;
        t.beamTime = 0;
        continue;
      }
      switch (t.unit.attack) {
        case 'farm':
          this.updateFarm(t, dt);
          break;
        case 'beam':
          this.updateBeam(t, dt);
          break;
        default:
          this.updateShooter(t, dt);
          break;
      }
    }
  }

  private updateFarm(t: Tower, dt: number): void {
    const s = t.stats;
    t.farmTimer += dt;
    if (t.farmTimer >= s.cooldown) {
      t.farmTimer -= s.cooldown;
      t.earned += s.tickIncome;
      this.host.addCash(s.tickIncome);
      this.host.emit(EV.Cash, t.x, t.z, s.tickIncome, 0, t.uid);
    }
  }

  private updateShooter(t: Tower, dt: number): void {
    t.cd -= dt;
    if (t.cd > 0) return;
    const s = t.stats;
    const target = this.findTarget(t.x, t.z, s.range, t.mode);
    if (!target) {
      t.cd = 0;
      return;
    }
    t.aim = Math.atan2(target.x - t.x, target.z - t.z);
    t.lastFire = this.host.time;
    t.cd += s.cooldown;

    switch (t.unit.attack) {
      case 'pulse':
        this.firePulse(t, s.splash);
        break;
      case 'cone':
        this.fireCone(t);
        break;
      case 'bullet':
        this.fireProjectiles(t, target, PK.Bullet);
        break;
      case 'rocket':
        this.fireProjectiles(t, target, PK.Rocket);
        break;
      default:
        this.fireProjectiles(t, target, PK.Burst);
        break;
    }
  }

  private firePulse(t: Tower, radius: number): void {
    const s = t.stats;
    const list = this.host.enemies;
    const r2 = radius * radius;
    this.host.emit(EV.Pulse, t.x, t.z, radius, 0, t.uid);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.hp <= 0) continue;
      const dx = e.x - t.x;
      const dz = e.z - t.z;
      if (dx * dx + dz * dz > r2) continue;
      const dealt = this.damage(e, s.damage, t, false);
      this.applySlow(e, s.slow, s.slowDur);
      this.host.emit(EV.Hit, e.x, e.z, dealt, 0, e.uid);
    }
  }

  private fireCone(t: Tower): void {
    const s = t.stats;
    const list = this.host.enemies;
    const ax = Math.sin(t.aim);
    const az = Math.cos(t.aim);
    const cosHalf = Math.cos(s.coneHalfAngle);
    this.host.emit(EV.Cone, t.x, t.z, t.aim, s.range, t.uid);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.hp <= 0) continue;
      const dx = e.x - t.x;
      const dz = e.z - t.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > s.range + e.def.radius) continue;
      if (d > 0.001 && (dx * ax + dz * az) / d < cosHalf) continue;
      const dealt = this.damage(e, s.damage, t, false);
      this.applySlow(e, s.slow, s.slowDur);
      this.applyBurn(e, s.burnDps, s.burnDur, t);
      this.host.emit(EV.Hit, e.x, e.z, dealt, 0, e.uid);
    }
  }

  private fireProjectiles(t: Tower, target: Enemy, kind: number): void {
    const s = t.stats;
    this.host.emit(EV.Shot, t.x, t.z, t.aim, kind, t.uid);
    // перпендикуляр к направлению стрельбы — разводим стволы
    const px = Math.cos(t.aim);
    const pz = -Math.sin(t.aim);
    for (let k = 0; k < s.shots; k++) {
      const off = (k - (s.shots - 1) / 2) * 0.45;
      if (s.projectileSpeed <= 0) {
        const dealt = this.damage(target, s.damage, t, false);
        this.host.emit(EV.Hit, target.x, target.z, dealt, 0, target.uid);
        continue;
      }
      const p = this.acquire();
      p.kind = kind;
      p.x = p.px = t.x + px * off;
      p.z = p.pz = t.z + pz * off;
      p.tx = target.x;
      p.tz = target.z;
      p.y0 = t.unit.height * 0.7;
      p.target = target;
      p.targetUid = target.uid;
      p.speed = s.projectileSpeed;
      p.damage = s.damage;
      p.splash = s.splash;
      p.source = t;
      this.projectiles.push(p);
    }
  }

  private updateBeam(t: Tower, dt: number): void {
    const s = t.stats;
    let tgt = t.beamEnemy;
    if (tgt) {
      const dx = tgt.x - t.x;
      const dz = tgt.z - t.z;
      const r = s.range + tgt.def.radius;
      if (tgt.uid !== t.beamUid || tgt.hp <= 0 || dx * dx + dz * dz > r * r) tgt = null;
    }
    if (!tgt) {
      tgt = this.findTarget(t.x, t.z, s.range, t.mode);
      t.beamTime = 0;
      t.beamAccum = 0;
      t.beamClock = 0;
      t.beamEnemy = tgt;
      t.beamUid = tgt ? tgt.uid : 0;
    }
    if (!tgt) return;

    t.aim = Math.atan2(tgt.x - t.x, tgt.z - t.z);
    t.lastFire = this.host.time;
    t.beamTime += dt;
    const ramp = t.beamTime >= BEAM_RAMP_TIME ? 1 : t.beamTime / BEAM_RAMP_TIME;
    const dps = s.damage * (1 + (s.beamMaxMul - 1) * ramp);
    const dealt = this.damage(tgt, dps * dt, t, false);
    t.beamAccum += dealt;

    if (s.splash > 0) {
      const list = this.host.enemies;
      const r2 = s.splash * s.splash;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (o === tgt || o.hp <= 0) continue;
        const dx = o.x - tgt.x;
        const dz = o.z - tgt.z;
        if (dx * dx + dz * dz <= r2) this.damage(o, dps * dt * 0.5, t, false);
      }
    }

    t.beamClock += dt;
    if (t.beamClock >= BEAM_NUMBER_EVERY) {
      t.beamClock -= BEAM_NUMBER_EVERY;
      this.host.emit(EV.Hit, tgt.x, tgt.z, t.beamAccum, 0, tgt.uid);
      t.beamAccum = 0;
    }
  }

  // ───────────────────────── снаряды ─────────────────────────

  private acquire(): Projectile {
    return this.pool.pop() ?? new Projectile();
  }

  private updateProjectiles(dt: number): void {
    const list = this.projectiles;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.px = p.x;
      p.pz = p.z;
      const tg = p.target;
      if (tg && tg.uid === p.targetUid && tg.hp > 0) {
        p.tx = tg.x;
        p.tz = tg.z;
      } else {
        p.target = null;
      }
      const dx = p.tx - p.x;
      const dz = p.tz - p.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      const step = p.speed * dt;
      if (d <= step + 0.3) {
        this.impact(p);
        list[i] = list[list.length - 1];
        list.pop();
        p.target = null;
        p.source = null;
        this.pool.push(p);
      } else {
        p.x += (dx / d) * step;
        p.z += (dz / d) * step;
      }
    }
  }

  private impact(p: Projectile): void {
    const src = p.source;
    if (p.splash > 0) {
      const list = this.host.enemies;
      const r2 = p.splash * p.splash;
      this.host.emit(EV.Explosion, p.tx, p.tz, p.splash, p.kind, 0);
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.hp <= 0) continue;
        const dx = e.x - p.tx;
        const dz = e.z - p.tz;
        if (dx * dx + dz * dz > r2) continue;
        const dealt = this.damage(e, p.damage, src, false);
        this.host.emit(EV.Hit, e.x, e.z, dealt, 0, e.uid);
      }
    } else if (p.target) {
      const dealt = this.damage(p.target, p.damage, src, false);
      this.host.emit(EV.Hit, p.target.x, p.target.z, dealt, 0, p.target.uid);
    }
  }
}
