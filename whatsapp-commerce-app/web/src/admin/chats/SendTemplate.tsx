import { ArrowUp, FileType2, Images } from 'lucide-react';
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { mediaUrl, post } from '../../lib/api';
import { firstName, money } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import { uploadFile } from '../../lib/media';
import type { Message, Order, Template } from '../../lib/types';
import { Button, Dialog, Empty, Field, Input, Loading, Select, cx, toast, toastError, useAction } from '../../ui/kit';
import { useContact } from '../ContactInfo';
import { useCoupons, useMe, useTemplates } from '../data';
import type { PanelProps } from './attach';
import { Preview } from './SendInteractive';

export const templateTitle = (t: Pick<Template, 'name'>) => {
  const words = t.name.replaceAll('_', ' ');
  return words[0]!.toUpperCase() + words.slice(1);
};

/** The photo at the top of a template can be another one every time. */
export const needsPhoto = ({ header }: Template) => Boolean(header && header.type !== 'text' && !header.media);

export function HeaderPhoto({ template: { header }, photo, onPhoto }: { template: Template; photo: string; onPhoto: (id: string) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  if (!header || header.type === 'text') return null;
  const shown = photo || header.media;
  return (
    <div className="photo-pick">
      {shown && <img src={mediaUrl(shown)} alt="Photo in the message" />}
      <Button small icon={Images} onClick={() => picker.current!.click()}>{shown ? 'Change photo' : 'Choose a photo'}</Button>
      <input
        ref={picker} type="file" accept="image/*" hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) uploadFile(file, 'photo').then((saved) => onPhoto(saved.id), toastError);
          event.target.value = '';
        }}
      />
    </div>
  );
}

const about = (t: Template, what: string) => t.variables.some((v) => v.name === what);

/** Everything a template may want to know about an order, so nobody has to copy numbers. */
const fromOrder = (order: Order | undefined): Record<string, string> => (order ? {
  order: order.label,
  total: money(order.total, order.currency),
  delivery: [order.courier, order.trackingNumber && `number ${order.trackingNumber}`].filter(Boolean).join(', ') || 'see the link below',
  link: order.pageUrl.split('/').pop()!,
} : {});

export function SendTemplate({ chat, onClose }: PanelProps) {
  const { contact } = chat;
  const { data: templates } = useTemplates();
  const { data: details } = useContact(contact.id);
  const [id, setId] = useState('');
  const orders = details?.recentOrders ?? [];
  // Reminders of a cart are sent from the list of carts left behind, where the cart is known.
  const usable = (templates ?? []).filter((t) => t.status === 'APPROVED' && t.category !== 'AUTHENTICATION' && !about(t, 'items') && (orders.length > 0 || !about(t, 'order')));
  // Offers may only go to people who agreed to them.
  const offered = usable.filter((t) => t.category === 'UTILITY' || contact.marketing);
  const chosen = usable.find((t) => t.id === id);
  if (chosen) return <FillTemplate key={id} template={chosen} chat={chat} orders={orders} onBack={() => setId('')} onClose={onClose} />;
  return (
    <Dialog title="Send a template" onClose={onClose}>
      {!templates || !details ? <Loading /> : offered.length ? (
        <ul className="template-list">
          {offered.map((t) => (
            <li key={t.id}><button type="button" onClick={() => setId(t.id)}><strong>{templateTitle(t)}</strong><span>{t.text.replace(/\{\{(\w+)\}\}/g, (_, name) => `[${name.replaceAll('_', ' ')}]`)}</span></button></li>
          ))}
        </ul>
      ) : (
        <Empty icon={FileType2} title="No approved templates yet" action={<Link href="/marketing/templates" className="btn primary">Go to templates</Link>}>Send the ready-made ones to WhatsApp for approval. It usually takes a few minutes.</Empty>
      )}
      {usable.length > offered.length && <p className="hint">Offer templates are hidden, because {firstName(contact.name)} has not agreed to receive offers.</p>}
    </Dialog>
  );
}

function FillTemplate({ template, chat, orders, onBack, onClose }: PanelProps & { template: Template; orders: Order[]; onBack: () => void }) {
  const { contact } = chat;
  const { store } = useMe();
  const { data: coupons = [] } = useCoupons();
  const [orderId, setOrderId] = useState(orders[0]?.id ?? '');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState('');
  const known: Record<string, string | undefined> = {
    name: firstName(contact.name).replace(/^[+\d@].*/, 'there'),
    store: store.name,
    // Real customers cannot use an offer that only exists for practising.
    code: coupons.find((c) => c.active && (contact.practice || !c.practice))?.code,
    ...(about(template, 'order') && fromOrder(orders.find((o) => o.id === orderId))),
  };
  const values = Object.fromEntries(template.variables.map((v) => [v.key, typed[v.key] ?? known[v.name] ?? '']));
  const settled = JSON.parse(useDebounced(JSON.stringify(values), 300)) as typeof values;
  const filled = Object.fromEntries(template.variables.map((v) => [v.key, settled[v.key] || v.example || '…']));
  const { data: preview } = useQuery({
    queryKey: ['template-preview', template.id, filled, photo],
    queryFn: () => post<Record<string, unknown> & { type: string }>('/templates/preview', { templateId: template.id, values: filled, headerMedia: photo || undefined }),
    placeholderData: (before) => before,
  });
  // The end of a link to an order means nothing to people, so it is only asked for when the app does not know it.
  const asked = template.variables.filter((v) => v.name !== 'link' || !known.link);
  const [send, busy] = useAction(async () => {
    if (needsPhoto(template) && !photo) throw new Error('Choose a photo.');
    const empty = asked.find((v) => !values[v.key]?.trim());
    if (empty) throw new Error(`Fill in “${empty.label}”.`);
    const sent = await post<Message>(`/conversations/${chat.id}/template`, { templateId: template.id, values, headerMedia: photo || undefined });
    if (sent.status !== 'failed') toast('Template sent');
    onClose();
  });
  return (
    <Dialog title={templateTitle(template)} size="wide" onClose={onClose} onSubmit={send} footer={<><Button onClick={onBack}>Choose another</Button><Button kind="primary" type="submit" icon={ArrowUp} busy={busy}>Send to {firstName(contact.name)}</Button></>}>
      <div className={cx((asked.length > 0 || template.header) && 'with-preview')}>
        <div className="form">
          <HeaderPhoto template={template} photo={photo} onPhoto={setPhoto} />
          {about(template, 'order') && (
            <Field label="Which order is it about?">
              <Select value={orderId} onChange={(event) => { setOrderId(event.target.value); setTyped({}); }}>
                {orders.map((o) => <option key={o.id} value={o.id}>{o.label}, {money(o.total, o.currency)}</option>)}
              </Select>
            </Field>
          )}
          {asked.map((v) => (
            <Field key={v.key} label={v.label} hint={!known[v.name] && v.example && `For example: ${v.example}`}>
              <Input value={values[v.key]} onChange={(event) => setTyped({ ...typed, [v.key]: event.target.value })} />
            </Field>
          ))}
        </div>
        {preview && <Preview message={preview} />}
      </div>
    </Dialog>
  );
}
