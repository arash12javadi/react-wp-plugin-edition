/**
 * Vite puts every `VITE_`-prefixed variable into the public JavaScript (the app reads `import.meta.env`
 * as a whole object, so all of them are inlined). A secret under such a name is downloadable by every
 * visitor. `vite.config.js` refuses to build when one is set; this is that rule, kept here so a test
 * and the build agree.
 */

/** `VITE_` names that are public by design even though they contain KEY or URL. */
const PUBLIC_NAMES = new Set([
  'VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_DB_TYPE',
  'VITE_VERCEL_DEPLOY_URL', 'VITE_RWP_REMOTE_LICENSE_URL', 'VITE_RECAPTCHA_SITE_KEY', 'VITE_TURNSTILE_SITE_KEY',
]);

const SECRET_WORDS = /SECRET|PASSWORD|PASSWD|PRIVATE|SERVICE_ROLE|SERVICE_KEY|DATABASE_URL|DB_URL|CONNECTION|JWT|TOKEN|API_KEY|ACCESS_KEY|WEBHOOK|SEAL|BOX_KEY/;

/** The `VITE_` variables in `env` whose names say they hold a secret. */
export function secretPublicEnvNames(env = {}) {
  return Object.keys(env)
    .filter((name) => name.startsWith('VITE_') && !PUBLIC_NAMES.has(name) && SECRET_WORDS.test(name) && String(env[name] ?? '').trim() !== '')
    .sort();
}

/** Throws with a sentence an owner can act on when a secret has a `VITE_` name. */
export function assertNoSecretPublicEnv(env = {}) {
  const names = secretPublicEnvNames(env);
  if (!names.length) return;
  throw new Error(
    `Refusing to build: ${names.join(', ')} ${names.length === 1 ? 'has' : 'have'} a VITE_ name, so Vite would put `
    + `${names.length === 1 ? 'its value' : 'their values'} into the public JavaScript every visitor downloads. `
    + `Rename without the VITE_ prefix (for example ${names[0].replace(/^VITE_/, '')}) in .env.local and in your host's `
    + 'environment settings, and rotate the value if a build with it was ever deployed.',
  );
}
