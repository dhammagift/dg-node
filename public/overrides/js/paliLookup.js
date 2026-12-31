const isMobileLike = (
            (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)) ||
                        (window.innerWidth <= 768)
        );
// The Android app's pages are https://localhost too, but it is not a dev machine: its dictionary links open
// the dictionary site, as online (owner) — the DPD app or DictTango may not be installed at all.
const isNativeApp = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
// Page zoom (size setting, 110% base on phones/app): clientX/innerHeight/rects are screen px, style
// px get zoomed again — divide measured values by this before writing them into a style (dg-apps#40).
const pz = () => (window.dgZoom ? window.dgZoom() : 1);
const isLocalhost = !isNativeApp && (window.location.href.includes('localhost') || window.location.href.includes('127.0.0.1'));


const currentHost = window.location.origin; 

function getEffectiveTheme() {
  if (localStorage.theme === 'light' || localStorage.theme === 'dark') {
    return localStorage.theme;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function resolveDictConfig(dict) {
    const theme = getEffectiveTheme();
    let dictUrl;
    let externalDict = false;
    let inNewWindow = false;

    if (dict.includes("dpd")) {
        dictUrl = "https://dict.dhamma.gift";
        if (dict.includes("ru")) {
            dictUrl += "/ru";
        }
        if (dict.includes("full")) {
            dictUrl += `/?silent&theme=${theme}&q=`;
        } else if (dict.includes("compact")) {
            dictUrl += "/gd?search=";
        }
    } else if (dict === "dictapp") {
        externalDict = true;
        dictUrl = "dpd://word/";
    } else if (dict === "dicttango") {
        externalDict = true;
        dictUrl = "dttp://app.dicttango/WordLookup?word=";
    } else if (dict === "goldenpc") {
        externalDict = true;
        dictUrl = "goldendict://";
    } else if (dict === "mdict") {
        externalDict = true;
        dictUrl = "mdict://mdict.cn/search?text=";
    } else if (dict === "newwindow" || dict === "newwindowru") {
        dictUrl = `https://dict.dhamma.gift/${window.isRu ? "ru/" : ""}?silent&theme=${theme}&q=`;
    } else if (dict === "standaloneru") {
        dictUrl = "standaloneru";
    } else if (dict === "standalone") {
        dictUrl = "standalone";
    } else if (dict === "machinetranslation") {
        inNewWindow = true;
        dictUrl = "https://dharmamitra.org/translate?input_sentence=";
    } else {
        dictUrl = "searchonly";
    }

    return { dictUrl, externalDict, inNewWindow };
}

const newWindowWidth = 500;
const newWindowHeight = 500;

const screenWidth = window.screen.availWidth;
const screenHeight = window.screen.availHeight;

const newWindowleft = screenWidth - newWindowWidth - 30; 
const newWindowTop = screenHeight - newWindowHeight - 50; 

const popupFeatures = `width=${newWindowWidth},height=${newWindowHeight},left=${newWindowleft},top=${newWindowTop},scrollbars=yes,resizable=yes`;

let dictionaryWindow = null;

function openDictionaryWindow(url) {
if (isLocalhost && externalDict === true) {
    window.location.href = url;
    return;
}
  dictionaryWindow = window.open(url, 'dictionaryPopup', popupFeatures);

  if (dictionaryWindow) {
    dictionaryWindow.focus();
  }
}

if (typeof initCopyNotification === 'undefined') {
    function initCopyNotification() {
        if (!document.getElementById('bubbleNotification')) {
            const bubble = document.createElement('div');
            bubble.id = 'bubbleNotification';
            bubble.className = 'bubble-notification';
            document.body.appendChild(bubble);
        }
    }
        initCopyNotification();
}

if (typeof showBubbleNotification === 'undefined') {
     function showBubbleNotification(text) {
        const bubble = document.getElementById('bubbleNotification');
        if (!bubble) return;

        bubble.textContent = text;
        bubble.classList.add('show');
        bubble.style.opacity = '1';

        setTimeout(() => {
            bubble.style.opacity = '0';
        }, 2000);
    }
}

const siteLanguage = localStorage.getItem('siteLanguage');
let savedDict = localStorage.getItem('selectedDict');

// СЛУШАТЕЛЬ СМЕНЫ ЯЗЫКА 
// СЛУШАТЕЛЬ СМЕНЫ ЯЗЫКА ИЗ IFRAME
window.addEventListener('message', function(event) {
    if (event.origin !== 'https://dict.dhamma.gift') return;

    if (event.data && event.data.action === 'dg_language_changed') {
        const newLang = event.data.lang; 
        
        // ВАЖНО: Обновляем язык на лету
        window.isRu = (newLang === 'ru');
        localStorage.setItem('siteLanguage', newLang);

        let currentSavedDict = localStorage.getItem('selectedDict') || "standalone";
        let newDict = currentSavedDict;

        if (newLang === 'ru') {
            if (currentSavedDict === 'standalone') newDict = 'standaloneru';
            else if (currentSavedDict === 'newwindow') newDict = 'newwindowru';
        } else if (newLang === 'en') {
            if (currentSavedDict === 'standaloneru') newDict = 'standalone';
            else if (currentSavedDict === 'newwindowru') newDict = 'newwindow';
        }
        
        // Вызываем функцию всегда, чтобы сбросить кэш и применить новые URL
        applyDictConfig(newDict);
    }
});


function getSelectedText() {
    const selection = window.getSelection();
    return selection ? selection.toString().trim() : '';
}

function isSelectionWithinElement(element) {
    const selection = window.getSelection();
    if (!selection.rangeCount) return false;

    const range = selection.getRangeAt(0);
    return element.contains(range.commonAncestorContainer);
}

function savePopupState() {
    if (!popupElements) return;
    const mode = (savedDict === "standalone" || savedDict === "standaloneru") ? "standalone" : "iframe";
    localStorage.setItem(`popupWidth_${mode}`, popupElements.popup.style.width);
    localStorage.setItem(`popupHeight_${mode}`, popupElements.popup.style.height);
    localStorage.setItem(`popupTop_${mode}`, popupElements.popup.style.top);
    localStorage.setItem(`popupLeft_${mode}`, popupElements.popup.style.left);
}

// No dictionary chosen by the reader: the built-in DPD in the interface language, and it follows a language switch
// (handleWordLookup). It used to be decided once, from an old /ru/ path - the site says ?lang=ru or the burger's EN/RU now,
// so a Russian page opened the English dictionary and a switch never reached it (owner 2026-11-05).
function autoDictForLanguage() {
    let ui = (window.DHAMMA_I18N && window.DHAMMA_I18N.language) || '';
    try { ui = ui || localStorage.getItem('dhammaLanguage') || ''; } catch (e) {}
    return (ui === 'ru' || /^\/(ru|r|ml)\//.test(window.location.pathname)) ? "standaloneru" : "standalone";
}
if (savedDict) {
    savedDict = savedDict.toLowerCase();
} else if (autoDictForLanguage() === "standaloneru") {
    savedDict = "standaloneru";
} else {
    savedDict = "standalone";
}

const userSelectedDict = localStorage.getItem('selectedDict');

if (window.location.search.includes('script=devanagari') || window.location.pathname.includes('/d/')) {
    if (!userSelectedDict) {
        savedDict = "dpdfull";
    }
}

function createDictSearchUrl(word) {
    if (isLocalhost || (!navigator.onLine && !isNativeApp)) {
        const isAndroid = /Android/i.test(navigator.userAgent);
        return isAndroid
            ? `dttp://app.dicttango/WordLookup?word=${encodeURIComponent(word)}`
            : `goldendict://${encodeURIComponent(word)}`;
    }
     const theme = getEffectiveTheme();   
     return `https://dict.dhamma.gift/${savedDict.includes("ru") ? "ru/" : ""}?silent&theme=${theme}&q=${encodeURIComponent(word)}`;
}

let dhammaGift;
let dgParams;
let dictUrl;

let externalDict = false;
let inNewWindow = false;

function applyDictConfig(newDict, opts) {
    savedDict = newDict;
    if (!(opts && opts.auto)) localStorage.setItem('selectedDict', newDict);   // auto: the language's default, not a choice

    // Удаляем скрипт противоположного языка при переключении standalone-режима
    if (savedDict === "standalone") {
        const urlToRemove = '/assets/js/standalone-dpd/ru/dpd_ebts.js';
        const el = document.querySelector(`script[src="${urlToRemove}"], script[data-src="${urlToRemove}"]`);
        if (el) el.remove();
        if (typeof scriptCache !== 'undefined') scriptCache.delete(urlToRemove);
    } else if (savedDict === "standaloneru") {
        const urlToRemove = '/assets/js/standalone-dpd/dpd_ebts.js';
        const el = document.querySelector(`script[src="${urlToRemove}"], script[data-src="${urlToRemove}"]`);
        if (el) el.remove();
        if (typeof scriptCache !== 'undefined') scriptCache.delete(urlToRemove);
    }
    dbLoadPromise = null;

    ({ dictUrl, externalDict, inNewWindow } = resolveDictConfig(savedDict));
}


dhammaGift = '';

if (window.location.href.includes('/r/') || window.location.href.includes('/ru/') || window.location.href.includes('/ml/') || (localStorage.siteLanguage && localStorage.siteLanguage === 'ru')) {
   dhammaGift += '/ru';
}
dhammaGift += '/?q=';

dgParams = '';   // ?p=-kn was the legacy site's pitaka filter; dg-node never reads it

({ dictUrl, externalDict, inNewWindow } = resolveDictConfig(savedDict));

const scriptCache = new Map();
const requestIdleCallback = window.requestIdleCallback ||
    function(cb) { return setTimeout(() => { cb({ didTimeout: false }); }, 0); };

// Функция-обещание загрузки стилей
// The popup's article is a fresh srcdoc document every time, and its <link> to paliLookup.css was fetched again for each
// word: the file is served "revalidate every time" (no ?v=), so every lookup waited a round trip to the server before
// it drew anything - the PHP site had it from the browser cache (owner 2026-11-05, Trello yGVTuM6f: «при повторных
// открывается медленно»). The text is read once and written into the document itself; the <link> stays the fallback.
let dictCssText = null;
function dictCssTag() {
    return dictCssText !== null ? `<style>${dictCssText}</style>` : '<link rel="stylesheet" href="/assets/css/paliLookup.css">';
}
function loadDictCSS() {
    if (dictCssText === null) fetch('/assets/css/paliLookup.css').then(r => r.ok ? r.text() : null).then(t => { if (t) dictCssText = t; }).catch(() => {});
    return new Promise((resolve) => {
        if (document.getElementById('palilookup-css-lazy')) {
            resolve();
            return;
        }
        const link = document.createElement('link');
        link.id = 'palilookup-css-lazy';
        link.rel = 'stylesheet';
        link.href = '/assets/css/paliLookup.css';
        link.onload = resolve; // Идем дальше только когда CSS готов!
        link.onerror = resolve; // Если ошибка сети, все равно идем дальше
        document.head.appendChild(link);
    });
}

// Latin + Pali diacritics (IAST/ISO both live in these Unicode blocks) — anything outside it
// means the reader is showing a non-Latin script (Devanagari/Thai/etc, /settings/ ?script=) and
// the clicked word needs a round-trip through Aksharamukha (server, dg-light.js) to become Pali
// IAST before any dictionary lookup can find it. Plain Latin input skips this entirely — owner:
// "для iast лишнюю лейтенси не добавляй".
const PALI_LATIN_RE = /^[\x00-\x7FĀ-ɏḀ-ỿ‐-―‘-‟…]*$/;

async function ensureIastWord(word) {
    if (!word || PALI_LATIN_RE.test(word)) return word;
    try {
        // The script the page shows (same order megareader.js resolves it in), so the server does not
        // have to guess: a short Lao Pali word (ນາປຣໍ) autodetects as modern Lao and comes back wrong.
        const shownScript = new URLSearchParams(location.search).get('script') || localStorage.getItem('selectedScript') || '';
        const from = shownScript && shownScript.toLowerCase() !== 'isopali' ? `&from=${encodeURIComponent(shownScript)}` : '';
        const res = await fetch(`${currentHost}/api/transliterate?text=${encodeURIComponent(word)}${from}`);
        if (!res.ok) return word;
        const data = await res.json();
        return data.text || word;
    } catch (e) {
        return word;
    }
}

let lookupSeq = 0;

async function handleWordLookup(word, event) {
    if (!dictionaryVisible) return;
    const seq = ++lookupSeq;

    // The choice as it is now, not as it was when this script loaded: Settings (a sheet in its own frame) and other tabs write
    // selectedDict without reaching this window, and "Built-in DPD" chosen there kept opening the online dictionary - offline,
    // Android's "Webpage not available" - until the mode was switched here back and forth (owner 2026-11-02)
    const nowDict = (localStorage.getItem('selectedDict') || '').toLowerCase();
    if (nowDict && nowDict !== savedDict) applyDictConfig(nowDict);
    else if (!nowDict && autoDictForLanguage() !== savedDict) applyDictConfig(autoDictForLanguage(), { auto: true });

    if (!word || /^[\d\-.,:; ]+$/.test(word.trim())) return;

    let cleanedWord = cleanWord(word);

    if (!cleanedWord) return;

    cleanedWord = await ensureIastWord(cleanedWord);
    if (seq !== lookupSeq) return;

    await loadDictCSS();
    if (seq !== lookupSeq) return;
    const currentTheme = getEffectiveTheme();
    
    if (savedDict.includes("full")) {
        dictUrl = `https://dict.dhamma.gift/${window.isRu ? "ru/" : ""}?silent&theme=${currentTheme}&q=`;
    } else if (savedDict === "newwindow" || savedDict === "newwindowru") {
        dictUrl = `https://dict.dhamma.gift/${window.isRu ? "ru/" : ""}?silent&theme=${currentTheme}&q=`;
    }

    const { popup, overlay } = getPopup();
    let iframe = popupElements.iframe;

    let translation = "";

    if (dictUrl === "standalone" || dictUrl === "standaloneru" || savedDict === "standalone" || savedDict === "standaloneru") {
        const lang = savedDict === "standaloneru" ? "ru" : "en";
        await lazyLoadStandaloneScripts(lang);
        if (seq !== lookupSeq) return;
    }

    if (dictUrl === "standalone" || dictUrl === "standaloneru") {
        const phraseTranslation = lookupWordInStandaloneDict(cleanedWord);

        if (phraseTranslation.trim() !== "") {
            translation += phraseTranslation;
        }
        else {
            const words = cleanedWord.split(/\s+/)
                                    .map(w => cleanWord(w))
                                    .filter(w => w.length > 0);

            for (const singleWord of words) {
                translation += lookupWordInStandaloneDict(singleWord);
            }
        }
    }
    else if (externalDict) {
        const tempLink = document.createElement('a');
        tempLink.href = 'javascript:void(0)';
        tempLink.onclick = function() {
            window.location.href = `${dictUrl}${encodeURIComponent(cleanedWord)}`;
            return false;
        };
        tempLink.click();
        translation = "";
        popup.style.display = 'none';
        overlay.style.display = 'none';
    } else if (inNewWindow || savedDict === "newwindow" || savedDict === "newwindowru") {
        const url = `${dictUrl}${encodeURIComponent(cleanedWord)}`;
        openDictionaryWindow(url);
        return;
    }
    else {
        const url = `${dictUrl}${encodeURIComponent(cleanedWord)}`;
        iframe = freshDictFrame();
        iframe.src = url;
        popup.style.visibility = '';
    }
    // The online dictionary (dict.dhamma.gift) opens at its own 110% (ddg-ui home.js, the app-like base), and Chromium
    // also carries this page's zoom (dgUiBase: 1.1 phone, 1.2 tablet) into the frame: the base twice, its text ~7% bigger
    // than the reader's around it (owner 2026-11-06, Trello x3KvBWWL). Zoom on the frame element itself takes the extra
    // 110% back; WebKit carries neither (index.html dgInheritedZoom), so there it changes nothing.
    // ponytail: assumes the dictionary's untouched default; a size picked inside the frame is taken back by 10% too.
    iframe.style.zoom = /^https:\/\/dict\.dhamma\.gift\/(ru\/)?\?/.test(dictUrl || '') ? String(1 / 1.1) : '';

    const wordForSearch = cleanedWord.replace(/'ti/, '');
    let dictSearchUrl;

    if (isLocalhost) {
        const isAndroid = /Android/i.test(navigator.userAgent);
        dictSearchUrl = isAndroid
            ? `dttp://app.dicttango/WordLookup?word=${encodeURIComponent(wordForSearch)}`
            : `goldendict://${encodeURIComponent(wordForSearch)}`;
    } else {
        dictSearchUrl = createDictSearchUrl(wordForSearch);
    }

    if ((dictUrl === "standalone" || dictUrl === "standaloneru") && !translation) {
        const wordLink = `<strong>${createClickableLink(word)}</strong>`;
        const fallbackUrl = `${currentHost}${window.isRu ? "/ru" : ""}/?q=${encodeURIComponent(word)}`;
        // Owner: "давай не будем писать искать в интернете, а писать искать в полной версии
        // Dict.Dhamma.Gift" — the embedded standalone dict is a small offline subset; a miss there
        // doesn't mean the word isn't in DPD at all, the FULL site (dict.dhamma.gift, same data
        // this popup's own resolveDictConfig() links to elsewhere) is far more likely to have it
        // than a generic web search.
        const fullDictUrl = `https://dict.dhamma.gift/${window.isRu ? "ru/" : ""}?silent&theme=${getEffectiveTheme()}&q=${encodeURIComponent(word)}`;

        translation = window.isRu ?
            `<div style="padding: 10px;">
                ${wordLink} не найдено во встроенном словаре.
                <br><br>
                <a href="${fallbackUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration: underline; color: inherit;">Искать на Dhamma.gift</a>
                <br>
                <a href="${fullDictUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration: underline; color: inherit;">Искать в полной версии Dict.Dhamma.Gift</a>
            </div>` :
            `<div style="padding: 10px;">
                ${wordLink} is not found in the built-in dictionary.
                <br><br>
                <a href="${fallbackUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration: underline; color: inherit;">Search on Dhamma.gift</a>
                <br>
                <a href="${fullDictUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration: underline; color: inherit;">Search in the full Dict.Dhamma.Gift</a>
            </div>`;
    }

    if (translation) {
        // Was checking documentElement's data-theme, but the site sets that attribute on <body>
        // (search/index.html setTheme()) — always false there, silently relying on the
        // body.classList('dark') half alone. getEffectiveTheme() is the one source of truth
        // already used everywhere else in this file (localStorage.theme first, OS preference
        // fallback) — using it here too instead of re-deriving from DOM state removes the drift
        // that showed up as dark-on-dark text (owner: "разъезжаться тема... тёмный шрифт").
        const isDarkMode = getEffectiveTheme() === 'dark';
        const themeClass = isDarkMode ? 'dark' : '';

        const tempDiv = document.createElement('div');
        tempDiv.className = 'popup-measure-div';
        tempDiv.innerHTML = translation;
        document.body.appendChild(tempDiv);

        const contentHeight = tempDiv.offsetHeight;
        document.body.removeChild(tempDiv);

        let minHeight = 100;
        const maxHeight = window.innerHeight / pz() * 0.95;

        if (dictUrl === "standalone" || dictUrl === "standaloneru") {
            minHeight = 100;
        } else {
            const screenHeight = window.innerHeight / pz();
            minHeight = (screenHeight * 0.8 < 600) ? screenHeight * 0.8 : 600;
        }

        let finalHeight = Math.min(Math.max(contentHeight + 20, minHeight), maxHeight);

        iframe = freshDictFrame();
        iframe.srcdoc = `
            <!DOCTYPE html>
            <html lang="en" class="dict-iframe-html ${themeClass}">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                ${dictCssTag()}
            </head>
            <body class="dict-iframe-body ${themeClass}">
                ${translation}
            </body>
            </html>
        `;

        applyPopupSizeForMode(popup);
        popup.style.height = `${finalHeight}px`;
        // Laid out now, seen once the frame has its page: shown at once it was an empty box for a frame or
        // two before the article (the flicker on open, owner 2026-12-18)
        popup.style.visibility = 'hidden';
        popup.style.display = 'block';
        overlay.style.display = 'block';
        keepPopupOnScreen(popup);
        const reveal = () => { if (seq === lookupSeq) popup.style.visibility = ''; };
        setTimeout(reveal, 1500); // the article never loaded: still show the box rather than nothing

        iframe.onload = function() {
            reveal();
            // The DG glossary's segment link (scripts/dpd-dg-glossary.py): opens the text in this page's reader, no reload - the
            // same path a link in the text takes, so the app opens it offline too; target=_top is only the fallback.
            try {
                iframe.contentDocument.addEventListener('click', function (e) {
                    const a = e.target.closest && e.target.closest('a.dg-seg');
                    if (!a || typeof window.dgNavigateInternal !== 'function') return;
                    e.preventDefault();
                    const btn = popup.querySelector('.close-btn');
                    if (btn) btn.click();
                    window.dgNavigateInternal(a.getAttribute('href'));
                });
            } catch (e) { /* the page's own frame only */ }
            try {
                const iframeBody = iframe.contentDocument.body;
                const scrollHeight = iframeBody.scrollHeight;
                const adjustedHeight = Math.min(Math.max(scrollHeight + 20, minHeight), maxHeight);
                popup.style.height = `${adjustedHeight}px`;
            } catch(e) {
                console.error('Error adjusting iframe height:', e);
            }
        };
    }

    const openBtn = document.querySelector('.open-btn');
    openBtn.href = `${dhammaGift}${encodeURIComponent(wordForSearch)}${dgParams}`;

    const dictBtn = document.querySelector('.dict-btn');
    dictBtn.href = dictSearchUrl;
    dictBtn.dataset.grammarWord = wordForSearch; 

    if (savedDict === "standalone" || savedDict === "standaloneru") {
        dictBtn.onclick = (e) => {
            e.preventDefault();
            parent.openDictionaryWindow(dictSearchUrl);
            return false;
        };
    } else {
        dictBtn.onclick = null;
    }

    function showSearchButton() {
        const existingBtn = document.querySelector('.quick-search-float-btn');
        if (existingBtn) {
            existingBtn.remove();
        }

        const wordForSearchBtn = cleanedWord.replace(/'ti/, '');
        const searchBtn = document.createElement('a');
        searchBtn.href = `${dhammaGift}${encodeURIComponent(wordForSearchBtn)}${dgParams}`;
        searchBtn.className = 'quick-search-float-btn';
        searchBtn.target = '_blank';
        searchBtn.style.top = `${event.clientY / pz() - 10}px`;
        searchBtn.style.left = `${event.clientX / pz() - 10}px`;
        searchBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="16" height="16" fill="white" style="transform: scaleX(-1);">
                <path d="M505 442.7l-99.7-99.7c28.4-35.3 45.7-79.8 45.7-128C451 98.8 352.2 0 224 0S-3 98.8-3 224s98.8 224 224 224c48.2 0 92.7-17.3 128-45.7l99.7 99.7c6.2 6.2 14.4 9.4 22.6 9.4s16.4-3.1 22.6-9.4c12.5-12.5 12.5-32.8 0-45.3zM224 384c-88.4 0-160-71.6-160-160S135.6 64 224 64s160 71.6 160 160-71.6 160-160 160z"/>
            </svg>
        `;
        document.body.appendChild(searchBtn);

        setTimeout(() => {
            searchBtn.classList.add('show');
        }, 10);
        
        searchBtn.addEventListener('click', () => {
            searchBtn.remove();
        });
        
        setTimeout(() => {
            if (document.body.contains(searchBtn)) {
                searchBtn.classList.remove('show');
                
                setTimeout(() => {
                    if (document.body.contains(searchBtn)) {
                        searchBtn.remove();
                    }
                }, 300); 
            }
        }, 1500);
    }

     if (externalDict) {
        popup.style.display = 'none';
        overlay.style.display = 'none';
        showSearchButton();
    } else if (dictUrl.includes('searchonly')) {
        popup.style.display = 'none';
        overlay.style.display = 'none';
        showSearchButton();
    } else {
        applyPopupSizeForMode(popup);
        popup.style.display = 'block';
        overlay.style.display = 'block';
        keepPopupOnScreen(popup);
    }
}

let dbLoadPromise = null;

function lazyLoadStandaloneScripts(lang = 'en') {

    if (dbLoadPromise) return dbLoadPromise;

    const commonScripts = [
        '/assets/js/standalone-dpd/dpd_i2h.js',
        '/assets/js/standalone-dpd/dpd_deconstructor.js'
    ];

    const langSpecific = lang === 'ru'
        ? '/assets/js/standalone-dpd/ru/dpd_ebts.js'
        : '/assets/js/standalone-dpd/dpd_ebts.js';

    const scripts = [...commonScripts, langSpecific];
    const scriptsToLoad = scripts.filter(src => {
        return !document.querySelector(`script[src="${src}"], script[data-src="${src}"]`) && !scriptCache.has(src);
    });

    if (scriptsToLoad.length === 0) {
        return Promise.resolve(false); // Если всё уже есть - возвращаем false (быстро)
    }

    dbLoadPromise = new Promise((resolve) => {
        const loadingId = 'dict-loading-' + Date.now();
        let slowLoadTriggered = false;
        let settled = false;

        const removeLoader = () => {
            if (!slowLoadTriggered) return;
            const el = document.getElementById(loadingId);
            if (el) {
                el.classList.remove('show');
                setTimeout(() => el.remove(), 300);
            }
        };

        // Запускаем таймер
        const slowLoadTimer = setTimeout(() => {
            slowLoadTriggered = true;
            const loadingEl = document.createElement('div');
            loadingEl.id = loadingId;
            loadingEl.className = 'dict-loading-indicator';
            loadingEl.textContent = (window.dgUiRu ? window.dgUiRu() : window.isRu) ? 'Словарь загружается...' : 'Dictionary is loading...';
            document.body.appendChild(loadingEl);
            setTimeout(() => loadingEl.classList.add('show'), 10);
        }, 150);

        // These files are several MB each — on a stalled/dropped connection a script tag can
        // sit forever with neither onload nor onerror firing, which used to leave the "loading"
        // indicator on screen indefinitely (owner report: "dictionary loading never goes away").
        // A hard timeout guarantees the promise always settles either way.
        const hardTimeout = setTimeout(() => {
            if (settled) return;
            settled = true;
            clearTimeout(slowLoadTimer);
            removeLoader();
            dbLoadPromise = null; // allow retry on the next word click, don't cache a stuck state
            showDictError((window.dgUiRu ? window.dgUiRu() : window.isRu) ? 'Не удалось загрузить словарь. Попробуйте ещё раз.' : "Couldn't load the dictionary. Try again.");
            resolve(slowLoadTriggered);
        }, 25000);

        let anyFailed = false;
        const loadPromises = scriptsToLoad.map(src => {
            return new Promise((scriptResolve) => {
                // The Android app keeps the dictionary out of the APK: native-bridge.js fetches it from the site
                // and caches it for offline use (window.dgDictScript), so here it runs as inline text.
                if (typeof window.dgDictScript === 'function') {
                    window.dgDictScript(src).then((text) => {
                        const inline = document.createElement('script');
                        inline.dataset.src = src;
                        inline.textContent = text;
                        document.head.appendChild(inline);
                        scriptCache.set(src, true);
                        scriptResolve();
                    }, () => { anyFailed = true; scriptResolve(); });
                    return;
                }
                const script = document.createElement('script');
                script.src = src;
                script.onload = () => {
                    scriptCache.set(src, true);
                    scriptResolve();
                };
                // a failed tag left in the page would count as loaded next time (the filter above) and the lookup would throw
                script.onerror = () => { anyFailed = true; script.remove(); scriptResolve(); };
                document.head.appendChild(script);
            });
        });

        Promise.all(loadPromises).then(() => {
            if (settled) return; // hard timeout already resolved this
            settled = true;
            clearTimeout(hardTimeout);
            clearTimeout(slowLoadTimer);
            removeLoader();

            // A real script failure (404, blocked, network drop) used to be swallowed silently —
            // the loader would disappear looking successful, but the dictionary just wouldn't
            // work with no explanation. Don't cache that as a finished load, so the next word
            // click retries instead of silently doing nothing forever.
            if (anyFailed) {
                dbLoadPromise = null;
                showDictError((window.dgUiRu ? window.dgUiRu() : window.isRu) ? 'Не удалось загрузить словарь. Попробуйте ещё раз.' : "Couldn't load the dictionary. Try again.");
            } else {
                // the browser now holds it: from here on settings.js may preload it with the text
                try { localStorage.setItem('dgDpdLoaded', '1'); } catch (e) {}
            }
            // Передаем статус "медленности" наружу
            resolve(slowLoadTriggered);
        });
    });

    return dbLoadPromise;
}

function showDictError(text) {
    // Reuses the shared .dict-loading-indicator box (assets/css/extrastyles.css, legacy-shared)
    // rather than adding a new CSS rule there for one nodejs-only state — inline accent instead.
    const el = document.createElement('div');
    el.className = 'dict-loading-indicator';
    el.style.borderColor = '#c0392b';
    el.style.color = '#c0392b';
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add('show'), 10);
    setTimeout(() => {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 300);
    }, 4000);
}


function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function createClickableLink(wordToLink) {
    // "diṭṭhi (DG)" is the glossary's entry: the dictionary is asked for the word itself (it searched "diṭṭhi dg")
    const wordSearchUrl = createDictSearchUrl(String(wordToLink).replace(/\s*\(DG\)$/, ''));
    let clickAction;

    if (isLocalhost || (!navigator.onLine && !isNativeApp)) {
        clickAction = `window.location.href=this.href; return false;`;
    } else {
        clickAction = `event.preventDefault(); event.stopPropagation(); parent.openDictionaryWindow(this.href); return false;`;
    }

    return `<a href="${wordSearchUrl}" onclick="${clickAction}" style="text-decoration: none; color: inherit;">${escapeHtml(wordToLink)}</a>`;
} 


// A word inside an entry (its construction [dukkhassa + antakara], a root, ...): the built-in dictionary first, in this same
// popup; the online one only when the word is not in it (owner 2026-11-05). The headword keeps opening the online one.
function createInnerLink(wordToLink) {
    const url = createDictSearchUrl(wordToLink);
    return `<a href="${url}" onclick="event.preventDefault(); event.stopPropagation(); parent.dgDictInner(${escapeHtml(JSON.stringify(wordToLink))}, this.href); return false;" style="text-decoration: none; color: inherit;">${escapeHtml(wordToLink)}</a>`;
}
window.dgDictInner = function (word, href) {
    let found = '';
    try { found = (typeof dpd_i2h !== 'undefined' && typeof dpd_ebts !== 'undefined') ? lookupWordInStandaloneDict(word) : ''; } catch (e) { found = ''; }
    if (found && found.trim()) {
        handleWordLookup(word, { clientX: 0, clientY: 0, target: document.body });
    } else if (typeof window.openDictionaryWindow === 'function') {
        window.openDictionaryWindow(href);
    } else {
        window.open(href, '_blank');
    }
};

function lookupWordInStandaloneDict(word) {
   // Защита от пустых строк и чисел (игнорируем 1, 2, 11-19 и т.д.)
    if (!word || /^[\d\-]+$/.test(word)) return ""; 
    // the dictionary files did not arrive (offline, a dropped download): nothing to look up, not a ReferenceError
    if (typeof dpd_i2h === 'undefined' || typeof dpd_ebts === 'undefined' || typeof dpd_deconstructor === 'undefined') return "";
  
    let out = "";
    word = word.replace(/[’”'"]/g, "").replace(/ṁ/g, "ṃ");
  
    function linkifyPaliWords(text) {
        const wordRegex = /(?![^<]*>)([a-zA-ZāīūṅñṭḍṇḷṃĀĪŪṄÑṬḌṆḶṂёЁа-яА-Я']+)/g;
        // a link already in the entry (the DG glossary's segment, a.dg-seg) stays one link - its text is not split into words;
        // an italic is a label, not a word to look up (the glossary's «опред.», «adhivacana», «Входит в определения», «[пер. ИИ]"):
        // linked, it searched for itself, and the «Входит в определения» line went to a search instead of opening (owner 2026-12-08)
        // a fold's summary line (label, count, the terms' preview) is one toggle: a linked word in it sent a tap meant to open the
        // fold to a search, «то развернётся, то провалится» (owner 2026-12-08); the terms are links in the opened rows
        return text.split(/(<summary\b[^>]*>[\s\S]*?<\/summary>|<a\b[^>]*>[\s\S]*?<\/a>|<i\b[^>]*>[\s\S]*?<\/i>)/i)
            // every word of an entry opens in the built-in dictionary first, the online one only when it is not there
            // (owner 2026-11-05); the headword keeps opening the online dictionary
            .map((part, i) => i % 2 ? part : part.replace(wordRegex, (foundWord) => createInnerLink(foundWord)))
            .join('');
    }

    if (Object.prototype.hasOwnProperty.call(dpd_i2h, word)) {
        out += `<strong>${createClickableLink(word)}</strong><br><ul>`;
        for (const headword of dpd_i2h[word]) {
            if (Object.prototype.hasOwnProperty.call(dpd_ebts, headword)) {
                const clickableHeadword = createClickableLink(headword);
                const linkedDefinition = linkifyPaliWords(dpd_ebts[headword]);
                out += `<li><span class="pli-lang" lang="pi">${clickableHeadword}. ${linkedDefinition}</span></li>`;
            }
        }
        out += "</ul>";
    }
    else if (Object.prototype.hasOwnProperty.call(dpd_ebts, word)) { // checked once: without it every miss walked all ~93k keys for nothing
        for (const key in dpd_i2h) {
            if (dpd_i2h[key].includes(word)) {
                if (!out.includes(`<strong>`)) { 
                     out += `<strong>${createClickableLink(word)}</strong><br><ul>`;
                }
                const clickableWord = createClickableLink(word);
                const linkedDefinition = linkifyPaliWords(dpd_ebts[word]);
                out += `<li><span class="pli-lang" lang="pi">${clickableWord}. ${linkedDefinition}</span></li></ul>`;
                break; 
            }
        }
    }

    if (Object.prototype.hasOwnProperty.call(dpd_deconstructor, word)) {
        if (!out.includes(`<strong>`)) { 
            out += `<strong>${createClickableLink(word)}</strong><br>`;
        }
        
        const linkedDeconstruction = linkifyPaliWords(dpd_deconstructor[word]);
        out += `<ul><li><span class='pli-lang' lang='pi'>${linkedDeconstruction}</span></li></ul>`;
    }

    return out.replace(/ṃ/g, "ṁ");
}

function clearParams() {
    const keys = [
        'popupWidth', 'popupHeight', 'popupTop', 'popupLeft',
        'popupWidth_standalone', 'popupHeight_standalone', 'popupTop_standalone', 'popupLeft_standalone',
        'popupWidth_iframe', 'popupHeight_iframe', 'popupTop_iframe', 'popupLeft_iframe',
        'windowWidth', 'windowHeight', 'isFirstDrag'
    ];
    keys.forEach(key => localStorage.removeItem(key));
}

// A place saved on another screen size (a rotation, a wider window, another page zoom) could open the popup half off
// the screen. Keep it whole inside the viewport, moved only as far as needed, so it lands at the edge it went past.
function keepPopupOnScreen(popup) {
    if (!popup || popup.style.display === 'none') return;
    const z = pz(), m = 8, vw = window.innerWidth, vh = window.innerHeight;
    let r = popup.getBoundingClientRect();
    if (r.width > vw - 2 * m) { popup.style.width = `${(vw - 2 * m) / z}px`; r = popup.getBoundingClientRect(); }
    if (r.height > vh - 2 * m) { popup.style.height = `${(vh - 2 * m) / z}px`; r = popup.getBoundingClientRect(); }
    if (r.left >= m && r.top >= m && r.right <= vw - m && r.bottom <= vh - m) return;
    const left = Math.min(Math.max(r.left, m), vw - m - r.width);
    const top = Math.min(Math.max(r.top, m), vh - m - r.height);
    popup.style.transform = 'none';
    popup.style.right = '';
    popup.style.left = `${left / z}px`;
    popup.style.top = `${top / z}px`;
}
addEventListener('resize', () => { if (popupElements) keepPopupOnScreen(popupElements.popup); });

function applyPopupSizeForMode(popup) {
    const isStandalone = (savedDict === "standalone" || savedDict === "standaloneru");
    const mode = isStandalone ? "standalone" : "iframe";
    popup.classList.toggle('popup-bar', !isStandalone); // a page of its own inside: the popup's buttons stand in a bar above it, not on its buttons

    const w = localStorage.getItem(`popupWidth_${mode}`);
    const h = localStorage.getItem(`popupHeight_${mode}`);
    const t = localStorage.getItem(`popupTop_${mode}`);
    const l = localStorage.getItem(`popupLeft_${mode}`);

    if (w && t) {
        popup.style.width = w;
        if (h) popup.style.height = h;
        popup.style.top = t;
        popup.style.left = l || '';
        popup.style.right = '';
        popup.style.transform = 'none';
    } else if (isStandalone) {
        popup.style.width = '749px';
        popup.style.top = '50%';
        popup.style.left = '50%';
        popup.style.right = '';
        popup.style.transform = 'translate(-50%, -50%)';
    } else {
        popup.style.width = '500px';
        popup.style.height = '500px';
        popup.style.top = `${window.innerHeight / pz() - 510}px`;
        popup.style.right = `${isMobileLike ? 0 : 15}px`;
        popup.style.left = '';
        popup.style.transform = 'none';
    }
}

function createPopup() {
    const overlay = document.createElement('div');
    overlay.classList.add('overlay');

    const popup = document.createElement('div');
    popup.classList.add('popup');
    popup.id = 'dg-dict-popup'; // home.js: a phone's Back closes it like the other windows
    // a named window for screen readers (it was a bare div); the page's language as the rest of this file reads it
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', window.isRu ? 'Словарь' : 'Dictionary');
    popup.style.position = 'fixed';
    popup.style.maxWidth = '100%';
    popup.style.maxHeight = '1200px';
    popup.style.borderRadius = '8px';
    popup.style.overflow = 'hidden';

    const currentWindowWidth = window.innerWidth;
    const currentWindowHeight = window.innerHeight;

    const savedWindowWidth = localStorage.getItem('windowWidth');

    // Only a width change (rotation, desktop resize) resets the saved size and place: a phone's height changes each time
    // its address bar or keyboard shows or hides, and wiped the reader's popup size at every word (Gemini review 2026-12-09)
    if (savedWindowWidth && parseInt(savedWindowWidth, 10) !== currentWindowWidth) {
        clearParams();
    }

    localStorage.setItem('windowWidth', currentWindowWidth);
    localStorage.setItem('windowHeight', currentWindowHeight);


    const closeBtn = document.createElement('button');
    closeBtn.classList.add('close-btn');
    closeBtn.title = '(Esc)';
    closeBtn.setAttribute('aria-label', (window.isRu ? 'Закрыть' : 'Close') + ' (Esc)');
    closeBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 512" width="17" height="17" fill="currentColor">
            <path d="M342.6 150.6c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0L192 210.7 86.6 105.4c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3L146.7 256 41.4 361.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0L192 301.3 297.4 406.6c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L237.3 256 342.6 150.6z"/>
        </svg>
    `;

    const openBtn = document.createElement('a');
    openBtn.className = 'open-btn popup-action-btn popup-open-btn';
    openBtn.target = '_blank';
    openBtn.setAttribute('aria-label', window.isRu ? 'Искать слово' : 'Search for the word');
    openBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="16" height="16" fill="white" style="transform: scaleX(-1);">
            <path d="M505 442.7l-99.7-99.7c28.4-35.3 45.7-79.8 45.7-128C451 98.8 352.2 0 224 0S-3 98.8-3 224s98.8 224 224 224c48.2 0 92.7-17.3 128-45.7l99.7 99.7c6.2 6.2 14.4 9.4 22.6 9.4s16.4-3.1 22.6-9.4c12.5-12.5 12.5-32.8 0-45.3zM224 384c-88.4 0-160-71.6-160-160S135.6 64 224 64s160 71.6 160 160-71.6 160-160 160z"/>
        </svg>
    `;

    const dictBtn = document.createElement('a');
    dictBtn.className = 'dict-btn popup-action-btn popup-dict-btn';
    dictBtn.target = '_blank';
    dictBtn.title = 'Open in dict.dhamma.gift (Right-click or Long-tap for Grammar)';
    // Same Brahmi mark the extension's popup uses. At this size the ground rule only muddies the
    // button, so the mark stands alone, with the stroke weight of the magnifier and the cross
    // beside it. /assets/svg/dg-logo-dark.svg stays as the disc variant for the docs page and the
    // PWA shortcut icon.
    dictBtn.innerHTML = `<svg width="21" height="17" viewBox="252 262 633 518" style="display:block" aria-hidden="true"><g fill="none" stroke="#fff" stroke-width="60" stroke-linejoin="miter"><path d="M410 381H282V600C282 690 330 721 372 721C420 721 462 690 462 612"/><path d="M608 690V545H738V380H855V292"/></g><circle cx="608" cy="712" r="38" fill="#fff"/></svg>`;

    // Right-click, long tap or middle click: the word's grammar in DharmaMitra. Once per gesture: a long tap on Android fires
    // both contextmenu and our timer, and in the apps window.open is the Browser plugin, so it opened the tab twice and the
    // second one put the first away as a small card (owner 2026-11-14: on the site it opens, in the app it does not) - a
    // browser blocks the timer's popup, which is why the site worked. The tap's click after it does not open the dictionary.
    let grammarOpenedAt = 0;
    const openGrammar = () => {
        const word = dictBtn.dataset.grammarWord || '';
        if (!word || Date.now() - grammarOpenedAt < 1500) return;
        grammarOpenedAt = Date.now();
        window.open(`https://dharmamitra.org/translate?translate_mode=explain-grammar&input_sentence=${encodeURIComponent(word)}`, '_blank');
    };
    dictBtn.addEventListener('contextmenu', (e) => { e.preventDefault(); openGrammar(); });
    let longPressTimer;
    dictBtn.addEventListener('touchstart', () => { longPressTimer = setTimeout(openGrammar, 600); }, { passive: true });
    dictBtn.addEventListener('touchend', () => clearTimeout(longPressTimer));
    dictBtn.addEventListener('touchmove', () => clearTimeout(longPressTimer));
    dictBtn.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); openGrammar(); } });
    dictBtn.addEventListener('click', (e) => {
        if (Date.now() - grammarOpenedAt < 1500) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);

    const iframe = document.createElement('iframe');
    iframe.className = 'popup-iframe';
    iframe.title = window.isRu ? 'Словарная статья' : 'Dictionary entry';
    iframe.src = '';

    const header = document.createElement('div');
    header.className = 'popup-header';
    header.textContent = '';

    const resizeHandle = document.createElement('div');
    resizeHandle.className = 'resize-handle-corner'; 
    
    const resizeHandleRight = document.createElement('div');
    resizeHandleRight.className = 'resize-handle-right';

    const resizeHandleBottom = document.createElement('div');
    resizeHandleBottom.className = 'resize-handle-bottom';


    popup.appendChild(header);
    popup.appendChild(dictBtn);
    popup.appendChild(openBtn);
    popup.appendChild(closeBtn);
    popup.appendChild(iframe);
    popup.appendChild(resizeHandle);
    popup.appendChild(resizeHandleRight);
    popup.appendChild(resizeHandleBottom);

    document.body.appendChild(overlay);
    document.body.appendChild(popup);

    let isDragging = false;
    let isResizing = false;
    let currentResizeType = 'corner';

    let startX, startY, initialLeft, initialTop;

    function startDrag(e) {
        isDragging = true;
        popup.querySelector('iframe').style.pointerEvents = 'none';
        popup.classList.add('dragging');

        // The popup can be positioned via left/top, right/top (default corner placement, see
        // applyPopupSizeForMode), or a centering transform — whichever it is, getBoundingClientRect()
        // is what's actually on screen. Pin it down to plain left/top from the rect BEFORE the
        // first drag reads it: the old code only ever normalized the transform case and, for the
        // right-positioned default, left the `right` px in place while parseInt(popup.style.left
        // || 0) silently read an empty string as 0 — the first drag then jumped initialLeft from
        // "wherever right put it" to 0, teleporting the window out from under the cursor (owner:
        // "первое перемещение... окно улетает из-под пальца или курсора").
        const r = popup.getBoundingClientRect(), z = pz();
        const rect = { left: r.left / z, top: r.top / z };
        popup.style.transform = 'none';
        popup.style.top = rect.top + 'px';
        popup.style.left = rect.left + 'px';
        popup.style.right = '';

        startX = e.touches ? e.touches[0].clientX : e.clientX;
        startY = e.touches ? e.touches[0].clientY : e.clientY;
        initialLeft = rect.left;
        initialTop = rect.top;
        e.preventDefault();
    }

    function moveDrag(e) {
        if (isDragging) {
            const deltaX = (e.touches ? e.touches[0].clientX : e.clientX) - startX;
            const deltaY = (e.touches ? e.touches[0].clientY : e.clientY) - startY;
            popup.style.left = `${initialLeft + deltaX / pz()}px`;
            popup.style.top = `${initialTop + deltaY / pz()}px`;
        }
    }

    function stopDrag() {
        if (isDragging) {
            isDragging = false;
            popup.querySelector('iframe').style.pointerEvents = 'auto';
            popup.classList.remove('dragging');
            keepPopupOnScreen(popup); // dragged past the window edge: back inside, its header reachable
            savePopupState();
        }
    }

    let startWidth, startHeight, startResizeX, startResizeY;
    
    function startResize(e, resizeType = 'corner') {
        isResizing = true;
        currentResizeType = resizeType; 
        popup.querySelector('iframe').style.pointerEvents = 'none';
        popup.classList.add('resizing');

        startWidth = parseInt(document.defaultView.getComputedStyle(popup).width, 10);
        startHeight = parseInt(document.defaultView.getComputedStyle(popup).height, 10);
        startResizeX = e.touches ? e.touches[0].clientX : e.clientX;
        startResizeY = e.touches ? e.touches[0].clientY : e.clientY;

        e.preventDefault();
        e.stopPropagation();
    }

    function doResize(e) {
        if (!isResizing) return;

        const currentX = e.touches ? e.touches[0].clientX : e.clientX;
        const currentY = e.touches ? e.touches[0].clientY : e.clientY;

        let newWidth = startWidth;
        let newHeight = startHeight;

        if (currentResizeType === 'corner' || currentResizeType === 'right') {
            newWidth = startWidth + (currentX - startResizeX) / pz();
        }
        if (currentResizeType === 'corner' || currentResizeType === 'bottom') {
            newHeight = startHeight + (currentY - startResizeY) / pz();
        }
        
        const minWidth = 200;
        const minHeight = 150;
        const maxWidth = window.innerWidth / pz() * 0.9;
        const maxHeight = window.innerHeight / pz() * 0.9;

        popup.style.width = Math.max(minWidth, Math.min(newWidth, maxWidth)) + 'px';
        popup.style.height = Math.max(minHeight, Math.min(newHeight, maxHeight)) + 'px';

        e.preventDefault();
        e.stopPropagation();
    }

    function stopResize() {
        if (isResizing) {
            isResizing = false;
            popup.querySelector('iframe').style.pointerEvents = 'auto';
            popup.classList.remove('resizing');
           savePopupState();
        }
    }
    
    header.addEventListener('mousedown', startDrag);
    document.addEventListener('mousemove', moveDrag);
    document.addEventListener('mouseup', stopDrag);
    header.addEventListener('touchstart', startDrag);
    document.addEventListener('touchmove', moveDrag);
    document.addEventListener('touchend', stopDrag);

    resizeHandle.addEventListener('mousedown', (e) => startResize(e, 'corner'));
    resizeHandle.addEventListener('touchstart', (e) => startResize(e, 'corner'));

    resizeHandleRight.addEventListener('mousedown', (e) => startResize(e, 'right'));
    resizeHandleRight.addEventListener('touchstart', (e) => startResize(e, 'right'));

    resizeHandleBottom.addEventListener('mousedown', (e) => startResize(e, 'bottom'));
    resizeHandleBottom.addEventListener('touchstart', (e) => startResize(e, 'bottom'));

    document.addEventListener('mousemove', doResize);
    document.addEventListener('touchmove', doResize);
    document.addEventListener('mouseup', stopResize);
    document.addEventListener('touchend', stopResize);

    document.addEventListener('mouseleave', () => {
        if (isDragging) stopDrag();
        if (isResizing) stopResize();
    });

    return { overlay, popup, closeBtn, iframe };
}

let popupElements = null;

// A new frame for every page the popup shows. A navigation inside a frame that already showed a page adds a browser
// history entry: Back then paged the frame back (a white box) instead of closing the popup (owner 2026-12-18).
// A fresh frame's first page replaces its blank start and adds nothing.
function freshDictFrame() {
    const old = popupElements.iframe;
    const f = old.cloneNode(false);
    f.removeAttribute('srcdoc');
    f.removeAttribute('src');
    old.replaceWith(f);
    popupElements.iframe = f;
    return f;
}

function getPopup() {
    if (popupElements) return popupElements;

    popupElements = createPopup();

    popupElements.popup.addEventListener('mouseover', (e) => { // on the popup: the frame element is replaced per word
        if (e.target.tagName === 'IFRAME') window.focus();
    });

    popupElements.closeBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        lookupSeq++;
        popupElements.popup.style.display = 'none';
        popupElements.overlay.style.display = 'none';
        freshDictFrame();
    });

    popupElements.overlay.addEventListener('click', (event) => {
        event.stopPropagation();
        lookupSeq++;
        popupElements.popup.style.display = 'none';
        popupElements.overlay.style.display = 'none';
        freshDictFrame();
    });

    return popupElements;
}

