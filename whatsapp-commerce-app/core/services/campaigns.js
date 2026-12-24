import { isUsNumber } from '../lib/places.js';
import { DAY, MINUTE } from '../lib/time.js';
import { fail, newId, notFound, oneLine, parseJson } from '../lib/util.js';
import { BOUGHT } from './contacts.js';

const BATCH = 20;
const SHORTEST_BREAK = 10_000;
const LONGEST_BREAK = 15 * MINUTE;
const TOO_MANY_TO_ONE_PERSON = 131056;

export function campaignService({ db, now, emit, api, settings, contacts, templates, messages, log }) {
  const row = (id) => db.get('SELECT * FROM campaigns WHERE id = ?', id) ?? notFound('That broadcast');
  const changed = (id) => emit('campaign.changed', { id });
  let running = false;
  // When WhatsApp says that it is too much, everything waits. Each break in a row is twice as long as the last.
  let pause = 0;
  let resumeAt = 0;

  /** Everyone who may receive this broadcast. Offers only ever go to people who said yes to them. */
  function audience({ type = 'everyone', labels = [], contacts: chosen = [] }, category, practice = api().mode === 'demo') {
    const where = [category === 'MARKETING' ? 'c.marketing_opt_in = 1' : 'c.updates_opt_in = 1', 'c.blocked = 0', 'c.demo = ?'];
    const params = [practice];
    if (type === 'labels') {
      if (!labels.length) return [];
      where.push('EXISTS (SELECT 1 FROM contact_labels cl WHERE cl.contact_id = c.id AND cl.label_id IN (SELECT value FROM json_each(?)))');
      params.push(JSON.stringify(labels));
    }
    if (type === 'buyers') where.push(`EXISTS (SELECT 1 FROM orders o WHERE ${BOUGHT})`);
    if (type === 'quiet') {
      where.push(`EXISTS (SELECT 1 FROM orders o WHERE ${BOUGHT}) AND NOT EXISTS (SELECT 1 FROM orders o WHERE ${BOUGHT} AND o.created_at > ?)`);
      params.push(now() - 60 * DAY);
    }
    if (type === 'chosen') {
      if (!chosen.length) return [];
      where.push('c.id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(chosen));
    }
    const people = db.all(`SELECT c.id, c.wa_id FROM contacts c WHERE ${where.join(' AND ')}`, ...params);
    // Meta does not deliver marketing messages to US numbers, so do not pay to try.
    return category === 'MARKETING' ? people.filter((p) => !isUsNumber(p.wa_id)) : people;
  }

  const isPractice = (id) =>
    Boolean(db.get('SELECT 1 FROM campaign_recipients r JOIN contacts c ON c.id = r.contact_id WHERE r.campaign_id = ? AND c.demo = 1 LIMIT 1', id));

  function view(campaign) {
    const totals = db.get(
      `SELECT count(*) AS total,
         sum(r.status = 'waiting') AS waiting,
         sum(r.status = 'skipped') AS skipped,
         sum(m.status IN ('accepted', 'sent', 'delivered', 'read')) AS sent,
         sum(m.status IN ('delivered', 'read')) AS delivered,
         sum(m.status = 'read') AS read,
         sum(r.status = 'failed' OR m.status = 'failed') AS failed
       FROM campaign_recipients r LEFT JOIN messages m ON m.id = r.message_id WHERE r.campaign_id = ?`,
      campaign.id,
    );
    const replied = db.get(
      `SELECT count(DISTINCT r.contact_id) AS n FROM campaign_recipients r JOIN messages m ON m.id = r.message_id
       WHERE r.campaign_id = ? AND EXISTS (SELECT 1 FROM messages x WHERE x.conversation_id = m.conversation_id AND x.direction = 'in'
         AND x.created_at > m.created_at AND x.created_at < m.created_at + ?)`,
      campaign.id, 3 * DAY,
    ).n;
    const template = db.get('SELECT * FROM templates WHERE id = ?', campaign.template_id);
    return {
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      scheduledAt: campaign.scheduled_at,
      startedAt: campaign.started_at,
      finishedAt: campaign.finished_at,
      createdAt: campaign.created_at,
      template: template && templates.view(template),
      variables: parseJson(campaign.variables, {}),
      audience: parseJson(campaign.audience, {}),
      practice: isPractice(campaign.id),
      pausedUntil: campaign.status === 'sending' && resumeAt > now() ? resumeAt : null,
      results: { ...Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, value ?? 0])), replied },
    };
  }

  const valuesFor = (campaign, contact) => {
    const values = parseJson(campaign.variables, {});
    // Functions, because a "$" in a name means something else in a replacement text.
    const first = () => contacts.firstName(contact);
    const store = () => settings.get('store').name;
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value).replaceAll('{name}', first).replaceAll('{store}', store)]));
  };

  async function sendOne(campaign, template, contactId) {
    const mark = (status, extra = {}) =>
      db.run(
        'UPDATE campaign_recipients SET status = ?, message_id = coalesce(?, message_id), error = ? WHERE campaign_id = ? AND contact_id = ?',
        status, extra.messageId ?? null, extra.error ?? null, campaign.id, contactId,
      );
    const contact = db.get('SELECT * FROM contacts WHERE id = ?', contactId);
    const allowed = contact && !contact.blocked && (template.category === 'MARKETING' ? contact.marketing_opt_in : contact.updates_opt_in);
    if (!allowed) return mark('skipped', { error: 'No longer agrees to messages' });
    // Marked before sending: after a crash we would rather miss one person than message them twice.
    mark('sending');
    try {
      const { headerMedia, ...values } = valuesFor(campaign, contact);
      const sent = await messages.send(contactId, templates.message(template, values, { headerMedia }), { by: 'broadcast', campaignId: campaign.id });
      if (sent.status !== 'failed') return mark('sent', { messageId: sent.id });
      if (sent.error?.retry && sent.error.code) {
        messages.discard(sent.id);
        mark('waiting', { error: sent.error.message });
        return sent.error.code === TOO_MANY_TO_ONE_PERSON ? 'later' : 'slow down';
      }
      mark('failed', { messageId: sent.id, error: sent.error?.message });
      return [190, 131031, 131042, 131048, 132001, 132015, 132016].includes(sent.error?.code) ? 'stop' : undefined;
    } catch (error) {
      mark('failed', { error: error.message });
    }
    return undefined;
  }

  return {
    row,
    view,

    /** Once WhatsApp is connected, rehearsals move out of the way. */
    list() {
      const all = db.all('SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 100').map(view);
      return api().mode === 'demo' ? all : all.filter((c) => !c.practice);
    },

    /** How many people a broadcast would reach and roughly what it costs. */
    preview({ templateId, audience: who }) {
      const template = templates.row(templateId);
      const practice = api().mode === 'demo';
      const count = audience(who ?? {}, template.category, practice).length;
      const costs = settings.get('costs');
      const rate = costs[template.category.toLowerCase()];
      const withoutConsent = db.get(`SELECT count(*) AS n FROM contacts WHERE blocked = 0 AND demo = ? AND ${template.category === 'MARKETING' ? 'marketing_opt_in' : 'updates_opt_in'} = 0`, practice).n;
      // In practice mode, also say how many real people it could reach once WhatsApp is connected.
      return { count, later: practice ? audience(who ?? {}, template.category, false).length : 0, withoutConsent, cost: rate === null ? null : rate * count, currency: costs.currency };
    },

    create({ name, templateId, variables = {}, audience: who = {}, scheduledAt = null }, user) {
      const template = templates.row(templateId);
      if (template.status !== 'APPROVED') fail('This template is not approved by WhatsApp yet.');
      if (template.category === 'AUTHENTICATION') fail('Code templates cannot be broadcast.');
      const people = audience(who, template.category);
      if (!people.length) fail('Nobody matches. People must agree to receive messages first.');
      templates.message(template, variables, { headerMedia: variables.headerMedia });
      const when = scheduledAt ? Number(scheduledAt) : null;
      if (scheduledAt && !(when >= now() - MINUTE)) fail('Choose a time in the future.');
      const id = newId('cmp');
      db.tx(() => {
        db.run(
          'INSERT INTO campaigns (id, name, template_id, variables, audience, status, scheduled_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          id, oneLine(name, 80) || template.name, templateId, JSON.stringify(variables), JSON.stringify(who), when ? 'scheduled' : 'sending', when, user.id, now(),
        );
        for (const person of people) db.run('INSERT INTO campaign_recipients (campaign_id, contact_id) VALUES (?, ?)', id, person.id);
      });
      changed(id);
      return view(row(id));
    },

    stop(id) {
      const campaign = row(id);
      if (!['sending', 'scheduled'].includes(campaign.status)) fail('This broadcast has already finished.');
      db.run("UPDATE campaigns SET status = 'stopped', finished_at = ? WHERE id = ?", now(), id);
      changed(id);
      return view(row(id));
    },

    recipients(id) {
      row(id);
      return db
        .all(
          `SELECT r.contact_id, r.status AS state, r.error AS reason, m.status, m.error, m.conversation_id FROM campaign_recipients r
           LEFT JOIN messages m ON m.id = r.message_id WHERE r.campaign_id = ? LIMIT 500`,
          id,
        )
        .map((r) => {
          const contact = contacts.row(r.contact_id);
          return {
            contactId: r.contact_id,
            conversationId: r.conversation_id,
            name: contacts.displayName(contact),
            status: r.status ?? r.state,
            reason: parseJson(r.error)?.message ?? r.reason ?? '',
          };
        });
    },

    /** Called every second or so. Sends the next few messages of whatever is due. */
    async work() {
      if (running || now() < resumeAt) return;
      running = true;
      try {
        db.run("UPDATE campaigns SET status = 'sending' WHERE status = 'scheduled' AND scheduled_at <= ?", now());
        for (const campaign of db.all("SELECT * FROM campaigns WHERE status = 'sending'")) {
          if (!campaign.started_at) db.run('UPDATE campaigns SET started_at = ? WHERE id = ?', now(), campaign.id);
          const template = db.get('SELECT * FROM templates WHERE id = ?', campaign.template_id);
          // Whoever was put off comes last, so nobody holds up the others.
          const waiting = db.all("SELECT contact_id FROM campaign_recipients WHERE campaign_id = ? AND status = 'waiting' ORDER BY error IS NOT NULL, rowid LIMIT ?", campaign.id, BATCH);
          const results = template ? await Promise.all(waiting.map((r) => sendOne(campaign, template, r.contact_id))) : [];
          const tooFast = results.includes('slow down') || (results.length > 0 && results.every((result) => result === 'later'));
          pause = tooFast ? Math.min(Math.max(SHORTEST_BREAK, pause * 2), LONGEST_BREAK) : 0;
          if (tooFast) resumeAt = now() + pause;
          const finish = (status) => db.run("UPDATE campaigns SET status = ?, finished_at = ? WHERE id = ? AND status = 'sending'", status, now(), campaign.id);
          if (results.includes('stop')) {
            finish('stopped');
            log.warn(`Broadcast ${campaign.name} stopped because WhatsApp refused it.`);
          } else if (!template || !db.get("SELECT 1 FROM campaign_recipients WHERE campaign_id = ? AND status = 'waiting' LIMIT 1", campaign.id)) {
            finish('done');
          }
          changed(campaign.id);
          if (tooFast) break;
        }
      } finally {
        running = false;
      }
    },

    /** For the 24-hour limit on starting chats: people messaged first in the last day. */
    startedToday: () =>
      db.get(
        `SELECT count(DISTINCT m.conversation_id) AS n FROM messages m JOIN conversations v ON v.id = m.conversation_id
         WHERE m.type = 'template' AND m.direction = 'out' AND m.status != 'failed' AND m.created_at > ? AND coalesce(v.last_inbound_at, 0) < ?`,
        now() - DAY, now() - DAY,
      ).n,

    /** Switching between practice and real customers: a broadcast planned for one never goes to the other. */
    stopAll() {
      pause = resumeAt = 0;
      db.run("UPDATE campaigns SET status = 'stopped', finished_at = ? WHERE status IN ('sending', 'scheduled')", now());
    },

    /** After a restart: messages that were half sent are marked, never sent twice. */
    recover() {
      db.run("UPDATE campaign_recipients SET status = 'failed', error = 'The app restarted while sending' WHERE status = 'sending'");
    },
  };
}
