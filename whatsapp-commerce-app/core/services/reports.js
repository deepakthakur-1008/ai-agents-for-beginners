import { DAY, startOfDay, startOfMonth, wallClock } from '../lib/time.js';
import { parseJson } from '../lib/util.js';
import { FREE_REPLIES } from './settings.js';

export function reportService({ db, now, settings, campaigns, products, conversations, calls, practising }) {
  const costs = () => settings.get('costs');
  /** Rehearsals fill the reports until the shop opens. From then on only real customers count. */
  const demo = () => (practising() ? 1 : 0);
  const CHATS = 'JOIN conversations v ON v.id = m.conversation_id JOIN contacts c ON c.id = v.contact_id';

  /** What Meta will roughly charge for messages and calls since a moment in time. */
  function cost(since) {
    const rates = costs();
    const rows = db.all(
      `SELECT m.category, count(*) AS n FROM messages m ${CHATS}
       WHERE m.direction = 'out' AND m.billable = 1 AND m.status IN ('delivered', 'read') AND m.created_at >= ? AND c.demo = ? GROUP BY m.category`,
      since, demo(),
    );
    let total = 0;
    let known = Boolean(rates.currency);
    const byType = rows.map(({ category, n }) => {
      const rate = rates[category?.split('_')[0]] ?? null;
      if (rate === null) known = false;
      total += (rate ?? 0) * n;
      return { category, count: n, amount: rate === null ? null : rate * n };
    });
    const minutes = calls.stats(since, demo()).billedMinutes;
    if (minutes) {
      if (rates.calls === null) known = false;
      total += (rates.calls ?? 0) * minutes;
      byType.push({ category: 'calls', count: minutes, amount: rates.calls === null ? null : rates.calls * minutes });
    }
    return { byType, total: known || !byType.length ? total : null, currency: rates.currency };
  }

  function repliesThisMonth() {
    const since = startOfMonth(now(), settings.get('store').timezone);
    return db.get(
      `SELECT count(*) AS n FROM messages m ${CHATS}
       WHERE m.direction = 'out' AND m.type NOT IN ('template', 'call') AND m.wamid IS NOT NULL AND m.status IN ('delivered', 'read')
         AND coalesce(m.sent_by, '') != 'phone' AND m.created_at >= ? AND c.demo = ?`,
      since, demo(),
    ).n;
  }

  /** Middle value of how long customers waited for a person. What the menu or the AI answered was not waiting for a person. */
  function replyTime(since) {
    const waits = db.all(
      `SELECT m.waited FROM messages m ${CHATS}
       WHERE m.waited IS NOT NULL AND coalesce(m.status, '') != 'failed' AND m.created_at >= ? AND c.demo = ? ORDER BY m.waited`,
      since, demo(),
    );
    return waits.length ? waits[Math.floor(waits.length / 2)].waited : null;
  }

  function sales(from, to) {
    return db.get(
      "SELECT count(*) AS orders, coalesce(sum(total), 0) AS revenue FROM orders WHERE status != 'cancelled' AND created_at >= ? AND created_at < ? AND demo = ?",
      from, to, demo(),
    );
  }

  return {
    cost,
    repliesThisMonth,

    home(user) {
      const { timezone, currency } = settings.get('store');
      const today = startOfDay(now(), timezone);
      const chats = conversations.counts(user);
      const orders = (status) => db.get('SELECT count(*) AS n FROM orders WHERE status = ? AND demo = ?', status, demo()).n;
      return {
        currency,
        today: sales(today, now() + 1),
        yesterday: sales(startOfDay(now(), timezone, 1), today),
        unread: chats.unread,
        waiting: chats.waiting,
        mine: chats.mine,
        missedCalls: calls.missed(),
        toPack: orders('confirmed'),
        toShip: orders('packed'),
        unpaid: orders('new'),
        lowStock: products.list().filter((p) => p.stock !== null && p.stock <= 3).map(({ id, name, stock }) => ({ id, name, stock })),
        replies: { used: repliesThisMonth(), free: FREE_REPLIES },
        cost: cost(startOfMonth(now(), timezone)),
      };
    },

    overview({ days = 30 } = {}) {
      const { timezone, currency } = settings.get('store');
      const length = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
      const from = startOfDay(now(), timezone, length - 1);
      const before = startOfDay(now(), timezone, length * 2 - 1);
      const daily = Array.from({ length }, (_, i) => {
        const start = startOfDay(now(), timezone, length - 1 - i);
        return { start, date: wallClock(start + DAY / 2, timezone).date, revenue: 0, orders: 0, received: 0, sent: 0 };
      });
      const dayOf = (at) => daily.findLast((day) => day.start <= at);
      const items = new Map();
      const sources = new Map();
      for (const order of db.all("SELECT * FROM orders WHERE status != 'cancelled' AND created_at >= ? AND demo = ?", from, demo())) {
        const day = dayOf(order.created_at);
        day.revenue += order.total;
        day.orders += 1;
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
      const writers = new Set();
      const written = db.all(
        `SELECT m.created_at AS at, m.direction, m.conversation_id AS chat FROM messages m ${CHATS}
         WHERE m.direction IN ('in', 'out') AND m.type != 'call' AND m.created_at >= ? AND c.demo = ?`,
        from, demo(),
      );
      for (const { at, direction, chat } of written) {
        dayOf(at)[direction === 'in' ? 'received' : 'sent'] += 1;
        if (direction === 'in') writers.add(chat);
      }
      const carts = db.get(
        "SELECT count(*) AS reminded, sum(k.status = 'ordered') AS recovered FROM carts k JOIN contacts c ON c.id = k.contact_id WHERE k.reminded_at >= ? AND c.demo = ?",
        from, demo(),
      );
      const recovered = db.get(
        "SELECT coalesce(sum(o.total), 0) AS n FROM carts c JOIN orders o ON o.id = c.order_id WHERE c.reminded_at >= ? AND o.created_at > c.reminded_at AND o.status != 'cancelled' AND o.demo = ?",
        from, demo(),
      ).n;
      const ratings = db.get('SELECT count(rating) AS count, avg(rating) AS average FROM orders WHERE rating IS NOT NULL AND created_at >= ? AND demo = ?', from, demo());
      return {
        currency,
        days: length,
        now: sales(from, now() + 1),
        before: sales(before, from),
        daily: daily.map(({ start, ...day }) => day),
        products: [...items.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 8),
        sources: [...sources.values()].sort((a, b) => b.revenue - a.revenue),
        chats: writers.size,
        calls: calls.stats(from, demo()),
        replyTime: replyTime(from),
        carts: { reminded: carts.reminded, recovered: carts.recovered ?? 0, revenue: recovered },
        ratings: { count: ratings.count, average: ratings.average },
        cost: cost(from),
        replies: { used: repliesThisMonth(), free: FREE_REPLIES },
        broadcasts: campaigns.list().filter((c) => c.createdAt >= from && c.practice === practising()).slice(0, 5),
      };
    },
  };
}
