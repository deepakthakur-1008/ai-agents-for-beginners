import { formatPhone } from '../lib/places.js';
import { DAY, HOUR, MINUTE, isOpenAt, nextOpening } from '../lib/time.js';
import { fail, fill, newId, notFound, oneLine } from '../lib/util.js';
import { callingSettings, readPermission } from '../whatsapp/calling.js';

const OVER = ['missed', 'declined', 'ended', 'failed'];
const RINGS_FOR = 2 * MINUTE; // WhatsApp itself stops after about one minute.
const LONGEST = 4 * HOUR;
const FOREVER = 9e15;
const UNANSWERED_LIMIT = 4; // After this many in a row, WhatsApp takes the permission back.

const TEXT = {
  ringing: { in: 'Incoming call', out: 'Calling' },
  active: { in: 'Call in progress', out: 'Call in progress' },
  missed: { in: 'Missed call', out: 'No answer' },
  declined: { in: 'Call declined', out: 'Call declined' },
  ended: { in: 'Voice call', out: 'Voice call' },
  failed: { in: 'Call did not connect', out: 'Call did not connect' },
};
const SOURCES = { button: 'From a call button', website: 'From your website', link: 'From your call link' };

const length = (ms) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
const describe = (call) => {
  const text = TEXT[call.status][call.direction];
  return call.status === 'ended' && call.connected_at ? `${text}, ${length(call.ended_at - call.connected_at)}` : text;
};
const sourceText = (source) => SOURCES[source] ?? (source?.startsWith('template:') ? `From the message “${source.slice(9).replaceAll('_', ' ')}”` : (source ?? ''));

/**
 * Voice calls. The sound goes straight between WhatsApp and the staff member's browser (WebRTC);
 * this passes the connection details along, keeps the call log, and knows who may be called.
 */
