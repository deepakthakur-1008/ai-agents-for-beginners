import { CircleCheck, Clock, FileType2, PenLine, Plus, RefreshCw, Send, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { post, remove } from '../../lib/api';
import { plural } from '../../lib/format';
import type { Template } from '../../lib/types';
import { Button, Empty, IconButton, Loading, Pill, Problem, ask, toast, toastError, useAction } from '../../ui/kit';
import { templateTitle } from '../chats/SendTemplate';
import { useMe, useTemplates } from '../data';
import { NewTemplate } from './NewTemplate';

type Tone = 'neutral' | 'good' | 'warn' | 'bad';
const STATUS: Record<string, { label: string; tone: Tone; icon: LucideIcon; hint?: string }> = {
  APPROVED: { label: 'Approved', tone: 'good', icon: CircleCheck },
  PENDING: { label: 'Being checked', tone: 'warn', icon: Clock },
  IN_APPEAL: { label: 'Being checked', tone: 'warn', icon: Clock },
  draft: { label: 'Not sent for approval', tone: 'neutral', icon: PenLine },
  REJECTED: { label: 'Rejected', tone: 'bad', icon: TriangleAlert, hint: 'WhatsApp did not accept this text. Write a new one with different words.' },
  PAUSED: { label: 'Paused', tone: 'warn', icon: TriangleAlert, hint: 'Too many people blocked or ignored it, so WhatsApp paused it for a while.' },
  DISABLED: { label: 'Switched off', tone: 'bad', icon: TriangleAlert, hint: 'WhatsApp switched this template off.' },
};
const KIND: Record<Template['category'], string> = { UTILITY: 'Updates', MARKETING: 'Offers', AUTHENTICATION: 'Codes' };

export function Templates() {
  const { connected, owner } = useMe();
  const { data, error, refetch } = useTemplates();
  const [adding, setAdding] = useState(false);
  const [sync, syncing] = useAction(() => post('/templates/sync'), 'Up to date');
  const [submitAll, submitting] = useAction(async () => {
    const { sent, failed } = await post<{ sent: number; failed: { name: string; reason: string }[] }>('/templates/submit');
    if (failed.length) toast(`${plural(failed.length, 'template')} could not be sent: ${failed[0]!.reason}`, 'bad');
    else toast(`${plural(sent, 'template')} sent for approval`);
  });
  const drop = async (t: Template) => {
    if (await ask({ title: `Delete “${templateTitle(t)}”?`, text: !connected ? undefined : 'It is deleted on WhatsApp too, and the name cannot be used again for 30 days.', action: 'Delete', danger: true })) await remove(`/templates/${t.id}`).catch(toastError);
  };
  const drafts = data?.filter((t) => t.status === 'draft').length ?? 0;
  return (
    <>
      <div className="tab-head">
        <p className="muted">When a customer has not written for 24 hours, WhatsApp only allows messages it has approved. These are ready to use{!connected && ' with practice customers. WhatsApp checks them once you are connected'}.</p>
        <div className="buttons">
          {connected && <Button icon={RefreshCw} busy={syncing} onClick={sync}>Check status</Button>}
          <Button kind="primary" icon={Plus} onClick={() => setAdding(true)}>New template</Button>
        </div>
      </div>
      {connected && owner && drafts > 0 && (
        <div className="strip info rounded"><Send aria-hidden /><span>{plural(drafts, 'template is', 'templates are')} not approved yet. Send them to WhatsApp once, and order updates and broadcasts will work at any time.</span><Button small busy={submitting} onClick={submitAll}>Send for approval</Button></div>
      )}
      {error && !data ? <Problem error={error} retry={() => void refetch()} /> : !data ? <Loading /> : data.length ? (
        (['MARKETING', 'UTILITY', 'AUTHENTICATION'] as const).map((category) => {
          const list = data.filter((t) => t.category === category);
          if (!list.length) return null;
          return (
            <section key={category} className="template-group">
              <h2>{KIND[category]}</h2>
              <ul className="list">
                {list.map((t) => {
                  const status = STATUS[t.status] ?? { label: t.status.toLowerCase().replaceAll('_', ' '), tone: 'neutral' as const, icon: Clock };
                  return (
                    <li key={t.id} className="list-row template-row">
                      <span>
                        <strong>{templateTitle(t)}{t.language !== 'en' && <small className="lang"> {new Intl.DisplayNames('en', { type: 'language' }).of(t.language.replace('_', '-'))}</small>}</strong>
                        <span className="template-text">{t.text.split(/(\{\{\w+\}\})/).map((part, index) => (part.startsWith('{{') ? <em key={index}>{part.slice(2, -2).replaceAll('_', ' ')}</em> : part))}</span>
                        {t.buttons.length > 0 && <small>Buttons: {t.buttons.map((b) => b.title).join(', ')}</small>}
                        {t.callRequest && <small>Asks if you may call them on WhatsApp</small>}
                        {(t.reason || status.hint) && <small className="hint over">{status.hint} {t.reason && `(${t.reason.toLowerCase().replaceAll('_', ' ')})`}</small>}
                      </span>
                      <Pill tone={status.tone} icon={status.icon}>{status.label}</Pill>
                      {t.status === 'draft' && connected && <Button small onClick={() => post(`/templates/${t.id}/submit`).then(() => toast('Sent for approval'), toastError)}>Send</Button>}
                      {!t.starter && <IconButton label={`Delete ${templateTitle(t)}`} icon={Trash2} onClick={() => drop(t)} />}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      ) : <Empty icon={FileType2} title="No templates" />}
      {adding && <NewTemplate onClose={() => setAdding(false)} />}
    </>
  );
}
