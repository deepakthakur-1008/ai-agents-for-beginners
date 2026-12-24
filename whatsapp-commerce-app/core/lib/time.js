export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const formatters = new Map();
function formatter(timezone) {
  if (!formatters.has(timezone)) {
    formatters.set(
      timezone,
      new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        weekday: 'short',
      }),
    );
  }
  return formatters.get(timezone);
}

export function isTimezone(name) {
  try {
    formatter(name);
    return true;
  } catch {
    return false;
  }
}

/** The clock on the wall in a time zone. */
export function wallClock(at, timezone) {
  const parts = Object.fromEntries(formatter(timezone).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return {
    year: +parts.year,
    month: +parts.month,
    day: +parts.day,
    hour: +parts.hour,
    minute: +parts.minute,
    second: +parts.second,
    weekday: parts.weekday.toLowerCase(),
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/** The moment a wall-clock time happens in a time zone. */
export function fromWallClock({ year, month, day, hour = 0, minute = 0 }, timezone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (at) => {
    const w = wallClock(at, timezone);
    return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(at / 1000) * 1000;
  };
  const first = guess - offsetAt(guess);
  return guess - offsetAt(first);
}

export function startOfDay(at, timezone, daysAgo = 0) {
  const { year, month, day } = wallClock(at, timezone);
  return fromWallClock({ year, month, day: day - daysAgo }, timezone);
}

export function startOfMonth(at, timezone) {
  const { year, month } = wallClock(at, timezone);
  return fromWallClock({ year, month, day: 1 }, timezone);
}

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const minutes = (text) => {
  const [h, m] = text.split(':').map(Number);
  return h * 60 + m;
};

export function isOpenAt(hours, at, timezone) {
  if (!hours.enabled) return true;
  const now = wallClock(at, timezone);
  const current = now.hour * 60 + now.minute;
  const today = hours.days[now.weekday];
  if (today && minutes(today.open) < minutes(today.close)) {
    if (current >= minutes(today.open) && current < minutes(today.close)) return true;
  } else if (today && current >= minutes(today.open)) return true;
  // A shop that closes after midnight is still open from the day before.
  const before = hours.days[WEEKDAYS[(WEEKDAYS.indexOf(now.weekday) + 6) % 7]];
  return Boolean(before && minutes(before.open) >= minutes(before.close) && current < minutes(before.close));
}

const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

export function clockText(text) {
  const [h, m] = text.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** "9 am today", "10 am tomorrow", "9 am on Monday" */
export function nextOpening(hours, at, timezone) {
  const now = wallClock(at, timezone);
  const index = WEEKDAYS.indexOf(now.weekday);
  for (let ahead = 0; ahead < 8; ahead++) {
    const name = WEEKDAYS[(index + ahead) % 7];
    const day = hours.days[name];
    if (!day || (ahead === 0 && minutes(day.open) <= now.hour * 60 + now.minute)) continue;
    const when = ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : `on ${DAY_NAMES[name]}`;
    return `${clockText(day.open)} ${when}`;
  }
  return 'soon';
}
