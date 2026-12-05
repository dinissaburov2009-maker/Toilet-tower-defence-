import { CombatSystem, type CombatHost } from './CombatSystem';
import { DIFFICULTIES, MAPS } from './data/maps';
import { ENEMIES } from './data/enemies';
import { MAX_TOWERS_ON_MAP, SELL_REFUND, UNITS } from './data/units';
import { Enemy, EV, Tower, type Projectile, type SimEvent } from './entities';
import { PathSystem } from './PathSystem';
import { WaveSpawner, endlessReward, generateWave, waveEnemyCount } from './WaveSystem';
import type { Difficulty, DifficultyDef, EnemyId, MapDef, MapId, TargetMode, UnitId } from './types';

export type SimStatus = 'playing' | 'won' | 'lost';
export type SimSpeed = 1 | 1.5 | 2;

export interface MatchResult {
  won: boolean;
  wave: number;
  coins: number;
  gems: number;
  /** Убито врагов за матч. */
  kills: number;
  /** Типы врагов, убитых хотя бы раз за матч (для Index). */
  killedTypes: EnemyId[];
  /** Весь нанесённый урон за матч (включая проданные башни) — для рангов. */
  totalDamage: number;
  /** Сколько юнитов установлено за матч (для квестов). */
  placedUnits: number;
  /** Победа на Insane или Nightmare. */
  insaneWin: boolean;
}

const TICK = 0.05; // 20 Hz
const MAX_TICKS_PER_UPDATE = 12;
const AUTO_WAVE_DELAY = 2;
const MIN_TOWER_GAP = 1.8;
const EVENT_CAPACITY = 768;
/** Сколько последних строк хранит лента событий (feed). */
const FEED_MAX = 6;

/**
 * Детерминированная симуляция матча на фиксированном тике 20 Hz.
 * Чистый TS: рендер и UI только читают состояние и вызывают команды.
 */
export class Simulation implements CombatHost {
  static readonly TICK = TICK;

  readonly map: MapDef;
  readonly diff: DifficultyDef;
  readonly path: PathSystem;
  readonly enemies: Enemy[] = [];
  readonly towers: Tower[] = [];
  readonly events: SimEvent[] = [];
  eventCount = 0;

  time = 0;
  /** Доля незавершённого тика 0..1 — для интерполяции рендера. */
  alpha = 0;
  cash: number;
  baseHp: number;
  readonly baseMaxHp: number;
  wave = 0;
  readonly totalWaves: number;
  status: SimStatus = 'playing';
  speed: SimSpeed = 1;
  paused = false;
  autoSkip = false;
  metaCoins = 0;
  metaGems = 0;
  /** Убито врагов (статистика для квестов). */
  kills = 0;
  /** Установлено юнитов за матч. */
  placedUnits = 0;
  /** Полностью зачищенных волн (для прогресса волн). */
  clearedWaves = 0;
  /** Урон проданных башен: не теряется для рангов. */
  soldDamage = 0;
  /** Лента событий (последние 6 строк); обновляется только при старте/зачистке волны. */
  readonly feed: string[] = [];
  /** Сколько врагов каждого типа убито (для Index). Заполняется лениво, без аллокаций в кадре. */
  readonly killsByType: Partial<Record<EnemyId, number>> = {};

  private readonly combat: CombatSystem;
  private readonly spawner = new WaveSpawner();
  private readonly pool: Enemy[] = [];
  private outstanding: number[] = [0];
  private cleared: boolean[] = [false];
  private acc = 0;
  private uidCounter = 1;
  private autoTimer = 0;
  private readonly spawnCb: (id: EnemyId, hpMul: number, speedMul: number) => void;

  /** cashMul — множитель стартового Cash (бонус ранга). */
  constructor(mapId: MapId, difficulty: Difficulty, cashMul = 1) {
    this.map = MAPS[mapId];
    this.diff = DIFFICULTIES[difficulty];
    this.path = new PathSystem(this.map);
    this.cash = Math.round(this.diff.startCash * cashMul);
    this.baseHp = this.baseMaxHp = this.diff.baseHp;
    this.totalWaves = this.diff.waves;
    this.combat = new CombatSystem(this);
    for (let i = 0; i < EVENT_CAPACITY; i++) this.events.push({ kind: 0, x: 0, z: 0, v: 0, w: 0, id: 0 });
    this.spawnCb = (id, hpMul, speedMul) => this.spawnEnemy(id, hpMul, speedMul);
  }

