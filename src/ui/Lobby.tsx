import { useState, type ReactNode } from 'react';
import { DIFFICULTIES, MAPS, MAP_IDS } from '../core/data/maps';
import type { Difficulty, MapId } from '../core/types';
import { sound } from '../audio/SoundEngine';
import { useMatchStore } from '../store/matchStore';
import { MAP_UNLOCK, dailyReward, dayKey, useMetaStore, type GraphicsLevel } from '../store/metaStore';
import { InventoryModal } from './InventoryModal';
import { SettingsModal } from './SettingsModal';
import { SummonModal } from './SummonModal';
import { Modal, UNIT_ICON, fmtNum, uiClick } from './common';
import { UNITS } from '../core/data/units';

/** Лобби: валюта, выбор карты и сложности, Play, Summon / Inventory / Награды / Настройки. */

const DIFF_ORDER: Difficulty[] = ['easy', 'normal', 'nightmare', 'endless'];
const MAP_ICON: Record<MapId, string> = { neon_city: '🌃', reactor_hq: '🏭' };

type ModalId = 'summon' | 'inventory' | 'rewards' | 'settings' | null;

function yesterdayKey(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return dayKey(d);
}

/** Ежедневная награда + ввод промокодов. */
function RewardsModal({ onClose }: { onClose: () => void }) {
  const lastDaily = useMetaStore((s) => s.lastDaily);
  const dailyStreak = useMetaStore((s) => s.dailyStreak);
  const claimDaily = useMetaStore((s) => s.claimDaily);
  const redeemCode = useMetaStore((s) => s.redeemCode);

  const [code, setCode] = useState('');
  const [codeMsg, setCodeMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dailyMsg, setDailyMsg] = useState('');

  const claimable = lastDaily !== dayKey();
  const nextStreak = claimable ? (lastDaily === yesterdayKey() ? dailyStreak + 1 : 1) : dailyStreak;
  const preview = dailyReward(nextStreak);

  const onClaim = (): void => {
    sound.unlock();
    const r = claimDaily();
    if (!r.ok) {
      sound.play('hit');
      return;
    }
    sound.play('coin');
    setDailyMsg(`Получено: +${fmtNum(r.coins)} 🪙  +${fmtNum(r.gems)} 💎 · серия ${r.streak}`);
  };

  const onRedeem = (): void => {
    sound.unlock();
    const r = redeemCode(code);
    if (r.ok && r.reward) {
      sound.play('upgrade');
      const parts: string[] = [];
      if (r.reward.coins > 0) parts.push(`+${fmtNum(r.reward.coins)} 🪙`);
      if (r.reward.gems > 0) parts.push(`+${fmtNum(r.reward.gems)} 💎`);
      setCodeMsg({ ok: true, text: `Код принят: ${parts.join('  ')}` });
      setCode('');
      return;
    }
    sound.play('hit');
    const text =
      r.reason === 'used' ? 'Этот код уже использован.' : r.reason === 'empty' ? 'Введи код.' : 'Такого кода нет.';
    setCodeMsg({ ok: false, text });
  };

  return (
    <Modal title="Награды и коды" onClose={onClose}>
      <div className="st-block">
        <div className="st-title">Ежедневная награда</div>
        <div className="rw-daily">
          <div>
            <div className="rw-streak">Серия: {dailyStreak} дн.</div>
            <div className="rw-reward">
              {claimable ? 'Сегодня' : 'Следующая'}: {fmtNum(preview.coins)} 🪙 + {fmtNum(preview.gems)} 💎
            </div>
          </div>
          <button className="lb-btn primary" disabled={!claimable} onClick={onClaim}>
            {claimable ? 'Забрать' : 'Завтра'}
          </button>
        </div>
        {dailyMsg && <p className="lb-note good">{dailyMsg}</p>}
      </div>

      <div className="st-block">
        <div className="st-title">Промокод</div>
        <div className="lb-row">
          <input
            className="rw-input"
            value={code}
            maxLength={24}
            placeholder="Введи код"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            onChange={(e) => {
              setCode(e.target.value);
              setCodeMsg(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onRedeem();
            }}
          />
          <button className="lb-btn primary" onClick={onRedeem}>
            Применить
          </button>
        </div>
        {codeMsg && <p className={`lb-note ${codeMsg.ok ? 'good' : 'warn'}`}>{codeMsg.text}</p>}
      </div>
    </Modal>
  );
}

interface LobbyProps {
  /** Применить пресет графики к живому движку (передаётся в Настройки). */
  onGraphicsChange?: (g: GraphicsLevel) => void;
  /** false — движок ещё не готов: «ИГРАТЬ» заблокирована. */
  canPlay?: boolean;
  /** Дополнительный блок в конце прокручиваемой области (карточка установки PWA). */
  extra?: ReactNode;
  /** Закрыть меню и вернуться на 3D-площадь. */
  onClose?: () => void;
}

export function Lobby({ onGraphicsChange, canPlay = true, extra, onClose }: LobbyProps) {
  const coins = useMetaStore((s) => s.coins);
  const gems = useMetaStore((s) => s.gems);
  const loadout = useMetaStore((s) => s.loadout);
  const cleared = useMetaStore((s) => s.cleared);
  const bestEndless = useMetaStore((s) => s.bestEndless);
  const lastDaily = useMetaStore((s) => s.lastDaily);
  const isMapUnlocked = useMetaStore((s) => s.isMapUnlocked);
  const startMatch = useMatchStore((s) => s.startMatch);

  const [map, setMap] = useState<MapId>('neon_city');
  const [diff, setDiff] = useState<Difficulty>('easy');
  const [modal, setModal] = useState<ModalId>(null);
  const [msg, setMsg] = useState('');

  const dailyReady = lastDaily !== dayKey();
  const unlocked = isMapUnlocked(map);
  const def = DIFFICULTIES[diff];

  const play = (): void => {
    sound.unlock();
    if (!unlocked || !canPlay) {
      sound.play('hit');
      return;
    }
    if (loadout.length === 0) {
      sound.play('hit');
      setMsg('Колода пуста — выбери юнитов в Инвентаре.');
      return;
    }
    sound.play('wave');
    if (!startMatch(map, diff)) {
      setMsg('Не удалось начать матч.');
    }
  };

  const open = (m: ModalId): void => {
    uiClick();
    setModal(m);
  };

  const unlockName = MAP_UNLOCK[map] ? MAPS[MAP_UNLOCK[map] as MapId].name : '';
  const best = bestEndless[map] ?? 0;

  return (
    <div className="lb">
      <div className="lb-top">
        <div className="lb-logo">
          <span>🚽</span> Toilet TD
        </div>
        <div className="lb-cur">
          <span className="lb-chip coin">🪙 {fmtNum(coins)}</span>
          <span className="lb-chip gem">💎 {fmtNum(gems)}</span>
          {onClose && (
            <button
              type="button"
              className="lb-chip lb-walk"
              onClick={() => {
                uiClick();
                onClose();
              }}
            >
              🏃 Площадь
            </button>
          )}
        </div>
      </div>

      <div className="lb-scroll">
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
                <small>
                  {DIFF_ORDER.filter((d) => d !== 'endless' && cleared[`${id}:${d}`]).length}/3 пройдено
                </small>
              </button>
            );
          })}
        </div>

        <div className="lb-sec">Сложность</div>
        <div className="lb-diffs">
          {DIFF_ORDER.map((d) => (
            <button
              key={d}
              className={`lb-diff ${diff === d ? 'on' : ''}`}
              onClick={() => {
                uiClick();
                setDiff(d);
                setMsg('');
              }}
            >
              <b>{DIFFICULTIES[d].name}</b>
              <small>{DIFFICULTIES[d].waves > 0 ? `${DIFFICULTIES[d].waves} волн` : '∞'}</small>
              {cleared[`${map}:${d}`] && <span className="lb-done">✓</span>}
            </button>
          ))}
        </div>
        <div className="lb-info">
          HP базы {def.baseHp} · старт {def.startCash} Cash
          {diff === 'endless' && best > 0 ? ` · рекорд: волна ${best}` : ''}
        </div>

        <div className="lb-deck">
          {loadout.length === 0 ? (
            <span className="lb-warn">Колода пуста</span>
          ) : (
            loadout.map((id) => (
              <span key={id} className={`lb-deck-u r-${UNITS[id].rarity}`} title={UNITS[id].name}>
                {UNIT_ICON[id]}
              </span>
            ))
          )}
        </div>

        {!unlocked && <p className="lb-note warn">Карта закрыта: пройди «{unlockName}» на любой сложности, кроме Endless.</p>}
        {msg && <p className="lb-note warn">{msg}</p>}
        {extra}
      </div>

      <div className="lb-bottom">
        <button className="lb-play" disabled={!unlocked || !canPlay} onClick={play}>
          {canPlay ? '▶ ИГРАТЬ' : 'Загрузка…'}
        </button>
        <div className="lb-nav">
          <button className="lb-nav-btn" onClick={() => open('summon')}>
            <span>✨</span>Summon
          </button>
          <button className="lb-nav-btn" onClick={() => open('inventory')}>
            <span>🎒</span>Инвентарь
          </button>
          <button className="lb-nav-btn" onClick={() => open('rewards')}>
            <span>🎁</span>Награды
            {dailyReady && <i className="lb-dot" />}
          </button>
          <button className="lb-nav-btn" onClick={() => open('settings')}>
            <span>⚙️</span>Настройки
          </button>
        </div>
      </div>

      {modal === 'summon' && <SummonModal onClose={() => setModal(null)} />}
      {modal === 'inventory' && <InventoryModal onClose={() => setModal(null)} onOpenSummon={() => setModal('summon')} />}
      {modal === 'rewards' && <RewardsModal onClose={() => setModal(null)} />}
      {modal === 'settings' && <SettingsModal onClose={() => setModal(null)} onGraphicsChange={onGraphicsChange} />}
    </div>
  );
}
