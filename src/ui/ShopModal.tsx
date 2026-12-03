import { useState, type ReactNode } from 'react';
import { unitsByRarity } from '../core/data/units';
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
import { CoinIcon, GemIcon, Modal, RARITIES, dec, fmtNum } from './common';
import { UnitIcon } from './Portrait';
import './units.css';

/**
 * Exclusive Shop!: одна прокручиваемая голубая панель с карточками:
 *  - Injured Titan Crate (сине-голубая; Buy 1 / 3 / 10: 600 / 1800 / 6000 Gems) и Exclusive Spider Crate (фиолетовая; 100 / 300 / 1000 Gems)
 *    с превью юнитов и шансами по редкостям;
 *  - Potions: Coin Boost 2x и Luck Boost 2x за Coins или Gems (активация — Your Units! -> Items);
 *  - Daily & Codes: ежедневная награда и промокоды (PEAK2026, TITAN, SKIBIDI).
 */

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
      <GemIcon size={20} />
      {fmtNum(amount)}
    </span>
  );
}

function Coin({ amount }: { amount: number }) {
  return (
    <span className="sc-money">
      <CoinIcon size={20} />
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
      setMsg({ ok: false, text: 'Not enough Gems. Earn more from Daily rewards and Quests.' });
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
      setMsg({ ok: false, text: currency === 'coins' ? 'Not enough Coins.' : 'Not enough Gems.' });
      return;
    }
    sound.play('coin');
    setMsg({ ok: true, text: `${BOOSTERS[kind].name} bought. Activate it in Units -> Items.` });
  };

  const onClaim = (): void => {
    sound.unlock();
    const r = claimDaily();
    if (!r.ok) {
      sound.play('hit');
      return;
    }
    sound.play('coin');
    setMsg({ ok: true, text: `Claimed: +$${fmtNum(r.coins)} and ${fmtNum(r.gems)} Gems · streak ${r.streak}` });
  };

  const onRedeem = (): void => {
    sound.unlock();
    const r = redeemCode(code);
    if (r.ok && r.reward) {
      sound.play('upgrade');
      const parts: string[] = [];
      if (r.reward.coins > 0) parts.push(`+$${fmtNum(r.reward.coins)}`);
      if (r.reward.gems > 0) parts.push(`+${fmtNum(r.reward.gems)} Gems`);
      setMsg({ ok: true, text: `Code accepted: ${parts.join(' ')}` });
      setCode('');
      return;
    }
    sound.play('hit');
    setMsg({ ok: false, text: r.reason === 'used' ? 'This code was already used.' : r.reason === 'empty' ? 'Enter a code.' : 'Unknown code.' });
  };

  // ───────── результат открытия ящика ─────────
  if (results) {
    const def = CRATES[last.crate];
    return (
      <Modal title="Exclusive Shop!" onClose={onClose} lockBackdrop>
        <CrateReveal
          results={results}
          onBack={() => setResults(null)}
          againLabel={`Again x${last.count}`}
          againDisabled={gems < crateCost(def, last.count)}
          onAgain={() => buyCrate(last.crate, last.count)}
        />
      </Modal>
    );
  }

  const crateCard = (c: CrateKind): ReactNode => {
    const def = CRATES[c];
    const rows = RARITIES.filter((r) => def.chance[r] > 0);
    return (
      <div key={c} className={`sh-crate ${c}`}>
        <div className="sh-crate-name">{def.name}</div>
        <div className="sh-prev">
          {rows.map((r) => {
            const first = unitsByRarity(r)[0];
            return (
              <div key={r} className={`sh-prev-i r-${r}`}>
                {first ? <UnitIcon id={first} size={50} /> : <div className="sh-prev-q">?</div>}
                <b>{dec(def.chance[r])}%</b>
              </div>
            );
          })}
        </div>
        <div className="sh-buy">
          {COUNTS.map((n) => (
            <button key={n} type="button" className="cx-btn green" disabled={gems < crateCost(def, n)} onClick={() => buyCrate(c, n)}>
              <span>Buy {n}:</span>
              <small>
                <Gem amount={crateCost(def, n)} />
              </small>
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <Modal title="Exclusive Shop!" onClose={onClose} wide cardClass="sh-win">
      <div className="sh">
        <div className="sh-bal">
          <div className="cx-pill">
            <CoinIcon size={22} />
            {fmtNum(coins)}
          </div>
          <div className="cx-pill">
            <GemIcon size={22} />
            {fmtNum(gems)}
          </div>
        </div>

        <div className="sh-crates">{SHOP_CRATES.map(crateCard)}</div>

        <div className="sh-sec">Potions</div>
        <div className="sh-potions">
          {BOOSTER_KINDS.map((k) => {
            const b = BOOSTERS[k];
            return (
              <div key={k} className={`sh-potion ${k}`}>
                <div className="sh-potion-name">{k === 'coins' ? 'Coin Boost 2x' : 'Luck Boost 2x'}</div>
                <div className="sh-potion-sub">
                  {BOOSTER_MINUTES} min · In stock: {boosters[k]}
                </div>
                <div className="sh-potion-buy">
                  <button type="button" className="cx-btn yellow" disabled={coins < b.coinCost} onClick={() => buyBoost(k, 'coins')}>
                    <Coin amount={b.coinCost} />
                  </button>
                  <button type="button" className="cx-btn blue" disabled={gems < b.gemCost} onClick={() => buyBoost(k, 'gems')}>
                    <Gem amount={b.gemCost} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="sh-sec">Daily &amp; Codes</div>
        <div className="sh-daily-card">
          <div className="sh-daily">
            <div>
              <div className="sh-streak">Streak: {dailyStreak} d</div>
              <div className="sc-note">
                {claimable ? 'Today' : 'Next'}: ${fmtNum(preview.coins)} + {fmtNum(preview.gems)} Gems
              </div>
            </div>
            <button type="button" className="cx-btn green" disabled={!claimable} onClick={onClaim}>
              {claimable ? 'Claim' : 'Tomorrow'}
            </button>
          </div>
          <div className="sh-code">
            <input
              className="yu-search"
              value={code}
              maxLength={24}
              placeholder="Enter code"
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

        {msg && <div className={`sh-msg ${msg.ok ? 'good' : 'bad'}`}>{msg.text}</div>}
      </div>
    </Modal>
  );
}
