import { currencyDigits, formatMoney, toMajor, toMinor } from '../../../core/lib/money.js';

export { textOn } from '../../../core/lib/color.js';

export { toMajor };

export const money = (amount: number, currency: string): string => formatMoney(amount, currency);

/** What to put in a price box, and how to read it back. Prices are kept in the smallest unit, such as paise. */
export const priceText = (amount: number | null | undefined, currency: string) => (amount === null || amount === undefined ? '' : toMajor(amount, currency).toFixed(amount % 10 ** currencyDigits(currency) ? currencyDigits(currency) : 0));
export function readPrice(text: string, currency: string): number | null {
  const digits = currencyDigits(currency);
  let plain = text.replace(/[^\d.,]/g, '');
  // In 1.234,50 the comma comes last, so the dots only group the thousands.
  if (plain.includes('.') && plain.lastIndexOf(',') > plain.lastIndexOf('.')) plain = plain.replaceAll('.', '');
  // In 15.000 the dot groups thousands too, unless the currency really has three decimals.
  if (digits < 3) plain = plain.replace(/\.(?=\d{3}(\D|$))/g, '');
  // Commas group digits in 1,234 and 1,00,000. In 12,50 the comma is the decimal point.
  plain = plain.replace(/,(?=\d{3}(\D|$)|\d{2},)/g, '').replace(',', '.');
  return plain === '' || Number.isNaN(Number(plain)) ? null : toMinor(Number(plain), currency);
}

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const number = new Intl.NumberFormat();

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const daysAgo = (at: number) => Math.round((midnight(Date.now()) - midnight(at)) / 86_400_000);

export const timeOf = (at: number) => clock.format(at);
export const dateOf = (at: number) => (new Date(at).getFullYear() === new Date().getFullYear() ? shortDate : longDate).format(at);
/** For paper, where "Today" would soon be wrong. */
export const fullDate = (at: number) => `${longDate.format(at)}, ${timeOf(at)}`;
export const dateTime = (at: number) => `${dayLabel(at)}, ${timeOf(at)}`;
export const count = (value: number) => number.format(value);

export function dayLabel(at: number) {
  const days = daysAgo(at);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days === -1) return 'Tomorrow';
  return days > 1 && days < 7 ? weekday.format(at) : dateOf(at);
}

/** For the middle of a sentence: "today at 14:05", "28 Dec at 14:05". */
export function moment(at: number) {
  const day = dayLabel(at);
  return `${['Today', 'Yesterday', 'Tomorrow'].includes(day) ? day.toLowerCase() : day} at ${timeOf(at)}`;
}

/** For lists: the time today, otherwise the day. */
export const listTime = (at: number) => (daysAgo(at) === 0 ? timeOf(at) : dayLabel(at));

export function duration(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 && hours < 6 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return `${Math.round(hours / 24)} days`;
}

export const seconds = (total: number) => `${Math.floor(total / 60)}:${String(Math.floor(total % 60)).padStart(2, '0')}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const fileSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
/** Opens someone's chat in the owner's own WhatsApp. */
export const waLink = (digits: string, text = '') => `https://wa.me/${digits}${text && `?text=${encodeURIComponent(text)}`}`;
export const firstName = (name: string) => (/^[+\d@]/.test(name) ? name : (name.split(/\s+/)[0] ?? name));
