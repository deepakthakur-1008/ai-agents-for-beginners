import { open, rm } from 'node:fs/promises';

const BLOCK = 512;
const octal = (value, digits) => `${Math.floor(value).toString(8).padStart(digits, '0')}\0`;

/** The label in front of every file in a .tar archive. */
function label(name, size, changed) {
  const head = Buffer.alloc(BLOCK);
  const write = (text, at) => head.write(text, at, 'latin1');
  write(name, 0);
  write('0000600\0', 100);
  write('0000000\0', 108);
  write('0000000\0', 116);
  write(octal(size, 11), 124);
  write(octal(changed / 1000, 11), 136);
  write('        0', 148);
  write('ustar\x0000', 257);
  write(octal(head.reduce((sum, byte) => sum + byte, 0), 6), 148);
  return head;
}

/** Puts files into one .tar archive, a piece at a time, so that it does not matter how big they are. */
async function* pack(files) {
  for (const [name, path] of files) {
    // A photo that somebody deleted a moment ago is left out.
    const file = await open(path).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
    if (!file) continue;
    try {
      const { size, mtimeMs } = await file.stat();
      yield label(name, size, mtimeMs);
      if (size) yield* file.createReadStream({ end: size - 1, autoClose: false });
      yield Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);
    } finally {
      await file.close();
    }
  }
  yield Buffer.alloc(2 * BLOCK);
}

/** Everything in one archive: a copy of the database, safe to make while the app is running, and all photos, files and recordings. */
export function backup(db, { copy, pathOf }) {
  db.run('VACUUM INTO ?', copy);
  const files = db.all('SELECT id FROM media').map(({ id }) => [`files/${id}`, pathOf(id)]);
  return (async function* () {
    try {
      yield* pack([['chatshop.db', copy], ...files]);
    } finally {
      await rm(copy, { force: true });
    }
  })();
}
