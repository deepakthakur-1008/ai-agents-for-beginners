import { DatabaseSync } from 'node:sqlite';
import { fail } from '../core/lib/util.js';

/** SQLite has no true/false or undefined. A list or an object can only come from a request that makes no sense. */
function bind(value) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return Number(value);
  if (value !== null && typeof value === 'object') fail('That could not be read.', { code: 'unreadable' });
  return value;
}

export function openDatabase(file) {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  const statements = new Map();
  const prepare = (sql) => {
    let statement = statements.get(sql);
    if (!statement) statements.set(sql, (statement = raw.prepare(sql)));
    return statement;
  };
  let inTransaction = false;

  return {
    all: (sql, ...params) => prepare(sql).all(...params.map(bind)),
    get: (sql, ...params) => prepare(sql).get(...params.map(bind)),
    run: (sql, ...params) => prepare(sql).run(...params.map(bind)),
    exec: (sql) => raw.exec(sql),
    /** Runs a synchronous function so that either all of its changes are saved or none. */
    tx(work) {
      if (inTransaction) return work();
      raw.exec('BEGIN IMMEDIATE');
      inTransaction = true;
      try {
        const result = work();
        raw.exec('COMMIT');
        return result;
      } catch (error) {
        // After some errors, such as a full disk, SQLite has already undone everything itself.
        if (raw.isTransaction) raw.exec('ROLLBACK');
        throw error;
      } finally {
        inTransaction = false;
      }
    },
    close: () => raw.close(),
  };
}
