import { useQuery } from '@tanstack/react-query';
import { ArrowUp, Check, Minus, Plus, ShoppingBag } from 'lucide-react';
import { useState } from 'react';
import { get, mediaUrl, post, sendOnce } from '../../lib/api';
import { firstName, money, plural } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import type { Order, Product, Quote } from '../../lib/types';
import { Button, CheckBox, Dialog, Empty, Field, IconButton, Input, Pending, Select, TextArea, cx, toast, useAction } from '../../ui/kit';
import { useMe, useProducts, useSettings } from '../data';
import type { PanelProps } from './attach';

const priceLine = (p: Product, currency: string) => `${money(p.price, currency)}${p.stock === 0 ? ', sold out' : p.stock !== null && p.stock <= 5 ? `, ${p.stock} left` : ''}`;

export function Thumb({ id, size = 44 }: { id: string | null; size?: number }) {
  return id ? <img className="thumb" src={mediaUrl(id)} alt="" width={size} height={size} loading="lazy" /> : <span className="thumb none" style={{ width: size, height: size }}><ShoppingBag aria-hidden /></span>;
}

/** What can be offered to this customer. The sample products are only there to practise with. */
function useOffered({ contact }: PanelProps['chat'], q: string) {
  const { practising } = useMe();
  const query = useProducts(useDebounced(q.trim()));
  return { query, list: query.data?.filter((p) => p.active && (!p.practice || practising || contact.practice)) };
}

// ---- Product cards

export function SendProducts({ chat, onClose }: PanelProps) {
  const { currency } = useMe();
  const { data: settings } = useSettings();
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [native, setNative] = useState(false);
  const { query, list } = useOffered(chat, q);
  const toggle = (id: string) => setChosen(chosen.includes(id) ? chosen.filter((c) => c !== id) : chosen.length < 10 ? [...chosen, id] : (toast('Send up to 10 products at a time.', 'bad'), chosen));
  const [send, busy] = useAction(async () => {
    await sendOnce(`/conversations/${chat.id}/products`, { ids: chosen, native });
    onClose();
  });
  return (
    <Dialog
      title="Send products"
      onClose={onClose}
      footer={<Button kind="primary" icon={ArrowUp} busy={busy} disabled={!chosen.length} onClick={send}>{chosen.length ? `Send ${plural(chosen.length, 'product')}` : 'Choose a product'}</Button>}
    >
      <p className="hint">{firstName(chat.contact.name)} gets a card with a photo, the price and a “Buy now” button. The order is taken in the chat.</p>
      <Input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search products" aria-label="Search products" autoFocus />
      <div className="picker">
        {!list ? <Pending of={query} /> : list.map((p) => (
          <button key={p.id} type="button" className={cx('pick-row', chosen.includes(p.id) && 'on')} aria-pressed={chosen.includes(p.id)} onClick={() => toggle(p.id)}>
            <Thumb id={p.image} /><span><strong>{p.name}</strong><small>{priceLine(p, currency)}</small></span><i aria-hidden><Check /></i>
          </button>
        ))}
        {list?.length === 0 && <Empty icon={ShoppingBag} title="No products found" />}
      </div>
      {settings?.whatsapp.catalogId && <CheckBox checked={native} onChange={setNative}>Send from your Meta catalog, so they can use the cart inside WhatsApp</CheckBox>}
    </Dialog>
  );
}

// ---- An order you write for the customer

interface Wanted { productId: string; option: string | null; quantity: number }

