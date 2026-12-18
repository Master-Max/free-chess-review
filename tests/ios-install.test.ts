import { describe, expect, it } from 'vitest';
import { iosBrowser, iosInstallSteps, isIos } from '../src/ios-install';

const SAFARI_18 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const SAFARI_26 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1';
const FIREFOX =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/146.0 Mobile/15E148 Safari/605.1.15';
const GOOGLE_APP =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/390.0.0 Mobile/15E148 Safari/604.1';
const INSTAGRAM =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0.0';
const IPAD_DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';

describe('iOS install hint', () => {
  it('detects iPhones and iPads that ask for desktop sites', () => {
    expect(isIos(SAFARI_18)).toBe(true);
    expect(isIos(IPAD_DESKTOP, 'MacIntel', 5)).toBe(true);
    expect(isIos(IPAD_DESKTOP, 'MacIntel', 0)).toBe(false);
  });

  it('picks the browser', () => {
    expect(iosBrowser(SAFARI_18)).toBe('safari');
    expect(iosBrowser(SAFARI_26)).toBe('safari26');
    expect(iosBrowser(CHROME)).toBe('chrome');
    expect(iosBrowser(FIREFOX)).toBe('firefox');
    expect(iosBrowser(GOOGLE_APP)).toBe('other');
    expect(iosBrowser(INSTAGRAM)).toBe('other');
  });

  it('gives steps for each browser', () => {
    expect(iosInstallSteps('safari26')).toContain('⋯');
    expect(iosInstallSteps('safari')).toContain('Add to Home Screen');
    expect(iosInstallSteps('chrome')).toContain('address bar');
    expect(iosInstallSteps('other')).toContain('Safari');
  });
});
