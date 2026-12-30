// dg-node's own service worker. Deliberately network-first, not cache-first: the legacy
// service worker this replaces (assets/common/history.html registered navigator.serviceWorker.
// register('/sw.js'), see /var/www/html/sw.js) cached a hardcoded file list forever under a
// cache name that was never bumped — any browser that visited while the legacy PHP site was
// live got permanently stuck on stale JS, invisible to every later fix (owner report:
// "isInstant doesn't work, every time" traced back to this). Cache-first is exactly the trap
// that caused that; this SW tries the network first and only serves a cached copy when the
// network genuinely fails (offline), caching opportunistically as it goes instead of a
// hand-maintained URL list that inevitably goes stale.
//
// The shell is now precached at install so the SPA also opens offline (including a reload of a
// pushState URL like /dn22:2.2 — see the navigate branch below). The cache name is no longer a
// hand-bumped constant: it is 'dg-shell-<build_id>', read from /offline/build-id.json, which
// build-offline.js regenerates (a content hash of the offline layer) on every build. A deploy
// therefore lands in a NEW cache and activate() retires the old one, so the "cache name nobody
// ever bumps" failure mode above cannot come back through the precache path either. When
// build-id.json is missing (fresh checkout, build not run yet) we fall back to 'dg-shell-dev'
// rather than failing install.
//
// activate() deletes EVERY cache whose name is not the current one. That one rule is what
// cleans up the legacy 'pwa-fdg-v1' cache and this file's previous 'dg-node-v1' one on
// browsers still carrying them — deliberately not special-cased by name, because a list of
// legacy names is one more thing that rots.
//
// Bump nothing here by hand — change a file the build hashes (build-offline.js HASHED_FILES)
// and the next build picks a new build_id.
var CACHE_PREFIX = 'dg-shell-';
var DEV_CACHE_NAME = 'dg-shell-dev';
var OWN_CACHE = /^(dg-shell-|pwa-fdg-|dg-node-)/;
var BUILD_ID_URL = '/offline/build-id.json';
var SHELL_URL = '/';
var MOBILE_DATA_PREFIX = '/mobile-data/';

// Windows 11 widgets of the Uposatha PWA (uposatha-calendar.webmanifest "widgets"): the worker works the data out itself with the
// astronomy library, the Uposatha core and the shared builder. Imports must be made here, at the top: a worker cannot import later.
// Only the Uposatha page's own registration does it: the page registers this same file as /sw.js?upo=1 for the scope
// /uposatha-calendar (uposatha-calendar.js). The site's worker (/sw.js, scope /) imports nothing and listens to no widget event, so
// the rest of the site pays nothing for the widgets (some 150 KB of scripts).
// A failed import (offline at the very first install) must not take the whole worker down: the widget code checks for the builder.
var UPO_WIDGETS = /[?&]upo=1(&|$)/.test(self.location.search || '');
if (UPO_WIDGETS) {
    try {
        importScripts('/assets/js/vendor/astronomy.browser.min.js', '/assets/js/uposatha-core.js', '/assets/js/uposatha-widget-data.js', '/assets/js/uposatha-widget-svg.js');
    } catch (e) {
        console.warn('[sw] widget scripts not loaded: ' + e.message);
    }
}

// URL roots whose asset URLs the server stamps with a ?v=<hash> cache-buster (sendVersionedHtml
// in dg-light.js). Precaching only knows the bare path, so offline lookups of the versioned
// form need ignoreSearch — see matchCached().
// Roots whose URLs legitimately carry a query (?v=<build> on assets, ?langs=ru,en on the TOC's
// per-book trees) and where a cached bare path is the right answer for any query.
var VERSIONED_ASSET_ROOTS = ['/assets/', '/spa/', '/nodejs/res/', '/reader/', '/settings/', '/api/toc/', '/read/', '/memo/'];

