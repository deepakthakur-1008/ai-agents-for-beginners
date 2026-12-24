/** Turns the choices in Settings, Calls into the form WhatsApp keeps with the phone number. */
import { WEEKDAYS } from '../lib/time.js';

const DAYS = { mon: 'MONDAY', tue: 'TUESDAY', wed: 'WEDNESDAY', thu: 'THURSDAY', fri: 'FRIDAY', sat: 'SATURDAY', sun: 'SUNDAY' };
const LAST_MINUTE = 24 * 60 - 1;

const toMinutes = (text) => {
  const [hour, minute] = text.split(':').map(Number);
  return hour * 60 + minute;
};
const toClock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`;

/** WhatsApp wants each day on its own, so a shop that closes after midnight gets the rest on the next day. */
export function weeklyHours(days) {
  const spans = WEEKDAYS.map(() => []);
  WEEKDAYS.forEach((day, index) => {
    if (!days[day]) return;
    const from = toMinutes(days[day].open);
    const to = toMinutes(days[day].close);
    if (from < to) spans[index].push([from, to]);
    else spans[index].push([from, LAST_MINUTE]), spans[(index + 1) % 7].push([0, to]);
  });
  return spans.flatMap((list, index) => {
    const joined = [];
    for (const [from, to] of list.filter(([a, b]) => a < b).sort((a, b) => a[0] - b[0])) {
      const last = joined.at(-1);
      if (last && from <= last[1]) last[1] = Math.max(last[1], to);
      else joined.push([from, to]);
    }
    return joined.map(([from, to]) => ({ day_of_week: DAYS[WEEKDAYS[index]], open_time: toClock(from), close_time: toClock(to) }));
  });
}

const state = (on) => (on ? 'ENABLED' : 'DISABLED');

export function callingSettings({ calls, hours, timezone }) {
  const weekly = calls.hours === 'shop' && hours.enabled ? weeklyHours(hours.days) : [];
  return {
    status: state(calls.enabled),
    call_icon_visibility: calls.button ? 'DEFAULT' : 'DISABLE_ALL',
    callback_permission_status: state(calls.callback),
    call_hours: weekly.length ? { status: 'ENABLED', timezone_id: timezone, weekly_operating_hours: weekly, holiday_schedule: [] } : { status: 'DISABLED' },
  };
}

/** What Meta says about calling one customer. The words for a state differ between its pages, so several are understood. */
export function readPermission({ permission = {}, actions = [] } = {}) {
  const status = String(permission.status ?? '').toLowerCase();
  const until = Number(permission.expiration_time) || 0;
  const ask = actions.find((a) => a.action_name === 'send_call_permission_request');
  const start = actions.find((a) => a.action_name === 'start_call');
  const reached = (ask?.limits ?? []).filter((l) => l.current_usage >= l.max_allowed).map((l) => Number(l.limit_expiration_time) * 1000 || 0);
  const permanent = status === 'permanent' || (status === 'granted' && !until);
  return {
    allowed: permanent || ['temporary', 'granted'].includes(status),
    permanent,
    until: until ? until * 1000 : null,
    canAsk: ask?.can_perform_action ?? null,
    askAgainAt: reached.length ? Math.max(...reached) || null : null,
    /** Allowed by the customer, yet not possible at the moment, usually because of the daily limit. */
    blocked: start ? !start.can_perform_action : false,
  };
}
