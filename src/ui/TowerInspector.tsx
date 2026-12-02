import type { TargetMode } from '../core/types';
import { UNITS } from '../core/data/units';
import { useMatchStore, type TowerStatsView } from '../store/matchStore';
import { sound } from '../audio/SoundEngine';
import { UnitIcon } from './Portrait';

const MODES: { id: TargetMode; label: string }[] = [
  { id: 'first', label: 'Первый' },
  { id: 'last', label: 'Последний' },
  { id: 'strongest', label: 'Сильный' },
  { id: 'closest', label: 'Ближний' },
];

const fmt = (n: number): string => {
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
};

const dec = (n: number): string => (Math.round(n * 100) / 100).toString();

interface RowProps {
  label: string;
  cur: string;
  next: string | null;
}

function Row({ label, cur, next }: RowProps) {
  return (
    <div className="ti-row">
      <span className="ti-k">{label}</span>
      <span className="ti-v">
        {cur}
        {next !== null && next !== cur && <em> → {next}</em>}
      </span>
    </div>
  );
}

function statRows(attack: string, cur: TowerStatsView, next: TowerStatsView | null): RowProps[] {
  const rows: RowProps[] = [];
  const beam = attack === 'beam';
  rows.push({ label: beam ? 'Урон/сек' : 'Урон', cur: fmt(cur.damage), next: next ? fmt(next.damage) : null });
  if (!beam) rows.push({ label: 'КД, с', cur: dec(cur.cooldown), next: next ? dec(next.cooldown) : null });
  rows.push({ label: 'Радиус', cur: dec(cur.range), next: next ? dec(next.range) : null });
  if (cur.splash > 0) rows.push({ label: 'Сплэш', cur: dec(cur.splash), next: next ? dec(next.splash) : null });
  return rows;
}

/** Панель выбранной башни: статы, приоритет цели, Upgrade / Sell. */
export function TowerInspector() {
  const t = useMatchStore((s) => s.selected);
  const placing = useMatchStore((s) => s.placing);
  const selectTower = useMatchStore((s) => s.selectTower);
  const setMode = useMatchStore((s) => s.setTargetMode);
  const upgrade = useMatchStore((s) => s.upgradeSelected);
  const sell = useMatchStore((s) => s.sellSelected);

  if (!t || placing) return null;

  const unit = UNITS[t.unitId];
  const farm = t.attack === 'farm';
  const income = unit.levels[t.level - 1].waveIncome;
  const nextIncome = t.level < t.maxLevel ? unit.levels[t.level].waveIncome : null;

  const onUpgrade = () => {
    sound.unlock();
    if (!upgrade()) sound.play('hit');
  };
  const onSell = () => {
    sound.unlock();
    sell();
  };
  const onMode = (m: TargetMode) => {
    sound.unlock();
    sound.play('ui');
    setMode(m);
  };

  return (
    <div className={`ti r-${unit.rarity}`}>
      <div className="ti-head">
        <UnitIcon id={t.unitId} size={42} />
        <div className="ti-title">
          <b>{t.name}</b>
          <span className="ti-lvl">
            Lvl {t.level}/{t.maxLevel}
          </span>
          {t.stunned && <span className="ti-stun">⚡ оглушена</span>}
        </div>
        <button className="cx-btn red ti-x" aria-label="Закрыть" onClick={() => selectTower(null)}>
          ✕
        </button>
      </div>

      <div className="ti-rows">
        {farm ? (
          <>
            <Row label="Доход/волна" cur={`💰${fmt(income)}`} next={nextIncome !== null ? `💰${fmt(nextIncome)}` : null} />
            <Row label="Принесла" cur={`💰${fmt(t.earned)}`} next={null} />
          </>
        ) : (
          <>
            {statRows(t.attack, t.cur, t.next).map((r) => (
              <Row key={r.label} label={r.label} cur={r.cur} next={r.next} />
            ))}
            <Row label="Всего урона" cur={fmt(t.totalDamage)} next={null} />
          </>
        )}
      </div>

      {!farm && (
        <div className="ti-modes" role="group" aria-label="Приоритет цели">
          {MODES.map((m) => (
            <button key={m.id} className={`ti-mode ${t.mode === m.id ? 'on' : ''}`} onClick={() => onMode(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
      )}

      <div className="ti-actions">
        <button className="cx-btn green ti-btn up" disabled={!t.canUpgrade} onClick={onUpgrade}>
          {t.upCost < 0 ? 'MAX' : `Улучшить 💰${fmt(t.upCost)}`}
        </button>
        <button className="cx-btn red ti-btn sell" onClick={onSell}>
          Продать 💰{fmt(t.sellValue)}
        </button>
      </div>
    </div>
  );
}
