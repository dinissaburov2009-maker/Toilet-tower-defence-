import { useEffect, useMemo, useState } from 'react';
import { LOADOUT_SLOTS, UNITS } from '../core/data/units';
import type { UnitId } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { BOOSTERS, BOOSTER_KINDS, BOOSTER_MINUTES, sellPrice, useMetaStore, type BoosterKind } from '../store/metaStore';
import { Modal, RARITY_RANK, fmtNum, uiClick } from './common';
import { UnitIcon } from './Portrait';
import { UnitTip } from './UnitTip';
import './units.css';

/**
 * Your Units!: заголовок «{N} Units», вкладки Units / Items слева за рамкой, сетка круглых портретов по ВСЕМ экземплярам,
 * галочка = в колоде, тап по юниту — белый тултип со статами «X -> Y» и Equip / Unequip.
 * Снизу за рамкой: Sell Units (жёлтая), Unequip All (красная), Search. Sell Units: тап отмечает экземпляры, потом подтверждение.
 * Items: бустеры 2x Coins / 2x Luck из запаса с таймером и Activate.
 */

type Tab = 'units' | 'items';

const BOOSTER_DESC: Record<BoosterKind, string> = {
  coins: 'Doubles Coins from matches & AFK',
  luck: '2x Epic+ chance in Summon',
};

const fmtLeft = (ms: number): string => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

function BagIcon() {
  return (
    <svg viewBox="0 0 64 64" className="yu-tab-ico" aria-hidden="true">
      <path d="M12 57c-4-12 0-24 20-24s24 12 20 24z" fill="#fff" stroke="#0a0a1a" strokeWidth="2.8" strokeLinejoin="round" />
      <path d="M22 45q4 4 8 0M36 45q4 4 8 0" fill="none" stroke="#0a0a1a" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="17" y="7" width="26" height="22" rx="4" fill="#eef3fa" stroke="#0a0a1a" strokeWidth="2.8" />
      <rect x="21" y="12" width="18" height="10" rx="2" fill="#0a0a1a" />
      <rect x="38" y="13" width="12" height="8" rx="2" fill="#fff" stroke="#0a0a1a" strokeWidth="2.4" />
    </svg>
  );
}

function TicketsIcon() {
  return (
    <svg viewBox="0 0 64 64" className="yu-tab-ico" aria-hidden="true">
      <defs>
        <linearGradient id="yuTkB" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6cc4ff" />
          <stop offset="1" stopColor="#1f74e6" />
        </linearGradient>
        <linearGradient id="yuTkO" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd467" />
          <stop offset="1" stopColor="#f08a14" />
        </linearGradient>
        <linearGradient id="yuTkG" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7cf08a" />
          <stop offset="1" stopColor="#1fa836" />
        </linearGradient>
      </defs>
      <g transform="rotate(-14 32 32)">
        <rect x="6" y="14" width="40" height="18" rx="4" fill="url(#yuTkB)" stroke="#0a0a1a" strokeWidth="2.2" />
        <rect x="9" y="16.5" width="34" height="4" rx="2" fill="#fff" opacity="0.35" />
      </g>
      <g transform="rotate(10 32 32)">
        <rect x="18" y="10" width="40" height="18" rx="4" fill="url(#yuTkO)" stroke="#0a0a1a" strokeWidth="2.2" />
        <rect x="21" y="12.5" width="34" height="4" rx="2" fill="#fff" opacity="0.35" />
        <text x="46" y="24" textAnchor="middle" fontFamily="Arial Black, Arial, sans-serif" fontWeight="900" fontSize="13" fill="#fff" stroke="#0a0a1a" strokeWidth="2.2" paintOrder="stroke">
          x2
        </text>
      </g>
      <rect x="10" y="32" width="40" height="22" rx="5" fill="url(#yuTkG)" stroke="#0a0a1a" strokeWidth="2.4" />
      <rect x="13" y="34.5" width="34" height="4.5" rx="2.2" fill="#fff" opacity="0.35" />
      <text x="36" y="49" textAnchor="middle" fontFamily="Arial Black, Arial, sans-serif" fontWeight="900" fontSize="16" fill="#fff" stroke="#0a0a1a" strokeWidth="2.6" paintOrder="stroke">
        x2
      </text>
    </svg>
  );
}

