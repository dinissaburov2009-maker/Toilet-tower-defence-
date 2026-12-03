import { useMemo, useState, type ReactNode } from 'react';
import { ENEMIES, ENEMY_IDS } from '../core/data/enemies';
import { UNITS, UNIT_IDS } from '../core/data/units';
import type { EnemyDef, EnemyId, UnitId } from '../core/types';
import { useMetaStore } from '../store/metaStore';
import { Modal, RARITY_RANK, dec, fmtNum, uiClick } from './common';
import { EnemyIcon, UnitIcon } from './Portrait';
import { TipShell, UnitTip } from './UnitTip';
import './units.css';

/**
 * Index!: каталог всех юнитов (круглые портреты с $placeCost) и врагов. Открытые — яркие, не выбитые — затемнённые.
 * Тап по юниту — белый тултип со статами Lvl 1 -> Lvl 5. Снизу за рамкой — поле Search.
 * Враги открываются первым убийством (seenEnemies), до этого «???».
 */

type Tab = 'units' | 'enemies';

interface Props {
  onClose: () => void;
}

function enemyAbilities(e: EnemyDef): string[] {
  const out: string[] = [];
  if (e.dashEvery > 0) out.push(`Dash x${dec(e.dashMul)} for ${dec(e.dashDur)}s every ${dec(e.dashEvery)}s`);
  if (e.healEvery > 0) out.push(`Heals allies ${Math.round(e.healPct * 100)}% every ${dec(e.healEvery)}s`);
  if (e.stunEvery > 0) out.push(`Stuns towers ${dec(e.stunDur)}s every ${dec(e.stunEvery)}s`);
  if (e.armor > 0) out.push(`Armor ${Math.round(e.armor * 100)}%`);
  if (e.boss) out.push('Boss: a leak is an instant defeat');
  return out;
}

type Tip = { kind: 'unit'; id: UnitId; rect: DOMRect } | { kind: 'enemy'; id: EnemyId; rect: DOMRect };

export function IndexModal({ onClose }: Props) {
  const owned = useMetaStore((s) => s.owned);
  const seen = useMetaStore((s) => s.seenEnemies);
  const [tab, setTab] = useState<Tab>('units');
  const [query, setQuery] = useState('');
  const [tip, setTip] = useState<Tip | null>(null);

  const units = useMemo(() => {
    const q = query.trim().toLowerCase();
    return UNIT_IDS.filter((id) => !q || UNITS[id].name.toLowerCase().includes(q)).sort(
      (a, b) => RARITY_RANK[UNITS[b].rarity] - RARITY_RANK[UNITS[a].rarity] || UNITS[a].name.localeCompare(UNITS[b].name),
    );
  }, [query]);

  const enemies = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ENEMY_IDS.filter((id) => !q || (seen.includes(id) && ENEMIES[id].name.toLowerCase().includes(q)));
  }, [query, seen]);

  const tabs = (
    <>
      <button type="button" className={`yu-tab ${tab === 'units' ? 'on' : ''}`} onClick={() => { uiClick(); setTab('units'); setTip(null); }}>
        <span className="yu-tab-lbl">Units</span>
        <span className="yu-tab-box">
          <span className="yu-tab-txt">{UNIT_IDS.length}</span>
        </span>
      </button>
      <button type="button" className={`yu-tab red ${tab === 'enemies' ? 'on' : ''}`} onClick={() => { uiClick(); setTab('enemies'); setTip(null); }}>
        <span className="yu-tab-lbl">Enemies</span>
        <span className="yu-tab-box">
          <span className="yu-tab-txt">{ENEMY_IDS.length}</span>
        </span>
      </button>
    </>
  );

  const footer = (
    <div className="yu-searchbox">
      <input className="yu-search" type="search" inputMode="search" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search" />
    </div>
  );

  const enemyTip = (): ReactNode => {
    if (!tip || tip.kind !== 'enemy') return null;
    const e = ENEMIES[tip.id];
    if (!seen.includes(tip.id)) {
      return (
        <TipShell anchor={tip.rect} onClose={() => setTip(null)} accent="#7a8aa8">
          <div className="ut-name">???</div>
          <div className="ut-type">Defeat this enemy in battle to unlock it.</div>
        </TipShell>
      );
    }
    return (
      <TipShell anchor={tip.rect} onClose={() => setTip(null)} accent="#ff5a5a">
        <div className="ut-name">{e.name}</div>
        <div className="ut-type">{e.boss ? 'Boss' : 'Skibidi'}</div>
        <div className="ut-rows">
          <div className="ut-row">
            HP: <b>{fmtNum(e.hp)}</b>
          </div>
          <div className="ut-row">
            Speed: <b>{dec(e.speed)}</b>
          </div>
          <div className="ut-row">
            Reward: <b>${fmtNum(e.reward)}</b>
          </div>
          <div className="ut-row">
            Base damage: <b>{e.leak >= 9999 ? 'Defeat' : e.leak}</b>
          </div>
          {enemyAbilities(e).map((a) => (
            <div key={a} className="ut-row">
              {a}
            </div>
          ))}
        </div>
      </TipShell>
    );
  };

  return (
    <Modal title="Index!" onClose={onClose} wide sub={tab === 'units' ? `${UNIT_IDS.length} Units` : `${ENEMY_IDS.length} Enemies`} left={tabs} footer={footer} footerClass="yu-foot" cardClass="yu-card-win">
      <div className="yu-grid">
        {tab === 'units'
          ? units.map((id) => {
              const has = owned.includes(id);
              return (
                <button key={id} type="button" className={`yu-cell ${has ? '' : 'dimmed'}`} aria-label={UNITS[id].name} onClick={(e) => { uiClick(); setTip({ kind: 'unit', id, rect: e.currentTarget.getBoundingClientRect() }); }}>
                  <UnitIcon id={id} size={62} locked={!has} />
                  <span className="yu-cost">${fmtNum(UNITS[id].placeCost)}</span>
                </button>
              );
            })
          : enemies.map((id) => {
              const known = seen.includes(id);
              return (
                <button key={id} type="button" className="yu-cell" aria-label={known ? ENEMIES[id].name : 'Unknown enemy'} onClick={(e) => { uiClick(); setTip({ kind: 'enemy', id, rect: e.currentTarget.getBoundingClientRect() }); }}>
                  <EnemyIcon id={id} size={62} locked={!known} />
                  <span className="yu-cost enemy">{known ? ENEMIES[id].name : '???'}</span>
                </button>
              );
            })}
        {(tab === 'units' ? units.length : enemies.length) === 0 && <div className="yu-empty-msg">Nothing found.</div>}
      </div>
      {tip && tip.kind === 'unit' && <UnitTip id={tip.id} anchor={tip.rect} onClose={() => setTip(null)} />}
      {enemyTip()}
    </Modal>
  );
}
