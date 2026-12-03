/** Ранг игрока для HUD: считается по stats.totalDamage (таблица рангов и пороги — core/data/ranks.ts). */
import { RANKS, rankProgress } from '../core/data/ranks';

export { RANKS };
export type { RankDef } from '../core/data/ranks';

export interface RankView {
  /** Название текущего ранга; «Без ранга», пока не пройден порог Starter. */
  name: string;
  next: string | null;
  /** 0..100 */
  percent: number;
  totalDamage: number;
  /** Урона до следующего ранга (0 на максимальном). */
  toNext: number;
  /** Индекс текущего ранга (-1 = ранга ещё нет). */
  index: number;
}

export function computeRank(totalDamage: number): RankView {
  const p = rankProgress(totalDamage);
  return {
    name: p.current ? p.current.name : 'Без ранга',
    next: p.next ? p.next.name : null,
    percent: Math.max(0, Math.min(100, p.percent)),
    totalDamage,
    toNext: p.next ? Math.max(0, p.next.from - totalDamage) : 0,
    index: p.index,
  };
}
