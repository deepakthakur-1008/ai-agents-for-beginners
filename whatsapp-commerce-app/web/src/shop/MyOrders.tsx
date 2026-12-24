import { useQueries, useQuery } from '@tanstack/react-query';
import { ChevronRight, Package } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { ApiError, get, post } from '../lib/api';
import { dateOf, money, plural } from '../lib/format';
import { Button, Empty, Field, Input, Pending, ask } from '../ui/kit';
import { useOwnOrders, usePass, useShop, type ShopOrder, type ShopOrderPage } from './data';
import { Photo, useTitle } from './parts';
import { VerifyPhone } from './VerifyPhone';

const WORDS = { new: 'Waiting for payment', confirmed: 'Confirmed', packed: 'Packed', shipped: 'On its way', delivered: 'Delivered', cancelled: 'Cancelled' };
const tokenOf = (order: ShopOrder) => order.pageUrl.split('/').at(-1)!;

/** Orders placed from this browser are always listed. Orders placed elsewhere need a code sent to the shopper's number. */
export function MyOrders() {
  const { canFindOrders } = useShop();
  const { tokens, forget } = useOwnOrders();
  const [pass, setPass] = usePass();
  const [phone, setPhone] = useState('');
  const [verifying, setVerifying] = useState(false);
  useTitle('My orders');

  const own = useQueries({ queries: tokens.map((token) => ({ queryKey: ['order', token], queryFn: () => get<ShopOrderPage>(`/shop/orders/${encodeURIComponent(token)}`), staleTime: 30_000 })) });
  const found = useQuery({
    queryKey: ['my-orders', pass],
    queryFn: () =>
      post<{ phone: string; orders: ShopOrder[] }>('/shop/my-orders', { pass }).catch((error) => {
        // The proof lasts 30 days, and one from a practising shop opens nothing later.
        if (error instanceof ApiError && error.code === 'verify_phone') setPass('');
        throw error;
      }),
    enabled: Boolean(pass) && canFindOrders,
  });
  // An order that was deleted at the shop is simply left out.
  const waiting = [...own, found].filter((query) => query.isLoading || (query.error && !(query.error instanceof ApiError && [401, 404].includes(query.error.status))));
  const all = new Map([...own.map((query) => query.data), ...(found.data?.orders ?? [])].filter((order) => order !== undefined).map((order) => [tokenOf(order), order as ShopOrder]));
  const orders = [...all].sort(([, a], [, b]) => b.createdAt - a.createdAt);
  const leave = async () => {
    if (!(await ask({ title: 'Forget these orders here?', text: 'The orders stay as they are. This browser just stops listing them. Good on a shared computer.', action: 'Forget them' }))) return;
    forget();
    setPass('');
  };
  return (
    <div className="in narrow">
      <h1 className="page-title">My orders</h1>
      {found.data && <p className="muted">With the orders of {found.data.phone}</p>}
      {waiting.length > 0 && !orders.length ? <Pending of={waiting} /> : orders.length ? (
        <ul className="own-orders">
          {orders.map(([token, order]) => (
            <li key={token}>
              <Link href={`/order/${token}`}>
                <span className="line-photo"><Photo id={order.items[0]?.image ?? null} name={order.items[0]?.name} /></span>
                <span><strong>Order {order.label}</strong><small>{dateOf(order.createdAt)}, {plural(order.items.reduce((sum, item) => sum + item.quantity, 0), 'item')}, {money(order.total, order.currency)}</small></span>
                <b className={`state ${order.status}`}>{WORDS[order.status]}</b>
                <ChevronRight aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : <Empty icon={Package} title="No orders here yet" action={<Link className="btn primary" href="/">See what we sell</Link>}>Orders you place in this browser are listed here.</Empty>}
      {canFindOrders && !found.data && (
        <form className="find-orders" onSubmit={(event) => { event.preventDefault(); if (phone.trim()) setVerifying(true); }}>
          <h2>Ordered on another device?</h2>
          <p>Enter your WhatsApp number. We send you a code and show your orders.</p>
          <div><Field label="WhatsApp number"><Input type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} /></Field><Button type="submit">Send code</Button></div>
        </form>
      )}
      {orders.length > 0 && <p><button type="button" className="text-button" onClick={leave}>Forget these orders in this browser</button></p>}
      {verifying && <VerifyPhone phone={phone} onClose={() => setVerifying(false)} onDone={() => setVerifying(false)} />}
    </div>
  );
}
