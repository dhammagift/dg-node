// search-core.js — the search, reader and word-report layer, lifted out of dg-fastify.js.
//
// This is the code that turns a query into an answer: keyword normalisation and folding, the
// FTS5/SQLite match, scope resolution, translator selection, context windows, the word report,
// and the reader's full-text assembly. It contains no HTTP: dg-fastify.js keeps the routes, the
// query-string parsing and the status codes, and calls in here.
//
// It was moved so there can be ONE implementation of it. The offline app used to answer the same
// endpoints from its own SQLite with its own code, and the two drifted — different result counts,
// a search that could not find a word inside a compound, translator selection that collapsed to
// one per language. The app now reads a slice of the same dg.db this reads, so it can run this
// same module instead of a second interpretation of it.
//
// The move was mechanical on purpose: the body below is the original text of dg-fastify.js lines
// 924-1901, unchanged apart from the three things that could not survive a move —
// require paths for configs (one directory up), __dirname for the same reason, and the three
// values it used to read from module scope, which now arrive through init()/setSkeleton().
// Behaviour is pinned by test/snapshots: the same 24 requests answer identically before and after.

const fsSync = require('fs');
const path = require('path');
const { paliSkel } = require('../public/overrides/js/pali-skeleton.js');

// searchDb is the open dg.db handle; skeletonDB is the in-memory sutta index, which is rebuilt
// after the database is (re)loaded, so it arrives through a setter rather than being captured
// once. DG_OFFLINE is used only to reconstruct the "which tree did this translation come from"
// path that filterPreferredTranslators still decides on.
let searchDb = null;
let skeletonDB = {};
let DG_OFFLINE = '';

