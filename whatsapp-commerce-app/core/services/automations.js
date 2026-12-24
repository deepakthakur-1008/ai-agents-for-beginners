import { isUsNumber } from '../lib/places.js';
import { clean, fail, newId, notFound, oneLine } from '../lib/util.js';

/** Messages the app sends by itself at the right moment, and the replies the owner writes for it. */
export function automationService({ db, now, emit, settings, contacts, conversations, templates, messages, carts, orders, bot, jobs, publicUrl }) {
  const firstName = (contact) => {
    const name = contacts.displayName(contact);
    return /^[+\d@]/.test(name) ? 'there' : name.split(/\s+/)[0];
  };

  async function remindCart({ cartId, force = false }) {
    const { cart: automation } = settings.get('automations');
    const cart = carts.row(cartId);
    if (!cart || cart.status !== 'open' || !cart.contact_id || (cart.reminded_at && !force)) return null;
    if (!automation.enabled && !force) return null;
    const contact = contacts.row(cart.contact_id);
    const quote = carts.view(cart);
    if (!quote.lines.length || contact.blocked || contact.opted_out_at) return null;
    const conversation = conversations.ensure(contact.id);
    const code = automation.coupon && !carts.quote({ items: quote.lines, coupon: automation.coupon }).couponProblem ? automation.coupon.toUpperCase() : '';
    const items = carts.itemsText(quote);
    let message;
    if (conversations.isOpen(conversation)) {
      const text = `Hi ${firstName(contact)}, you left ${items} in your cart. We saved it for you.${code ? ` Use code ${code} to pay less.` : ''}`;
      message =
        cart.source === 'web'
          ? { type: 'cta', text, label: 'Finish my order', url: `${publicUrl()}/shop/cart/${cart.code}${code ? `?code=${code}` : ''}` }
          : { type: 'buttons', text, buttons: [{ id: 'cart:checkout', title: 'Checkout' }, { id: 'cart:clear', title: 'No thanks' }] };
    } else {
      // A reminder counts as marketing, so it needs permission.
      if (!contact.marketing_opt_in || isUsNumber(contact.wa_id)) return null;
      const template = templates.starter(code ? 'cart_offer' : 'cart_reminder');
      if (!template) return null;
      message = templates.message(template, { name: firstName(contact), items, store: settings.get('store').name, code, link: cart.code });
    }
    carts.markReminded(cart.id);
    return messages.send(contact.id, message, { by: 'bot' });
  }

  async function askReview({ orderId, force = false }) {
    if (!settings.get('automations').review.enabled && !force) return null;
    const order = db.get('SELECT * FROM orders WHERE id = ?', orderId);
    if (!order || order.rating || order.status !== 'delivered') return null;
    const contact = contacts.row(order.contact_id);
    if (contact.blocked || !contact.updates_opt_in) return null;
    if (conversations.isOpen(conversations.ensure(contact.id))) {
      return messages.send(
        contact.id,
        {
          type: 'buttons',
          text: `Hi ${firstName(contact)}, how was your order ${orders.label(order)}?`,
          buttons: [
            { id: `rate:${order.id}:5`, title: 'Great' },
            { id: `rate:${order.id}:3`, title: 'Okay' },
            { id: `rate:${order.id}:1`, title: 'Not good' },
          ],
        },
        { by: 'bot' },
      );
    }
    const template = templates.starter('review_request');
    return template && messages.send(contact.id, templates.message(template, { name: firstName(contact), order: orders.label(order) }), { by: 'bot' });
  }

  jobs.handle('cart_reminder', remindCart);
  jobs.handle('review_request', askReview);

  function readRule(input) {
    const keywords = bot.cleanKeywords(input.keywords);
    const menuLabel = oneLine(input.menuLabel, 24) || null;
    const reply = clean(input.reply, 4000);
    if (!keywords.length && !menuLabel) fail('Add at least one word to listen for, or show it in the menu.');
    if (!reply) fail('Write the reply.');
    return { keywords, menuLabel, reply };
  }

  return {
    remindCart,
    askReview,
    rules: bot.rules.list,
    addRule(input) {
      const rule = readRule(input);
      const id = newId('rul');
      db.run('INSERT INTO rules (id, keywords, reply, menu_label, created_at) VALUES (?, ?, ?, ?, ?)', id, JSON.stringify(rule.keywords), rule.reply, rule.menuLabel, now());
      emit('rules.changed', {});
      return bot.rules.list();
    },
    updateRule(id, input) {
      if (!db.get('SELECT 1 FROM rules WHERE id = ?', id)) notFound('That reply');
      if ('enabled' in input) db.run('UPDATE rules SET enabled = ? WHERE id = ?', Boolean(input.enabled), id);
      if ('reply' in input) {
        const rule = readRule(input);
        db.run('UPDATE rules SET keywords = ?, reply = ?, menu_label = ? WHERE id = ?', JSON.stringify(rule.keywords), rule.reply, rule.menuLabel, id);
      }
      emit('rules.changed', {});
      return bot.rules.list();
    },
    removeRule(id) {
      db.run('DELETE FROM rules WHERE id = ?', id);
      emit('rules.changed', {});
      return bot.rules.list();
    },

    quickReplies: {
      list: () => db.all('SELECT id, shortcut, text FROM quick_replies ORDER BY shortcut'),
      save(input, id) {
        const shortcut = oneLine(input.shortcut, 24).toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '') || fail('Give it a short name.');
        const text = clean(input.text, 4000) || fail('Write the reply.');
        const clash = db.get('SELECT id FROM quick_replies WHERE shortcut = ?', shortcut);
        if (clash && clash.id !== id) fail('You already have a saved reply with that name.');
        if (id) db.run('UPDATE quick_replies SET shortcut = ?, text = ? WHERE id = ?', shortcut, text, id);
        else db.run('INSERT INTO quick_replies (id, shortcut, text) VALUES (?, ?, ?)', newId('qrp'), shortcut, text);
        emit('quick-replies.changed', {});
        return this.list();
      },
      remove(id) {
        db.run('DELETE FROM quick_replies WHERE id = ?', id);
        emit('quick-replies.changed', {});
        return this.list();
      },
    },
  };
}
