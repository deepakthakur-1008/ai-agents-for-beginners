import { Check, Mic, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { Player } from '../../chat/Player';
import { Recording } from '../../chat/Recording';
import { mediaUrl, upload } from '../../lib/api';
import { recordVoice, type Recorder } from '../../lib/media';
import { Button, Field, Input, Segmented, Select, Switch, TextArea, toastError, useAction } from '../../ui/kit';
import { useMe, useSettings } from '../data';
import { Panel, SettingsForm, useSection } from './section';

/** Countries whose business numbers cannot call customers yet. Customers can call them. */
const CANNOT_CALL = ['US', 'CA', 'EG', 'VN', 'NG'];
/** The languages WhatsApp can say "this call is recorded" in. */
const LANGUAGES: [string, string][] = [
  ['en_US', 'English'], ['hi', 'Hindi'], ['kn', 'Kannada'], ['te', 'Telugu'], ['es', 'Spanish'], ['pt_BR', 'Portuguese (Brazil)'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['nl', 'Dutch'], ['vi', 'Vietnamese'],
];

export function CallSettings() {
  const form = useSection('calls');
  const { connected, practising } = useMe();
  const { data } = useSettings();
  const { value: calls, change } = form;
  const { hours, store } = data!;
  const missed = (values: Partial<typeof calls.missed>) => change({ missed: { ...calls.missed, ...values } });
  const { when } = calls.recording;
  const recording = (values: Partial<typeof calls.recording>) => change({ recording: { ...calls.recording, ...values } });
  const country = new Intl.DisplayNames('en', { type: 'region' }).of(store.country);
  return (
    <SettingsForm form={form}>
      <Panel
        title="Customers call you"
        text={connected || practising ? 'Calls ring in this app, on every computer and phone where it is open. They are free for you and for your customers.' : 'This starts working once WhatsApp is connected. You can already choose how.'}
      >
        <Switch label="Take calls on WhatsApp" checked={calls.enabled} onChange={(enabled) => change({ enabled })} />
        {calls.enabled && (
          <>
            <Switch label="Show the phone icon in the chat" hint="Without it, customers can still call from a call button you send them, or from your call link." checked={calls.button} onChange={(button) => change({ button })} />
            <Field label="When can they call?" hint={calls.hours === 'shop' && !hours.enabled ? <>You have no opening hours yet, so this means at any time. <Link href="/settings/hours">Set your hours</Link></> : calls.hours === 'shop' ? 'Outside your hours, WhatsApp tells them when you open next.' : 'Your phone can ring at night too.'}>
              <Segmented label="When can they call?" value={calls.hours} onChange={(next) => change({ hours: next })} options={[{ value: 'shop', label: 'In my opening hours' }, { value: 'always', label: 'At any time' }]} wrap />
            </Field>
          </>
        )}
      </Panel>
      {calls.enabled && (
        <>
          <Panel title="When you miss a call">
            <Switch label="Send a message by itself" hint="Once, even when they try several times. The call also waits for you under Calls." checked={calls.missed.enabled} onChange={(enabled) => missed({ enabled })} />
            {calls.missed.enabled && <Field label="Message" hint="{name} and {store} are filled in for you."><TextArea value={calls.missed.text} rows={2} max={900} onChange={(event) => missed({ text: event.target.value })} /></Field>}
          </Panel>
          <Panel title="You call customers" text="WhatsApp only lets a business call people who said yes, and it charges you per minute. The app asks them for you when you tap the phone icon in a chat.">
            {CANNOT_CALL.includes(store.country) && <p className="warning">WhatsApp does not let numbers from {country} call customers yet. They can call you, and you can send them a call button.</p>}
            <Switch label="A call from them counts as a yes" hint="Someone who called you can be called back for 7 days, without being asked." checked={calls.callback} onChange={(callback) => change({ callback })} />
            <p className="hint">Add the price per minute under <Link href="/settings/costs">Prices</Link>, and your reports show what calls cost.</p>
          </Panel>
          <Panel title="Recording" text="Listen to a call again later. You find the recording with the call and in the chat. Only your team can open it.">
            <Field label="Record calls"><Segmented label="Record calls" value={when} onChange={(next) => recording({ when: next })} options={[{ value: 'never', label: 'Never' }, { value: 'button', label: 'When I press Record' }, { value: 'always', label: 'Every call' }]} wrap /></Field>
            {when === 'button' && <p className="hint">The round button in the call window starts and stops the recording.</p>}
            {when === 'always' && (
              <>
                <p className="hint">WhatsApp records, and says so to both people when the call starts. {connected ? 'If it cannot, this app records the call itself.' : 'Until your number is connected, this app records your practice calls itself.'}</p>
                <div className="row">
                  <Field label="Why you record" hint="WhatsApp says this out loud."><Input value={calls.recording.reason} maxLength={250} onChange={(event) => recording({ reason: event.target.value })} /></Field>
                  <Field label="Language WhatsApp speaks"><Select value={calls.recording.language} onChange={(event) => recording({ language: event.target.value })}>{LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</Select></Field>
                </div>
              </>
            )}
            {when !== 'never' && (
              <>
                <Field label={when === 'always' ? 'Your own words, for when this app records' : 'Your announcement'} hint="Customers hear it when the recording starts. Without it they hear two beeps, and you tell them yourself.">
                  <Announcement value={calls.recording.announcement} onChange={(announcement) => recording({ announcement })} />
                </Field>
                <Field label="Message they get in the chat" hint="When this app starts to record, if they wrote to you in the last 24 hours."><TextArea value={calls.recording.text} rows={2} max={600} onChange={(event) => recording({ text: event.target.value })} /></Field>
                <Field label="Delete recordings after">
                  <Select value={calls.recording.keepDays} onChange={(event) => recording({ keepDays: Number(event.target.value) })}>{[7, 30, 90, 365].map((days) => <option key={days} value={days}>{days === 365 ? '1 year' : `${days} days`}</option>)}</Select>
                </Field>
                <p className="warning">Check what the law says where you and your customers live. In many places a customer must agree before you record.</p>
              </>
            )}
          </Panel>
        </>
      )}
    </SettingsForm>
  );
}

/** What the owner says once, and every customer hears. */
function Announcement({ value, onChange, ...rest }: { value: string; onChange: (media: string) => void; id?: string; 'aria-describedby'?: string }) {
  const [recorder, setRecorder] = useState<Recorder | null>(null);
  const [save, saving] = useAction(async (sound: Blob) => onChange((await upload(sound, { purpose: 'voice', filename: 'announcement.ogg' })).id));
  const done = (sound: Blob | null) => {
    setRecorder(null);
    if (sound) void save(sound);
  };
  if (recorder) return <Recording recorder={recorder} label="Use this recording" icon={Check} onDone={done} />;
  return (
    <div className="announcement" {...rest}>
      {value && <Player key={value} src={mediaUrl(value)} voice name="announcement" />}
      <Button small icon={Mic} busy={saving} onClick={() => recordVoice().then(setRecorder, toastError)}>{value ? 'Record again' : 'Record your announcement'}</Button>
      {value && <Button small kind="quiet" icon={Trash2} onClick={() => onChange('')}>Remove</Button>}
    </div>
  );
}
