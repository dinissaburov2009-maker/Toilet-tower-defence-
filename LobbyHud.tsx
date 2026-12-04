import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { DIFFICULTIES, MAPS, MAP_IDS } from '../core/data/maps';
import { LOADOUT_SLOTS, UNITS } from '../core/data/units';
import type { Difficulty, MapId, UnitId } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { useMatchStore } from '../store/matchStore';
import { MAP_UNLOCK, dayKey, useMetaStore, type GraphicsLevel } from '../store/metaStore';
import { TradingModal } from './ZoneModals';
import { YourUnitsModal } from './YourUnitsModal';
import { SettingsModal } from './SettingsModal';
import { SummonModal } from './SummonModal';
import { IndexModal } from './IndexModal';
import { ShopModal } from './ShopModal';
import { QuestsModal, useClaimableQuests } from './QuestsModal';
import { RankTreeModal, rankColor } from './RankTreeModal';
import { CoinIcon, CupIcon, GemIcon, Modal, fmtNum, uiClick } from './common';
import { IconGear, IconGlobe, IconScroll } from './icons';
import { UnitIcon } from './Portrait';
import { computeRank } from './rank';

/**
 * Главный HUD 3D-лобби (Этап 3A, часть 3A из 2 — 1:1 по референсу Roblox TTD):
 *  - сверху слева: тёмные пилюли Settings / Update Log / Matchmaking;
 *  - слева столбцом: глянцевые плитки Units / Shop / Trading / Quests;
 *  - справа сверху: зелёная «i» (дерево рангов) + синяя пилюля текущего ранга;
 *  - снизу по центру: валюта + прозрачный хотбар 1..5 (портрет + цена, без рамок и подложек).
 */

type HudModal = 'settings' | 'log' | 'match' | 'rank' | 'units' | 'summon' | 'index' | 'shop' | 'quests' | 'trading' | null;

interface LobbyHudProps {
  canPlay: boolean;
  onGraphicsChange: (g: GraphicsLevel) => void;
  /** true, пока открыто любое окно HUD (App прячет джойстик). */
  onBusy: (busy: boolean) => void;
}

const DIFF_ORDER: Difficulty[] = ['easy', 'normal', 'hard', 'insane', 'nightmare'];
const DIFF_COLOR: Record<Difficulty, string> = { easy: 'green', normal: 'blue', hard: 'yellow', insane: 'orange', nightmare: 'purple', endless: 'red' };

/** Страницы лога: от старых к новым (как X/Y в референсе — последняя страница самая свежая). */
const UPDATE_LOG: { ver: string; items: string[] }[] = [
  {
    ver: 'v0.2 — Character',
    items: ['Third-person avatar with joystick and jump button', 'Cloudy sky, IBL reflections and crisp shadows'],
  },
  {
    ver: 'v0.3 — Living Plaza',
    items: ['Summon stage with odds board', 'Matchmaking pads: Toilet City, Endless, Cameraman HQ', 'AFK World: +10 Coins and +1 Gem every 15s', 'Trading Plaza (online soon)'],
  },
  {
    ver: 'v0.4 — Roblox Comic UI',
    items: ['3D unit and enemy portraits instead of emoji', 'New lobby HUD: menu, rank, currency and a 5-slot deck', 'Quick Matchmaking right from the HUD', 'Glossy comic-style windows'],
  },
  {
    ver: 'v0.5 — Index, Shop, Quests',
    items: [
      'Index!: unit and enemy catalog, enemies unlock on first kill',
      'Exclusive Shop!: Titan Crate, Spider Crate, boosters, daily reward and promo codes',
      'Quests!: quests with progress and rewards (Coins, Gems, XP, boosters)',
      '2x Coins and 2x Luck boosters work: activate in Units -> Items',
    ],
  },
  {
    ver: 'v0.6 — Stage 1: Core',
    items: [
      '8 rarities, 10 units (TV Woman, Pumpkin Farmer), 6 difficulties',
      'Toilet City and Cameraman HQ maps',
      'Ranks by Total Damage, Basic / Mythic / Spider / Titan Crate',
      '1x / 1.5x / 2x speed, 15-unit limit per map',
    ],
  },
];

const LOG_PAGES = UPDATE_LOG.map((u) => {
  const [title, ...rest] = u.ver.split(' — ');
  return { title, sub: rest.join(' — '), items: u.items };
});

/* ───────── плитки левого столбца: векторные иллюстрации ───────── */

const INK = '#0a0a1a';

