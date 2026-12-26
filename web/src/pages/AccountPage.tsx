import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { AccountInfo, RecheckResult, SessionInfo } from '../../../shared/api';
import { useAuth } from '../auth';
import { ApiError, server } from '../lib/api';
import { ago } from '../lib/format';
import { useAsync, useTitle } from '../lib/hooks';
import { LoadError, Spinner, useSubmit } from '../ui/bits';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toasts';

const when = (date: string | null) => (date ? ago(date) : 'before this was recorded');

function Sessions({ gone }: { gone: () => void }) {
  const list = useAsync(() => server.sessions(), 'sessions');
  const end = useSubmit(async () => undefined);
  const everywhere = useSubmit(async () => {
    await server.endAllSessions();
    gone();
  });
  const [problem, setProblem] = useState<string | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const stop = async (s: SessionInfo) => {
    setEnding(s.id);
    setProblem(null);
    try {
      await server.endSession(s.id);
      if (s.current) gone();
      else list.reload();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Something went wrong.');
    }
    setEnding(null);
  };
  return (
    <section aria-labelledby="h-sessions">
      <h2 id="h-sessions">Where you're signed in</h2>
      {list.error ? <LoadError message={list.error} retry={list.reload} /> : !list.data ? <Spinner /> : (
        <ul className="session-list">
          {list.data.map((s) => (
            <li key={s.id}>
              <span className="data-main"><strong>{s.device ?? 'Unknown browser'}</strong><span className="muted">Signed in {when(s.signedInAt)}</span></span>
              {s.current && <span className="badge">This browser</span>}
              <button type="button" className="btn btn-small" disabled={end.busy || ending !== null} aria-label={`Sign out ${s.device ?? 'unknown browser'}${s.current ? ' (this browser)' : ''}`} onClick={() => stop(s)}>Sign out</button>
            </li>
          ))}
        </ul>
      )}
      {(problem || everywhere.error) && <LoadError message={problem ?? everywhere.error!} />}
      <div className="row"><button type="button" className="btn" disabled={everywhere.busy} onClick={() => everywhere.submit()}>Sign out everywhere</button></div>
    </section>
  );
}

const PROVIDERS = { google: 'Google', github: 'GitHub' };
type Provider = keyof typeof PROVIDERS;

/** Why confirming didn't work, after coming back from the provider. */
const PROBLEMS: Record<Exclude<RecheckResult, 'ok'>, string> = {
  cancelled: 'You cancelled. Your account was not changed.',
  wrong_account: 'That is not the account you sign in to VizPilot with. Confirm again and choose that one.',
  expired: 'That took too long. Please confirm again.',
  stale: 'Google says you last signed in to it more than 5 minutes ago. Sign out of your Google account, sign in to it again, then confirm here.',
  unavailable: "Google didn't say when you last signed in, so VizPilot can't confirm it's you. Ask the person who runs VizPilot.",
  too_many: 'Too many tries. Wait 15 minutes, then confirm again.',
  failed: "That didn't work. Please confirm again.",
};

/** True for the seconds the account, as last loaded, says are left. */
function useConfirmed(account: AccountInfo): boolean {
  const [over, setOver] = useState<AccountInfo | null>(null);
  useEffect(() => {
    if (account.confirmedSeconds === null) return;
    const timer = setTimeout(() => setOver(account), account.confirmedSeconds * 1000);
    return () => clearTimeout(timer);
  }, [account]);
  return account.confirmedSeconds !== null && over !== account;
}

interface DeleteProps {
  account: AccountInfo;
  /** How the last try at confirming ended, if there was one. */
  result: RecheckResult | null;
  refresh: () => void;
  onClose: () => void;
  gone: () => void;
}

