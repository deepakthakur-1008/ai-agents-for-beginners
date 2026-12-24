import { Mic, Music, Pause, Play } from 'lucide-react';
import { useRef, useState } from 'react';
import { seconds } from '../lib/format';

const SPEEDS = [1, 1.5, 2];
let playing: HTMLAudioElement | null = null;

/** A voice message, a recorded call or a song. Only one plays at a time. */
export function Player({ src, voice, name = voice ? 'voice message' : 'sound' }: { src: string; voice?: boolean; name?: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState({ on: false, at: 0, length: 0 });
  const [speed, setSpeed] = useState(1);
  const patch = (next: Partial<typeof state>) => setState((s) => ({ ...s, ...next }));

  const toggle = () => {
    const element = audio.current!;
    if (!element.paused) return element.pause();
    if (playing !== element) playing?.pause();
    playing = element;
    element.playbackRate = speed;
    return void element.play().catch(() => patch({ on: false }));
  };
  const nextSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!;
    setSpeed(next);
    audio.current!.playbackRate = next;
  };
  const Icon = voice ? Mic : Music;
  return (
    <div className="player">
      <button type="button" className="play" onClick={toggle} aria-label={`${state.on ? 'Pause' : 'Play'} ${name}`}>
        {state.on ? <Pause aria-hidden /> : <Play aria-hidden />}
      </button>
      <div className="player-line">
        <input
          type="range" min={0} max={state.length || 1} step={0.05} value={state.at} aria-label="Position" aria-valuetext={`${seconds(state.at)} of ${seconds(state.length)}`}
          style={{ '--done': `${state.length ? (state.at / state.length) * 100 : 0}%` } as React.CSSProperties}
          onChange={(event) => {
            audio.current!.currentTime = Number(event.target.value);
            patch({ at: Number(event.target.value) });
          }}
        />
        <span>{seconds(state.on || state.at ? state.at : state.length)}</span>
      </div>
      {state.on || speed !== 1 ? (
        <button type="button" className="speed" onClick={nextSpeed} aria-label={`Speed ${speed}`}>{speed}×</button>
      ) : (
        <Icon className="player-kind" aria-hidden />
      )}
      <audio
        ref={audio} src={src} preload="metadata"
        onLoadedMetadata={(event) => patch({ length: Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0 })}
        onPlay={() => patch({ on: true })}
        onPause={() => patch({ on: false })}
        onTimeUpdate={(event) => patch({ at: event.currentTarget.currentTime })}
        onEnded={() => patch({ on: false, at: 0 })}
      />
    </div>
  );
}
