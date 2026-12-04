import * as THREE from 'three/webgpu';
import { PLAYER_HEIGHT, PLAYER_RADIUS, PlayerRig } from './PlayerRig';

/**
 * PlayerController — физика игрока + камера 3-го лица.
 *
 * Движение: виртуальный джойстик (setJoystick) и клавиатура WASD / стрелки / Space.
 * Направление считается относительно yaw камеры, модель плавно разворачивается по вектору скорости.
 * Физика: гравитация, прыжок (coyote-time + буфер нажатия), опора на heightAt(x, z) и на AABB-коллайдеры:
 *  - в стену/дом/портал игрок упирается;
 *  - на ящики, ступеньки и постаменты можно запрыгнуть и стоять сверху;
 *  - низкие ступени (<= STEP) берутся шагом.
 * Камера: свайп одним пальцем по свободной области — вращение, щипок двумя пальцами — зум,
 * защита от проваливания под пол и внутрь стен (луч от груди к камере по коллайдерам).
 * Публичные onTap/onMove/onDragEnd/placementMode/raycastGround/pick повторяют контракт TouchCamera,
 * поэтому установка башен в режиме персонажа работает так же, как в режиме обзора.
 *
 * Zero-GC: в update() только предвыделенные временные значения.
 */

export interface ColliderBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

const RUN_SPEED = 9.8;
const GRAVITY = 34;
const JUMP_V = 12.4;
const MAX_FALL = 48;
const STEP = 0.45;
const SNAP_DOWN = 0.22;
const COYOTE = 0.1;
const JUMP_BUFFER = 0.12;
const EDGE_FORGIVE = 0.2;
const CAM_MARGIN = 0.3;

// Временные объекты (Zero-GC).
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

interface Ptr {
  id: number;
  x: number;
  y: number;
  active: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export class PlayerController {
  readonly rig = new PlayerRig();
  /** Позиция ног. */
  readonly position = new THREE.Vector3(0, 0, 0);
  /** Скорость (x, y, z). */
  readonly velocity = new THREE.Vector3(0, 0, 0);

  /** Высота земли в точке (x, z). */
  heightAt: (x: number, z: number) => number = () => 0;
  colliders: ColliderBox[] = [];
  /** Граница мира: |x|, |z| <= worldBound. */
  worldBound = 60;

  /** false — ввод и камера игнорируются, модель скрыта. */
  active = true;
  placementMode = false;

  onTap: ((clientX: number, clientY: number) => void) | null = null;
  onMove: ((clientX: number, clientY: number) => void) | null = null;
  onDragEnd: ((clientX: number, clientY: number) => void) | null = null;

  // камера
  yaw = Math.PI;
  pitch = 0.26;
  distance = 7.8;
  minDistance = 3.0;
  maxDistance = 20;
  minPitch = -0.45;
  maxPitch = 1.25;
  /** Высота точки, на которую смотрит камера (грудь). */
  chestHeight = 1.55;

  grounded = true;

  private tYaw = this.yaw;
  private tPitch = this.pitch;
  private tDistance = this.distance;
  private camDist = this.distance;
  private readonly look = new THREE.Vector3();

  private joyX = 0;
  private joyY = 0;
  private kUp = false;
  private kDown = false;
  private kLeft = false;
  private kRight = false;
  private jumpBuf = 0;
  private coyote = 0;
  private heading = 0;

  private readonly pa: Ptr = { id: -1, x: 0, y: 0, active: false };
  private readonly pb: Ptr = { id: -1, x: 0, y: 0, active: false };
  private downX = 0;
  private downY = 0;
  private downT = 0;
  private moved = false;
  private multi = false;
  private pinchDist = 0;

  private readonly handlers: {
    down: (e: PointerEvent) => void;
    move: (e: PointerEvent) => void;
    up: (e: PointerEvent) => void;
    wheel: (e: WheelEvent) => void;
    keyDown: (e: KeyboardEvent) => void;
    keyUp: (e: KeyboardEvent) => void;
    blur: () => void;
  };

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly dom: HTMLElement,
  ) {
    this.handlers = {
      down: (e) => this.pointerDown(e),
      move: (e) => this.pointerMove(e),
      up: (e) => this.pointerUp(e),
      wheel: (e) => this.wheel(e),
      keyDown: (e) => this.key(e, true),
      keyUp: (e) => this.key(e, false),
      blur: () => this.clearKeys(),
    };
    dom.style.touchAction = 'none';
    dom.addEventListener('pointerdown', this.handlers.down);
    dom.addEventListener('pointermove', this.handlers.move);
    dom.addEventListener('pointerup', this.handlers.up);
    dom.addEventListener('pointercancel', this.handlers.up);
    dom.addEventListener('wheel', this.handlers.wheel, { passive: false });
    window.addEventListener('keydown', this.handlers.keyDown);
    window.addEventListener('keyup', this.handlers.keyUp);
    window.addEventListener('blur', this.handlers.blur);
    this.look.set(0, this.chestHeight, 0);
    this.applyCamera(1);
  }

