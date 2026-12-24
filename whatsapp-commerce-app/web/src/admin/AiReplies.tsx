import { BookOpen, Bot, Check, FileUp, GraduationCap, LoaderCircle, PenLine, Pencil, Play, Plug, Plus, Smartphone, Sparkles, Trash2, TriangleAlert, Wallet } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'wouter';
import { Rich } from '../chat/text';
import { post, put, remove, sendPolicy } from '../lib/api';
import { count, listTime, money, plural } from '../lib/format';
import type { Policy, SavedAnswer, Settings } from '../lib/types';
import { Button, Dialog, Field, IconButton, Input, Loading, Out, Pill, Problem, Segmented, Select, Switch, TextArea, ask, cx, toast, toastError, useAction } from '../ui/kit';
import { openPhone } from './App';
import { SavedText, Section, useSaver } from './automation-parts';
import { useAi, useAiCall, useMe, useSettings, type Ai } from './data';
import { EditAnswer } from './EditAnswer';
import { SecretInput } from './settings/Payments';
import './settings/settings.css';

type Mode = Settings['ai']['mode'];

export function AiReplies() {
  const { data, error, refetch } = useAi();
  const { owner } = useMe();
  const call = useAiCall();
  const [check, checking] = useAction(() => call('POST', 'check'), 'The AI works again');
  if (error && !data) return <Problem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  return (
    <>
      {data.problem && (
        <div className="strip bad rounded" role="alert">
          <TriangleAlert aria-hidden /><span>{data.problem}</span>
          {owner && data.settings.key && <Button small busy={checking} onClick={check}>Check again</Button>}
        </div>
      )}
      {!data.settings.key && <Connect />}
      <WhatItDoes ai={data.settings} />
      <CompanyPolicy list={data.policies} />
      <Learned ai={data} />
      <HowItWrites ai={data.settings} />
      <TryIt connected={data.settings.key} />
      {data.settings.key && <ModelAndCost ai={data} />}
    </>
  );
}

// ---- Connecting

const CONSOLE = 'https://platform.claude.com';

function Connect({ onDone }: { onDone?: () => void }) {
  const { owner } = useMe();
  const call = useAiCall();
  const [key, setKey] = useState<string | boolean>('');
  const [connect, busy] = useAction(async () => {
    const { settings, problem } = await call('POST', 'connect', { key });
    if (!problem) toast(settings.mode === 'suggest' && !onDone ? 'Connected. The AI now suggests replies in your chats.' : 'Connected');
    onDone?.();
  });
  return (
    <Section icon={Sparkles} title="Connect the AI" text="The AI is Claude, made by the company Anthropic. You pay them for what you use, not this app.">
      {owner ? (
        <>
          <ol className="how">
            <li>Open the <Out href={CONSOLE}>Claude Console</Out> and sign up. This account is separate from claude.ai.</li>
            <li>Add some credit under <b>Billing</b>. A small amount is enough to start.</li>
            <li>Open <Out href={`${CONSOLE}/keys/api-keys`}>API keys</Out>, press <b>Create key</b>, and copy the key.</li>
            <li>Paste it here.</li>
          </ol>
          <form className="paste-key" onSubmit={(event) => { event.preventDefault(); void connect(); }}>
            <Field label="Your key"><SecretInput value={key} onChange={setKey} /></Field>
            <Button kind="primary" type="submit" icon={Plug} busy={busy} disabled={!key}>Connect</Button>
            {onDone && <Button kind="quiet" onClick={onDone}>Cancel</Button>}
          </form>
        </>
      ) : <p>Only the owner of the shop can connect it.</p>}
      <p className="hint">Expect about 2 to 6 US cents for an answer. You choose the most it may cost per month, and this page shows what it really costs.</p>
      <p className="hint">
        For each answer, Claude gets to read that chat with its photos, the customer’s first name and recent orders, your policy and products, and answers from earlier chats without names and numbers.
        Anthropic <Out href="https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training">does not train its AI with it</Out> and <Out href="https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data">usually deletes it within 30 days</Out>.
      </p>
    </Section>
  );
}

// ---- What it does

