import * as THREE from 'three/webgpu';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';
import type { ColliderBox } from './PlayerController';
import type { MapId } from '../core/types';

/**
 * LobbyMapBuilder — живая 3D-площадь лобби (Этап 2, перестройка 1:1 по скриншотам).
 *
 * Игровая область 108 × 100 (X ∈ [-54, 54], Z ∈ [-50, 50]):
 *  - две параллельные асфальтовые улицы шириной 10 вдоль оси X: южная (Z = -21) и северная (Z = +21);
 *  - восток (X = +50): поперечная эстакада с двумя тёмными туннелями (по одному на улицу),
 *    бетонные отбойники перед въездом, между туннелями — кирпичное здание с деревянной верандой;
 *  - запад (X = -50): широкие бетонные пандусы, в которые упираются обе улицы;
 *  - между улицами и площадью (Z = ±15.5) — бордюры с рядами жёлтых столбиков (InstancedMesh + коллайдеры);
 *  - центральная площадь X ∈ [-28, 38], Z ∈ [-15.5, 15.5]: серая брусчатка, терраса со ступенями (шаг 0.25),
 *    монумент (X = 4, Z = 0) с золотой статуей Камерамена на золотом унитазе, четыре угловые клумбы с
 *    ёлками (InstancedMesh), стеллажами и ящиками;
 *  - по периметру — 3–4-этажные кирпичные здания с голубыми арочными окнами, белыми карнизами,
 *    тёмно-красными черепичными крышами и слуховыми окнами.
 *
 * Вся статика сливается через GeoBatch (по одному Mesh на материал). Все объекты дают ColliderBox.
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

const STREET_Z = 21;
const STREET_W = 10;
const STREET_IN = STREET_Z - STREET_W / 2; // 16
const STREET_OUT = STREET_Z + STREET_W / 2; // 26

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
const TUN_HW = 4.6;
const TUN_H = 5.2;

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 16) => new THREE.CylinderGeometry(rt, rb, h, seg);

// ───────────────────────── текстуры ─────────────────────────

function pavingTexture(hue: number, sat: number, light: number, repX: number, repY: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = `hsl(${hue}, ${sat}%, ${light - 10}%)`;
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const t = hash(x * 7 + y * 13 + 1);
        const l = light - 2 + t * 8;
        g.fillStyle = `hsl(${hue}, ${sat}%, ${l}%)`;
        g.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
        for (let i = 0; i < 18; i++) {
          g.fillStyle = `rgba(255,255,255,${0.03 + hash(i + x * 31 + y * 17) * 0.04})`;
          g.fillRect(x * 64 + 4 + hash(i * 3 + x) * 54, y * 64 + 4 + hash(i * 5 + y) * 54, 2, 2);
        }
      }
    }
    g.strokeStyle = 'rgba(25, 30, 55, 0.5)';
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
  tex.repeat.set(repX, repY);
  tex.anisotropy = 4;
  return tex;
}

/** Асфальт улицы: шум + двойная светлая полоса по центру (вдоль U). */
function asphaltTexture(repX: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = 'hsl(232, 17%, 33%)';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 420; i++) {
      const l = 24 + hash(i + 5) * 22;
      g.fillStyle = `hsla(232, 14%, ${l}%, 0.35)`;
      g.fillRect(hash(i + 1) * 256, hash(i + 77) * 256, 2 + hash(i + 9) * 3, 2);
    }
    g.fillStyle = 'rgba(196, 202, 235, 0.9)';
    g.fillRect(0, 117, 256, 6);
    g.fillRect(0, 133, 256, 6);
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

