// === Файл: /assets/js/autopali.js ===
//
// OVERRIDE-копия легаси-файла (siteroot/assets/js/autopali.js) — тот же приём и та же причина,
// что у public/overrides/read/js/voice.js: сам легаси-файл общий с продом и мы его не трогаем,
// а dg-node отдаёт свою копию первым (см. app.use('/assets', ...) в dg-light.js).
//
// ЕДИНСТВЕННОЕ отличие от оригинала — фильтрация истории в source() (см. комментарий там же):
// она игнорировала диакритику, поэтому запись "aṅgārakās" не находилась по вводу "an", хотя
// словарные подсказки в том же выпадающем списке диакритику уже нормализуют. Больше в файле
// ничего не менялось; при обновлении легаси-версии этот патч нужно перенести заново.

function uniCoder(textInput) {
    if (!textInput || textInput === "") return textInput;
    return textInput
        .replace(/aa/g, "ā")
        .replace(/ii/g, "ī")
        .replace(/uu/g, "ū")
        .replace(/\"n/g, "ṅ")
        .replace(/\~n/g, "ñ")
        .replace(/\.t/g, "ṭ")
        .replace(/\.d/g, "ḍ")
        .replace(/\.n/g, "ṇ")
        .replace(/\.m/g, "ṃ")
        .replace(/\.l/g, "ḷ")
        .replace(/\.h/g, "ḥ");
}

// Same digraph replacements as uniCoder, but anchored to the END of the string — used while
// typing so only the pair the user just finished gets converted, not every "aa"/"ii"/"uu" that
// already exists earlier in the field (uniCoder's global regex re-scans and re-converts the
// WHOLE value on every keystroke, which clobbers genuine double-vowel Pali words like
// "akaṇhaasukkaṁ" the instant you type one more character anywhere).
function uniCoderTail(textTail) {
    return textTail
        .replace(/aa$/, "ā")
        .replace(/ii$/, "ī")
        .replace(/uu$/, "ū")
        .replace(/\"n$/, "ṅ")
        .replace(/\~n$/, "ñ")
        .replace(/\.t$/, "ṭ")
        .replace(/\.d$/, "ḍ")
        .replace(/\.n$/, "ṇ")
        .replace(/\.m$/, "ṃ")
        .replace(/\.l$/, "ḷ")
        .replace(/\.h$/, "ḥ");
}

// a/i/u doubled a 2nd time auto-convert to ā/ī/ū (uniCoderTail above). Real Pali words can have
// a genuine double vowel right after one that just became a macron (e.g. "kaṇha" + "asukkaṁ" ->
// "kaṇhaasukkaṁ") — with no way to type that, since every "aa" pair converts on sight. Fix:
// typing the SAME vowel a 3rd time in a row undoes the macron back into two literal letters
// (mobile-keyboard-style multi-tap), so "a","a","a" yields "aa", not "ā" or "āa".
var VOWEL_UNDO_TARGET = { a: "ā", i: "ī", u: "ū" };

let suttaWordsCache = null;

const ruToEn = {
    'а': 'f', 'в': 'd', 'е': 't', 'к': 'r', 'м': 'v',
    'н': 'y', 'о': 'j', 'п': 'g', 'р': 'h', 'с': 'c',
    'т': 'n', 'у': 'e', 'х': '[', 'ъ': ']', 'ы': 's',
    'ь': 'm', 'э': "'", 'ё': '`', 'я': 'z', 'ж': ';',
    'з': 'p', 'и': 'b', 'й': 'q', 'л': 'k', 'д': 'l',
    'г': 'u', 'ф': 'a', 'ц': 'w', 'ч': 'x', 'ш': 'i',
    'щ': 'o', 'б': ',', 'ю': '.', ' ': ' '
};

// --- УТИЛИТЫ ДЛЯ УМНОЙ ЗАГРУЗКИ ---
window._dgLoadPromises = window._dgLoadPromises || {};

function _loadStyle(href) {
    if (!document.querySelector(`link[href="${href}"]`)) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        document.head.appendChild(link);
    }
}

function _loadScript(src) {
    // Если скрипт уже грузится, возвращаем существующий Promise (защита от двойной загрузки)
    if (window._dgLoadPromises[src]) return window._dgLoadPromises[src];
    
    window._dgLoadPromises[src] = new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) {
            resolve();
            return;
        }
        const script = document.createElement('script');
        script.src = src;
        script.onload = resolve;
        // a failed load is not remembered: the next tap in the field asks again
        script.onerror = (e) => { delete window._dgLoadPromises[src]; script.remove(); reject(e); };
        document.head.appendChild(script);
    });
    
    return window._dgLoadPromises[src];
}
// -----------------------------------

