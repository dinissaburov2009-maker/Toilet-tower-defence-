import { create } from 'zustand';
import { UNITS, UNIT_IDS, LOADOUT_SLOTS, PITY_GODLY, PITY_MYTHIC, RARITY_CHANCE, STARTER_UNITS, unitsByRarity } from '../core/data/units';
import { MAP_IDS } from '../core/data/maps';
import { WIN_XP, XP_PER_KILL, XP_PER_WAVE, rankBonus, rankIndexFor, RANKS } from '../core/data/ranks';
import { ENEMY_IDS } from '../core/data/enemies';
import { QUESTS, QUEST_IDS, isQuestDone, type BoosterKind, type QuestDef, type QuestInput } from '../core/data/quests';
import type { Difficulty, EnemyId, MapId, Rarity, UnitId } from '../core/types';
import { loadJSON, saveJSON } from './storage';

/** Мета-профиль: валюта, коллекция, колода, прогресс, промокоды, настройки. */

export type GraphicsLevel = 'high' | 'medium' | 'low';

export const SUMMON_COST = 100;
export const SUMMON_COST_X10 = 900;

export type CrateKind = 'basic' | 'mythic' | 'spider' | 'titan';
export type { BoosterKind };

export interface CrateDef {
  name: string;
  currency: 'coins' | 'gems';
  cost: number;
  /** Цена за 10 штук (скидка 10%). */
  cost10: number;
  chance: Record<Rarity, number>;
}

/**
 * Ящики. Basic / Mythic — окно Summon; Spider / Titan — Exclusive Shop (только гемы).
 * Basic — монеты, обычные шансы; Mythic — гемы, повышенный шанс Epic+.
 */
export const CRATES: Record<CrateKind, CrateDef> = {
  basic: { name: 'Basic Crate', currency: 'coins', cost: 100, cost10: 900, chance: RARITY_CHANCE },
  mythic: {
    name: 'Mythic Crate',
    currency: 'gems',
    cost: 100,
    cost10: 900,
    chance: { basic: 10, rare: 25, epic: 38, mythic: 22, godly: 5 },
  },
  spider: {
    name: 'Spider Crate',
    currency: 'gems',
    cost: 150,
    cost10: 1350,
    chance: { basic: 0, rare: 25, epic: 65, mythic: 9, godly: 1 },
  },
  titan: {
    name: 'Titan Crate',
    currency: 'gems',
    cost: 400,
    cost10: 3600,
    chance: { basic: 0, rare: 0, epic: 0, mythic: 85, godly: 15 },
  },
};

export type CrateCount = 1 | 3 | 10;

/** Цена пачки: x3 — скидка 5%, x10 — 10%. */
export const crateCost = (def: CrateDef, count: CrateCount): number =>
  count === 10 ? def.cost10 : count === 3 ? Math.round(def.cost * 3 * 0.95) : def.cost;

/** Умножает шанс Epic+ в mul раз, остальное пересчитано до 100%. */
export function boostChance(c: Record<Rarity, number>, mul: number): Record<Rarity, number> {
  const hiBase = c.epic + c.mythic + c.godly;
  if (hiBase <= 0 || mul === 1) return c;
  const hi = Math.min(100, hiBase * mul);
  const f = hi / hiBase;
  const lo = c.basic + c.rare;
  const k = lo > 0 ? (100 - hi) / lo : 0;
  return { basic: c.basic * k, rare: c.rare * k, epic: c.epic * f, mythic: c.mythic * f, godly: c.godly * f };
}

/** Удача (2x Luck): вдвое больше шанс Epic+. */
export const luckChance = (c: Record<Rarity, number>): Record<Rarity, number> => boostChance(c, 2);

/** Итоговые шансы ящика: бустер 2x Luck и пассивная удача ранга. */
export function effectiveChance(base: Record<Rarity, number>, luckBoost: boolean, xp: number): Record<Rarity, number> {
  return boostChance(base, (luckBoost ? 2 : 1) * rankBonus(xp).luckMul);
}

/** Редкости, для которых доступен Auto Sell. */
export type AutoSellRarity = 'basic' | 'rare' | 'epic';
export const AUTO_SELL_RARITIES: AutoSellRarity[] = ['basic', 'rare', 'epic'];

