import { useQuery } from '@tanstack/react-query';
import { Check, Store } from 'lucide-react';
import { useState } from 'react';
import { get, patch } from '../../lib/api';
import { priceText, readPrice, textOn } from '../../lib/format';
import type { Settings } from '../../lib/types';
import { Button, CheckBox, Dialog, Field, Input, Select, Switch, TextArea, useAction } from '../../ui/kit';
import { useMe, useSettings } from '../data';
import { OpenShop, PauseButton, ReopenButton } from '../OpenShop';
import { Panel, SettingsForm, useSection } from './section';

const COLORS = ['#b3122e', '#c2410c', '#8a6100', '#0b6b4f', '#0f6a8b', '#2d4fc4', '#6b3fa0', '#9d2463', '#33383d'];

function ShopStatus() {
  const { practising, paused } = useMe();
  const [opening, setOpening] = useState(false);
  const [title, text] = practising
    ? ['You are practising', 'Every order is pretend: nobody pays real money, and no real stock is used up. Open your shop when you are ready for real customers. WhatsApp is not needed for that.']
    : paused ? ['Your shop is taking a break', 'Customers can look at your products, but not order.']
    : ['Your shop is open', 'Customers can order on your website.'];
  return (
    <Panel title={title} text={text}>
      <div className="buttons">{practising ? <Button kind="primary" icon={Store} onClick={() => setOpening(true)}>Open my shop</Button> : paused ? <ReopenButton /> : <PauseButton />}</div>
      {opening && <OpenShop onClose={() => setOpening(false)} />}
    </Panel>
  );
}

export function ShopSettings() {
  const { connected, practising } = useMe();
  const form = useSection('store');
  const { value: store, change } = form;
  const [moving, setMoving] = useState(false);
  const set = (key: 'name' | 'tagline' | 'about' | 'phone' | 'email' | 'address' | 'legalName' | 'grievanceOfficer' | 'returns') => ({
    value: store[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change({ [key]: event.target.value }),
  });
  const { currency } = store;
  return (
    <>
    <ShopStatus />
    <SettingsForm form={form}>
      <Panel title="About your shop">
        <Field label="Shop name"><Input {...set('name')} maxLength={60} required /></Field>
        <Field label="One line about it" optional hint="Shown at the top of your website."><Input {...set('tagline')} maxLength={100} placeholder="Handmade things for warm homes" /></Field>
        <Field label="More about it" optional><TextArea {...set('about')} rows={2} max={1000} placeholder="Who you are, where things come from, what makes them special" /></Field>
        <div className="field">
          <span className="label">Colour</span>
          <div className="swatches">
            {COLORS.map((color) => (
              <button key={color} type="button" style={{ background: color }} aria-label={`Colour ${color}`} aria-pressed={store.color === color} onClick={() => change({ color })}>{store.color === color && <Check aria-hidden />}</button>
            ))}
            <label className="own-color" style={COLORS.includes(store.color) ? undefined : { background: store.color, color: textOn(store.color) }}>
              <input type="color" value={store.color} onChange={(event) => change({ color: event.target.value })} /><span>Your own</span>
            </label>
          </div>
          <p className="hint">Used on your website and the chat button. A dark colour is easiest to read.</p>
        </div>
      </Panel>
      <Panel title="Contact" text="Shown at the bottom of your website, so customers know who they buy from.">
        <div className="row">
          <Field label="Phone" hint="The chat buttons in your shop open WhatsApp with this number."><Input {...set('phone')} type="tel" /></Field>
          <Field label="Email"><Input {...set('email')} type="email" /></Field>
        </div>
        <Field label="Address"><TextArea {...set('address')} rows={2} max={1000} /></Field>
        <Field label="Legal business name" optional hint="If it differs from your shop name."><Input {...set('legalName')} maxLength={160} /></Field>
        {(store.country === 'IN' || store.grievanceOfficer) && (
          <Field label="Grievance officer" hint="Name and contact of the person who handles complaints. India’s online shopping rules ask every shop to show this."><Input {...set('grievanceOfficer')} maxLength={160} /></Field>
        )}
      </Panel>
      <Panel title="Delivery and tax">
        <div className="row">
          <Price label={`Delivery fee (${currency})`} currency={currency} value={store.shippingFee} onChange={(amount) => change({ shippingFee: amount ?? 0 })} />
          <Price label={`Free delivery from (${currency})`} optional currency={currency} value={store.freeShippingOver} onChange={(freeShippingOver) => change({ freeShippingOver })} />
        </div>
        <Field label="Tax added at checkout (%)" hint="Leave it at 0 if your prices already include tax."><Input type="number" min={0} max={60} step="any" value={store.taxPercent} onChange={(event) => change({ taxPercent: Number(event.target.value) })} /></Field>
      </Panel>
      <Panel title="Returns and checkout">
        <Field label="Returns" hint="Customers see this before they buy."><TextArea {...set('returns')} rows={2} max={1000} placeholder="You can return any item within 7 days. Write to us on WhatsApp and we arrange it." /></Field>
        <Switch label="Check the customer’s WhatsApp number" hint={`They get a code before they can order. Stops wrong numbers and pranks. ${connected || practising ? 'WhatsApp charges for each code.' : 'This starts once WhatsApp is connected, because the code is sent there.'}`} checked={store.verifyPhone} onChange={(verifyPhone) => change({ verifyPhone })} />
      </Panel>
      <Panel title="Country and currency" action={<Button small onClick={() => setMoving(true)}>Change</Button>}>
        <p>{new Intl.DisplayNames('en', { type: 'region' }).of(store.country)}, {new Intl.DisplayNames('en', { type: 'currency' }).of(currency)}, {store.timezone.replaceAll('_', ' ')} time</p>
      </Panel>
      {moving && <Region store={store} onClose={() => setMoving(false)} />}
    </SettingsForm>
    </>
  );
}

/** A price box that keeps what is being typed, such as "12.", until it makes sense as a number. */
function Price({ label, currency, value, onChange, optional }: { label: string; currency: string; value: number | null; onChange: (amount: number | null) => void; optional?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Field label={label} optional={optional}>
      <Input inputMode="decimal" value={text ?? priceText(value, currency)} onChange={(event) => (setText(event.target.value), onChange(readPrice(event.target.value, currency)))} onBlur={() => setText(null)} />
    </Field>
  );
}

function Region({ store, onClose }: { store: Settings['store']; onClose: () => void }) {
  const { refetch } = useSettings();
  const { data: countries = [] } = useQuery({ queryKey: ['countries'], queryFn: () => get<{ code: string; name: string; currency: string; timezone: string }[]>('/countries'), staleTime: Infinity });
  const [form, setForm] = useState({ country: store.country, currency: store.currency, timezone: store.timezone });
  const currencies = [...new Set([form.currency, ...countries.map((c) => c.currency)])].sort();
  const zones = [...new Set([form.timezone, ...Intl.supportedValuesOf('timeZone')])].sort();
  const names = new Intl.DisplayNames('en', { type: 'currency' });
  const move = (code: string) => {
    const { currency = form.currency, timezone = form.timezone } = countries.find((c) => c.code === code) ?? {};
    setForm({ country: code, currency, timezone });
  };
  const [save, busy] = useAction(async () => {
    await patch('/settings/store', form);
    await refetch();
    onClose();
  }, 'Saved');
  return (
    <Dialog title="Country and currency" onClose={onClose} onSubmit={save} footer={<Button kind="primary" type="submit" busy={busy}>Save</Button>}>
      <div className="form">
        <Field label="Country">
          <Select value={form.country} onChange={(event) => move(event.target.value)}>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Currency"><Select value={form.currency} onChange={(event) => setForm({ ...form, currency: event.target.value })}>{currencies.map((c) => <option key={c} value={c}>{names.of(c)} ({c})</option>)}</Select></Field>
        <Field label="Time zone"><Select value={form.timezone} onChange={(event) => setForm({ ...form, timezone: event.target.value })}>{zones.map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}</Select></Field>
        {form.currency !== store.currency && <p className="warning">Prices keep their numbers: 500 {store.currency} becomes 500 {form.currency}. Check your prices after saving.</p>}
      </div>
    </Dialog>
  );
}

// ---- Opening hours

const DAYS: [string, string][] = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];

