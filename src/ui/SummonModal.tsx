import { useEffect, useState } from 'react';
import { PITY_GODLY, PITY_MYTHIC, UNITS, unitsByRarity } from '../core/data/units';
import type { Rarity } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { AUTO_SELL_RARITIES, CRATES, DUPLICATE_COINS, effectiveChance, useMetaStore, type CrateKind, type SummonResult } from '../store/metaStore';
import { Modal, RARITIES, RARITY_NAMES, fmtNum, uiClick } from './common';
import { UnitIcon } from './Portrait';
import './units.css';

/**
 * Summon!: три зоны (шансы / ящики и покупка / Auto Sell), результат с 3D-портретами.
 * Basic Crate — 100 Coins, обычные шансы; Mythic Crate — 100 Gems, повышенный шанс Epic+.
 * Summon 10 — со скидкой 10%. Дубликаты автоматически продаются в монеты (таблица в зоне Auto Sell).
 */

const RARITY_RANK: Record<Rarity, number> = { basic: 0, rare: 1, epic: 2, mythic: 3, godly: 4 };
const CRATE_ORDER: CrateKind[] = ['basic', 'mythic'];

function revealSound(r: Rarity): void {
  if (r === 'godly') sound.play('godly');
  else if (r === 'mythic' || r === 'epic') sound.play('rare');
  else sound.play('ui');
}

function bestRarity(list: SummonResult[]): Rarity {
  let best: Rarity = 'basic';
  for (const r of list) if (RARITY_RANK[r.rarity] > RARITY_RANK[best]) best = r.rarity;
  return best;
}

function Money({ crate, amount }: { crate: CrateKind; amount: number }) {
  return CRATES[crate].currency === 'coins' ? (
    <span className="sc-money">
      <span className="cx-coin">$</span>
      {fmtNum(amount)}
    </span>
  ) : (
    <span className="sc-money">
      <span className="cx-gem" />
      {fmtNum(amount)}
    </span>
  );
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
  const xp = useMetaStore((s) => s.xp);
  const autoSell = useMetaStore((s) => s.autoSell);
  const setAutoSell = useMetaStore((s) => s.setAutoSell);

  const [crate, setCrate] = useState<CrateKind>('basic');
  const [results, setResults] = useState<SummonResult[] | null>(null);
  const [shown, setShown] = useState(0);
  const [last, setLast] = useState<{ count: 1 | 10; crate: CrateKind }>({ count: 1, crate: 'basic' });
  const [msg, setMsg] = useState('');

  const revealing = results !== null && shown < results.length;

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
      setMsg(CRATES[c].currency === 'coins' ? 'Не хватает Coins.' : 'Не хватает Gems. Коды и награда — в Shop / Quests.');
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
              Новых: {newCount}
              {refund > 0 ? ` · автопродажа: +$${fmtNum(refund)}` : ''}
            </div>
            <div className="lb-row">
              <button type="button" className="cx-btn gray" onClick={() => { uiClick(); setResults(null); }}>
                Назад
              </button>
              <button
                type="button"
                className={`cx-btn ${last.crate === 'mythic' ? 'purple' : 'green'}`}
                disabled={balanceOf(last.crate) < priceOf(last.crate, last.count)}
                onClick={() => doSummon(last.count, last.crate)}
              >
                Ещё x{last.count}
              </button>
            </div>
          </>
        ) : (
          <div className="lh-box" style={{ textAlign: 'center', opacity: 0.8 }}>Тап — пропустить анимацию</div>
        )}
      </Modal>
    );
  }

  // ───────── основное окно ─────────
  const def = CRATES[crate];
  const luckOn = luckUntil > Date.now();
  const rates = effectiveChance(def.chance, luckOn, xp);
  const mythicLeft = Math.max(1, PITY_MYTHIC - pity.mythic);
  const godlyLeft = Math.max(1, PITY_GODLY - pity.godly);

  return (
    <Modal title="Summon!" onClose={onClose} wide>
      <div className="sc">
        <div className="sc-bal">
          <div className="cx-pill">
            <span className="cx-coin">$</span>
            {fmtNum(coins)}
          </div>
          <div className="cx-pill">
            <span className="cx-gem" />
            {fmtNum(gems)}
          </div>
        </div>

        <div className="sc-zones">
          {/* зона 1: шансы */}
          <div className="sc-zone">
            <div className="lh-sec">Шансы — {def.name}{luckOn ? ' (2x Luck)' : ''}</div>
            {RARITIES.map((r) => (
              <div key={r} className={`sc-rate r-${r}`} title={unitsByRarity(r).map((id) => UNITS[id].name).join(', ')}>
                <b>{RARITY_NAMES[r]}</b>
                <span>{Math.round(rates[r] * 10) / 10}%</span>
              </div>
            ))}
            <div className="sc-pity">
              Mythic+ гарантирован через <b>{mythicLeft}</b> · Godly через <b>{godlyLeft}</b>
            </div>
          </div>

          {/* зона 2: ящики */}
          <div className="sc-zone">
            <div className="lh-sec">Ящик</div>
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
                  {CRATES[c].name}
                  <small>
                    <Money crate={c} amount={CRATES[c].cost} />
                  </small>
                </button>
              ))}
            </div>
            <div className="sc-buy">
              <button type="button" className={`cx-btn ${crate === 'mythic' ? 'purple' : 'green'}`} disabled={balanceOf(crate) < priceOf(crate, 1)} onClick={() => doSummon(1, crate)}>
                Summon 1
                <small>
                  <Money crate={crate} amount={priceOf(crate, 1)} />
                </small>
              </button>
              <button type="button" className="cx-btn yellow" disabled={balanceOf(crate) < priceOf(crate, 10)} onClick={() => doSummon(10, crate)}>
                Summon 10 (10% OFF)
                <small>
                  <Money crate={crate} amount={priceOf(crate, 10)} />
                </small>
              </button>
              {onOpenIndex && (
                <button type="button" className="cx-btn blue" onClick={() => { uiClick(); onOpenIndex(); }}>
                  Index!
                </button>
              )}
            </div>
            {msg && <div className="lh-box">{msg}</div>}
          </div>

          {/* зона 3: Auto Sell */}
          <div className="sc-zone">
            <div className="lh-sec">Auto Sell</div>
            <div className="sc-note">Лишние копии выбранных редкостей продаются сразу при призыве. Mythic и Godly копии всегда сохраняются.</div>
            {AUTO_SELL_RARITIES.map((r) => (
              <div key={r} className="sc-auto-row">
                {RARITY_NAMES[r]}
                <span>+${fmtNum(DUPLICATE_COINS[r])}</span>
                <button
                  type="button"
                  className={`sc-auto-tgl ${autoSell[r] ? 'on' : ''}`}
                  aria-pressed={autoSell[r]}
                  onClick={() => { uiClick(); setAutoSell(r, !autoSell[r]); }}
                >
                  {autoSell[r] ? 'On' : 'Off'}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