/** Сколько копий юнита можно продать: стартовые и экипированные оставляют 1 копию. */
export function sellableOf(copies: Partial<Record<UnitId, number>>, loadout: UnitId[], id: UnitId): number {
  const c = copies[id] ?? 0;
  if (c <= 0) return 0;
  const keep = loadout.includes(id) || STARTER_UNITS.includes(id) ? 1 : 0;
  return Math.max(0, c - keep);
}

/** Бустеры: покупаются в Shop, активируются во вкладке Items на 15 минут. */
export const BOOSTER_MINUTES = 15;
export const BOOSTERS: Record<BoosterKind, { name: string; desc: string; coinCost: number; gemCost: number }> = {
  coins: { name: '2x Coins', desc: 'Удваивает монеты за матч и AFK', coinCost: 600, gemCost: 30 },
  luck: { name: '2x Luck', desc: 'Вдвое выше шанс Epic+ в Summon', coinCost: 800, gemCost: 40 },
};
export const BOOSTER_KINDS: BoosterKind[] = ['coins', 'luck'];

/** Цена продажи юнита (в монетах) — как за дубликат. Стартовые юниты не продаются. */
export const sellPrice = (id: UnitId): number => DUPLICATE_COINS[UNITS[id].rarity];
export const START_COINS = 500;
export const START_GEMS = 300;

/** Монеты за дубликат по редкости. */
export const DUPLICATE_COINS: Record<Rarity, number> = {
  basic: 50,
  rare: 150,
  epic: 400,
  mythic: 1500,
  godly: 5000,
};

export interface PromoReward {
  coins: number;
  gems: number;
}

export const PROMO_CODES: Record<string, PromoReward> = {
  PEAK2026: { coins: 0, gems: 500 },
  TITAN: { coins: 1000, gems: 100 },
  SKIBIDI: { coins: 300, gems: 50 },
};

/** Карта, открывающаяся победой на другой карте (Easy и выше). */
export const MAP_UNLOCK: Partial<Record<MapId, MapId>> = { reactor_hq: 'neon_city' };

export interface SummonResult {
  unitId: UnitId;
  rarity: Rarity;
  isNew: boolean;
  /** Монеты, полученные за автопродажу копии (0, если копия сохранена). */
  refund: number;
  /** Копия сразу продана (Auto Sell). */
  sold: boolean;
  /** Сколько копий юнита в коллекции после призыва. */
  copies: number;
}

export interface Pity {
  mythic: number;
  godly: number;
}

/** Накопительная статистика для квестов. */
export interface Stats {
  kills: number;
  wavesCleared: number;
  wins: number;
  summons: number;
}

/** Данные боя, которые матч передаёт в профиль. */
export interface MatchStats {
  kills: number;
  killedTypes: EnemyId[];
}

export interface MatchRewardInfo {
  coins: number;
  gems: number;
  /** XP, начисленный за матч. */
  xp: number;
  /** Название нового ранга, если он вырос, иначе null. */
  rankUp: string | null;
  unlockedMap: MapId | null;
  newBestWave: boolean;
}

export interface DailyInfo {
  ok: boolean;
  coins: number;
  gems: number;
  streak: number;
}

interface ProfileData {
  coins: number;
  gems: number;
  owned: UnitId[];
  /** Экземпляры: сколько копий каждого юнита (у каждого из owned >= 1). */
  copies: Partial<Record<UnitId, number>>;
  /** Автопродажа новых копий при призыве. */
  autoSell: Record<AutoSellRarity, boolean>;
  loadout: UnitId[];
  cleared: Record<string, true>;
  bestEndless: Partial<Record<MapId, number>>;
  pity: Pity;
  redeemed: string[];
  lastDaily: string;
  dailyStreak: number;
  graphics: GraphicsLevel;
  volume: number;
  muted: boolean;
  showFps: boolean;
  stats: Stats;
  /** Забранные квесты (id -> true). */
  questsClaimed: Record<string, true>;
  /** Опыт игрока (ранг — core/data/ranks.ts). */
  xp: number;
  /** Враги, убитые хотя бы раз (открыты в Index). */
  seenEnemies: EnemyId[];
  /** Бустеры в запасе. */
  boosters: Record<BoosterKind, number>;
  /** Когда истекает активный бустер (мс, Date.now()); 0 / в прошлом — не активен. */
  boostUntil: Record<BoosterKind, number>;
}

