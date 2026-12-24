// The offline data layer. Everything that touches the database happens in here, and nothing else
// does.
//
// It is a Worker for one concrete reason: OPFS gives out synchronous access handles
// (createSyncAccessHandle) only inside a Worker — on the main thread that method does not exist.
// Synchronous access is what lets SQLite read a 170MB file from storage instead of holding it in
// memory, and it is also what lets dg-node's core/search-core.js run here UNCHANGED: that module
// queries synchronously, because on the server it runs against node:sqlite.
//
// So the shape is: page -> postMessage -> this worker -> the site's own core -> SQLite -> back.
// The page's fetch shim is already asynchronous, so nothing above this file had to change to
// accommodate the boundary.
//
// Ported to the WEBSITE from dg-app-full/src/db-worker.js (docs/OFFLINE_PWA_PLAN.md, Stage 1).
// Three differences, all of them things a browser needs and a native app does not:
//
//  1. `open` takes a `download` flag. In the app, "open the database" means "download it if it is
//     not here" — the app is useless without it. On the site a download is opt-in, so the startup
//     probe opens only what is already stored and falls back to the server otherwise; a 170MB
//     transfer must never start because a page was loaded.
//  2. Interrupted downloads are RESUMED, not restarted: the bytes received so far are kept in an
//     OPFS scratch file named after the build they belong to, and the next attempt asks the
//     server for `Range: bytes=<have>-`. In the app Android's DownloadManager covered this; on
//     the open web nothing does, and a reader on a train would otherwise pay for 170MB again.
//     Scratch is build-named on purpose — a partial file from an older build must never be glued
//     in front of a newer one, which would produce a database that opens and lies.
//  3. A `delete` op, so "remove the offline library" is possible at all (the app has no such
//     button: there, the library is the app).

// Both imports end in .js, deliberately: a browser only accepts a module served with a
// JavaScript MIME type, and Android's MimeTypeMap has no entry for "mjs". Capacitor's asset
// server therefore served these as application/octet-stream, this worker failed to start, and
// with it went every search and every reader request in the app. See build-core-bundle.js.
import sqlite3InitModule from './vendor/sqlite-wasm/index.js';
import core from './core-bundle.js';

// dg-mobile.db, not dg.db: the server's own database is dg.db and lives on the same box, so
// sharing the name is how a symlink ends up pointing 600MB of every language at a phone.
//
// A downloaded copy is stored under its own build id — /dg-mobile.<build_id>.db — for one
// reason: the SAH pool can import and unlink files but cannot rename one, so replacing a database
// in place would mean destroying the working copy before knowing the new one arrived. Naming by
// build instead lets the new file land alongside the old, and the old one is unlinked only once
// the new one opens. It also makes a half-finished download self-identifying: its meta either
// cannot be read or does not carry the build its name claims.
//
// LEGACY_DB_NAME is the unversioned name shipped before this, still on devices that installed
// early. It is read as a valid current copy and replaced by a named one at the first update.
const LEGACY_DB_NAME = '/dg-mobile.db';
const DB_PREFIX = '/dg-mobile.';
const POOL_NAME = 'dg-offline';

// Where an interrupted download parks the bytes it already has, so the next attempt can continue
// instead of starting over. Named after the build it belongs to: a partial file that outlived its
// build would otherwise be prepended to a different one (see point 2 of the header).
//
// It lives at the OPFS root, beside the pool's own directory (POOL_NAME), not inside it — the SAH
// pool exposes no way to write into a pool file at an offset, so the prefix has to be held
// somewhere this worker can read and append to with an ordinary sync access handle.
const SCRATCH_PREFIX = 'dg-mobile.';
const SCRATCH_SUFFIX = '.partial';
function scratchNameFor(target, gzip) {
    // target is '/dg-mobile.<build>.db' (or the legacy '/dg-mobile.db'), so strip the pool path
    // and the .db suffix and put .partial in their place. A gzip archive in progress gets its own
    // name (.gz.partial): its bytes are compressed, and must never be read as a plain prefix.
    const base = target.replace(/^\//, '').replace(/\.db$/, '');
    return `${base}${gzip ? '.gz' : ''}${SCRATCH_SUFFIX}`;
}
const SCRATCH_CHUNK = 4 * 1024 * 1024;

// Where sqlite-wasm puts the pool on disk: options.directory || "." + options.name (see
// installOpfsSAHPoolVfs), with the actual files one level deeper in .opaque/. Knowing this is what
// makes the startup probe cheap — see anyStoredFiles().
const POOL_DIR = '.' + POOL_NAME;
const OPAQUE_DIR = '.opaque';

// The shape this worker is written against. A file declaring anything else is not opened: the
// alternative is queries that almost fit, answering almost-right.
const SCHEMA_VERSION = 1;

// The server's numbers (configs/search/regex-limits.json). Left to the core's defaults a pattern had 1.6 s, and what it
// found by then was given as the whole answer: dhamm.* 2310 texts of 2420 on a desktop, none at a phone's speed.
const REGEX_LIMITS = { timeoutMs: 20000, maxRows: 80000 };

function dbNameFor(buildId) { return `${DB_PREFIX}${buildId}.db`; }

// Selectable packs (owner 2026-10-29): instead of one database, the main pack (root-ms: the Pali root, suttas, html,
// vocab) plus the packs the reader picked (translations, other root editions). Each is a ready file with its own fts,
// opened as main + ATTACH, so nothing is indexed on the device; removing a pack is unlinking its file. Stored as
// /dg-mobile.pack.<id>.<build>.db: the scratch files then share SCRATCH_PREFIX with the whole-db ones.
const PACK_PREFIX = '/dg-mobile.pack.';
const PACKS_MANIFEST = 'packs-manifest.json';
function packNameFor(id, build) { return `${PACK_PREFIX}${id}.${build}.db`; }
// { id: [{ name, build }] } — two builds of one pack when an update stopped between importing and unlinking.
function storedPacks(pool) {
    const out = {};
    for (const name of pool.getFileNames()) {
        if (!name.startsWith(PACK_PREFIX) || !name.endsWith('.db')) continue;
        const rest = name.slice(PACK_PREFIX.length, -'.db'.length), dot = rest.lastIndexOf('.');
        const id = rest.slice(0, dot);
        (out[id] = out[id] || []).push({ name, build: rest.slice(dot + 1) });
    }
    return out;
}
// The schemas the open library reads: ['main'] for one database, ['main', '<pack id>', ...] for packs.
let schemas = ['main'];
// Every pack open besides the main one, edition packs too (schemas lists only those with texts: checkPacks read it and
// never offered a changed ed-* pack as an update).
let openPackIds = new Set();
let openPackNames = new Set();   // the pack files `db` has open (set by openPacks)
function cancelledError() { return Object.assign(new Error('download cancelled'), { cancelled: true }); }
function nameToBuild(name) { return name.slice(DB_PREFIX.length, -'.db'.length); }

let db = null;
let ready = null;
let poolPromise = null;
// Cancellation, so a reader who started this by mistake — or is on mobile data — can stop it. The
// transfer has to be interrupted from outside the retry loop, and a cancel must NOT come back as a
// resumable partial: the scratch file goes too, or the next page load would quietly pick it up.
let cancelRequested = false;
let activeAbort = null;
// What the last transfer actually did: bytes handed to the pool, the size of the partial copy we
// wrote ourselves, and how many of OUR writes came up short. On a phone a SQLITE_CORRUPT at the end
// has several possible causes and no DevTools to look at, so the failure message carries these.
let lastTransferStats = null;

// While several packs download, each transfer's progress is turned into the whole job's (applyPacks).
let progressView = null;
function post(msg) {
    self.postMessage(progressView && msg.type === 'progress' ? progressView(msg) : msg);
}

// A query on the search index runs once per pack and the rows are joined: every pack has its own fts over its own
// texts, and rowids repeat across packs (rid is made unique for the iOS paging below). Every other query reads the
// TEMP VIEW `texts` openPacks() lays over all packs, so the core runs unchanged.
const RID_STRIDE = 2 ** 40;
function packedQuery(sql, params, from) {
    // `rowid AS rid` too: the TEMP VIEW has no real rowid (the plain regex scan reads it for paging).
    if (from.length < 2 || !/\bfts\b|\browid AS rid\b/.test(sql)) return [sql, params];
    const holes = (sql.match(/\?/g) || []).length;
    const branch = (s, i) => sql
        .replace(/\bFROM fts\b/g, `FROM "${s}".fts`)
        .replace(/\b(FROM|JOIN) texts\b/g, `$1 "${s}".texts`)
        .replace(/\browid AS rid\b/g, `(rowid + ${i * RID_STRIDE}) AS rid`);
    return [from.map(branch).join('\nUNION ALL\n'), from.flatMap(() => params.slice(0, holes))];
}

// dg-node's core was written against node:sqlite's prepare().all()/.get(). sqlite-wasm's oo1 API
// is equivalent but spelled differently, so this is the whole adapter. Kept deliberately thin: if
// it ever needs to reshape a result, the core has stopped being portable and that is worth
// noticing rather than smoothing over.
function nodeSqliteShim(oo1db, from = ['main']) {
    return {
        jsRegexp: !!oo1db.jsRegexp,
        prepare(rawSql) {
            const fit = params => packedQuery(rawSql, params, from);
            return {
                all: (...params) => oo1db.selectObjects(...fit(params)),
                get: (...params) => oo1db.selectObject(...fit(params)),
                // node:sqlite's stmt.iterate(): the regex scan (core regexKeywordRows) walks its rows one by one and stops at a
                // deadline. Its absence made every regex search fail with the generic "check your query".
                iterate: function* (...rawParams) {
                    const [sql, params] = fit(rawParams);
                    if (typeof oo1db.prepare === 'function') {                    // sqlite-wasm: step the statement
                        const st = oo1db.prepare(sql);
                        try {
                            if (params.length) st.bind(params);
                            while (st.step()) yield st.get({});
                        } finally { st.finalize(); }
                        return;
                    }
                    // The native handle (iOS) only answers whole queries: pages of 20000 rows by the rid the core's query carries.
                    let last = -1, page;
                    do {
                        page = oo1db.selectObjects(`SELECT * FROM (${sql}) WHERE rid > ? ORDER BY rid LIMIT 20000`, [...params, last]);
                        for (const row of page) { last = row.rid; yield row; }
                    } while (page.length === 20000);
                },
            };
        },
        function(name, opts, fn) {
            // arity from fn itself: the (_ctx, ...args) wrapper has length 1, so SQLite registered the
            // function with the wrong argument count and every regex search failed
            // ("wrong number of arguments to function regexp_test()").
            oo1db.createFunction(name, (_ctx, ...args) => fn(...args), { arity: fn.length, deterministic: !!opts?.deterministic });
        },
    };
}

// Streams the database straight into OPFS. The pool's importDb() takes a callback and writes each
// chunk as it arrives, so the file never exists as one 170MB buffer — which is the difference
// between working on a phone and not.
// fetch()/ReadableStream have no built-in timeout: a mobile network that drops a connection
// without sending so much as a RST (common on cellular, and on Wi-Fi<->cellular handoff) leaves
// reader.read() awaiting a chunk that will never arrive — no error, nothing to catch, just a
// download that silently stops moving forever. STALL_MS bounds how long any single read may take;
// past it the fetch is aborted and the whole thing is retried rather than left hanging.
const STALL_MS = 15000;
const ANSWER_MS = 30000;   // to the response's headers: a slow connection takes longer to answer than to go on
const MAX_ATTEMPTS = 6;
const MANIFEST_TIMEOUT_MS = 8000;
// Retrying instantly into a connection that just dropped tends to hit the same dead spot again.
// Backoff is capped low (network conditions on a phone change in seconds, not minutes) and jitter
// keeps a whole fleet of readers from retrying in lockstep against the same server.
const RETRY_BACKOFF_MS = attempt => Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 500);

// Seen in production before (see the comment on DB_PREFIX above): mobile-data/dg-mobile.db on the
// server has, at least once, ended up symlinked to dg-node's own full dg.db — every language,
// several times the size of the ru+en slice this app expects — rather than the slice
// build-app-db.js is supposed to publish. That is a server-side mistake no client-side retry can
// fix, and left unchecked it reads as this app quietly downloading an ever-growing, seemingly
// made-up number rather than what it is: a real transfer of the wrong file. OVERSHOOT_FACTOR bounds
// how much more than the manifest promised is tolerated before that is called out directly instead
// of continuing (compressed responses can legitimately run a little over, so this is not 1.0).
const OVERSHOOT_FACTOR = 1.5;

