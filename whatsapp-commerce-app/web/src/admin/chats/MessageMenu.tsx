import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Copy, CornerUpLeft, Download, Forward, GraduationCap, Info, Plus, Star, StarOff, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { QUICK_REACTIONS } from '../../chat/emoji';
import { mediaUrl, post, remove, sendOnce } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import type { ConversationDetails, Message } from '../../lib/types';
import { Avatar, Button, Dialog, Input, MenuList, Pending, Popover, ask, copy, cx, toast, toastError, useAction, type MenuItem } from '../../ui/kit';
import { useChatSearch, useConversations, useMe, type ThreadData } from '../data';
import { EditAnswer } from '../EditAnswer';
import { reactTo } from './ChatView';
import { EmojiPicker } from './EmojiPicker';

const CAN_FORWARD = ['text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contacts'];

export function MessageMenu({ message, chat, onReply }: { message: Message; chat: ConversationDetails; onReply: () => void }) {
  const [dialog, setDialog] = useState<'forward' | 'info' | 'correct' | null>(null);
  const trigger = useRef<HTMLSpanElement>(null);
  const { content, type } = message;
  const text = content.text ?? content.caption ?? content.title ?? '';
  const open = (chat.windowEndsAt ?? 0) > Date.now() && !chat.contact.blocked;
  const real = Boolean(message.wamid) && !message.deleted && type !== 'call';
  useLongPress(trigger);

  const hide = async () => {
    if (!(await ask({ title: 'Delete this message?', text: 'It disappears from this app only. WhatsApp does not let businesses take back a message, so the customer still has it.', action: 'Delete here', danger: true }))) return;
    await remove(`/messages/${message.id}`).catch(toastError);
  };
  const items: (MenuItem | false | '-')[] = [
    real && open && { label: 'Reply', icon: CornerUpLeft, onSelect: onReply },
    Boolean(text) && !message.deleted && { label: 'Copy', icon: Copy, onSelect: () => void copy(text) },
    CAN_FORWARD.includes(type) && !message.deleted && !content.metaId && { label: 'Forward', icon: Forward, onSelect: () => setDialog('forward') },
    Boolean(content.media) && { label: 'Download', icon: Download, onSelect: () => void Object.assign(document.createElement('a'), { href: `${mediaUrl(content.media!)}?download`, download: '' }).click() },
    { label: message.starred ? 'Remove star' : 'Star', icon: message.starred ? StarOff : Star, onSelect: () => void post(`/messages/${message.id}/star`, { starred: !message.starred }).catch(toastError) },
    message.direction === 'out' && real && message.status !== 'failed' && { label: 'Message info', icon: Info, onSelect: () => setDialog('info') },
    Boolean(content.basis) && !message.deleted && { label: 'Teach the AI a better answer', icon: GraduationCap, onSelect: () => setDialog('correct') },
    '-',
    { label: 'Delete', icon: Trash2, danger: true, onSelect: () => void hide() },
  ];
  return (
    <span ref={trigger} className="message-menu">
      <Popover trigger={<button type="button" aria-label="Message menu"><ChevronDown aria-hidden /></button>}>
        {(close) => <Choices message={message} mayReact={real && open} items={items} close={close} />}
      </Popover>
      {dialog === 'forward' && <ForwardDialog message={message} onClose={() => setDialog(null)} />}
      {dialog === 'info' && (
        <Dialog title="Message info" size="small" onClose={() => setDialog(null)}>
          <dl className="facts">
            <div><dt>Sent</dt><dd>{dateTime(message.at)}</dd></div>
            <div><dt>Delivered</dt><dd>{message.deliveredAt ? dateTime(message.deliveredAt) : 'Not yet'}</dd></div>
            <div><dt>Read</dt><dd>{message.readAt ? dateTime(message.readAt) : 'Not yet, or the customer hides this'}</dd></div>
            {Boolean(content.basis?.length) && <div><dt>Based on</dt><dd>{content.basis!.map((b) => b.title).join(', ')}</dd></div>}
          </dl>
        </Dialog>
      )}
      {dialog === 'correct' && <Correct message={message} onClose={() => setDialog(null)} />}
    </span>
  );
}

/** The question the AI answered, and its answer, to be put right for the next customer who asks. */
function Correct({ message, onClose }: { message: Message; onClose: () => void }) {
  const messages = useQueryClient().getQueryData<ThreadData>(['messages', message.conversationId])?.messages ?? [];
  const asked: string[] = [];
  for (const m of messages.slice(0, messages.findIndex((other) => other.id === message.id)).reverse()) {
    if (m.direction === 'out') break;
    if (m.direction === 'in' && m.content.text) asked.unshift(m.content.text);
  }
  return <EditAnswer title="The right answer for next time" question={asked.join(' ').slice(0, 300)} answer={message.content.text ?? ''} onClose={onClose} />;
}

