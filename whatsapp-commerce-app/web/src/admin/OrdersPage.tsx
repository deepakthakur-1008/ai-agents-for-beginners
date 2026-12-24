import { useQuery } from '@tanstack/react-query';
import {
  Banknote, BellRing, Check, Copy, ExternalLink, MapPin, MessageCircle, PackageCheck, Plus, Printer, Search, Send, ShoppingBag, Star, Truck, Undo2, X, type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { get, patch, post } from '../lib/api';
import { count, dateTime, fullDate, listTime, money } from '../lib/format';
import { useDebounced, useMedia } from '../lib/hooks';
import type { ConversationDetails, Order, OrderStatus } from '../lib/types';
import { Button, CheckBox, Dialog, Empty, Field, IconButton, Input, Loading, Pill, Problem, Segmented, TextArea, ask, copy, toast, toastError, useAction } from '../ui/kit';
import { CreateOrder, Thumb } from './chats/selling';
import { useLeftCarts, useMe, useOrder, useOrders } from './data';
import { LeftCarts } from './LeftCarts';
import { ORDER_STATUS, PaymentPill, StatusPill } from './orders';
import { PickCustomer } from './PickCustomer';
import './orders.css';

const PAGE = 50;
const itemsText = (order: Order) => order.items.map((i) => `${i.quantity} × ${i.name}${i.option ? ` (${i.option})` : ''}`).join(', ');

export default function OrdersPage({ id }: { id: string | null }) {
  const [, go] = useLocation();
  const wanted = new URLSearchParams(useSearch()).get('show');
  const [status, setStatus] = useState(wanted ?? 'todo');
  useEffect(() => {
    if (wanted) setStatus(wanted);
  }, [wanted]);
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [adding, setAdding] = useState(false);
  const [chatId, setChatId] = useState('');
  const search = useDebounced(q.trim());
  // A search looks through every order, whatever is chosen above.
  const { data, error, refetch, isPending } = useOrders({ status: search || ['all', 'carts'].includes(status) ? '' : status, q: search, limit });
  const { data: carts } = useLeftCarts();
  const { data: chat } = useQuery({ queryKey: ['conversation', chatId], queryFn: () => get<ConversationDetails>(`/conversations/${chatId}`), enabled: Boolean(chatId) });
  const counts = data?.counts ?? {};
  const small = useMedia('(max-width: 760px)');

  return (
    <div className="page">
      <div className="page-in">
        <header className="page-head">
          <div><h1>Orders</h1><p>From your website, your chats and the orders you add yourself.</p></div>
          <Button kind="primary" icon={Plus} onClick={() => setAdding(true)}>New order</Button>
        </header>
        <div className="tools">
          <div className="search">
            <Search aria-hidden />
            <input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Order number, name or phone" aria-label="Search orders" />
            {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search"><X aria-hidden /></button>}
          </div>
          {!search && (
            <Segmented
              label="Show"
              wrap={!small}
              value={status}
              onChange={(next) => (setStatus(next), setLimit(PAGE))}
              options={[
                { value: 'todo', label: 'To do', count: (counts.confirmed ?? 0) + (counts.packed ?? 0) },
                { value: 'all', label: 'All' },
                ...(Object.keys(ORDER_STATUS) as OrderStatus[]).map((s) => ({ value: s, label: ORDER_STATUS[s].label, count: ['new', 'confirmed', 'packed'].includes(s) ? counts[s] : undefined })),
                { value: 'carts', label: 'Left in the cart', count: carts?.filter((c) => !c.remindedAt).length },
                ...(counts.practice || status === 'practice' ? [{ value: 'practice', label: 'Practice' }] : []),
              ]}
            />
          )}
        </div>
        {status === 'carts' && !search ? <LeftCarts /> : isPending ? <Loading /> : error && !data ? <Problem error={error} retry={() => void refetch()} /> : data!.orders.length ? (
          <>
            <ul className="list">
              {data!.orders.map((order) => (
                <li key={order.id}>
                  <Link href={`/orders/${order.id}`} className="list-row order-row">
                    <span><strong>{order.label}</strong><small>{listTime(order.createdAt)}</small></span>
                    <span className="what"><strong>{order.contact.name}</strong><small>{itemsText(order)}</small></span>
                    <span className="end"><strong className="num">{money(order.total, order.currency)}</strong><PaymentPill order={order} /></span>
                    <StatusPill order={order} />
                  </Link>
                </li>
              ))}
            </ul>
            {data!.total > data!.orders.length && <div className="more-row"><Button onClick={() => setLimit(limit + PAGE)}>Show more ({count(data!.total - data!.orders.length)} left)</Button></div>}
          </>
        ) : (
          <Empty icon={ShoppingBag} title={search ? 'No orders found' : status === 'todo' ? 'Nothing to pack or send' : 'No orders here yet'}>
            {search ? 'Try the order number, or part of the name.' : status === 'todo' ? 'New orders appear here the moment they come in.' : 'Share your shop link or a product in a chat to get started.'}
          </Empty>
        )}
      </div>
      {id && <OrderDetails id={id} onClose={() => go('/orders')} />}
      {adding && <PickCustomer title="Who is the order for?" action="New order for" onClose={() => setAdding(false)} onPick={(chat) => (setAdding(false), setChatId(chat.id))} />}
      {chat && chatId && <CreateOrder chat={chat} onClose={() => setChatId('')} onDone={(order) => go(`/orders/${order.id}`)} />}
    </div>
  );
}

const HISTORY: Record<string, string> = { new: 'Order placed', confirmed: 'Ready to pack', packed: 'Packed', shipped: 'Sent', delivered: 'Delivered', cancelled: 'Cancelled', paid: 'Paid', refunded: 'Refunded', rated: 'Customer rating' };
const NEXT: Partial<Record<OrderStatus, { to: OrderStatus; label: string; icon: LucideIcon }>> = {
  confirmed: { to: 'packed', label: 'Mark as packed', icon: PackageCheck },
  packed: { to: 'shipped', label: 'Mark as sent', icon: Truck },
  shipped: { to: 'delivered', label: 'Mark as delivered', icon: Check },
};
const DONE: Partial<Record<OrderStatus, string>> = { packed: 'Marked as packed', shipped: 'Marked as sent', delivered: 'Marked as delivered', cancelled: 'Order cancelled' };

function OrderDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: order, error } = useOrder(id);
  const { owner, connected, store } = useMe();
  const [wantsTelling, setTell] = useState(true);
  const [sending, setSending] = useState(false);
  // Real customers can only be told by the app once WhatsApp is connected.
  const canTell = connected || Boolean(order?.practice);
  const tells = (step: string) => Boolean(order?.tells?.includes(step));
  const [change, busy] = useAction(async (path: string, step: string, done: string, more: Record<string, unknown> = {}) => {
    const { sent } = await post<{ sent: { status: string } | null }>(`/orders/${id}/${path}`, { tell: wantsTelling && tells(step), ...more });
    const failed = sent?.status === 'failed';
    toast(failed ? 'Saved, but the message to the customer was not sent. Open the chat to see why.' : done, failed ? 'bad' : 'good');
    setSending(false);
  });
  const move = (status: OrderStatus, more?: Record<string, unknown>) => change('status', status, DONE[status]!, { status, ...more });
  const markPaid = () => change('paid', 'paid', 'Marked as paid');
  const run = (path: string, done: string) => post(`/orders/${id}/${path}`).then(() => toast(done), toastError);
  if (error && !order) return <Dialog title="Order" size="side" onClose={onClose}><Problem error={error} /></Dialog>;
  if (!order) return <Dialog title="Order" size="side" onClose={onClose}><Loading /></Dialog>;

  const next = NEXT[order.status];
  const open = !['delivered', 'cancelled'].includes(order.status);
  const step = next?.to ?? 'paid';
  const cancel = async () => {
    const yes = await ask({
      title: `Cancel order ${order.label}?`,
      text: `The products go back into stock${wantsTelling && tells('cancelled') ? ' and the customer gets a message' : ''}.${order.paymentStatus === 'paid' ? ' It has been paid, so remember to refund the customer.' : ''}`,
      action: 'Cancel order',
      keep: 'Keep it',
      danger: true,
    });
    if (yes) await move('cancelled');
  };
  const refund = async () => {
    if (await ask({ title: 'Mark as refunded?', text: 'This only notes the refund here. Send the money back in your payment account or bank app.', action: 'Mark as refunded' })) await run('refunded', 'Marked as refunded');
  };

  return (
    <Dialog
      title={`Order ${order.label}`}
      size="side"
      onClose={onClose}
      footer={open && (
        <>
          {!canTell ? <span /> : tells(step) ? <CheckBox checked={wantsTelling} onChange={setTell}>Tell the customer</CheckBox> : <small className="muted">No message for this step. {owner && <Link href="/automations">Change</Link>}</small>}
          <span className="buttons">
            {order.status === 'confirmed' && <Button icon={Truck} onClick={() => setSending(true)}>Mark as sent</Button>}
            {next
              ? <Button kind="primary" icon={next.icon} busy={busy} onClick={() => (next.to === 'shipped' ? setSending(true) : move(next.to))}>{next.label}</Button>
              : <Button kind="primary" icon={Banknote} busy={busy} onClick={markPaid}>Mark as paid</Button>}
          </span>
        </>
      )}
    >
      <div className="order">
        <p className="pills">{order.practice && <Pill>Practice</Pill>}<StatusPill order={order} /><PaymentPill order={order} />{order.rating && <span className="pill accent"><Star aria-hidden />{order.rating} of 5</span>}</p>
        <p className="muted no-print">{dateTime(order.createdAt)}, from {order.source === 'created by you' ? 'you' : `your ${order.source}`}</p>
        <p className="print-only">{store.name}, {fullDate(order.createdAt)}</p>
        <section className="order-who">
          <div><strong>{order.contact.name}</strong>{order.contact.phone && <small><a href={`tel:${order.contact.phone.replaceAll(' ', '')}`}>{order.contact.phone}</a></small>}</div>
          {canTell && <Link className="btn small no-print" href={`/chats/${order.conversationId}`}><MessageCircle aria-hidden /><span>Open chat</span></Link>}
        </section>
        {order.ownWhatsApp && (
          <div className="own-whatsapp no-print">
            <a className="btn" href={order.ownWhatsApp} target="_blank" rel="noopener noreferrer"><Send aria-hidden /><span>Send this update on your WhatsApp</span></a>
            <p className="hint">Opens your own WhatsApp with the message written, ready to send.</p>
          </div>
        )}
        <section>
          <ul className="order-items">
            {order.items.map((item) => (
              <li key={`${item.productId}${item.option}`}>
                <Thumb id={item.image} size={48} />
                <span><strong>{item.name}</strong><small>{[item.option, `${item.quantity} × ${money(item.price, order.currency)}`].filter(Boolean).join(', ')}</small></span>
                <b className="num">{money(item.total, order.currency)}</b>
              </li>
            ))}
          </ul>
          <dl className="facts order-sums">
            {order.discount > 0 && <div><dt>Discount{order.coupon && `, ${order.coupon}`}</dt><dd>−{money(order.discount, order.currency)}</dd></div>}
            {order.tax > 0 && <div><dt>Tax</dt><dd>{money(order.tax, order.currency)}</dd></div>}
            <div><dt>Delivery</dt><dd>{order.shipping ? money(order.shipping, order.currency) : 'Free'}</dd></div>
            <div className="sum"><dt>Total</dt><dd>{money(order.total, order.currency)}</dd></div>
            <div><dt>Payment</dt><dd>{order.methodLabel}{order.paymentRef && order.paymentStatus === 'paid' && <small> ({order.paymentRef})</small>}</dd></div>
          </dl>
        </section>
        <section>
          <h3>Deliver to <IconButton label="Copy address" icon={Copy} onClick={() => copy(order.address.text, 'Address copied')} /></h3>
          <p className="lines">{order.address.text}</p>
          {order.address.phone && order.address.phone !== order.contact.phone && <p className="muted">{order.address.phone}</p>}
          {order.address.location && <a href={`https://www.google.com/maps?q=${order.address.location.latitude},${order.address.location.longitude}`} target="_blank" rel="noopener noreferrer"><MapPin aria-hidden /> Open the map</a>}
          {(order.courier || order.trackingNumber) && (
            <p className="tracking"><Truck aria-hidden /> {[order.courier, order.trackingNumber].filter(Boolean).join(', ')} {order.trackingUrl && <a href={order.trackingUrl} target="_blank" rel="noopener noreferrer" className="no-print">Track it</a>}</p>
          )}
        </section>
        <Note key={order.id} order={order} />
        <section className="buttons no-print">
          {tells('placed') && order.paymentStatus === 'pending' && order.status !== 'cancelled' && <Button small icon={BellRing} onClick={() => run('remind', 'Payment reminder sent')}>Ask for payment again</Button>}
          {order.paymentStatus === 'pending' && order.status !== 'new' && order.status !== 'cancelled' && <Button small icon={Banknote} onClick={markPaid}>Mark as paid</Button>}
          {order.paymentStatus === 'paid' && <Button small icon={Undo2} onClick={refund}>Mark as refunded</Button>}
          <Button small icon={Printer} onClick={() => window.print()}>Print</Button>
          <a className="btn small" href={order.pageUrl} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden /><span>What the customer sees</span></a>
          {open && (owner || order.status === 'new' || order.status === 'confirmed') && <Button small kind="danger" icon={X} onClick={cancel}>Cancel order</Button>}
        </section>
        <section className="no-print">
          <h3>What happened</h3>
          <ol className="history">
            {order.history?.map((event, index) => (
              <li key={index}><span>{HISTORY[event.kind] ?? event.kind}{event.kind === 'rated' ? `: ${event.detail} of 5` : event.detail && <small> {event.detail}</small>}</span><small>{[dateTime(event.at), event.by].filter(Boolean).join(', ')}</small></li>
            ))}
          </ol>
        </section>
      </div>
      {sending && <SendOrder order={order} tell={wantsTelling && tells('shipped')} busy={busy} onClose={() => setSending(false)} onSend={(details) => move('shipped', details)} />}
    </Dialog>
  );
}

