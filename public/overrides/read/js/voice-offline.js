// DG voices with no network: the Pali voices (pratham, priyamvada) and the translation ones (en: alan, norman, kathleen;
// ru: ruslan, irina) run on the device - Piper's ONNX model in onnxruntime-web, read with the same rules as the voice
// service (pali-tts: web/pali-tts.js + pali_ipa.export() / respell.export(), served by the service itself, so nothing
// here copies the rules). Each voice is one download (~63 MB model); onnxruntime's wasm and the engine (~14 MB) come once
// with the first voice; the en/ru voices also need espeak-ng (web/espeak, the service's own espeak-ng-data): its code and
// common data once (~1 MB), then each language's dictionary once (en 0.2 MB, ru 9 MB). Kept in IndexedDB (not Cache Storage: the service worker
// deletes every cache but its own on each deploy). Synthesis runs in a worker, so the page does not freeze.
// Same code in the browser, the PWA and the apps (Capacitor WebView).
// voice.js imports this only once a voice is downloaded (localStorage dg_voice_offline: ids, comma-separated) or on a
// download / the offline voices window; Settings to go on with the queue below.
//
// Downloads go through the offline library's downloader and stand in one queue with it (owner 2026-11-30): in the apps the
// native one (DgDownload, goes on with the app minimised), elsewhere public/offline/db-worker.js. The voices asked for are in
// localStorage dg_voice_queue ([{vid, name, p: share done, err}]), so that every page shows them, any page can cancel one (it
// is taken off the list) and the next page goes on with them.
const APIS = [...(self.DG_TTS_URL ? [self.DG_TTS_URL.replace(/\/pali$/, '/offline/')] : []),  // as voice.js's DG_TTS_URLS
              'https://api.dhamma.gift/api/tts/offline/', 'https://api2.dhamma.gift/api/tts/offline/', '/api/tts/offline/'];
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/';
export const WASM_BYTES = 14239897;  // ort-wasm-simd-threaded.wasm of 1.30.0: sizes and progress only
const WASM_SHA = '3398c10d07d229bd91b364548e130e0e51a8e5704b88c7c083ebbeb78842dee2';
const KEY = 'dg_voice_offline', STALE = 'dg_voice_offline_stale', QUEUE = 'dg_voice_queue';
const OPFS = 'dg-voice.';  // the files on the way, in OPFS: not the library's prefix, which is swept with the library

export const ids = () => (localStorage.getItem(KEY) || '').split(',').filter(Boolean);
const notStale = vid => localStorage.setItem(STALE, (localStorage.getItem(STALE) || '').split(',').filter(x => x && x !== vid).join(','));
const setIds = list => list.length ? localStorage.setItem(KEY, list.join(',')) : localStorage.removeItem(KEY);

function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('dg-voice-offline', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('files');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const cut = e => { open.result.close(); reject(e || new Error('the storage was cut off')); };
      try {
        const tx = open.result.transaction('files', mode);
        tx.onerror = tx.onabort = () => cut(tx.error);
        const req = fn(tx.objectStore('files'));
        tx.oncomplete = () => { open.result.close(); resolve(req && req.result); };
      } catch (e) { cut(e); }   // thrown in here, nobody would hear of it and the voice stood at 100% for good
    };
  });
}
const get = key => idb('readonly', s => s.get(key));
// On load: the first test build kept one voice under 'meta'/'model' (dropped: download again); and localStorage must not
// name a voice the browser has evicted from IndexedDB
const migrated = get('meta').then(async m => {
  if (m) await idb('readwrite', s => s.clear());
  const have = await Promise.all(ids().map(vid => get('meta:' + vid)));
  setIds(ids().filter((vid, i) => have[i]));
}).catch(() => {});

// ms: a time limit for each server on its own - one for all of them was used up by the first that hangs
async function fetchList(urls, init, ms) {
  let err;
  for (const url of urls) {
    try {
      const r = await fetch(url, ms ? { ...init, signal: AbortSignal.timeout(ms) } : init);
      if (r.ok) return r;
      err = new Error(url + ' HTTP ' + r.status);
    } catch (e) { err = e; }
  }
  throw err;
}
const fetchAny = (name, init, ms) => fetchList(name.startsWith('http') ? [name] : APIS.map(base => base + name), init, ms);

