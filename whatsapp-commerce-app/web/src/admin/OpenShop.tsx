import { Coffee, Package, Store } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { post } from '../lib/api';
import { plural } from '../lib/format';
import type { ShopStatus } from '../lib/types';
import { Button, CheckBox, Dialog, Empty, Pending, ask, toast, useAction } from '../ui/kit';
import { useMe, useProducts, useSettings } from './data';

export const setShopStatus = (status: ShopStatus, more = {}) => post('/shop/status', { status, ...more });

/** Lets real customers in. It says what changes first, and what is still missing. */
export function OpenShop({ onClose }: { onClose: () => void }) {
  const { connected } = useMe();
  const all = useProducts();
  const { data: products } = all;
  const { data: settings } = useSettings();
  const [clear, setClear] = useState(true);
  const [open, busy] = useAction(async () => {
    await setShopStatus('open', { clear });
    toast('Your shop is open');
    onClose();
  });
  if (!products || !settings) return <Dialog title="Open your shop" onClose={onClose}><Pending of={all} /></Dialog>;
  const { cod, upi, razorpay, stripe } = settings.payments;
  const own = products.filter((p) => !p.practice && p.active).length;
  const canPay = cod || upi.enabled || [razorpay.enabled && 'razorpay', stripe.enabled && 'stripe'].some((id) => id && !settings.testKeys.includes(id));
  if (!own) {
    return (
      <Dialog title="First add a product of your own" onClose={onClose}>
        <Empty icon={Package} title="Your shop only has sample products" action={<Link className="btn primary" href="/products/new" onClick={onClose}>Add a product</Link>}>
          They are there to practise with, so real customers do not see them. You can also open a sample product and turn it into yours.
        </Empty>
      </Dialog>
    );
  }
  if (!canPay) {
    return (
      <Dialog title="First choose how customers pay" onClose={onClose}>
        <Empty icon={Store} title="There is no real way to pay yet" action={<Link className="btn primary" href="/settings/payments" onClick={onClose}>Choose payments</Link>}>
          Switch on cash on delivery, or paste the live keys of your payment company. Test keys only take pretend money.
        </Empty>
      </Dialog>
    );
  }
  const address = `${settings.publicUrl.replace(/^https?:\/\//, '')}/shop`;
  return (
    <Dialog title="Open your shop" onClose={onClose} onSubmit={open} footer={<><Button onClick={onClose}>Not yet</Button><Button kind="primary" type="submit" icon={Store} busy={busy}>Open my shop</Button></>}>
      <div className="form">
        <p>From now on orders are real. Customers can buy your {plural(own, 'product')} at <b className="address">{address}</b>.</p>
        {!settings.publicUrl.startsWith('https://') && <p className="warning">This app still runs on your own computer, so only you can open that address. The file GO-LIVE.md, in the docs folder, shows how to put it online.</p>}
        {settings.sampleTexts && <p>The made-up text about your shop comes off your website. <Link href="/settings/shop" onClick={onClose}>Write your own</Link> whenever you like.</p>}
        {!connected && <p>WhatsApp can wait. New orders show up here, and the app writes each update for you to send from your own WhatsApp.</p>}
        <CheckBox checked={clear} onChange={setClear}>
          Delete the practice data
          <br /><span className="muted">Sample products, practice customers, and their chats and orders. What you added yourself stays.</span>
        </CheckBox>
      </div>
    </Dialog>
  );
}

/** Closes the shop for a while without taking it off the internet. */
export function PauseButton() {
  const [pause, busy] = useAction(() => setShopStatus('paused'), 'Your shop is taking a break');
  const start = async () => {
    if (await ask({ title: 'Take a break?', text: 'Customers still see your products, with a note that you are away. They cannot order until you open again.', action: 'Take a break' })) await pause();
  };
  return <Button icon={Coffee} busy={busy} onClick={start}>Take a break</Button>;
}

export function ReopenButton({ kind = 'primary' }: { kind?: 'primary' | 'accent' }) {
  const [open, busy] = useAction(() => setShopStatus('open'), 'Your shop is open again');
  return <Button kind={kind} icon={Store} busy={busy} onClick={open}>Open again</Button>;
}
