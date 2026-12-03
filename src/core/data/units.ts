import type { LevelStats, Rarity, TargetMode, UnitDef, UnitId } from '../types';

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
    rarity: 'uncommon',
    role: 'AoE + замедление',
    attack: 'pulse',
    placeCost: 200,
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
    placeCost: 700,
    limit: 0,
    height: 2.8,
    levels: [
      lv({ damage: 90, cooldown: 1, range: 10, slow: 0.4, slowDur: 1.5, burnDps: 14, burnDur: 3, coneHalfAngle: 0.55 }),
      lv({ upgradeCost: 550, damage: 118, cooldown: 0.85, range: 11.2, slow: 0.45, slowDur: 1.6, burnDps: 26, burnDur: 3.2, coneHalfAngle: 0.6 }),
      lv({ upgradeCost: 1100, damage: 145, cooldown: 0.7, range: 12.5, slow: 0.5, slowDur: 1.8, burnDps: 46, burnDur: 3.5, coneHalfAngle: 0.65 }),
      lv({ upgradeCost: 2200, damage: 173, cooldown: 0.6, range: 13.8, slow: 0.58, slowDur: 2, burnDps: 80, burnDur: 3.8, coneHalfAngle: 0.7 }),
      lv({ upgradeCost: 4200, damage: 200, cooldown: 0.5, range: 15, slow: 0.65, slowDur: 2.2, burnDps: 140, burnDur: 4, coneHalfAngle: 0.8 }),
    ],
  },
  laser_cameraman: {
    id: 'laser_cameraman',
    name: 'Laser Cameraman',
    rarity: 'legendary',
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
    rarity: 'rare',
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
  tv_woman: {
    id: 'tv_woman',
    name: 'TV Woman',
    rarity: 'mythic',
    role: 'Гипно-конус: поджог + замедление',
    attack: 'cone',
    placeCost: 700,
    limit: 0,
    height: 2.7,
    levels: [
      lv({ damage: 90, cooldown: 0.9, range: 9, slow: 0.3, slowDur: 1.5, burnDps: 18, burnDur: 3, coneHalfAngle: 0.55 }),
      lv({ upgradeCost: 1000, damage: 200, cooldown: 0.8, range: 11, slow: 0.35, slowDur: 1.7, burnDps: 40, burnDur: 3.2, coneHalfAngle: 0.6 }),
      lv({ upgradeCost: 2300, damage: 340, cooldown: 0.7, range: 12.5, slow: 0.4, slowDur: 1.9, burnDps: 70, burnDur: 3.5, coneHalfAngle: 0.65 }),
      lv({ upgradeCost: 4200, damage: 520, cooldown: 0.6, range: 14, slow: 0.45, slowDur: 2, burnDps: 110, burnDur: 3.8, coneHalfAngle: 0.7 }),
      lv({ upgradeCost: 7500, damage: 800, cooldown: 0.5, range: 15.5, slow: 0.5, slowDur: 2.1, burnDps: 170, burnDur: 4, coneHalfAngle: 0.75 }),
    ],
  },
  titan_speakerman: {
    id: 'titan_speakerman',
    name: 'Titan Speakerman',
    rarity: 'mythic',
    role: 'Быстрый splash-обстрел',
    attack: 'burst',
    placeCost: 1000,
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
    placeCost: 2000,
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
  scientist: {
    id: 'scientist',
    name: 'Scientist Cameraman',
    rarity: 'exclusive',
    role: 'Ферма Cash (лимит 4)',
    attack: 'farm',
    placeCost: 200,
    limit: 4,
    height: 2.5,
    levels: [
      lv({ waveIncome: 100, tickIncome: 3, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 300, waveIncome: 150, tickIncome: 5, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 600, waveIncome: 250, tickIncome: 8, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 1200, waveIncome: 400, tickIncome: 13, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 2400, waveIncome: 600, tickIncome: 20, cooldown: 5, range: 0 }),
    ],
  },
  pumpkin_farmer: {
    id: 'pumpkin_farmer',
    name: 'Pumpkin Farmer',
    rarity: 'exclusive',
    role: 'Ферма Cash (лимит 3)',
    attack: 'farm',
    placeCost: 100,
    limit: 3,
    height: 2,
    levels: [
      lv({ waveIncome: 50, tickIncome: 2, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 300, waveIncome: 100, tickIncome: 3, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 550, waveIncome: 175, tickIncome: 6, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 1000, waveIncome: 275, tickIncome: 9, cooldown: 5, range: 0 }),
      lv({ upgradeCost: 1800, waveIncome: 400, tickIncome: 13, cooldown: 5, range: 0 }),
    ],
  },
};

export const UNIT_IDS = Object.keys(UNITS) as UnitId[];
export const MAX_LEVEL = 5;
/** Продажа возвращает ровно 50% вложенного. */
export const SELL_REFUND = 0.5;
/** Максимум башен на карте. */
export const MAX_TOWERS_ON_MAP = 15;
export const TARGET_MODES: TargetMode[] = ['first', 'last', 'closest', 'strongest'];
export const LOADOUT_SLOTS = 5;
export const STARTER_UNITS: UnitId[] = ['cameraman', 'speakerman'];

/** Порядок редкостей от самой частой к самой редкой. */
export const RARITY_ORDER: Rarity[] = [
  'basic',
  'uncommon',
  'rare',
  'epic',
  'legendary',
  'mythic',
  'godly',
  'exclusive',
];

/** Шансы Basic Crate, % (сумма 100). */
export const RARITY_CHANCE: Record<Rarity, number> = {
  basic: 49.89,
  uncommon: 30,
  rare: 15,
  epic: 4,
  legendary: 1,
  mythic: 0.1,
  godly: 0.01,
  exclusive: 0,
};

/** Шансы Mythic Crate, % (сумма 100). */
export const MYTHIC_CRATE_CHANCE: Record<Rarity, number> = {
  basic: 0,
  uncommon: 0,
  rare: 0,
  epic: 61.1,
  legendary: 30,
  mythic: 8,
  godly: 0.9,
  exclusive: 0,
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

/** Слот табло Summon!: юнит, его редкость и шанс выпадения, %. */
export interface SummonSlot {
  unitId: UnitId;
  rarity: Rarity;
  chance: number;
}

export interface SummonStock {
  basic: SummonSlot[];
  mythic: SummonSlot[];
  /** Секунд до следующей смены ассортимента. */
  resetInSec: number;
}

/** Период смены ассортимента Summon, мс (30 минут). */
export const SUMMON_RESET_MS = 1_800_000;

/** Детерминированный 32-битный хеш пары чисел. */
function hash32(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Слоты крейта: по одному юниту на каждую редкость диапазона, выбор зависит только от периода. */
function buildSlots(
  period: number,
  salt: number,
  from: Rarity,
  to: Rarity,
  chances: Record<Rarity, number>,
): SummonSlot[] {
  const slots: SummonSlot[] = [];
  const start = RARITY_ORDER.indexOf(from);
  const end = RARITY_ORDER.indexOf(to);
  for (let i = start; i <= end; i++) {
    const rarity = RARITY_ORDER[i];
    const pool = unitsByRarity(rarity);
    if (pool.length === 0) continue;
    const unitId = pool[hash32(period, salt * 16 + i) % pool.length];
    slots.push({ unitId, rarity, chance: chances[rarity] });
  }
  return slots;
}

/** Ассортимент Summon! на момент nowMs (мс Unix-эпохи): одинаков для всех игроков в рамках 30-минутного периода. */
export function getSummonStock(nowMs: number): SummonStock {
  const period = Math.floor(nowMs / SUMMON_RESET_MS);
  const into = nowMs - period * SUMMON_RESET_MS;
  return {
    basic: buildSlots(period, 1, 'basic', 'godly', RARITY_CHANCE),
    mythic: buildSlots(period, 2, 'epic', 'godly', MYTHIC_CRATE_CHANCE),
    resetInSec: Math.ceil((SUMMON_RESET_MS - into) / 1000),
  };
}
