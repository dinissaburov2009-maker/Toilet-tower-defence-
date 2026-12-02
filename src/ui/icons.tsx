/** Векторные иконки кнопок HUD (без эмодзи и внешних файлов). Цвет — currentColor / белый с чёрной обводкой. */

const SW = { stroke: '#0a0a1a', strokeWidth: 3.2, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;

export function IconUnits() {
  return (
    <svg viewBox="0 0 48 48" className="cx-ico" aria-hidden="true">
      <circle cx="24" cy="14" r="8" fill="#fff" {...SW} />
      <path d="M8 42c0-10 7-16 16-16s16 6 16 16z" fill="#fff" {...SW} />
      <circle cx="39" cy="12" r="5" fill="#ffd54a" {...SW} />
    </svg>
  );
}

export function IconShop() {
  return (
    <svg viewBox="0 0 48 48" className="cx-ico" aria-hidden="true">
      <path d="M8 18h32l-3 24H11z" fill="#fff" {...SW} />
      <path d="M16 18c0-8 4-12 8-12s8 4 8 12" fill="none" {...SW} />
      <path d="M19 28l5 5 8-9" fill="none" stroke="#2fbf4a" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconTrading() {
  return (
    <svg viewBox="0 0 48 48" className="cx-ico" aria-hidden="true">
      <path d="M6 16h26v-7l12 11-12 11v-7H6z" fill="#fff" {...SW} />
      <path d="M42 34H16v-7L4 38l12 11v-7h26z" fill="#ffd54a" transform="translate(0 -6)" {...SW} />
    </svg>
  );
}

export function IconQuests() {
  return (
    <svg viewBox="0 0 48 48" className="cx-ico" aria-hidden="true">
      <rect x="9" y="5" width="30" height="38" rx="5" fill="#fff" {...SW} />
      <path d="M16 15h16M16 23h16M16 31h9" fill="none" {...SW} />
      <circle cx="35" cy="35" r="8" fill="#ffd54a" {...SW} />
      <path d="M31.5 35l2.5 2.5 4.5-5" fill="none" {...SW} />
    </svg>
  );
}

export function IconGear() {
  return (
    <svg viewBox="0 0 48 48" className="cx-ico" aria-hidden="true">
      <path
        d="M21 4h6l1.3 5.2 4.1 1.7 4.6-2.8 4.2 4.2-2.8 4.6 1.7 4.1L44 22v6l-5.2 1.3-1.7 4.1 2.8 4.6-4.2 4.2-4.6-2.8-4.1 1.7L27 44h-6l-1.3-5.2-4.1-1.7-4.6 2.8-4.2-4.2 2.8-4.6-1.7-4.1L4 28v-6l5.2-1.3 1.7-4.1-2.8-4.6 4.2-4.2 4.6 2.8 4.1-1.7z"
        fill="#fff"
        {...SW}
      />
      <circle cx="24" cy="25" r="7" fill="#9aa7b8" {...SW} />
    </svg>
  );
}

export function IconScroll() {
  return (
    <svg viewBox="0 0 48 48" className="cx-ico" aria-hidden="true">
      <path d="M12 6h24a4 4 0 0 1 4 4v28a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V10a4 4 0 0 1 4-4z" fill="#fff" {...SW} />
      <path d="M15 16h18M15 24h18M15 32h11" fill="none" {...SW} />
    </svg>
  );
}

export function IconGlobe() {
  return (
    <svg viewBox="0 0 48 48" className="cx-ico" aria-hidden="true">
      <circle cx="24" cy="24" r="18" fill="#7fd4ff" {...SW} />
      <path d="M24 6c-8 6-8 30 0 36M24 6c8 6 8 30 0 36M6 24h36" fill="none" {...SW} />
    </svg>
  );
}
