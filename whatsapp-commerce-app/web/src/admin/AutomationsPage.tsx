import { Bot, Clock3, MessageSquareReply, Moon, PackageCheck, Pencil, Play, PlugZap, Plus, ShoppingCart, Star, Trash2, Zap } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api, patch, post, remove } from '../lib/api';
import { plural } from '../lib/format';
import type { Conversation, QuickReply, Rule, Settings } from '../lib/types';
import { Button, Dialog, Field, IconButton, Input, Pending, Select, Switch, TextArea, ask, toastError, useAction } from '../ui/kit';
import { AiReplies } from './AiReplies';
import { openPhone } from './App';
import { SavedText, Section, useSaver } from './automation-parts';
import { useAi, useCoupons, useMe, useQuickReplies, useRules, useSettings, useWorkingCoupons } from './data';

type Automations = Settings['automations'];

function TryIt({ kind }: { kind: 'menu' | 'cart' | 'review' }) {
  const { connected } = useMe();
  const [run, busy] = useAction(async () => {
    openPhone();
    await post('/automations/try', { kind });
  });
  return connected ? null : <Button small icon={Play} busy={busy} onClick={run}>Try it on the practice phone</Button>;
}

export default function AutomationsPage({ tab }: { tab: string | null }) {
  const { data: ai } = useAi();
  const news = ai?.answers.filter((a) => a.status === 'new').length ?? 0;
  const here = (to: string | null) => (to === (tab === 'ai' ? tab : null) ? 'page' : undefined);
  return (
    <div className="page">
      <div className="page-in narrow">
        <header className="page-head"><div><h1>Automations</h1><p>What the app does by itself. As soon as you answer a customer yourself, it stays quiet for an hour.</p></div></header>
        <nav className="tabs" aria-label="Automations">
          <Link href="/automations" aria-current={here(null)}>Automatic messages</Link>
          <Link href="/automations/ai" aria-current={here('ai')}>AI replies{news > 0 && <b className="badge" aria-label={`${news} new`}>{news}</b>}</Link>
        </nav>
        {tab === 'ai' ? <AiReplies /> : <AutomaticMessages />}
      </div>
    </div>
  );
}