// Everything the shell needs to boot, and to run a search / open the reader, with no network.
// Some entries are GENERATED and may legitimately be absent on a fresh checkout (/offline/*,
// home-bundle.js, settings-bundle.js) — install() tolerates each URL failing on its own, so a
// missing file here never aborts the install.
var PRECACHE_URLS = [
    // The shell document itself; also the offline fallback for every navigation.
    '/',
    '/manifest.json',

    // The optional offline layer: fetch shim, data worker, sqlite-wasm vendor files.
    '/offline/app.js',
    '/offline/db-worker.js',
    '/offline/offline-status.js',
    '/offline/offline-library-settings.js',
    '/offline/core-bundle.js',
    '/offline/vendor/sqlite-wasm/index.js',
    '/offline/vendor/sqlite-wasm/sqlite3.wasm',
    '/offline/vendor/sqlite-wasm/sqlite3-opfs-async-proxy.js',
    '/assets/js/pali-script.js', // db-worker.js imports it when a text is asked in Devanagari, Thai, ...

    // The voice player: with the Pali voice downloaded to the device (voice-offline.js keeps the model in
    // IndexedDB, not in a cache this file would delete), it reads with no network - so the player itself must open
    // offline too, also right after a deploy put a fresh cache in place.
    '/read/js/voice.js',
    '/read/js/voice-offline.js',
    '/read/css/voice.css',
    // Memo: its own page (not the SPA shell), read aloud by the same player, so it opens offline too
    '/memo/', '/memo/memo.js', '/memo/memo.css', '/memo/presets.json', '/assets/js/settings.js', '/assets/js/autopali.js',
    '/assets/js/nav-component.js', '/assets/css/styles.css', '/assets/svg/copy.svg', '/assets/svg/trash-can-regular-full.svg', '/assets/sounds/gong.mp3', '/assets/sounds/tick.mp3',

    // Reader mode definitions — the reader cannot resolve a mode without this, online or off.
    '/reader/mode-table.json',
    '/reader/translator-priority.json',
    // The TOC opens a book by fetching /api/toc/book/<code>?langs=... — a route that was never cached,
    // so offline the top-level list rendered and NOTHING could be expanded (owner: "покажи оглавление
    // sn12 полностью развёрнутое"). Cached bare; the ??langs= variant is matched through the /api/toc/
    // root above.
    // The Patimokkha branches of the TOC and the two fragment endpoints they read: without these the
    // tree expanded offline and then died on 'Failed to fetch' (measured with pm2 stopped).
    '/api/patimokkha-fragment/bu', '/api/patimokkha-fragment/bi',
    '/api/toc/book/dn', '/api/toc/book/mn', '/api/toc/book/sn', '/api/toc/book/an',
    '/api/toc/book/iti', '/api/toc/book/ud', '/api/toc/book/snp', '/api/toc/book/dhp', '/api/toc/book/thag',
    '/api/toc/book/thig', '/api/toc/book/mil', '/api/toc/book/kp', '/api/toc/book/pe',
    '/api/toc/book/pli-tv-bu-pm', '/api/toc/book/pli-tv-bi-pm', '/api/toc/book/pli-tv-bu-vb',
    '/api/toc/book/pli-tv-bi-vb', '/api/toc/book/pli-tv-kd', '/api/toc/book/pli-tv-pvr',
    // The TOC's translator filter and the settings page read these generated caches; without them the
    // TOC view died on a cold offline load ('/settings/translator-catalog.json' net::ERR_FAILED).
    '/settings/translator-catalog.json',
    '/settings/lang-counts.json',
    '/settings/scripts.json',
    '/settings/demo-data.json',
    // Exposed by a REAL outage (pm2 test stopped, nginx 503 for everything): these were missing, so
    // the shell came up with i18n placeholders ({{search.label}}) and a search box that silently did
    // nothing. Kept as bare paths — the page requests them with ?v=<hash> and matchCached() retries
    // with ignoreSearch.
    '/assets/js/datatables/datatables.min.css',
    // Asked for by the reader's toolbar and the quick modal; all 200 on the server but never cached,
    // so offline the toolbar showed broken icons and quickModal.js failed to load (owner's screenshots).
    '/assets/js/quickModal.js',
    '/assets/css/paliLookup.css',   // the dictionary panel's own stylesheet — without it the panel opens unstyled/invisible
    '/assets/js/translators.json',   // the translators' names (megareader.js, toc.js): the reader shows them offline too
    '/assets/svg/clock-rotate-left.svg',
    '/assets/svg/eye.svg',
    '/assets/svg/rotate-solid-full.svg',
    '/assets/svg/open-link.svg',
    '/assets/js/paliLookup.js',
    '/nodejs/res/lang_ru.json',
    '/nodejs/res/lang_en.json',
    '/assets/i18n/lang_global_ru.json',
    '/assets/i18n/lang_global_en.json',
    // The settings page and the TOC: both are things a reader reaches for exactly when something is
    // wrong ("is the library there? what is in the canon?"), and neither was cached until visited —
    // so offline they failed with a browser error (measured: /settings/ would not open with the
    // server down). Both are small.
    '/settings/',
    '/api/toc',
    // the Uposatha PWA's start page: offline its navigation used to fall back to '/' (Dhamma.Gift's
    // home), whose router then tried to read "uposatha-calendar" as a sutta
    '/uposatha-calendar',

    // Stylesheets in the shell's <head>.
    '/assets/css/bootstrap.5.3.1.min.css',
    '/assets/css/langswitch.css',
    '/assets/css/paliLookup.css',
    '/assets/css/extrastyles.css',
    '/assets/css/table.css',
    '/nodejs/res/css/home.css',

    // Scripts in the shell's <head>.
    '/assets/js/jquery-3.7.0.min.js',
    '/assets/js/bootstrap.bundle.5.3.1.min.js',
    '/assets/js/fontawesome-local.js',
    '/assets/js/diacritics.js',
    '/assets/js/dhamma-i18n.js',
    '/assets/js/mirror-link.js',
    '/assets/js/langswitch.js',
    '/assets/js/themeswitch.js',
    '/assets/js/openDicts.js',
    '/assets/js/openFdg.js',
    '/assets/js/smoothScroll.js',
    '/assets/js/dg-page-find.js',
    '/assets/js/dg-page-find-ui.js',
    '/assets/js/dict-mode-shared.js', // settings-bundle.js and home-bundle.js below both call into it
    '/assets/js/settings-bundle.js',
    '/assets/js/home-bundle.js',

    // Loaded lazily by the shell (loadScript) when a search runs or the reader opens — without
    // these the page boots offline but search and reader come up empty.
    '/assets/js/datatables/datatables.min.js',
    '/assets/js/datatables-slim.js', // the cut the site's page loads instead (dg-fastify.js slimDataTables)
    '/assets/js/dg-jszip.js', // the Excel export's library, apart from that cut
    '/assets/css/dg-all.css', // the site's page links its head stylesheets as this one file (bundleHeadCss)
    '/assets/js/dg-main.js', // the site's page loads its main script from this file (externalizeMainScript)
    '/assets/js/search-render.js',
    '/assets/js/natural.js',
    '/assets/js/strip-html.js',
    '/assets/js/copyToClipboard.js',
    '/assets/js/linksdpr.js',
    '/assets/js/ext-links.js', // the reader's external links (linksbjt.js/linksbw.js were the reader's only)
    '/reader/refs.json', // texts by other numberings (BJT, PTS, Mv/Cv): dg-text-router.js findRef, offline too
    '/assets/js/linksru.js',
    '/assets/js/openDpr.js',
    '/assets/js/openRu.js',
    '/reader/common.js',
    '/reader/megareader.js',
    '/spa/toc.js',

    // Home-tile data fetched on first paint.
    '/nodejs/res/menu-links.json',
    '/nodejs/res/slides.json',

    // webfonts @font-face'd by the stylesheets above; without them text reflows to a fallback
    // face online-offline.
    '/assets/fonts/lato-400-latin.woff2',
    '/assets/fonts/lato-400-pali.woff2',
    '/assets/fonts/lato-400-ext.woff2',
    '/assets/fonts/lato-400-cyrillic.woff2',
    '/assets/fonts/lato-400-italic-latin.woff2',
    '/assets/fonts/lato-400-italic-pali.woff2',
    '/assets/fonts/lato-400-italic-ext.woff2',
    '/assets/fonts/lato-400-italic-cyrillic.woff2',
    '/assets/fonts/lato-600-latin.woff2',
    '/assets/fonts/lato-600-pali.woff2',
    '/assets/fonts/lato-600-ext.woff2',
    '/assets/fonts/lato-600-cyrillic.woff2',
    '/assets/fonts/lato-700-latin.woff2',
    '/assets/fonts/lato-700-pali.woff2',
    '/assets/fonts/lato-700-ext.woff2',
    '/assets/fonts/lato-700-cyrillic.woff2',
    '/assets/fonts/lato-400.woff2',
    '/assets/fonts/lato-400-italic.woff2',
    '/assets/fonts/lato-600.woff2',
    '/assets/fonts/lato-700.woff2',
    '/assets/fonts/brahmi-subset.woff2'
];
// The widgets of the Uposatha PWA: the card templates and the texts (the data is worked out in the worker).
var WIDGET_URLS = ['/assets/widgets/uposatha-strings.json', '/assets/widgets/uposatha-main.json', '/assets/widgets/uposatha-day.json',
    '/assets/widgets/uposatha-month.json', '/assets/widgets/uposatha-data.json'];
