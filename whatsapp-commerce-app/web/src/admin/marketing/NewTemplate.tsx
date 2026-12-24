import { Images, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { mediaUrl, post } from '../../lib/api';
import { uploadFile } from '../../lib/media';
import { Button, Dialog, Field, IconButton, Input, Segmented, Select, TextArea, toast, toastError, useAction } from '../../ui/kit';
import { Preview } from '../chats/SendInteractive';
import { useMe, useSettings } from '../data';

const DETAILS: [string, string][] = [['name', 'Customer’s name'], ['store', 'Shop name'], ['offer', 'Offer'], ['code', 'Offer code'], ['date', 'Date']];
const LANGUAGES = ['en', 'en_GB', 'en_US', 'hi', 'bn', 'gu', 'kn', 'ml', 'mr', 'pa', 'ta', 'te', 'ur', 'ar', 'id', 'ms', 'es', 'es_MX', 'pt_BR', 'pt_PT', 'fr', 'de', 'it', 'nl', 'tr', 'ru', 'sw', 'ha', 'zu', 'af', 'vi', 'th', 'zh_CN', 'ja', 'ko'];
const languages = new Intl.DisplayNames('en', { type: 'language' });
/** Offers need a way out. Updates about an order do not. */
const STOP: NewButton = { type: 'QUICK_REPLY', title: 'Stop offers', value: '' };

interface NewButton { type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER' | 'VOICE_CALL'; title: string; value: string }
/** What each kind of button needs besides its text. */
const NEEDS: Partial<Record<NewButton['type'], { label: string; example: string }>> = {
  URL: { label: 'Web address', example: 'https://' },
  PHONE_NUMBER: { label: 'Phone number', example: '+91 98765 43210' },
};

export function NewTemplate({ onClose }: { onClose: () => void }) {
  const { connected, store } = useMe();
  const { data: settings } = useSettings();
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({ name: '', category: 'MARKETING', language: 'en', header: 'none', heading: '', photo: '', text: '', footer: '' });
  const [examples, setExamples] = useState<Record<string, string>>({ name: 'Asha', store: store.name });
  const [buttons, setButtons] = useState<NewButton[]>([STOP]);
  const [asksToCall, setAsksToCall] = useState(false);
  const change = (values: Partial<typeof form>) => setForm((now) => ({ ...now, ...values }));
  const names = [...new Set([...form.text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!))];
  const insert = (name: string) => {
    const box = area.current!;
    const at = box.selectionStart ?? form.text.length;
    const text = `${form.text.slice(0, at)}{{${name}}}${form.text.slice(box.selectionEnd ?? at)}`;
    change({ text });
    requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(at + name.length + 4, at + name.length + 4);
    });
  };
  const setCategory = (category: string) => {
    change({ category });
    if (category === 'MARKETING' && !buttons.length) setButtons([STOP]);
    if (category === 'UTILITY') setButtons(buttons.filter((b) => b !== STOP));
  };
  const setButton = (index: number, values: Partial<NewButton>) => setButtons(buttons.with(index, { ...buttons[index]!, ...values }));
  const filled = form.text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => examples[name] || `[${name}]`);
  const header = form.header === 'text' && form.heading ? { type: 'text', text: form.heading } : form.header === 'image' && form.photo ? { type: 'image', media: form.photo } : undefined;
  const [save, busy] = useAction(async () => {
    const template = await post<{ status: string; category: string }>('/templates', {
      name: form.name,
      category: form.category,
      language: form.language,
      text: form.text,
      footer: form.footer,
      header: form.header === 'text' ? { type: 'text', text: form.heading } : form.header === 'image' ? { type: 'image', media: form.photo } : undefined,
      examples,
      callRequest: asksToCall,
      buttons: buttons.map((b) => ({ type: b.type, title: b.title, url: b.type === 'URL' ? (/^https?:\/\//.test(b.value) ? b.value : `https://${b.value}`) : undefined, phone: b.type === 'PHONE_NUMBER' ? b.value : undefined })),
    });
    toast(!connected ? 'Template added' : template.status === 'APPROVED' ? 'Approved. You can use it now.' : 'Sent to WhatsApp. It usually takes a few minutes to be approved.');
    onClose();
  });
  return (
    <Dialog title="New template" size="wide" onClose={onClose} onSubmit={save} footer={<Button kind="primary" type="submit" busy={busy}>{connected ? 'Send for approval' : 'Add template'}</Button>}>
      <div className="with-preview">
        <div className="form">
          <div className="row">
            <Field label="Name" hint="Only you see this."><Input value={form.name} onChange={(event) => change({ name: event.target.value })} placeholder="Diwali sale" autoFocus maxLength={60} /></Field>
            <Field label="Language"><Select value={form.language} onChange={(event) => change({ language: event.target.value })}>{LANGUAGES.map((code) => <option key={code} value={code}>{languages.of(code.replace('_', '-'))}</option>)}</Select></Field>
          </div>
          <Field label="What is it for?" hint={form.category === 'MARKETING' ? 'For sales, new products and reminders. Only goes to people who agreed to offers.' : 'For something the customer already asked for or bought. If it reads like an advert, WhatsApp files it as an offer.'}>
            <Segmented label="What is it for?" value={form.category} onChange={setCategory} options={[{ value: 'MARKETING', label: 'Offer or news' }, { value: 'UTILITY', label: 'Update about an order or booking' }]} wrap />
          </Field>
          <Field label="At the top">
            <Segmented label="At the top" value={form.header} onChange={(value) => change({ header: value })} options={[{ value: 'none', label: 'Nothing' }, { value: 'text', label: 'Heading' }, { value: 'image', label: 'Photo' }]} />
          </Field>
          {form.header === 'text' && <Input aria-label="Heading" value={form.heading} maxLength={60} placeholder="Diwali sale starts today" onChange={(event) => change({ heading: event.target.value })} />}
          {form.header === 'image' && (
            <div className="photo-pick">
              {form.photo && <img src={mediaUrl(form.photo)} alt="Photo in the message" />}
              <Button small icon={Images} onClick={() => picker.current!.click()}>{form.photo ? 'Change photo' : 'Choose a photo'}</Button>
              <input ref={picker} type="file" accept="image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) uploadFile(file, 'photo').then((f) => change({ photo: f.id }), toastError); event.target.value = ''; }} />
            </div>
          )}
          <Field label="Message"><TextArea inputRef={area} rows={4} max={1024} value={form.text} onChange={(event) => change({ text: event.target.value })} placeholder={'Hi {{name}}, our Diwali sale starts today. Take 20% off everything until Sunday.'} /></Field>
          <div className="details-row">
            <span className="hint">Add a detail that changes:</span>
            {DETAILS.map(([name, label]) => <button key={name} type="button" onClick={() => insert(name)}>{label}</button>)}
          </div>
          {names.length > 0 && (
            <div className="nested form tight">
              <p className="hint">WhatsApp wants an example for each detail.</p>
              {names.map((name) => <Field key={name} label={DETAILS.find(([id]) => id === name)?.[1] ?? name.replaceAll('_', ' ')}><Input value={examples[name] ?? ''} onChange={(event) => setExamples({ ...examples, [name]: event.target.value })} /></Field>)}
            </div>
          )}
          <div className="form tight">
            <h3>Buttons</h3>
            <Segmented label="Buttons" value={asksToCall ? 'ask' : 'own'} onChange={(value) => setAsksToCall(value === 'ask')} options={[{ value: 'own', label: 'Your own' }, { value: 'ask', label: 'Ask if you may call' }]} wrap />
            {asksToCall ? <p className="hint">WhatsApp adds its own question. The customer can allow calls for 7 days, allow them for always, or say no. Say in your message why you want to call.</p> : (
              <>
                {buttons.map((button, index) => {
                  const needs = NEEDS[button.type];
                  return (
                    <div key={index} className="template-button">
                      <Select aria-label={`Kind of button ${index + 1}`} value={button.type} onChange={(event) => setButton(index, { type: event.target.value as NewButton['type'], value: '' })}>
                        <option value="QUICK_REPLY">Answer</option><option value="URL">Open a page</option>
                        <option value="VOICE_CALL" disabled={buttons.some((b, other) => b.type === 'VOICE_CALL' && other !== index)}>Call on WhatsApp</option>
                        <option value="PHONE_NUMBER">Call a phone number</option>
                      </Select>
                      <Input aria-label={`Text of button ${index + 1}`} placeholder="Text on the button" maxLength={button.type === 'VOICE_CALL' ? 20 : 25} value={button.title} onChange={(event) => setButton(index, { title: event.target.value })} />
                      {needs && <Input className="needs" aria-label={needs.label} placeholder={needs.example} value={button.value} onChange={(event) => setButton(index, { value: event.target.value })} />}
                      <IconButton label="Remove button" icon={Trash2} onClick={() => setButtons(buttons.toSpliced(index, 1))} />
                    </div>
                  );
                })}
                {buttons.length < 5 && <Button small kind="quiet" icon={Plus} onClick={() => setButtons([...buttons, { type: 'URL', title: 'Shop now', value: `${settings?.publicUrl ?? location.origin}/shop` }])}>Add a button</Button>}
                {form.category === 'MARKETING' && !buttons.some((b) => /stop/i.test(b.title)) && <p className="hint">Keep a “Stop offers” button. People who cannot stop offers block you instead, and WhatsApp then limits your number.</p>}
              </>
            )}
          </div>
          <Field label="Small print" optional><Input value={form.footer} maxLength={60} onChange={(event) => change({ footer: event.target.value })} /></Field>
        </div>
        <Preview message={{ type: 'template', text: filled || 'Your message', header, footer: form.footer || undefined, callRequest: asksToCall, buttons: buttons.filter((b) => b.title).map((b) => ({ type: b.type, title: b.title, url: b.value, phone: b.value })) }} />
      </div>
    </Dialog>
  );
}
