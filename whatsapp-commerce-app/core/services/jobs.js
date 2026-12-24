import { HOUR, MINUTE } from '../lib/time.js';
import { newId, parseJson } from '../lib/util.js';

/** Work to do later, such as a cart reminder. Kept in the database, so a restart loses nothing. */
export function jobService({ db, now, log }) {
  const handlers = {};
  let running = false;

  return {
    handle(kind, handler) {
      handlers[kind] = handler;
    },
    /** Plans a job. Planning again under the same key moves it instead of adding a second one. */
    replace(key, kind, runAt, payload) {
      db.run(
        `INSERT INTO jobs (id, key, kind, run_at, payload) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET run_at = excluded.run_at, payload = excluded.payload, attempts = 0, error = NULL`,
        newId('job'), key, kind, runAt, JSON.stringify(payload),
      );
    },
    cancel: (key) => db.run('DELETE FROM jobs WHERE key = ?', key),

    async runDue() {
      if (running) return;
      running = true;
      try {
        for (const job of db.all('SELECT * FROM jobs WHERE run_at <= ? ORDER BY run_at LIMIT 50', now())) {
          try {
            await handlers[job.kind]?.(parseJson(job.payload, {}));
            // Keep it if the handler planned the same job again.
            db.run('DELETE FROM jobs WHERE id = ? AND run_at = ?', job.id, job.run_at);
          } catch (error) {
            const attempts = job.attempts + 1;
            log.warn(`Job ${job.kind} failed (try ${attempts}): ${error.message}`);
            if (attempts >= 5) db.run('DELETE FROM jobs WHERE id = ?', job.id);
            else {
              const delay = Math.min(HOUR, MINUTE * 2 ** attempts);
              db.run('UPDATE jobs SET attempts = ?, run_at = ?, error = ? WHERE id = ?', attempts, now() + delay, error.message, job.id);
            }
          }
        }
      } finally {
        running = false;
      }
    },
  };
}
