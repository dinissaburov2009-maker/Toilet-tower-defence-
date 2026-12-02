import * as THREE from 'three/webgpu';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';
import type { ColliderBox } from './PlayerController';
import { MAPS } from '../core/data/maps';
import { RARITY_CHANCE } from '../core/data/units';
import type { MapId, Rarity } from '../core/types';

/**
 * LobbyMapBuilder — живая 3D-площадь лобби (Этап 2).
 *
 *  - Центр: ступенчатый монумент с золотым кубком и кольцом.
 *  - Запад: сцена Summon (подмостки, неоновые ступени, сабвуферы, факелы) + большое табло
 *    с шансами редкостей (CanvasTexture) + светящийся круг входа.
 *  - Север: три платформы Matchmaking (Neon City, Endless-Skull, Reactor HQ) с гигантскими
 *    наклонёнными билбордами и кабинками-кругами.
 *  - Восток: арки-порталы AFK World и Trading Plaza.
 *  - По периметру: кирпичные/деревянные здания с арочными бирюзовыми окнами и скатными крышами,
 *    тротуары, газоны с деревьями (InstancedMesh), ящики (запрыгиваем!), фонари, скамейки.
 *
 * Вся статика сливается через GeoBatch (по одному Mesh на материал). Все объекты, на которые
 * нельзя/можно залезть, возвращают ColliderBox[] для PlayerController.
 * Контракт триггеров: `zones` — круги в плоскости XZ; App проверяет вход/выход игрока.
 */

export type ZoneKind = 'summon' | 'match' | 'afk' | 'trading';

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
  /** Для kind='match': карта платформы (нет — игрок выбирает карту сам, Endless). */
  mapId?: MapId;
  /** Для kind='match': платформа Endless (сложность фиксирована). */
  endless?: boolean;
  /** Для kind='afk': куда телепортировать при выходе из режима. */
  exit?: { x: number; z: number; heading: number };
}

export interface BuiltLobby {
  root: THREE.Group;
  heightAt: (x: number, z: number) => number;
  colliders: ColliderBox[];
  /** Точка появления игрока (x, z) и курс (рад., 0 = смотрит в +Z). */
  spawn: { x: number; z: number; heading: number };
  /** Половина стороны площади — граница мира. */
  bound: number;
  /** Круги-триггеры (Summon, платформы матчей, AFK, Trading). */
  zones: LobbyZone[];
  /** Подсветить кольцо активной зоны (null — снять). */
  setActiveZone(id: string | null): void;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

const SIZE = 88;
const HALF = SIZE / 2;

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);

// ───────────────────────── текстуры ─────────────────────────

function pavingTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = '#8f89a8';
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const t = hash(x * 7 + y * 13 + 1);
        const l = 58 + t * 8;
        g.fillStyle = `hsl(262, 14%, ${l}%)`;
        g.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
        for (let i = 0; i < 18; i++) {
          g.fillStyle = `rgba(255,255,255,${0.03 + hash(i + x * 31 + y * 17) * 0.04})`;
          g.fillRect(x * 64 + 4 + hash(i * 3 + x) * 54, y * 64 + 4 + hash(i * 5 + y) * 54, 2, 2);
        }
      }
    }
    g.strokeStyle = 'rgba(40, 30, 70, 0.55)';
    g.lineWidth = 3;
    for (let i = 0; i <= 4; i++) {
      g.beginPath();
      g.moveTo(i * 64, 0);
      g.lineTo(i * 64, 256);
      g.moveTo(0, i * 64);
      g.lineTo(256, i * 64);
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(SIZE / 8, SIZE / 8);
  tex.anisotropy = 4;
  return tex;
}

function grassTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = '#4fae45';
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
  tex.repeat.set(10, 10);
  return tex;
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d');
  if (g) draw(g, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Жирный текст с чёрной обводкой (комикс-стиль). */
function outlined(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string, align: CanvasTextAlign = 'center'): void {
  g.font = `900 ${size}px system-ui, "Arial Black", Arial, sans-serif`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(4, size * 0.2);
  g.strokeStyle = '#0b0620';
  g.strokeText(text, x, y);
  g.fillStyle = fill;
  g.fillText(text, x, y);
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

const RARITY_ROWS: Array<{ id: Rarity; name: string; color: string }> = [
  { id: 'basic', name: 'BASIC', color: '#b8c0cc' },
  { id: 'rare', name: 'RARE', color: '#4aa3ff' },
  { id: 'epic', name: 'EPIC', color: '#b35cff' },
  { id: 'mythic', name: 'MYTHIC', color: '#ff5050' },
  { id: 'godly', name: 'GODLY', color: '#ffd24a' },
];

/** Табло над сценой Summon: реальные шансы из RARITY_CHANCE. */
function summonBoardTexture(): THREE.CanvasTexture {
  return canvasTex(768, 512, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#2b1a7a');
    bg.addColorStop(1, '#6a2fc4');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    // диагональный узор
    g.strokeStyle = 'rgba(255,255,255,0.06)';
    g.lineWidth = 14;
    for (let i = -h; i < w; i += 46) {
      g.beginPath();
      g.moveTo(i, h);
      g.lineTo(i + h, 0);
      g.stroke();
    }
    outlined(g, 'SUMMON!', w / 2, 62, 78, '#ffe35a');
    outlined(g, 'DROP CHANCES', w / 2, 120, 34, '#9ff3ff');
    const rowH = 62;
    for (let i = 0; i < RARITY_ROWS.length; i++) {
      const r = RARITY_ROWS[i];
      const y = 158 + i * (rowH + 8);
      roundRect(g, 54, y, w - 108, rowH, 18);
      g.fillStyle = 'rgba(8,4,32,0.72)';
      g.fill();
      g.lineWidth = 5;
      g.strokeStyle = r.color;
      g.stroke();
      g.fillStyle = r.color;
      g.beginPath();
      g.arc(96, y + rowH / 2, 15, 0, Math.PI * 2);
      g.fill();
      outlined(g, r.name, 128, y + rowH / 2 + 2, 40, r.color, 'left');
      outlined(g, `${RARITY_CHANCE[r.id]}%`, w - 80, y + rowH / 2 + 2, 44, '#ffffff', 'right');
    }
  });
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
    // область превью слева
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

    // зона застройки
    g.fillStyle = 'rgba(70,200,120,0.18)';
    g.fillRect(tx(def.bounds.x), ty(def.bounds.z), def.bounds.w * sc, def.bounds.d * sc);
    g.strokeStyle = 'rgba(120,255,170,0.5)';
    g.lineWidth = 3;
    g.strokeRect(tx(def.bounds.x), ty(def.bounds.z), def.bounds.w * sc, def.bounds.d * sc);
    // запретные зоны
    g.fillStyle = 'rgba(255,120,90,0.45)';
    for (const b of def.blocked) g.fillRect(tx(b.x), ty(b.z), b.w * sc, b.d * sc);
    // дорога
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
    // старт / база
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

    // правая колонка
    const cx = px + pw + (w - px - pw) / 2;
    outlined(g, def.name.toUpperCase(), cx, 150, def.name.length > 18 ? 46 : 54, '#ffffff');
    outlined(g, tagline, cx, 232, 34, accent);
    outlined(g, 'EASY · NORMAL', cx, 330, 34, '#ffe35a');
    outlined(g, 'NIGHTMARE · ENDLESS', cx, 380, 34, '#ffe35a');
    roundRect(g, cx - 130, 420, 260, 60, 30);
    g.fillStyle = accent;
    g.fill();
    outlined(g, 'STEP IN!', cx, 452, 38, '#0b0620');
  });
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
    outlined(g, '☠', w / 2, 150, 190, '#f4efe6');
    outlined(g, 'ENDLESS', w / 2, 315, 112, '#ff2f4d');
    outlined(g, 'HOW FAR CAN YOU GO?', w / 2, 400, 40, '#ffd0d6');
    outlined(g, 'WAVES NEVER END', w / 2, 448, 32, '#ff9aa8');
  });
}

function signTexture(label: string, color: string): THREE.CanvasTexture {
  return canvasTex(512, 128, (g, w, h) => {
    roundRect(g, 4, 4, w - 8, h - 8, 28);
    g.fillStyle = '#10082e';
    g.fill();
    g.lineWidth = 8;
    g.strokeStyle = color;
    g.stroke();
    outlined(g, label, w / 2, h / 2 + 4, 58, color);
  });
}

// ───────────────────────── сборка ─────────────────────────

interface Ring {
  mesh: THREE.Mesh;
  id: string;
  s: number;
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
  const portalMats: THREE.MeshStandardNodeMaterial[] = [];
  const portalSpinners: THREE.Mesh[] = [];
  let activeId: string | null = null;