function AutomaticMessages() {
  const settings = useSettings();
  const { data } = settings;
  const { owner, save } = useSaver('automations');
  const { connected, practising } = useMe();
  const working = useWorkingCoupons(practising);
  const { data: coupons = [] } = useCoupons();
  if (!data) return <Pending of={settings} />;
  const { menu, away, orders, cart, review } = data.automations;
  // A chosen code that has run out stays in the list, so that nobody wonders where it went.
  const spent = coupons.filter((c) => c.code === cart.coupon && !working.includes(c));
  const step = (key: keyof Automations['orders'], label: string) => <Switch label={label} checked={orders[key]} disabled={!owner} onChange={(on) => save({ orders: { [key]: on } })} />;
  return (
    <>
      {!connected && !practising && <p className="strip info rounded"><PlugZap aria-hidden /><span>These start working once WhatsApp is connected. Until then you can set them up and try them on the practice phone.</span><Link href="/settings/whatsapp">Connect</Link></p>}

      <Section icon={Bot} title="Welcome menu" text="Greets people who write and shows them what they can do: browse products, track an order or talk to a person." checked={menu.enabled} disabled={!owner} onChange={(enabled) => save({ menu: { enabled } })}>
        <SavedText label="Greeting" hint="{name} becomes their first name and {store} your shop name." value={menu.text} max={600} disabled={!owner} onSave={(text) => save({ menu: { text } })} />
        <TryIt kind="menu" />
      </Section>

      <Answers />

      <Section icon={Moon} title="Closed message" text="Tells people when you will answer, if they write outside your opening hours." checked={away.enabled} disabled={!owner} onChange={(enabled) => save({ away: { enabled } })}>
        <SavedText label="Message" hint="{opens} becomes the time you open next." value={away.text} max={600} disabled={!owner} onSave={(text) => save({ away: { text } })} />
        <p className="hint"><Clock3 aria-hidden /> {data.hours.enabled ? <>Uses your <Link href="/settings/hours">opening hours</Link>.</> : <>This starts working once you <Link href="/settings/hours">set your opening hours</Link>.</>}</p>
      </Section>

      <Section icon={PackageCheck} title="Order updates" text="Messages customers about their order, with a link to follow it." checked={orders.enabled} disabled={!owner} onChange={(enabled) => save({ orders: { enabled } })}>
        <div className="steps">
          {step('placed', 'Order received')}
          {step('paid', 'Payment received')}
          {step('packed', 'Packed')}
          {step('shipped', 'On its way')}
          {step('delivered', 'Delivered')}
          {step('cancelled', 'Cancelled')}
        </div>
      </Section>

      <Section icon={ShoppingCart} title="Cart reminder" text="Writes once to people who filled a cart but did not order." checked={cart.enabled} disabled={!owner} onChange={(enabled) => save({ cart: { enabled } })}>
        <div className="row">
          <Field label="Wait">
            <Select value={cart.minutes} disabled={!owner} onChange={(event) => save({ cart: { minutes: Number(event.target.value) } })}>
              {[...new Set([30, 60, 120, 240, 480, 720, 1380, cart.minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : plural(Math.round(m / 60), 'hour')}</option>)}
            </Select>
          </Field>
          <Field label="Add an offer code">
            <Select value={cart.coupon} disabled={!owner} onChange={(event) => save({ cart: { coupon: event.target.value } })}>
              <option value="">No offer</option>
              {working.map((c) => <option key={c.code} value={c.code}>{c.code}, {c.label}</option>)}
              {spent.map((c) => <option key={c.code} value={c.code}>{c.code}, no longer works</option>)}
            </Select>
          </Field>
        </div>
        <p className="hint">Waiting less than a day keeps it free: a reminder within 24 hours of their last message needs no paid template.</p>
        <TryIt kind="cart" />
      </Section>

      <Section icon={Star} title="Ask for a rating" text="Asks how the order was after it arrives. A bad rating is passed to you as a chat that needs an answer." checked={review.enabled} disabled={!owner} onChange={(enabled) => save({ review: { enabled } })}>
        <Field label="Ask after">
          <Select value={review.hours} disabled={!owner} onChange={(event) => save({ review: { hours: Number(event.target.value) } })}>
            {[...new Set([4, 24, 48, 72, 168, review.hours])].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{h < 48 ? plural(h, 'hour') : plural(h / 24, 'day')}</option>)}
          </Select>
        </Field>
        <TryIt kind="review" />
      </Section>

      <SavedReplies />
    </>
  );
}

// ---- Answers to common questions

