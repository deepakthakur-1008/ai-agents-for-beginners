/** Stands in for graph.facebook.com and remembers what it was asked. */
export function fakeMeta() {
  const requests = [];
  const meta = {
    requests,
    sent: () => requests.filter((r) => r.path.endsWith('/messages') && r.body.type).map((r) => r.body),
    templates: [],
    /** Set to an error object to refuse the next message. */
    refuse: null,
    /** Set to an error object to refuse blocking people. */
    refuseBlock: null,
    calls: () => requests.filter((r) => r.path === '/111/calls').map((r) => r.body),
    /** What was last saved as the settings for calls. */
    calling: null,
    /** Set to a function that returns an error object to refuse a call or the settings for calls. */
    refuseCall: () => null,
    permission: { permission: { status: 'no_permission' }, actions: [] },
    token: { is_valid: true, app_id: '333', scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'], expires_at: 0 },
    number: { display_phone_number: '+91 98765 43210', verified_name: 'Marigold Home', quality_rating: 'GREEN', status: 'PENDING' },
    files: new Map(),
    /** What customers see about the business. */
    profile: {},
    async fetch(address, options = {}) {
      const url = new URL(address);
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (url.hostname === 'lookaside.fbsbx.com') return new Response(meta.files.get(url.searchParams.get('mid')));
      if (url.hostname !== 'graph.facebook.com') throw new Error(`Unexpected address ${url}`);
      const path = url.pathname.replace(/^\/v[\d.]+/, '');
      const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
      requests.push({ method: options.method ?? 'GET', path, query: Object.fromEntries(url.searchParams), body, token: options.headers?.authorization });
      const error = (code, message, extra) => json({ error: { code, message, ...extra } }, 400);
      if (path === '/debug_token') return options.headers.authorization === 'Bearer 333|shhh' ? json({ data: meta.token }) : error(190, 'Invalid OAuth access token');
      if (path === '/333/subscriptions') return json({ success: true });
      // Files for a template or a profile photo go up in their own way, with another word before the token.
      if (path === '/upload:1') return options.headers.authorization === 'OAuth EAAtoken' ? json({ h: '4:handle' }) : error(190, 'Invalid OAuth access token');
      if (options.headers.authorization !== 'Bearer EAAtoken') return error(190, 'Invalid OAuth access token');
      if (path === '/111') return json(meta.number);
      if (path === '/111/register') {
        meta.number.status = 'CONNECTED';
        return json({ success: true });
      }
      if (path === '/222') return json({ id: '222', name: 'Marigold', account_review_status: 'APPROVED' });
      if (path === '/222/subscribed_apps') return json({ success: true });
      if (path === '/222/message_templates') {
        if (options.method === 'POST') {
          meta.templates.push({ id: `t${meta.templates.length}`, status: 'PENDING', ...body });
          return json({ id: `t${meta.templates.length - 1}`, status: 'PENDING', category: body.category });
        }
        return json({ data: meta.templates });
      }
      if (path === '/111/media') return json({ id: `up${requests.length}` });
      if (path === '/111/messages') {
        if (body.status === 'read') return json({ success: true });
        if (meta.refuse) {
          const refused = meta.refuse;
          meta.refuse = null;
          return json({ error: refused }, 400);
        }
        return json({ messaging_product: 'whatsapp', contacts: [{ input: body.to, wa_id: body.to, user_id: `IN.${body.to}` }], messages: [{ id: `wamid.${requests.length}` }] });
      }
      if (path === '/111/calls') {
        const refused = meta.refuseCall(body);
        if (refused) return json({ error: refused }, 400);
        return json(body.action === 'connect' ? { messaging_product: 'whatsapp', calls: [{ id: `wacid.${requests.length}` }] } : { success: true });
      }
      if (path === '/111/settings') {
        const refused = meta.refuseCall(body);
        if (refused) return json({ error: refused }, 400);
        meta.calling = body.calling;
        return json({ success: true });
      }
      if (path === '/111/call_permissions') return json({ messaging_product: 'whatsapp', ...meta.permission });
      if (path === '/111/block_users') return meta.refuseBlock ? json({ error: meta.refuseBlock }, 400) : json({ block_users: { added_users: [] } });
      if (path === '/111/whatsapp_business_profile') {
        if (options.method === 'POST') Object.assign(meta.profile, body, body.profile_picture_handle && { profile_picture_url: 'https://pps.whatsapp.net/x' });
        return options.method === 'POST' ? json({ success: true }) : json({ data: [meta.profile] });
      }
      if (['/111/conversational_automation', '/111/whatsapp_commerce_settings'].includes(path)) return json({ success: true });
      if (path === '/333/uploads') return json({ id: 'upload:1' });
      if (path.startsWith('/file')) return json({ url: `https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=${path.slice(1)}`, mime_type: 'image/jpeg' });
      return error(100, `Unsupported request ${options.method} ${path}`);
    },
    /** The webhook Meta would send for a message. */
    incoming: (message, from = '919811122233', name = 'Real Customer') => ({
      object: 'whatsapp_business_account',
      entry: [{ id: '222', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '919876543210', phone_number_id: '111' }, contacts: [{ profile: { name }, wa_id: from }], messages: [{ from, id: `wamid.in${Math.random()}`, timestamp: String(Math.floor(Date.UTC(2026, 11, 24, 6, 30) / 1000)), ...message }] } }] }],
    }),
    /** The webhooks Meta sends about calls: { calls: [...] } or { statuses: [...] }. */
    aboutCall: (value, from = '919811122233') => ({
      object: 'whatsapp_business_account',
      entry: [{ id: '222', changes: [{ field: 'calls', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '919876543210', phone_number_id: '111' }, contacts: [{ profile: { name: 'Real Customer' }, wa_id: from }], ...value } }] }],
    }),
    status: (wamid, status, extra) => ({
      object: 'whatsapp_business_account',
      entry: [{ id: '222', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '919876543210', phone_number_id: '111' }, statuses: [{ id: wamid, status, timestamp: '1798093800', recipient_id: '919811122233', ...extra }] } }] }],
    }),
  };
  return meta;
}
