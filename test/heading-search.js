#!/usr/bin/env node
// heading-search.js [dg.db] - the words of the other editions' headings are found by search, and only there.
const { DatabaseSync } = require('node:sqlite');
const assert = require('assert');
const db = new DatabaseSync(process.argv[2] || require('path').join(__dirname, '../dg.db'), { readOnly: true });
const one = (sql, ...p) => db.prepare(sql).get(...p), all = (sql, ...p) => db.prepare(sql).all(...p);

// The other editions' headings (owner 2026-12-25: suttantapiṭak stands in Siam Rath's dn1:0.1 and was not found): in a small
// table of their own, found by search, and not among the variants.
const head = all("SELECT txt, marks FROM headings WHERE segment_id = 'dn1:0.1'");
assert.ok(head.some(h => /^suttantapiṭake .*\(.*th\)$/.test(h.txt) && h.marks.startsWith('0-14')), 'dn1:0.1 has no Siam Rath heading');
const headings = one('SELECT count(*) c FROM headings').c;
assert.ok(headings > 3000 && headings < 20000, `headings: ${headings} lines`);
assert.strictEqual(one("SELECT count(*) c FROM texts WHERE kind = 'variant' AND segment_id = 'dn1:0.1'").c, 0, 'a heading got among the variants');
const core = require('../core/search-core.js');
const skeleton = {};
for (const r of all('SELECT id, category, dir_path, title, mr FROM suttas')) skeleton[r.id] = r;
core.init({ searchDb: db, DG_OFFLINE: '' });
core.setSkeleton(skeleton);
(async () => {
    const find = async (q, scope = 'default', exact = false) => (await core.buildSearchResponse(q, scope, exact, ['ru', 'en'])).data;
    for (const q of ['suttantapiṭak', 'suttantapitake dighanikayassa', 'suttantapi.ake']) {
        const d = await find(q);
        assert.ok(d.dn1 && d.dn1.segments.some(s => s.segment === 'dn1:0.1' && /suttantapiṭake/.test(s.variant)), `${q}: dn1 not found`);
        assert.ok(d.dn1.count === d.dn1.variant_count && d.dn1.variant_segs === 1, `${q}: not counted as a variant`);
    }
    assert.ok((await find('suttantapiṭake', 'default', true)).dn1, 'exact match does not find a heading');
    assert.ok(!(await find('suttantapiṭak', 'default,novariants')).dn1, 'the variants off: a heading is still found');
    // found by its new words only: "brahmajālasuttaṃ" (th, bjt) is the Mahāsaṅgīti's "Brahmajālasutta"
    assert.ok(!(await find('suttaṃ')).dn1?.segments.some(s => s.segment === 'dn1:0.2'), 'every "…suttaṃ" of the editions is found');
    db.close();
    console.log('heading-search: ok');
})().catch(e => { console.error(e); process.exit(1); });
