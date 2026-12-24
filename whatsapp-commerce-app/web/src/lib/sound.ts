let context: AudioContext | null = null;

function tone(pitch: number, from: number, length: number, loudness = 0.12) {
  context ??= new AudioContext();
  // Browsers keep sound off until the person has clicked something.
  if (context.state === 'suspended') void context.resume().catch(() => {});
  const start = context.currentTime + from;
  const note = context.createOscillator();
  const volume = context.createGain();
  note.frequency.value = pitch;
  volume.gain.setValueAtTime(0, start);
  volume.gain.linearRampToValueAtTime(loudness, start + 0.015);
  volume.gain.exponentialRampToValueAtTime(0.001, start + length);
  note.connect(volume).connect(context.destination);
  note.start(start);
  note.stop(start + length);
}

export const chime = () => {
  tone(660, 0, 0.18);
  tone(880, 0.1, 0.28);
};

/** Rings until the returned function is called. */
export function ring() {
  const once = () => {
    for (const at of [0, 0.45]) {
      tone(740, at, 0.32, 0.16);
      tone(932, at, 0.32, 0.1);
    }
  };
  once();
  const timer = setInterval(once, 2200);
  return () => clearInterval(timer);
}
