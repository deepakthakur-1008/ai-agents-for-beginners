/** Amounts are stored as whole numbers in the currency's smallest unit (paise, cents). */
import { fail } from './util.js';

const digitsCache = new Map();

export function currencyDigits(currency) {
  if (!digitsCache.has(currency)) {
    const options = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions();
    digitsCache.set(currency, options.maximumFractionDigits);
  }
  return digitsCache.get(currency);
}

export function isCurrency(code) {
  try {
    currencyDigits(code);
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
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: Number.isInteger(amount) ? 0 : undefined,
  }).format(amount);
}

export function readPrice(value, label = 'Price') {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount < 0 || amount > 1e12) fail(`${label} must be zero or more.`);
  return amount;
}
