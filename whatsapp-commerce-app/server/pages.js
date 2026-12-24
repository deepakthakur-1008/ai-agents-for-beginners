import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brandStyle, textOn } from '../core/lib/color.js';
import { toMajor } from '../core/lib/money.js';
import { clip } from '../core/lib/util.js';

const readable = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const TITLES = { '/shop/privacy': 'Privacy', '/shop/returns': 'Returns' };
const SHOP_PAGES = /^\/shop(\/(p\/[^/]+|cart(\/[^/]+)?|checkout|orders|order\/[^/]+|privacy|returns))?$/;

/** Store pages carry their title, picture and price in the page itself, so WhatsApp, Google and others can show a preview. */
export function createPages(core, distDir) {
  const template = (name) => readFileSync(join(distDir, `${name}.html`), 'utf8');

  function shopHead(asked) {
    const path = asked.replace(/\/+$/, '');
    const store = core.settings.get('store');
    const base = core.publicUrl();
    const slug = path.match(/^\/shop\/p\/([^/]+)$/)?.[1];
    const row = slug && core.products.bySlug(readable(slug));
    const product = core.products.isForSale(row, core.practising()) ? core.products.view(row) : null;
    // Search engines should not find a shop that is still practising.
    const hidden = core.practising() || /^\/shop\/(order|orders|cart|checkout)/.test(path);
    const about = product?.name ?? TITLES[path];
    const title = about ? `${about} | ${store.name}` : store.tagline ? `${store.name} | ${store.tagline}` : store.name;
    const description = clip(product?.description || store.about || store.tagline || store.name, 160);
    const image = product?.image ?? core.products.list({ limit: 1 })[0]?.image;
    const tags = [
      `<title>${escape(title)}</title>`,
      `<meta name="description" content="${escape(description)}">`,
      `<meta name="theme-color" content="${escape(store.color)}">`,
      `<style>${brandStyle(store.color)}</style>`,
      hidden
        ? '<meta name="robots" content="noindex">'
        : [
            `<link rel="canonical" href="${escape(base + path)}">`,
            `<meta property="og:title" content="${escape(product?.name ?? store.name)}">`,
            `<meta property="og:description" content="${escape(description)}">`,
            `<meta property="og:type" content="${product ? 'product' : 'website'}">`,
            `<meta property="og:url" content="${escape(base + path)}">`,
            image ? `<meta property="og:image" content="${escape(`${base}/media/${image}`)}">` : '',
          ].join('\n    '),
    ];
    if (product) {
      const data = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: product.name,
        description: product.description || product.name,
        sku: product.sku,
        ...(product.image && { image: `${base}/media/${product.image}` }),
        offers: {
          '@type': 'Offer',
          price: toMajor(product.price, store.currency),
          priceCurrency: store.currency,
          availability: `https://schema.org/${product.stock === 0 ? 'OutOfStock' : 'InStock'}`,
          url: base + path,
        },
      };
      tags.push(`<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`);
    }
    return { head: tags.join('\n    '), missing: Boolean(slug && !product) || !SHOP_PAGES.test(path) };
  }

  return {
    shop(path) {
      const { head, missing } = shopHead(path);
      return { html: template('shop').replace(/<title>.*?<\/title>/s, () => head), status: missing ? 404 : 200 };
    },
    plain: (name) => template(name),

    sitemap() {
      const base = core.publicUrl();
      const urls = [`${base}/shop`, ...core.products.list().map((p) => `${base}/shop/p/${p.slug}`)];
      return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${escape(u)}</loc></url>`).join('\n')}\n</urlset>`;
    },

    /** A chat button for a website the shop already has: one line to paste, no other code needed. */
    widget() {
      const store = core.settings.get('store');
      // Without a phone number there is nobody to chat with, so the button opens the shop.
      const link = new URL(core.chatLink() ?? '/shop', core.publicUrl()).href;
      const config = { link, color: store.color, ink: textOn(store.color) };
      return `(${widgetCode.toString()})(${JSON.stringify(config).replace(/</g, '\\u003c')});`;
    },
  };
}

/* global document */
function widgetCode(config) {
  const script = document.currentScript;
  const text = (script && script.dataset.text) || 'Hi, I have a question.';
  const label = (script && script.dataset.label) || 'Chat with us';
  const link = document.createElement('a');
  link.href = `${config.link}?text=${encodeURIComponent(text)}`;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = label;
  link.setAttribute('aria-label', `${label} on WhatsApp`);
  const side = script && script.dataset.side === 'left' ? 'left' : 'right';
  link.style.cssText = `position:fixed;bottom:20px;${side}:20px;z-index:2147483000;padding:14px 20px;border-radius:999px;background:${config.color};color:${config.ink};font:600 15px/1.2 system-ui,sans-serif;text-decoration:none;box-shadow:0 6px 20px rgba(0,0,0,.22)`;
  document.body.appendChild(link);
}
