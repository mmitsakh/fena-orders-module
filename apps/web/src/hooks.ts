import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

/**
 * Loads data when the page opens and again whenever the tab regains focus.
 * No polling: the page always shows fresh state when the shopper looks at it.
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    try {
      setData(await loadRef.current());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void reload();
    const onFocus = () => void reload();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, setData, error, loading, reload };
}

/** Seconds left until `iso`, ticking every second; calls onZero once when it reaches 0. */
export function useCountdown(iso: string | undefined, serverTime: string | undefined, onZero: () => void) {
  const [left, setLeft] = useState<number | null>(null);
  const fired = useRef(false);
  useEffect(() => {
    fired.current = false;
    if (!iso) return;
    // Correct for clock skew between browser and server.
    const skew = serverTime ? Date.now() - Date.parse(serverTime) : 0;
    const tick = () => {
      const s = Math.max(0, Math.ceil((Date.parse(iso) - (Date.now() - skew)) / 1000));
      setLeft(s);
      if (s === 0 && !fired.current) {
        fired.current = true;
        onZero();
      }
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iso, serverTime]);
  return left;
}