let dictionaryVisible = localStorage.getItem('dictionaryVisible') === null ? true : localStorage.getItem('dictionaryVisible') === 'true';

// Two .toggle-dict-btn buttons exist in the DOM at once (search-results toolbar AND reader
// toolbar, search/index.html — only one is visible at a time depending on body.dg-state-*, same
// setup as .toggle-mode-btn, see dgApplyColumnMode()/settings.js). document.querySelector only
// ever grabbed the FIRST one and bound a direct listener to it — clicking the OTHER (typically
// the reader's, since results loads first) did nothing, and its icon never updated, always
// showing "on" (owner report). Delegated click + updating every match, mirroring the
// .toggle-mode-btn pattern already established in settings.js for the exact same duplication.
function applyDictToggleIcon() {
  document.querySelectorAll('.toggle-dict-btn img').forEach((img) => {
    img.src = dictionaryVisible ? "/assets/svg/comment.svg" : "/assets/svg/comment-slash.svg";
  });
}
applyDictToggleIcon();
if (!dictionaryVisible) clearParams();

function toggleDictionaryVisible() {
  dictionaryVisible = !dictionaryVisible;
  localStorage.setItem('dictionaryVisible', dictionaryVisible);
  applyDictToggleIcon();
  showBubbleNotification(window.isRu ? (dictionaryVisible ? "Словарь включён" : "Словарь выключен")
    : (dictionaryVisible ? "Dictionary On" : "Dictionary Off"));
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.toggle-dict-btn')) return;
  e.preventDefault();
  toggleDictionaryVisible();
});

  document.addEventListener("keydown", (event) => {
    if (event.altKey && event.code === "KeyA") {
      toggleDictionaryVisible();
    }
  });

