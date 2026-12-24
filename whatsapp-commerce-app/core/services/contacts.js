import { formatPhone, normalizePhone } from '../lib/places.js';
import { clean, fail, newId, notFound, oneLine, pageOf, textOf } from '../lib/util.js';

// Practice orders of someone who later became a real customer do not count.
export const BOUGHT = "o.contact_id = c.id AND o.demo = c.demo AND o.status != 'cancelled'";
const LABEL_COLORS = ['#0b6b4f', '#1d5fb8', '#b3541e', '#8a3ffc', '#b3122e', '#5b6b00', '#0f7285', '#6b4f3a'];

export function contactService(core) {
  const { db, now, emit, settings, api, practising, log } = core;
  const displayName = (row) =>
    row.name || row.profile_name || (row.username && `@${row.username}`) || formatPhone(row.wa_id) || 'WhatsApp customer';
  /** What to call someone in a message. A phone number or a username is no name to greet a person with. */
  const firstName = (row, otherwise = 'there') => (row.name || row.profile_name || '').trim().match(/^[^\s+\d@]\S*/)?.[0] ?? otherwise;

  const labelsOf = (id) =>
    db.all(
      'SELECT l.id, l.name, l.color FROM labels l JOIN contact_labels cl ON cl.label_id = l.id WHERE cl.contact_id = ? ORDER BY l.name',
      id,
    );

  function view(row) {
    return {
      id: row.id,
      name: displayName(row),
      savedName: row.name ?? '',
      profileName: row.profile_name ?? '',
      username: row.username ?? '',
      phone: formatPhone(row.wa_id),
      waId: row.wa_id,
      email: row.email ?? '',
      address: row.address ?? '',
      notes: row.notes ?? '',
      labels: labelsOf(row.id),
      updates: Boolean(row.updates_opt_in),
      marketing: Boolean(row.marketing_opt_in),
      optInSource: row.opt_in_source,
      optInAt: row.opt_in_at,
      optedOutAt: row.opted_out_at,
      blocked: Boolean(row.blocked),
      practice: Boolean(row.demo),
      createdAt: row.created_at,
    };
  }

  const row = (id) => db.get('SELECT * FROM contacts WHERE id = ?', id) ?? notFound('That customer');
  const changed = (id) => emit('contact.changed', { id });

  function create({ waId = null, bsuid = null, username = null, profileName = null, name = null, source, practice }) {
    const id = newId('con');
    db.run(
      `INSERT INTO contacts (id, wa_id, bsuid, username, profile_name, name, source, demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, waId, bsuid, username, profileName, name, source, practice, now(),
    );
    return row(id);
  }

  /**
   * Someone who only took part in practice turns out to be a real customer. Most often this is the owner,
   * who tried the shop with their own number. Practice chats go, because none of it was ever sent.
   */
  function makeReal(contact) {
    if (!contact.demo || ['practice', 'sample'].includes(contact.source)) return contact;
    db.tx(() => {
      db.run('DELETE FROM conversations WHERE contact_id = ?', contact.id);
      db.run('UPDATE contacts SET demo = 0, bsuid = NULL, username = NULL WHERE id = ?', contact.id);
    });
    changed(contact.id);
    return row(contact.id);
  }

  /** Moves everything from one record to another when we learn both are the same person. */
  function merge(keep, remove) {
    db.tx(() => {
      const from = db.get('SELECT * FROM conversations WHERE contact_id = ?', remove.id);
      const to = db.get('SELECT * FROM conversations WHERE contact_id = ?', keep.id);
      if (from && to) {
        db.run('UPDATE messages SET conversation_id = ? WHERE conversation_id = ?', to.id, from.id);
        db.run('UPDATE calls SET conversation_id = ? WHERE conversation_id = ?', to.id, from.id);
        db.run(
          `UPDATE conversations SET unread = unread + ?, needs_human = max(needs_human, ?), last_inbound_at = max(coalesce(last_inbound_at, 0), ?),
             last_message_at = max(coalesce(last_message_at, 0), ?),
             last_message_id = (SELECT id FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1) WHERE id = ?`,
          from.unread, from.needs_human || Boolean(from.ai_plan), from.last_inbound_at ?? 0, from.last_message_at ?? 0, to.id, to.id,
        );
      } else if (from) {
        db.run('UPDATE conversations SET contact_id = ? WHERE id = ?', keep.id, from.id);
      }
      for (const table of ['orders', 'carts']) db.run(`UPDATE ${table} SET contact_id = ? WHERE contact_id = ?`, keep.id, remove.id);
      db.run('UPDATE OR IGNORE contact_labels SET contact_id = ? WHERE contact_id = ?', keep.id, remove.id);
      db.run('UPDATE OR IGNORE campaign_recipients SET contact_id = ? WHERE contact_id = ?', keep.id, remove.id);
      db.run('DELETE FROM contacts WHERE id = ?', remove.id);
      const optedOut = keep.opted_out_at || remove.opted_out_at;
      db.run(
        `UPDATE contacts SET wa_id = coalesce(wa_id, ?), bsuid = coalesce(bsuid, ?), username = coalesce(username, ?),
           name = coalesce(name, ?), email = coalesce(email, ?), address = coalesce(address, ?), notes = coalesce(notes, ?),
           updates_opt_in = max(updates_opt_in, ?), marketing_opt_in = ?, opted_out_at = ?, blocked = max(blocked, ?),
           call_permission_until = ?, call_permission_at = ? WHERE id = ?`,
        remove.wa_id, remove.bsuid, remove.username, remove.name, remove.email, remove.address, remove.notes,
        remove.updates_opt_in, optedOut ? 0 : Math.max(keep.marketing_opt_in, remove.marketing_opt_in), optedOut, remove.blocked,
        // The last thing they said about calls counts.
        ...((remove.call_permission_at ?? 0) > (keep.call_permission_at ?? 0) ? [remove.call_permission_until, remove.call_permission_at] : [keep.call_permission_until, keep.call_permission_at]),
        keep.id,
      );
    });
  }

  /** Finds the person behind a webhook event, adding them if they are new. */
  function resolve({ waId, bsuid, username, profileName }, source = 'whatsapp') {
    const practice = api().mode === 'demo';
    const known = waId ? db.get('SELECT * FROM contacts WHERE wa_id = ?', waId) : null;
    const byPhone = known && !practice ? makeReal(known) : known;
    const byId = bsuid ? db.get('SELECT * FROM contacts WHERE bsuid = ?', bsuid) : null;
    if (byPhone && byId && byPhone.id !== byId.id) {
      merge(byPhone, byId);
      return row(byPhone.id);
    }
    const found = byPhone ?? byId;
    if (!found) {
      if (!waId && !bsuid) fail('This message has no sender.');
      return create({ waId, bsuid, username, profileName, source, practice });
    }
    const next = {
      wa_id: found.wa_id ?? waId ?? null,
      bsuid: found.bsuid ?? bsuid ?? null,
      username: username ?? found.username,
      profile_name: profileName ?? found.profile_name,
    };
    if (Object.keys(next).some((key) => next[key] !== found[key])) {
      db.run(
        'UPDATE contacts SET wa_id = ?, bsuid = ?, username = ?, profile_name = ? WHERE id = ?',
        next.wa_id, next.bsuid, next.username, next.profile_name, found.id,
      );
      return row(found.id);
    }
    return found;
  }

  function setLabels(id, labelIds) {
    db.tx(() => {
      db.run('DELETE FROM contact_labels WHERE contact_id = ?', id);
      for (const label of new Set(labelIds)) {
        db.run('INSERT INTO contact_labels (contact_id, label_id) SELECT ?, id FROM labels WHERE id = ?', id, label);
      }
    });
  }

  function setMarketing(id, allowed, source) {
    if (allowed) {
      db.run(
        'UPDATE contacts SET marketing_opt_in = 1, opt_in_source = ?, opt_in_at = ?, opted_out_at = NULL WHERE id = ?',
        source, now(), id,
      );
    } else {
      db.run('UPDATE contacts SET marketing_opt_in = 0, opted_out_at = ? WHERE id = ?', now(), id);
    }
    changed(id);
  }

  return {
    row,
    view,
    displayName,
    firstName,
    resolve,
    setMarketing,

    byPhone: (waId) => db.get('SELECT * FROM contacts WHERE wa_id = ?', waId),

    /**
     * Practice customers are only reached on the practice phone, real ones only through a connected number.
     * So nothing said in practice can ever go out, and nobody is told a message was sent when it was not.
     */
    canMessage: (contact) => Boolean(contact.demo) === (api().mode === 'demo'),

    /** Someone typed their number in the store or was added by hand. */
    fromPhone(phone, { name, source, practice = false }) {
      const waId = normalizePhone(phone, settings.get('store').country);
      if (!waId) fail('That phone number does not look right. Include the country code, for example +91 98765 43210.');
      const known = db.get('SELECT * FROM contacts WHERE wa_id = ?', waId);
      if (known) return practice ? known : makeReal(known);
      return create({ waId, name: oneLine(name, 80) || null, source, practice });
    },

    list({ q = '', filter = 'all', label = '', ...rest } = {}) {
      const { limit, offset } = pageOf(rest, 50);
      // Once the shop is open, practice customers move out of the way.
      const where = [filter === 'practice' ? 'c.demo = 1' : practising() ? '1 = 1' : 'c.demo = 0'];
      const params = [];
      if (q.trim()) {
        const text = `%${q.trim().replace(/[%_\\]/g, '\\$&')}%`;
        const digits = q.replace(/\D/g, '');
        where.push(
          `(c.name LIKE ? ESCAPE '\\' OR c.profile_name LIKE ? ESCAPE '\\' OR c.username LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\'${digits.length > 2 ? ' OR c.wa_id LIKE ?' : ''})`,
        );
        params.push(text, text, text, text, ...(digits.length > 2 ? [`%${digits}%`] : []));
      }
      if (filter === 'marketing') where.push('c.marketing_opt_in = 1 AND c.blocked = 0');
      if (filter === 'buyers') where.push(`EXISTS (SELECT 1 FROM orders o WHERE ${BOUGHT})`);
      if (filter === 'stopped') where.push('c.opted_out_at IS NOT NULL');
      if (filter === 'blocked') where.push('c.blocked = 1');
      if (label) {
        where.push('EXISTS (SELECT 1 FROM contact_labels cl WHERE cl.contact_id = c.id AND cl.label_id = ?)');
        params.push(label);
      }
      const sql = `FROM contacts c WHERE ${where.join(' AND ')}`;
      const total = db.get(`SELECT count(*) AS n ${sql}`, ...params).n;
      const rows = db.all(
        `SELECT c.*,
           (SELECT count(*) FROM orders o WHERE ${BOUGHT}) AS orders,
           (SELECT coalesce(sum(total), 0) FROM orders o WHERE ${BOUGHT}) AS spent,
           (SELECT id FROM conversations v WHERE v.contact_id = c.id) AS conversation,
           (SELECT last_message_at FROM conversations v WHERE v.contact_id = c.id) AS last
         ${sql} ORDER BY coalesce(last, c.created_at) DESC LIMIT ? OFFSET ?`,
        ...params, limit, offset,
      );
      return {
        total,
        practice: practising() ? 0 : db.get('SELECT count(*) AS n FROM contacts WHERE demo = 1').n,
        contacts: rows.map((r) => ({ ...view(r), orders: r.orders, spent: r.spent, conversationId: r.conversation, lastMessageAt: r.last })),
      };
    },

    details(id) {
      const contact = row(id);
      const totals = db.get(`SELECT count(*) AS orders, coalesce(sum(o.total), 0) AS spent FROM orders o JOIN contacts c ON ${BOUGHT} WHERE c.id = ?`, id);
      return { ...view(contact), ...totals };
    },

    /** Someone who is already here only gets the details that were filled in. Nothing they have is emptied. */
    add({ phone, ...input }) {
      const total = () => db.get('SELECT count(*) AS n FROM contacts').n;
      const before = total();
      const contact = this.fromPhone(phone, { name: input.name, source: 'added by you' });
      const filled = Object.fromEntries(Object.entries(input).filter(([, value]) => (typeof value === 'string' ? value.trim() : value)));
      return { ...this.update(contact.id, filled), known: total() === before };
    },

    update(id, input) {
      const current = row(id);
      const next = {
        name: 'name' in input ? oneLine(input.name, 80) || null : current.name,
        email: 'email' in input ? oneLine(input.email, 160) || null : current.email,
        address: 'address' in input ? clean(input.address, 600) || null : current.address,
        notes: 'notes' in input ? clean(input.notes, 4000) || null : current.notes,
      };
      db.run('UPDATE contacts SET name = ?, email = ?, address = ?, notes = ? WHERE id = ?', next.name, next.email, next.address, next.notes, id);
      if (Array.isArray(input.labels)) setLabels(id, input.labels);
      if ('updates' in input) db.run('UPDATE contacts SET updates_opt_in = ? WHERE id = ?', Boolean(input.updates), id);
      if ('marketing' in input && Boolean(input.marketing) !== Boolean(current.marketing_opt_in)) {
        setMarketing(id, Boolean(input.marketing), 'added by you');
      }
      changed(id);
      return view(row(id));
    },

    allowUpdates(id) {
      db.run('UPDATE contacts SET updates_opt_in = 1 WHERE id = ?', id);
    },

    async setBlocked(id, blocked) {
      const contact = row(id);
      if (!contact.demo) {
        const person = { waId: contact.wa_id, bsuid: contact.bsuid };
        await (blocked ? api().block(person) : api().unblock(person)).catch((error) => {
          // WhatsApp only blocks people who wrote in the last day. The app turns the others away itself.
          if (error.retry) throw error;
          log.warn(`${blocked ? 'Block' : 'Unblock'} not taken over by WhatsApp: ${error.message}`);
        });
      }
      db.run('UPDATE contacts SET blocked = ? WHERE id = ?', blocked, id);
      changed(id);
      return view(row(id));
    },

    /** Someone the shop blocked wrote anyway. Now that they just did, WhatsApp can keep them out. */
    turnAway(contact) {
      if (!contact.demo) api().block({ waId: contact.wa_id, bsuid: contact.bsuid }).catch((error) => log.warn(`Block not taken over by WhatsApp: ${error.message}`));
    },

    /** Deletes everything about a person, for privacy requests: orders, chats, calls and every file in them. */
    async remove(id) {
      row(id);
      const files = core.conversations.filesIn('c.id = ?', id);
      db.run('DELETE FROM contacts WHERE id = ?', id);
      emit('contact.removed', { id });
      await core.media.removeUnused(files);
    },

    /** Meta tells us when a customer moves to a new number or gets a new ID. */
    changeIdentity({ from, waId, bsuid, previousBsuid }) {
      const old =
        (previousBsuid && db.get('SELECT * FROM contacts WHERE bsuid = ?', previousBsuid)) ??
        (from.waId && db.get('SELECT * FROM contacts WHERE wa_id = ?', from.waId)) ??
        (from.bsuid && db.get('SELECT * FROM contacts WHERE bsuid = ?', from.bsuid));
      if (!old) return null;
      const taken = db.get('SELECT * FROM contacts WHERE (wa_id = ? OR bsuid = ?) AND id != ?', waId, bsuid, old.id);
      if (taken) merge(old, taken);
      db.run('UPDATE contacts SET wa_id = coalesce(?, wa_id), bsuid = coalesce(?, bsuid) WHERE id = ?', waId, bsuid, old.id);
      changed(old.id);
      return row(old.id);
    },

    labels: () =>
      db.all(
        `SELECT l.id, l.name, l.color, (SELECT count(*) FROM contact_labels cl WHERE cl.label_id = l.id) AS count
         FROM labels l ORDER BY l.name`,
      ),
    addLabel(name) {
      const label = oneLine(name, 30) || fail('Give the label a name.');
      const existing = db.get('SELECT * FROM labels WHERE name = ?', label);
      if (existing) return existing;
      const count = db.get('SELECT count(*) AS n FROM labels').n;
      const created = { id: newId('lab'), name: label, color: LABEL_COLORS[count % LABEL_COLORS.length] };
      db.run('INSERT INTO labels (id, name, color) VALUES (?, ?, ?)', created.id, created.name, created.color);
      emit('labels.changed', {});
      return created;
    },
    removeLabel(id) {
      db.run('DELETE FROM labels WHERE id = ?', id);
      emit('labels.changed', {});
    },

    /** Reads rows from a spreadsheet: name, phone, email, labels, and whether they agreed to offers. */
    importRows(rows, { agreed }) {
      if (!Array.isArray(rows) || !rows.length) fail('That file has no customers in it.');
      if (rows.length > 20_000) fail('Import up to 20,000 customers at a time.');
      const result = { added: 0, updated: 0, skipped: [] };
      db.tx(() => {
        rows.forEach((line, index) => {
          const input = line ?? {};
          const waId = normalizePhone(input.phone, settings.get('store').country);
          if (!waId) {
            result.skipped.push({ line: index + 2, phone: oneLine(input.phone, 30) });
            return;
          }
          const existing = db.get('SELECT * FROM contacts WHERE wa_id = ?', waId);
          const contact = existing ? makeReal(existing) : create({ waId, name: oneLine(input.name, 80) || null, source: 'import', practice: false });
          result[existing ? 'updated' : 'added']++;
          db.run(
            'UPDATE contacts SET name = coalesce(?, name), email = coalesce(?, email) WHERE id = ?',
            oneLine(input.name, 80) || null, oneLine(input.email, 160) || null, contact.id,
          );
          for (const name of textOf(input.labels).split(/[,;]/).map((s) => s.trim()).filter(Boolean)) {
            db.run('INSERT OR IGNORE INTO contact_labels (contact_id, label_id) VALUES (?, ?)', contact.id, this.addLabel(name).id);
          }
          // An import never brings back someone who asked to stop.
          if (agreed && !contact.opted_out_at) {
            db.run(
              "UPDATE contacts SET marketing_opt_in = 1, updates_opt_in = 1, opt_in_source = 'import', opt_in_at = ? WHERE id = ?",
              now(), contact.id,
            );
          }
        });
      });
      emit('contact.changed', {});
      return result;
    },
  };
}
