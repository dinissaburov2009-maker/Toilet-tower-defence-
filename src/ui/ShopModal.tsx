import { useState, type ReactNode } from 'react';
import { UNITS, unitsByRarity } from '../core/data/units';
import { sound } from '../audio/SoundEngine';
import {
  BOOSTERS,
  BOOSTER_KINDS,
  BOOSTER_MINUTES,
  CRATES,
  crateCost,
  dailyReward,
  dayKey,
  useMetaStore,
  type BoosterKind,
  type CrateCount,
  type CrateKind,
  type SummonResult,
} from '../store/metaStore';
import { CrateReveal } from './CrateReveal';
import { Modal, RARITIES, RARITY_NAMES, fmtNum, uiClick } from './common';
import './units.css';

/**
 * Exclusive Shop!: вкладки Crates / Boosters / Daily & Codes.
 *  - Titan Crate (Mythic/Godly) и Spider Crate (в основном Epic) — только за Gems, Buy 1 / 3 / 10;
 *  - бустеры 2x Coins / 2x Luck — за монеты или гемы (активация — Your Units! -> Items);
 *  - ежедневная награда и промокоды (PEAK2026, TITAN, SKIBIDI).
 */

type Tab = 'crates' | 'boosters' | 'daily';
const SHOP_CRATES: CrateKind[] = ['titan', 'spider'];
const COUNTS: CrateCount[] = [1, 3, 10];

function yesterdayKey(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return dayKey(d);
}

function Gem({ amount }: { amount: number }) {
  return (
    <span className="sc-money">
      <span className="cx-gem" />
      {fmtNum(amount)}
    </span>
  );
}

function Coin({ amount }: { amount: number }) {
  return (
    <span className="sc-money">
      <span className="cx-coin">$</span>
      {fmtNum(amount)}
    </span>
  );
}

interface Props {
  onClose: () => void;
}

