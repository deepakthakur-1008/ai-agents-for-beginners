import { useQuery } from '@tanstack/react-query';
import { Clock, FileType2, Images, Send, UsersRound } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'wouter';
import { mediaUrl, post } from '../../lib/api';
import { count, dateTime, plural } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import { uploadFile } from '../../lib/media';
import type { Campaign, Template } from '../../lib/types';
import { Avatar, Button, Dialog, Empty, Field, Input, LabelTag, Loading, Select, Switch, ask, cx, toast, toastError, useAction } from '../../ui/kit';
import { Preview } from '../chats/SendInteractive';
import { templateTitle } from '../chats/SendTemplate';
import { useContacts, useCoupons, useLabels, useMe, useTemplates } from '../data';

// These are about one person's order or cart, so they make no sense for a crowd.
const PERSONAL = ['order', 'items', 'total', 'delivery'];
const forOnePerson = (t: Template) => t.starter === 'continue_chat' || t.variables.some((v) => PERSONAL.includes(v.name));
const FILLED: Record<string, string> = { name: '{name}', store: '{store}' };

interface Audience { type: 'everyone' | 'buyers' | 'quiet' | 'labels' | 'chosen'; labels: string[]; contacts: string[] }
interface Reach { count: number; later: number; withoutConsent: number; cost: number | null; currency: string }

