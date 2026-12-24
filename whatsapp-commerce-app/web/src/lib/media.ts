import { upload } from './api';

const LARGEST_SIDE = 1600;

/** WhatsApp only takes JPG and PNG photos up to 5 MB, so anything else is converted first. */
export async function toPhoto(file: File): Promise<Blob> {
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This photo could not be opened here. Save it as a JPG and try again.');
  }
  const scale = Math.min(1, LARGEST_SIDE / Math.max(picture.width, picture.height));
  if (scale === 1 && ['image/jpeg', 'image/png'].includes(file.type) && file.size < 4_000_000) return file;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((done, failed) => canvas.toBlob((blob) => (blob ? done(blob) : failed(new Error('This photo could not be converted.'))), 'image/jpeg', 0.86));
}

export const isPicture = (file: File) => file.type.startsWith('image/') || /\.(heic|heif|avif|bmp)$/i.test(file.name);

/** Uploads a file someone picked, converting photos on the way. */
export async function uploadFile(file: File, purpose = '') {
  if (!isPicture(file) || file.type === 'image/svg+xml') return upload(file, { purpose });
  const photo = await toPhoto(file);
  return upload(photo, { purpose, filename: photo === file ? file.name : `${file.name.replace(/\.[^.]*$/, '')}.jpg` });
}

const VOICE_TYPES = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'];

export interface Recorder { stop: () => Promise<Blob>; cancel: () => void; level: () => number }

export async function recordVoice(): Promise<Recorder> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Voice messages need a secure (https) address.');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error('Allow the microphone in your browser, then try again.');
  }
  const type = VOICE_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32_000 } : undefined);
  const parts: Blob[] = [];
  recorder.ondataavailable = (event) => parts.push(event.data);

  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 256;
  audio.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  const close = () => {
    stream.getTracks().forEach((track) => track.stop());
    void audio.close();
  };
  recorder.start();
  return {
    stop: () =>
      new Promise((done) => {
        recorder.onstop = () => {
          close();
          done(new Blob(parts, { type: recorder.mimeType.split(';')[0] }));
        };
        recorder.stop();
      }),
    cancel() {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      close();
    },
    level() {
      analyser.getByteTimeDomainData(samples);
      return Math.max(...samples.map((s) => Math.abs(s - 128))) / 128;
    },
  };
}
