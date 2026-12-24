import { MessageCircle, ShoppingCart } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useLocation, useSearchParams } from 'wouter';
import { ApiError, get } from '../lib/api';
import { money } from '../lib/format';
import { Button, Empty, Loading, Pending, toastError, useAction } from '../ui/kit';
import { saveCart, useCart, useQuote, useShop, type Item } from './data';
import { CartLines, CouponBox, Notes, Sums, openChat, useTitle } from './parts';

/** Links in messages lead to a saved cart. It replaces the one in this browser. */
export function SavedCart({ code }: { code: string }) {
  const { update } = useCart();
  const [, go] = useLocation();
  const [params] = useSearchParams();
  useEffect(() => {
    get<{ code: string; coupon: string | null; items: Item[] }>(`/shop/cart/${encodeURIComponent(code)}`)
      .then(({ items, coupon, ...saved }) => update({ code: saved.code, items, coupon: params.get('code')?.toUpperCase() ?? coupon ?? '', attempt: undefined }))
      .catch((error) => toastError(error instanceof ApiError && error.status === 404 ? new Error('That cart is no longer saved. You may have ordered it already.') : error))
      .finally(() => go('/cart', { replace: true }));
  }, [code]);
  return <Loading label="Getting your cart" />;
}

export function CartPage() {
  const shop = useShop();
  const { quote, query, notes, cart } = useQuote();
  useTitle('Cart');
  const [toChat, opening] = useAction(async () => {
    const { chat } = await saveCart(cart);
    if (chat) openChat(chat);
  });
  if (!cart.count) {
    return (
      <div className="in">
        <Notes list={notes} />
        <Empty page icon={ShoppingCart} title="Your cart is empty" action={<Link className="btn primary" href="/">See what we sell</Link>} />
      </div>
    );
  }
  if (!quote) return <div className="in"><Pending of={query} /></div>;
  const missing = shop.freeShippingOver && quote.shipping ? shop.freeShippingOver - quote.subtotal : 0;
  return (
    <div className="in">
      <h1 className="page-title">Your cart</h1>
      <div className="two">
        <div>
          <Notes list={notes} />
          <CartLines quote={quote} />
        </div>
        <aside className="bill">
          {missing > 0 && <p className="nudge">Add {money(missing, shop.currency)} more and delivery is free.</p>}
          <Sums of={quote} coupon={quote.coupon?.code} />
          <CouponBox quote={quote} />
          {shop.paused ? <p className="muted">We are taking a short break, so you cannot order right now. Your cart stays here.</p> : (
            <div className="stacked">
              <Link className="btn primary big" href="/checkout">Checkout</Link>
              {shop.chat && <Button icon={MessageCircle} busy={opening} onClick={toChat}>Order on WhatsApp instead</Button>}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
