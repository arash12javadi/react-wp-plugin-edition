/**
 * Static pages, in the browser (the server half is `server/staticPages.mjs`; the RWP Static Pages plugin
 * takes the snapshots).
 *
 * A static page's HTML already holds the page, in `#rwp-static`, and the app boots into a hidden `#root`
 * behind it. When the app's first screen is ready (`finishStaticSplash`, the moment the loading screen
 * would fade out) and has stopped changing for a moment, `revealStaticSnapshot` swaps the two: the app's
 * own copy of the page appears in the same place, with its live parts filled in, and the snapshot is
 * removed. On any other page this is a no-op.
 *
 * `isStaticCapture` is the other direction: the plugin loads a page in a hidden frame with
 * `?rwp_static_capture=1` to take its snapshot, and that page must render as an anonymous visitor would
 * see it. The database client then starts without the stored session (`src/lib/db/adapters/supabase.ts`,
 * `src/lib/auth/token.ts`), so nothing the administrator alone can see ends up in a page every visitor gets.
 * The flag only ever takes a session away; it cannot grant anything.
 */

const DONE_CLASS = 'rwp-static-done';
const QUIET_MS = 300;
const MAX_WAIT_MS = 4000;

let scheduled = false;

/** True on a static page whose snapshot is still showing. */
export function staticSnapshotShowing(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  return root.hasAttribute('data-rwp-static')
    && !root.classList.contains('rwp-static-off')
    && !root.classList.contains(DONE_CLASS);
}

/**
 * The snapshot's stylesheet holds only the rules used when it was taken, and comes after the app's own:
 * left in place it overrides them (an open menu stays hidden, an edited theme looks unchanged).
 */
const dropSnapshotCss = () => document.getElementById('rwp-static-page-css')?.remove();

const swap = () => {
  document.documentElement.classList.add(DONE_CLASS);
  document.getElementById('rwp-static')?.remove();
  dropSnapshotCss();
};

/**
 * Hands the page over from the snapshot to the app, once the app's root has content and has been quiet
 * for a moment (a builder page's layout and images arrive just after the first screen). Never waits more
 * than a few seconds: a page that keeps changing is still better shown live than as an old picture.
 */
export function revealStaticSnapshot(): void {
  if (scheduled) return;
  if (!staticSnapshotShowing()) {
    // A visitor who never saw the snapshot (signed in, another language) still received its stylesheet.
    if (typeof document !== 'undefined') dropSnapshotCss();
    return;
  }
  scheduled = true;
  const root = document.getElementById('root');
  if (!root || typeof MutationObserver === 'undefined') {
    swap();
    return;
  }
  let quietTimer: number | undefined;
  const finish = () => {
    observer.disconnect();
    window.clearTimeout(quietTimer);
    window.clearTimeout(limitTimer);
    // Two frames, so the app's copy has been laid out before the snapshot leaves. A tab in the background
    // runs no frames, so a timer swaps too: whichever comes first, once.
    let swapped = false;
    const once = () => {
      if (swapped) return;
      swapped = true;
      swap();
    };
    requestAnimationFrame(() => requestAnimationFrame(once));
    window.setTimeout(once, 150);
  };
  const settle = () => {
    window.clearTimeout(quietTimer);
    quietTimer = window.setTimeout(() => {
      if (root.children.length) finish();
    }, QUIET_MS);
  };
  const observer = new MutationObserver(settle);
  observer.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
  const limitTimer = window.setTimeout(finish, MAX_WAIT_MS);
  settle();
}

/** The plugin's snapshot frame: render as an anonymous visitor (see the module comment). */
export function isStaticCapture(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('rwp_static_capture') === '1';
  } catch {
    return false;
  }
}
