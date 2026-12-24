import { Banknote, MessageCircle, Minus, Plus, Truck } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { mediaUrl } from '../lib/api';
import { money } from '../lib/format';
import type { Quote } from '../lib/types';
import { Button, Field, Input, cx, toast } from '../ui/kit';
import { useCart, useShop, type Item, type ShopProduct } from './data';

/** A product without a photo gets its first letter instead. */
export const Photo = ({ id, name = '', alt = '', first }: { id: string | null; name?: string; alt?: string; first?: boolean }) =>
  id ? <img src={mediaUrl(id)} alt={alt} loading={first ? 'eager' : 'lazy'} fetchPriority={first ? 'high' : undefined} /> : <span className="no-photo" aria-hidden><b>{[...name][0]}</b></span>;

export function Price({ price, compareAt }: Pick<ShopProduct, 'price' | 'compareAt'>) {
  const { currency } = useShop();
  return (
    <span className="price">
      <b>{money(price, currency)}</b>
      {compareAt && <s><span className="sr">Before: </span>{money(compareAt, currency)}</s>}
    </span>
  );
}

export function ProductCard({ product, first }: { product: ShopProduct; first?: boolean }) {
  const { add } = useCart();
  const { paused } = useShop();
  const { id, slug, name, image, price, compareAt, soldOut, left, options } = product;
  return (
    <li className={cx('card', soldOut && 'sold-out')}>
      <Link href={`/p/${slug}`}>
        <span className="card-photo">
          <Photo id={image} name={name} first={first} />
          {soldOut ? <i className="flag">Sold out</i> : compareAt ? <i className="flag sale">Sale</i> : null}
        </span>
        <strong>{name}</strong>
        <Price price={price} compareAt={compareAt} />
        {left && <small>Only {left} left</small>}
      </Link>
      {!soldOut && !options && !paused && (
        <button type="button" className="quick-add" aria-label={`Add ${name} to the cart`} title="Add to cart" onClick={() => (add({ productId: id, option: null, quantity: 1 }), toast(`${name} is in your cart`))}>
          <Plus aria-hidden />
        </button>
      )}
    </li>
  );
}

export function Stepper({ quantity, max = 99, onChange, label, removable }: { quantity: number; max?: number; onChange: (quantity: number) => void; label: string; removable?: boolean }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={removable && quantity === 1 ? 'Remove' : 'One less'} disabled={!removable && quantity <= 1} onClick={() => onChange(quantity - 1)}><Minus aria-hidden /></button>
      <output aria-live="polite">{quantity}</output>
      <button type="button" aria-label="One more" disabled={quantity >= max} onClick={() => onChange(quantity + 1)}><Plus aria-hidden /></button>
    </span>
  );
}

const byItem = (a: Item, b: Item) => a.productId === b.productId && a.option === b.option;

/** The things in the cart, with their photos and prices. */
export function CartLines({ quote, small }: { quote: Quote; small?: boolean }) {
  const { items, change } = useCart();
  return (
    <ul className={cx('lines', small && 'small')}>
      {items.map((item) => {
        const line = quote.lines.find((other) => byItem(other, item));
        if (!line) return null;
        return (
          <li key={`${item.productId} ${item.option}`}>
            <Link href={`/p/${line.slug}`} className="line-photo" tabIndex={-1} aria-hidden><Photo id={line.image} name={line.name} /></Link>
            <span className="line-text">
              <Link href={`/p/${line.slug}`}><strong>{line.name}</strong></Link>
              {line.option && <small>{line.option}</small>}
              {small ? <small>{item.quantity} × {money(line.price, quote.currency)}</small> : (
                <span className="line-tools">
                  <Stepper quantity={item.quantity} removable label={`How many of ${line.name}`} onChange={(quantity) => change(item, quantity)} />
                  <button type="button" className="text-button" onClick={() => change(item, 0)}>Remove</button>
                </span>
              )}
            </span>
            <b>{money(line.price * item.quantity, quote.currency)}</b>
          </li>
        );
      })}
    </ul>
  );
}

/** Subtotal, discount, delivery and total, for a cart or an order. */
export function Sums({ of: { subtotal, discount, shipping, tax, total, currency }, coupon }: { of: Pick<Quote, 'subtotal' | 'discount' | 'shipping' | 'tax' | 'total' | 'currency'>; coupon?: ReactNode }) {
  const row = (label: ReactNode, value: string, className?: string) => <div className={className}><dt>{label}</dt><dd>{value}</dd></div>;
  return (
    <dl className="sums">
      {row('Subtotal', money(subtotal, currency))}
      {discount > 0 && row(<>Discount{coupon && <> {coupon}</>}</>, `−${money(discount, currency)}`)}
      {row('Delivery', shipping ? money(shipping, currency) : 'Free')}
      {tax > 0 && row('Tax', money(tax, currency))}
      {row('Total', money(total, currency), 'total')}
    </dl>
  );
}

export function CouponBox({ quote }: { quote: Quote }) {
  const { coupon, update } = useCart();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  if (quote.coupon) {
    return <p className="coupon-on"><span><b>{quote.coupon.code}</b> {quote.coupon.label}</span><button type="button" className="text-button" onClick={() => update({ coupon: '' })}>Remove</button></p>;
  }
  if (!open && !coupon) return <button type="button" className="text-button" onClick={() => setOpen(true)}>I have a discount code</button>;
  return (
    <form className="coupon" onSubmit={(event) => { event.preventDefault(); update({ coupon: text.trim().toUpperCase() }); }}>
      <Field label="Discount code" hint={quote.couponProblem && <span className="problem">{coupon}: {quote.couponProblem}</span>}>
        <Input value={text} onChange={(event) => setText(event.target.value)} maxLength={20} autoCapitalize="characters" spellCheck={false} />
      </Field>
      <Button type="submit" disabled={!text.trim()}>Use</Button>
    </form>
  );
}

const isTouch = () => matchMedia('(pointer: coarse)').matches;

/** On a phone this switches to WhatsApp. On a computer the shop stays open next to it. */
export function openChat(link: string) {
  if (isTouch() || !window.open(link)) location.href = link;
}

/** What "Call us" should do on this device. WhatsApp's own call links only work on phones and tablets. */
export function useCallLink() {
  const { call, practice } = useShop();
  return call.whatsapp && (practice || isTouch()) ? { href: call.whatsapp, hint: call.closedUntil ? `Open again at ${call.closedUntil}` : 'Free, on WhatsApp' } : call.phone ? { href: call.phone, hint: call.closedUntil ? `Open again at ${call.closedUntil}` : '' } : null;
}

/** How this shop delivers and takes payment, in a few words. */
export function Perks() {
  const { freeShippingOver, shippingFee, currency, payments, chat } = useShop();
  const delivery = !shippingFee ? 'Free delivery' : freeShippingOver ? `Free delivery from ${money(freeShippingOver, currency)}` : `Delivery for ${money(shippingFee, currency)}`;
  return (
    <ul className="perks">
      <li><Truck aria-hidden />{delivery}</li>
      {payments.some((p) => p.id === 'cod') && <li><Banknote aria-hidden />Pay when it arrives</li>}
      {chat && <li><MessageCircle aria-hidden />Order or ask on WhatsApp</li>}
    </ul>
  );
}

export function useTitle(title?: string) {
  const { name } = useShop();
  useEffect(() => {
    if (title) document.title = `${title} | ${name}`;
  }, [title, name]);
}

export const Notes = ({ list }: { list: string[] }) => (list.length ? <div className="notes" role="alert">{list.map((note) => <p key={note}>{note}</p>)}<p>We changed your cart to match.</p></div> : null);