function Answers() {
  const all = useRules();
  const { data: rules } = all;
  const [open, setOpen] = useState<Rule | 'new' | null>(null);
  const drop = async (rule: Rule) => {
    if (await ask({ title: 'Delete this answer?', action: 'Delete', danger: true })) await remove(`/rules/${rule.id}`).catch(toastError);
  };
  return (
    <Section icon={Zap} title="Answers to common questions" text="When a message contains one of your words, the app sends the answer you wrote. Good first ones: how long delivery takes, how to pay, where your shop is.">
      {!rules ? <Pending of={all} /> : rules.length > 0 && (
        <ul className="rules">
          {rules.map((rule) => (
            <li key={rule.id} className={rule.enabled ? undefined : 'off'}>
              <div>
                <p className="keywords">{rule.keywords.map((k) => <span key={k}>{k}</span>)}{rule.menuLabel && <small>In the menu as “{rule.menuLabel}”</small>}</p>
                <p>{rule.reply}</p>
                {(rule.person || rule.used > 0) && <small className="muted">{[rule.person && 'Then waits for a person', rule.used > 0 && `Used ${rule.used === 1 ? 'once' : `${rule.used} times`}`].filter(Boolean).join(' · ')}</small>}
              </div>
              <IconButton label="Edit answer" icon={Pencil} onClick={() => setOpen(rule)} />
              <IconButton label="Delete answer" icon={Trash2} onClick={() => drop(rule)} />
              <Switch label={<span className="sr">Use this answer</span>} checked={rule.enabled} onChange={(enabled) => patch(`/rules/${rule.id}`, { enabled }).catch(toastError)} />
            </li>
          ))}
        </ul>
      )}
      <Button small icon={Plus} onClick={() => setOpen('new')}>Add an answer</Button>
      {open && <EditRule rule={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </Section>
  );
}

function EditRule({ rule, onClose }: { rule: Rule | null; onClose: () => void }) {
  const [form, setForm] = useState({ keywords: rule?.keywords.join(', ') ?? '', reply: rule?.reply ?? '', menuLabel: rule?.menuLabel ?? '', person: rule?.person ?? false });
  const [save, busy] = useAction(async () => {
    const input = { ...form, keywords: form.keywords.split(',') };
    await (rule ? patch(`/rules/${rule.id}`, input) : post('/rules', input));
    onClose();
  }, 'Saved');
  return (
    <Dialog title={rule ? 'Edit answer' : 'New answer'} onClose={onClose} onSubmit={save} footer={<Button kind="primary" type="submit" busy={busy}>Save</Button>}>
      <div className="form">
        <Field label="When a message contains" hint="Put a comma between words, for example: delivery time, how long"><Input value={form.keywords} onChange={(event) => setForm({ ...form, keywords: event.target.value })} autoFocus /></Field>
        <Field label="Answer with" hint="{name} becomes their first name."><TextArea rows={3} max={4000} value={form.reply} onChange={(event) => setForm({ ...form, reply: event.target.value })} /></Field>
        <Field label="Also show it in the welcome menu as" optional><Input value={form.menuLabel} maxLength={24} placeholder="Delivery and returns" onChange={(event) => setForm({ ...form, menuLabel: event.target.value })} /></Field>
        <Switch label="A person takes over after this" hint="The chat then shows up under Waiting, and the app sends nothing more by itself." checked={form.person} onChange={(person) => setForm({ ...form, person })} />
      </div>
    </Dialog>
  );
}

// ---- Replies people send themselves with a few taps

function SavedReplies() {
  const all = useQuickReplies();
  const { data: list } = all;
  const [open, setOpen] = useState<QuickReply | 'new' | null>(null);
  const [, go] = useLocation();
  const drop = async (reply: QuickReply) => {
    if (await ask({ title: `Delete “/${reply.shortcut}”?`, action: 'Delete', danger: true })) await remove(`/quick-replies/${reply.id}`).catch(toastError);
  };
  const firstChat = async () => {
    const { conversations } = await api<{ conversations: Conversation[] }>('GET', '/conversations?limit=1');
    go(conversations[0] ? `/chats/${conversations[0].id}` : '/chats');
  };
  return (
    <Section icon={MessageSquareReply} title="Saved replies" text="For you and your team. Type / in a chat, pick one, change it if you like, and send.">
      {!list ? <Pending of={all} /> : list.length > 0 && (
        <ul className="rules">
          {list.map((reply) => (
            <li key={reply.id}>
              <div><p className="keywords"><span>/{reply.shortcut}</span></p><p>{reply.text}</p></div>
              <IconButton label={`Edit /${reply.shortcut}`} icon={Pencil} onClick={() => setOpen(reply)} />
              <IconButton label={`Delete /${reply.shortcut}`} icon={Trash2} onClick={() => drop(reply)} />
            </li>
          ))}
        </ul>
      )}
      <div className="buttons">
        <Button small icon={Plus} onClick={() => setOpen('new')}>Add a saved reply</Button>
        {Boolean(list?.length) && <Button small kind="quiet" onClick={() => void firstChat().catch(toastError)}>Open a chat to use one</Button>}
      </div>
      {open && <EditReply reply={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </Section>
  );
}

function EditReply({ reply, onClose }: { reply: QuickReply | null; onClose: () => void }) {
  const [form, setForm] = useState({ shortcut: reply?.shortcut ?? '', text: reply?.text ?? '' });
  const [save, busy] = useAction(async () => {
    await (reply ? api('PUT', `/quick-replies/${reply.id}`, form) : post('/quick-replies', form));
    onClose();
  }, 'Saved');
  return (
    <Dialog title={reply ? 'Edit saved reply' : 'New saved reply'} onClose={onClose} onSubmit={save} footer={<Button kind="primary" type="submit" busy={busy}>Save</Button>}>
      <div className="form">
        <Field label="Short name" hint="What you type after the slash, for example: hours"><Input value={form.shortcut} maxLength={24} onChange={(event) => setForm({ ...form, shortcut: event.target.value })} autoFocus /></Field>
        <Field label="Reply" hint="{name} becomes their first name and {store} your shop name."><TextArea rows={3} max={4000} value={form.text} onChange={(event) => setForm({ ...form, text: event.target.value })} /></Field>
      </div>
    </Dialog>
  );
}
