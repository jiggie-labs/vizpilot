import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { AccountInfo, SessionInfo } from '../../../shared/api';
import { useAuth } from '../auth';
import { server } from '../lib/api';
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

function DeleteAccount({ account, onClose, gone }: { account: AccountInfo; onClose: () => void; gone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(async () => {
    await server.deleteAccount({ email, ...(account.hasPassword && { password }) });
    gone();
  });
  const ready = email.trim().toLowerCase() === account.email && (!account.hasPassword || password !== '');
  return (
    <Modal title="Delete your account?" onClose={onClose} className="modal-small">
      <form className="modal-content" onSubmit={submit}>
        <p>Your datasets, charts, conversations and published links are deleted for good. This can't be undone.</p>
        <label className="field">
          <span>Type {account.email} to confirm</span>
          <input data-autofocus type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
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
  const [deleting, setDeleting] = useState(false);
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
        <DeleteAccount account={account.data} onClose={() => setDeleting(false)} gone={() => leave('Your account was deleted.', true)} />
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
