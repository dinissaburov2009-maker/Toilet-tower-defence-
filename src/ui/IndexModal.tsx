import { useState, type ReactNode } from 'react';
import { ENEMIES, ENEMY_IDS } from '../core/data/enemies';
import { MAX_LEVEL, UNITS, UNIT_IDS } from '../core/data/units';
import type { EnemyDef, EnemyId, UnitId } from '../core/types';
import { useMetaStore } from '../store/metaStore';
import { ATTACK_NAMES, Modal, RARITY_NAMES, dec, fmtNum, uiClick, unitStatLines } from './common';
import { EnemyIcon, UnitIcon } from './Portrait';
import './units.css';

/**
 * Index!: каталог всех юнитов и всех врагов с 3D-портретами.
 *  - юниты: неоткрытые — тёмный силуэт, но цена и статы видны (чтобы хотелось выбить);
 *  - враги: открываются первым убийством, до этого — силуэт и «???».
 */

type Tab = 'units' | 'enemies';

interface Props {
  onClose: () => void;
}

/** Описание способностей врага из его параметров. */
function enemyAbilities(e: EnemyDef): string[] {
  const out: string[] = [];
  if (e.dashEvery > 0) out.push(`Рывок x${dec(e.dashMul)} на ${dec(e.dashDur)} с каждые ${dec(e.dashEvery)} с`);
  if (e.healEvery > 0) out.push(`Лечит союзников на ${Math.round(e.healPct * 100)}% каждые ${dec(e.healEvery)} с (радиус ${dec(e.healRadius)})`);
  if (e.stunEvery > 0) out.push(`Оглушает башни на ${dec(e.stunDur)} с каждые ${dec(e.stunEvery)} с (радиус ${dec(e.stunRadius)})`);
  if (e.armor > 0) out.push(`Броня ${Math.round(e.armor * 100)}%`);
  if (e.boss) out.push('Босс: прорыв = мгновенное поражение');
  return out;
}

export function IndexModal({ onClose }: Props) {
  const owned = useMetaStore((s) => s.owned);
  const seen = useMetaStore((s) => s.seenEnemies);

  const [tab, setTab] = useState<Tab>('units');
  const [selUnit, setSelUnit] = useState<UnitId>(UNIT_IDS[0]);
  const [selEnemy, setSelEnemy] = useState<EnemyId>(ENEMY_IDS[0]);

  const unitsOpen = UNIT_IDS.filter((id) => owned.includes(id)).length;
  const enemiesOpen = ENEMY_IDS.filter((id) => seen.includes(id)).length;

  const renderUnit = (): ReactNode => {
    const u = UNITS[selUnit];
    const has = owned.includes(selUnit);
    const lvl1 = unitStatLines(selUnit, 1);
    const lvlMax = unitStatLines(selUnit, MAX_LEVEL);
    const maxBy = new Map(lvlMax.map((l) => [l.label, l.value]));
    return (
      <div className={`yu-card r-${u.rarity}`}>
        <div className="yu-card-head">
          <UnitIcon id={selUnit} size={64} locked={!has} />
          <div>
            <div className="cx-title">{u.name}</div>
            <div className="yu-rar">
              {RARITY_NAMES[u.rarity]} · {ATTACK_NAMES[u.attack]}
            </div>
            <div className="yu-rar">{u.role}</div>
            <div className="yu-rar">{has ? 'Открыт ✓' : 'Не открыт — выбей в Summon'}</div>
          </div>
        </div>
        <div className="yu-rows">
          <div className="yu-row">
            <span>Цена установки</span>
            <b>${fmtNum(u.placeCost)}</b>
          </div>
          {lvl1.map((l) => (
            <div key={l.label} className="yu-row">
              <span>{l.label}</span>
              <b>
                {l.value} <i>-&gt; {maxBy.get(l.label) ?? '—'}</i>
              </b>
            </div>
          ))}
          {u.limit > 0 && (
            <div className="yu-row">
              <span>Лимит на карту</span>
              <b>{u.limit}</b>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderEnemy = (): ReactNode => {
    const e = ENEMIES[selEnemy];
    const known = seen.includes(selEnemy);
    if (!known) {
      return (
        <div className="yu-card">
          <div className="yu-card-head">
            <EnemyIcon id={selEnemy} size={64} locked />
            <div>
              <div className="cx-title">???</div>
              <div className="yu-rar">Убей такого врага в бою, чтобы открыть запись.</div>
            </div>
          </div>
        </div>
      );
    }
    const abilities = enemyAbilities(e);
    return (
      <div className="yu-card">
        <div className="yu-card-head">
          <EnemyIcon id={selEnemy} size={64} />
          <div>
            <div className="cx-title">{e.name}</div>
            <div className="yu-rar">{e.boss ? 'Босс' : 'Skibidi'}</div>
          </div>
        </div>
        <div className="yu-rows">
          <div className="yu-row">
            <span>HP (базовое)</span>
            <b>{fmtNum(e.hp)}</b>
          </div>
          <div className="yu-row">
            <span>Скорость</span>
            <b>{dec(e.speed)}</b>
          </div>
          <div className="yu-row">
            <span>Награда Cash</span>
            <b>${fmtNum(e.reward)}</b>
          </div>
          <div className="yu-row">
            <span>Урон базе при прорыве</span>
            <b>{e.leak >= 9999 ? 'Поражение' : e.leak}</b>
          </div>
          {abilities.map((a) => (
            <div key={a} className="yu-row">
              <span>{a}</span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <Modal title="Index!" onClose={onClose} wide>
      <div className="yu">
        <div className="yu-tabs">
          <button type="button" className={`cx-btn blue ${tab === 'units' ? 'yu-on' : ''}`} onClick={() => { uiClick(); setTab('units'); }}>
            Units
          </button>
          <button type="button" className={`cx-btn red ${tab === 'enemies' ? 'yu-on' : ''}`} onClick={() => { uiClick(); setTab('enemies'); }}>
            Enemies
          </button>
        </div>

        <div className="yu-main">
          <div className="yu-hint">
            {tab === 'units' ? `Открыто юнитов: ${unitsOpen}/${UNIT_IDS.length}` : `Открыто врагов: ${enemiesOpen}/${ENEMY_IDS.length}`}
          </div>
          <div className="yu-grid">
            {tab === 'units'
              ? UNIT_IDS.map((id) => (
                  <button key={id} type="button" className={`yu-cell ${selUnit === id ? 'sel' : ''}`} aria-label={UNITS[id].name} onClick={() => { uiClick(); setSelUnit(id); }}>
                    <UnitIcon id={id} size={58} locked={!owned.includes(id)} />
                    <span className="yu-nm">{UNITS[id].name}</span>
                  </button>
                ))
              : ENEMY_IDS.map((id) => {
                  const known = seen.includes(id);
                  return (
                    <button key={id} type="button" className={`yu-cell ${selEnemy === id ? 'sel' : ''}`} aria-label={known ? ENEMIES[id].name : 'Неизвестный враг'} onClick={() => { uiClick(); setSelEnemy(id); }}>
                      <EnemyIcon id={id} size={58} locked={!known} />
                      <span className="yu-nm">{known ? ENEMIES[id].name : '???'}</span>
                    </button>
                  );
                })}
          </div>
          {tab === 'units' ? renderUnit() : renderEnemy()}
        </div>
      </div>
    </Modal>
  );
}
