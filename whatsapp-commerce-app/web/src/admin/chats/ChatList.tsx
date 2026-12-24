import { useQuery } from '@tanstack/react-query';
import { BellOff, EllipsisVertical, MessageCirclePlus, Pin, Search, Star, Tag, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { Ticks, TypeIcon } from '../../chat/Bubble';
import { get } from '../../lib/api';
import { listTime } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import type { Conversation, Message } from '../../lib/types';
import { Avatar, Button, Dialog, Empty, IconButton, Loading, Menu, Problem, Segmented, cx } from '../../ui/kit';
import { useChatSearch, useConversations, useLabels } from '../data';
import { useNotify } from '../notify';
import { PickCustomer } from '../PickCustomer';

const PAGE = 60;

export function ChatList({ openId, away, onJump }: { openId: string | null; away: boolean; onJump: (id: string | null) => void }) {
  const [, go] = useLocation();
  const wanted = new URLSearchParams(useSearch()).get('show');
  const [filter, setFilter] = useState(wanted ?? 'all');
  const [label, setLabel] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [q, setQ] = useState('');
  const [dialog, setDialog] = useState<'new' | 'starred' | null>(null);
  const { choices } = useNotify();
  const { data, error, isPending, refetch } = useConversations({ filter, label }, limit);
  const { data: labels = [] } = useLabels();
  const search = useDebounced(q.trim());

  const open = (chat: string, message?: string) => {
    onJump(message ?? null);
    go(`/chats/${chat}`, { state: fromList(openId) });
  };
  const counts = data?.counts;
  const chosen = labels.find((l) => l.id === label);

  return (
    <section className={cx('chat-list', away && 'away')} aria-label="Chats">
      <header>
        <h1>Chats</h1>
        <IconButton label="New chat" icon={MessageCirclePlus} onClick={() => setDialog('new')} />
        <Menu
          trigger={<IconButton label="More" icon={EllipsisVertical} />}
          items={[{ label: 'Starred messages', icon: Star, onSelect: () => setDialog('starred') }, '-', ...choices]}
        />
      </header>
      <div className="search">
        <Search aria-hidden />
        <input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search names, numbers and messages" aria-label="Search chats" />
        {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search"><X aria-hidden /></button>}
      </div>
      {search ? (
        <Results q={search} open={open} openId={openId} />
      ) : (
        <>
          <div className="chat-filters">
            <Segmented
              label="Show"
              value={filter}
              onChange={(next) => (setFilter(next), setLimit(PAGE))}
              options={[
                { value: 'all', label: 'All' },
                { value: 'unread', label: 'Unread', count: counts?.unread },
                { value: 'waiting', label: 'Waiting', count: counts?.waiting },
                { value: 'mine', label: 'Mine', count: counts?.mine },
                { value: 'archived', label: 'Archived' },
              ]}
            />
            {labels.length > 0 && (
              <Menu
                trigger={<IconButton label={chosen ? `Label: ${chosen.name}` : 'Filter by label'} icon={Tag} className={cx(chosen && 'on')} />}
                items={[{ label: 'Any label', checked: !label, onSelect: () => setLabel('') }, ...labels.map((l) => ({ label: l.name, hint: `${l.count ?? 0}`, checked: l.id === label, onSelect: () => setLabel(l.id) }))]}
              />
            )}
          </div>
          {chosen && <p className="chat-label">Showing {chosen.name} <button type="button" onClick={() => setLabel('')}>Clear</button></p>}
          <div className="chat-rows">
            {isPending ? <Loading /> : error && !data ? <Problem error={error} retry={() => void refetch()} /> : (
              <>
                {data!.conversations.map((chat) => <Row key={chat.id} chat={chat} openId={openId} onOpen={() => onJump(null)} />)}
                {!data!.conversations.length && <Empty icon={MessageCirclePlus} title={NOTHING[filter] ?? 'No chats yet'}>{filter === 'all' && 'When a customer writes to you, the chat appears here.'}</Empty>}
                {data!.conversations.length === limit && <Button kind="quiet" className="more" onClick={() => setLimit(limit + PAGE)}>Show more</Button>}
              </>
            )}
          </div>
        </>
      )}
      {dialog === 'new' && <PickCustomer title="New chat" action="Start a chat with" onClose={() => setDialog(null)} onPick={(chat) => (setDialog(null), open(chat.id))} />}
      {dialog === 'starred' && <Starred onClose={() => setDialog(null)} onOpen={(m) => (setDialog(null), open(m.conversationId, m.id))} />}
    </section>
  );
}

/** Lets the arrow in a chat go back to the list, instead of adding another step for the phone's own Back button. */
const fromList = (openId: string | null) => ({ list: !openId });

const NOTHING: Record<string, string> = { unread: 'You have read everything', waiting: 'Nobody is waiting', mine: 'No chats are assigned to you', archived: 'No archived chats' };

function Row({ chat, openId, onOpen }: { chat: Conversation; openId: string | null; onOpen: () => void }) {
  const { contact, last } = chat;
  const open = chat.id === openId;
  return (
    <Link href={`/chats/${chat.id}`} state={fromList(openId)} className={cx('chat-row', open && 'open', chat.unread > 0 && 'unread')} onClick={onOpen} aria-current={open ? 'true' : undefined}>
      <Avatar name={contact.name} size={48} />
      <span className="chat-main">
        <span className="chat-line">
          <strong>{contact.name}</strong>
          {contact.labels.map((l) => <i key={l.id} className="dot" style={{ background: l.color }} title={l.name} />)}
          {last && <time>{listTime(last.at)}</time>}
        </span>
        <span className="chat-line">
          <span className="chat-last">
            {last?.direction === 'out' && <Ticks status={last.status} />}
            {last?.direction === 'note' && <b>Note: </b>}
            {last && <TypeIcon type={last.type} />}
            {last?.text}
          </span>
          {chat.needsHuman && <span className="waiting-tag">Waiting</span>}
          {chat.muted && <BellOff className="chat-mark" aria-label="Muted" />}
          {chat.pinned && <Pin className="chat-mark" aria-label="Pinned" />}
          {chat.unread > 0 && <b className="badge" aria-label={`${chat.unread} unread`}>{chat.unread}</b>}
        </span>
      </span>
    </Link>
  );
}

function Results({ q, open, openId }: { q: string; open: (chat: string, message?: string) => void; openId: string | null }) {
  const { data } = useChatSearch(q);
  if (!data) return <Loading label="Searching" />;
  if (!data.conversations.length && !data.messages.length) return <Empty icon={Search} title="Nothing found">Try a name, a phone number or a word from a message.</Empty>;
  return (
    <div className="chat-rows">
      {data.conversations.length > 0 && <h2 className="group">Chats</h2>}
      {data.conversations.map((chat) => <Row key={chat.id} chat={chat} openId={openId} onOpen={() => {}} />)}
      {data.messages.length > 0 && <h2 className="group">Messages</h2>}
      {data.messages.map((m) => <MessageRow key={m.id} message={m} onOpen={() => open(m.conversationId, m.id)} />)}
    </div>
  );
}

const MessageRow = ({ message, onOpen }: { message: Message; onOpen: () => void }) => (
  <button type="button" className="chat-row plain" onClick={onOpen}>
    <span className="chat-main">
      <span className="chat-line"><strong>{message.contact}</strong><time>{listTime(message.at)}</time></span>
      <span className="found"><TypeIcon type={message.type} />{message.direction === 'out' && 'You: '}{message.content.text || message.content.caption || message.content.title || message.content.filename || 'Open to see it'}</span>
    </span>
  </button>
);

function Starred({ onClose, onOpen }: { onClose: () => void; onOpen: (message: Message) => void }) {
  const { data } = useQuery({ queryKey: ['starred'], queryFn: () => get<Message[]>('/starred'), staleTime: 0 });
  return (
    <Dialog title="Starred messages" onClose={onClose}>
      {!data ? <Loading /> : data.length ? data.map((m) => <MessageRow key={m.id} message={m} onOpen={() => onOpen(m)} />) : <Empty icon={Star} title="No starred messages">Open the menu on any message and choose Star to keep it here.</Empty>}
    </Dialog>
  );
}
