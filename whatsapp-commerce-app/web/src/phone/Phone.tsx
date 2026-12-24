import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Camera, ChevronDown, MapPin, Mic, Phone as PhoneIcon, PhoneOff, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PhoneActions } from '../chat/Bubble';
import { Thread } from '../chat/Thread';
import { get, mediaUrl, post, upload } from '../lib/api';
import { money, seconds, toMajor } from '../lib/format';
import { useNow, useStored } from '../lib/hooks';
import { useLive } from '../lib/live';
import { recordVoice, uploadFile, type Recorder } from '../lib/media';
import { ring } from '../lib/sound';
import type { Message, Product, Status } from '../lib/types';
import { openVoice, type Voice } from '../lib/voice';
import { Avatar, Button, Field, IconButton, Input, Loading, Menu, Problem, cx, toastError } from '../ui/kit';
import './phone.css';

interface Customer { id: string; name: string; phone: string; you: boolean }
interface ThreadData { contact: { id: string; name: string; blockedByShop: boolean }; shop: { name: string; color: string; about: string }; conversationId: string; messages: Message[] }

const PLACES = [
  { name: 'Home', address: '12 Lake View Road', latitude: 12.9716, longitude: 77.5946 },
  { name: 'Work', address: '88 Hill Road, 2nd floor', latitude: 12.9352, longitude: 77.6245 },
];

const REPLIES = ['Hi', 'Browse products', 'Track my order', 'Talk to a person'];

/**
 * Stands in for a customer's phone in practice mode. Everything it does reaches the app as the same
 * messages Meta would send.
 */
export function Phone({ contactId, text = '', embedded = false, onClose }: { contactId?: string; text?: string; embedded?: boolean; onClose?: () => void }) {
  const [chosen, setChosen] = useStored<string>('practice-customer', '');
  const customers = useQuery({ queryKey: ['practice-customers'], queryFn: () => get<Customer[]>('/practice/customers') });
  const list = customers.data ?? [];
  const you = list.find((c) => c.id === (contactId ?? chosen)) ?? list[0];

  if (customers.isPending) return <div className="phone"><Loading /></div>;
  if (!you) return <div className="phone"><Problem error={customers.error ?? new Error('The practice phone only works in practice mode.')} /></div>;
  return (
    <div className={cx('phone', embedded && 'embedded')}>
      <div className="phone-top">
        <Menu
          align="start"
          trigger={<button type="button" className="phone-you">Your customer: <b>{you.name}</b><ChevronDown aria-hidden /></button>}
          items={list.map((c) => ({ label: c.name, hint: c.you ? 'Start here' : c.phone, checked: c.id === you.id, onSelect: () => setChosen(c.id) }))}
        />
        {onClose && <IconButton label="Close the practice phone" icon={X} onClick={onClose} />}
      </div>
      <Chat key={you.id} id={you.id} text={text} embedded={embedded} />
    </div>
  );
}

const visible = (m: Message) => ['in', 'out'].includes(m.direction) && m.status !== 'failed' && m.status !== 'sending';