if (UPO_WIDGETS) PRECACHE_URLS = PRECACHE_URLS.concat(WIDGET_URLS);

// Memoized so install, activate and the fetch handler all agree on one name without racing
// three separate /offline/build-id.json fetches in the same worker instance.
var cacheNamePromise = null;

// build-offline.js writes {"build_id": "...", "built_at": "..."}, but accept the obvious
// sibling keys and a bare plain-text body too — a rename over there should not silently turn
// versioning off and quietly reintroduce a cache nobody bumps.
function readBuildId(text) {
    var raw = String(text || '').trim();
    if (!raw) return '';
    try {
        var data = JSON.parse(raw);
        if (data && typeof data === 'object') {
            raw = data.build_id || data.buildId || data.id || data.version || '';
        } else {
            raw = String(data);
        }
    } catch (e) {
        // Not JSON: treat the whole body as the id, unless it merely LOOKS like a JSON document
        // (starts with { or [) that failed to parse — an error page truncated into a bad cache
        // name is worse than falling back to the dev name.
        if (raw.charAt(0) === '{' || raw.charAt(0) === '[') raw = '';
    }
    // A build id is a hash or a version string; keep the cache name to a safe charset so a
    // corrupted body cannot invent a name full of spaces or slashes.
    return typeof raw === 'string' ? raw.replace(/[^A-Za-z0-9._-]/g, '').trim() : '';
}

