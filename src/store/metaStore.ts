import { create } from 'zustand';
import {
  UNITS,
  UNIT_IDS,
  LOADOUT_SLOTS,
  MYTHIC_CRATE_CHANCE,
  PITY_GODLY,
  PITY_MYTHIC,
  RARITY_CHANCE,
  RARITY_ORDER,
  STARTER_UNITS,
  unitsByRarity,
} from '../core/data/units';
import { MAP_IDS } from '../core/data/maps';
import { RANKS, rankBonus, rankIndexFor } from '../core/data/ranks';
import { ENEMY_IDS } from '../core/data/enemies';
import { QUESTS, QUEST_IDS, questValue, type BoosterKind, type QuestDef, type QuestInput, type QuestPeriod } from '../core/data/quests';
import type { Difficulty, EnemyId, MapId, Rarity, UnitId } from '../core/types';
import { getStorageAdapter, loadJSON, saveJSON } from './storage';

/** Мета-профиль: валюта, коллекция (экземпляры юнитов), колода, ранги по Total Damage, прогресс, настройки. */

export type GraphicsLevel = 'high' | 'medium' | 'low';

export const SUMMON_COST = 100;
export const SUMMON_COST_X10 = 900;

export type CrateKind = 'basic' | 'mythic' | 'spider' | 'titan';
export type { BoosterKind };

export interface CrateDef {
  name: string;
  currency: 'coins' | 'gems';
  cost: number;
  /** Цена за 10 штук. */
  cost10: number;
  chance: Record<Rarity, number>;
}

/** Ящики. Basic / Mythic — окно Summon (монеты); Spider / Titan — Exclusive Shop (гемы). */
export const CRATES: Record<CrateKind, CrateDef> = {
  basic: { name: 'Basic Crate', currency: 'coins', cost: 100, cost10: 900, chance: RARITY_CHANCE },
  mythic: { name: 'Mythic Crate', currency: 'coins', cost: 900, cost10: 8100, chance: MYTHIC_CRATE_CHANCE },
  spider: {
    name: 'Exclusive Spider Crate',
    currency: 'gems',
    cost: 100,
    cost10: 1000,
    chance: { basic: 0, uncommon: 0, rare: 90, epic: 9.8, legendary: 0, mythic: 0.2, godly: 0, exclusive: 0 },
  },
  titan: {
    name: 'Injured Titan Crate',
    currency: 'gems',
    cost: 600,
    cost10: 6000,
    chance: { basic: 0, uncommon: 0, rare: 0, epic: 0, legendary: 81, mythic: 15, godly: 3, exclusive: 1 },
  },
};

export type CrateCount = 1 | 3 | 10;

/**
 * Цена пачки. x10 берёт cost10 (Basic 900, Mythic 8100, Spider 1000, Titan 6000), x3 = cost * 3
 * (Spider 300, Titan 1800), x1 = cost.
 */
export const crateCost = (def: CrateDef, count: CrateCount): number => (count === 10 ? def.cost10 : def.cost * count);

const LOW_RARITIES: Rarity[] = ['basic', 'uncommon', 'rare'];
const HIGH_RARITIES: Rarity[] = ['epic', 'legendary', 'mythic', 'godly', 'exclusive'];

function sumChance(c: Record<Rarity, number>, list: Rarity[]): number {
  let sum = 0;
  for (const r of list) sum += c[r];
  return sum;
}

/** Умножает суммарный шанс Epic+ в mul раз, остальное пересчитано до 100%. */
export function boostChance(c: Record<Rarity, number>, mul: number): Record<Rarity, number> {
  const hiBase = sumChance(c, HIGH_RARITIES);
  if (hiBase <= 0 || mul === 1) return c;
  const hi = Math.min(100, hiBase * mul);
  const f = hi / hiBase;
  const lo = sumChance(c, LOW_RARITIES);
  const k = lo > 0 ? (100 - hi) / lo : 0;
  const out: Record<Rarity, number> = { ...c };
  for (const r of LOW_RARITIES) out[r] = c[r] * k;
  for (const r of HIGH_RARITIES) out[r] = c[r] * f;
  return out;
}

/** Удача (2x Luck): вдвое больше шанс Epic+. */
export const luckChance = (c: Record<Rarity, number>): Record<Rarity, number> => boostChance(c, 2);

/** Итоговые шансы ящика: бустер 2x Luck и пассивная удача ранга (по Total Damage). */
export function effectiveChance(base: Record<Rarity, number>, luckBoost: boolean, totalDamage: number): Record<Rarity, number> {
  return boostChance(base, (luckBoost ? 2 : 1) * rankBonus(totalDamage).luckMul);
}

/** Редкости, для которых доступен Auto Sell. */
export type AutoSellRarity = 'basic' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export const AUTO_SELL_RARITIES: AutoSellRarity[] = ['basic', 'uncommon', 'rare', 'epic', 'legendary'];

const isAutoSellRarity = (r: Rarity): r is AutoSellRarity => (AUTO_SELL_RARITIES as Rarity[]).includes(r);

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

export const START_COINS = 500;
export const START_GEMS = 300;

/** Монеты за продажу юнита / автопродажу по редкости. */
export const DUPLICATE_COINS: Record<Rarity, number> = {
  basic: 50,
  uncommon: 100,
  rare: 150,
  epic: 400,
  legendary: 800,
  mythic: 1500,
  godly: 5000,
  exclusive: 2500,
};

