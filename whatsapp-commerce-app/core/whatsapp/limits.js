/** Sizes WhatsApp accepts. Anything over these is rejected by Meta. */
export const LIMITS = {
  text: 4096,
  body: 1024,
  caption: 1024,
  header: 60,
  footer: 60,
  buttons: 3,
  button: 20,
  listButton: 20,
  rows: 10,
  rowTitle: 24,
  rowDescription: 72,
  rowId: 200,
  cards: 10,
  cardText: 160,
  callMinutes: 30 * 24 * 60,
};

const MB = 1024 * 1024;

export const FILES = {
  image: { label: 'Photos', max: 5 * MB, types: ['image/jpeg', 'image/png'] },
  video: { label: 'Videos', max: 16 * MB, types: ['video/mp4', 'video/3gpp'] },
  audio: { label: 'Audio', max: 16 * MB, types: ['audio/aac', 'audio/mp4', 'audio/mpeg', 'audio/amr', 'audio/ogg'] },
  sticker: { label: 'Stickers', max: 500 * 1024, types: ['image/webp'] },
  document: { label: 'Files', max: 100 * MB, types: null },
};

export const baseMime = (mime) => String(mime ?? '').split(';')[0].trim().toLowerCase();

/** How WhatsApp will treat a file: anything it cannot show as a photo, video or sound goes as a document. */
export function fileKind(mime) {
  const type = baseMime(mime);
  return ['image', 'video', 'audio', 'sticker'].find((kind) => FILES[kind].types.includes(type)) ?? 'document';
}
