import { useInfiniteQuery, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api, get, queryText } from '../lib/api';
import { money } from '../lib/format';
import { useLive, type LiveEvent } from '../lib/live';
import type {
  Call, Calling, Campaign, Contact, Conversation, ConversationDetails, Coupon, Id, Label, LeftCart, Message, Order, Person, Policy, Product, QuickReply, Rule, SavedAnswer, Session, Settings, Template,
} from '../lib/types';
import { toast } from '../ui/kit';
import { announce } from './notify';

export interface ThreadData { messages: Message[]; more: boolean }
export interface Counts { unread: number; waiting: number; mine: number; archived: number }
export interface ChatFilter { filter: string; label: string }

const fetcher = <T>(path: string) => () => get<T>(path);

export const useSession = () => useQuery({ queryKey: ['session'], queryFn: fetcher<Session>('/session'), staleTime: Infinity });
/** For screens that only show once someone has signed in. */
export const useMe = () => {
  const session = useSession().data!;
  return {
    ...session,
    user: session.user!,
    owner: session.user?.role === 'owner',
    currency: session.store.currency,
    /** Whether a WhatsApp number is connected. Until then, chats happen on the practice phone. */
    connected: session.connection.mode === 'live',
    /** Whether the shop is still a rehearsal. Once it is open real people can order, with or without WhatsApp. */
    practising: session.store.status === 'practice',
    paused: session.store.status === 'paused',
  };
};

export const useConversations = ({ filter, label }: ChatFilter, limit: number) =>
  useQuery({
    queryKey: ['conversations', filter, label, limit],
    queryFn: fetcher<{ conversations: Conversation[]; counts: Counts }>(`/conversations?${queryText({ filter, label, limit })}`),
    placeholderData: (before) => before,
  });
export const useChatSearch = (q: string) =>
  useQuery({
    queryKey: ['search', q],
    queryFn: fetcher<{ conversations: Conversation[]; messages: Message[] }>(`/search?${queryText({ q })}`),
    placeholderData: (before) => before,
    enabled: Boolean(q),
  });
export const useConversation = (id: string) => useQuery({ queryKey: ['conversation', id], queryFn: fetcher<ConversationDetails>(`/conversations/${id}`) });
export const useThread = (id: string) => useQuery({ queryKey: ['messages', id], queryFn: fetcher<ThreadData>(`/conversations/${id}/messages`), staleTime: Infinity });
export const useLabels = () => useQuery({ queryKey: ['labels'], queryFn: fetcher<Label[]>('/labels') });
export const useQuickReplies = () => useQuery({ queryKey: ['quick-replies'], queryFn: fetcher<QuickReply[]>('/quick-replies') });
export const useTemplates = () => useQuery({ queryKey: ['templates'], queryFn: fetcher<Template[]>('/templates') });
export const useProducts = (q = '') => useQuery({ queryKey: ['products', q], queryFn: fetcher<Product[]>(`/products?${queryText({ q })}`), placeholderData: (before) => before });
export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: fetcher<Settings>('/settings') });
export const useContacts = (query: Record<string, string | number>) =>
  useQuery({ queryKey: ['contacts', query], queryFn: fetcher<{ total: number; practice: number; contacts: Contact[] }>(`/contacts?${queryText(query)}`), placeholderData: (before) => before });
export const useOrders = (query: Record<string, string | number>) =>
  useQuery({
    queryKey: ['orders', query],
    queryFn: fetcher<{ total: number; counts: Record<string, number>; orders: Order[] }>(`/orders?${queryText(query)}`),
    placeholderData: (before) => before,
  });
export const useOrder = (id: string) => useQuery({ queryKey: ['order', id], queryFn: fetcher<Order>(`/orders/${id}`) });
export const useLeftCarts = () => useQuery({ queryKey: ['carts'], queryFn: fetcher<LeftCart[]>('/carts') });
export const useCoupons = () => useQuery({ queryKey: ['coupons'], queryFn: fetcher<Coupon[]>('/coupons') });
/** The codes that can still be used. Those of the sample shop are only good for practising. */
export const useWorkingCoupons = (practice: boolean) =>
  (useCoupons().data ?? []).filter((c) => c.active && (practice || !c.practice) && (c.expiresAt ?? Infinity) > Date.now() && c.used < (c.maxUses ?? Infinity));
