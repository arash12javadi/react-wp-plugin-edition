/**
 * Types for `server/accountEmails.mjs` — account emails the site sends itself (Settings → Emails).
 * The implementation is plain ESM so `server.mjs` and the bundled Hono app run the identical routes.
 */
export interface AccountEmailRequestOptions {
  method: string;
  pathname: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: Record<string, unknown>;
  config?: {
    dbType?: string;
    supabaseUrl?: string;
    supabasePublishableKey?: string;
    databaseUrl?: string;
  };
  env?: Record<string, string | undefined>;
  readSetting?: (key: string) => Promise<unknown>;
  authorize?: (token: string) => Promise<{ ok: boolean; status?: number; error?: string }>;
  guard?: (form: string, ticket: string) => { status: number; body: Record<string, unknown>; headers?: Record<string, string> } | null;
  clientKey?: string;
  fetchImpl?: typeof fetch;
}

export function ownsAccountEmailPath(pathname: string): boolean;

export function siteOrigin(value: unknown): string;

export function resetAccountEmailThrottle(): void;

export function handleAccountEmailRequest(
  options: AccountEmailRequestOptions,
): Promise<{ status: number; body: Record<string, unknown>; headers?: Record<string, string> } | null>;
