import { useEffect, useState } from 'react';
import { UNITS } from '../core/data/units';
import type { Rarity } from '../core/types';
import { sound } from '../audio/SoundEngine';
import type { SummonResult } from '../store/metaStore';
import { RARITY_NAMES, fmtNum, uiClick } from './common';
import { UnitIcon } from './Portrait';
import './units.css';

/** Открытие ящиков из Shop: карточки переворачиваются по очереди (тап — пропустить). */

const RARITY_RANK: Record<Rarity, number> = { basic: 0, rare: 1, epic: 2, mythic: 3, godly: 4 };

function revealSound(r: Rarity): void {
  if (r === 'godly') sound.play('godly');
  else if (r === 'mythic' || r === 'epic') sound.play('rare');
  else sound.play('ui');
}

interface Props {
  results: SummonResult[];
  onBack: () => void;
  /** Подпись и действие кнопки «ещё раз»; disabled — не хватает валюты. */
  againLabel: string;
  againDisabled: boolean;
  onAgain: () => void;
}

export function CrateReveal({ results, onBack, againLabel, againDisabled, onAgain }: Props) {
  const [shown, setShown] = useState(0);
  const revealing = shown < results.length;

  useEffect(() => {
    setShown(0);
  }, [results]);

  useEffect(() => {
    if (shown >= results.length) return;
    const delay = results.length === 1 ? 650 : 380;
    const id = window.setTimeout(() => {
      revealSound(results[shown].rarity);
      setShown(shown + 1);
    }, delay);
    return () => window.clearTimeout(id);
  }, [results, shown]);

  const skip = (): void => {
    if (!revealing) return;
    let best: Rarity = 'basic';
    for (const r of results) if (RARITY_RANK[r.rarity] > RARITY_RANK[best]) best = r.rarity;
    revealSound(best);
    setShown(results.length);
  };

  const newCount = results.filter((r) => r.isNew).length;
  const refund = results.reduce((a, r) => a + r.refund, 0);

  return (
    <>
      <div className={`sm-stage ${results.length === 1 ? 'one' : ''}`} onClick={skip}>
        {results.map((r, i) => {
          const open = i < shown;
          return (
            <div key={i} className={`sm-card ${open ? `open r-${r.rarity}` : ''}`}>
              {open ? (
                <>
                  <div className="sm-icon">
                    <UnitIcon id={r.unitId} size={results.length === 1 ? 92 : 56} />
                  </div>
                  <div className="sm-name">{UNITS[r.unitId].name}</div>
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
      {revealing ? (
        <div className="lh-box" style={{ textAlign: 'center', opacity: 0.8 }}>
          Тап — пропустить анимацию
        </div>
      ) : (
        <>
          <div className="lh-box" style={{ textAlign: 'center' }}>
            Новых: {newCount}
            {refund > 0 ? ` · автопродажа: +$${fmtNum(refund)}` : ''}
          </div>
          <div className="lb-row">
            <button type="button" className="cx-btn gray" onClick={() => { uiClick(); onBack(); }}>
              Назад
            </button>
            <button type="button" className="cx-btn purple" disabled={againDisabled} onClick={onAgain}>
              {againLabel}
            </button>
          </div>
        </>
      )}
    </>
  );
}
