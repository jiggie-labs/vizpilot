import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { ApiError, api } from '../lib/api';
import { keepReturnPath } from '../lib/cache';
import { guestWork } from '../lib/guest/move';
import { useTitle } from '../lib/hooks';
import { Brand, LoadError, Spinner, useSubmit } from '../ui/bits';

const MIN_PASSWORD = 8;

/** The codes the server puts in /login?error= after a failed Google or GitHub sign-in. */
const OAUTH_ERRORS: Record<string, string> = {
  oauth_unavailable: 'That way of signing in is not set up here yet. Use your email and password.',
  oauth_state: 'That sign-in took too long or was opened in another browser. Try again.',
  oauth_unverified: 'That account has no verified email address. Verify it there first, or use your email and password.',
  oauth_use_password: 'An account with that email address already signs in with a password. Sign in with your email and password.',
};

function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  useTitle(title);
  return (
    <main className="auth">
      <div className="auth-card">
        <Brand />
        <h1>{title}</h1>
        {children}
        <p className="auth-links"><Link to="/privacy">Privacy</Link></p>
      </div>
    </main>
  );
}

function OAuthButtons() {
  const { providers } = useAuth();
  const [params] = useSearchParams();
  const keep = () => keepReturnPath(params.get('next') ?? '/');
  if (!providers.google && !providers.github) return null;
  return (
    <div className="oauth">
      {providers.google && <a className="btn" href="/api/auth/oauth/google/start" onClick={keep}>Continue with Google</a>}
      {providers.github && <a className="btn" href="/api/auth/oauth/github/start" onClick={keep}>Continue with GitHub</a>}
      <div className="or"><span>or with email</span></div>
    </div>
  );
}

function Password({ value, onChange, fresh, label = 'Password' }: { value: string; onChange: (v: string) => void; fresh?: boolean; label?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="password" required minLength={fresh ? MIN_PASSWORD : undefined} autoComplete={fresh ? 'new-password' : 'current-password'} value={value} onChange={(e) => onChange(e.target.value)} />
      {fresh && <small>At least {MIN_PASSWORD} characters.</small>}
    </label>
  );
}

const Email = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <label className="field"><span>Email</span><input type="email" required autoComplete="email" value={value} onChange={(e) => onChange(e.target.value)} /></label>
);

/** Keeps `?next=` when moving between the sign-in and sign-up pages. */
function useNextQuery() {
  const [params] = useSearchParams();
  const next = params.get('next');
  return next ? `?next=${encodeURIComponent(next)}` : '';
}

/** Says so when there is guest work here that signing in will take along. */
function ComingAlong() {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => { guestWork().then((n) => setWaiting(n > 0), () => {}); }, []);
  return waiting ? <p className="muted">The charts and datasets saved in this browser will be added to your account.</p> : null;
}

/** Sent along by the sign-up page when the address already has an account. In the history entry, not in the address. */
interface Taken { email: string; message: string }

export function LoginPage() {
  const { signedIn } = useAuth();
  const [params] = useSearchParams();
  const next = useNextQuery();
  const taken = useLocation().state as Taken | null;
  const [email, setEmail] = useState(taken?.email ?? '');
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(async () => signedIn((await api.login({ email, password })).user));
  return (
    <AuthCard title="Sign in">
      {taken && !error && <div className="notice" role="status">{taken.message}</div>}
      {params.has('error') && !error && <LoadError message={OAUTH_ERRORS[params.get('error') ?? ''] ?? "That sign-in didn't work. Try again, or use your email and password."} />}
      <ComingAlong />
      <OAuthButtons />
      <form onSubmit={submit}>
        <Email value={email} onChange={setEmail} />
        <Password value={password} onChange={setPassword} />
        {error && <LoadError message={error} />}
        <button className="btn btn-primary wide" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="auth-links"><Link to="/forgot">Forgot password?</Link><Link to={`/signup${next}`}>Create an account</Link></p>
    </AuthCard>
  );
}

