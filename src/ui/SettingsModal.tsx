import { useState } from 'react';
import { sound } from '../audio/SoundEngine';
import { isErudaWanted, setEruda } from '../debug';
import { useMetaStore, type GraphicsLevel } from '../store/metaStore';
import { InstallCard } from './InstallCard';
import { Modal, uiClick } from './common';

/** Настройки: графика, звук, счётчик FPS, eruda, админ-панель (тест), сброс прогресса. */

const GRAPHICS: { id: GraphicsLevel; label: string; hint: string }[] = [
  { id: 'low', label: 'Low', hint: 'Potato: без bloom и теней' },
  { id: 'medium', label: 'Medium', hint: 'Чистый рендер без bloom, 60 FPS' },
  { id: 'high', label: 'High', hint: 'Bloom + тени' },
];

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
  const setAdminEnabled = useMetaStore((s) => s.setAdminEnabled);
  const setGraphics = useMetaStore((s) => s.setGraphics);
  const setVolume = useMetaStore((s) => s.setVolume);
  const setMuted = useMetaStore((s) => s.setMuted);
  const setShowFps = useMetaStore((s) => s.setShowFps);
  const resetProfile = useMetaStore((s) => s.resetProfile);

  const [eruda, setErudaState] = useState<boolean>(isErudaWanted());
  const [confirmReset, setConfirmReset] = useState(false);

  const pickGraphics = (g: GraphicsLevel): void => {
    uiClick();
    setGraphics(g);
    onGraphicsChange?.(g);
  };

  const onVolume = (v: number): void => {
    setVolume(v);
    sound.setVolume(v);
  };

  const toggleMute = (): void => {
    const next = !muted;
    setMuted(next);
    sound.setMuted(next);
    if (!next) uiClick();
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

  return (
    <Modal title="Настройки" onClose={onClose}>
      <InstallCard />
      <div className="st-block">
        <div className="st-title">Графика</div>
        <div className="st-seg">
          {GRAPHICS.map((g) => (
            <button key={g.id} className={`st-opt ${graphics === g.id ? 'on' : ''}`} onClick={() => pickGraphics(g.id)}>
              {g.label}
            </button>
          ))}
        </div>
        <div className="st-hint">{GRAPHICS.find((g) => g.id === graphics)?.hint}</div>
      </div>

      <div className="st-block">
        <div className="st-title">Звук</div>
        <div className="st-vol">
          <button className={`st-opt mute ${muted ? 'on' : ''}`} onClick={toggleMute} aria-label="Выключить звук">
            {muted ? '🔇' : '🔊'}
          </button>
          <input
            className="st-range"
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(volume * 100)}
            disabled={muted}
            aria-label="Громкость"
            onChange={(e) => onVolume(Number(e.target.value) / 100)}
            onPointerUp={() => {
              sound.unlock();
              sound.play('ui');
            }}
          />
          <span className="st-pct">{Math.round(volume * 100)}%</span>
        </div>
      </div>

      <div className="st-block">
        <div className="st-title">Отладка</div>
        <button
          className={`st-toggle ${showFps ? 'on' : ''}`}
          onClick={() => {
            uiClick();
            setShowFps(!showFps);
          }}
        >
          <span>Счётчик FPS / Backend / Draw Calls</span>
          <i>{showFps ? 'ВКЛ' : 'ВЫКЛ'}</i>
        </button>
        <button className={`st-toggle ${eruda ? 'on' : ''}`} onClick={toggleEruda}>
          <span>Консоль eruda (?debug=1)</span>
          <i>{eruda ? 'ВКЛ' : 'ВЫКЛ'}</i>
        </button>
        <button
          className={`st-toggle ${adminEnabled ? 'on' : ''}`}
          onClick={() => {
            uiClick();
            setAdminEnabled(!adminEnabled);
          }}
        >
          <span>Админ-панель (тест)</span>
          <i>{adminEnabled ? 'ВКЛ' : 'ВЫКЛ'}</i>
        </button>
        <div className="st-hint">Кнопка Admin: накрутка валюты, урона, юнитов, волн. Также включается через ?admin=1 или ?debug=1 в адресе.</div>
      </div>

      <div className="st-block">
        <div className="st-title">Прогресс</div>
        {confirmReset ? (
          <div className="lb-row">
            <button
              className="lb-btn ghost"
              onClick={() => {
                uiClick();
                setConfirmReset(false);
              }}
            >
              Отмена
            </button>
            <button className="lb-btn danger" onClick={doReset}>
              Да, стереть всё
            </button>
          </div>
        ) : (
          <button
            className="lb-btn ghost"
            onClick={() => {
              uiClick();
              setConfirmReset(true);
            }}
          >
            Сбросить прогресс
          </button>
        )}
        {confirmReset && <p className="lb-note warn">Валюта, коллекция, колода и достижения будут удалены без возврата.</p>}
      </div>
    </Modal>
  );
}
