let context: AudioContext | null = null;

type Note = [pitch: number, from: number, length: number, loudness: number];

/** Browsers keep sound off until the person has clicked something. A sound that cannot be played now is not played later. */
async function mayPlay() {
  context ??= new AudioContext();
  if (context.state !== 'running') await Promise.race([context.resume(), new Promise((done) => setTimeout(done, 300))]).catch(() => {});
  return context.state === 'running';
}

async function play(notes: Note[]) {
  if (!(await mayPlay())) return;
  for (const [pitch, from, length, loudness] of notes) {
    const start = context!.currentTime + from;
    const note = context!.createOscillator();
    const volume = context!.createGain();
    note.frequency.value = pitch;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(loudness, start + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.001, start + length);
    note.connect(volume).connect(context!.destination);
    note.start(start);
    note.stop(start + length);
  }
}

function repeat(notes: Note[], every: number) {
  void play(notes);
  const timer = setInterval(() => void play(notes), every);
  return () => clearInterval(timer);
}

export const chime = () => void play([[660, 0, 0.18, 0.12], [880, 0.1, 0.28, 0.12]]);
/** Rings until the returned function is called. */
export const ring = () => repeat([0, 0.45].flatMap((at): Note[] => [[740, at, 0.32, 0.16], [932, at, 0.32, 0.1]]), 2200);
/** What you hear while the other side's phone rings. */
export const ringback = () => repeat([[425, 0, 1.1, 0.05]], 4000);
