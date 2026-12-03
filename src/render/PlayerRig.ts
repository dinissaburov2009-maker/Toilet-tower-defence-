import * as THREE from 'three/webgpu';
import { GeoBatch, disposeGeometries, glowMat, stdMat } from './GeoBatch';

/**
 * PlayerRig — стилизованный Roblox R15-подобный аватар игрока.
 * Лицо/морда смотрят в +Z (как у башен), root.rotation.y задаёт курс.
 * Каждая подвижная часть (торс, голова, 2 руки, 2 ноги) — отдельная Group
 * со своим слитым мешем (GeoBatch): 6 частей, ~8 draw call'ов на весь аватар.
 *
 * Анимации (процедурные, Zero-GC): Idle, Walk/Run, Jump/Fall.
 * Рост аватара ≈ 2.4 единицы мира (общий масштаб риг-группы RIG_SCALE = 1.2).
 * Этап 2 (1:1): общий рост НЕ менялся (камера и мир подгоняются под него), конечности тоньше,
 * ноги длиннее, голова меньше — силуэт ближе к R15.
 */

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 12) => new THREE.CylinderGeometry(rt, rb, h, seg);

// палитра: красно-чёрно-белая куртка, неоновые очки
const SKIN = 0xffc9a0;
const JACKET = 0xe0262e;
const JACKET_DARK = 0x16161c;
const WHITE = 0xf4f4f8;
const PANTS = 0x1c2236;
const SHOE = 0x0f0f14;
const HAIR = 0x3a2412;
const PACK = 0x23232b;

/** Общий масштаб модели: более крупный и плотный Roblox R15-силуэт. */
const RIG_SCALE = 1.2;

const HIP_Y = 0.89; // ноги длиннее (R15), общий рост прежний
const SHOULDER_Y = 0.62; // относительно body-группы

export class PlayerRig {
  readonly root = new THREE.Group();

  /** Всё, что наклоняется/подпрыгивает (торс, голова, руки). */
  private readonly body = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private readonly meshes: THREE.Mesh[] = [];

  private phase = 0;
  private time = 0;
  /** Сглаженные коэффициенты состояний. */
  private move = 0;
  private air = 0;

  constructor() {
    this.root.scale.setScalar(RIG_SCALE);
    this.root.add(this.body);
    this.root.add(this.legL);
    this.root.add(this.legR);

    this.body.position.y = HIP_Y;
    this.body.add(this.torso);
    this.body.add(this.head);
    this.body.add(this.armL);
    this.body.add(this.armR);

    this.legL.position.set(-0.125, HIP_Y, 0);
    this.legR.position.set(0.125, HIP_Y, 0);
    // тонкие руки у края торса, голова меньше (scale.y торса анимируется в update — трогаем только X)
    this.armL.position.set(-0.48, SHOULDER_Y, 0);
    this.armR.position.set(0.48, SHOULDER_Y, 0);
    this.head.position.set(0, 0.7, 0);
    this.torso.scale.x = 1.0;
    this.head.scale.setScalar(0.95);

    this.buildTorso();
    this.buildHead();
    this.buildArm(this.armL);
    this.buildArm(this.armR);
    this.buildLeg(this.legL);
    this.buildLeg(this.legR);

    this.update(0, 0, true, 0);
  }

  private flush(b: GeoBatch, parent: THREE.Object3D): void {
    const built = b.build(parent, true, false);
    for (const m of built) this.meshes.push(m);
  }