interface MetaActions {
  isOwned(id: UnitId): boolean;
  isMapUnlocked(id: MapId): boolean;
  isCleared(map: MapId, diff: Difficulty): boolean;
  canClaimDaily(): boolean;
  /** Слот колоды: unitId или null, чтобы очистить. */
  setLoadoutSlot(slot: number, id: UnitId | null): void;
  /** Добавить в первый свободный слот или убрать, если уже в колоде. */
  toggleLoadout(id: UnitId): boolean;
  summon(count: CrateCount, rng?: () => number, crate?: CrateKind): SummonResult[] | null;
  /** Продать копии выбранных юнитов (см. sellableOf). Возвращает полученные монеты. */
  sellUnits(ids: UnitId[]): number;
  copiesOf(id: UnitId): number;
  setAutoSell(rarity: AutoSellRarity, on: boolean): void;
  /** Множитель стартового Cash от ранга (1 = без бонуса). */
  startCashMul(): number;
  /** Очистить колоду. */
  clearLoadout(): void;
  /** Купить бустеры за монеты или гемы. */
  buyBooster(kind: BoosterKind, currency: 'coins' | 'gems', count: number): boolean;
  /** Активировать бустер из запаса (если уже активен — время добавляется). */
  activateBooster(kind: BoosterKind): boolean;
  isBoostActive(kind: BoosterKind): boolean;
  /** Данные для расчёта прогресса квестов. */
  questInput(): QuestInput;
  isQuestClaimed(id: string): boolean;
  /** Забрать награду квеста. */
  claimQuest(id: string): QuestDef | null;
  redeemCode(raw: string): { ok: boolean; reason?: 'unknown' | 'used' | 'empty'; reward?: PromoReward };
  claimDaily(): DailyInfo;
  applyMatchResult(map: MapId, diff: Difficulty, won: boolean, wave: number, coins: number, gems: number, match?: MatchStats): MatchRewardInfo;
  setGraphics(g: GraphicsLevel): void;
  setVolume(v: number): void;
  setMuted(m: boolean): void;
  setShowFps(v: boolean): void;
  resetProfile(): void;
}

export type MetaState = ProfileData & MetaActions;

const SAVE_KEY = 'ttd_profile_v2';
const LEGACY_KEY = 'ttd_profile_v1';
const VERSION = 2;

interface SavedBlob {
  v: number;
  data: Partial<ProfileData>;
}

function defaults(): ProfileData {
  return {
    coins: START_COINS,
    gems: START_GEMS,
    owned: [...STARTER_UNITS],
    copies: Object.fromEntries(STARTER_UNITS.map((u) => [u, 1])) as Partial<Record<UnitId, number>>,
    autoSell: { basic: true, rare: true, epic: true },
    loadout: [...STARTER_UNITS],
    cleared: {},
    bestEndless: {},
    pity: { mythic: 0, godly: 0 },
    redeemed: [],
    lastDaily: '',
    dailyStreak: 0,
    graphics: 'high',
    volume: 0.7,
    muted: false,
    showFps: false,
    stats: { kills: 0, wavesCleared: 0, wins: 0, summons: 0 },
    questsClaimed: {},
    xp: 0,
    seenEnemies: [],
    boosters: { coins: 0, luck: 0 },
    boostUntil: { coins: 0, luck: 0 },
  };
}

const isUnitId = (x: unknown): x is UnitId => typeof x === 'string' && (UNIT_IDS as string[]).includes(x);
const isEnemyId = (x: unknown): x is EnemyId => typeof x === 'string' && (ENEMY_IDS as string[]).includes(x);
function sanitizeClaimed(raw: unknown): Record<string, true> {
  const out: Record<string, true> = {};
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(raw)) if (QUEST_IDS.includes(k)) out[k] = true;
  }
  return out;
}
const num = (x: unknown, d: number, min = 0): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(min, x) : d);

