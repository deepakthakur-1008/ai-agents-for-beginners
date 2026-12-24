import { readPrice, toMajor } from '../lib/money.js';
import { clean, fail, listOf, newId, notFound, oneLine, pageOf, parseJson, slugify } from '../lib/util.js';

/** Sample products are there to practise with. Real customers never see or buy them. */
export function productService({ db, now, emit, settings, publicUrl, practising }) {
  const row = (id) => db.get('SELECT * FROM products WHERE id = ?', id) ?? notFound('That product');
  const changed = () => emit('products.changed', {});

  const view = (p) => ({
    id: p.id,
    sku: p.sku,
    slug: p.slug,
    name: p.name,
    description: p.description ?? '',
    price: p.price,
    compareAt: p.compare_at,
    stock: p.stock,
    category: p.category ?? '',
    options: parseJson(p.options),
    image: p.image,
    images: parseJson(p.images, []),
    active: Boolean(p.active),
    first: p.sort < 0,
    practice: Boolean(p.demo),
  });

  function unique(column, wanted, id) {
    let value = wanted;
    for (let n = 2; db.get(`SELECT 1 FROM products WHERE ${column} = ? AND id != ?`, value, id ?? ''); n++) value = `${wanted}-${n}`;
    return value;
  }

  function readOptions(options) {
    if (!options) return null;
    const name = oneLine(options.name, 20);
    const values = [...new Set(listOf(options.values).map((v) => oneLine(v, 24)).filter(Boolean))].slice(0, 10);
    if (!values.length) return null;
    if (!name) fail('Give the choices a name, such as Size or Colour.');
    if (values.length < 2) fail('Add at least two choices, or remove them.');
    return { name, values };
  }

  function read(input, current) {
    const has = (key) => key in input;
    const name = has('name') ? oneLine(input.name, 120) : current?.name;
    if (!name) fail('Give the product a name.');
    if (!has('price') && !current) fail('Add a price.');
    const price = has('price') ? readPrice(input.price) : current.price;
    const compareAt = has('compareAt') ? (input.compareAt ? readPrice(input.compareAt, 'The old price') : null) : (current?.compare_at ?? null);
    const stock = has('stock') ? (input.stock === null || input.stock === '' ? null : Number(input.stock)) : (current?.stock ?? null);
    if (stock !== null && !(Number.isInteger(stock) && stock >= 0 && stock < 1e7)) fail('Stock must be a whole number, or empty for no limit.');
    const images = has('images') ? [input.images ?? []].flat().filter((id) => db.get('SELECT 1 FROM media WHERE id = ? AND is_public = 1', id)).slice(0, 8) : parseJson(current?.images, []);
    return {
      name,
      description: has('description') ? clean(input.description, 4000) || null : (current?.description ?? null),
      price,
      compareAt: compareAt > price ? compareAt : null,
      stock,
      category: has('category') ? oneLine(input.category, 24) || null : (current?.category ?? null),
      options: JSON.stringify(has('options') ? readOptions(input.options) : parseJson(current?.options)),
      image: images[0] ?? null,
      images: JSON.stringify(images),
      active: has('active') ? Boolean(input.active) : Boolean(current?.active ?? true),
      sort: has('first') && Boolean(input.first) !== (current?.sort < 0) ? (input.first ? -1 : 0) : (current?.sort ?? 0),
      sku: has('sku') && oneLine(input.sku, 40) ? oneLine(input.sku, 40) : current?.sku,
    };
  }

  return {
    row,
    view,
    isForSale: (product, practice) => Boolean(product?.active && (practice || !product.demo)),
    bySku: (sku) => db.get('SELECT * FROM products WHERE sku = ?', sku),
    bySlug: (slug) => db.get('SELECT * FROM products WHERE slug = ?', slug),

    list({ q = '', category = '', all = false, limit, practice = practising() } = {}) {
      const where = [all ? '1 = 1' : 'active = 1', all || practice ? '1 = 1' : 'demo = 0'];
      const params = [];
      if (q.trim()) {
        const text = `%${q.trim().replace(/[%_\\]/g, '\\$&')}%`;
        where.push("(name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR sku LIKE ? ESCAPE '\\')");
        params.push(text, text, text, text);
      }
      if (category) {
        where.push('category = ?');
        params.push(category);
      }
      return db
        .all(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY sort, created_at DESC LIMIT ?`, ...params, pageOf({ limit }, 5000, 5000).limit)
        .map(view);
    },

    categories: ({ practice = practising() } = {}) =>
      db.all(
        `SELECT category AS name, count(*) AS count FROM products WHERE active = 1 AND category IS NOT NULL ${practice ? '' : 'AND demo = 0'} GROUP BY category ORDER BY min(sort), category`,
      ),

    create(input, { demo = false, sort } = {}) {
      const id = newId('prd');
      const p = read(input);
      const slug = unique('slug', slugify(p.name));
      const sku = p.sku ? p.sku : unique('sku', slug.toUpperCase().slice(0, 30));
      if (db.get('SELECT 1 FROM products WHERE sku = ?', sku)) fail('Another product already uses that code.');
      db.run(
        `INSERT INTO products (id, sku, slug, name, description, price, compare_at, stock, category, options, image, images, active, sort, demo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, sku, slug, p.name, p.description, p.price, p.compareAt, p.stock, p.category, p.options, p.image, p.images, p.active, sort ?? p.sort, demo, now(), now(),
      );
      changed();
      return view(row(id));
    },

    update(id, input) {
      const current = row(id);
      const p = read(input, current);
      if (p.sku !== current.sku && db.get('SELECT 1 FROM products WHERE sku = ? AND id != ?', p.sku, id)) fail('Another product already uses that code.');
      db.run(
        `UPDATE products SET sku = ?, name = ?, description = ?, price = ?, compare_at = ?, stock = ?, category = ?, options = ?, image = ?,
           images = ?, active = ?, sort = ?, demo = ?, updated_at = ? WHERE id = ?`,
        p.sku, p.name, p.description, p.price, p.compareAt, p.stock, p.category, p.options, p.image, p.images, p.active, p.sort,
        // Someone who edits a sample product is making it their own.
        'name' in input ? 0 : current.demo, now(), id,
      );
      changed();
      return view(row(id));
    },

    remove(id) {
      row(id);
      db.run('DELETE FROM products WHERE id = ?', id);
      changed();
    },

    /** A file Meta's catalog can read every day, so products stay in step. */
    feed() {
      const { currency, name: brand } = settings.get('store');
      const base = publicUrl();
      const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
      const header = 'id,title,description,availability,condition,price,sale_price,link,image_link,brand,product_type';
      const lines = this.list({ practice: false }).map((p) =>
        [
          p.sku,
          p.name,
          p.description || p.name,
          p.stock === 0 ? 'out of stock' : 'in stock',
          'new',
          `${toMajor(p.compareAt ?? p.price, currency)} ${currency}`,
          p.compareAt ? `${toMajor(p.price, currency)} ${currency}` : '',
          `${base}/shop/p/${p.slug}`,
          p.image ? `${base}/media/${p.image}` : '',
          brand,
          p.category,
        ]
          .map(cell)
          .join(','),
      );
      return [header, ...lines].join('\n');
    },
  };
}
