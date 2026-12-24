// Offline data shim for the WEBSITE. Ported from dg-app-full/src/app.js, which does the same job
// inside the Android/iOS app — see docs/OFFLINE_PWA_PLAN.md ("Два офлайна", Stage 1).
//
// What it does: intercepts the handful of fetch() calls that need data and answers them from a
// local SQLite copy in OPFS. What answers them is NOT a second implementation of the site's API:
// it is dg-node's own core/search-core.js, bundled by build-offline.js and running in
// db-worker.js over a slice of the same dg.db the server queries. test/core-parity.mjs and the
// end-to-end browser test diff its answers against the server's.
//
// Five deliberate differences from the app's copy — each one is a site constraint, not taste:
//
//  1. Opt-in, and nothing else. The shim is installed unconditionally (it has to be: it is the
//     first script on the page, and by the time anyone knows whether a database exists, requests
//     may already be in flight), but until a database is actually OPEN it forwards everything to
//     the server unchanged. No probe, no download, no question, no interception: a reader who has
//     never pressed "Download now" gets exactly the site that existed before this file.
//  2. No `await ready` on data routes. In the app every data route waits for the 170MB download,
//     because the app must work offline by definition. Here the first download must not freeze
//     search: while it runs, the gate above keeps every request on the server.
//  3. Same origin. The app forwards "this needs the network" to https://dhamma.gift, since its own
//     origin (https://localhost) has no server behind it. On the site the reader IS on the server,
//     so needing the network just means the original request, unmodified.
//  4. One owner per origin. The OPFS SAH pool is single-writer: a second tab installing the same
//     VFS fights the first over the same file handles. Web Locks elect a single owning tab; every
//     other tab simply stays server-backed (and says so in the console). This also means there is
//     no stale-second-tab problem to solve after an update — the non-owning tabs never opened the
//     old database in the first place.
//  5. Script conversion: `?script=` for the main Pali scripts (pali-script.js — Devanagari, Thai,
//     Sinhala, Khmer, Burmese, ...) is converted locally by the worker; any other script and
//     /api/transliterate (script -> IAST) still go to the server.

