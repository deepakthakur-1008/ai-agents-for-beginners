import { ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Bubble } from '../../chat/Bubble';
import { firstName } from '../../lib/format';
import type { Message } from '../../lib/types';
import { Button, Dialog, Field, IconButton, Input, Segmented, Select, TextArea, useAction } from '../../ui/kit';
import { useSettings } from '../data';
import type { Deliver, PanelProps } from './attach';

type Kind = 'buttons' | 'list' | 'cta' | 'call_button';
const HINT: Record<Kind, string> = {
  buttons: 'Up to three buttons. The customer taps one to answer.',
  list: 'One button that opens up to ten choices.',
  cta: 'One button that opens a web page.',
  call_button: 'One button that calls you on WhatsApp. The call is free for you and for them.',
};
const DAY = 24 * 60;

/** Shows a message as the customer will see it, before it is sent. */
export function Preview({ message }: { message: Record<string, unknown> & { type: string } }) {
  const { type, ...content } = message;
  const sample = {
    id: 'preview', wamid: null, conversationId: '', direction: 'out', type, content, status: 'read', error: null, sentBy: null, replyTo: null, reactions: { customer: null, ours: null },
    starred: false, edited: false, deleted: false, campaignId: null, at: Date.now(), deliveredAt: null, readAt: null,
  } as Message;
  return (
    <figure className="preview wall">
      <figcaption>What they will see</figcaption>
      <Bubble message={sample} mine={false} names={{ customer: '', shop: '' }} />
    </figure>
  );
}

export function SendInteractive({ chat, onClose, deliver }: PanelProps & { deliver: Deliver }) {
  const [kind, setKind] = useState<Kind>('buttons');
  const [text, setText] = useState('');
  const [footer, setFooter] = useState('');
  const [buttons, setButtons] = useState(['', '']);
  const [open, setOpen] = useState('Choose');
  const [rows, setRows] = useState([{ title: '', description: '' }, { title: '', description: '' }]);
  const [link, setLink] = useState({ label: '', url: '' });
  const [call, setCall] = useState({ label: 'Call now', minutes: 7 * DAY });
  const { data: settings } = useSettings();
  const url = link.url && !/^https?:\/\//.test(link.url) ? `https://${link.url}` : link.url;
  const message = {
    type: kind,
    text,
    ...(footer.trim() && kind !== 'call_button' && { footer: footer.trim() }),
    ...(kind === 'buttons' && { buttons: buttons.filter((b) => b.trim()).map((title) => ({ title: title.trim() })) }),
    ...(kind === 'list' && { button: open.trim(), sections: [{ rows: rows.filter((r) => r.title.trim()).map((r) => ({ title: r.title.trim(), description: r.description.trim() })) }] }),
    ...(kind === 'cta' && { label: link.label.trim(), url }),
    ...(kind === 'call_button' && { label: call.label.trim(), minutes: call.minutes }),
  };
  const [send, busy] = useAction(async () => {
    await deliver(message);
    onClose();
  });
  return (
    <Dialog title="Send buttons or a menu" size="wide" onClose={onClose} onSubmit={send} footer={<Button kind="primary" type="submit" icon={ArrowUp} busy={busy}>Send to {firstName(chat.contact.name)}</Button>}>
      <div className="with-preview">
        <div className="form">
          <Segmented
            label="Kind" value={kind} onChange={setKind}
            options={[{ value: 'buttons', label: 'Buttons' }, { value: 'list', label: 'Menu' }, { value: 'cta', label: 'Link' }, ...(settings?.calls.enabled ? [{ value: 'call_button' as const, label: 'Call' }] : [])]}
          />
          <Field label="Message" hint={HINT[kind]}><TextArea value={text} onChange={(event) => setText(event.target.value)} max={1024} autoFocus /></Field>
          {kind === 'buttons' && (
            <div className="form tight">
              {buttons.map((title, index) => (
                <div key={index} className="with-remove">
                  <Input aria-label={`Button ${index + 1}`} placeholder={`Button ${index + 1}`} maxLength={20} value={title} onChange={(event) => setButtons(buttons.with(index, event.target.value))} />
                  {buttons.length > 1 && <IconButton label="Remove" icon={Trash2} onClick={() => setButtons(buttons.toSpliced(index, 1))} />}
                </div>
              ))}
              {buttons.length < 3 && <Button kind="quiet" small icon={Plus} onClick={() => setButtons([...buttons, ''])}>Add a button</Button>}
            </div>
          )}
          {kind === 'list' && (
            <>
              <Field label="Button that opens the menu"><Input value={open} maxLength={20} onChange={(event) => setOpen(event.target.value)} /></Field>
              <div className="form tight">
                {rows.map((row, index) => (
                  <div key={index} className="with-remove">
                    <Input aria-label={`Choice ${index + 1}`} placeholder={`Choice ${index + 1}`} maxLength={24} value={row.title} onChange={(event) => setRows(rows.with(index, { ...row, title: event.target.value }))} />
                    <Input aria-label={`More about choice ${index + 1}`} placeholder="More about it (optional)" maxLength={72} value={row.description} onChange={(event) => setRows(rows.with(index, { ...row, description: event.target.value }))} />
                    {rows.length > 1 && <IconButton label="Remove" icon={Trash2} onClick={() => setRows(rows.toSpliced(index, 1))} />}
                  </div>
                ))}
                {rows.length < 10 && <Button kind="quiet" small icon={Plus} onClick={() => setRows([...rows, { title: '', description: '' }])}>Add a choice</Button>}
              </div>
            </>
          )}
          {kind === 'cta' && (
            <div className="row">
              <Field label="Button"><Input value={link.label} maxLength={20} placeholder="Open the page" onChange={(event) => setLink({ ...link, label: event.target.value })} /></Field>
              <Field label="Link"><Input type="url" value={link.url} placeholder="https://" onChange={(event) => setLink({ ...link, url: event.target.value })} /></Field>
            </div>
          )}
          {kind === 'call_button' ? (
            <div className="row">
              <Field label="Button"><Input value={call.label} maxLength={20} onChange={(event) => setCall({ ...call, label: event.target.value })} /></Field>
              <Field label="The button works for">
                <Select value={call.minutes} onChange={(event) => setCall({ ...call, minutes: Number(event.target.value) })}>
                  <option value={DAY}>1 day</option><option value={7 * DAY}>7 days</option><option value={30 * DAY}>30 days</option>
                </Select>
              </Field>
            </div>
          ) : <Field label="Small print" optional><Input value={footer} maxLength={60} onChange={(event) => setFooter(event.target.value)} /></Field>}
        </div>
        <Preview message={{ ...message, text: text || 'Your message' }} />
      </div>
    </Dialog>
  );
}
