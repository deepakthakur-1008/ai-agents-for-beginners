import { Bell, BellOff } from 'lucide-react';
import { chime } from '../lib/sound';
import { useStored } from '../lib/hooks';
import { toast, type MenuItem } from '../ui/kit';

/** How this device tells you that a message or an order came in. */
export function useNotify() {
  const [sound, setSound] = useStored('sound', true);
  const [desktop, setDesktop] = useStored('desktop-notifications', false);
  const toggle = async () => {
    if (desktop) return setDesktop(false);
    if (!('Notification' in window)) return toast('This browser cannot show notifications.', 'bad');
    if ((await Notification.requestPermission()) !== 'granted') return toast('Your browser is blocking notifications. Allow them for this page in its settings.', 'bad');
    setDesktop(true);
    toast('You will see a notification for messages, orders and calls');
  };
  const choices: MenuItem[] = [
    { label: 'Sound for messages, orders and calls', icon: sound ? Bell : BellOff, checked: sound, onSelect: () => setSound(!sound) },
    { label: 'Notifications on this device', icon: desktop ? Bell : BellOff, checked: desktop, onSelect: () => void toggle() },
  ];
  return { sound, desktop, choices };
}

/** Rings, and shows a notification if the app is in the background. Clicking it opens that part of the app. */
export function announce({ sound, desktop }: { sound: boolean; desktop: boolean }, title: string, body: string, path: string) {
  if (sound) chime();
  if (!desktop || !document.hidden || window.Notification?.permission !== 'granted') return;
  const note = new Notification(title, { body, tag: path, icon: '/icon.svg' });
  note.onclick = () => {
    window.focus();
    window.dispatchEvent(new CustomEvent('go-to', { detail: path }));
    note.close();
  };
}