export function callService({ db, now, emit, api, settings, alerts, contacts, conversations, messages, templates, media, jobs, lanes, notices, log }) {
  const row = (id) => db.get('SELECT * FROM calls WHERE id = ?', id) ?? notFound('That call');
  const byMeta = (id) => db.get('SELECT * FROM calls WHERE meta_id = ?', id);
  const contactOf = (call) => contacts.row(conversations.row(call.conversation_id).contact_id);
  const target = (contact) => ({ waId: contact.wa_id, bsuid: contact.bsuid });

  // Only useful while a call is going on, so these stay in memory.
  const live = new Map(); // call → { session, rings, records, told }
  const early = new Map(); // WhatsApp's ID → events that came before the call was saved here

  /**
   * Who records a call that is going on: 'whatsapp', this app by itself ('auto'), or this app when the
   * person on the call presses the button ('button').
   */
  function records(call) {
    if (OVER.includes(call.status)) return null;
    return live.get(call.id)?.records ?? (settings.get('calls').recording.when === 'button' ? 'button' : null);
  }

  function view(call) {
    const contact = contactOf(call);
    return {
      id: call.id,
      direction: call.direction,
      status: call.status,
      text: describe(call),
      conversationId: call.conversation_id,
      contact: { id: contact.id, name: contacts.displayName(contact), phone: formatPhone(contact.wa_id), practice: Boolean(contact.demo) },
      handledBy: call.handled_by,
      source: sourceText(call.source),
      startedAt: call.started_at,
      connectedAt: call.connected_at,
      endedAt: call.ended_at,
      recording: call.recording,
      records: records(call),
      session: live.get(call.id)?.session ?? null,
      rings: Boolean(live.get(call.id)?.rings),
    };
  }

  const announce = (id) => {
    const call = row(id);
    emit('call.changed', { call: view(call) });
    return call;
  };

  function setStatus(id, status, { connectedAt = null, endedAt = null, by = null } = {}) {
    db.run(
      'UPDATE calls SET status = ?, connected_at = coalesce(connected_at, ?), ended_at = coalesce(?, ended_at), handled_by = coalesce(?, handled_by) WHERE id = ?',
      status, connectedAt, endedAt, by, id,
    );
    const call = row(id);
    if (status === 'active') {
      // Talking to someone counts as answering them, and the automatic replies should not cut in afterwards.
      conversations.takeOver(call.conversation_id, { answer: call.message_id });
    }
    messages.updateContent(call.message_id, { text: describe(call), status });
    if (OVER.includes(status)) live.delete(id);
    conversations.changed(call.conversation_id);
    notices.call(view(call));
    return announce(id);
  }

  function create(conversation, direction, metaId, { by = null, at = now(), source = null } = {}) {
    const id = newId('cal');
    const messageId = messages.logCall(conversation.id, direction, { text: TEXT.ringing[direction], status: 'ringing', callId: id }, at);
    db.run(
      "INSERT INTO calls (id, meta_id, conversation_id, message_id, direction, status, handled_by, source, started_at) VALUES (?, ?, ?, ?, ?, 'ringing', ?, ?, ?)",
      id, metaId, conversation.id, messageId, direction, by, source, at,
    );
    return row(id);
  }

  // ---- Who may be called

  /** When we asked for permission since we last spoke. WhatsApp allows one request a day and two in a week, and starts again after a call. */
  function requests(contact) {
    const spoke = db.get('SELECT max(k.connected_at) AS at FROM calls k JOIN conversations v ON v.id = k.conversation_id WHERE v.contact_id = ?', contact.id).at ?? 0;
    return db
      .all(
        `SELECT m.created_at AS at FROM messages m JOIN conversations v ON v.id = m.conversation_id
         WHERE v.contact_id = ? AND m.direction = 'out' AND m.created_at > ? AND m.status != 'failed'
           AND (m.type = 'call_request' OR (m.type = 'template' AND json_extract(m.content, '$.callRequest') = 1))
         ORDER BY m.created_at DESC`,
        contact.id, Math.max(spoke, now() - 7 * DAY),
      )
      .map((m) => m.at);
  }

  /** Calls in a row that this customer did not pick up. */
  const unanswered = (contact) =>
    db.get(
      `SELECT count(*) AS n FROM calls k JOIN conversations v ON v.id = k.conversation_id
       WHERE v.contact_id = ? AND k.direction = 'out' AND k.status IN ('missed', 'declined') AND k.started_at > max(?,
         coalesce((SELECT max(n.connected_at) FROM calls n WHERE n.conversation_id = k.conversation_id), 0))`,
      contact.id, contact.call_permission_at ?? 0,
    ).n;

  const canCall = (contact) => contacts.canMessage(contact) && !contact.blocked && contact.call_permission_until > now();

  function permission(contact) {
    const until = contact.call_permission_until > now() ? contact.call_permission_until : null;
    const asked = requests(contact);
    const waits = [asked[0] && asked[0] + DAY, asked[1] && asked[1] + 7 * DAY].filter((at) => at > now());
    return {
      allowed: canCall(contact),
      permanent: until === FOREVER,
      until: until === FOREVER ? null : until,
      askedAt: asked[0] ?? null,
      askAgainAt: waits.length ? Math.max(...waits) : null,
      canAsk: !waits.length,
      unanswered: unanswered(contact),
    };
  }

  function savePermission(contactId, { allowed, until, permanent }) {
    const value = allowed ? (permanent ? FOREVER : (until ?? now() + 7 * DAY)) : null;
    if (contacts.row(contactId).call_permission_until === value) return;
    db.run('UPDATE contacts SET call_permission_until = ?, call_permission_at = ? WHERE id = ?', value, now(), contactId);
    emit('contact.changed', { id: contactId });
  }

  /** WhatsApp gives permission by itself when a customer calls, and takes it back when nobody picks up. */
  function automaticPermission(contact, { allowed, until, permanent }) {
    const before = contact.call_permission_until > now();
    savePermission(contact.id, { allowed, until, permanent });
    if (before === allowed) return;
    messages.system(
      conversations.ensure(contact.id).id,
      allowed
        ? 'This customer called you, so you may call them back during the next 7 days.'
        : 'WhatsApp no longer lets you call this customer, because your last calls were not answered. You can ask for permission again.',
    );
  }

  /** WhatsApp knows best: a customer can also change their mind in their own settings, without telling us. */
  async function refresh(contact) {
    const answer = contacts.canMessage(contact) ? await api().callPermission(target(contact)).catch((error) => log.warn(`Permission to call not checked: ${error.message}`)) : null;
    if (!answer) return permission(contact);
    const found = readPermission(answer);
    savePermission(contact.id, found);
    const known = permission(contacts.row(contact.id));
    const canAsk = found.canAsk ?? known.canAsk;
    return { ...known, canAsk, askAgainAt: canAsk ? null : (found.askAgainAt ?? known.askAgainAt) };
  }

  // ---- What WhatsApp tells us

  function connected(event) {
    const known = byMeta(event.callId);
    if (known) {
      // Our own call: the other half of the connection. The customer may still have to pick up.
      if (known.direction === 'out' && !OVER.includes(known.status)) {
        live.set(known.id, { ...live.get(known.id), session: event.session });
        announce(known.id);
      }
      return;
    }
    const contact = contacts.resolve(event.from);
    if (contact.blocked) {
      api().call('reject', { call_id: event.callId }).catch((error) => log.warn(`Blocked caller not turned away: ${error.message}`));
      return;
    }
    const conversation = conversations.ensure(contact.id);
    const at = Math.min(event.at, now());
    db.run('UPDATE conversations SET last_inbound_at = max(coalesce(last_inbound_at, 0), ?), archived = 0 WHERE id = ?', at, conversation.id);
    // Someone who calls again has hung up the first time, even if we have not heard about it yet.
    for (const old of db.all("SELECT * FROM calls WHERE conversation_id = ? AND direction = 'in' AND status = 'ringing'", conversation.id)) finish(old, 'missed');
    const call = create(conversation, 'in', event.callId, { at, source: event.source && oneLine(event.source, 120) });
    // WhatsApp repeats what it could not deliver, so this may be news about a call that is long over.
    if (at < now() - RINGS_FOR) return void finish(call, 'missed', at + MINUTE);
    live.set(call.id, { session: event.session });
    announce(call.id);
    notices.call(view(call));
  }

  function progressed(call, status) {
    if (call.status !== 'ringing') return;
    if (status === 'RINGING') {
      live.set(call.id, { ...live.get(call.id), rings: true });
      announce(call.id);
    }
    if (status === 'ACCEPTED') setStatus(call.id, 'active', { connectedAt: now() });
    if (status === 'REJECTED') finish(call, 'declined');
  }

  function terminated(call, event) {
    if (OVER.includes(call.status)) return;
    const talked = event.startedAt ?? (event.status === 'FAILED' ? null : call.connected_at);
    if (talked) return void finish(call, 'ended', event.endedAt, talked);
    if (call.direction === 'in' && call.status === 'ringing') return void finish(call, 'missed');
    // It rang and nobody picked up, or it never got as far as ringing.
    const rang = live.get(call.id)?.rings || event.status !== 'FAILED';
    finish(call, call.status === 'ringing' && rang ? 'missed' : 'failed');
  }

  function finish(call, status, endedAt = null, connectedAt = null) {
    const ended = setStatus(call.id, status, { endedAt: Math.min(endedAt ?? now(), now()), connectedAt });
    if (ended.direction === 'in' && ['missed', 'declined'].includes(status)) {
      if (status === 'missed') {
        db.run('UPDATE calls SET flagged = (SELECT 1 - needs_human FROM conversations WHERE id = ?) WHERE id = ?', ended.conversation_id, ended.id);
        db.run('UPDATE conversations SET needs_human = 1, unread = unread + 1 WHERE id = ?', ended.conversation_id);
        conversations.changed(ended.conversation_id);
      }
      lanes.add(ended.conversation_id, () => apologise(ended.id));
    }
    if (ended.direction === 'out' && ['missed', 'declined'].includes(status)) {
      const contact = contactOf(ended);
      if (canCall(contact) && unanswered(contact) >= UNANSWERED_LIMIT) automaticPermission(contact, { allowed: false });
    }
    return ended;
  }

  /** "Sorry we missed your call". Once is enough when someone tries several times. */
  async function apologise(id) {
    const call = row(id);
    const contact = contactOf(call);
    const { missed } = settings.get('calls');
    if (!missed.enabled || contact.blocked || !contacts.canMessage(contact) || !conversations.isOpen(conversations.row(call.conversation_id))) return;
    if (db.get('SELECT 1 FROM calls WHERE conversation_id = ? AND replied_at > ?', call.conversation_id, now() - 4 * HOUR)) return;
    db.run('UPDATE calls SET replied_at = ? WHERE id = ?', now(), id);
    await messages.send(contact.id, { type: 'text', text: fill(missed.text, { name: contacts.firstName(contact, ''), store: settings.get('store').name }) }, { by: 'bot' });
  }

  /** Saves the sound of a call with it. A second copy of the same call is not kept. */
  async function saveRecording(id, bytes, mime) {
    const call = row(id);
    if (call.recording) return call;
    const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone: settings.get('store').timezone, dateStyle: 'short', timeStyle: 'short' }).format(call.started_at).split(' ');
    const filename = `Call with ${contacts.displayName(contactOf(call))} ${day} ${time.replace(':', '.')}`;
    const { id: file } = await media.upload(bytes, { mime, filename, purpose: 'recording' });
    const saved = db.run('UPDATE calls SET recording = ? WHERE id = ? AND recording IS NULL', file, id).changes;
    if (!saved) {
      // Someone deleted the chat, or the same recording came in twice at the same moment.
      await media.remove(file);
      return row(id);
    }
    messages.updateContent(call.message_id, { recording: file });
    return announce(id);
  }

  jobs.handle('call_recording', async ({ id, file }) => {
    if (!db.get('SELECT 1 FROM calls WHERE id = ? AND recording IS NULL', id)) return;
    const { bytes, mime } = await api().download(file.metaId);
    await saveRecording(id, bytes, mime ?? file.mime);
  });

  async function forgetRecording(call) {
    db.run('UPDATE calls SET recording = NULL WHERE id = ?', call.id);
    messages.updateContent(call.message_id, { recording: undefined });
    await media.remove(call.recording);
    announce(call.id);
  }

  /** Events for a call we do not know yet wait a moment: they can overtake the answer that carries the call's ID. */
  function receive(event) {
    if (event.kind === 'call' && event.event === 'connect' && event.direction === 'in') return connected(event);
    const call = byMeta(event.callId);
    if (!call) return void early.set(event.callId, [...(early.get(event.callId) ?? []), event]);
    if (event.kind === 'call_status') return progressed(call, event.status);
    if (event.recording) return void jobs.replace(`recording:${call.id}`, 'call_recording', now(), { id: call.id, file: event.recording });
    if (event.event === 'connect') return connected(event);
    if (event.event === 'terminate') return terminated(call, event);
    return undefined;
  }

  function catchUp(metaId) {
    const waiting = early.get(metaId) ?? [];
    early.delete(metaId);
    waiting.forEach(receive);
  }

  // ---- Making and taking calls

  const mustBeOn = () => settings.get('calls').enabled || fail('Calls are switched off. Switch them on in Settings, Calls.', { code: 'calls_off' });
  const ongoing = (conversationId) => db.get("SELECT 1 FROM calls WHERE conversation_id = ? AND status IN ('ringing', 'active')", conversationId);

  /**
   * Connects a call. When every call is recorded, WhatsApp's own recorder joins in and tells both people.
   * If WhatsApp refuses it, or while practising, the app records the call itself.
   */
  async function join(action, details) {
    const { when, reason, language } = settings.get('calls').recording;
    if (when !== 'always' || api().mode !== 'live') {
      return { result: await api().call(action, details), records: { always: 'auto', button: 'button' }[when] ?? null };
    }
    try {
      return { result: await api().call(action, { ...details, recording: { status: 'ENABLED', purpose: reason, announcement_language: language } }), records: 'whatsapp' };
    } catch (error) {
      if (error.code !== 'meta') throw error;
      const result = await api().call(action, details);
      alerts.raise('recording', 'warning', `WhatsApp could not record a call, so this app recorded it instead: ${error.message}`);
      return { result, records: 'auto' };
    }
  }

  const push = async () => {
    await api().saveCalling(callingSettings({ calls: settings.get('calls'), hours: settings.get('hours'), timezone: settings.get('store').timezone }));
  };

  // ---- The call log

  const FROM = 'FROM calls k JOIN conversations v ON v.id = k.conversation_id JOIN contacts c ON c.id = v.contact_id';
  // Missed, and nobody has written, called or ticked it off since.
  const OPEN = `(k.direction = 'in' AND k.status = 'missed' AND k.done_at IS NULL AND coalesce(v.last_agent_at, 0) < k.started_at)`;
  const FILTERS = { all: '1 = 1', missed: "k.direction = 'in' AND k.status = 'missed'", in: "k.direction = 'in'", out: "k.direction = 'out'" };

  return {
    row,
    view,
    canCall,
    receive,
    savePermission,
    automaticPermission,

    /** Calls that are ringing or going on now. */
    current: () => db.all("SELECT * FROM calls WHERE status IN ('ringing', 'active') ORDER BY started_at").map(view),

    list({ filter = 'all', q = '', offset = 0, limit = 60 } = {}) {
      const where = [conversations.visible(), FILTERS[filter] ?? FILTERS.all];
      const params = [];
      if (q.trim()) {
        const text = `%${q.trim().replace(/[%_\\]/g, '\\$&')}%`;
        const digits = q.replace(/\D/g, '');
        where.push(`(c.name LIKE ? ESCAPE '\\' OR c.profile_name LIKE ? ESCAPE '\\' OR c.username LIKE ? ESCAPE '\\'${digits.length > 2 ? ' OR c.wa_id LIKE ?' : ''})`);
        params.push(text, text, text, ...(digits.length > 2 ? [`%${digits}%`] : []));
      }
      const size = Math.min(200, Number(limit) || 60);
      const rows = db.all(
        `SELECT k.*, ${OPEN} AS open ${FROM} WHERE ${where.join(' AND ')} ORDER BY k.started_at DESC, k.rowid DESC LIMIT ? OFFSET ?`,
        ...params, size + 1, Number(offset) || 0,
      );
      return { calls: rows.slice(0, size).map((call) => ({ ...view(call), open: Boolean(call.open) })), more: rows.length > size, missed: this.missed() };
    },

    /** How many customers called, got no answer, and are still waiting. */
    missed: () => db.get(`SELECT count(DISTINCT k.conversation_id) AS n ${FROM} WHERE ${OPEN} AND ${conversations.visible()}`).n,

    /** Ticks off every missed call from this customer. */
    done(id) {
      const { conversation_id: chat } = row(id);
      const open = db.all(`SELECT k.* ${FROM} WHERE ${OPEN} AND k.conversation_id = ? ORDER BY k.started_at`, chat);
      db.tx(() => {
        db.run("UPDATE calls SET done_at = ? WHERE conversation_id = ? AND direction = 'in' AND status = 'missed' AND done_at IS NULL", now(), chat);
        db.run('UPDATE conversations SET unread = max(0, unread - ?) WHERE id = ?', open.length, chat);
        // When a call is the only reason the chat is waiting, it stops waiting.
        const flagged = open.find((call) => call.flagged);
        const wrote = flagged && db.get("SELECT 1 FROM messages WHERE conversation_id = ? AND direction = 'in' AND type != 'call' AND created_at >= ?", chat, flagged.started_at);
        if (flagged && !wrote) db.run('UPDATE conversations SET needs_human = 0 WHERE id = ?', chat);
      });
      conversations.changed(chat);
      return view(announce(id));
    },

    /** Everything the app shows before a call: whether it is allowed, and if not, how to get there. */
    async state(conversationId) {
      const conversation = conversations.row(conversationId);
      const contact = contacts.row(conversation.contact_id);
      const problem = contact.blocked ? 'blocked' : contacts.canMessage(contact) ? null : contact.demo ? 'practice' : 'offline';
      const how = conversations.isOpen(conversation) ? 'question' : templates.starter('call_permission') ? 'template' : null;
      return {
        ...(await refresh(contact)),
        on: settings.get('calls').enabled,
        /** Why nobody can be called on WhatsApp here, whatever the customer allows. */
        problem,
        how: problem ? null : how,
        // Practice customers have made-up numbers that must not be dialled.
        phone: contact.wa_id && !contact.demo ? formatPhone(contact.wa_id) : '',
      };
    },

    async ask(conversationId, text, user) {
      mustBeOn();
      const conversation = conversations.row(conversationId);
      const contact = contacts.row(conversation.contact_id);
      if (canCall(contact)) fail('This customer already allows you to call them.');
      if (!permission(contact).canAsk) fail('You already asked this customer. WhatsApp allows one request a day and two in a week.', { code: 'asked' });
      if (conversations.isOpen(conversation)) {
        return messages.reply(conversationId, { type: 'call_request', text: oneLine(text, 1024) || 'May we call you on WhatsApp?' }, { user });
      }
      const template = templates.starter('call_permission');
      if (!template) {
        fail('More than 24 hours have passed since this customer last wrote, so WhatsApp only takes an approved template. Send “call permission” for approval under Marketing, Templates.', { code: 'no_template' });
      }
      return messages.reply(conversationId, templates.message(template, { name: contacts.firstName(contact), store: settings.get('store').name }), { user });
    },

    async start(conversationId, sdp, user) {
      mustBeOn();
      const conversation = conversations.row(conversationId);
      const contact = contacts.row(conversation.contact_id);
      if (contact.blocked) fail('You blocked this person. Unblock them to call.', { code: 'blocked' });
      if (!contacts.canMessage(contact)) fail(contact.demo ? 'This is a practice customer.' : 'WhatsApp is not connected yet.');
      if (!canCall(contact)) fail('This customer has not allowed you to call them. Ask for permission first.', { code: 'call_permission' });
      if (ongoing(conversationId)) fail('There is already a call with this customer.');
      let joined;
      try {
        joined = await join('connect', { ...(contact.wa_id ? { to: contact.wa_id } : { recipient: contact.bsuid }), session: { sdp_type: 'offer', sdp } });
      } catch (error) {
        if (error.detail?.code === 138006) savePermission(contact.id, { allowed: false });
        throw error;
      }
      const metaId = joined.result.calls[0].id;
      const call = create(conversation, 'out', metaId, { by: user.id });
      live.set(call.id, { records: joined.records });
      announce(call.id);
      catchUp(metaId);
      return view(row(call.id));
    },

    async answer(id, sdp, user) {
      const call = row(id);
      if (call.status !== 'ringing' || call.direction !== 'in') fail('That call has already been answered or has ended.', { status: 409 });
      // Said at once, so two people cannot both pick up.
      setStatus(id, 'active', { by: user.id, connectedAt: now() });
      const details = { call_id: call.meta_id, session: { sdp_type: 'answer', sdp } };
      try {
        // Connecting the sound first means nobody misses the first word. The call works without it too.
        await api().call('pre_accept', details).catch((error) => log.warn(`Call not prepared: ${error.message}`));
        const joined = await join('accept', details);
        if (live.has(id)) live.set(id, { ...live.get(id), records: joined.records });
      } catch (error) {
        if (!OVER.includes(row(id).status)) finish(row(id), 'failed');
        throw error;
      }
      return view(row(id));
    },

    async end(id) {
      const call = row(id);
      if (OVER.includes(call.status)) return view(call);
      const decline = call.status === 'ringing' && call.direction === 'in';
      await api().call(decline ? 'reject' : 'terminate', { call_id: call.meta_id }).catch((error) => log.warn(`Call not ended at WhatsApp: ${error.message}`));
      const latest = row(id);
      if (OVER.includes(latest.status)) return view(latest);
      return view(finish(latest, decline ? 'declined' : latest.status === 'active' ? 'ended' : 'missed'));
    },

    // ---- Recording

    /** The app starts to record. Once in each call, the customer reads it in the chat too, if WhatsApp still allows a message. */
    async record(id) {
      const call = row(id);
      const { when, text } = settings.get('calls').recording;
      if (when === 'never') fail('Recording is switched off. Switch it on in Settings, Calls.', { code: 'recording_off' });
      if (call.status !== 'active') fail('That call has ended.', { status: 409 });
      const contact = contactOf(call);
      if (!live.get(id)?.told && contacts.canMessage(contact) && conversations.isOpen(conversations.row(call.conversation_id))) {
        live.set(id, { ...live.get(id), told: true });
        await messages.send(contact.id, { type: 'text', text: fill(text, { name: contacts.firstName(contact, ''), store: settings.get('store').name }) }, { by: 'bot' });
      }
      return view(row(id));
    },

    /** Takes what the browser recorded. It can come long after the call, when the connection was lost. */
    async keepRecording(id, bytes, mime) {
      const call = row(id);
      if (!call.connected_at) fail('Nobody was on that call.');
      return view(await saveRecording(id, bytes, mime));
    },

    async removeRecording(id) {
      const call = row(id);
      if (call.recording) await forgetRecording(call);
    },

    // ---- Settings

    /** Tells WhatsApp whether and when customers may call. */
    push,

    /** The opening hours or the time zone changed, and WhatsApp keeps its own copy of them. */
    async follow() {
      if (api().mode !== 'live') return;
      try {
        await push();
        alerts.clear('calling');
      } catch (error) {
        alerts.raise('calling', 'warning', `WhatsApp did not take your new hours for calls. ${error.message}`);
      }
    },
    /** Saves the choices in Settings, unless WhatsApp refuses them. */
    async update(input) {
      const before = structuredClone(settings.get('calls'));
      const { announcement } = input?.recording ?? {};
      if (announcement && !media.row(announcement).mime.startsWith('audio/')) fail('Record your announcement again.');
      const saved = settings.update('calls', input);
      try {
        await push();
      } catch (error) {
        settings.save('calls', before);
        throw error;
      }
      const old = before.recording.announcement;
      if (old && old !== saved.recording.announcement) await media.remove(old);
      alerts.clear('calling');
      return saved;
    },
    /** When customers reach nobody because the shop is closed. */
    closedUntil() {
      const hours = settings.get('hours');
      const { timezone } = settings.get('store');
      return settings.get('calls').hours === 'always' || isOpenAt(hours, now(), timezone) ? null : nextOpening(hours, now(), timezone);
    },

    /** Numbers for the reports. Calls customers make are free; ours are billed for every six seconds. */
    stats(since, demo) {
      const rows = db.all(`SELECT k.* ${FROM} WHERE k.started_at >= ? AND c.demo = ? AND k.status NOT IN ('ringing', 'active')`, since, demo);
      const talk = (call) => (call.connected_at ? Math.max(0, call.ended_at - call.connected_at) : 0);
      const received = rows.filter((k) => k.direction === 'in');
      const made = rows.filter((k) => k.direction === 'out');
      return {
        received: received.length,
        answered: received.filter((k) => k.connected_at).length,
        missed: received.filter((k) => k.status === 'missed').length,
        made: made.length,
        reached: made.filter((k) => k.connected_at).length,
        talkTime: rows.reduce((sum, k) => sum + talk(k), 0),
        billedMinutes: made.reduce((sum, k) => sum + Math.ceil(talk(k) / 6000), 0) / 10,
      };
    },

    /** Adds a finished call from the past, for the sample shop. */
    seed({ conversation, direction, at, seconds, source, by }) {
      const { id } = create(conversation, direction, null, { at, source });
      const incoming = direction === 'in';
      const missed = incoming && !seconds;
      db.run(
        'UPDATE calls SET status = ?, connected_at = ?, ended_at = ?, handled_by = ?, flagged = ? WHERE id = ?',
        seconds ? 'ended' : 'missed', seconds ? at : null, at + (seconds || 40) * 1000, missed ? null : by, missed, id,
      );
      const call = row(id);
      messages.updateContent(call.message_id, { text: describe(call), status: call.status });
      if (incoming) db.run('UPDATE conversations SET last_inbound_at = max(coalesce(last_inbound_at, 0), ?) WHERE id = ?', at, conversation.id);
      if (missed) db.run('UPDATE conversations SET unread = unread + 1, needs_human = 1 WHERE id = ?', conversation.id);
    },

    // ---- Housekeeping

    /** Closes calls whose end was never reported. */
    sweep() {
      for (const call of db.all("SELECT * FROM calls WHERE status IN ('ringing', 'active') AND started_at < ?", now() - RINGS_FOR)) {
        if (call.status === 'ringing') finish(call, 'missed');
        else if (call.started_at < now() - LONGEST) finish(call, 'ended');
      }
      for (const [id, events] of early) if (events.every((e) => (e.at ?? 0) < now() - RINGS_FOR)) early.delete(id);
    },
    /** Without the details that were in memory, a ringing call can no longer be answered. A conversation simply goes on. */
    recover() {
      for (const call of db.all("SELECT * FROM calls WHERE status = 'ringing'")) finish(call, 'missed');
      this.sweep();
    },
    async forgetOld() {
      const { keepDays } = settings.get('calls').recording;
      for (const call of db.all('SELECT * FROM calls WHERE recording IS NOT NULL AND started_at < ?', now() - keepDays * DAY)) await forgetRecording(call);
    },
  };
}
