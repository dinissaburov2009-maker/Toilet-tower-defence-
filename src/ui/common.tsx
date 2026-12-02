import type { ReactNode } from 'react';
import { UNITS } from '../core/data/units';
import type { AttackKind, Rarity, UnitId } from '../core/types';
import { sound } from '../audio/SoundEngine';
import './comic.css';

/** Общие мелочи для экранов лобби (Lobby, Summon, Inventory, Settings). */

export const RARITIES: Rarity[] = ['basic', 'rare', 'epic', 'mythic', 'godly'];

export const RARITY_NAMES: Record<Rarity, string> = {
  basic: 'Basic',
  rare: 'Rare',
  epic: 'Epic',
  mythic: 'Mythic',
  godly: 'Godly',
};

export const ATTACK_NAMES: Record<AttackKind, string> = {
  bullet: 'Пули',
  pulse: 'Звуковые кольца',
  cone: 'Гипно-конус',
  beam: 'Лазерный луч',
  rocket: 'Ракеты',
  burst: 'Splash-обстрел',
  farm: 'Ферма Cash',
};

/** Иконка юнита для карточек (эмодзи — без внешних ассетов). */
export const UNIT_ICON: Record<UnitId, string> = {
  cameraman: '📷',
  speakerman: '🔊',
  tvman: '📺',
  laser_cameraman: '🔦',
  rocket_cameraman: '🚀',
  scientist: '🧪',
  titan_speakerman: '🔥',
  titan_cameraman: '⚡',
};

export const fmtNum = (n: number): string => {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
};

export const dec = (n: number): string => (Math.round(n * 100) / 100).toString();

/** Звук нажатия: разблокирует аудио на первом касании. */
export const uiClick = (): void => {
  sound.unlock();
  sound.play('ui');
};

export interface UnitStatLine {
  label: string;
  value: string;
}

/** Строки статов юнита на заданном уровне (1..5). */
export function unitStatLines(id: UnitId, level: number): UnitStatLine[] {
  const u = UNITS[id];
  const s = u.levels[Math.min(Math.max(level, 1), u.levels.length) - 1];
  const out: UnitStatLine[] = [];
  if (u.attack === 'farm') {
    out.push({ label: 'Cash за волну', value: fmtNum(s.waveIncome) });
    out.push({ label: 'Cash тиком', value: `${s.tickIncome} / ${dec(s.cooldown)}с` });
    return out;
  }
  if (u.attack === 'beam') {
    out.push({ label: 'Урон/сек', value: fmtNum(s.damage) });
    out.push({ label: 'Разгон', value: `x${dec(s.beamMaxMul)}` });
  } else {
    const dps = (s.damage * s.shots) / s.cooldown;
    out.push({ label: 'Урон', value: s.shots > 1 ? `${fmtNum(s.damage)} x${s.shots}` : fmtNum(s.damage) });
    out.push({ label: 'КД, с', value: dec(s.cooldown) });
    out.push({ label: 'DPS', value: fmtNum(dps) });
  }
  out.push({ label: 'Радиус', value: dec(s.range) });
  if (s.splash > 0) out.push({ label: 'Сплэш', value: dec(s.splash) });
  if (s.slow > 0) out.push({ label: 'Замедление', value: `${Math.round(s.slow * 100)}%` });
  if (s.burnDps > 0) out.push({ label: 'Поджог/сек', value: fmtNum(s.burnDps) });
  return out;
}

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Узкая карточка (для настроек) или широкая (инвентарь). */
  wide?: boolean;
  /** Не закрывать по тапу на фон (например, во время анимации призыва). */
  lockBackdrop?: boolean;
}

/** Полноэкранная модалка с прокручиваемым содержимым. */
export function Modal({ title, onClose, children, wide, lockBackdrop }: ModalProps) {
  return (
    <div
      className="lb-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !lockBackdrop) {
          uiClick();
          onClose();
        }
      }}
    >
      <div className={`lb-card ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="lb-card-head">
          <h2>{title}</h2>
          <button
            className="lb-x"
            aria-label="Закрыть"
            onClick={() => {
              uiClick();
              onClose();
            }}
          >
            ✕
          </button>
        </div>
        <div className="lb-card-body">{children}</div>
      </div>
    </div>
  );
}
