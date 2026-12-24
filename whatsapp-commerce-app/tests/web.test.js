// Parts of the web app that need no browser: prices typed by hand, spreadsheets, and the shop's own colour.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brandStyle, textOn } from '../core/lib/color.js';
import { currencyDigits, formatMoney } from '../core/lib/money.js';
import { isShortened, normalizePhone } from '../core/lib/places.js';
import { decodeText } from '../core/lib/util.js';

// These files are TypeScript, which older versions of Node 22 cannot read directly.
const skip = !process.features.typescript && 'needs Node 22.18 or newer';

test('a price typed the way people write it', { skip }, async () => {
  const { priceText, readPrice } = await import('../web/src/lib/format.ts');
  const typed = [
    ['1299', 'INR', 129900], ['1,299', 'INR', 129900], ['1,00,000', 'INR', 10000000], ['₹ 1,299.50', 'INR', 129950], ['12,50', 'EUR', 1250],
    ['1.234,50', 'EUR', 123450], ['1.234', 'EUR', 123400], ['1,234,567.8', 'USD', 123456780], ['.5', 'USD', 50],
    ['15.000', 'IDR', 15000], ['15,000', 'VND', 15000], ['1.250.000', 'COP', 1250000], ['1.250', 'KWD', 1250], ['2,5', 'KWD', 2500],
    ['', 'INR', null], ['free', 'INR', null],
  ];
  for (const [text, currency, amount] of typed) assert.equal(readPrice(text, currency), amount, `${text} ${currency}`);
  for (const [amount, currency] of [[129900, 'INR'], [129950, 'INR'], [15000, 'IDR'], [1250, 'KWD'], [0, 'USD']]) {
    assert.equal(readPrice(priceText(amount, currency), currency), amount, `${amount} ${currency} survives being shown in a box`);
  }
  assert.equal(priceText(null, 'INR'), '');
});

test('money looks the same everywhere, also where there are no cents', () => {
  assert.deepEqual(['INR', 'UGX', 'KWD', 'COP'].map(currencyDigits), [2, 0, 3, 0]);
  assert.equal(formatMoney(129900, 'INR'), '₹1,299');
  assert.equal(formatMoney(129950, 'INR'), '₹1,299.50');
  assert.match(formatMoney(25000, 'IDR'), /25,000$/);
  assert.match(formatMoney(1250, 'KWD'), /1\.250$/);
});

test('contacts are read from Excel, Google Sheets and Google Contacts', { skip }, async () => {
  const { readContacts } = await import('../web/src/lib/csv.ts');
  const read = (text) => readContacts(text).map(({ name, phone, email, labels }) => [name, phone, email, labels]);
  assert.deepEqual(read('\uFEFFName,Phone,Email,Labels\r\nAsha,+91 98765 43210,a@x.com,"VIP,Regular"\r\n\r\n"Ben ""B"" Lee",07700 900123,,\r\n'), [
    ['Asha', '+91 98765 43210', 'a@x.com', 'VIP,Regular'], ['Ben "B" Lee', '07700 900123', '', ''],
  ]);
  assert.deepEqual(read('Customer name;Mobile number\n"Rao; Asha";9876543210\n'), [['Rao; Asha', '9876543210', '', '']]);
  assert.deepEqual(read('First Name,Last Name,Labels,Phone 1 - Label,Phone 1 - Value\nAsha,Rao,Wholesale ::: * myContacts,Mobile,+91 98765 43210 ::: +91 1\n'), [['Asha Rao', '+91 98765 43210', '', 'Wholesale']]);
  assert.deepEqual(read('+919876543210\n+447700900123\n').map((row) => row[1]), ['+919876543210', '+447700900123'], 'a list of numbers without headings');
  assert.deepEqual(read('Asha,+919876543210\n'), [['Asha', '+919876543210', '', '']]);
  assert.deepEqual(read(''), []);
  // Excel on Windows does not save as UTF-8 unless it is told to.
  const old = Uint8Array.from('Name;Phone\nJos\u00e9 \u0080;+34612345678\n', (char) => char.charCodeAt(0));
  assert.deepEqual(read(decodeText(old)), [['José €', '+34612345678', '', '']]);
});

test('numbers that Excel shortened are noticed, not turned into someone else’s', () => {
  assert.deepEqual(['9.19877E+11', '9,19877E+11', '4E+11', '+91 98765 43210', '9876543210', ''].map(isShortened), [true, true, true, false, false, false]);
  assert.equal(normalizePhone('4.91513E+11', 'DE'), null);
  assert.equal(normalizePhone('0151 23456789', 'DE'), '4915123456789');
});

test('text stays readable on any colour an owner picks', () => {
  assert.equal(textOn('#0b6b4f'), '#ffffff');
  assert.notEqual(textOn('#ffd54a'), '#ffffff', 'white on yellow cannot be read');
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const color of ['#000000', '#ffffff', '#ffff00', '#b3112f', '#777777', '#00ffcc', '#1a237e', '#ff7a00']) {
    const [day, night] = brandStyle(color).split(':root[data-theme').map((part) => Object.fromEntries([...part.matchAll(/--([\w-]+):(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]])));
    for (const [name, style, paper] of [['day', day, '#ffffff'], ['night', night, '#17181a']]) {
      assert.ok(contrast(style.brand, style['on-brand']) >= 4.4, `${color} by ${name}: text on a button`);
      assert.ok(contrast(style['brand-ink'], paper) >= 4.5, `${color} by ${name}: coloured text on the page`);
    }
  }
});
