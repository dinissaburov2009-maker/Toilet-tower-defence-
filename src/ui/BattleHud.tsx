import { DIFFICULTIES, MAPS } from '../core/data/maps';
import { UNITS } from '../core/data/units';
import type { SimSpeed } from '../core/Simulation';
import type { Difficulty } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { useMatchStore } from '../store/matchStore';
import { TowerInspector } from './TowerInspector';
import { UnitIcon } from './Portrait';
import './battle.css';

const fmt = (n: number): string => {
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
};

const DIFF_NAMES: Record<Difficulty, string> = {
  easy: DIFFICULTIES.easy.name,
  normal: DIFFICULTIES.normal.name,
  hard: DIFFICULTIES.hard.name,
  insane: DIFFICULTIES.insane.name,
  nightmare: DIFFICULTIES.nightmare.name,
  endless: DIFFICULTIES.endless.name,
};

/** Цикл скорости симуляции: 1 -> 1.5 -> 2 -> 1. */
const NEXT_SPEED: Record<SimSpeed, SimSpeed> = { 1: 1.5, 1.5: 2, 2: 1 };

/** Боевой HUD: волна, HP базы, Cash, скорость, пауза, Auto-Skip, босс-бар, слоты колоды. */
export function BattleHud() {
  const mapId = useMatchStore((s) => s.mapId);
  const difficulty = useMatchStore((s) => s.difficulty);
  const cash = useMatchStore((s) => s.cash);
  const baseHp = useMatchStore((s) => s.baseHp);
  const baseMaxHp = useMatchStore((s) => s.baseMaxHp);
  const wave = useMatchStore((s) => s.wave);
  const totalWaves = useMatchStore((s) => s.totalWaves);
  const status = useMatchStore((s) => s.status);
  const speed = useMatchStore((s) => s.speed);
  const paused = useMatchStore((s) => s.paused);
  const autoSkip = useMatchStore((s) => s.autoSkip);
  const canStartWave = useMatchStore((s) => s.canStartWave);
  const boss = useMatchStore((s) => s.boss);
  const loadout = useMatchStore((s) => s.loadout);
  const counts = useMatchStore((s) => s.counts);
  const totalPlaced = useMatchStore((s) => s.totalPlaced);
  const maxUnits = useMatchStore((s) => s.maxUnits);
  const placing = useMatchStore((s) => s.placing);
  const camMode = useMatchStore((s) => s.camMode);
  const toggleCamMode = useMatchStore((s) => s.toggleCamMode);
  const outcome = useMatchStore((s) => s.outcome);
  const startPlacing = useMatchStore((s) => s.startPlacing);
  const cancelPlacing = useMatchStore((s) => s.cancelPlacing);
  const startWave = useMatchStore((s) => s.startWave);
  const setSpeed = useMatchStore((s) => s.setSpeed);
  const togglePause = useMatchStore((s) => s.togglePause);
  const toggleAutoSkip = useMatchStore((s) => s.toggleAutoSkip);
  const quit = useMatchStore((s) => s.quit);
  const leave = useMatchStore((s) => s.leave);
  const startMatch = useMatchStore((s) => s.startMatch);

  if (!mapId || !difficulty) return null;

  const hpPct = baseMaxHp > 0 ? Math.max(0, Math.min(100, (baseHp / baseMaxHp) * 100)) : 0;
  const hpLow = hpPct <= 30;
  const waveText = totalWaves > 0 ? `${wave}/${totalWaves}` : `${wave}`;
  const playing = status === 'playing';
  const showWaveBtn = playing && canStartWave && (totalWaves === 0 || wave < totalWaves);

  const ui = () => {
    sound.unlock();
    sound.play('ui');
  };

  const onSpeed = () => {
    ui();
    setSpeed(NEXT_SPEED[speed]);
  };

  const onSlot = (id: (typeof loadout)[number]) => {
    ui();
    startPlacing(id);
  };

  const onWave = () => {
    sound.unlock();
    startWave();
  };

  const restart = () => {
    ui();
    startMatch(mapId, difficulty);
  };

  const bossPct = boss && boss.maxHp > 0 ? Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100)) : 0;

  return (
    <div className="bh">
      <div className="bh-top">
        <div className="bh-row">
          <div className="bh-chip bh-wave">
            <small>{MAPS[mapId].name} · {DIFF_NAMES[difficulty]}</small>
            <b>Волна {waveText}</b>
          </div>
          <div className={`bh-hp ${hpLow ? 'low' : ''}`} aria-label="Здоровье базы">
            <div className="bh-hp-fill" style={{ width: `${hpPct}%` }} />
            <span>❤ {baseHp}/{baseMaxHp}</span>
          </div>
          <div className="bh-chip bh-cash">
            💰 {fmt(cash)}
            <small>👥 {totalPlaced}/{maxUnits}</small>
          </div>
        </div>

        <div className="bh-row bh-tools">
          <button
            className={`cx-btn ${camMode === 'char' ? 'green' : 'purple'} bh-cam`}
            onClick={() => {
              ui();
              toggleCamMode();
            }}
            aria-label="Переключить камеру"
          >
            {camMode === 'char' ? '👤 Персонаж' : '🦅 Обзор'}
          </button>
          <button className="cx-btn blue bh-sq" onClick={onSpeed} aria-label="Скорость">
            x{speed}
          </button>
          <button className={`cx-btn ${autoSkip ? 'green' : 'gray'} bh-sq`} onClick={() => { ui(); toggleAutoSkip(); }} aria-label="Авто-старт волн">
            Auto
          </button>
          <button className="cx-btn orange bh-sq" onClick={() => { ui(); togglePause(); }} aria-label="Пауза">
            {paused ? '▶' : '❚❚'}
          </button>
        </div>

        {boss && (
          <div className="bh-boss">
            <span>{boss.name}</span>
            <div className="bh-boss-bar">
              <div style={{ width: `${bossPct}%` }} />
            </div>
          </div>
        )}
      </div>

      <div className={`bh-bottom ${camMode === 'char' ? 'char' : 'view'}`}>
        <TowerInspector />

        {placing && (
          <div className="bh-place">
            <span>Тапни по земле, чтобы поставить · {UNITS[placing].name}</span>
            <button className="cx-btn red bh-sq" onClick={() => { ui(); cancelPlacing(); }}>
              Отмена
            </button>
          </div>
        )}

        {showWaveBtn && !placing && (
          <button className="cx-btn yellow bh-wavebtn" onClick={onWave}>
            ▶ Волна {wave + 1}
          </button>
        )}

        <div className="bh-slots">
          {loadout.map((id, i) => {
            const u = UNITS[id];
            const n = counts[id];
            const limited = u.limit > 0;
            const full = (limited && n >= u.limit) || totalPlaced >= maxUnits;
            const poor = cash < u.placeCost;
            const off = !playing || full;
            return (
              <button
                key={id}
                className={`bh-slot r-${u.rarity} ${placing === id ? 'on' : ''} ${poor ? 'poor' : ''}`}
                disabled={off}
                onClick={() => onSlot(id)}
                aria-label={`${u.name}, слот ${i + 1}`}
              >
                <span className="bh-slot-n">{i + 1}</span>
                <UnitIcon id={id} size={44} />
                <span className="bh-slot-cost">
                  ${fmt(u.placeCost)}
                  {limited && <i> {n}/{u.limit}</i>}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {paused && playing && !outcome && (
        <div className="bh-modal">
          <div className="bh-card">
            <h2 className="cx-title">Пауза</h2>
            <button className="cx-btn green bh-big" onClick={() => { ui(); togglePause(); }}>
              Продолжить
            </button>
            <button className="cx-btn red bh-big" onClick={() => { ui(); quit(); }}>
              {difficulty === 'endless' ? 'Завершить и забрать награду' : 'Сдаться'}
            </button>
          </div>
        </div>
      )}

      {outcome && (
        <div className="bh-modal">
          <div className={`bh-card ${outcome.won ? 'win' : 'lose'}`}>
            <h2 className="cx-title">{outcome.won ? 'Победа!' : outcome.abandoned ? 'Матч завершён' : 'Поражение'}</h2>
            <p className="bh-sub">Волна {outcome.wave}</p>
            <div className="bh-rewards">
              <span>🪙 +{outcome.coins}</span>
              <span>💎 +{outcome.gems}</span>
            </div>
            {outcome.totalDamage > 0 && <p className="bh-note">Урон за матч: {fmt(outcome.totalDamage)}</p>}
            {outcome.rankUp && <p className="bh-note">Новый ранг: {outcome.rankUp}!</p>}
            {outcome.newBestWave && <p className="bh-note">Новый рекорд Endless!</p>}
            {outcome.unlockedMap && <p className="bh-note">Открыта карта: {MAPS[outcome.unlockedMap].name}</p>}
            <button className="cx-btn blue bh-big" onClick={restart}>
              Заново
            </button>
            <button className="cx-btn gray bh-big" onClick={() => { ui(); leave(); }}>
              Выйти
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
