import { useEffect, useState } from 'react';
import { PITY_GODLY, PITY_MYTHIC, UNITS, getSummonStock } from '../core/data/units';
import type { Rarity, UnitId } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { AUTO_SELL_RARITIES, CRATES, DUPLICATE_COINS, effectiveChance, useMetaStore, type CrateKind, type SummonResult } from '../store/metaStore';
import { CoinIcon, GemIcon, Modal, RARITY_NAMES, RARITY_RANK, dec, fmtNum, revealSound, uiClick } from './common';
import { UnitIcon } from './Portrait';
import { UnitTip } from './UnitTip';
import './units.css';

/**
 * Summon!: три колонки. Слева — текущая ротация (getSummonStock) выбранного ящика с шансами, тап — белый тултип юнита.
 * В центре — «Crates»: таймер «Resetting in», Basic Crate (100 Coins) / Mythic Crate (900 Coins), Summon 1 и Summon 10 (10% OFF).
 * Справа за рамкой — Auto Sell (Basic, Uncommon, Rare, Epic, Legendary: Off / On); на узком экране он внутри карточки.
 * Снизу по центру за рамкой — кнопка Index. Результат — карточки с 3D-портретами, переворачиваются по очереди.
 */

const CRATE_ORDER: CrateKind[] = ['basic', 'mythic'];

function bestRarity(list: SummonResult[]): Rarity {
  let best: Rarity = 'basic';
  for (const r of list) if (RARITY_RANK[r.rarity] > RARITY_RANK[best]) best = r.rarity;
  return best;
}

function Money({ crate, amount }: { crate: CrateKind; amount: number }) {
  return (
    <span className="sc-money">
      {CRATES[crate].currency === 'coins' ? <CoinIcon size={20} /> : <GemIcon size={20} />}
      {fmtNum(amount)}
    </span>
  );
}

