// Отладка на телефоне без ПК: eruda по ?debug=1 или по переключателю в Настройках.
import { getStorageAdapter } from './store/storage';

const LS_KEY = 'ttd_eruda';

interface ErudaLike {
  init(): void;
  destroy(): void;
}

let eruda: ErudaLike | null = null;

export function isErudaWanted(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('debug');
    return q === '1' || getStorageAdapter().getItem(LS_KEY) === '1';
  } catch {
    return false;
  }
}

export async function setEruda(enabled: boolean): Promise<void> {
  getStorageAdapter().setItem(LS_KEY, enabled ? '1' : '0');
  if (enabled && !eruda) {
    // @ts-ignore — типы eruda опциональны
    const mod: { default: ErudaLike } = await import('eruda');
    eruda = mod.default;
    eruda.init();
  } else if (!enabled && eruda) {
    eruda.destroy();
    eruda = null;
  }
}

export function initDebug(): void {
  if (isErudaWanted()) void setEruda(true);
}