/** Цена продажи юнита (в монетах). */
export const sellPrice = (id: UnitId): number => DUPLICATE_COINS[UNITS[id].rarity];

export interface PromoReward {
  coins: number;
  gems: number;
}

export const PROMO_CODES: Record<string, PromoReward> = {
  PEAK2026: { coins: 0, gems: 500 },
  TITAN: { coins: 1000, gems: 100 },
  SKIBIDI: { coins: 300, gems: 50 },
};

/** Обе рабочие карты открыты сразу. */
export const MAP_UNLOCK: Partial<Record<MapId, MapId>> = {};

/** Экземпляр юнита в коллекции. */
export interface UnitInstance {
  uid: string;
  unitId: UnitId;
}

export interface SummonResult {
  unitId: UnitId;
  rarity: Rarity;
  isNew: boolean;
  /** Монеты, полученные за автопродажу (0, если юнит сохранён). */
  refund: number;
  /** Юнит сразу продан (Auto Sell). */
  sold: boolean;
  /** Сколько экземпляров юнита в коллекции после призыва. */
  copies: number;
}

export interface Pity {
  mythic: number;
  godly: number;
}

/** Накопительная статистика для квестов и рангов. */
export interface Stats {
  kills: number;
  wavesCleared: number;
  wins: number;
  summons: number;
  /** Весь нанесённый урон (ранги). */
  totalDamage: number;
  placedUnits: number;
  /** Победы на Insane / Nightmare. */
  insaneWins: number;
  losses: number;
  totalCoins: number;
  totalGems: number;
  totalTrades: number;
  playTimeSec: number;
}

/** Данные боя, которые матч передаёт в профиль. */
export interface MatchStats {
  kills: number;
  killedTypes: EnemyId[];
  totalDamage: number;
  placedUnits: number;
  insaneWin: boolean;
  /** Длительность матча, секунды симуляции. */
  timeSec: number;
}

