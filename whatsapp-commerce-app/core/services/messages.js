import { HOUR, MINUTE } from '../lib/time.js';
import { clean, clip, fail, isHttpUrl, listOf, newId, notFound, pageOf, parseJson } from '../lib/util.js';
import { buildPayload, checkMessage, filesToUpload, previewText } from '../whatsapp/message.js';
import { explainError } from '../whatsapp/errors.js';
import { NOT_TAKEN, uploadType } from '../whatsapp/limits.js';

const RANK = { sending: 0, accepted: 1, sent: 2, delivered: 3, read: 4 };
const IN_CHATS = 'FROM messages m JOIN conversations v ON v.id = m.conversation_id JOIN contacts c ON c.id = v.contact_id';
const UPLOAD_LIFE = 25 * 24 * HOUR; // Meta deletes uploaded files after 30 days.
const BLOCKED = 'You blocked this person. Unblock them to send a message.';

export function messageService({ db, now, emit, api, contacts, conversations, media, settings, publicUrl, log }) {
  const row = (id) => db.get('SELECT * FROM messages WHERE id = ?', id) ?? notFound('That message');
  const byWamid = (wamid) => db.get('SELECT * FROM messages WHERE wamid = ?', wamid);
  /** Written by someone from the team or by the AI, not by a menu or a broadcast. */
  const isAnswer = (message) => message.direction === 'out' && !message.campaign_id && !['bot', 'broadcast'].includes(message.sent_by);

  function quote(wamid) {
    const target = wamid && byWamid(wamid);
    if (!target) return null;
    if (target.revoked || target.hidden) return { id: target.id, direction: target.direction, type: 'text', text: 'This message was deleted' };
    const content = parseJson(target.content, {});
    return {
      id: target.id,
      direction: target.direction,
      type: target.type,
      text: clip(previewText({ type: target.type, ...content }), 140),
      media: ['image', 'sticker'].includes(target.type) ? content.media : undefined,
    };
  }

  function view(m) {
    return {
      id: m.id,
      wamid: m.wamid,
      conversationId: m.conversation_id,
      direction: m.direction,
      type: m.type,
      content: m.revoked ? {} : parseJson(m.content, {}),
      status: m.status,
      error: parseJson(m.error),
      sentBy: m.sent_by,
      replyTo: quote(m.reply_to),
      reactions: { customer: m.customer_reaction, ours: m.our_reaction },
      starred: Boolean(m.starred),
      edited: Boolean(m.edited),
      deleted: Boolean(m.revoked),
      campaignId: m.campaign_id,
      at: m.created_at,
      deliveredAt: m.delivered_at,
      readAt: m.read_at,
    };
  }

  const changed = (id) => emit('message.changed', { message: view(row(id)) });

  /**
   * Where something from the customer goes in the chat. WhatsApp only tells the second, its clock may differ from ours,
   * and the news takes a moment to get here. So it could land above what we had sent before it came in, as if that were
   * the answer. Only what was held up for longer, such as while the app was off, goes where it belongs in time.
   */
  function placeOf(conversationId, at) {
    if (at < now() - MINUTE) return at;
    const ours = db.get("SELECT created_at AS at FROM messages WHERE conversation_id = ? AND direction != 'in' ORDER BY created_at DESC LIMIT 1", conversationId);
    return Math.max(at, ours?.at ?? 0);
  }

  function insert({ conversation, direction, message, wamid = null, replyTo = null, status = null, by = null, campaignId = null, at = now() }) {
    const { type, ...content } = message;
    const id = newId('msg');
    const time = direction === 'in' ? placeOf(conversation.id, at) : at;
    db.run(
      `INSERT INTO messages (id, conversation_id, wamid, direction, type, content, text, reply_to, status, sent_by, campaign_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, conversation.id, wamid, direction, type, JSON.stringify(content), clean(previewText(message), 5000), replyTo, status, by, campaignId, time,
    );
    if (type !== 'system') {
      db.run(
        'UPDATE conversations SET last_message_id = ?, last_message_at = ? WHERE id = ? AND coalesce(last_message_at, 0) <= ?',
        id, time, conversation.id, time,
      );
    }
    return id;
  }

  const announce = (id) => {
    const message = view(row(id));
    emit('message.new', { message });
    conversations.changed(message.conversationId);
    return message;
  };

  const sender = () => (api().mode === 'live' ? settings.get('whatsapp').phoneNumberId : 'practice');

  /** Uploads each file to Meta once and remembers the ID. Carousel photos must be public links instead. */
  async function prepareFiles(message) {
    const files = {};
    for (const id of filesToUpload(message)) {
      const known = db.get('SELECT * FROM meta_uploads WHERE source = ? AND number = ? AND uploaded_at > ?', id, sender(), now() - UPLOAD_LIFE);
      if (known) {
        files[id] = { id: known.meta_id };
        continue;
      }
      const { bytes, mime, filename } = await media.read(id);
      const number = sender();
      const metaId = await api().upload(bytes, uploadType(mime, filename) ?? fail(NOT_TAKEN), filename);
      db.run('INSERT OR REPLACE INTO meta_uploads (source, number, meta_id, uploaded_at) VALUES (?, ?, ?, ?)', id, number, metaId, now());
      files[id] = { id: metaId };
    }
    for (const card of message.cards ?? []) files[card.media] = { link: media.url(card.media, publicUrl()) };
    return files;
  }

  async function deliver(id) {
    const saved = row(id);
    const message = { type: saved.type, ...parseJson(saved.content, {}) };
    const contact = contacts.row(conversations.row(saved.conversation_id).contact_id);
    let asked = false;
    try {
      const files = await prepareFiles(message);
      const payload = buildPayload(message, { waId: contact.wa_id, bsuid: contact.bsuid }, {
        files,
        replyTo: saved.reply_to,
        catalogId: settings.get('whatsapp').catalogId,
        tag: saved.campaign_id ? `campaign:${saved.campaign_id}` : undefined,
      });
      asked = true;
      const sent = await api().send(payload);
      db.tx(() => {
        db.run("UPDATE messages SET wamid = ?, status = 'accepted', error = NULL, sent_at = ? WHERE id = ?", sent.wamid, now(), id);
        if (sent.bsuid && !contact.bsuid) db.run('UPDATE OR IGNORE contacts SET bsuid = ? WHERE id = ?', sent.bsuid, contact.id);
      });
      catchUp(sent.wamid);
    } catch (error) {
      if (!error.status) log.error(error);
      const detail = error.detail ?? { message: error.status ? error.message : 'Something went wrong while this was being sent.', fix: '' };
      // As long as only a file was on its way, trying again cannot repeat the message.
      const retry = Boolean((error.retry ?? detail.retry) || (!asked && error.code === 'timeout'));
      db.run("UPDATE messages SET status = 'failed', error = ? WHERE id = ?", JSON.stringify({ ...detail, retry }), id);
    }
    if (db.get('SELECT 1 FROM messages WHERE id = ?', id)) changed(id);
  }

  function mustReach(contact) {
    if (contacts.canMessage(contact)) return;
    if (contact.demo) fail('This is a practice customer, so real messages cannot be sent to them.', { code: 'practice_only' });
    fail('WhatsApp is not connected yet. Until it is, write to this customer from your own WhatsApp.', { code: 'not_connected' });
  }

  /**
   * Sends a message and saves it in the chat. Problems on WhatsApp's side do not throw:
   * the saved message comes back with status "failed" and a reason.
   */
  async function send(contactId, message, { by = null, replyTo = null, campaignId = null } = {}) {
    checkMessage(message);
    const contact = contacts.row(contactId);
    const conversation = conversations.ensure(contactId);
    if (contact.blocked) fail(BLOCKED, { code: 'blocked' });
    mustReach(contact);
    if (message.type !== 'template' && !conversations.isOpen(conversation)) {
      fail('More than 24 hours have passed since this customer last wrote. Send a template instead.', { code: 'window_closed' });
    }
    if (['product', 'products'].includes(message.type) && !settings.get('whatsapp').catalogId) {
      fail('Connect a Meta catalog in Settings first.');
    }
    const quoted = replyTo ? row(replyTo).wamid : null;
    const id = insert({ conversation, direction: 'out', message, replyTo: quoted, status: 'sending', by, campaignId });
    announce(id);
    await deliver(id);
    return view(row(id));
  }

  /** WhatsApp promises no order, so news about a message may be here first. Then it waits for that message, for a day at most. */
  function keepNews(wamid, event) {
    db.run('INSERT INTO early_news (wamid, event, received_at) VALUES (?, ?, ?)', wamid, JSON.stringify(event), now());
  }
  function catchUp(wamid) {
    const early = db.all('SELECT event FROM early_news WHERE wamid = ? ORDER BY rowid', wamid).map((news) => parseJson(news.event));
    if (!early.length) return;
    db.run('DELETE FROM early_news WHERE wamid = ?', wamid);
    for (const event of early) ({ status: applyStatus, reaction: react, edit, revoke })[event.kind](event);
  }

  function react(event) {
    if (!event.target) return;
    const target = byWamid(event.target);
    if (!target) return void keepNews(event.target, event);
    db.run('UPDATE messages SET customer_reaction = ? WHERE id = ?', event.emoji || null, target.id);
    changed(target.id);
  }

  function edit(event) {
    if (!event.target || !event.content) return;
    const target = byWamid(event.target);
    if (!target) return void keepNews(event.target, event);
    if (target.revoked || target.hidden) return;
    const { type, ...content } = event.content;
    db.run(
      'UPDATE messages SET type = ?, content = ?, text = ?, edited = 1 WHERE id = ?',
      type, JSON.stringify(content), clean(previewText(event.content), 5000), target.id,
    );
    changed(target.id);
    conversations.changed(target.conversation_id);
  }

  function revoke(event) {
    if (!event.target) return;
    const target = byWamid(event.target);
    if (!target) return void keepNews(event.target, event);
    db.run('UPDATE messages SET revoked = 1 WHERE id = ?', target.id);
    empty(target);
    changed(target.id);
    conversations.changed(target.conversation_id);
  }

  function applyStatus(event) {
    const message = byWamid(event.wamid);
    if (!message) return void keepNews(event.wamid, event);
    if (event.pricing) {
      db.run(
        'UPDATE messages SET category = ?, billable = ? WHERE id = ?',
        event.pricing.category ?? null, event.pricing.billable ?? null, message.id,
      );
    }
    if (event.status === 'failed') {
      const error = explainError(event.error ?? {});
      db.run("UPDATE messages SET status = 'failed', error = ? WHERE id = ?", JSON.stringify(error), message.id);
      if (isAnswer(message)) conversations.missed(message);
      if (error.code === 131050) {
        const { contact_id: contactId } = conversations.row(message.conversation_id);
        contacts.setMarketing(contactId, false);
      }
    } else if ((RANK[event.status] ?? 0) > (RANK[message.status] ?? 0)) {
      db.run(
        `UPDATE messages SET status = ?, delivered_at = CASE WHEN ? >= 3 THEN coalesce(delivered_at, ?) ELSE delivered_at END,
           read_at = CASE WHEN ? = 4 THEN ? ELSE read_at END WHERE id = ?`,
        event.status, RANK[event.status], event.at, RANK[event.status], event.at, message.id,
      );
    }
    changed(message.id);
    const conversation = conversations.row(message.conversation_id);
    if (conversation.last_message_id === message.id) conversations.changed(conversation.id);
    if (message.campaign_id) emit('campaign.changed', { id: message.campaign_id });
  }

  /** Really deletes what a message said and showed. Only the place where it was stays. */
  function empty({ id, type, direction, content }) {
    // How often we asked for permission to call, and whether the AI introduced itself, still counts.
    const { media: file, callRequest, introduction } = parseJson(content, {});
    db.run('UPDATE messages SET content = ?, text = NULL, starred = 0 WHERE id = ?', JSON.stringify({ callRequest, introduction }), id);
    // Our own stickers are there to be sent again.
    if (file && !(type === 'sticker' && direction === 'out')) media.removeUnused([file]).catch((error) => log.error(error));
  }

  return {
    row,
    view,
    send,
    applyStatus,
    byWamid,

    /** Takes back a message that never left, so it can be sent again later. */
    discard(id) {
      const { conversation_id: conversationId } = row(id);
      db.run('DELETE FROM messages WHERE id = ?', id);
      conversations.findLast(conversationId);
      emit('message.removed', { id, conversationId });
      conversations.changed(conversationId);
    },

    /** Saves a message from a customer. Returns null when Meta sends the same one twice, or the shop blocked them. */
    receive(event) {
      return db.tx(() => {
        if (byWamid(event.wamid)) return null;
        const contact = contacts.resolve(event.from);
        if (contact.blocked) return void contacts.turnAway(contact);
        const conversation = conversations.ensure(contact.id);
        const first = !conversation.last_inbound_at;
        const content = { ...event.content, ...(event.forwarded && { forwarded: true }), ...(event.product && { about: event.product }) };
        const { at } = event;
        const id = insert({ conversation, direction: 'in', message: content, wamid: event.wamid, replyTo: event.replyTo, at });
        db.run(
          `UPDATE conversations SET last_inbound_at = max(coalesce(last_inbound_at, 0), ?), unread = unread + 1, archived = 0,
             referral = coalesce(?, referral), free_until = CASE WHEN ? THEN ? ELSE free_until END WHERE id = ?`,
          at, event.referral && JSON.stringify(event.referral), Boolean(event.referral), at + 72 * HOUR, conversation.id,
        );
        catchUp(event.wamid);
        const message = announce(id);
        // Taken back before it got here, so there is nothing to answer.
        if (message.deleted) return null;
        return { message, contact, conversation: conversations.row(conversation.id), first };
      });
    },

    /** A message the owner typed in the WhatsApp Business app on their phone. Like an answer from here, it takes over from the automatic replies. */
    echo(event) {
      if (byWamid(event.wamid)) return null;
      const contact = contacts.resolve(event.to);
      const conversation = conversations.ensure(contact.id);
      const id = insert({ conversation, direction: 'out', message: event.content, wamid: event.wamid, status: 'sent', by: 'phone', at: event.at });
      conversations.takeOver(conversation.id, { answer: id, at: event.at });
      return announce(id);
    },

    /** Downloads the photo, video or file in a message we received. */
    async fetchFile(id) {
      const { metaId, media: known, mime, filename } = parseJson(row(id).content, {});
      if (!metaId || known) return;
      let found = { fileError: true };
      try {
        const file = await api().download(metaId);
        found = { media: file.mediaId ?? (await media.save(file.bytes, { mime: file.mime ?? mime, filename })), metaId: undefined, fileError: undefined };
      } catch (error) {
        log.warn(`Could not download a file from WhatsApp: ${error.message}`);
      }
      const message = db.get('SELECT * FROM messages WHERE id = ?', id);
      // Meanwhile the customer may have deleted it, or someone emptied the whole chat.
      if (message && !message.revoked && !message.hidden) this.updateContent(id, found);
      else if (found.media) await media.removeUnused([found.media]);
    },

    react,
    edit,
    revoke,

    list(conversationId, { before, limit } = {}) {
      conversations.row(conversationId);
      const cursor = before ? row(before) : null;
      const { limit: size } = pageOf({ limit }, 50, 100);
      const rows = db.all(
        `SELECT * FROM messages WHERE conversation_id = ? AND hidden = 0
           ${cursor ? 'AND (created_at < ? OR (created_at = ? AND rowid < (SELECT rowid FROM messages WHERE id = ?)))' : ''}
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        conversationId, ...(cursor ? [cursor.created_at, cursor.created_at, cursor.id] : []), size + 1,
      );
      return { messages: rows.slice(0, size).reverse().map(view), more: rows.length > size };
    },

    /** Reply as a person: takes over from the automatic replies for a while. */
    async reply(conversationId, message, { user, replyTo }) {
      const conversation = conversations.row(conversationId);
      const sent = await send(conversation.contact_id, message, { by: user.id, replyTo });
      // What did not go out is no answer, so then the customer is still waiting.
      if (sent.status !== 'failed') conversations.takeOver(conversationId, { answer: sent.id });
      conversations.changed(conversationId);
      return sent;
    },

    async retry(id) {
      const message = row(id);
      if (message.status !== 'failed') return view(message);
      const conversation = conversations.row(message.conversation_id);
      const contact = contacts.row(conversation.contact_id);
      if (contact.blocked) fail(BLOCKED, { code: 'blocked' });
      mustReach(contact);
      if (message.type !== 'template' && !conversations.isOpen(conversation)) {
        fail('More than 24 hours have passed since this customer last wrote. Send a template instead.', { code: 'window_closed' });
      }
      db.run("UPDATE messages SET status = 'sending', error = NULL, wamid = NULL WHERE id = ?", id);
      // Perhaps WhatsApp could not use what it got the first time.
      for (const file of filesToUpload({ type: message.type, ...parseJson(message.content, {}) })) db.run('DELETE FROM meta_uploads WHERE source = ?', file);
      changed(id);
      await deliver(id);
      const sent = view(row(id));
      if (sent.status !== 'failed' && isAnswer(message)) conversations.takeOver(conversation.id, { answer: id });
      conversations.changed(conversation.id);
      return sent;
    },

    /** Puts our own emoji on a message, or takes it off when emoji is empty. */
    async reactTo(id, emoji) {
      const message = row(id);
      if (!message.wamid) fail('This message has not reached WhatsApp yet.');
      const conversation = conversations.row(message.conversation_id);
      const contact = contacts.row(conversation.contact_id);
      mustReach(contact);
      if (!conversations.isOpen(conversation)) fail('You can react within 24 hours of the customer’s last message.', { code: 'window_closed' });
      const reaction = clean(emoji, 16);
      await api().send({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...(contact.wa_id ? { to: contact.wa_id } : { recipient: contact.bsuid }),
        type: 'reaction',
        reaction: { message_id: message.wamid, emoji: reaction },
      });
      db.run('UPDATE messages SET our_reaction = ? WHERE id = ?', reaction || null, id);
      changed(id);
      return view(row(id));
    },

    note(conversationId, text, user) {
      const conversation = conversations.row(conversationId);
      const body = clean(text, 4000) || fail('Write a note first.');
      const id = insert({ conversation, direction: 'note', message: { type: 'note', text: body }, by: user.id });
      return announce(id);
    },

    system(conversationId, text) {
      const id = insert({ conversation: conversations.row(conversationId), direction: 'system', message: { type: 'system', text } });
      return announce(id);
    },

    /** Adds a line for a voice call. */
    logCall(conversationId, direction, content, at) {
      const id = insert({ conversation: conversations.row(conversationId), direction, message: { type: 'call', ...content }, at });
      announce(id);
      return id;
    },
    /** The message may be gone by now, when someone cleared the chat. */
    updateContent(id, patch) {
      const message = db.get('SELECT * FROM messages WHERE id = ?', id);
      if (!message) return;
      const content = { ...parseJson(message.content, {}), ...patch };
      db.run('UPDATE messages SET content = ?, text = ? WHERE id = ?', JSON.stringify(content), clean(previewText({ type: message.type, ...content }), 5000), id);
      changed(id);
    },

    star(id, starred) {
      row(id);
      db.run('UPDATE messages SET starred = ? WHERE id = ?', starred, id);
      changed(id);
      return view(row(id));
    },

    /** Removes a message from this app only. WhatsApp does not let businesses take a sent message back. */
    hide(id) {
      const message = row(id);
      db.tx(() => {
        db.run('UPDATE messages SET hidden = 1 WHERE id = ?', id);
        conversations.findLast(message.conversation_id);
      });
      empty(message);
      emit('message.removed', { id, conversationId: message.conversation_id });
      conversations.changed(message.conversation_id);
    },

    async forward(id, conversationIds, user) {
      const message = row(id);
      const content = parseJson(message.content, {});
      if (message.revoked) fail('The customer deleted this message.');
      if (!['text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contacts'].includes(message.type)) {
        fail('Only texts, photos, videos, files, locations and contacts can be forwarded.');
      }
      const { forwarded, about, metaId, fileError, animated, basis, introduction, ...clear } = content;
      const results = [];
      for (const conversationId of listOf(conversationIds).slice(0, 5)) {
        // One chat that cannot take it should not keep it from the others.
        results.push(await this.reply(conversationId, { type: message.type, ...clear }, { user }).catch((error) => ({ conversationId, status: 'failed', error: { message: error.message } })));
      }
      return results;
    },

    starred: () =>
      db.all(`SELECT m.* ${IN_CHATS} WHERE m.starred = 1 AND m.hidden = 0 AND ${conversations.visible()} ORDER BY m.created_at DESC LIMIT 200`).map((m) => ({
        ...view(m),
        contact: contacts.displayName(contacts.row(conversations.row(m.conversation_id).contact_id)),
      })),

    search(q) {
      const text = q.trim();
      if (text.length < 2) return [];
      return db
        .all(
          `SELECT m.* ${IN_CHATS} WHERE m.text LIKE ? ESCAPE '\\' AND m.hidden = 0 AND m.direction != 'system' AND ${conversations.visible()} ORDER BY m.created_at DESC LIMIT 40`,
          `%${text.replace(/[%_\\]/g, '\\$&')}%`,
        )
        .map((m) => ({ ...view(m), contact: contacts.displayName(contacts.row(conversations.row(m.conversation_id).contact_id)) }));
    },

    /** Adds a finished message from the past, for the sample shop. */
    seed({ conversation, direction, message, at, by = null, status = null }) {
      const id = insert({ conversation, direction, message, at, by, status, wamid: `wamid.SAMPLE${newId('').slice(1)}` });
      if (status) db.run('UPDATE messages SET sent_at = ?, delivered_at = ?, read_at = ? WHERE id = ?', at, at, status === 'read' ? at : null, id);
      if (direction === 'in') db.run('UPDATE conversations SET last_inbound_at = ? WHERE id = ?', at, conversation.id);
      return id;
    },

    /** Photos, files and links shared in a chat. */
    shared(conversationId) {
      const rows = db.all(
        `SELECT * FROM messages WHERE conversation_id = ? AND hidden = 0 AND revoked = 0
           AND (type IN ('image', 'video', 'document') OR text LIKE '%http%') ORDER BY created_at DESC LIMIT 200`,
        conversationId,
      );
      const result = { media: [], files: [], links: [] };
      for (const message of rows.map(view)) {
        if (message.type === 'document') result.files.push(message);
        else if (message.content.media) result.media.push(message);
        else {
          for (const url of String(message.content.text ?? '').match(/https?:\/\/\S+/g) ?? []) {
            if (isHttpUrl(url)) result.links.push({ id: message.id, url, at: message.at });
          }
        }
      }
      return result;
    },
  };
}