  private buildTorso(): void {
    const b = new GeoBatch();
    const jacket = stdMat(JACKET, 0.05, 0.55);
    const dark = stdMat(JACKET_DARK, 0.1, 0.6);
    const white = stdMat(WHITE, 0.05, 0.6);
    const pants = stdMat(PANTS, 0.05, 0.7);
    const pack = stdMat(PACK, 0.15, 0.6);
    // торс (центр на 0.35 над hip-линией)
    b.add(box(0.78, 0.7, 0.4), jacket, 0, 0.33, 0);
    // пояс/низ куртки
    b.add(box(0.8, 0.12, 0.42), dark, 0, 0.02, 0);
    b.add(box(0.7, 0.14, 0.36), pants, 0, -0.08, 0);
    // чёрно-белые полосы на груди
    b.add(box(0.8, 0.09, 0.42), dark, 0, 0.38, 0);
    b.add(box(0.8, 0.045, 0.43), white, 0, 0.28, 0);
    // воротник/капюшон
    b.add(box(0.5, 0.12, 0.44), dark, 0, 0.66, -0.02);
    // молния
    b.add(box(0.04, 0.52, 0.42), white, 0, 0.3, 0.005);
    // рюкзак
    b.add(box(0.5, 0.56, 0.2), pack, 0, 0.34, -0.3);
    b.add(box(0.5, 0.1, 0.22), dark, 0, 0.5, -0.3);
    b.add(box(0.06, 0.4, 0.02), glowMat(0x00f0ff, 2.2), -0.14, 0.3, -0.41);
    b.add(box(0.06, 0.4, 0.02), glowMat(0x00f0ff, 2.2), 0.14, 0.3, -0.41);
    // лямки
    b.add(box(0.1, 0.5, 0.44), dark, -0.24, 0.36, 0);
    b.add(box(0.1, 0.5, 0.44), dark, 0.24, 0.36, 0);
    this.flush(b, this.torso);
  }

  private buildHead(): void {
    const b = new GeoBatch();
    const skin = stdMat(SKIN, 0, 0.7);
    const hair = stdMat(HAIR, 0, 0.8);
    const cap = stdMat(JACKET, 0.05, 0.5);
    const capDark = stdMat(JACKET_DARK, 0.1, 0.6);
    // голова
    b.add(box(0.5, 0.5, 0.5), skin, 0, 0.25, 0);
    // уши
    b.add(box(0.06, 0.12, 0.1), skin, -0.28, 0.24, 0);
    b.add(box(0.06, 0.12, 0.1), skin, 0.28, 0.24, 0);
    // волосы сзади и по бокам
    b.add(box(0.54, 0.22, 0.2), hair, 0, 0.3, -0.18);
    b.add(box(0.06, 0.2, 0.3), hair, -0.27, 0.34, -0.05);
    b.add(box(0.06, 0.2, 0.3), hair, 0.27, 0.34, -0.05);
    // кепка: купол + козырёк
    b.add(box(0.56, 0.16, 0.56), cap, 0, 0.55, -0.01);
    b.add(box(0.58, 0.05, 0.58), capDark, 0, 0.47, -0.01);
    b.add(box(0.5, 0.04, 0.3), capDark, 0, 0.47, 0.4);
    b.add(box(0.12, 0.05, 0.12), white(), 0, 0.64, 0.12);
    // нос и брови
    b.add(box(0.08, 0.08, 0.06), stdMat(0xf0b088, 0, 0.7), 0, 0.2, 0.28);
    b.add(box(0.14, 0.03, 0.04), hair, -0.11, 0.37, 0.26);
    b.add(box(0.14, 0.03, 0.04), hair, 0.11, 0.37, 0.26);
    // улыбка
    b.add(box(0.2, 0.03, 0.03), stdMat(0x5a2a1a, 0, 0.8), 0, 0.09, 0.26);
    // неоновые очки (светятся в блуме)
    const neon = glowMat(0x00f0ff, 2.6);
    b.add(box(0.19, 0.12, 0.05), neon, -0.12, 0.27, 0.27);
    b.add(box(0.19, 0.12, 0.05), neon, 0.12, 0.27, 0.27);
    b.add(box(0.06, 0.04, 0.05), capDark, 0, 0.29, 0.27);
    b.add(box(0.5, 0.035, 0.05), capDark, 0, 0.32, 0.26);
    this.flush(b, this.head);
  }

  private buildArm(g: THREE.Group): void {
    const b = new GeoBatch();
    const sleeve = stdMat(JACKET, 0.05, 0.55);
    const dark = stdMat(JACKET_DARK, 0.1, 0.6);
    const skin = stdMat(SKIN, 0, 0.7);
    // плечо у точки вращения, рука вниз по -Y
    b.add(box(0.17, 0.5, 0.19), sleeve, 0, -0.22, 0);
    b.add(box(0.19, 0.07, 0.21), dark, 0, -0.44, 0);
    b.add(box(0.15, 0.17, 0.17), skin, 0, -0.57, 0);
    // шарнир плеча
    b.add(cyl(0.095, 0.095, 0.19, 10), dark, 0, 0, 0, 0, 0, Math.PI / 2);
    // белая полоса на рукаве
    b.add(box(0.19, 0.04, 0.21), stdMat(WHITE, 0.05, 0.6), 0, -0.3, 0);
    this.flush(b, g);
  }

