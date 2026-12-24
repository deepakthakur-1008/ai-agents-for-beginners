import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CircleStop, Megaphone, Plus, Send } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { get, post } from '../../lib/api';
import { count, dateTime, plural, timeOf } from '../../lib/format';
import type { Campaign } from '../../lib/types';
import { Button, Dialog, Empty, Pending, Pill, ask, toast, toastError } from '../../ui/kit';
import { Preview } from '../chats/SendInteractive';
import { useCampaigns, useMe } from '../data';
import { NewBroadcast } from './NewBroadcast';

const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

function CampaignPill({ campaign }: { campaign: Campaign }) {
  if (campaign.status === 'scheduled') return <Pill tone="info" icon={CalendarClock}>{dateTime(campaign.scheduledAt!)}</Pill>;
  if (campaign.status === 'sending') return <Pill tone="warn" icon={Send}>Sending</Pill>;
  if (campaign.status === 'stopped') return <Pill tone="bad" icon={CircleStop}>Stopped</Pill>;
  return <Pill tone="good">Sent</Pill>;
}

export function Broadcasts({ id }: { id: string | null }) {
  const { connected, practising } = useMe();
  const [, go] = useLocation();
  const broadcasts = useCampaigns();
  const { data } = broadcasts;
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="tab-head">
        <p className="muted">Send one message to many customers. Offers only go to people who agreed to receive them.</p>
        <Button kind="primary" icon={Plus} onClick={() => setAdding(true)}>New broadcast</Button>
      </div>
      {!data ? <Pending of={broadcasts} /> : data.length ? (
        <ul className="list">
          {data.map((c) => {
            const { sent, read, replied, total } = c.results;
            return (
              <li key={c.id}>
                <Link href={`/marketing/broadcasts/${c.id}`} className="list-row campaign-row">
                  <span><strong>{c.name} {c.practice && !practising && <Pill>Practice</Pill>}</strong><small>{dateTime(c.startedAt ?? c.createdAt)}, {plural(total, 'person', 'people')}</small></span>
                  <span className="rates num"><span><b>{share(read, sent)}%</b><small>read</small></span><span><b>{count(replied)}</b><small>replied</small></span></span>
                  <CampaignPill campaign={c} />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty icon={Megaphone} title="No broadcasts yet" action={<Button kind="primary" onClick={() => setAdding(true)}>Write your first one</Button>}>Tell customers about new products or a sale. {connected ? '' : ' Until WhatsApp is connected they only go to practice customers.'}</Empty>
      )}
      {adding && <NewBroadcast onClose={() => setAdding(false)} onDone={(c) => (setAdding(false), go(`/marketing/broadcasts/${c.id}`))} />}
      {id && <BroadcastDetails id={id} onClose={() => go('/marketing/broadcasts')} />}
    </>
  );
}

const RECIPIENT: Record<string, [string, 'neutral' | 'good' | 'bad' | 'info']> = {
  waiting: ['Waiting', 'neutral'], sending: ['Sending', 'neutral'], accepted: ['Sent', 'neutral'], sent: ['Sent', 'neutral'], delivered: ['Delivered', 'info'], read: ['Read', 'good'], failed: ['Not sent', 'bad'], skipped: ['Left out', 'neutral'],
};

function BroadcastDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const { store } = useMe();
  const broadcast = useQuery({ queryKey: ['campaign', id], queryFn: () => get<Campaign>(`/campaigns/${id}`) });
  const { data: c } = broadcast;
  const example = (text = '') => text.replace('{name}', 'Asha').replace('{store}', () => store.name);
  const values = { ...c?.variables, ...Object.fromEntries((c?.template?.variables ?? []).map((v) => [v.key, example(c!.variables[v.key] ?? c!.variables[v.name])])) };
  const { data: preview } = useQuery({
    queryKey: ['template-preview', c?.template?.id, values],
    queryFn: () => post<Record<string, unknown> & { type: string }>('/templates/preview', { templateId: c!.template!.id, values, headerMedia: c!.variables.headerMedia }),
    enabled: Boolean(c?.template),
  });
  if (!c) return <Dialog title="Broadcast" size="side" onClose={onClose}><Pending of={broadcast} /></Dialog>;
  const r = c.results;
  const running = ['sending', 'scheduled'].includes(c.status);
  const steps = [{ label: 'Sent', value: r.sent }, { label: 'Delivered', value: r.delivered }, { label: 'Read', value: r.read }, { label: 'Replied', value: r.replied }];
  const stop = async () => {
    const question = c.status === 'scheduled'
      ? { title: 'Cancel this broadcast?', text: 'Nobody gets it.', keep: 'Keep it', action: 'Cancel broadcast' }
      : { title: 'Stop this broadcast?', text: 'People who already got it keep it. Nobody else gets it.', action: 'Stop' };
    if (await ask({ ...question, danger: true })) await post(`/campaigns/${id}/stop`).then(() => toast('Stopped'), toastError);
  };
  return (
    <Dialog title={c.name} size="side" onClose={onClose} footer={running && <><span /><Button kind="danger" icon={CircleStop} onClick={stop}>{c.status === 'scheduled' ? 'Cancel broadcast' : 'Stop sending'}</Button></>}>
      <div className="form">
        <p className="pills">{c.practice && <Pill>Practice</Pill>}<CampaignPill campaign={c} /></p>
        {c.status !== 'scheduled' && (
          <dl className="funnel">
            {steps.map(({ label, value }) => (
              <div key={label}><dt>{label}</dt><span className="bar"><i style={{ width: `${share(value, r.total)}%` }} /></span><dd>{count(value)} <small>{share(value, r.total)}%</small></dd></div>
            ))}
          </dl>
        )}
        {c.pausedUntil && <p className="hint">WhatsApp asked to send more slowly. The next messages go out at {timeOf(c.pausedUntil)}, and you do not have to do anything.</p>}
        {(r.failed > 0 || r.skipped > 0) && <p className="hint">{[r.failed > 0 && `${plural(r.failed, 'message')} could not be sent`, r.skipped > 0 && `${plural(r.skipped, 'person', 'people')} left out because they stopped agreeing`].filter(Boolean).join(', ')}.</p>}
        {preview && <Preview message={preview} />}
        <section>
          <h3>{plural(r.total, 'person', 'people')}</h3>
          <ul className="recipients">
            {c.recipients?.map((p) => {
              const [label, tone] = RECIPIENT[p.status] ?? ['Waiting', 'neutral'];
              return (
                <li key={p.contactId}>
                  {p.conversationId ? <Link href={`/chats/${p.conversationId}`}>{p.name}</Link> : <span>{p.name}</span>}
                  <Pill tone={tone}>{label}</Pill>
                  {p.reason && <small>{p.reason}</small>}
                </li>
              );
            })}
          </ul>
          {r.total > (c.recipients?.length ?? 0) && <p className="hint">Showing the first {count(c.recipients?.length ?? 0)}.</p>}
        </section>
      </div>
    </Dialog>
  );
}
