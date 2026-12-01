import * as THREE from 'three/webgpu';

interface Ptr {
  id: number;
  x: number;
  y: number;
  active: boolean;
}

// Переиспользуемые временные объекты (Zero-GC).
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

/**
 * Мобильная камера: 1 палец — вращение, 2 пальца — зум (pinch) и пан.
 * В placementMode один палец НЕ вращает камеру, а шлёт onMove/onDragEnd
 * (перетаскивание призрака башни).
 */
export class TouchCamera {
  readonly target = new THREE.Vector3(0, 0, 0);
  yaw = 0.6;
  pitch = 0.95;
  distance = 34;

  minDistance = 10;
  maxDistance = 70;
  minPitch = 0.35;
  maxPitch = 1.35;
  /** Максимальное смещение точки обзора от центра по X/Z. */
  bounds = 30;

  placementMode = false;
  enabled = true;

  onTap: ((clientX: number, clientY: number) => void) | null = null;
  onMove: ((clientX: number, clientY: number) => void) | null = null;
  onDragEnd: ((clientX: number, clientY: number) => void) | null = null;

  private tYaw = this.yaw;
  private tPitch = this.pitch;
  private tDistance = this.distance;
  private readonly tTarget = new THREE.Vector3();

  private readonly pa: Ptr = { id: -1, x: 0, y: 0, active: false };
  private readonly pb: Ptr = { id: -1, x: 0, y: 0, active: false };
  private downX = 0;
  private downY = 0;
  private downT = 0;
  private moved = false;
  private multi = false;
  private pinchDist = 0;
  private midX = 0;
  private midY = 0;

  private readonly handlers: {
    down: (e: PointerEvent) => void;
    move: (e: PointerEvent) => void;
    up: (e: PointerEvent) => void;
    wheel: (e: WheelEvent) => void;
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
    };
    dom.style.touchAction = 'none';
    dom.addEventListener('pointerdown', this.handlers.down);
    dom.addEventListener('pointermove', this.handlers.move);
    dom.addEventListener('pointerup', this.handlers.up);
    dom.addEventListener('pointercancel', this.handlers.up);
    dom.addEventListener('wheel', this.handlers.wheel, { passive: false });
    this.tTarget.copy(this.target);
    this.update(1);
  }

  /** Задать вид сразу (без сглаживания). */
  setView(targetX: number, targetZ: number, distance: number, yaw = this.yaw, pitch = this.pitch): void {
    this.tTarget.set(targetX, 0, targetZ);
    this.tDistance = distance;
    this.tYaw = yaw;
    this.tPitch = pitch;
    this.update(1);
  }

  update(dt: number): void {
    const k = dt >= 1 ? 1 : 1 - Math.exp(-14 * dt);
    this.yaw += (this.tYaw - this.yaw) * k;
    this.pitch += (this.tPitch - this.pitch) * k;
    this.distance += (this.tDistance - this.distance) * k;
    this.target.x += (this.tTarget.x - this.target.x) * k;
    this.target.z += (this.tTarget.z - this.target.z) * k;

    const cp = Math.cos(this.pitch);
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * cp * this.distance,
      this.target.y + Math.sin(this.pitch) * this.distance,
      this.target.z + Math.cos(this.yaw) * cp * this.distance,
    );
    this.camera.lookAt(this.target);
  }

  /** Пересечение луча из точки экрана с плоскостью y = height. */
  raycastGround(clientX: number, clientY: number, out: THREE.Vector3, height = 0): boolean {
    this.setRay(clientX, clientY);
    _plane.constant = -height;
    return _raycaster.ray.intersectPlane(_plane, out) !== null;
  }

  /** Пик объектов (для тапа по башне). Вызывается редко — аллокация допустима. */
  pick(clientX: number, clientY: number, objects: THREE.Object3D[], recursive = true): THREE.Intersection | null {
    this.setRay(clientX, clientY);
    const hits = _raycaster.intersectObjects(objects, recursive);
    return hits.length > 0 ? hits[0] : null;
  }

  dispose(): void {
    const d = this.dom;
    d.removeEventListener('pointerdown', this.handlers.down);
    d.removeEventListener('pointermove', this.handlers.move);
    d.removeEventListener('pointerup', this.handlers.up);
    d.removeEventListener('pointercancel', this.handlers.up);
    d.removeEventListener('wheel', this.handlers.wheel);
  }

  private setRay(clientX: number, clientY: number): void {
    const rect = this.dom.getBoundingClientRect();
    _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    _raycaster.setFromCamera(_ndc, this.camera);
  }

  private count(): number {
    return (this.pa.active ? 1 : 0) + (this.pb.active ? 1 : 0);
  }

  private pointerDown(e: PointerEvent): void {
    if (!this.enabled) return;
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
      this.midX = (this.pa.x + this.pb.x) / 2;
      this.midY = (this.pa.y + this.pb.y) / 2;
    }
  }

  private pointerMove(e: PointerEvent): void {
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
        this.tYaw -= dx * 0.006;
        this.tPitch = clamp(this.tPitch + dy * 0.005, this.minPitch, this.maxPitch);
      }
      return;
    }

    // Два пальца: pinch-зум + пан по средней точке.
    const dist = Math.hypot(this.pa.x - this.pb.x, this.pa.y - this.pb.y);
    const mx = (this.pa.x + this.pb.x) / 2;
    const my = (this.pa.y + this.pb.y) / 2;
    if (this.pinchDist > 1 && dist > 1) {
      this.tDistance = clamp(this.tDistance * (this.pinchDist / dist), this.minDistance, this.maxDistance);
    }
    const h = Math.max(1, this.dom.clientHeight);
    const k = (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.tDistance) / h;
    const mdx = mx - this.midX;
    const mdy = my - this.midY;
    const sy = Math.sin(this.tYaw);
    const cy = Math.cos(this.tYaw);
    // right = (cos, 0, -sin), forward = (-sin, 0, -cos)
    this.tTarget.x = clamp(this.tTarget.x - cy * mdx * k + -sy * mdy * k, -this.bounds, this.bounds);
    this.tTarget.z = clamp(this.tTarget.z + sy * mdx * k + -cy * mdy * k, -this.bounds, this.bounds);
    this.pinchDist = dist;
    this.midX = mx;
    this.midY = my;
  }

  private pointerUp(e: PointerEvent): void {
    let p: Ptr;
    if (this.pa.active && e.pointerId === this.pa.id) p = this.pa;
    else if (this.pb.active && e.pointerId === this.pb.id) p = this.pb;
    else return;

    const wasSingle = this.count() === 1;
    p.active = false;
    p.id = -1;

    if (wasSingle && !this.multi) {
      const isTap = !this.moved && performance.now() - this.downT < 350;
      if (isTap) this.onTap?.(e.clientX, e.clientY);
      else if (this.placementMode && this.moved) this.onDragEnd?.(e.clientX, e.clientY);
    }
    if (this.count() === 0) this.multi = false;
  }

  private wheel(e: WheelEvent): void {
    if (!this.enabled) return;
    e.preventDefault();
    this.tDistance = clamp(this.tDistance * Math.exp(e.deltaY * 0.001), this.minDistance, this.maxDistance);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
