/** Amounts are stored as whole numbers in the currency's smallest unit (paise, cents). */
import { fail } from './util.js';

// Browsers do not agree on which currencies have decimals, and a price must mean the same everywhere.
const NO_DECIMALS = new Set(
  'AFN ALL BIF CLP COP DJF GNF HUF IDR IQD IRR ISK JPY KMF KPW KRW LAK LBP MGA MMK PKR PYG RWF SLL SOS SYP UGX VND VUV XAF XOF XPF YER'.split(' '),
);
const THREE_DECIMALS = new Set(['BHD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

export const currencyDigits = (currency) => (NO_DECIMALS.has(currency) ? 0 : THREE_DECIMALS.has(currency) ? 3 : 2);

export function isCurrency(code) {
  try {
    new Intl.NumberFormat('en', { style: 'currency', currency: code });
    return /^[A-Z]{3}$/.test(code);
  } catch {
    return false;
  }
}

export const toMinor = (amount, currency) => Math.round(Number(amount) * 10 ** currencyDigits(currency));
export const toMajor = (minor, currency) => minor / 10 ** currencyDigits(currency);

export function formatMoney(minor, currency) {
  const locale = currency === 'INR' ? 'en-IN' : 'en';
  const amount = toMajor(minor, currency);
  const decimals = Number.isInteger(amount) ? 0 : currencyDigits(currency);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
}

export function readPrice(value, label = 'Price') {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount < 0 || amount > 1e12) fail(`${label} must be zero or more.`);
  return amount;
}
