import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './FirstRunSetup.module.css';

/**
 * First-Run Setup: the first screen of a site launched with `[react_wp_auto_installer]`.
 *
 * Vercel already gave this site its database (the Supabase Marketplace integration), and the platform that launched
 * it knows its administrator. So this screen asks nothing: on the first visit it calls `POST /api/first-run`
 * (`src/server/firstRun.ts`), whose server asks the platform who the owner is, builds the database and the
 * administrator account, and marks the site installed. Then the site is ready to sign in.
 *
 * The administrator's password was emailed to them at launch; the site's keys, its Vercel and GitHub details and the
 * keys to add in Vercel are emailed to the same address after setup. This screen repeats those details only when
 * that email could not be sent (the server keeps no copy of the generated keys).
 *
 * When the platform knows no launch for this address the server answers 404 (`no_owner`). That is retried a few
 * times (a launch is recorded before Vercel even opens, so this is rare), then the screen says what to do.
 */

/** How often, and how far apart, a "no launch for this address" answer is asked again before it is shown. */
const NO_OWNER_RETRIES = 3;
const RETRY_DELAY_MS = 5000;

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
  repository?: string;
}

type Stage = 'running' | 'ready' | 'no_owner' | 'error';

const signInHref = `/login?redirect=${encodeURIComponent('/admin')}`;
const wait = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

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

/** Everything on the fallback screen as plain text, for the owner's password manager. */
function summaryText(result: Result): string {
  const lines = [
    `React-WP site: ${result.site.title}`,
    `Address: ${result.site.url}`,
    `Admin: ${result.site.adminUrl}`,
    `Administrator email: ${result.admin.email}`,
    'Administrator password: the one emailed to you when you launched this site',
    '',
    `Supabase project: ${result.supabase.url}`,
  ];
  if (result.database) lines.push(`Database: ${result.database.user}@${result.database.host}:${result.database.port}/${result.database.database} (password: in Vercel -> Storage -> your Supabase database)`);
  if (result.repository) lines.push(`Git repository: ${result.repository}`);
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

/** The usual end: everything went to the administrator's mailbox, so the site only says where to sign in. */
function Ready({ result }: { result: Result }) {
  return (
    <>
      <h1 className={styles.title}>Your site is ready</h1>
      <p className={styles.lead}>{result.site.title} is installed and {result.admin.email} is its administrator.</p>
      <p className={styles.lead}>
        Sign in with {result.admin.email} and the password from the email “Your new site {result.site.title} is on its
        way”. The site’s database keys, the keys to add in Vercel, and its Vercel and GitHub details were emailed to the
        same address.
      </p>
      <a className={`${styles.button} ${styles.buttonLink}`} href={signInHref}>Sign in to your site</a>
      <p className={styles.hint}>
        Lost the password? Use “Lost your password?” on the sign-in page. Change it after you sign in (Profile in the admin).
      </p>
    </>
  );
}

/** The fallback when the details could not be emailed: shown once, here, for the owner to save. */
function Finished({ result }: { result: Result }) {
  const generated = Object.entries(result.generated);
  const download = () => {
    const blob = new Blob([summaryText(result)], { type: 'text/plain' });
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
        <strong>Save everything on this page now.</strong> The email with these details could not be sent, and this site
        keeps no copy of the keys below. Storing and protecting these credentials is your responsibility. React-WP and the
        platform you launched from are not liable for loss or misuse of credentials you share, lose or store insecurely.
      </p>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>Sign in</h2>
        <ul className={styles.list}>
          <Row name="Admin address" value={result.site.adminUrl} />
          <Row name="Email" value={result.admin.email} />
          <Row name="Password" value="The one emailed to you when you launched this site" copy={false} />
          <Row name="Role" value={result.admin.role} copy={false} />
        </ul>
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>Database, Vercel and GitHub</h2>
        <ul className={styles.list}>
          <Row name="Supabase project" value={result.supabase.url} />
          {result.database ? (
            <>
              <Row name="Database host" value={`${result.database.host}:${result.database.port}`} />
              <Row name="Database / user" value={`${result.database.database} / ${result.database.user}`} />
              <Row name="Database password" value="In Vercel → Storage → your Supabase database" copy={false} />
            </>
          ) : null}
          {result.repository ? <Row name="Git repository" value={result.repository} /> : null}
          <Row name="Vercel project" value="https://vercel.com/dashboard" />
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
        <a className={styles.link} href={signInHref}>I have saved everything — sign in</a>
      </div>
    </>
  );
}

export default function FirstRunSetup() {
  const [stage, setStage] = useState<Stage>('running');
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const started = useRef(false);

  useEffect(() => {
    document.title = 'Setting up your site';
  }, []);

  const run = useCallback(async () => {
    setStage('running');
    setError('');
    try {
      for (let attempt = 0; ; attempt += 1) {
        const response = await fetch('/api/first-run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const payload = await response.json().catch(() => null) as (Result & { error?: string; code?: string }) | null;
        if (response.status === 404 && payload?.code === 'no_owner') {
          if (attempt < NO_OWNER_RETRIES) {
            await wait(RETRY_DELAY_MS);
            continue;
          }
          setStage('no_owner');
          return;
        }
        if (!response.ok || !payload) throw new Error(payload?.error || `Setup failed (HTTP ${response.status}).`);
        document.title = 'Your site is ready';
        setResult(payload);
        setStage('ready');
        return;
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Setup failed. Try again.');
      setStage('error');
    }
  }, []);

  // Nothing to ask: set the site up now (once).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();
  }, [run]);

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        {stage === 'ready' && result ? (
          result.keysEmailed ? <Ready result={result} /> : <Finished result={result} />
        ) : stage === 'no_owner' ? (
          <>
            <h1 className={styles.title}>This site is not set up yet</h1>
            <p className={styles.lead}>
              It sets itself up on its first visit, but the platform it was launched from has no launch waiting for this
              address. Try again in a minute. If this stays, the launch is more than 7 days old or this copy was not launched
              from that platform: start a new launch there.
            </p>
            <button type="button" className={styles.button} onClick={() => void run()}>Try again</button>
          </>
        ) : stage === 'error' ? (
          <>
            <h1 className={styles.title}>Setup did not finish</h1>
            <p className={styles.lead}>Nothing is lost: the setup can run again until it succeeds.</p>
            <p className={styles.error} role="alert">{error}</p>
            <div className={styles.actions}>
              <button type="button" className={styles.button} onClick={() => void run()}>Try again</button>
            </div>
          </>
        ) : (
          <>
            <h1 className={styles.title}>Setting up your site…</h1>
            <p className={styles.lead} role="status">
              Creating the database tables and your administrator account. This can take a minute. Keep this page open.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
