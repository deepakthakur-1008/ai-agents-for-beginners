import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Camera, ChevronDown, MapPin, Mic, Phone as PhoneIcon, PhoneOff, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PhoneActions } from '../chat/Bubble';
import { Thread } from '../chat/Thread';
import { get, mediaUrl, post, upload } from '../lib/api';
import { BUSINESS_KINDS, type Profile } from '../lib/business';
import { money, seconds, textOn, toMajor } from '../lib/format';
import { useNow, useStored } from '../lib/hooks';
import { useLive } from '../lib/live';
import { recordVoice, uploadFile, type Recorder } from '../lib/media';
import { ring } from '../lib/sound';
import type { Message, Product, Session, Status } from '../lib/types';
import { openVoice, type Voice } from '../lib/voice';
import { Avatar, Button, Field, IconButton, Input, Loading, Menu, Problem, cx, toast, toastError } from '../ui/kit';
import './phone.css';

interface Customer { id: string; name: string; phone: string; you: boolean }
interface Shop { name: string; color: string; profile: Profile; calls: { enabled: boolean; button: boolean; closedUntil: string | null } }
interface ThreadData { contact: { id: string; name: string; blockedByShop: boolean }; shop: Shop; conversationId: string; messages: Message[] }
/** What a link can ask for: a message that is already written, or a call. */
interface Start { text: string; dial: boolean }

const PLACES = [
  { name: 'Home', address: '12 Lake View Road', latitude: 12.9716, longitude: 77.5946 },
  { name: 'Work', address: '88 Hill Road, 2nd floor', latitude: 12.9352, longitude: 77.6245 },
];

const REPLIES = ['Hi', 'Browse products', 'Track my order', 'Talk to a person'];

/**
 * Stands in for a customer's phone in practice mode. Everything it does reaches the app as the same
 * messages Meta would send.
 */
export function Phone({ text = '', dial = false, embedded = false, ringing, onClose }: Partial<Start> & { embedded?: boolean; ringing?: Ringing | null; onClose?: () => void }) {
  const [chosen, setChosen] = useStored<string>('practice-customer', '');
  const [start, setStart] = useState<Start>({ text, dial });
  const line = useLine({ silent: embedded, ringing, onRing: setChosen });
  const customers = useQuery({ queryKey: ['practice-customers'], queryFn: () => get<Customer[]>('/practice/customers') });
  const list = customers.data ?? [];
  const you = list.find((c) => c.id === (line.call?.contactId ?? chosen)) ?? list.find((c) => c.id === chosen) ?? list[0];

  if (customers.isPending) return <div className="phone"><Loading /></div>;
  if (!you) return <div className="phone"><Problem error={customers.error ?? new Error('The practice phone only works in practice mode.')} /></div>;
  return (
    <div className={cx('phone', embedded && 'embedded')}>
      <div className="phone-top">
        <Menu
          align="start"
          trigger={<button type="button" className="phone-you">Your customer: <b>{you.name}</b><ChevronDown aria-hidden /></button>}
          items={list.map((c) => ({ label: c.name, hint: c.you ? 'Start here' : c.phone, checked: c.id === you.id, disabled: Boolean(line.call), onSelect: () => (setStart({ text: '', dial: false }), setChosen(c.id)) }))}
        />
        {onClose && <IconButton label="Close the practice phone" icon={X} onClick={onClose} />}
      </div>
      <Chat key={you.id} id={you.id} start={start} line={line} />
      {line.call && <CallScreen line={line} embedded={embedded} />}
    </div>
  );
}

const visible = (m: Message) => ['in', 'out'].includes(m.direction) && m.status !== 'failed' && m.status !== 'sending';

type SheetKind = 'about' | 'list' | 'location' | 'address' | 'permission' | 'catalog' | 'dial' | 'closed';

