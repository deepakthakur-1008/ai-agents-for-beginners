import { useQueryClient } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { patch } from '../lib/api';
import type { Settings } from '../lib/types';
import { Field, Switch, TextArea, toast, toastError } from '../ui/kit';
import { useMe, type Ai } from './data';
import './automations.css';

type Parts = Pick<Settings, 'automations' | 'ai'>;
/** Only what changes, also inside a group of settings. */
type Changes<T> = { [K in keyof T]?: T[K] extends object ? Partial<T[K]> : T[K] };

const mix = <T extends object>(now: T, values: Changes<T>) =>
  Object.fromEntries(Object.entries({ ...now, ...values }).map(([key, value]) => {
    const before = now[key as keyof T];
    return [key, before && typeof before === 'object' ? { ...before, ...(value as object) } : value];
  })) as T;

/** Saves one change right away, and shows it even before that. Only the owner may change how the shop answers. */
export function useSaver<K extends keyof Parts>(part: K) {
  const { owner } = useMe();
  const client = useQueryClient();
  const save = async (values: Changes<Parts[K]>) => {
    client.setQueryData<Settings>(['settings'], (now) => now && { ...now, [part]: mix(now[part], values) });
    if (part === 'ai') client.setQueryData<Ai>(['ai'], (now) => now && { ...now, settings: mix(now.settings, values as Changes<Settings['ai']>) });
    try {
      await patch(`/settings/${part}`, values);
      return true;
    } catch (error) {
      toastError(error);
      // Back to how it is on the server.
      for (const name of ['settings', 'ai']) void client.invalidateQueries({ queryKey: [name] });
      return false;
    }
  };
  return { owner, save };
}

export function Section({ icon: Icon, title, text, checked, onChange, disabled, children }: { icon: LucideIcon; title: ReactNode; text: ReactNode; checked?: boolean; onChange?: (on: boolean) => unknown; disabled?: boolean; children?: ReactNode }) {
  return (
    <section className="panel automation">
      <span className="automation-icon"><Icon aria-hidden /></span>
      <div>
        {onChange ? <Switch label={<h2>{title}</h2>} hint={text} checked={checked!} onChange={onChange} disabled={disabled} /> : <><h2>{title}</h2><p className="muted">{text}</p></>}
        {(checked ?? true) && children && <div className="automation-body">{children}</div>}
      </div>
    </section>
  );
}

/** A text that is saved when you leave the box. Unless it is optional, an empty box goes back to what was there. */
export function SavedText({ label, hint, value, max, onSave, disabled, optional, placeholder }: { label: string; hint?: ReactNode; value: string; max: number; onSave: (text: string) => Promise<boolean>; disabled: boolean; optional?: boolean; placeholder?: string }) {
  const [text, setText] = useState(value);
  const leave = async () => {
    if (!text.trim() && !optional) return setText(value);
    if (text !== value && (await onSave(text))) toast('Saved');
  };
  return (
    <Field label={label} hint={hint} optional={optional}>
      <TextArea value={text} max={max} disabled={disabled} placeholder={placeholder} onChange={(event) => setText(event.target.value)} onBlur={() => void leave()} />
    </Field>
  );
}
