import { useEffect, useRef, useState } from 'react';

export interface LiveEvent { type: string; data: Record<string, any> }
type Listener = (event: LiveEvent) => void;

const listeners = new Set<Listener>();
const watchers = new Set<(online: boolean) => void>();
let source: EventSource | null = null;
let online = true;
let opened = 0;

function setOnline(value: boolean) {
  if (online === value) return;
  online = value;
  watchers.forEach((tell) => tell(value));
}

function connect() {
  source = new EventSource('/api/events');
  source.addEventListener('ready', () => {
    setOnline(true);
    // After a break in the connection anything may have changed.
    if (opened++) listeners.forEach((tell) => tell({ type: 'reconnected', data: {} }));
  });
  source.addEventListener('update', (event) => {
    const update = JSON.parse((event as MessageEvent).data) as LiveEvent;
    listeners.forEach((tell) => tell(update));
  });
  source.onerror = () => setOnline(false);
}

/** Runs the callback for every change on the server, as it happens. */
export function useLive(listener: Listener) {
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => {
    const tell: Listener = (event) => latest.current(event);
    listeners.add(tell);
    if (!source || source.readyState === EventSource.CLOSED) connect();
    return () => {
      listeners.delete(tell);
      // Leave the connection open for a moment, in case another screen needs it.
      setTimeout(() => {
        if (listeners.size) return;
        source?.close();
        source = null;
        opened = 0;
      }, 1000);
    };
  }, []);
}

export function useOnline() {
  const [value, setValue] = useState(online);
  useEffect(() => {
    watchers.add(setValue);
    return () => void watchers.delete(setValue);
  }, []);
  return value;
}