// What the service offers: {rules, data, voices: {id: {label, bytes, tag}}}
export const offer = () => fetchAny('pali-ipa.json', {}, 8000).then(r => r.json());

async function bytes(r, onBytes) {
  const reader = r.body.getReader(), parts = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    onBytes(value.length);
  }
  return new Blob(parts);
}

// The downloaded voices: [{vid, label, tag, json}]
export async function list() {
  await migrated;
  return (await Promise.all(ids().map(vid => get('meta:' + vid)))).filter(Boolean);
}

// Whether onnxruntime + the engine still have to come with the next voice
export const needsShared = async () => !(await get('wasm'));

// What a voice still needs besides its model: [key, offline file, bytes] (onnxruntime, espeak's code and packs)
async function missing(o, v) {
  const want = [];
  if (!(await get('wasm'))) want.push(['wasm', null, WASM_BYTES]);
  if (v.lang === 'en' || v.lang === 'ru') {
    if (!(await get('espeak-wasm'))) want.push(['espeak-wasm', 'espeak.wasm', o.espeak.code]);
    for (const pack of ['core', v.lang]) {
      if (!(await get('espeak:' + pack))) want.push(['espeak:' + pack, `espeak-${pack}.bin`, o.espeak[pack]]);
    }
  }
  return want;
}

// --- The queue ---

export const queue = () => { try { return JSON.parse(localStorage.getItem(QUEUE)) || []; } catch (e) { return []; } };
function setQueue(list) {
  if (list.length) localStorage.setItem(QUEUE, JSON.stringify(list)); else localStorage.removeItem(QUEUE);
  window.dispatchEvent(new CustomEvent('dg:voice-queue', { detail: list }));  // (other pages get the storage event)
}
const waiting = vid => queue().find(j => j.vid === vid && !j.err);
const coming = () => queue().filter(j => !j.err || j.err === 'net');
const note = (vid, patch) => setQueue(queue().map(j => j.vid === vid ? { ...j, ...patch } : j));
const running = new Map();  // vid -> AbortController: the ones this page has taken on
const names = new Map();    // vid -> its prepared job: the files that are its own while it is running

export function enqueue(vid, name) {
  const rest = queue().filter(j => j.vid !== vid || !j.err);  // one that failed starts over at the end
  if (!rest.some(j => j.vid === vid)) rest.push({ vid, name, p: 0 });
  setQueue(rest);
  run();
}
// No vid: all of them
export async function cancel(vid) {
  setQueue(queue().filter(j => vid && j.vid !== vid));
  stopCancelled();
  await migrated;
  await tidy();
}
// Another page took it off the list, or this one did
function stopCancelled() {
  let any = false;
  for (const [vid, ctrl] of running) if (!queue().some(j => j.vid === vid)) { ctrl.abort(); running.delete(vid); any = true; }
  return any;
}
window.addEventListener('storage', e => { if ((e.key === QUEUE || e.key === null) && stopCancelled()) tidy().catch(() => {}); });
// A page opened, or the network came back: on with what was cut off
export function resume() {
  if (window.top !== window) return;  // (Settings in its sheet: the page around it does)
  if (queue().some(j => j.err === 'net')) setQueue(queue().map(j => j.err === 'net' ? { ...j, err: undefined } : j));
  run();
}
window.addEventListener('online', resume);

// The one line everything this site downloads stands in: a Web Lock, first come first served, in all tabs. The library's
// transfer takes the same one (public/offline/app.js). Without locks, one after another on this page.
let line = Promise.resolve();
const inLine = (job, signal) => navigator.locks ? navigator.locks.request('dg-download', { signal }, job) : (line = line.then(job, job));