  get projectiles(): readonly Projectile[] {
    return this.combat.projectiles;
  }

  /** Добавляет строку в ленту, храня не более FEED_MAX последних. Вызывать только из редких событий. */
  private pushFeed(line: string): void {
    if (this.feed.length >= FEED_MAX) this.feed.shift();
    this.feed.push(line);
  }

  /** Весь нанесённый урон матча: проданные башни + живые. */
  totalDamageDealt(): number {
    let sum = this.soldDamage;
    for (let i = 0; i < this.towers.length; i++) sum += this.towers[i].totalDamage;
    return sum;
  }

  get clearedWavesCount(): number {
    return this.clearedWaves;
  }

  /** Прогресс матча по зачищенным волнам, 0..100 (0 для Endless). */
  get waveProgressPct(): number {
    return this.totalWaves > 0 ? Math.min(100, Math.floor((this.clearedWaves / this.totalWaves) * 100)) : 0;
  }

  // ───────────────────────── события ─────────────────────────

  emit(kind: number, x: number, z: number, v: number, w: number, id: number): void {
    if (this.eventCount >= EVENT_CAPACITY) return;
    const e = this.events[this.eventCount++];
    e.kind = kind;
    e.x = x;
    e.z = z;
    e.v = v;
    e.w = w;
    e.id = id;
  }

  /** Потребитель вызывает после чтения events[0..eventCount). */
  clearEvents(): void {
    this.eventCount = 0;
  }

  addCash(n: number): void {
    this.cash += n;
  }

  // ───────────────────────── управление ─────────────────────────

  setSpeed(s: SimSpeed): void {
    this.speed = s;
  }

  setPaused(p: boolean): void {
    this.paused = p;
  }

  setAutoSkip(a: boolean): void {
    this.autoSkip = a;
    if (a) this.autoTimer = 0;
  }

  /** Можно ли сейчас запустить следующую волну (кнопка Skip / Next Wave). */
  get canStartWave(): boolean {
    if (this.status !== 'playing' || !this.spawner.done) return false;
    return this.totalWaves === 0 || this.wave < this.totalWaves;
  }

  startNextWave(): boolean {
    if (!this.canStartWave) return false;
    this.wave++;
    const w = generateWave(this.wave, this.diff);
    this.outstanding[this.wave] = waveEnemyCount(w);
    this.cleared[this.wave] = false;
    this.spawner.start(w);
    this.autoTimer = 0;
    this.emit(EV.WaveStart, 0, 0, this.wave, 0, 0);
    this.pushFeed(`Wave ${this.wave} started!`);
    return true;
  }

  // ───────────────────────── главный цикл ─────────────────────────

  /** Вызывать каждый кадр с реальным dt (секунды). */
  update(realDt: number): void {
    if (this.paused || this.status !== 'playing') return;
    this.acc += realDt * this.speed;
    let n = 0;
    while (this.acc >= TICK && this.status === 'playing') {
      this.tick(TICK);
      this.acc -= TICK;
      if (++n >= MAX_TICKS_PER_UPDATE) {
        this.acc = 0;
        break;
      }
    }
    this.alpha = this.acc / TICK;
  }

  private tick(dt: number): void {
    this.time += dt;
    const en = this.enemies;
    for (let i = 0; i < en.length; i++) {
      en[i].px = en[i].x;
      en[i].pz = en[i].z;
    }

    this.spawner.update(dt, this.spawnCb);
    if (this.autoSkip && this.canStartWave) {
      this.autoTimer += dt;
      if (this.autoTimer >= AUTO_WAVE_DELAY) this.startNextWave();
    }

    this.moveEnemies(dt);
    this.combat.update(dt);
    this.reap();
  }

