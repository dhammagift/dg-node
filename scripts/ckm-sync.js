#!/usr/bin/env node
// Cūḷakalyāṇamitta: pulls the owner's Google Sheet (tabs rules, objections, tests) as CSV and writes
// ckm-data/<tab>.json for the MCP tools get_instructions and objections. The sheet must be viewable by link.
//   node scripts/ckm-sync.js          sync
//   node scripts/ckm-sync.js --test   parser self-check
const fs = require('fs');
const path = require('path');

const SHEET_ID = '14VKUNqAFhygpCc5VTJeqpgcUGQWcmTEfQWpRgCj2lc4';
const TABS = { rules: 1840952824, objections: 1155506864, tests: 1436766467 };
const OUT = path.join(__dirname, '..', 'ckm-data');

// RFC 4180: quoted fields may hold commas, newlines and "" for a quote
function parseCsv(text) {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
        else if (c === '"') q = true;
        else if (c === ',') { row.push(f); f = ''; }
        else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
        else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows;
}

function toObjects(rows) {
    const [head, ...rest] = rows;
    return rest.filter(r => r.some(v => v.trim())).map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] || '').trim()])));
}

async function main() {
    fs.mkdirSync(OUT, { recursive: true });
    for (const [tab, gid] of Object.entries(TABS)) {
        const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${gid}`;
        const r = await fetch(url, { headers: { 'user-agent': 'dg-ckm-sync/1.0 (+https://dhamma.gift/)' }, redirect: 'follow' });
        const text = await r.text();
        if (!r.ok || /^\s*<!DOCTYPE html/i.test(text)) throw new Error(`${tab}: HTTP ${r.status}, not CSV (is the sheet viewable by link?)`);
        const rows = toObjects(parseCsv(text));
        const file = path.join(OUT, tab + '.json');
        const json = JSON.stringify({ synced: new Date().toISOString(), rows }, null, 1);
        fs.writeFileSync(file + '.tmp', json); fs.renameSync(file + '.tmp', file);
        console.log(`${tab}: ${rows.length} rows`);
    }
}

if (process.argv.includes('--test')) {
    const assert = require('assert');
    const t = toObjects(parseCsv('a,b\r\n1,"x, ""y""\nz"\n,\n2,\n'));
    assert.deepStrictEqual(t, [{ a: '1', b: 'x, "y"\nz' }, { a: '2', b: '' }]);
    console.log('ok');
} else main().catch(e => { console.error('ckm-sync: ' + e.message); process.exit(1); });