export interface MatchRewardInfo {
  coins: number;
  gems: number;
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

/** Данные, которые сохраняются на диск (owned и copies считаются из instances). */
/** Снимок статистики на начало периода квестов (прогресс Daily/Weekly = текущая статистика минус снимок). */
export interface QuestBase {
  key: string;
  input: QuestInput;
}

interface SavedProfile {
  coins: number;
  gems: number;
  instances: UnitInstance[];
  /** До 5 uid экипированных экземпляров. */
  loadout: string[];
  nextInstanceUid: number;
  /** Автопродажа призванных юнитов по редкости. */
  autoSell: Record<AutoSellRarity, boolean>;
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
  /** Точка отсчёта Daily/Weekly квестов: ключ периода и снимок статистики на его начало. */
  questBase: Record<QuestPeriod, QuestBase>;
  /** Названия рангов, награда которых уже получена. */
  claimedRanks: string[];
  /** Враги, убитые хотя бы раз (открыты в Index). */
  seenEnemies: EnemyId[];
  boosters: Record<BoosterKind, number>;
  /** Когда истекает активный бустер (мс, Date.now()); 0 / в прошлом — не активен. */
  boostUntil: Record<BoosterKind, number>;
}

interface ProfileData extends SavedProfile {
  /** Уникальные unitId из instances (для старых компонентов). */
  owned: UnitId[];
  /** Сколько экземпляров каждого юнита (производное от instances). */
  copies: Partial<Record<UnitId, number>>;
}

interface MetaActions {
  isOwned(id: UnitId): boolean;
  isMapUnlocked(id: MapId): boolean;
  isCleared(map: MapId, diff: Difficulty): boolean;
  canClaimDaily(): boolean;
  /** unitId экипированных экземпляров в порядке слотов. */
  loadoutUnitIds(): UnitId[];
  copiesOf(id: UnitId): number;
  /** Экипировать экземпляр или снять, если уже в колоде. false — не удалось. */
  toggleLoadoutInstance(uid: string): boolean;
  /** Продать экземпляры. Экипированные и последний юнит коллекции не продаются. Возвращает монеты. */
  sellInstances(uids: string[]): number;
  /** Переходный API: слот колоды по unitId (или null, чтобы очистить слот). */
  setLoadoutSlot(slot: number, id: UnitId | null): void;
  /** Переходный API: экипировать/снять юнита по unitId. */
  toggleLoadout(id: UnitId): boolean;
  /** Переходный API: продать неэкипированные копии юнитов (стартовые оставляют 1 копию). */
  sellUnits(ids: UnitId[]): number;
  summon(count: CrateCount, rng?: () => number, crate?: CrateKind): SummonResult[] | null;
  setAutoSell(rarity: AutoSellRarity, on: boolean): void;
  /** Множитель стартового Cash от ранга (1 = без бонуса). */
  startCashMul(): number;
  /** Забрать награду ранга по названию (по Total Damage). */
  claimRank(name: string): boolean;
  clearLoadout(): void;
  buyBooster(kind: BoosterKind, currency: 'coins' | 'gems', count: number): boolean;
  activateBooster(kind: BoosterKind): boolean;
  isBoostActive(kind: BoosterKind): boolean;
  questInput(): QuestInput;
  /** Если начался новый день/неделя — обнулить прогресс и забранные квесты этого периода. */
  rollQuests(): void;
  /** Прогресс квеста с учётом периода (Daily/Weekly считаются от начала периода). */
  questProgress(q: QuestDef): number;
  isQuestClaimed(id: string): boolean;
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

/** Админ-панель для тестов (Этап 2.3): флаг видимости и экшены накрутки. Флаг не входит в профиль и не сбрасывается «Сбросить прогресс». */
interface AdminApi {
  /** Показывать плавающую кнопку Admin (переключатель в Настройках, ?admin=1 / ?debug=1 в URL). */
  adminEnabled: boolean;
  setAdminEnabled(on: boolean): void;
  adminAddCoins(n: number): void;
  adminAddGems(n: number): void;
  /** Прибавить Total Damage (для мгновенной проверки рангов). */
  adminAddDamage(n: number): void;
  /** По одной копии каждого юнита игры. Возвращает число выданных экземпляров. */
  adminGrantAllUnits(): number;
  /** n случайных юнитов (равновероятно). Возвращает число выданных экземпляров. */
  adminGrantRandomUnits(n: number, rng?: () => number): number;
  /** +n бустеров 2x Coins и +n бустеров 2x Luck в запас. */
  adminGrantBoosters(n: number): void;
  /** Снова разрешить ежедневную награду (серия не меняется). */
  adminResetDaily(): void;
}

export type MetaState = ProfileData & MetaActions & AdminApi;

/** Ключ флага админ-панели в StorageAdapter. */
export const ADMIN_KEY = 'ttd_admin';

/** true, если в URL есть ?admin=1 или ?debug=1 (флаг в хранилище при этом не пишется). */
export function isAdminForcedByUrl(): boolean {
  try {
    const q = new URLSearchParams(window.location.search);
    return q.get('admin') === '1' || q.get('debug') === '1';
  } catch {
    return false;
  }
}

function readAdminEnabled(): boolean {
  return isAdminForcedByUrl() || getStorageAdapter().getItem(ADMIN_KEY) === '1';
}

const SAVE_KEY = 'ttd_profile_v3';
const LEGACY_KEY_V2 = 'ttd_profile_v2';
const LEGACY_KEY_V1 = 'ttd_profile_v1';
const VERSION = 3;

interface SavedBlob {
  v: number;
  data: Partial<SavedProfile>;
}

/** Старые сохранения (v1/v2): юниты как owned/copies, колода — список unitId, ранг по XP. */
interface LegacyProfile {
  coins?: unknown;
  gems?: unknown;
  owned?: unknown;
  copies?: unknown;
  autoSell?: unknown;
  loadout?: unknown;
  cleared?: unknown;
  bestEndless?: unknown;
  pity?: unknown;
  redeemed?: unknown;
  lastDaily?: unknown;
  dailyStreak?: unknown;
  graphics?: unknown;
  volume?: unknown;
  muted?: unknown;
  showFps?: unknown;
  stats?: unknown;
  questsClaimed?: unknown;
  seenEnemies?: unknown;
  boosters?: unknown;
  boostUntil?: unknown;
  rankXp?: unknown;
}

const instanceUid = (n: number): string => `i${n}`;

function makeStarterInstances(): UnitInstance[] {
  return STARTER_UNITS.map((unitId, i) => ({ uid: instanceUid(i + 1), unitId }));
}

function emptyStats(): Stats {
  return {
    kills: 0,
    wavesCleared: 0,
    wins: 0,
    summons: 0,
    totalDamage: 0,
    placedUnits: 0,
    insaneWins: 0,
    losses: 0,
    totalCoins: 0,
    totalGems: 0,
    totalTrades: 0,
    playTimeSec: 0,
  };
}

function derive(instances: UnitInstance[]): { owned: UnitId[]; copies: Partial<Record<UnitId, number>> } {
  const owned: UnitId[] = [];
  const copies: Partial<Record<UnitId, number>> = {};
  for (const inst of instances) {
    if (copies[inst.unitId] === undefined) {
      owned.push(inst.unitId);
      copies[inst.unitId] = 1;
    } else {
      copies[inst.unitId] = (copies[inst.unitId] ?? 0) + 1;
    }
  }
  return { owned, copies };
}

function defaults(): ProfileData {
  const instances = makeStarterInstances();
  return {
    coins: START_COINS,
    gems: START_GEMS,
    instances,
    loadout: instances.map((i) => i.uid),
    nextInstanceUid: instances.length + 1,
    ...derive(instances),
    autoSell: { basic: false, uncommon: false, rare: false, epic: false, legendary: false },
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
    stats: emptyStats(),
    questsClaimed: {},
    questBase: emptyQuestBase(),
    claimedRanks: [],
    seenEnemies: [],
    boosters: { coins: 0, luck: 0 },
    boostUntil: { coins: 0, luck: 0 },
  };
}

const isUnitId = (x: unknown): x is UnitId => typeof x === 'string' && (UNIT_IDS as string[]).includes(x);
const isEnemyId = (x: unknown): x is EnemyId => typeof x === 'string' && (ENEMY_IDS as string[]).includes(x);
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown, d: number, min = 0): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(min, x) : d);
const int = (x: unknown, d: number): number => Math.floor(num(x, d));

const ZERO_QUEST_INPUT: QuestInput = { kills: 0, waves: 0, wins: 0, summons: 0, endless: 0, units: 0, placed: 0, insaneWins: 0 };

function emptyQuestBase(): Record<QuestPeriod, QuestBase> {
  return { daily: { key: '', input: { ...ZERO_QUEST_INPUT } }, weekly: { key: '', input: { ...ZERO_QUEST_INPUT } } };
}