let retryAt;
async function run() {
  await migrated;
  for (const { vid, err } of queue()) {
    if (err || running.has(vid)) continue;
    const ctrl = new AbortController(), { signal } = ctrl;
    running.set(vid, ctrl);
    // (its turn has come: another tab may have fetched it meanwhile)
    const job = async () => { if (!signal.aborted && waiting(vid)) await download(vid, signal); };
    // the native downloader has its own line, and must have them all before the app leaves the screen
    (native() ? job() : inLine(job, signal)).catch(e => {
      if (signal.aborted) return;
      const err = why(e);
      console.warn('[dg-voice] ' + vid + ' was not downloaded (' + err + '):', e);
      note(vid, { err });
      clearTimeout(retryAt);
      if (queue().some(j => j.err === 'net')) retryAt = setTimeout(resume, 60000);
    }).then(() => {
      if (running.get(vid) === ctrl) running.delete(vid);
      return tidy();
    }).then(run, () => {});
  }
}
// space / server: said, and left to the person; net: goes on by itself
function why(e) {
  const text = `${e?.name} ${e?.message || e}`;
  if (e?.later && !/space|quota/i.test(text)) return 'net';
  if (/space|quota/i.test(text)) return 'space';
  return !navigator.onLine || /fetch|load failed|network|stalled|time|no data|HTTP 5|ended|resolve|connect|stream|reset|reach|lost/i.test(text) ? 'net' : 'server';
}

// Nothing stays behind: the half and whole files, and the prepared parts, of voices that are not on the way any more
async function tidy() {
  const jobs = await Promise.all(coming().map(j => get('job:' + j.vid)));
  const vids = jobs.map(j => j?.vid);
  const old = ((await idb('readonly', s => s.getAllKeys())) || []).filter(k => String(k).startsWith('job:') && !vids.includes(k.slice(4)));
  if (old.length) await idb('readwrite', s => old.forEach(k => s.delete(k)));
  await dropShared();
  // (counted at the last moment: a voice taken on while this was reading is on the list too)
  const keep = [...jobs, ...[...running.keys()].map(vid => names.get(vid))].flatMap(j => j ? j.files.map(f => f.name) : []);
  if (native()) await native().voiceClear({ keep: JSON.stringify(keep) }).catch(() => {});
  try {
    const root = await navigator.storage.getDirectory();
    for await (const name of root.keys()) {
      if (name.startsWith(OPFS) && !keep.includes(name.slice(OPFS.length))) await root.removeEntry(name).catch(() => {});
    }
  } catch (e) {}  // no OPFS here: nothing was put there
}

// --- One voice ---

// Everything small is fetched now, the files are named with their servers. Kept until the voice is stored: the native
// downloader may end with the page asleep and the network gone by the time it wakes.
async function prepare(vid) {
  const kept = await get('job:' + vid);
  let o;
  try { o = await offer(); } catch (e) { if (kept) return kept; throw e; }
  const v = o.voices[vid];
  if (!v) throw new Error('voice ' + vid + ' is not offered offline');
  const want = (await missing(o, v)).map(w => w[0]), es = want.some(k => k.startsWith('espeak'));
  const at = file => APIS.map(base => new URL(base + file, window.dgPlatform?.onlineBase || location.origin).href);
  const files = [{ key: 'model:' + vid, name: `${vid}.${(v.sha256 || v.tag).slice(0, 12)}.onnx`, bytes: v.bytes, sha256: v.sha256, urls: at(vid + '.onnx') }];
  if (want.includes('wasm')) files.push({ key: 'wasm', name: 'ort-1.30.0.wasm', bytes: WASM_BYTES, sha256: WASM_SHA, urls: [ORT + 'ort-wasm-simd-threaded.wasm'] });
  for (const pack of ['core', v.lang]) {
    if (want.includes('espeak:' + pack)) files.push({ key: 'espeak:' + pack, name: `espeak-${pack}.${o.espeak.tag}.bin`, bytes: o.espeak[pack], urls: at(`espeak-${pack}.bin`) });
  }
  const text = r => r.text(), ms = 30000;
  const [json, engine, ort, esJs, esWasm] = await Promise.all([
    fetchAny(vid + '.onnx.json', {}, ms).then(r => r.json()),
    fetchAny('pali-tts.js', {}, ms).then(text),
    want.includes('wasm') ? fetchAny(ORT + 'ort.wasm.bundle.min.mjs', {}, ms).then(text) : null,
    es ? fetchAny('espeak.mjs', {}, ms).then(text) : null,
    es ? fetchAny('espeak.wasm', {}, ms).then(r => r.blob()) : null,
  ]);
  const job = { vid, files, commas: o.commas, put: {
    ['meta:' + vid]: { vid, label: v.label, lang: v.lang || 'pi', gain: v.gain || 1, tag: v.tag, json },
    rules: { rules: o.rules, data: o.data, respell: o.respell }, engine, 'engine-tag': o.engine,
    ...(ort && { ort }), ...(es && { 'espeak-js': esJs, 'espeak-wasm': esWasm, 'espeak-tag': o.espeak.tag }) } };
  if (waiting(vid)) await idb('readwrite', s => s.put(job, 'job:' + vid));
  return job;
}

