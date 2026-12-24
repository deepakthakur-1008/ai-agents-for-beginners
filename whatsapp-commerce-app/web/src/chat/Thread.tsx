import { ChevronDown, LoaderCircle } from 'lucide-react';
import { Fragment, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { dayLabel } from '../lib/format';
import type { Message, Status } from '../lib/types';
import { cx } from '../ui/kit';
import { Bubble, type BubbleProps } from './Bubble';

export interface ThreadHandle { show: (id: string) => boolean; toEnd: () => void }

interface ThreadProps extends Pick<BubbleProps, 'names' | 'phone' | 'onOpen' | 'onReload' | 'onContact' | 'onCall' | 'onRetry' | 'onJump'> {
  handle?: Ref<ThreadHandle>;
  messages: Message[];
  /** Whose side of the chat this is. */
  side: 'shop' | 'customer';
  statusOf?: (message: Message) => Status;
  authorOf?: (message: Message) => string | undefined;
  menuOf?: (message: Message) => ReactNode;
  /** The first message that had not been read when the chat was opened. */
  newFrom?: string | null;
  newCount?: number;
  more?: boolean;
  onMore?: () => Promise<unknown>;
  top?: ReactNode;
  children?: ReactNode;
}

const GROUP = 5 * 60_000;
const sideOf = (message: Message) => (message.direction === 'note' ? 'note' : `${message.direction}${message.sentBy ?? ''}`);

/** The messages of a chat, newest at the bottom, with a line for each day. */
export function Thread({ handle, messages, side, statusOf, authorOf, menuOf, newFrom, newCount, more, onMore, top, children, ...parts }: ThreadProps) {
  const box = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const [loading, setLoading] = useState(false);
  const own = side === 'shop' ? 'out' : 'in';

  const toEnd = () => void (box.current!.scrollTop = 0);
  const show = (id: string) => {
    const line = box.current?.querySelector(`[data-message="${CSS.escape(id)}"]`);
    if (!line) return false;
    line.scrollIntoView({ block: 'center' });
    line.classList.remove('flash');
    void (line as HTMLElement).offsetWidth;
    line.classList.add('flash');
    return true;
  };
  useImperativeHandle(handle, () => ({ show, toEnd }));

  const last = messages.at(-1);
  useEffect(() => {
    // What you send yourself always comes into view.
    if (last?.direction === own) toEnd();
  }, [last?.id, last?.direction, own]);

  // A date that sticks to the top covers the messages under it, so it only shows while someone scrolls.
  const moving = useRef(0);
  const markDates = () => {
    for (const date of box.current!.querySelectorAll<HTMLElement>('.day')) date.classList.toggle('stuck', date.offsetTop > date.parentElement!.offsetTop + 1);
  };
  useEffect(() => {
    const watch = new ResizeObserver(markDates);
    watch.observe(box.current!);
    watch.observe(box.current!.firstElementChild!);
    return () => watch.disconnect();
  }, []);

  // The list is laid out from the bottom up, so scrollTop is 0 at the newest message and negative above it.
  const onScroll = async () => {
    const { scrollTop, scrollHeight, clientHeight, classList } = box.current!;
    setAway(-scrollTop > 420);
    markDates();
    classList.add('moving');
    clearTimeout(moving.current);
    moving.current = window.setTimeout(() => classList.remove('moving'), 1500);
    if (!more || loading || scrollHeight - clientHeight + scrollTop > 500) return;
    setLoading(true);
    await onMore?.();
    setLoading(false);
  };

  // Each day is a block of its own, so that the next date pushes the one at the top away.
  const days: { label: string; messages: Message[] }[] = [];
  for (const message of messages) {
    const label = new Date(message.at).toDateString();
    if (days.at(-1)?.label === label) days.at(-1)!.messages.push(message);
    else days.push({ label, messages: [message] });
  }

  return (
    <div className="thread wall">
      <div ref={box} className="thread-scroll" onScroll={onScroll} role="log" aria-label="Messages" tabIndex={0}>
        <div className="thread-list">
          {loading && <div className="loading"><LoaderCircle className="spin" aria-label="Loading older messages" /></div>}
          {!more && top}
          {days.map((day) => (
            <div key={day.label}>
              <div className="day"><span>{dayLabel(day.messages[0]!.at)}</span></div>
              {day.messages.map((message, index) => {
                const before = day.messages[index - 1];
                const grouped = before && before.id !== newFrom && message.id !== newFrom && sideOf(before) === sideOf(message) && message.at - before.at < GROUP;
                const mine = message.direction === own;
                return (
                  <Fragment key={message.id}>
                    {message.id === newFrom && <div className="new-line">{newCount === 1 ? '1 new message' : `${newCount} new messages`}</div>}
                    {message.direction === 'system' ? (
                      <div className="system-line" data-message={message.id}><span>{message.content.text}</span></div>
                    ) : (
                      <Bubble
                        message={message}
                        mine={mine}
                        grouped={Boolean(grouped)}
                        status={mine ? (statusOf ? statusOf(message) : message.status) : null}
                        author={authorOf?.(message)}
                        menu={menuOf?.(message)}
                        {...parts}
                        onJump={parts.onJump ?? show}
                      />
                    )}
                  </Fragment>
                );
              })}
            </div>
          ))}
          {children}
        </div>
      </div>
      <button type="button" className={cx('to-end', away && 'shown')} onClick={toEnd} aria-label="Go to the newest message" tabIndex={away ? 0 : -1}>
        <ChevronDown aria-hidden />
      </button>
    </div>
  );
}
