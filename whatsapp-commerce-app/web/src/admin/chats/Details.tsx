import { useQuery } from '@tanstack/react-query';
import { ExternalLink, FileText, X } from 'lucide-react';
import { useState } from 'react';
import { get, mediaUrl, patch } from '../../lib/api';
import { listTime } from '../../lib/format';
import type { ConversationDetails, Message } from '../../lib/types';
import { IconButton, Segmented, Switch, toastError } from '../../ui/kit';
import { ContactInfo } from '../ContactInfo';

interface Shared { media: Message[]; files: Message[]; links: { id: string; url: string; at: number }[] }

export function Details({ chat, onJump, onClose }: { chat: ConversationDetails; onJump: (id: string) => void; onClose?: () => void }) {
  return (
    <div className="details-body">
      {onClose && <IconButton label="Close details" icon={X} className="details-close" onClick={onClose} />}
      <ContactInfo contact={chat.contact}>
        <section className="form">
          <h3>Automatic replies</h3>
          <Switch
            label="Answer this chat automatically"
            hint="Pauses for an hour whenever you answer yourself"
            checked={!chat.botPausedUntil || chat.botPausedUntil < Date.now()}
            onChange={(on) => patch(`/conversations/${chat.id}`, { botPaused: !on }).catch(toastError)}
          />
        </section>
        <SharedFiles id={chat.id} onJump={onJump} />
      </ContactInfo>
    </div>
  );
}

function SharedFiles({ id, onJump }: { id: string; onJump: (id: string) => void }) {
  const [tab, setTab] = useState<keyof Shared>('media');
  const { data } = useQuery({ queryKey: ['conversation', id, 'shared'], queryFn: () => get<Shared>(`/conversations/${id}/shared`) });
  if (!data || (!data.media.length && !data.files.length && !data.links.length)) return null;
  return (
    <section>
      <h3>Shared in this chat</h3>
      <Segmented label="Kind" value={tab} onChange={setTab} options={[{ value: 'media', label: 'Photos', count: data.media.length }, { value: 'files', label: 'Files', count: data.files.length }, { value: 'links', label: 'Links', count: data.links.length }]} />
      {tab === 'media' && (
        <div className="shared-media">
          {data.media.map((m) => <button key={m.id} type="button" onClick={() => onJump(m.id)} aria-label={`Go to this ${m.type}`}>{m.type === 'video' ? <video src={mediaUrl(m.content.media!)} muted preload="metadata" /> : <img src={mediaUrl(m.content.media!)} alt="" loading="lazy" />}</button>)}
        </div>
      )}
      {tab === 'files' && <ul className="shared-list">{data.files.map((m) => <li key={m.id}><button type="button" onClick={() => onJump(m.id)}><FileText aria-hidden /><span>{m.content.filename ?? 'File'}<small>{listTime(m.at)}</small></span></button></li>)}</ul>}
      {tab === 'links' && <ul className="shared-list">{data.links.map((l, index) => <li key={index}><a href={l.url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden /><span>{l.url}<small>{listTime(l.at)}</small></span></a></li>)}</ul>}
      {!data[tab].length && <p className="hint">Nothing here yet.</p>}
    </section>
  );
}
