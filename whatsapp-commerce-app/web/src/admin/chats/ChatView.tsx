import { useQueryClient } from '@tanstack/react-query';
import {
  Archive, ArchiveRestore, ArrowLeft, Ban, Bell, BellOff, Bot, BotOff, CheckCheck, ChevronLeft, ChevronRight, EllipsisVertical, Hand, MailOpen, Megaphone, PanelRight, Phone, Pin, PinOff, Trash2, UserCheck, UserPlus, X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { Thread, type ThreadHandle } from '../../chat/Thread';
import { api, get, mediaUrl, patch, post, remove } from '../../lib/api';
import { duration } from '../../lib/format';
import { useMedia, useNow, useStored } from '../../lib/hooks';
import type { Conversation, ConversationDetails, Message } from '../../lib/types';
import { Avatar, Button, Dialog, IconButton, Menu, Pending, ask, toast, toastError, useModal } from '../../ui/kit';
import { callCustomer } from '../calls';
import { useConversation, useMe, useThread, type ThreadData } from '../data';
import { Composer } from './Composer';
import { Details } from './Details';
import { MessageMenu } from './MessageMenu';

/** One chat. `crowded` means the practice phone is open next to it, so there is less room. */
export function ChatView({ id, crowded, jumpTo, onJumped }: { id: string; crowded: boolean; jumpTo: string | null; onJumped: () => void }) {
  const [, go] = useLocation();
  const client = useQueryClient();
  const chat = useConversation(id);
  const thread = useThread(id);
  // On a small screen, the list with the heading of the page is not there.
  const Heading = useMedia('(max-width: 760px)') ? 'h1' : 'h2';
  const roomy = useMedia(crowded ? '(min-width: 1560px)' : '(min-width: 1180px)');
  const [wantsDetails, setWantsDetails] = useStored('chat-details', true);
  const [sheet, setSheet] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [photo, setPhoto] = useState<Message | null>(null);
  const [firstNew, setFirstNew] = useState<{ id: string; count: number } | null>(null);
  const list = useRef<ThreadHandle>(null);
  const loading = useRef<Promise<boolean> | null>(null);
  const { team, user } = useMe();
  const data = chat.data;
  const messages = thread.data?.messages ?? [];

  const fetchOlder = async () => {
    const first = client.getQueryData<ThreadData>(['messages', id])?.messages[0];
    if (!first) return false;
    try {
      const older = await get<ThreadData>(`/conversations/${id}/messages?before=${first.id}`);
      client.setQueryData<ThreadData>(['messages', id], (t) => t && { messages: [...older.messages, ...t.messages], more: older.more });
      return true;
    } catch (error) {
      toastError(error);
      return false;
    }
  };
  /** Scrolling and looking for a message may both ask at the same time. The same messages are only added once. */
  const loadOlder = () => (loading.current ??= fetchOlder().finally(() => (loading.current = null)));

  /** Scrolls to a message, loading older ones until it is found. */
  const show = async (target: string) => {
    for (let page = 0; page < 40; page++) {
      if (list.current?.show(target)) return;
      if (!client.getQueryData<ThreadData>(['messages', id])?.more) break;
      if (!(await loadOlder())) return;
      await new Promise((done) => setTimeout(done, 60));
    }
    toast('That message is no longer in this chat.', 'bad');
  };
  useEffect(() => {
    if (!jumpTo || !thread.data) return;
    void show(jumpTo);
    onJumped();
  }, [jumpTo, Boolean(thread.data)]);

  // Opening a chat marks it as read. Remember where the new messages start, to draw a line above them.
  const unread = data?.unread ?? 0;
  useEffect(() => {
    if (!unread || !thread.data) return;
    if (!firstNew) {
      const incoming = thread.data.messages.filter((m) => m.direction === 'in');
      const first = incoming.at(-Math.min(unread, incoming.length));
      if (first && Date.now() - first.at > 5000) setFirstNew({ id: first.id, count: Math.min(unread, incoming.length) });
    }
    const read = () => {
      if (!document.hidden) post(`/conversations/${id}/read`).catch(() => {});
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [unread, id, Boolean(thread.data)]);

  const back = () => (history.state?.list ? history.back() : go('/chats', { replace: true }));
  const arrow = <IconButton label="Back to chats" icon={ArrowLeft} className="back" onClick={back} />;
  if (!data || !thread.data) {
    return (
      <section className="chat" aria-label="Chat">
        <header className="chat-head">{arrow}</header>
        <Pending of={[chat, thread]} />
      </section>
    );
  }

  const { contact } = data;
  const change = (values: Record<string, unknown>, done?: string) => patch<Conversation>(`/conversations/${id}`, values).then(() => done && toast(done), toastError);
  const authorOf = (m: Message) => {
    if (m.sentBy === 'ai') return 'AI';
    if (m.direction === 'note') return m.sentBy === user.id ? 'You' : team.find((t) => t.id === m.sentBy)?.name;
    if (m.direction !== 'out' || m.type === 'call') return undefined;
    if (m.sentBy === 'bot') return 'Automatic';
    if (m.sentBy === 'broadcast') return 'Broadcast';
    if (m.sentBy === 'phone') return 'Your phone';
    return m.sentBy === user.id ? undefined : team.find((t) => t.id === m.sentBy)?.name;
  };
  const showDetails = roomy ? wantsDetails : sheet;
  const toggleDetails = () => (roomy ? setWantsDetails(!wantsDetails) : setSheet(!sheet));
  const block = async () => {
    const yes = contact.blocked || (await ask({ title: `Block ${contact.name}?`, text: 'They can no longer write to you on WhatsApp, and you cannot write to them.', action: 'Block', danger: true }));
    if (yes) await post(`/contacts/${contact.id}/block`, { blocked: !contact.blocked }).then(() => toast(contact.blocked ? 'Unblocked' : 'Blocked'), toastError);
  };
  const clear = async () => {
    if (!(await ask({ title: 'Delete this chat?', text: 'The messages are deleted from this app only. The customer keeps their copy.', action: 'Delete chat', danger: true }))) return;
    try {
      await remove(`/conversations/${id}`);
      back();
      client.removeQueries({ queryKey: ['messages', id] });
    } catch (error) {
      toastError(error);
    }
  };

  return (
    <>
      <section className="chat" aria-label={`Chat with ${contact.name}`}>
        <header className="chat-head">
          <Heading className="sr">Chat with {contact.name}</Heading>
          {arrow}
          <button type="button" className="chat-who" onClick={toggleDetails} title="Customer details">
            <Avatar name={contact.name} size={42} />
            <span><strong>{contact.name}</strong><Subtitle chat={data} /></span>
          </button>
          <IconButton label="Call" icon={Phone} onClick={() => callCustomer(id, contact.name)} />
          <IconButton label="Customer details" icon={PanelRight} active={showDetails} onClick={toggleDetails} />
          <Menu
            trigger={<IconButton label="More" icon={EllipsisVertical} />}
            items={[
              ...(team.length > 1
                ? [
                    { label: data.assignedTo === user.id ? 'Assigned to you' : 'Assign to me', icon: UserCheck, checked: data.assignedTo === user.id, onSelect: () => void change({ assignedTo: data.assignedTo === user.id ? null : user.id }) },
                    ...team.filter((t) => t.id !== user.id).map((t) => ({ label: `Assign to ${t.name}`, icon: UserPlus, checked: data.assignedTo === t.id, onSelect: () => void change({ assignedTo: data.assignedTo === t.id ? null : t.id }) })),
                    '-' as const,
                  ]
                : []),
              { label: data.needsHuman ? 'Mark as answered' : 'Mark as waiting', icon: data.needsHuman ? CheckCheck : Hand, onSelect: () => void change({ needsHuman: !data.needsHuman }) },
              { label: 'Mark as unread', icon: MailOpen, onSelect: () => (back(), setTimeout(() => void change({ unread: true }), 80)) },
              { label: data.pinned ? 'Unpin' : 'Pin to the top', icon: data.pinned ? PinOff : Pin, onSelect: () => void change({ pinned: !data.pinned }) },
              { label: data.muted ? 'Unmute' : 'Mute', icon: data.muted ? Bell : BellOff, onSelect: () => void change({ muted: !data.muted }) },
              { label: data.archived ? 'Move back to chats' : 'Archive', icon: data.archived ? ArchiveRestore : Archive, onSelect: () => void change({ archived: !data.archived }, data.archived ? 'Moved back to your chats' : 'Archived. It comes back when they write again.') },
              '-',
              { label: contact.blocked ? 'Unblock' : 'Block', icon: Ban, danger: !contact.blocked, onSelect: () => void block() },
              { label: 'Delete chat', icon: Trash2, danger: true, onSelect: () => void clear() },
            ]}
          />
        </header>
        <Banner chat={data} onChange={change} />
        <Thread
          handle={list}
          messages={messages}
          side="shop"
          names={{ customer: contact.name, shop: 'You' }}
          authorOf={authorOf}
          newFrom={firstNew?.id}
          newCount={firstNew?.count}
          more={thread.data.more}
          onMore={loadOlder}
          onJump={(target) => void show(target)}
          onOpen={setPhoto}
          onReload={(m) => void post(`/messages/${m.id}/file`).catch(toastError)}
          onRetry={(m) => void post(`/messages/${m.id}/retry`).catch(toastError)}
          onCall={() => callCustomer(id, contact.name)}
          onContact={(person) => void post<Conversation>('/conversations', person).then((c) => go(`/chats/${c.id}`), toastError)}
          menuOf={(m) => <MessageMenu message={m} chat={data} onReply={() => setReplyTo(m)} />}
        />
        <Composer chat={data} newest={messages.findLast((m) => m.direction === 'in' || m.direction === 'out')} replyTo={replyTo} onReply={setReplyTo} />
      </section>
      {showDetails && (roomy ? (
        <aside className="details" aria-label="Customer details"><Details chat={data} onJump={(target) => void show(target)} onClose={toggleDetails} /></aside>
      ) : (
        <Dialog title="Customer details" size="side" onClose={() => setSheet(false)}><Details chat={data} onJump={(target) => (setSheet(false), void show(target))} /></Dialog>
      ))}
      {photo && <PhotoViewer first={photo} messages={messages} onClose={() => setPhoto(null)} />}
    </>
  );
}

function Subtitle({ chat }: { chat: ConversationDetails }) {
  const now = useNow();
  const { team } = useMe();
  const { contact } = chat;
  const owner = team.length > 1 && team.find((t) => t.id === chat.assignedTo)?.name;
  const left = (chat.windowEndsAt ?? 0) - now;
  const time = contact.blocked ? 'Blocked' : left > 0 ? `${duration(left)} left to reply freely` : contact.phone || (contact.username && `@${contact.username}`);
  return <small>{[time, owner && `with ${owner}`].filter(Boolean).join(' · ')}</small>;
}

/** What is worth knowing before you answer: an ad they came from, or that automatic replies are off. */
function Banner({ chat, onChange }: { chat: ConversationDetails; onChange: (values: Record<string, unknown>, done?: string) => unknown }) {
  const now = useNow();
  if (chat.freeUntil && chat.freeUntil > now) {
    return (
      <div className="strip info">
        <Megaphone aria-hidden />
        <span>Came from your ad{chat.ad?.headline ? ` “${chat.ad.headline}”` : ''}. Messages to them are free for {duration(chat.freeUntil - now)}.</span>
      </div>
    );
  }
  if (chat.botPausedUntil && chat.botPausedUntil > now) {
    const long = chat.botPausedUntil - now > 7 * 86_400_000;
    return (
      <div className="strip">
        <BotOff aria-hidden />
        <span>{long ? 'Automatic replies are off in this chat.' : `Automatic replies are paused for ${duration(chat.botPausedUntil - now)}.`}</span>
        <Button small kind="quiet" icon={Bot} onClick={() => onChange({ botPaused: false }, 'Automatic replies are back on')}>Turn on now</Button>
      </div>
    );
  }
  return null;
}

function PhotoViewer({ first, messages, onClose }: { first: Message; messages: Message[]; onClose: () => void }) {
  const photos = messages.filter((m) => m.type === 'image' && m.content.media && !m.deleted);
  const [at, setAt] = useState(Math.max(0, photos.findIndex((m) => m.id === first.id)));
  const box = useRef<HTMLDialogElement>(null);
  useModal(box);
  const photo = photos[at] ?? first;
  const step = (by: number) => setAt((now) => Math.min(photos.length - 1, Math.max(0, now + by)));
  return (
    <dialog
      ref={box} className="viewer" aria-label="Photo" onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && box.current!.close()}
      onKeyDown={(event) => (event.key === 'ArrowRight' ? step(1) : event.key === 'ArrowLeft' && step(-1))}
    >
      <img src={mediaUrl(photo.content.media!)} alt={photo.content.caption ?? 'Photo'} />
      {photo.content.caption && <p>{photo.content.caption}</p>}
      <div>
        {photos.length > 1 && (
          <>
            <IconButton label="Previous photo" icon={ChevronLeft} disabled={at === 0} onClick={() => step(-1)} />
            <span>{at + 1} of {photos.length}</span>
            <IconButton label="Next photo" icon={ChevronRight} disabled={at === photos.length - 1} onClick={() => step(1)} />
          </>
        )}
        <a className="btn small" href={`${mediaUrl(photo.content.media!)}?download`} download>Download</a>
        <IconButton label="Close" icon={X} onClick={() => box.current!.close()} />
      </div>
    </dialog>
  );
}

export const reactTo = (message: Message, emoji: string) => api('POST', `/messages/${message.id}/reaction`, { emoji }).catch(toastError);