function sanitizeQuestInput(raw: unknown): QuestInput {
  if (!isRecord(raw)) return { ...ZERO_QUEST_INPUT };
  return {
    kills: int(raw.kills, 0),
    waves: int(raw.waves, 0),
    wins: int(raw.wins, 0),
    summons: int(raw.summons, 0),
    endless: int(raw.endless, 0),
    units: int(raw.units, 0),
    placed: int(raw.placed, 0),
    insaneWins: int(raw.insaneWins, 0),
  };
}

function sanitizeQuestBase(raw: unknown): Record<QuestPeriod, QuestBase> {
  const out = emptyQuestBase();
  if (!isRecord(raw)) return out;
  for (const p of ['daily', 'weekly'] as const) {
    const r = raw[p];
    if (isRecord(r) && typeof r.key === 'string') out[p] = { key: r.key, input: sanitizeQuestInput(r.input) };
  }
  return out;
}

function sanitizeClaimed(raw: unknown): Record<string, true> {
  const out: Record<string, true> = {};
  if (isRecord(raw)) {
    for (const k of Object.keys(raw)) if (QUEST_IDS.includes(k)) out[k] = true;
  }
  return out;
}

function sanitizeStats(raw: unknown): Stats {
  const r: Record<string, unknown> = isRecord(raw) ? raw : {};
  return {
    kills: int(r.kills, 0),
    wavesCleared: int(r.wavesCleared, 0),
    wins: int(r.wins, 0),
    summons: int(r.summons, 0),
    totalDamage: int(r.totalDamage, 0),
    placedUnits: int(r.placedUnits, 0),
    insaneWins: int(r.insaneWins, 0),
    losses: int(r.losses, 0),
    totalCoins: int(r.totalCoins, 0),
    totalGems: int(r.totalGems, 0),
    totalTrades: int(r.totalTrades, 0),
    playTimeSec: int(r.playTimeSec, 0),
  };
}

function sanitizeInstances(raw: unknown): UnitInstance[] {
  const out: UnitInstance[] = [];
  if (!Array.isArray(raw)) return out;
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const uid = item.uid;
    const unitId = item.unitId;
    if (typeof uid !== 'string' || uid === '' || seen.has(uid) || !isUnitId(unitId)) continue;
    seen.add(uid);
    out.push({ uid, unitId });
  }
  return out;
}

/** Следующий свободный номер экземпляра: не меньше сохранённого и больше любого uid вида iN. */
function safeNextUid(saved: unknown, instances: UnitInstance[]): number {
  let next = Math.max(1, int(saved, 1));
  for (const inst of instances) {
    const n = Number(inst.uid.slice(1));
    if (inst.uid.startsWith('i') && Number.isFinite(n) && n >= next) next = Math.floor(n) + 1;
  }
  return next;
}

/** Проверяет и чинит данные v3 из хранилища (порча, ручные правки). */
function sanitize(raw: Partial<SavedProfile> | undefined): ProfileData {
  const d = defaults();
  if (!raw || typeof raw !== 'object') return d;

  let instances = sanitizeInstances(raw.instances);
  let nextInstanceUid = safeNextUid(raw.nextInstanceUid, instances);
  let loadout: string[];
  if (instances.length === 0) {
    instances = d.instances;
    nextInstanceUid = d.nextInstanceUid;
    loadout = d.loadout;
  } else {
    const uids = new Set(instances.map((i) => i.uid));
    const loadoutRaw = Array.isArray(raw.loadout) ? raw.loadout.filter((u): u is string => typeof u === 'string') : [];
    loadout = Array.from(new Set(loadoutRaw)).filter((u) => uids.has(u)).slice(0, LOADOUT_SLOTS);
  }

  const asRaw: Record<string, unknown> = isRecord(raw.autoSell) ? raw.autoSell : {};
  const autoSell: Record<AutoSellRarity, boolean> = {
    basic: asRaw.basic === true,
    uncommon: asRaw.uncommon === true,
    rare: asRaw.rare === true,
    epic: asRaw.epic === true,
    legendary: asRaw.legendary === true,
  };

  const cleared: Record<string, true> = {};
  if (isRecord(raw.cleared)) {
    for (const k of Object.keys(raw.cleared)) cleared[k] = true;
  }

  const bestEndless: Partial<Record<MapId, number>> = {};
  if (isRecord(raw.bestEndless)) {
    for (const m of MAP_IDS) {
      const v = raw.bestEndless[m];
      if (typeof v === 'number' && v > 0) bestEndless[m] = Math.floor(v);
    }
  }

  const rankNames = RANKS.map((r) => r.name);
  const g = raw.graphics;
  const pity: Record<string, unknown> = isRecord(raw.pity) ? raw.pity : {};
  const boosters: Record<string, unknown> = isRecord(raw.boosters) ? raw.boosters : {};
  const boostUntil: Record<string, unknown> = isRecord(raw.boostUntil) ? raw.boostUntil : {};
  return {
    coins: int(raw.coins, d.coins),
    gems: int(raw.gems, d.gems),
    instances,
    loadout,
    nextInstanceUid,
    ...derive(instances),
    autoSell,
    cleared,
    bestEndless,
    pity: { mythic: int(pity.mythic, 0), godly: int(pity.godly, 0) },
    redeemed: Array.isArray(raw.redeemed) ? raw.redeemed.filter((s): s is string => typeof s === 'string') : [],
    lastDaily: typeof raw.lastDaily === 'string' ? raw.lastDaily : '',
    dailyStreak: int(raw.dailyStreak, 0),
    graphics: g === 'high' || g === 'medium' || g === 'low' ? g : d.graphics,
    volume: Math.min(1, num(raw.volume, d.volume)),
    muted: raw.muted === true,
    showFps: raw.showFps === true,
    stats: sanitizeStats(raw.stats),
    questsClaimed: sanitizeClaimed(raw.questsClaimed),
    questBase: sanitizeQuestBase(raw.questBase),
    claimedRanks: Array.isArray(raw.claimedRanks)
      ? Array.from(new Set(raw.claimedRanks.filter((n): n is string => typeof n === 'string' && rankNames.includes(n))))
      : [],
    seenEnemies: Array.isArray(raw.seenEnemies) ? Array.from(new Set(raw.seenEnemies.filter(isEnemyId))) : [],
    boosters: { coins: int(boosters.coins, 0), luck: int(boosters.luck, 0) },
    boostUntil: { coins: num(boostUntil.coins, 0), luck: num(boostUntil.luck, 0) },
  };
}

