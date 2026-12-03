import { useEffect, useMemo, useState } from 'react';
import { LOADOUT_SLOTS, MAX_LEVEL, UNITS, UNIT_IDS } from '../core/data/units';
import type { LevelStats, UnitDef, UnitId } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { BOOSTERS, BOOSTER_KINDS, BOOSTER_MINUTES, sellPrice, sellableOf, useMetaStore } from '../store/metaStore';
import { Modal, RARITIES, RARITY_NAMES, RARITY_RANK, dec, fmtNum, uiClick } from './common';
import { UnitIcon } from './Portrait';
import './units.css';

/**
 * Your Units! — коллекция юнитов (вкладка Units) и предметы (вкладка Items).
 * Карточка статов «X -> Y» (Lvl 1 -> Lvl 5), Equip/Unequip, режим Sell Units, Unequip All, Search.
 * Коллекция хранится экземплярами (instances): x2, x3 на карточке — число копий юнита. Продаются все лишние копии
 * выбранного юнита, одна копия экипированных и стартовых остаётся.
 * Items: бустеры 2x Coins / 2x Luck из запаса (куплены в Shop или получены за квесты), активация на 15 минут.
 */

type Tab = 'units' | 'items';

function typeName(u: UnitDef): string {
  const last = u.levels[u.levels.length - 1];
  if (u.attack === 'farm') return 'Farm';
  if (u.attack === 'beam') return 'Beam';
  if (u.attack === 'pulse' || u.attack === 'cone' || u.attack === 'burst' || last.splash > 0) return 'AOE';
  return 'Single';
}

const fmtLeft = (ms: number): string => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

const dps = (s: LevelStats, u: UnitDef): number => (u.attack === 'beam' ? s.damage : (s.damage * s.shots) / s.cooldown);

interface Row {
  k: string;
  from: string;
  to: string;
}

function statRows(u: UnitDef): Row[] {
  const a = u.levels[0];
  const b = u.levels[Math.min(MAX_LEVEL, u.levels.length) - 1];
  if (u.attack === 'farm') {
    return [
      { k: 'Cash / волна', from: fmtNum(a.waveIncome), to: fmtNum(b.waveIncome) },
      { k: 'Cash / тик', from: String(a.tickIncome), to: String(b.tickIncome) },
      { k: 'Cooldown', from: `${dec(a.cooldown)}s`, to: `${dec(b.cooldown)}s` },
    ];
  }
  return [
    { k: u.attack === 'beam' ? 'Damage/s' : 'Damage', from: fmtNum(a.damage * a.shots), to: fmtNum(b.damage * b.shots) },
    { k: 'Cooldown', from: u.attack === 'beam' ? '—' : `${dec(a.cooldown)}s`, to: u.attack === 'beam' ? '—' : `${dec(b.cooldown)}s` },
    { k: 'DPS', from: fmtNum(dps(a, u)), to: fmtNum(dps(b, u)) },
    { k: 'Range', from: dec(a.range), to: dec(b.range) },
  ];
}

interface Props {
  onClose: () => void;
  /** Открыть Summon (из карточки закрытого юнита). */
  onOpenSummon: () => void;
}

