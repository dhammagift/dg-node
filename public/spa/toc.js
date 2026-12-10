/* TOC / navigator — lazy tree browsing, replaces the legacy read.php static tree (see TODO.md).
   Loaded lazily by search/index.html (ensureTocAssets/openTocInPlace), same pattern as
   megareader.js for the reader. Renders into #toc-pane.
   Data: /api/toc (light top-level book list) + /api/toc/book/:code (one book's whole tree,
   small — see dg-light.js TOC_TREE_ROOT comment). */
(function () {
    'use strict';

    var container = null;
    var topLevelPromise = null;
    var bookCache = {}; // code -> parsed /api/toc/book/:code response
    var translatorNames = null; // window.siteTranslators, fetched once

    // renderTopLevel() nukes and rebuilds #toc-pane from scratch on every entry into /toc,
    // including a plain browser-back from a sutta the user just opened — without remembering
    // which books/branches were open, that back navigation always landed on the fully collapsed
    // tree, forcing the user to re-expand every level just to reach the NEXT sutta in the same
    // vagga (owner: "возвращаюсь назад, а всё свёрнуто, нужно заново открывать"). These two maps
    // live at module scope, outside renderTopLevel(), so they survive the rebuild for as long as
    // toc.js itself stays loaded (i.e. the whole SPA session) — book/group code and branch slug
    // are stable ids already used elsewhere in this file (data-toc-book-body, node.slug).
    var expandedBooks = {};    // book or group code -> bool
    var expandedBranches = {}; // branch node.slug -> bool

    function uiIsRu() {
        return (localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en') === 'ru';
    }

    // Same localStorage key settings/index.html already uses for "Reading languages" — the TOC
    // only READS it (editing stays in Settings), first entry is the primary language. Not
    // hardcoded to ru/en: whatever languages the user configured there, in that order.
    function readReadingLangs() {
        var raw = localStorage.getItem('dhammaReaderLangs');
        if (raw) return raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        return uiIsRu() ? ['ru', 'en'] : ['en'];
    }

    // Same localStorage key settings/index.html's search-scope picker uses — TOC reuses it (not a
    // new setting) to decide whether the full Khuddaka Nikāya / Abhidhamma should be shown at all,
    // per owner: "только если в настройках включена вся кн". null = never customized -> defaults
    // (4 Nikayas + 6 core Khuddaka books only, no Abhidhamma), matching settings/index.html's
    // DEFAULT_SCOPE — the "extra" groups are additive-only in that UI, never in the default set.
    function readSearchScope() {
        var raw = localStorage.getItem('dhammaSearchScope');
        return raw ? raw.split(',').map(function (s) { return s.trim(); }).filter(Boolean) : null;
    }
    function extraTierUnlocked(extraScopeCodes) {
        if (!extraScopeCodes || !extraScopeCodes.length) return true;
        var scope = readSearchScope();
        if (!scope) return false;
        return extraScopeCodes.some(function (code) { return scope.indexOf(code) !== -1; });
    }
    // Owner: "видимо все тексты [считает], но выведена только часть — он может актуальное кол-во
    // выводить?" — group.count (from /api/toc) sums EVERY member book, default tier AND the
    // extra tier the search-scope setting keeps hidden (that's the whole reason for the "*" next
    // to it, see renderGroupRow below). Recomputes just the tier-visible books' own counts, so the
    // number actually matches what's rendered under it right now.
    function visibleGroupCount(group) {
        return group.books
            .filter(function (b) { return b.tier === 'default' || extraTierUnlocked(group.extraScopeCodes); })
            .reduce(function (sum, b) { return sum + b.count; }, 0);
    }

    // null = no filter set yet (show every translator). Once the user touches the panel, this
    // becomes an explicit array of allowed transKeys, same "don't write until touched" pattern
    // settings/index.html uses for dhammaReaderLangs/dhammaSearchLangs.
    function readTranslatorFilter() {
        var raw = localStorage.getItem('dhammaTranslatorFilter');
        if (!raw) return null;
        try { return new Set(JSON.parse(raw)); } catch (e) { return null; }
    }
    function saveTranslatorFilter(set) {
        localStorage.setItem('dhammaTranslatorFilter', JSON.stringify(Array.from(set)));
    }
    // Owner: "если не выбран ни один переводчик — просто показывай все пали тексты" — every
    // translator unchecked (filter is a real, touched Set, just empty) used to hide the ENTIRE
    // tree (matchedLeafCount/leafTranslatorLinks: nothing ever matches an empty set) — the same
    // dead-end a raw grep for "" would be. Treated the same as no filter for HIDING purposes
    // (nothing disappears), while leafTranslatorLinks still correctly shows zero badges — the
    // filter genuinely says "no translator", only the tree's shape stops respecting that.
    function filterIsEmpty(filter) {
        return !!(filter && filter.size === 0);
    }

    // Pātimokkha visibility (pli-tv-bu-pm/pli-tv-bi-pm rows) — a SEPARATE on/off switch, not
    // part of the translator filter above. It's pure Pāli liturgy with no translator's own
    // work in it (see docs/PATIMOKKHA_TRANSLATIONS_PLAN.md), so it can never "match" any
    // translator filter — hiding it whenever a filter was active made it look like the whole
    // TOC had shrunk, but owner: it's core TOC content and must stay visible by default,
    // independent of whatever translators are checked. Defaults to visible (unset === true).
    function readPatimokkhaVisible() {
        return localStorage.getItem('dhammaShowPatimokkha') !== '0';
    }
    function savePatimokkhaVisible(visible) {
        localStorage.setItem('dhammaShowPatimokkha', visible ? '1' : '0');
    }

    // Whether the Translators panel starts open. No stored choice yet -> responsive default
    // (closed on phones, so arriving at the TOC lands you in the Pali contents, not a translator
    // checklist; open on tablet/desktop, same 640px breakpoint as the column layout). Once the
    // user actually toggles it, that explicit choice is remembered and wins over the responsive
    // default from then on (owner: "если человек оставит его развёрнутым пусть будет развёрнутым").
    function readAsideOpenPref() {
        var raw = localStorage.getItem('dhammaTocAsideOpen');
        if (raw === '1') return true;
        if (raw === '0') return false;
        return !window.matchMedia('(max-width: 640px)').matches;
    }
    function saveAsideOpenPref(open) {
        localStorage.setItem('dhammaTocAsideOpen', open ? '1' : '0');
    }

    function fetchJSON(url) {
        return fetch(url).then(function (r) {
            if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
            return r.json();
        });
    }

    function fetchTopLevel() {
        if (!topLevelPromise) topLevelPromise = fetchJSON('/api/toc');
        return topLevelPromise;
    }

    function fetchBook(code, langs) {
        var cacheKey = code + '|' + langs.join(',');
        if (bookCache[cacheKey]) return bookCache[cacheKey];
        var url = '/api/toc/book/' + encodeURIComponent(code) + '?langs=' + encodeURIComponent(langs.join(','));
        bookCache[cacheKey] = fetchJSON(url);
        return bookCache[cacheKey];
    }

    // Bhikkhu/Bhikkhuni Pātimokkha (pli-tv-bu-pm/pli-tv-bi-pm) — same content prod's read.php
    // shows inline (not a reader page): full rule text right under the toc entry, with links
    // per rule to its Vibhaṅga/self-anchor already pointing at real dg-node routes (see
    // convert-patimokkha.js/dg-light.js). Fetched once per side, only when the entry is first
    // expanded, not preloaded with the rest of the toc.
    var patimokkhaFragmentCache = {};
    function fetchPatimokkhaFragment(side) {
        if (patimokkhaFragmentCache[side]) return patimokkhaFragmentCache[side];
        patimokkhaFragmentCache[side] = fetch('/api/patimokkha-fragment/' + side)
            .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.text(); });
        return patimokkhaFragmentCache[side];
    }

    // Which of the fragment's own Bootstrap sections (Suddhapācittiyā, 4. Bhojanavaggo, …) are open.
    // The fragment is inserted as fresh HTML every time the TOC is rebuilt (coming Back from the
    // reader included), so without this every section came back closed.
    var pmOpen = {};
    // The reader's place in each Pātimokkha (owner 2026-11-12: «на том же месте», «перезаписывать», not one entry per opened tab):
    // the open sections and the rule on the screen, kept per side (bu/bi) across starts. The one history entry ("bupm"/"bipm",
    // /toc/bipm) comes up to the top as the reader goes on; opening it, the history row, a launcher shortcut or the app's start at the last place
    // brings the sections back open and the rule to the screen (insertFragment).
    var PM_PLACE_KEY = 'dgPmPlace';
    function pmPlace() { try { return JSON.parse(localStorage.getItem(PM_PLACE_KEY) || '{}') || {}; } catch (e) { return {}; } }
    function pmSideOf(el) { var b = el && el.closest && el.closest('[data-toc-book-body]'); var c = b && b.getAttribute('data-toc-book-body'); return c === 'pli-tv-bu-pm' ? 'bu' : c === 'pli-tv-bi-pm' ? 'bi' : null; }
    function pmSave(side, patch) {
        var all = pmPlace(), cur = all[side] || {};
        Object.keys(patch).forEach(function (k) { cur[k] = patch[k]; });
        all[side] = cur;
        try { localStorage.setItem(PM_PLACE_KEY, JSON.stringify(all)); } catch (e) { /* private mode */ }
    }
    // The place is a paragraph of the text (the n-th block: .level2/3/4, every line of the fragment has one) + pixels below its
    // top: the rules' ids are too sparse for it (none in the Pubbakaraṇa, two in a chapter of ten rules) - where there was none,
    // nothing was kept and the return went to the title (owner 2026-11-13: «дёргается, позиция не восстанавливается»).
    function pmBlocks(body) { return body.querySelectorAll('.level2, .level3, .level4'); }
    function pmBody(side) { return document.querySelector('[data-toc-book-body="pli-tv-' + side + '-pm"]'); }
    function pmAnchor(body, place) {
        if (!body || !place) return null;
        var bl = place.b != null ? pmBlocks(body)[place.b] : null;
        if (bl && bl.getClientRects().length) return bl;
        // a place kept before the blocks (2af9818): the rule's id; the fragment repeats some ids: the instance on the screen
        return place.at ? [].filter.call(body.querySelectorAll('[id="' + String(place.at).replace(/"/g, '') + '"]'), function (e) { return e.getClientRects().length; })[0] || null : null;
    }
    function trackPmCollapse(e) {
        if (!e.target.id) return;
        if (e.type.indexOf('shown') === 0) pmOpen[e.target.id] = true; else delete pmOpen[e.target.id];
        var side = pmSideOf(e.target);
        if (side) pmSave(side, { open: Object.keys(pmOpen).filter(function (id) { return pmSideOf(document.getElementById(id)) === side; }) });
    }
    // While reading: the paragraph a third down the screen is the place; the history entry moves to it (once it settles)
    var pmSaveTimer = 0, pmHistTimer = 0;
    function pmSaveNow() {
        clearTimeout(pmSaveTimer);
        if (!/^\/(ru\/)?toc(\/|$)/.test(location.pathname)) return;
        if (window.dgHolding && window.dgHolding()) return;   // our own putting back, not the reader's
        var line = window.innerHeight / 3, probe = document.elementFromPoint(window.innerWidth / 2, line);
        var side = pmSideOf(probe);
        if (!side) return;
        var body = probe.closest('[data-toc-book-body]'), blocks = pmBlocks(body), el = null, b = -1;
        for (var i = 0; i < blocks.length; i++) {
            if (!blocks[i].getClientRects().length) continue;
            if (blocks[i].getBoundingClientRect().top > line) break;
            el = blocks[i]; b = i;
        }
        if (!el) return;
        var dy = Math.round(line - el.getBoundingClientRect().top), was = pmPlace()[side] || {};
        // the open sections as they are on the screen: «Развернуть всё» opens them without the collapse events trackPmCollapse
        // listens to, and a reload came back with everything closed (Cakkhu's prod check 2026-11-13)
        var open = [].map.call(body.querySelectorAll('.collapse.show[id]'), function (c) { return c.id; });
        pmSave(side, { b: b, dy: dy, at: null, open: open });
        if (was.b === b) return;   // the history entry follows the paragraph, not every pixel
        clearTimeout(pmHistTimer);
        pmHistTimer = setTimeout(function () {
            if (typeof window.dgSaveToHistory === 'function') window.dgSaveToHistory(side, new URL('/toc/' + (side === 'bu' ? 'bupm' : 'bipm'), location.origin));
        }, 2500);
    }
    window.addEventListener('scroll', function () { clearTimeout(pmSaveTimer); pmSaveTimer = setTimeout(pmSaveNow, 400); }, { passive: true });
    // the app closed or the tab hidden within the 400 ms: the last place is still kept
    window.addEventListener('pagehide', pmSaveNow);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') pmSaveNow(); });
    // Rows below a book that is about to grow (its fetched tree, the Pātimokkha's fragment) hidden until it is in: shown while
    // the book grew, they were pushed down at once (PageSpeed: CLS 0.23 on /toc/mn in about 1 of 3 runs). Back two frames
    // after the insert - by then far below the screen, so nothing visible moves. Returns the function that shows them.
    var pmShowBelow = null;
    function hideBelow(entry) {
        var pane = document.getElementById('toc-pane');
        var below = !pane ? [] : Array.prototype.filter.call(pane.querySelectorAll('.toc-category, .toc-book'), function (el) {
            return !el.contains(entry.bookEl) && !entry.bookEl.contains(el) && (entry.bookEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
        });
        below.forEach(function (el) { el.style.visibility = 'hidden'; });
        return function () { below.forEach(function (el) { el.style.visibility = ''; }); };
    }
    function insertFragment(bodyEl, html) {
        var side = pmSideOf(bodyEl), place = side ? (pmPlace()[side] || {}) : {};
        // the address's rule (/toc/bipm#bi-pj5: the history row, a shortcut) or the side's own last place
        var hashAt = /^#[\w-]+$/.test(location.hash) ? location.hash.slice(1) : '';
        var at = hashAt || place.at || '', dy = (!hashAt || hashAt === place.at) ? (place.dy || 0) : 0;
        var byBlock = !hashAt && place.b != null;
        (place.open || []).forEach(function (id) { pmOpen[id] = true; });
        bodyEl.innerHTML = html;
        // Each rule line has two links: the title (-> Vibhanga analysis) and a bare "pm" (-> Pātimokkha).
        // Swap them: the title opens the rule text, the second link is labelled "History"/"Story" and opens the analysis.
        bodyEl.querySelectorAll('a[href*="-vb-"]').forEach(function (t) {
            var pm = t.nextElementSibling;
            if (!pm || pm.tagName !== 'A' || !/-pm[?#]/.test(pm.getAttribute('href'))) return;
            var vb = t.getAttribute('href');
            t.setAttribute('href', pm.getAttribute('href'));
            pm.setAttribute('href', vb.replace(/#.*$/, '')); // no anchor: open the analysis from its start
            pm.textContent = uiIsRu() ? 'История' : 'Story';
        });
        var target = byBlock ? pmBlocks(bodyEl)[place.b] || null : at ? bodyEl.querySelector('[id="' + at.replace(/"/g, '') + '"]') : null;
        bodyEl.querySelectorAll('.collapse').forEach(function (c) {
            // the sections that were open, and the one holding the place even if it was not saved as open
            if (!pmOpen[c.id] && !(target && c.contains(target))) return;
            pmOpen[c.id] = true;
            c.classList.add('show'); // no animation: the page height must be final before the scroll is restored
            bodyEl.querySelectorAll('[data-bs-target="#' + c.id + '"]').forEach(function (b) {
                b.classList.remove('collapsed');
                b.setAttribute('aria-expanded', 'true');
            });
        });
        // the rule back on the screen, held there while the page settles (search/index.html dgHoldLine)
        if (target && typeof window.dgHoldLine === 'function') {
            // ready() later: the contents finish their own drawing (and the router its scroll to the top) after the fragment is in
            // the fragment repeats some ids (bi-pj1-4 four times): the instance on the screen
            var want = byBlock ? place : { at: at };
            var shown = function () { return pmAnchor(pmBody(side) || bodyEl, want); };
            var hold = window.dgHoldLine(shown, function () { return window.innerHeight / 3 - dy; }, 'pm-' + side);
            setTimeout(function () { hold.ready(); }, 1500);
        } else if (target) target.scrollIntoView({ block: 'center', behavior: 'instant' });
        // The place is on the screen (dgHoldLine put it there in this same task): the contents show at once. Waiting for the
        // page's load, the reader's styles and the fonts first (so nothing reflowed in sight) made the Pātimokkha slow to come
        // (owner 2026-11-13: «еле-еле загружается»); the hold keeps the line through a late reflow. The reader's styles are asked
        // for now, so most of it is in before the first paint anyway.
        if (window.dgEnsureReaderCss) window.dgEnsureReaderCss();
        requestAnimationFrame(function () { document.documentElement.classList.remove('dg-pm-placing'); });
        if (pmShowBelow) { var showBelow = pmShowBelow; pmShowBelow = null; requestAnimationFrame(function () { requestAnimationFrame(showBelow); }); }
    }

    // Leaving the TOC through a link remembers the scroll position; the browser's Back then puts
    // it back once the tree (and the open fragment) is rebuilt — see restoreScrollY.
    var tocLeaveY = null, tocBackY = null, tocBackAt = 0, tocLeaveLink = null, tocBackLink = null;
    window.addEventListener('popstate', function () { tocBackY = tocLeaveY; tocBackLink = tocLeaveLink; tocBackAt = Date.now(); });
    // Back from the reader: the link that was tapped comes back to where it was on the screen, held there while the rebuilt
    // contents settle (dgHoldLine, the same as a text opened at a line) - the old way, the same pixel offset retried for two
    // seconds, landed elsewhere when anything above had changed its height (2026-11-14, «недоделанное» list). No such link
    // in the rebuilt tree yet: the pixel offset as before.
    function restoreLeftPlace(container) {
        var back = tocBackLink, y = tocBackY;
        var find = function () {
            if (!back) return null;
            var all = container.querySelectorAll('a[href]');
            for (var i = 0; i < all.length; i++) if (all[i].getAttribute('href') === back.href && all[i].getClientRects().length) return all[i];
            return null;
        };
        // the tapped link's book is opened again (revealTarget) and draws a moment later: the hold waits for the link
        if (back && typeof window.dgHoldLine === 'function') {
            var hold = window.dgHoldLine(find, function () { return back.top; }, 'toc-back');
            setTimeout(function () { if (find()) hold.ready(); else { hold.stop(); restoreScrollY(y); } }, 1500);
        } else restoreScrollY(y);
    }
    function restoreScrollY(y) {
        var tries = 0, stop = false;
        var cancel = function () { stop = true; };
        ['wheel', 'touchstart', 'keydown'].forEach(function (ev) { window.addEventListener(ev, cancel, { once: true, passive: true }); });
        (function step() {
            if (stop || tries++ > 20) return;
            window.scrollTo({ top: y, behavior: 'instant' });
            if (Math.abs(window.pageYOffset - y) > 4) setTimeout(step, 100); // the content above is still loading
        })();
    }

    function ensureTranslatorNames() {
        if (translatorNames) return Promise.resolve(translatorNames);
        return fetch('/assets/js/translators.json')
            .then(function (r) { return r.ok ? r.json() : {}; })
            .then(function (data) { translatorNames = data || {}; return translatorNames; })
            .catch(function () { translatorNames = {}; return translatorNames; });
    }

    // The SAME priority config the reader uses to pick its preferred translator(s)
    // (configs/reader/translator-priority.json, served at /reader/translator-priority.json —
    // see dg-light.js/CLAUDE.md) — not a second, TOC-only ranking. A language with no entry there
    // (anything beyond today's ru/en) falls through to the generic "+edited+o" heuristic below,
    // so a future language works without touching this file OR this code (owner: "не хардкодь
    // ничего под рус и англ отдельно... логика приоритетов переводчиков — это настройка... она
    // должна быть глобальной, ридер её тоже должен переиспользовать").
    var translatorPriority = null;
    function ensureTranslatorPriority() {
        if (translatorPriority) return Promise.resolve(translatorPriority);
        return fetch('/reader/translator-priority.json')
            .then(function (r) { return r.ok ? r.json() : {}; })
            .then(function (data) { translatorPriority = data || {}; return translatorPriority; })
            .catch(function () { translatorPriority = {}; return translatorPriority; });
    }
    // Lower = shown/sorted first. Explicit position in the shared priority list wins; otherwise a
    // translation edited/reviewed by "o" (corpus-wide "+edited+o" naming convention, not tied to
    // any one language) floats above plain ones, then alphabetical.
    function priorityRank(transKey) {
        var lang = transKey.slice(0, transKey.indexOf('_'));
        var list = translatorPriority && translatorPriority[lang];
        if (list) {
            var idx = list.indexOf(transKey);
            if (idx !== -1) return idx;
        }
        // Owner: "o, edited o должен иметь приоритет" — applies for ANY language, not just the
        // ones with an explicit list above: plain "o" (interlinear) first, "+edited+o" next.
        var key = transKey.slice(transKey.indexOf('_') + 1);
        if (key === 'o') return 500;
        if (key.indexOf('+edited+o') !== -1) return 1000;
        return 2000;
    }

    // Full language name via the browser's own Intl.DisplayNames — not a ru/en lookup table:
    // works the same for any language the reading-langs setting ever grows to (owner: "зачем
    // оставлять ру en... выписывай прямо русский и английский").
    var langDisplayNames = null;
    function langName(lang) {
        try {
            if (!langDisplayNames || langDisplayNames._locale !== (uiIsRu() ? 'ru' : 'en')) {
                langDisplayNames = new Intl.DisplayNames([uiIsRu() ? 'ru' : 'en'], { type: 'language' });
                langDisplayNames._locale = uiIsRu() ? 'ru' : 'en';
            }
            var name = langDisplayNames.of(lang);
            return name.charAt(0).toUpperCase() + name.slice(1);
        } catch (e) { return lang.toUpperCase(); }
    }

    function translatorLabel(transKey) {
        var idx = transKey.indexOf('_');
        var lang = transKey.slice(0, idx), key = transKey.slice(idx + 1);
        var byLang = translatorNames && translatorNames[lang];
        var raw = byLang && byLang[key];
        if (!raw) return transKey;
        // translators.json values may carry an inline <a href=...> — strip markup for a plain label.
        var tmp = document.createElement('div');
        tmp.innerHTML = raw;
        return tmp.textContent || transKey;
    }

    // Sort order for the non-interlinear ("literary") translators of one leaf/language — see
    // priorityRank above for the shared, reader-reused ranking.
    function sortRest(keys) {
        return keys.slice().sort(function (a, b) {
            var ra = priorityRank(a), rb = priorityRank(b);
            if (ra !== rb) return ra - rb;
            return translatorLabel(a).localeCompare(translatorLabel(b));
        });
    }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    }

    // --- tree rendering ---
    // Every render* function below returns null when there is nothing to show under the current
    // filter, so an empty branch/book collapses out of the tree entirely instead of showing a
    // header with no matching children (owner: filter should really hide non-matching texts, not
    // just grey out badges).

    // Owner: "фильтр не работает как надо — o показывается даже с выключенным o" — interlinearSet
    // used to mean "always shown, filter doesn't apply" (see the old matchedLeafCount comment
    // below), but that made the translator filter panel's own checkbox for these translators
    // (ru_o/en_o/bb_o/th_o, translator-types.json) a no-op lie: unchecking "o" left it showing
    // anyway. interlinearSet now only decides DISPLAY (shown first, .toc-mark-primary styling) —
    // the filter itself applies uniformly to every translator, interlinear or not.
    function leafTranslatorLinks(id, transKeys, interlinearSet, filter) {
        var interlinear = transKeys.filter(function (k) { return interlinearSet.has(k); });
        var filteredInterlinear = filter ? interlinear.filter(function (k) { return filter.has(k); }) : interlinear;
        var rest = sortRest(transKeys.filter(function (k) { return !interlinearSet.has(k); }));
        var filteredRest = filter ? rest.filter(function (k) { return filter.has(k); }) : rest;
        if (!filteredInterlinear.length && !filteredRest.length) return null;

        // Plain small marks, like prod's muted "TB"/"BS" initials next to a leaf — not filled
        // chip/badge boxes (owner: side-by-side with prod, the chip look reads as an admin panel,
        // not a canon listing).
        var frag = document.createDocumentFragment();
        filteredInterlinear.forEach(function (k) {
            var a = el('a', 'toc-mark toc-mark-primary', translatorLabel(k));
            a.href = '/' + encodeURIComponent(id) + '?translators=' + encodeURIComponent(k);
            frag.appendChild(a);
        });
        if (filteredRest.length) {
            var first = el('a', 'toc-mark', translatorLabel(filteredRest[0]));
            first.href = '/' + encodeURIComponent(id) + '?translators=' + encodeURIComponent(filteredRest[0]);
            frag.appendChild(first);
            if (filteredRest.length > 1) {
                var details = document.createElement('details');
                details.className = 'toc-more';
                var summary = document.createElement('summary');
                summary.textContent = '+' + (filteredRest.length - 1);
                details.appendChild(summary);
                filteredRest.slice(1).forEach(function (k) {
                    var a = el('a', 'toc-mark', translatorLabel(k));
                    a.href = '/' + encodeURIComponent(id) + '?translators=' + encodeURIComponent(k);
                    details.appendChild(a);
                });
                frag.appendChild(details);
            }
        }
        return frag;
    }

    // Cosmetic-only shortening for the visible Vinaya id label — the real id (used for the link's
    // href and every API call) is untouched. "pli-tv-" is redundant on every single Vinaya id;
    // "vb-" is redundant once bi-/bu- already says which Vibhaṅga it is (owner: "pli-tv-bi-vb-
    // pj1-4... нужно будет убирать vb- чтобы было просто bi-pj1-4").
    function displayId(id) {
        return id.replace(/^pli-tv-/, '').replace(/^(bu|bi)-vb-/, '$1-');
    }

    function renderLeaf(node, bookData, filter, langs) {
        var transKeys = (bookData.translations && bookData.translations[node.id]) || [];
        var interlinearSet = new Set(bookData.interlinearKeys || []);

        var li = el('li', 'toc-leaf');
        // Node id in the DOM — the only thing revealTarget() needs to find and open a node from
        // the address ("/toc/sn25"); leaves and branches share one attribute, so it looks up both
        // kinds with a single selector.
        li.dataset.tocNode = node.id;
        var heading = el('span', 'toc-leaf-heading');
        var link = el('a', 'toc-leaf-link');
        link.href = '/' + encodeURIComponent(node.id);
        link.textContent = displayId(node.id);
        heading.appendChild(link);
        // Title as plain text, not part of the link — prod shows the id as the only colored/
        // underlined element on the row, the title itself is plain body text. A leading "N. " on a
        // LEAF's own title (Vinaya Khandhaka chapters carry one, e.g. "1. Mahākhandhaka") is just
        // corpus numbering clutter here, not part of the name — strip it (a branch/vagga heading's
        // own "N. Name" is left alone, that numbering is prod's own convention there).
        var title = (node.title || '').trim().replace(/^\d+\.\s*/, '');
        heading.appendChild(document.createTextNode(' '));
        // lang="pi" alone (no "pli-lang" class) is enough for paliLookup.js's click delegation
        // (closest('.pli-lang, [lang="pi"]') matches either) — without it a click on the sutta's
        // Pali title did nothing (owner: "в toc не работает словарь"). The class is deliberately
        // skipped: reader/css/uiextra.css has `[class*="-lang"]{display:block}`, a substring rule
        // that also matches "pli-lang" and forced this span onto its own line, splitting the id
        // and title that used to sit on one line (owner: "верни чтобы были в одну строку") — the
        // same landmine leafTranslatorLinks() above already sidesteps for the same reason.
        var titleSpan = el('span', null, title);
        titleSpan.setAttribute('lang', 'pi');
        heading.appendChild(titleSpan);
        li.appendChild(heading);

        var anyLangShown = false;
        langs.forEach(function (lang) {
            var langKeys = transKeys.filter(function (k) { return k.indexOf(lang + '_') === 0; });
            if (!langKeys.length) return;
            var linksFrag = leafTranslatorLinks(node.id, langKeys, interlinearSet, filter);
            if (!linksFrag) return;
            anyLangShown = true;
            // One language's tag + its own translator marks travel together as a single group —
            // otherwise wrapping split the tag from its marks onto different lines, landing the
            // language label wherever the wrap happened to fall (owner: "переводы... что-то куда
            // сюда переносится на разные строчки").
            // NOT "toc-lang-group" — reader/css/uiextra.css has `[class*="-lang"]{display:block}`
            // (a legacy substring rule that already bit toc-filter-lang-row/toc-lang-tag earlier
            // this session) which would silently turn this flex row back into a block and kill
            // the gap between the tag and its translators. "-src-" sidesteps the collision.
            var group = el('span', 'toc-src-group');
            if (langs.length > 1) group.appendChild(el('span', 'toc-src-tag', lang));
            group.appendChild(linksFrag);
            li.appendChild(group);
        });

        // Under an active filter, a leaf with translations that simply don't match anyone
        // selected disappears entirely rather than showing as a bare, translation-less row.
        // Except when the filter is empty (nobody selected at all, see filterIsEmpty) — there
        // "nothing matches" is true for every single leaf, so this would hide the whole tree;
        // the leaf shows instead, bare (Pāli only, no badges — leafTranslatorLinks already
        // renders none for an empty filter, that part is correct).
        if (filter && !filterIsEmpty(filter) && transKeys.length && !anyLangShown) return null;
        return li;
    }

    // code/depth: which book ("sn","an","mn","dn",...) and how many branch levels below the book
    // root we are — only used to decide autoExpand in renderBranch below. Both optional/undefined
    // for callers that don't care (filter re-renders, KN sub-books forced open a different way).
    function buildTreeChildren(nodes, bookData, filter, langs, code, depth) {
        var ul = el('ul', 'toc-tree');
        var any = false;
        nodes.forEach(function (node) {
            var li = node.type === 'leaf'
                ? renderLeaf(node, bookData, filter, langs)
                : renderBranch(node, bookData, filter, langs, code, depth);
            if (li) { ul.appendChild(li); any = true; }
        });
        return any ? ul : null;
    }

    function renderBranch(node, bookData, filter, langs, code, depth) {
        var childList = buildTreeChildren(node.children, bookData, filter, langs, code, (depth || 0) + 1);
        if (!childList) return null;
        childList.classList.add('toc-children');
        childList.classList.add('d-none');

        var li = el('li', 'toc-branch');
        li.dataset.tocNode = node.slug; // see renderLeaf
        var header = el('div', 'toc-branch-header');
        var toggle = el('button', 'toc-toggle', '+');
        toggle.type = 'button';
        toggle.setAttribute('aria-expanded', 'false');
        header.appendChild(toggle);
        header.appendChild(el('span', 'toc-branch-title', node.title));
        li.appendChild(header);
        li.appendChild(childList);

        // Owner: clicking a saṁyutta's "+" should open every vagga inside it at once, not one
        // vagga at a time — same for AN's nipātas, and for MN/DN's own first branch level
        // (paññāsa/vagga). SN's outer vagga-samyutta grouping (depth 0) is just structural, not a
        // real "chapter" — stays a plain single-level toggle; its samyuttas (depth 1) get the
        // full expand instead.
        var autoExpand = (code === 'sn' && depth === 1) || (['an', 'mn', 'dn'].indexOf(code) !== -1 && !depth);

        function setExpanded(willShow) {
            childList.classList.toggle('d-none', !willShow);
            toggle.textContent = willShow ? '−' : '+';
            toggle.setAttribute('aria-expanded', String(willShow));
            expandedBranches[node.slug] = willShow;
        }

        function open() {
            setExpanded(true);
            if (autoExpand) expandAll(li);
        }

        header.addEventListener('click', function () {
            if (childList.classList.contains('d-none')) open();
            else setExpanded(false);
        });

        // Restore this branch's own open/closed state from before the last rebuild (see
        // expandedBranches above) — a plain rebuild-time re-open, not a click, but autoExpand
        // still needs to cascade the same way it does on click, or a re-opened saṁyutta/nipāta
        // would come back with its own vaggas collapsed again.
        if (expandedBranches[node.slug]) open();
        return li;
    }

    function expandAll(rootEl) {
        rootEl.querySelectorAll('.toc-children').forEach(function (ul) { ul.classList.remove('d-none'); });
        rootEl.querySelectorAll('.toc-toggle').forEach(function (btn) {
            btn.textContent = '−';
            btn.setAttribute('aria-expanded', 'true');
        });
    }

    function bookHasMatch(bookData, filter) {
        if (!filter) return true;
        return matchedLeafCount(bookData, filter) > 0;
    }

    // How many texts in this book actually match the current filter — used to replace a book's
    // static total ("34") with the real filtered count while a filter is active (owner:
    // "количество текстов вообще не поменялось... хотя в дигха никае только два перевода, а
    // написано 34"). Same rule as the per-leaf badges (leafTranslatorLinks): the filter applies
    // uniformly, interlinear translators included — see the comment there for why.
    function matchedLeafCount(bookData, filter) {
        var translations = bookData.translations || {};
        var count = 0;
        Object.keys(translations).forEach(function (id) {
            if (translations[id].some(function (k) { return filter.has(k); })) count++;
        });
        return count;
    }

    // Returns the fetch promise so a caller that needs the rendered tree (revealTarget) can wait
    // for it; the plain click path just ignores the return value as before.
    function renderBookTree(bodyEl, code, langs, filter) {
        bodyEl.innerHTML = '';
        bodyEl.appendChild(el('div', 'toc-loading', uiIsRu() ? 'Загрузка…' : 'Loading…'));
        // The rows name their translators (translatorLabel) in priority order (sortRest): a tree that came
        // before translators.json showed raw keys ("en_thanissaro") until the next render.
        return Promise.all([fetchBook(code, langs), ensureTranslatorNames(), ensureTranslatorPriority()]).then(function (r) {
            var bookData = r[0];
            bodyEl.innerHTML = '';
            var ul = buildTreeChildren(bookData.tree, bookData, filter, langs, code, 0);
            if (ul) {
                bodyEl.appendChild(ul);
            } else {
                bodyEl.appendChild(el('div', 'toc-empty', uiIsRu() ? 'Нет текстов у выбранных переводчиков.' : 'No texts for the selected translators.'));
            }
        }).catch(function (e) {
            bodyEl.innerHTML = '';
            bodyEl.appendChild(el('div', 'toc-error', (uiIsRu() ? 'Не удалось загрузить: ' : 'Failed to load: ') + e.message));
        });
    }

    // --- translator filter panel ---
    // Compact by design (owner: the old panel ate the whole first screen): per language, only the
    // top few translators by text count show directly, the rest sit behind a native <details>
    // "ещё" disclosure — no custom dropdown JS needed for that.
    var TOP_N_VISIBLE = 5;

    function renderFilterPanel(panelEl, langs, onChange, onPatimokkhaChange) {
        panelEl.innerHTML = '';
        var filter = readTranslatorFilter();

        // Seeds the filter set from "everyone currently checked" (== everyone, while filter is
        // still null) the first time ANYTHING here gets toggled — individual item or a language's
        // master checkbox alike.
        function seedFilterIfNull() {
            if (filter) return;
            filter = new Set();
            panelEl.querySelectorAll('.toc-filter-checkbox[data-trans-key]').forEach(function (other) {
                if (other.checked) filter.add(other.dataset.transKey);
            });
        }

        var searchInput = document.createElement('input');
        searchInput.type = 'search';
        searchInput.className = 'toc-filter-search';
        searchInput.placeholder = uiIsRu() ? 'Найти переводчика…' : 'Find a translator…';
        panelEl.appendChild(searchInput);
        var groupsWrap = el('div', 'toc-filter-groups');
        panelEl.appendChild(groupsWrap);

        // Independent Pātimokkha visibility switch, at the very bottom under the translator
        // lists (owner: "в самый низ под списками переводчиков просто добавим тоггл show hide
        // патимоккхи. по умолчанию он вкл") — a real on/off SWITCH (.dg-toggle-row/.dg-tgl, same
        // component quick-settings uses), not another checkbox: a checkbox here read as just
        // one more translator to filter by (owner screenshot: "кажется что это одна из опций
        // фильтра"), when it's actually a completely separate, unrelated setting.
        var pmOn = readPatimokkhaVisible();
        var pmToggle = document.createElement('button');
        pmToggle.type = 'button';
        pmToggle.className = 'dg-toggle-row toc-filter-patimokkha';
        pmToggle.setAttribute('aria-pressed', pmOn ? 'true' : 'false');
        pmToggle.appendChild(el('span', 'dg-toggle-label', uiIsRu() ? 'Показывать Патимоккху' : 'Show the Pātimokkha'));
        var pmTgl = el('span', 'dg-tgl');
        pmTgl.setAttribute('aria-hidden', 'true');
        pmToggle.appendChild(pmTgl);
        pmToggle.addEventListener('click', function () {
            var next = pmToggle.getAttribute('aria-pressed') !== 'true';
            pmToggle.setAttribute('aria-pressed', next ? 'true' : 'false');
            savePatimokkhaVisible(next);
            if (onPatimokkhaChange) onPatimokkhaChange();
        });
        panelEl.appendChild(pmToggle);

        // Live name search across every language at once (owner: "напечатать часть его имени...
        // сюжета в английском есть, или сабо в немецком") — filters the rows already in the DOM,
        // no server round-trip. Opens each language's "Ещё" disclosure while searching (a match
        // could be hiding in there) and hides a language entirely if nothing in it matches.
        searchInput.addEventListener('input', function () {
            var q = searchInput.value.trim().toLowerCase();
            groupsWrap.querySelectorAll('.toc-filter-group').forEach(function (groupEl) {
                var anyInGroup = false;
                groupEl.querySelectorAll('.toc-filter-item').forEach(function (item) {
                    var match = !q || item.textContent.toLowerCase().indexOf(q) !== -1;
                    item.classList.toggle('d-none', !match);
                    if (match) anyInGroup = true;
                });
                groupEl.classList.toggle('d-none', !anyInGroup);
                var details = groupEl.querySelector('.toc-filter-more');
                if (details) details.open = !!q;
            });
        });

        Promise.all([fetchJSON('/settings/translator-catalog.json'), ensureTranslatorNames(), ensureTranslatorPriority()]).then(function (results) {
            var catalog = results[0];
            groupsWrap.innerHTML = '';
            langs.forEach(function (lang) {
                // Same shared priority as the per-leaf badges (priorityRank) — not a second,
                // locally-invented ranking (owner: "приоритеты переводчиков... это настройка, она
                // должна быть глобальной").
                var keys = Object.keys(catalog[lang] || {}).sort(function (a, b) {
                    var ra = priorityRank(lang + '_' + a), rb = priorityRank(lang + '_' + b);
                    if (ra !== rb) return ra - rb;
                    return catalog[lang][b] - catalog[lang][a];
                });
                if (!keys.length) return;
                var langTransKeys = keys.map(function (k) { return lang + '_' + k; });
                var group = el('div', 'toc-filter-group');

                // Language row: name (level 2 heading) + a master checkbox to turn the whole
                // language on/off in one click (owner: "вместе с языком видимо надо оставлять
                // галочку чтобы можно было отключить всех одновременно или включить всех").
                var langRow = el('div', 'toc-filter-hdr');
                var masterCb = document.createElement('input');
                masterCb.type = 'checkbox';
                masterCb.className = 'toc-filter-checkbox toc-filter-master';
                function syncMaster() {
                    var checkedCount = langTransKeys.filter(function (tk) { return !filter || filter.has(tk); }).length;
                    masterCb.checked = checkedCount === langTransKeys.length;
                    masterCb.indeterminate = checkedCount > 0 && checkedCount < langTransKeys.length;
                }
                masterCb.addEventListener('change', function () {
                    seedFilterIfNull();
                    langTransKeys.forEach(function (tk) {
                        if (masterCb.checked) filter.add(tk); else filter.delete(tk);
                    });
                    saveTranslatorFilter(filter);
                    group.querySelectorAll('.toc-filter-checkbox[data-trans-key]').forEach(function (cb) {
                        cb.checked = masterCb.checked;
                    });
                    onChange(filter);
                });
                langRow.appendChild(masterCb);
                langRow.appendChild(el('span', 'toc-filter-title', langName(lang)));
                group.appendChild(langRow);

                function makeItem(key) {
                    var transKey = lang + '_' + key;
                    var label = el('label', 'toc-filter-item');
                    var cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.className = 'toc-filter-checkbox';
                    cb.checked = !filter || filter.has(transKey);
                    cb.dataset.transKey = transKey;
                    cb.addEventListener('change', function () {
                        seedFilterIfNull();
                        if (cb.checked) filter.add(transKey); else filter.delete(transKey);
                        saveTranslatorFilter(filter);
                        syncMaster();
                        onChange(filter);
                    });
                    label.appendChild(cb);
                    label.appendChild(document.createTextNode(' ' + translatorLabel(transKey) + ' (' + catalog[lang][key] + ')'));
                    return label;
                }

                keys.slice(0, TOP_N_VISIBLE).forEach(function (key) { group.appendChild(makeItem(key)); });
                if (keys.length > TOP_N_VISIBLE) {
                    var details = document.createElement('details');
                    details.className = 'toc-filter-more';
                    var summary = document.createElement('summary');
                    summary.textContent = uiIsRu() ? 'Ещё' : 'More';
                    details.appendChild(summary);
                    keys.slice(TOP_N_VISIBLE).forEach(function (key) { details.appendChild(makeItem(key)); });
                    group.appendChild(details);
                }
                syncMaster();
                groupsWrap.appendChild(group);
            });
        });
    }

    // --- top level ---

    // The "(N)" count is a separate, muted span — not part of the bold name text (owner: "отдели
    // счётчик от названия чтобы он был серым, отдельным... это к имени не относится"). Kept as a
    // stable node (not rebuilt from a string) so refreshFilterEffects can just update its
    // textContent later without touching the name or, for groups, the tooltip star.

    /* "/toc/mn", "/toc/sn25" — какой узел оглавления открыть. Читается из СОБСТВЕННОГО адреса,
       а не передаётся параметром: initToc() зовут из двух мест (авто-запуск при загрузке файла и
       повторный вызов из search/index.html), и адрес — то единственное, что в обоих случаях уже
       верное. Сюда же приходят бывшие заглушки /mn, /sn25 и т.п. — dg-light.js редиректит их на
       /toc/<id>. */
    // Short spellings people actually type/link for the two Pātimokkha entries (pli-tv-bu-pm /
    // pli-tv-bi-pm) — "pm"/"bipm" match the existing /pm.php and /bipm.php legacy routes
    // (dg-light.js), the rest are the variants owner asked to accept on top of those two.
    var TOC_ALIASES = {
        'pm': 'pli-tv-bu-pm', 'bu-pm': 'pli-tv-bu-pm', 'bupm': 'pli-tv-bu-pm',
        'bi-pm': 'pli-tv-bi-pm', 'bipm': 'pli-tv-bi-pm'
    };

    function targetFromPath() {
        var m = window.location.pathname.match(/^\/toc\/(.+?)\/?$/);
        if (!m) return null;
        var raw = decodeURIComponent(m[1]).toLowerCase();
        return TOC_ALIASES[raw] || raw;
    }

    // Open every collapsed branch on the way down to `node` (including its own children when it is
    // itself a branch) by clicking the SAME headers a person would — no second copy of the
    // toggle's open/close state logic (the "+/−" glyph, aria-expanded) living here.
    function openAncestors(bodyEl, node) {
        var chain = [];
        for (var p = node; p && p !== bodyEl; p = p.parentNode) {
            if (p.classList && p.classList.contains('toc-branch')) chain.push(p);
        }
        chain.reverse().forEach(function (li) {
            var kids = li.querySelector('.toc-children'); // its own child list — first in doc order
            if (kids && kids.classList.contains('d-none')) li.querySelector('.toc-branch-header').click();
        });
    }

    // Book that owns `target`: the LONGEST matching code, so "snp1.1" resolves to snp, not sn, and
    // "pli-tv-bu-vb-pj1" to pli-tv-bu-vb, not pli-tv-bu-pm. After the code, the rest must start
    // with a digit or "-" — otherwise "sn" would swallow "snp" all the same.
    function bookEntryFor(bookEntries, target) {
        var best = null;
        bookEntries.forEach(function (b) {
            var rest = target.indexOf(b.code) === 0 ? target.slice(b.code.length) : null;
            if (rest === null || (rest !== '' && !/^[\d-]/.test(rest))) return;
            if (!best || b.code.length > best.code.length) best = b;
        });
        return best;
    }

    // Twice, ~half a second apart: the page is still settling when a target opens (the home hero
    // collapses into TOC state on its own transition, ~140px above the tree), so a single scroll
    // lands that much too far down. The repeat is a no-op once nothing moved.
    var tocNoScrollUntil = 0;   // Back from the reader: the book opens again without its scroll to the title (restoreLeftPlace)
    function scrollTo(elem, block) {
        block = block || 'start';
        if (Date.now() < tocNoScrollUntil) return;
        // A reader who has started scrolling (or tapped, or pressed a key) keeps the place: the repeat pulled them back
        // to the title half a second later (owner 2026-12-09, «прыгает»)
        var userMoved = false, INPUTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
        var mark = function () { userMoved = true; };
        INPUTS.forEach(function (t) { window.addEventListener(t, mark, { capture: true, passive: true }); });
        elem.scrollIntoView({ block: block, behavior: 'smooth' });
        setTimeout(function () {
            INPUTS.forEach(function (t) { window.removeEventListener(t, mark, { capture: true }); });
            if (!userMoved) elem.scrollIntoView({ block: block, behavior: 'smooth' });
        }, 500);
    }

    function revealTarget(target, bookEntries, groupEntries, langs, filter) {
        // A whole category ("dhamma", "vinaya", "abhi") — /toc/dhamma, /toc/vinaya replace legacy
        // read.php#dhamma/#vinaya (menu-links.json, "Dhamma.gift Сутты"/"Патимоккха"): just scroll
        // to the section header, everything under it is already rendered (categories aren't lazy).
        var catEl = document.getElementById('toc-category-' + target);
        if (catEl) { scrollTo(catEl); return; }
        // A whole collection ("kn") — its row holds book headers only, nothing to fetch.
        var group = groupEntries.filter(function (g) { return g.group.code === target; })[0];
        if (group) {
            group.bodyEl.classList.remove('d-none');
            scrollTo(group.groupEl);
            return;
        }
        var entry = bookEntryFor(bookEntries, target);
        if (!entry) return;
        // A book INSIDE a collection ("dhp" under "kn") sits in that collection's collapsed body —
        // open it first, or the row we are about to scroll to is display:none.
        groupEntries.forEach(function (g) {
            if (g.codes.indexOf(entry.code) !== -1) g.bodyEl.classList.remove('d-none');
        });
        if (!entry.bodyEl) { scrollTo(entry.bookEl); return; } // single-page book — the row IS the link
        // patimokkha: a click opens it - unless it is already open (left open earlier in this visit), where the click closed it
        // and the history row came to the bare contents (owner 2026-11-13)
        if (entry.singlePage) {
            var pmBody = entry.bookEl.querySelector('[data-toc-book-body]');
            var wasOpen = pmBody && !pmBody.classList.contains('d-none');
            // the contents wait unseen for the place (search/index.html dgPmPlacing; insertFragment shows them)
            if (!wasOpen && window.dgPmPlacing) window.dgPmPlacing(pmSideOf(entry.bookEl.querySelector('[data-toc-book-body]')));
            // the rows below wait unseen for the fragment, as for a book's tree below (nightly CLS 0.11 on /ru/toc/bipm, phone)
            if (!wasOpen) { pmShowBelow = hideBelow(entry); setTimeout(function () { if (pmShowBelow) { pmShowBelow(); pmShowBelow = null; } }, 6000); }
            if (!wasOpen) entry.headerEl.click();
            // a reader's place there: straight to it, no smooth scroll to the title first - the two fought (up, then down) on a phone
            // (owner 2026-11-13: «вниз, вверх уходит… сразу открылось на нужном месте»); insertFragment holds it on a fresh open
            var place = pmBody ? (pmPlace()[pmSideOf(pmBody)] || {}) : {};
            if (!place.at && place.b == null) { scrollTo(entry.bookEl); return; }
            if (wasOpen) {
                var el = pmAnchor(pmBody, place);
                if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.pageYOffset - (window.innerHeight / 3 - (place.dy || 0)), behavior: 'instant' });
            }
            return;
        }
        // the fetched tree is taller than the screen: the rows below wait unseen for it (hideBelow)
        var show = entry.bodyEl.dataset.loaded ? function () {} : hideBelow(entry);
        entry.bodyEl.classList.remove('d-none');
        var loaded = entry.bodyEl.dataset.loaded
            ? Promise.resolve()
            : renderBookTree(entry.bodyEl, entry.code, langs, filter);
        entry.bodyEl.dataset.loaded = 'tree';
        // Scrolling waits for the tree: the fetched subtree is taller than the whole viewport, so
        // scrolling to the header first and inserting the tree after it leaves the header far above.
        loaded.then(function () {
            var node = target === entry.code
                ? null
                : entry.bodyEl.querySelector('[data-toc-node="' + target.replace(/"/g, '\\"') + '"]');
            // SN and AN from the reader: the chapter (saṁyutta / nipāta) with its vaggas folded and the reader's vagga marked,
            // not every vagga of it unfolded (owner 2026-12-10: «портянка… компактно, подсветили главу, из которой он вышел»);
            // the next and previous texts are the reader's arrows, the contents are for going a level up
            // (owner 2026-12-10: MN, DN, KN the same — every book with chapters to fold)
            if (node && node.classList.contains('toc-leaf')) {
                var vagga = node.parentNode.closest('.toc-branch');
                var chain = [];
                for (var p = vagga && vagga.parentNode; p && p !== entry.bodyEl; p = p.parentNode) {
                    if (p.classList && p.classList.contains('toc-branch')) chain.unshift(p);
                }
                // SN: its outer grouping (Sagāthāvagga…) is no chapter; a book with vaggas only (DN, Snp): the book itself
                var chapter = entry.code === 'sn' ? chain[1] : (chain[0] || (vagga ? entry.bodyEl : null));
                if (vagga && chapter) {
                    var setOpen = function (li, on) {
                        var kids = li.querySelector('.toc-children'), tg = li.querySelector('.toc-toggle');
                        kids.classList.toggle('d-none', !on);
                        tg.textContent = on ? '−' : '+';
                        tg.setAttribute('aria-expanded', String(on));
                    };
                    chain.forEach(function (li) { setOpen(li, true); });
                    // every vagga of the chapter folded: the branches that hold texts themselves
                    [chapter].concat([].slice.call(chapter.querySelectorAll('.toc-branch'))).forEach(function (li) {
                        if (li !== chapter && li.querySelector(':scope > .toc-children > .toc-leaf')) setOpen(li, false);
                        else if (li !== chapter) setOpen(li, true);
                    });
                    vagga.classList.add('toc-here');
                    node.classList.add('toc-here');
                    // the chapter's title at the top when the marked vagga is on the same screen, else the vagga in the middle
                    var head = chapter === entry.bodyEl ? entry.bookEl : chapter;
                    var far = vagga.getBoundingClientRect().top - head.getBoundingClientRect().top > window.innerHeight * 0.6;
                    scrollTo(far ? vagga : head, far ? 'center' : 'start');
                    requestAnimationFrame(function () { requestAnimationFrame(show); });
                    return;
                }
            }
            if (node) openAncestors(entry.bodyEl, node);
            // Всё, что НИЖЕ цели, раскрываем целиком (owner: "MN — значит развернуть всю никаю,
            // sn56 — значит все вагги"): пришли по прямому адресу раздела, а не листаем дерево
            // руками, так что промежуточные "+" здесь только мешают. Дерево книги уже отрисовано
            // целиком (buildTreeChildren), expandAll лишь снимает d-none — лишних запросов нет.
            expandAll(node || entry.bodyEl);
            scrollTo(node || entry.bookEl);
            // Came from the reader (/toc/<suttaId>): flash the exact leaf so the eye finds it.
            // Only a real leaf, not a whole book/vagga target, and the class self-removes after
            // the CSS fade so a later rebuild (openAll etc.) never finds a stale highlight.
            if (node && node.classList.contains('toc-leaf')) {
                node.classList.add('toc-target');
                setTimeout(function () { node.classList.remove('toc-target'); }, 2600);
            }
            requestAnimationFrame(function () { requestAnimationFrame(show); });
        }).catch(show);
    }

    function renderTopLevel() {
        container.innerHTML = '';
        container.appendChild(el('div', 'toc-loading', uiIsRu() ? 'Загрузка…' : 'Loading…'));

        var langs = readReadingLangs();
        var filter = readTranslatorFilter();
        var target = targetFromPath();
        ensureTranslatorPriority(); // warm the cache — leaf badges (sortRest) need it too, not just the filter panel

        fetchTopLevel().then(function (data) {
            container.innerHTML = '';

            var layout = el('div', 'toc-layout');
            var main = el('div', 'toc-main');
            var aside = el('div', 'toc-aside');
            layout.appendChild(main);
            layout.appendChild(aside);
            container.appendChild(layout);

            var asideOpen = readAsideOpenPref();
            var asideToggle = el('button', 'toc-aside-title toc-aside-toggle');
            asideToggle.type = 'button';
            var asideToggleIcon = el('span', 'toc-toggle', asideOpen ? '−' : '+');
            asideToggle.appendChild(asideToggleIcon);
            asideToggle.appendChild(document.createTextNode(' ' + (uiIsRu() ? 'Фильтр переводчиков' : 'Translator filter')));
            aside.appendChild(asideToggle);
            var asideBody = el('div', 'toc-aside-body');
            asideBody.classList.toggle('d-none', !asideOpen);
            aside.appendChild(asideBody);
            asideToggle.addEventListener('click', function () {
                asideOpen = !asideOpen;
                saveAsideOpenPref(asideOpen);
                asideBody.classList.toggle('d-none', !asideOpen);
                asideToggleIcon.textContent = asideOpen ? '−' : '+';
            });

            // Filter is a silent, persistent localStorage setting — without this, unchecking a
            // few boxes while exploring quietly narrows the WHOLE tree on every future visit with
            // no visible cause (owner: got confused when Sujato/Russian just stopped appearing).
            var resetRow = el('div', 'toc-filter-reset d-none');
            var resetLink = el('a', null, uiIsRu() ? 'Фильтр активен — сбросить' : 'Filter active — reset');
            resetLink.href = '#';
            resetRow.appendChild(resetLink);
            asideBody.appendChild(resetRow);
            var filterPanel = el('div', 'toc-filter-panel');
            asideBody.appendChild(filterPanel);

            var bookEntries = []; // { bookEl, bodyEl, headerEl, book, code, singlePage }
            var groupEntries = []; // { headerEl, group, codes }
            var matchedCounts = {}; // code -> matched leaf count under the current filter

            // Applies the standalone Pātimokkha toggle (see readPatimokkhaVisible above) to the
            // two singlePage rows — called from BOTH branches of refreshFilterEffects below, last,
            // so it always wins regardless of what the translator filter just did to other books.
            function applyPatimokkhaVisibility() {
                var visible = readPatimokkhaVisible();
                bookEntries.forEach(function (b) {
                    if (!b.singlePage) return;
                    b.bookEl.classList.toggle('d-none', !visible);
                });
                updateCategoryVisibility();
            }

            function refreshFilterEffects() {
                resetRow.classList.toggle('d-none', !filter);
                container.querySelectorAll('[data-toc-book-body]').forEach(function (bodyEl) {
                    var code = bodyEl.getAttribute('data-toc-book-body');
                    if (bodyEl.dataset.loaded === 'tree') renderBookTree(bodyEl, code, langs, filter);
                });
                // Real filtering also hides collapsed, not-yet-opened books/categories that have
                // no matching text at all — not just badges inside an already-open book (owner:
                // "нужно чтобы все остальные тексты никаи и тк скрылись"). Coverage is derived
                // from the same per-book endpoint "expand all" already uses, just without
                // building the DOM tree.
                if (!filter || filterIsEmpty(filter)) {
                    bookEntries.forEach(function (b) {
                        b.bookEl.classList.remove('d-none');
                        if (b.countEl) b.countEl.textContent = '(' + b.book.count + ')';
                    });
                    groupEntries.forEach(function (g) {
                        g.countEl.textContent = '(' + visibleGroupCount(g.group) + ')';
                        g.headerEl.closest('.toc-book').classList.remove('d-none');
                    });
                    applyPatimokkhaVisibility();
                    return;
                }
                // Every book's "(N)" switches from its static total to how many of ITS texts
                // actually match — the static number never moved with the filter before (owner:
                // "количество текстов вообще не поменялось... хотя в дигха никае только два
                // перевода, а написано 34"). Group totals (Khuddaka) wait for every member book's
                // count via Promise.all, then sum once, instead of flickering per-book.
                // Only count + existence change here — NOT expand state. A book the user never
                // opened stays closed (just its header count updates, and it disappears if
                // nothing in it matches); a book already open was already re-rendered in place by
                // the loop above, so it keeps whatever the user had expanded inside it too. Owner:
                // "что пользователь развернул, то и остаётся развёрнутым... а то очень
                // непредсказуемое поведение" — auto-opening everything on every filter tweak was
                // exactly that unpredictability, even though it came from an earlier, well-meant
                // request to make the filter's effect obviously visible.
                var pending = bookEntries.map(function (b) {
                    if (b.singlePage) {
                        // Pātimokkha has no per-book tree to check matches against (no
                        // translator's own work in it — see readPatimokkhaVisible above), so the
                        // translator filter simply doesn't apply to it either way; its own
                        // visibility is decided solely by applyPatimokkhaVisibility() below.
                        return Promise.resolve();
                    }
                    return fetchBook(b.code, langs).then(function (bookData) {
                        var count = matchedLeafCount(bookData, filter);
                        matchedCounts[b.code] = count;
                        b.bookEl.classList.toggle('d-none', count === 0);
                        b.countEl.textContent = '(' + count + ')';
                        updateCategoryVisibility();
                    });
                });
                Promise.all(pending).then(function () {
                    groupEntries.forEach(function (g) {
                        var total = g.codes.reduce(function (sum, code) { return sum + (matchedCounts[code] || 0); }, 0);
                        g.countEl.textContent = '(' + total + ')';
                        g.headerEl.closest('.toc-book').classList.toggle('d-none', total === 0);
                    });
                    applyPatimokkhaVisibility();
                });
            }
            function updateCategoryVisibility() {
                container.querySelectorAll('.toc-category').forEach(function (catEl) {
                    var anyVisible = Array.from(catEl.querySelectorAll('.toc-book')).some(function (b) {
                        return !b.classList.contains('d-none');
                    });
                    catEl.classList.toggle('d-none', !anyVisible);
                });
            }

            function onFilterChange(newFilter) {
                filter = newFilter;
                refreshFilterEffects();
                // Owner: "покажи бабл, что ни одного переводчика не выбрано, показаны пали
                // тексты" — the tree itself now recovers on its own (see filterIsEmpty above),
                // but that recovery is silent; without this a user who just unchecked the last
                // box would have no idea why the translator badges disappeared everywhere.
                if (filterIsEmpty(newFilter) && typeof window.showBubbleNotification === 'function') {
                    window.showBubbleNotification(uiIsRu()
                        ? 'Ни один переводчик не выбран — показаны только пали тексты'
                        : 'No translator selected — showing Pāli texts only');
                }
            }
            renderFilterPanel(filterPanel, langs, onFilterChange, applyPatimokkhaVisibility);
            resetLink.addEventListener('click', function (e) {
                e.preventDefault();
                localStorage.removeItem('dhammaTranslatorFilter');
                filter = null;
                renderFilterPanel(filterPanel, langs, onFilterChange, applyPatimokkhaVisibility);
                refreshFilterEffects();
            });

            // One book row — used both directly under a category and nested inside a group
            // (Khuddaka Nikāya's own books). Pushes into the shared bookEntries so filter/expand-
            // all logic (which queries by [data-toc-book-body] under the whole container) reaches
            // it regardless of nesting depth.
            // autoExpandFull: KN's sub-books ("для кн по книгам разворачивать сразу", owner) show
            // their whole tree open the moment the book itself is opened — no per-vagga clicking.
            // Only passed true by renderGroupRow below; plain top-level books keep the normal
            // click-through-each-level behavior.
            function renderBookRow(book, parentEl, autoExpandFull) {
                var bookEl = el('div', 'toc-book');
                // Patimokkha (pli-tv-bu-pm/pli-tv-bi-pm) — no per-rule tree to fetch (it's one
                // combined recitation document), but unlike a plain singlePage link it expands
                // INLINE right here (matches prod's read.php, which shows the rule text on the
                // page itself, not the reader) instead of navigating away. Rule links inside the
                // fetched fragment (Vibhaṅga / self pm-anchor) still legitimately open the reader —
                // only this top-level entry point stays in place. See fetchPatimokkhaFragment above.
                var patimokkhaMatch = book.singlePage && book.singlePage.match(/^pli-tv-(bu|bi)-pm$/);
                var patimokkhaSide = patimokkhaMatch ? patimokkhaMatch[1] : null;
                if (book.singlePage && !patimokkhaSide) {
                    var directLink = el('a', 'toc-book-header toc-book-link');
                    directLink.href = '/' + encodeURIComponent(book.singlePage);
                    directLink.appendChild(document.createTextNode(book.label[uiIsRu() ? 'ru' : 'en']));
                    bookEl.appendChild(directLink);
                    parentEl.appendChild(bookEl);
                    bookEntries.push({ bookEl: bookEl, bodyEl: null, headerEl: directLink, countEl: null, book: book, code: book.code, singlePage: book.singlePage });
                    return;
                }
                var bookHeader = el('button', 'toc-book-header');
                bookHeader.type = 'button';
                bookHeader.appendChild(document.createTextNode(book.label[uiIsRu() ? 'ru' : 'en']));
                var countEl = null;
                if (!patimokkhaSide) {
                    bookHeader.appendChild(document.createTextNode(' '));
                    countEl = el('span', 'toc-count', '(' + book.count + ')');
                    bookHeader.appendChild(countEl);
                }
                var bodyEl = el('div', patimokkhaSide ? 'toc-book-body toc-patimokkha-body d-none' : 'toc-book-body d-none');
                bodyEl.setAttribute('data-toc-book-body', book.code);
                function openBookBody() {
                    bodyEl.classList.remove('d-none');
                    if (bodyEl.dataset.loaded) return;
                    if (patimokkhaSide) {
                        bodyEl.dataset.loaded = 'fragment';
                        fetchPatimokkhaFragment(patimokkhaSide).then(function (html) {
                            insertFragment(bodyEl, html);
                        }).catch(function () {
                            delete bodyEl.dataset.loaded;
                            bodyEl.textContent = uiIsRu() ? 'Не удалось загрузить текст.' : 'Failed to load text.';
                        });
                    } else {
                        bodyEl.dataset.loaded = 'tree';
                        var loaded = renderBookTree(bodyEl, book.code, langs, filter);
                        if (autoExpandFull) loaded.then(function () { expandAll(bodyEl); });
                    }
                }
                bookHeader.addEventListener('click', function () {
                    var willShow = bodyEl.classList.contains('d-none');
                    expandedBooks[book.code] = willShow;
                    // opened by the reader (a tap, or /toc/pm): it goes to the history - settings.js saveToHistory keeps one
                    // Pātimokkha entry; a Pātimokkha left open and drawn again with the contents is not a new reading
                    if (willShow && patimokkhaSide && typeof window.dgSaveToHistory === 'function') {
                        // the entry is the address alone: the router does not take /toc/bipm#rule (it opened the bare contents); the place
                        // is kept apart (pmSave) and brought back when the Pātimokkha opens
                        window.dgSaveToHistory(patimokkhaSide, new URL('/toc/' + (patimokkhaSide === 'bu' ? 'bupm' : 'bipm'), location.origin));
                    }
                    // The address follows the open Pātimokkha (/toc/bipm), so a reload (pull to refresh, the browser's Reload) brings
                    // it back open at the reader's place rather than the bare contents (owner 2026-11-13: «нажимаю Обновить —
                    // чистая страница»); closing it gives the contents' address back
                    if (patimokkhaSide) {
                        var tocBase = location.pathname.replace(/\/toc(\/.*)?$/, '/toc');
                        try { history.replaceState(history.state, '', (willShow ? tocBase + '/' + (patimokkhaSide === 'bu' ? 'bupm' : 'bipm') : tocBase) + location.search); } catch (e) { /* stays */ }
                    }
                    if (willShow) openBookBody();
                    else bodyEl.classList.add('d-none');
                });
                bookEl.appendChild(bookHeader);
                bookEl.appendChild(bodyEl);
                parentEl.appendChild(bookEl);
                // singlePage stays set (not nulled) for patimokkha rows too, even though they now
                // render inline here: the filter-count pass below (bookEntries.map -> if
                // (b.singlePage) skip) still can't fetch a per-rule tree for these, same as before.
                bookEntries.push({ bookEl: bookEl, bodyEl: bodyEl, headerEl: bookHeader, countEl: countEl, book: book, code: book.code, singlePage: book.singlePage || null });
                // Restore this book's open/closed state from before the last rebuild (see
                // expandedBooks above), same reasoning as renderBranch's own restore.
                if (expandedBooks[book.code]) openBookBody();
            }

            // One expand-per-book step, shared by every "Expand all" trigger (category-level and,
            // in principle, reusable for a future per-group one) — fetch if not loaded yet, then
            // force every branch open.
            function expandBookRow(book) {
                var patimokkhaSide = book.singlePage && book.singlePage.match(/^pli-tv-(bu|bi)-pm$/);
                if (book.singlePage && !patimokkhaSide) return;
                var bodyEl = container.querySelector('[data-toc-book-body="' + book.code + '"]');
                if (!bodyEl) return;
                bodyEl.classList.remove('d-none');
                if (bodyEl.dataset.loaded) {
                    if (!patimokkhaSide) expandAll(bodyEl);
                    return;
                }
                if (patimokkhaSide) {
                    bodyEl.dataset.loaded = 'fragment';
                    fetchPatimokkhaFragment(patimokkhaSide[1]).then(function (html) {
                        insertFragment(bodyEl, html);
                    }).catch(function () { delete bodyEl.dataset.loaded; });
                    return;
                }
                bodyEl.dataset.loaded = 'tree';
                fetchBook(book.code, langs).then(function (bookData) {
                    bodyEl.innerHTML = '';
                    var ul = buildTreeChildren(bookData.tree, bookData, filter, langs);
                    if (ul) bodyEl.appendChild(ul);
                    expandAll(bodyEl);
                });
            }

            // Khuddaka Nikāya (and any future Nikāya-level group) — a peer of DN/MN/SN/AN, not a
            // flattened list of its member books (owner: "кн это отдельное собрание как дн мн сн
            // ан", matches prod's read.php where Khuddaka is its own collapsible heading). Same
            // big/bold/underlined heading as a book row; its body holds its OWN nested book list,
            // built eagerly (cheap — just headers, no tree fetch) so filter/expand-all reach it
            // even before the user opens it.
            function renderGroupRow(group, parentEl) {
                var visibleSubBooks = group.books.filter(function (b) {
                    return b.tier === 'default' || extraTierUnlocked(group.extraScopeCodes);
                });
                if (!visibleSubBooks.length) return [];

                var groupEl = el('div', 'toc-book toc-group');
                var groupHeader = el('button', 'toc-book-header');
                groupHeader.type = 'button';
                groupHeader.appendChild(document.createTextNode(group.label[uiIsRu() ? 'ru' : 'en']));
                groupHeader.appendChild(document.createTextNode(' '));
                var countEl = el('span', 'toc-count', '(' + visibleGroupCount(group) + ')');
                groupHeader.appendChild(countEl);
                // Asterisk (prod's own convention for "not the complete collection", settings/
                // index.html ABHI_MARK) — grouped with the count, same muted gray, not part of the
                // name. Tooltip lists exactly which books are currently included, read live off the
                // same visibleSubBooks the row itself renders (i.e. off the search-scope setting),
                // not a hardcoded description — a real Bootstrap tooltip (same pattern as the scope
                // asterisk in search/index.html), not a bare title attribute (owner: "какие
                // включены те и показывает... сделай её bootstrap тултипом а не тайтлом").
                if (group.hasExtra && !extraTierUnlocked(group.extraScopeCodes)) {
                    groupHeader.appendChild(document.createTextNode(' '));
                    var star = document.createElement('span');
                    star.className = 'toc-count toc-count-star';
                    star.textContent = '*';
                    // No "Shown:"/"Показаны:" label — the list speaks for itself (owner: "это же и
                    // так понятно, что это такое"). data-bs-custom-class reuses the SAME themed
                    // tooltip class the scope-info asterisk already defines (search/index.html,
                    // .dg-scope-tooltip — it overrides bootstrap's always-black tooltip vars for
                    // both themes), so this one follows light/dark too instead of bootstrap's
                    // hardcoded black (owner: "покажи на скриншоте тёмная тема, хотя светлая").
                    var names = visibleSubBooks.map(function (b) { return b.label[uiIsRu() ? 'ru' : 'en']; }).join(', ');
                    star.setAttribute('data-bs-toggle', 'tooltip');
                    star.setAttribute('data-bs-placement', 'bottom');
                    star.setAttribute('data-bs-custom-class', 'dg-scope-tooltip');
                    star.setAttribute('data-bs-title', names +
                        (uiIsRu() ? '. Остальные книги Кхуддака-никаи включаются в настройках поиска.' : '. The rest of Khuddaka Nikāya can be enabled in search settings.'));
                    groupHeader.appendChild(star);
                    if (window.bootstrap && window.bootstrap.Tooltip) new window.bootstrap.Tooltip(star);
                }
                var bodyEl = el('div', 'toc-book-body d-none');
                groupHeader.addEventListener('click', function () {
                    var willShow = bodyEl.classList.contains('d-none');
                    expandedBooks[group.code] = willShow;
                    bodyEl.classList.toggle('d-none', !willShow);
                });
                var subBooksEl = el('div', 'toc-books');
                visibleSubBooks.forEach(function (b) { renderBookRow(b, subBooksEl, true); });
                bodyEl.appendChild(subBooksEl);
                groupEl.appendChild(groupHeader);
                groupEl.appendChild(bodyEl);
                parentEl.appendChild(groupEl);
                // Restore this group's own open/closed state, same reasoning as renderBookRow's.
                if (expandedBooks[group.code]) bodyEl.classList.remove('d-none');
                groupEntries.push({ groupEl: groupEl, bodyEl: bodyEl, headerEl: groupHeader, countEl: countEl, group: group, codes: visibleSubBooks.map(function (b) { return b.code; }) });
                return visibleSubBooks;
            }

            data.categories.forEach(function (cat) {
                var visibleBooks = cat.books.filter(function (book) {
                    return book.tier === 'default' || extraTierUnlocked(cat.extraScopeCodes);
                });
                var groups = cat.groups || [];
                if (!visibleBooks.length && !groups.length) return;

                var catEl = el('div', 'toc-category');
                // "toc-category-" prefix, not the bare code — defensive against a future book/
                // group code ever colliding with "dhamma"/"vinaya"/"abhi" (see revealTarget below,
                // the /toc/dhamma, /toc/vinaya legacy read.php#dhamma/#vinaya replacement).
                catEl.id = 'toc-category-' + cat.category;
                var catHeader = el('div', 'toc-category-header');
                // Chunky square toggle — same affordance prod uses for its one top-level
                // "Dhamma"/collapse-all control (id="collapseAll" in read.php); individual
                // nikāya/vagga headings below stay icon-free, same as prod (the underlined
                // heading text itself is the click target there).
                var expandBtn = el('button', 'toc-expand-all-btn', '+');
                expandBtn.type = 'button';
                expandBtn.title = uiIsRu() ? 'Развернуть всё' : 'Expand all';
                catHeader.appendChild(expandBtn);
                catHeader.appendChild(el('h3', null, cat.label[uiIsRu() ? 'ru' : 'en']));
                catEl.appendChild(catHeader);

                var booksEl = el('div', 'toc-books');
                visibleBooks.forEach(function (book) { renderBookRow(book, booksEl); });
                var expandable = visibleBooks.slice();
                groups.forEach(function (group) {
                    expandable = expandable.concat(renderGroupRow(group, booksEl));
                });
                catEl.appendChild(booksEl);

                // "Expand all" for a category — one parallel fetch per book (each tree file is
                // small, see dg-light.js), not one heavy batch endpoint: see plan's rationale.
                // Reaches into group sub-books too (expandable includes them). Toggles back to a
                // "Collapse all" on a second click — it only ever expanded before (owner: "сейчас
                // можно только развернуть").
                var categoryExpanded = false;
                expandBtn.addEventListener('click', function () {
                    categoryExpanded = !categoryExpanded;
                    expandBtn.textContent = categoryExpanded ? '−' : '+';
                    expandBtn.title = categoryExpanded
                        ? (uiIsRu() ? 'Свернуть всё' : 'Collapse all')
                        : (uiIsRu() ? 'Развернуть всё' : 'Expand all');
                    if (categoryExpanded) {
                        // Scoped to THIS category's booksEl, not the whole container — otherwise
                        // expanding e.g. Vinaya also un-hides Khuddaka's group body (it lives
                        // under Dhamma) since the old selector matched any .toc-group on the page.
                        booksEl.querySelectorAll('.toc-group .toc-book-body').forEach(function (b) { b.classList.remove('d-none'); });
                        expandable.forEach(expandBookRow);
                    } else {
                        booksEl.querySelectorAll('.toc-book-body').forEach(function (b) { b.classList.add('d-none'); });
                    }
                });

                main.appendChild(catEl);
            });

            if (filter) refreshFilterEffects();
            // Independent of the translator filter (see readPatimokkhaVisible above) — must run
            // even when there's no filter at all, or a previously OFF toggle would stay ignored
            // until the user touches something that happens to call refreshFilterEffects().
            else applyPatimokkhaVisibility();
            if (tocBackY != null && Date.now() - tocBackAt < 3000) {
                // the book left from is opened again as the address says (it stayed closed: the link was not there to come back to)
                tocNoScrollUntil = Date.now() + 3000;
                if (target) revealTarget(target, bookEntries, groupEntries, langs, filter);
                restoreLeftPlace(container); tocBackY = null; tocBackLink = null;
            }
            else if (target) revealTarget(target, bookEntries, groupEntries, langs, filter);
        }).catch(function (e) {
            container.innerHTML = '';
            container.appendChild(el('div', 'toc-error', (uiIsRu() ? 'Не удалось загрузить оглавление: ' : 'Failed to load TOC: ') + e.message));
        });
    }

    // Every leaf/translator link in the tree is a plain same-origin <a href="/sn1.1?...">, so a
    // single delegated listener on the (persistent) container catches them all, even ones
    // rendered lazily later — reuses the SPA's own dgNavigateInternal (search/index.html) instead
    // of a full page reload (owner: "нужно чтобы ссылки открывались без перезагрузки"). Reset-
    // filter link ("#") and the tooltip's own trigger aren't real navigation, skip those.
    // Same-origin check duplicated from dgNavigateInternal (not just calling it and checking the
    // return value) — we need to know BEFORE deciding whether to animate/delay, not after.
    function onContainerClick(e) {
        var a = e.target.closest('a');
        if (!a) return;
        var href = a.getAttribute('href');
        if (!href || href.charAt(0) === '#') return;
        if (typeof window.dgNavigateInternal !== 'function') return;
        var u;
        try { u = new URL(href, window.location.origin); } catch (err) { return; }
        if (u.origin !== window.location.origin) return;
        e.preventDefault();
        tocLeaveY = Math.round(window.pageYOffset);
        tocLeaveLink = { href: href, top: a.getBoundingClientRect().top };

        // Owner: "toc и фильтр переводчиков разлетались в свои стороны, в центре — сутта в
        // ридер-режиме". #reader-pane's own "grow from center" entrance lives in home.css
        // (dg-reader-enter) — triggered automatically once dgSetState('reader') below actually
        // flips the state. Play the exit first: dgSetState('reader') sets #toc-pane to
        // display:none immediately, which would otherwise cut this transition off mid-flight.
        // The exit animation (.toc-out) is played by routeFromUrl() in search/index.html.
        window.dgNavigateInternal(href);
    }

    window.initToc = function () {
        container = document.getElementById('toc-pane');
        if (!container) return;
        container.addEventListener('click', onContainerClick);
        container.addEventListener('shown.bs.collapse', trackPmCollapse);
        container.addEventListener('hidden.bs.collapse', trackPmCollapse);
        renderTopLevel();
    };

    if (!window.TOC_MANUAL_INIT) window.initToc();

    // Every label in this file is picked once, at render time, via uiIsRu() — nothing here was
    // listening for a LIVE language switch (dhamma-i18n.js's 'dhamma:languagechange', the same
    // event search/index.html's syncSiteLanguage() and reader/common.js already redraw on), so
    // the tree stayed in whichever language it was first rendered in until a full page reload
    // (owner: "в toc смена языка не применяется на лету"). A plain re-render is enough — it goes
    // through the exact same expandedBooks/expandedBranches restore as a rebuild triggered by
    // browser back (see those maps above), so open books/branches survive the language switch
    // too, not just a fresh fetch of the (small, already-cached) tree data.
    document.addEventListener('dhamma:languagechange', function () {
        if (container && document.body.classList.contains('dg-state-toc')) renderTopLevel();
    });
})();
