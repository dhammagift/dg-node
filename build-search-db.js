#!/usr/bin/env node
// build-search-db.js — builds dg.db, the SQLite/FTS5 corpus that replaces the grep search path
// and the per-request JSON file reads (see CLAUDE.md). `npm run build-search-db`.
//
// Self-contained: it reads the corpus and nothing else — not dg_db_light.json, not dblight.js,
// not dg-light.js or dg-fastify.js, and nothing requires() it back. The sutta metadata it needs
// (category, dir_path, title, mr) is derived here from the same rules dblight.js uses, copied
// rather than shared, so the Express server's skeleton pipeline and this one can change
// independently. Same isolation rule the offline app follows from its own repo (dg-app-full).
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { paliSkel } = require('./public/overrides/js/pali-skeleton.js');
const { foldWords, wordDiff } = require('./core/edition-diff.js');
// Только ради DEFAULT_SCOPE_PREFIXES/matchesScope для словаря подсказок (см. build()). Модуль при require
// ничего не делает — читает свои json-конфиги и ждёт init(), которого здесь не будет.
const { DEFAULT_SCOPE_PREFIXES, matchesScope, stripSearchPunctuation, PURE_OF } = require('./core/search-core.js');

// DG_DATA_ROOT / DG_LEGACY_WORDS: set by .github/workflows/build-db.yml, where the
// corpus is checked out next to the repo instead of symlinked into siteroot/ as on the server.
const DATA_ROOT = process.env.DG_DATA_ROOT || path.join(__dirname, 'siteroot', 'data');
const SC_BILARA = path.join(DATA_ROOT, 'suttacentral.net', 'sc-data', 'sc_bilara_data');
const SC_TRANS = path.join(SC_BILARA, 'translation');
const DG_OFFLINE = path.join(DATA_ROOT, 'dhammagift');
// 'ai' (the AI drafts) is not built in any more: it moved to the private repository dhammagift/unl and the Translation
// Editor reads it from there through the server (dg-fastify.js AI_DRAFTS_DIR) - the public dg.db.gz carried it (owner
// 2026-11-07, after an outside review). gemini stays: the only Russian Pātimokkha until a person translates it.
const DG_LANGS = ['ru', 'ru_other', 'en', 'en_other', 'th'];

// Owner: AI translations are hidden content — stored so the reader can still show them, but
// never fed to the FTS index, so search cannot surface them. Keyed by TRANSLATOR, not language:
// the files live under dhammagift/ai/ but are named "{id}_translation-ru-ai.json", so they carry
// a real language ("ru") and "ai" is the author.
const UNINDEXED_TRANSLATORS = new Set(['ai']);

const OUT_PATH = path.join(__dirname, 'dg.db');
// Built aside and renamed when it is whole: a build that died used to leave the server next to it without a database.
const BUILD_PATH = path.join(__dirname, 'dg.building.db');
function removeDb(file) { for (const s of ['-wal', '-shm', '']) fs.rmSync(file + s, { force: true }); }
function installBuilt() {
    for (const s of ['-wal', '-shm']) fs.rmSync(OUT_PATH + s, { force: true });   // the old database's, never to be read into the new one
    fs.renameSync(BUILD_PATH, OUT_PATH);
}

// `mr` is the NUMBER OF EXPLICIT SIMILES in the text (seyyathāpi, adhivacana, ūpama/opama/opamma,
// saṅkhaṁ gacchati … evameva) — the one piece of sutta metadata not derived here. The texts are static, so it was
// counted once by the legacy site's scripts/finddhamma.sh and kept in configs/metaphor-count.tsv (texts with
// none are left out). Only a display-order key for the search table (see sortSuttaResults), not relevance.
const METAPHOR_COUNT_PATH = path.join(__dirname, 'configs', 'metaphor-count.tsv');

// Files that are not sutta texts (UI strings, blurbs, subject indexes, study guides), plus one
// real duplicate. Same list dblight.js keeps for the Express server's skeleton — duplicated
// rather than shared, because the two build pipelines are deliberately independent.
// dn84 is a truncated duplicate of dn16 shipped in the SuttaCentral corpus: same title, the same
// "dn16:…" segment ids, its 549 segments byte-identical to dn16's, but one translation instead of
// eight and no variants. Indexed, it appears as a second, poorer DN16 in every result, and since
// the two share segment ids each pollutes the other's quotes (owner: "она вообще не нужна").
// Excluding it here is the durable fix: the corpus is a live git checkout of suttacentral/sc-data,
// so deleting the files themselves would only last until the next pull.
const EXCLUDE_PATTERNS = [
    /xplayground/i, /name/i, /site/i, /blurbs/i, /dukkh/i, /subjects/i,
    /terminology/i, /similes/i, /-guide-/i, /an-introduction/i, /^dn84_/i,
];

// Mirrors SOURCE_PRIORITY in dg-fastify.js: when the same translator exists in several source
// trees, this decides which copy wins. Highest priority first.
const SOURCE_PRIORITY = { ru: ['dgmain', 'dgother', 'sc'], en: ['dgmain', 'sc', 'dgother'] };
const DEFAULT_SOURCE_PRIORITY = ['dgmain', 'sc', 'dgother'];

function sourceRank(lang, source) {
    const order = SOURCE_PRIORITY[lang] || DEFAULT_SOURCE_PRIORITY;
    const i = order.indexOf(source);
    return i === -1 ? order.length : i;
}

// Copied from dg-fastify.js: the suttaId is sliced off BY LENGTH, never split('-'), because
// range ids ("an1.1-10") contain hyphens of their own.
function parseTranslationFilename(baseName, suttaId) {
    const suffix = baseName.slice(suttaId.length + 1);
    const parts = suffix.split('-');
    if (parts.length < 3 || parts[0] !== 'translation') return null;
    return { lang: parts[1], author: parts.slice(2).join('-') };
}

function walkJson(dir, onFile) {
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        if (EXCLUDE_PATTERNS.some(p => p.test(entry.name))) continue;
        const full = path.join(dir, entry.name);
        // A symlink to a directory reports isDirectory() === false, so it must be followed
        // explicitly — dhammagift/{ru,en,ru_other,en_other} are symlinks into translation/.
        if (entry.isDirectory() || (entry.isSymbolicLink() && isDir(full))) walkJson(full, onFile);
        else if (entry.name.endsWith('.json')) onFile(full, entry.name);
    }
}

function isDir(p) {
    try {
        return fs.statSync(p).isDirectory();
    } catch {
        return false;
    }
}

// SC's variant line and ours for one segment: ours adds only the readings ("word → reading (sources)", joined by " | ")
// SC does not have, compared without ṁ/ṃ and spacing differences.
function mergeReadings(sc, ours) {
    if (!sc) return ours;
    const norm = t => t.normalize('NFC').replace(/ṃ/g, 'ṁ').replace(/\s+/g, ' ').trim();
    const have = new Set(sc.split(' | ').map(norm));
    const add = ours.split(' | ').map(t => t.trim()).filter(t => t && !have.has(norm(t)));
    return add.length ? sc.trimEnd() + ' | ' + add.join(' | ') + ' ' : sc;
}