// AbortController.abort() is the textbook way to interrupt a stuck reader.read(), but on-device
// testing showed it does not reliably do that in this WebView's Chromium build: a read that never
// gets a chunk stays pending forever even after abort() is called on it, silently — no
// AbortError, nothing to catch, the watchdog fires and nothing happens. So a stall is no longer
// detected by racing the read against an abort signal; it is detected by racing it against a
// plain setTimeout Promise, which needs no cooperation from fetch/ReadableStream at all to win.
// The abandoned read (and the fetch behind it) may keep running in the background after this
// races it out, uselessly — cancel()/abort() are still called on the way out as a best effort,
// but nothing here waits on them, since that would reintroduce exactly this bug one level up.
function readWithTimeout(reader, ms) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(Object.assign(new Error(`no data for ${ms / 1000}s`), { name: 'AbortError' }));
        }, ms);
        reader.read().then(
            result => { clearTimeout(timer); resolve(result); },
            err => { clearTimeout(timer); reject(err); },
        );
    });
}

// expectedWireBytes/expectedDbBytes differ only for a gzipped download: the manifest's bytes_gz
// (what actually crosses the network, checked against Content-Length before reading anything) vs
// its bytes (what the file is once DecompressionStream — native, no library — expands it, checked
// against what importDb actually receives). For a plain download both are the same number.

// --- resumable downloads (see point 2 of the header) ---------------------------------------
//
// A worker is the only place OPFS hands out synchronous access handles, which is exactly what the
// scratch file needs: append the bytes as they arrive, read them back on the next attempt.

async function opfsRoot() {
    return navigator.storage.getDirectory();
}

// How much of an earlier interrupted attempt is still parked on disk (0 when there is none).
// Used before choosing a file to fetch: a resumed transfer must be the plain one, because a gzip
// stream cannot be continued from a byte offset.
async function partialBytes(scratchName) {
    try {
        const root = await opfsRoot();
        const handle = await root.getFileHandle(scratchName); // no create: absent means "nothing to resume"
        const file = await handle.getFile();
        return file.size || 0;
    } catch (e) { return 0; }
}

async function openScratch(scratchName) {
    const root = await opfsRoot();
    const handle = await root.getFileHandle(scratchName, { create: true });
    // A worker that was just terminated (app.js retries a refused download with a fresh worker, a tab
    // hands the library over) keeps its handle for a moment. Opening at once failed with "Access
    // Handles cannot be created if there is another open Access Handle" — so wait that out, briefly.
    const busy = e => e && (e.name === 'NoModificationAllowedError' || /Access Handle/.test(e.message || ''));
    for (let tries = 1; ; tries++) {
        try {
            // Newer Chrome wants the options bag; older builds reject it. Both are in the wild.
            try { return await handle.createSyncAccessHandle({ mode: 'readwrite' }); }
            catch (e) { if (busy(e)) throw e; return await handle.createSyncAccessHandle(); }
        } catch (e) {
            if (!busy(e) || tries >= 20) throw e; // ~10s: a live download in another tab really has it
            await new Promise(resolve => setTimeout(resolve, 500));
        }
    }
}

// The scratch handle is closed by downloadInto on the cancel path; this only removes the file, so a
// later page load has nothing to resume from.
async function dropScratchAfterCancel(scratchName) {
    try { await (await opfsRoot()).removeEntry(scratchName); } catch (e) { /* already gone */ }
}

async function dropScratch(scratch, scratchName) {
    try { scratch.close(); } catch (e) { /* already closed */ }
    try { await (await opfsRoot()).removeEntry(scratchName); } catch (e) { /* already gone */ }
}

// Bytes of an unfinished download already on disk, whichever build they belong to. Cheap: OPFS
// directory entries only — no pool, no wasm, no manifest. This is what lets a page that was reloaded
// (or a browser that was restarted) pick a download back up on its own instead of pretending the
// reader never asked.
async function partialBytesAny() {
    let total = 0;
    try {
        const root = await opfsRoot();
        for await (const [name, handle] of root) {
            if (handle.kind !== 'file') continue;
            if (!name.startsWith(SCRATCH_PREFIX) || !name.endsWith(SCRATCH_SUFFIX)) continue;
            try { total += (await handle.getFile()).size || 0; } catch (e) { /* unreadable — ignore */ }
        }
    } catch (e) { /* no OPFS enumeration available */ }
    return total;
}

// A partial file is only meaningful for the build it came from (it gets prepended to that build's
// file). Anything left over from a different build is deleted when a download starts, so the
// scratch directory cannot grow by 170MB every time the corpus is rebuilt.
async function cleanScratchExcept(keepName) {
    const keep = [].concat(keepName);   // packs keep one partial copy each
    try {
        const root = await opfsRoot();
        for await (const name of root.keys()) {
            if (keep.includes(name)) continue;
            if (name.startsWith(SCRATCH_PREFIX) && name.endsWith(SCRATCH_SUFFIX)) {
                try { await root.removeEntry(name); } catch (e) { /* ignore */ }
            }
        }
    } catch (e) { /* no OPFS enumeration — nothing to clean */ }
}

// Phase 1 of downloadArchiveThenImport below, for any file; also the offline voices' transfer (op 'files'). `urls`: the servers
// that have it, the next one tried when one fails. `resume`: may a cut file be continued - not one that nothing can check at the
// end, it may go on from another server than it began on. Returns with the whole file in `scratch`, left open; a throw closes it.
async function fetchToScratch(urls, scratch, scratchName, expectedWireBytes, resume) {
    const MB = n => Math.round(n / 1048576);
    let server = 0, unanswered = 0;
    const gone = new Set();
    for (let attempt = 1; ; attempt++) {
        if (cancelRequested) { try { scratch.close(); } catch (_) {} throw cancelledError(); }
        let have = scratch.getSize();
        if (expectedWireBytes && have > expectedWireBytes) { scratch.truncate(0); have = 0; } // not this archive
        if (expectedWireBytes && have === expectedWireBytes) break; // already all here from an earlier visit
        if (have && !resume) { scratch.truncate(0); have = 0; }
        const url = urls[server % urls.length];
        const fileName = String(url).split('?')[0].split('/').pop() || 'dg.db.gz';
        const controller = new AbortController();
        activeAbort = controller;
        let reader = null;
        try {
            console.log(`[dg-offline] attempt ${attempt}: ${have} of ${expectedWireBytes || '?'} archive bytes already on disk`);
            // The app's own copy of the archive (native download, a Capacitor file URL) is not asked for a range: Capacitor's
            // file server answers every Range with the whole file as a 206, which would be glued on at the wrong offset. Without
            // it the answer is a 200 and the start-over branch below takes it - a local file costs nothing to read again.
            const localCopy = url.indexOf('/_capacitor_file_/') !== -1;
            // An older browser asks a foreign server's leave to send Range (CORS), and one that never heard of it refuses: no
            // server answered at all, so once more without it - a whole answer starts the file over, no answer costs nothing.
            const plain = urls.length > 1 && unanswered >= urls.length;
            // a server or network that takes the request and never answers: no read to time out yet, the bar stood still for good
            const response = await withTimeout(fetch(url, {
                signal: controller.signal,
                headers: have > 0 && !localCopy && !plain ? { Range: `bytes=${have}-` } : undefined,
            }), ANSWER_MS);
            unanswered = -Infinity;
            // gone from the server (an old pack, or a manifest ahead of its files): no use trying again, and named by its own
            // file - a pack's 404 was reported as "dg.db.gz", six times over (f3-ultra's review 2026-11-01)
            if ([403, 404, 410].includes(response.status)) {
                gone.add(url);
                throw Object.assign(new Error(`${fileName}: HTTP ${response.status}`), { mismatch: gone.size === urls.length });
            }
            if (!response.ok) throw new Error(`${fileName}: HTTP ${response.status}`);
            // 200 to a Range request: the server ignored it or the file changed — start over.
            if (have > 0 && response.status === 200) { scratch.truncate(0); have = 0; }
            const total = expectedWireBytes || (have + (Number(response.headers.get('Content-Length')) || 0));
            if (expectedWireBytes && have + (Number(response.headers.get('Content-Length')) || 0) > expectedWireBytes * OVERSHOOT_FACTOR) {
                throw Object.assign(new Error(`${fileName}: server offered more than the ${MB(expectedWireBytes)}MB ` +
                    `the manifest promised — check mobile-data on the server, it may point at the wrong file`), { mismatch: true });
            }
            reader = response.body.getReader();
            let at = have, lastReport = 0;
            for (;;) {
                const { done, value } = await readWithTimeout(reader, STALL_MS);
                if (done) break;
                const wrote = scratch.write(value, { at });
                if (wrote !== value.byteLength) {
                    throw new Error(`${fileName}: the browser storage did not accept the archive bytes (out of space?)`);
                }
                at += wrote;
                const now = Date.now();
                if (now - lastReport > 200) {
                    lastReport = now;
                    post({ type: 'progress', loaded: at, total, phase: 'download', resumed: have || undefined });
                }
            }
            scratch.flush();
            if (expectedWireBytes && at !== expectedWireBytes) {
                throw new Error(`${fileName}: stream ended after ${MB(at)}MB of ${MB(expectedWireBytes)}MB — connection likely dropped mid-transfer`);
            }
            activeAbort = null;
            break;
        } catch (e) {
            unanswered++;
            // the next server, unless this one was on the way and the rest can be asked of it
            if (!(resume && scratch.getSize() > have)) server++;
            // a full disk does not get better by trying again: said at once
            if (e && (e.name === 'QuotaExceededError' || /out of space/.test(e.message))) e = Object.assign(new Error(`${fileName}: out of space`), { mismatch: true });
            if (cancelRequested) {
                controller.abort();
                if (reader) reader.cancel().catch(() => {});
                await dropScratch(scratch, scratchName);
                activeAbort = null;
                throw cancelledError();
            }
            if (e && e.mismatch) { activeAbort = null; try { scratch.close(); } catch (_) {} throw e; }
            const stalled = e && e.name === 'AbortError';
            controller.abort();
            if (reader) reader.cancel().catch(() => {});
            if (attempt >= MAX_ATTEMPTS) {
                // Give up for now, keeping every byte: the next attempt (a later visit continues by
                // itself, see app.js) asks only for the rest.
                activeAbort = null;
                try { scratch.close(); } catch (_) {}
                throw stalled ? new Error(`${fileName}: stalled (no data for ${STALL_MS / 1000}s), gave up after ${MAX_ATTEMPTS} attempts`) : e;
            }
            post({ type: 'progress', loaded: 0, total: 0, phase: 'download', retrying: attempt + 1, resumed: scratch.getSize() });
            await new Promise(resolve => setTimeout(resolve, RETRY_BACKOFF_MS(attempt)));
        }
    }
}

// The gzip archive, in two phases like any download manager (owner: "скачиваешь архив, докачиваешь
// когда надо, останавливаешь когда не надо, а когда он полностью лежит — разархивируешь"):
//   1. the archive itself lands in OPFS (scratchName). Any interruption — a closed tab, a dropped
//      connection, a later visit — continues with a Range request from the byte it stopped at;
//   2. once it is complete, it is unpacked from disk into the pool. No network in this phase.
// Unpacking on the fly while downloading (what this worker did before) left nothing to resume from:
// the compressed bytes were never kept, so every interruption restarted the whole archive.
async function downloadArchiveThenImport(pool, url, name, expectedWireBytes, expectedDbBytes, scratchName) {
    const scratch = await openScratch(scratchName);

    // Phase 1: the archive.
    await fetchToScratch([url], scratch, scratchName, expectedWireBytes, true);

    // Phase 2: unpack the complete archive from disk into the pool.
    const MB = n => Math.round(n / 1048576);
    post({ type: 'progress', loaded: 0, total: 0, phase: 'import' });
    const size = scratch.getSize();
    let readAt = 0;
    const archive = new ReadableStream({
        pull(ctrl) {
            if (cancelRequested) { ctrl.error(cancelledError()); return; }
            if (readAt >= size) { ctrl.close(); return; }
            const buf = new Uint8Array(Math.min(SCRATCH_CHUNK, size - readAt));
            const n = scratch.read(buf, { at: readAt });
            if (n <= 0) { ctrl.error(new Error('dg.db.gz: the downloaded archive could not be read back')); return; }
            readAt += n;
            ctrl.enqueue(buf.subarray(0, n));
        },
    });
    const reader = archive.pipeThrough(new DecompressionStream('gzip')).getReader();
    let loaded = 0;
    let loadedBytes;
    try {
        loadedBytes = await pool.importDb(name, async () => {
            let chunk;
            // gzip verifies its own CRC: a decode error is the archive itself being bad.
            try { chunk = await reader.read(); } catch (e) { throw Object.assign(e, { badArchive: true }); }
            const { done, value } = chunk;
            if (done) return undefined;
            loaded += value.byteLength;
            if (expectedDbBytes && loaded > expectedDbBytes * OVERSHOOT_FACTOR) {
                throw Object.assign(new Error(`dg.db.gz: unpacks past ${MB(expectedDbBytes)}MB — not the published database`), { mismatch: true });
            }
            return value;
        });
    } catch (e) {
        reader.cancel().catch(() => {});
        // Only a bad archive (or a cancel) is thrown away. Anything else — no room while unpacking, an
        // I/O hiccup — keeps the complete archive: the next attempt unpacks it again, no download.
        if (cancelRequested || (e && (e.badArchive || e.mismatch))) await dropScratch(scratch, scratchName);
        else { try { scratch.close(); } catch (_) {} }
        if (cancelRequested) throw cancelledError();
        throw e;
    }
    if (expectedDbBytes && loadedBytes !== expectedDbBytes) {
        await dropScratch(scratch, scratchName);
        throw new Error(`dg.db.gz: unpacked ${MB(loadedBytes)}MB, expected ${MB(expectedDbBytes)}MB — the archive was damaged and will be downloaded again`);
    }
    console.log(`[dg-offline] unpacked ${loadedBytes} bytes from a ${size}-byte archive`);
    lastTransferStats = { fed: loadedBytes, expected: expectedDbBytes || null, scratchSize: size, scratchShortWrites: 0 };
    post({ type: 'progress', loaded: expectedDbBytes || loadedBytes, total: expectedDbBytes || loadedBytes, phase: 'download', done: false });
    try { scratch.close(); } catch (_) {} // removed by fetchCurrent once the library has opened
    activeAbort = null;
    return loadedBytes;
}