window.initPaliAutocomplete = function(selector) {
    let inputEl = document.querySelector(selector);
    if (!inputEl) return;

    if (inputEl.dataset.autopaliBound === "true") return;
    inputEl.dataset.autopaliBound = "true";

    // 1. Мгновенно вешаем конвертер Юникода. Он легкий и должен работать сразу,
    // даже пока грузятся тяжелые скрипты
    let pasteStart = 0;
    inputEl.addEventListener("beforeinput", function () { pasteStart = inputEl.selectionStart || 0; });
    inputEl.addEventListener("input", function (e) {
        // Paste: the whole pasted chunk needs converting, not just its last two chars - but only it, not what was in the
        // field before. Autofill or a script (no inputType): the whole value. A text that already has its diacritics is
        // Pali as it is written: a double vowel in it is a real one ("akaṇhaasukkaṁ").
        if (e.inputType && e.inputType.indexOf("delete") === 0) return;
        let pos = inputEl.selectionStart;
        if (!e.inputType || e.inputType === "insertFromPaste") {
            let start = e.inputType ? pasteStart : 0, end = e.inputType && pos != null ? pos : inputEl.value.length;
            let chunk = inputEl.value.slice(start, end);
            if (/[āīūṅñṭḍṇṃṁḷḥ]/i.test(chunk.normalize("NFC"))) return;
            let converted = uniCoder(chunk);
            if (converted !== chunk) {
                inputEl.value = inputEl.value.slice(0, start) + converted + inputEl.value.slice(end);
                inputEl.selectionStart = inputEl.selectionEnd = start + converted.length;
            }
            return;
        }

        if (pos == null) return;
        let before = inputEl.value.slice(0, pos);
        let after = inputEl.value.slice(pos);

        let lastChar = before.slice(-1);
        let undoTarget = VOWEL_UNDO_TARGET[lastChar];
        if (undoTarget && before.slice(-2, -1) === undoTarget) {
            before = before.slice(0, -2) + lastChar + lastChar;
        } else {
            before = uniCoderTail(before);
        }

        if (before + after !== inputEl.value) {
            inputEl.value = before + after;
            inputEl.selectionStart = inputEl.selectionEnd = before.length;
        }
    });

    // 2. Логика отложенной загрузки
    let isLoaded = false;
    let isLoading = false;
    // Первый тап по пустому полю приходит как focus (он и запускает загрузку), а следующий за ним
    // click уже глушится проверкой isLoading ниже — из-за этого история показывалась только со
    // ВТОРОГО тапа. Запоминаем намерение до гейта и воспроизводим его после загрузки.
    let pendingEmptyOpen = false;
    // The idle warm-up below loads everything without opening the menu; only a real focus/click/input replays.
    let userAsked = false;

    const lazyLoadAndInit = async (e) => {
        if (isLoaded) return;

        if (e.type !== 'warm') userAsked = true;
        if (e.type === 'click' && inputEl.value === '') pendingEmptyOpen = true;

        if (isLoading) return;
        isLoading = true;

        try {
            // Подгружаем стили
            _loadStyle('/assets/css/jquery-ui.min.css');

            // Фикс z-index для модальных окон
            if (!document.getElementById('autopali-zindex-fix')) {
                let style = document.createElement('style');
                style.id = 'autopali-zindex-fix';
                style.textContent = '.ui-autocomplete { z-index: 10005 !important; }';
                document.head.appendChild(style);
            }

            // Подгружаем jQuery и jQuery UI строго последовательно
            if (typeof jQuery === 'undefined') {
                await _loadScript('/assets/js/jquery-3.7.0.min.js');
            }
            if (typeof jQuery === 'undefined' || typeof jQuery.ui === 'undefined') {
                await _loadScript('/assets/js/jquery-ui.min.js');
            }

            // Shared with the server (build-search-db.js, core/search-core.js) — the same file,
            // so the rules that decide "satipaṭṭhāna and satipathana are the same word" cannot
            // drift between what the box predicts and what the search itself suggests.
            if (typeof window.paliSkel !== 'function') {
                await _loadScript('/assets/js/pali-skeleton.js');
            }

            // Загружаем словарь через нативный fetch
            if (!suttaWordsCache) {
                const response = await fetch("/assets/texts/sutta_words.txt");
                if (!response.ok) throw new Error("Ошибка загрузки словаря");
                const text = await response.text();
                suttaWordsCache = text.split('\n');
            }

            // Инициализируем автокомплит
            bindAutocomplete(selector, suttaWordsCache);
            isLoaded = true;

            // Вешаем обработчик для будущих кликов по пустому полю (когда скрипт уже загружен)
            inputEl.addEventListener("click", function() {
                if (inputEl.value === "" && $(inputEl).hasClass('ui-autocomplete-input')) {
                    $(inputEl).autocomplete("search", "");
                }
            });

            // Восстанавливаем действие пользователя, которое инициировало загрузку
            if (!userAsked) {
                // warmed up in idle time: nothing to replay
            } else if (pendingEmptyOpen && inputEl.value === '') {
                $(inputEl).autocomplete("search", "");
            } else if (inputEl.value !== "") {
                $(inputEl).autocomplete("search", inputEl.value);
            }

        } catch (error) {
            console.error("Ошибка ленивой загрузки Autopali:", error);
        } finally {
            isLoading = false;
        }
    };

    // Слушаем взаимодействия для старта загрузки
    inputEl.addEventListener("focus", lazyLoadAndInit);
    inputEl.addEventListener("input", lazyLoadAndInit);
    inputEl.addEventListener("click", lazyLoadAndInit);
    // Warm up in idle time so the first tap finds history and suggestions ready - but only after the
    // screen shows what was asked for (owner: the text and the results first, the box is secondary and
    // never blocks): home/contents at once, search results once they are in, a text once the reader has
    // rendered it - and only once the reader moves, touches, wheels or types anywhere (not 'scroll': the reader scrolls to an anchor by itself) on the page, so a
    // page nobody touches (PageSpeed's lab run) never pays for it. jQuery UI + the 490 KB word list used
    // to load on the native autofocus at parse time on phones, ahead of the reader's own requests.
    // Not in citation-preview iframes.
    let warmed = false, suttaShown = false, active = false;
    const maybeWarm = () => {
        const c = document.body.classList;
        const shown = c.contains('dg-state-home') || c.contains('dg-state-toc') || c.contains('dg-state-results') ||
            c.contains('dg-state-ai') || (c.contains('dg-state-reader') && suttaShown);
        if (warmed || !active || !shown || document.readyState !== 'complete' || window.self !== window.top) return;
        warmed = true;
        (window.requestIdleCallback || setTimeout)(() => lazyLoadAndInit({ type: 'warm' }), { timeout: 4000 });
    };
    window.addEventListener('suttaLoaded', () => { suttaShown = true; maybeWarm(); });
    window.addEventListener('dgStateChanged', maybeWarm);
    window.addEventListener('load', maybeWarm);
    const onActive = () => {
        active = true;
        ['pointermove', 'pointerdown', 'touchstart', 'keydown', 'wheel'].forEach((t) => window.removeEventListener(t, onActive, true));
        maybeWarm();
    };
    ['pointermove', 'pointerdown', 'touchstart', 'keydown', 'wheel'].forEach((t) => window.addEventListener(t, onActive, { capture: true, passive: true }));
};

