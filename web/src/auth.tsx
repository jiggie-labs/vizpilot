import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AuthProviders, UploadLimits, User } from '../../shared/api';
import { UNAUTHORIZED, api, errorMessage, setGuestApi } from './lib/api';
import { USER_KEY, claimCaches, clearCaches, rememberMoved, takeReturnPath } from './lib/cache';
import { count } from './lib/format';
import { discardGuestWork, moveGuestWork, type Moved } from './lib/guest/move';
import { guestApi } from './lib/guest/store';
import { Spinner } from './ui/bits';
import { useToast } from './ui/Toasts';

interface Auth {
  /** Null: a guest, whose work stays in this browser. */
  user: User | null;
  providers: AuthProviders;
  /** Null until the server has answered. */
  limits: UploadLimits | null;
  loading: boolean;
  /** The server could not be reached at startup. */
  error: string | null;
  retry: () => void;
  /** Asks the server about the signed-in account again, quietly: for what can change elsewhere. */
  refresh: () => Promise<void>;
  /** Also brings the guest's work into the account, before the app shows it. */
  signedIn: (user: User) => Promise<void>;
  signOut: () => Promise<void>;
  /** The server has already ended the session, or deleted the account: forget them here. */
  forget: (how: { deleted: boolean }) => Promise<void>;
  /** Guest work that couldn't be moved into the account. */
  leftover: { count: number; problem: string | null } | null;
  retryMove: () => Promise<void>;
  discardLeftover: () => Promise<void>;
}

const NONE: AuthProviders = { google: false, github: false, email: false };
const Ctx = createContext<Auth | null>(null);
export function useAuth(): Auth {
  const auth = useContext(Ctx);
  if (!auth) throw new Error('useAuth outside AuthProvider');
  return auth;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [providers, setProviders] = useState(NONE);
  const [limits, setLimits] = useState<UploadLimits | null>(null);
  const [loading, setLoading] = useState(true);
  const [moving, setMoving] = useState(false);
  const [leftover, setLeftover] = useState<Auth['leftover']>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const nav = useNavigate();
  const limitsRef = useRef<UploadLimits | null>(null);
  const userRef = useRef<User | null>(null);
  userRef.current = user;

  const asGuest = useCallback(() => {
    setGuestApi(guestApi(() => limitsRef.current));
    userRef.current = null;
    setUser(null);
    setLeftover(null);
  }, []);

  const report = useCallback((m: Moved) => {
    rememberMoved(m.ids);
    const added = [m.charts && count(m.charts, 'chart'), m.datasets && count(m.datasets, 'dataset')].filter(Boolean).join(' and ');
    if (added) toast.info(`Added ${added} from this browser to your account.`);
    setLeftover(m.left ? { count: m.left, problem: m.problem } : null);
  }, [toast]);

  const move = useCallback(async (u: User) => {
    try { report(await moveGuestWork(u.id)); } catch (e) { toast.error(`Your work is still in this browser. ${errorMessage(e)}`); }
  }, [report, toast]);

  const signedIn = useCallback(async (u: User) => {
    const already = userRef.current?.id === u.id;
    claimCaches(u.id);
    if (!already) {
      setMoving(true);
      await move(u);
      clearCaches({ keepUser: true });
    }
    setGuestApi(null);
    userRef.current = u;
    setUser(u);
    setMoving(false);
  }, [move]);

  const load = useCallback(async () => {
    const r = await api.me();
    setProviders(r.providers ?? NONE);
    limitsRef.current = r.limits ?? null;
    setLimits(limitsRef.current);
    if (r.user) await signedIn(r.user);
    else { clearCaches(); asGuest(); }
    return r.user;
  }, [signedIn, asGuest]);

  const refresh = useCallback(async () => {
    const was = userRef.current;
    if (!was) return;
    const r = await api.me().catch(() => null);
    // Only the same account: signing in or out is for `load`.
    if (r?.user && userRef.current?.id === was.id && r.user.id === was.id) setUser(r.user);
  }, []);

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    load().then(
      // Back from Google or GitHub: to where they were.
      (u) => { const to = u && takeReturnPath(); if (to) nav(to, { replace: true }); },
      (e) => setError(errorMessage(e)),
    ).finally(() => setLoading(false));
  }, [load, nav]);
  // Once: `retry` changes with the address.
  const first = useRef(retry);
  useEffect(() => first.current(), []);

  useEffect(() => {
    // The session ran out: ask them to sign in again, and bring them back here.
    const out = () => {
      if (!userRef.current) return;
      clearCaches();
      asGuest();
      nav(`/signin?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
    };
    // Another tab signed in or out.
    const other = (e: StorageEvent) => { if (e.key === USER_KEY) void load().catch(() => {}); };
    window.addEventListener(UNAUTHORIZED, out);
    window.addEventListener('storage', other);
    return () => { window.removeEventListener(UNAUTHORIZED, out); window.removeEventListener('storage', other); };
  }, [asGuest, load, nav]);

  const signOut = useCallback(async () => { await api.logout(); clearCaches(); asGuest(); }, [asGuest]);
  const forget = useCallback(async ({ deleted }: { deleted: boolean }) => {
    clearCaches();
    asGuest();
    // What never made it into a deleted account goes with it.
    if (deleted && leftover) await discardGuestWork().catch(() => {});
  }, [asGuest, leftover]);
  const retryMove = useCallback(async () => { if (userRef.current) await move(userRef.current); }, [move]);
  const discardLeftover = useCallback(async () => { await discardGuestWork(); setLeftover(null); }, []);

  const value = useMemo(
    () => ({ user, providers, limits, loading, error, retry, refresh, signedIn, signOut, forget, leftover, retryMove, discardLeftover }),
    [user, providers, limits, loading, error, retry, refresh, signedIn, signOut, forget, leftover, retryMove, discardLeftover],
  );
  return (
    <Ctx.Provider value={value}>
      {moving && !loading ? <div className="page"><Spinner label="Saving your work to your account" /></div> : children}
    </Ctx.Provider>
  );
}
