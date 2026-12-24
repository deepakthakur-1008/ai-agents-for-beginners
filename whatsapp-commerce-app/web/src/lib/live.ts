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

/** One screen in trouble must not keep the news from the others. */
function tellAll(event: LiveEvent) {
  for (const tell of [...listeners]) {
    try {
      tell(event);
    } catch (error) {
      reportError(error);
    }
  }
}

function connect() {
  const own = new EventSource('/api/events');
  source = own;
  own.addEventListener('ready', () => {
    setOnline(true);
    // After a break in the connection anything may have changed.
    if (opened++) tellAll({ type: 'reconnected', data: {} });
  });
  own.addEventListener('update', (event) => tellAll(JSON.parse((event as MessageEvent).data)));
  own.onerror = () => {
    setOnline(false);
    if (own.readyState !== EventSource.CLOSED) return;
    // The browser tries again by itself when the connection drops, but not after a refusal, such as while the server restarts.
    tellAll({ type: 'refused', data: {} });
    setTimeout(() => source === own && listeners.size && connect(), 4000);
  };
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