function SendOrder({ order, tell, busy, onClose, onSend }: { order: Order; tell: boolean; busy: boolean; onClose: () => void; onSend: (details: Record<string, string>) => void }) {
  const [values, setValues] = useState({ courier: '', trackingNumber: '', trackingUrl: '' });
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement>) => setValues({ ...values, [key]: event.target.value });
  const link = values.trackingUrl.trim();
  return (
    <Dialog
      title={`Send order ${order.label}`}
      size="small"
      onClose={onClose}
      onSubmit={() => onSend({ ...values, trackingUrl: link && !/^https?:\/\//.test(link) ? `https://${link}` : link })}
      footer={<Button kind="primary" type="submit" icon={Truck} busy={busy}>{tell ? 'Mark as sent and tell them' : 'Mark as sent'}</Button>}
    >
      <div className="form">
        <Field label="Who delivers it?" optional><Input value={values.courier} onChange={set('courier')} placeholder="Delhivery, India Post, our own driver" autoFocus /></Field>
        <Field label="Tracking number" optional><Input value={values.trackingNumber} onChange={set('trackingNumber')} /></Field>
        <Field label="Tracking link" optional hint="The customer gets a button that opens it."><Input type="url" value={values.trackingUrl} onChange={set('trackingUrl')} placeholder="https://" /></Field>
      </div>
    </Dialog>
  );
}

function Note({ order }: { order: Order }) {
  const [text, setText] = useState(order.note);
  const save = () => {
    if (text.trim() !== order.note) patch(`/orders/${order.id}`, { note: text }).then(() => toast('Note saved'), toastError);
  };
  return (
    <section className={text ? undefined : 'no-print'}>
      <Field label="Note" hint={order.note ? undefined : 'For you and your team. It is also printed.'}><TextArea value={text} onChange={(event) => setText(event.target.value)} onBlur={save} max={500} /></Field>
    </section>
  );
}