document.addEventListener("keydown", (event) => {
    if (event.altKey && event.code === "KeyB") {

        const modes = {
            standalone: window.isRu ? "standaloneru" : "standalone",
            full: "dpdfull",
            newWindow: window.isRu ? "newwindowru" : "newwindow"
        };

        const currentDict = localStorage.getItem('selectedDict');
        let newDict, notificationText;
        localStorage.setItem('dictionaryVisible', 'true');
        dictionaryVisible = true;
        applyDictToggleIcon();

        if (isMobileLike) {
            newDict = currentDict === modes.full ? modes.standalone : modes.full;
            notificationText = window.isRu ?
                `Словарь: ${newDict === modes.full ? "Полный" : "Встроенный"}` :
                `Dictionary: ${newDict === modes.full ? "Full" : "Standalone"}`;
        } else {
            newDict = currentDict === modes.newWindow ? modes.standalone : modes.newWindow;
            notificationText = window.isRu ?
                `Словарь: ${newDict === modes.newWindow ? "В новом окне" : "Встроенный"}` :
                `Dictionary: ${newDict === modes.newWindow ? "New Window" : "Standalone"}`;
        }

        applyDictConfig(newDict);
        showBubbleNotification(notificationText);
    }
});

document.addEventListener('click', function(event) {
    const pliElement = event.target.closest('.pli-lang, [lang="pi"]');
    if (pliElement && pliElement.classList.contains('dict-ignore')) return;
    const selectedText = getSelectedText();

    if (pliElement && selectedText && isSelectionWithinElement(pliElement)) {
        if (event.target.closest('a, button, input, textarea, select')) return;
        
        if (isMultiSelectMode) return; 
        
        handleWordLookup(selectedText, event);
    }
    else if (pliElement) {
        if (event.target.closest('a, button, input, textarea, select')) return;
        const clickedWord = getClickedWordWithHTML(event.target, event.clientX, event.clientY);
        if (clickedWord) handleWordLookup(clickedWord, event);
    }
});