interface Props {
  onClose: () => void;
  /** Открыть Summon (подсказка, если коллекция пуста). */
  onOpenSummon: () => void;
}

interface Tip {
  uid: string;
  unitId: UnitId;
  rect: DOMRect;
}

export function YourUnitsModal({ onClose, onOpenSummon }: Props) {
  const instances = useMetaStore((s) => s.instances);
  const loadout = useMetaStore((s) => s.loadout);
  const coins = useMetaStore((s) => s.coins);
  const toggleLoadoutInstance = useMetaStore((s) => s.toggleLoadoutInstance);
  const clearLoadout = useMetaStore((s) => s.clearLoadout);
  const sellInstances = useMetaStore((s) => s.sellInstances);
  const boosters = useMetaStore((s) => s.boosters);
  const boostUntil = useMetaStore((s) => s.boostUntil);
  const activateBooster = useMetaStore((s) => s.activateBooster);

  const [tab, setTab] = useState<Tab>('units');
  const [query, setQuery] = useState('');
  const [tip, setTip] = useState<Tip | null>(null);
  const [sellMode, setSellMode] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState('');
  const [now, setNow] = useState(() => Date.now());

  // таймеры бустеров тикают раз в секунду, пока открыта вкладка Items
  useEffect(() => {
    if (tab !== 'items') return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [tab]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return instances
      .filter((i) => !q || UNITS[i.unitId].name.toLowerCase().includes(q))
      .sort((a, b) => {
        const ua = UNITS[a.unitId];
        const ub = UNITS[b.unitId];
        return RARITY_RANK[ub.rarity] - RARITY_RANK[ua.rarity] || ua.name.localeCompare(ub.name) || a.uid.localeCompare(b.uid);
      });
  }, [instances, query]);

  const inDeck = (uid: string): boolean => loadout.includes(uid);
  const gain = picked.reduce((a, uid) => {
    const inst = instances.find((i) => i.uid === uid);
    return a + (inst ? sellPrice(inst.unitId) : 0);
  }, 0);

  const onTap = (uid: string, unitId: UnitId, el: HTMLElement): void => {
    uiClick();
    setMsg('');
    if (sellMode) {
      if (inDeck(uid)) {
        sound.play('hit');
        setMsg('Unit is equipped — unequip it first.');
        return;
      }
      setConfirm(false);
      setPicked((p) => (p.includes(uid) ? p.filter((x) => x !== uid) : [...p, uid]));
      return;
    }
    setTip({ uid, unitId, rect: el.getBoundingClientRect() });
  };

  const toggleSell = (): void => {
    uiClick();
    setSellMode((v) => !v);
    setPicked([]);
    setConfirm(false);
    setTip(null);
    setMsg('');
  };

  const doSell = (): void => {
    if (picked.length === 0) return;
    if (!confirm) {
      uiClick();
      setConfirm(true);
      return;
    }
    const n = picked.length;
    const g = sellInstances(picked);
    sound.play(g > 0 ? 'coin' : 'hit');
    setMsg(g > 0 ? `Sold ${n} · +$${fmtNum(g)}` : 'Cannot sell your last unit.');
    setPicked([]);
    setConfirm(false);
  };

  const onEquip = (): void => {
    if (!tip) return;
    const was = inDeck(tip.uid);
    if (!toggleLoadoutInstance(tip.uid)) {
      sound.play('hit');
      setMsg(`Deck is full (${LOADOUT_SLOTS}/${LOADOUT_SLOTS}) — unequip a unit first.`);
      setTip(null);
      return;
    }
    sound.play(was ? 'sell' : 'place');
    setMsg('');
    setTip(null);
  };

  const tabs = (
    <>
      <button type="button" className={`yu-tab ${tab === 'units' ? 'on' : ''}`} onClick={() => { uiClick(); setTab('units'); setTip(null); }}>
        <span className="yu-tab-lbl">Units</span>
        <span className="yu-tab-box">
          <BagIcon />
        </span>
      </button>
      <button type="button" className={`yu-tab ${tab === 'items' ? 'on' : ''}`} onClick={() => { uiClick(); setTab('items'); setTip(null); setSellMode(false); }}>
        <span className="yu-tab-lbl">Items</span>
        <span className="yu-tab-box bare">
          <TicketsIcon />
        </span>
      </button>
    </>
  );

  const search = (
    <div className="yu-searchbox">
      <input
        className="yu-search"
        type="search"
        inputMode="search"
        placeholder="Search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search"
      />
    </div>
  );

  const footer =
    tab === 'units' ? (
      <>
        <button type="button" className="cx-btn yellow yu-fbtn" onClick={sellMode ? doSell : toggleSell}>
          {sellMode ? (picked.length === 0 ? 'Pick units' : confirm ? `Sure? +$${fmtNum(gain)}` : `Sell ${picked.length} · +$${fmtNum(gain)}`) : 'Sell Units'}
        </button>
        {sellMode ? (
          <button type="button" className="cx-btn gray yu-fbtn" onClick={toggleSell}>
            Cancel
          </button>
        ) : (
          <button
            type="button"
            className="cx-btn red yu-fbtn"
            disabled={loadout.length === 0}
            onClick={() => {
              uiClick();
              clearLoadout();
              sound.play('sell');
              setMsg('');
            }}
          >
            Unequip All
          </button>
        )}
        {search}
      </>
    ) : null;

  return (
    <Modal title="Your Units!" onClose={onClose} wide sub={`${instances.length} Units`} left={tabs} footer={footer} footerClass="yu-foot" cardClass="yu-card-win">
      {tab === 'items' ? (
        <div className="yu-items">
          {BOOSTER_KINDS.map((k) => {
            const left = boostUntil[k] - now;
            const on = left > 0;
            return (
              <div key={k} className={`yu-boost ${k}`}>
                <div className="yu-boost-ico">x2</div>
                <div className="yu-boost-info">
                  <b>{BOOSTERS[k].name}</b>
                  <span>{BOOSTER_DESC[k]}</span>
                  <span>
                    {BOOSTER_MINUTES} min · In stock: {boosters[k]}
                  </span>
                  {on && <span className="yu-boost-on">Active: {fmtLeft(left)}</span>}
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
                      setMsg(`${BOOSTERS[k].name} activated for ${BOOSTER_MINUTES} min.`);
                    } else sound.play('hit');
                  }}
                >
                  {on ? 'Add' : 'Activate'}
                </button>
              </div>
            );
          })}
          {msg && <div className="yu-msg">{msg}</div>}
          <div className="yu-hint">Boosters are bought in Shop or earned from quests.</div>
        </div>
      ) : (
        <>
          <div className="yu-grid">
            {list.map((inst) => {
              const u = UNITS[inst.unitId];
              const eq = inDeck(inst.uid);
              const on = sellMode && picked.includes(inst.uid);
              return (
                <button
                  key={inst.uid}
                  type="button"
                  className={`yu-cell ${on ? 'sel' : ''} ${sellMode && eq ? 'dim' : ''}`}
                  onClick={(e) => onTap(inst.uid, inst.unitId, e.currentTarget)}
                  aria-label={u.name}
                >
                  <UnitIcon id={inst.unitId} size={76} equipped={eq} />
                  <span className={`yu-cost ${sellMode ? 'sell' : ''}`}>{sellMode ? `+$${fmtNum(sellPrice(inst.unitId))}` : `$${fmtNum(u.placeCost)}`}</span>
                  {on && <span className="yu-sell-mark">SELL</span>}
                </button>
              );
            })}
            {list.length === 0 && (
              <div className="yu-empty-msg">
                {instances.length === 0 ? 'No units yet.' : 'Nothing found.'}
                {instances.length === 0 && (
                  <button type="button" className="cx-btn green" onClick={() => { uiClick(); onOpenSummon(); }}>
                    Summon!
                  </button>
                )}
              </div>
            )}
          </div>
          {sellMode && <div className="yu-hint">Coins: ${fmtNum(coins)} · tap units to sell. Equipped units can&apos;t be sold.</div>}
          {msg && <div className="yu-msg">{msg}</div>}
        </>
      )}
      {tip && !sellMode && (
        <UnitTip id={tip.unitId} anchor={tip.rect} onClose={() => setTip(null)}>
          <button type="button" className={`cx-btn ${inDeck(tip.uid) ? 'red' : 'green'} ut-btn`} onClick={onEquip}>
            {inDeck(tip.uid) ? 'Unequip' : 'Equip'}
          </button>
        </UnitTip>
      )}
    </Modal>
  );
}
