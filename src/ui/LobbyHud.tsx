import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { DIFFICULTIES, MAPS, MAP_IDS } from '../core/data/maps';
import { LOADOUT_SLOTS, UNITS } from '../core/data/units';
import type { Difficulty, MapId } from '../core/types';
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
import { Modal, fmtNum, uiClick } from './common';
import { IconGear, IconGlobe, IconQuests, IconScroll, IconShop, IconTrading, IconUnits } from './icons';
import { UnitIcon } from './Portrait';
import { RANKS, computeRank } from './rank';

/**
 * Главный HUD 3D-лобби (Этап 3A).
 *  - сверху слева: Settings, Update Log, Matchmaking;
 *  - слева столбцом: Units / Shop / Trading / Quests;
 *  - справа сверху: карточка ранга;
 *  - снизу по центру: валюта + 5 слотов колоды с 3D-портретами и ценой.
 * Этап 3C: Shop (Exclusive Shop!), Quests (Quests!) и Index (из Summon) — отдельные окна, 2D-меню убрано.
 */

type HudModal = 'settings' | 'log' | 'match' | 'rank' | 'units' | 'summon' | 'index' | 'shop' | 'quests' | 'trading' | null;

interface LobbyHudProps {
  canPlay: boolean;
  onGraphicsChange: (g: GraphicsLevel) => void;
  /** true, пока открыто любое окно HUD (App прячет джойстик). */
  onBusy: (busy: boolean) => void;
}

const DIFF_ORDER: Difficulty[] = ['easy', 'normal', 'hard', 'insane', 'nightmare', 'endless'];

const UPDATE_LOG: { ver: string; items: string[] }[] = [
  {
    ver: 'v0.6 — Этап 1: ядро',
    items: [
      '8 редкостей, 10 юнитов (TV Woman, Pumpkin Farmer), 6 сложностей',
      'Карты Toilet City и Cameraman HQ',
      'Ранги по Total Damage, Basic / Mythic / Spider / Titan Crate',
      'Скорость 1x / 1.5x / 2x, лимит 15 юнитов на карту',
    ],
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
    ver: 'v0.4 — Roblox Comic UI',
    items: [
      '3D-портреты юнитов и врагов вместо эмодзи',
      'Новый HUD лобби: меню, ранг, валюта и колода из 5 слотов',
      'Быстрый Matchmaking прямо из HUD',
      'Окна в глянцевом комикс-стиле',
    ],
  },
  {
    ver: 'v0.3 — Живая площадь',
    items: ['Сцена Summon с табло шансов', 'Платформы Matchmaking: Toilet City, Endless, Cameraman HQ', 'AFK World: +10 Coins и +1 Gem каждые 15 с', 'Trading Plaza (скоро онлайн)'],
  },
  {
    ver: 'v0.2 — Персонаж',
    items: ['Аватар от 3-го лица, джойстик и кнопка прыжка', 'Небо с облаками, IBL-отражения, чёткие тени'],
  },
];

