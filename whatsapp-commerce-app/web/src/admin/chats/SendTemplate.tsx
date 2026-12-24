import { useQuery } from '@tanstack/react-query';
import { ArrowUp, FileType2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { get, post } from '../../lib/api';
import { firstName, money } from '../../lib/format';
import { useDebounced } from '../../lib/hooks';
import type { Contact, Message, Order, Template } from '../../lib/types';
import { Button, Dialog, Empty, Field, Input, Loading, Select, cx, toast, useAction } from '../../ui/kit';
import { useMe, useTemplates } from '../data';
import type { PanelProps } from './attach';
import { Preview } from './SendInteractive';

export const templateTitle = (t: Pick<Template, 'name'>) => {
  const words = t.name.replaceAll('_', ' ');
  return words[0]!.toUpperCase() + words.slice(1);
};

/** Fills in everything about an order at once, so nobody has to copy numbers. */
const fromOrder = (order: Order): Record<string, string> => ({
  order: order.label,
  total: money(order.total, order.currency),
  delivery: [order.courier, order.trackingNumber && `number ${order.trackingNumber}`].filter(Boolean).join(', ') || 'see the link below',
  link: order.pageUrl.split('/').pop()!,
});

export function SendTemplate({ chat, onClose }: PanelProps) {
  const { contact } = chat;
  const { store } = useMe();
  const { data: templates } = useTemplates();
  const [id, setId] = useState('');
  const usable = (templates ?? []).filter((t) => t.status === 'APPROVED' && t.category !== 'AUTHENTICATION');
  // Offers may only go to people who agreed to them.
  const offered = usable.filter((t) => t.category === 'UTILITY' || contact.marketing);
  const chosen = usable.find((t) => t.id === id);
  if (!chosen) {
    return (
      <Dialog title="Send a template" onClose={onClose}>
        {!templates ? <Loading /> : offered.length ? (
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
  return <FillTemplate key={id} template={chosen} chat={chat} shopName={store.name} onBack={() => setId('')} onClose={onClose} />;
}

function FillTemplate({ template, chat, shopName, onBack, onClose }: PanelProps & { template: Template; shopName: string; onBack: () => void }) {
  const { contact } = chat;
  const needsOrder = template.variables.some((v) => v.name === 'order');
  const { data: details } = useQuery({ queryKey: ['contact', contact.id], queryFn: () => get<Contact>(`/contacts/${contact.id}`), enabled: needsOrder });
  const known: Record<string, string> = { name: firstName(contact.name).replace(/^[+\d@].*/, 'there'), store: shopName };
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(template.variables.map((v) => [v.key, known[v.name] ?? ''])));
  const settled = useDebounced(values, 300);
  const filled = Object.fromEntries(template.variables.map((v) => [v.key, settled[v.key] || v.example || '…']));
  const { data: preview } = useQuery({
    queryKey: ['template-preview', template.id, filled],
    queryFn: () => post<Record<string, unknown> & { type: string }>('/templates/preview', { templateId: template.id, values: filled }),
    placeholderData: (before) => before,
  });
  const [send, busy] = useAction(async () => {
    const empty = template.variables.find((v) => !values[v.key]?.trim());
    if (empty) throw new Error(`Fill in “${empty.label}”.`);
    const sent = await post<Message>(`/conversations/${chat.id}/template`, { templateId: template.id, values });
    if (sent.status !== 'failed') toast('Template sent');
    onClose();
  });
  const applyOrder = (id: string) => {
    const order = details?.recentOrders?.find((o) => o.id === id);
    if (!order) return;
    const facts = fromOrder(order);
    setValues({ ...values, ...Object.fromEntries(template.variables.filter((v) => facts[v.name]).map((v) => [v.key, facts[v.name]!])) });
  };
  return (
    <Dialog title={templateTitle(template)} size="wide" onClose={onClose} onSubmit={send} footer={<><Button onClick={onBack}>Choose another</Button><Button kind="primary" type="submit" icon={ArrowUp} busy={busy}>Send to {firstName(contact.name)}</Button></>}>
      <div className={cx(template.variables.length > 0 && 'with-preview')}>
        <div className="form">
          {needsOrder && Boolean(details?.recentOrders?.length) && (
            <Field label="Fill in from an order">
              <Select defaultValue="" onChange={(event) => applyOrder(event.target.value)}>
                <option value="" disabled>Choose an order</option>
                {details!.recentOrders!.map((o) => <option key={o.id} value={o.id}>{o.label}, {money(o.total, o.currency)}, {o.status}</option>)}
              </Select>
            </Field>
          )}
          {template.variables.map((v) => (
            <Field key={v.key} label={v.label} hint={v.example && `For example: ${v.example}`}>
              <Input value={values[v.key] ?? ''} onChange={(event) => setValues({ ...values, [v.key]: event.target.value })} />
            </Field>
          ))}
        </div>
        {preview && <Preview message={preview} />}
      </div>
    </Dialog>
  );
}
