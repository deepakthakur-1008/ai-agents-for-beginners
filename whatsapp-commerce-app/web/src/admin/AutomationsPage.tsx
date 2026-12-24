import { Bot, Clock3, MessageSquareReply, Moon, PackageCheck, Pencil, Play, PlugZap, Plus, ShoppingCart, Star, Trash2, Zap, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { api, patch, post, remove } from '../lib/api';
import { plural } from '../lib/format';
import type { Conversation, QuickReply, Rule, Settings } from '../lib/types';
import { Button, Dialog, Field, IconButton, Input, Loading, Problem, Select, Switch, TextArea, ask, toast, toastError, useAction } from '../ui/kit';
import { openPhone } from './App';
import { useCoupons, useMe, useQuickReplies, useRules, useSettings } from './data';
import './automations.css';

type Automations = Settings['automations'];

/** Saves one change right away. Only the owner may change how the shop answers. */
function useSaver() {
  const { owner } = useMe();
  return {
    owner,
    save: (values: { [K in keyof Automations]?: Partial<Automations[K]> }) => patch('/settings/automations', values).then(() => true, (error) => (toastError(error), false)),
  };
}

function Section({ icon: Icon, title, text, checked, onChange, disabled, children }: { icon: LucideIcon; title: string; text: string; checked?: boolean; onChange?: (on: boolean) => unknown; disabled?: boolean; children?: ReactNode }) {
  return (
    <section className="panel automation">
      <span className="automation-icon"><Icon aria-hidden /></span>
      <div>
        {onChange ? <Switch label={<h2>{title}</h2>} hint={text} checked={checked!} onChange={onChange} disabled={disabled} /> : <><h2>{title}</h2><p className="muted">{text}</p></>}
        {(checked ?? true) && children && <div className="automation-body">{children}</div>}
      </div>
    </section>
  );
}

/** A text that is saved when you leave the box. */
function SavedText({ label, hint, value, max, onSave, disabled }: { label: string; hint?: string; value: string; max: number; onSave: (text: string) => Promise<boolean>; disabled: boolean }) {
  const [text, setText] = useState(value);
  const leave = async () => {
    if (!text.trim()) return setText(value);
    if (text !== value && (await onSave(text))) toast('Saved');
  };
  return (
    <Field label={label} hint={hint}>
      <TextArea value={text} max={max} disabled={disabled} onChange={(event) => setText(event.target.value)} onBlur={() => void leave()} />
    </Field>
  );
}

function TryIt({ kind }: { kind: 'menu' | 'cart' | 'review' }) {
  const { connected } = useMe();
  const [run, busy] = useAction(async () => {
    openPhone();
    await post('/automations/try', { kind });
  });
  return connected ? null : <Button small icon={Play} busy={busy} onClick={run}>Try it on the practice phone</Button>;
}

export default function AutomationsPage() {
  const { data, error, refetch } = useSettings();
  const { data: coupons = [] } = useCoupons();
  const { owner, save } = useSaver();
  const { connected, practising } = useMe();
  if (error && !data) return <Problem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  const { menu, away, orders, cart, review } = data.automations;
  const step = (key: keyof Automations['orders'], label: string) => <Switch label={label} checked={orders[key]} disabled={!owner} onChange={(on) => save({ orders: { [key]: on } })} />;
  return (
    <div className="page">
      <div className="page-in narrow">
        <header className="page-head"><div><h1>Automations</h1><p>What the app does by itself. As soon as you answer a customer yourself, it stays quiet for an hour.</p></div></header>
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
                {coupons.filter((c) => (c.active && (practising || !c.practice)) || c.code === cart.coupon).map((c) => <option key={c.code} value={c.code}>{c.code}, {c.label}</option>)}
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
      </div>
    </div>
  );
}

// ---- Answers to common questions

function Answers() {
  const { data: rules = [] } = useRules();
  const [open, setOpen] = useState<Rule | 'new' | null>(null);
  const drop = async (rule: Rule) => {
    if (await ask({ title: 'Delete this answer?', action: 'Delete', danger: true })) await remove(`/rules/${rule.id}`).catch(toastError);
  };
  return (
    <Section icon={Zap} title="Answers to common questions" text="When a message contains one of your words, the app sends the answer you wrote.">
      {rules.length > 0 && (
        <ul className="rules">
          {rules.map((rule) => (
            <li key={rule.id} className={rule.enabled ? undefined : 'off'}>
              <div>
                <p className="keywords">{rule.keywords.map((k) => <span key={k}>{k}</span>)}{rule.menuLabel && <small>In the menu as “{rule.menuLabel}”</small>}</p>
                <p>{rule.reply}</p>
                {rule.used > 0 && <small className="muted">Used {rule.used === 1 ? 'once' : `${rule.used} times`}</small>}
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
  const [form, setForm] = useState({ keywords: rule?.keywords.join(', ') ?? '', reply: rule?.reply ?? '', menuLabel: rule?.menuLabel ?? '' });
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
      </div>
    </Dialog>
  );
}

// ---- Replies people send themselves with a few taps

function SavedReplies() {
  const { data: list = [] } = useQuickReplies();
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
      {list.length > 0 && (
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
        {list.length > 0 && <Button small kind="quiet" onClick={() => void firstChat().catch(toastError)}>Open a chat to use one</Button>}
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
