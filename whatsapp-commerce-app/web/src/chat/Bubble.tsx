import { useQuery } from '@tanstack/react-query';
import {
  Ban, Check, CheckCheck, CircleAlert, Clock3, Copy, CornerUpLeft, CornerUpRight, Download, ExternalLink, FileText, Image as ImageIcon, List, MapPin, Megaphone, Phone,
  PhoneCall, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, RotateCw, ShoppingBag, Star, Store, TriangleAlert, Video, type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { get, mediaUrl } from '../lib/api';
import { plural, timeOf } from '../lib/format';
import type { Choice, Content, Message, Product, Status } from '../lib/types';
import { Avatar, copy, cx } from '../ui/kit';
import { Player } from './Player';
import { Rich, isBigEmoji } from './text';
import './chat.css';

/** What a customer can do with a message. Only the practice phone passes these in. */
export interface PhoneActions {
  send: (action: Record<string, unknown>) => void;
  open: (kind: 'list' | 'location' | 'address' | 'permission', message: Message) => void;
  /** Calls the shop. `source` is what a call button passes along. */
  call: (source?: string) => void;
}

const TICKS: Record<string, [LucideIcon, string]> = {
  sending: [Clock3, 'Sending'],
  accepted: [Clock3, 'Sending'],
  sent: [Check, 'Sent'],
  delivered: [CheckCheck, 'Delivered'],
  read: [CheckCheck, 'Read'],
  failed: [CircleAlert, 'Not sent'],
};

export function Ticks({ status }: { status: Status }) {
  const known = status && TICKS[status];
  if (!known) return null;
  const [Icon, label] = known;
  return <Icon className={`ticks ${status}`} aria-label={label} role="img" />;
}

const ICONS: Record<string, LucideIcon> = {
  image: ImageIcon, sticker: ImageIcon, video: Video, document: FileText, location: MapPin, call: Phone, call_button: PhoneCall, call_request: PhoneCall, call_permission: PhoneCall,
  order: ShoppingBag, carousel: ShoppingBag, reply: CornerUpLeft, template: Megaphone,
};
/** A small picture in front of a message's one-line summary. */
export function TypeIcon({ type }: { type: string }) {
  const Icon = ICONS[type];
  return Icon ? <Icon className="type-icon" aria-hidden /> : null;
}

/** Items in a cart sent from WhatsApp carry only product codes, so look up their names. */
function CartItems({ items, note }: { items: NonNullable<Content['items']>; note?: string }) {
  const { data } = useQuery({ queryKey: ['products', ''], queryFn: () => get<Product[]>('/products') });
  const name = (sku: string) => data?.find((p) => p.sku === sku)?.name ?? sku;
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  return (
    <div className="cart-card">
      <h4><ShoppingBag aria-hidden /> Cart with {plural(count, 'item')}</h4>
      <ul>{items.map((item) => <li key={item.sku}>{item.quantity} × {name(item.sku)}</li>)}</ul>
      {note && <p>{note}</p>}
    </div>
  );
}

const MissingFile = ({ message, onReload }: { message: Message; onReload?: (message: Message) => void }) => (
  <div className="missing-file">
    {message.content.fileError ? (
      <>
        <span>This file could not be loaded.</span>
        {onReload && <button type="button" onClick={() => onReload(message)}><RotateCw aria-hidden /> Try again</button>}
      </>
    ) : (
      <span>Loading the file…</span>
    )}
  </div>
);

interface PartProps {
  message: Message;
  phone?: PhoneActions;
  onOpen?: (message: Message) => void;
  onReload?: (message: Message) => void;
  onContact?: (contact: { name: string; phone?: string }) => void;
  onCall?: () => void;
}

/** A call the shop missed is a call the customer got no answer to, so their phone tells it the other way round. */
const OTHER_SIDE: Record<string, string> = { 'Missed call': 'No answer', 'No answer': 'Missed call', 'Incoming call': 'Calling', Calling: 'Incoming call' };
const NOT_ANSWERED = ['missed', 'declined', 'failed'];

function CallLine({ message, phone }: PartProps) {
  const { direction, content: c } = message;
  const missed = NOT_ANSWERED.includes(c.status ?? '');
  // On the practice phone, the shop's incoming calls are the customer's outgoing ones.
  const incoming = (direction === 'in') !== Boolean(phone);
  const Icon = c.status === 'declined' ? PhoneOff : missed && incoming ? PhoneMissed : incoming ? PhoneIncoming : PhoneOutgoing;
  const text = c.text ?? '';
  return (
    <>
      <p className={cx('call-line', missed && incoming && 'missed')}><Icon aria-hidden /> {phone ? (OTHER_SIDE[text] ?? text) : text}</p>
      {c.recording && !phone && <Player src={mediaUrl(c.recording)} voice name="recording" />}
    </>
  );
}

function Body({ message, phone, onOpen, onReload, onContact }: PartProps) {
  const { type, content: c } = message;
  if (message.deleted) return <p className="gone"><Ban aria-hidden /> This message was deleted</p>;
  const file = c.media && mediaUrl(c.media);
  const caption = c.caption && <p className="text"><Rich text={c.caption} /></p>;
  switch (type) {
    case 'text':
    case 'note':
      return <p className={cx('text', type === 'text' && isBigEmoji(c.text ?? '') && 'big')}><Rich text={c.text ?? ''} /></p>;
    case 'image':
      return file ? (
        <>
          <button type="button" className="photo" onClick={() => onOpen?.(message)} aria-label={c.caption ? `Open photo: ${c.caption}` : 'Open photo'}><img src={file} alt="" loading="lazy" /></button>
          {caption}
        </>
      ) : <MissingFile message={message} onReload={onReload} />;
    case 'video':
      return file ? <><video className="photo" src={file} controls preload="metadata" playsInline />{caption}</> : <MissingFile message={message} onReload={onReload} />;
    case 'sticker':
      return file ? <img className="sticker" src={file} alt="Sticker" /> : <MissingFile message={message} onReload={onReload} />;
    case 'audio':
      return file ? <Player src={file} voice={c.voice} /> : <MissingFile message={message} onReload={onReload} />;
    case 'document':
      return file ? (
        <>
          <a className="file" href={`${file}?download`} download={c.filename ?? true}>
            <FileText aria-hidden /><span>{c.filename ?? 'File'}</span><Download aria-hidden />
          </a>
          {caption}
        </>
      ) : <MissingFile message={message} onReload={onReload} />;
    case 'location':
      return (
        <a className="place" href={`https://www.google.com/maps?q=${c.latitude},${c.longitude}`} target="_blank" rel="noopener noreferrer">
          <span className="map" aria-hidden><MapPin /></span>
          <span>
            <strong>{c.name || 'Location'}</strong>
            <small>{c.address || `${c.latitude?.toFixed(5)}, ${c.longitude?.toFixed(5)}`}</small>
          </span>
        </a>
      );
    case 'contacts':
      return (
        <div className="cards">
          {c.contacts?.map((person, index) => (
            <div key={index} className="person">
              <Avatar name={person.name} size={40} />
              <span><strong>{person.name}</strong><small>{[person.phone, person.email, person.company].filter(Boolean).join(' · ')}</small></span>
              {onContact && person.phone && <button type="button" onClick={() => onContact(person)}>Message</button>}
            </div>
          ))}
        </div>
      );
    case 'reply':
      return <p className="text">{c.title}{c.description && <small className="under">{c.description}</small>}</p>;
    case 'form_reply':
      return (
        <div className="text">
          {c.title || 'Form filled in'}
          <dl className="answers">{Object.entries(c.values ?? {}).filter(([key]) => key !== 'flow_token').map(([key, value]) => <div key={key}><dt>{key.replaceAll('_', ' ')}</dt><dd>{String(value)}</dd></div>)}</dl>
        </div>
      );
    case 'address_reply':
      return <p className="text"><small className="over"><MapPin aria-hidden /> Address</small>{c.text}</p>;
    case 'order':
      return <CartItems items={c.items ?? []} note={c.text} />;
    case 'call':
      return <CallLine message={message} phone={phone} />;
    case 'call_permission':
      return <p className="text">{c.allowed ? 'You can call me' : 'Please do not call me'}</p>;
    case 'product':
    case 'products':
      return <p className="text"><small className="over"><Store aria-hidden /> From your WhatsApp catalog</small>{c.text || c.sku}</p>;
    case 'unsupported':
      return <p className="gone">This kind of message cannot be shown here. Open WhatsApp on a phone to see it.</p>;
    default: {
      const { header, footer } = c;
      return (
        <>
          {header?.media && <img className="photo" src={mediaUrl(header.media)} alt="" loading="lazy" />}
          {header?.type === 'text' && header.text && <h4 className="heading">{header.text}</h4>}
          <p className="text"><Rich text={c.text ?? ''} /></p>
          {footer && <p className="footer">{footer}</p>}
        </>
      );
    }
  }
}

interface Action { key: string; label: string; icon?: LucideIcon; href?: string; onClick?: () => void }

const reply = (kind: 'button' | 'template_button', button: Choice, message: Message, phone?: PhoneActions): Action => ({
  key: button.id ?? button.title,
  label: button.title,
  icon: CornerUpLeft,
  onClick: phone && (() => phone.send({ type: kind, id: button.id ?? button.title, title: button.title, replyTo: message.id })),
});

/** The buttons WhatsApp hangs under a message. Shop staff can see them; only the customer can tap them. */
function actionsOf({ message, phone, onCall }: PartProps): Action[] {
  const { type, direction, content: c } = message;
  const open = (kind: Parameters<PhoneActions['open']>[0]) => phone && (() => phone.open(kind, message));
  const call = (label: string, source?: string): Action => ({ key: 'call', label, icon: Phone, onClick: phone && (() => phone.call(source)) });
  switch (type) {
    case 'buttons':
      return (c.buttons ?? []).map((b) => reply('button', b, message, phone));
    case 'list':
      return [{ key: 'list', label: c.button || 'Choose', icon: List, onClick: open('list') }];
    case 'cta':
      return [{ key: 'link', label: c.label ?? 'Open', icon: ExternalLink, href: c.url }];
    case 'location_request':
      return [{ key: 'location', label: 'Send location', icon: MapPin, onClick: open('location') }];
    case 'address_request':
      return [{ key: 'address', label: 'Provide address', icon: MapPin, onClick: open('address') }];
    case 'call_request':
      return [{ key: 'permission', label: 'Choose preference', icon: Phone, onClick: open('permission') }];
    case 'call_button':
      return [call(c.label || 'Call now', 'button')];
    case 'call':
      // Whoever missed the call can return it from here.
      if (c.status !== 'missed') return [];
      if (phone) return direction === 'out' ? [call('Call back')] : [];
      return direction === 'in' && onCall ? [{ key: 'call', label: 'Call back', icon: Phone, onClick: onCall }] : [];
    case 'call_permission':
      return c.allowed && onCall ? [{ key: 'call', label: 'Call now', icon: Phone, onClick: onCall }] : [];
    case 'template':
      if (c.callRequest) return [{ key: 'permission', label: 'Choose preference', icon: Phone, onClick: open('permission') }];
      return (c.buttons ?? []).map((b) => {
        if (b.type === 'VOICE_CALL') return call(b.title, `template:${c.name ?? ''}`);
        if (b.type === 'URL') return { key: b.title, label: b.title, icon: ExternalLink, href: b.url };
        if (b.type === 'PHONE_NUMBER') return { key: b.title, label: b.title, icon: Phone, href: `tel:${b.phone}` };
        if (b.type === 'OTP' || b.type === 'COPY_CODE') return { key: b.title, label: b.title || 'Copy code', icon: Copy, onClick: () => copy(b.code ?? '', 'Code copied') };
        return reply('template_button', b, message, phone);
      });
    default:
      return [];
  }
}

function Actions({ actions }: { actions: Action[] }) {
  if (!actions.length) return null;
  return (
    <div className="actions">
      {actions.map(({ key, label, icon: Icon, href, onClick }) => {
        const inside = <>{Icon && <Icon aria-hidden />}<span>{label}</span></>;
        if (href) return <a key={key} href={href} target="_blank" rel="noopener noreferrer">{inside}</a>;
        return onClick ? <button key={key} type="button" onClick={onClick}>{inside}</button> : <span key={key} className="still">{inside}</span>;
      })}
    </div>
  );
}

function Carousel({ message, phone }: PartProps) {
  return (
    <div className="carousel" tabIndex={0} role="group" aria-label="Products">
      {message.content.cards?.map((card, index) => (
        <div key={index} className="card">
          <img src={mediaUrl(card.media)} alt="" loading="lazy" />
          <p className="text"><Rich text={card.text} /></p>
          <Actions actions={card.url ? [{ key: 'link', label: card.label ?? 'View', icon: ExternalLink, href: card.url }] : (card.buttons ?? []).map((b) => reply('button', b, message, phone))} />
        </div>
      ))}
    </div>
  );
}

export interface BubbleProps extends PartProps {
  mine: boolean;
  /** Which ticks to show on our own messages. */
  status?: Status;
  /** Who sent it, when that is not obvious. */
  author?: string;
  /** What to call each side in a quoted message. */
  names: { customer: string; shop: string };
  /** Follows another message from the same side, so it sits closer and has no tail. */
  grouped?: boolean;
  onJump?: (id: string) => void;
  onRetry?: (message: Message) => void;
  menu?: ReactNode;
}

export function Bubble({ message, mine, status = null, author, names, grouped, onJump, onRetry, menu, ...parts }: BubbleProps) {
  const { type, content, replyTo } = message;
  const reactions = [message.reactions.customer, message.reactions.ours].filter(Boolean) as string[];
  const bare = type === 'sticker' && !message.deleted;
  const wide = (['image', 'video', 'location', 'template', 'buttons', 'list', 'cta', 'call_button', 'audio', 'carousel', 'order'].includes(type) || content.recording) && !message.deleted;
  return (
    <div className={cx('line', mine ? 'mine' : 'theirs', grouped && 'grouped', message.direction === 'note' && 'is-note')} data-message={message.id}>
      <div className={cx('stack', wide && 'wide')}>
        <div className={cx('bubble', bare && 'bare', content.media && ['image', 'video'].includes(type) && 'has-photo')}>
          {message.direction === 'note' && <small className="over">Note for your team</small>}
          {content.forwarded && <small className="over"><CornerUpRight aria-hidden /> Forwarded</small>}
          {replyTo && (
            <button type="button" className="quote" onClick={() => onJump?.(replyTo.id)}>
              <span><b>{replyTo.direction === 'in' ? names.customer : names.shop}</b><span><TypeIcon type={replyTo.type} />{replyTo.text}</span></span>
              {replyTo.media && <img src={mediaUrl(replyTo.media)} alt="" />}
            </button>
          )}
          <Body message={message} {...parts} />
          <span className="stamp">
            {message.starred && <Star aria-label="Starred" role="img" />}
            {author && <span>{author}</span>}
            {message.edited && <span>Edited</span>}
            <time dateTime={new Date(message.at).toISOString()}>{timeOf(message.at)}</time>
            {mine && <Ticks status={status} />}
          </span>
          {menu}
        </div>
        {!message.deleted && <Actions actions={actionsOf({ message, ...parts })} />}
        {type === 'carousel' && <Carousel message={message} {...parts} />}
        {type === 'list' && !parts.phone && <ListChoices message={message} />}
        {reactions.length > 0 && <span className="reactions" aria-label={`Reactions: ${reactions.join(' ')}`}>{[...new Set(reactions)].join('')}{reactions.length > 1 && <small>{reactions.length}</small>}</span>}
        {message.status === 'failed' && (
          <div className="failed">
            <TriangleAlert aria-hidden />
            <span><b>Not sent.</b> {message.error?.message} {message.error?.fix}</span>
            {onRetry && <button type="button" onClick={() => onRetry(message)}>Send again</button>}
          </div>
        )}
      </div>
    </div>
  );
}

function ListChoices({ message }: { message: Message }) {
  const rows = message.content.sections?.flatMap((s) => s.rows ?? []) ?? [];
  return (
    <details className="choices">
      <summary>{plural(rows.length, 'choice')}</summary>
      <ul>{rows.map((row) => <li key={row.id}>{row.title}{row.description && <small>{row.description}</small>}</li>)}</ul>
    </details>
  );
}
