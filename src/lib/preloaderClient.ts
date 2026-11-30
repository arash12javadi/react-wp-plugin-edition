/**
 * The browser half of Settings → Loading Screen: which settings apply to this page, keeping this
 * browser's copy current, and saving them. The settings themselves are `src/lib/preloader.js`.
 *
 * The overlay is painted by `index.html` before this bundle runs, from (in order) what the server wrote
 * into the page, this browser's last copy, and what the build baked in. `syncPreloader()` runs once per
 * boot and brings this browser's copy up to date — from the page when the server wrote one (no request),
 * otherwise from the `rwp_preloader` option — and applies it at once while the overlay is still up, so a
 * change shows on the very next load even on a host that serves `index.html` as a static file.
 */
import { getOption, updateOption } from './db';
import {
  normalizePreloaderSettings, PRELOADER_CACHE_KEY, PRELOADER_OPTION,
} from './preloader.js';
import { purgePageCacheQuietly } from './security';

export type PreloaderSettings = ReturnType<typeof normalizePreloaderSettings>;

type PreloaderWindow = Window & {
  __RWP_PRELOADER__?: unknown;
  __RWP_PRELOADER_BUILD__?: unknown;
  __rwpApplyPreloader?: (element: HTMLElement | null, settings?: unknown) => void;
};

const win = (): PreloaderWindow | null => (typeof window === 'undefined' ? null : window as PreloaderWindow);

const readCache = (): unknown => {
  try {
    return JSON.parse(window.localStorage.getItem(PRELOADER_CACHE_KEY) || 'null');
  } catch {
    return null;
  }
};

/** The settings this page is showing, by the same precedence as the script in `index.html`. */
export function currentPreloader(): PreloaderSettings {
  const w = win();
  return normalizePreloaderSettings((w && (w.__RWP_PRELOADER__ || readCache() || w.__RWP_PRELOADER_BUILD__)) || {});
}

/** Stores the settings for the next first paint and applies them to the overlay if it is still up. */
export function rememberPreloader(settings: PreloaderSettings): void {
  const w = win();
  if (!w) return;
  try {
    w.localStorage.setItem(PRELOADER_CACHE_KEY, JSON.stringify(settings));
  } catch {
    // Private windows and blocked storage: the server or the build still carries the settings.
  }
  const overlay = document.getElementById('rwp-boot');
  if (overlay && overlay.dataset.state !== 'done') w.__rwpApplyPreloader?.(overlay, settings);
}

let synced = false;

/** Once per page load, never blocking and never throwing. */
export function syncPreloader(): void {
  if (synced) return;
  synced = true;
  const w = win();
  if (!w) return;
  if (w.__RWP_PRELOADER__) {
    rememberPreloader(normalizePreloaderSettings(w.__RWP_PRELOADER__));
    return;
  }
  void getOption<unknown>(PRELOADER_OPTION, null)
    .then((value) => rememberPreloader(normalizePreloaderSettings(value || {})))
    .catch(() => undefined);
}

export const loadPreloaderSettings = async (): Promise<PreloaderSettings> =>
  normalizePreloaderSettings((await getOption<unknown>(PRELOADER_OPTION, null)) || {});

export const savePreloaderSettings = async (settings: PreloaderSettings): Promise<void> => {
  const normalized = normalizePreloaderSettings(settings);
  const saved = await updateOption(PRELOADER_OPTION, JSON.stringify(normalized));
  if (!saved) throw new Error('The loading screen could not be saved. Check that your role can manage settings.');
  rememberPreloader(normalized);
  // The server writes the settings into every page it caches.
  await purgePageCacheQuietly();
};
