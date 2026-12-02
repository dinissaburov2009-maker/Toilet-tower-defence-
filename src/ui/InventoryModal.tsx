import { useMemo, useState } from 'react';
import { LOADOUT_SLOTS, MAX_LEVEL, UNITS, UNIT_IDS } from '../core/data/units';
import type { Rarity, UnitId } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { useMetaStore } from '../store/metaStore';
import { ATTACK_NAMES, Modal, RARITIES, RARITY_NAMES, UNIT_ICON, fmtNum, uiClick, unitStatLines } from './common';

/** Инвентарь: коллекция с фильтром по редкости, осмотр статов, колода на 5 слотов. */

type Filter = 'all' | Rarity;

interface Props {
  onClose: () => void;
  /** Открыть призыв (из подсказки у закрытого юнита). */
  onOpenSummon: () => void;
}

export function InventoryModal({ onClose, onOpenSummon }: Props) {
  const owned = useMetaStore((s) => s.owned);
  const loadout = useMetaStore((s) => s.loadout);
  const toggleLoadout = useMetaStore((s) => s.toggleLoadout);
  const setSlot = useMetaStore((s) => s.setLoadoutSlot);

  const [filter, setFilter] = useState<Filter>('all');
  const [sel, setSel] = useState<UnitId>(loadout[0] ?? owned[0] ?? UNIT_IDS[0]);
  const [msg, setMsg] = useState('');

  const list = useMemo(() => UNIT_IDS.filter((id) => filter === 'all' || UNITS[id].rarity === filter), [filter]);

  const unit = UNITS[sel];
  const isOwned = owned.includes(sel);
  const inDeck = loadout.includes(sel);
  const full = loadout.length >= LOADOUT_SLOTS;

  const lvl1 = unitStatLines(sel, 1);
  const lvlMax = unitStatLines(sel, MAX_LEVEL);
  const maxByLabel = new Map(lvlMax.map((l) => [l.label, l.value]));

  const onToggle = (): void => {
    sound.unlock();
    if (!isOwned) return;
    if (!inDeck && full) {
      sound.play('hit');
      setMsg('Колода полна — сначала убери юнита из слота.');
      return;
    }
    toggleLoadout(sel);
    sound.play(inDeck ? 'sell' : 'place');
    setMsg('');
  };

  return (
    <Modal title="Инвентарь" onClose={onClose} wide>
      <div className="iv-section">Колода в бой ({loadout.length}/{LOADOUT_SLOTS})</div>
      <div className="iv-deck">
        {Array.from({ length: LOADOUT_SLOTS }, (_, i) => {
          const id = loadout[i];
          if (!id) {
            return (
              <div key={i} className="iv-slot empty">
                +
              </div>
            );
          }
          return (
            <button
              key={i}
              className={`iv-slot r-${UNITS[id].rarity}`}
              aria-label={`Убрать ${UNITS[id].name}`}
              onClick={() => {
                uiClick();
                setSlot(i, null);
                setSel(id);
                setMsg('');
              }}
            >
              <span className="iv-ico">{UNIT_ICON[id]}</span>
              <span className="iv-nm">{UNITS[id].name}</span>
            </button>
          );
        })}
      </div>
      {loadout.length === 0 && <p className="lb-note warn">Колода пуста — без юнитов в бой не пойти.</p>}

      <div className="iv-filters">
        {(['all', ...RARITIES] as Filter[]).map((f) => (
          <button
            key={f}
            className={`iv-chip ${f !== 'all' ? `r-${f}` : ''} ${filter === f ? 'on' : ''}`}
            onClick={() => {
              uiClick();
              setFilter(f);
            }}
          >
            {f === 'all' ? 'Все' : RARITY_NAMES[f]}
          </button>
        ))}
      </div>

      <div className="iv-grid">
        {list.map((id) => {
          const u = UNITS[id];
          const has = owned.includes(id);
          return (
            <button
              key={id}
              className={`iv-card r-${u.rarity} ${has ? '' : 'locked'} ${sel === id ? 'sel' : ''}`}
              onClick={() => {
                uiClick();
                setSel(id);
                setMsg('');
              }}
            >
              <span className="iv-ico">{has ? UNIT_ICON[id] : '🔒'}</span>
              <span className="iv-nm">{u.name}</span>
              {loadout.includes(id) && <span className="iv-badge">В колоде</span>}
            </button>
          );
        })}
      </div>

      <div className={`iv-detail r-${unit.rarity}`}>
        <div className="iv-dhead">
          <span className="iv-ico big">{isOwned ? UNIT_ICON[sel] : '🔒'}</span>
          <div>
            <b>{unit.name}</b>
            <div className="iv-dsub">
              {RARITY_NAMES[unit.rarity]} · {ATTACK_NAMES[unit.attack]}
            </div>
            <div className="iv-dsub">{unit.role}</div>
          </div>
        </div>

        <div className="iv-stats">
          <div className="iv-srow head">
            <span />
            <span>Lvl 1</span>
            <span>Lvl {MAX_LEVEL}</span>
          </div>
          {lvl1.map((l) => (
            <div key={l.label} className="iv-srow">
              <span className="ti-k">{l.label}</span>
              <span className="ti-v">{l.value}</span>
              <span className="ti-v mx">{maxByLabel.get(l.label) ?? '—'}</span>
            </div>
          ))}
          <div className="iv-srow">
            <span className="ti-k">Цена установки</span>
            <span className="ti-v">{fmtNum(unit.placeCost)}</span>
            <span className="ti-v mx">{unit.limit > 0 ? `лимит ${unit.limit}` : '—'}</span>
          </div>
        </div>

        {isOwned ? (
          <button className={`lb-btn ${inDeck ? 'danger' : 'primary'}`} onClick={onToggle}>
            {inDeck ? 'Убрать из колоды' : 'В колоду'}
          </button>
        ) : (
          <button
            className="lb-btn gem"
            onClick={() => {
              uiClick();
              onOpenSummon();
            }}
          >
            Не открыт — выбить в Summon
          </button>
        )}
        {msg && <p className="lb-note warn">{msg}</p>}
      </div>
    </Modal>
  );
}
