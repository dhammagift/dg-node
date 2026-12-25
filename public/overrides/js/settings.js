


// ?lang= first: /ru/sn56.11 redirects to /sn56.11?lang=ru, and on that first visit siteLanguage is not
// stored yet, so the player and other scripts came up in English on the Russian page.
// ?lang= is the reading language too (th, de...): it names the interface only when it is ru/en, as in dhamma-i18n.js;
// "not en" read ?lang=th as Russian.
const dgQueryLang = new URLSearchParams(window.location.search).get('lang');
window.notEn= /^\/(ru|r|ml|mt)(\/|$)/.test(window.location.pathname)
    || (dgQueryLang === 'ru' || dgQueryLang === 'en' ? dgQueryLang : localStorage.getItem('siteLanguage')) === 'ru';

// Портировано из легаси settings.js — скрипты легаси-репо (openDpr.js и др.) ожидают
// эту функцию глобально, а этот override её не содержал (скопирован раньше, чем она появилась в легаси).
function checkForceLocalFlag() {
    const urlParams = new URLSearchParams(window.location.search);
    // Owner: needs an explicit OFF too, not just "absent" — ?force_local=0 (or a falsy value)
    // clears it the same as ?clear_local, so the flag can be removed from localStorage without
    // separately remembering the clear_local param name.
    if (urlParams.has('force_local')) {
        const val = urlParams.get('force_local');
        if (val === '0' || val === 'false') localStorage.removeItem('forceLocal');
        else localStorage.setItem('forceLocal', 'true');
    } else if (urlParams.has('clear_local')) {
        localStorage.removeItem('forceLocal');
    }
}
checkForceLocalFlag();

window.isRu = window.notEn;


// Owner: the offline-time jump to a local server on 127.0.0.1:8080 is gone — offline is a
// normal mode now (service worker + the offline library), not a redirect to a Termux/Apache
// copy of the site. The secret force_local switch above is unrelated and stays.

// Loading toasts share one corner and come from several modules (settings.js and paliLookup.js both
// load the dictionary). Only the newest one shows, always in the same place: stacked, "loaded" appeared
// above a still-visible "loading" and then dropped down when that one went (owner: it jumps up and down).
window.dg_restackLoaders = function() {
    const all = [...document.querySelectorAll('.dict-loading-indicator')];
    all.forEach((el, i) => {
        el.style.display = i === all.length - 1 ? '' : 'none';
        el.style.bottom = '20px';
    });
};
(function watchLoaders() {
    if (!document.body) return document.addEventListener('DOMContentLoaded', watchLoaders);
    const isLoader = n => n.classList && n.classList.contains('dict-loading-indicator');
    new MutationObserver(muts => {
        if (muts.some(m => [...m.addedNodes, ...m.removedNodes].some(isLoader))) window.dg_restackLoaders();
    }).observe(document.body, { childList: true });
})();

// === ЗАГРУЗКА СЛОВАРЯ (УМНАЯ ФОНОВАЯ ИЛИ ПО КЛИКУ) ===
(function() {
    window.isDictScriptLoaded = false;
    let dictScriptPromise = null;

    // Функция управления твоим родным лоадером
    window.dg_toggleNativeLoader = function(show, customText = null) {
        let loadingEl = document.getElementById('main-dict-loader');
        
        if (show) {
            if (!loadingEl) {
                loadingEl = document.createElement('div');
                loadingEl.id = 'main-dict-loader';
                loadingEl.className = 'dict-loading-indicator';
                document.body.appendChild(loadingEl);
            }
            
            loadingEl.textContent = customText || (window.dgUiRu() ? 'Словарь загружается...' : 'Dictionary is loading...');
            
            setTimeout(() => loadingEl.classList.add('show'), 10);
        } else {
            if (loadingEl) {
                loadingEl.classList.remove('show');
                setTimeout(() => loadingEl.remove(), 300);
            }
        }
    };

    // The interface language NOW: window.notEn/isRu are set once at load, and a switch in the burger left the dictionary's
    // toasts in the old language (owner 2026-11-05). paliLookup.js uses the same.
    window.dgUiRu = function () {
        var l = (window.DHAMMA_I18N && window.DHAMMA_I18N.language) || '';
        try { l = l || localStorage.getItem('dhammaLanguage') || ''; } catch (e) {}
        return l ? l === 'ru' : !!window.notEn;
    };

    window.dg_loadDictionaryScripts = function() {
        if (window.isDictScriptLoaded) return Promise.resolve(false);
        if (dictScriptPromise) return dictScriptPromise;

        dictScriptPromise = new Promise((resolve, reject) => {
            let slowLoadTriggered = false;
            let settled = false;

            // Заводим таймер. Если грузится долго — показываем лоадер и запоминаем это
            const slowLoadTimer = setTimeout(() => {
                slowLoadTriggered = true;
                window.dg_toggleNativeLoader(true);
            }, 150);

            // Тот же класс бага, что уже чинили в lazyLoadStandaloneScripts() (paliLookup.js):
            // на оборванном/зависшем соединении у <script> может не сработать ни onload, ни
            // onerror вообще — лоадер тогда висел бы вечно (owner: "вечная загрузка словаря, и
            // не гаснет"). Жёсткий таймаут гарантирует, что promise settle-нется в любом случае.
            const hardTimeout = setTimeout(() => {
                if (settled) return;
                settled = true;
                clearTimeout(slowLoadTimer);
                dictScriptPromise = null;
                window.dg_toggleNativeLoader(false);
                reject(new Error('dictionary script load timed out'));
            }, 25000);

            const script = document.createElement('script');
            script.src = "/assets/js/paliLookup.js";

            script.onload = () => {
                if (settled) return;
                settled = true;
                clearTimeout(hardTimeout);
                clearTimeout(slowLoadTimer);
                window.isDictScriptLoaded = true;
                localStorage.setItem('dg_dict_cached', 'true');
                // The toast shown for a slow load goes here, not in each caller: the background preload on the
                // results/reader switch never hid it, and it stayed over a working dictionary (owner 2026-12-15).
                if (slowLoadTriggered) window.dg_toggleNativeLoader(false);
                // Возвращаем статус: была ли медленная загрузка
                resolve(slowLoadTriggered);
            };

            script.onerror = (e) => {
                if (settled) return;
                settled = true;
                clearTimeout(hardTimeout);
                clearTimeout(slowLoadTimer);
                dictScriptPromise = null;
                window.dg_toggleNativeLoader(false);
                reject(e);
            };

            document.head.appendChild(script);
        });

        return dictScriptPromise;
    };

    const clickHandler = function(e) {
        const isPaliWord = e.target.closest('.pli-lang, [lang="pi"]');
        const isDictBtn = e.target.closest('.toggle-dict-btn');
        const isMultiSelectBtn = e.target.closest('.toggle-multiselect-btn');
        // A word click with the dictionary off, or on a link/control, is one paliLookup.js would ignore:
        // let it through instead of holding it for the download. (dictionaryVisible is declared in
        // paliLookup.js, so before it loads only localStorage knows.)
        if (isPaliWord && !isDictBtn && !isMultiSelectBtn && (localStorage.getItem('dictionaryVisible') === 'false'
            || e.target.closest('a, button, input, textarea, select'))) return;

        if (isPaliWord || isDictBtn || isMultiSelectBtn) {
            if (window.isDictScriptLoaded) return; 

            e.preventDefault();
            e.stopPropagation();

            const clickX = e.clientX;
            const clickY = e.clientY;
            const target = e.target;

            window.dg_loadDictionaryScripts().then(() => {
                // Если лоадер был показан (медленная сеть), убираем его перед показом перевода
                window.dg_toggleNativeLoader(false);

                const clickEvent = new MouseEvent('click', {
                    view: window, bubbles: true, cancelable: true, clientX: clickX, clientY: clickY
                });
                target.dispatchEvent(clickEvent);
            });
        }
    };

    document.addEventListener('click', clickHandler, true);
})();

// ==========================================
// ЭКСТРЕННАЯ ПРЕДЗАГРУЗКА paliLookup.js — ридер и выдача, БЕЗ гейта "со 2-го визита"
// ==========================================
// Owner: dictionary should be ready "по слову" (word-by-word) before the first click on
// reader/results — home page staying click-triggered is fine. This loads only the (small)
// lookup SCRIPT itself unconditionally; the heavier standalone offline database below stays
// gated behind dg_dict_cached — that's a real asset-size tradeoff, not something this request
// touched. dgStateChanged (search/index.html dgSetState()) fires on EVERY screen transition,
// covering results too — suttaRenderedCentral below only ever fired in the reader.
window.addEventListener('dgStateChanged', function (e) {
    var name = e.detail && e.detail.name;
    if (name !== 'results' && name !== 'reader') return;
    if (localStorage.getItem('dictionaryVisible') === 'false') return;
    if (window.isDictScriptLoaded) return;
    var idle = window.requestIdleCallback || function (cb) { setTimeout(cb, 200); };
    idle(function () { window.dg_loadDictionaryScripts().catch(function () {}); });
});

// Alt+A (dictionary on/off) and Alt+B (its mode) live in paliLookup.js, which isn't on the page until the first word click
// or the preload above - and that preload skips a reader who turned the dictionary off, so Alt+A could never turn it back
// on (Sadda 2026-11-17). Before the script is there the key loads it and is pressed again for it.
document.addEventListener('keydown', function (event) {
    if (!event.altKey || event.shiftKey || (event.code !== 'KeyA' && event.code !== 'KeyB') || window.isDictScriptLoaded) return;
    if (!event.isTrusted) return;   // the replay below
    event.preventDefault();
    var code = event.code, key = event.key;
    window.dg_loadDictionaryScripts().then(function () {
        document.dispatchEvent(new KeyboardEvent('keydown', { code: code, key: key, altKey: true, bubbles: true }));
    }).catch(function () {});
});

// ==========================================
// ФОНОВАЯ АКТИВАЦИЯ С РОДНОЙ ПЛАШКОЙ
// ==========================================
// Was gated behind dg_dict_cached (only preloaded from the 2nd visit onward, to avoid spending
// bandwidth on a brand-new visitor who might not stick around) — owner: if standalone/built-in
// DPD is the selected mode, load it right after the text renders, don't wait for the first
// word click, on every visit. Safe to always attempt now that lazyLoadStandaloneScripts()
// itself has a hard timeout and surfaces real failures instead of hanging silently (see
// paliLookup.js) — this preload used to be the only thing standing between a stalled multi-MB
// fetch and a permanently stuck "loading" indicator.
window.addEventListener('suttaRenderedCentral', () => {
    const preloadDictionary = () => {
        if (typeof dictionaryVisible !== 'undefined' && !dictionaryVisible) return;

        window.dg_loadDictionaryScripts().then((scriptWasSlow) => {
            // OVERRIDE: раньше грузила standalone-базу ВСЕГДА, каким бы ни был выбранный режим
            // словаря — попап/новое окно (онлайн, база не нужна вообще) висли, ожидая скачивания
            // этой базы фоном (баг замечен владельцем при переключении на "Попап Dict.DG").
            // Грузим её только когда реально выбран режим standalone/standaloneru.
            const isStandaloneMode = typeof savedDict !== 'undefined' && savedDict.includes('standalone');
            // Owner, 2026-10-09: the first time it loads lazily, on the first word click (~3 MB a new
            // visitor may never need); once loaded it sits in the browser cache, so later visits
            // preload it here at the cost of a revalidation. The app keeps its own offline copy.
            let usedBefore = typeof window.dgDictScript === 'function';
            try { usedBefore = usedBefore || !!localStorage.getItem('dgDpdLoaded'); } catch (e) {}
            if (isStandaloneMode && usedBefore && typeof lazyLoadStandaloneScripts === 'function') {
                const lang = savedDict.includes('ru') ? 'ru' : 'en';

                lazyLoadStandaloneScripts(lang).then((dbWasSlow) => {
                    if (scriptWasSlow || dbWasSlow) {
                        window.dg_toggleNativeLoader(true, window.dgUiRu() ? 'Словарь загружен.' : 'Dictionary is loaded.');
                        
                        setTimeout(() => {
                            window.dg_toggleNativeLoader(false);
                        }, 1000);
                    }
                }).catch(e => {
                    console.error("Ошибка фоновой загрузки:", e);
                    window.dg_toggleNativeLoader(false);
                });
            } else {
                if (scriptWasSlow) window.dg_toggleNativeLoader(false);
            }
        });
    };

    if ('requestIdleCallback' in window) {
        requestIdleCallback(() => preloadDictionary());
    } else {
        preloadDictionary();
    }
});


// === ЗАГРУЗКА TTS СТРОГО ПО КЛИКУ / ХОТКЕЮ / АВТОПЛЕЮ ===
(function() {
    window.isVoiceScriptLoaded = false;
    let isVoiceInitializing = false;
    // Callbacks asked for while the scripts are still loading: a click on the play button during a
    // background load (armed by a tap on a word) was dropped and never played.
    let voiceCallbacks = [];
    const flushVoiceCallbacks = () => { const cbs = voiceCallbacks; voiceCallbacks = []; cbs.forEach(cb => cb()); };

    // force=true — явная просьба пользователя (пункт "Слушать" в контекстном меню цитаты на
    // странице поиска). Исключение ниже отключало озвучку на страницах результатов ЦЕЛИКОМ, в том
    // числе когда её просят руками; автоматические пути (автоплей, горячие клавиши, фоновая
    // активация) по-прежнему туда не лезут — им force не передаётся.
    window.loadVoiceScripts = function(callback, force) {
        // === ИСКЛЮЧЕНИЕ ДЛЯ СТРАНИЦ РЕЗУЛЬТАТОВ ПОИСКА ===
        const path = window.location.pathname;
        const isSearchResult = (path === '/' || path === '/ru/') && window.location.search.includes('q=');

        if (isSearchResult && !force) {
            if (callback) callback();
            return;
        }
        // ==========================================

        // Memo has its own <script src="/read/js/voice.js">: loading it a second time threw
        // "Identifier 'TRIAL_BLOCK_KEY' has already been declared" and Play stayed silent (tablet).
        if (!window.isVoiceScriptLoaded && path.includes('/memo/') &&
            document.querySelector('script[src*="/read/js/voice.js"]')) {
            window.isVoiceScriptLoaded = true;
        }

        if (window.isVoiceScriptLoaded) {
            if (callback) callback();
            return;
        }
        if (callback) voiceCallbacks.push(callback);
        if (isVoiceInitializing) return;
        isVoiceInitializing = true;

        // 1. Показываем визуальный лоадер
        let loadingEl = document.getElementById('voice-loader');
        if (!loadingEl) {
            loadingEl = document.createElement('div');
            loadingEl.id = 'voice-loader';
            loadingEl.className = 'dict-loading-indicator';
            
            loadingEl.textContent = window.notEn ? 'Инициализация аудио...' : 'Initializing audio...';
            document.body.appendChild(loadingEl);
            setTimeout(() => loadingEl.classList.add('show'), 10);
        }

        // 2. Сначала грузим voice.js
        const scriptVoice = document.createElement('script');
        // ?v= matters: /read/js is served immutable for a year, so an unstamped URL meant a fix in the
        // player (or in the CSS it lazily appends) stayed invisible in already-visited browsers.
        scriptVoice.src = "/read/js/voice.js?v=2026-10-26trnmode";
        
        scriptVoice.onload = () => {
            // ---> ИСПРАВЛЕНИЕ: Блокируем загрузку A-B цикла для приложения Memo <---
            // У Memo своя логика задержек и интерфейса, voice-mem.js там вызывает конфликты
            const currentPath = window.location.pathname;

            if (currentPath.includes('/memo/') && !currentPath.includes('/memorize/')) {
                window.isVoiceScriptLoaded = true;
                isVoiceInitializing = false;
                
                if (loadingEl) {
                    loadingEl.classList.remove('show');
                    setTimeout(() => loadingEl.remove(), 300);
                }
                flushVoiceCallbacks();
                return; // Прерываем цепочку, не загружая voice-mem.js
            }

            // 3. Затем voice-mem.js (он зависит от window.ttsAPI из voice.js)
            const scriptMem = document.createElement('script');
            scriptMem.src = "/read/js/voice-mem.js?v=2026-10-04v4";
            
            scriptMem.onload = () => {
                window.isVoiceScriptLoaded = true;
                isVoiceInitializing = false;
                
                if (loadingEl) {
                    loadingEl.classList.remove('show');
                    setTimeout(() => loadingEl.remove(), 300);
                }
                flushVoiceCallbacks();
            };
            
            scriptMem.onerror = () => {
                console.error("Failed to load voice-mem.js");
                window.isVoiceScriptLoaded = true; // Считаем, что ядро всё равно загружено
                isVoiceInitializing = false;
                if (loadingEl) loadingEl.remove();
                flushVoiceCallbacks();
            };
            
            document.head.appendChild(scriptMem);
        };
        
        scriptVoice.onerror = () => {
            console.error("Failed to load voice.js");
            isVoiceInitializing = false;
            voiceCallbacks = [];
            if (loadingEl) loadingEl.remove();
        };
        
        document.head.appendChild(scriptVoice);
    };

    // Перехват кликов
    const voiceClickHandler = function(e) {
        const isVoiceLink = e.target.closest('.voice-link');
        const isDynamicBtn = e.target.closest('.dynamic-tts-btn');

        if (isVoiceLink || isDynamicBtn) {
            if (window.isVoiceScriptLoaded) return; // Пусть работает логика voice.js

            e.preventDefault();
            e.stopPropagation();

            const clickX = e.clientX;
            const clickY = e.clientY;
            const target = e.target;

            window.loadVoiceScripts(() => {
                // Имитируем клик после загрузки скриптов
                const clickEvent = new MouseEvent('click', {
                    view: window, bubbles: true, cancelable: true, clientX: clickX, clientY: clickY
                });
                target.dispatchEvent(clickEvent);
            });
        }
    };

    document.addEventListener('click', voiceClickHandler, true);
})();

// === ПЕРЕХВАТ КЛИКОВ ПО HISTORY.PHP ===
document.addEventListener('click', function(e) {
    const historyLink = e.target.closest('a[href*="history.php"]');
    if (historyLink) {
        if (historyLink.classList.contains('quick-all-history-link')) return; 
        const historyData = localStorage.getItem("localSearchHistory");
        if (historyData) {
            try {
                const historyArray = JSON.parse(historyData);
                if (Array.isArray(historyArray) && historyArray.length > 0) {
                    e.preventDefault();
                    if (typeof window.toggleQuickModal === 'function') window.toggleQuickModal();
                }
            } catch (err) { console.error("History intercept error:", err); }
        }
    }
});

// Глобальные уведомления с настраиваемым таймером
window.showBubbleNotification = function(text, duration = 2500, type = 'success') {
    let bubble = document.getElementById('bubbleNotification') || document.querySelector('.bubble-notification');

    if (!bubble) {
        bubble = document.createElement('div');
        bubble.id = 'bubbleNotification';
        bubble.className = 'bubble-notification';
        document.body.appendChild(bubble);
    }

    // Удаляем все возможные цветовые классы перед установкой нового
    bubble.classList.remove('success', 'error', 'warning', 'info');
    bubble.classList.add(type);
    
    bubble.textContent = text;
    bubble.classList.add('show');

    if (window.bubbleNotificationTimer) clearTimeout(window.bubbleNotificationTimer);

    window.bubbleNotificationTimer = setTimeout(() => {
        bubble.classList.remove('show');
    }, duration);
};

// === UI ВЫДЕЛЕНИЯ ТЕКСТА И КНОПКА PLAY (Работает до загрузки voice.js) ===
window.removeAllHighlights = function() {
    document.querySelectorAll(".active-word").forEach(el => el.classList.remove("active-word"));
    const oldBtn = document.querySelector('.dynamic-tts-btn');
    if (oldBtn) oldBtn.remove();
};

// .shifted (uiextra.css) used a HARDCODED right:132px, sized for scrollToTopBtn sitting at
// its own hardcoded right:90px — and this button's own CSS default (right:90px, no arrow
// visible) is a THIRD hardcoded guess. All three numbers assume #language-button is some
// fixed width, but search/index.html's placeScrollTopButton() exists specifically BECAUSE
// it isn't (its label varies with interface language) — so any of these static fallbacks
// can still collide with it (owner caught it live: play button landed on top of "Pāli Eng").
// Rather than add a FOURTH guessed constant, avoid ALL currently-visible right-corner
// neighbors by their real rects — same technique placeScrollTopButton() already uses for
// just the arrow, extended to also cover the language pill (always present) and skip
// whichever of the two isn't actually rendered right now (checked via display, not
// opacity — see the getBoundingClientRect()-returns-zeros bug this replaced).
// Owner: "ScrollToTop appears at a bigger distance than [TTS]... make them equal, independent of
// which order the buttons appear in" — this button's own neighbor-gap was a DIFFERENT constant
// (8px) than the one already established between #scrollToTopBtn and #language-button themselves
// (right:90 vs right:20, both 38px wide → 32px edge-to-edge gap; search/index.html's own
// placeScrollTopButton() independently uses that same "+32" for its arrow-to-language gap). Using
// 8 here meant the TTS button sat closer to whichever neighbor it was avoiding than that neighbor
// sits from ITS OWN neighbor — inconsistent depending on which pair happened to be visible.
// One shared constant, used everywhere in this corner cluster, fixes it regardless of order.
// Shrunk from 32 to 19 (owner: gap between these buttons was too big).
const CORNER_BUTTON_GAP = 5; // same 5px as placeScrollTopButton() in search/index.html (owner: equal gaps)
// #dg-langpill (home.js) is the reader's language control; #language-button is hidden there.
function cornerButtonRight() {
    const rightCornerNeighbors = [document.getElementById('scrollToTopBtn'), document.getElementById('dg-langpill'), document.getElementById('language-button')]
        .filter(function (el) { return el && window.getComputedStyle(el).display !== 'none'; })
        .map(function (el) { return el.getBoundingClientRect(); })
        .filter(function (r) { return r.width > 0; });
    if (!rightCornerNeighbors.length) return '';
    const leftmost = Math.min.apply(null, rightCornerNeighbors.map(function (r) { return r.left; }));
    return Math.round((window.innerWidth - leftmost) / (window.dgZoom ? window.dgZoom() : 1) + CORNER_BUTTON_GAP) + 'px'; // screen px -> style px under page zoom
}
function repositionTtsButton() {
    const btn = document.querySelector('.dynamic-tts-btn');
    if (!btn) return;
    btn.style.right = cornerButtonRight();
}
// scrollToTopBtn only TOGGLES DISPLAY on scroll (smoothScroll.js, window.scrollY > 600) — it
// doesn't move, but its appearance/disappearance mid-scroll changes which neighbors the TTS
// button needs to avoid. addTtsButton() only recalculates on segment change, not on scroll, so
// a smooth scroll (TTS auto-advance or manual) that crosses that 600px threshold left the TTS
// button's position stale relative to a neighbor that just appeared — owner: "buttons pile up
// in the corner during smooth scroll". rAF-throttled so this doesn't run more than once per
// frame during a scroll/animation.
let ttsRepositionQueued = false;
window.addEventListener('scroll', function () {
    if (ttsRepositionQueued) return;
    ttsRepositionQueued = true;
    requestAnimationFrame(function () { ttsRepositionQueued = false; repositionTtsButton(); });
}, { passive: true });

window.addTtsButton = function(containerElement, specificElement, force) {
    // Безопасная проверка видимости плеера (до загрузки voice.js ttsState не существует)
    const player = document.getElementById('voice-player-container');
    const isPlayerVisible = player && player.classList.contains('active');
    const isSpeakingOrPaused = typeof ttsState !== 'undefined' && (ttsState.speaking || ttsState.paused);

    // force=true (reader/common.js: title play icon, context menu "Voice") means the user
    // explicitly picked THIS segment to play — skip the "don't interrupt with a floating button
    // while already reading" guard below, which exists for passive text clicks, not deliberate
    // play commands. Owner: "Ссылка войс либо продолжает ТТС либо проигрывает перевод" — without
    // this, addTtsButton() silently no-opped while speaking, leaving the OLD .dynamic-tts-btn (a
    // different segment/language) in place, so the click handler resumed/continued that instead.
    if (isPlayerVisible && isSpeakingOrPaused && !force) return;

    const oldBtn = document.querySelector('.dynamic-tts-btn');
    if (oldBtn) oldBtn.remove();

    const btnContainer = document.createElement('div');
    btnContainer.className = 'dynamic-tts-btn';
    btnContainer.innerHTML = `<img src="/assets/svg/play.svg" alt="Play">`;
    // Set the real position BEFORE the element is ever in the document, not right after — owner:
    // "она с самого края экрана едет" (it slides in from the screen edge). The CSS still carries
    // a static right:90px fallback (reader/css/uiextra.css, from before the pill started hugging
    // the text column on wide screens instead of the viewport edge — see search/css/home.css
    // .dg-lpill); appendChild-then-reposition let the browser paint that stale 90px as this
    // button's first real frame, and `transition: all` (same file) then animated it edge→pill.
    // Computing the target first means the FIRST paint is already correct — nothing to slide from.
    // Later repositions (scroll, neighbors moving) still go through repositionTtsButton() below
    // and still animate, same as before — only the initial spawn skips the bogus edge-to-pill leg.
    btnContainer.style.right = cornerButtonRight();

    document.body.appendChild(btnContainer);
};

