import { group } from './types';

/** Settings → Session & Security, Anti-bot & Verification, Rate limiting & Speed, SEO & Indexing (SecurityPanel.tsx). */
export const securityEntries = [
  ...group('security', 'Session lifetime', [
    {
      id: 'security.session-hours', label: 'Ordinary session',
      summary: 'How many hours someone stays signed in when they did not tick “Remember me”. After that they sign in again.',
      steps: ['Open Settings → Session & Security → Session lifetime.', 'Type a number of hours (1 to 8760).', 'Press Save security settings.'],
      tips: ['Shorter is safer on shared computers; longer is friendlier for clients who log in daily.', 'This policy is enforced by an HttpOnly cookie that no script on the page can read, on top of Supabase’s own token expiry.'],
      keywords: ['timeout', 'expire', 'logout automatically', 'stay logged in', 'session length', 'idle', 'hours'],
    },
    {
      id: 'security.remember-days', label: '“Remember me” session',
      summary: 'How many days someone stays signed in when they tick “Remember me” on the sign-in form.',
      steps: ['Open Settings → Session & Security → Session lifetime.', 'Type a number of days (1 to 365).', 'Press Save security settings.'],
      keywords: ['remember me', 'keep me signed in', 'stay logged in', 'days', 'long session'],
    },
    {
      id: 'security.samesite', label: 'Cookie SameSite policy',
      summary: 'Controls when the browser sends the session cookie along with requests that start on other websites. It protects against cross-site request forgery.',
      steps: ['Open Settings → Session & Security → Session lifetime.', 'Choose Lax, Strict or None. The line under the box explains the choice.', 'Press Save security settings.'],
      tips: ['Lax is the safe default for almost every site.', 'Strict is the tightest but can sign people out when they arrive from a link in an email.', 'Choose None only if the site is embedded in another site, and only on https.'],
      keywords: ['csrf', 'cross site', 'cookie', 'security', 'lax', 'strict', 'none', 'iframe'],
    },
  ]),
  ...group('security', 'Sign someone out everywhere', [
    {
      id: 'security.revoke', label: 'Sign this account out everywhere',
      summary: 'Ends every login of one person on every device. Use it when a phone or laptop is lost or an account may be compromised.',
      steps: ['Open Settings → Session & Security → Sign someone out everywhere.', 'Choose the account.', 'If the screen asks for it, enter the database password.', 'Press “Sign this account out everywhere”.'],
      tips: ['Devices are signed out at their next refresh. An access token already issued works until it expires, so shorten token lifetime in the Supabase dashboard if that matters.', 'The database password is only asked for when neither SUPABASE_DB_URL nor DATABASE_URL is set on the server. It is not stored.'],
      keywords: ['lost phone', 'hacked', 'compromised', 'kick out', 'revoke', 'log out all devices', 'force logout', 'refresh tokens', 'database password'],
    },
  ]),
  ...group('anti-bot', 'Honeypot', [
    {
      id: 'anti-bot.honeypot', label: 'Honeypot (invisible trap field)',
      summary: 'Adds an invisible field to public forms. Real people never see it; bots fill it in and are refused. Free, private and catches most form spam.',
      steps: ['Open Settings → Anti-bot & Verification → Honeypot.', 'Tick the box.', 'Press Save security settings.'],
      tips: ['A submission sent faster than a person could type is refused too, but only a filled trap flags the address.'],
      keywords: ['spam', 'stop spam', 'bots', 'trap', 'invisible field', 'form protection', 'fake signups'],
    },
    {
      id: 'anti-bot.flag-minutes', label: 'Keep a flagged address paused for',
      summary: 'How many minutes an address that filled the honeypot is blocked before it may try again.',
      steps: ['Open Settings → Anti-bot & Verification → Honeypot.', 'Type a number of minutes (1 to 10080).', 'Press Save security settings.'],
      tips: ['Flags live in the server’s memory and are cleared by a restart. Nothing about a visitor is written to the database.', 'Clear them early under Rate limiting & Speed → Live counters.'],
      keywords: ['block time', 'ban', 'pause', 'timeout', 'blocked ip', 'minutes'],
    },
  ]),
  ...group('anti-bot', 'CAPTCHA', [
    {
      id: 'anti-bot.provider', label: 'CAPTCHA provider',
      summary: 'Chooses the human check shown on protected forms: none, Cloudflare Turnstile or Google reCAPTCHA v3.',
      steps: ['Create a site at Cloudflare Turnstile or Google reCAPTCHA (choose v3) and copy its site key and secret key.', 'Open Settings → Anti-bot & Verification → CAPTCHA.', 'Choose the provider.', 'Fill in the site key and secret key, then press Save security settings.', 'Tick the forms to protect under “Which forms are checked”.'],
      tips: ['Turnstile is invisible to most visitors and does not use Google. reCAPTCHA v3 scores visitors silently.', 'Add your site’s domain to the provider’s allowed domains, or the check will fail.'],
      keywords: ['captcha', 'recaptcha', 'turnstile', 'cloudflare', 'google', 'bots', 'spam', 'stop spam', 'human verification', 'robot check'],
    },
    {
      id: 'anti-bot.site-key', label: 'Site key',
      summary: 'The public key of your CAPTCHA provider. It is rendered into the check on every protected form.',
      steps: ['Copy the site key from your Turnstile or reCAPTCHA dashboard.', 'Open Settings → Anti-bot & Verification → CAPTCHA.', 'Paste it into “Site key” and press Save security settings.'],
      tips: ['It is public by design; the secret key is the private half.', 'This box appears once a provider is chosen.'],
      keywords: ['captcha key', 'public key', 'turnstile', 'recaptcha', 'api key'],
    },
    {
      id: 'anti-bot.secret-key', label: 'Secret key',
      summary: 'The private key of your CAPTCHA provider, used by the server to check each answer.',
      steps: ['Copy the secret key from your CAPTCHA provider.', 'Open Settings → Anti-bot & Verification → CAPTCHA.', 'Paste it into “Secret key” and press Save security settings.'],
      tips: ['It is stored where no visitor can read it, never shown again after saving, and typing a new one replaces it.', 'Setting `ANTI_BOT_SECRET_KEY` in `.env.local` overrides this field.'],
      keywords: ['captcha secret', 'private key', 'api key', 'turnstile', 'recaptcha', 'env', 'password'],
    },
  ]),
  ...group('anti-bot', 'Which forms are checked', [
    {
      id: 'anti-bot.forms', label: 'Which forms are checked',
      summary: 'Pick the public forms that must pass the honeypot and CAPTCHA, such as sign-in, registration, comments, the chat and the page builder’s form widget.',
      steps: ['Open Settings → Anti-bot & Verification → Which forms are checked.', 'Tick each form to protect.', 'Press Save security settings and test the form while signed out.'],
      tips: ['Sign-in, registration and comments talk to Supabase directly, so their check runs in the browser; forms that post to this server are verified on the server and cannot be bypassed.'],
      keywords: ['login form', 'registration form', 'comment form', 'contact form', 'protect forms', 'spam comments'],
    },
  ]),
  ...group('performance', 'Rate limiting', [
    {
      id: 'performance.rate-limit', label: 'Enforce rate limits on every /api request',
      summary: 'Turns request limiting on or off. When on, an address or account that makes too many requests in a short window is told to wait.',
      steps: ['Open Settings → Rate limiting & Speed → Rate limiting.', 'Tick the box.', 'Check the window and the two ceilings below, then press Save security settings.'],
      tips: ['While off, nothing is counted; your numbers are kept and apply again when you switch it back on.', 'Page views and static files are never counted.'],
      keywords: ['throttle', 'ddos', 'brute force', 'flood', 'too many requests', '429', 'abuse protection', 'api limit'],
    },
    {
      id: 'performance.rate-window', label: 'Window',
      summary: 'The length, in minutes, of the period over which requests are counted.',
      steps: ['Open Settings → Rate limiting & Speed → Rate limiting.', 'Type a number of minutes (1 to 1440).', 'Press Save security settings.'],
      keywords: ['time window', 'minutes', 'rate limit period', 'throttle'],
    },
    {
      id: 'performance.rate-auth-max', label: 'Maximum attempts on authentication and admin endpoints',
      summary: 'How many sign-in checks, CAPTCHA checks, plugin installs, upload authorisations and site resets one address or account may make per window.',
      steps: ['Open Settings → Rate limiting & Speed → Rate limiting.', 'Type a number (0 to 100000).', 'Press Save security settings.'],
      tips: ['Keep it low (10 to 30) to slow password guessing.', '0 refuses every request in this tier.'],
      keywords: ['login attempts', 'brute force', 'password guessing', 'lockout', 'sign in limit', 'authentication'],
    },
    {
      id: 'performance.rate-api-max', label: 'Maximum requests on everything else under /api',
      summary: 'How many other API requests one address or account may make per window.',
      steps: ['Open Settings → Rate limiting & Speed → Rate limiting.', 'Type a number (0 to 1000000).', 'Press Save security settings.'],
      tips: ['Loading an admin screen makes several requests, so keep this well above the authentication ceiling.'],
      keywords: ['api limit', 'requests per minute', 'throttle', 'traffic', 'ceiling'],
    },
  ]),
  ...group('performance', 'Live counters', [
    {
      id: 'performance.counters', label: 'Reset the live counters / Clear the flagged addresses',
      summary: 'Two buttons that forget what the limiter is holding right now. Use them when someone is locked out by a mistyped password or a test left a flag behind.',
      steps: ['Open Settings → Rate limiting & Speed → Live counters.', 'Press “Reset the live counters” to give every address and account a fresh budget.', 'Press “Clear the flagged addresses” to let honeypot-flagged addresses back in.'],
      tips: ['Neither button changes your saved settings.', 'Counters live in the memory of the Node server; a static host has none.'],
      keywords: ['unblock', 'locked out', 'unban', 'reset limit', 'clear blocked', 'flagged'],
    },
  ]),
  ...group('performance', 'Page cache', [
    {
      id: 'performance.cache-enabled', label: 'Cache rendered pages in the server’s memory',
      summary: 'Keeps finished pages in memory so repeat visitors get them instantly. The biggest single speed-up for a busy public site.',
      steps: ['Open Settings → Rate limiting & Speed → Page cache.', 'Tick the box.', 'Press Save security settings.', 'Load a public page twice; the second load should be faster.'],
      tips: ['Only anonymous GET requests are cached, never a signed-in visitor, the admin, the page builder or a request with a query string.', 'The admin empties the cache after every content or settings save.'],
      keywords: ['speed', 'faster', 'performance', 'cache', 'slow site', 'optimize', 'load time', 'memory'],
    },
    {
      id: 'performance.cache-ttl', label: 'Fresh for',
      summary: 'How many seconds a cached page is served as it is before it is rebuilt.',
      steps: ['Open Settings → Rate limiting & Speed → Page cache.', 'Type a number of seconds (1 to 2592000).', 'Press Save security settings.'],
      tips: ['Saves purge the cache anyway, so this is a backstop: 300 to 3600 seconds suits most sites.'],
      keywords: ['cache lifetime', 'ttl', 'expire', 'seconds', 'freshness'],
    },
    {
      id: 'performance.cache-swr', label: 'Then serve stale while re-rendering, for',
      summary: 'After a page’s fresh time is over, the old copy is still served instantly while a new one is built in the background, for this many seconds.',
      steps: ['Open Settings → Rate limiting & Speed → Page cache.', 'Type a number of seconds (0 to 31536000).', 'Press Save security settings.'],
      tips: ['It means nobody waits for a rebuild. 0 disables it.'],
      keywords: ['stale while revalidate', 'swr', 'background refresh', 'cache grace'],
    },
    {
      id: 'performance.cache-static', label: 'Fingerprinted assets may be cached by browsers for',
      summary: 'How long browsers may keep your scripts, styles and images whose file names carry a content hash, before asking again.',
      steps: ['Open Settings → Rate limiting & Speed → Page cache.', 'Type a number of seconds (0 to 34560000; 31536000 is one year).', 'Press Save security settings.'],
      tips: ['Only files under /assets/ with a hash in the name are affected; everything else gets five minutes and a revalidation.', 'It is safe to set a year because a changed file gets a new name.'],
      keywords: ['browser cache', 'static files', 'max-age', 'cache-control', 'assets', 'immutable', 'expires header', 'caching headers'],
    },
    {
      id: 'performance.cache-auto-purge', label: 'Purge automatically when a page, post or setting is saved',
      summary: 'Empties the page cache every time you save content or settings, so visitors see your edit immediately.',
      steps: ['Open Settings → Rate limiting & Speed → Page cache.', 'Tick the box.', 'Press Save security settings.'],
      tips: ['If you turn it off, an edit is not visible until the “Fresh for” time runs out.', 'The “Purge the whole page cache” button always works, whatever this switch says.'],
      keywords: ['clear cache', 'invalidate', 'edit not showing', 'changes not visible', 'stale page', 'refresh'],
    },
    {
      id: 'performance.cache-purge', label: 'Purge the whole page cache',
      summary: 'A button that empties the page cache right now. Use it when a change does not show on the public site.',
      steps: ['Open Settings → Rate limiting & Speed → Page cache.', 'Press “Purge the whole page cache”.', 'Reload the public page.'],
      keywords: ['clear cache', 'flush', 'empty cache', 'edit not showing', 'old content', 'refresh site'],
    },
  ]),
  ...group('performance', 'Response compression', [
    {
      id: 'performance.compression', label: 'Compress HTML, JSON and JavaScript/CSS responses',
      summary: 'Shrinks text responses with Brotli or gzip, so pages download faster, especially on mobile connections.',
      steps: ['Open Settings → Rate limiting & Speed → Response compression.', 'Tick the box.', 'Press Save security settings.'],
      tips: ['Images, fonts and video are never compressed again, because that wastes CPU for no gain.', 'Safe to leave on.'],
      keywords: ['gzip', 'brotli', 'speed', 'bandwidth', 'smaller pages', 'performance', 'compress'],
    },
  ]),
  ...group('indexing', 'Sitemap', [
    {
      id: 'indexing.sitemap', label: 'Serve /sitemap.xml',
      summary: 'Publishes a sitemap listing your published pages, posts and categories so search engines find them.',
      steps: ['Open Settings → SEO & Indexing → Sitemap.', 'Tick the box and press Save security settings.', 'Press “Open the sitemap” to check it.', 'Submit the address `/sitemap.xml` in Google Search Console and Bing Webmaster Tools.'],
      tips: ['It contains exactly what a visitor can see; no draft can leak into it.', 'Pages marked “noindex” in the page editor are left out.'],
      keywords: ['search engine', 'google', 'seo', 'indexing', 'xml', 'crawl', 'search console', 'bing'],
    },
  ]),
  ...group('indexing', 'robots.txt', [
    {
      id: 'indexing.robots', label: 'robots.txt contents',
      summary: 'The instructions that tell search engine crawlers which parts of the site to skip. Leave it empty to use a safe generated default.',
      steps: ['Open Settings → SEO & Indexing → robots.txt.', 'Type your rules, for example `User-agent: *` and `Disallow: /private/`, or leave the box empty.', 'Press Save security settings.', 'Press “Open robots.txt” to check the result.'],
      tips: ['Empty means “serve the generated default” (admin, builder and API blocked), not an empty file.', 'A Sitemap line is added unless your text already has one.', 'robots.txt asks crawlers to stay away; it does not hide a page. Use “noindex” in the page editor for that.'],
      keywords: ['crawler', 'googlebot', 'block search engines', 'disallow', 'seo', 'hide from google', 'bots'],
    },
  ]),
];
