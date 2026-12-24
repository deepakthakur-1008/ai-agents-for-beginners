const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];
const NIGHT = [23, 24, 26];

const read = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const write = (color) => `#${color.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
const mix = (color, other, amount) => color.map((part, at) => part + (other[at] - part) * amount);

function brightness(color) {
  const [r, g, b] = color.map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** How well two colours can be told apart, from 1 to 21. Text needs 4.5. */
function contrast(a, b) {
  const [low, high] = [brightness(a), brightness(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}
function until(wanted, color, toward, against) {
  let out = color;
  for (let step = 0; step < 40 && contrast(out, against) < wanted; step++) out = mix(out, toward, 0.08);
  return out;
}
const onto = (color) => write(contrast(color, WHITE) >= contrast(color, NIGHT) ? WHITE : NIGHT);

/** Black or white, whichever is easier to read on this colour. */
export const textOn = (hex) => onto(read(hex));

/** The owner picks one colour for the shop. This works out the rest, so that text on it and in it stays readable by day and by night. */
export function brandStyle(hex) {
  const own = read(hex);
  const rules = (brand, ink, hover) => `--brand:${write(brand)};--brand-hover:${write(mix(brand, hover, 0.14))};--on-brand:${onto(brand)};--brand-ink:${write(ink)}`;
  return `:root{${rules(own, until(5, own, BLACK, WHITE), BLACK)}}:root[data-theme='dark']{${rules(until(2.6, own, WHITE, NIGHT), until(6.5, own, WHITE, NIGHT), WHITE)}}`;
}
