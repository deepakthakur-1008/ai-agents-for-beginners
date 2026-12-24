import { useEffect, useState } from 'react';
import { ApiError, post } from '../lib/api';
import { Button, Dialog, Field, Input, Loading, useAction } from '../ui/kit';
import { usePass, useShop } from './data';

const WAIT = 45; // The shop sends one code at a time.

/** Sends a code to the shopper on WhatsApp and checks what they type. The proof is kept in this browser for 30 days. */
export function VerifyPhone({ phone, onClose, onDone }: { phone: string; onClose: () => void; onDone: (pass: string) => void }) {
  const { chat } = useShop();
  const [, setPass] = usePass();
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<{ practiceCode?: string } | null>(null);
  const [problem, setProblem] = useState('');
  const [wait, setWait] = useState(0);

  const send = async () => {
    setProblem('');
    try {
      setSent(await post<{ practiceCode?: string }>('/shop/code', { phone }));
      setWait(WAIT);
    } catch (error) {
      // Someone who closed this window and came back can use the code they just got.
      if (error instanceof ApiError && error.code === 'code_sent') return setSent({}), setWait(WAIT);
      setProblem((error as Error).message);
    }
  };
  useEffect(() => void send(), [phone]);
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const [check, checking] = useAction(async () => {
    const { pass } = await post<{ pass: string }>('/shop/code/check', { phone, code });
    setPass(pass);
    onDone(pass);
  });
  return (
    <Dialog title="Is this your number?" size="small" onClose={onClose} onSubmit={check} footer={sent && <Button kind="primary" type="submit" busy={checking} disabled={code.replace(/\D/g, '').length < 6}>Confirm</Button>}>
      {!sent && !problem && <Loading label="Sending a code" />}
      {problem && !sent && <div className="form tight"><p className="problem">{problem}</p>{chat && <p><a href={chat} target="_blank" rel="noopener">Order in a chat instead</a></p>}</div>}
      {sent && (
        <div className="form tight">
          <p>We sent a code to {phone} on WhatsApp. Type it here.</p>
          {sent.practiceCode && <p className="practice-code">This shop is practising, so here is your code: <b>{sent.practiceCode}</b></p>}
          <Field label="Code"><Input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus className="code-input" /></Field>
          {problem && <p className="problem">{problem}</p>}
          <button type="button" className="text-button" disabled={wait > 0} onClick={() => void send()}>{wait ? `Send a new code in ${wait} seconds` : 'Send a new code'}</button>
        </div>
      )}
    </Dialog>
  );
}
