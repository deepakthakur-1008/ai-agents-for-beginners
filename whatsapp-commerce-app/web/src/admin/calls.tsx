import { Mic, MicOff, Phone, PhoneOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { post } from '../lib/api';
import { firstName, seconds } from '../lib/format';
import { useNow } from '../lib/hooks';
import { useLive } from '../lib/live';
import { ring } from '../lib/sound';
import type { Call, ConversationDetails } from '../lib/types';
import { openVoice, type Voice } from '../lib/voice';
import { Avatar, IconButton, ask, toast, toastError } from '../ui/kit';
import { useCalls } from './data';

/** Calls a customer, or asks for their permission first. */
export async function startCall(chat: ConversationDetails) {
  const { contact } = chat;
  if (contact.canCall) return void window.dispatchEvent(new CustomEvent('call-customer', { detail: chat }));
  const open = (chat.windowEndsAt ?? 0) > Date.now();
  const yes = await ask({
    title: `Ask ${firstName(contact.name)} if you may call?`,
    text: open
      ? 'WhatsApp only lets a business call people who said yes. They get a message with two buttons.'
      : 'WhatsApp only lets a business call people who said yes, and this customer last wrote more than 24 hours ago. Send a template first.',
    action: open ? 'Send the question' : 'OK',
  });
  if (yes && open) {
    await post(`/conversations/${chat.id}/messages`, { message: { type: 'call_request', text: 'May we call you about your order?' } }).then(() => toast('Sent. You can call as soon as they agree.'), toastError);
  }
}

/** Rings when a customer calls, and shows the call you are on. It sits above every screen. */
export function CallCenter() {
  const [, go] = useLocation();
  const { data: calls = [] } = useCalls();
  const [mine, setMine] = useState<Call | null>(null);
  const [muted, setMuted] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);
  const voice = useRef<Voice | null>(null);
  const now = useNow(1000);
  const incoming = !mine && calls.find((c) => c.direction === 'in' && c.status === 'ringing' && !hidden.includes(c.id));

  const stop = () => {
    voice.current?.close();
    voice.current = null;
    setMine(null);
    setMuted(false);
  };
  useEffect(() => (incoming ? ring() : undefined), [incoming && incoming.id]);
  useEffect(() => () => voice.current?.close(), []);

  useLive(({ type, data }) => {
    if (type !== 'call.changed' || !mine || data.call.id !== mine.id) return;
    const call = data.call as Call;
    if (call.status === 'active') {
      // The customer picked up: this is their half of the connection.
      if (mine.direction === 'out' && mine.status === 'ringing' && call.session?.sdp) voice.current?.accept(call.session.sdp).catch(toastError);
      return setMine(call);
    }
    if (call.status !== 'ringing') {
      stop();
      const word = { missed: 'No answer', declined: 'They declined the call', failed: 'The call did not connect' }[call.status as string];
      if (word) toast(word, 'bad');
    }
  });

  useEffect(() => {
    const call = async (event: Event) => {
      const chat = (event as CustomEvent<ConversationDetails>).detail;
      if (voice.current) return;
      try {
        voice.current = await openVoice({ onLost: stop });
        setMine(await post<Call>(`/conversations/${chat.id}/call`, { sdp: await voice.current.offer() }));
      } catch (error) {
        stop();
        toastError(error);
      }
    };
    window.addEventListener('call-customer', call);
    return () => window.removeEventListener('call-customer', call);
  }, []);

  const answer = async (call: Call) => {
    try {
      voice.current = await openVoice({ onLost: stop });
      const sdp = await voice.current.answer(call.session!.sdp);
      setMine(await post<Call>(`/calls/${call.id}/answer`, { sdp }));
    } catch (error) {
      stop();
      toastError(error);
    }
  };
  const end = (call: Call) => {
    post(`/calls/${call.id}/end`).catch(() => {});
    stop();
  };

  const call = mine ?? incoming;
  if (!call) return null;
  const talking = call.status === 'active' && call.connectedAt;
  return (
    <div className="call-card" role="dialog" aria-label={incoming ? `${call.contact.name} is calling` : `Call with ${call.contact.name}`}>
      <button type="button" className="call-who" onClick={() => go(`/chats/${call.conversationId}`)}>
        <Avatar name={call.contact.name} size={46} />
        <span><strong>{call.contact.name}</strong><small role="status">{incoming ? 'is calling on WhatsApp' : talking ? seconds(Math.max(0, now - call.connectedAt!) / 1000) : 'Calling…'}</small></span>
      </button>
      {incoming ? (
        <div>
          <button type="button" className="round red" aria-label="Decline" onClick={() => (setHidden([...hidden, call.id]), end(call))}><PhoneOff aria-hidden /></button>
          <button type="button" className="round green" aria-label="Answer" onClick={() => answer(call)}><Phone aria-hidden /></button>
        </div>
      ) : (
        <div>
          <IconButton label={muted ? 'Turn your microphone on' : 'Mute'} icon={muted ? MicOff : Mic} active={muted} onClick={() => (voice.current?.mute(!muted), setMuted(!muted))} />
          <button type="button" className="round red" aria-label="Hang up" onClick={() => end(call)}><PhoneOff aria-hidden /></button>
        </div>
      )}
    </div>
  );
}