const localTime = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function NewBroadcast({ onClose, onDone }: { onClose: () => void; onDone: (campaign: Campaign) => void }) {
  const { store, connected } = useMe();
  const { data: templates } = useTemplates();
  const { data: allCoupons = [] } = useCoupons();
  // Real customers cannot use an offer that only exists for practising.
  const coupons = allCoupons.filter((c) => c.active && (!connected || !c.practice));
  const [templateId, setTemplateId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState('');
  const [audience, setAudience] = useState<Audience>({ type: 'everyone', labels: [], contacts: [] });
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState(() => localTime(Date.now() + 3_600_000));
  const picker = useRef<HTMLInputElement>(null);

  const usable = (templates ?? []).filter((t) => t.status === 'APPROVED' && t.category !== 'AUTHENTICATION' && !forOnePerson(t));
  const template = usable.find((t) => t.id === templateId);
  const choose = (t: Template) => {
    setTemplateId(t.id);
    setPhoto('');
    setValues(Object.fromEntries(t.variables.map((v) => [v.key, FILLED[v.name] ?? (v.name === 'link' ? v.example : v.name === 'code' ? (coupons[0]?.code ?? '') : '')])));
  };
  // Names and the shop's own name fill themselves in. The end of a ready-made link only marks where shoppers came from.
  const asked = template?.variables.filter((v) => !FILLED[v.name] && !(v.name === 'link' && template.starter)) ?? [];

  const { data: reach } = useQuery({
    queryKey: ['reach', templateId, audience],
    queryFn: () => post<Reach>('/campaigns/preview', { templateId, audience }),
    enabled: Boolean(template),
    placeholderData: (before) => before,
  });
  const settled = useDebounced(values, 250);
  const shown = Object.fromEntries((template?.variables ?? []).map((v) => [v.key, (settled[v.key] || v.example || '…').replace('{name}', 'Asha').replace('{store}', () => store.name)]));
  const { data: preview } = useQuery({
    queryKey: ['template-preview', templateId, shown, photo],
    queryFn: () => post<Record<string, unknown> & { type: string }>('/templates/preview', { templateId, values: shown, headerMedia: photo || undefined }),
    enabled: Boolean(template),
    placeholderData: (before) => before,
  });

  const [send, busy] = useAction(async () => {
    const empty = asked.find((v) => !values[v.key]?.trim());
    if (empty) throw new Error(`Fill in “${empty.label}”.`);
    if (template!.header && template!.header.type !== 'text' && !photo && !template!.header.media) throw new Error('Choose a photo.');
    const at = later ? new Date(when).getTime() : null;
    if (later && !(at! > Date.now())) throw new Error('Choose a time in the future.');
    const people = connected ? plural(reach?.count ?? 0, 'person', 'people') : plural(reach?.count ?? 0, 'practice customer');
    const yes = await ask({
      title: later ? `Send to ${people} at ${dateTime(at!)}?` : `Send to ${people} now?`,
      text: connected ? 'A message that has been sent cannot be taken back.' : 'WhatsApp is not connected yet, so nobody real gets it. You will see it on the practice phone.',
      action: later ? 'Schedule' : 'Send now',
    });
    if (!yes) return;
    const campaign = await post<Campaign>('/campaigns', {
      name: `${templateTitle(template!)}, ${new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(at ?? Date.now())}`,
      templateId,
      variables: { ...values, ...(photo && { headerMedia: photo }) },
      audience,
      scheduledAt: at,
    });
    toast(later ? 'Scheduled' : 'Sending now');
    onDone(campaign);
  });

  if (!template) {
    return (
      <Dialog title="What do you want to send?" onClose={onClose}>
        {!templates ? <Loading /> : (
          <>
            <ul className="template-list">
              {usable.map((t) => (
                <li key={t.id}><button type="button" onClick={() => choose(t)}><strong>{templateTitle(t)}</strong><span>{t.text.replace(/\{\{(\w+)\}\}/g, (_, name) => `[${name.replaceAll('_', ' ')}]`)}</span></button></li>
              ))}
            </ul>
            {!usable.length && <Empty icon={FileType2} title="No approved templates yet">WhatsApp checks every broadcast message first. Send a template for approval, which usually takes a few minutes.</Empty>}
            <p className="hint gap">Want to say something else? <Link href="/marketing/templates">Write your own template</Link>. WhatsApp usually approves it within minutes.</p>
          </>
        )}
      </Dialog>
    );
  }

  const cost = reach && reach.cost !== null && reach.currency ? `, about ${new Intl.NumberFormat(undefined, { style: 'currency', currency: reach.currency }).format(reach.cost)}` : '';
  return (
    <Dialog
      title="New broadcast"
      size="wide"
      onClose={onClose}
      onSubmit={send}
      footer={
        <>
          <span className="reach"><UsersRound aria-hidden /> {reach ? <><b>{connected ? plural(reach.count, 'person', 'people') : plural(reach.count, 'practice customer')}</b>{connected && cost}</> : 'Counting'}</span>
          <Button kind="primary" type="submit" icon={later ? Clock : Send} busy={busy} disabled={!reach?.count}>{later ? 'Schedule' : 'Send'}</Button>
        </>
      }
    >
      <div className="with-preview">
        <div className="form">
          <section className="form">
            <h3 className="step">Message <Button small kind="quiet" onClick={() => setTemplateId('')}>Choose another</Button></h3>
            {template.header && template.header.type !== 'text' && (
              <div className="photo-pick">
                {(photo || template.header.media) && <img src={mediaUrl(photo || template.header.media!)} alt="Photo in the message" />}
                <Button small icon={Images} onClick={() => picker.current!.click()}>{photo || template.header.media ? 'Change photo' : 'Choose a photo'}</Button>
                <input ref={picker} type="file" accept="image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) uploadFile(file, 'photo').then((f) => setPhoto(f.id), toastError); event.target.value = ''; }} />
              </div>
            )}
            {asked.map((v) => (
              <Field key={v.key} label={v.label} hint={v.example && `For example: ${v.example}`}>
                <Input value={values[v.key] ?? ''} list={v.name === 'code' ? 'codes' : undefined} onChange={(event) => setValues({ ...values, [v.key]: event.target.value })} />
              </Field>
            ))}
            <datalist id="codes">{coupons.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</datalist>
            {!asked.length && <p className="hint">Everything is filled in for you. Each person sees their own name.</p>}
          </section>
          <section className="form">
            <h3 className="step">People</h3>
            <PickAudience audience={audience} onChange={setAudience} offers={template.category === 'MARKETING'} />
            {reach && reach.later > 0 && <p className="hint">Once WhatsApp is connected, this would reach {plural(reach.later, 'real customer')}.</p>}
            {template.category === 'MARKETING' && reach && reach.withoutConsent > 0 && <p className="hint">{plural(reach.withoutConsent, 'customer has', 'customers have')} not agreed to offers, so they are left out. WhatsApp also does not deliver offers to numbers in the United States.</p>}
          </section>
          <section className="form">
            <h3 className="step">Time</h3>
            <Switch label="Send later" checked={later} onChange={setLater} />
            {later && <Field label="Date and time"><Input type="datetime-local" value={when} min={localTime(Date.now())} onChange={(event) => setWhen(event.target.value)} /></Field>}
          </section>
        </div>
        {preview && <Preview message={preview} />}
      </div>
    </Dialog>
  );
}

function PickAudience({ audience, onChange, offers }: { audience: Audience; onChange: (audience: Audience) => void; offers: boolean }) {
  const { data: labels = [] } = useLabels();
  const [q, setQ] = useState('');
  const { data: people } = useContacts({ q: useDebounced(q.trim()), filter: offers ? 'marketing' : 'all', limit: 40 });
  const toggle = (key: 'labels' | 'contacts', id: string) => onChange({ ...audience, [key]: audience[key].includes(id) ? audience[key].filter((x) => x !== id) : [...audience[key], id] });
  return (
    <>
      <Field label="Who gets it?">
        <Select value={audience.type} onChange={(event) => onChange({ ...audience, type: event.target.value as Audience['type'] })}>
          <option value="everyone">{offers ? 'Everyone who agreed to offers' : 'Everyone'}</option>
          <option value="buyers">People who have bought before</option>
          <option value="quiet">Buyers who have not ordered for 60 days</option>
          <option value="labels">People with a label</option>
          <option value="chosen">People I choose</option>
        </Select>
      </Field>
      {audience.type === 'labels' && (labels.length ? (
        <div className="label-picks">
          {labels.map((l) => <button key={l.id} type="button" aria-pressed={audience.labels.includes(l.id)} onClick={() => toggle('labels', l.id)}><LabelTag {...l} /></button>)}
        </div>
      ) : <p className="hint">You have no labels yet. Add them to customers first.</p>)}
      {audience.type === 'chosen' && (
        <div>
          <Input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search customers" aria-label="Search customers" />
          <div className="people-picks">
            {people?.contacts.map((c) => {
              const on = audience.contacts.includes(c.id);
              return <button key={c.id} type="button" className={cx('person-row', on && 'on')} aria-pressed={on} onClick={() => toggle('contacts', c.id)}><Avatar name={c.name} size={32} /><span>{c.name}</span></button>;
            })}
          </div>
          <p className="hint">{count(audience.contacts.length)} chosen</p>
        </div>
      )}
    </>
  );
}