function getCacheName() {
    if (!cacheNamePromise) {
        // cache: 'no-store' — a build id read out of the HTTP cache would version the new shell
        // under the previous build's name, which is the whole thing this scheme exists to avoid.
        cacheNamePromise = fetch(BUILD_ID_URL, { cache: 'no-store' })
            .then(function (response) {
                if (response.status >= 500) throw new Error('build id: HTTP ' + response.status); // the server is restarting
                return response.ok ? response.text() : '';
            })
            .then(function (text) {
                var id = readBuildId(text);
                return id ? CACHE_PREFIX + id : DEV_CACHE_NAME;
            })
            .catch(function (e) {
                // The network or the server failed, the id is NOT known: do not remember a wrong name (activate() would
                // delete the good cache as "not the current one"), ask again next time.
                cacheNamePromise = null;
                throw e;
            });
    }
    return cacheNamePromise;
}

// One entry at a time, six at a time, one retry each; anything still missing is named. Measured
// while chasing a real outage: a flat Promise.allSettled over ~145 URLs left the cache with 127
// entries (and /spa/toc.js among the missing, though the server answered it 200) — the same files
// cache perfectly when put from the page, so the gap is in this pass, not in the files.
function precacheAll(cache, cacheName, urls) {
    var failed = [];
    var queue = urls.slice();
    function worker() {
        var url = queue.shift();
        if (!url) return Promise.resolve();
        return cache.add(new Request(url, { cache: 'reload' }))
            .catch(function () { return cache.add(new Request(url, { cache: 'reload' })); })
            .catch(function () { failed.push(url); })
            .then(worker);
    }
    return Promise.all([worker(), worker(), worker(), worker(), worker(), worker()])
        .then(function () {
            if (failed.length) {
                console.warn('[sw] precache missed ' + failed.length + ' of ' + urls.length +
                    ' for ' + cacheName + ': ' + failed.join(', '));
            } else {
                console.log('[sw] precache complete: ' + urls.length + ' entries in ' + cacheName);
            }
            return failed;
        });
}

self.addEventListener('install', function (event) {
    event.waitUntil(
        getCacheName()
            .catch(function () { return DEV_CACHE_NAME; }) // id unknown for now: must not fail install(), activate() asks again
            .then(function (cacheName) {
                return caches.open(cacheName).then(function (cache) {
                    // allSettled + one cache.add per URL, never cache.addAll: addAll is atomic,
                    // so a single 404 (a generated file not built yet, an asset absent from this
                    // deploy) would abort the WHOLE install and leave no shell cached at all. A
                    // missing entry is recoverable through network-first; an empty cache while
                    // offline is not.
                    //
                    // cache: 'reload' bypasses the HTTP cache for the precache fetch: the
                    // server marks public/overrides assets immutable for a year, so without it
                    // a returning browser could precache yesterday's JS into today's cache.
                    // ... but NOT all at once: measured on a real outage, ~145 simultaneous cache.add
                    // calls left the cache with 127 entries — /spa/toc.js and /reader/lang_ru.json among
                    // the missing, which is exactly why /toc and a cold /dn22:2.2 died offline while the
                    // server was answering those very files with 200. Small batches, one retry each, and
                    // anything still missing is named in the log.
                    return precacheAll(cache, cacheName, PRECACHE_URLS);
                });
            })
            .then(function () {
                // Take over immediately: the point is to displace the legacy worker's stale
                // state, not to wait for every tab to close. Network-first makes an in-place
                // update safe — no page is served a cached response while online.
                // Not while the page that brought the update is still loading: Chrome then kept the old worker busy
                // until the next reload and stopped it in the middle of that very request - the reload hung (2026-12-22).
                return new Promise(function (done) { setTimeout(done, self.registration.active ? 5000 : 0); });
            })
            .then(function () {
                return self.skipWaiting();
            })
    );
});

