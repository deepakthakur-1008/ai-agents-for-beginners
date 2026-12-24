import { Ban, Download, FileUp, MessageCircle, Phone, Search, Tag, Trash2, UserPlus, UsersRound, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { isShortened } from '../../../core/lib/places.js';
import { decodeText } from '../../../core/lib/util.js';
import { get, post, queryText, remove } from '../lib/api';
import { downloadCsv, readContacts, type ImportRow } from '../lib/csv';
import { count, listTime, money, plural, toMajor, waLink } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import type { Contact, Conversation } from '../lib/types';
import { Avatar, Button, CheckBox, Dialog, Empty, Field, Input, Menu, Pending, Segmented, TextArea, ask, toast, toastError, useAction } from '../ui/kit';
import { callCustomer } from './calls';
import { ContactInfo, useContact } from './ContactInfo';
import { useContacts, useLabels, useMe } from './data';
import './chats/chats.css';
import './customers.css';

const PAGE = 50;
const FILTERS = [
  { value: 'all', label: 'Everyone' },
  { value: 'buyers', label: 'Have bought' },
  { value: 'marketing', label: 'Agreed to offers' },
  { value: 'stopped', label: 'Asked to stop' },
  { value: 'blocked', label: 'Blocked' },
];

export default function CustomersPage({ id }: { id: string | null }) {
  const [, go] = useLocation();
  const { currency } = useMe();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [label, setLabel] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [dialog, setDialog] = useState<'add' | 'import' | null>(null);
  const { data: labels = [] } = useLabels();
  const query = { q: useDebounced(q.trim()), filter, label };
  const people = useContacts({ ...query, limit });
  const { data } = people;
  const chosen = labels.find((l) => l.id === label);

  const [save, saving] = useAction(async () => {
    const people: Contact[] = [];
    for (let offset = 0; ; offset += 200) {
      const page = await get<{ total: number; contacts: Contact[] }>(`/contacts?${queryText({ ...query, limit: 200, offset })}`);
      people.push(...page.contacts);
      if (!page.contacts.length || people.length >= page.total) break;
    }
    downloadCsv('customers.csv', [
      ['Name', 'Phone', 'Email', 'Labels', 'Agreed to offers', 'Orders', `Spent (${currency})`, 'Address', 'Notes'],
      ...people.map((c) => [c.name, c.phone, c.email, c.labels.map((l) => l.name).join(', '), c.marketing ? 'Yes' : 'No', c.orders ?? 0, toMajor(c.spent ?? 0, currency), c.address, c.notes]),
    ]);
  });

  return (
    <div className="page">
      <div className="page-in">
        <header className="page-head">
          <div><h1>Customers</h1><p>{data ? `${plural(data.total, 'person', 'people')}${filter === 'all' && !label && !q ? '' : ' found'}` : ' '}</p></div>
          <Button icon={Download} busy={saving} onClick={save}>Download list</Button>
          <Button icon={FileUp} onClick={() => setDialog('import')}>Import</Button>
          <Button kind="primary" icon={UserPlus} onClick={() => setDialog('add')}>Add customer</Button>
        </header>
        <div className="tools">
          <div className="search">
            <Search aria-hidden />
            <input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Name, phone or email" aria-label="Search customers" />
            {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search"><X aria-hidden /></button>}
          </div>
          <Segmented label="Show" value={filter} onChange={(next) => (setFilter(next), setLimit(PAGE))} options={data?.practice || filter === 'practice' ? [...FILTERS, { value: 'practice', label: 'Practice' }] : FILTERS} />
          {labels.length > 0 && (
            <Menu
              trigger={<Button small icon={Tag}>{chosen?.name ?? 'Any label'}</Button>}
              items={[{ label: 'Any label', checked: !label, onSelect: () => setLabel('') }, ...labels.map((l) => ({ label: l.name, hint: plural(l.count ?? 0, 'person', 'people'), checked: l.id === label, onSelect: () => setLabel(l.id) }))]}
            />
          )}
        </div>
        {!data ? <Pending of={people} /> : data.contacts.length ? (
          <>
            <ul className="list">
              {data.contacts.map((c) => (
                <li key={c.id}>
                  <Link href={`/customers/${c.id}`} className="list-row customer-row">
                    <Avatar name={c.name} size={44} />
                    <span><strong>{c.name}</strong><small>{c.phone || (c.username && `@${c.username}`)}</small></span>
                    <span className="tags">{c.labels.map((l) => <i key={l.id}><b style={{ background: l.color }} />{l.name}</i>)}</span>
                    <span className="end num"><strong>{c.orders ? money(c.spent ?? 0, currency) : ''}</strong><small>{c.orders ? plural(c.orders, 'order') : 'No orders'}</small></span>
                    <small className="when">{c.lastMessageAt ? listTime(c.lastMessageAt) : 'No chat yet'}</small>
                  </Link>
                </li>
              ))}
            </ul>
            {data.total > data.contacts.length && <div className="more-row"><Button onClick={() => setLimit(limit + PAGE)}>Show more ({count(data.total - data.contacts.length)} left)</Button></div>}
          </>
        ) : (
          <Empty icon={UsersRound} title="Nobody here">{q || filter !== 'all' || label ? 'Try another filter or search.' : 'People are added when they write to you, order, or when you import a list.'}</Empty>
        )}
      </div>
      {id && <Customer id={id} onClose={() => go('/customers')} />}
      {dialog === 'add' && <AddCustomer onClose={() => setDialog(null)} onAdded={(added) => (setDialog(null), go(`/customers/${added}`))} />}
      {dialog === 'import' && <ImportCustomers onClose={() => setDialog(null)} />}
    </div>
  );
}

function Customer({ id, onClose }: { id: string; onClose: () => void }) {
  const [, go] = useLocation();
  const { owner, connected } = useMe();
  const found = useContact(id);
  const { data: contact } = found;
  const withChat = (then: (chat: Conversation) => void) => () => void post<Conversation>('/conversations', { contactId: id }).then(then, toastError);
  const block = async () => {
    const yes = contact!.blocked || (await ask({ title: `Block ${contact!.name}?`, text: 'They can no longer write to you on WhatsApp, and you cannot write to them.', action: 'Block', danger: true }));
    if (yes) await post(`/contacts/${id}/block`, { blocked: !contact!.blocked }).then(() => toast(contact!.blocked ? 'Unblocked' : 'Blocked'), toastError);
  };
  const erase = async () => {
    if (await ask({ title: `Delete everything about ${contact!.name}?`, text: 'Their chat, orders and details are deleted for good. Use this when someone asks you to remove their data.', action: 'Delete for good', danger: true })) {
      await remove(`/contacts/${id}`).then(() => (toast('Deleted'), onClose()), toastError);
    }
  };
  return (
    <Dialog
      title="Customer"
      size="side"
      onClose={onClose}
      footer={contact && (connected || contact.practice || !contact.waId ? (
        <>
          <Button icon={Phone} onClick={withChat((chat) => callCustomer(chat.id, contact.name))}>Call</Button>
          <Button kind="primary" icon={MessageCircle} onClick={withChat((chat) => go(`/chats/${chat.id}`))}>Open chat</Button>
        </>
      ) : (
        <>
          <a className="btn" href={`tel:+${contact.waId}`}><Phone aria-hidden /><span>Call</span></a>
          <a className="btn primary" href={waLink(contact.waId)} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden /><span>Write on your WhatsApp</span></a>
        </>
      ))}
    >
      {!contact ? <Pending of={found} /> : (
        <div className="details-body">
          <ContactInfo contact={contact}>
            <section>
              <div className="buttons">
                <Button small kind="danger" icon={Ban} onClick={block}>{contact.blocked ? 'Unblock' : 'Block'}</Button>
                {owner && <Button small kind="danger" icon={Trash2} onClick={erase}>Delete all their data</Button>}
              </div>
            </section>
          </ContactInfo>
        </div>
      )}
    </Dialog>
  );
}

function AddCustomer({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
  const [form, setForm] = useState({ name: '', phone: '', email: '', address: '', marketing: false });
  const [save, busy] = useAction(async () => {
    const { id, known } = await post<Contact & { known: boolean }>('/contacts', form);
    toast(known ? 'They were already in your list. What you filled in is saved.' : 'Customer added');
    onAdded(id);
  });
  return (
    <Dialog title="Add a customer" onClose={onClose} onSubmit={save} footer={<Button kind="primary" type="submit" busy={busy}>Add customer</Button>}>
      <div className="form">
        <Field label="Name"><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} autoFocus /></Field>
        <Field label="WhatsApp number" hint="With the country code, such as +91 98765 43210."><Input type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></Field>
        <Field label="Email" optional><Input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></Field>
        <Field label="Address" optional><TextArea value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></Field>
        <CheckBox checked={form.marketing} onChange={(marketing) => setForm({ ...form, marketing })}>They told me they want offers on WhatsApp</CheckBox>
      </div>
    </Dialog>
  );
}

interface Imported { added: number; updated: number; skipped: { line: number; phone: string }[] }

function ImportCustomers({ onClose }: { onClose: () => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [result, setResult] = useState<Imported | null>(null);
  const [problem, setProblem] = useState('');
  const read = async (file?: File) => {
    if (!file) return;
    if (/\.xlsx?$/i.test(file.name)) return setProblem('Open the file in Excel or Google Sheets, choose “Save as” or “Download”, and pick CSV.');
    const list = readContacts(decodeText(new Uint8Array(await file.arrayBuffer())));
    if (!list.some((r) => r.phone)) return setProblem('No phone numbers were found. The file needs a column called Phone.');
    const short = list.find((r) => isShortened(r.phone));
    if (short) return setProblem(`Excel shortened some phone numbers, such as ${short.phone}, so their last digits are missing. In Excel, mark the Phone column, choose Format Cells, Number, with 0 decimal places. Then save the file as CSV again.`);
    setProblem('');
    setRows(list);
  };
  const [send, busy] = useAction(async () => setResult(await post<Imported>('/contacts/import', { rows, agreed })));
  return (
    <Dialog
      title="Import customers"
      onClose={onClose}
      footer={result ? <Button kind="primary" onClick={onClose}>Done</Button> : rows && <Button kind="primary" busy={busy} onClick={send}>Import {plural(rows.length, 'customer')}</Button>}
    >
      {result ? (
        <div className="form">
          <p><b>{plural(result.added, 'customer')} added</b>{result.updated > 0 && `, ${count(result.updated)} already here and updated`}.</p>
          {result.skipped.length > 0 && (
            <div>
              <p>{plural(result.skipped.length, 'row was', 'rows were')} left out, because the phone number is not complete:</p>
              <ul className="skipped">{result.skipped.slice(0, 20).map((s) => <li key={s.line}>Line {s.line}: {s.phone || 'no number'}</li>)}</ul>
            </div>
          )}
        </div>
      ) : (
        <div className="form">
          {rows ? (
            <>
              <table className="mini-table">
                <thead><tr><th>Name</th><th>Phone</th><th>Labels</th></tr></thead>
                <tbody>{rows.slice(0, 5).map((r, index) => <tr key={index}><td>{r.name}</td><td>{r.phone}</td><td>{r.labels.replaceAll(',', ', ')}</td></tr>)}</tbody>
              </table>
              {rows.length > 5 && <p className="hint">and {count(rows.length - 5)} more</p>}
              <CheckBox checked={agreed} onChange={setAgreed}>
                These people agreed to get offers from me on WhatsApp
                <br /><span className="muted">Leave this off if you are not sure. WhatsApp limits or blocks shops that message people who did not agree.</span>
              </CheckBox>
            </>
          ) : (
            <>
              <p>Choose a CSV file from Excel, Google Sheets or Google Contacts. It needs a column called <b>Phone</b>. <b>Name</b>, <b>Email</b> and <b>Labels</b> are optional.</p>
              <button type="button" className="pick-file first" onClick={() => picker.current!.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => (event.preventDefault(), void read(event.dataTransfer.files[0]))}>
                <FileUp aria-hidden /><span>Choose a file</span><small>or drop it here</small>
              </button>
              {problem && <p className="problem" role="alert">{problem}</p>}
              <Button kind="quiet" icon={Download} onClick={() => downloadCsv('customers-example.csv', [['Name', 'Phone', 'Email', 'Labels'], ['Asha Rao', '+91 98765 43210', 'asha@example.com', 'Regular']])}>Download an example</Button>
            </>
          )}
          <input ref={picker} type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(event) => (void read(event.target.files?.[0]), (event.target.value = ''))} />
        </div>
      )}
    </Dialog>
  );
}
