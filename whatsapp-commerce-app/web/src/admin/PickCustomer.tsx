import { useState } from 'react';
import { post } from '../lib/api';
import { count } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import type { Conversation } from '../lib/types';
import { Avatar, Button, Dialog, Field, Input, Pending, useAction } from '../ui/kit';
import { useContacts } from './data';

/** Finds a customer by name or number, or adds a new one, and opens their chat. */
export function PickCustomer({ title, action, onClose, onPick }: { title: string; action: string; onClose: () => void; onPick: (chat: Conversation) => void }) {
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const people = useContacts({ q: useDebounced(q.trim()), limit: 30 });
  const { data } = people;
  const isPhone = /^[+\d][\d\s()-]{6,}$/.test(q.trim());
  const [start, busy] = useAction(async (body: Record<string, string>) => onPick(await post<Conversation>('/conversations', body)));
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="form">
        <Field label="Name or phone number" hint="For someone new, type the whole number with its country code, such as +91 98765 43210.">
          <Input type="search" value={q} onChange={(event) => setQ(event.target.value)} autoFocus />
        </Field>
        {isPhone && data?.total === 0 && (
          <div className="new-number">
            <Field label="Their name" optional><Input value={name} onChange={(event) => setName(event.target.value)} /></Field>
            <Button kind="primary" busy={busy} onClick={() => start({ phone: q, name })}>{action} {q.trim()}</Button>
          </div>
        )}
        <div>
          {!data && <Pending of={people} />}
          {data?.contacts.map((c) => (
            <button key={c.id} type="button" className="person-row" onClick={() => start({ contactId: c.id })}>
              <Avatar name={c.name} size={40} />
              <span><strong>{c.name}</strong><small>{c.phone || (c.username && `@${c.username}`)}</small></span>
            </button>
          ))}
          {data && data.total > data.contacts.length && <p className="hint">{count(data.total - data.contacts.length)} more. Type a name to find them.</p>}
        </div>
      </div>
    </Dialog>
  );
}
