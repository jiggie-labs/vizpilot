import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

export interface Async<T> { data: T | null; error: string | null; loading: boolean; reload: () => void; setData: (d: T) => void }

/** Loads on mount and whenever `key` changes. `reload` keeps the old data on screen meanwhile. */
export function useAsync<T>(load: () => Promise<T>, key: string): Async<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null; loading: boolean }>({ key, data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let live = true;
    setState((s) => ({ key, data: s.key === key ? s.data : null, error: null, loading: true }));
    loadRef.current().then(
      (data) => live && setState({ key, data, error: null, loading: false }),
      (e) => live && setState((s) => ({ ...s, error: errorMessage(e), loading: false })),
    );
    return () => { live = false; };
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const setData = useCallback((data: T) => setState((s) => ({ ...s, data })), []);
  return { data: state.key === key ? state.data : null, error: state.error, loading: state.loading, reload, setData };
}

export function useTitle(title: string) {
  useEffect(() => { document.title = title ? `${title} · VizPilot` : 'VizPilot'; }, [title]);
}

/** The same object as long as the content is equal, so a server echo of an optimistic change doesn't redraw the chart. */
export function useStable<T>(value: T): T {
  const ref = useRef(value);
  if (ref.current !== value && JSON.stringify(ref.current) !== JSON.stringify(value)) ref.current = value;
  return ref.current;
}

/** True once the element has come near the viewport. */
export function useSeen<E extends Element>() {
  const ref = useRef<E>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current || seen) return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setSeen(true); }, { rootMargin: '200px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}
