import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import styles from './FirstRunSetup.module.css';

/**
 * First-Run Setup: the first screen of a site launched with `[react_wp_auto_installer]`.
 *
 * Vercel already gave this site its database (the Supabase Marketplace integration). The setup link react-wp.com
 * made carries everything else: the administrator's email and the site title in the signed claim
 * (`?rwp_claim=…`, checked by `POST /api/first-run`, `src/server/firstRun.ts`), and the administrator's password in
 * the # fragment (`#rwp_pw=…`: a fragment is never sent to any server, so the password only ever goes to this site).
 * With all three the site sets itself up the moment the link opens and shows the sign-in details at the end.
 * Without a password in the link (a reload that lost it, or a failed attempt) the form asks for it.
 *
 * The claim and the password are moved out of the address bar into `sessionStorage` on arrival, so they are not
 * left in the history or sent onwards as a referrer. Without a claim the screen says where to get one.
 *
 * The last screen shows, once, everything the owner needs to keep: the sign-in, the database and Supabase
 * details (never the database password), and the keys this site generated for Vercel. The server keeps no
 * copy of those keys.
 */

const CLAIM_KEY = 'rwp_first_run_claim';
const PASSWORD_KEY = 'rwp_first_run_pw';
const MIN_PASSWORD = 12;

interface Result {
  keysEmailed?: boolean;
  admin: { email: string; role: string };
  site: { url: string; title: string; adminUrl: string };
  supabase: { url: string; dashboard: string };
  database: { host: string; port: string; database: string; user: string } | null;
  generated: Record<string, string>;
  canonical: Array<{ name: string; value: string; from: string }>;
  central: string;
  githubApp: string;
}

/** The claim from the address bar (moved to this tab's storage), or the one stored on an earlier load. */
function takeClaim(): string {
  try {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get('rwp_claim') || '';
    if (fromUrl) {
      window.sessionStorage.setItem(CLAIM_KEY, fromUrl);
      url.searchParams.delete('rwp_claim');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      return fromUrl;
    }
    return window.sessionStorage.getItem(CLAIM_KEY) || '';
  } catch {
    return '';
  }
}