/** What is inside the menu. It starts from the beginning every time the menu opens. */
function Choices({ message, mayReact, items, close }: { message: Message; mayReact: boolean; items: (MenuItem | false | '-')[]; close: () => void }) {
  const [picking, setPicking] = useState(false);
  const react = (emoji: string) => {
    close();
    void reactTo(message, emoji);
  };
  if (picking) return <EmojiPicker onPick={react} />;
  return (
    <>
      {mayReact && (
        <div className="react-row">
          {QUICK_REACTIONS.map((emoji) => {
            const on = message.reactions.ours === emoji;
            return <button key={emoji} type="button" className={cx(on && 'on')} aria-pressed={on} aria-label={`React with ${emoji}`} onClick={() => react(on ? '' : emoji)}>{emoji}</button>;
          })}
          <button type="button" aria-label="More reactions" onClick={() => setPicking(true)}><Plus aria-hidden /></button>
        </div>
      )}
      <MenuList items={items} close={close} />
    </>
  );
}

/** On a phone there is no pointer to hover with, so a long press on the message opens its menu. On a computer the right button does. */
function useLongPress(menu: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const bubble = menu.current?.closest('.bubble') as HTMLElement | null;
    if (!bubble) return;
    let timer: ReturnType<typeof setTimeout>;
    let start = { x: 0, y: 0 };
    let held = false;
    const box = () => menu.current?.querySelector<HTMLElement>('.popover');
    const show = () => {
      if (!box()?.matches(':popover-open')) menu.current?.querySelector('button')?.click();
    };
    // The menu and its windows sit inside the message, but what happens in them is not about the message.
    const inside = (event: Event) => menu.current?.contains(event.target as Node);
    const down = (event: PointerEvent) => {
      held = false;
      if (event.pointerType !== 'touch' || inside(event)) return;
      start = { x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        held = true;
        show();
        // Lifting a finger next to an open menu closes it, so from here on the finger belongs to the menu.
        box()?.setPointerCapture(event.pointerId);
      }, 480);
    };
    const stop = () => clearTimeout(timer);
    // A finger never lies perfectly still.
    const move = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) stop();
    };
    const up = () => {
      stop();
      if (!held) return;
      held = false;
      // Holding a photo must not open it as well.
      const swallow = (event: Event) => (event.preventDefault(), event.stopPropagation());
      bubble.addEventListener('click', swallow, true);
      setTimeout(() => {
        bubble.removeEventListener('click', swallow, true);
        show();
      }, 50);
    };
    const right = (event: PointerEvent | MouseEvent) => {
      if (inside(event)) return;
      const touch = 'pointerType' in event && event.pointerType === 'touch';
      if (!touch && ((event.target as HTMLElement).closest('a') || getSelection()?.toString())) return;
      event.preventDefault();
      if (!touch) show();
    };
    bubble.addEventListener('pointerdown', down);
    bubble.addEventListener('pointermove', move);
    bubble.addEventListener('pointerup', up);
    bubble.addEventListener('pointercancel', stop);
    bubble.addEventListener('contextmenu', right);
    return () => {
      stop();
      bubble.removeEventListener('pointerdown', down);
      bubble.removeEventListener('pointermove', move);
      bubble.removeEventListener('pointerup', up);
      bubble.removeEventListener('pointercancel', stop);
      bubble.removeEventListener('contextmenu', right);
    };
  }, [menu]);
}

function ForwardDialog({ message, onClose }: { message: Message; onClose: () => void }) {
  const { connected } = useMe();
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Map<string, string>>(new Map());
  const search = useDebounced(q.trim());
  const recent = useConversations({ filter: 'all', label: '' }, 60);
  const found = useChatSearch(search);
  const now = Date.now();
  // Outside 24 hours only templates are allowed, so only offer chats that can take this message.
  const chats = search ? found : recent;
  const shown = (chats.data?.conversations ?? []).filter((c) => (c.windowEndsAt ?? 0) > now && !c.contact.blocked && c.contact.practice !== connected);
  const [send, busy] = useAction(async () => {
    const results = await sendOnce<Message[]>(`/messages/${message.id}/forward`, { to: [...chosen.keys()] });
    const failed = results.filter((m) => m.status === 'failed');
    if (failed.length) toast(`${failed.length === results.length ? 'It was not forwarded.' : `${failed.length} of ${results.length} could not be sent.`} ${failed[0]!.error?.message ?? ''}`, 'bad');
    else toast('Forwarded');
    onClose();
  });
  const toggle = (id: string, name: string) => {
    const next = new Map(chosen);
    if (!next.delete(id)) {
      if (next.size >= 5) return toast('Forward to up to 5 chats at a time.', 'bad');
      next.set(id, name);
    }
    setChosen(next);
  };
  return (
    <Dialog title="Forward to" onClose={onClose} footer={<Button kind="primary" icon={Forward} busy={busy} disabled={!chosen.size} onClick={send}>{chosen.size ? `Forward to ${[...chosen.values()].join(', ')}` : 'Choose a chat'}</Button>}>
      <Input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search" aria-label="Search chats" />
      <div className="picker">
        {shown.map((c) => (
          <button key={c.id} type="button" className={cx('chat-row plain', chosen.has(c.id) && 'open')} aria-pressed={chosen.has(c.id)} onClick={() => toggle(c.id, c.contact.name)}>
            <Avatar name={c.contact.name} size={40} />
            <span className="chat-main"><strong>{c.contact.name}</strong></span>
          </button>
        ))}
        {!chats.data ? <Pending of={chats} /> : !shown.length && <p className="hint">Only customers who wrote in the last 24 hours can get a forwarded message.</p>}
      </div>
    </Dialog>
  );
}
