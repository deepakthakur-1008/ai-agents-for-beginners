import { ArrowUp, FileText, LocateFixed, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { fileSize, firstName } from '../../lib/format';
import { isPicture, uploadFile } from '../../lib/media';
import type { ConversationDetails, Uploaded } from '../../lib/types';
import { Button, Dialog, Field, IconButton, Input, TextArea, toastError, useAction } from '../../ui/kit';
import { useMe } from '../data';

export type Deliver = (message: Record<string, unknown>) => Promise<unknown>;
export interface PanelProps { chat: ConversationDetails; onClose: () => void }

// ---- Photos, videos and files

const MOST = 20;
interface Item { file: File; caption: string; saved?: Uploaded }

export function SendFiles({ files, chat, deliver, onClose }: { files: File[]; chat: ConversationDetails; deliver: Deliver; onClose: () => void }) {
  const [list, setList] = useState<Item[]>(() => files.slice(0, MOST).map((file) => ({ file, caption: '' })));
  const [sending, setSending] = useState(0);
  const previews = useMemo(() => new Map(files.map((file) => [file, isPicture(file) || file.type.startsWith('video/') ? URL.createObjectURL(file) : null])), [files]);
  useEffect(() => () => previews.forEach((url) => url && URL.revokeObjectURL(url)), [previews]);

  const send = async () => {
    for (const [index, item] of list.entries()) {
      const { file, caption } = item;
      setSending(index + 1);
      try {
        // Whoever has to try again does not have to upload it again.
        const saved = (item.saved ??= await uploadFile(file));
        await deliver({
          type: saved.kind,
          media: saved.id,
          ...(saved.kind === 'document' && { filename: file.name }),
          ...(caption.trim() && ['image', 'video', 'document'].includes(saved.kind) && { caption: caption.trim() }),
        });
      } catch (error) {
        setSending(0);
        setList(list.slice(index));
        return toastError(error);
      }
    }
    return onClose();
  };
  const title = list.length === 1 ? 'Send this file' : `Send ${list.length} files`;
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={send}
      footer={<Button kind="primary" type="submit" icon={ArrowUp} busy={sending > 0}>{sending ? `Sending ${sending} of ${list.length}` : `Send to ${firstName(chat.contact.name)}`}</Button>}
    >
      {files.length > MOST && <p className="hint over">You can send {MOST} files at a time. These are the first {MOST} of the {files.length} you chose.</p>}
      <ul className="files">
        {list.map((item, index) => {
          const url = previews.get(item.file);
          return (
            <li key={index}>
              {url ? item.file.type.startsWith('video/') ? <video src={url} muted /> : <img src={url} alt="" /> : <span className="file-icon"><FileText aria-hidden /></span>}
              <div>
                <strong>{item.file.name}</strong> <small className="muted">{fileSize(item.file.size)}</small>
                {/* WhatsApp has no captions under sound. */}
                {!item.file.type.startsWith('audio/') && (
                  <Input
                    placeholder="Add a caption" aria-label={`Caption for ${item.file.name}`} value={item.caption} maxLength={1024} autoFocus={index === 0}
                    onChange={(event) => setList(list.with(index, { ...item, caption: event.target.value }))}
                  />
                )}
              </div>
              {list.length > 1 && <IconButton label={`Leave out ${item.file.name}`} icon={Trash2} onClick={() => setList(list.toSpliced(index, 1))} />}
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

// ---- Location

/** Reads the position out of a Google Maps link, or two numbers. */
function readPlace(text: string) {
  // A long link names the place itself (!3d, !4d) as well as the middle of the map (@).
  const match = text.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ?? text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ?? text.match(/[?&](?:q|ll|query|destination)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i) ?? text.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!match) return null;
  const [latitude, longitude] = [Number(match[1]), Number(match[2])];
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

export function SendLocation({ chat, onClose, deliver }: PanelProps & { deliver: Deliver }) {
  const { store } = useMe();
  const [name, setName] = useState(store.name);
  const [address, setAddress] = useState('');
  const [where, setWhere] = useState('');
  const place = readPlace(where);
  const [send, busy] = useAction(async () => {
    if (!place) throw new Error('Use your location, or paste a link from Google Maps that shows the place.');
    await deliver({ type: 'location', ...place, name: name.trim(), address: address.trim() });
    onClose();
  });
  const [locate, locating] = useAction(async () => {
    const { coords } = await new Promise<GeolocationPosition>((done, failed) => {
      const unknown = () => failed(new Error('Your browser did not share your location. Allow it for this page, or paste a link from Google Maps.'));
      if (navigator.geolocation) navigator.geolocation.getCurrentPosition(done, unknown, { enableHighAccuracy: true, timeout: 20_000 });
      else unknown();
    });
    setWhere(`${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`);
  });
  return (
    <Dialog title="Send a location" onClose={onClose} onSubmit={send} footer={<Button kind="primary" type="submit" icon={ArrowUp} busy={busy}>Send to {firstName(chat.contact.name)}</Button>}>
      <div className="form">
        <Field label="Where is it?" hint={where && !place ? 'That link does not contain a position. In Google Maps, open the place, then copy the long address from your browser.' : 'Paste a Google Maps link, or use the button if you are there now.'}>
          <Input value={where} onChange={(event) => setWhere(event.target.value)} autoFocus />
        </Field>
        <Button icon={LocateFixed} busy={locating} onClick={() => locate()}>Use where I am now</Button>
        <Field label="Name of the place" optional><Input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} /></Field>
        <Field label="Address" optional><Input value={address} onChange={(event) => setAddress(event.target.value)} maxLength={300} /></Field>
      </div>
    </Dialog>
  );
}

// ---- Contact card

export function SendContact({ chat, onClose, deliver }: PanelProps & { deliver: Deliver }) {
  const [person, setPerson] = useState({ name: '', phone: '', email: '', company: '' });
  const set = (key: keyof typeof person) => (event: React.ChangeEvent<HTMLInputElement>) => setPerson({ ...person, [key]: event.target.value });
  const [send, busy] = useAction(async () => {
    if (!person.name.trim() || !person.phone.trim()) throw new Error('Enter a name and a phone number.');
    await deliver({ type: 'contacts', contacts: [person] });
    onClose();
  });
  return (
    <Dialog title="Send a contact" onClose={onClose} onSubmit={send} footer={<Button kind="primary" type="submit" icon={ArrowUp} busy={busy}>Send to {firstName(chat.contact.name)}</Button>}>
      <div className="form">
        <Field label="Name"><Input value={person.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Phone number"><Input type="tel" value={person.phone} onChange={set('phone')} placeholder="+91 98765 43210" /></Field>
        <Field label="Email" optional><Input type="email" value={person.email} onChange={set('email')} /></Field>
        <Field label="Company" optional><Input value={person.company} onChange={set('company')} /></Field>
      </div>
    </Dialog>
  );
}

// ---- Questions with a special button in WhatsApp

const ASK = {
  location: { title: 'Ask for their location', type: 'location_request', text: 'Please share your location so we can deliver to the right place.', hint: 'They get a button that opens the map in WhatsApp.' },
  address: { title: 'Ask for their address', type: 'address_request', text: 'Please tap below to fill in your delivery address.', hint: 'They get a short address form inside WhatsApp.' },
};

export function AskCustomer({ chat, what, onClose, deliver }: PanelProps & { what: keyof typeof ASK; deliver: Deliver }) {
  const { title, type, hint, text: start } = ASK[what];
  const [text, setText] = useState(start);
  const [send, busy] = useAction(async () => {
    await deliver({ type, text, ...(what === 'address' && { country: 'IN', values: { name: chat.contact.name, phone_number: chat.contact.waId ?? '' } }) });
    onClose();
  });
  return (
    <Dialog title={title} size="small" onClose={onClose} onSubmit={send} footer={<Button kind="primary" type="submit" icon={ArrowUp} busy={busy}>Send</Button>}>
      <Field label="Message" hint={hint}><TextArea value={text} onChange={(event) => setText(event.target.value)} max={1024} autoFocus /></Field>
    </Dialog>
  );
}