// Translators a host keeps out of sight: DG_HIDE_TRANSLATORS in its .env, comma-separated (prod: sujato+edited+o,
// shown on test only; owner 2026-12-14). The rows stay in dg.db; a TEMP view named texts shadows main.texts on
// this connection (temp is searched first) and keeps rowid, so the fts joins work unchanged.
function hideTranslators(db) {
    const keys = ((typeof process !== 'undefined' && process.env && process.env.DG_HIDE_TRANSLATORS) || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!keys.length) return;
    const list = keys.map(k => "'" + k.replace(/'/g, "''") + "'").join(',');
    db.exec(`CREATE TEMP VIEW IF NOT EXISTS texts AS SELECT rowid AS rowid, * FROM main.texts WHERE translator IS NULL OR translator NOT IN (${list})`);
}

// The edited copies of Sujato and Brahmali (dg.db `pure`, build-search-db.js foldEdited): where a text has one, `texts` holds
// the edited translation whole, and the original only as the lines that differ (owner 2026-12-27: both, without the space of
// both). allTexts() is what a reader of one text selects from: `texts` with the originals put together again. The search
// reads `texts`, so it shows the edited line only; an original's own words lead to it through originalRows().
const PURE_OF = { 'sujato+edited+o': 'sujato', 'brahmali+edited+o': 'brahmali' };
let allTextsSql = 'texts';
function allTexts() { return allTextsSql; }
function openPure(db) {
    pureLines = null;
    allTextsSql = 'texts';
    try { db.prepare('SELECT 1 AS x FROM pure LIMIT 1').get(); } catch { return; }   // a database without them (an older one, packs without English)
    const edited = Object.keys(PURE_OF).map(k => `'${k}'`).join(',');
    allTextsSql = `(SELECT sutta_id, segment_id, ord, kind, lang, translator, source, txt FROM texts
        UNION ALL SELECT t.sutta_id, t.segment_id, t.ord, t.kind, t.lang, replace(t.translator, '+edited+o', ''), 'sc', coalesce(p.txt, t.txt)
        FROM texts t LEFT JOIN pure p ON p.sutta_id = t.sutta_id AND p.segment_id = t.segment_id AND p.translator = t.translator
        WHERE t.kind = 'translation' AND t.lang = 'en' AND t.translator IN (${edited}))`;
}
// en_sujato where the text has en_sujato+edited+o too: the original goes last in every list
function isPureCopy(key, keys) { return keys.includes(`${key}+edited+o`) && `${key.slice(key.indexOf('_') + 1)}+edited+o` in PURE_OF; }
// A text's translators in the project's order, not the build's (Compare opened Sujato first, owner 2026-11-24):
// translator-priority.json first, then the others as found, Sujato last (owner 2026-11-27); languages as found
function orderTranslators(rows) {
    const langs = [...new Set(rows.map(r => r.lang))], keys = rows.map(r => `${r.lang}_${r.translator}`);
    const rank = r => {
        const k = `${r.lang}_${r.translator}`, i = (TRANSLATOR_PRIORITY[r.lang] || []).indexOf(k);
        return langs.indexOf(r.lang) * 10000 + (isPureCopy(k, keys) ? 1002 : i >= 0 ? i : k === 'en_sujato' ? 1001 : 1000);
    };
    return rows.map(r => [rank(r), r]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}

function init(deps) {
    searchDb = deps.searchDb;
    hideTranslators(searchDb);
    openPure(searchDb);
    DG_OFFLINE = deps.DG_OFFLINE;
    setRegexLimits(deps.limits);
    registerRegexpTest();
    // what was read from the previous database (the offline engine opens another one after a download)
    lastKeywordRows = { keyword: null, rows: null };
    lastExactRows = { keyword: null, rows: null };
    vocabIndex = null;
    titleIndex = null;
    headingLines = null;
}

function setSkeleton(skeleton) {
    skeletonDB = Object.setPrototypeOf(skeleton, null); // looked up by ids from the address: "constructor" is not a sutta
    navKeys = null;
}

// ---------------------------------------------------------------------------
// Regex keywords: the policy file (configs/search/regex-limits.json), the pattern guard and the
// literal prefilter. A keyword containing a regex metacharacter is a power-user pattern: it cannot
// use the FTS index, so it used to scan all 1.31M rows of dg.db inside the HTTP process — measured
// 11s and ~1GB of RSS for "d.*", and "(.+)+#" never returned at all. Three configurable things
// keep it bounded: the pattern must carry a real literal ("duk"), that literal prefilters rows
// through FTS, and the whole job runs in a worker with a deadline (core/regex-runner.js).
//
// ponytail: the literal must sit at the START of its alternative to count as mandatory ("duk.*",
// "dukkha|kacchapa", "(kata|katha).*dukkha"); anything else ("\\d{3}duk", "(duk)?x", "duk|z") is refused,
// since without a prefilter it scanned all 1.31M rows for up to timeoutMs (outside review 2026-11-07).
// Teach it full regex analysis only if real patterns need it.
const REGEX_LIMIT_DEFAULTS = { enabled: true, minLiteralChars: 3, maxPatternLength: 128, timeoutMs: 2000, maxRows: 200000, prefilter: true };
let regexLimits = { ...REGEX_LIMIT_DEFAULTS };

function setRegexLimits(limits) { regexLimits = { ...REGEX_LIMIT_DEFAULTS, ...(limits || {}) }; }
function getRegexLimits() { return regexLimits; }
function isRegexKeyword(keyword) { return REGEX_METACHARS.test(String(keyword || '')); }

const LITERAL_SAFE = /^[\p{L}\p{N}]+$/u;

// Every run of plain characters (not quantified, outside escapes and character classes), in order.
function literalRuns(pattern) {
    const p = String(pattern || '');
    const runs = [];
    let run = '';
    const flush = () => { if (run) { runs.push(run); run = ''; } };
    for (let i = 0; i < p.length; i++) {
        const ch = p[i];
        if (ch === '\\') { flush(); i++; continue; }
        if (ch === '[') { flush(); const end = p.indexOf(']', i + 1); i = end === -1 ? p.length - 1 : end; continue; }
        if (REGEX_METACHARS.test(ch)) { if (/[*+?{]/.test(ch)) run = run.slice(0, -1); flush(); continue; }
        if (i + 1 < p.length && /[*+?{]/.test(p[i + 1])) { flush(); continue; } // the char is quantified
        run += ch;
    }
    flush();
    return runs;
}

// The runs long enough to count as "real letters" — what the guard below demands.
function regexLiterals(pattern) {
    const min = Math.max(1, Number(regexLimits.minLiteralChars) || 1);
    return literalRuns(pattern).filter(r => r.length >= min);
}

// One mandatory literal per top-level alternative ("duk.*" -> duk, "a|duk" -> nothing, since "a" is
// too short), or null when that cannot be proven — then the job scans in the worker instead.
function regexPrefilterLiterals(pattern) {
    const p = String(pattern || '');
    const min = Math.max(1, Number(regexLimits.minLiteralChars) || 1);
    const alternatives = [];
    let depth = 0;
    let current = '';
    for (let i = 0; i < p.length; i++) {
        const ch = p[i];
        if (ch === '\\') { current += ch + (p[i + 1] || ''); i++; continue; }
        if (ch === '[') {
            const end = p.indexOf(']', i + 1);
            current += p.slice(i, end === -1 ? p.length : end + 1);
            i = end === -1 ? p.length : end;
            continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (ch === '|' && depth === 0) { alternatives.push(current); current = ''; continue; }
        current += ch;
    }
    alternatives.push(current);

    const out = [];
    for (const alt of alternatives) {
        const stripped = alt.replace(/^(?:\^|\\b)+/, '');
        // a leading group that is not optional: its own alternatives' literals are mandatory ("(kata|katha).*dukkha")
        const close = stripped[0] === '(' ? groupClose(stripped) : -1;
        if (close > 0 && !/^[*?{]/.test(stripped.slice(close + 1))) {
            const inner = regexPrefilterLiterals(stripped.slice(1, close).replace(/^\?:/, ''));
            if (!inner) return null;
            for (const l of inner) if (!out.includes(l)) out.push(l);
            continue;
        }
        const run = literalRuns(stripped)[0];
        // the run's leading word: "Hoti kho so.*samayo" starts with the run "Hoti kho so", whose spaces failed LITERAL_SAFE (prod log 2026-11-18)
        const first = run && stripped.startsWith(run) ? (run.match(/^[\p{L}\p{N}]+/u) || [''])[0] : '';
        if (first.length < min || !LITERAL_SAFE.test(first)) return null;
        if (!out.includes(first)) out.push(first);
    }
    return out;
}

// Index of the ")" closing the group that opens p, or -1.
function groupClose(p) {
    let depth = 0;
    for (let i = 0; i < p.length; i++) {
        const ch = p[i];
        if (ch === '\\') { i++; continue; }
        if (ch === '[') { const end = p.indexOf(']', i + 1); if (end === -1) return -1; i = end; continue; }
        if (ch === '(') depth++;
        else if (ch === ')' && --depth === 0) return i;
    }
    return -1;
}

// Non-null when the pattern cannot be run at all: disabled, too long, unparseable, or carrying no
// real letters (a.*, d.*, .*) — those match a large part of the canon and are not an answer.
function regexProblem(keyword) {
    const q = String(keyword || '');
    if (!regexLimits.enabled) return 'Regex search is disabled.';
    if (q.length > regexLimits.maxPatternLength) return `Regex pattern is longer than ${regexLimits.maxPatternLength} characters.`;
    if (!regexLiterals(q).length) {
        return `A regex search needs an ordinary run of at least ${regexLimits.minLiteralChars} letters or digits (like "duk") — a pattern matching half the canon is not an answer.`;
    }
    try {
        new RegExp(q);
    } catch (e) {
        return e.message; // already reads "Invalid regular expression: ..."
    }
    if (regexLimits.prefilter && !regexPrefilterLiterals(q)) {
        return `Each alternative of a regex search must start with at least ${regexLimits.minLiteralChars} ordinary letters (like "duk.*" or "kata.*dukkha|vucc.*dukkha").`;
    }
    return null;
}

// Cheap in-memory lookup ({category, dir_path, title, mr} or null) — for callers that only need
// the Pali title/category for a preview (e.g. AI-search result cards), not the full reader data
// getSuttaBaseData() reads from disk/dg.db for.
function getSuttaMeta(suttaId) {
    return skeletonDB[suttaId] || null;
}

const TRANSLATOR_PRIORITY = require('../configs/reader/translator-priority.json');

// Единственный источник истины для "что значит режим single/multiTran/multiLang/memorize/
// devanagari" — раньше эту логику (columns/multiFor на каждый режим) дублировал клиент
// (MODE_CONFIGS в reader-template.html), теперь резолвится здесь, клиент просто шлёт ?mode=
// (см. /api/text/:suttaId). Owner: режим — это ТОЛЬКО поведенческий флаг (multiFor/dualScript/
// mnemonic), язык режим больше не хранит вообще — язык это отдельная ось (?lang=/?langs=), не
// хардкод в этом файле.
const MODE_TABLE = require('../configs/reader/mode-table.json');
Object.setPrototypeOf(MODE_TABLE, null); // looked up by ?mode= from the address: "constructor" is not a mode

// TOC/navigator: top-level book list (bilingual labels, one small file, see comment inside)
// and the interlinear-vs-literary translator classification (see /api/toc/book/:code below).
const TOC_BOOKS = require('../configs/reader/toc-books.json');
const TRANSLATOR_TYPES = require('../configs/reader/translator-types.json');
const INTERLINEAR_TRANSLATOR_KEYS = new Set(TRANSLATOR_TYPES.interlinear || []);

// Каждый код оглавления — книга, «лишняя» книга или собрание ("kn") — чтобы /:slug в конце файла
// мог отличить узел оглавления от поисковой строки и увести в /toc/<code>.
const TOC_CODES = new Set(Object.entries(TOC_BOOKS)
    .filter(([key]) => key !== '_comment')
    .flatMap(([, cat]) => [
        ...(cat.books || []),
        ...(cat.extraBooks || []),
        ...(cat.groups || []).flatMap(g => [g, ...(g.books || []), ...(g.extraBooks || [])]),
    ])
    .map(b => b.code));

// Интерфейсные языки, которые реально поддерживает сайт — сканируется из configs/reader/
// lang_*.json при старте (тот же приём auto-discovery, что и siteroot/, см. CLAUDE.md), а не
// зашитый список. Растёт сам, когда кто-то кладёт новый lang_de.json — правка кода не нужна.
// Используется клиентом только для дефолта multiLang при первом заходе (без сохранённого
// dgReadingLangOrder) — "текущий язык + следующий доступный", см. megareader.js buildSutta().
const READER_LANGS = fsSync.readdirSync(path.join(__dirname, '..', 'configs', 'reader'))
    .filter(f => /^lang_[a-z]+\.json$/.test(f))
    .map(f => f.match(/^lang_([a-z]+)\.json$/)[1])
    .sort();

// issue #6: второй параметр (multiForLangs) убран вместе с самим ?multiFor= — он существовал
// только ради режима multiTran, который слился в multi. «Ещё один переводчик» теперь не
// угадывается сервером, а называется явно: ?translators=ru_o,ru_khantibalo (ветка
// explicitTranslators в translatorsForSutta ниже), и сколько названо, столько и приходит.
function filterPreferredTranslators(results) {
    const byLang = {};
    for (const key of Object.keys(results)) {
        const lang = key.split('_')[0];
        if (!byLang[lang]) byLang[lang] = [];
        byLang[lang].push(key);
    }

    const filtered = {};
    for (const [lang, keys] of Object.entries(byLang)) {
        const priorities = TRANSLATOR_PRIORITY[lang];
        let chosen = priorities && priorities.find(p => keys.includes(p));

        if (!chosen && lang === 'en') {
            // Sujato и так широко доступен на SuttaCentral — если есть другой переводчик
            // (Thanissaro и т.п.), предпочитаем его; sujato берём только если больше никого нет.
            // en_bodhi is no default either (Ultra 2026-11-21, until the owner decides): the default stays as before it came
            chosen = keys.find(k => k !== 'en_sujato' && k !== 'en_bodhi') || keys.find(k => k === 'en_sujato');
        }

        // Язык без записи в TRANSLATOR_PRIORITY (сейчас только будущие языки вроде тайского) —
        // вместо произвольного keys[0] (порядок вставки для языка без приоритета: dgother → sc →
        // dgmain, dgmain пишется ПОСЛЕДНИМ — значит keys[0] обычно НЕ dgmain) предпочитаем
        // переводчика из основной DG-папки языка (DG_OFFLINE/{lang}/, не {lang}_other/ и не SC) —
        // по ПАПКЕ, а не по имени файла (у нового языка переводчик DG не обязан называться "o").
        if (!chosen) {
            const dgMainDir = path.join(DG_OFFLINE, lang).replace(/\\/g, '/') + '/';
            chosen = keys.find(k => {
                const p = results[k];
                return !!p && p.replace(/\\/g, '/').startsWith(dgMainDir);
            });
        }

        if (!chosen) chosen = keys[0];
        filtered[chosen] = results[chosen];
    }
    return filtered;
}

// Приоритет источников по языку — от САМОГО приоритетного к наименее (так задал
// пользователь). Используется в обратном порядке как порядок ЗАПИСИ (см.
// collectForLang) — кто пишет последним, тот и побеждает при совпадении
// transKey (ru_sv/ru_khantibalo/ru_narinyanievmenenko физически лежат и в
// SC-зеркале, и в DG-other одновременно). ru: DG — почти всегда доверенный
// авторский текст, DG-other важнее сырого SC-зеркала. en: SC хостит десятки
// признанных переводчиков, важнее единственного DG-other (thanissaro).
const SOURCE_PRIORITY = {
    ru: ['dgmain', 'dgother', 'sc'],
    en: ['dgmain', 'sc', 'dgother'],
};
// Язык без явной записи (сайт сейчас только ru/en, задел на будущее) — DG-main
// первым, если появится, дальше произвольно; SC перед DG-other как более
// широкий источник по умолчанию.
const DEFAULT_SOURCE_PRIORITY = ['dgmain', 'sc', 'dgother'];








// Гибрид: buildTranslationIndex платит фиксированную цену (обход ВСЕГО языкового каталога)
// один раз, независимо от числа сутт — окупается только когда сутт много (для 785 сутт это
// быстрее в разы). Для обычной страницы (десятки сутт) эта фиксированная цена — единственное,
// что видит запрос: 46 секунд на 3-сутточный батч при полном обходе, потому что деревья
// SC_TRANS/ru и SC_TRANS/en покрывают ВЕСЬ корпус целиком. Точечный findTranslationFiles на
// каждую сутту (обход дерева, где findFilesByPrefix ищет конкретный префикс)
// быстрее для маленьких батчей, потому что каждый вызов недорогой сам по себе. Порог подобран
// эмпирически (30 в профилировании — типичный размер страницы — быстро точечно; 785 — быстрее
// батчево); при желании можно уточнить дальше.
const TRANSLATION_INDEX_THRESHOLD = 80;

// root/variant grep (enrichSuttaBatch) больше не нужен отдельный threshold-гибрид — resolveScopeDirs
// (см. выше buildMatchSkeleton) даёт заранее узкий, кешированный список директорий по scope,
// одинаково дешёвый для любого размера батча (не весь SC_ROOT/SC_VARIANT, но и не по файлу на сутту).




function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}


// Общий хвост buildWordReport/buildWordReportFast — оба насчитывают одну и ту же форму
// words{word: {textIds, matchCount, links}} разными способами (полный grep-отчёт против
// быстрого regex по уже найденным сегментам), но сериализуют и сортируют её одинаково.
function finalizeWordReport(words) {
    const report = Object.entries(words).map(([word, info]) => ({
        word,
        textCount: info.textIds.size,
        matchCount: info.matchCount,
        links: Array.from(info.links.entries()).map(([sutta_id, segment]) => ({ sutta_id, segment }))
    }));

    report.sort((a, b) => {
        if (b.textCount !== a.textCount) return b.textCount - a.textCount;
        return a.word.localeCompare(b.word, undefined, { sensitivity: 'base' });
    });

    return report;
}

// Отчёт с группировкой по словам — та же идея, что в легаси new/words.sh (grep по словам,
// группировка по уникальному слову вместо суттs), но без повторного grep: агрегируем
// уже собранные по каждой сутте сегменты (root_text/variant/unique_words) из buildSearchResponse.
// Одна ссылка на сутту в links (не на каждый сегмент), как в легаси-отчёте.
function buildWordReport(searchResults) {
    const words = {}; // word -> { textIds: Set<suttaId>, matchCount, links: Map<suttaId, segmentId> }
    const inText = new Set();
    for (const suttaId in searchResults) {
        const varWords = new Set(searchResults[suttaId].variant_words || []);
        for (const w of searchResults[suttaId].unique_words || []) if (!varWords.has(w)) inText.add(w);
    }

    for (const suttaId in searchResults) {
        const suttaRes = searchResults[suttaId];
        for (const seg of suttaRes.segments) {
            const combinedText = `${wordFormsText(seg.root_text)} ${wordFormsText(seg.variant, true)}`;
            if (!combinedText.trim()) continue;

            for (const word of suttaRes.unique_words) {
                // Counted as a plain substring, not a RegExp built from the word: a regex keyword with
                // .* can take a whole segment with its variant readings as one "word" (63 KB for
                // kacch.*a), and V8 refuses a pattern that size ("Regular expression too large").
                const hay = combinedText.toLowerCase(), needle = word.toLowerCase();
                let count = 0;
                for (let at = hay.indexOf(needle); needle && at !== -1; at = hay.indexOf(needle, at + needle.length)) count++;
                if (!count) continue;

                if (!words[word]) {
                    words[word] = { textIds: new Set(), matchCount: 0, links: new Map() };
                }
                words[word].textIds.add(suttaId);
                words[word].matchCount += count;
                if (!words[word].links.has(suttaId)) {
                    words[word].links.set(suttaId, seg.segment);
                }
            }
        }
    }

    return finalizeWordReport(words).map(w => (inText.has(w.word) ? w : Object.assign(w, { variant: true })));
}

// A keyword containing any of these is treated as a regular expression, the power-user search
// path — everything else is a literal and goes through the FTS index (see the SQLite core
// below).

const REGEX_METACHARS = /[.*+?^${}()|[\]\\]/;


// Punctuation a person routinely pastes in from a translation (commas, quotes, colons…) that
// should never need to be typed back exactly to find a match — stripped once at the request door
// so grep/regex counting/cache-key/history all agree. Deliberately excludes regex-metacharacter
// punctuation (. ? * + ^ $ { } ( ) | [ ] \) — that stays meaningful for the power-user regex path.
const SEARCH_PUNCTUATION = /[,;:!"'“”‘’«»]/g;
function stripSearchPunctuation(keyword) {
    return keyword.replace(SEARCH_PUNCTUATION, '').trim();
}

// The FTS index is built with these same marks removed (build-search-db.js fts_fold), so a phrase
// typed without them finds the text that has them: "evaṁ bhikkhave" → "evaṁ, bhikkhave",
// "avisayasminti" → "avisayasmin”ti" (owner). The JS-side matchers (counts, word forms, exact
// match) run over the real text, so they allow any of those marks between the keyword's letters.
const PUNCT_GAP = SEARCH_PUNCTUATION.source + '*';
function punctTolerantPattern(text) {
    return [...text].map(escapeRegExp).join(PUNCT_GAP);
}

// Owner: е/ё (Russian) and m/ṁ/ṃ (Pali niggahita — same sound, written differently depending on
// keyboard/edition) must be treated as the same character everywhere a keyword becomes a
// text-matching pattern — grep's own match AND the JS regexes that re-count/extract text
// server-side (buildWordReportFast/enrichSuttaBatch) must agree, or a fold-only match would be
// found by grep but then undercounted or missing from the words report. `changed` tells the grep
// caller a character class was introduced, so it knows -F (fixed-string) is no longer safe.
// Skipped whenever the keyword already has regex metacharacters — that's the power-user regex
// path (see the invalid-regex error handling above), folding could corrupt deliberate syntax.
const SEARCH_FOLD_GROUPS = [['е', 'ё'], ['m', 'ṁ', 'ṃ']];




// ---------------------------------------------------------------------------
// SQLite/FTS5 search core — dg.db, built by build-search-db.js.
//
// This replaces the grep engine the file used to carry. Measured on the live corpus:
// /search?q=dukkha took ~42s through grep, of which raw grep was only ~0.5s — the other 41.5s
// was re-reading JSON files to enrich the hits. Here the enrichment reads the same indexed
// table as the match, so the whole request is ~0.1s.
//
// The index is trigram rather than unicode61 so that MATCH keeps grep's substring semantics
// ("kacchapa" finds "mahākacchapa"). Its one hard floor is three characters, which
// MIN_KEYWORD_LENGTH already enforces before any of this runs.
//
// The short-lived skeletonCache that used to sit here is gone: it existed only to stop the
// phased client (?fast=1, then the full /search, then /search/enrich) from paying for three
// full-corpus greps. Three indexed queries are cheaper than the deep-clone the cache needed.

const SQL_MATCH = `SELECT t.sutta_id, t.segment_id, t.ord, t.kind, t.lang, t.translator, t.txt
    FROM fts JOIN texts t ON t.rowid = fts.rowid WHERE fts MATCH ?`;
// The regex path cannot use the index for the pattern itself, so it scans — but the matching
// happens inside SQLite via the function registered below, not by materialising all 1.4M rows as
// JS objects and filtering them. The cheap translator check comes first so hidden rows never reach
// the regex. When the pattern proves a mandatory literal ("duk" in "duk.*"), that literal narrows
// the scan through the trigram index first ("kacchapa|migala" -> 16k candidate rows instead of
// 1.31M). See regexKeywordRows().
const SQL_SCAN_BASE = `SELECT sutta_id, segment_id, ord, kind, lang, translator, txt FROM texts
    WHERE (translator IS NULL OR translator <> 'ai')`;
const SQL_SCAN_FTS = `${SQL_SCAN_BASE}
    AND rowid IN (SELECT rowid FROM fts WHERE fts MATCH ?) AND regexp_test(?, txt)`;
const SQL_SCAN_PLAIN = `${SQL_SCAN_BASE} AND regexp_test(?, txt)`;
// For a host whose SQL cannot call our JS function (the iOS app runs SQL natively: searchDb.jsRegexp): the same candidate
// rows, the pattern tested here with the same RegExp as everywhere else. `rid` lets the host fetch them page by page.
const SQL_SCAN_FTS_ROWS = `SELECT rowid AS rid, sutta_id, segment_id, ord, kind, lang, translator, txt FROM texts
    WHERE (translator IS NULL OR translator <> 'ai') AND rowid IN (SELECT rowid FROM fts WHERE fts MATCH ?)`;
const SQL_SCAN_PLAIN_ROWS = `SELECT rowid AS rid, sutta_id, segment_id, ord, kind, lang, translator, txt FROM texts
    WHERE (translator IS NULL OR translator <> 'ai')`;

// Called once per row, so the compiled RegExp is memoised on its source instead of being rebuilt
// a million times.
let scanRegexp = { source: null, compiled: null };
// Registered from init(), not here: the database only exists once the host hands it over, and at
// module-load time searchDb is still null. Same function, same moment relative to the first
// query — only the trigger moved.
function registerRegexpTest() {
    searchDb.function('regexp_test', { deterministic: true }, (pattern, text) => {
        if (scanRegexp.source !== pattern) {
            scanRegexp = { source: pattern, compiled: new RegExp(pattern, 'i') };
        }
        return scanRegexp.compiled.test(text) ? 1 : 0;
    });
}

// The FTS index stores a ё-folded copy (see build-search-db.js), so the query has to be folded
// the same way. Diacritics need no help here — the tokenizer folds those on both sides.
function ftsPhrase(keyword) {
    return `"${keyword.replace(/ё/g, 'е').replace(/Ё/g, 'Е').replace(/"/g, '""')}"`;
}

// Length-preserving fold approximating what the tokenizer does (strip diacritics, ё→е), used by
// the JS-side match counting and word extraction. Length-preserving matters: match offsets in
// the folded string have to line up with the original so the real word form ("kacchapānaṁ", not
// "kacchapanam") can still be sliced out of it for unique_words.
const foldCharCache = new Map();
function foldChar(ch) {
    let folded = foldCharCache.get(ch);
    if (folded === undefined) {
        const stripped = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
        folded = stripped.length === 1 ? stripped : ch.toLowerCase();
        if (folded.length !== 1) folded = ch;
        if (folded === 'ё') folded = 'е';
        foldCharCache.set(ch, folded);
    }
    return folded;
}

// Only non-ASCII and uppercase need touching, and a native replace beats accumulating the string
// character by character — this runs over every matched segment of every result.
const FOLDABLE_CHARS = /[A-Z\u0080-\uFFFF]/g;

function foldText(text) {
    return text.replace(FOLDABLE_CHARS, foldChar);
}

// Two memos, because a single answer needs both sets and the phased client asks for the same
// keyword three times within a couple of seconds (?fast=1, the full answer, /search/enrich).
// No TTL: the database is opened read-only and does not change while the process runs.
let lastKeywordRows = { keyword: null, rows: null };
let lastExactRows = { keyword: null, rows: null };

// What the last regex scan actually did, for the "answer is partial / limited" flag the routes
// attach to metadata.regex. Reset per scan, so a plain search after a regex one reports nothing.
let lastRegexScan = { pattern: null, literals: null, scanned: 0, truncated: false, timedOut: false };
function regexScanInfo() { return { ...lastRegexScan }; }

// Rows whose text matches the pattern (before the whole-word filter). Bounded three ways, all from
// configs/search/regex-limits.json: the literal prefilter cuts the row set, maxRows caps memory,
// and the deadline stops a scan that is only slow — the parent's worker.terminate() (see
// core/regex-runner.js) is the backstop for a pattern stuck INSIDE one row, which no JS-side check
// can interrupt.
function regexKeywordRows(keyword) {
    const problem = regexProblem(keyword);
    if (problem) {
        const err = new Error(problem);
        err.badRequest = true;
        throw err;
    }
    const literals = regexLimits.prefilter ? regexPrefilterLiterals(keyword) : null;
    const maxRows = Math.max(1, Number(regexLimits.maxRows) || REGEX_LIMIT_DEFAULTS.maxRows);
    const budget = Math.max(100, (Number(regexLimits.timeoutMs) || REGEX_LIMIT_DEFAULTS.timeoutMs) - 400);
    const deadline = Date.now() + budget;
    const rows = [];
    let scanned = 0;
    let truncated = false;
    let timedOut = false;

    const useFts = !!(literals && literals.length);
    const jsFilter = !!searchDb.jsRegexp;
    const stmt = searchDb.prepare(jsFilter ? (useFts ? SQL_SCAN_FTS_ROWS : SQL_SCAN_PLAIN_ROWS) : (useFts ? SQL_SCAN_FTS : SQL_SCAN_PLAIN));
    const scanPattern = unicodeWordBoundary(keyword);
    const params = useFts ? (jsFilter ? [literals.map(ftsPhrase).join(' OR ')] : [literals.map(ftsPhrase).join(' OR '), scanPattern]) : (jsFilter ? [] : [scanPattern]);
    const re = jsFilter ? new RegExp(scanPattern, 'i') : null;
    let examined = 0;
    for (const row of stmt.iterate(...params)) {
        if (re) {
            if ((++examined & 1023) === 0 && Date.now() > deadline) { timedOut = true; break; }
            if (!re.test(row.txt)) continue;
        }
        rows.push(row);
        scanned++;
        if (scanned >= maxRows) { truncated = true; break; }
        if (!re && (scanned & 1023) === 0 && Date.now() > deadline) { timedOut = true; break; }
    }

    lastRegexScan = { pattern: keyword, literals: useFts ? literals : null, scanned, truncated, timedOut };
    return rows;
}

// Every row that contains the keyword anywhere, BEFORE the whole-word filter. Two paths, one
// output shape:
//   plain keyword -> FTS5 MATCH (the fast case);
//   regex keyword -> bounded scan (see regexKeywordRows), run in a worker by the routes.
// Several words, all of them, at any distance (dg-node#26; the Quick settings' «Несколько слов» writes the operator into
// the query, so a link keeps the mode and MCP and the offline app get it for free):
//   "kacchap && samudd" — all the words in one paragraph (by the text's own markup, the html table: a segment opening
//                         <p>, a heading, a list item or a quote starts a new one; Pali, variant or any translation);
//   "kacchap & samudd"  — all the words in one text (sutta).
// Each word is matched on its own exactly as a one-word query would be (substring, exact, or its own regex).
function parseMultiTerm(keyword) {
    const s = String(keyword || '');
    const mode = /\s&&\s/.test(s) ? 'para' : /\s&\s/.test(s) ? 'text' : null;
    if (!mode) return null;
    const terms = s.split(mode === 'para' ? /\s&&\s/ : /\s&\s/).map(t => t.trim()).filter(Boolean);
    return terms.length >= 2 ? { mode, terms } : null;
}

const PARAGRAPH_START = /<(?:p|h[1-6]|li|blockquote|dt|dd)[\s>]/;

// keep: the caller's row filter (languages, variants off), applied BEFORE the words are intersected, or a word found
// only in a language or variant line the caller then drops still lets the text in ("dukkha & leiden" with langs=en).
function multiTermRows(multi, exactMatch, keep) {
    const perTerm = multi.terms.map(t => (keep ? sqlMatchRows(t, exactMatch).filter(keep) : sqlMatchRows(t, exactMatch)));
    let keyOf = r => r.sutta_id;
    if (multi.mode === 'para') {
        // paragraph numbers only for the texts that hold every word
        let suttas = null;
        for (const rows of perTerm) {
            const ids = new Set(rows.map(r => r.sutta_id));
            suttas = suttas ? new Set([...suttas].filter(id => ids.has(id))) : ids;
        }
        const paraOf = new Map();
        const htmlRows = searchDb.prepare('SELECT segment_id, txt FROM html WHERE sutta_id = ? ORDER BY ord');
        for (const id of suttas) {
            let n = 0;
            for (const h of htmlRows.all(id)) {
                if (PARAGRAPH_START.test(h.txt)) n++;
                paraOf.set(id + '|' + h.segment_id, n);
            }
        }
        keyOf = r => r.sutta_id + '|' + (paraOf.has(r.sutta_id + '|' + r.segment_id) ? paraOf.get(r.sutta_id + '|' + r.segment_id) : 's' + r.segment_id);
    }
    let kept = null;
    for (const rows of perTerm) {
        const keys = new Set(rows.map(keyOf));
        kept = kept ? new Set([...kept].filter(k => keys.has(k))) : keys;
    }
    const seen = new Set();
    const out = [];
    for (const rows of perTerm) {
        for (const r of rows) {
            if (!kept.has(keyOf(r))) continue;
            const id = `${r.sutta_id}|${r.segment_id}|${r.kind}|${r.lang}|${r.translator}${r.kind === 'variant' ? r.txt : ''}`;   // variant: SC's line and the editions' headings (headingRows)
            if (seen.has(id)) continue;
            seen.add(id);
            out.push(r);
        }
    }
    // rows of different words interleave: put each text's segments back in reading order
    return out.sort((a, b) => (a.sutta_id < b.sutta_id ? -1 : a.sutta_id > b.sutta_id ? 1 : 0) || (a.ord - b.ord));
}

// The other editions' heading lines with words the Mahāsaṅgīti's headings do not have (dg.db headings, build-search-db.js
// writeHeadings): "suttantapiṭake dīghanikāyassa…" at dn1:0.1 (owner 2026-12-25). A few thousand short lines, read once and
// gone through in a millisecond; they answer as variant lines, so the variants' switch hides them too, and are found only by
// a new word. A database without the table (the offline library, an older dg.db) has none.
let headingLines = null;
function headingRows(keyword) {
    if (!headingLines) {
        try {
            headingLines = searchDb.prepare('SELECT sutta_id, segment_id, ord, txt, marks FROM headings').all().map(({ marks, ...r }) => ({
                row: { ...r, kind: 'variant', lang: null, translator: null }, folded: foldText(r.txt), bare: stripSearchPunctuation(foldText(r.txt)), marks: marks.split(',').map(m => m.split('-').map(Number)),
            }));
        } catch { headingLines = []; }
    }
    if (!headingLines.length) return [];
    const isRegex = REGEX_METACHARS.test(keyword);   // as the rows are matched: a pattern on the text, a word on the folded one
    const re = isRegex ? new RegExp(unicodeWordBoundary(keyword), 'gi') : new RegExp(punctTolerantPattern(foldText(keyword)), 'g');
    const word = isRegex ? '' : foldText(keyword);
    return headingLines.filter(h => {
        if (!h.bare.includes(word)) return false;   // the quick look; the pattern then says where the word stands
        for (const m of (isRegex ? h.row.txt : h.folded).matchAll(re)) if (h.marks.some(([a, b]) => m.index < b && m.index + m[0].length > a)) return true;
        return false;
    }).map(h => h.row);
}

// A line whose original has the word and whose edited translation has another one ("suffering" → "pain"): the search leads
// to it and shows our line (owner 2026-12-27). `via` is the original's text, for the matching and the count only; it is
// never sent. About 4000 lines, read once.
let pureLines = null;
function originalRows(keyword) {
    if (!pureLines) {
        try {
            pureLines = searchDb.prepare(`SELECT t.sutta_id, t.segment_id, t.ord, t.kind, t.lang, t.translator, t.txt, p.txt AS via FROM pure p
                JOIN texts t ON t.sutta_id = p.sutta_id AND t.segment_id = p.segment_id AND t.kind = 'translation' AND t.translator = p.translator`).all();
        } catch { pureLines = []; }
    }
    if (!pureLines.length) return [];
    const m = keywordMatchers(keyword), has = s => { m.matchRegex.lastIndex = 0; return m.matchRegex.test(m.prepare(s)); };
    return pureLines.filter(r => has(r.via) && !has(r.txt));   // a line that still has the word is in the index
}

function sqlKeywordRows(keyword) {
    const multi = parseMultiTerm(keyword);
    if (multi) return multiTermRows(multi, false);
    if (lastKeywordRows.keyword === keyword) return lastKeywordRows.rows;
    const rows = (REGEX_METACHARS.test(keyword)
        ? regexKeywordRows(keyword)
        : searchDb.prepare(SQL_MATCH).all(ftsPhrase(keyword))).concat(headingRows(keyword), originalRows(keyword));
    lastKeywordRows = { keyword, rows };
    return rows;
}

function sqlMatchRows(keyword, exactMatch, keep) {
    const multi = parseMultiTerm(keyword);
    if (multi) return multiTermRows(multi, exactMatch, keep);
    const rows = sqlKeywordRows(keyword);
    if (!exactMatch) return rows;
    if (lastExactRows.keyword === keyword) return lastExactRows.rows;
    // MATCH is a substring test; grep -w additionally demanded whole words. Cheaper to apply that
    // to the matched rows than to push word boundaries into a trigram index.
    const bounded = new RegExp(`(?<![\\p{L}\\p{N}_])${punctTolerantPattern(foldText(keyword))}(?![\\p{L}\\p{N}_])`, 'u');
    const exact = rows.filter(r => bounded.test(foldText(r.via || r.txt)));
    lastExactRows = { keyword, rows: exact };
    return exact;
}

// SQLite's parameter limit is generous but not infinite, and a common word matches thousands of
// segments — every IN (...) below is fed through this.
function* sqlChunks(items, size = 800) {
    for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

function sqlRowsIn(columns, table, column, values, extraSql = '', extraParams = []) {
    const out = [];
    for (const chunk of sqlChunks(values)) {
        const holes = chunk.map(() => '?').join(',');
        out.push(...searchDb.prepare(
            `SELECT ${columns} FROM ${table} WHERE ${column} IN (${holes}) ${extraSql}`
        ).all(...chunk, ...extraParams));
    }
    return out;
}

/* suggestWords — "может быть, вы искали" по словоформам самого корпуса (таблица vocab,
   build-search-db.js). Вызывается только когда точный поиск ничего не нашёл, так что обычный запрос этого не
   платит вообще. Почему по корпусу, а не по словарю: любую предложенную форму гарантированно находит
   поиск — она взята из текстов.

   Две ступени в одном проходе: совпадение скелетов (pali-skeleton.js) ловит путаницу с диакритикой,
   удвоением и аспирацией (самые частые ошибки в пали) за distance 0, а обычные опечатки —
   пропущенная буква, лишняя, не та гласная — расстоянием Левенштейна ≤ 2 по тем же скелетам. */
/* inCorpusStem — does the corpus contain a form of this Pali word? Used to drop the AI dispatcher's
   invented or misspelled candidates ("alagaddupáma") before they go into the MCP query. Checked by
   stem, not exact form: a dictionary headword ("kacchapa", "pahāna") often never occurs literally,
   only inflected ("kacchapo", "pahānaṁ"). ponytail: prefix of the stem, so a real-but-short stem can
   over-match (kila → kilesa); good enough to catch misspellings, not a meaning check. */
function inCorpusStem(word) {
    const w = String(word || '').trim().toLowerCase();
    let stem = w.replace(/[ṁṃ]$/, '').replace(/[aāiīuūeo]+$/, '');
    if (stem.length < 3) stem = w;
    try {
        return !!searchDb.prepare('SELECT 1 FROM vocab WHERE word >= ? AND word < ? LIMIT 1').get(stem, stem + '￿');
    } catch {
        return true; // no vocab table: don't filter at all rather than drop every candidate
    }
}

let vocabIndex = null;

function loadVocab() {
    if (vocabIndex) return vocabIndex;
    const bySkel = new Map();
    try {
        for (const r of searchDb.prepare('SELECT word, skel, df FROM vocab').all()) {
            let forms = bySkel.get(r.skel);
            if (!forms) bySkel.set(r.skel, forms = []);
            forms.push({ word: r.word, df: r.df });
        }
    } catch {
        // No vocab table — a database built before this existed. Suggestions stay empty; search
        // itself is unaffected, so this is not worth failing a request over.
    }
    for (const forms of bySkel.values()) forms.sort((a, b) => b.df - a.df);
    vocabIndex = { bySkel, skels: [...bySkel.keys()] };
    return vocabIndex;
}

// Levenshtein with an early exit: the answer is only ever used as "≤ max or not", so a row whose
// best cell already exceeds max can stop the whole comparison. Buffers are module-level because
// this runs over every candidate skeleton of a similar length (tens of thousands) per query.
const dpPrev = new Int32Array(128);
const dpCur = new Int32Array(128);

function editDistAtMost(a, b, max) {
    const al = a.length, bl = b.length;
    if (Math.abs(al - bl) > max) return max + 1;
    if (al >= dpPrev.length || bl >= dpPrev.length) return max + 1;
    for (let j = 0; j <= bl; j++) dpPrev[j] = j;
    for (let i = 1; i <= al; i++) {
        dpCur[0] = i;
        let best = i;
        const ca = a.charCodeAt(i - 1);
        for (let j = 1; j <= bl; j++) {
            const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
            let v = dpPrev[j - 1] + cost;
            if (dpPrev[j] + 1 < v) v = dpPrev[j] + 1;
            if (dpCur[j - 1] + 1 < v) v = dpCur[j - 1] + 1;
            dpCur[j] = v;
            if (v < best) best = v;
        }
        if (best > max) return max + 1;
        for (let j = 0; j <= bl; j++) dpPrev[j] = dpCur[j];
    }
    return dpPrev[bl];
}

function suggestWords(keyword, limit = 6) {
    // One word only. A phrase that found nothing is not a misspelling we can repair form by form,
    // and that case already has its own answer (the AI/semantic path in dg-fastify.js).
    if (!keyword || /\s/.test(keyword)) return [];
    const q = paliSkel(keyword);
    // Under three letters the skeleton matches half the corpus; Cyrillic input reduces to '' here
    // (paliSkel keeps only a-z), which is the right answer — the vocabulary is Pali.
    if (q.length < 3) return [];
    const { bySkel, skels } = loadVocab();
    // One edit is plenty on a short word: at ≤ 5 letters, distance 2 stops being "a typo of this"
    // and starts being "some other word of the same length".
    const maxDist = q.length <= 5 ? 1 : 2;
    const typed = foldText(keyword).toLowerCase();
    const found = [];
    for (const skel of skels) {
        const d = skel === q ? 0 : editDistAtMost(skel, q, maxDist);
        if (d > maxDist) continue;
        for (const form of bySkel.get(skel)) {
            // Never offer back what was typed: the exact search already reported zero for it, so
            // repeating it as a suggestion is noise (it can still differ from `typed` only by
            // diacritics — that one IS worth showing).
            if (foldText(form.word).toLowerCase() === typed && form.word.toLowerCase() === typed) continue;
            found.push({ word: form.word, df: form.df, dist: d });
        }
    }
    found.sort((a, b) => a.dist - b.dist || b.df - a.df);
    return found.slice(0, limit).map(f => ({ word: f.word, df: f.df }));
}

// "…AND (kind <> 'translation' OR lang IN (?,?))" for the requested languages, or nothing when
// every language was asked for. Without it the window query drags back all 34 translation
// languages per segment and throws away the ones nobody asked for.
function langFilterSql(wantedLangs) {
    if (!wantedLangs) return { sql: '', params: [] };
    const langs = [...wantedLangs];
    return {
        sql: `AND (kind <> 'translation' OR lang IN (${langs.map(() => '?').join(',')}))`,
        params: langs
    };
}

// 4 nikaya + 6 kn books — vinaya is an opt-in resource (via explicit scope), not part of default.
const DEFAULT_SCOPE_PREFIXES = ['dn', 'mn', 'sn', 'an', 'ud', 'snp', 'dhp', 'thag', 'thig', 'iti'];

// Разрешает scope-параметр в список "allowedPrefixes" — category-имена ('dhamma'/'khudakka'/…)
// или id-префиксы ('dn'/'an'/…) для матчинга через matchesScope(). Чистая функция от searchScope,
// без обращения к skeletonDB.
// "novariants" in the scope (?scope=default,novariants): the Mahāsaṅgīti text only, without the variant readings
// (owner 2026-10-31: a switch in settings, on = with variants by default). A scope token rather than a parameter of
// its own because the scope already reaches every layer: the workers, the caches, MCP and the apps' offline shim.
const NO_VARIANTS = 'novariants';
function wantsNoVariants(searchScope) {
    return String(searchScope || '').split(',').some(p => p.trim() === NO_VARIANTS);
}
function resolveAllowedPrefixes(searchScope) {
    if (wantsNoVariants(searchScope)) searchScope = String(searchScope).split(',').map(p => p.trim()).filter(p => p && p !== NO_VARIANTS).join(',');
    if (!searchScope || searchScope === 'default') return DEFAULT_SCOPE_PREFIXES;
    if (searchScope === 'all') return ['all'];
    const prefixes = [];
    for (const p of searchScope.split(',').map(s => s.trim())) {
        prefixes.push(...(p === 'default' ? DEFAULT_SCOPE_PREFIXES : [p]));
    }
    return prefixes;
}

// Тот же предикат, что раньше был инлайн в buildMatchSkeleton — сутта проходит под scope, если
// её category ИЛИ id-префикс совпадают с одним из allowedPrefixes.
function matchesScope(suttaMeta, suttaId, allowedPrefixes) {
    if (allowedPrefixes.includes('all')) return true;
    return allowedPrefixes.some(prefix => {
        if (suttaMeta.category === prefix) return true;
        if (suttaId === prefix) return true;
        // a prefix ending in a digit ("sn1", "mn1") must not take sn10-sn19 / mn100: only "." or "-" may follow it
        if (suttaId.startsWith(prefix)) return (/\d$/.test(prefix) ? /[.-]/ : /[0-9.-]/).test(suttaId.charAt(prefix.length));
        return false;
    });
}

// Разрешает (scope, baseDir) в конкретный список директорий — ОДИН раз за время жизни процесса
// на каждую уникальную пару (skeletonDB статична после старта, TTL не нужен). Работает только для
// деревьев, чья структура повторяет root'а (root/variant — dir_path один и тот же для обоих, см.
// getRootPath/getVariantPath), НЕ для translation/* (там между языком и nikoya есть ещё уровень
// переводчика — translation/en/sujato/sutta/an/…, dir_path туда напрямую не ложится). Для
// переводов используется отдельный, уже существующий и уже эффективный путь —
// findTranslationFilesForBatch/buildTranslationIndex (per-sutta файлы, группировка по dirname).
//
// Только "pli/ms/..." dir_path — НЕ весь skeletonDB. getRootPath/getVariantPath/classifyMatchSource
// (весь остальной код этого файла, не тронуто этой правкой) жёстко предполагают имя файла
// "{suttaId}_root-pli-ms.json"/"_variant-pli-ms.json" — верно почти всегда, но НЕ для не-палийских
// подкорпусов вроде Патна-Дхаммапады (dir_path "pra/pts/sutta/pdhp", файл "..._root-pra-pts.json").
// Раньше это было не видно — старый SC_ROOT-константа физически не покрывала ничего за пределами
// pli/ms, так что эти сутты просто НИКОГДА не участвовали в поиске. Теперь resolveScopeDirs строит
// директории из dir_path напрямую и БЕЗ этого фильтра дотянулся бы и туда — но с неверным
// (root_text/count) результатом, т.к. getRootPath там ищёт несуществующий "_root-pli-ms.json".
// Правильный фикс — обобщить getRootPath/getVariantPath/classifyMatchSource на другие суффиксы;
// это отдельная задача (потенциально несколько соглашений об именовании в корпусе), не в рамках
// текущего перф-фикса. Фильтр здесь сохраняет ТЕКУЩЕЕ (как у SC_ROOT/SC_VARIANT) покрытие —
// не хуже, чем было, без ложных "count: 0" на не-pli/ms текстах.
const scopeDirsCache = new Map();







// Phase 1: find every matching segment and group it per sutta. One indexed query replaces what
// used to be three mutually exclusive grep strategies (explicit file list / Cyrillic-only
// language dirs / Pali-first with a translation fallback). Those existed to keep grep away from
// directories where a match was impossible; an index has no such cost, so the branch is gone.
//
// One deliberate behaviour change comes with that. The old Pali-first branch stopped as soon as
// root/variant produced anything, so for a keyword that appears in Pali, suttas matching only in
// a translation were never found at all. Here every source is searched in the same pass, so
// those suttas now show up.
async function buildMatchSkeleton(keyword, searchScope, exactMatch, targetLangs, lb = 0, la = 0, restrictToIds = null) {
    // A bare web address (an iPhone "Share" of some site's page into Dhamma.Gift) is not a phrase of the canon:
    // nothing is found, instead of the regex error its "." and "?" used to give.
    if (/^\s*https?:\/\/\S+\s*$/i.test(String(keyword || ''))) return { searchResults: {}, empty: 'no-matches' };
    // One of several words too short for the trigram index: say so, as for a one-word query, not "nothing found".
    const multi = parseMultiTerm(keyword);
    if (multi && multi.terms.some(t => t.length < 3 && !REGEX_METACHARS.test(t))) return { searchResults: {}, empty: 'too-short' };
    const isFullScan = !restrictToIds || restrictToIds.length === 0;
    const allowedPrefixes = isFullScan ? resolveAllowedPrefixes(searchScope) : ['all'];
    const restrict = isFullScan ? null : new Set(restrictToIds);
    // targetLangs are language codes ("ru"), while a row carries the language of its file — the
    // "_other" suffix is a source directory, not a language, and never appears in texts.lang.
    const wantedLangs = targetLangs.includes('all')
        ? null
        : new Set(targetLangs.map(l => l.split('_')[0]));

    const searchResults = {};
    // Side index instead of scanning suttaRes.segments for each row: a common word matches
    // hundreds of segments in one sutta, and the linear find made that quadratic. It stays out
    // of searchResults because that object is serialised straight into the response.
    const segIndex = new Map();
    let anyMatch = false;
    const noVariants = wantsNoVariants(searchScope);

    const keepRow = row => !(noVariants && row.kind === 'variant') && !(row.kind === 'translation' && wantedLangs && !wantedLangs.has(row.lang));
    for (const row of sqlMatchRows(keyword, exactMatch, keepRow)) {
        if (noVariants && row.kind === 'variant') continue;
        const suttaMeta = skeletonDB[row.sutta_id];
        if (!suttaMeta) continue;
        if (restrict ? !restrict.has(row.sutta_id) : !matchesScope(suttaMeta, row.sutta_id, allowedPrefixes)) continue;
        if (row.kind === 'translation' && wantedLangs && !wantedLangs.has(row.lang)) continue;

        anyMatch = true;
        let suttaRes = searchResults[row.sutta_id];
        if (!suttaRes) {
            suttaRes = searchResults[row.sutta_id] = {
                sutta_id: row.sutta_id,
                category: suttaMeta.category,
                dir_path: suttaMeta.dir_path,
                titles: { root: suttaMeta.title || row.sutta_id },
                mr: suttaMeta.mr,
                count: 0,
                unique_words: [],
                segments: []
            };
        }
        const segKey = `${row.sutta_id}|${row.segment_id}`;
        let seg = segIndex.get(segKey);
        if (!seg) {
            seg = { segment: row.segment_id, root_text: '', variant: '', translations: {}, lb_context: [], la_context: [] };
            suttaRes.segments.push(seg);
            segIndex.set(segKey, seg);
        }
        if (row.kind === 'root') seg.root_text = row.txt;
        else if (row.kind === 'variant') seg.variant = seg.variant ? `${seg.variant} | ${row.txt}` : row.txt;   // the editions' heading lines after SC's own
        else seg.translations[`${row.lang}_${row.translator}`] = row.txt;
    }

    if (!anyMatch) return { searchResults: {}, empty: 'no-matches' };
    // How many of a text's matches are in its variant lines only: the page hides those with the variants (the eye in the
    // results, the same switch as the reader's; owner 2026-11-07, Trello YjPfhcp0), counts included.
    for (const id in searchResults) {
        searchResults[id].variant_segs = searchResults[id].segments
            .filter(seg => !seg.root_text && !Object.keys(seg.translations).length).length;
    }
    if (lb > 0 || la > 0) attachRootContext(searchResults, lb, la);
    return { searchResults };
}

// lb/la context: the root segments immediately around each match. `ord` is the segment's
// position inside its own file, so a window is a plain range on it — no line numbers, and no
// second pass over the corpus. Only root rows carry context, as before: variant and translation
// files are numbered independently and their neighbours are not the same passage.
function attachRootContext(searchResults, lb, la) {
    const suttaIds = Object.keys(searchResults);
    const rootRows = sqlRowsIn(
        'sutta_id, segment_id, ord, txt', 'texts', 'sutta_id', suttaIds, "AND kind = 'root'"
    );
    const bySutta = new Map();
    for (const row of rootRows) {
        let list = bySutta.get(row.sutta_id);
        if (!list) bySutta.set(row.sutta_id, list = []);
        list.push(row);
    }
    for (const list of bySutta.values()) list.sort((a, b) => a.ord - b.ord);

    for (const suttaId in searchResults) {
        const list = bySutta.get(suttaId);
        if (!list) continue;
        const indexBySegment = new Map(list.map((row, i) => [row.segment_id, i]));
        for (const seg of searchResults[suttaId].segments) {
            const at = indexBySegment.get(seg.segment);
            if (at === undefined) continue;
            if (!seg.root_text) seg.root_text = list[at].txt;
            for (let i = Math.max(0, at - lb); i < at; i++) {
                seg.lb_context.push({ segment: list[i].segment_id, root_text: list[i].txt, variant: '', translations: {} });
            }
            for (let i = at + 1; i <= Math.min(list.length - 1, at + la); i++) {
                seg.la_context.push({ segment: list[i].segment_id, root_text: list[i].txt, variant: '', translations: {} });
            }
        }
    }
}

// Sort suttas: category first (dhamma == the 4 nikayas — dn/mn/sn/an, see dblight.js — then
// khudakka, vinaya, abhi, other), then `mr` descending, then id.
//
// `mr` is `mtph` from the legacy site's textinfo.json — the NUMBER OF METAPHORS in the text. The
// "relevance/version rank" this comment used to claim was wrong, and it misled a reader once
// already. It is a display order for the search table, where a human sees every row and chooses
// with their eyes: it says nothing about relevance to the query, and the match count (`count`) is
// computed but deliberately NOT part of the sort. mr = 0 for 6940 of 7605 suttas (91%), so those
// sort after everything that has a count at all.
//
// Note for any caller that TRUNCATES the list instead of showing it whole: dukkha, scope=all
// finds 1489 suttas and the first 40 are all dhamma — Vinaya and Abhidhamma never arrive.
function sortSuttaResults(searchResults) {
    const categoryOrder = { dhamma: 1, khudakka: 2, vinaya: 3, abhi: 4, other: 5 };
    const sortedKeys = Object.keys(searchResults).sort((a, b) => {
        const oa = categoryOrder[searchResults[a].category] || 99;
        const ob = categoryOrder[searchResults[b].category] || 99;
        if (oa !== ob) return oa - ob;
        const mrA = searchResults[a].mr || 0;
        const mrB = searchResults[b].mr || 0;
        if (mrA !== mrB) return mrB - mrA;
        return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    });

    const sortedData = {};
    for (const key of sortedKeys) {
        searchResults[key].segments.sort((s1, s2) =>
            s1.segment.localeCompare(s2.segment, undefined, { numeric: true, sensitivity: 'base' })
        );
        sortedData[key] = searchResults[key];
    }
    return sortedData;
}

// Границы "слова" в отчёте по словам — что НЕ считается частью самого слова, и там регэксп
// должен остановиться. Раньше сюда пытались добавить типографские кавычки прямо в виде символов
// ("""''") — редактор/шрифт отрисовывает их похоже на изогнутые, но по кодпоинтам это ОКАЗАЛИСЬ
// дублирующиеся обычные ASCII " и ' — настоящие типографские кавычки (“ ” ‘ ’), которые реально
// встречаются в корпусе, никогда не были исключены. Результат: слово "прилипало" к соседней
// кавычке ("“‘dukkhaṁ" вместо "dukkhaṁ") и попадало в отчёт отдельной "грязной" строкой вместо
// того, чтобы схлопнуться со "чистым" вхождением того же слова. Явные \u-escape здесь намеренно —
// чтобы больше не наступить на ту же ловушку визуально неотличимых символов.
// Dashes too: "yadidaṁ—chandasampadā" is two words (MS writes them glued; owner 2026-11-07, Trello YjPfhcp0).
const WORD_BOUNDARY_CHARS = '\\s,.:;!?"\'\\u201C\\u201D\\u2018\\u2019\\u00AB\\u00BB()\\[\\]{}\\u2013\\u2014';

// A user's \b, as grep users type it to search from the start of a word ("\bnand": nanda, not ānanda). JavaScript's
// \b knows only ASCII letters, so ā, ṁ, ñ… count as boundaries and "\bnand" found ānando (dg-node#27). Rewritten to
// "the char before, or the char after, is a word separator or the edge" — the same separators the Words column cuts
// words at. Inside a [class] \b means backspace and is left alone.
const UNICODE_WORD_BOUNDARY = `(?:(?<![^${WORD_BOUNDARY_CHARS}])|(?![^${WORD_BOUNDARY_CHARS}]))`;
// For the Words column only: a regex keyword's * and + made lazy, so "kacch.*a" takes the word
// it is in ("kacchapa"), not everything up to the last "a" in the segment - with our variant
// readings joined by " | " that was screens of text shown as one "word" (Sippa, 2026-10-29).
// Which segments match is decided by matchRegex, untouched.
function lazyQuantifiers(pattern) {
    const p = String(pattern || '');
    let out = '';
    let inClass = false;
    for (let i = 0; i < p.length; i++) {
        const ch = p[i];
        if (ch === '\\') { out += ch + (p[i + 1] || ''); i++; continue; }
        out += ch;
        if (inClass) { if (ch === ']') inClass = false; continue; }
        if (ch === '[') inClass = true;
        else if ((ch === '*' || ch === '+') && p[i + 1] !== '?' && p[i + 1] !== '+') out += '?';
    }
    return out;
}

function unicodeWordBoundary(pattern) {
    const p = String(pattern || '');
    if (p.indexOf('\\b') === -1) return p;
    let out = '';
    let inClass = false;
    for (let i = 0; i < p.length; i++) {
        const ch = p[i];
        if (ch === '\\') {
            if (p[i + 1] === 'b' && !inClass) out += UNICODE_WORD_BOUNDARY;
            else out += ch + (p[i + 1] || '');
            i++;
            continue;
        }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        out += ch;
    }
    return out;
}

// One place deciding how a keyword is turned into matchers, because three call sites need the
// identical rule and any drift between them shows up as the Words column changing under the
// reader as the phased answer fills in. A regex keyword is matched against the raw text exactly
// as grep -E was; anything else is matched against folded text, so a query typed without
// diacritics still finds the real form.
// "a" -> "[aàáâãäåāăą…]": every Latin/Cyrillic letter foldChar turns into ch, for matching folded input against raw text.
let foldVariants = null;
function foldVariantsClass(ch) {
    if (!foldVariants) {
        foldVariants = new Map();
        for (const [from, to] of [[0xC0, 0x24F], [0x1E00, 0x1EFF], [0x401, 0x401], [0x451, 0x451]]) {
            for (let c = from; c <= to; c++) {
                const raw = String.fromCharCode(c), f = foldChar(raw);
                if (f !== raw.toLowerCase() && f.length === 1) foldVariants.set(f, (foldVariants.get(f) || '') + raw);
            }
        }
    }
    const v = foldVariants.get(ch);
    return v ? `[${escapeRegExp(ch)}${v}]` : escapeRegExp(ch);
}

function keywordMatchers(keyword) {
    const multi = parseMultiTerm(keyword);
    const parts = multi ? multi.terms : [keyword];
    const isRegexQuery = parts.some(t => REGEX_METACHARS.test(t));
    // A plain word beside a regex one ("nibbana & dukkh.*") is matched against the raw text with it, so each of its
    // letters takes every accented form that folds to it: "nibbana" still finds "nibbāna", as it does on its own.
    const plain = t => (isRegexQuery ? [...foldText(t)].map(foldVariantsClass).join(PUNCT_GAP) : punctTolerantPattern(foldText(t)));
    const pattern = parts.map(t => (REGEX_METACHARS.test(t) ? unicodeWordBoundary(t) : plain(t))).join('|');
    const wordPattern = parts.map(t => (REGEX_METACHARS.test(t) ? lazyQuantifiers(unicodeWordBoundary(t)) : plain(t))).join('|');
    return {
        prepare: isRegexQuery ? (text => text) : foldText,
        matchRegex: new RegExp(pattern, 'gi'),
        wordRegex: new RegExp(`[^${WORD_BOUNDARY_CHARS}]*(?:${wordPattern})[^${WORD_BOUNDARY_CHARS}]*`, 'gi'),
    };
}

// The Pali a Words column reads (owner 2026-11-07, Trello YjPfhcp0: "half-cut words, dashes"). A variant line is
// "ms words → reading (editions); reading (editions) | …": only the readings count, without the edition labels, the
// notes ("(pts note)", "(cck note)"), "pe → spelled out in full" or "+". PTS's hyphens are joined (chanda-rāgo is
// chandarāgo, the form MS has); a stub left with a dash at its edge is skipped in forEachWordForm.
function wordFormsText(text, isVariant) {
    if (!text) return '';
    let t = String(text);
    if (isVariant) {
        t = t.split(' | ').map(piece => {
            if (/\([^)]*\bnote\)|spelled out in full/i.test(piece)) return '';
            const at = piece.indexOf('→');
            return (at === -1 ? piece : piece.slice(at + 1)).replace(/\([^)]*\)/g, ' ').replace(/^\s*\+\s*$/, '');
        }).filter(x => x.trim()).join(' | ');
    }
    return t.replace(/([\p{L}\p{M}])-+(?=\p{L})/gu, '$1');
}

// Calls back with every whole word containing the keyword, sliced out of the ORIGINAL text —
// offsets come from the folded copy, which foldText keeps the same length for exactly this.
function forEachWordForm(text, m, onWord) {
    if (!text) return;
    // Never across " | ": a segment's variant readings of different words are joined with it, and a
    // regex keyword like dukkh.*samud took kilobytes between two of them as one "form".
    for (const piece of text.split(' | ')) {
        const haystack = m.prepare(piece);
        m.wordRegex.lastIndex = 0;
        let hit;
        while ((hit = m.wordRegex.exec(haystack)) !== null) {
            if (hit[0].length === 0) { m.wordRegex.lastIndex++; continue; }
            // ponytail: a span this long is a passage, not a form (dukkh.*samud across the four truths
            // written out in mn10's variant: 4 KB); skipped in Words, the segment still matches.
            if (hit[0].length > 200) continue;
            const word = piece.slice(hit.index, hit.index + hit[0].length).toLowerCase();
            if (/^[-–—…+]|[-–—…+]$/.test(word)) continue;   // a stub: "chanda-", "-chando", "rūpacchando--"
            onWord(word);
        }
    }
}

// A query is a Pali search when it matches root or variant text anywhere in the result set:
// then translation words stay out of the word reports. Translation-only searches keep them.
function searchResultsHavePaliMatch(searchResults, keyword) {
    const m = keywordMatchers(keyword);
    for (const suttaId in searchResults) {
        for (const seg of searchResults[suttaId].segments) {
            for (const text of [seg.root_text, seg.variant]) {
                if (text && m.prepare(text).match(m.matchRegex)) return true;
            }
        }
    }
    return false;
}

// Word report built directly from phase-1's raw grep matches — no file reads at all. Mirrors
// legacy new/words.sh's grepForWords (its own dedicated grep, fully independent of the
// quotes/citations report), just reusing the text buildMatchSkeleton already parsed instead of
// grepping a second time. Keeps one preferred-translator match per (sutta, lang) so repeat
// translations of the same text don't inflate word counts — same intent as
// filterPreferredTranslators, but decided by translation key only (no file reads needed).
function buildWordReportFast(searchResults, keyword, paliSearch) {
    const m = keywordMatchers(keyword);
    const isPali = paliSearch !== undefined ? paliSearch : searchResultsHavePaliMatch(searchResults, keyword);
    const words = {};

    const inText = new Set();
    const addWordsFromText = (text, suttaId, segmentId, isVariant) => {
        forEachWordForm(text, m, word => {
            if (!isVariant) inText.add(word);
            if (!words[word]) words[word] = { textIds: new Set(), matchCount: 0, links: new Map() };
            words[word].textIds.add(suttaId);
            words[word].matchCount += 1;
            if (!words[word].links.has(suttaId)) words[word].links.set(suttaId, segmentId);
        });
    };

    for (const suttaId in searchResults) {
        const suttaRes = searchResults[suttaId];
        for (const seg of suttaRes.segments) {
            addWordsFromText(wordFormsText(seg.root_text), suttaId, seg.segment);
            addWordsFromText(wordFormsText(seg.variant, true), suttaId, seg.segment, true);
            if (!isPali) {
                const byLang = {};
                for (const transKey of Object.keys(seg.translations)) {
                    const lang = transKey.split('_')[0];
                    (byLang[lang] = byLang[lang] || []).push(transKey);
                }
                for (const [lang, keys] of Object.entries(byLang)) {
                    const priorities = TRANSLATOR_PRIORITY[lang];
                    let chosen = priorities && priorities.find(p => keys.includes(p));
                    if (!chosen && lang === 'en') chosen = keys.find(k => k !== 'en_sujato' && k !== 'en_bodhi') || keys.find(k => k === 'en_sujato');
                    if (!chosen) chosen = keys[0];
                    addWordsFromText(seg.translations[chosen], suttaId, seg.segment);
                }
            }
        }
    }

    return finalizeWordReport(words).map(w => (inText.has(w.word) ? w : Object.assign(w, { variant: true })));
}

// "Variants for {keyword}" (легаси new/words.sh, секция под отчётом по словам) — список
// сегментов, где keyword встречается в ВАРИАНТНОМ (не root) чтении, по ВСЕМУ корпусу, независимо
// от scope текущего поиска (по запросу пользователя — вариант можно искать везде). Важно: текст
// сегмента (со стрелкой "→", "(mr)"/"(?)" и т.п.) — это НЕ наша разметка и не diff, который мы
// вычисляем — это редакторская нотация SuttaCentral, УЖЕ буквально хранящаяся в самом
// variant-файле как есть (проверено на живых данных: tha-ap407 → "Macchakacchapasañchannā →
// macchakacchapasampannā (?)"). Мы просто находим нужные сегменты и отдаём их текст без изменений.
//
// The widened pass is now the same indexed query filtered to variant rows, so the whole
// caching apparatus this function used to need (a second grep of the variant tree, plus a TTL
// cache to stop the phased client from repeating it) is gone.
// Only the suttas of the search's scope (Ultra's review 2026-11-01: scope=dn gave 8721 variant lines from sn, mn, an...).
async function findVariantSegments(keyword, exactMatch, searchScope) {
    const allowedPrefixes = resolveAllowedPrefixes(searchScope);
    const segments = sqlMatchRows(keyword, exactMatch)
        .filter(row => row.kind === 'variant' && skeletonDB[row.sutta_id] && matchesScope(skeletonDB[row.sutta_id], row.sutta_id, allowedPrefixes))
        .map(row => ({ sutta_id: row.sutta_id, segment: row.segment_id, text: row.txt }));
    segments.sort((a, b) => a.sutta_id.localeCompare(b.sutta_id, undefined, { numeric: true })
        || a.segment.localeCompare(b.segment, undefined, { numeric: true }));
    return segments;
}

// Fast (zero file-read) response: skeleton sutta list + full word report, straight off phase-1's
// grep. metadata.partial=true tells the client segments/translations are stubs pending
// /search/enrich — wordReport, however, is already complete and final.
// Every sutta's translator roster and its title in each translation, for ?fast=1: the titles used to come only with
// /search/enrich, a second round trip before a result row could show its title (PageSpeed: the title is the LCP).
// The same three lookups enrichSuttaBatch makes per result, once for the whole corpus (~45k rows, about 2 s), built
// right after the start (dg-fastify.js listen); the database is read-only and replaced only with a restart.
let titleIndex = null;
function suttaTitleIndex() {
    if (titleIndex) return titleIndex;
    const roster = new Map(), titleSeg = new Map(), titles = new Map();
    for (const row of searchDb.prepare("SELECT DISTINCT sutta_id, lang, translator, source FROM texts WHERE kind = 'translation' AND translator <> 'ai'").all()) {
        let list = roster.get(row.sutta_id);
        if (!list) roster.set(row.sutta_id, list = []);
        list.push(row);
    }
    for (const row of searchDb.prepare("SELECT sutta_id, segment_id, ord FROM texts WHERE kind = 'root' AND (segment_id GLOB '*:0' OR segment_id GLOB '*:0.*')").all()) {
        const prev = titleSeg.get(row.sutta_id);
        if (!prev || row.ord > prev.ord) titleSeg.set(row.sutta_id, row);
    }
    // by segment id, as enrichSuttaBatch reads them
    const bySegment = new Map();
    for (const row of sqlRowsIn('segment_id, lang, translator, txt', 'texts', 'segment_id',
        [...new Set([...titleSeg.values()].map(r => r.segment_id))], "AND kind = 'translation'")) {
        let list = bySegment.get(row.segment_id);
        if (!list) bySegment.set(row.segment_id, list = []);
        list.push(row);
    }
    for (const [suttaId, seg] of titleSeg) if (bySegment.has(seg.segment_id)) titles.set(suttaId, bySegment.get(seg.segment_id));
    return (titleIndex = { roster, titles });
}
// titles[lang_translator] exactly as enrichSuttaBatch fills them: the preferred translator per language, "(o)" marked
function addTranslatedTitles(searchResults, wantedLangs) {
    const { roster, titles } = suttaTitleIndex();
    for (const [suttaId, res] of Object.entries(searchResults)) {
        const rows = titles.get(suttaId);
        if (!rows) continue;
        let chosen;
        const list = roster.get(suttaId);
        if (list) {
            const offer = {};
            for (const row of list) {
                if (wantedLangs && !wantedLangs.has(row.lang)) continue;
                offer[`${row.lang}_${row.translator}`] = row.source === 'dgmain' ? path.join(DG_OFFLINE, row.lang, 'x.json') : '';
            }
            if (Object.keys(offer).length) chosen = new Set(Object.keys(filterPreferredTranslators(offer)));
        }
        for (const row of rows) {
            if (wantedLangs && !wantedLangs.has(row.lang)) continue;
            const key = `${row.lang}_${row.translator}`;
            if (!chosen || chosen.has(key)) res.titles[key] = row.translator === 'o' ? `${row.txt} (o)` : row.txt;
        }
    }
}

async function buildFastResponse(keyword, searchScope, exactMatch, targetLangs, lb = 0, la = 0) {
    const { searchResults, empty } = await buildMatchSkeleton(keyword, searchScope, exactMatch, targetLangs, lb, la);
    const suttaIds = Object.keys(searchResults);

    if (empty || suttaIds.length === 0) {
        return {
            metadata: { query: keyword, scope: searchScope || 'default', resolvedPrefixes: resolveAllowedPrefixes(searchScope), langs: targetLangs, totalFiles: 0, totalMatches: 0, hasVariantMatch: false, partial: true, ...(empty === 'too-short' && { tooShort: true }) },
            data: {},
            wordReport: [],
            variantSegments: []
        };
    }

    let totalMatches = 0;
    for (const id of suttaIds) {
        searchResults[id].count = searchResults[id].segments.length; // approximate — exact count arrives with enrichment
        totalMatches += searchResults[id].count;
    }
    const variantSegments = wantsNoVariants(searchScope) ? [] : await findVariantSegments(keyword, exactMatch, searchScope);
    addTranslatedTitles(searchResults, targetLangs.includes('all') ? null : new Set(targetLangs.map(l => l.split('_')[0])));

    const paliSearch = searchResultsHavePaliMatch(searchResults, keyword);
    const wordReport = buildWordReportFast(searchResults, keyword, paliSearch);
    const sortedData = sortSuttaResults(searchResults);

    return {
        metadata: {
            query: keyword, scope: searchScope || 'default', resolvedPrefixes: resolveAllowedPrefixes(searchScope), langs: targetLangs,
            totalFiles: suttaIds.length, totalMatches, hasVariantMatch: variantSegments.length > 0, partial: true
        },
        data: sortedData,
        wordReport,
        variantSegments
    };
}

// Легаси (C:\soft\dg\new\functions.sh) не передаёт grep'у списки файлов вообще — оно грепает
// маленький фиксированный набор ДИРЕКТОРИЙ рекурсивно (-r), и alternation по id сам отфильтровывает
// нужное. Наша первая версия батчинга передавала явные пути файлов (по одному на сутту) — при
// частом слове (785 сутт) это либо превышает лимит длины командной строки Windows (ENAMETOOLONG),
// либо (после чанкинга по файлам) даёт кучу мелких chunk'ов и всё равно медленно (~3 минуты на
// q=dukkha). Директории вместо файлов — тот же трюк, что у легаси: список аргументов больше не
// растёт с числом сутт, растёт только id-alternation (которую тоже чанкуем на случай очень
// большого корпуса, но это на порядки более редкий случай).
const GREP_ID_BUDGET = 12000; // символов на -e id-паттерны в одном вызове
// Per-call stdout ceiling for the segment greps. Not a hard limit on what can be fetched: on
// overflow grepSegmentsWithContextRecursive splits the chunk and retries (see there).
const GREP_MAX_BUFFER = 1024 * 1024 * 20;
// Whole-command-line budget, ids AND directories together. Windows hard-fails the spawn at 32767
// characters; staying well under it leaves room for quoting overhead we do not model exactly.
const GREP_CMDLINE_BUDGET = 24000;





// Phase 2: fill in what the match rows alone cannot carry — the variant and translation readings
// of a segment that matched somewhere else, the sutta's title in each language, the exact match
// count and the distinct word forms.
//
// This is where the grep implementation spent its time: four batched grep passes plus a
// directory walk per language, ~41 of the 42 seconds a `dukkha` search used to cost. Here it is
// three indexed queries — the translator roster of the matched suttas, their title segments, and
// the text of the result window (matches plus their lb/la context plus titles). A segment id
// already names its own sutta ("sn35.240:1.6"), so that window is one `segment_id IN (...)`.
async function enrichSuttaBatch(searchResults, suttaIds, targetLangs, keyword, searchScope, lb = 0, la = 0, paliSearch) {
    const isPali = paliSearch !== undefined ? paliSearch : searchResultsHavePaliMatch(searchResults, keyword);
    const noVariants = wantsNoVariants(searchScope);
    // A regex keyword is matched against the raw text exactly as grep -E did. A plain keyword is
    // matched against folded text, so that a query typed without diacritics ("kacchapanam") still
    // counts the real form ("kacchapānaṁ") — the same folding the index itself applies.
    const m = keywordMatchers(keyword);
    const { prepare, matchRegex } = m;

    let globalTotalMatches = 0;
    let globalHasVariants = false;

    const presentIds = suttaIds.filter(id => searchResults[id]);
    if (presentIds.length === 0) return { globalTotalMatches, globalHasVariants };

    const wantedLangs = targetLangs.includes('all')
        ? null
        : new Set(targetLangs.map(l => l.split('_')[0]));

    // 1. Which translators to show, per sutta. filterPreferredTranslators reads its values as
    // file paths to recognise a DG-main translation; `source` is that same signal, so it is
    // handed a path shaped like the one it expects.
    const rosterBySutta = new Map();
    for (const row of sqlRowsIn('DISTINCT sutta_id, lang, translator, source', 'texts', 'sutta_id',
        presentIds, "AND kind = 'translation' AND translator <> 'ai'")) {
        if (wantedLangs && !wantedLangs.has(row.lang)) continue;
        let roster = rosterBySutta.get(row.sutta_id);
        if (!roster) rosterBySutta.set(row.sutta_id, roster = {});
        roster[`${row.lang}_${row.translator}`] =
            row.source === 'dgmain' ? path.join(DG_OFFLINE, row.lang, 'x.json') : '';
    }
    const chosenBySutta = new Map();
    for (const [suttaId, roster] of rosterBySutta) {
        chosenBySutta.set(suttaId, new Set(Object.keys(filterPreferredTranslators(roster))));
    }

    // 2. Title segment: bilara stacks canon/book/vagga names in the `:0.N` front matter before
    // the sutta's own title, so the last of them is the one worth showing — same rule the grep
    // path used, expressed as "highest ord among the front-matter segments".
    const titleIdBySutta = new Map();
    for (const row of sqlRowsIn('sutta_id, segment_id, ord', 'texts', 'sutta_id', presentIds,
        "AND kind = 'root' AND (segment_id GLOB '*:0' OR segment_id GLOB '*:0.*')")) {
        const prev = titleIdBySutta.get(row.sutta_id);
        if (!prev || row.ord > prev.ord) titleIdBySutta.set(row.sutta_id, row);
    }

    // 3. Every text row of the result window, in one lookup.
    const windowIds = new Set();
    for (const suttaId of presentIds) {
        for (const seg of searchResults[suttaId].segments) {
            windowIds.add(seg.segment);
            seg.lb_context.forEach(c => windowIds.add(c.segment));
            seg.la_context.forEach(c => windowIds.add(c.segment));
        }
        const title = titleIdBySutta.get(suttaId);
        if (title) windowIds.add(title.segment_id);
    }
    // Keyword rows for the counting below, keyed by SEGMENT id — the same key the result window uses.
    const keywordRowsBySegment = new Map();
    for (const row of sqlKeywordRows(keyword)) {
        if (row.kind === 'translation' && wantedLangs && !wantedLangs.has(row.lang)) continue;
        if (noVariants && row.kind === 'variant') continue; // variants off: the hidden lines count no matches, give no words
        let list = keywordRowsBySegment.get(row.segment_id);
        if (!list) keywordRowsBySegment.set(row.segment_id, list = []);
        list.push(row);
    }

    const langFilter = langFilterSql(wantedLangs);
    const bySegment = new Map();
    for (const row of sqlRowsIn('sutta_id, segment_id, kind, lang, translator, txt', 'texts',
        'segment_id', [...windowIds], langFilter.sql, langFilter.params)) {
        let list = bySegment.get(row.segment_id);
        if (!list) bySegment.set(row.segment_id, list = []);
        list.push(row);
    }

    for (const suttaId of presentIds) {
        const suttaRes = searchResults[suttaId];
        const chosen = chosenBySutta.get(suttaId);

        const fill = (segObj) => {
            segObj.translations = segObj.translations || {};
            for (const row of bySegment.get(segObj.segment) || []) {
                if (row.kind === 'root') { if (!segObj.root_text) segObj.root_text = row.txt; }
                else if (row.kind === 'variant') {   // a found heading line (headingRows) stays, after SC's own
                    if (!noVariants) segObj.variant = segObj.variant && !segObj.variant.startsWith(row.txt) ? `${row.txt} | ${segObj.variant}` : segObj.variant || row.txt;
                }
                else {
                    const key = `${row.lang}_${row.translator}`;
                    if (!chosen || chosen.has(key)) segObj.translations[key] = row.txt;
                }
            }
        };

        const title = titleIdBySutta.get(suttaId);
        if (title) {
            for (const row of bySegment.get(title.segment_id) || []) {
                if (row.kind === 'root') suttaRes.titles.root = row.txt;
                else if (row.kind === 'translation') {
                    const key = `${row.lang}_${row.translator}`;
                    // "o" (translators.json) is DG's own literal from-Pali translator — legacy
                    // prod's static textinfo.js baked a "(o)" suffix onto every title sourced from
                    // it, so a searcher could spot a literal/from-Pali title at a glance (owner:
                    // "если есть перевод (o) ... получали эту отметку"). Strict equality, not a
                    // substring check: compound keys like "sv+edited+o" are a DIFFERENT translator.
                    if (!chosen || chosen.has(key)) {
                        suttaRes.titles[key] = row.translator === 'o' ? `${row.txt} (o)` : row.txt;
                    }
                }
            }
        }

        const uniqueWords = new Set(), textWords = new Set();
        let matchCount = 0, variantCount = 0;
        const collect = (text, kind) => {
            const isVariant = kind === 'variant';
            if (!text) return;
            const haystack = prepare(text);
            const found = haystack.match(matchRegex);
            if (found) {
                matchCount += found.length;
                if (isVariant) { globalHasVariants = true; variantCount += found.length; }
            }
            if (kind !== 'original' && (!isPali || kind === 'root' || isVariant)) {
                forEachWordForm(kind === 'root' || isVariant ? wordFormsText(text, isVariant) : text, m, word => {
                    uniqueWords.add(word);
                    if (!isVariant) textWords.add(word);
                });
            }
        };

        for (const seg of suttaRes.segments) {
            fill(seg);
            seg.lb_context.forEach(fill);
            seg.la_context.forEach(fill);
        }

        // Counting runs over the rows the index returned, not over the whole window that was just
        // filled for display: a row the index did not return cannot contain the keyword, so
        // searching it is wasted work. Measured on `dukkha`: 9211 rows scanned instead of 27307,
        // 336ms instead of 914ms, with byte-identical counts. It has to read the UNFILTERED
        // keyword rows — in exact mode `Ct` deliberately counts occurrences without a word
        // boundary, and those live in rows the whole-word filter drops.
        // No filtering by the chosen translators here: buildMatchSkeleton puts the text of EVERY
        // translator that matched into the segment, not just the preferred one, so a hit in a
        // non-preferred translation is displayed and has always been counted. Rows from chosen
        // translators that do not contain the keyword contribute nothing either way.
        for (const seg of suttaRes.segments) {
            for (const row of keywordRowsBySegment.get(seg.segment) || []) {
                collect(row.via || row.txt, row.via ? 'original' : row.kind);
            }
        }

        suttaRes.count = matchCount;
        // the part of it in the variant lines: with the variants off the page shows count - variant_count (owner
        // 2026-11-08: \bjātipi - one in the text, the column said 2 or 3)
        suttaRes.variant_count = variantCount;
        // totalMatches counts SEGMENTS, not occurrences, so the header ("N texts, M matches")
        // agrees with what a reader can count in the table and does not jump between the ?fast=1
        // answer and this one. suttaRes.count keeps the finer occurrence count for its own column.
        globalTotalMatches += suttaRes.segments.length;
        suttaRes.unique_words = Array.from(uniqueWords);
        suttaRes.variant_words = suttaRes.unique_words.filter(w => !textWords.has(w));   // hidden with the variants
    }

    return { globalTotalMatches, globalHasVariants };
}

// Composition of the phases above — the default (no-flag) /search path.
async function buildSearchResponse(keyword, searchScope, exactMatch, targetLangs, lb = 0, la = 0) {
    const { searchResults, empty } = await buildMatchSkeleton(keyword, searchScope, exactMatch, targetLangs, lb, la);

    if (empty === 'no-targets') {
        return { metadata: { query: keyword, totalFiles: 0, totalMatches: 0, hasVariantMatch: false }, data: {}, variantSegments: [] };
    }
    const suttaIds = Object.keys(searchResults);
    if (empty === 'no-matches' || suttaIds.length === 0) {
        return { metadata: { query: keyword, langs: targetLangs, totalFiles: 0, totalMatches: 0, hasVariantMatch: false, ...(empty === 'too-short' && { tooShort: true }) }, data: {}, variantSegments: [] };
    }

    // the same word report as ?fast=1, from the matched rows before enrichment adds the preferred translator's
    // non-matching text: buildWordReport read the Pali only (empty for a translation word) and counted a form inside
    // longer ones ("kacchapa" in "kacchapassa")
    const paliSearch = searchResultsHavePaliMatch(searchResults, keyword);
    const wordReport = buildWordReportFast(searchResults, keyword, paliSearch);
    const { globalTotalMatches } = await enrichSuttaBatch(searchResults, suttaIds, targetLangs, keyword, searchScope, lb, la, paliSearch);
    const sortedData = sortSuttaResults(searchResults);
    const variantSegments = wantsNoVariants(searchScope) ? [] : await findVariantSegments(keyword, exactMatch, searchScope);

    return {
        metadata: {
            query: keyword,
            scope: searchScope || 'default',
            resolvedPrefixes: resolveAllowedPrefixes(searchScope),
            langs: targetLangs,
            lb, la, exactMatch,
            totalFiles: Object.keys(sortedData).length,
            totalMatches: globalTotalMatches,
            hasVariantMatch: variantSegments.length > 0
        },
        data: sortedData,
        wordReport,
        variantSegments
    };
}

// SQL replacement for findTranslationFiles(): the roster of candidate translators for one sutta
// comes from the table instead of walking three directory trees per sutta. The SELECTION rule is
// unchanged — the same filterPreferredTranslators/TRANSLATOR_PRIORITY logic decides who is shown,
// and it inspects its values as file paths to spot a DG-main translation, so `source` is handed
// to it shaped like the path it expects.
// A bare "?translators=ru_o,ru_sv" (no ?langs=/?lang=/?mode=) already names its languages — in
// the keys themselves. Callers use this instead of their generic "ru,en" fallback, so an explicit
// translator list doesn't drag an unasked-for language's default translation into the answer.
function translatorLangsFallback(translators) {
    if (!translators) return null;
    const langs = [...new Set(String(translators).split(',')
        .map(key => key.trim().split('_')[0]).filter(Boolean))];
    return langs.length ? langs : null;
}

function translatorsForSutta(suttaId, targetLangs, explicitTranslators) {
    const rows = searchDb.prepare(
        `SELECT DISTINCT lang, translator, source FROM ${allTexts()} WHERE sutta_id = ? AND kind = 'translation'`
    ).all(suttaId);
    const wanted = (!targetLangs || targetLangs.includes('all'))
        ? null
        : new Set(targetLangs.map(l => l.split('_')[0]));

    // "ai" (offline-data/dhammagift/ai/) is a working AI-assisted draft meant only for
    // /assets/lbl.html's line-by-line tool, and that tool reads those files straight off disk
    // (/assets/texts/ai/..._translation-ru-ai.json, see public/overrides/lbl.html) — never
    // through this API. So it is out of the roster outright: neither auto-picked NOR reachable
    // by an explicit ?translators=ru_ai (owner: "AI перевод нельзя показывать, нигде, это
    // только для lbl"). Same exclusion the TOC badges and search matching already apply.
    const roster = {};
    for (const row of rows) {
        if (wanted && !wanted.has(row.lang)) continue;
        if (row.translator === 'ai') continue;
        roster[`${row.lang}_${row.translator}`] =
            row.source === 'dgmain' ? path.join(DG_OFFLINE, row.lang, 'x.json') : '';
    }

    if (explicitTranslators && explicitTranslators.length) {
        const picked = explicitTranslators.filter(key => key in roster);
        // Languages the caller did NOT name keep their normal priority pick, so ?translators=
        // can narrow ONE language without silently dropping the others. issue #6: the reader's
        // popover picks translators per language (one row at a time) while several languages are
        // on screen — before this, choosing a Russian translator in a ru+en set answered with
        // Russian alone, because an explicit list used to be the ENTIRE answer.
        const named = new Set(picked.map(key => key.split('_')[0]));
        const rest = {};
        for (const key of Object.keys(roster)) if (!named.has(key.split('_')[0])) rest[key] = roster[key];
        return new Set(picked.concat(Object.keys(filterPreferredTranslators(rest))));
    }
    return new Set(Object.keys(filterPreferredTranslators(roster)));
}

// Everything stored for one sutta, fetched once. Split out from the assembly below for the same
// reason as before: /api/text/:suttaId can build the answer twice (once for the requested
// language, once for the en fallback) and only the translator choice differs between them.
async function getSuttaBaseData(suttaId) {
    const suttaMeta = skeletonDB[suttaId];
    if (!suttaMeta) return null;
    const rows = searchDb.prepare(
        `SELECT segment_id, ord, kind, lang, translator, txt FROM ${allTexts()} WHERE sutta_id = ?`
    ).all(suttaId);
    const htmlBySegment = new Map(searchDb.prepare(
        'SELECT segment_id, txt FROM html WHERE sutta_id = ?'
    ).all(suttaId).map(row => [row.segment_id, row.txt]));
    return { suttaMeta, rows, htmlBySegment };
}

async function buildTextDataFromBase(base, suttaId, targetLangs, explicitTranslators) {
    const { suttaMeta, rows, htmlBySegment } = base;
    const chosen = translatorsForSutta(suttaId, targetLangs, explicitTranslators);

    // Segments come from the root text and keep its order (`ord`), exactly as iterating the root
    // JSON's keys used to — a translation segment with no root counterpart is not a segment.
    const bySegment = new Map();
    const rootOrder = [];
    for (const row of rows) {
        let seg = bySegment.get(row.segment_id);
        if (!seg) {
            seg = { segment: row.segment_id, root_text: '', variant: '', html: '', translations: {} };
            bySegment.set(row.segment_id, seg);
        }
        if (row.kind === 'root') {
            seg.root_text = row.txt;
            rootOrder.push(row);
        } else if (row.kind === 'variant') {
            seg.variant = row.txt;
        } else {
            const key = `${row.lang}_${row.translator}`;
            if (chosen.has(key)) seg.translations[key] = row.txt;
        }
    }
    rootOrder.sort((a, b) => a.ord - b.ord);

    const segments = rootOrder.map(row => {
        const seg = bySegment.get(row.segment_id);
        seg.html = htmlBySegment.get(row.segment_id) || '';
        return seg;
    });

    return {
        sutta_id: suttaId,
        category: suttaMeta.category,
        dir_path: suttaMeta.dir_path,
        title: suttaMeta.title,
        mr: suttaMeta.mr,
        segments
    };
}

// Полный текст одной сутты (все сегменты, не только совпадения) — для ридера.
// Переиспользует те же хелперы, что и поиск, просто без grep-фильтра.
async function getFullTextData(suttaId, targetLangs, explicitTranslators) {
    const base = await getSuttaBaseData(suttaId);
    if (!base) return null;
    return buildTextDataFromBase(base, suttaId, targetLangs, explicitTranslators);
}

// Previous/next sutta in corpus order, honouring the search scope. Lives here rather than in the
// route because the app needs the same answer and the walk depends on skeletonDB's key order,
// which is this module's own state — reproducing it outside would be a second implementation of
// the one thing that must not drift: what "the next sutta" means.
// an1.9 / dhp5 have no text of their own: they sit inside a range (an1.1-10, dhp1-20). The range that
// covers the id, or null: first with the chapter number ("an1.9" -> "an1.1-10"), then without it
// ("dhp5" -> "dhp1-20"). Used by the /:slug redirect and the 404 of /api/text, here and offline.
function findRangeContaining(id) {
    const withChapter = id.match(/^([a-z-]+)(\d+)\.(\d+)$/);
    const flat = id.match(/^([a-z-]+)(\d+)$/);
    let book, chapter, num;
    if (withChapter) {
        book = withChapter[1]; chapter = withChapter[2]; num = parseInt(withChapter[3], 10);
    } else if (flat) {
        book = flat[1]; chapter = null; num = parseInt(flat[2], 10);
    } else {
        return null;
    }
    const rangeRe = chapter
        ? new RegExp('^' + book + chapter + '\\.(\\d+)-(\\d+)$')
        : new RegExp('^' + book + '(\\d+)-(\\d+)$');
    for (const key of Object.keys(skeletonDB)) {
        const m = key.match(rangeRe);
        if (!m) continue;
        if (num >= parseInt(m[1], 10) && num <= parseInt(m[2], 10)) return key;
    }
    return null;
}

// /dn22:2.2/kacchapa — a text with the word to find as the last path part, the same as
// /dn22:2.2?s=kacchapa. Only for a real text (or one inside a range); any other two-part path
// ("/ru/dn22", "/dict/dukkha") goes on to the not-found handler that owns it.

// The database lists the books alphabetically (dn34 -> iti1, an -> dhp, nothing after ud8.10), so
// they are put in canon order once; texts within a book keep the database order. A book not named
// here (Vinaya, Abhidhamma) keeps its place after them.
const CANON_BOOK_ORDER = ['dn', 'mn', 'sn', 'an', 'kp', 'dhp', 'ud', 'iti', 'snp', 'vv', 'pv', 'thag', 'thig',
    'tha-ap', 'thi-ap', 'bv', 'cp', 'ja', 'mnd', 'cnd', 'ps', 'ne', 'pe', 'mil'];
let navKeys = null;
function canonKeys() {
    if (navKeys) return navKeys;
    const rank = id => { const i = CANON_BOOK_ORDER.indexOf((id.match(/^[a-z-]+?(?=\d)/) || [id])[0]); return i === -1 ? CANON_BOOK_ORDER.length : i; };
    return (navKeys = Object.keys(skeletonDB).sort((a, b) => rank(a) - rank(b))); // stable sort
}

function navFor(suttaId, scope) {
    const dbKeys = canonKeys();
    const currentIndex = dbKeys.indexOf(suttaId);
    if (currentIndex === -1) return null;

    const allowedPrefixes = resolveAllowedPrefixes(scope);
    const current = skeletonDB[suttaId];
    // A text outside the scope (e.g. Vinaya opened by a direct link under the default sutta scope)
    // walks its own category: skipping to the nearest in-scope text gave pli-tv-bu-vb-pj1 the
    // neighbours mn152 / sn1.1.
    const inScope = matchesScope(current, suttaId, allowedPrefixes)
        ? (i) => matchesScope(skeletonDB[dbKeys[i]], dbKeys[i], allowedPrefixes)
        : (i) => skeletonDB[dbKeys[i]].category === current.category;

    let prevIndex = -1;
    for (let i = currentIndex - 1; i >= 0; i--) { if (inScope(i)) { prevIndex = i; break; } }
    let nextIndex = -1;
    for (let i = currentIndex + 1; i < dbKeys.length; i++) { if (inScope(i)) { nextIndex = i; break; } }

    const toNavEntry = (slug) => slug ? { slug, title: skeletonDB[slug].title || '' } : null;
    return {
        prev: prevIndex !== -1 ? toNavEntry(dbKeys[prevIndex]) : null,
        next: nextIndex !== -1 ? toNavEntry(dbKeys[nextIndex]) : null,
    };
}

// Phase 2 of /search: full segment/quote/word-report data for a known set of sutta ids. Lived in
// the /search/enrich route until the regex path had to move into a worker — the worker runs the
// same composition, so it belongs here with the other builders rather than in the HTTP file.
async function enrichResponse(keyword, searchScope, exactMatch, targetLangs, lb, la, requestedIds) {
    const { searchResults, empty } = await buildMatchSkeleton(keyword, searchScope, exactMatch, targetLangs, lb, la, requestedIds);
    const suttaIds = Object.keys(searchResults);
    if (empty || suttaIds.length === 0) return { data: {}, variantSegments: [] };

    const paliSearch = searchResultsHavePaliMatch(searchResults, keyword);
    const wordReport = buildWordReportFast(searchResults, keyword, paliSearch); // before enrichment: the same as ?fast=1 and the full /search
    await enrichSuttaBatch(searchResults, suttaIds, targetLangs, keyword, searchScope, lb, la, paliSearch);
    const sortedData = sortSuttaResults(searchResults);
    let totalMatches = 0;
    for (const id of suttaIds) totalMatches += sortedData[id].count;
    // The variant lines come once, with ?fast=1, for the whole result; every enrich chunk resent the full list
    // (2.5 MB a chunk for "evam") and the page drops them anyway (search/index.html) - Ultra's review 2026-11-01.
    const variantSegments = [];

    return {
        data: sortedData,
        wordReport,
        metadata: {
            query: keyword, scope: searchScope || 'default', resolvedPrefixes: resolveAllowedPrefixes(searchScope),
            langs: targetLangs, lb, la, exactMatch, totalFiles: suttaIds.length, totalMatches,
            hasVariantMatch: variantSegments.length > 0,
        },
        variantSegments,
    };
}

// The regex-keyword counterpart of the three route bodies, run inside the worker (see
// core/regex-worker.js). The pattern guard runs here, in the worker, so a rejected pattern never
// reaches the database at all; metadata.regex tells the client the answer was limited.
// job.plain: an ordinary keyword sent to the worker only so the HTTP process stays free
// (dg-fastify.js searchPool) — no pattern checks, no regex metadata, the same answer as in-process.
async function runRegexJob(job) {
    const problem = job.plain ? null : regexProblem(job.keyword);
    if (problem) {
        const err = new Error(problem);
        err.badRequest = true;
        throw err;
    }
    let result;
    if (job.kind === 'fast') {
        result = await buildFastResponse(job.keyword, job.scope, job.exact, job.langs, job.lb, job.la);
    } else if (job.kind === 'full') {
        result = await buildSearchResponse(job.keyword, job.scope, job.exact, job.langs, job.lb, job.la);
    } else if (job.kind === 'enrich') {
        result = await enrichResponse(job.keyword, job.scope, job.exact, job.langs, job.lb, job.la, job.ids);
    } else {
        throw new Error(`Unknown regex job kind: ${job.kind}`);
    }
    if (!job.plain && result && result.metadata) result.metadata.regex = regexScanInfo();
    if (job.metaOnly && result) return { metadata: result.metadata }; // ?fast=1&metaOnly=1
    return result;
}

// Under every text, after the links row and before the footer, one quiet centred line: the site's own pages on how the
// texts are read, plain links - the one internal link that tells search engines and AI crawlers what matters here
// (owner 2026-10-22: neutral, no claims about other translations), the editions comparison (owner 2026-11-09: «6 Pali
// editions», Google has to know it), and the MP3 files when there are any (audio: dg-fastify.js audioLineHtml). One
// line instead of two italic captions under the text (owner 2026-11-09, mockup: «давай так»). Here so the apps'
// offline /api/text has it too.
function principlesLineHtml(ru, audio = '') {
    const links = ru
        ? [['/ru/docs/sutta/', 'Принципы'], ['/ru/docs/rationale/', 'Обоснование'], ['/ru/docs/glossary/', 'Глоссарий'], ['/ru/docs/compare/', '6 изданий Пали']]
        : [['/docs/sutta/', 'Principles'], ['/docs/rationale/', 'Rationale'], ['/docs/glossary/', 'Glossary'], ['/docs/compare/', '6 Pali editions']];
    return `<p class="dg-principles" style="text-align:center;font-size:.8em;opacity:.7;margin:1.5em auto .5em;line-height:1.9">${links.map(([h, t]) => `<a href="${h}" style="white-space:nowrap">${t}</a>`).join(' · ')}${audio ? '<br>' + audio : ''}</p>`;
}

// ---------- other Pali editions (moved from dg-fastify.js, 2026-11-01) ----------
// The other Pali editions (dg.db table editions, build-search-db.js; offline the ed-* packs through the worker's TEMP VIEW
// editions) that have this text: the reader's Pali chips mark
// the rest "нет в издании". ?editions=bjt,th adds their lines to every segment (seg.editions), cut into the same segments.
// the national canons first, Thai, Sri Lankan, Burmese, then the Mahāsaṅgīti print and PTS (owner 2026-11-28)
// km, the Khmer canon, is on test only (owner 2026-12-03: «не нужно в прод»): dg.db is one build for test and prod, so the
// test server alone (its checkout dir) serves it; prod, F1 and the apps' offline core never do. The reader hides it too.
const ON_TEST = typeof __dirname === 'string' && /dg-node-test/.test(__dirname);
const EDITION_KEYS = ['th', 'bjt', 'my'].concat(ON_TEST ? ['km'] : [], ['mso', 'pts']);   // km last of the national canons while incomplete
const editionStmts = new WeakMap();   // per db handle: the worker opens a new one at each (re)open
function editionStmt(sql) {
    let m = editionStmts.get(searchDb);
    if (!m) editionStmts.set(searchDb, m = {});
    return m[sql] || (m[sql] = searchDb.prepare(sql));
}
function textEditions(suttaId) {
    try {
        const have = new Set(editionStmt('SELECT DISTINCT edition FROM editions WHERE sutta_id = ?').all(suttaId).map(r => r.edition));
        return EDITION_KEYS.filter(e => have.has(e));
    } catch { return []; }   // a dg.db built before the editions table
}
// A line that swallowed the lines after it (f3-ultra's review, 2026-10-31: BJT sn24.5:1.3 holds the whole sutta from 1.3
// on, 2421 chars against MS's 160, and the lines it swallowed are missing, so the reader showed that text twice). Many
// times longer than the Mahāsaṅgīti line while the Mahāsaṅgīti does not abbreviate there (…pe…: an edition spelling the
// passage out is right) - left out, so the reader treats it like a missing line. The table keeps it (MCP compares raw).
function shiftedLine(edTxt, msTxt) {
    msTxt = msTxt || '';
    return edTxt.length > 4 * msTxt.length + 300 && !/…|(^|[^\p{L}])(pe|pa|peyyāla)([^\p{L}]|$)/u.test(msTxt);   // \b would split at ā, ṭ
}
// PTS lines end with the edition's paragraph marks and numbers ("…migadāye || || 2."): not text (f3-ultra's review).
// The single "||" inside a line is its sentence stop and stays.
const ptsClean = t => t.replace(/(\s*\|\|)+\s*(\d+\s*\.)?\s*$/, ' ');
function addEditions(data, suttaId, wanted) {
    const eds = [...new Set(String(wanted || '').split(',').map(e => e.trim()))].filter(e => EDITION_KEYS.includes(e));
    if (!eds.length) return;
    const byEd = {};
    try {
        const rows = editionStmt('SELECT segment_id, txt FROM editions WHERE sutta_id = ? AND edition = ?');
        for (const ed of eds) byEd[ed] = new Map(rows.all(suttaId, ed).map(r => [r.segment_id, r.txt]));
    } catch { return; }
    for (const seg of data.segments) {
        const row = {};
        for (const ed of eds) {
            const t = byEd[ed].get(seg.segment);
            if (t !== undefined && !shiftedLine(t, seg.root_text)) row[ed] = ed === 'pts' ? ptsClean(t) : t;
        }
        if (Object.keys(row).length) seg.editions = row;
    }
    data.editions = eds.filter(ed => byEd[ed].size);   // asked for and present in this text
}

module.exports = {
    hideTranslators,
    PURE_OF,
    allTexts,
    orderTranslators,
    principlesLineHtml,
    EDITION_KEYS,
    textEditions,
    addEditions,
    init,
    suttaTitleIndex,
    addTranslatedTitles,
    setSkeleton,
    navFor,
    findRangeContaining,
    DEFAULT_SCOPE_PREFIXES,
    INTERLINEAR_TRANSLATOR_KEYS,
    MODE_TABLE,
    READER_LANGS,
    TOC_BOOKS,
    TOC_CODES,
    TRANSLATOR_PRIORITY,
    buildFastResponse,
    buildMatchSkeleton,
    buildSearchResponse,
    buildTextDataFromBase,
    buildWordReport,
    buildWordReportFast,
    wordFormsText,
    enrichResponse,
    enrichSuttaBatch,
    filterPreferredTranslators,
    findVariantSegments,
    getFullTextData,
    getSuttaBaseData,
    getSuttaMeta,
    getRegexLimits,
    isRegexKeyword,
    regexLiterals,
    regexPrefilterLiterals,
    regexProblem,
    regexScanInfo,
    runRegexJob,
    setRegexLimits,
    translatorLangsFallback,
    langFilterSql,
    matchesScope,
    resolveAllowedPrefixes,
    sortSuttaResults,
    sqlRowsIn,
    stripSearchPunctuation,
    suggestWords,
    inCorpusStem,
    punctTolerantPattern,
};
