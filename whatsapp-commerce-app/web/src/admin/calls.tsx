import { CircleDot, CircleStop, Mic, MicOff, Phone, PhoneCall, PhoneOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { get, mediaUrl, post } from '../lib/api';
import { firstName, moment, seconds } from '../lib/format';
import { useNow, useStored } from '../lib/hooks';
import { useLive } from '../lib/live';
import { collect, sendLeftovers } from '../lib/recordings';
import { chime, ring, ringback } from '../lib/sound';
import type { Call } from '../lib/types';
import { openVoice, type CallRecorder, type Voice } from '../lib/voice';
import { Avatar, Button, Dialog, Field, IconButton, Loading, OnTop, Problem, TextArea, cx, toast, toastError, useAction } from '../ui/kit';
import { useCalling, useCallsNow, useMe, useSettings } from './data';

interface Target { chatId: string; name: string }

/** Opens the call window for a customer. It also explains what to do when they have not allowed calls yet. */
export const callCustomer = (chatId: string, name: string) => window.dispatchEvent(new CustomEvent<Target>('call-customer', { detail: { chatId, name } }));

const isOver = (call: Call) => !['ringing', 'active'].includes(call.status);
const ENDINGS: Partial<Record<Call['status'], string>> = { missed: 'No answer', declined: 'They declined the call', failed: 'The call did not connect' };

/** News about a call can overtake the answer to our own request, so this keeps the one that is further along. */
const progress = (call: Call) => (isOver(call) ? 8 : call.status === 'active' ? 4 : 0) + (call.rings ? 2 : 0) + (call.session ? 1 : 0);
const furthest = (a: Call, b?: Call) => (b && progress(b) > progress(a) ? b : a);

interface Mine extends Target { call: Call | null }

/** The call this browser is on. */
function useLine() {
  const [mine, setMine] = useState<Mine | null>(null);
  const [muted, setMuted] = useState(false);
  const [recording, setRecording] = useState(false);
  const announcement = useSettings().data?.calls.recording.announcement;
  const tape = useRef<{ recorder: CallRecorder; sound: ReturnType<typeof collect> } | null>(null);
  const wanted = useRef(false); // recording was started and not stopped again
  const voice = useRef<Voice | null>(null);
  const current = useRef<Mine | null>(null);
  const joined = useRef(false); // their half of the connection has been used
  const news = useRef<Map<string, Call> | null>(null); // what we hear while we are still connecting
  current.current = mine;

  const want = (on: boolean) => {
    wanted.current = on;
    setRecording(on);
  };
  const stop = () => {
    if (tape.current) void keep(tape.current);
    tape.current = null;
    want(false);
    voice.current?.close();
    voice.current = null;
    news.current = null;
    joined.current = false;
    current.current = null;
    setMine(null);
    setMuted(false);
  };

  const take = (call: Call) => {
    if (isOver(call)) {
      stop();
      const word = ENDINGS[call.status];
      return word ? toast(word, 'bad') : undefined;
    }
    if (call.direction === 'out' && call.session && !joined.current) {
      joined.current = true;
      voice.current?.accept(call.session.sdp).catch(toastError);
    }
    return setMine((now) => now && { ...now, call });
  };

  const end = (id?: string) => id && void post(`/calls/${id}/end`).catch(() => {});

  /** Records the call, or goes on after a pause. The customer hears it, and the server tells them in the chat. */
  const record = async () => {
    const own = voice.current;
    const { call, name } = current.current ?? {};
    if (!own || !call) return;
    want(true);
    try {
      await post(`/calls/${call.id}/record`);
    } catch (error) {
      if (voice.current === own) want(false);
      return toastError(error);
    }
    if (voice.current !== own || !wanted.current) return;
    if (tape.current) tape.current.recorder.resume();
    else {
      const sound = collect(call.id);
      tape.current = { sound, recorder: own.record(announcement ? mediaUrl(announcement) : null, sound.add) };
    }
    if (!announcement) toast(`${firstName(name!)} hears two beeps. Please also say that you record the call.`);
  };
  const pause = () => {
    tape.current?.recorder.pause();
    want(false);
  };

  /** Opens the microphone, then makes or answers the call. Hanging up in the meantime stops it at any point. */
  const begin = async (who: Mine, join: (own: Voice) => Promise<Call>) => {
    end(current.current?.call?.id);
    stop();
    current.current = who;
    setMine(who);
    const waiting = new Map<string, Call>();
    news.current = waiting;
    const stillWanted = () => news.current === waiting;
    let own: Voice | null = null;
    try {
      own = await openVoice({
        onLost() {
          if (voice.current !== own) return;
          end(current.current?.call?.id);
          stop();
          toast('The connection was lost.', 'bad');
        },
      });
      if (!stillWanted()) return own.close();
      voice.current = own;
      const call = await join(own);
      if (!stillWanted()) return end(call.id);
      news.current = null;
      take(furthest(call, waiting.get(call.id)));
    } catch (error) {
      if (voice.current !== own) own?.close();
      if (!stillWanted()) return;
      stop();
      toastError(error);
    }
  };

  useLive(({ type, data }) => {
    const call = data.call as Call | undefined;
    if (type === 'call.changed' && call) {
      if (news.current) news.current.set(call.id, call);
      else if (current.current?.call?.id === call.id) take(call);
    }
    // While the connection to the server was down, the call may have ended.
    const id = !news.current && current.current?.call?.id;
    if (type === 'reconnected' && id) {
      get<Call[]>('/calls/now').then((list) => current.current?.call?.id === id && !list.some((other) => other.id === id) && stop(), () => {});
    }
  });

  useEffect(() => () => voice.current?.close(), []);

  // When every call is recorded and WhatsApp does not do it, this browser starts as soon as they talk.
  const automatic = mine?.call?.status === 'active' && mine.call.records === 'auto';
  useEffect(() => {
    if (automatic && !tape.current) void record();
  }, [automatic]);

  const ringing = mine?.call?.direction === 'out' && mine.call.status === 'ringing' && mine.call.rings;
  useEffect(() => (ringing ? ringback() : undefined), [ringing]);

  // Closing the page would leave the customer talking to nobody.
  const busy = Boolean(mine);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const leave = () => {
      const id = current.current?.call?.id;
      if (id) void fetch(`/api/calls/${id}/end`, { method: 'POST', keepalive: true });
    };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('pagehide', leave);
    };
  }, [busy]);

  return {
    mine,
    muted,
    recording,
    record: () => (recording ? pause() : void record()),
    start: ({ chatId, name }: Target) =>
      begin({ chatId, name, call: null }, async (own) => post<Call>(`/conversations/${chatId}/call`, { sdp: await own.offer() })),
    answer: (call: Call) =>
      begin({ chatId: call.conversationId, name: call.contact.name, call }, async (own) => post<Call>(`/calls/${call.id}/answer`, { sdp: await own.answer(call.session!.sdp) })),
    hangUp() {
      end(mine?.call?.id);
      stop();
    },
    mute() {
      voice.current?.mute(!muted);
      setMuted(!muted);
    },
  };
}

