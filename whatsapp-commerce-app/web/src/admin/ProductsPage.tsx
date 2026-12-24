import { useQuery } from '@tanstack/react-query';
import { EyeOff, ExternalLink, ImagePlus, Package, Plus, Search, Star, Trash2, X } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { get, mediaUrl, patch, post, remove } from '../lib/api';
import { money, priceText, readPrice } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import { uploadFile } from '../lib/media';
import type { Product } from '../lib/types';
import { Button, Dialog, Empty, Field, IconButton, Input, Pending, Pill, Switch, TextArea, ask, cx, toast, toastError, useAction } from '../ui/kit';
import { Thumb } from './chats/selling';
import { useMe, useProducts } from './data';
import './products.css';

export default function ProductsPage({ id }: { id: string | null }) {
  const [, go] = useLocation();
  const { currency } = useMe();
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  const products = useProducts(search);
  const { data } = products;
  const opened = useQuery({ queryKey: ['products', 'one', id], queryFn: () => get<Product>(`/products/${id}`), enabled: Boolean(id) && id !== 'new', staleTime: 0, gcTime: 0 });
  const close = () => go('/products');
  return (
    <div className="page">
      <div className="page-in">
        <header className="page-head">
          <div><h1>Products</h1><p>Shown on your website and sent in chats.</p></div>
          <a className="btn" href="/shop" target="_blank" rel="noopener"><ExternalLink aria-hidden /><span>See my shop</span></a>
          <Link className="btn primary" href="/products/new"><Plus aria-hidden /><span>Add product</span></Link>
        </header>
        <div className="tools">
          <div className="search">
            <Search aria-hidden />
            <input type="search" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search products" aria-label="Search products" />
            {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search"><X aria-hidden /></button>}
          </div>
        </div>
        {!data ? <Pending of={products} /> : data.length ? (
          <ul className="list">
            {data.map((p) => (
              <li key={p.id}>
                <Link href={`/products/${p.id}`} className="list-row product-row">
                  <Thumb id={p.image} size={56} />
                  <span><strong>{p.name}</strong><small>{[p.category, p.options && `${p.options.values.length} choices`].filter(Boolean).join(', ')}</small></span>
                  <span className="end num"><strong>{money(p.price, currency)}</strong>{p.compareAt && <small><s>{money(p.compareAt, currency)}</s></small>}</span>
                  <span className="stock">
                    {p.practice && <Pill>Sample</Pill>}
                    {!p.active ? <Pill icon={EyeOff}>Hidden</Pill> : p.stock === 0 ? <Pill tone="bad">Sold out</Pill> : p.stock !== null && p.stock <= 3 ? <Pill tone="warn">{p.stock} left</Pill> : <small>{p.stock === null ? 'Always in stock' : `${p.stock} in stock`}</small>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Empty icon={Package} title={search ? 'No products found' : 'Add your first product'} action={!search && <Link className="btn primary" href="/products/new">Add product</Link>}>
            {search ? 'Try another word.' : 'A photo, a name and a price are enough to start selling.'}
          </Empty>
        )}
      </div>
      {id === 'new' && <Editor onClose={close} />}
      {id && id !== 'new' && (opened.data ? <Editor key={id} product={opened.data} onClose={close} /> : <Dialog title="Product" onClose={close}><Pending of={opened} /></Dialog>)}
    </div>
  );
}

function Editor({ product, onClose }: { product?: Product; onClose: () => void }) {
  const { currency } = useMe();
  const { data: all = [] } = useProducts();
  const categories = useMemo(() => [...new Set(all.map((p) => p.category).filter(Boolean))], [all]);
  const [form, setForm] = useState({
    name: product?.name ?? '',
    description: product?.description ?? '',
    price: priceText(product?.price, currency),
    compareAt: priceText(product?.compareAt, currency),
    category: product?.category ?? '',
    counts: product ? product.stock !== null : false,
    stock: String(product?.stock ?? 10),
    active: product?.active ?? true,
    first: product?.first ?? false,
    sku: product?.sku ?? '',
    images: product?.images ?? [],
    optionName: product?.options?.name ?? '',
    optionValues: product?.options?.values ?? [],
  });
  const [choices, setChoices] = useState(Boolean(product?.options));
  const [adding, setAdding] = useState(false);
  const [stockBefore] = useState(product?.stock);
  const change = (values: Partial<typeof form>) => setForm((now) => ({ ...now, ...values }));
  const [save, busy] = useAction(async () => {
    const price = readPrice(form.price, currency);
    if (!form.name.trim()) throw new Error('Give the product a name.');
    if (price === null) throw new Error('Add a price.');
    const stock = form.counts ? Number(form.stock || 0) : null;
    const input = {
      name: form.name,
      description: form.description,
      price,
      compareAt: readPrice(form.compareAt, currency),
      category: form.category,
      // Orders may have changed the stock since this opened, so it is only saved when it was changed here.
      ...(stock !== stockBefore && { stock }),
      active: form.active,
      first: form.first,
      sku: form.sku,
      images: form.images,
      options: choices ? { name: form.optionName, values: form.optionValues } : null,
    };
    await (product ? patch(`/products/${product.id}`, input) : post('/products', input));
    toast(product ? 'Saved' : 'Product added to your shop');
    onClose();
  });
  const drop = async () => {
    if (!(await ask({ title: `Delete ${product!.name}?`, text: 'It disappears from your shop. Orders that contain it stay as they are.', action: 'Delete', danger: true }))) return;
    await remove(`/products/${product!.id}`).then(() => (toast('Deleted'), onClose()), toastError);
  };
  const symbol = new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')!.value;
  return (
    <Dialog
      title={product ? 'Edit product' : 'Add a product'}
      size="side"
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          {product ? <Button kind="danger" icon={Trash2} onClick={drop}>Delete</Button> : <span />}
          <Button kind="primary" type="submit" busy={busy || adding}>{adding ? 'Adding photos' : product ? 'Save' : 'Add to my shop'}</Button>
        </>
      }
    >
      <div className="form">
        {product?.practice && <p className="strip info rounded"><span>This is a sample to practise with, so real customers do not see it. Change it into something you sell and save it, and it becomes yours.</span></p>}
        <Photos images={form.images} busy={adding} onBusy={setAdding} onChange={(edit) => setForm((now) => ({ ...now, images: edit(now.images) }))} />
        <Field label="Name"><Input value={form.name} onChange={(event) => change({ name: event.target.value })} maxLength={120} autoFocus={!product} /></Field>
        <div className="row">
          <Field label={`Price (${symbol})`}><Input inputMode="decimal" value={form.price} onChange={(event) => change({ price: event.target.value })} /></Field>
          <Field label={`Old price (${symbol})`} optional hint="Shown crossed out"><Input inputMode="decimal" value={form.compareAt} onChange={(event) => change({ compareAt: event.target.value })} /></Field>
        </div>
        <Field label="Description" optional><TextArea rows={3} value={form.description} onChange={(event) => change({ description: event.target.value })} max={4000} placeholder="What it is made of, how big it is, how to look after it" /></Field>
        <Field label="Group" optional hint="Groups become tabs in your shop, for example Kitchen or Lights.">
          <Input list="categories" value={form.category} onChange={(event) => change({ category: event.target.value })} maxLength={24} />
        </Field>
        <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        <Switch label="It comes in choices" hint="Such as sizes or colours, at the same price" checked={choices} onChange={setChoices} />
        {choices && (
          <div className="nested form">
            <Field label="What do they choose?"><Input value={form.optionName} onChange={(event) => change({ optionName: event.target.value })} placeholder="Size" maxLength={20} /></Field>
            <Values values={form.optionValues} onChange={(optionValues) => change({ optionValues })} />
          </div>
        )}
        <Switch label="Count my stock" hint="The shop stops selling when none are left" checked={form.counts} onChange={(counts) => change({ counts })} />
        {form.counts && <div className="nested"><Field label="How many do you have?"><Input type="number" min={0} step={1} value={form.stock} onChange={(event) => change({ stock: event.target.value })} /></Field></div>}
        <Switch label="Show in my shop" checked={form.active} onChange={(active) => change({ active })} />
        {form.active && <Switch label="Show it first" hint="At the top of your shop, with its photo on the front page" checked={form.first} onChange={(first) => change({ first })} />}
        {product && <Field label="Product code" hint="Links this product to your Meta catalog and your own records."><Input value={form.sku} onChange={(event) => change({ sku: event.target.value })} maxLength={40} /></Field>}
      </div>
    </Dialog>
  );
}

const MOST_PHOTOS = 8;

function Photos({ images, busy, onBusy, onChange }: { images: string[]; busy: boolean; onBusy: (busy: boolean) => void; onChange: (edit: (images: string[]) => string[]) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const add = async (files: File[]) => {
    if (busy) return;
    onBusy(true);
    for (const file of files.slice(0, MOST_PHOTOS - images.length)) {
      try {
        const { id } = await uploadFile(file, 'product');
        onChange((now) => [...now, id].slice(0, MOST_PHOTOS));
      } catch (error) {
        toastError(error);
      }
    }
    onBusy(false);
  };
  return (
    <div
      className="photos"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void add([...event.dataTransfer.files]);
      }}
    >
      {images.map((id, index) => (
        <figure key={id}>
          <img src={mediaUrl(id)} alt={index ? `Photo ${index + 1}` : 'Main photo'} />
          <figcaption>
            {index === 0 ? <span>Main photo</span> : <IconButton label="Make this the main photo" icon={Star} onClick={() => onChange((now) => [id, ...now.filter((i) => i !== id)])} />}
            <IconButton label="Remove photo" icon={Trash2} onClick={() => onChange((now) => now.filter((i) => i !== id))} />
          </figcaption>
        </figure>
      ))}
      {images.length < MOST_PHOTOS && (
        <button type="button" className={cx('pick-file', !images.length && 'first')} onClick={() => picker.current!.click()} disabled={busy}>
          <ImagePlus aria-hidden /><span>{busy ? 'Adding…' : images.length ? 'Add another' : 'Add a photo'}</span>
          {!images.length && !busy && <small>Drop it here, or tap to choose. Daylight and a plain background work best.</small>}
        </button>
      )}
      <input
        ref={picker} type="file" accept="image/*" multiple hidden
        onChange={(event) => {
          void add([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
    </div>
  );
}

function Values({ values, onChange }: { values: string[]; onChange: (values: string[]) => void }) {
  const [text, setText] = useState('');
  const add = () => {
    const next = text.split(',').map((v) => v.trim().slice(0, 24)).filter((v) => v && !values.includes(v));
    if (next.length) onChange([...values, ...next].slice(0, 10));
    setText('');
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      add();
    } else if (event.key === 'Backspace' && !text) onChange(values.slice(0, -1));
  };
  return (
    <div className="field">
      <label htmlFor="choice">Choices</label>
      <div className="chips">
        {values.map((value) => <span key={value} className="chip">{value}<button type="button" aria-label={`Remove ${value}`} onClick={() => onChange(values.filter((v) => v !== value))}><X aria-hidden /></button></span>)}
        {values.length < 10 && <input id="choice" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKey} onBlur={add} placeholder={values.length ? 'Add another' : 'Small'} />}
      </div>
      <p className="hint">Press Enter after each one. Two to ten choices.</p>
    </div>
  );
}
