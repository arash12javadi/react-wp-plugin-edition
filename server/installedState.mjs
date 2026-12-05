/**
 * Whether a database already holds an installed React-WP site, read over a direct `pg` connection.
 *
 * Two statements on purpose. Postgres resolves every table name when it parses a statement, before any
 * `case`/`to_regclass` guard runs, so `case when to_regclass('public.options') is null then false else
 * exists (select … from public.options …) end` fails with `relation "public.options" does not exist`
 * (42P01) on exactly the database it was written for: an empty one. That error made a one-click site's
 * First-Run check answer "not needed" and left it on the recovery screen with no tables, and made the
 * Setup Wizard's install lock throw on a brand-new project. So: first ask which tables exist, then read
 * only those.
 *
 * @param {{ query(text: string): Promise<{ rows?: Array<Record<string, unknown>> }> }} client
 * @returns {Promise<{ installed: boolean, hasAdmin: boolean }>}
 */
export async function readInstalledState(client) {
  const tables = await client.query(
    `select to_regclass('public.options') is not null as has_options,
            to_regclass('public.profiles') is not null as has_profiles`,
  );
  const present = tables.rows?.[0] || {};
  let installed = false;
  let hasAdmin = false;
  if (present.has_options === true) {
    const answer = await client.query(
      `select exists (select 1 from public.options where option_name = 'installed' and option_value = 'true') as installed`,
    );
    installed = answer.rows?.[0]?.installed === true;
  }
  if (present.has_profiles === true) {
    const answer = await client.query(
      `select exists (select 1 from public.profiles where role in ('administrator', 'super_admin')) as has_admin`,
    );
    hasAdmin = answer.rows?.[0]?.has_admin === true;
  }
  return { installed, hasAdmin };
}