/** Переименование карт при переходе на v3. */
const LEGACY_MAP_RENAME: Record<string, MapId> = { neon_city: 'toilet_city', reactor_hq: 'cameraman_hq' };

function renameMapKey(key: string): string {
  const i = key.indexOf(':');
  const mapPart = i < 0 ? key : key.slice(0, i);
  const rest = i < 0 ? '' : key.slice(i);
  return (LEGACY_MAP_RENAME[mapPart] ?? mapPart) + rest;
}

/** Мягкая миграция v1/v2 -> v3: копии становятся экземплярами, колода — uid, XP-ранг сбрасывается (ранги теперь по урону). */
function migrateLegacy(old: LegacyProfile): Partial<SavedProfile> {
  const copiesRaw: Record<string, unknown> = isRecord(old.copies) ? old.copies : {};
  const ownedRaw = Array.isArray(old.owned) ? old.owned.filter(isUnitId) : [];
  const ids: UnitId[] = [];
  for (const s of STARTER_UNITS) ids.push(s);
  for (const id of ownedRaw) if (!ids.includes(id)) ids.push(id);
  for (const id of UNIT_IDS) if (num(copiesRaw[id], 0) >= 1 && !ids.includes(id)) ids.push(id);

  const instances: UnitInstance[] = [];
  let n = 1;
  for (const id of ids) {
    const count = Math.min(999, Math.max(1, Math.floor(num(copiesRaw[id], 1))));
    for (let k = 0; k < count; k++) instances.push({ uid: instanceUid(n++), unitId: id });
  }

  const loadout: string[] = [];
  if (Array.isArray(old.loadout)) {
    for (const id of old.loadout.filter(isUnitId)) {
      const inst = instances.find((i) => i.unitId === id && !loadout.includes(i.uid));
      if (inst) loadout.push(inst.uid);
    }
  }

  const cleared: Record<string, true> = {};
  if (isRecord(old.cleared)) for (const k of Object.keys(old.cleared)) cleared[renameMapKey(k)] = true;

  const bestEndless: Partial<Record<MapId, number>> = {};
  if (isRecord(old.bestEndless)) {
    for (const k of Object.keys(old.bestEndless)) {
      const target = LEGACY_MAP_RENAME[k] ?? k;
      const v = old.bestEndless[k];
      if (typeof v === 'number') bestEndless[target as MapId] = v;
    }
  }

  const asRaw: Record<string, unknown> = isRecord(old.autoSell) ? old.autoSell : {};
  const g = old.graphics;
  return {
    coins: typeof old.coins === 'number' ? old.coins : undefined,
    gems: typeof old.gems === 'number' ? old.gems : undefined,
    instances,
    loadout,
    nextInstanceUid: n,
    // Старые флаги Auto Sell продавали только дубликаты; переносим только явно включённые.
    autoSell: {
      basic: asRaw.basic === true,
      uncommon: false,
      rare: asRaw.rare === true,
      epic: asRaw.epic === true,
      legendary: false,
    },
    cleared,
    bestEndless,
    pity: isRecord(old.pity) ? { mythic: int(old.pity.mythic, 0), godly: int(old.pity.godly, 0) } : undefined,
    redeemed: Array.isArray(old.redeemed) ? old.redeemed.filter((s): s is string => typeof s === 'string') : undefined,
    lastDaily: typeof old.lastDaily === 'string' ? old.lastDaily : undefined,
    dailyStreak: typeof old.dailyStreak === 'number' ? old.dailyStreak : undefined,
    graphics: g === 'high' || g === 'medium' || g === 'low' ? g : undefined,
    volume: typeof old.volume === 'number' ? old.volume : undefined,
    muted: old.muted === true,
    showFps: old.showFps === true,
    stats: sanitizeStats(old.stats),
    questsClaimed: sanitizeClaimed(old.questsClaimed),
    seenEnemies: Array.isArray(old.seenEnemies) ? old.seenEnemies.filter(isEnemyId) : undefined,
    boosters: isRecord(old.boosters)
      ? { coins: int(old.boosters.coins, 0), luck: int(old.boosters.luck, 0) }
      : undefined,
    boostUntil: isRecord(old.boostUntil)
      ? { coins: num(old.boostUntil.coins, 0), luck: num(old.boostUntil.luck, 0) }
      : undefined,
  };
}

