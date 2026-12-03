import { useEffect, useRef, useState } from 'react';
import { sound } from '../audio/SoundEngine';
import { useMatchStore } from '../store/matchStore';
import { useMetaStore } from '../store/metaStore';
import { fmtNum, Modal, uiClick } from './common';

/**
 * Админ-панель для тестов на телефоне (Этап 2.3).
 * Секция «Лобби» работает через metaStore, секция «Бой» — через matchStore (активна, пока идёт матч).
 * Видимость плавающей кнопки Admin задаёт App: переключатель в Настройках, ?admin=1 или ?debug=1 в URL.
 */

type Tab = 'lobby' | 'battle';
type Color = 'blue' | 'green' | 'red' | 'yellow' | 'purple' | 'orange' | 'gray';

interface ActionResult {
  ok: boolean;
  text: string;
}

interface Action {
  label: string;
  sub?: string;
  color: Color;
  run: () => ActionResult;
}

const GIVEN: ActionResult = { ok: true, text: 'Выдано!' };

/** Крупные числа для шапки: 1.5B / 20.0M / 12k. */
function fmtBig(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  return fmtNum(n);
}

const meta = () => useMetaStore.getState();
const match = () => useMatchStore.getState();

const COIN_ACTIONS: Action[] = [
  { label: '+1,000 Coins', color: 'yellow', run: () => (meta().adminAddCoins(1000), GIVEN) },
  { label: '+50,000 Coins', color: 'yellow', run: () => (meta().adminAddCoins(50000), GIVEN) },
  { label: '+500 Gems', color: 'blue', run: () => (meta().adminAddGems(500), GIVEN) },
  { label: '+10,000 Gems', color: 'blue', run: () => (meta().adminAddGems(10000), GIVEN) },
];

const DAMAGE_ACTIONS: Action[] = [
  { label: '+10M Damage', color: 'purple', run: () => (meta().adminAddDamage(10e6), GIVEN) },
  { label: '+100M Damage', color: 'purple', run: () => (meta().adminAddDamage(100e6), GIVEN) },
  { label: '+1B Damage', color: 'orange', run: () => (meta().adminAddDamage(1e9), GIVEN) },
  { label: '+5B Damage', color: 'orange', run: () => (meta().adminAddDamage(5e9), GIVEN) },
];

const UNIT_ACTIONS: Action[] = [
  {
    label: 'Выдать всех юнитов',
    sub: 'по 1 копии каждого',
    color: 'green',
    run: () => {
      const n = meta().adminGrantAllUnits();
      return { ok: true, text: `Выдано юнитов: ${n}` };
    },
  },
  {
    label: 'Выдать 10 случайных',
    color: 'green',
    run: () => {
      const n = meta().adminGrantRandomUnits(10);
      return { ok: true, text: `Выдано юнитов: ${n}` };
    },
  },
];

const BOOST_ACTIONS: Action[] = [
  { label: '+5x 2x Coins & 2x Luck', sub: 'в запас, Activate в Your Units', color: 'orange', run: () => (meta().adminGrantBoosters(5), GIVEN) },
  { label: 'Сбросить Daily таймер', sub: 'награда снова доступна', color: 'gray', run: () => (meta().adminResetDaily(), { ok: true, text: 'Daily доступен!' }) },
];

const CASH_ACTIONS: Action[] = [
  {
    label: '+1,000 Cash',
    color: 'green',
    run: () => (match().adminAddCash(1000) ? GIVEN : { ok: false, text: 'Матч не идёт' }),
  },
  {
    label: '+50,000 Cash',
    color: 'green',
    run: () => (match().adminAddCash(50000) ? GIVEN : { ok: false, text: 'Матч не идёт' }),
  },
];

const WAVE_NOT_READY = 'Волна ещё выходит на карту или это последняя — подожди';