// Nothing is stored until all is in.
async function download(vid, signal) {
  const job = await prepare(vid);
  signal.throwIfAborted();
  names.set(vid, job);
  let shown = 0;
  const onProgress = (done, total) => {
    const p = Math.min(done / total, 1);
    if (signal.aborted || Math.abs(p - shown) < 0.01) return;
    note(vid, { p: shown = p });
  };
  await transfer(job, onProgress, signal, async blobs => {
    signal.throwIfAborted();
    await idb('readwrite', s => {
      job.files.forEach((f, i) => s.put(blobs[i], f.key));
      for (const [key, value] of Object.entries(job.put)) s.put(value, key);
      s.delete('job:' + vid);
    });
  });
  await syncCommas(job).catch(() => {});
  try { await navigator.storage?.persist?.(); } catch (e) {}  // ask the browser not to evict it
  setIds([...new Set([...ids(), vid])]);
  notStale(vid);
  stopWorker();
  setQueue(queue().filter(j => j.vid !== vid));
  window.dispatchEvent(new CustomEvent('dg:voice-done', { detail: vid }));
}

// The apps' downloader, where it takes voices: an app from the store gets this file from the site before it gets that
// downloader, and goes the page's way then.
let noNative = false;
function native() {
  const D = window.Capacitor?.Plugins?.DgDownload;
  return !noNative && typeof D?.voice === 'function' ? D : null;
}

// Puts what has arrived in its place - with the page on the screen: the phone wakes the app when a download ends and puts it to
// sleep again at once, the storage cut off in the middle (iPhone 16 Pro, Test Lab 2026-12-24: both voices were thrown away at
// 99%). Tried again then; what is downloaded stays for the next start.
async function whenShown(job, signal) {
  for (let n = 1; ; n++) {
    while (document.visibilityState === 'hidden' && !signal.aborted) {
      await new Promise(go => { for (const on of ['visibilitychange', 'resume']) document.addEventListener(on, go, { once: true }); setTimeout(go, 5000); });
    }
    signal.throwIfAborted();
    let late;
    const limit = new Promise((_, no) => { late = setTimeout(() => no(new Error('the storage does not answer')), 90000); });
    try { return await Promise.race([job(), limit]); } catch (e) {
      if (signal.aborted || /space|quota/i.test(`${e?.name} ${e?.message}`)) throw e;
      console.warn('[dg-voice] not stored, try ' + n + ':', String(e));
      if (n >= 6) throw Object.assign(new Error('not stored: ' + e), { later: true });
      await new Promise(go => setTimeout(go, 1000 * n));
    } finally { clearTimeout(late); }
  }
}

