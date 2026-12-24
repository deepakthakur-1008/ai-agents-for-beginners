export type Id = string;

export interface Label { id: Id; name: string; color: string; count?: number }

export interface Contact {
  id: Id;
  name: string;
  savedName: string;
  profileName: string;
  username: string;
  phone: string;
  waId: string | null;
  email: string;
  address: string;
  notes: string;
  labels: Label[];
  updates: boolean;
  marketing: boolean;
  optInSource: string | null;
  optInAt: number | null;
  optedOutAt: number | null;
  blocked: boolean;
  practice: boolean;
  createdAt: number;
  orders?: number;
  spent?: number;
  conversationId?: Id | null;
  lastMessageAt?: number | null;
  recentOrders?: Order[];
}

export type Status = 'sending' | 'accepted' | 'sent' | 'delivered' | 'read' | 'failed' | null;

export interface Conversation {
  id: Id;
  contact: Pick<Contact, 'id' | 'name' | 'phone' | 'username' | 'labels' | 'blocked' | 'practice'>;
  last: { text: string; type: string; direction: Direction; status: Status; at: number } | null;
  unread: number;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  needsHuman: boolean;
  assignedTo: Id | null;
  botPausedUntil: number | null;
  windowEndsAt: number | null;
  /** When the AI is going to answer, if no person does. */
  aiAt: number | null;
  freeUntil: number | null;
  ad: { headline?: string; body?: string; source_url?: string; source_type?: string } | null;
}
export interface ConversationDetails extends Omit<Conversation, 'contact'> { contact: Contact }

type Direction = 'in' | 'out' | 'note' | 'system';

export interface Choice { id: string; title: string; description?: string; type?: string; url?: string; phone?: string; code?: string }
export interface Card { media: Id; text: string; label?: string; url?: string; buttons?: Choice[] }

/** Everything any kind of message can hold. Which parts are there depends on the type. */
export interface Content {
  text?: string;
  caption?: string;
  media?: Id;
  metaId?: string;
  fileError?: boolean;
  mime?: string;
  filename?: string;
  voice?: boolean;
  animated?: boolean;
  header?: { type: string; text?: string; media?: Id };
  footer?: string;
  buttons?: Choice[];
  button?: string;
  sections?: { title?: string; rows?: Choice[]; skus?: string[] }[];
  cards?: Card[];
  label?: string;
  url?: string;
  latitude?: number;
  longitude?: number;
  name?: string;
  address?: string;
  contacts?: { name: string; phone?: string; email?: string; company?: string }[];
  items?: { sku: string; quantity: number; price: number; currency: string; name?: string }[];
  title?: string;
  description?: string;
  allowed?: boolean;
  status?: string;
  callId?: Id;
  recording?: Id;
  /** A template that ends with WhatsApp's own question whether the shop may call. */
  callRequest?: boolean;
  sku?: string;
  forwarded?: boolean;
  /** Code of the product a customer was looking at when they wrote. */
  about?: string;
  country?: string;
  values?: Record<string, string>;
  /** What an answer by the AI rests on. */
  basis?: Basis[];
}

interface Basis { title: string; chat?: Id }

export interface Message {
  id: Id;
  wamid: string | null;
  conversationId: Id;
  direction: Direction;
  type: string;
  content: Content;
  status: Status;
  error: { code?: number; message: string; fix?: string; retry?: boolean } | null;
  sentBy: string | null;
  replyTo: { id: Id; direction: Direction; type: string; text: string; media?: Id } | null;
  reactions: { customer: string | null; ours: string | null };
  starred: boolean;
  edited: boolean;
  deleted: boolean;
  campaignId: Id | null;
  at: number;
  deliveredAt: number | null;
  readAt: number | null;
  contact?: string;
}

/** A reply the AI wrote for the team to send. */
export interface Suggestion {
  /** The message it was written after. Once the chat goes on, it is out of date. */
  after: string;
  /** What someone had typed, if it was used for the reply. */
  draft: string;
  action: 'answer' | 'small_talk' | 'hand_over' | 'no_reply';
  reply: string;
  basis: Basis[];
  /** What to check or decide before sending. */
  note: string;
  products: Pick<Product, 'id' | 'name' | 'image'>[];
}

