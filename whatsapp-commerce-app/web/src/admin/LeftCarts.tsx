import { BellRing, ShoppingCart } from 'lucide-react';
import { Link } from 'wouter';
import { post } from '../lib/api';
import { listTime, money } from '../lib/format';
import type { LeftCart } from '../lib/types';
import { Button, Empty, Loading, Problem, toast, useAction } from '../ui/kit';
import { useLeftCarts } from './data';

/** People who filled a cart and left, so the owner can ask whether they still want it. */
export function LeftCarts() {
  const { data, error, refetch } = useLeftCarts();
  if (error && !data) return <Problem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  if (!data.length) {
    return <Empty icon={ShoppingCart} title="No carts left behind">When someone who agreed to hear from you fills a cart and leaves, you can remind them here.</Empty>;
  }
  return <ul className="list">{data.map((cart) => <Row key={cart.id} cart={cart} onDone={() => void refetch()} />)}</ul>;
}

function Row({ cart, onDone }: { cart: LeftCart; onDone: () => void }) {
  const { contact, items, total, currency, updatedAt, remindedAt, ownWhatsApp } = cart;
  const [remind, busy] = useAction(async (byHand: boolean) => {
    await post(`/carts/${cart.id}/remind`, { byHand });
    if (!byHand) toast('Reminder sent');
    onDone();
  });
  return (
    <li className="list-row cart-row">
      <span><Link href={`/customers/${contact.id}`}><strong>{contact.name}</strong></Link><small>{contact.phone}</small></span>
      <span className="what"><strong>{items}</strong><small>Left {listTime(updatedAt)}{remindedAt ? `, reminded ${listTime(remindedAt)}` : ''}</small></span>
      <strong className="num">{money(total, currency)}</strong>
      {ownWhatsApp ? (
        <a className="btn small" href={ownWhatsApp} target="_blank" rel="noopener noreferrer" onClick={() => void remind(true)}><BellRing aria-hidden /><span>Remind on your WhatsApp</span></a>
      ) : <Button small icon={BellRing} busy={busy} onClick={() => remind(false)}>{remindedAt ? 'Remind again' : 'Remind'}</Button>}
    </li>
  );
}
