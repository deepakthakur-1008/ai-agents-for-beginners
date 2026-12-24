import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Tag } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { get, patch, post } from '../lib/api';
import { dateOf, money, plural } from '../lib/format';
import type { Contact, Label, Order } from '../lib/types';
import { Avatar, Button, Field, IconButton, Input, LabelTag, Pill, Popover, Switch, TextArea, cx, toast, toastError, useAction } from '../ui/kit';
import { useLabels, useMe } from './data';
import { StatusPill } from './orders';

export const useContact = (id: string) => useQuery({ queryKey: ['contact', id], queryFn: () => get<Contact & { recentOrders: Order[] }>(`/contacts/${id}`) });

/** Everything about a customer. Shown next to their chat and in the customer list. */
export function ContactInfo({ contact, children }: { contact: Contact; children?: React.ReactNode }) {
  const { currency, practising } = useMe();
  const [editing, setEditing] = useState(false);
  const { data } = useContact(contact.id);
  const change = (values: Partial<Contact>) => patch(`/contacts/${contact.id}`, values).catch(toastError);
  const { marketing, optInAt, optInSource, optedOutAt } = contact;
  return (
    <>
      <div className="details-top">
        <Avatar name={contact.name} size={76} />
        <h2>{contact.name}</h2>
        {contact.practice && !practising && <Pill>Practice customer</Pill>}
        <p className="muted">{[contact.phone, contact.username && `@${contact.username}`].filter(Boolean).join(' · ') || 'Hides their number'}</p>
        {contact.savedName && contact.profileName && contact.savedName !== contact.profileName && <p className="hint">Calls themselves {contact.profileName}</p>}
        <p>{data?.orders ? `${plural(data.orders, 'order')}, ${money(data.spent ?? 0, currency)}` : 'No orders yet'}</p>
      </div>
      {editing ? <EditContact contact={contact} onDone={() => setEditing(false)} /> : (
        <section>
          <h3>About <Button small kind="quiet" icon={Pencil} onClick={() => setEditing(true)}>Edit</Button></h3>
          <dl className="facts">
            <div><dt>Email</dt><dd>{contact.email || 'Not added'}</dd></div>
            <div><dt>Address</dt><dd className="lines">{contact.address || 'Not added'}</dd></div>
            <div><dt>Added</dt><dd>{dateOf(contact.createdAt)}</dd></div>
          </dl>
        </section>
      )}
      <Labels contact={contact} />
      <Notes key={contact.id} contact={contact} />
      <section>
        <h3>Orders</h3>
        {data?.recentOrders.length ? (
          <ul className="mini-orders">
            {data.recentOrders.slice(0, 5).map((o) => (
              <li key={o.id}><Link href={`/orders/${o.id}`}><b>{o.label}</b><span>{money(o.total, o.currency)}{o.practice && !contact.practice && <small> practice</small>}</span><StatusPill order={o} /></Link></li>
            ))}
          </ul>
        ) : <p className="hint">Orders from this customer will show here.</p>}
      </section>
      <section className="form">
        <h3>Messages they agreed to</h3>
        <Switch label="Order updates" checked={contact.updates} onChange={(updates) => change({ updates })} />
        <Switch
          label="Offers"
          hint={marketing ? `Agreed${optInAt ? ` ${dateOf(optInAt)}` : ''}${optInSource ? `, ${optInSource}` : ''}` : optedOutAt ? `Asked to stop ${dateOf(optedOutAt)}` : 'Only switch this on if they told you yes'}
          checked={marketing}
          onChange={(next) => change({ marketing: next })}
        />
      </section>
      {children}
    </>
  );
}

function EditContact({ contact, onDone }: { contact: Contact; onDone: () => void }) {
  const [values, setValues] = useState({ name: contact.savedName || contact.profileName, email: contact.email, address: contact.address });
  const [save, busy] = useAction(async () => {
    await patch(`/contacts/${contact.id}`, values);
    onDone();
  }, 'Saved');
  return (
    <form className="form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Field label="Name"><Input value={values.name} onChange={(event) => setValues({ ...values, name: event.target.value })} autoFocus /></Field>
      <Field label="Email"><Input type="email" value={values.email} onChange={(event) => setValues({ ...values, email: event.target.value })} /></Field>
      <Field label="Address"><TextArea value={values.address} onChange={(event) => setValues({ ...values, address: event.target.value })} /></Field>
      <div className="buttons"><Button kind="primary" type="submit" busy={busy}>Save</Button><Button onClick={onDone}>Cancel</Button></div>
    </form>
  );
}

function Labels({ contact }: { contact: Contact }) {
  const { data: all = [] } = useLabels();
  const [name, setName] = useState('');
  const own = contact.labels.map((l) => l.id);
  const set = (labels: string[]) => patch(`/contacts/${contact.id}`, { labels });
  const add = async () => {
    if (!name.trim()) return;
    const label = await post<Label>('/labels', { name });
    setName('');
    await set([...own, label.id]);
  };
  return (
    <section>
      <h3>Labels
        <Popover trigger={<Button small kind="quiet" icon={Tag}>Change</Button>}>
          {() => (
            <div className="label-menu">
              {all.map((l) => {
                const on = own.includes(l.id);
                return <button key={l.id} type="button" aria-pressed={on} className={cx(on && 'on')} onClick={() => set(on ? own.filter((id) => id !== l.id) : [...own, l.id]).catch(toastError)}><LabelTag {...l} /></button>;
              })}
              <form onSubmit={(event) => { event.preventDefault(); add().catch(toastError); }}>
                <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="New label" aria-label="New label" maxLength={30} />
                <IconButton label="Add label" icon={Plus} type="submit" />
              </form>
            </div>
          )}
        </Popover>
      </h3>
      {contact.labels.length ? <p className="label-list">{contact.labels.map((l) => <LabelTag key={l.id} {...l} />)}</p> : <p className="hint">Group customers, for example Regular or Wholesale.</p>}
    </section>
  );
}

function Notes({ contact }: { contact: Contact }) {
  const [text, setText] = useState(contact.notes);
  const save = () => {
    if (text.trim() !== contact.notes) patch(`/contacts/${contact.id}`, { notes: text }).then(() => toast('Note saved'), toastError);
  };
  return (
    <section>
      <Field label="Notes about this customer" hint="Only your team sees this."><TextArea value={text} onChange={(event) => setText(event.target.value)} onBlur={save} placeholder="Likes blue. Has a dog, so deliver to the side gate." /></Field>
    </section>
  );
}
