import type { ReactNode } from 'react';
import { plural } from '../lib/format';
import { useShop } from './data';
import { useTitle } from './parts';

const Page = ({ title, children }: { title: string; children: ReactNode }) => {
  useTitle(title);
  return <article className="in narrow info"><h1>{title}</h1>{children}</article>;
};

export function ReturnsPage() {
  const { returns } = useShop();
  return <Page title="Returns"><p className="lines-text">{returns || 'Please ask us about returns.'}</p></Page>;
}

/** Says what this app really does with a shopper's details. Change it together with the app. */
export function PrivacyPage() {
  const { name, legalName, email, phone, address, grievanceOfficer, payments, recordsCalls, usesAi } = useShop();
  const online = payments.filter((p) => p.id === 'razorpay' || p.id === 'stripe').map((p) => (p.id === 'stripe' ? 'Stripe' : 'Razorpay'));
  return (
    <Page title="Privacy">
      <p>This page says what {legalName || name} does with your details when you shop here or write to us on WhatsApp.</p>
      <h2>What we keep</h2>
      <ul>
        <li>Your name, WhatsApp number and delivery address.</li>
        <li>What you ordered, how you chose to pay and whether it was paid.</li>
        <li>The messages you and we send each other on WhatsApp, with photos and files.</li>
        <li>When we called each other and for how long.{recordsCalls && ` Some calls are recorded. We tell you when this happens, and delete the recording after ${plural(recordsCalls.days, 'day')}.`}</li>
      </ul>
      <h2>What we use it for</h2>
      <p>To deliver your order, tell you how it is going, answer your questions, and keep the records that shops must keep by law.</p>
      <p>We only send offers if you agreed to them. To end them, answer STOP to any message.</p>
      <h2>Who else sees it</h2>
      <ul>
        <li>WhatsApp, which belongs to Meta, carries our messages and calls.</li>
        <li>The company that brings your order gets your name, address and number.</li>
        {online.length > 0 && <li>{online.join(' or ')} takes the payment. We never see your card number or your bank login.</li>}
        {usesAi && <li>An AI helps us answer: Claude, by the company Anthropic. It reads our chat with you, your first name and your recent orders. Anthropic does not train its AI with this.</li>}
      </ul>
      <p>We do not sell your details to anyone.</p>
      <h2>In your browser</h2>
      <p>This website remembers your cart, and the orders you placed here, in your own browser. It has no advertising and no tracking cookies.</p>
      <h2>Your choices</h2>
      <p>You can ask us what we keep about you, and to correct or delete it. We may have to keep records of past orders for as long as the law says.</p>
      <h2>Contact</h2>
      <address>
        <b>{legalName || name}</b>
        {address && <span className="lines-text">{address}</span>}
        {email && <a href={`mailto:${email}`}>{email}</a>}
        {phone && <span>{phone}</span>}
        {grievanceOfficer && <span>Grievance officer: {grievanceOfficer}</span>}
      </address>
    </Page>
  );
}
