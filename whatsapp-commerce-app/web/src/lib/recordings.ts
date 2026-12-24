import { ApiError, sendSound } from './api';

/**
 * The sound of a call stays in this browser until the server has it. A crash, a closed window or a lost
 * connection then costs a few seconds, not the whole recording.
 */
interface Part { call: string; at: number; sound: Blob }

function parts<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((done, failed) => {
    const opening = indexedDB.open('chatshop', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('call-parts', { keyPath: ['call', 'at'] });
    opening.onerror = () => failed(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const change = db.transaction('call-parts', mode);
      const request = work(change.objectStore('call-parts'));
      const end = (settle: () => void) => () => {
        db.close();
        settle();
      };
      change.oncomplete = end(() => done(request.result));
      change.onabort = change.onerror = end(() => failed(change.error));
    };
  });
}

const partsOf = (call: string) => IDBKeyRange.bound([call], [call, []]);

/** Only one window may work on a recording. A window that crashes gives it up by itself. */
const alone = (call: string, work: () => Promise<void>) => navigator.locks.request(`recording ${call}`, { ifAvailable: true }, (lock) => (lock ? work() : undefined));

async function send(call: string, sound: Blob) {
  for (let tries = 1; ; tries++) {
    try {
      return void (await sendSound(call, sound));
    } catch (error) {
      const refused = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 401;
      if (refused || tries === 3) throw error;
      await new Promise((done) => setTimeout(done, 2000 * tries));
    }
  }
}

/** What the server refuses once, such as a call from a chat that was deleted, it will never take. */
const isRefusal = (error: unknown) => error instanceof ApiError && [400, 404, 409, 413].includes(error.status);

const forget = (call: string) => parts('readwrite', (store) => store.delete(partsOf(call))).catch(() => {});

/** Collects a recording while the call goes on. */
export function collect(call: string) {
  const pieces: Blob[] = [];
  const saved: Promise<unknown>[] = [];
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  void alone(call, () => held);
  return {
    add(sound: Blob) {
      pieces.push(sound);
      saved.push(parts('readwrite', (store) => store.put({ call, at: pieces.length, sound } satisfies Part)).catch(() => {}));
    },
    /** Sends everything to the server. Without a connection it says 'later', and `sendLeftovers` tries again. */
    async deliver(): Promise<'saved' | 'later'> {
      await Promise.all(saved);
      try {
        if (pieces.length) await send(call, new Blob(pieces, { type: pieces[0]!.type }));
      } catch (error) {
        if (!isRefusal(error)) return 'later';
        await forget(call);
        throw error;
      } finally {
        release();
      }
      await forget(call);
      return 'saved';
    },
  };
}

/** Sends recordings that did not reach the server before. */
export async function sendLeftovers() {
  const keys = await parts('readonly', (store) => store.getAllKeys()).catch(() => []);
  for (const call of new Set((keys as [string, number][]).map(([id]) => id))) {
    await alone(call, async () => {
      const found: Part[] = await parts('readonly', (store) => store.getAll(partsOf(call)));
      if (!found.length) return;
      try {
        await send(call, new Blob(found.map((part) => part.sound), { type: found[0]!.sound.type }));
      } catch (error) {
        if (!isRefusal(error)) return;
      }
      await forget(call);
    }).catch(() => {});
  }
}
