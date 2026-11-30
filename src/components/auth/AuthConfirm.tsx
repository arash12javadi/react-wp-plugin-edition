import { useEffect, useState } from 'react';
import { client } from '../../lib/db';
import { afterLoginUrl } from '../../lib/account';
import { safeSitePath } from '../../lib/accountEmails.js';
import { loadAccountEmailSettings } from '../../lib/accountEmailsClient';
import { openGovernedSession } from '../../lib/session';
import styles from '../AuthPage.module.css';

type VerifyType = 'signup' | 'email' | 'recovery' | 'invite' | 'magiclink' | 'email_change';
const verifyTypes: VerifyType[] = ['signup', 'email', 'recovery', 'invite', 'magiclink', 'email_change'];

/**
 * /auth/confirm: where the account emails the site sends itself (Settings → Emails) lead.
 *
 * The link carries a one-time `token_hash` and its `type`; this screen hands them to Supabase
 * (`verifyOtp`), which signs the person in, and then moves on to `next` — the page chosen under
 * Settings → Emails — or to the usual sign-in destination. A reset link goes to the lost-password
 * screen, which shows the new-password form to a signed-in visitor.
 *
 * `next` is checked again here (same-site paths only), so a hand-made link cannot turn this page into
 * an open redirect.
 */
export default function AuthConfirm() {
  const [state, setState] = useState<{ kind: 'working' | 'done' | 'failed'; message: string }>({ kind: 'working', message: 'Confirming your link…' });

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const tokenHash = params.get('token_hash') || '';
    const type = (params.get('type') || '') as VerifyType;
    const next = safeSitePath(params.get('next'), '');

    const run = async () => {
      if (type === ('test' as VerifyType) || tokenHash === 'sample') {
        setState({ kind: 'done', message: 'This is the sample link of a test email. A real email would confirm the account here and move on.' });
        return;
      }
      if (!tokenHash || !verifyTypes.includes(type)) {
        setState({ kind: 'failed', message: 'This link is incomplete. Open it again from the email, or ask for a new one.' });
        return;
      }
      const auth = client.auth as typeof client.auth & {
        verifyOtp?: (input: { token_hash: string; type: VerifyType }) => Promise<{ data: { session: { user: { id: string } } | null }; error: { message?: string } | null }>;
      };
      if (typeof auth.verifyOtp !== 'function') {
        setState({ kind: 'failed', message: 'This site cannot confirm email links: its database engine has no email confirmation.' });
        return;
      }
      const { data, error } = await auth.verifyOtp({ token_hash: tokenHash, type });
      if (!active) return;
      if (error || !data?.session) {
        setState({
          kind: 'failed',
          message: /expired|invalid/i.test(error?.message || '')
            ? 'This link has expired or has already been used. Ask for a new one below.'
            : `The link could not be confirmed: ${error?.message || 'Supabase returned no session.'}`,
        });
        return;
      }
      await openGovernedSession(false);
      setState({ kind: 'done', message: type === 'recovery' ? 'Link confirmed. Opening the new-password form…' : 'Your email address is confirmed. Taking you on…' });
      if (type === 'recovery') {
        const settings = await loadAccountEmailSettings().catch(() => null);
        window.location.replace(next || settings?.redirects.reset || '/lost-password');
        return;
      }
      window.location.replace(next || await afterLoginUrl(data.session.user.id));
    };
    void run().catch((error: unknown) => {
      if (active) setState({ kind: 'failed', message: error instanceof Error ? error.message : 'The link could not be confirmed.' });
    });
    return () => { active = false; };
  }, []);

  const recovery = new URLSearchParams(window.location.search).get('type') === 'recovery';
  return (
    <div className={`${styles.shell} rwp-auth-shell`}>
      <div className={`${styles.card} rwp-auth-card rwp-auth-confirm`} role="status" aria-live="polite">
        <h1>{state.kind === 'failed' ? 'This link did not work' : state.kind === 'done' ? 'Confirmed' : 'One moment'}</h1>
        <p className={state.kind === 'failed' ? styles.error : styles.subtitle}>{state.message}</p>
        {state.kind === 'failed' && (
          <p className={styles.switch}>
            {recovery
              ? <a href="/lost-password">Ask for a new reset link</a>
              : <><a href="/login">Sign in</a> · <a href="/register">Register again</a></>}
          </p>
        )}
      </div>
    </div>
  );
}