function Chat({ id, text, embedded }: { id: string; text: string; embedded: boolean }) {
  const client = useQueryClient();
  const key = ['practice-thread', id];
  const { data, error, refetch } = useQuery({ queryKey: key, queryFn: () => get<ThreadData>(`/practice/thread/${id}`), staleTime: Infinity });
  const [sheet, setSheet] = useState<{ kind: 'list' | 'location' | 'address' | 'call' | 'catalog'; message?: Message } | null>(null);
  const [draft, setDraft] = useState(text);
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
    if (['reconnected', 'mode.changed', 'message.removed'].includes(type)) void refetch();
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
  const actions: PhoneActions = {
    send: (action) => void act(action),
    open: (kind, message) => setSheet({ kind, message }),
  };
  const done = (action?: Record<string, unknown>) => {
    setSheet(null);
    if (action) void act(action);
  };

  if (error) return <Problem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  const { shop } = data;
  // Someone who has answered has also read what came before.
  const answered = messages.findLast((m) => m.direction === 'out' && m.sentBy?.startsWith('usr'))?.at ?? 0;
  const statusOf = (m: Message): Status => (m.at <= Math.max(seen, answered) ? 'read' : 'delivered');

  return (
    <>
      <header className="phone-head">
        <span className="phone-shop" style={{ background: shop.color }} aria-hidden>{[...shop.name][0]}</span>
        <div><strong>{shop.name}</strong><small>{typing ? 'typing…' : 'Business account'}</small></div>
        <IconButton label="See products" icon={ShoppingBag} onClick={() => setSheet({ kind: 'catalog' })} />
        <PracticeCall contactId={id} embedded={embedded} shopName={shop.name} />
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
      {!messages.length && <div className="phone-start">{REPLIES.map((reply) => <button key={reply} type="button" onClick={() => act({ type: 'text', text: reply })}>{reply}</button>)}</div>}
      <PhoneComposer draft={draft} setDraft={setDraft} act={act} openLocation={() => setSheet({ kind: 'location' })} />
      {sheet && (
        <Sheet title={{ list: sheet.message?.content.button || 'Choose', location: 'Send a location', address: 'Delivery address', call: `Can ${shop.name} call you?`, catalog: 'Products' }[sheet.kind]} onClose={() => setSheet(null)}>
          {sheet.kind === 'list' && <ListSheet message={sheet.message!} done={done} />}
          {sheet.kind === 'location' && <LocationSheet done={done} />}
          {sheet.kind === 'address' && <AddressSheet initial={sheet.message!.content.values ?? {}} done={done} />}
          {sheet.kind === 'catalog' && <CatalogSheet done={done} />}
          {sheet.kind === 'call' && (
            <div className="sheet-buttons">
              <Button kind="primary" onClick={() => done({ type: 'call_permission', allowed: true, replyTo: sheet.message!.id })}>Allow calls for 7 days</Button>
              <Button onClick={() => done({ type: 'call_permission', allowed: false, replyTo: sheet.message!.id })}>Do not allow</Button>
            </div>
          )}
        </Sheet>
      )}
    </>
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

interface CallState { id: string | null; stage: 'incoming' | 'calling' | 'talking'; offer?: string; since?: number }

function PracticeCall({ contactId, embedded, shopName }: { contactId: string; embedded: boolean; shopName: string }) {
  const [call, setCall] = useState<CallState | null>(null);
  const voice = useRef<Voice | null>(null);
  const now = useNow(1000);
  const stop = () => {
    voice.current?.close();
    voice.current = null;
    setCall(null);
  };
  useEffect(() => () => voice.current?.close(), []);
  useEffect(() => (call?.stage === 'incoming' && !embedded ? ring() : undefined), [call?.stage, embedded]);

  useLive(({ type, data }) => {
    if (type !== 'practice.call') return;
    if (data.action === 'connect' && data.contactId === contactId) setCall({ id: data.callId, stage: 'incoming', offer: data.session?.sdp });
    if (!call || data.callId !== call.id) return;
    if (data.action === 'accept' && call.stage === 'calling') {
      voice.current?.accept(data.session.sdp).catch(toastError);
      setCall({ ...call, stage: 'talking', since: Date.now() });
    }
    if (['reject', 'terminate'].includes(data.action)) stop();
  });

  const send = (body: Record<string, unknown>) => post<{ callId: string }>(`/practice/call/${contactId}`, body);
  const start = async () => {
    try {
      voice.current = await openVoice({ silent: embedded, onLost: stop });
      setCall({ id: null, stage: 'calling' });
      const { callId } = await send({ event: 'connect', direction: 'USER_INITIATED', session: { sdp_type: 'offer', sdp: await voice.current.offer() } });
      setCall((c) => c && { ...c, id: callId });
    } catch (error) {
      stop();
      toastError(error);
    }
  };
  const pickUp = async () => {
    try {
      voice.current = await openVoice({ silent: embedded, onLost: stop });
      const sdp = await voice.current.answer(call!.offer!);
      await send({ callId: call!.id, event: 'connect', direction: 'BUSINESS_INITIATED', session: { sdp_type: 'answer', sdp } });
      setCall({ ...call!, stage: 'talking', since: Date.now() });
    } catch (error) {
      stop();
      toastError(error);
    }
  };
  const hangUp = () => {
    if (call?.id) {
      const duration = call.since ? Math.round((Date.now() - call.since) / 1000) : 0;
      send({ callId: call.id, event: 'terminate', direction: 'USER_INITIATED', status: call.since ? 'COMPLETED' : 'FAILED', duration }).catch(() => {});
    }
    stop();
  };
  return (
    <>
      <IconButton label="Call the shop" icon={PhoneIcon} onClick={start} disabled={Boolean(call)} />
      {call && (
        <div className="phone-call" role="dialog" aria-label="Call">
          <Avatar name={shopName} size={72} />
          <strong>{shopName}</strong>
          <span>{call.stage === 'incoming' ? 'is calling you' : call.stage === 'calling' ? 'Calling…' : seconds(Math.max(0, now - call.since!) / 1000)}</span>
          {embedded && call.stage === 'talking' && <small>The sound is off, because both ends of this call are on one device.</small>}
          <div>
            <button type="button" className="hang-up" onClick={hangUp} aria-label={call.stage === 'incoming' ? 'Decline' : 'Hang up'}><PhoneOff aria-hidden /></button>
            {call.stage === 'incoming' && <button type="button" className="pick-up" onClick={pickUp} aria-label="Answer"><PhoneIcon aria-hidden /></button>}
          </div>
        </div>
      )}
    </>
  );
}