// The readings of the other editions (offline-data root/pli/<ed>, cut into SC's segments) that the variant line does
// not carry yet (owner via f3-seo, 2026-10-31: search stays on the Mahāsaṅgīti + variants, so the variants must hold
// every place the editions differ; sn56.11:1.1 BJT "evaṃ me sutaṃ…" was missing). Word-level, the same comparison as
// MCP compare_editions (core/edition-diff.js). Every difference, spelling conventions included (sandhi, compounds
// written apart, hyphens, final m, Thai ñh); only case, punctuation and ṁ = ṃ are the same text.
// Not added: omissions (no new word to find), titles and headings. Skipped and logged instead: an edition line that
// lost more than half the Mahāsaṅgīti words or doubled them (a shifted boundary,
// for the weekly review - Cakkhu), and "pe"/"peyyāla" abbreviation marks.
// order = which edition's wording spells out an abbreviated (…pe…) passage of the Mahāsaṅgīti
const EDITION_LABEL = { my: 'my', bjt: 'bjt', th: 'th', mso: 'ms2005', pts: 'pts' };
const ABBREV = new Set(['pe', 'peyyāla', 'pa', 'la']);
const PE_NOTE = 'pe → spelled out in full', PE_NOTE_WORDS = 8, PE_NOTE_LONG = 20;   // see editionReadings
const EDITORS_NOTE = new Set(['the', 'has', 'been', 'page', 'above', 'moved', 'content', 'omitted', 'reads', 'see', 'note', 'and', 'of', 'in', 'is']);
const editionShifts = [];
// Owner 2026-10-31: the default search set (4 nikāyas + the 6 Khuddaka books) - complete information first, speed
// second («получить информацию важнее, чем получить неполную информацию быстро»); DN alone was the first trial.
const EDITION_READINGS_SCOPE = new RegExp(`^(${DEFAULT_SCOPE_PREFIXES.join('|')})\\d`);
function editionReadings(rel, msSegs, variants) {
    if (!EDITION_READINGS_SCOPE.test(path.basename(rel))) return {};
    const eds = {};
    for (const ed of Object.keys(EDITION_LABEL)) {
        const f = path.join(DG_OFFLINE, 'root', 'pli', ed, rel.replace(/_root-pli-ms\.json$/, `_root-pli-${ed}.json`));
        eds[ed] = fs.existsSync(f) ? readSegments(f) : null;
    }
    const out = {};
    const segIds = Object.keys(msSegs);
    const fold = foldWords;
    for (const [si, seg] of segIds.entries()) {
        const msTxt = msSegs[seg];
        if (typeof msTxt !== 'string' || !msTxt.trim() || /:0\.\d+$|\.0(\.\d+)?$/.test(seg)) continue;   // titles and headings are not readings
        const ms = fold(msTxt);
        // words an edition drew over from the neighbouring segments (its line cut a word or two off) are not readings
        const next = fold(msSegs[segIds[si + 1]]), prev = fold(msSegs[segIds[si - 1]]);
        if (!ms.length) continue;
        const abbreviated = ms.includes('pe') || msTxt.includes('…');   // "…pe…", or a bare "…" (dn11 suyāmo nāma devaputto …)
        const have = ' ' + foldWords(variants[seg] || '').join(' ') + ' ';
        const byReading = new Map();
        let spelledOut = false;   // one edition's wording of an abbreviated passage is enough
        for (const [ed, segs] of Object.entries(eds)) {
            const edTxt = segs && segs[seg];
            if (typeof edTxt !== 'string' || !edTxt.trim()) continue;
            const ew = fold(edTxt);
            // every difference goes in, spelling conventions too (owner 2026-10-31: «это же разночтение… по-разному можно
            // искать» - evamme in Siam Rath must be found); the reading class only decides whether a line is shifted
            const runs = wordDiff(ms, ew);
            const real = runs.filter(d => d.kind === 'reading');
            const lost = real.reduce((n, d) => n + (d.ms ? d.ms.split(' ').filter(w => !ABBREV.has(w)).length : 0), 0);
            const gained = real.reduce((n, d) => n + (d.ed ? d.ed.split(' ').length : 0), 0);
            // an edition that spells out what the Mahāsaṅgīti abbreviates keeps every Mahāsaṅgīti word
            const expansion = abbreviated && lost <= 1 && gained > 4;
            if (expansion && spelledOut) continue;
            if (!expansion && ms.length >= 4 && (lost > ms.length / 2 || gained > 2 * ms.length)) { editionShifts.push(`${seg} ${ed}`); continue; }
            if (expansion) spelledOut = true;
            for (const d of runs) {
                let edw = d.ed.split(' ').filter(w => w && !ABBREV.has(w));
                const msw = d.ms.split(' ').filter(w => w && !ABBREV.has(w));
                if (!msw.length && !edw.length) continue;                      // only the abbreviation mark
                if (!edw.length) continue;   // an omission adds no word to find, only the Mahāsaṅgīti's own again
                if (edw.some(w => EDITORS_NOTE.has(w))) continue;              // an editor's English note in the file (PTS)
                // PTS section numbers (xiii) - in PTS only: "vi", "ci" are words of the other editions (Ultra's review 2026-11-01)
                if (ed === 'pts') edw = edw.filter(w => !/^[ivxlc]+$/.test(w));
                if (!edw.length) continue;
                if (!msw.length) {   // an insertion: trim a spill from the next segment's start or the previous one's end
                    for (let k = Math.min(edw.length, next.length); k > 0; k--) if (edw.slice(-k).join(' ') === next.slice(0, k).join(' ')) { edw = edw.slice(0, -k); break; }
                    for (let k = Math.min(edw.length, prev.length); k > 0; k--) if (edw.slice(0, k).join(' ') === prev.slice(-k).join(' ')) { edw = edw.slice(k); break; }
                    if (!edw.length) continue;
                }
                // An edition spelling out what the Mahāsaṅgīti abbreviates (…pe…) is a note, not the passage: hundreds of
                // words of sutta on the variant line, a screen of text in the search results (owner 2026-11-01 via Ultra:
                // «не выкидывать, а помечать»), in English like the rest of the line. A short one, or a real insertion,
                // stays as it is.
                // In an abbreviated segment any long run is the spelled-out passage, whichever word it lines up with
                // (dn11:9-66.2 "kevaṭṭa → <46 words>"); a very long one is, anywhere (dn3:2.2.20, 651 words).
                if (edw.length >= PE_NOTE_LONG || (edw.length >= PE_NOTE_WORDS && abbreviated)) {
                    (byReading.get(PE_NOTE) || byReading.set(PE_NOTE, []).get(PE_NOTE)).push(EDITION_LABEL[ed]);
                    continue;
                }
                const edWords = edw.join(' ');
                const msWords = msw.join(' ');   // without "pe": "pe → <the spelled-out passage>" is an insertion
                if (!edWords && !msWords) continue;
                if (edWords && have.includes(' ' + edWords + ' ')) continue;   // the collated line has it already
                const key = `${msWords || '+'} → ${edWords || '—'}`;
                (byReading.get(key) || byReading.set(key, []).get(key)).push(EDITION_LABEL[ed]);
            }
        }
        // each edition once: several runs of one edition gave "(bjt, bjt, bjt)"
        if (byReading.size) out[seg] = [...byReading].map(([k, e]) => `${k} (${[...new Set(e)].join(', ')})`).join(' | ');
    }
    return out;
}

function readSegments(file) {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function suttaIdFromFile(name) {
    const i = name.indexOf('_');
    return i === -1 ? null : name.slice(0, i);
}

// Sutta metadata, derived from the corpus rather than read out of dg_db_light.json — this build
// is deliberately independent of dblight.js and the Express server's skeleton. The heuristics
// below are copied from dblight.js, not shared with it (same rule already applied to
// parseTranslationFilename above).
function loadMetaphorCounts() {
    const counts = new Map();
    for (const line of fs.readFileSync(METAPHOR_COUNT_PATH, 'utf8').split('\n')) {
        const [id, n] = line.split('\t');
        if (id && !id.startsWith('#') && n) counts.set(id, parseInt(n, 10) || 0);
    }
    return counts;
}

function collectSuttaMeta() {
    const metaphorCounts = loadMetaphorCounts();
    const byId = new Map();

    walkJson(path.join(SC_BILARA, 'root'), (file, name) => {
        const suttaId = suttaIdFromFile(name);
        if (!suttaId) return;
        if (!byId.has(suttaId)) {
            byId.set(suttaId, {
                category: 'other',
                dir_path: path.relative(path.join(SC_BILARA, 'root'), path.dirname(file)).replace(/\\/g, '/'),
                title: '',
                mr: metaphorCounts.get(suttaId) || 0,
            });
        }
        const meta = byId.get(suttaId);
        const posix = file.replace(/\\/g, '/');
        if (posix.includes('/vinaya/')) meta.category = 'vinaya';
        else if (posix.includes('/sutta/kn/')) meta.category = 'khudakka';
        else if (posix.includes('/sutta/')) meta.category = 'dhamma';
        else if (posix.includes('/abhidhamma/')) meta.category = 'abhi';

        // Bilara stacks several ":0.N" front-matter segments — canon, book, vagga — before the
        // sutta's own title, and only then the first real segment (":1…"). The LAST of them is
        // the sutta's title; taking the first gives "Aṅguttara Nikāya" for everything.
        const segments = readSegments(file);
        if (!segments) return;
        for (const segmentId of Object.keys(segments)) {
            if (/:0(?:\.\d+)?$/.test(segmentId)) {
                const text = segments[segmentId];
                // not a sentence: the first rule of a Vinaya section reads its recitation line last ("Ime kho
                // panāyasmanto sekhiyā dhammā uddesaṁ āgacchanti."), Abhidhamma/KN books their homage - the rule's
                // or book's own title stands before it (owner, Trello azFLgfXy: "Ime kho..." named sk1 in the TOC)
                if (typeof text === 'string' && text.trim() && !/[.?!]\s*$|uddesaṁ āgacchanti/.test(text.trim())) meta.title = text;
            } else if (/:[1-9]/.test(segmentId)) break;
        }
    });

    // A sutta counts as present only if it also has an html file — the rule the skeleton has
    // always used, and what keeps half-published texts out of the corpus.
    const withHtml = new Set();
    walkJson(path.join(SC_BILARA, 'html'), (file, name) => {
        const id = suttaIdFromFile(name);
        if (id) withHtml.add(id);
    });

    // Insertion order matters downstream: the server walks this order to find the previous and
    // next sutta, so it is sorted the same way the skeleton was.
    const ordered = new Map();
    for (const id of [...byId.keys()].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))) {
        if (withHtml.has(id)) ordered.set(id, byId.get(id));
    }
    return ordered;
}

