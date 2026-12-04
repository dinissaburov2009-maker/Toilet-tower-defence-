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
 * Exclusive Shop!: one scrollable blue panel with full-width banners:
 *  - Injured Titan Crate (blue; Buy 1 / 3 / 10: 600 / 1800 / 6000 Gems) and Exclusive Spider Crate (purple; 100 / 300 / 1000 Gems)
 *    with SVG crate art, unit previews and rarity chances;
 *  - Potions: Coin Boost and Luck Boost for Coins or Gems (activate in Your Units! -> Items);
 *  - Daily & Codes: daily reward and promo codes (PEAK2026, TITAN, SKIBIDI).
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

/** Steel tech crate with hazard sign and a glowing camera lens. */
function TitanCrateArt() {
  return (
    <svg className="sh-crate-svg" viewBox="0 0 140 110" aria-hidden="true">
      <defs>
        <linearGradient id="shTitanBody" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#b9cbdc" />
          <stop offset="1" stopColor="#4a5d76" />
        </linearGradient>
        <linearGradient id="shTitanLid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#dbe7f2" />
          <stop offset="1" stopColor="#7c90a8" />
        </linearGradient>
        <radialGradient id="shTitanLens" cx="0.38" cy="0.32" r="0.8">
          <stop offset="0" stopColor="#d8fbff" />
          <stop offset="0.45" stopColor="#2bc9ff" />
          <stop offset="1" stopColor="#0a4a9a" />
        </radialGradient>
        <pattern id="shTitanHaz" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="10" fill="#ffd21f" />
          <rect x="5" width="5" height="10" fill="#14182a" />
        </pattern>
      </defs>
      <ellipse cx="70" cy="102" rx="54" ry="6" fill="rgba(0,0,0,0.3)" />
      <rect x="3" y="56" width="9" height="18" rx="3.5" fill="#34445c" stroke="#0a0a1a" strokeWidth="2" />
      <rect x="128" y="56" width="9" height="18" rx="3.5" fill="#34445c" stroke="#0a0a1a" strokeWidth="2" />
      <rect x="14" y="40" width="112" height="58" rx="7" fill="url(#shTitanBody)" stroke="#0a0a1a" strokeWidth="2" />
      <rect x="14" y="84" width="112" height="9" fill="url(#shTitanHaz)" />
      <rect x="14" y="84" width="112" height="9" fill="none" stroke="#0a0a1a" strokeWidth="1.5" />
      <rect x="25" y="22" width="11" height="76" rx="2" fill="#3b4b61" stroke="#0a0a1a" strokeWidth="2" />
      <rect x="104" y="22" width="11" height="76" rx="2" fill="#3b4b61" stroke="#0a0a1a" strokeWidth="2" />
      <rect x="10" y="22" width="120" height="24" rx="7" fill="url(#shTitanLid)" stroke="#0a0a1a" strokeWidth="2" />
      <rect x="16" y="25" width="108" height="4.5" rx="2.25" fill="rgba(255,255,255,0.45)" />
      <rect x="25" y="22" width="11" height="24" rx="2" fill="#3b4b61" stroke="#0a0a1a" strokeWidth="2" />
      <rect x="104" y="22" width="11" height="24" rx="2" fill="#3b4b61" stroke="#0a0a1a" strokeWidth="2" />
      {[30.5, 109.5].flatMap((x) => [29, 40, 62, 78].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="#d9e4ee" stroke="#0a0a1a" strokeWidth="0.8" />))}
      <polygon points="70,25 82,44 58,44" fill="#ffd21f" stroke="#0a0a1a" strokeWidth="1.8" strokeLinejoin="round" />
      <rect x="69" y="31" width="2" height="7" rx="1" fill="#0a0a1a" />
      <circle cx="70" cy="41" r="1.3" fill="#0a0a1a" />
      <circle cx="70" cy="66" r="21" fill="#2bc9ff" opacity="0.25" />
      <circle cx="70" cy="66" r="16" fill="#1c2336" stroke="#0a0a1a" strokeWidth="2" />
      <circle cx="70" cy="66" r="12.5" fill="#33425f" stroke="#0a0a1a" strokeWidth="1.2" />
      <circle cx="70" cy="66" r="9" fill="url(#shTitanLens)" stroke="#0a0a1a" strokeWidth="1.4" />
      <circle cx="66.5" cy="62.5" r="2.6" fill="#fff" opacity="0.9" />
      <circle cx="73.5" cy="70" r="1.2" fill="#fff" opacity="0.55" />
      <rect x="44" y="70" width="14" height="4" rx="2" fill="#2bc9ff" stroke="#0a0a1a" strokeWidth="1" />
      <rect x="82" y="70" width="14" height="4" rx="2" fill="#2bc9ff" stroke="#0a0a1a" strokeWidth="1" />
    </svg>
  );
}

