import { useState } from 'react';
import { EMOJI } from '../../chat/emoji';
import { useStored } from '../../lib/hooks';

export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [latest, setLatest] = useStored<string[]>('recent-emoji', []);
  // Shown as they were when this opened, so that nothing moves under your finger while you pick several.
  const [recent] = useState(latest);
  const [group, setGroup] = useState(0);
  const groups: [string, string[]][] = [...(recent.length ? [['Recent', recent] as [string, string[]]] : []), ...EMOJI.map(([name, list]) => [name, list.split(' ')] as [string, string[]])];
  const pick = (emoji: string) => {
    setLatest((now) => [emoji, ...now.filter((e) => e !== emoji)].slice(0, 32));
    onPick(emoji);
  };
  const [name, list] = groups[Math.min(group, groups.length - 1)]!;
  return (
    <div className="emoji">
      <div className="emoji-tabs" role="tablist" aria-label="Kinds of emoji">
        {groups.map(([title, [first]], index) => <button key={title} type="button" role="tab" aria-selected={index === group} aria-label={title} title={title} onClick={() => setGroup(index)}>{first}</button>)}
      </div>
      <p>{name}</p>
      <div className="emoji-grid">{list.map((emoji) => <button key={emoji} type="button" onClick={() => pick(emoji)}>{emoji}</button>)}</div>
    </div>
  );
}
