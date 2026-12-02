import { useEffect, useState } from 'react';
import { sound } from '../audio/SoundEngine';
import { getStorageAdapter } from '../store/storage';

/** Установка PWA: кнопка на Android/Chrome (beforeinstallprompt) и подсказка для iOS Safari. */

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'ttd_install_dismissed';

/** Событие приходит один раз при загрузке страницы — ловим его сразу, а не при открытии Настроек. */
let deferred: InstallPromptEvent | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
  });
}

function isStandalone(): boolean {
  try {
    const nav = navigator as Navigator & { standalone?: boolean };
    return window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches || nav.standalone === true;
  } catch {
    return false;
  }
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  const iPadOs = ua.includes('Macintosh') && navigator.maxTouchPoints > 1;
  return /iPad|iPhone|iPod/.test(ua) || iPadOs;
}

export function InstallCard() {
  const [evt, setEvt] = useState<InstallPromptEvent | null>(() => deferred);
  const [hidden, setHidden] = useState<boolean>(() => isStandalone() || getStorageAdapter().getItem(DISMISS_KEY) === '1');

  useEffect(() => {
    const onPrompt = (e: Event): void => {
      e.preventDefault();
      deferred = e as InstallPromptEvent;
      setEvt(deferred);
    };
    const onInstalled = (): void => {
      deferred = null;
      setEvt(null);
      setHidden(true);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const ios = isIos();
  if (hidden || (!evt && !ios)) return null;

  const dismiss = (): void => {
    sound.unlock();
    sound.play('ui');
    getStorageAdapter().setItem(DISMISS_KEY, '1');
    setHidden(true);
  };

  const install = async (): Promise<void> => {
    sound.unlock();
    sound.play('ui');
    if (!evt) return;
    try {
      await evt.prompt();
      const choice = await evt.userChoice;
      if (choice.outcome === 'accepted') setHidden(true);
    } catch {
      /* пользователь закрыл окно — оставляем карточку */
    }
    deferred = null;
    setEvt(null);
  };

  return (
    <div className="ic">
      <div className="ic-text">
        <b>Установить игру</b>
        {evt ? (
          <span>На главный экран: полноэкранный режим и запуск без браузера.</span>
        ) : (
          <span>Safari: «Поделиться» → «На экран Домой».</span>
        )}
      </div>
      {evt && (
        <button className="ic-btn" onClick={() => void install()}>
          Установить
        </button>
      )}
      <button className="ic-x" aria-label="Скрыть" onClick={dismiss}>
        ✕
      </button>
    </div>
  );
}
