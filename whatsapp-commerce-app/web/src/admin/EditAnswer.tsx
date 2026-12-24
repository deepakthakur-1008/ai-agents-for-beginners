import { useState } from 'react';
import { post, put } from '../lib/api';
import { Button, Dialog, Field, Input, TextArea, toast, useAction } from '../ui/kit';
import { useMe } from './data';

/** A question and its answer, for the AI to go by. `id` is there when it is saved already. */
export function EditAnswer({ id, question, answer, title, onClose }: { id?: string; question: string; answer: string; title: string; onClose: () => void }) {
  const { owner } = useMe();
  const [form, setForm] = useState({ question, answer });
  const [save, busy] = useAction(async () => {
    await (id ? put(`/ai/answers/${id}`, form) : post('/ai/answers', form));
    toast(owner ? 'Saved. The AI goes by it from now on.' : 'Thank you. The AI goes by it once the owner says yes.');
    onClose();
  });
  return (
    <Dialog title={title} onClose={onClose} onSubmit={save} footer={<Button kind="primary" type="submit" busy={busy}>Save</Button>}>
      <div className="form">
        <Field label="When a customer asks" hint="In general words, so that it fits everyone who asks this."><Input value={form.question} maxLength={300} onChange={(event) => setForm({ ...form, question: event.target.value })} autoFocus={!question} /></Field>
        <Field label="The right answer is" hint="Leave out names and anything that was only meant for one customer."><TextArea rows={3} max={2000} value={form.answer} onChange={(event) => setForm({ ...form, answer: event.target.value })} autoFocus={Boolean(question)} /></Field>
      </div>
    </Dialog>
  );
}
