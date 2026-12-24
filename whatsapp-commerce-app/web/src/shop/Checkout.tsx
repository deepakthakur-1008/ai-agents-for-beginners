import { useQueryClient } from '@tanstack/react-query';
import { ShoppingCart } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ApiError, newKey, post } from '../lib/api';
import { money } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import { Button, CheckBox, Empty, Field, Input, Pending, TextArea, useAction } from '../ui/kit';
import { saveCart, useOwnOrders, usePass, useQuote, useShop } from './data';
import { CartLines, CouponBox, Notes, Sums, useTitle } from './parts';
import { VerifyPhone } from './VerifyPhone';

/** What people call these two parts of an address. Null where addresses do not have it. */
const ADDRESS_WORDS: Record<string, [region: string | null, postal: string | null]> = {
  IN: ['State', 'PIN code'], US: ['State', 'ZIP code'], CA: ['Province', 'Postal code'], AU: ['State', 'Postcode'], GB: [null, 'Postcode'], IE: ['County', 'Eircode'], NZ: [null, 'Postcode'], BR: ['State', 'CEP'], MX: ['State', 'Postal code'],
  AE: ['Emirate', null], QA: [null, null], HK: ['District', null], UG: ['District', null], GH: ['Region', null], SG: [null, 'Postal code'],
};
const PAYS_ONLINE = ['razorpay', 'stripe'];

// Kept while the page is open, so going back to the cart does not empty the form.
let draft = { name: '', phone: '', line: '', city: '', region: '', postal: '', note: '', marketing: false };
type Form = typeof draft;

