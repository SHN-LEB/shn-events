/* SHN LEB Events — offline support: keeps the app and product pictures on the device. */
var CACHE = 'shn-leb-events-v52';
var SHELL = ['./', 'index.html', 'config.js', 'assets/app.css', 'assets/app.js', 'assets/pos.js', 'assets/promoters.js', 'assets/pdash.js', 'assets/vendor/qrcode.js', 'assets/vendor/zxing.min.js', 'assets/whish.png',
  'assets/logo-white.png', 'assets/logo-round.png', 'assets/logo-dark.png', 'assets/icon-64.png', 'assets/icon-192.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (/script\.google(usercontent)?\.com$/.test(url.hostname)) return; // the back office: never cached
  if (/version\.json$/.test(url.pathname)) return; // the update check: always from the network

  // product pictures: from the device first, download once
  if (req.destination === 'image' || /cdn\.shopify\.com$/.test(url.hostname) || /\/cdn\/shop\//.test(url.pathname)) {
    e.respondWith(caches.open(CACHE).then(function (c) {
      return c.match(req).then(function (hit) {
        return hit || fetch(req).then(function (res) { c.put(req, res.clone()); return res; });
      });
    }));
    return;
  }

  // the app itself: newest version when online, saved copy when offline
  // (a failed or bad answer, e.g. during a site update, falls back to the saved copy of that same file;
  //  only a page load ever falls back to index.html, never a style sheet or script)
  if (url.origin === location.origin) {
    var saved = function () { return caches.match(req, { ignoreSearch: true }); };
    e.respondWith(fetch(req).then(function (res) {
      if (!res.ok) return saved().then(function (hit) { return hit || res; });
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copy); });
      return res;
    }).catch(function () {
      return saved().then(function (hit) { return hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()); });
    }));
  }
});