export const useCampaigns = () => useQuery({ queryKey: ['campaigns'], queryFn: fetcher<Campaign[]>('/campaigns') });
export const useRules = () => useQuery({ queryKey: ['rules'], queryFn: fetcher<Rule[]>('/rules') });
export const useTeam = () => useQuery({ queryKey: ['team'], queryFn: fetcher<Person[]>('/team') });
/** Calls that are ringing or going on. */
export const useCallsNow = () => useQuery({ queryKey: ['calls', 'now'], queryFn: fetcher<Call[]>('/calls/now') });
export const useCallLog = (query: { filter: string; q: string }) =>
  useInfiniteQuery({
    queryKey: ['calls', 'log', query],
    queryFn: ({ pageParam }) => get<{ calls: Call[]; more: boolean; missed: number }>(`/calls?${queryText({ ...query, offset: pageParam })}`),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.more ? pages.reduce((sum, page) => sum + page.calls.length, 0) : undefined),
    placeholderData: (before) => before,
  });
/** Whether this customer may be called. Asked again each time, because they can change their mind in WhatsApp. */
export const useCalling = (chatId: string) => useQuery({ queryKey: ['calling', chatId], queryFn: fetcher<Calling>(`/conversations/${chatId}/calling`), staleTime: 0, gcTime: 0 });

export interface Home {
  currency: string;
  today: { orders: number; revenue: number };
  yesterday: { orders: number; revenue: number };
  unread: number; waiting: number; mine: number; missedCalls: number; toPack: number; toShip: number; unpaid: number;
  lowStock: { id: string; name: string; stock: number }[];
  replies: { used: number; free: number };
  cost: { byType: { category: string | null; count: number; amount: number | null }[]; total: number | null; currency: string };
  alerts: { id: string; level: string; text: string; at: number }[];
  checklist: { id: 'try' | 'product' | 'store' | 'payments' | 'open' | 'live'; done: boolean }[];
  startedToday: number;
}
export const useHome = () => useQuery({ queryKey: ['home'], queryFn: fetcher<Home>('/home') });

export interface Ai {
  settings: Settings['ai'];
  problem: string | null;
  models: { id: string; name: string; about: string }[];
  policies: Policy[];
  answers: SavedAnswer[];
  month: { cost: number; answered: number; handedOver: number; suggested: number };
  /** Answers of the team in the chats that were not looked at yet. */
  unread: number;
  learning: { running: boolean; found: number; problem: string | null } | null;
  recent: { id: Id; conversationId: Id; at: number; text: string; handedOver: boolean; customer: string }[];
}
export const useAi = () => useQuery({ queryKey: ['ai'], queryFn: fetcher<Ai>('/ai') });
/** Connecting, checking and the like answer with everything the page shows, so it can change at once. */
export function useAiCall() {
  const client = useQueryClient();
  return async (method: string, path: string, body?: unknown) => {
    const now = await api<Ai>(method, `/ai/${path}`, body);
    client.setQueryData(['ai'], now);
    return now;
  };
}