async function downloadInto(pool, url, name, expectedWireBytes, expectedDbBytes, gzip, scratchName, resumable) {
    // Room for the archive next to the database: download it whole (resumable), then unpack.
    if (gzip && resumable !== false) {
        return downloadArchiveThenImport(pool, url, name, expectedWireBytes, expectedDbBytes, scratchName);
    }
    const phase = 'download';
    const useScratch = resumable !== false;
    const scratch = useScratch ? await openScratch(scratchName) : null;
    let scratchShortWrites = 0;

    for (let attempt = 1; ; attempt++) {
        if (cancelRequested) { if (scratch) { try { scratch.close(); } catch (_) {} } throw cancelledError(); }
        const controller = new AbortController();
        activeAbort = controller;
        let reader = null;

        try {
            // What an earlier attempt already paid for. gzip transfers are never resumed (a
            // compressed stream has no meaningful byte offset to continue from), so they always
            // start from zero.
            const have = (gzip || !scratch) ? 0 : scratch.getSize();
            console.log(`[dg-offline] attempt ${attempt}: ${have} bytes already on disk`);
            const response = await withTimeout(fetch(url, {
                signal: controller.signal,
                headers: have > 0 ? { Range: `bytes=${have}-` } : undefined,
            }), ANSWER_MS);
            if (!response.ok) throw new Error(`dg-mobile.db: HTTP ${response.status}`);
            // A 200 answering a Range request means the server ignored it, or the file changed
            // under us. The body starts at zero, so the prefix we hold is worthless — drop it
            // rather than glue two different beginnings together.
            if (have > 0 && scratch && response.status === 200) scratch.truncate(0);
            const resumedFrom = (have > 0 && response.status === 206) ? have : 0;
            const remaining = Number(response.headers.get('Content-Length')) || 0;
            // The denominator. Content-Length alone is not enough: a chunked response (nginx
            // proxying without buffering, an older deploy that has not got the per-route
            // Content-Length/compression fix) has none, and then total was 0 — the card fell back
            // to an indeterminate bar with no percentage and no "X of Y MB" anywhere, so the
            // reader could not tell whether a 509MB transfer was 5% or 95% done (owner, on the
            // device, twice). The published manifest states the size, and it is the same file, so
            // it is the honest fallback; the overshoot check above still uses the manifest to
            // catch a server serving the wrong file entirely.
            const total = (resumedFrom + remaining) || expectedDbBytes || expectedWireBytes || 0;
            if (expectedWireBytes && total && total > expectedWireBytes * OVERSHOOT_FACTOR) {
                throw Object.assign(
                    new Error(`dg-mobile.db: server offered ${Math.round(total / 1048576)}MB, ` +
                        `manifest promised ${Math.round(expectedWireBytes / 1048576)}MB — ` +
                        `check mobile-data/dg-mobile.db on the server, it may point at the wrong file`),
                    { mismatch: true });
            }

            // What the reader is warned about before agreeing to a download is what crosses their
            // connection — for a gzipped response that's wireLoaded/expectedWireBytes, not the
            // (larger) decompressed count importDb receives. wireLoaded is read off the compressed
            // side via a counting TransformStream spliced in front of DecompressionStream; its
            // flush() fires exactly when the network side is exhausted, which is also the honest
            // point to stop calling this "downloading" — what is left is unpacking an already-
            // fully-arrived file, not more network.
            let wireLoaded = 0, networkDone = !gzip;
            let body = response.body;
            if (gzip) {
                const counting = new TransformStream({
                    transform(chunk, controller) { wireLoaded += chunk.byteLength; controller.enqueue(chunk); },
                    flush() { networkDone = true; },
                });
                body = response.body.pipeThrough(counting).pipeThrough(new DecompressionStream('gzip'));
            }
            reader = body.getReader();
            let loaded = 0, lastReport = 0;
            // Where the replayed prefix ends and the network part begins: `readFrom` walks the
            // scratch file, `writeAt` appends what this attempt receives so the NEXT one can
            // resume from further along, and `loaded` counts what importDb has actually been fed.
            let readFrom = 0;
            let writeAt = resumedFrom;

            const loadedBytes = await pool.importDb(name, async () => {
                if (readFrom < resumedFrom) {
                    const size = Math.min(SCRATCH_CHUNK, resumedFrom - readFrom);
                    const buf = new Uint8Array(size);
                    const n = scratch.read(buf, { at: readFrom });
                    if (n <= 0) throw new Error('dg-mobile.db: the partial copy could not be read back');
                    readFrom += n;
                    loaded += n;
                    return buf.subarray(0, n);
                }
                const { done, value } = await readWithTimeout(reader, STALL_MS);
                if (done) return undefined;
                if (!gzip && scratch) {
                    // Best effort for the transfer (a failed scratch write costs the next attempt its
                    // resume, never this one) — but COUNTED, because a short write here is the first
                    // sign of a storage layer that is not taking what it is given, and that is what
                    // turns into SQLITE_CORRUPT a moment later.
                    try {
                        const wrote = scratch.write(value, { at: writeAt });
                        if (wrote !== value.byteLength) scratchShortWrites++;
                    } catch (e) { scratchShortWrites++; }
                }
                writeAt += value.byteLength;
                loaded += value.byteLength;
                if (expectedDbBytes && loaded > expectedDbBytes * OVERSHOOT_FACTOR) {
                    throw Object.assign(
                        new Error(`dg-mobile.db: past ${Math.round(loaded / 1048576)}MB with only ` +
                            `${Math.round(expectedDbBytes / 1048576)}MB promised — ` +
                            `check mobile-data/dg-mobile.db on the server, it may point at the wrong file`),
                        { mismatch: true });
                }
                const now = Date.now();
                if (now - lastReport > 200) {
                    lastReport = now;
                    if (!gzip) {
                        post({ type: 'progress', loaded, total, phase });
                    } else if (networkDone) {
                        post({ type: 'progress', loaded: 0, total: 0, phase: 'import' });
                    } else {
                        post({ type: 'progress', loaded: wireLoaded, total: expectedWireBytes || total, phase });
                    }
                }
                return value;
            });
            // reader.read() returning {done: true} is the NORMAL, successful end of a stream — but
            // a dropped connection can also produce exactly that with no error at all (observed:
            // a from-scratch download that silently stopped 55% in, same exact byte count on a
            // repeat attempt, no stall, no exception, just an early "done"). Nothing above this
            // point ever checked the received count against what the manifest promised, so a
            // truncated file went straight to inspect()/SQLite as if it had arrived whole — the
            // resulting SQLITE_CORRUPT, several layers removed from "the download stopped early",
            // is what a reader actually saw. Treated as retryable (not `mismatch: true`, which is
            // reserved for "the server is serving the wrong file entirely") since an ordinary retry
            // already succeeds once the connection is good again.
            if (expectedDbBytes && loadedBytes !== expectedDbBytes) {
                throw new Error(`dg-mobile.db: stream ended after ${Math.round(loadedBytes / 1048576)}MB, ` +
                    `expected ${Math.round(expectedDbBytes / 1048576)}MB — connection likely dropped mid-transfer`);
            }
            console.log(`[dg-offline] attempt ${attempt}: imported ${loadedBytes} bytes`);
            // NOT done:true. The card says "Library ready" on done, and posting it here made the
            // page claim success before the file had been opened — the reader then saw "готово"
            // followed by an error, and settings still saying "Not downloaded" (owner's phone).
            // The real done is posted by fetchCurrent() once the library is actually open.
            post({ type: 'progress', loaded, total: gzip ? (expectedDbBytes || 0) : total, phase, done: false });
            // The whole file is in the pool now; the scratch copy has no further purpose and 170MB
            // of it sitting in OPFS would be the reader's storage quietly halved.
            lastTransferStats = {
                fed: loadedBytes,
                expected: expectedDbBytes || null,
                scratchSize: scratch ? scratch.getSize() : null,
                scratchShortWrites,
            };
            if (scratch) await dropScratch(scratch, scratchName);
            activeAbort = null;
            return loadedBytes;
        } catch (e) {
            if (cancelRequested) {
                // The reader said stop: no retry, and no scratch left behind for a later page load.
                controller.abort();
                if (reader) reader.cancel().catch(() => {});
                if (scratch) await dropScratch(scratch, scratchName);
                activeAbort = null;
                throw cancelledError();
            }
            if (e && e.mismatch) { activeAbort = null; if (scratch) { try { scratch.close(); } catch (_) {} } throw e; } // a server misconfiguration, not a network blip — retrying serves nobody
            const stalled = e && e.name === 'AbortError';
            controller.abort();
            if (reader) reader.cancel().catch(() => {});
            if (attempt >= MAX_ATTEMPTS) {
                // Give up, but keep the scratch file: a later retry (the reader pressing the
                // button again, or a better connection) continues from here instead of 0.
                activeAbort = null;
                if (scratch) { try { scratch.close(); } catch (_) {} }
                throw stalled
                    ? new Error(`dg-mobile.db: stalled (no data for ${STALL_MS / 1000}s), ` +
                        `gave up after ${MAX_ATTEMPTS} attempts`)
                    : e;
            }
            // importDbChunked() (sqlite-wasm) already removes the partial file on the exception
            // this abort caused, so the next attempt starts clean — nothing to unlink here.
            // `resumed` is what the NEXT attempt will ask the server for — the bytes already on
            // disk. Reported so "did the retry resume or start over" is answerable from the UI/logs
            // instead of by watching the network.
            post({ type: 'progress', loaded: 0, total: 0, phase, retrying: attempt + 1, resumed: scratch ? scratch.getSize() : 0 });
            await new Promise(resolve => setTimeout(resolve, RETRY_BACKOFF_MS(attempt)));
        }
    }
}

// Installing the VFS is cheap and idempotent per worker, and both status and open need it —
// status so the page can decide whether to ask about network use before anything is downloaded.
function getPool() {
    // The memo must NOT survive a failure. While another document holds the exclusive handles the
    // install throws NoModificationAllowedError, and a remembered rejection meant that a tab which
    // was handed the library a second later kept failing instantly — it never tried again (second tab
    // stayed server-backed for good, with "the other tab released the offline library — taking it
    // over" in the log and nothing happening afterwards).
    poolPromise = poolPromise || (async () => {
        const sqlite3 = await sqlite3InitModule({ print: () => {}, printErr: () => {} });
        // opfs-sahpool, not the plain "opfs" VFS: the latter needs the page to be cross-origin
        // isolated (COOP/COEP headers), which a Capacitor WebView does not give us.
        return sqlite3.installOpfsSAHPoolVfs({ name: POOL_NAME, initialCapacity: 6 });
    })().catch((e) => {
        poolPromise = null;   // let the next attempt try the storage for real
        throw e;
    });
    return poolPromise;
}

// Every dg-mobile file the pool holds, newest naming first. More than one means an update was
// interrupted between importing the new file and unlinking the old — normal, and resolved by
// opening them in turn until one proves sound.
function storedDatabases(pool) {
    return pool.getFileNames()
        .filter(n => n === LEGACY_DB_NAME || (n.startsWith(DB_PREFIX) && n.endsWith('.db') && !n.startsWith(PACK_PREFIX)))
        .sort((a, b) => (a === LEGACY_DB_NAME ? 1 : 0) - (b === LEGACY_DB_NAME ? 1 : 0));
}

