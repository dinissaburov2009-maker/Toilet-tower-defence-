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
    ver: 'v0.2 — Персонаж',
    items: ['Аватар от 3-го лица, джойстик и кнопка прыжка', 'Небо с облаками, IBL-отражения, чёткие тени'],
  },
  {
    ver: 'v0.3 — Живая площадь',
    items: ['Сцена Summon с табло шансов', 'Платформы Matchmaking: Toilet City, Endless, Cameraman HQ', 'AFK World: +10 Coins и +1 Gem каждые 15 с', 'Trading Plaza (скоро онлайн)'],
  },
  {
    ver: 'v0.4 — Roblox Comic UI',
    items: ['3D-портреты юнитов и врагов вместо эмодзи', 'Новый HUD лобби: меню, ранг, валюта и колода из 5 слотов', 'Быстрый Matchmaking прямо из HUD', 'Окна в глянцевом комикс-стиле'],
  },
  {
    ver: 'v0.5 — Index, Shop, Quests',
    items: [
      'Index!: каталог юнитов и врагов, враги открываются первым убийством',
      'Exclusive Shop!: Titan Crate, Spider Crate, бустеры, ежедневная награда и промокоды',
      'Quests!: квесты с прогрессом и наградами (Coins, Gems, XP, бустеры)',
      'Бустеры 2x Coins и 2x Luck работают: активация в Units -> Items',
    ],
  },
  {
    ver: 'v0.6 — Этап 1: ядро',
    items: [
      '8 редкостей, 10 юнитов (TV Woman, Pumpkin Farmer), 6 сложностей',
      'Карты Toilet City и Cameraman HQ',
      'Ранги по Total Damage, Basic / Mythic / Spider / Titan Crate',
      'Скорость 1x / 1.5x / 2x, лимит 15 юнитов на карту',
    ],
  },
];

const LOG_PAGES = UPDATE_LOG.map((u) => {
  const [title, ...rest] = u.ver.split(' — ');
  return { title, sub: rest.join(' — '), items: u.items };
});

/* ───────── плитки левого столбца: векторные иллюстрации ───────── */

const INK = '#0a0a1a';

function ArtUnits() {
  return (
    <svg viewBox="0 0 64 80" aria-hidden="true">
      <path d="M8 80V52c0-9 8-14 24-14s24 5 24 14v28z" fill="#15151f" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M25 40l7 14 7-14z" fill="#f2f2f2" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      <path d="M32 46l-3 16 3 4 3-4z" fill="#d42a2a" stroke={INK} strokeWidth="1.6" strokeLinejoin="round" />
      <rect x="15" y="6" width="34" height="27" rx="5" fill="#cfd6e2" stroke={INK} strokeWidth="3" />
      <rect x="20" y="11" width="24" height="12" rx="2" fill="#2a3346" stroke={INK} strokeWidth="2" />
      <circle cx="32" cy="17" r="4" fill="#7fd6ff" stroke={INK} strokeWidth="1.6" />
      <rect x="22" y="1" width="9" height="6" rx="2" fill="#aab3c4" stroke={INK} strokeWidth="2" />
    </svg>
  );
}

function ArtShop() {
  return (
    <svg viewBox="0 0 64 80" aria-hidden="true">
      <path d="M14 30c0-18 6-24 18-24s18 6 18 24" fill="none" stroke={INK} strokeWidth="9" strokeLinecap="round" />
      <path d="M14 30c0-18 6-24 18-24s18 6 18 24" fill="none" stroke="#c9d2e4" strokeWidth="5" strokeLinecap="round" />
      <circle cx="24" cy="34" r="6" fill="#ffd23a" stroke={INK} strokeWidth="2" />
      <circle cx="38" cy="32" r="6" fill="#3db0ff" stroke={INK} strokeWidth="2" />
      <rect x="29" y="28" width="9" height="9" fill="#a24bff" stroke={INK} strokeWidth="2" />
      <path d="M5 38h54l-6 36c-1 3-3 4-6 4H17c-3 0-5-1-6-4z" fill="#e8302c" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M20 44v28M32 44v28M44 44v28M9 54h46M12 66h40" stroke="#8c1410" strokeWidth="2.4" />
      <path d="M8 40h48" stroke="#ff8a80" strokeWidth="2.4" />
    </svg>
  );
}

function ArtTrading() {
  return (
    <svg viewBox="0 0 64 80" aria-hidden="true">
      <path d="M2 50l18-18v10h30v16H20v10z" fill="#e0262a" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M62 24L44 6v10H16v16h28v10z" fill="#3fdc3f" stroke={INK} strokeWidth="3" strokeLinejoin="round" transform="translate(0 4)" />
      <path d="M8 49l12-12" stroke="#ff9a9a" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M20 14h24" stroke="#b6ffb6" strokeWidth="2.4" strokeLinecap="round" transform="translate(0 4)" />
    </svg>
  );
}

function ArtQuests() {
  return (
    <svg viewBox="0 0 64 80" aria-hidden="true">
      <path d="M12 8h34c4 0 6 3 6 6v50c0 5-3 8-8 8H18c-5 0-8-3-8-8V20" fill="#f6e6bd" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M12 8c-5 0-8 3-8 7s3 7 8 7h8V8z" fill="#e6cf96" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M22 28h24M22 38h24M22 48h14" stroke="#b79a5c" strokeWidth="3" strokeLinecap="round" />
      <path d="M58 6c-10 4-18 14-22 30l6-4c2-6 6-12 16-26z" fill="#e8532a" stroke={INK} strokeWidth="2.4" strokeLinejoin="round" />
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
      setMsg('Движок ещё загружается…');
      return;
    }
    if (!unlocked) {
      sound.play('hit');
      setMsg(req ? `Карта закрыта: пройди «${MAPS[req].name}».` : 'Карта закрыта.');
      return;
    }
    if (loadout.length === 0) {
      sound.play('hit');
      setMsg('Колода пуста — выбери юнитов в Units.');
      return;
    }
    sound.play('wave');
    if (!startMatch(map, d)) setMsg('Не удалось начать матч.');
  };

  const Art = (
    <span className="mm-art pt-bare">
      {art.map((id, i) => (
        <UnitIcon key={`${id}${i}`} id={id} size={72} />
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
              {DIFFICULTIES[d].waves} волн{cleared[`${map}:${d}`] ? ' ✓' : ''}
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
          <button type="button" className="cx-sqbtn" aria-label="Первая страница" disabled={page === 0} onClick={() => go(0)}>
            <Chev double dir="l" />
          </button>
          <button type="button" className="cx-sqbtn" aria-label="Назад" disabled={page === 0} onClick={() => go(page - 1)}>
            <Chev dir="l" />
          </button>
          <span className="lg-page">
            {page + 1}/{LOG_PAGES.length}
          </span>
          <button type="button" className="cx-sqbtn" aria-label="Вперёд" disabled={page === last} onClick={() => go(page + 1)}>
            <Chev dir="r" />
          </button>
          <button type="button" className="cx-sqbtn" aria-label="Последняя страница" disabled={page === last} onClick={() => go(last)}>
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
            aria-label="Дерево рангов"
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
              <div className="lh-rank-bar" aria-label={rank.next ? `Дальше: ${rank.next}` : 'Максимальный ранг'}>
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
                    aria-label={`Слот ${i + 1} пуст`}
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
                  aria-label={`${def.name}, слот ${i + 1}`}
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