function Chat({ id, start, line }: { id: string; start: Start; line: Line }) {
  const client = useQueryClient();
  const key = ['practice-thread', id];
  const { data, error, refetch } = useQuery({ queryKey: key, queryFn: () => get<ThreadData>(`/practice/thread/${id}`), staleTime: Infinity });
  const [sheet, setSheet] = useState<{ kind: SheetKind; message?: Message } | null>(start.dial ? { kind: 'dial' } : null);
  const [draft, setDraft] = useState(start.text);
  const [seen, setSeen] = useState(0);
  const [typing, setTyping] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const messages = data?.messages ?? [];
  const lastOut = messages.findLast((m) => m.direction === 'out');

  const place = (message: Message) =>
    client.setQueryData<ThreadData>(key, (thread) => {
      if (!thread || message.conversationId !== thread.conversationId) return thread;
      const others = thread.messages.filter((m) => m.id !== message.id);
      if (!visible(message)) return others.length === thread.messages.length ? thread : { ...thread, messages: others };
      const at = others.findLastIndex((m) => m.at <= message.at) + 1;
      const same = thread.messages.findIndex((m) => m.id === message.id);
      return { ...thread, messages: same >= 0 ? thread.messages.with(same, message) : others.toSpliced(at, 0, message) };
    });

  useLive(({ type, data: event }) => {
    if (type === 'message.new' || type === 'message.changed') {
      place(event.message);
      if (event.message.direction === 'out' && event.message.conversationId === data?.conversationId) setTyping(false);
    }
    if (type === 'practice.read' && event.contactId === id) {
      setSeen(messages.find((m) => m.wamid === event.wamid)?.at ?? Date.now());
      if (event.typing) {
        setTyping(true);
        clearTimeout(typingTimer.current);
        typingTimer.current = setTimeout(() => setTyping(false), 25_000);
      }
    }
    if (['reconnected', 'mode.changed', 'settings.changed', 'message.removed', 'contact.changed'].includes(type)) void refetch();
  });

  // Opening the chat on the phone marks everything as read, which turns the shop's ticks blue.
  const unread = lastOut && lastOut.status !== 'read' ? lastOut.id : null;
  useEffect(() => {
    if (!unread) return;
    const timer = setTimeout(() => {
      if (!document.hidden) post(`/practice/read/${id}`).catch(() => {});
    }, 900);
    return () => clearTimeout(timer);
  }, [unread, id]);

  const act = (action: Record<string, unknown>) => post(`/practice/act/${id}`, action).catch(toastError);
  const callShop = async (source?: string) => {
    setSheet(null);
    // The shop may have closed since this chat was opened.
    const calls = (await refetch()).data?.shop.calls;
    if (!calls?.enabled) return toast('This shop does not take calls.', 'bad');
    if (calls.closedUntil) return setSheet({ kind: 'closed' });
    return line.start(id, source);
  };
  const actions: PhoneActions = {
    send: (action) => void act(action),
    open: (kind, message) => setSheet({ kind, message }),
    call: (source) => void callShop(source),
  };
  const done = (action?: Record<string, unknown>) => {
    setSheet(null);
    if (action) void act(action);
  };

  if (error) return <Problem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  const { shop } = data;
  const permit = (allowed: boolean, permanent = false) => done({ type: 'call_permission', allowed, permanent, replyTo: sheet!.message!.id });
  const titles: Record<SheetKind, string> = {
    about: 'Business account',
    list: sheet?.message?.content.button || 'Choose', location: 'Send a location', address: 'Delivery address', permission: `Can ${shop.name} call you?`, catalog: 'Products',
    dial: `Call ${shop.name}?`, closed: `${shop.name} is closed`,
  };
  // Someone who has answered has also read what came before.
  const answered = messages.findLast((m) => m.direction === 'out' && m.sentBy?.startsWith('usr'))?.at ?? 0;
  const statusOf = (m: Message): Status => (m.at <= Math.max(seen, answered) ? 'read' : 'delivered');

  return (
    <>
      <header className="phone-head">
        <button type="button" className="phone-name" aria-label={`About ${shop.name}`} onClick={() => setSheet({ kind: 'about' })}>
          <ShopPicture shop={shop} />
          <span><strong>{shop.name}</strong><small>{typing ? 'typing…' : 'Business account'}</small></span>
        </button>
        <IconButton label="See products" icon={ShoppingBag} onClick={() => setSheet({ kind: 'catalog' })} />
        {shop.calls.enabled && shop.calls.button && <IconButton label="Call the shop" icon={PhoneIcon} onClick={() => void callShop()} disabled={Boolean(line.call)} />}
      </header>
      <Thread
        messages={messages}
        side="customer"
        statusOf={statusOf}
        names={{ customer: 'You', shop: shop.name }}
        phone={actions}
        top={<div className="system-line"><span>This is practice. Nothing here reaches a real phone.</span></div>}
      >
        {typing && <div className="typing" aria-label="typing"><i /><i /><i /></div>}
      </Thread>
      {!messages.length && !data.contact.blockedByShop && <div className="phone-start">{REPLIES.map((reply) => <button key={reply} type="button" onClick={() => act({ type: 'text', text: reply })}>{reply}</button>)}</div>}
      {data.contact.blockedByShop
        ? <p className="phone-blocked">The shop blocked this customer. Their messages and calls no longer arrive.</p>
        : <PhoneComposer draft={draft} setDraft={setDraft} act={act} openLocation={() => setSheet({ kind: 'location' })} />}
      {sheet && (
        <Sheet title={titles[sheet.kind]} onClose={() => setSheet(null)}>
          {sheet.kind === 'about' && <AboutSheet shop={shop} />}
          {sheet.kind === 'list' && <ListSheet message={sheet.message!} done={done} />}
          {sheet.kind === 'location' && <LocationSheet done={done} />}
          {sheet.kind === 'address' && <AddressSheet initial={sheet.message!.content.values ?? {}} done={done} />}
          {sheet.kind === 'catalog' && <CatalogSheet done={done} />}
          {sheet.kind === 'permission' && (
            <div className="sheet-buttons">
              <Button kind="primary" onClick={() => permit(true)}>Allow for 7 days</Button>
              <Button onClick={() => permit(true, true)}>Always allow</Button>
              <Button onClick={() => permit(false)}>Do not allow</Button>
            </div>
          )}
          {sheet.kind === 'dial' && <div className="sheet-buttons"><Button kind="primary" icon={PhoneIcon} onClick={() => void callShop('link')}>Call</Button></div>}
          {sheet.kind === 'closed' && (
            <div className="sheet-buttons">
              <p>The shop takes calls again at {shop.calls.closedUntil}.</p>
              <Button onClick={() => setSheet(null)}>Send a message instead</Button>
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}

const ShopPicture = ({ shop }: { shop: Shop }) => (shop.profile.photo
  ? <img className="phone-shop" src={mediaUrl(shop.profile.photo)} alt="" />
  : <span className="phone-shop" style={{ background: shop.color, color: textOn(shop.color) }} aria-hidden>{[...shop.name][0]}</span>);

/** The business profile, as it looks to a customer who taps the shop's name. */
function AboutSheet({ shop }: { shop: Shop }) {
  const { about, description, address, email, websites, vertical } = shop.profile;
  const kind = BUSINESS_KINDS.find(([id]) => id === vertical)?.[1];
  const lines = [about, description, address, email, ...(websites ?? [])].filter(Boolean);
  return (
    <div className="about-shop">
      <ShopPicture shop={shop} />
      <strong>{shop.name}</strong>
      {kind && <small>{kind}</small>}
      {lines.length ? lines.map((line) => <p key={line}>{line}</p>) : <p className="muted">Nothing here yet. The shop fills this in under Settings, Business profile.</p>}
    </div>
  );
}

// ---- Writing

function PhoneComposer({ draft, setDraft, act, openLocation }: { draft: string; setDraft: (text: string) => void; act: (action: Record<string, unknown>) => Promise<unknown>; openLocation: () => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [recorder, setRecorder] = useState<Recorder | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim()) return;
    void act({ type: 'text', text: draft.trim() });
    setDraft('');
  };
  const sendFile = async (work: () => Promise<{ id: string }>, extra = {}) => {
    setBusy(true);
    try {
      const { id: media } = await work();
      await act({ type: 'file', media, ...extra });
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  if (recorder) {
    return (
      <div className="phone-write">
        <IconButton label="Throw away" icon={Trash2} onClick={() => { recorder.cancel(); setRecorder(null); }} />
        <span className="recording"><i />Recording</span>
        <IconButton label="Send voice message" icon={ArrowUp} className="send" onClick={async () => {
          const sound = await recorder.stop();
          setRecorder(null);
          await sendFile(() => upload(sound, { purpose: 'voice', filename: 'voice.ogg' }), { voice: true });
        }} />
      </div>
    );
  }
  return (
    <form className="phone-write" onSubmit={submit}>
      <Menu
        align="start"
        trigger={<IconButton label="Add a photo or location" icon={Plus} disabled={busy} />}
        items={[{ label: 'Photo or file', icon: Camera, onSelect: () => picker.current!.click() }, { label: 'Location', icon: MapPin, onSelect: openLocation }]}
      />
      <input
        ref={picker} type="file" hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void sendFile(() => uploadFile(file));
        }}
      />
      <input className="input" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Message as the customer" aria-label="Message as the customer" autoComplete="off" />
      {draft.trim() ? <IconButton label="Send" icon={ArrowUp} className="send" type="submit" /> : <IconButton label="Record a voice message" icon={Mic} onClick={() => recordVoice().then(setRecorder, toastError)} />}
    </form>
  );
}

// ---- Panels that slide up inside the phone

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('.sheet-body button, .sheet-body input')?.focus();
  }, []);
  return (
    <div className="sheet-back" onMouseDown={(event) => event.target === event.currentTarget && onClose()} onKeyDown={(event) => event.key === 'Escape' && onClose()}>
      <div ref={box} className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <header><h3>{title}</h3><IconButton label="Close" icon={X} onClick={onClose} /></header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

type Done = (action?: Record<string, unknown>) => void;

const ListSheet = ({ message, done }: { message: Message; done: Done }) => (
  <ul className="sheet-list">
    {message.content.sections?.map((section, index) => (
      <li key={index}>
        {section.title && <h4>{section.title}</h4>}
        {section.rows?.map((row) => (
          <button key={row.id} type="button" onClick={() => done({ type: 'row', id: row.id, title: row.title, description: row.description, replyTo: message.id })}>
            <span>{row.title}</span>{row.description && <small>{row.description}</small>}
          </button>
        ))}
      </li>
    ))}
  </ul>
);

const LocationSheet = ({ done }: { done: Done }) => (
  <ul className="sheet-list">
    <li>
      {PLACES.map((spot) => (
        <button key={spot.name} type="button" onClick={() => done({ type: 'location', ...spot })}><span>{spot.name}</span><small>{spot.address}</small></button>
      ))}
    </li>
  </ul>
);

const ADDRESS_FIELDS = [
  ['name', 'Name', true], ['phone_number', 'Phone number', true], ['house_number', 'House or flat number', false], ['building_name', 'Building', false],
  ['address', 'Street and area', true], ['city', 'City', true], ['state', 'State', true], ['in_pin_code', 'PIN code', true],
] as const;

function AddressSheet({ initial, done }: { initial: Record<string, string>; done: Done }) {
  const [values, setValues] = useState<Record<string, string>>({ house_number: '4', address: '12 Lake View Road', city: 'Bengaluru', state: 'Karnataka', in_pin_code: '560001', ...initial });
  const missing = ADDRESS_FIELDS.some(([key, , needed]) => needed && !values[key]?.trim());
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!missing) done({ type: 'address', values: Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())) });
      }}
    >
      {ADDRESS_FIELDS.map(([key, label, needed]) => (
        <Field key={key} label={label} optional={!needed}><Input value={values[key] ?? ''} onChange={(event) => setValues({ ...values, [key]: event.target.value })} /></Field>
      ))}
      <Button kind="primary" type="submit" disabled={missing}>Send address</Button>
    </form>
  );
}

