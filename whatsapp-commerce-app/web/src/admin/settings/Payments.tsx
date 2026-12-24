import { Copy, ExternalLink, TriangleAlert } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { Button, Field, Input, Switch, copy } from '../../ui/kit';
import { useMe, useSettings } from '../data';
import { Panel, SettingsForm, useSection } from './section';

/** Keys are never sent back to the browser. An empty box keeps the one that is saved. */
export function SecretInput({ value, onChange, ...rest }: { value: boolean | string; onChange: (value: string | true) => void; id?: string; 'aria-describedby'?: string }) {
  const saved = useRef(value === true);
  if (value === true) saved.current = true;
  return <Input {...rest} type="password" autoComplete="new-password" value={typeof value === 'string' ? value : ''} placeholder={value === true ? 'Saved. Paste a new one to change it.' : ''} onChange={(event) => onChange(event.target.value || (saved.current ? true : ''))} />;
}

export function CopyLine({ label, text, hint }: { label: string; text: string; hint?: ReactNode }) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <div className="copy-line"><code>{text}</code><Button small icon={Copy} onClick={() => copy(text)}>Copy</Button></div>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="out" href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalLink aria-hidden /></a>;

const TestKeys = () => <p className="warning"><TriangleAlert aria-hidden /> These are test keys. They only take pretend money, so real customers do not see this choice until you paste your live keys.</p>;

export function PaymentSettings() {
  const { practising, currency } = useMe();
  const { data } = useSettings();
  const form = useSection('payments');
  const { value: pay, change } = form;
  const hook = (name: string) => `${data!.publicUrl}/webhooks/${name}`;
  const rupees = currency === 'INR';
  return (
    <SettingsForm form={form}>
      {practising && <p className="strip info rounded"><span>While you practise, orders can be marked as paid with a “Practice payment”. No real money is taken, whatever you switch on here.</span></p>}
      <Panel title="Cash on delivery">
        <Switch label="Customers pay when they get the parcel" hint="Orders are confirmed at once." checked={pay.cod} onChange={(cod) => change({ cod })} />
      </Panel>
      {(rupees || pay.upi.enabled) && (
        <Panel title="UPI">
          <Switch label="Customers scan a QR code or tap to pay with any UPI app" hint="No fees and no sign-up. You check that the money arrived, then mark the order as paid." checked={pay.upi.enabled} onChange={(enabled) => change({ upi: { ...pay.upi, enabled } })} />
          {pay.upi.enabled && (
            <div className="row">
              <Field label="Your UPI ID"><Input value={pay.upi.vpa} placeholder="shop@okbank" onChange={(event) => change({ upi: { ...pay.upi, vpa: event.target.value.trim() } })} /></Field>
              <Field label="Name on the account"><Input value={pay.upi.name} onChange={(event) => change({ upi: { ...pay.upi, name: event.target.value } })} /></Field>
            </div>
          )}
        </Panel>
      )}
      {(rupees || pay.razorpay.enabled) && (
        <Panel title="Razorpay">
          <Switch label="Cards, UPI, wallets and net banking" hint="For businesses in India. Orders are marked as paid by themselves." checked={pay.razorpay.enabled} onChange={(enabled) => change({ razorpay: { ...pay.razorpay, enabled } })} />
          {pay.razorpay.enabled && (
            <>
              {data!.testKeys.includes('razorpay') && <TestKeys />}
              <p className="hint">Make a key under <Out href="https://dashboard.razorpay.com/app/website-app-settings/api-keys">Account and settings, API keys</Out></p>
              <div className="row">
                <Field label="Key ID"><Input value={pay.razorpay.keyId} placeholder="rzp_live_" onChange={(event) => change({ razorpay: { ...pay.razorpay, keyId: event.target.value.trim() } })} /></Field>
                <Field label="Key secret"><SecretInput value={pay.razorpay.keySecret} onChange={(keySecret) => change({ razorpay: { ...pay.razorpay, keySecret } })} /></Field>
              </div>
              <CopyLine label="Webhook address" text={hook('razorpay')} hint={<>Add this under <Out href="https://dashboard.razorpay.com/app/website-app-settings/webhooks">Account and settings, Webhooks</Out>, tick <b>payment_link.paid</b>, and make up a secret. Without it, orders still get paid but are not marked as paid until the customer returns to the shop.</>} />
              <Field label="Webhook secret" hint="The one you made up in Razorpay."><SecretInput value={pay.razorpay.webhookSecret} onChange={(webhookSecret) => change({ razorpay: { ...pay.razorpay, webhookSecret } })} /></Field>
            </>
          )}
        </Panel>
      )}
      <Panel title="Stripe">
        <Switch label="Cards, Apple Pay, Google Pay and more" hint="Works in most countries. Orders are marked as paid by themselves." checked={pay.stripe.enabled} onChange={(enabled) => change({ stripe: { ...pay.stripe, enabled } })} />
        {pay.stripe.enabled && (
          <>
            {data!.testKeys.includes('stripe') && <TestKeys />}
            <Field label="Secret key" hint={<>From <Out href="https://dashboard.stripe.com/apikeys">Developers, API keys</Out>. It starts with sk_live_ (or sk_test_ for trying it out).</>}><SecretInput value={pay.stripe.secretKey} onChange={(secretKey) => change({ stripe: { ...pay.stripe, secretKey } })} /></Field>
            <CopyLine label="Webhook address" text={hook('stripe')} hint={<>Add this under <Out href="https://dashboard.stripe.com/webhooks">Developers, Webhooks</Out> with the events <b>checkout.session.completed</b> and <b>checkout.session.async_payment_succeeded</b>.</>} />
            <Field label="Signing secret" hint="Stripe shows it after you add the webhook. It starts with whsec_."><SecretInput value={pay.stripe.webhookSecret} onChange={(webhookSecret) => change({ stripe: { ...pay.stripe, webhookSecret } })} /></Field>
          </>
        )}
      </Panel>
    </SettingsForm>
  );
}