  // ───────────── публичное управление ─────────────

  /** Ввод от виртуального джойстика: x вправо, y вперёд, длина <= 1. */
  setJoystick(x: number, y: number): void {
    this.joyX = x;
    this.joyY = y;
  }

  /** Запрос прыжка (кнопка / Space). Буферизуется на JUMP_BUFFER секунд. */
  jump(): void {
    this.jumpBuf = JUMP_BUFFER;
  }

  /** Мгновенно поставить игрока (и камеру за его спину). */
  teleport(x: number, y: number, z: number, heading = 0, cameraYaw = heading + Math.PI): void {
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.heading = heading;
    this.tYaw = cameraYaw;
    this.yaw = cameraYaw;
    this.grounded = false;
    this.look.set(x, y + this.chestHeight, z);
    this.camDist = this.tDistance;
    this.distance = this.tDistance;
    this.rig.root.position.copy(this.position);
    this.rig.root.rotation.y = heading;
    this.applyCamera(1);
  }

  /** Показать/скрыть аватар и включить/выключить ввод и камеру. */
  setActive(on: boolean): void {
    this.active = on;
    this.rig.root.visible = on;
    if (!on) {
      this.joyX = 0;
      this.joyY = 0;
      this.clearKeys();
      this.pa.active = false;
      this.pb.active = false;
      this.multi = false;
    }
  }

  /** Горизонтальная скорость 0..1 (для анимаций). */
  get speedRatio(): number {
    return Math.min(1, Math.hypot(this.velocity.x, this.velocity.z) / RUN_SPEED);
  }

  // ───────────── кадр ─────────────