export function SignupPage() {
  const { signedIn } = useAuth();
  const nav = useNavigate();
  const next = useNextQuery();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(async () => {
    try {
      await signedIn((await api.signup({ email, password, name: name.trim() })).user);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'email_taken')) throw e;
      nav(`/signin${next}`, { state: { email: email.trim(), message: e.message } satisfies Taken });
    }
  });
  return (
    <AuthCard title="Sign up">
      <ComingAlong />
      <OAuthButtons />
      <form onSubmit={submit}>
        <label className="field"><span>Name</span><input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <Email value={email} onChange={setEmail} />
        <Password value={password} onChange={setPassword} fresh />
        {error && <LoadError message={error} />}
        <button className="btn btn-primary wide" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
      </form>
      <p className="auth-links end"><span>Already have an account? <Link to={`/signin${next}`}>Sign in</Link></span></p>
    </AuthCard>
  );
}

export function ForgotPage() {
  const { providers, loading } = useAuth();
  const [email, setEmail] = useState('');
  const [done, setDone] = useState<{ devLink?: string } | null>(null);
  const { busy, error, submit } = useSubmit(async () => setDone(await api.forgot(email)));
  // Without email there is no safe way to get a link to its owner. A development server hands it back instead.
  const possible = providers.email || import.meta.env.DEV;
  return (
    <AuthCard title="Reset your password">
      {loading ? <Spinner /> : !possible ? (
        <div className="notice">Resetting a password doesn't work yet, because this app can't send email.</div>
      ) : done ? (
        <div className="notice" role="status">
          <span>
            If there is an account with that address, a reset link is on its way. It works for one hour.
            {done.devLink && <> <a href={done.devLink}>Open the reset link (development only)</a></>}
          </span>
        </div>
      ) : (
        <form onSubmit={submit}>
          <Email value={email} onChange={setEmail} />
          {error && <LoadError message={error} />}
          <button className="btn btn-primary wide" disabled={busy}>Email me a reset link</button>
        </form>
      )}
      <p className="auth-links"><Link to="/signin">Back to sign in</Link></p>
    </AuthCard>
  );
}

export function ResetPage() {
  const [params] = useSearchParams();
  // After the #, so that it is never sent to the server with the page. Older links have it after the ?.
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get('token') ?? params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, submit } = useSubmit(async () => { await api.reset(token, password); setDone(true); });
  return (
    <AuthCard title="Choose a new password">
      {!token ? <LoadError message="This link is incomplete. Open the whole link, or ask for a new one." />
        : done ? <div className="notice" role="status">Your password is changed. You can sign in with it now.</div>
          : (
            <form onSubmit={submit}>
              <Password value={password} onChange={setPassword} fresh label="New password" />
              {error && <LoadError message={error} />}
              <button className="btn btn-primary wide" disabled={busy}>Save password</button>
            </form>
          )}
      <p className="auth-links"><Link to="/signin">Go to sign in</Link><Link to="/forgot">Ask for a new link</Link></p>
    </AuthCard>
  );
}

/** Where the mailed link leads. Opening it does nothing: mail scanners open links. The button confirms. */
export function ConfirmPage() {
  const { user, refresh } = useAuth();
  // After the #, so that it is never sent to the server with the page.
  const token = new URLSearchParams(useLocation().hash.slice(1)).get('token') ?? '';
  const [done, setDone] = useState(false);
  // This browser isn't signed in to the account the link is for.
  const [ask, setAsk] = useState(false);
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(async () => {
    try {
      await api.confirmEmail(token, ask ? password : undefined);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'password_needed') return setAsk(true);
      throw e;
    }
    await refresh();
    setDone(true);
  });
  return (
    <AuthCard title="Confirm your email address">
      {!token ? <LoadError message="This link is incomplete. Open the whole link, or ask for a new one." />
        : done ? <div className="notice" role="status">Your email address is confirmed. You can publish charts now.</div>
          : (
            <form onSubmit={submit}>
              <p>Confirm only if you made the VizPilot account for the address this link was sent to.</p>
              {ask && (
                <>
                  <p>You aren't signed in to it here, so enter its password too.</p>
                  <Password value={password} onChange={setPassword} />
                </>
              )}
              {error && <LoadError message={error} />}
              <button className="btn btn-primary wide" disabled={busy}>Confirm my address</button>
              <p>
                <Link to="/forgot">I didn't make this account</Link>. Resetting the password makes it yours, and ends every
                sign-in to it.
              </p>
            </form>
          )}
      <p className="auth-links">{user ? <Link to="/">Go to Home</Link> : <Link to="/signin">Go to sign in</Link>}</p>
    </AuthCard>
  );
}
