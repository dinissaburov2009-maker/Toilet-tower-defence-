import { create } from 'zustand';
import { Simulation, type SimSpeed, type SimStatus } from '../core/Simulation';
import { ENEMIES } from '../core/data/enemies';
import { MAX_TOWERS_ON_MAP, UNIT_IDS } from '../core/data/units';
import type { Tower } from '../core/entities';
import type { AttackKind, Difficulty, MapId, TargetMode, UnitId } from '../core/types';
import { useMetaStore } from './metaStore';

/**
 * Мост между core/Simulation и React HUD.
 * - UI читает снимок состояния (обновляется не чаще ~10 раз/с) и вызывает команды отсюда.
 * - Рендер-цикл берёт `sim` и каждый кадр вызывает `sync(sim)`.
 * - Напрямую Simulation из ui/ не трогаем.
 */

export interface TowerStatsView {
  damage: number;
  cooldown: number;
  range: number;
  splash: number;
}

export interface TowerInfo {
  uid: number;
  unitId: UnitId;
  name: string;
  attack: AttackKind;
  level: number;
  maxLevel: number;
  mode: TargetMode;
  totalDamage: number;
  /** Цена апгрейда; -1 — максимум. */
  upCost: number;
  canUpgrade: boolean;
  sellValue: number;
  stunned: boolean;
  /** Ферма: сколько всего принесла. */
  earned: number;
  cur: TowerStatsView;
  next: TowerStatsView | null;
}

export interface BossInfo {
  name: string;
  hp: number;
  maxHp: number;
}

export interface MatchOutcome {
  won: boolean;
  abandoned: boolean;
  wave: number;
  coins: number;
  gems: number;
  unlockedMap: MapId | null;
  newBestWave: boolean;
  /** Весь урон матча (идёт в ранги). */
  totalDamage: number;
  placedUnits: number;
  rankUp: string | null;
}

export type Counts = Record<UnitId, number>;

/** Режим камеры боя. */
export type CamMode = 'char' | 'view';

interface MatchData {
  /** Живая симуляция (для рендера). UI её не использует. */
  sim: Simulation | null;
  /** Растёт при каждом новом матче — рендер пересобирает карту/башни. */
  matchId: number;
  mapId: MapId | null;
  difficulty: Difficulty | null;
  /** Колода матча (из метапрофиля на момент старта). */
  loadout: UnitId[];

  cash: number;
  baseHp: number;
  baseMaxHp: number;
  wave: number;
  totalWaves: number;
  status: SimStatus;
  speed: SimSpeed;
  paused: boolean;
  autoSkip: boolean;
  canStartWave: boolean;
  enemyCount: number;
  boss: BossInfo | null;
  counts: Counts;

  /** Камера боя: 'char' — бегаем аватаром (3-е лицо), 'view' — свободный тактический обзор сверху. */
  camMode: CamMode;

  /** Режим установки: выбранный юнит из колоды. */
  placing: UnitId | null;
  selectedUid: number | null;
  selected: TowerInfo | null;

  outcome: MatchOutcome | null;

  /** Все поставленные башни (для Unit Manager!). */
  towers: TowerInfo[];
  /** Сколько башен сейчас стоит на карте. */
  totalPlaced: number;
  /** Лимит башен на карте. */
  maxUnits: number;
  /** Время матча, секунды симуляции. */
  matchTime: number;
  /** Прогресс по зачищенным волнам, 0..100. */
  waveProgressPct: number;
  /** Лента событий (последние 6 строк). */
  feed: string[];
  /** Поворот ставящейся башни, рад (шаг 90°). */
  placeRotation: number;
}

interface MatchActions {
  startMatch(mapId: MapId, difficulty: Difficulty): boolean;
  /** Выйти из матча в лобби (после итогов или отказа). */
  leave(): void;
  /** Сдаться: Endless засчитывает накопленное, остальные режимы — без наград. */
  quit(): void;

  /** Вызывать из рендер-цикла каждый кадр; снимок обновляется с троттлингом. */
  sync(sim: Simulation, force?: boolean): void;

  setCamMode(mode: CamMode): void;
  toggleCamMode(): void;

  startPlacing(id: UnitId): void;
  cancelPlacing(): void;
  /** Поставить выбранного юнита; true при успехе (режим установки закрывается). */
  placeAt(x: number, z: number): boolean;
  /** Проверка для призрака: null — можно, иначе причина. */
  placeCheck(x: number, z: number): 'cash' | 'limit' | 'map_limit' | 'blocked' | 'over' | 'none' | null;
  /** Повернуть ставящуюся башню на +90°. */
  rotatePlacing(): void;