  const addCollider = (cx: number, cz: number, w: number, d: number, y0: number, y1: number): void => {
    colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minY: y0, maxY: y1, minZ: cz - d / 2, maxZ: cz + d / 2 });
  };

  // ───── земля ─────
  const paving = pavingTexture();
  textures.push(paving);
  const floorMat = new THREE.MeshStandardNodeMaterial({ map: paving, roughness: 0.85, metalness: 0 });
  ownMats.push(floorMat);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  const grass = grassTexture();
  textures.push(grass);
  const grassMat = new THREE.MeshStandardNodeMaterial({ map: grass, roughness: 1, metalness: 0 });
  ownMats.push(grassMat);
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), grassMat);
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.06;
  lawn.receiveShadow = true;
  root.add(lawn);

  // ───── материалы (кэшируемые, общие) ─────
  const stat = new GeoBatch();
  const curb = stdMat(0xd9d4e6, 0.05, 0.8);
  const wood = stdMat(0xb7793a, 0, 0.8);
  const woodDark = stdMat(0x7a4d22, 0, 0.85);
  const stone = stdMat(0xbdb6d4, 0.05, 0.75);
  const gold = stdMat(0xffc933, 0.9, 0.25);
  const pole = stdMat(0x2b2b3a, 0.5, 0.5);
  const sidewalk = stdMat(0xc9c2dc, 0.05, 0.85);
  const lawnTop = stdMat(0x57b84a, 0, 1);
  const stageMat = stdMat(0x2d2350, 0.2, 0.55);
  const speakerMat = stdMat(0x17172a, 0.4, 0.6);
  const boneMat = stdMat(0xf2efe6, 0, 0.6);
  const darkMat = stdMat(0x0d0d14, 0, 0.9);
  const windowGlow = glowMat(0x3df2e0, 1.7);

  /** Блок с коллайдером: центр (x, z), размеры w×d, от y0 до y1. */
  const solid = (x: number, z: number, w: number, d: number, y0: number, y1: number, mat: THREE.Material, collide = true): void => {
    stat.add(box(w, y1 - y0, d), mat, x, (y0 + y1) / 2, z);
    if (collide) addCollider(x, z, w, d, y0, y1);
  };

  /** Плоское светящееся кольцо-триггер на полу; регистрирует зону. */
  const addZone = (zone: LobbyZone, color: number, ringR: number): void => {
    zones.push(zone);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.13, 8, 48), glowMat(color, 2.8));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(zone.x, zone.y + 0.05, zone.z);
    root.add(ring);
    rings.push({ mesh: ring, id: zone.id, s: 1 });
  };

  // бордюр по периметру
  const t = 0.8;
  stat.add(box(SIZE + t * 2, 0.35, t), curb, 0, 0.175, -HALF - t / 2);
  stat.add(box(SIZE + t * 2, 0.35, t), curb, 0, 0.175, HALF + t / 2);
  stat.add(box(t, 0.35, SIZE), curb, -HALF - t / 2, 0.175, 0);
  stat.add(box(t, 0.35, SIZE), curb, HALF + t / 2, 0.175, 0);

  // приподнятые боковые тротуары (ступень 0.18 берётся шагом)
  const sw = 3.4;
  solid(0, -HALF + sw / 2, SIZE, sw, 0, 0.18, sidewalk);
  solid(-HALF + sw / 2, 0, sw, SIZE - sw * 2, 0, 0.18, sidewalk);
  solid(HALF - sw / 2, 0, sw, SIZE - sw * 2, 0, 0.18, sidewalk);
  solid(0, HALF - sw / 2, SIZE, sw, 0, 0.18, sidewalk);

  // газоны по углам
  const lawnSpots: Array<[number, number]> = [
    [-36, -36],
    [36, -36],
    [-36, 36],
    [36, 36],
  ];
  for (const [lx, lz] of lawnSpots) solid(lx, lz, 9, 9, 0, 0.12, lawnTop);

  // ───── ящики (запрыгиваем!) ─────
  // [x, z, верх]: верх 2.4 — ящик ставится сверху на нижний
  const crates: Array<[number, number, number]> = [
    [-10, -6, 1.2],
    [-8.6, -6, 1.2],
    [-9.3, -6, 2.4],
    [12, 8, 1.2],
    [13.4, 8.4, 1.2],
    [-14, 10, 1.2],
    [6, -14, 1.2],
    [7.4, -14, 1.2],
    [8.8, -14, 1.2],
    [8.1, -14, 2.4],
    [22, -24, 1.2],
    [23.4, -24, 1.2],
    [22.7, -24, 2.4],
    [-20, -26, 1.2],
    [-18.6, -26.4, 1.2],
    [-22, 14, 1.2],
  ];
  for (const [x, z, top] of crates) {
    const size = 1.2;
    const y0 = top - size;
    stat.add(box(size, size, size), wood, x, y0 + size / 2, z);
    stat.add(box(size + 0.06, 0.12, size + 0.06), woodDark, x, y0 + 0.06, z);
    stat.add(box(size + 0.06, 0.12, size + 0.06), woodDark, x, top - 0.06, z);
    stat.add(box(0.12, size, size + 0.06), woodDark, x - size / 2, y0 + size / 2, z);
    stat.add(box(0.12, size, size + 0.06), woodDark, x + size / 2, y0 + size / 2, z);
    addCollider(x, z, size, size, y0, top);
  }

  // ───── центральный монумент ─────
  const steps: Array<[number, number]> = [
    [7, 0.4],
    [5, 0.8],
    [3.2, 1.2],
  ];
  for (const [w, top] of steps) {
    stat.add(box(w, top, w), stone, 0, top / 2, 0);
    stat.add(box(w + 0.1, 0.1, w + 0.1), curb, 0, top - 0.05, 0);
    addCollider(0, 0, w, w, 0, top);
  }
  stat.add(cyl(0.7, 0.9, 0.6, 20), gold, 0, 1.5, 0);
  const monRing = new THREE.Mesh(new THREE.TorusGeometry(4.6, 0.12, 8, 48), glowMat(0xffd24a, 2.4));
  monRing.rotation.x = Math.PI / 2;
  monRing.position.y = 0.46;
  root.add(monRing);

  const cup = new THREE.Group();
  const cb = new GeoBatch();
  cb.add(cyl(0.12, 0.2, 0.5, 14), gold, 0, 0.25, 0);
  cb.add(cyl(0.55, 0.2, 0.7, 18), gold, 0, 0.85, 0);
  cb.add(new THREE.TorusGeometry(0.34, 0.07, 8, 16), gold, 0.62, 0.9, 0, 0, Math.PI / 2, 0);
  cb.add(new THREE.TorusGeometry(0.34, 0.07, 8, 16), gold, -0.62, 0.9, 0, 0, Math.PI / 2, 0);
  cb.add(new THREE.SphereGeometry(0.16, 12, 8), glowMat(0xfff0a0, 2.2), 0, 1.4, 0);
  cb.build(cup, true, false);
  cup.position.y = 1.8;
  root.add(cup);

  // ───── сцена Summon (запад) ─────
  const stageColor = 0xff3df0;
  // тело сцены x∈[-39,-30], z∈[-6,6], верх 1.2
  solid(-34.5, 0, 9, 12, 0, 1.2, stageMat);
  // неоновые кромки сцены и ступеней
  const stageGlow = glowMat(stageColor, 2.4);
  stat.add(box(0.14, 0.1, 12), stageGlow, -30, 1.22, 0);
  stat.add(box(9, 0.1, 0.14), stageGlow, -34.5, 1.22, -6);
  stat.add(box(9, 0.1, 0.14), stageGlow, -34.5, 1.22, 6);
  // неоновые ступени (0.4 / 0.8 / 1.2 — запрыгивать не нужно)
  solid(-29.4, 0, 1.2, 8, 0, 0.8, stageMat);
  solid(-28.2, 0, 1.2, 8, 0, 0.4, stageMat);
  stat.add(box(0.12, 0.08, 8), glowMat(0x00f0ff, 2.4), -28.84, 0.84, 0);
  stat.add(box(0.12, 0.08, 8), glowMat(0x00f0ff, 2.4), -27.64, 0.44, 0);
  stat.add(box(0.12, 0.08, 8), glowMat(0x00f0ff, 2.4), -27.0, 0.04, 0);

  // сабвуферы по бокам сцены
  const woofGeo = cyl(0.5, 0.5, 0.1, 20);
  const woofMat = glowMat(stageColor, 1.8);
  for (const sz of [-4.8, 4.8]) {
    solid(-37.8, sz, 1.6, 1.9, 1.2, 3.7, speakerMat);
    const big = new THREE.Mesh(woofGeo, woofMat);
    big.rotation.z = Math.PI / 2;
    big.position.set(-36.95, 1.95, sz);
    root.add(big);
    woofers.push(big);
    const small = new THREE.Mesh(woofGeo, woofMat);
    small.scale.set(0.55, 1, 0.55);
    small.rotation.z = Math.PI / 2;
    small.position.set(-36.95, 3.05, sz);
    root.add(small);
    woofers.push(small);
  }
  // факелы у ступеней
  const flameGeo = new THREE.ConeGeometry(0.32, 0.95, 8);
  const flameMat = glowMat(0xff8a1f, 3);
  for (const fz of [-6.6, 6.6]) {
    stat.add(cyl(0.08, 0.1, 2.2, 8), pole, -30.4, 1.2 + 1.1, fz);
    stat.add(cyl(0.22, 0.12, 0.3, 10), pole, -30.4, 1.2 + 2.3, fz);
    addCollider(-30.4, fz, 0.3, 0.3, 0, 3.4);
    const fl = new THREE.Mesh(flameGeo, flameMat);
    fl.position.set(-30.4, 1.2 + 2.9, fz);
    root.add(fl);
    flames.push(fl);
  }
  // круг входа Summon
  addZone({ id: 'summon', kind: 'summon', title: 'Summon!', x: -34.5, y: 1.2, z: 0, r: 2.6 }, stageColor, 2.4);

  // ───── общий конструктор табло/билбордов ─────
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
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    grp.add(plane);
    const gb = new GeoBatch();
    gb.add(box(w + 0.8, h + 0.8, 0.3), stdMat(0x1a1030, 0.3, 0.6), 0, 0, -0.19);
    const g2 = glowMat(neon, 2.6);
    gb.add(box(w + 0.6, 0.2, 0.2), g2, 0, h / 2 + 0.2, 0.04);
    gb.add(box(w + 0.6, 0.2, 0.2), g2, 0, -h / 2 - 0.2, 0.04);
    gb.add(box(0.2, h + 0.6, 0.2), g2, -w / 2 - 0.2, 0, 0.04);
    gb.add(box(0.2, h + 0.6, 0.2), g2, w / 2 + 0.2, 0, 0.04);
    gb.build(grp, true, false);
    root.add(grp);
  };

  // табло Summon на задней стенке сцены (смотрит на +X, к площади)
  makeBoard(summonBoardTexture(), 12, 6, -39.7, 6.4, 0, Math.PI / 2, 0, stageColor);
  for (const pz of [-5.6, 5.6]) solid(-39.9, pz, 0.4, 0.4, 0, 3.6, pole);

  // ───── платформы Matchmaking (север) ─────
  interface MatchSpot {
    id: string;
    x: number;
    color: number;
    css: string;
    mapId?: MapId;
    title: string;
  }
  const spots: MatchSpot[] = [
    { id: 'match_neon', x: -18, color: 0x25e6ff, css: '#25e6ff', mapId: 'neon_city', title: 'Neon City' },
    { id: 'match_endless', x: 0, color: 0xff2640, css: '#ff2f4d', title: 'Endless' },
    { id: 'match_reactor', x: 18, color: 0xff9a2a, css: '#ff9a2a', mapId: 'reactor_hq', title: 'Cameraman HQ' },
  ];
  const PZ = 26;
  for (const s of spots) {
    const plat = s.mapId ? stdMat(0x22204a, 0.3, 0.5) : stdMat(0x2a0a14, 0.3, 0.5);
    const glow = glowMat(s.color, 2.6);
    // платформа-кабинка 7×7, верх 0.3
    solid(s.x, PZ, 7, 7, 0, 0.3, plat);
    stat.add(box(7, 0.08, 0.14), glow, s.x, 0.32, PZ - 3.46);
    stat.add(box(0.14, 0.08, 7), glow, s.x - 3.46, 0.32, PZ);
    stat.add(box(0.14, 0.08, 7), glow, s.x + 3.46, 0.32, PZ);
    // низкие стенки кабинки: левая, правая и задняя (вход спереди)
    solid(s.x - 3.35, PZ, 0.2, 7, 0.3, 1.3, plat);
    solid(s.x + 3.35, PZ, 0.2, 7, 0.3, 1.3, plat);
    solid(s.x, PZ + 3.35, 7, 0.2, 0.3, 1.3, plat);
    stat.add(box(0.26, 0.1, 7.1), glow, s.x - 3.35, 1.33, PZ);
    stat.add(box(0.26, 0.1, 7.1), glow, s.x + 3.35, 1.33, PZ);
    stat.add(box(7.1, 0.1, 0.26), glow, s.x, 1.33, PZ + 3.35);
    // угловые столбики со светящимся навершием
    for (const [dx, dz] of [
      [-3.35, -3.35],
      [3.35, -3.35],
    ] as Array<[number, number]>) {
      stat.add(cyl(0.16, 0.2, 2.6, 8), pole, s.x + dx, 1.3, PZ + dz);
      stat.add(new THREE.SphereGeometry(0.26, 10, 8), glow, s.x + dx, 2.7, PZ + dz);
      addCollider(s.x + dx, PZ + dz, 0.4, 0.4, 0, 2.6);
    }
    addZone(
      { id: s.id, kind: 'match', title: s.title, x: s.x, y: 0.3, z: PZ, r: 2.7, mapId: s.mapId, endless: s.mapId ? undefined : true },
      s.color,
      2.3,
    );

    // гигантский наклонённый билборд позади кабинки
    const tex = s.mapId
      ? mapBoardTexture(s.mapId, s.css, s.mapId === 'neon_city' ? 'NIGHT STREET DEFENSE' : 'REACTOR CORE SIEGE')
      : endlessBoardTexture();
    makeBoard(tex, 13, 6.5, s.x, 6.3, 34, Math.PI, 0.2, s.color);
    for (const px of [-5.5, 5.5]) {
      stat.add(cyl(0.2, 0.26, 3.2, 8), pole, s.x + px, 1.6, 34.4);
      addCollider(s.x + px, 34.4, 0.5, 0.5, 0, 3.2);
    }
  }

  // череп над билбордом Endless (смотрит на -Z)
  {
    const sk = new GeoBatch();
    const glowEye = glowMat(0xff2640, 3);
    sk.add(new THREE.SphereGeometry(1.15, 16, 12), boneMat, 0, 0, 0, 0, 0, 0, 1, 0.95, 1);
    sk.add(box(1.3, 0.6, 1.1), boneMat, 0, -1.0, -0.15);
    sk.add(new THREE.SphereGeometry(0.34, 10, 8), darkMat, -0.45, 0.05, -0.9);
    sk.add(new THREE.SphereGeometry(0.34, 10, 8), darkMat, 0.45, 0.05, -0.9);
    sk.add(new THREE.SphereGeometry(0.14, 8, 6), glowEye, -0.45, 0.05, -1.12);
    sk.add(new THREE.SphereGeometry(0.14, 8, 6), glowEye, 0.45, 0.05, -1.12);
    sk.add(new THREE.ConeGeometry(0.16, 0.4, 3), darkMat, 0, -0.4, -1.05, -Math.PI / 2, 0, 0);
    for (let i = -2; i <= 2; i++) sk.add(box(0.14, 0.34, 0.1), darkMat, i * 0.24, -1.1, -0.72);
    const skull = new THREE.Group();
    sk.build(skull, true, false);
    skull.position.set(0, 10.9, 34);
    root.add(skull);
  }

  // ───── арки-порталы: AFK World и Trading Plaza (восток) ─────
  const makeArch = (id: string, kind: ZoneKind, title: string, label: string, cz: number, color: number, css: string, exitZone: boolean): void => {
    const CX = 33;
    const g = glowMat(color, 2.6);
    const pillar = stdMat(0x23233a, 0.5, 0.45);
    for (const dz of [-2.9, 2.9]) {
      stat.add(box(0.9, 5.4, 0.9), pillar, CX, 2.7, cz + dz);
      stat.add(box(1.05, 0.25, 1.05), g, CX, 0.13, cz + dz);
      stat.add(box(1.05, 0.25, 1.05), g, CX, 5.5, cz + dz);
      addCollider(CX, cz + dz, 0.9, 0.9, 0, 5.4);
    }
    stat.add(box(1.0, 0.8, 7.3), pillar, CX, 5.8, cz);
    stat.add(box(0.12, 0.12, 6.4), g, CX - 0.52, 5.35, cz);

    const pmat = new THREE.MeshStandardNodeMaterial({
      color,
      emissive: color,
      emissiveIntensity: 1.8,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      roughness: 0.3,
      metalness: 0,
    });
    ownMats.push(pmat);
    portalMats.push(pmat);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(4.9, 5.0), pmat);
    plane.rotation.y = Math.PI / 2;
    plane.position.set(CX, 2.7, cz);
    root.add(plane);
    for (const [rad, dir] of [
      [1.9, 1],
      [1.2, -1],
    ] as Array<[number, number]>) {
      const sp = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.08, 8, 40), glowMat(0xffffff, 2.2));
      sp.rotation.y = Math.PI / 2;
      sp.position.set(CX, 2.7, cz);
      sp.userData.dir = dir;
      root.add(sp);
      portalSpinners.push(sp);
    }

    // вывеска, читаемая со стороны площади (-X)
    const tex = signTexture(label, css);
    textures.push(tex);
    const smat = new THREE.MeshBasicNodeMaterial({ map: tex, toneMapped: false });
    ownMats.push(smat);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.6), smat);
    sign.rotation.y = -Math.PI / 2;
    sign.position.set(CX - 0.55, 5.8, cz);
    root.add(sign);

    addZone(
      {
        id,
        kind,
        title,
        x: CX,
        y: 0,
        z: cz,
        r: 2.4,
        exit: exitZone ? { x: CX - 6.5, z: cz, heading: -Math.PI / 2 } : undefined,
      },
      color,
      2.0,
    );
  };
  makeArch('afk', 'afk', 'AFK World', 'AFK WORLD', 10, 0x2dffb0, '#2dffb0', true);
  makeArch('trading', 'trading', 'Trading Plaza', 'TRADING PLAZA', -14, 0xffd02a, '#ffd02a', false);

  // ───── фонари ─────
  const lampSpots: Array<[number, number]> = [
    [-20, -20],
    [20, -20],
    [-20, 18],
    [20, 18],
    [0, -30],
    [-9, 30],
    [9, 30],
    [-26, -24],
    [26, -26],
  ];
  const lampGlow = glowMat(0xfff2c0, 2.6);
  for (const [x, z] of lampSpots) {
    stat.add(cyl(0.09, 0.12, 4.2, 8), pole, x, 2.1, z);
    stat.add(box(0.7, 0.1, 0.1), pole, x + 0.3, 4.2, z);
    stat.add(new THREE.SphereGeometry(0.2, 10, 8), lampGlow, x + 0.62, 4.1, z);
    addCollider(x, z, 0.3, 0.3, 0, 4.2);
  }

  // ───── скамейки ─────
  const benchSpots: Array<[number, number, number]> = [
    [-6, 12, 0],
    [6, 12, 0],
    [-6, -12, Math.PI],
    [-22, 0, Math.PI / 2],
    [22, 0, -Math.PI / 2],
    [-14, -24, Math.PI],
  ];
  for (const [x, z, ry] of benchSpots) {
    const bg = new GeoBatch();
    bg.add(box(2.0, 0.12, 0.6), wood, 0, 0.5, 0);
    bg.add(box(2.0, 0.5, 0.1), wood, 0, 0.9, -0.28);
    bg.add(box(0.1, 0.5, 0.5), pole, -0.9, 0.25, 0);
    bg.add(box(0.1, 0.5, 0.5), pole, 0.9, 0.25, 0);
    const holder = new THREE.Group();
    bg.build(holder, true, false);
    holder.position.set(x, 0, z);
    holder.rotation.y = ry;
    root.add(holder);
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const w = Math.abs(c) * 2.0 + Math.abs(s) * 0.6;
    const d = Math.abs(s) * 2.0 + Math.abs(c) * 0.6;
    addCollider(x, z, w, d, 0, 0.56);
  }

  // ───── здания по периметру ─────
  type Face = '+x' | '-x' | '+z' | '-z';
  const palettes: Array<[number, number]> = [
    [0xb5533c, 0x6b2a2a],
    [0xe8d3a2, 0x7a4a2a],
    [0x8a5a33, 0x3b2a1c],
    [0x6f86b0, 0x35466b],
    [0xd98e5b, 0x7a3d2d],
  ];
  const buildingFloors = (i: number): number => 2 + Math.floor(hash(i * 3.7 + 11) * 3);
  let bi = 0;
  /** Здание: центр (cx, cz), размеры w (вдоль стены) × d (вглубь), face — сторона к площади. */
  const building = (cx: number, cz: number, w: number, d: number, face: Face): void => {
    const idx = bi++;
    const [bodyC, roofC] = palettes[idx % palettes.length];
    const floors = buildingFloors(idx);
    const fh = 3.2;
    const h = floors * fh;
    const alongX = face === '+z' || face === '-z';
    const bw = alongX ? w : d;
    const bd = alongX ? d : w;
    const bodyMat = stdMat(bodyC, 0, 0.85);
    const roofMat = stdMat(roofC, 0, 0.8);
    stat.add(box(bw, h, bd), bodyMat, cx, h / 2, cz);
    addCollider(cx, cz, bw, bd, 0, h);
    // карниз
    stat.add(box(bw + 0.5, 0.3, bd + 0.5), stdMat(0xf2e7cf, 0, 0.8), cx, h + 0.15, cz);
    // скатная крыша (пирамида, повёрнута на 45° под размер здания)
    const roofH = 2.2 + hash(idx + 5) * 1.2;
    const cone = new THREE.ConeGeometry(0.7071, roofH, 4);
    cone.rotateY(Math.PI / 4);
    stat.add(cone, roofMat, cx, h + 0.3 + roofH / 2, cz, 0, 0, 0, bw, 1, bd);
    // арочные бирюзовые окна на стене к площади
    const nx = face === '+x' ? 1 : face === '-x' ? -1 : 0;
    const nz = face === '+z' ? 1 : face === '-z' ? -1 : 0;
    const wallOff = (alongX ? bd : bw) / 2 + 0.03;
    const cols = Math.max(2, Math.floor((alongX ? bw : bd) / 3.4));
    const span = (alongX ? bw : bd) / cols;
    for (let f = 0; f < floors; f++) {
      const wy = f * fh + 1.9;
      for (let c = 0; c < cols; c++) {
        const u = -((alongX ? bw : bd) / 2) + span * (c + 0.5);
        const wx = cx + nx * wallOff + (alongX ? u : 0);
        const wz = cz + nz * wallOff + (alongX ? 0 : u);
        if (alongX) {
          stat.add(box(1.0, 1.3, 0.08), windowGlow, wx, wy, wz);
          const arch = cyl(0.5, 0.5, 0.08, 10);
          stat.add(arch, windowGlow, wx, wy + 0.65, wz, Math.PI / 2, 0, 0);
          stat.add(box(1.25, 0.14, 0.14), roofMat, wx, wy - 0.72, wz);
        } else {
          stat.add(box(0.08, 1.3, 1.0), windowGlow, wx, wy, wz);
          const arch = cyl(0.5, 0.5, 0.08, 10);
          stat.add(arch, windowGlow, wx, wy + 0.65, wz, 0, 0, Math.PI / 2);
          stat.add(box(0.14, 0.14, 1.25), roofMat, wx, wy - 0.72, wz);
        }
      }
    }
    // дверь на первом этаже по центру
    const doorMat = stdMat(0x4a2a14, 0, 0.8);
    if (alongX) stat.add(box(1.4, 2.2, 0.1), doorMat, cx, 1.1, cz + nz * wallOff);
    else stat.add(box(0.1, 2.2, 1.4), doorMat, cx + nx * wallOff, 1.1, cz);
  };
  const BOFF = HALF + 6.5;
  const rowC = [-34, -18, -2, 14, 30];
  for (const x of rowC) {
    building(x, BOFF, 14, 10, '-z'); // север
    building(x, -BOFF, 14, 10, '+z'); // юг
  }
  for (const z of rowC) {
    building(-BOFF, z, 14, 10, '+x'); // запад
    building(BOFF, z, 14, 10, '-x'); // восток
  }

  stat.build(root, true, true);

  // ───── деревья (InstancedMesh): по газонам и вдоль краёв ─────
  const treeSpots: Array<[number, number, number]> = [];
  lawnSpots.forEach(([lx, lz], i) => {
    const offs: Array<[number, number]> = [
      [-2.6, -2.4],
      [2.5, 0.2],
      [-0.6, 2.6],
    ];
    offs.forEach(([ox, oz], k) => treeSpots.push([lx + ox, lz + oz, 0.9 + hash(i * 5 + k + 3) * 0.55]));
  });
  const edgeTrees: Array<[number, number]> = [
    [-41, -20],
    [-41, 22],
    [41, -28],
    [41, 26],
    [41, 0],
    [-24, -41],
    [-8, -41],
    [8, -41],
    [24, -41],
    [-41, -30],
  ];
  edgeTrees.forEach(([x, z], k) => treeSpots.push([x, z, 0.85 + hash(k + 70) * 0.55]));

  const trunkGeo = cyl(0.22, 0.3, 1.6, 8);
  const leafGeo = new THREE.ConeGeometry(1.5, 3.2, 9);
  const trunkMesh = new THREE.InstancedMesh(trunkGeo, stdMat(0x6b4423, 0, 0.9), treeSpots.length);
  const leafLow = new THREE.InstancedMesh(leafGeo, stdMat(0x2f9a45, 0, 0.8), treeSpots.length);
  const leafHigh = new THREE.InstancedMesh(leafGeo, stdMat(0x3fb857, 0, 0.8), treeSpots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  for (let i = 0; i < treeSpots.length; i++) {
    const [x, z, s] = treeSpots[i];
    q.identity();
    sc.set(s, s, s);
    m.compose(p.set(x, 0.8 * s, z), q, sc);
    trunkMesh.setMatrixAt(i, m);
    m.compose(p.set(x, 2.6 * s, z), q, sc);
    leafLow.setMatrixAt(i, m);
    sc.set(s * 0.72, s * 0.8, s * 0.72);
    m.compose(p.set(x, 4.1 * s, z), q, sc);
    leafHigh.setMatrixAt(i, m);
    addCollider(x, z, 0.5 * s, 0.5 * s, 0, 3 * s);
  }
  for (const im of [trunkMesh, leafLow, leafHigh]) {
    im.castShadow = true;
    im.receiveShadow = false;
    im.instanceMatrix.needsUpdate = true;
    root.add(im);
  }

  const heightAt = (): number => 0;

  return {
    root,
    heightAt,
    colliders,
    spawn: { x: 0, z: -12, heading: 0 },
    bound: HALF - 0.6,
    zones,
    setActiveZone(id: string | null): void {
      activeId = id;
    },
    update(dt: number, elapsed: number): void {
      cup.rotation.y += dt * 0.9;
      cup.position.y = 1.8 + Math.sin(elapsed * 1.6) * 0.06;
      monRing.rotation.z += dt * 0.25;

      const k = Math.min(1, dt * 8);
      for (let i = 0; i < rings.length; i++) {
        const r = rings[i];
        const target = r.id === activeId ? 1.16 : 1;
        r.s += (target - r.s) * k;
        const pulse = 1 + Math.sin(elapsed * 2.4 + i) * 0.035;
        r.mesh.scale.setScalar(r.s * pulse);
        r.mesh.rotation.z += dt * 0.5;
      }
      for (let i = 0; i < flames.length; i++) {
        const f = flames[i];
        const fl = 1 + Math.sin(elapsed * 9 + i * 2.1) * 0.22 + Math.sin(elapsed * 17 + i) * 0.08;
        f.scale.set(1 - (fl - 1) * 0.4, fl, 1 - (fl - 1) * 0.4);
      }
      const beat = Math.max(0, Math.sin(elapsed * 7.5));
      for (let i = 0; i < woofers.length; i++) {
        const base = i % 2 === 0 ? 1 : 0.55;
        const sbeat = base * (1 + beat * 0.1);
        woofers[i].scale.set(sbeat, 1, sbeat);
      }
      for (let i = 0; i < portalMats.length; i++) {
        portalMats[i].emissiveIntensity = 1.6 + Math.sin(elapsed * 3 + i * 1.7) * 0.6;
      }
      for (let i = 0; i < portalSpinners.length; i++) {
        const sp = portalSpinners[i];
        sp.rotation.z += dt * 1.4 * (sp.userData.dir as number);
      }
    },
    dispose(): void {
      disposeGeometries(root);
      for (const t2 of textures) t2.dispose();
      for (const mt of ownMats) mt.dispose();
      trunkMesh.dispose();
      leafLow.dispose();
      leafHigh.dispose();
      root.removeFromParent();
    },
  };
}
