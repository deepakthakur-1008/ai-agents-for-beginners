import { Check, ChevronDown, ExternalLink, LoaderCircle, User, X, type LucideIcon } from 'lucide-react';
import {
  cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type ButtonHTMLAttributes, type FormEvent, type HTMLAttributes, type InputHTMLAttributes, type ReactElement, type ReactNode, type RefObject, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import './kit.css';

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** React's own autoFocus comes too early for a dialog that still has to open, so this marks where the focus belongs. */
export const focusMark = (wanted?: boolean) => (wanted ? { 'data-focus': '' } : null);

// ---- Buttons

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: 'primary' | 'plain' | 'quiet' | 'danger' | 'accent';
  icon?: LucideIcon;
  busy?: boolean;
  small?: boolean;
}

export function Button({ kind = 'plain', icon: Icon, busy, small, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest} {...focusMark(rest.autoFocus)} disabled={disabled || busy} aria-busy={busy || undefined} className={cx('btn', kind, small && 'small', className)}>
      {busy ? <LoaderCircle className="spin" aria-hidden /> : Icon && <Icon aria-hidden />}
      {children && <span>{children}</span>}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  badge?: number;
}

export function IconButton({ label, icon: Icon, active, badge, className, ...rest }: IconButtonProps) {
  return (
    <button type="button" title={label} {...rest} aria-label={badge ? `${label}, ${badge}` : label} aria-pressed={active} className={cx('icon-btn', active && 'on', className)}>
      <Icon aria-hidden />
      {badge ? <b className="badge">{badge > 99 ? '99+' : badge}</b> : null}
    </button>
  );
}

// ---- What is on top

// An open dialog puts everything behind it out of reach, so what must stay usable moves into the topmost one.
let dialogs: HTMLElement[] = [];
const dialogListeners = new Set<() => void>();
const setDialogs = (next: HTMLElement[]) => {
  dialogs = next;
  dialogListeners.forEach((tell) => tell());
};
const topmost = () => dialogs.at(-1) ?? document.body;

/** Opens a dialog for as long as it is on the screen, and gives the focus back afterwards. */
export function useModal(box: RefObject<HTMLDialogElement | null>) {
  useLayoutEffect(() => {
    const element = box.current!;
    const before = document.activeElement as HTMLElement | null;
    if (!element.open) element.showModal();
    element.querySelector<HTMLElement>('[data-focus]')?.focus();
    setDialogs([...dialogs, element]);
    return () => {
      setDialogs(dialogs.filter((other) => other !== element));
      element.close();
      before?.focus?.();
    };
  }, [box]);
}

/** Floats above everything, dialogs included, and leaves the rest of the screen usable. */
export function OnTop({ children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const host = useSyncExternalStore((tell) => (dialogListeners.add(tell), () => void dialogListeners.delete(tell)), topmost);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current!;
    // When its dialog has just closed, it moves to the next one in a moment.
    if (element.isConnected && !element.matches(':popover-open')) element.showPopover();
  }, [host]);
  return createPortal(<div {...rest} ref={box} popover="manual">{children}</div>, host);
}

// ---- Short messages at the bottom of the screen

interface Note { id: number; text: string; tone: 'good' | 'bad'; at: number }
let notes: Note[] = [];
let noteId = 0;
const noteListeners = new Set<() => void>();
const setNotes = (next: Note[]) => {
  notes = next;
  noteListeners.forEach((tell) => tell());
};

export function toast(text: string, tone: Note['tone'] = 'good') {
  const id = ++noteId;
  const at = Date.now();
  // Once something works, the problem from before is solved.
  const solved = (note: Note) => tone === 'good' && note.tone === 'bad' && at - note.at > 1500;
  setNotes([...notes.filter((n) => n.text !== text && !solved(n)).slice(-2), { id, text, tone, at }]);
  setTimeout(() => setNotes(notes.filter((n) => n.id !== id)), tone === 'bad' ? 8000 : 3500);
}
export const toastError = (error: unknown) => toast(error instanceof Error ? error.message : 'Something went wrong. Please try again.', 'bad');