  selectTower(uid: number | null): void;
  upgradeSelected(): boolean;
  sellSelected(): boolean;
  setTargetMode(mode: TargetMode): void;
  /** Улучшить любую башню по uid (Unit Manager!). */
  upgradeTower(uid: number): boolean;
  /** Продать любую башню по uid (Unit Manager!). */
  sellTower(uid: number): boolean;

  startWave(): void;
  setSpeed(s: SimSpeed): void;
  togglePause(): void;
  toggleAutoSkip(): void;

  // ───── админ-панель (тесты, Этап 2.3): работают только при активном матче ─────
  /** +Cash в бою. false — матча нет или он закончен. */
  adminAddCash(n: number): boolean;
  /** Восстановить HP базы до максимума. */
  adminHealBase(): boolean;
  /**
   * Пропустить волны: запускает волну `текущая + n` (не выше последней). Волна запускается
   * только когда предыдущая уже вся вышла на карту. Возвращает номер запущенной волны или 0.
   */
  adminSkipWaves(n: number): number;
  /** Мгновенная победа: матч уходит в 'won', итоги применяются к профилю как обычно. */
  adminWin(): boolean;
}

export type MatchState = MatchData & MatchActions;

const SYNC_INTERVAL_MS = 100;

function emptyCounts(): Counts {
  const c = {} as Counts;
  for (const id of UNIT_IDS) c[id] = 0;
  return c;
}

function statsView(t: Tower, level: number): TowerStatsView {
  const s = t.unit.levels[level - 1];
  return { damage: s.damage, cooldown: s.cooldown, range: s.range, splash: s.splash };
}

function towerInfo(sim: Simulation, t: Tower): TowerInfo {
  const upCost = sim.nextUpgradeCost(t);
  return {
    uid: t.uid,
    unitId: t.unitId,
    name: t.unit.name,
    attack: t.unit.attack,
    level: t.level,
    maxLevel: t.unit.levels.length,
    mode: t.mode,
    totalDamage: Math.floor(t.totalDamage),
    upCost,
    canUpgrade: upCost >= 0 && sim.cash >= upCost && sim.status === 'playing',
    sellValue: sim.sellValue(t),
    stunned: t.stunLeft > 0,
    earned: Math.floor(t.earned),
    cur: statsView(t, t.level),
    next: t.level < t.unit.levels.length ? statsView(t, t.level + 1) : null,
  };
}

function sameStats(a: TowerStatsView | null, b: TowerStatsView | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.damage === b.damage && a.cooldown === b.cooldown && a.range === b.range && a.splash === b.splash;
}

function sameTower(a: TowerInfo | null, b: TowerInfo | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.uid === b.uid &&
    a.level === b.level &&
    a.mode === b.mode &&
    a.totalDamage === b.totalDamage &&
    a.upCost === b.upCost &&
    a.canUpgrade === b.canUpgrade &&
    a.sellValue === b.sellValue &&
    a.stunned === b.stunned &&
    a.earned === b.earned &&
    sameStats(a.cur, b.cur) &&
    sameStats(a.next, b.next)
  );
}

function sameBoss(a: BossInfo | null, b: BossInfo | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.name === b.name && a.hp === b.hp && a.maxHp === b.maxHp;
}

function sameCounts(a: Counts, b: Counts): boolean {
  for (const id of UNIT_IDS) if (a[id] !== b[id]) return false;
  return true;
}

function sameTowerList(a: TowerInfo[], b: TowerInfo[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!sameTower(a[i], b[i])) return false;
  return true;
}

function sameFeed(a: string[], b: readonly string[]): boolean {
  return a.length === b.length && (a.length === 0 || a[a.length - 1] === b[b.length - 1]);
}

let lastSyncAt = 0;

const IDLE: MatchData = {
  sim: null,
  matchId: 0,
  mapId: null,
  difficulty: null,
  loadout: [],
  cash: 0,
  baseHp: 0,
  baseMaxHp: 0,
  wave: 0,
  totalWaves: 0,
  status: 'playing',
  speed: 1,
  paused: false,
  autoSkip: false,
  canStartWave: false,
  enemyCount: 0,
  boss: null,
  counts: emptyCounts(),
  camMode: 'char',
  placing: null,
  selectedUid: null,
  selected: null,
  outcome: null,
  towers: [],
  totalPlaced: 0,
  maxUnits: MAX_TOWERS_ON_MAP,
  matchTime: 0,
  waveProgressPct: 0,
  feed: [],
  placeRotation: 0,
};

