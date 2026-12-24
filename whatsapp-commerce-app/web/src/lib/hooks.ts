import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

export function useDebounced<T>(value: T, ms = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Re-renders now and then, for countdowns. */
export function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/** For boxes that save what was typed when you leave them. A window that closes takes its boxes away without telling them. */
export function useLeaving(leave: () => unknown) {
  const writing = useRef(false);
  const newest = useRef(leave);
  newest.current = leave;
  const left = () => {
    if (!writing.current) return;
    writing.current = false;
    newest.current();
  };
  useEffect(() => left, []);
  return { writing, watch: { onFocus: () => void (writing.current = true), onBlur: left } };
}

export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

const kept = new Map<string, unknown>();
const watchers = new Set<() => void>();

function recall<T>(key: string, initial: T) {
  if (!kept.has(key)) {
    let value: unknown = initial;
    try {
      const saved = localStorage.getItem(key);
      if (saved !== null) value = JSON.parse(saved);
    } catch {
      // Private windows may refuse. The value then lasts until the page closes.
    }
    kept.set(key, value);
  }
  return kept.get(key) as T;
}

/** Changes a remembered value, and every place on the screen that shows it. */
export function remember(key: string, value: unknown) {
  kept.set(key, value);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // See above.
  }
  watchers.forEach((tell) => tell());
}

// Another tab changed something, such as the cart.
window.addEventListener('storage', ({ key }) => {
  if (key) kept.delete(key);
  else kept.clear();
  watchers.forEach((tell) => tell());
});

const watch = (tell: () => void) => {
  watchers.add(tell);
  return () => void watchers.delete(tell);
};

/** Like useState, but remembered in this browser and shared by everything that uses the same key. */
export function useStored<T>(key: string, initial: T) {
  const value = useSyncExternalStore(watch, () => recall(key, initial));
  const set = (next: T | ((now: T) => T)) => remember(key, next instanceof Function ? next(recall(key, initial)) : next);
  return [value, set] as const;
}
