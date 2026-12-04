import * as THREE from 'three/webgpu';
import { MAPS } from '../core/data/maps';
import { UNITS } from '../core/data/units';
import type { SummonStock } from '../core/data/units';
import type { MapDef, MapId, Rarity, UnitId } from '../core/types';

// ═══════════════════════════════════════════════════════════════════════════
//  LobbyTextures — процедурные текстуры 3D-лобби.
//  ЧАСТЬ A1: ядро (хелперы) + брусчатка, асфальт, трава, камень, бетон.
//  ЧАСТЬ A2: кирпич, черепица, ящик, доски, металл, кора, хвоя/листва.
//  ЧАСТЬ A3: стекло окон, вихрь портала, рунический круг на полу.
//  ЧАСТЬ A4: текст/рамки в комикс-стиле, Summon-табло, лидерборд, вывески, ярлыки кабинок.
//  ЧАСТЬ A5: постеры карт (Toilet City, Cameraman HQ), закрытые локации и Endless.
// ═══════════════════════════════════════════════════════════════════════════

/** Мировой масштаб брусчатки: одна текстура = 3.8 м (плитка под размер ступней персонажа). */
export const PAVE_K = 1 / 3.8;

/** Детерминированный хэш 0..1 (одно и то же число → один и тот же результат). */
export const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

// ───────────────────────────── общие хелперы ─────────────────────────────

export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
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

