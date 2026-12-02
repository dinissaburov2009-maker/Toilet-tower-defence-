/**
 * Ранг игрока для HUD. Этап 3: ВРЕМЕННЫЙ расчёт по уже сохранённой статистике
 * (пройденные карты, лучшая волна Endless, коллекция). В Этапе 5 заменяется настоящим XP в metaStore v2.
 */

export interface RankDef {
  name: string;
  /** Нижняя граница очков. */
  from: number;
  bonus: string;
}

export const RANKS: RankDef[] = [
  { name: 'Newbie', from: 0, bonus: 'Без бонусов' },
  { name: 'Amateur', from: 40, bonus: '+5% стартового Cash (с Этапа 5)' },
  { name: 'Average', from: 120, bonus: '+10% стартового Cash (с Этапа 5)' },
  { name: 'Advanced', from: 260, bonus: '+15% Cash, +5% удачи (с Этапа 5)' },
  { name: 'Pro', from: 460, bonus: '+20% Cash, +10% удачи (с Этапа 5)' },
  { name: 'Master', from: 720, bonus: '+25% Cash, +15% удачи (с Этапа 5)' },
  { name: 'Titan', from: 1050, bonus: '+30% Cash, +20% удачи (с Этапа 5)' },
  { name: 'Godly', from: 1500, bonus: '+40% Cash, +30% удачи (с Этапа 5)' },
];

export interface RankView {
  name: string;
  next: string | null;
  /** 0..100 */
  percent: number;
  score: number;
  index: number;
}

/** bonusXp — очки ранга из квестов (metaStore.rankXp). */
export function computeRank(clearedCount: number, bestEndlessSum: number, ownedCount: number, bonusXp = 0): RankView {
  const score = clearedCount * 30 + bestEndlessSum * 6 + ownedCount * 12 + bonusXp;
  let index = 0;
  for (let i = 0; i < RANKS.length; i++) if (score >= RANKS[i].from) index = i;
  const cur = RANKS[index];
  const nxt = RANKS[index + 1] ?? null;
  const percent = nxt ? Math.min(99, Math.floor(((score - cur.from) / (nxt.from - cur.from)) * 100)) : 100;
  return { name: cur.name, next: nxt ? nxt.name : null, percent, score, index };
}
