import { BellRing, ChevronLeft, ChevronRight, Clock3, Coins, CreditCard, DatabaseBackup, Globe, IdCard, KeyRound, PhoneCall, PlugZap, Store, UsersRound, type LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import { Link } from 'wouter';
import { useMedia } from '../../lib/hooks';
import { Pending, cx } from '../../ui/kit';
import { useMe, useSettings } from '../data';
import { CallSettings } from './Calls';
import { ConnectSettings } from './Connect';
import { DataSettings } from './Data';
import { NotificationSettings } from './Notifications';
import { PaymentSettings } from './Payments';
import { ProfileSettings } from './Profile';
import { CostSettings, HourSettings, ShopSettings } from './Shop';
import { AccountSettings, TeamSettings } from './Team';
import { WebsiteSettings } from './Website';
import './settings.css';

interface Tab { id: string; label: string; text: string; icon: LucideIcon; page: ComponentType; everyone?: boolean }

const GROUPS: { title: string; tabs: Tab[] }[] = [
  {
    title: 'Your shop',
    tabs: [
      { id: 'shop', label: 'Shop details', text: 'Name, contact, delivery and returns', icon: Store, page: ShopSettings },
      { id: 'payments', label: 'Payments', text: 'How customers pay you', icon: CreditCard, page: PaymentSettings },
      { id: 'hours', label: 'Opening hours', text: 'When you answer', icon: Clock3, page: HourSettings },
      { id: 'website', label: 'Links and QR codes', text: 'Bring people to your shop and chat', icon: Globe, page: WebsiteSettings, everyone: true },
    ],
  },
  {
    title: 'WhatsApp',
    tabs: [
      { id: 'whatsapp', label: 'Connection', text: 'Your WhatsApp number', icon: PlugZap, page: ConnectSettings },
      { id: 'profile', label: 'Business profile', text: 'What customers see about you', icon: IdCard, page: ProfileSettings },
      { id: 'calls', label: 'Calls', text: 'When customers can call you', icon: PhoneCall, page: CallSettings },
      { id: 'costs', label: 'Prices', text: 'What Meta charges', icon: Coins, page: CostSettings },
    ],
  },
  {
    title: 'This app',
    tabs: [
      { id: 'notifications', label: 'Notifications', text: 'Know at once when someone writes or orders', icon: BellRing, page: NotificationSettings, everyone: true },
      { id: 'team', label: 'Team', text: 'Who can sign in', icon: UsersRound, page: TeamSettings },
      { id: 'account', label: 'Your password', text: 'Change how you sign in', icon: KeyRound, page: AccountSettings, everyone: true },
      { id: 'data', label: 'Backup and practice data', text: 'Save a copy, or start clean', icon: DatabaseBackup, page: DataSettings },
    ],
  },
];

export default function SettingsPage({ tab, crowded }: { tab: string | null; crowded: boolean }) {
  const { owner } = useMe();
  const small = useMedia(crowded ? '(max-width: 1284px)' : '(max-width: 900px)');
  const settings = useSettings();
  const groups = GROUPS.map((g) => ({ ...g, tabs: g.tabs.filter((t) => owner || t.everyone) })).filter((g) => g.tabs.length);
  const all = groups.flatMap((g) => g.tabs);
  const open = all.find((t) => t.id === tab) ?? (small ? null : all[0]!);
  return (
    <div className="page">
      <div className="page-in settings">
        {(!small || !open) && (
          <nav aria-label="Settings">
            <h1>Settings</h1>
            {groups.map((group) => (
              <section key={group.title}>
                <h2>{group.title}</h2>
                {group.tabs.map((t) => (
                  <Link key={t.id} href={`/settings/${t.id}`} className={cx(t === open && 'on')} aria-current={t === open ? 'page' : undefined}>
                    <t.icon aria-hidden /><span>{t.label}{small && <small>{t.text}</small>}</span>{small && <ChevronRight aria-hidden />}
                  </Link>
                ))}
              </section>
            ))}
          </nav>
        )}
        {open && (
          <div className="settings-body">
            {small && <Link href="/settings" className="back"><ChevronLeft aria-hidden /> Settings</Link>}
            <header className="page-head"><div><h1>{open.label}</h1></div></header>
            {settings.data ? <open.page key={open.id} /> : <Pending of={settings} />}
          </div>
        )}
      </div>
    </div>
  );
}
