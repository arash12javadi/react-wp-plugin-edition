/**
 * Connection strings for `pg` with the meaning their `sslmode` has everywhere else (libpq).
 *
 * `pg` merges a parsed connection string *over* the config it was given, so `sslmode=require` in the
 * URL replaces the `ssl: { rejectUnauthorized: false }` every caller here passes alongside it. And
 * `pg-connection-string` v2 reads `require` (and `prefer`) as `verify-full`: the certificate chain must
 * be trusted, which Supabase's pooler chain is not in Node, so the connection fails with
 * `self-signed certificate in certificate chain`. Vercel's Supabase integration writes exactly such URLs
 * (`POSTGRES_URL_NON_POOLING=…?sslmode=require`), which is how a one-click site could not even tell that
 * its database was empty and showed the recovery screen instead of First-Run Setup.
 *
 * `uselibpqcompat=true` asks `pg-connection-string` for libpq semantics: `require`/`prefer` encrypt the
 * connection without checking the certificate (what the callers' own `ssl` object already says), and an
 * explicit `verify-ca`/`verify-full` keeps verifying. Nothing is loosened beyond what the URL asks for.
 * A string that is not a URL (a socket path, a keyword/value list) is returned untouched.
 */
export function pgConnectionString(connectionString) {
  const value = typeof connectionString === 'string' ? connectionString.trim() : '';
  let url;
  try {
    url = new URL(value);
  } catch {
    return connectionString;
  }
  const mode = String(url.searchParams.get('sslmode') || '').toLowerCase();
  if (!['require', 'prefer'].includes(mode) || url.searchParams.has('uselibpqcompat')) return connectionString;
  url.searchParams.set('uselibpqcompat', 'true');
  return url.toString();
}
