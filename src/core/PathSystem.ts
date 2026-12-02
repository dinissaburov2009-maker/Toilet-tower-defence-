import type { MapDef, Vec2 } from './types';

/**
 * Путь врагов по ломаной + проверка застройки.
 * Все методы пишут результат в переданный `out` — без аллокаций в цикле.
 */
export class PathSystem {
  readonly points: readonly Vec2[];
  /** Накопленная длина до i-й точки (cum[0] = 0). */
  readonly cum: readonly number[];
  readonly total: number;
  readonly halfWidth: number;

  constructor(private readonly map: MapDef) {
    this.points = map.path;
    this.halfWidth = map.roadHalfWidth;
    const cum: number[] = [0];
    for (let i = 1; i < map.path.length; i++) {
      const a = map.path[i - 1];
      const b = map.path[i];
      cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
    }
    this.cum = cum;
    this.total = cum[cum.length - 1];
  }

  /** Индекс сегмента, содержащего дистанцию dist (бинарный поиск). */
  private segmentAt(dist: number): number {
    const cum = this.cum;
    let lo = 0;
    let hi = cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= dist) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Позиция на дистанции dist от старта (зажимается в [0, total]). */
  positionAt(dist: number, out: Vec2): Vec2 {
    const d = dist < 0 ? 0 : dist > this.total ? this.total : dist;
    const i = this.segmentAt(d);
    const a = this.points[i];
    const b = this.points[i + 1];
    const segLen = this.cum[i + 1] - this.cum[i];
    const t = segLen > 0 ? (d - this.cum[i]) / segLen : 0;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    return out;
  }

  /** Угол направления движения вокруг оси Y: atan2(dx, dz). */
  headingAt(dist: number): number {
    const d = dist < 0 ? 0 : dist > this.total ? this.total : dist;
    const i = this.segmentAt(d);
    const a = this.points[i];
    const b = this.points[i + 1];
    return Math.atan2(b.x - a.x, b.z - a.z);
  }

  /** Расстояние от точки до оси дороги. */
  distanceToRoad(x: number, z: number): number {
    let best = Infinity;
    const p = this.points;
    for (let i = 0; i < p.length - 1; i++) {
      const ax = p[i].x;
      const az = p[i].z;
      const dx = p[i + 1].x - ax;
      const dz = p[i + 1].z - az;
      const len2 = dx * dx + dz * dz;
      let t = len2 > 0 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = ax + dx * t - x;
      const cz = az + dz * t - z;
      const d2 = cx * cx + cz * cz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  }

  isOnRoad(x: number, z: number, margin = 0): boolean {
    return this.distanceToRoad(x, z) < this.halfWidth + margin;
  }

  /**
   * Можно ли ставить башню в (x, z) с радиусом footprint:
   * внутри bounds, не на дороге, не в blocked-зонах.
   */
  isBuildable(x: number, z: number, footprint = 0.9): boolean {
    const b = this.map.bounds;
    if (x < b.x + footprint || x > b.x + b.w - footprint) return false;
    if (z < b.z + footprint || z > b.z + b.d - footprint) return false;
    if (this.isOnRoad(x, z, footprint)) return false;
    const bl = this.map.blocked;
    for (let i = 0; i < bl.length; i++) {
      const r = bl[i];
      if (x > r.x - footprint && x < r.x + r.w + footprint && z > r.z - footprint && z < r.z + r.d + footprint) {
        return false;
      }
    }
    return true;
  }
}