// Gets the files and hands them to `store` as Blobs, in the order of job.files; they may be removed once it is done
async function transfer(job, onProgress, signal, store) {
  const { vid, files } = job, total = files.reduce((n, f) => n + f.bytes, 0), D = native();
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const room = need => { if (est?.quota && est.quota - est.usage < need) throw new Error('no space'); };
  if (D) {
    room(total * 1.1);
    const ru = (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage')) === 'ru', name = queue().find(j => j.vid === vid)?.name || vid;
    const heard = await D.addListener('voice', e => { if (e.id === vid) onProgress(e.loaded, total); });
    try {
      const { path } = await D.voice({ id: vid,
        files: JSON.stringify(files.map(f => ({ path: f.name, bytes: f.bytes, sha256: f.sha256 || '', urls: f.urls }))),
        text: ru ? 'Скачивание голоса ' + name : 'Downloading the voice ' + name,
        done: ru ? 'Голос ' + name + ' скачан. Откройте приложение, чтобы закончить.' : 'The voice ' + name + ' is downloaded. Open the app to finish.' });
      // as files, one voice at a time: three of them at once are 200 MB of an iPhone's memory
      return await (line = line.catch(() => {}).then(() => whenShown(async () => store(await Promise.all(files.map(async f => {
        const blob = await (await fetch(window.Capacitor.convertFileSrc(path + '/' + f.name))).blob();
        if (blob.size !== f.bytes) throw new Error(f.name + ' came back damaged');
        return blob;
      }))), signal)));
    } catch (e) {
      if (e?.code !== 'UNIMPLEMENTED') throw e;
      noNative = true;
    } finally { heard?.remove?.(); }
  }
  let root;
  try {
    root = await navigator.storage.getDirectory();
    let here = 0;  // what of it is on the disk already
    for (const f of files) here += await root.getFileHandle(OPFS + f.name).then(h => h.getFile()).then(x => x.size, () => 0);
    room(total * 2.1 - here);  // on the way and in its place, for a moment both
    signal.throwIfAborted();
    await inWorker(files, onProgress, signal);
  } catch (e) {
    if (root && !e.noWorker) throw e;
    // a browser without OPFS (a private window), or an older db-worker.js: in memory, from the start each time
    let done = 0;
    return store(await Promise.all(files.map(f => fetchList(f.urls, { signal }).then(r => bytes(r, n => onProgress(done += n, total))))));
  }
  // Copied, not the File itself: Safari's IndexedDB keeps on reading it from OPFS, where tidy() has removed it (NotFoundError)
  return whenShown(async () => store(await Promise.all(files.map(async f => new Blob([await (await (await root.getFileHandle(OPFS + f.name)).getFile()).arrayBuffer()])))), signal);
}

// db-worker.js, in a worker of its own: the library's one may be answering searches, and its cancel is not ours
function inWorker(files, onProgress, signal) {
  const w = new Worker('/offline/db-worker.js', { type: 'module' });
  return new Promise((resolve, reject) => {
    const noWorker = message => reject(Object.assign(new Error(message), { noWorker: true }));
    w.onerror = e => noWorker(e.message || 'the download worker failed');
    w.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.loaded, data.total);
      else if (data.id === 1 && data.ok) resolve();
      else if (data.id === 1) /^no OPFS|not opened|unknown op/.test(data.error) ? noWorker(data.error) : reject(new Error(data.error));
    };
    signal.addEventListener('abort', () => w.postMessage({ id: 2, op: 'abort' }));
    w.postMessage({ id: 1, op: 'files', args: { files: files.map(f => ({ ...f, name: OPFS + f.name })) } });
  }).finally(() => w.terminate());
}

// Pauses by meaning (pali-tts commas/commas4n.json, ~0.5 MB gzipped): the service's own table, kept apart from the
// rules so a new table reaches devices without a new app; a voice reads without it until it arrives. true: it changed.
async function syncCommas(o) {
  if (!o.commas || (await get('commas-tag')) === o.commas.tag) return false;
  const table = await fetchAny('commas-pi.json').then(r => r.json()).catch(() => null);
  if (!table) return false;
  await idb('readwrite', s => { s.put(table, 'commas'); s.put(o.commas.tag, 'commas-tag'); });
  return true;
}