let isMultiSelectMode = localStorage.getItem('multiSelectMode') === 'true';
let multiSelectTimer = null;
// Задержка автопоиска выделения в словаре — настраивается из /settings/ (мастер-настройки,
// ключ dictAutoLookupDelay, значения "3000"/"5000"; было захардкожено 2000мс, 2 секунды
// признаны слишком быстрыми и убраны из выбора совсем).
function getMultiSelectDelay() {
    return parseInt(localStorage.getItem('dictAutoLookupDelay'), 10) || 3000;
}

const svgSelectActive = "/assets/svg/select.svg";
const svgSelectSlashed = "/assets/svg/select-slash.svg";

function updateMultiSelectUI() {
    // .toggle-multiselect-btn, not #toggle-multiselect — the same button now also lives in the
    // search-results toolbar (#dg-toolbar-buttons) under a different id (duplicate ids aren't
    // valid), same pattern as .toggle-mode-btn. querySelectorAll covers both at once.
    document.querySelectorAll('.toggle-multiselect-btn').forEach(toggleBtn => {
        const img = toggleBtn.querySelector('img');
        if (!img) return;
        img.src = isMultiSelectMode ? svgSelectActive : svgSelectSlashed;
    });
    if (typeof window.syncSmartIcons === 'function') window.syncSmartIcons();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateMultiSelectUI);
} else {
    updateMultiSelectUI();
}