export function buildLobby(): BuiltLobby {
  const root = new THREE.Group();
  const colliders: ColliderBox[] = [];
  const textures: THREE.Texture[] = [];
  const ownMats: THREE.Material[] = [];
  const zones: LobbyZone[] = [];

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
  const curb = stdMat(0xd9d4e6, 0.05, 0.8);
  const wood = stdMat(0xb7793a, 0, 0.8);
  const stone = stdMat(0xbdb6d4, 0.05, 0.75);
  const gold = stdMat(0xffd21e, 0.75, 0.3);
  const pole = stdMat(0x2b2b3a, 0.5, 0.5);
  const concrete = stdMat(0xa4a9bd, 0.05, 0.9);
  const wallConcrete = stdMat(0x8e93a8, 0.05, 0.92);
  const darkMat = stdMat(0x0a0a12, 0, 0.95);
  const darkTile = stdMat(0x2f3350, 0, 0.8);
  const whiteTile = stdMat(0xe9e7f2, 0, 0.7);
  const windowGlass = glowMat(0x39dcf0, 0.8);

  const walkMat = texMat(pavingTexture(224, 22, 56, 1, 1)); // тротуары, k = 1/8
  const terraceMat = texMat(pavingTexture(228, 8, 70, 1, 1)); // терраса, k = 1/8
  const bedGrassMat = texMat(grassTexture('#3fd23a', 1), 1); // клумбы, k = 1/4

  // ───── земля ─────
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(AREA_X, AREA_Z),
    texMat(pavingTexture(222, 20, 54, AREA_X / 8, AREA_Z / 8)),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // центральная серая площадь
  const plazaW = PLAZA_X1 - PLAZA_X0;
  const plazaD = PLAZA_Z * 2;
  const plaza = new THREE.Mesh(
    new THREE.PlaneGeometry(plazaW, plazaD),
    texMat(pavingTexture(224, 6, 64, plazaW / 8, plazaD / 8)),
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
  tblock(-50, 50, STREET_OUT, 39, 0, 0.18, walkMat, 1 / 8);
  tblock(-50, 50, -39, -STREET_OUT, 0, 0.18, walkMat, 1 / 8);

  // внутренние бордюры между площадью и улицами (Z = ±15.5)
  block(RAMP_X0, WALL_X0, PLAZA_Z, STREET_IN, 0, 0.18, curb);
  block(RAMP_X0, WALL_X0, -STREET_IN, -PLAZA_Z, 0, 0.18, curb);

  // ───── жёлтые столбики вдоль бордюров (InstancedMesh + коллайдеры) ─────
  const bollardXs: number[] = [];
  for (let x = -40; x <= 35; x += 3) bollardXs.push(x);
  const bollardZ = (PLAZA_Z + STREET_IN) / 2;
  const bollardMesh = new THREE.InstancedMesh(
    new THREE.CapsuleGeometry(0.17, 0.62, 4, 10),
    stdMat(0xd9bb2a, 0.1, 0.55),
    bollardXs.length * 2,
  );

  // ───── ящики и стеллажи ─────
  const crateTex = crateTexture();
  const crateMat = texMat(crateTex);
  const CRATE = 1.2;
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
    crateAt(x - 0.65, y0, z);
    crateAt(x + 0.65, y0, z);
    if (n >= 3) crateAt(x, y0 + CRATE, z);
  };
  /** Деревянный стеллаж w×d, высота 2.6, три полки, на нижних — ящики. */
  const shelf = (x: number, z: number, y0: number, w = 3.6, d = 1.1): void => {
    const h = 2.6;
    for (const px of [-w / 2 + 0.08, w / 2 - 0.08]) {
      for (const pz of [-d / 2 + 0.08, d / 2 - 0.08]) stat.add(box(0.14, h, 0.14), wood, x + px, y0 + h / 2, z + pz);
    }
    for (const py of [0.15, 1.05, 1.95, 2.55]) stat.add(box(w, 0.08, d), wood, x, y0 + py, z);
    stat.add(box(0.8, 0.8, 0.8), crateMat, x - w * 0.28, y0 + 0.59, z);
    stat.add(box(0.8, 0.8, 0.8), crateMat, x + w * 0.1, y0 + 0.59, z);
    stat.add(box(0.7, 0.7, 0.7), crateMat, x + w * 0.3, y0 + 1.44, z);
    addCollider(x, z, w, d, y0, y0 + h);
  };

  // ───── деревья-ёлки (InstancedMesh): [x, z, масштаб, y основания] ─────
  const treeSpots: Array<[number, number, number, number]> = [];
  const addTree = (x: number, z: number, s: number, y0: number): void => {
    treeSpots.push([x, z, s, y0]);
    addCollider(x, z, 0.5 * s, 0.5 * s, y0, y0 + 3 * s);
  };

  // ───── четыре угловые клумбы площади ─────
  const BED_W = 12;
  const BED_D = 8;
  const BED_TOP = 0.42;
  const GRASS_TOP = 0.34;
  const bed = (bx: number, bz: number, index: number): void => {
    const ix = bx < MON_X ? 1 : -1; // сторона к центру площади по X
    const sz = bz > 0 ? 1 : -1; // сторона улицы по Z
    const x0 = bx - BED_W / 2;
    const x1 = bx + BED_W / 2;
    const z0 = bz - BED_D / 2;
    const z1 = bz + BED_D / 2;
    stat.add(texBox(BED_W - 0.6, GRASS_TOP, BED_D - 0.6, 1 / 4), bedGrassMat, bx, GRASS_TOP / 2, bz);
    // каменный бордюр клумбы
    block(x0, x1, z0, z0 + 0.4, 0, BED_TOP, stone, false);
    block(x0, x1, z1 - 0.4, z1, 0, BED_TOP, stone, false);
    block(x0, x0 + 0.4, z0, z1, 0, BED_TOP, stone, false);
    block(x1 - 0.4, x1, z0, z1, 0, BED_TOP, stone, false);
    addCollider(bx, bz, BED_W, BED_D, 0, BED_TOP);
    // содержимое: lx > 0 — к центру площади, lz > 0 — к улице. Ближний к центру угол свободен под портал.
    const px = (lx: number): number => bx + ix * lx;
    const pz = (lz: number): number => bz + sz * lz;
    addTree(px(-4.3), pz(1.0), 0.95 + hash(index * 5 + 1) * 0.4, GRASS_TOP);
    addTree(px(-1.5), pz(2.7), 0.85 + hash(index * 5 + 2) * 0.4, GRASS_TOP);
    addTree(px(-4.0), pz(-2.4), 0.85 + hash(index * 5 + 3) * 0.4, GRASS_TOP);
    shelf(px(0.2), pz(1.0), GRASS_TOP);
    crateStack(px(3.6), pz(2.5), 3, GRASS_TOP);
  };
  const BED_Z = PLAZA_Z - BED_D / 2; // 11.5
  bed(-21, BED_Z, 0);
  bed(-21, -BED_Z, 1);
  bed(32, BED_Z, 2);
  bed(32, -BED_Z, 3);

  // ящики на самой площади
  crateStack(-13, -11, 3);
  crateStack(-12.5, 10.5, 2);
  crateStack(23, 11, 3);
  crateStack(22, -12, 2);
  crateStack(33.5, 0, 3);
  crateStack(26.5, -3, 1);

  // ───── терраса и монумент ─────
  tblock(MON_X - 13, MON_X + 13, -11, 11, 0, 0.25, terraceMat, 1 / 8);
  tblock(MON_X - 10.5, MON_X + 10.5, -8.5, 8.5, 0, 0.5, terraceMat, 1 / 8);
  // тёмная окантовка плитки на верхней террасе вокруг постамента
  const ringO = 4.2;
  const ringT = 0.4;
  block(MON_X - ringO, MON_X + ringO, -ringO, -ringO + ringT, 0.5, 0.52, darkTile, false);
  block(MON_X - ringO, MON_X + ringO, ringO - ringT, ringO, 0.5, 0.52, darkTile, false);
  block(MON_X - ringO, MON_X - ringO + ringT, -ringO, ringO, 0.5, 0.52, darkTile, false);
  block(MON_X + ringO - ringT, MON_X + ringO, -ringO, ringO, 0.5, 0.52, darkTile, false);
  // восемь светлых плит вокруг монумента
  const plates: Array<[number, number]> = [
    [5.8, 0],
    [-5.8, 0],
    [0, 5.8],
    [0, -5.8],
    [5.2, 5.2],
    [-5.2, 5.2],
    [5.2, -5.2],
    [-5.2, -5.2],
  ];
  for (const [dx, dz] of plates) {
    stat.add(box(1.95, 0.03, 1.95), darkTile, MON_X + dx, 0.515, dz);
    stat.add(box(1.7, 0.04, 1.7), whiteTile, MON_X + dx, 0.52, dz);
  }
  // двухступенчатый постамент и высокий каменный столб
  block(MON_X - 2.7, MON_X + 2.7, -2.7, 2.7, 0.5, 0.9, stone);
  block(MON_X - 1.9, MON_X + 1.9, -1.9, 1.9, 0.9, 1.3, stone);
  stat.add(box(5.5, 0.08, 5.5), curb, MON_X, 0.92, 0);
  stat.add(box(3.9, 0.08, 3.9), curb, MON_X, 1.32, 0);
  stat.add(box(1.5, 3.1, 1.5), stone, MON_X, 1.3 + 1.55, 0);
  stat.add(box(2.1, 0.35, 2.1), curb, MON_X, 4.4 + 0.175, 0);
  addCollider(MON_X, 0, 1.5, 1.5, 1.3, 4.75);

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
  statue.position.set(MON_X, 4.75, 0);
  root.add(statue);

  // ───── фонари ─────
  const lampSpots: Array<[number, number]> = [];
  for (const lx of [-42, -26, -10, 10, 26, 42]) {
    lampSpots.push([lx, STREET_OUT + 1.6]);
    lampSpots.push([lx, -STREET_OUT - 1.6]);
  }
  lampSpots.push([-12, 13], [-12, -13], [19, 13], [19, -13]);
  const lampGlow = glowMat(0xfff2c0, 2.6);
  for (const [x, z] of lampSpots) {
    const base = z > STREET_OUT || z < -STREET_OUT ? 0.18 : 0;
    stat.add(cyl(0.09, 0.12, 4.2, 8), pole, x, base + 2.1, z);
    stat.add(box(0.7, 0.1, 0.1), pole, x + 0.3, base + 4.2, z);
    stat.add(new THREE.SphereGeometry(0.2, 10, 8), lampGlow, x + 0.62, base + 4.1, z);
    addCollider(x, z, 0.3, 0.3, base, base + 4.2);
  }

  // ───── полосы с ёлками за кабинками (между тротуаром и зданиями) ─────
  for (const sz of [-1, 1]) {
    stat.add(texBox(96, 0.2, 2, 1 / 4), bedGrassMat, 0, 0.28, sz * 37.2);
    block(-48, 48, sz > 0 ? 36.1 : -36.3, sz > 0 ? 36.3 : -36.1, 0.18, 0.42, stone, false);
    addCollider(0, sz * 37.2, 96, 2, 0.18, 0.38);
    for (let x = -45; x <= 45; x += 6) {
      treeSpots.push([x, sz * 37.2, 0.85 + hash(x * 3 + sz * 17) * 0.4, 0.38]);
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
    [10, 60, 62],
    [8, 52, 58],
    [14, 56, 66],
    [8, 44, 44],
  ];
  const roofSpecs: Array<[number, number, number]> = [
    [4, 52, 36],
    [8, 46, 32],
    [2, 50, 30],
  ];
  const wallMats = wallSpecs.map(([hh, ss, ll]) => texMat(brickTexture(hh, ss, ll), 0.88));
  const roofMats = roofSpecs.map(([hh, ss, ll]) => texMat(roofTexture(hh, ss, ll), 0.75));
  const trimWhite = stdMat(0xf4efe4, 0, 0.7);
  const timber = stdMat(0x6a3a22, 0, 0.8);
  const doorMat = stdMat(0x4a2a14, 0, 0.8);
  const plinth = stdMat(0x8b8a99, 0.05, 0.85);
  const FH = 3.2;
  let bi = 0;

  /**
   * Здание: центр (cx, cz), длина вдоль стены len, глубина dep, face — сторона к площади/улице.
   * matIdx — индекс кирпича (по умолчанию по порядку), floors — число этажей (по умолчанию 3–4).
   */
  const building = (cx: number, cz: number, len: number, dep: number, face: Face, matIdx?: number, floorsOverride?: number): void => {
    const idx = bi++;
    const floors = floorsOverride ?? 3 + Math.floor(hash(idx * 3.7 + 11) * 2);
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
      const wy = f * FH + 0.95;
      for (let c = 0; c < cols; c++) {
        const a = -len / 2 + span * (c + 0.5);
        put(archGeo(1.3, 1.4, 0.1), trimWhite, a, wy, wallU + 0.03);
        put(archGeo(1.0, 1.2, 0.16), windowGlass, a, wy + 0.1, wallU + 0.06);
        putBox(0.07, 1.7, 0.2, trimWhite, a, wy + 0.95, wallU + 0.08);
        putBox(1.0, 0.07, 0.2, trimWhite, a, wy + 1.1, wallU + 0.08);
        putBox(1.5, 0.14, 0.3, trimWhite, a, wy - 0.06, wallU + 0.14);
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
  building(-45.5, -7, 14, 9, '+x', 3);
  building(-45.5, 7, 14, 9, '+x', 3);
  // восточное большое здание между туннелями (лицом к площади) + крытая деревянная веранда
  building(45.25, 0, 28, 9.5, '-x', 3, 3);
  const porchX0 = PLAZA_X1;
  const porchX1 = 40.5;
  block(porchX0, porchX1, -13.5, 13.5, 0, 0.2, wood);
  for (let z = -13; z <= 13; z += 4.333) {
    stat.add(box(0.3, 3.4, 0.3), timber, porchX0 + 0.3, 0.2 + 1.7, z);
    addCollider(porchX0 + 0.3, z, 0.3, 0.3, 0.2, 3.6);
  }
  stat.add(box(0.4, 0.3, 27.4), timber, porchX0 + 0.3, 3.75, 0);
  stat.add(box(3.7, 0.2, 27.8), stdMat(0x8b4a2b, 0, 0.8), (porchX0 + porchX1) / 2 + 0.05, 4.2, 0, 0, 0, 0.14);

  stat.build(root, true, true);

  // ───── деревья-ёлки: ствол + 3 яруса-пирамиды (InstancedMesh) ─────
  const treeCount = treeSpots.length;
  const trunkMesh = new THREE.InstancedMesh(cyl(0.2, 0.28, 1.2, 8), stdMat(0x6b4423, 0, 0.9), treeCount);
  // [радиус, высота, центр по Y, цвет]
  const TIERS: Array<[number, number, number, number]> = [
    [1.55, 1.9, 1.9, 0x2fa046],
    [1.2, 1.7, 2.9, 0x3dba52],
    [0.85, 1.6, 3.85, 0x52d063],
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
      bollardMesh.setMatrixAt(bn++, m.compose(p.set(bx, 0.18 + 0.48, bz), q, sc));
      addCollider(bx, bz, 0.34, 0.34, 0, 1.1);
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

  return {
    root,
    heightAt,
    colliders,
    spawn: { x: MON_X, z: -13, heading: 0 },
    bound: BOUND,
    zones,
    setActiveZone(_id: string | null): void {
      // зон-колец пока нет — подсвечивать нечего
    },
    setPodState(_zoneId: string | null, _countdown?: number, _players?: number): void {
      // кабинок карт пока нет — состояние менять не у чего
    },
    update(_dt: number, _elapsed: number): void {
      // анимированных объектов пока нет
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
