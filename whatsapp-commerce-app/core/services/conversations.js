import { DAY, HOUR } from '../lib/time.js';
import { clip, fail, lookUp, newId, notFound, pageOf, parseJson } from '../lib/util.js';
import { previewText } from '../whatsapp/message.js';

export function conversationService({ db, now, emit, contacts, settings, api, media, log }) {
  const row = (id) => db.get('SELECT * FROM conversations WHERE id = ?', id) ?? notFound('That chat');
  const changed = (id) => emit('conversation.changed', { id });

  function ensure(contactId) {
    const existing = db.get('SELECT * FROM conversations WHERE contact_id = ?', contactId);
    if (existing) return existing;
    const id = newId('cnv');
    db.run('INSERT INTO conversations (id, contact_id, created_at) VALUES (?, ?, ?)', id, contactId, now());
    return row(id);
  }

  /** WhatsApp allows free-form replies for 24 hours after the customer's last message. */
  const windowEnd = (conversation) => (conversation.last_inbound_at ? conversation.last_inbound_at + DAY : 0);
  const isOpen = (conversation) => windowEnd(conversation) > now();

  function view(conversation) {
    const contact = contacts.row(conversation.contact_id);
    const last = conversation.last_message_id && db.get('SELECT * FROM messages WHERE id = ?', conversation.last_message_id);
    const details = contacts.view(contact);
    return {
      id: conversation.id,
      contact: {
        id: details.id,
        name: details.name,
        phone: details.phone,
        username: details.username,
        labels: details.labels,
        blocked: details.blocked,
        practice: details.practice,
      },
      last: last && {
        text: clip(last.revoked ? 'This message was deleted' : previewText({ type: last.type, ...parseJson(last.content, {}) }), 120),
        type: last.type,
        direction: last.direction,
        status: last.status,
        at: last.created_at,
      },
      unread: conversation.unread,
      pinned: Boolean(conversation.pinned),
      archived: Boolean(conversation.archived),
      muted: Boolean(conversation.muted),
      needsHuman: Boolean(conversation.needs_human),
      aiAt: parseJson(conversation.ai_plan)?.at ?? null,
      assignedTo: conversation.assigned_to,
      botPausedUntil: conversation.bot_paused_until > now() ? conversation.bot_paused_until : null,
      windowEndsAt: windowEnd(conversation) || null,
      freeUntil: conversation.free_until > now() ? conversation.free_until : null,
      ad: parseJson(conversation.referral),
    };
  }

  // With a real number connected, practice chats would only be in the way. They come back in practice mode.
  const visible = () => (api().mode === 'live' ? 'c.demo = 0' : '1 = 1');

  /** Works out the newest message again after one has gone. An emptied chat keeps its place in the list. */
  function findLast(id) {
    const last = db.get("SELECT id, created_at FROM messages WHERE conversation_id = ? AND hidden = 0 AND type != 'system' ORDER BY created_at DESC, rowid DESC LIMIT 1", id);
    db.run('UPDATE conversations SET last_message_id = ?, last_message_at = coalesce(?, last_message_at) WHERE id = ?', last?.id ?? null, last?.created_at ?? null, id);
  }

  /**
   * A person answered, so nobody is waiting any more, and the automatic replies stay out of it for an hour.
   * That also ends a longer wait for a person, but not the switch that turns them off in this chat.
   */
  function takeOver(id, { answer, at = now() }) {
    const { last_inbound_at: written, last_agent_at: before, bot_paused_until: pause, waiting_since: since } = row(id);
    const latest = Math.max(before ?? 0, at);
    const late = written > at; // news from the phone that comes in after the customer wrote again
    db.run('UPDATE conversations SET last_agent_at = ?, bot_paused_until = ? WHERE id = ?', latest, late || pause > at + DAY ? Math.max(pause ?? 0, latest + HOUR) : latest + HOUR, id);
    if (since !== null && since <= at) db.run('UPDATE messages SET waited = ? WHERE id = ?', at - since, answer);
    if (!late) db.run('UPDATE conversations SET needs_human = 0, unread = 0, ai_plan = NULL WHERE id = ?', id);
    else if (since !== null) db.run('UPDATE conversations SET waiting_since = ? WHERE id = ?', written, id);
  }

  /** WhatsApp says later on that an answer did not arrive. Whoever wrote it has moved on by now, so the chat waits for a person again. */
  function missed({ conversation_id: id, seq }) {
    const { changes } = db.run(
      `UPDATE conversations SET needs_human = 1 WHERE id = ? AND NOT EXISTS (SELECT 1 FROM messages WHERE conversation_id = ? AND seq > ? AND direction = 'out'
         AND type != 'call' AND status != 'failed' AND campaign_id IS NULL AND coalesce(sent_by, '') NOT IN ('bot', 'broadcast'))`,
      id, id, seq,
    );
    if (changes) changed(id);
  }

  /** Photos, voice messages, documents and call recordings that belong to these chats. */
  function filesIn(where, ...params) {
    return db
      .all(
        `SELECT json_extract(m.content, '$.media') AS id FROM messages m JOIN conversations v ON v.id = m.conversation_id JOIN contacts c ON c.id = v.contact_id
         WHERE ${where} AND NOT (m.type = 'sticker' AND m.direction = 'out')
         UNION SELECT k.recording FROM calls k JOIN conversations v ON v.id = k.conversation_id JOIN contacts c ON c.id = v.contact_id WHERE ${where}`,
        ...params, ...params,
      )
      .map((file) => file.id)
      .filter(Boolean);
  }

  const FILTERS = {
    all: 'v.archived = 0',
    unread: 'v.archived = 0 AND v.unread > 0',
    waiting: 'v.archived = 0 AND v.needs_human = 1',
    mine: 'v.archived = 0 AND v.assigned_to = ?',
    archived: 'v.archived = 1',
  };

  const count = (where, ...params) =>
    db.get(`SELECT count(*) AS n FROM conversations v JOIN contacts c ON c.id = v.contact_id WHERE ${where} AND v.last_message_at IS NOT NULL AND ${visible()}`, ...params).n;
  /** Chats that someone should look at. The silenced ones can wait. */
  const unread = () => count(`${FILTERS.unread} AND v.muted = 0`);

  return {
    row,
    ensure,
    view,
    visible,
    isOpen,
    windowEnd,
    changed,
    findLast,
    takeOver,
    missed,
    filesIn,

    list({ filter = 'all', label = '', q = '', ...rest }, user) {
      const { limit, offset } = pageOf(rest, 60);
      const search = q.trim();
      // A search looks everywhere, also in the archive.
      const where = [search ? '1 = 1' : (lookUp(FILTERS, filter) ?? FILTERS.all), 'v.last_message_at IS NOT NULL', visible()];
      const params = filter === 'mine' && !search ? [user.id] : [];
      if (label) {
        where.push('EXISTS (SELECT 1 FROM contact_labels cl WHERE cl.contact_id = v.contact_id AND cl.label_id = ?)');
        params.push(label);
      }
      if (search) {
        const text = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
        const digits = q.replace(/\D/g, '');
        where.push(
          `(c.name LIKE ? ESCAPE '\\' OR c.profile_name LIKE ? ESCAPE '\\' OR c.username LIKE ? ESCAPE '\\'${digits.length > 2 ? ' OR c.wa_id LIKE ?' : ''})`,
        );
        params.push(text, text, text, ...(digits.length > 2 ? [`%${digits}%`] : []));
      }
      const rows = db.all(
        `SELECT v.* FROM conversations v JOIN contacts c ON c.id = v.contact_id WHERE ${where.join(' AND ')}
         ORDER BY v.pinned DESC, v.last_message_at DESC LIMIT ? OFFSET ?`,
        ...params, limit, offset,
      );
      return rows.map(view);
    },

    unread,

    counts(user) {
      return {
        unread: unread(),
        waiting: count(FILTERS.waiting),
        mine: count(FILTERS.mine, user.id),
        archived: count(FILTERS.archived),
      };
    },

    update(id, input) {
      row(id);
      const columns = { pinned: 'pinned', archived: 'archived', muted: 'muted', needsHuman: 'needs_human' };
      for (const [key, column] of Object.entries(columns)) {
        if (key in input) db.run(`UPDATE conversations SET ${column} = ? WHERE id = ?`, Boolean(input[key]), id);
      }
      if ('assignedTo' in input) {
        const user = input.assignedTo || null;
        if (user && !db.get('SELECT 1 FROM users WHERE id = ? AND active = 1', user)) fail('That team member was not found.');
        db.run('UPDATE conversations SET assigned_to = ? WHERE id = ?', user, id);
      }
      if ('botPaused' in input) {
        db.run('UPDATE conversations SET bot_paused_until = ? WHERE id = ?', input.botPaused ? now() + 365 * DAY : null, id);
      }
      // A reminder for the team, not a customer who waits for a first answer.
      if (input.needsHuman) db.run('UPDATE conversations SET waiting_since = NULL WHERE id = ?', id);
      // Settled, or none of its business any more.
      if (input.needsHuman === false || input.botPaused) db.run('UPDATE conversations SET ai_plan = NULL WHERE id = ?', id);
      if ('unread' in input) db.run('UPDATE conversations SET unread = ? WHERE id = ?', input.unread ? 1 : 0, id);
      changed(id);
      return view(row(id));
    },

    /** Clears the unread badge and, if allowed in Settings, shows the customer blue ticks. */
    async markRead(id) {
      const conversation = row(id);
      if (!conversation.unread) return;
      db.run('UPDATE conversations SET unread = 0 WHERE id = ?', id);
      changed(id);
      if (!settings.get('inbox').readReceipts) return;
      const last = db.get(
        "SELECT wamid FROM messages WHERE conversation_id = ? AND direction = 'in' AND wamid IS NOT NULL ORDER BY created_at DESC LIMIT 1",
        id,
      );
      if (!last || !contacts.canMessage(contacts.row(conversation.contact_id))) return;
      await api().markRead(last.wamid).catch((error) => log.warn(`Read receipt not sent: ${error.message}`));
    },

    async showTyping(id) {
      const conversation = row(id);
      // WhatsApp marks the chat as read when it shows "typing", so this follows the same setting.
      if (!settings.get('inbox').readReceipts || !isOpen(conversation) || !contacts.canMessage(contacts.row(conversation.contact_id))) return;
      const last = db.get(
        "SELECT wamid FROM messages WHERE conversation_id = ? AND direction = 'in' AND wamid IS NOT NULL ORDER BY created_at DESC LIMIT 1",
        id,
      );
      if (last) await api().markRead(last.wamid, { typing: true }).catch(() => {});
    },

    flow: (id) => parseJson(row(id).flow),
    setFlow(id, flow) {
      db.run('UPDATE conversations SET flow = ? WHERE id = ?', flow && JSON.stringify({ ...flow, at: now() }), id);
    },

    /** Empties a chat: its messages, calls and files. The customer and their orders stay. */
    async remove(id) {
      row(id);
      if (db.get("SELECT 1 FROM calls WHERE conversation_id = ? AND status IN ('ringing', 'active')", id)) fail('There is a call going on in this chat. End it first.');
      const files = filesIn('v.id = ?', id);
      db.tx(() => {
        db.run('DELETE FROM messages WHERE conversation_id = ?', id);
        db.run('DELETE FROM calls WHERE conversation_id = ?', id);
        db.run(
          'UPDATE conversations SET last_message_id = NULL, last_message_at = NULL, unread = 0, needs_human = 0, flow = NULL, ai_plan = NULL, suggestion = NULL WHERE id = ?',
          id,
        );
      });
      changed(id);
      emit('call.changed', {});
      await media.removeUnused(files);
    },
  };
}