function load(): ProfileData {
  const blob = loadJSON<SavedBlob>(SAVE_KEY);
  if (blob && typeof blob === 'object' && blob.v === VERSION) return sanitize(blob.data);
  // Миграция: старые ключи остаются в хранилище нетронутыми как резервные копии.
  const v2 = loadJSON<{ v: number; data: LegacyProfile }>(LEGACY_KEY_V2);
  if (v2 && typeof v2 === 'object' && v2.v === 2 && isRecord(v2.data)) return sanitize(migrateLegacy(v2.data));
  const v1 = loadJSON<{ v: number; data: LegacyProfile }>(LEGACY_KEY_V1);
  if (v1 && typeof v1 === 'object' && v1.v === 1 && isRecord(v1.data)) return sanitize(migrateLegacy(v1.data));
  return defaults();
}

/** Локальная дата YYYY-MM-DD. */
export function dayKey(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Ключ периода квестов: день или неделя (с понедельника), по локальному времени. */
export function questPeriodKey(period: QuestPeriod, now: Date = new Date()): string {
  if (period === 'daily') return dayKey(now);
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dayKey(d);
}

/** Через сколько мс начнётся следующий день / неделя (понедельник 00:00). */
export function questResetIn(period: QuestPeriod, now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (period === 'weekly') next.setDate(next.getDate() + ((8 - next.getDay()) % 7));
  return Math.max(0, next.getTime() - now.getTime());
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

/** Редкость броска: гарантии mythic/godly действуют только в ящиках, где эта редкость возможна. */
function rollRarity(pity: Pity, rng: () => number, chance: Record<Rarity, number>): Rarity {
  if (chance.godly > 0 && pity.godly + 1 >= PITY_GODLY) return 'godly';
  if (chance.mythic > 0 && pity.mythic + 1 >= PITY_MYTHIC) return chance.godly > 0 && rng() < 0.2 ? 'godly' : 'mythic';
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

/** Статистика с учётом заработанных монет и гемов. */
function withEarned(stats: Stats, coins: number, gems: number): Stats {
  return { ...stats, totalCoins: stats.totalCoins + coins, totalGems: stats.totalGems + gems };
}

const initial = load();

export const useMetaStore = create<MetaState>()((set, get) => {
  /** Находит экземпляр юнита: сначала уже экипированный, иначе свободный. */
  const findInstanceUid = (id: UnitId, preferEquipped: boolean): string | null => {
    const s = get();
    if (preferEquipped) {
      for (const uid of s.loadout) {
        const inst = s.instances.find((i) => i.uid === uid);
        if (inst && inst.unitId === id) return uid;
      }
    }
    const free = s.instances.find((i) => i.unitId === id && !s.loadout.includes(i.uid));
    return free ? free.uid : null;
  };

  /** Продаёт экземпляры по правилам: без экипированных и не опустошая коллекцию. */
  /** Добавляет экземпляры юнитов в коллекцию (админ-панель). Возвращает их число. */
  const grantUnits = (ids: readonly UnitId[]): number => {
    if (ids.length === 0) return 0;
    const s = get();
    const instances = [...s.instances];
    let next = s.nextInstanceUid;
    for (const id of ids) instances.push({ uid: instanceUid(next++), unitId: id });
    set({ instances, nextInstanceUid: next, ...derive(instances) });
    return ids.length;
  };

  const sellByUids = (uids: string[]): number => {
    const s = get();
    const eligible: UnitInstance[] = [];
    for (const uid of Array.from(new Set(uids))) {
      if (s.loadout.includes(uid)) continue;
      const inst = s.instances.find((i) => i.uid === uid);
      if (inst) eligible.push(inst);
    }
    // Хотя бы один юнит должен остаться в коллекции.
    while (eligible.length > 0 && s.instances.length - eligible.length < 1) eligible.pop();
    if (eligible.length === 0) return 0;
    const sold = new Set(eligible.map((i) => i.uid));
    let gain = 0;
    for (const inst of eligible) gain += sellPrice(inst.unitId);
    const instances = s.instances.filter((i) => !sold.has(i.uid));
    set({ coins: s.coins + gain, instances, ...derive(instances), stats: withEarned(s.stats, gain, 0) });
    return gain;
  };

  return {
    ...initial,

    isOwned: (id) => get().owned.includes(id),

    isMapUnlocked: (id) => {
      const req = MAP_UNLOCK[id];
      if (!req) return true;
      const c = get().cleared;
      return (
        c[`${req}:easy`] === true ||
        c[`${req}:normal`] === true ||
        c[`${req}:hard`] === true ||
        c[`${req}:insane`] === true ||
        c[`${req}:nightmare`] === true
      );
    },

    isCleared: (map, diff) => get().cleared[`${map}:${diff}`] === true,

    canClaimDaily: () => get().lastDaily !== dayKey(),

    loadoutUnitIds: () => {
      const s = get();
      const out: UnitId[] = [];
      for (const uid of s.loadout) {
        const inst = s.instances.find((i) => i.uid === uid);
        if (inst) out.push(inst.unitId);
      }
      return out;
    },

    copiesOf: (id) => get().copies[id] ?? 0,

    toggleLoadoutInstance: (uid) => {
      const s = get();
      if (s.loadout.includes(uid)) {
        set({ loadout: s.loadout.filter((u) => u !== uid) });
        return true;
      }
      if (!s.instances.some((i) => i.uid === uid) || s.loadout.length >= LOADOUT_SLOTS) return false;
      set({ loadout: [...s.loadout, uid] });
      return true;
    },

    sellInstances: (uids) => sellByUids(uids),

    setLoadoutSlot: (slot, id) => {
      if (slot < 0 || slot >= LOADOUT_SLOTS) return;
      const s = get();
      if (id === null) {
        const removed = s.loadout[slot];
        if (removed !== undefined) set({ loadout: s.loadout.filter((u) => u !== removed) });
        return;
      }
      const uid = findInstanceUid(id, true);
      if (uid === null) return;
      const list = s.loadout.filter((u) => u !== uid);
      list.splice(Math.min(slot, list.length), 0, uid);
      set({ loadout: list.slice(0, LOADOUT_SLOTS) });
    },

    toggleLoadout: (id) => {
      const s = get();
      const equipped = findInstanceUid(id, true);
      if (equipped !== null && s.loadout.includes(equipped)) {
        set({ loadout: s.loadout.filter((u) => u !== equipped) });
        return true;
      }
      if (equipped === null || s.loadout.length >= LOADOUT_SLOTS) return false;
      set({ loadout: [...s.loadout, equipped] });
      return true;
    },

    sellUnits: (ids) => {
      const s = get();
      const uids: string[] = [];
      for (const id of Array.from(new Set(ids))) {
        const free = s.instances.filter((i) => i.unitId === id && !s.loadout.includes(i.uid));
        // Стартовый юнит оставляет хотя бы одну копию (как раньше).
        const keep = STARTER_UNITS.includes(id) && (s.copies[id] ?? 0) - free.length < 1 ? 1 : 0;
        for (let k = keep; k < free.length; k++) uids.push(free[k].uid);
      }
      return sellByUids(uids);
    },

    summon: (count, rng = Math.random, crate = 'basic') => {
      const s = get();
      const def = CRATES[crate];
      const cost = crateCost(def, count);
      if ((def.currency === 'coins' ? s.coins : s.gems) < cost) return null;
      const chance = effectiveChance(def.chance, s.boostUntil.luck > Date.now(), s.stats.totalDamage);
      const pity: Pity = { ...s.pity };
      const instances = [...s.instances];
      let nextUid = s.nextInstanceUid;
      const out: SummonResult[] = [];
      let coins = s.coins - (def.currency === 'coins' ? cost : 0);
      let refundTotal = 0;
      for (let i = 0; i < count; i++) {
        const rarity = rollRarity(pity, rng, chance);
        const unitId = pickUnit(rarity, rng);
        pity.mythic = rarity === 'mythic' || rarity === 'godly' ? 0 : pity.mythic + 1;
        pity.godly = rarity === 'godly' ? 0 : pity.godly + 1;
        const isNew = !instances.some((inst) => inst.unitId === unitId);
        let refund = 0;
        let sold = false;
        if (isAutoSellRarity(rarity) && s.autoSell[rarity]) {
          refund = DUPLICATE_COINS[rarity];
          coins += refund;
          refundTotal += refund;
          sold = true;
        } else {
          instances.push({ uid: instanceUid(nextUid++), unitId });
        }
        let copies = 0;
        for (const inst of instances) if (inst.unitId === unitId) copies++;
        out.push({ unitId, rarity, isNew: isNew && !sold, refund, sold, copies });
      }
      set({
        gems: s.gems - (def.currency === 'gems' ? cost : 0),
        coins,
        instances,
        nextInstanceUid: nextUid,
        ...derive(instances),
        pity,
        stats: { ...withEarned(s.stats, refundTotal, 0), summons: s.stats.summons + count },
      });
      return out;
    },

    setAutoSell: (rarity, on) => set({ autoSell: { ...get().autoSell, [rarity]: on } }),

    startCashMul: () => rankBonus(get().stats.totalDamage).cashMul,

    claimRank: (name) => {
      const s = get();
      const rank = RANKS.find((r) => r.name === name);
      if (!rank || s.claimedRanks.includes(name) || s.stats.totalDamage < rank.from) return false;
      const coins = rank.reward.coins ?? 0;
      const gems = rank.reward.gems ?? 0;
      const patch: Partial<ProfileData> = {
        coins: s.coins + coins,
        gems: s.gems + gems,
        claimedRanks: [...s.claimedRanks, name],
        stats: withEarned(s.stats, coins, gems),
      };
      if (rank.reward.unitId) {
        const instances = [...s.instances, { uid: instanceUid(s.nextInstanceUid), unitId: rank.reward.unitId }];
        patch.instances = instances;
        patch.nextInstanceUid = s.nextInstanceUid + 1;
        patch.owned = derive(instances).owned;
        patch.copies = derive(instances).copies;
      }
      set(patch);
      return true;
    },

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
        placed: s.stats.placedUnits,
        insaneWins: s.stats.insaneWins,
      };
    },

    rollQuests: () => {
      const s = get();
      const now = new Date();
      const cur = s.questInput();
      const base = { ...s.questBase };
      let claimed = s.questsClaimed;
      let changed = false;
      for (const p of ['daily', 'weekly'] as const) {
        const key = questPeriodKey(p, now);
        if (base[p].key === key) continue;
        base[p] = { key, input: cur };
        const next: Record<string, true> = { ...claimed };
        for (const q of QUESTS) if (q.period === p) delete next[q.id];
        claimed = next;
        changed = true;
      }
      if (changed) set({ questBase: base, questsClaimed: claimed });
    },

    questProgress: (q) => {
      const s = get();
      const cur = questValue(q.stat, s.questInput());
      const b = s.questBase[q.period];
      if (b.key !== questPeriodKey(q.period)) return 0;
      return Math.max(0, cur - questValue(q.stat, b.input));
    },

    isQuestClaimed: (id) => get().questsClaimed[id] === true,

    claimQuest: (id) => {
      get().rollQuests();
      const s = get();
      const q = QUESTS.find((x) => x.id === id);
      if (!q || s.questsClaimed[id] || s.questProgress(q) < q.target) return null;
      const r = q.reward;
      const patch: Partial<ProfileData> = {
        coins: s.coins + (r.coins ?? 0),
        gems: s.gems + (r.gems ?? 0),
        stats: withEarned(s.stats, r.coins ?? 0, r.gems ?? 0),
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
      set({
        coins: s.coins + reward.coins,
        gems: s.gems + reward.gems,
        redeemed: [...s.redeemed, code],
        stats: withEarned(s.stats, reward.coins, reward.gems),
      });
      return { ok: true, reward };
    },

    claimDaily: () => {
      const s = get();
      const today = dayKey();
      if (s.lastDaily === today) return { ok: false, coins: 0, gems: 0, streak: s.dailyStreak };
      const streak = s.lastDaily && daysBetween(s.lastDaily, today) === 1 ? s.dailyStreak + 1 : 1;
      const r = dailyReward(streak);
      set({
        coins: s.coins + r.coins,
        gems: s.gems + r.gems,
        lastDaily: today,
        dailyStreak: streak,
        stats: withEarned(s.stats, r.coins, r.gems),
      });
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
      const damage = Math.floor(match?.totalDamage ?? 0);
      const totalDamage = s.stats.totalDamage + damage;
      const rankBefore = rankIndexFor(s.stats.totalDamage);
      const rankAfter = rankIndexFor(totalDamage);
      const seen = match ? Array.from(new Set([...s.seenEnemies, ...match.killedTypes])) : s.seenEnemies;
      set({
        coins: s.coins + coins,
        gems: s.gems + gems,
        cleared,
        bestEndless,
        seenEnemies: seen,
        stats: {
          ...s.stats,
          kills: s.stats.kills + (match?.kills ?? 0),
          wavesCleared: s.stats.wavesCleared + wavesDone,
          wins: s.stats.wins + (won ? 1 : 0),
          totalDamage,
          placedUnits: s.stats.placedUnits + (match?.placedUnits ?? 0),
          insaneWins: s.stats.insaneWins + (match?.insaneWin ? 1 : 0),
          losses: s.stats.losses + (!won && diff !== 'endless' ? 1 : 0),
          totalCoins: s.stats.totalCoins + coins,
          totalGems: s.stats.totalGems + gems,
          playTimeSec: s.stats.playTimeSec + Math.floor(match?.timeSec ?? 0),
        },
      });
      const unlockedMap = MAP_IDS.find((m) => !wasUnlocked.has(m) && get().isMapUnlocked(m)) ?? null;
      return { coins, gems, rankUp: rankAfter > rankBefore ? RANKS[rankAfter].name : null, unlockedMap, newBestWave };
    },

    setGraphics: (g) => set({ graphics: g }),
    setVolume: (v) => set({ volume: Math.min(1, Math.max(0, v)) }),
    setMuted: (m) => set({ muted: m }),
    setShowFps: (v) => set({ showFps: v }),

    resetProfile: () => set(defaults()),

    // ───── админ-панель (тесты) ─────
    adminEnabled: readAdminEnabled(),

    setAdminEnabled: (on) => {
      getStorageAdapter().setItem(ADMIN_KEY, on ? '1' : '0');
      set({ adminEnabled: on });
    },

    adminAddCoins: (n) => {
      const s = get();
      const v = Math.max(0, Math.floor(n));
      set({ coins: s.coins + v, stats: withEarned(s.stats, v, 0) });
    },

    adminAddGems: (n) => {
      const s = get();
      const v = Math.max(0, Math.floor(n));
      set({ gems: s.gems + v, stats: withEarned(s.stats, 0, v) });
    },

    adminAddDamage: (n) => {
      const s = get();
      set({ stats: { ...s.stats, totalDamage: s.stats.totalDamage + Math.max(0, Math.floor(n)) } });
    },

    adminGrantAllUnits: () => grantUnits(UNIT_IDS),

    adminGrantRandomUnits: (n, rng = Math.random) => {
      const ids: UnitId[] = [];
      const count = Math.max(0, Math.floor(n));
      for (let i = 0; i < count; i++) ids.push(UNIT_IDS[Math.min(UNIT_IDS.length - 1, Math.floor(rng() * UNIT_IDS.length))]);
      return grantUnits(ids);
    },

    adminGrantBoosters: (n) => {
      const s = get();
      const v = Math.max(0, Math.floor(n));
      set({ boosters: { ...s.boosters, coins: s.boosters.coins + v, luck: s.boosters.luck + v } });
    },

    adminResetDaily: () => set({ lastDaily: '' }),
  };
});

function snapshot(s: MetaState): SavedProfile {
  return {
    coins: s.coins,
    gems: s.gems,
    instances: s.instances,
    loadout: s.loadout,
    nextInstanceUid: s.nextInstanceUid,
    autoSell: s.autoSell,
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
    questBase: s.questBase,
    claimedRanks: s.claimedRanks,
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
