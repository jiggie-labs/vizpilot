import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AuthProviders, UploadLimits, User } from '../../shared/api';
import { UNAUTHORIZED, api, errorMessage } from './lib/api';
import { claimCaches, clearCaches } from './lib/cache';

interface Auth {
  user: User | null;
  providers: AuthProviders;
  /** Null until the server has answered. */
  limits: UploadLimits | null;
  loading: boolean;
  /** The server could not be reached at startup. */
  error: string | null;
  retry: () => void;
  signedIn: (user: User) => void;
  signOut: () => Promise<void>;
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
  const [error, setError] = useState<string | null>(null);

  const signedIn = useCallback((u: User) => { claimCaches(u.id); setUser(u); }, []);
  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    api.me().then(
      (r) => { setProviders(r.providers ?? NONE); setLimits(r.limits ?? null); if (r.user) signedIn(r.user); else setUser(null); },
      (e) => setError(errorMessage(e)),
    ).finally(() => setLoading(false));
  }, [signedIn]);
  useEffect(retry, [retry]);
  useEffect(() => {
    // The routes redirect to /login once there is no user.
    const out = () => setUser(null);
    window.addEventListener(UNAUTHORIZED, out);
    return () => window.removeEventListener(UNAUTHORIZED, out);
  }, []);
  const signOut = useCallback(async () => { await api.logout(); clearCaches(); setUser(null); }, []);

  const value = useMemo(() => ({ user, providers, limits, loading, error, retry, signedIn, signOut }), [user, providers, limits, loading, error, retry, signedIn, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