/** Нетайловая CanvasTexture (постеры, вывески). */
export function canvasTex(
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

/** Бесшовная квадратная CanvasTexture с RepeatWrapping. */
export function tiledTex(
  size: number,
  repX: number,
  repY: number,
  anisotropy: number,
  draw: (g: CanvasRenderingContext2D, size: number) => void,
): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const g = cv.getContext('2d');
  if (g) draw(g, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(repX, repY);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Вызывает fn для каждого смещения (dx, dy) ∈ {-size, 0, +size}², при котором
 * прямоугольник (x, y, w, h) попадает в холст. Нужно, чтобы мазки у края
 * заворачивались на противоположную сторону — тогда текстура остаётся бесшовной.
 */
export function forWrap(
  size: number,
  x: number,
  y: number,
  w: number,
  h: number,
  fn: (dx: number, dy: number) => void,
): void {
  for (let a = -1; a <= 1; a++) {
    for (let b = -1; b <= 1; b++) {
      const dx = a * size;
      const dy = b * size;
      if (x + dx + w > 0 && x + dx < size && y + dy + h > 0 && y + dy < size) fn(dx, dy);
    }
  }
}

/** Мягкое радиальное пятно (оттенок камня/бетона/травы), заворачивается через края. */
function softBlotch(
  g: CanvasRenderingContext2D,
  size: number,
  cx: number,
  cy: number,
  r: number,
  rgb: string,
  alpha: number,
): void {
  forWrap(size, cx - r, cy - r, r * 2, r * 2, (dx, dy) => {
    const grad = g.createRadialGradient(cx + dx, cy + dy, 0, cx + dx, cy + dy, r);
    grad.addColorStop(0, `rgba(${rgb}, ${alpha})`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = grad;
    g.fillRect(cx + dx - r, cy + dy - r, r * 2, r * 2);
  });
}

// ───────────────────────── 1. БРУСЧАТКА (512×512) ─────────────────────────

/** Один объёмный камень брусчатки: градиент, фаска, поры, трещинки. */
function paveStone(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
  hue: number,
  sat: number,
  light: number,
): void {
  const r = Math.min(6, Math.min(w, h) * 0.16);
  const tone = light * (0.95 + hash(seed) * 0.1); // разброс яркости ±5%
  const hh = hue + (hash(seed + 3) - 0.5) * 5; // разброс оттенка

  // мягкая тень камня в шве (справа-снизу)
  g.fillStyle = 'rgba(12, 12, 30, 0.14)';
  roundRect(g, x + 1.2, y + 1.8, w, h, r);
  g.fill();

  g.save();
  roundRect(g, x, y, w, h, r);
  g.clip();

  const fill = g.createLinearGradient(x, y, x + w * 0.4, y + h);
  fill.addColorStop(0, `hsl(${hh}, ${sat}%, ${tone + 2.4}%)`);
  fill.addColorStop(1, `hsl(${hh}, ${sat}%, ${tone - 2.4}%)`);
  g.fillStyle = fill;
  g.fillRect(x, y, w, h);

  // пятнистость камня
  for (let k = 0; k < 3; k++) {
    const bx = x + hash(seed * 7 + k * 11 + 1) * w;
    const by = y + hash(seed * 5 + k * 13 + 2) * h;
    const br = Math.min(w, h) * (0.35 + hash(seed + k * 3) * 0.3);
    const grad = g.createRadialGradient(bx, by, 0, bx, by, br);
    const dark = hash(seed + k * 17 + 4) > 0.5;
    grad.addColorStop(0, dark ? 'rgba(20, 20, 44, 0.07)' : 'rgba(255, 255, 255, 0.05)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = grad;
    g.fillRect(x, y, w, h);
  }

  // микропоры камня (тёмная точка + светлый отблеск рядом)
  for (let k = 0; k < 18; k++) {
    const px = x + 4 + hash(seed * 13 + k * 5 + 1) * (w - 8);
    const py = y + 4 + hash(seed * 11 + k * 7 + 2) * (h - 8);
    const pr = 0.7 + hash(seed + k * 19 + 6) * 1.1;
    g.fillStyle = `rgba(18, 18, 40, ${0.08 + hash(seed + k * 23) * 0.1})`;
    g.beginPath();
    g.arc(px, py, pr, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255, 255, 255, 0.06)';
    g.beginPath();
    g.arc(px + 0.9, py + 0.9, pr * 0.7, 0, Math.PI * 2);
    g.fill();
  }

  // тончайшая трещинка (примерно на каждом четвёртом камне)
  if (hash(seed + 9) > 0.74) {
    const sx = x + w * (0.2 + hash(seed + 10) * 0.5);
    const sy = y + h * (0.2 + hash(seed + 11) * 0.5);
    g.strokeStyle = 'rgba(18, 18, 36, 0.17)';
    g.lineWidth = 0.9;
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(sx, sy);
    let cx = sx;
    let cy = sy;
    for (let s = 0; s < 3; s++) {
      cx += (hash(seed + s * 5 + 12) - 0.3) * w * 0.22;
      cy += (hash(seed + s * 7 + 13) - 0.3) * h * 0.26;
      g.lineTo(cx, cy);
    }
    g.stroke();
    g.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    g.beginPath();
    g.moveTo(sx + 1, sy + 1);
    g.lineTo(cx + 1, cy + 1);
    g.stroke();
  }

  // фаска: светлый край сверху/слева, мягкая тень снизу/справа
  g.fillStyle = 'rgba(255, 255, 255, 0.08)';
  g.fillRect(x, y, w, 2.5);
  g.fillRect(x, y, 2.5, h);
  g.fillStyle = 'rgba(12, 12, 30, 0.10)';
  g.fillRect(x, y + h - 3, w, 3);
  g.fillRect(x + w - 3, y, 3, h);
  g.restore();
}

export function pavingTexture(
  hue: number,
  sat: number,
  light: number,
  repX: number,
  repY: number,
  seamLight = light - 7,
): THREE.CanvasTexture {
  return tiledTex(512, repX, repY, 4, (g, S) => {
    const U = S / 16; // 16×16 ячеек «ёлочки» (как и раньше)

    // мягкий шов (без жирной чёрной решётки)
    g.fillStyle = `hsl(${hue + 2}, ${Math.max(5, sat - 2)}%, ${seamLight}%)`;
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 420; i++) {
      const l = seamLight + (hash(i * 3 + 91) - 0.5) * 10;
      g.fillStyle = `hsla(${hue + 2}, ${Math.max(5, sat - 2)}%, ${l}%, 0.35)`;
      g.fillRect(hash(i * 5 + 1) * (S - 2), hash(i * 7 + 2) * (S - 2), 2, 2);
    }

    const brick = (i: number, j: number, w: number, h: number, seed: number): void => {
      for (const ox of [0, -16]) {
        for (const oy of [0, -16]) {
          const x = (i + ox) * U + 1.5;
          const y = (j + oy) * U + 1.5;
          const bw = w * U - 3;
          const bh = h * U - 3;
          if (x + bw <= 0 || y + bh <= 0 || x >= S || y >= S) continue;
          paveStone(g, x, y, bw, bh, seed, hue, sat, light);
        }
      }
    };

    // паттерн «ёлочкой» 16×16 — тот же, что был
    for (let j = 0; j < 16; j++) {
      for (let i = 0; i < 16; i++) {
        const s = (i + j) % 4;
        if (s === 0) brick(i, j, 2, 1, i * 31 + j * 7 + 1);
        else if (s === 2) brick(i, j, 1, 2, i * 17 + j * 5 + 2);
      }
    }

    // тонкая пыль на всей поверхности
    for (let i = 0; i < 160; i++) {
      g.fillStyle = `rgba(255, 255, 255, ${0.015 + hash(i + 5) * 0.025})`;
      g.fillRect(hash(i * 3 + 1) * (S - 2), hash(i * 7 + 2) * (S - 2), 2, 2);
    }
  });
}

// ───────────────────────── 2. АСФАЛЬТ (512×512) ─────────────────────────

/** Потёртая полоса разметки: краска + выщербленные места + тонкая тень. */
function wornPaint(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number): void {
  g.fillStyle = 'rgba(10, 10, 26, 0.18)';
  g.fillRect(x, y + h, w, 1.5);
  g.fillStyle = 'hsl(228, 18%, 70%)';
  g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(255, 255, 255, 0.10)';
  g.fillRect(x, y, w, 1);
  const n = Math.round((w * h) / 9);
  for (let k = 0; k < n; k++) {
    const sx = x + hash(seed + k * 3 + 1) * w;
    const sy = y + hash(seed + k * 5 + 2) * h;
    const sz = 1 + hash(seed + k * 7 + 3) * 2.4;
    g.fillStyle = `hsla(228, 15%, ${40 + hash(seed + k) * 6}%, ${0.4 + hash(seed + k * 11) * 0.35})`;
    g.fillRect(sx, sy, sz, sz * 0.8);
  }
}

/** Заделанная битумом трещина: тёмная полоса + глянцевый блик сбоку. */
function sealedCrack(g: CanvasRenderingContext2D, x: number, y: number, len: number, seed: number): void {
  const pts: Array<[number, number]> = [[x, y]];
  let cx = x;
  let cy = y;
  const steps = 7;
  for (let s = 0; s < steps; s++) {
    cx += (len / steps) * (0.6 + hash(seed + s * 3) * 0.8);
    cy += (hash(seed + s * 5 + 1) - 0.5) * 20;
    pts.push([cx, cy]);
  }
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.strokeStyle = 'rgba(8, 8, 20, 0.5)';
  g.lineWidth = 3.2;
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.stroke();
  g.strokeStyle = 'rgba(130, 136, 170, 0.22)';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(pts[0][0] + 1.4, pts[0][1] - 1.6);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0] + 1.4, pts[i][1] - 1.6);
  g.stroke();
}

/** Решётка ливнёвки у края проезжей части. */
function stormDrain(g: CanvasRenderingContext2D, x: number, y: number): void {
  const w = 68;
  const h = 22;
  g.fillStyle = 'rgba(6, 6, 16, 0.35)';
  roundRect(g, x + 2, y + 3, w, h, 4);
  g.fill();
  g.fillStyle = 'hsl(228, 12%, 30%)';
  roundRect(g, x, y, w, h, 4);
  g.fill();
  g.fillStyle = 'rgba(4, 4, 12, 0.92)';
  roundRect(g, x + 3, y + 3, w - 6, h - 6, 2);
  g.fill();
  for (let k = 0; k < 8; k++) {
    g.fillStyle = 'hsl(228, 12%, 38%)';
    g.fillRect(x + 6 + k * 7.6, y + 3, 3.4, h - 6);
  }
  g.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  g.lineWidth = 1;
  roundRect(g, x + 0.5, y + 0.5, w - 1, h - 1, 4);
  g.stroke();
}

export function asphaltTexture(repX: number): THREE.CanvasTexture {
  return tiledTex(512, repX, 1, 8, (g, S) => {
    g.fillStyle = 'hsl(228, 16%, 43%)';
    g.fillRect(0, 0, S, S);

    // крупная неравномерность полотна
    for (let i = 0; i < 28; i++) {
      const r = 34 + hash(i * 3 + 1) * 60;
      const bx = r + hash(i * 5 + 2) * (S - r * 2);
      const by = r + hash(i * 7 + 3) * (S - r * 2);
      const dark = hash(i * 11 + 4) > 0.5;
      softBlotch(g, S, bx, by, r, dark ? '10, 10, 28' : '190, 195, 225', dark ? 0.09 : 0.05);
    }

    // мелкозернистый щебень/битум
    for (let i = 0; i < 2600; i++) {
      const l = 34 + hash(i + 5) * 20;
      const a = 0.18 + hash(i + 11) * 0.22;
      const sz = 1 + hash(i + 17) * 2.2;
      g.fillStyle = `hsla(228, 14%, ${l}%, ${a})`;
      g.fillRect(hash(i + 1) * (S - 3), hash(i + 77) * (S - 3), sz, sz * (0.7 + hash(i + 23) * 0.5));
    }
    // светлые зёрна щебня
    for (let i = 0; i < 320; i++) {
      g.fillStyle = `hsla(228, 10%, ${58 + hash(i + 41) * 14}%, ${0.25 + hash(i + 43) * 0.25})`;
      g.fillRect(hash(i + 47) * (S - 2), hash(i + 53) * (S - 2), 1.4, 1.4);
    }

    // следы наката шин по центрам двух полос (по две колеи на полосу)
    for (const cy of [145, 367]) {
      for (const off of [-42, 42]) {
        const y0 = cy + off - 18;
        const band = g.createLinearGradient(0, y0, 0, y0 + 36);
        band.addColorStop(0, 'rgba(8, 8, 24, 0)');
        band.addColorStop(0.5, 'rgba(8, 8, 24, 0.17)');
        band.addColorStop(1, 'rgba(8, 8, 24, 0)');
        g.fillStyle = band;
        g.fillRect(0, y0, S, 36);
      }
    }

    // редкие заделанные трещины
    sealedCrack(g, 40, 98, 150, 3);
    sealedCrack(g, 300, 410, 130, 17);
    sealedCrack(g, 232, 190, 90, 29);

    // ливнёвки у самого края
    stormDrain(g, 360, 44);
    stormDrain(g, 110, 446);

    // парная потёртая разметка по краям
    wornPaint(g, 0, 12, S, 8, 101);
    wornPaint(g, 0, 30, S, 6, 131);
    wornPaint(g, 0, 492, S, 8, 151);
    wornPaint(g, 0, 476, S, 6, 181);
    // центральный пунктир
    wornPaint(g, 0, 252, 88, 8, 211);
    wornPaint(g, 256, 252, 88, 8, 241);
  });
}

// ───────────────────────── 3. ТРАВА (256×256) ─────────────────────────

export function grassTexture(base: string, rep: number): THREE.CanvasTexture {
  return tiledTex(256, rep, rep, 4, (g, S) => {
    g.fillStyle = base;
    g.fillRect(0, 0, S, S);

    // светлые и тёмные пятна газона
    for (let i = 0; i < 16; i++) {
      const r = 20 + hash(i * 3 + 1) * 34;
      const dark = hash(i * 7 + 2) > 0.5;
      softBlotch(
        g,
        S,
        hash(i * 5 + 3) * S,
        hash(i * 11 + 4) * S,
        r,
        dark ? '14, 70, 24' : '150, 220, 90',
        dark ? 0.12 : 0.08,
      );
    }

    // травинки: тонкие изогнутые штрихи, светлые кончики и тёмная глубина
    g.lineCap = 'round';
    for (let i = 0; i < 760; i++) {
      const x = hash(i * 3 + 1) * S;
      const y = hash(i * 5 + 2) * S;
      const len = 4 + hash(i * 7 + 3) * 6;
      const lean = (hash(i * 11 + 4) - 0.5) * 5;
      const tone = hash(i * 13 + 5);
      const color =
        tone < 0.35
          ? `rgba(20, ${70 + tone * 90}, 30, 0.34)`
          : `rgba(${50 + tone * 70}, ${150 + tone * 60}, 55, 0.30)`;
      forWrap(S, x - 6, y - len - 2, 12, len + 4, (dx, dy) => {
        g.strokeStyle = color;
        g.lineWidth = 1.2;
        g.beginPath();
        g.moveTo(x + dx, y + dy);
        g.quadraticCurveTo(x + dx + lean * 0.3, y + dy - len * 0.55, x + dx + lean, y + dy - len);
        g.stroke();
      });
    }
  });
}

// ─────────────── 4. КАМЕНЬ (256×256) — НОВАЯ ТЕКСТУРА ───────────────

export function stoneTexture(repX = 1, repY = 1): THREE.CanvasTexture {
  return tiledTex(256, repX, repY, 4, (g, S) => {
    // тёмно-серый шов между блоками
    g.fillStyle = 'hsl(225, 8%, 46%)';
    g.fillRect(0, 0, S, S);

    const rows = 4;
    const bh = S / rows; // 64
    const bw = 128;
    for (let r = 0; r < rows; r++) {
      const off = r % 2 === 0 ? 0 : bw / 2;
      for (let c = -1; c <= 2; c++) {
        const cm = ((c % 2) + 2) % 2; // период текстуры — 2 блока в ряду
        const seed = r * 19 + cm * 7 + 5;
        const x = c * bw + off + 1.5;
        const y = r * bh + 1.5;
        const w = bw - 3;
        const h = bh - 3;
        const tone = 73 + (hash(seed) - 0.5) * 6;
        const hh = 222 + (hash(seed + 2) - 0.5) * 8;

        g.save();
        roundRect(g, x, y, w, h, 4);
        g.clip();
        const fill = g.createLinearGradient(x, y, x + w * 0.3, y + h);
        fill.addColorStop(0, `hsl(${hh}, 7%, ${tone + 2.5}%)`);
        fill.addColorStop(1, `hsl(${hh}, 7%, ${tone - 2.5}%)`);
        g.fillStyle = fill;
        g.fillRect(x, y, w, h);

        // лёгкая пятнистость
        for (let k = 0; k < 9; k++) {
          const px = x + hash(seed * 3 + k * 11 + 1) * w;
          const py = y + hash(seed * 5 + k * 7 + 2) * h;
          const pr = 6 + hash(seed + k * 13) * 14;
          const dark = hash(seed + k * 17 + 3) > 0.5;
          const grad = g.createRadialGradient(px, py, 0, px, py, pr);
          grad.addColorStop(0, dark ? 'rgba(30, 32, 52, 0.10)' : 'rgba(255, 255, 255, 0.09)');
          grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          g.fillStyle = grad;
          g.fillRect(px - pr, py - pr, pr * 2, pr * 2);
        }
        // мелкие поры
        for (let k = 0; k < 26; k++) {
          const px = x + 3 + hash(seed * 7 + k * 5 + 4) * (w - 6);
          const py = y + 3 + hash(seed * 9 + k * 3 + 5) * (h - 6);
          g.fillStyle = `rgba(24, 26, 44, ${0.10 + hash(seed + k * 19) * 0.12})`;
          g.fillRect(px, py, 1.2, 1.2);
        }
        // фаска блока
        g.fillStyle = 'rgba(255, 255, 255, 0.18)';
        g.fillRect(x, y, w, 2);
        g.fillRect(x, y, 2, h);
        g.fillStyle = 'rgba(14, 16, 32, 0.16)';
        g.fillRect(x, y + h - 2.5, w, 2.5);
        g.fillRect(x + w - 2.5, y, 2.5, h);
        g.restore();
      }
    }
  });
}

// ─────────────── 5. БЕТОН (256×256) — НОВАЯ ТЕКСТУРА ───────────────

export function concreteTexture(repX = 1, repY = 1): THREE.CanvasTexture {
  return tiledTex(256, repX, repY, 4, (g, S) => {
    g.fillStyle = 'hsl(220, 6%, 66%)';
    g.fillRect(0, 0, S, S);

    // крупные облака оттенка
    for (let i = 0; i < 20; i++) {
      const r = 26 + hash(i * 3 + 1) * 46;
      const dark = hash(i * 7 + 2) > 0.5;
      softBlotch(
        g,
        S,
        hash(i * 5 + 3) * S,
        hash(i * 11 + 4) * S,
        r,
        dark ? '40, 44, 62' : '255, 255, 255',
        dark ? 0.08 : 0.07,
      );
    }

    // вертикальные подтёки/следы досок опалубки
    for (let i = 0; i < 30; i++) {
      const x = hash(i * 3 + 7) * S;
      const y = hash(i * 5 + 8) * S;
      const len = 50 + hash(i * 7 + 9) * 150;
      const wd = 1 + hash(i * 11 + 10) * 1.6;
      forWrap(S, x, y, wd, len, (dx, dy) => {
        const grad = g.createLinearGradient(0, y + dy, 0, y + dy + len);
        grad.addColorStop(0, 'rgba(30, 34, 52, 0)');
        grad.addColorStop(0.5, `rgba(30, 34, 52, ${0.04 + hash(i + 12) * 0.05})`);
        grad.addColorStop(1, 'rgba(30, 34, 52, 0)');
        g.fillStyle = grad;
        g.fillRect(x + dx, y + dy, wd, len);
      });
    }

    // микропоры (тёмная точка + светлый отблеск)
    for (let i = 0; i < 240; i++) {
      const x = hash(i * 3 + 21) * S;
      const y = hash(i * 5 + 22) * S;
      const r = 0.7 + hash(i * 7 + 23) * 1.3;
      forWrap(S, x - r, y - r, r * 2 + 1.5, r * 2 + 1.5, (dx, dy) => {
        g.fillStyle = `rgba(28, 30, 46, ${0.2 + hash(i + 24) * 0.2})`;
        g.beginPath();
        g.arc(x + dx, y + dy, r, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(255, 255, 255, 0.18)';
        g.beginPath();
        g.arc(x + dx + 0.8, y + dy + 0.8, r * 0.6, 0, Math.PI * 2);
        g.fill();
      });
    }

    // швы опалубочных щитов 128×128: тёмная линия + светлая кромка
    for (const pos of [0, 128]) {
      for (let k = -1; k <= 1; k++) {
        const p = pos + k * S;
        g.fillStyle = 'rgba(20, 22, 34, 0.32)';
        g.fillRect(p - 1, 0, 2, S);
        g.fillRect(0, p - 1, S, 2);
        g.fillStyle = 'rgba(255, 255, 255, 0.14)';
        g.fillRect(p + 1, 0, 1, S);
        g.fillRect(0, p + 1, S, 1);
      }
    }

    // отверстия стяжек опалубки в углах щитов
    for (const px of [0, 128]) {
      for (const py of [0, 128]) {
        for (const hx of [24, 104]) {
          for (const hy of [24, 104]) {
            const cx = px + hx;
            const cy = py + hy;
            g.fillStyle = 'rgba(255, 255, 255, 0.22)';
            g.beginPath();
            g.arc(cx + 0.8, cy + 0.9, 4.2, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = 'rgba(26, 28, 42, 0.62)';
            g.beginPath();
            g.arc(cx, cy, 3.6, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = 'rgba(8, 8, 16, 0.7)';
            g.beginPath();
            g.arc(cx - 0.3, cy - 0.3, 1.9, 0, Math.PI * 2);
            g.fill();
          }
        }
      }
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════════
//  ЧАСТЬ A2
// ═══════════════════════════════════════════════════════════════════════════

/** Шляпка гвоздя/заклёпки: тень, металлический шарик, блик. */
function nailHead(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.fillStyle = 'rgba(0, 0, 0, 0.4)';
  g.beginPath();
  g.arc(x + r * 0.28, y + r * 0.4, r + 0.6, 0, Math.PI * 2);
  g.fill();
  const grad = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  grad.addColorStop(0, 'hsl(220, 8%, 70%)');
  grad.addColorStop(1, 'hsl(220, 12%, 18%)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(255, 255, 255, 0.75)';
  g.beginPath();
  g.arc(x - r * 0.36, y - r * 0.4, r * 0.26, 0, Math.PI * 2);
  g.fill();
}

/**
 * Доска с древесными волокнами, кольцами и сучком. Рисуется в локальных
 * координатах (длина вдоль X). Волокна периодичны по длине (целое число
 * периодов синуса), поэтому доска тайлится по горизонтали без швов.
 */
function paintPlank(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  len: number,
  thick: number,
  seed: number,
  hue: number,
  sat: number,
  light: number,
  knots = true,
): void {
  g.save();
  g.beginPath();
  g.rect(x, y, len, thick);
  g.clip();

  const base = g.createLinearGradient(0, y, 0, y + thick);
  base.addColorStop(0, `hsl(${hue}, ${sat}%, ${light + 3}%)`);
  base.addColorStop(1, `hsl(${hue}, ${sat}%, ${light - 3}%)`);
  g.fillStyle = base;
  g.fillRect(x, y, len, thick);

  // мягкие годичные кольца: широкие полупрозрачные волнистые полосы
  const bands = Math.max(3, Math.round(thick / 18));
  for (let k = 0; k < bands; k++) {
    const by = y + hash(seed * 3 + k * 7 + 1) * thick;
    const amp = 1 + hash(seed + k * 5 + 2) * 3;
    const per = 1 + Math.floor(hash(seed + k * 11 + 3) * 2);
    const ph = hash(seed + k * 13 + 4) * Math.PI * 2;
    g.strokeStyle = `rgba(80, 40, 12, ${0.05 + hash(seed + k * 17) * 0.05})`;
    g.lineWidth = 5 + hash(seed + k * 19) * 8;
    g.beginPath();
    for (let px = 0; px <= len; px += 10) {
      const py = by + Math.sin((px / len) * Math.PI * 2 * per + ph) * amp;
      if (px === 0) g.moveTo(x + px, py);
      else g.lineTo(x + px, py);
    }
    g.stroke();
  }

  // тонкие волокна
  const fibers = Math.round(thick / 2.6);
  for (let k = 0; k < fibers; k++) {
    const fy = y + hash(seed * 5 + k * 3 + 6) * thick;
    const amp = 0.6 + hash(seed + k * 7 + 7) * 2.2;
    const per = 1 + Math.floor(hash(seed + k * 9 + 8) * 3);
    const ph = hash(seed + k * 11 + 9) * Math.PI * 2;
    const dark = hash(seed + k * 13 + 10) > 0.35;
    const a = 0.06 + hash(seed + k * 15 + 11) * 0.12;
    g.strokeStyle = dark ? `rgba(72, 36, 10, ${a})` : `rgba(255, 224, 176, ${a * 0.7})`;
    g.lineWidth = 0.8 + hash(seed + k * 17 + 12) * 0.9;
    g.beginPath();
    for (let px = 0; px <= len; px += 8) {
      const py = fy + Math.sin((px / len) * Math.PI * 2 * per + ph) * amp;
      if (px === 0) g.moveTo(x + px, py);
      else g.lineTo(x + px, py);
    }
    g.stroke();
  }

  // сучок: концентрические кольца вокруг тёмной сердцевины
  if (knots && len > 180 && thick > 40 && hash(seed + 21) > 0.5) {
    const kx = x + 70 + hash(seed + 22) * (len - 140);
    const ky = y + thick * (0.32 + hash(seed + 23) * 0.36);
    const rx = 15 + hash(seed + 24) * 9;
    const ry = rx * 0.42;
    g.fillStyle = 'rgba(255, 230, 190, 0.05)';
    g.beginPath();
    g.ellipse(kx, ky, rx * 2.1, ry * 2.4, 0, 0, Math.PI * 2);
    g.fill();
    for (let k = 4; k >= 1; k--) {
      g.strokeStyle = `rgba(58, 27, 8, ${0.10 + (4 - k) * 0.04})`;
      g.lineWidth = 1.4;
      g.beginPath();
      g.ellipse(kx, ky, rx * (k / 4) * 1.5, ry * (k / 4) * 1.5, 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = 'rgba(48, 22, 6, 0.6)';
    g.beginPath();
    g.ellipse(kx, ky, rx * 0.4, ry * 0.4, 0, 0, Math.PI * 2);
    g.fill();
  }

  // кромки: блик сверху, тень на стыке снизу
  g.fillStyle = 'rgba(255, 235, 200, 0.22)';
  g.fillRect(x, y, len, 1.6);
  const sh = g.createLinearGradient(0, y + thick - 5, 0, y + thick);
  sh.addColorStop(0, 'rgba(34, 14, 4, 0)');
  sh.addColorStop(1, 'rgba(34, 14, 4, 0.5)');
  g.fillStyle = sh;
  g.fillRect(x, y + thick - 5, len, 5);
  g.restore();
}

// ───────────────────────── 4. КИРПИЧ (512×512) ─────────────────────────

export function brickTexture(hue: number, sat: number, light: number): THREE.CanvasTexture {
  return tiledTex(512, 1, 1, 4, (g, S) => {
    const mortarSat = Math.max(8, sat - 18);
    const mortarL = light + 11;

    // матовый неравномерный раствор
    g.fillStyle = `hsl(${hue}, ${mortarSat}%, ${mortarL}%)`;
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 1100; i++) {
      const l = mortarL + (hash(i * 3 + 61) - 0.5) * 16;
      g.fillStyle = `hsla(${hue}, ${mortarSat}%, ${l}%, ${0.25 + hash(i * 5 + 62) * 0.3})`;
      const sz = 1 + hash(i * 7 + 63) * 2.4;
      g.fillRect(hash(i * 11 + 64) * (S - 3), hash(i * 13 + 65) * (S - 3), sz, sz);
    }

    const rows = 8;
    const bh = S / rows; // 64
    const bw = S / 4; // 128
    for (let r = 0; r < rows; r++) {
      const off = r % 2 === 0 ? 0 : bw / 2;
      for (let c = -1; c <= 4; c++) {
        const cm = ((c % 4) + 4) % 4; // период текстуры — 4 кирпича в ряду
        const seed = r * 17 + cm * 5 + hue;
        const t = hash(seed);
        const x = c * bw + off + 3;
        const y = r * bh + 3;
        const w = bw - 6;
        const h = bh - 6;
        const l0 = light + (t - 0.5) * 9;
        const hh = hue + (hash(seed + 2) - 0.5) * 6;

        // тень кирпича в шве
        g.fillStyle = 'rgba(40, 22, 14, 0.30)';
        roundRect(g, x + 1, y + 3, w, h, 6);
        g.fill();

        g.save();
        roundRect(g, x, y, w, h, 6);
        g.clip();
        const fill = g.createLinearGradient(x, y, x + w * 0.5, y + h);
        fill.addColorStop(0, `hsl(${hh}, ${sat}%, ${l0 + 4.5}%)`);
        fill.addColorStop(1, `hsl(${hh + 2}, ${sat}%, ${l0 - 4.5}%)`);
        g.fillStyle = fill;
        g.fillRect(x, y, w, h);

        // тёплые подпалины обожжённой глины
        for (let k = 0; k < 3; k++) {
          const px = x + hash(seed * 3 + k * 7 + 1) * w;
          const py = y + hash(seed * 5 + k * 11 + 2) * h;
          const pr = 16 + hash(seed + k * 13) * 26;
          const dark = hash(seed + k * 17 + 3) > 0.45;
          const grad = g.createRadialGradient(px, py, 0, px, py, pr);
          grad.addColorStop(0, dark ? 'rgba(60, 22, 8, 0.12)' : 'rgba(255, 210, 170, 0.09)');
          grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
          g.fillStyle = grad;
          g.fillRect(x, y, w, h);
        }
        // пористая фактура глины
        for (let k = 0; k < 46; k++) {
          const px = x + 3 + hash(seed * 7 + k * 5 + 4) * (w - 6);
          const py = y + 3 + hash(seed * 9 + k * 3 + 5) * (h - 6);
          const pr = 0.8 + hash(seed + k * 19) * 1.4;
          g.fillStyle = `rgba(52, 22, 10, ${0.10 + hash(seed + k * 23) * 0.14})`;
          g.beginPath();
          g.arc(px, py, pr, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = 'rgba(255, 220, 190, 0.07)';
          g.beginPath();
          g.arc(px + 0.9, py + 0.9, pr * 0.6, 0, Math.PI * 2);
          g.fill();
        }
        // объёмный край: верхний скос светлее, низ темнее
        g.fillStyle = 'rgba(255, 236, 214, 0.24)';
        g.fillRect(x, y, w, 3.5);
        g.fillRect(x, y, 2.5, h);
        g.fillStyle = 'rgba(40, 16, 8, 0.30)';
        g.fillRect(x, y + h - 4, w, 4);
        g.fillRect(x + w - 3, y, 3, h);
        g.restore();
      }
    }
  });
}

// ───────────────────────── 5. ЧЕРЕПИЦА (512×512) ─────────────────────────

/** Контур черепицы: прямые бока и мягкая округлая нижняя кромка. */
function tilePath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x, y + h * 0.62);
  g.bezierCurveTo(x, y + h * 1.05, x + w * 0.2, y + h * 1.28, x + w / 2, y + h * 1.28);
  g.bezierCurveTo(x + w * 0.8, y + h * 1.28, x + w, y + h * 1.05, x + w, y + h * 0.62);
  g.lineTo(x + w, y);
  g.closePath();
}

export function roofTexture(hue: number, sat: number, light: number): THREE.CanvasTexture {
  return tiledTex(512, 0.22, 0.22, 4, (g, S) => {
    g.fillStyle = `hsl(${hue}, ${sat}%, ${light - 18}%)`;
    g.fillRect(0, 0, S, S);

    const rows = 8;
    const th = S / rows; // 64
    const tw = S / 4; // 128

    const drawRow = (r: number, dy: number, clipH: number): void => {
      const off = r % 2 === 0 ? 0 : tw / 2;
      for (let c = -1; c <= 4; c++) {
        const cm = ((c % 4) + 4) % 4;
        const seed = r * 13 + cm * 7 + hue;
        const t = hash(seed);
        const x = c * tw + off + 2;
        const y = r * th + dy;
        const w = tw - 4;
        const l0 = light + (t - 0.5) * 9;
        const hh = hue + (hash(seed + 2) - 0.5) * 7;

        g.save();
        if (clipH > 0) {
          g.beginPath();
          g.rect(0, 0, S, clipH);
          g.clip();
        }
        // чёткая (почти без размытия) тень от нахлёста на нижний ряд
        g.shadowColor = 'rgba(8, 4, 2, 0.62)';
        g.shadowBlur = 3;
        g.shadowOffsetY = 6;
        tilePath(g, x, y, w, th);
        g.fillStyle = `hsl(${hh}, ${sat}%, ${l0}%)`;
        g.fill();
        g.shadowColor = 'transparent';
        g.shadowBlur = 0;
        g.shadowOffsetY = 0;

        tilePath(g, x, y, w, th);
        g.save();
        g.clip();
        const body = g.createLinearGradient(0, y, 0, y + th * 1.28);
        body.addColorStop(0, `hsla(${hh}, ${sat}%, ${l0 + 7}%, 1)`);
        body.addColorStop(0.55, `hsla(${hh}, ${sat}%, ${l0}%, 1)`);
        body.addColorStop(1, `hsla(${hh}, ${sat}%, ${l0 - 8}%, 1)`);
        g.fillStyle = body;
        g.fillRect(x, y, w, th * 1.3);
        // мягкий блик сверху
        const gloss = g.createLinearGradient(0, y, 0, y + th * 0.55);
        gloss.addColorStop(0, 'rgba(255, 245, 230, 0.22)');
        gloss.addColorStop(1, 'rgba(255, 245, 230, 0)');
        g.fillStyle = gloss;
        g.fillRect(x, y, w, th * 0.55);
        // продольные прожилки глазури
        for (let k = 0; k < 4; k++) {
          const lx = x + w * (0.18 + 0.21 * k) + (hash(seed + k * 5) - 0.5) * 6;
          g.fillStyle = 'rgba(0, 0, 0, 0.07)';
          g.fillRect(lx, y + 4, 2, th * 1.0);
          g.fillStyle = 'rgba(255, 240, 220, 0.06)';
          g.fillRect(lx + 2, y + 4, 1.5, th * 1.0);
        }
        g.restore();
        // тёмная окантовка нижней кромки
        tilePath(g, x, y, w, th);
        g.strokeStyle = 'rgba(20, 8, 4, 0.34)';
        g.lineWidth = 2;
        g.stroke();
        g.restore();
      }
    };

    // нижние ряды рисуются раньше верхних: верхний ряд нахлёстом перекрывает нижний
    for (let r = rows - 1; r >= 0; r--) drawRow(r, 0, 0);
    // нахлёст последнего ряда на первый через край текстуры (бесшовный стык)
    drawRow(rows - 1, -S, th * 0.5);
  });
}

// ───────────────────────── 6. ДЕРЕВО: ДОСКИ И ЯЩИК ─────────────────────────

/** Дощатая текстура для полок стеллажей и веранды (бесшовная по обеим осям). */
export function woodTexture(repX = 1, repY = 1): THREE.CanvasTexture {
  return tiledTex(512, repX, repY, 4, (g, S) => {
    const planks = 8;
    const ph = S / planks; // 64
    g.fillStyle = 'hsl(24, 40%, 20%)';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < planks; i++) {
      const l = 50 + (hash(i * 3 + 70) - 0.5) * 10;
      paintPlank(g, 0, i * ph + 1.5, S, ph - 3, i * 29 + 71, 28 + (hash(i + 72) - 0.5) * 6, 46, l);
      // торцевой стык доски и гвозди рядом с ним
      const jx = 90 + hash(i * 5 + 73) * (S - 180);
      g.fillStyle = 'rgba(30, 12, 4, 0.55)';
      g.fillRect(jx - 1, i * ph + 1.5, 2, ph - 3);
      g.fillStyle = 'rgba(255, 230, 190, 0.18)';
      g.fillRect(jx + 1, i * ph + 1.5, 1, ph - 3);
      nailHead(g, jx - 12, i * ph + ph * 0.3, 2.6);
      nailHead(g, jx - 12, i * ph + ph * 0.7, 2.6);
      nailHead(g, jx + 12, i * ph + ph * 0.3, 2.6);
      nailHead(g, jx + 12, i * ph + ph * 0.7, 2.6);
    }
  });
}

/** Скошенный брусок обвязки/уголок: кованая тёмная скоба с блеском. */
function ironBracket(g: CanvasRenderingContext2D, x: number, y: number, sx: number, sy: number): void {
  g.save();
  g.translate(x, y);
  g.scale(sx, sy);
  g.fillStyle = 'rgba(0, 0, 0, 0.38)';
  g.fillRect(13, 14, 100, 22);
  g.fillRect(13, 14, 22, 100);
  const arm = g.createLinearGradient(0, 8, 0, 30);
  arm.addColorStop(0, 'hsl(220, 10%, 30%)');
  arm.addColorStop(1, 'hsl(220, 14%, 14%)');
  g.fillStyle = arm;
  g.fillRect(8, 8, 100, 22);
  const arm2 = g.createLinearGradient(8, 0, 30, 0);
  arm2.addColorStop(0, 'hsl(220, 10%, 30%)');
  arm2.addColorStop(1, 'hsl(220, 14%, 14%)');
  g.fillStyle = arm2;
  g.fillRect(8, 8, 22, 100);
  g.fillStyle = 'rgba(255, 255, 255, 0.22)';
  g.fillRect(8, 8, 100, 2);
  g.fillRect(8, 8, 2, 100);
  nailHead(g, 19, 19, 4.4);
  nailHead(g, 92, 19, 4);
  nailHead(g, 19, 92, 4);
  g.restore();
}

export function crateTexture(): THREE.CanvasTexture {
  return canvasTex(512, 512, (g, w, h) => {
    const planks = 6;
    const ph = h / planks;
    for (let i = 0; i < planks; i++) {
      paintPlank(g, 0, i * ph, w, ph, i * 13 + 40, 28, 44, 49 + (hash(i + 40) - 0.5) * 8);
    }

    const fr = 48;
    const iw = w - fr * 2;
    const ih = h - fr * 2;

    // диагональная рейка с тенью на досках
    const len = Math.hypot(iw, ih);
    const ang = Math.atan2(ih, iw);
    g.save();
    g.translate(w / 2 + 6, h / 2 + 9);
    g.rotate(ang);
    g.shadowColor = 'rgba(20, 8, 2, 0.6)';
    g.shadowBlur = 12;
    g.fillStyle = 'rgba(25, 12, 4, 0.5)';
    g.fillRect(-len / 2, -22, len, 44);
    g.restore();
    g.save();
    g.translate(w / 2, h / 2);
    g.rotate(ang);
    paintPlank(g, -len / 2, -22, len, 44, 91, 30, 46, 44);
    nailHead(g, -len / 2 + 58, 0, 4);
    nailHead(g, len / 2 - 58, 0, 4);
    g.restore();

    // тень внутренней кромки рамы на досках
    const shades: Array<[number, number, number, number, number, number, number, number]> = [
      [0, fr, 0, fr + 16, 0, fr, w, 16],
      [0, h - fr, 0, h - fr - 16, 0, h - fr - 16, w, 16],
      [fr, 0, fr + 16, 0, fr, 0, 16, h],
      [w - fr, 0, w - fr - 16, 0, w - fr - 16, 0, 16, h],
    ];
    for (const [x0, y0, x1, y1, rx, ry, rw, rh] of shades) {
      const grad = g.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, 'rgba(20, 8, 2, 0.5)');
      grad.addColorStop(1, 'rgba(20, 8, 2, 0)');
      g.fillStyle = grad;
      g.fillRect(rx, ry, rw, rh);
    }

    // скошенная деревянная рама (поверх рейки)
    paintPlank(g, 0, 0, w, fr, 101, 27, 44, 36, false);
    paintPlank(g, 0, h - fr, w, fr, 103, 27, 44, 36, false);
    g.save();
    g.translate(0, h - fr);
    g.rotate(-Math.PI / 2);
    paintPlank(g, 0, 0, h - fr * 2, fr, 105, 27, 44, 34, false);
    g.restore();
    g.save();
    g.translate(w - fr, h - fr);
    g.rotate(-Math.PI / 2);
    paintPlank(g, 0, 0, h - fr * 2, fr, 107, 27, 44, 34, false);
    g.restore();
    // фаска рамы по внутреннему и внешнему краю
    g.fillStyle = 'rgba(255, 232, 196, 0.22)';
    g.fillRect(0, fr - 3, w, 3);
    g.fillRect(fr - 3, fr, 3, ih);
    g.fillStyle = 'rgba(28, 12, 4, 0.55)';
    g.fillRect(0, h - fr, w, 3);
    g.fillRect(w - fr, fr, 3, ih);
    g.fillStyle = 'rgba(28, 12, 4, 0.5)';
    g.fillRect(0, fr, w, 0);
    g.fillRect(fr, fr, 0, ih);

    // гвозди по рамам
    for (const k of [0.3, 0.5, 0.7]) {
      nailHead(g, w * k, fr / 2, 3);
      nailHead(g, w * k, h - fr / 2, 3);
      nailHead(g, fr / 2, h * k, 3);
      nailHead(g, w - fr / 2, h * k, 3);
    }

    // кованые уголки
    ironBracket(g, 0, 0, 1, 1);
    ironBracket(g, w, 0, -1, 1);
    ironBracket(g, 0, h, 1, -1);
    ironBracket(g, w, h, -1, -1);
  });
}

// ─────────── 7. МЕТАЛЛ, КОРА, ХВОЯ (256×256) — НОВЫЕ ТЕКСТУРЫ ───────────

/**
 * Гофрированный металл: вертикальные рёбра, потёртости. Нейтрально-светлый,
 * поэтому цвет контейнера/колонки задаётся цветом материала (умножением).
 */
export function metalTexture(repX = 1, repY = 1): THREE.CanvasTexture {
  return tiledTex(256, repX, repY, 8, (g, S) => {
    g.fillStyle = 'hsl(215, 6%, 76%)';
    g.fillRect(0, 0, S, S);

    const ribW = 16; // 16 рёбер — целое число на тайл
    for (let i = 0; i < S / ribW; i++) {
      const x = i * ribW;
      const grad = g.createLinearGradient(x, 0, x + ribW, 0);
      grad.addColorStop(0, 'hsl(215, 6%, 56%)');
      grad.addColorStop(0.3, 'hsl(215, 6%, 86%)');
      grad.addColorStop(0.62, 'hsl(215, 6%, 79%)');
      grad.addColorStop(1, 'hsl(215, 6%, 52%)');
      g.fillStyle = grad;
      g.fillRect(x, 0, ribW, S);
      g.fillStyle = 'rgba(0, 0, 0, 0.22)';
      g.fillRect(x + ribW - 1.5, 0, 1.5, S);
      g.fillStyle = 'rgba(255, 255, 255, 0.28)';
      g.fillRect(x + 3, 0, 1.5, S);
    }

    // потемнения и грязь вдоль рёбер
    for (let i = 0; i < 18; i++) {
      const r = 20 + hash(i * 3 + 1) * 40;
      softBlotch(g, S, hash(i * 5 + 2) * S, hash(i * 7 + 3) * S, r, '40, 36, 34', 0.10);
    }

    // царапины и потёртости краски
    g.lineCap = 'round';
    for (let i = 0; i < 46; i++) {
      const x = hash(i * 3 + 31) * S;
      const y = hash(i * 5 + 32) * S;
      const len = 8 + hash(i * 7 + 33) * 36;
      const ang = Math.PI / 2 + (hash(i * 11 + 34) - 0.5) * 0.7;
      const light = hash(i * 13 + 35) > 0.4;
      const ex = Math.cos(ang) * len;
      const ey = Math.sin(ang) * len;
      forWrap(S, x - 40, y - 40, 80, 80, (dx, dy) => {
        g.strokeStyle = light ? 'rgba(255, 255, 255, 0.28)' : 'rgba(30, 28, 30, 0.22)';
        g.lineWidth = 0.8 + hash(i + 36) * 0.8;
        g.beginPath();
        g.moveTo(x + dx, y + dy);
        g.lineTo(x + dx + ex, y + dy + ey);
        g.stroke();
      });
    }
    // сколы краски до светлого металла
    for (let i = 0; i < 40; i++) {
      const x = hash(i * 3 + 51) * S;
      const y = hash(i * 5 + 52) * S;
      const sz = 1.2 + hash(i * 7 + 53) * 2.4;
      forWrap(S, x, y, sz, sz, (dx, dy) => {
        g.fillStyle = 'rgba(255, 255, 255, 0.4)';
        g.fillRect(x + dx, y + dy, sz, sz * 0.7);
      });
    }
  });
}

/** Тёплая бороздчатая кора. Умеренно светлая: цвет ствола подбирается материалом. */
export function barkTexture(repX = 1, repY = 1): THREE.CanvasTexture {
  return tiledTex(256, repX, repY, 4, (g, S) => {
    g.fillStyle = 'hsl(28, 32%, 44%)';
    g.fillRect(0, 0, S, S);

    // крупные пятна тона
    for (let i = 0; i < 22; i++) {
      const dark = hash(i * 7 + 2) > 0.5;
      softBlotch(
        g,
        S,
        hash(i * 5 + 3) * S,
        hash(i * 11 + 4) * S,
        18 + hash(i * 3 + 1) * 34,
        dark ? '40, 20, 8' : '220, 170, 110',
        dark ? 0.16 : 0.12,
      );
    }

    // вертикальные волокна/пластины (периодичны по вертикали)
    const strand = (x: number, wd: number, per: number, ph: number, amp: number, style: string): void => {
      for (let k = -1; k <= 1; k++) {
        const ox = k * S;
        g.strokeStyle = style;
        g.lineWidth = wd;
        g.beginPath();
        for (let py = 0; py <= S; py += 8) {
          const px = x + ox + Math.sin((py / S) * Math.PI * 2 * per + ph) * amp;
          if (py === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.stroke();
      }
    };
    for (let i = 0; i < 80; i++) {
      const dark = hash(i * 3 + 11) > 0.5;
      strand(
        hash(i * 5 + 12) * S,
        2 + hash(i * 7 + 13) * 4,
        1 + Math.floor(hash(i * 11 + 14) * 3),
        hash(i * 13 + 15) * Math.PI * 2,
        1.5 + hash(i * 17 + 16) * 4,
        dark ? `rgba(46, 22, 8, ${0.14 + hash(i + 17) * 0.2})` : `rgba(235, 190, 135, ${0.10 + hash(i + 18) * 0.16})`,
      );
    }
    // глубокие борозды: тёмная полоса + светлый гребень рядом
    for (let i = 0; i < 14; i++) {
      const x = hash(i * 3 + 61) * S;
      const per = 1 + Math.floor(hash(i * 5 + 62) * 2);
      const ph = hash(i * 7 + 63) * Math.PI * 2;
      const amp = 2 + hash(i * 11 + 64) * 4;
      strand(x, 3 + hash(i + 65) * 3, per, ph, amp, 'rgba(26, 12, 4, 0.55)');
      strand(x + 4, 1.4, per, ph, amp, 'rgba(240, 200, 150, 0.20)');
    }
    // короткие поперечные трещинки
    for (let i = 0; i < 40; i++) {
      const x = hash(i * 3 + 71) * S;
      const y = hash(i * 5 + 72) * S;
      const len = 6 + hash(i * 7 + 73) * 14;
      forWrap(S, x, y, len, 4, (dx, dy) => {
        g.strokeStyle = 'rgba(30, 14, 6, 0.3)';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x + dx, y + dy);
        g.lineTo(x + dx + len, y + dy + (hash(i + 74) - 0.5) * 3);
        g.stroke();
      });
    }
  });
}

/** Мягкая хвоя/листва: тёмная глубина, средний слой, светлые кончики. */
export function foliageTexture(repX = 1, repY = 1): THREE.CanvasTexture {
  return tiledTex(256, repX, repY, 4, (g, S) => {
    g.fillStyle = 'hsl(128, 42%, 22%)';
    g.fillRect(0, 0, S, S);

    for (let i = 0; i < 20; i++) {
      const dark = hash(i * 7 + 2) > 0.5;
      softBlotch(
        g,
        S,
        hash(i * 5 + 3) * S,
        hash(i * 11 + 4) * S,
        24 + hash(i * 3 + 1) * 40,
        dark ? '6, 40, 14' : '120, 200, 80',
        dark ? 0.22 : 0.14,
      );
    }

    g.lineCap = 'round';
    const needle = (
      seed: number,
      minLen: number,
      maxLen: number,
      width: number,
      from: number,
      color: string,
    ): void => {
      const x = hash(seed * 3 + 1) * S;
      const y = hash(seed * 5 + 2) * S;
      const ang = hash(seed * 7 + 3) * Math.PI * 2;
      const len = minLen + hash(seed * 11 + 4) * (maxLen - minLen);
      const cx = Math.cos(ang);
      const cy = Math.sin(ang);
      forWrap(S, x - len, y - len, len * 2, len * 2, (dx, dy) => {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(x + dx + cx * len * from, y + dy + cy * len * from);
        g.lineTo(x + dx + cx * len, y + dy + cy * len);
        g.stroke();
      });
    };
    // тёмная глубина
    for (let i = 0; i < 280; i++) {
      needle(i + 100, 16, 26, 2.4, 0, `hsla(130, 46%, ${14 + hash(i) * 8}%, 0.6)`);
    }
    // средний слой
    for (let i = 0; i < 300; i++) {
      needle(i + 500, 12, 20, 2, 0, `hsla(${110 + hash(i + 3) * 22}, 50%, ${28 + hash(i) * 10}%, 0.6)`);
    }
    // светлые кончики
    for (let i = 0; i < 320; i++) {
      needle(i + 900, 10, 18, 1.8, 0.55, `hsla(${82 + hash(i + 7) * 28}, 62%, ${54 + hash(i) * 14}%, 0.8)`);
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════════
//  ЧАСТЬ A3
// ═══════════════════════════════════════════════════════════════════════════

// ───────────────────── 8. СТЕКЛО ОКОН (256×256) — НОВАЯ ─────────────────────

export function windowGlassTexture(): THREE.CanvasTexture {
  return canvasTex(256, 256, (g, w, h) => {
    // бирюзовый градиент глубины комнаты
    const depth = g.createLinearGradient(0, 0, 0, h);
    depth.addColorStop(0, 'hsl(186, 72%, 64%)');
    depth.addColorStop(0.55, 'hsl(194, 74%, 42%)');
    depth.addColorStop(1, 'hsl(204, 78%, 26%)');
    g.fillStyle = depth;
    g.fillRect(0, 0, w, h);

    // глубина помещения: тёмный центр и тёплый свет у нижнего края
    const room = g.createRadialGradient(w * 0.5, h * 0.62, 6, w * 0.5, h * 0.62, w * 0.62);
    room.addColorStop(0, 'rgba(4, 28, 44, 0.42)');
    room.addColorStop(1, 'rgba(4, 28, 44, 0)');
    g.fillStyle = room;
    g.fillRect(0, 0, w, h);
    const floor = g.createLinearGradient(0, h * 0.8, 0, h);
    floor.addColorStop(0, 'rgba(255, 214, 140, 0)');
    floor.addColorStop(1, 'rgba(255, 214, 140, 0.20)');
    g.fillStyle = floor;
    g.fillRect(0, h * 0.8, w, h * 0.2);

    // диагональные блики неба
    g.save();
    g.fillStyle = 'rgba(255, 255, 255, 0.30)';
    g.beginPath();
    g.moveTo(w * 0.08, 0);
    g.lineTo(w * 0.34, 0);
    g.lineTo(w * 0.04, h * 0.62);
    g.lineTo(0, h * 0.62);
    g.lineTo(0, h * 0.2);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(255, 255, 255, 0.15)';
    g.beginPath();
    g.moveTo(w * 0.46, 0);
    g.lineTo(w * 0.56, 0);
    g.lineTo(w * 0.2, h * 0.9);
    g.lineTo(w * 0.1, h * 0.9);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(255, 255, 255, 0.10)';
    g.beginPath();
    g.moveTo(w * 0.64, h);
    g.lineTo(w * 0.78, h);
    g.lineTo(w, h * 0.46);
    g.lineTo(w, h * 0.34);
    g.closePath();
    g.fill();
    g.restore();

    // тень от рамы сверху
    const frame = g.createLinearGradient(0, 0, 0, h * 0.2);
    frame.addColorStop(0, 'rgba(0, 12, 24, 0.5)');
    frame.addColorStop(1, 'rgba(0, 12, 24, 0)');
    g.fillStyle = frame;
    g.fillRect(0, 0, w, h * 0.2);
    const side = g.createLinearGradient(0, 0, w * 0.1, 0);
    side.addColorStop(0, 'rgba(0, 12, 24, 0.28)');
    side.addColorStop(1, 'rgba(0, 12, 24, 0)');
    g.fillStyle = side;
    g.fillRect(0, 0, w * 0.1, h);

    // тонкая светлая кромка стекла
    g.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    g.lineWidth = 2;
    g.strokeRect(2, 2, w - 4, h - 4);
  });
}

// ─────────────── 9. ПОРТАЛЫ: ВИХРЬ И РУНИЧЕСКИЙ КРУГ (512×512) ───────────────

/** Прозрачный спиральный вихрь. Белый: оттенок задаёт цвет материала портала. */
export function portalVortexTexture(): THREE.CanvasTexture {
  return canvasTex(512, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const R = w * 0.5;
    const arms = 5;
    const steps = 140;
    g.lineCap = 'round';
    g.lineJoin = 'round';

    // три прохода: широкое свечение, тело потока, яркая сердцевина
    const passes: Array<[number, number, number]> = [
      [1.0, 0.16, 2.2],
      [0.55, 0.42, 1.2],
      [0.22, 0.9, 0.55],
    ];
    for (const [wk, alpha, spin] of passes) {
      for (let a = 0; a < arms; a++) {
        const th0 = (a / arms) * Math.PI * 2 + (spin - 1.2) * 0.05;
        let px = cx;
        let py = cy;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const r = R * (0.05 + 0.93 * t);
          const th = th0 + t * 5.2;
          const x = cx + Math.cos(th) * r;
          const y = cy + Math.sin(th) * r;
          if (i > 0) {
            g.strokeStyle = `rgba(255, 255, 255, ${alpha * (1 - t * 0.55) * (0.55 + 0.45 * hash(a * 31 + i * 0.37))})`;
            g.lineWidth = (26 * (1 - t) + 3) * wk;
            g.beginPath();
            g.moveTo(px, py);
            g.lineTo(x, y);
            g.stroke();
          }
          px = x;
          py = y;
        }
      }
    }

    // искры вдоль потоков
    for (let i = 0; i < 130; i++) {
      const a = Math.floor(hash(i * 3 + 1) * arms);
      const t = 0.06 + hash(i * 5 + 2) * 0.9;
      const th = (a / arms) * Math.PI * 2 + t * 5.2 + (hash(i * 7 + 3) - 0.5) * 0.5;
      const r = R * (0.05 + 0.93 * t) + (hash(i * 11 + 4) - 0.5) * 26;
      const x = cx + Math.cos(th) * r;
      const y = cy + Math.sin(th) * r;
      const sz = 1.2 + hash(i * 13 + 5) * 3.2;
      const glow = g.createRadialGradient(x, y, 0, x, y, sz * 3);
      glow.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      glow.addColorStop(0.35, 'rgba(255, 255, 255, 0.35)');
      glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
      g.fillStyle = glow;
      g.fillRect(x - sz * 3, y - sz * 3, sz * 6, sz * 6);
    }

    // яркое ядро
    g.globalCompositeOperation = 'lighter';
    const core = g.createRadialGradient(cx, cy, 0, cx, cy, R * 0.38);
    core.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    core.addColorStop(0.35, 'rgba(255, 255, 255, 0.4)');
    core.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = core;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'source-over';

    // мягкое затухание к краю диска
    g.globalCompositeOperation = 'destination-in';
    const mask = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    mask.addColorStop(0, 'rgba(0, 0, 0, 1)');
    mask.addColorStop(0.78, 'rgba(0, 0, 0, 1)');
    mask.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = mask;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'source-over';
  });
}

/** Одна руна: вертикальный ствол и несколько ответвлений. */
function drawRune(g: CanvasRenderingContext2D, cx: number, cy: number, size: number, ang: number, seed: number): void {
  g.save();
  g.translate(cx, cy);
  g.rotate(ang + Math.PI / 2);
  g.beginPath();
  g.moveTo(0, -size);
  g.lineTo(0, size);
  const n = 2 + Math.floor(hash(seed + 1) * 2);
  for (let k = 0; k < n; k++) {
    const yy = (hash(seed + k * 3 + 2) - 0.5) * size * 1.4;
    const dir = hash(seed + k * 5 + 3) > 0.5 ? 1 : -1;
    g.moveTo(0, yy);
    g.lineTo(dir * size * 0.7, yy + (hash(seed + k * 7 + 4) - 0.2) * size * 0.8);
  }
  if (hash(seed + 9) > 0.55) {
    g.moveTo(-size * 0.5, -size * 0.5);
    g.lineTo(size * 0.5, -size * 0.1);
  }
  g.stroke();
  g.restore();
}

/** Прозрачный рунический круг активации на полу. Белый, тонируется материалом. */
/**
 * Металлическая платформа кабинки матча: тёмный стальной кант с фаской
 * (светлая кромка сверху/слева, тёмная снизу/справа), внутри светло-серая
 * матовая панель с рифлением, диагональным бликом, швами и угловыми заклёпками.
 */
export function podPadTexture(): THREE.CanvasTexture {
  return canvasTex(256, 256, (g, w, h) => {
    // стальной кант
    g.fillStyle = '#3a3f49';
    g.fillRect(0, 0, w, h);
    const rim = 22;
    // фаска канта: светлая сверху/слева, тёмная снизу/справа
    g.fillStyle = '#6f7684';
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(w, 0);
    g.lineTo(w - 4, 4);
    g.lineTo(4, 4);
    g.lineTo(4, h - 4);
    g.lineTo(0, h);
    g.closePath();
    g.fill();
    g.fillStyle = '#20242c';
    g.beginPath();
    g.moveTo(w, h);
    g.lineTo(0, h);
    g.lineTo(4, h - 4);
    g.lineTo(w - 4, h - 4);
    g.lineTo(w - 4, 4);
    g.lineTo(w, 0);
    g.closePath();
    g.fill();

    // внутренняя светло-серая панель
    const px = rim;
    const py = rim;
    const pw = w - rim * 2;
    const ph = h - rim * 2;
    g.fillStyle = '#b4b9c2';
    g.fillRect(px, py, pw, ph);

    // рифление: тонкие параллельные насечки
    g.save();
    g.beginPath();
    g.rect(px, py, pw, ph);
    g.clip();
    for (let y = py + 3; y < py + ph; y += 6) {
      g.fillStyle = 'rgba(255, 255, 255, 0.16)';
      g.fillRect(px, y, pw, 1.4);
      g.fillStyle = 'rgba(40, 46, 58, 0.18)';
      g.fillRect(px, y + 1.8, pw, 1.2);
    }
    // лёгкий диагональный отблеск
    const sheen = g.createLinearGradient(px, py, px + pw, py + ph);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(0.42, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.22)');
    sheen.addColorStop(0.58, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = sheen;
    g.fillRect(px, py, pw, ph);
    // мелкая матовая зернистость
    for (let i = 0; i < 260; i++) {
      const gx = px + hash(i * 3 + 1) * pw;
      const gy = py + hash(i * 3 + 2) * ph;
      g.fillStyle = hash(i * 3 + 3) > 0.5 ? 'rgba(255, 255, 255, 0.10)' : 'rgba(30, 36, 48, 0.10)';
      g.fillRect(gx, gy, 1.5, 1.5);
    }
    g.restore();

    // швы панели: крест посередине и рамка по периметру панели
    g.strokeStyle = 'rgba(30, 36, 48, 0.55)';
    g.lineWidth = 1.5;
    g.strokeRect(px + 0.75, py + 0.75, pw - 1.5, ph - 1.5);
    g.beginPath();
    g.moveTo(w / 2, py);
    g.lineTo(w / 2, py + ph);
    g.moveTo(px, h / 2);
    g.lineTo(px + pw, h / 2);
    g.stroke();
    g.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(w / 2 + 1.5, py);
    g.lineTo(w / 2 + 1.5, py + ph);
    g.moveTo(px, h / 2 + 1.5);
    g.lineTo(px + pw, h / 2 + 1.5);
    g.stroke();

    // заклёпки: 4 угловые + 4 по серединам сторон
    const ro = rim / 2;
    const rr = 4.2;
    for (const [rx, ry] of [
      [ro, ro],
      [w - ro, ro],
      [ro, h - ro],
      [w - ro, h - ro],
      [w / 2, ro],
      [w / 2, h - ro],
      [ro, h / 2],
      [w - ro, h / 2],
    ] as Array<[number, number]>) {
      nailHead(g, rx, ry, rr);
    }
  });
}

export function portalPadTexture(): THREE.CanvasTexture {
  return canvasTex(512, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const R = w * 0.48;

    // мягкое свечение диска
    const halo = g.createRadialGradient(cx, cy, 0, cx, cy, R * 1.04);
    halo.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
    halo.addColorStop(0.6, 'rgba(255, 255, 255, 0.14)');
    halo.addColorStop(0.9, 'rgba(255, 255, 255, 0.26)');
    halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = halo;
    g.beginPath();
    g.arc(cx, cy, R * 1.04, 0, Math.PI * 2);
    g.fill();

    g.shadowColor = 'rgba(255, 255, 255, 0.95)';
    g.shadowBlur = 14;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(255, 255, 255, 0.95)';

    // концентрические кольца
    for (const [rk, lw] of [[0.97, 6], [0.84, 2], [0.62, 3], [0.46, 2]] as Array<[number, number]>) {
      g.lineWidth = lw;
      g.beginPath();
      g.arc(cx, cy, R * rk, 0, Math.PI * 2);
      g.stroke();
    }

    // риски по внешнему кольцу
    g.lineWidth = 2;
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const r0 = R * (i % 4 === 0 ? 0.88 : 0.91);
      const r1 = R * 0.95;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      g.stroke();
    }

    // 16 рун между кольцами
    g.lineWidth = 2.4;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      drawRune(g, cx + Math.cos(a) * R * 0.73, cy + Math.sin(a) * R * 0.73, R * 0.075, a, i * 17 + 3);
    }

    // восьмиконечная звезда и внутренний многоугольник
    g.lineWidth = 2.4;
    for (const step of [3, 2]) {
      g.beginPath();
      for (let i = 0; i <= 8; i++) {
        const a = ((i * step) / 8) * Math.PI * 2 - Math.PI / 2;
        const rr = R * (step === 3 ? 0.62 : 0.46);
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cy, R * 0.12, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = 'rgba(255, 255, 255, 0.85)';
    g.beginPath();
    g.arc(cx, cy, R * 0.045, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.shadowColor = 'transparent';
  });
}

// ═══════════════════════════════════════════════════════════════════════════
//  ЧАСТЬ A4 — текст, рамки и табло в глянцевом комикс-стиле
// ═══════════════════════════════════════════════════════════════════════════

const INK = '#05020f';
const HEX6 = /^#[0-9a-f]{6}$/i;

/** Светлее (amt > 0) или темнее (amt < 0) на долю amt. Не-hex цвет возвращается как есть. */
export function shadeHex(hex: string, amt: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const t = amt < 0 ? 0 : 255;
  const k = Math.min(1, Math.abs(amt));
  const mix = (c: number): string => Math.round(c + (t - c) * k).toString(16).padStart(2, '0');
  return `#${mix((n >> 16) & 255)}${mix((n >> 8) & 255)}${mix(n & 255)}`;
}

export const BOARD_FONT = (size: number): string => `900 ${size}px system-ui, "Arial Black", Arial, sans-serif`;

/** Комикс-текст: мягкая объёмная тень, жирная тёмная обводка, градиентная заливка для hex-цветов. */
export function outlined(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  fill: string | CanvasGradient,
  align: CanvasTextAlign = 'center',
): void {
  g.font = BOARD_FONT(size);
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.miterLimit = 2;
  g.lineWidth = Math.max(5, size * 0.24);
  g.strokeStyle = 'rgba(0, 0, 0, 0.38)';
  g.strokeText(text, x, y + size * 0.05);
  g.strokeStyle = '#0a0a1a';
  g.strokeText(text, x, y);
  let paint: string | CanvasGradient = fill;
  if (typeof fill === 'string' && HEX6.test(fill)) {
    const grad = g.createLinearGradient(0, y - size * 0.5, 0, y + size * 0.5);
    grad.addColorStop(0, shadeHex(fill, 0.34));
    grad.addColorStop(0.55, fill);
    grad.addColorStop(1, shadeHex(fill, -0.16));
    paint = grad;
  }
  g.fillStyle = paint;
  g.fillText(text, x, y);
}

export function fitSize(g: CanvasRenderingContext2D, text: string, size: number, maxW: number, minSize: number): number {
  let sz = size;
  for (;;) {
    g.font = BOARD_FONT(sz);
    if (g.measureText(text).width + Math.max(5, sz * 0.24) <= maxW || sz <= minSize) return sz;
    sz -= 2;
  }
}

export function fitOutlined(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxW: number,
  size: number,
  fill: string,
  minSize = 32,
): void {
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

export const RARITY_ROWS: Array<{ id: Rarity; name: string; color: string }> = [
  { id: 'basic', name: 'BASIC', color: '#b8c0cc' },
  { id: 'uncommon', name: 'UNCOMMON', color: '#4fd36a' },
  { id: 'rare', name: 'RARE', color: '#4aa3ff' },
  { id: 'epic', name: 'EPIC', color: '#b35cff' },
  { id: 'legendary', name: 'LEGENDARY', color: '#ffd23d' },
  { id: 'mythic', name: 'MYTHIC', color: '#ff5050' },
  { id: 'godly', name: 'GODLY', color: '#ffd24a' },
  { id: 'exclusive', name: 'EXCLUSIVE', color: '#ff3df0' },
];

export function rarityColor(r: Rarity): string {
  for (let i = 0; i < RARITY_ROWS.length; i++) {
    if (RARITY_ROWS[i].id === r) return RARITY_ROWS[i].color;
  }
  return '#ffffff';
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export const POD_MAX_PLAYERS = 5;

// ───────────── статичные слои (кэш, чтобы не рисовать фон каждую секунду) ─────────────

const layerCache = new Map<string, HTMLCanvasElement>();

/** Возвращает кэшированный холст-слой нужного размера; рисует его один раз. */
export function cachedLayer(
  key: string,
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void,
): HTMLCanvasElement {
  const hit = layerCache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d');
  if (g) draw(g, w, h);
  layerCache.set(key, cv);
  return cv;
}

/** Блестящая заклёпка рамки. */
export function drawRivet(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.fillStyle = 'rgba(0, 0, 0, 0.5)';
  g.beginPath();
  g.arc(x + r * 0.2, y + r * 0.3, r + 1.2, 0, Math.PI * 2);
  g.fill();
  const grad = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  grad.addColorStop(0, '#f4f6fb');
  grad.addColorStop(0.55, '#9aa3b8');
  grad.addColorStop(1, '#3a4256');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 1.6;
  g.strokeStyle = INK;
  g.stroke();
}

/** Четырёхлучевая блестяшка. */
export function drawSparkle(g: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number): void {
  g.fillStyle = `rgba(255, 255, 255, ${alpha})`;
  g.beginPath();
  g.moveTo(x, y - r);
  g.quadraticCurveTo(x, y, x + r * 0.7, y);
  g.quadraticCurveTo(x, y, x, y + r);
  g.quadraticCurveTo(x, y, x - r * 0.7, y);
  g.quadraticCurveTo(x, y, x, y - r);
  g.closePath();
  g.fill();
}

/** Фон плаката в комикс-стиле: градиент, лучи, полутон в углах, виньетка. */
export function drawComicBackdrop(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  top: string,
  bottom: string,
  rays: string,
): void {
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, top);
  bg.addColorStop(1, bottom);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h * 0.52;
  const R = Math.hypot(w, h);
  const n = 36;
  g.fillStyle = rays;
  for (let i = 0; i < n; i += 2) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R);
    g.lineTo(cx + Math.cos(a1) * R, cy + Math.sin(a1) * R);
    g.closePath();
    g.fill();
  }

  // полутоновые точки в нижних углах
  g.fillStyle = 'rgba(255, 255, 255, 0.08)';
  const step = 18;
  const reach = w * 0.3;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const d = Math.min(Math.hypot(x, h - y), Math.hypot(w - x, h - y));
      const k = 1 - d / reach;
      if (k <= 0) continue;
      g.beginPath();
      g.arc(x, y, 1.2 + k * 3.8, 0, Math.PI * 2);
      g.fill();
    }
  }

  const vig = g.createRadialGradient(cx, cy, Math.min(w, h) * 0.3, cx, cy, Math.hypot(w, h) * 0.6);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
  g.fillStyle = vig;
  g.fillRect(0, 0, w, h);
}

/** Рамка плаката: тёмный борт, светлая кромка, цветная линия, заклёпки и верхний глянец. */
export function drawComicFrame(g: CanvasRenderingContext2D, w: number, h: number, accent: string): void {
  // глянцевый блик на верхней части
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(w, 0);
  g.lineTo(w, h * 0.17);
  g.quadraticCurveTo(w / 2, h * 0.30, 0, h * 0.17);
  g.closePath();
  const gloss = g.createLinearGradient(0, 0, 0, h * 0.3);
  gloss.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
  gloss.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
  g.fillStyle = gloss;
  g.fill();

  g.lineJoin = 'round';
  g.lineWidth = 16;
  g.strokeStyle = INK;
  g.strokeRect(8, 8, w - 16, h - 16);
  g.lineWidth = 4;
  g.strokeStyle = accent;
  g.strokeRect(17, 17, w - 34, h - 34);
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  g.strokeRect(21, 21, w - 42, h - 42);

  const rv = 7;
  const o = 13;
  for (const rx of [o, w * 0.25, w * 0.5, w * 0.75, w - o]) {
    drawRivet(g, rx, o, rv);
    drawRivet(g, rx, h - o, rv);
  }
  for (const ry of [h * 0.33, h * 0.66]) {
    drawRivet(g, o, ry, rv);
    drawRivet(g, w - o, ry, rv);
  }
}

// ───────────────────── объёмные иконки юнитов (в кружках) ─────────────────────

/** Контур + заливка скруглённого прямоугольника в «единичных» координатах иконки. */
function iconRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
): void {
  roundRect(g, x, y, w, h, r);
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = 0.075;
  g.strokeStyle = INK;
  g.stroke();
}

function iconCircle(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  fill: string | CanvasGradient,
  stroke = true,
): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
  if (stroke) {
    g.lineWidth = 0.07;
    g.strokeStyle = INK;
    g.stroke();
  }
}

function vGrad(g: CanvasRenderingContext2D, y0: number, y1: number, c0: string, c1: string): CanvasGradient {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, c0);
  gr.addColorStop(1, c1);
  return gr;
}

function lensDisc(g: CanvasRenderingContext2D, x: number, y: number, r: number, c0: string, c1: string): void {
  iconCircle(g, x, y, r, '#0e1018');
  const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r * 0.78);
  gr.addColorStop(0, c0);
  gr.addColorStop(1, c1);
  iconCircle(g, x, y, r * 0.74, gr, false);
  g.fillStyle = 'rgba(255, 255, 255, 0.85)';
  g.beginPath();
  g.arc(x - r * 0.3, y - r * 0.32, r * 0.2, 0, Math.PI * 2);
  g.fill();
}

function iconTorso(g: CanvasRenderingContext2D, suit: string, w: number): void {
  iconRect(g, -w / 2, 0.14, w, 0.9, 0.22, vGrad(g, 0.14, 1.0, suit, shadeHex(suit, -0.35)));
  g.fillStyle = '#f4f6fb';
  g.beginPath();
  g.moveTo(-0.14, 0.14);
  g.lineTo(0.14, 0.14);
  g.lineTo(0, 0.46);
  g.closePath();
  g.fill();
  g.lineWidth = 0.05;
  g.strokeStyle = INK;
  g.stroke();
  g.fillStyle = '#e63a46';
  g.beginPath();
  g.moveTo(-0.045, 0.18);
  g.lineTo(0.045, 0.18);
  g.lineTo(0.06, 0.55);
  g.lineTo(0, 0.62);
  g.lineTo(-0.06, 0.55);
  g.closePath();
  g.fill();
}

function iconCameraHead(g: CanvasRenderingContext2D, s: number, c0: string, c1: string): void {
  g.save();
  g.translate(0, -0.26);
  g.scale(s, s);
  iconRect(g, -0.13, -0.4, 0.26, 0.12, 0.04, '#3a4256');
  iconRect(g, -0.4, -0.29, 0.8, 0.58, 0.13, vGrad(g, -0.29, 0.29, '#6a7389', '#1e2332'));
  lensDisc(g, 0, 0, 0.22, c0, c1);
  iconCircle(g, 0.3, -0.18, 0.045, '#ff4a4a');
  g.restore();
}

function iconSpeakerHead(g: CanvasRenderingContext2D, s: number): void {
  g.save();
  g.translate(0, -0.26);
  g.scale(s, s);
  iconRect(g, -0.36, -0.4, 0.72, 0.78, 0.13, vGrad(g, -0.4, 0.38, '#4a5268', '#161a26'));
  lensDisc(g, 0, -0.2, 0.11, '#c9d3ea', '#4a5470');
  lensDisc(g, 0, 0.1, 0.22, '#b4bfdc', '#3a4360');
  iconCircle(g, -0.27, -0.31, 0.03, '#9aa3b8', false);
  iconCircle(g, 0.27, -0.31, 0.03, '#9aa3b8', false);
  g.restore();
}

function iconTvHead(g: CanvasRenderingContext2D, s: number, c0: string, c1: string): void {
  g.save();
  g.translate(0, -0.24);
  g.scale(s, s);
  g.lineCap = 'round';
  g.strokeStyle = INK;
  g.lineWidth = 0.075;
  g.beginPath();
  g.moveTo(-0.04, -0.36);
  g.lineTo(-0.22, -0.56);
  g.moveTo(0.04, -0.36);
  g.lineTo(0.22, -0.56);
  g.stroke();
  iconCircle(g, -0.22, -0.56, 0.045, '#e8ecf6');
  iconCircle(g, 0.22, -0.56, 0.045, '#e8ecf6');
  iconRect(g, -0.4, -0.36, 0.8, 0.64, 0.14, vGrad(g, -0.36, 0.28, '#e6e9f2', '#9aa1b6'));
  iconRect(g, -0.31, -0.27, 0.62, 0.46, 0.09, vGrad(g, -0.27, 0.19, c0, c1));
  g.fillStyle = 'rgba(255, 255, 255, 0.4)';
  g.beginPath();
  g.moveTo(-0.28, -0.24);
  g.lineTo(0.0, -0.24);
  g.lineTo(-0.2, 0.02);
  g.lineTo(-0.28, 0.02);
  g.closePath();
  g.fill();
  iconCircle(g, 0.3, 0.23, 0.03, '#ff7a3a', false);
  g.restore();
}

function iconCrown(g: CanvasRenderingContext2D, cy: number, s: number): void {
  g.save();
  g.translate(0, cy);
  g.scale(s, s);
  g.beginPath();
  g.moveTo(-0.3, 0.08);
  g.lineTo(-0.34, -0.2);
  g.lineTo(-0.15, -0.04);
  g.lineTo(0, -0.28);
  g.lineTo(0.15, -0.04);
  g.lineTo(0.34, -0.2);
  g.lineTo(0.3, 0.08);
  g.closePath();
  g.fillStyle = vGrad(g, -0.28, 0.08, '#ffe46a', '#e59c14');
  g.fill();
  g.lineWidth = 0.07;
  g.strokeStyle = INK;
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
}

function iconShoulderSpikes(g: CanvasRenderingContext2D): void {
  for (const sx of [-1, 1]) {
    g.save();
    g.translate(sx * 0.52, 0.2);
    g.scale(sx, 1);
    g.beginPath();
    g.moveTo(-0.14, 0.12);
    g.lineTo(-0.1, -0.2);
    g.lineTo(0.02, 0.0);
    g.lineTo(0.12, -0.14);
    g.lineTo(0.16, 0.14);
    g.closePath();
    g.fillStyle = vGrad(g, -0.2, 0.14, '#ffe46a', '#c9820e');
    g.fill();
    g.lineWidth = 0.065;
    g.strokeStyle = INK;
    g.lineJoin = 'round';
    g.stroke();
    g.restore();
  }
}

/** Рисует фигуру юнита в единичном круге (радиус 1, центр 0,0). */
function drawUnitFigure(g: CanvasRenderingContext2D, id: UnitId): void {
  g.lineJoin = 'round';
  g.lineCap = 'round';
  switch (id) {
    case 'cameraman':
      iconTorso(g, '#1d2236', 0.84);
      iconCameraHead(g, 1, '#7fd8ff', '#1c5da6');
      break;
    case 'speakerman':
      iconTorso(g, '#1d2236', 0.84);
      iconSpeakerHead(g, 1);
      break;
    case 'tvman':
      iconTorso(g, '#1d2236', 0.84);
      iconTvHead(g, 1, '#74f0ff', '#1a78c8');
      break;
    case 'laser_cameraman': {
      iconTorso(g, '#2a1a34', 0.84);
      g.strokeStyle = 'rgba(255, 70, 70, 0.9)';
      g.lineWidth = 0.1;
      g.beginPath();
      g.moveTo(0.1, -0.26);
      g.lineTo(1.1, -0.5);
      g.stroke();
      g.strokeStyle = 'rgba(255, 220, 220, 0.95)';
      g.lineWidth = 0.035;
      g.beginPath();
      g.moveTo(0.1, -0.26);
      g.lineTo(1.1, -0.5);
      g.stroke();
      iconCameraHead(g, 1, '#ff9a9a', '#b81c2a');
      break;
    }
    case 'rocket_cameraman': {
      iconTorso(g, '#23304a', 0.84);
      iconCameraHead(g, 1, '#ffd27f', '#c8641c');
      g.save();
      g.translate(0.5, 0.2);
      g.rotate(-0.55);
      iconRect(g, -0.09, -0.34, 0.18, 0.52, 0.09, vGrad(g, -0.34, 0.18, '#ff6a4a', '#b42a1c'));
      g.beginPath();
      g.moveTo(-0.09, -0.3);
      g.lineTo(0, -0.52);
      g.lineTo(0.09, -0.3);
      g.closePath();
      g.fillStyle = '#e8ecf6';
      g.fill();
      g.lineWidth = 0.06;
      g.strokeStyle = INK;
      g.stroke();
      iconRect(g, -0.17, 0.0, 0.08, 0.2, 0.03, '#3a4256');
      iconRect(g, 0.09, 0.0, 0.08, 0.2, 0.03, '#3a4256');
      g.restore();
      break;
    }
    case 'scientist': {
      iconRect(g, -0.42, 0.14, 0.84, 0.9, 0.22, vGrad(g, 0.14, 1.0, '#ffffff', '#c3cade'));
      g.fillStyle = '#3a7bd8';
      g.fillRect(-0.04, 0.14, 0.08, 0.5);
      iconCircle(g, 0, -0.22, 0.3, vGrad(g, -0.5, 0.08, '#ffe0bd', '#e9b88e'));
      g.beginPath();
      g.moveTo(-0.3, -0.26);
      g.quadraticCurveTo(-0.2, -0.62, 0.05, -0.54);
      g.quadraticCurveTo(0.3, -0.52, 0.3, -0.26);
      g.quadraticCurveTo(0.1, -0.4, -0.3, -0.26);
      g.closePath();
      g.fillStyle = '#4a2f1c';
      g.fill();
      g.lineWidth = 0.06;
      g.strokeStyle = INK;
      g.stroke();
      lensDisc(g, -0.12, -0.2, 0.1, '#e8fbff', '#58b8d8');
      lensDisc(g, 0.12, -0.2, 0.1, '#e8fbff', '#58b8d8');
      g.beginPath();
      g.moveTo(-0.07, -0.2);
      g.lineTo(0.07, -0.2);
      g.lineWidth = 0.05;
      g.strokeStyle = INK;
      g.stroke();
      g.beginPath();
      g.arc(0, -0.08, 0.08, 0.2, Math.PI - 0.2);
      g.lineWidth = 0.05;
      g.stroke();
      iconCircle(g, 0.52, 0.42, 0.16, vGrad(g, 0.26, 0.58, '#9bff7a', '#1fa83a'));
      iconRect(g, 0.47, 0.14, 0.1, 0.16, 0.03, '#d6dcec');
      break;
    }
    case 'titan_speakerman':
      iconTorso(g, '#3a2a14', 1.0);
      iconShoulderSpikes(g);
      iconSpeakerHead(g, 1.22);
      iconCrown(g, -0.72, 0.8);
      break;
    case 'titan_cameraman':
      iconTorso(g, '#2a2a3a', 1.0);
      iconShoulderSpikes(g);
      iconCameraHead(g, 1.22, '#ffe08a', '#d4880c');
      iconCrown(g, -0.72, 0.8);
      break;
    case 'tv_woman': {
      iconTorso(g, '#3a1a3e', 0.82);
      iconTvHead(g, 1, '#ffb0e8', '#c8307e');
      g.save();
      g.translate(-0.3, -0.62);
      g.rotate(-0.3);
      for (const sx of [-1, 1]) {
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(sx * 0.22, -0.14);
        g.lineTo(sx * 0.22, 0.14);
        g.closePath();
        g.fillStyle = '#ff5ab0';
        g.fill();
        g.lineWidth = 0.06;
        g.strokeStyle = INK;
        g.stroke();
      }
      iconCircle(g, 0, 0, 0.07, '#ffd0ea');
      g.restore();
      break;
    }
    case 'pumpkin_farmer': {
      iconRect(g, -0.42, 0.14, 0.84, 0.9, 0.22, vGrad(g, 0.14, 1.0, '#4a7ad8', '#243f8a'));
      iconRect(g, -0.3, 0.14, 0.12, 0.5, 0.04, '#e8d8a8');
      iconRect(g, 0.18, 0.14, 0.12, 0.5, 0.04, '#e8d8a8');
      g.beginPath();
      g.ellipse(0, -0.22, 0.42, 0.34, 0, 0, Math.PI * 2);
      g.fillStyle = vGrad(g, -0.56, 0.12, '#ffa63a', '#d9560e');
      g.fill();
      g.lineWidth = 0.075;
      g.strokeStyle = INK;
      g.stroke();
      g.lineWidth = 0.045;
      g.strokeStyle = 'rgba(120, 40, 4, 0.55)';
      for (const rx of [-0.2, 0.2]) {
        g.beginPath();
        g.ellipse(rx, -0.22, 0.1, 0.32, 0, Math.PI * 0.5, Math.PI * 1.5, rx > 0);
        g.stroke();
      }
      g.fillStyle = '#2a1204';
      for (const ex of [-0.17, 0.17]) {
        g.beginPath();
        g.moveTo(ex - 0.08, -0.14);
        g.lineTo(ex + 0.08, -0.14);
        g.lineTo(ex, -0.3);
        g.closePath();
        g.fill();
      }
      g.beginPath();
      g.moveTo(-0.2, -0.04);
      g.lineTo(-0.1, -0.1);
      g.lineTo(0, -0.04);
      g.lineTo(0.1, -0.1);
      g.lineTo(0.2, -0.04);
      g.lineTo(0.14, 0.06);
      g.lineTo(-0.14, 0.06);
      g.closePath();
      g.fill();
      iconRect(g, -0.05, -0.62, 0.1, 0.14, 0.03, '#4aa83a');
      g.beginPath();
      g.ellipse(0, -0.52, 0.5, 0.11, 0, 0, Math.PI * 2);
      g.fillStyle = vGrad(g, -0.62, -0.42, '#f4dc7a', '#c8a83a');
      g.fill();
      g.lineWidth = 0.07;
      g.strokeStyle = INK;
      g.stroke();
      iconRect(g, -0.22, -0.74, 0.44, 0.24, 0.1, vGrad(g, -0.74, -0.5, '#f8e48a', '#d4b440'));
      iconRect(g, -0.22, -0.56, 0.44, 0.06, 0.02, '#b8321e');
      break;
    }
  }
}

/** Круглый объёмный значок юнита: тень, тёмное кольцо, цвет редкости, глянцевый блик. */
export function drawUnitBadge(
  g: CanvasRenderingContext2D,
  id: UnitId,
  cx: number,
  cy: number,
  d: number,
  rarityHex: string,
): void {
  const r = d / 2;
  g.fillStyle = 'rgba(0, 0, 0, 0.45)';
  g.beginPath();
  g.arc(cx + d * 0.03, cy + d * 0.07, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = INK;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  const ring = g.createLinearGradient(cx, cy - r, cx, cy + r);
  ring.addColorStop(0, shadeHex(rarityHex, 0.5));
  ring.addColorStop(1, shadeHex(rarityHex, -0.15));
  g.fillStyle = ring;
  g.beginPath();
  g.arc(cx, cy, r - 4, 0, Math.PI * 2);
  g.fill();
  const inner = g.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.1, cx, cy, r - 8);
  inner.addColorStop(0, shadeHex(rarityHex, 0.6));
  inner.addColorStop(0.6, shadeHex(rarityHex, 0.05));
  inner.addColorStop(1, shadeHex(rarityHex, -0.4));
  g.fillStyle = inner;
  g.beginPath();
  g.arc(cx, cy, r - 8, 0, Math.PI * 2);
  g.fill();

  g.save();
  g.beginPath();
  g.arc(cx, cy, r - 8, 0, Math.PI * 2);
  g.clip();
  g.translate(cx, cy + r * 0.08);
  const k = (r - 8) * 0.98;
  g.scale(k, k);
  drawUnitFigure(g, id);
  g.restore();

  // глянец сверху и внутренняя тень по краю
  g.save();
  g.beginPath();
  g.arc(cx, cy, r - 8, 0, Math.PI * 2);
  g.clip();
  const shine = g.createLinearGradient(0, cy - r, 0, cy);
  shine.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
  shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.fillStyle = shine;
  g.beginPath();
  g.ellipse(cx - r * 0.12, cy - r * 0.5, r * 0.78, r * 0.42, -0.25, 0, Math.PI * 2);
  g.fill();
  g.restore();
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  g.beginPath();
  g.arc(cx, cy, r - 9, 0, Math.PI * 2);
  g.stroke();
}

// ───────────────────────── Summon: табло и заголовок ─────────────────────────

/** Планка слота: глянцевая, цвета редкости, с лучом света и полутоном справа. */
function drawSlotPlate(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  g.fillStyle = 'rgba(0, 0, 0, 0.45)';
  roundRect(g, x + 2, y + 7, w, h, 22);
  g.fill();
  roundRect(g, x - 5, y - 5, w + 10, h + 10, 25);
  g.fillStyle = INK;
  g.fill();

  roundRect(g, x, y, w, h, 20);
  const body = g.createLinearGradient(0, y, 0, y + h);
  body.addColorStop(0, shadeHex(color, 0.38));
  body.addColorStop(0.5, color);
  body.addColorStop(1, shadeHex(color, -0.3));
  g.fillStyle = body;
  g.fill();

  g.save();
  roundRect(g, x, y, w, h, 20);
  g.clip();
  // полутон справа
  g.fillStyle = 'rgba(255, 255, 255, 0.12)';
  for (let dy = 8; dy < h; dy += 12) {
    for (let dx = w * 0.62; dx < w; dx += 12) {
      const k = (dx - w * 0.62) / (w * 0.38);
      g.beginPath();
      g.arc(x + dx + (Math.round(dy / 12) % 2) * 6, y + dy, 0.8 + k * 2.4, 0, Math.PI * 2);
      g.fill();
    }
  }
  // верхний глянцевый блик с изогнутым краем
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + w, y);
  g.lineTo(x + w, y + h * 0.4);
  g.quadraticCurveTo(x + w / 2, y + h * 0.62, x, y + h * 0.4);
  g.closePath();
  const gloss = g.createLinearGradient(0, y, 0, y + h * 0.6);
  gloss.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
  gloss.addColorStop(1, 'rgba(255, 255, 255, 0.06)');
  g.fillStyle = gloss;
  g.fill();
  g.restore();

  roundRect(g, x + 7, y + 7, w - 14, h - 14, 15);
  g.lineWidth = 3;
  g.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  g.stroke();
}

export function drawSummonBoard(g: CanvasRenderingContext2D, w: number, h: number, stock: SummonStock): void {
  const pad = 26;
  const gap = 16;
  const footH = 72;

  g.drawImage(
    cachedLayer(`summon-board-${w}x${h}`, w, h, (lg, lw, lh) => {
      drawComicBackdrop(lg, lw, lh, '#16224a', '#080b1a', 'rgba(80, 180, 255, 0.07)');
      // плашка таймера внизу
      roundRect(lg, pad, lh - pad - footH, lw - pad * 2, footH, 22);
      lg.fillStyle = INK;
      lg.fill();
      roundRect(lg, pad + 4, lh - pad - footH + 4, lw - pad * 2 - 8, footH - 8, 18);
      lg.fillStyle = vGrad(lg, lh - pad - footH, lh - pad, '#2a4a8a', '#0e1e48');
      lg.fill();
      lg.lineWidth = 2.5;
      lg.strokeStyle = 'rgba(120, 220, 255, 0.85)';
      lg.stroke();
      drawComicFrame(lg, lw, lh, '#35c8ff');
    }),
    0,
    0,
  );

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
    const col = rarityColor(slot.rarity);

    drawSlotPlate(g, px, py, colW, ph, col);

    const iconD = Math.min(ph - 24, 112);
    const icx = px + 20 + iconD / 2;
    const icy = py + ph / 2;
    drawUnitBadge(g, slot.unitId, icx, icy, iconD, col);

    const tx0 = px + 20 + iconD + 20;
    const tw = px + colW - 24 - tx0;
    const tcx = tx0 + tw / 2;
    fitOutlined(g, UNITS[slot.unitId].name, tcx, py + ph * 0.3, tw, Math.round(ph * 0.27), '#ffffff', 16);
    const pct = `${slot.chance}%`;
    outlined(g, pct, tcx, py + ph * 0.72, fitSize(g, pct, Math.round(ph * 0.4), tw, 20), '#fff2a0');
  }
  outlined(g, `Resetting in: ${formatClock(stock.resetInSec)}`, w / 2, h - pad - footH / 2 + 4, 44, '#e6f9ff');
}

export function drawSummonTitle(g: CanvasRenderingContext2D, w: number, h: number, resetInSec: number): void {
  g.clearRect(0, 0, w, h);
  const cy = h * 0.38;
  const grad = g.createLinearGradient(0, cy - 100, 0, cy + 100);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.5, '#d8f6ff');
  grad.addColorStop(1, '#6fd8ff');
  g.save();
  g.shadowColor = 'rgba(44, 216, 255, 0.85)';
  g.shadowBlur = 26;
  outlined(g, 'Summon', w / 2, cy, 190, grad);
  g.restore();
  // верхний блик по буквам
  g.save();
  g.globalCompositeOperation = 'source-atop';
  const shine = g.createLinearGradient(0, cy - 100, 0, cy - 10);
  shine.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
  shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.fillStyle = shine;
  g.fillRect(0, cy - 100, w, 90);
  g.restore();
  drawSparkle(g, w * 0.22, h * 0.16, 22, 0.9);
  drawSparkle(g, w * 0.8, h * 0.22, 16, 0.8);
  drawSparkle(g, w * 0.7, h * 0.08, 11, 0.7);
  outlined(g, `Resetting in: ${formatClock(resetInSec)}`, w / 2, h * 0.83, 62, '#d8f6ff');
}

// ─────────────────────────────── Лидерборд ───────────────────────────────

/** Золотой кубок для заголовка лидерборда. */
function drawTrophy(g: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  g.save();
  g.translate(cx, cy);
  g.scale(s, s);
  g.lineJoin = 'round';
  g.lineWidth = 0.09;
  g.strokeStyle = INK;
  for (const sx of [-1, 1]) {
    g.beginPath();
    g.arc(sx * 0.62, -0.28, 0.26, sx > 0 ? -Math.PI * 0.5 : Math.PI * 0.5, sx > 0 ? Math.PI * 0.5 : Math.PI * 1.5, sx < 0);
    g.lineWidth = 0.14;
    g.strokeStyle = INK;
    g.stroke();
    g.lineWidth = 0.07;
    g.strokeStyle = '#f2b81c';
    g.stroke();
  }
  g.lineWidth = 0.09;
  g.strokeStyle = INK;
  g.beginPath();
  g.moveTo(-0.55, -0.7);
  g.lineTo(0.55, -0.7);
  g.lineTo(0.5, -0.2);
  g.quadraticCurveTo(0.4, 0.25, 0.1, 0.32);
  g.lineTo(-0.1, 0.32);
  g.quadraticCurveTo(-0.4, 0.25, -0.5, -0.2);
  g.closePath();
  g.fillStyle = vGrad(g, -0.7, 0.32, '#ffe97a', '#e09a10');
  g.fill();
  g.stroke();
  g.fillStyle = 'rgba(255, 255, 255, 0.55)';
  g.beginPath();
  g.ellipse(-0.25, -0.38, 0.09, 0.22, 0.1, 0, Math.PI * 2);
  g.fill();
  iconRect(g, -0.12, 0.3, 0.24, 0.26, 0.04, vGrad(g, 0.3, 0.56, '#f2b81c', '#b8780c'));
  iconRect(g, -0.4, 0.52, 0.8, 0.24, 0.08, vGrad(g, 0.52, 0.76, '#ffe07a', '#c8860c'));
  g.restore();
}

export function leaderboardTexture(): THREE.CanvasTexture {
  return canvasTex(900, 700, (g, w, h) => {
    drawComicBackdrop(g, w, h, '#2f93ff', '#0a3aa4', 'rgba(255, 255, 255, 0.07)');

    // шапка-лента с кубками
    roundRect(g, 30, 22, w - 60, 88, 20);
    g.fillStyle = INK;
    g.fill();
    roundRect(g, 34, 26, w - 68, 80, 17);
    g.fillStyle = vGrad(g, 26, 106, '#1c4fc0', '#0a2268');
    g.fill();
    g.save();
    roundRect(g, 34, 26, w - 68, 80, 17);
    g.clip();
    g.fillStyle = 'rgba(255, 255, 255, 0.22)';
    g.fillRect(34, 26, w - 68, 34);
    g.restore();
    drawTrophy(g, 92, 66, 40);
    drawTrophy(g, w - 92, 66, 40);
    fitOutlined(g, 'Top Wins Leaderboard', w / 2, 64, w - 320, 64, '#ffffff', 28);

    // строка заголовков столбцов
    roundRect(g, 30, 116, w - 60, 38, 12);
    g.fillStyle = 'rgba(0, 20, 80, 0.6)';
    g.fill();
    outlined(g, 'Rank', 70, 136, 28, '#dff1ff', 'left');
    outlined(g, 'Username', 250, 136, 28, '#dff1ff', 'left');
    outlined(g, 'Wins', w - 60, 136, 28, '#dff1ff', 'right');

    const top = 164;
    const gap = 6;
    const rowH = (h - top - 26 - gap * 9) / 10;
    const place = ['#ffd83a', '#d5dbe8', '#ff9a3a'];
    for (let i = 0; i < 10; i++) {
      const y = top + i * (rowH + gap);
      // обводка и тень строки
      g.fillStyle = 'rgba(0, 0, 0, 0.35)';
      roundRect(g, 31, y + 4, w - 60, rowH, 13);
      g.fill();
      roundRect(g, 27, y - 3, w - 54, rowH + 6, 15);
      g.fillStyle = INK;
      g.fill();
      roundRect(g, 30, y, w - 60, rowH, 12);
      if (i < 3) {
        const c = place[i];
        const gr = g.createLinearGradient(0, y, 0, y + rowH);
        gr.addColorStop(0, shadeHex(c, 0.4));
        gr.addColorStop(0.5, c);
        gr.addColorStop(1, shadeHex(c, -0.25));
        g.fillStyle = gr;
      } else {
        g.fillStyle = vGrad(g, y, y + rowH, i % 2 === 0 ? 'rgba(20, 70, 190, 0.85)' : 'rgba(10, 50, 150, 0.85)', 'rgba(4, 28, 100, 0.9)');
      }
      g.fill();
      // глянец на верхней половине
      g.save();
      roundRect(g, 30, y, w - 60, rowH, 12);
      g.clip();
      g.fillStyle = 'rgba(255, 255, 255, 0.2)';
      g.fillRect(30, y, w - 60, rowH * 0.42);
      g.restore();

      const fs = Math.round(rowH * 0.6);
      const cy = y + rowH / 2 + 2;
      if (i < 3) {
        const mr = rowH * 0.44;
        g.fillStyle = INK;
        g.beginPath();
        g.arc(88, y + rowH / 2, mr + 2.5, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = vGrad(g, y, y + rowH, shadeHex(place[i], 0.5), shadeHex(place[i], -0.2));
        g.beginPath();
        g.arc(88, y + rowH / 2, mr, 0, Math.PI * 2);
        g.fill();
        outlined(g, String(i + 1), 88, cy, Math.round(fs * 0.85), '#ffffff');
      } else {
        outlined(g, `#${i + 1}`, 70, cy, fs, '#ffffff', 'left');
      }
      // аватар-силуэт
      const ar = rowH * 0.36;
      const ax = 212;
      const ay = y + rowH / 2;
      g.fillStyle = INK;
      g.beginPath();
      g.arc(ax, ay, ar + 2.5, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = vGrad(g, ay - ar, ay + ar, '#bfd8ff', '#5a86d8');
      g.beginPath();
      g.arc(ax, ay, ar, 0, Math.PI * 2);
      g.fill();
      g.save();
      g.beginPath();
      g.arc(ax, ay, ar, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = 'rgba(8, 24, 80, 0.75)';
      g.beginPath();
      g.arc(ax, ay - ar * 0.2, ar * 0.32, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.ellipse(ax, ay + ar * 0.85, ar * 0.7, ar * 0.5, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();

      outlined(g, `Player ${i + 1}`, 250, cy, fs, '#ffffff', 'left');
      outlined(g, '—', w - 60, cy, fs, '#ffffff', 'right');
    }
    drawComicFrame(g, w, h, '#7fd0ff');
  }, 1.4);
}

// ───────────────── Вывески порталов и ярлыки кабинок (прозрачный фон) ─────────────────

export function signTexture(label: string, color: string, sub?: string): THREE.CanvasTexture {
  return canvasTex(512, 160, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.save();
    g.shadowColor = color;
    g.shadowBlur = 16;
    if (sub) {
      fitOutlined(g, label, w / 2, h * 0.36, w - 36, 70, color, 34);
      g.restore();
      fitOutlined(g, sub, w / 2, h * 0.78, w - 36, 32, '#ffffff', 16);
    } else {
      fitOutlined(g, label, w / 2, h * 0.5, w - 36, 74, color, 34);
      g.restore();
    }
  }, 1.5);
}

export function drawPodLabel(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  title: string,
  endless: boolean,
  cd: number,
  players: number,
): void {
  g.clearRect(0, 0, w, h);
  const nameColor = endless ? '#ff4a5e' : '#ffffff';
  const glow = endless ? 'rgba(255, 60, 90, 0.8)' : 'rgba(120, 220, 255, 0.7)';
  g.save();
  g.shadowColor = glow;
  g.shadowBlur = 14;
  if (cd < 0) {
    fitOutlined(g, title, w / 2, h * 0.34, w - 40, 82, nameColor, 36);
  } else {
    fitOutlined(g, title, w / 2, h * 0.18, w - 40, 56, nameColor, 28);
  }
  g.restore();
  if (cd < 0) {
    outlined(g, `${players}/${POD_MAX_PLAYERS}`, w / 2, h * 0.74, 84, '#f2f4ff');
  } else {
    g.save();
    g.shadowColor = 'rgba(255, 210, 60, 0.85)';
    g.shadowBlur = 18;
    outlined(g, String(cd), w / 2, h * 0.52, 138, '#ffe35a');
    g.restore();
    outlined(g, `${players}/${POD_MAX_PLAYERS}`, w / 2, h * 0.86, 56, '#f2f4ff');
  }
}

/** Прозрачный заголовок над Endless-блоком (раньше создавался прямо в билдере). */
export function endlessHeaderTexture(): THREE.CanvasTexture {
  return canvasTex(768, 176, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.save();
    g.shadowColor = 'rgba(255, 47, 77, 0.85)';
    g.shadowBlur = 20;
    fitOutlined(g, '☠ Endless ☠', w / 2, h / 2, w - 40, 124, '#ff2f4d', 56);
    g.restore();
  }, 1);
}

// ═══════════════════════════════════════════════════════════════════════════
//  ЧАСТЬ A5 — иллюстрированные постеры 1024×512
// ═══════════════════════════════════════════════════════════════════════════

export type ClosedKind = 'desert' | 'hq' | 'lab';

/** '#rrggbb' → '255, 255, 255' для rgba(). */
function rgbOf(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '255, 255, 255';
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

function glowDot(g: CanvasRenderingContext2D, x: number, y: number, r: number, rgb: string, a: number): void {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, `rgba(${rgb}, ${a})`);
  gr.addColorStop(1, `rgba(${rgb}, 0)`);
  g.fillStyle = gr;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Луч прожектора: треугольник с затуханием от источника к цели. */
function lightBeam(
  g: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  spread: number,
  rgb: string,
  a: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const px = (-dy / len) * spread;
  const py = (dx / len) * spread;
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  gr.addColorStop(0, `rgba(${rgb}, ${a})`);
  gr.addColorStop(1, `rgba(${rgb}, 0)`);
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1 + px, y1 + py);
  g.lineTo(x1 - px, y1 - py);
  g.closePath();
  g.fill();
}

function scatterStars(g: CanvasRenderingContext2D, w: number, maxY: number, n: number, seed: number): void {
  for (let i = 0; i < n; i++) {
    const r = 0.6 + hash(seed + i * 7 + 3) * 1.5;
    g.fillStyle = `rgba(255, 255, 255, ${0.25 + hash(seed + i * 11 + 4) * 0.65})`;
    g.beginPath();
    g.arc(hash(seed + i * 3 + 1) * w, hash(seed + i * 5 + 2) * maxY, r, 0, Math.PI * 2);
    g.fill();
  }
}

function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

/** Глянцевая «комиксная» заливка букв: белый верх, жёсткая граница блика, цвет и тень внизу. */
function glossFill(g: CanvasRenderingContext2D, cy: number, size: number, color: string): CanvasGradient {
  const gr = g.createLinearGradient(0, cy - size * 0.5, 0, cy + size * 0.5);
  gr.addColorStop(0, '#ffffff');
  gr.addColorStop(0.46, shadeHex(color, 0.55));
  gr.addColorStop(0.5, shadeHex(color, 0.08));
  gr.addColorStop(1, shadeHex(color, -0.3));
  return gr;
}

/** Перспективная дорога с неоновыми кромками, пунктиром и фонарями. */
function perspectiveRoad(
  g: CanvasRenderingContext2D,
  h: number,
  vx: number,
  hy: number,
  halfBottom: number,
  far: string,
  near: string,
  edge: string,
  dash: string,
  lampRgb: string,
): void {
  const span = h - hy;
  g.beginPath();
  g.moveTo(vx - 3, hy);
  g.lineTo(vx + 3, hy);
  g.lineTo(vx + halfBottom, h);
  g.lineTo(vx - halfBottom, h);
  g.closePath();
  const rd = g.createLinearGradient(0, hy, 0, h);
  rd.addColorStop(0, far);
  rd.addColorStop(1, near);
  g.fillStyle = rd;
  g.fill();

  g.save();
  g.strokeStyle = edge;
  g.lineWidth = 3.5;
  g.shadowColor = edge;
  g.shadowBlur = 12;
  for (const sx of [-1, 1]) {
    g.beginPath();
    g.moveTo(vx + sx * 3, hy);
    g.lineTo(vx + sx * halfBottom, h);
    g.stroke();
  }
  g.restore();

  g.fillStyle = dash;
  for (let k = 0; k < 9; k++) {
    const ua = (k + 0.2) / 9;
    const ub = (k + 0.62) / 9;
    const ta = ua * ua;
    const tb = ub * ub;
    const wa = 0.8 + 9 * ta;
    const wb = 0.8 + 9 * tb;
    g.beginPath();
    g.moveTo(vx - wa, hy + ta * span);
    g.lineTo(vx + wa, hy + ta * span);
    g.lineTo(vx + wb, hy + tb * span);
    g.lineTo(vx - wb, hy + tb * span);
    g.closePath();
    g.fill();
  }

  for (let k = 1; k <= 5; k++) {
    const t = (k / 6) * (k / 6);
    const y = hy + t * span;
    const off = (halfBottom + 70) * t + 8;
    for (const sx of [-1, 1]) {
      const x = vx + sx * off;
      const ph = 14 + 80 * t;
      g.strokeStyle = 'rgba(8, 6, 20, 0.9)';
      g.lineWidth = 1 + 4 * t;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y - ph);
      g.stroke();
      glowDot(g, x, y - ph, 10 + 46 * t, lampRgb, 0.75);
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(x, y - ph, 1.2 + 3 * t, 0, Math.PI * 2);
      g.fill();
    }
  }
}

/** Ряд зданий: градиентные корпуса, светящиеся окна, неоновые кромки, антенны. */
function skyline(
  g: CanvasRenderingContext2D,
  w: number,
  baseY: number,
  seed: number,
  wMin: number,
  wMax: number,
  hMin: number,
  hMax: number,
  body: string,
  lit: string[],
  litChance: number,
  neon: string[],
): void {
  let x = -10;
  let i = 0;
  while (x < w) {
    const bw = wMin + hash(seed + i * 3 + 1) * (wMax - wMin);
    const bh = hMin + hash(seed + i * 7 + 2) * (hMax - hMin);
    const top = baseY - bh;
    const gr = g.createLinearGradient(0, top, 0, baseY);
    gr.addColorStop(0, body);
    gr.addColorStop(1, shadeHex(body, -0.35));
    g.fillStyle = gr;
    g.fillRect(x, top, bw, bh + 4);
    if (hash(seed + i * 11 + 3) > 0.6) {
      g.fillStyle = body;
      g.fillRect(x + bw * 0.5 - 1.5, top - 26, 3, 28);
      if (lit.length > 0) glowDot(g, x + bw * 0.5, top - 26, 9, '255, 70, 90', 0.9);
    }
    if (lit.length > 0) {
      for (let wy = top + 10; wy < baseY - 12; wy += 18) {
        for (let wx = x + 7; wx < x + bw - 12; wx += 14) {
          const r = hash(seed + i * 13 + wx * 0.37 + wy * 0.11);
          if (r < litChance) {
            g.fillStyle = lit[Math.floor(hash(seed + wx * 1.7 + wy * 2.3) * lit.length) % lit.length];
            g.fillRect(wx, wy, 7, 10);
          }
        }
      }
    }
    if (neon.length > 0 && hash(seed + i * 17 + 5) > 0.72) {
      const c = neon[i % neon.length];
      g.save();
      g.shadowColor = c;
      g.shadowBlur = 14;
      g.fillStyle = c;
      g.fillRect(x + bw - 5, top + 8, 3, bh * 0.6);
      g.restore();
    }
    x += bw + 3 + hash(seed + i * 19 + 6) * 6;
    i++;
  }
}

// ───────────────── Toilet City: ночной неоновый город ─────────────────

function paintToiletCity(g: CanvasRenderingContext2D, w: number, h: number, accent: string): void {
  const hy = 352;
  const ar = rgbOf(accent);
  const sky = g.createLinearGradient(0, 0, 0, hy);
  sky.addColorStop(0, '#190a3c');
  sky.addColorStop(0.5, '#561878');
  sky.addColorStop(0.82, '#c2347e');
  sky.addColorStop(1, '#ff8aa8');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, hy);
  scatterStars(g, w, 230, 110, 40);

  // луна
  glowDot(g, 800, 112, 200, '255, 190, 225', 0.5);
  const moon = g.createRadialGradient(786, 98, 6, 800, 112, 62);
  moon.addColorStop(0, '#fff4fa');
  moon.addColorStop(1, '#ffbcd8');
  g.fillStyle = moon;
  g.beginPath();
  g.arc(800, 112, 62, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(200, 110, 160, 0.28)';
  for (const [dx, dy, r] of [[-18, -10, 12], [16, 18, 16], [22, -22, 8], [-26, 24, 9]] as Array<[number, number, number]>) {
    g.beginPath();
    g.arc(800 + dx, 112 + dy, r, 0, Math.PI * 2);
    g.fill();
  }

  // прожекторы на небе
  lightBeam(g, 310, 350, 130, 30, 58, '255, 210, 245', 0.2);
  lightBeam(g, 640, 350, 860, 40, 52, '255, 210, 245', 0.16);

  const windows = ['rgba(255, 120, 170, 0.9)', 'rgba(127, 232, 255, 0.9)', 'rgba(255, 227, 90, 0.9)', 'rgba(179, 107, 255, 0.9)'];
  skyline(g, w, hy - 6, 100, 40, 80, 70, 170, '#3a1456', [], 0, []);
  skyline(g, w, hy + 6, 300, 54, 100, 100, 230, '#1c0a36', windows, 0.34, [accent, '#7fe8ff', '#ffe35a']);

  // неоновая вывеска-кольцо на башне
  g.fillStyle = '#12062a';
  g.fillRect(176, 236, 68, 130);
  g.save();
  g.shadowColor = accent;
  g.shadowBlur = 18;
  g.strokeStyle = accent;
  g.lineWidth = 6;
  g.beginPath();
  g.arc(210, 206, 30, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 3;
  g.strokeStyle = '#ffffff';
  g.beginPath();
  g.arc(210, 206, 30, 0, Math.PI * 2);
  g.stroke();
  g.restore();

  // дымка у горизонта
  const haze = g.createLinearGradient(0, hy - 90, 0, hy + 14);
  haze.addColorStop(0, `rgba(${ar}, 0)`);
  haze.addColorStop(1, `rgba(${ar}, 0.4)`);
  g.fillStyle = haze;
  g.fillRect(0, hy - 90, w, 104);

  // земля и дорога с перспективой
  const ground = g.createLinearGradient(0, hy, 0, h);
  ground.addColorStop(0, '#1d0c34');
  ground.addColorStop(1, '#05010c');
  g.fillStyle = ground;
  g.fillRect(0, hy, w, h - hy);
  perspectiveRoad(g, h, 400, hy, 560, '#33335a', '#12122a', accent, '#ffe9a8', '255, 220, 150');
  glowDot(g, 400, hy + 40, 260, ar, 0.22);

  // боке
  for (let i = 0; i < 26; i++) {
    const c = windows[i % windows.length];
    g.fillStyle = c.replace('0.9', `${0.12 + hash(i + 70) * 0.16}`);
    g.beginPath();
    g.arc(hash(i * 3 + 71) * w, 280 + hash(i * 5 + 72) * 220, 6 + hash(i * 7 + 73) * 16, 0, Math.PI * 2);
    g.fill();
  }
}

// ───────────── Cameraman HQ: башни реакторов, дорога в перспективе ─────────────

/** Гиперболоидная градирня с рёбрами, светящимися щелями и паром. */
function coolingTower(
  g: CanvasRenderingContext2D,
  cx: number,
  baseY: number,
  topY: number,
  wBase: number,
  wTop: number,
  waist: number,
  rgb: string,
): void {
  const midY = (baseY + topY) / 2 + (baseY - topY) * 0.08;
  const outline = (): void => {
    g.beginPath();
    g.moveTo(cx - wBase / 2, baseY);
    g.quadraticCurveTo(cx - waist / 2, midY, cx - wTop / 2, topY);
    g.lineTo(cx + wTop / 2, topY);
    g.quadraticCurveTo(cx + waist / 2, midY, cx + wBase / 2, baseY);
    g.closePath();
  };
  glowDot(g, cx, baseY - 30, wBase * 0.75, rgb, 0.3);
  g.save();
  outline();
  g.clip();
  const body = g.createLinearGradient(cx - wBase / 2, 0, cx + wBase / 2, 0);
  body.addColorStop(0, '#2d4a72');
  body.addColorStop(0.3, '#142640');
  body.addColorStop(0.7, '#0a1426');
  body.addColorStop(1, '#050a16');
  g.fillStyle = body;
  g.fillRect(cx - wBase / 2 - 4, topY - 4, wBase + 8, baseY - topY + 8);
  g.strokeStyle = 'rgba(120, 200, 255, 0.14)';
  g.lineWidth = 2;
  for (let k = 1; k < 9; k++) {
    const y = topY + (k / 9) * (baseY - topY);
    g.beginPath();
    g.moveTo(cx - wBase, y);
    g.lineTo(cx + wBase, y);
    g.stroke();
  }
  g.save();
  g.shadowColor = `rgb(${rgb})`;
  g.shadowBlur = 10;
  g.fillStyle = `rgba(${rgb}, 0.65)`;
  for (let k = -2; k <= 2; k++) {
    g.fillRect(cx + k * (waist * 0.17) - 1.5, topY + (baseY - topY) * 0.55, 3, (baseY - topY) * 0.38);
  }
  g.restore();
  const shade = g.createLinearGradient(0, baseY - (baseY - topY) * 0.4, 0, baseY);
  shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
  g.fillStyle = shade;
  g.fillRect(cx - wBase / 2 - 4, baseY - (baseY - topY) * 0.4, wBase + 8, (baseY - topY) * 0.4 + 4);
  g.restore();

  // световая кромка слева
  g.strokeStyle = `rgba(${rgb}, 0.7)`;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(cx - wBase / 2, baseY);
  g.quadraticCurveTo(cx - waist / 2, midY, cx - wTop / 2, topY);
  g.stroke();

  // обод сверху и пар
  g.fillStyle = 'rgba(159, 216, 255, 0.7)';
  g.beginPath();
  g.ellipse(cx, topY, wTop / 2, 9, 0, 0, Math.PI * 2);
  g.fill();
  for (let k = 0; k < 7; k++) {
    g.fillStyle = `rgba(200, 232, 255, ${0.17 - k * 0.02})`;
    g.beginPath();
    g.arc(cx + (hash(cx + k * 3) - 0.4) * 36 + k * 6, topY - 12 - k * 22, 26 + k * 9, 0, Math.PI * 2);
    g.fill();
  }
}

function paintReactorScene(g: CanvasRenderingContext2D, w: number, h: number, accent: string): void {
  const hy = 352;
  const ar = rgbOf(accent);
  const sky = g.createLinearGradient(0, 0, 0, hy);
  sky.addColorStop(0, '#040920');
  sky.addColorStop(0.55, '#0e2a5c');
  sky.addColorStop(1, '#2f78b4');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, hy);
  scatterStars(g, w, 200, 90, 140);

  // полярное сияние
  g.lineCap = 'round';
  for (let b = 0; b < 3; b++) {
    for (const [lw, a] of [[46, 0.05], [26, 0.07], [10, 0.1]] as Array<[number, number]>) {
      g.strokeStyle = b === 1 ? `rgba(120, 255, 200, ${a})` : `rgba(${ar}, ${a})`;
      g.lineWidth = lw;
      g.beginPath();
      for (let x = -20; x <= w + 20; x += 24) {
        const y = 70 + b * 44 + Math.sin(x * 0.008 + b * 1.7) * 26 + Math.sin(x * 0.021 + b) * 8;
        if (x === -20) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
  }

  // дальние горы
  g.fillStyle = '#0a1a38';
  g.beginPath();
  g.moveTo(0, hy);
  for (let x = 0; x <= w; x += 16) g.lineTo(x, hy - 46 - Math.sin(x * 0.012) * 26 - Math.sin(x * 0.031 + 1) * 10);
  g.lineTo(w, hy);
  g.closePath();
  g.fill();

  // прожекторы
  lightBeam(g, 330, hy, 190, 10, 40, '200, 240, 255', 0.2);
  lightBeam(g, 720, hy, 860, 10, 40, '200, 240, 255', 0.18);

  // массивные башни реакторов
  const towers: Array<[number, number, number, number, number]> = [
    [110, 40, 270, 170, 120],
    [330, 130, 200, 130, 90],
    [600, 100, 210, 140, 95],
    [880, 30, 290, 180, 130],
  ];
  for (const [cx, topY, wB, wT, wW] of towers) coolingTower(g, cx, hy + 4, topY, wB, wT, wW, ar);

  // мосты-трубы между башнями
  for (const [x0, x1, y] of [[200, 262, 300], [392, 520, 286], [670, 790, 292]] as Array<[number, number, number]>) {
    g.strokeStyle = '#1c3a62';
    g.lineWidth = 11;
    g.beginPath();
    g.moveTo(x0, y);
    g.lineTo(x1, y);
    g.stroke();
    g.strokeStyle = `rgba(${ar}, 0.55)`;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x0, y - 3);
    g.lineTo(x1, y - 3);
    g.stroke();
  }

  const haze = g.createLinearGradient(0, hy - 70, 0, hy + 12);
  haze.addColorStop(0, `rgba(${ar}, 0)`);
  haze.addColorStop(1, `rgba(${ar}, 0.32)`);
  g.fillStyle = haze;
  g.fillRect(0, hy - 70, w, 82);

  const ground = g.createLinearGradient(0, hy, 0, h);
  ground.addColorStop(0, '#0c2038');
  ground.addColorStop(1, '#03060f');
  g.fillStyle = ground;
  g.fillRect(0, hy, w, h - hy);
  perspectiveRoad(g, h, 440, hy, 540, '#26405e', '#0e1a2c', accent, '#e8f6ff', ar);
  glowDot(g, 440, hy + 50, 280, ar, 0.2);

  // искры и частицы энергии
  for (let i = 0; i < 80; i++) {
    glowDot(g, hash(i * 3 + 150) * w, 90 + hash(i * 5 + 151) * 330, 3 + hash(i * 7 + 152) * 5, '150, 235, 255', 0.55);
  }
}

// ───────────────────── Мини-радар карты (вставка в углу) ─────────────────────

function drawMiniRadar(
  g: CanvasRenderingContext2D,
  def: MapDef,
  x: number,
  y: number,
  w: number,
  h: number,
  accent: string,
): void {
  g.fillStyle = 'rgba(0, 0, 0, 0.5)';
  roundRect(g, x + 3, y + 8, w, h, 20);
  g.fill();
  roundRect(g, x - 5, y - 5, w + 10, h + 10, 24);
  g.fillStyle = INK;
  g.fill();
  roundRect(g, x, y, w, h, 19);
  g.fillStyle = vGrad(g, y, y + h, '#082634', '#050f1a');
  g.fill();

  g.save();
  roundRect(g, x, y, w, h, 19);
  g.clip();
  g.strokeStyle = 'rgba(120, 230, 255, 0.09)';
  g.lineWidth = 1;
  for (let k = 1; k < 12; k++) {
    g.beginPath();
    g.moveTo(x + k * 22, y);
    g.lineTo(x + k * 22, y + h);
    g.stroke();
    g.beginPath();
    g.moveTo(x, y + k * 22);
    g.lineTo(x + w, y + k * 22);
    g.stroke();
  }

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
  const padX = 18;
  const top = 38;
  const padB = 16;
  const sc = Math.min((w - padX * 2) / (maxX - minX), (h - top - padB) / (maxZ - minZ));
  const ox = x + (w - (maxX - minX) * sc) / 2;
  const oy = y + top + (h - top - padB - (maxZ - minZ) * sc) / 2;
  const tx = (px: number): number => ox + (px - minX) * sc;
  const ty = (pz: number): number => oy + (pz - minZ) * sc;

  g.fillStyle = 'rgba(70, 200, 120, 0.2)';
  g.fillRect(tx(def.bounds.x), ty(def.bounds.z), def.bounds.w * sc, def.bounds.d * sc);
  g.strokeStyle = 'rgba(120, 255, 170, 0.6)';
  g.lineWidth = 2;
  g.strokeRect(tx(def.bounds.x), ty(def.bounds.z), def.bounds.w * sc, def.bounds.d * sc);
  g.fillStyle = 'rgba(255, 110, 80, 0.5)';
  for (const b of def.blocked) g.fillRect(tx(b.x), ty(b.z), b.w * sc, b.d * sc);

  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = '#2b2b3d';
  g.lineWidth = Math.max(4, def.roadHalfWidth * 2 * sc);
  g.beginPath();
  def.path.forEach((p, i) => (i === 0 ? g.moveTo(tx(p.x), ty(p.z)) : g.lineTo(tx(p.x), ty(p.z))));
  g.stroke();
  g.strokeStyle = accent;
  g.lineWidth = 2;
  g.setLineDash([7, 6]);
  g.stroke();
  g.setLineDash([]);

  const a = def.path[0];
  const z = def.path[def.path.length - 1];
  glowDot(g, tx(a.x), ty(a.z), 16, '125, 255, 125', 0.8);
  glowDot(g, tx(z.x), ty(z.z), 16, '255, 90, 90', 0.8);
  g.fillStyle = '#7dff7d';
  g.beginPath();
  g.arc(tx(a.x), ty(a.z), 5.5, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#ff5a5a';
  g.beginPath();
  g.arc(tx(z.x), ty(z.z), 5.5, 0, Math.PI * 2);
  g.fill();
  g.restore();

  // шапка и уголки
  g.fillStyle = `rgba(${rgbOf(accent)}, 0.9)`;
  g.font = BOARD_FONT(17);
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('MAP RADAR', x + 18, y + 22);
  drawRivet(g, x + w - 20, y + 22, 5);
  g.strokeStyle = accent;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(x + 8, y + 56);
  g.lineTo(x + 8, y + 40);
  g.lineTo(x + 24, y + 40);
  g.moveTo(x + w - 8, y + h - 14);
  g.lineTo(x + w - 8, y + h - 8);
  g.lineTo(x + w - 24, y + h - 8);
  g.stroke();
  roundRect(g, x, y, w, h, 19);
  g.lineWidth = 4;
  g.strokeStyle = accent;
  g.stroke();
}

// ───────────────────────── Кнопки и бейджи ─────────────────────────

function glossyButton(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  accent: string,
  text: string,
  size: number,
): void {
  const x = cx - w / 2;
  const y = cy - h / 2;
  const r = h / 2;
  g.fillStyle = 'rgba(0, 0, 0, 0.5)';
  roundRect(g, x + 2, y + 7, w, h, r);
  g.fill();
  roundRect(g, x - 5, y - 5, w + 10, h + 10, r + 5);
  g.fillStyle = INK;
  g.fill();
  roundRect(g, x, y, w, h, r);
  g.fillStyle = vGrad(g, y, y + h, shadeHex(accent, 0.45), shadeHex(accent, -0.25));
  g.fill();
  g.save();
  roundRect(g, x, y, w, h, r);
  g.clip();
  const gl = g.createLinearGradient(0, y, 0, y + h * 0.55);
  gl.addColorStop(0, 'rgba(255, 255, 255, 0.6)');
  gl.addColorStop(1, 'rgba(255, 255, 255, 0.05)');
  g.fillStyle = gl;
  g.fillRect(x, y, w, h * 0.5);
  g.restore();
  roundRect(g, x + 4, y + 4, w - 8, h - 8, r - 4);
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(255, 255, 255, 0.7)';
  g.stroke();
  outlined(g, text, cx, cy + 2, size, '#ffffff');
}

function comingSoonBadge(g: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, accent: string): void {
  const x = cx - w / 2;
  const y = cy - h / 2;
  const r = h / 2;
  g.fillStyle = 'rgba(0, 0, 0, 0.5)';
  roundRect(g, x + 2, y + 7, w, h, r);
  g.fill();
  roundRect(g, x - 5, y - 5, w + 10, h + 10, r + 5);
  g.fillStyle = INK;
  g.fill();
  roundRect(g, x, y, w, h, r);
  g.fillStyle = vGrad(g, y, y + h, 'rgba(38, 26, 78, 0.96)', 'rgba(6, 3, 20, 0.96)');
  g.fill();
  g.save();
  roundRect(g, x, y, w, h, r);
  g.clip();
  const gl = g.createLinearGradient(0, y, 0, y + h * 0.5);
  gl.addColorStop(0, 'rgba(255, 255, 255, 0.32)');
  gl.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
  g.fillStyle = gl;
  g.fillRect(x, y, w, h * 0.5);
  g.restore();
  roundRect(g, x, y, w, h, r);
  g.lineWidth = 5;
  g.strokeStyle = accent;
  g.stroke();
  drawRivet(g, x + r * 0.55, cy, 6);
  drawRivet(g, x + w - r * 0.55, cy, 6);
  g.save();
  g.shadowColor = accent;
  g.shadowBlur = 14;
  outlined(g, 'COMING SOON', cx, cy + 2, 48, accent);
  g.restore();
}

// ───────────────────── Toilet City / Cameraman HQ — постер карты ─────────────────────

export function mapBoardTexture(id: MapId, accent: string, tagline: string): THREE.CanvasTexture {
  const def = MAPS[id];
  return canvasTex(1024, 512, (g, w, h) => {
    if (id === 'toilet_city') paintToiletCity(g, w, h, accent);
    else paintReactorScene(g, w, h, accent);

    // затемнение под текст слева и снизу
    const left = g.createLinearGradient(0, 0, w * 0.72, 0);
    left.addColorStop(0, 'rgba(4, 2, 16, 0.74)');
    left.addColorStop(0.7, 'rgba(4, 2, 16, 0.32)');
    left.addColorStop(1, 'rgba(4, 2, 16, 0)');
    g.fillStyle = left;
    g.fillRect(0, 0, w, h);
    const bottom = g.createLinearGradient(0, h * 0.62, 0, h);
    bottom.addColorStop(0, 'rgba(0, 0, 0, 0)');
    bottom.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
    g.fillStyle = bottom;
    g.fillRect(0, 0, w, h);

    drawMiniRadar(g, def, 728, 206, 262, 268, accent);
    drawComicFrame(g, w, h, accent);

    // крупный глянцевый логотип карты (в две строки)
    const cx = 370;
    const colW = 610;
    const name = def.name.toUpperCase();
    const words = name.split(' ');
    const line1 = words.length > 1 ? words[0] : name;
    const line2 = words.length > 1 ? words.slice(1).join(' ') : '';
    const s1 = fitSize(g, line1, 96, colW, 40);
    const s = line2 ? Math.min(s1, fitSize(g, line2, 96, colW, 40)) : s1;
    g.save();
    g.shadowColor = accent;
    g.shadowBlur = 26;
    if (line2) {
      outlined(g, line1, cx, 100, s, glossFill(g, 100, s, accent));
      outlined(g, line2, cx, 100 + s * 0.88, s, glossFill(g, 100 + s * 0.88, s, accent));
    } else {
      outlined(g, line1, cx, 140, s, glossFill(g, 140, s, accent));
    }
    g.restore();

    g.save();
    g.shadowColor = accent;
    g.shadowBlur = 12;
    fitOutlined(g, tagline, cx, 252, colW, 36, accent, 22);
    g.restore();
    fitOutlined(g, 'EASY · NORMAL', cx, 308, colW, 34, '#ffe35a', 24);
    fitOutlined(g, 'NIGHTMARE · ENDLESS', cx, 350, colW, 34, '#ffe35a', 24);
    glossyButton(g, cx, 422, 290, 66, accent, 'STEP IN!', 40);
  }, 1);
}

// ───────────────────── Closed: Desert / Toilet HQ / Toilet Lab ─────────────────────

function cactus(g: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  const grad = g.createLinearGradient(cx - 28 * s, 0, cx + 28 * s, 0);
  grad.addColorStop(0, '#2b7a2e');
  grad.addColorStop(0.42, '#66bf50');
  grad.addColorStop(1, '#245f28');
  g.fillStyle = grad;
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(10, 40, 14, 0.75)';
  const part = (px: number, py: number, pw: number, ph: number, pr: number): void => {
    roundRect(g, px, py, pw, ph, pr);
    g.fill();
    g.stroke();
  };
  part(cx - 9 * s, cy - 56 * s, 18 * s, 56 * s, 8 * s);
  part(cx - 26 * s, cy - 38 * s, 12 * s, 10 * s, 4 * s);
  part(cx - 26 * s, cy - 50 * s, 10 * s, 18 * s, 4 * s);
  part(cx + 14 * s, cy - 30 * s, 12 * s, 10 * s, 4 * s);
  part(cx + 16 * s, cy - 44 * s, 10 * s, 18 * s, 4 * s);
  g.fillStyle = 'rgba(255, 244, 190, 0.8)';
  for (let k = 0; k < 16; k++) {
    g.fillRect(cx - 6 * s + hash(k * 3 + cx) * 12 * s, cy - 52 * s + hash(k * 5 + cy) * 48 * s, 1.5, 1.5);
  }
  g.fillStyle = '#ff7ab0';
  g.beginPath();
  g.arc(cx, cy - 58 * s, 5 * s, 0, Math.PI * 2);
  g.fill();
}

function crack(g: CanvasRenderingContext2D, x: number, y: number, len: number, seed: number): void {
  let cx = x;
  let cy = y;
  let ang = hash(seed) * Math.PI * 2;
  const pts: Array<[number, number]> = [[cx, cy]];
  for (let s = 0; s < 5; s++) {
    ang += (hash(seed + s * 3 + 1) - 0.5) * 1.6;
    cx += Math.cos(ang) * (len / 5);
    cy += Math.sin(ang) * (len / 5);
    pts.push([cx, cy]);
  }
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(16, 8, 3, 0.8)';
  g.lineWidth = 2.4;
  g.beginPath();
  pts.forEach(([px, py], i) => (i === 0 ? g.moveTo(px, py) : g.lineTo(px, py)));
  g.stroke();
  g.strokeStyle = 'rgba(255, 226, 160, 0.3)';
  g.lineWidth = 1;
  g.beginPath();
  pts.forEach(([px, py], i) => (i === 0 ? g.moveTo(px + 1.2, py + 1.2) : g.lineTo(px + 1.2, py + 1.2)));
  g.stroke();
}

function paintDesert(g: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#ffe29a');
  sky.addColorStop(0.6, '#ffb24a');
  sky.addColorStop(1, '#e4802a');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);

  // солнце с ореолом
  glowDot(g, w * 0.8, 170, 250, '255, 246, 190', 0.65);
  const sun = g.createRadialGradient(w * 0.8 - 18, 152, 6, w * 0.8, 170, 78);
  sun.addColorStop(0, '#fffde8');
  sun.addColorStop(1, '#ffe494');
  g.fillStyle = sun;
  g.beginPath();
  g.arc(Math.round(w * 0.8), 170, 78, 0, Math.PI * 2);
  g.fill();

  // дальние горы в дымке
  g.fillStyle = 'rgba(206, 128, 62, 0.55)';
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w; x += 16) g.lineTo(x, 318 - Math.sin(x * 0.006) * 26 - Math.sin(x * 0.019 + 2) * 12);
  g.lineTo(w, h);
  g.closePath();
  g.fill();

  // пирамиды: освещённая и теневая грани, кладка, тень на песке
  const pyr: Array<[number, number, number]> = [
    [250, 330, 150],
    [430, 345, 105],
    [610, 335, 80],
  ];
  for (const [cx, by, sz] of pyr) {
    g.fillStyle = 'rgba(120, 66, 20, 0.35)';
    g.beginPath();
    g.ellipse(cx + sz * 0.5, by + 4, sz * 1.25, 9, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = vGrad(g, by - sz * 0.95, by, '#f8cc6a', '#e0a040');
    g.beginPath();
    g.moveTo(cx - sz, by);
    g.lineTo(cx, by - sz * 0.95);
    g.lineTo(cx, by);
    g.closePath();
    g.fill();
    g.fillStyle = vGrad(g, by - sz * 0.95, by, '#c8863a', '#8a4c1c');
    g.beginPath();
    g.moveTo(cx, by - sz * 0.95);
    g.lineTo(cx + sz, by);
    g.lineTo(cx, by);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(110, 62, 20, 0.28)';
    g.lineWidth = 1.5;
    for (let r = 1; r <= 6; r++) {
      const f = r / 7;
      const y = by - sz * 0.95 * f;
      g.beginPath();
      g.moveTo(cx - sz * (1 - f), y);
      g.lineTo(cx + sz * (1 - f), y);
      g.stroke();
    }
  }

  // песчаная буря: полупрозрачные волнистые полосы
  for (let b = 0; b < 4; b++) {
    const y0 = 236 + b * 30;
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, `rgba(255, 224, 160, ${0.05 + b * 0.02})`);
    grad.addColorStop(0.5, `rgba(255, 226, 170, ${0.22 - b * 0.03})`);
    grad.addColorStop(1, `rgba(255, 224, 160, ${0.08 + b * 0.02})`);
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, y0);
    for (let x = 0; x <= w; x += 20) g.lineTo(x, y0 + Math.sin(x * 0.012 + b * 1.3) * 16);
    for (let x = w; x >= 0; x -= 20) g.lineTo(x, y0 + 56 + Math.sin(x * 0.015 + b) * 14);
    g.closePath();
    g.fill();
  }

  // дюны со штрихами ряби
  const dune = (base: number, amp: number, k: number, color: string): void => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 16) g.lineTo(x, base + Math.sin(x * k) * amp + Math.sin(x * k * 2.7 + 1) * amp * 0.3);
    g.lineTo(w, h);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(130, 76, 24, 0.16)';
    g.lineWidth = 1.5;
    for (let r = 1; r <= 5; r++) {
      g.beginPath();
      for (let x = 0; x <= w; x += 16) {
        const y = base + r * 14 + Math.sin(x * k) * amp * 0.8 + Math.sin(x * k * 2.7 + 1) * amp * 0.25;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    g.strokeStyle = 'rgba(255, 238, 190, 0.35)';
    g.lineWidth = 2;
    g.beginPath();
    for (let x = 0; x <= w; x += 16) {
      const y = base + Math.sin(x * k) * amp + Math.sin(x * k * 2.7 + 1) * amp * 0.3;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  };
  dune(350, 22, 0.011, '#f2c264');
  dune(410, 18, 0.017, '#dca44c');

  // дорога с трещинами
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const road = (): void => {
    g.beginPath();
    g.moveTo(70, 470);
    g.bezierCurveTo(300, 330, 520, 520, 760, 380);
    g.bezierCurveTo(860, 330, 930, 360, 980, 330);
  };
  g.strokeStyle = 'rgba(40, 22, 10, 0.55)';
  g.lineWidth = 42;
  road();
  g.stroke();
  g.strokeStyle = '#6a4626';
  g.lineWidth = 34;
  road();
  g.stroke();
  g.strokeStyle = '#f7e7b0';
  g.lineWidth = 4;
  g.setLineDash([16, 14]);
  road();
  g.stroke();
  g.setLineDash([]);
  for (let k = 0; k < 9; k++) {
    const t = 0.06 + k * 0.105;
    crack(g, cubicAt(70, 300, 520, 760, t), cubicAt(470, 330, 520, 380, t) + (hash(k + 5) - 0.5) * 12, 18 + hash(k + 9) * 14, k * 7 + 1);
  }
  for (let k = 0; k < 3; k++) {
    const t = 0.15 + k * 0.32;
    crack(g, cubicAt(760, 860, 930, 980, t), cubicAt(380, 330, 360, 330, t) + (hash(k + 21) - 0.5) * 10, 16 + hash(k + 25) * 10, k * 11 + 40);
  }

  cactus(g, 110, 400, 1);
  cactus(g, 900, 415, 1);
  g.strokeStyle = '#7a4a1e';
  g.lineWidth = 1.6;
  g.beginPath();
  g.arc(640, 440, 15, 0, Math.PI * 2);
  g.stroke();
  for (let k = 0; k < 6; k++) {
    g.beginPath();
    g.arc(640, 440, 4 + k * 2.2, hash(k + 61) * 6, hash(k + 61) * 6 + 3.6);
    g.stroke();
  }

  // летящий песок
  g.lineCap = 'round';
  for (let i = 0; i < 220; i++) {
    const x = hash(i * 3 + 200) * w;
    const y = 190 + hash(i * 5 + 201) * 300;
    const len = 14 + hash(i * 7 + 202) * 40;
    g.strokeStyle = `rgba(255, 232, 180, ${0.1 + hash(i * 11 + 203) * 0.26})`;
    g.lineWidth = 1 + hash(i * 13 + 204) * 1.4;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + len, y + len * 0.12);
    g.stroke();
  }
}

function paintHq(g: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#2a0709');
  sky.addColorStop(0.65, '#8a1c14');
  sky.addColorStop(1, '#c43a1c');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  glowDot(g, w * 0.5, 396, 460, '255, 100, 40', 0.5);

  // дымные облака
  for (let i = 0; i < 14; i++) {
    g.fillStyle = `rgba(24, 6, 6, ${0.16 + hash(i + 80) * 0.14})`;
    g.beginPath();
    g.arc(hash(i * 3 + 81) * w, 40 + hash(i * 5 + 82) * 190, 50 + hash(i * 7 + 83) * 70, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 6; i++) {
    g.fillStyle = `rgba(255, 220, 200, ${0.06 + hash(i + 3) * 0.05})`;
    g.beginPath();
    g.arc(170 + i * 52, 230 - i * 16, 32 + i * 5, 0, Math.PI * 2);
    g.fill();
  }

  // дальний ряд цехов
  let fx = 0;
  let fi = 0;
  while (fx < w) {
    const bw = 70 + hash(fi * 3 + 90) * 60;
    const bh = 60 + hash(fi * 7 + 91) * 70;
    g.fillStyle = '#3c0e0c';
    g.fillRect(fx, 396 - bh, bw, bh + 4);
    fx += bw + 6;
    fi++;
  }

  // прожекторы
  lightBeam(g, 230, 392, 70, 10, 54, '255, 244, 210', 0.3);
  lightBeam(g, 520, 392, 640, 0, 46, '255, 244, 210', 0.26);
  lightBeam(g, 800, 392, 960, 10, 54, '255, 244, 210', 0.3);

  // основные корпуса: окна, трубы в полоску, дым
  let x = 0;
  let i = 0;
  while (x < w) {
    const bw = 110 + hash(i * 3 + 1) * 80;
    const bh = 110 + hash(i * 7 + 2) * 110;
    const top = 396 - bh;
    g.fillStyle = vGrad(g, top, 396, i % 2 === 0 ? '#2a0b0b' : '#381010', '#120404');
    g.fillRect(x, top, bw, bh + 10);
    g.fillStyle = 'rgba(255, 140, 90, 0.18)';
    g.fillRect(x, top, 3, bh);
    for (let wy = top + 14; wy < 378; wy += 20) {
      for (let wx = x + 12; wx < x + bw - 16; wx += 17) {
        if (hash(i * 31 + wx * 0.13 + wy * 0.07) < 0.34) {
          g.fillStyle = 'rgba(255, 176, 64, 0.88)';
          g.fillRect(wx, wy, 8, 11);
        }
      }
    }
    if (i % 2 === 1) {
      const chx = x + bw * 0.65;
      const chTop = top - 70;
      for (let k = 0; k < 5; k++) {
        g.fillStyle = k % 2 === 0 ? '#f0ece8' : '#c8281a';
        g.fillRect(chx, chTop + k * 15, 24, 15);
      }
      g.strokeStyle = INK;
      g.lineWidth = 2;
      g.strokeRect(chx, chTop, 24, 75);
      g.fillStyle = '#ff5a2a';
      g.fillRect(chx - 2, chTop - 4, 28, 9);
      glowDot(g, chx + 12, chTop, 26, '255, 110, 50', 0.8);
      for (let k = 0; k < 7; k++) {
        g.fillStyle = `rgba(34, 12, 12, ${0.58 - k * 0.07})`;
        g.beginPath();
        g.arc(chx + 12 + k * 12 + hash(i + k) * 8, chTop - 14 - k * 22, 14 + k * 8, 0, Math.PI * 2);
        g.fill();
      }
    }
    x += bw + 12;
    i++;
  }

  // труба-коллектор с кронштейнами
  g.strokeStyle = '#5a2020';
  g.lineWidth = 8;
  g.beginPath();
  g.moveTo(0, 372);
  g.lineTo(w, 372);
  g.stroke();
  g.strokeStyle = 'rgba(255, 150, 120, 0.4)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, 369);
  g.lineTo(w, 369);
  g.stroke();
  g.fillStyle = '#3a1212';
  for (let k = 60; k < w; k += 130) g.fillRect(k, 372, 8, 20);

  // земля с разметкой
  g.fillStyle = vGrad(g, 396, h, '#2e0c0c', '#120404');
  g.fillRect(0, 396, w, h - 396);
  glowDot(g, 500, 462, 280, '255, 120, 50', 0.18);
  g.fillStyle = 'rgba(240, 220, 150, 0.5)';
  for (let k = 20; k < w; k += 120) g.fillRect(k, 452, 64, 6);

  // полосатый бордюр с фаской и тенью
  g.save();
  g.beginPath();
  g.rect(0, 388, w, 20);
  g.clip();
  g.fillStyle = '#e8c020';
  g.fillRect(0, 388, w, 20);
  g.fillStyle = '#18080a';
  for (let k = -40; k < w + 40; k += 44) {
    g.beginPath();
    g.moveTo(k, 408);
    g.lineTo(k + 22, 408);
    g.lineTo(k + 44, 388);
    g.lineTo(k + 22, 388);
    g.closePath();
    g.fill();
  }
  g.fillStyle = 'rgba(255, 255, 255, 0.4)';
  g.fillRect(0, 388, w, 3);
  g.restore();
  g.fillStyle = vGrad(g, 408, 428, 'rgba(0, 0, 0, 0.55)', 'rgba(0, 0, 0, 0)');
  g.fillRect(0, 408, w, 20);

  // искры
  for (let k = 0; k < 40; k++) {
    glowDot(g, hash(k * 3 + 120) * w, 250 + hash(k * 5 + 121) * 150, 3 + hash(k * 7 + 122) * 4, '255, 170, 70', 0.7);
  }
}

function paintLab(g: CanvasRenderingContext2D, w: number, h: number): void {
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0d2233');
  bg.addColorStop(1, '#2c6f8f');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // техно-сетка: каждая четвёртая линия ярче
  for (let k = 0; k <= w; k += 48) {
    g.strokeStyle = k % 192 === 0 ? 'rgba(184, 240, 255, 0.2)' : 'rgba(184, 240, 255, 0.09)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(k, 0);
    g.lineTo(k, 392);
    g.stroke();
  }
  for (let k = 0; k <= 392; k += 48) {
    g.strokeStyle = k % 192 === 0 ? 'rgba(184, 240, 255, 0.2)' : 'rgba(184, 240, 255, 0.09)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, k);
    g.lineTo(w, k);
    g.stroke();
  }

  // пол с перспективной сеткой
  g.fillStyle = vGrad(g, 392, h, '#1b4560', '#0a1e2c');
  g.fillRect(0, 392, w, h - 392);
  g.strokeStyle = 'rgba(127, 232, 255, 0.16)';
  g.lineWidth = 1.5;
  for (let k = -12; k <= 12; k++) {
    g.beginPath();
    g.moveTo(w / 2 + k * 36, 392);
    g.lineTo(w / 2 + k * 150, h);
    g.stroke();
  }
  for (let k = 1; k <= 5; k++) {
    const y = 392 + (k * k) * 4.6;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(w, y);
    g.stroke();
  }

  // голограммы по бокам над куполами
  const holo = (hx: number, hy: number, hw: number, hh: number, seed: number): void => {
    g.fillStyle = 'rgba(127, 232, 255, 0.12)';
    roundRect(g, hx, hy, hw, hh, 12);
    g.fill();
    g.lineWidth = 2.5;
    g.strokeStyle = 'rgba(160, 240, 255, 0.85)';
    g.stroke();
    g.save();
    roundRect(g, hx, hy, hw, hh, 12);
    g.clip();
    g.strokeStyle = 'rgba(160, 240, 255, 0.12)';
    g.lineWidth = 1;
    for (let sy = hy + 4; sy < hy + hh; sy += 6) {
      g.beginPath();
      g.moveTo(hx, sy);
      g.lineTo(hx + hw, sy);
      g.stroke();
    }
    for (let k = 0; k < 5; k++) {
      const bh = 14 + hash(seed + k * 3) * (hh - 40);
      g.fillStyle = 'rgba(120, 255, 210, 0.7)';
      g.fillRect(hx + 14 + k * 18, hy + hh - 12 - bh, 11, bh);
    }
    g.strokeStyle = 'rgba(255, 190, 255, 0.85)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(hx + hw - 36, hy + 36, 18, -0.5, Math.PI * 1.4);
    g.stroke();
    g.restore();
  };

  // купола с реакторами внутри
  for (const [cx, r] of [[190, 110], [520, 150], [850, 100]] as Array<[number, number]>) {
    lightBeam(g, cx, 392 - r, cx, 392 - r - 150, 44, '127, 232, 255', 0.2);
    const glass = g.createRadialGradient(cx - r * 0.3, 392 - r * 0.6, r * 0.1, cx, 392, r);
    glass.addColorStop(0, '#3a8ab0');
    glass.addColorStop(1, '#10344c');
    g.fillStyle = glass;
    g.beginPath();
    g.arc(cx, 392, r, Math.PI, 0);
    g.closePath();
    g.fill();
    glowDot(g, cx, 392 - r * 0.42, r * 0.7, '127, 255, 230', 0.5);
    const orb = g.createRadialGradient(cx, 392 - r * 0.42, 2, cx, 392 - r * 0.42, r * 0.26);
    orb.addColorStop(0, '#ffffff');
    orb.addColorStop(0.5, '#8ffff0');
    orb.addColorStop(1, '#27c8d8');
    g.fillStyle = orb;
    g.beginPath();
    g.arc(cx, 392 - r * 0.42, r * 0.26, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(200, 255, 255, 0.6)';
    g.lineWidth = 2;
    g.beginPath();
    g.ellipse(cx, 392 - r * 0.42, r * 0.42, r * 0.12, -0.3, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.ellipse(cx, 392 - r * 0.42, r * 0.42, r * 0.12, 0.5, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 6;
    g.strokeStyle = '#7fe8ff';
    g.beginPath();
    g.arc(cx, 392, r, Math.PI, 0);
    g.closePath();
    g.stroke();
    g.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(cx, 392, r - 14, Math.PI * 1.08, Math.PI * 1.34);
    g.stroke();
  }
  holo(60, 176, 168, 112, 7);
  holo(796, 196, 168, 108, 19);

  // колбы-реакторы со светящейся жидкостью и пузырьками
  const liquid = ['#4bffb0', '#7fe8ff', '#b36bff', '#4bffb0'];
  for (let k = 0; k < 4; k++) {
    const tx = 330 + k * 120 + (k > 1 ? 150 : 0);
    glowDot(g, tx + 23, 300, 70, rgbOf(liquid[k]), 0.35);
    roundRect(g, tx, 200, 46, 190, 20);
    g.fillStyle = 'rgba(20, 60, 85, 0.9)';
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = '#b8f0ff';
    g.stroke();
    g.save();
    g.shadowColor = liquid[k];
    g.shadowBlur = 16;
    roundRect(g, tx + 6, 290 - k * 12, 34, 94 + k * 12, 14);
    g.fillStyle = liquid[k];
    g.fill();
    g.restore();
    g.fillStyle = 'rgba(255, 255, 255, 0.7)';
    for (let b = 0; b < 5; b++) {
      g.beginPath();
      g.arc(tx + 14 + hash(k * 9 + b) * 18, 300 - k * 10 + hash(k * 13 + b + 3) * 70, 2 + hash(b + k) * 2.4, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = 'rgba(255, 255, 255, 0.35)';
    g.fillRect(tx + 7, 214, 5, 120);
    roundRect(g, tx - 4, 190, 54, 14, 6);
    g.fillStyle = '#5a7a90';
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = INK;
    g.stroke();
  }

  // кабели и частицы данных
  g.strokeStyle = 'rgba(127, 232, 255, 0.4)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(290, 392);
  g.bezierCurveTo(300, 330, 330, 330, 352, 200);
  g.moveTo(760, 392);
  g.bezierCurveTo(780, 320, 840, 320, 866, 200);
  g.stroke();
  for (let k = 0; k < 60; k++) {
    glowDot(g, hash(k * 3 + 300) * w, 30 + hash(k * 5 + 301) * 360, 2 + hash(k * 7 + 302) * 4, '160, 245, 255', 0.55);
  }
}

export function closedBoardTexture(kind: ClosedKind, title: string, accent: string): THREE.CanvasTexture {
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
    drawComicFrame(g, w, h, accent);

    g.save();
    g.shadowColor = accent;
    g.shadowBlur = 22;
    fitOutlined(g, title, w / 2, 86, w - 140, 118, '#ffffff', 56);
    g.restore();
    comingSoonBadge(g, w / 2, 444, 460, 78, accent);
  }, 1);
}

// ───────────────────── Endless: Alpha Hills ─────────────────────

/** Череп: кость с градиентом, глазницы с красным свечением, зубы и трещина. */
function drawSkull(g: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  glowDot(g, cx, cy, s * 1.1, '255, 40, 70', 0.5);
  g.lineJoin = 'round';
  g.lineWidth = s * 0.07;
  g.strokeStyle = INK;
  const bone = g.createLinearGradient(0, cy - s * 0.5, 0, cy + s * 0.5);
  bone.addColorStop(0, '#fffaf0');
  bone.addColorStop(1, '#c4b9a0');
  roundRect(g, cx - s * 0.27, cy + s * 0.16, s * 0.54, s * 0.32, s * 0.09);
  g.fillStyle = bone;
  g.fill();
  g.stroke();
  g.beginPath();
  g.ellipse(cx, cy - s * 0.1, s * 0.46, s * 0.42, 0, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.strokeStyle = 'rgba(40, 24, 12, 0.7)';
  g.lineWidth = s * 0.03;
  for (let k = -1; k <= 1; k++) {
    g.beginPath();
    g.moveTo(cx + k * s * 0.13, cy + s * 0.2);
    g.lineTo(cx + k * s * 0.13, cy + s * 0.46);
    g.stroke();
  }
  for (const sx of [-1, 1]) {
    const ex = cx + sx * s * 0.18;
    const ey = cy - s * 0.04;
    g.fillStyle = '#17030a';
    g.beginPath();
    g.ellipse(ex, ey, s * 0.13, s * 0.15, 0, 0, Math.PI * 2);
    g.fill();
    glowDot(g, ex, ey, s * 0.16, '255, 50, 80', 0.95);
  }
  g.fillStyle = '#17030a';
  g.beginPath();
  g.moveTo(cx, cy + s * 0.07);
  g.lineTo(cx - s * 0.06, cy + s * 0.18);
  g.lineTo(cx + s * 0.06, cy + s * 0.18);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(60, 30, 16, 0.65)';
  g.lineWidth = s * 0.025;
  g.beginPath();
  g.moveTo(cx + s * 0.1, cy - s * 0.5);
  g.lineTo(cx + s * 0.04, cy - s * 0.36);
  g.lineTo(cx + s * 0.12, cy - s * 0.26);
  g.stroke();
}

function paintEndless(g: CanvasRenderingContext2D, w: number, h: number): void {
  const bg = g.createRadialGradient(w / 2, h * 0.55, 40, w / 2, h * 0.55, w * 0.7);
  bg.addColorStop(0, '#7a0f20');
  bg.addColorStop(1, '#17030a');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255, 40, 70, 0.14)';
  g.lineWidth = 16;
  for (let i = -h; i < w; i += 60) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + h, h);
    g.stroke();
  }
  scatterStars(g, w, 200, 50, 400);

  // треснувшая кровавая луна
  glowDot(g, 190, 140, 190, '255, 40, 70', 0.5);
  const moon = g.createRadialGradient(176, 126, 6, 190, 140, 66);
  moon.addColorStop(0, '#ff6a78');
  moon.addColorStop(1, '#8a0c1c');
  g.fillStyle = moon;
  g.beginPath();
  g.arc(190, 140, 66, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(30, 2, 8, 0.7)';
  g.lineWidth = 2.4;
  g.beginPath();
  g.moveTo(160, 98);
  g.lineTo(184, 128);
  g.lineTo(176, 152);
  g.lineTo(204, 186);
  g.moveTo(184, 128);
  g.lineTo(220, 120);
  g.stroke();

  // силуэт титана за холмами
  const titan: Array<[number, number]> = [
    [730, 112], [790, 112], [850, 126], [884, 176], [902, 262], [886, 300], [866, 300], [852, 206],
    [836, 196], [838, 300], [820, 380], [700, 380], [682, 300], [684, 196], [668, 206], [654, 300],
    [634, 300], [618, 262], [636, 176], [670, 126],
  ];
  glowDot(g, 760, 200, 250, '255, 30, 60', 0.28);
  g.fillStyle = '#12030a';
  g.beginPath();
  g.arc(760, 78, 36, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(732, 56);
  g.lineTo(722, 20);
  g.lineTo(746, 46);
  g.moveTo(788, 56);
  g.lineTo(798, 20);
  g.lineTo(774, 46);
  g.fill();
  g.beginPath();
  titan.forEach(([px, py], i) => (i === 0 ? g.moveTo(px, py) : g.lineTo(px, py)));
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(255, 60, 80, 0.4)';
  g.lineWidth = 2;
  g.stroke();
  for (const ex of [748, 772]) glowDot(g, ex, 78, 14, '255, 60, 70', 1);

  // багровые холмы в три слоя
  const hill = (base: number, amp: number, k: number, ph: number, color: string, ridge: string): void => {
    const ys: number[] = [];
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 12) {
      const y = base + Math.sin(x * k + ph) * amp + Math.sin(x * k * 2.3 + ph * 1.7) * amp * 0.35;
      ys.push(y);
      g.lineTo(x, y);
    }
    g.lineTo(w, h);
    g.closePath();
    g.fill();
    g.strokeStyle = ridge;
    g.lineWidth = 3;
    g.beginPath();
    ys.forEach((y, i) => (i === 0 ? g.moveTo(0, y) : g.lineTo(i * 12, y)));
    g.stroke();
  };
  hill(335, 26, 0.008, 0.4, '#5a0a18', 'rgba(255, 90, 110, 0.45)');
  hill(385, 24, 0.012, 2.1, '#3a0610', 'rgba(255, 70, 90, 0.35)');
  hill(432, 18, 0.017, 4.0, '#1c0308', 'rgba(255, 50, 70, 0.3)');
  const mist = g.createLinearGradient(0, 300, 0, 400);
  mist.addColorStop(0, 'rgba(255, 40, 70, 0)');
  mist.addColorStop(1, 'rgba(255, 40, 70, 0.22)');
  g.fillStyle = mist;
  g.fillRect(0, 300, w, 100);

  // тлеющие искры
  for (let i = 0; i < 90; i++) {
    glowDot(g, hash(i * 3 + 410) * w, 120 + hash(i * 5 + 411) * 360, 2 + hash(i * 7 + 412) * 4, '255, 120, 90', 0.6);
  }
}

export function endlessBoardTexture(): THREE.CanvasTexture {
  return canvasTex(1024, 512, (g, w, h) => {
    paintEndless(g, w, h);
    const shadeB = g.createLinearGradient(0, h * 0.55, 0, h);
    shadeB.addColorStop(0, 'rgba(0, 0, 0, 0)');
    shadeB.addColorStop(1, 'rgba(0, 0, 0, 0.6)');
    g.fillStyle = shadeB;
    g.fillRect(0, 0, w, h);
    drawComicFrame(g, w, h, '#ff2f4d');

    drawSkull(g, w / 2, 112, 120);
    g.save();
    g.shadowColor = 'rgba(255, 47, 77, 0.9)';
    g.shadowBlur = 26;
    fitOutlined(g, 'Alpha Hills', w / 2, 285, w - 80, 120, '#ff2f4d', 60);
    g.restore();

    // чистый бейдж с подписью
    const bx = 112;
    const by = 360;
    const bw = w - 224;
    const bh = 112;
    g.fillStyle = 'rgba(0, 0, 0, 0.5)';
    roundRect(g, bx + 2, by + 7, bw, bh, 30);
    g.fill();
    roundRect(g, bx - 5, by - 5, bw + 10, bh + 10, 34);
    g.fillStyle = INK;
    g.fill();
    roundRect(g, bx, by, bw, bh, 29);
    g.fillStyle = vGrad(g, by, by + bh, 'rgba(60, 8, 22, 0.96)', 'rgba(14, 2, 8, 0.96)');
    g.fill();
    g.save();
    roundRect(g, bx, by, bw, bh, 29);
    g.clip();
    const gl = g.createLinearGradient(0, by, 0, by + bh * 0.5);
    gl.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
    gl.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
    g.fillStyle = gl;
    g.fillRect(bx, by, bw, bh * 0.5);
    g.restore();
    roundRect(g, bx, by, bw, bh, 29);
    g.lineWidth = 4;
    g.strokeStyle = '#ff2f4d';
    g.stroke();
    drawRivet(g, bx + 22, by + bh / 2, 6);
    drawRivet(g, bx + bw - 22, by + bh / 2, 6);
    fitOutlined(g, 'ENDLESS · HOW FAR CAN YOU GO?', w / 2, by + 36, bw - 100, 38, '#ffd0d6', 22);
    fitOutlined(g, 'WAVES NEVER END', w / 2, by + 80, bw - 100, 30, '#ff9aa8', 20);
  }, 1);
}
