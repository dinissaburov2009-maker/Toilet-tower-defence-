import * as THREE from 'three/webgpu';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';
import type { ColliderBox } from './PlayerController';
import { UNITS, getSummonStock } from '../core/data/units';
import { MAPS } from '../core/data/maps';
import type { SummonStock } from '../core/data/units';
import type { MapId, Rarity } from '../core/types';

/**
 * LobbyMapBuilder — живая 3D-площадь лобби (Этап 2, перестройка 1:1 по скриншотам).
 *
 * Игровая область 108 × 100 (X ∈ [-54, 54], Z ∈ [-50, 50]):
 *  - две параллельные асфальтовые улицы шириной 7 вдоль оси X: южная (Z = -22.5) и северная (Z = +22.5);
 *  - восток (X = +50): поперечная эстакада с двумя тёмными туннелями (по одному на улицу),
 *    бетонные отбойники перед въездом, между туннелями — кирпичное здание с деревянной верандой;
 *  - запад (X = -50): широкие бетонные пандусы, в которые упираются обе улицы;
 *  - между улицами и площадью (Z = ±15.5) — бордюры с рядами жёлтых столбиков (InstancedMesh + коллайдеры);
 *  - центральная площадь X ∈ [-28, 38], Z ∈ [-15.5, 15.5]: серая брусчатка, терраса со ступенями (шаг 0.25),
 *    монумент (X = 4, Z = 0) с золотой статуей Камерамена на золотом унитазе, четыре угловые клумбы с
 *    ёлками (InstancedMesh), стеллажами и ящиками;
 *  - по периметру — 3–4-этажные кирпичные здания с голубыми арочными окнами, белыми карнизами,
 *    тёмно-красными черепичными крышами и слуховыми окнами;
 *  - вдоль внешних тротуаров (Z = ±30) — 6 блоков по 4 кабинки карт (24 шт.): подиум со светящейся рамкой
 *    (зелёная / красная при отсчёте), табличка «название + N/5», фасад и наклонный билборд на изогнутой балке.
 *
 * Вся статика сливается через GeoBatch (по одному Mesh на материал). Все объекты дают ColliderBox.
 * Часть 2.5 (полировка): тёмный Toilet Lab, сцена Summon с сабвуферами/камерами, таблички порталов над кольцами,
 * чистая площадь, превью-билборды закрытых карт.
 * Контракт триггеров: `zones` — круги в плоскости XZ; App проверяет вход/выход игрока.
 */

export type ZoneKind = 'summon' | 'match' | 'afk' | 'trading' | 'soon';

export interface LobbyZone {
  id: string;
  kind: ZoneKind;
  title: string;
  /** Центр круга и высота пола в нём. */
  x: number;
  y: number;
  z: number;
  /** Радиус срабатывания. */
  r: number;
  /** Для kind='match': карта кабинки (нет — игрок выбирает карту сам, Endless). */
  mapId?: MapId;
  /** Для kind='match': кабинка Endless (сложность фиксирована). */
  endless?: boolean;
  /** Для kind='afk': куда телепортировать при выходе из режима. */
  exit?: { x: number; z: number; heading: number };
  /** Для kind='soon': название закрытой карты («Скоро»). */
  soonTitle?: string;
  /** Зона — кабинка карты (подиум с рамкой и счётчиком игроков). */
  pod?: boolean;
}

export interface BuiltLobby {
  root: THREE.Group;
  heightAt: (x: number, z: number) => number;
  colliders: ColliderBox[];
  /** Точка появления игрока (x, z) и курс (рад., 0 = смотрит в +Z). */
  spawn: { x: number; z: number; heading: number };
  /** Половина стороны квадратной границы мира: |x|, |z| <= bound. */
  bound: number;
  /** Круги-триггеры (Summon, кабинки карт, AFK, Trading). */
  zones: LobbyZone[];
  /** Подсветить кольцо активной зоны (null — снять). */
  setActiveZone(id: string | null): void;
  /**
   * Состояние кабинки карты: рамка (зелёная/красная), отсчёт и число игроков.
   * zoneId = null — сбросить все кабинки в исходное состояние.
   */
  setPodState(zoneId: string | null, countdown?: number, players?: number): void;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

// ───────────────────────── геометрия мира ─────────────────────────

const AREA_X = 108;
const AREA_Z = 100;
const HALF_X = AREA_X / 2;
const HALF_Z = AREA_Z / 2;
/** Квадратная граница игрока (меньшая половина стороны минус запас). */
const BOUND = 49.4;

const STREET_W = 7; // как в оригинале: дорога ≈ 3 роста персонажа
const STREET_OUT = 26;
const STREET_Z = STREET_OUT - STREET_W / 2; // 22.5
const STREET_IN = STREET_OUT - STREET_W; // 19

const PLAZA_X0 = -28;
const PLAZA_X1 = 38;
const PLAZA_Z = 15.5;
const MON_X = 4;

const RAMP_X0 = -41;
const RAMP_L = 9;
const RAMP_H = 2.2;

const WALL_X0 = 50;
const WALL_X1 = 54;
const WALL_H = 6.5;
const TUN_HW = 3.6;
const TUN_H = 5.2;

/** Сцена Summon: центр дуги, радиус и высота подиума; круг входа на сцене. */
const STAGE_CX = -32;
const STAGE_R = 6;
const STAGE_H = 1.2;
const SUMMON_X = -35;
const TEAL = 0x19e6d8;

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);

// ───────────────────────── текстуры ─────────────────────────

/**
 * Размер повтора текстуры брусчатки в мире: 16 клеток по 1/3 ед. Кирпич 2×1 клетки = 0.67 × 0.33 ед.
 * (этап 3: плитка в 1.5 раза мельче прежней, как в оригинале ≈ 0.3 роста по длинной стороне).
 * Плотность k = 3/16 плитки-периода на единицу длины.
 */
const PAVE_K = 3 / 16;

/**
 * Брусчатка «ёлочкой»: кирпичики 2×1, серо-фиолетовый тон, мягкие швы (seamLight — яркость шва, %),
 * разброс яркости плиток ±8%. Текстура бесшовная (копии кирпичей со сдвигом на 16 клеток).
 */
function pavingTexture(hue: number, sat: number, light: number, repX: number, repY: number, seamLight = light - 13): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext('2d');
  if (g) {
    const U = 16;
    g.fillStyle = `hsl(${hue + 4}, ${Math.max(6, sat - 3)}%, ${seamLight}%)`;
    g.fillRect(0, 0, 256, 256);
    const brick = (i: number, j: number, w: number, h: number, seed: number): void => {
      const l = light * (0.92 + hash(seed) * 0.16);
      const hh = hue + (hash(seed + 3) - 0.5) * 8;
      for (const ox of [0, -16]) {
        for (const oy of [0, -16]) {
          const x = (i + ox) * U + 1;
          const y = (j + oy) * U + 1;
          g.fillStyle = `hsl(${hh}, ${sat}%, ${l}%)`;
          g.fillRect(x, y, w * U - 2, h * U - 2);
          g.fillStyle = 'rgba(255,255,255,0.05)';
          g.fillRect(x, y, w * U - 2, 2);
          g.fillStyle = 'rgba(0,0,0,0.05)';
          g.fillRect(x, y + h * U - 4, w * U - 2, 2);
        }
      }
    };
    for (let j = 0; j < 16; j++) {
      for (let i = 0; i < 16; i++) {
        const s = (i + j) % 4;
        if (s === 0) brick(i, j, 2, 1, i * 31 + j * 7 + 1);
        else if (s === 2) brick(i, j, 1, 2, i * 17 + j * 5 + 2);
      }
    }
    for (let i = 0; i < 120; i++) {
      g.fillStyle = `rgba(255,255,255,${0.02 + hash(i + 5) * 0.03})`;
      g.fillRect(hash(i * 3 + 1) * 254, hash(i * 7 + 2) * 254, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(repX, repY);
  tex.anisotropy = 4;
  return tex;
}

/**
 * Асфальт улицы (этап 3, по кадрам оригинала 0:14 и 0:30): сине-серый, мягкий шум; по краям дороги две широкие
 * светлые полосы без белого, по центру короткий светлый пунктир (вдоль U).
 */
function asphaltTexture(repX: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = 'hsl(231, 16%, 36%)';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 380; i++) {
      const l = 32 + hash(i + 5) * 10;
      g.fillStyle = `hsla(231, 14%, ${l}%, 0.3)`;
      g.fillRect(hash(i + 1) * 256, hash(i + 77) * 256, 2 + hash(i + 9) * 3, 2);
    }
    g.fillStyle = 'hsl(232, 18%, 56%)';
    g.fillRect(0, 8, 256, 7);
    g.fillRect(0, 20, 256, 5);
    g.fillRect(0, 241, 256, 7);
    g.fillRect(0, 231, 256, 5);
    g.fillStyle = 'hsl(232, 18%, 58%)';
    g.fillRect(0, 124, 64, 7);
    g.fillRect(128, 124, 64, 7);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(repX, 1);
  tex.anisotropy = 8;
  return tex;
}

function grassTexture(base: string, rep: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = base;
    g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(${30 + hash(i) * 40}, ${120 + hash(i + 9) * 80}, 50, 0.35)`;
      g.fillRect(hash(i + 3) * 128, hash(i + 21) * 128, 2, 4);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(rep, rep);
  return tex;
}

function canvasTex(
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void,
  scale = 1,
): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * scale);
  cv.height = Math.round(h * scale);
  const g = cv.getContext('2d');
  if (g) {
    g.scale(scale, scale);
    draw(g, w, h);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

/** Жирный текст с тёмной обводкой (комикс-стиль). */
function outlined(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string, align: CanvasTextAlign = 'center'): void {
  g.font = `900 ${size}px system-ui, "Arial Black", Arial, sans-serif`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(5, size * 0.24);
  g.strokeStyle = '#0b0620';
  g.strokeText(text, x, y);
  g.fillStyle = fill;
  g.fillText(text, x, y);
}

const BOARD_FONT = (size: number): string => `900 ${size}px system-ui, "Arial Black", Arial, sans-serif`;

/** Подбирает кегль так, чтобы текст (с обводкой) влез в maxW. */
function fitSize(g: CanvasRenderingContext2D, text: string, size: number, maxW: number, minSize: number): number {
  let sz = size;
  for (;;) {
    g.font = BOARD_FONT(sz);
    if (g.measureText(text).width + Math.max(5, sz * 0.24) <= maxW || sz <= minSize) return sz;
    sz -= 2;
  }
}

/** Текст по центру, гарантированно в границах maxW: ужимается, а длинный — переносится на 2 строки. */
function fitOutlined(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, fill: string, minSize = 32): void {
  const one = fitSize(g, text, size, maxW, minSize);
  g.font = BOARD_FONT(one);
  if (!text.includes(' ') || g.measureText(text).width + Math.max(5, one * 0.24) <= maxW) {
    outlined(g, text, x, y, one, fill);
    return;
  }
  const words = text.split(' ');
  let best = 1;
  let diff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ').length;
    const d = Math.abs(a - (text.length - a - 1));
    if (d < diff) {
      diff = d;
      best = i;
    }
  }
  const l1 = words.slice(0, best).join(' ');
  const l2 = words.slice(best).join(' ');
  const s2 = Math.min(fitSize(g, l1, size, maxW, 18), fitSize(g, l2, size, maxW, 18));
  outlined(g, l1, x, y - s2 * 0.52, s2, fill);
  outlined(g, l2, x, y + s2 * 0.52, s2, fill);
}

const RARITY_ROWS: Array<{ id: Rarity; name: string; color: string }> = [
  { id: 'basic', name: 'BASIC', color: '#b8c0cc' },
  { id: 'uncommon', name: 'UNCOMMON', color: '#4fd36a' },
  { id: 'rare', name: 'RARE', color: '#4aa3ff' },
  { id: 'epic', name: 'EPIC', color: '#b35cff' },
  { id: 'legendary', name: 'LEGENDARY', color: '#ffd23d' },
  { id: 'mythic', name: 'MYTHIC', color: '#ff5050' },
  { id: 'godly', name: 'GODLY', color: '#ffd24a' },
  { id: 'exclusive', name: 'EXCLUSIVE', color: '#ff3df0' },
];

function rarityColor(r: Rarity): string {
  for (let i = 0; i < RARITY_ROWS.length; i++) {
    if (RARITY_ROWS[i].id === r) return RARITY_ROWS[i].color;
  }
  return '#ffffff';
}

/** Табличка над порталом: название и (необязательно) мелкая строка под ним. Пропорции 4:1. */
function signTexture(label: string, color: string, sub?: string): THREE.CanvasTexture {
  return canvasTex(512, 128, (g, w, h) => {
    roundRect(g, 4, 4, w - 8, h - 8, 28);
    g.fillStyle = '#10082e';
    g.fill();
    g.lineWidth = 8;
    g.strokeStyle = color;
    g.stroke();
    if (sub) {
      fitOutlined(g, label, w / 2, h * 0.38, w - 56, 54, color, 30);
      fitOutlined(g, sub, w / 2, h * 0.78, w - 56, 26, '#ffffff', 14);
    } else {
      fitOutlined(g, label, w / 2, h / 2 + 4, w - 56, 58, color, 30);
    }
  }, 2);
}

/** «MM:SS» для таймера на табло. */
function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Силуэт юнита для плашки табло: корпус, голова-камера и объектив. */
function drawUnitSilhouette(g: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  g.fillStyle = 'rgba(8, 4, 32, 0.62)';
  roundRect(g, cx - size * 0.27, cy - size * 0.02, size * 0.54, size * 0.46, size * 0.1);
  g.fill();
  roundRect(g, cx - size * 0.23, cy - size * 0.44, size * 0.46, size * 0.38, size * 0.08);
  g.fill();
  g.fillStyle = 'rgba(255, 255, 255, 0.92)';
  g.beginPath();
  g.arc(cx, cy - size * 0.25, size * 0.1, 0, Math.PI * 2);
  g.fill();
}

/** Табло Summon: две колонки крупных цветных карточек (слева 4, справа 3) со значком, названием, шансом и таймером смены. Рисует в готовый canvas. */
function drawSummonBoard(g: CanvasRenderingContext2D, w: number, h: number, stock: SummonStock): void {
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0e1226');
  bg.addColorStop(1, '#171d3a');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  const pad = 26;
  const gap = 16;
  const footH = 84;
  const areaH = h - pad * 2 - footH;
  const colW = (w - pad * 2 - gap) / 2;
  const n = stock.basic.length;
  const leftN = Math.ceil(n / 2);
  for (let i = 0; i < n; i++) {
    const left = i < leftN;
    const rows = left ? leftN : n - leftN;
    const row = left ? i : i - leftN;
    const ph = (areaH - gap * (rows - 1)) / rows;
    const px = pad + (left ? 0 : colW + gap);
    const py = pad + row * (ph + gap);
    const slot = stock.basic[i];
    // карточка: цветная заливка, чёрная жирная обводка и тонкая белая внутри (как в комиксе)
    roundRect(g, px, py, colW, ph, 20);
    g.fillStyle = rarityColor(slot.rarity);
    g.fill();
    g.lineWidth = 10;
    g.strokeStyle = '#05020f';
    g.stroke();
    roundRect(g, px + 7, py + 7, colW - 14, ph - 14, 15);
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    g.stroke();
    // значок-силуэт слева
    const iconD = Math.min(ph - 30, 104);
    const icx = px + 20 + iconD / 2;
    const icy = py + ph / 2;
    g.beginPath();
    g.arc(icx, icy, iconD / 2, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255, 255, 255, 0.35)';
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = '#05020f';
    g.stroke();
    drawUnitSilhouette(g, icx, icy + iconD * 0.08, iconD * 0.8);
    // текст: строго в границах правой части карточки
    const tx0 = px + 20 + iconD + 20;
    const tw = px + colW - 24 - tx0;
    const tcx = tx0 + tw / 2;
    fitOutlined(g, UNITS[slot.unitId].name, tcx, py + ph * 0.3, tw, Math.round(ph * 0.27), '#ffffff', 16);
    const pct = `${slot.chance}%`;
    outlined(g, pct, tcx, py + ph * 0.72, fitSize(g, pct, Math.round(ph * 0.4), tw, 20), '#fff7c2');
  }
  outlined(g, `Resetting in: ${formatClock(stock.resetInSec)}`, w / 2, h - pad - footH / 2 + 6, 48, '#ffffff');
}

/** Надпись над сценой: крупное светящееся «Summon» и «Resetting in: MM:SS». Рисует в готовый canvas. */
function drawSummonTitle(g: CanvasRenderingContext2D, w: number, h: number, resetInSec: number): void {
  g.clearRect(0, 0, w, h);
  g.save();
  g.shadowColor = 'rgba(120, 255, 245, 0.95)';
  g.shadowBlur = 38;
  outlined(g, 'Summon', w / 2, h * 0.38, 190, '#ffffff');
  g.restore();
  outlined(g, `Resetting in: ${formatClock(resetInSec)}`, w / 2, h * 0.83, 62, '#e8fffd');
}

/** Билборд Top Wins Leaderboard: оформительские строки (реальных данных нет). */
function leaderboardTexture(): THREE.CanvasTexture {
  return canvasTex(900, 700, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#2a8bff');
    bg.addColorStop(1, '#0b3fae');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.lineWidth = 12;
    g.strokeStyle = '#0a2a80';
    g.strokeRect(6, 6, w - 12, h - 12);
    fitOutlined(g, 'Top Wins Leaderboard', w / 2, 62, w - 80, 66, '#ffffff', 30);
    outlined(g, 'Rank', 70, 130, 30, '#dff1ff', 'left');
    outlined(g, 'Username', 250, 130, 30, '#dff1ff', 'left');
    outlined(g, 'Wins', w - 60, 130, 30, '#dff1ff', 'right');
    const top = 156;
    const gap = 6;
    const rowH = (h - top - 24 - gap * 9) / 10;
    const place = ['#e8d22a', '#c8d0de', '#ff8a2a']; // 1-е золотое, 2-е серебряное, 3-е оранжевое
    for (let i = 0; i < 10; i++) {
      const y = top + i * (rowH + gap);
      roundRect(g, 30, y, w - 60, rowH, 12);
      g.fillStyle = i < 3 ? place[i] : 'rgba(6, 30, 110, 0.6)';
      g.fill();
      const fs = Math.round(rowH * 0.6);
      outlined(g, `#${i + 1}`, 70, y + rowH / 2 + 2, fs, '#ffffff', 'left');
      outlined(g, `Player ${i + 1}`, 250, y + rowH / 2 + 2, fs, '#ffffff', 'left');
      outlined(g, '—', w - 60, y + rowH / 2 + 2, fs, '#ffffff', 'right');
    }
  }, 1.25);
}