export function ShopModal({ onClose }: Props) {
  const coins = useMetaStore((s) => s.coins);
  const gems = useMetaStore((s) => s.gems);
  const boosters = useMetaStore((s) => s.boosters);
  const lastDaily = useMetaStore((s) => s.lastDaily);
  const dailyStreak = useMetaStore((s) => s.dailyStreak);
  const summon = useMetaStore((s) => s.summon);
  const buyBooster = useMetaStore((s) => s.buyBooster);
  const claimDaily = useMetaStore((s) => s.claimDaily);
  const redeemCode = useMetaStore((s) => s.redeemCode);

  const [tab, setTab] = useState<Tab>('crates');
  const [crate, setCrate] = useState<CrateKind>('titan');
  const [results, setResults] = useState<SummonResult[] | null>(null);
  const [last, setLast] = useState<{ crate: CrateKind; count: CrateCount }>({ crate: 'titan', count: 1 });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [code, setCode] = useState('');

  const claimable = lastDaily !== dayKey();
  const nextStreak = claimable ? (lastDaily === yesterdayKey() ? dailyStreak + 1 : 1) : dailyStreak;
  const preview = dailyReward(nextStreak);

  const buyCrate = (c: CrateKind, count: CrateCount): void => {
    sound.unlock();
    const r = summon(count, Math.random, c);
    if (!r) {
      sound.play('hit');
      setMsg({ ok: false, text: 'Не хватает Gems. Награды — во вкладке Daily и в Quests.' });
      return;
    }
    sound.play('summon');
    setMsg(null);
    setLast({ crate: c, count });
    setResults(r);
  };

  const buyBoost = (kind: BoosterKind, currency: 'coins' | 'gems'): void => {
    sound.unlock();
    if (!buyBooster(kind, currency, 1)) {
      sound.play('hit');
      setMsg({ ok: false, text: currency === 'coins' ? 'Не хватает Coins.' : 'Не хватает Gems.' });
      return;
    }
    sound.play('coin');
    setMsg({ ok: true, text: `${BOOSTERS[kind].name} куплен. Активируй в Units -> Items.` });
  };

  const onClaim = (): void => {
    sound.unlock();
    const r = claimDaily();
    if (!r.ok) {
      sound.play('hit');
      return;
    }
    sound.play('coin');
    setMsg({ ok: true, text: `Получено: +$${fmtNum(r.coins)} и ${fmtNum(r.gems)} Gems · серия ${r.streak}` });
  };

  const onRedeem = (): void => {
    sound.unlock();
    const r = redeemCode(code);
    if (r.ok && r.reward) {
      sound.play('upgrade');
      const parts: string[] = [];
      if (r.reward.coins > 0) parts.push(`+$${fmtNum(r.reward.coins)}`);
      if (r.reward.gems > 0) parts.push(`+${fmtNum(r.reward.gems)} Gems`);
      setMsg({ ok: true, text: `Код принят: ${parts.join(' ')}` });
      setCode('');
      return;
    }
    sound.play('hit');
    setMsg({ ok: false, text: r.reason === 'used' ? 'Этот код уже использован.' : r.reason === 'empty' ? 'Введи код.' : 'Такого кода нет.' });
  };

  // ───────── результат открытия ящика ─────────
  if (results) {
    const def = CRATES[last.crate];
    return (
      <Modal title="Exclusive Shop!" onClose={onClose} lockBackdrop>
        <CrateReveal
          results={results}
          onBack={() => setResults(null)}
          againLabel={`Ещё x${last.count}`}
          againDisabled={gems < crateCost(def, last.count)}
          onAgain={() => buyCrate(last.crate, last.count)}
        />
      </Modal>
    );
  }

  const def = CRATES[crate];
  const tabBtn = (id: Tab, label: string, cls: string): ReactNode => (
    <button
      type="button"
      className={`cx-btn ${cls} ${tab === id ? 'yu-on' : ''}`}
      onClick={() => {
        uiClick();
        setTab(id);
        setMsg(null);
      }}
    >
      {label}
    </button>
  );

  return (
    <Modal title="Exclusive Shop!" onClose={onClose} wide>
      <div className="yu">
        <div className="yu-tabs">
          {tabBtn('crates', 'Crates', 'purple')}
          {tabBtn('boosters', 'Boosters', 'orange')}
          {tabBtn('daily', 'Daily', 'green')}
        </div>

        <div className="yu-main">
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

          {tab === 'crates' && (
            <>
              <div className="sc-crates">
                {SHOP_CRATES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`sc-crate ${c} ${crate === c ? 'on' : ''}`}
                    onClick={() => {
                      uiClick();
                      setCrate(c);
                      setMsg(null);
                    }}
                  >
                    <span className="box" />
                    {CRATES[c].name}
                    <small>
                      <Gem amount={CRATES[c].cost} />
                    </small>
                  </button>
                ))}
              </div>

              <div className="sc-zone">
                <div className="lh-sec">Шансы — {def.name}</div>
                {RARITIES.filter((r) => def.chance[r] > 0).map((r) => (
                  <div key={r} className={`sc-rate r-${r}`} title={unitsByRarity(r).map((id) => UNITS[id].name).join(', ')}>
                    <b>{RARITY_NAMES[r]}</b>
                    <span>{def.chance[r]}%</span>
                  </div>
                ))}
                <div className="sc-note">
                  Возможные юниты: {RARITIES.filter((r) => def.chance[r] > 0).flatMap((r) => unitsByRarity(r).map((id) => UNITS[id].name)).join(', ')}. Дубликат сразу продаётся в монеты.
                </div>
              </div>

              <div className="sh-buy">
                {COUNTS.map((n) => (
                  <button key={n} type="button" className={`cx-btn ${n === 10 ? 'yellow' : 'green'}`} disabled={gems < crateCost(def, n)} onClick={() => buyCrate(crate, n)}>
                    Buy {n}
                    {n === 3 ? ' (5% OFF)' : n === 10 ? ' (10% OFF)' : ''}
                    <small>
                      <Gem amount={crateCost(def, n)} />
                    </small>
                  </button>
                ))}
              </div>
            </>
          )}

          {tab === 'boosters' && (
            <div className="sh-list">
              {BOOSTER_KINDS.map((k) => {
                const b = BOOSTERS[k];
                return (
                  <div key={k} className="sh-item">
                    <div className="sh-item-info">
                      <b>{b.name}</b>
                      <span>
                        {b.desc} · {BOOSTER_MINUTES} минут
                      </span>
                      <span>В запасе: {boosters[k]}</span>
                    </div>
                    <div className="sh-item-buy">
                      <button type="button" className="cx-btn green" disabled={coins < b.coinCost} onClick={() => buyBoost(k, 'coins')}>
                        <Coin amount={b.coinCost} />
                      </button>
                      <button type="button" className="cx-btn blue" disabled={gems < b.gemCost} onClick={() => buyBoost(k, 'gems')}>
                        <Gem amount={b.gemCost} />
                      </button>
                    </div>
                  </div>
                );
              })}
              <div className="yu-hint">Активация и таймеры — Units -&gt; Items.</div>
            </div>
          )}

          {tab === 'daily' && (
            <>
              <div className="sc-zone">
                <div className="lh-sec">Ежедневная награда</div>
                <div className="sh-daily">
                  <div>
                    <div className="sh-streak">Серия: {dailyStreak} дн.</div>
                    <div className="sc-note">
                      {claimable ? 'Сегодня' : 'Следующая'}: ${fmtNum(preview.coins)} + {fmtNum(preview.gems)} Gems
                    </div>
                  </div>
                  <button type="button" className="cx-btn green" disabled={!claimable} onClick={onClaim}>
                    {claimable ? 'Claim' : 'Завтра'}
                  </button>
                </div>
              </div>

              <div className="sc-zone">
                <div className="lh-sec">Промокод</div>
                <div className="sh-code">
                  <input
                    className="yu-search"
                    value={code}
                    maxLength={24}
                    placeholder="Введи код"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    onChange={(e) => {
                      setCode(e.target.value);
                      setMsg(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') onRedeem();
                    }}
                  />
                  <button type="button" className="cx-btn yellow" onClick={onRedeem}>
                    Redeem
                  </button>
                </div>
              </div>
            </>
          )}

          {msg && <div className={`lh-box sh-msg ${msg.ok ? 'good' : 'bad'}`}>{msg.text}</div>}
        </div>
      </div>
    </Modal>
  );
}
