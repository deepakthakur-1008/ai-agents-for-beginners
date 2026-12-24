import {
  ArrowUp, Contact as ContactIcon, ExternalLink, FileText, FileType2, House, Images, LayoutList, Lock, MapPin, MapPinned, MessageSquareReply, Mic, Package, PhoneCall, Plus, ShoppingBag, Smile, StickyNote, Trash2, X, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Link } from 'wouter';
import { TypeIcon } from '../../chat/Bubble';
import { post, upload } from '../../lib/api';
import { firstName, seconds, waLink } from '../../lib/format';
import { useMedia, useNow } from '../../lib/hooks';
import { recordVoice, type Recorder } from '../../lib/media';
import type { ConversationDetails, Message } from '../../lib/types';
import { Button, Dialog, Empty, IconButton, Popover, Segmented, ask, cx, toast, toastError } from '../../ui/kit';
import { callCustomer } from '../calls';
import { useMe, useQuickReplies } from '../data';
import { AskCustomer, SendContact, SendFiles, SendLocation } from './attach';
import { CreateOrder, SendProducts } from './selling';
import { EmojiPicker } from './EmojiPicker';
import { SendInteractive } from './SendInteractive';
import { SendTemplate } from './SendTemplate';
import { Stickers } from './Stickers';

type Panel = 'saved' | 'products' | 'order' | 'interactive' | 'location' | 'contact' | 'template' | 'ask-location' | 'ask-address';

// What was typed in each chat stays there while you look at another one.
const drafts = new Map<string, string>();

