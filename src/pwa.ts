/** Installable-app support: registers the service worker and offers an install button (or an iOS hint). */

import { iosBrowser, iosInstallSteps, isIos } from './ios-install';

const IOS_HINT_KEY = 'iosInstallHintDismissed';

export function setupPwa(demo: boolean) {
  if (demo || !import.meta.env.PROD) return; // no service worker in dev or in the claude.ai demo
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
        /* offline support is optional; the app works without it */
      });
    });
  }

  const standalone =
    window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  if (standalone) return;

  // Chrome, Edge and Android: hold the browser's install prompt and show our own button for it.
  const installBtn = document.querySelector<HTMLButtonElement>('#install-btn')!;
  let deferred: (Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }) | null = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as typeof deferred;
    installBtn.hidden = false;
  });
  installBtn.addEventListener('click', async () => {
    if (!deferred) return;
    const prompt = deferred;
    deferred = null;
    await prompt.prompt();
    await prompt.userChoice;
    installBtn.hidden = true;
  });
  window.addEventListener('appinstalled', () => (installBtn.hidden = true));

  // iOS has no install prompt, so show "Add to Home Screen" steps for the browser in use.
  // The banner can be dismissed; the "Install app" button brings it back.
  if (isIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)) {
    const hint = document.querySelector<HTMLElement>('#ios-install')!;
    document.querySelector('#ios-install-steps')!.innerHTML = iosInstallSteps(iosBrowser(navigator.userAgent));
    hint.hidden = localStorage.getItem(IOS_HINT_KEY) === '1';
    installBtn.hidden = false;
    installBtn.addEventListener('click', () => {
      if (deferred) return;
      hint.hidden = !hint.hidden;
      if (!hint.hidden) localStorage.removeItem(IOS_HINT_KEY);
    });
    document.querySelector('#ios-install-close')!.addEventListener('click', () => {
      hint.hidden = true;
      localStorage.setItem(IOS_HINT_KEY, '1');
    });
  }
}
