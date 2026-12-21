// Fic Workbench service worker.
// Pages are network-first (so updates show up on the next load, with no version number to remember) and fall back to the cache when offline, slow or when the server has a problem.
// Only same-origin GET requests are handled; calls to OpenRouter / NanoGPT are never touched.
const PREFIX = "fic-workbench-", CACHE = PREFIX + "v2";
const PAGE = "index.html", ICONS = ["icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png"];
const SLOW_MS = 3000;

// A response that came through a redirect can't be used to open a page, so keep a plain copy of it.
const plain = r => r.redirected ? r.blob().then(b => new Response(b, { status: r.status, statusText: r.statusText, headers: r.headers })) : r;
const add = (c, url) => fetch(url, { cache: "reload" }).then(r => { if (!r.ok) throw new Error(url + ": " + r.status); return plain(r); }).then(r => c.put(url, r));

self.addEventListener("install", e => {
  // The page itself must be there. A missing icon or manifest shouldn't stop the app from working offline.
  e.waitUntil(caches.open(CACHE).then(c => add(c, PAGE).then(() => Promise.all(["manifest.webmanifest", ...ICONS].map(u => add(c, u).catch(() => {}))))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  // Only this app's own old caches: other sites on the same address keep theirs.
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const HOME = new URL("./", self.location.href).pathname;
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  // "/", "/index.html" and "/?anything" are all the same page, so they share one saved copy and it can't go out of date.
  const page = req.mode === "navigate" && (url.pathname === HOME || url.pathname === HOME + PAGE), key = page ? PAGE : req;
  const fromCache = () => caches.open(CACHE).then(c => c.match(key, { ignoreSearch: true }).then(r => r || (req.mode === "navigate" ? c.match(PAGE) : undefined))).catch(() => undefined);
  const store = res => { const copy = res.clone(); return caches.open(CACHE).then(c => Promise.resolve(plain(copy)).then(r => c.put(key, r))).catch(() => {}); };
  // no-cache: ask the server whether the page has changed instead of trusting the browser's own copy, which can be minutes old.
  const net = fetch(req, page ? { cache: "no-cache" } : undefined);
  // Keep going until the new version is saved, even if the old one has already been shown.
  e.waitUntil(net.then(res => res.ok ? store(res) : undefined).catch(() => {}));
  e.respondWith(new Promise(resolve => {
    const slow = setTimeout(() => fromCache().then(r => { if (r) resolve(r); }), SLOW_MS);
    net.then(res => {
      clearTimeout(slow);
      if (res.status === 404 || res.status >= 500) fromCache().then(r => resolve(r || res)); else resolve(res);
    }, () => { clearTimeout(slow); fromCache().then(r => resolve(r || Response.error())); });
  }));
});
