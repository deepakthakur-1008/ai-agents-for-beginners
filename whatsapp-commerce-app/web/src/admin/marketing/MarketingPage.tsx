import { PlugZap } from 'lucide-react';
import { Link } from 'wouter';
import { useMe } from '../data';
import { Broadcasts } from './Broadcasts';
import { Coupons } from './Coupons';
import { Templates } from './Templates';
import '../chats/chats.css';
import './marketing.css';

const TABS = [
  { id: 'broadcasts', label: 'Broadcasts' },
  { id: 'offers', label: 'Offer codes' },
  { id: 'templates', label: 'Message templates' },
];

export default function MarketingPage({ tab, id }: { tab: string; id: string | null }) {
  const { connected, practising } = useMe();
  const at = TABS.some((t) => t.id === tab) ? tab : 'broadcasts';
  return (
    <div className="page">
      <div className="page-in">
        <header className="page-head"><div><h1>Marketing</h1></div></header>
        <nav className="tabs" aria-label="Marketing">
          {TABS.map((t) => <Link key={t.id} href={`/marketing/${t.id}`} aria-current={t.id === at ? 'page' : undefined}>{t.label}</Link>)}
        </nav>
        {!connected && !practising && at !== 'offers' && <p className="strip info rounded"><PlugZap aria-hidden /><span>WhatsApp is not connected yet, so this only reaches practice customers. Offer codes work on your website already.</span><Link href="/settings/whatsapp">Connect</Link></p>}
        {at === 'broadcasts' && <Broadcasts id={id} />}
        {at === 'offers' && <Coupons />}
        {at === 'templates' && <Templates />}
      </div>
    </div>
  );
}
