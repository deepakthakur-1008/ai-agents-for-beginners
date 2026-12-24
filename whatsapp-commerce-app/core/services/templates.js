import { normalizePhone } from '../lib/places.js';
import { STARTER_TEMPLATES } from '../starters.js';
import { clean, clip, fail, isHttpUrl, isObject, listOf, newId, notFound, oneLine, parseJson, slugify } from '../lib/util.js';
import { LIMITS } from '../whatsapp/limits.js';

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;
const placeholders = (text) => [...new Set([...String(text ?? '').matchAll(PLACEHOLDER)].map((m) => m[1]))];
const isPosition = (name) => /^\d+$/.test(name);
/** Such a link opens the shop with the discount already in the cart. */
const endsInCode = (url) => /[?&]code=\{\{\s*1\s*\}\}$/.test(url);
/** Adds WhatsApp's own "Allow" and "Don't allow" to a message that asks whether the shop may call. */
const CALL_REQUEST = 'CALL_PERMISSION_REQUEST';
const CALL_BUTTON_WORKS_FOR = 7 * 24 * 60;

const LABELS = {
  name: 'Customer’s name',
  store: 'Shop name',
  order: 'Order number',
  total: 'Total',
  items: 'Items in the cart',
  code: 'Offer code',
  offer: 'Offer',
  products: 'Products',
  delivery: 'Courier and tracking number',
};
const SAMPLES = { name: 'Asha', store: 'Our shop', order: '#1001', total: '1,499', code: 'WELCOME10', offer: '10% off' };

