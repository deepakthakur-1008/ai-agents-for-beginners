import { newId } from '../lib/util.js';

/** Things the owner should know about, shown on the Home screen until dismissed. */
export function alertService({ db, now, emit }) {
  return {
    raise(key, level, text) {
      db.run(
        `INSERT INTO alerts (id, key, level, text, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET level = excluded.level, text = excluded.text, created_at = excluded.created_at`,
        newId('alt'), key, level, text, now(),
      );
      emit('alerts.changed', {});
    },
    clear(key) {
      if (db.run('DELETE FROM alerts WHERE key = ?', key).changes) emit('alerts.changed', {});
    },
    dismiss(id) {
      db.run('DELETE FROM alerts WHERE id = ?', id);
      emit('alerts.changed', {});
    },
    list: () => db.all('SELECT id, level, text, created_at AS at FROM alerts ORDER BY created_at DESC LIMIT 20'),
  };
}
