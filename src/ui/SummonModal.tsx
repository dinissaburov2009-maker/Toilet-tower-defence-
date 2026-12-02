import { useEffect, useState } from 'react';
import { PITY_GODLY, PITY_MYTHIC, RARITY_CHANCE, UNITS, unitsByRarity } from '../core/data/units';
import type { Rarity } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { SUMMON_COST, SUMMON_COST_X10, useMetaStore, type SummonResult } from '../store/metaStore';
import { Modal, RARITIES, RARITY_NAMES, UNIT_ICON, fmtNum, uiClick } from './common';

/** Гача-призыв: баннер с шансами и pity, 1x / 10x, пошаговое открытие карточек. */

const RARITY_RANK: Record<Rarity, number> = { basic: 0, rare: 1, epic: 2, mythic: 3, godly: 4 };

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

interface Props {
  onClose: () => void;
}

export function SummonModal({ onClose }: Props) {
  const gems = useMetaStore((s) => s.gems);
  const pity = useMetaStore((s) => s.pity);
  const summon = useMetaStore((s) => s.summon);

  const [results, setResults] = useState<SummonResult[] | null>(null);
  const [shown, setShown] = useState(0);
  const [lastCount, setLastCount] = useState<1 | 10>(1);

  const revealing = results !== null && shown < results.length;

  // Открываем карточки по одной.
  useEffect(() => {
    if (!results || shown >= results.length) return;
    const delay = results.length === 1 ? 650 : 380;
    const id = window.setTimeout(() => {
      revealSound(results[shown].rarity);
      setShown(shown + 1);
    }, delay);
    return () => window.clearTimeout(id);
  }, [results, shown]);

  const doSummon = (count: 1 | 10): void => {
    sound.unlock();
    const r = summon(count);
    if (!r) {
      sound.play('hit');
      return;
    }
    sound.play('summon');
    setLastCount(count);
    setResults(r);
    setShown(0);
  };

  const skip = (): void => {
    if (!results || !revealing) return;
    revealSound(bestRarity(results));
    setShown(results.length);
  };

  const canOne = gems >= SUMMON_COST;
  const canTen = gems >= SUMMON_COST_X10;
  const mythicLeft = Math.max(1, PITY_MYTHIC - pity.mythic);
  const godlyLeft = Math.max(1, PITY_GODLY - pity.godly);

  // ───────── экран результатов ─────────
  if (results) {
    const done = !revealing;
    const newCount = results.filter((r) => r.isNew).length;
    const refund = results.reduce((a, r) => a + r.refund, 0);
    return (
      <Modal title="Призыв" onClose={onClose} lockBackdrop>
        <div className={`sm-stage ${results.length === 1 ? 'one' : ''}`} onClick={skip}>
          {results.map((r, i) => {
            const open = i < shown;
            const u = UNITS[r.unitId];
            return (
              <div key={i} className={`sm-card ${open ? `open r-${r.rarity}` : ''}`}>
                {open ? (
                  <>
                    <div className="sm-icon">{UNIT_ICON[r.unitId]}</div>
                    <div className="sm-name">{u.name}</div>
                    <div className="sm-rar">{RARITY_NAMES[r.rarity]}</div>
                    {r.isNew ? <div className="sm-tag new">NEW</div> : <div className="sm-tag dup">+{fmtNum(r.refund)} 🪙</div>}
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
            <p className="lb-note">
              Новых: {newCount}
              {refund > 0 ? ` · за дубликаты: +${fmtNum(refund)} 🪙` : ''}
            </p>
            <div className="lb-row">
              <button
                className="lb-btn ghost"
                onClick={() => {
                  uiClick();
                  setResults(null);
                }}
              >
                Назад
              </button>
              <button
                className="lb-btn gem"
                disabled={gems < (lastCount === 10 ? SUMMON_COST_X10 : SUMMON_COST)}
                onClick={() => doSummon(lastCount)}
              >
                Ещё x{lastCount} · {lastCount === 10 ? SUMMON_COST_X10 : SUMMON_COST} 💎
              </button>
            </div>
          </>
        ) : (
          <p className="lb-note dim">Тап — пропустить анимацию</p>
        )}
      </Modal>
    );
  }

  // ───────── баннер ─────────
  return (
    <Modal title="Призыв" onClose={onClose}>
      <div className="sm-banner">
        <div className="sm-banner-title">Skibidi Summon</div>
        <div className="sm-banner-sub">Призывай новых юнитов в колоду</div>
      </div>

      <div className="lb-balance">
        <span>💎 {fmtNum(gems)}</span>
      </div>

      <div className="sm-rates">
        {RARITIES.map((r) => (
          <div key={r} className={`sm-rate r-${r}`}>
            <b>{RARITY_NAMES[r]}</b>
            <span className="sm-rate-pct">{RARITY_CHANCE[r]}%</span>
            <span className="sm-rate-units">{unitsByRarity(r).map((id) => UNITS[id].name).join(', ')}</span>
          </div>
        ))}
      </div>

      <div className="sm-pity">
        <div>
          Mythic+ гарантирован через <b>{mythicLeft}</b>
        </div>
        <div>
          Godly гарантирован через <b>{godlyLeft}</b>
        </div>
      </div>

      <div className="lb-row">
        <button className="lb-btn gem" disabled={!canOne} onClick={() => doSummon(1)}>
          x1 · {SUMMON_COST} 💎
        </button>
        <button className="lb-btn gem big" disabled={!canTen} onClick={() => doSummon(10)}>
          x10 · {SUMMON_COST_X10} 💎
        </button>
      </div>
      {!canOne && <p className="lb-note warn">Не хватает Gems. Промокоды и ежедневная награда — в Лобби (Shop / Codes).</p>}
    </Modal>
  );
}
