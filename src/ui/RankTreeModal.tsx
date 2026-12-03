import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { RANKS, rankIndexFor, type RankDef } from '../core/data/ranks';
import { sound } from '../audio/SoundEngine';
import { useMetaStore } from '../store/metaStore';
import { CoinIcon, GemIcon, XMark, fmtDmg, uiClick } from './common';
import { UnitIcon } from './Portrait';

/**
 * Дерево рангов (Этап 3A): полноэкранный тёмный интерфейс с горизонтальной лентой из 10 рангов.
 * Узлы чередуются сверху/снизу от полосы прогресса; у каждого — название, Claim/Claimed/Locked и кнопка «i»
 * (скрывает/показывает награду). Лента скроллится свайпом (touch-action: pan-x) и перетаскиванием мышью.
 */

/** Цвет названия ранга (как в дереве референса); общий для HUD и дерева. */
export const RANK_COLORS: Record<string, string> = {
  Rookie: '#d9dde8',
  Starter: '#ffd21f',
  Newbie: '#ffe433',
  Noob: '#19d4ff',
  Average: '#e8935a',
  Advanced: '#ffbf1f',
  Pro: '#1f93ff',
  Expert: '#ff7a12',
  Master: '#dcdcdc',
  Elite: '#a533ff',
  Grandmaster: '#ee1c1c',
};

export const rankColor = (name: string): string => RANK_COLORS[name] ?? '#ffffff';

/** Позиция прогресса на полосе в «шагах» (0..RANKS.length): узел ранга i стоит в центре отрезка i + 0.5. */
function progressUnits(totalDamage: number): number {
  const first = RANKS[0].from;
  if (totalDamage < first) return (Math.max(0, totalDamage) / first) * 0.5;
  const idx = rankIndexFor(totalDamage);
  if (idx >= RANKS.length - 1) return RANKS.length;
  const cur = RANKS[idx];
  const next = RANKS[idx + 1];
  const frac = Math.min(1, Math.max(0, (totalDamage - cur.from) / (next.from - cur.from)));
  return idx + 0.5 + frac;
}

function RewardView({ rank }: { rank: RankDef }) {
  const { coins, gems, unitId } = rank.reward;
  return (
    <>
      {gems !== undefined && gems > 0 && (
        <span>
          +{gems}
          <GemIcon />
        </span>
      )}
      {coins !== undefined && coins > 0 && (
        <span>
          +{coins}
          <CoinIcon />
        </span>
      )}
      {unitId !== undefined && (
        <span>
          +1
          <span className="pt-bare">
            <UnitIcon id={unitId} size={34} />
          </span>
        </span>
      )}
    </>
  );
}

interface NodeProps {
  rank: RankDef;
  index: number;
  total: number;
  claimed: boolean;
  shown: boolean;
  onToggle: () => void;
  onClaim: () => void;
}

function RankNode({ rank, index, total, claimed, shown, onToggle, onClaim }: NodeProps) {
  const up = index % 2 === 0;
  const reached = total >= rank.from;
  const canClaim = reached && !claimed;
  const label = claimed ? 'Claimed' : canClaim ? 'Claim' : 'Locked';
  const color = rankColor(rank.name);

  const reward = (
    <div className={`rt-rw ${shown ? '' : 'hide'}`} aria-hidden={!shown}>
      <RewardView rank={rank} />
    </div>
  );
  const name = (
    <div className={`rt-name ${rank.name.length > 8 ? 'sm' : ''}`} style={{ '--rk': color } as CSSProperties}>
      {rank.name}
    </div>
  );
  const actions = (
    <div className="rt-actions">
      <button type="button" className={`rt-claim ${canClaim ? 'can' : ''}`} disabled={!canClaim} onClick={onClaim}>
        {label}
      </button>
      <button type="button" className={`rt-i ${shown ? '' : 'off'}`} aria-label={`Награда ранга ${rank.name}`} aria-pressed={shown} onClick={onToggle}>
        i
      </button>
    </div>
  );
  const link = <div className="rt-link" />;
  const need = <div className="rt-need">{fmtDmg(rank.from)} Damage</div>;

  return (
    <div className={`rt-node ${up ? 'up' : 'down'}`} style={{ left: `calc(var(--pad) + var(--step) * ${index + 0.5})` }}>
      {up ? (
        <>
          {reward}
          {name}
          {actions}
          {link}
          {need}
        </>
      ) : (
        <>
          {need}
          {link}
          {actions}
          {name}
          {reward}
        </>
      )}
    </div>
  );
}

