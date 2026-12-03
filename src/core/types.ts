/** Чистые типы ядра. Никаких импортов three/react/DOM. */

export type Rarity =
  | 'basic'
  | 'uncommon'
  | 'rare'
  | 'epic'
  | 'legendary'
  | 'mythic'
  | 'godly'
  | 'exclusive';
export type Difficulty = 'easy' | 'normal' | 'hard' | 'insane' | 'nightmare' | 'endless';
export type TargetMode = 'first' | 'last' | 'closest' | 'strongest';

export type UnitId =
  | 'cameraman'
  | 'speakerman'
  | 'tvman'
  | 'laser_cameraman'
  | 'rocket_cameraman'
  | 'scientist'
  | 'titan_speakerman'
  | 'titan_cameraman'
  | 'tv_woman'
  | 'pumpkin_farmer';

export type EnemyId = 'basic' | 'glitch' | 'armored' | 'medic' | 'stun' | 'giant' | 'gman';
export type MapId = 'cameraman_hq' | 'toilet_city';

export interface Vec2 {
  x: number;
  z: number;
}

export interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Способ атаки башни. */
export type AttackKind =
  | 'bullet' // быстрый одиночный снаряд
  | 'pulse' // кольцо вокруг башни (AoE + slow)
  | 'cone' // конус гипно-луча (burn + slow)
  | 'beam' // непрерывный луч, урон разгоняется
  | 'rocket' // летящая ракета + взрыв
  | 'burst' // быстрый splash-обстрел
  | 'farm'; // не атакует, приносит Cash

export interface LevelStats {
  /** Цена апгрейда до этого уровня (для уровня 1 — 0, цена размещения лежит в UnitDef). */
  upgradeCost: number;
  damage: number;
  /** Секунд между атаками. */
  cooldown: number;
  range: number;
  /** Радиус сплэша (0 = нет). */
  splash: number;
  /** Доля замедления 0..1 и длительность. */
  slow: number;
  slowDur: number;
  burnDps: number;
  burnDur: number;
  /** Скорость снаряда (ед/с); 0 = мгновенный удар. */
  projectileSpeed: number;
  /** Количество выстрелов за атаку. */
  shots: number;
  /** beam: максимальный множитель урона при удержании. */
  beamMaxMul: number;
  /** farm: Cash в конце волны / тиком. */
  waveIncome: number;
  tickIncome: number;
  /** Половина угла конуса (рад) для 'cone'. */
  coneHalfAngle: number;
}

export interface UnitDef {
  id: UnitId;
  name: string;
  rarity: Rarity;
  role: string;
  attack: AttackKind;
  placeCost: number;
  /** Лимит установок на карту (0 = без лимита). */
  limit: number;
  /** Высота модели (для ModelFactory / призрака). */
  height: number;
  levels: LevelStats[]; // индекс 0 = Lvl 1
}

export interface EnemyDef {
  id: EnemyId;
  name: string;
  hp: number;
  /** Ед/с по дороге. */
  speed: number;
  reward: number;
  /** Урон базе при прорыве. */
  leak: number;
  /** Плоское снижение входящего урона, 0..0.9. */
  armor: number;
  /** Радиус для таргетинга/рендера. */
  radius: number;
  scale: number;
  boss: boolean;
  /** Glitch: рывки. */
  dashEvery: number;
  dashDur: number;
  dashMul: number;
  /** Medic: лечение. */
  healEvery: number;
  healRadius: number;
  healPct: number;
  /** Stun: оглушение башен. */
  stunEvery: number;
  stunRadius: number;
  stunDur: number;
}

export interface WaveGroup {
  enemy: EnemyId;
  count: number;
  /** Секунд между спавнами в группе. */
  interval: number;
  /** Задержка старта группы от начала волны. */
  delay: number;
}

export interface WaveDef {
  index: number; // с 1
  groups: WaveGroup[];
  /** Множитель HP для этой волны (Endless скейлинг). */
  hpMul: number;
  speedMul: number;
  /** Бонус Cash за прохождение волны. */
  clearBonus: number;
}

export interface DifficultyDef {
  id: Difficulty;
  name: string;
  /** Число волн (0 = бесконечно). */
  waves: number;
  hpMul: number;
  startCash: number;
  baseHp: number;
  rewardMul: number;
  /** Награда за победу: монеты и гемы (мета-валюта). */
  winCoins: number;
  winGems: number;
}

export interface MapDef {
  id: MapId;
  name: string;
  path: Vec2[];
  roadHalfWidth: number;
  /** Область, где разрешена застройка. */
  bounds: Rect;
  /** Запрещённые зоны (здания, реакторы, порталы). */
  blocked: Rect[];
  /** Позиция/поворот камеры по умолчанию. */
  cameraTarget: Vec2;
  cameraDistance: number;
}

export type StatusKind = 'slow' | 'burn' | 'stun';
