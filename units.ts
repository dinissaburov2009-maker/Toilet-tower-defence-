import type { LevelStats, Rarity, UnitDef, UnitId } from '../types';

/** Базовый уровень с нулевыми значениями; переопределяем только нужное. */
const BASE: LevelStats = {
  upgradeCost: 0,
  damage: 0,
  cooldown: 1,
  range: 8,
  splash: 0,
  slow: 0,
  slowDur: 0,
  burnDps: 0,
  burnDur: 0,
  projectileSpeed: 0,
  shots: 1,
  beamMaxMul: 1,
  waveIncome: 0,
  tickIncome: 0,
  coneHalfAngle: 0,
};

const lv = (o: Partial<LevelStats>): LevelStats => ({ ...BASE, ...o });

export const UNITS: Record<UnitId, UnitDef> = {
  cameraman: {
    id: 'cameraman',
    name: 'Cameraman',
    rarity: 'basic',
    role: 'Базовый стрелок',
    attack: 'bullet',
    placeCost: 200,
    limit: 0,
    height: 2.6,
    levels: [
      lv({ damage: 14, cooldown: 0.8, range: 9, projectileSpeed: 40 }),
      lv({ upgradeCost: 250, damage: 24, cooldown: 0.7, range: 9.6, projectileSpeed: 42 }),
      lv({ upgradeCost: 550, damage: 38, cooldown: 0.55, range: 10.2, projectileSpeed: 45 }),
      lv({ upgradeCost: 1100, damage: 46, cooldown: 0.5, range: 10.8, projectileSpeed: 48, shots: 2 }),
      lv({ upgradeCost: 2200, damage: 70, cooldown: 0.4, range: 11.5, projectileSpeed: 52, shots: 2 }),
    ],
  },
  speakerman: {
    id: 'speakerman',
    name: 'Speakerman',
    rarity: 'rare',
    role: 'AoE + замедление',
    attack: 'pulse',
    placeCost: 350,
    limit: 0,
    height: 2.7,
    levels: [
      lv({ damage: 18, cooldown: 1.6, range: 6.5, splash: 6.5, slow: 0.25, slowDur: 1.6 }),
      lv({ upgradeCost: 350, damage: 30, cooldown: 1.5, range: 7, splash: 7, slow: 0.3, slowDur: 1.8 }),
      lv({ upgradeCost: 750, damage: 48, cooldown: 1.4, range: 7.6, splash: 7.6, slow: 0.38, slowDur: 2 }),
      lv({ upgradeCost: 1500, damage: 78, cooldown: 1.25, range: 8.2, splash: 8.2, slow: 0.45, slowDur: 2.2 }),
      lv({ upgradeCost: 3000, damage: 125, cooldown: 1.1, range: 9, splash: 9, slow: 0.55, slowDur: 2.5 }),
    ],
  },
  tvman: {
    id: 'tvman',
    name: 'TV Man',
    rarity: 'epic',
    role: 'Гипно-конус: поджог + замедление',
    attack: 'cone',
    placeCost: 600,
    limit: 0,
    height: 2.8,
    levels: [
      lv({ damage: 10, cooldown: 1.4, range: 8, slow: 0.4, slowDur: 1.5, burnDps: 14, burnDur: 3, coneHalfAngle: 0.5 }),
      lv({ upgradeCost: 550, damage: 18, cooldown: 1.3, range: 8.5, slow: 0.45, slowDur: 1.6, burnDps: 26, burnDur: 3.2, coneHalfAngle: 0.55 }),
      lv({ upgradeCost: 1100, damage: 30, cooldown: 1.2, range: 9, slow: 0.5, slowDur: 1.8, burnDps: 46, burnDur: 3.5, coneHalfAngle: 0.62 }),
      lv({ upgradeCost: 2200, damage: 48, cooldown: 1.1, range: 9.6, slow: 0.58, slowDur: 2, burnDps: 80, burnDur: 3.8, coneHalfAngle: 0.7 }),
      lv({ upgradeCost: 4200, damage: 80, cooldown: 1, range: 10.4, slow: 0.65, slowDur: 2.2, burnDps: 140, burnDur: 4, coneHalfAngle: 0.8 }),
    ],
  },
  laser_cameraman: {
    id: 'laser_cameraman',
    name: 'Laser Cameraman',
    rarity: 'epic',
    role: 'Одиночный DPS с разгоном',
    attack: 'beam',
    placeCost: 750,
    limit: 0,
    height: 2.8,
    levels: [
      lv({ damage: 28, cooldown: 0.1, range: 10, beamMaxMul: 3 }),
      lv({ upgradeCost: 650, damage: 46, cooldown: 0.1, range: 10.6, beamMaxMul: 3.5 }),
      lv({ upgradeCost: 1300, damage: 74, cooldown: 0.1, range: 11.2, beamMaxMul: 4 }),
      lv({ upgradeCost: 2600, damage: 118, cooldown: 0.1, range: 12, beamMaxMul: 4.6 }),
      lv({ upgradeCost: 5000, damage: 190, cooldown: 0.1, range: 13, beamMaxMul: 5.5 }),
    ],
  },
  rocket_cameraman: {
    id: 'rocket_cameraman',
    name: 'Rocket Cameraman',
    rarity: 'epic',
    role: 'Тяжёлый сплэш',
    attack: 'rocket',
    placeCost: 900,
    limit: 0,
    height: 2.9,
    levels: [
      lv({ damage: 90, cooldown: 2.4, range: 11, splash: 3, projectileSpeed: 16 }),
      lv({ upgradeCost: 750, damage: 150, cooldown: 2.2, range: 11.6, splash: 3.3, projectileSpeed: 17 }),
      lv({ upgradeCost: 1500, damage: 240, cooldown: 2, range: 12.2, splash: 3.6, projectileSpeed: 18 }),
      lv({ upgradeCost: 3000, damage: 380, cooldown: 1.8, range: 13, splash: 4, projectileSpeed: 19, shots: 2 }),
      lv({ upgradeCost: 5800, damage: 600, cooldown: 1.6, range: 14, splash: 4.5, projectileSpeed: 20, shots: 2 }),
    ],
  },
  scientist: {
    id: 'scientist',
    name: 'Scientist Cameraman',
    rarity: 'rare',
    role: 'Ферма Cash (лимит 3)',
    attack: 'farm',
    placeCost: 400,
    limit: 3,
    height: 2.5,
    levels: [
      lv({ waveIncome: 120, tickIncome: 4, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 400, waveIncome: 220, tickIncome: 8, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 850, waveIncome: 380, tickIncome: 14, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 1700, waveIncome: 650, tickIncome: 24, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 3400, waveIncome: 1100, tickIncome: 40, cooldown: 5, range: 0 }),
    ],
  },
  titan_speakerman: {
    id: 'titan_speakerman',
    name: 'Titan Speakerman',
    rarity: 'mythic',
    role: 'Быстрый splash-обстрел',
    attack: 'burst',
    placeCost: 1800,
    limit: 0,
    height: 4.6,
    levels: [
      lv({ damage: 55, cooldown: 0.45, range: 11, splash: 2.2, projectileSpeed: 30, shots: 2 }),
      lv({ upgradeCost: 1500, damage: 90, cooldown: 0.42, range: 11.6, splash: 2.4, projectileSpeed: 32, shots: 2 }),
      lv({ upgradeCost: 3000, damage: 145, cooldown: 0.38, range: 12.2, splash: 2.7, projectileSpeed: 34, shots: 2 }),
      lv({ upgradeCost: 5800, damage: 230, cooldown: 0.34, range: 13, splash: 3, projectileSpeed: 36, shots: 3 }),
      lv({ upgradeCost: 10500, damage: 370, cooldown: 0.3, range: 14, splash: 3.4, projectileSpeed: 38, shots: 3 }),
    ],
  },
  titan_cameraman: {
    id: 'titan_cameraman',
    name: 'Titan Cameraman',
    rarity: 'godly',
    role: 'Флагман: рельсотроны и луч ядра',
    attack: 'beam',
    placeCost: 3500,
    limit: 0,
    height: 5.2,
    levels: [
      lv({ damage: 120, cooldown: 0.1, range: 12, splash: 1.5, beamMaxMul: 4 }),
      lv({ upgradeCost: 2800, damage: 210, cooldown: 0.1, range: 12.8, splash: 1.8, beamMaxMul: 4.5 }),
      lv({ upgradeCost: 5500, damage: 360, cooldown: 0.1, range: 13.6, splash: 2.1, beamMaxMul: 5 }),
      lv({ upgradeCost: 10500, damage: 600, cooldown: 0.1, range: 14.6, splash: 2.5, beamMaxMul: 6 }),
      lv({ upgradeCost: 20000, damage: 1000, cooldown: 0.1, range: 16, splash: 3, beamMaxMul: 7 }),
    ],
  },
};

export const UNIT_IDS = Object.keys(UNITS) as UnitId[];
export const MAX_LEVEL = 5;
export const SELL_REFUND = 0.7;
export const LOADOUT_SLOTS = 5;
export const STARTER_UNITS: UnitId[] = ['cameraman', 'speakerman'];

/** Шансы Summon, % (сумма 100). */
export const RARITY_CHANCE: Record<Rarity, number> = {
  basic: 50,
  rare: 30,
  epic: 15,
  mythic: 4,
  godly: 1,
};
export const PITY_MYTHIC = 50;
export const PITY_GODLY = 150;

export function unitsByRarity(r: Rarity): UnitId[] {
  return UNIT_IDS.filter((id) => UNITS[id].rarity === r);
}

/** Суммарно вложено в башню (размещение + апгрейды до level, 1-based). */
export function totalInvested(id: UnitId, level: number): number {
  const u = UNITS[id];
  let sum = u.placeCost;
  for (let i = 1; i < level; i++) sum += u.levels[i].upgradeCost;
  return sum;
}