export function RankTreeModal({ onClose }: { onClose: () => void }) {
  const totalDamage = useMetaStore((s) => s.stats.totalDamage);
  const claimedRanks = useMetaStore((s) => s.claimedRanks);
  const claimRank = useMetaStore((s) => s.claimRank);
  const [hidden, setHidden] = useState<Record<string, true>>({});
  const scroller = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ x: number; left: number; active: boolean; id: number } | null>(null);

  // при открытии центрируем ленту на текущем ранге
  useEffect(() => {
    const el = scroller.current;
    const bar = barRef.current;
    if (!el || !bar) return;
    const idx = Math.max(0, rankIndexFor(useMetaStore.getState().stats.totalDamage));
    const step = bar.offsetWidth / RANKS.length;
    el.scrollLeft = Math.max(0, bar.offsetLeft + step * (idx + 0.5) - el.clientWidth / 2);
  }, []);

  const toggle = useCallback((name: string): void => {
    uiClick();
    setHidden((h) => {
      const n = { ...h };
      if (n[name]) delete n[name];
      else n[name] = true;
      return n;
    });
  }, []);

  const claim = useCallback(
    (name: string): void => {
      if (claimRank(name)) sound.play('coin');
    },
    [claimRank],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.pointerType !== 'mouse') return;
    const el = scroller.current;
    if (!el) return;
    drag.current = { x: e.clientX, left: el.scrollLeft, active: false, id: e.pointerId };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    const el = scroller.current;
    if (!d || !el) return;
    const dx = e.clientX - d.x;
    if (!d.active && Math.abs(dx) > 5) {
      d.active = true;
      el.setPointerCapture(d.id);
      el.classList.add('drag');
    }
    if (d.active) el.scrollLeft = d.left - dx;
  };
  const endDrag = (): void => {
    const el = scroller.current;
    if (drag.current?.active && el) el.classList.remove('drag');
    drag.current = null;
  };

  const units = progressUnits(totalDamage);

  return (
    <div className="rt" role="dialog" aria-label="Ранги">
      <div className="rt-top">
        <div className="rt-drag">Drag to move</div>
        <button
          type="button"
          className="rt-x"
          aria-label="Закрыть"
          onClick={() => {
            uiClick();
            onClose();
          }}
        >
          <XMark />
        </button>
      </div>

      <div ref={scroller} className="rt-scroller" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <div className="rt-strip">
          <div className="rt-half">
            {RANKS.map((r, i) =>
              i % 2 === 0 ? (
                <RankNode
                  key={r.name}
                  rank={r}
                  index={i}
                  total={totalDamage}
                  claimed={claimedRanks.includes(r.name)}
                  shown={!hidden[r.name]}
                  onToggle={() => toggle(r.name)}
                  onClaim={() => claim(r.name)}
                />
              ) : null,
            )}
          </div>
          <div ref={barRef} className="rt-bar">
            <i style={{ width: `${(Math.min(units, RANKS.length) / RANKS.length) * 100}%` }} />
          </div>
          <div className="rt-half">
            {RANKS.map((r, i) =>
              i % 2 === 1 ? (
                <RankNode
                  key={r.name}
                  rank={r}
                  index={i}
                  total={totalDamage}
                  claimed={claimedRanks.includes(r.name)}
                  shown={!hidden[r.name]}
                  onToggle={() => toggle(r.name)}
                  onClaim={() => claim(r.name)}
                />
              ) : null,
            )}
          </div>
        </div>
      </div>

      <div className="rt-total">Total Damage: {fmtDmg(totalDamage)}</div>
    </div>
  );
}
