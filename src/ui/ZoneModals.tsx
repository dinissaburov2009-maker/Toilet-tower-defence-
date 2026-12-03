import './zones.css';
import { useEffect, useState } from 'react';
import { DIFFICULTIES, MAPS, MAP_IDS } from '../core/data/maps';
import type { Difficulty, MapId } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { useMatchStore } from '../store/matchStore';
import { MAP_UNLOCK, useMetaStore } from '../store/metaStore';
import { Modal, fmtNum, uiClick } from './common';

/**
 * Окна и HUD, которые открываются при входе игрока в светящиеся зоны 3D-лобби:
 *  - PodBar       — нижняя панель кабинки карты (Cameraman HQ / Toilet City / Endless): «Starting In N»,
 *                   кнопка Start, «Players 1/5 ›» с выбором сложности (или карты для Endless);
 *  - MapLoading   — короткий экран загрузки карты перед стартом матча;
 *  - SoonMapModal — витринные кабинки (Desert / Toilet HQ / Toilet Lab): «появится позже» + быстрый старт рабочих карт;
 *  - MatchModal   — окно выбора карты и сложности с 3-секундным отсчётом (запасной вариант, из лобби не открывается);
 *  - TradingModal — окно Trading в комикс-стиле (онлайн-трейд в разработке: слоты игроков + поиск снизу);
 *  - AfkHud       — мини-режим AFK World: таймер и награда каждые AFK_TICK_SEC секунд.
 */

const MAP_ICON: Record<MapId, string> = { toilet_city: '🚽', cameraman_hq: '📷' };
const MAP_DIFFS: Difficulty[] = ['easy', 'normal', 'hard', 'insane', 'nightmare', 'endless'];
/** Сложности, переключаемые прямо на панели кабинки (Endless — отдельная кабинка). */
const POD_DIFFS: Difficulty[] = ['easy', 'normal', 'hard', 'insane', 'nightmare'];
/** Рабочие карты в порядке показа на витринных кабинках. */
const PLAYABLE_MAPS: MapId[] = ['cameraman_hq', 'toilet_city'];
/** Вместимость кабинки. */
const POD_MAX_PLAYERS = 5;

/** Причина, по которой матч на карте сейчас не стартует (null — можно играть). */
export function startProblem(map: MapId): string | null {
  const meta = useMetaStore.getState();
  if (!meta.isMapUnlocked(map)) {
    const req = MAP_UNLOCK[map];
    return req ? `Карта закрыта: пройди «${MAPS[req].name}».` : 'Карта закрыта.';
  }
  if (meta.loadout.length === 0) return 'Колода пуста — выбери юнитов в Units.';
  return null;
}

/** Награда AFK-режима за один тик. */
export const AFK_TICK_SEC = 15;
export const AFK_COINS = 10;
export const AFK_GEMS = 1;

interface MatchProps {
  /** Карта платформы; без неё (Endless) карту выбирает игрок. */
  mapId?: MapId;
  /** Платформа Endless: сложность фиксирована. */
  endlessOnly?: boolean;
  /** false — движок ещё не готов. */
  canPlay?: boolean;
  onClose: () => void;
}

