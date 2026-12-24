import { ChevronDown, Copy, CornerUpLeft, Download, Forward, Info, Plus, Star, StarOff, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { QUICK_REACTIONS } from '../../chat/emoji';
import { mediaUrl, post, remove } from '../../lib/api';
import { dateTime } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import type { ConversationDetails, Message } from '../../lib/types';
import { Avatar, Button, Dialog, Input, MenuList, Popover, ask, copy, cx, toast, toastError, useAction, type MenuItem } from '../../ui/kit';
import { useContacts, useConversations } from '../data';
import { reactTo } from './ChatView';
import { EmojiPicker } from './EmojiPicker';

const CAN_FORWARD = ['text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contacts'];

export function MessageMenu({ message, chat, onReply }: { message: Message; chat: ConversationDetails; onReply: () => void }) {
  const [dialog, setDialog] = useState<'forward' | 'info' | null>(null);
  const [picking, setPicking] = useState(false);
  const trigger = useRef<HTMLSpanElement>(null);
  const { content, type } = message;
  const text = content.text ?? content.caption ?? content.title ?? '';
  const open = (chat.windowEndsAt ?? 0) > Date.now() && !chat.contact.blocked;
  const real = Boolean(message.wamid) && !message.deleted && type !== 'call';

  // On a phone there is no pointer to hover with, so a long press opens the menu.
  useEffect(() => {
    const bubble = trigger.current?.closest('.bubble') as HTMLElement | null;
    if (!bubble) return;
    let timer: ReturnType<typeof setTimeout>;
    const show = () => trigger.current?.querySelector('button')?.click();
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'touch') timer = setTimeout(show, 480);
    };
    const stop = () => clearTimeout(timer);
    const right = (event: MouseEvent) => {
      if ((event.target as HTMLElement).closest('a, .popover') || getSelection()?.toString()) return;
      event.preventDefault();
      if ((event as PointerEvent).pointerType !== 'touch') show();
    };
    bubble.addEventListener('pointerdown', down);
    for (const name of ['pointerup', 'pointermove', 'pointercancel'] as const) bubble.addEventListener(name, stop);
    bubble.addEventListener('contextmenu', right);
    return () => {
      stop();
      bubble.removeEventListener('pointerdown', down);
      for (const name of ['pointerup', 'pointermove', 'pointercancel'] as const) bubble.removeEventListener(name, stop);
      bubble.removeEventListener('contextmenu', right);
    };
  }, []);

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
    message.direction === 'out' && { label: 'Message info', icon: Info, onSelect: () => setDialog('info') },
    '-',
    { label: 'Delete', icon: Trash2, danger: true, onSelect: () => void hide() },
  ];
  return (
    <span ref={trigger} className="message-menu">
      <Popover trigger={<button type="button" aria-label="Message menu"><ChevronDown aria-hidden /></button>}>
        {(close) => (
          <>
            {real && open && (picking ? (
              <EmojiPicker onPick={(emoji) => { close(); setPicking(false); void reactTo(message, emoji); }} />
            ) : (
              <div className="react-row">
                {QUICK_REACTIONS.map((emoji) => {
                  const on = message.reactions.ours === emoji;
                  return <button key={emoji} type="button" className={cx(on && 'on')} aria-pressed={on} aria-label={`React with ${emoji}`} onClick={() => { close(); void reactTo(message, on ? '' : emoji); }}>{emoji}</button>;
                })}
                <button type="button" aria-label="More reactions" onClick={() => setPicking(true)}><Plus aria-hidden /></button>
              </div>
            ))}
            {!picking && <MenuList items={items} close={close} />}
          </>
        )}
      </Popover>
      {dialog === 'forward' && <ForwardDialog message={message} onClose={() => setDialog(null)} />}
      {dialog === 'info' && (
        <Dialog title="Message info" size="small" onClose={() => setDialog(null)}>
          <dl className="facts">
            <div><dt>Sent</dt><dd>{dateTime(message.at)}</dd></div>
            <div><dt>Delivered</dt><dd>{message.deliveredAt ? dateTime(message.deliveredAt) : 'Not yet'}</dd></div>
            <div><dt>Read</dt><dd>{message.readAt ? dateTime(message.readAt) : 'Not yet, or the customer hides this'}</dd></div>
          </dl>
        </Dialog>
      )}
    </span>
  );
}

function ForwardDialog({ message, onClose }: { message: Message; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Map<string, string>>(new Map());
  const search = useDebounced(q.trim());
  const recent = useConversations({ filter: 'all', label: '' }, 60);
  const found = useContacts({ q: search, limit: 30 });
  const now = Date.now();
  // Outside 24 hours only templates are allowed, so only offer chats that can take this message.
  const list = (recent.data?.conversations ?? []).filter((c) => (c.windowEndsAt ?? 0) > now && !c.contact.blocked);
  const shown = search ? list.filter((c) => found.data?.contacts.some((p) => p.id === c.contact.id)) : list;
  const [send, busy] = useAction(async () => {
    const results = await post<Message[]>(`/messages/${message.id}/forward`, { to: [...chosen.keys()] });
    const failed = results.filter((m) => m.status === 'failed').length;
    if (failed) toast(`${failed} could not be sent. Open the chat to see why.`, 'bad');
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
        {!shown.length && <p className="hint">Only customers who wrote in the last 24 hours can get a forwarded message.</p>}
      </div>
    </Dialog>
  );
}