export function templateService({ db, now, emit, api, settings, publicUrl, media }) {
  const row = (id) => db.get('SELECT * FROM templates WHERE id = ?', id) ?? notFound('That template');
  const part = (components, type) => components.find((c) => c.type?.toUpperCase() === type);
  const withBase = (value) => JSON.parse(JSON.stringify(value).replaceAll('{base}', publicUrl()));

  function exampleOf(component, name) {
    const example = component.example ?? {};
    const named = [...(example.body_text_named_params ?? []), ...(example.header_text_named_params ?? [])];
    const match = named.find((p) => p.param_name === name);
    if (match) return match.example;
    const list = example.body_text?.[0] ?? example.header_text ?? [];
    return list[Number(name) - 1] ?? '';
  }

  function view(t) {
    const components = withBase(parseJson(t.components, []));
    const header = part(components, 'HEADER');
    const text = part(components, 'BODY');
    const buttons = part(components, 'BUTTONS')?.buttons ?? [];
    const variables = [];
    const collect = (component, where) => {
      for (const name of placeholders(component?.text)) {
        variables.push({
          key: `${where}.${name}`,
          name,
          label: LABELS[name] ?? (isPosition(name) ? `Detail ${name}` : name.replaceAll('_', ' ')),
          example: exampleOf(component, name),
        });
      }
    };
    collect(header?.format === 'TEXT' ? header : null, 'header');
    collect(text, 'body');
    const saysCode = placeholders(text?.text).includes('code');
    buttons.forEach((button, index) => {
      // Buttons use the offer code that is in the text.
      if (saysCode && (button.type === 'COPY_CODE' || (button.type === 'URL' && endsInCode(button.url)))) return;
      if (button.type === 'URL' && placeholders(button.url).length) {
        variables.push({ key: `button.${index}`, name: 'link', label: `Ending of the “${button.text}” link`, example: String(button.example?.[0] ?? '').split('/').pop().split('=').pop() });
      }
      if (button.type === 'COPY_CODE') variables.push({ key: `button.${index}`, name: 'code', label: 'Offer code', example: String(button.example ?? '') });
    });
    const auth = t.category === 'AUTHENTICATION';
    return {
      id: t.id,
      name: t.name,
      language: t.language,
      category: t.category,
      status: t.status,
      reason: t.reason,
      starter: t.starter,
      header: header && { type: header.format.toLowerCase(), text: header.text, media: header.media },
      text: auth ? '{{code}} is your verification code.' : (text?.text ?? ''),
      footer: auth ? 'This code expires in 10 minutes.' : (part(components, 'FOOTER')?.text ?? ''),
      buttons: buttons.map((b) => ({ type: b.type, title: b.text, url: b.url, phone: b.phone_number })),
      callRequest: Boolean(part(components, CALL_REQUEST)),
      variables,
      updatedAt: t.updated_at,
    };
  }

  const put = (text, values, where) => String(text ?? '').replace(PLACEHOLDER, (_, name) => values[`${where}.${name}`] ?? values[name] ?? '');

  /** Fills in a template. Values are looked up as "body.name" first, then plain "name". */
  function message(template, values = {}, { headerMedia } = {}) {
    const components = withBase(parseJson(template.components, []));
    const out = [];
    // WhatsApp refuses empty details, line breaks and long runs of spaces.
    const value = (key, name) => clip(oneLine(values[key] ?? values[name] ?? values[`body.${name}`] ?? '', 900) || '-', 900);

    if (template.category === 'AUTHENTICATION') {
      const code = value('body.code', 'code');
      return {
        type: 'template',
        name: template.name,
        language: template.language,
        text: `${code} is your verification code.`,
        footer: 'This code expires in 10 minutes.',
        buttons: [{ type: 'OTP', title: 'Copy code', code }],
        components: [
          { type: 'body', parameters: [{ type: 'text', text: code }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
        ],
      };
    }

    const filled = { ...values };
    const parameters = (component, where) =>
      placeholders(component?.text).map((name) => {
        const text = value(`${where}.${name}`, name);
        filled[`${where}.${name}`] = text;
        return { type: 'text', ...(!isPosition(name) && { parameter_name: name }), text };
      });

    const header = part(components, 'HEADER');
    const text = part(components, 'BODY');
    const headerParameters = header?.format === 'TEXT' ? parameters(header, 'header') : [];
    if (headerParameters.length) out.push({ type: 'header', parameters: headerParameters });
    const bodyParameters = parameters(text, 'body');
    if (bodyParameters.length) out.push({ type: 'body', parameters: bodyParameters });

    const buttons = (part(components, 'BUTTONS')?.buttons ?? []).map((button, index) => {
      const item = { type: button.type, title: button.text };
      if (button.type === 'URL') {
        item.url = button.url;
        if (placeholders(button.url).length) {
          const ending = value(`button.${index}`, endsInCode(button.url) ? 'code' : 'link');
          item.url = button.url.replace(PLACEHOLDER, () => ending);
          out.push({ type: 'button', sub_type: 'url', index: String(index), parameters: [{ type: 'text', text: ending }] });
        }
      }
      if (button.type === 'PHONE_NUMBER') item.phone = button.phone_number;
      if (button.type === 'VOICE_CALL') {
        out.push({ type: 'button', sub_type: 'voice_call', index: String(index), parameters: [{ type: 'payload', payload: `template:${template.name}` }] });
      }
      if (button.type === 'COPY_CODE') {
        item.code = value(`button.${index}`, 'code');
        out.push({ type: 'button', sub_type: 'copy_code', index: String(index), parameters: [{ type: 'coupon_code', coupon_code: item.code }] });
      }
      return item;
    });

    const photo = header && header.format !== 'TEXT' ? (headerMedia ?? header.media) : null;
    if (header && header.format !== 'TEXT' && !photo) fail('Choose a photo for this template.');
    return {
      type: 'template',
      name: template.name,
      language: template.language,
      ...(header && {
        header: photo ? { type: header.format.toLowerCase(), media: photo } : { type: 'text', text: put(header.text, filled, 'header') },
      }),
      text: put(text?.text, filled, 'body'),
      ...(part(components, 'FOOTER')?.text && { footer: part(components, 'FOOTER').text }),
      ...(buttons.length && { buttons }),
      ...(part(components, CALL_REQUEST) && { callRequest: true }),
      components: out,
    };
  }

  function save({ name, language, category, components, status, metaId = null, starter = null, reason = null }) {
    const existing = db.get('SELECT * FROM templates WHERE name = ? AND language = ?', name, language);
    const id = existing?.id ?? newId('tpl');
    db.run(
      `INSERT INTO templates (id, name, language, category, status, components, meta_id, starter, reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name, language) DO UPDATE SET category = excluded.category, status = excluded.status, components = excluded.components,
         meta_id = excluded.meta_id, reason = excluded.reason, updated_at = excluded.updated_at`,
      id, name, language, category, status, JSON.stringify(components), metaId, starter, reason, now(), now(),
    );
    return id;
  }

  /** Builds Meta's definition from the simple form in the app. */
  function fromForm(input) {
    const text = clean(input.text, LIMITS.body);
    if (!text) fail('Write the message first.');
    if (/^\s*\{\{|\}\}\s*$/.test(text)) fail('WhatsApp does not allow a detail such as {{name}} at the very start or end. Add a word or a full stop.');
    if (/\}\}\s*\{\{/.test(text)) fail('Put some words between two details.');
    const names = placeholders(text);
    if (names.some(isPosition)) fail('Give each detail a name, such as {{name}}, instead of a number.');
    if (names.some((n) => !/^[a-z][a-z0-9_]*$/.test(n))) fail('Use small letters in details, for example {{first_name}}.');
    const components = [];
    if (input.header?.type === 'text') {
      const heading = oneLine(input.header.text, LIMITS.header) || fail('Write the heading, or choose to have nothing at the top.');
      if (placeholders(heading).length) fail('Keep the heading plain, without details.');
      components.push({ type: 'HEADER', format: 'TEXT', text: heading });
    }
    if (input.header?.type === 'image') {
      if (!input.header.media) fail('Choose a photo.');
      components.push({ type: 'HEADER', format: 'IMAGE', media: input.header.media });
    }
    components.push({
      type: 'BODY',
      text,
      ...(names.length && {
        example: {
          body_text_named_params: names.map((name) => ({
            param_name: name,
            example: oneLine(input.examples?.[name], 100) || SAMPLES[name] || 'example',
          })),
        },
      }),
    });
    if (input.footer) components.push({ type: 'FOOTER', text: oneLine(input.footer, LIMITS.footer) });
    if (input.callRequest) return [...components, { type: 'call_permission_request' }];
    const wanted = listOf(input.buttons).filter(isObject).slice(0, 10);
    if (wanted.filter((b) => b.type === 'VOICE_CALL').length > 1) fail('A template can have one call button.');
    const buttons = wanted.map((button) => {
      const title = oneLine(button.title, button.type === 'VOICE_CALL' ? LIMITS.button : 25) || fail('Each button needs a label.');
      if (button.type === 'URL') {
        if (!isHttpUrl(button.url)) fail(`The link for “${title}” must start with https://`);
        return { type: 'URL', text: title, url: button.url };
      }
      if (button.type === 'PHONE_NUMBER') {
        const digits = normalizePhone(button.phone, settings.get('store').country) ?? fail(`The phone number for “${title}” does not look right. Include the country code.`);
        return { type: 'PHONE_NUMBER', text: title, phone_number: `+${digits}` };
      }
      if (button.type === 'VOICE_CALL') return { type: 'VOICE_CALL', text: title, ttl_minutes: CALL_BUTTON_WORKS_FOR };
      return { type: 'QUICK_REPLY', text: title };
    });
    // Meta wants all quick replies next to each other.
    buttons.sort((a, b) => (a.type === 'QUICK_REPLY') - (b.type === 'QUICK_REPLY'));
    if (buttons.length) components.push({ type: 'BUTTONS', buttons });
    return components;
  }

  async function submit(template) {
    if (api().mode === 'live' && !publicUrl().startsWith('https://') && template.components.includes('{base}')) {
      fail('This template links to your shop, so the app needs a public https address first. See the going-live guide.');
    }
    const components = withBase(parseJson(template.components, []));
    for (const component of components) {
      if (component.type !== 'HEADER' || component.format !== 'IMAGE') continue;
      const { bytes, mime, filename } = await media.read(component.media);
      component.example = { header_handle: [await api().sampleHandle(bytes, mime, filename ?? 'photo.jpg')] };
      delete component.media;
    }
    const result = await api().createTemplate({
      name: template.name,
      language: template.language,
      category: template.category,
      ...(template.category !== 'AUTHENTICATION' && { parameter_format: 'NAMED' }),
      components,
    });
    db.run(
      'UPDATE templates SET status = ?, meta_id = ?, category = ?, reason = NULL, updated_at = ? WHERE id = ?',
      result.status ?? 'PENDING', result.id, result.category ?? template.category, now(), template.id,
    );
    emit('templates.changed', {});
    return view(row(template.id));
  }

  return {
    row,
    view,
    message,

    list: () => db.all("SELECT * FROM templates ORDER BY category = 'AUTHENTICATION', category, name").map(view),

    /** The approved version of one of the ready-made templates, or null. */
    starter: (key) => db.get("SELECT * FROM templates WHERE starter = ? AND status = 'APPROVED' LIMIT 1", key) ?? null,

    addStarters() {
      const status = api().mode === 'demo' ? 'APPROVED' : 'draft';
      for (const { key, name, category, components } of STARTER_TEMPLATES) {
        if (db.get('SELECT 1 FROM templates WHERE starter = ?', key)) continue;
        save({ name, language: 'en', category, components, status, starter: key });
      }
    },

    /** Leaving practice mode: nothing is approved by Meta yet. */
    resetToDrafts() {
      db.run("UPDATE templates SET status = 'draft', meta_id = NULL, reason = NULL");
      emit('templates.changed', {});
    },

    async create(input) {
      const title = slugify(input.name).replace(/-/g, '_').replace(/[^a-z0-9_]/g, '') || fail('Give the template a name in English letters.');
      const language = oneLine(input.language, 10) || 'en';
      const category = input.category === 'UTILITY' ? 'UTILITY' : 'MARKETING';
      if (db.get('SELECT 1 FROM templates WHERE name = ? AND language = ?', title, language)) fail('You already have a template with that name.');
      const id = save({ name: title, language, category, components: fromForm(input), status: 'draft' });
      try {
        return await submit(row(id));
      } catch (error) {
        db.run('DELETE FROM templates WHERE id = ?', id);
        throw error;
      }
    },

    submit: (id) => submit(row(id)),

    async submitDrafts() {
      const results = { sent: 0, failed: [] };
      for (const draft of db.all("SELECT * FROM templates WHERE status = 'draft'")) {
        try {
          await submit(draft);
          results.sent++;
        } catch (error) {
          results.failed.push({ name: draft.name, reason: error.message });
        }
      }
      return results;
    },

    async remove(id) {
      const template = row(id);
      if (template.meta_id) await api().deleteTemplate(template.name, template.meta_id);
      db.run('DELETE FROM templates WHERE id = ?', id);
      emit('templates.changed', {});
    },

    /** Copies the current state of every template from Meta. */
    async sync() {
      const remote = await api().templates();
      if (!remote) return { count: db.get('SELECT count(*) AS n FROM templates').n };
      db.tx(() => {
        for (const item of remote) {
          const known = db.get('SELECT * FROM templates WHERE name = ? AND language = ?', item.name, item.language);
          // Keep our copy of the photo, which Meta does not hand back in a form we can send.
          const photo = known && part(parseJson(known.components, []), 'HEADER')?.media;
          const components = item.components.map((c) => (c.type === 'HEADER' && c.format !== 'TEXT' && photo ? { ...c, media: photo } : c));
          save({
            name: item.name,
            language: item.language,
            category: item.category,
            components,
            status: item.status,
            metaId: item.id,
            reason: item.rejected_reason && item.rejected_reason !== 'NONE' ? item.rejected_reason : null,
          });
        }
        const names = new Set(remote.map((t) => `${t.name}/${t.language}`));
        for (const local of db.all("SELECT id, name, language, starter FROM templates WHERE status != 'draft'")) {
          if (names.has(`${local.name}/${local.language}`)) continue;
          if (local.starter) db.run("UPDATE templates SET status = 'draft', meta_id = NULL WHERE id = ?", local.id);
          else db.run('DELETE FROM templates WHERE id = ?', local.id);
        }
      });
      emit('templates.changed', {});
      return { count: remote.length };
    },

    /** A webhook told us a template was approved, rejected or paused. */
    applyStatus({ metaId, name, language, status, category, reason }) {
      const template =
        db.get('SELECT * FROM templates WHERE meta_id = ?', metaId) ??
        db.get('SELECT * FROM templates WHERE name = ? AND language = ?', name, language);
      if (!template) return;
      db.run(
        'UPDATE templates SET status = ?, category = ?, reason = ?, updated_at = ? WHERE id = ?',
        status ?? template.status, category ?? template.category, reason ?? null, now(), template.id,
      );
      emit('templates.changed', {});
    },
  };
}