const WAYS: { mode: Mode; title: string; text: string }[] = [
  { mode: 'off', title: 'Nothing', text: 'You and your team write every reply.' },
  { mode: 'suggest', title: 'Suggest replies', text: 'A ready reply waits for you in each chat that needs an answer. You send it, change it, or write your own.' },
  { mode: 'answer', title: 'Answer customers', text: 'It answers by itself what it finds in your policy, products, orders and chats. Complaints, refunds, changes and everything it is not sure about wait for you, with a note.' },
];
const WAITS = [5, 10, 15, 30, 60, 120, 240, 480];
const waitText = (minutes: number) => (minutes < 60 ? plural(minutes, 'minute') : plural(Math.round(minutes / 6) / 10, 'hour'));

function WhatItDoes({ ai }: { ai: Settings['ai'] }) {
  const { connected } = useMe();
  const { data } = useSettings();
  const { owner, save } = useSaver('ai');
  return (
    <Section icon={Bot} title="What the AI does" text="It goes by your own texts, products, orders and chats. What it does not find there, it leaves to you.">
      <fieldset className="ways" disabled={!owner}>
        <legend className="sr">What the AI does</legend>
        {WAYS.map(({ mode, title, text }) => (
          <label key={mode}>
            <input type="radio" name="ai-mode" checked={ai.mode === mode} onChange={() => void save({ mode })} />
            <span className="dot" aria-hidden />
            <span><b>{title}</b><small>{text}</small></span>
          </label>
        ))}
      </fieldset>
      {ai.mode === 'answer' && (
        <>
          <Field label="When does it answer?">
            <Segmented label="When does it answer?" value={ai.when} onChange={(when) => owner && void save({ when })} options={[{ value: 'always', label: 'Right away' }, { value: 'closed', label: 'When you are closed' }, { value: 'late', label: 'When nobody has answered' }]} wrap />
          </Field>
          {ai.when === 'late' && (
            <Field label="Wait for a person first">
              <Select value={ai.wait} disabled={!owner} onChange={(event) => void save({ wait: Number(event.target.value) })}>
                {[...new Set([...WAITS, ai.wait])].sort((a, b) => a - b).map((minutes) => <option key={minutes} value={minutes}>{waitText(minutes)}</option>)}
              </Select>
            </Field>
          )}
          {ai.when === 'closed' && data && !data.hours.enabled && <p className="warning"><TriangleAlert aria-hidden /> You have no opening hours yet, so you are never closed and the AI never answers. <Link href="/settings/hours">Set your hours</Link></p>}
          <p className="hint">Menus, order numbers and your <Link href="/automations">automatic messages</Link> still work without the AI. It steps back as soon as someone from your team types or answers in a chat. Like any AI it can make mistakes, so read what it writes now and then.</p>
          {!connected && ai.key && <Button small icon={Smartphone} onClick={openPhone}>Write to it from the practice phone</Button>}
        </>
      )}
    </Section>
  );
}

// ---- The policy

const TOPICS: { title: string; ask: string }[] = [
  { title: 'Delivery', ask: 'Where do you deliver? How long does it take? Which company brings it? Can customers pick up their order?' },
  { title: 'Returns and refunds', ask: 'How many days do customers have? What cannot be returned? Who pays for sending it back? When do they get their money?' },
  { title: 'Payment', ask: 'How can customers pay? Does cash on delivery cost extra? Can they pay in parts?' },
  { title: 'Warranty and repairs', ask: 'How long is the warranty? What does it cover? What should customers send you when something breaks?' },
  { title: 'Discounts', ask: 'Who gets a discount, and how much? What do you say when someone bargains?' },
  { title: 'Custom orders and gifts', ask: 'What can you make to order? How long does that take? Do you wrap gifts or add a card?' },
];