export function Checkout() {
  const shop = useShop();
  const [, go] = useLocation();
  const client = useQueryClient();
  const { quote, query, notes, waiting, cart } = useQuote();
  const { add: remember } = useOwnOrders();
  const [pass] = usePass();
  const [form, setForm] = useState(draft);
  const [method, setMethod] = useState(shop.payments[0]?.id ?? '');
  const [wrong, setWrong] = useState<Partial<Record<keyof Form, string>>>({});
  const [verifying, setVerifying] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const [region, postal] = ADDRESS_WORDS[shop.country] ?? ['State or region', 'Postal code'];
  const country = new Intl.DisplayNames('en', { type: 'region' }).of(shop.country);
  useTitle('Checkout');

  const change = (values: Partial<Form>) => {
    draft = { ...draft, ...values };
    setForm(draft);
    setWrong((now) => Object.fromEntries(Object.entries(now).filter(([key]) => !(key in values))));
  };
  const text = (key: Exclude<keyof Form, 'marketing'>) => ({
    value: form[key],
    onChange: (event: { target: { value: string } }) => change({ [key]: event.target.value }),
    'aria-invalid': wrong[key] ? true : undefined,
  });
  const hint = (key: keyof Form, usual?: string) => (wrong[key] ? <span className="problem">{wrong[key]}</span> : usual);

  // Someone who agrees to messages and then leaves can be reminded of their cart.
  const settled = useDebounced(form.marketing && form.phone.replace(/\D/g, '').length > 7 ? `${form.phone}|${form.name}` : '', 1500);
  useEffect(() => {
    if (settled && cart.count) saveCart(cart, { name: form.name, phone: form.phone, marketing: true }).catch(() => {});
  }, [settled]);

  const order = async (proof: string) => {
    const { name, phone, line, city, region: state, postal: code, note, marketing } = form;
    const attempt = cart.attempt ?? newKey();
    cart.update({ attempt });
    const { token, again } = await post<{ token: string; again?: boolean }>('/shop/orders', {
      attempt, name, phone, marketing, note, items: cart.items, coupon: quote?.coupon?.code, total: quote?.total, address: { line, city, region: state, postal: code }, paymentMethod: method, cartCode: cart.code || undefined, pass: proof || undefined,
    });
    remember(token);
    draft = { ...draft, note: '' };
    if (PAYS_ONLINE.includes(method) && !again) location.href = `/pay/${token}`;
    else go(`/order/${token}`, { replace: true, state: { placed: true, again } });
    cart.clear();
    void client.invalidateQueries({ queryKey: ['products'] });
  };
  const [place, placing] = useAction(async (proof: string) => {
    const missing: typeof wrong = {};
    if (!form.name.trim()) missing.name = 'Who should we send it to?';
    if (form.phone.replace(/\D/g, '').length < 7) missing.phone = 'We need your number to reach you about the delivery.';
    if (form.line.trim().length < 5) missing.line = 'Where should we send it?';
    if (!form.city.trim()) missing.city = 'Which town or city?';
    setWrong(missing);
    const [first] = Object.keys(missing);
    if (first) return box.current!.querySelector<HTMLElement>(`[name=${first}]`)?.focus();
    try {
      await order(proof);
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === 'verify_phone') return setVerifying(true);
      if (problem instanceof ApiError && problem.code === 'cart_changed') await query.refetch();
      throw problem;
    }
  });

  if (!cart.count && !placing) return <div className="in"><Notes list={notes} /><Empty page icon={ShoppingCart} title="Your cart is empty" action={<Link className="btn primary" href="/">See what we sell</Link>} /></div>;
  if (!quote) return <div className="in"><Pending of={query} /></div>;
  return (
    <div className="in">
      <h1 className="page-title">Checkout</h1>
      <div className="two">
        <form id="checkout" ref={box} className="checkout" noValidate onSubmit={(event) => { event.preventDefault(); void place(pass); }}>
          <Notes list={notes} />
          <section className="form">
            <h2>You</h2>
            <Field label="Name" hint={hint('name')}><Input name="name" autoComplete="name" maxLength={80} {...text('name')} /></Field>
            <Field label="WhatsApp number" hint={hint('phone', `For news about your order. If it is not from ${country}, start with + and the country code.`)}><Input name="phone" type="tel" autoComplete="tel" maxLength={24} {...text('phone')} /></Field>
            <CheckBox checked={form.marketing} onChange={(marketing) => change({ marketing })}>Send me offers and reminders on WhatsApp too. I can stop them at any time.</CheckBox>
          </section>
          <section className="form">
            <h2>Delivery</h2>
            <Field label="Address" hint={hint('line')}><TextArea name="line" rows={2} autoComplete="street-address" max={300} {...text('line')} /></Field>
            <div className="row">
              <Field label="Town or city" hint={hint('city')}><Input name="city" autoComplete="address-level2" maxLength={80} {...text('city')} /></Field>
              {region && <Field label={region}><Input name="region" autoComplete="address-level1" maxLength={80} {...text('region')} /></Field>}
              {postal && <Field label={postal}><Input name="postal" autoComplete="postal-code" inputMode={shop.country === 'IN' || shop.country === 'US' ? 'numeric' : undefined} maxLength={20} {...text('postal')} /></Field>}
            </div>
            <Field label="Anything we should know?" optional><TextArea name="note" max={500} placeholder="Leave it with the neighbour" {...text('note')} /></Field>
          </section>
          <section className="form">
            <h2>Payment</h2>
            {shop.payments.length ? (
              <div className="methods" role="radiogroup" aria-label="Payment">
                {shop.payments.map((m) => (
                  <label key={m.id}><input type="radio" name="method" checked={method === m.id} onChange={() => setMethod(m.id)} /><span><b>{m.label}</b><small>{m.hint}</small></span></label>
                ))}
              </div>
            ) : <p className="problem">This shop cannot take payments right now. Please contact us.</p>}
          </section>
        </form>
        <aside className="bill">
          <h2>Your order</h2>
          <CartLines quote={quote} small />
          <Link href="/cart" className="quiet-link">Change the cart</Link>
          <CouponBox quote={quote} />
          <Sums of={quote} coupon={quote.coupon?.code} />
          <Button kind="primary" type="submit" form="checkout" className="big" busy={placing} disabled={!method || shop.paused || waiting}>
            {PAYS_ONLINE.includes(method) ? `Go to payment, ${money(quote.total, quote.currency)}` : `Place order, ${money(quote.total, quote.currency)}`}
          </Button>
          <p className="hint">We use your details for this order only. <Link href="/privacy">Privacy</Link></p>
        </aside>
      </div>
      {verifying && <VerifyPhone phone={form.phone} onClose={() => setVerifying(false)} onDone={(proof) => (setVerifying(false), void place(proof))} />}
    </div>
  );
}