export async function remove(vid) {
  await migrated;
  await idb('readwrite', s => { s.delete('meta:' + vid); s.delete('model:' + vid); });
  setIds(ids().filter(x => x !== vid));
  notStale(vid);
  stopWorker();
  await dropShared();
}
// What no voice here needs any more: with the last voice onnxruntime and the engine go too, a language's dictionary with the
// last voice of it. Not while a voice is on the way: it counts on what is here.
async function dropShared() {
  if (coming().length) return;
  const langs = (await Promise.all(ids().map(x => get('meta:' + x)))).map(m => m?.lang);
  await idb('readwrite', s => {
    if (!langs.length) return void s.clear();
    for (const lang of ['en', 'ru']) if (!langs.includes(lang)) s.delete('espeak:' + lang);
    if (!langs.some(l => l === 'en' || l === 'ru')) ['espeak-js', 'espeak-wasm', 'espeak:core', 'espeak-tag'].forEach(k => s.delete(k));
  });
}

// When online: newer rules come in silently (a few KB); a newer model only marks the voice stale (an update icon in the
// voice list downloads it again).
export async function refresh() {
  if (!ids().length) return;
  const o = await offer(), r = await get('rules');
  if (!r || r.rules !== o.rules || JSON.stringify(r.respell) !== JSON.stringify(o.respell) || (await get('engine-tag')) !== o.engine) {
    const engine = await fetchAny('pali-tts.js').then(x => x.text());
    await idb('readwrite', s => {
      s.put({ rules: o.rules, data: o.data, respell: o.respell }, 'rules');
      s.put(engine, 'engine');
      s.put(o.engine, 'engine-tag');
    });
    stopWorker();
  }
  if (await syncCommas(o)) stopWorker();
  // a newer espeak build: its code and the packs on the device come again (~1 MB, ru 9 MB)
  const esTag = await get('espeak-tag');
  if (o.espeak && esTag && esTag !== o.espeak.tag) {
    const packs = (await Promise.all(['core', 'en', 'ru'].map(async p => (await get('espeak:' + p)) && p))).filter(Boolean);
    const [js, wasm, ...files] = await Promise.all([fetchAny('espeak.mjs').then(x => x.text()),
      fetchAny('espeak.wasm').then(x => x.blob()), ...packs.map(p => fetchAny(`espeak-${p}.bin`).then(x => x.blob()))]);
    await idb('readwrite', s => {
      s.put(js, 'espeak-js');
      s.put(wasm, 'espeak-wasm');
      packs.forEach((p, i) => s.put(files[i], 'espeak:' + p));
      s.put(o.espeak.tag, 'espeak-tag');
    });
    stopWorker();
  }
  const gains = (await list()).filter(m => o.voices[m.vid] && (o.voices[m.vid].gain || 1) !== (m.gain || 1));
  if (gains.length) {  // the service's loudness for a voice changed: no new download needed
    await idb('readwrite', s => gains.forEach(m => s.put({ ...m, gain: o.voices[m.vid].gain || 1 }, 'meta:' + m.vid)));
    stopWorker();
  }
  const stale = (await list()).filter(m => o.voices[m.vid] && o.voices[m.vid].tag !== m.tag).map(m => m.vid);
  localStorage.setItem(STALE, stale.join(','));  // voice.js shows an update icon for these
}

