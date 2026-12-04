import type { ReactNode } from 'react';
import { UNITS } from '../core/data/units';
import type { AttackKind, Rarity, UnitId } from '../core/types';
import { sound } from '../audio/SoundEngine';
import './comic.css';

/** Общие мелочи для окон лобби (Summon, Your Units, Index, Shop, Quests, Settings). */

export const RARITIES: Rarity[] = ['basic', 'uncommon', 'rare', 'epic', 'legendary', 'mythic', 'godly', 'exclusive'];

export const RARITY_NAMES: Record<Rarity, string> = {
  basic: 'Basic',
  uncommon: 'Uncommon',
  rare: 'Rare',
  epic: 'Epic',
  legendary: 'Legendary',
  mythic: 'Mythic',
  godly: 'Godly',
  exclusive: 'Exclusive',
};

/** Порядок редкостей по возрастанию (для «лучший дроп» и сортировок). */
export const RARITY_RANK: Record<Rarity, number> = { basic: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4, mythic: 5, godly: 6, exclusive: 7 };

/** Звук открытия карточки призыва по редкости. */
export function revealSound(r: Rarity): void {
  if (r === 'godly' || r === 'exclusive') sound.play('godly');
  else if (r === 'mythic' || r === 'legendary' || r === 'epic') sound.play('rare');
  else sound.play('ui');
}

export const ATTACK_NAMES: Record<AttackKind, string> = {
  bullet: 'Bullets',
  pulse: 'Sound Rings',
  cone: 'Hypno Cone',
  beam: 'Laser Beam',
  rocket: 'Rockets',
  burst: 'Splash Barrage',
  farm: 'Cash Farm',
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
    out.push({ label: 'Cash/wave', value: fmtNum(s.waveIncome) });
    return out;
  }
  if (u.attack === 'beam') {
    out.push({ label: 'DMG/sec', value: fmtNum(s.damage) });
    out.push({ label: 'Ramp', value: `x${dec(s.beamMaxMul)}` });
  } else {
    const dps = (s.damage * s.shots) / s.cooldown;
    out.push({ label: 'Damage', value: s.shots > 1 ? `${fmtNum(s.damage)} x${s.shots}` : fmtNum(s.damage) });
    out.push({ label: 'CD, s', value: dec(s.cooldown) });
    out.push({ label: 'DPS', value: fmtNum(dps) });
  }
  out.push({ label: 'Range', value: dec(s.range) });
  if (s.splash > 0) out.push({ label: 'Splash', value: dec(s.splash) });
  if (s.slow > 0) out.push({ label: 'Slow', value: `${Math.round(s.slow * 100)}%` });
  if (s.burnDps > 0) out.push({ label: 'Burn/sec', value: fmtNum(s.burnDps) });
  return out;
}

/** Монета с «$» (векторная, без эмодзи): иконка валюты в HUD, дереве рангов и окнах. */
export function CoinIcon({ size = 22, className = '' }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={`cx-cur-ico ${className}`} aria-hidden="true">
      <circle cx="16" cy="16" r="13.5" fill="#f5a400" stroke="#0a0a1a" strokeWidth="2" />
      <circle cx="16" cy="16" r="10" fill="#ffd23a" stroke="#c97d00" strokeWidth="1.6" />
      <path d="M7.6 12.2a9 9 0 0 1 9.4-5.2" fill="none" stroke="#fffbe0" strokeWidth="2.4" strokeLinecap="round" />
      <ellipse cx="11.2" cy="9.8" rx="2.2" ry="1.2" transform="rotate(-35 11.2 9.8)" fill="#fff" opacity="0.85" />
      <text x="16" y="21.6" textAnchor="middle" fontFamily="Arial Black, Arial, sans-serif" fontWeight="900" fontSize="15" fill="#b86a00" stroke="#fff3a0" strokeWidth="0.6">
        $
      </text>
    </svg>
  );
}

