import { Bell, BellOff } from 'lucide-react';
import { useEffect } from 'react';
import { useStored } from '../lib/hooks';
import { device, obstacle, onTap, showHere, signOff, signUp, type Notice, type Reach } from '../lib/push';
import { chime } from '../lib/sound';
import { toast, toastError, type MenuItem } from '../ui/kit';

/** How this device tells you that someone wrote, ordered or called. */
export function useNotify() {
  const [sound, setSound] = useStored('sound', true);
  const [wanted, setWanted] = useStored('desktop-notifications', false);
  const [reach, setReach] = useStored<Reach | null>('notifications-reach', null);
  const shown = wanted && window.Notification?.permission === 'granted';

  const setShown = async (on: boolean) => {
    if (!on) {
      setWanted(false);
      setReach(null);
      return signOff().catch(() => {});
    }
    const problem = obstacle();
    if (problem) return toast(device === 'iphone' ? `${problem} Settings, Notifications shows how.` : problem, 'bad');
    if ((await Notification.requestPermission()) !== 'granted') return toast(obstacle() ?? 'Notifications stay off, because the browser did not get permission.', 'bad');
    setWanted(true);
    await signUp().then(setReach, toastError);
  };

  const choices: MenuItem[] = [
    { label: 'Sound for messages, orders and calls', icon: sound ? Bell : BellOff, checked: sound, onSelect: () => setSound(!sound) },
    { label: 'Notifications on this device', icon: shown ? Bell : BellOff, checked: shown, onSelect: () => void setShown(!shown) },
  ];
  return { sound, setSound, shown, setShown, reach, setReach, choices };
}

/** Keeps this device signed up, and opens the right page when someone taps a notification. For the frame around all pages. */
export function useNotifications(go: (path: string) => void) {
  const { shown, setReach, ...notify } = useNotify();
  useEffect(() => {
    if (shown) void signUp().then(setReach, () => {});
    // Once per visit is enough.
  }, []);
  useEffect(() => onTap(go), [go]);

  return function announce(notice: Notice) {
    // The ringing itself is up to the call window.
    if (notify.sound && notice.kind !== 'ringing') chime();
    if (shown && notify.reach !== 'always' && document.hidden) void showHere(notice);
  };
}