/** Превью карты: настоящая трасса и запретные зоны из данных карты. */
function mapBoardTexture(id: MapId, accent: string, tagline: string): THREE.CanvasTexture {
  const def = MAPS[id];
  return canvasTex(1024, 512, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#120a3a');
    bg.addColorStop(1, '#2a1670');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    const px = 36;
    const py = 36;
    const pw = 560;
    const ph = h - 72;
    roundRect(g, px, py, pw, ph, 26);
    g.fillStyle = '#0a1d2e';
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = accent;
    g.stroke();

    let minX = def.bounds.x;
    let maxX = def.bounds.x + def.bounds.w;
    let minZ = def.bounds.z;
    let maxZ = def.bounds.z + def.bounds.d;
    for (const p of def.path) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    const pad = 36;
    const sc = Math.min((pw - pad * 2) / (maxX - minX), (ph - pad * 2) / (maxZ - minZ));
    const ox = px + (pw - (maxX - minX) * sc) / 2;
    const oy = py + (ph - (maxZ - minZ) * sc) / 2;
    const tx = (x: number): number => ox + (x - minX) * sc;
    const ty = (z: number): number => oy + (z - minZ) * sc;

    g.fillStyle = 'rgba(70,200,120,0.18)';
    g.fillRect(tx(def.bounds.x), ty(def.bounds.z), def.bounds.w * sc, def.bounds.d * sc);
    g.strokeStyle = 'rgba(120,255,170,0.5)';
    g.lineWidth = 3;
    g.strokeRect(tx(def.bounds.x), ty(def.bounds.z), def.bounds.w * sc, def.bounds.d * sc);
    g.fillStyle = 'rgba(255,120,90,0.45)';
    for (const b of def.blocked) g.fillRect(tx(b.x), ty(b.z), b.w * sc, b.d * sc);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = '#2b2b3d';
    g.lineWidth = def.roadHalfWidth * 2 * sc;
    g.beginPath();
    def.path.forEach((p, i) => (i === 0 ? g.moveTo(tx(p.x), ty(p.z)) : g.lineTo(tx(p.x), ty(p.z))));
    g.stroke();
    g.strokeStyle = accent;
    g.lineWidth = 4;
    g.setLineDash([14, 12]);
    g.stroke();
    g.setLineDash([]);
    const a = def.path[0];
    const z = def.path[def.path.length - 1];
    g.fillStyle = '#7dff7d';
    g.beginPath();
    g.arc(tx(a.x), ty(a.z), 14, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ff5a5a';
    g.beginPath();
    g.arc(tx(z.x), ty(z.z), 14, 0, Math.PI * 2);
    g.fill();

    const cx = px + pw + (w - px - pw) / 2;
    const colW = w - px - pw - 56;
    fitOutlined(g, def.name.toUpperCase(), cx, 150, colW, 54, '#ffffff');
    fitOutlined(g, tagline, cx, 240, colW, 34, accent, 24);
    fitOutlined(g, 'EASY · NORMAL', cx, 330, colW, 34, '#ffe35a', 24);
    fitOutlined(g, 'NIGHTMARE · ENDLESS', cx, 380, colW, 34, '#ffe35a', 24);
    roundRect(g, cx - 130, 420, 260, 60, 30);
    g.fillStyle = accent;
    g.fill();
    outlined(g, 'STEP IN!', cx, 452, 38, '#0b0620');
  }, 1);
}

/** Билборд Endless: красно-чёрный фон, заголовок Alpha Hills. */
function endlessBoardTexture(): THREE.CanvasTexture {
  return canvasTex(1024, 512, (g, w, h) => {
    const bg = g.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, w * 0.7);
    bg.addColorStop(0, '#6a0d1c');
    bg.addColorStop(1, '#17030a');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,40,70,0.18)';
    g.lineWidth = 16;
    for (let i = -h; i < w; i += 60) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + h, h);
      g.stroke();
    }
    outlined(g, '☠', w / 2, 120, 150, '#f4efe6');
    fitOutlined(g, 'Alpha Hills', w / 2, 285, w - 80, 120, '#ff2f4d', 60);
    outlined(g, 'ENDLESS · HOW FAR CAN YOU GO?', w / 2, 400, 38, '#ffd0d6');
    outlined(g, 'WAVES NEVER END', w / 2, 450, 30, '#ff9aa8');
  }, 1);
}

type ClosedKind = 'desert' | 'hq' | 'lab';

/** Пустыня: жёлтое небо, солнце, пирамиды, барханы и извилистая дорога. */
function paintDesert(g: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#ffe29a');
  sky.addColorStop(0.6, '#ffb24a');
  sky.addColorStop(1, '#e4802a');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#fff6c4';
  g.beginPath();
  g.arc(Math.round(w * 0.8), 170, 78, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(255, 246, 196, 0.35)';
  g.beginPath();
  g.arc(Math.round(w * 0.8), 170, 110, 0, Math.PI * 2);
  g.fill();
  // пирамиды: светлая и тёмная грани
  const pyr: Array<[number, number, number]> = [
    [250, 330, 150],
    [430, 345, 105],
    [610, 335, 80],
  ];
  for (const [cx, by, sz] of pyr) {
    g.fillStyle = '#e9b050';
    g.beginPath();
    g.moveTo(cx - sz, by);
    g.lineTo(cx, by - sz * 0.95);
    g.lineTo(cx, by);
    g.closePath();
    g.fill();
    g.fillStyle = '#b8742a';
    g.beginPath();
    g.moveTo(cx, by - sz * 0.95);
    g.lineTo(cx + sz, by);
    g.lineTo(cx, by);
    g.closePath();
    g.fill();
  }
  const dune = (base: number, amp: number, k: number, color: string): void => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 16) g.lineTo(x, base + Math.sin(x * k) * amp + Math.sin(x * k * 2.7 + 1) * amp * 0.3);
    g.lineTo(w, h);
    g.closePath();
    g.fill();
  };
  dune(350, 22, 0.011, '#f2c264');
  dune(410, 18, 0.017, '#dca44c');
  // дорога
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = '#6a4626';
  g.lineWidth = 34;
  g.beginPath();
  g.moveTo(70, 470);
  g.bezierCurveTo(300, 330, 520, 520, 760, 380);
  g.bezierCurveTo(860, 330, 930, 360, 980, 330);
  g.stroke();
  g.strokeStyle = '#f7e7b0';
  g.lineWidth = 4;
  g.setLineDash([16, 14]);
  g.stroke();
  g.setLineDash([]);
  // кактусы
  g.fillStyle = '#3f8f3a';
  for (const [cx, cy] of [[110, 400], [900, 415], [820, 300]] as Array<[number, number]>) {
    roundRect(g, cx - 9, cy - 56, 18, 56, 8);
    g.fill();
    roundRect(g, cx - 28, cy - 38, 14, 10, 4);
    g.fill();
    roundRect(g, cx - 28, cy - 52, 10, 20, 4);
    g.fill();
    roundRect(g, cx + 14, cy - 30, 14, 10, 4);
    g.fill();
    roundRect(g, cx + 18, cy - 46, 10, 20, 4);
    g.fill();
  }
}

/** Toilet HQ: красная индустриальная база — трубы, цеха, дым и жёлто-чёрные полосы. */
function paintHq(g: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#2a0709');
  sky.addColorStop(0.7, '#8a1c14');
  sky.addColorStop(1, '#c43a1c');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  // дым
  for (let i = 0; i < 9; i++) {
    g.fillStyle = `rgba(255, 220, 200, ${0.05 + hash(i + 3) * 0.07})`;
    g.beginPath();
    g.arc(130 + i * 38 + hash(i) * 20, 260 - i * 18, 30 + i * 6, 0, Math.PI * 2);
    g.fill();
  }
  // цеха и трубы
  let x = 0;
  let i = 0;
  while (x < w) {
    const bw = 90 + hash(i * 3 + 1) * 90;
    const bh = 130 + hash(i * 7 + 2) * 150;
    g.fillStyle = i % 2 === 0 ? '#1c0707' : '#2b0c0c';
    g.fillRect(x, 400 - bh, bw, bh + 40);
    g.fillStyle = '#ffcf4a';
    for (let wy = 400 - bh + 16; wy < 380; wy += 30) {
      for (let wx = x + 12; wx < x + bw - 18; wx += 26) {
        if (hash(wx * 0.37 + wy * 0.11 + i) > 0.35) g.fillRect(wx, wy, 12, 14);
      }
    }
    if (i % 3 === 1) {
      g.fillStyle = '#3b1010';
      g.fillRect(x + bw * 0.6, 400 - bh - 80, 26, 90);
      g.fillStyle = '#ff5a2a';
      g.fillRect(x + bw * 0.6, 400 - bh - 80, 26, 10);
    }
    x += bw + 8;
    i++;
  }
  // земля и жёлто-чёрная полоса
  g.fillStyle = '#220808';
  g.fillRect(0, 400, w, h - 400);
  g.save();
  g.beginPath();
  g.rect(0, 392, w, 22);
  g.clip();
  g.fillStyle = '#e8c020';
  g.fillRect(0, 392, w, 22);
  g.fillStyle = '#18080a';
  for (let k = -40; k < w + 40; k += 44) {
    g.beginPath();
    g.moveTo(k, 414);
    g.lineTo(k + 22, 414);
    g.lineTo(k + 44, 392);
    g.lineTo(k + 22, 392);
    g.closePath();
    g.fill();
  }
  g.restore();
}

/** Toilet Lab: техно-лаборатория — купола, колбы-трубки, панели и сетка. */
function paintLab(g: CanvasRenderingContext2D, w: number, h: number): void {
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0d2233');
  bg.addColorStop(1, '#2c6f8f');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(184, 240, 255, 0.12)';
  g.lineWidth = 2;
  for (let k = 0; k <= w; k += 48) {
    g.beginPath();
    g.moveTo(k, 0);
    g.lineTo(k, h);
    g.stroke();
  }
  for (let k = 0; k <= h; k += 48) {
    g.beginPath();
    g.moveTo(0, k);
    g.lineTo(w, k);
    g.stroke();
  }
  g.fillStyle = '#16384f';
  g.fillRect(0, 392, w, h - 392);
  // купола
  for (const [cx, r] of [[190, 110], [520, 150], [850, 100]] as Array<[number, number]>) {
    g.fillStyle = '#1d4f6b';
    g.beginPath();
    g.arc(cx, 392, r, Math.PI, 0);
    g.closePath();
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = '#7fe8ff';
    g.stroke();
    g.fillStyle = 'rgba(184, 240, 255, 0.28)';
    g.beginPath();
    g.arc(cx, 392, r * 0.62, Math.PI, 0);
    g.closePath();
    g.fill();
  }
  // колбы-трубки с жидкостью
  const liquid = ['#4bffb0', '#7fe8ff', '#b36bff', '#4bffb0'];
  for (let k = 0; k < 4; k++) {
    const tx = 330 + k * 120 + (k > 1 ? 150 : 0);
    roundRect(g, tx, 200, 46, 190, 20);
    g.fillStyle = 'rgba(20, 60, 85, 0.9)';
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = '#b8f0ff';
    g.stroke();
    roundRect(g, tx + 6, 290 - k * 12, 34, 94 + k * 12, 14);
    g.fillStyle = liquid[k];
    g.fill();
  }
  // панели с индикаторами
  for (let k = 0; k < 3; k++) {
    const pxx = 40 + k * 90;
    roundRect(g, pxx, 250, 76, 120, 10);
    g.fillStyle = '#10263a';
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = '#7fe8ff';
    g.stroke();
    for (let r = 0; r < 4; r++) {
      g.fillStyle = hash(k * 5 + r) > 0.5 ? '#4bffb0' : '#7fe8ff';
      g.fillRect(pxx + 12, 266 + r * 24, 20 + hash(k + r * 7) * 36, 10);
    }
  }
}