  update(dt: number): void {
    if (!this.active) return;
    const h = dt > 1 / 20 ? 1 / 20 : dt;
    const pos = this.position;
    const vel = this.velocity;

    // ── желаемая скорость из ввода (относительно yaw камеры) ──
    let mx = this.joyX + (this.kRight ? 1 : 0) - (this.kLeft ? 1 : 0);
    let my = this.joyY + (this.kUp ? 1 : 0) - (this.kDown ? 1 : 0);
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    // forward = (-sin, -cos), right = (cos, -sin)
    const wx = (cy * mx - sy * my) * RUN_SPEED;
    const wz = (-sy * mx - cy * my) * RUN_SPEED;
    const ak = 1 - Math.exp(-(this.grounded ? 16 : 6) * h);
    vel.x += (wx - vel.x) * ak;
    vel.z += (wz - vel.z) * ak;

    // ── прыжок ──
    this.jumpBuf -= h;
    if (this.grounded) this.coyote = COYOTE;
    else this.coyote -= h;
    if (this.jumpBuf > 0 && this.coyote > 0) {
      vel.y = JUMP_V;
      this.grounded = false;
      this.coyote = 0;
      this.jumpBuf = 0;
    }

    // ── горизонтальное перемещение (подшаги против туннелирования) ──
    const hs = Math.hypot(vel.x, vel.z) * h;
    const steps = Math.max(1, Math.ceil(hs / 0.22));
    const sdt = h / steps;
    for (let i = 0; i < steps; i++) {
      pos.x += vel.x * sdt;
      pos.z += vel.z * sdt;
      this.pushOut();
    }
    const wb = this.worldBound;
    pos.x = clamp(pos.x, -wb, wb);
    pos.z = clamp(pos.z, -wb, wb);

    // ── вертикаль ──
    vel.y -= GRAVITY * h;
    if (vel.y < -MAX_FALL) vel.y = -MAX_FALL;
    const wasGrounded = this.grounded;
    const support = this.supportAt(pos.x, pos.z, pos.y);
    let ny = pos.y + vel.y * h;

    // потолок (нависающие блоки)
    if (vel.y > 0) {
      const cols = this.colliders;
      for (let i = 0; i < cols.length; i++) {
        const b = cols[i];
        if (b.minY <= 0.05) continue;
        if (pos.x < b.minX - PLAYER_RADIUS * 0.6 || pos.x > b.maxX + PLAYER_RADIUS * 0.6) continue;
        if (pos.z < b.minZ - PLAYER_RADIUS * 0.6 || pos.z > b.maxZ + PLAYER_RADIUS * 0.6) continue;
        const head = pos.y + PLAYER_HEIGHT;
        if (head <= b.minY + 0.05 && ny + PLAYER_HEIGHT > b.minY) {
          ny = b.minY - PLAYER_HEIGHT;
          vel.y = 0;
        }
      }
    }

    if (vel.y <= 0 && ny <= support + 1e-4) {
      ny = support;
      vel.y = 0;
      this.grounded = true;
    } else if (wasGrounded && vel.y <= 0 && pos.y - support <= SNAP_DOWN && support <= pos.y) {
      // спуск по ступеням/пандусу без «подлёта»
      ny = support;
      vel.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }
    pos.y = ny;

    // ── курс модели ──
    const sp = Math.hypot(vel.x, vel.z);
    if (sp > 0.4) {
      const target = Math.atan2(vel.x, vel.z);
      let d = target - this.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading += d * (1 - Math.exp(-16 * h));
    }

    // ── модель ──
    const rig = this.rig;
    rig.root.position.copy(pos);
    rig.root.rotation.y = this.heading;
    rig.update(h, this.speedRatio, this.grounded, vel.y);

    this.applyCamera(h);
  }

  // ───────────── физика ─────────────

  /** Высота опоры под ногами: земля или верх ящика/ступени, на которую можно встать. */
  private supportAt(x: number, z: number, feet: number): number {
    let s = this.heightAt(x, z);
    const cols = this.colliders;
    for (let i = 0; i < cols.length; i++) {
      const b = cols[i];
      if (b.maxY <= s) continue;
      if (feet < b.maxY - STEP - 0.001) continue;
      if (x < b.minX - EDGE_FORGIVE || x > b.maxX + EDGE_FORGIVE) continue;
      if (z < b.minZ - EDGE_FORGIVE || z > b.maxZ + EDGE_FORGIVE) continue;
      s = b.maxY;
    }
    return s;
  }

