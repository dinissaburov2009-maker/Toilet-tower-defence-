/**
 * Абстракция хранилища. Сейчас — localStorage (с запасным вариантом в памяти,
 * если браузер его запрещает, например приватный режим Safari).
 * Позже заменяется на REST/WebSocket-адаптер через setStorageAdapter().
 * Интерфейс синхронный, чтобы Zustand мог инициализироваться без await;
 * сетевой адаптер должен держать локальный кэш и синхронизироваться в фоне.
 */
export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

class LocalStorageAdapter implements StorageAdapter {
  private readonly mem = new Map<string, string>();

  getItem(key: string): string | null {
    try {
      const v = window.localStorage.getItem(key);
      if (v !== null) return v;
    } catch {
      /* localStorage недоступен — читаем из памяти */
    }
    return this.mem.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.mem.set(key, value);
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* переполнение или запрет — остаётся копия в памяти */
    }
  }

  removeItem(key: string): void {
    this.mem.delete(key);
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

let adapter: StorageAdapter = new LocalStorageAdapter();

export function setStorageAdapter(next: StorageAdapter): void {
  adapter = next;
}

export function getStorageAdapter(): StorageAdapter {
  return adapter;
}

/** Читает JSON; при отсутствии или порче данных возвращает null. */
export function loadJSON<T>(key: string): T | null {
  const raw = adapter.getItem(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function saveJSON(key: string, value: unknown): void {
  adapter.setItem(key, JSON.stringify(value));
}