export function MatchModal({ mapId, endlessOnly = false, canPlay = true, onClose }: MatchProps) {
  const loadout = useMetaStore((s) => s.loadout);
  const cleared = useMetaStore((s) => s.cleared);
  const bestEndless = useMetaStore((s) => s.bestEndless);
  const isMapUnlocked = useMetaStore((s) => s.isMapUnlocked);
  const startMatch = useMatchStore((s) => s.startMatch);

  const [map, setMap] = useState<MapId>(mapId ?? 'toilet_city');
  const [pending, setPending] = useState<Difficulty | null>(null);
  const [count, setCount] = useState(3);
  const [msg, setMsg] = useState('');

  const unlocked = isMapUnlocked(map);
  const unlockReq = MAP_UNLOCK[map];
  const unlockName = unlockReq ? MAPS[unlockReq].name : '';

  const launch = (d: Difficulty): void => {
    sound.play('wave');
    if (!startMatch(map, d)) {
      setPending(null);
      setMsg('Не удалось начать матч.');
    }
  };

  const choose = (d: Difficulty): void => {
    sound.unlock();
    uiClick();
    if (!unlocked || !canPlay) {
      sound.play('hit');
      return;
    }
    if (loadout.length === 0) {
      sound.play('hit');
      setMsg('Колода пуста — выбери юнитов в Инвентаре (меню ☰).');
      return;
    }
    setMsg('');
    setCount(3);
    setPending(d);
  };

  // отсчёт 3…2…1 -> старт
  useEffect(() => {
    if (!pending) return;
    if (count <= 0) {
      launch(pending);
      return;
    }
    const id = window.setTimeout(() => setCount((c) => c - 1), 1000);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, count]);

  const best = bestEndless[map] ?? 0;
  const title = endlessOnly ? 'Endless ☠' : MAPS[map].name;

  return (
    <Modal title={title} onClose={onClose} lockBackdrop={pending !== null}>
      {pending ? (
        <div className="zm-count">
          <div className="zm-count-num">{count > 0 ? count : '▶'}</div>
          <div className="zm-count-txt">
            {MAPS[map].name} · {DIFFICULTIES[pending].name}
            <br />
            Матч начнётся автоматически
          </div>
          <button
            className="lb-btn"
            onClick={() => {
              uiClick();
              setPending(null);
            }}
          >
            Отмена
          </button>
        </div>
      ) : (
        <>
          {endlessOnly ? (
            <>
              <div className="lb-sec">Карта</div>
              <div className="lb-maps">
                {MAP_IDS.map((id) => {
                  const ok = isMapUnlocked(id);
                  return (
                    <button
                      key={id}
                      className={`lb-map ${map === id ? 'on' : ''} ${ok ? '' : 'locked'}`}
                      onClick={() => {
                        uiClick();
                        setMap(id);
                        setMsg('');
                      }}
                    >
                      <span className="lb-map-ico">{ok ? MAP_ICON[id] : '🔒'}</span>
                      <b>{MAPS[id].name}</b>
                      <small>{(bestEndless[id] ?? 0) > 0 ? `рекорд: волна ${bestEndless[id]}` : 'без рекорда'}</small>
                    </button>
                  );
                })}
              </div>
              <div className="lb-info">
                HP базы {DIFFICULTIES.endless.baseHp} · старт {DIFFICULTIES.endless.startCash} Cash
                {best > 0 ? ` · рекорд: волна ${best}` : ''}
              </div>
              <button className="zm-endless-btn" disabled={!unlocked || !canPlay} onClick={() => choose('endless')}>
                ☠ Старт Endless
              </button>
            </>
          ) : (
            <>
              <div className="zm-head">
                <span className="zm-head-ico">{unlocked ? MAP_ICON[map] : '🔒'}</span>
                <div>
                  <div className="zm-head-name">{MAPS[map].name}</div>
                  <div className="zm-head-sub">Выбери сложность — старт через 3 секунды</div>
                </div>
              </div>
              <div className="lb-diffs">
                {MAP_DIFFS.map((d) => (
                  <button key={d} className="lb-diff" disabled={!unlocked || !canPlay} onClick={() => choose(d)}>
                    <b>{DIFFICULTIES[d].name}</b>
                    <small>{DIFFICULTIES[d].waves > 0 ? `${DIFFICULTIES[d].waves} волн` : '∞'}</small>
                    {cleared[`${map}:${d}`] && <span className="lb-done">✓</span>}
                  </button>
                ))}
              </div>
              <div className="lb-info">
                Easy: HP базы {DIFFICULTIES.easy.baseHp} · старт {DIFFICULTIES.easy.startCash} Cash
                {best > 0 ? ` · рекорд Endless: волна ${best}` : ''}
              </div>
            </>
          )}
          {!unlocked && <p className="lb-note warn">Карта закрыта: пройди «{unlockName}» на любой сложности, кроме Endless.</p>}
          {msg && <p className="lb-note warn">{msg}</p>}
        </>
      )}
    </Modal>
  );
}