function missingFrom(cache, urls) {
    return Promise.all(urls.map(function (url) {
        return cache.match(url, { ignoreSearch: true, ignoreVary: true });
    })).then(function (present) {
        return urls.filter(function (url, i) { return !present[i]; });
    });
}

// What the network did not give, and the widgets' files (only the ?upo=1 worker precaches them, both workers share the
// caches), come over from the previous shell cache before it is deleted.
function carryOver(cache, names) {
    return missingFrom(cache, PRECACHE_URLS.concat(WIDGET_URLS)).then(function (missing) {
        return Promise.all(missing.map(function (url) {
            return names.reduce(function (found, name) {
                return found.then(function (c) { return c || caches.match(url, { cacheName: name, ignoreVary: true }); });
            }, Promise.resolve()).then(function (c) { return c && cache.put(url, c); });
        }));
    });
}

self.addEventListener('activate', function (event) {
    event.waitUntil(
        getCacheName()
            .then(function (cacheName) {
                return caches.open(cacheName).then(function (cache) {
                    // Second pass: whatever the install pass missed gets another go here (a transient failure during
                    // install used to mean a shell file that was simply never cached — /spa/toc.js,
                    // /reader/lang_ru.json — and therefore a page that died offline).
                    return missingFrom(cache, PRECACHE_URLS).then(function (missing) {
                        if (!missing.length) return;
                        console.log('[sw] filling ' + missing.length + ' shell entries the install pass missed');
                        return precacheAll(cache, cacheName, missing);
                    }).then(function () { return caches.keys(); }).then(function (names) {
                        // Of this worker's own caches, the legacy 'pwa-fdg-v1' and 'dg-node-v1' included, only the
                        // current one stays. The others of this origin are the Dictionary's (/dict/: 'ddg-pwa-…' and the
                        // downloaded 'ddg-dict'): every site update used to delete them.
                        var old = names.filter(function (name) { return name !== cacheName && OWN_CACHE.test(name); });
                        return carryOver(cache, old.filter(function (name) { return name.indexOf(CACHE_PREFIX) === 0; }))
                            .then(function () { return Promise.all(old.map(function (name) { return caches.delete(name); })); });
                    });
                });
            })
            // Build id unknown or storage failed: every cache stays as it is, the next worker cleans up.
            .catch(function (e) { console.warn('[sw] activate: old caches kept: ' + e.message); })
            .then(function () {
                return self.clients.claim();
            })
    );
});

// Fallback for a failed network fetch: exact URL first (so a query string is honoured whenever
// that exact response was cached opportunistically). Only if that misses AND the path is a
// versioned static asset do we retry with ignoreSearch — the shell HTML carries ?v=<hash> on
// its asset URLs while precache knows only the bare paths, so without this every script and
// stylesheet would fail offline. Never do this for /search or /api: a query string there
// selects the response, and ignoring it would serve another query's cached data as if it were
// this one's.
// An offline (or 5xx) navigation: the page itself when it was precached (/settings/,
// /uposatha-calendar — ignoreSearch for ?app=1 and the like), else the SPA shell.
function offlinePage(request) {
    return caches.match(request, { ignoreSearch: true, ignoreVary: true }).then(function (c) { return c || caches.match(SHELL_URL, { ignoreVary: true }); });
}

// Texts read before stay readable offline, but only the latest MAX_TEXTS of them (oldest go first:
// keys() is in insertion order). ponytail: counts entries, not bytes; one text is 10-300 KB.
var MAX_TEXTS = 200;
function trimTexts(cache) {
    return cache.keys().then(function (keys) {
        var texts = keys.filter(function (k) { return new URL(k.url).pathname.indexOf('/api/text/') === 0; });
        return Promise.all(texts.slice(0, Math.max(0, texts.length - MAX_TEXTS)).map(function (k) { return cache.delete(k); }));
    });
}