window.activateSegmentForTTS = function(element, force) {
    if (!element) return;

    let targetElement = element;
    if (!targetElement.matches('[class*="-lang"]')) {
        // the first line shown: with the Pali hidden the first one is the hidden Pali, the mark went unseen (owner 2026-12-19)
        const langs = targetElement.querySelectorAll('[class*="-lang"]');
        const childLang = Array.prototype.find.call(langs, n => getComputedStyle(n).display !== 'none') || langs[0];
        if (childLang) {
            targetElement = childLang;
        } else {
            return;
        }
    }

    window.removeAllHighlights();
    targetElement.classList.add("active-word");

    const rowContainer = targetElement.closest("[id]") || targetElement;
    window.addTtsButton(rowContainer, targetElement, force);
};

document.addEventListener("click", function (e) {
    // Игнорируем клики по самому плееру, кнопкам настроек или кнопке Play
    if (e.target.closest('.tts-ignore') || e.target.closest('.dynamic-tts-btn')) return;

    // === ИСКЛЮЧЕНИЕ ДЛЯ /toc — оглавление показывает вложенный легаси-фрагмент Патимоккхи
    // (assets/texts/bupm.php/bipm.php), у которого текст в тех же .pli-lang классах, что и в
    // ридере — без этого исключения клик по нему создаёт плавающую .dynamic-tts-btn/active-word
    // на странице, которая никакого чтения там не запускает (owner: "active word проверка не
    // должна и динамик ТТС кнопка не должна появляться для блока переводчики вообще" — кнопка
    // всплывала поверх всей страницы, включая панель переводчиков, после клика где угодно). ===
    if (document.body.classList.contains('dg-state-toc')) return;
    // ==========================================

    // A tap on a search-result row's own cells (title, words, counts, the expand arrow) — not on
    // a link or button there — arms the play button on that result's first quote (owner: start
    // listening without expanding a row and tapping a quote first). The quote is always in the
    // row's Quote cell (td.none, hidden until expanded), so play reads exactly what a tap on that
    // quote + play reads: this result's quotes, then the next results'. Before this, a tap on the
    // title text armed the title itself, which has no segment id, and play did nothing.
    // The translation line is picked unless the saved voice mode is Pali-only: voice.js switches
    // the mode to match the tapped line, so this keeps the user's mode as it is.
    const resultRow = e.target.closest('#results-tbody > tr:not(.child)');
    const rowQuote = resultRow && !e.target.closest('a, button, input, select, textarea, label') && resultRow.querySelector('td.none .quote-segment');
    if (rowQuote) {
        const pali = rowQuote.querySelector('.pli-lang');
        const target = localStorage.getItem('tts_preferred_mode') === 'pi' ? pali : (rowQuote.querySelector('span[class*="-lang"]:not(.pli-lang)') || pali);
        if (target) {
            if (target.classList.contains('active-word')) { window.removeAllHighlights(); return; }
            window.activateSegmentForTTS(target);
            if (!window.isVoiceScriptLoaded && typeof window.loadVoiceScripts === 'function') window.loadVoiceScripts(() => {}, true);
            return;
        }
    }

    const clickedSegment = e.target.closest('[class*="-lang"]');

    if (clickedSegment) {
        // Если кликнули по уже выделенному слову - снимаем выделение
        if (clickedSegment.classList.contains("active-word")) {
            window.removeAllHighlights();
            return;
        }
        window.activateSegmentForTTS(clickedSegment);

        // Раньше здесь был безусловный `if (isSearchResult) return;` ДО этой ветки — он
        // определял "страница результатов" по пути/query (`path === '/' && search.includes('q=')`),
        // который перестал совпадать, когда роутер стал переписывать `/?q=...` в чистые `/keyword`
        // URL (см. router.js) — на деле проверка молча никогда не срабатывала, и клик уже включал
        // active-word/кнопку на выдаче. Но loadVoiceScripts() (см. её собственную проверку выше в
        // этом файле) на выдаче НЕ грузит voice.js без force=true — а её вызывает только пункт
        // "Слушать" в контекстном меню. Плавающая кнопка от клика по слову появлялась, но не
        // работала: слушателя handleSuttaClick ещё не существовало (owner: "можно стартануть ттс
        // через меню, но не через дин ттс кнопку"). Форсируем загрузку здесь тем же способом, что
        // уже использует title-play-button в reader/common.js — активируем сразу (для мгновенной
        // визуальной реакции), грузим скрипт в фоне, БЕЗ авто-клика по кнопке (в отличие от
        // reader/common.js — здесь клик по слову должен только взвести кнопку, а не сразу играть).
        if (document.body.classList.contains('dg-state-results') && !window.isVoiceScriptLoaded && typeof window.loadVoiceScripts === 'function') {
            window.loadVoiceScripts(() => {}, true);
        }
        return;
    }

    // Если клик был мимо текста и мимо плеера - снимаем выделение
    if (
        !e.target.closest(".voice-player") &&
        !e.target.closest(".tts-mode-select") &&
        !e.target.closest(".tts-rate-select") &&
        !e.target.closest(".tts-win") &&                   // floating windows of the TTS player (on <body>)
        !e.target.closest("#tts-scroll-toggle") && 
        !e.target.closest(".dynamic-tts-btn") &&
        // ДОБАВЛЕННЫЕ ИСКЛЮЧЕНИЯ: сохраняем активный TTS для меню и модалок
        !e.target.closest(".modal") &&                     // Клики внутри модального окна
        !e.target.closest("[data-bs-toggle='modal']") &&   // Кнопки, открывающие модалки
        !e.target.closest(".smart-panel") &&               // Панель шестеренки
        !e.target.closest(".smart-btn") &&                 // Кнопки шестеренки/оглавления
        !e.target.closest("#smart-gear-btn") &&            // Сама кнопка шестеренки
        // The site's chrome: the burger and its menu (reader modes), the sheets and the toolbar buttons. The Active
        // Word is where the reader is: a mode switch from the menu keeps that line (captureReadingAnchor), so opening
        // the menu must not drop it (owner 2026-11-08: «при нажатии бургера Active Word пропадает»).
        !e.target.closest(".dg-menu-btn, #dg-drawer, #dg-drawer-backdrop, .dg-sheet, #dg-sheet-backdrop, .dg-icon-btn, #dg-langpill")
    ) {
        window.removeAllHighlights();
    }
});

// ========================================================================

// 1/2-column mode toggle (#toggle-mode / #toggle-mode-results, .toggle-mode-btn) — legacy
// switchView.js does the same thing but only on DOMContentLoaded, which never fires again once
// the SPA has already loaded (same trap reader/common.js was ported to fix). Written fresh
// here instead of patching the shared prod file. localStorage.viewMode is one setting for the
// whole site (owner: "1/2 колонки — кнопка включения и сам режим", "везде одинаково") — applied
// to BOTH #sutta (reader) and #search-pane (results) together rather than tracking which view
// is currently active, since only the visible one's CSS has any visual effect and #sutta always
// exists in the DOM (empty shell) even on the results page. megareader.js separately re-applies
// .column-view to #sutta on every buildSutta() render from the same localStorage key — this
// only needs to keep BOTH containers and BOTH button icons in sync on toggle/load, not on every
// render.
// Owner: 1/2-column mode only makes sense with 2+ translation LANGUAGES on screen — a single
// language has nothing to put beside Pali in a second column ('mt'/'ee' reader modes are two
// TRANSLATORS of the same one language, still "one language" for this check). READER_MODE.columns
// is the real language list of the active reader mode (reader/mode-table.json);
// lastSearchJson.metadata.langs is the same for the current search results. Neither present yet
// (button hasn't seen a page context) — don't gate, only narrow once we actually know.
function dgApplyColumnMode() {
    var isColumns = (localStorage.getItem('viewMode') || 'alternate') === 'columns';
    ['sutta', 'search-pane'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.classList.toggle('column-view', isColumns);
    });
    document.querySelectorAll('.toggle-mode-btn').forEach(function (btn) {
        var img = btn.querySelector('img');
        if (img) img.src = '/assets/svg/align-' + (isColumns ? 'left' : 'right') + '.svg';
    });
}
function dgToggleColumnMode() {
    // The reader stays on the line it was reading (owner 2026-11-12, DG 613, mn88 in Compare: lines <-> columns jumped
    // elsewhere): the segment under a point a third down the screen is found by its id before the switch and brought back to the
    // same height after it - for a moment, as the editions' view redraws and the header settles; the reader's own scroll stops it.
    var probe = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 3);
    var seg = probe && probe.closest ? probe.closest('#sutta span[id], #sutta [data-dd]') : null;
    if (seg && !seg.id) seg = seg.closest('span[id]');
    var anchorId = seg && seg.id, anchorTop = seg ? seg.getBoundingClientRect().top : 0;
    var isColumns = (localStorage.getItem('viewMode') || 'alternate') !== 'columns';
    localStorage.setItem('viewMode', isColumns ? 'columns' : 'alternate');
    dgApplyColumnMode();
    if (anchorId) {
        var stop = false, until = Date.now() + 1200, quit = function () { stop = true; };
        ['wheel', 'touchstart', 'keydown'].forEach(function (t) { window.addEventListener(t, quit, { once: true, passive: true }); });
        (function settle() {
            if (stop) return;
            var el = document.getElementById(anchorId);
            if (el && el.getClientRects().length) {
                var d = el.getBoundingClientRect().top - anchorTop;
                if (Math.abs(d) > 2) window.scrollBy({ top: d, behavior: 'instant' });
            }
            if (Date.now() < until) requestAnimationFrame(settle);
        })();
    }
    // Keep the quick-settings toggle in sync no matter which of the two paths (toolbar click or
    // Alt+C) fired — single source of truth, quick.reading's own click already re-renders itself.
    if (typeof window.refreshQuickSettings === 'function') window.refreshQuickSettings();
}
document.addEventListener('DOMContentLoaded', dgApplyColumnMode);
if (document.readyState !== 'loading') dgApplyColumnMode();
document.addEventListener('click', function (e) {
    if (!e.target.closest('.toggle-mode-btn')) return;
    e.preventDefault();
    dgToggleColumnMode();
});
document.addEventListener('keydown', function (e) {
    if (e.altKey && e.code === 'KeyC') dgToggleColumnMode();
});

function checkStorage(key) {
    if (localStorage.getItem(key) !== null) {
        alert(`Запись "${key}" есть в localStorage! Значение: ${localStorage.getItem(key)}`);
    } else {
      
     alert(`Записи "${key}" нет.`); 
    }
}

// Вызов проверки для ttsEnabled
//checkStorage('removePunct');

// 1. Обработка URL-параметров при загрузке
(function () {
  try {
    const url = new URL(window.location.href);

    // --- TTS как читалка ---
    if (url.searchParams.has('tts')) {
      const raw = url.searchParams.get('tts');
      const val = raw ? raw.toLowerCase() : '';

      const allowedModes = ['pi', 'trn', 'pi-trn', 'trn-pi'];

      // tts=pi | trn | pi-trn | trn-pi
      if (allowedModes.includes(val)) {
        localStorage.setItem('tts_preferred_mode', val);
      }
    }

    // --- Скорость ---
    if (url.searchParams.has('ttsRate')) {
      const rate = parseFloat(url.searchParams.get('ttsRate'));
      if (!isNaN(rate) && rate > 0) {
        localStorage.setItem('tts_preferred_rate', rate.toString());
      }
    }

  } catch (e) {
    console.error('Ошибка обработки URL:', e);
  }
})();

const MAX_HISTORY = 8400;


function processSearchQuery(query) {
    return query.toLowerCase()
        .replace(/\s*https?:\/\/\S+/gi, '')
        .replace(/\s*www\.\S+/gi, '')
        .replace(/^"|"$/g, '')
        .trim();
}

// === ЦЕНТРАЛИЗОВАННОЕ ФОРМАТИРОВАНИЕ КЛЮЧЕЙ ===
// A text inside a range file comes as "an1.11-20:an1.17:1.1" (range : text : segment). History,
// favorites and the field's suggestions keep just the text, "an1.17" (owner) — /an1.17 opens the
// same place, the router resolves it back to its range file.
const RANGE_TEXT_SLUG = /^[a-z]+[\d.]*\d+-\d+:([a-z]+[\d.]*\d)(?::\S*)?$/i;
function formatSlug(str) {
    if (!str) return '';
    let trimmed = String(str).trim();
    const sp = trimmed.search(/\s/), head = sp === -1 ? trimmed : trimmed.slice(0, sp);
    const inRange = head.match(RANGE_TEXT_SLUG);
    if (inRange) trimmed = inRange[1] + (sp === -1 ? '' : trimmed.slice(sp));

    // 1. МЕМО (цитаты): оставляем как есть, сохраняем оригинальный регистр
    if (trimmed.startsWith('memo_')) {
        return trimmed;
    }

    // Находим позицию самого первого пробела
    const firstSpaceIndex = trimmed.indexOf(' ');

    // 2. ПОИСК ИЛИ СУТТА БЕЗ ПРОБЕЛОВ (например, "kacchapa" или "MN16")
    if (firstSpaceIndex === -1) {
        return trimmed.toLowerCase();
    }

    // 3. ПОИСК ИЛИ СУТТА С ПРОБЕЛАМИ (например, "MN16 Mahāsīhanāda Sutta")
    // Первое слово (id/запрос) с маленькой, остальное (title) как есть
    const slug = trimmed.slice(0, firstSpaceIndex).toLowerCase(); 
    const title = trimmed.slice(firstSpaceIndex); 

    return slug + title;
}


// The open text's title for its history label. The reader has it from /api/text (online, or the app's
// SQLite through the same fetch shim) — megareader.js renderNavigation() writes "<title> <slug>" into
// document.title right before it calls addToSearchHistory(). The 510 KB textinfo.js title map is gone
// (owner): no title here = the entry keeps its bare id.
function readerHistoryTitle(suttaId) {
    const slug = window.dgReaderSlug;
    if (!slug || slug.toLowerCase() !== suttaId) return null;
    const tail = ' ' + slug.replace(/pli-tv-|b[ui]-vb-/g, '');
    return document.title.endsWith(tail) ? document.title.slice(0, -tail.length).trim() || null : null;
}

async function addToSearchHistory(title) {
    try {
        const url = new URL(window.location.href);
        // Раньше здесь смотрели ТОЛЬКО ?q= — легаси-формат ссылок. Собственная навигация сайта
        // (search/index.html, reader) уже давно ушла на чистые пути /{keyword} без ?q= (см.
        // TODO.md поиск п.21) — из-за этого история практически никогда не писалась для обычных
        // успешных открытий, только для узкого fallback-пути, который всё ещё кладёт запрос в
        // ?q= (например, при "не найдено" — отсюда и жалоба "сохраняются только опечатки").
        // Тот же приём, что уже использует сама search/index.html для определения текущего
        // запроса по чистому URL (см. её инлайн-скрипт с lastSegment).
        let qParam = url.searchParams.get("q");
        if (!qParam) {
            const segments = url.pathname.split('/').filter(Boolean);
            const last = segments.pop();
            if (last && !['search', 'index.html', 'result', 'nodejs', 'settings', 'reader', 'login', 'history.php'].includes(last.toLowerCase())) {
                try { qParam = decodeURIComponent(last); } catch (e) { qParam = last; }
            }
        }
        if (!qParam) return;

        let key = processSearchQuery(qParam);
        // «Несколько слов» (dg-node#26): history shows the plain words and the mode, "dukkh samud (абзац)" — short, it is a history row;
        // the stored address keeps the operator, so picking the entry runs the same search.
        const wordsMode = /\s&&\s/.test(key) ? 'para' : /\s&\s/.test(key) ? 'text' : null;
        if (wordsMode) {
            const ru = (document.documentElement.lang || '').startsWith('ru');
            key = key.split(/\s&&?\s/).join(' ') + (wordsMode === 'para' ? (ru ? ' (абзац)' : ' (paragraph)') : (ru ? ' (весь текст)' : ' (all text)'));
        }

        // 1. Быстрое локальное сохранение (функция вернет ключ, возможно уже улучшенный из истории)
        const savedKey = await saveToHistory(key, url);

        // 2. Название текста — ТОЛЬКО если это сутта (есть цифры) и НЕТ пробела (т.е. названия еще нет).
        // A segment link ("sn56.48:1.4") is labelled "sn56.48 Title": the segment is in the stored href.
        if (/\d/.test(savedKey) && !savedKey.includes(' ')) {
            const suttaId = savedKey.split(':')[0];
            title = title || readerHistoryTitle(suttaId);
            if (title) await saveToHistory(`${suttaId} ${title.trim()}`, url);
        }
    } catch (e) {
        console.error("Ошибка сохранения истории:", e);
    }
}

window.dgSaveToHistory = saveToHistory;   // the contents (toc.js) save the Pātimokkha too; a reference, not a wrapper:
                                           // in the global scope "saveToHistory" IS window.saveToHistory
async function saveToHistory(key, url) {
    key = formatSlug(key); 
    const value = url.pathname + url.search + url.hash;
    // The Pātimokkha is one history entry, the last place in it (owner 2026-11-09: in the apps the launcher shows the
    // history, not the PWA's Pātimokkha shortcuts): its contents (/toc/pm, toc.js) and every rule read from there
    // (/pli-tv-bu-pm:…) save under one name, so it moves to the top with the newest place instead of a row per rule.
    const pmSide = /^\/(toc\/(pm|bupm|bu-pm)|pli-tv-bu-pm)\b/.test(url.pathname) ? 'bu' : /^\/(toc\/(bipm|bi-pm)|pli-tv-bi-pm)\b/.test(url.pathname) ? 'bi' : null;
    // the Pātimokkha's entry is its short name, as typed and as the PWA's shortcuts have it (owner 2026-11-12: «bupm, bipm»);
    // what the row opens is the address with the reader's place (/toc/bipm#bi-pj5, toc.js), never the name as a search
    if (pmSide) key = pmSide === 'bu' ? 'bupm' : 'bipm';
    const timestamp = new Date().toISOString();
  
    let history = JSON.parse(localStorage.getItem("localSearchHistory")) || [];
    
    const firstWord = key.split(/\s+/)[0];
    const isSutta = /\d/.test(firstWord);
    // issue #5: strip ':segment' before grouping — a raw un-enhanced entry ("sn56.48:1.4") and
    // its later-enhanced replacement ("sn56.48 Dutiyachiggaḷayugasutta", segment now dropped from
    // the label by addToSearchHistory) must land on the same rootKey so the enhanced one replaces the
    // raw one below instead of sitting next to it as a duplicate row.
    const rootKey = isSutta ? firstWord.split(':')[0] : key;

    let bestKey = key;

    history = history.filter(([k]) => {
        if (k === key) return false;

        if (isSutta) {
            const kRoot = formatSlug(k).split(/\s+/)[0].split(':')[0]; // an old "range:text:seg" row too
            if (kRoot === rootKey) {
                if (k.length > bestKey.length) {
                    bestKey = k;
                }
                return false; 
            }
        }
        return true;
    });
    
    history.unshift([bestKey, value, timestamp]);
    localStorage.setItem("localSearchHistory", JSON.stringify(history.slice(0, MAX_HISTORY)));
    
    // --- ИЗМЕНЕНО: Атомарная отправка истории ---
    if (typeof syncHistoryItemToCloud === 'function') {
        syncHistoryItemToCloud(bestKey, value, timestamp);
    }

    if (typeof window.refreshQuickModalData === 'function' && window.quickModalIsOpen) {
        window.refreshQuickModalData();
    }

    return bestKey; 
}


// #paliauto sits in the sticky header stack that search/index.html's autoHideHeader() slides
// off-screen on scroll (body.dg-header-hidden) — focusing it with the stack hidden left the box
// invisible even though it technically had focus. Un-hide on every "/" press, whether or not the
// box already had focus (see handleInputKeydown below for the already-focused case).
function revealStickyHeader() {
    document.body.classList.remove('dg-header-hidden');
    if (typeof window.dgApplyHeaderPadding === 'function') window.dgApplyHeaderPadding();
}

//установка фокуса в инпуте по нажатию /
document.addEventListener('keydown', function(event) {
    // Проверяем именно символ / (код 191 или Slash)
    if (event.key === '/' || event.code === 'Slash') {
        // Typing "/" or "?" in a textarea, select or contentEditable stays there (inputs stop it themselves below)
        const el = event.target;
        if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
        // Проверяем, активно ли модальное окно через глобальный window (защита от ReferenceError)
        const isModalActive = window.quickModalIsOpen && document.getElementById('quickSearchInput');


        // Если модальное окно активно, устанавливаем фокус в его поле ввода
        if (isModalActive) {
            const modalInput = document.getElementById('quickSearchInput');
            event.preventDefault();
            modalInput.focus();
            modalInput.setSelectionRange(modalInput.value.length, modalInput.value.length);
            return; // Прерываем выполнение, так как модальное окно активно
        }

        // Ищем все возможные инпуты (оригинальная логика)
        const inputs = document.querySelectorAll(
            '#paliauto[type="search"], #paliauto[type="text"], .dtsb-value.dtsb-input'
        );

        // Если нет ни одного подходящего инпута - выходим
        if (inputs.length === 0) return;

        // Берем первый подходящий инпут
        const input = inputs[0];

        // Предотвращаем действие по умолчанию только если нашли инпут
        event.preventDefault();

        // Фокусируемся и перемещаем курсор в конец
        input.focus();
        if (input.setSelectionRange) input.setSelectionRange(input.value.length, input.value.length); // not on SearchBuilder's <select>
        revealStickyHeader();
    }
});

// Отключаем перехват / когда фокус уже в инпуте
const handleInputKeydown = (event) => {
    if (event.key === '/' || event.code === 'Slash') {
        event.stopPropagation();
        // #paliauto has `autofocus`, so it's document.activeElement most of the time even while
        // scrolled out of view under a hidden sticky header — the branch above never runs for it
        // (stopPropagation here keeps this keydown from ever reaching that document listener), so
        // this is the only place left to un-hide the header for the common "already focused" case.
        if (event.target && event.target.id === 'paliauto') revealStickyHeader();
    }
};

// Вешаем обработчики на все существующие и будущие инпуты
document.querySelectorAll('input').forEach(input => {
    input.addEventListener('keydown', handleInputKeydown);
});

// Наблюдатель для динамически добавляемых инпутов
new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
            if (node.nodeName === 'INPUT') {
                node.addEventListener('keydown', handleInputKeydown);
            } else if (node.querySelectorAll) {
                node.querySelectorAll('input').forEach(input => {
                    input.addEventListener('keydown', handleInputKeydown);
                });
            }
        });
    });
}).observe(document.body, { childList: true, subtree: true });

//конец фокуса в инпуте по нажатию / 


function loadModal(modalId, modalFile) {
    fetch(modalFile)
        .then(response => response.text())
        .then(html => {
            document.getElementById("modalContainer").innerHTML = html;
            let modal = new bootstrap.Modal(document.getElementById(modalId));
           //modal.show();
        })
        .catch(error => console.error("Ошибка загрузки модального окна:", error));
}

//loadModal("paliLookupInfo", "/assets/common/modalsSC.html");




// Функция для обновления ссылок
// --- DYNAMIC LINKS UPDATE SYSTEM (Merged) ---

function updateDemoLinks() {
  // 1. Собираем все текущие параметры из URL
  const urlParams = new URLSearchParams(window.location.search);
  
  // 2. Определяем приоритетный источник запроса (q)
  let newQ = '';
  const input = document.getElementById('paliauto');
  
  // А. Инпут (наивысший приоритет)
  if (input && input.value && input.value.trim() !== "") {
    newQ = input.value.trim();
  } 
  // Б. Активное слово (если инпут пуст)
  else {
    const activeWord = document.querySelector('.active-word');
    if (activeWord) {
       newQ = activeWord.id || activeWord.closest('[id]')?.id || '';
    }
  }
  
  // Обновляем параметр 'q', если нашли новое значение в интерфейсе
  if (newQ) {
      urlParams.set('q', newQ);
  }

  // 3. Demo links open the SPA reader in each mode (legacy /read/, /r/, /d/, /mt/, /memorize/ are
  //    gone: dg-fastify redirects them). Only Reverse and Full Reverse still have their own pages.
  const q = urlParams.get('q') || 'sn56.11';
  const isRuUi = window.location.href.includes('/ru/') || localStorage.siteLanguage === 'ru';
  const hash = window.location.hash || '';
  const spa = (mode) => {
    const params = new URLSearchParams();
    if (mode) params.set('mode', mode);
    if (isRuUi) params.set('lang', 'ru');
    const qs = params.toString();
    return '/' + encodeURIComponent(q) + (qs ? '?' + qs : '') + hash;
  };
  const legacyQs = '?' + urlParams.toString() + hash;
  const linksMap = {
    stDemo: spa(''),
    mtDemo: spa('multi'),
    memDemo: spa('memorize'),
    dDemo: spa('devanagari'),
  };
  Object.keys(linksMap).forEach(id => {
    const linkEl = document.getElementById(id);
    if (linkEl) linkEl.href = linksMap[id];
  });
}

// --- Триггеры (Events) ---