export function Toasts() {
  const list = useSyncExternalStore((tell) => (noteListeners.add(tell), () => void noteListeners.delete(tell)), () => notes);
  if (!list.length) return null;
  return (
    <OnTop className="toasts">
      {list.map((note) => (
        <div key={note.id} className={cx('toast', note.tone)} role={note.tone === 'bad' ? 'alert' : 'status'}>
          <span>{note.text}</span>
          <button type="button" aria-label="Close" onClick={() => setNotes(notes.filter((n) => n.id !== note.id))}>
            <X aria-hidden />
          </button>
        </div>
      ))}
    </OnTop>
  );
}

/** Runs something that takes a moment: shows it is busy, reports problems, and says when it is done. */
export function useAction<A extends unknown[]>(work: (...args: A) => Promise<unknown>, done?: string) {
  const [busy, setBusy] = useState(false);
  const run = async (...args: A) => {
    setBusy(true);
    try {
      await work(...args);
      if (done) toast(done);
      return true;
    } catch (error) {
      toastError(error);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return [run, busy] as const;
}

// ---- Forms

export function Field({ label, hint, optional, children, className }: { label: ReactNode; hint?: ReactNode; optional?: boolean; children: ReactElement<{ id?: string; 'aria-describedby'?: string }>; className?: string }) {
  const id = useId();
  return (
    <div className={cx('field', className)}>
      <label htmlFor={id}>
        {label}
        {optional && <small> (optional)</small>}
      </label>
      {cloneElement(children, { id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
    </div>
  );
}

export const Input = ({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) => <input type="text" autoComplete="off" {...rest} {...focusMark(rest.autoFocus)} className={cx('input', className)} />;

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cx('select', className)}>
      <select {...rest}>{children}</select>
      <ChevronDown aria-hidden />
    </span>
  );
}

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> { inputRef?: React.RefObject<HTMLTextAreaElement | null>; max?: number }

const fit = (element: HTMLTextAreaElement) => {
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight + 2}px`;
};

/** Grows with its text. With `max` it counts down as the limit comes near. */
export function TextArea({ inputRef, max, className, value, ...rest }: TextAreaProps) {
  const own = useRef<HTMLTextAreaElement>(null);
  const box = inputRef ?? own;
  useLayoutEffect(() => fit(box.current!), [value, box]);
  useEffect(() => {
    // Inside a dialog that is only just opening there was nothing to measure yet. A new width also wraps the text anew.
    const element = box.current!;
    let width = 0;
    const watch = new ResizeObserver(() => {
      if (element.offsetWidth === width) return;
      width = element.offsetWidth;
      requestAnimationFrame(() => fit(element));
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [box]);
  const left = max === undefined ? Infinity : max - [...String(value ?? '')].length;
  return (
    <>
      <textarea rows={1} {...rest} {...focusMark(rest.autoFocus)} value={value} ref={box} className={cx('input', className)} />
      {left < 80 && <p className={cx('hint', left < 0 && 'over')}>{left < 0 ? `${-left} too many characters` : `${left} characters left`}</p>}
    </>
  );
}

/** Moves at once, also when the change still has to be saved. If saving fails it moves back. */
export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (value: boolean) => unknown; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  const [wanted, setWanted] = useState<boolean | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => setWanted(null), [checked]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = (value: boolean) => {
    setWanted(value);
    clearTimeout(timer.current);
    // The saved value usually arrives a moment after the answer, so wait for it before giving up.
    void Promise.resolve(onChange(value)).finally(() => (timer.current = setTimeout(() => setWanted(null), 1500)));
  };
  return (
    <label className={cx('switch', disabled && 'disabled')}>
      <span className="switch-text">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" role="switch" checked={wanted ?? checked} disabled={disabled} onChange={(event) => change(event.target.checked)} />
      <span className="track" aria-hidden />
    </label>
  );
}

export function CheckBox({ checked, onChange, children }: { checked: boolean; onChange: (value: boolean) => void; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="box" aria-hidden><Check /></span>
      <span>{children}</span>
    </label>
  );
}

/** One choice out of a few, shown side by side. */
export function Segmented<T extends string | number>({ options, value, onChange, label, wrap, ...rest }: { options: { value: T; label: ReactNode; count?: number }[]; value: T; onChange: (value: T) => void; label: string; wrap?: boolean; id?: string; 'aria-describedby'?: string }) {
  return (
    <div {...rest} className={cx('segmented', wrap && 'wrap')} role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
          {option.count ? <b>{option.count}</b> : null}
        </button>
      ))}
    </div>
  );
}

// ---- Dialogs

interface DialogProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'small' | 'wide' | 'side';
  /** Makes the dialog a form: Enter submits it, and a click outside does not throw away what was typed. */
  onSubmit?: () => void;
}

export function Dialog({ title, onClose, children, footer, size, onSubmit }: DialogProps) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  useModal(box);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onSubmit?.();
  };
  const inside = (
    <>
      <header>
        <h2 id={id}>{title}</h2>
        <IconButton label="Close" icon={X} onClick={onClose} />
      </header>
      <div className="dialog-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </>
  );
  return createPortal(
    <dialog
      ref={box}
      aria-labelledby={id}
      className={cx('dialog', size)}
      onCancel={(event) => {
        if (event.target !== box.current) return;
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (!onSubmit && event.target === box.current) onClose();
      }}
    >
      {onSubmit ? <form onSubmit={submit} noValidate>{inside}</form> : <div className="dialog-inner">{inside}</div>}
    </dialog>,
    document.body,
  );
}

interface Question { title: string; text?: ReactNode; action: string; keep?: string; danger?: boolean; answer: (yes: boolean) => void }
let question: Question | null = null;
const questionListeners = new Set<() => void>();
const setQuestion = (next: Question | null) => {
  question = next;
  questionListeners.forEach((tell) => tell());
};

/** Asks "are you sure?" and waits for the answer. A question that was still open counts as answered with no. */
export const ask = (options: Omit<Question, 'answer'>) =>
  new Promise<boolean>((answer) => {
    question?.answer(false);
    setQuestion({ ...options, answer });
  });

export function Questions() {
  const open = useSyncExternalStore((tell) => (questionListeners.add(tell), () => void questionListeners.delete(tell)), () => question);
  if (!open) return null;
  const reply = (yes: boolean) => {
    setQuestion(null);
    open.answer(yes);
  };
  return (
    <Dialog
      title={open.title}
      size="small"
      onClose={() => reply(false)}
      footer={
        <>
          <Button onClick={() => reply(false)}>{open.keep ?? 'Cancel'}</Button>
          <Button kind={open.danger ? 'danger' : 'primary'} autoFocus onClick={() => reply(true)}>{open.action}</Button>
        </>
      }
    >
      {open.text && <p>{open.text}</p>}
    </Dialog>
  );
}

// ---- Things that open next to a button

interface PopoverProps {
  trigger: ReactElement<Record<string, unknown>>;
  children: (close: () => void) => ReactNode;
  align?: 'start' | 'end';
  className?: string;
}

export function Popover({ trigger, children, align = 'end', className }: PopoverProps) {
  const id = `p${useId().replace(/\W/g, '')}`;
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const place = useCallback(() => {
    const element = box.current;
    const anchor = document.querySelector(`[popovertarget="${id}"]`)?.getBoundingClientRect();
    if (!element || !anchor) return;
    const { offsetWidth: width, offsetHeight: height } = element;
    const left = align === 'end' ? anchor.right - width : anchor.left;
    const below = anchor.bottom + 6;
    const fits = below + height < innerHeight - 8 || anchor.top < height;
    element.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
    element.style.top = `${Math.max(8, fits ? Math.min(below, innerHeight - height - 8) : anchor.top - height - 6)}px`;
    element.classList.add('placed');
  }, [align, id]);
  useLayoutEffect(() => {
    if (open) place();
  });
  const close = () => box.current?.hidePopover();
  return (
    <>
      {cloneElement(trigger, { popoverTarget: id, 'aria-expanded': open })}
      <div
        ref={box}
        id={id}
        popover="auto"
        className={cx('popover', className)}
        onBeforeToggle={(event) => {
          if (event.target === box.current) setOpen(event.newState === 'open');
        }}
        onToggle={(event) => {
          if (event.target !== box.current) return;
          if (event.newState === 'open') {
            place();
            box.current?.querySelector<HTMLElement>('[data-focus], input, [role=menuitem]')?.focus();
          } else box.current?.classList.remove('placed');
        }}
      >
        {open && children(close)}
      </div>
    </>
  );
}

export interface MenuItem { label: string; icon?: LucideIcon; onSelect: () => void; danger?: boolean; checked?: boolean; hint?: string; disabled?: boolean }

export function MenuList({ items, close }: { items: (MenuItem | false | null | undefined | '-')[]; close: () => void }) {
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(at + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  };
  return (
    <div role="menu" className="menu" onKeyDown={move}>
      {items.map((item, index) => {
        if (!item) return null;
        if (item === '-') return <hr key={index} />;
        const Icon = item.icon;
        return (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={cx(item.danger && 'danger')}
            onClick={() => {
              close();
              item.onSelect();
            }}
          >
            {Icon && <Icon aria-hidden />}
            <span>
              {item.label}
              {item.hint && <small>{item.hint}</small>}
            </span>
            {item.checked && <Check aria-label="Selected" />}
          </button>
        );
      })}
    </div>
  );
}

export const Menu = ({ trigger, items, align }: { trigger: PopoverProps['trigger']; items: (MenuItem | false | null | undefined | '-')[]; align?: 'start' | 'end' }) => (
  <Popover trigger={trigger} align={align}>{(close) => <MenuList items={items} close={close} />}</Popover>
);

// ---- Small pieces

const TINTS = 8;
export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const initials = /^[+\d@]/.test(name) ? '' : name.split(/\s+/).slice(0, 2).map((part) => [...part][0] ?? '').join('').toUpperCase();
  const tint = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TINTS;
  return (
    <span className={`avatar tint-${tint}`} style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>
      {initials || <User />}
    </span>
  );
}

export const Pill = ({ tone = 'neutral', children, icon: Icon }: { tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'accent'; children: ReactNode; icon?: LucideIcon }) => (
  <span className={`pill ${tone}`}>
    {Icon && <Icon aria-hidden />}
    {children}
  </span>
);

/** A link to another website. */
export const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="out" href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalLink aria-hidden /></a>;

export const LabelTag = ({ name, color }: { name: string; color: string }) => (
  <span className="label-tag"><i style={{ background: color }} />{name}</span>
);

/** With `page` there is nothing else on the page, so the title is the page's own heading. */
export function Empty({ icon: Icon, title, children, action, page }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode; page?: boolean }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon aria-hidden /></span>
      {page ? <h1>{title}</h1> : <h2>{title}</h2>}
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export const Loading = ({ label = 'Loading' }: { label?: string }) => (
  <div className="loading" role="status"><LoaderCircle className="spin" aria-hidden /><span>{label}</span></div>
);

export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="empty">
      <h2>This could not be loaded</h2>
      <p>{error instanceof Error ? error.message : 'Please try again.'}</p>
      {retry && <Button onClick={retry}>Try again</Button>}
    </div>
  );
}

interface Query { data: unknown; error: unknown; isFetching: boolean; refetch: () => unknown }

/** For as long as something is missing: says that it is on its way, or why it did not come. */
export function Pending({ of, label }: { of: Query | Query[]; label?: string }) {
  const failed = [of].flat().filter((query) => !query.data && !query.isFetching && query.error);
  return failed.length ? <Problem error={failed[0]!.error} retry={() => failed.forEach((query) => void query.refetch())} /> : <Loading label={label} />;
}

export async function copy(text: string, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(what);
  } catch {
    toast('Your browser did not allow copying. Select the text and copy it yourself.', 'bad');
  }
}
