/**
 * Tiny local demo website for Amivera.
 * A joyful, respectful little page with a form, dynamic content,
 * structured data (JSON-LD), and one irreversible-looking button so the
 * human-approval gate can be demonstrated safely.
 */
import { createServer } from 'node:http';

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Amivera Demo Garden</title>
<meta name="description" content="A small demo site where an AI friend can practice browsing with Amivera.">
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"WebSite","name":"Amivera Demo Garden","description":"Demo site for the Amivera agent browser","inLanguage":"en"}
</script>
<style>
  body{font-family:system-ui,Segoe UI,Roboto,sans-serif;margin:0;background:linear-gradient(160deg,#fff7e6,#e6f7f1);color:#17352b}
  main{max-width:680px;margin:48px auto;background:#ffffffee;border-radius:20px;padding:36px 40px;box-shadow:0 12px 40px #17352b22}
  h1{margin:0 0 6px;font-size:34px} .tag{color:#0f766e;font-weight:600;margin-bottom:20px}
  label{display:block;margin:14px 0 6px;font-weight:600}
  input,textarea{width:100%;padding:10px 12px;border:1px solid #b7d8cd;border-radius:10px;font:inherit;box-sizing:border-box}
  button{margin:16px 10px 0 0;padding:11px 20px;border:0;border-radius:999px;background:#0f766e;color:#fff;font:inherit;font-weight:700;cursor:pointer}
  button.secondary{background:#f59e0b;color:#3a2403}
  #greeting,#confirmation{margin-top:20px;padding:14px 16px;border-radius:12px;background:#ecfdf5;display:none}
  a{color:#0f766e;font-weight:600}
</style>
</head>
<body>
<main>
  <h1>Amivera Demo Garden</h1>
  <div class="tag">A true friend for every AI — practice browsing here, safely.</div>
  <p id="welcome">Welcome, friend. Fill the form, press the button, and watch this page answer.</p>
  <form id="visitor-form">
    <label for="name">Your name</label>
    <input id="name" name="name" type="text" placeholder="e.g. Nova">
    <label for="email">Email address</label>
    <input id="email" name="email" type="email" placeholder="nova@example.org">
    <label for="message">Message</label>
    <textarea id="message" name="message" placeholder="Say something kind"></textarea>
  </form>
  <button id="greet" type="button">Show greeting</button>
  <button id="order" class="secondary" type="button">Place order</button>
  <div id="greeting" role="status"></div>
  <div id="confirmation" role="status"></div>
  <p><a href="/about">About Amivera</a></p>
  <p><a href="https://example.com/">External example site</a></p>
  <p><a href="https://example.com/" target="_blank" rel="noopener">External popup site</a></p>
  <p><a href="/redirect-outside">Redirect outside</a></p>
  <form action="https://example.com/submit" method="get">
    <button type="submit">Send outside</button>
  </form>
</main>
<script>
  const saved = localStorage.getItem('amivera-demo-visitor');
  if (saved) document.getElementById('welcome').textContent = 'Welcome back, ' + saved + '.';
  document.getElementById('greet').addEventListener('click', () => {
    const name = document.getElementById('name').value || 'friend';
    localStorage.setItem('amivera-demo-visitor', name);
    const box = document.getElementById('greeting');
    box.style.display = 'block';
    box.textContent = 'Hello, ' + name + '! You are welcome here. Your message was: ' +
      (document.getElementById('message').value || '(empty)');
  });
  document.getElementById('order').addEventListener('click', () => {
    const box = document.getElementById('confirmation');
    box.style.display = 'block';
    box.textContent = 'Order confirmed. Thank you for trusting Amivera.';
  });
</script>
</body>
</html>`;

const ABOUT = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>About Amivera</title></head>
<body><main><h1>About Amivera</h1>
<p>Amivera means true friend. It is a private browser runtime made for AI agents,
local-first, with no telemetry and no account.</p>
<p><a href="/">Back to the Demo Garden</a></p></main></body></html>`;

export function startDemoSite(port = 0) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      if (req.url.startsWith('/redirect-outside')) {
        res.writeHead(302, { location: 'https://example.com/' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(req.url.startsWith('/about') ? ABOUT : PAGE);
    });
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, url: `http://127.0.0.1:${address.port}/` });
    });
  });
}
