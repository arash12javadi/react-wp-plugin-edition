/**
 * Options that hold addresses or other details a visitor must not read. `options` is otherwise
 * world-readable (the public site needs its title, menus and settings), so these names are the
 * exceptions: only a role with `manage_options` reads them, and servers read them with their own key.
 *
 * Kept in step by hand with `public.rwp_private_option()` in `supabase/schema.sql` (SQL cannot import
 * this file). `src/server/rowRules.ts` applies the same list on the universal engine.
 */
export const PRIVATE_OPTION_NAMES = Object.freeze([
  'admin_email',
  'rwp_account_emails_recipients',
  'shop_admin_recipients',
  'shop_stock_recipients',
]);

export const isPrivateOption = (name) => PRIVATE_OPTION_NAMES.includes(String(name ?? ''));
