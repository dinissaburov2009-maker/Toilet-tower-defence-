import { create } from 'zustand';
import { UNITS, UNIT_IDS, LOADOUT_SLOTS, PITY_GODLY, PITY_MYTHIC, RARITY_CHANCE, STARTER_UNITS, unitsByRarity } from '../core/data/units';
import { MAP_IDS } from '../core/data/maps';
import type { Difficulty, MapId, Rarity, UnitId } from '../core/types';
import { loadJSON, saveJSON } from './storage';

/** Мета-профиль: валюта, коллекция, колода, прогресс, промокоды, настройки. */

export type GraphicsLevel = 'high' | 'medium' | 'low';

export const SUMMON_COST = 100;
export const SUMMON_COST_X10 = 900;

export type CrateKind = 'basic' | 'mythic';

export interface CrateDef {
  name: string;
  currency: 'coins' | 'gems';
  cost: number;
  /** Цена за 10 штук (скидка 10%). */
  cost10: number;
  chance: Record<Rarity, number>;
}

/** Ящики Summon. Basic — монеты, обычные шансы; Mythic — гемы, повышенный шанс Epic+. */
export const CRATES: Record<CrateKind, CrateDef> = {
  basic: { name: 'Basic Crate', currency: 'coins', cost: 100, cost10: 900, chance: RARITY_CHANCE },
  mythic: {
    name: 'Mythic Crate',
    currency: 'gems',
    cost: 100,
    cost10: 900,
    chance: { basic: 10, rare: 25, epic: 38, mythic: 22, godly: 5 },
  },
};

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
  /** Монеты, выданные за дубликат (0 для новых). */
  refund: number;
}

export interface Pity {
  mythic: number;
  godly: number;
}

export interface MatchRewardInfo {
  coins: number;
  gems: number;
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
  summon(count: 1 | 10, rng?: () => number, crate?: CrateKind): SummonResult[] | null;
  /** Продать юнитов из коллекции (не стартовых и не в колоде). Возвращает полученные монеты. */
  sellUnits(ids: UnitId[]): number;
  /** Очистить колоду. */
  clearLoadout(): void;
  redeemCode(raw: string): { ok: boolean; reason?: 'unknown' | 'used' | 'empty'; reward?: PromoReward };
  claimDaily(): DailyInfo;
  applyMatchResult(map: MapId, diff: Difficulty, won: boolean, wave: number, coins: number, gems: number): MatchRewardInfo;
  setGraphics(g: GraphicsLevel): void;
  setVolume(v: number): void;
  setMuted(m: boolean): void;
  setShowFps(v: boolean): void;
  resetProfile(): void;
}

export type MetaState = ProfileData & MetaActions;

const SAVE_KEY = 'ttd_profile_v1';
const VERSION = 1;

interface SavedBlob {
  v: number;
  data: Partial<ProfileData>;
}

function defaults(): ProfileData {
  return {
    coins: START_COINS,
    gems: START_GEMS,
    owned: [...STARTER_UNITS],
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
  };
}

const isUnitId = (x: unknown): x is UnitId => typeof x === 'string' && (UNIT_IDS as string[]).includes(x);
const num = (x: unknown, d: number, min = 0): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(min, x) : d);

/** Проверяет и чинит данные из хранилища (старые версии, порча, ручные правки). */
function sanitize(raw: Partial<ProfileData> | undefined): ProfileData {
  const d = defaults();
  if (!raw || typeof raw !== 'object') return d;

  const owned = Array.isArray(raw.owned) ? raw.owned.filter(isUnitId) : [];
  for (const s of STARTER_UNITS) if (!owned.includes(s)) owned.push(s);
  const ownedSet = Array.from(new Set(owned));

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
  };
}

function load(): ProfileData {
  const blob = loadJSON<SavedBlob>(SAVE_KEY);
  if (!blob || typeof blob !== 'object' || blob.v !== VERSION) return defaults();
  return sanitize(blob.data);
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
    const cost = count === 10 ? def.cost10 : def.cost;
    if ((def.currency === 'coins' ? s.coins : s.gems) < cost) return null;
    const pity: Pity = { ...s.pity };
    const owned = [...s.owned];
    const out: SummonResult[] = [];
    let coins = s.coins - (def.currency === 'coins' ? cost : 0);
    for (let i = 0; i < count; i++) {
      const rarity = rollRarity(pity, rng, def.chance);
      const unitId = pickUnit(rarity, rng);
      pity.mythic = rarity === 'mythic' || rarity === 'godly' ? 0 : pity.mythic + 1;
      pity.godly = rarity === 'godly' ? 0 : pity.godly + 1;
      const isNew = !owned.includes(unitId);
      let refund = 0;
      if (isNew) owned.push(unitId);
      else {
        refund = DUPLICATE_COINS[UNITS[unitId].rarity];
        coins += refund;
      }
      out.push({ unitId, rarity, isNew, refund });
    }
    set({ gems: s.gems - (def.currency === 'gems' ? cost : 0), coins, owned, pity });
    return out;
  },

  sellUnits: (ids) => {
    const s = get();
    const sell = Array.from(new Set(ids)).filter(
      (id) => s.owned.includes(id) && !s.loadout.includes(id) && !STARTER_UNITS.includes(id),
    );
    if (sell.length === 0) return 0;
    let gain = 0;
    for (const id of sell) gain += sellPrice(id);
    set({ coins: s.coins + gain, owned: s.owned.filter((u) => !sell.includes(u)) });
    return gain;
  },

  clearLoadout: () => set({ loadout: [] }),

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

  applyMatchResult: (map, diff, won, wave, coins, gems) => {
    const s = get();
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
    set({ coins: s.coins + coins, gems: s.gems + gems, cleared, bestEndless });
    const unlockedMap = MAP_IDS.find((m) => !wasUnlocked.has(m) && get().isMapUnlocked(m)) ?? null;
    return { coins, gems, unlockedMap, newBestWave };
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
  };
}

// Автосохранение при каждом изменении профиля.
useMetaStore.subscribe((s) => {
  const blob: SavedBlob = { v: VERSION, data: snapshot(s) };
  saveJSON(SAVE_KEY, blob);
});
