/** Ранги игрока по Total Damage: пороги, награды и пассивные бонусы (чистые данные, без React/Three). */
import type { UnitId } from '../types';

export interface RankReward {
  coins?: number;
  gems?: number;
  unitId?: UnitId;
}

export interface RankDef {
  name: string;
  /** Нижняя граница Total Damage. */
  from: number;
  /** Бонус к стартовому Cash матча, %. */
  cashPct: number;
  /** Бонус к удаче в Summon, %. */
  luckPct: number;
  bonus: string;
  /** Награда за получение ранга. */
  reward: RankReward;
}

const row = (name: string, from: number, cashPct: number, luckPct: number, reward: RankReward): RankDef => ({
  name,
  from,
  cashPct,
  luckPct,
  bonus: luckPct === 0 ? `+${cashPct}% Cash` : `+${cashPct}% Cash, +${luckPct}% Luck`,
  reward,
});

export const RANKS: RankDef[] = [
  row('Starter', 100_000, 5, 0, { coins: 100 }),
  row('Newbie', 2_500_000, 8, 0, { coins: 200, gems: 5 }),
  row('Noob', 10_000_000, 10, 5, { coins: 600, gems: 10 }),
  row('Average', 50_000_000, 12, 10, { gems: 15, unitId: 'laser_cameraman' }),
  row('Advanced', 100_000_000, 15, 12, { gems: 20, unitId: 'titan_speakerman' }),
  row('Pro', 250_000_000, 18, 15, { gems: 25, unitId: 'tv_woman' }),
  row('Expert', 1_000_000_000, 22, 18, { gems: 30, unitId: 'titan_cameraman' }),
  row('Master', 2_000_000_000, 26, 22, { coins: 2000, gems: 50 }),
  row('Elite', 6_000_000_000, 32, 26, { coins: 5000, gems: 100 }),
  row('Grandmaster', 10_000_000_000, 40, 35, { coins: 10000, gems: 250 }),
];

/** Индекс достигнутого ранга для Total Damage; -1, если порог первого ранга ещё не пройден. */
export function rankIndexFor(totalDamage: number): number {
  let index = -1;
  for (let i = 0; i < RANKS.length; i++) if (totalDamage >= RANKS[i].from) index = i;
  return index;
}

export interface RankProgress {
  /** Индекс текущего ранга (-1 = ранга ещё нет). */
  index: number;
  current: RankDef | null;
  /** Следующий ранг; null на максимальном. */
  next: RankDef | null;
  /** Прогресс к следующему рангу, 0..100. */
  percent: number;
}

export function rankProgress(totalDamage: number): RankProgress {
  const index = rankIndexFor(totalDamage);
  if (index < 0) {
    return {
      index: -1,
      current: null,
      next: RANKS[0],
      percent: Math.floor((totalDamage / RANKS[0].from) * 100),
    };
  }
  const current = RANKS[index];
  const next = index + 1 < RANKS.length ? RANKS[index + 1] : null;
  const percent = next ? Math.floor(((totalDamage - current.from) / (next.from - current.from)) * 100) : 100;
  return { index, current, next, percent };
}

export interface RankBonus {
  /** Множитель стартового Cash (1.1 = +10%). */
  cashMul: number;
  /** Множитель удачи в Summon (1.1 = +10%). */
  luckMul: number;
}

export function rankBonus(totalDamage: number): RankBonus {
  const index = rankIndexFor(totalDamage);
  if (index < 0) return { cashMul: 1, luckMul: 1 };
  const r = RANKS[index];
  return { cashMul: 1 + r.cashPct / 100, luckMul: 1 + r.luckPct / 100 };
}