export function CreateOrder({ chat, onClose, onDone }: PanelProps & { onDone?: (order: Order) => void }) {
  const { currency, connected } = useMe();
  const { contact } = chat;
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Wanted[]>([]);
  const [form, setForm] = useState({ address: contact.address, note: '', coupon: '', paymentMethod: '' });
  const { query, list } = useOffered(chat, q);
  const { data: shop } = useQuery({ queryKey: ['shop-info'], queryFn: () => get<{ payments: { id: string; label: string; hint: string }[] }>('/shop') });
  const coupon = useDebounced(form.coupon.trim(), 400);
  const { data: quote, error: problem } = useQuery({
    queryKey: ['quote', items, coupon],
    queryFn: () => post<Quote>('/orders/quote', { items, coupon, contactId: contact.id }),
    enabled: items.length > 0,
    placeholderData: (before) => before,
  });
  const method = form.paymentMethod || shop?.payments[0]?.id || '';
  const add = (product: Product, option: string | null) => {
    const at = items.findIndex((i) => i.productId === product.id && i.option === option);
    setItems(at >= 0 ? items.with(at, { ...items[at]!, quantity: items[at]!.quantity + 1 }) : [...items, { productId: product.id, option, quantity: 1 }]);
  };
  const change = (productId: string, option: string | null, by: number) =>
    setItems(items.map((i) => (i.productId === productId && i.option === option ? { ...i, quantity: i.quantity + by } : i)).filter((i) => i.quantity > 0));
  const [create, busy] = useAction(async () => {
    if (!items.length) throw new Error('Add a product first.');
    if (form.address.trim().length < 8) throw new Error('Add the delivery address.');
    const order = await sendOnce<Order>(`/conversations/${chat.id}/orders`, { items, coupon, total: quote?.total, note: form.note, paymentMethod: method, address: { text: form.address, name: contact.name } });
    toast(`Order ${order.label} created`);
    onDone?.(order);
    onClose();
  });
  const inStock = list?.filter((p) => p.stock !== 0) ?? [];
  return (
    <Dialog
      title={`New order for ${contact.name}`}
      size="wide"
      onClose={onClose}
      onSubmit={create}
      footer={<Button kind="primary" type="submit" icon={ArrowUp} busy={busy} disabled={!quote || !items.length || quote.problems.length > 0}>{quote && items.length ? `Create order, ${money(quote.total, currency)}` : 'Create order'}</Button>}
    >
      <div className="order-form">
        <div>
          <Input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search products" aria-label="Search products" autoFocus />
          {!list ? <Pending of={query} /> : !inStock.length && <Empty icon={ShoppingBag} title="No products found" />}
          <ul className="picker">
            {inStock.map((p) => (
              <li key={p.id} className="pick-row">
                <Thumb id={p.image} />
                <span><strong>{p.name}</strong><small>{priceLine(p, currency)}</small></span>
                {p.options ? (
                  <Select aria-label={`Add ${p.name}, choose ${p.options.name}`} value="" onChange={(event) => add(p, event.target.value)} className="add-option">
                    <option value="" disabled>Add</option>
                    {p.options.values.map((v) => <option key={v}>{v}</option>)}
                  </Select>
                ) : <Button small icon={Plus} onClick={() => add(p, null)}>Add</Button>}
              </li>
            ))}
          </ul>
        </div>
        <div className="form">
          {quote && items.length > 0 ? (
            <div className="totals">
              {quote.lines.map((line) => (
                <div key={`${line.productId}${line.option}`}>
                  <span>{line.name}{line.option && <small> {line.option}</small>}</span>
                  <span className="stepper">
                    <IconButton label={`One less ${line.name}`} icon={Minus} onClick={() => change(line.productId, line.option, -1)} />
                    <b>{line.quantity}</b>
                    <IconButton label={`One more ${line.name}`} icon={Plus} onClick={() => change(line.productId, line.option, 1)} />
                  </span>
                  <b>{money(line.total, currency)}</b>
                </div>
              ))}
              {quote.discount > 0 && <div><span>Discount {quote.coupon?.code}</span><b>−{money(quote.discount, currency)}</b></div>}
              {quote.tax > 0 && <div><span>Tax</span><b>{money(quote.tax, currency)}</b></div>}
              <div><span>Delivery</span><b>{quote.shipping ? money(quote.shipping, currency) : 'Free'}</b></div>
              <div className="sum"><span>Total</span><b>{money(quote.total, currency)}</b></div>
              {[...quote.problems, quote.couponProblem].filter(Boolean).map((problem) => <p key={problem} className="hint over">{problem}</p>)}
            </div>
          ) : problem && items.length > 0 ? <p className="hint over">{problem.message}</p> : <p className="hint">Add products to see the total.</p>}
          <Field label="Deliver to"><TextArea rows={3} value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} placeholder="Name, street, city, postcode" /></Field>
          <div className="row">
            <Field label="Payment" hint={shop?.payments.find((p) => p.id === method)?.hint}>
              <Select value={method} onChange={(event) => setForm({ ...form, paymentMethod: event.target.value })}>{shop?.payments.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select>
            </Field>
            <Field label="Offer code" optional><Input value={form.coupon} onChange={(event) => setForm({ ...form, coupon: event.target.value.toUpperCase() })} /></Field>
          </div>
          <Field label="Note" optional><Input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></Field>
          <p className="hint">
            {connected || contact.practice ? <>{firstName(contact.name)} gets the order in the chat{method !== 'cod' && ', with a button to pay'}.</> : 'After creating it you can send it from your own WhatsApp.'}
          </p>
        </div>
      </div>
    </Dialog>
  );
}