/** Dark purple metal chest with spider legs and a white web. */
function SpiderCrateArt() {
  const lid = 'M12 54 Q12 22 70 22 Q128 22 128 54 Z';
  const legs = ['M16 66 Q4 58 6 44', 'M16 74 Q1 74 3 90', 'M16 82 Q7 90 11 101'];
  return (
    <svg className="sh-crate-svg" viewBox="0 0 140 110" aria-hidden="true">
      <defs>
        <linearGradient id="shSpiderBody" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6a38b0" />
          <stop offset="1" stopColor="#1e0f3d" />
        </linearGradient>
        <linearGradient id="shSpiderLid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8a50d8" />
          <stop offset="1" stopColor="#32185f" />
        </linearGradient>
        <clipPath id="shSpiderClip">
          <path d={lid} />
        </clipPath>
      </defs>
      <ellipse cx="70" cy="102" rx="54" ry="6" fill="rgba(0,0,0,0.3)" />
      {legs.map((d) => (
        <g key={d}>
          <path d={d} fill="none" stroke="#0a0a1a" strokeWidth="5" strokeLinecap="round" />
          <path d={d} fill="none" stroke="#8a5ad0" strokeWidth="2" strokeLinecap="round" />
          <path d={d} fill="none" stroke="#0a0a1a" strokeWidth="5" strokeLinecap="round" transform="translate(140 0) scale(-1 1)" />
          <path d={d} fill="none" stroke="#8a5ad0" strokeWidth="2" strokeLinecap="round" transform="translate(140 0) scale(-1 1)" />
        </g>
      ))}
      <rect x="16" y="52" width="108" height="46" rx="6" fill="url(#shSpiderBody)" stroke="#0a0a1a" strokeWidth="2" />
      <path d={lid} fill="url(#shSpiderLid)" stroke="#0a0a1a" strokeWidth="2" strokeLinejoin="round" />
      <g clipPath="url(#shSpiderClip)" fill="none" stroke="#fff" strokeLinecap="round" opacity="0.85">
        <path d="M70 26 L34 54 M70 26 L52 54 M70 26 L70 54 M70 26 L88 54 M70 26 L106 54" strokeWidth="1.2" />
        <path d="M44 46 Q70 38 96 46 M54 38 Q70 33 86 38 M36 53 Q70 44 104 53" strokeWidth="1.1" />
      </g>
      <path d="M40 54 Q40 32 52 24 M100 54 Q100 32 88 24" fill="none" stroke="#14072a" strokeWidth="6" strokeLinecap="round" />
      <path d="M40 54 Q40 32 52 24 M100 54 Q100 32 88 24" fill="none" stroke="#9a6ae0" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="12" y="50" width="116" height="9" rx="3" fill="#1a0d33" stroke="#0a0a1a" strokeWidth="2" />
      <rect x="16" y="52" width="108" height="2" fill="rgba(255,255,255,0.3)" />
      <circle cx="70" cy="70" r="16" fill="#b24dff" opacity="0.3" />
      <circle cx="70" cy="70" r="11" fill="#1a0d33" stroke="#0a0a1a" strokeWidth="2" />
      <g stroke="#d9b8ff" strokeWidth="1.4" strokeLinecap="round" fill="none">
        <path d="M66 67 L60 63 M66 70 L59 70 M66 73 L60 77 M74 67 L80 63 M74 70 L81 70 M74 73 L80 77" />
      </g>
      <ellipse cx="70" cy="72" rx="4.2" ry="5" fill="#d9b8ff" stroke="#0a0a1a" strokeWidth="1" />
      <circle cx="70" cy="65.5" r="2.7" fill="#d9b8ff" stroke="#0a0a1a" strokeWidth="1" />
      <circle cx="69" cy="65" r="0.8" fill="#ff4de1" />
      <circle cx="71" cy="65" r="0.8" fill="#ff4de1" />
      {[24, 116].flatMap((x) => [60, 90].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="2" fill="#d9b8ff" stroke="#0a0a1a" strokeWidth="1" />))}
    </svg>
  );
}

