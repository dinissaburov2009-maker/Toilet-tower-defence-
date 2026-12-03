import type { EnemyDef, EnemyId, TargetMode, UnitDef, UnitId, LevelStats } from './types';

/** Типы событий симуляции (для VFX/звука). Читаются из Simulation.events[0..eventCount). */
export const EV = {
  Spawn: 1, // x,z — точка спавна, id = enemy uid
  Shot: 2, // x,z — позиция башни, v = угол, id = tower uid
  Pulse: 3, // x,z центр, v = радиус (звуковое кольцо)
  Cone: 4, // x,z башня, v = направление, w = дальность, id = tower uid
  Explosion: 5, // x,z центр, v = радиус
  Hit: 6, // x,z цель, v = урон, id = enemy uid
  Kill: 7, // x,z, v = награда, id = enemy uid, w = 1 если босс
  Leak: 8, // x,z, v = урон базе
  Heal: 9, // x,z, v = радиус
  StunPulse: 10, // x,z, v = радиус (электро-импульс врага)
  TowerStun: 11, // x,z башня, v = длительность, id = tower uid
  WaveStart: 12, // v = номер волны
  WaveClear: 13, // v = номер волны, w = бонус Cash
  Cash: 14, // x,z, v = сумма (ферма)
  Place: 15, // x,z, id = tower uid
  Upgrade: 16, // x,z, v = новый уровень, id = tower uid
  Sell: 17, // x,z, v = возврат
  GameOver: 18,
  Victory: 19,
} as const;

export interface SimEvent {
  kind: number;
  x: number;
  z: number;
  v: number;
  w: number;
  id: number;
}

/** Виды снарядов для рендера. */
export const PK = { Bullet: 0, Rocket: 1, Burst: 2 } as const;

export class Enemy {
  uid = 0;
  typeId: EnemyId = 'basic';
  def!: EnemyDef;
  wave = 0;
  hp = 0;
  maxHp = 0;
  dist = 0;
  speedMul = 1;
  x = 0;
  z = 0;
  /** Позиция предыдущего тика — для интерполяции рендера. */
  px = 0;
  pz = 0;
  heading = 0;
  slow = 0;
  slowTimer = 0;
  burnDps = 0;
  burnTimer = 0;
  burnTower: Tower | null = null;
  clock = 0;
  healClock = 0;
  stunClock = 0;
  dashing = false;
  /** Вспышка попадания 0..1 (рендер: белое мерцание через instanceColor). Затухает в CombatSystem. */
  hitFlash = 0;
}

export class Tower {
  uid = 0;
  unitId!: UnitId;
  unit!: UnitDef;
  level = 1;
  x = 0;
  z = 0;
  mode: TargetMode = 'first';
  /** Базовый поворот башни при установке (рад). */
  facing = 0;
  totalDamage = 0;
  invested = 0;
  cd = 0;
  stunLeft = 0;
  /** Угол прицеливания вокруг Y: atan2(dx, dz). */
  aim = 0;
  /** Время симуляции последнего выстрела (для анимаций отдачи). */
  lastFire = -100;
  beamEnemy: Enemy | null = null;
  beamUid = 0;
  beamTime = 0;
  beamAccum = 0;
  beamClock = 0;
  farmTimer = 0;
  earned = 0;

  get stats(): LevelStats {
    return this.unit.levels[this.level - 1];
  }
}

export class Projectile {
  kind: number = PK.Bullet;
  x = 0;
  z = 0;
  px = 0;
  pz = 0;
  /** Последняя известная позиция цели. */
  tx = 0;
  tz = 0;
  /** Высота старта (для дуги/рендера). */
  y0 = 1;
  targetUid = 0;
  target: Enemy | null = null;
  speed = 0;
  damage = 0;
  splash = 0;
  source: Tower | null = null;
}
