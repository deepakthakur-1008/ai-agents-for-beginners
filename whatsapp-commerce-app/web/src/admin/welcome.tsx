import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, MessageCircle, ShoppingBag, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { get, post } from '../lib/api';
import type { Session } from '../lib/types';
import { Button, CheckBox, Field, Input, Segmented, Select, toast, useAction } from '../ui/kit';

function Welcome({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <div className="welcome">
      <section className="welcome-side">
        <p className="welcome-brand"><img src="/icon.svg" alt="" width={36} height={36} /> ChatShop</p>
        <div>
          <h2>Chat, sell and send updates on WhatsApp, from one place.</h2>
          <ul>
            <li><MessageCircle aria-hidden /> Answer every customer in one inbox</li>
            <li><ShoppingBag aria-hidden /> Take orders from your website and in the chat</li>
            <li><Smartphone aria-hidden /> Try it all on a practice phone before you go live</li>
          </ul>
        </div>
        <small>Not affiliated with WhatsApp or Meta.</small>
      </section>
      <section className="welcome-form">
        <div>
          <h1>{title}</h1>
          <p className="muted">{text}</p>
          {children}
        </div>
      </section>
    </div>
  );
}

export function SignInPage({ session }: { session: Session }) {
  const client = useQueryClient();
  const isNew = !session.hasOwner;
  const [forgot, setForgot] = useState(false);
  const [values, setValues] = useState({ name: '', email: '', password: '', setupCode: '' });
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement>) => setValues({ ...values, [key]: event.target.value });
  const [submit, busy] = useAction(async () => {
    const next = await post<Session>(isNew ? '/owner' : forgot ? '/owner/password' : '/login', values);
    const wanted = new URLSearchParams(location.search).get('next');
    if (wanted?.startsWith('/') && !wanted.startsWith('//')) return location.assign(wanted);
    client.setQueryData(['session'], next);
  });
  const forget = (next: boolean) => {
    setForgot(next);
    setValues({ ...values, password: '' });
  };
  return (
    <Welcome
      title={isNew ? 'Create your account' : forgot ? 'Choose a new password' : 'Welcome back'}
      text={isNew ? 'You will be the owner. You can add your team later.' : forgot ? 'This is for the owner of the shop.' : 'Sign in to see your chats and orders.'}
    >
      <form className="form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        {isNew && <Field label="Your name"><Input value={values.name} onChange={set('name')} autoComplete="name" required autoFocus /></Field>}
        <Field label="Email"><Input type="email" value={values.email} onChange={set('email')} autoComplete="username" required autoFocus={!isNew} /></Field>
        <Field label={forgot ? 'New password' : 'Password'} hint={(isNew || forgot) && 'At least 8 characters.'}>
          <Input type="password" value={values.password} onChange={set('password')} autoComplete={isNew || forgot ? 'new-password' : 'current-password'} required minLength={isNew || forgot ? 8 : undefined} />
        </Field>
        {(session.needsCode || forgot) && (
          <Field label="Setup code" hint="It is shown in the window or log where the app was started. It proves this app is yours.">
            <Input value={values.setupCode} onChange={set('setupCode')} required />
          </Field>
        )}
        <Button kind="primary" type="submit" busy={busy}>{isNew ? 'Create account' : forgot ? 'Save and sign in' : 'Sign in'}</Button>
        {!isNew && (forgot
          ? <p className="hint"><button type="button" className="text-button" onClick={() => forget(false)}>Back to signing in</button></p>
          : <p className="hint">Forgot your password? The owner can set a new one for you under Settings, Team. <button type="button" className="text-button" onClick={() => forget(true)}>I am the owner</button></p>)}
      </form>
    </Welcome>
  );
}

interface Country { code: string; name: string; currency: string }

/** A good first guess, from the time zone and language the browser is set to. */
function guessCountry(list: Country[]) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const byZone: Record<string, string> = { 'Asia/Calcutta': 'IN', 'Asia/Kolkata': 'IN', 'Europe/London': 'GB', 'Asia/Dubai': 'AE', 'Asia/Singapore': 'SG', 'America/Sao_Paulo': 'BR', 'Asia/Karachi': 'PK', 'Asia/Dhaka': 'BD', 'Africa/Lagos': 'NG', 'Asia/Jakarta': 'ID' };
  const region = new Intl.Locale(navigator.language).maximize().region;
  const guess = byZone[zone] ?? (zone.startsWith('America/') && navigator.language.startsWith('en') ? 'US' : region);
  return list.some((c) => c.code === guess) ? guess! : 'IN';
}

export function SetupPage({ owner }: { owner: boolean }) {
  const client = useQueryClient();
  const { data: countries = [] } = useQuery({ queryKey: ['countries'], queryFn: () => get<Country[]>('/countries'), staleTime: Infinity });
  const [name, setName] = useState('');
  const [chosen, setCountry] = useState('');
  const [sample, setSample] = useState(true);
  const [connect, setConnect] = useState<'later' | 'now'>('later');
  const country = chosen || (countries.length ? guessCountry(countries) : '');
  const [submit, busy] = useAction(async () => {
    const session = await post<Session>('/setup', { name, country, sample });
    if (connect === 'now') history.replaceState(null, '', '/admin/settings/whatsapp');
    client.setQueryData(['session'], session);
    toast('Your shop is ready to try');
  });
  if (!owner) return <Welcome title="Almost there" text="The owner still has to finish setting up the shop. Please come back in a few minutes."><span /></Welcome>;
  const currency = countries.find((c) => c.code === country)?.currency;
  return (
    <Welcome title="Set up your shop" text="A few questions. You can change every answer later.">
      <form className="form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Field label="What is your shop called?"><Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Marigold Home" required autoFocus maxLength={60} /></Field>
        <Field label="Which country are you in?" hint={currency && `Prices will be in ${new Intl.DisplayNames('en', { type: 'currency' }).of(currency)}.`}>
          <Select value={country} onChange={(event) => setCountry(event.target.value)}>{countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</Select>
        </Field>
        <CheckBox checked={sample} onChange={setSample}>
          <b>Fill it with a sample shop</b><br />
          <span className="muted">Products, customers, chats and orders to try things on. You can clear them with one click.</span>
        </CheckBox>
        <Field label="Connect WhatsApp" hint={connect === 'later' ? 'Everything else works without it. You find it under Settings when you are ready.' : 'The app takes you through it next, step by step.'}>
          <Segmented label="Connect WhatsApp" value={connect} onChange={setConnect} options={[{ value: 'later', label: 'Later' }, { value: 'now', label: 'Now' }]} />
        </Field>
        <Button kind="primary" type="submit" busy={busy} icon={Check}>Create my shop</Button>
      </form>
    </Welcome>
  );
}