/** The cart built into WhatsApp, for shops that connect a Meta catalog. */
function CatalogSheet({ done }: { done: Done }) {
  const { data } = useQuery({ queryKey: ['practice-catalog'], queryFn: () => get<Product[]>('/shop/products') });
  const shop = useQuery({ queryKey: ['practice-shop'], queryFn: () => get<{ currency: string }>('/shop') });
  const [cart, setCart] = useState<Record<string, number>>({});
  if (!data || !shop.data) return <Loading />;
  const { currency } = shop.data;
  const count = Object.values(cart).reduce((sum, n) => sum + n, 0);
  return (
    <>
      <ul className="sheet-products">
        {data.map((p) => (
          <li key={p.id}>
            {p.image && <img src={mediaUrl(p.image)} alt="" />}
            <span><strong>{p.name}</strong><small>{money(p.price, currency)}</small></span>
            <Button small onClick={() => setCart({ ...cart, [p.sku]: (cart[p.sku] ?? 0) + 1 })}>{cart[p.sku] ? `${cart[p.sku]} added` : 'Add'}</Button>
          </li>
        ))}
      </ul>
      {count > 0 && (
        <div className="sheet-buttons stick">
          <Button
            kind="primary"
            onClick={() => done({ type: 'order', text: '', items: data.filter((p) => cart[p.sku]).map((p) => ({ sku: p.sku, quantity: cart[p.sku], price: toMajor(p.price, currency), currency })) })}
          >
            Send cart to the shop ({count})
          </Button>
        </div>
      )}
    </>
  );
}

