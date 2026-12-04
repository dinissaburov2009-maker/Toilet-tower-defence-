import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { QUESTS, questsByPeriod, type QuestDef, type QuestPeriod } from '../core/data/quests';
import { sound } from '../audio/SoundEngine';
import { BOOSTERS, questResetIn, useMetaStore } from '../store/metaStore';
import { CoinIcon, GemIcon, Modal, fmtNum, uiClick } from './common';
import './units.css';

/**
 * Quests!: white panel with two sections.
 *  - Daily (Resets in HH:MM:SS) — blue card, Weekly (Resets in Xd HH:MM:SS) — green card.
 *  - Quest row: name, reward with gem/coin icon, progress "0/500"; a Claim button once completed.
 * Daily/Weekly progress is counted from the start of the period (metaStore.questBase) and resets when it ends.
 */

/** How many quests can be claimed right now (drives the red dot in the HUD). */
export function useClaimableQuests(): number {
  const stats = useMetaStore((s) => s.stats);
  const bestEndless = useMetaStore((s) => s.bestEndless);
  const owned = useMetaStore((s) => s.owned);
  const claimed = useMetaStore((s) => s.questsClaimed);
  const questBase = useMetaStore((s) => s.questBase);
  const questProgress = useMetaStore((s) => s.questProgress);
  const rollQuests = useMetaStore((s) => s.rollQuests);

  useEffect(() => {
    rollQuests();
  }, [rollQuests, stats]);

  return useMemo(
    () => QUESTS.filter((q) => !claimed[q.id] && questProgress(q) >= q.target).length,
    // stats / bestEndless / owned / questBase subscribe to changes; the store computes the progress itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [questProgress, stats, bestEndless, owned.length, claimed, questBase],
  );
}

const shortNum = (n: number): string => (n >= 1000 && n % 1000 === 0 ? `${n / 1000}k` : fmtNum(n));

function fmtReset(ms: number, period: QuestPeriod): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(t / 86400);
  const h = String(Math.floor((t % 86400) / 3600)).padStart(2, '0');
  const m = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
  const s = String(t % 60).padStart(2, '0');
  return period === 'weekly' && d > 0 ? `${d}d ${h}:${m}:${s}` : `${String(Math.floor(t / 3600)).padStart(2, '0')}:${m}:${s}`;
}

function rewardNodes(q: QuestDef): ReactNode {
  const r = q.reward;
  return (
    <span className="qs-rew">
      {r.gems !== undefined && r.gems > 0 && (
        <span className="qs-rew-i">
          <GemIcon size={22} />
          {r.gems}
        </span>
      )}
      {r.coins !== undefined && r.coins > 0 && (
        <span className="qs-rew-i">
          <CoinIcon size={22} />
          {fmtNum(r.coins)}
        </span>
      )}
      {r.booster && <span className="qs-rew-i">{`${r.booster.count}x ${BOOSTERS[r.booster.kind].name}`}</span>}
    </span>
  );
}

interface Props {
  onClose: () => void;
}

export function QuestsModal({ onClose }: Props) {
  const stats = useMetaStore((s) => s.stats);
  const bestEndless = useMetaStore((s) => s.bestEndless);
  const owned = useMetaStore((s) => s.owned);
  const claimed = useMetaStore((s) => s.questsClaimed);
  const questBase = useMetaStore((s) => s.questBase);
  const claimQuest = useMetaStore((s) => s.claimQuest);
  const questProgress = useMetaStore((s) => s.questProgress);
  const rollQuests = useMetaStore((s) => s.rollQuests);
  const [msg, setMsg] = useState('');
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    rollQuests();
    const id = window.setInterval(() => {
      setNow(new Date());
      rollQuests();
    }, 1000);
    return () => window.clearInterval(id);
  }, [rollQuests]);

  const progress = useMemo(() => {
    const out: Record<string, number> = {};
    for (const q of QUESTS) out[q.id] = questProgress(q);
    return out;
    // stats / bestEndless / owned / questBase subscribe the window to changes; the store computes the progress itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questProgress, stats, bestEndless, owned.length, questBase, claimed]);

  const onClaim = (q: QuestDef): void => {
    sound.unlock();
    if (!claimQuest(q.id)) {
      sound.play('hit');
      return;
    }
    sound.play('upgrade');
    setMsg(`Reward claimed: ${q.title}`);
  };

  const section = (period: QuestPeriod, title: string, cls: string): ReactNode => (
    <>
      <div className="qs-title">{title}</div>
      <div className="qs-reset">Resets in {fmtReset(questResetIn(period, now), period)}</div>
      <div className={`qs-card ${cls}`}>
        {questsByPeriod(period).map((q) => {
          const val = Math.min(q.target, progress[q.id] ?? 0);
          const got = claimed[q.id] === true;
          const done = val >= q.target;
          return (
            <div key={q.id} className="qs-line">
              <span className="qs-name">{q.title}</span>
              {rewardNodes(q)}
              {done && !got ? (
                <button type="button" className="qs-claim" onClick={() => { uiClick(); onClaim(q); }}>
                  Claim
                </button>
              ) : (
                <span className={`qs-prog ${got ? 'got' : ''}`}>
                  <span className="qs-fill" style={{ width: `${Math.round((val / q.target) * 100)}%` }} />
                  <span className="qs-num">{got ? 'Claimed' : `${shortNum(val)}/${shortNum(q.target)}`}</span>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </>
  );

  return (
    <Modal title="Quests!" onClose={onClose} wide cardClass="qs-win">
      <div className="qs">
        {section('daily', 'Daily', 'daily')}
        {section('weekly', 'Weekly', 'weekly')}
        {msg && <div className="qs-msg">{msg}</div>}
      </div>
    </Modal>
  );
}
