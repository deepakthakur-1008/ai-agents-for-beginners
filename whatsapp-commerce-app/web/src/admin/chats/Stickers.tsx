import { ImagePlus } from 'lucide-react';
import { useRef, useState } from 'react';
import { mediaUrl, upload } from '../../lib/api';
import { useStored } from '../../lib/hooks';
import { cx, toastError } from '../../ui/kit';

const BUILT_IN = Object.entries(import.meta.glob<string>('../../../../core/photos/sticker-*.webp', { eager: true, query: '?url', import: 'default' })).map(([path, url]) => ({
  name: path.match(/sticker-(\w+)/)![1]!,
  url,
}));
// Each one is uploaded the first time it is used.
const uploaded = new Map<string, string>();

/** WhatsApp stickers are 512 by 512 WebP pictures of at most 100 KB. */
async function makeSticker(file: File) {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Error('This picture could not be opened.');
  const canvas = Object.assign(document.createElement('canvas'), { width: 512, height: 512 });
  const scale = 512 / Math.max(picture.width, picture.height);
  const [width, height] = [picture.width * scale, picture.height * scale];
  canvas.getContext('2d')!.drawImage(picture, (512 - width) / 2, (512 - height) / 2, width, height);
  for (const quality of [0.9, 0.75, 0.55, 0.35]) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', quality));
    if (blob?.type !== 'image/webp') throw new Error('This browser cannot make stickers. Try Chrome, Edge or Firefox.');
    if (blob.size <= 100 * 1024) return blob;
  }
  throw new Error('This picture is too detailed for a sticker. Try a simpler one.');
}

export function Stickers({ onPick }: { onPick: (media: string) => void }) {
  const [own, setOwn] = useStored<string[]>('stickers', []);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try {
      onPick(await work());
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  };
  const sendBuiltIn = (name: string, url: string) =>
    run(async () => {
      if (!uploaded.has(name)) {
        const blob = await (await fetch(url)).blob();
        uploaded.set(name, (await upload(blob, { purpose: 'sticker', filename: `${name}.webp` })).id);
      }
      return uploaded.get(name)!;
    });
  return (
    <div className={cx('sticker-grid', busy && 'busy')}>
      {BUILT_IN.map(({ name, url }) => <button key={name} type="button" aria-label={`Send sticker: ${name}`} onClick={() => sendBuiltIn(name, url)}><img src={url} alt="" /></button>)}
      {own.map((id) => <button key={id} type="button" aria-label="Send your sticker" onClick={() => onPick(id)}><img src={mediaUrl(id)} alt="" onError={() => setOwn(own.filter((s) => s !== id))} /></button>)}
      <button type="button" className="add" onClick={() => picker.current!.click()}><ImagePlus aria-hidden /><span>From a photo</span></button>
      <input
        ref={picker} type="file" accept="image/*" hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          void run(async () => {
            const { id } = await upload(await makeSticker(file), { purpose: 'sticker', filename: 'sticker.webp' });
            setOwn([id, ...own].slice(0, 24));
            return id;
          });
        }}
      />
    </div>
  );
}
