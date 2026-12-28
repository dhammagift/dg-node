#!/usr/bin/env node
// configs/reader/84000.json: id -> "volume.item" of the Siam Rath (Thai) edition, for the reader's external link to 84000.org
// (sutta_item.php?book=V&item=I opens the whole sutta of that item there, 84000's own "full sutta" form; 84000.org links every sutta back to dhamma.gift since 2026-12-28).
// From offline-data dhammagift/reference/pli/th (the "syaV.P" page and "paraN" item marks of each segment).
// Run: node scripts/build-84000.js <offline-data checkout>, then node scripts/build-ext-links.js
'use strict';
const fs = require('fs');
const path = require('path');
const dir = path.join(process.argv[2] || '../offline-data', 'dhammagift/reference/pli/th');
// Siam Rath prints no page marks in these books (offline-data build_editions.py SYA_VOLUME)
const SYA_VOLUME = { an5: 22, an6: 22, an7: 23, an9: 23 };
// Pārājika 1 opens with the Verañja section (items 1-8), a unit of its own at 84000.org: link the rule itself (owner 2026-12-28)
const FIRST_ITEM = { 'pli-tv-bu-vb-pj1': 9 };
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.json') && files.push(path.join(d, e.name)); })(dir);
const byBook = {};
for (const f of files) (byBook[path.dirname(f)] = byBook[path.dirname(f)] || []).push(f);
const nat = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const out = {};
for (const book of Object.keys(byBook).sort(nat)) {
    let vol = SYA_VOLUME[path.basename(book)] || null;   // carried from sutta to sutta inside the book
    for (const f of byBook[book].sort(nat)) {
        const id = path.basename(f).replace(/_reference-pli-th\.json$/, '');
        let item = null, at = null;
        for (const v of Object.values(JSON.parse(fs.readFileSync(f, 'utf8')))) {
            const s = /\bsya(\d+)\./.exec(v), p = /\bpara(\d+)/.exec(v);
            if (s && !SYA_VOLUME[path.basename(book)]) vol = +s[1];
            if (p && item === null) { item = +p[1]; at = vol; }
        }
        if (item !== null && at) out[id] = `${at}.${FIRST_ITEM[id] || item}`;
    }
}
const ids = Object.keys(out).sort(nat);
fs.writeFileSync(path.join(__dirname, '..', 'configs/reader/84000.json'), '{\n' + ids.map(id => `${JSON.stringify(id)}:${JSON.stringify(out[id])}`).join(',\n') + '\n}\n');
console.log(`84000.json: ${ids.length} texts`);
