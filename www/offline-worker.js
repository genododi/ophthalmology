const scope = self.registration.scope;
const prefix = 'ophthalmic-reader:' + scope + ':';
const cacheName = prefix + '2026-12-10-v1';
const shell = ['index.html','published-data.js','script.js','style.css','model-catalog.js','model-defaults.json',
    'ophthalmic-pulse.js','ophthalmic-pulse.css','paper-gazette.js','paper-gazette.css','community-submissions.js','firebase-storage.js',
    'mobile-iap.js','mobile-iap.css','mobile-billing-config.js','qa-generator.html','app.webmanifest',
    'icons/app-192.png','icons/app-512.png','feeds/ophthalmic-pulse.json'];
const publicAssets = new Set([...shell, 'library-index.json'].map(path => new URL(path, scope).href));

self.addEventListener('install', event => {
    event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell.map(path => new Request(new URL(path, scope), {cache:'reload'})))));
});
self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        for (const name of await caches.keys()) {
            if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
        }
        await self.clients.claim();
    })());
});
self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET' || request.headers.has('authorization')) return;
    const url = new URL(request.url);
    url.search = '';
    if (url.href === scope && request.mode === 'navigate') url.pathname += 'index.html';
    if (!publicAssets.has(url.href)) return;
    event.respondWith((async () => {
        const cache = await caches.open(cacheName);
        try {
            const response = await fetch(request);
            if (response.ok && !response.redirected) {
                await cache.put(url.href, response.clone()).catch(() => {});
                return response;
            }
            return (await cache.match(url.href)) || response;
        } catch (error) {
            const saved = await cache.match(url.href);
            if (saved) return saved;
            throw error;
        }
    })());
});
