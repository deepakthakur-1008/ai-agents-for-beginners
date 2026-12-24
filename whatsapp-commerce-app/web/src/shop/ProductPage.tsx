import { ArrowLeft, Check, MessageCircle, ShoppingCart } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ApiError, post } from '../lib/api';
import { Button, Empty, Loading, Problem, cx, useAction } from '../ui/kit';
import { useCart, useProduct, useShop } from './data';
import { Perks, Photo, Price, ProductCard, Stepper, openChat, useTitle } from './parts';

export function ProductPage({ slug }: { slug: string }) {
  const shop = useShop();
  const [, go] = useLocation();
  const { add, items } = useCart();
  const { data: product, error, refetch } = useProduct(slug);
  const [picture, setPicture] = useState(0);
  const [option, setOption] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [missing, setMissing] = useState(false);
  useTitle(product?.name);

  const item = () => {
    const ready = !product!.options || Boolean(option);
    setMissing(!ready);
    return ready ? { productId: product!.id, option, quantity } : null;
  };
  const buy = () => {
    const wanted = item();
    if (!wanted) return;
    add(wanted);
    setQuantity(1);
  };
  const [askInChat, asking] = useAction(async () => {
    const wanted = item();
    if (!wanted) return;
    const { chat } = await post<{ chat: string | null }>('/shop/cart', { items: [wanted] });
    if (chat) openChat(chat);
  });

  if (error && !product) {
    return error instanceof ApiError && error.status === 404
      ? <div className="in"><Empty page icon={ShoppingCart} title="This product is no longer for sale" action={<Link className="btn primary" href="/">See what else we have</Link>} /></div>
      : <div className="in"><Problem error={error} retry={() => void refetch()} /></div>;
  }
  if (!product) return <Loading />;
  const { name, price, compareAt, description, images, options, soldOut, left, category, chat, related } = product;
  const photos = images.length ? images : [product.image];
  const inCart = items.reduce((sum, other) => sum + (other.productId === product.id ? other.quantity : 0), 0);
  return (
    <div className="in">
      <button type="button" className="text-button back" onClick={() => go(category ? `/?category=${encodeURIComponent(category)}` : '/')}><ArrowLeft aria-hidden />{category || 'All products'}</button>
      <article className="product">
        <div className="gallery">
          <div className="gallery-main"><Photo id={photos[picture] ?? null} name={name} alt={name} first /></div>
          {photos.length > 1 && (
            <ul>
              {photos.map((id, index) => (
                <li key={id}><button type="button" aria-label={`Photo ${index + 1} of ${photos.length}`} aria-pressed={index === picture} onClick={() => setPicture(index)}><Photo id={id} /></button></li>
              ))}
            </ul>
          )}
        </div>
        <div className="product-text">
          <h1>{name}</h1>
          <Price price={price} compareAt={compareAt} />
          {options && (
            <fieldset className={cx('choices', missing && 'missing')}>
              <legend>{options.name}{missing && <span className="problem"> Please choose one</span>}</legend>
              {options.values.map((value) => (
                <label key={value}><input type="radio" name="option" checked={option === value} onChange={() => (setOption(value), setMissing(false))} /><span>{value}</span></label>
              ))}
            </fieldset>
          )}
          {left && <p className="few">Only {left} left</p>}
          {soldOut ? (
            <div className="sold-out-note">
              <p><b>Sold out for now.</b> {chat && 'Send us a message, and we will tell you when it is back.'}</p>
              {chat && <a className="btn primary" href={chat} target="_blank" rel="noopener"><MessageCircle aria-hidden /><span>Ask on WhatsApp</span></a>}
            </div>
          ) : !shop.paused && (
            <div className="buy">
              <Stepper quantity={quantity} max={left ?? 99} onChange={setQuantity} label="How many" />
              <Button kind="primary" icon={ShoppingCart} onClick={buy}>Add to cart</Button>
              {shop.chat && <Button icon={MessageCircle} busy={asking} onClick={askInChat}>Order on WhatsApp</Button>}
            </div>
          )}
          {inCart > 0 && !shop.paused && <p className="in-cart"><Check aria-hidden />{inCart} in your cart. <Link href="/cart">Go to the cart</Link></p>}
          {description && <p className="description">{description}</p>}
          <Perks />
          {shop.returns && <details className="more-about"><summary>Returns</summary><p>{shop.returns}</p></details>}
          {chat && !soldOut && <a className="quiet-link" href={chat} target="_blank" rel="noopener">Ask a question about this</a>}
        </div>
      </article>
      {related.length > 0 && (
        <section className="related">
          <h2>{category ? `More from ${category}` : 'You may also like'}</h2>
          <ul className="cards">{related.map((p) => <ProductCard key={p.id} product={p} />)}</ul>
        </section>
      )}
    </div>
  );
}
