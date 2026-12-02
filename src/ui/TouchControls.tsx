import { useEffect, useRef } from 'react';

/**
 * Мобильное управление персонажем.
 *  - Слева снизу — виртуальный джойстик (свой pointerId): можно бежать одним пальцем
 *    и крутить камеру другим.
 *  - Справа снизу — крупная круглая кнопка прыжка (срабатывает на pointerdown).
 * Компонент не хранит позицию стика в React-состоянии: knob двигается через ref (без перерисовок).
 */

interface TouchControlsProps {
  /** x вправо, y вперёд (вверх на экране), длина <= 1. Вызывается на каждое движение и при отпускании (0, 0). */
  onMove: (x: number, y: number) => void;
  onJump: () => void;
  /** Скрыть элементы (например, когда открыта модалка). */
  hidden?: boolean;
}

const RADIUS = 52; // максимальное смещение knob от центра, px
const DEAD = 0.12;

export function TouchControls({ onMove, onJump, hidden = false }: TouchControlsProps) {
  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const pid = useRef(-1);
  const moveRef = useRef(onMove);
  moveRef.current = onMove;

  // при скрытии/размонтировании гарантированно отпускаем стик
  useEffect(() => {
    return () => moveRef.current(0, 0);
  }, []);
  useEffect(() => {
    if (hidden) {
      pid.current = -1;
      moveRef.current(0, 0);
      const k = knobRef.current;
      if (k) k.style.transform = 'translate(-50%, -50%)';
    }
  }, [hidden]);

  const apply = (clientX: number, clientY: number): void => {
    const base = baseRef.current;
    const knob = knobRef.current;
    if (!base || !knob) return;
    const r = base.getBoundingClientRect();
    let dx = clientX - (r.left + r.width / 2);
    let dy = clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy);
    if (d > RADIUS) {
      dx = (dx / d) * RADIUS;
      dy = (dy / d) * RADIUS;
    }
    knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    let x = dx / RADIUS;
    let y = -dy / RADIUS;
    const m = Math.hypot(x, y);
    if (m < DEAD) {
      x = 0;
      y = 0;
    } else {
      // плавная кривая: мягкий старт, полный ход у края
      const k = (m - DEAD) / (1 - DEAD);
      const s = (k * k * (3 - 2 * k)) / m;
      x *= s;
      y *= s;
    }
    moveRef.current(x, y);
  };

  const release = (): void => {
    pid.current = -1;
    const knob = knobRef.current;
    if (knob) knob.style.transform = 'translate(-50%, -50%)';
    moveRef.current(0, 0);
  };

  return (
    <div className={`tc ${hidden ? 'tc-hidden' : ''}`}>
      <div
        className="tc-stick"
        ref={baseRef}
        onPointerDown={(e) => {
          if (pid.current !== -1) return;
          pid.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* ignore */
          }
          apply(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.pointerId === pid.current) apply(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (e.pointerId === pid.current) release();
        }}
        onPointerCancel={(e) => {
          if (e.pointerId === pid.current) release();
        }}
        onLostPointerCapture={(e) => {
          if (e.pointerId === pid.current) release();
        }}
      >
        <div className="tc-knob" ref={knobRef} />
      </div>

      <button
        type="button"
        className="tc-jump"
        aria-label="Прыжок"
        onPointerDown={(e) => {
          e.preventDefault();
          onJump();
        }}
      >
        ↑
      </button>
    </div>
  );
}