  private buildLeg(g: THREE.Group): void {
    const b = new GeoBatch();
    const pants = stdMat(PANTS, 0.05, 0.7);
    const shoe = stdMat(SHOE, 0.1, 0.6);
    const sole = stdMat(WHITE, 0.05, 0.6);
    b.add(box(0.22, 0.71, 0.24), pants, 0, -0.355, 0);
    b.add(box(0.24, 0.18, 0.32), shoe, 0, -0.80, 0.04);
    b.add(box(0.25, 0.05, 0.34), sole, 0, -0.87, 0.04);
    b.add(box(0.23, 0.05, 0.25), stdMat(0x2b3452, 0.05, 0.7), 0, -0.57, 0);
    this.flush(b, g);
  }

  /**
   * Анимация.
   * @param dt        секунды кадра
   * @param speedRatio 0..1 — доля от макс. скорости бега
   * @param grounded  стоит ли на земле
   * @param vy        вертикальная скорость (м/с)
   */
  update(dt: number, speedRatio: number, grounded: boolean, vy: number): void {
    this.time += dt;
    const k = dt >= 1 ? 1 : 1 - Math.exp(-12 * dt);
    const moveTarget = speedRatio < 0 ? 0 : speedRatio > 1 ? 1 : speedRatio;
    this.move += (moveTarget - this.move) * k;
    this.air += ((grounded ? 0 : 1) - this.air) * k;

    const mv = this.move;
    const air = this.air;
    // темп шага растёт со скоростью
    this.phase += dt * (5 + mv * 8);
    const sw = Math.sin(this.phase) * mv;
    const breathe = Math.sin(this.time * 2.2);

    // ноги: шаг на земле, подогнутые в воздухе
    const legSwing = sw * 1.0 * (1 - air);
    const tuck = air * (vy > 0 ? 0.35 : 0.7);
    this.legL.rotation.x = legSwing - tuck;
    this.legR.rotation.x = -legSwing + tuck * 0.4;

    // руки: мах на земле, вверх в воздухе, лёгкое покачивание в idle
    const idleArm = (1 - mv) * (1 - air) * breathe * 0.05;
    const airUp = -2.5 + (vy < 0 ? Math.min(1, -vy / 14) * 0.5 : 0);
    const armSwing = -sw * 0.95 * (1 - air) + idleArm;
    this.armL.rotation.x = armSwing * (1 - air) + airUp * air;
    this.armR.rotation.x = -armSwing * (1 - air) + airUp * air;
    this.armL.rotation.z = -0.06 - air * 0.35 - (1 - mv) * 0.03;
    this.armR.rotation.z = 0.06 + air * 0.35 + (1 - mv) * 0.03;

    // корпус: наклон вперёд при беге, покачивание, дыхание
    this.body.rotation.x = mv * 0.2 * (1 - air) + air * (vy > 0 ? -0.08 : 0.1);
    this.body.rotation.z = Math.cos(this.phase) * 0.04 * mv;
    this.body.position.y = HIP_Y + Math.abs(Math.sin(this.phase)) * 0.07 * mv * (1 - air) + breathe * 0.012 * (1 - mv);
    this.torso.scale.y = 1 + breathe * 0.012 * (1 - mv);
    this.head.rotation.x = -mv * 0.1 * (1 - air);
    this.head.rotation.y = Math.sin(this.time * 0.7) * 0.12 * (1 - mv);
  }

  /** Тени: включить/выключить для всех мешей аватара. */
  setShadows(on: boolean): void {
    for (const m of this.meshes) m.castShadow = on;
  }

  dispose(): void {
    disposeGeometries(this.root);
    this.meshes.length = 0;
    this.root.removeFromParent();
  }
}

function white(): THREE.MeshStandardNodeMaterial {
  return stdMat(WHITE, 0.05, 0.6);
}

export const PLAYER_HEIGHT = 2.4;
export const PLAYER_RADIUS = 0.46;
