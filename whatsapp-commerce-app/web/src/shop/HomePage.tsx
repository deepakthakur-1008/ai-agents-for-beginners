import { Search, ShoppingBag, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'wouter';
import { money, plural } from '../lib/format';
import { Button, Empty, Loading, Problem, Segmented, Select, cx } from '../ui/kit';
import { useProducts, useShop, type ShopProduct } from './data';
import { Perks, Photo, ProductCard } from './parts';

const PAGE = 48;
const MANY = 8; // With more products than this, searching and sorting start to help.
const SORTS: Record<string, (a: ShopProduct, b: ShopProduct) => number> = { low: (a, b) => a.price - b.price, high: (a, b) => b.price - a.price };

export function HomePage() {
  const { categories, name } = useShop();
  const { data: all, error, refetch } = useProducts();
  const [params, setParams] = useSearchParams();
  const [limit, setLimit] = useState(PAGE);
  const shelf = useRef<HTMLElement>(null);
  const [category, q, sort] = ['category', 'q', 'sort'].map((key) => params.get(key) ?? '') as [string, string, string];
  const change = (key: string, value: string) => {
    setLimit(PAGE);
    setParams((now) => {
      const next = new URLSearchParams(now);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: key === 'q' });
  };

  // A link to a category or a search goes straight to the products.
  const loaded = Boolean(all);
  useEffect(() => {
    document.title = name;
    if (loaded && (category || q) && !window.scrollY) shelf.current?.scrollIntoView();
  }, [loaded]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (all ?? []).filter((p) => (!category || p.category === category) && words.every((word) => `${p.name} ${p.category} ${p.description}`.toLowerCase().includes(word)));
  if (SORTS[sort]) found.sort(SORTS[sort]);
  const many = (all?.length ?? 0) > MANY;
  return (
    <>
      <Hero product={all?.find((p) => p.image && !p.soldOut) ?? all?.[0]} />
      <section className="in shelf" ref={shelf} id="products" aria-labelledby="shelf-title">
        <Perks />
        <div className="shelf-head">
          <h2 id="shelf-title">{category || (q ? 'What we found' : 'Everything we sell')}</h2>
          {many && (
            <div className="shelf-tools">
              <div className="find">
                <Search aria-hidden />
                <input type="search" value={q} onChange={(event) => change('q', event.target.value)} placeholder="Search" aria-label="Search products" />
                {q && <button type="button" onClick={() => change('q', '')} aria-label="Clear search"><X aria-hidden /></button>}
              </div>
              <Select aria-label="Order" value={sort} onChange={(event) => change('sort', event.target.value)}>
                <option value="">Our favourites first</option><option value="low">Lowest price first</option><option value="high">Highest price first</option>
              </Select>
            </div>
          )}
        </div>
        {categories.length > 1 && <Segmented label="Category" value={category} onChange={(value) => change('category', value)} options={[{ value: '', label: 'All' }, ...categories.map((c) => ({ value: c.name, label: c.name }))]} />}
        {error && !all ? <Problem error={error} retry={() => void refetch()} /> : !all ? <Loading /> : found.length ? (
          <>
            {q && <p className="muted" role="status">{plural(found.length, 'product')}</p>}
            <ul className="cards">{found.slice(0, limit).map((p, index) => <ProductCard key={p.id} product={p} first={index < 4} />)}</ul>
            {found.length > limit && <div className="more"><Button onClick={() => setLimit(limit + PAGE)}>Show more</Button></div>}
          </>
        ) : all.length ? (
          <Empty icon={Search} title="Nothing found" action={<Button onClick={() => setParams({})}>Show everything</Button>}>Try another word, or ask us. We may still have it.</Empty>
        ) : (
          <Empty icon={ShoppingBag} title="Our shelves are being filled">Please come back soon.</Empty>
        )}
      </section>
    </>
  );
}

function Hero({ product }: { product?: ShopProduct }) {
  const { name, tagline, about, chat, currency } = useShop();
  return (
    <section className={cx('hero', !product?.image && 'plain')}>
      <div className="hero-text">
        <h1>{tagline || name}</h1>
        {about && <p>{about}</p>}
        <div className="hero-buttons">
          <a className="btn hero-main" href="#products">See what we sell</a>
          {chat && <a className="btn hero-side" href={chat} target="_blank" rel="noopener">Ask us on WhatsApp</a>}
        </div>
      </div>
      {product?.image && (
        <Link href={`/p/${product.slug}`} className="hero-photo">
          <Photo id={product.image} first />
          <span className="price-tag"><span>{product.name}</span><b>{money(product.price, currency)}</b></span>
        </Link>
      )}
    </section>
  );
}
