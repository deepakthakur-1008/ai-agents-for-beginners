/** Gets the text out of a file someone uploads as their policy. */
import { fail } from '../lib/util.js';

const NOT_READABLE = 'Use a PDF, a Word document (.docx), a text file or a photo. You can also copy the text and paste it.';

export function toBase64(bytes) {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** A Word document is a zip file. This finds one file in it. */
async function unzip(bytes, wanted) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return null;
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (view.getUint32(at, true) !== 0x02014b50) return null;
    const [nameSize, extraSize, noteSize] = [28, 30, 32].map((offset) => view.getUint16(at + offset, true));
    if (decode(bytes.subarray(at + 46, at + 46 + nameSize)) === wanted) {
      const start = view.getUint32(at + 42, true);
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      const data = bytes.subarray(from, from + view.getUint32(at + 20, true));
      if (view.getUint16(at + 10, true) === 0) return data;
      return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }
    at += 46 + nameSize + extraSize + noteSize;
  }
  return null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Keeps the text, with a line for each paragraph and each row of a table. */
const plainText = (xml) =>
  xml
    .replace(/<w:instrText\b[^>]*>[^<]*<\/w:instrText>/g, '')
    .replace(/<\/w:p>\s*(?:<w:p\b[^>]*\/>\s*)*<\/w:tc>\s*<w:tc\b/g, ' | <w:tc')
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<(?:w:br|w:cr)\b[^>]*\/>|<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex, number, name) => (name ? (ENTITIES[name] ?? whole) : String.fromCodePoint(parseInt(hex ?? number, hex ? 16 : 10))));

export const tidy = (text) => text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** The text of a file, or null when Claude has to look at it, as with a PDF or a photo. */
export async function readText(bytes, { mime, filename = '' }) {
  if (mime === 'application/pdf' || /^image\/(jpeg|png|webp|gif)$/.test(mime)) return null;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const xml = await unzip(bytes, 'word/document.xml').catch(() => null);
    return xml ? tidy(plainText(decode(xml))) : fail(NOT_READABLE);
  }
  if (/^text\//.test(mime) || /\.(txt|md|csv)$/i.test(filename)) return tidy(decode(bytes));
  return fail(NOT_READABLE);
}
