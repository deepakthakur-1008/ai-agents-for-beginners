import { ArrowUp, Trash2, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { seconds } from '../lib/format';
import type { Recorder } from '../lib/media';
import { IconButton, toast } from '../ui/kit';

/** Shows that the microphone is on: throw the recording away, or use it. */
export function Recording({ recorder, onDone, label = 'Send voice message', icon = ArrowUp }: { recorder: Recorder; onDone: (sound: Blob | null) => void; label?: string; icon?: LucideIcon }) {
  const [started] = useState(Date.now);
  const [levels, setLevels] = useState<number[]>([]);
  const kept = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setLevels((list) => [...list.slice(-47), recorder.level()]), 90);
    return () => {
      clearInterval(timer);
      if (!kept.current) recorder.cancel();
    };
  }, [recorder]);
  const passed = (Date.now() - started) / 1000;
  const finish = async () => {
    if (passed < 0.6) return toast('Too short. Speak first, then press the button.', 'bad');
    kept.current = true;
    onDone(await recorder.stop());
  };
  return (
    <div className="write recording-bar">
      <IconButton label="Throw away" icon={Trash2} onClick={() => { kept.current = true; recorder.cancel(); onDone(null); }} />
      <span className="time" role="timer">{seconds(passed)}</span>
      <span className="levels" aria-hidden>{levels.map((level, index) => <i key={index} style={{ height: `${10 + level * 90}%` }} />)}</span>
      <IconButton label={label} icon={icon} className="send" onClick={finish} />
    </div>
  );
}