// ---- Calls

/** A call from the shop that was already ringing when the phone appeared. */
export interface Ringing { callId: string; contactId: string; offer: string }

interface PhoneCall { id: string | null; contactId: string; stage: 'incoming' | 'calling' | 'joining' | 'talking'; offer?: string; since?: number }
type Line = ReturnType<typeof useLine>;

/** The call on the practice phone. `silent` is for when the shop's side of the call is on the same device. */
function useLine({ silent, ringing, onRing }: { silent: boolean; ringing?: Ringing | null; onRing: (contactId: string) => void }) {
  const [call, setCall] = useState<PhoneCall | null>(ringing ? { id: ringing.callId, contactId: ringing.contactId, offer: ringing.offer, stage: 'incoming' } : null);
  const voice = useRef<Voice | null>(null);
  const latest = useRef(call);
  const show = (next: PhoneCall | null) => {
    latest.current = next;
    setCall(next);
  };
  const stop = () => {
    voice.current?.close();
    voice.current = null;
    show(null);
  };
  const send = (contactId: string, body: Record<string, unknown>) => post<{ callId: string }>(`/practice/call/${contactId}`, body);
  const hangUp = () => {
    const now = latest.current;
    if (now?.id) send(now.contactId, { action: 'hang-up', callId: now.id }).catch(() => {});
    stop();
  };

  useLive(({ type, data }) => {
    if (type !== 'practice.call') return;
    const now = latest.current;
    if (data.action === 'connect' && !now) {
      onRing(data.contactId);
      show({ id: data.callId, contactId: data.contactId, offer: data.session.sdp, stage: 'incoming' });
    }
    if (!now || data.callId !== now.id) return;
    if (data.action === 'accept' && now.stage === 'calling') {
      voice.current?.accept(data.session.sdp).catch(toastError);
      show({ ...now, stage: 'talking', since: Date.now() });
    }
    if (data.action === 'taken' && now.stage === 'incoming') stop();
    if (['reject', 'terminate'].includes(data.action)) stop();
  });

  // Putting the phone away ends a call. One that is still ringing keeps ringing.
  useEffect(() => () => {
    if (latest.current && latest.current.stage !== 'incoming') hangUp();
  }, []);

  return {
    call,
    hangUp,
    async start(contactId: string, source?: string) {
      if (latest.current) return;
      const calling: PhoneCall = { id: null, contactId, stage: 'calling' };
      const stillWanted = () => latest.current === calling;
      show(calling);
      try {
        const own = await openVoice({ silent, onLost: hangUp });
        if (!stillWanted()) return own.close();
        voice.current = own;
        const { callId } = await send(contactId, { action: 'ring', source, session: { sdp_type: 'offer', sdp: await own.offer() } });
        if (stillWanted()) show({ ...calling, id: callId });
        else void send(contactId, { action: 'hang-up', callId }).catch(() => {});
      } catch (error) {
        if (!stillWanted()) return;
        stop();
        toastError(error);
      }
    },
    async pickUp() {
      const ringing = latest.current!;
      const joining: PhoneCall = { ...ringing, stage: 'joining' };
      show(joining);
      try {
        const own = await openVoice({ silent, onLost: hangUp });
        if (latest.current !== joining) return own.close();
        voice.current = own;
        const sdp = await own.answer(ringing.offer!);
        await send(ringing.contactId, { action: 'pick-up', callId: ringing.id, session: { sdp_type: 'answer', sdp } });
        if (latest.current === joining) show({ ...joining, stage: 'talking', since: Date.now() });
      } catch (error) {
        if (latest.current !== joining) return;
        voice.current?.close();
        voice.current = null;
        show(ringing);
        toastError(error);
      }
    },
  };
}

function CallScreen({ line, embedded }: { line: Line; embedded: boolean }) {
  const { data } = useQuery({ queryKey: ['session'], queryFn: () => get<Session>('/session') });
  const now = useNow(1000);
  const { stage, since } = line.call!;
  const name = data?.store.name ?? '';
  const incoming = stage === 'incoming';
  useEffect(() => (incoming && !embedded ? ring() : undefined), [incoming, embedded]);
  return (
    <div className="phone-call" role="dialog" aria-label={`Call with ${name}`}>
      <Avatar name={name} size={72} />
      <strong>{name}</strong>
      <span role="status">{incoming ? 'is calling you' : stage === 'calling' ? 'Calling…' : since ? seconds(Math.max(0, now - since) / 1000) : 'Connecting…'}</span>
      {embedded && stage === 'talking' && <small>The sound is off, because both ends of this call are on one device.</small>}
      <div>
        <button type="button" className="hang-up" onClick={line.hangUp} aria-label={incoming ? 'Decline' : 'Hang up'}><PhoneOff aria-hidden /></button>
        {incoming && <button type="button" className="pick-up" onClick={() => void line.pickUp()} aria-label="Answer"><PhoneIcon aria-hidden /></button>}
      </div>
    </div>
  );
}