const WORKER = `
let sp, eng, queue = Promise.resolve();
async function handle(m) {
  try {
    if (m.init) {
      const ort = await import(m.init.ort);
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmBinary = m.init.wasm;
      eng = await import(m.init.engine);
      const pali = eng.makePali(m.init.data, m.init.commas || {});
      let tr = null;
      if (m.init.espeak) {  // en/ru: espeak-ng's code and its data files, unpacked from the service's packs
        const files = {};
        for (const pack of m.init.espeak.packs) {
          const v = new DataView(pack), n = v.getUint32(0, true);
          let at = 4 + n;
          for (const [path, size] of JSON.parse(new TextDecoder().decode(new Uint8Array(pack, 4, n)))) {
            files[path] = new Uint8Array(pack, at, size);
            at += size;
          }
        }
        const es = await eng.loadEspeak((await import(m.init.espeak.js)).default, files, {
          wasmBinary: m.init.espeak.wasm, locateFile: f => f });  // (its own URL is a blob: no relative paths from it)
        tr = eng.makeTranslation(m.init.respell, pali, es);
      }
      sp = await eng.makeSpeaker(ort, pali, m.init.model, m.init.json, { translation: tr, lang: m.init.lang, gain: m.init.gain });
      postMessage({ id: m.id });
    } else {
      const { pcm, sr } = await sp.speak(m.text, m.rate);
      postMessage({ id: m.id, b64: eng.wavBase64(pcm, sr) });
    }
  } catch (e) { postMessage({ id: m.id, error: String(e && e.message || e) }); }
}
onmessage = e => { queue = queue.then(() => handle(e.data)); };
`;
// One worker per voice, at most two: Pali and translation lines alternate, and a worker that starts over takes seconds
const workers = new Map();  // vid -> {vid, w, speak}, oldest first
function stopWorker(vid) {
  for (const [id, me] of workers) if (!vid || id === vid) { me.w.terminate(); me.fail(new Error('voice ' + id + ' stopped')); workers.delete(id); }
}

function startWorker(vid) {
  const urls = [];
  const url = (s, type) => { const u = URL.createObjectURL(new Blob([s], { type })); urls.push(u); return u; };
  const w = new Worker(url(WORKER, 'text/javascript'), { type: 'module' });
  const waiting = new Map();
  let n = 0;
  w.onmessage = ({ data }) => {
    const p = waiting.get(data.id);
    waiting.delete(data.id);
    if (p) data.error ? p.reject(new Error(data.error)) : p.resolve(data.b64);
  };
  const call = msg => new Promise((resolve, reject) => {
    const id = ++n;
    waiting.set(id, { resolve, reject });
    w.postMessage({ ...msg, id });
  });
  const ready = (async () => {
    const [m, model, r, wasm, ort, engine, commas] = await Promise.all(['meta:' + vid, 'model:' + vid, 'rules', 'wasm', 'ort', 'engine', 'commas'].map(get));
    if (!m || !model) throw new Error('voice ' + vid + ' is not downloaded');
    const lang = m.lang || 'pi';
    let espeak = null;
    if (lang === 'en' || lang === 'ru') {  // ('pi-own', the owner's Pali voice, reads like pratham: no espeak)
      const [js, ew, ...packs] = await Promise.all(['espeak-js', 'espeak-wasm', 'espeak:core', 'espeak:' + lang].map(get));
      if (!js || !ew || packs.some(p => !p)) throw new Error('espeak for ' + vid + ' is not downloaded');
      espeak = { js: url(js, 'text/javascript'), wasm: await ew.arrayBuffer(), packs: await Promise.all(packs.map(p => p.arrayBuffer())) };
    }
    await call({ init: { data: r.data, commas, respell: r.respell, json: m.json, model: new Uint8Array(await model.arrayBuffer()), lang, espeak, gain: m.gain || 1,
                         wasm: await wasm.arrayBuffer(), ort: url(ort, 'text/javascript'), engine: url(engine, 'text/javascript') } });
  })();
  const me = { vid, w, speak: (text, rate) => ready.then(() => call({ text, rate })),
               fail: e => { for (const p of waiting.values()) p.reject(e); waiting.clear(); } };
  const drop = () => { if (workers.get(vid) === me) workers.delete(vid); w.terminate(); };
  // the worker itself died (out of memory, its script refused): the waiting lines get an error, the next line a new worker
  w.onerror = e => { me.fail(new Error('voice ' + vid + ': ' + (e.message || 'worker failed'))); drop(); };
  ready.catch(drop).then(() => urls.forEach(u => URL.revokeObjectURL(u)));  // all imported by now, or never will be
  return me;
}

// base64 WAV (voice.js plays it like the service's base64 mp3). rate as sent to the service (1 = the tuned pace).
export async function speak(text, rate, vid) {
  await migrated;
  let me = workers.get(vid);
  if (!me) {
    if (workers.size >= 2) stopWorker(workers.keys().next().value);
    workers.set(vid, me = startWorker(vid));
  }
  return me.speak(text, rate);
}