/** Проверяет и чинит данные из хранилища (старые версии, порча, ручные правки). */
function sanitize(raw: Partial<ProfileData> | undefined): ProfileData {
  const d = defaults();
  if (!raw || typeof raw !== 'object') return d;

  const owned = Array.isArray(raw.owned) ? raw.owned.filter(isUnitId) : [];
  for (const s of STARTER_UNITS) if (!owned.includes(s)) owned.push(s);
  const copiesRaw: Partial<Record<UnitId, number>> = raw.copies && typeof raw.copies === 'object' ? raw.copies : {};
  for (const id of UNIT_IDS) if (num(copiesRaw[id], 0) >= 1 && !owned.includes(id)) owned.push(id);
  const ownedSet = Array.from(new Set(owned));
  const copies: Partial<Record<UnitId, number>> = {};
  for (const id of ownedSet) copies[id] = Math.min(9999, Math.max(1, Math.floor(num(copiesRaw[id], 1))));
  const asRaw = raw.autoSell && typeof raw.autoSell === 'object' ? raw.autoSell : undefined;
  const autoSell = {
    basic: asRaw ? asRaw.basic !== false : true,
    rare: asRaw ? asRaw.rare !== false : true,
    epic: asRaw ? asRaw.epic !== false : true,
  };

  const loadoutRaw = Array.isArray(raw.loadout) ? raw.loadout.filter(isUnitId) : d.loadout;
  const loadout = Array.from(new Set(loadoutRaw)).filter((u) => ownedSet.includes(u)).slice(0, LOADOUT_SLOTS);

  const cleared: Record<string, true> = {};
  if (raw.cleared && typeof raw.cleared === 'object') {
    for (const k of Object.keys(raw.cleared)) cleared[k] = true;
  }

  const bestEndless: Partial<Record<MapId, number>> = {};
  if (raw.bestEndless && typeof raw.bestEndless === 'object') {
    for (const m of MAP_IDS) {
      const v = raw.bestEndless[m];
      if (typeof v === 'number' && v > 0) bestEndless[m] = Math.floor(v);
    }
  }

  const g = raw.graphics;
  return {
    coins: Math.floor(num(raw.coins, d.coins)),
    gems: Math.floor(num(raw.gems, d.gems)),
    owned: ownedSet,
    copies,
    autoSell,
    loadout,
    cleared,
    bestEndless,
    pity: {
      mythic: Math.floor(num(raw.pity?.mythic, 0)),
      godly: Math.floor(num(raw.pity?.godly, 0)),
    },
    redeemed: Array.isArray(raw.redeemed) ? raw.redeemed.filter((s): s is string => typeof s === 'string') : [],
    lastDaily: typeof raw.lastDaily === 'string' ? raw.lastDaily : '',
    dailyStreak: Math.floor(num(raw.dailyStreak, 0)),
    graphics: g === 'high' || g === 'medium' || g === 'low' ? g : d.graphics,
    volume: Math.min(1, num(raw.volume, d.volume)),
    muted: raw.muted === true,
    showFps: raw.showFps === true,
    stats: {
      kills: Math.floor(num(raw.stats?.kills, 0)),
      wavesCleared: Math.floor(num(raw.stats?.wavesCleared, 0)),
      wins: Math.floor(num(raw.stats?.wins, 0)),
      summons: Math.floor(num(raw.stats?.summons, 0)),
    },
    questsClaimed: sanitizeClaimed(raw.questsClaimed),
    xp: Math.floor(num(raw.xp, 0)),
    seenEnemies: Array.isArray(raw.seenEnemies) ? Array.from(new Set(raw.seenEnemies.filter(isEnemyId))) : [],
    boosters: {
      coins: Math.floor(num(raw.boosters?.coins, 0)),
      luck: Math.floor(num(raw.boosters?.luck, 0)),
    },
    boostUntil: {
      coins: num(raw.boostUntil?.coins, 0),
      luck: num(raw.boostUntil?.luck, 0),
    },
  };
}

/** Старое сохранение v1: у каждого юнита одна копия; XP = прежний «временный» счёт ранга, чтобы ранг не упал. */
function migrateV1(data: Partial<ProfileData> & { rankXp?: number }): Partial<ProfileData> {
  const owned = Array.isArray(data.owned) ? data.owned.filter(isUnitId) : [];
  let endless = 0;
  if (data.bestEndless && typeof data.bestEndless === 'object') {
    for (const m of MAP_IDS) endless += num(data.bestEndless[m], 0);
  }
  const clearedCount = data.cleared && typeof data.cleared === 'object' ? Object.keys(data.cleared).length : 0;
  const xp = clearedCount * 30 + endless * 6 + new Set(owned).size * 12 + num(data.rankXp, 0);
  return { ...data, xp: Math.floor(xp) };
}