export function AdminModal({ onClose }: { onClose: () => void }) {
  const inMatch = useMatchStore((s) => s.sim !== null);
  const playing = useMatchStore((s) => s.sim !== null && s.status === 'playing');
  const wave = useMatchStore((s) => s.wave);
  const totalWaves = useMatchStore((s) => s.totalWaves);
  const cash = useMatchStore((s) => s.cash);
  const baseHp = useMatchStore((s) => s.baseHp);
  const baseMaxHp = useMatchStore((s) => s.baseMaxHp);
  const coins = useMetaStore((s) => s.coins);
  const gems = useMetaStore((s) => s.gems);
  const damage = useMetaStore((s) => s.stats.totalDamage);
  const unitCount = useMetaStore((s) => s.instances.length);

  const [tab, setTab] = useState<Tab>(inMatch ? 'battle' : 'lobby');
  const [status, setStatus] = useState<ActionResult | null>(null);
  const timer = useRef(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const flash = (r: ActionResult, snd: 'coin' | 'upgrade'): void => {
    sound.unlock();
    sound.play(r.ok ? snd : 'ui');
    setStatus(r);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setStatus(null), 2200);
  };

  const exec = (a: Action, snd: 'coin' | 'upgrade' = 'coin'): void => {
    flash(a.run(), snd);
  };

  const heal: Action = {
    label: 'Восстановить Base HP',
    sub: `${fmtNum(baseHp)} / ${fmtNum(baseMaxHp)}`,
    color: 'red',
    run: () => (match().adminHealBase() ? { ok: true, text: 'HP базы восстановлено!' } : { ok: false, text: 'Матч не идёт' }),
  };

  const skip = (n: number): Action => ({
    label: n === 1 ? '+1 волна (Skip)' : `+${n} волн`,
    sub: totalWaves > 0 ? `сейчас ${wave} / ${totalWaves}` : `сейчас ${wave}`,
    color: 'blue',
    run: () => {
      const w = match().adminSkipWaves(n);
      return w > 0 ? { ok: true, text: `Запущена волна ${w}` } : { ok: false, text: WAVE_NOT_READY };
    },
  });

  const win: Action = {
    label: 'Мгновенная победа (Win)',
    sub: 'откроет экран итогов',
    color: 'purple',
    run: () => {
      if (!match().adminWin()) return { ok: false, text: 'Матч не идёт' };
      onClose();
      return { ok: true, text: 'Победа!' };
    },
  };

  const renderActions = (list: Action[], snd: 'coin' | 'upgrade' = 'coin', disabled = false) => (
    <div className="adm-grid">
      {list.map((a) => (
        <button key={a.label} className={`cx-btn ${a.color} adm-btn`} disabled={disabled} onClick={() => exec(a, snd)}>
          <span className="adm-btn-in">
            <b>{a.label}</b>
            {a.sub && <small>{a.sub}</small>}
          </span>
        </button>
      ))}
    </div>
  );

  return (
    <Modal title="Админ-панель" onClose={onClose} wide>
      <div className="adm-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === 'lobby'}
          className={`cx-btn ${tab === 'lobby' ? 'blue' : 'gray'}`}
          onClick={() => {
            uiClick();
            setTab('lobby');
          }}
        >
          Лобби
        </button>
        <button
          role="tab"
          aria-selected={tab === 'battle'}
          className={`cx-btn ${tab === 'battle' ? 'blue' : 'gray'}`}
          onClick={() => {
            uiClick();
            setTab('battle');
          }}
        >
          Бой{inMatch ? '' : ' (нет матча)'}
        </button>
      </div>

      <div className={`adm-status ${status ? (status.ok ? 'ok' : 'bad') : ''}`} role="status">
        {status ? status.text : '\u00a0'}
      </div>

      {tab === 'lobby' ? (
        <>
          <div className="adm-now">
            Coins {fmtBig(coins)} · Gems {fmtBig(gems)} · Damage {fmtBig(damage)} · Юнитов {unitCount}
          </div>
          <div className="adm-sec">Валюта</div>
          {renderActions(COIN_ACTIONS)}
          <div className="adm-sec">Ранги (Total Damage)</div>
          {renderActions(DAMAGE_ACTIONS, 'upgrade')}
          <div className="adm-sec">Юниты</div>
          {renderActions(UNIT_ACTIONS, 'upgrade')}
          <div className="adm-sec">Бустеры и Daily</div>
          {renderActions(BOOST_ACTIONS)}
        </>
      ) : inMatch ? (
        <>
          <div className="adm-now">
            Cash {fmtBig(cash)} · Base HP {fmtNum(baseHp)}/{fmtNum(baseMaxHp)} · Волна {wave}
            {totalWaves > 0 ? `/${totalWaves}` : ''}
            {playing ? '' : ' · матч завершён'}
          </div>
          <div className="adm-sec">Cash</div>
          {renderActions(CASH_ACTIONS, 'coin', !playing)}
          <div className="adm-sec">База</div>
          {renderActions([heal], 'upgrade', !playing)}
          <div className="adm-sec">Волны</div>
          {renderActions([skip(1), skip(5)], 'upgrade', !playing)}
          <div className="adm-sec">Итог</div>
          {renderActions([win], 'upgrade', !playing)}
        </>
      ) : (
        <p className="lb-note warn">Матч не идёт. Зайди в кабинку карты и нажми Start — тогда боевые действия станут доступны.</p>
      )}
    </Modal>
  );
}
