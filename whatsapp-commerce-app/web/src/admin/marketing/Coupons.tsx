import { Copy, Plus, TicketPercent, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { patch, post, remove } from '../../lib/api';
import { count, dateOf, money, readPrice } from '../../lib/format';
import type { Coupon } from '../../lib/types';
import { Button, Dialog, Empty, Field, IconButton, Input, Pending, Pill, Segmented, Switch, ask, copy, toast, toastError, useAction } from '../../ui/kit';
import { useCoupons, useMe, useSettings } from '../data';

export function Coupons() {
  const { currency, practising } = useMe();
  const coupons = useCoupons();
  const { data } = coupons;
  const { data: settings } = useSettings();
  const [adding, setAdding] = useState(false);
  const drop = async (coupon: Coupon) => {
    if (await ask({ title: `Delete ${coupon.code}?`, text: 'Nobody can use it any more.', action: 'Delete', danger: true })) await remove(`/coupons/${coupon.code}`).catch(toastError);
  };
  const rules = (c: Coupon) => [
    c.minTotal > 0 && `from ${money(c.minTotal, currency)}`,
    c.maxUses && `${count(c.used)} of ${count(c.maxUses)} used`,
    !c.maxUses && c.used > 0 && `used ${c.used === 1 ? 'once' : `${count(c.used)} times`}`,
    c.expiresAt && (c.expiresAt < Date.now() ? `ended ${dateOf(c.expiresAt)}` : `until ${dateOf(c.expiresAt)}`),
  ].filter(Boolean).join(', ');
  return (
    <>
      <div className="tab-head">
        <p className="muted">Customers type the code at checkout, on your website or in the chat.</p>
        <Button kind="primary" icon={Plus} onClick={() => setAdding(true)}>New code</Button>
      </div>
      {!data ? <Pending of={coupons} /> : data.length ? (
        <ul className="list">
          {data.map((c) => (
            <li key={c.code} className="list-row coupon-row">
              <span className="code">{c.code}</span>
              <span><strong>{c.label} {c.practice && !practising && <Pill>Only for practice</Pill>}</strong><small>{rules(c) || 'No limits'}</small></span>
              <IconButton label="Copy a shop link with this code" icon={Copy} onClick={() => copy(`${settings?.publicUrl}/shop?code=${c.code}`, 'Link copied. The code is filled in for whoever opens it.')} />
              <IconButton label={`Delete ${c.code}`} icon={Trash2} onClick={() => drop(c)} />
              <Switch label={<span className="sr">{c.code} can be used</span>} checked={c.active} onChange={(active) => patch(`/coupons/${c.code}`, { active }).catch(toastError)} />
            </li>
          ))}
        </ul>
      ) : <Empty icon={TicketPercent} title="No offer codes yet">For example WELCOME10 for 10% off, or free delivery this weekend.</Empty>}
      {adding && <NewCoupon onClose={() => setAdding(false)} />}
    </>
  );
}

function NewCoupon({ onClose }: { onClose: () => void }) {
  const { currency } = useMe();
  const [form, setForm] = useState({ code: '', kind: 'percent' as Coupon['kind'], value: '', minTotal: '', maxUses: '', expires: '' });
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: event.target.value });
  const [save, busy] = useAction(async () => {
    const percent = Number(form.value.replace(',', '.').replace(/[^\d.]/g, ''));
    if (form.kind === 'percent' && !Number.isInteger(percent)) throw new Error('Use whole percents, such as 10 or 15.');
    await post('/coupons', {
      code: form.code,
      kind: form.kind,
      value: form.kind === 'percent' ? percent : readPrice(form.value, currency) ?? 0,
      minTotal: readPrice(form.minTotal, currency),
      maxUses: form.maxUses,
      // The last day counts in full.
      expiresAt: form.expires ? new Date(`${form.expires}T23:59:59`).getTime() : null,
    });
    toast('Code created');
    onClose();
  });
  return (
    <Dialog title="New offer code" onClose={onClose} onSubmit={save} footer={<Button kind="primary" type="submit" busy={busy}>Create code</Button>}>
      <div className="form">
        <Field label="What does it do?">
          <Segmented label="What does it do?" value={form.kind} onChange={(kind) => setForm({ ...form, kind })} options={[{ value: 'percent', label: 'Percent off' }, { value: 'amount', label: 'Amount off' }, { value: 'shipping', label: 'Free delivery' }]} />
        </Field>
        <div className="row">
          <Field label="Code" hint="Letters and numbers"><Input value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} maxLength={20} placeholder="WELCOME10" autoFocus /></Field>
          {form.kind !== 'shipping' && <Field label={form.kind === 'percent' ? 'Percent' : `Amount (${currency})`}><Input inputMode="decimal" value={form.value} onChange={set('value')} placeholder={form.kind === 'percent' ? '10' : '100'} /></Field>}
        </div>
        <div className="row">
          <Field label={`Smallest order (${currency})`} optional><Input inputMode="decimal" value={form.minTotal} onChange={set('minTotal')} /></Field>
          <Field label="How many times in total" optional><Input type="number" min={1} value={form.maxUses} onChange={set('maxUses')} /></Field>
        </div>
        <Field label="Last day" optional><Input type="date" value={form.expires} onChange={set('expires')} /></Field>
      </div>
    </Dialog>
  );
}