/** Голубой гем. */
export function GemIcon({ size = 22, className = '' }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={`cx-cur-ico ${className}`} aria-hidden="true">
      <path d="M9 4h14l7 8-14 17L2 12z" fill="#35b8ff" stroke="#0a0a1a" strokeWidth="2" strokeLinejoin="round" />
      <path d="M2 12h28M9 4l7 8 7-8M16 12v17" fill="none" stroke="#0a0a1a" strokeWidth="1.2" strokeLinejoin="round" opacity="0.55" />
      <path d="M9 4l7 8H2z" fill="#a8ecff" />
      <path d="M9 4h14l-7 8z" fill="#5fd0ff" />
      <path d="M23 4l7 8H16z" fill="#1c8de0" />
      <path d="M16 12l7 0-7 17z" fill="#1676c8" />
      <path d="M5.5 9.4l3-3.4" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" opacity="0.9" />
    </svg>
  );
}

/** Кубок (пройденные карты). */
export function CupIcon({ size = 22, className = '' }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={`cx-cur-ico ${className}`} aria-hidden="true">
      <path d="M6 3h12v6a6 6 0 0 1-12 0z" fill="#ffd54a" stroke="#0a0a1a" strokeWidth="2" strokeLinejoin="round" />
      <path d="M6 5H2v2a4 4 0 0 0 4 4M18 5h4v2a4 4 0 0 1-4 4" fill="none" stroke="#0a0a1a" strokeWidth="2" strokeLinecap="round" />
      <path d="M12 15v4M8 21h8" stroke="#0a0a1a" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

/** Толстый белый крест с чёрной обводкой для круглой красной кнопки закрытия. */
export function XMark() {
  return (
    <svg viewBox="0 0 24 24" className="cx-xmark" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" stroke="#0a0a1a" strokeWidth="7.4" strokeLinecap="round" fill="none" />
      <path d="M6 6l12 12M18 6L6 18" stroke="#fff" strokeWidth="4.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}

/** Компактный формат урона: 100k, 2.5m, 64.66m, 1b (до двух знаков, без хвостовых нулей). */
export function fmtDmg(n: number): string {
  const v = Math.max(0, n);
  const trim = (x: number): string => String(Math.round(x * 100) / 100);
  if (v >= 1e9) return `${trim(v / 1e9)}b`;
  if (v >= 1e6) return `${trim(v / 1e6)}m`;
  if (v >= 1e3) return `${trim(v / 1e3)}k`;
  return String(Math.floor(v));
}

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Узкая карточка (для настроек) или широкая (инвентарь). */
  wide?: boolean;
  /** Не закрывать по тапу на фон (например, во время анимации призыва). */
  lockBackdrop?: boolean;
  /** Подпись справа в шапке над рамкой (например, «67 Units»). */
  sub?: ReactNode;
  /** Панель, торчащая снизу за рамкой (пагинация, поиск). */
  footer?: ReactNode;
  /** Блок справа от рамки (на узком экране его нужно продублировать внутри). */
  side?: ReactNode;
  /** Вкладки, торчащие слева снаружи рамки (Your Units!, Index!). */
  left?: ReactNode;
  /** Доп. класс панели снизу (например, прозрачная подложка у Your Units!). */
  footerClass?: string;
  /** Доп. класс карточки (например, белая панель Quests!). */
  cardClass?: string;
}

/** Полноэкранная комикс-модалка: заголовок на верхнем левом краю, красный ✕ за углом, скролл только в теле. */
export function Modal({ title, onClose, children, wide, lockBackdrop, sub, footer, side, left, footerClass, cardClass }: ModalProps) {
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
      <div className={`lb-card ${wide ? 'wide' : ''} ${cardClass ?? ''}`} role="dialog" aria-label={title}>
        <div className="lb-card-head">
          <h2>{title}</h2>
          {sub !== undefined && sub !== null && <span className="lb-card-sub">{sub}</span>}
        </div>
        <button
          className="lb-x"
          aria-label="Close"
          onClick={() => {
            uiClick();
            onClose();
          }}
        >
          <XMark />
        </button>
        <div className="lb-card-body">{children}</div>
        {footer !== undefined && footer !== null && <div className={`lb-card-foot ${footerClass ?? ''}`}>{footer}</div>}
        {left !== undefined && left !== null && <div className="lb-card-left">{left}</div>}
        {side !== undefined && side !== null && <div className="lb-card-side">{side}</div>}
      </div>
    </div>
  );
}
