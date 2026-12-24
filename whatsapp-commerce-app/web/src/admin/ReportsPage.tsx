import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, Download, Star } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { get } from '../lib/api';
import { downloadCsv } from '../lib/csv';
import { count, duration, money, plural, toMajor } from '../lib/format';
import { useStored } from '../lib/hooks';
import type { Campaign } from '../lib/types';
import { Button, Loading, Problem, Segmented, cx } from '../ui/kit';
import { ChartPanel, DayChart, RankedBars, type Point } from './charts';
import { useMe } from './data';
import './reports.css';

interface Sales { orders: number; revenue: number }
interface Reports {
  currency: string;
  days: number;
  now: Sales;
  before: Sales;
  daily: { date: string; revenue: number; orders: number; received: number; sent: number }[];
  products: { name: string; quantity: number; revenue: number }[];
  sources: { source: string; orders: number; revenue: number }[];
  chats: number;
  calls: { received: number; answered: number; missed: number; made: number; reached: number; talkTime: number; billedMinutes: number };
  replyTime: number | null;
  carts: { reminded: number; recovered: number; revenue: number };
  ratings: { count: number; average: number | null };
  cost: { byType: { category: string | null; count: number; amount: number | null }[]; total: number | null; currency: string };
  replies: { used: number; free: number };
  broadcasts: Campaign[];
}

const RANGES = [{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }];
const SOURCES: Record<string, string> = { website: 'Website', chat: 'WhatsApp chat', 'website and chat': 'Website, finished in chat', 'created by you': 'Added by your team' };
const KINDS: Record<string, string> = { marketing: 'Offers', utility: 'Order updates', authentication: 'Login codes', service: 'Replies', calls: 'Calls you made' };
const RECEIVED = 'var(--series-1)';
const SENT = 'var(--series-2)';

const short = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const long = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** 1,200 in full, but 12K once numbers get long. */
const compact = (value: number, style: Intl.NumberFormatOptions, big: boolean) =>
  new Intl.NumberFormat('en', { ...style, ...(big ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: value % 1 ? 2 : 0 }) }).format(value);

export default function ReportsPage() {
  const [days, setDays] = useStored('report-days', '30');
  const { data, error, refetch, isPlaceholderData } = useQuery({ queryKey: ['reports', days], queryFn: () => get<Reports>(`/reports?days=${days}`), placeholderData: (before) => before, staleTime: 60_000 });
  if (error && !data) return <Problem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  const save = () => downloadCsv(`report-${data.days}-days.csv`, [
    ['Date', `Sales (${data.currency})`, 'Orders', 'Messages received', 'Messages sent'],
    ...data.daily.map((d) => [d.date, toMajor(d.revenue, data.currency), d.orders, d.received, d.sent]),
  ]);
  return (
    <div className="page">
      <div className="page-in reports">
        <header className="page-head">
          <div><h1>Reports</h1></div>
          <Segmented label="How far back" value={days} onChange={setDays} options={RANGES} />
          <Button icon={Download} onClick={save}>Download</Button>
        </header>
        <div className={cx('report-body', isPlaceholderData && 'stale')}><Body data={data} /></div>
      </div>
    </div>
  );
}

