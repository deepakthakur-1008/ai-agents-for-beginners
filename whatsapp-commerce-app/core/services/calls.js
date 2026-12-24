import { MINUTE } from '../lib/time.js';
import { fail, newId, notFound } from '../lib/util.js';

const length = (ms) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/**
 * Voice calls. The sound goes straight between Meta and the staff member's browser (WebRTC);
 * this only passes the connection details along and keeps the call log.
 */
export function callService({ db, now, emit, api, contacts, conversations, messages }) {
  const row = (id) => db.get('SELECT * FROM calls WHERE id = ?', id) ?? notFound('That call');
  const byMeta = (id) => db.get('SELECT * FROM calls WHERE meta_id = ?', id);
  // Connection details are only useful for a minute, so they stay in memory.
  const sessions = new Map();

  function view(call) {
    const contact = contacts.row(conversations.row(call.conversation_id).contact_id);
    return {
      id: call.id,
      direction: call.direction,
      status: call.status,
      conversationId: call.conversation_id,
      contact: { id: contact.id, name: contacts.displayName(contact) },
      handledBy: call.handled_by,
      startedAt: call.started_at,
      connectedAt: call.connected_at,
      session: sessions.get(call.id) ?? null,
    };
  }

  const TEXT = {
    ringing: { in: 'Incoming call', out: 'Calling' },
    active: { in: 'Call in progress', out: 'Call in progress' },
    missed: { in: 'Missed call', out: 'No answer' },
    declined: { in: 'Call declined', out: 'Call declined' },
    ended: { in: 'Voice call', out: 'Voice call' },
    failed: { in: 'Call did not connect', out: 'Call did not connect' },
  };

  function describe(call) {
    const base = TEXT[call.status][call.direction];
    return call.status === 'ended' && call.connected_at ? `${base}, ${length(call.ended_at - call.connected_at)}` : base;
  }

  function setStatus(id, status, extra = {}) {
    db.run(
      'UPDATE calls SET status = ?, connected_at = coalesce(?, connected_at), ended_at = coalesce(?, ended_at), handled_by = coalesce(?, handled_by) WHERE id = ?',
      status, extra.connectedAt ?? null, extra.endedAt ?? null, extra.by ?? null, id,
    );
    const call = row(id);
    messages.updateContent(call.message_id, { text: describe(call), status });
    if (['missed', 'declined', 'ended', 'failed'].includes(status)) sessions.delete(id);
    emit('call.changed', { call: view(call) });
    return call;
  }

  function create(conversation, direction, metaId, by = null) {
    const id = newId('cal');
    const messageId = messages.logCall(conversation.id, direction, { text: TEXT.ringing[direction], status: 'ringing', callId: id }, now());
    db.run(
      "INSERT INTO calls (id, meta_id, conversation_id, message_id, direction, status, handled_by, started_at) VALUES (?, ?, ?, ?, ?, 'ringing', ?, ?)",
      id, metaId, conversation.id, messageId, direction, by, now(),
    );
    return row(id);
  }

  return {
    row,
    view,
    ringing: () => db.all("SELECT * FROM calls WHERE status IN ('ringing', 'active') AND started_at > ?", now() - 60 * MINUTE).map(view),

    canCall(contact) {
      return contacts.canMessage(contact) && contact.call_permission_until > now();
    },

    async start(conversationId, sdp, user) {
      const conversation = conversations.row(conversationId);
      const contact = contacts.row(conversation.contact_id);
      if (!contacts.canMessage(contact)) fail(contact.demo ? 'This is a practice customer.' : 'WhatsApp is not connected yet.');
      if (!this.canCall(contact)) fail('This customer has not allowed you to call them. Ask for permission first.', { code: 'call_permission' });
      if (!contact.wa_id) fail('This customer hides their number, so ask them to call you.');
      const result = await api().call('connect', { to: contact.wa_id, session: { sdp_type: 'offer', sdp } });
      const call = create(conversation, 'out', result.calls[0].id, user.id);
      emit('call.changed', { call: view(call) });
      return view(call);
    },

    async answer(id, sdp, user) {
      const call = row(id);
      if (call.status !== 'ringing' || call.direction !== 'in') fail('That call has already been answered or has ended.');
      setStatus(id, 'active', { by: user.id, connectedAt: now() });
      try {
        const session = { sdp_type: 'answer', sdp };
        await api().call('pre_accept', { call_id: call.meta_id, session });
        await api().call('accept', { call_id: call.meta_id, session });
      } catch (error) {
        setStatus(id, 'failed', { endedAt: now() });
        throw error;
      }
      return view(row(id));
    },

    async end(id) {
      const call = row(id);
      if (!['ringing', 'active'].includes(call.status)) return view(call);
      const decline = call.status === 'ringing' && call.direction === 'in';
      await api().call(decline ? 'reject' : 'terminate', { call_id: call.meta_id }).catch(() => {});
      return view(setStatus(id, decline ? 'declined' : call.status === 'active' ? 'ended' : 'missed', { endedAt: now() }));
    },

    receive(event) {
      if (event.kind === 'call_status') {
        const call = byMeta(event.callId);
        if (call && event.status === 'REJECTED' && call.status === 'ringing') setStatus(call.id, 'declined', { endedAt: now() });
        return;
      }
      if (event.event === 'connect') {
        const known = byMeta(event.callId);
        if (known) {
          // The customer picked up a call we made: their half of the connection details.
          sessions.set(known.id, event.session);
          setStatus(known.id, 'active', { connectedAt: now() });
          return;
        }
        const contact = contacts.resolve(event.from);
        if (contact.blocked) return;
        const conversation = conversations.ensure(contact.id);
        db.run('UPDATE conversations SET last_inbound_at = max(coalesce(last_inbound_at, 0), ?) WHERE id = ?', event.at, conversation.id);
        const call = create(conversation, 'in', event.callId);
        sessions.set(call.id, event.session);
        conversations.changed(conversation.id);
        emit('call.changed', { call: view(call) });
        return;
      }
      if (event.event === 'terminate') {
        const call = byMeta(event.callId);
        if (!call || !['ringing', 'active'].includes(call.status)) return;
        setStatus(call.id, call.status === 'active' ? 'ended' : event.status === 'FAILED' && call.direction === 'out' ? 'failed' : 'missed', { endedAt: now() });
        if (call.direction === 'in' && call.status === 'ringing') {
          db.run('UPDATE conversations SET needs_human = 1, unread = unread + 1 WHERE id = ?', call.conversation_id);
          conversations.changed(call.conversation_id);
        }
      }
    },

    savePermission(contactId, { allowed, until, permanent }) {
      db.run('UPDATE contacts SET call_permission_until = ? WHERE id = ?', allowed ? (permanent ? 9e15 : (until ?? now() + 7 * 24 * 60 * MINUTE)) : null, contactId);
    },

    /** Calls left ringing when the app stopped are over by now. */
    recover() {
      for (const call of db.all("SELECT id, status FROM calls WHERE status IN ('ringing', 'active')")) {
        setStatus(call.id, call.status === 'active' ? 'ended' : 'missed', { endedAt: now() });
      }
    },
  };
}