  /** Выталкивает цилиндр игрока из боковых граней коллайдеров. */
  private pushOut(): void {
    const pos = this.position;
    const r = PLAYER_RADIUS;
    const feet = pos.y;
    const head = feet + PLAYER_HEIGHT;
    const cols = this.colliders;
    for (let i = 0; i < cols.length; i++) {
      const b = cols[i];
      if (head <= b.minY + 0.001 || feet >= b.maxY - STEP) continue;
      const cx = clamp(pos.x, b.minX, b.maxX);
      const cz = clamp(pos.z, b.minZ, b.maxZ);
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const k = (r - d) / d;
        pos.x += dx * k;
        pos.z += dz * k;
      } else {
        const l = pos.x - b.minX;
        const rr = b.maxX - pos.x;
        const f = pos.z - b.minZ;
        const bk = b.maxZ - pos.z;
        const m = Math.min(l, rr, f, bk);
        if (m === l) pos.x = b.minX - r;
        else if (m === rr) pos.x = b.maxX + r;
        else if (m === f) pos.z = b.minZ - r;
        else pos.z = b.maxZ + r;
      }
    }
  }

  // ───────────── камера ─────────────

  private applyCamera(dt: number): void {
    const k = dt >= 1 ? 1 : 1 - Math.exp(-16 * dt);
    const ky = dt >= 1 ? 1 : 1 - Math.exp(-9 * dt);
    this.yaw += (this.tYaw - this.yaw) * k;
    this.pitch += (this.tPitch - this.pitch) * k;
    this.distance += (this.tDistance - this.distance) * k;

    // точка, на которую смотрим: следим за грудью, по Y мягче
    const pos = this.position;
    const look = this.look;
    if (dt >= 1) {
      look.set(pos.x, pos.y + this.chestHeight, pos.z);
    } else {
      look.x += (pos.x - look.x) * (1 - Math.exp(-26 * dt));
      look.z += (pos.z - look.z) * (1 - Math.exp(-26 * dt));
      look.y += (pos.y + this.chestHeight - look.y) * ky;
    }

    const cp = Math.cos(this.pitch);
    const dx = Math.sin(this.yaw) * cp;
    const dy = Math.sin(this.pitch);
    const dz = Math.cos(this.yaw) * cp;

    // не даём камере уйти в стену: луч от груди к желаемой позиции по коллайдерам
    let allowed = this.distance;
    const cols = this.colliders;
    for (let i = 0; i < cols.length; i++) {
      const b = cols[i];
      const t = rayBoxDistance(
        look.x,
        look.y,
        look.z,
        dx,
        dy,
        dz,
        b.minX - CAM_MARGIN,
        b.maxX + CAM_MARGIN,
        b.minY - CAM_MARGIN,
        b.maxY + CAM_MARGIN,
        b.minZ - CAM_MARGIN,
        b.maxZ + CAM_MARGIN,
      );
      if (t >= 0 && t < allowed) allowed = t;
    }
    if (allowed < 1.2) allowed = 1.2;
    // приближаемся мгновенно, отдаляемся плавно
    if (allowed < this.camDist) this.camDist = allowed;
    else this.camDist += (allowed - this.camDist) * (dt >= 1 ? 1 : 1 - Math.exp(-6 * dt));

    const cx = look.x + dx * this.camDist;
    let cyy = look.y + dy * this.camDist;
    const cz = look.z + dz * this.camDist;
    const floor = this.heightAt(cx, cz) + 0.35;
    if (cyy < floor) cyy = floor;
    this.camera.position.set(cx, cyy, cz);
    this.camera.lookAt(look);
  }

  /** Пересечение луча из точки экрана с плоскостью y = height. */
  raycastGround(clientX: number, clientY: number, out: THREE.Vector3, height = 0): boolean {
    this.setRay(clientX, clientY);
    _plane.constant = -height;
    return _raycaster.ray.intersectPlane(_plane, out) !== null;
  }

  /** Пик объектов (тап по башне). Вызывается редко — аллокация допустима. */
  pick(clientX: number, clientY: number, objects: THREE.Object3D[], recursive = true): THREE.Intersection | null {
    this.setRay(clientX, clientY);
    const hits = _raycaster.intersectObjects(objects, recursive);
    return hits.length > 0 ? hits[0] : null;
  }

  private setRay(clientX: number, clientY: number): void {
    const rect = this.dom.getBoundingClientRect();
    _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    _raycaster.setFromCamera(_ndc, this.camera);
  }

  // ───────────── ввод ─────────────

  private count(): number {
    return (this.pa.active ? 1 : 0) + (this.pb.active ? 1 : 0);
  }

  private pointerDown(e: PointerEvent): void {
    if (!this.active) return;
    let p: Ptr | null = null;
    if (!this.pa.active) p = this.pa;
    else if (!this.pb.active) p = this.pb;
    if (!p) return;
    p.id = e.pointerId;
    p.x = e.clientX;
    p.y = e.clientY;
    p.active = true;
    try {
      this.dom.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (this.count() === 1) {
      this.downX = e.clientX;
      this.downY = e.clientY;
      this.downT = performance.now();
      this.moved = false;
      this.multi = false;
      if (this.placementMode) this.onMove?.(e.clientX, e.clientY);
    } else {
      this.multi = true;
      this.pinchDist = Math.hypot(this.pa.x - this.pb.x, this.pa.y - this.pb.y);
    }
  }

  private pointerMove(e: PointerEvent): void {
    if (!this.active) return;
    let p: Ptr;
    if (this.pa.active && e.pointerId === this.pa.id) p = this.pa;
    else if (this.pb.active && e.pointerId === this.pb.id) p = this.pb;
    else return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;

    if (this.count() === 1) {
      if (!this.moved && Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 8) this.moved = true;
      if (this.multi) return;
      if (this.placementMode) {
        this.onMove?.(e.clientX, e.clientY);
      } else if (this.moved) {
        this.tYaw -= dx * 0.0065;
        this.tPitch = clamp(this.tPitch + dy * 0.005, this.minPitch, this.maxPitch);
      }
      return;
    }

    // два пальца: pinch-зум
    const dist = Math.hypot(this.pa.x - this.pb.x, this.pa.y - this.pb.y);
    if (this.pinchDist > 1 && dist > 1) {
      this.tDistance = clamp(this.tDistance * (this.pinchDist / dist), this.minDistance, this.maxDistance);
    }
    this.pinchDist = dist;
  }

  private pointerUp(e: PointerEvent): void {
    let p: Ptr;
    if (this.pa.active && e.pointerId === this.pa.id) p = this.pa;
    else if (this.pb.active && e.pointerId === this.pb.id) p = this.pb;
    else return;
    const wasSingle = this.count() === 1;
    p.active = false;
    p.id = -1;
    if (this.active && wasSingle && !this.multi) {
      const isTap = !this.moved && performance.now() - this.downT < 350;
      if (isTap) this.onTap?.(e.clientX, e.clientY);
      else if (this.placementMode && this.moved) this.onDragEnd?.(e.clientX, e.clientY);
    }
    if (this.count() === 0) this.multi = false;
  }

  private wheel(e: WheelEvent): void {
    if (!this.active) return;
    e.preventDefault();
    this.tDistance = clamp(this.tDistance * Math.exp(e.deltaY * 0.001), this.minDistance, this.maxDistance);
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (!this.active) return;
    const t = e.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        this.kUp = down;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.kDown = down;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.kLeft = down;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.kRight = down;
        break;
      case 'Space':
        if (down && !e.repeat) this.jump();
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  private clearKeys(): void {
    this.kUp = false;
    this.kDown = false;
    this.kLeft = false;
    this.kRight = false;
  }

  dispose(): void {
    const d = this.dom;
    d.removeEventListener('pointerdown', this.handlers.down);
    d.removeEventListener('pointermove', this.handlers.move);
    d.removeEventListener('pointerup', this.handlers.up);
    d.removeEventListener('pointercancel', this.handlers.up);
    d.removeEventListener('wheel', this.handlers.wheel);
    window.removeEventListener('keydown', this.handlers.keyDown);
    window.removeEventListener('keyup', this.handlers.keyUp);
    window.removeEventListener('blur', this.handlers.blur);
    this.rig.dispose();
  }
}

/**
 * Пересечение луча (origin + t * dir, t >= 0) с AABB (slab-метод).
 * Возвращает t входа или -1, если пересечения нет / луч стартует внутри коробки.
 */
function rayBoxDistance(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
): number {
  let tmin = 0;
  let tmax = 1e9;
  // X
  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return -1;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) {
      const s = t1;
      t1 = t2;
      t2 = s;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  // Y
  if (Math.abs(dy) < 1e-8) {
    if (oy < minY || oy > maxY) return -1;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - oy) * inv;
    let t2 = (maxY - oy) * inv;
    if (t1 > t2) {
      const s = t1;
      t1 = t2;
      t2 = s;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  // Z
  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return -1;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) {
      const s = t1;
      t1 = t2;
      t2 = s;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  // луч стартует внутри коробки: tmin остался 0 — не считаем препятствием
  return tmin > 0 ? tmin : -1;
}
