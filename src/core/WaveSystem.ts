import {
  ENDLESS_REWARD_COINS,
  ENDLESS_REWARD_EVERY,
  ENDLESS_REWARD_GEMS,
} from './data/maps';
import type { DifficultyDef, EnemyId, WaveDef, WaveGroup } from './types';

/** Волна, после которой рост HP в конечных режимах замедляется (плавные длинные режимы 35..50). */
const HP_SOFT_CAP_WAVE = 30;
const HP_GROWTH = 1.08;
const HP_GROWTH_LATE = 1.05;
/** Потолок множителя HP в Endless: защита от переполнения double на сотнях волн. */
const HP_MUL_LIMIT = 1e15;
/** Потолки размера групп: пул врагов и событий не раздувается на длинных режимах и в Endless. */
const MAX_BASIC = 120;
const MAX_GLITCH = 60;
const MAX_ARMORED = 45;
const MAX_SUPPORT = 25;

/** Рост HP конечного режима: 8% за волну до 30-й, дальше 5%. */
function finiteHpGrowth(i: number): number {
  if (i <= HP_SOFT_CAP_WAVE) return Math.pow(HP_GROWTH, i - 1);
  return Math.pow(HP_GROWTH, HP_SOFT_CAP_WAVE - 1) * Math.pow(HP_GROWTH_LATE, i - HP_SOFT_CAP_WAVE);
}

/**
 * Детерминированная генерация волны по номеру (с 1) и сложности.
 * Для конечных режимов на последней волне выходит G-Man Boss.
 */
export function generateWave(index: number, diff: DifficultyDef): WaveDef {
  const i = index;
  const endless = diff.waves === 0;
  const groups: WaveGroup[] = [];
  const add = (enemy: EnemyId, count: number, interval: number, delay: number): void => {
    if (count > 0) groups.push({ enemy, count, interval, delay });
  };

  add('basic', Math.min(MAX_BASIC, 6 + Math.floor(i * 1.5)), Math.max(0.15, 0.9 - 0.02 * i), 0);
  if (i >= 3) add('glitch', Math.min(MAX_GLITCH, 3 + Math.floor((i - 3) * 0.8)), Math.max(0.2, 0.7 - 0.01 * i), 4);
  if (i >= 5) add('armored', Math.min(MAX_ARMORED, 2 + Math.floor((i - 5) * 0.6)), 1.4, 6);
  if (i >= 8) add('medic', Math.min(MAX_SUPPORT, 1 + Math.floor((i - 8) / 3)), 2, 8);
  if (i >= 11) add('stun', Math.min(MAX_SUPPORT, 1 + Math.floor((i - 11) / 3)), 2.5, 10);
  if (i % 10 === 0) add('giant', Math.min(MAX_SUPPORT, i / 10), 4, 12);

  if (endless) {
    if (i % 25 === 0) add('gman', Math.min(MAX_SUPPORT, Math.floor(i / 25)), 8, 15);
  } else if (i === diff.waves) {
    add('gman', 1, 1, 15);
  }

  const hpMul = endless ? Math.min(HP_MUL_LIMIT, Math.pow(1.12, i - 1)) : diff.hpMul * finiteHpGrowth(i);
  const speedMul = endless ? Math.min(2, 1 + 0.015 * (i - 1)) : Math.min(1.4, 1 + 0.01 * (i - 1));

  return {
    index: i,
    groups,
    hpMul,
    speedMul,
    clearBonus: Math.round((60 + i * 12) * diff.rewardMul),
  };
}

export function waveEnemyCount(wave: WaveDef): number {
  let n = 0;
  for (let i = 0; i < wave.groups.length; i++) n += wave.groups[i].count;
  return n;
}

/** Награда Endless в мета-валюте за пройденную волну (0/0 если не кратна 5). */
export function endlessReward(wave: number): { coins: number; gems: number } {
  if (wave > 0 && wave % ENDLESS_REWARD_EVERY === 0) {
    const k = wave / ENDLESS_REWARD_EVERY;
    return { coins: ENDLESS_REWARD_COINS * k, gems: ENDLESS_REWARD_GEMS * k };
  }
  return { coins: 0, gems: 0 };
}

export type SpawnCallback = (enemy: EnemyId, hpMul: number, speedMul: number) => void;

/** Выпускает врагов волны по таймингам групп. Без аллокаций в update(). */
export class WaveSpawner {
  private wave: WaveDef | null = null;
  private elapsed = 0;
  private spawned: number[] = [];
  private total = 0;
  private emitted = 0;

  start(wave: WaveDef): void {
    this.wave = wave;
    this.elapsed = 0;
    this.spawned.length = 0;
    for (let i = 0; i < wave.groups.length; i++) this.spawned.push(0);
    this.total = waveEnemyCount(wave);
    this.emitted = 0;
  }

  update(dt: number, emit: SpawnCallback): void {
    const w = this.wave;
    if (!w || this.emitted >= this.total) return;
    this.elapsed += dt;
    for (let g = 0; g < w.groups.length; g++) {
      const grp = w.groups[g];
      while (this.spawned[g] < grp.count && this.elapsed >= grp.delay + this.spawned[g] * grp.interval) {
        this.spawned[g]++;
        this.emitted++;
        emit(grp.enemy, w.hpMul, w.speedMul);
      }
    }
  }

  /** Все враги волны уже вышли на дорогу. */
  get done(): boolean {
    return this.wave === null || this.emitted >= this.total;
  }

  get remainingToSpawn(): number {
    return this.total - this.emitted;
  }

  get currentWave(): number {
    return this.wave ? this.wave.index : 0;
  }
}
