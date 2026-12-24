import { Copy, Pencil, RefreshCw, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { patch, post } from '../../lib/api';
import type { Person } from '../../lib/types';
import { Avatar, Button, Dialog, Field, IconButton, Input, Pending, Pill, Segmented, copy, toast, useAction } from '../../ui/kit';
import { useMe, useSettings, useTeam } from '../data';
import { Panel } from './section';

const ROLES = [{ value: 'agent' as const, label: 'Team member' }, { value: 'owner' as const, label: 'Owner' }];
const ROLE_HINT = { agent: 'Can answer chats and handle orders, products, customers and broadcasts. Cannot change settings.', owner: 'Can do everything, including settings, team and payments.' };

function easyPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => letters[n % letters.length]).join('');
  return `${pick()}-${pick()}-${pick()}`;
}

export function TeamSettings() {
  const { user } = useMe();
  const team = useTeam();
  const { data } = team;
  const [open, setOpen] = useState<Person | 'new' | null>(null);
  if (!data) return <Pending of={team} />;
  return (
    <>
      <Panel title="People who can sign in" text="Everyone works in the same inbox. Chats can be given to one person." action={<Button small kind="primary" icon={UserPlus} onClick={() => setOpen('new')}>Add someone</Button>}>
        <ul className="team">
          {data.map((p) => (
            <li key={p.id} className={p.active ? undefined : 'off'}>
              <Avatar name={p.name} size={40} />
              <span><b>{p.name}{p.id === user.id && ' (you)'}</b><small>{p.email}</small></span>
              {!p.active ? <Pill>Cannot sign in</Pill> : p.role === 'owner' ? <Pill tone="info">Owner</Pill> : <Pill>Team member</Pill>}
              <IconButton label={`Change ${p.name}`} icon={Pencil} onClick={() => setOpen(p)} />
            </li>
          ))}
        </ul>
      </Panel>
      {open && <EditPerson person={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

function EditPerson({ person, onClose }: { person: Person | null; onClose: () => void }) {
  const { user } = useMe();
  const { data: settings } = useSettings();
  const [form, setForm] = useState({ name: person?.name ?? '', email: person?.email ?? '', role: person?.role ?? ('agent' as const), password: person ? '' : easyPassword() });
  const [added, setAdded] = useState(false);
  const [save, busy] = useAction(async () => {
    if (!person) {
      await post('/team', form);
      return setAdded(true);
    }
    await patch(`/team/${person.id}`, { name: form.name, role: form.role, ...(form.password && { password: form.password }) });
    toast('Saved');
    return onClose();
  });
  const [toggle, toggling] = useAction(async () => {
    await patch(`/team/${person!.id}`, { active: !person!.active });
    onClose();
  }, person?.active ? 'They are signed out and cannot sign in' : 'They can sign in again');
  if (added) {
    // The password cannot be looked up later, so it stays on screen until it has been passed on.
    const details = `${settings?.publicUrl ?? location.origin}/admin\nEmail: ${form.email}\nPassword: ${form.password}`;
    return (
      <Dialog title={`${form.name} can sign in now`} onClose={onClose} footer={<><Button icon={Copy} onClick={() => copy(details)}>Copy</Button><Button kind="primary" onClick={onClose}>Done</Button></>}>
        <div className="form">
          <p>Send them these details. The password is not shown again.</p>
          <pre className="sign-in-details">{details}</pre>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog
      title={person ? person.name : 'Add someone to your team'}
      onClose={onClose}
      onSubmit={save}
      footer={<>{person && person.id !== user.id ? <Button kind={person.active ? 'danger' : 'plain'} busy={toggling} onClick={toggle}>{person.active ? 'Stop them signing in' : 'Let them sign in'}</Button> : <span />}<Button kind="primary" type="submit" busy={busy}>{person ? 'Save' : 'Add'}</Button></>}
    >
      <div className="form">
        <Field label="Name"><Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} autoFocus required /></Field>
        {!person && <Field label="Email"><Input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required /></Field>}
        <Field label="What may they do?" hint={ROLE_HINT[form.role]}><Segmented label="What may they do?" value={form.role} onChange={(role) => setForm({ ...form, role })} options={ROLES} /></Field>
        <Field label={person ? 'New password' : 'First password'} optional={Boolean(person)} hint={person ? 'Only fill this in if they forgot theirs. It signs them out everywhere.' : 'They can change it after signing in.'}>
          <PasswordBox value={form.password} onChange={(password) => setForm({ ...form, password })} />
        </Field>
      </div>
    </Dialog>
  );
}

function PasswordBox({ value, onChange, ...rest }: { value: string; onChange: (value: string) => void; id?: string }) {
  return <div className="with-remove"><Input {...rest} value={value} minLength={8} onChange={(event) => onChange(event.target.value)} /><IconButton label="Make a new password" icon={RefreshCw} onClick={() => onChange(easyPassword())} /></div>;
}

export function AccountSettings() {
  const { user } = useMe();
  const [form, setForm] = useState({ current: '', next: '', again: '' });
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: event.target.value });
  const [save, busy] = useAction(async () => {
    if (form.next !== form.again) throw new Error('The two new passwords are not the same.');
    await post('/me/password', form);
    setForm({ current: '', next: '', again: '' });
  }, 'Password changed. Other devices are signed out.');
  return (
    <form className="settings-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Panel title="Change your password" text={`You sign in as ${user.email}.`}>
        <input type="email" autoComplete="username" value={user.email} readOnly hidden />
        <Field label="Password now"><Input type="password" autoComplete="current-password" value={form.current} onChange={set('current')} required /></Field>
        <Field label="New password" hint="At least 8 characters."><Input type="password" autoComplete="new-password" minLength={8} value={form.next} onChange={set('next')} required /></Field>
        <Field label="New password again"><Input type="password" autoComplete="new-password" value={form.again} onChange={set('again')} required /></Field>
        <div className="buttons"><Button kind="primary" type="submit" busy={busy}>Change password</Button></div>
      </Panel>
    </form>
  );
}