interface PodBarProps {
  title: string;
  /** Секунды до старта (9..1); null — отсчёт приостановлен (есть проблема со стартом). */
  count: number | null;
  players: number;
  endless: boolean;
  map: MapId;
  diff: Difficulty;
  /** Причина, по которой старт невозможен. */
  problem: string | null;
  canPlay: boolean;
  onDiff: (d: Difficulty) => void;
  onMap: (m: MapId) => void;
  onStart: () => void;
}

/** Нижняя панель кабинки карты: не закрывает экран, игрок может сойти с подиума в любой момент. */
export function PodBar({ title, count, players, endless, map, diff, problem, canPlay, onDiff, onMap, onStart }: PodBarProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pod-bar" role="group" aria-label={title}>
      {open && (
        <div className="pod-opts">
          {endless
            ? MAP_IDS.map((id) => (
                <button
                  key={id}
                  className={`pod-chip ${map === id ? 'on' : ''}`}
                  onClick={() => {
                    uiClick();
                    onMap(id);
                  }}
                >
                  {MAPS[id].name}
                </button>
              ))
            : POD_DIFFS.map((d) => (
                <button
                  key={d}
                  className={`pod-chip ${diff === d ? 'on' : ''}`}
                  onClick={() => {
                    uiClick();
                    onDiff(d);
                  }}
                >
                  {DIFFICULTIES[d].name}
                </button>
              ))}
        </div>
      )}
      <div className="pod-card">
        <div className="pod-title">{title}</div>
        <div className="pod-sub">{endless ? `Карта: ${MAPS[map].name}` : DIFFICULTIES[diff].name}</div>
        {problem && <div className="pod-warn">{problem}</div>}
        <div className="pod-row">
          <div className="pod-box">
            <small>Starting In</small>
            <b>{count === null ? '–' : count}</b>
          </div>
          <button
            className="pod-start"
            disabled={!canPlay || problem !== null}
            onClick={() => {
              uiClick();
              onStart();
            }}
          >
            Start
          </button>
          <button
            className="pod-box pod-players"
            aria-label={endless ? 'Выбор карты' : 'Выбор сложности'}
            onClick={() => {
              uiClick();
              setOpen((o) => !o);
            }}
          >
            <small>Players</small>
            <b>
              {players}/{POD_MAX_PLAYERS}
            </b>
            <span className="pod-arrow">{open ? '‹' : '›'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** Короткий экран загрузки перед стартом матча. */
export function MapLoading({ title }: { title: string }) {
  return (
    <div className="zm-loading" role="status">
      <div className="zm-loading-name">{title}</div>
      <div className="zm-loading-sub">Загрузка…</div>
      <div className="zm-loading-bar">
        <i />
      </div>
    </div>
  );
}

interface SoonProps {
  /** Название закрытой карты. */
  title: string;
  canPlay?: boolean;
  /** Быстрый старт рабочей карты (сложность Easy). */
  onStart: (map: MapId) => void;
  onClose: () => void;
}

/** Витринная кабинка: карта появится позже; предлагаем рабочие карты. */
export function SoonMapModal({ title, canPlay = true, onStart, onClose }: SoonProps) {
  const [msg, setMsg] = useState('');
  const names = PLAYABLE_MAPS.map((id) => MAPS[id].name).join(' и ');
  const pick = (id: MapId): void => {
    uiClick();
    const problem = startProblem(id);
    if (problem || !canPlay) {
      sound.play('hit');
      setMsg(problem ?? 'Движок ещё загружается.');
      return;
    }
    onStart(id);
  };
  return (
    <Modal title={title} onClose={onClose}>
      <div className="zm-soon">
        <div className="zm-soon-ico">🚧</div>
        <p>
          Карта {title} появится позже.
          <br />
          Пока доступны: {names}
        </p>
      </div>
      <div className="zm-soon-btns">
        {PLAYABLE_MAPS.map((id) => (
          <button key={id} className="lb-btn primary" disabled={!canPlay} onClick={() => pick(id)}>
            {MAP_ICON[id]} {MAPS[id].name}
          </button>
        ))}
      </div>
      {msg && <p className="lb-note warn">{msg}</p>}
    </Modal>
  );
}

/** Окно Trading: онлайн-трейд ещё в разработке — показываем слоты игроков и вылезающий снизу поиск. */
const TRADE_SLOTS = 4;

function ScrollGlyph() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path d="M8 5h15c2 0 3 1.4 3 3v17c0 2-1.4 3-3 3H11c-2 0-3-1-3-3V9" fill="#f6e6bd" stroke="#0a0a1a" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M8 5C5 5 4 6.6 4 8s1 3 4 3h4V5z" fill="#e6cf96" stroke="#0a0a1a" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M14 14h9M14 19h9" stroke="#b79a5c" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function TradingModal({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const slots = Array.from({ length: TRADE_SLOTS }, (_, i) => ({ name: `Player slot ${i + 1}`, tag: '@waiting-for-online' }));
  const shown = slots.filter((s) => q === '' || s.name.toLowerCase().includes(q) || s.tag.includes(q));
  return (
    <Modal
      title="Trading"
      onClose={onClose}
      footer={
        <div className="tr-search">
          <input
            className="tr-input"
            type="text"
            inputMode="search"
            placeholder="Search"
            aria-label="Поиск игрока"
            value={query}
            maxLength={24}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="tr-scroll" aria-hidden="true">
            <ScrollGlyph />
          </span>
        </div>
      }
    >
      <div className="tr-info">Онлайн-трейд в разработке — появится в следующем обновлении.</div>
      <div className="tr-list">
        {shown.map((s) => (
          <div key={s.name} className="tr-row off">
            <div className="tr-who">
              <div className="tr-name">{s.name}</div>
              <div className="tr-tag">{s.tag}</div>
            </div>
            <button type="button" className="cx-btn gray" disabled>
              Trade
            </button>
          </div>
        ))}
        {shown.length === 0 && <div className="tr-info">Никого не найдено</div>}
      </div>
    </Modal>
  );
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** HUD AFK-режима: живёт, пока игрок стоит в зоне портала. */
export function AfkHud({ onExit }: { onExit: () => void }) {
  const [elapsed, setElapsed] = useState(0);
  const [earned, setEarned] = useState({ coins: 0, gems: 0 });

  useEffect(() => {
    const id = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (elapsed > 0 && elapsed % AFK_TICK_SEC === 0) {
      const coins = AFK_COINS * (useMetaStore.getState().isBoostActive('coins') ? 2 : 1);
      useMetaStore.setState((s) => ({ coins: s.coins + coins, gems: s.gems + AFK_GEMS }));
      setEarned((e) => ({ coins: e.coins + coins, gems: e.gems + AFK_GEMS }));
      sound.play('coin');
    }
  }, [elapsed]);

  const left = AFK_TICK_SEC - (elapsed % AFK_TICK_SEC);
  const pct = ((AFK_TICK_SEC - left) / AFK_TICK_SEC) * 100;

  return (
    <div className="afk-hud">
      <span className="afk-ico">🌀</span>
      <div className="afk-body">
        <div className="afk-title">AFK World</div>
        <div className="afk-time">
          {pad2(Math.floor(elapsed / 60))}:{pad2(elapsed % 60)} · награда через {left} с (+{AFK_COINS} 🪙 +{AFK_GEMS} 💎)
        </div>
        <div className="afk-earn">
          За сессию: +{fmtNum(earned.coins)} 🪙 +{fmtNum(earned.gems)} 💎
        </div>
        <div className="afk-bar">
          <i style={{ width: `${pct}%` }} />
        </div>
      </div>
      <button className="afk-exit" onClick={onExit}>
        Выйти
      </button>
    </div>
  );
}
