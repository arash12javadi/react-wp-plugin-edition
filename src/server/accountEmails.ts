/**
 * Settings → Emails on the universal engine: the account-email routes of `server/accountEmails.mjs`,
 * mounted at the paths that module owns. The logic lives there once; this file only supplies what the
 * engine knows — its config, its `system_settings` reader and its capability check (shared with
 * Settings → Integrations through `integrationAccess`).
 *
 * The anti-bot check (`guard`) is the classic server's: the universal engine has no clearance tickets,
 * so here the per-address and per-connection throttles of the shared module stand alone, as Supabase's
 * own sign-up did before.
 */
import { createHash } from 'node:crypto';
import type { Hono, Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { handleAccountEmailRequest, ownsAccountEmailPath } from '../../server/accountEmails.mjs';
import { integrationAccess } from './integrations';

/** The caller's address as the platform reports it, hashed: only used to count requests. */
const clientKey = (c: Context): string => {
  const forwarded = String(c.req.header('x-forwarded-for') || c.req.header('x-real-ip') || '').split(',')[0].trim();
  return forwarded ? createHash('sha256').update(`rwp-account-emails:${forwarded}`).digest('hex').slice(0, 24) : '';
};

export function registerAccountEmailRoutes(app: Hono): void {
  app.all('/api/account/*', async (c) => {
    const { pathname } = new URL(c.req.url);
    if (!ownsAccountEmailPath(pathname)) {
      return c.json({ success: false, ok: false, error: `No API endpoint at ${pathname}.` }, 404);
    }
    const access = await integrationAccess();
    const result = await handleAccountEmailRequest({
      method: c.req.method,
      pathname,
      headers: c.req.header() ?? {},
      body: c.req.method === 'POST' ? ((await c.req.json().catch(() => ({}))) as Record<string, unknown>) : {},
      config: access.config as { dbType?: string; supabaseUrl?: string; supabasePublishableKey?: string; databaseUrl?: string },
      env: access.env,
      readSetting: access.readSetting,
      authorize: access.authorize,
      clientKey: clientKey(c),
    });
    if (!result) {
      return c.json({ success: false, ok: false, error: `That method is not supported at ${pathname}.` }, 405);
    }
    for (const [name, value] of Object.entries(result.headers || {})) c.header(name, value);
    return c.json(result.body ?? {}, result.status as ContentfulStatusCode);
  });
}
