import { DAY } from '../lib/time.js';
import { fail, newId, newToken, notFound, oneLine, sha256 } from '../lib/util.js';

const SESSION = 30 * DAY;

/** People who can open the admin app. An owner can change settings; an agent handles chats, orders and products. */
export function userService({ db, now, emit, passwords }) {
  const view = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: Boolean(u.active) });
  const row = (id) => db.get('SELECT * FROM users WHERE id = ?', id) ?? notFound('That person');

  function checkPassword(password) {
    if (typeof password !== 'string' || password.length < 8) fail('Use a password with at least 8 characters.');
    if (password.length > 200) fail('That password is too long.');
    return password;
  }

  const exists = () => Boolean(db.get('SELECT 1 FROM users LIMIT 1'));
  const onlyOnce = () => exists() && fail('This app already has an owner. Sign in instead.', { status: 409 });

  async function add({ name, email, password, role, first = false }) {
    const cleanName = oneLine(name, 60) || fail('Enter a name.');
    const address = oneLine(email, 160).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) fail('Enter a valid email address.');
    const hash = await passwords.hash(checkPassword(password));
    // Nothing may happen between these checks and the insert.
    if (first) onlyOnce();
    if (db.get('SELECT 1 FROM users WHERE email = ?', address)) fail('Someone already uses that email address.');
    const id = newId('usr');
    db.run('INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, cleanName, address, hash, role, now());
    emit('team.changed', {});
    return view(row(id));
  }

  async function startSession(userId) {
    const token = newToken(48);
    db.run('DELETE FROM sessions WHERE expires_at < ?', now());
    db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', await sha256(token), userId, now() + SESSION);
    return { token, maxAge: SESSION };
  }

  // Checking a made-up password takes as long as a real one, so nobody can tell which emails exist.
  let decoy;
  const decoyHash = async () => (decoy ??= await passwords.hash(newToken(20)));

  return {
    view,
    exists,
    list: () => db.all('SELECT * FROM users ORDER BY created_at').map(view),
    names: () => db.all('SELECT id, name FROM users ORDER BY created_at'),

    async createOwner(input) {
      onlyOnce();
      return add({ ...input, role: 'owner', first: true });
    },
    /** The way back in for an owner who forgot the password. Whoever calls this has checked that they are the owner. */
    async resetOwner({ email, password }) {
      const owner = db.get("SELECT * FROM users WHERE email = ? AND role = 'owner' AND active = 1", oneLine(email, 160).toLowerCase()) ?? fail('No owner signs in with that email.');
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', await passwords.hash(checkPassword(password)), owner.id);
      db.run('DELETE FROM sessions WHERE user_id = ?', owner.id);
      return view(owner);
    },
    invite: ({ name, email, password, role }) => add({ name, email, password, role: role === 'owner' ? 'owner' : 'agent' }),
    startSession,

    async signIn({ email, password }) {
      const user = db.get('SELECT * FROM users WHERE email = ? AND active = 1', oneLine(email, 160).toLowerCase());
      const matches = await passwords.verify(String(password ?? ''), user?.password_hash ?? (await decoyHash()));
      if (!user || !matches) fail('That email or password is not right.', { status: 401, code: 'login' });
      return view(user);
    },

    async fromToken(token) {
      if (!token) return null;
      const session = db.get(
        'SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1',
        await sha256(token), now(),
      );
      return session ? view(session) : null;
    },
    async endSession(token) {
      if (token) db.run('DELETE FROM sessions WHERE token_hash = ?', await sha256(token));
    },

    async update(id, input, by) {
      const user = row(id);
      if ('name' in input) db.run('UPDATE users SET name = ? WHERE id = ?', oneLine(input.name, 60) || user.name, id);
      const losesOwner = user.role === 'owner' && (input.role === 'agent' || input.active === false);
      if (losesOwner && db.get("SELECT count(*) AS n FROM users WHERE role = 'owner' AND active = 1").n < 2) fail('Keep at least one owner.');
      if ('role' in input) db.run('UPDATE users SET role = ? WHERE id = ?', input.role === 'owner' ? 'owner' : 'agent', id);
      if ('active' in input) {
        db.run('UPDATE users SET active = ? WHERE id = ?', Boolean(input.active), id);
        if (!input.active) db.run('DELETE FROM sessions WHERE user_id = ?', id);
      }
      if (input.password) {
        db.run('UPDATE users SET password_hash = ? WHERE id = ?', await passwords.hash(checkPassword(input.password)), id);
        if (by.id !== id) db.run('DELETE FROM sessions WHERE user_id = ?', id);
      }
      emit('team.changed', {});
      return view(row(id));
    },

    async changePassword(id, { current, next }, token) {
      const user = row(id);
      if (!(await passwords.verify(String(current ?? ''), user.password_hash))) fail('Your current password is not right.');
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', await passwords.hash(checkPassword(next)), id);
      db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', id, await sha256(token));
    },
  };
}
