import { Download, ExternalLink, Link2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { post } from '../../lib/api';
import { textOn } from '../../lib/format';
import { Button, Field, Input, Segmented, copy, toastError, useAction } from '../../ui/kit';
import { useMe, useSettings } from '../data';
import { CopyLine } from './Payments';
import { Panel } from './section';

const qr = (text: string) => `/api/qr?text=${encodeURIComponent(text)}`;

/** Saves the code as a large picture, ready for a sign, a leaflet or a parcel. */
async function saveCode(text: string, name: string) {
  const image = new Image();
  image.src = URL.createObjectURL(await (await fetch(qr(text))).blob());
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 1200 });
  const pen = canvas.getContext('2d')!;
  pen.imageSmoothingEnabled = false;
  pen.drawImage(image, 0, 0, 1200, 1200);
  URL.revokeObjectURL(image.src);
  Object.assign(document.createElement('a'), { href: canvas.toDataURL('image/png'), download: name }).click();
}

function Code({ text, name, children }: { text: string; name: string; children: React.ReactNode }) {
  return (
    <div className="qr-row">
      <img src={qr(text)} alt="QR code" width={148} height={148} />
      <div className="form">
        {children}
        <div className="buttons"><Button small icon={Link2} onClick={() => copy(text, 'Link copied')}>Copy link</Button><Button small icon={Download} onClick={() => saveCode(text, name).catch(toastError)}>Save QR code</Button><a className="btn small" href={text} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden /><span>Open</span></a></div>
      </div>
    </div>
  );
}

export function WebsiteSettings() {
  const { connected, practising, owner } = useMe();
  const { data, refetch } = useSettings();
  const { publicUrl, chatLink, callLink, store, whatsapp } = data!;
  const [text, setText] = useState('Hi, I have a question.');
  const [button, setButton] = useState({ label: 'Chat with us', text: 'Hi, I am on your website and have a question.', side: 'right' });
  const [catalog, setCatalog] = useState(whatsapp.catalogId);
  const [saveCatalog, saving] = useAction(async () => {
    await post('/connection', { catalogId: catalog });
    await refetch();
  }, 'Saved');
  // The practice phone lives in this app, so its link needs the address in front.
  const whole = (link: string) => (link.startsWith('/') ? publicUrl + link : link);
  const chat = chatLink && whole(`${chatLink.split('?')[0]}?text=${encodeURIComponent(text)}`);
  const quote = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  const snippet = `<script src="${publicUrl}/widget.js" data-label="${quote(button.label)}" data-text="${quote(button.text)}" data-side="${button.side}" async></script>`;
  return (
    <>
      <Panel title="Your shop" text="Share it anywhere: Instagram, Google Maps, your WhatsApp status, a sign on the door.">
        <Code text={`${publicUrl}/shop`} name="shop-qr-code.png"><p><b className="address">{publicUrl.replace(/^https?:\/\//, '')}/shop</b></p></Code>
      </Panel>
      <Panel title="Chat with you" text={practising ? 'While you practise, this opens the practice phone. Once your shop is open it opens WhatsApp.' : connected ? 'Opens WhatsApp with your number, and a first message ready to send.' : 'Opens WhatsApp with the phone number from your shop details. You answer on your own phone.'}>
        {chat ? <Code text={chat} name="chat-qr-code.png"><Field label="First message"><Input value={text} onChange={(event) => setText(event.target.value)} maxLength={200} /></Field></Code> : <p className="hint">Add your phone number under Shop details to get this link.</p>}
      </Panel>
      <Panel title="Call you" text={practising ? 'While you practise, this opens the practice phone and asks to call.' : 'Starts a call to you on WhatsApp. Good for a sign, a parcel or your email signature.'}>
        {callLink
          ? <Code text={whole(callLink)} name="call-qr-code.png"><p>Customers call for free. The link works on phones and tablets, not in WhatsApp on a computer.</p></Code>
          : <p className="hint">{connected || practising ? 'Calls are switched off.' : 'You get this link once WhatsApp is connected.'}{(connected || practising) && owner && <> <Link href="/settings/calls">Switch them on</Link></>}</p>}
      </Panel>
      {owner && (
        <>
          <Panel title="Chat button for another website" text="Already have a website? Add a button that opens a chat with you.">
            <div className="row">
              <Field label="Text on the button"><Input value={button.label} onChange={(event) => setButton({ ...button, label: event.target.value })} maxLength={30} /></Field>
              <Field label="Where"><Segmented label="Where" value={button.side} onChange={(side) => setButton({ ...button, side })} options={[{ value: 'left', label: 'Bottom left' }, { value: 'right', label: 'Bottom right' }]} /></Field>
            </div>
            <Field label="First message"><Input value={button.text} onChange={(event) => setButton({ ...button, text: event.target.value })} maxLength={200} /></Field>
            <p className={`button-preview ${button.side}`}><span style={{ background: store.color, color: textOn(store.color) }}>{button.label || 'Chat with us'}</span></p>
            <CopyLine label="Paste this line into your website, just before </body>" text={snippet} hint="In Shopify, Wix or WordPress, look for “custom code” or “custom HTML”." />
          </Panel>
          <Panel title="WhatsApp catalog, Instagram and Google" text="Show the same products there. Prices and stock follow your shop by themselves.">
            <CopyLine label="Address of your product list" text={`${publicUrl}/feed/products.csv`} hint={<>In <a href="https://business.facebook.com/commerce/" target="_blank" rel="noopener noreferrer">Meta Commerce Manager</a>, make a catalog, choose to add products with a data feed, and paste this address. Google Merchant Center takes it too.</>} />
            <form className="with-button" onSubmit={(event) => { event.preventDefault(); void saveCatalog(); }}>
              <Field label="Catalog ID" optional hint="After linking the catalog to your number in WhatsApp Manager, paste its ID here. You can then send WhatsApp’s own product cards, with a cart inside the chat."><Input value={catalog} inputMode="numeric" onChange={(event) => setCatalog(event.target.value)} /></Field>
              <Button type="submit" busy={saving} disabled={catalog === whatsapp.catalogId}>Save</Button>
            </form>
          </Panel>
        </>
      )}
    </>
  );
}
