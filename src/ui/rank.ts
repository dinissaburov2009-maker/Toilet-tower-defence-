/** Ранг игрока для HUD: настоящий XP из metaStore v2 (таблица рангов — core/data/ranks.ts). */
import { RANKS, rankIndexFor } from '../core/data/ranks';

export { RANKS };
export type { RankDef } from '../core/data/ranks';

export interface RankView {
  name: string;
  next: string | null;
  /** 0..100 */
  percent: number;
  xp: number;
  /** XP до следующего ранга (0 на максимальном). */
  toNext: number;
  index: number;
}

export function computeRank(xp: number): RankView {
  const index = rankIndexFor(xp);
  const cur = RANKS[index];
  const nxt = RANKS[index + 1] ?? null;
  const percent = nxt ? Math.min(99, Math.floor(((xp - cur.from) / (nxt.from - cur.from)) * 100)) : 100;
  return { name: cur.name, next: nxt ? nxt.name : null, percent, xp, toNext: nxt ? Math.max(0, nxt.from - xp) : 0, index };
}
