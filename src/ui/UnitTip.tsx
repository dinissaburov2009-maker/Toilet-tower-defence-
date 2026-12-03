import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { MAX_LEVEL, UNITS } from '../core/data/units';
import type { LevelStats, UnitDef, UnitId } from '../core/types';
import { RARITY_NAMES, dec, fmtNum } from './common';
import './units.css';

/** Белый комикс-тултип юнита (Your Units!, Index!, Summon!): название, редкость, тип, статы «X -> Y». */

export function unitType(u: UnitDef): string {
  const last = u.levels[u.levels.length - 1];
  if (u.attack === 'farm') return 'Farm';
  if (u.attack === 'beam') return 'Beam';
  if (u.attack === 'pulse' || u.attack === 'cone') return 'AOE';
  if (u.attack === 'burst' || u.attack === 'rocket' || last.splash > 0) return 'Splash';
  return 'Single';
}

const dpsOf = (s: LevelStats, u: UnitDef): number => (u.attack === 'beam' ? s.damage : (s.damage * s.shots) / s.cooldown);

export interface TipRow {
  k: string;
  from: string;
  to: string;
}

/** Строки статов Lvl 1 -> Lvl 5 (у Farm — только Cash). */
export function tipRows(u: UnitDef): TipRow[] {
  const a = u.levels[0];
  const b = u.levels[Math.min(MAX_LEVEL, u.levels.length) - 1];
  if (u.attack === 'farm') return [{ k: 'Cash', from: fmtNum(a.waveIncome), to: fmtNum(b.waveIncome) }];
  const beam = u.attack === 'beam';
  return [
    { k: 'Damage', from: fmtNum(a.damage * a.shots), to: fmtNum(b.damage * b.shots) },
    { k: 'Cooldown', from: beam ? '-' : `${dec(a.cooldown)}s`, to: beam ? '-' : `${dec(b.cooldown)}s` },
    { k: 'DPS', from: fmtNum(dpsOf(a, u)), to: fmtNum(dpsOf(b, u)) },
    { k: 'Range', from: dec(a.range), to: dec(b.range) },
  ];
}

interface ShellProps {
  anchor: DOMRect;
  onClose: () => void;
  children: ReactNode;
  /** Цвет рамки-акцента (редкость). */
  accent?: string;
}

/** Плавающая белая карточка рядом с нажатым элементом; тап мимо — закрыть. */
export function TipShell({ anchor, onClose, children, accent }: ShellProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({ left: 0, top: 0, ready: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = anchor.right + 8;
    if (left + w > vw - 8) left = anchor.left - w - 8;
    left = Math.min(Math.max(8, left), Math.max(8, vw - w - 8));
    const top = Math.min(Math.max(8, anchor.top + anchor.height / 2 - h / 2), Math.max(8, vh - h - 8));
    setPos({ left, top, ready: true });
  }, [anchor, children]);

  return (
    <div className="ut-back" onClick={onClose}>
      <div
        ref={ref}
        className="ut"
        style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden', '--ut-rc': accent ?? '#3fa2ff' } as CSSProperties}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

interface Props {
  id: UnitId;
  anchor: DOMRect;
  onClose: () => void;
  /** Кнопки под статами (Equip / Unequip). */
  children?: ReactNode;
}

export function UnitTip({ id, anchor, onClose, children }: Props) {
  const u = UNITS[id];
  return (
    <TipShell anchor={anchor} onClose={onClose}>
      <div className="ut-name">{u.name}</div>
      <div className={`ut-rar r-${u.rarity}`}>{RARITY_NAMES[u.rarity]}</div>
      <div className="ut-type">{unitType(u)}</div>
      <div className="ut-rows">
        {tipRows(u).map((r) => (
          <div key={r.k} className="ut-row">
            {r.k}: <b>{r.from}</b> -&gt; <b>{r.to}</b>
          </div>
        ))}
        <div className="ut-row">
          Placement: <b>${fmtNum(u.placeCost)}</b>
        </div>
      </div>
      {children}
    </TipShell>
  );
}