/** Билборд закрытой карты: яркая превью-сцена карты, название сверху и бейдж COMING SOON внизу. */
function closedBoardTexture(kind: ClosedKind, title: string, accent: string): THREE.CanvasTexture {
  return canvasTex(1024, 512, (g, w, h) => {
    if (kind === 'desert') paintDesert(g, w, h);
    else if (kind === 'hq') paintHq(g, w, h);
    else paintLab(g, w, h);
    // затемнение низа под бейдж и верха под название
    const shadeB = g.createLinearGradient(0, h * 0.6, 0, h);
    shadeB.addColorStop(0, 'rgba(0, 0, 0, 0)');
    shadeB.addColorStop(1, 'rgba(0, 0, 0, 0.6)');
    g.fillStyle = shadeB;
    g.fillRect(0, 0, w, h);
    const shadeT = g.createLinearGradient(0, 0, 0, h * 0.32);
    shadeT.addColorStop(0, 'rgba(0, 0, 0, 0.5)');
    shadeT.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = shadeT;
    g.fillRect(0, 0, w, h);
    fitOutlined(g, title, w / 2, 86, w - 120, 118, '#ffffff', 56);
    roundRect(g, w / 2 - 230, 404, 460, 78, 39);
    g.fillStyle = 'rgba(8, 4, 24, 0.85)';
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = accent;
    g.stroke();
    outlined(g, 'COMING SOON', w / 2, 444, 48, accent);
    g.lineWidth = 12;
    g.strokeStyle = 'rgba(8, 4, 24, 0.9)';
    g.strokeRect(6, 6, w - 12, h - 12);
  }, 1);
}

const POD_MAX_PLAYERS = 5;

/** Табличка над кабинкой: тёмная подложка, название и N/5; при отсчёте (cd >= 0) — крупное число между ними. Рисует в готовый canvas. */
function drawPodLabel(g: CanvasRenderingContext2D, w: number, h: number, title: string, endless: boolean, cd: number, players: number): void {
  g.clearRect(0, 0, w, h);
  roundRect(g, 10, 16, w - 20, h - 32, 38);
  g.fillStyle = 'rgba(6, 4, 22, 0.74)';
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = endless ? 'rgba(255, 74, 94, 0.9)' : 'rgba(214, 220, 255, 0.55)';
  g.stroke();
  const nameColor = endless ? '#ff4a5e' : '#ffffff';
  if (cd < 0) {
    fitOutlined(g, title, w / 2, h * 0.36, w - 84, 78, nameColor, 34);
    outlined(g, `${players}/${POD_MAX_PLAYERS}`, w / 2, h * 0.74, 80, '#d6dcff');
  } else {
    fitOutlined(g, title, w / 2, h * 0.19, w - 84, 52, nameColor, 26);
    outlined(g, String(cd), w / 2, h * 0.52, 140, '#ffe35a');
    outlined(g, `${players}/${POD_MAX_PLAYERS}`, w / 2, h * 0.85, 52, '#d6dcff');
  }
}

/** Кирпичная кладка со швами (hsl задаёт цвет кирпича). */
function brickTexture(hue: number, sat: number, light: number): THREE.CanvasTexture {
  const tex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = `hsl(${hue}, ${Math.max(6, sat - 28)}%, ${light + 22}%)`; // шов — светлый раствор
    g.fillRect(0, 0, w, h);
    const rows = 8;
    const bh = h / rows;
    const bw = 64;
    for (let r = 0; r < rows; r++) {
      const off = r % 2 === 0 ? 0 : bw / 2;
      for (let c = -1; c <= w / bw; c++) {
        const t = hash(r * 17 + c * 5 + hue);
        g.fillStyle = `hsl(${hue + (t - 0.5) * 8}, ${sat}%, ${light + (t - 0.5) * 12}%)`;
        g.fillRect(c * bw + off + 2, r * bh + 2, bw - 4, bh - 4);
      }
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Черепица: ряды скруглённых плиток. UV на крыше — в метрах, поэтому repeat = 1 / размер плитки. */
function roofTexture(hue: number, sat: number, light: number): THREE.CanvasTexture {
  const tex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = `hsl(${hue}, ${sat}%, ${light - 18}%)`;
    g.fillRect(0, 0, w, h);
    const rows = 8;
    const th = h / rows;
    const tw = 64;
    for (let r = 0; r < rows; r++) {
      const off = r % 2 === 0 ? 0 : tw / 2;
      for (let c = -1; c <= w / tw; c++) {
        const t = hash(r * 13 + c * 7 + hue);
        g.fillStyle = `hsl(${hue + (t - 0.5) * 6}, ${sat}%, ${light + (t - 0.5) * 10}%)`;
        roundRect(g, c * tw + off + 2, r * th, tw - 4, th - 1, 9);
        g.fill();
      }
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.25, 0.25);
  return tex;
}

/** Деревянный ящик: доски, рама и диагональная рейка. */
function crateTexture(): THREE.CanvasTexture {
  return canvasTex(256, 256, (g, w, h) => {
    const planks = 6;
    for (let i = 0; i < planks; i++) {
      g.fillStyle = `hsl(30, 52%, ${42 + hash(i + 40) * 9}%)`;
      g.fillRect(0, (i * h) / planks + 1, w, h / planks - 2);
      g.strokeStyle = 'rgba(70,35,10,0.28)';
      g.lineWidth = 2;
      for (let k = 0; k < 2; k++) {
        const gy = (i * h) / planks + 10 + hash(i * 3 + k) * (h / planks - 20);
        g.beginPath();
        g.moveTo(0, gy);
        g.lineTo(w, gy + (hash(i + k * 9) - 0.5) * 4);
        g.stroke();
      }
    }
    const fr = 24;
    g.fillStyle = '#6b3f1c';
    g.fillRect(0, 0, w, fr);
    g.fillRect(0, h - fr, w, fr);
    g.fillRect(0, 0, fr, h);
    g.fillRect(w - fr, 0, fr, h);
    g.save();
    g.translate(w / 2, h / 2);
    g.rotate(Math.atan2(h - fr * 2, w - fr * 2));
    g.fillStyle = '#7d4a22';
    const len = Math.hypot(w - fr * 2, h - fr * 2);
    g.fillRect(-len / 2, -12, len, 24);
    g.restore();
    g.fillStyle = '#2b190b';
    for (const [nx, ny] of [[12, 12], [w - 12, 12], [12, h - 12], [w - 12, h - 12]] as Array<[number, number]>) {
      g.beginPath();
      g.arc(nx, ny, 4, 0, Math.PI * 2);
      g.fill();
    }
  });
}

/** Бокс с UV в «k плиток на единицу длины» — текстура не растягивается по стенам. */
function texBox(w: number, h: number, d: number, k: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const dims: Array<[number, number]> = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]]; // +x −x +y −y +z −z
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * dims[f][0] * k, uv.getY(i) * dims[f][1] * k);
    }
  }
  return g;
}

