import { useQuery } from '@tanstack/react-query';
import { MessageCircle, Package, Phone, ShoppingCart, Store } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Link, Route, Router, Switch, useLocation, useSearchParams } from 'wouter';
import { get } from '../lib/api';
import { plural } from '../lib/format';
import { Empty, Loading, Problem, toast } from '../ui/kit';
import { CartPage, SavedCart } from './CartPage';
import { Checkout } from './Checkout';
import { HomePage } from './HomePage';
import { PrivacyPage, ReturnsPage } from './InfoPages';
import { MyOrders } from './MyOrders';
import { OrderPage } from './OrderPage';
import { ProductPage } from './ProductPage';
import { ShopProvider, useCart, useShop, type ShopInfo } from './data';
import { useCallLink } from './parts';

export function App() {
  const { data: shop, error, refetch } = useQuery({ queryKey: ['shop'], queryFn: () => get<ShopInfo>('/shop'), refetchInterval: 5 * 60_000 });
  if (!shop) return error ? <Problem error={error} retry={() => void refetch()} /> : <Loading />;
  return (
    <ShopProvider value={shop}>
      <Router base="/shop">
        <Frame>
          <Switch>
            <Route path="/"><HomePage /></Route>
            <Route path="/p/:slug">{({ slug }) => <ProductPage key={slug} slug={slug} />}</Route>
            <Route path="/cart"><CartPage /></Route>
            <Route path="/cart/:code">{({ code }) => <SavedCart code={code} />}</Route>
            <Route path="/checkout"><Checkout /></Route>
            <Route path="/order/:token">{({ token }) => <OrderPage key={token} token={token} />}</Route>
            <Route path="/orders"><MyOrders /></Route>
            <Route path="/privacy"><PrivacyPage /></Route>
            <Route path="/returns"><ReturnsPage /></Route>
            <Route><Empty page icon={Store} title="There is nothing here" action={<Link className="btn primary" href="/">Go to the shop</Link>}>The address may be old or have a typing mistake.</Empty></Route>
          </Switch>
        </Frame>
      </Router>
    </ShopProvider>
  );
}

// Going back returns to where you were on the page. Every other step starts at the top.
let goingBack = false;
window.addEventListener('popstate', () => {
  goingBack = true;
  setTimeout(() => (goingBack = false));
});

function Frame({ children }: { children: ReactNode }) {
  const shop = useShop();
  const [path] = useLocation();
  const main = useRef<HTMLElement>(null);
  const started = useRef(false);
  useLayoutEffect(() => {
    if (started.current && !goingBack) {
      window.scrollTo(0, 0);
      main.current!.focus({ preventScroll: true });
    }
    started.current = true;
  }, [path]);
  useOffer();
  // These pages have their own way into a chat, right where it is needed.
  const hasChat = /^\/(cart|checkout|p\/|order\/)/.test(path);
  return (
    <>
      {(shop.practice || shop.paused) && (
        <aside aria-label="Good to know">
          {shop.practice && <p className="strip practice"><span>This shop is practising. Try everything, nothing here is real yet.</span> <a href="/admin">Go to ChatShop</a></p>}
          {shop.paused && <p className="strip">We are taking a short break. You can look around, but not order.</p>}
        </aside>
      )}
      <Header />
      <main ref={main} tabIndex={-1}>{children}</main>
      <Footer />
      {shop.chat && !hasChat && (
        <aside aria-label="Contact"><a className="chat-button" href={shop.chat} target="_blank" rel="noopener"><MessageCircle aria-hidden /><span>Chat on WhatsApp</span></a></aside>
      )}
    </>
  );
}

/** A link with ?code=WELCOME10 puts the discount in the cart. */
function useOffer() {
  const [params, setParams] = useSearchParams();
  const [path] = useLocation();
  const { update } = useCart();
  const code = path.startsWith('/cart/') ? null : params.get('code');
  useEffect(() => {
    if (!code) return;
    update({ coupon: code.trim().toUpperCase() });
    toast(`Your code ${code.toUpperCase()} is ready for the checkout`);
    setParams((now) => (now.delete('code'), now), { replace: true });
  }, [code]);
}

function Header() {
  const { name } = useShop();
  const { count } = useCart();
  return (
    <header className="shop-head">
      <div className="in">
        <Link href="/" className="shop-name">{name}</Link>
        <nav aria-label="Shop">
          <Link href="/orders"><Package aria-hidden /><span>My orders</span></Link>
          <Link href="/cart" className="to-cart" aria-label={`Cart, ${plural(count, 'item')}`}><ShoppingCart aria-hidden /><span>Cart</span>{count > 0 && <b className="badge">{count}</b>}</Link>
        </nav>
      </div>
    </header>
  );
}

function Footer() {
  const shop = useShop();
  const call = useCallLink();
  const { name, about, address, email, phone, returns, legalName, grievanceOfficer, chat } = shop;
  return (
    <footer className="shop-foot">
      <div className="in">
        <section>
          <h2>{name}</h2>
          {about && <p>{about}</p>}
        </section>
        {(chat || call || email || address) && (
          <section>
            <h2>Contact</h2>
            <ul>
              {chat && <li><a href={chat} target="_blank" rel="noopener">Chat on WhatsApp</a></li>}
              {call && <li><a href={call.href}><Phone aria-hidden />Call {phone || 'us'}</a>{call.hint && <small>{call.hint}</small>}</li>}
              {email && <li><a href={`mailto:${email}`}>{email}</a></li>}
              {address && <li className="lines-text">{address}</li>}
            </ul>
          </section>
        )}
        <section>
          <h2>Good to know</h2>
          <ul>
            <li><Link href="/orders">My orders</Link></li>
            {returns && <li><Link href="/returns">Returns</Link></li>}
            <li><Link href="/privacy">Privacy</Link></li>
            {legalName && <li>Sold by {legalName}</li>}
            {grievanceOfficer && <li>Grievance officer: {grievanceOfficer}</li>}
          </ul>
        </section>
      </div>
    </footer>
  );
}