/** Sends a finished recording to the server. The person can go on working in the meantime. */
async function keep({ recorder, sound }: { recorder: CallRecorder; sound: ReturnType<typeof collect> }) {
  await recorder.finish();
  try {
    if ((await sound.deliver()) === 'saved') toast('Recording saved');
    else toast('The recording waits in this browser until the connection is back.', 'bad');
  } catch (error) {
    toastError(error);
  }
}

/** Rings when a customer calls, and shows the call you are on. It sits above every screen. */
export function CallCenter() {
  const { data: now = [] } = useCallsNow();
  const [sound] = useStored('sound', true);
  const [target, setTarget] = useState<Target | null>(null);
  const [turnedAway, setTurnedAway] = useState<string[]>([]);
  const line = useLine();
  const { mine } = line;
  const incoming = now.filter((call) => call.direction === 'in' && call.status === 'ringing' && call.session && call.id !== mine?.call?.id && !turnedAway.includes(call.id));
  const first = incoming[0]?.id;
  const talking = Boolean(mine);

  // A recording from before the browser was closed, or the connection was lost.
  useEffect(() => void sendLeftovers(), []);
  useLive(({ type }) => type === 'reconnected' && void sendLeftovers());

  useEffect(() => {
    if (!first || !sound) return undefined;
    return talking ? chime() : ring();
  }, [first, sound, talking]);

  useEffect(() => {
    const open = (event: Event) => setTarget((event as CustomEvent<Target>).detail);
    window.addEventListener('call-customer', open);
    return () => window.removeEventListener('call-customer', open);
  }, []);

  const decline = (call: Call) => {
    setTurnedAway((list) => [...list, call.id]);
    post(`/calls/${call.id}/end`).catch(toastError);
  };
  return (
    <>
      {target && <CallDialog {...target} onClose={() => setTarget(null)} onCall={() => (setTarget(null), void line.start(target))} />}
      {(mine || incoming.length > 0) && (
        <OnTop className="call-stack">
          {mine && (
            <Card name={mine.name} chatId={mine.chatId} status={<Status call={mine.call} recording={line.recording} />}>
              {mine.call?.status === 'active' && ['auto', 'button'].includes(mine.call.records ?? '') && (
                <IconButton label={line.recording ? 'Stop recording' : 'Record this call'} icon={line.recording ? CircleStop : CircleDot} active={line.recording} onClick={line.record} />
              )}
              <IconButton label={line.muted ? 'Turn your microphone on' : 'Mute'} icon={line.muted ? MicOff : Mic} active={line.muted} onClick={line.mute} />
              <button type="button" className="round red" aria-label="Hang up" title="Hang up" onClick={line.hangUp}><PhoneOff aria-hidden /></button>
            </Card>
          )}
          {incoming.map((call) => (
            <Card key={call.id} name={call.contact.name} chatId={call.conversationId} status={<>{talking ? 'is calling too' : 'is calling on WhatsApp'}{call.source && <> · {call.source}</>}</>} urgent>
              <button type="button" className="round red" aria-label={`Decline the call from ${call.contact.name}`} title="Decline" onClick={() => decline(call)}><PhoneOff aria-hidden /></button>
              <button
                type="button" className="round green" title={talking ? 'End this call and answer' : 'Answer'}
                aria-label={talking ? `End this call and answer ${call.contact.name}` : `Answer ${call.contact.name}`}
                onClick={() => void line.answer(call)}
              >
                <Phone aria-hidden />
              </button>
            </Card>
          ))}
        </OnTop>
      )}
    </>
  );
}

