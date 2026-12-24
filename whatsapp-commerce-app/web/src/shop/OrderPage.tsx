import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, ExternalLink, MessageCircle, PackageX, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { ApiError, get, post } from '../lib/api';
import { moment, money } from '../lib/format';
import { Button, Empty, Pending, copy, cx, useAction } from '../ui/kit';
import type { ShopOrder, ShopOrderPage } from './data';
import { Photo, Sums, useTitle } from './parts';

const STEPS = [['confirmed', 'Confirmed'], ['packed', 'Packed'], ['shipped', 'On its way'], ['delivered', 'Delivered']] as const;

function headline(order: ShopOrderPage, placed: boolean) {
  const total = money(order.total, order.currency);
  switch (order.status) {
    case 'new': return ['One more step', `Please pay ${total}, and we start packing.`];
    case 'packed': return ['Your order is packed', 'We hand it over for delivery soon.'];
    case 'shipped': return ['Your order is on its way', [order.courier, order.trackingNumber && `number ${order.trackingNumber}`].filter(Boolean).join(', ')];
    case 'delivered': return ['Your order has arrived', 'If anything is not right, tell us and we will help.'];
    case 'cancelled': return ['This order was cancelled', order.paymentStatus === 'paid' ? 'We will return your money.' : order.paymentStatus === 'refunded' ? 'Your money is on its way back to you.' : 'You do not have to pay anything.'];
    default: return [placed ? 'Thank you for your order' : 'Your order is confirmed', order.paymentStatus === 'cod' ? `Please pay ${total} when it arrives.` : 'We are getting it ready.'];
  }
}

export function OrderPage({ token }: { token: string }) {
  const [asked] = useState(() => new URLSearchParams(location.search));
  const [{ placed = false, again = false }] = useState(() => (history.state ?? {}) as { placed?: boolean; again?: boolean });
  const backFromPaying = asked.has('paid') || asked.get('razorpay_payment_link_status') === 'paid';
  const found = useQuery({
    queryKey: ['order', token],
    queryFn: () => get<ShopOrderPage>(`/shop/orders/${encodeURIComponent(token)}`),
    // The payment company or the shop may have news at any moment.
    refetchInterval: ({ state }) => (state.data?.status === 'new' ? (backFromPaying ? 4000 : 10_000) : 60_000),
    staleTime: 0,
  });
  const { data: order, error } = found;
  useTitle(order && `Order ${order.label}`);
  if (!order) {
    return (
      <div className="in">
        {error instanceof ApiError && error.status === 404
          ? <Empty page icon={PackageX} title="We cannot find that order" action={<Link className="btn" href="/orders">My orders</Link>}>Check that you copied the whole link.</Empty>
          : <Pending of={found} />}
      </div>
    );
  }
  const [title, text] = headline(order, placed);
  const checking = backFromPaying && order.status === 'new';
  return (
    <div className="in">
      <header className="order-head">
        <p className="muted">Order {order.label}, {moment(order.createdAt)}</p>
        <h1>{checking ? 'We are checking your payment' : title}</h1>
        <p>{checking ? `This takes a few seconds.${order.tellsPaid ? ' You can also close this page: we will tell you on WhatsApp when it is done.' : ''}` : text}</p>
        {again && <p className="tag-note">Your order had already reached us when you tried again, so it was placed only once. If you changed something in between, please tell us.</p>}
        {order.practice && <p className="tag-note">This is a practice order. Nothing will be sent or charged.</p>}
        {order.status === 'shipped' && order.trackingUrl && <a className="btn primary" href={order.trackingUrl} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden /><span>Follow the delivery</span></a>}
      </header>
      {order.status !== 'cancelled' && <Steps order={order} />}
      <div className="two">
        <div className="order-main">
          {order.status === 'new' && !checking && <Pay order={order} token={token} problem={asked.get('problem') === 'payment'} />}
          <section>
            <h2>What you ordered</h2>
            <ul className="lines small">
              {order.items.map((item) => (
                <li key={`${item.productId} ${item.option}`}>
                  <span className="line-photo"><Photo id={item.image} name={item.name} /></span>
                  <span className="line-text"><strong>{item.name}</strong>{item.option && <small>{item.option}</small>}<small>{item.quantity} × {money(item.price, order.currency)}</small></span>
                  <b>{money(item.total, order.currency)}</b>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <aside className="bill">
          <Sums of={order} coupon={order.coupon} />
          <dl className="order-facts">
            <div><dt>Payment</dt><dd>{order.methodLabel}{order.paymentStatus === 'paid' ? ', paid' : order.paymentStatus === 'refunded' ? ', refunded' : ''}</dd></div>
            <div><dt>Deliver to</dt><dd className="lines-text">{order.address.text}</dd></div>
          </dl>
          {order.chat && <a className="btn" href={order.chat} target="_blank" rel="noopener"><MessageCircle aria-hidden /><span>Ask about this order</span></a>}
          <Link href="/" className="quiet-link">Back to the shop</Link>
        </aside>
      </div>
    </div>
  );
}

function Steps({ order }: { order: ShopOrder }) {
  const reached = STEPS.findIndex(([status]) => status === order.status);
  return (
    <ol className="steps">
      {STEPS.map(([status, label], index) => {
        const at = order.history.findLast((event) => event.kind === status)?.at;
        return (
          <li key={status} className={cx(index <= reached && 'done', index === reached && 'now')} aria-current={index === reached ? 'step' : undefined}>
            <i>{index <= reached && <Check aria-hidden />}</i>
            <span><b>{label}</b>{at && index <= reached && <small>{moment(at)}</small>}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Pay({ order, token, problem }: { order: ShopOrderPage; token: string; problem: boolean }) {
  const client = useQueryClient();
  const [pretend, busy] = useAction(async () => client.setQueryData(['order', token], await post<ShopOrderPage>(`/shop/orders/${token}/practice-pay`)));
  const { upi, canPay, canPretend, chat } = order;
  return (
    <section className="pay">
      {problem && <p className="problem"><X aria-hidden /> The payment page could not be opened. Please try again{chat ? ', or send us a message' : ''}.</p>}
      {canPay && <><p>You pay on a secure page. We never see your card.</p><a className="btn primary big" href={`/pay/${token}`}>Pay {money(order.total, order.currency)}</a></>}
      {upi && (
        <>
          <h2>Pay with UPI</h2>
          <div className="upi">
            <img src={`/api/qr?text=${encodeURIComponent(upi.link)}`} alt="QR code to pay with any UPI app" width={176} height={176} />
            <div>
              <a className="btn primary" href={upi.link}>Open my UPI app</a>
              <p>On a computer, scan the code with Google Pay, PhonePe or any UPI app.</p>
              <p>Or pay <b>{upi.amount}</b> to <b>{upi.vpa}</b> <button type="button" className="text-button" onClick={() => void copy(upi.vpa, 'UPI ID copied')}><Copy aria-hidden />Copy</button></p>
              <p className="muted">We check payments by hand, so it can take a while until this page says “Confirmed”.</p>
            </div>
          </div>
        </>
      )}
      {canPretend && <><p>This shop is practising. Press the button to see what happens after someone pays. No money moves.</p><Button kind={upi ? 'plain' : 'primary'} busy={busy} onClick={pretend}>Pretend to pay {money(order.total, order.currency)}</Button></>}
    </section>
  );
}
