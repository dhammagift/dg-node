#!/usr/bin/env node
// edited-copies.js [dg.db] - the edited Sujato and Brahmali beside their originals (build-search-db.js foldEdited, core allTexts):
// the reader gets either whole, the edited one by default; the search shows the edited line, found by the original's words too.
const { DatabaseSync } = require('node:sqlite');
const assert = require('assert');
const db = new DatabaseSync(process.argv[2] || require('path').join(__dirname, '../dg.db'), { readOnly: true });
const all = (sql, ...p) => db.prepare(sql).all(...p);
if (!all("SELECT 1 FROM sqlite_master WHERE name = 'pure'").length) { console.log('edited-copies: no edited copies in this database, nothing to check'); process.exit(0); }
const core = require('../core/search-core.js');
const skeleton = {};
for (const r of all('SELECT id, category, dir_path, title, mr FROM suttas')) skeleton[r.id] = r;
core.init({ searchDb: db, DG_OFFLINE: '' });
core.setSkeleton(skeleton);
const E = 'en_sujato+edited+o', S = 'en_sujato';
(async () => {
    const lines = all('SELECT * FROM pure'), texts = new Set(lines.map(l => l.sutta_id));
    assert.ok(lines.length > 1000 && lines.length < 40000, `${lines.length} changed lines`);
    // every kept line stands beside an edited one that differs; no text has rows of both
    assert.strictEqual(all(`SELECT count(*) c FROM pure p JOIN texts t ON t.sutta_id = p.sutta_id AND t.segment_id = p.segment_id AND t.kind = 'translation'
        AND t.lang = 'en' AND t.translator = p.translator AND t.txt <> p.txt`)[0].c, lines.length, 'a kept line without its edited one');
    for (const [edited, own] of Object.entries(core.PURE_OF)) assert.strictEqual(all(`SELECT count(*) c FROM (SELECT sutta_id FROM texts WHERE translator = ? AND lang = 'en'
        INTERSECT SELECT sutta_id FROM texts WHERE translator = ? AND lang = 'en')`, edited, own)[0].c, 0, `${edited}: rows of both in one text`);
    // the reader: both whole, the edited one by default
    const read = async (id, tr) => Object.fromEntries((await core.getFullTextData(id, ['en'], tr)).segments.map(s => [s.segment, s.translations]));
    let checked = 0;
    for (const id of [...texts].filter((x, i) => i % 40 === 0)) {
        const key = Object.keys(core.PURE_OF).find(k => lines.some(l => l.sutta_id === id && l.translator === k)), e = `en_${key}`, o = `en_${core.PURE_OF[key]}`;
        const both = await read(id, [e, o]);
        const segs = Object.values(both).filter(t => t[e] !== undefined || t[o] !== undefined);
        assert.ok(segs.length && segs.every(t => t[e] !== undefined && t[o] !== undefined), `${id}: a line is missing in one of the two`);
        for (const l of lines) if (l.sutta_id === id && both[l.segment_id]) { assert.strictEqual(both[l.segment_id][o], l.txt); assert.notStrictEqual(both[l.segment_id][e], l.txt); }
        assert.strictEqual(segs.filter(t => t[e] !== t[o]).length, lines.filter(l => l.sutta_id === id && both[l.segment_id]).length, `${id}: other lines differ too`);
        const def = await read(id, null), shown = new Set(Object.values(def).flatMap(t => Object.keys(t)));
        assert.ok(!shown.has(o), `${id}: the original is shown by default`);
        checked++;
    }
    // the search: "suffering" leads to the line, which is shown with our word; the original's line is never shown
    const l = lines.find(x => /suffering/i.test(x.txt) && x.translator === 'sujato+edited+o' && /^(sn|mn|dn|an)\d/.test(x.sutta_id)
        && !/suffering/i.test(all("SELECT txt FROM texts WHERE segment_id = ? AND translator = ?", x.segment_id, x.translator)[0].txt));
    for (const [q, exact] of [['suffering', false], ['suffering', true], ['suffer.ng', false]]) {
        const d = (await core.buildSearchResponse(q, 'default', exact, ['en'])).data;
        const seg = d[l.sutta_id] && d[l.sutta_id].segments.find(s => s.segment === l.segment_id);
        assert.ok(seg && seg.translations[E] && !/suffering/i.test(seg.translations[E]), `${q}: ${l.segment_id} not found or not in our wording`);
        assert.ok(!JSON.stringify(d).includes(`"${S}":"${l.txt.slice(0, 40)}`), 'the original line is shown');
        assert.ok(!/"via"/.test(JSON.stringify(d)));
        assert.ok(d[l.sutta_id].count > 0, 'counted as no match');
    }
    db.close();
    console.log(`edited-copies: ok (${lines.length} lines in ${texts.size} texts, ${checked} texts read both ways)`);
})().catch(e => { console.error(e); process.exit(1); });