document.addEventListener('click', (e) => {
    const msBtn = e.target.closest('.toggle-multiselect-btn');
    
    if (msBtn) {
        e.preventDefault();
        isMultiSelectMode = !isMultiSelectMode;
        localStorage.setItem('multiSelectMode', isMultiSelectMode);
        
        updateMultiSelectUI();
        
        // Если режим включили — проверяем текущее выделение
        if (isMultiSelectMode) {
            const selection = window.getSelection();
            const selectedText = selection.toString().trim();

            if (selectedText.length > 0 && selection.rangeCount > 0) {
                const rect = selection.getRangeAt(0).getBoundingClientRect();
                
                // Сразу отправляем выделенный текст в функцию словаря
                // Передаем координаты центра выделения для позиционирования окна
                if (typeof handleWordLookup === 'function') {
                    handleWordLookup(selectedText, {
                        clientX: rect.left + (rect.width / 2),
                        clientY: rect.top + (rect.height / 2)
                    });
                }
            }
        }
        
        if (typeof showBubbleNotification !== 'undefined') {
            showBubbleNotification((window.dgUiRu ? window.dgUiRu() : window.isRu) ? (isMultiSelectMode ? "Выделение нескольких слов: вкл." : "Выделение нескольких слов: выкл.") : (isMultiSelectMode ? "Multi-select On" : "Multi-select Off"));
        }
    }
});

