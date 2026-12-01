/**
 * The response headers every page and API answer carries, on `npm start` (server.mjs), the universal
 * Node server (src/server/adapters/node.ts) and Vercel (the same values are written into vercel.json's
 * `headers`; tests/securityHeaders.test.mjs keeps the two in step).
 *
 * Deliberately not a full Content-Security-Policy for scripts: plugins, the tracking scripts an owner adds
 * and the page builder's Custom HTML all load code from wherever they choose, and a policy that blocks them
 * would be switched off. What is here costs nothing and stops real attacks: the admin cannot be framed by
 * another site (clickjacking), the browser never guesses a file's type, `<base>` and plugins (`<object>`)
 * cannot be injected, referrers stop at the origin, and HTTPS sticks once a visitor has used it.
 *
 * `RWP_FRAME_ANCESTORS` (space-separated origins) lets other sites frame this one when that is wanted.
 */
const frameAncestors = (env = process.env) => {
  const extra = String(env.RWP_FRAME_ANCESTORS || '').split(/\s+/).filter((origin) => /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin));
  return ["'self'", ...extra].join(' ');
};

export function securityHeaders({ secure = false, env = process.env } = {}) {
  const ancestors = frameAncestors(env);
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // X-Frame-Options only knows SAMEORIGIN/DENY; frame-ancestors is what modern browsers follow.
    ...(ancestors === "'self'" ? { 'X-Frame-Options': 'SAMEORIGIN' } : {}),
    'Content-Security-Policy': `frame-ancestors ${ancestors}; base-uri 'self'; object-src 'none'`,
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), interest-cohort=()',
    ...(secure ? { 'Strict-Transport-Security': 'max-age=15552000' } : {}),
  };
}