/** Something the owner wrote down for the AI, or a file it reads. */
export interface Policy { id: Id; title: string; text: string; state: 'ready' | 'reading' | 'check' | 'failed'; updatedAt: number }
export interface SavedAnswer { id: Id; question: string; answer: string; status: 'new' | 'approved'; practice: boolean }

export interface Product {
  id: Id;
  sku: string;
  slug: string;
  name: string;
  description: string;
  price: number;
  compareAt: number | null;
  stock: number | null;
  category: string;
  options: { name: string; values: string[] } | null;
  image: Id | null;
  images: Id[];
  active: boolean;
  /** At the top of the shop. */
  first: boolean;
  /** Part of the sample shop. Real customers never see it. */
  practice: boolean;
}

export interface Line {
  productId: Id;
  sku: string;
  slug: string;
  name: string;
  option: string | null;
  image: Id | null;
  price: number;
  quantity: number;
  total: number;
}

export interface Quote {
  lines: Line[];
  count: number;
  subtotal: number;
  discount: number;
  coupon: { code: string; label: string } | null;
  couponProblem: string | null;
  shipping: number;
  tax: number;
  total: number;
  currency: string;
  problems: string[];
}

export type OrderStatus = 'new' | 'confirmed' | 'packed' | 'shipped' | 'delivered' | 'cancelled';

export interface Order {
  id: Id;
  number: number;
  label: string;
  status: OrderStatus;
  paymentMethod: string;
  paymentStatus: 'pending' | 'paid' | 'cod' | 'refunded';
  paymentRef: string | null;
  items: Line[];
  subtotal: number;
  discount: number;
  coupon: string | null;
  shipping: number;
  tax: number;
  total: number;
  currency: string;
  address: { text: string; name?: string; phone?: string; location?: { latitude: number; longitude: number } };
  note: string;
  courier: string;
  trackingNumber: string;
  trackingUrl: string;
  source: string;
  rating: number | null;
  createdAt: number;
  updatedAt: number;
  pageUrl: string;
  practice: boolean;
  contact: { id: Id; name: string; phone: string };
  methodLabel?: string;
  history?: { kind: string; detail: string | null; by: string | null; at: number }[];
  conversationId?: Id;
  /** Opens the owner's own WhatsApp with the update written, while no number is connected here. */
  ownWhatsApp?: string | null;
  /** The steps this customer gets a message about, such as "shipped" or "paid". */
  tells?: string[];
}

/** What someone chose and then left without ordering. */
export interface LeftCart {
  id: Id;
  items: string;
  total: number;
  currency: string;
  updatedAt: number;
  remindedAt: number | null;
  contact: { id: Id; name: string; phone: string };
  ownWhatsApp: string | null;
}

export interface Template {
  id: Id;
  name: string;
  language: string;
  category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';
  status: string;
  reason: string | null;
  starter: string | null;
  header: { type: string; text?: string; media?: Id } | null;
  text: string;
  footer: string;
  buttons: Choice[];
  callRequest: boolean;
  variables: { key: string; name: string; label: string; example: string }[];
}

export interface Campaign {
  id: Id;
  name: string;
  status: 'scheduled' | 'sending' | 'done' | 'stopped';
  scheduledAt: number | null;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
  template: Template | null;
  variables: Record<string, string>;
  audience: { type?: string; labels?: Id[]; contacts?: Id[] };
  practice: boolean;
  /** WhatsApp asked to send more slowly, so the rest waits until then. */
  pausedUntil: number | null;
  results: { total: number; waiting: number; skipped: number; sent: number; delivered: number; read: number; failed: number; replied: number };
  recipients?: { contactId: Id; conversationId: Id | null; name: string; status: string; reason: string }[];
}

export interface Coupon {
  code: string;
  kind: 'percent' | 'amount' | 'shipping';
  value: number;
  minTotal: number;
  maxUses: number | null;
  used: number;
  expiresAt: number | null;
  active: boolean;
  practice: boolean;
  label: string;
}

export interface Rule { id: Id; keywords: string[]; reply: string; menuLabel: string; person: boolean; enabled: boolean; used: number }
export interface QuickReply { id: Id; shortcut: string; text: string }
export interface Person { id: Id; name: string; email: string; role: 'owner' | 'agent'; active: boolean }

