/** Ready-made message templates. {base} becomes the shop's web address. */
const body = (text, example) => ({
  type: 'BODY',
  text,
  example: { body_text_named_params: Object.entries(example).map(([name, value]) => ({ param_name: name, example: value })) },
});
const link = (text, path, example) => ({ type: 'URL', text, url: `{base}${path}{{1}}`, example: [`{base}${path}${example}`] });
const page = (text, path) => ({ type: 'URL', text, url: `{base}${path}` });
const tap = (text) => ({ type: 'QUICK_REPLY', text });
const buttons = (...list) => ({ type: 'BUTTONS', buttons: list });

const viewOrder = buttons(link('View order', '/shop/order/', 'a1b2c3d4'));

export const STARTER_TEMPLATES = [
  {
    key: 'order_confirmed',
    name: 'order_confirmed',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, your order {{order}} is confirmed. The total is {{total}}. We will message you when it is on its way.', {
        name: 'Asha',
        order: '#1001',
        total: '₹1,499',
      }),
      viewOrder,
    ],
  },
  {
    key: 'payment_request',
    name: 'payment_request',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, we saved your order {{order}}. Please pay {{total}} so we can start packing it.', {
        name: 'Asha',
        order: '#1001',
        total: '₹1,499',
      }),
      buttons(link('Pay now', '/shop/order/', 'a1b2c3d4')),
    ],
  },
  {
    key: 'payment_received',
    name: 'payment_received',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, we received your payment of {{total}} for order {{order}}. Thank you.', {
        name: 'Asha',
        total: '₹1,499',
        order: '#1001',
      }),
      viewOrder,
    ],
  },
  {
    key: 'order_packed',
    name: 'order_packed',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, your order {{order}} is packed and will be sent soon.', { name: 'Asha', order: '#1001' }),
      viewOrder,
    ],
  },
  {
    key: 'order_shipped',
    name: 'order_shipped',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, your order {{order}} is on its way. Delivery details: {{delivery}}. You can follow it below.', {
        name: 'Asha',
        order: '#1001',
        delivery: 'BlueDart, number 78412390',
      }),
      viewOrder,
    ],
  },
  {
    key: 'order_delivered',
    name: 'order_delivered',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, your order {{order}} has been delivered. If anything is not right, reply here and we will help.', {
        name: 'Asha',
        order: '#1001',
      }),
      viewOrder,
    ],
  },
  {
    key: 'order_cancelled',
    name: 'order_cancelled',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, your order {{order}} has been cancelled. Reply here if you have any questions.', {
        name: 'Asha',
        order: '#1001',
      }),
      viewOrder,
    ],
  },
  {
    key: 'review_request',
    name: 'review_request',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, how was your order {{order}}? Tap a button to tell us.', { name: 'Asha', order: '#1001' }),
      buttons(tap('Great'), tap('Okay'), tap('Not good')),
    ],
  },
  {
    key: 'continue_chat',
    name: 'continue_chat',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, this is {{store}}. We have an answer to your question. Tap below to carry on the chat.', {
        name: 'Asha',
        store: 'Marigold Home',
      }),
      buttons(tap('Continue')),
    ],
  },
  {
    key: 'cart_reminder',
    name: 'cart_reminder',
    category: 'MARKETING',
    components: [
      body('Hi {{name}}, you left {{items}} in your cart at {{store}}. We saved it for you.', {
        name: 'Asha',
        items: 'Blue vase and 1 more',
        store: 'Marigold Home',
      }),
      buttons(link('Finish my order', '/shop/cart/', 'K7M2QP'), tap('Stop offers')),
    ],
  },
  {
    key: 'cart_offer',
    name: 'cart_offer',
    category: 'MARKETING',
    components: [
      body('Hi {{name}}, you left {{items}} in your cart at {{store}}. Use code {{code}} at checkout to pay less.', {
        name: 'Asha',
        items: 'Blue vase and 1 more',
        store: 'Marigold Home',
        code: 'WELCOME10',
      }),
      buttons(link('Finish my order', '/shop/cart/', 'K7M2QP'), tap('Stop offers')),
    ],
  },
  {
    key: 'offer',
    name: 'special_offer',
    category: 'MARKETING',
    components: [
      body('Hi {{name}}, a special offer from {{store}}: {{offer}}. Use code {{code}} at checkout.', {
        name: 'Asha',
        store: 'Marigold Home',
        offer: '10% off everything this week',
        code: 'WELCOME10',
      }),
      buttons(link('Shop now', '/shop?code=', 'WELCOME10'), tap('Stop offers')),
    ],
  },
  {
    key: 'new_arrivals',
    name: 'new_arrivals',
    category: 'MARKETING',
    components: [
      body('Hi {{name}}, new at {{store}}: {{products}}. Have a look before they sell out.', {
        name: 'Asha',
        store: 'Marigold Home',
        products: 'handmade planters and brass lamps',
      }),
      buttons(page('See what is new', '/shop'), tap('Stop offers')),
    ],
  },
  {
    key: 'call_permission',
    name: 'call_permission',
    category: 'UTILITY',
    components: [
      body('Hi {{name}}, this is {{store}}. May we call you on WhatsApp about your order or your question?', { name: 'Asha', store: 'Marigold Home' }),
      { type: 'call_permission_request' },
    ],
  },
  {
    key: 'login_code',
    name: 'login_code',
    category: 'AUTHENTICATION',
    components: [
      { type: 'BODY', add_security_recommendation: true },
      { type: 'FOOTER', code_expiration_minutes: 10 },
      buttons({ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }),
    ],
  },
];

export const STARTER_REPLIES = [
  ['thanks', 'Thank you for your message. How can we help?'],
  ['delivery', 'We usually deliver within 3 to 5 days. You will get a message here when your order is on its way.'],
  ['returns', 'You can return any item within 7 days. Please send us your order number and a photo.'],
  ['bye', 'Glad we could help. Have a lovely day.'],
];

export const STARTER_RULES = [
  { keywords: ['delivery time', 'how long', 'when will'], reply: 'We usually deliver within 3 to 5 days, and we message you here at each step.' },
  { keywords: ['return', 'refund', 'exchange'], reply: 'You can return any item within 7 days. Send us your order number and a photo, and we will arrange it.' },
];