// 1. При загрузке страницы
document.addEventListener("DOMContentLoaded", updateDemoLinks);

// 2. При вводе в поиск
const searchInput = document.getElementById('paliauto');
if (searchInput) {
    searchInput.addEventListener('input', updateDemoLinks);
    searchInput.addEventListener('focus', updateDemoLinks);
}

// 3. При наведении мыши (Hover) на кнопки меню
document.body.addEventListener('mouseenter', (e) => {
    // Реагируем, если навели на ссылку с ID, содержащим "Demo"
    if (e.target.closest && e.target.closest('[id*="Demo"]')) {
        updateDemoLinks();
    }
}, true);

// 4. Перед правым кликом (чтобы скопировать актуальную ссылку)
document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('a')) {
        updateDemoLinks();
    }
}, true);

  //end 




//sett8ngs management

document.addEventListener("DOMContentLoaded", function() {

  const scriptSelect = document.getElementById('script-select');
  const dictSelect = document.getElementById('dict-select');

  const applyButton = document.getElementById('apply-button');
  const resetButton = document.getElementById('reset-button');
  const settingsButton = document.getElementById('settingsButton');
  const helpButton = document.getElementById('helpMessage');
  const goButton = document.querySelector('.go-button'); // Кнопка "Go"



function shouldIgnoreKeyEvent() {
  // Раньше проверялся только #paliauto — любое другое поле ввода/textarea (например Filter:
  // в результатах поиска, или будущие инпуты) не было защищено, и горячие клавиши вроде
  // Ctrl+←/→ или Alt+J перехватывали ввод прямо во время печати. Общая проверка по тегу/
  // contentEditable, не по конкретному id.
  const activeElement = document.activeElement;
  return !!activeElement && (
    activeElement.tagName === "INPUT" ||
    activeElement.tagName === "TEXTAREA" ||
    activeElement.isContentEditable
  );
}



window.addEventListener("keydown", (event) => {
    if (event.key === 'Escape' || event.code === 'Escape') {
        // A floating window of the TTS player (speed, mode, voice) takes the first Esc itself (voice.js)
        if (document.querySelector('.tts-win.on')) return;

        // ==========================================
        // ПРИОРИТЕТ 1: ПОДСКАЗКИ (Hints)
        // ==========================================
        
        // --- 1.1. Voice Hint ---
        const voiceHint = document.getElementById('active-voice-hint');
        if (voiceHint) {
            const closeHintBtn = document.getElementById('closeVoiceHintBtn');
            if (closeHintBtn) {
                closeHintBtn.click();
                event.preventDefault();
                return;
            }
        }

        // --- 1.2. Any visible notice: toasts, banners, hints ---
        // Owner: one rule for every notice the site shows, not a line per banner. A notice is
        // anything with role="status"/"alert" or a toast/notification/announce/hint class. Esc
        // presses its own close button when it has one (so whatever that button remembers — e.g.
        // a dismissed announcement — is kept), otherwise just hides it. The last one in the DOM
        // goes first: that is the one drawn on top.
        const NOTICE_SELECTOR = '[role="status"], [role="alert"], .bubble-notification, .dg-bottom-toast, .hint, [class*="toast"], [class*="notification"], [class*="announce"]';
        const CLOSE_LABEL = /close|dismiss|hide|закрыть|скрыть/i;
        const notices = [...document.querySelectorAll(NOTICE_SELECTOR)].reverse();
        for (const notice of notices) {
            const style = window.getComputedStyle(notice);
            const rect = notice.getBoundingClientRect();
            const visible = style.display !== 'none' && style.visibility !== 'hidden' &&
                            parseFloat(style.opacity) > 0.05 && rect.width > 2 && rect.height > 2;
            if (!visible) continue;
            const closeButton = [...notice.querySelectorAll('button, [role="button"], a')].find(el =>
                CLOSE_LABEL.test(el.getAttribute('aria-label') || '') || CLOSE_LABEL.test(el.title || '') ||
                /(^|[-_\s])close([-_\s]|$)|dismiss/i.test(el.className && el.className.toString()) ||
                ['×', '✕', '✖'].includes((el.textContent || '').trim()));
            if (closeButton) closeButton.click();
            else if (notice.classList.contains('show')) notice.classList.remove('show');
            else continue; // a live region with nothing to close (e.g. a screen-reader status line)
            event.preventDefault();
            return;
        }


        // ==========================================
        // ПРИОРИТЕТ 2: СЛОВАРИ (Dictionaries)
        // ==========================================

        // --- 2.1. FDG Popup ---
        const fdgPopupElement = document.querySelector('.fdg-popup');
        if (fdgPopupElement && fdgPopupElement.style.display === 'block' && fdgPopupElement.style.visibility !== 'hidden') { // hidden = warmed, not open
            const fdgCloseButton = fdgPopupElement.querySelector('.fdg-close-btn');
            if (fdgCloseButton) {
                fdgCloseButton.click();
                event.preventDefault();
                return;
            }
        }

        // --- 2.2. Pali Lookup Popup (Главный словарь) ---
        const paliLookupPopupElement = document.querySelector('.popup');
        if (paliLookupPopupElement && paliLookupPopupElement.style.display === 'block') {
            const paliLookupCloseButton = paliLookupPopupElement.querySelector('.close-btn');
            if (paliLookupCloseButton) {
                paliLookupCloseButton.click();
                event.preventDefault();
                return;
            }
        }

        // ==========================================
        // ПРИОРИТЕТ 3: МОДАЛЬНЫЕ ОКНА (Modals & Banners)
        // ==========================================

        // --- 3.0. Quick settings dropdown (home.js #dg-quick) ---
        // Opened from the quick window's own gear it lies ON TOP of that window: Esc closes the
        // dropdown only, the window stays (next Esc closes it, 3.1).
        if (document.querySelector('#dg-quick.show') && window.DgHome && typeof window.DgHome.closeQuick === 'function') {
            window.DgHome.closeQuick();
            event.preventDefault();
            return;
        }

        // --- 3.1. Quick Modal (Cattāri Ariyasaccāni) ---
        if (window.quickModalIsOpen) {
            if (typeof window.toggleQuickModal === 'function') {
                window.toggleQuickModal(); 
                event.preventDefault();
                return;
            }
        }

        // --- 3.2. PWA Banner ---
        const pwaBanner = document.getElementById('pwa-banner');
        if (pwaBanner && pwaBanner.offsetParent !== null) { 
            const closePwaBtn = document.getElementById('closePwaBanner');
            if (closePwaBtn) {
                closePwaBtn.click();
                event.preventDefault();
                return;
            }
        }

        // --- 3.3. Основные модальные окна (Settings, Help и т.д.) ---
        const closeBtnElements = document.querySelectorAll('.btn-close');
        if (closeBtnElements.length > 0) {
            let modalClosed = false;
            closeBtnElements.forEach(button => {
                if (button.offsetParent !== null) {
                    button.click();
                    modalClosed = true;
                }
            });
            // Возвращаемся, только если действительно закрыли видимое окно
            if (modalClosed) {
                event.preventDefault();
                return; 
            }
        }

        // --- 3.4. In-page find panel (dg-page-find-ui.js) ---
        // Owner: Esc closes it like any other window, also when its field is not focused (with the
        // field focused its own keydown handler already does it). Pressing its own close button
        // keeps the panel's cleanup (highlights, list) in one place.
        const findPanel = document.querySelector('.dg-find-panel:not([hidden])');
        if (findPanel) {
            const findClose = [...findPanel.querySelectorAll('button')].find(b => /^close/i.test(b.title || ''));
            if (findClose) {
                findClose.click();
                event.preventDefault();
                return;
            }
        }

        // Let open home.js overlays handle Escape without stopping TTS or clearing active highlights.
        if (document.querySelector('#dg-drawer.show, #dg-sheet.show, #dg-settings-sheet.show, #dg-mega.show, #dg-ts:not([hidden]), #dg-lpmenu:not([hidden]), #rsubp[data-open="true"], #subp[data-open="true"]')) {
            return;
        }

        // ==========================================
        // ПРИОРИТЕТ 4: TTS И ВЫДЕЛЕНИЯ (Active Word)
        // ==========================================
        
        const dropdown = document.querySelector('.voice-dropdown');
        const isDropdownActive = dropdown && dropdown.classList.contains('active');
        const isHighlightActive = document.querySelector('.active-word');

        // Безопасная проверка, чтобы не уронить скрипт до загрузки voice.js
        const isTtsActive = typeof ttsState !== 'undefined' && (ttsState.speaking || ttsState.paused);

        // Если что-то играет, открыто меню или выделен текст
        if (isTtsActive || isDropdownActive || isHighlightActive) {
            event.preventDefault();
            
            if (typeof stopPlayback === 'function') {
                stopPlayback();        // Остановить звук, сбросить state
            }
            if (typeof removeAllHighlights === 'function') {
                removeAllHighlights(); // Убрать желтое выделение и мини-кнопку
            }
            
            // Закрываем меню плеера визуально
            if (dropdown) dropdown.classList.remove('active');
            return;
        }
    }
}, true);



    // Добавляем обработчик сочетания клавиш Alt + Space (физическая клавиша)
window._dgAltZBound = true;
document.addEventListener("keydown", (event) => {
    if ((event.altKey && event.code === "Space") || (event.altKey && event.code === "KeyZ")) {
      event.preventDefault();
      // On results, the visible pill (home.js #dg-langpill) now owns this state — Alt+Z cycles
      // it (dgCycleResultsLang: both → Pāḷi → translation), the translation part being the MAIN
      // language's own visibility (dgSetResultsLangVisibility), the flag its popover checkbox uses. The legacy #language-button still exists
      // (hidden) but drives a SEPARATE blanket paliToggleSearch the pill no longer reads — Alt+Z
      // clicking it here would silently desync the pill/checkboxes from what's actually shown.
      // Reader is untouched: megareader.js rebinds #language-button itself there, and that IS
      // still the pill's own single source of truth (localStorage.paliToggle) — no divergence.
      if (document.body.classList.contains('dg-state-results')) {
        if (typeof window.dgCycleResultsLang === 'function') window.dgCycleResultsLang();
        return;
      }
      const languageButton = document.getElementById("language-button");
      if (languageButton) {
       // Имитируем клик по кнопке
      languageButton.click();
      }
    }
 
    // Обработчик для Alt+P в любой раскладке
  // Проверяем Alt и физическое расположение клавиши P (код KeyP)
  // Alt+Y — второй вариант той же команды. Матчим по тому, что событие реально принесло:
  // code, сама буква (латиница/кириллица раскладки) или legacy keyCode — на части клавиатур и
  // браузеров code для Alt-комбо приходит пустым, и комбинация молча не срабатывала
  // (owner: «работает только Alt+Y, Alt+P больше видимо не работает»).
if (event.altKey && !event.ctrlKey && !event.metaKey &&
    (event.code === "KeyP" || event.code === "KeyY" ||
     "pPзЗ".indexOf(event.key) !== -1 || "yYнН".indexOf(event.key) !== -1 ||
     event.keyCode === 80 || event.keyCode === 89)) { 
  event.preventDefault();
    toggleQuickModal();
  }

//Alt + ArrowRight / ArrowLeft: next / previous sutta (megareader.js takes it first, in place; this is the fallback)
  // Owner: Alt+R (start/toggle TTS) must fire even while an input is focused — carved out of
  // this blanket "ignore while typing" gate, which every other shortcut below still respects.
  // Every Alt+… shortcut works while an input is focused too (owner: the reader focuses the search
  // field on load, which silently swallowed them). Alt combinations do not type text — Option+key on
  // macOS would, but the handlers below preventDefault. Only plain/Ctrl keys stay with the field.
  if (shouldIgnoreKeyEvent() && !event.altKey) return;

  // not while typing: Option+←/→ moves by word in a field on a Mac (megareader.js skips fields the same way)
  const textNav = event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey && !shouldIgnoreKeyEvent();
  if (textNav && event.code === "ArrowRight") {
    const nextDiv = document.getElementById("next");
    if (nextDiv) {
      const link = nextDiv.querySelector("a");
      if (link) {
        history.pushState(null, "", link.href);
        location.href = link.href;
      }
    }
  } else if (textNav && event.code === "ArrowLeft") {
    const prevDiv = document.getElementById("previous");
    if (prevDiv) {
      const link = prevDiv.querySelector("a");
      if (link) {
        history.pushState(null, "", link.href);
        location.href = link.href;
      }
    }
  }

    // === УНИВЕРСАЛЬНОЕ ДОБАВЛЕНИЕ В ИЗБРАННОЕ (Alt+Q) ===
    // Was Alt+F — owner: every F shortcut is find-on-page now (Alt+F, Alt+Shift+F, Ctrl+Shift+F,
    // dg-page-find-ui.js); Alt+B, the other candidate, doesn't reach the page in Chrome.
    if (event.altKey && event.code === "KeyQ" && !event.shiftKey) {
        event.preventDefault();

        // 1. Попытка для Memo (эмулируем клик по кнопке в memo)
        const memoFavBtn = document.getElementById('toggle-memo-favorite');
        if (memoFavBtn) {
            memoFavBtn.click();
            return;
        }

        // 2. Легаси-читалка (reader-template.html, read.php) — эмулируем клик по её кнопке.
        const readerFavBtn = document.getElementById('toggle-favorite');
        if (readerFavBtn) {
            readerFavBtn.click();
            return;
        }

        // 2.5. Текущий SPA-ридер (search/index.html + megareader.js) — #toggle-favorite здесь
        // никогда не появится, он только в старом reader-template.html; страница открыта чистым
        // слагом (/dn22), не ?q=, так что и фолбэк №3 ниже тоже мимо. Раньше Alt+F на реальной
        // странице ридера просто ничего не делал — owner: "alt f тоже [не работает]". Всю суттy,
        // не конкретный сегмент — точечная закладка уже есть отдельно (sm-bookmark, common.js,
        // требует сначала выделить строку).
        // _currentSlug outlives the reader (it stays set on results/home), so only while the reader is on screen.
        if (window._currentSlug && dgReaderIsActive() && typeof toggleFavoriteGlobal === 'function') {
            // Right after Alt+→/← the address and the title already name the next text while _currentSlug is still
            // the old one (sn56.11 was saved as «Tathāgatasutta sn56.12», Sadda 2026-11-17): the address wins, and a
            // title that doesn't name the saved text isn't used.
            const fromPath = (location.pathname.match(/^\/(?:ru\/)?([a-z]+\d[\w.-]*)$/i) || [])[1];
            const slug = fromPath ? fromPath.toLowerCase() : window._currentSlug;
            toggleFavoriteGlobal({
                slug: slug,
                id: slug,
                title: document.title && document.title.indexOf(slug) !== -1 ? document.title : slug,
                path: window.location.pathname,
                search: window.location.search,
                timestamp: Date.now()
            });
            return;
        }

        // 3. Фолбэк: Страница поиска (если кнопок нет, сохраняем поисковый запрос)
        const urlParams = new URLSearchParams(window.location.search);
        // SPA results live at a clean path (/dukkha, /ru/dukkha), not ?q=
        const q = urlParams.get('q') || (document.body.classList.contains('dg-state-results')
            ? decodeURIComponent(location.pathname.replace(/^\/(ru\/)?/, '')) : null);

        if (q && typeof toggleFavoriteGlobal === 'function') {
            const searchData = {
                slug: q,
                id: q,
                title: "" + q, // Лупа покажет, что это поисковый запрос 🔎
                path: window.location.pathname,
                search: window.location.search,
                timestamp: Date.now()
            };
            
            toggleFavoriteGlobal(searchData);
        }
    }



//open Dict.Dhamma.Gift New Window
  if (event.altKey && event.code === "KeyN") {
    const inputEl = document.getElementById('paliauto');
    const inputVal = inputEl?.value.trim() || '';

    const urlParams = new URLSearchParams(window.location.search);
    const paramQ = urlParams.get('q')?.trim() || '';
    const paramS = urlParams.get('s')?.trim() || '';

    let q = '';

    if (inputVal === paramQ) {
      q = paramS || paramQ;
    } else if (inputVal) {
      q = inputVal;
    } else if (paramS) {
      q = paramS;
    } else {
      q = paramQ;
    }

    const path = window.location.pathname.toLowerCase();
    let langPrefix = '';

    if (path.includes('/ru/') || path.includes('/r/')) {
      langPrefix = '/ru';
    } else if (path.includes('/ml/')) {
      langPrefix = '/ml';
    }

    const baseUrl = 'https://dict.dhamma.gift' + langPrefix;

    const url = q
      // No source=pwa here: the dictionary treats it as "launched from the app icon" and
      // starts forcing a language redirect on top of the word we are sending (issue #22).
      ? baseUrl + '/?silent&q=' + encodeURIComponent(q)
      : baseUrl + '/';

    event.preventDefault();
    // openDictionaryWindow lives in paliLookup.js, which loads lazily — plain popup until then.
    if (typeof openDictionaryWindow === 'function') openDictionaryWindow(url);
    else window.open(url, 'dictionaryPopup');
  }

//Help + Settings + History
  if (event.altKey && event.code === "KeyH") {
    // Help for the current state (search / reader / toc), same target as the drawer's Help row.
    if (typeof window.dgDrawerHelpHref === 'function') {
      event.preventDefault();
      window.open(window.dgDrawerHelpHref(), '_blank');
    } else if (helpButton) helpButton.click();
  }

// --- Обработчик горячих клавиш (Alt + R) ---
if (event.altKey && event.code === "KeyR") {
    // Owner: Alt+R must start/toggle TTS regardless of input focus (unlike Alt+F/Alt+N above,
    // which intentionally skip when typing) — no input-focus exception here on purpose.
    event.preventDefault();
    // The player's own keys (Space, arrows, 1-4) skip a focused field, so after Alt+R from the search box they went
    // into it ("kacchapa3", f3-ultra 2026-11-14): the field lets go of the focus once the reading is asked for.
    const typing = document.activeElement;
    if (typing && (typing.tagName === 'INPUT' || typing.tagName === 'TEXTAREA')) typing.blur();

    // Results page with nothing picked and nothing playing: read the results from the first quote, as its «Слушать» does
    // (search/index.html dgPlayResultLine) — so a search can be listened to from the keyboard alone (owner).
    const firstQuoteLink = document.querySelector('#results-tbody td.none a.fdgLink');
    const playing = window.isVoiceScriptLoaded && typeof ttsState !== 'undefined' && ttsState.speaking;
    // #results-tbody stays in the DOM (hidden) after leaving the results: only on the results screen.
    if (firstQuoteLink && document.body.classList.contains('dg-state-results') && !playing && !document.querySelector('.dynamic-tts-btn') && typeof window.dgPlayResultLine === 'function') {
        const line = firstQuoteLink.closest('[class*="-lang"], .variant');
        if (line) { window.dgPlayResultLine(line, firstQuoteLink); return; }
    }

    // Если скрипты еще не загружены — грузим и запускаем
    // Owner: the first Alt+R ignored a selected word and read from the start. The selection UI
    // (.active-word + the floating .dynamic-tts-btn) works before voice.js is loaded, so once it is
    // loaded press that button when it exists (reads from that place, in that language) and only
    // fall back to the whole-page start when nothing is selected.
    if (!window.isVoiceScriptLoaded) {
        window.loadVoiceScripts(() => {
            const target = document.querySelector('.dynamic-tts-btn') || document.querySelector('.voice-link') || document.querySelector('.voice-start-btn');
            if (target) target.click();
        });
        return;
    }

    // 2. Сценарий: Плеер уже активен
    if (typeof ttsState !== 'undefined' && ttsState.speaking) {
        const mainPlayBtn = document.querySelector('.play-main-button');
        if (mainPlayBtn) {
            mainPlayBtn.click();
        }
        return;
    }

    // 3. Сценарий: Выбран конкретный сегмент (мини-кнопка)
    const miniPlayBtn = document.querySelector('.dynamic-tts-btn');
    if (miniPlayBtn) {
        miniPlayBtn.click();
        return;
    }

    // 4. Сценарий: Запуск по умолчанию. В ридере ссылки «Голос» больше нет — её место занял
    // динамик у строки перевода (.voice-start-btn, reader/common.js).
    const voiceLink = document.querySelector('.voice-link') || document.querySelector('.voice-start-btn');
    if (voiceLink) {
        voiceLink.click();
    }
}



    // Alt+S — Quick Settings (the sliders icon inside the search field, #dg-quick-btn);
    // Alt+Shift+S — the full Settings page/modal (#settingsButton). Was one binding (Alt+S →
    // full settings only) — owner: split them so Alt+S reaches the lighter, faster panel and
    // Alt+Shift+S is still there for the full page. Falls back to full settings on pages that
    // don't have a Quick Settings button at all (e.g. the standalone reader template), so Alt+S
    // isn't simply dead there.
    if (event.altKey && event.code === "KeyS") {
      if (event.shiftKey) {
        if (settingsButton) settingsButton.click();
      } else {
        const quickBtn = document.getElementById('dg-quick-btn');
        if (quickBtn) quickBtn.click();
        else if (settingsButton) settingsButton.click();
      }
    }

// Мультиселект Alt + J (физическая клавиша J)
if (event.altKey && event.code === "KeyJ") {

    const multiSelectBtn = document.getElementById('toggle-multiselect');
    
    // Проверяем наличие кнопки на странице, чтобы код не падал
    if (multiSelectBtn) {
        event.preventDefault();
        multiSelectBtn.click();
    }
}


 // --- 2. Оглавление (TOC) Alt + W ---
    if (event.altKey && event.code === "KeyW") {
        event.preventDefault();
        const tocBtn = document.getElementById('smart-toc-btn');
        const gearBtn = document.getElementById('smart-gear-btn');
        
        // #smart-gear-btn doesn't exist in the SPA reader — requiring it made Alt+W dead there.
        if (tocBtn) {
            // Делаем кнопки физически видимыми
            tocBtn.classList.add('visible');
            if (gearBtn) gearBtn.classList.add('visible');
            // Эмулируем клик для открытия оглавления
            tocBtn.click();
        }
    }
  
// Alt+G is left free: Chrome uses it for Gemini (owner).
 
 //Language Alt + L
  // Cycles the Pali script in place (owner: it used to reload the page) — same selectedScript key
  // and the same re-render path as Alt+G below.
  if (event.altKey && event.code === "KeyL") {
    event.preventDefault();
    const scriptOptions = ['ISOPali', 'Brahmi', 'Devanagari', 'Thai']; // Latin is slot 0; Alt+L from it starts with Brahmi
    const url = new URL(window.location.href);
    const current = (url.searchParams.get('script') || localStorage.getItem('selectedScript') || 'ISOPali').toLowerCase();
    const idx = scriptOptions.findIndex((k) => k.toLowerCase() === current);
    localStorage.setItem('selectedScript', scriptOptions[(idx + 1) % scriptOptions.length]);
    // An explicit ?script= in the address beats the saved one (megareader.js) — drop it.
    if (url.searchParams.has('script')) {
      url.searchParams.delete('script');
      history.replaceState(history.state, '', url.toString());
    }
    // currentReaderSlug stays set after leaving the reader: re-render the reader only while it is on screen
    if (typeof window.buildSutta === 'function' && window.currentReaderSlug && dgReaderIsActive()) {
      window.buildSutta(window.currentReaderSlug);
    } else if (window.DgSearchRender && typeof window.DgSearchRender.redraw === 'function') {
      window.DgSearchRender.redraw();
    }
    if (typeof window.refreshQuickSettings === 'function') window.refreshQuickSettings();
  }
 
  // Для отладки: смотри, что нажимается
//  console.log('Pressed:', event.code);
 // Alt+G toggles Pali punctuation. It replaced Alt+. / Alt+, — those never fired: with Alt
 // held, some keyboards/browsers deliver an empty `event.code` for the Period/Comma keys, the
 // same reason Alt+P/Alt+Y above also fall back to key/keyCode. G is otherwise unbound.
 if (
    event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
    (event.code === 'KeyG' ||
     'gGпП'.indexOf(event.key) !== -1 ||
     event.keyCode === 71)
  ) {
    event.preventDefault();

    const currentValue = window.dgPunctOff ? window.dgPunctOff() : localStorage.getItem("removePunct") === "true";   // what is on screen, the modes' default included
    localStorage.setItem("removePunct", currentValue ? "false" : "true");

    // Live re-apply instead of reload — same path the quick-settings toggle and the Apply
    // button already use (owner: "должен моментально работать", the reload was the bug).
    // currentReaderSlug stays set after leaving the reader: re-render the reader only while it is on screen
    if (typeof window.buildSutta === 'function' && window.currentReaderSlug && dgReaderIsActive()) {
      window.buildSutta(window.currentReaderSlug);
    } else if (window.DgSearchRender && typeof window.DgSearchRender.redraw === 'function') {
      window.DgSearchRender.redraw();
    }
    if (typeof window.refreshQuickSettings === 'function') window.refreshQuickSettings();
  }


    // Если нажат Alt
    if (event.altKey) {
        
        // Alt + Minus (на основной клавиатуре или на NumPad)
        // Alt+0 — back to 100% (owner), the same scale Alt+− / Alt+= step.
        if (event.code === "Digit0" || event.code === "Numpad0") {
            event.preventDefault();
            if (window.dgStepUiScale) window.dgStepUiScale(100 - (parseInt(localStorage.getItem('uiScale'), 10) || 100));
        }
        // The SPA has no #fontDec/#fontInc (legacy reader-template only) — step the drawer's scale.
        if (event.code === "Minus" || event.code === "NumpadSubtract") {
            event.preventDefault();
            if (window.dgStepUiScale) window.dgStepUiScale(-10);
            else { const btnDec = document.getElementById('fontDec'); if (btnDec) btnDec.click(); }
        }

        // Alt + Plus (Клавиша "равно" считается плюсом, или NumPad Plus)
        // Мы используем "Equal", чтобы не требовать нажатия Shift
        if (event.code === "Equal" || event.code === "NumpadAdd") {
            event.preventDefault();
            if (window.dgStepUiScale) window.dgStepUiScale(10);
            else { const btnInc = document.getElementById('fontInc'); if (btnInc) btnInc.click(); }
        }
    }
});
 
// setup dictionary

// Выполняем логику только если элемент существует на странице
if (dictSelect) {
  // Загрузка сохраненного значения из localStorage
  const savedDict = localStorage.getItem('selectedDict');

  if (savedDict && [...dictSelect.options].some(opt => opt.value === savedDict)) {
    dictSelect.value = savedDict; // Устанавливаем только если значение есть в списке
  } else {
    const currentUrl = window.location.href;
    
    if (currentUrl.includes('/r/') || currentUrl.includes('/ml/') || currentUrl.includes('/ru/')) {
      dictSelect.value = 'standaloneru'; // Значение по умолчанию standaloneru
    } else if (currentUrl.includes('/d/')) {
      dictSelect.value = 'dpdFull'; // Значение по умолчанию dpdFull
    } else {
      dictSelect.value = 'standalone'; // Значение по умолчанию
    }
  }
}
  
    // Загрузка сохраненного значения из localStorage
  const savedScript = localStorage.getItem('selectedScript');

    // Установка сохраненного значения в select при загрузке страницы — same "only if the
    // element exists on this page" guard as dictSelect above (this one was missing it: threw
    // on any page without the full settings markup, e.g. 404.html, killing the rest of this
    // DOMContentLoaded handler — Apply/Reset button wiring, reader-mode radios below).
if (scriptSelect) {
if (savedScript) {
  scriptSelect.value = savedScript;
} else {
  scriptSelect.value = 'ISOPali'; // Значение по умолчанию для селекта, если ничего не сохранено
  // Owner: Devanagari mode never showed Devanagari — this ran on EVERY page load (not just when
  // the settings modal was opened), permanently writing 'ISOPali' into localStorage on a user's
  // very first visit. From then on megareader.js's "no saved script yet -> default to Devanagari
  // in dualScript mode" fallback (localStorage.getItem('selectedScript') check) never saw an
  // absent key again, so it silently lost that default forever. Not persisting here — only the
  // select control's displayed value defaults to ISOPali, localStorage stays untouched until the
  // user actually picks something via Apply (below).
}
}

if (applyButton) {
  applyButton.addEventListener('click', async function() {
    const prevScript = localStorage.getItem('selectedScript');
    const prevPunct = localStorage.getItem('removePunct');
    localStorage.setItem('selectedScript', scriptSelect.value);
    localStorage.setItem('selectedDict', dictSelect.value);

    const removePunctCheckbox = document.querySelector('.setting-checkbox[data-key="removePunct"]');
    if (removePunctCheckbox) {
      localStorage.setItem('removePunct', removePunctCheckbox.checked);
    }

    localStorage.setItem("firstVisitShowSettingsClosed", "true");

    if (typeof syncSettingsToCloud === 'function') {
        await syncSettingsToCloud();
    }

    // Живое применение без перезагрузки: пунктуация и система письма (Aksharamukha,
    // dg-light.js) в ридере (window.buildSutta/window.currentReaderSlug, см. megareader.js) —
    // словарь читает localStorage заново при каждом клике, ему живой ре-рендер не нужен. Было:
    // скрипт менялся только на СЛЕДУЮЩЕЙ загрузке ридера (owner: "деванагари должна работать
    // через Акшарамукху" — выбрал в Apply, а на экране ничего не поменялось до перезахода).
    // Если ничего не изменилось или мы не в ридере — просто закрываем модалку, перезагрузки нет.
    const punctChanged = localStorage.getItem('removePunct') !== prevPunct;
    const scriptChanged = localStorage.getItem('selectedScript') !== prevScript;
    if ((punctChanged || scriptChanged) && typeof window.buildSutta === 'function' && window.currentReaderSlug) {
      await window.buildSutta(window.currentReaderSlug);
    }
    if (typeof showBubbleNotification === 'function' && (punctChanged || scriptChanged)) {
      const isRuPage = localStorage.getItem('siteLanguage') === 'ru' || /^\/(ru|r|ml)\//.test(window.location.pathname);
      showBubbleNotification(isRuPage ? 'Настройки применены' : 'Settings applied');
    }
    const settingsModalEl = document.getElementById('settings');
    if (settingsModalEl && typeof bootstrap !== 'undefined') {
      const modalInstance = bootstrap.Modal.getInstance(settingsModalEl);
      if (modalInstance) modalInstance.hide();
    }
  });
}

  // Функция для применения сохраненного значения
function applySavedDict(dict) {
  localStorage.setItem('selectedDict', dict);
    localStorage.setItem('dictionaryVisible', 'true');
      location.reload();  // Перезагрузка, если изменился словарь
}

  // Функция для применения сохраненного значения
  function applySavedScript(script) {
    const url = new URL(window.location.href);

    if (script === 'ISOPali') {
      localStorage.setItem('selectedScript', 'ISOPali');
      url.searchParams.delete('script');
    } else {
      url.searchParams.set('script', script.toLowerCase());
    }

    // Перезагрузка страницы с новым URL
    if (window.location.href !== url.toString()) {
      window.location.href = url.toString();
    }
  }

if (resetButton) {
  resetButton.addEventListener('click', async function () {
    const path = window.location.pathname;
    const language =
      localStorage.getItem('siteLanguage') ||
      (/^\/(ru|r|ml)\//.test(path) ? 'ru' : 'en');

    const messages = {
      ru: {
        confirm: 'Вы уверены, что хотите сбросить ВСЕ настройки?',
        success: 'Настройки сброшены'
      },
      en: {
        confirm: 'Are you sure you want to reset ALL settings?',
        success: 'Reset successful'
      }
    };

    const msg = messages[language] || messages.en; // only ru/en here; any other UI language reads English
    if (!confirm(msg.confirm)) return;

    const notificationText = msg.success;

    if (typeof clearFdgPopupParams === 'function') {
      clearFdgPopupParams();
    }

    const keysToKeep = [
        'localSearchHistory', 
        'dg_favorites', 
        'syncPhraseId', 
        'syncPhraseRaw', 
        'dg_cloud_session', 
        'lastSyncTime', 
        'dg_suttaProgress', 
        'dg_cloudProgress',
        // the reader's data, not settings: Daily-reading subscriptions with their marks, and this device's cloud
        // session id (without it a dangling session stayed in the cloud and a new one was registered)
        'dg_subscriptions',
        'dg_session_id'
    ];

    try {
        const favs = JSON.parse(localStorage.getItem('dg_favorites')) || [];
        favs.forEach(fav => {
            if (fav.search && fav.search.includes('saved_id=')) {
                const params = new URLSearchParams(fav.search);
                const savedId = params.get('saved_id');
                if (savedId) keysToKeep.push(savedId);
            }
        });
    } catch (e) {}

    const savedData = {};
    keysToKeep.forEach(key => {
        const val = localStorage.getItem(key);
        if (val !== null) savedData[key] = val;
    });

    // Отключаем локальный перехватчик изменений, чтобы он не мешал
    window.dg_ignoreNextStorageEvent = true;

    localStorage.clear();
    sessionStorage.clear();

    Object.keys(savedData).forEach(key => {
        localStorage.setItem(key, savedData[key]);
    });

    localStorage.setItem('variantVisibility', 'hidden');

    const url = new URL(window.location.href);
    url.searchParams.delete('script');

    if (typeof showBubbleNotification === 'function') {
      showBubbleNotification(notificationText);
    } else {
      alert(notificationText);
    }

    // --- ЖЕСТКОЕ УДАЛЕНИЕ НАСТРОЕК ИЗ БАЗЫ FIREBASE ---
    // Напрямую стираем весь узел settings в документе пользователя
    if (window.firebase && typeof db !== 'undefined' && db && typeof getUid === 'function') {
        const uid = getUid();
        if (uid) {
            try {
                await Promise.race([
                    db.collection("users").doc(uid).set({
                        settings: firebase.firestore.FieldValue.delete(),
                        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                    }, { merge: true }),
                    new Promise(resolve => setTimeout(resolve, 800)) // Таймаут для оффлайна
                ]);
            } catch (e) {
                console.warn("Ошибка при стирании настроек в облаке", e);
            }
        }
    }

    // Перезагрузка страницы
    setTimeout(() => {
      if (url.toString() !== window.location.href) {
        window.location.href = url.toString();
      } else {
        window.location.reload();
      }
    }, 50); 
  });
}


// Получаем все радиокнопки
var readerRadios = document.querySelectorAll('input[name="reader"]');

// Устанавливаем обработчики событий при изменении состояния радиокнопок
readerRadios.forEach(function(radio) {
    radio.addEventListener('change', function() {
        if (this.checked) {
            // Устанавливаем значение в localStorage
            localStorage.setItem("defaultReader", this.value);
        }
    });
});

// Проверяем значение в localStorage при загрузке страницы и устанавливаем состояние радиокнопок.
// Этот файл — общий, его подключают и другие инструменты (4nt, dict — через свой extra.js,
// у них нет поисковых/ридер-элементов вроде input[name="reader"] в DOM вообще). Без null-check
// здесь бросалось необработанное исключение ПРЯМО НА ВЕРХНЕМ УРОВНЕ скрипта (не внутри функции/
// обработчика) — весь остальной код settings.js ПОСЛЕ этой строки просто не выполнялся,
// молча ломая обработчики кликов/сабмита на странице (это и выглядело как "ничего не работает,
// перебрасывает на /" — не редирект, а упавший до навешивания обработчиков скрипт).
var savedReader = localStorage.getItem("defaultReader");
// Reverse / Full Reverse were the PHP site's readers, not DG's (owner 2026-10-19): a choice saved back then reads as Standard
if (savedReader === 'rv' || savedReader === 'fr') localStorage.setItem("defaultReader", savedReader = 'st');
if (savedReader) {
    var savedReaderRadio = document.querySelector('input[name="reader"][value="' + CSS.escape(savedReader) + '"]'); // the value may come from the cloud
    if (savedReaderRadio) savedReaderRadio.checked = true;
}

// Сохраняем текущие значения параметров
const initialBaseUrl = getBaseUrl();
const initialDefaultReader = localStorage.defaultReader;

// Функция для получения текущего baseUrl. The SPA reader shows every mode on its own URL
// (?mode=), so changing the default reader keeps the page where it is.
function getBaseUrl() {
    return window.location.origin + window.location.pathname;
}

// Функция для обновления URL
function updateUrl() {
    const currentBaseUrl = getBaseUrl();
    const url = new URL(window.location.href);

    // Извлекаем путь из currentBaseUrl
    const newPath = new URL(currentBaseUrl).pathname;

    // Обновляем путь в текущем URL
    url.pathname = newPath;

    // Сохраняем новый URL
    window.location.href = url.toString();
}
const initialRemovePunct = localStorage.getItem("removePunct");
// Функция для проверки изменений и обновления URL
function checkAndUpdateUrl() {
    const currentBaseUrl = getBaseUrl();
    const currentDefaultReader = localStorage.defaultReader;
    const currentRemovePunct = localStorage.getItem("removePunct"); // Новая проверка

    // Если параметры изменились, обновляем URL
    if (currentBaseUrl !== initialBaseUrl || 
        currentDefaultReader !== initialDefaultReader || 
        currentRemovePunct !== initialRemovePunct) { // Добавлено
        updateUrl();
    }
}

// end of default reader part

// open current url in demo mode

// Функция для извлечения параметров из URL
function getQueryParams() {
  const params = {};
  const queryString = window.location.search.substring(1);
  const pairs = queryString.split('&');
  pairs.forEach(pair => {
    const [key, value] = pair.split('=');
    if (key && value) {
      params[key] = value;
    }
  });
  return params;
}




//remove punctuation checkbox
    document.querySelectorAll(".setting-checkbox").forEach(checkbox => {
        const key = checkbox.dataset.key; // Берём ключ из data-key
        checkbox.checked = localStorage.getItem(key) === "true";

        checkbox.addEventListener("change", () => {
            localStorage.setItem(key, checkbox.checked);
        });
    });



//end of DOMContentLoaded

});


// Owner: "стандарт... alt+1... из англ режимов alt 1 вел в англ, из ру в ру, и только потом
// работал как тогл" — a legacy pre-SPA Alt+1 handler used to live here: hardcoded /r//read/
// pathname swap + a full location.reload() (even a stray hardcoded "?q=sn56.11" fallback).
// It fired on every Alt+1 BEFORE the mode-table-driven handler below got a chance, forcing a
// hard page reload that stomped the SPA's own switchReaderMode()/switchReadingLanguage() work —
// found while wiring up the new intelligent Alt+1 (see MODE_HOTKEY_DIGITS below). Removed:
// dg-node has no /r//read/ standalone-reader routes to toggle between, only ?mode=/?lang=.


// Alt+digit reading-mode hotkeys — this used to click <a id="...Demo"> links (stDemo/mtDemo/
// memDemo/...) that only ever existed on the old prod PHP settings page; dg-node's SPA never
// had them, so every press just logged "not found" and did nothing (owner asked to surface
// hotkeys in the UI, tracing them down is what found this dead code). Rebuilt to call
// window.switchReaderMode() directly instead of a link proxy, and only for modes that actually
// exist in dg-node (mode-table.json) — prod's Thai/Reverse/Full Reverse (Alt+6/7/8) aren't
// implemented here, not wired.
// Digit → mode TYPE. Mode-table.json keys are language-independent now (single/multi/memorize/
// devanagari — no more per-language duplicate keys like st/read), so one digit per type, same in
// every language. window.MODE_HOTKEY_DIGITS is also read by home.js to print the digit next to
// each mode row in the burger drawer, one source of truth for both.
// issue #6: multiTran (был Alt+2) и multiLang (был Alt+5) слились в multi — он занимает Alt+2,
// Alt+5 освобождается. Мнемоника и деванагари остаются на своих цифрах, чтобы не ломать привычку.
window.MODE_HOTKEY_DIGITS = { single: 1, multi: 2, memorize: 3, devanagari: 4 };

// Owner: "везде при смене языка по хоткеям показывать наш бабл" — one announcement for every
// hotkey-driven language switch (home, results, reader), in the language just switched TO.
window.dgAnnounceLanguage = function (lang) {
    if (typeof window.showBubbleNotification !== 'function') return;
    window.showBubbleNotification(lang === 'ru' ? 'Язык: Русский' : 'Language: English', 2000, 'info');
};

// Is the reader the view on screen right now? The SPA (search/index.html) marks its state on
// <body> (dg-state-home / dg-state-results / dg-state-reader, see home.js currentState); the
// standalone reader template has no such classes — there the presence of a mode is the answer.
function dgReaderIsActive() {
    const cls = document.body && document.body.classList;
    if (cls && (cls.contains('dg-state-home') || cls.contains('dg-state-results') || cls.contains('dg-state-reader'))) {
        return cls.contains('dg-state-reader');
    }
    return !!(window.MODE_TABLE && window.READER_MODE && window.READER_MODE.modeKey);
}

// Site-wide Alt+digit (owner): Alt+1 — site language, Alt+2 — table of contents, Alt+3 — the
// dictionary, the same on every page. Reading modes moved to Alt+Shift+digit (they used to own
// Alt+1…Alt+4 in the reader, so Alt+2/3 meant different things on different pages).
document.addEventListener("keydown", (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || !event.code.startsWith("Digit")) return;
    const digit = parseInt(event.code.replace("Digit", ""), 10);

    const modeTable = window.MODE_TABLE;
    const readerMode = window.READER_MODE;
    // In the SPA megareader.js is loaded on every page, so MODE_TABLE/READER_MODE exist outside
    // the reader too — decide by the view actually on screen (dgReaderIsActive).
    const inReader = !!(modeTable && readerMode && dgReaderIsActive());

    if (!event.shiftKey) {
        if (digit === 1) {
            event.preventDefault();
            const active = (window.DHAMMA_I18N && window.DHAMMA_I18N.language) || localStorage.getItem('dhammaLanguage') || 'en';
            const next = active === 'ru' ? 'en' : 'ru';
            // In the reader the text's own language follows (switchReadingLanguage also switches
            // the site language); elsewhere the same EN/RU toggle as the burger's switch.
            if (inReader && typeof window.switchReadingLanguage === 'function') {
                window.switchReadingLanguage(next);
            } else if (window.DHAMMA_I18N && window.DHAMMA_I18N.setLanguage) {
                window.DHAMMA_I18N.setLanguage(next);
            } else {
                return;
            }
            window.dgAnnounceLanguage(next);
        } else if (digit === 2) {
            event.preventDefault();
            window.location.href = window.location.origin + "/toc";
        } else if (digit === 3) {
            event.preventDefault();
            const ru = String((window.DHAMMA_I18N && window.DHAMMA_I18N.language) || document.documentElement.lang || '').startsWith('ru');
            window.location.href = ru ? 'https://dict.dhamma.gift/ru/' : 'https://dict.dhamma.gift/';
        }
        return;
    }

    // Alt+Shift+digit — reading modes, reader only.
    if (!inReader) return;
    const type = Object.keys(window.MODE_HOTKEY_DIGITS).find((k) => window.MODE_HOTKEY_DIGITS[k] === digit && modeTable[k]);
    if (!type) return;
    event.preventDefault();
    if (type !== readerMode.modeKey) window.switchReaderMode(type);
});