export function Composer({ chat, replyTo, onReply }: { chat: ConversationDetails; replyTo: Message | null; onReply: (message: Message | null) => void }) {
  const { id, contact } = chat;
  const { connected, store } = useMe();
  const now = useNow(15_000);
  const touch = useMedia('(pointer: coarse)');
  const small = useMedia('(max-width: 760px)');
  const [text, setText] = useState(drafts.get(id) ?? '');
  const [note, setNote] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [recorder, setRecorder] = useState<Recorder | null>(null);
  const [dropping, setDropping] = useState(false);
  const [pick, setPick] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const typedAt = useRef(0);
  const answering = useRef(replyTo);
  answering.current = replyTo;
  const { data: saved = [] } = useQuickReplies();

  const open = (chat.windowEndsAt ?? 0) > now;
  // Practice customers live on the practice phone, real ones behind a connected number.
  const blockedBy = contact.blocked ? 'blocked' : contact.practice && connected ? 'practice' : !contact.practice && !connected ? 'offline' : !open ? 'window' : null;

  useEffect(() => {
    drafts.set(id, text);
  }, [id, text]);
  useEffect(() => {
    if (!touch) area.current?.focus();
  }, [id, touch, note, replyTo]);
  useEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 180)}px`;
  }, [text, note, blockedBy, recorder]);

  // Files can be dropped anywhere on the chat.
  useEffect(() => {
    const target = box.current?.closest<HTMLElement>('.chat');
    if (!target || blockedBy) return;
    let depth = 0;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
    const enter = (event: DragEvent) => hasFiles(event) && ++depth && setDropping(true);
    const over = (event: DragEvent) => hasFiles(event) && event.preventDefault();
    const leave = (event: DragEvent) => {
      if (hasFiles(event) && --depth <= 0) setDropping(false);
    };
    const drop = (event: DragEvent) => {
      event.preventDefault();
      depth = 0;
      setDropping(false);
      if (event.dataTransfer?.files.length) setFiles([...event.dataTransfer.files]);
    };
    target.addEventListener('dragenter', enter);
    target.addEventListener('dragover', over);
    target.addEventListener('dragleave', leave);
    target.addEventListener('drop', drop);
    return () => {
      target.removeEventListener('dragenter', enter);
      target.removeEventListener('dragover', over);
      target.removeEventListener('dragleave', leave);
      target.removeEventListener('drop', drop);
    };
  }, [blockedBy]);

  const deliver = async (message: Record<string, unknown>) => {
    const target = answering.current;
    // When several files go out, only the first one answers that message.
    answering.current = null;
    onReply(null);
    try {
      await post(`/conversations/${id}/messages`, { message, replyTo: target?.id });
    } catch (error) {
      if (target) onReply(target);
      throw error;
    }
  };

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    try {
      if (note) await post(`/conversations/${id}/notes`, { text: body });
      else await deliver({ type: 'text', text: body });
    } catch (error) {
      // It comes back in front of whatever was typed in the meantime, also when another chat is open by now.
      const all = [body, drafts.get(id)].filter(Boolean).join('\n');
      drafts.set(id, all);
      setText(all);
      toastError(error);
    }
  };

  /** Nobody wants to say it all again, so a recording is kept until it has gone out or been thrown away. */
  const sendVoice = async (sound: Blob): Promise<void> => {
    try {
      const { id: media } = await upload(sound, { purpose: 'voice', filename: 'voice.ogg' });
      await deliver({ type: 'audio', media, voice: true });
    } catch (error) {
      const again = await ask({ title: 'Your voice message was not sent', text: error instanceof Error ? error.message : undefined, action: 'Try again', keep: 'Throw it away' });
      if (again) await sendVoice(sound);
    }
  };

  const write = (value: string) => {
    setText(value);
    setPick(0);
    if (note || !value || value.startsWith('/') || Date.now() - typedAt.current < 20_000) return;
    typedAt.current = Date.now();
    post(`/conversations/${id}/typing`).catch(() => {});
  };

  /** Puts something in where the cursor is. */
  const insert = (value: string) => {
    const element = area.current!;
    const { selectionStart: from, selectionEnd: to } = element;
    setText(text.slice(0, from) + value + text.slice(to));
    requestAnimationFrame(() => {
      // On a phone the keyboard would jump up after every emoji.
      if (!touch) element.focus();
      element.setSelectionRange(from + value.length, from + value.length);
    });
  };

  const typed = text.match(/^\/(\S*)$/)?.[1];
  const matches = typed === undefined || note ? [] : saved.filter((r) => r.shortcut.startsWith(typed.toLowerCase())).slice(0, 6);
  const filled = (reply: { text: string }) => reply.text.replaceAll('{name}', () => firstName(contact.name)).replaceAll('{store}', () => store.name);
  const takeSaved = (reply: { text: string }) => {
    setText(filled(reply));
    area.current?.focus();
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (matches.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      setPick((pick + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    } else if (matches.length && (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey))) {
      event.preventDefault();
      takeSaved(matches[pick] ?? matches[0]!);
    } else if (event.key === 'Enter' && !event.shiftKey && !touch) {
      event.preventDefault();
      void send();
    } else if (event.key === 'Escape' && replyTo) onReply(null);
  };
  const onPaste = (event: ClipboardEvent) => {
    const { files: pasted, types } = event.clipboardData;
    // Text copied from Word or Excel brings a picture of itself along. The text is what people mean.
    if (!pasted.length || note || (types.includes('text/plain') && types.includes('text/html'))) return;
    event.preventDefault();
    setFiles([...pasted]);
  };
  const choose = (accept: string) => {
    picker.current!.accept = accept;
    picker.current!.click();
  };

  const attachments: { label: string; icon: LucideIcon; onSelect: () => void }[] = [
    { label: 'Photos and videos', icon: Images, onSelect: () => choose('image/*,video/mp4,video/3gpp') },
    { label: 'File', icon: FileText, onSelect: () => choose('') },
    { label: 'Saved replies', icon: MessageSquareReply, onSelect: () => setPanel('saved') },
    { label: 'Products', icon: Package, onSelect: () => setPanel('products') },
    { label: 'Order', icon: ShoppingBag, onSelect: () => setPanel('order') },
    { label: 'Buttons or menu', icon: LayoutList, onSelect: () => setPanel('interactive') },
    { label: 'Template', icon: FileType2, onSelect: () => setPanel('template') },
    { label: 'Location', icon: MapPin, onSelect: () => setPanel('location') },
    { label: 'Contact', icon: ContactIcon, onSelect: () => setPanel('contact') },
    { label: 'Ask for location', icon: MapPinned, onSelect: () => setPanel('ask-location') },
    ...(store.country === 'IN' ? [{ label: 'Ask for address', icon: House, onSelect: () => setPanel('ask-address') }] : []),
    { label: 'Call, or ask to', icon: PhoneCall, onSelect: () => callCustomer(id, contact.name) },
  ];

  const tabs = (
    <Segmented
      label="What to write"
      value={note ? 'note' : 'reply'}
      onChange={(value) => setNote(value === 'note')}
      options={[{ value: 'reply', label: 'Reply' }, { value: 'note', label: 'Team note' }]}
    />
  );
  const shared = { chat, onClose: () => setPanel(null) };

  return (
    <div ref={box} className={cx('composer', note && 'noting')}>
      {dropping && <div className="drop"><Images aria-hidden /> Drop to send to {contact.name}</div>}
      {matches.length > 0 && (
        <ul className="saved" role="listbox" aria-label="Saved replies">
          {matches.map((reply, index) => (
            <li key={reply.id} role="option" aria-selected={index === pick}>
              <button type="button" onClick={() => takeSaved(reply)}><b>/{reply.shortcut}</b><span>{reply.text}</span></button>
            </li>
          ))}
        </ul>
      )}
      {replyTo && !note && !blockedBy && (
        <div className="replying">
          <span><b>Reply to {replyTo.direction === 'in' ? contact.name : 'your message'}</b><span><TypeIcon type={replyTo.type} />{replyTo.content.text ?? replyTo.content.caption ?? replyTo.content.title ?? replyTo.content.filename ?? ''}</span></span>
          <IconButton label="Do not reply to this" icon={X} onClick={() => onReply(null)} />
        </div>
      )}
      {recorder ? (
        <Recording
          recorder={recorder}
          onDone={(sound) => {
            setRecorder(null);
            if (sound) void sendVoice(sound);
          }}
        />
      ) : blockedBy && !note ? (
        <div className="closed">
          <Lock aria-hidden />
          <p>
            {blockedBy === 'blocked' && 'You blocked this person. Unblock them to write.'}
            {blockedBy === 'practice' && 'This is a practice customer, and the app is now sending to real people. Write to a real customer instead.'}
            {blockedBy === 'offline' && `WhatsApp is not connected yet, so messages cannot go out from here. You can write to ${firstName(contact.name)} from your own WhatsApp.`}
            {blockedBy === 'window' && (chat.windowEndsAt
              ? `${firstName(contact.name)} last wrote more than 24 hours ago. WhatsApp only allows an approved template now. When they answer, you can write freely again.`
              : 'This person has not written to you yet. WhatsApp asks businesses to start with an approved template.')}
          </p>
          <div>
            {blockedBy === 'window' && <Button kind="primary" icon={FileType2} onClick={() => setPanel('template')}>Send a template</Button>}
            {blockedBy === 'offline' && contact.waId && <a className="btn" href={waLink(contact.waId)} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden /><span>Open your WhatsApp</span></a>}
            {blockedBy === 'blocked' && <Button onClick={() => post(`/contacts/${contact.id}/block`, { blocked: false }).catch(toastError)}>Unblock</Button>}
            <Button kind="quiet" icon={StickyNote} onClick={() => setNote(true)}>Team note</Button>
          </div>
        </div>
      ) : (
        <>
          {tabs}
          <div className="write">
            {!note && (
              <Popover align="start" className="attach" trigger={<IconButton label="Attach" icon={Plus} />}>
                {(close) => (
                  <div className="attach-grid" role="menu">
                    {attachments.map(({ label, icon: Icon, onSelect }) => (
                      <button key={label} type="button" role="menuitem" onClick={() => { close(); onSelect(); }}><Icon aria-hidden /><span>{label}</span></button>
                    ))}
                  </div>
                )}
              </Popover>
            )}
            <Popover align="start" trigger={<IconButton label={note ? 'Emoji' : 'Emoji and stickers'} icon={Smile} />}>
              {(close) => (note ? <EmojiPicker onPick={insert} /> : <EmojiOrSticker onEmoji={insert} onSticker={(media) => { close(); deliver({ type: 'sticker', media }).catch(toastError); }} />)}
            </Popover>
            <textarea
              ref={area} rows={1} value={text} onChange={(event) => write(event.target.value)} onKeyDown={onKey} onPaste={onPaste}
              placeholder={note ? 'Only your team can see this' : small ? 'Message' : 'Write a message, or / for saved replies'} aria-label={note ? 'Team note' : 'Message'} maxLength={4096}
            />
            {text.trim() || note ? (
              <IconButton label={note ? 'Save note' : 'Send'} icon={ArrowUp} className="send" onClick={send} disabled={!text.trim()} />
            ) : (
              <IconButton label="Record a voice message" icon={Mic} onClick={() => recordVoice().then(setRecorder, toastError)} />
            )}
          </div>
        </>
      )}
      <input
        ref={picker} type="file" multiple hidden
        onChange={(event) => {
          setFiles([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      {files.length > 0 && <SendFiles files={files} chat={chat} deliver={deliver} onClose={() => setFiles([])} />}
      {panel === 'saved' && (
        <Dialog title="Saved replies" onClose={shared.onClose} footer={<Link className="btn" href="/automations">Change saved replies</Link>}>
          {saved.length ? (
            <ul className="template-list">
              {saved.map((reply) => <li key={reply.id}><button type="button" onClick={() => (shared.onClose(), insert(filled(reply)))}><strong>/{reply.shortcut}</strong><span>{filled(reply)}</span></button></li>)}
            </ul>
          ) : <Empty icon={MessageSquareReply} title="No saved replies yet">Save the answers you give often, and send them with two taps.</Empty>}
        </Dialog>
      )}
      {panel === 'products' && <SendProducts {...shared} />}
      {panel === 'order' && <CreateOrder {...shared} />}
      {panel === 'interactive' && <SendInteractive {...shared} deliver={deliver} />}
      {panel === 'location' && <SendLocation {...shared} deliver={deliver} />}
      {panel === 'contact' && <SendContact {...shared} deliver={deliver} />}
      {panel === 'template' && <SendTemplate {...shared} />}
      {panel?.startsWith('ask-') && <AskCustomer {...shared} what={panel.slice(4) as 'location' | 'address'} deliver={deliver} />}
    </div>
  );
}

function EmojiOrSticker({ onEmoji, onSticker }: { onEmoji: (emoji: string) => void; onSticker: (media: string) => void }) {
  const [tab, setTab] = useState<'emoji' | 'stickers'>('emoji');
  return (
    <div className="emoji-box">
      <Segmented label="Emoji or stickers" value={tab} onChange={setTab} options={[{ value: 'emoji', label: 'Emoji' }, { value: 'stickers', label: 'Stickers' }]} />
      {tab === 'emoji' ? <EmojiPicker onPick={onEmoji} /> : <Stickers onPick={onSticker} />}
    </div>
  );
}

function Recording({ recorder, onDone }: { recorder: Recorder; onDone: (sound: Blob | null) => void }) {
  const [started] = useState(Date.now);
  const [levels, setLevels] = useState<number[]>([]);
  const kept = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setLevels((list) => [...list.slice(-47), recorder.level()]), 90);
    return () => {
      clearInterval(timer);
      if (!kept.current) recorder.cancel();
    };
  }, [recorder]);
  const passed = (Date.now() - started) / 1000;
  const finish = async () => {
    if (passed < 0.6) return toast('Too short. Speak first, then press send.', 'bad');
    kept.current = true;
    onDone(await recorder.stop());
  };
  return (
    <div className="write recording-bar">
      <IconButton label="Throw away" icon={Trash2} onClick={() => { kept.current = true; recorder.cancel(); onDone(null); }} />
      <span className="time" role="timer">{seconds(passed)}</span>
      <span className="levels" aria-hidden>{levels.map((level, index) => <i key={index} style={{ height: `${10 + level * 90}%` }} />)}</span>
      <IconButton label="Send voice message" icon={ArrowUp} className="send" onClick={finish} />
    </div>
  );
}
