import { useQueryClient } from '@tanstack/react-query';
import {
  Bot, ChartColumn, House, LogOut, Megaphone, Menu as MenuIcon, MessageCircle, Moon, Package, Phone as PhoneIcon, Settings as SettingsIcon, ShoppingBag, Smartphone, Sun, SunMoon, UsersRound, WifiOff, type LucideIcon,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, Redirect, Route, Router, Switch, useLocation } from 'wouter';
import { post } from '../lib/api';
import { useMedia } from '../lib/hooks';
import { useLive, useOnline } from '../lib/live';
import { getTheme, setTheme, type Theme } from '../lib/theme';
import { Phone, type Ringing } from '../phone/Phone';
import { Avatar, Loading, Menu, Problem, cx, type MenuItem } from '../ui/kit';
import { CallCenter } from './calls';
import { ChatsPage } from './chats/ChatsPage';
import { useHome, useMe, useSession, useSync } from './data';
import { HomePage } from './HomePage';
import { useNotify } from './notify';
import { SetupPage, SignInPage } from './welcome';
import './admin.css';

// Chats and Home open at once. The rest is loaded when it is first needed.
const CallsPage = lazy(() => import('./CallsPage'));
const OrdersPage = lazy(() => import('./OrdersPage'));
const ProductsPage = lazy(() => import('./ProductsPage'));
const CustomersPage = lazy(() => import('./CustomersPage'));
const MarketingPage = lazy(() => import('./marketing/MarketingPage'));
const AutomationsPage = lazy(() => import('./AutomationsPage'));
const ReportsPage = lazy(() => import('./ReportsPage'));
const SettingsPage = lazy(() => import('./settings/SettingsPage'));

export function App() {
  const { data, error, refetch } = useSession();
  const client = useQueryClient();
  useEffect(() => {
    const signedOut = () => {
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' });
      void client.invalidateQueries({ queryKey: ['session'] });
    };
    window.addEventListener('signed-out', signedOut);
    return () => window.removeEventListener('signed-out', signedOut);
  }, [client]);
  if (error && !data) return <Problem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  if (!data.user) return <SignInPage session={data} />;
  if (data.needsSetup) return <SetupPage owner={data.user.role === 'owner'} />;
  return (
    <Router base="/admin">
      <Shell />
    </Router>
  );
}

interface Place { to: string; label: string; icon: LucideIcon; count?: number; more?: boolean }