export function YourUnitsModal({ onClose, onOpenSummon }: Props) {
  const owned = useMetaStore((s) => s.owned);
  const copies = useMetaStore((s) => s.copies);
  const loadoutUids = useMetaStore((s) => s.loadout);
  const instances = useMetaStore((s) => s.instances);
  const loadoutUnitIds = useMetaStore((s) => s.loadoutUnitIds);
  /** unitId экипированных экземпляров по слотам (в сторе колода хранит uid экземпляров). */
  const loadout = useMemo(() => loadoutUnitIds(), [loadoutUnitIds, loadoutUids, instances]);
  const coins = useMetaStore((s) => s.coins);
  const toggleLoadout = useMetaStore((s) => s.toggleLoadout);
  const clearLoadout = useMetaStore((s) => s.clearLoadout);
  const sellUnits = useMetaStore((s) => s.sellUnits);
  const boosters = useMetaStore((s) => s.boosters);
  const boostUntil = useMetaStore((s) => s.boostUntil);
  const activateBooster = useMetaStore((s) => s.activateBooster);
  const [now, setNow] = useState(() => Date.now());

  // таймеры бустеров тикают раз в секунду, пока открыта вкладка Items

  const [tab, setTab] = useState<Tab>('units');
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState<UnitId | null>(null);
  const [sellMode, setSellMode] = useState(false);
  const [picked, setPicked] = useState<UnitId[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (tab !== 'items') return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [tab]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return UNIT_IDS.filter((id) => !q || UNITS[id].name.toLowerCase().includes(q)).sort((a, b) => {
      const oa = owned.includes(a) ? 0 : 1;
      const ob = owned.includes(b) ? 0 : 1;
      if (oa !== ob) return oa - ob;
      return RARITY_RANK[UNITS[a].rarity] - RARITY_RANK[UNITS[b].rarity] || UNITS[a].name.localeCompare(UNITS[b].name);
    });
  }, [query, owned]);

  const sellable = (id: UnitId): number => sellableOf(copies, loadout, id);
  const canSell = (id: UnitId): boolean => sellable(id) > 0;
  const gain = picked.reduce((a, id) => a + sellPrice(id) * sellable(id), 0);
  const pickedCount = picked.reduce((a, id) => a + sellable(id), 0);

  const onTap = (id: UnitId): void => {
    uiClick();
    setMsg('');
    if (sellMode) {
      if (!canSell(id)) {
        sound.play('hit');
        setMsg(
          owned.includes(id) ? 'Нет лишних копий: стартовых и экипированных юнитов остаётся одна копия.' : 'Этого юнита нет в коллекции.',
        );
        return;
      }
      setConfirm(false);
      setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
      return;
    }
    setSel(id);
  };

  const toggleSell = (): void => {
    uiClick();
    setSellMode((v) => !v);
    setPicked([]);
    setConfirm(false);
    setSel(null);
    setMsg('');
  };

  const doSell = (): void => {
    if (picked.length === 0) return;
    if (!confirm) {
      uiClick();
      setConfirm(true);
      return;
    }
    const g = sellUnits(picked);
    sound.play('coin');
    setMsg(`Продано: ${pickedCount} шт. · +${fmtNum(g)} $`);
    setPicked([]);
    setConfirm(false);
  };

  const selDef = sel ? UNITS[sel] : null;
  const selOwned = sel ? owned.includes(sel) : false;
  const selInDeck = sel ? loadout.includes(sel) : false;

  const onEquip = (): void => {
    if (!sel || !selOwned) return;
    if (!selInDeck && loadout.length >= LOADOUT_SLOTS) {
      sound.play('hit');
      setMsg('Колода полна — сними кого-нибудь.');
      return;
    }
    toggleLoadout(sel);
    sound.play(selInDeck ? 'sell' : 'place');
    setMsg('');
  };

  return (
    <Modal title="Your Units!" onClose={onClose} wide>
      <div className="yu">
        <div className="yu-tabs">
          <button type="button" className={`cx-btn blue ${tab === 'units' ? 'yu-on' : ''}`} onClick={() => { uiClick(); setTab('units'); }}>
            Units
          </button>
          <button type="button" className={`cx-btn purple ${tab === 'items' ? 'yu-on' : ''}`} onClick={() => { uiClick(); setTab('items'); }}>
            Items
          </button>
        </div>

        {tab === 'items' ? (
          <div className="yu-main">
            <div className="lh-box">
              <div className="lh-log-ver">Бустеры</div>
              {BOOSTER_KINDS.map((k) => {
                const left = boostUntil[k] - now;
                const on = left > 0;
                return (
                  <div key={k} className="yu-boost">
                    <div>
                      <b>{BOOSTERS[k].name}</b>
                      <span className="yu-hint" style={{ textAlign: 'left' }}>
                        {BOOSTERS[k].desc} · {BOOSTER_MINUTES} минут
                      </span>
                      <span className="yu-hint" style={{ textAlign: 'left' }}>
                        В запасе: {boosters[k]}
                      </span>
                      {on && <span className="yu-boost-on">Активен: {fmtLeft(left)}</span>}
                    </div>
                    <button
                      type="button"
                      className="cx-btn green"
                      disabled={boosters[k] <= 0}
                      onClick={() => {
                        sound.unlock();
                        if (activateBooster(k)) {
                          sound.play('upgrade');
                          setNow(Date.now());
                          setMsg(`${BOOSTERS[k].name} активирован на ${BOOSTER_MINUTES} минут.`);
                        } else sound.play('hit');
                      }}
                    >
                      {on ? 'Добавить' : 'Activate'}
                    </button>
                  </div>
                );
              })}
              {msg && <div className="yu-hint">{msg}</div>}
              <div className="yu-hint">Бустеры покупаются в Shop или выдаются за квесты.</div>
            </div>
          </div>
        ) : (
          <div className="yu-main">
            <div className="yu-deck">
              <span className="lh-sec">Колода {loadout.length}/{LOADOUT_SLOTS}</span>
              <div className="yu-deck-row">
                {Array.from({ length: LOADOUT_SLOTS }, (_, i) => {
                  const id = loadout[i];
                  return id ? (
                    <UnitIcon key={i} id={id} size={40} />
                  ) : (
                    <div key={i} className="yu-empty">
                      {i + 1}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="yu-grid">
              {list.map((id) => {
                const u = UNITS[id];
                const has = owned.includes(id);
                const inDeck = loadout.includes(id);
                const on = sellMode ? picked.includes(id) : sel === id;
                return (
                  <button key={id} type="button" className={`yu-cell ${on ? 'sel' : ''} ${sellMode && has && !canSell(id) ? 'dim' : ''}`} onClick={() => onTap(id)} aria-label={u.name}>
                    <UnitIcon id={id} size={58} equipped={inDeck} locked={!has} />
                    <span className="yu-cost">{has ? `$${u.placeCost}` : '???'}</span>
                    <span className="yu-nm">{has ? u.name : 'Locked'}</span>
                    {has && (copies[id] ?? 1) > 1 && <span className="yu-cnt">x{copies[id]}</span>}
                    {sellMode && picked.includes(id) && <span className="yu-sell-mark">SELL x{sellable(id)}</span>}
                  </button>
                );
              })}
              {list.length === 0 && <div className="lh-box">Ничего не найдено.</div>}
            </div>

            {selDef && sel && !sellMode && (
              <div className={`yu-card r-${selDef.rarity}`}>
                <div className="yu-card-head">
                  <UnitIcon id={sel} size={64} locked={!selOwned} />
                  <div>
                    <div className="cx-title">{selOwned ? selDef.name : 'Не открыт'}</div>
                    <div className="yu-rar">{RARITY_NAMES[selDef.rarity]} · {typeName(selDef)}</div>
                    <div className="yu-rar">{selDef.role}</div>
                  </div>
                </div>
                {selOwned ? (
                  <>
                    <div className="yu-rows">
                      {statRows(selDef).map((r) => (
                        <div key={r.k} className="yu-row">
                          <span>{r.k}:</span>
                          <b>
                            {r.from} <i>→</i> {r.to}
                          </b>
                        </div>
                      ))}
                      <div className="yu-row">
                        <span>Placement:</span>
                        <b>${selDef.placeCost}</b>
                      </div>
                    </div>
                    <button type="button" className={`cx-btn ${selInDeck ? 'red' : 'green'}`} onClick={() => { onEquip(); }}>
                      {selInDeck ? 'Unequip' : 'Equip'}
                    </button>
                  </>
                ) : (
                  <button type="button" className="cx-btn yellow" onClick={() => { uiClick(); onOpenSummon(); }}>
                    Выбить в Summon
                  </button>
                )}
              </div>
            )}

            {msg && <div className="lh-box yu-msg">{msg}</div>}

            <div className="yu-bar">
              <button type="button" className={`cx-btn ${sellMode ? 'gray' : 'orange'}`} onClick={toggleSell}>
                {sellMode ? 'Cancel' : 'Sell Units'}
              </button>
              {sellMode ? (
                <button type="button" className={`cx-btn ${confirm ? 'red' : 'green'}`} disabled={picked.length === 0} onClick={doSell}>
                  {picked.length === 0 ? 'Выбери юнитов' : confirm ? `Точно? +${fmtNum(gain)} $` : `Sell ${picked.length} · +${fmtNum(gain)} $`}
                </button>
              ) : (
                <button
                  type="button"
                  className="cx-btn red"
                  disabled={loadout.length === 0}
                  onClick={() => {
                    uiClick();
                    clearLoadout();
                    sound.play('sell');
                  }}
                >
                  Unequip All
                </button>
              )}
              <input
                className="yu-search"
                type="search"
                inputMode="search"
                placeholder="Search…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Поиск юнита"
              />
            </div>
            {sellMode && <div className="yu-hint">Баланс: ${fmtNum(coins)} · продаются только юниты вне колоды (не стартовые). Фильтр редкости: {RARITIES.map((r) => RARITY_NAMES[r]).join(' / ')}</div>}
          </div>
        )}
      </div>
    </Modal>
  );
}
