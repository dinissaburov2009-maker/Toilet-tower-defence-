/** Квесты (чистые данные, без импортов three/react/DOM). Прогресс считается из статистики профиля. */

export type QuestStat = 'kills' | 'waves' | 'wins' | 'summons' | 'endless' | 'units' | 'placed' | 'insaneWins';
export type QuestPeriod = 'daily' | 'weekly';
export type BoosterKind = 'coins' | 'luck';

export interface QuestReward {
  coins?: number;
  gems?: number;
  /** Очки ранга (временный ранг, см. ui/rank.ts). */
  xp?: number;
  booster?: { kind: BoosterKind; count: number };
}

export interface QuestDef {
  id: string;
  title: string;
  period: QuestPeriod;
  stat: QuestStat;
  target: number;
  reward: QuestReward;
}

/** Снимок статистики, из которого считается прогресс квестов. */
export interface QuestInput {
  kills: number;
  waves: number;
  wins: number;
  summons: number;
  /** Лучшая волна Endless среди карт. */
  endless: number;
  /** Сколько разных юнитов открыто. */
  units: number;
  /** Установлено юнитов. */
  placed: number;
  /** Победы на Insane и Nightmare. */
  insaneWins: number;
}

export const QUESTS: QuestDef[] = [
  { id: 'daily_kills', title: 'Убей 500 туалетов', period: 'daily', stat: 'kills', target: 500, reward: { gems: 5 } },
  { id: 'daily_waves', title: 'Пройди 100 волн', period: 'daily', stat: 'waves', target: 100, reward: { gems: 5 } },
  { id: 'daily_wins', title: 'Выиграй 3 матча', period: 'daily', stat: 'wins', target: 3, reward: { gems: 5 } },
  { id: 'weekly_kills', title: 'Убей 5000 туалетов', period: 'weekly', stat: 'kills', target: 5000, reward: { gems: 20 } },
  { id: 'weekly_waves', title: 'Пройди 500 волн', period: 'weekly', stat: 'waves', target: 500, reward: { gems: 20 } },
  { id: 'weekly_insane_wins', title: 'Выиграй матч на Insane или Nightmare', period: 'weekly', stat: 'insaneWins', target: 1, reward: { gems: 20 } },
  { id: 'weekly_placed', title: 'Установи 125 юнитов', period: 'weekly', stat: 'placed', target: 125, reward: { gems: 20 } },
];

export const questValue = (stat: QuestStat, input: QuestInput): number => {
  switch (stat) {
    case 'kills':
      return input.kills;
    case 'waves':
      return input.waves;
    case 'wins':
      return input.wins;
    case 'summons':
      return input.summons;
    case 'endless':
      return input.endless;
    case 'units':
      return input.units;
    case 'placed':
      return input.placed;
    case 'insaneWins':
      return input.insaneWins;
  }
};

export const isQuestDone = (q: QuestDef, input: QuestInput): boolean => questValue(q.stat, input) >= q.target;

export const questsByPeriod = (period: QuestPeriod): QuestDef[] => QUESTS.filter((q) => q.period === period);

export const QUEST_IDS: string[] = QUESTS.map((q) => q.id);
