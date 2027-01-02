#!/usr/bin/env node
// Your own translations on your own Dhamma.Gift: every file of a folder goes into dg.db at the start, so the reader, the
// translators' list and the search have them like any other translation. The folder is the source: a file changed, added or
// deleted is taken over at the next start; a new dg.db gets them again.
//
//   my-translations/ in the repository, or DG_MY_TRANSLATIONS=/any/folder; folders inside it are read too.
//   SuttaCentral's (Bilara's) format, the name says what it is: dn22_translation-en-anna.json  { "dn22:1.1": "So I have heard. ", … }
//
// No folder (dhamma.gift itself): nothing is touched. Runs before the server (npm start).   Test: node test/my-translations.js
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { stripSearchPunctuation } = require('../core/search-core.js');

const SOURCE = 'mine';
const fold = s => stripSearchPunctuation(s || '').replace(/ё/g, 'е').replace(/Ё/g, 'Е');   // as build-search-db.js fts_fold

function filesOf(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
        const p = path.join(dir, e.name);
        return fs.statSync(p).isDirectory() ? filesOf(p) : /\.json$/i.test(e.name) ? [p] : [];
    }).sort();
}

function sync(dbPath, dir, log = console.log) {
    const here = fs.existsSync(dir);
    const files = here ? filesOf(dir) : [];
    const db = new DatabaseSync(dbPath);
    try {
        const was = db.prepare("SELECT value FROM meta WHERE key = 'my_translations'").get();
        if (!files.length && !was) return { files: 0, lines: 0, problems: [] };
        const hash = crypto.createHash('sha256');
        for (const f of files) hash.update(path.relative(dir, f) + '\0').update(fs.readFileSync(f)).update('\0');
        const sum = hash.digest('hex');
        if (was && was.value === sum) { log(`my translations: ${files.length} file(s), nothing changed`); return { files: files.length, unchanged: true, problems: [] }; }

        const problems = [];
        let lines = 0, taken = 0;
        const known = db.prepare('SELECT 1 FROM suttas WHERE id = ?');
        const order = db.prepare("SELECT segment_id FROM texts WHERE sutta_id = ? AND kind = 'root' ORDER BY ord");
        const other = db.prepare("SELECT 1 FROM texts WHERE sutta_id = ? AND kind = 'translation' AND lang = ? AND translator = ? LIMIT 1");
        const ins = db.prepare("INSERT INTO texts (sutta_id, segment_id, ord, kind, lang, translator, source, txt) VALUES (?, ?, ?, 'translation', ?, ?, ?, ?)");
        const ftsAdd = db.prepare('INSERT INTO fts(rowid, txt) VALUES (?, ?)'), ftsDel = db.prepare("INSERT INTO fts(fts, rowid, txt) VALUES ('delete', ?, ?)");
        db.exec('BEGIN');
        try {
            for (const r of db.prepare('SELECT rowid id, txt FROM texts WHERE source = ?').all(SOURCE)) ftsDel.run(r.id, fold(r.txt));
            db.prepare('DELETE FROM texts WHERE source = ?').run(SOURCE);
            for (const f of files) {
                const name = path.basename(f), bad = why => problems.push(`${path.relative(dir, f)}: ${why}`);
                const m = /^(.+?)_translation-([a-z]{2,3})-(.+)\.json$/.exec(name);
                if (!m) { bad('the name has to be like dn22_translation-en-anna.json (text, language, translator)'); continue; }
                const [, id, lang, who] = m;
                if (!/^[a-z0-9+]+$/i.test(who)) { bad(`"${who}": a translator's name takes Latin letters, digits and "+" only`); continue; }
                if (!known.get(id)) { bad(`there is no text "${id}"`); continue; }
                if (who === 'ai' || who === 'site' || other.get(id, lang, who)) { bad(`${lang}-${who} already has a translation of ${id}: take another translator's name`); continue; }
                let segments;
                try { segments = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { bad(`not valid JSON (${e.message})`); continue; }
                const lost = new Set(Object.keys(segments || {}).filter(k => typeof segments[k] === 'string' && segments[k].trim()));
                let ord = 0;
                for (const { segment_id: seg } of order.all(id)) {
                    if (!lost.delete(seg)) continue;
                    const r = ins.run(id, seg, ord++, lang, who, SOURCE, segments[seg]);
                    ftsAdd.run(r.lastInsertRowid, fold(segments[seg]));
                }
                if (lost.size) bad(`${lost.size} line(s) the text does not have, left out: ${[...lost].slice(0, 3).join(', ')}`);
                if (ord) { taken++; lines += ord; }
            }
            if (files.length) db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('my_translations', ?)").run(sum);
            else db.exec("DELETE FROM meta WHERE key = 'my_translations'");
            db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        log(`my translations: ${taken} of ${files.length} file(s), ${lines} lines`);
        for (const p of problems) log(`  ! ${p}`);
        // a file with a problem is named at every start until it is put right
        if (problems.length) db.exec("UPDATE meta SET value = '' WHERE key = 'my_translations'");
        return { files: taken, lines, problems };
    } finally { db.close(); }
}

module.exports = { sync };
if (require.main === module) {
    const root = path.join(__dirname, '..');
    const dir = path.resolve(root, process.env.DG_MY_TRANSLATIONS || 'my-translations');
    const db = path.join(root, 'dg.db');
    if (process.env.DG_MY_TRANSLATIONS && !fs.existsSync(dir)) { console.error(`my translations: no folder ${dir}`); process.exit(1); }
    if (fs.existsSync(db)) sync(db, dir);
}
