import * as THREE from 'three/webgpu';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';
import type { ColliderBox } from './PlayerController';
import { UNITS, getSummonStock } from '../core/data/units';
import { MAPS } from '../core/data/maps';
import type { SummonStock } from '../core/data/units';
import type { MapId, Rarity } from '../core/types';

/**
 * LobbyMapBuilder — 3D-площадь лобби в масштабе 1:1 с оригиналом (эталон роста H = 2.40).
 *
 * Сетка мира 176 × 176 (X ∈ [-88, 88], Z ∈ [-88, 88], bound 87.0):
 *  - центральная площадь X ∈ [-44, 62], Z ∈ [-24.5, 24.5] с двухступенчатой террасой,
 *    постаментом и золотой статуей Камерамена на унитазе (X = 8, Z = 0);
 *  - внутренние тротуары Z ∈ [±24.5, ±29.5] с бордюрами и оливковыми столбиками по пояс (1.05 ед.);
 *  - две широкие асфальтовые улицы STREET_W = 14.0 (5.83 H), центр Z = ±36.5;
 *  - на западе длинные пологие пандусы (X = -64..-80, подъём до 3.6) с отбойниками Jersey;
 *  - на востоке эстакада (X = 81..88) с двумя широкими туннелями и бетонным парапетом;
 *  - по периметру — панельно-кирпичные здания 4–5 этажей (FH = 5.2, окна 2.6 × 3.6, круглые чердачные окна,
 *    терракотовые и сланцевые крыши) + фахверковое здание на востоке площади;
 *  - на западе — тёмная сцена Summon с двумя колонками, живым табло и Top Wins Leaderboard;
 *  - порталы AFK World и Trading Plaza с массивными тёмными кольцами и прозрачными парящими подписями;
 *  - вдоль внешних тротуаров (Z = ±50.2) — 6 блоков по 4 кабинки-клумбы (7.2 × 7.2) с кустами,
 *    тонким неоновым кантом, прозрачными подписями 0/5 и огромными наклонёнными билбордами (16.5 × 9.0).
 *
 * Вся статика сливается через один вызов stat.build() в самом конце сборки (без невидимых коллайдеров).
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

// ───────────────────────── геометрия мира (H = 2.40) ─────────────────────────

const AREA_X = 176;
const AREA_Z = 176;
const HALF_X = AREA_X / 2; // 88
const HALF_Z = AREA_Z / 2; // 88
const BOUND = 87.0;

const STREET_W = 14.0;
const STREET_IN = 29.5;
const STREET_OUT = STREET_IN + STREET_W; // 43.5
const STREET_Z = STREET_IN + STREET_W / 2; // 36.5

const PLAZA_X0 = -44;
const PLAZA_X1 = 62;
const PLAZA_Z = 24.5;
const MON_X = 8;

const RAMP_X0 = -64;
const RAMP_L = 16;
const RAMP_H = 3.6;

const WALL_X0 = 81;
const WALL_X1 = 88;
const WALL_H = 10.5;
const TUN_HW = STREET_W / 2; // 7.0
const TUN_H = 8.4;

const STAGE_CX = -51;
const STAGE_R = 9.5;
const STAGE_H = 1.6;
const SUMMON_X = -53;
const TEAL = 0x2cd8ff;

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);

// ───────────────────────── процедурные текстуры ─────────────────────────

/** 1 период плитки = 5.2 ед.; кирпич 2×1 клетки из 16 = 0.65 × 0.325 ед. (≈ 0.27 H). */
const PAVE_K = 1 / 5.2;