export function HourSettings() {
  const form = useSection('hours');
  const { value: hours, change } = form;
  const setDay = (day: string, value: { open: string; close: string } | null) => change({ days: { ...hours.days, [day]: value } });
  return (
    <SettingsForm form={form}>
      <Panel title="When you answer">
        <Switch label="We have opening hours" hint="Outside them, customers who write get your closed message with the time you open next." checked={hours.enabled} onChange={(enabled) => change({ enabled })} />
        {hours.enabled && (
          <ul className="days">
            {DAYS.map(([id, name]) => {
              const day = hours.days[id];
              return (
                <li key={id}>
                  <CheckBox checked={Boolean(day)} onChange={(open) => setDay(id, open ? { open: '09:00', close: '18:00' } : null)}>{name}</CheckBox>
                  {day ? (
                    <span>
                      <Input type="time" required aria-label={`${name}, opens`} value={day.open} onChange={(event) => setDay(id, { ...day, open: event.target.value })} /> to <Input type="time" required aria-label={`${name}, closes`} value={day.close} onChange={(event) => setDay(id, { ...day, close: event.target.value })} />
                    </span>
                  ) : <span className="muted">Closed</span>}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </SettingsForm>
  );
}

// ---- What messages cost

const KINDS = [
  { id: 'marketing', label: 'Offers and news', hint: 'Every broadcast and cart reminder that uses an offer template.' },
  { id: 'utility', label: 'Order updates', hint: 'Free when the customer wrote in the last 24 hours.' },
  { id: 'authentication', label: 'Login codes', hint: 'Codes that check a phone number.' },
  { id: 'service', label: 'Replies', hint: 'The first 1,000 each month are free.' },
  { id: 'calls', label: 'Calls you make, per minute', hint: 'Calls that customers make to you are free. Yours are charged in steps of 6 seconds.' },
] as const;

export function CostSettings() {
  const form = useSection('costs');
  const { value: costs, change } = form;
  return (
    <SettingsForm form={form}>
      <Panel
        title="Price for each message and call"
        text={<>Meta charges by the customer’s country and changes prices now and then. The app uses these numbers for its estimates only. <a href="https://business.whatsapp.com/products/platform-pricing" target="_blank" rel="noopener noreferrer">See Meta’s price list</a></>}
      >
        <Field label="Currency of your Meta bill"><Input value={costs.currency} maxLength={3} placeholder="USD" onChange={(event) => change({ currency: event.target.value.toUpperCase() })} /></Field>
        {KINDS.map((kind) => (
          <Field key={kind.id} label={kind.label} hint={kind.hint}>
            <Input type="number" min={0} step="any" value={costs[kind.id] ?? ''} placeholder="No price set" onChange={(event) => change({ [kind.id]: event.target.value === '' ? null : Number(event.target.value) })} />
          </Field>
        ))}
      </Panel>
    </SettingsForm>
  );
}