/* Нечёткий фолбэк выпадающего списка. Собственный матчер выше прощает только удвоение
   (`$1{1,2}`) и путаницу m/n, поэтому "satipatta" и "satipathana" не давали вообще ничего:
   в словаре стоит "satipaṭṭhānā", а пропущенная аспирация и не та гласная ему не по зубам.
   Скелет (pali-skeleton.js, общий с сервером) сворачивает именно это.

   Сравниваем НАЧАЛОМ, а не целиком: человек ещё печатает, слово обычно недонабрано.
   Индекс строится один раз и только когда фолбэк впервые понадобился — при точном вводе
   (подавляющее большинство случаев) за это не платит никто. */
var skelIndex = null;

function buildSkelIndex(allWords) {
    var index = new Map();
    for (var i = 0; i < allWords.length; i++) {
        var raw = allWords[i];
        var label = raw.label || raw.value || raw;
        // Entries look like "satipaṭṭhānā 117" (form + how often it occurs) or are plain
        // phrases; the skeleton is built from the first word either way.
        var head = String(label).trim().split(/\s+/)[0];
        if (!head) continue;
        var skel = window.paliSkel(head);
        if (skel.length < 3) continue;
        var bucket = index.get(skel);
        if (!bucket) index.set(skel, bucket = []);
        bucket.push(raw);
    }
    return index;
}

