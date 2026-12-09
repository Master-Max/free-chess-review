/** Installable-app support: registers the service worker and offers an install button (or an iOS hint). */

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

  // iOS Safari has no install prompt, so show a dismissible "Add to Home Screen" hint instead.
  if (isIosSafari() && localStorage.getItem(IOS_HINT_KEY) !== '1') {
    const hint = document.querySelector<HTMLElement>('#ios-install')!;
    hint.hidden = false;
    document.querySelector('#ios-install-close')!.addEventListener('click', () => {
      hint.hidden = true;
      localStorage.setItem(IOS_HINT_KEY, '1');
    });
  }
}

function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // Other iOS browsers (Chrome, Firefox, Edge…) add their own tag; only Safari's Share menu has "Add to Home Screen" for sure.
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
}