(function () {
    'use strict';

    var platform = (window.dgPlatform && typeof window.dgPlatform === 'object') ? window.dgPlatform : {
        name: 'browser',
        distBase: window.DG_DIST_BASE || '/mobile-data',
        // Native builds only (see dg-app-full's platform.js). onlineBase: prefix for "needs the
        // internet" requests when the page's own origin has no server behind it (the app's
        // https://localhost) — the site keeps it empty and asks its own origin as before.
        // mapStatic(p): rewrite an API URL the app serves as a bundled static file
        // (/api/toc* -> build-time snapshots, /api/patimokkha-fragment -> /reader/...); the
        // site has a real server behind every path and keeps it null.
        onlineBase: '',
        mapStatic: null,
        askConsent: function () { return Promise.resolve(true); },
    };
    var DIST_BASE = platform.distBase || window.DG_DIST_BASE || '/mobile-data';
    // The iOS app only (dg-app-full's platform.js): SQL runs natively on a shared dg.db, and the
    // worker takes its native branch when this rides along with an op.
    var NATIVE_SQL = platform.nativeSql || null;
    // Selectable packs: the reader's choice (pack ids besides the main one), written by the settings dialog
    // (offline-library-settings.js). Absent until the reader chooses: the worker then takes the published defaults,
    // or the whole database where no packs are published.
    // On the site; off in the apps until the owner releases packs there (2026-10-29: the site first, the apps' native
    // download later, not in the next store builds). window.DG_OFFLINE_PACKS = true or a test's DG_PACKS_BASE turns them
    // on anywhere. Nothing changes until mobile-data publishes packs-manifest.json; packs on a device open either way.
    var IN_APP = /^(https?|capacitor):\/\/localhost$/.test(location.origin) && !!window.Capacitor;
    var PACKS_KEY = 'dg.offline.packs';
    var PACKS_BASE = window.DG_PACKS_BASE || null;
    // iOS's native SQL path (DgSharedLibrary) takes packs only where its shell says it can (DG_NATIVE_PACKS: it downloads
    // and opens them natively, owner 2026-11-07); an older iOS shell opens the one library it downloads, no packs (a test build
    // with DG_PACKS_BASE skipped that download and was left with nothing).
    // DG_OFFLINE_PACKS = false: the single library even where packs are published (the apps' parity check on it).
    var PACKS_ON = (!NATIVE_SQL || !!window.DG_NATIVE_PACKS) && window.DG_OFFLINE_PACKS !== false && (window.DG_OFFLINE_PACKS === true || !!PACKS_BASE || !IN_APP);
    // A first download nobody picked packs for (the app's first-run sheet, the page's announcement): the Mahāsaṅgīti and the
    // translation in the interface language - the Pali alone left the reader without any translation offline (2026-11-01).
    // An update never takes these: with no selection it keeps the packs on disk.
    function firstPacks(kind) {
        if (kind === 'update' || packsChoice()) return null;
        var ui = 'en';
        try { ui = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru' ? 'ru' : 'en'; } catch (e) { /* private mode */ }
        return ['tr-' + ui];
    }
    function packsChoice() {
        try { var v = JSON.parse(localStorage.getItem(PACKS_KEY) || 'null'); return Array.isArray(v) ? v : null; }
        catch (e) { return null; }
    }
    function workerOpts(extra) {
        var opts = { distBase: DIST_BASE };
        if (NATIVE_SQL) opts.nativeSql = NATIVE_SQL;
        if (PACKS_ON) {
            opts.packsOn = true;
            var packs = packsChoice();
            if (packs) opts.packs = packs;
            if (PACKS_BASE) opts.packsBase = PACKS_BASE;
            if (PACKS_FILE_BASE) opts.packsFileBase = PACKS_FILE_BASE;
        }
        return Object.assign(opts, extra || {});
    }

    // The languages the published slice is cut with (build-app-db.js --langs=ru,en). Anything else
    // the language picker offers exists on the corpus but not in this copy, and there is no
    // offline alternative for it — that request goes to the server or fails honestly.
    var OFFLINE_LANGS = ['ru', 'en'];

    // Written by this file, read by settings' "Offline library" row (offline-library-settings.js,
    // a separate page and a separate JS realm: it cannot see the worker or OPFS, so localStorage
    // is the shared channel). The two intent keys are the settings page's way of asking this page
    // to do the download, since only this page owns the worker.
    var STATE_KEY = 'dg.offline.state';
    var WANT_DATA_KEY = 'dg.offline.wantData';   // "I pressed Download now" (first download)
    var WANT_UPDATE_KEY = 'dg.offline.wantUpdate'; // "I pressed Update / Re-download"
    var LOCK_NAME = 'dg-offline-db';

    var worker = null;
    var nextCallId = 1;
    var pending = new Map();
    var downloadInFlight = false;   // pagehide must not cut a transfer short
    var freshWorkerRetry = false;   // one retry per page, see refuseOfStorage()
    var probeDone = null;           // the startup probe, awaited by the fetch gate (see installFetchShim)
    var probeSettled = false;
    // The gate. False until a database is open in THIS tab; every data route checks it first.
    var local = false;
    var ownsLibrary = false;

    // This site inside a frame of this site - the results page's quote preview (openFdg.js): the page around it holds
    // the library, and a frame that tries to win its lock waits out every retry (6 x 400 ms) with its data requests
    // held by the gate below - the preview's reader took ~2 s longer to boot for that alone (2026-11-04). The frame
    // takes no part: it never probes, its data goes to the server, and offline to the tab that owns the library.
    var inOwnFrame = (function () { try { return window.self !== window.top && window.parent.location.origin === location.origin; } catch (e) { return false; } })();

    var resolveReady, rejectReady;
    var ready = new Promise(function (resolve, reject) { resolveReady = resolve; rejectReady = reject; });
    window.dgOfflineLibrary = ready;
    ready.catch(function () {}); // an unobserved rejection must stay quiet; uploaders await it

    function log() {
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[dg-offline]');
        console.log.apply(console, args);
    }

    // OPFS exists only in a secure context (HTTPS, or localhost, which browsers treat as one). The
    // shim itself is harmless without it — it simply never activates — but a download the reader
    // asked for has to say so, instead of dying inside the worker with "Missing required OPFS APIs".
    function opfsAvailable() {
        return !!window.isSecureContext && !!navigator.storage &&
               typeof navigator.storage.getDirectory === 'function';
    }

    // A reader-visible sentence, through the site's own toast (settings-bundle.js). Guarded because
    // this file also runs in builds that do not have it.
    function notify(text) {
        if (typeof window.showBubbleNotification === 'function') window.showBubbleNotification(text, 6000, 'info');
    }

    // What the reader is told when the offline library fails: one short sentence in their language
    // saying what to do — never a raw exception ("Failed to execute 'createSyncAccessHandle' on
    // 'FileSystemFileHandle'…" told nobody anything). Callers log the technical text to the console.
    // offline-status.js uses the same wording through window.dgOfflineErrorText.
    function offlineErrorText(e) {
        var msg = String((e && e.message) || e || '');
        var ru = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru';
        var t = function (r, en) { return ru ? r : en; };
        if (/declined/.test(msg)) return t('Скачивание отложено — повторите в Настройках', 'Download postponed — retry from Settings');
        if (/cancelled/.test(msg)) return t('Загрузка отменена', 'Download cancelled');
        if (/busy|Access Handle|createSyncAccessHandle|NoModificationAllowed/i.test(msg)) {
            return t('Библиотека занята другой вкладкой. Закройте её и повторите', 'The library is busy in another tab. Close it and try again');
        }
        // A private (incognito) window keeps site data in memory: the storage probe fails there (db-worker.js roomIsReal),
        // or the quota is tiny (under ~300 MB, Chrome's private-window ceiling). A larger quota that is still too small is
        // a phone short of space (Chrome gives a share of the free disk), said as such below. Said plainly (owner).
        var quota = /quota (\d+)MB/.exec(msg);
        if (/private window/.test(msg) || (quota && Number(quota[1]) < 300)) {
            return t('В режиме инкогнито офлайн-библиотека не работает — откройте обычное окно',
                     'The offline library does not work in a private (incognito) window — open a normal window');
        }
        var space = /about (\d+)MB[\s\S]*allows (-?\d+)MB/.exec(msg);
        if (space) {
            var free = Math.max(0, Number(space[2]));
            return t('Не хватает места: нужно ' + space[1] + ' МБ, свободно ' + free + ' МБ',
                     'Not enough space: ' + space[1] + ' MB needed, ' + free + ' MB free');
        }
        if (/not enough storage|out of space|QuotaExceeded/i.test(msg)) return t('Не хватает места в браузере', 'Not enough browser storage');
        if (/HTTPS/i.test(msg)) return t('Офлайн-библиотека работает только по HTTPS', 'The offline library needs HTTPS');
        if (/schema|update the app/i.test(msg)) return t('Нужна новая версия приложения', 'Update the app first');
        if (/damaged|unusable|incomplete|unpack|could not be read back/i.test(msg)) {
            return t('Файл пришёл повреждённым. Повторите загрузку', 'The file arrived damaged. Try again');
        }
        if (/stalled|HTTP \d|Failed to fetch|NetworkError|dropped|timed out|network/i.test(msg)) {
            return t('Нет связи с сервером. Повторите — загрузка продолжится с того же места', 'No connection. Try again — the download resumes where it stopped');
        }
        return t('Не удалось скачать библиотеку. Повторите позже', 'Could not download the library. Try again later');
    }
    window.dgOfflineErrorText = offlineErrorText;

    // Only ONE tab can hold the OPFS pool (see acquireOwnership), so a download asked for in another
    // tab cannot be done here — it has to be handed to the tab that owns it. Doing nothing at all
    // was the old behaviour and the worst option: the click was consumed, the key stayed in
    // localStorage, the reader saw no progress and no reason, and NO request ever left the browser.
    var channel = (typeof BroadcastChannel === 'function') ? new BroadcastChannel('dg-offline') : null;
    var deferredRequest = null;   // asked for before this page knew whether it owns the pool
    var probePending = true;      // true until acquireOwnership() has answered
    var releaseOwnership = null;  // resolves the Web Lock callback, see yieldLibrary()
    var lastReleaseAsk = 0;       // throttles takeover requests (one every few seconds, not a loop)
    // "In use" means the reader is looking at THIS window/tab. visibilityState alone is not enough: a
    // background WINDOW (two windows side by side, an installed app next to a browser tab) keeps
    // reporting 'visible', so a visible-but-unfocused owner refused to hand over and the window the
    // reader was actually using stayed server-backed (owner's desktop Opera).
    var windowFocused = document.hasFocus();
    // A tab that cannot have the OPFS pool (another document holds the exclusive handles) answers its
    // data requests through the tab that does — the pool is a single-writer resource, but the READING
    // is not: the owner has the database open and can answer in a few milliseconds over the channel.
    var relayRequests = new Map();
    var relayUsed = false;
    var LIBRARY_KEY = 'dg.offline.libraryExists';
    // Set once the reader has agreed to a download, cleared when a library is installed or deleted:
    // the only way this page knows an unfinished transfer is waiting without starting the worker.
    var STARTED_KEY = 'dg.offline.downloadStarted';
    if (channel) {
        channel.onmessage = function (event) {
            var msg = event.data || {};
            // Progress made by the tab that owns the pool, replayed here as a local event so the
            // reader who pressed the button in THIS tab sees the same bar (offline-status.js listens
            // for dg:dl-progress on window).
            if (msg.type === 'progress') {
                window.dispatchEvent(new CustomEvent('dg:dl-progress', { detail: msg.detail }));
                return;
            }
            if (msg.type === 'error') {
                notify(offlineErrorText(msg.message));
                return;
            }
            // Serve another tab's data request from THIS tab's open database. Nothing is written and
            // nothing is locked, so this works no matter which window the reader is looking at.
            if (msg.type === 'data-request') {
                // the route without its query: "/search?q=…" is the search route (it was ignored, so no search ever relayed)
                if (!local || !isDataRoute(String(msg.path || '').split('?')[0])) return;
                log('answering another tab:', msg.path);
                // window.fetch, not shimFetch: that one lives inside installFetchShim() and is out of scope here - the
                // ReferenceError left every relayed request unanswered (the second tab got nothing offline, 2026-11-01).
                // In this tab it goes straight to the library (gate() -> shimFetch while local).
                Promise.resolve().then(function () { return window.fetch(msg.path, { method: msg.method || 'GET' }); }).then(function (res) {
                    return res.text().then(function (body) { return { status: res.status, body: body }; });
                }).then(function (out) {
                    channel.postMessage({ type: 'data-response', id: msg.id, status: out.status, body: out.body });
                }).catch(function (e) {
                    channel.postMessage({ type: 'data-response', id: msg.id, error: String((e && e.message) || e) });
                });
                return;
            }
            if (msg.type === 'data-response') {
                var deliver = relayRequests.get(msg.id);
                if (deliver) { relayRequests.delete(msg.id); deliver(msg); }
                return;
            }

            // Another tab needs the pool and is in front of the reader: give it up if this page is
            // hidden and idle (a visible page keeps it — the reader is looking at that one).
            if (msg.type === 'release-request') {
                if (yieldLibrary()) {
                    log('handed the offline library over to the tab in front');
                    if (channel) channel.postMessage({ type: 'released' });
                }
                return;
            }
            if (msg.type === 'released') {
                log('the other tab released the offline library — taking it over');
                lastReleaseAsk = 0;
                // A few tries a second apart: the owner has just terminated its worker, and the
                // browser can take a moment to actually drop the exclusive handles. One attempt that
                // landed a fraction too early left the tab server-backed for good.
                var tries = 0;
                var take = function () {
                    tries++;
                    // Fresh worker per attempt: a failed pool install leaves that worker's SQLite VFS
                    // half-registered ("removeVfs() failed with no recovery strategy"), so retrying
                    // inside it can never succeed — the retry has to start from a clean wasm state.
                    dropWorker();
                    probe().then(function () {
                        if (!local && tries < 4) setTimeout(take, 1200);
                        else if (local) log('took the offline library over');
                    }, function (e) {
                        log('takeover attempt ' + tries + ' failed:', (e && e.message) || e);
                        if (tries < 4) setTimeout(take, 1200);
                    });
                };
                setTimeout(take, 300);
                return;
            }
            if (msg.type !== 'download') return;
            var kind = msg.kind === 'update' ? 'update' : 'open';
            if (probePending) { deferredRequest = kind; return; } // this tab's own probe may not have finished yet
            if (!ownsLibrary) return; // the tab that owns the pool received the same broadcast
            log('another tab asked for the offline library — downloading here');
            download(kind).catch(function (e) {
                log('download asked for by another tab failed:', e && e.message);
                if (channel) channel.postMessage({ type: 'error', message: e && e.message });
            });
        };
    }

    // The settings SHEET asks for the download by message instead of navigating its own frame (see
    // offline-library-settings.js): it is an iframe ON this page, so navigating it would load a
    // second copy of the home page — and a second downloader — inside the sheet while the sheet
    // still covered the first. This page is already running, so the transfer starts here: no reload,
    // no navigation, one progress card, and the sheet is collapsed by search/js/home.js on the same
    // message.
    window.addEventListener('message', function (event) {
        if (event.origin !== location.origin) return;
        var data = event.data || {};
        // Delete the library at the reader's request from the settings sheet.
        if (data.dgOfflineDeleteRequest) {
            var ru = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru';
            window.dgDeleteOfflineData().then(function (result) {
                local = false;
                try { localStorage.removeItem(LIBRARY_KEY); } catch (e) { /* ignore */ }
                rememberState({ present: false, build_id: null, update: null, local: false, reason: 'none' });
                notify(ru ? 'Офлайн-библиотека удалена' : 'Offline library deleted');
                log('library deleted at request:', (result && result.deleted) || 0, 'files');
            }).catch(function (e) {
                notify(ru ? 'Не удалось удалить библиотеку' : 'Could not delete the library');
                log('delete failed:', (e && e.message) || e);
            });
            return;
        }
        if (!data.dgOfflineDownloadRequest) return;
        var kind = data.dgOfflineDownloadRequest === 'update' ? 'update' : 'open';
        if (data.agreed) agreedNow();
        if (probePending) { deferredRequest = kind; return; }
        requestDownload(kind);
    });

    // "Start it on this page if we can, otherwise hand it to whoever can."
    function requestDownload(kind) {
        // one transfer at a time: the link and the address both offering it started download() twice (f3-ultra's review)
        if (downloadInFlight) { log('a download is already running'); return; }
        // Before this page knows whether it owns the pool (the previous page's lock may still be held for a moment): wait
        // for the verdict, as the message path does, instead of telling the reader another tab has it.
        if (probePending) { deferredRequest = kind; return; }
        // The frame also writes the intent keys before messaging (that is how a standalone settings
        // page asks). This message is the real request, so consume them — otherwise the next page
        // load would act on a click that has already been served.
        readIntent(WANT_DATA_KEY);
        readIntent(WANT_UPDATE_KEY);
        if (!opfsAvailable()) {
            notify(offlineErrorText('HTTPS'));
            return;
        }
        if (ownsLibrary) {
            download(kind).catch(function (e) {
                log('download failed:', (e && e.message) || e);
                notify(offlineErrorText(e));
            });
            return;
        }
        if (!askOwningTab(kind)) notify(offlineErrorText('busy'));
    }

    // Anything on the page can start the download with a plain link — the obvious use is a home-page
    // announcement (configs/search/announcements.json), e.g.
    //   <a href="#offline-download">Скачать офлайн-библиотеку</a>
    // Delegated, so it also works for markup rendered later (the announcement appears a couple of
    // seconds after load) and for anything added in the future without touching this file again.
    document.addEventListener('click', function (event) {
        var el = event.target && event.target.closest
            ? event.target.closest('a[href="#offline-download"], [data-dg-offline-download]') : null;
        if (!el) return;
        event.preventDefault();
        var asked = el.getAttribute('data-dg-offline-download');
        if (asked === 'update') { requestDownload('update'); return; }
        // Packs published: the link opens the picker in Settings (offline-library-settings.js opens its dialog on this
        // flag) instead of downloading the default packs unasked.
        offerDownload();
    });
    // The same from an address: /#offline-download (a link in a message, the owner trying the sheet on test).
    if (location.hash === '#offline-download') {
        var fromHash = function () { history.replaceState(history.state, '', location.pathname + location.search); offerDownload(); };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fromHash); else fromHash();
    }
    // Packs published: the first-launch sheet with them (offline-status.js: what downloads by default, "Add ›" unfolds the
    // rest - owner 2026-11-01), as the app asks; its Download is the consent. Else the single library, as before.
    var offering = false;
    function offerDownload() {
        if (offering || downloadInFlight) return;   // the link and the address together opened two sheets (f3-ultra)
        offering = true;
        packsPublished().then(function (yes) {
            if (!yes) { requestDownload('open'); return; }
            // A library already here: what to add or remove is Settings' picker, not the first-download sheet - its
            // Download would only reopen what is on disk (f3-ultra's review 2026-11-01).
            var st = null;
            try { st = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); } catch (e) { /* none */ }
            if (st && st.present) {
                try { localStorage.setItem(OPEN_PACKS_KEY, '1'); } catch (e) { /* private mode: the row is still there */ }
                if (window.DgHome && typeof window.DgHome.openSettingsSheet === 'function') window.DgHome.openSettingsSheet();
                else location.href = (window.DgTextRouter && window.DgTextRouter.settingsUrl) ? window.DgTextRouter.settingsUrl() : '/settings/';
                return;
            }
            return fetch((PACKS_BASE || DIST_BASE) + '/packs-manifest.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (m) {
                var main = (m.packs || []).filter(function (p) { return p.main; }).map(function (p) { return p.id; });
                var chosen = packsChoice() || firstPacks('open') || [];
                return new Promise(function (resolve) {
                    window.dispatchEvent(new CustomEvent('dg:need-consent', { detail: { packs: m.packs, selected: main.concat(chosen), resolve: resolve } }));
                });
            }).then(function (ok) { if (ok) { agreedNow(); requestDownload('open'); } });
        }).catch(function (e) { log('offering the download failed:', (e && e.message) || e); })
          .then(function () { offering = false; });
    }
    var OPEN_PACKS_KEY = 'dg.offline.openPacks';
    var PACK_LANGS_KEY = 'dg.offline.packLangs';
    function packsPublished() {
        if (!PACKS_ON) return Promise.resolve(false);
        return fetch((PACKS_BASE || DIST_BASE) + '/packs-manifest.json', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (m) {
                if (!(m && Array.isArray(m.packs))) return false;
                // Which languages each translation pack carries (tr-small: many), kept for offlineLangs() offline.
                var langs = {};
                m.packs.forEach(function (p) { if (p.kind === 'translation') langs[p.id] = p.langs || (p.lang ? [p.lang] : []); });
                try { localStorage.setItem(PACK_LANGS_KEY, JSON.stringify(langs)); } catch (e) { /* private mode */ }
                return true;
            })
            .catch(function () { return false; });
    }
    // Only where a library exists: a plain visit to the site makes no offline request (ultra's review).
    try { if (PACKS_ON && localStorage.getItem(LIBRARY_KEY) === '1') packsPublished(); } catch (e) { /* private mode */ }

    // The translation languages on this device. The single library is the ru+en slice; with packs, the languages of the
    // translation packs held - only the Mahāsaṅgīti downloaded, a ru text came from the device without its Russian, online
    // too (2026-11-01: the reader showed the Pali alone).
    function offlineLangs() {
        var st = null, map = {};
        try { st = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); map = JSON.parse(localStorage.getItem(PACK_LANGS_KEY) || '{}') || {}; } catch (e) { /* none */ }
        if (!st || !Array.isArray(st.packs)) return OFFLINE_LANGS;
        var out = [];
        st.packs.forEach(function (id) {
            var l = map[id] || (/^tr-([a-z]{2,3})$/.test(id) ? [id.slice(3)] : []);
            l.forEach(function (x) { if (out.indexOf(x) === -1) out.push(x); });
        });
        return out;
    }

    // The same thing for code that would rather call it directly (the settings page cannot — it is a
    // separate realm — but anything on this page can).
    window.dgStartOfflineDownload = function (kind, agreed) {
        if (agreed) agreedNow();
        requestDownload(kind === 'update' ? 'update' : 'open');
    };
    // "Download" pressed in the packs picker, which shows what and how much: that is the consent, the sheet is not asked
    // again (the app's first launch opens the picker itself and would only reopen it - owner 2026-11-01: choose at the
    // first download).
    function agreedNow() { try { localStorage.setItem(STARTED_KEY, '1'); } catch (e) { /* private mode */ } }

    // The card's ×. The worker drops the partial download with it (see the abort op), so a later
    // visit has nothing to resume — which is the point when the download was started by mistake or
    // is running on mobile data.
    // A platform that transfers the archive itself (the Android/iOS app: dgPlatform.prepareArchive) is told too: the worker
    // is not the one downloading then, and without this the native transfer finished and the cancelled library was imported.
    var cancels = 0;
    // One line for everything this site downloads: the library waits for a voice on the way, a voice for the library
    // (read/js/voice-offline.js takes the same lock; in every tab, first come first served).
    var leaveLine = null;
    function inLine(job) {
        if (!navigator.locks || typeof AbortController !== 'function') return job();
        var ctl = new AbortController();
        leaveLine = function () { ctl.abort(); };
        var tell = function () {   // not its turn yet: the card says why nothing moves
            window.dispatchEvent(new CustomEvent('dg:dl-progress', { detail: { loaded: 0, total: 0, phase: 'download', done: false,
                titleRu: 'Библиотека — в очереди, после голоса', titleEn: 'The library is queued, after the voice' } }));
        };
        var told = setTimeout(tell, 500);
        return navigator.locks.request('dg-download', { signal: ctl.signal }, function () {
            clearTimeout(told);
            leaveLine = null;
            // the apps' downloader has a line of its own, and the voices are in it already
            try { if (platform.preparePacks && /"vid"/.test((localStorage.getItem('dg_voice_queue') || '').replace(/{[^}]*"err"[^}]*}/g, ''))) tell(); } catch (e) { /* no storage */ }
            return job();
        }).catch(function (e) {
            clearTimeout(told);
            throw ctl.signal.aborted ? Object.assign(new Error('download cancelled'), { cancelled: true }) : e;
        });
    }
    window.dgCancelOfflineDownload = function () {
        cancels++;
        if (leaveLine) leaveLine();
        if (platform.cancelArchive) {
            try { Promise.resolve(platform.cancelArchive()).catch(function () { /* the worker's abort below still runs */ }); } catch (e) { /* same */ }
        }
        return call('abort', {}).then(function () {
            // A cancelled download must not start again by itself on the next visit.
            try { localStorage.removeItem(STARTED_KEY); } catch (e) { /* private mode */ }
            // An update cancelled: the installed library stays open and in use (it was switched off until a reload)
            if (!local) rememberState({ present: false, build_id: null, update: null });
            var ru = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru';
            notify(ru ? 'Загрузка отменена' : 'Download cancelled');
            return true;
        }).catch(function (e) {
            log('cancel failed:', e && e.message);
            return false;
        });
    };

    // Let go of the pool so another tab can own it: the worker holds the exclusive OPFS handles, so
    // terminating it is what actually releases them (same reasoning as the pagehide handler), and the
    // Web Lock has to be released too or the next tab cannot even try.
    function yieldLibrary() {
        if (!local || downloadInFlight) return false;
        if (windowFocused && document.visibilityState === 'visible') {
            log('not handing over: this window is the one being used');
            return false; // in use right now
        }
        log('yielding the offline library to another tab');
        local = false;
        dropWorker();
        if (releaseOwnership) { try { releaseOwnership(); } catch (e) { /* already released */ } releaseOwnership = null; }
        return true;
    }

    // The tab the reader is actually looking at asks for the pool once; a hidden owner hands it over.
    function requestTakeover() {
        if (inOwnFrame || local || downloadInFlight || probePending || !channel) return;   // a preview frame never takes it over
        // Only the window being used takes the library over.
        if (!windowFocused && document.visibilityState === 'visible' && document.hasFocus && !document.hasFocus()) return;
        // Throttled, not one-shot: the holder may still have been busy (or downloading) the first
        // time, and a second tab that keeps being looked at deserves another try.
        if (Date.now() - lastReleaseAsk < 3000) return;
        lastReleaseAsk = Date.now();
        log('asking the other tab to hand the offline library over');
        channel.postMessage({ type: 'release-request' });
    }

    // Returns false when there is no way to hand it over, so the caller can say so instead.
    function askOwningTab(kind) {
        if (!channel) return false;
        channel.postMessage({ type: 'download', kind: kind });
        var ru = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru';
        notify(ru
            ? 'Загрузка идёт в другой вкладке этой страницы — прогресс и результат там. Когда закончится, обновите эту вкладку.'
            : 'The download is running in another tab of this site — progress is there. Reload this tab when it finishes.');
        return true;
    }

    // ---------------------------------------------------------------------------------------
    // Worker plumbing
    // ---------------------------------------------------------------------------------------

    function startWorker() {
        // A module worker: @sqlite.org/sqlite-wasm ships ESM only, and the core bundle is emitted
        // as a module for the same reason. Same directory as this file, so the worker's own
        // relative imports (./core-bundle.js, ./vendor/sqlite-wasm/index.js) resolve.
        var w = new Worker('/offline/db-worker.js', { type: 'module' });
        w.onmessage = function (event) {
            var msg = event.data || {};
            if (msg.type === 'progress') {
                if (msg.retrying) log('stalled, retrying (attempt ' + msg.retrying + ')');
                var detail = {
                    name: msg.pack || 'dg-mobile.db', step: msg.index || 1, totalSteps: msg.count || 1,
                    loaded: msg.loaded, total: msg.total, phase: msg.phase || 'download',
                    done: !!msg.done,
                    reason: msg.retrying ? 'stalled, retrying (attempt ' + msg.retrying + ')' : null,
                    resumed: msg.resumed,
                };
                window.dispatchEvent(new CustomEvent('dg:dl-progress', { detail: detail }));
                // Same event to the other tabs of this origin, which cannot run the download
                // themselves but can show its progress (see the channel handler above).
                if (channel) channel.postMessage({ type: 'progress', detail: detail });
                return;
            }
            if (msg.type === 'downloading') return;
            // The background integrity check found the freshly installed library unusable (the
            // storage layer ran out mid-transfer and left holes — see db-worker.js's checkCheap /
            // scheduleFullCheck). Better to read from the server than from a broken database.
            if (msg.type === 'library-invalid') {
                local = false;
                try { localStorage.removeItem(LIBRARY_KEY); } catch (e) { /* private mode */ }   // the worker has dropped the file
                rememberState({ present: false, build_id: null, update: null });
                // A native shell can be showing this transfer in the status bar (the app's
                // DgProgress notification) — tell it the download is over, unsuccessfully.
                window.dispatchEvent(new CustomEvent('dg:offline-invalid'));
                var ruInvalid = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru';
                notify(ruInvalid
                    ? 'Скачанная библиотека повреждена — попробуйте скачать заново'
                    : 'The downloaded library is corrupted — please download it again');
                return;
            }
            var entry = pending.get(msg.id);
            if (!entry) return;
            pending.delete(msg.id);
            if (msg.ok) entry.resolve(msg.result); else entry.reject(new Error(msg.error));
        };
        w.onerror = function (e) {
            // A worker that fails to start (a bad import, a missing wasm) would otherwise leave
            // every caller hanging forever — on screen that is a frozen page, not an error.
            var err = new Error('offline data worker failed: ' + (e.message || 'unknown'));
            pending.forEach(function (entry) { entry.reject(err); });
            pending.clear();
        };
        return w;
    }

    function call(op, args) {
        if (!worker) worker = startWorker();
        return new Promise(function (resolve, reject) {
            var id = nextCallId++;
            pending.set(id, { resolve: resolve, reject: reject });
            worker.postMessage({ id: id, op: op, args: args });
        });
    }

    // Only one tab may hold the OPFS SAH pool (see the header, point 4). The winning tab keeps
    // the lock until it goes away — releasing it while still holding the file handles open is
    // exactly the collision this prevents.
    function acquireOwnership() {
        if (!navigator.locks || typeof navigator.locks.request !== 'function') {
            return Promise.resolve(true); // no Web Locks: no election possible, proceed
        }
        // Web Locks are NOT reentrant: asking again while this page already holds it reports "taken"
        // and the page concludes it is not the owner — of its own lock, with a single tab open
        // (owner's desktop, one tab, "used by another tab or the app"). A page that already owns it
        // owns it.
        if (releaseOwnership) return Promise.resolve(true);
        function attempt(triesLeft) {
            return new Promise(function (resolve) {
                navigator.locks.request(LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, function (lock) {
                        if (!lock) { resolve(false); return undefined; }
                    resolve(true);
                    return new Promise(function (release) {
                        releaseOwnership = release;   // so a visible tab can take over (yieldLibrary)
                        window.addEventListener('pagehide', function () { release(); }, { once: true });
                    });
                }).catch(function () { resolve(true); });
            }).then(function (got) {
                if (got) return true;
                // A lock held by the page we were just reloaded from (or restored from the back/forward
                // cache) is released a moment AFTER the new document starts: without this retry the new
                // page elected itself out, stayed server-backed, and offline simply did not work while
                // settings happily said "Downloaded" (owner's phone; also caught by test-offline-resume).
                if (triesLeft <= 0) return false;
                return new Promise(function (r) { setTimeout(r, 400); }).then(function () { return attempt(triesLeft - 1); });
            });
        }
        return attempt(6);
    }

    // ---------------------------------------------------------------------------------------
    // State shared with the settings page
    // ---------------------------------------------------------------------------------------

    function readIntent(key) {
        var value = null;
        try {
            value = localStorage.getItem(key);
            if (value !== null) localStorage.removeItem(key);
        } catch (e) { /* private mode — no intent, nothing breaks */ }
        return value === '1';
    }

    function rememberState(patch) {
        try {
            var previous = JSON.parse(localStorage.getItem(STATE_KEY) || '{}');
            var next = {};
            Object.keys(previous).forEach(function (k) { next[k] = previous[k]; });
            Object.keys(patch).forEach(function (k) { next[k] = patch[k]; });
            next.at = Date.now();
            localStorage.setItem(STATE_KEY, JSON.stringify(next));
            // the storage event reaches other pages only; Settings running this layer itself redraws on this one
            window.dispatchEvent(new CustomEvent('dg:offline-state', { detail: next }));
        } catch (e) { /* quota/private mode — the settings row degrades to "unknown" */ }
    }

    // ---------------------------------------------------------------------------------------
    // Download / open / update
    // ---------------------------------------------------------------------------------------

    var resumedMissing = false;
    function markLocal(opened) {
        local = true;
        // Packs the reader chose that this device does not hold yet (a first download stopped half-way: one pack missing on
        // the server, the app killed between two packs): the agreed transfer is not finished - it goes on, once per page,
        // instead of the half being taken for the whole (f3-ultra's review 2026-11-01).
        var chosen = PACKS_ON ? (packsChoice() || []) : [];
        var held = (opened && opened.packs) || [];
        var missing = chosen.filter(function (id) { return held.indexOf(id) === -1; });
        try { localStorage.setItem(LIBRARY_KEY, '1'); if (!missing.length) localStorage.removeItem(STARTED_KEY); } catch (e) { /* private mode */ }
        if (missing.length && !resumedMissing && navigator.onLine !== false) {
            var agreed = false;
            try { agreed = localStorage.getItem(STARTED_KEY) === '1'; } catch (e) { /* private mode */ }
            if (agreed) {
                resumedMissing = true;
                // only packs the server still publishes: an id gone or renamed in the manifest is never "held", and kept
                // the transfer going on every page load (f3-ultra's review 2026-11-02) - it leaves the choice instead
                fetch((PACKS_BASE || DIST_BASE) + '/packs-manifest.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (m) {
                    if (!(m && Array.isArray(m.packs))) return;
                    var known = m.packs.map(function (p) { return p.id; });
                    var gone = chosen.filter(function (id) { return known.indexOf(id) === -1; });
                    if (gone.length) {
                        try { localStorage.setItem(PACKS_KEY, JSON.stringify(chosen.filter(function (id) { return known.indexOf(id) !== -1; }))); } catch (e) { /* private mode */ }
                        log('chosen packs no longer published, dropped: ' + gone.join(', '));
                    }
                    var still = missing.filter(function (id) { return known.indexOf(id) !== -1; });
                    if (!still.length) { try { localStorage.removeItem(STARTED_KEY); } catch (e) { /* private mode */ } return; }
                    log('the chosen packs are not all here yet (' + still.join(', ') + ') - continuing the download');
                    requestDownload('update');
                }).catch(function () { /* no answer: next page */ });
            }
        }
        // Always: a reader who installed the library before the dictionary existed must still get it.
        // The call is idempotent and cheap on a visit where the files are already cached (a match per
        // file and nothing else).
        cacheDictionary();
        rememberState({ present: true, build_id: (opened && opened.build_id) || null,
                        built_at: (opened && opened.built_at) || null, update: null,
                        packs: (opened && opened.packs) || null,
                        local: true, reason: 'local' });
    }

    // Why this tab is NOT reading from the library it may well have on disk. There is no console on
    // a phone, so the answer has to reach the settings row (offline-library-settings.js renders it):
    // 'insecure' | 'not-owner' | 'unusable' | 'none' | 'local'.
    function rememberMode(present, reason) {
        rememberState({ present: !!present, local: false, reason: reason });
    }

    // Ask for persistent storage before spending hundreds of megabytes of the reader's connection.
    // Best effort: a refusal changes nothing except that the browser is allowed to evict the
    // library under storage pressure — the "library disappeared" path (state 5 of the coexistence
    // model) is what handles that, and it is a path we need anyway.
    function requestPersistence() {
        if (!navigator.storage || typeof navigator.storage.persist !== 'function') return Promise.resolve(null);
        return navigator.storage.persist().then(function (granted) {
            log('persistent storage:', granted ? 'granted' : 'not granted');
            return granted;
        }).catch(function () { return null; });
    }

    // The reader asked for this (settings' button wrote the intent, or offline-status.js's retry
    // called us): ask the platform, then download or update.
    // The Pali dictionary (DPD) the reader opens by tapping a word. ~24MB, deliberately not part of the
    // database slice, but it belongs offline too — so it is fetched once in the background after the
    // library is in place and kept in the service worker's shell cache, which is where the reader's
    // fetch of it will look when there is no network. Idempotent: present files are skipped.
    // Everything the reader needs that the service worker's install pass has proven unreliable about:
    // it lost quickModal.js and friends often enough that oфлайн the toolbar showed broken icons and
    // the quick modal failed to load ("The FetchEvent for .../quickModal.js resulted in a network error
    // response" — owner's console, with the file answering 200 on the server). Cached from HERE, which
    // never failed: cache.put() from the page was always fine, only the SW's install pass is flaky.
    var OFFLINE_EXTRA_URLS = [
        '/assets/js/standalone-dpd/dpd_ebts.js',
        '/assets/js/standalone-dpd/dpd_i2h.js',
        '/assets/js/standalone-dpd/dpd_deconstructor.js',
        '/assets/js/standalone-dpd/ru/dpd_ebts.js',
        '/assets/css/paliLookup.css',
        '/assets/js/quickModal.js',
        '/assets/js/translators.json',
        '/assets/js/linksdpr.js', '/assets/js/openDpr.js',
        '/assets/js/linksru.js', '/assets/js/openRu.js',
        '/assets/js/ext-links.js', // the reader's external links (one table since 2026-11-28; linksbjt/linksbw were the reader's only)
        '/reader/refs.json', // texts by other numberings (BJT, PTS, Mv/Cv): dg-text-router.js findRef, offline too
        '/assets/svg/eye.svg', '/assets/svg/eye-slash.svg',
        '/assets/svg/clock-rotate-left.svg', '/assets/svg/rotate-solid-full.svg',
        '/assets/svg/open-link.svg', '/assets/svg/trash-can-regular-full.svg',
        '/assets/svg/link-solid-full.svg', '/assets/svg/volume-solid-full.svg',
    ];
    var dictionaryRun = null;
    function cacheDictionary() {
        if (dictionaryRun) return dictionaryRun;
        dictionaryRun = Promise.resolve()
            .then(function () {
                if (!window.caches || !navigator.serviceWorker || !navigator.serviceWorker.controller) return false;
                return caches.keys().then(function (names) {
                    var name = names.filter(function (n) { return n.indexOf('dg-shell-') === 0; })[0];
                    if (!name) return false;
                    return caches.open(name).then(function (cache) {
                        return OFFLINE_EXTRA_URLS.reduce(function (chain, url) {
                            return chain.then(function () {
                                return cache.match(url, { ignoreSearch: true }).then(function (hit) {
                                    if (hit) return null;
                                    log('caching for offline use:', url);
                                    return fetch(url, { cache: 'reload' }).then(function (res) {
                                        if (res && res.ok) return cache.put(url, res);
                                    });
                                });
                            });
                        }, Promise.resolve()).then(function () {
                            log('offline extras ready');
                            return true;
                        });
                    });
                });
            })
            .catch(function (e) {
                log('offline extras could not be cached (they stay online-only):', (e && e.message) || e);
                dictionaryRun = null;   // a later visit may have a network again
                return false;
            });
        return dictionaryRun;
    }

    // A platform may be able to fetch the archive better than a Web Worker can. The iOS app does:
    // a WebView's JavaScript is suspended the moment the app leaves the foreground, so the 216 MB
    // transfer runs on a background URLSession and the worker later imports the file from the app's
    // own storage (dg-app-full/src/platform.js). Asking here — after consent and before the
    // transfer — is what keeps the consent sheet, the progress card and the update path exactly as
    // they are: the platform only decides WHERE the bytes come from. Platforms that cannot do this
    // define nothing, so Android, the PWA and the site keep the path they have always had.
    var PACKS_FILE_BASE = null;   // where a native downloader put the pack files (its file URL), for the worker to import
    function prepareArchive(kind) {
        // Packs: the worker names the files it lacks, the platform fetches them in its own background service (Android: a
        // WebView's worker is frozen once the app is not on screen, so a pack download stopped there - owner 2026-11-01:
        // packs must download as the whole library does), and the worker imports them from that directory.
        PACKS_FILE_BASE = null;
        if (PACKS_ON) {
            if (!platform.preparePacks) return Promise.resolve(false);
            var first = firstPacks(kind);
            return call('packs-plan', workerOpts(first ? { kind: kind, firstPacks: first } : { kind: kind })).then(function (files) {
                if (!files || !files.length) return false;
                // the manifest too, so the worker installs from that directory without the network
                return Promise.resolve(platform.preparePacks({ base: PACKS_BASE || DIST_BASE, update: kind === 'update',
                    files: files.concat([{ path: 'packs-manifest.json', bytes: 0, sha256: '' }]) }));
            }).then(function (fileBase) {
                if (fileBase === false) return false;   // nothing to fetch
                // A platform that can transfer packs never leaves them to the page: there the transfer stops whenever the app
                // is not on screen (issue #62), and with no manifest the worker would fall back to the whole 250 MB database.
                if (!fileBase) throw new Error('the offline library could not be downloaded in the background — try again');
                PACKS_FILE_BASE = fileBase;
                return true;
            });
        }
        if (!platform.prepareArchive) return Promise.resolve(false);
        return Promise.resolve(platform.prepareArchive({ update: kind === 'update' })).then(function (ok) {
            // The platform may have moved its base (an archive already on disk is fetched through
            // the app's own file handler, not the network), and DIST_BASE was captured at load.
            if (ok && platform.distBase) DIST_BASE = platform.distBase;
            return !!ok;
        }).catch(function () { return false; });
    }

    // One transfer at a time: a second request (Settings' button, another tab's, an update) joins the running one. Two
    // side by side shared one downloadInFlight, and the first to end let the page stop the worker under the second.
    var running = null;
    function download(kind) {
        return running || (running = startDownload(kind).finally(function () { running = null; }));
    }
    function startDownload(kind) {
        var info = {};
        downloadInFlight = true;
        // The reader already agreed to a transfer that has not finished (STARTED_KEY: set after consent, cleared on
        // install, delete, cancel or "not now"). A page opened while it runs - another screen of the app, a reload -
        // resumes it without asking again.
        var agreedEarlier = false;
        try { agreedEarlier = localStorage.getItem(STARTED_KEY) === '1'; } catch (e) { /* private mode */ }
        return requestPersistence().then(function () {
            return agreedEarlier ? true : platform.askConsent(info);
        }).then(function (ok) {
            if (!ok) throw new Error('offline-data-download-declined');
            try { localStorage.setItem(STARTED_KEY, '1'); } catch (e) { /* private mode */ }
            var cancelsBefore = cancels;
            return inLine(function () { return prepareArchive(kind).then(function () {
                // The x while the platform was transferring: whatever it got (or the worker would fetch next) is not imported.
                if (cancels !== cancelsBefore) throw Object.assign(new Error('download cancelled'), { cancelled: true });
                // 'update' replaces a copy that is already there; 'open' adopts an existing one or
                // downloads when there is none. Both leave a working copy in place until the new file
                // is proven (db-worker.js's fetchCurrent).
                var opts = workerOpts();
                // only a hint: where no packs are published the worker downloads the single library as before
                var first = PACKS_ON && firstPacks(kind);
                if (first) opts.firstPacks = first;
                return kind === 'update'
                    ? call('update', opts)
                    : call('open', Object.assign({ download: true }, opts));
            }); });
        }).then(function (result) {
            markLocal(result);
            cacheDictionary();   // background: the library is usable, the dictionary can follow
            return result;
        }).catch(function (e) {
            // The storage layer refused its own handles mid-transfer ("Failed to execute
            // 'createSyncAccessHandle'" on a real device). One retry from a clean worker: the
            // scratch file is still in OPFS, so this resumes instead of restarting the transfer.
            if (refuseOfStorage(e) && retryWithFreshWorker('the download')) {
                return startDownload(kind);
            }
            // "Not now" or ×: the reader's own choice — no automatic restart on the next visit.
            //
            // Announced from HERE, the one funnel every refusal passes through (the probe's
            // auto-start, Settings' button, another tab's deferred request). The two used to
            // disagree: "not now" was announced further up in probe() and the card's × was not
            // announced at all — so the platform remembered one and not the other, the next launch
            // re-armed the auto-download intent, and on Wi-Fi askConsent answers yes silently. The
            // transfer simply started again, every single launch, without a question being asked
            // (owner: "это же какой-то как вирус").
            //
            // Listeners: dg-app-full's platform.js (stops re-arming the intent) and
            // offline-status.js (says once where the download lives from now on).
            if (e && /declined|cancelled/.test(e.message || '')) {
                try { localStorage.removeItem(STARTED_KEY); } catch (err) { /* private mode */ }
                try { window.dispatchEvent(new CustomEvent('dg:download-declined')); } catch (err) { /* ignore */ }
            }
            throw e;
        }).finally(function () {
            downloadInFlight = false;
            PACKS_FILE_BASE = null;   // the transferred files are in: later checks ask the server, not that directory
        });
    }

    // A page that goes into the back/forward cache stays alive and keeps its worker — and that worker
    // holds the OPFS pool's EXCLUSIVE file handles. The document the reader navigated TO then cannot
    // open the library at all, so it comes up server-backed and says "the library is downloaded, but
    // this tab is not using it" (measured: switching the interface language navigates exactly like
    // that). Terminating the worker releases the handles; the next document starts a fresh one, and a
    // document restored from that cache re-opens the library itself.
    window.addEventListener('pagehide', function () {
        if (downloadInFlight) return; // never cut a transfer short
        local = false;
        dropWorker();
    });

    // Reopening after the page was hidden, backgrounded, frozen or restored. pagehide releases the
    // pool (see above), and on a phone that release does NOT reliably come back as
    // pageshow(persisted=true) — with only that handler the tab stayed server-backed for good, and
    // every search answered "the library is downloaded, but this tab is not using it" in whichever
    // language it was (owner: exactly that, English and Russian, no navigation involved). probe() is
    // idempotent — it re-reads nothing, re-acquires the lock, adopts the stored copy and marks the
    // tab local again.
    function reopenIfNeeded() {
        if (inOwnFrame || local || downloadInFlight || probePending) return;
        probe().catch(function () { /* the console log already says what happened */ });
    }
    window.addEventListener('focus', function () { windowFocused = true; reopenIfNeeded(); requestTakeover(); });
    window.addEventListener('blur', function () { windowFocused = false; });
    window.addEventListener('pageshow', reopenIfNeeded);
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState !== 'visible') return;
        reopenIfNeeded();
        requestTakeover();
    });

    // "Is there anything new?" — asked once per load, AFTER a working database is open, and it
    // only reports: replacing 170MB stays the reader's decision (docs/OFFLINE_PWA_PLAN.md).
    function checkForUpdate() {
        return call('check', workerOpts()).then(function (status) {
            if (!status || status.unknown || status.current) return status;
            if (!status.schema_supported) {
                // Newer database than this build of the page understands — downloading it would
                // replace a working reader with a broken one.
                window.dispatchEvent(new CustomEvent('dg:update-blocked', { detail: status }));
                return status;
            }
            window.dispatchEvent(new CustomEvent('dg:update-available', { detail: status }));
            rememberState({ update: { build_id: status.build_id, bytes: status.bytes, built_at: status.built_at, packs: status.packs || null } });
            return status;
        }).catch(function () { return null; });
    }

    // ---------------------------------------------------------------------------------------
    // Startup
    // ---------------------------------------------------------------------------------------

    // A refusal from the storage layer itself — as opposed to "another document holds the
    // handles", which is a normal state this file handles by waiting or relaying. The app hit the
    // refusal on a real device: the download died with "Failed to execute 'createSyncAccessHandle'"
    // and the toast stayed until the page was reloaded.
    //
    // Retrying inside the SAME worker cannot work: a failed installOpfsSAHPoolVfs() leaves
    // sqlite-wasm's VFS half-registered there ("removeVfs() failed with no recovery strategy" —
    // the same reason the takeover path below starts a fresh worker). So the one retry that can
    // succeed is with a brand-new worker, which is what this does, once per page.
    function refuseOfStorage(e) {
        var msg = (e && e.message) || '';
        return /Access Handle|createSyncAccessHandle|NoModificationAllowed|SAH|VFS|OPFS|storage/i.test(msg);
    }

    // Every stop of the worker comes through here: the calls it still owed are rejected. Only forgotten, they left
    // their fetch() unanswered for good and the loading state on the screen.
    function dropWorker() {
        if (worker) { try { worker.terminate(); } catch (e) { /* already gone */ } worker = null; }
        var owed = Array.from(pending.values());
        pending.clear();
        var err = Object.assign(new Error('offline data worker stopped'), { workerStopped: true });
        owed.forEach(function (entry) { entry.reject(err); });
    }

    function retryWithFreshWorker(what) {
        if (freshWorkerRetry) return false;
        freshWorkerRetry = true;
        log('the storage layer refused the offline library — retrying ' + what + ' with a fresh worker');
        dropWorker();
        return true;
    }

    function probe() {
        probePending = true;
        return acquireOwnership().then(function (owns) {
            ownsLibrary = owns;
            probePending = false;

            // The intent is consumed FIRST, whatever happens next. Leaving it behind is how a click
            // used to turn into nothing at all: the key stayed in localStorage, and the reader's
            // next visit would try to act on a request they had already forgotten making.
            var wantsUpdate = readIntent(WANT_UPDATE_KEY);
            var wantsData = readIntent(WANT_DATA_KEY);

            // A secure context is checked before anything else touches OPFS. A plain visit over
            // HTTP stays silent — the site is simply the site — while a download the reader did ask
            // for says what is missing (offline-status.js turns the rejection into a toast).
            if (!opfsAvailable()) {
                log('offline storage unavailable: a secure context (HTTPS or localhost) is required');
                rememberMode(false, 'insecure');
                if (wantsData || wantsUpdate) {
                    throw new Error('HTTPS is required for the offline library (or localhost)');
                }
                return null;
            }

            // The lock is ADVISORY. What really decides is the storage itself: the OPFS pool refuses a
            // second writer on its own, so if it opens here, this tab is the one that got there —
            // whatever the lock says. Trusting the lock alone left a single tab in Opera showing
            // "another tab or the app is using it" with nobody else around. A tab that has an intent
            // (or was asked) still passes the request on if opening fails below.
            if (!owns) log('the pool lock is held elsewhere — trying the library anyway');

            // A request that arrived from another tab before this one knew it owned the pool.
            // Without the pool it is not this tab's to run: the owner got the same broadcast.
            if (deferredRequest && !owns) deferredRequest = null;
            if (deferredRequest) {
                var kind = deferredRequest;
                deferredRequest = null;
                log('running the download another tab asked for before this one owned the pool');
                return download(kind);
            }

            // Owner: "почему без спроса он вообще пытается что-то делать? это нужно только если
            // человек пытается скачать". The status check below starts the SQLite worker, and a worker
            // that fails to start in some browser surfaced as "Could not download data" for readers
            // who never downloaded anything. So the worker only starts for a reason: a library was
            // installed here, a download was agreed to and may be unfinished, or a download is being
            // asked for right now. Everyone else gets the plain site — no worker, no toast.
            var hasReason = wantsData || wantsUpdate;
            try { hasReason = hasReason || localStorage.getItem(LIBRARY_KEY) === '1' || localStorage.getItem(STARTED_KEY) === '1'; } catch (e) { /* private mode */ }
            if (!hasReason) {
                rememberMode(false, 'none');
                return null;
            }

            // wantManifest:false — the site never shows the size before asking (its button in
            // Settings is the consent), so the startup probe stays one cheap request-free check.
            return call('status', workerOpts({ wantManifest: false })).then(function (status) {
                if (status.present && !wantsUpdate) {
                    // `download: false` is load-bearing: a stored copy that turns out to be
                    // corrupt or half-imported must NOT silently turn into a fresh 170MB download
                    // the reader never asked for. It falls back to the server instead.
                    return call('open', workerOpts({ download: false })).then(function (opened) {
                        if (!opened || opened.present === false) {
                            log('stored database is unusable — staying server-backed');
                            rememberMode(true, owns ? 'unusable' : 'not-owner');
                            if (!owns && (wantsData || wantsUpdate || deferredRequest)) {
                                var asked = deferredRequest || (wantsUpdate ? 'update' : 'open');
                                deferredRequest = null;
                                askOwningTab(asked);
                            }
                            return null;
                        }
                        markLocal(opened);
                        checkForUpdate();
                        return opened;
                    });
                }
                if (status.present && wantsUpdate) return download('update');

                // Nothing stored: exactly the site as it was, and no download unless the reader
                // pressed a button in Settings (the intent key is that click).
                rememberMode(false, 'none');
                if (wantsData || wantsUpdate) return download('open');

                // An unfinished download continues by itself. The reader asked once; the bytes are
                // still in OPFS (db-worker.js's scratch file, and a retry resumes with Range from
                // exactly there); making them find the button again after a reload — or a browser
                // restart — would be a strange thing to require of a 479MB transfer. The progress
                // card comes back on its own, so nothing needs saying.
                // Only the OWNER continues a partial download. A tab that cannot have the pool (the
                // handles are held by another document — NoModificationAllowedError in the log) used
                // to fall through to a download it could never finish, and against a dead server that
                // is a guaranteed failure instead of the honest "another tab has it".
                // The gzip archive (all dg-node publishes) leaves no partial copy — a compressed
                // stream cannot be resumed — so "the reader agreed to a download that never finished"
                // (STARTED_KEY, cleared on install, delete, cancel or "not now") is enough on its own:
                // the archive simply starts again (owner: "нужно чтобы сама продолжалась").
                var agreedEarlier = false;
                try { agreedEarlier = localStorage.getItem(STARTED_KEY) === '1'; } catch (e) { /* private mode */ }
                if (ownsLibrary && (status.partialBytes > 0 || agreedEarlier)) {
                    log('continuing an unfinished download:', status.partialBytes, 'bytes already on disk');
                    return download('open');
                }
                return null;
            });
        }).catch(function (e) {
            if (!ownsLibrary && e && /Access Handle|createSyncAccessHandle|not opened/i.test(e.message || '')) {
                // The storage really is held by another document: this is the one honest "not owner".
                // Ask it to let go (it will, if it is hidden and idle) and try again on the reply.
                rememberMode(true, 'not-owner');
                requestTakeover();
            }
            // A reader pressing × — or saying "not now" to the platform's consent dialog (the
            // native app's askConsent) — is not a failure: it must not raise the "could not
            // download" toast, and it must not reject `dgOfflineLibrary`. Both are already
            // announced by download()'s own catch, which is the single place that sees every
            // refusal; announcing again here would show the reader the same notice twice.
            if (e && /declined|cancelled/.test(e.message || '')) {
                log('download refused by the reader');
                return null;
            }
            // this page let the library go itself while opening it (hidden, or handed to another tab): not a fault
            if (e && e.workerStopped) return null;
            // A failed open of a copy that IS there is a real fault the reader should hear about
            // (offline-status.js turns it into a toast); an absent database never reaches here.
            // One exception: the storage layer refusing its own handles (see refuseOfStorage) —
            // that is worth one retry from a clean worker before the reader is told anything.
            if (refuseOfStorage(e) && retryWithFreshWorker('startup')) {
                return new Promise(function (r) { setTimeout(r, 400); }).then(probe);
            }
            // Another tab or window holds the library: a normal state, not a fault. This tab works
            // through the server (or, offline, through that tab — see gate), so the reader is told
            // nothing. Owner: "закройте где-то, где-то открыто" is wrong for a site that is online.
            if (e && /Access Handle|createSyncAccessHandle|NoModificationAllowed/i.test(e.message || '')) {
                log('the library is held by another tab — this tab stays server-backed:', e.message);
                rememberMode(true, 'not-owner');
                return null;
            }
            log('offline layer not activated:', e && e.message);
            throw e;
        });
    }

    // ---------------------------------------------------------------------------------------
    // The fetch shim
    // ---------------------------------------------------------------------------------------

    // Requests this does not recognise pass straight through to the real fetch. That includes
    // every static file and every route outside the data layer — /api/toc, /api/patimokkha-
    // fragment/*, /api/transliterate — which is deliberate: those are the server's, and the
    // service worker's shell cache is what keeps them available offline.
    // The routes the offline library can answer. At IIFE level, not inside installFetchShim(): the
    // cross-tab relay (channel.onmessage) calls it too, and there it was a ReferenceError.
    function isDataRoute(p) {
        return p === '/search' || p.indexOf('/search/') === 0 ||
               p.indexOf('/api/text/') === 0 || p.indexOf('/api/nav/') === 0;
    }

    function installFetchShim() {
        var realFetch = window.fetch.bind(window);
        // Set by the first answer from the network in this page: after it, a failed request is a
        // message, never the apps' full-screen "no connection" (see shimFetch below).
        var networkAnswered = false;
        // Reload where the reader is. In the apps a reader URL (/sn35.117) is not a file: the dot
        // reads as an extension and the WebView answers ERR_INVALID_RESPONSE. The root with the
        // _nativeRoute handoff (dg-apps native-bridge.js) opens the same place; elsewhere a plain reload.
        function reloadHere() {
            var last = location.pathname.split('/').pop();
            if (window.dgOfflineReady && last.indexOf('.') !== -1 && !/\.html?$/.test(last)) {
                location.replace('/?_nativeRoute=' + encodeURIComponent(location.pathname + location.search + location.hash));
            } else {
                location.reload();
            }
        }

        // ?lang= (the reader's one language) and ?translators= (th_siamrath) too: a Thai text asked with ?lang=th got the
        // slice's English fallback in the app.
        // The reader sends every saved pick in ?translators= whatever the language asked, so a pick counts only for
        // a language the request shows: a saved th_siamrath must not send every ?lang=en text online.
        var toldMissing = '';
        function notMissingTwice(missing) {
            var key = missing.join(',');
            if (!key || key === toldMissing || typeof window.showBubbleNotification !== 'function') return;
            toldMissing = key;
            var ru = false;
            try { ru = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru'; } catch (e) { /* none */ }
            window.showBubbleNotification(ru ? 'Без интернета: перевода (' + key + ') нет в офлайн-библиотеке — показан пали'
                : 'Offline: the ' + key + ' translation is not in the offline library - showing the Pali', 5000);
        }
        function langNeedsOnline(qs, search) {
            var split = function (v) { return String(v || '').split(',').map(function (s) { return s.trim().split('_')[0]; }).filter(Boolean); };
            var langs = split([qs.get('langs'), qs.get('lang')].join(','));
            if (!langs.length) langs = split(qs.get('translators'));
            if (!langs.length && search) langs = ['ru', 'en'];   // what the server and the worker search then
            var held = offlineLangs();
            if (!langs.some(function (l) { return held.indexOf(l) === -1; })) return false;
            // Offline the server cannot answer: the device does with what it holds (ultra's review 2026-11-01: the search
            // always asks ru,en and failed outright with only one of them, or none, downloaded). A text in none of the asked
            // languages still says it needs the internet - a silent substitute was what the owner did not want.
            // Offline: the device answers with what it holds - the Pali and any translation on it - and says which language is
            // missing. Sent to the server it only failed, and the reader retried it in a loop on an empty page (an English
            // library, ?lang=ru: run 41285132777 and the site, 2026-11-01).
            if (navigator.onLine === false) {
                if (!search) notMissingTwice(langs.filter(function (l) { return held.indexOf(l) === -1; }));
                return false;
            }
            return true;
        }

        // The other Pali editions (?editions=bjt,th, reader/megareader.js READER_EDITIONS): offline only those whose pack
        // (ed-bjt, …) is on this device; any other asked edition sends the request to the server.
        // Offline the device answers with the editions it holds (the Mahāsaṅgīti always) and says the rest are online only:
        // sent to the server the whole text failed (Cakkhu, 2026-11-01, as 3b52f61 for translations).
        var toldEditions = false;
        function editionNeedsOnline(qs) {
            var need = editionMissing(qs);
            if (!need || navigator.onLine !== false) return need;
            if (!toldEditions && typeof window.showBubbleNotification === 'function') {
                toldEditions = true;
                var ru = false;
                try { ru = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru'; } catch (e) { /* none */ }
                window.showBubbleNotification(ru ? 'Без интернета: показаны только скачанные издания пали' : 'Offline: only the downloaded Pali editions are shown', 5000);
            }
            return false;
        }
        function editionMissing(qs) {
            var held = [], st = null;
            try { st = JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); held = st.packs || []; } catch (e) { /* none */ }
            // The single library has no other edition (writeOfflineDb copies none): asked editions are the server's.
            if (!st || !Array.isArray(st.packs)) return !!String(qs.get('editions') || '').split(',').some(function (e) { e = e.trim(); return e && e !== 'ms'; });
            return String(qs.get('editions') || '').split(',').some(function (e) {
                e = e.trim();
                return e && e !== 'ms' && held.indexOf('ed-' + e) === -1;
            });
        }

        // 'isopali' is the default the client already omits (search/index.html only adds ?script=
        // when it is something else) — treated the same as absent.
        function scriptRequested(qs) {
            var script = qs.get('script');
            return (script && script.toLowerCase() !== 'isopali') ? script : null;
        }

        // The server still answers this — when the reader is online it behaves exactly as before;
        // when they are offline the site's own error state is what they see, plus a toast that
        // says the real reason instead of "check your query".
        // Native app: the page's own origin has no server, so "the server" is the real host,
        // prefixed by the platform (platform.onlineBase). Same-origin URLs only — anything already
        // absolute (the app's own distBase host, CDN links) passes through untouched.
        function withOnlineBase(input, init) {
            if (!platform.onlineBase) return input;
            var raw = typeof input === 'string' ? input : input.url;
            try {
                var u = new URL(raw, location.href);
                if (u.origin === location.origin) return platform.onlineBase + u.pathname + u.search;
            } catch (e) { /* keep the input as-is */ }
            return input;
        }

        // Bundled-instead-of-served routes (app only): TOC comes from build-time snapshots and the
        // Patimokkha fragments are pre-rendered files, so neither needs the worker or the network.
        function mapStatic(input, init) {
            if (!platform.mapStatic) return null;
            var raw = typeof input === 'string' ? input : input.url;
            var where;
            try { where = new URL(raw, location.href); } catch (e) { return null; }
            if (where.origin !== location.origin) return null;
            var mapped = platform.mapStatic(where.pathname);
            return mapped ? realFetch(mapped + where.search, init) : null;
        }

        function toServer(input, init, why) {
            // The URL as the REAL site would see it — the browser shell needs it to hand the reader
            // over to a browser that is online (the app's own origin has no server). withOnlineBase
            // does exactly that rewrite, so the same call serves both purposes here.
            var target = withOnlineBase(input, init);
            return realFetch(target, init).catch(function (e) {
                if (e && e.name === 'AbortError') throw e;   // cancelled by the caller, not a lost connection
                if (typeof window.showBubbleNotification === 'function') {
                    var ru = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru';
                    window.showBubbleNotification(why === 'edition'
                        ? (ru ? 'Другие издания пали — только онлайн' : 'The other Pali editions are online only')
                        : ru
                        ? 'Нужен интернет: эта система письма или язык не входят в офлайн-библиотеку'
                        : 'Needs internet: this script or language isn’t in the offline library', 5000);
                }
                // ...and a native shell can do better than a toast: the app offers to open the same
                // URL in the device's own browser, which has no offline library and therefore asks
                // the server for the conversion (owner: "сможешь его пробрасывать в браузер и
                // предупреждать если кто в оффлайн откроет, что нужен интернет для этого режима?").
                // `why` says which of the two reasons it was, so the message can name it.
                try {
                    window.dispatchEvent(new CustomEvent('dg:online-only', {
                        detail: {
                            url: (typeof target === 'string') ? target : (target && target.url) || '',
                            reason: why || 'online',
                            offline: (typeof navigator !== 'undefined' && navigator.onLine === false),
                        },
                    }));
                } catch (err) { /* no CustomEvent — nothing to announce */ }
                throw e;
            });
        }

        function jsonResponse(obj, status) {
            return new Response(JSON.stringify(obj), {
                status: status || 200,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        // A script pali-script.js does not cover: the worker answers __needsServer and the request
        // goes to the network, where it went before the offline layer could convert anything.
        // What the ru+en library cannot know (dg-fastify.js /api/text-online): the line with the text's mp3s and the
        // languages and translators of the whole corpus, so the popover offers Thai. The text never waits for them
        // (owner 2026-10-26): it opens from the library at once, the reader asks window.dgTextOnline after drawing it
        // and adds them when they come (megareader.js). Once fetched they are part of the text's answer, per text and language.
        var onlineParts = {}, onlineDone = {};
        function onlineKey(id, lang) { return encodeURIComponent(id) + '?lang=' + encodeURIComponent(lang || ''); }
        window.dgTextOnline = function (id, lang) {
            var key = onlineKey(id, lang);
            if (onlineDone[key]) return Promise.resolve(onlineDone[key]);
            if (!local || navigator.onLine === false) return Promise.resolve(null); // the site's own answer has them
            return onlineParts[key] || (onlineParts[key] = realFetch(withOnlineBase('/api/text-online/' + key))
                .then(function (a) { return a.ok ? a.json() : null; })
                .then(function (a) {
                    delete onlineParts[key];
                    if (!a || typeof a.audioHtml !== 'string') return null;
                    return (onlineDone[key] = a);
                }, function () { delete onlineParts[key]; return null; }));
        };
        function withOnlineParts(r, id) {
            var a = r && !r.__status && !r.__needsServer && onlineDone[onlineKey(id, r.lang)];
            if (a) ['availableLangs', 'availableTranslators', 'audioHtml'].forEach(function (k) { if (a[k]) r[k] = a[k]; });
            return r;
        }

        function localOrServer(result, input, init) {
            return result && result.__needsServer ? toServer(input, init, result.__needsServer) : respond(result);
        }

        // A worker result may carry the status the route would have set: an unknown sutta is a
        // 404, and answering 200 with an error body would be a different contract from the site's.
        function respond(result) {
            if (result && result.__status) {
                var body = {};
                Object.keys(result).forEach(function (k) { if (k !== '__status') body[k] = result[k]; });
                return jsonResponse(body, result.__status);
            }
            return jsonResponse(result);
        }

        function withLoadingEvent(fn) {
            window.dispatchEvent(new CustomEvent('dg:api-loading', { detail: { active: true } }));
            return fn().finally(function () {
                window.dispatchEvent(new CustomEvent('dg:api-loading', { detail: { active: false } }));
            });
        }

        // The routes the offline library can answer. Used for the one thing worth doing while it is
        // NOT installed: explaining a failure honestly.
        // Worth asking another tab only if a library exists somewhere: with nothing downloaded there is
    // nobody to ask, and the reader should get the explanation immediately rather than after a wait.
    function relayLikely() {
        try {
            // A flag the library itself sets, not the per-visit state: a tab whose own probe failed
            // writes present:false over the shared state, which would make every other tab believe
            // there is nothing to ask for.
            if (localStorage.getItem(LIBRARY_KEY) === '1') return true;
            var st = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
            return !!(st && st.present);
        } catch (e) { return false; }
    }


        // Ask the tab that owns the library to answer. Bounded, because the owner may be gone or
        // busy: then this tab falls through to the honest explanation instead of hanging the reader.
        function relayData(path, init) {
            return new Promise(function (resolve, reject) {
                var id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
                var timer = setTimeout(function () {
                    relayRequests.delete(id);
                    reject(new Error('no answer from the tab holding the library'));
                }, path.indexOf('/search') === 0 ? 20000 : 3500);   // a search over the whole library takes seconds, a text milliseconds
                relayRequests.set(id, function (msg) {
                    clearTimeout(timer);
                    if (msg.error) { reject(new Error(msg.error)); return; }
                    relayUsed = true;
                    resolve(new Response(msg.body, {
                        status: msg.status || 200,
                        headers: { 'content-type': 'application/json' },
                    }));
                });
                channel.postMessage({ type: 'data-request', id: id, path: path,
                                      method: (init && init.method) || 'GET' });
            });
        }

        function shimFetch(input, init) {
            var bundled = mapStatic(input, init);
            if (bundled) return bundled;

            if (!local) {
                var raw = typeof input === 'string' ? input : input.url;
                var where;
                try { where = new URL(raw, location.href); } catch (e) { return realFetch(input, init); }
                // Every /api/ path joins the forwarded routes: not a data route for the library, but
                // in the app the page's own origin cannot answer it either (withOnlineBase is a no-op
                // on the site, which has no onlineBase).
                if (where.origin !== location.origin ||
                    (!isDataRoute(where.pathname) && where.pathname.indexOf('/api/') !== 0)) {
                    return realFetch(input, init);
                }
                // Not installed yet (or not open here): the request goes to the network. In the
                // native app that means the REAL host — the page's own origin has no server — so
                // the same prefix the online branches use applies here too.
                return realFetch(withOnlineBase(input, init), init).then(function (r) {
                    networkAnswered = true;
                    return r;
                }, function (e) {
                    // A request the page cancelled itself (AbortController: a newer search replaced it) is not a lost connection.
                    if (e && e.name === 'AbortError') throw e;
                    // Only the texts, the navigation and the search speak here. The other /api/ requests have their own way
                    // round a failure - the voice (/api/tts/...) reads with another voice - and a toast on every line read
                    // ("Couldn't load api/tts/pali: Failed to fetch", while the audio played) was noise (owner 2026-11-02)
                    if (!isDataRoute(where.pathname)) throw e;
                    var ru = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru';
                    var st = null;
                    try { st = JSON.parse(localStorage.getItem(STATE_KEY) || 'null'); } catch (err) { /* ignore */ }
                    var why = st && st.present
                        ? (ru ? 'Библиотека скачана, но эта вкладка её не использует — закройте другие вкладки этого сайта и приложение, затем обновите страницу'
                              : 'The library is downloaded, but this tab is not using it — close the site’s other tabs and the installed app, then reload')
                        : (ru ? 'Нет сети, и офлайн-библиотека не скачана: Настройки → Офлайн-библиотека → Скачать'
                              : 'No connection, and the offline library is not downloaded: Settings → Offline library → Download');
                    // The apps' launch layer (src/launch-screens.js in dg-apps) turns "no library and
                    // no answer" into a full-screen "no connection" with a Try again button; the
                    // site, which has no such layer, keeps its toast. With a library on disk the
                    // failure is about the tab, not the connection, so it stays a message.
                    // Only while the page has nothing yet and is on screen. A request that fails once
                    // the reader is already reading — above all in the background, where Android cuts
                    // an app's network while the voice keeps going and prefetches the next lines — is
                    // not "no connection": covering a working page with it, and then reloading a
                    // reader URL the app cannot serve, is what the owner got back to (2026-10-04).
                    var hidden = document.visibilityState === 'hidden';
                    // The reader has its own words for this ("This text is not downloaded… Download…", megareader.js) and
                    // a text's neighbours (/api/nav) failing there costs nothing: no window over a page that is reading
                    var readerOwn = document.body.classList.contains('dg-state-reader') && /^\/api\/(text|nav)\//.test(where.pathname);
                    if (readerOwn) throw e;
                    // Everywhere else (search, contents, ...) the apps' own "no connection" window with Try again, not a
                    // passing line at the bottom - also after the network had answered once (owner 2026-11-02: the window
                    // fits every place that has no message of its own)
                    // ...but only for what the person is waiting for (a load under way: dg-busy, a text pending): background
                    // fetches with their own catch (the daily subscription notice /search, the reminders' /api/text on a
                    // return to the app) must not cover a working page (f3-ultra's review 2026-11-02)
                    var waiting = document.body.classList.contains('dg-busy') || !!document.querySelector('#reader-pane.reader-pending');
                    if (window.dgLaunch && !(st && st.present) && !hidden && waiting) {
                        // What failed and what the request answered: the screen states facts, the
                        // report (error-report.js) gets the same line for the log.
                        var what = decodeURIComponent(where.pathname.replace(/^\/(api\/(text|nav|search)\/?)?/, '')) || '';
                        var detail = (e && e.message) || String(e);
                        if (window.dgReport) window.dgReport('[dg-offline] request failed: ' + where.pathname + ' — ' + detail);
                        window.dgLaunch.error('dg', navigator.onLine === false ? 'none' : 'down',
                            { what: what, detail: detail,
                              retry: function () { reloadHere(); return new Promise(function () {}); } });
                    } else if (!hidden) {
                        // In the apps the same fact as the full screen, not a guessed cause (the network
                        // may be fine: owner, 2026-10-04); the site keeps its advice.
                        if (window.dgLaunch && !(st && st.present)) {
                            var whatShort = decodeURIComponent(where.pathname.replace(/^\/(api\/(text|nav|search)\/?)?/, '')) || '';
                            notify((ru ? 'Не удалось загрузить' : 'Couldn’t load') + (whatShort ? ' ' + whatShort : '') + ': ' + ((e && e.message) || e));
                        } else {
                            notify(why);
                        }
                    }
                    throw e;
                });
            }

            var url = typeof input === 'string' ? input : input.url;
            var parsed;
            try { parsed = new URL(url, location.href); } catch (e) { return realFetch(input, init); }
            if (parsed.origin !== location.origin) return realFetch(input, init);

            var p = parsed.pathname;
            var qs = parsed.searchParams;

            if (p.indexOf('/api/text/') === 0) {
                if (langNeedsOnline(qs)) return toServer(input, init, 'lang');
                if (editionNeedsOnline(qs)) return toServer(input, init, 'edition');
                var textId = decodeURIComponent(p.slice('/api/text/'.length)).toLowerCase();
                var localText = function () { return withLoadingEvent(localTextCall); };
                // Online, the text comes from the server; the library answers only without it (owner 2026-11-05, Trello
                // nR9sztTK, variant (a)): from the library the reader online had only the downloaded languages, no other
                // Pali editions and no MP3 line - poorer than with no library at all. A server that does not answer in 8 s,
                // or answers with an error, falls back to the library.
                // The site only: the apps answer from their own database (offline-first; a language or edition they lack
                // still goes online above) - the build's parity check holds them to that.
                if (!IN_APP && typeof window.dgOfflineReady === "undefined" && navigator.onLine !== false) {
                    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
                    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
                    // the caller's own signal is kept beside the timeout's: it was dropped, and a text left behind went on loading
                    var asked = init && init.signal;
                    if (ctl && asked) {
                        if (asked.aborted) ctl.abort(); else asked.addEventListener('abort', function () { ctl.abort(); }, { once: true });
                    }
                    return realFetch(withOnlineBase(input, init), ctl ? Object.assign({}, init, { signal: ctl.signal }) : init).then(function (res) {
                        clearTimeout(timer);
                        return res.ok ? res : localText();
                    }, function (e) {
                        clearTimeout(timer);
                        if (asked && asked.aborted) throw e;
                        return localText();
                    });
                }
                return localText();
            }
            // the library's own answer (offline, or the server failed above)
            function localTextCall() {
                var textId = decodeURIComponent(p.slice('/api/text/'.length)).toLowerCase();
                return (function () {
                    return call('text', {
                        script: scriptRequested(qs),
                        suttaId: textId,
                        mode: qs.get('mode'),
                        langs: qs.get('langs'),
                        lang: qs.get('lang'),
                        translators: qs.get('translators'),
                        editions: qs.get('editions'),
                    }).then(function (r) {
                        // The server falls back to English where the asked language has no translation (most of the Vinaya in
                        // ru); a device without the English pack cannot, so online that answer is the server's.
                        if (r && !r.__needsServer && !r.__status && navigator.onLine !== false && offlineLangs().indexOf('en') === -1 &&
                            Array.isArray(r.segments) && !r.segments.some(function (s) { return s.translations && Object.keys(s.translations).length; })) {
                            return { __needsServer: 'lang' };
                        }
                        return r;
                    }).then(function (r) { return r && r.__needsServer ? r : withOnlineParts(r, textId); }).then(function (r) { return localOrServer(r, input, init); });
                })();
            }

            if (p.indexOf('/api/nav/') === 0) {
                return call('nav', {
                    suttaId: decodeURIComponent(p.slice('/api/nav/'.length)).toLowerCase(),
                    scope: qs.get('scope'),
                }).then(respond);
            }

            if (p === '/search/enrich') {
                if (langNeedsOnline(qs, true)) return toServer(input, init, 'lang');
                return withLoadingEvent(function () {
                    return call('enrich', {
                        script: scriptRequested(qs),
                        q: qs.get('q') || '',
                        ids: qs.get('ids') || '',
                        langs: qs.get('langs') || 'ru,en',
                        scope: qs.get('scope') || 'default',
                        exact: qs.get('exact') === 'true',
                        lb: parseInt(qs.get('lb'), 10) || 0,
                        la: parseInt(qs.get('la'), 10) || 0,
                    }).then(function (r) { return localOrServer(r, input, init); });
                });
            }

            if (p === '/search' || (p.indexOf('/search/') === 0 && p !== '/search/enrich')) {
                if (langNeedsOnline(qs, true)) return toServer(input, init, 'lang');
                return withLoadingEvent(function () {
                    return call('search', {
                        script: scriptRequested(qs),
                        q: p === '/search' ? (qs.get('q') || '') : decodeURIComponent(p.slice('/search/'.length)),
                        scope: qs.get('scope') || 'default',
                        langs: qs.get('langs') || 'ru,en',
                        exact: qs.get('exact') === 'true',
                        lb: parseInt(qs.get('lb'), 10) || 0,
                        la: parseInt(qs.get('la'), 10) || 0,
                        fast: qs.get('fast') === '1',
                    }).then(function (r) { return localOrServer(r, input, init); });
                });
            }

            // An API the library does not answer (/api/ai-search, /api/settings-demo, ...): in the app
            // it must reach the real host — https://localhost would answer it with index.html.
            if (p.indexOf('/api/') === 0) return realFetch(withOnlineBase(input, init), init);
            return realFetch(input, init);
        }

        // a throw on the way (a malformed %-escape in the address) is a rejected promise, as fetch's own errors are
        window.fetch = function (input, init) { try { return gate(input, init, false); } catch (e) { return Promise.reject(e); } };

        // `waited` matters: the probe can hang for good when the pool install is blocked by another
        // document, and re-entering this gate would then wait 2.5s, again and again — the request never
        // reached the relay and the reader stayed empty in the tab that had handed the library over.
        function gate(input, init, waited) {
            if (local) return shimFetch(input, init);
            var raw = typeof input === 'string' ? input : input.url;
            var where;
            try { where = new URL(raw, location.href); } catch (e) { return realFetch(input, init); }
            // A data request that arrives BEFORE the probe has decided whether a library exists has to
            // wait for that verdict, not go to the network: the reader starts fetching its text the
            // moment the page loads, and on a cold offline load that race is exactly what left
            // /dn22:2.2 showing the landing page with "Failed to fetch" in the console.
            if (where.origin === location.origin && isDataRoute(where.pathname) && !waited && probeDone && !probeSettled) {
                // Bounded wait: a probe can hang for good when the pool install is blocked by another
                // document, and then every request of this page would wait for a verdict that never
                // comes (second tab: no relay, no error, just an empty result).
                return Promise.race([
                    probeDone.catch(function () {}),
                    new Promise(function (r) { setTimeout(r, 2500); }),
                ]).then(function () { return gate(input, init, true); });
            }
            // Not local: if another tab holds the library, it answers — that is the whole point of
            // having opened the app twice. Only then does the plain explanation remain.
            // Offline only: online the server answers at once, while a relay to a tab that is hidden
            // or has just handed the library over costs every request a 3.5s wait first.
            if (where.origin === location.origin && isDataRoute(where.pathname) && channel && relayLikely() &&
                navigator.onLine === false) {
                return relayData(where.pathname + where.search, init)
                    .catch(function (e) {
                        log('relayed request failed:', (e && e.message) || e);
                        return shimFetch(input, init);
                    });
            }
            return shimFetch(input, init);
        };
    }

    // ---------------------------------------------------------------------------------------
    // Public API (settings page + offline-status.js + tests)
    // ---------------------------------------------------------------------------------------

    // Settings' "Download now"/"Re-download" and offline-status.js's retry both end up here.
    window.dgRetryOfflineDownload = function () {
        var run = ownsLibrary
            ? download('open')
            : probe().then(function () { return ownsLibrary ? download('open') : null; });
        return run.catch(function (e) {
            // Keep the documented rejection for a declined download so the UI can tell a choice
            // from a fault (offline-status.js).
            throw e;
        });
    };

    // Runs on the reader's say-so, never on checkForUpdate above.
    window.dgUpdateOfflineData = function () {
        return download('update');
    };

    window.dgCheckOfflineUpdate = function () {
        if (!local) return Promise.resolve(null);
        return checkForUpdate();
    };

    // "Удалить библиотеку" — back to the pre-download site with no reinstall (see the coexistence
    // model in docs/OFFLINE_PWA_PLAN.md). Wired to a button separately; the worker does the work.
    window.dgDeleteOfflineData = function () {
        return call('delete', workerOpts()).then(function (result) {
            local = false;
            try { localStorage.removeItem(STARTED_KEY); localStorage.removeItem(LIBRARY_KEY); } catch (e) { /* private mode */ }
            rememberState({ present: false, build_id: null, update: null, local: false, reason: 'none' });
            return result;
        });
    };

    // Small, stable surface for the end-to-end test to assert which of the two modes this tab is
    // in. Not used by any product code.
    window.dgOfflineDiagnostics = function () {
        return { mode: local ? 'local' : 'server', ownsLibrary: ownsLibrary,
                 distBase: DIST_BASE, workerStarted: !!worker,
                 // true once this tab has answered at least one request from the tab that owns the
                 // library — the supported way for a second tab to work offline.
                 relayed: relayUsed };
    };

    // ---------------------------------------------------------------------------------------
    // Go
    // ---------------------------------------------------------------------------------------

    installFetchShim();

    // Offline voices asked for and not here yet: this page goes on with them (read/js/voice-offline.js)
    try {
        if (!inOwnFrame && localStorage.getItem('dg_voice_queue')) setTimeout(function () {
            import('/read/js/voice-offline.js').then(function (m) { m.resume(); }).catch(function (e) { log('the voice queue could not go on:', e && e.message); });
        }, 3000);
    } catch (e) { /* no storage */ }

    if (inOwnFrame) {
        probeSettled = true;
        resolveReady({ local: false });
    } else {
        probeDone = probe();
        probeDone.then(function () { probeSettled = true; resolveReady({ local: local }); },
                       function (e) { probeSettled = true; rejectReady(e); });
    }
})();