document.addEventListener("keydown", (event) => {
  if (event.altKey && event.code === "Digit8") {
    // Alt+8: the same page with Thai in multi mode. Goes straight to the final address: the old way
    // (pushState to /mlth/?..., then the server's 301) lost the query (2026-11-28: /?q=dukkha -> /?mode=multi&lang=th).
    event.preventDefault();
    const params = new URLSearchParams(window.location.search);
    params.set('mode', 'multi');
    params.set('lang', 'th');
    window.location.href = window.location.pathname + '?' + params.toString() + window.location.hash;
  }
});


document.addEventListener('keydown', function(event) {
  if (event.ctrlKey && event.code === 'Digit3') {
    event.preventDefault();

    const currentUrl = window.location.href;
    const currentParams = window.location.search; // включает всё после '?', включая '?'

    let targetUrl;

    if (currentUrl.includes('/ru/') || currentUrl.includes('/r/') || currentUrl.includes('/ml/')) {
      targetUrl = 'https://dict.dhamma.gift/ru/';
    } else {
      targetUrl = 'https://dict.dhamma.gift/';
    }

    // Добавляем параметры, если есть
    if (currentParams) {
      targetUrl += currentParams;
    }

    window.location.href = targetUrl;
  }
});

document.addEventListener("keydown", function (event) {
  const isCtrlPressed = event.ctrlKey || event.metaKey;
  const baseUrl = window.location.origin;

  // Ctrl+1 — home, Ctrl+2 — table of contents (/toc replaced legacy read.php). The site language
  // is global now (Alt+1), so these no longer toggle it or add /ru/.
  if (isCtrlPressed && !event.shiftKey && event.key === "1") {
    event.preventDefault();
    window.location.href = baseUrl + "/";
  }
  if (isCtrlPressed && !event.shiftKey && event.key === "2") {
    event.preventDefault();
    window.location.href = baseUrl + "/toc";
  }
  
  // === Ctrl + 3: клик по "Читать Главами" ===
if (isCtrlPressed && event.key === "3") {
    event.preventDefault();

    const input = document.getElementById('paliauto');
    const q = input?.value.trim().toLowerCase().replace(/ṁ/g, 'ṃ') || '';

    // Если q пустое, ничего не делаем
    if (!q) return;

    // Корень для ?q=
    const match = q.match(/^([a-z]+[0-9]+)/i);
    const base = match ? match[1] : q;

    // Находим кнопку (она может быть /ru/r.php или /r.php)
    const chapterBtn = document.querySelector('#chapter-button a');
    if (!chapterBtn) return;

    const href = chapterBtn.getAttribute("href");

    // Формируем итоговый URL
    const finalUrl =
        `${href}?q=${encodeURIComponent(base)}#${encodeURIComponent(q)}`;

    window.location.href = finalUrl;
}

  
  
});





/*
const openQuickModalBtn = document.createElement("button");
openQuickModalBtn.innerText = "≡"; // или иконку по желанию
openQuickModalBtn.setAttribute("aria-label", "Открыть окно Cattāri Ariyasaccāni");
openQuickModalBtn.style.cssText = `
  position: fixed;
  bottom: 20px;
  right: 20px;
  z-index: 10001;
  background-color: #859900;
  color: #fff;
  border: none;
  border-radius: 50%;
  width: 48px;
  height: 48px;
  font-size: 1.5rem;
  box-shadow: 0 4px 12px rgba(0,0,0,0.3);
  cursor: pointer;
`;

openQuickModalBtn.addEventListener("click", toggleQuickModal);
document.body.appendChild(openQuickModalBtn);

if (!document.getElementById("openQuickModalBtn")) {
  const openQuickModalBtn = document.createElement("button");
  openQuickModalBtn.addEventListener("click", toggleQuickModal);
}

<button onclick="toggleQuickModal()" aria-label="Открыть Cattāri Ariyasaccāni" style="
  position: fixed;
  bottom: 20px;
  right: 20px;
  z-index: 10001;
  background-color: #859900;
  color: #fff;
  border: none;
  border-radius: 50%;
  width: 48px;
  height: 48px;
  font-size: 1.5rem;
  font-weight: bold;
  box-shadow: 0 4px 12px rgba(0,0,0,0.3);
  cursor: pointer;
">
  ≡
</button>
*/

// === ФУНКЦИЯ "УМНОГО" СОХРАНЕНИЯ ПОЗИЦИИ ===
function saveExactScrollPosition() {
    const suttaContainer = document.getElementById('sutta');
    if (!suttaContainer) return;

    const elements = suttaContainer.querySelectorAll('[id]');
    if (elements.length === 0) return;

    const eyeLevel = 120;
    
    let bestElement = null;
    let minDistance = Infinity;

    for (const el of elements) {
        const rect = el.getBoundingClientRect();
        const distance = Math.abs(rect.top - eyeLevel);

        if (distance < minDistance) {
            minDistance = distance;
            bestElement = el;
        }
    }

    if (bestElement) {
        // ДОБАВЛЕНО: Получаем текущий slug из URL
        const urlParams = new URLSearchParams(window.location.search);
        let currentSlug = urlParams.get('q') || '';
        currentSlug = currentSlug.trim().toLowerCase();

        const data = {
            id: bestElement.id,
            offset: bestElement.getBoundingClientRect().top,
            slug: currentSlug // ДОБАВЛЕНО: сохраняем slug вместе с координатами
        };
        localStorage.setItem('exactScrollAnchor', JSON.stringify(data));
    }
}



    // === ЛОГИКА МАСШТАБИРОВАНИЯ (С ЛОКАЛИЗАЦИЕЙ) ===
    
    const btnDec = document.getElementById('fontDec');
    const btnInc = document.getElementById('fontInc');
    const valDisplay = document.getElementById('fontVal');

    // Текущий масштаб из памяти (или 100%)
    let currentScale = parseInt(localStorage.getItem('uiScale')) || 100;

    // issue #5: раньше применялся только ВНУТРИ changeScale() (то есть только по клику на
    // fontDec/fontInc) — а этих id на этой странице вообще нет (только в старом
    // reader-template.html), значит сохранённый масштаб никогда фактически не накладывался
    // здесь сам по себе. search/js/home.js теперь тоже применяет его (быстрые настройки/бургер,
    // тот же ключ uiScale) — эта строка просто не даёт полагаться только на порядок загрузки
    // скриптов между ними.
    document.documentElement.style.fontSize = currentScale + '%';

    // Обновляем цифру в меню настроек при открытии
    if (valDisplay) valDisplay.textContent = currentScale + '%';

    // Функция изменения масштаба
    function changeScale(delta) {
        const newScale = currentScale + delta;

        // Ограничение от 20% до 250%
        if (newScale >= 20 && newScale <= 250) {
            currentScale = newScale;

            // 1. Применяем размер
            document.documentElement.style.fontSize = currentScale + '%';
            localStorage.setItem('uiScale', currentScale);
            
            // 2. Обновляем цифру в модальном окне
            if (valDisplay) valDisplay.textContent = currentScale + '%';

            // 3. Определяем язык для уведомления
            const path = window.location.pathname;
            // Если путь содержит /ru/, /r/ или /ml/ — показываем по-русски
            
            // Выбираем текст
            const label = window.notEn ? 'Размер' : 'Font size';

            // 4. Показываем Bubble-уведомление
            if (typeof showBubbleNotification === 'function') {
                showBubbleNotification(`${label}: ${currentScale}%`);
            }
        }
    }

    // Обработчики кликов (для меню настроек)
    // Если вы вызываете .click() из своего блока горячих клавиш, это тоже сработает
    if (btnDec && btnInc) {
        btnDec.addEventListener('click', () => changeScale(-5)); // Уменьшить
        btnInc.addEventListener('click', () => changeScale(5));  // Увеличить
    }



