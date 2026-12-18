/** Works out which "Add to Home Screen" steps to show on an iPhone or iPad, from the browser's user agent. */

export type IosBrowser = 'safari' | 'safari26' | 'chrome' | 'firefox' | 'edge' | 'other';

export function isIos(ua: string, platform = '', maxTouchPoints = 0): boolean {
  // iPadOS asks for desktop sites by default and reports itself as a Mac with a touch screen.
  return /iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

export function iosBrowser(ua: string): IosBrowser {
  if (/CriOS\//.test(ua)) return 'chrome';
  if (/FxiOS\//.test(ua)) return 'firefox';
  if (/EdgiOS\//.test(ua)) return 'edge';
  // In-app browsers (Google app, Facebook, Instagram, etc.) and other browsers can't add to the Home Screen reliably.
  if (/GSA\/|FBAN|FBAV|Instagram|Line\/|OPiOS|DuckDuckGo|Snapchat|Twitter|LinkedInApp/.test(ua)) return 'other';
  if (!/Safari\//.test(ua) || !/Version\//.test(ua)) return 'other';
  // iOS 26 froze the OS version in the user agent, but Safari's own version (Version/26.x) still moves.
  const v = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
  return v >= 26 ? 'safari26' : 'safari';
}

const SHARE_ICON =
  '<svg class="share-icon" aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg>';
const SHARE = `<strong>Share</strong> ${SHARE_ICON}`;
const ADD = '<strong>Add to Home Screen</strong>';

/** The hint's HTML for a browser. Only fixed strings, so it is safe to put in innerHTML. */
export function iosInstallSteps(browser: IosBrowser): string {
  switch (browser) {
    case 'safari26':
      return `Tap <strong>⋯</strong> next to the address bar, then ${SHARE}, then ${ADD} (scroll down if you don't see it). Keep <strong>Open as Web App</strong> on.`;
    case 'safari':
      return `Tap ${SHARE} in the toolbar, then ${ADD}.`;
    case 'chrome':
      return `Tap ${SHARE} in the address bar, then ${ADD}.`;
    case 'firefox':
    case 'edge':
      return `Open the browser menu, tap ${SHARE}, then ${ADD}.`;
    default:
      return `Open this page in <strong>Safari</strong>, then tap ${SHARE} and ${ADD}.`;
  }
}