export interface Call {
  id: Id;
  direction: 'in' | 'out';
  status: 'ringing' | 'active' | 'missed' | 'declined' | 'ended' | 'failed';
  /** What happened, in words. */
  text: string;
  conversationId: Id;
  contact: { id: Id; name: string; phone: string; practice: boolean };
  handledBy: Id | null;
  /** The button or link the customer used, in words. */
  source: string;
  startedAt: number;
  connectedAt: number | null;
  endedAt: number | null;
  recording: Id | null;
  /** Who records a call that is going on: WhatsApp, this app by itself, or this app at the press of a button. */
  records: 'whatsapp' | 'auto' | 'button' | null;
  /** The other side's half of the connection. Only while the call goes on. */
  session: { sdp_type: 'offer' | 'answer'; sdp: string } | null;
  /** The customer's phone is ringing. */
  rings: boolean;
  /** Missed, and nobody has got back to them yet. Only in the call list. */
  open?: boolean;
}

/** Whether a customer may be called, and if not, how to get there. */
export interface Calling {
  on: boolean;
  problem: 'blocked' | 'practice' | 'offline' | null;
  allowed: boolean;
  permanent: boolean;
  until: number | null;
  askedAt: number | null;
  askAgainAt: number | null;
  canAsk: boolean;
  /** Our calls in a row that they did not pick up. */
  unanswered: number;
  how: 'question' | 'template' | null;
  phone: string;
}

export type ShopStatus = 'practice' | 'open' | 'paused';

export interface Session {
  user: Person | null;
  hasOwner: boolean;
  needsSetup: boolean;
  needsCode: boolean;
  connection: { mode: 'demo' | 'live'; phone?: string; verifiedName?: string; quality?: string; limit?: string; webhookAt?: number | null; connectedAt?: number | null };
  store: { name: string; status: ShopStatus; currency: string; country: string; timezone: string; color: string };
  team: { id: Id; name: string }[];
}

export interface Uploaded { id: Id; kind: 'image' | 'video' | 'audio' | 'sticker' | 'document'; mime: string; filename: string; size: number }

export interface Day { open: string; close: string }
export interface Settings {
  store: {
    ready: boolean; name: string; tagline: string; about: string; country: string; currency: string; timezone: string; phone: string; email: string; address: string;
    legalName: string; grievanceOfficer: string; returns: string; color: string; shippingFee: number; freeShippingOver: number | null; taxPercent: number; verifyPhone: boolean;
  };
  whatsapp: { mode: 'demo' | 'live'; phoneNumberId: string; wabaId: string; appId: string; accessToken: boolean; appSecret: boolean; pin: boolean; catalogId: string; displayPhone: string };
  payments: {
    cod: boolean;
    upi: { enabled: boolean; vpa: string; name: string };
    razorpay: { enabled: boolean; keyId: string; keySecret: boolean | string; webhookSecret: boolean | string };
    stripe: { enabled: boolean; secretKey: boolean | string; webhookSecret: boolean | string };
  };
  hours: { enabled: boolean; days: Record<string, Day | null> };
  calls: {
    enabled: boolean;
    button: boolean;
    hours: 'shop' | 'always';
    callback: boolean;
    missed: { enabled: boolean; text: string };
    recording: { when: 'never' | 'button' | 'always'; reason: string; language: string; announcement: Id | ''; text: string; keepDays: number };
  };
  automations: {
    menu: { enabled: boolean; text: string };
    away: { enabled: boolean; text: string };
    orders: Record<'enabled' | 'placed' | 'paid' | 'packed' | 'shipped' | 'delivered' | 'cancelled', boolean>;
    cart: { enabled: boolean; minutes: number; coupon: string };
    review: { enabled: boolean; hours: number };
  };
  ai: {
    key: boolean;
    mode: 'off' | 'suggest' | 'answer';
    when: 'always' | 'closed' | 'late';
    /** Minutes to wait for a person first. */
    wait: number;
    model: string;
    introduction: string;
    person: string;
    style: string;
    history: boolean;
    /** The most it may cost a month, in US dollars. */
    monthly: number;
  };
  inbox: { readReceipts: boolean };
  costs: { currency: string; marketing: number | null; utility: number | null; authentication: number | null; service: number | null; calls: number | null };
  publicUrl: string;
  chatLink: string | null;
  /** Starts a call on WhatsApp, or on the practice phone. */
  callLink: string | null;
  /** Payment companies that are switched on with keys that only take pretend money. */
  testKeys: string[];
  /** The words about the shop are still the made-up ones of the sample shop. */
  sampleTexts: boolean;
}