// ignoreVary: the server answers "Vary: Origin" (CORS), and a page's fetch() carries an Origin the precache's own
// requests did not - every fetch()ed file missed offline (the reader's text, mode-table.json: Cakkhu 2026-11-18).
// Only same-origin GETs get here, so the Origin never changes what the answer is.
function matchCached(request, url) {
    return caches.match(request, { ignoreVary: true }).then(function (cached) {
        if (cached) return cached;
        for (var i = 0; i < VERSIONED_ASSET_ROOTS.length; i++) {
            if (url.pathname.indexOf(VERSIONED_ASSET_ROOTS[i]) === 0) {
                return caches.match(request, { ignoreSearch: true, ignoreVary: true });
            }
        }
        return undefined;
    });
}

self.addEventListener('fetch', function (event) {
    var request = event.request;

    // Non-GET (the offline DB download's range probes, form posts) must reach the network
    // untouched — Cache Storage only speaks GET.
    if (request.method !== 'GET') return;

    var url;
    try {
        url = new URL(request.url);
    } catch (e) {
        return;
    }

    // The data URL of the Uposatha widgets answers with the data worked out right now (the static file is the placeholder for a browser without this worker).
    if (url.origin === self.location.origin && url.pathname === WIDGET_DATA_PATH && self.UposathaWidgetData) {
        event.respondWith(
            widgetModel().then(function (model) { return new Response(JSON.stringify(model), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }); })
                .catch(function () { return caches.match(request, { ignoreVary: true }).then(function (c) { return c || fetch(request); }); }) // the precached placeholder
        );
        return;
    }

    // Non-same-origin: never intercept. Third-party responses (the Aksharamukha converter
    // script) are not ours to cache, and an opaque one cached here would be an unusable blob.
    if (url.origin !== self.location.origin) return;

    // /mobile-data/ is the ~170 MB offline database download. Caching it in Cache Storage is
    // both wrong (it is not a shell asset) and enormous; the offline layer streams it into OPFS
    // itself and does not want a second copy.
    if (url.pathname.indexOf(MOBILE_DATA_PREFIX) === 0) return;

    // /dict/ is the Dictionary, another site under this origin with its own worker (scope /dict/). Offline,
    // without that worker, the navigate branch below answered /dict/... with Dhamma.Gift's shell, which
    // then searched for the word "dict".
    if (url.pathname === '/dict' || url.pathname.indexOf('/dict/') === 0) return;
    // /docs/ and /ru/docs/ (the Help site) have no offline copy: the shell answered them offline and searched for
    // the page's slug ("multitool", dg-node#70). The browser's own offline page is the honest answer.
    if (/^\/(ru\/)?docs(\/|$)/.test(url.pathname)) return;

    // Range requests are partial responses (the resumable database download). Caching one
    // would store a chunk as if it were the complete file and later serve that chunk as the
    // whole response.
    if (request.headers.get('range')) return;

    // Navigations stay network-first, but when the network fails answer with the precached
    // shell instead of letting the error through: offline, /dn22:2.2 has no server to return
    // search/index.html, and the SPA router needs that HTML to resolve the URL client-side.
    if (request.mode === 'navigate') {
        event.respondWith(
            fetch(request)
                .then(function (response) {
                    // A 5xx is the app being down, not a page worth showing: with the server stopped,
                    // nginx answers 502 and the reader saw that page instead of the cached shell —
                    // the fetch only *rejects* when the connection itself fails (airplane mode,
                    // DevTools offline), which is why this looked like it worked.
                    if (response.status >= 500) return offlinePage(request).then(function (c) { return c || response; });
                    return response;
                })
                .catch(function (e) {
                    return offlinePage(request).then(function (c) { if (c) return c; throw e; });
                })
        );
        return;
    }

    event.respondWith(
        fetch(request)
            .then(function (response) {
                // Same reasoning as navigations: a 5xx means the app is down, so serve what we have
                // cached (if anything) instead of the proxy's error page.
                if (response.status >= 500) {
                    // matchCached(), not caches.match(): the page asks for '/assets/js/search-render.js?v=<hash>'
                    // and the precache holds the bare path — without ignoreSearch the 503 came straight
                    // through, which is exactly what a real outage looked like (pm2 stopped).
                    return matchCached(request, url).then(function (c) { if (c) return c; throw new Error('HTTP ' + response.status); });
                }
                // Only cache real, same-origin, successful responses — an opaque/cross-origin
                // or error response cached here would just serve that error offline forever.
                // Search results are not kept: one wide query is up to 10 MB per /search/enrich chunk, a
                // stale result list is no use offline, and the cache grew by tens of MB per search.
                if (response.ok && response.type === 'basic' && !/^\/search(\/enrich)?$/.test(url.pathname)) {
                    var copy = response.clone();
                    getCacheName()
                        .then(function (cacheName) {
                            return caches.open(cacheName).then(function (cache) {
                                return cache.put(request, copy).then(function () {
                                    if (url.pathname.indexOf('/api/text/') === 0) return trimTexts(cache);
                                });
                            });
                        })
                        .catch(function () {
                            // Caching is best-effort: a quota or clone failure must not break
                            // the response the page is waiting for.
                        });
                }
                return response;
            })
            .catch(function (e) {
                // A miss here used to resolve to undefined, and respondWith(undefined) is a TypeError in
                // the page — "Failed to convert value to 'Response'" (owner's console: quickModal.js and
                // settings-bundle.js during an outage, with a spinner that never stopped). A missing
                // cache entry has to look like a failed request, which is what it is.
                return matchCached(request, url).then(function (c) { if (c) return c; throw e; });
            })
    );
});