function fuzzyWordMatches(term, allWords, limit) {
    if (typeof window.paliSkel !== 'function') return [];
    var skel = window.paliSkel(term);
    if (skel.length < 3) return [];
    if (!skelIndex) skelIndex = buildSkelIndex(allWords);
    var hits = [];
    skelIndex.forEach(function (bucket, key) {
        if (key.indexOf(skel) !== 0) return;
        for (var i = 0; i < bucket.length; i++) hits.push({ item: bucket[i], extra: key.length - skel.length });
    });
    // Closest first (the whole word typed beats a long compound that merely starts the same),
    // then by how often the form actually occurs — the trailing number in the dictionary line.
    function occurrences(entry) {
        var m = /\s(\d+)$/.exec(String(entry.label || entry.value || entry));
        return m ? parseInt(m[1], 10) : 0;
    }
    hits.sort(function (a, b) {
        if (a.extra !== b.extra) return a.extra - b.extra;
        return occurrences(b.item) - occurrences(a.item);
    });
    return hits.slice(0, limit).map(function (h) { return h.item; });
}

// Сколько оставить под списком и ниже какой высоты не опускаться (см. open: ниже).
// ~5 строк по 44px — ровно то, что было раньше всегда, теперь это только нижняя граница.
var AUTOPALI_DROPDOWN_GUTTER = 16;
var AUTOPALI_DROPDOWN_MIN = 220;

