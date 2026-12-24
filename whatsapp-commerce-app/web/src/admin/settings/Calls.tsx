import { Link } from 'wouter';
import { Field, Input, Segmented, Select, Switch, TextArea } from '../../ui/kit';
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
          <Panel title="Recording">
            <Switch label="Record calls" hint="WhatsApp first tells both people, out loud. You find the recording with the call, and it is deleted after 90 days." checked={calls.recording.enabled} onChange={(enabled) => recording({ enabled })} />
            {calls.recording.enabled && (
              <>
                <div className="row">
                  <Field label="Why you record" hint="WhatsApp says this at the start of the call."><Input value={calls.recording.reason} maxLength={250} onChange={(event) => recording({ reason: event.target.value })} /></Field>
                  <Field label="Language of that sentence"><Select value={calls.recording.language} onChange={(event) => recording({ language: event.target.value })}>{LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</Select></Field>
                </div>
                <p className="warning">Check what the law says where you and your customers live. Some places ask for more than an announcement.{!connected && ' Practice calls are not recorded.'}</p>
              </>
            )}
          </Panel>
        </>
      )}
    </SettingsForm>
  );
}