function build() {
    const started = Date.now();
    const t0 = Date.now();
    const meta = collectSuttaMeta();
    if (!meta.size) {
        throw new Error(`0 suttas found — is ${SC_BILARA} the right corpus root?`);
    }
    console.log(`metadata: ${meta.size} suttas (${Date.now() - t0}ms)`);

    /* Словарь подсказок ("может быть, вы искали", core/search-core.js suggestWords) собирается
       ПОПУТНО, в ingest() ниже: тот же текст, что и так проходит через руки при записи.

       Область — четыре никаи + шесть книг КН + виная: DEFAULT_SCOPE_PREFIXES, тот же список и тот
       же предикат matchesScope, по которым ищет сам поиск, а не второй список префиксов рядом.
       Владелец: "только на четыре никая... и шесть книг КН максимум" и отдельно "и + виная".
       Виная в поиске — scope по запросу, но это канон, а не комментарий.

       Почему не весь pli/%: первая версия брала все пали-корни, и в подсказки лезли слова из
       джатак и абхидхаммы (kacchapajātaka, монстр на 66 букв). По ним дефолтный поиск возвращает
       ноль — подсказка вела в пустоту, что хуже, чем не подсказать. df по той же причине
       считается только внутри этой области. */
    const vocabScope = new Set();
    for (const [id, m] of meta) {
        if (m.dir_path && m.dir_path.startsWith('pli/') &&
            matchesScope(m, id, DEFAULT_SCOPE_PREFIXES.concat('vinaya'))) vocabScope.add(id);
    }
    // Apostrophes and hyphens stay in the stored form (it is shown to the person and pasted into
    // the search box, so it has to be the real form); paliSkel drops them on both sides anyway.
    const VOCAB_WORD = /[\p{L}\u2019'-]+/gu;
    const vocabDf = new Map();
    function countVocabWords(txt) {
        // Per segment, not per occurrence: df only ranks suggestions, and "appears in many places"
        // is the useful signal, not "repeated inside one verse".
        for (const w of new Set(txt.toLowerCase().match(VOCAB_WORD) || [])) {
            vocabDf.set(w, (vocabDf.get(w) || 0) + 1);
        }
    }

    removeDb(BUILD_PATH);
    const db = new DatabaseSync(BUILD_PATH);
    db.exec(`
        PRAGMA journal_mode = OFF;
        PRAGMA synchronous = OFF;
        CREATE TABLE suttas (
            id TEXT PRIMARY KEY, category TEXT, dir_path TEXT, title TEXT, mr INTEGER);
        -- source: which tree the row came from ('sc' | 'dgmain' | 'dgother'), NULL for Pali.
        -- Kept because translator selection falls back to "prefer the project's own translation"
        -- for a language that has no explicit priority list.
        CREATE TABLE texts (
            sutta_id TEXT, segment_id TEXT, ord INTEGER,
            kind TEXT, lang TEXT, translator TEXT, source TEXT, txt TEXT);
        CREATE TABLE html (sutta_id TEXT, segment_id TEXT, ord INTEGER, txt TEXT);
    `);

    const insSutta = db.prepare('INSERT INTO suttas VALUES (?,?,?,?,?)');
    db.exec('BEGIN');
    for (const [id, m] of meta) {
        // Stored verbatim, trailing space and all: titles come from the corpus's own front
        // matter and /api/text returns this string as-is, so trimming here would silently change
        // the response.
        insSutta.run(id, m.category, m.dir_path, m.title, m.mr);
    }
    db.exec('COMMIT');

    const insText = db.prepare('INSERT INTO texts VALUES (?,?,?,?,?,?,?,?)');
    const insHtml = db.prepare('INSERT INTO html VALUES (?,?,?,?)');

    // A single file becomes a run of rows sharing (sutta_id, kind, translator); `ord` is the
    // segment's position in it, which is what reproduces grep's -B/-A context without needing
    // line numbers.
    function ingest(file, kind, lang, translator, source, given) {
        const suttaId = suttaIdFromFile(path.basename(file));
        if (!suttaId || !meta.has(suttaId)) return 0;
        const segments = given || readSegments(file);
        if (!segments) return 0;
        const countWords = kind === 'root' && vocabScope.has(suttaId);
        let ord = 0;
        for (const segmentId of Object.keys(segments)) {
            const txt = segments[segmentId];
            if (typeof txt !== 'string' || !txt) continue;
            if (kind === 'html') insHtml.run(suttaId, segmentId, ord++, txt);
            else insText.run(suttaId, segmentId, ord++, kind, lang, translator, source ?? null, txt);
            // Словарь подсказок считается здесь же, пока сегмент в руках. Раньше buildVocab читал
            // все 485 тысяч корневых строк обратно из texts — тот же текст, только что записанный,
            // вторым проходом. Считать на месте дешевле ровно на это чтение.
            if (countWords) countVocabWords(txt);
        }
        return ord;
    }

    let rows = 0;
    for (const [kind, dir] of [['root', 'root'], ['variant', 'variant']]) {
        let t = Date.now();
        let n = 0;
        db.exec('BEGIN');
        if (kind === 'root') walkJson(path.join(SC_BILARA, dir), file => { n += ingest(file, kind, null, null); });
        else {
            // The project's own variant readings (dhammagift/variant/pli/ms, the old site's assets/texts/variant: Siam
            // readings SC lacks) go in with SC's, file by file at the same path. A segment both have keeps both readings,
            // joined by " | " as SC joins its own; a reading SC already has is not repeated. (variant/pli/bjt, my, th next
            // to it are whole editions, not readings, and are not read here.)
            const ours = new Map();
            const DG_VARIANT = path.join(DG_OFFLINE, 'variant', 'pli', 'ms');
            if (isDir(DG_VARIANT)) walkJson(DG_VARIANT, file => ours.set(path.relative(DG_VARIANT, file), readSegments(file)));
            const root = path.join(SC_BILARA, dir, 'pli', 'ms');
            const merged = new Map();   // rel -> SC's variant line + ours, per segment
            walkJson(path.join(SC_BILARA, dir), file => {
                const rel = path.relative(root, file), add = ours.get(rel);
                const segs = Object.assign({}, readSegments(file));
                if (add) { ours.delete(rel); for (const [seg, txt] of Object.entries(add)) segs[seg] = mergeReadings(segs[seg], txt); }
                merged.set(rel, segs);
            });
            for (const [rel, segs] of ours) merged.set(rel, segs);
            // ...plus the editions' readings, segment by segment in the root's order
            const ROOT_MS = path.join(SC_BILARA, 'root', 'pli', 'ms');
            let added = 0;
            walkJson(ROOT_MS, file => {
                const relRoot = path.relative(ROOT_MS, file);
                const rel = relRoot.replace(/_root-pli-ms\.json$/, '_variant-pli-ms.json');
                const msSegs = readSegments(file) || {};
                const segs = merged.get(rel) || {};
                const eds = editionReadings(relRoot, msSegs, segs);
                if (!Object.keys(eds).length) return;
                const ordered = {};
                for (const seg of Object.keys(msSegs)) {
                    const both = [segs[seg], eds[seg]].filter(Boolean);
                    if (both.length) ordered[seg] = both.map(t => t.trimEnd()).join(' | ') + ' ';
                    if (eds[seg]) added++;
                }
                for (const seg of Object.keys(segs)) if (!(seg in ordered)) ordered[seg] = segs[seg];
                merged.set(rel, ordered);
            });
            for (const [rel, segs] of merged) n += ingest(path.join(root, rel), kind, null, null, null, segs);
            console.log(`variant: ${added} segments got the editions' readings, ${editionShifts.length} edition lines skipped as shifted`);
            if (editionShifts.length) fs.writeFileSync(path.join(__dirname, 'edition-shifts.log'), editionShifts.join('\n') + '\n');
        }
        db.exec('COMMIT');
        rows += n;
        console.log(`${kind}: ${n} segments (${Date.now() - t}ms)`);
    }

    let t = Date.now();
    let htmlRows = 0;
    db.exec('BEGIN');
    walkJson(path.join(SC_BILARA, 'html'), file => { htmlRows += ingest(file, 'html', null, null); });
    db.exec('COMMIT');
    console.log(`html: ${htmlRows} segments (${Date.now() - t}ms)`);

    // Translation files are resolved BEFORE any of them is read: the same translator can exist in
    // several source trees (ru_sv lives in both the SC mirror and DG-other), and only the
    // highest-priority copy should end up in the table. Resolving at file level keeps this to a
    // ~34k-entry map instead of deduplicating millions of rows afterwards.
    t = Date.now();
    const winners = new Map(); // `${suttaId}|${lang}_${author}` -> { file, lang, author, rank }
    const aiSkipped = [], editedFiles = [];
    function offerTranslations(dir, source) {
        walkJson(dir, (file, name) => {
            const suttaId = suttaIdFromFile(name);
            if (!meta.has(suttaId)) return;
            const parsed = parseTranslationFilename(path.basename(name, '.json'), suttaId);
            if (!parsed) return;
            // An AI draft that turns up in a public folder is left out: the drafts live in the private unl repository only.
            if (parsed.author === 'ai') { aiSkipped.push(name); return; }
            // an edited copy of an original that is here: not a translation of its own, foldEdited() lays it over the original
            if (parsed.lang === 'en' && PURE_OF[parsed.author]) { editedFiles.push({ suttaId, translator: parsed.author, file, source }); return; }
            const rank = sourceRank(parsed.lang, source);
            const key = `${suttaId}|${parsed.lang}_${parsed.author}`;
            const prev = winners.get(key);
            if (!prev || rank < prev.rank) winners.set(key, { file, ...parsed, rank, source });
        });
    }
    for (const lang of fs.readdirSync(SC_TRANS)) offerTranslations(path.join(SC_TRANS, lang), 'sc');
    for (const l of DG_LANGS) {
        offerTranslations(path.join(DG_OFFLINE, l), l.includes('_other') ? 'dgother' : 'dgmain');
    }
    if (aiSkipped.length) console.warn(`AI drafts left out (${aiSkipped.length}), e.g. ${aiSkipped[0]}`);
    console.log(`translation files resolved: ${winners.size} (${Date.now() - t}ms)`);

    t = Date.now();
    let transRows = 0;
    db.exec('BEGIN');
    for (const w of winners.values()) {
        transRows += ingest(w.file, 'translation', w.lang, w.author, w.source);
    }
    db.exec('COMMIT');
    rows += transRows;
    console.log(`translations: ${transRows} segments (${Date.now() - t}ms)`);
    foldEdited(db, editedFiles);

    t = Date.now();
    db.exec(`
        CREATE INDEX idx_texts_sutta   ON texts(sutta_id, kind);
        CREATE INDEX idx_texts_lookup  ON texts(sutta_id, kind, translator, ord);
        CREATE INDEX idx_html_sutta    ON html(sutta_id);
        -- segment_id alone, not (sutta_id, segment_id): a segment id already carries its sutta
        -- ("sn35.240:1.6"), so the search path fetches a whole result window with one
        -- "segment_id IN (...)" instead of a query per sutta.
        CREATE INDEX idx_texts_segid   ON texts(segment_id);
    `);
    console.log(`indexes (${Date.now() - t}ms)`);

    // trigram, not unicode61: grep matches substrings ("kacchapa" finds "mahākacchapa") and the
    // /search response has to stay identical. remove_diacritics folds the Pali diacritics
    // (ā→a, ṁ→m, ñ→n, ṇ→n) that the grep path folded by hand.
    // External content (content='texts') keeps the text stored once, and populating the index by
    // explicit SELECT rather than 'rebuild' is what lets the hidden `ai` rows stay out of it.
    t = Date.now();
    db.exec(`
        CREATE VIRTUAL TABLE fts USING fts5(
            txt, content='texts', content_rowid='rowid',
            tokenize='trigram remove_diacritics 1');
    `);
    // The indexed copy is folded because the tokenizer will not do it: ё→е (remove_diacritics
    // folds the Pali marks, ā→a, ṁ→m, but treats ё as its own Cyrillic letter), and the punctuation
    // the query side strips at the door (search-core.js stripSearchPunctuation) is stripped here
    // too — otherwise "evaṁ bhikkhave" never found "evaṁ, bhikkhave" (owner). The JS-side matchers
    // allow those marks back between letters (search-core.js punctTolerantPattern). Storing a
    // folded copy in the index is safe precisely because the index is external-content — the
    // readable text lives in `texts` and is returned from there, never from here (so: never
    // `rebuild`, which would repopulate the index from the unfolded content).
    db.function('fts_fold', { deterministic: true },
        s => stripSearchPunctuation(s || '').replace(/ё/g, 'е').replace(/Ё/g, 'Е'));
    const placeholders = [...UNINDEXED_TRANSLATORS].map(() => '?').join(',');
    db.prepare(
        `INSERT INTO fts(rowid, txt)
         SELECT rowid, fts_fold(txt) FROM texts
         WHERE translator IS NULL OR translator NOT IN (${placeholders})`
    ).run(...UNINDEXED_TRANSLATORS);
    console.log(`fts index (${Date.now() - t}ms)`);

    writeEditions(db, meta);
    writeHeadings(db);

    db.exec('PRAGMA journal_mode = WAL');
    const vocabWords = writeVocab(db, vocabDf);
    writeSuttaWords(vocabDf, vocabWords);
    db.exec('ANALYZE');
    const buildId = writeMeta(db);
    // Counted from `texts`, not from `fts`: on an external-content table `SELECT count(*) FROM
    // fts` reports the content table's row count, so it cannot show what is actually indexed.
    const unindexed = db.prepare(
        `SELECT count(*) c FROM texts WHERE translator IN (${placeholders})`
    ).get(...UNINDEXED_TRANSLATORS).c;
    db.close();
    installBuilt();

    if (process.argv.includes('--publish')) publishArchive(buildId);

    const mb = (fs.statSync(OUT_PATH).size / 1048576).toFixed(1);
    console.log(`\n${OUT_PATH}: ${mb} MB, ${rows} text rows (${rows - unindexed} indexed, ` +
        `${unindexed} hidden from search), ${htmlRows} html rows`);
    console.log(`Total ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

/* --publish: положить на раздачу ТУ ЖЕ базу, которую только что собрали, сжатой. Владелец:
   "почему не один общий провод делает одну базу и не кладет ее же в виде архива на раздачу".

   Раньше это был отдельный скрипт (publish-offline-db.js): он заново открывал базу, заново читал
   из неё build_id и заново решал, ту ли базу публикует. Три вопроса, которых просто нет, когда
   архив делается здесь же из файла, который эта функция и записала.

   Публикация специально НЕ происходит сама по себе: она меняет то, что качают люди, и смена
   build_id — это оповещение "доступна новая база" всем, у кого офлайн уже скачан. Поэтому флаг.

   `--no-build` — выложить базу, которая уже лежит, не пересобирая. Сначала этого не было: мол,
   сборка детерминированная, проще пересобрать. Аргумент оказался пустой. Во-первых, "а ту ли базу
   я выложил" здесь взяться неоткуда — эта функция хэширует ровно те байты, которые кладёт, и
   build_id читает из того же файла. Во-вторых, пересборка меняет built_at, а значит и sha256
   файла, и уже выложенная на прод база перестала бы совпадать с базой внутри архива — ровно то
   расхождение, ради устранения которого всё и затевалось. */
function publishArchive(buildId) {
    const outDir = (process.argv.find(a => a.startsWith('--out=')) || '').slice(6)
        || path.join(__dirname, 'siteroot', 'mobile-data');
    fs.mkdirSync(outDir, { recursive: true });
    const outGz = path.join(outDir, 'dg.db.gz');
    const t = Date.now();
    const tmpDir = path.join(outDir, `.offline-tmp-${process.pid}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
        /* What the apps download is no longer byte-for-byte the server's dg.db: the rows of
           OFFLINE_EXCLUDED_TRANSLATORS stay on the server (owner via Pablo, 2026-10-29: "AI убрать
           из всего офлайн"). The copy is rebuilt from dg.db (same schema, rowids and fts of its own)
           rather than DELETE + VACUUM, because VACUUM may renumber the rowids that the external-content
           fts points at. Its build_id is the copy's own content hash, written into its meta as before. */
        const full = writeOfflineDb(path.join(tmpDir, 'dg.db'), 'all', '1', [], true);
        console.log(`offline copy of build ${buildId}: ${full.buildId}, ${full.segments} rows`);
        const gz = gzipAtomic(full.file, outGz);

        // Только file_gz, без file: клиент предпочитает несжатый файл, когда объявлены оба (его можно
        // докачать после обрыва). Здесь выбран вес — 216 МБ против 595, ценой рестарта при обрыве.
        writeAtomic(path.join(outDir, 'db-manifest.json'), {
            schema_version: 1,
            build_id: full.buildId,
            langs: 'all',
            fts: 'trigram',
            source: path.basename(OUT_PATH),
            built_at: new Date().toISOString(),
            file_gz: path.basename(outGz),
            bytes_gz: gz.bytes,
            bytes: full.bytes,
            sha256: full.sha256,
        });
        console.log(`published: ${(gz.bytes / 1048576).toFixed(1)} МБ из ${(full.bytes / 1048576).toFixed(1)} ` +
                    `(${(full.bytes / gz.bytes).toFixed(1)}x, ${((Date.now() - t) / 1000).toFixed(0)}с) → ${outDir}`);

        // Once packs are published here they are rebuilt with every publish: left alone, the manifest would keep
        // readers on packs cut from an older dg.db.
        if (process.argv.includes('--packs') || fs.existsSync(path.join(outDir, 'packs-manifest.json'))) {
            publishPacks(outDir, tmpDir, buildId, full.segments);
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

/* Rows that never leave the server: the reader shows them online (/ai), the offline copies and
   packs do not carry them at all, neither in texts nor in fts (owner via Pablo, 2026-10-29). */
const OFFLINE_EXCLUDED_TRANSLATORS = ['ai', 'bw'];
// Languages with a pack of their own; every other translation language goes into tr-small
// (sr included: owner, 2026-10-29).
const PACK_OWN_LANGS = ['en', 'de', 'ru', 'th'];
const BASE_TABLES = ['suttas', 'html', 'vocab'];

/* One offline database cut from dg.db: texts WHERE `where` (minus the excluded translators), the
   same table/index/fts definitions as dg.db (read from its sqlite_master, not restated here, so a
   pack can never drift from the server schema), rowids of its own (1..n in dg.db's order: dg.db's
   rowids interleave languages, so any corpus change would shift them in every pack and change every
   pack's build_id), and an fts filled the way build()
   fills it — folded text, never 'rebuild', no UNINDEXED_TRANSLATORS. `withBase` adds suttas/html/
   vocab: the main pack, which the client opens first. */
function writeOfflineDb(file, packId, where, params, withBase) {
    fs.rmSync(file, { force: true });
    const src = new DatabaseSync(`file:${OUT_PATH}?mode=ro`, { readOnly: true });
    const schema = src.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL').all();
    const parent = src.prepare("SELECT value FROM meta WHERE key = 'build_id'").get()?.value || null;
    src.close();
    const tables = new Set(['texts', 'fts', 'meta', ...(withBase ? BASE_TABLES : [])]);
    const mine = schema.filter(s => tables.has(s.tbl_name) && !/^fts_/.test(s.name));

    const db = new DatabaseSync(file);
    db.function('fts_fold', { deterministic: true },
        s => stripSearchPunctuation(s || '').replace(/ё/g, 'е').replace(/Ё/g, 'Е'));
    for (const s of mine) if (s.type === 'table') db.exec(s.sql);
    db.prepare('ATTACH ? AS s').run(`file:${OUT_PATH}?mode=ro`);
    const ex = OFFLINE_EXCLUDED_TRANSLATORS.map(() => '?').join(',');
    db.exec('BEGIN');
    db.prepare(
        `INSERT INTO texts (sutta_id, segment_id, ord, kind, lang, translator, source, txt)
         SELECT sutta_id, segment_id, ord, kind, lang, translator, source, txt FROM s.texts
         WHERE (${where}) AND (translator IS NULL OR translator NOT IN (${ex})) ORDER BY rowid`
    ).run(...params, ...OFFLINE_EXCLUDED_TRANSLATORS);
    if (withBase) for (const t of BASE_TABLES) db.exec(`INSERT INTO ${t} SELECT * FROM s.${t}`);
    // the originals' wording goes with the edited English (foldEdited)
    const pure = schema.find(s => s.name === 'pure');
    if (pure && db.prepare("SELECT 1 x FROM texts WHERE lang = 'en' LIMIT 1").get()) { db.exec(pure.sql); db.exec('INSERT INTO pure SELECT * FROM s.pure'); }
    db.exec('COMMIT');
    db.exec('DETACH s');
    const un = [...UNINDEXED_TRANSLATORS];
    db.prepare(
        `INSERT INTO fts(rowid, txt) SELECT rowid, fts_fold(txt) FROM texts
         WHERE translator IS NULL OR translator NOT IN (${un.map(() => '?').join(',')})`
    ).run(...un);
    for (const s of mine) if (s.type === 'index') db.exec(s.sql);
    db.exec('ANALYZE');
    const segments = db.prepare('SELECT count(*) c FROM texts').get().c;
    const texts = db.prepare('SELECT count(DISTINCT sutta_id) c FROM texts').get().c;
    db.close();

    // build_id = content hash before meta goes in (as writeMeta does): the same rows give the same
    // id, so a client re-downloads a pack only when its content changed.
    const buildId = sha256File(file, `v1|${packId}|`).slice(0, 16);
    const m = new DatabaseSync(file);
    const ins = m.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
    for (const [k, v] of [['schema_version', '1'], ['build_id', buildId], ['pack_id', packId],
        ['langs', packId === 'all' ? 'all' : packId], ['fts', 'trigram'], ['source', path.basename(OUT_PATH)],
        ['parent_build_id', parent || ''], ['built_at', new Date().toISOString()]]) ins.run(k, v);
    m.close();
    return { file, buildId, parent, segments, texts, bytes: fs.statSync(file).size, sha256: sha256File(file) };
}

function sha256File(file, prefix = '') {
    const h = crypto.createHash('sha256').update(prefix);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.allocUnsafe(1 << 20);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
    fs.closeSync(fd);
    return h.digest('hex');
}

/* Во временный файл, потом rename. Прямая запись обрезала бы живой архив в первую же
   миллисекунду, а gzip наполняет его минуты — всё это время посетители качали бы огрызок,
   причём манифест ещё обещал бы старый sha256, так что проверка падала бы у них уже после
   200 МБ. rename в пределах одной ФС атомарен: читатель видит либо старый архив целиком,
   либо новый целиком. Манифест пишется последним. -n: no name/time in the header, so the same
   db gives the same archive bytes (sha256_gz). */
function gzipAtomic(src, outGz) {
    const tmpGz = `${outGz}.tmp-${process.pid}`;
    try {
        const out = fs.openSync(tmpGz, 'w');
        try {
            execFileSync('gzip', ['-6', '-n', '-c', src], { stdio: ['ignore', out, 'inherit'] });
        } finally {
            fs.closeSync(out);
        }
        const res = { bytes: fs.statSync(tmpGz).size, sha256: sha256File(tmpGz) };
        fs.renameSync(tmpGz, outGz);
        return res;
    } catch (e) {
        fs.rmSync(tmpGz, { force: true }); // не оставляем половину архива занимать место
        throw e;
    }
}

function writeAtomic(file, obj) {
    fs.writeFileSync(`${file}.tmp-${process.pid}`, JSON.stringify(obj, null, 2) + '\n');
    fs.renameSync(`${file}.tmp-${process.pid}`, file);
}

/* --packs: the offline library as packs the person picks in Settings (owner 2026-10-29, agreed with
   the app client in public/offline/db-worker.js): root-ms is the main db and carries the base
   tables, each other pack is opened with ATTACH. Every pack is read-only and comes with its fts
   ready, nothing is indexed on the device. packs-manifest.json is what switches the client from
   the single dg.db.gz to packs, so it is written last and only when this flag is given. */
// The edition packs' names, as the reader shows them (reader/megareader.js READER_EDITIONS).
// How the Pali texts are shown wherever packs are listed (the first-launch sheet, Settings' picker): the reader's plate,
// the name, the country of a national canon - one place, in the manifest, so no list keeps its own copy (owner
// 2026-11-01). The order of this list is the manifest's: the three national canons first (Siam Rath, BJT, VRI: owner 2026-11-24), then the composite editions.
const EDITION_TITLES = {
    th: { ru: 'Siam Rath', en: 'Siam Rath', tag: 'SR', note: { ru: 'Таиланд', en: 'Thailand' } },
    bjt: { ru: 'Buddha Jayanti', en: 'Buddha Jayanti', tag: 'BJT', note: { ru: 'Шри-Ланка', en: 'Sri Lanka' } },
    my: { ru: 'Chaṭṭha Saṅgāyana', en: 'Chaṭṭha Saṅgāyana', tag: 'VRI', note: { ru: 'Мьянма', en: 'Myanmar' } },
    mso: { ru: 'Mahāsaṅgīti 2005', en: 'Mahāsaṅgīti 2005', tag: 'MS05' },
    pts: { ru: 'Pali Text Society', en: 'Pali Text Society', tag: 'PTS', note: { ru: 'Великобритания', en: 'UK' } },
};

/* One edition as a pack: dg.db's editions table and its index (read from sqlite_master, as writeOfflineDb does), that
   edition's rows only, and meta. build_id is the content hash, so an unchanged edition is not downloaded again. */
function writeEditionDb(file, packId, edition) {
    fs.rmSync(file, { force: true });
    const src = new DatabaseSync(`file:${OUT_PATH}?mode=ro`, { readOnly: true });
    const schema = src.prepare("SELECT type, sql FROM sqlite_master WHERE tbl_name IN ('editions', 'meta') AND sql IS NOT NULL").all();
    const parent = src.prepare("SELECT value FROM meta WHERE key = 'build_id'").get()?.value || '';
    src.close();
    const db = new DatabaseSync(file);
    for (const t of schema) if (t.type === 'table') db.exec(t.sql);
    db.prepare('ATTACH ? AS s').run(`file:${OUT_PATH}?mode=ro`);
    db.exec('BEGIN');
    db.prepare('INSERT INTO editions SELECT sutta_id, segment_id, ord, edition, txt FROM s.editions WHERE edition = ? ORDER BY sutta_id, ord').run(edition);
    db.exec('COMMIT');
    db.exec('DETACH s');
    for (const t of schema) if (t.type === 'index') db.exec(t.sql);
    db.exec('ANALYZE');
    const segments = db.prepare('SELECT count(*) c FROM editions').get().c;
    const texts = db.prepare('SELECT count(DISTINCT sutta_id) c FROM editions').get().c;
    db.close();
    const buildId = sha256File(file, `v1|${packId}|`).slice(0, 16);
    const m = new DatabaseSync(file);
    const ins = m.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
    for (const [k, v] of [['schema_version', '1'], ['build_id', buildId], ['pack_id', packId], ['edition', edition],
        ['source', path.basename(OUT_PATH)], ['parent_build_id', parent], ['built_at', new Date().toISOString()]]) ins.run(k, v);
    m.close();
    return { file, buildId, segments, texts, bytes: fs.statSync(file).size, sha256: sha256File(file) };
}

function publishPacks(outDir, tmpDir, buildId, fullSegments) {
    const t = Date.now();
    const src = new DatabaseSync(`file:${OUT_PATH}?mode=ro`, { readOnly: true });
    const ex = OFFLINE_EXCLUDED_TRANSLATORS.map(() => '?').join(',');
    const langs = src.prepare(
        `SELECT lang, count(*) n FROM texts WHERE kind = 'translation'
         AND (translator IS NULL OR translator NOT IN (${ex})) GROUP BY lang ORDER BY n DESC, lang`
    ).all(...OFFLINE_EXCLUDED_TRANSLATORS).map(r => r.lang);
    src.close();
    const own = PACK_OWN_LANGS.filter(l => langs.includes(l));
    const small = langs.filter(l => !own.includes(l));
    const defs = [
        { id: 'root-ms', kind: 'root', lang: 'pli', edition: 'ms', main: true, required: true, default: true,
          title: { ru: 'Mahāsaṅgīti', en: 'Mahāsaṅgīti' }, tag: 'MS', note: { ru: 'основа: оглавление и поиск', en: 'base: contents and search' },
          has_vocab: true, where: "kind IN ('root', 'variant')", params: [], base: true },
        ...own.map(l => ({ id: `tr-${l}`, kind: 'translation', lang: l,
          where: "kind = 'translation' AND lang = ?", params: [l] })),
        { id: 'tr-small', kind: 'translation', langs: small,
          where: `kind = 'translation' AND lang IN (${small.map(() => '?').join(',')})`, params: small },
    ];
    const packDir = path.join(outDir, 'packs');
    fs.mkdirSync(packDir, { recursive: true });
    const packs = [];
    // build_id hashes the rows only; built_at and parent_build_id in meta change on every build. Rewriting a published
    // name gave the same URL new bytes and a new sha256_gz (cached an hour, a resumed Range mixes them) - Ultra's review
    // 2026-11-01. An unchanged pack keeps its published file and the numbers the last manifest gave for it.
    const manifestFile = path.join(outDir, 'packs-manifest.json');
    let prevPacks = [];
    try { prevPacks = JSON.parse(fs.readFileSync(manifestFile, 'utf8')).packs; } catch { /* first publish */ }
    const gzipOrKeep = (file, name) => {
        const prev = prevPacks.find(p => p.url === `packs/${name}`);
        if (prev && fs.existsSync(path.join(packDir, name))) { fs.rmSync(file, { force: true }); return { bytes: prev.bytes, sha256: prev.sha256, gz: { bytes: prev.bytes_gz, sha256: prev.sha256_gz } }; }
        const gz = gzipAtomic(file, path.join(packDir, name));
        fs.rmSync(file, { force: true });
        return { gz };
    };
    for (const d of defs) {
        const r = writeOfflineDb(path.join(tmpDir, `${d.id}.db`), d.id, d.where, d.params, !!d.base);
        // Named by build: one URL never serves two contents, so a cached old file (mobile-data is
        // cached for hours) or a Range resume cannot mix builds.
        const name = `${d.id}.${r.buildId}.db.gz`;
        const kept = gzipOrKeep(r.file, name), gz = kept.gz;
        if (kept.sha256) { r.bytes = kept.bytes; r.sha256 = kept.sha256; }
        const { where, params, base, ...pub } = d;
        packs.push({ ...pub, texts: r.texts, segments: r.segments, fts: 'trigram', bytes: r.bytes,
            bytes_gz: gz.bytes, sha256: r.sha256, sha256_gz: gz.sha256, url: `packs/${name}`, build_id: r.buildId });
        console.log(`pack ${d.id}: ${r.segments} rows, ${(r.bytes / 1048576).toFixed(0)} MB, gz ${(gz.bytes / 1048576).toFixed(0)} MB`);
        // A pack of many languages says how many texts each one brings: "21 languages" alone told a reader nothing (owner
        // 2026-11-01) - the sheet and the picker unfold it per language.
        if (d.langs && d.langs.length) {
            const db = new DatabaseSync(`file:${OUT_PATH}?mode=ro`, { readOnly: true });
            const rows = db.prepare(`SELECT lang, count(DISTINCT sutta_id) n FROM texts WHERE kind = 'translation' AND lang IN (${d.langs.map(() => '?').join(',')})
                AND (translator IS NULL OR translator NOT IN (${OFFLINE_EXCLUDED_TRANSLATORS.map(() => '?').join(',')})) GROUP BY lang ORDER BY n DESC, lang`)
                .all(...d.langs, ...OFFLINE_EXCLUDED_TRANSLATORS);
            db.close();
            packs[packs.length - 1].lang_texts = Object.fromEntries(rows.map(x => [x.lang, x.n]));
        }
    }
    // Every row of the offline copy is in exactly one pack: a row left out would silently vanish offline.
    const sum = packs.reduce((a, p) => a + p.segments, 0);
    if (sum !== fullSegments) throw new Error(`packs hold ${sum} rows, the offline copy ${fullSegments}`);
    // The other Pali editions, one pack each (owner 2026-11-01: the editions offline too): the editions table only, raw lines
    // (the reader's filters run at request time, in core addEditions, the same online and offline), no texts and no fts -
    // search stays on the Mahāsaṅgīti and its variants. Optional, never default.
    const edSrc = new DatabaseSync(`file:${OUT_PATH}?mode=ro`, { readOnly: true });
    let edCounts = [];
    try { edCounts = edSrc.prepare('SELECT edition, count(*) n FROM editions GROUP BY edition').all(); } catch { /* a dg.db without editions */ }
    // test-only editions (km) have no pack, so they are not in the sum either
    const edTotal = edCounts.filter(r => !TEST_ONLY_EDITIONS.has(r.edition)).reduce((a, r) => a + r.n, 0);
    edSrc.close();
    let edSum = 0;
    const edOrder = Object.keys(EDITION_TITLES);
    edCounts.sort((a, b) => (edOrder.indexOf(a.edition) + 1 || 99) - (edOrder.indexOf(b.edition) + 1 || 99));
    for (const { edition } of edCounts) {
        if (TEST_ONLY_EDITIONS.has(edition)) continue;
        const id = `ed-${edition}`;
        const r = writeEditionDb(path.join(tmpDir, `${id}.db`), id, edition);
        const name = `${id}.${r.buildId}.db.gz`;
        const kept = gzipOrKeep(r.file, name), gz = kept.gz;
        if (kept.sha256) { r.bytes = kept.bytes; r.sha256 = kept.sha256; }
        const info = EDITION_TITLES[edition] || { ru: edition, en: edition };
        packs.push({ id, kind: 'edition', lang: 'pli', edition, title: { ru: info.ru, en: info.en }, tag: info.tag || edition.toUpperCase(),
            ...(info.note ? { note: info.note } : {}),
            texts: r.texts, segments: r.segments, bytes: r.bytes, bytes_gz: gz.bytes, sha256: r.sha256, sha256_gz: gz.sha256,
            url: `packs/${name}`, build_id: r.buildId });
        edSum += r.segments;
        console.log(`pack ${id}: ${r.segments} lines, ${(r.bytes / 1048576).toFixed(0)} MB, gz ${(gz.bytes / 1048576).toFixed(0)} MB`);
    }
    if (edSum !== edTotal) throw new Error(`edition packs hold ${edSum} lines, the editions table ${edTotal}`);
    const before = prevPacks.map(p => path.basename(p.url));
    writeAtomic(manifestFile, {
        schema: 1, db_schema_version: 1, build_id: buildId, built_at: new Date().toISOString(), packs,
    });
    // Files the manifest no longer names go a day after they left it: a reader who fetched the previous
    // manifest may still be downloading them. Leaving is stamped as the file's mtime.
    const keep = new Set(packs.map(p => path.basename(p.url)));
    for (const f of fs.readdirSync(packDir)) {
        const file = path.join(packDir, f);
        if (keep.has(f)) continue;
        if (before.includes(f)) fs.utimesSync(file, new Date(), new Date());
        else if (Date.now() - fs.statSync(file).mtimeMs > 86400e3) fs.rmSync(file, { force: true });
    }
    console.log(`packs: ${packs.length} → ${packDir} (${((Date.now() - t) / 1000).toFixed(0)}s)`);
}

/* sutta_words.txt — список для автоподсказок в самом поле поиска (autopali.js). Пишется здесь,
   а не отдельным скриптом: данные те же самые и уже в руках, а отдельный скрипт означал бы второй
   вход, чтение vocab обратно из базы и правило "запускать строго после сборки", которое однажды
   забудут. Владелец: "что-то дописывается отдельно можно это все собрать централизовать".

   Отдаётся как override-копия (public/overrides → /assets), легаси-файл в старом репо не трогаем:
   его читает ещё и PHP-сайт. Из него же берутся первый и последний блоки — кураторские фразы
   (37 факторов пробуждения, четыре истины) и id текстов с названиями. Они написаны руками и из
   корпуса не выводятся; из корпуса выводится только средний, словарный блок. */
const LEGACY_WORDS = process.env.DG_LEGACY_WORDS || '/var/www/html/assets/texts/sutta_words.txt';
const OUT_WORDS = path.join(__dirname, 'public', 'overrides', 'texts', 'sutta_words.txt');
const WORD_LINE = /^\S+ \d+$/;

function writeSuttaWords(df, expected) {
    const t = Date.now();
    let legacy;
    try {
        legacy = fs.readFileSync(LEGACY_WORDS, 'utf8').split('\n');
    } catch {
        console.log(`sutta_words: пропущен, нет ${LEGACY_WORDS}`);
        return;
    }
    const firstWord = legacy.findIndex(l => WORD_LINE.test(l));
    const lastWord = legacy.length - 1 - [...legacy].reverse().findIndex(l => WORD_LINE.test(l));
    if (firstWord < 0) throw new Error(`${LEGACY_WORDS}: не нашёл ни одной словарной строки "слово N"`);

    /* Порядок строк = порядок подсказок: autopali.js отдаёт совпадения в порядке файла. Легаси-файл
       был по алфавиту, и на большом списке это топит нужное — на "satipa" первым шёл satipaññañca
       (1 вхождение), а satipaṭṭhānā уезжала вниз. Частота вперёд: то, что человек ищет, почти
       всегда частотнее того, чего он не ищет. Внутри одинаковой частоты — по алфавиту без
       диакритики, чтобы ā стояла рядом с a, а не после z, куда её отправила бы сортировка по кодам. */
    const bare = w => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const words = [];
    for (const [word, n] of df) {
        if (paliSkel(word).length < 3) continue; // тот же отсев, что и в vocab
        words.push([word, n, bare(word)]);
    }
    words.sort((a, b) => (b[1] - a[1]) || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0)
        || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    if (words.length !== expected) throw new Error(`sutta_words: ${words.length} слов против ${expected} в vocab`);

    const out = legacy.slice(0, firstWord)
        .concat(words.map(w => `${w[0]} ${w[1]}`), legacy.slice(lastWord + 1))
        .join('\n');
    fs.mkdirSync(path.dirname(OUT_WORDS), { recursive: true });
    fs.writeFileSync(OUT_WORDS, out);
    console.log(`sutta_words: ${words.length} форм, ${(Buffer.byteLength(out) / 1048576).toFixed(1)} МБ (${Date.now() - t}ms)`);
}

/* The other editions of the Pali root text (owner 2026-10-29: the four canons must be in the db before the reader
   and search get them): offline-data's root/pli/<ed>, cut into SC's segments. Kept in a table of their own, not in
   `texts`: every query the site, MCP and the offline copies run reads `texts`/`fts` and takes its root rows as SC's,
   so /search, the reader and /ai answer exactly as before until the UI asks for an edition. No fts: search stays on
   SC's root and the variants, which carry the editions' readings (owner via f3-seo, 2026-10-29: «ищем в мс +
   варианты»), so the reader only needs the text by sutta. An empty
   string means the edition has no such line and is not stored. Not in the offline copies or packs yet (writeOfflineDb
   copies only texts and the base tables). */
// km, the Khmer canon (Buddhist Institute), is on test only for now (owner 2026-12-03: «можно вообще только на тест»):
// in the table, so test's reader can ask for it, but no offline pack (TEST_ONLY_EDITIONS) and no variants (EDITION_LABEL)
const EDITIONS = ['bjt', 'my', 'th', 'mso', 'pts', 'km'];
const TEST_ONLY_EDITIONS = new Set(['km']);

function writeEditions(db, meta) {
    const t = Date.now();
    db.exec(`
        CREATE TABLE editions (sutta_id TEXT, segment_id TEXT, ord INTEGER, edition TEXT, txt TEXT);
    `);
    const ins = db.prepare('INSERT INTO editions VALUES (?,?,?,?,?)');
    const counts = {};
    db.exec('BEGIN');
    for (const ed of EDITIONS) {
        counts[ed] = 0;
        walkJson(path.join(DG_OFFLINE, 'root', 'pli', ed), (file, name) => {
            const suttaId = suttaIdFromFile(name);
            const segments = meta.has(suttaId) && readSegments(file);
            if (!segments) return;
            let ord = 0;
            for (const [segmentId, txt] of Object.entries(segments)) {
                if (typeof txt !== 'string' || !txt) continue;
                ins.run(suttaId, segmentId, ord++, ed, txt);
            }
            counts[ed] += ord;
        });
    }
    db.exec('COMMIT');
    db.exec('CREATE INDEX idx_editions_lookup ON editions(sutta_id, edition, ord)');
    console.log(`editions: ${EDITIONS.map(e => `${e} ${counts[e]}`).join(', ')} (${Date.now() - t}ms)`);
}

/* The editions' heading lines that say something the Mahāsaṅgīti's do not ("suttantapiṭake dīghanikāyassa paṭhamo bhāgo…",
   dn1:0.1 in Siam Rath), so that search finds them (owner 2026-12-25: «надо находить, но чтобы не засорить варианты и не
   утяжелить или замедлить поиск»). A small table of their own: not variants (the reader and compare_editions do not show
   them), not in fts; core/search-core.js headingRows() reads it once and answers with it beside the index.
   One row per wording, the editions that share it named after it, as in a variant line.
   marks: where in txt the new words stand ("0-14,15-31"). A heading is found by them only: every "…suttaṃ" of the other
   editions is the Mahāsaṅgīti's "…sutta" with an ending, and would add thousands of texts to a search for it. */
const HEADING_SEG = /:0(\.\d+)*$|\.0(\.\d+)?$/;
const HEADING_MAX = 300;   // a longer one is a passage that slipped into the heading's place (PTS, dn1:3.32.0.1)
function writeHeadings(db) {
    const t = Date.now();
    const words = s => foldWords(s).filter(w => /^[\p{L}\p{M}]{3,}$/u.test(w));
    const stem = w => w.replace(/(ānaṁ|assa|āya|āni|aṁ|iṁ|uṁ|ṁ|o|e|ā|a)$/, '');
    const glob = "(segment_id GLOB '*:0*' OR segment_id GLOB '*.0' OR segment_id GLOB '*.0.*')";
    const ms = new Map();   // sutta -> its own heading words, SC's variants of them included
    for (const r of db.prepare(`SELECT sutta_id, segment_id, txt FROM texts WHERE kind IN ('root', 'variant') AND ${glob}`).all()) {
        if (HEADING_SEG.test(r.segment_id)) ms.set(r.sutta_id, (ms.get(r.sutta_id) || '') + ' ' + foldWords(r.txt).join(' '));
    }
    const bySeg = new Map();
    for (const r of db.prepare(`SELECT sutta_id, segment_id, ord, edition, txt FROM editions WHERE ${glob}`).all()) {
        const txt = r.txt.replace(/\s+/g, ' ').trim(), own = ms.get(r.sutta_id) || '';
        if (!EDITION_LABEL[r.edition] || !HEADING_SEG.test(r.segment_id) || txt.length > HEADING_MAX) continue;
        if (!words(txt).some(w => !own.includes(stem(w)))) continue;
        const seg = bySeg.get(r.segment_id) || bySeg.set(r.segment_id, { ...r, lines: new Map() }).get(r.segment_id);
        const key = words(txt).join(' '), line = seg.lines.get(key) || seg.lines.set(key, { txt, eds: [] }).get(key);
        line.eds.push(EDITION_LABEL[r.edition]);
    }
    db.exec('DROP TABLE IF EXISTS headings; CREATE TABLE headings (sutta_id TEXT, segment_id TEXT, ord INTEGER, txt TEXT, marks TEXT);');
    const ins = db.prepare('INSERT INTO headings VALUES (?,?,?,?,?)');
    let n = 0;
    db.exec('BEGIN');
    for (const [segId, s] of bySeg) {
        const own = ms.get(s.sutta_id) || '';
        for (const { txt, eds } of s.lines.values()) {
            const marks = [...txt.matchAll(/\S+/g)].filter(m => words(m[0]).some(w => !own.includes(stem(w)))).map(m => `${m.index}-${m.index + m[0].length}`);
            ins.run(s.sutta_id, segId, s.ord, `${txt} (${eds.join(', ')})`, marks.join(','));
            n++;
        }
    }
    db.exec('COMMIT');
    console.log(`headings: ${n} lines of the editions in ${bySeg.size} places (${Date.now() - t}ms)`);
}

/* The edited copies of Sujato and Brahmali (owner 2026-12-27: the edited one by default, the original beside it, without the
   space of both - they differ in 2 lines of 100). In a text with a changed line the original's rows become the edited
   translation's, and `pure` keeps the original wording of the changed lines; core/search-core.js allTexts() puts the
   original together again. A text where nothing is changed stays the original's: there is nothing edited in it. A line the
   edited file does not have is as in the original, so a file may hold the changed lines only.
   files: [{ suttaId, translator, file, source }]. On a built database (--edited=<folder>) the index is kept in step, and
   what an earlier run laid over is taken back first, so it can be run again after every change of the files. */
function foldEdited(db, files) {
    const t = Date.now();
    const has = name => !!db.prepare('SELECT 1 x FROM sqlite_master WHERE name = ?').get(name);
    if (!files.length && !has('pure')) return;   // no edited copies in the sources: the database is as it always was
    const indexed = has('fts'), fold = s => stripSearchPunctuation(s || '').replace(/ё/g, 'е').replace(/Ё/g, 'Е');
    const names = Object.keys(PURE_OF), list = names.map(() => '?').join(',');
    db.exec('BEGIN');
    try {
        db.exec('CREATE TABLE IF NOT EXISTS pure (sutta_id TEXT, segment_id TEXT, translator TEXT, txt TEXT, PRIMARY KEY (sutta_id, segment_id, translator)) WITHOUT ROWID');
        const setTxt = db.prepare('UPDATE texts SET txt = ? WHERE rowid = ?');
        const ftsDel = indexed && db.prepare("INSERT INTO fts(fts, rowid, txt) VALUES ('delete', ?, ?)");
        const ftsAdd = indexed && db.prepare('INSERT INTO fts(rowid, txt) VALUES (?, ?)');
        const change = (id, from, to) => {
            if (indexed) ftsDel.run(id, fold(from));
            setTxt.run(to, id);
            if (indexed) ftsAdd.run(id, fold(to));
        };
        const rename = db.prepare("UPDATE texts SET translator = ?, source = ? WHERE sutta_id = ? AND kind = 'translation' AND lang = 'en' AND translator = ?");
        const back = db.prepare(`SELECT t.rowid id, t.txt, p.txt AS was FROM pure p JOIN texts t ON t.sutta_id = p.sutta_id
            AND t.segment_id = p.segment_id AND t.kind = 'translation' AND t.lang = 'en' AND t.translator = p.translator`).all();
        for (const r of back) change(r.id, r.txt, r.was);
        for (const r of db.prepare('SELECT DISTINCT sutta_id, translator FROM pure').all()) rename.run(PURE_OF[r.translator], 'sc', r.sutta_id, r.translator);
        db.exec('DELETE FROM pure');
        const left = db.prepare(`SELECT count(*) c FROM texts WHERE kind = 'translation' AND lang = 'en' AND translator IN (${list})`).get(...names).c;
        if (left) throw new Error(`${left} rows of an edited copy beside its original: remove them first`);

        // before the build's indexes exist: one pass over the originals instead of a lookup per file
        const originals = new Map();
        for (const r of db.prepare(`SELECT rowid id, sutta_id, segment_id, translator, txt FROM texts WHERE kind = 'translation' AND lang = 'en' AND translator IN (${list})`).iterate(...Object.values(PURE_OF))) {
            const key = `${r.sutta_id}|${r.translator}`;
            (originals.get(key) || originals.set(key, new Map()).get(key)).set(r.segment_id, r);
        }
        const take = db.prepare('UPDATE texts SET translator = ?, source = ? WHERE rowid = ?');
        const keep = db.prepare('INSERT INTO pure VALUES (?,?,?,?)');
        let lines = 0, texts = 0;
        const orphans = [];
        for (const f of files) {
            const own = originals.get(`${f.suttaId}|${PURE_OF[f.translator]}`);
            if (!own) { orphans.push(f.suttaId); continue; }
            let n = 0;
            for (const [seg, txt] of Object.entries(readSegments(f.file) || {})) {
                const r = own.get(seg);
                if (typeof txt !== 'string' || !txt.trim() || !r || r.txt.trim() === txt.trim()) continue;
                keep.run(f.suttaId, seg, f.translator, r.txt);
                change(r.id, r.txt, txt);
                n++;
            }
            if (!n) continue;
            for (const r of own.values()) take.run(f.translator, f.source, r.id);
            lines += n; texts++;
        }
        if (!lines) db.exec('DROP TABLE pure');
        db.exec('COMMIT');
        if (orphans.length) console.warn(`edited copies without an original (${orphans.length}), e.g. ${orphans[0]}`);
        console.log(`edited copies: ${lines} changed lines in ${texts} texts (${Date.now() - t}ms)`);
    } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/* meta — часть базы, а не отдельная сборка. Офлайн-клиент (public/offline/db-worker.js) после
   распаковки читает `SELECT key, value FROM meta` и сверяет build_id с именем, под которым
   сохранил файл: база без этих строк отвергается как незавершённое скачивание. Раньше таблицу
   дописывал сборщик урезанной копии (build-mobile-db.js), из-за чего баз было две. Теперь она
   одна: dg.db и есть то, что раздаётся (в сжатом виде, publish-offline-db.js).

   build_id считается по содержимому готовой базы ДО вставки самих строк — иначе он зависел бы
   от себя. Одинаковый корпус даёт одинаковый id, и клиент не перекачивает то же самое. */
function writeMeta(db) {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');   // vocab and ANALYZE may still be in the -wal, outside the file hashed here
    const buildId = sha256File(BUILD_PATH, 'v1|all|').slice(0, 16);

    db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID');
    const ins = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
    for (const [k, v] of [
        ['schema_version', '1'],
        ['build_id', buildId],
        ['langs', 'all'],
        ['fts', 'trigram'],
        ['source', path.basename(OUT_PATH)],
        ['built_at', new Date().toISOString()],
    ]) ins.run(k, v);
    console.log(`meta: build ${buildId}`);
    return buildId;
}

/* vocab — словарь словоформ пали из самого корпуса, для подсказки "может быть, вы искали"
   (core/search-core.js → suggestWords). Смысл в том, что подсказки берутся не из словаря, а из
   текстов: каждую предложенную форму гарантированно можно найти поиском, потому что она там есть.

   Владелец: "нам же нужно это делать только на pali тексты... только на четыре никая... и шесть книг КН
   максимум". Именно так и берётся — по DEFAULT_SCOPE_PREFIXES, тому же списку, по которому ищет
   дефолтный поиск, и тем же предикатом matchesScope.

   Почему не весь pli/%: сначала я взял все пали-корни — и в подсказки полезли слова из джатак,
   винаи и абхидхаммы (владелец заметил живьём: kacchapajātaka, и монстр на 60 букв оттуда же).
   Подсказать слово, по которому дефолтный поиск вернёт ноль — хуже, чем не подсказать ничего.
   Счётчик df по той же причине считается только внутри этого же scope. lzh/san/pra исключены: это не пали. */
function writeVocab(db, df) {
    const t = Date.now();
    db.exec(`
        DROP INDEX IF EXISTS idx_vocab_skel; -- был в первой версии, никто им не пользовался
        DROP TABLE IF EXISTS vocab;
        -- Без индекса по skel: читатели берут либо всю таблицу сразу (loadVocab в search-core.js
        -- строит свою Map в памяти), либо одну строку по word, а это и есть первичный ключ.
        CREATE TABLE vocab (word TEXT PRIMARY KEY, skel TEXT, df INTEGER) WITHOUT ROWID;
    `);
    const ins = db.prepare('INSERT INTO vocab VALUES (?,?,?)');
    db.exec('BEGIN');
    let kept = 0;
    for (const [word, n] of df) {
        const skel = paliSkel(word);
        if (skel.length < 3) continue; // nothing to fuzzy-match against, and huge useless buckets
        ins.run(word, skel, n);
        kept++;
    }
    db.exec('COMMIT');
    console.log(`vocab: ${kept} pali word forms (${Date.now() - t}ms)`);
    return kept;
}

if (process.argv.includes('--no-build')) {
    // Публикуем то, что уже собрано. build_id берём из самой базы — единственного места, где он
    // есть; никаких предположений о том, что это за файл.
    const db = new DatabaseSync(`file:${OUT_PATH}?mode=ro`, { readOnly: true });
    let buildId = null;
    try {
        buildId = db.prepare("SELECT value FROM meta WHERE key = 'build_id'").get()?.value || null;
    } catch { /* база собрана сборщиком без meta */ }
    db.close();
    if (!buildId) {
        console.error(`в ${OUT_PATH} нет meta.build_id — соберите базу: npm run build-search-db`);
        process.exit(1);
    }
    console.log(`публикуем готовую базу, build ${buildId}`);
    publishArchive(buildId);
} else if (process.argv.some(a => a.startsWith('--edited='))) {   // the edited copies from a folder, in a dg.db that is already built
    const dir = process.argv.find(a => a.startsWith('--edited=')).slice(9), files = [];
    walkJson(dir, (file, name) => {
        const m = name.match(/^(.+)_translation-en-(.+)\.json$/);
        if (m && PURE_OF[m[2]]) files.push({ suttaId: m[1], translator: m[2], file, source: 'dgmain' });
    });
    if (!files.length) { console.error(`no edited copies in ${dir}`); process.exit(1); }
    const db = new DatabaseSync(OUT_PATH);
    db.exec('PRAGMA busy_timeout = 60000');
    foldEdited(db, files);
    db.close();
} else if (process.argv.includes('--headings')) {   // only this table, in a dg.db that is already built
    const db = new DatabaseSync(OUT_PATH);
    writeHeadings(db);
    db.close();
} else if (process.argv.includes('--finish')) {
    // The last two steps of build() on a dg.building.db whose build was stopped after "sutta_words" (the
    // server killed it for low memory, 2026-09-14): statistics and meta. Everything before them is
    // already in the file — only valid for a build that got that far. Same order as build(): meta
    // hashes the file after ANALYZE.
    if (!fs.existsSync(BUILD_PATH)) { console.error(`nothing to finish: no ${BUILD_PATH}`); process.exit(1); }
    const db = new DatabaseSync(BUILD_PATH);
    db.exec('ANALYZE');
    writeMeta(db);
    db.close();
    installBuilt();
    console.log(`${OUT_PATH}: ${(fs.statSync(OUT_PATH).size / 1048576).toFixed(1)} MB, finished`);
} else {
    build();
}