/** The password from the link's # fragment (moved to this tab's storage), or the one kept from an earlier load. */
function takePassword(): string {
  try {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const fromUrl = hash.get('rwp_pw') || '';
    if (fromUrl) {
      window.sessionStorage.setItem(PASSWORD_KEY, fromUrl);
      hash.delete('rwp_pw');
      const rest = hash.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ''}`);
      return fromUrl;
    }
    return window.sessionStorage.getItem(PASSWORD_KEY) || '';
  } catch {
    return '';
  }
}

/** A field of the claim (`email`, `title`), for display only — the server verifies the signature. */
function claimField(claim: string, name: 'email' | 'title'): string {
  try {
    const body = claim.slice(0, claim.lastIndexOf('.')).replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(window.atob(body + '='.repeat((4 - (body.length % 4)) % 4)), (char) => char.charCodeAt(0));
    const json = JSON.parse(new TextDecoder().decode(bytes));
    return typeof json?.[name] === 'string' ? json[name] : '';
  } catch {
    return '';
  }
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={styles.secondary}
      aria-label={`Copy ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function Row({ name, value, copy = true, secret = false }: { name: string; value: string; copy?: boolean; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  return (
    <li className={styles.row}>
      <span className={styles.key}>{name}</span>
      <span className={styles.value}>{shown ? value : '•'.repeat(Math.min(16, value.length || 8))}</span>
      <span>
        {secret ? (
          <button type="button" className={styles.secondary} onClick={() => setShown((now) => !now)}>{shown ? 'Hide' : 'Show'}</button>
        ) : null}{' '}
        {copy && value ? <CopyButton value={value} label={name} /> : null}
      </span>
    </li>
  );
}

/** Everything on the last screen as plain text, for the owner's password manager. */
function summaryText(result: Result, password: string): string {
  const lines = [
    `React-WP site: ${result.site.title}`,
    `Address: ${result.site.url}`,
    `Admin: ${result.site.adminUrl}`,
    `Administrator email: ${result.admin.email}`,
    `Administrator password: ${password}`,
    '',
    `Supabase project: ${result.supabase.url}`,
  ];
  if (result.database) lines.push(`Database: ${result.database.user}@${result.database.host}:${result.database.port}/${result.database.database} (password: in Vercel -> Storage -> your Supabase database)`);
  const generated = Object.entries(result.generated);
  if (generated.length) {
    lines.push('', 'Add to Vercel -> Settings -> Environment Variables (Production and Preview, Sensitive), then redeploy:');
    for (const [name, value] of generated) lines.push(`${name}=${value}`);
  }
  if (result.canonical.length) {
    lines.push('', 'Optional: canonical names for this project (Vercel -> Settings -> Environment Variables):');
    for (const row of result.canonical) lines.push(row.value ? `${row.name}=${row.value}` : `${row.name}= (copy the value of ${row.from})`);
  }
  if (result.central) lines.push('', `Updates and marketplace: ${result.central}`);
  if (result.githubApp) lines.push(`Connect GitHub: ${result.githubApp}`);
  return `${lines.join('\n')}\n`;
}

function Finished({ result, password }: { result: Result; password: string }) {
  const generated = Object.entries(result.generated);
  const download = () => {
    const blob = new Blob([summaryText(result, password)], { type: 'text/plain' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'react-wp-site-credentials.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  return (
    <>
      <h1 className={styles.title}>Your site is ready</h1>
      <p className={styles.lead}>{result.site.title} is installed and {result.admin.email} is its administrator.</p>
      <p className={styles.notice} role="note">
        <strong>Save everything on this page now.</strong> It is shown once: this site keeps no copy of the keys below.
        Storing and protecting these credentials is your responsibility. React-WP and the platform you launched from are
        not liable for loss or misuse of credentials you share, lose or store insecurely.
      </p>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>Sign in</h2>
        <ul className={styles.list}>
          <Row name="Admin address" value={result.site.adminUrl} />
          <Row name="Email" value={result.admin.email} />
          {password
            ? <Row name="Password" value={password} secret />
            : <Row name="Password" value="The one shown on the launch page and emailed to you" copy={false} />}
          <Row name="Role" value={result.admin.role} copy={false} />
        </ul>
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>Database and Supabase</h2>
        <ul className={styles.list}>
          <Row name="Supabase project" value={result.supabase.url} />
          {result.database ? (
            <>
              <Row name="Database host" value={`${result.database.host}:${result.database.port}`} />
              <Row name="Database / user" value={`${result.database.database} / ${result.database.user}`} />
              <Row name="Keys by email" value={result.keysEmailed ? 'Emailed to the account that launched this site' : 'Not emailed: copy them from Vercel'} copy={false} />
          <Row name="Database password" value="In Vercel → Storage → your Supabase database" copy={false} />
            </>
          ) : null}
        </ul>
      </div>

      {generated.length ? (
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Add these keys to Vercel</h2>
          <ul className={styles.list}>
            {generated.map(([name, value]) => <Row key={name} name={name} value={value} secret />)}
          </ul>
          <ol className={styles.steps}>
            <li>Open your project on vercel.com → Settings → Environment Variables.</li>
            <li>Add each key above with its value, for Production and Preview, and tick Sensitive.</li>
            <li>Redeploy (Deployments → ⋯ → Redeploy). Until then, connecting GitHub &amp; Vercel or storing other tokens is refused, because there is no key to seal them with.</li>
            <li>
              To change <code>RWP_SECRET_BOX_KEY</code> later: generate a new one, set the old value as{' '}
              <code>RWP_SECRET_BOX_KEY_PREVIOUS</code> and the new one as <code>RWP_SECRET_BOX_KEY</code>, redeploy, then
              save the sealed settings again and remove the previous key. Losing the key means re-entering every stored token.
            </li>
          </ol>
        </div>
      ) : null}

      {result.canonical.length ? (
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Optional: canonical variable names</h2>
          <p className={styles.hint}>
            This site already works with the names Vercel’s Supabase integration created. To give it the same
            self-explanatory names every React-WP site uses, add these in Vercel too (and redeploy).
          </p>
          <ul className={styles.list}>
            {result.canonical.map((row) => (
              <Row key={row.name} name={row.name} value={row.value || `copy the value of ${row.from}`} copy={Boolean(row.value)} />
            ))}
          </ul>
        </div>
      ) : null}

      {result.central || result.githubApp ? (
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Next</h2>
          <ul className={styles.list}>
            {result.githubApp ? (
              <li><a className={styles.link} href={result.githubApp} target="_blank" rel="noopener noreferrer">Connect your GitHub repository</a></li>
            ) : null}
            {result.central ? <Row name="Updates and marketplace" value={result.central} /> : null}
          </ul>
        </div>
      ) : null}

      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={download}>Download as a text file</button>
        <a className={styles.link} href={`/login?redirect=${encodeURIComponent('/admin')}`}>I have saved everything — sign in</a>
      </div>
    </>
  );
}

export default function FirstRunSetup() {
  const [claim] = useState(takeClaim);
  const email = useMemo(() => claimField(claim, 'email'), [claim]);
  const [siteTitle, setSiteTitle] = useState(() => claimField(claim, 'title'));
  const [password, setPassword] = useState(takePassword);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [usedPassword, setUsedPassword] = useState('');
  const started = useRef(false);
  const fromLink = useRef(password);

  useEffect(() => {
    document.title = 'Set up your site';
  }, []);

  const run = async (title: string, chosen: string) => {
    setError('');
    setBusy(true);
    try {
      const response = await fetch('/api/first-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claim, siteTitle: title.trim(), password: chosen }),
      });
      // No link and the platform knows no launch for this address: show the waiting screen, not an error.
      if (!claim && response.status === 404) return;
      const payload = await response.json().catch(() => null) as (Result & { error?: string }) | null;
      if (!response.ok || !payload) throw new Error(payload?.error || `Setup failed (HTTP ${response.status}).`);
      window.sessionStorage.removeItem(CLAIM_KEY);
      window.sessionStorage.removeItem(PASSWORD_KEY);
      setUsedPassword(chosen);
      setResult(payload);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Setup failed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  // The link carried the title and the password: nothing to ask, set the site up now (once).
  useEffect(() => {
    // Without a link the server asks the platform who the owner is; with one, the link's title and password are used.
    if (started.current || (claim && (!siteTitle.trim() || password.length < MIN_PASSWORD))) return;
    started.current = true;
    void run(siteTitle, password);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters for the password.`);
    if (password !== fromLink.current && password !== confirm) return setError('The two passwords are not the same.');
    await run(siteTitle, password);
  };

  const autoRunning = busy && !error && started.current;

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        {result ? (
          <Finished result={result} password={usedPassword} />
        ) : autoRunning ? (
          <>
            <h1 className={styles.title}>Setting up your site…</h1>
            <p className={styles.lead} role="status">Creating the database tables and your administrator account. This can take a minute. Keep this page open.</p>
          </>
        ) : !claim ? (
          <>
            <h1 className={styles.title}>This site is waiting for its owner</h1>
            <p className={styles.lead}>
              It was just created and is not set up yet. If it is yours, reload this page. If it still shows, go back to
              the page you launched it from, paste this site’s address under “Your launches” and press{' '}
              <strong>Finish setup</strong>. That opens this page with your personal setup link.
            </p>
            {error ? <p className={styles.lead} role="alert">{error}</p> : null}
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <h1 className={styles.title}>Set up your site</h1>
            <p className={styles.lead}>Your database is connected. {error ? 'The automatic setup did not finish: check the message below and try again, or change the password.' : 'Choose a title and a password for your administrator account.'}</p>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="rwp-first-run-title">Site title</label>
              <input id="rwp-first-run-title" className={styles.input} required maxLength={120} value={siteTitle} onChange={(event) => setSiteTitle(event.target.value)} autoFocus />
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="rwp-first-run-email">Administrator email</label>
              <input id="rwp-first-run-email" className={`${styles.input} ${styles.readonly}`} value={email} readOnly aria-describedby="rwp-first-run-email-hint" />
              <p id="rwp-first-run-email-hint" className={styles.hint}>The email of the account that launched this site. It is fixed by your setup link.</p>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="rwp-first-run-password">Administrator password</label>
              <input id="rwp-first-run-password" className={styles.input} type="password" autoComplete="new-password" minLength={MIN_PASSWORD} value={password} onChange={(event) => setPassword(event.target.value)} aria-describedby="rwp-first-run-password-hint" />
              <p id="rwp-first-run-password-hint" className={styles.hint}>At least {MIN_PASSWORD} characters. Use a password manager.</p>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="rwp-first-run-confirm">Repeat the password</label>
              <input id="rwp-first-run-confirm" className={styles.input} type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder={password ? 'Leave empty to keep the password above' : ''} />
            </div>
            <button type="submit" className={styles.button} disabled={busy || !siteTitle.trim() || !password}>
              {busy ? 'Setting up your site… (this can take a minute)' : 'Create my site'}
            </button>
            {error ? <p className={styles.error} role="alert">{error}</p> : null}
          </form>
        )}
      </div>
    </main>
  );
}