  private spawnEnemy(id: EnemyId, hpMul: number, speedMul: number): void {
    const def = ENEMIES[id];
    const e = this.pool.pop() ?? new Enemy();
    e.uid = this.uidCounter++;
    e.typeId = id;
    e.def = def;
    e.wave = this.wave;
    e.maxHp = e.hp = def.hp * hpMul;
    e.dist = 0;
    e.speedMul = speedMul;
    e.slow = e.slowTimer = e.burnDps = e.burnTimer = 0;
    e.burnTower = null;
    e.clock = (e.uid % 5) * 0.3;
    e.healClock = e.stunClock = 0;
    e.dashing = false;
    e.hitFlash = 0;
    this.path.positionAt(0, e);
    e.px = e.x;
    e.pz = e.z;
    e.heading = this.path.headingAt(0);
    this.enemies.push(e);
    this.emit(EV.Spawn, e.x, e.z, 0, 0, e.uid);
  }

  private moveEnemies(dt: number): void {
    const en = this.enemies;
    const total = this.path.total;
    for (let i = 0; i < en.length; i++) {
      const e = en[i];
      if (e.hp <= 0) continue;
      const d = e.def;
      const v = d.speed * e.speedMul * (1 - e.slow) * (e.dashing ? d.dashMul : 1);
      e.dist += v * dt;
      if (e.dist >= total) {
        e.dist = total;
        this.path.positionAt(total, e);
        this.leak(e);
        continue;
      }
      this.path.positionAt(e.dist, e);
      e.heading = this.path.headingAt(e.dist);
    }
  }

  private leak(e: Enemy): void {
    this.baseHp -= e.def.leak;
    this.emit(EV.Leak, e.x, e.z, e.def.leak, 0, e.uid);
    e.hp = 0; // удалится в reap(); награду за прорыв не даём
    e.dist = -1; // маркер прорыва
    if (this.baseHp <= 0) {
      this.baseHp = 0;
      this.status = 'lost';
      this.emit(EV.GameOver, 0, 0, this.wave, 0, 0);
    }
  }

  /** Удаляет мёртвых/прорвавшихся врагов (swap-remove), выдаёт награды. */
  private reap(): void {
    const en = this.enemies;
    for (let i = en.length - 1; i >= 0; i--) {
      const e = en[i];
      if (e.hp > 0) continue;
      if (e.dist >= 0) {
        const reward = Math.round(e.def.reward * this.diff.rewardMul);
        this.cash += reward;
        this.kills++;
        this.killsByType[e.typeId] = (this.killsByType[e.typeId] ?? 0) + 1;
        this.emit(EV.Kill, e.x, e.z, reward, e.def.boss ? 1 : 0, e.uid);
      }
      const w = e.wave;
      en[i] = en[en.length - 1];
      en.pop();
      e.uid = 0;
      this.pool.push(e);
      this.outstanding[w]--;
      this.checkWaveClear(w);
    }
  }

  private checkWaveClear(w: number): void {
    if (this.cleared[w] || this.outstanding[w] > 0 || this.status !== 'playing') return;
    this.cleared[w] = true;
    this.clearedWaves++;
    const bonus = generateWave(w, this.diff).clearBonus;
    this.cash += bonus;
    this.pushFeed(`Wave Cleared! +$${bonus}!`);
    for (let i = 0; i < this.towers.length; i++) {
      const t = this.towers[i];
      if (t.unit.attack === 'farm') {
        const inc = t.stats.waveIncome;
        t.earned += inc;
        this.cash += inc;
        this.emit(EV.Cash, t.x, t.z, inc, 0, t.uid);
        this.pushFeed(`${t.unit.name} donated you +$${inc}!`);
      }
    }
    this.emit(EV.WaveClear, 0, 0, w, bonus, 0);
    if (this.totalWaves === 0) {
      const r = endlessReward(w);
      this.metaCoins += r.coins;
      this.metaGems += r.gems;
    } else if (w >= this.totalWaves) {
      this.status = 'won';
      this.emit(EV.Victory, 0, 0, w, 0, 0);
    }
  }

  // ───────────────────────── башни ─────────────────────────

  towerCount(id: UnitId): number {
    let n = 0;
    for (let i = 0; i < this.towers.length; i++) if (this.towers[i].unitId === id) n++;
    return n;
  }