// ==========================================
// УМНЫЙ РОУТИНГ И ПАРСИНГ ЗАПРОСОВ (Dhamma.gift)
// ==========================================

// 2. Транслитерация
function cyrillicToLatin(str) {
    const ru = {
        "А":"a", "Б":"b", "В":"v", "Г":"g", "Д":"d", "Е":"e", "Ё":"yo", "Ж":"zh", "З":"z", "И":"i",
        "Й":"j", "К":"k", "Л":"l", "М":"m", "Н":"n", "О":"o", "П":"p", "Р":"r", "С":"s", "Т":"t",
        "У":"u", "Ф":"f", "Х":"kh", "Ц":"ts", "Ч":"ch", "Ш":"sh", "Щ":"sch", "Ъ":"", "Ы":"y", "Ь":"",
        "Э":"e", "Ю":"yu", "Я":"ya", "а":"a", "б":"b", "в":"v", "г":"g", "д":"d", "е":"e", "ё":"yo",
        "ж":"zh", "з":"z", "и":"i", "й":"j", "к":"k", "л":"l", "м":"m", "н":"n", "о":"o", "п":"p",
        "р":"r", "с":"s", "т":"t", "у":"u", "ф":"f", "х":"kh", "ц":"ts", "ч":"ch", "ш":"sh", "щ":"sch",
        "ъ":"", "ы":"y", "ь":"", "э":"e", "ю":"yu", "я":"ya", " ": " ", ".":".", ",":".", "/":"-",
        ":":"", ";":"", "—":"", "–":"-"
    };
    return str.split('').map(char => ru[char] || char).join('');
}

// 3. Универсальная Нормализация (опечатки, пробелы, префиксы)
function normalizeQuery(rawQuery) {
    let q = rawQuery.trim();
    if (!q) return "";

    q = cyrillicToLatin(q).toLowerCase();
    q = q.replace(/,/g, '.').replace(/\s*\.\s*/g, '.');

    if (/^(bu|bi)\s+[a-z]/.test(q)) {
         q = q.replace(/^(bu|bi)\s+([a-z]+)/, '$1-$2'); 
    }

    q = q.replace(/([a-z])\s+(\d)/g, '$1$2');

    const match = q.match(/^([a-z]+)(\d.*)$/);
    if (match) {
        let letters = match[1];
        let rest = match[2];

        const keepAsIs = ['iti', 'snp', 'ud', 'thig', 'thag', 'dhp', 'pj', 'ss', 'ay', 'np', 'pc', 'pd', 'sk', 'as', 'bu', 'bi'];

        if (keepAsIs.includes(letters) || letters.startsWith('bu-') || letters.startsWith('bi-')) {
             q = letters + rest;
        } else {
            const first = letters[0];
            if (first === 'm') q = 'mn' + rest;
            else if (first === 'd') q = 'dn' + rest;
            else if (first === 'a') q = 'an' + rest;
            else if (first === 's') q = 'sn' + rest;
        }
    }

    q = q.replace(/(\d+)\s+(\d+)/g, '$1.$2');
    return q;
}

// 5. Единый слушатель кликов (MenuRead и home-button)
document.addEventListener('click', function(e) {
    // Ищем клик по любой из целевых кнопок
    const targetLink = e.target.closest('#MenuRead, #home-button a');
    
    if (targetLink) {
        e.preventDefault();
        
        const searchInput = document.getElementById('paliauto');
        let rawQuery = searchInput ? searchInput.value : '';
        
        // Фоллбэк на URL-параметр q
        if (!rawQuery.trim()) {
            const urlParams = new URLSearchParams(window.location.search);
            rawQuery = urlParams.get('q') || '';
        }
        
        const q = normalizeQuery(rawQuery);
        let baseUrl = targetLink.getAttribute('href').split(/[?#]/)[0];
        
        if (!q) {
            window.location.href = baseUrl;
            return;
        }

        // Роутинг специфичных страниц (Виная)
        if (/^(bu|pm|bpm|bupm)$/.test(q)) { window.location.href = '/pm.php?expand=true'; return; }
        if (/^(bi|bipm)$/.test(q)) { window.location.href = '/bipm.php?expand=true'; return; }
        if (/^(pj|ss|ay|np|pc|pd|sk|as)/.test(q)) {
             let clean = q.replace('bu-', '').replace('bi-', '');
             let suffix = q.startsWith('bi-') ? 'CollapseBi' : 'CollapseBu';
             window.location.href = baseUrl + '#' + clean + suffix;
             return;
        }

        // The text's own id as the anchor (the range lookup through textinfo.js is gone, owner).
        window.location.href = baseUrl + '#' + q;
    }
});

// 6. Слушатель отправки формы поиска (для корректной подстановки диапазонов в URL)
document.addEventListener('submit', function(e) {
    if (e.target.id === 'searchForm') {
        const searchInput = document.getElementById('paliauto');
        if (!searchInput) return;

        const q = normalizeQuery(searchInput.value);
        if (!q) return;

        // Добавляем параметр reader для обычного сабмита формы (чтобы php его подхватил)
        const savedReader = localStorage.getItem("defaultReader");
        if (savedReader && savedReader !== 'st') {
            let hiddenReader = e.target.querySelector('input[name="reader"]');
            if (!hiddenReader) {
                hiddenReader = document.createElement('input');
                hiddenReader.type = 'hidden';
                hiddenReader.name = 'reader';
                e.target.appendChild(hiddenReader);
            }
            hiddenReader.value = savedReader;
        }

    }
});



// ==========================================
// ГЛОБАЛЬНОЕ ИЗБРАННОЕ (FAVORITES API)
// ==========================================
const FAV_STORAGE_KEY = 'dg_favorites';

function getFavorites() {
    try { return JSON.parse(localStorage.getItem(FAV_STORAGE_KEY)) || []; } 
    catch (e) { return []; }
}

function isFavorite(slug) {
    // Прогоняем запрос через единые правила перед проверкой
    if (typeof formatSlug === 'function') {
        slug = formatSlug(slug);
    }
    const favs = getFavorites();
    return favs.some(fav => fav.slug === slug);
}


function toggleFavoriteGlobal(itemData) {
    if (!itemData || !itemData.slug) return false;

    itemData.slug = formatSlug(itemData.slug);
    if (itemData.id) itemData.id = formatSlug(itemData.id);

    const currentPath = window.location.pathname;
    
    
    const textRemoved = window.notEn ? "Удалено из избранного" : "Removed from favorites";
    const textSaved = window.notEn ? "Сохранено в избранное" : "Saved to favorites";

    let favs = getFavorites();
    const existingIndex = favs.findIndex(fav => fav.slug === itemData.slug);
    let isAdded = false;

    if (existingIndex !== -1) {
        favs.splice(existingIndex, 1); 
        if (typeof showBubbleNotification === 'function') showBubbleNotification(textRemoved);
    } else {
        itemData.timestamp = Date.now();
        favs.unshift(itemData); 
        isAdded = true;
        if (typeof showBubbleNotification === 'function') showBubbleNotification(textSaved);
    }

    localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(favs));
    
    // --- ИЗМЕНЕНО: Атомарная отправка избранного ---
    if (typeof syncFavoriteItemToCloud === 'function') {
        syncFavoriteItemToCloud(itemData, !isAdded); // Передаем флаг удаления
    }

    if (typeof window.refreshQuickModalData === 'function' && window.quickModalIsOpen) {
        window.refreshQuickModalData();
    }
    
    window.dispatchEvent(new CustomEvent('favoritesUpdated', { 
        detail: { slug: itemData.slug, isAdded: isAdded } 
    }));

    return isAdded;
}

// АВТО-СОХРАНЕНИЕ В ИСТОРИЮ ПРИ ОТКРЫТИИ ССЫЛКИ
// Owner: "ошибочные пустые поисковые запросы и нереальные индексы текстов не должны сохраняться
// в историю... пишем в историю только если завершилось успехом". This fired unconditionally on
// EVERY cold page load — a typo'd search with zero matches, or a sutta id that doesn't exist,
// got saved just as readily as a real hit. Removed rather than gated: both real "it worked" paths
// already call addToSearchHistory() themselves, right where they know the outcome — the search
// results branch in search/index.html's initSearchApp() (gated on totalFiles > 0) and the reader's
// window.buildSutta() in reader/megareader.js (only reached after the text actually loads; a 404
// falls back to search instead, without ever reaching that call). This blanket listener was a
// third, earlier, unconditional path duplicating both of them minus the success check.

// === ЛЕНИВАЯ ЗАГРУЗКА QUICK MODAL (СТРОГО ПО КЛИКУ / ХОТКЕЮ) ===
(function() {
    window.isQuickModalScriptLoaded = false;
    let isQuickModalInitializing = false;

    // Создаем функцию-прокси (заглушку)
    // Remembers what the first call asked for (a tab, or subsOpen's options) and replays it on
    // the real functions once the script has loaded.
    let pendingQuickTab, pendingSubsOpen;
    window.subsOpen = function (opts) { pendingSubsOpen = opts || {}; window.toggleQuickModal('tab-subs'); };
    window.toggleQuickModal = function(tabKey) {
        // Если скрипт уже загружен, выходим (хотя заглушка перезапишется)
        if (window.isQuickModalScriptLoaded) return;
        if (tabKey) pendingQuickTab = tabKey;

        if (isQuickModalInitializing) return;
        isQuickModalInitializing = true;

        // 1. Показываем визуальный лоадер (берем стили от словаря)
        let loadingEl = document.getElementById('quick-modal-loader');
        if (!loadingEl) {
            loadingEl = document.createElement('div');
            loadingEl.id = 'quick-modal-loader';
            loadingEl.className = 'dict-loading-indicator';
            
            loadingEl.textContent = window.notEn ? 'Загрузка меню...' : 'Loading menu...';
            document.body.appendChild(loadingEl);
            setTimeout(() => loadingEl.classList.add('show'), 10);
        }

        // 2. Скачиваем скрипт модального окна
        const script = document.createElement('script');
        script.src = "/assets/js/quickModal.js?v=20261010sec"; // query drops copies a browser pinned for a year // Проверьте правильность пути!
        
        script.onload = () => {
            window.isQuickModalScriptLoaded = true;
            isQuickModalInitializing = false;
            
            // Убираем лоадер
            if (loadingEl) {
                loadingEl.classList.remove('show');
                setTimeout(() => loadingEl.remove(), 300);
            }

            // Вызываем РЕАЛЬНУЮ функцию, которая только что перезаписала эту заглушку
            if (pendingSubsOpen) window.subsOpen(pendingSubsOpen);
            else if (typeof window.toggleQuickModal === 'function') window.toggleQuickModal(pendingQuickTab);
        };
        
        script.onerror = () => {
            isQuickModalInitializing = false;
            console.error("Ошибка загрузки quickModal.js");
            if (loadingEl) loadingEl.remove();
        };
        
        document.head.appendChild(script);
    };

    // Авто-открытие через URL параметры (вызовет заглушку и загрузит скрипт).
    // Значение может быть 'true' (открыть на вкладке по умолчанию) или ключом конкретной
    // вкладки ('tab-fav'|'tab-4as'|'tab-memo'|'tab-dpd') — используется, например, doc-страницей
    // "Быстрое окно" для встраивания уже открытого окна на нужной вкладке (?action=tab-dpd).
    document.addEventListener("DOMContentLoaded", () => {
        const urlParams = new URLSearchParams(window.location.search);
        const trigger = urlParams.get('sacca') || urlParams.get('action');
        if (trigger === 'true' || (trigger && trigger.indexOf('tab-') === 0)) {
            setTimeout(() => {
                if (typeof window.toggleQuickModal === 'function') {
                    window.toggleQuickModal(trigger === 'true' ? undefined : trigger);
                }
            }, 300);
        }
    });
})();

// ==========================================
// УМНАЯ ОБЛАЧНАЯ СИНХРОНИЗАЦИЯ FIREBASE (Local-First Architecture)
// ==========================================

let db = null;
let auth = null;
let googleProvider = null;
let appleProvider = null;

// Переменные для отписки от слушателей Firebase
let unsubSettings = null;
let unsubFavs = null;
let unsubHist = null;
let unsubProgress = null;
let unsubSessionList = null;
let unsubSubs = null; // "Ежедневное чтение" — подписки на поиск/место/случайную сутту, owner 2026-09-28: "это все должно ходить в облако" 
let unsubMySession = null;   
// The server has taken this device's session document. Until then its absence means "not registered" (a refused
// write), not "terminated from another device", and must not wipe the device.
let mySessionConfirmed = false;

function detachCloudListeners() {
    [unsubSettings, unsubFavs, unsubHist, unsubProgress, unsubSubs, window.unsubSessionList, unsubMySession]
        .forEach(unsub => { if (unsub) unsub(); });
}
// Signed out, or the account deleted, in another tab of this browser: this tab lets go of the cloud. It shares the
// localStorage and used to take the vanished session or the emptied collections for its own termination: everything
// local was wiped (sign-out) or the history and favorites were (account deletion).
// cloudLetGo is for a tab whose Firebase is still loading at that moment: it has no listeners to detach yet, and must
// not attach them when the auth state arrives (Safari 2026-12-22: the account deletion emptied the history through it).
let cloudLetGo = false;
window.addEventListener('storage', e => {
    if (e.key !== 'dg_cloud_session') return;
    if (e.newValue === null) { cloudLetGo = true; detachCloudListeners(); }
    else if (cloudLetGo) { cloudLetGo = false; if (db && getUid()) window.setupCloudListeners(getUid()); } // signed in again there
});

// АНОНИМНЫЙ ПАРСЕР УСТРОЙСТВА (С ПОЛНЫМ «ПАСПОРТОМ»)
window.getAnonymousDeviceName = function() {
    const ua = navigator.userAgent;
    let os = "Device";
    let browser = "Web";
    let model = "";

    // 1. Определение ОС и конкретной модели
    if (ua.indexOf("Win") !== -1) {
        os = "Windows";
    } else if (ua.indexOf("Mac") !== -1 && ua.indexOf("iPhone") === -1 && ua.indexOf("iPad") === -1) {
        os = "MacOS";
    } else if (ua.indexOf("Linux") !== -1 && ua.indexOf("Android") === -1) {
        os = "Linux";
    } else if (ua.indexOf("Android") !== -1) {
        os = "Android";
        // Извлекаем модель из User-Agent
        const androidMatch = ua.match(/Android\s[^;]+;\s([^;)]+)/);
        if (androidMatch && androidMatch[1]) {
            model = androidMatch[1].split(' Build/')[0].trim();
            // Маппинг брендов для чистоты отображения
            if (ua.indexOf("Samsung") !== -1 && !model.includes("Samsung")) model = "Samsung " + model;
            if (ua.indexOf("Xiaomi") !== -1 && !model.includes("Xiaomi")) model = "Xiaomi " + model;
            if (ua.indexOf("Redmi") !== -1 && !model.includes("Redmi")) model = "Redmi " + model;
            if (ua.indexOf("Pixel") !== -1 && !model.includes("Pixel")) model = "Google Pixel " + model;
        }
    } else if (ua.indexOf("iPhone") !== -1) {
        os = "iOS";
        model = "iPhone";
    } else if (ua.indexOf("iPad") !== -1) {
        os = "iOS";
        model = "iPad";
    }

    // 2. Определение браузера
    if (ua.indexOf("Edg/") !== -1) browser = "Edge";
    else if (ua.indexOf("Chrome/") !== -1) browser = "Chrome";
    else if (ua.indexOf("Firefox/") !== -1) browser = "Firefox";
    else if (ua.indexOf("Safari/") !== -1) browser = "Safari";

    // Возвращаем объект. В displayName больше нет кривой модели (типа "K").
    return {
        displayName: `${os} • ${browser}`,
        os: os,
        browser: browser,
        model: model, 
        raw: ua // Сырой User-Agent на всякий случай
    };
};


// УДАЛЕНИЕ ЧУЖОЙ СЕССИИ (Кнопка Крестик)
window.terminateRemoteSession = async function(sessionId) {
    
    
    // 1. Спрашиваем подтверждение
    const confirmMsg = window.notEn 
        ? "Вы уверены, что хотите принудительно завершить эту сессию? Устройство будет отключено от облака, а локальные данные на нем будут стерты." 
        : "Are you sure you want to forcibly terminate this session? The device will be disconnected and its local data will be wiped.";

    if (!confirm(confirmMsg)) return; // Если юзер нажал "Отмена" — прерываем

    const uid = getUid();
    if (!uid || !db) return;
    
    // 2. Выполняем удаление
    try {
        await db.collection("users").doc(uid).collection("sessions").doc(sessionId).delete();
        
        // 3. Показываем красивое уведомление об успехе
        if (typeof showBubbleNotification === 'function') {
            showBubbleNotification(window.notEn ? "Устройство отключено" : "Device disconnected");
        }
    } catch (e) { 
        console.error("Error terminating session", e); 
        if (typeof showBubbleNotification === 'function') {
            showBubbleNotification(window.notEn ? "❌ Ошибка при отключении" : "❌ Error disconnecting");
        }
    }
};


// Can this change go to the cloud now? Signed in, but Firebase never loaded (the page was opened without a network):
// the change stays on this device, so the next page that reaches the cloud sends what it lacks (uploadLocalToCloud).
function cloudReady() {
    if (db && getUid()) return true;
    // the time, not '1' (everything): what another device removed long ago must not come back from here. 10 minutes
    // back, because this line runs after the entry was saved and Firebase was waited for.
    if (localStorage.getItem('dg_cloud_session') === 'true' && !localStorage.getItem('dg_uploadLocal')) localStorage.setItem('dg_uploadLocal', String(Date.now() - 600000));
    return false;
}

function getUid() {
    const user = auth ? auth.currentUser : null;
    return user ? user.uid : localStorage.getItem('syncPhraseId');
}

function sanitizeId(str) {
    return encodeURIComponent(str).replace(/\./g, '%2E');
}

function loadFirebaseScripts() {
    return new Promise((resolve, reject) => {
        if (window.firebase) { resolve(); return; }
        const scripts = [
            "https://www.gstatic.com/firebasejs/10.9.0/firebase-app-compat.js",
            "https://www.gstatic.com/firebasejs/10.9.0/firebase-auth-compat.js",
            "https://www.gstatic.com/firebasejs/10.9.0/firebase-firestore-compat.js"
        ];
        let loadedCount = 0;
        scripts.forEach(src => {
            const script = document.createElement('script');
            // async=false: dynamically inserted scripts must execute in insertion order —
            // compat libs crash (firebase.firestore is not a function) if auth/firestore
            // run before firebase-app; with async=true warm cache makes that race win.
            script.src = src; script.async = false;
            script.onload = () => {
                loadedCount++;
                if (loadedCount === scripts.length) resolve();
            };
            // Without this a script that never loads left the promise pending FOREVER: every caller
            // (initFirebase, syncLogin*) awaits it, so nothing was logged and the page just sat there
            // — the sheet came up, the reader signed in, and the app hung in silence. An error here
            // takes the same path as any other init failure: "Firebase Init Error: …" in the report.
            script.onerror = () => reject(new Error('could not load ' + src));
            document.head.appendChild(script);
        });
    });
}

// Делаем функцию глобальной, чтобы ее можно было вызвать при логине
// One run shared by every caller: a second call while the first was loading skipped the wait (firebase
// already defined, auth not yet) or raced initializeApp. A failed run may be retried.
let firebaseInitPromise = null;
window.initFirebase = function() {
    return firebaseInitPromise || (firebaseInitPromise = initFirebaseOnce());
};
async function initFirebaseOnce() {
    try {
        await loadFirebaseScripts();
        if (firebase.apps.length) return;

        const response = await fetch('/config/sync-config.json?update=' + Date.now());
        if (!response.ok) throw new Error('Config not found');
        
        const firebaseConfig = await response.json();
        // Auth handler from our own site, not dg-sync-data.firebaseapp.com (dg-apps#43): Safari
        // partitions a third-party handler's storage, and Apple/Google sign-in never came back.
        // Apache proxies /__/auth/ to firebaseapp.com. test.dhamma.gift has its own handler; every
        // other *.dhamma.gift (www, f, find) is the same site as dhamma.gift for Safari, so it uses
        // that one. The app (capacitor://) and localhost keep the config's own authDomain.
        // Not on Android: there the installed DG app owns dhamma.gift links (App Links), so the handler page opened
        // in the app as a search for "handler" (owner 2026-10-30). Chrome on Android does not partition the
        // firebaseapp.com handler the way Safari does, so the config's own authDomain works there.
        const host = location.hostname;
        if (location.protocol === 'https:' && /(^|\.)dhamma\.gift$/.test(host) && !/Android/i.test(navigator.userAgent)) {
            firebaseConfig.authDomain = /(^|\.)test\.dhamma\.gift$/.test(host) ? 'test.dhamma.gift' : 'dhamma.gift';
        }
        firebase.initializeApp(firebaseConfig);
        
        db = firebase.firestore();

        // 1. ВКЛЮЧАЕМ OFFLINE PERSISTENCE (Кэширование базы в браузере)
        try {
            await db.enablePersistence({
                synchronizeTabs: true
            });
        } catch (err) {
            if (err.code === 'failed-precondition') {
                console.warn('Firebase: Открыто несколько вкладок, кэширование активно в главной.');
            } else if (err.code === 'unimplemented') {
                console.warn('Firebase: Браузер не поддерживает offline-режим.');
            }
        }

        auth = firebase.auth();
        googleProvider = new firebase.auth.GoogleAuthProvider();
        appleProvider = new firebase.auth.OAuthProvider('apple.com');

        // resolved with the first auth state: from here getUid() is right and the listeners are on
        await new Promise(ready => auth.onAuthStateChanged((user) => {
            ready();
            if (user && cloudLetGo) return;
            const phraseId = localStorage.getItem('syncPhraseId'); 
            const phraseRaw = localStorage.getItem('syncPhraseRaw'); 
            const uid = user ? user.uid : phraseId;
            
            // Запоминаем факт сессии для будущих перезагрузок страницы
            if (user) {
                localStorage.setItem('dg_cloud_session', 'true');
            }

            if (uid) {
                // 2. ПОДКЛЮЧАЕМ РЕАКТИВНЫЕ СЛУШАТЕЛИ
                setupCloudListeners(uid);
                // 3. ВКЛЮЧАЕМ НАБЛЮДАТЕЛЯ ЗА НАСТРОЙКАМИ ТОЛЬКО ТЕПЕРЬ
                if (typeof initSettingsObserver === 'function') initSettingsObserver();
            }

            if (typeof updateGlobalSyncButtons === 'function') updateGlobalSyncButtons(user, phraseId);
            if (typeof renderLoginPageUI === 'function') renderLoginPageUI(user, phraseRaw);
        }, ready));
        
    } catch (error) { firebaseInitPromise = null; console.error("Firebase Init Error:", error); }
}

// --- ОТЛОЖЕННЫЙ ЗАПУСК FIREBASE ---
// Инициализируем только если есть активная сессия (Google) или фраза
const hasPhrase = localStorage.getItem('syncPhraseId');
const hasCloudSession = localStorage.getItem('dg_cloud_session') === 'true';
// ...or the page has just come back from a sign-in redirect (signInWithPopupOrRedirect)
const backFromRedirect = sessionStorage.getItem('dg_auth_redirect');
sessionStorage.removeItem('dg_auth_redirect');
if (backFromRedirect === 'overwrite') window.pendingOverwrite = true;
if (hasPhrase || hasCloudSession || backFromRedirect) {
    window.initFirebase();
}
// ----------------------------------

function refreshSyncTimeUI() {
    localStorage.setItem('lastSyncTime', Date.now());
    if (typeof renderLoginPageUI === 'function') {
        const user = auth ? auth.currentUser : null;
        renderLoginPageUI(user, localStorage.getItem('syncPhraseRaw'));
    }
}

