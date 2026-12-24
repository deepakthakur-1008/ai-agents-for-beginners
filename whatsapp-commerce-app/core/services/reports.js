import { DAY, startOfDay, startOfMonth, wallClock } from '../lib/time.js';
import { parseJson } from '../lib/util.js';
import { FREE_REPLIES } from './settings.js';

export function reportService({ db, now, settings, campaigns, products }) {
  const costs = () => settings.get('costs');

  /** What Meta will roughly charge for messages sent since a moment in time. */
  function cost(since) {
    const rates = costs();
    const rows = db.all(
      `SELECT category, count(*) AS n FROM messages WHERE direction = 'out' AND billable = 1 AND status IN ('delivered', 'read') AND created_at >= ? GROUP BY category`,
      since,
    );
    let total = 0;
    let known = Boolean(rates.currency);
    const byType = rows.map(({ category, n }) => {
      const rate = rates[category?.split('_')[0]] ?? null;
      if (rate === null) known = false;
      total += (rate ?? 0) * n;
      return { category, count: n, amount: rate === null ? null : rate * n };
    });
    return { byType, total: known || !rows.length ? total : null, currency: rates.currency };
  }

  function repliesThisMonth() {
    const since = startOfMonth(now(), settings.get('store').timezone);
    return db.get(
      "SELECT count(*) AS n FROM messages WHERE direction = 'out' AND type != 'template' AND wamid IS NOT NULL AND status IN ('delivered', 'read') AND coalesce(sent_by, '') != 'phone' AND created_at >= ?",
      since,
    ).n;
  }

  /** Middle value of how long customers waited for a person's first answer. */
  function replyTime(since) {
    const rows = db.all(
      `SELECT min(o.created_at) - i.created_at AS wait FROM messages i
       JOIN messages o ON o.conversation_id = i.conversation_id AND o.direction = 'out' AND o.sent_by LIKE 'usr%' AND o.created_at > i.created_at
       WHERE i.direction = 'in' AND i.created_at >= ?
         AND NOT EXISTS (SELECT 1 FROM messages p WHERE p.conversation_id = i.conversation_id AND p.direction = 'in' AND p.created_at < i.created_at
           AND NOT EXISTS (SELECT 1 FROM messages q WHERE q.conversation_id = i.conversation_id AND q.direction = 'out' AND q.sent_by LIKE 'usr%'
             AND q.created_at > p.created_at AND q.created_at < i.created_at))
       GROUP BY i.id`,
      since,
    );
    if (!rows.length) return null;
    const waits = rows.map((r) => r.wait).sort((a, b) => a - b);
    return waits[Math.floor(waits.length / 2)];
  }

  function sales(from, to) {
    return db.get(
      "SELECT count(*) AS orders, coalesce(sum(total), 0) AS revenue FROM orders WHERE status != 'cancelled' AND created_at >= ? AND created_at < ?",
      from, to,
    );
  }

  return {
    cost,
    repliesThisMonth,

    home(user) {
      const { timezone, currency } = settings.get('store');
      const today = startOfDay(now(), timezone);
      const count = (sql, ...params) => db.get(sql, ...params).n;
      return {
        currency,
        today: sales(today, now() + 1),
        yesterday: sales(startOfDay(now(), timezone, 1), today),
        unread: count('SELECT count(*) AS n FROM conversations WHERE unread > 0 AND archived = 0'),
        waiting: count('SELECT count(*) AS n FROM conversations WHERE needs_human = 1 AND archived = 0'),
        mine: count('SELECT count(*) AS n FROM conversations WHERE assigned_to = ? AND archived = 0', user.id),
        toPack: count("SELECT count(*) AS n FROM orders WHERE status = 'confirmed'"),
        toShip: count("SELECT count(*) AS n FROM orders WHERE status = 'packed'"),
        unpaid: count("SELECT count(*) AS n FROM orders WHERE status = 'new'"),
        lowStock: products.list({ all: false }).filter((p) => p.stock !== null && p.stock <= 3).map(({ id, name, stock }) => ({ id, name, stock })),
        replies: { used: repliesThisMonth(), free: FREE_REPLIES },
        cost: cost(startOfMonth(now(), timezone)),
      };
    },

    overview({ days = 30 } = {}) {
      const { timezone, currency } = settings.get('store');
      const length = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
      const from = startOfDay(now(), timezone, length - 1);
      const before = startOfDay(now(), timezone, length * 2 - 1);
      const daily = new Map();
      for (let i = length - 1; i >= 0; i--) {
        const date = wallClock(startOfDay(now(), timezone, i) + DAY / 2, timezone).date;
        daily.set(date, { date, revenue: 0, orders: 0, received: 0, sent: 0 });
      }
      const dayOf = (at) => daily.get(wallClock(at, timezone).date);
      const items = new Map();
      const sources = new Map();
      for (const order of db.all("SELECT * FROM orders WHERE status != 'cancelled' AND created_at >= ?", from)) {
        const day = dayOf(order.created_at);
        if (day) {
          day.revenue += order.total;
          day.orders += 1;
        }
        const source = sources.get(order.source) ?? { source: order.source, orders: 0, revenue: 0 };
        source.orders += 1;
        source.revenue += order.total;
        sources.set(order.source, source);
        for (const line of parseJson(order.items, [])) {
          const item = items.get(line.productId) ?? { name: line.name, quantity: 0, revenue: 0 };
          item.quantity += line.quantity;
          item.revenue += line.total;
          items.set(line.productId, item);
        }
      }
      for (const { at, direction } of db.all("SELECT created_at AS at, direction FROM messages WHERE direction IN ('in', 'out') AND created_at >= ?", from)) {
        const day = dayOf(at);
        if (day) day[direction === 'in' ? 'received' : 'sent'] += 1;
      }
      const carts = db.get(
        "SELECT count(*) AS reminded, sum(status = 'ordered') AS recovered FROM carts WHERE reminded_at IS NOT NULL AND reminded_at >= ?",
        from,
      );
      const recovered = db.get(
        "SELECT coalesce(sum(o.total), 0) AS n FROM carts c JOIN orders o ON o.id = c.order_id WHERE c.reminded_at >= ? AND o.created_at > c.reminded_at AND o.status != 'cancelled'",
        from,
      ).n;
      const ratings = db.get('SELECT count(rating) AS count, avg(rating) AS average FROM orders WHERE rating IS NOT NULL AND created_at >= ?', from);
      return {
        currency,
        days: length,
        now: sales(from, now() + 1),
        before: sales(before, from),
        daily: [...daily.values()],
        products: [...items.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 8),
        sources: [...sources.values()].sort((a, b) => b.revenue - a.revenue),
        chats: db.get("SELECT count(DISTINCT conversation_id) AS n FROM messages WHERE direction = 'in' AND created_at >= ?", from).n,
        replyTime: replyTime(from),
        carts: { reminded: carts.reminded, recovered: carts.recovered ?? 0, revenue: recovered },
        ratings: { count: ratings.count, average: ratings.average },
        cost: cost(from),
        replies: { used: repliesThisMonth(), free: FREE_REPLIES },
        broadcasts: campaigns.list().filter((c) => c.createdAt >= from).slice(0, 5),
      };
    },
  };
}
