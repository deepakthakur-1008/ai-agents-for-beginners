import { Fragment, type ReactNode } from 'react';

// WhatsApp's own formatting: *bold*, _italic_, ~struck~, `code`, ```code``` and links.
const TOKENS =
  /```(?<block>[\s\S]+?)```|`(?<code>[^`\n]+)`|(?<link>(?:[Hh]ttps?:\/\/|(?<![\p{L}\p{N}.@\/-])[Ww]ww\.)[^\s<>]*[^\s<>.,:;!?"'\])])|(?<![\p{L}\p{N}*])\*(?<bold>[^\s*](?:[^*\n]*[^\s*])?)\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_])_(?<italic>[^\s_](?:[^_\n]*[^\s_])?)_(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}~])~(?<struck>[^\s~](?:[^~\n]*[^\s~])?)~(?![\p{L}\p{N}~])/gu;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(TOKENS)) {
    const { block, code, link, bold, italic, struck } = match.groups!;
    if (match.index > at) out.push(text.slice(at, match.index));
    at = match.index + match[0].length;
    const key = match.index;
    if (block ?? code) out.push(<code key={key}>{(block ?? code)!.trim()}</code>);
    else if (link) out.push(<a key={key} href={/^www/i.test(link) ? `https://${link}` : link} target="_blank" rel="noopener noreferrer">{link}</a>);
    else if (bold) out.push(<strong key={key}>{inline(bold)}</strong>);
    else if (italic) out.push(<em key={key}>{inline(italic)}</em>);
    else if (struck) out.push(<s key={key}>{inline(struck)}</s>);
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** Text the way WhatsApp shows it. */
export function Rich({ text }: { text: string }) {
  if (text.includes('```')) return <>{inline(text)}</>;
  return (
    <>
      {text.split('\n').map((line, index) => {
        const quote = line.match(/^> (.+)/);
        const item = line.match(/^[*-] (.+)/);
        return (
          <Fragment key={index}>
            {index > 0 && '\n'}
            {quote ? <span className="quoted-line">{inline(quote[1]!)}</span> : item ? <>• {inline(item[1]!)}</> : inline(line)}
          </Fragment>
        );
      })}
    </>
  );
}

/** One to three emoji on their own are shown large, as in WhatsApp. */
export const isBigEmoji = (text: string) => /^(?:\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*\s?){1,3}$/u.test(text.trim());
