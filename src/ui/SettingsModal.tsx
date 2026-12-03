import { useRef, useState, type ReactNode } from 'react';
import { sound } from '../audio/SoundEngine';
import { isErudaWanted, setEruda } from '../debug';
import { useMetaStore, type GraphicsLevel } from '../store/metaStore';
import { InstallCard } from './InstallCard';
import { Modal, fmtNum, uiClick } from './common';

/**
 * Settings! + Your Stats (Этап 3A): крупные кнопки-строки в голубой карточке и блок статистики справа от рамки
 * (на узком экране — внизу карточки).
 * Music = общий звук (muted), Sounds = громкость эффектов (volume > 0): отдельного музыкального канала в движке нет.
 */

const GRAPHICS_ORDER: GraphicsLevel[] = ['low', 'medium', 'high'];
const GRAPHICS_LABEL: Record<GraphicsLevel, string> = { low: 'Low', medium: 'Medium', high: 'High' };
const GRAPHICS_TONE: Record<GraphicsLevel, string> = { low: 'off', medium: 'mid', high: '' };
/** Громкость, на которую возвращается «Sounds: On». */
const DEFAULT_VOLUME = 0.8;

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));
const fmtTime = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec));
  return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
};

/* ───────── иконки строк ───────── */
const IK = '#0a0a1a';
const svgp = { fill: 'none', stroke: IK, strokeWidth: 3, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;

function IcMusic() {
  return (
    <svg viewBox="0 0 40 40" className="sx-ico" aria-hidden="true">
      <circle cx="20" cy="20" r="14" fill="#1f6fdc" {...svgp} />
      <path d="M16 27V14l9-2v12" {...svgp} stroke="#fff" strokeWidth="3.4" />
      <circle cx="14" cy="27" r="3" fill="#fff" {...svgp} />
      <circle cx="23" cy="24" r="3" fill="#fff" {...svgp} />
    </svg>
  );
}
function IcSound() {
  return (
    <svg viewBox="0 0 40 40" className="sx-ico" aria-hidden="true">
      <path d="M5 16h7l9-8v24l-9-8H5z" fill="#fff" {...svgp} />
      <path d="M27 14c3 3 3 9 0 12M32 10c5 6 5 14 0 20" {...svgp} stroke="#fff" strokeWidth="3.4" />
    </svg>
  );
}
function IcGraphics() {
  return (
    <svg viewBox="0 0 40 40" className="sx-ico" aria-hidden="true">
      <rect x="5" y="7" width="30" height="26" rx="4" fill="#7fd4ff" {...svgp} />
      <path d="M7 29l9-10 7 7 4-4 8 8" fill="#2fbf4a" {...svgp} />
      <circle cx="26" cy="15" r="3.4" fill="#ffd54a" {...svgp} strokeWidth="2.4" />
    </svg>
  );
}
function IcFps() {
  return (
    <svg viewBox="0 0 40 40" className="sx-ico" aria-hidden="true">
      <path d="M6 30a14 14 0 1 1 28 0z" fill="#fff" {...svgp} />
      <path d="M20 30l7-11" {...svgp} stroke="#e0262a" strokeWidth="3.6" />
      <circle cx="20" cy="30" r="3" fill="#0a0a1a" />
    </svg>
  );
}
function IcConsole() {
  return (
    <svg viewBox="0 0 40 40" className="sx-ico" aria-hidden="true">
      <rect x="4" y="7" width="32" height="26" rx="4" fill="#23283d" {...svgp} />
      <path d="M10 16l6 5-6 5M19 27h10" {...svgp} stroke="#5fe06a" strokeWidth="3.4" />
    </svg>
  );
}
function IcAdmin() {
  return (
    <svg viewBox="0 0 40 40" className="sx-ico" aria-hidden="true">
      <path d="M20 4l13 5v10c0 9-6 15-13 18C13 34 7 28 7 19V9z" fill="#c68bff" {...svgp} />
      <path d="M14 20l5 5 8-10" {...svgp} stroke="#fff" strokeWidth="3.6" />
    </svg>
  );
}
function IcReset() {
  return (
    <svg viewBox="0 0 40 40" className="sx-ico" aria-hidden="true">
      <path d="M9 12h22l-2 22H11z" fill="#fff" {...svgp} />
      <path d="M6 12h28M15 12V7h10v5M16 18v11M24 18v11" {...svgp} />
    </svg>
  );
}

interface RowProps {
  icon: ReactNode;
  label: string;
  value: string;
  /** '' — зелёная, 'off' — красная, 'mid' — оранжевая, 'yel' — жёлтая. */
  tone?: string;
  onClick: () => void;
}

function Row({ icon, label, value, tone = '', onClick }: RowProps) {
  return (
    <button type="button" className="sx-row" onClick={onClick}>
      {icon}
      <span className="sx-label">{label}</span>
      <span className={`sx-pill ${tone}`}>{value}</span>
    </button>
  );
}

interface Props {
  onClose: () => void;
  /** Применить пресет графики к живому движку (App). */
  onGraphicsChange?: (g: GraphicsLevel) => void;
}

export function SettingsModal({ onClose, onGraphicsChange }: Props) {
  const graphics = useMetaStore((s) => s.graphics);
  const volume = useMetaStore((s) => s.volume);
  const muted = useMetaStore((s) => s.muted);
  const showFps = useMetaStore((s) => s.showFps);
  const adminEnabled = useMetaStore((s) => s.adminEnabled);
  const stats = useMetaStore((s) => s.stats);
  const setAdminEnabled = useMetaStore((s) => s.setAdminEnabled);
  const setGraphics = useMetaStore((s) => s.setGraphics);
  const setVolume = useMetaStore((s) => s.setVolume);
  const setMuted = useMetaStore((s) => s.setMuted);
  const setShowFps = useMetaStore((s) => s.setShowFps);
  const resetProfile = useMetaStore((s) => s.resetProfile);

  const [eruda, setErudaState] = useState<boolean>(isErudaWanted());
  const [confirmReset, setConfirmReset] = useState(false);
  /** Последняя ненулевая громкость — на неё возвращается «Sounds: On». */
  const lastVolume = useRef<number>(volume > 0 ? volume : DEFAULT_VOLUME);

  const cycleGraphics = (): void => {
    uiClick();
    const next = GRAPHICS_ORDER[(GRAPHICS_ORDER.indexOf(graphics) + 1) % GRAPHICS_ORDER.length];
    setGraphics(next);
    onGraphicsChange?.(next);
  };

  const toggleMusic = (): void => {
    const next = !muted;
    setMuted(next);
    sound.setMuted(next);
    if (!next) uiClick();
  };

  const toggleSounds = (): void => {
    const on = volume > 0;
    if (on) lastVolume.current = volume;
    const v = on ? 0 : lastVolume.current;
    setVolume(v);
    sound.setVolume(v);
    if (!on) uiClick();
  };

  const toggleEruda = (): void => {
    uiClick();
    const next = !eruda;
    setErudaState(next);
    void setEruda(next);
  };

  const doReset = (): void => {
    sound.unlock();
    resetProfile();
    const s = useMetaStore.getState();
    sound.setVolume(s.volume);
    sound.setMuted(s.muted);
    onGraphicsChange?.(s.graphics);
    setErudaState(isErudaWanted());
    setConfirmReset(false);
    sound.play('sell');
  };

  const statLines: { k: string; v: string }[] = [
    { k: 'Wins', v: fmtNum(stats.wins) },
    { k: 'Total Coins', v: String(stats.totalCoins) },
    { k: 'Total Gems', v: String(stats.totalGems) },
    { k: 'Total Trades', v: String(stats.totalTrades) },
    { k: 'Total Summons', v: String(stats.summons) },
    { k: 'Total Time', v: fmtTime(stats.playTimeSec) },
    { k: 'Loses', v: String(stats.losses) },
  ];
  const statsView = (
    <>
      <div className="hd">Your Stats:</div>
      {statLines.map((l) => (
        <div key={l.k}>
          {l.k}: {l.v}
        </div>
      ))}
    </>
  );

  return (
    <Modal title="Settings!" onClose={onClose} side={<div className="sx-stats">{statsView}</div>}>
      <div className="sx-install">
        <InstallCard />
      </div>
      <div className="sx-rows">
        <Row icon={<IcMusic />} label="Music" value={muted ? 'Off' : 'On'} tone={muted ? 'off' : ''} onClick={toggleMusic} />
        <Row icon={<IcSound />} label="Sounds" value={volume > 0 ? 'On' : 'Off'} tone={volume > 0 ? '' : 'off'} onClick={toggleSounds} />
        <Row icon={<IcGraphics />} label="Графика" value={GRAPHICS_LABEL[graphics]} tone={GRAPHICS_TONE[graphics]} onClick={cycleGraphics} />
        <Row
          icon={<IcFps />}
          label="Счётчик FPS"
          value={showFps ? 'On' : 'Off'}
          tone={showFps ? '' : 'off'}
          onClick={() => {
            uiClick();
            setShowFps(!showFps);
          }}
        />
        <Row icon={<IcConsole />} label="Консоль eruda" value={eruda ? 'On' : 'Off'} tone={eruda ? '' : 'off'} onClick={toggleEruda} />
        <Row
          icon={<IcAdmin />}
          label="Админ-панель (тест)"
          value={adminEnabled ? 'On' : 'Off'}
          tone={adminEnabled ? '' : 'off'}
          onClick={() => {
            uiClick();
            setAdminEnabled(!adminEnabled);
          }}
        />
        {confirmReset ? (
          <>
            <div className="sx-confirm">
              <button
                type="button"
                className="cx-btn gray"
                onClick={() => {
                  uiClick();
                  setConfirmReset(false);
                }}
              >
                Отмена
              </button>
              <button type="button" className="cx-btn red" onClick={doReset}>
                Да, стереть всё
              </button>
            </div>
            <p className="sx-note warn">Валюта, коллекция, колода и достижения будут удалены без возврата.</p>
          </>
        ) : (
          <Row
            icon={<IcReset />}
            label="Сброс прогресса"
            value="Reset"
            tone="off"
            onClick={() => {
              uiClick();
              setConfirmReset(true);
            }}
          />
        )}
      </div>
      <div className="sx-stats sx-stats-in">{statsView}</div>
    </Modal>
  );
}
