import type { VercelRequest, VercelResponse } from '@vercel/node';
// Shared .mjs helpers, typed from their JSDoc and `server/integrationSettings.d.mts`; server.mjs and
// the Hono app run the same modules.
import { authorizeMediaDelete, deleteFromProvider } from '../server/media.mjs';
import { readMediaStorageSettings } from '../server/integrationSettings.mjs';
import { databaseUrlFrom, dbTypeNameFrom, supabasePublishableKeyFrom, supabaseUrlFrom } from '../src/lib/envNames.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabaseUrl = supabaseUrlFrom(process.env);
  const supabaseKey = supabasePublishableKeyFrom(process.env);
  if (!supabaseUrl || !supabaseKey) {
    return res.status(501).json({ error: 'Supabase environment variables are not configured on this deployment.' });
  }

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  // The provider id is read from the stored row, not the request body.
  const auth = await authorizeMediaDelete(supabaseUrl, supabaseKey, token, req.body?.id);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }

  // The provider's keys live in `system_settings.media_storage_config` — the row Settings → Integrations
  // writes — so they are read through whichever connection this deployment has (on Vercel,
  // `DATABASE_URL` or a service key).
  const media = await readMediaStorageSettings({
    databaseUrl: databaseUrlFrom(process.env) || process.env.DATABASE_URL,
    dbType: dbTypeNameFrom(process.env),
    supabaseUrl,
    supabaseKey,
    env: process.env,
  });

  const { provider, provider_file_id: providerFileId, url } = auth.item;
  const result = await deleteFromProvider(provider, providerFileId, url, media.credentials, { supabaseUrl, supabaseKey });
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error });
  }
  return res.status(200).json({ success: true, skipped: Boolean(result.skipped) });
}