function Body({ data }: { data: Reports }) {
  const { connected, practising } = useMe();
  // Without WhatsApp an open shop has no chats, so there is nothing to say about them.
  const chats = connected || practising;
  const { currency, now, before, daily, calls, carts, ratings, cost } = data;
  const day = (date: string) => new Date(`${date}T12:00:00Z`);
  const points = (pick: (d: Reports['daily'][number]) => number[]): Point[] => daily.map((d) => ({ label: short.format(day(d.date)), full: long.format(day(d.date)), values: pick(d) }));
  const most = Math.max(...daily.map((d) => toMajor(d.revenue, currency)));
  const messages = Math.max(...daily.map((d) => Math.max(d.received, d.sent)));
  const newest = [...daily].reverse();
  const rate = (amount: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: cost.currency || 'USD', maximumFractionDigits: 2 }).format(amount);
  return (
    <>
      <div className="tiles">
        <Tile label="Sales" value={money(now.revenue, currency)}><Change now={now.revenue} before={before.revenue} days={data.days} /></Tile>
        <Tile label="Orders" value={count(now.orders)}><Change now={now.orders} before={before.orders} days={data.days} /></Tile>
        {chats ? (
          <>
            <Tile label="People who wrote to you" value={count(data.chats)} />
            <Tile label="Time to a first answer" value={data.replyTime === null ? 'No answers yet' : duration(data.replyTime)}>{data.replyTime !== null && 'Half of your customers wait less than this'}</Tile>
          </>
        ) : <Tile label="Average order" value={now.orders ? money(Math.round(now.revenue / now.orders), currency) : 'No orders yet'} />}
      </div>

      <ChartPanel title="Sales per day" columns={['Day', 'Sales', 'Orders']} rows={newest.map((d) => [long.format(day(d.date)), money(d.revenue, currency), d.orders])}>
        <DayChart
          kind="columns"
          label="Sales per day"
          points={points((d) => [toMajor(d.revenue, currency)])}
          series={[{ name: 'Sales', color: RECEIVED }]}
          axis={(v) => compact(v, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }, most >= 10_000)}
          value={(v) => new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: v % 1 ? 2 : 0 }).format(v)}
        />
      </ChartPanel>

      <div className="halves">
        <section className="panel">
          <div className="panel-head"><h2>Best sellers</h2></div>
          <div className="panel-body">{data.products.length ? <RankedBars rows={data.products.map((p) => ({ name: p.name, amount: p.revenue, note: `${count(p.quantity)} sold` }))} value={(v) => money(v, currency)} /> : <p className="hint">Products you sell show up here.</p>}</div>
        </section>
        <section className="panel">
          <div className="panel-head"><h2>Where orders come from</h2></div>
          <div className="panel-body">{data.sources.length ? <RankedBars rows={data.sources.map((s) => ({ name: SOURCES[s.source] ?? s.source, amount: s.revenue, note: plural(s.orders, 'order') }))} value={(v) => money(v, currency)} /> : <p className="hint">You will see whether people order on your website or in the chat.</p>}</div>
        </section>
      </div>

      {chats ? (
        <>
          <ChartPanel title="Messages per day" legend={[{ name: 'Received', color: RECEIVED }, { name: 'Sent', color: SENT }]} columns={['Day', 'Received', 'Sent']} rows={newest.map((d) => [long.format(day(d.date)), d.received, d.sent])}>
            <DayChart
              kind="lines"
              label="Messages per day"
              points={points((d) => [d.received, d.sent])}
              series={[{ name: 'Received', color: RECEIVED }, { name: 'Sent', color: SENT }]}
              axis={(v) => compact(v, {}, messages >= 10_000)}
              value={count}
              whole
            />
          </ChartPanel>

          <div className="halves">
            <section className="panel">
              <div className="panel-head"><h2>Your customers</h2></div>
              <dl className="panel-body facts big">
                <div><dt>Cart reminders</dt><dd>{carts.reminded ? <><b>{count(carts.recovered)} of {count(carts.reminded)}</b> came back and ordered, worth {money(carts.revenue, currency)}</> : <>None sent. <Link href="/automations">Set up cart reminders</Link></>}</dd></div>
                <div>
                  <dt>Calls from customers</dt>
                  <dd>{calls.received ? <><b>{count(calls.answered)} of {count(calls.received)}</b> answered{calls.missed > 0 && <>, <Link href="/calls?show=missed">{count(calls.missed)} missed</Link></>}</> : 'None yet'}</dd>
                </div>
                {calls.made > 0 && <div><dt>Calls you made</dt><dd><b>{count(calls.reached)} of {count(calls.made)}</b> picked up</dd></div>}
                {calls.talkTime > 0 && <div><dt>Time on the phone</dt><dd><b>{duration(calls.talkTime)}</b></dd></div>}
                <div><dt>Ratings</dt><dd>{ratings.count ? <><b>{ratings.average!.toFixed(1)}</b> out of 5 <Star aria-hidden className="star" /> from {plural(ratings.count, 'answer')}</> : 'No ratings yet'}</dd></div>
                <div><dt>Free replies this month</dt><dd><b>{count(data.replies.used)}</b> of {count(data.replies.free)} used</dd></div>
              </dl>
            </section>
            <section className="panel">
              <div className="panel-head"><h2>What WhatsApp costs</h2></div>
              <div className="panel-body">
                {cost.byType.length ? (
                  <table className="data">
                    <thead><tr><th>Kind</th><th>How many</th><th>About</th></tr></thead>
                    <tbody>
                      {cost.byType.map((row) => <tr key={row.category}><td>{KINDS[row.category?.split('_')[0] ?? ''] ?? 'Other'}</td><td>{row.category === 'calls' ? `${count(row.count)} min` : count(row.count)}</td><td>{row.amount === null ? 'No price set' : rate(row.amount)}</td></tr>)}
                    </tbody>
                    {cost.total !== null && <tfoot><tr><td>Total</td><td /><td>{rate(cost.total)}</td></tr></tfoot>}
                  </table>
                ) : <p className="hint">Nothing that costs money in this time.</p>}
                <p className="hint gap">{!connected ? 'Practice is free. This is what it would cost with a real number. ' : 'An estimate. Your bill is in Meta’s Business Suite. '}<Link href="/settings/costs">Change prices</Link></p>
              </div>
            </section>
          </div>
        </>
      ) : <p className="hint">Chats, calls, answer times and costs show up here once <Link href="/settings/whatsapp">WhatsApp is connected</Link>.</p>}

      {data.broadcasts.length > 0 && (
        <section className="panel">
          <div className="panel-head"><h2>Broadcasts</h2><Link href="/marketing/broadcasts">See all</Link></div>
          <div className="panel-body table-scroll">
            <table className="data">
              <thead><tr><th>Name</th><th>People</th><th>Delivered</th><th>Read</th><th>Replied</th></tr></thead>
              <tbody>
                {data.broadcasts.map((c) => (
                  <tr key={c.id}><td><Link href={`/marketing/broadcasts/${c.id}`}>{c.name}</Link></td><td>{count(c.results.total)}</td><td>{count(c.results.delivered)}</td><td>{count(c.results.read)}</td><td>{count(c.results.replied)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

function Tile({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return <section className="panel tile"><h2>{label}</h2><p className="figure">{value}</p>{children && <p className="muted">{children}</p>}</section>;
}

function Change({ now, before, days }: { now: number; before: number; days: number }) {
  if (!before) return <>Nothing to compare with yet</>;
  const part = Math.round(((now - before) / before) * 100);
  if (!part) return <>Same as the {days} days before</>;
  const Icon = part > 0 ? ArrowUpRight : ArrowDownRight;
  return <span className={part > 0 ? 'up' : 'down'}><Icon aria-hidden /><b>{Math.abs(part)}% {part > 0 ? 'more' : 'less'}</b> than the {days} days before</span>;
}
