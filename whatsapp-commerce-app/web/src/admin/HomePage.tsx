import {
  Banknote, ChevronRight, CircleCheck, Coffee, Hand, MessageCircle, Package, PackageCheck, PackageX, PhoneMissed, Smartphone, Sparkles, Store, TriangleAlert, X, type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { remove } from '../lib/api';
import { count, firstName, listTime, money, plural } from '../lib/format';
import { useStored } from '../lib/hooks';
import { Button, IconButton, Pending, cx, toastError } from '../ui/kit';
import { openPhone } from './App';
import { useHome, useMe, type Home } from './data';
import { OpenShop, ReopenButton } from './OpenShop';
import './home.css';

export function HomePage() {
  const { user, connected, practising } = useMe();
  const home = useHome();
  const { data } = home;
  const [opening, setOpening] = useState(false);
  if (!data) return <Pending of={home} />;
  const hour = new Date().getHours();
  return (
    <div className="page">
      <div className="page-in home">
        <header className="page-head">
          <div>
            <h1>Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, {firstName(user.name)}</h1>
            <p>{new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(Date.now())}</p>
          </div>
        </header>
        <Banner onOpen={() => setOpening(true)} />
        {data.alerts.length > 0 && (
          <ul className="alerts">
            {data.alerts.map((alert) => (
              <li key={alert.id} className={alert.level}>
                <TriangleAlert aria-hidden />
                <span>{alert.text} <small>{listTime(alert.at)}</small></span>
                <IconButton label="Dismiss" icon={X} onClick={() => remove(`/alerts/${alert.id}`).catch(toastError)} />
              </li>
            ))}
          </ul>
        )}
        <div className="home-columns">
          <div>
            <NeedsYou home={data} />
            <Checklist home={data} onOpen={() => setOpening(true)} />
          </div>
          <div>
            <Today home={data} />
            {connected || practising ? <Usage home={data} /> : <NotConnected />}
          </div>
        </div>
      </div>
      {opening && <OpenShop onClose={() => setOpening(false)} />}
    </div>
  );
}

/** Says what state the shop is in, whenever that is anything but open for business. */
function Banner({ onOpen }: { onOpen: () => void }) {
  const { practising, paused, connected, owner } = useMe();
  const [later, setLater] = useStored('connect-later', false);
  const show = (Icon: LucideIcon, title: string, text: ReactNode, buttons: ReactNode) => (
    <section className="banner">
      <Icon aria-hidden />
      <div><h2>{title}</h2><p>{text}</p></div>
      <div className="buttons">{buttons}</div>
    </section>
  );
  if (practising) {
    return show(
      Smartphone, 'You are practising',
      <>Order from <a href="/shop" target="_blank" rel="noopener">your shop</a> or write to it from the practice phone, as a customer would. Nothing reaches real people, and nobody pays real money.</>,
      <><Button kind="accent" onClick={openPhone}>Open the practice phone</Button>{owner && <Button onClick={onOpen}>Open my shop</Button>}</>,
    );
  }
  if (paused) return show(Coffee, 'Your shop is taking a break', 'Customers can look at your products, but not order.', owner && <ReopenButton kind="accent" />);
  if (connected || later || !owner) return null;
  return show(
    Store, 'Your shop is open',
    'Orders from your website arrive here. WhatsApp is not connected yet, and that is fine. Do it whenever you are ready.',
    <><Link className="btn accent" href="/settings/whatsapp">Connect WhatsApp</Link><Button onClick={() => setLater(true)}>Not now</Button></>,
  );
}

function NeedsYou({ home }: { home: Home }) {
  const rows: { icon: LucideIcon; text: string; to: string; strong?: boolean }[] = [];
  if (home.waiting) rows.push({ icon: Hand, text: `${plural(home.waiting, 'customer is', 'customers are')} waiting for a person`, to: '/chats?show=waiting', strong: true });
  if (home.missedCalls) rows.push({ icon: PhoneMissed, text: `${plural(home.missedCalls, 'customer')} called and got no answer`, to: '/calls?show=missed', strong: true });
  if (home.unread) rows.push({ icon: MessageCircle, text: `${plural(home.unread, 'chat')} to read`, to: '/chats?show=unread' });
  if (home.toPack) rows.push({ icon: Package, text: `${plural(home.toPack, 'order')} to pack`, to: '/orders?show=confirmed' });
  if (home.toShip) rows.push({ icon: PackageCheck, text: `${plural(home.toShip, 'order')} to send`, to: '/orders?show=packed' });
  if (home.unpaid) rows.push({ icon: Banknote, text: `${plural(home.unpaid, 'order is', 'orders are')} waiting for payment`, to: '/orders?show=new' });
  for (const product of home.lowStock.slice(0, 4)) {
    rows.push({ icon: PackageX, text: product.stock ? `Only ${product.stock} left: ${product.name}` : `Sold out: ${product.name}`, to: `/products/${product.id}` });
  }
  return (
    <section className="panel">
      <div className="panel-head"><h2>What needs you</h2></div>
      {rows.length ? (
        <ul className="needs">
          {rows.map(({ icon: Icon, text, to, strong }) => <li key={to}><Link href={to} className={cx(strong && 'strong')}><Icon aria-hidden /><span>{text}</span><ChevronRight aria-hidden /></Link></li>)}
        </ul>
      ) : <p className="all-done"><CircleCheck aria-hidden /> Nothing is waiting. Well done.</p>}
    </section>
  );
}

function Today({ home }: { home: Home }) {
  const { today, yesterday, currency } = home;
  return (
    <section className="panel today">
      <div className="panel-head"><h2>Sales today</h2><Link href="/reports">See reports</Link></div>
      <div className="panel-body">
        <p className="figure">{money(today.revenue, currency)}</p>
        <p>{plural(today.orders, 'order')}</p>
        <p className="muted">Yesterday: {money(yesterday.revenue, currency)} from {plural(yesterday.orders, 'order')}</p>
      </div>
    </section>
  );
}

/** Replies are free up to a number each month, so show how much of that is gone. */
function Usage({ home }: { home: Home }) {
  const { used, free } = home.replies;
  const { connected } = useMe();
  const part = Math.min(1, used / free);
  const { total, currency } = home.cost;
  return (
    <section className="panel">
      <div className="panel-head"><h2>WhatsApp this month</h2></div>
      <div className="panel-body usage">
        <p><b>{count(used)}</b> of {count(free)} free replies used</p>
        <div className={cx('meter', part > 0.9 && 'high')} role="meter" aria-label="Free replies used" aria-valuemin={0} aria-valuemax={free} aria-valuenow={Math.min(used, free)}><i style={{ width: `${part * 100}%` }} /></div>
        {used > free && <p className="hint">You are past the free amount. Meta now charges for each reply, except in the 72 hours after someone comes from an ad.</p>}
        <p className="muted">
          {!connected ? 'Practice messages cost nothing. This is what they would count as.'
            : total === null ? <>Add your prices under <Link href="/settings/costs">Settings</Link> to see what messages cost.</>
            : `Messages have cost about ${new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(total)} so far.`}
        </p>
      </div>
    </section>
  );
}

function NotConnected() {
  const { owner } = useMe();
  return (
    <section className="panel">
      <div className="panel-head"><h2>WhatsApp</h2>{owner && <Link href="/settings/whatsapp">Connect</Link>}</div>
      <div className="panel-body"><p>Not connected yet. Open an order to send its update from your own WhatsApp. The message is already written.</p></div>
    </section>
  );
}

const STEPS: Record<Home['checklist'][number]['id'], { title: string; text: string; action: string; to?: string }> = {
  try: { title: 'Send yourself a message', text: 'Write to your shop from the practice phone and buy something.', action: 'Open phone' },
  product: { title: 'Add your first product', text: 'A photo, a name and a price are enough.', action: 'Add product', to: '/products/new' },
  store: { title: 'Tell customers about your shop', text: 'Your address, returns and a few words about you appear on your website.', action: 'Fill in', to: '/settings/shop' },
  payments: { title: 'Choose how customers pay', text: 'Cash on delivery, UPI, or online with Razorpay or Stripe.', action: 'Choose', to: '/settings/payments' },
  open: { title: 'Open your shop', text: 'Real customers can then order on your website.', action: 'Open' },
  phone: { title: 'Switch on notifications', text: 'Your phone or computer tells you when someone writes, orders or calls, even while the app is closed.', action: 'Set up', to: '/settings/notifications' },
  live: { title: 'Connect WhatsApp, if and when you like', text: 'Your shop works without it. The app takes you through it step by step.', action: 'Connect', to: '/settings/whatsapp' },
};

function Checklist({ home, onOpen }: { home: Home; onOpen: () => void }) {
  const { owner } = useMe();
  const steps = home.checklist.filter((step) => owner || ['try', 'product', 'phone'].includes(step.id));
  // These can wait, so the list does not stay around for them alone.
  const needed = steps.filter((step) => !['phone', 'live'].includes(step.id));
  const done = needed.filter((step) => step.done).length;
  if (done === needed.length) return null;
  return (
    <section className="panel">
      <div className="panel-head"><h2><Sparkles aria-hidden /> Get your shop ready</h2><span className="muted">{done} of {needed.length} done</span></div>
      <ol className="checklist">
        {steps.map(({ id, done: finished }) => {
          const { title, text, action, to } = STEPS[id];
          return (
            <li key={id} className={cx(finished && 'done')}>
              <span className="tick" aria-hidden>{finished && <CircleCheck />}</span>
              <span><b>{title}</b>{finished ? <span className="sr">Done</span> : <small>{text}</small>}</span>
              {!finished && (to ? <Link className="btn small" href={to}>{action}</Link> : <Button small onClick={id === 'open' ? onOpen : openPhone}>{action}</Button>)}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