function CompanyPolicy({ list }: { list: Policy[] }) {
  const { owner } = useMe();
  const [open, setOpen] = useState<{ policy?: Policy; title: string; ask?: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [add, adding] = useAction(async (file: File) => {
    const { state } = await sendPolicy(file);
    toast(state === 'ready' ? 'Added' : 'The AI is reading your file. This takes a moment.');
  });
  const drop = async (policy: Policy) => {
    if (await ask({ title: `Delete “${policy.title}”?`, text: 'The AI no longer knows what it says.', action: 'Delete', danger: true })) await remove(`/ai/policies/${policy.id}`).catch(toastError);
  };
  const topics = TOPICS.filter(({ title }) => !list.some((p) => p.title === title));
  return (
    <Section icon={BookOpen} title="Your company policy" text="What someone new in your team would have to know. The more you write down, the more the AI can answer.">
      {list.length > 0 && (
        <ul className="rules">
          {list.map((policy) => (
            <li key={policy.id}>
              <div>
                <p className="keywords">
                  <b>{policy.title}</b>
                  {policy.state === 'reading' && <Pill><LoaderCircle className="spin" aria-hidden /> Reading your file</Pill>}
                  {policy.state === 'check' && <Pill tone="warn">Please check</Pill>}
                  {policy.state === 'failed' && <Pill tone="bad">Could not be read</Pill>}
                </p>
                {policy.state !== 'reading' && <p className={cx(policy.state !== 'failed' && 'lines-3')}>{policy.text}</p>}
                {policy.state === 'check' && owner && <Button small kind="primary" icon={Check} onClick={() => setOpen({ policy, title: policy.title })}>Check what it read</Button>}
              </div>
              {owner && ['ready', 'check'].includes(policy.state) && <IconButton label={`Edit ${policy.title}`} icon={Pencil} onClick={() => setOpen({ policy, title: policy.title })} />}
              {owner && <IconButton label={`Delete ${policy.title}`} icon={Trash2} onClick={() => void drop(policy)} />}
            </li>
          ))}
        </ul>
      )}
      {owner && (
        <>
          <div className="buttons">
            {topics.map(({ title, ask: hint }) => <Button key={title} small icon={Plus} onClick={() => setOpen({ title, ask: hint })}>{title}</Button>)}
            <Button small icon={Plus} onClick={() => setOpen({ title: '' })}>Something else</Button>
          </div>
          <div className="buttons">
            <Button small icon={FileUp} busy={adding} onClick={() => picker.current!.click()}>Add a file</Button>
            <p className="hint">Do you have this in writing already? Add the PDF, the Word file or a photo of it.</p>
          </div>
          <input
            ref={picker} type="file" hidden accept=".pdf,.docx,.txt,.md,image/jpeg,image/png,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void add(file);
            }}
          />
        </>
      )}
      <p className="hint">It also knows your products and stock, and what is in your settings: <Link href="/settings/shop">address, returns and delivery costs</Link>, <Link href="/settings/payments">ways to pay</Link> and <Link href="/settings/hours">opening hours</Link>. If your policy says something else than your settings, change both.</p>
      {open && <EditPolicy {...open} onClose={() => setOpen(null)} />}
    </Section>
  );
}

function EditPolicy({ policy, title, ask: hint, onClose }: { policy?: Policy; title: string; ask?: string; onClose: () => void }) {
  const [form, setForm] = useState({ title, text: policy?.text ?? '' });
  const [save, busy] = useAction(async () => {
    await (policy ? put(`/ai/policies/${policy.id}`, form) : post('/ai/policies', form));
    onClose();
  }, 'Saved');
  const checking = policy?.state === 'check';
  return (
    <Dialog title={checking ? 'Is this right?' : policy ? 'Edit' : 'Add to your policy'} onClose={onClose} onSubmit={save} size={checking ? 'wide' : undefined} footer={<Button kind="primary" type="submit" busy={busy}>{checking ? 'Yes, use it' : 'Save'}</Button>}>
      <div className="form">
        {checking && <p>This is what the AI read in your file. Compare it with the original, above all the numbers, and correct what is wrong.</p>}
        <Field label="What it is about"><Input value={form.title} maxLength={80} placeholder="Delivery" onChange={(event) => setForm({ ...form, title: event.target.value })} autoFocus={!title} /></Field>
        <Field label="What customers should know" hint={hint}><TextArea rows={6} max={20_000} value={form.text} onChange={(event) => setForm({ ...form, text: event.target.value })} autoFocus={Boolean(title) && !checking} /></Field>
      </div>
    </Dialog>
  );
}

// ---- What it learned

