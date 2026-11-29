#!/usr/bin/env node
// Other numberings of our texts -> our id, so a person can come with the number they know (owner 2026-11-29: «человеческие
// индексы текстов»). Output configs/reader/refs.json, committed; run again only when a source changes:
//   BJT (Sri Lankan edition, tipitaka.lk structure): public/overrides/js/linksbjt.js  "sn-5-12-2-1" -> key "sn5.12.2.1"
//   PTS volume and page: SuttaCentral's reference files (sc_bilara_data/reference/pli/ms, segment -> "pts-vp-pli5.421")
//     -> key "pts:sn5.421" = the line where that page starts. DN MN SN AN and the Vinaya only: the one-volume books
//     are cited by page or by verse, which reads like our own ids.
// Usage: node scripts/build-refs.js <path to sc_bilara_data/reference/pli/ms>
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.join(__dirname, '..');
const SRC = process.argv[2];
if (!SRC || !fs.existsSync(SRC)) { console.error('usage: build-refs.js <sc_bilara_data/reference/pli/ms>'); process.exit(1); }
const refs = {};
const put = (k, v) => { if (!(k in refs)) refs[k] = v; };

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(REPO, 'public/overrides/js/linksbjt.js'), 'utf8').replace(/^(\s*)(const|let) /gm, '$1var '), ctx);
for (const [id, code] of ctx.bjtLinksData) {
    const m = code && /^(?:kn-)?([a-z]+)-(\d+(?:-\d+)*)$/.exec(code);
    if (m) put(m[1] + m[2].replace(/-/g, '.'), id.toLowerCase());
}

const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => natural(a.name, b.name))
    .flatMap((d) => d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith('.json') ? [path.join(dir, d.name)] : []);
for (const [book, dir] of [['dn', 'sutta/dn'], ['mn', 'sutta/mn'], ['sn', 'sutta/sn'], ['an', 'sutta/an'], ['vin', 'vinaya']]) {
    for (const f of files(path.join(SRC, dir))) {
        for (const [seg, v] of Object.entries(JSON.parse(fs.readFileSync(f, 'utf8')))) {
            const m = /\bpts-vp-pli(\d+)\.(\d+)\b/.exec(v);
            if (m) put(`pts:${book}${m[1]}.${m[2]}`, seg);
        }
    }
}
fs.writeFileSync(path.join(REPO, 'configs/reader/refs.json'), JSON.stringify(refs));
const n = (p) => Object.keys(refs).filter((k) => p.test(k)).length;
console.log(`refs.json: ${n(/^[a-z]+\d/)} BJT numbers, ${n(/^pts:/)} PTS pages`);