function DeleteAccount({ account, result, refresh, onClose, gone }: DeleteProps) {
  const { providers } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const confirmed = useConfirmed(account);
  const { busy, error, submit } = useSubmit(async () => {
    try {
      await server.deleteAccount({ email, ...(account.hasPassword && { password }) });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_rechecked') refresh();
      throw e;
    }
    gone();
  });
  const chosen = useRef<Provider>('google');
  const confirm = useSubmit(async () => location.assign(await server.recheck(chosen.current)));
  const proven = account.hasPassword || confirmed;
  const ready = proven && email.trim().toLowerCase() === account.email && (!account.hasPassword || password !== '');
  let problem = result && result !== 'ok' ? PROBLEMS[result] : null;
  if (account.confirmedSeconds !== null && !confirmed) problem = 'The 5 minutes are over. Please confirm again.';
  return (
    <Modal title="Delete your account?" onClose={onClose} className="modal-small">
      <form className="modal-content" onSubmit={submit}>
        <p>Your datasets, charts, conversations and published links are deleted for good. This can't be undone.</p>
        {!proven && (
          <>
            {problem && <LoadError message={problem} />}
            {account.recheckWith.length ? (
              <>
                <p>
                  Your account has no password, so first confirm it's you with {account.recheckWith.map((p) => PROVIDERS[p]).join(' or ')}.
                  You'll come back here, and then have 5 minutes to delete it.
                  {account.recheckWith.includes('google') && ' Google must have signed you in within the last 5 minutes: if not, sign out of your Google account and sign in to it again first.'}
                </p>
                <div className="row">
                  {account.recheckWith.map((p) => (
                    <button key={p} type="button" className="btn" disabled={confirm.busy} onClick={() => { chosen.current = p; void confirm.submit(); }}>Confirm with {PROVIDERS[p]}</button>
                  ))}
                </div>
              </>
            ) : <p>Your account has no password, and signing in with Google or GitHub is switched off here, so VizPilot can't confirm it's you. Ask the person who runs VizPilot.</p>}
            {confirm.error && <LoadError message={confirm.error} />}
            {providers.email && <p>Or set a password with <Link to="/forgot">Forgot password</Link>, then delete your account with it.</p>}
          </>
        )}
        {proven && (
          <>
            {!account.hasPassword && <p role="status">Confirmed. You have 5 minutes to delete your account.</p>}
            <label className="field">
              <span>Type {account.email} to confirm</span>
              <input data-autofocus type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
          </>
        )}
        {account.hasPassword && (
          <label className="field"><span>Password</span><input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        )}
        {error && <LoadError message={error} />}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-danger" disabled={busy || !ready}>Delete my account</button>
        </div>
      </form>
    </Modal>
  );
}

function Account() {
  const { forget } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const account = useAsync(() => server.account(), 'account');
  // Back from confirming with a provider: straight to the deletion form, and out of the address bar.
  const [params, setParams] = useSearchParams();
  const [result] = useState(() => {
    const value = params.get('recheck');
    if (value === null) return null;
    return value === 'ok' || Object.hasOwn(PROBLEMS, value) ? (value as RecheckResult) : 'failed';
  });
  const [deleting, setDeleting] = useState(result !== null);
  useEffect(() => {
    if (params.has('recheck')) setParams({}, { replace: true });
  }, [params, setParams]);
  // From Home, so that the next person to sign in here isn't sent to this page.
  const leave = (message: string, deleted = false) => {
    nav('/');
    void forget({ deleted });
    toast.info(message);
  };
  return (
    <div className="page narrow">
      <section aria-labelledby="h-account">
        <h1 id="h-account">Your account</h1>
        {account.error ? <LoadError message={account.error} retry={account.reload} /> : !account.data ? <Spinner /> : (
          <p>{account.data.name}<br /><span className="muted">{account.data.email}</span></p>
        )}
      </section>
      <Sessions gone={() => leave('Signed out.')} />
      <section aria-labelledby="h-export">
        <h2 id="h-export">Your data</h2>
        <p className="muted">One JSON file with your datasets, charts, history, conversations, published links and account activity.</p>
        <div className="row"><a className="btn" href="/api/account/export" download>Download my data</a></div>
        <p><Link to="/privacy">What VizPilot keeps, and where it goes</Link></p>
      </section>
      <section aria-labelledby="h-delete">
        <h2 id="h-delete">Delete account</h2>
        <p className="muted">Removes your account and everything in it. Download your data first if you want to keep it.</p>
        <div className="row"><button type="button" className="btn btn-danger" disabled={!account.data} onClick={() => setDeleting(true)}>Delete account…</button></div>
      </section>
      {deleting && account.data && (
        <DeleteAccount
          account={account.data}
          result={account.data.hasPassword ? null : result}
          refresh={account.reload}
          onClose={() => setDeleting(false)}
          gone={() => leave('Your account was deleted.', true)}
        />
      )}
    </div>
  );
}

export default function AccountPage() {
  useTitle('Your account');
  const { user } = useAuth();
  // Not a redirect: signing out from this page shows it without a user for a moment, on the way to Home.
  return user ? <Account /> : (
    <div className="page narrow"><h1>Your account</h1><p>You're signed out.</p><p><Link className="btn" to="/signin?next=%2Faccount">Sign in</Link></p></div>
  );
}
