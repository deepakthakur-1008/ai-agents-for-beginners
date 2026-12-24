import { Check, Download, MessageCircle, Phone, PhoneCall, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, Search, Settings2, Smartphone, Trash2, X, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { Player } from '../chat/Player';
import { mediaUrl, post, remove } from '../lib/api';
import { dayLabel, plural, timeOf } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import type { Call } from '../lib/types';
import { Avatar, Button, Empty, IconButton, Loading, Pill, Problem, Segmented, ask, cx, toast, toastError } from '../ui/kit';
import { openPhone } from './App';
import { callCustomer } from './calls';
import { useCallLog, useMe } from './data';
import { PickCustomer } from './PickCustomer';
import './calls.css';

type Kind = 'missed' | 'in' | 'out';
const kindOf = (call: Call): Kind => (call.direction === 'out' ? 'out' : call.status === 'missed' ? 'missed' : 'in');
const ICONS: Record<Kind, LucideIcon> = { missed: PhoneMissed, in: PhoneIncoming, out: PhoneOutgoing };
const NOTHING: Record<string, string> = { all: 'No calls yet', missed: 'You have not missed a call', in: 'Nobody has called you yet', out: 'You have not called anyone yet' };

interface Day { label: string; groups: Call[][] }

/** Like the call list on a phone: a heading for each day, and one line for several calls in a row from the same person. */
function byDay(calls: Call[]) {
  const days: Day[] = [];
  for (const call of calls) {
    const label = dayLabel(call.startedAt);
    if (days.at(-1)?.label !== label) days.push({ label, groups: [] });
    const { groups } = days.at(-1)!;
    const last = groups.at(-1)?.[0];
    const same = last && last.contact.id === call.contact.id && kindOf(last) === kindOf(call) && !last.recording && !call.recording && ![last, call].some((c) => ['ringing', 'active'].includes(c.status));
    if (same) groups.at(-1)!.push(call);
    else groups.push([call]);
  }
  return days;
}

export default function CallsPage() {
  const wanted = new URLSearchParams(useSearch()).get('show');
  const { owner, connected, practising } = useMe();
  const [filter, setFilter] = useState(wanted ?? 'all');
  const [q, setQ] = useState('');
  const [picking, setPicking] = useState(false);
  const search = useDebounced(q.trim());
  const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useCallLog({ filter, q: search });
  const calls = data?.pages.flatMap((page) => page.calls) ?? [];
  const missed = data?.pages.at(-1)?.missed ?? 0;
  const usable = connected || practising;
  return (
    <div className="page">
      <div className="page-in">
        <header className="page-head">
          <div><h1>Calls</h1><p>{!data ? ' ' : missed ? `${plural(missed, 'customer is', 'customers are')} waiting for you to call back` : 'Nobody is waiting for a call back'}</p></div>
          {owner && <Link className="btn" href="/settings/calls"><Settings2 aria-hidden /><span>Call settings</span></Link>}
          {usable && <Button kind="primary" icon={PhoneCall} onClick={() => setPicking(true)}>New call</Button>}
        </header>
        {(usable || calls.length > 0) && (
          <div className="tools">
            <div className="search">
              <Search aria-hidden />
              <input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Name or phone" aria-label="Search calls" />
              {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search"><X aria-hidden /></button>}
            </div>
            <Segmented
              label="Show" value={filter} onChange={setFilter}
              options={[{ value: 'all', label: 'All' }, { value: 'missed', label: 'Missed', count: missed }, { value: 'in', label: 'They called' }, { value: 'out', label: 'You called' }]}
            />
          </div>
        )}
        {error && !data ? <Problem error={error} retry={() => void refetch()} /> : !data ? <Loading /> : calls.length ? (
          <>
            {byDay(calls).map((day) => (
              <section key={day.label} className="call-day">
                <h2>{day.label}</h2>
                <ul className="list">{day.groups.map((group) => <Row key={group[0]!.id} group={group} />)}</ul>
              </section>
            ))}
            {hasNextPage && <div className="more-row"><Button busy={isFetchingNextPage} onClick={() => void fetchNextPage()}>Show more</Button></div>}
          </>
        ) : search ? <Empty icon={Search} title="Nothing found">Try another name, or part of the number.</Empty> : usable ? (
          <Empty icon={Phone} title={NOTHING[filter] ?? NOTHING.all!} action={practising && filter === 'all' ? <Button icon={Smartphone} onClick={openPhone}>Open the practice phone</Button> : undefined}>
            {filter === 'all' && (practising ? 'Try it: tap the phone icon on the practice phone, and answer here.' : 'Calls from customers on WhatsApp ring in this app and are listed here.')}
          </Empty>
        ) : (
          <Empty icon={Phone} title="Calls start with WhatsApp" action={owner ? <Link className="btn primary" href="/settings/whatsapp">Connect WhatsApp</Link> : undefined}>
            Once your number is connected, customers can call you here for free. Until then, “Call us” on your website rings your own phone.
          </Empty>
        )}
      </div>
      {picking && <PickCustomer title="Who do you want to call?" action="Call" onClose={() => setPicking(false)} onPick={(chat) => (setPicking(false), callCustomer(chat.id, chat.contact.name))} />}
    </div>
  );
}

function Row({ group }: { group: Call[] }) {
  const [, go] = useLocation();
  const { team, user } = useMe();
  const call = group[0]!;
  const { contact, conversationId, recording } = call;
  const kind = kindOf(call);
  const Icon = ICONS[kind];
  const open = group.some((c) => c.open);
  const going = ['ringing', 'active'].includes(call.status);
  const person = team.length > 1 && call.handledBy ? (call.handledBy === user.id ? 'you' : team.find((t) => t.id === call.handledBy)?.name) : null;
  const facts = [call.text, call.source, person && `${call.direction === 'in' ? 'answered by' : 'by'} ${person}`].filter(Boolean).join(' · ');
  const forget = async () => {
    if (await ask({ title: 'Delete this recording?', text: 'It is gone for good. The call stays in the list.', action: 'Delete', danger: true })) await remove(`/calls/${call.id}/recording`).then(() => toast('Deleted'), toastError);
  };
  return (
    <li>
      <div className={cx('list-row call-row', kind, open && 'open')}>
        <Avatar name={contact.name} size={44} />
        <button type="button" className="call-person" onClick={() => go(`/chats/${conversationId}`)} title="Open the chat">
          <strong>{contact.name}{group.length > 1 && <span className="muted"> ({group.length})</span>}</strong>
          <small><Icon aria-label={{ missed: 'Missed', in: 'They called', out: 'You called' }[kind]} role="img" /><span>{facts}</span></small>
        </button>
        <span className="end">{open && <Pill tone="bad">Waiting</Pill>}<time dateTime={new Date(call.startedAt).toISOString()}>{timeOf(call.startedAt)}</time></span>
        <span className="call-buttons">
          {open && <IconButton label="Mark as done" icon={Check} onClick={() => post(`/calls/${call.id}/done`).catch(toastError)} />}
          <IconButton label="Write to them" icon={MessageCircle} className="write-them" onClick={() => go(`/chats/${conversationId}`)} />
          {going
            ? <IconButton label="End this call" icon={PhoneOff} onClick={() => post(`/calls/${call.id}/end`).catch(toastError)} />
            : <IconButton label={`Call ${contact.name}`} icon={Phone} onClick={() => callCustomer(conversationId, contact.name)} />}
        </span>
      </div>
      {recording && (
        <div className="call-recording">
          <Player src={mediaUrl(recording)} voice name="recording" />
          <a className="icon-btn" href={`${mediaUrl(recording)}?download`} download aria-label="Download the recording" title="Download the recording"><Download aria-hidden /></a>
          <IconButton label="Delete the recording" icon={Trash2} onClick={forget} />
        </div>
      )}
    </li>
  );
}
