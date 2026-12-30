// core/census.js — which suttas an agent gets for a query, and in what order (the MCP search tool, the search pages'
// plain-HTML list). Its own file because it runs in the search worker (core/regex-worker.js), where the MCP server's own
// dependencies have no place.
'use strict';
const { isRegexKeyword, allTexts } = require('./search-core');

// ---------------------------------------------------------------------------
// Matching helpers for the agent-facing order. The search itself folds diacritics
// (`tokenize='trigram remove_diacritics 1'` in dg.db) plus ё-folding on the Russian side, so a
// ranking built on the raw strings would miss what the search found: "kacchap" has to match
// "kacchapa", "taṇhā" has to match "tanha". Same fold as core/search-core.js's foldText, plus ё.
const fold = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/ё/g, 'е');

function countOccurrences(text, needle) {
    const hay = fold(text), pin = fold(needle);
    if (!pin) return 0;
    let n = 0, at = 0;
    while ((at = hay.indexOf(pin, at)) !== -1) { n++; at += pin.length; }
    return n;
}

// A sutta named after the term is the strongest signal there is: searching "taṇhā" must not bury
// Mahātaṇhāsaṅkhayasutta at position 25 of 252 (that is what the legacy order did). Compared on
// the title the skeleton already carries, not on a segment number, so it does not depend on how
// the title segment happens to be numbered.
const titleMatches = (title, query) => {
    const t = fold(title).trim();
    return !!t && t.includes(fold(query).trim());
};

// "Katamā ca, bhikkhave, taṇhā? ... ayaṁ vuccati, bhikkhave, taṇhā" — the canon's own definition
// sentence. A sutta that explains the term is worth more to a researcher than one that merely
// repeats it, and the marker is cheap to spot in a segment that already matched.
//
// Each part of this pattern was measured on the corpus, not guessed. The measurements live here so
// the next reader does not repeat them:
//
//   vucca[n]?ti   4630 "vuccati" + 518 "vuccanti" + 164 "vuccatī" occurrences. The `?` matters:
//                 "vucca[n]ti" without it spells "vuccanti" exactly and does NOT match "vuccati".
//                 Folding is what makes one pattern cover vuccati/vuccatī. Measured on dukkha:
//                 52 suttas on "vuccati", 53 with the plural — the one it adds (mnd9: "Āgū vuccanti
//                 pāpakā akusalā dhammā") is a real instance, so the plural earns its place.
//   katam[aeo]    1971 "katama" occurrences, and it is NOT noise: the canon defines by asking
//                 ("Katamā ca, bhikkhave, dukkhā?"), which is how mn141 Saccavibhaṅga and mn9
//                 Sammādiṭṭhi get caught at all — their closing "ayaṁ vuccati" sits in a different
//                 segment from the matched one. The vowel class is load-bearing: it admits the whole
//                 interrogative paradigm (katama/katame/katamo/katamā) while rejecting "kataṁ"
//                 ("done", 4632 occurrences, which folds to "katam" and would swamp everything).
//   kathanca     986 occurrences in 261 of 7605 suttas (3.4%) — the suttas' own EXPOSITION formula:
//                 "Kathañca, bhikkhave, bhikkhu indriyesu guttadvāro hoti?" asked and then answered.
//                 This is the marker that reaches a term the formal definition never touches.
//
// What was deliberately NOT added, with the measurement that rejected it:
//   katham        this was my first mistake, and it is worth recording: "/katham/" folds "kathaṁ"
//                 ("how?", 2117 occurrences) into itself and MISSES "kathañca" entirely, because
//                 the latter folds to "kathanca". So the measurement that rejected it was measuring
//                 the wrong form — it added 11 suttas to dukkha, 10 of them rhetorical ("Kathaṁ
//                 dukkhā pamuccati" — how does one escape suffering?). It is the wrong word.
//   katha         ~1711 of 7605 suttas (23%), and it merges "kathā" (talk, 2297), "kathaṁ" (how?),
//                 and kaṭhala (an unrelated word) into one unreadable signal after folding.
//   kata          26703 occurrences in 3516 of 7605 suttas (46%): kālaṅkata ("deceased"),
//                 bahulīkata ("developed"), byākata ("declared"), sayaṅkatā ("self-made").
//
// Measured effect of the three retained parts over 26 terms: every term gains, and the gains are the
// expositions — magga 15->64 (the SN45 series), paññā 108->145, sati 101->133, nibbāna 54->85,
// sīla 47->64 (dn2/dn10), and mettā 1->8 (dn10, mn39, mn129), which the definition formula alone
// barely reached because the suttas describe mettā by practice rather than define it.
const DEFINITION = /vucca[n]?ti|katam[aeo]|kathanca/;
const definesTerm = (segments) => (segments || []).some(sg => DEFINITION.test(fold(sg.root_text)));