// === РЕАКТИВНЫЕ СЛУШАТЕЛИ (onSnapshot) ===
window.setupCloudListeners = function(uid) {
    if (!db || !uid) return;

    // КРИТИЧЕСКОЕ ИСПРАВЛЕНИЕ: Очищаем локальные данные ДО активации слушателей,
    // если пользователь выбрал режим Overwrite в модальном окне.
    let overwrite = false;
    if (window.pendingOverwrite === true) {
        localStorage.removeItem('localSearchHistory');
        localStorage.removeItem('dg_favorites');
        localStorage.removeItem('dg_deleted_history');
        
        // Сбрасываем флаг сразу после удаления
        window.pendingOverwrite = false;
        localStorage.removeItem('dg_uploadLocal');
        overwrite = true;
        
        if (typeof window.refreshQuickModalData === 'function') window.refreshQuickModalData();
    }

    if (unsubSettings) unsubSettings();
    if (unsubFavs) unsubFavs();
    if (unsubHist) unsubHist();
    if (unsubProgress) unsubProgress(); 
    if (unsubSubs) unsubSubs();

    // No session id yet = a new sign-in on this device: what was read and saved here before it goes to the cloud too
    // ("Merge", owner 2026-12-22). The mark stays until the upload is done, for a page closed half-way. The local
    // lists are taken before the listeners below replace the read marks of a subscription with the cloud's.
    // Only on the page that asked "Merge or Overwrite": another open tab must not upload what is being replaced here.
    if (!localStorage.getItem('dg_session_id') && !overwrite && document.getElementById('mergeChoiceModal')) localStorage.setItem('dg_uploadLocal', '1');
    const toUpload = localStorage.getItem('dg_uploadLocal') && ['localSearchHistory', 'dg_favorites', 'dg_subscriptions'].map(k => {
        try { return JSON.parse(localStorage.getItem(k)) || []; } catch (e) { return []; }
    });

    const userRef = db.collection("users").doc(uid);

    // Слушатель Настроек
    unsubSettings = userRef.onSnapshot((doc) => {
        if (doc.metadata.hasPendingWrites) return; 

        if (doc.exists && doc.data().settings) {
            const cloudSettings = doc.data().settings;
            // a TTS key uploaded before 77863f2 made it device-only: remove the cloud copy (a secret, owner 2026-10-31)
            if ('tts_google_key' in cloudSettings) userRef.set({ settings: { tts_google_key: firebase.firestore.FieldValue.delete() } }, { merge: true })
                .catch(e => console.error('Could not remove the cloud TTS key copy:', e));
            const cloudTime = doc.data().updatedAt ? doc.data().updatedAt.toMillis() : 0;
            const localTime = parseInt(localStorage.getItem('dg_localSettingsTimestamp') || '0', 10);

            if (localTime > cloudTime) return;

            let uiNeedsRefresh = false;
            for (const k in cloudSettings) {
                if (DG_SYNC_IGNORE.some(prefix => k.startsWith(prefix))) continue; // a copy uploaded before it was device-only
                if (localStorage.getItem(k) !== cloudSettings[k]) {
                    window.dg_ignoreNextStorageEvent = true; 
                    localStorage.setItem(k, cloudSettings[k]);
                    uiNeedsRefresh = true;
                }
            }
            if (uiNeedsRefresh) window.dg_settingsChanged = false; 
        }
    });

    // Слушатель Избранного
    unsubFavs = userRef.collection("favorites").onSnapshot((snapshot) => {
        if (snapshot.metadata.hasPendingWrites) return;
        let localFavs = JSON.parse(localStorage.getItem('dg_favorites')) || [];
        let favMap = new Map();
        localFavs.forEach(f => favMap.set(f.slug, f)); 

        snapshot.docChanges().forEach((change) => {
            let cloudFav = change.doc.data();
            if (change.type === "added" || change.type === "modified") {
                if ((favMap.get(cloudFav.slug) || {}).timestamp > cloudFav.timestamp) return; // added again here since
                if (cloudFav.fullText && cloudFav.search) {
                    const params = new URLSearchParams(cloudFav.search);
                    const savedId = params.get('saved_id');
                    if (savedId) localStorage.setItem(savedId, cloudFav.fullText);
                    delete cloudFav.fullText;
                }
                favMap.set(cloudFav.slug, cloudFav);
            }
            if (change.type === "removed") {
                if (cloudFav.search && cloudFav.search.includes('saved_id=')) {
                    const params = new URLSearchParams(cloudFav.search);
                    const savedId = params.get('saved_id');
                    if (savedId) localStorage.removeItem(savedId);
                }
                favMap.delete(cloudFav.slug);
            }
        });
        const finalFavs = Array.from(favMap.values()).sort((a, b) => b.timestamp - a.timestamp);
        localStorage.setItem('dg_favorites', JSON.stringify(finalFavs));
        if (typeof window.refreshQuickModalData === 'function' && window.quickModalIsOpen) window.refreshQuickModalData();
    });

    // Слушатель Истории
    unsubHist = userRef.collection("history").onSnapshot((snapshot) => {
        if (snapshot.metadata.hasPendingWrites) return;
        let localHist = JSON.parse(localStorage.getItem('localSearchHistory')) || [];
        let histMap = new Map();
        localHist.forEach(h => {
            const baseKey = /\d/.test(h[0]) ? h[0].split(/\s+/)[0].split(':')[0] : h[0]; // same root as saveToHistory (issue #5)
            histMap.set(baseKey, { key: h[0], url: h[1], timestamp: new Date(h[2]).getTime() || 0 }); // a bad date is 0: NaN threw in toISOString below and stopped the history sync
        });

        snapshot.docChanges().forEach((change) => {
            const cloudHist = change.doc.data();
            if (typeof cloudHist.key !== 'string') return;
            const baseKey = /\d/.test(cloudHist.key) ? cloudHist.key.split(/\s+/)[0].split(':')[0] : cloudHist.key;
            if (change.type === "added" || change.type === "modified") {
                const cloudTime = cloudHist.updatedAt && cloudHist.updatedAt.toDate 
                    ? cloudHist.updatedAt.toDate().getTime() 
                    : (new Date(cloudHist.timestamp).getTime() || Date.now());
                if ((histMap.get(baseKey) || {}).timestamp > cloudTime) return; // read here later than the cloud knows: keep that place
                histMap.set(baseKey, { ...cloudHist, timestamp: cloudTime });
            }
            if (change.type === "removed") histMap.delete(baseKey);
        });

        const finalHist = Array.from(histMap.values())
            .sort((a, b) => b.timestamp - a.timestamp)
            .map(h => [h.key, h.url, new Date(h.timestamp).toISOString()])
            .slice(0, 8400);
        localStorage.setItem('localSearchHistory', JSON.stringify(finalHist));
        if (typeof window.refreshQuickModalData === 'function' && window.quickModalIsOpen) window.refreshQuickModalData();
    });

    // Слушатель Прогресса
    unsubProgress = userRef.collection("progress").onSnapshot((snapshot) => {
        if (snapshot.metadata.hasPendingWrites) return;
        let cloudProgressData = JSON.parse(localStorage.getItem('dg_cloudProgress')) || {};
        let hasChanges = false;
        snapshot.docChanges().forEach((change) => {
            const cloudProg = change.doc.data();
            const slug = cloudProg.slug || change.doc.id;
            if (change.type === "added" || change.type === "modified") {
                cloudProgressData[slug] = cloudProg;
                hasChanges = true;
            }
            if (change.type === "removed") {
                delete cloudProgressData[slug];
                hasChanges = true;
            }
        });
        if (hasChanges) localStorage.setItem('dg_cloudProgress', JSON.stringify(cloudProgressData));
    });

    // "Ежедневное чтение" — подписки (поиск/место/случайная) и отметки прочитанного.
    // Тот же merge-в-localStorage паттерн, что у favorites/history выше: облако — источник
    // истины между устройствами, dg_subscriptions — локальный кэш, который реально читает UI
    // (subGetAll() и т.п., dg-subs.js). readIds живёт ПОЛЕМ на самом документе подписки
    // (firebase.firestore.FieldValue.arrayUnion/arrayRemove, см. subMarkRead ниже) — не отдельной
    // коллекцией: "отметить прочитанное" это апдейт одного поля одного документа, не то же самое
    // по объёму, что history/favorites (там что ни строка — то свой документ).
    unsubSubs = userRef.collection("subscriptions").onSnapshot((snapshot) => {
        if (snapshot.metadata.hasPendingWrites) return;
        let subsMap = new Map();
        (JSON.parse(localStorage.getItem('dg_subscriptions')) || []).forEach(s => subsMap.set(s.id, s));
        snapshot.docChanges().forEach((change) => {
            const cloudSub = change.doc.data();
            if (change.type === "added" || change.type === "modified") {
                if (!cloudSub.type) return; // a leftover with read marks only (see subMarkRead), not a subscription
                subsMap.set(change.doc.id, { ...cloudSub, id: change.doc.id });
            }
            if (change.type === "removed") {
                subsMap.delete(change.doc.id);
            }
        });
        const finalSubs = Array.from(subsMap.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        localStorage.setItem('dg_subscriptions', JSON.stringify(finalSubs));
        if (typeof window.refreshSubscriptionsUI === 'function') window.refreshSubscriptionsUI();
    });

    // Сессии
    let localSessionId = localStorage.getItem('dg_session_id');
    if (!localSessionId) {
        localSessionId = 'sess_' + Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
        localStorage.setItem('dg_session_id', localSessionId);
    }
    const mySessionRef = userRef.collection("sessions").doc(localSessionId);
    const deviceData = window.getAnonymousDeviceName();
    mySessionConfirmed = false;
    mySessionRef.set({
        deviceName: deviceData.displayName,
        deviceMeta: deviceData,
        lastActive: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true }).then(() => { mySessionConfirmed = true; }, e => console.error("Session registration error:", e));

    if (typeof unsubMySession !== 'undefined' && unsubMySession) unsubMySession();
    unsubMySession = mySessionRef.onSnapshot((doc) => {
        if (doc.metadata.hasPendingWrites) return;
        if (!doc.exists && mySessionConfirmed && localStorage.getItem('dg_cloud_session') === 'true') {
            triggerSelfDestruct(); 
        }
    });
    if (toUpload) uploadLocalToCloud(userRef, toUpload, Number(localStorage.getItem('dg_uploadLocal')));
};

// ponytail: the newest 400 history entries (a history may hold 8400, the free Firestore plan takes 20000 writes a day
// from everybody); raise it with a paid plan.
const UPLOAD_HISTORY_MAX = 400;
async function uploadLocalToCloud(userRef, [hist, favs, subs], since) { // since: 1 = everything ("Merge"), or a time
    const stamp = firebase.firestore.FieldValue.serverTimestamp;
    const writes = [];
    try {
        // from the server only: an entry missing from the offline cache is not missing from the cloud
        const [cHist, cFavs, cSubs] = await Promise.all(['history', 'favorites', 'subscriptions'].map(async name =>
            new Map((await userRef.collection(name).get({ source: 'server' })).docs.map(d => [d.id, d.data()]))));

        const seen = new Set();
        hist.slice(0, UPLOAD_HISTORY_MAX).forEach(([key, url, when]) => {
            const time = new Date(when).getTime();
            if (typeof key !== 'string' || !url || !time || time < since) return;
            const id = sanitizeId(/\d/.test(key) ? key.split(/\s+/)[0].split(':')[0] : key); // as syncHistoryItemToCloud
            const cloud = cHist.get(id);
            const cloudTime = cloud ? (cloud.updatedAt && cloud.updatedAt.toMillis ? cloud.updatedAt.toMillis() : new Date(cloud.timestamp).getTime() || 0) : -1;
            if (seen.has(id) || cloudTime >= time) return;
            seen.add(id);
            // the day it was read, not of the upload: the listeners sort by updatedAt
            writes.push(b => b.set(userRef.collection('history').doc(id), { key, url, timestamp: when, updatedAt: firebase.firestore.Timestamp.fromMillis(time) }, { merge: true }));
        });
        favs.forEach(fav => {
            if (!fav || !fav.slug || (fav.timestamp || 1) < since) return;
            const id = sanitizeId(fav.slug), cloud = cFavs.get(id);
            if (cloud && !(fav.timestamp > cloud.timestamp)) return;
            const data = { ...fav, updatedAt: stamp() };
            const savedId = fav.search && new URLSearchParams(fav.search).get('saved_id'); // a long text travels with its favorite
            if (savedId && localStorage.getItem(savedId)) data.fullText = localStorage.getItem(savedId);
            writes.push(b => b.set(userRef.collection('favorites').doc(id), data, { merge: true }));
        });
        subs.forEach(sub => {
            if (!sub || !sub.id || !sub.type) return;
            const isNew = (new Date(sub.createdAt).getTime() || 1) >= since;
            const ref = userRef.collection('subscriptions').doc(sub.id), cloud = cSubs.get(sub.id);
            const marks = cloud ? (sub.readIds || []).filter(t => !(cloud.readIds || []).includes(t)) : [];
            if (!cloud || !cloud.type) isNew && writes.push(b => b.set(ref, { ...sub, updatedAt: stamp() }));
            else if (marks.length) writes.push(b => b.update(ref, { readIds: firebase.firestore.FieldValue.arrayUnion(...marks), updatedAt: stamp() }));
        });

        for (let i = 0; i < writes.length; i += 400) { // Firestore takes at most 500 writes per batch
            const batch = db.batch();
            writes.slice(i, i + 400).forEach(w => w(batch));
            await batch.commit();
        }
        localStorage.removeItem('dg_uploadLocal');
    } catch (e) { console.error("Local data upload error:", e); } // the mark stays: tried again on the next page
}

// === БЛОКПОСТ: ПРОВЕРКА СЕССИИ ===
window.verifySessionActive = async function() {
    // A change made while Firebase is still loading (a page's first seconds) waits for it: it used to be dropped,
    // and the cloud's older copy then replaced it here.
    if (firebaseInitPromise) await firebaseInitPromise;
    const uid = getUid();
    const localSessionId = localStorage.getItem('dg_session_id');
    
    if (!uid || !localSessionId || !db) return true;

    try {
        const sessionRef = db.collection("users").doc(uid).collection("sessions").doc(localSessionId);
        const doc = await sessionRef.get();
        
        if (doc.exists || !mySessionConfirmed) {
            return true; 
        } else {
            if (typeof triggerSelfDestruct === 'function') triggerSelfDestruct();
            return false; 
        }
    } catch (e) {
        return true; 
    }
};

// === ПРОТОКОЛ САМОУНИЧТОЖЕНИЯ ===
window.triggerSelfDestruct = async function(reason = "terminated") {
    console.warn("Протокол самоуничтожения активирован.");
    
    detachCloudListeners();

    if (typeof auth !== 'undefined' && auth && auth.currentUser) await auth.signOut();

    const savedLang = localStorage.getItem('siteLanguage');
    const savedTheme = localStorage.getItem('theme');
    
    localStorage.clear(); 
    
    if (savedLang) localStorage.setItem('siteLanguage', savedLang);
    if (savedTheme) localStorage.setItem('theme', savedTheme);

    if (typeof showBubbleNotification === 'function') {
        
        let msg = window.notEn ? "Сессия удалена. Данные очищены." : "Session terminated. Data wiped.";
        
        // Кастомное сообщение, если аккаунт удален целиком
        if (reason === "deleted") {
            msg = window.notEn ? "Аккаунт был удален. Доступ закрыт." : "Account deleted. Access revoked.";
        }
        
        showBubbleNotification(msg, 5000);
    }

    setTimeout(() => {
        window.location.reload();
    }, 1500);
};

// === АТОМАРНЫЕ ЗАПИСИ В ОБЛАКО ===
window.syncSettingsToCloud = async function() {
    if (!db || !getUid()) return;   // before the wait in verifySessionActive: the Apply button awaits this function
    if (!(await verifySessionActive())) return;
    if (!db || !getUid()) return;
    const uid = getUid();
    
    let settingsToSave = { ...window.dg_pendingSettingsUpdates };

    if (window.dg_deletedKeys && window.dg_deletedKeys.size > 0) {
        window.dg_deletedKeys.forEach(key => {
            if (!settingsToSave.hasOwnProperty(key)) {
                settingsToSave[key] = firebase.firestore.FieldValue.delete();
            }
        });
    }

    // Если изменений нет, просто обновляем локальный штамп времени и выходим
    if (Object.keys(settingsToSave).length === 0) {
        if (typeof refreshSyncTimeUI === 'function') refreshSyncTimeUI();
        return;
    }

    // The queue is taken before the write, not emptied after it: a change made meanwhile stays queued
    const sentUpdates = window.dg_pendingSettingsUpdates, sentDeleted = window.dg_deletedKeys;
    window.dg_pendingSettingsUpdates = {};
    window.dg_deletedKeys = new Set();
    window.dg_settingsChanged = false;

    try {
        await db.collection("users").doc(uid).set({
            settings: settingsToSave,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        
        if (typeof refreshSyncTimeUI === 'function') refreshSyncTimeUI();
    } catch (e) { 
        // back into the queue, except keys changed again meanwhile
        const newer = k => k in window.dg_pendingSettingsUpdates || window.dg_deletedKeys.has(k);
        Object.keys(sentUpdates).forEach(k => { if (!newer(k)) window.dg_pendingSettingsUpdates[k] = sentUpdates[k]; });
        sentDeleted.forEach(k => { if (!newer(k)) window.dg_deletedKeys.add(k); });
        window.dg_settingsChanged = true;
        console.error("Settings Sync Error:", e); 
    }
};

window.syncFavoriteItemToCloud = async function(favData, isDeleted = false) {
    // ПРОПУСКНОЙ ПУНКТ:
    if (!(await verifySessionActive())) return;

    if (!cloudReady()) return;
    const uid = getUid();
    const docId = sanitizeId(favData.slug);
    const docRef = db.collection("users").doc(uid).collection("favorites").doc(docId);

    try {
        if (isDeleted) {
            await docRef.delete();
        } else {
            let cloudData = { ...favData };
            
            // АТОМАРНОСТЬ: Если есть сохраненный длинный текст, прикрепляем его к документу
            if (cloudData.search && cloudData.search.includes('saved_id=')) {
                const params = new URLSearchParams(cloudData.search);
                const savedId = params.get('saved_id');
                if (savedId) {
                    const localText = localStorage.getItem(savedId);
                    if (localText) cloudData.fullText = localText; // Текст летит вместе с Избранным
                }
            }

            await docRef.set({ 
                ...cloudData, 
                updatedAt: firebase.firestore.FieldValue.serverTimestamp() 
            }, { merge: true });
        }
        if (typeof refreshSyncTimeUI === 'function') refreshSyncTimeUI();
    } catch (e) { console.error("Fav Sync Error:", e); }
};


window.syncHistoryItemToCloud = async function(key, url, timestamp, isDeleted = false) {
    // ПРОПУСКНОЙ ПУНКТ:
    if (!(await verifySessionActive())) return;

    if (!cloudReady()) return;
    const uid = getUid();
    // ':segment' dropped like the local history does: "sn56.48:1.4" and "sn56.48 …" are one document
    const baseKey = /\d/.test(key) ? key.split(/\s+/)[0].split(':')[0] : key;
    const docId = sanitizeId(baseKey);
    const docRef = db.collection("users").doc(uid).collection("history").doc(docId);

    try {
        if (isDeleted) {
            await docRef.delete();
        } else {
            await docRef.set({ 
                key, url, timestamp,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
        }
        if (typeof refreshSyncTimeUI === 'function') refreshSyncTimeUI();
    } catch (e) { console.error("History Sync Error:", e); }
};

// === "ЕЖЕДНЕВНОЕ ЧТЕНИЕ" — подписки (поиск / место в каноне / случайная сутта) + отметки
// прочитанного. Данные — configs/reader/../ТЗ п.9. localStorage (dg_subscriptions) читает вся
// остальная UI (бар/попап в выдаче, попап в ридере, Быстрое окно) — эти функции держат его в
// консистентном состоянии И, если есть облако (getUid() — Google-логин или анонимная
// syncPhraseId, см. выше), зеркалят туда же тем же способом, что favorites/history. Без
// логина/фразы всё это по-прежнему работает чисто локально — subSync() ниже просто не пишет
// в облако (тот же ранний return, что у всех sync*ToCloud выше).
function subGetAll() {
    try { return JSON.parse(localStorage.getItem('dg_subscriptions')) || []; } catch (e) { return []; }
}
function subSaveAll(subs) {
    try { localStorage.setItem('dg_subscriptions', JSON.stringify(subs)); } catch (e) { /* private mode */ }
    if (typeof window.refreshSubscriptionsUI === 'function') window.refreshSubscriptionsUI();
}
function subGet(id) { return subGetAll().find(s => s.id === id) || null; }

// Создаёт/обновляет одну подписку локально (оптимистично, сразу) и запускает облачный апсерт.
// sub без id — новая подписка (id генерируется здесь); с id — правка существующей.
// "In order" for search subscriptions = the results table's own order (owner: an dn mn sn / kn /
// vin): the 4 Nikāyas, then Khuddaka, then Vinaya, then Abhidhamma; inside a group books
// alphabetically, numbers naturally (an4.146 before an4.1460, sn2.9 before sn2.10).
// /search itself returns rows by match rank, not in this order.
var SUB_NIKAYAS = ['an', 'dn', 'mn', 'sn'];
var SUB_ABHI = ['ds', 'vb', 'dt', 'pp', 'kv', 'ya', 'patthana'];
window.subCanonSort = function (ids) {
    function key(id) {
        var m = /^([a-z]+(?:-[a-z]+)*)(.*)$/i.exec(id) || [id, id, ''];
        var book = m[1].toLowerCase();
        var group = SUB_NIKAYAS.indexOf(book) !== -1 ? 0 : book.indexOf('pli-tv') === 0 ? 2 : SUB_ABHI.indexOf(book) !== -1 ? 3 : 1;
        return { group: group, book: book, nums: (m[2].match(/\d+/g) || []).map(Number) };
    }
    return ids.slice().sort(function (a, b) {
        var ka = key(a), kb = key(b);
        if (ka.group !== kb.group) return ka.group - kb.group;
        if (ka.book !== kb.book) return ka.book < kb.book ? -1 : 1;
        for (var i = 0; i < Math.max(ka.nums.length, kb.nums.length); i++) {
            var d = (ka.nums[i] || 0) - (kb.nums[i] || 0);
            if (d) return d;
        }
        return 0;
    });
};

window.subUpsert = function (sub) {
    if (sub.type === 'search' && sub.order !== 'matches' && sub.suttaIds) sub.suttaIds = window.subCanonSort(sub.suttaIds);
    var subs = subGetAll();
    if (!sub.id) sub.id = 'sub_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    if (!sub.createdAt) sub.createdAt = Date.now();
    if (!sub.readIds) sub.readIds = [];
    var i = subs.findIndex(s => s.id === sub.id);
    if (i === -1) subs.unshift(sub); else subs[i] = sub;
    subSaveAll(subs);
    window.syncSubscriptionToCloud(sub);
    return sub;
};

window.subRemove = function (id) {
    subSaveAll(subGetAll().filter(s => s.id !== id));
    window.syncSubscriptionToCloud({ id: id }, true);
};

window.subSetPaused = function (id, paused) {
    var sub = subGet(id);
    if (!sub) return;
    sub.paused = paused;
    window.subUpsert(sub);
};

// textId входит/не входит в readIds этой ОДНОЙ подписки (ТЗ §6: отметка — per-subscription,
// "отметил в «dukkha» — в «sukha» текст ещё придёт"). on=true отмечает, on=false снимает отметку.
window.subMarkRead = function (id, textId, on) {
    var sub = subGet(id);
    if (!sub) return;
    var set = new Set(sub.readIds || []);
    if (on) set.add(textId); else set.delete(textId);
    sub.readIds = Array.from(set);
    var subs = subGetAll();
    var i = subs.findIndex(s => s.id === id);
    if (i !== -1) { subs[i] = sub; subSaveAll(subs); }
    verifySessionActive().then(function (active) {
        if (!active || !cloudReady()) return;
        // update(), not set(merge): a subscription removed on another device must not come back as a document with
        // marks only, without its type and texts. "not-found" then is the expected answer.
        return db.collection("users").doc(getUid()).collection("subscriptions").doc(id).update({
            readIds: firebase.firestore.FieldValue[on ? 'arrayUnion' : 'arrayRemove'](textId),
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
    }).catch(e => { if (!e || e.code !== 'not-found') console.error("Subscription read-mark sync error:", e); });
};

// "Отметить во всех" (ТЗ §6) — textId отмечается в КАЖДОЙ активной подписке, чьи suttaIds его
// содержат, не только в текущей.
window.subMarkReadEverywhere = function (textId, on) {
    subGetAll().forEach(function (s) {
        if (s.type !== 'random' && (s.suttaIds || []).indexOf(textId) !== -1) window.subMarkRead(s.id, textId, on);
    });
};

// {read, total, percent, nextId} — nextId первый непрочитанный по порядку subscription.suttaIds
// (order:'canon'/'matches' уже решило, в каком порядке они там лежат — здесь просто идём по
// списку). random-подписки (без suttaIds) возвращают total:0 — прогресс для них не проценты, а
// серия дней, это уже дело UI (см. ТЗ: "12 дней подряд" вместо "N из M").
// when (optional): the moment to answer for — the app schedules a week of random texts ahead.
window.subProgress = function (sub, when) {
    var ids = sub.suttaIds || [];
    // Random: no progress and no marks (owner) — just the day's text, one per calendar day since
    // subscribing. ponytail: the 365 shuffled ids cycle after a year; reshuffle if that matters.
    if (sub.type === 'random') {
        var day = function (t) { var d = new Date(t); return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86400000); };
        var n = Math.max(0, day(when || Date.now()) - day(sub.createdAt || Date.now()));
        return { read: 0, total: 0, percent: 0, nextId: ids.length ? ids[n % ids.length] : null };
    }
    // Subscriptions saved before subCanonSort existed hold ids in /search's match-rank order.
    if (sub.type === 'search' && sub.order !== 'matches') ids = window.subCanonSort(ids);
    var read = new Set(sub.readIds || []);
    var readCount = ids.filter(function (id) { return read.has(id); }).length;
    var nextId = ids.find(function (id) { return !read.has(id); }) || null;
    return { read: readCount, total: ids.length, percent: ids.length ? Math.round(100 * readCount / ids.length) : 0, nextId: nextId };
};

window.syncSubscriptionToCloud = async function (sub, isDeleted = false) {
    if (!(await verifySessionActive())) return;
    if (!cloudReady()) return;
    var docRef = db.collection("users").doc(getUid()).collection("subscriptions").doc(sub.id);
    try {
        if (isDeleted) {
            await docRef.delete();
        } else {
            await docRef.set({ ...sub, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: false });
        }
        if (typeof refreshSyncTimeUI === 'function') refreshSyncTimeUI();
    } catch (e) { console.error("Subscription Sync Error:", e); }
};

// Функция отправки Прогресса чтения
window.syncProgressItemToCloud = async function(slug) {
    // ПРОПУСКНОЙ ПУНКТ:
    if (!(await verifySessionActive())) return;

    if (!db || !getUid() || !slug) return;
    
    const localProgress = JSON.parse(localStorage.getItem('dg_suttaProgress')) || {};
    const progressData = localProgress[slug];
    
    if (!progressData) return;

    const uid = getUid();
    const docId = sanitizeId(slug);
    const docRef = db.collection("users").doc(uid).collection("progress").doc(docId);

    try {
        await docRef.set({ 
            ...progressData,
            slug: slug,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    } catch (e) { console.error("Progress Sync Error:", e); }
};


window.clearCloudHistory = async function() {
    if (!db || !getUid()) return;
    const uid = getUid();
    try {
        const snap = await db.collection("users").doc(uid).collection("history").get();
        // Firestore takes at most 500 writes per batch; history holds up to MAX_HISTORY (8400)
        for (let i = 0; i < snap.docs.length; i += 500) {
            const batch = db.batch();
            snap.docs.slice(i, i + 500).forEach(doc => batch.delete(doc.ref));
            await batch.commit();
        }
        refreshSyncTimeUI();
    } catch (e) { console.error("Error clearing history:", e); }
};

// === УТИЛИТЫ И АВТОРИЗАЦИЯ ===
window.forceSyncNow = async function() {
    if (!(await verifySessionActive())) return;
    if (!db || !getUid()) return;

    document.querySelectorAll('.fa-rotate').forEach(icon => icon.classList.add('fa-spin'));
    document.querySelectorAll('#btn-sync-now img').forEach(icon => icon.classList.add('custom-spin'));

    try {
        // Синхронизируем настройки, если они были изменены
        if (window.dg_settingsChanged) {
            await syncSettingsToCloud();
        }

        // Прогресс текущей страницы
        const urlParams = new URLSearchParams(window.location.search);
        const qParam = urlParams.get('q');
        if (qParam) {
            let currentSlug = String(qParam).trim().toLowerCase();
            if (String(qParam).trim().startsWith('memo_')) currentSlug = String(qParam).trim();
            await window.syncProgressItemToCloud(currentSlug);
        }

        // Ждем немного для визуального эффекта и гарантированного завершения
        await new Promise(res => setTimeout(res, 500));
        
        // ОБЯЗАТЕЛЬНО обновляем время в конце, чтобы пользователь видел успех
        if (typeof refreshSyncTimeUI === 'function') refreshSyncTimeUI();

    } catch (error) { 
        console.error("Sync error:", error); 
    } finally {
        document.querySelectorAll('.fa-rotate').forEach(icon => icon.classList.remove('fa-spin'));
        document.querySelectorAll('#btn-sync-now img').forEach(icon => icon.classList.remove('custom-spin'));
    }
};

// Safari — iOS Safari above all — refuses signInWithPopup outright; Firebase's own guidance for
// those browsers is a full-page redirect. Without this fallback the Apple/Google button simply did
// nothing on an iPhone while working on Android, which is how it was reported (error-report.js
// caught the real code: auth/popup-blocked). The session that comes back from the redirect is
// picked up by auth.onAuthStateChanged, so only the error path needs anything here.
async function signInWithPopupOrRedirect(provider, label) {
    cloudLetGo = false; // signing in here
    try {
        return await auth.signInWithPopup(provider);
    } catch (error) {
        if (!error || error.code !== 'auth/popup-blocked') throw error;
        if (window.dgReport) window.dgReport('[dg-login] ' + label + ': popup blocked, redirecting instead');
        // The page unloads here, so the caller never gets to set dg_cloud_session: without a mark of its own the page
        // that comes back would not start Firebase (deferred init) and the sign-in would be lost.
        sessionStorage.setItem('dg_auth_redirect', window.pendingOverwrite === true ? 'overwrite' : '1'); // the choice made in the dialog too
        try { return await auth.signInWithRedirect(provider); }
        catch (e) { sessionStorage.removeItem('dg_auth_redirect'); throw e; }
    }
}

window.syncLoginGoogle = async function() {
    if (!auth) await window.initFirebase(); // Подгружаем на лету, если еще нет (or wait for a load in progress)
    // A bare `return` here used to be the most silent failure of all: report it (error-report.js).
    if (!auth) { if (window.dgReport) window.dgReport('[dg-login] google: firebase auth not ready'); return; }
    try {
        await signInWithPopupOrRedirect(googleProvider, 'google');
        localStorage.setItem('dg_cloud_session', 'true'); // Ставим флаг сессии
        if (window.dgReport) window.dgReport('[dg-login] google: signed in');
    }
    catch (error) {
        if (window.dgReport) window.dgReport('[dg-login] google: ' + ((error && (error.code || error.message)) || error));
        console.error("Login Error:", error);
    }
};

window.syncLoginApple = async function() {
    if (!auth) await window.initFirebase();
    if (!auth) { if (window.dgReport) window.dgReport('[dg-login] apple: firebase auth not ready'); return; }
    try {
        await signInWithPopupOrRedirect(appleProvider, 'apple');
        localStorage.setItem('dg_cloud_session', 'true');
        if (window.dgReport) window.dgReport('[dg-login] apple: signed in');
    }
    catch (error) {
        if (window.dgReport) window.dgReport('[dg-login] apple: ' + ((error && (error.code || error.message)) || error));
        console.error("Login Error (Apple):", error);
    }
};

window.syncEnablePhrase = async function(rawPhrase, hashedId) {
    localStorage.setItem('syncPhraseRaw', rawPhrase);
    localStorage.setItem('syncPhraseId', hashedId);
    localStorage.setItem('dg_cloud_session', 'true'); // Флаг тоже полезен
    
    if (!window.firebase) {
        await window.initFirebase(); // Загрузит скрипты и сам подхватит фразу из localStorage
    } else {
        setupCloudListeners(hashedId);
        if (typeof initSettingsObserver === 'function') initSettingsObserver();
    }
    
    if (typeof updateGlobalSyncButtons === 'function') updateGlobalSyncButtons(null, hashedId);
    if (typeof renderLoginPageUI === 'function') renderLoginPageUI(null, rawPhrase);
};

window.syncLogout = async function() {
    // 1. Отключаем все слушатели
    detachCloudListeners();

    const uid = getUid();
    const localSessionId = localStorage.getItem('dg_session_id');
    // before the session document goes: other tabs read its absence as a termination (see the storage listener),
    // and one still loading would sign in again by a phrase that is still here
    ['syncPhraseId', 'syncPhraseRaw', 'dg_cloud_session', 'dg_session_id'].forEach(k => localStorage.removeItem(k));

    // 2. УДАЛЯЕМ СЕССИЮ ИЗ БАЗЫ при штатном выходе (чтобы не оставлять мусор)
    if (uid && db && localSessionId) {
        try { 
            await db.collection("users").doc(uid).collection("sessions").doc(localSessionId).delete(); 
        } catch (e) {}
    }

    // 3. Выходим из аккаунта и чистим ключи
    if (typeof auth !== 'undefined' && auth && auth.currentUser) await auth.signOut();
    localStorage.removeItem('lastSyncTime');
    localStorage.removeItem('dg_uploadLocal');
    localStorage.removeItem('dg_cloud_session'); // the auth listener above may have set it again meanwhile
    localStorage.removeItem('dg_cloudProgress');
    
    // 4. Обновляем интерфейс
    if (typeof renderLoginPageUI === 'function') renderLoginPageUI(null, null);
    if (typeof updateGlobalSyncButtons === 'function') updateGlobalSyncButtons(null, null);
};

// Account deletion needs two things from a Google/Apple account before anything is wiped
// (dg-apps#43, App Review 5.1.1(v)):
//  - a recent sign-in: Firebase refuses user.delete() otherwise, and that error used to be swallowed,
//    so an account signed in long ago lost its data but the account itself stayed;
//  - for Apple, revoking the app's Apple tokens (Sign in with Apple REST API, through Firebase's
//    accounts:revokeToken), which Apple requires on account deletion.
// The apps re-authenticate natively (native-bridge.js window.dgNativeSignIn), the site with a popup.
// Throws when the reader cancels or signs in with another account: then nothing is deleted.
async function reauthForDeletion(user) {
    const has = (id) => (user.providerData || []).some(p => p && p.providerId === id);
    const isApple = has('apple.com'), isGoogle = has('google.com');
    if (!isApple && !isGoogle) return;
    let revoke = null;
    const inApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    const native = typeof window.dgNativeSignIn === 'function' ? window.dgNativeSignIn(isApple ? 'apple' : 'google') : null;
    if (native) {
        const r = await native;
        const credential = isApple
            ? new firebase.auth.OAuthProvider('apple.com').credential({ idToken: r.idToken, rawNonce: r.rawNonce })
            : firebase.auth.GoogleAuthProvider.credential(r.idToken);
        await user.reauthenticateWithCredential(credential);
        if (isApple && r.authorizationCode) revoke = { tokenType: 'CODE', token: r.authorizationCode };
    } else if (!inApp) {
        const res = await user.reauthenticateWithPopup(isApple ? appleProvider : googleProvider);
        if (isApple && res && res.credential && res.credential.accessToken) revoke = { tokenType: 'ACCESS_TOKEN', token: res.credential.accessToken };
    } else {
        return; // an app with no native path for this provider (Android + Apple): nothing to re-authenticate with here
    }
    if (!revoke) return;
    try {
        const resp = await fetch('https://identitytoolkit.googleapis.com/v2/accounts:revokeToken?key=' + encodeURIComponent(firebase.app().options.apiKey), {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ providerId: 'apple.com', tokenType: revoke.tokenType, token: revoke.token, idToken: await user.getIdToken() })
        });
        if (!resp.ok) console.error('Apple token revocation failed:', resp.status, await resp.text());
    } catch (e) { console.error('Apple token revocation failed:', e); }
}

window.syncDeleteData = async function() {
    const uid = typeof getUid === 'function' ? getUid() : null;
    const currentDb = typeof db !== 'undefined' ? db : window.db;

    // Shown after the caller's own bubble (login.js), which covered it. A failure is also thrown: login.js says
    // "Cloud data deleted" for everything that returns.
    const say = (ru, en) => setTimeout(() => {
        if (typeof showBubbleNotification === 'function') showBubbleNotification(window.notEn ? ru : en, 12000, 'error');
    }, 0);
    let accountLeft = false;

    const signedInUser = typeof auth !== 'undefined' && auth ? auth.currentUser : null;
    if (signedInUser) {
        try {
            await reauthForDeletion(signedInUser);
        } catch (e) {
            console.error('Delete: re-authentication failed or cancelled:', e);
            if (e && e.code === 'auth/popup-blocked') say('Удаление отменено: браузер заблокировал окно входа. Разрешите всплывающие окна для сайта и повторите.',
                'Deletion cancelled: the browser blocked the sign-in window. Allow pop-ups for this site and try again.');
            else say('Удаление отменено: нужно подтвердить вход тем же аккаунтом.', 'Deletion cancelled: please confirm sign-in with the same account.');
            throw e;
        }
    }

    // Detach listeners first, as syncLogout does: deleting our own session doc fires unsubMySession
    // -> triggerSelfDestruct (signOut + localStorage.clear), and the history/favorites listeners
    // would drop every local entry the cloud deletion removes. Local data must stay.
    detachCloudListeners();
    const sessionKeys = {};
    ['syncPhraseId', 'syncPhraseRaw', 'dg_session_id', 'dg_cloud_session'].forEach(k => { sessionKeys[k] = localStorage.getItem(k); localStorage.removeItem(k); });

    if (uid && currentDb) {
        try {
            // Меняем текст кнопки, так как физическое удаление может занять 1-2 секунды
            const btnDelete = document.getElementById('lbl-delete');
            if (btnDelete) btnDelete.textContent = window.notEn ? "Стираем базу..." : "Wiping data...";

            // Функция физического пакетного удаления коллекции (у Firestore лимит 500 за раз)
            const deleteCollection = async (colName) => {
                const ref = currentDb.collection("users").doc(uid).collection(colName);
                const snap = await ref.get();
                if (snap.empty) return;
                
                let batch = currentDb.batch();
                let count = 0;
                for (const doc of snap.docs) {
                    batch.delete(doc.ref);
                    count++;
                    if (count === 500) {
                        await batch.commit();
                        batch = currentDb.batch();
                        count = 0;
                    }
                }
                if (count > 0) await batch.commit();
            };

            // 1. Уничтожаем все вложенные коллекции истории, избранного, прогресса и сессий
            await Promise.all([
                deleteCollection("history"),
                deleteCollection("favorites"),
                deleteCollection("progress"),
                deleteCollection("sessions"),
                // Reading subscriptions are synced too: "Delete account & cloud data" left them in
                // Firestore (found by the owner, 2026-09-30). Every subcollection of users/{uid} goes.
                deleteCollection("subscriptions")
            ]);

            // 2. Уничтожаем сам корневой документ (с настройками)
            await currentDb.collection("users").doc(uid).delete();

            // 3. Если это Google-аккаунт, удаляем и его
            const user = typeof auth !== 'undefined' && auth ? auth.currentUser : null;
            if (user) {
                try {
                    await user.delete();
                } catch (e) {
                    // Firebase deletes an account only after a recent sign-in. The Android app has no way to confirm an
                    // Apple sign-in again before deleting, so an old sign-in left the account (and its e-mail) in place
                    // while the data went - silently. Say so: a fresh sign-in and Delete again remove it.
                    if (!e || e.code !== 'auth/requires-recent-login') throw e;
                    accountLeft = true;
                }
            }

        } catch (error) { 
            console.error("Delete Error:", error); 
            // Something is still in the cloud: stay signed in and say so, or it looks deleted when it is not
            for (const k in sessionKeys) if (sessionKeys[k] !== null) localStorage.setItem(k, sessionKeys[k]);
            window.setupCloudListeners(uid);
            say('Удалить не удалось, часть данных осталась в облаке. Проверьте сеть и повторите.',
                'Deletion failed, some data is still in the cloud. Check the connection and try again.');
            throw error;
        }
    }
    
    // --- ЛОКАЛЬНАЯ ОЧИСТКА И ВЫХОД ---
    if (typeof auth !== 'undefined' && auth && auth.currentUser) await auth.signOut();
    
    const keysToRemove = ['syncPhraseId', 'syncPhraseRaw', 'lastSyncTime', 'dg_cloud_session', 'dg_cloudProgress', 'dg_session_id', 'dg_uploadLocal'];
    keysToRemove.forEach(k => localStorage.removeItem(k));
    
    if (typeof renderLoginPageUI === 'function') renderLoginPageUI(null, null);
    if (typeof updateGlobalSyncButtons === 'function') updateGlobalSyncButtons(null, null);
    if (accountLeft) say('Данные удалены. Чтобы удалить и сам аккаунт, войдите снова тем же способом и сразу нажмите «Удалить» ещё раз.',
        'Your data is deleted. To delete the account itself, sign in again the same way and press Delete once more.');
};

// Renders via window.FontAwesome.icon() (same convention as faSvg()/faSpec() in home.js) instead
// of a raw fa-solid <i> tag — the local FontAwesome bundle (build-icons.js) is a JS icon-lookup
// shim, not the full CSS+webfont/DOM-auto-replace library, so a bare class wouldn't render
// anything against it. Falls back to the plain tag if FontAwesome isn't loaded.
function faIcon(name) {
    var made = window.FontAwesome && window.FontAwesome.icon({ prefix: 'fas', iconName: name });
    return (made && made.html && made.html[0]) || ('<i class="fa-solid fa-' + name + '"></i>');
}

window.updateGlobalSyncButtons = function(user, phraseId) {

    const promoBtn = document.getElementById('global-btn-login-promo');
    const syncBtn = document.getElementById('global-btn-sync-now');

    if (promoBtn && syncBtn) {
        promoBtn.innerHTML = faIcon('cloud') + (window.notEn ? ' Включить облако' : ' Enable Sync');
        syncBtn.innerHTML = faIcon('rotate') + (window.notEn ? ' Синхронизировать' : ' Sync Data');
        promoBtn.style.display = (user || phraseId) ? 'none' : 'inline-block';
        syncBtn.style.display = (user || phraseId) ? 'inline-block' : 'none';
    }
};

// ==========================================
// БЕЗОПАСНЫЙ НАБЛЮДАТЕЛЬ ЗА НАСТРОЙКАМИ (ОТЛОЖЕННЫЙ ЗАПУСК)
// ==========================================
window.dg_settingsChanged = false; 
window.dg_ignoreNextStorageEvent = false;
window.dg_deletedKeys = new Set(); // Очередь ключей на удаление из облака
window.dg_pendingSettingsUpdates = {}; // Очередь атомарных изменений (дифф)
// Keys that never go to the cloud (and are not taken from it). The Uposatha calendar's place, time zone and hemisphere
// stay on this device (owner, 2026-09-30); a prefix match, and the names the shipped apps read are unchanged.
const DG_SYNC_IGNORE = ['DataTables_', 'localSearchHistory', 'lastSyncTime', 'syncPhrase', 'dg_', 'firebase_', 'firestore_', 'dgUposathaLoc', 'dgUposathaTz', 'dgUposathaHemisphere',
    // a personal API key is a secret, not a preference: it stays on the device it was typed on (owner 2026-10-31)
    'tts_google_key',
    // where the reader is on this device (smoothScroll.js keepLastPlace): from the cloud another device's place came instead
    'dgLastRoute', 'dgLastText',
    // the home page's own tiles stay on this device (owner, home.js USER_STARS_KEY): order, emoji, overrides, stars
    'dgTileOrder', 'dgCustomTiles', 'dgTileOverrides', 'dgUserStars'];
let isObserverInitialized = false;

window.initSettingsObserver = function() {
    if (isObserverInitialized) return;
    isObserverInitialized = true;

    // Wrap Storage.prototype, not localStorage's own props: an own prop shadowed megareader.js's later
    // prototype wrappers (viewMode -> viewModeMulti, shared-view overrides) in Chromium, and in
    // Firefox the assignment just stored a "setItem" key, so the observer never ran.
    const S = Storage.prototype;
    const originalSetItem = S.setItem;
    const originalRemoveItem = S.removeItem;
    const originalClear = S.clear;
    
    const ignoreList = DG_SYNC_IGNORE;

    S.setItem = function(key, value) {
        if (this !== localStorage) return originalSetItem.apply(this, arguments);
        // Если данные пришли из облака (стоит флаг), просто пишем и снимаем флаг
        if (window.dg_ignoreNextStorageEvent) {
            originalSetItem.apply(this, arguments);
            window.dg_ignoreNextStorageEvent = false; 
            return;
        }

        const isImportant = !ignoreList.some(prefix => key.startsWith(prefix));
        
        if (isImportant && localStorage.getItem(key) !== String(value)) {
            window.dg_settingsChanged = true;
            window.dg_deletedKeys.delete(key);
            
            // 1. АТОМАРНОСТЬ: Собираем только измененные ключи
            window.dg_pendingSettingsUpdates[key] = value; 
            
            // 2. ЗАЩИТА (Мастер): Ставим печать времени. Облако не перезапишет это старьем
            originalSetItem.apply(this, ['dg_localSettingsTimestamp', String(Date.now())]);
        }
        
        originalSetItem.apply(this, arguments);
    };

    S.removeItem = function(key) {
        if (this !== localStorage) return originalRemoveItem.apply(this, arguments);
        const isImportant = !ignoreList.some(prefix => key.startsWith(prefix));
        if (isImportant && localStorage.getItem(key) !== null) {
            window.dg_settingsChanged = true;
            window.dg_deletedKeys.add(key);
            delete window.dg_pendingSettingsUpdates[key]; // a queued value would win over the removal
            originalSetItem.apply(this, ['dg_localSettingsTimestamp', String(Date.now())]);
        }
        originalRemoveItem.apply(this, arguments);
    };

    S.clear = function() {
        if (this !== localStorage) return originalClear.apply(this, arguments);
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            const isImportant = !ignoreList.some(prefix => key.startsWith(prefix));
            if (isImportant) {
                window.dg_deletedKeys.add(key);
            }
        }
        window.dg_pendingSettingsUpdates = {};
        window.dg_settingsChanged = true;
        originalSetItem.apply(this, ['dg_localSettingsTimestamp', String(Date.now())]);
        originalClear.apply(this, arguments);
    };
};


// ==========================================
// PWA INSTALL BANNER LOGIC
// ==========================================
(function initGlobalPwa() {
    let deferPrompt = null;
    let banner = null;
    const pwaBannerShownKey = 'pwaBannerShown';
    const targetVisitForPWApopup = 9;

    function getLanguage() {
        const path = window.location.pathname;
        return (path.startsWith('/ru/') || path.startsWith('/r/')) ? 'ru' : 'en';
    }

    function createPwaBanner() {
        if (document.getElementById('pwa-banner')) return;
        
        const bannerHTML = `
            <div id="pwa-banner" class="pwa-install hidden">
                <img src="/assets/img/icon-192x192.png" alt="App Icon" class="icon">
                <div class="text">
                    <h2 class="pwa-title">Install Dhamma.Gift</h2>
                    <p class="pwa-description">Add to home screen for quick access</p>
                </div>
                <div class="actions">
                    <button id="installBtn" class="pwa-button">Install</button>
                    <button id="closePwaBanner">✕</button>
                </div>
            </div>
        `;
        
        document.body.insertAdjacentHTML('beforeend', bannerHTML);
        
        banner = document.getElementById('pwa-banner');
        
        document.getElementById('installBtn').addEventListener('click', async () => {
            if (deferPrompt) {
                try {
                    deferPrompt.prompt();
                    const { outcome } = await deferPrompt.userChoice;
                    if (outcome === 'accepted') hidePwaBanner();
                } catch (error) {
                    console.error('Ошибка при установке PWA:', error);
                } finally {
                    deferPrompt = null;
                }
            }
        });

        document.getElementById('closePwaBanner').addEventListener('click', hidePwaBanner);
    }

    function hidePwaBanner() {
        if (banner) {
            banner.classList.add('hidden');
            localStorage.setItem(pwaBannerShownKey, 'true');
        }
    }

    function localizePwaBanner() {
        if (!banner) return;
        const texts = {
            ru: {
                title: 'Установить Dhamma.Gift',
                description: 'Добавить на главный экран для быстрого доступа',
                installBtn: 'Установить'
            },
            en: {
                title: 'Install Dhamma.Gift',
                description: 'Add to home screen for quick access',
                installBtn: 'Install'
            }
        };
        
        const currentTexts = texts[getLanguage()] || texts.en;
        banner.querySelector('.pwa-title').textContent = currentTexts.title;
        banner.querySelector('.pwa-description').textContent = currentTexts.description;
        banner.querySelector('.pwa-button').textContent = currentTexts.installBtn;
    }

    // Слушаем событие глобально
    window.addEventListener('beforeinstallprompt', (e) => {
        console.log('beforeinstallprompt event triggered');
        e.preventDefault();
        deferPrompt = e;
        
        const visitCount = parseInt(localStorage.getItem('visitCount') || '0', 10);
        const alreadyShown = localStorage.getItem(pwaBannerShownKey);
        
        // Показываем баннер только если достигнут таргет визитов и баннер не закрывали ранее
        if (visitCount >= targetVisitForPWApopup && !alreadyShown) {
            createPwaBanner();
            localizePwaBanner();
            banner.classList.remove('hidden');
        }
    });
})();

(function checkAndLoadUiHelper() {
    // Проверяем, выполнены ли уже все задачи (подсказки, хайлайты, баннер PWA)
    const hintRead = localStorage.getItem('hintShown_read_mode');
    const hintResult = localStorage.getItem('hintShown_result_mode');
    const hlMain = localStorage.getItem('highlighted_main');
    const hlRead = localStorage.getItem('highlighted_read');
    const hlResult = localStorage.getItem('highlighted_result');
    const pwaShown = localStorage.getItem('PWAinstallMessage');

    const allTasksDone = hintRead && hintResult && hlMain && hlRead && hlResult && pwaShown;

    // Грузим скрипт, если остались непоказанные подсказки.
    // Проверку visitGlobal <= 13 отсюда убрали, так как uihelp.js сам 
    // проверяет нужные счетчики внутри себя перед показом элементов.
    if (!allTasksDone) {
        const script = document.createElement('script');
        script.src = '/assets/js/uihelp.js';
        script.defer = true;
        document.head.appendChild(script);
    }
})();


// === Умная и легкая подсветка элементов по хешу ===
// OVERRIDE: легаси-версия подсвечивала только МНОЖЕСТВЕННЫЕ хеши (#id1,id2) — ранний выход по
// "нет запятой" нарочно пропускал обычные одиночные якоря (#contacts и т.п.). Просьба владельца:
// обычные якоря на dg-node тоже должны подсвечиваться так же, как многосоставные на проде —
// убрана проверка на запятую, механизм (поллинг + dg-temp-blink) тот же самый, просто теперь
// срабатывает и на hash без запятой.
function applyHashHighlights() {
    const hash = window.location.hash;

    // РАННИЙ ВЫХОД: только если хеша нет вовсе.
    if (!hash || hash.length < 2) return;
    // Not in the Uposatha app: its tabs live in the hash, so every pull to refresh blinked a frame round the whole tab
    // (owner 2026-11-05, Trello MsjErndH); the site's long page keeps the highlight of the section a link leads to.
    const C = window.Capacitor;
    if (C && C.isNativePlatform && C.isNativePlatform() && document.querySelector('link[href*="uposatha-calendar.css"]')) return;

    const ids = hash.substring(1).split(',');

    ids.forEach(id => {
        let attempts = 0;
        // Легкий поллинг на случай, если элемент рендерится с задержкой (веб-компоненты)
        const timer = setInterval(() => {
            const el = document.getElementById(id);
            if (el) {
                // Вешаем CSS-класс с анимацией
                el.classList.add('dg-temp-blink');
                
                // Снимаем класс после завершения анимации (3 цикла по 0.8с = 2.4с)
                setTimeout(() => {
                    el.classList.remove('dg-temp-blink');
                }, 2500);
                
                clearInterval(timer); // Элемент найден, останавливаем поиск
            }
            
            // Если за 4.5 секунды (15 попыток) элемента нет — сдаемся
            if (++attempts > 15) clearInterval(timer);
        }, 300);
    });
}

// Запускаем при загрузке страницы
if (document.readyState === 'loading') {
    document.addEventListener("DOMContentLoaded", applyHashHighlights);
} else {
    applyHashHighlights();
}

// Запускаем при клике по ссылке без перезагрузки страницы
window.addEventListener('hashchange', applyHashHighlights);

// ==========================================
// АВТОМАТИЧЕСКАЯ ЗАГРУЗКА AUTOPALI
// ==========================================
(function autoLoadAutopali() {
    // Проверяем, не подключен ли скрипт уже напрямую в HTML
    if (!document.querySelector('script[src*="autopali.js"]')) {
        const script = document.createElement('script');
        script.src = "/assets/js/autopali.js";
        script.defer = true;
        document.head.appendChild(script);
    }
})();

// Портировано из легаси settings.js (getSlug/get4ntUrl) — этот override был скопирован раньше,
// чем они появились в легаси, поэтому кнопка "Сравнить" в контекстном меню ридера (common.js,
// sm-compare) молча ничего не делала: get4ntUrl была undefined. Копия верна, ничего внутри не
// менялось.
function getSlug(slug = null) {
    if (slug) return slug.trim().toLowerCase();

    return (
        document.querySelector('#paliauto')?.value.trim() ||
        document.querySelector('input[name="q"]')?.value.trim() ||
        new URLSearchParams(location.search).get('q')?.trim() ||
        null
    )?.toLowerCase();
}

function get4ntUrl(slug = null) {
    slug = getSlug(slug);
    if (!slug) return null;

    const basePath = "/4nt";

    // =========================================================
    // 1. ЛОГИКА ДЛЯ ВИНАИ (Vinaya)
    // =========================================================

    // Словарь для преобразования коротких имен в полные имена папок 4nt
    const vinayaFolderMap = {
        // Параджика (Parajika)
        "bu-pj": "pli-tv-bu-vb-pj",
        "bi-pj": "pli-tv-bi-vb-pj",

        // Сангхадисеса (Sanghadisesa)
        "bu-ss": "pli-tv-bu-vb-ss",
        "bi-ss": "pli-tv-bi-vb-ss",

        // Анията (Aniyata)
        "bu-ay": "pli-tv-bu-vb-ay",
        "bi-ay": "pli-tv-bi-vb-ay",

        // Ниссаггия Пачиттия (Nissaggiya Pacittiya)
        "bu-np": "pli-tv-bu-vb-np",
        "bi-np": "pli-tv-bi-vb-np",

        // Пачиттия (Pacittiya)
        "bu-pc": "pli-tv-bu-vb-pc",
        "bi-pc": "pli-tv-bi-vb-pc",
        "bu-vb-pc": "pli-tv-bu-vb-pc", // Оставляем на случай, если уже приходит такой формат
        "bi-vb-pc": "pli-tv-bi-vb-pc",

        // Патидесания (Patidesaniya)
        "bu-pd": "pli-tv-bu-vb-pd",
        "bi-pd": "pli-tv-bi-vb-pd",

        // Секхия (Sekhiya)
        "bu-sk": "pli-tv-bu-vb-sk",
        "bi-sk": "pli-tv-bi-vb-sk",

        // Адхикарана-саматха (Adhikarana-samatha)
        "bu-as": "pli-tv-bu-vb-as",
        "bi-as": "pli-tv-bi-vb-as",
        "bu-vb-as": "pli-tv-bu-vb-as",
        "bi-vb-as": "pli-tv-bi-vb-as",

        // Патимоккха (Patimokkha)
        "bu-pm": "pli-tv-bu-pm",
        "bupm": "pli-tv-bu-pm",
        "bi-pm": "pli-tv-bi-pm",
        "bipm": "pli-tv-bi-pm",

        // Кхандхака и Паривара
        "pvr": "pli-tv-pvr",
        "kd": "pli-tv-kd"
    };

    let vinayaBook = "";
    let anchorBase = slug;

    // Вариант А: Slug уже нормализован вашей функцией parseSlug и начинается с "pli-tv-"
    if (slug.startsWith("pli-tv-")) {
        // 1. Для Patimokkha, Pacittiya, Aniyata/Sekhiya (цифры правила идут после, в якоре)
        const matchVb = slug.match(/^(pli-tv-(?:bu|bi)-(?:vb-)?(?:pc|as|pm))/);
        if (matchVb) {
            vinayaBook = matchVb[1]; // например, "pli-tv-bu-vb-pc"
        } else {
            // 2. Для Khandhaka и Parivara, где цифра может быть частью имени папки (как в примере pli-tv-pvr15)
            const matchKdPvr = slug.match(/^(pli-tv-(?:pvr|kd)\d*)/);
            if (matchKdPvr) {
                vinayaBook = matchKdPvr[1]; // например, "pli-tv-pvr15"
            } else {
                // 3. Запасной вариант: берем все буквы и дефисы до первой цифры
                const matchFallback = slug.match(/^(pli-tv-[a-z-]+)/);
                if (matchFallback) {
                    vinayaBook = matchFallback[1];
                }
            }
        }
    }
    // Вариант Б: Slug короткий (например, "bu-pc34" или "bupm227")
    else {
        for (const [shortKey, fullFolder] of Object.entries(vinayaFolderMap)) {
            if (slug.startsWith(shortKey)) {
                vinayaBook = fullFolder;
                // Заменяем короткое имя на полное для формирования корректного якоря
                // Например: "bu-pc34" -> "pli-tv-bu-vb-pc34"
                anchorBase = slug.replace(shortKey, fullFolder);
                break;
            }
        }
    }

    // Если мы успешно распознали Винаю, формируем специальный URL и сразу возвращаем его
    if (vinayaBook) {
        return `${basePath}/vin/tv/${vinayaBook}/index.html#${anchorBase}`;
    }

    // =========================================================
    // 2. СУЩЕСТВУЮЩАЯ ЛОГИКА ДЛЯ СУТТ (Nikayas)
    // =========================================================
    const slugParts = slug.match(/^([a-z]+)(\d*)/);
    if (!slugParts) return null;

    const book = slugParts[1];
    const firstNum = slugParts[2];

    if (book === "dn" || book === "mn") {
//        return `${basePath}/${book}/#${slug}`;
          return `${basePath}/${book}/${slug}`;

    }

    if (book === "sn" || book === "an") {
        return `${basePath}/${book}/${book}${firstNum}/#${slug}`;
    }

    if (["ud", "iti", "snp", "dhp", "thig", "thag", "kp"].includes(book)) {
        return `${basePath}/kn/${book}/#${slug}`;
    }

    return null;
}

// TODO.md ридер п.3: кнопка PDF-экспорта (#pdf-btn, футер) была в легаси (assets/js/settings.js),
// но отсутствовала в dg-node — портирован обработчик почти дословно. Единственная реальная
// адаптация: легаси искал перевод жёстко по .rus-lang (легаси трёхбуквенный класс, один язык
// перевода на страницу) — megareader.js использует короткие ISO-классы (ru-lang/en-lang/...) и
// поддерживает разные языки/режимы (r+r, r+e, e+e), поэтому здесь берём первый НЕ-палийский
// [class*="-lang"] элемент внутри сегмента — какой бы язык ни был выбран в текущем режиме
// ридера, а не хардкодим "русский" (тот же паттерн уже применялся для voice.js в этой сессии).
// The footer export icon (#pdf-btn) now opens a small PDF/MD menu instead of exporting straight
// to PDF (owner wanted a format choice). The PDF path below is unchanged - it just triggers from
// the menu's #reader-export-pdf item now; the MD path is a separate handler further down.
function dgCloseReaderExportMenu() {
    var m = document.getElementById('reader-export-menu');
    if (m) m.hidden = true;
}
document.addEventListener('click', function (e) {
    var menu = document.getElementById('reader-export-menu');
    if (!menu) return;
    if (e.target.closest('#pdf-btn')) { e.preventDefault(); menu.hidden = !menu.hidden; return; }
    // Any click that is not on the open menu itself closes it (an export item closes it too, in
    // its own handler, before running).
    if (!e.target.closest('#reader-export-menu')) menu.hidden = true;
});

document.addEventListener('click', function (e) {
    var btn = e.target.closest('#reader-export-pdf');
    if (!btn) return;
    dgCloseReaderExportMenu();

    function doExport() {
        var suttaArea = document.getElementById('sutta');
        if (!suttaArea) return;

        var title = document.title || 'Sutta';
        var isColumns = suttaArea.classList.contains('column-view');

        // Ссылки из верхней панели — на десктопе megareader.js физически переносит каждую
        // ссылку из #top-links-container в #reader-toolbar (одна строка с иконками вместо
        // отдельной, см. комментарий в megareader.js buildSutta()), сам контейнер остаётся
        // пустым/display:none. '#top-links-container a' ловит мобильный случай (ссылки на
        // месте), '#reader-toolbar .sc-ext-link' — десктопный (перенесённые). Не просто
        // '.sc-ext-link' по всему документу: тот же класс есть и у копии внизу текста
        // (#bottom-links-container, та же generateThirdPartyLinks()) — задвоило бы список.
        var linkItems = [];
        document.querySelectorAll('#top-links-container a, #reader-toolbar .sc-ext-link').forEach(function (a) {
            var txt = (a.textContent || '').trim();
            if (!txt) return;
            linkItems.push({ text: txt + '  ', link: a.href, color: '#0d6efd', decoration: 'underline' });
        });

        // Byline переводчика из первого #trn
        var bylineParts = [];
        var bylineEl = suttaArea.querySelector('#trn');
        if (bylineEl) {
            var bPali = dgFirstShown(bylineEl, '.pli-lang');
            var bTrans = dgFirstShown(bylineEl, '[class*="-lang"]:not(.pli-lang)');
            if (bPali && bPali.textContent.trim()) bylineParts.push({ text: bPali.textContent.trim() + '   ', color: '#000' });
            if (bTrans && bTrans.textContent.trim()) bylineParts.push({ text: bTrans.textContent.trim(), color: '#666' });
        }

        var content = [];
        content.push({ text: title, style: 'title' });
        if (linkItems.length) content.push({ text: linkItems, margin: [0, 4, 0, 6] });
        if (bylineParts.length) content.push({ text: bylineParts, style: 'byline' });

        // Хелпер: клонировать элемент, убрать .copyLink, вернуть чистый текст
        function cleanText(el) {
            if (!el) return '';
            if (!dgShown(el)) return '';
        var clone = dgShownClone(el);
            clone.querySelectorAll('.copyLink, a.copyLink-start').forEach(function (a) { a.remove(); });
            return clone.textContent.replace(/\s+/g, ' ').trim();
        }

        // Обходим все span[id] в DOM-порядке — querySelectorAll гарантирует порядок документа
        suttaArea.querySelectorAll('span[id]').forEach(function (node) {
            // Пропускаем служебные контейнеры
            if (node.closest('#trn, #top-links-container, #bottom-links-container')) return;
            var transElAny = dgFirstShown(node, '[class*="-lang"]:not(.pli-lang)');
            if (!dgFirstShown(node, '.pli-lang') && !transElAny) return;

            // Контекст заголовка: span[id] может лежать внутри h1/h2/h3
            var headingEl = node.closest('h1, h2, h3');

            var paliEl = dgFirstShown(node, '.pli-lang');
            var transEl = transElAny;

            // Чистый пали + вариант (вытаскиваем .variant перед cleanText)
            var pali = '', variant = '';
            if (paliEl) {
                var paliClone = dgShownClone(paliEl);
                paliClone.querySelectorAll('.copyLink, a.copyLink-start').forEach(function (a) { a.remove(); });
                var varEl = paliClone.querySelector('.variant');
                if (varEl) {
                    variant = varEl.textContent.replace(/\s+/g, ' ').trim();
                    varEl.remove();
                }
                pali = dgPaliText(paliClone, '\n');
            }
            var trans = cleanText(transEl);
            if (!pali && !trans) return;

            if (headingEl) {
                // Сегмент внутри заголовка — выводим как заголовок
                var hTag = headingEl.tagName; // H1, H2, H3
                var hStyle = hTag === 'H1' ? 'h1' : (hTag === 'H2' ? 'h2' : 'h3');
                var hParts = [];
                if (pali) hParts.push({ text: pali + (trans ? '\n' : ''), color: '#000000' });
                if (trans) hParts.push({ text: trans, color: '#555555' });
                content.push({ text: hParts, style: hStyle });

            } else if (isColumns) {
                var paliStack = [{ text: pali, color: '#000000' }];
                if (variant) paliStack.push({ text: '↕ ' + variant, fontSize: 8, color: '#999999', italics: true });
                content.push({
                    columns: [
                        { stack: paliStack, width: '50%' },
                        { text: trans, width: '50%', color: '#444444' }
                    ],
                    margin: [0, 1, 0, 1],
                    fontSize: 10
                });

            } else {
                var parts = [];
                if (pali) parts.push({ text: pali + '\n', color: '#000000' });
                if (variant) parts.push({ text: '↕ ' + variant + '\n', fontSize: 8, color: '#999999', italics: true });
                if (trans) parts.push({ text: trans, color: '#555555' });
                content.push({ text: parts, margin: [0, 2, 0, 4] });
            }
        });

        pdfMake.fonts = {
            NotoSans: {
                normal: 'NotoSans-Regular.ttf',
                bold: 'NotoSans-Bold.ttf',
                italics: 'NotoSans-Italic.ttf',
                bolditalics: 'NotoSans-BoldItalic.ttf'
            }
        };

        pdfMake.createPdf({
            content: content,
            defaultStyle: { font: 'NotoSans', fontSize: 11, lineHeight: 1.4 },
            styles: {
                title:  { fontSize: 16, bold: true, margin: [0, 0, 0, 6] },
                byline: { fontSize: 9, color: '#888888', margin: [0, 0, 0, 12] },
                h1:     { fontSize: 14, bold: true, margin: [0, 12, 0, 4] },
                h2:     { fontSize: 12, bold: true, margin: [0, 8, 0, 3] },
                h3:     { fontSize: 11, bold: true, margin: [0, 6, 0, 2] }
            },
            pageOrientation: isColumns ? 'landscape' : 'portrait',
            pageMargins: [50, 60, 50, 60]
        }).download(title + '.pdf');
    }

    function loadScript(url, cb) {
        var s = document.createElement('script');
        s.src = url;
        s.onload = cb;
        document.head.appendChild(s);
    }

    if (typeof pdfMake === 'undefined') {
        loadScript('/assets/js/pdfmake.min.js', function () {
            loadScript('/assets/js/vfs_fonts.js', doExport);
        });
    } else {
        doExport();
    }
});

// A segment's Pali (a clone, copy markers and variant taken out): several editions (megareader.js .dg-ed-line) one line
// each, named as on screen - "BJT: ..." (owner 2026-11-07, via Ultra: the lines came out glued, "...migadāye.evaṃ me
// sutaṃ..."); one text as it was, its spaces collapsed.
// Only what is on the screen goes out (Copy / TXT / MD / PDF of the reader): a language switched off with the Pāḷi/Рус pill,
// the variants when they are off, the editions' lines not shown - the export took the first Pāḷi and the first translation
// whatever was hidden (owner 2026-11-13: «единственный способ скопировать только пали… удалить весь русский текст»; the
// search results' export has done this since 2026-11-09). The page's own rules decide: computed display/visibility.
function dgShown(el) {
    for (var e = el; e && e.id !== 'sutta' && e !== document.body; e = e.parentElement) {
        var cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    }
    return !!el;
}
function dgFirstShown(node, sel) {
    var all = node.querySelectorAll(sel);
    for (var i = 0; i < all.length; i++) if (dgShown(all[i])) return all[i];
    return null;
}
// a copy of el without what the page hides inside it (the live and the copied trees are walked side by side)
function dgShownClone(el) {
    var clone = el.cloneNode(true);
    var live = el.querySelectorAll('*'), copy = clone.querySelectorAll('*'), drop = [];
    for (var i = 0; i < live.length; i++) {
        var cs = getComputedStyle(live[i]);
        if (cs.display === 'none' || cs.visibility === 'hidden') drop.push(copy[i]);
    }
    drop.forEach(function (d) { d.remove(); });
    return clone;
}
function dgPaliText(paliClone, sep) {
    var lines = Array.prototype.slice.call(paliClone.querySelectorAll('.dg-ed-line:not(.is-gap):not(.is-empty)'));
    if (lines.length < 2) return paliClone.textContent.replace(/\s+/g, ' ').trim();
    return lines.map(function (l) {
        var t = l.textContent.replace(/\s+/g, ' ').trim();
        return t && (l.dataset.tag ? l.dataset.tag + ': ' : '') + t;
    }).filter(Boolean).join(sep);
}

// Markdown export of the open sutta - same DOM walk as the PDF above (span[id] in document order,
// Pali + the first non-Pali translation of the current reader mode), emitted as Markdown so it
// pastes into notes/docs. No external library needed. Headings become ##/###/####, segments plain
// paragraphs, a Pali variant a blockquote line.
// The open sutta as text, one walk for both the MD file and "Copy" (owner 2026-11-04, Trello Ktu1n0Dr: copy the sutta
// from the reader's export menu, Copy / TXT / MD / PDF in the order the search results' Export has). plain=false: Markdown
// (headings ##/###/####, a Pali variant as a blockquote, links as [text](url)); plain=true: the same lines without any
// markup, the text's address at the end - what pastes into a message or a note.
function dgSuttaText(plain) {
    var suttaArea = document.getElementById('sutta');
    if (!suttaArea) return null;

    function cleanText(el) {
        if (!el) return '';
        if (!dgShown(el)) return '';
        var clone = dgShownClone(el);
        clone.querySelectorAll('.copyLink, a.copyLink-start').forEach(function (a) { a.remove(); });
        return clone.textContent.replace(/\s+/g, ' ').trim();
    }

    var title = document.title || 'Sutta';
    var md = [(plain ? '' : '# ') + title, ''];

    if (!plain) {
        var links = [];
        document.querySelectorAll('#top-links-container a, #reader-toolbar .sc-ext-link').forEach(function (a) {
            var txt = (a.textContent || '').trim();
            // Skip script-only buttons (e.g. Voice, href="javascript:void(0)") - a dead link in a
            // Markdown file is just noise.
            if (txt && !/^javascript:/i.test(a.getAttribute('href') || '')) links.push('[' + txt + '](' + a.href + ')');
        });
        if (links.length) { md.push(links.join(' · ')); md.push(''); }
    }

    var bylineEl = suttaArea.querySelector('#trn');
    if (bylineEl) {
        var byline = [cleanText(bylineEl.querySelector('.pli-lang')),
                      cleanText(dgFirstShown(bylineEl, '[class*="-lang"]:not(.pli-lang)'))]
                     .filter(Boolean).join(' — ');
        if (byline) { md.push(plain ? byline : '*' + byline + '*'); md.push(''); }
    }

    // Column view (#sutta.column-view, switchView.js): the text goes out as two parts, the whole Pali first and then the
    // whole translation, not line by line - the two modes give two kinds of file (owner 2026-11-04). PDF keeps the
    // columns themselves (its own handler above).
    var columns = suttaArea.classList.contains('column-view');
    var trPart = [];

    suttaArea.querySelectorAll('span[id]').forEach(function (node) {
        if (node.closest('#trn, #top-links-container, #bottom-links-container')) return;
        var paliEl = dgFirstShown(node, '.pli-lang');
        var transEl = dgFirstShown(node, '[class*="-lang"]:not(.pli-lang)');
        if (!paliEl && !transEl) return;

        var pali = '', variant = '';
        if (paliEl) {
            var paliClone = dgShownClone(paliEl);
            paliClone.querySelectorAll('.copyLink, a.copyLink-start').forEach(function (a) { a.remove(); });
            var varEl = paliClone.querySelector('.variant');
            if (varEl) { variant = varEl.textContent.replace(/\s+/g, ' ').trim(); varEl.remove(); }
            pali = dgPaliText(paliClone, plain ? '\n' : '  \n');   // Markdown: a line break, not a new paragraph
        }
        var trans = cleanText(transEl);
        if (!pali && !trans) return;

        var headingEl = node.closest('h1, h2, h3');
        if (columns) {
            var h = !headingEl ? '' : plain ? '' : (headingEl.tagName === 'H1' ? '## ' : (headingEl.tagName === 'H2' ? '### ' : '#### '));
            if (pali) { md.push(h + pali); if (variant && !plain && !headingEl) md.push('> ↕ ' + variant); md.push(''); }
            if (trans) { trPart.push(h + trans); trPart.push(''); }
        } else if (headingEl) {
            var hashes = plain ? '' : (headingEl.tagName === 'H1' ? '## ' : (headingEl.tagName === 'H2' ? '### ' : '#### '));
            md.push(hashes + [pali, trans].filter(Boolean).join(' — '));
            md.push('');
        } else {
            if (pali) md.push(pali);
            if (variant && !plain) md.push('> ↕ ' + variant);
            if (trans) md.push(trans);
            md.push('');
        }
    });

    if (trPart.length) md.push(plain ? '— — —' : '---', '', ...trPart);

    if (plain) md.push(location.href.replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, 'https://dhamma.gift'));
    return { title: title, text: md.join('\n') };
}

// Markdown export of the open sutta - same DOM walk as the PDF above (span[id] in document order,
// Pali + the first non-Pali translation of the current reader mode), emitted as Markdown so it
// pastes into notes/docs. No external library needed.
// MD and TXT: the same text as a file - TXT is exactly what "Copy" puts on the clipboard (owner 2026-11-04).
document.addEventListener('click', function (e) {
    var btn = e.target.closest('#reader-export-md, #reader-export-txt');
    if (!btn) return;
    var md = btn.id === 'reader-export-md';
    dgCloseReaderExportMenu();
    var out = dgSuttaText(!md);
    if (!out) return;

    var filename = out.title.replace(/[^a-zA-Z0-9_¡-￿\.,\-_ !\(\)]/g, '');
    var blob = new Blob([out.text], { type: (md ? 'text/markdown' : 'text/plain') + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename + (md ? '.md' : '.txt');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
});

// The one way of copying on the site: the clipboard, or the old way where it is missing (http, an old WebView) or refused
// (the Android app's WebView: "Write permission denied"), and the page says what really happened. Seven copies of this
// stood in six files; two said «copied» whatever came of it, one said nothing (2026-12-25). Resolves with true or false.
window.dgCopy = function (text, said) {
    var old = function () {
        var ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
        document.body.appendChild(ta); ta.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { /* not allowed */ }
        ta.remove();
        return ok;
    };
    return (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { return true; }, old).then(function (ok) {
        if (said && window.showBubbleNotification) {
            if (ok) window.showBubbleNotification(said);
            else window.showBubbleNotification(window.dgUiRu() ? 'Не удалось скопировать' : 'Could not copy', 2500, 'error');
        }
        return ok;
    });
};

// "Copy": the whole sutta as plain text to the clipboard (Pali and translation line by line, the address at the end).
document.addEventListener('click', function (e) {
    var btn = e.target.closest('#reader-export-copy');
    if (!btn) return;
    e.preventDefault();
    dgCloseReaderExportMenu();
    var out = dgSuttaText(true);
    if (!out) return;
    window.dgCopy(out.text, window.dgUiRu() ? 'Текст скопирован' : 'Text copied');
});
