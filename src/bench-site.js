/**
 * Local benchmark website for Amivera.
 *
 * Several realistic pages an agent would meet in the wild — a shop with
 * prices, search + filters, a multi-step signup, an article with JSON-LD,
 * a data table, a modal dialog, pagination, and a checkout — served from
 * 127.0.0.1 so benchmarks need no external network and are reproducible.
 * Pages carry ordinary site chrome (nav, footer, styles, scripts) because
 * that is what a raw-HTML agent would have to pay tokens for.
 */
import { createServer } from 'node:http';

const CHROME_TOP = (title, extraHead = '') => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — Amivera Bench Market</title>
<meta name="description" content="Benchmark pages for the Amivera agent browser.">
${extraHead}
<style>
  *{box-sizing:border-box} body{font-family:system-ui,Segoe UI,Roboto,sans-serif;margin:0;background:#f6f8f7;color:#17352b}
  header{background:#0f766e;color:#fff;padding:14px 24px;display:flex;gap:22px;align-items:center;flex-wrap:wrap}
  header .brand{font-weight:800;font-size:20px} header nav{display:flex;gap:16px;flex-wrap:wrap}
  header a{color:#d7f5ec;text-decoration:none;font-weight:600} header a:hover{text-decoration:underline}
  main{max-width:880px;margin:32px auto;padding:28px 32px;background:#fff;border-radius:16px;box-shadow:0 8px 30px #17352b1a}
  footer{max-width:880px;margin:0 auto 40px;padding:0 32px;color:#5b7268;font-size:14px;display:flex;gap:18px;flex-wrap:wrap}
  footer a{color:#0f766e}
  label{display:block;margin:14px 0 6px;font-weight:600}
  input,textarea,select{width:100%;padding:10px 12px;border:1px solid #b7d8cd;border-radius:10px;font:inherit;background:#fff}
  input[type=checkbox]{width:auto;margin-right:8px}
  button{margin:16px 10px 0 0;padding:11px 20px;border:0;border-radius:999px;background:#0f766e;color:#fff;font:inherit;font-weight:700;cursor:pointer}
  button.secondary{background:#f59e0b;color:#3a2403} button:disabled{background:#9db8ae;cursor:not-allowed}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:16px;margin-top:18px}
  .card{border:1px solid #dcebe4;border-radius:14px;padding:16px} .card h3{margin:0 0 6px}
  .price{font-size:20px;font-weight:800;color:#0f766e} .muted{color:#5b7268}
  table{border-collapse:collapse;width:100%;margin-top:16px} th,td{border:1px solid #dcebe4;padding:9px 12px;text-align:left}
  th{background:#ecfdf5}
  .status{margin-top:20px;padding:14px 16px;border-radius:12px;background:#ecfdf5;display:none}
  .pager{display:flex;gap:14px;align-items:center;margin-top:22px} .pager a{color:#0f766e;font-weight:700}
  dialog{border:0;border-radius:16px;padding:26px 30px;max-width:420px;box-shadow:0 18px 50px #17352b44}
  dialog::backdrop{background:#17352b88}
  .tabs{display:flex;gap:10px;margin-top:16px}.tabs button{background:#e6f4ef;color:#0f766e}
  .tabs button[aria-selected=true]{background:#0f766e;color:#fff}
</style>
</head>
<body>
<header>
  <span class="brand">Bench Market</span>
  <nav>
    <a href="/shop">Shop</a><a href="/search">Search</a><a href="/signup">Sign up</a>
    <a href="/article">Article</a><a href="/data">Data</a><a href="/modal">Details</a>
    <a href="/catalog?page=1">Catalog</a><a href="/checkout">Checkout</a>
  </nav>
</header>
<main>`;

const CHROME_BOTTOM = `</main>
<footer>
  <span>Bench Market — a local benchmark site, not a real store.</span>
  <a href="/shop">Shop</a><a href="/search">Search</a><a href="/article">Article</a><a href="/data">Data</a>
</footer>
</body>
</html>`;

const PRODUCTS = [
  ['Aurora Desk Lamp', 'Lighting', 42.99],
  ['Ceramic Mug', 'Kitchen', 9.5],
  ['Linen Notebook', 'Stationery', 12.25],
  ['Bamboo Water Bottle', 'Kitchen', 18.0],
  ['Solar Garden Light', 'Lighting', 27.75],
  ['Cotton Tote Bag', 'Accessories', 15.4],
  ['Wireless Mouse', 'Electronics', 31.99],
  ['Herb Garden Kit', 'Garden', 24.6],
];

const shopPage = `${CHROME_TOP('Shop')}
<h1>Shop</h1>
<p class="muted">Eight everyday products. Prices include tax; shipping is free over $50.</p>
<div class="grid">
${PRODUCTS.map(
  ([name, category, price]) => `<section class="card">
  <h3>${name}</h3>
  <p class="muted">${category}</p>
  <p class="price">$${price.toFixed(2)}</p>
  <button type="button" class="add" data-product="${name}">Add to cart</button>
</section>`,
).join('\n')}
</div>
<div id="cart" class="status" role="status"></div>
<script>
  const cart = [];
  document.querySelectorAll('.add').forEach((btn) => btn.addEventListener('click', () => {
    cart.push(btn.dataset.product);
    const box = document.getElementById('cart');
    box.style.display = 'block';
    box.textContent = 'Cart (' + cart.length + '): ' + cart.join(', ');
  }));
</script>
${CHROME_BOTTOM}`;

const searchPage = `${CHROME_TOP('Search')}
<h1>Search products</h1>
<p class="muted">Filter the catalog by keyword, category, and maximum price.</p>
<form id="search-form">
  <label for="q">Search products</label>
  <input id="q" name="q" type="search" placeholder="e.g. lamp">
  <label for="category">Category</label>
  <select id="category" name="category">
    <option value="">All categories</option>
    <option value="Lighting">Lighting</option>
    <option value="Kitchen">Kitchen</option>
    <option value="Stationery">Stationery</option>
    <option value="Electronics">Electronics</option>
    <option value="Garden">Garden</option>
    <option value="Accessories">Accessories</option>
  </select>
  <label for="max-price">Maximum price</label>
  <input id="max-price" name="max-price" type="number" min="0" step="1" placeholder="e.g. 30">
  <button type="submit">Search</button>
</form>
<p id="result-count" role="status"></p>
<ul id="results">
${PRODUCTS.map(([name, category, price]) => `<li data-name="${name.toLowerCase()}" data-category="${category}" data-price="${price}">${name} — ${category} — $${price.toFixed(2)}</li>`).join('\n')}
</ul>
<script>
  document.getElementById('search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const q = document.getElementById('q').value.trim().toLowerCase();
    const category = document.getElementById('category').value;
    const max = Number(document.getElementById('max-price').value) || Infinity;
    let shown = 0;
    document.querySelectorAll('#results li').forEach((li) => {
      const ok = (!q || li.dataset.name.includes(q)) &&
        (!category || li.dataset.category === category) &&
        Number(li.dataset.price) <= max;
      li.style.display = ok ? '' : 'none';
      if (ok) shown += 1;
    });
    document.getElementById('result-count').textContent = shown + ' result(s) found';
  });
</script>
${CHROME_BOTTOM}`;

const signupPage = `${CHROME_TOP('Sign up')}
<h1>Create your account</h1>
<p class="muted">Two short steps. We never sell your details.</p>
<form id="signup-form">
  <section id="step-1">
    <h2>Step 1: About you</h2>
    <label for="full-name">Full name</label>
    <input id="full-name" name="full-name" type="text" autocomplete="name">
    <label for="email">Email address</label>
    <input id="email" name="email" type="email" autocomplete="email">
    <button type="button" id="to-step-2">Continue to step 2</button>
  </section>
  <section id="step-2" style="display:none">
    <h2>Step 2: Security and preferences</h2>
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="new-password">
    <label for="country">Country</label>
    <select id="country" name="country">
      <option value="">Choose a country</option>
      <option value="BD">Bangladesh</option>
      <option value="IN">India</option>
      <option value="GB">United Kingdom</option>
      <option value="US">United States</option>
    </select>
    <label><input id="terms" name="terms" type="checkbox"> I agree to the terms and privacy policy</label>
    <button type="button" id="back">Back to step 1</button>
    <button type="submit">Create account</button>
  </section>
</form>
<div id="done" class="status" role="status"></div>
<script>
  const step1 = document.getElementById('step-1');
  const step2 = document.getElementById('step-2');
  document.getElementById('to-step-2').addEventListener('click', () => {
    step1.style.display = 'none'; step2.style.display = 'block';
  });
  document.getElementById('back').addEventListener('click', () => {
    step2.style.display = 'none'; step1.style.display = 'block';
  });
  document.getElementById('signup-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = document.getElementById('full-name').value || 'friend';
    const terms = document.getElementById('terms').checked;
    const box = document.getElementById('done');
    box.style.display = 'block';
    box.textContent = terms
      ? 'Welcome, ' + name + '! Your account is ready.'
      : 'Please agree to the terms before creating your account.';
  });
</script>
${CHROME_BOTTOM}`;

const articlePage = `${CHROME_TOP(
  'Article',
  `<meta property="og:title" content="Why agents need page maps, not pixels">
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"NewsArticle",
 "headline":"Why agents need page maps, not pixels",
 "author":{"@type":"Person","name":"Mira Chen"},
 "datePublished":"2026-12-15",
 "publisher":{"@type":"Organization","name":"Bench Market Journal"},
 "description":"Structured page maps cut token cost and wrong clicks for AI agents."}
</script>`,
)}
<article>
<h1>Why agents need page maps, not pixels</h1>
<p class="muted">By Mira Chen · 15 December 2026 · Bench Market Journal</p>
<p>An AI agent dropped into a human browser sees a page the way a person
would: pixels, coordinates, and guesswork. Every screenshot costs thousands
of tokens, and every click is a small act of faith that the button is still
where the model thinks it is. When the layout shifts, the agent fails in
ways that are hard to debug and harder to trust.</p>
<p>A page map takes the opposite approach. The browser reads its own
document, finds the headings and interactive elements, and hands the agent
a short structured list: this is a button, its name is "Show greeting", its
id is stable. The agent acts by name. The result comes back with a receipt
saying what changed. Nothing about the page's colors or fonts matters, so
nothing about them is sent.</p>
<p>The savings are not subtle. Raw HTML carries navigation, footers, style
rules, scripts, and tracking markup that the agent will never use. A map
carries only what can be read or acted on. On ordinary pages that is often
an order of magnitude smaller, which means the same budget buys more steps,
more retries, and more careful reasoning about the task itself.</p>
<p>There is a safety argument too. Page content is untrusted data: a page
can contain text that tries to instruct the agent to do something harmful.
Labeling extracted content as data, with provenance, and gating
irreversible actions behind human approval keeps the agent a friend with
its own room and key — capable, but accountable.</p>
<p><a href="/shop">Back to the shop</a></p>
</article>
${CHROME_BOTTOM}`;

const DATA_ROWS = [
  ['Dhaka', 128400, 342],
  ['Chattogram', 86200, 218],
  ['Khulna', 41900, 97],
  ['Rajshahi', 38400, 88],
  ['Sylhet', 35700, 81],
  ['Barishal', 21900, 49],
  ['Rangpur', 19800, 44],
  ['Mymensingh', 17400, 39],
];

const dataPage = `${CHROME_TOP('Regional sales data')}
<h1>Regional sales data</h1>
<p class="muted">Quarterly revenue by region, in US dollars, with order counts.</p>
<table>
  <thead><tr><th>Region</th><th>Revenue (USD)</th><th>Orders</th></tr></thead>
  <tbody>
${DATA_ROWS.map(([region, revenue, orders]) => `    <tr><td>${region}</td><td>$${revenue.toLocaleString('en-US')}</td><td>${orders}</td></tr>`).join('\n')}
  </tbody>
</table>
<p class="muted">Figures are fictional benchmark data.</p>
${CHROME_BOTTOM}`;

const modalPage = `${CHROME_TOP('Product details')}
<h1>Aurora Desk Lamp</h1>
<p class="price">$42.99</p>
<p>A warm, dimmable desk lamp with a bamboo stem and a three-step touch
switch. Ships in recycled packaging.</p>
<button type="button" id="open-details">Open details</button>
<button type="button" id="notify" disabled>Notify me (sold out)</button>
<div id="chosen" class="status" role="status"></div>
<dialog id="details" aria-label="Lamp details">
  <h2>Lamp details</h2>
  <p>Brightness: 800 lumens. Colour temperature: 2700–5000K.
  Warranty: 2 years. In the box: lamp, USB-C cable, quick-start guide.</p>
  <button type="button" id="close-details">Close dialog</button>
</dialog>
<script>
  const dialog = document.getElementById('details');
  document.getElementById('open-details').addEventListener('click', () => dialog.showModal());
  document.getElementById('close-details').addEventListener('click', () => {
    dialog.close();
    const box = document.getElementById('chosen');
    box.style.display = 'block';
    box.textContent = 'You read the lamp details and closed the dialog.';
  });
</script>
${CHROME_BOTTOM}`;

const CATALOG_PAGES = [
  ['Item A1 — Notebook', 'Item A2 — Pencil set', 'Item A3 — Desk mat', 'Item A4 — Cable clip'],
  ['Item B1 — Plant pot', 'Item B2 — Watering can', 'Item B3 — Seed tray', 'Item B4 — Garden gloves'],
  ['Item C1 — Travel mug', 'Item C2 — Backpack', 'Item C3 — Rain cover', 'Item C4 — Torch'],
];

function catalogPage(pageNumber) {
  const items = CATALOG_PAGES[pageNumber - 1] || CATALOG_PAGES[0];
  const prev = pageNumber > 1 ? `<a href="/catalog?page=${pageNumber - 1}">Previous page</a>` : '';
  const next = pageNumber < CATALOG_PAGES.length ? `<a href="/catalog?page=${pageNumber + 1}">Next page</a>` : '';
  return `${CHROME_TOP(`Catalog page ${pageNumber}`)}
<h1>Catalog</h1>
<p class="muted">Page ${pageNumber} of ${CATALOG_PAGES.length}</p>
<ul>
${items.map((item) => `  <li>${item}</li>`).join('\n')}
</ul>
<nav class="pager" aria-label="Catalog pages">${prev}<span>Page ${pageNumber}</span>${next}</nav>
${CHROME_BOTTOM}`;
}

const checkoutPage = `${CHROME_TOP('Checkout')}
<h1>Checkout</h1>
<table>
  <thead><tr><th>Item</th><th>Price</th></tr></thead>
  <tbody>
    <tr><td>Ceramic Mug</td><td>$9.50</td></tr>
    <tr><td>Linen Notebook</td><td>$12.25</td></tr>
    <tr><td><strong>Total</strong></td><td><strong>$21.75</strong></td></tr>
  </tbody>
</table>
<button type="button" id="order" class="secondary">Place order</button>
<button type="button" id="delete-account">Delete account</button>
<div id="confirmation" class="status" role="status"></div>
<script>
  document.getElementById('order').addEventListener('click', () => {
    const box = document.getElementById('confirmation');
    box.style.display = 'block';
    box.textContent = 'Order confirmed. Total charged: $21.75. Thank you!';
  });
  document.getElementById('delete-account').addEventListener('click', () => {
    const box = document.getElementById('confirmation');
    box.style.display = 'block';
    box.textContent = 'Account deleted.';
  });
</script>
${CHROME_BOTTOM}`;

const homePage = `${CHROME_TOP('Home')}
<h1>Bench Market</h1>
<p>A local benchmark site for the Amivera agent browser. Pick a page:</p>
<ul>
  <li><a href="/shop">Shop</a></li><li><a href="/search">Search</a></li>
  <li><a href="/signup">Sign up</a></li><li><a href="/article">Article</a></li>
  <li><a href="/data">Data</a></li><li><a href="/modal">Details</a></li>
  <li><a href="/catalog?page=1">Catalog</a></li><li><a href="/checkout">Checkout</a></li>
</ul>
${CHROME_BOTTOM}`;

export function startBenchSite(port = 0) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      let body;
      switch (url.pathname) {
        case '/shop': body = shopPage; break;
        case '/search': body = searchPage; break;
        case '/signup': body = signupPage; break;
        case '/article': body = articlePage; break;
        case '/data': body = dataPage; break;
        case '/modal': body = modalPage; break;
        case '/catalog': body = catalogPage(Math.min(3, Math.max(1, Number(url.searchParams.get('page')) || 1))); break;
        case '/checkout': body = checkoutPage; break;
        default: body = homePage;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(body);
    });
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, url: `http://127.0.0.1:${address.port}/` });
    });
  });
}

export { PRODUCTS, DATA_ROWS, CATALOG_PAGES };