function Shell() {
  const [path, go] = useLocation();
  const { connected, store } = useMe();
  const { data: home } = useHome();
  const small = useMedia('(max-width: 760px)');
  const online = useOnline();
  const notify = useNotify();
  const account = useAccountMenu();
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [ringing, setRinging] = useState<Ringing | null>(null);
  const openChat = path.match(/^\/chats\/([\w-]+)/)?.[1] ?? null;
  useSync(openChat, notify);

  useEffect(() => {
    const open = (event: Event) => go((event as CustomEvent<string>).detail);
    const show = () => setPhoneOpen(true);
    window.addEventListener('go-to', open);
    window.addEventListener('open-phone', show);
    return () => {
      window.removeEventListener('go-to', open);
      window.removeEventListener('open-phone', show);
    };
  }, [go]);

  // Calling a practice customer makes the practice phone ring, so it has to be on the screen.
  useLive(({ type, data }) => {
    if (type !== 'practice.call') return;
    if (data.action === 'connect') {
      setRinging({ callId: data.callId, contactId: data.contactId, offer: data.session.sdp });
      setPhoneOpen(true);
    } else if (['taken', 'reject', 'terminate'].includes(data.action)) setRinging((now) => (now?.callId === data.callId ? null : now));
  });

  const unread = home?.unread ?? 0;
  useEffect(() => {
    document.title = `${unread ? `(${unread}) ` : ''}${store.name} | ChatShop`;
  }, [unread, store.name]);

  const places: Place[] = [
    { to: '/', label: 'Home', icon: House },
    { to: '/chats', label: 'Chats', icon: MessageCircle, count: unread },
    { to: '/calls', label: 'Calls', icon: PhoneIcon, count: home?.missedCalls, more: true },
    { to: '/orders', label: 'Orders', icon: ShoppingBag, count: (home?.toPack ?? 0) + (home?.toShip ?? 0) },
    { to: '/products', label: 'Products', icon: Package },
    { to: '/customers', label: 'Customers', icon: UsersRound, more: true },
    { to: '/marketing', label: 'Marketing', icon: Megaphone, more: true },
    { to: '/automations', label: 'Automations', icon: Bot, more: true },
    { to: '/reports', label: 'Reports', icon: ChartColumn, more: true },
    { to: '/settings', label: 'Settings', icon: SettingsIcon, more: true },
  ];
  const at = (to: string) => (to === '/' ? path === '/' : path.startsWith(to));
  const hidden = places.filter((place) => place.more);
  const badge = (n?: number) => (n ? <b className="badge" aria-label={`${n} waiting`}>{n > 99 ? '99+' : n}</b> : null);

  return (
    <div className={cx('shell', small && openChat && 'in-chat', phoneOpen && 'with-phone')}>
      <a className="skip" href="#main">Skip to the page</a>
      <nav className="rail" aria-label="Main">
        <Link href="/" className="brand" aria-label="ChatShop home"><img src="/icon.svg" alt="" width={34} height={34} /></Link>
        {places.filter((p) => !small || !p.more).map((place) => (
          <Link key={place.to} href={place.to} className={cx(at(place.to) && 'on')} aria-current={at(place.to) ? 'page' : undefined}>
            <place.icon aria-hidden />
            <span>{place.label}</span>
            {badge(place.count)}
          </Link>
        ))}
        {small ? (
          <Menu
            trigger={<button type="button" className={cx('rail-more', hidden.some((p) => at(p.to)) && 'on')}><MenuIcon aria-hidden /><span>More</span>{badge(hidden.reduce((sum, p) => sum + (p.count ?? 0), 0))}</button>}
            items={[
              ...hidden.map((p) => ({ label: p.label, hint: p.count ? `${p.count} waiting` : undefined, icon: p.icon, onSelect: () => go(p.to) })),
              !connected && { label: 'Practice phone', icon: Smartphone, onSelect: () => setPhoneOpen(true) },
              '-',
              ...account,
            ]}
          />
        ) : (
          <div className="rail-end">
            {!connected && (
              <button type="button" className={cx(phoneOpen && 'on')} aria-pressed={phoneOpen} onClick={() => setPhoneOpen(!phoneOpen)}>
                <Smartphone aria-hidden /><span>Practice phone</span>
              </button>
            )}
            <AccountMenu items={account} />
          </div>
        )}
      </nav>
      <main id="main" tabIndex={-1}>
        {!online && <div className="strip bad" role="status"><WifiOff aria-hidden /> Connection lost. Trying to reconnect. New messages will appear as soon as it is back.</div>}
        <Suspense fallback={<Loading />}>
          <Switch>
            <Route path="/"><HomePage /></Route>
            <Route path="/chats/:id?">{({ id }) => <ChatsPage id={id ?? null} crowded={phoneOpen} />}</Route>
            <Route path="/calls"><CallsPage /></Route>
            <Route path="/orders/:id?">{({ id }) => <OrdersPage id={id ?? null} />}</Route>
            <Route path="/products/:id?">{({ id }) => <ProductsPage id={id ?? null} />}</Route>
            <Route path="/customers/:id?">{({ id }) => <CustomersPage id={id ?? null} />}</Route>
            <Route path="/marketing/:tab?/:id?">{({ tab, id }) => <MarketingPage tab={tab ?? 'broadcasts'} id={id ?? null} />}</Route>
            <Route path="/automations/:tab?">{({ tab }) => <AutomationsPage tab={tab ?? null} />}</Route>
            <Route path="/reports"><ReportsPage /></Route>
            <Route path="/settings/:tab?">{({ tab }) => <SettingsPage tab={tab ?? null} />}</Route>
            <Route><Redirect to="/" /></Route>
          </Switch>
        </Suspense>
      </main>
      {!connected && phoneOpen && (
        <aside className="phone-dock" aria-label="Practice phone"><Phone embedded ringing={ringing} onClose={() => setPhoneOpen(false)} /></aside>
      )}
      <CallCenter />
    </div>
  );
}

export const openPhone = () => window.dispatchEvent(new Event('open-phone'));

const THEMES: { value: Theme; label: string; icon: LucideIcon }[] = [
  { value: 'auto', label: 'Match my device', icon: SunMoon },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

/** Choices that belong to the person and their device, wherever the menu is shown. */
function useAccountMenu(): (MenuItem | '-')[] {
  const client = useQueryClient();
  const { choices } = useNotify();
  const [theme, change] = useState(getTheme);
  const signOut = async () => {
    await post('/logout').catch(() => {});
    client.clear();
    location.href = '/admin';
  };
  return [
    ...choices,
    '-',
    ...THEMES.map(({ value, label, icon }) => ({ label, icon, checked: theme === value, onSelect: () => (setTheme(value), change(value)) })),
    '-',
    { label: 'Sign out', icon: LogOut, onSelect: () => void signOut() },
  ];
}

function AccountMenu({ items }: { items: (MenuItem | '-')[] }) {
  const { user } = useMe();
  return <Menu align="start" trigger={<button type="button" className="account" aria-label={`${user.name}, account`}><Avatar name={user.name} size={34} /></button>} items={items} />;
}