/** Potion flask; the symbol inside depends on the booster. */
function PotionArt({ kind }: { kind: BoosterKind }) {
  const coin = kind === 'coins';
  const id = `shPot-${kind}`;
  return (
    <svg className="sh-potion-svg" viewBox="0 0 64 72" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={coin ? '#fff08a' : '#b8ff9a'} />
          <stop offset="1" stopColor={coin ? '#f5a300' : '#1fb23a'} />
        </linearGradient>
      </defs>
      <ellipse cx="32" cy="68" rx="22" ry="3.5" fill="rgba(0,0,0,0.3)" />
      <rect x="24" y="4" width="16" height="9" rx="3" fill="#b8793a" stroke="#0a0a1a" strokeWidth="2" />
      <path d="M26 12 H38 V24 Q58 30 58 47 Q58 65 32 65 Q6 65 6 47 Q6 30 26 24 Z" fill="rgba(235,248,255,0.75)" stroke="#0a0a1a" strokeWidth="2" strokeLinejoin="round" />
      <path d="M10 44 Q32 38 54 44 Q56 64 32 62 Q8 64 10 44 Z" fill={`url(#${id})`} stroke="#0a0a1a" strokeWidth="1.2" strokeLinejoin="round" />
      {coin ? (
        <g>
          <circle cx="32" cy="51" r="7" fill="#ffd21f" stroke="#0a0a1a" strokeWidth="1.6" />
          <rect x="31" y="46" width="2" height="10" rx="1" fill="#a86a00" />
        </g>
      ) : (
        <g fill="#2bd24a" stroke="#0a0a1a" strokeWidth="1.2">
          <circle cx="29" cy="48" r="3.6" />
          <circle cx="35" cy="48" r="3.6" />
          <circle cx="29" cy="54" r="3.6" />
          <circle cx="35" cy="54" r="3.6" />
        </g>
      )}
      <path d="M13 36 Q12 44 15 52" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity="0.85" />
    </svg>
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

  // ───────── crate opening result ─────────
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
        <div className="sh-crate-art">{c === 'titan' ? <TitanCrateArt /> : <SpiderCrateArt />}</div>
        <div className="sh-side">
          <div className="sh-prev">
            {rows.map((r) => {
              const first = unitsByRarity(r)[0];
              return (
                <div key={r} className={`sh-prev-i r-${r}`}>
                  {first ? <UnitIcon id={first} size={56} /> : <div className="sh-prev-q">?</div>}
                  <b>{dec(def.chance[r])}%</b>
                </div>
              );
            })}
          </div>
          <div className="sh-buy">
            {COUNTS.map((n) => (
              <div key={n} className="sh-buy-col">
                <button type="button" className="cx-btn green" disabled={gems < crateCost(def, n)} onClick={() => buyCrate(c, n)}>
                  Buy {n}
                </button>
                <div className="sh-price">
                  <Gem amount={crateCost(def, n)} />
                </div>
              </div>
            ))}
          </div>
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
                <div className="sh-potion-art">
                  <PotionArt kind={k} />
                </div>
                <div className="sh-potion-info">
                  <div className="sh-potion-name">{k === 'coins' ? 'Coin Boost' : 'Luck Boost'}</div>
                  <div className="sh-potion-sub">2x · {BOOSTER_MINUTES} min</div>
                  <div className="sh-potion-sub">In stock: {boosters[k]}</div>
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
            <div className="sh-panel-title">Daily</div>
            <div className="sh-streak">Streak: {dailyStreak} d</div>
            <div className="sc-note">
              {claimable ? 'Today' : 'Next'}: ${fmtNum(preview.coins)} + {fmtNum(preview.gems)} Gems
            </div>
            <button type="button" className="cx-btn green" disabled={!claimable} onClick={onClaim}>
              {claimable ? 'Claim' : 'Tomorrow'}
            </button>
          </div>
          <div className="sh-code">
            <div className="sh-panel-title">Codes</div>
            <input
              className="yu-search"
              value={code}
              maxLength={24}
              placeholder="Code"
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
            <button type="button" className="cx-btn green" onClick={onRedeem}>
              Redeem
            </button>
          </div>
        </div>

        {msg && <div className={`sh-msg ${msg.ok ? 'good' : 'bad'}`}>{msg.text}</div>}
      </div>
    </Modal>
  );
}
