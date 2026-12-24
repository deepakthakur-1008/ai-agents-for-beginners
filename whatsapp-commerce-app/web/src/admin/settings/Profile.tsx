import { useQuery } from '@tanstack/react-query';
import { Camera } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, get, mediaUrl, patch, post } from '../../lib/api';
import { BUSINESS_KINDS, type Profile } from '../../lib/business';
import { uploadFile } from '../../lib/media';
import { Avatar, Button, Field, Input, Loading, Problem, Select, Switch, TextArea, toastError, useAction } from '../../ui/kit';
import { useMe, useSettings } from '../data';
import { Panel } from './section';

export function ProfileSettings() {
  const { data, error, refetch } = useQuery({ queryKey: ['profile'], queryFn: () => get<Profile>('/profile') });
  if (error && !data) return <Problem error={error} retry={() => void refetch()} />;
  return data ? <Loaded profile={data} refetch={refetch} /> : <Loading />;
}

function Loaded({ profile, refetch }: { profile: Profile; refetch: () => Promise<unknown> }) {
  const { connected, store } = useMe();
  const { data: settings } = useSettings();
  const picker = useRef<HTMLInputElement>(null);
  const shop = settings!.store;
  const [form, setForm] = useState({
    about: profile.about ?? shop.tagline,
    description: profile.description ?? shop.about.slice(0, 512),
    address: profile.address ?? shop.address,
    email: profile.email ?? shop.email,
    website: profile.websites?.[0] ?? (settings!.publicUrl.startsWith('https://') ? `${settings!.publicUrl}/shop` : ''),
    vertical: profile.vertical && profile.vertical !== 'UNDEFINED' ? profile.vertical : 'RETAIL',
  });
  const set = (key: keyof typeof form) => ({ value: form[key], onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm({ ...form, [key]: event.target.value }) });
  const [save, saving] = useAction(async () => {
    await api('PUT', '/profile', { ...form, websites: [form.website, ...(profile.websites?.slice(1) ?? [])] });
    await refetch();
  }, !connected ? 'Saved' : 'Saved. WhatsApp can take a few minutes to show it.');
  const [photo, uploading] = useAction(async (file: File) => {
    const { id } = await uploadFile(file, 'photo');
    await api('PUT', '/profile', { photo: id });
    await refetch();
  }, !connected ? 'Photo saved' : 'Photo changed. WhatsApp can take a few minutes to show it.');
  const [greet, greeting] = useAction(() => post('/profile/greeting'), connected ? 'Added to new chats' : 'They are added once WhatsApp is connected');
  return (
    <>
      <Panel title="What customers see" text={`When they tap ${store.name} at the top of the chat. ${connected ? '' : 'It goes to WhatsApp once you are connected, and you can already see it on the practice phone.'}`}>
        <div className="profile-photo">
          {profile.photo ? <img src={mediaUrl(profile.photo)} alt="Your photo on WhatsApp" /> : <Avatar name={store.name} size={72} />}
          <Button small icon={Camera} busy={uploading} onClick={() => picker.current!.click()}>{profile.photo ? 'Change photo' : 'Choose a photo'}</Button>
          <input ref={picker} type="file" accept="image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void photo(file); event.target.value = ''; }} />
        </div>
        <form className="form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <Field label="Status line"><Input {...set('about')} maxLength={139} placeholder="Open Monday to Saturday" /></Field>
          <Field label="About your business"><TextArea {...set('description')} rows={2} max={512} /></Field>
          <div className="row">
            <Field label="Kind of business"><Select {...set('vertical')}>{BUSINESS_KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select></Field>
            <Field label="Email"><Input {...set('email')} type="email" maxLength={128} /></Field>
          </div>
          <Field label="Address"><TextArea {...set('address')} max={256} /></Field>
          <Field label="Website"><Input {...set('website')} type="url" maxLength={256} placeholder="https://" /></Field>
          <div className="buttons"><Button kind="primary" type="submit" busy={saving}>Save</Button></div>
        </form>
      </Panel>
      <Panel title="Help people start" text="Puts three ready-made questions in new chats (Browse products, Track my order, Talk to a person) and a menu that opens when someone types a slash.">
        <div className="buttons"><Button busy={greeting} onClick={greet}>Add them to my number</Button></div>
      </Panel>
      <Panel title="In the chat">
        <Switch label="Show when you have read a message" hint="Customers see blue ticks, and that you are typing." checked={settings!.inbox.readReceipts} onChange={(readReceipts) => patch('/settings/inbox', { readReceipts }).catch(toastError)} />
      </Panel>
    </>
  );
}
