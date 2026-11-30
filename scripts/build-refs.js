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
// a text we keep inside a range (an1.1 in an1.1-10, sn12.83 in sn12.83-92): the range, and the text's own lines in it, the way
// the server opens /an1.9 (core/search-core.js findRangeContaining; Cakkhu's review 2026-11-30: 143 numbers went to the search)
const { DatabaseSync } = require('node:sqlite');
const ids = new Set(new DatabaseSync(path.join(REPO, 'dg.db'), { readOnly: true }).prepare('SELECT id FROM suttas').all().map((r) => r.id));
function rangeOf(id) {
    const m = /^([a-z-]+\d+\.|[a-z-]+)(\d+)$/.exec(id);
    if (!m) return null;
    const re = new RegExp('^' + m[1].replace(/\./g, '\\.') + '(\\d+)-(\\d+)$');
    for (const r of ids) { const x = re.exec(r); if (x && +m[2] >= +x[1] && +m[2] <= +x[2]) return r; }
    return null;
}
const lost = [];
for (const [k, v] of Object.entries(refs)) {
    const id = v.split(':')[0];
    if (ids.has(id)) continue;
    const r = rangeOf(id);
    // SuttaCentral's own grouping (sn12.93-103, an1.132-139) where ours differs: our range of its first text, at that text
    const start = !r && /^(.+?\.?)(\d+)-\d+$/.exec(id), r2 = start && rangeOf(start[1] + start[2]);
    if (r) refs[k] = r + ':' + v;
    else if (r2) refs[k] = r2 + ':' + start[1] + start[2];
    else { lost.push(k + ' ' + v); delete refs[k]; }
}
if (lost.length) console.log(`not in dg.db, left out (${lost.length}): ${lost.slice(0, 10).join(', ')}`);
fs.writeFileSync(path.join(REPO, 'configs/reader/refs.json'), JSON.stringify(refs));
const n = (p) => Object.keys(refs).filter((k) => p.test(k)).length;
console.log(`refs.json: ${n(/^[a-z]+\d/)} BJT numbers, ${n(/^pts:/)} PTS pages`);