document.addEventListener('selectionchange', () => {
    if (!isMultiSelectMode || (typeof dictionaryVisible !== 'undefined' && !dictionaryVisible)) return;
    
    const selection = window.getSelection();
    const selectedText = selection.toString().trim();

    clearTimeout(multiSelectTimer);

    if (selectedText.length > 0) {
        multiSelectTimer = setTimeout(() => {
            
            if (!selection.rangeCount) return;
            
            let targetNode = selection.anchorNode;
            if (!targetNode) return;
            if (targetNode.nodeType === 3) targetNode = targetNode.parentNode;
            
            const pliElement = targetNode.closest('.pli-lang, [lang="pi"]');
            if (pliElement && !pliElement.classList.contains('dict-ignore')) {
                if (targetNode.closest('a, button, input, textarea, select, .popup, .overlay')) return;
                
                const range = selection.getRangeAt(0);
                const rect = range.getBoundingClientRect();
                const mockEvent = {
                    clientX: rect.left + (rect.width / 2),
                    clientY: rect.top + (rect.height / 2)
                };
                
                if (typeof handleWordLookup === 'function') {
                    handleWordLookup(selectedText, mockEvent);
                }
                
                setTimeout(() => {
                    if (window.getSelection) {
                        window.getSelection().removeAllRanges();
                    }
                }, 50);
            }
        }, getMultiSelectDelay());
    }
});

