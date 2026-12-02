/** Квесты (чистые данные, без импортов three/react/DOM). Прогресс считается из статистики профиля. */

export type QuestStat = 'kills' | 'waves' | 'wins' | 'summons' | 'endless' | 'units';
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
}

export const QUESTS: QuestDef[] = [
  { id: 'kills_50', title: 'Убей 50 туалетов', stat: 'kills', target: 50, reward: { coins: 300, xp: 10 } },
  { id: 'kills_250', title: 'Убей 250 туалетов', stat: 'kills', target: 250, reward: { gems: 40, xp: 25 } },
  { id: 'kills_1000', title: 'Убей 1000 туалетов', stat: 'kills', target: 1000, reward: { gems: 120, xp: 60, booster: { kind: 'luck', count: 1 } } },
  { id: 'waves_10', title: 'Пройди 10 волн', stat: 'waves', target: 10, reward: { coins: 250, xp: 10 } },
  { id: 'waves_50', title: 'Пройди 50 волн', stat: 'waves', target: 50, reward: { gems: 50, xp: 30 } },
  { id: 'waves_150', title: 'Пройди 150 волн', stat: 'waves', target: 150, reward: { gems: 150, xp: 70, booster: { kind: 'coins', count: 2 } } },
  { id: 'wins_1', title: 'Выиграй первый матч', stat: 'wins', target: 1, reward: { coins: 400, xp: 15 } },
  { id: 'wins_5', title: 'Выиграй 5 матчей', stat: 'wins', target: 5, reward: { gems: 80, xp: 40 } },
  { id: 'wins_15', title: 'Выиграй 15 матчей', stat: 'wins', target: 15, reward: { gems: 200, xp: 90, booster: { kind: 'luck', count: 2 } } },
  { id: 'summons_5', title: 'Сделай 5 призывов', stat: 'summons', target: 5, reward: { coins: 200, xp: 8 } },
  { id: 'summons_25', title: 'Сделай 25 призывов', stat: 'summons', target: 25, reward: { gems: 60, xp: 30 } },
  { id: 'summons_100', title: 'Сделай 100 призывов', stat: 'summons', target: 100, reward: { gems: 200, xp: 80, booster: { kind: 'luck', count: 2 } } },
  { id: 'endless_15', title: 'Дойди до 15 волны в Endless', stat: 'endless', target: 15, reward: { gems: 70, xp: 35 } },
  { id: 'endless_30', title: 'Дойди до 30 волны в Endless', stat: 'endless', target: 30, reward: { gems: 180, xp: 80, booster: { kind: 'coins', count: 3 } } },
  { id: 'units_5', title: 'Собери 5 разных юнитов', stat: 'units', target: 5, reward: { coins: 600, xp: 25 } },
  { id: 'units_8', title: 'Собери всех юнитов', stat: 'units', target: 8, reward: { gems: 250, xp: 100 } },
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
  }
};

export const isQuestDone = (q: QuestDef, input: QuestInput): boolean => questValue(q.stat, input) >= q.target;

export const QUEST_IDS: string[] = QUESTS.map((q) => q.id);
