import { MAPS } from '../core/data/maps';
import { UNITS } from '../core/data/units';
import type { SimSpeed } from '../core/Simulation';
import { sound } from '../audio/SoundEngine';
import { useMatchStore } from '../store/matchStore';
import { TowerInspector } from './TowerInspector';

const fmt = (n: number): string => {
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
};

const DIFF_NAMES = { easy: 'Easy', normal: 'Normal', nightmare: 'Nightmare', endless: 'Endless' } as const;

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
  const placing = useMatchStore((s) => s.placing);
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
    setSpeed((speed % 3 + 1) as SimSpeed);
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
          <div className="bh-chip bh-cash">💰 {fmt(cash)}</div>
        </div>

        <div className="bh-row bh-tools">
          <button className="bh-btn" onClick={onSpeed} aria-label="Скорость">
            x{speed}
          </button>
          <button className={`bh-btn ${autoSkip ? 'on' : ''}`} onClick={() => { ui(); toggleAutoSkip(); }} aria-label="Авто-старт волн">
            Auto
          </button>
          <button className="bh-btn" onClick={() => { ui(); togglePause(); }} aria-label="Пауза">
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

      <div className="bh-bottom">
        <TowerInspector />

        {placing && (
          <div className="bh-place">
            <span>Тапни по карте, чтобы поставить · {UNITS[placing].name}</span>
            <button className="bh-btn" onClick={() => { ui(); cancelPlacing(); }}>
              Отмена
            </button>
          </div>
        )}

        {showWaveBtn && !placing && (
          <button className="bh-wavebtn" onClick={onWave}>
            ▶ Волна {wave + 1}
          </button>
        )}

        <div className="bh-slots">
          {loadout.map((id) => {
            const u = UNITS[id];
            const n = counts[id];
            const limited = u.limit > 0;
            const full = limited && n >= u.limit;
            const poor = cash < u.placeCost;
            const off = !playing || full;
            return (
              <button
                key={id}
                className={`bh-slot r-${u.rarity} ${placing === id ? 'on' : ''} ${poor ? 'poor' : ''}`}
                disabled={off}
                onClick={() => onSlot(id)}
              >
                <span className="bh-slot-name">{u.name}</span>
                <span className="bh-slot-cost">
                  💰{fmt(u.placeCost)}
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
            <h2>Пауза</h2>
            <button className="bh-big" onClick={() => { ui(); togglePause(); }}>
              Продолжить
            </button>
            <button className="bh-big danger" onClick={() => { ui(); quit(); }}>
              {difficulty === 'endless' ? 'Завершить и забрать награду' : 'Сдаться'}
            </button>
          </div>
        </div>
      )}

      {outcome && (
        <div className="bh-modal">
          <div className={`bh-card ${outcome.won ? 'win' : 'lose'}`}>
            <h2>{outcome.won ? 'Победа!' : outcome.abandoned ? 'Матч завершён' : 'Поражение'}</h2>
            <p className="bh-sub">Волна {outcome.wave}</p>
            <div className="bh-rewards">
              <span>🪙 +{outcome.coins}</span>
              <span>💎 +{outcome.gems}</span>
            </div>
            {outcome.newBestWave && <p className="bh-note">Новый рекорд Endless!</p>}
            {outcome.unlockedMap && <p className="bh-note">Открыта карта: {MAPS[outcome.unlockedMap].name}</p>}
            <button className="bh-big" onClick={restart}>
              Заново
            </button>
            <button className="bh-big ghost" onClick={() => { ui(); leave(); }}>
              Выйти
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