function Stop({ o, c }: { o: number; c: string }) {
  return <stop offset={o} stopColor={c} />;
}

function ArtUnits() {
  return (
    <svg viewBox="0 0 64 80" aria-hidden="true">
      <defs>
        <linearGradient id="au-suit" x1="0" y1="0" x2="1" y2="1">
          <Stop o={0} c="#4a4a66" />
          <Stop o={0.55} c="#24243a" />
          <Stop o={1} c="#0c0c16" />
        </linearGradient>
        <linearGradient id="au-lapel" x1="0" y1="0" x2="0" y2="1">
          <Stop o={0} c="#2c2c42" />
          <Stop o={1} c="#12121e" />
        </linearGradient>
        <linearGradient id="au-shirt" x1="0" y1="0" x2="0" y2="1">
          <Stop o={0} c="#ffffff" />
          <Stop o={1} c="#c9d0de" />
        </linearGradient>
        <linearGradient id="au-steel" x1="0" y1="0" x2="1" y2="1">
          <Stop o={0} c="#ffffff" />
          <Stop o={0.45} c="#c0cadc" />
          <Stop o={1} c="#6f7c96" />
        </linearGradient>
        <linearGradient id="au-tie" x1="0" y1="0" x2="1" y2="1">
          <Stop o={0} c="#ff6b6b" />
          <Stop o={1} c="#a80f0f" />
        </linearGradient>
        <linearGradient id="au-gun" x1="0" y1="0" x2="0" y2="1">
          <Stop o={0} c="#e6ecf6" />
          <Stop o={0.5} c="#8e9ab2" />
          <Stop o={1} c="#4a5670" />
        </linearGradient>
        <linearGradient id="au-glove" x1="0" y1="0" x2="1" y2="1">
          <Stop o={0} c="#5a5a78" />
          <Stop o={1} c="#1a1a2a" />
        </linearGradient>
        <radialGradient id="au-lens" cx="0.4" cy="0.35" r="0.75">
          <Stop o={0} c="#d8fbff" />
          <Stop o={0.45} c="#34b8ff" />
          <Stop o={1} c="#0a4f9a" />
        </radialGradient>
        <radialGradient id="au-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#7fe3ff" stopOpacity="0.9" />
          <stop offset="1" stopColor="#7fe3ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g fill={INK} stroke={INK} strokeWidth="2.4" strokeLinejoin="round">
        <path d="M2 80V56c0-10 9-16 25-16s25 6 25 16v24z" />
        <path d="M43 50c8-1 13 3 13 11v9c0 3-2 5-5 5s-5-2-5-5z" />
        <rect x="7" y="6" width="40" height="28" rx="7" />
        <rect x="48" y="57" width="15" height="7" rx="2" />
        <path d="M49 63h7l-1.6 10h-5z" />
      </g>
      <path d="M2 80V56c0-10 9-16 25-16s25 6 25 16v24z" fill="url(#au-suit)" />
      <path d="M6 57c1-8 8-13 21-13" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" opacity="0.28" />
      <path d="M44 80V59c0-6-4-10-9-13 12 1 17 6 17 13v21z" fill="#000000" opacity="0.28" />
      <path d="M8 80V58l10-13 5 10-9 25zM46 80V58L36 45l-5 10 9 25z" fill="url(#au-lapel)" />
      <rect x="23" y="32" width="8" height="9" rx="2" fill="#8b95aa" />
      <path d="M18 43l9 17 9-17-5-3h-8z" fill="url(#au-shirt)" />
      <path d="M18 43l7-3 2 6zM36 43l-7-3-2 6z" fill="#dfe4ee" />
      <path d="M24.6 47h4.8l-1 4h-2.8z" fill="url(#au-tie)" />
      <path d="M25.4 51h3.2l2.6 14-4.2 4.4-4.2-4.4z" fill="url(#au-tie)" />
      <path d="M26.6 52l1.4 12" fill="none" stroke="#ffffff" strokeWidth="0.9" strokeLinecap="round" opacity="0.35" />
      <path d="M43 50c8-1 13 3 13 11v9c0 3-2 5-5 5s-5-2-5-5z" fill="url(#au-suit)" />
      <path d="M46 52c5 0 8 3 8 8" fill="none" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" opacity="0.25" />
      <path d="M49 63h7l-1.6 10h-5z" fill="url(#au-gun)" />
      <circle cx="52.5" cy="68" r="4.4" fill="url(#au-glove)" />
      <circle cx="51.2" cy="66.6" r="1.4" fill="#ffffff" opacity="0.3" />
      <rect x="48" y="57" width="15" height="7" rx="2" fill="url(#au-gun)" />
      <path d="M50 58.6h11" stroke="#ffffff" strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
      <rect x="61" y="58.5" width="2" height="2.4" rx="0.8" fill="#2a3046" />
      <circle cx="27" cy="19" r="19" fill="url(#au-glow)" />
      <rect x="7" y="6" width="40" height="28" rx="7" fill="url(#au-steel)" />
      <path d="M8 26c8 4 30 4 38 0v1c0 4-3 7-7 7H15c-4 0-7-3-7-7z" fill="#4a5670" opacity="0.35" />
      <path d="M12 10h30" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" opacity="0.75" />
      <rect x="12" y="13" width="30" height="17" rx="4.5" fill="#1b2335" />
      <path d="M14 15h26" stroke="#ffffff" strokeWidth="1" strokeLinecap="round" opacity="0.18" />
      <circle cx="27" cy="21.5" r="7" fill="url(#au-lens)" />
      <circle cx="27" cy="21.5" r="3.2" fill="#0b3a78" opacity="0.7" />
      <circle cx="24.6" cy="18.8" r="1.8" fill="#ffffff" />
      <rect x="14" y="2" width="13" height="6" rx="2" fill="url(#au-steel)" />
      <circle cx="40" cy="5.5" r="3.6" fill="url(#au-steel)" />
      <circle cx="40" cy="5.5" r="1.1" fill="#dfe6f2" />
    </svg>
  );
}