function bindAutocomplete(selector, allWords) {
    var accentMap = {
        "ā": "a", "ī": "i", "ū": "u", 
        "ḍ": "d", "ḷ": "l", 
        "ṃ": "m", "ṁ": "m", 
        "ṅ": "n", "ṇ": "n", "ṭ": "t", "ñ": "n"
    };

    var normalize = function(term) {
        var ret = "";
        term = term.toLowerCase(); 
        for (var i = 0; i < term.length; i++) {
            ret += accentMap[term.charAt(i)] || term.charAt(i);
        }
        return ret;
    };

    // ~94k words: normalized once, not on every keystroke (that loop froze the page 1-2 s per letter)
    var normWords = null;

    var autocompleteInstance = $(selector).autocomplete({
        // Owner: suggestions should always open downward, never up — "left bottom"/"at: left
        // top" was jQuery UI's "prefer above, flip below only when out of room" config, which
        // flipped inconsistently depending on scroll position (sometimes up, sometimes down).
        // "left top"/"at: left bottom" is the plain "always below" config; collision:"none"
        // means no flip-to-above fallback at all — with #home-hint moved above the input (see
        // search/index.html), there's nothing above worth flipping toward anyway.
        position: {
            my: "left top",
            at: "left bottom",
            collision: "none",
            // Right under the field, whatever the text size: the size is a CSS zoom on <html> (home.js applyUiScale), and jQuery
            // UI mixes the field's on-screen box with unzoomed style px - the list opened under the header row at 100 % on a
            // phone (zoom 1.1), off the top of the screen at 110 %, over the field at 90 % (owner 2026-11-13). The field's box
            // is on-screen px, scrollY too; the list's top/left are CSS px, multiplied by the zoom when drawn.
            using: function () {
                var input = autocompleteInstance && autocompleteInstance.element[0];
                if (!input) return;
                var z = (window.dgZoom && window.dgZoom()) || 1, r = input.getBoundingClientRect();
                $(this).css({ top: (r.bottom + window.scrollY) / z, left: (r.left + window.scrollX) / z });
            }
        },
        minLength: 0,
        multiple: /[\s\*]/,
        source: function(request, response) {
            
            function normalizeTerm(term) {
                return term.trim()
                    .replace(/[а-яё]/gi, char => ruToEn[char.toLowerCase()] || char) // a phone capitalizes the first letter
                    .replace(/,/g, ".")
                    .replace(/\b(bu|bi)\s+(pj|ss|ay|np|pc|pd|sk|as|pm)\b/gi, "$1-$2")
                    .replace(/([a-zA-Z]+)\s+(\d+)\s+(\d+)/g, "$1$2.$3")
                    .replace(/([a-zA-Z]+)(\d+)\s+(\d+)/g, "$1$2.$3")
                    .replace(/([a-zA-Z]+)\s+(\d+)\.(\d+)/g, "$1$2.$3")
                    .replace(/([a-zA-Z]+)\s+(\d+)/g, "$1$2");
            }

            var normalizedTerm = normalizeTerm(request.term);
            var terms = normalizedTerm.split(/[\|\s\*]/);
            var lastTerm = terms.pop().trim();
            var minLengthForSearch = 3;

            var history = [];
            try { history = JSON.parse(localStorage.getItem("localSearchHistory")); } catch (e) { /* damaged: the words still work */ }
            if (!Array.isArray(history)) history = [];
            
            var historyObjList = history.map(function(item) {
                if (Array.isArray(item)) {
                    return { label: item[0], value: item[0], url: item[1], isHistory: true };
                }
                return { label: item, value: item, isHistory: true };
            });

            if (!lastTerm) {
                response(historyObjList);
                return;
            }

            // История фильтруется по ТЕМ ЖЕ правилам, что и словарные подсказки ниже: сначала
            // снимаем диакритику через normalize() (он уже объявлен выше и используется для
            // словаря), потом сверяем. Раньше здесь было сырое startsWith по исходной строке —
            // запись "aṅgārakās" на ввод "an" не находилась, потому что второй символ у неё "ṅ",
            // а не "n", хотя в словарных подсказках то же слово находится нормально.
            // Совпадение не только с начала: длинную запись из истории человек чаще помнит
            // серединой (тот же принцип, что strictMatchAll/looseMatchAll для словаря), а
            // начальные совпадения всё равно идут первыми.
            var normHistTerm = normalize(lastTerm.toLowerCase());
            var historyBegins = [];
            var historyContains = [];
            historyObjList.forEach(function (item) {
                if (!item.label) return;
                var normLabel = normalize(String(item.label).toLowerCase());
                if (normLabel.indexOf(normHistTerm) === 0) historyBegins.push(item);
                else if (normLabel.indexOf(normHistTerm) !== -1) historyContains.push(item);
            });
            var filteredHistory = historyBegins.concat(historyContains);

            if (lastTerm.length < minLengthForSearch) {
                response(filteredHistory);
                return;
            }

            var normLastTerm = normalize(lastTerm);
            var re = $.ui.autocomplete.escapeRegex(normLastTerm);
            
            // 1. Строгий поиск (без смешивания m и n)
            var strictReStr = re.replace(/([a-zA-Z])/g, "$1{1,2}");
            var strictMatchBegin = new RegExp("^" + strictReStr, "i");
            var strictMatchAll = new RegExp(strictReStr, "i");

            // 2. Мягкий поиск (разрешаем замену m на n и наоборот)
            var looseReStr = strictReStr.replace(/m|n/g, "[mn]");
            var looseMatchBegin = new RegExp("^" + looseReStr, "i");
            var looseMatchAll = new RegExp(looseReStr, "i");

            var strictBeginList = [];
            var looseBeginList = [];
            var strictAllList = [];
            var looseAllList = [];

            var maxRecord = 100;
            // shared by every input bound to the same list
            if (!normWords) normWords = allWords._norm || (allWords._norm = allWords.map(function (value) { return normalize(String(value.label || value.value || value)); }));
            // Один проход по словарю с распределением по приоритетам; enough best matches = stop early
            for (var i = 0; i < allWords.length && strictBeginList.length < maxRecord; i++) {
                var value = allWords[i], normVal = normWords[i];

                if (strictMatchBegin.test(normVal)) {
                    strictBeginList.push(value);
                } else if (looseMatchBegin.test(normVal)) {
                    looseBeginList.push(value);
                } else if (strictMatchAll.test(normVal)) {
                    strictAllList.push(value);
                } else if (looseMatchAll.test(normVal)) {
                    looseAllList.push(value);
                }
            }

            // Склейка результатов по убыванию приоритета
            var resultList = strictBeginList
                .concat(looseBeginList)
                .concat(strictAllList)
                .concat(looseAllList)
                .slice(0, maxRecord);

            // Ничего не совпало — скорее всего опечатка в пали, а не отсутствующее слово. Раньше
            // выпадашка просто не открывалась, и человек узнавал об ошибке только после Enter.
            if (!resultList.length) {
                resultList = fuzzyWordMatches(lastTerm, allWords, 12);
            }

            response(resultList);
        },
        /* Владелец: "много места а оно открывается как будто мало". Выпадашка была зажата
           жёсткими 220px из легаси-стилей (extrastyles.css) — ровно пять строк и на телефоне, и на
           планшете, и на десктопе, сколько бы пустого экрана под полем ни оставалось.

           Фиксированное число здесь в принципе не может быть правильным: высота зависит от того, где на
           экране оказалось поле — на главной оно высоко, в выдаче прижато к шапке, в ландшафте с
           клавиатурой места почти нет. Поэтому мерим факт: к моменту open jQuery UI уже поставил
           список на место, так что его собственный top — честный ответ на "сколько осталось внизу".

           Ниже пяти строк не опускаемся даже в тесноте: список скроллится (overflow-y: auto), и дать
           прокрутить лучше, чем схлопнуть в две строки. Снизу оставляем поля, чтобы край не лип к
           границе экрана и было видно, что список закончился, а не обрезан. */
        open: function () {
            var menu = $(this).autocomplete('widget');
            var top = menu[0].getBoundingClientRect().top;
            // visualViewport, а не innerHeight: в Chrome на Android экранная клавиатура не уменьшает
            // innerHeight, и список уехал бы под неё — а выпадашка почти всегда открывается именно
            // когда клавиатура открыта.
            var viewport = window.visualViewport ? window.visualViewport.height : window.innerHeight;
            var room = viewport - top - AUTOPALI_DROPDOWN_GUTTER;
            // Owner: "до низа" is a wall of 20+ rows — at most 40% of the visible screen on a desktop,
            // 50% on phones/tablets (with the keyboard up the visible area is already smaller; without
            // it the list must not cover the whole page either).
            var desktop = window.matchMedia('(min-width: 768px) and (hover: hover) and (pointer: fine)').matches;
            room = Math.min(room, Math.round(viewport * (desktop ? 0.4 : 0.5)));
            menu.css('max-height', Math.max(AUTOPALI_DROPDOWN_MIN, room) + 'px');
        },
        focus: function() { return false; },
        select: function(event, ui) {
            // a several-words entry ("dukkh samud (в строке)", dg-node#26) runs its stored search, operator and all
            // ...and a place in the contents (the Pātimokkha's "bipm": /toc/bipm#bi-np12) - as a word it was searched, and the
            // search opened a Pātimokkha page of its own, not the reader's place (owner 2026-11-13)
            if (ui.item.url && (/\d/.test(ui.item.value) || /\s&&?\s/.test(safeDecode(ui.item.url)) || /^\/(ru\/)?toc\//.test(ui.item.url))) {
                // Пункт ИСТОРИИ (ui.item.url только у них, см. historyObjList выше) — свой же
                // внутренний путь (saveToHistory кладёт url.pathname текущей страницы), не
                // внешняя ссылка. window.location.href был полной перезагрузкой — терял SPA
                // (владелец заметил: "с главной переход в текст работает не в спа режиме").
                // dgNavigateInternal — из search/index.html, тот же скрипт, что рисует шапку/
                // ридер, только он умеет history.pushState + правильно выбрать текст/поиск.
                if (typeof window.dgNavigateInternal !== 'function' || !window.dgNavigateInternal(ui.item.url)) {
                    window.location.href = ui.item.url;
                }
                return false;
            }

            var terms = this.value.split(/([\|\s\*])/);
            terms.pop();
            
            var selectedValue = ui.item.value;
            if (/\s+\d+$/.test(selectedValue)) selectedValue = selectedValue.split(/\s+/)[0];
            if (/\d+\s+/.test(selectedValue)) selectedValue = selectedValue.split(/\s+/)[0];
            if (/^(b[ui]-?)?pm\b/.test(selectedValue)) selectedValue = selectedValue.split(/\s+/)[0];
            // a Pātimokkha from the word list ("bipm Bhikkhunīpātimokkha") opens it at the reader's place in the contents, as the
            // history row does - it only filled the field (Cakkhu's prod check 2026-11-13)
            var pmWord = /^(b[ui])-?pm$|^pm$/.exec(selectedValue);
            if (pmWord) {
                var pmUrl = (document.documentElement.lang === 'ru' || /^\/ru(\/|$)/.test(location.pathname) ? '/ru' : '') + '/toc/' + (pmWord[1] || 'bu') + 'pm';
                if (typeof window.dgNavigateInternal !== 'function' || !window.dgNavigateInternal(pmUrl)) window.location.href = pmUrl;
                return false;
            }
            
            if (/\d/.test(selectedValue)) {
                this.value = selectedValue.split(/\s+/)[0]; 
                
                const form = this.closest('form');
                if (form) {
                    const submitBtn = form.querySelector('[type="submit"]');
                    if (submitBtn) submitBtn.click();
                    else form.submit();
                }
                return false;
            } else {
                terms.push(selectedValue);
            }

            for (var i = 1; i < terms.length; i += 2) {
                if (terms[i] === "*") terms[i] = "*";
                else if (terms[i] === "|") terms[i] = "|";
                else terms[i] = " ";
            }

            this.value = terms.join("");
            return false;
        }
    }).data("ui-autocomplete");

    $(selector).autocomplete("widget").addClass("fixed-height");

    autocompleteInstance._renderItem = function(ul, item) {
        var $div = $("<div>").addClass("autopali-dropdown-item");
        
        if (item.isHistory) {
            $div.append('<img src="/assets/svg/clock-rotate-left.svg" class="autocomplete-history-icon" alt="History">');
        }
        
        $div.append($("<span>").text(item.label));
        
        return $("<li>").append($div).appendTo(ul);
    };
}

function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
}

function setupMainInput() {
    if (document.getElementById("paliauto")) {
        initPaliAutocomplete("#paliauto");
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupMainInput);
} else {
    setupMainInput();
}