function getClickedWordWithHTML(element, x, y) {
    let range;

    if (document.caretRangeFromPoint) {
        range = document.caretRangeFromPoint(x, y); 
    } else if (document.caretPositionFromPoint) {
        const position = document.caretPositionFromPoint(x, y); 
        if (position && position.offsetNode) {
            range = document.createRange();
            range.setStart(position.offsetNode, position.offset);
            range.setEnd(position.offsetNode, position.offset);
        }
    }

    if (!range) return null;
    
    if (range.startContainer.nodeType !== Node.TEXT_NODE) {
        return null;
    }

    const rects = range.getClientRects();
    if (rects.length === 0) return null;
    
    const caretRect = rects[0];

    const dx = Math.max(caretRect.left - x, 0, x - caretRect.right);
    const dy = Math.max(caretRect.top - y, 0, y - caretRect.bottom);
    
    const distance = Math.sqrt(dx * dx + dy * dy);

    const CLICK_TOLERANCE = 10; 

    if (distance > CLICK_TOLERANCE) {
        return null; 
    }

    const parentElement = element.closest('.pli-lang, .rus-lang, .eng-lang, [lang="pi"], [lang="en"], [lang="ru"]');
    if (!parentElement) {
        return null;
    }

    const { fullText, globalOffset } = getTextAndOffset(parentElement, range.startContainer, range.startOffset);
    
    if (globalOffset === -1) {
        return null;
    }

    const regex = /[^\s,;.–—!?()]+/g;
    let match;
    while ((match = regex.exec(fullText)) !== null) {
        if (match.index <= globalOffset && regex.lastIndex >= globalOffset) {
            return match[0];
        }
    }

    return null;
}

