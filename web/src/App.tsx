import { Suspense, lazy, useEffect } from 'react';
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from './auth';
import { errorMessage } from './lib/api';
import { afterMove } from './lib/cache';
import { useTitle } from './lib/hooks';
import { ConfirmPage, ForgotPage, LoginPage, ResetPage, SignupPage } from './pages/AuthPages';
import { Brand, LoadError, Spinner } from './ui/bits';
import { ConfirmReminder } from './ui/ConfirmEmail';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { useToast } from './ui/Toasts';

// The chart code is big: the sign-in pages load without it.
const HomePage = lazy(() => import('./pages/HomePage'));
const DatasetPage = lazy(() => import('./pages/DatasetPage'));
const GalleryPage = lazy(() => import('./pages/GalleryPage'));
const PublicPage = lazy(() => import('./pages/PublicPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage'));
const EditorPage = lazy(() => import('./editor/EditorPage'));

function Header() {
  const { user, signOut } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const { pathname, search } = useLocation();
  // From Home, so that the next person to sign in here isn't sent to this person's page.
  const leave = () => { nav('/'); signOut().catch((e) => toast.error(errorMessage(e))); };
  return (
    <header className="app-header">
      <Brand />
      <nav aria-label="Main">
        <NavLink to="/" end>Home</NavLink>
        <NavLink to="/charts">Chart types</NavLink>
      </nav>
      {user ? (
        <>
          <Link className="account-link" to="/account" title={user.email} aria-label={`Your account: ${user.name || user.email}`}>
            <span className="user-name">{user.name || user.email}</span><span className="account-word">Account</span>
          </Link>
          <button type="button" className="btn btn-quiet" onClick={leave}>Sign out</button>
        </>
      ) : (
        <Link className="btn btn-primary" to={pathname === '/' ? '/signup' : `/signup?next=${encodeURIComponent(pathname + search)}`}>Sign up / Sign in</Link>
      )}
    </header>
  );
}

/** The app, with or without an account. */
function Shell() {
  const { user, loading, error, retry } = useAuth();
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]); // braces: newer browsers return a promise
  if (loading) return <div className="page"><Spinner /></div>;
  if (error) return <div className="page narrow"><LoadError message={error} retry={retry} /></div>;
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Header />
      <ConfirmReminder />
      {/* Keyed by who it is, so that nothing one person loaded stays on screen for the next. */}
      <main id="main" tabIndex={-1} key={user?.id ?? 'guest'}>
        <ErrorBoundary resetKey={pathname}>
          <Suspense fallback={<div className="page"><Spinner /></div>}><Outlet /></Suspense>
        </ErrorBoundary>
      </main>
    </>
  );
}

/** Only a path on this site: `next` comes from the address bar. */
function safeNext(next: string | null): string {
  if (!next) return '/';
  try {
    const url = new URL(next, location.origin);
    return url.origin === location.origin && next.startsWith('/') ? url.pathname + url.search : '/';
  } catch { return '/'; }
}

function SignedOut() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  if (loading) return <div className="page"><Spinner /></div>;
  if (user) return <Navigate to={afterMove(safeNext(params.get('next')))} replace />;
  return <Outlet />;
}

/** The old address of the account page. It opens on sign-up, except to say why a Google or GitHub sign-in failed. */
function OldLogin() {
  const { search } = useLocation();
  const failed = new URLSearchParams(search).has('error');
  return <Navigate to={`${failed ? '/signin' : '/signup'}${search}`} replace />;
}

function NotFound() {
  useTitle('Page not found');
  return <div className="page narrow"><h1>Page not found</h1><p>There is nothing at this address.</p><p><Link className="btn" to="/">Go to Home</Link></p></div>;
}

export function App() {
  return (
    <Routes>
      <Route element={<SignedOut />}>
        <Route path="/signin" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
      </Route>
      <Route path="/login" element={<OldLogin />} />
      <Route path="/forgot" element={<ForgotPage />} />
      <Route path="/reset" element={<ResetPage />} />
      <Route path="/confirm" element={<ConfirmPage />} />
      <Route path="/p/:slug" element={<ErrorBoundary><Suspense fallback={<div className="page"><Spinner /></div>}><PublicPage /></Suspense></ErrorBoundary>} />
      <Route element={<Shell />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/datasets/:id" element={<DatasetPage />} />
        <Route path="/charts" element={<GalleryPage />} />
        <Route path="/v/:id" element={<EditorPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