// A tap on the daily notification (home.js shows it through this worker on Android): its text opens in a window
// of the site already open, or in a new one. Same origin only.
self.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var url;
    try {
        url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
    } catch (e) {
        return;
    }
    if (url.origin !== self.location.origin) return;
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
        var open = cs.filter(function (c) { return !/^\/(dict|uposatha-calendar)(\/|$)/.test(new URL(c.url).pathname); })[0]; // other apps of this origin
        if (!open) return self.clients.openWindow(url.href);
        // focus() first: it needs the tap itself; navigate() refuses a window this worker does not control
        return open.focus().then(function (c) { return c.navigate(url.href); }).catch(function () { return self.clients.openWindow(url.href); });
    }));
});

// ---------------------------------------------------------------------------------------
// PWA widgets for the Windows 11 Widgets Board (Microsoft Edge "PWA-driven widgets").
// The widgets are declared in /uposatha-calendar.webmanifest (member "widgets"); each has an Adaptive Card template
// (/assets/widgets/uposatha-*.json) and the board gets the data from this worker: widgets.updateByTag(tag, {template, data}).
// The data is the view-model of UposathaWidgetData.card() (ru/en strings picked by the language the page saved).
// A worker has no localStorage: the page mirrors place / time zone / language / counting into IndexedDB
// (db dg-uposatha, store kv, key widget) from uposatha-calendar.js.
// ---------------------------------------------------------------------------------------
var WIDGET_DATA_PATH = '/assets/widgets/uposatha-data.json';
var WIDGET_STRINGS_URL = '/assets/widgets/uposatha-strings.json';
var WIDGET_TAG_PREFIX = 'uposatha-';
var WIDGET_TABS = { 'open-main': 'home', 'open-day': 'parts', 'open-month': 'cal' }; // verb of the card's tap -> tab of the page

function widgetSettings() {
    return new Promise(function (resolve) {
        try {
            var rq = indexedDB.open('dg-uposatha', 1);
            rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
            rq.onerror = function () { resolve(null); };
            rq.onsuccess = function () {
                var db = rq.result, get = db.transaction('kv', 'readonly').objectStore('kv').get('widget');
                get.onsuccess = function () { db.close(); resolve(get.result || null); };
                get.onerror = function () { db.close(); resolve(null); };
            };
        } catch (e) { resolve(null); }
    });
}

// Network first, the cached copy when the network fails; what was fetched is kept (the same cache as the shell).
function widgetFetch(url, asJson) {
    return fetch(url).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var copy = r.clone();
        getCacheName().then(function (n) { return caches.open(n); }).then(function (c) { return c.put(url, copy); }).catch(function () { /* best effort */ });
        return asJson ? r.json() : r.text();
    }).catch(function (e) {
        return caches.match(url, { ignoreVary: true }).then(function (c) { if (!c) throw e; return asJson ? c.json() : c.text(); });
    });
}

