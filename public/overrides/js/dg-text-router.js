// Universal search/reader input classifier — shared between search/index.html (search results
// page) and reader/reader-template.html (reader page), so both boxes behave identically:
// typing a text/chapter reference opens it, anything else runs a keyword search.
//
// Ported from dhammagift/dg's scripts/opentexts.php (the legacy PHP router for the same
// input box) — see TODO.md "нюансы" for the mapping. Two differences from the PHP original:
//   1. The PHP version checks text existence itself (grep against text_indexes.txt + a
//      ranges.sh fallback). Here that check stays server-side: this module only produces a
//      normalized candidate id (for a specific text) or id-prefix (for a whole chapter/
//      category, e.g. "sn25" or a bare Vinaya rule category) — dg-light.js's `/:slug` route
//      already does the real `skeletonDB` lookup and falls back to a keyword search on its
//      own if the id turns out not to exist, exactly like the PHP fallback.
//   2. There's no dg-node equivalent of legacy `read.php`'s prebuilt table-of-contents page
//      yet, so a chapter/category id renders a minimal stub listing (see dg-light.js) instead
//      of a full TOC — same classification, simpler destination page.
(function (global) {
    'use strict';

    var VINAYA_CATS = ['pj', 'ss', 'ay', 'np', 'pc', 'pd', 'sk', 'as'];
    // Books outside the four nikāyas: the other KN books, the Abhidhamma, and the Chinese / Sanskrit / Gāndhārī
    // parallels the corpus carries (sa, ma, ea, sf, t, pdhp). Their ids are taken as they are, before any typo
    // fix: "ma1" is the Madhyama Āgama, not "mn1"; "ds1.1" is the Dhammasaṅgaṇī, not "dn1.1".
    var KN_EXTRA = ['ja', 'mil', 'tha-ap', 'thi-ap', 'vv', 'pv', 'cp', 'bv', 'ps', 'ne', 'cnd', 'mnd', 'kp', 'pe'];
    var ABHI = ['ds', 'dt', 'kv', 'patthana', 'pp', 'vb', 'ya'];
    var BOOK_ID = new RegExp('^(?:' + KN_EXTRA.concat(ABHI, ['sa', 'ma', 'ea', 'sf', 't', 'pdhp']).join('|') + ')\\d+(?:[.-]\\d+)*[a-z]?$');

    // Keyboard-layout fix (Cyrillic ЙЦУКЕН -> Latin QWERTY BY KEY POSITION, e.g. "ыт56" ->
    // "sn56") — copied from autopali.js's `ruToEn` map (same file/table the autocomplete box
    // already uses in normalizeTerm()). NOT settings.js's `cyrillicToLatin`, which is a
    // phonetic transliteration table (е.g. "ы" -> "y") and gives the wrong answer here — it
    // solves a different problem (Cyrillic word -> readable Latin spelling), not "user typed
    // Latin text while the OS keyboard was set to Russian". Duplicated here (not read off
    // `window`) because autopali.js itself loads lazily/dynamically (see settings.js), so it
    // isn't guaranteed loaded yet when a plain page submit happens.
    var RU_LAYOUT_TO_LATIN = {
        'а': 'f', 'в': 'd', 'е': 't', 'к': 'r', 'м': 'v',
        'н': 'y', 'о': 'j', 'п': 'g', 'р': 'h', 'с': 'c',
        'т': 'n', 'у': 'e', 'х': '[', 'ъ': ']', 'ы': 's',
        'ь': 'm', 'э': "'", 'ё': '`', 'я': 'z', 'ж': ';',
        'з': 'p', 'и': 'b', 'й': 'q', 'л': 'k', 'д': 'l',
        'г': 'u', 'ф': 'a', 'ц': 'w', 'ч': 'x', 'ш': 'i',
        'щ': 'o', 'б': ',', 'ю': '.', ' ': ' '
    };

    // Плоская замена символ-в-символ, без остальных шагов normalize() ниже (склейка буквы+цифры,
    // никая-опечатки и т.п. — те бессмысленны для обычного слова). Отдельная экспортируемая
    // функция — search/index.html зовёт её САМА, отдельно от classify(), для fallback "0
    // результатов -> вдруг это раскладка" (владелец: набрал "kacchapa" в русской раскладке,
    // получил "лфссрфзф", 0 совпадений — должно было само пересчитать и найти).
    function layoutFix(raw) {
        return String(raw == null ? '' : raw).replace(/[а-яё]/gi, function (ch) {
            return RU_LAYOUT_TO_LATIN[ch.toLowerCase()] || ch;
        });
    }

    // Trim, lowercase, fix the keyboard layout, join "letter <space> digit" (also covers the
    // comma/space-separated forms autopali.js's normalizeTerm() joins), normalize dot spacing,
    // then fix the same loose-prefix/typo shorthands opentexts.php fixes ("s123"/"s.123" ->
    // "sn123", "m."/"d."/"a." -> "mn"/"dn"/"an", "sm123" -> "sn123" — "m" next to "n").
    function normalize(raw) {
        var q = String(raw == null ? '' : raw).trim().toLowerCase();
        if (!q) return '';
        // the Cyrillic book typed with Latin look-alike letters or a mix of both: "CH 22.104" (Latin C, H; seen live), "Сh 1.1"
        q = q.replace(/^[a-zа-яё]{2,4}(?=\s*\d)/, function (w) {
            var cyr = w.replace(/[achmtxy]/g, function (ch) { return { a: 'а', c: 'с', h: 'н', m: 'м', t: 'т', x: 'х', y: 'у' }[ch]; });
            return /^(мн|дн|снп|сн|ан|уд|ити|дхп|тхаг|тхиг)$/.test(cyr) ? cyr : w;
        });
        // the book written in Cyrillic, "мн 61", "СН 11.20" (seen live), before the keyboard-layout fix reads it as typos
        q = q.replace(/^(мн|дн|снп|сн|ан|уд|ити|дхп|тхаг|тхиг)\s*(?=\d)/, function (m, b) {
            return { 'мн': 'mn', 'дн': 'dn', 'снп': 'snp', 'сн': 'sn', 'ан': 'an', 'уд': 'ud', 'ити': 'iti', 'дхп': 'dhp', 'тхаг': 'thag', 'тхиг': 'thig' }[b];
        });
        q = q.replace(/[а-яё]/g, function (ch) { return RU_LAYOUT_TO_LATIN[ch] || ch; });
        q = q.replace(/,/g, '.');
        q = q.replace(/\b(bu|bi)\s+(pj|ss|ay|np|pc|pd|sk|as|pm)\b/, '$1-$2');
        q = q.replace(/^(bu|bi)-vb-/, '$1-').replace(/\/+$/, ''); // the old site's "bu-vb-pc91", a trailing "/"
        q = q.replace(/([a-z])\s+(\d)/g, '$1$2');
        // "sn 1 1" / "ыт 1  1" -> "sn1.1": пробел МЕЖДУ ЦИФРАМИ означает разделитель главы и
        // сутты, ровно как точка. Раньше склеивалась только пара "буква+цифра", а второе число
        // оставалось отдельным словом ("sn1 1"), не подходило ни под один шаблон classify() и
        // уезжало в обычный поиск по строке. То же делает normalizeTerm() в autopali.js для
        // подсказок — теперь обе стороны понимают запись через пробелы одинаково.
        q = q.replace(/(\d)\s+(?=\d)/g, '$1.');
        q = q.replace(/\s*\.\s*/g, '.');
        // Одна лишняя/неверная буква между префиксом и номером ("am3.70" -> "an3.70", "sm56.11"
        // -> "sn56.11") не ловилась: opentexts.php делал это через "." как ЛЮБОЙ символ в PHP
        // regex (`\ba.\s*([\d.-]+)` и т.п.) — при переносе в JS "." по ошибке стал буквальной
        // точкой (`\.?`), а не диким символом, и вариант с НЕВЕРНОЙ второй буквой перестал
        // ловиться (только "a.70"/"a70" ловились, "am70" — уже нет; баг найден владельцем на
        // живом вводе "am3.70"). [a-z]? — тот же смысл, что и "." у PHP (любая ОДНА буква
        // между префиксом и числом), но не пятится на саму цифру, если второй буквы вообще нет
        // (PHP-оригинал так делал бы — "m3.70" через "." съело бы "3", а не букву — сюда этот
        // баг сознательно не переносил). Какую именно неверную букву ввели — не важно, всегда
        // перезаписываем на единственно верную для этого префикса (a/m/d/s -> an/mn/dn/sn).
        // Not after "-" either (like m/d/a below): "pli-tv-bu-vb-ss13", "bu-sk20" are Vinaya ids, and
        // this rule turned them into the non-existent "...-sn13"/"...-sn20" (every Saṅghādisesa and Sekhiya rule).
        q = q.replace(/(^|[^-])\bs[a-z]?\.?(\d[\d.-]*)/, '$1sn$2');
        q = q.replace(/(^|[^-])\bm[a-z]?\.?(\d[\d.-]*)/, '$1mn$2');
        q = q.replace(/(^|[^-])\bd[a-z]?\.?(\d[\d.-]*)/, '$1dn$2');
        q = q.replace(/(^|[^-])\ba[a-z]?\.?(\d[\d.-]*)/, '$1an$2');
        return q;
    }

    // Classify normalized input. Returns:
    //   { type: 'text', id[, segment][, find] } — a specific text/rule, navigate straight to it (to the
    //                                     segment, or to the first place `find` occurs).
    //   { type: 'chapter', id }        — a whole nikaya/samyutta/rule-category, no single
    //                                     text — navigate to it too, dg-light.js renders a
    //                                     stub listing (or falls back to search if empty).
    //   { type: 'search', query }      — not a recognized reference, run a keyword search.
    //   { type: 'quickmodal', tab }    — open the quick modal on this tab, no other navigation.
    //   { type: 'external', url }      — open this URL in a new tab, no navigation at all.
    //   { type: 'page', url }          — leave the SPA for one of the site's own pages.
    //   { type: 'reload' }             — the input changed a setting that only applies on the next
    //                                     render (the secret force_local switch).
    // Where the settings page actually lives in THIS build. Normally "/settings/" (the site
    // resolves the directory), but the app build rewrites every settings link to
    // "/settings/index.html" — Capacitor has no directory resolution, and a path it cannot resolve
    // falls back to the root index.html, i.e. the search page. Reading the page's own link back is
    // what keeps both builds correct without a second table here.
    function settingsUrl() {
        var link = typeof document !== 'undefined' && document.getElementById('settingsButton'); // the server runs this file too
        var href = link && link.getAttribute('href');
        return href && !/^(javascript:|#)/.test(href) ? href : '/settings/';
    }

    // A sutta's name as its Pali title is written, in one word: "Саппуриса сутта" / "Rāhula Sutta" -> "sappurisasutta" /
    // "rāhulasutta" (the search folds diacritics, so the Cyrillic "а" finds "ā"). null when it is not a name + "sutta".
    var CYR_PALI = { 'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e', 'ж': 'j', 'з': 'z', 'и': 'i', 'й': 'y',
        'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u', 'ф': 'ph', 'х': 'h',
        'ц': 'c', 'ч': 'c', 'ш': 's', 'щ': 's', 'ъ': '', 'ы': 'i', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya' };
    function titleForm(raw) {
        var m = String(raw == null ? '' : raw).trim().toLowerCase().match(/^(.+?)[\s-]*(?:сутта|сутты|сутра|sutta|sutra|sūtra)$/);
        if (!m) return null;
        var name = m[1].replace(/дж/g, 'j').replace(/[а-яё]/g, function (ch) { return CYR_PALI[ch]; }).replace(/[^a-zāīūṁṃṅñṭḍṇḷ]/g, '');
        return name.length >= 3 ? name + 'sutta' : null;
    }

    // noFind: the head of "<text> <words>" is checked as a text only, not split again. Splitting it again made
    // classify() exponential in the number of words: a pasted 25-word Pali line froze the page, and the server's
    // /:slug route runs this too.
    // ---- Other numberings of our texts (owner 2026-11-29: human numbers for people; the address stays as typed, the
    // canonical stays our id). Asked only after our own ids found nothing, so "an4.100" stays AN 4.100. The table:
    // configs/reader/refs.json (scripts/build-refs.js), served at /reader/refs.json, inside the apps too.
    //   BJT, arabic as the BJT writes it: "sn5.12.2.1", "sn-5-12-2-1", "SN 5 12 2 1", "kn-snp-1-1"
    //   PTS volume and page, the volume roman as the PTS writes it: "SN v 421", "S.v.421", "D ii 47", "Vin ii 105", "M i 56f"
    //   Khandhakas as the literature cites them, the chapter roman: "Mv I.1.1", "Mv I 6 10", "Cv V.1" (Mahāvagga I-X =
    //   kd1-kd10, Cullavagga I-XII = kd11-kd22, the section numbers are ours; "mv 10" stays the old shorthand for MN 10). Names in words ("Pārājika 1") go to the search (owner).
    var ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
    var PTS_BOOK = { d: 'dn', dn: 'dn', m: 'mn', mn: 'mn', s: 'sn', sn: 'sn', a: 'an', an: 'an', vin: 'vin' };
    // no prototype: "constructor" is a word, not an entry
    var refs = Object.create(null);   // an address or a typed number (refKey) -> { id, segment }: what the server named or resolveRef found
    function refKey(raw) {
        var q = String(raw == null ? '' : raw);
        try { q = decodeURIComponent(q); } catch (e) { /* a malformed escape: as it is */ }
        return q.trim().toLowerCase().replace(/^\/+|\/+$/g, '').replace(/^ru\//, '');
    }
    function looksLikeRef(raw) {
        var q = refKey(raw);
        // the books the table has (BJT, PTS) and the Khandhakas, so an ordinary search ("jhana 4") never loads the table
        return q.length > 0 && q.length <= 30 && (/^(?:kn[\s.-]*)?(?:dn|mn|sn|an|khp|dhp|ud|iti|snp|vv|pv|thag|thig|jat|vin|d|m|s|a)[\s.,-]*(?:\d|(?:vi|iv|v|i{1,3})[\s.,:]+\d)/.test(q)
            || /^(?:mv|cv)[\s.]*[ivx]+(?:$|[\s.,:])/.test(q));
    }
    function resolveRef(raw, table) {
        var q = refKey(raw);
        if (!q || q.length > 30 || !table) return null;
        var at = function (v) { var i = v.indexOf(':'); return i === -1 ? { id: v } : { id: v.slice(0, i), segment: v.slice(i + 1) }; };
        var k = /^(mv|cv)[\s.]*(xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i)(?:[\s.,:]+(\d+(?:[\s.,]+\d+){0,2}))?$/.exec(q);
        if (k) {
            var n = ROMAN[k[2]] || +k[2];
            if (n >= 1 && n <= (k[1] === 'mv' ? 10 : 12)) {
                var sec = k[3] ? k[3].split(/[\s.,]+/) : null;
                while (sec && sec.length < 3) sec.push('1');
                return { id: 'pli-tv-kd' + (k[1] === 'mv' ? n : n + 10), segment: sec ? sec.join('.') : undefined };
            }
        }
        var b = /^(?:kn[\s.-]*)?([a-z]+)[\s.-]*(\d+(?:[\s.,-]+\d+)*)$/.exec(q);
        var hit = b && table[b[1] + b[2].split(/[\s.,-]+/).join('.')];
        if (hit) return at(hit);
        var p = /^(dn|mn|sn|an|vin|d|m|s|a)[\s.,]*(vi|iv|v|i{1,3})[\s.,:]+(\d{1,4})\s*(?:ff?\.?)?$/.exec(q);
        if (p) {
            // a page no line starts on (a long line runs over it): the page before
            for (var page = +p[3]; page > 0 && page > +p[3] - 4; page--) {
                hit = table['pts:' + PTS_BOOK[p[1]] + ROMAN[p[2]] + '.' + page];
                if (hit) return at(hit);
            }
        }
        return null;
    }
    var refTable = null;
    // the browser: an address or a search the router did not know -> the text it names, or null (the table is loaded once,
    // only when asked: a person who never types such a number never downloads it)
    function findRef(raw) {
        var q = refKey(raw);
        if (refs[q]) return Promise.resolve(refs[q]);
        if (!looksLikeRef(q) || typeof fetch !== 'function') return Promise.resolve(null);
        refTable = refTable || fetch(global.dgRefsUrl || '/reader/refs.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { refTable = null; return null; });
        return refTable.then(function (t) { var r = resolveRef(q, t); if (r) refs[q] = r; return r; });
    }
    // a page the server served by such a number names the text (dg-fastify.js, meta dg-ref)
    if (typeof document !== 'undefined' && document.querySelector) {
        var refMeta = document.querySelector('meta[name="dg-ref"]');
        if (refMeta) refs[refKey(location.pathname.split('/').pop())] = { id: refMeta.getAttribute('content'), segment: refMeta.getAttribute('data-segment') || undefined };
    }

    function classify(raw, noFind) {
        var original = String(raw == null ? '' : raw).trim();
        var known = refs[refKey(original)];
        if (known) return { type: 'text', id: known.id, segment: known.segment, ref: true };
        var exact = original.toLowerCase().replace(/\/+$/, '');
        // with a segment too ("sa1:1.1"): normalize() would make it sn1
        var bookRef = exact.match(/^([^:\s]+)(?::(\d+(?:\.\d+)*)(?:-\d+(?:\.\d+)*)?)?$/);
        if (bookRef && BOOK_ID.test(bookRef[1])) return bookRef[2] ? { type: 'text', id: bookRef[1], segment: bookRef[2] } : { type: 'text', id: bookRef[1] };
        var q = normalize(raw);
        if (!q) return { type: 'search', query: '' };

        // Bare words that mean "open this page", not "search for this word". Owner typed
        // "settings" into the search box on the phone and got «ничего не найдено по запросу
        // Settings» — a query string has no way to become a page without a rule like this one,
        // and the settings page has no other obvious entry point on a phone (the gear lives in
        // the burger menu). Same family as the "toc"/"4as" shortcuts below.
        //
        // The destination comes from the page's OWN settings link when it is there
        // (#settingsButton): a native build rewrites it (/settings/ -> /settings/index.html,
        // because Capacitor does not resolve directories, and a path it cannot resolve silently
        // loads the search page instead — the "gear opens the search page" bug this project
        // already fixed once). Reading it back keeps one source of truth for that URL.
        if (q === 'settings' || q === 'setting' || exact === 'настройки') {
            return { type: 'page', url: settingsUrl() };
        }
        // Secret switch for the local-only links (bb, ai, the local TBW mirror). These used to show
        // up for anyone whose host looked local, which in the Capacitor app is EVERYONE (its origin
        // is https://localhost) — owner: "нужно изменить логику и сделать какой-то способ включать
        // это секретно". The flag itself stays the single source of truth (?force_local=1 still
        // works); this is the quiet way in: type the word in the search box. Nothing in the UI
        // mentions it, and the words are not guessable search terms.
        if (q === 'force_local' || q === 'forcelocal') {
            try { localStorage.setItem('forceLocal', 'true'); } catch (e) { /* private mode */ }
            return { type: 'reload' };
        }
        if (q === 'force_local_off' || q === 'forcelocal_off') {
            try { localStorage.removeItem('forceLocal'); } catch (e) { /* private mode */ }
            return { type: 'reload' };
        }

        // "fav" only — NOT "history"/"favorites": those are ordinary English words a reader may
        // legitimately search the canon for, and a bare-word rule would hijack such a search
        // instead of answering it. The quick modal's first tab is already reachable as "4as".
        if (q === 'fav') {
            return { type: 'quickmodal', tab: 'tab-fav' };
        }

        // Bare-word shortcuts (owner: "в шорткатах чтобы было toc, pm, bipm, /4as, dict.dg,
        // aksharamukha, dharmamitra" — pm/bipm already existed below, this adds the rest).
        // "toc" — the navigator's own root, not a specific chapter within it (empty id, not
        // "toc" itself: a chapter id of "toc" would build the URL "/toc/toc").
        if (q === 'toc') return { type: 'chapter', id: '' };
        // "4as", "4as2".."4as4" — same destination as visiting /4as, /4as/2../4as/4 directly
        // (routeFromUrl in search/index.html): home page with one tab of the quick modal already
        // open. Order matches quickModal.js's actual tab markup: fav (history/favorites,
        // bare "4as"'s default), 4as (Four Noble Truths), memo, dpd.
        var quickModalTabMatch = q.match(/^4as([234])?$/);
        if (quickModalTabMatch) {
            var qmTabs = ['tab-fav', 'tab-4as', 'tab-memo', 'tab-dpd'];
            return { type: 'quickmodal', tab: qmTabs[quickModalTabMatch[1] ? Number(quickModalTabMatch[1]) - 1 : 0] };
        }
        // External tools — open in a new tab, no SPA navigation at all.
        var EXTERNAL_SHORTCUTS = {
            __proto__: null, // "constructor" is a word, not a shortcut
            'dict.dg': 'https://dict.dhamma.gift',
            'aksharamukha': 'https://www.aksharamukha.com/',
            'dharmamitra': 'https://dharmamitra.org/'
        };
        if (EXTERNAL_SHORTCUTS[q]) return { type: 'external', url: EXTERNAL_SHORTCUTS[q] };

        // "id:segment" — a pasted citation ("pli-tv-kd2:1.4.4", "dn22:2.2", "sn56.11:1.1"): when the part
        // before the colon is a text, open that text and scroll to the segment. Text ids only —
        // "sn56:11" (chapter:sutta shorthand, handled below) has a chapter before the colon.
        var segMatch = q.match(/^([^:\s]+):(\d+(?:\.\d+)*(?:-\d+(?:\.\d+)*)?)$/);
        if (segMatch) {
            var base = classify(segMatch[1]);
            if (base.type === 'text') return { type: 'text', id: base.id, segment: segMatch[2].split('-')[0] }; // a range opens at its start
        }

        // Fully-qualified Vinaya id, already in skeleton-key form — pass through.
        if (/^pli-tv-\S+$/.test(q)) return { type: 'text', id: q };

        // mn/dn/dhp/iti + number (no vagga.sutta sub-numbering), or snp/sn/an/ud/thig/thag +
        // chapter.subnumber (with optional range) — all specific texts.
        if (/^(mn|dn|dhp|iti)\d{1,3}(-\d{1,3})?$/.test(q) ||
            /^(snp|sn|an|ud|thig|thag)\d{1,3}[.:]\d{1,3}(-\d{1,4})?$/.test(q)) {
            return { type: 'text', id: q };
        }

        // Bare Vinaya categories (no digits at all) — "pm/bu/bpm/bupm" = whole Bhikkhu
        // Patimokkha, "bi/bipm" = whole Bhikkhuni Patimokkha, bare rule-category code
        // ("pj", "bi-pj", ...) = that category. Trailing "-" marks these as prefixes for the
        // server-side chapter-children lookup (see findChapterChildren in dg-light.js).
        // pm/bpm/bupm/bipm are the Pātimokkha itself (same ids as toc.js TOC_ALIASES), not the
        // Vibhaṅga — they used to open /toc/pli-tv-bu-vb-.
        // The Pātimokkha is one text in the corpus (pli-tv-bu-pm): open it — as a "chapter" it ended in a search
        if (/^(pm|bpm|bupm|bu-pm)$/.test(q)) return { type: 'text', id: 'pli-tv-bu-pm' };
        if (q === 'bipm' || q === 'bi-pm') return { type: 'text', id: 'pli-tv-bi-pm' };
        if (q === 'bu') return { type: 'chapter', id: 'pli-tv-bu-vb-' };
        if (q === 'bi') return { type: 'chapter', id: 'pli-tv-bi-vb-' };
        var bareCat = q.match(new RegExp('^(bi-)?(' + VINAYA_CATS.join('|') + ')$'));
        if (bareCat) {
            return { type: 'chapter', id: 'pli-tv-' + (bareCat[1] ? 'bi' : 'bu') + '-vb-' + bareCat[2] };
        }

        // Numbered Vinaya rule: "pj1", "bi-pj1", "bu-pj1" -> pli-tv-{bu|bi}-vb-pj1.
        var numberedRule = q.match(new RegExp('^(bi-)?(' + VINAYA_CATS.join('|') + ')(\\d+)$')) ||
            q.match(/^(bu|bi)-([a-z]{2})(\d+)$/);
        if (numberedRule) {
            var side = /^bi/.test(q) ? 'bi' : 'bu';
            var rest = q.replace(/^(bu-|bi-)/, '');
            return { type: 'text', id: 'pli-tv-' + side + '-vb-' + rest };
        }

        // Khandhaka / Parivara. "$" — та же причина, что у KN_EXTRA/ABHI ниже: без него это
        // была бы проверка "начинается с kd+цифры", не "целиком kd+цифры".
        if (/^(kd|pvr)\d+$/.test(q)) return { type: 'text', id: 'pli-tv-' + q };

        // Bare nikaya name (whole book, e.g. "sn", "mn", "dhp") or nikaya + chapter number
        // with no sub-number (e.g. "sn25", "an11") — a chapter, not a single text.
        if (/^(mn|dn|sn|an|kn|snp|ud|iti|thag|thig|dhp)$/.test(q)) return { type: 'chapter', id: q };
        if (/^(sn|an)\d{1,2}$/.test(q)) return { type: 'chapter', id: q };

        // Остальные книги КН (Джатаки, Милиндапаньха и т.д.) и Абхидхамма — opentexts.php на
        // эти префиксы редиректил во ВНЕШНИЙ инструмент (/4nt/?q=...), потому что у dhamma.gift
        // тогда не было для них своего ридера. Теперь есть (см. settings/index.html —
        // SCOPE_GROUPS, реальные префиксы из dg_db_light.json) — раньше ввод вроде "ja1" здесь
        // ни на что не матчился и улетал в обычный поиск по буквальной строке "ja1" вместо
        // прямого перехода к тексту. Тот же паттерн text/chapter, что и для остальных книг выше.
        // Владелец поймал живьём: "ya" (и, видимо, "ja" — те же короткие 2-буквенные коды)
        // перехватывало обычные слова, начинающиеся на эти буквы, вместо обычного поиска — без
        // "$" на конце regex.test() был обычным ПОИСКОМ ПОДСТРОКИ (совпадает, если q НАЧИНАЕТСЯ
        // с "ja"/"ya"/..., неважно, что дальше), а не полным совпадением. Слово вроде "yathā"
        // (или что угодно на "ja"/"ya"...) утекало сюда и превращалось в переход на раздел "ya"
        // вместо поиска. Добавлен "$" — совпадает только голый код (переход на раздел) ИЛИ код +
        // цифры без хвоста (конкретный текст), как и написано в комментарии выше.
        var otherBookRe = new RegExp('^(' + KN_EXTRA.concat(ABHI).join('|') + ')(\\d+)?$');
        var otherMatch = q.match(otherBookRe);
        if (otherMatch) {
            return otherMatch[2] ? { type: 'text', id: q } : { type: 'chapter', id: otherMatch[1] };
        }

        // "sn56.11 dukkha", "dn22:2.2 kacchapa" — a text followed by words: open the text and find the
        // words in it (the reader's ?s=), instead of searching the whole canon for the whole line.
        // Shortest head first, so "sn 56 11 dukkha" reads as sn56.11 + "dukkha". Split on the ORIGINAL
        // input: normalize() would run the layout fix over the words too.
        var gap = /\s+/g, gapMatch;
        while (!noFind && (gapMatch = gap.exec(original)) !== null) {
            var head = original.slice(0, gapMatch.index);
            var find = original.slice(gapMatch.index + gapMatch[0].length).trim();
            if (!head || !find) continue;
            var headRoute = classify(head, true);
            if (headRoute.type === 'text') { headRoute.find = find; return headRoute; }
        }

        // Nothing matched a text/chapter pattern — plain keyword search. Use the ORIGINAL
        // input, not the layout-converted `q`: the Cyrillic->Latin fix in normalize() exists
        // only to test whether this might be a mistyped Pali/chapter reference (RU_LAYOUT_TO_
        // LATIN above) — for a genuine Russian word ("страдание") it silently mangled the
        // query into garbage ("cnhflfybt", nothing in ru/ru_other/sc matches that), breaking
        // Russian search entirely. dg-light.js already routes real Cyrillic queries to the
        // correct ru/ru_other/sc translations on its own (isCyrillicScript in dg-light.js) —
        // this function only needs to not get in the way of that by mangling the query first.
        return { type: 'search', query: original };
    }

    global.DgTextRouter = {
        normalize: normalize,
        classify: classify,
        titleForm: titleForm,
        layoutFix: layoutFix,
        // One source of truth for "where is the settings page in this build": the app build
        // rewrites /settings/ to /settings/index.html (Capacitor does not resolve directories),
        // so anything that navigates or loads it must ask this instead of hardcoding the path —
        // a hardcoded /settings/ in the app loads the SEARCH page, which is what "Settings" in the
        // burger menu turned into (an iframe of the search page, searching for the word
        // "settings"). Owner-reported.
        settingsUrl: settingsUrl,
        refKey: refKey,
        refFor: function (raw) { return refs[refKey(raw)] || null; },
        looksLikeRef: looksLikeRef,
        resolveRef: resolveRef,
        findRef: findRef
    };
})(typeof window !== 'undefined' ? window : this);