function fmtTimer(sec: number): string {
  const t = Math.max(0, sec);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

interface Props {
  onClose: () => void;
  /** Открыть каталог Index (кнопка показывается, только если передан). */
  onOpenIndex?: () => void;
}

export function SummonModal({ onClose, onOpenIndex }: Props) {
  const coins = useMetaStore((s) => s.coins);
  const gems = useMetaStore((s) => s.gems);
  const pity = useMetaStore((s) => s.pity);
  const summon = useMetaStore((s) => s.summon);
  const luckUntil = useMetaStore((s) => s.boostUntil.luck);
  const totalDamage = useMetaStore((s) => s.stats.totalDamage);
  const autoSell = useMetaStore((s) => s.autoSell);
  const setAutoSell = useMetaStore((s) => s.setAutoSell);

  const [crate, setCrate] = useState<CrateKind>('basic');
  const [results, setResults] = useState<SummonResult[] | null>(null);
  const [shown, setShown] = useState(0);
  const [last, setLast] = useState<{ count: 1 | 10; crate: CrateKind }>({ count: 1, crate: 'basic' });
  const [msg, setMsg] = useState('');
  const [tip, setTip] = useState<{ id: UnitId; rect: DOMRect } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const revealing = results !== null && shown < results.length;

  // таймер ротации тикает раз в секунду, пока открыто основное окно
  useEffect(() => {
    if (results) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [results]);

  useEffect(() => {
    if (!results || shown >= results.length) return;
    const delay = results.length === 1 ? 650 : 380;
    const id = window.setTimeout(() => {
      revealSound(results[shown].rarity);
      setShown(shown + 1);
    }, delay);
    return () => window.clearTimeout(id);
  }, [results, shown]);

  const balanceOf = (c: CrateKind): number => (CRATES[c].currency === 'coins' ? coins : gems);
  const priceOf = (c: CrateKind, n: 1 | 10): number => (n === 10 ? CRATES[c].cost10 : CRATES[c].cost);

  const doSummon = (count: 1 | 10, c: CrateKind): void => {
    sound.unlock();
    const r = summon(count, Math.random, c);
    if (!r) {
      sound.play('hit');
      setMsg(CRATES[c].currency === 'coins' ? 'Not enough Coins.' : 'Not enough Gems. Codes and rewards are in Shop / Quests.');
      return;
    }
    sound.play('summon');
    setMsg('');
    setLast({ count, crate: c });
    setResults(r);
    setShown(0);
  };

  const skip = (): void => {
    if (!results || !revealing) return;
    revealSound(bestRarity(results));
    setShown(results.length);
  };

  // ───────── результат ─────────
  if (results) {
    const done = !revealing;
    const newCount = results.filter((r) => r.isNew).length;
    const refund = results.reduce((a, r) => a + r.refund, 0);
    return (
      <Modal title="Summon!" onClose={onClose} lockBackdrop>
        <div className={`sm-stage ${results.length === 1 ? 'one' : ''}`} onClick={skip}>
          {results.map((r, i) => {
            const open = i < shown;
            const u = UNITS[r.unitId];
            return (
              <div key={i} className={`sm-card ${open ? `open r-${r.rarity}` : ''}`}>
                {open ? (
                  <>
                    <div className="sm-icon">
                      <UnitIcon id={r.unitId} size={results.length === 1 ? 92 : 56} />
                    </div>
                    <div className="sm-name">{u.name}</div>
                    <div className="sm-rar">{RARITY_NAMES[r.rarity]}</div>
                    {r.isNew ? <div className="sm-tag new">NEW</div> : <div className="sm-tag dup">{r.sold ? `+$${fmtNum(r.refund)}` : `x${r.copies}`}</div>}
                  </>
                ) : (
                  <div className="sm-back">?</div>
                )}
              </div>
            );
          })}
        </div>
        {done ? (
          <>
            <div className="lh-box" style={{ textAlign: 'center' }}>
              New: {newCount}
              {refund > 0 ? ` · auto sold: +$${fmtNum(refund)}` : ''}
            </div>
            <div className="lb-row">
              <button type="button" className="cx-btn gray" onClick={() => { uiClick(); setResults(null); }}>
                Back
              </button>
              <button
                type="button"
                className={`cx-btn ${last.crate === 'mythic' ? 'purple' : 'green'}`}
                disabled={balanceOf(last.crate) < priceOf(last.crate, last.count)}
                onClick={() => doSummon(last.count, last.crate)}
              >
                Again x{last.count}
              </button>
            </div>
          </>
        ) : (
          <div className="lh-box" style={{ textAlign: 'center', opacity: 0.8 }}>Tap to skip</div>
        )}
      </Modal>
    );
  }

  // ───────── основное окно ─────────
  const def = CRATES[crate];
  const luckOn = luckUntil > now;
  const rates = effectiveChance(def.chance, luckOn, totalDamage);
  const mythicLeft = Math.max(1, PITY_MYTHIC - pity.mythic);
  const godlyLeft = Math.max(1, PITY_GODLY - pity.godly);
  const stock = getSummonStock(now);
  const slots = crate === 'mythic' ? stock.mythic : stock.basic;

  const autoSellPanel = (
    <div className="sc-auto">
      <div className="sc-auto-title">Auto Sell</div>
      {AUTO_SELL_RARITIES.map((r) => (
        <div key={r} className={`sc-auto-row r-${r}`}>
          <span className="sc-auto-name">{RARITY_NAMES[r]}</span>
          <button
            type="button"
            className={`sc-auto-tgl ${autoSell[r] ? 'on' : ''}`}
            aria-pressed={autoSell[r]}
            title={`+$${fmtNum(DUPLICATE_COINS[r])} per copy`}
            onClick={() => {
              uiClick();
              setAutoSell(r, !autoSell[r]);
            }}
          >
            {autoSell[r] ? 'On' : 'Off'}
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <Modal
      title="Summon!"
      onClose={onClose}
      wide
      cardClass="sc-win"
      sub={`Resetting in: ${fmtTimer(stock.resetInSec)}`}
      footer={
        onOpenIndex ? (
          <button type="button" className="sc-index" onClick={() => { uiClick(); onOpenIndex(); }}>
            Index
          </button>
        ) : null
      }
      side={<div className="sc-side">{autoSellPanel}</div>}
    >
      <div className="sc">
        <div className="sc-zones">
          {/* левая колонка: ротация выбранного ящика */}
          <div className="sc-col">
            <div className="sc-head">{def.name}{luckOn ? ' · 2x Luck' : ''}</div>
            <div className="sc-stock">
              {slots.map((sl) => (
                <button
                  key={sl.unitId}
                  type="button"
                  className={`sc-rate r-${sl.rarity}`}
                  onClick={(e) => {
                    uiClick();
                    setTip({ id: sl.unitId, rect: e.currentTarget.getBoundingClientRect() });
                  }}
                >
                  <UnitIcon id={sl.unitId} size={34} />
                  <span className="sc-rate-txt">
                    <i>{UNITS[sl.unitId].name}</i>
                    <b>{dec(rates[sl.rarity])}%</b>
                  </span>
                </button>
              ))}
            </div>
            <div className="sc-pity">
              Mythic+ in <b>{mythicLeft}</b> · Godly in <b>{godlyLeft}</b>
            </div>
          </div>

          {/* центральная колонка: ящики и покупка */}
          <div className="sc-col sc-mid">
            <div className="sc-head">Crates</div>
            <div className="sc-crates">
              {CRATE_ORDER.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`sc-crate ${c} ${crate === c ? 'on' : ''}`}
                  onClick={() => {
                    uiClick();
                    setCrate(c);
                    setMsg('');
                  }}
                >
                  <span className="box" />
                  <span className="sc-crate-name">{CRATES[c].name}</span>
                  <Money crate={c} amount={CRATES[c].cost} />
                </button>
              ))}
            </div>
            <div className="sc-buy">
              <button type="button" className="cx-btn green sc-b1" disabled={balanceOf(crate) < priceOf(crate, 1)} onClick={() => doSummon(1, crate)}>
                Summon 1
                <small>
                  <Money crate={crate} amount={priceOf(crate, 1)} />
                </small>
              </button>
              <div className="sc-b10wrap">
                <button type="button" className="cx-btn green sc-b10" disabled={balanceOf(crate) < priceOf(crate, 10)} onClick={() => doSummon(10, crate)}>
                  Summon 10
                  <small>
                    <Money crate={crate} amount={priceOf(crate, 10)} />
                  </small>
                </button>
                <span className="sc-off">10% OFF</span>
              </div>
            </div>
            {msg && <div className="sc-msg">{msg}</div>}
          </div>

          {/* на узком экране Auto Sell внутри карточки */}
          <div className="sc-col sc-auto-inline">{autoSellPanel}</div>
        </div>
      </div>
      {tip && <UnitTip id={tip.id} anchor={tip.rect} onClose={() => setTip(null)} />}
    </Modal>
  );
}
