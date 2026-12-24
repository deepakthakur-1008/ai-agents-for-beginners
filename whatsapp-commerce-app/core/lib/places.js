import { textOf } from './util.js';

/** Countries offered in setup: dial code, currency, and a usual time zone. */
export const COUNTRIES = [
  ['IN', 'India', '91', 'INR', 'Asia/Kolkata'],
  ['US', 'United States', '1', 'USD', 'America/New_York'],
  ['GB', 'United Kingdom', '44', 'GBP', 'Europe/London'],
  ['AE', 'United Arab Emirates', '971', 'AED', 'Asia/Dubai'],
  ['AR', 'Argentina', '54', 'ARS', 'America/Argentina/Buenos_Aires'],
  ['AU', 'Australia', '61', 'AUD', 'Australia/Sydney'],
  ['AT', 'Austria', '43', 'EUR', 'Europe/Vienna'],
  ['BH', 'Bahrain', '973', 'BHD', 'Asia/Bahrain'],
  ['BD', 'Bangladesh', '880', 'BDT', 'Asia/Dhaka'],
  ['BE', 'Belgium', '32', 'EUR', 'Europe/Brussels'],
  ['BR', 'Brazil', '55', 'BRL', 'America/Sao_Paulo'],
  ['CA', 'Canada', '1', 'CAD', 'America/Toronto'],
  ['CL', 'Chile', '56', 'CLP', 'America/Santiago'],
  ['CO', 'Colombia', '57', 'COP', 'America/Bogota'],
  ['EG', 'Egypt', '20', 'EGP', 'Africa/Cairo'],
  ['FR', 'France', '33', 'EUR', 'Europe/Paris'],
  ['DE', 'Germany', '49', 'EUR', 'Europe/Berlin'],
  ['GH', 'Ghana', '233', 'GHS', 'Africa/Accra'],
  ['HK', 'Hong Kong', '852', 'HKD', 'Asia/Hong_Kong'],
  ['ID', 'Indonesia', '62', 'IDR', 'Asia/Jakarta'],
  ['IE', 'Ireland', '353', 'EUR', 'Europe/Dublin'],
  ['IL', 'Israel', '972', 'ILS', 'Asia/Jerusalem'],
  ['IT', 'Italy', '39', 'EUR', 'Europe/Rome'],
  ['KE', 'Kenya', '254', 'KES', 'Africa/Nairobi'],
  ['KW', 'Kuwait', '965', 'KWD', 'Asia/Kuwait'],
  ['MY', 'Malaysia', '60', 'MYR', 'Asia/Kuala_Lumpur'],
  ['MX', 'Mexico', '52', 'MXN', 'America/Mexico_City'],
  ['NP', 'Nepal', '977', 'NPR', 'Asia/Kathmandu'],
  ['NL', 'Netherlands', '31', 'EUR', 'Europe/Amsterdam'],
  ['NZ', 'New Zealand', '64', 'NZD', 'Pacific/Auckland'],
  ['NG', 'Nigeria', '234', 'NGN', 'Africa/Lagos'],
  ['OM', 'Oman', '968', 'OMR', 'Asia/Muscat'],
  ['PK', 'Pakistan', '92', 'PKR', 'Asia/Karachi'],
  ['PE', 'Peru', '51', 'PEN', 'America/Lima'],
  ['PH', 'Philippines', '63', 'PHP', 'Asia/Manila'],
  ['PL', 'Poland', '48', 'PLN', 'Europe/Warsaw'],
  ['PT', 'Portugal', '351', 'EUR', 'Europe/Lisbon'],
  ['QA', 'Qatar', '974', 'QAR', 'Asia/Qatar'],
  ['SA', 'Saudi Arabia', '966', 'SAR', 'Asia/Riyadh'],
  ['SG', 'Singapore', '65', 'SGD', 'Asia/Singapore'],
  ['ZA', 'South Africa', '27', 'ZAR', 'Africa/Johannesburg'],
  ['ES', 'Spain', '34', 'EUR', 'Europe/Madrid'],
  ['LK', 'Sri Lanka', '94', 'LKR', 'Asia/Colombo'],
  ['CH', 'Switzerland', '41', 'CHF', 'Europe/Zurich'],
  ['TZ', 'Tanzania', '255', 'TZS', 'Africa/Dar_es_Salaam'],
  ['TH', 'Thailand', '66', 'THB', 'Asia/Bangkok'],
  ['TR', 'Türkiye', '90', 'TRY', 'Europe/Istanbul'],
  ['UG', 'Uganda', '256', 'UGX', 'Africa/Kampala'],
  ['VN', 'Vietnam', '84', 'VND', 'Asia/Ho_Chi_Minh'],
].map(([code, name, dial, currency, timezone]) => ({ code, name, dial, currency, timezone }));

export const country = (code) => COUNTRIES.find((c) => c.code === code);

// Mobile number length without the dial code, for the countries where it is fixed.
const LOCAL_LENGTH = { IN: 10, US: 10, CA: 10, BR: 11, MX: 10, ES: 9, FR: 9, PK: 10, BD: 10, NP: 10, LK: 9, AE: 9, SA: 9 };

/** Excel turns long numbers into something like 9.19877E+11, and the digits it leaves out are gone. */
export const isShortened = (text) => /^\d([.,]\d+)?e\+?\d+$/i.test(String(text).trim());

/**
 * Turns what a person typed into the digits WhatsApp expects (dial code first, no plus).
 * Returns null when it cannot be a phone number.
 */
export function normalizePhone(input, countryCode = 'IN') {
  const text = textOf(input).trim();
  if (isShortened(text)) return null;
  let digits = text.replace(/\D/g, '');
  const place = country(countryCode);
  const international = text.startsWith('+') || digits.startsWith('00');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (!international && place) {
    const length = LOCAL_LENGTH[place.code];
    const local = digits.replace(/^0+/, '');
    if (length) {
      if (local.length === length) digits = place.dial + local;
      else if (!(digits.startsWith(place.dial) && digits.length === place.dial.length + length)) return null;
    } else if (!(digits.startsWith(place.dial) && digits.length >= place.dial.length + 8)) {
      digits = place.dial + local;
    }
  }
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

export const isUsNumber = (waId) => {
  // +1 covers the US, Canada and the Caribbean. Meta only blocks US area codes.
  if (!/^1\d{10}$/.test(waId ?? '')) return false;
  return !NON_US_AREA_CODES.has(waId.slice(1, 4));
};

const NON_US_AREA_CODES = new Set(
  (
    '204 226 236 249 250 257 263 289 306 343 354 365 367 368 382 387 403 416 418 428 431 437 438 450 468 474 506 514 519 ' +
    '548 579 581 584 587 604 613 639 647 672 683 705 709 742 753 778 780 782 807 819 825 867 873 879 902 905 942 ' +
    '242 246 264 268 284 345 441 473 649 658 664 721 758 767 784 809 829 849 868 869 876'
  ).split(' '),
);

export function formatPhone(waId) {
  if (!waId) return '';
  const place = COUNTRIES.filter((c) => waId.startsWith(c.dial)).sort((a, b) => b.dial.length - a.dial.length)[0];
  if (!place) return `+${waId}`;
  const local = waId.slice(place.dial.length);
  if (place.dial === '1') return `+1 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
  if (local.length === 10) return `+${place.dial} ${local.slice(0, 5)} ${local.slice(5)}`;
  return `+${place.dial} ${local.replace(/(\d{3})(?=\d{3,})/g, '$1 ')}`.trim();
}
