import { useEffect, useState, type ReactNode } from 'react';
import { patch } from '../../lib/api';
import type { Settings } from '../../lib/types';
import { Button, useAction } from '../../ui/kit';
import { useSettings } from '../data';

type Section = 'store' | 'payments' | 'hours' | 'calls' | 'costs';

// Changes that are not saved yet stay when someone looks at another page and comes back.
const drafts = new Map<Section, object>();
// They may hold the keys of a payment company, which are nothing for the next person at this computer.
window.addEventListener('signed-out', () => drafts.clear());

/** One part of the settings to edit. Only what was changed is sent. */
export function useSection<K extends Section>(section: K) {
  const { data, refetch } = useSettings();
  const [draft, setDraft] = useState<Partial<Settings[K]>>(() => drafts.get(section) ?? {});
  useEffect(() => void drafts.set(section, draft), [section, draft]);
  const dirty = Object.keys(draft).length > 0;
  const [save, busy] = useAction(async () => {
    await patch(`/settings/${section}`, draft);
    await refetch();
    setDraft({});
  }, 'Saved');
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  return { value: { ...data![section], ...draft } as Settings[K], change: (values: Partial<Settings[K]>) => setDraft((now) => ({ ...now, ...values })), undo: () => setDraft({}), dirty, save, busy };
}

/** The form around a settings page. The save bar appears as soon as something is different. */
export function SettingsForm({ form, children }: { form: { dirty: boolean; busy: boolean; save: () => Promise<boolean>; undo: () => void }; children: ReactNode }) {
  return (
    <form className="settings-form" onSubmit={(event) => { event.preventDefault(); void form.save(); }}>
      {children}
      {form.dirty && (
        <div className="save-bar">
          <span>You have changes that are not saved</span>
          <Button onClick={form.undo}>Undo</Button>
          <Button kind="primary" type="submit" busy={form.busy}>Save</Button>
        </div>
      )}
    </form>
  );
}

export function Panel({ title, text, children, action }: { title: string; text?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head"><h2>{title}</h2>{action}{text && <p>{text}</p>}</div>
      <div className="panel-body form">{children}</div>
    </section>
  );
}