/** Which saved answers go out of date when something changes on the server. */
const AFFECTS: Record<string, string[]> = {
  'conversation.changed': ['conversations', 'conversation', 'home'],
  'contact.changed': ['contacts', 'contact', 'conversation', 'conversations', 'labels', 'calls', 'calling'],
  'contact.removed': ['contacts', 'conversations', 'labels', 'home', 'orders', 'calls'],
  'labels.changed': ['labels', 'contacts', 'conversations', 'conversation'],
  'order.new': ['orders', 'order', 'home', 'reports', 'contact', 'conversation', 'carts'],
  'order.changed': ['orders', 'order', 'home', 'reports', 'contact', 'conversation'],
  'products.changed': ['products', 'home'],
  'coupons.changed': ['coupons'],
  'templates.changed': ['templates'],
  'campaign.changed': ['campaigns', 'campaign', 'home'],
  'rules.changed': ['rules'],
  'quick-replies.changed': ['quick-replies'],
  'team.changed': ['team', 'session'],
  'alerts.changed': ['home'],
  'settings.changed': ['settings', 'session', 'home', 'ai'],
  'ai.changed': ['ai'],
  'call.changed': ['calls', 'calling', 'conversation', 'home', 'reports'],
};

function place(client: QueryClient, message: Message) {
  client.setQueryData<ThreadData>(['messages', message.conversationId], (thread) => {
    if (!thread) return thread;
    const at = thread.messages.findIndex((m) => m.id === message.id);
    if (at >= 0) return { ...thread, messages: thread.messages.with(at, message) };
    // A change to a message further back than what is loaded.
    if (thread.more && message.at < (thread.messages[0]?.at ?? 0)) return thread;
    return { ...thread, messages: thread.messages.toSpliced(thread.messages.findLastIndex((m) => m.at <= message.at) + 1, 0, message) };
  });
}

/** Keeps every open screen up to date, and tells the person when a customer writes or orders. */
export function useSync(openChat: string | null, notify: { sound: boolean; desktop: boolean }) {
  const client = useQueryClient();
  const stale = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Several things often change at once, so gather them and refresh each list once.
  const refresh = (names: string[]) => {
    names.forEach((name) => stale.current.add(name));
    timer.current ??= setTimeout(() => {
      timer.current = undefined;
      const list = [...stale.current];
      stale.current.clear();
      list.forEach((name) => void client.invalidateQueries({ queryKey: [name] }));
    }, 120);
  };

  const messageCame = async (message: Message) => {
    const watching = openChat === message.conversationId && document.hasFocus();
    if (watching || message.direction !== 'in' || message.type === 'call') return;
    const chat = await get<ConversationDetails>(`/conversations/${message.conversationId}`).catch(() => null);
    if (!chat || chat.muted || chat.contact.blocked) return;
    announce(notify, chat.contact.name, chat.last?.text ?? 'New message', `/chats/${message.conversationId}`);
  };
  const orderCame = (order: Order) => {
    if (order.source === 'created by you') return;
    const title = `New ${order.practice ? 'practice order' : 'order'} ${order.label}`;
    const text = `${order.contact.name}, ${money(order.total, order.currency)}`;
    toast(`${title}: ${text}`);
    announce(notify, title, text, `/orders/${order.id}`);
  };

  /** The ringing itself is up to the call window. */
  const callCame = (call?: Call) => {
    if (call?.direction !== 'in') return;
    const path = `/chats/${call.conversationId}`;
    if (call.status === 'ringing') announce({ ...notify, sound: false }, call.contact.name, 'is calling on WhatsApp', path);
    if (call.status === 'missed') announce(notify, 'Missed call', call.contact.name, path);
  };

  useLive(({ type, data }: LiveEvent) => {
    if (type === 'message.new' || type === 'message.changed') {
      place(client, data.message);
      if (type === 'message.new') void messageCame(data.message);
      return;
    }
    if (type === 'message.removed') {
      client.setQueryData<ThreadData>(['messages', data.conversationId], (t) => t && { ...t, messages: t.messages.filter((m) => m.id !== data.id) });
      return;
    }
    // The server did not let us listen. It may be restarting, or this person may have been signed out.
    if (type === 'refused') return void client.invalidateQueries({ queryKey: ['session'] });
    if (type === 'order.new') orderCame(data.order);
    if (type === 'call.changed') callCame(data.call);
    if (type === 'mode.changed' || type === 'reconnected') return void client.invalidateQueries();
    if (AFFECTS[type]) refresh(AFFECTS[type]);
  });
}