function Cup() {
  return (
    <svg viewBox="0 0 24 24" className="cx-cup" aria-hidden="true">
      <path d="M6 3h12v6a6 6 0 0 1-12 0z" fill="#ffd54a" stroke="#0a0a1a" strokeWidth="2" strokeLinejoin="round" />
      <path d="M6 5H2v2a4 4 0 0 0 4 4M18 5h4v2a4 4 0 0 1-4 4" fill="none" stroke="#0a0a1a" strokeWidth="2" strokeLinecap="round" />
      <path d="M12 15v4M8 21h8" stroke="#0a0a1a" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

function Btn({ cls, onClick, children, label }: { cls: string; onClick: () => void; children: ReactNode; label: string }) {
  return (
    <button
      type="button"
      className={`cx-btn ${cls}`}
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

/** Быстрый выбор карты и сложности без бега к порталу. */
function QuickMatchModal({ canPlay, onClose }: { canPlay: boolean; onClose: () => void }) {
  const loadout = useMetaStore((s) => s.loadout);
  const cleared = useMetaStore((s) => s.cleared);
  const bestEndless = useMetaStore((s) => s.bestEndless);
  const isMapUnlocked = useMetaStore((s) => s.isMapUnlocked);
  const startMatch = useMatchStore((s) => s.startMatch);
  const [map, setMap] = useState<MapId>('toilet_city');
  const [msg, setMsg] = useState('');

  const unlocked = isMapUnlocked(map);
  const req = MAP_UNLOCK[map];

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

  return (
    <Modal title="Matchmaking" onClose={onClose}>
      <div className="lh-sec">Карта</div>
      <div className="lh-qm-maps">
        {MAP_IDS.map((id) => {
          const ok = isMapUnlocked(id);
          return (
            <button
              key={id}
              type="button"
              className={`lh-qm-map ${map === id ? 'on' : ''} ${ok ? '' : 'locked'}`}
              onClick={() => {
                uiClick();
                setMap(id);
                setMsg('');
              }}
            >
              <span>{MAPS[id].name}</span>
              <small>{ok ? ((bestEndless[id] ?? 0) > 0 ? `рекорд Endless: ${bestEndless[id]}` : 'открыта') : 'закрыта'}</small>
            </button>
          );
        })}
      </div>
      <div className="lh-sec">Сложность — старт сразу</div>
      <div className="lh-qm-diffs">
        {DIFF_ORDER.map((d) => (
          <button
            key={d}
            type="button"
            className={`cx-btn ${d === 'endless' ? 'red' : d === 'nightmare' ? 'purple' : d === 'normal' ? 'yellow' : 'green'}`}
            disabled={!unlocked || !canPlay}
            onClick={() => go(d)}
          >
            <span>{DIFFICULTIES[d].name}</span>
            <small>{DIFFICULTIES[d].waves > 0 ? `${DIFFICULTIES[d].waves} волн` : 'бесконечно'}{cleared[`${map}:${d}`] ? ' ✓' : ''}</small>
          </button>
        ))}
      </div>
      {msg && <div className="lh-box">{msg}</div>}
    </Modal>
  );
}

function LogModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Update Log" onClose={onClose}>
      {UPDATE_LOG.map((u) => (
        <div key={u.ver} className="lh-box">
          <div className="lh-log-ver">{u.ver}</div>
          <ul className="lh-log-list">
            {u.items.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      ))}
    </Modal>
  );
}

function RankModal({ rankIndex, onClose }: { rankIndex: number; onClose: () => void }) {
  return (
    <Modal title="Ранги" onClose={onClose}>
      {RANKS.map((r, i) => (
        <div key={r.name} className={`lh-rank-row ${i === rankIndex ? 'cur' : ''}`}>
          <b>{r.name}</b>
          <small>{fmtNum(r.from)} урона</small>
          <span>{r.bonus}</span>
        </div>
      ))}
      <div className="lh-box">Ранг растёт от Total Damage — всего урона, нанесённого врагам. За каждый новый ранг даётся награда. Бонус ранга к стартовому Cash действует в каждом матче, бонус удачи — в Summon.</div>
    </Modal>
  );
}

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
  /** unitId экипированных экземпляров по слотам (пересчёт при смене колоды или коллекции). */
  const slotIds = useMemo(() => loadoutUnitIds(), [loadoutUnitIds, loadoutUids, instances]);

  const open = (m: HudModal): void => setModal(m);
  const close = (): void => setModal(null);
  const dailyReady = lastDaily !== dayKey();

  return (
    <>
      <div className="lh">
        <div className="lh-tl">
          <Btn cls="gray" label="Settings" onClick={() => open('settings')}>
            <IconGear />
          </Btn>
          <Btn cls="orange" label="Update Log" onClick={() => open('log')}>
            <IconScroll />
            <span className="cx-lbl">Update Log</span>
          </Btn>
          <Btn cls="green" label="Matchmaking" onClick={() => open('match')}>
            <IconGlobe />
            <span className="cx-lbl">Matchmaking</span>
          </Btn>
        </div>

        <div className="lh-left">
          <Btn cls="blue cx-sq" label="Units" onClick={() => open('units')}>
            <IconUnits />
            <span>Units</span>
          </Btn>
          <Btn cls="green cx-sq" label="Shop" onClick={() => open('shop')}>
            <IconShop />
            <span>Shop</span>
            {dailyReady && <i className="cx-dot" />}
          </Btn>
          <Btn cls="yr cx-sq" label="Trading" onClick={() => open('trading')}>
            <IconTrading />
            <span>Trading</span>
          </Btn>
          <Btn cls="purple cx-sq" label="Quests" onClick={() => open('quests')}>
            <IconQuests />
            <span>Quests</span>
            {claimableQuests > 0 && <i className="cx-dot" />}
          </Btn>
        </div>

        <div className="lh-rank">
          <div className="lh-rank-card">
            <div className="lh-rank-name cx-stroke">
              {rank.name} {rank.percent}%
            </div>
            <button
              type="button"
              className="lh-rank-i"
              aria-label="О рангах"
              onClick={() => {
                uiClick();
                open('rank');
              }}
            >
              i
            </button>
            <div className="lh-rank-bar">
              <div style={{ width: `${rank.percent}%` }} />
            </div>
            <div className="lh-rank-next">{rank.next ? `Дальше: ${rank.next}` : 'Максимальный ранг'}</div>
          </div>
        </div>

        <div className="lh-bottom">
          <div className="lh-cur">
            <div className="cx-pill">
              <span className="cx-coin">$</span>
              {fmtNum(coins)}
            </div>
            <div className="cx-pill">
              <span className="cx-gem" />
              {fmtNum(gems)}
            </div>
            <div className="cx-pill">
              <Cup />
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
                    <b>+</b>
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
                  <UnitIcon id={id} size={44} />
                  <span className="lh-slot-cost">${def.placeCost}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {modal === 'settings' && <SettingsModal onClose={close} onGraphicsChange={onGraphicsChange} />}
      {modal === 'log' && <LogModal onClose={close} />}
      {modal === 'match' && <QuickMatchModal canPlay={canPlay} onClose={close} />}
      {modal === 'rank' && <RankModal rankIndex={rank.index} onClose={close} />}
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