/** Арочное окно/дверь: прямоугольник w×h + полукруг сверху, выдавлен на depth по Z (центр по Z = 0). */
function archGeo(w: number, h: number, depth: number): THREE.ExtrudeGeometry {
  const r = w / 2;
  const s = new THREE.Shape();
  s.moveTo(-r, 0);
  s.lineTo(r, 0);
  s.lineTo(r, h);
  s.absarc(0, h, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 8, steps: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Двускатная крыша: гребень вдоль Z (длина len + свесы), сечение — треугольник шириной dep + 2·ov. */
function gableGeo(len: number, dep: number, rh: number, ov: number): THREE.ExtrudeGeometry {
  const hw = dep / 2 + ov;
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  s.lineTo(0, rh);
  s.lineTo(-hw, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: len + ov * 2, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -(len / 2 + ov));
  return g;
}

/** Клин: профиль в XY (высота h0 в x=0, h1 в x=L), выдавлен на width по Z (центр по Z = 0). Высота растёт с +X. */
function wedgeGeo(L: number, h0: number, h1: number, width: number): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(L, 0);
  s.lineTo(L, h1);
  s.lineTo(0, h0);
  s.lineTo(0, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -width / 2);
  return g;
}

// ───────────────────────── сборка ─────────────────────────

type Face = '+x' | '-x' | '+z' | '-z';

interface Ring {
  mesh: THREE.Mesh;
  id: string;
  s: number;
}

interface Pulse {
  mat: THREE.MeshStandardNodeMaterial;
  base: number;
  amp: number;
  phase: number;
}

interface Spinner {
  mesh: THREE.Mesh;
  dir: number;
}

/** Кабинка карты: рамка (подменой материала), canvas таблички и кэш последнего состояния. */
interface Pod {
  frame: THREE.Mesh;
  tex: THREE.CanvasTexture;
  g: CanvasRenderingContext2D | null;
  cv: HTMLCanvasElement;
  title: string;
  endless: boolean;
  /** Последний отсчёт (-1 — отсчёта нет) и число игроков. */
  cd: number;
  pl: number;
}

type FacadeTheme = 'cameraman' | 'city' | 'desert' | 'hq' | 'lab' | 'endless';

/** Блок из 4 кабинок: центр по X, улица (sz = +1 север / -1 юг), зона и оформление. */
interface BlockSpec {
  key: string;
  title: string;
  cx: number;
  sz: 1 | -1;
  kind: ZoneKind;
  mapId?: MapId;
  endless?: boolean;
  soonTitle?: string;
  theme: FacadeTheme;
  board: THREE.CanvasTexture;
  neon: number;
}

export function buildLobby(): BuiltLobby {
  const root = new THREE.Group();
  const colliders: ColliderBox[] = [];
  const textures: THREE.Texture[] = [];
  const ownMats: THREE.Material[] = [];
  const zones: LobbyZone[] = [];
  const rings: Ring[] = [];
  const flames: THREE.Mesh[] = [];
  const woofers: THREE.Mesh[] = [];
  const pulses: Pulse[] = [];
  const spinners: Spinner[] = [];
  const pods: Pod[] = [];
  const podById = new Map<string, Pod>();
  let activeId: string | null = null;
  let lastSec = -1;

  const addCollider = (cx: number, cz: number, w: number, d: number, y0: number, y1: number): void => {
    colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minY: y0, maxY: y1, minZ: cz - d / 2, maxZ: cz + d / 2 });
  };

  /** Материал с собственной текстурой (освобождается в dispose). */
  const texMat = (tex: THREE.CanvasTexture, roughness = 0.85): THREE.MeshStandardNodeMaterial => {
    textures.push(tex);
    const m = new THREE.MeshStandardNodeMaterial({ map: tex, roughness, metalness: 0 });
    ownMats.push(m);
    return m;
  };

  const stat = new GeoBatch();

  /** Блок по границам [x0,x1]×[z0,z1], от y0 до y1 (плоский материал). */
  const block = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    y0: number,
    y1: number,
    mat: THREE.Material,
    collide = true,
  ): void => {
    const w = x1 - x0;
    const d = z1 - z0;
    stat.add(box(w, y1 - y0, d), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    if (collide) addCollider((x0 + x1) / 2, (z0 + z1) / 2, w, d, y0, y1);
  };

  /** Блок с текстурой, замощённой k плиток на единицу. */
  const tblock = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    y0: number,
    y1: number,
    mat: THREE.Material,
    k: number,
    collide = true,
  ): void => {
    const w = x1 - x0;
    const d = z1 - z0;
    stat.add(texBox(w, y1 - y0, d, k), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    if (collide) addCollider((x0 + x1) / 2, (z0 + z1) / 2, w, d, y0, y1);
  };

  // ───── материалы ─────
  const curb = stdMat(0xb9bccd, 0.05, 0.85);
  const wood = stdMat(0xb7793a, 0, 0.8);
  const stone = stdMat(0xbdb6d4, 0.05, 0.75);
  const gold = stdMat(0xffb414, 0.75, 0.25);
  const pole = stdMat(0x2b2b3a, 0.5, 0.5);
  const concrete = stdMat(0xa4a9bd, 0.05, 0.9);
  const wallConcrete = stdMat(0x8e93a8, 0.05, 0.92);
  const darkMat = stdMat(0x0a0a12, 0, 0.95);
  const darkTile = stdMat(0x2f3350, 0, 0.8);
  const whiteTile = stdMat(0xe9e7f2, 0, 0.7);
  const windowGlass = glowMat(0x52d3e0, 0.3);

  const walkMat = texMat(pavingTexture(229, 20, 56, 1, 1), 0.9); // тротуары, k = PAVE_K
  const terraceMat = texMat(pavingTexture(232, 20, 70, 1, 1, 58), 0.9); // терраса (светлее), k = PAVE_K
  const bedGrassMat = texMat(grassTexture('#3fd23a', 1), 1); // клумбы, k = 1/4

  // ───── земля ─────
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(AREA_X, AREA_Z),
    texMat(pavingTexture(229, 20, 54, AREA_X * PAVE_K, AREA_Z * PAVE_K), 0.9),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // центральная серая площадь
  const plazaW = PLAZA_X1 - PLAZA_X0;
  const plazaD = PLAZA_Z * 2;
  const plaza = new THREE.Mesh(
    new THREE.PlaneGeometry(plazaW, plazaD),
    texMat(pavingTexture(231, 17, 58, plazaW * PAVE_K, plazaD * PAVE_K), 0.9),
  );
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.set((PLAZA_X0 + PLAZA_X1) / 2, 0.015, 0);
  plaza.receiveShadow = true;
  root.add(plaza);

  // две асфальтовые улицы: от начала пандусов (X = -41) до стенки туннелей (X = 54)
  const streetLen = HALF_X - RAMP_X0;
  const asphaltMat = texMat(asphaltTexture(streetLen / 16), 0.9);
  for (const sz of [-1, 1]) {
    const street = new THREE.Mesh(new THREE.PlaneGeometry(streetLen, STREET_W), asphaltMat);
    street.rotation.x = -Math.PI / 2;
    street.position.set((RAMP_X0 + HALF_X) / 2, 0.02, sz * STREET_Z);
    street.receiveShadow = true;
    root.add(street);
  }

  // газон за пределами площади
  const lawnMat = texMat(grassTexture('#4fae45', 10), 1);
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), lawnMat);
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.06;
  lawn.receiveShadow = true;
  root.add(lawn);

  // бордюр по периметру
  const t = 0.8;
  stat.add(box(AREA_X + t * 2, 0.35, t), curb, 0, 0.175, -HALF_Z - t / 2);
  stat.add(box(AREA_X + t * 2, 0.35, t), curb, 0, 0.175, HALF_Z + t / 2);
  stat.add(box(t, 0.35, AREA_Z), curb, -HALF_X - t / 2, 0.175, 0);
  stat.add(box(t, 0.35, AREA_Z), curb, HALF_X + t / 2, 0.175, 0);

  // внешние тротуары за улицами (под кабинки карт и здания), ступень 0.18 берётся шагом
  tblock(-50, 50, STREET_OUT, 39, 0, 0.18, walkMat, PAVE_K);
  tblock(-50, 50, -39, -STREET_OUT, 0, 0.18, walkMat, PAVE_K);

  // бордюр: шире и выше прежнего (этап 3)
  const CURB_W = 0.65;
  const CURB_TOP = 0.36;
  // внутренние бордюры между площадью и улицами (Z = ±15.5)
  tblock(RAMP_X0, WALL_X0, PLAZA_Z, STREET_IN, 0, 0.18, walkMat, PAVE_K);
  tblock(RAMP_X0, WALL_X0, -STREET_IN, -PLAZA_Z, 0, 0.18, walkMat, PAVE_K);
  block(RAMP_X0, WALL_X0, STREET_IN - CURB_W, STREET_IN, 0.18, CURB_TOP, curb, false);
  block(RAMP_X0, WALL_X0, -STREET_IN, -STREET_IN + CURB_W, 0.18, CURB_TOP, curb, false);
  // тонкий светлый бордюр и со стороны внешнего тротуара
  block(RAMP_X0, WALL_X0, STREET_OUT, STREET_OUT + CURB_W, 0.18, CURB_TOP, curb, false);
  block(RAMP_X0, WALL_X0, -STREET_OUT - CURB_W, -STREET_OUT, 0.18, CURB_TOP, curb, false);

  // ───── жёлтые столбики вдоль бордюров (InstancedMesh + коллайдеры) ─────
  const bollardXs: number[] = [];
  for (let x = -39; x <= 36; x += 3) bollardXs.push(x);
  const bollardZ = STREET_IN - 1.0;
  // этап 3: толще (r 0.22) и выше (≈1.8 ед. ≈ 0.75 роста по кадру оригинала 0:04), оливковый тон
  const BOLLARD_R = 0.22;
  const BOLLARD_H = 1.8;
  const bollardMesh = new THREE.InstancedMesh(
    new THREE.CapsuleGeometry(BOLLARD_R, BOLLARD_H - BOLLARD_R * 2, 4, 14),
    stdMat(0x918c36, 0.05, 0.8),
    bollardXs.length * 2,
  );

  // ───── ящики и стеллажи ─────
  const crateTex = crateTexture();
  const crateMat = texMat(crateTex);
  const CRATE = 2.1;
  const crateAt = (x: number, y0: number, z: number): void => {
    stat.add(box(CRATE, CRATE, CRATE), crateMat, x, y0 + CRATE / 2, z);
    addCollider(x, z, CRATE, CRATE, y0, y0 + CRATE);
  };
  /** Стопка: n = 1 (один), 2 (два рядом), 3 (два рядом + один сверху). */
  const crateStack = (x: number, z: number, n: number, y0 = 0): void => {
    if (n === 1) {
      crateAt(x, y0, z);
      return;
    }
    crateAt(x - CRATE * 0.51, y0, z);
    crateAt(x + CRATE * 0.51, y0, z);
    if (n >= 3) crateAt(x, y0 + CRATE, z);
  };
  /** Деревянный стеллаж w×d, высота 3.7, три полки, на нижних — ящики (масштаб k = 1.42 от прежнего). */
  const shelf = (x: number, z: number, y0: number, w = 5.1, d = 1.6): void => {
    const h = 3.7;
    for (const px of [-w / 2 + 0.11, w / 2 - 0.11]) {
      for (const pz of [-d / 2 + 0.11, d / 2 - 0.11]) stat.add(box(0.2, h, 0.2), wood, x + px, y0 + h / 2, z + pz);
    }
    for (const py of [0.2, 1.5, 2.8, 3.62]) stat.add(box(w, 0.11, d), wood, x, y0 + py, z);
    stat.add(box(1.15, 1.15, 1.15), crateMat, x - w * 0.28, y0 + 0.84, z);
    stat.add(box(1.15, 1.15, 1.15), crateMat, x + w * 0.1, y0 + 0.84, z);
    stat.add(box(1.0, 1.0, 1.0), crateMat, x + w * 0.3, y0 + 2.05, z);
    addCollider(x, z, w, d, y0, y0 + h);
  };

  // ───── деревья-ёлки (InstancedMesh): [x, z, масштаб, y основания] ─────
  const treeSpots: Array<[number, number, number, number]> = [];
  const addTree = (x: number, z: number, s: number, y0: number): void => {
    const ts = s * 1.5;
    treeSpots.push([x, z, ts, y0]);
    addCollider(x, z, 0.6 * ts, 0.6 * ts, y0, y0 + 3 * ts);
  };

  // ───── четыре угловые клумбы площади ─────
  const BED_D = 8;
  const BED_TOP = 0.42;
  const GRASS_TOP = 0.34;
  const bed = (bx: number, bz: number, index: number): void => {
    const ix = bx < MON_X ? 1 : -1; // сторона к центру площади по X
    const sz = bz > 0 ? 1 : -1; // сторона улицы по Z
    // Г-образная клумба: полоса вдоль улицы (lz от -1.2 до 4) + полоса вдоль боковой стены (lx от -8 до -3.5)
    const lw = (lx0: number, lx1: number, lz0: number, lz1: number, y1: number, mat: THREE.Material, collide: boolean): void => {
      const xa = bx + ix * lx0;
      const xb = bx + ix * lx1;
      const za = bz + sz * lz0;
      const zb = bz + sz * lz1;
      block(Math.min(xa, xb), Math.max(xa, xb), Math.min(za, zb), Math.max(za, zb), 0, y1, mat, collide);
    };
    const lg = (lx0: number, lx1: number, lz0: number, lz1: number): void => {
      const xa = bx + ix * lx0;
      const xb = bx + ix * lx1;
      const za = bz + sz * lz0;
      const zb = bz + sz * lz1;
      stat.add(box(Math.abs(xb - xa), GRASS_TOP, Math.abs(zb - za)), bedGrassMat, (xa + xb) / 2, GRASS_TOP / 2, (za + zb) / 2);
    };
    lg(-7.8, 7.8, -1.0, 3.8);
    lg(-7.8, -3.7, -5.3, -1.0);
    // каменная окантовка по внешнему контуру Г
    lw(-8, 8, 3.6, 4, BED_TOP, stone, false);
    lw(7.6, 8, -1.2, 4, BED_TOP, stone, false);
    lw(-3.5, 8, -1.2, -0.8, BED_TOP, stone, false);
    lw(-3.9, -3.5, -5.5, -1.2, BED_TOP, stone, false);
    lw(-8, -3.5, -5.5, -5.1, BED_TOP, stone, false);
    lw(-8, -7.6, -5.5, 4, BED_TOP, stone, false);
    addCollider(bx, bz + sz * 1.4, 16, 5.2, 0, BED_TOP);
    addCollider(bx + ix * -5.75, bz + sz * -3.35, 4.5, 4.3, 0, BED_TOP);
    // содержимое: lx > 0 — к центру площади, lz > 0 — к улице. Ближний к центру угол свободен под портал.
    const px = (lx: number): number => bx + ix * lx;
    const pz = (lz: number): number => bz + sz * lz;
    addTree(px(-4.3), pz(1.0), 0.95 + hash(index * 5 + 1) * 0.4, GRASS_TOP);
    addTree(px(-1.5), pz(2.7), 0.85 + hash(index * 5 + 2) * 0.4, GRASS_TOP);
    addTree(px(-4.0), pz(-2.4), 0.85 + hash(index * 5 + 3) * 0.4, GRASS_TOP);
    shelf(px(0.2), pz(1.0), GRASS_TOP);
    crateStack(px(3.6), pz(2.5), 3, GRASS_TOP);
    addTree(px(-6.3), pz(-3.6), 1.0 + hash(index * 5 + 4) * 0.3, GRASS_TOP);
    addTree(px(6.2), pz(3.0), 0.9 + hash(index * 5 + 5) * 0.3, GRASS_TOP);
  };
  const BED_Z = PLAZA_Z - BED_D / 2; // 11.5
  bed(-20, BED_Z, 0);
  bed(-20, -BED_Z, 1);
  bed(30, BED_Z, 2);
  bed(30, -BED_Z, 3);

  // ящики на самой площади
  crateStack(-13, -11, 3);
  crateStack(-12.5, 10.5, 2);
  crateStack(18.5, 12.5, 3);
  crateStack(22, -12, 2);
  crateStack(33.5, 0, 3);
  crateStack(26.5, -3, 1);

  // ───── терраса и монумент ─────
  tblock(MON_X - 13, MON_X + 13, -11, 11, 0, 0.25, terraceMat, PAVE_K);
  tblock(MON_X - 10.5, MON_X + 10.5, -8.5, 8.5, 0, 0.5, terraceMat, PAVE_K);
  // тёмная каменная рамка вокруг постамента; остальная площадка — чистая брусчатка без плит-заглушек
  const ringO = 4.4;
  const ringT = 0.5;
  block(MON_X - ringO, MON_X + ringO, -ringO, -ringO + ringT, 0.5, 0.53, darkTile, false);
  block(MON_X - ringO, MON_X + ringO, ringO - ringT, ringO, 0.5, 0.53, darkTile, false);
  block(MON_X - ringO, MON_X - ringO + ringT, -ringO, ringO, 0.5, 0.53, darkTile, false);
  block(MON_X + ringO - ringT, MON_X + ringO, -ringO, ringO, 0.5, 0.53, darkTile, false);
  // трёхступенчатый постамент и стройный каменный столб с золотым поясом
  block(MON_X - 2.7, MON_X + 2.7, -2.7, 2.7, 0.5, 0.9, stone);
  block(MON_X - 2.0, MON_X + 2.0, -2.0, 2.0, 0.9, 1.3, stone);
  block(MON_X - 1.4, MON_X + 1.4, -1.4, 1.4, 1.3, 1.6, stone);
  stat.add(box(5.5, 0.08, 5.5), curb, MON_X, 0.92, 0);
  stat.add(box(4.1, 0.08, 4.1), curb, MON_X, 1.32, 0);
  stat.add(box(1.25, 3.1, 1.25), stone, MON_X, 1.6 + 1.55, 0);
  stat.add(box(1.6, 0.14, 1.6), gold, MON_X, 4.45, 0);
  stat.add(box(1.9, 0.35, 1.9), curb, MON_X, 4.7 + 0.175, 0);
  addCollider(MON_X, 0, 1.25, 1.25, 1.6, 5.05);

  // золотая статуя Камерамена верхом на золотом унитазе (лицом к -Z)
  const statue = new THREE.Group();
  const sg = new GeoBatch();
  // унитаз
  sg.add(cyl(0.85, 0.55, 0.9, 20), gold, 0, 0.45, -0.3, 0, 0, 0, 1, 1, 1.3);
  sg.add(new THREE.TorusGeometry(0.82, 0.1, 8, 24), gold, 0, 0.95, -0.3, Math.PI / 2, 0, 0, 1, 1.3, 1);
  sg.add(box(1.7, 1.4, 0.7), gold, 0, 1.15, 0.8);
  sg.add(box(1.85, 0.14, 0.85), gold, 0, 1.92, 0.8);
  sg.add(cyl(0.1, 0.1, 0.25, 8), gold, 1.0, 1.7, 0.8, 0, 0, Math.PI / 2);
  // Камерамен: ноги, торс, руки, камера-голова
  for (const sx of [-1, 1]) {
    sg.add(box(0.34, 0.34, 1.2), gold, sx * 0.55, 1.15, -0.5, 0, -sx * 0.3, 0);
    sg.add(box(0.32, 1.1, 0.32), gold, sx * 0.85, 0.6, -1.0);
    sg.add(box(0.4, 0.2, 0.7), gold, sx * 0.85, 0.1, -1.2);
    sg.add(box(0.3, 1.2, 0.3), gold, sx * 0.7, 2.0, -0.1, -0.6, 0, 0);
  }
  sg.add(box(1.0, 0.4, 0.8), gold, 0, 1.2, 0.0);
  sg.add(box(1.0, 1.5, 0.6), gold, 0, 2.05, 0.2);
  sg.add(box(0.18, 1.0, 0.05), gold, 0, 2.1, -0.12);
  sg.add(box(1.1, 0.85, 1.0), gold, 0, 3.3, 0.2);
  sg.add(cyl(0.32, 0.32, 0.55, 14), gold, 0, 3.3, -0.55, Math.PI / 2, 0, 0);
  sg.add(new THREE.TorusGeometry(0.34, 0.06, 8, 16), gold, 0, 3.3, -0.84);
  sg.add(box(0.5, 0.25, 0.5), gold, 0, 3.85, 0.3);
  sg.add(cyl(0.04, 0.04, 0.5, 6), gold, 0.4, 3.95, 0.2);
  sg.build(statue, true, false);
  statue.position.set(MON_X, 5.05, 0);
  root.add(statue);

  // ───── фонари ─────
  const lampSpots: Array<[number, number]> = [];
  for (const lx of [-45, -15.5, 15.5, 45]) {
    lampSpots.push([lx, STREET_OUT + 1.6]);
    lampSpots.push([lx, -STREET_OUT - 1.6]);
  }
  lampSpots.push([-12, 13], [-12, -13], [19, 13], [19, -13]);
  const lampGlow = glowMat(0xfff2c0, 2.6);
  for (const [x, z] of lampSpots) {
    const base = z > STREET_OUT || z < -STREET_OUT ? 0.18 : 0;
    stat.add(cyl(0.13, 0.18, 6.5, 8), pole, x, base + 3.25, z);
    stat.add(box(1.2, 0.14, 0.14), pole, x + 0.5, base + 6.5, z);
    stat.add(new THREE.SphereGeometry(0.3, 10, 8), lampGlow, x + 1.05, base + 6.35, z);
    addCollider(x, z, 0.4, 0.4, base, base + 6.5);
  }

  // ───── полосы с ёлками за кабинками (между тротуаром и зданиями) ─────
  for (const sz of [-1, 1]) {
    stat.add(texBox(96, 0.2, 2, 1 / 4), bedGrassMat, 0, 0.28, sz * 37.2);
    block(-48, 48, sz > 0 ? 36.1 : -36.3, sz > 0 ? 36.3 : -36.1, 0.18, 0.42, stone, false);
    addCollider(0, sz * 37.2, 96, 2, 0.18, 0.38);
    for (let x = -45; x <= 45; x += 6) {
      treeSpots.push([x, sz * 37.2, (0.85 + hash(x * 3 + sz * 17) * 0.4) * 1.4, 0.38]);
    }
  }

  // ───── западные бетонные пандусы (улицы упираются в подъёмы) ─────
  for (const sz of [-1, 1]) {
    const zc = sz * STREET_Z;
    stat.add(wedgeGeo(RAMP_L, 0, RAMP_H, STREET_W), concrete, RAMP_X0, 0, zc, 0, Math.PI);
    // боковые стенки-парапеты (клин над поверхностью пандуса)
    for (const side of [-1, 1]) {
      const zw = zc + side * (STREET_W / 2 + 0.25);
      stat.add(wedgeGeo(RAMP_L, 0.9, RAMP_H + 0.9, 0.5), wallConcrete, RAMP_X0, 0, zw, 0, Math.PI);
      for (let i = 0; i < 3; i++) {
        const cx0 = RAMP_X0 - i * 3;
        const topY = RAMP_H * (((i + 1) * 3) / RAMP_L) + 0.9;
        colliders.push({ minX: cx0 - 3, maxX: cx0, minY: 0, maxY: topY, minZ: zw - 0.25, maxZ: zw + 0.25 });
      }
    }
    block(-HALF_X, RAMP_X0 - RAMP_L, zc - STREET_W / 2 - 0.5, zc + STREET_W / 2 + 0.5, 0, RAMP_H + 1.2, wallConcrete);
    // разметка-стрелки на пандусе: две светлые полосы
    stat.add(wedgeGeo(RAMP_L, 0.02, RAMP_H + 0.02, 0.2), whiteTile, RAMP_X0, 0.0, zc - 0.55, 0, Math.PI);
    stat.add(wedgeGeo(RAMP_L, 0.02, RAMP_H + 0.02, 0.2), whiteTile, RAMP_X0, 0.0, zc + 0.55, 0, Math.PI);
  }

  // ───── восточная эстакада с двумя туннелями ─────
  const wallSeg = (z0: number, z1: number): void => block(WALL_X0, WALL_X1, z0, z1, 0, WALL_H, wallConcrete);
  wallSeg(-HALF_Z, -(STREET_Z + TUN_HW));
  wallSeg(-(STREET_Z - TUN_HW), STREET_Z - TUN_HW);
  wallSeg(STREET_Z + TUN_HW, HALF_Z);
  for (const sz of [-1, 1]) {
    const zc = sz * STREET_Z;
    // перемычка над проёмом
    block(WALL_X0, WALL_X1, zc - TUN_HW, zc + TUN_HW, TUN_H, WALL_H, wallConcrete, false);
    // тёмная облицовка туннеля: потолок, боковые стенки, глухой торец
    stat.add(box(WALL_X1 - WALL_X0 - 0.4, 0.06, TUN_HW * 2), darkMat, (WALL_X0 + WALL_X1) / 2 - 0.2, TUN_H - 0.03, zc);
    for (const side of [-1, 1]) {
      stat.add(box(WALL_X1 - WALL_X0 - 0.4, TUN_H, 0.06), darkMat, (WALL_X0 + WALL_X1) / 2 - 0.2, TUN_H / 2, zc + side * (TUN_HW - 0.03));
    }
    block(WALL_X1 - 0.6, WALL_X1, zc - TUN_HW, zc + TUN_HW, 0, TUN_H, darkMat);
    // бетонные отбойники перед въездом
    for (const side of [-1, 1]) {
      block(46.2, 47.8, zc + side * 3.6 - 0.6, zc + side * 3.6 + 0.6, 0, 1.0, concrete);
      block(46.0, 48.0, zc + side * 3.6 - 0.7, zc + side * 3.6 + 0.7, 1.0, 1.12, wallConcrete, false);
    }
  }
  // ограждение на верху эстакады
  stat.add(box(0.12, 0.12, AREA_Z), pole, WALL_X0 + 0.6, WALL_H + 0.95, 0);
  stat.add(box(0.12, 0.12, AREA_Z), pole, WALL_X0 + 0.6, WALL_H + 0.5, 0);
  for (let z = -48; z <= 48; z += 3) stat.add(box(0.14, 1.0, 0.14), pole, WALL_X0 + 0.6, WALL_H + 0.5, z);

  // ───── кирпичные здания ─────
  // стены: [hue, sat, light]; крыши — тёмно-красная черепица
  const wallSpecs: Array<[number, number, number]> = [
    [10, 34, 56],
    [12, 32, 53],
    [8, 36, 58],
    [10, 36, 38],
  ];
  const roofSpecs: Array<[number, number, number]> = [
    [15, 56, 44],
    [12, 52, 40],
    [17, 58, 46],
  ];
  const wallMats = wallSpecs.map(([hh, ss, ll]) => texMat(brickTexture(hh, ss, ll), 0.88));
  const roofMats = roofSpecs.map(([hh, ss, ll]) => texMat(roofTexture(hh, ss, ll), 0.75));
  const trimWhite = stdMat(0xf4efe4, 0, 0.7);
  const timber = stdMat(0x6a3a22, 0, 0.8);
  const doorMat = stdMat(0x4a2a14, 0, 0.8);
  const plinth = stdMat(0x8b8a99, 0.05, 0.85);
  const FH = 3.8;
  /** Масштаб окон относительно исходного этажа 3.2. */
  const WS = FH / 3.2;
  let bi = 0;

  /**
   * Здание: центр (cx, cz), длина вдоль стены len, глубина dep, face — сторона к площади/улице.
   * matIdx — индекс кирпича (по умолчанию по порядку), floors — число этажей (по умолчанию 3–4).
   */
  const building = (cx: number, cz: number, len: number, dep: number, face: Face, matIdx?: number, floorsOverride?: number): void => {
    const idx = bi++;
    const floors = floorsOverride ?? 5 + Math.floor(hash(idx * 3.7 + 11) * 2);
    const h = floors * FH;
    const alongX = face === '+z' || face === '-z';
    const nx = face === '+x' ? 1 : face === '-x' ? -1 : 0;
    const nz = face === '+z' ? 1 : face === '-z' ? -1 : 0;
    const wx = alongX ? len : dep;
    const wz = alongX ? dep : len;
    const wallMat = wallMats[matIdx ?? idx % 3];
    const roofMat = roofMats[idx % roofMats.length];
    /** Мировые X/Z точки: a — вдоль стены, u — наружу от центра здания. */
    const px = (a: number, u: number): number => cx + (alongX ? a : nx * u);
    const pz = (a: number, u: number): number => cz + (alongX ? nz * u : a);
    const ry = alongX ? 0 : Math.PI / 2;
    /** Бокс в системе стены: wa — вдоль стены, hh — высота, wu — по нормали. */
    const bw = (wa: number, hh: number, wu: number): THREE.BoxGeometry => (alongX ? box(wa, hh, wu) : box(wu, hh, wa));
    const put = (geo: THREE.BufferGeometry, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(geo, mat, px(a, u), y, pz(a, u), 0, ry, 0);
    };
    const putBox = (wa: number, hh: number, wu: number, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(bw(wa, hh, wu), mat, px(a, u), y, pz(a, u));
    };

    stat.add(texBox(wx, h, wz, 1 / 2.4), wallMat, cx, h / 2, cz);
    addCollider(cx, cz, wx, wz, 0, h);
    // цоколь, белые пояса этажей и карниз
    stat.add(box(wx + 0.15, 0.5, wz + 0.15), plinth, cx, 0.25, cz);
    for (let f = 1; f < floors; f++) stat.add(box(wx + 0.2, 0.2, wz + 0.2), trimWhite, cx, f * FH, cz);
    stat.add(box(wx + 0.7, 0.4, wz + 0.7), trimWhite, cx, h + 0.2, cz);

    // двускатная тёмно-красная черепичная крыша (гребень вдоль стены)
    const ov = 0.5;
    const rh = Math.min(5, 0.42 * dep + 0.4);
    stat.add(gableGeo(len, dep, rh, ov), roofMat, cx, h + 0.4, cz, 0, alongX ? Math.PI / 2 : 0, 0);

    // слуховые окна на скате к площади
    const dormers = Math.max(1, Math.round(len / 7));
    const eave = dep / 2 + ov;
    const uF = dep / 2 - 1.0;
    const dormerBase = h + 0.4 + rh * (1 - uF / eave) - 0.25;
    for (let k = 0; k < dormers; k++) {
      const a = -len / 2 + (len * (k + 0.5)) / dormers;
      putBox(1.9, 1.7, 1.8, wallMat, a, dormerBase + 0.85, uF - 0.9);
      const cone = new THREE.ConeGeometry(0.7071, 0.9, 4);
      cone.rotateY(Math.PI / 4);
      stat.add(cone, roofMat, px(a, uF - 0.9), dormerBase + 1.7 + 0.45, pz(a, uF - 0.9), 0, 0, 0, alongX ? 2.4 : 2.3, 1, alongX ? 2.3 : 2.4);
      put(archGeo(0.9, 0.7, 0.1), windowGlass, a, dormerBase + 0.25, uF + 0.03);
      put(archGeo(1.15, 0.8, 0.08), trimWhite, a, dormerBase + 0.2, uF + 0.01);
    }

    // арочные голубые окна с рамой, крестовиной и подоконником
    const cols = Math.max(2, 2 * Math.round(len / 6.8));
    const span = len / cols;
    const wallU = dep / 2;
    for (let f = 0; f < floors; f++) {
      const wy = f * FH + 0.95 * WS;
      for (let c = 0; c < cols; c++) {
        const a = -len / 2 + span * (c + 0.5);
        put(archGeo(1.3 * WS, 1.4 * WS, 0.1), trimWhite, a, wy, wallU + 0.03);
        put(archGeo(1.0 * WS, 1.2 * WS, 0.16), windowGlass, a, wy + 0.1 * WS, wallU + 0.06);
        putBox(0.07, 1.7 * WS, 0.2, trimWhite, a, wy + 0.95 * WS, wallU + 0.08);
        putBox(1.0 * WS, 0.07, 0.2, trimWhite, a, wy + 1.1 * WS, wallU + 0.08);
        putBox(1.5 * WS, 0.14, 0.3, trimWhite, a, wy - 0.06, wallU + 0.14);
      }
    }
    // деревянные пилястры между колоннами окон (кроме центра — там дверь)
    for (let c = 0; c <= cols; c++) {
      const a = -len / 2 + span * c;
      if (Math.abs(a) < 0.1) continue;
      putBox(0.3, h, 0.2, timber, a, h / 2, wallU + 0.04);
    }
    // арочная дверь по центру с крыльцом
    put(archGeo(2.1, 1.8, 0.12), trimWhite, 0, 0, wallU + 0.03);
    put(archGeo(1.7, 1.6, 0.18), doorMat, 0, 0, wallU + 0.06);
    putBox(2.6, 0.18, 0.9, stone, 0, 0.09, wallU + 0.45);
  };

  // северный и южный ряды (стены к площади/улицам), чередуем 3 цвета кирпича
  for (const x of [-40, -24, -8, 8, 24, 40]) {
    building(x, 44, 16, 10, '-z');
    building(x, -44, 16, 10, '+z');
  }
  // западные здания за сценой Summon (лицом к +X), тёмный кирпич
  building(-45.5, -7, 14, 9, '+x', 3, 5);
  building(-45.5, 7, 14, 9, '+x', 3, 5);
  // восточное большое здание между туннелями (лицом к площади) + крытая деревянная веранда
  building(45.25, 0, 28, 9.5, '-x', 3, 5);
  const porchX0 = PLAZA_X1;
  const porchX1 = 40.5;
  block(porchX0, porchX1, -13.5, 13.5, 0, 0.2, wood);
  for (let z = -13; z <= 13; z += 4.333) {
    stat.add(box(0.3, 3.4, 0.3), timber, porchX0 + 0.3, 0.2 + 1.7, z);
    addCollider(porchX0 + 0.3, z, 0.3, 0.3, 0.2, 3.6);
  }
  stat.add(box(0.4, 0.3, 27.4), timber, porchX0 + 0.3, 3.75, 0);
  stat.add(box(3.7, 0.2, 27.8), stdMat(0x8b4a2b, 0, 0.8), (porchX0 + porchX1) / 2 + 0.05, 4.2, 0, 0, 0, 0.14);

  // ═════════════ сцена Summon, табло, Leaderboard, контейнеры, порталы ═════════════
  const stageMat = stdMat(0x1b2030, 0.65, 0.4);
  const wallMetal = stdMat(0x1e2433, 0.6, 0.45);
  const speakerMat = stdMat(0x101420, 0.6, 0.4);
  const tealGlow = glowMat(0x3fe6ff, 2.2);

  /** Плоское светящееся кольцо-триггер на полу; регистрирует зону. */
  const addZone = (zone: LobbyZone, color: number, ringR: number): void => {
    zones.push(zone);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.09, 8, 64), glowMat(color, 1.5));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(zone.x, zone.y + 0.05, zone.z);
    root.add(ring);
    rings.push({ mesh: ring, id: zone.id, s: 1 });
  };

  /** Светящийся полупрозрачный круг на полу (пульсирует в update). */
  const floorDisc = (x: number, y: number, z: number, r: number, color: number): void => {
    const mat = new THREE.MeshStandardNodeMaterial({
      color,
      emissive: color,
      emissiveIntensity: 1,
      transparent: true,
      opacity: 0.65,
      roughness: 0.4,
      metalness: 0,
      depthWrite: false,
    });
    ownMats.push(mat);
    pulses.push({ mat, base: 1, amp: 0.12, phase: pulses.length * 1.3 });
    const geo = new THREE.CircleGeometry(r, 48);
    geo.rotateX(-Math.PI / 2);
    const disc = new THREE.Mesh(geo, mat);
    disc.position.set(x, y + 0.035, z);
    root.add(disc);
  };

  /** Наклонённый билборд с неоновой рамкой: центр (x, y, z), поворот rotY, наклон tilt (вперёд-вниз). */
  const makeBoard = (
    tex: THREE.CanvasTexture,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    rotY: number,
    tilt: number,
    neon: number,
  ): void => {
    textures.push(tex);
    const mat = new THREE.MeshBasicNodeMaterial({ map: tex, toneMapped: false });
    ownMats.push(mat);
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.set(tilt, rotY, 0, 'YXZ');
    grp.add(new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat));
    const gb = new GeoBatch();
    gb.add(box(w + 0.8, h + 0.8, 0.3), stdMat(0x1a1030, 0.3, 0.6), 0, 0, -0.19);
    const frameGlow = glowMat(neon, 1.8);
    gb.add(box(w + 0.6, 0.2, 0.2), frameGlow, 0, h / 2 + 0.2, 0.04);
    gb.add(box(w + 0.6, 0.2, 0.2), frameGlow, 0, -h / 2 - 0.2, 0.04);
    gb.add(box(0.2, h + 0.6, 0.2), frameGlow, -w / 2 - 0.2, 0, 0.04);
    gb.add(box(0.2, h + 0.6, 0.2), frameGlow, w / 2 + 0.2, 0, 0.04);
    gb.build(grp, true, false);
    root.add(grp);
  };

  // ───── полукруглая сцена (дуга на запад, плоский фронт на X = -32) ─────
  const stageShape = new THREE.Shape();
  stageShape.moveTo(0, -STAGE_R);
  stageShape.absarc(0, 0, STAGE_R, -Math.PI / 2, -Math.PI * 1.5, true);
  stageShape.lineTo(0, -STAGE_R);
  const stageGeo = new THREE.ExtrudeGeometry(stageShape, { depth: STAGE_H, bevelEnabled: false, curveSegments: 32, steps: 1 });
  stageGeo.rotateX(-Math.PI / 2);
  stat.add(stageGeo, stageMat, STAGE_CX, 0, 0);
  // коллайдеры полукруга: полосы шириной 1 по X
  for (let i = 0; i < STAGE_R; i++) {
    const halfD = Math.sqrt(STAGE_R * STAGE_R - (i + 0.5) * (i + 0.5));
    addCollider(STAGE_CX - i - 0.5, 0, 1, halfD * 2, 0, STAGE_H);
  }
  // заполнение зазора между дугой и задней стеной под аркой
  block(-38.6, -37, -3.5, 3.5, 0, STAGE_H, stageMat);
  // неоновая кромка по дуге сцены
  const arcGlow = new THREE.TorusGeometry(STAGE_R - 0.12, 0.05, 6, 32, Math.PI);
  arcGlow.rotateZ(Math.PI / 2);
  arcGlow.rotateX(-Math.PI / 2);
  stat.add(arcGlow, tealGlow, STAGE_CX, STAGE_H + 0.03, 0);

  // лестница на восток: 5 ступеней по 0.24 с широкими голубыми неоновыми полосами
  for (let i = 0; i < 5; i++) {
    const x1 = STAGE_CX + 5 - i;
    const top = 0.24 * (i + 1);
    block(x1 - 1, x1, -4.5, 4.5, 0, top, stageMat);
    stat.add(box(0.3, 0.05, 8.6), tealGlow, x1 - 0.5, top + 0.025, 0);
  }
  // вертикальные голубые потоки по бокам сцены (пульсируют)
  for (const sz of [-1, 1]) {
    const flowMat = new THREE.MeshStandardNodeMaterial({
      color: 0x3fe6ff,
      emissive: 0x3fe6ff,
      emissiveIntensity: 1.6,
      transparent: true,
      opacity: 0.32,
      roughness: 0.4,
      metalness: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    ownMats.push(flowMat);
    pulses.push({ mat: flowMat, base: 1.6, amp: 0.5, phase: pulses.length * 1.7 });
    const flow = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 8), flowMat);
    flow.position.set(-37.6, 4.3, sz * 8.6);
    flow.rotation.y = Math.PI / 2;
    root.add(flow);
  }

  // круг входа на сцене
  floorDisc(SUMMON_X, STAGE_H, 0, 2.2, TEAL);
  addZone({ id: 'summon', kind: 'summon', title: 'Summon!', x: SUMMON_X, y: STAGE_H, z: 0, r: 2.6 }, TEAL, 2.4);

  // задняя стена-декорация (9) и корпус табло над ней
  block(-40.4, -38.6, -6.5, 6.5, 0, 9, wallMetal);
  block(-40.4, -38.6, -6.5, 6.5, 9, 15.1, wallMetal, false);
  for (const wy of [7.6, 8.7]) stat.add(box(0.1, 0.08, 13), tealGlow, -38.55, wy, 0);
  // сплошная тёмно-металлическая панель по центру стены (под надпись Summon) с тонким бирюзовым кантом
  stat.add(box(0.06, 5.4, 7.4), stdMat(0x131a28, 0.7, 0.4), -38.58, 4.2, 0);
  for (const zz of [-3.7, 3.7]) stat.add(box(0.08, 5.4, 0.08), tealGlow, -38.54, 4.2, zz);
  for (const py of [1.5, 6.9]) stat.add(box(0.08, 0.08, 7.4), tealGlow, -38.54, py, 0);

  // сабвуферы по бокам: объёмные тёмные корпуса, конусы динамиков, светящийся кант пульсирует в такт
  for (const sz of [-1, 1]) {
    const cz = sz * 4.9;
    const swH = 7.2;
    block(-39.0, -37.4, cz - 1.55, cz + 1.55, 0, swH, speakerMat);
    for (const ez of [-1.55, 1.55]) stat.add(box(0.08, swH, 0.1), tealGlow, -37.38, swH / 2, cz + ez);
    stat.add(box(0.08, 0.1, 3.2), tealGlow, -37.38, swH, cz);
    for (const [fy, fr] of [
      [2.4, 1.05],
      [4.9, 0.8],
    ] as Array<[number, number]>) {
      // конус динамика: узкий конец утоплен в корпус, широкий смотрит на площадь
      stat.add(cyl(fr * 0.45, fr * 0.92, 0.35, 8), stageMat, -37.5, fy, cz, 0, 0, Math.PI / 2);
      stat.add(new THREE.SphereGeometry(fr * 0.28, 10, 8), pole, -37.36, fy, cz);
      const rimGeo = new THREE.TorusGeometry(fr, 0.07, 6, 8);
      rimGeo.rotateZ(Math.PI / 8);
      rimGeo.rotateY(Math.PI / 2);
      const rim = new THREE.Mesh(rimGeo, tealGlow);
      rim.position.set(-37.33, fy, cz);
      root.add(rim);
      woofers.push(rim);
    }
  }

  // боковые прожекторы: камера-прожектор на штанге, нацелена на круг входа
  const lensGlow = glowMat(0xfff4c8, 2.4);
  for (const sz of [-1, 1]) {
    const lx = -33.5;
    const lz = sz * 7;
    stat.add(cyl(0.1, 0.14, 5.2, 8), pole, lx, 2.6, lz);
    addCollider(lx, lz, 0.4, 0.4, 0, 5.2);
    stat.add(box(0.5, 0.3, 0.5), pole, lx, 5.25, lz);
    const yaw = Math.atan2(SUMMON_X - lx, -lz);
    stat.add(box(0.7, 0.7, 1.3), stageMat, lx, 5.6, lz, 0.5, yaw, 0);
    const lens = cyl(0.32, 0.32, 0.12, 12);
    lens.rotateX(Math.PI / 2);
    lens.translate(0, 0, 0.68);
    stat.add(lens, lensGlow, lx, 5.6, lz, 0.5, yaw, 0);
  }

  // две светлые камеры-прожектора по верхним углам экрана (на гребне задней стены)
  const camWhite = stdMat(0xd7dbe6, 0.4, 0.4);
  for (const sz of [-1, 1]) {
    const cz = sz * 6.4;
    const cy = 15.1;
    stat.add(cyl(0.16, 0.22, 0.8, 8), pole, -39.2, cy + 0.4, cz);
    const yaw = Math.PI / 2 + sz * 0.4;
    stat.add(box(0.9, 0.8, 1.5), camWhite, -39.0, cy + 1.1, cz, 0.35, yaw, 0);
    stat.add(box(0.5, 0.25, 0.7), camWhite, -39.0, cy + 1.7, cz, 0.35, yaw, 0);
    const camLens = cyl(0.34, 0.34, 0.12, 12);
    camLens.rotateX(Math.PI / 2);
    camLens.translate(0, 0, 0.78);
    stat.add(camLens, lensGlow, -39.0, cy + 1.1, cz, 0.35, yaw, 0);
  }

  // факелы у лестницы
  const flameGeo = new THREE.ConeGeometry(0.3, 0.95, 8);
  const flameMat = glowMat(0xff8a1f, 3);
  for (const sz of [-1, 1]) {
    const tz = sz * 5.4;
    stat.add(cyl(0.08, 0.1, 2.4, 8), pole, -30.4, 1.2, tz);
    stat.add(cyl(0.24, 0.12, 0.3, 10), pole, -30.4, 2.55, tz);
    addCollider(-30.4, tz, 0.3, 0.3, 0, 2.7);
    const fl = new THREE.Mesh(flameGeo, flameMat);
    fl.position.set(-30.4, 3.1, tz);
    root.add(fl);
    flames.push(fl);
  }

  // два больших зелёных мусорных контейнера слева и справа от сцены
  const containerMat = stdMat(0x1f9d3a, 0.2, 0.6);
  const containerRib = stdMat(0x178030, 0.2, 0.7);
  const containerLid = stdMat(0x14281b, 0.3, 0.6);
  for (const sz of [-1, 1]) {
    const cz = sz * 9.5;
    block(-34.5 - 2.1, -34.5 + 2.1, cz - 1.0, cz + 1.0, 0, 1.7, containerMat);
    stat.add(box(4.3, 0.12, 2.1), containerLid, -34.5, 1.76, cz);
    for (let k = -3; k <= 3; k++) stat.add(box(0.12, 1.5, 2.04), containerRib, -34.5 + k * 0.55, 0.85, cz);
  }

  // ───── табло Summon (живое): один canvas, перерисовка раз в секунду ─────
  const boardCv = document.createElement('canvas');
  boardCv.width = 1152;
  boardCv.height = 624;
  const boardG = boardCv.getContext('2d');
  const boardTex = new THREE.CanvasTexture(boardCv);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  boardTex.anisotropy = 4;
  // крупная надпись «Summon» + таймер над сценой (на тёмной панели стены)
  const titleCv = document.createElement('canvas');
  titleCv.width = 1024;
  titleCv.height = 320;
  const titleG = titleCv.getContext('2d');
  const titleTex = new THREE.CanvasTexture(titleCv);
  titleTex.colorSpace = THREE.SRGBColorSpace;
  titleTex.anisotropy = 4;
  textures.push(titleTex);
  const titleMat = new THREE.MeshBasicNodeMaterial({ map: titleTex, transparent: true, depthWrite: false, toneMapped: false });
  ownMats.push(titleMat);
  const titlePlane = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 2.25), titleMat);
  titlePlane.position.set(-38.5, 4.6, 0);
  titlePlane.rotation.y = Math.PI / 2;
  root.add(titlePlane);
  const redrawBoard = (): void => {
    const stock = getSummonStock(Date.now());
    if (boardG) {
      drawSummonBoard(boardG, boardCv.width, boardCv.height, stock);
      boardTex.needsUpdate = true;
    }
    if (titleG) {
      drawSummonTitle(titleG, titleCv.width, titleCv.height, stock.resetInSec);
      titleTex.needsUpdate = true;
    }
  };
  redrawBoard();
  makeBoard(boardTex, 12, 6.5, -38.45, 11.4, 0, Math.PI / 2, 0, TEAL);

  // ───── билборд Top Wins Leaderboard: на двух опорах, смотрит на площадь (юго-восток) ─────
  const LB_X = -34.5;
  const LB_Z = 12.5;
  const lbYaw = (Math.PI * 3) / 4;
  makeBoard(leaderboardTexture(), 9, 7, LB_X, 6.6, LB_Z, lbYaw, 0.2, 0x4aa3ff);
  for (const side of [-1, 1]) {
    const lbx = LB_X + Math.cos(lbYaw) * side * 3.3 - Math.sin(lbYaw) * 0.5;
    const lbz = LB_Z - Math.sin(lbYaw) * side * 3.3 - Math.cos(lbYaw) * 0.5;
    stat.add(cyl(0.2, 0.26, 4.8, 8), pole, lbx, 2.4, lbz);
    addCollider(lbx, lbz, 0.6, 0.6, 0, 4.8);
  }

  // ───── порталы AFK World и Trading Plaza на клумбах у внутренних углов площади ─────
  const portalMetal = stdMat(0x59607a, 0.7, 0.4);
  const BED_TOP_Y = 0.42;
  const RING_R = 2;
  const RING_CY = 3;
  const makePortal = (
    id: string,
    kind: ZoneKind,
    title: string,
    sub: string,
    ringX: number,
    ringZ: number,
    discX: number,
    discZ: number,
    color: number,
    css: string,
    withExit: boolean,
  ): void => {
    // кольцо смотрит от клумбы на круг у пола (угол 45° к центру площади)
    const yaw = Math.atan2(discX - ringX, discZ - ringZ);
    // опора-постамент + восьмиугольное кольцо (8 сегментов, плоское основание)
    stat.add(cyl(1.2, 1.4, 0.5, 8), portalMetal, ringX, BED_TOP_Y + 0.25, ringZ);
    addCollider(ringX, ringZ, 2.4, 2.4, BED_TOP_Y, BED_TOP_Y + 0.5);
    const ringGeo = new THREE.TorusGeometry(RING_R, 0.28, 6, 8);
    ringGeo.rotateZ(Math.PI / 8);
    stat.add(ringGeo, portalMetal, ringX, RING_CY, ringZ, 0, yaw, 0);
    const innerRim = new THREE.TorusGeometry(RING_R - 0.3, 0.05, 6, 8);
    innerRim.rotateZ(Math.PI / 8);
    stat.add(innerRim, glowMat(color, 2.4), ringX, RING_CY, ringZ, 0, yaw, 0);

    // внутреннее свечение: полупрозрачный восьмиугольник и два вращающихся контура
    const pmat = new THREE.MeshStandardNodeMaterial({
      color,
      emissive: color,
      emissiveIntensity: 1.8,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      roughness: 0.3,
      metalness: 0,
      depthWrite: false,
    });
    ownMats.push(pmat);
    pulses.push({ mat: pmat, base: 1.6, amp: 0.6, phase: pulses.length * 1.7 });
    const fillGeo = new THREE.CircleGeometry(RING_R - 0.4, 8);
    fillGeo.rotateZ(Math.PI / 8);
    const fill = new THREE.Mesh(fillGeo, pmat);
    fill.rotation.set(0, yaw, 0, 'YXZ');
    fill.position.set(ringX, RING_CY, ringZ);
    root.add(fill);
    for (const [rad, dir] of [
      [RING_R - 0.55, 1],
      [RING_R - 1.0, -1],
    ] as Array<[number, number]>) {
      const sp = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.05, 6, 8), glowMat(0xffffff, 2.2));
      sp.rotation.set(0, yaw, 0, 'YXZ');
      sp.position.set(ringX, RING_CY, ringZ);
      root.add(sp);
      spinners.push({ mesh: sp, dir });
    }

    // табличка НАД верхушкой кольца, повёрнута к центру площади
    const toX = MON_X - discX;
    const toZ = -discZ;
    const tex = signTexture(title, css, sub);
    textures.push(tex);
    const smat = new THREE.MeshBasicNodeMaterial({ map: tex, toneMapped: false });
    ownMats.push(smat);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.4), smat);
    sign.rotation.y = Math.atan2(toX, toZ);
    const ringTop = RING_CY + RING_R + 0.28;
    sign.position.set(ringX, ringTop + 0.4 + 0.7, ringZ);
    root.add(sign);
    stat.add(box(0.22, 0.4, 0.22), portalMetal, ringX, ringTop + 0.2, ringZ);

    // круг на полу (свободен от коллайдеров) и зона-триггер
    floorDisc(discX, 0, discZ, 3.6, color);
    const len = Math.hypot(toX, toZ);
    addZone(
      {
        id,
        kind,
        title,
        x: discX,
        y: 0,
        z: discZ,
        r: 3.2,
        exit: withExit ? { x: discX + (toX / len) * 5, z: discZ + (toZ / len) * 5, heading: Math.atan2(toX, toZ) } : undefined,
      },
      color,
      3.3,
    );
  };
  makePortal('afk', 'afk', 'AFK World', 'Stand in AFK for Free Coins!', -19, 10.8, -13, 4.2, 0x19c8ff, '#4fd8ff', true);
  makePortal('trading', 'trading', 'Trading Plaza', '50 Players', 31, 10.8, 25, 4.2, 0xffd02a, '#ffd02a', false);

  // ═════════════ 24 кабинки карт (6 блоков по 4), фасады и билборды ═════════════
  const POD_SIZE = 5.6;
  const POD_BASE = 0.18; // верх внешнего тротуара
  const POD_TOP = POD_BASE + 0.3;
  const POD_Z = 30;
  const POD_OFFSETS = [-9.3, -3.1, 3.1, 9.3]; // шаг 6.2 между кабинками блока
  const FACADE_H = 3.4;
  const FACADE_Z0 = 33.8;
  const FACADE_Z1 = 35.8;
  const FACADE_HW = 12.8;
  const BOARD_W = 11;
  const BOARD_H = 6;
  const BOARD_Y = 9.2;
  const BOARD_Z = 32.4;
  const POST_Z = 33.4;
  const POST_H = 9.3;
  const ARC_R = 2.4;

  const podGreen = glowMat(0x39ff5a, 2.2);
  const podRed = glowMat(0xff2a2a, 2.4);
  const podMat = stdMat(0xb4b7c8, 0.05, 0.85);
  const soilMat = stdMat(0x3b2a22, 0, 0.95);
  const bushMat = stdMat(0x2f8f3a, 0, 0.85);
  const bushGeo = new THREE.SphereGeometry(0.5, 8, 6);
  const podMatEndless = stdMat(0x6b3a40, 0.1, 0.8);
  const beamMat = stdMat(0x3a4058, 0.5, 0.5);
  const sandMat = stdMat(0xd9c488, 0, 0.95);
  const sandDark = stdMat(0xb99a5a, 0, 0.95);
  const cactusMat = stdMat(0x3f8f3a, 0, 0.8);
  const steelMat = stdMat(0x3a3f50, 0.6, 0.45);
  const hazardYellow = stdMat(0xe8c020, 0.1, 0.6);
  const labWall = stdMat(0x2b3547, 0.45, 0.65);
  const dkRed = stdMat(0x140609, 0.3, 0.7);
  const spikeMat = stdMat(0x7a0f1c, 0.3, 0.6);
  const pinkStrip = stdMat(0xe65a78, 0.1, 0.6);
  const blueNeon = glowMat(0x2fa8ff, 2);
  const redNeon = glowMat(0xff3b2a, 1.8);
  const labPanelDark = stdMat(0x3a4a66, 0.5, 0.55);
  const labNeon = glowMat(0x5fd6ee, 0.8);
  const endlessNeon = glowMat(0xff2233, 1.8);
  const podLabelGeo = new THREE.PlaneGeometry(4.4, 2.2);

  const BLOCKS: BlockSpec[] = [
    // южная улица (Z = -30, кабинки смотрят на +Z), с запада на восток
    {
      key: 'desert',
      title: 'Desert',
      cx: -31,
      sz: -1,
      kind: 'soon',
      soonTitle: 'Desert',
      theme: 'desert',
      board: closedBoardTexture('desert', 'Desert', '#fff1b0'),
      neon: 0xffc84a,
    },
    {
      key: 'toilet_city',
      title: 'Toilet City',
      cx: 0,
      sz: -1,
      kind: 'match',
      mapId: 'toilet_city',
      theme: 'city',
      board: mapBoardTexture('toilet_city', '#ff7aa8', 'TOILET CITY DEFENSE'),
      neon: 0xff7aa8,
    },
    {
      key: 'cameraman_hq',
      title: 'Cameraman HQ',
      cx: 31,
      sz: -1,
      kind: 'match',
      mapId: 'cameraman_hq',
      theme: 'cameraman',
      board: mapBoardTexture('cameraman_hq', '#3fc2ff', 'CAMERAMAN HQ SIEGE'),
      neon: 0x2fa8ff,
    },
    // северная улица (Z = +30, кабинки смотрят на -Z), с запада на восток
    {
      key: 'toilet_hq',
      title: 'Toilet HQ',
      cx: -31,
      sz: 1,
      kind: 'soon',
      soonTitle: 'Toilet HQ',
      theme: 'hq',
      board: closedBoardTexture('hq', 'Toilet HQ', '#ffb199'),
      neon: 0xff3b2a,
    },
    {
      key: 'toilet_lab',
      title: 'Toilet Lab',
      cx: 0,
      sz: 1,
      kind: 'soon',
      soonTitle: 'Toilet Lab',
      theme: 'lab',
      board: closedBoardTexture('lab', 'Toilet Lab', '#b8f0ff'),
      neon: 0x7fe8ff,
    },
    {
      key: 'endless',
      title: 'Endless',
      cx: 31,
      sz: 1,
      kind: 'match',
      endless: true,
      theme: 'endless',
      board: endlessBoardTexture(),
      neon: 0xff2233,
    },
  ];

  /** Квадратная рамка из 4 брусков с центром (x, z), полуразмером hw и толщиной t. */
  const squareRing = (b: GeoBatch, mat: THREE.Material, x: number, y: number, z: number, hw: number, t: number, hh: number): void => {
    b.add(box(hw * 2, hh, t), mat, x, y, z - hw + t / 2);
    b.add(box(hw * 2, hh, t), mat, x, y, z + hw - t / 2);
    b.add(box(t, hh, hw * 2 - t * 2), mat, x - hw + t / 2, y, z);
    b.add(box(t, hh, hw * 2 - t * 2), mat, x + hw - t / 2, y, z);
  };

  /** Одна кабинка: подиум с коллайдером, рамка (свой Mesh), табличка с собственной CanvasTexture и зона. */
  const makePod = (spec: BlockSpec, index: number, x: number): void => {
    const z = spec.sz * POD_Z;
    const fwd = -spec.sz; // сторона к площади
    const endless = spec.endless === true;
    stat.add(box(POD_SIZE, 0.3, POD_SIZE), endless ? podMatEndless : podMat, x, POD_BASE + 0.15, z);
    addCollider(x, z, POD_SIZE, POD_SIZE, POD_BASE, POD_TOP);
    // земля внутри окантовки и кусты по углам
    stat.add(box(POD_SIZE - 0.7, 0.08, POD_SIZE - 0.7), soilMat, x, POD_TOP - 0.01, z);
    for (const [bx, bz] of [[-1.7, -1.7], [1.7, -1.7], [-1.7, 1.7], [1.7, 1.7], [0, 1.9 * -fwd]] as Array<[number, number]>) {
      const bs = 0.8 + hash(index * 7 + bx * 3 + bz) * 0.5;
      stat.add(bushGeo, bushMat, x + bx, POD_TOP + 0.2, z + bz, 0, 0, 0, bs, bs * 0.8, bs);
    }

    const fb = new GeoBatch();
    squareRing(fb, podGreen, x, POD_TOP + 0.04, z, 2.65, 0.1, 0.05);
    const frame = fb.build(root, false, false)[0];

    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = 256;
    const g = cv.getContext('2d');
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    textures.push(tex);
    const lmat = new THREE.MeshBasicNodeMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
    ownMats.push(lmat);
    const label = new THREE.Mesh(podLabelGeo, lmat);
    label.position.set(x, POD_TOP + 3.2, z - fwd * 2.2);
    label.rotation.y = fwd > 0 ? 0 : Math.PI;
    root.add(label);

    const id = `${spec.key}_${index}`;
    const title = spec.title;
    const pod: Pod = { frame, tex, g, cv, title, endless, cd: -1, pl: 0 };
    if (g) drawPodLabel(g, cv.width, cv.height, title, endless, -1, 0);
    tex.needsUpdate = true;
    pods.push(pod);
    podById.set(id, pod);
    zones.push({
      id,
      kind: spec.kind,
      title,
      x,
      y: POD_TOP,
      z,
      r: 2.3,
      mapId: spec.mapId,
      endless: spec.endless,
      soonTitle: spec.soonTitle,
      pod: true,
    });
  };

  /** Фасад за кабинками: стенка до |Z| = 35.8 с коллайдером и оформлением по теме. */
  const makeFacade = (spec: BlockSpec): void => {
    const { cx, sz } = spec;
    const z0 = sz > 0 ? FACADE_Z0 : -FACADE_Z1;
    const z1 = sz > 0 ? FACADE_Z1 : -FACADE_Z0;
    const zf = sz * FACADE_Z0; // лицевая плоскость, обращённая к кабинкам
    const zc = sz * ((FACADE_Z0 + FACADE_Z1) / 2);
    const x0 = cx - FACADE_HW;
    const x1 = cx + FACADE_HW;
    /** Плоская накладка на лицевую плоскость фасада. */
    const strip = (w: number, h: number, px: number, py: number, mat: THREE.Material): void => {
      stat.add(box(w, h, 0.08), mat, px, py, zf - sz * 0.04);
    };
    const top = POD_BASE + FACADE_H;
    switch (spec.theme) {
      case 'cameraman': {
        tblock(x0, x1, z0, z1, POD_BASE, top, texMat(brickTexture(214, 58, 34), 0.85), 1 / 2.4);
        strip(FACADE_HW * 2, 0.14, cx, POD_BASE + 0.9, blueNeon);
        strip(FACADE_HW * 2, 0.14, cx, top - 0.3, blueNeon);
        for (let i = -2; i <= 2; i++) strip(0.14, FACADE_H, cx + i * 6.4, POD_BASE + FACADE_H / 2, blueNeon);
        for (const i of [-1, 0, 1]) shelf(cx + i * 8.2, sz * 35, top);
        crateStack(cx - 10.6, sz * 34.9, 2, top);
        crateStack(cx + 10.6, sz * 34.9, 3, top);
        break;
      }
      case 'city': {
        tblock(x0, x1, z0, z1, POD_BASE, top, texMat(brickTexture(232, 20, 50), 0.88), 1 / 2.4);
        for (let i = -3; i <= 3; i++) strip(1.5, 1.3, cx + i * 3.2, POD_BASE + 2.0, windowGlass);
        strip(FACADE_HW * 2 + 0.2, 0.3, cx, top - 0.45, pinkStrip);
        stat.add(box(FACADE_HW * 2 + 0.3, 0.2, 2.3), trimWhite, cx, top + 0.1, zc);
        for (const ax of [-8, 7]) stat.add(box(2, 1, 1.6), steelMat, cx + ax, top + 0.7, zc);
        break;
      }
      case 'desert': {
        tblock(x0, x1, z0, z1, POD_BASE, top, sandMat, 1 / 2.4);
        strip(FACADE_HW * 2 + 0.2, 0.5, cx, POD_BASE + 1.0, sandDark);
        strip(FACADE_HW * 2 + 0.2, 0.3, cx, top - 0.3, sandDark);
        for (const ax of [-9, 1.5, 9.5]) {
          const px = cx + ax;
          const pz = sz * 35;
          stat.add(cyl(0.28, 0.32, 2.2, 8), cactusMat, px, top + 1.1, pz);
          for (const side of [-1, 1]) {
            stat.add(box(0.55, 0.22, 0.22), cactusMat, px + side * 0.5, top + 1.2, pz);
            stat.add(cyl(0.2, 0.2, 0.95, 8), cactusMat, px + side * 0.78, top + 1.65, pz);
          }
        }
        stat.add(box(1.6, 0.9, 1.3), sandDark, cx - 4, top + 0.45, zc);
        stat.add(box(1.2, 0.6, 1.0), sandDark, cx + 5.4, top + 0.3, zc);
        break;
      }
      case 'hq': {
        tblock(x0, x1, z0, z1, POD_BASE, top, texMat(brickTexture(6, 62, 30), 0.85), 1 / 2.4);
        for (let i = -3; i <= 3; i++) stat.add(box(0.4, FACADE_H, 0.18), steelMat, cx + i * 4.2, POD_BASE + FACADE_H / 2, zf - sz * 0.09);
        for (let k = 0; k < 16; k++) strip(0.8, 0.5, x0 + 0.8 + k * 1.6, POD_BASE + 0.45, hazardYellow);
        strip(FACADE_HW * 2, 0.14, cx, top - 0.3, redNeon);
        for (const ax of [-8.5, 0, 8.5]) stat.add(box(2.2, 1.2, 1.6), steelMat, cx + ax, top + 0.6, zc);
        for (const ax of [-5, 5]) stat.add(cyl(0.5, 0.5, 2.4, 10), steelMat, cx + ax, top + 1.2, zc);
        break;
      }
      case 'lab': {
        block(x0, x1, z0, z1, POD_BASE, top, labWall);
        strip(FACADE_HW * 2 - 2, 0.9, cx, POD_BASE + 2.0, labPanelDark);
        for (let i = -4; i <= 4; i++) strip(0.12, 1.0, cx + i * 2.6, POD_BASE + 2.0, steelMat);
        strip(FACADE_HW * 2, 0.07, cx, top - 0.12, labNeon);
        strip(FACADE_HW * 2, 0.07, cx, POD_BASE + 0.4, labNeon);
        strip(FACADE_HW * 2 - 2, 0.05, cx, POD_BASE + 2.5, labNeon);
        for (const ax of [-7, 6]) stat.add(box(2.4, 1.0, 1.4), labWall, cx + ax, top + 0.5, zc);
        stat.add(cyl(0.06, 0.06, 2.6, 6), steelMat, cx, top + 1.3, zc);
        break;
      }
      case 'endless': {
        block(x0, x1, z0, z1, POD_BASE, top, dkRed);
        for (let i = -4; i <= 4; i++) strip(0.14, FACADE_H, cx + i * 3.2, POD_BASE + FACADE_H / 2, endlessNeon);
        strip(FACADE_HW * 2, 0.14, cx, top - 0.25, endlessNeon);
        for (let k = 0; k < 16; k++) stat.add(new THREE.ConeGeometry(0.25, 0.9, 4), spikeMat, x0 + 0.8 + k * 1.6, top + 0.45, zc);
        break;
      }
    }
  };

  /** Билборд блока на изогнутой балке (две опоры с дугами), наклон 0.2, смотрит на площадь. */
  const makeBoardRig = (spec: BlockSpec): void => {
    const { cx, sz } = spec;
    const fwd = -sz;
    const zb = sz * BOARD_Z;
    const zp = sz * POST_Z;
    makeBoard(spec.board, BOARD_W, BOARD_H, cx, BOARD_Y, zb, fwd > 0 ? 0 : Math.PI, 0.2, spec.neon);
    const barY = POST_H + ARC_R + POD_BASE;
    for (const side of [-1, 1]) {
      const px = cx + side * 6.4;
      stat.add(cyl(0.22, 0.28, POST_H, 8), beamMat, px, POD_BASE + POST_H / 2, zp);
      addCollider(px, zp, 0.6, 0.6, POD_BASE, POD_BASE + POST_H);
      // дуга: левая опора — верхний левый квадрант (поворот на π/2), правая — верхний правый
      const arc = new THREE.TorusGeometry(ARC_R, 0.2, 8, 16, Math.PI / 2);
      if (side < 0) stat.add(arc, beamMat, px + ARC_R, POD_BASE + POST_H, zp, 0, 0, Math.PI / 2);
      else stat.add(arc, beamMat, px - ARC_R, POD_BASE + POST_H, zp);
      // подвесы от балки к верху билборда
      const hx = cx + side * 3;
      stat.add(box(0.3, 0.3, Math.abs(zp - zb) + 0.2), beamMat, hx, barY, (zp + zb) / 2);
      stat.add(box(0.25, 0.8, 0.25), beamMat, hx, barY - 0.4, zb + fwd * 0.35);
    }
    stat.add(box(8, 0.4, 0.4), beamMat, cx, barY, zp);
  };

  /** Заголовок над блоком Endless (череп + название), смотрит на площадь. */
  const endlessHeader = canvasTex(768, 176, (g, w, h) => {
    fitOutlined(g, '☠ Endless ☠', w / 2, h / 2, w - 40, 124, '#ff2f4d', 56);
  }, 1);
  textures.push(endlessHeader);
  const headerMat = new THREE.MeshBasicNodeMaterial({ map: endlessHeader, transparent: true, depthWrite: false, toneMapped: false });
  ownMats.push(headerMat);

  for (const spec of BLOCKS) {
    textures.push(spec.board);
    makeFacade(spec);
    makeBoardRig(spec);
    for (let i = 0; i < 4; i++) makePod(spec, i, spec.cx + POD_OFFSETS[i]);
    if (spec.theme === 'endless') {
      const header = new THREE.Mesh(new THREE.PlaneGeometry(11, 2.5), headerMat);
      header.position.set(spec.cx, BOARD_Y + 5.4, spec.sz * POST_Z);
      header.rotation.y = spec.sz > 0 ? Math.PI : 0;
      root.add(header);
    }
  }

  stat.build(root, true, true);

  // ───── плотность мелочи вдоль улиц: баки, гидранты, урны, скамейки, светофоры, лотки с цветами ─────
  const binMat = stdMat(0x1f8a35, 0.15, 0.65);
  const binLid = stdMat(0x14281b, 0.3, 0.6);
  const hydrantMat = stdMat(0xd22a2a, 0.2, 0.6);
  const urnMat = stdMat(0x2f3445, 0.4, 0.6);
  const benchWood = stdMat(0x9a6a36, 0, 0.85);
  const flowerBoxMat = stdMat(0x6b4423, 0, 0.9);
  const flowerMats = [stdMat(0xff6fa5, 0, 0.8), stdMat(0xffd23a, 0, 0.8), stdMat(0xffffff, 0, 0.8)];
  const flowerGeo = new THREE.SphereGeometry(0.24, 6, 5);
  const lightRed = glowMat(0xff3030, 2.4);
  const lightGreen = glowMat(0x39ff5a, 2.4);
  const lightDim = stdMat(0x5a4a10, 0, 0.8);
  const dumpster = (x: number, z: number, y0: number): void => {
    block(x - 1.5, x + 1.5, z - 0.9, z + 0.9, y0, y0 + 1.6, binMat);
    stat.add(box(3.1, 0.14, 1.9), binLid, x, y0 + 1.67, z);
    for (let k = -2; k <= 2; k++) stat.add(box(0.1, 1.4, 1.94), binLid, x + k * 0.6, y0 + 0.8, z);
  };
  const hydrant = (x: number, z: number, y0: number): void => {
    stat.add(cyl(0.3, 0.34, 1.0, 10), hydrantMat, x, y0 + 0.5, z);
    stat.add(new THREE.SphereGeometry(0.32, 10, 8), hydrantMat, x, y0 + 1.05, z);
    stat.add(box(0.9, 0.2, 0.2), hydrantMat, x, y0 + 0.65, z);
    addCollider(x, z, 0.8, 0.8, y0, y0 + 1.3);
  };
  const urn = (x: number, z: number, y0: number): void => {
    stat.add(cyl(0.42, 0.42, 1.2, 10), urnMat, x, y0 + 0.6, z);
    stat.add(cyl(0.5, 0.5, 0.12, 10), pole, x, y0 + 1.26, z);
    addCollider(x, z, 0.9, 0.9, y0, y0 + 1.3);
  };
  const bench = (x: number, z: number, y0: number, back: number): void => {
    stat.add(box(2.8, 0.14, 0.9), benchWood, x, y0 + 0.8, z);
    stat.add(box(2.8, 0.75, 0.1), benchWood, x, y0 + 1.25, z + back * 0.4);
    for (const lx of [-1.2, 1.2]) stat.add(box(0.14, 0.8, 0.8), pole, x + lx, y0 + 0.4, z);
    addCollider(x, z, 2.8, 0.9, y0, y0 + 1.6);
  };
  /** Светофор: столб на тротуаре, консоль над дорогой, головка (красный на восток, зелёный на запад). */
  const trafficLight = (x: number, sz: number): void => {
    const pz0 = sz * (STREET_IN - 1.5);
    stat.add(cyl(0.14, 0.18, 6.4, 8), pole, x, 0.18 + 3.2, pz0);
    addCollider(x, pz0, 0.4, 0.4, 0.18, 6.6);
    stat.add(box(0.14, 0.14, 4.2), pole, x, 6.3, pz0 + sz * 2.1);
    const hz = pz0 + sz * 3.9;
    stat.add(box(0.55, 1.6, 0.5), pole, x, 5.3, hz);
    for (const side of [-1, 1]) {
      const top = side > 0 ? lightRed : lightDim;
      const bot = side > 0 ? lightDim : lightGreen;
      stat.add(new THREE.SphereGeometry(0.2, 8, 6), top, x + side * 0.3, 5.75, hz);
      stat.add(new THREE.SphereGeometry(0.2, 8, 6), lightDim, x + side * 0.3, 5.3, hz);
      stat.add(new THREE.SphereGeometry(0.2, 8, 6), bot, x + side * 0.3, 4.85, hz);
    }
  };
  for (const sz of [-1, 1]) {
    const zi = sz * 16.6;
    for (const hx of [-29.25, -5.25, 15.75, 29.25]) hydrant(hx, zi, 0.18);
    for (const ux of [-14.25, 3.75, 23.25]) urn(ux, zi, 0.18);
    bench(-1, zi, 0.18, -sz);
    bench(13, zi, 0.18, -sz);
    dumpster(-38.5, sz * 16.9, 0.18);
    dumpster(21, sz * 16.9, 0.18);
    for (const lx of [-9.75, 8.25]) trafficLight(lx, sz);
    // зазоры между фасадами кабинок: баки и ящики
    for (const gx of [-16.9, 16.9]) {
      dumpster(gx, sz * 30, 0.18);
      crateAt(gx, 0.18, sz * 33.2);
      if (gx > 0) crateAt(gx, 0.18 + CRATE, sz * 33.2);
    }
    // лотки с цветами среди ёлок за кабинками
    for (let fx = -42; fx <= 42; fx += 12) {
      stat.add(box(2.4, 0.5, 0.8), flowerBoxMat, fx, 0.38 + 0.25, sz * 37.2);
      for (let k = 0; k < 6; k++) {
        stat.add(flowerGeo, flowerMats[(k + Math.abs(fx)) % 3], fx - 0.95 + k * 0.38, 0.38 + 0.62, sz * 37.2 + (k % 2 ? 0.12 : -0.12));
      }
    }
  }

  // ───── деревья-ёлки: ствол + 3 яруса-пирамиды (InstancedMesh) ─────
  const treeCount = treeSpots.length;
  const trunkMesh = new THREE.InstancedMesh(cyl(0.2, 0.28, 1.2, 8), stdMat(0x6b4423, 0, 0.9), treeCount);
  // [радиус, высота, центр по Y, цвет]
  const TIERS: Array<[number, number, number, number]> = [
    [1.55, 1.9, 1.9, 0x23803a],
    [1.2, 1.7, 2.9, 0x2f9a47],
    [0.85, 1.6, 3.85, 0x3fb257],
  ];
  const tierMeshes = TIERS.map(
    ([r, hh, , col]) => new THREE.InstancedMesh(new THREE.ConeGeometry(r, hh, 6), stdMat(col, 0, 0.8), treeCount),
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const AX_Y = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < treeCount; i++) {
    const [x, z, s, y0] = treeSpots[i];
    q.setFromAxisAngle(AX_Y, hash(i * 3 + 1) * Math.PI * 2);
    sc.set(s, s, s);
    m.compose(p.set(x, y0 + 0.6 * s, z), q, sc);
    trunkMesh.setMatrixAt(i, m);
    for (let k = 0; k < TIERS.length; k++) {
      m.compose(p.set(x, y0 + TIERS[k][2] * s, z), q, sc);
      tierMeshes[k].setMatrixAt(i, m);
    }
  }
  for (const im of [trunkMesh, ...tierMeshes]) {
    im.castShadow = true;
    im.receiveShadow = false;
    im.instanceMatrix.needsUpdate = true;
    root.add(im);
  }

  // ───── столбики: матрицы и коллайдеры ─────
  q.identity();
  sc.set(1, 1, 1);
  let bn = 0;
  for (const sz of [-1, 1]) {
    for (const bx of bollardXs) {
      const bz = sz * bollardZ;
      bollardMesh.setMatrixAt(bn++, m.compose(p.set(bx, 0.18 + BOLLARD_H / 2, bz), q, sc));
      addCollider(bx, bz, BOLLARD_R * 2 + 0.06, BOLLARD_R * 2 + 0.06, 0, BOLLARD_H + 0.18);
    }
  }
  bollardMesh.castShadow = true;
  bollardMesh.instanceMatrix.needsUpdate = true;
  root.add(bollardMesh);

  /** Высота земли: гладкие пандусы на западных концах улиц, остальное — плоско. */
  const heightAt = (x: number, z: number): number => {
    if (x >= RAMP_X0) return 0;
    const az = Math.abs(z);
    if (az < STREET_IN || az > STREET_OUT) return 0;
    return Math.min(RAMP_H, ((RAMP_X0 - x) / RAMP_L) * RAMP_H);
  };

  /** Применить состояние к кабинке: рамка меняется подменой общего материала, текст — только при изменении. */
  const applyPod = (pod: Pod, cd: number, pl: number): void => {
    const wasRed = pod.cd >= 0;
    const isRed = cd >= 0;
    if (wasRed !== isRed) pod.frame.material = isRed ? podRed : podGreen;
    if (pod.cd === cd && pod.pl === pl) return;
    pod.cd = cd;
    pod.pl = pl;
    if (!pod.g) return;
    drawPodLabel(pod.g, pod.cv.width, pod.cv.height, pod.title, pod.endless, cd, pl);
    pod.tex.needsUpdate = true;
  };

  return {
    root,
    heightAt,
    colliders,
    spawn: { x: MON_X, z: -13, heading: 0 },
    bound: BOUND,
    zones,
    setActiveZone(id: string | null): void {
      activeId = id;
    },
    setPodState(zoneId: string | null, countdown?: number, players?: number): void {
      if (zoneId === null) {
        for (let i = 0; i < pods.length; i++) applyPod(pods[i], -1, 0);
        return;
      }
      const pod = podById.get(zoneId);
      if (!pod) return;
      applyPod(pod, countdown === undefined ? -1 : Math.max(0, Math.floor(countdown)), Math.max(0, Math.min(POD_MAX_PLAYERS, Math.floor(players ?? 0))));
    },
    update(dt: number, elapsed: number): void {
      // кольца зон: плавное увеличение активного, пульс и вращение
      const k = Math.min(1, dt * 8);
      for (let i = 0; i < rings.length; i++) {
        const r = rings[i];
        const target = r.id === activeId ? 1.16 : 1;
        r.s += (target - r.s) * k;
        const pulse = 1 + Math.sin(elapsed * 2.4 + i) * 0.035;
        r.mesh.scale.setScalar(r.s * pulse);
        r.mesh.rotation.z += dt * 0.5;
      }
      // мерцание факелов
      for (let i = 0; i < flames.length; i++) {
        const fl = 1 + Math.sin(elapsed * 9 + i * 2.1) * 0.22 + Math.sin(elapsed * 17 + i) * 0.08;
        flames[i].scale.set(1 - (fl - 1) * 0.4, fl, 1 - (fl - 1) * 0.4);
      }
      // удар сабвуферов в ритме
      const beat = 1 + Math.max(0, Math.sin(elapsed * 7.5)) * 0.1;
      for (let i = 0; i < woofers.length; i++) woofers[i].scale.setScalar(beat);
      // пульс кругов и внутренних полей порталов, вращение внутренних контуров
      for (let i = 0; i < pulses.length; i++) {
        const pl = pulses[i];
        pl.mat.emissiveIntensity = pl.base + Math.sin(elapsed * 3 + pl.phase) * pl.amp;
      }
      for (let i = 0; i < spinners.length; i++) spinners[i].mesh.rotation.z += dt * 1.4 * spinners[i].dir;
      // табло Summon: перерисовка существующего canvas раз в секунду
      const sec = Math.floor(elapsed);
      if (sec !== lastSec) {
        lastSec = sec;
        redrawBoard();
      }
    },
    dispose(): void {
      disposeGeometries(root);
      for (const tx of textures) tx.dispose();
      for (const mt of ownMats) mt.dispose();
      trunkMesh.dispose();
      for (const tm of tierMeshes) tm.dispose();
      bollardMesh.dispose();
      root.removeFromParent();
    },
  };
}
