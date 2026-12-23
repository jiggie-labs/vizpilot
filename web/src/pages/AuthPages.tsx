import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { api } from '../lib/api';
import { useTitle } from '../lib/hooks';
import { Brand, LoadError, useSubmit } from '../ui/bits';

const MIN_PASSWORD = 8;

/** The codes the server puts in /login?error= after a failed Google or GitHub sign-in. */
const OAUTH_ERRORS: Record<string, string> = {
  oauth_unavailable: 'That way of signing in is not set up here yet. Use your email and password.',
  oauth_state: 'That sign-in took too long or was opened in another browser. Try again.',
  oauth_unverified: 'That account has no verified email address. Verify it there first, or use your email and password.',
};

function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  useTitle(title);
  return (
    <main className="auth">
      <div className="auth-card">
        <Brand />
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

function OAuthButtons() {
  const { providers } = useAuth();
  if (!providers.google && !providers.github) return null;
  return (
    <div className="oauth">
      {providers.google && <a className="btn" href="/api/auth/oauth/google/start">Continue with Google</a>}
      {providers.github && <a className="btn" href="/api/auth/oauth/github/start">Continue with GitHub</a>}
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

export function LoginPage() {
  const { signedIn } = useAuth();
  const [params] = useSearchParams();
  const next = useNextQuery();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(async () => signedIn((await api.login({ email, password })).user));
  return (
    <AuthCard title="Sign in">
      {params.has('error') && !error && <LoadError message={OAUTH_ERRORS[params.get('error') ?? ''] ?? "That sign-in didn't work. Try again, or use your email and password."} />}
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
  const next = useNextQuery();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit(async () => signedIn((await api.signup({ email, password, name: name.trim() })).user));
  return (
    <AuthCard title="Create an account">
      <OAuthButtons />
      <form onSubmit={submit}>
        <label className="field"><span>Name</span><input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <Email value={email} onChange={setEmail} />
        <Password value={password} onChange={setPassword} fresh />
        {error && <LoadError message={error} />}
        <button className="btn btn-primary wide" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
      </form>
      <p className="auth-links"><Link to={`/login${next}`}>I already have an account</Link></p>
    </AuthCard>
  );
}

export function ForgotPage() {
  const { providers, loading } = useAuth();
  const [email, setEmail] = useState('');
  const [done, setDone] = useState<{ devLink?: string } | null>(null);
  const { busy, error, submit } = useSubmit(async () => setDone(await api.forgot(email)));
  return (
    <AuthCard title="Reset your password">
      {!loading && !providers.email && (
        <div className="notice">This preview can't send email yet, so the reset link won't reach your inbox. Ask for a reset below, then contact the owner, who can give you the link.</div>
      )}
      {done ? (
        <div className="notice" role="status">
          <span>
            {providers.email
              ? 'If there is an account with that address, a reset link is on its way. It works for one hour.'
              : 'Request saved. Contact the owner of this app for your reset link. It works for one hour.'}
            {done.devLink && <> <a href={done.devLink}>Open the reset link (development only)</a></>}
          </span>
        </div>
      ) : (
        <form onSubmit={submit}>
          <Email value={email} onChange={setEmail} />
          {error && <LoadError message={error} />}
          <button className="btn btn-primary wide" disabled={busy}>{providers.email ? 'Email me a reset link' : 'Ask for a reset link'}</button>
        </form>
      )}
      <p className="auth-links"><Link to="/login">Back to sign in</Link></p>
    </AuthCard>
  );
}

export function ResetPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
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
      <p className="auth-links"><Link to="/login">Go to sign in</Link><Link to="/forgot">Ask for a new link</Link></p>
    </AuthCard>
  );
}
