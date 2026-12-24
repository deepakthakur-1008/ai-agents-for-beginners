import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState } from 'react';
import { get, post } from '../lib/api';
import { useStored } from '../lib/hooks';
import type { Line, Order, Product, Quote } from '../lib/types';

export interface ShopInfo {
  name: string;
  tagline: string;
  about: string;
  color: string;
  country: string;
  currency: string;
  phone: string;
  email: string;
  address: string;
  legalName: string;
  grievanceOfficer: string;
  returns: string;
  freeShippingOver: number | null;
  shippingFee: number;
  canFindOrders: boolean;
  categories: { name: string; count: number }[];
  payments: { id: string; label: string; hint: string }[];
  /** How long recordings of calls are kept, if any are made. */
  recordsCalls: { days: number } | false;
  /** An AI helps to answer, so it reads the chats. */
  usesAi: boolean;
  /** The shop is not open yet, so nothing that happens here is real. */
  practice: boolean;
  paused: boolean;
  chat: string | null;
  call: { whatsapp: string | null; phone: string | null; closedUntil: string | null };
}

export interface ShopProduct extends Pick<Product, 'id' | 'slug' | 'name' | 'description' | 'price' | 'compareAt' | 'category' | 'options' | 'image' | 'images'> {
  soldOut: boolean;
  /** How many are left, once there are only a few. */
  left: number | null;
}

type Shared = 'number' | 'label' | 'status' | 'paymentMethod' | 'paymentStatus' | 'items' | 'subtotal' | 'discount' | 'coupon' | 'shipping' | 'tax' | 'total' | 'currency' | 'courier' | 'trackingNumber' | 'trackingUrl' | 'practice' | 'createdAt' | 'pageUrl';
export interface ShopOrder extends Pick<Order, Shared> {
  address: { text: string };
  history: { kind: string; at: number }[];
}
export interface ShopOrderPage extends ShopOrder {
  methodLabel: string;
  upi: { vpa: string; amount: string; link: string } | null;
  canPay: boolean;
  canPretend: boolean;
  /** The shopper gets a message as soon as the payment has arrived. */
  tellsPaid: boolean;
  chat: string | null;
}

export type Item = Pick<Line, 'productId' | 'option' | 'quantity'>;

const Context = createContext<ShopInfo | null>(null);
export const ShopProvider = Context.Provider;
export const useShop = () => useContext(Context)!;

export const useProducts = () => useQuery({ queryKey: ['products'], queryFn: () => get<ShopProduct[]>('/shop/products') });
export const useProduct = (slug: string) =>
  useQuery({ queryKey: ['product', slug], queryFn: () => get<ShopProduct & { chat: string | null; related: ShopProduct[] }>(`/shop/products/${encodeURIComponent(slug)}`) });

// ---- The cart. It lives in the browser; prices always come from the shop.

interface Cart {
  items: Item[];
  coupon: string;
  code: string;
  /** Stays with the cart, also when the page is loaded again, so that one cart never becomes two orders. */
  attempt?: string;
}
const EMPTY: Cart = { items: [], coupon: '', code: '' };
const MOST_OF_ONE = 99;
const same = (a: Item, b: Item) => a.productId === b.productId && a.option === b.option;

export function useCart() {
  const [cart, setCart] = useStored<Cart>('cart', EMPTY);
  return {
    ...cart,
    count: cart.items.reduce((sum, item) => sum + item.quantity, 0),
    update: (values: Partial<Cart>) => setCart((now) => ({ ...now, ...values })),
    clear: () => setCart(EMPTY),
    add: (item: Item) =>
      setCart((now) => {
        const known = now.items.find((other) => same(other, item));
        const items = known ? now.items.map((other) => (other === known ? { ...other, quantity: Math.min(MOST_OF_ONE, other.quantity + item.quantity) } : other)) : [...now.items, item];
        return { ...now, items, attempt: now.items.length ? now.attempt : undefined };
      }),
    /** A quantity of nothing takes it out. */
    change: (item: Item, quantity: number) =>
      setCart((now) => ({ ...now, items: now.items.map((other) => (same(other, item) ? { ...other, quantity: Math.min(MOST_OF_ONE, quantity) } : other)).filter((other) => other.quantity > 0) })),
  };
}

/** What the cart costs right now. Things that sold out in the meantime leave the cart, and `notes` says so. */
export function useQuote() {
  const cart = useCart();
  const [notes, setNotes] = useState<string[]>([]);
  const query = useQuery({
    queryKey: ['quote', cart.items, cart.coupon],
    queryFn: () => post<Quote>('/shop/quote', { items: cart.items, coupon: cart.coupon || undefined }),
    enabled: cart.items.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const { data } = query;
  const settled = data && !query.isPlaceholderData;
  useEffect(() => {
    if (!settled || !data.problems.length) return;
    setNotes(data.problems);
    cart.update({ items: data.lines.map(({ productId, option, quantity }) => ({ productId, option, quantity })) });
  }, [settled, data]);
  return { quote: cart.items.length ? data : undefined, query, notes, waiting: !settled, cart };
}

/** Saves the cart at the shop, so it can go on in WhatsApp or be opened on another device. */
export async function saveCart(cart: ReturnType<typeof useCart>, person: { name?: string; phone?: string; marketing?: boolean } = {}) {
  const saved = await post<{ code: string; chat: string | null }>('/shop/cart', { code: cart.code || undefined, items: cart.items, coupon: cart.coupon || undefined, ...person });
  cart.update({ code: saved.code });
  return saved;
}

// ---- Orders placed from this browser, newest first

const MOST = 30;
export function useOwnOrders() {
  const [tokens, setTokens] = useStored<string[]>('orders', []);
  return { tokens, add: (token: string) => setTokens((now) => [token, ...now.filter((other) => other !== token)].slice(0, MOST)), forget: () => setTokens([]) };
}

/** Proof that the shopper entered the code sent to their number. */
export const usePass = () => useStored<string>('pass', '');
