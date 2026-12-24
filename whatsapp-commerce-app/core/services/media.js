import { isWebm, webmToOgg } from '../lib/ogg.js';
import { DAY } from '../lib/time.js';
import { fail, newId, notFound, oneLine } from '../lib/util.js';
import { FILES, NOT_TAKEN, baseMime, fileKind, uploadType } from '../whatsapp/limits.js';

const text = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));

/** Works out what a file really is from its first bytes, not from its name. */
export function sniff(bytes, claimed) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && text(bytes, 1, 4) === 'PNG') return 'image/png';
  if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 12) === 'WAVE') return 'audio/wav';
  if (text(bytes, 0, 4) === 'GIF8') return 'image/gif';
  if (text(bytes, 0, 4) === '%PDF') return 'application/pdf';
  if (text(bytes, 0, 4) === 'OggS') return 'audio/ogg';
  if (text(bytes, 0, 5) === '#!AMR') return 'audio/amr';
  if (text(bytes, 0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2)) return 'audio/mpeg';
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return 'audio/aac';
  if (text(bytes, 4, 8) === 'ftyp') {
    if (text(bytes, 8, 11) === '3gp') return 'video/3gpp';
    // Photos from newer phones are kept in the same kind of box as a video.
    if (/^(hei|hev|mif|msf|avi)/.test(text(bytes, 8, 11))) return 'image/heic';
    return text(bytes, 8, 11) === 'M4A' || baseMime(claimed).startsWith('audio/') ? 'audio/mp4' : 'video/mp4';
  }
  if (isWebm(bytes)) return baseMime(claimed) === 'audio/webm' ? 'audio/webm' : 'video/webm';
  const mime = baseMime(claimed);
  // Never believe a claim that a file is a photo, video or sound when its contents say otherwise.
  return !mime || /^(image|video|audio)\//.test(mime) ? 'application/octet-stream' : mime;
}

export function mediaService({ db, now, files }) {
  const row = (id) => db.get('SELECT * FROM media WHERE id = ?', id) ?? notFound('That file');

  async function save(bytes, { mime, filename, isPublic = false } = {}) {
    if (!bytes?.length) fail('That file is empty.');
    const id = newId('med');
    const type = sniff(bytes, mime);
    await files.put(id, bytes);
    db.run(
      'INSERT INTO media (id, mime, filename, size, is_public, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      id, type, oneLine(filename, 200) || null, bytes.length, isPublic, now(),
    );
    return id;
  }

  async function remove(id) {
    db.run('DELETE FROM media WHERE id = ?', id);
    db.run('DELETE FROM meta_uploads WHERE source = ?', id);
    await files.remove(id);
  }

  return {
    row,
    save,

    async read(id) {
      const file = row(id);
      const bytes = await files.get(id).catch(() => fail('That file is no longer there. Please add it again.', { status: 404 }));
      return { bytes, mime: file.mime, filename: file.filename ?? id, isPublic: Boolean(file.is_public) };
    },

    url: (id, base) => `${base}/media/${id}`,

    /** Saves a file someone picked in the app and says how WhatsApp will show it. */
    async upload(bytes, { mime, filename, purpose }) {
      let data = bytes;
      let type = sniff(bytes, mime);
      if (['voice', 'recording'].includes(purpose) && type.endsWith('/webm')) {
        try {
          data = webmToOgg(bytes);
        } catch (error) {
          fail(error.message);
        }
        type = 'audio/ogg';
      }
      // Never sent to WhatsApp, so its limits do not count. An hour takes about 15 MB.
      if (purpose === 'recording') {
        if (!type.startsWith('audio/')) fail('That is not a recording of a call.');
        return { id: await save(data, { mime: type, filename: `${filename}.${{ 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }[type] ?? 'ogg'}` }) };
      }
      const isPhoto = ['product', 'photo'].includes(purpose);
      const kind = isPhoto ? 'image' : purpose === 'sticker' ? 'sticker' : fileKind(type);
      const { label, max, types } = FILES[kind];
      if (!(types ? types.includes(type) : uploadType(type, filename))) {
        fail(kind === 'image' ? 'Use a JPG or PNG photo.' : kind === 'sticker' ? 'A sticker must be a WebP picture.' : NOT_TAKEN);
      }
      if (data.length > max) fail(`That file is too big. ${label} can be up to ${max >= 1048576 ? `${max / 1048576} MB` : `${max / 1024} KB`}.`);
      const id = await save(data, { mime: type, filename, isPublic: isPhoto });
      return { id, kind, mime: type, filename: oneLine(filename, 200), size: data.length };
    },

    remove,

    /** Deletes files that belonged to deleted chats, unless the shop or another chat still shows them. */
    async removeUnused(ids) {
      const list = JSON.stringify([...new Set(ids)]);
      const gone = db.all(
        `SELECT id FROM media WHERE is_public = 0 AND id IN (SELECT value FROM json_each(?))
           AND id NOT IN (SELECT json_extract(content, '$.media') FROM messages WHERE json_extract(content, '$.media') IN (SELECT value FROM json_each(?)))`,
        list, list,
      );
      for (const { id } of gone) await remove(id);
    },

    /**
     * Deletes files that nothing in the app mentions any more, such as a photo that was picked but never sent,
     * or that of a deleted product. Stickers stay, because the sticker tray in the browser remembers them.
     */
    async sweep() {
      const left = new Set(db.all("SELECT id FROM media WHERE created_at < ? AND mime != 'image/webp'", now() - 2 * DAY).map(({ id }) => id));
      if (!left.size) return;
      const columns = db.all(`SELECT t.name AS place, c.name AS part FROM sqlite_schema t, pragma_table_info(t.name) c
        WHERE t.type = 'table' AND c.type = 'TEXT' AND t.name NOT IN ('media', 'meta_uploads') AND t.name NOT GLOB 'message_words*'`);
      for (const { place, part } of columns) {
        for (const { value } of db.all(`SELECT "${part}" AS value FROM "${place}" WHERE instr("${part}", 'med_') > 0`)) {
          for (const [id] of value.matchAll(/med_[a-z0-9]{16}/g)) left.delete(id);
        }
      }
      for (const id of left) await remove(id);
    },
  };
}