// What makes a stored file usable is that the reader can read from it — everything else is
// bookkeeping. A truncated import fails the first query here, which is where that should surface,
// rather than as a blank reader later.
//
// Missing provenance is deliberately NOT a rejection. Copies published before meta existed are
// already on devices; they read perfectly well and simply cannot say which build they are, so they
// are kept and treated as out of date. Their owner is then offered the current build instead of
// silently losing the 170MB they already downloaded.
function inspect(pool, name) {
    let handle = null;
    try {
        handle = new pool.OpfsSAHPoolDb(name);
        handle.selectObject('SELECT count(*) c FROM suttas');

        let meta = {};
        try {
            for (const row of handle.selectObjects('SELECT key, value FROM meta')) meta[row.key] = row.value;
        } catch (e) { meta = {}; }

        if (meta.schema_version && Number(meta.schema_version) !== SCHEMA_VERSION) {
            handle.close();
            return { name, ok: false, reason: `schema ${meta.schema_version} != ${SCHEMA_VERSION}` };
        }
        // A file saved under a build id it does not carry is a download that stopped partway and
        // happened to leave valid pages behind.
        if (name !== LEGACY_DB_NAME && meta.build_id !== nameToBuild(name)) {
            handle.close();
            return { name, ok: false, reason: 'incomplete download' };
        }
        return { name, ok: true, meta, handle };
    } catch (e) {
        if (handle) { try { handle.close(); } catch (_) {} }
        return { name, ok: false, reason: e.message };
    }
}

function adopt(candidate, from = ['main']) {
    db = candidate.handle;
    schemas = from;
    openPackNames = new Set();
    openPackIds = new Set();
    core.init({ searchDb: nodeSqliteShim(db, from), DG_OFFLINE: '/offline-data/dhammagift', limits: REGEX_LIMITS });

    // The same in-memory sutta index initServer() builds on the server, from the same query.
    const skeleton = {};
    for (const row of db.selectObjects('SELECT id, category, dir_path, title, mr FROM suttas')) {
        skeleton[row.id] = { category: row.category, dir_path: row.dir_path, title: row.title, mr: row.mr };
    }
    core.setSkeleton(skeleton);
    return Object.keys(skeleton).length;
}

// Downloads the current build and adopts it, leaving whatever was open until the new file is
// proven — a failed update must cost a reader nothing, and a reader who is mid-download is still
// reading from the old copy. Peak storage is two databases; the alternative is losing the only one.
// A 170-500MB download is expensive enough that failing it for lack of room should be said BEFORE
// it starts, not discovered page by page. Peak usage is the database plus its resumable partial
// copy (a retry replays the prefix while the network part appends), so ~2.1x the file, plus a
// little headroom for SQLite's own temp use. estimate() is advisory — a browser is free to lie,
// and the integrity check after the download is the backstop; this only spares the reader the
// download.
// Appended to a corruption message: the one number that explains it and the one thing to do.
function storageHint(plan) {
    const t = lastTransferStats;
    const facts = t ? ` [received ${Math.round(t.fed / 1048576)}MB` +
        (t.expected ? ` of ${Math.round(t.expected / 1048576)}MB` : '') +
        `, partial copy ${t.scratchSize === null ? 'none' : Math.round(t.scratchSize / 1048576) + 'MB'}` +
        (t.scratchShortWrites ? `, ${t.scratchShortWrites} short write(s) by this page` : '') + `]` : '';
    if (!plan || !plan.freeBytes) return facts;
    return facts + ` (device reports ${Math.round(plan.freeBytes / 1048576)}MB free, this download ` +
        `wanted about ${Math.round(plan.neededBytes / 1048576)}MB)`;
}

// How much room this download needs: the database plus its resumable partial copy (the archive
// for gzip). There is one way to download — resume, then unpack — so when that does not fit the
// reader is told how much to free, before anything is transferred.
// `copyBytes` is what the partial copy holds at its largest: the whole database again for a plain
// transfer, only the archive (~1/3 of it) for a gzip one - less what of it is on disk already: that is no longer free,
// and counting it again refused to finish a download for which there was room.
async function storagePlanFor(dbBytes, copyBytes) {
    if (!dbBytes) return { mode: 'resume', freeBytes: null, neededBytes: null };
    let est;
    try { est = await navigator.storage.estimate(); } catch (e) { return { mode: 'resume', freeBytes: null, neededBytes: null }; }
    if (!est || !est.quota) return { mode: 'resume', freeBytes: null, neededBytes: null };
    const free = est.quota - (est.usage || 0);
    const headroom = 32 * 1048576;
    const resumeNeeds = Math.ceil(dbBytes + (copyBytes ?? dbBytes) * 1.1) + headroom;
    if (free >= resumeNeeds) {
        if (await roomIsReal(resumeNeeds)) return { mode: 'resume', freeBytes: free, neededBytes: resumeNeeds };
        throw new Error(`not enough storage for the offline library: this browser reports ` +
            `${Math.round(free / 1048576)}MB free but cannot hold ${Math.round(resumeNeeds / 1048576)}MB ` +
            `(a private window keeps site data in memory)`);
    }
    throw new Error(`not enough storage for the offline library: about ` +
        `${Math.round(resumeNeeds / 1048576)}MB of free space is needed, this browser allows ` +
        `${Math.round(free / 1048576)}MB more (quota ${Math.round(est.quota / 1048576)}MB) — free up space and try again`);
}

// estimate() can lie: a Chrome incognito window reports gigabytes but its in-memory OPFS holds ~600MB,
// and writes past that come back short — the pool ignores that and the library ends up SQLITE_CORRUPT.
// Growing an empty file to the needed size is instant where the room is real (sparse on disk) and
// silently stays at 0 where it is not, so the reader is told before anything is downloaded.
async function roomIsReal(bytes) {
    const probe = 'room-probe.tmp';
    let root, h;
    try {
        root = await navigator.storage.getDirectory();
        h = await (await root.getFileHandle(probe, { create: true })).createSyncAccessHandle();
        h.truncate(bytes);
        return h.getSize() >= bytes;
    } catch (e) {
        return true; // the probe itself failed — not evidence of no room, the download decides
    } finally {
        try { if (h) { h.truncate(0); h.close(); } } catch (_) {}
        try { if (root) await root.removeEntry(probe); } catch (_) {}
    }
}

// What can be checked WITHOUT reading the whole file: the table we are about to depend on exists and
// has rows, and the file SQLite sees is not shorter than the manifest promised (a transfer that ran
// out of room produces exactly that). Returns null when nothing is wrong.
function checkCheap(handle, expectedBytes) {
    try {
        const suttas = handle.selectObject('SELECT count(*) c FROM suttas');
        if (!suttas || !suttas.c) return 'no suttas table';
    } catch (e) {
        return e.message;
    }
    if (expectedBytes) {
        try {
            const pages = handle.selectObject('PRAGMA page_count');
            const size = handle.selectObject('PRAGMA page_size');
            const bytes = (pages && pages.page_count ? pages.page_count : 0) *
                          (size && size.page_size ? size.page_size : 0);
            // Only "shorter than promised" — page_count*page_size is not guaranteed to equal the file
            // size byte for byte, and a false rejection would be worse than this check is worth.
            if (bytes && bytes < expectedBytes) return `only ${bytes} of ${expectedBytes} bytes`;
        } catch (e) { /* no page_count — the count(*) above is what matters */ }
    }
    return null;
}