export const useMatchStore = create<MatchState>()((set, get) => {
  /** Применяет результат матча к метапрофилю ровно один раз. */
  const finalize = (abandon: boolean): void => {
    const s = get();
    if (!s.sim || s.outcome || !s.mapId || !s.difficulty) return;
    const r = s.sim.result();
    const won = r.won;
    const coins = abandon && s.difficulty !== 'endless' ? 0 : r.coins;
    const gems = abandon && s.difficulty !== 'endless' ? 0 : r.gems;
    const applied = useMetaStore
      .getState()
      .applyMatchResult(s.mapId, s.difficulty, won, r.wave, coins, gems, {
        kills: r.kills,
        killedTypes: r.killedTypes,
        totalDamage: r.totalDamage,
        placedUnits: r.placedUnits,
        insaneWin: r.insaneWin,
        timeSec: s.sim.time,
      });
    set({
      outcome: {
        won,
        abandoned: abandon,
        wave: r.wave,
        // с учётом бустера 2x Coins
        coins: applied.coins,
        gems,
        unlockedMap: applied.unlockedMap,
        newBestWave: applied.newBestWave,
        totalDamage: Math.floor(r.totalDamage),
        placedUnits: r.placedUnits,
        rankUp: applied.rankUp,
      },
      placing: null,
      selectedUid: null,
      selected: null,
    });
  };

  return {
    ...IDLE,

    startMatch: (mapId, difficulty) => {
      const meta = useMetaStore.getState();
      const deck = meta.loadoutUnitIds();
      if (!meta.isMapUnlocked(mapId) || deck.length === 0) return false;
      const sim = new Simulation(mapId, difficulty, meta.startCashMul());
      lastSyncAt = 0;
      set({
        ...IDLE,
        sim,
        matchId: get().matchId + 1,
        mapId,
        difficulty,
        loadout: deck,
        counts: emptyCounts(),
      });
      get().sync(sim, true);
      return true;
    },

    leave: () => {
      set({ ...IDLE, matchId: get().matchId });
    },

    quit: () => {
      const s = get();
      if (!s.sim) return;
      if (s.sim.status === 'playing') s.sim.setPaused(true);
      finalize(true);
    },

    sync: (sim, force = false) => {
      const s = get();
      if (s.sim !== sim) return;
      const now = performance.now();
      const ended = sim.status !== 'playing';
      if (!force && !ended && now - lastSyncAt < SYNC_INTERVAL_MS) return;
      lastSyncAt = now;

      const patch: Partial<MatchData> = {};
      if (s.cash !== Math.floor(sim.cash)) patch.cash = Math.floor(sim.cash);
      if (s.baseHp !== Math.ceil(sim.baseHp)) patch.baseHp = Math.ceil(sim.baseHp);
      if (s.baseMaxHp !== sim.baseMaxHp) patch.baseMaxHp = sim.baseMaxHp;
      if (s.wave !== sim.wave) patch.wave = sim.wave;
      if (s.totalWaves !== sim.totalWaves) patch.totalWaves = sim.totalWaves;
      if (s.status !== sim.status) patch.status = sim.status;
      if (s.speed !== sim.speed) patch.speed = sim.speed;
      if (s.paused !== sim.paused) patch.paused = sim.paused;
      if (s.autoSkip !== sim.autoSkip) patch.autoSkip = sim.autoSkip;
      const can = sim.canStartWave;
      if (s.canStartWave !== can) patch.canStartWave = can;
      if (s.enemyCount !== sim.enemies.length) patch.enemyCount = sim.enemies.length;

      const b = sim.boss;
      const boss: BossInfo | null = b ? { name: ENEMIES[b.typeId].name, hp: Math.max(0, Math.ceil(b.hp)), maxHp: Math.ceil(b.maxHp) } : null;
      if (!sameBoss(s.boss, boss)) patch.boss = boss;

      const counts = emptyCounts();
      for (let i = 0; i < sim.towers.length; i++) counts[sim.towers[i].unitId]++;
      if (!sameCounts(s.counts, counts)) patch.counts = counts;

      const totalPlaced = sim.towers.length;
      if (s.totalPlaced !== totalPlaced) patch.totalPlaced = totalPlaced;
      const matchTime = Math.floor(sim.time);
      if (s.matchTime !== matchTime) patch.matchTime = matchTime;
      const pct = sim.waveProgressPct;
      if (s.waveProgressPct !== pct) patch.waveProgressPct = pct;
      if (!sameFeed(s.feed, sim.feed)) patch.feed = [...sim.feed];

      const infos: TowerInfo[] = [];
      for (let i = 0; i < sim.towers.length; i++) infos.push(towerInfo(sim, sim.towers[i]));
      if (!sameTowerList(s.towers, infos)) patch.towers = infos;

      if (s.selectedUid !== null) {
        const t = sim.findTower(s.selectedUid);
        if (!t) {
          patch.selectedUid = null;
          patch.selected = null;
        } else {
          const info = towerInfo(sim, t);
          if (!sameTower(s.selected, info)) patch.selected = info;
        }
      }

      if (Object.keys(patch).length > 0) set(patch);
      if (ended) finalize(false);
    },

    setCamMode: (mode) => {
      if (get().camMode !== mode) set({ camMode: mode });
    },

    toggleCamMode: () => {
      set({ camMode: get().camMode === 'char' ? 'view' : 'char' });
    },

    startPlacing: (id) => {
      const s = get();
      if (!s.sim || s.sim.status !== 'playing' || !s.loadout.includes(id)) return;
      set({ placing: s.placing === id ? null : id, placeRotation: 0, selectedUid: null, selected: null });
    },

    cancelPlacing: () => {
      if (get().placing !== null) set({ placing: null, placeRotation: 0 });
    },

    rotatePlacing: () => {
      const s = get();
      if (s.placing === null) return;
      set({ placeRotation: (s.placeRotation + Math.PI / 2) % (Math.PI * 2) });
    },

    placeCheck: (x, z) => {
      const s = get();
      if (!s.sim || !s.placing) return 'none';
      return s.sim.placeError(s.placing, x, z);
    },

    placeAt: (x, z) => {
      const s = get();
      if (!s.sim || !s.placing) return false;
      const t = s.sim.placeTower(s.placing, x, z, s.placeRotation);
      if (!t) return false;
      set({ placing: null, placeRotation: 0 });
      s.sync(s.sim, true);
      return true;
    },

    selectTower: (uid) => {
      const s = get();
      if (!s.sim) return;
      if (uid === null) {
        if (s.selectedUid !== null) set({ selectedUid: null, selected: null });
        return;
      }
      const t = s.sim.findTower(uid);
      if (!t) return;
      set({ selectedUid: uid, selected: towerInfo(s.sim, t), placing: null, placeRotation: 0 });
    },

    upgradeSelected: () => {
      const s = get();
      if (!s.sim || s.selectedUid === null) return false;
      const ok = s.sim.upgradeTower(s.selectedUid);
      if (ok) s.sync(s.sim, true);
      return ok;
    },

    sellSelected: () => {
      const s = get();
      if (!s.sim || s.selectedUid === null) return false;
      const ok = s.sim.sellTower(s.selectedUid);
      if (ok) {
        set({ selectedUid: null, selected: null });
        s.sync(s.sim, true);
      }
      return ok;
    },

    upgradeTower: (uid) => {
      const s = get();
      if (!s.sim) return false;
      const ok = s.sim.upgradeTower(uid);
      if (ok) s.sync(s.sim, true);
      return ok;
    },

    sellTower: (uid) => {
      const s = get();
      if (!s.sim) return false;
      const ok = s.sim.sellTower(uid);
      if (ok) {
        if (s.selectedUid === uid) set({ selectedUid: null, selected: null });
        s.sync(s.sim, true);
      }
      return ok;
    },

    setTargetMode: (mode) => {
      const s = get();
      if (!s.sim || s.selectedUid === null) return;
      s.sim.setTargetMode(s.selectedUid, mode);
      s.sync(s.sim, true);
    },

    startWave: () => {
      const s = get();
      if (!s.sim) return;
      if (s.sim.startNextWave()) s.sync(s.sim, true);
    },

    setSpeed: (sp) => {
      const s = get();
      if (!s.sim) return;
      s.sim.setSpeed(sp);
      s.sync(s.sim, true);
    },

    togglePause: () => {
      const s = get();
      if (!s.sim || s.sim.status !== 'playing') return;
      s.sim.setPaused(!s.sim.paused);
      s.sync(s.sim, true);
    },

    toggleAutoSkip: () => {
      const s = get();
      if (!s.sim) return;
      s.sim.setAutoSkip(!s.sim.autoSkip);
      s.sync(s.sim, true);
    },

    adminAddCash: (n) => {
      const sim = get().sim;
      if (!sim || sim.status !== 'playing') return false;
      sim.cash += Math.max(0, Math.floor(n));
      get().sync(sim, true);
      return true;
    },

    adminHealBase: () => {
      const sim = get().sim;
      if (!sim || sim.status !== 'playing') return false;
      sim.baseHp = sim.baseMaxHp;
      get().sync(sim, true);
      return true;
    },

    adminSkipWaves: (n) => {
      const sim = get().sim;
      if (!sim || !sim.canStartWave) return 0;
      const step = Math.max(1, Math.floor(n));
      const target = sim.totalWaves > 0 ? Math.min(sim.totalWaves, sim.wave + step) : sim.wave + step;
      // пропущенные волны не спавнятся: счётчик встаёт на target - 1, затем штатно стартует волна target
      sim.wave = target - 1;
      if (!sim.startNextWave()) return 0;
      get().sync(sim, true);
      return sim.wave;
    },

    adminWin: () => {
      const sim = get().sim;
      if (!sim || sim.status !== 'playing') return false;
      if (sim.totalWaves > 0) sim.wave = sim.totalWaves;
      sim.status = 'won';
      get().sync(sim, true);
      return true;
    },
  };
});