function Learned({ ai }: { ai: Ai }) {
  const { owner, save } = useSaver('ai');
  const [open, setOpen] = useState<SavedAnswer | 'new' | null>(null);
  const call = useAiCall();
  const [learn, starting] = useAction(() => call('POST', 'learn'));
  const { answers, learning, unread, settings } = ai;
  const keep = (answer: SavedAnswer) => put(`/ai/answers/${answer.id}`, {}).catch(toastError);
  const drop = async (answer: SavedAnswer) => {
    if (answer.status === 'new' || (await ask({ title: 'Delete this answer?', action: 'Delete', danger: true }))) await remove(`/ai/answers/${answer.id}`).catch(toastError);
  };
  const result = learning?.running
    ? 'Reading your chats. You can leave this page meanwhile.'
    : learning?.problem ?? (learning?.found === 0 ? 'Found nothing new that other customers would ask too.' : answers.some((a) => a.status === 'new') && 'Keep the ones that are right. The AI does not use the others.');
  return (
    <Section icon={GraduationCap} title="What it learns from your chats" text="For each question, the AI looks up how you and your team answered it before. The answers you keep below count more than a single chat.">
      <Switch label="Use earlier chats" hint="Names, numbers and addresses are taken out first, so nothing about one customer can reach another." checked={settings.history} disabled={!owner} onChange={(history) => save({ history })} />
      {answers.length > 0 && (
        <ul className="rules">
          {answers.map((a) => (
            <li key={a.id}>
              <div>
                <p className="keywords"><b>{a.question}</b>{a.status === 'new' && <Pill tone="accent">New</Pill>}{a.practice && <Pill>Practice</Pill>}</p>
                <p>{a.answer}</p>
                {a.status === 'new' && owner && (
                  <div className="buttons">
                    <Button small kind="primary" icon={Check} onClick={() => void keep(a)}>Keep</Button>
                    <Button small icon={Pencil} onClick={() => setOpen(a)}>Edit</Button>
                    <Button small kind="quiet" onClick={() => void drop(a)}>Not right</Button>
                  </div>
                )}
              </div>
              {a.status === 'approved' && owner && <IconButton label={`Edit the answer to: ${a.question}`} icon={Pencil} onClick={() => setOpen(a)} />}
              {a.status === 'approved' && owner && <IconButton label={`Delete the answer to: ${a.question}`} icon={Trash2} onClick={() => void drop(a)} />}
            </li>
          ))}
        </ul>
      )}
      {result && <p className={cx('hint', learning?.problem && 'over')} role="status">{learning?.running && <LoaderCircle className="spin" aria-hidden />} {result}</p>}
      <div className="buttons">
        {owner && settings.key && unread > 0 && <Button small icon={GraduationCap} busy={starting || learning?.running} onClick={learn}>Find answers in my chats</Button>}
        <Button small icon={Plus} onClick={() => setOpen('new')}>Add a question and answer</Button>
      </div>
      {open && (open === 'new' ? <EditAnswer title="Add a question and answer" question="" answer="" onClose={() => setOpen(null)} /> : <EditAnswer {...open} title={open.status === 'new' ? 'Edit and keep' : 'Edit answer'} onClose={() => setOpen(null)} />)}
    </Section>
  );
}

// ---- How it writes

function HowItWrites({ ai }: { ai: Settings['ai'] }) {
  const { owner, save } = useSaver('ai');
  return (
    <Section icon={PenLine} title="How it writes" text="It answers in the language the customer writes in.">
      <SavedText
        label="What it says about itself" value={ai.introduction} max={400} disabled={!owner} optional onSave={(introduction) => save({ introduction })}
        hint="Comes before its first answer to a customer, in their language. {store} becomes your shop name. People should know that they are talking to an AI, and in the European Union the law says so."
      />
      <SavedText label="How you want to sound" value={ai.style} max={1000} disabled={!owner} optional placeholder="Warm and short. We say “we”, not “I”." onSave={(style) => save({ style })} />
      <SavedText
        label="What only a person may answer" value={ai.person} max={1000} disabled={!owner} optional placeholder="Wholesale prices, press, jobs" onSave={(person) => save({ person })}
        hint="Complaints, refunds and changes to an order always wait for a person."
      />
    </Section>
  );
}

// ---- Trying it

interface Try { action: 'answer' | 'small_talk' | 'hand_over' | 'no_reply'; reply: string; note: string; basis: { title: string; chat?: string }[]; doubt: string; products: { id: string; name: string }[] }

