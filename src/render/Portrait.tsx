import { useSyncExternalStore } from 'react';
import { ENEMIES } from '../core/data/enemies';
import { UNITS } from '../core/data/units';
import type { EnemyId, UnitId } from '../core/types';
import { getPortrait, getPortraitVersion, subscribePortraits } from '../render/PortraitRenderer';

/** 3D-портреты из PortraitRenderer. Пока портрет не готов — буква на плашке (без эмодзи). */

function usePortraitVersion(): number {
  return useSyncExternalStore(subscribePortraits, getPortraitVersion, getPortraitVersion);
}

interface UnitIconProps {
  id: UnitId;
  /** Размер плашки, px. */
  size?: number;
  /** Зелёная галочка «в колоде». */
  equipped?: boolean;
  /** Затемнённый силуэт (не открыт). */
  locked?: boolean;
  className?: string;
}

/** Круглая плашка цвета редкости с 3D-портретом юнита. */
export function UnitIcon({ id, size = 56, equipped = false, locked = false, className = '' }: UnitIconProps) {
  usePortraitVersion();
  const src = getPortrait('unit', id);
  const def = UNITS[id];
  return (
    <div
      className={`pt-plate r-${def.rarity} ${locked ? 'locked' : ''} ${className}`}
      style={{ width: size, height: size }}
    >
      {src ? (
        <img className="pt-img" src={src} alt={def.name} draggable={false} />
      ) : (
        <span className="pt-ph" style={{ fontSize: size * 0.46 }}>
          {def.name.charAt(0)}
        </span>
      )}
      {equipped && (
        <span className="pt-check">
          <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true">
            <path d="M4.5 13.2l5 5.3L20 6" fill="none" stroke="#0a0a1a" strokeWidth="6.2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M4.5 13.2l5 5.3L20 6" fill="none" stroke="#35e847" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      )}
    </div>
  );
}

interface EnemyIconProps {
  id: EnemyId;
  size?: number;
  locked?: boolean;
  className?: string;
}

/** Плашка с 3D-портретом врага (для Index). */
export function EnemyIcon({ id, size = 56, locked = false, className = '' }: EnemyIconProps) {
  usePortraitVersion();
  const src = getPortrait('enemy', id);
  const def = ENEMIES[id];
  return (
    <div className={`pt-plate r-enemy ${locked ? 'locked' : ''} ${className}`} style={{ width: size, height: size }}>
      {src ? (
        <img className="pt-img" src={src} alt={def.name} draggable={false} />
      ) : (
        <span className="pt-ph" style={{ fontSize: size * 0.46 }}>
          {def.name.charAt(0)}
        </span>
      )}
    </div>
  );
}