// Runs after the library is already usable. On failure the file is dropped, the worker forgets it and
// the page is told, so the reader falls back to the server instead of reading a holey database.
function scheduleFullCheck(pool, name) {
    setTimeout(() => {
        const t0 = Date.now();
        const result = checkIntegrity(pool, name);
        console.log(`[dg-offline] full check after install: ${result} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
        if (result === 'ok') return;
        post({ type: 'library-invalid', reason: result });
        try { pool.unlink(name); } catch (_) {}
        if (db) { try { db.close(); } catch (_) {} db = null; }
        ready = null;
    }, 500);
}

// 'ok' or the first problem SQLite names. quick_check() walks every page — the point is to touch
// pages the reader's first query would not (a hole in the middle of a table nobody has searched
// yet is exactly the case a cheap count(*) cannot see).
function checkIntegrity(pool, name) {
    let handle = null;
    try {
        handle = new pool.OpfsSAHPoolDb(name);
        const row = handle.selectObject('PRAGMA quick_check');
        if (!row) return 'no result';
        const value = row.quick_check !== undefined ? row.quick_check : Object.values(row)[0];
        return value === undefined ? 'no result' : value;
    } catch (e) {
        return e.message;
    } finally {
        if (handle) { try { handle.close(); } catch (_) {} }
    }
}

async function fetchCurrent(pool, distBase, args) {
    cancelRequested = false; // a fresh attempt clears any earlier cancel
    const manifest = await fetchManifest(distBase);
    if (manifest && Number(manifest.schema_version) !== SCHEMA_VERSION) {
        throw new Error(
            `published database is schema ${manifest.schema_version}, this app reads ${SCHEMA_VERSION}` +
            ` — update the app`);
    }
    // Without a manifest the build id is unknown until the file is here, so it lands under the
    // legacy name. That keeps an older server (one publishing no manifest) working.
    const target = manifest && manifest.build_id ? dbNameFor(manifest.build_id) : LEGACY_DB_NAME;
    const stale = storedDatabases(pool).filter(n => n !== target);
    // The plain file wins whenever the manifest publishes both. dg-node publishes only the gzip
    // archive (216MB instead of 595MB); it resumes too now — the archive is downloaded whole into
    // its own partial copy and unpacked afterwards (downloadArchiveThenImport).
    const gzip = !!(manifest && manifest.file_gz) && !(manifest && manifest.file);
    const scratchName = scratchNameFor(target, gzip);
    await cleanScratchExcept(scratchName);
    const file = gzip ? manifest.file_gz : (manifest && manifest.file) || 'dg-mobile.db';
    const expectedWireBytes = gzip ? manifest.bytes_gz : (manifest && manifest.bytes);

    // storagePlanFor() throws before anything is transferred when the download does not fit.
    const copyBytes = expectedWireBytes || (manifest && manifest.bytes);
    const plan = await storagePlanFor(manifest && manifest.bytes, copyBytes && Math.max(0, copyBytes - await partialBytes(scratchName)));

    // One attempt, from the transfer to an opened library. On failure the downloaded archive stays
    // on disk: the next attempt continues or re-unpacks it instead of downloading it again.
    const runAttempt = async () => {
        post({ type: 'downloading' });
        // Phase timings, in the worker's own log: "the download is slow" has three very different
        // causes (the network, this browser's storage, or the check afterwards) and guessing between
        // them wastes everyone's time. Cheap enough to keep.
        const tTransfer = Date.now();
        let transferred;
        try {
            transferred = await downloadInto(pool, `${distBase}/${file}`, target, expectedWireBytes,
                manifest && manifest.bytes, gzip, scratchName, true);
        } catch (e) {
            if (e && e.cancelled) {
                // Nothing half-written is left to confuse the next visit: no pool file, no scratch.
                try { pool.unlink(target); } catch (_) {}
                await dropScratchAfterCancel(scratchName);
            }
            throw e;
        }
        const transferSec = (Date.now() - tTransfer) / 1000;
        console.log(`[dg-offline] transfer: ${(transferred / 1048576).toFixed(1)}MB in ${transferSec.toFixed(1)}s ` +
            `(${(transferred / 1048576 / transferSec).toFixed(1)} MB/s)`);

        // Measure, do not guess: the full page-by-page check takes ~36s on 479MB — far too long to
        // hold a reader in front of a bar that already reads 100%. What it guards against is a
        // storage layer that ran out mid-transfer and left holes, and the truncation that failure
        // actually produces is caught cheaply, before opening: a short file, or no suttas table at
        // all. So the cheap check gates the install and the full one runs afterwards, off the
        // critical path — if it does find something, the library is dropped and the page is told to
        // fall back to the server (see the `library-invalid` message app.js handles).
        const candidate = inspect(pool, target);
        if (!candidate.ok) {
            try { pool.unlink(target); } catch (_) {}
            throw Object.assign(new Error(`downloaded database unusable: ${candidate.reason}` +
                storageHint(plan)), { corrupt: true });
        }
        const cheapProblem = checkCheap(candidate.handle, manifest && manifest.bytes);
        if (cheapProblem) {
            candidate.handle.close();
            try { pool.unlink(target); } catch (_) {}
            throw Object.assign(new Error(`downloaded database is incomplete (${cheapProblem})` +
                storageHint(plan)), { corrupt: true });
        }
        if (db) { try { db.close(); } catch (_) {} db = null; }
        const tAdopt = Date.now();
        const suttas = adopt(candidate);
        console.log(`[dg-offline] opened ${suttas} suttas in ${((Date.now() - tAdopt) / 1000).toFixed(1)}s`);

        for (const name of stale) { try { pool.unlink(name); } catch (_) {} }
        await dropScratchAfterCancel(scratchName); // the archive has done its job
        // Now it is true.
        post({ type: 'progress', loaded: 1, total: 1, phase: 'download', done: true });
        scheduleFullCheck(pool, target);
        return { suttas, build_id: candidate.meta.build_id, built_at: candidate.meta.built_at || null, downloaded: true, present: true };
    };

    return runAttempt();
}

// --- packs ---------------------------------------------------------------------------------------

// What a stored pack is: readable, carrying the build its name claims and the schema this worker reads. `main` is the
// pack with the suttas table — known from the file itself, so the library opens without the manifest (offline).
function inspectPack(pool, name, build, expectedBytes) {
    let handle = null;
    try {
        handle = new pool.OpfsSAHPoolDb(name);
        const meta = {};
        for (const row of handle.selectObjects('SELECT key, value FROM meta')) meta[row.key] = row.value;
        if (meta.schema_version && Number(meta.schema_version) !== SCHEMA_VERSION) return { ok: false, reason: `schema ${meta.schema_version} != ${SCHEMA_VERSION}` };
        if (meta.build_id !== build) return { ok: false, reason: 'incomplete download' };
        // not count(*): that walks the whole table on every load. An edition pack (ed-bjt, …) has no texts, only editions.
        try { handle.selectObject('SELECT 1 FROM texts LIMIT 1'); } catch (e) { handle.selectObject('SELECT 1 FROM editions LIMIT 1'); }
        if (expectedBytes) {
            const pages = handle.selectObject('PRAGMA page_count'), size = handle.selectObject('PRAGMA page_size');
            const bytes = (pages && pages.page_count || 0) * (size && size.page_size || 0);
            if (bytes && bytes < expectedBytes) return { ok: false, reason: `only ${bytes} of ${expectedBytes} bytes` };
        }
        let main = false;
        try { main = !!handle.selectObject('SELECT 1 AS c FROM suttas LIMIT 1'); } catch (e) { /* a pack without suttas */ }
        return { ok: true, meta, main };
    } catch (e) {
        return { ok: false, reason: e.message };
    } finally {
        if (handle) { try { handle.close(); } catch (_) {} }
    }
}

// Main, then every other pack ATTACHed under its id, and the TEMP VIEW `texts` over all of them (see packedQuery).
// temp_store=memory: the view's temp schema must not take a pool slot.
// Packs: the editions live in their ed-* packs (or nowhere), never in the main schema; the single published database has
// them all there. (Its meta has a pack_id too - 'all' - so that does not tell them apart.)
function isPackDb() {
    try { return !db.selectObject("SELECT 1 AS c FROM main.sqlite_master WHERE type = 'table' AND name = 'editions'"); } catch (e) { return false; }
}
function openPacks(pool, packs) {
    const handle = new pool.OpfsSAHPoolDb(packs[0].name);
    try {
        handle.exec('PRAGMA temp_store = memory');
        for (const p of packs.slice(1)) handle.exec(`ATTACH 'file:${p.name}?vfs=${POOL_NAME}' AS "${p.id}"`);
        // Which schema has which table: a translation pack has texts + fts, an edition pack (ed-bjt, …) only editions. Each
        // TEMP VIEW, and the per-pack fts rewrite (packedQuery), runs over the schemas that have that table.
        const schemasWith = (table) => ['main', ...packs.slice(1).map(p => p.id)].filter(s =>
            handle.selectObject(`SELECT 1 AS x FROM "${s}".sqlite_master WHERE type = 'table' AND name = ?`, [table]));
        const from = schemasWith('texts');
        if (from.length > 1) handle.exec(`CREATE TEMP VIEW texts AS ${from.map(s => `SELECT * FROM "${s}".texts`).join(' UNION ALL ')}`);
        const eds = schemasWith('editions');
        if (eds.length && !(eds.length === 1 && eds[0] === 'main')) {
            handle.exec(`CREATE TEMP VIEW editions AS ${eds.map(s => `SELECT * FROM "${s}".editions`).join(' UNION ALL ')}`);
        }
        const meta = {};
        for (const row of handle.selectObjects('SELECT key, value FROM main.meta')) meta[row.key] = row.value;
        if (db) { try { db.close(); } catch (_) {} }
        const suttas = adopt({ handle, meta }, from);
        openPackNames = new Set(packs.map(p => p.name));
        openPackIds = new Set(packs.slice(1).map(p => p.id));
        return { suttas, build_id: meta.build_id, built_at: meta.built_at || null, packs: packs.map(p => p.id), present: true };
    } catch (e) {
        try { handle.close(); } catch (_) {}
        throw e;
    }
}

// A pack whose archive is still beside it was being unpacked when the tab or app died: importDb writes into the final
// name, and a truncated copy keeps a valid header, so no cheap query sees it. applyPacks drops the archive only after
// the unpacked file passed inspectPack.
async function unfinishedPack(name) { return (await partialBytes(scratchNameFor(name, true))) > 0; }
// Another tab holding the file is not a broken pack; anything else that fails to read is.
const BUSY = /busy|locked|access handle|NoModificationAllowed|InvalidState/i;

// The packs on this device that open: for each id the newest sound build (by built_at). null without a main pack.
// An unfinished or unreadable pack file is removed (its archive stays, so the next download only unpacks it again).
async function packsOnDisk(pool) {
    const chosen = [];
    for (const [id, files] of Object.entries(storedPacks(pool))) {
        let best = null;
        for (const f of files) {
            const c = (await unfinishedPack(f.name)) ? { ok: false, reason: 'unpacking was interrupted' } : inspectPack(pool, f.name, f.build);
            if (!c.ok) {
                const drop = !BUSY.test(c.reason || '');
                console.log(`[dg-offline] pack ${f.name} was not adopted (${c.reason})${drop ? ' — deleting it' : ''}`);
                if (drop) { try { pool.unlink(f.name); } catch (_) {} }
                continue;
            }
            if (!best || String(c.meta.built_at || '') > String(best.meta.built_at || '')) best = { id, name: f.name, main: c.main, meta: c.meta };
        }
        if (best) chosen.push(best);
    }
    const main = chosen.find(p => p.main);
    return main ? [main, ...chosen.filter(p => p !== main)] : null;
}

// Brings the stored packs to `want` (ids; the main and required packs always) at the manifest's builds: downloads what
// is missing or out of date, one pack at a time, while the open library keeps answering; then swaps — closes, unlinks
// what is no longer wanted (and a whole-db copy from before packs), reopens. A failure leaves the old library as it was.
// Which packs `want` needs fetched: the main and required ones always, the rest at the manifest's builds, minus what is on
// disk and sound. applyPacks downloads them; the 'packs-plan' op hands the same list to a native downloader first.
async function planPacks(pool, packsBase, want) {
    const manifest = await fetchManifest(packsBase, PACKS_MANIFEST);
    if (!manifest || !Array.isArray(manifest.packs)) throw new Error('the offline packs are not published here');
    if (manifest.db_schema_version && Number(manifest.db_schema_version) !== SCHEMA_VERSION) {
        throw new Error(`published packs are schema ${manifest.db_schema_version}, this app reads ${SCHEMA_VERSION} — update the app`);
    }
    const main = manifest.packs.find(p => p.main);
    if (!main) throw new Error('the packs manifest names no main pack');
    const wanted = [main, ...manifest.packs.filter(p => p !== main && (p.required || (want ? want.includes(p.id) : p.default)))];
    const stored = storedPacks(pool);
    // Present = a file of that build that is open now, or that is finished and reads (see packsOnDisk); a broken one goes.
    const sound = async (p, f) => {
        if (openPackNames.has(f.name)) return true;
        const c = (await unfinishedPack(f.name)) ? { ok: false, reason: 'unpacking was interrupted' } : inspectPack(pool, f.name, f.build, p.bytes);
        if (!c.ok && !BUSY.test(c.reason || '')) { try { pool.unlink(f.name); } catch (_) {} }
        return c.ok;
    };
    const missing = [];
    for (const p of wanted) {
        const f = (stored[p.id] || []).find(x => x.build === p.build_id);
        if (!f || !(await sound(p, f))) missing.push(p);
    }
    return { wanted, missing, stored };
}

// `fileBase`: where the pack files are fetched from when not from packsBase - the directory a native downloader (Android's
// foreground service) has already put them in, through the app's file URL; the manifest still comes from packsBase.
async function applyPacks(pool, packsBase, want, fileBase) {
    cancelRequested = false;
    // The manifest the native downloader saved beside the files, when there is one: installing must not need the network
    // once the files are on the phone (ultra's review).
    const { wanted, missing, stored } = await planPacks(pool, fileBase || packsBase, want);
    const scratchOf = p => scratchNameFor(packNameFor(p.id, p.build_id), true);
    await cleanScratchExcept(missing.map(scratchOf));
    const toFetch = await Promise.all(missing.map(async p => (p.bytes_gz || p.bytes || 0) - await partialBytes(scratchOf(p))));
    await storagePlanFor(missing.reduce((a, p) => a + (p.bytes || 0), 0), Math.max(0, ...toFetch));
    await pool.reserveMinimumCapacity(Object.values(stored).flat().length + missing.length + 4);

    const total = missing.reduce((a, p) => a + (p.bytes_gz || p.bytes || 0), 0);
    let done = 0;
    // Cancelled: the packs this run has already unpacked go too. Left behind, a first download kept 277 MB that Settings
    // calls "not downloaded", and a pack the reader had just refused was opened on the next visit.
    const dropFetched = () => { for (const p of missing) { const n = packNameFor(p.id, p.build_id); if (!openPackNames.has(n)) { try { pool.unlink(n); } catch (_) {} } } };
    for (const [i, p] of missing.entries()) {
        const target = packNameFor(p.id, p.build_id), scratchName = scratchOf(p), share = p.bytes_gz || p.bytes || 0;
        const step = { pack: p.id, index: i + 1, count: missing.length };
        post(Object.assign({ type: 'downloading' }, step));
        // One steady bar for the whole set: each pack's own "unpacking" step (total 0) flipped the card to an empty bar and
        // a different title and back, pack after pack - it looked broken or stuck (owner 2026-11-01). Its unpacking counts as
        // that pack done; the title stays one: "Applying" for files already on the device (the app's own transfer), else
        // "Downloading".
        const steady = fileBase ? 'apply' : 'download';
        progressView = msg => total > 0
            ? Object.assign({}, msg, step, { loaded: Math.round(done + share * (msg.total > 0 ? Math.min(1, msg.loaded / msg.total) : 1)), total, phase: steady, done: false })
            : Object.assign({}, msg, step, { phase: steady });
        try {
            await downloadInto(pool, new URL(p.url || p.file, new URL(`${fileBase || packsBase}/`, self.location.href)).href, target, p.bytes_gz, p.bytes, true, scratchName, true);
        } catch (e) {
            if (e && e.cancelled) { dropFetched(); await dropScratchAfterCancel(scratchName); }
            throw e;
        } finally {
            progressView = null;
        }
        const c = inspectPack(pool, target, p.build_id, p.bytes);
        if (!c.ok) {
            try { pool.unlink(target); } catch (_) {}
            throw Object.assign(new Error(`downloaded pack ${p.id} unusable: ${c.reason}${storageHint(null)}`), { corrupt: true });
        }
        await dropScratchAfterCancel(scratchName);
        done += share;
    }

    // A delete (or cancel) that came in while this was awaiting: opening the removed names would create empty files.
    if (cancelRequested) { dropFetched(); throw cancelledError(); }
    // The new set opens first; only then the old files go. If it does not open, whatever is on disk is opened again.
    const wasOpen = new Set(openPackNames);
    if (db) { try { db.close(); } catch (_) {} db = null; }
    let result;
    try {
        result = openPacks(pool, wanted.map(p => ({ id: p.id, name: packNameFor(p.id, p.build_id) })));
    } catch (e) {
        // The new files go first: packsOnDisk prefers the newest build and would pick the set that just failed.
        for (const p of wanted) { const n = packNameFor(p.id, p.build_id); if (!wasOpen.has(n)) { try { pool.unlink(n); } catch (_) {} } }
        try { await open(packsBase, false, {}); } catch (e2) { ready = null; console.log(`[dg-offline] reopening the old library failed: ${e2.message}`); }
        throw e;
    }
    const keep = new Set(wanted.map(p => packNameFor(p.id, p.build_id)));
    for (const files of Object.values(storedPacks(pool))) for (const f of files) if (!keep.has(f.name)) { try { pool.unlink(f.name); } catch (_) {} }
    for (const name of storedDatabases(pool)) { try { pool.unlink(name); } catch (_) {} }
    post({ type: 'progress', loaded: 1, total: 1, phase: 'download', done: true });
    return Object.assign(result, { downloaded: missing.length > 0 });
}

// Packs, not the whole database: a selection was passed, or packs are what this device holds — a reader on the default
// packs who never opened the picker has no selection saved, and was offered (and given) the whole dg.db.gz beside them.
async function packsMode(args) {
    if (args && args.nativeSql) return !!args.packsOn;   // iOS: packs whenever the page takes them (the old dg.db is replaced)
    return !!(args && args.packs) || Object.keys(storedPacks(await getPool())).length > 0;
}

// "Is anything new?" for packs: the open ones whose build the manifest has moved on from, and their download size.
async function checkPacks(packsBase, want, has) {
    const manifest = await fetchManifest(packsBase, PACKS_MANIFEST);
    if (!manifest || !Array.isArray(manifest.packs)) return { unknown: true };
    // ...and the packs the reader chose but this device does not hold: a first download that stopped half-way (one pack
    // gone from the server) was adopted as complete and the rest was never fetched (f3-ultra's review 2026-11-01)
    const open = new Set([...openPackIds, ...(Array.isArray(want) ? want : [])]);
    if (!has) {
        const installed = Object.entries(storedPacks(await getPool()));
        has = (id, build) => installed.some(([i, files]) => i === id && files.some(f => f.build === build));
    }
    const changed = manifest.packs.filter(p => (p.main || open.has(p.id)) && !has(p.id, p.build_id));
    return {
        current: changed.length === 0,
        packs: changed.map(p => p.id),
        bytes: changed.reduce((a, p) => a + (p.bytes_gz || p.bytes || 0), 0),
        built_at: manifest.built_at,
        build_id: manifest.build_id || changed.map(p => p.build_id).join(','),   // what the "seen" note is keyed on
        schema_supported: !manifest.db_schema_version || Number(manifest.db_schema_version) === SCHEMA_VERSION,
    };
}

// The manifest is small and its absence is not an error: a device that is offline, or pointed at
// a server that publishes none, must still open the copy it already has.
function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { name: 'AbortError' })), ms);
        promise.then(
            v => { clearTimeout(timer); resolve(v); },
            e => { clearTimeout(timer); reject(e); },
        );
    });
}

async function fetchManifest(distBase, file = 'db-manifest.json') {
    // Same silent-hang risk as the database itself (see readWithTimeout above), and for the same
    // reason not left to AbortController alone — it runs before the reader ever sees a progress
    // bar ('status' calls it just to decide whether to ask about a download at all), so a hang
    // here would mean nothing on screen, not just a stuck bar. A manifest is a few hundred bytes;
    // if it hasn't arrived in MANIFEST_TIMEOUT_MS it never will on this attempt, and its absence is
    // already a handled, non-fatal case.
    const controller = new AbortController();
    try {
        const response = await withTimeout(
            fetch(`${distBase}/${file}`, { cache: 'no-store', signal: controller.signal }),
            MANIFEST_TIMEOUT_MS);
        if (!response.ok) return null;
        return await withTimeout(response.json(), MANIFEST_TIMEOUT_MS);
    } catch (e) { return null; }
    finally { controller.abort(); }
}

// "Is there a library here at all?" answered WITHOUT loading sqlite-wasm: the pool directory is
// either empty or it is not. This matters more than it looks — the startup probe runs on every
// page load, and for the overwhelming majority of visitors, who never ask for the offline library,
// it must not cost an 865KB wasm fetch, a VFS installation and a manifest request. Those only
// happen once the answer is yes.
async function anyStoredFiles() {
    try {
        const root = await opfsRoot();
        const dir = await root.getDirectoryHandle(POOL_DIR);
        const opaque = await dir.getDirectoryHandle(OPAQUE_DIR);
        for await (const [, handle] of opaque) if (handle.kind === 'file') return true;
        return false;
    } catch (e) {
        return false; // no directory, or OPFS unavailable — either way there is nothing stored
    }
}

// allowDownload=false is the site's startup path: adopt what is stored, and when nothing usable is
// there, say so instead of turning a page load into a 170MB transfer (see point 1 of the header).
async function open(distBase, allowDownload, args) {
    const pool = await getPool();

    const packs = await packsOnDisk(pool);
    if (packs) return Object.assign(openPacks(pool, packs), { downloaded: false });

    for (const name of storedDatabases(pool)) {
        const candidate = inspect(pool, name);
        if (!candidate.ok) {
            // Delete ONLY what is provably the wrong file: a copy missing its build id, or one this
            // build cannot read. An ambiguous failure (a lock, an I/O hiccup, the pool still waking
            // up) must never cost the reader the 479MB they downloaded — that is how a phone ended up
            // with "downloaded, but nothing works": the library was deleted by a transient error.
            const provablyBad = /incomplete download|schema \d+ !=/i.test(candidate.reason || '');
            console.log(`[dg-offline] ${name} was not adopted (${candidate.reason})${provablyBad ? ' — deleting it' : ' — keeping the file'}`);
            if (provablyBad) { try { pool.unlink(name); } catch (_) {} }
            continue;
        }
        // The scratch file is only a HINT that a download once stopped here, never proof that THIS
        // stored copy is the incomplete one: a failed attempt leaves one behind while a later attempt
        // completes the very same file — and then the page refused to open a perfectly good library
        // on every visit, offline dead, with settings honestly reading "Downloaded" (owner's phone).
        // So the file itself decides, cheaply, and a stale partial copy is cleaned up on the way
        // through. A genuinely incomplete copy fails the check and keeps its scratch for a resume.
        const scratchName = scratchNameFor(name);
        const partial = await partialBytes(scratchName);
        const problem = checkCheap(candidate.handle, null);
        if (problem) {
            console.log(`[dg-offline] ${name} is incomplete (${problem})` +
                (partial ? ` with ${Math.round(partial / 1048576)}MB of a partial download beside it` : '') +
                ` — not adopting it`);
            candidate.handle.close();
            continue;
        }
        if (partial) {
            console.log(`[dg-offline] ${name} is complete — dropping a stale partial copy ` +
                `(${Math.round(partial / 1048576)}MB)`);
            await dropScratchAfterCancel(scratchName);
        }
        const suttas = adopt(candidate);
        return { suttas, build_id: candidate.meta.build_id, built_at: candidate.meta.built_at || null, downloaded: false, present: true };
    }
    if (!allowDownload) return { suttas: 0, build_id: null, downloaded: false, present: false };
    // A whole database stored from before packs stays in use (above) until the reader applies a selection ('update').
    // Nothing stored and no selection yet: the published default packs, or the whole database where none are published.
    const packsBase = args.packsBase || distBase;
    if (args.packs || (args.packsOn && await fetchManifest(packsBase, PACKS_MANIFEST))) return applyPacks(pool, packsBase, args.packs || args.firstPacks || null, args.packsFileBase);
    return fetchCurrent(pool, distBase, args);
}

// ?script= (Devanagari, Thai, ...): the scripts pali-script.js covers are converted here, the same
// fields dg-fastify.js converts. Any other script answers __needsServer and app.js forwards the
// request. pali-script.js is a classic file; imported into this module worker it attaches to self.
async function scriptKey(script) {
    if (!script) return null;
    if (!self.PaliScript) await import('/assets/js/pali-script.js');
    const want = String(script).toLowerCase();
    return self.PaliScript.scripts.find(k => k.toLowerCase() === want) || null;
}

function convertSearchResult(result, key) {
    const c = t => (t ? self.PaliScript.convert(t, key) : t);
    for (const id in (result.data || {})) {
        for (const seg of (result.data[id].segments || [])) {
            seg.root_text = c(seg.root_text);
            seg.variant = c(seg.variant);
            (seg.lb_context || []).forEach(x => { x.root_text = c(x.root_text); });
            (seg.la_context || []).forEach(x => { x.root_text = c(x.root_text); });
        }
    }
    (result.variantSegments || []).forEach(v => { v.text = c(v.text); });
    return result;
}

// A dualScript mode keeps the Latin line (root_text_iso) and leaves the variant unconverted.
function convertTextResult(data, key, mode) {
    const dual = !!(mode && core.MODE_TABLE[mode] && core.MODE_TABLE[mode].dualScript);
    for (const seg of (data.segments || [])) {
        if (dual) seg.root_text_iso = seg.root_text;
        if (seg.root_text) seg.root_text = self.PaliScript.convert(seg.root_text, key);
        if (!dual && seg.variant) seg.variant = self.PaliScript.convert(seg.variant, key);
        // the other editions' lines too, as dg-fastify.js does (offline they stayed Latin under a Devanagari MS line)
        if (seg.editions) for (const ed in seg.editions) seg.editions[ed] = self.PaliScript.convert(seg.editions[ed], key);
    }
    return data;
}

// --- native SQLite (the iOS app) ---------------------------------------------------------------
//
// The iOS app keeps the library as one plain dg.db in its App Group container and runs SQL
// natively (dg-app-full: DgSharedLibrary.swift), because its share extension is another process
// and OPFS belongs to this one. The page passes `nativeSql` — the endpoint path on this origin —
// with its ops; nothing below runs unless it does, so the site and Android are untouched.
//
// The core calls .all() synchronously, hence a synchronous XMLHttpRequest: allowed in a worker, and
// the reason this lives here and not on the page. The handle has the oo1 surface the rest of this
// file uses (selectObjects, selectObject, createFunction, close), so adopt() and the ops do not
// know the difference; createFunction is a no-op because regexp_test is defined natively.
function nativeRequest(endpoint, op, payload) {
    const url = new URL(`${endpoint}/${op}`, self.location.href);
    // encodeURIComponent, not searchParams: the latter writes a space as '+', which Foundation's
    // URLComponents on the other side leaves as a literal plus in the SQL.
    if (payload !== undefined) url.search = 's=' + encodeURIComponent(JSON.stringify(payload));
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url.href, false);
    xhr.send();
    let body = null;
    try { body = JSON.parse(xhr.responseText); } catch (_) { body = null; }
    if (xhr.status !== 200) throw new Error((body && body.error) || `native sql: HTTP ${xhr.status}`);
    return body;
}

function nativeDb(endpoint) {
    // Column-major on the wire ({cols, rows}) — a search can carry tens of thousands of rows.
    const rows = (sql, params) => {
        const r = nativeRequest(endpoint, 'query', { sql, params: params || [] });
        return r.rows.map(row => {
            const o = {};
            for (let i = 0; i < r.cols.length; i++) o[r.cols[i]] = row[i];
            return o;
        });
    };
    return {
        selectObjects: rows,
        selectObject: (sql, params) => rows(sql, params)[0],
        // The SQL runs natively (its own regex flavour): the core is told to test patterns itself, with the same RegExp as the site.
        jsRegexp: true,
        createFunction() {},
        close() {},
    };
}

// open() for the native file: adopt dg.db when the shell reports one, with the checks a stored
// OPFS copy gets. The download itself happened before this was called (the page's prepareArchive
// runs the native downloader), so `allowDownload` only says what a missing file means: an error
// for a download that did not finish, or simply "nothing stored" for the startup probe.
async function openNative(endpoint, allowDownload) {
    const status = nativeRequest(endpoint, 'status');
    if (!status.present) {
        if (allowDownload) throw new Error('the offline library was not downloaded');
        return { suttas: 0, build_id: null, downloaded: false, present: false };
    }
    const handle = nativeDb(endpoint);
    let meta = {};
    try {
        for (const row of handle.selectObjects('SELECT key, value FROM meta')) meta[row.key] = row.value;
    } catch (e) { meta = {}; }
    if (meta.schema_version && Number(meta.schema_version) !== SCHEMA_VERSION) {
        throw new Error(`schema ${meta.schema_version} != ${SCHEMA_VERSION}`);
    }
    const problem = checkCheap(handle, null);
    if (problem) throw new Error(`the offline library is incomplete (${problem})`);
    if (db) { try { db.close(); } catch (_) {} db = null; }
    const suttas = adopt({ handle, meta });
    dropOpfsCopy();
    if (allowDownload) post({ type: 'progress', loaded: 1, total: 1, phase: 'download', done: true });
    return { suttas, build_id: meta.build_id || null, built_at: meta.built_at || null, downloaded: allowDownload, present: true };
}

// A copy the OPFS pool still holds from a build before the native file: a second 584MB nothing
// reads any more. Removed in the background; failing to is not a failure of the open.
async function dropOpfsCopy() {
    try {
        if (!(await anyStoredFiles())) return;
        const pool = await getPool();
        for (const name of storedDatabases(pool)) { try { pool.unlink(name); } catch (_) {} }
        await cleanScratchExcept(null);
        console.log('[dg-offline] removed the OPFS copy an earlier build left behind');
    } catch (e) {
        console.log(`[dg-offline] could not remove the old OPFS copy: ${e.message}`);
    }
}

// Packs on the iOS app (owner 2026-11-07: iOS takes the segments too, natively). The shell keeps each pack as a plain file
// <id>.<build>.db beside the old single dg.db in its App Group container (DgSharedLibrary.swift); its downloader fetches and
// unpacks them (DgDownloadPlugin.swift), and the endpoint opens main + ATTACH. Everything else - which packs, the TEMP VIEWs,
// the per-pack fts rewrite - is the same code as OPFS's openPacks, on the native handle.
//   /dg-sql/status   -> {present, single, packs: [file names]}
//   /dg-sql/open     {main, attach: [{id, name}], views: [CREATE TEMP VIEW ...]}   /dg-sql/remove {keep: [names]}
//   /dg-sql/manifest -> the saved manifest
function nativePackFiles(status) {
    return (status.packs || []).map(name => {
        const rest = name.replace(/\.db$/, ''), dot = rest.lastIndexOf('.');
        return { id: rest.slice(0, dot), build: rest.slice(dot + 1), name };
    });
}
// The ids a download or an open wants: the main and required packs always, then `want`, else the published defaults.
function wantedPacks(manifest, want) {
    const main = manifest.packs.find(p => p.main);
    if (!main) throw new Error('the packs manifest names no main pack');
    return [main, ...manifest.packs.filter(p => p !== main && (p.required || (want ? want.includes(p.id) : p.default)))];
}
// What a device that still holds the old single library (iOS before packs) takes instead: what that library carried.
const SINGLE_LIBRARY_PACKS = ['tr-ru', 'tr-en'];
async function planNativePacks(endpoint, packsBase, args) {
    const manifest = await fetchManifest(packsBase, PACKS_MANIFEST);
    if (!manifest || !Array.isArray(manifest.packs)) throw new Error('the offline packs are not published here');
    if (manifest.db_schema_version && Number(manifest.db_schema_version) !== SCHEMA_VERSION) {
        throw new Error(`published packs are schema ${manifest.db_schema_version}, this app reads ${SCHEMA_VERSION} — update the app`);
    }
    const status = nativeRequest(endpoint, 'status'), files = nativePackFiles(status);
    const onDisk = [...new Set(files.map(f => f.id))];
    const want = args.packs || (args.kind === 'update' ? (onDisk.length ? onDisk : status.single ? SINGLE_LIBRARY_PACKS : null) : args.firstPacks || null);
    return wantedPacks(manifest, want).filter(p => !files.some(f => f.id === p.id && f.build === p.build_id));
}
// The packs on disk opened natively. `want` (ids) from a download or an update: those (with the main and required ones) are
// opened and every other pack file, and the old single dg.db, removed once they open. No `want` (a start, the share sheet):
// whatever is on disk, nothing removed. No packs at all: the single dg.db of an earlier build, as before.
async function openNativePacks(endpoint, packsBase, want, allowDownload) {
    const files = nativePackFiles(nativeRequest(endpoint, 'status'));
    if (!files.length) return openNative(endpoint, allowDownload);
    let manifest = null;
    try { manifest = nativeRequest(endpoint, 'manifest'); } catch (_) { manifest = null; }
    if (!manifest || !Array.isArray(manifest.packs)) manifest = await fetchManifest(packsBase, PACKS_MANIFEST);
    const listed = manifest && Array.isArray(manifest.packs) ? manifest.packs : [];
    // one file per id: the manifest's build when it is on disk (an update that stopped half-way leaves two)
    const byId = {};
    for (const f of files) {
        const m = listed.find(p => p.id === f.id);
        if (!byId[f.id] || (m && m.build_id === f.build)) byId[f.id] = f;
    }
    const mainId = (listed.find(p => p.main) || { id: 'root-ms' }).id;
    if (!byId[mainId]) {
        if (allowDownload) throw new Error('the offline library was not downloaded');
        return { suttas: 0, build_id: null, downloaded: false, present: false };
    }
    const ids = want ? [...new Set([mainId, ...listed.filter(p => p.required).map(p => p.id), ...want])] : Object.keys(byId);
    const packs = [byId[mainId], ...ids.filter(id => id !== mainId && byId[id]).map(id => byId[id])];
    if (db) { try { db.close(); } catch (_) {} db = null; }
    nativeRequest(endpoint, 'open', { main: packs[0].name, attach: packs.slice(1).map(p => ({ id: p.id, name: p.name })) });
    const handle = nativeDb(endpoint);
    const all = ['main', ...packs.slice(1).map(p => p.id)];
    for (const [i, p] of packs.entries()) {
        const row = handle.selectObject(`SELECT value FROM "${all[i]}".meta WHERE key = 'build_id'`);
        if (!row || row.value !== p.build) throw new Error(`the offline pack ${p.id} is incomplete`);
    }
    const schemasWith = (table) => all.filter(s =>
        handle.selectObject(`SELECT 1 AS x FROM "${s}".sqlite_master WHERE type = 'table' AND name = ?`, [table]));
    // The TEMP VIEWs go to the shell with the packs, opened again with them: the shell closes its connection on every status
    // and reopens the same set for the next query, and a TEMP VIEW lives only as long as its connection.
    const views = [];
    const from = schemasWith('texts');
    if (from.length > 1) views.push(`CREATE TEMP VIEW texts AS ${from.map(s => `SELECT * FROM "${s}".texts`).join(' UNION ALL ')}`);
    const eds = schemasWith('editions');
    if (eds.length && !(eds.length === 1 && eds[0] === 'main')) {
        views.push(`CREATE TEMP VIEW editions AS ${eds.map(s => `SELECT * FROM "${s}".editions`).join(' UNION ALL ')}`);
    }
    if (views.length) nativeRequest(endpoint, 'open', { main: packs[0].name, attach: packs.slice(1).map(p => ({ id: p.id, name: p.name })), views });
    const meta = {};
    for (const row of handle.selectObjects('SELECT key, value FROM main.meta')) meta[row.key] = row.value;
    if (meta.schema_version && Number(meta.schema_version) !== SCHEMA_VERSION) throw new Error(`schema ${meta.schema_version} != ${SCHEMA_VERSION}`);
    const suttas = adopt({ handle, meta }, from);
    openPackNames = new Set(packs.map(p => p.name));
    openPackIds = new Set(packs.slice(1).map(p => p.id));
    if (want) nativeRequest(endpoint, 'remove', { keep: packs.map(p => p.name) });
    dropOpfsCopy();
    if (allowDownload) post({ type: 'progress', loaded: 1, total: 1, phase: 'download', done: true });
    return { suttas, build_id: meta.build_id, built_at: meta.built_at || null, packs: packs.map(p => p.id), downloaded: allowDownload, present: true };
}
// Which of the open (or chosen) packs the manifest has moved on from, for checkPacks on the native files.
function nativeHas(endpoint) {
    const files = nativePackFiles(nativeRequest(endpoint, 'status'));
    return (id, build) => files.some(f => f.id === id && f.build === build);
}

// The server's search job (core runRegexJob, dg-fastify.js searchJob/regexSearch): a pattern's answer says when it is only
// a part - a scan that ran out of time too, which on the server is an error - and the page shows its note.
async function searchJob(kind, job) {
    const regex = core.isRegexKeyword(job.keyword);
    const result = await core.runRegexJob({ kind, plain: !regex, ...job });
    const scan = result && result.metadata && result.metadata.regex;
    if (scan && scan.timedOut) scan.truncated = true;
    return result;
}

// One operation per endpoint the shim intercepts. Each is the few lines dg-fastify.js's route
// does around the core — parameter defaults and nothing else. Response building stays in the
// core, which is the point.
const OPS = {
    async search({ q, scope = 'default', langs = 'ru,en', exact = false, lb = 0, la = 0, fast = false }) {
        const keyword = core.stripSearchPunctuation(q || '');
        const targetLangs = langs.split(',').map(l => l.trim());
        if (keyword.length < 3) {
            return {
                metadata: {
                    query: keyword, scope, resolvedPrefixes: core.resolveAllowedPrefixes(scope),
                    langs: targetLangs, totalFiles: 0, totalMatches: 0, hasVariantMatch: false, tooShort: true,
                },
                data: {}, wordReport: [], variantSegments: [],
            };
        }
        return searchJob(fast ? 'fast' : 'full', { keyword, scope, exact, langs: targetLangs, lb, la });
    },

    // dg-fastify.js's /search/enrich route: the core's enrichResponse, as there.
    async enrich({ q, ids, langs = 'ru,en', scope = 'default', exact = false, lb = 0, la = 0 }) {
        const keyword = core.stripSearchPunctuation(q || '');
        const targetLangs = langs.split(',').map(l => l.trim());
        const requestedIds = (ids || '').split(',').map(s => s.trim()).filter(Boolean);
        if (!keyword) return { __status: 400, error: 'Parameter "q" is mandatory.' };
        if (!requestedIds.length) return { __status: 400, error: 'Parameter "ids" is mandatory.' };
        if (keyword.length < 3) return { data: {}, variantSegments: [] };

        return searchJob('enrich', { keyword, scope, exact, langs: targetLangs, lb, la, ids: requestedIds });
    },

    // Mirrors dg-fastify.js's /api/text route. Two things here are easy to get wrong and were:
    // the columns come from ?langs/?lang, NOT from the mode's `columns` — a mode supplies only
    // behaviour flags (dualScript/mnemonic); and a language with no translation at all falls back
    // to English, which changes the columns it reports. issue #6: ?multiFor= убран и здесь —
    // несколько переводчиков одного языка теперь приходят только по явному ?translators=.
    async text({ suttaId, mode, langs, lang, translators, editions }) {
        const targetLangs = langs ? langs.split(',').map(l => l.trim())
            : lang ? [lang]
            // Same as dg-fastify.js: a real ?mode= with no lang is one language, not "ru,en".
            : mode && core.MODE_TABLE[mode] ? core.translatorLangsFallback(translators) || ['ru']
            // Same as dg-fastify.js: a bare ?translators= names its languages in the keys.
            : core.translatorLangsFallback(translators) || ['ru', 'en'];
        const explicitTranslators = translators ? translators.split(',').map(t => t.trim()) : null;

        const base = await core.getSuttaBaseData(suttaId);
        // the range that holds an1.9 / dhp5, as the site's /api/text says (the reader opens it there)
        if (!base) return { __status: 404, error: `Unknown sutta id: ${suttaId}`, range: core.findRangeContaining(suttaId) || undefined };
        let data = await core.buildTextDataFromBase(base, suttaId, targetLangs, explicitTranslators);
        let effectiveLangs = targetLangs;

        const hasAnyTranslation = data.segments.some(seg => Object.keys(seg.translations).length > 0);
        // With a ?mode= too, as dg-fastify.js since 8309381: the reader asks with one, and most of the Vinaya has no ru.
        if (!hasAnyTranslation && !targetLangs.includes('en') && !explicitTranslators) {
            const fallbackData = await core.buildTextDataFromBase(base, suttaId, ['en'], null);
            const fallbackHasTranslation = fallbackData &&
                fallbackData.segments.some(seg => Object.keys(seg.translations).length > 0);
            if (fallbackHasTranslation) {
                data = fallbackData;
                effectiveLangs = targetLangs.concat(['en']);
            }
        }
        data.columns = effectiveLangs;
        data.lang = lang || effectiveLangs[0] || null;
        // Languages THIS text has a translation in, answering the same query dg-fastify.js's route
        // does (see the comment there: the reader's language popover greys out the rest at load
        // time). What it means here is "in the offline slice": the server reads the whole corpus and
        // can name more (dn22 has sr and de as well), those are languages this library does not
        // have, and app.js sends a request for them to the server whenever there is a connection.
        const found = db.selectObjects(
            "SELECT DISTINCT lang, translator FROM texts WHERE sutta_id = ? AND kind = 'translation' AND translator <> 'ai'",
            [suttaId]
        );
        // the project's order of translators, Sujato last, as dg-fastify.js textRoster (offline he came first)
        const order = [...new Set(found.map(r => r.lang))];
        const rank = r => {
            const k = `${r.lang}_${r.translator}`, i = (core.TRANSLATOR_PRIORITY[r.lang] || []).indexOf(k);
            return order.indexOf(r.lang) * 10000 + (i >= 0 ? i : k === 'en_sujato' ? 1001 : 1000);
        };
        const roster = found.sort((a, b) => rank(a) - rank(b));
        data.availableLangs = [...new Set(roster.map(r => r.lang))];
        data.availableTranslators = roster.map(r => `${r.lang}_${r.translator}`);
        // The single published database holds every edition, so the corpus list is the site's (dg-fastify.js textRoster); with
        // packs only the downloaded ones are here, and the list stays unknown (the reader then asks /api/text-online).
        if (!isPackDb()) data.availableEditions = core.textEditions(suttaId);
        // dg-fastify.js's audioLineHtml without the audio (no index here): app.js swaps in the site's line when online.
        data.audioHtml = core.principlesLineHtml(data.lang === 'ru');
        // The other Pali editions from the ed-* packs on this device (the same core code as the server's ?editions=), and which
        // of them this device holds for this text: the reader tells "online only" from "no text" with it (availableEditions
        // is the corpus list, from /api/text-online when online).
        if (data && !data.__status) {
            core.addEditions(data, suttaId, editions);
            data.downloadedEditions = core.textEditions(suttaId);
        }
        return data;
    },

    async nav({ suttaId, scope }) {
        const nav = core.navFor(suttaId, scope);
        return nav || { __status: 404, error: `Unknown sutta id: ${suttaId}` };
    },
};

for (const op of ['search', 'enrich', 'text']) {
    const plain = OPS[op];
    OPS[op] = async function (args) {
        const key = await scriptKey(args && args.script);
        if (args && args.script && !key) return { __needsServer: 'script' };
        let result;
        try { result = await plain.call(OPS, args); } catch (e) {
            if (!e.badRequest) throw e;
            result = { __status: 400, error: e.message };   // a pattern that cannot be searched: said in the server's words
        }
        if (key && result && !result.__status) {
            result = op === 'text' ? convertTextResult(result, key, args.mode) : convertSearchResult(result, key);
        }
        // dg-fastify.js's withSuggestions: a search with no hits offers the corpus's nearest word forms.
        if (op === 'search' && result && result.metadata && !result.metadata.tooShort && result.metadata.totalFiles === 0) {
            result.metadata.suggestions = core.suggestWords(core.stripSearchPunctuation(args.q || ''));
        }
        return result;
    };
}

self.onmessage = async (event) => {
    const { id, op, args } = event.data || {};

    // Answerable before the database is opened, and deliberately so: the page needs to know
    // whether a download is coming before it asks the reader about it.
    if (op === 'status') {
        try {
            if (args && args.nativeSql) {
                const present = !!nativeRequest(args.nativeSql, 'status').present;
                const wantManifest = !args || args.wantManifest !== false;
                const manifest = (present || !wantManifest) ? null : await fetchManifest(args.distBase);
                post({ id, ok: true, result: {
                    present, partialBytes: 0,
                    bytes: manifest ? (manifest.bytes_gz || manifest.bytes) : null,
                    build_id: manifest ? manifest.build_id : null,
                    langs: manifest ? manifest.langs : null,
                } });
                return;
            }
            // Cheap path first: nothing stored is the common case, and it must cost nothing.
            if (!(await anyStoredFiles())) {
                const partialBytes = await partialBytesAny();
                post({ id, ok: true, result: { present: false, partialBytes, bytes: null, build_id: null, langs: null } });
                return;
            }
            // Reported in BOTH branches: with only a half-imported pool file on disk (a download
            // interrupted by a reload) the stored file is rejected below, and this figure is the
            // only thing that tells the page there is something to continue.
            const partialBytes = await partialBytesAny();
            const pool = await getPool();
            const present = storedDatabases(pool).length > 0 || Object.keys(storedPacks(pool)).length > 0;
            // The manifest is fetched before the reader is asked about a download, so that the
            // question can name the real size instead of a number compiled in months ago. Callers
            // that never ask that question (the site: its button is the consent) pass
            // wantManifest:false and save the request.
            const wantManifest = !args || args.wantManifest !== false;
            const manifest = (present || !wantManifest) ? null : await fetchManifest(args && args.distBase);
            post({ id, ok: true, result: {
                present,
                // With a working library present there is nothing to continue (an interrupted UPDATE
                // leaves the old copy in place and usable), so the figure only matters otherwise.
                partialBytes: present ? 0 : partialBytes,
                // The consent dialog states what actually crosses the connection, not the size on
                // disk afterward — for a gzipped manifest those are no longer the same number.
                bytes: manifest ? (manifest.bytes_gz || manifest.bytes) : null,
                build_id: manifest ? manifest.build_id : null,
                langs: manifest ? manifest.langs : null,
            } });
        } catch (e) { post({ id, ok: false, error: e.message }); }
        return;
    }

    // "Is there anything new for me?" — one small JSON fetch, compared against the build the open
    // database records. It only reports; replacing 170MB is the reader's decision, not a
    // background one, so nothing is downloaded here. Answering false while offline is correct.
    if (op === 'check') {
        try {
            if (!db) throw new Error('database not opened');
            if (await packsMode(args)) {
                // the old single library on iOS: the update brings what it carried (planNativePacks), and says so in its size
                const single = args.nativeSql && !args.packs && openPackIds.size === 0 && !!nativeRequest(args.nativeSql, 'status').single;
                post({ id, ok: true, result: await checkPacks(args.packsBase || args.distBase, single ? SINGLE_LIBRARY_PACKS : args.packs, args.nativeSql ? nativeHas(args.nativeSql) : null) });
                return;
            }
            const local = db.selectObject("SELECT value FROM meta WHERE key = 'build_id'");
            const manifest = await fetchManifest(args.distBase);
            post({ id, ok: true, result: manifest ? {
                current: manifest.build_id === (local && local.value),
                build_id: manifest.build_id,
                bytes: manifest.bytes_gz || manifest.bytes,
                built_at: manifest.built_at,
                schema_supported: Number(manifest.schema_version) === SCHEMA_VERSION,
            } : { unknown: true } });
        } catch (e) { post({ id, ok: false, error: e.message }); }
        return;
    }

    // The pack files a download or an update would fetch, for a platform that transfers them itself (app.js prepareArchive):
    // the same choice as 'open' (a selection, else the defaults) and 'update' (a selection, else the packs on disk).
    if (op === 'packs-plan') {
        try {
            if (args.nativeSql) {
                const missing = await planNativePacks(args.nativeSql, args.packsBase || args.distBase, args);
                post({ id, ok: true, result: missing.map(p => ({ id: p.id, path: p.url || p.file, bytes: p.bytes_gz || 0, sha256: p.sha256_gz || '' })) });
                return;
            }
            const pool = await getPool();
            const want = args.packs || (args.kind === 'update' ? Object.keys(storedPacks(pool)) : args.firstPacks || null);
            const { missing } = await planPacks(pool, args.packsBase || args.distBase, want);
            post({ id, ok: true, result: missing.map(p => ({ id: p.id, path: p.url || p.file, bytes: p.bytes_gz || 0, sha256: p.sha256_gz || '' })) });
        } catch (e) { post({ id, ok: false, error: e.message }); }
        return;
    }

    if (op === 'update') {
        try {
            if (args && args.nativeSql) {
                // The native downloader has already replaced the file(s); this is the reopen.
                ready = args.packsOn
                    ? openNativePacks(args.nativeSql, args.packsBase || args.distBase, args.packs || nativePackFiles(nativeRequest(args.nativeSql, 'status')).map(f => f.id), true)
                    : openNative(args.nativeSql, true);
                post({ id, ok: true, result: await ready });
                return;
            }
            const pool = await getPool();
            // Packs: the open library keeps answering until applyPacks swaps it, in one synchronous step. No selection
            // saved (default packs, or a private window): the packs on disk are the selection — never the defaults,
            // which would add packs the reader did not pick (Cakkhu).
            const result = await (await packsMode(args)
                ? applyPacks(pool, args.packsBase || args.distBase, args.packs || Object.keys(storedPacks(pool)), args.packsFileBase)
                : fetchCurrent(pool, args.distBase));
            // Settings' button goes straight to the update, with no 'open' before it: without this every later request
            // failed with "database not opened" while the page took the library for ready.
            ready = Promise.resolve(result);
            post({ id, ok: true, result });
        } catch (e) { post({ id, ok: false, error: e.message }); }
        return;
    }

    if (op === 'open') {
        const distBase = args && args.distBase;
        const opener = allow => (args && args.nativeSql
            ? (args.packsOn ? openNativePacks(args.nativeSql, args.packsBase || distBase, allow ? (args.packs || args.firstPacks || null) : null, allow) : openNative(args.nativeSql, allow))
            : open(distBase, allow, args || {}));
        // `download: false` (the site's startup probe) must never be memoised when it comes back
        // empty: the reader may press Download a second later, and that call needs a real attempt,
        // not this empty answer replayed from `ready`.
        if (args && args.download === false) {
            try {
                // A successful ADOPTION is memoised exactly like a download — without this the worker
                // forgot the database it had just opened, and every later data request died with
                // "database not opened" while the page believed it was offline-ready: settings said
                // "Working offline", and the site's own search said "check your query (invalid regular
                // expression)". Direct fetches looked fine only because they happened in the page that
                // had done the download (which does set `ready`). Owner's Opera, reproduced here.
                const result = await (ready = ready || opener(false));
                if (result && result.present === false) ready = null;
                post({ id, ok: true, result });
            } catch (e) { ready = null; post({ id, ok: false, error: e.message }); }
            return;
        }
        ready = ready || opener(true);
        try { post({ id, ok: true, result: await ready }); }
        catch (e) { ready = null; post({ id, ok: false, error: e.message }); }
        return;
    }

    // The files of an offline voice (read/js/voice-offline.js, in a worker of its own): the library's transfer, but each file stays
    // in OPFS under its name, whole and checked; the page puts it where the voices live and removes it. A file already here is not
    // fetched again. args.files: [{ name, bytes, sha256, urls }].
    if (op === 'files') {
        let scratch = null;
        try {
            cancelRequested = false;
            const total = args.files.reduce((a, f) => a + f.bytes, 0);
            let done = 0;
            for (const f of args.files) {
                scratch = await openScratch(f.name).catch(e => { throw new Error(`no OPFS: ${e.message}`); });
                progressView = msg => Object.assign({}, msg, { loaded: done + (msg.loaded || msg.resumed || 0), total });
                for (let again = false; ; again = true) {
                    await fetchToScratch(f.urls, scratch, f.name, f.bytes, !!f.sha256);
                    if (!f.sha256) break;
                    const all = new Uint8Array(f.bytes);
                    scratch.read(all, { at: 0 });
                    const sum = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', all)), b => b.toString(16).padStart(2, '0')).join('');
                    if (sum === f.sha256) break;
                    scratch.truncate(0);   // glued from two versions, or damaged: once more from the start
                    if (again) throw new Error(`${f.name}: the downloaded file is damaged (checksum)`);
                }
                scratch.close();
                done += f.bytes;
            }
            if (cancelRequested) throw cancelledError();
            post({ id, ok: true, result: true });
        } catch (e) {
            try { scratch.close(); } catch (_) { /* closed, or never opened */ }
            post({ id, ok: false, error: e.message });
        }
        return;
    }

    // Stop an in-flight download. Unsolicited by the page's own flow — the card's × — so it answers
    // immediately and does not touch `ready`: the rejecting `open` call already does that.
    if (op === 'abort') {
        cancelRequested = true;
        try { if (activeAbort) activeAbort.abort(); } catch (_) {}
        console.log('[dg-offline] download cancelled by the reader');
        post({ id, ok: true, result: { cancelled: true } });
        return;
    }

    // "Remove the offline library": back to the server-backed site with no reinstall. The scratch
    // partial (if any) goes too — it belongs to a build nobody is downloading any more.
    if (op === 'delete') {
        try {
            // The native file first; the OPFS pool is then swept too, for a copy an earlier build
            // may have left.
            if (args && args.nativeSql) nativeRequest(args.nativeSql, 'delete');
            // A download in flight stops first: applyPacks would otherwise open the names removed below.
            cancelRequested = true;
            try { if (activeAbort) activeAbort.abort(); } catch (_) {}
            const pool = await getPool();
            if (db) { try { db.close(); } catch (_) {} db = null; }
            openPackNames = new Set();
            ready = null;
            let deleted = 0;
            for (const name of storedDatabases(pool)) {
                try { pool.unlink(name); deleted++; } catch (_) {}
            }
            for (const files of Object.values(storedPacks(pool))) for (const f of files) { try { pool.unlink(f.name); deleted++; } catch (_) {} }
            schemas = ['main'];
            openPackIds = new Set();
            await cleanScratchExcept(null);
            post({ id, ok: true, result: { deleted } });
        } catch (e) { post({ id, ok: false, error: e.message }); }
        return;
    }

    try {
        if (!ready) throw new Error('database not opened');
        await ready;
        const handler = OPS[op];
        if (!handler) throw new Error(`unknown op: ${op}`);
        post({ id, ok: true, result: await handler(args || {}) });
    } catch (e) {
        post({ id, ok: false, error: e.message });
    }
};