function ArtShop() {
  return (
    <svg viewBox="0 0 64 80" aria-hidden="true">
      <defs>
        <linearGradient id="as-bag" x1="0" y1="0" x2="0" y2="1">
          <Stop o={0} c="#ff6a5e" />
          <Stop o={1} c="#c41d1a" />
        </linearGradient>
        <linearGradient id="as-handle" x1="0" y1="0" x2="0" y2="1">
          <Stop o={0} c="#f4f7ff" />
          <Stop o={1} c="#a9b6d0" />
        </linearGradient>
        <radialGradient id="as-gold" cx="0.35" cy="0.3" r="0.8">
          <Stop o={0} c="#fff6a8" />
          <Stop o={1} c="#f0a800" />
        </radialGradient>
        <radialGradient id="as-blue" cx="0.35" cy="0.3" r="0.8">
          <Stop o={0} c="#c4f0ff" />
          <Stop o={1} c="#1f8fe0" />
        </radialGradient>
      </defs>
      <path d="M15 32c0-17 5-24 17-24s17 7 17 24" fill="none" stroke={INK} strokeWidth="7" strokeLinecap="round" />
      <path d="M15 32c0-17 5-24 17-24s17 7 17 24" fill="none" stroke="url(#as-handle)" strokeWidth="4" strokeLinecap="round" />
      <circle cx="23" cy="33" r="6.5" fill="url(#as-gold)" stroke={INK} strokeWidth="1.8" />
      <path d="M32 27l7 6-3.5 8h-7L25 33z" fill="url(#as-blue)" stroke={INK} strokeWidth="1.8" strokeLinejoin="round" transform="translate(5 -3)" />
      <rect x="31" y="27" width="8" height="8" rx="1.5" fill="#b565ff" stroke={INK} strokeWidth="1.8" />
      <path d="M5 38h54l-5.5 36c-.6 3.2-2.6 4.6-5.8 4.6H16.3c-3.2 0-5.2-1.4-5.8-4.6z" fill="url(#as-bag)" stroke={INK} strokeWidth="1.9" strokeLinejoin="round" />
      <path d="M21 46v28M32 46v28M43 46v28M9 56h46M12 67h40" fill="none" stroke="#8c1410" strokeWidth="1.4" opacity="0.55" />
      <path d="M8 41h48" stroke="#ffb0a8" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

function ArtTrading() {
  return (
    <svg viewBox="0 0 64 80" aria-hidden="true">
      <defs>
        <linearGradient id="at-red" x1="0" y1="0" x2="0" y2="1">
          <Stop o={0} c="#ff6a6a" />
          <Stop o={1} c="#c71a1f" />
        </linearGradient>
        <linearGradient id="at-green" x1="0" y1="0" x2="0" y2="1">
          <Stop o={0} c="#7dff7d" />
          <Stop o={1} c="#1fa82a" />
        </linearGradient>
      </defs>
      <path d="M2 52l19-19v10h30v17H21v10z" fill="url(#at-red)" stroke={INK} strokeWidth="1.9" strokeLinejoin="round" />
      <path d="M62 28L43 9v10H13v17h30v10z" fill="url(#at-green)" stroke={INK} strokeWidth="1.9" strokeLinejoin="round" transform="translate(0 2)" />
      <path d="M8 51l12-12" stroke="#ffc2c2" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M20 17h22" stroke="#d6ffd6" strokeWidth="2.4" strokeLinecap="round" transform="translate(0 2)" />
    </svg>
  );
}

function ArtQuests() {
  return (
    <svg viewBox="0 0 64 80" aria-hidden="true">
      <defs>
        <linearGradient id="aq-paper" x1="0" y1="0" x2="1" y2="1">
          <Stop o={0} c="#fff3cf" />
          <Stop o={1} c="#ecd596" />
        </linearGradient>
        <linearGradient id="aq-quill" x1="0" y1="0" x2="1" y2="1">
          <Stop o={0} c="#ff8a4a" />
          <Stop o={1} c="#d63a1a" />
        </linearGradient>
      </defs>
      <path d="M12 8h34c4 0 6 3 6 6v50c0 5-3 8-8 8H18c-5 0-8-3-8-8V20" fill="url(#aq-paper)" stroke={INK} strokeWidth="1.9" strokeLinejoin="round" />
      <path d="M12 8c-5 0-8 3-8 7s3 7 8 7h8V8z" fill="#e6cf96" stroke={INK} strokeWidth="1.9" strokeLinejoin="round" />
      <path d="M22 28h24M22 38h24M22 48h14" stroke="#b79a5c" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M58 6c-10 4-18 14-22 30l6-4c2-6 6-12 16-26z" fill="url(#aq-quill)" stroke={INK} strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M55 10c-6 4-11 11-14 20" stroke="#ffd2b0" strokeWidth="1.4" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function Tile({ tone, label, art, dot, onClick }: { tone: string; label: string; art: ReactNode; dot?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`lh-tile ${tone}`}
      aria-label={label}
      onClick={() => {
        uiClick();
        onClick();
      }}
    >
      <span className="lh-tile-art">{art}</span>
      <span className="lh-tile-lbl">{label}</span>
      {dot && <i className="cx-dot" />}
    </button>
  );
}

function Pill({ round, label, onClick, children }: { round?: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`lh-pill ${round ? 'round' : ''}`}
      aria-label={label}
      onClick={() => {
        uiClick();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

/* ───────── Matchmaking! ───────── */

function QuickMatchModal({ canPlay, slotIds, onClose }: { canPlay: boolean; slotIds: UnitId[]; onClose: () => void }) {
  const loadout = useMetaStore((s) => s.loadout);
  const cleared = useMetaStore((s) => s.cleared);
  const isMapUnlocked = useMetaStore((s) => s.isMapUnlocked);
  const startMatch = useMatchStore((s) => s.startMatch);
  const [map, setMap] = useState<MapId>('toilet_city');
  const [msg, setMsg] = useState('');

  const unlocked = isMapUnlocked(map);
  const req = MAP_UNLOCK[map];
  const art = slotIds.slice(0, 2);

  const go = (d: Difficulty): void => {
    sound.unlock();
    uiClick();
    if (!canPlay) {
      setMsg('Loading engine…');
      return;
    }
    if (!unlocked) {
      sound.play('hit');
      setMsg(req ? `Map locked: clear "${MAPS[req].name}" first.` : 'Map locked.');
      return;
    }
    if (loadout.length === 0) {
      sound.play('hit');
      setMsg('Deck is empty — equip units in Units.');
      return;
    }
    sound.play('wave');
    if (!startMatch(map, d)) setMsg('Failed to start match.');
  };

  const Art = (
    <span className="mm-art pt-bare">
      {art.map((id, i) => (
        <UnitIcon key={`${id}${i}`} id={id} size={82} />
      ))}
    </span>
  );

  return (
    <Modal title="Matchmaking!" wide onClose={onClose} sub={`Deck ${loadout.length}/${LOADOUT_SLOTS}`}>
      <div className="mm-cards">
        {MAP_IDS.slice(0, 2).map((id, i) => {
          const ok = isMapUnlocked(id);
          return (
            <button
              key={id}
              type="button"
              className={`mm-card ${i === 0 ? 'g' : 'y'} ${map === id ? 'on' : ''} ${ok ? '' : 'locked'}`}
              onClick={() => {
                uiClick();
                setMap(id);
                setMsg('');
              }}
            >
              {Art}
              <span className="mm-name">{MAPS[id].name}</span>
              <span className="mm-sub">{ok ? 'Pick a difficulty' : 'Locked'}</span>
            </button>
          );
        })}
        <button type="button" className="mm-card p" disabled={!canPlay} onClick={() => go('endless')}>
          {Art}
          <span className="mm-name">Endless</span>
          <span className="mm-sub">{MAPS[map].name}</span>
        </button>
      </div>
      <div className="mm-sec">{MAPS[map].name} — tap difficulty to start</div>
      <div className="mm-row">
        {DIFF_ORDER.map((d) => (
          <button key={d} type="button" className={`cx-btn ${DIFF_COLOR[d]}`} disabled={!unlocked || !canPlay} onClick={() => go(d)}>
            <span>{DIFFICULTIES[d].name}</span>
            <small>
              {DIFFICULTIES[d].waves} Waves{cleared[`${map}:${d}`] ? ' ✓' : ''}
            </small>
          </button>
        ))}
      </div>
      <div className="mm-info">
        <b>Check your units!</b>
      </div>
      {msg && <div className="mm-msg">{msg}</div>}
    </Modal>
  );
}

/* ───────── Update Log! ───────── */

function Chev({ double, dir }: { double?: boolean; dir: 'l' | 'r' }) {
  const d = dir === 'l' ? (double ? 'M14 5L7 11l7 6M22 5l-7 6 7 6' : 'M18 5l-7 6 7 6') : double ? 'M10 5l7 6-7 6M2 5l7 6-7 6' : 'M6 5l7 6-7 6';
  return (
    <svg viewBox="0 0 24 22" aria-hidden="true">
      <path d={d} fill="none" stroke={INK} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LogModal({ onClose }: { onClose: () => void }) {
  const last = LOG_PAGES.length - 1;
  const [page, setPage] = useState(last);
  const go = (p: number): void => {
    uiClick();
    setPage(Math.min(last, Math.max(0, p)));
  };
  const cur = LOG_PAGES[page];
  return (
    <Modal
      title="Update Log!"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="cx-sqbtn" aria-label="First page" disabled={page === 0} onClick={() => go(0)}>
            <Chev double dir="l" />
          </button>
          <button type="button" className="cx-sqbtn" aria-label="Prev" disabled={page === 0} onClick={() => go(page - 1)}>
            <Chev dir="l" />
          </button>
          <span className="lg-page">
            {page + 1}/{LOG_PAGES.length}
          </span>
          <button type="button" className="cx-sqbtn" aria-label="Next" disabled={page === last} onClick={() => go(page + 1)}>
            <Chev dir="r" />
          </button>
          <button type="button" className="cx-sqbtn" aria-label="Last page" disabled={page === last} onClick={() => go(last)}>
            <Chev double dir="r" />
          </button>
        </>
      }
    >
      <div className="lg">
        <div className="lg-title">{cur.title}</div>
        {cur.sub && <div className="lg-date">{cur.sub}</div>}
        <ul className="lg-list">
          {cur.items.map((t) => (
            <li key={t}>✦ {t}</li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

/* ───────── HUD ───────── */

export function LobbyHud({ canPlay, onGraphicsChange, onBusy }: LobbyHudProps) {
  const coins = useMetaStore((s) => s.coins);
  const gems = useMetaStore((s) => s.gems);
  const loadoutUids = useMetaStore((s) => s.loadout);
  const instances = useMetaStore((s) => s.instances);
  const loadoutUnitIds = useMetaStore((s) => s.loadoutUnitIds);
  const totalDamage = useMetaStore((s) => s.stats.totalDamage);
  const clearedCount = useMetaStore((s) => Object.keys(s.cleared).length);
  const lastDaily = useMetaStore((s) => s.lastDaily);
  const claimableQuests = useClaimableQuests();
  const [modal, setModal] = useState<HudModal>(null);
  /** Откуда открыт Index (чтобы «закрыть» возвращало в Summon). */
  const [indexBack, setIndexBack] = useState<HudModal>(null);

  useEffect(() => {
    onBusy(modal !== null);
  }, [modal, onBusy]);
  useEffect(() => () => onBusy(false), [onBusy]);

  const rank = useMemo(() => computeRank(totalDamage), [totalDamage]);
  const rankName = rank.index < 0 ? 'Rookie' : rank.name;
  /** unitId экипированных экземпляров по слотам (пересчёт при смене колоды или коллекции). */
  const slotIds = useMemo(() => loadoutUnitIds(), [loadoutUnitIds, loadoutUids, instances]);

  const open = (m: HudModal): void => setModal(m);
  const close = (): void => setModal(null);
  const dailyReady = lastDaily !== dayKey();

  return (
    <>
      <div className="lh">
        <div className="lh-tl">
          <Pill round label="Settings" onClick={() => open('settings')}>
            <IconGear />
          </Pill>
          <Pill label="Update Log" onClick={() => open('log')}>
            <IconScroll />
            <span className="cx-lbl">Update Log</span>
          </Pill>
          <Pill label="Matchmaking" onClick={() => open('match')}>
            <IconGlobe />
            <span className="cx-lbl">Matchmaking</span>
          </Pill>
        </div>

        <div className="lh-left">
          <Tile tone="blue" label="Units" art={<ArtUnits />} onClick={() => open('units')} />
          <Tile tone="green" label="Shop" art={<ArtShop />} dot={dailyReady} onClick={() => open('shop')} />
          <Tile tone="gold" label="Trading" art={<ArtTrading />} onClick={() => open('trading')} />
          <Tile tone="violet" label="Quests" art={<ArtQuests />} dot={claimableQuests > 0} onClick={() => open('quests')} />
        </div>

        <div className="lh-rank">
          <button
            type="button"
            className="lh-rank-i"
            aria-label="Rank Tree"
            onClick={() => {
              uiClick();
              open('rank');
            }}
          >
            i
          </button>
          <div className="lh-rank-card">
            <div className="lh-rank-name" style={{ '--rk': rankColor(rankName) } as CSSProperties}>
              {rankName}
            </div>
            <div className="lh-rank-row">
              <span className="lh-rank-pct">{rank.percent}%</span>
              <div className="lh-rank-bar" aria-label={rank.next ? `Next: ${rank.next}` : 'Max rank'}>
                <i style={{ width: `${rank.percent}%` }} />
                <b style={{ left: '20%' }} />
                <b style={{ left: '40%' }} />
                <b style={{ left: '60%' }} />
                <b style={{ left: '80%' }} />
              </div>
            </div>
          </div>
        </div>

        <div className="lh-bottom">
          <div className="lh-cur">
            <div className="lh-cp">
              <CoinIcon />
              {fmtNum(coins)}
            </div>
            <div className="lh-cp">
              <GemIcon />
              {fmtNum(gems)}
            </div>
            <div className="lh-cp">
              <CupIcon />
              {clearedCount}
            </div>
          </div>
          <div className="lh-slots">
            {Array.from({ length: LOADOUT_SLOTS }, (_, i) => {
              const id = slotIds[i];
              if (!id) {
                return (
                  <button
                    key={i}
                    type="button"
                    className="lh-slot empty"
                    aria-label={`Empty slot ${i + 1}`}
                    onClick={() => {
                      uiClick();
                      open('units');
                    }}
                  >
                    <span className="lh-slot-n">{i + 1}</span>
                    <span className="lh-slot-void" />
                  </button>
                );
              }
              const def = UNITS[id];
              return (
                <button
                  key={i}
                  type="button"
                  className={`lh-slot r-${def.rarity}`}
                  aria-label={`${def.name}, slot ${i + 1}`}
                  onClick={() => {
                    uiClick();
                    open('units');
                  }}
                >
                  <span className="lh-slot-n">{i + 1}</span>
                  <UnitIcon id={id} size={54} />
                  <span className="lh-slot-cost">${def.placeCost}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {modal === 'settings' && <SettingsModal onClose={close} onGraphicsChange={onGraphicsChange} />}
      {modal === 'log' && <LogModal onClose={close} />}
      {modal === 'match' && <QuickMatchModal canPlay={canPlay} slotIds={slotIds} onClose={close} />}
      {modal === 'rank' && <RankTreeModal onClose={close} />}
      {modal === 'units' && <YourUnitsModal onClose={close} onOpenSummon={() => open('summon')} />}
      {modal === 'summon' && (
        <SummonModal
          onClose={close}
          onOpenIndex={() => {
            setIndexBack('summon');
            open('index');
          }}
        />
      )}
      {modal === 'index' && <IndexModal onClose={() => open(indexBack)} />}
      {modal === 'shop' && <ShopModal onClose={close} />}
      {modal === 'quests' && <QuestsModal onClose={close} />}
      {modal === 'trading' && <TradingModal onClose={close} />}
    </>
  );
}