function Card({ name, chatId, status, urgent, children }: { name: string; chatId: string; status: React.ReactNode; urgent?: boolean; children: React.ReactNode }) {
  const [, go] = useLocation();
  return (
    <section className={cx('call-card', urgent && 'urgent')} aria-label={urgent ? `${name} is calling` : `Call with ${name}`}>
      <button type="button" className="call-who" onClick={() => go(`/chats/${chatId}`)} title="Open the chat">
        <Avatar name={name} size={46} />
        <span><strong>{name}</strong><small role={urgent ? 'alert' : undefined}>{status}</small></span>
      </button>
      <div>{children}</div>
    </section>
  );
}

function Status({ call, recording }: { call: Call | null; recording: boolean }) {
  const now = useNow(1000);
  if (call?.status === 'active' && call.connectedAt) {
    return <>{seconds(Math.max(0, now - call.connectedAt) / 1000)}{(recording || call.records === 'whatsapp') && <span className="on-tape"><i />{recording ? 'Recording' : 'WhatsApp records'}</span>}</>;
  }
  if (!call || call.direction === 'in') return 'Connecting…';
  return call.rings ? 'Ringing…' : 'Calling…';
}

// ---- Before a call

function CallDialog({ chatId, name, onCall, onClose }: Target & { onCall: () => void; onClose: () => void }) {
  const { owner } = useMe();
  const { data, error, refetch } = useCalling(chatId);
  const [text, setText] = useState('May we call you about your order?');
  const first = firstName(name);
  const [askThem, asking] = useAction(async () => {
    await post(`/conversations/${chatId}/ask-call`, { text });
    onClose();
  }, `Sent. You can call as soon as ${first} agrees.`);
  const [sendButton, sending] = useAction(async () => {
    await post(`/conversations/${chatId}/messages`, { message: { type: 'call_button', text: 'Would you like to talk? Tap below to call us on WhatsApp. It is free.', label: 'Call now' } });
    onClose();
  }, `Sent. ${first} can call you with one tap.`);

  const body = () => {
    if (error && !data) return <Problem error={error} retry={() => void refetch()} />;
    if (!data) return <Loading />;
    const { on, problem, allowed, permanent, until, unanswered, canAsk, askedAt, askAgainAt, how } = data;
    if (problem === 'blocked') return <p>You blocked {first}. Unblock them in the chat to call.</p>;
    if (problem === 'practice') return <p>{first} is a practice customer. Now that WhatsApp is connected, calls go to real people only.</p>;
    if (problem === 'offline') return <p>WhatsApp is not connected yet, so calls from this app cannot reach {first}. You can call from your own phone.</p>;
    if (!on) return <p>Calls on WhatsApp are switched off. {owner && <Link href="/settings/calls" onClick={onClose}>Switch them on</Link>}</p>;
    if (allowed) {
      return (
        <>
          <p>{permanent ? `${first} always allows you to call.` : until ? `${first} allows you to call until ${moment(until)}.` : `${first} allows you to call.`}</p>
          {unanswered > 1 && <p className="warning">Your last {unanswered} calls were not picked up. After 4 in a row, WhatsApp takes the permission back. It may help to write first.</p>}
        </>
      );
    }
    if (!canAsk) {
      return (
        <>
          <p>{askedAt ? `There is no yes from ${first} yet. You last asked ${moment(askedAt)}.` : `${first} has not allowed you to call.`} WhatsApp allows one request a day and two in a week{askAgainAt ? `, so you can ask again ${moment(askAgainAt)}` : ''}.</p>
          {how === 'question' && <p>In the meantime, you can send a button that lets {first} call you.</p>}
        </>
      );
    }
    const rule = `WhatsApp only lets a business call people who said yes. ${first} can allow it for 7 days or for always.`;
    if (how === 'question') return <><p>{rule}</p><Field label="Your question"><TextArea value={text} onChange={(event) => setText(event.target.value)} max={1024} /></Field></>;
    if (how === 'template') return <p>{rule} They last wrote more than 24 hours ago, so the question goes out as the approved template “Call permission”.</p>;
    return (
      <p>
        {rule} They last wrote more than 24 hours ago, so WhatsApp only takes an approved question. Send the template “Call permission” for approval once, and you can ask anyone.{' '}
        <Link href="/marketing/templates" onClick={onClose}>Go to templates</Link>
      </p>
    );
  };

  const ready = data?.on && !data.problem;
  const canAskNow = ready && !data.allowed && data.canAsk && data.how;
  const canInvite = ready && !data.allowed && data.how === 'question';
  return (
    <Dialog
      title={`Call ${name}`}
      size="small"
      onClose={onClose}
      onSubmit={canAskNow ? askThem : undefined}
      footer={data && (
        <>
          {data.phone && !(ready && data.allowed) && <a className={cx('btn', data.problem === 'offline' && 'primary')} href={`tel:${data.phone.replace(/[^+\d]/g, '')}`}><Phone aria-hidden /><span>{data.phone}</span></a>}
          {canInvite && <Button icon={PhoneCall} busy={sending} onClick={sendButton}>Let them call you</Button>}
          {canAskNow && <Button kind="primary" type="submit" busy={asking}>Send the question</Button>}
          {ready && data.allowed && <Button kind="primary" icon={Phone} autoFocus onClick={onCall}>Call on WhatsApp</Button>}
        </>
      )}
    >
      <div className="form tight">{body()}</div>
    </Dialog>
  );
}
