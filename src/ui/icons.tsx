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
        fill="#ffffff"
        stroke="#c9d0dc"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <circle cx="24" cy="25" r="7.5" fill="#2a3042" />
      <circle cx="24" cy="25" r="7.5" fill="none" stroke="#5a6480" strokeWidth="1" />
    </svg>
  );
}

export function IconScroll() {
  return (
    <svg viewBox="0 0 48 48" className="cx-ico" aria-hidden="true">
      <path d="M13 8h22a3 3 0 0 1 3 3v26a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3V11a3 3 0 0 1 3-3z" fill="#f6e6bd" stroke="#a98a52" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M13 8c-3.3 0-5 1.8-5 4s1.7 4 5 4h5V8z" fill="#e6cf96" stroke="#a98a52" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M35 40c3.3 0 5-1.8 5-4s-1.7-4-5-4h-5v8z" fill="#e6cf96" stroke="#a98a52" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M18 20h16M18 26h16M18 32h9" fill="none" stroke="#b79a5c" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function IconGlobe() {
  return (
    <svg viewBox="0 0 48 48" className="cx-ico" aria-hidden="true">
      <defs>
        <radialGradient id="ig-ocean" cx="0.38" cy="0.3" r="0.85">
          <stop offset="0" stopColor="#9ff0ff" />
          <stop offset="0.55" stopColor="#35c4f0" />
          <stop offset="1" stopColor="#1a8fcb" />
        </radialGradient>
      </defs>
      <circle cx="24" cy="24" r="19" fill="url(#ig-ocean)" stroke="#12739f" strokeWidth="1.2" />
      <path d="M12 16c3-4 8-5 11-3 2 1 1 4-1 5-3 1-3 4-6 5-3 1-6-3-4-7z" fill="#5fdc7a" />
      <path d="M27 26c3-2 8-1 10 2 1 3-2 8-6 9-3 1-4-2-4-5 0-2 0-4 0-6z" fill="#5fdc7a" />
      <path d="M13 10a16 16 0 0 1 11-4" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}