function getTextAndOffset(parentElement, targetNode, targetOffset) {
    let fullText = '';
    let globalOffset = -1;
    
    const walker = document.createTreeWalker(parentElement, NodeFilter.SHOW_TEXT, null, false);
    let node;
    let prevIsVar = null;

    while ((node = walker.nextNode())) {
        const isVar = node.parentElement && node.parentElement.closest('.var, .variant') !== null;
        
        // Если статус "варианта" изменился, добавляем пробел для разделения склеенных слов
        if (prevIsVar !== null && isVar !== prevIsVar) {
            // Добавляем пробел, только если на стыке нет других пробельных символов
            if (!fullText.endsWith(' ') && !node.textContent.startsWith(' ')) {
                fullText += ' ';
            }
        }
        
        // Фиксируем смещение с учетом добавленных пробелов
        if (node === targetNode) {
            globalOffset = fullText.length + targetOffset;
        }
        
        fullText += node.textContent;
        prevIsVar = isVar;
    }

    return { fullText, globalOffset };
}


function getFullTextFromElement(element) {
    const textNodes = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, null, false);

    let node;
    while ((node = walker.nextNode())) {
        textNodes.push(node.textContent);
    }

    return textNodes.join(' ').replace(/\s+/g, ' ').trim(); 
}

function cleanWord(word) {
    return word
        .replace(/^[\s'‘—.–।|…"“”]+/, ' ') 
        .replace(/^[0-9]+/, ' ') 
        .replace(/·/g, "")
        .replace(/[\s'‘,—.—–।|"“…:;”]+$/, ' ') 
        .replace(/[‘'’‘"“””]+/g, "'") 
        .trim()
        .toLowerCase();
}