function TryIt({ connected }: { connected: boolean }) {
  const [question, setQuestion] = useState('');
  const [found, setFound] = useState<(Try & { question: string }) | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [run, busy] = useAction(async () => {
    setFound(null);
    setFound({ ...(await post<Try>('/ai/try', { question })), question });
  });
  const waits = found && (found.action === 'hand_over' || found.doubt);
  return (
    <Section icon={Play} title="Try it" text="Ask what a customer could ask. Nobody but you sees it.">
      <form className="ask-row" onSubmit={(event) => { event.preventDefault(); void run(); }}>
        <Input value={question} maxLength={1000} aria-label="A question to try" placeholder="How long does delivery take?" onChange={(event) => setQuestion(event.target.value)} />
        <Button kind="primary" type="submit" busy={busy} disabled={!connected || !question.trim()}>Ask</Button>
      </form>
      {!connected && <p className="hint">This works once the AI is connected.</p>}
      {found && (
        <div className="tried" role="status">
          {found.reply ? <p className="says"><Rich text={found.reply} /></p> : <p>The AI would not answer this.</p>}
          {found.products.length > 0 && <p className="hint">With a card for {found.products.map((p) => p.name).join(', ')}.</p>}
          {waits ? <p className="warning"><TriangleAlert aria-hidden /> This would wait for you. {[found.note, found.doubt].filter(Boolean).join(' ')}</p> : found.basis.length > 0 && <p className="hint">Based on: {found.basis.map((b) => b.title).join(', ')}.</p>}
          <Button small icon={Pencil} onClick={() => setCorrecting(true)}>{waits ? 'Tell it the answer' : 'Correct it'}</Button>
        </div>
      )}
      {correcting && <EditAnswer title="The right answer" question={found!.question} answer={waits ? '' : found!.reply} onClose={() => setCorrecting(false)} />}
    </Section>
  );
}

// ---- Model and cost

const LIMITS = [5, 10, 20, 50, 100, 200, 500];

function ModelAndCost({ ai }: { ai: Ai }) {
  const { owner, save } = useSaver('ai');
  const call = useAiCall();
  const [changing, setChanging] = useState(false);
  const { settings, month, models, recent } = ai;
  const [disconnect, leaving] = useAction(async () => {
    if (await ask({ title: 'Disconnect the AI?', text: 'It stops answering and suggesting. Your policy and answers stay here.', action: 'Disconnect', danger: true })) await call('DELETE', 'connect');
  });
  if (changing) return <Connect onDone={() => setChanging(false)} />;
  return (
    <Section icon={Wallet} title="Model and cost" text="What the AI did this month, and what Anthropic will charge you for it.">
      <dl className="numbers">
        <div><dt>Answered by itself</dt><dd>{count(month.answered)}</dd></div>
        <div><dt>Left for you</dt><dd>{count(month.handedOver)}</dd></div>
        <div><dt>Suggested</dt><dd>{count(month.suggested)}</dd></div>
        <div><dt>Cost</dt><dd>{money(Math.round(month.cost * 100), 'USD')}</dd></div>
      </dl>
      <div className="row">
        <Field label="The most it may cost per month" hint="Then it stops until the next month, and you find a note on the Home page.">
          <Select value={settings.monthly} disabled={!owner} onChange={(event) => void save({ monthly: Number(event.target.value) })}>
            {[...new Set([...LIMITS, settings.monthly])].sort((a, b) => a - b).map((amount) => <option key={amount} value={amount}>{money(amount * 100, 'USD')}</option>)}
          </Select>
        </Field>
        <Field label="Model" hint="A cheaper one is quicker, but leaves more for you or misses details.">
          <Select value={settings.model} disabled={!owner} onChange={(event) => void save({ model: event.target.value })}>
            {models.map((m) => <option key={m.id} value={m.id}>{m.name}, {m.about}</option>)}
          </Select>
        </Field>
      </div>
      {recent.length > 0 && (
        <div className="recent">
          <h3>Lately</h3>
          <ul>
            {recent.map((m) => (
              <li key={m.id}>
                <Link href={`/chats/${m.conversationId}`}>
                  <span><b>{m.customer}</b>{m.handedOver && <Pill tone="accent">Left for you</Pill>}<time>{listTime(m.at)}</time></span>
                  <small>{m.text}</small>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {owner && (
        <div className="buttons">
          <Button small icon={Plug} onClick={() => setChanging(true)}>Use another key</Button>
          <Button small kind="quiet" busy={leaving} onClick={disconnect}>Disconnect</Button>
        </div>
      )}
    </Section>
  );
}
