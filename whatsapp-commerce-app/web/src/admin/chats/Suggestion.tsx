import { ArrowUp, CheckCheck, LoaderCircle, Pencil, RefreshCw, Sparkles, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { Rich } from '../../chat/text';
import { patch, post } from '../../lib/api';
import { timeOf } from '../../lib/format';
import { remember, useNow, useStored } from '../../lib/hooks';
import type { ConversationDetails, Message, Suggestion } from '../../lib/types';
import { Button, Dialog, IconButton, toastError } from '../../ui/kit';
import { useMe, useSettings } from '../data';
import { Thumb } from './selling';

// Suggestions someone closed stay closed, also when they come back to the chat.
const closed = new Set<string>();
const BURST = 4_000; // People often send one thought in several messages.

/** The reply the AI suggests in one chat. `idle` means that nobody is writing, so it may start by itself. */
export function useSuggestion(chat: ConversationDetails, newest: Message | undefined, idle: boolean) {
  const { data } = useSettings();
  const after = newest ? `${newest.id}${newest.edited ? ' edited' : ''}` : '';
  const current = useRef(after);
  current.current = after;
  const turn = useRef(0);
  const [found, setFound] = useState<Suggestion | null>(null);
  const [writing, setWriting] = useState(false);
  useEffect(() => () => void turn.current++, []);

  const write = async ({ draft = '', again = false, quiet = false } = {}) => {
    const mine = ++turn.current;
    closed.delete(after);
    setWriting(true);
    try {
      let next = await post<Suggestion>(`/conversations/${chat.id}/suggest`, { draft, again });
      // The customer wrote more while the AI was thinking.
      if (mine === turn.current && next.after !== current.current) next = await post<Suggestion>(`/conversations/${chat.id}/suggest`, { draft });
      if (mine === turn.current) setFound(next);
    } catch (error) {
      if (mine === turn.current && !quiet) toastError(error);
    } finally {
      if (mine === turn.current) setWriting(false);
    }
  };

  const shown = found?.after === after && !closed.has(after) ? found : null;
  const byItself = Boolean(data?.ai.key) && data!.ai.mode === 'suggest' && idle && !shown && !closed.has(after) && chat.needsHuman && newest?.direction === 'in' && newest.type !== 'call';
  useEffect(() => {
    if (!byItself) return;
    const begin = () => {
      if (document.hidden) return;
      stop();
      void write({ quiet: true });
    };
    const timer = setTimeout(begin, Math.min(BURST, Math.max(300, newest!.at + BURST - Date.now())));
    document.addEventListener('visibilitychange', begin);
    const stop = () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', begin);
    };
    return stop;
  }, [byItself, after]);

  return {
    connected: Boolean(data?.ai.key),
    on: Boolean(data?.ai.key) && data!.ai.mode !== 'off',
    loaded: Boolean(data),
    writing,
    shown,
    write,
    close: () => {
      turn.current++;
      closed.add(after);
      setWriting(false);
      setFound(null);
    },
    /** For when sending it did not work. */
    putBack: (suggestion: Suggestion) => {
      closed.delete(suggestion.after);
      setFound(suggestion);
    },
  };
}

/** Above the box where you write: a reply that is ready to send, or to change first. */
export function SuggestionCard({ chatId, ai, onSend, onEdit }: { chatId: string; ai: ReturnType<typeof useSuggestion>; onSend: (suggestion: Suggestion) => void; onEdit: (suggestion: Suggestion) => void }) {
  const { writing, shown } = ai;
  if (writing) {
    return (
      <div className="suggestion" role="status">
        <p className="suggestion-top"><LoaderCircle className="spin" aria-hidden /><b>The AI is writing a reply</b><IconButton label="Stop" icon={X} onClick={ai.close} /></p>
      </div>
    );
  }
  if (!shown) return null;
  const { reply, note, basis, products, draft } = shown;
  const again = <Button small kind="quiet" icon={RefreshCw} onClick={() => void ai.write({ draft, again: true })}>Another</Button>;
  if (!reply) {
    const settled = shown.action === 'no_reply';
    return (
      <div className="suggestion" role="status">
        <p className="suggestion-top"><Sparkles aria-hidden /><b>{settled ? 'This seems to need no answer' : 'The AI has no answer to this'}</b><IconButton label="Close" icon={X} onClick={ai.close} /></p>
        {note && <p className="suggestion-note"><TriangleAlert aria-hidden />{note}</p>}
        <div className="buttons">
          {settled && <Button small icon={CheckCheck} onClick={() => patch(`/conversations/${chatId}`, { needsHuman: false }).then(ai.close, toastError)}>Mark as answered</Button>}
          {again}
        </div>
      </div>
    );
  }
  // Where something is missing, the AI leaves […] for a person to fill in.
  const gaps = /\[\s*(…|\.{3})\s*\]/.test(reply);
  return (
    <div className="suggestion" role="group" aria-label="Suggested reply">
      <p className="suggestion-top"><Sparkles aria-hidden /><b>Suggested reply</b><IconButton label="Close" icon={X} onClick={ai.close} /></p>
      {note && <p className="suggestion-note"><TriangleAlert aria-hidden />{note}</p>}
      <p className="suggestion-text" tabIndex={0}><Rich text={reply} /></p>
      {products.length > 0 && <ul className="suggestion-products">{products.map((p) => <li key={p.id}><Thumb id={p.image} size={30} />{p.name}</li>)}</ul>}
      {basis.length > 0 && (
        <p className="hint">Based on: {basis.map((b, index) => <span key={index}>{index > 0 && ', '}{b.chat && b.chat !== chatId ? <Link href={`/chats/${b.chat}`}>{b.title}</Link> : b.title}</span>)}</p>
      )}
      <div className="buttons">
        {!gaps && <Button small kind="primary" icon={ArrowUp} onClick={() => onSend(shown)}>Send</Button>}
        <Button small kind={gaps ? 'primary' : 'plain'} icon={Pencil} onClick={() => onEdit(shown)}>{gaps ? 'Fill in the rest' : 'Edit'}</Button>
        {again}
      </div>
    </div>
  );
}

/** Tells the team that the AI is about to answer, so that they can go first. */
export function AiSoon({ at }: { at: number }) {
  const now = useNow(5_000);
  return (
    <p className="ai-soon" role="status">
      <Sparkles aria-hidden />
      {at - now < 60_000 ? 'The AI is about to answer. Start typing to answer yourself.' : `If nobody answers, the AI will at ${timeOf(at)}.`}
    </p>
  );
}

const BUTTON = 'show-ai-button';
export const useAiButton = () => useStored(BUTTON, true)[0];

/** For owners who press the button before the AI is connected. */
export function MeetTheAi({ onClose }: { onClose: () => void }) {
  const { owner } = useMe();
  const [, go] = useLocation();
  return (
    <Dialog
      title="Let the AI help you answer" onClose={onClose}
      footer={<><Button kind="quiet" onClick={() => (remember(BUTTON, false), onClose())}>Hide this button</Button>{owner && <Button kind="primary" onClick={() => go('/automations/ai')}>Set it up</Button>}</>}
    >
      <div className="form">
        <p>It reads the chat, looks into your company policy, your products, the customer’s orders and how you answered others before, and writes the reply for you.</p>
        <p>You decide whether it only suggests replies, or answers customers by itself. For this you need a key from Anthropic, the company behind the AI, and pay them a few cents for each answer.</p>
      </div>
    </Dialog>
  );
}
