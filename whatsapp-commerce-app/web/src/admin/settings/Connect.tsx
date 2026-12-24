import { Check, ChevronDown, CircleAlert, CircleCheck, CircleDashed, ExternalLink, PlugZap, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { post } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { useStored } from '../../lib/hooks';
import { Button, CheckBox, Field, Input, ask, cx, toast, useAction } from '../../ui/kit';
import { useMe, useProducts, useSettings } from '../data';
import { CopyLine, SecretInput } from './Payments';
import { Panel } from './section';

interface Step { id: string; title: string; state: 'done' | 'warning' | 'failed' | 'waiting'; note?: string; technical?: string }

const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="out" href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalLink aria-hidden /></a>;

export function ConnectSettings() {
  const { connected } = useMe();
  const [editing, setEditing] = useState(false);
  return !connected || editing ? <Wizard onDone={editing ? () => setEditing(false) : undefined} /> : <Connected onEdit={() => setEditing(true)} />;
}

// ---- Connecting, one step at a time

function Wizard({ onDone }: { onDone?: () => void }) {
  const { connected, practising } = useMe();
  const { data, refetch } = useSettings();
  const { data: products = [] } = useProducts();
  const saved = data!.whatsapp;
  const [form, setForm] = useState<{ phoneNumberId: string; wabaId: string; appId: string; appSecret: boolean | string; accessToken: boolean | string }>({
    phoneNumberId: saved.phoneNumberId, wabaId: saved.wabaId, appId: saved.appId, appSecret: saved.appSecret, accessToken: saved.accessToken,
  });
  const [made, setMade] = useStored('meta-app-made', false);
  const [published, setPublished] = useStored('meta-app-published', false);
  const [checks, setChecks] = useState<Step[] | null>(null);
  const online = data!.publicUrl.startsWith('https://');
  const set = (key: 'phoneNumberId' | 'wabaId' | 'appId') => ({ value: form[key], inputMode: 'numeric' as const, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: event.target.value }) });
  const save = async () => {
    await post('/connection', form);
    await refetch();
  };
  const passed = checks?.every((c) => c.state === 'done' || c.state === 'warning');
  const [test, testing] = useAction(async () => {
    await save();
    setChecks((await post<{ steps: Step[] }>('/connection/check')).steps);
  });
  const [start, starting] = useAction(async () => {
    const yes = await ask({ title: 'Go live now?', text: `From now on this app sends and receives real WhatsApp messages${practising ? ', and your shop opens for real customers' : ''}.${practising && !products.some((p) => !p.practice && p.active) ? ' It has no products of your own yet, so customers find it empty.' : ''} Practice chats move out of the way, and planned broadcasts to practice customers stop.`, action: 'Go live' });
    if (!yes) return;
    const { steps, live } = await post<{ steps: Step[]; live: boolean }>('/connection/live');
    setChecks(steps);
    if (live) toast('You are live on WhatsApp');
  });

  const stages: { title: string; done: boolean; body: ReactNode; next?: () => void }[] = [
    {
      title: 'Put this app on the internet',
      done: online,
      body: online ? <p>This app is at <b>{data!.publicUrl}</b>, so Meta can reach it.</p> : (
        <>
          <p>This app is at <b>{data!.publicUrl}</b>. That address only works close by, and WhatsApp needs one that anyone can open and that starts with https.</p>
          <p>The file <b>GO-LIVE.md</b>, in the docs folder of the app, shows how to put it online. You can do the other steps first and test at the end.</p>
        </>
      ),
    },
    {
      title: 'Make an app at Meta',
      done: made || Boolean(saved.appId),
      next: () => setMade(true),
      body: (
        <ol className="how">
          <li>Open <Out href="https://developers.facebook.com/apps/creation/">Meta for Developers</Out> and sign in with your Facebook account.</li>
          <li>Give the app a name, such as your shop’s name. Customers never see it.</li>
          <li>When Meta asks what the app is for, choose <b>Connect with customers through WhatsApp</b>.</li>
          <li>Choose your business, or let Meta make one for you, and finish.</li>
        </ol>
      ),
    },
    {
      title: 'Add your phone number',
      done: Boolean(saved.phoneNumberId && saved.wabaId),
      body: (
        <>
          <ol className="how">
            <li>In your new Meta app, open the WhatsApp part and find <b>API Setup</b>.</li>
            <li>Press <b>Add phone number</b> and follow the steps. Meta sends the number a code by text or call.</li>
            <li>Choose your number in the list there, not the test number, and copy the two IDs shown below it.</li>
          </ol>
          <p className="warning">The number must not be in use on WhatsApp. If it is, delete that WhatsApp account first, which removes its chats from the phone. A new number is the easy way.</p>
          <div className="row">
            <Field label="Phone number ID"><Input {...set('phoneNumberId')} /></Field>
            <Field label="Messaging account ID" hint="Older guides call it WhatsApp Business account ID, or WABA ID."><Input {...set('wabaId')} /></Field>
          </div>
        </>
      ),
    },
    {
      title: 'Copy the app’s ID and secret',
      done: Boolean(saved.appId && saved.appSecret),
      body: (
        <>
          <p>In the same Meta app, open <b>App settings</b>, then <b>Basic</b>. Press <b>Show</b> next to the secret.</p>
          <div className="row">
            <Field label="App ID"><Input {...set('appId')} /></Field>
            <Field label="App secret"><SecretInput value={form.appSecret} onChange={(appSecret) => setForm({ ...form, appSecret })} /></Field>
          </div>
        </>
      ),
    },
    {
      title: 'Make a permanent access token',
      done: saved.accessToken,
      body: (
        <>
          <ol className="how">
            <li>Open <Out href="https://business.facebook.com/latest/settings/system_users">System users in Meta’s business settings</Out>.</li>
            <li>Press <b>Add</b>, give it a name such as ChatShop, and choose the role <b>Admin</b>.</li>
            <li>Press <b>Assign assets</b>. Choose your app and switch on <b>Manage app</b>. Then choose your WhatsApp account and switch on <b>Manage WhatsApp Business accounts</b>.</li>
            <li>Press <b>Generate token</b>, choose your app, and choose that it never expires.</li>
            <li>Tick <b>whatsapp_business_messaging</b> and <b>whatsapp_business_management</b>, and make the token.</li>
          </ol>
          <Field label="Access token" hint="Meta shows it only once, so paste it here right away. It is stored encrypted."><SecretInput value={form.accessToken} onChange={(accessToken) => setForm({ ...form, accessToken })} /></Field>
        </>
      ),
    },
    {
      title: 'Publish the Meta app',
      done: published,
      body: (
        <>
          <p>Until you do this, Meta keeps your customers’ messages back. Publishing does not show the app to anyone. It stays private to your business.</p>
          <CopyLine label="1. Paste this privacy policy address under App settings, Basic" text={`${data!.publicUrl}/shop/privacy`} hint="Your shop has this page already. Read it through once." />
          <p>2. Choose a category there, add an icon if Meta asks for one, and save.</p>
          <p>3. Press <b>Publish</b> in the menu of the Meta app.</p>
          <CheckBox checked={published} onChange={setPublished}>My Meta app is published</CheckBox>
        </>
      ),
    },
    {
      title: 'Test and go live',
      done: false,
      body: (
        <>
          <p>The app now checks everything and connects itself to your number. Nothing is sent to customers.</p>
          <div className="buttons">
            <Button kind={passed ? 'plain' : 'primary'} busy={testing} onClick={test}>{checks ? 'Test again' : 'Test everything'}</Button>
            {passed && !connected && <Button kind="primary" icon={PlugZap} busy={starting} onClick={start}>Go live</Button>}
            {passed && connected && <Button kind="primary" onClick={onDone}>Done</Button>}
          </div>
          {checks && <Checks list={checks} />}
        </>
      ),
    },
  ];
  const first = stages.findIndex((s) => !s.done);
  const [open, setOpen] = useState(online || first > 0 ? first : 0);
  const [next, saving] = useAction(async (index: number) => {
    stages[index]!.next?.();
    await save();
    setOpen(index + 1);
  });
  return (
    <>
      {!connected && (
        <Panel title="Connect whenever you are ready" text="Your website, orders, payments, customers and offer codes all work without it.">
          <p>Once connected, customers’ messages arrive under Chats, order updates and cart reminders go out by themselves, and you can send broadcasts.</p>
          <p className="muted">You need a Facebook account and a phone number that is not on WhatsApp. Connecting is free. Meta charges for some messages, and the first 1,000 replies each month cost nothing. Stop at any step, and carry on another day.</p>
        </Panel>
      )}
      <ol className="stages">
        {stages.map((stage, index) => (
          <li key={stage.title} className={cx('panel', stage.done && 'done', open === index && 'open')}>
            <h2>
              <button type="button" aria-expanded={open === index} onClick={() => setOpen(open === index ? -1 : index)}>
                <span className="stage-mark">{stage.done ? <Check aria-label="Done" /> : index + 1}</span>{stage.title}<ChevronDown aria-hidden />
              </button>
            </h2>
            {open === index && (
              <div className="stage-body form">
                {stage.body}
                {index < stages.length - 1 && <div className="buttons"><Button kind="primary" busy={saving} onClick={() => next(index)}>Next</Button></div>}
              </div>
            )}
          </li>
        ))}
      </ol>
      {onDone && <div className="buttons"><Button onClick={onDone}>Back</Button></div>}
    </>
  );
}