function load(): ProfileData {
  const blob = loadJSON<SavedBlob>(SAVE_KEY);
  if (blob && typeof blob === 'object' && blob.v === VERSION) return sanitize(blob.data);
  // миграция: v1 остаётся в хранилище нетронутым как резервная копия
  const old = loadJSON<{ v: number; data: Partial<ProfileData> & { rankXp?: number } }>(LEGACY_KEY);
  if (old && typeof old === 'object' && old.v === 1 && old.data && typeof old.data === 'object') {
    return sanitize(migrateV1(old.data));
  }
  return defaults();
}

/** Локальная дата YYYY-MM-DD. */
export function dayKey(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function daysBetween(a: string, b: string): number {
  const pa = a.split('-').map(Number);
  const pb = b.split('-').map(Number);
  const ta = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const tb = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round((tb - ta) / 86400000);
}

export function dailyReward(streak: number): PromoReward {
  const s = Math.min(Math.max(streak, 1), 7);
  return { coins: 150 + 50 * s, gems: 20 + 10 * (s - 1) };
}

const RARITY_ORDER: Rarity[] = ['basic', 'rare', 'epic', 'mythic', 'godly'];

function rollRarity(pity: Pity, rng: () => number, chance: Record<Rarity, number>): Rarity {
  if (pity.godly + 1 >= PITY_GODLY) return 'godly';
  if (pity.mythic + 1 >= PITY_MYTHIC) return rng() < 0.2 ? 'godly' : 'mythic';
  let r = rng() * 100;
  for (const rar of RARITY_ORDER) {
    r -= chance[rar];
    if (r < 0) return rar;
  }
  return 'basic';
}

function pickUnit(rarity: Rarity, rng: () => number): UnitId {
  const list = unitsByRarity(rarity);
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

const initial = load();

export const useMetaStore = create<MetaState>()((set, get) => ({
  ...initial,

  isOwned: (id) => get().owned.includes(id),

  isMapUnlocked: (id) => {
    const req = MAP_UNLOCK[id];
    if (!req) return true;
    const c = get().cleared;
    return c[`${req}:easy`] === true || c[`${req}:normal`] === true || c[`${req}:nightmare`] === true;
  },

  isCleared: (map, diff) => get().cleared[`${map}:${diff}`] === true,

  canClaimDaily: () => get().lastDaily !== dayKey(),

  setLoadoutSlot: (slot, id) => {
    if (slot < 0 || slot >= LOADOUT_SLOTS) return;
    const s = get();
    if (id !== null && !s.owned.includes(id)) return;
    // Слоты хранятся компактным списком без дыр и дубликатов.
    const list = s.loadout.filter((u) => u !== id);
    if (id === null) {
      const removed = s.loadout[slot];
      set({ loadout: s.loadout.filter((u) => u !== removed) });
      return;
    }
    list.splice(Math.min(slot, list.length), 0, id);
    set({ loadout: list.slice(0, LOADOUT_SLOTS) });
  },

  toggleLoadout: (id) => {
    const s = get();
    if (!s.owned.includes(id)) return false;
    if (s.loadout.includes(id)) {
      set({ loadout: s.loadout.filter((u) => u !== id) });
      return true;
    }
    if (s.loadout.length >= LOADOUT_SLOTS) return false;
    set({ loadout: [...s.loadout, id] });
    return true;
  },

  summon: (count, rng = Math.random, crate = 'basic') => {
    const s = get();
    const def = CRATES[crate];
    const cost = crateCost(def, count);
    if ((def.currency === 'coins' ? s.coins : s.gems) < cost) return null;
    const chance = effectiveChance(def.chance, s.boostUntil.luck > Date.now(), s.xp);
    const pity: Pity = { ...s.pity };
    const owned = [...s.owned];
    const copies = { ...s.copies };
    const out: SummonResult[] = [];
    let coins = s.coins - (def.currency === 'coins' ? cost : 0);
    for (let i = 0; i < count; i++) {
      const rarity = rollRarity(pity, rng, chance);
      const unitId = pickUnit(rarity, rng);
      pity.mythic = rarity === 'mythic' || rarity === 'godly' ? 0 : pity.mythic + 1;
      pity.godly = rarity === 'godly' ? 0 : pity.godly + 1;
      const isNew = !owned.includes(unitId);
      let refund = 0;
      let sold = false;
      if (isNew) {
        owned.push(unitId);
        copies[unitId] = 1;
      } else if (rarity !== 'mythic' && rarity !== 'godly' && s.autoSell[rarity]) {
        refund = DUPLICATE_COINS[rarity];
        coins += refund;
        sold = true;
      } else {
        copies[unitId] = (copies[unitId] ?? 1) + 1;
      }
      out.push({ unitId, rarity, isNew, refund, sold, copies: copies[unitId] ?? 1 });
    }
    set({
      gems: s.gems - (def.currency === 'gems' ? cost : 0),
      coins,
      owned,
      copies,
      pity,
      stats: { ...s.stats, summons: s.stats.summons + count },
    });
    return out;
  },

  sellUnits: (ids) => {
    const s = get();
    const copies = { ...s.copies };
    let owned = s.owned;
    let gain = 0;
    for (const id of Array.from(new Set(ids))) {
      const n = sellableOf(s.copies, s.loadout, id);
      if (n <= 0) continue;
      gain += sellPrice(id) * n;
      const left = (copies[id] ?? 0) - n;
      if (left > 0) copies[id] = left;
      else {
        delete copies[id];
        owned = owned.filter((u) => u !== id);
      }
    }
    if (gain === 0) return 0;
    set({ coins: s.coins + gain, owned, copies });
    return gain;
  },

  copiesOf: (id) => get().copies[id] ?? 0,

  setAutoSell: (rarity, on) => set({ autoSell: { ...get().autoSell, [rarity]: on } }),

  startCashMul: () => rankBonus(get().xp).cashMul,

  clearLoadout: () => set({ loadout: [] }),

  buyBooster: (kind, currency, count) => {
    const s = get();
    const n = Math.max(1, Math.floor(count));
    const b = BOOSTERS[kind];
    const cost = (currency === 'coins' ? b.coinCost : b.gemCost) * n;
    if ((currency === 'coins' ? s.coins : s.gems) < cost) return false;
    set({
      coins: s.coins - (currency === 'coins' ? cost : 0),
      gems: s.gems - (currency === 'gems' ? cost : 0),
      boosters: { ...s.boosters, [kind]: s.boosters[kind] + n },
    });
    return true;
  },

  activateBooster: (kind) => {
    const s = get();
    if (s.boosters[kind] <= 0) return false;
    const now = Date.now();
    const base = Math.max(now, s.boostUntil[kind]);
    set({
      boosters: { ...s.boosters, [kind]: s.boosters[kind] - 1 },
      boostUntil: { ...s.boostUntil, [kind]: base + BOOSTER_MINUTES * 60000 },
    });
    return true;
  },

  isBoostActive: (kind) => get().boostUntil[kind] > Date.now(),

  questInput: () => {
    const s = get();
    let endless = 0;
    for (const m of MAP_IDS) endless = Math.max(endless, s.bestEndless[m] ?? 0);
    return {
      kills: s.stats.kills,
      waves: s.stats.wavesCleared,
      wins: s.stats.wins,
      summons: s.stats.summons,
      endless,
      units: s.owned.length,
    };
  },

  isQuestClaimed: (id) => get().questsClaimed[id] === true,

  claimQuest: (id) => {
    const s = get();
    const q = QUESTS.find((x) => x.id === id);
    if (!q || s.questsClaimed[id] || !isQuestDone(q, s.questInput())) return null;
    const r = q.reward;
    const patch: Partial<ProfileData> = {
      coins: s.coins + (r.coins ?? 0),
      gems: s.gems + (r.gems ?? 0),
      xp: s.xp + (r.xp ?? 0),
      questsClaimed: { ...s.questsClaimed, [id]: true },
    };
    if (r.booster) patch.boosters = { ...s.boosters, [r.booster.kind]: s.boosters[r.booster.kind] + r.booster.count };
    set(patch);
    return q;
  },

  redeemCode: (raw) => {
    const code = raw.trim().toUpperCase();
    if (!code) return { ok: false, reason: 'empty' };
    const reward = PROMO_CODES[code];
    if (!reward) return { ok: false, reason: 'unknown' };
    const s = get();
    if (s.redeemed.includes(code)) return { ok: false, reason: 'used' };
    set({ coins: s.coins + reward.coins, gems: s.gems + reward.gems, redeemed: [...s.redeemed, code] });
    return { ok: true, reward };
  },

  claimDaily: () => {
    const s = get();
    const today = dayKey();
    if (s.lastDaily === today) return { ok: false, coins: 0, gems: 0, streak: s.dailyStreak };
    const streak = s.lastDaily && daysBetween(s.lastDaily, today) === 1 ? s.dailyStreak + 1 : 1;
    const r = dailyReward(streak);
    set({ coins: s.coins + r.coins, gems: s.gems + r.gems, lastDaily: today, dailyStreak: streak });
    return { ok: true, coins: r.coins, gems: r.gems, streak };
  },

  applyMatchResult: (map, diff, won, wave, baseCoins, gems, match) => {
    const s = get();
    const coins = s.boostUntil.coins > Date.now() ? baseCoins * 2 : baseCoins;
    const wasUnlocked = new Set(MAP_IDS.filter((m) => s.isMapUnlocked(m)));
    const cleared = { ...s.cleared };
    if (won && diff !== 'endless') cleared[`${map}:${diff}`] = true;
    const bestEndless = { ...s.bestEndless };
    let newBestWave = false;
    if (diff === 'endless') {
      const cleanWave = Math.max(0, wave - 1);
      if (cleanWave > (bestEndless[map] ?? 0)) {
        bestEndless[map] = cleanWave;
        newBestWave = true;
      }
    }
    const wavesDone = won ? wave : Math.max(0, wave - 1);
    const xp = Math.floor((match?.kills ?? 0) * XP_PER_KILL + wavesDone * XP_PER_WAVE + (won ? WIN_XP[diff] : 0));
    const rankBefore = rankIndexFor(s.xp);
    const rankAfter = rankIndexFor(s.xp + xp);
    const seen = match ? Array.from(new Set([...s.seenEnemies, ...match.killedTypes])) : s.seenEnemies;
    set({
      coins: s.coins + coins,
      gems: s.gems + gems,
      cleared,
      bestEndless,
      seenEnemies: seen,
      xp: s.xp + xp,
      stats: {
        ...s.stats,
        kills: s.stats.kills + (match?.kills ?? 0),
        wavesCleared: s.stats.wavesCleared + wavesDone,
        wins: s.stats.wins + (won ? 1 : 0),
      },
    });
    const unlockedMap = MAP_IDS.find((m) => !wasUnlocked.has(m) && get().isMapUnlocked(m)) ?? null;
    return { coins, gems, xp, rankUp: rankAfter > rankBefore ? RANKS[rankAfter].name : null, unlockedMap, newBestWave };
  },

  setGraphics: (g) => set({ graphics: g }),
  setVolume: (v) => set({ volume: Math.min(1, Math.max(0, v)) }),
  setMuted: (m) => set({ muted: m }),
  setShowFps: (v) => set({ showFps: v }),

  resetProfile: () => set(defaults()),
}));

function snapshot(s: MetaState): ProfileData {
  return {
    coins: s.coins,
    gems: s.gems,
    owned: s.owned,
    copies: s.copies,
    autoSell: s.autoSell,
    loadout: s.loadout,
    cleared: s.cleared,
    bestEndless: s.bestEndless,
    pity: s.pity,
    redeemed: s.redeemed,
    lastDaily: s.lastDaily,
    dailyStreak: s.dailyStreak,
    graphics: s.graphics,
    volume: s.volume,
    muted: s.muted,
    showFps: s.showFps,
    stats: s.stats,
    questsClaimed: s.questsClaimed,
    xp: s.xp,
    seenEnemies: s.seenEnemies,
    boosters: s.boosters,
    boostUntil: s.boostUntil,
  };
}

// Автосохранение при каждом изменении профиля.
useMetaStore.subscribe((s) => {
  const blob: SavedBlob = { v: VERSION, data: snapshot(s) };
  saveJSON(SAVE_KEY, blob);
});