/** Брусчатка «ёлочкой»: спокойный серо-лавандовый тон с мягкими 1px швами (без жирной сетки). */
function pavingTexture(hue: number, sat: number, light: number, repX: number, repY: number, seamLight = light - 7): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext('2d');
  if (g) {
    const U = 16;
    g.fillStyle = `hsl(${hue + 2}, ${Math.max(5, sat - 2)}%, ${seamLight}%)`;
    g.fillRect(0, 0, 256, 256);
    const brick = (i: number, j: number, w: number, h: number, seed: number): void => {
      const l = light * (0.95 + hash(seed) * 0.10);
      const hh = hue + (hash(seed + 3) - 0.5) * 5;
      for (const ox of [0, -16]) {
        for (const oy of [0, -16]) {
          const x = (i + ox) * U + 0.75;
          const y = (j + oy) * U + 0.75;
          const bw = w * U - 1.5;
          const bh = h * U - 1.5;
          g.fillStyle = `hsl(${hh}, ${sat}%, ${l}%)`;
          g.fillRect(x, y, bw, bh);
          g.fillStyle = 'rgba(255,255,255,0.03)';
          g.fillRect(x, y, bw, 1);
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
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(255,255,255,${0.015 + hash(i + 5) * 0.02})`;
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

/** Асфальт широкой улицы: средне-серо-синий матовый, парные тонкие краевые полосы и тонкий пунктир. */
function asphaltTexture(repX: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = 'hsl(228, 16%, 43%)';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 360; i++) {
      const l = 39 + hash(i + 5) * 8;
      g.fillStyle = `hsla(228, 14%, ${l}%, 0.25)`;
      g.fillRect(hash(i + 1) * 256, hash(i + 77) * 256, 2 + hash(i + 9) * 3, 2);
    }
    g.fillStyle = 'hsl(228, 18%, 68%)';
    g.fillRect(0, 6, 256, 4);
    g.fillRect(0, 15, 256, 3);
    g.fillRect(0, 246, 256, 4);
    g.fillRect(0, 238, 256, 3);
    g.fillRect(0, 126, 44, 4);
    g.fillRect(128, 126, 44, 4);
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
    for (let i = 0; i < 240; i++) {
      g.fillStyle = `rgba(${30 + hash(i) * 35}, ${110 + hash(i + 9) * 70}, 45, 0.28)`;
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

function outlined(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string, align: CanvasTextAlign = 'center'): void {
  g.font = `900 ${size}px system-ui, "Arial Black", Arial, sans-serif`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(5, size * 0.24);
  g.strokeStyle = '#0a0a1a';
  g.strokeText(text, x, y);
  g.fillStyle = fill;
  g.fillText(text, x, y);
}

const BOARD_FONT = (size: number): string => `900 ${size}px system-ui, "Arial Black", Arial, sans-serif`;

function fitSize(g: CanvasRenderingContext2D, text: string, size: number, maxW: number, minSize: number): number {
  let sz = size;
  for (;;) {
    g.font = BOARD_FONT(sz);
    if (g.measureText(text).width + Math.max(5, sz * 0.24) <= maxW || sz <= minSize) return sz;
    sz -= 2;
  }
}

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

/** Прозрачная парящая подпись портала: только жирный текст с чёрной обводкой (без коробки/рамки). */
function signTexture(label: string, color: string, sub?: string): THREE.CanvasTexture {
  return canvasTex(512, 160, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    if (sub) {
      fitOutlined(g, label, w / 2, h * 0.36, w - 36, 70, color, 34);
      fitOutlined(g, sub, w / 2, h * 0.78, w - 36, 32, '#ffffff', 16);
    } else {
      fitOutlined(g, label, w / 2, h * 0.5, w - 36, 74, color, 34);
    }
  }, 1.5);
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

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

function drawSummonBoard(g: CanvasRenderingContext2D, w: number, h: number, stock: SummonStock): void {
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0c0f1d');
  bg.addColorStop(1, '#14192c');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  const pad = 26;
  const gap = 16;
  const footH = 72;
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
    const tx0 = px + 20 + iconD + 20;
    const tw = px + colW - 24 - tx0;
    const tcx = tx0 + tw / 2;
    fitOutlined(g, UNITS[slot.unitId].name, tcx, py + ph * 0.3, tw, Math.round(ph * 0.27), '#ffffff', 16);
    const pct = `${slot.chance}%`;
    outlined(g, pct, tcx, py + ph * 0.72, fitSize(g, pct, Math.round(ph * 0.4), tw, 20), '#fff7c2');
  }
  outlined(g, `Resetting in: ${formatClock(stock.resetInSec)}`, w / 2, h - pad - footH / 2 + 4, 44, '#e6f9ff');
}

function drawSummonTitle(g: CanvasRenderingContext2D, w: number, h: number, resetInSec: number): void {
  g.clearRect(0, 0, w, h);
  g.save();
  g.shadowColor = 'rgba(44, 216, 255, 0.8)';
  g.shadowBlur = 22;
  outlined(g, 'Summon', w / 2, h * 0.38, 190, '#ffffff');
  g.restore();
  outlined(g, `Resetting in: ${formatClock(resetInSec)}`, w / 2, h * 0.83, 62, '#d8f6ff');
}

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
    const place = ['#e8d22a', '#c8d0de', '#ff8a2a'];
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
}

function paintHq(g: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#2a0709');
  sky.addColorStop(0.7, '#8a1c14');
  sky.addColorStop(1, '#c43a1c');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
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
    x += bw + 8;
    i++;
  }
  g.fillStyle = '#220808';
  g.fillRect(0, 400, w, h - 400);
}

function paintLab(g: CanvasRenderingContext2D, w: number, h: number): void {
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0d2233');
  bg.addColorStop(1, '#2c6f8f');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#16384f';
  g.fillRect(0, 392, w, h - 392);
  for (const [cx, r] of [[190, 110], [520, 150], [850, 100]] as Array<[number, number]>) {
    g.fillStyle = '#1d4f6b';
    g.beginPath();
    g.arc(cx, 392, r, Math.PI, 0);
    g.closePath();
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = '#7fe8ff';
    g.stroke();
  }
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
}

function closedBoardTexture(kind: ClosedKind, title: string, accent: string): THREE.CanvasTexture {
  return canvasTex(1024, 512, (g, w, h) => {
    if (kind === 'desert') paintDesert(g, w, h);
    else if (kind === 'hq') paintHq(g, w, h);
    else paintLab(g, w, h);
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

/** Прозрачная парящая подпись над кабинкой: только жирный текст с чёрной обводкой (без тёмной коробки). */
function drawPodLabel(g: CanvasRenderingContext2D, w: number, h: number, title: string, endless: boolean, cd: number, players: number): void {
  g.clearRect(0, 0, w, h);
  const nameColor = endless ? '#ff4a5e' : '#ffffff';
  if (cd < 0) {
    fitOutlined(g, title, w / 2, h * 0.34, w - 40, 82, nameColor, 36);
    outlined(g, `${players}/${POD_MAX_PLAYERS}`, w / 2, h * 0.74, 84, '#f2f4ff');
  } else {
    fitOutlined(g, title, w / 2, h * 0.18, w - 40, 56, nameColor, 28);
    outlined(g, String(cd), w / 2, h * 0.52, 138, '#ffe35a');
    outlined(g, `${players}/${POD_MAX_PLAYERS}`, w / 2, h * 0.86, 56, '#f2f4ff');
  }
}

/** Тёплый матовый кирпич с мягкими швами (без резкого белого раствора). */
function brickTexture(hue: number, sat: number, light: number): THREE.CanvasTexture {
  const tex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = `hsl(${hue}, ${Math.max(8, sat - 18)}%, ${light + 11}%)`;
    g.fillRect(0, 0, w, h);
    const rows = 8;
    const bh = h / rows;
    const bw = 64;
    for (let r = 0; r < rows; r++) {
      const off = r % 2 === 0 ? 0 : bw / 2;
      for (let c = -1; c <= w / bw; c++) {
        const t = hash(r * 17 + c * 5 + hue);
        g.fillStyle = `hsl(${hue + (t - 0.5) * 6}, ${sat}%, ${light + (t - 0.5) * 8}%)`;
        g.fillRect(c * bw + off + 1.5, r * bh + 1.5, bw - 3, bh - 3);
      }
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function roofTexture(hue: number, sat: number, light: number): THREE.CanvasTexture {
  const tex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = `hsl(${hue}, ${sat}%, ${light - 14}%)`;
    g.fillRect(0, 0, w, h);
    const rows = 8;
    const th = h / rows;
    const tw = 64;
    for (let r = 0; r < rows; r++) {
      const off = r % 2 === 0 ? 0 : tw / 2;
      for (let c = -1; c <= w / tw; c++) {
        const t = hash(r * 13 + c * 7 + hue);
        g.fillStyle = `hsl(${hue + (t - 0.5) * 6}, ${sat}%, ${light + (t - 0.5) * 8}%)`;
        roundRect(g, c * tw + off + 2, r * th, tw - 4, th - 1, 9);
        g.fill();
      }
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.22, 0.22);
  return tex;
}

/** Тёплый деревянный ящик без избыточного контраста. */
function crateTexture(): THREE.CanvasTexture {
  return canvasTex(256, 256, (g, w, h) => {
    const planks = 6;
    for (let i = 0; i < planks; i++) {
      g.fillStyle = `hsl(28, 44%, ${46 + hash(i + 40) * 7}%)`;
      g.fillRect(0, (i * h) / planks + 1, w, h / planks - 2);
      g.strokeStyle = 'rgba(70,35,10,0.22)';
      g.lineWidth = 2;
      for (let k = 0; k < 2; k++) {
        const gy = (i * h) / planks + 10 + hash(i * 3 + k) * (h / planks - 20);
        g.beginPath();
        g.moveTo(0, gy);
        g.lineTo(w, gy + (hash(i + k * 9) - 0.5) * 3);
        g.stroke();
      }
    }
    const fr = 24;
    g.fillStyle = '#754925';
    g.fillRect(0, 0, w, fr);
    g.fillRect(0, h - fr, w, fr);
    g.fillRect(0, 0, fr, h);
    g.fillRect(w - fr, 0, fr, h);
    g.save();
    g.translate(w / 2, h / 2);
    g.rotate(Math.atan2(h - fr * 2, w - fr * 2));
    g.fillStyle = '#86532a';
    const len = Math.hypot(w - fr * 2, h - fr * 2);
    g.fillRect(-len / 2, -12, len, 24);
    g.restore();
  });
}

function texBox(w: number, h: number, d: number, k: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const dims: Array<[number, number]> = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * dims[f][0] * k, uv.getY(i) * dims[f][1] * k);
    }
  }
  return g;
}

function archGeo(w: number, h: number, depth: number): THREE.ExtrudeGeometry {
  const r = w / 2;
  const s = new THREE.Shape();
  s.moveTo(-r, 0);
  s.lineTo(r, 0);
  s.lineTo(r, h);
  s.absarc(0, h, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10, steps: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
}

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

// ───────────────────────── сборка лобби ─────────────────────────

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

interface Pod {
  frame: THREE.Mesh;
  tex: THREE.CanvasTexture;
  g: CanvasRenderingContext2D | null;
  cv: HTMLCanvasElement;
  title: string;
  endless: boolean;
  cd: number;
  pl: number;
}

interface BlockSpec {
  key: string;
  title: string;
  cx: number;
  sz: 1 | -1;
  kind: ZoneKind;
  mapId?: MapId;
  endless?: boolean;
  soonTitle?: string;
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
  const woofers: THREE.Mesh[] = [];
  const pulses: Pulse[] = [];
  const pods: Pod[] = [];
  const podById = new Map<string, Pod>();
  let activeId: string | null = null;
  let lastSec = -1;

  const addCollider = (cx: number, cz: number, w: number, d: number, y0: number, y1: number): void => {
    colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minY: y0, maxY: y1, minZ: cz - d / 2, maxZ: cz + d / 2 });
  };

  const texMat = (tex: THREE.CanvasTexture, roughness = 0.88): THREE.MeshStandardNodeMaterial => {
    textures.push(tex);
    const m = new THREE.MeshStandardNodeMaterial({ map: tex, roughness, metalness: 0 });
    ownMats.push(m);
    return m;
  };

  const stat = new GeoBatch();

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
  const curb = stdMat(0xbec2d2, 0.04, 0.88);
  const wood = stdMat(0xa8703b, 0, 0.84);
  const stone = stdMat(0xb6b2c9, 0.04, 0.8);
  const gold = stdMat(0xffbe24, 0.72, 0.25);
  const pole = stdMat(0x282c3a, 0.5, 0.5);
  const concrete = stdMat(0xa2a7ba, 0.04, 0.9);
  const wallConcrete = stdMat(0x8a8fa4, 0.04, 0.92);
  const darkMat = stdMat(0x0c0d14, 0, 0.95);
  const darkTile = stdMat(0x2d314c, 0, 0.85);
  const whiteTile = stdMat(0xe5e6f0, 0, 0.78);
  const windowGlass = new THREE.MeshStandardNodeMaterial({
    color: 0x56d9e8,
    emissive: 0x2299aa,
    emissiveIntensity: 0.3,
    roughness: 0.2,
    metalness: 0.15,
  });
  ownMats.push(windowGlass);

  const walkMat = texMat(pavingTexture(230, 14, 62, 1, 1, 54), 0.9);
  const terraceMat = texMat(pavingTexture(231, 14, 69, 1, 1, 61), 0.9);
  const bedGrassMat = texMat(grassTexture('#3e9f3a', 1), 1);

  // ───── земля ─────
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(AREA_X, AREA_Z),
    texMat(pavingTexture(230, 14, 60, AREA_X * PAVE_K, AREA_Z * PAVE_K, 52), 0.92),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  const plazaW = PLAZA_X1 - PLAZA_X0;
  const plazaD = PLAZA_Z * 2;
  const plaza = new THREE.Mesh(
    new THREE.PlaneGeometry(plazaW, plazaD),
    texMat(pavingTexture(230, 14, 63, plazaW * PAVE_K, plazaD * PAVE_K, 55), 0.9),
  );
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.set((PLAZA_X0 + PLAZA_X1) / 2, 0.015, 0);
  plaza.receiveShadow = true;
  root.add(plaza);

  // две широкие асфальтовые улицы (STREET_W = 14.0)
  const streetLen = HALF_X - RAMP_X0; // 152
  const asphaltMat = texMat(asphaltTexture(streetLen / 18), 0.9);
  for (const sz of [-1, 1]) {
    const street = new THREE.Mesh(new THREE.PlaneGeometry(streetLen, STREET_W), asphaltMat);
    street.rotation.x = -Math.PI / 2;
    street.position.set((RAMP_X0 + HALF_X) / 2, 0.02, sz * STREET_Z);
    street.receiveShadow = true;
    root.add(street);
  }

  // внешний газон за пределами площади
  const lawnMat = texMat(grassTexture('#479f42', 14), 1);
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(520, 520), lawnMat);
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.06;
  lawn.receiveShadow = true;
  root.add(lawn);

  // бордюр по краю площади
  const perT = 1.0;
  stat.add(box(AREA_X + perT * 2, 0.45, perT), curb, 0, 0.225, -HALF_Z - perT / 2);
  stat.add(box(AREA_X + perT * 2, 0.45, perT), curb, 0, 0.225, HALF_Z + perT / 2);
  stat.add(box(perT, 0.45, AREA_Z), curb, -HALF_X - perT / 2, 0.225, 0);
  stat.add(box(perT, 0.45, AREA_Z), curb, HALF_X + perT / 2, 0.225, 0);

  // внешние тротуары (Z ∈ [±43.5, ±62.0]) — высота 0.22, без шага
  tblock(-HALF_X, WALL_X0, STREET_OUT, 62.0, 0, 0.22, walkMat, PAVE_K);
  tblock(-HALF_X, WALL_X0, -62.0, -STREET_OUT, 0, 0.22, walkMat, PAVE_K);

  // внутренние тротуары между площадью и улицами (Z ∈ [±24.5, ±29.5])
  tblock(-67, WALL_X0, PLAZA_Z, STREET_IN, 0, 0.22, walkMat, PAVE_K);
  tblock(-67, WALL_X0, -STREET_IN, -PLAZA_Z, 0, 0.22, walkMat, PAVE_K);

  // светлые бордюры вдоль обеих сторон каждой дороги (до 0.34)
  const CURB_W = 0.85;
  const CURB_TOP = 0.34;
  block(RAMP_X0, WALL_X0, STREET_IN - CURB_W, STREET_IN, 0.22, CURB_TOP, curb, false);
  block(RAMP_X0, WALL_X0, -STREET_IN, -STREET_IN + CURB_W, 0.22, CURB_TOP, curb, false);
  block(RAMP_X0, WALL_X0, STREET_OUT, STREET_OUT + CURB_W, 0.22, CURB_TOP, curb, false);
  block(RAMP_X0, WALL_X0, -STREET_OUT - CURB_W, -STREET_OUT, 0.22, CURB_TOP, curb, false);

  // ───── бетонные отбойники (Jersey barriers) ─────
  const jerseyBarrier = (x: number, z: number, ry = 0): void => {
    const len = 3.8;
    stat.add(box(1.0, 0.45, len), concrete, x, 0.225, z, 0, ry, 0);
    stat.add(box(0.55, 0.7, len), wallConcrete, x, 0.8, z, 0, ry, 0);
    const cos = Math.abs(Math.cos(ry));
    const sin = Math.abs(Math.sin(ry));
    const bw = 1.0 * cos + len * sin;
    const bd = len * cos + 1.0 * sin;
    addCollider(x, z, bw, bd, 0, 1.15);
  };

  // ───── оливковые столбики вдоль внутренних бордюров (высота 1.05 — по пояс игроку!) ─────
  const bollardXs: number[] = [];
  for (let x = -60; x <= 75; x += 4.5) bollardXs.push(x);
  const bollardZ = 28.0;
  const BOLLARD_R = 0.24;
  const BOLLARD_H = 1.05;
  const bollardMesh = new THREE.InstancedMesh(
    new THREE.CapsuleGeometry(BOLLARD_R, BOLLARD_H - BOLLARD_R * 2, 4, 12),
    stdMat(0x999138, 0.04, 0.82),
    bollardXs.length * 2,
  );

  // ───── ящики, стеллажи, контейнеры ─────
  const crateMat = texMat(crateTexture());
  const CRATE = 2.1;
  const crateAt = (x: number, y0: number, z: number): void => {
    stat.add(box(CRATE, CRATE, CRATE), crateMat, x, y0 + CRATE / 2, z);
    addCollider(x, z, CRATE, CRATE, y0, y0 + CRATE);
  };
  const crateStack = (x: number, z: number, n: number, y0 = 0): void => {
    if (n === 1) {
      crateAt(x, y0, z);
      return;
    }
    crateAt(x - CRATE * 0.52, y0, z);
    crateAt(x + CRATE * 0.52, y0, z);
    if (n >= 3) crateAt(x, y0 + CRATE, z);
  };
  const shelf = (x: number, z: number, y0: number, w = 5.4, d = 1.8): void => {
    const h = 4.2;
    for (const px of [-w / 2 + 0.12, w / 2 - 0.12]) {
      for (const pz of [-d / 2 + 0.12, d / 2 - 0.12]) stat.add(box(0.22, h, 0.22), wood, x + px, y0 + h / 2, z + pz);
    }
    for (const py of [0.22, 1.7, 3.15, 4.1]) stat.add(box(w, 0.12, d), wood, x, y0 + py, z);
    stat.add(box(1.3, 1.3, 1.3), crateMat, x - w * 0.28, y0 + 0.94, z);
    stat.add(box(1.3, 1.3, 1.3), crateMat, x + w * 0.1, y0 + 0.94, z);
    stat.add(box(1.15, 1.15, 1.15), crateMat, x + w * 0.28, y0 + 2.34, z);
    addCollider(x, z, w, d, y0, y0 + h);
  };

  // зелёные мусорные контейнеры (4.4 × 2.2 × 2.5)
  const binMat = stdMat(0x229e3b, 0.15, 0.65);
  const binRib = stdMat(0x187d2e, 0.15, 0.72);
  const binLid = stdMat(0x16241b, 0.28, 0.6);
  const dumpster = (x: number, z: number, y0 = 0): void => {
    block(x - 2.2, x + 2.2, z - 1.1, z + 1.1, y0, y0 + 2.3, binMat);
    stat.add(box(4.55, 0.18, 2.35), binLid, x, y0 + 2.39, z);
    for (let k = -3; k <= 3; k++) stat.add(box(0.14, 2.0, 2.28), binRib, x + k * 0.62, y0 + 1.15, z);
  };

  // ───── ёлки (стройные, натуральные, ТОЛЬКО в клумбах и дальних переулках) ─────
  const treeSpots: Array<[number, number, number, number]> = [];
  const addTree = (x: number, z: number, hScale: number, y0: number, collide = true): void => {
    treeSpots.push([x, z, hScale, y0]);
    if (collide) addCollider(x, z, 0.7 * hScale, 0.7 * hScale, y0, y0 + 5.2 * hScale);
  };

  // ───── 4 угловые клумбы площади (X = -32 и +46, Z = ±18.5) ─────
  const BED_W = 14;
  const BED_D = 9;
  const BED_TOP = 0.42;
  const GRASS_TOP = 0.34;
  const bed = (bx: number, bz: number, index: number): void => {
    const ix = bx < MON_X ? 1 : -1;
    const sz = bz > 0 ? 1 : -1;
    const x0 = bx - BED_W / 2;
    const x1 = bx + BED_W / 2;
    const z0 = bz - BED_D / 2;
    const z1 = bz + BED_D / 2;
    stat.add(box(BED_W - 0.8, GRASS_TOP, BED_D - 0.8), bedGrassMat, bx, GRASS_TOP / 2, bz);
    block(x0, x1, z1 - 0.45, z1, 0, BED_TOP, stone, false);
    block(x0, x1, z0, z0 + 0.45, 0, BED_TOP, stone, false);
    block(x0, x0 + 0.45, z0, z1, 0, BED_TOP, stone, false);
    block(x1 - 0.45, x1, z0, z1, 0, BED_TOP, stone, false);
    addCollider(bx, bz, BED_W, BED_D, 0, BED_TOP);

    const px = (lx: number): number => bx + ix * lx;
    const pz = (lz: number): number => bz + sz * lz;
    addTree(px(-4.5), pz(2.2), 1.0 + hash(index * 5 + 1) * 0.25, GRASS_TOP);
    addTree(px(-1.2), pz(2.6), 0.9 + hash(index * 5 + 2) * 0.25, GRASS_TOP);
    addTree(px(-5.0), pz(-1.8), 0.95 + hash(index * 5 + 3) * 0.25, GRASS_TOP);
    addTree(px(4.8), pz(2.2), 0.9 + hash(index * 5 + 4) * 0.2, GRASS_TOP);
    shelf(px(-0.2), pz(-1.2), GRASS_TOP);
    crateStack(px(4.0), pz(-1.8), 3, GRASS_TOP);
  };
  bed(-32, 18.5, 0);
  bed(-32, -18.5, 1);
  bed(46, 18.5, 2);
  bed(46, -18.5, 3);

  // ящики и контейнеры на площади и у переулков
  crateStack(-22, -19.5, 3);
  crateStack(-21, 20.0, 2);
  crateStack(28, 19.5, 3);
  crateStack(30, -19.5, 2);
  crateStack(56, 0, 3);
  crateStack(-60.5, -26.5, 3, 0.22);
  crateStack(-60.5, 26.5, 2, 0.22);
  crateStack(-21, -46.2, 3, 0.22);
  crateStack(27, -46.2, 2, 0.22);
  crateStack(-21, 46.2, 2, 0.22);
  crateStack(29, 46.2, 3, 0.22);

  dumpster(-42, -26.2, 0.22);
  dumpster(-42, 26.2, 0.22);
  dumpster(58, -26.2, 0.22);
  dumpster(58, 26.2, 0.22);
  dumpster(-27, -46.0, 0.22);
  dumpster(33, 46.0, 0.22);

  // ───── центральная терраса и монумент (MON_X = 8, Z = 0) ─────
  tblock(MON_X - 18, MON_X + 18, -15, 15, 0, 0.35, terraceMat, PAVE_K);
  tblock(MON_X - 14, MON_X + 14, -11, 11, 0.35, 0.70, terraceMat, PAVE_K);
  const ringO = 5.8;
  const ringT = 0.6;
  block(MON_X - ringO, MON_X + ringO, -ringO, -ringO + ringT, 0.70, 0.74, darkTile, false);
  block(MON_X - ringO, MON_X + ringO, ringO - ringT, ringO, 0.70, 0.74, darkTile, false);
  block(MON_X - ringO, MON_X - ringO + ringT, -ringO, ringO, 0.70, 0.74, darkTile, false);
  block(MON_X + ringO - ringT, MON_X + ringO, -ringO, ringO, 0.70, 0.74, darkTile, false);

  block(MON_X - 3.6, MON_X + 3.6, -3.6, 3.6, 0.70, 1.10, stone);
  block(MON_X - 2.8, MON_X + 2.8, -2.8, 2.8, 1.10, 1.50, stone);
  block(MON_X - 2.0, MON_X + 2.0, -2.0, 2.0, 1.50, 1.85, stone);
  stat.add(box(2.1, 4.8, 2.1), stone, MON_X, 1.85 + 2.4, 0);
  stat.add(box(2.6, 0.22, 2.6), gold, MON_X, 6.45, 0);
  stat.add(box(3.0, 0.45, 3.0), curb, MON_X, 7.175, 0);
  addCollider(MON_X, 0, 2.2, 2.2, 1.85, 7.4);

  const statue = new THREE.Group();
  const sg = new GeoBatch();
  sg.add(cyl(0.85, 0.55, 0.9, 20), gold, 0, 0.45, -0.3, 0, 0, 0, 1, 1, 1.3);
  sg.add(new THREE.TorusGeometry(0.82, 0.1, 8, 24), gold, 0, 0.95, -0.3, Math.PI / 2, 0, 0, 1, 1.3, 1);
  sg.add(box(1.7, 1.4, 0.7), gold, 0, 1.15, 0.8);
  sg.add(box(1.85, 0.14, 0.85), gold, 0, 1.92, 0.8);
  sg.add(cyl(0.1, 0.1, 0.25, 8), gold, 1.0, 1.7, 0.8, 0, 0, Math.PI / 2);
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
  statue.scale.setScalar(1.35);
  statue.position.set(MON_X, 7.4, 0);
  root.add(statue);

  // ───── уличные фонари (вдоль площади и внешних тротуаров) ─────
  const lampSpots: Array<[number, number]> = [
    [-22, 26.2],
    [10, 26.2],
    [42, 26.2],
    [-22, -26.2],
    [10, -26.2],
    [42, -26.2],
    [-58, 45.2],
    [-16, 45.2],
    [28, 45.2],
    [72, 45.2],
    [-58, -45.2],
    [-16, -45.2],
    [28, -45.2],
    [72, -45.2],
  ];
  const lampGlow = glowMat(0xfff2c0, 1.4);
  for (const [x, z] of lampSpots) {
    const base = 0.22;
    stat.add(cyl(0.15, 0.22, 8.4, 8), pole, x, base + 4.2, z);
    stat.add(box(1.5, 0.18, 0.18), pole, x + 0.6, base + 8.4, z);
    stat.add(new THREE.SphereGeometry(0.34, 10, 8), lampGlow, x + 1.25, base + 8.2, z);
    addCollider(x, z, 0.45, 0.45, base, base + 8.4);
  }

  // ───── западные пологие бетонные пандусы (X = -64 .. -80) ─────
  for (const sz of [-1, 1]) {
    const zc = sz * STREET_Z;
    stat.add(wedgeGeo(RAMP_L, 0, RAMP_H, STREET_W), concrete, RAMP_X0, 0, zc, 0, Math.PI);
    block(-HALF_X, RAMP_X0 - RAMP_L, zc - STREET_W / 2, zc + STREET_W / 2, 0, RAMP_H, concrete);
    for (const side of [-1, 1]) {
      const zw = zc + side * (STREET_W / 2 + 0.35);
      stat.add(wedgeGeo(RAMP_L, 1.1, RAMP_H + 1.1, 0.7), wallConcrete, RAMP_X0, 0, zw, 0, Math.PI);
      for (let i = 0; i < 4; i++) {
        const cx0 = RAMP_X0 - i * 4;
        const topY = RAMP_H * (((i + 1) * 4) / RAMP_L) + 1.1;
        colliders.push({ minX: cx0 - 4, maxX: cx0, minY: 0, maxY: topY, minZ: zw - 0.35, maxZ: zw + 0.35 });
      }
      block(-HALF_X, RAMP_X0 - RAMP_L, zw - 0.35, zw + 0.35, 0, RAMP_H + 1.1, wallConcrete);
    }
    block(-HALF_X, -HALF_X + 1.2, zc - STREET_W / 2, zc + STREET_W / 2, RAMP_H, RAMP_H + 2.2, wallConcrete);
    stat.add(wedgeGeo(RAMP_L, 0.02, RAMP_H + 0.02, 0.25), whiteTile, RAMP_X0, 0, zc - 1.0, 0, Math.PI);
    stat.add(wedgeGeo(RAMP_L, 0.02, RAMP_H + 0.02, 0.25), whiteTile, RAMP_X0, 0, zc + 1.0, 0, Math.PI);
    jerseyBarrier(-62.5, zc - 3.2, 0.22);
    jerseyBarrier(-62.5, zc + 3.2, -0.22);
  }

  // ───── восточная эстакада с двумя широкими туннелями (X = 81 .. 88) ─────
  const wallSeg = (z0: number, z1: number): void => block(WALL_X0, WALL_X1, z0, z1, 0, WALL_H, wallConcrete);
  wallSeg(-HALF_Z, -(STREET_Z + TUN_HW));
  wallSeg(-(STREET_Z - TUN_HW), STREET_Z - TUN_HW);
  wallSeg(STREET_Z + TUN_HW, HALF_Z);
  for (const sz of [-1, 1]) {
    const zc = sz * STREET_Z;
    block(WALL_X0, WALL_X1, zc - TUN_HW, zc + TUN_HW, TUN_H, WALL_H, wallConcrete, false);
    stat.add(box(WALL_X1 - WALL_X0 - 0.6, 0.08, TUN_HW * 2), darkMat, (WALL_X0 + WALL_X1) / 2 - 0.3, TUN_H - 0.04, zc);
    for (const side of [-1, 1]) {
      stat.add(box(WALL_X1 - WALL_X0 - 0.6, TUN_H, 0.08), darkMat, (WALL_X0 + WALL_X1) / 2 - 0.3, TUN_H / 2, zc + side * (TUN_HW - 0.04));
    }
    block(WALL_X1 - 0.8, WALL_X1, zc - TUN_HW, zc + TUN_HW, 0, TUN_H, darkMat);
    jerseyBarrier(76.5, zc - 8.6, 0);
    jerseyBarrier(76.5, zc + 8.6, 0);
  }
  stat.add(box(7.8, 0.55, AREA_Z), concrete, (WALL_X0 + WALL_X1) / 2 - 0.2, WALL_H + 0.275, 0);
  stat.add(box(0.65, 1.35, AREA_Z), wallConcrete, WALL_X0 + 0.15, WALL_H + 1.2, 0);

  // ───── здания: панельно-кирпичные (FH = 5.2, крупные окна 2.6 × 3.6, круглые чердачные окна) + фахверк ─────
  const wallMats = [
    texMat(brickTexture(11, 32, 54), 0.9),
    texMat(brickTexture(8, 34, 48), 0.9),
    texMat(brickTexture(15, 28, 57), 0.9),
  ];
  const roofTerra = texMat(roofTexture(15, 50, 39), 0.82);
  const roofSlate = texMat(roofTexture(212, 24, 34), 0.82);
  const trimStone = stdMat(0xd6d0c6, 0, 0.78);
  const timber = stdMat(0x5b3522, 0, 0.82);
  const frameWood = stdMat(0x693f28, 0, 0.8);
  const plaster = stdMat(0xdfccb0, 0, 0.85);
  const doorMat = stdMat(0x462613, 0, 0.82);
  const plinth = stdMat(0x888996, 0.04, 0.86);
  const FH = 5.2;
  let bi = 0;

  const building = (
    cx: number,
    cz: number,
    len: number,
    dep: number,
    face: Face,
    matIdx?: number,
    floorsOverride?: number,
    slateRoof = false,
  ): void => {
    const idx = bi++;
    const floors = floorsOverride ?? (idx % 2 === 0 ? 5 : 4);
    const h = floors * FH;
    const alongX = face === '+z' || face === '-z';
    const nx = face === '+x' ? 1 : face === '-x' ? -1 : 0;
    const nz = face === '+z' ? 1 : face === '-z' ? -1 : 0;
    const wx = alongX ? len : dep;
    const wz = alongX ? dep : len;
    const wallMat = wallMats[matIdx ?? idx % 3];
    const roofMat = slateRoof ? roofSlate : roofTerra;
    const px = (a: number, u: number): number => cx + (alongX ? a : nx * u);
    const pz = (a: number, u: number): number => cz + (alongX ? nz * u : a);
    const ry = face === '+z' ? 0 : face === '-z' ? Math.PI : face === '+x' ? Math.PI / 2 : -Math.PI / 2;
    const bw = (wa: number, hh: number, wu: number): THREE.BoxGeometry => (alongX ? box(wa, hh, wu) : box(wu, hh, wa));
    const put = (geo: THREE.BufferGeometry, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(geo, mat, px(a, u), y, pz(a, u), 0, ry, 0);
    };
    const putBox = (wa: number, hh: number, wu: number, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(bw(wa, hh, wu), mat, px(a, u), y, pz(a, u));
    };

    stat.add(texBox(wx, h, wz, 1 / 3.2), wallMat, cx, h / 2, cz);
    addCollider(cx, cz, wx, wz, 0, h);
    // серый каменный цоколь, пояса этажей и верхний карниз
    stat.add(box(wx + 0.25, 0.85, wz + 0.25), plinth, cx, 0.425, cz);
    for (let f = 1; f < floors; f++) stat.add(box(wx + 0.36, 0.28, wz + 0.36), trimStone, cx, f * FH, cz);
    stat.add(box(wx + 0.9, 0.55, wz + 0.9), trimStone, cx, h + 0.275, cz);

    // двускатная крыша + дормеры с круглыми чердачными окнами + трубы
    const ov = 0.8;
    const rh = Math.min(8.2, 0.44 * dep + 0.6);
    stat.add(gableGeo(len, dep, rh, ov), roofMat, cx, h + 0.55, cz, 0, alongX ? Math.PI / 2 : 0, 0);

    const dormers = Math.max(2, Math.round(len / 9));
    const eave = dep / 2 + ov;
    const uF = dep / 2 - 1.4;
    const dormerBase = h + 0.55 + rh * (1 - (uF + 1.1) / eave) - 0.15;
    for (let k = 0; k < dormers; k++) {
      const a = -len / 2 + (len * (k + 0.5)) / dormers;
      putBox(2.8, 2.5, 2.6, wallMat, a, dormerBase + 1.25, uF - 0.5);
      const cone = new THREE.ConeGeometry(0.7071, 1.3, 4);
      cone.rotateY(Math.PI / 4);
      stat.add(cone, roofMat, px(a, uF - 0.5), dormerBase + 2.5 + 0.65, pz(a, uF - 0.5), 0, 0, 0, alongX ? 3.2 : 3.0, 1, alongX ? 3.0 : 3.2);
      const rFrame = cyl(0.95, 0.95, 0.16, 16);
      rFrame.rotateX(Math.PI / 2);
      put(rFrame, frameWood, a, dormerBase + 1.25, uF + 0.82);
      const rGlass = cyl(0.72, 0.72, 0.2, 16);
      rGlass.rotateX(Math.PI / 2);
      put(rGlass, windowGlass, a, dormerBase + 1.25, uF + 0.84);
    }
    if (idx % 2 === 0) {
      putBox(1.5, 3.0, 1.5, wallMat, len * 0.25, h + rh + 0.6, 0);
      putBox(1.8, 0.35, 1.8, plinth, len * 0.25, h + rh + 2.2, 0);
    }

    // панельная стена: широкие окна 2.6 × 3.6 + вертикальные пилястры между окнами
    const cols = Math.max(2, Math.round(len / 5.5));
    const span = len / cols;
    const winW = Math.min(2.6, span * 0.5);
    const rectH = 2.3;
    const wallU = dep / 2;
    for (let f = 0; f < floors; f++) {
      const wy = f * FH + 1.0;
      for (let c = 0; c < cols; c++) {
        const a = -len / 2 + span * (c + 0.5);
        if (f === 0 && Math.abs(a) < 1.8) continue;
        put(archGeo(winW + 0.36, rectH + 0.08, 0.12), frameWood, a, wy - 0.04, wallU + 0.04);
        put(archGeo(winW, rectH, 0.16), windowGlass, a, wy, wallU + 0.07);
        putBox(0.12, rectH + winW * 0.42, 0.2, frameWood, a, wy + (rectH + winW * 0.42) / 2, wallU + 0.09);
        putBox(winW, 0.12, 0.2, frameWood, a, wy + rectH, wallU + 0.09);
        putBox(winW + 0.7, 0.24, 0.44, trimStone, a, wy - 0.12, wallU + 0.16);
      }
    }
    for (let c = 0; c <= cols; c++) {
      const a = -len / 2 + span * c;
      putBox(0.42, h, 0.24, timber, a, h / 2, wallU + 0.05);
    }
    // парадная дверь по центру
    put(archGeo(3.2, 2.7, 0.16), trimStone, 0, 0.2, wallU + 0.04);
    put(archGeo(2.6, 2.4, 0.22), doorMat, 0, 0.2, wallU + 0.07);
    putBox(4.2, 0.25, 1.3, stone, 0, 0.125, wallU + 0.65);
  };

  /** Фахверковое здание на востоке центральной площади (оригинал 0:20, 0:26). */
  const fachwerkBuilding = (cx: number, cz: number, len: number, dep: number, face: Face): void => {
    const floors = 4;
    const h = floors * FH;
    const alongX = face === '+z' || face === '-z';
    const nx = face === '+x' ? 1 : face === '-x' ? -1 : 0;
    const nz = face === '+z' ? 1 : face === '-z' ? -1 : 0;
    const wx = alongX ? len : dep;
    const wz = alongX ? dep : len;
    const px = (a: number, u: number): number => cx + (alongX ? a : nx * u);
    const pz = (a: number, u: number): number => cz + (alongX ? nz * u : a);
    const ry = face === '+z' ? 0 : face === '-z' ? Math.PI : face === '+x' ? Math.PI / 2 : -Math.PI / 2;
    const bw = (wa: number, hh: number, wu: number): THREE.BoxGeometry => (alongX ? box(wa, hh, wu) : box(wu, hh, wa));
    const put = (geo: THREE.BufferGeometry, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(geo, mat, px(a, u), y, pz(a, u), 0, ry, 0);
    };
    const putBox = (wa: number, hh: number, wu: number, mat: THREE.Material, a: number, y: number, u: number): void => {
      stat.add(bw(wa, hh, wu), mat, px(a, u), y, pz(a, u));
    };

    stat.add(box(wx, h, wz), plaster, cx, h / 2, cz);
    addCollider(cx, cz, wx, wz, 0, h);
    stat.add(box(wx + 0.3, 0.9, wz + 0.3), plinth, cx, 0.45, cz);
    for (let f = 1; f <= floors; f++) stat.add(box(wx + 0.36, 0.34, wz + 0.36), timber, cx, f * FH, cz);

    const rh = 7.4;
    stat.add(gableGeo(len, dep, rh, 0.9), roofTerra, cx, h + 0.2, cz, 0, alongX ? Math.PI / 2 : 0, 0);

    const cols = 4;
    const span = len / cols;
    const wallU = dep / 2;
    for (let c = 0; c <= cols; c++) {
      const a = -len / 2 + span * c;
      putBox(0.45, h, 0.24, timber, a, h / 2, wallU + 0.06);
    }
    const diagLen = Math.hypot(span, FH) * 0.86;
    const diagAng = Math.atan2(FH, span);
    for (let f = 0; f < floors; f++) {
      const wy = f * FH + 1.05;
      for (let c = 0; c < cols; c++) {
        const a = -len / 2 + span * (c + 0.5);
        if (f === 0 && (c === 1 || c === 2)) continue;
        if (f === floors - 1 && (c === 0 || c === cols - 1)) {
          const b1 = box(diagLen, 0.26, 0.18);
          b1.rotateZ(diagAng);
          put(b1, timber, a, f * FH + FH / 2, wallU + 0.05);
          const b2 = box(diagLen, 0.26, 0.18);
          b2.rotateZ(-diagAng);
          put(b2, timber, a, f * FH + FH / 2, wallU + 0.05);
          continue;
        }
        put(archGeo(2.5, 2.0, 0.12), timber, a, wy - 0.04, wallU + 0.04);
        put(archGeo(2.2, 1.85, 0.16), windowGlass, a, wy, wallU + 0.07);
        putBox(0.11, 2.8, 0.2, timber, a, wy + 1.4, wallU + 0.09);
        putBox(2.2, 0.11, 0.2, timber, a, wy + 1.85, wallU + 0.09);
      }
    }
    put(archGeo(3.6, 2.8, 0.16), timber, 0, 0.2, wallU + 0.04);
    put(archGeo(3.0, 2.5, 0.22), doorMat, 0, 0.2, wallU + 0.07);
    // деревянная веранда перед фасадом
    const pX0 = cx - dep / 2 - 3.2;
    const pX1 = cx - dep / 2;
    block(pX0, pX1, cz - len * 0.46, cz + len * 0.46, 0, 0.35, wood);
    for (let pz0 = cz - len * 0.42; pz0 <= cz + len * 0.42 + 0.1; pz0 += (len * 0.84) / 4) {
      stat.add(box(0.36, 4.4, 0.36), timber, pX0 + 0.35, 0.35 + 2.2, pz0);
      addCollider(pX0 + 0.35, pz0, 0.4, 0.4, 0.35, 4.75);
    }
    stat.add(box(4.0, 0.26, len * 0.94), roofTerra, (pX0 + pX1) / 2, 5.1, cz, 0, 0, 0.16);
  };

  // северный и южный ряды зданий (Z = ±72, разные высоты и черепица)
  const perimeterRow: Array<[number, number, number, boolean]> = [
    [-68, 24, 5, true],
    [-38, 30, 4, false],
    [-4, 32, 5, false],
    [32, 32, 4, true],
    [66, 28, 5, false],
  ];
  for (let i = 0; i < perimeterRow.length; i++) {
    const [bx, len, fl, slate] = perimeterRow[i];
    building(bx, 72, len, 18, '-z', i % 3, fl, slate);
    building(bx, -72, len, 18, '+z', (i + 1) % 3, fl === 5 ? 4 : 5, !slate);
  }
  // каменные парапеты и зелёные газоны в проёмах за улицами (Z = ±65)
  for (const sz of [-1, 1]) {
    block(-HALF_X, WALL_X0, sz > 0 ? 63.0 : -64.4, sz > 0 ? 64.4 : -63.0, 0.22, 1.55, plinth);
    stat.add(box(160, 0.25, 22), bedGrassMat, 0, 0.2, sz * 75);
    for (const ax of [-54.5, -21.5, 14, 50]) {
      addTree(ax, sz * 67.5, 1.05, 0.32, false);
    }
  }
  // западные дома по бокам сцены Summon
  building(-75, -18.5, 19, 16, '+x', 2, 4, false);
  building(-75, 18.5, 19, 16, '+x', 0, 5, true);

  // восточная сторона площади: центральный фахверк + два кирпичных крыла
  fachwerkBuilding(71, 0, 22, 16, '-x');
  building(71, -20, 18, 16, '-x', 1, 5, true);
  building(71, 20, 18, 16, '-x', 0, 4, false);

  // ═════════════ тёмная сцена Summon, Leaderboard, порталы AFK / Trading ═════════════
  const stageMat = stdMat(0x141824, 0.55, 0.48);
  const wallMetal = stdMat(0x1b2030, 0.5, 0.5);
  const speakerMat = stdMat(0x0f131d, 0.55, 0.45);
  const tealGlow = glowMat(TEAL, 1.15);

  const addZone = (zone: LobbyZone, color: number, ringR: number): void => {
    zones.push(zone);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.11, 8, 64), glowMat(color, 1.1));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(zone.x, zone.y + 0.05, zone.z);
    root.add(ring);
    rings.push({ mesh: ring, id: zone.id, s: 1 });
  };

  const floorDisc = (x: number, y: number, z: number, r: number, color: number): void => {
    const mat = new THREE.MeshStandardNodeMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.9,
      transparent: true,
      opacity: 0.44,
      roughness: 0.45,
      metalness: 0,
      depthWrite: false,
    });
    ownMats.push(mat);
    pulses.push({ mat, base: 0.9, amp: 0.08, phase: pulses.length * 1.3 });
    const geo = new THREE.CircleGeometry(r, 48);
    geo.rotateX(-Math.PI / 2);
    const disc = new THREE.Mesh(geo, mat);
    disc.position.set(x, y + 0.035, z);
    root.add(disc);
  };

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
    gb.add(box(w + 1.0, h + 1.0, 0.4), stdMat(0x161229, 0.3, 0.6), 0, 0, -0.24);
    const frameGlow = glowMat(neon, 1.05);
    gb.add(box(w + 0.8, 0.24, 0.24), frameGlow, 0, h / 2 + 0.24, 0.05);
    gb.add(box(w + 0.8, 0.24, 0.24), frameGlow, 0, -h / 2 - 0.24, 0.05);
    gb.add(box(0.24, h + 0.8, 0.24), frameGlow, -w / 2 - 0.24, 0, 0.05);
    gb.add(box(0.24, h + 0.8, 0.24), frameGlow, w / 2 + 0.24, 0, 0.05);
    gb.build(grp, true, false);
    root.add(grp);
  };

  // полукруглый тёмный подиум сцены Summon
  const stageShape = new THREE.Shape();
  stageShape.moveTo(0, -STAGE_R);
  stageShape.absarc(0, 0, STAGE_R, -Math.PI / 2, -Math.PI * 1.5, true);
  stageShape.lineTo(0, -STAGE_R);
  const stageGeo = new THREE.ExtrudeGeometry(stageShape, { depth: STAGE_H, bevelEnabled: false, curveSegments: 32, steps: 1 });
  stageGeo.rotateX(-Math.PI / 2);
  stat.add(stageGeo, stageMat, STAGE_CX, 0, 0);
  for (let i = 0; i < Math.ceil(STAGE_R); i++) {
    const d2 = STAGE_R * STAGE_R - (i + 0.5) * (i + 0.5);
    if (d2 <= 0) continue;
    addCollider(STAGE_CX - i - 0.5, 0, 1, Math.sqrt(d2) * 2, 0, STAGE_H);
  }
  block(-60.5, -58, -6.5, 6.5, 0, STAGE_H, stageMat);
  const arcGlow = new THREE.TorusGeometry(STAGE_R - 0.14, 0.06, 6, 36, Math.PI);
  arcGlow.rotateZ(Math.PI / 2);
  arcGlow.rotateX(-Math.PI / 2);
  stat.add(arcGlow, tealGlow, STAGE_CX, STAGE_H + 0.03, 0);

  // 5 широких тёмных ступеней к площади с тонкими неоновыми линиями
  for (let i = 0; i < 5; i++) {
    const x1 = -41 - i * 1.2;
    const top = 0.32 * (i + 1);
    block(x1 - 1.2, x1, -6.6, 6.6, 0, top, stageMat);
    stat.add(box(0.10, 0.05, 13.0), tealGlow, x1 - 0.05, top + 0.025, 0);
  }
  for (const sz of [-1, 1]) {
    const flowMat = new THREE.MeshStandardNodeMaterial({
      color: TEAL,
      emissive: TEAL,
      emissiveIntensity: 1.0,
      transparent: true,
      opacity: 0.22,
      roughness: 0.4,
      metalness: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    ownMats.push(flowMat);
    pulses.push({ mat: flowMat, base: 1.0, amp: 0.25, phase: pulses.length * 1.7 });
    const flow = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 13.5), flowMat);
    flow.position.set(-59.5, 7.2, sz * 13.5);
    flow.rotation.y = Math.PI / 2;
    root.add(flow);
  }

  floorDisc(SUMMON_X, STAGE_H, 0, 2.8, TEAL);
  addZone({ id: 'summon', kind: 'summon', title: 'Summon!', x: SUMMON_X, y: STAGE_H, z: 0, r: 3.4 }, TEAL, 3.0);

  // тёмная стена сцены и две большие колонки
  block(-64.0, -60.5, -13.0, 13.0, 0, 22.0, wallMetal);
  block(-67.0, -64.0, -9.0, 9.0, 0, 22.0, wallMetal);
  for (const sz of [-1, 1]) {
    const cz = sz * 10.2;
    const swH = 11.5;
    block(-60.5, -57.2, cz - 2.6, cz + 2.6, 0, swH, speakerMat);
    for (const ez of [-2.55, 2.55]) stat.add(box(0.08, swH, 0.08), tealGlow, -57.16, swH / 2, cz + ez);
    stat.add(box(0.08, 0.08, 5.2), tealGlow, -57.16, swH, cz);
    for (const [fy, fr] of [
      [3.6, 1.75],
      [8.0, 1.35],
    ] as Array<[number, number]>) {
      stat.add(cyl(fr * 0.45, fr * 0.92, 0.45, 16), stageMat, -57.3, fy, cz, 0, 0, Math.PI / 2);
      stat.add(new THREE.SphereGeometry(fr * 0.28, 12, 8), pole, -57.12, fy, cz);
      const rimGeo = new THREE.TorusGeometry(fr, 0.08, 6, 20);
      rimGeo.rotateY(Math.PI / 2);
      const rim = new THREE.Mesh(rimGeo, tealGlow);
      rim.position.set(-57.08, fy, cz);
      root.add(rim);
      woofers.push(rim);
    }
  }

  // табло Summon сверху (y = 16.5) и надпись Summon ПОД табло (y = 8.4)
  const boardCv = document.createElement('canvas');
  boardCv.width = 1152;
  boardCv.height = 624;
  const boardG = boardCv.getContext('2d');
  const boardTex = new THREE.CanvasTexture(boardCv);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  boardTex.anisotropy = 4;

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
  const titlePlane = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 3.2), titleMat);
  titlePlane.position.set(-60.35, 8.4, 0);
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
  makeBoard(boardTex, 16.0, 8.5, -60.2, 16.5, 0, Math.PI / 2, 0, TEAL);

  // Top Wins Leaderboard (северо-запад площади)
  const LB_X = -47;
  const LB_Z = 17.5;
  const lbYaw = Math.PI * 0.72;
  makeBoard(leaderboardTexture(), 12.5, 9.5, LB_X, 8.8, LB_Z, lbYaw, 0.16, 0x4aa3ff);
  for (const side of [-1, 1]) {
    const lbx = LB_X + Math.cos(lbYaw) * side * 4.5 - Math.sin(lbYaw) * 0.6;
    const lbz = LB_Z - Math.sin(lbYaw) * side * 4.5 - Math.cos(lbYaw) * 0.6;
    stat.add(cyl(0.28, 0.34, 6.2, 10), pole, lbx, 3.1, lbz);
    addCollider(lbx, lbz, 0.8, 0.8, 0, 6.2);
  }

  // ───── порталы AFK World и Trading Plaza (тёмные кольца + прозрачные парящие подписи) ─────
  const portalStone = stdMat(0x262b38, 0.35, 0.65);
  const RING_R = 3.2;
  const RING_CY = 4.2;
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
    exit?: { x: number; z: number; heading: number },
  ): void => {
    const yaw = Math.atan2(discX - ringX, discZ - ringZ);
    stat.add(cyl(1.8, 2.2, 0.85, 8), portalStone, ringX, 0.425, ringZ);
    addCollider(ringX, ringZ, 4.0, 4.0, 0, 0.85);
    const ringGeo = new THREE.TorusGeometry(RING_R, 0.55, 8, 12);
    stat.add(ringGeo, portalStone, ringX, RING_CY, ringZ, 0, yaw, 0);
    const innerRim = new THREE.TorusGeometry(RING_R - 0.46, 0.07, 6, 24);
    stat.add(innerRim, glowMat(color, 1.15), ringX, RING_CY, ringZ, 0, yaw, 0);

    const pmat = new THREE.MeshStandardNodeMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.95,
      transparent: true,
      opacity: 0.40,
      side: THREE.DoubleSide,
      roughness: 0.35,
      metalness: 0,
      depthWrite: false,
    });
    ownMats.push(pmat);
    pulses.push({ mat: pmat, base: 0.95, amp: 0.25, phase: pulses.length * 1.7 });
    const fill = new THREE.Mesh(new THREE.CircleGeometry(RING_R - 0.48, 24), pmat);
    fill.rotation.set(0, yaw, 0, 'YXZ');
    fill.position.set(ringX, RING_CY, ringZ);
    root.add(fill);

    const toX = MON_X - discX;
    const toZ = -discZ;
    const tex = signTexture(title, css, sub);
    textures.push(tex);
    const smat = new THREE.MeshBasicNodeMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
    ownMats.push(smat);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 2.25), smat);
    sign.rotation.y = Math.atan2(toX, toZ);
    sign.position.set(ringX, RING_CY + RING_R + 1.5, ringZ);
    root.add(sign);

    floorDisc(discX, 0, discZ, 4.0, color);
    addZone({ id, kind, title, x: discX, y: 0, z: discZ, r: 3.8, exit }, color, 3.8);
  };
  makePortal(
    'afk',
    'afk',
    'AFK World',
    'Stand in AFK for Free Coins!',
    -28,
    16.5,
    -21,
    9.5,
    0x19c8ff,
    '#52dfff',
    { x: -14.5, z: 4.0, heading: Math.atan2(6.5, -5.5) },
  );
  makePortal('trading', 'trading', 'Trading Plaza', '50 Players', 44, 16.5, 37, 9.5, 0xffd02a, '#ffd84a');

  // ═════════════ 24 кабинки-клумбы, прозрачные подписи и гигантские наклонённые билборды ═════════════
  const POD_SIZE = 7.2;
  const POD_BASE = 0.22;
  const POD_H = 0.35; // шаг 0.35 <= STEP (0.45) — персонаж заходит внутрь без прыжка
  const POD_TOP = POD_BASE + POD_H; // 0.57
  const POD_Z = 50.2;
  const POD_OFFSETS = [-12.6, -4.2, 4.2, 12.6];

  const BOARD_W = 16.5;
  const BOARD_H = 9.0;
  const BOARD_Y = 14.0;
  const BOARD_Z = 53.6;
  const POST_Z = 57.8;
  const POST_H = 14.8;
  const ARC_R = 3.8;
  const BOARD_TILT = 0.42;

  const podGreen = glowMat(0x2ee84a, 1.05);
  const podRed = glowMat(0xff2a2a, 1.15);
  const podCurbMat = stdMat(0xb6bac9, 0.04, 0.86);
  const podEndlessCurbMat = stdMat(0x6e3a42, 0.08, 0.82);
  const soilMat = stdMat(0x3c2b21, 0, 0.95);
  const beamMat = stdMat(0x32374a, 0.5, 0.5);
  const podLabelGeo = new THREE.PlaneGeometry(5.6, 2.8);

  const BLOCKS: BlockSpec[] = [
    {
      key: 'desert',
      title: 'Desert',
      cx: -44,
      sz: -1,
      kind: 'soon',
      soonTitle: 'Desert',
      board: closedBoardTexture('desert', 'Desert', '#fff1b0'),
      neon: 0xffc84a,
    },
    {
      key: 'toilet_city',
      title: 'Toilet City',
      cx: 4,
      sz: -1,
      kind: 'match',
      mapId: 'toilet_city',
      board: mapBoardTexture('toilet_city', '#ff7aa8', 'TOILET CITY DEFENSE'),
      neon: 0xff7aa8,
    },
    {
      key: 'cameraman_hq',
      title: 'Cameraman HQ',
      cx: 52,
      sz: -1,
      kind: 'match',
      mapId: 'cameraman_hq',
      board: mapBoardTexture('cameraman_hq', '#3fc2ff', 'CAMERAMAN HQ SIEGE'),
      neon: 0x2fa8ff,
    },
    {
      key: 'toilet_hq',
      title: 'Toilet HQ',
      cx: -44,
      sz: 1,
      kind: 'soon',
      soonTitle: 'Toilet HQ',
      board: closedBoardTexture('hq', 'Toilet HQ', '#ffb199'),
      neon: 0xff3b2a,
    },
    {
      key: 'toilet_lab',
      title: 'Toilet Lab',
      cx: 4,
      sz: 1,
      kind: 'soon',
      soonTitle: 'Toilet Lab',
      board: closedBoardTexture('lab', 'Toilet Lab', '#b8f0ff'),
      neon: 0x7fe8ff,
    },
    {
      key: 'endless',
      title: 'Endless',
      cx: 52,
      sz: 1,
      kind: 'match',
      endless: true,
      board: endlessBoardTexture(),
      neon: 0xff2233,
    },
  ];

  const squareRing = (b: GeoBatch, mat: THREE.Material, x: number, y: number, z: number, hw: number, t: number, hh: number): void => {
    b.add(box(hw * 2, hh, t), mat, x, y, z - hw + t / 2);
    b.add(box(hw * 2, hh, t), mat, x, y, z + hw - t / 2);
    b.add(box(t, hh, hw * 2 - t * 2), mat, x - hw + t / 2, y, z);
    b.add(box(t, hh, hw * 2 - t * 2), mat, x + hw - t / 2, y, z);
  };

  // кусты и цветы внутри всех 24 кабинок (InstancedMesh)
  const BUSH_OFFSETS: Array<[number, number, number]> = [
    [-2.1, -2.1, 1.0],
    [2.1, -2.1, 0.95],
    [-2.1, 2.1, 0.95],
    [2.1, 2.1, 1.05],
    [0.0, 2.2, 0.85],
    [-2.3, 0.0, 0.85],
    [2.3, 0.0, 0.85],
  ];
  const bushCount = BLOCKS.length * 4 * BUSH_OFFSETS.length;
  const bushMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.95, 8, 6),
    stdMat(0xffffff, 0, 0.85),
    bushCount,
  );
  const flowerSpots = BLOCKS.length * 4 * 4;
  const flowerMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.22, 6, 5),
    stdMat(0xffffff, 0, 0.75),
    flowerSpots,
  );

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  const AX_Y = new THREE.Vector3(0, 1, 0);
  let bushIdx = 0;
  let flowerIdx = 0;

  const makePod = (spec: BlockSpec, index: number, x: number): void => {
    const z = spec.sz * POD_Z;
    const fwd = -spec.sz;
    const endless = spec.endless === true;
    stat.add(box(POD_SIZE, POD_H, POD_SIZE), endless ? podEndlessCurbMat : podCurbMat, x, POD_BASE + POD_H / 2, z);
    addCollider(x, z, POD_SIZE, POD_SIZE, POD_BASE, POD_TOP);
    stat.add(box(POD_SIZE - 0.9, 0.08, POD_SIZE - 0.9), soilMat, x, POD_TOP - 0.01, z);

    // пышные кусты и мелкие цветы по краям клумбы
    q.identity();
    for (let k = 0; k < BUSH_OFFSETS.length; k++) {
      const [ox, oz, s0] = BUSH_OFFSETS[k];
      const s = s0 * (0.9 + hash(index * 11 + k * 7 + x) * 0.25);
      m.compose(p.set(x + ox, POD_TOP + 0.35 * s, z + oz), q, sc.set(s, s * 0.75, s));
      bushMesh.setMatrixAt(bushIdx, m);
      col.setHex((k + index) % 2 === 0 ? 0x2d8a3e : 0x3ca64b);
      bushMesh.setColorAt(bushIdx, col);
      bushIdx++;
    }
    for (let f = 0; f < 4; f++) {
      const fx = x + (f % 2 === 0 ? -1.4 : 1.4) + (hash(f + index) - 0.5) * 0.6;
      const fz = z + (f < 2 ? -1.4 : 1.4) + (hash(f * 3 + x) - 0.5) * 0.6;
      m.compose(p.set(fx, POD_TOP + 0.22, fz), q, sc.set(1, 0.7, 1));
      flowerMesh.setMatrixAt(flowerIdx, m);
      col.setHex(f % 3 === 0 ? 0xfff08a : f % 3 === 1 ? 0xff85b3 : 0xffffff);
      flowerMesh.setColorAt(flowerIdx, col);
      flowerIdx++;
    }

    // тонкий неоновый контур по краю клумбы (emissive 1.05 не слепит)
    const fb = new GeoBatch();
    squareRing(fb, podGreen, x, POD_TOP + 0.03, z, POD_SIZE / 2 - 0.14, 0.11, 0.05);
    const frame = fb.build(root, false, false)[0];

    // прозрачная парящая подпись над кабинкой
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
    label.position.set(x, POD_TOP + 3.4, z - fwd * 2.5);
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
      r: 3.1,
      mapId: spec.mapId,
      endless: spec.endless,
      soonTitle: spec.soonTitle,
      pod: true,
    });
  };

  const makeBoardRig = (spec: BlockSpec): void => {
    const { cx, sz } = spec;
    const fwd = -sz;
    const zb = sz * BOARD_Z;
    const zp = sz * POST_Z;
    makeBoard(spec.board, BOARD_W, BOARD_H, cx, BOARD_Y, zb, fwd > 0 ? 0 : Math.PI, BOARD_TILT, spec.neon);
    const barY = POST_H + ARC_R + POD_BASE;
    for (const side of [-1, 1]) {
      const px = cx + side * 9.8;
      stat.add(cyl(0.30, 0.36, POST_H, 10), beamMat, px, POD_BASE + POST_H / 2, zp);
      addCollider(px, zp, 0.8, 0.8, POD_BASE, POD_BASE + POST_H);
      const arc = new THREE.TorusGeometry(ARC_R, 0.28, 8, 16, Math.PI / 2);
      if (side < 0) stat.add(arc, beamMat, px + ARC_R, POD_BASE + POST_H, zp, 0, 0, Math.PI / 2);
      else stat.add(arc, beamMat, px - ARC_R, POD_BASE + POST_H, zp);
      const hx = cx + side * 4.5;
      stat.add(box(0.4, 0.4, Math.abs(zp - zb) + 0.6), beamMat, hx, barY, (zp + zb) / 2);
      stat.add(box(0.34, 1.4, 0.34), beamMat, hx, barY - 0.7, zb + fwd * 0.5);
    }
    stat.add(box(12.2, 0.55, 0.55), beamMat, cx, barY, zp);
  };

  const endlessHeader = canvasTex(768, 176, (g, w, h) => {
    fitOutlined(g, '☠ Endless ☠', w / 2, h / 2, w - 40, 124, '#ff2f4d', 56);
  }, 1);
  textures.push(endlessHeader);
  const headerMat = new THREE.MeshBasicNodeMaterial({ map: endlessHeader, transparent: true, depthWrite: false, toneMapped: false });
  ownMats.push(headerMat);

  for (const spec of BLOCKS) {
    makeBoardRig(spec);
    for (let i = 0; i < 4; i++) makePod(spec, i, spec.cx + POD_OFFSETS[i]);
    if (spec.kind === 'match' && spec.endless) {
      const header = new THREE.Mesh(new THREE.PlaneGeometry(14, 3.2), headerMat);
      header.position.set(spec.cx, BOARD_Y + 7.2, spec.sz * POST_Z);
      header.rotation.y = spec.sz > 0 ? Math.PI : 0;
      root.add(header);
    }
  }

  // СТРОГО ПОСЛЕДНИЙ вызов сборки статики — после всех ящиков, контейнеров, стен, отбойников и опор!
  stat.build(root, true, true);

  // кусты и цветы кабинок
  bushMesh.castShadow = false;
  bushMesh.receiveShadow = true;
  bushMesh.instanceMatrix.needsUpdate = true;
  if (bushMesh.instanceColor) bushMesh.instanceColor.needsUpdate = true;
  flowerMesh.instanceMatrix.needsUpdate = true;
  if (flowerMesh.instanceColor) flowerMesh.instanceColor.needsUpdate = true;
  root.add(bushMesh, flowerMesh);

  // ───── ёлки (стройные тёмно-зелёные ярусы в угловых клумбах и переулках) ─────
  const treeCount = treeSpots.length;
  const trunkMesh = new THREE.InstancedMesh(cyl(0.24, 0.34, 1.5, 8), stdMat(0x6b4423, 0, 0.9), treeCount);
  const TIERS: Array<[number, number, number, number]> = [
    [1.65, 2.2, 2.2, 0x236b32],
    [1.30, 1.9, 3.3, 0x2c7f3c],
    [0.92, 1.8, 4.3, 0x379147],
  ];
  const tierMeshes = TIERS.map(
    ([r, hh, , colHex]) => new THREE.InstancedMesh(new THREE.ConeGeometry(r, hh, 6), stdMat(colHex, 0, 0.85), treeCount),
  );
  for (let i = 0; i < treeCount; i++) {
    const [x, z, s, y0] = treeSpots[i];
    q.setFromAxisAngle(AX_Y, hash(i * 3 + 1) * Math.PI * 2);
    sc.set(s, s, s);
    m.compose(p.set(x, y0 + 0.75 * s, z), q, sc);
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
      bollardMesh.setMatrixAt(bn++, m.compose(p.set(bx, 0.22 + BOLLARD_H / 2, bz), q, sc));
      addCollider(bx, bz, BOLLARD_R * 2 + 0.06, BOLLARD_R * 2 + 0.06, 0, BOLLARD_H + 0.22);
    }
  }
  bollardMesh.castShadow = true;
  bollardMesh.instanceMatrix.needsUpdate = true;
  root.add(bollardMesh);

  /** Высота земли: длинные пологие западные пандусы и верхняя площадка, остальное — 0. */
  const heightAt = (x: number, z: number): number => {
    if (x >= RAMP_X0) return 0;
    const az = Math.abs(z);
    if (az < STREET_IN || az > STREET_OUT) return 0;
    if (x <= RAMP_X0 - RAMP_L) return RAMP_H;
    return ((RAMP_X0 - x) / RAMP_L) * RAMP_H;
  };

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
    spawn: { x: MON_X, z: -18, heading: 0 },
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
      applyPod(
        pod,
        countdown === undefined ? -1 : Math.max(0, Math.floor(countdown)),
        Math.max(0, Math.min(POD_MAX_PLAYERS, Math.floor(players ?? 0))),
      );
    },
    update(dt: number, elapsed: number): void {
      const k = Math.min(1, dt * 8);
      for (let i = 0; i < rings.length; i++) {
        const r = rings[i];
        const target = r.id === activeId ? 1.14 : 1;
        r.s += (target - r.s) * k;
        const pulse = 1 + Math.sin(elapsed * 2.4 + i) * 0.03;
        r.mesh.scale.setScalar(r.s * pulse);
        r.mesh.rotation.z += dt * 0.45;
      }
      const beat = 1 + Math.max(0, Math.sin(elapsed * 7.5)) * 0.08;
      for (let i = 0; i < woofers.length; i++) woofers[i].scale.setScalar(beat);
      for (let i = 0; i < pulses.length; i++) {
        const pl = pulses[i];
        pl.mat.emissiveIntensity = pl.base + Math.sin(elapsed * 3 + pl.phase) * pl.amp;
      }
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
      bushMesh.dispose();
      flowerMesh.dispose();
      trunkMesh.dispose();
      for (const tm of tierMeshes) tm.dispose();
      bollardMesh.dispose();
      root.removeFromParent();
    },
  };
}