const MARKS: Record<Step['state'], LucideIcon> = { done: CircleCheck, warning: TriangleAlert, failed: CircleAlert, waiting: CircleDashed };

function Checks({ list }: { list: Step[] }) {
  return (
    <ul className="checks" aria-live="polite">
      {list.map((c) => {
        const Icon = MARKS[c.state];
        return (
          <li key={c.id} className={c.state}>
            <Icon aria-hidden />
            <div>
              <b>{c.title}</b><span className="sr">, {c.state}</span>
              {c.state === 'waiting' ? <p>Waiting for the step above</p> : c.note && <p>{c.note}</p>}
              {c.technical && <details><summary>What Meta said</summary><code>{c.technical}</code></details>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ---- Once it is connected

const QUALITY: Record<string, string> = { GREEN: 'Good', YELLOW: 'Medium. Some people blocked or reported you, so send fewer offers.', RED: 'Low. WhatsApp may limit your number. Only write to people who asked for it.' };
const LIMITS: Record<string, string> = { TIER_50: '50', TIER_250: '250', TIER_1K: '1,000', TIER_2K: '2,000', TIER_10K: '10,000', TIER_100K: '100,000', TIER_UNLIMITED: 'No limit' };

function Connected({ onEdit }: { onEdit: () => void }) {
  const { connection, owner } = useMe();
  const { data } = useSettings();
  const [checks, setChecks] = useState<Step[] | null>(null);
  const [test, testing] = useAction(async () => setChecks((await post<{ steps: Step[] }>('/connection/check')).steps));
  const [leave, leaving] = useAction(async () => {
    if (await ask({ title: 'Disconnect WhatsApp?', text: 'Until you connect again, the app sends nothing on WhatsApp, and messages customers write in the meantime do not arrive here. Your shop stays open, and your chats and orders are kept.', action: 'Disconnect', danger: true })) await post('/connection/practice');
  });
  return (
    <>
      <Panel title={connection.verifiedName || 'Connected'} text="Your number is connected and working.">
        <dl className="facts">
          <div><dt>Number</dt><dd>{connection.phone}</dd></div>
          <div><dt>Quality</dt><dd>{QUALITY[connection.quality ?? ''] ?? 'Not rated yet'}</dd></div>
          <div><dt>New people you can write to in 24 hours</dt><dd>{LIMITS[connection.limit ?? ''] ?? 'Not known yet'}</dd></div>
          <div><dt>Last news from Meta</dt><dd>{connection.webhookAt ? dateTime(connection.webhookAt) : 'Nothing yet'}</dd></div>
        </dl>
        {!connection.webhookAt && (
          <div className="try-it">
            {data!.chatLink && <img src={`/api/qr?text=${encodeURIComponent(data!.chatLink)}`} alt="QR code that opens a chat with your number" width={132} height={132} />}
            <p>Scan this with another phone and send a message. It should show up under Chats at once. If it does not, open your Meta app and check that it is <b>published</b>.</p>
          </div>
        )}
        <div className="buttons"><Button busy={testing} onClick={test}>Test the connection</Button>{owner && <Button onClick={onEdit}>Change details</Button>}</div>
        {checks && <Checks list={checks} />}
      </Panel>
      <Panel title="Good to do next">
        <ul className="how">
          <li><Link href="/marketing/templates">Send your message templates for approval</Link>, so order updates also reach people who have not written for a day.</li>
          <li>Add a card in <Out href="https://business.facebook.com/wa/manage/home/">WhatsApp Manager</Out>. Without one, Meta stops messages that cost money.</li>
          <li>Verify your business there to write to more than 250 new people a day.</li>
          <li><Link href="/settings/profile">Fill in your business profile</Link>, so people know who is writing.</li>
        </ul>
      </Panel>
      {owner && <Panel title="Disconnect" text="To try something out on the practice phone, or to stop using this number. You can connect again with one click."><div className="buttons"><Button busy={leaving} onClick={leave}>Disconnect WhatsApp</Button></div></Panel>}
    </>
  );
}