  /** Причина отказа или null, если ставить можно. */
  placeError(id: UnitId, x: number, z: number): 'cash' | 'limit' | 'map_limit' | 'blocked' | 'over' | null {
    if (this.status !== 'playing') return 'over';
    if (this.towers.length >= MAX_TOWERS_ON_MAP) return 'map_limit';
    const u = UNITS[id];
    if (u.limit > 0 && this.towerCount(id) >= u.limit) return 'limit';
    if (!this.path.isBuildable(x, z)) return 'blocked';
    const ts = this.towers;
    for (let i = 0; i < ts.length; i++) {
      const dx = ts[i].x - x;
      const dz = ts[i].z - z;
      if (dx * dx + dz * dz < MIN_TOWER_GAP * MIN_TOWER_GAP) return 'blocked';
    }
    if (this.cash < u.placeCost) return 'cash';
    return null;
  }

  placeTower(id: UnitId, x: number, z: number, facing = 0): Tower | null {
    if (this.placeError(id, x, z) !== null) return null;
    const u = UNITS[id];
    const t = new Tower();
    t.uid = this.uidCounter++;
    t.unitId = id;
    t.unit = u;
    t.x = x;
    t.z = z;
    t.facing = facing;
    t.aim = facing;
    t.invested = u.placeCost;
    this.cash -= u.placeCost;
    this.towers.push(t);
    this.placedUnits++;
    this.emit(EV.Place, x, z, 1, 0, t.uid);
    return t;
  }

  findTower(uid: number): Tower | null {
    for (let i = 0; i < this.towers.length; i++) if (this.towers[i].uid === uid) return this.towers[i];
    return null;
  }

  /** Цена следующего апгрейда или -1, если достигнут максимум. */
  nextUpgradeCost(t: Tower): number {
    return t.level >= t.unit.levels.length ? -1 : t.unit.levels[t.level].upgradeCost;
  }

  upgradeTower(uid: number): boolean {
    const t = this.findTower(uid);
    if (!t || this.status !== 'playing') return false;
    const cost = this.nextUpgradeCost(t);
    if (cost < 0 || this.cash < cost) return false;
    this.cash -= cost;
    t.invested += cost;
    t.level++;
    this.emit(EV.Upgrade, t.x, t.z, t.level, 0, t.uid);
    return true;
  }

  sellValue(t: Tower): number {
    return Math.floor(t.invested * SELL_REFUND);
  }

  sellTower(uid: number): boolean {
    const i = this.towers.findIndex((t) => t.uid === uid);
    if (i < 0 || this.status !== 'playing') return false;
    const t = this.towers[i];
    const v = this.sellValue(t);
    this.cash += v;
    this.soldDamage += t.totalDamage;
    this.towers.splice(i, 1);
    this.emit(EV.Sell, t.x, t.z, v, 0, t.uid);
    return true;
  }

  setTargetMode(uid: number, mode: TargetMode): void {
    const t = this.findTower(uid);
    if (t) t.mode = mode;
  }

  // ───────────────────────── для HUD ─────────────────────────

  /** Живой босс (для Boss HP Bar) или null. */
  get boss(): Enemy | null {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.def.boss && e.hp > 0) return e;
    }
    return null;
  }

  result(): MatchResult {
    const won = this.status === 'won';
    const endless = this.totalWaves === 0;
    let coins = this.metaCoins;
    let gems = this.metaGems;
    if (won) {
      coins += this.diff.winCoins;
      gems += this.diff.winGems;
    } else if (!endless) {
      // Утешительная награда: 1 монета за достигнутую волну.
      coins += this.wave;
    }
    return {
      won,
      wave: this.wave,
      coins,
      gems,
      kills: this.kills,
      killedTypes: (Object.keys(this.killsByType) as EnemyId[]).filter((k) => (this.killsByType[k] ?? 0) > 0),
      totalDamage: this.totalDamageDealt(),
      placedUnits: this.placedUnits,
      insaneWin: won && (this.diff.id === 'insane' || this.diff.id === 'nightmare'),
    };
  }
}