// The view-model every template binds to, for the settings the page saved (a page never opened: the defaults of the worker's own locale).
function widgetModel() {
    var WD = self.UposathaWidgetData;
    if (!WD || !self.Astronomy || !self.UposathaCore) return Promise.reject(new Error('widget scripts missing'));
    return Promise.all([widgetSettings(), widgetFetch(WIDGET_STRINGS_URL, true)]).then(function (r) {
        var c = r[0] || { lang: String(self.navigator && self.navigator.language || 'en').slice(0, 2) === 'ru' ? 'ru' : 'en', tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', loc: null, su: true, lite: true, showKala: true, south: false, noon: 'sun', twi: 'sun' };
        var raw = WD.build({ A: self.Astronomy, C: self.UposathaCore, tz: c.tz, loc: c.loc, lang: c.lang, su: c.su, lite: c.lite, showKala: c.showKala, south: c.south, noon: c.noon, twi: c.twi });
        return WD.card(raw, r[1], Date.now());
    });
}

// Draws one widget (all its instances): the template as text, the data as text. If the data cannot be worked out, the static placeholder.
function renderWidget(widget, model) {
    var def = widget.definition;
    return widgetFetch(def.msAcTemplate, false).then(function (template) {
        // The card is one picture of the widget in the app's own look (uposatha-widget-svg.js), for every size and theme the board may
        // ask for: the template picks one by $host.widgetSize and $host.hostTheme. The texts stay in the data for the picture's altText.
        var kind = String(def.tag).slice(WIDGET_TAG_PREFIX.length);
        var data = model && self.UposathaWidgetSvg
            ? Promise.resolve(JSON.stringify(Object.assign({}, model, { img: self.UposathaWidgetSvg.images(kind, model) })))
            : widgetFetch(def.data, false);
        return data.then(function (d) { return self.widgets.updateByTag(def.tag, { template: template, data: d }); });
    });
}

function updateWidgets(list) {
    if (!self.widgets) return Promise.resolve();
    return (list ? Promise.resolve(list) : self.widgets.matchAll({ installed: true })).then(function (widgets) {
        widgets = widgets.filter(function (w) { return w.definition && String(w.definition.tag).indexOf(WIDGET_TAG_PREFIX) === 0; });
        if (!widgets.length) return;
        return widgetModel().catch(function (e) { console.warn('[sw] widget data: ' + e.message); return null; })
            .then(function (model) { return Promise.all(widgets.map(function (w) { return renderWidget(w, model); })); });
    }).catch(function (e) { console.warn('[sw] widgets not updated: ' + e.message); });
}

if (UPO_WIDGETS) {
    self.addEventListener('widgetinstall', function (event) {
        var w = event.widget;
        event.waitUntil((w && w.definition && w.definition.update
            ? self.registration.periodicSync.getTags().then(function (tags) {
                // one periodic sync per widget tag, however many instances there are
                return tags.indexOf(w.definition.tag) === -1 ? self.registration.periodicSync.register(w.definition.tag, { minInterval: w.definition.update * 1000 }) : null;
            }).catch(function () { /* no periodic sync (permission or browser): the widget is drawn on install, resume and settings change */ })
            : Promise.resolve()
        ).then(function () { return updateWidgets([w]); }));
    });

    self.addEventListener('widgetuninstall', function (event) {
        var w = event.widget;
        // the last instance of the widget is gone: its periodic sync goes too
        if (w && w.definition && w.definition.update && (!w.instances || w.instances.length <= 1)) {
            event.waitUntil(self.registration.periodicSync.unregister(w.definition.tag).catch(function () { /* nothing registered */ }));
        }
    });

    self.addEventListener('widgetresume', function (event) {
        event.waitUntil(updateWidgets(event.widget ? [event.widget] : null));
    });

    self.addEventListener('periodicsync', function (event) {
        if (String(event.tag).indexOf(WIDGET_TAG_PREFIX) !== 0 || !self.widgets) return;
        event.waitUntil(self.widgets.getByTag(event.tag).then(function (w) { return w ? updateWidgets([w]) : null; }));
    });

    // A tap on a card is an Action.Execute with a verb (open-main / open-day / open-month): the page opens on that tab.
    self.addEventListener('widgetclick', function (event) {
        var tab = WIDGET_TABS[event.action];
        if (!tab) return;
        var url = '/uposatha-calendar?app=1&source=widget&tab=' + tab;
        event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
            var open = cs.filter(function (c) { return new URL(c.url).pathname === '/uposatha-calendar'; })[0];
            return open && open.navigate ? open.navigate(url).then(function (c) { return c && c.focus(); }).catch(function () { return self.clients.openWindow(url); }) : self.clients.openWindow(url);
        }));
    });

    // The page changed a setting the widgets show (its mirror in IndexedDB is already written): redraw now.
    self.addEventListener('message', function (event) {
        if (event.data && event.data.type === 'upo-widgets-refresh') event.waitUntil(updateWidgets());
    });

    // A new worker: widgets installed earlier would stay empty or stale until the next sync.
    self.addEventListener('activate', function (event) {
        event.waitUntil(updateWidgets());
    });
}
