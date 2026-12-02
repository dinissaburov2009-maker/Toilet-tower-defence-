/** Ранги игрока: пороги XP и пассивные бонусы (чистые данные, без React/Three). */

export interface RankDef {
  name: string;
  /** Нижняя граница XP. */
  from: number;
  /** Бонус к стартовому Cash матча, %. */
  cashPct: number;
  /** Бонус к шансу Epic+ в Summon, %. */
  luckPct: number;
  bonus: string;
}

const row = (name: string, from: number, cashPct: number, luckPct: number): RankDef => ({
  name,
  from,
  cashPct,
  luckPct,
  bonus:
    cashPct === 0 && luckPct === 0
      ? 'Без бонусов'
      : luckPct === 0
        ? `+${cashPct}% стартового Cash`
        : `+${cashPct}% стартового Cash, +${luckPct}% удачи`,
});

export const RANKS: RankDef[] = [
  row('Newbie', 0, 0, 0),
  row('Amateur', 40, 5, 0),
  row('Average', 120, 10, 0),
  row('Advanced', 260, 15, 5),
  row('Pro', 460, 20, 10),
  row('Master', 720, 25, 15),
  row('Titan', 1050, 30, 20),
  row('Godly', 1500, 40, 30),
];

/** Индекс ранга для данного XP. */
export function rankIndexFor(xp: number): number {
  let index = 0;
  for (let i = 0; i < RANKS.length; i++) if (xp >= RANKS[i].from) index = i;
  return index;
}

export interface RankBonus {
  /** Множитель стартового Cash (1.1 = +10%). */
  cashMul: number;
  /** Множитель шанса Epic+ (1.1 = +10%). */
  luckMul: number;
}

export function rankBonus(xp: number): RankBonus {
  const r = RANKS[rankIndexFor(xp)];
  return { cashMul: 1 + r.cashPct / 100, luckMul: 1 + r.luckPct / 100 };
}

/** XP за матч: убийства + волны + бонус за победу. */
export const WIN_XP = { easy: 30, normal: 60, nightmare: 120, endless: 0 } as const;
export const XP_PER_KILL = 1;
export const XP_PER_WAVE = 3;
