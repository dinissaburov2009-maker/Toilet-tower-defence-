import { useMemo, useState } from 'react';
import { QUESTS, isQuestDone, questValue, type QuestDef, type QuestInput } from '../core/data/quests';
import { sound } from '../audio/SoundEngine';
import { BOOSTERS, useMetaStore } from '../store/metaStore';
import { Modal, fmtNum, uiClick } from './common';
import './units.css';

/**
 * Quests!: реальные квесты с прогресс-барами и кнопкой Claim.
 * Прогресс считается из статистики профиля (убийства, пройденные волны, победы, призывы,
 * лучшая волна Endless, коллекция). Награда: Coins, Gems, очки ранга, бустеры.
 */

/** Сколько квестов можно забрать прямо сейчас (для красной точки в HUD). */
export function useClaimableQuests(): number {
  const stats = useMetaStore((s) => s.stats);
  const bestEndless = useMetaStore((s) => s.bestEndless);
  const owned = useMetaStore((s) => s.owned);
  const claimed = useMetaStore((s) => s.questsClaimed);
  return useMemo(() => {
    const input = buildInput(stats.kills, stats.wavesCleared, stats.wins, stats.summons, bestEndless, owned.length);
    return QUESTS.filter((q) => !claimed[q.id] && isQuestDone(q, input)).length;
  }, [stats, bestEndless, owned.length, claimed]);
}

function buildInput(kills: number, waves: number, wins: number, summons: number, bestEndless: Partial<Record<string, number>>, units: number): QuestInput {
  let endless = 0;
  for (const k of Object.keys(bestEndless)) endless = Math.max(endless, bestEndless[k] ?? 0);
  return { kills, waves, wins, summons, endless, units };
}

function rewardChips(q: QuestDef): string[] {
  const r = q.reward;
  const out: string[] = [];
  if (r.coins) out.push(`$${fmtNum(r.coins)}`);
  if (r.gems) out.push(`${fmtNum(r.gems)} Gems`);
  if (r.xp) out.push(`${r.xp} XP`);
  if (r.booster) out.push(`${r.booster.count}x ${BOOSTERS[r.booster.kind].name}`);
  return out;
}

interface Props {
  onClose: () => void;
}

export function QuestsModal({ onClose }: Props) {
  const stats = useMetaStore((s) => s.stats);
  const bestEndless = useMetaStore((s) => s.bestEndless);
  const owned = useMetaStore((s) => s.owned);
  const claimed = useMetaStore((s) => s.questsClaimed);
  const claimQuest = useMetaStore((s) => s.claimQuest);
  const [msg, setMsg] = useState('');

  const input = buildInput(stats.kills, stats.wavesCleared, stats.wins, stats.summons, bestEndless, owned.length);

  // сначала готовые к получению, затем в процессе (ближе к цели — выше), забранные — внизу
  const sorted = [...QUESTS].sort((a, b) => {
    const rank = (q: QuestDef): number => (claimed[q.id] ? 2 : isQuestDone(q, input) ? 0 : 1);
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (ra === 1) return questValue(b.stat, input) / b.target - questValue(a.stat, input) / a.target;
    return 0;
  });

  const claimable = sorted.filter((q) => !claimed[q.id] && isQuestDone(q, input)).length;
  const doneCount = QUESTS.filter((q) => claimed[q.id]).length;

  const onClaim = (q: QuestDef): void => {
    sound.unlock();
    const got = claimQuest(q.id);
    if (!got) {
      sound.play('hit');
      return;
    }
    sound.play('upgrade');
    setMsg(`Награда получена: ${rewardChips(q).join(' · ')}`);
  };

  return (
    <Modal title="Quests!" onClose={onClose} wide>
      <div className="qs">
        <div className="yu-hint">
          Выполнено: {doneCount}/{QUESTS.length}
          {claimable > 0 ? ` · можно забрать: ${claimable}` : ''}
        </div>
        {msg && <div className="lh-box sh-msg good">{msg}</div>}
        <div className="qs-list">
          {sorted.map((q) => {
            const val = Math.min(q.target, questValue(q.stat, input));
            const done = isQuestDone(q, input);
            const got = claimed[q.id] === true;
            return (
              <div key={q.id} className={`qs-row ${got ? 'got' : done ? 'rdy' : ''}`}>
                <div className="qs-info">
                  <b>{q.title}</b>
                  <div className="qs-bar">
                    <div style={{ width: `${Math.round((val / q.target) * 100)}%` }} />
                    <span>
                      {fmtNum(val)} / {fmtNum(q.target)}
                    </span>
                  </div>
                  <div className="qs-rew">
                    {rewardChips(q).map((c) => (
                      <i key={c}>{c}</i>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  className={`cx-btn ${got ? 'gray' : 'green'}`}
                  disabled={got || !done}
                  onClick={() => {
                    uiClick();
                    onClaim(q);
                  }}
                >
                  {got ? '✓' : 'Claim'}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