// The site's own collection order, kept as the FIRST key so a term that appears all over the
// Abhidhamma (vb6: 149 occurrences of taṇhā) cannot push the four nikayas out of the answer.
const CATEGORY_ORDER = { dhamma: 1, khudakka: 2, vinaya: 3, abhi: 4, other: 5 };

// How many census rows an agent gets when it does not ask for a number, and how those rows are
// composed. 40 rows, of which 25 are simply the suttas that mention the term most, and 15 are
// reserved so that a NUMBINGLY common word cannot bury the two most useful kinds of match:
//
//   40 = 25 by occurrence count  +  15 for the named/defining block
//        (10 named after the term + 5 defining it, or 15 named when nothing defines the term)
//
// metadata always carries the TRUE total plus a "truncated" line, so the answer never pretends the
// list is complete: a word spread across the whole canon reports its 1498 there.
const DEFAULT_LIMIT = 40;
const QUOTA_DEFINITIONS = 5;        // reserved for suttas that DEFINE the term, when any exist
const QUOTA_TITLED_WITH_DEFS = 10;  // 25 + 10 + 5 = 40
const QUOTA_TITLED_ALONE = 15;      // 25 + 15 = 40 when nothing defines the term

// The census an agent gets: every matching sutta scored (defines the term, named after it, how often it occurs) and,
// past the cap, COMPOSED rather than cut (below). Shared with the search pages' plain-HTML list (dg-fastify.js
// searchSsrHtml), so a reader without scripts gets the same suttas an MCP agent does.
function composeCensus(all, query, limit) {
    const ids = Object.keys(all);
    // A regex query needs different ordering signals: the literal text "kata.*dukkha" occurs in
    // no segment, so counting occurrences of it returns 0 for every sutta and the whole ranking
    // collapses to the legacy keys. For a pattern, the meaningful weight is how many segments
    // matched, and title matching does not apply at all (the title never contains the pattern).
    const isPattern = isRegexKeyword(query);
    const scored = ids.map(id => {
        const s = all[id];
        const segs = s.segments || [];
        return {
            id, s, segs,
            hits: isPattern ? segs.length : segs.reduce((n, sg) => n + countOccurrences(sg.root_text, query), 0),
            byTitle: isPattern ? false : titleMatches((s.titles && s.titles.root ? s.titles.root : '').trim(), query),
            defines: definesTerm(segs),
        };
    });
    // A word of a translation ("черепаха", "tortoise") occurs in no Pali line: every count was 0 and the order fell back
    // to ids (Gemini review 2026-12-13). The matched lines are counted then, as for a pattern.
    const notInPali = !isPattern && scored.length > 0 && !scored.some(x => x.hits > 0);
    if (notInPali) for (const x of scored) x.hits = x.segs.length;
    // Sort for an agent, most useful first. A sutta that DEFINES the term comes before one
    // merely NAMED after it: an agent that reads only the top of the list should get the
    // canon's own definition ("Katamā ca, bhikkhave, taṇhā? … ayaṃ vuccati taṇhā") rather than
    // a dozen suttas that share the word. Then occurrence count, then the site's own keys.
    scored.sort((a, b) =>
        (CATEGORY_ORDER[a.s.category] || 99) - (CATEGORY_ORDER[b.s.category] || 99)
        || (b.defines ? 1 : 0) - (a.defines ? 1 : 0)
        || (b.byTitle ? 1 : 0) - (a.byTitle ? 1 : 0)
        || b.hits - a.hits
        || (b.s.mr || 0) - (a.s.mr || 0)
        || a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' }));

    // The census is COMPOSED, not just cut off. A plain top-25 by this order shows whichever
    // kind of match happens to be most numerous, and for a common word that is the suttas
    // NAMED after it — dukkha has 48 of those in the four nikayas alone, so a plain cut showed
    // 40 named suttas and not one that DEFINES the term. So each kind gets a reserved share of
    // the cap and the rest is filled by occurrence count:
    //
    //   40 rows = 25 by occurrence count + a 15-row block (10 named + 5 defining, or 15 named
    //             when nothing in the corpus defines the term)
    //
    // A sutta that both names and defines the term is counted once, toward the NAMED share —
    // the title is the stronger signal, and double-counting would silently shrink the rest.
    // The cap itself stays strict: nothing is pushed in past it, and the category order above
    // is still the first key, so later collections are not dragged in to fill a quota.
    // limit is a number, the string "all", or omitted (40).
    const cap = limit === 'all' ? Infinity : (typeof limit === 'number' ? limit : DEFAULT_LIMIT);
    const hasDefinitions = scored.some(x => x.defines);
    const definitionQuota = hasDefinitions ? QUOTA_DEFINITIONS : 0;
    // Under a small cap the named suttas leave a third of the rows to the defining ones: limit 10 for mettā or magga
    // came back without one definition.
    const titleQuota = hasDefinitions ? Math.min(QUOTA_TITLED_WITH_DEFS, cap - Math.min(QUOTA_DEFINITIONS, Math.ceil(cap / 3))) : QUOTA_TITLED_ALONE;

    let kept = scored;
    let truncated;
    if (scored.length > cap) {
        const taken = new Set();
        const picked = [];
        const take = (x) => {
            if (picked.length >= cap || taken.has(x.id)) return;
            taken.add(x.id);
            picked.push(x);
        };
        let budget = Math.min(titleQuota, cap);
        for (const x of scored) { if (picked.length >= budget) break; if (x.byTitle) take(x); }
        budget = Math.min(titleQuota + definitionQuota, cap);
        for (const x of scored) { if (picked.length >= budget) break; if (x.defines) take(x); }
        // The remaining 25 come from suttas that are NEITHER named after the term NOR defining
        // it — otherwise the fill would just continue down the title-first order and the two
        // quotas above would cap nothing (measured before this: 20 of 25 came out named, and a
        // plain cut of 40 for "dukkha" showed 40 named suttas and not one definition).
        for (const x of scored) { if (picked.length >= cap) break; if (!x.byTitle && !x.defines) take(x); }
        for (const x of scored) { if (picked.length >= cap) break; take(x); }

        kept = scored.filter(x => taken.has(x.id)); // keep the ranking order, not the pick order
        // Counted mutually exclusively, so the three numbers add up to what was returned.
        const named = kept.filter(x => x.byTitle).length;
        const defining = kept.filter(x => x.defines && !x.byTitle).length;
        const composed = [];
        if (named) composed.push(`${named} named after the term`);
        if (defining) composed.push(`${defining} defining or explaining it`);
        if (kept.length - named - defining > 0) composed.push(`${kept.length - named - defining} by occurrence`);
        truncated = `showing ${kept.length} of ${scored.length} suttas`
            + (composed.length ? ` (${composed.join(', ')})` : '')
            + ` — ${scored.length - kept.length} more matched and are not listed. `
            + `totalFiles is the true count: pass a larger limit, or limit: "all", for more.`;
    }
    return { scored, kept, truncated, notInPali };
}

// Which translations actually exist for these suttas — one indexed query, so the agent can ask
// for a language that will return something instead of guessing. Includes en_sujato (it IS
// available) and lets the note explain that it must be named explicitly.
function availableTranslations(db, ids) {
    const out = {};
    for (let i = 0; i < ids.length; i += 800) {
        const chunk = ids.slice(i, i + 800);
        const holes = chunk.map(() => '?').join(',');
        const rows = db.prepare(
            `SELECT lang, translator, COUNT(DISTINCT sutta_id) AS suttas FROM ${allTexts()}
             WHERE kind = 'translation' AND translator IS NOT NULL AND translator <> 'ai'
               AND sutta_id IN (${holes}) GROUP BY 1, 2 ORDER BY 1, 3 DESC`
        ).all(...chunk);
        for (const r of rows) {
            const t = out[r.lang] = out[r.lang] || {};
            t[r.translator] = (t[r.translator] || 0) + r.suttas;   // summed over the chunks of 800
        }
    }
    return out;
}

// The census of a fast search made in the worker, with only what the answer needs: posting every match of a common word to
// the HTTP process and scoring it there held the whole site for over a second. census: { query, limit, segments, available }
function censusOf(result, { query, limit, segments, available }, db) {
    const all = result && result.data && typeof result.data === 'object' ? result.data : {};
    const { scored, kept, truncated, notInPali } = composeCensus(all, query, limit);
    return {
        metadata: result && result.metadata && { totalFiles: result.metadata.totalFiles, totalMatches: result.metadata.totalMatches },
        total: scored.length, truncated, notInPali,
        available: available ? availableTranslations(db, kept.map(x => x.id)) : undefined,
        kept: kept.map(({ id, s, segs, hits }) => ({
            id, hits, s: { titles: { root: s.titles && s.titles.root }, category: s.category, mr: s.mr },
            segs: segments ? segs.map(sg => ({ segment: sg.segment, root_text: sg.root_text, variant: sg.variant })) : [],
        })),
    };
}

module.exports = { composeCensus, censusOf };
