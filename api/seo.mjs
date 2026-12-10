// /robots.txt and /sitemap.xml on Vercel: vercel.json rewrites them here as ?file=robots|sitemap.
import { seoFile, seoOrigin } from '../server/vercelSeo.mjs';
import { supabasePublishableKeyFrom, supabaseUrlFrom } from '../src/lib/envNames.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const supabaseUrl = supabaseUrlFrom(process.env);
  const supabasePublishableKey = supabasePublishableKeyFrom(process.env);
  const result = await seoFile(String(req.query?.file || ''), {
    config: supabaseUrl && supabasePublishableKey ? { dbType: 'supabase', supabaseUrl, supabasePublishableKey } : null,
    origin: seoOrigin(process.env, req.headers),
  });
  res.writeHead(result.status, { 'Content-Type': result.type, 'Cache-Control': result.cache });
  res.end(result.body);
}
