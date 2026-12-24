import { BellRing, Download } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { post } from '../../lib/api';
import { device, installOffer, isInstalled, obstacle, showHere } from '../../lib/push';
import { Button, Switch, useAction } from '../../ui/kit';
import { useSettings } from '../data';
import { useNotify } from '../notify';
import { Panel } from './section';

export function NotificationSettings() {
  const { sound, setSound, shown, setShown, reach } = useNotify();
  const [busy, setBusy] = useState(false);
  const problem = obstacle();
  const change = async (on: boolean) => {
    setBusy(true);
    await setShown(on);
    setBusy(false);
  };
  const [test, testing] = useAction(
    () => (reach === 'always' ? post('/push/test') : showHere({ kind: 'test', title: 'It works', text: 'This is how you hear from your customers.', path: '/settings/notifications', tag: 'test', always: true })),
    'Sent. You should see it in a moment',
  );
  const hint = !shown ? 'See who writes, orders or calls, even while the app is closed.'
    : reach === 'always' ? 'They also arrive while the app is closed.'
    : reach === 'open' ? 'They only arrive while the app is open in this browser. It does not wake up closed apps.'
    : 'One moment, your browser is getting ready.';
  return (
    <>
      <Panel title="On this device" text="Each device has its own switches, so your phone can tell you while the computer stays quiet.">
        <Switch label="Sound" hint="A short tone for messages, orders and calls while the app is open." checked={sound} onChange={setSound} />
        <Switch label="Notifications" hint={hint} disabled={busy || Boolean(problem)} checked={shown && !problem} onChange={change} />
        {problem && <p className="warning">{problem}</p>}
        {shown && !problem && reach && <div className="buttons"><Button small icon={BellRing} busy={testing} onClick={test}>Send a test</Button></div>}
      </Panel>
      {device === 'computer' && <OnYourPhone />}
      {!isInstalled() && <OnThisDevice />}
    </>
  );
}

/** How to get the app on the home screen, in the words of the device in someone's hand. */
function OnThisDevice() {
  const offer = useSyncExternalStore(installOffer.watch, installOffer.now);
  const [install, installing] = useAction(installOffer.take);
  if (offer) {
    return (
      <Panel title={`Put the app on this ${device === 'computer' ? 'computer' : 'phone'}`} text="It gets its own icon and opens like any other app.">
        <div className="buttons"><Button kind={device === 'computer' ? 'plain' : 'primary'} icon={Download} busy={installing} onClick={install}>Add ChatShop</Button></div>
      </Panel>
    );
  }
  if (device === 'computer') return null;
  return (
    <Panel title="Put the app on your home screen" text={device === 'iphone' ? 'It opens like any other app, and only then can it show notifications.' : 'It gets its own icon and opens like any other app.'}>
      {device === 'iphone' ? (
        <ol className="how">
          <li>Tap the Share button of your browser, the square with an arrow pointing up.</li>
          <li>Choose “Add to Home Screen”, then “Add”.</li>
          <li>Open ChatShop from the home screen, sign in, and come back to this page to switch notifications on.</li>
        </ol>
      ) : (
        <ol className="how">
          <li>Open the menu of your browser, the three dots in the corner.</li>
          <li>Choose “Add to home screen” or “Install app”.</li>
        </ol>
      )}
    </Panel>
  );
}

function OnYourPhone() {
  const address = `${useSettings().data!.publicUrl}/admin`;
  return (
    <Panel title="On your phone" text="Answer customers wherever you are. There is nothing to download from a store.">
      {address.startsWith('https:') ? (
        <div className="qr-row">
          <img src={`/api/qr?text=${encodeURIComponent(address)}`} alt="QR code that opens this app" width={148} height={148} />
          <ol className="how">
            <li>Scan the code with the camera of your phone, and sign in.</li>
            <li>Open Settings, Notifications there. It shows how to put the app on your home screen.</li>
            <li>Switch notifications on.</li>
          </ol>
        </div>
      ) : <p className="hint">This works as soon as the app is online with its own address, one that starts with https.</p>}
    </Panel>
  );
}
