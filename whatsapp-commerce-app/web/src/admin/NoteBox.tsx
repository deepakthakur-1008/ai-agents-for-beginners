import { useEffect, useRef, useState } from 'react';
import { Field, TextArea, toast, toastError } from '../ui/kit';

interface NoteBoxProps { label: string; hint?: string; placeholder?: string; max?: number; saved: string; onSave: (text: string) => Promise<unknown> }

/** A note that saves itself when you leave it. Until you type in it, it shows what a colleague wrote last. */
export function NoteBox({ label, hint, placeholder, max, saved, onSave }: NoteBoxProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const writing = useRef(false);
  useEffect(() => {
    if (!writing.current) setDraft(null);
  }, [saved]);
  const leave = () => {
    writing.current = false;
    if (draft === null) return;
    if (draft.trim() === saved) return setDraft(null);
    onSave(draft).then(() => toast('Note saved'), toastError);
  };
  return (
    <Field label={label} hint={hint}>
      <TextArea value={draft ?? saved} max={max} placeholder={placeholder} onFocus={() => (writing.current = true)} onChange={(event) => setDraft(event.target.value)} onBlur={leave} />
    </Field>
  );
}
