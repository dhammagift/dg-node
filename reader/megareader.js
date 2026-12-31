//ридер не должен качать всю базу с сервера чтобы открыть один текст. качать всю базу только для оффлайн использвания. и нужно проверять если есть оффлан - то использотвать если нет, то брать из сети, но только сутту... а не всю БД

const Sccopy = "/suttacentral.net";

// Bug found live (owner: "warning остаётся на русском всегда"): t() used to read
// window.DHAMMA_I18N.config, the SAME global instance search/index.html's own dhamma-i18n.js
// uses for the SEARCH UI (window.DHAMMA_LANG_CONFIG_PATTERN there is "/nodejs/res/lang_{lang}.json",
// see search/index.html) — that config has no "reader" key at all (configs/search/lang_en.json:
// locale/search/home/menu/.../footer, never "reader"), so t('reader.warningNote', fallback)
// silently fell through to the hardcoded fallback string below — which happens to be Russian —
// on EVERY load, in EVERY language, always. (Works correctly in reader/reader-template.html, the
// standalone reference page, where DHAMMA_LANG_CONFIG_PATTERN IS "/reader/lang_{lang}.json" —
// this bug is specific to the SPA-embedded reader inside search/index.html.)
// Fix: megareader.js keeps its OWN small cache of configs/reader/lang_{lang}.json (same file the
// standalone page uses, just fetched directly instead of via the shared DHAMMA_I18N instance).
// ensureReaderLangConfig() is awaited in buildSutta() right after the language is resolved
// (READER_MODE.lang, see below) and before anything calls t().
var READER_LANG_CACHE = {};
async function ensureReaderLangConfig(lang) {
    var key = lang || 'en';
    if (READER_LANG_CACHE[key] !== undefined) return READER_LANG_CACHE[key];
    try {
        var res = await fetch('/reader/lang_' + encodeURIComponent(key) + '.json');
        if (!res.ok) READER_LANG_CACHE[key] = null;   // no such file: asked once
        else READER_LANG_CACHE[key] = await res.json();
    } catch (e) {
        // a network failure is not remembered: the next text asks again
        console.warn('Reader i18n config not loaded for', key, e.message);
    }
    return READER_LANG_CACHE[key] || null;
}
// The interface's language, not the reading one (owner 2026-11-01: an English page with a Russian first translation showed
// the warning in Russian) - the same rule as uiLang in buildSutta.
function readerUiLang() {
    return (window.DHAMMA_I18N && window.DHAMMA_I18N.language) || (() => { try { return localStorage.getItem('dhammaLanguage'); } catch (e) { return null; } })() || 'en';
}
function t(path, fallback) {
    var lang = readerUiLang();
    var cfg = READER_LANG_CACHE[lang];
    if (!cfg) return fallback;
    var value = path.split('.').reduce(function (v, k) { return (v == null) ? undefined : v[k]; }, cfg);
    return value === undefined ? fallback : value;
}

// A shared link's view for this visit only (readerShareUrl: ?view=columns|lines, ?variants=1|0, ?pali=pli|2nd|pli-2nd,
// ?diff=1|0 - owner 2026-10-31: the mode travels with the link, a personal tool like the dictionary does not). The
// recipient's saved settings are not touched: these four keys are read through a per-tab override (sessionStorage
// dgShareView) until the recipient changes one of them, which drops its override. One place instead of every reader
// of these keys (megareader, settings.js, switchView.js, home.js).
(function () {
    const map = {
        view: ['viewMode', v => v === 'columns' ? 'columns' : v === 'lines' ? 'alternate' : null],
        variants: ['variantVisibility', v => v === '1' ? 'visible' : v === '0' ? 'hidden' : null],
        pali: ['paliToggle', v => ['pli', '2nd', 'pli-2nd'].includes(v) ? v : null],
        diff: ['dgEditionsDiff', v => v === '1' ? 'on' : v === '0' ? 'off' : null],   // 'off' as dgSetEditionsDiff saves it: '' read as unset, on in multi
        // the columns' places, a Pali text after a translation (dgColOrder): "ed:ms,tr:ru_o,ed:pts"
        cols: ['dgColOrder', v => /^(?:(?:ed|tr):[\w.+-]+,?)+$/.test(v) ? JSON.stringify(v.split(',').filter(Boolean)) : null],
    };
    let over = {};
    // Read on every text the reader opens (initReader), not only at the page's start: in the app a shared link opens by the
    // router (dgNavigateInternal, the deep link's _nativeRoute) on a page already up, and its view was lost (CI run 699)
    const read = () => {
        const q = new URLSearchParams(location.search);
        let any = false;
        for (const p in map) if (q.has(p)) { const v = map[p][1](q.get(p)); if (v !== null) { over[map[p][0]] = v; any = true; } }
        if (any) sessionStorage.setItem('dgShareView', JSON.stringify(over));
    };
    try {
        over = JSON.parse(sessionStorage.getItem('dgShareView') || '{}') || {};
        read();
    } catch (e) { return; }   // no storage: the saved settings as always
    window.dgReadShareView = () => { try { read(); } catch (e) { /* ignore */ } };
    const keys = Object.values(map).map(m => m[0]);
    const S = Storage.prototype, get = S.getItem, set = S.setItem, rem = S.removeItem;
    // the reader's own choice drops the link's override, and its parameter leaves the address, so the next text (which carries
    // the address's view parameters, carriedReaderParams) does not bring the link's view back
    const drop = k => {
        if (k in over) { delete over[k]; try { set.call(sessionStorage, 'dgShareView', JSON.stringify(over)); } catch (e) { /* ignore */ } }
        const p = Object.keys(map).find(n => map[n][0] === k), u = new URL(location.href);
        if (p && u.searchParams.has(p)) { u.searchParams.delete(p); history.replaceState(history.state, '', u.pathname + u.search.replace(/%2C/gi, ',').replace(/%3A/gi, ':') + u.hash); }
    };
    // Multi (where "Compare" opens) keeps its own lines/columns (owner 2026-11-01: «колонки по умолчанию, но если в мульти
    // настроено в строку - в строку»): viewMode there is viewModeMulti, else the one chosen before, else columns.
    const multi = k => k === 'viewMode' && window.READER_MODE && window.READER_MODE.modeKey === 'multi';
    S.getItem = function (k) {
        if (this !== localStorage) return get.call(this, k);
        if (keys.includes(k) && k in over) return over[k] || null;
        return multi(k) ? get.call(this, 'viewModeMulti') || get.call(this, k) || 'columns' : get.call(this, k);
    };
    S.setItem = function (k, v) { if (this === localStorage && keys.includes(k)) drop(k); return set.call(this, this === localStorage && multi(k) ? 'viewModeMulti' : k, v); };
    S.removeItem = function (k) { if (this === localStorage && keys.includes(k)) drop(k); return rem.call(this, this === localStorage && multi(k) ? 'viewModeMulti' : k); };
})();
const suttaArea = document.getElementById(window.MEGAREADER_SUTTA_ID || "sutta");
const homeButton = document.getElementById("home-button");
const fdgButton = document.getElementById("fdg-button");
const citation = document.getElementById("paliauto");
const form = document.getElementById("form");

// Режим — только ключ (window.READER_MODE.modeKey, см. reader-template.html: ?mode=). Что
// означает ключ (dualScript/mnemonic/label) знает ТОЛЬКО сервер: reader/mode-table.json
// резолвится в dg-light.js по ?mode=, а здесь та же таблица подгружается один раз ИСКЛЮЧИТЕЛЬНО
// для презентационных нужд (панель ссылок, определение "это смена языка интерфейса?") — сама
// buildSutta() отправляет на сервер только ?mode=, columns в рендере берутся из ОТВЕТА API, не
// отсюда. Раньше columns/multiFor дублировались тут же (MODE_CONFIGS) — источник рассинхронизации.
// window.READER_MODE.modeKey was only ever populated by reader-template.html's own inline
// script (the pre-SPA standalone reader page, kept only as reference — see CLAUDE.md/TODO.md).
// The actual SPA (search/index.html) never sets it, so READER_MODE_EXPLICIT was always false
// and an explicit ?mode=single in the URL got silently overwritten by the UI-language fallback
// below (initReader()) on every load — owner report: "single-language mode should follow the
// first configured language, multi-language the rest" ended up ignoring ?mode= entirely.
// Reading it straight from the URL here closes that gap for the SPA the same way the old
// template's inline script did.
const modeFromUrl = new URLSearchParams(window.location.search).get('mode');
const langFromUrl = new URLSearchParams(window.location.search).get('lang');
const READER_MODE_EXPLICIT = !!(window.READER_MODE && window.READER_MODE.modeKey) || !!modeFromUrl;
let READER_MODE = window.READER_MODE || {};
/* Режим, который выбрал сам пользователь (шторка/Alt+1..4) — чтобы следующий текст открывался
   в нём, а не в том, куда ридер отклонился по дороге. Временный переход в multi (примерка
   набора в «Читать») сюда не пишется: он не выбор, а способ показать вторую строку. */
const MODE_KEY = 'dgReaderMode';
function getSavedMode() {
    try { return localStorage.getItem(MODE_KEY) || ''; } catch (e) { return ''; }
}
function saveMode(modeKey) {
    try { localStorage.setItem(MODE_KEY, modeKey); } catch (e) { /* приватный режим */ }
}
if (!READER_MODE.modeKey && modeFromUrl) READER_MODE.modeKey = modeFromUrl;
if (!READER_MODE.modeKey) READER_MODE.modeKey = getSavedMode() || READER_MODE.modeKey;
// issue #6: multiTran и multiLang слились в один multi — какие языки и каких переводчиков
// показывать, стало одним набором, а не двумя разными режимами. Самих ключей больше нет в
// mode-table.json (владелец: "старые не нужны"), но ссылка с ними могла кому-то уйти — чтобы
// она не открывалась пустым дефолтом, ключ здесь молча приводится к multi, а адрес переписывается
// на новый (replaceState, без лишней записи в историю).
// The pre-#6 per-language keys (st/read/mt/ml/ee, old links and bookmarks) carry their language
// too: [mode, lang, langs]. An explicit ?lang= in the same address still wins over it.
const LEGACY_MODE_ALIASES = {
    multiTran: ['multi'], multiLang: ['multi'],
    st: ['single', 'ru'], read: ['single', 'en'],
    mt: ['multi', 'ru'], ee: ['multi', 'en'], ml: ['multi', 'ru', 'ru,en'],
};
function legacyModeOf(key) { return Object.prototype.hasOwnProperty.call(LEGACY_MODE_ALIASES, key) && LEGACY_MODE_ALIASES[key]; }
function applyLegacyMode(search) {   // an old key in the address: the address and READER_MODE.lang get what it stood for
    const legacyParams = new URLSearchParams(search), alias = legacyModeOf(legacyParams.get('mode'));
    if (!alias) return;
    legacyParams.set('mode', alias[0]);
    if (alias[1] && !legacyParams.has('lang')) legacyParams.set('lang', alias[1]);
    if (alias[2] && !legacyParams.has('langs')) legacyParams.set('langs', alias[2]);
    READER_MODE.lang = legacyParams.get('lang') || READER_MODE.lang;
    history.replaceState(history.state, '', window.location.pathname + '?' + legacyParams.toString() + window.location.hash);
}
const legacyAlias = legacyModeOf(READER_MODE.modeKey);
if (legacyAlias) {
    READER_MODE.modeKey = legacyAlias[0];
    applyLegacyMode(window.location.search);
}
// Same deal for lang — without this, a fresh load of e.g. ?mode=single&lang=en had no
// READER_MODE.lang yet on the FIRST buildSutta() call (nothing sets it before then), so that
// first request went out with no lang= at all and fell through to the server's bare fallback.
if (!READER_MODE.lang && langFromUrl) READER_MODE.lang = langFromUrl;
// `let` (unlike `var`) does NOT auto-publish to window — external code (home.js's reader-modes
// list in the burger drawer) needs to read the CURRENT mode, so keep this the SAME object
// (not a copy) window.READER_MODE points to; every later `READER_MODE.modeKey = ...` elsewhere
// in this file mutates the object in place, so the reference below stays live automatically.
window.READER_MODE = READER_MODE;
// Который переводчик выигрывает по умолчанию для языка (configs/reader/translator-priority.json,
// тот же файл, которым сервер делает автовыбор). Клиенту нужен только для ПОДПИСИ: в попапе
// языков строка "кто переводит" должна называть того же, кого подставит сервер, даже для языка,
// который сейчас выключен и потому ещё ни разу не приезжал в ответе (home.js trnBlock).
window.translatorPriorityReady = fetch('/reader/translator-priority.json')
    .then(r => r.ok ? r.json() : {})
    .then(data => { window.translatorPriority = data; return data; })
    .catch(() => { window.translatorPriority = {}; return {}; });
window.modeTableReady = fetch('/reader/mode-table.json')
    .then(r => r.json())
    .then(data => { window.MODE_TABLE = data; return data; })
    .catch(() => null);   // no table: the text still opens (MODE_TABLE stays unset, every reader of it checks); a rejection stalled initReader

// Owner: the burger's EN/RU switch should also change "reading language" (which translation
// leads), not just interface strings — but for a mode that already shows several languages at
// once (ml: Pāḷi+Ru+En), switching should REORDER them (chosen language first, rest untouched
// in the order the user already has), not drop the mode down to a single language. This is the
// order that survives that reordering — read by reorderColumnsByLangOrder() below, only ever
// applied on top of whatever columns the server actually returned (never invents a language the
// server didn't send).
const LANG_ORDER_KEY = 'dgReadingLangOrder';
function getLangOrder() {
    try { const v = JSON.parse(localStorage.getItem(LANG_ORDER_KEY)); return Array.isArray(v) ? v : []; }
    catch (e) { return []; }
}
// The language takes the first place and the old first one takes its place: the rest keep theirs, and switching back
// restores the order (owner 2026-12-09: nothing changes by itself; moving to the front reshuffled three languages).
function setLangOrderFirst(lang, fallbackColumns) {
    const base = getLangOrder().length ? getLangOrder() : (fallbackColumns || []);
    const i = base.indexOf(lang);
    const next = i === -1 ? [lang, ...base] : base.slice();
    if (i > 0) { next[i] = base[0]; next[0] = lang; }
    try { localStorage.setItem(LANG_ORDER_KEY, JSON.stringify(next)); } catch (e) { /* приватный режим */ }
}
// issue #6 этап 2: which translator(s) the user picked for a language — { "ru": ["ru_khantibalo",
// "ru_syrkin"], "en": [] }. A language with no entry (or an empty one) keeps the server's own
// priority pick (configs/reader/translator-priority.json) — the key stores CHOICES, never the
// defaults, so a language the user never touched follows the project's priority forever.
// Deliberately a second key rather than a richer dgReadingLangOrder: that one has six readers
// already (home.js, toc.js, settings…), all of which expect a plain array of language codes.
/* issue #6 этап 3: ONE ordered list of translation keys — ["ru_o","en_sujato","ru_sv"] — is
   what the reader actually renders, in exactly that order. It replaces the pair "order of
   languages" + "translators per language", which could not express the thing the owner asked
   for: two languages interleaved ("о·рус, Sujato·англ, SV·рус"). LANG_ORDER_KEY is still
   written (the pill reads it to decide whether the "···" button is warranted), but it is
   derived from this list now, not a second source of truth. */
/* Какие языки вообще участвуют в чтении — ОБЩАЯ настройка, та же, что на /settings/
   (dhammaReaderLangs, csv). Никакого своего списка у ридера нет: включил язык там — он есть
   здесь, включил здесь — он есть там. Дефолт тот же, что у страницы настроек: интерфейс
   русский → ru+en, любой другой язык X → X+en; немецкий/сербский и прочие сами не включаются. */
function getEnabledLangs() {
    let raw = '';
    try { raw = localStorage.getItem('dhammaReaderLangs') || localStorage.getItem('dhammaSearchLangs') || ''; } catch (e) { /* приватный режим */ }
    const saved = raw.split(',').map(x => x.trim()).filter(Boolean);
    if (saved.length) return [...new Set(saved)];
    let site = 'en';
    try { site = localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en'; } catch (e) { /* приватный режим */ }
    return [...new Set([site, 'en'])];
}
window.getEnabledLangs = getEnabledLangs;

/* Две области, которые не должны драться:
   — ГЛОБАЛЬНО (dhammaReaderLangs + dgReadingStack): мои языки и мой порядок чтения вообще.
     Языки здесь задаются на /settings/, окно их не переписывает.
   — НА СЕССИЮ (sessionStorage): примерка — язык, которого нет в моих языках, или набор,
     собранный в режиме «Читать». Живёт до конца сессии и переходит вместе с человеком из
     текста в текст (владелец: "переход в другой текст — не повод сбрасывать настройки"), но в
     глобальные настройки не просачивается и закрытием вкладки заканчивается.
   Порядок и выбор переводчиков внутри МОИХ языков сохраняются всегда — это и есть "как я читаю". */
// The 3-4 letter plate of a translator on a multi-mode line (Trello Nc4FWak9); "+" marks the project's edit of
// someone's translation (sv+edited+o -> SV+). An id not listed gets its first three letters.
const TRANSLATOR_TAGS = {
    o: 'O', sujato: 'SUJ', thanissaro: 'TNS', 'thanissaro+khematto': 'TNS', brahmali: 'BRM', bodhi: 'BB', soma: 'SOMA', anandajoti: 'ANJ',
    kelly: 'KEL', kovilo: 'KOV', patton: 'PAT', suddhaso: 'SDS', geiger: 'GEI', horner: 'HOR', walshe: 'WAL',
    buddharakkhita: 'BRK', sv: 'SV', syrkin: 'SYR', narinyanievmenenko: 'NAR', khantibalo: 'KHB', toporov: 'TOP',
    shapovalov: 'SHP', alokananda: 'ALK', gerasimov: 'GER', gtrasimov: 'GER', khemanando: 'KHN', kheminda: 'KHM',
    pannavaro: 'PNV', tel: 'TEL', translatorMs: 'MS', myagkih: 'MYG', adelina: 'ADL', gemini: 'AI', ai: 'AI',
    mahachula: 'MCU', siamrath: 'SRT', jayasaro: 'JAY', naratharo: 'NAR', sabbamitta: 'SBM'
};
// Written with a capital first letter only (Suj, Tns, O), the editions' plates in capitals (MS, BJT, VRI): a translator
// must not read as one more edition (owner 2026-10-31: «Махасангити и Танисаро Бхикку — это не одно и то же»).
function translatorTag(id) {
    const [base, ...rest] = String(id || '').split('+');
    let tag = TRANSLATOR_TAGS[base] || base.slice(0, 3);
    if (tag !== 'AI') tag = tag.charAt(0).toUpperCase() + tag.slice(1).toLowerCase();
    return rest.includes('edited') ? tag + '+' : tag;
}
const STACK_KEY = 'dgReadingStack';
const LOCAL_STACK_KEY = 'dgReadingStackLocal';
function readLocalStack() {
    try {
        const v = JSON.parse(sessionStorage.getItem(LOCAL_STACK_KEY));
        return (v && typeof v === 'object' && Array.isArray(v.keys)) ? v : null;
    } catch (e) { return null; }
}
// opts.ignoreTrial — results page: its set is the saved one (like multi); a one-off "Читать" trial
// (owner: session-only applies to the single-translator reading mode only) must not leak into it.
function getStack(opts) {
    // Примерка этой сессии, если она есть, — она и есть рабочий набор, на любом тексте.
    const local = readLocalStack();
    if (local && !(opts && opts.ignoreTrial && local.trial)) return local.keys.slice();
    try {
        const v = JSON.parse(localStorage.getItem(STACK_KEY));
        return Array.isArray(v) ? v.filter(k => typeof k === 'string' && k.includes('_')) : [];
    } catch (e) { return []; }
}
// opts.local — «только для этого текста»: так пишет режим «Читать» (любая правка там
// одноразовая) и язык, которого нет в моих языках. Глобального набора это не касается вовсе.
function setStack(keys, opts) {
    const mine = getEnabledLangs();
    const global = (opts && opts.local) ? [] : keys.filter(k => mine.includes(k.slice(0, k.indexOf('_'))));
    try {
        if (global.length !== keys.length) {
            sessionStorage.setItem(LOCAL_STACK_KEY, JSON.stringify({
                keys: keys, trial: !!(opts && opts.local)
            }));
        } else {
            sessionStorage.removeItem(LOCAL_STACK_KEY);
        }
    } catch (e) { /* приватный режим */ }
    if (opts && opts.local) return;   // постоянное хранилище не трогаем вообще
    keys = global;   // наружу, в постоянное хранилище, уходит только глобальная часть
    try {
        localStorage.setItem(STACK_KEY, JSON.stringify(keys));
        // keep the "activated languages" record in step, it is what the pill's "···" reads
        // Merge, never shrink: this key is the record of languages the user has ACTIVATED, and
        // the pill reads it. Replacing it with just the stack's languages would quietly
        // de-activate a language the moment the stack held one — taking the "···" button, and
        // with it the only way back, off the screen.
        const stackLangs = [...new Set(keys.map(k => k.slice(0, k.indexOf('_'))))];
        localStorage.setItem(LANG_ORDER_KEY, JSON.stringify(
            stackLangs.concat(getLangOrder().filter(l => !stackLangs.includes(l)))));
        // ...and the per-language translator map, which the single-column modes still read
        // (translatorsQueryFor). Derived, never edited by hand — the stack is the original.
        const byLang = {};
        for (const k of keys) (byLang[k.slice(0, k.indexOf('_'))] ||= []).push(k);
        localStorage.setItem(TRANSLATORS_KEY, JSON.stringify(byLang));
    } catch (e) { /* приватный режим */ }
}
window.getReadingStack = getStack;
window.setReadingStack = setStack;

/* Pali editions (owner 2026-10-29..31). MS is the Mahāsaṅgīti, the root text every segment has; the others come from
   /api/text?editions= cut into the same segments (dg.db table editions, DN MN SN AN). The choice is an ordered list:
   ['ms'] = as always; one other edition = the text read in it, a line it lacks taken from MS and plated "MS"; several
   = each line in every chosen edition (plates in lines, one column each in the column view). ?editions= in the
   address wins (a shared link), else the saved choice (settings, quick settings, the Translations window). */
const EDITIONS_KEY = 'dgEditions';
// The names agreed with the owner for every place (2026-11-01, build-search-db.js EDITION_TITLES): no years, no "(VRI)",
// the country a caption of its own - beside the name in a tight menu (dgEditionLabel), left out in the columns' names.
// The canons' names are Pali names and stay in Latin letters in Russian too (owner 2026-11-08: «каноны пусть остаются на
// латинице»); the countries and everything about translators are translated.
// The order is the one shown everywhere (Compare's columns, the menus): the national canons first, the Mahāsaṅgīti after
// them (owner 2026-11-09: «махасангити не должна ни в коем случае идти первой… первыми должны идти национальные»; the
// settings and the offline library have this order since 2026-11-05). Among the national canons: the one with the fewest
// texts put in that are not the Buddha's first - Siam Rath, then Buddha Jayanti, then Chaṭṭha Saṅgāyana (owner 2026-11-24)
const READER_EDITIONS = [
    { id: 'th', tag: 'SR', ru: 'Siam Rath', en: 'Siam Rath', country: { ru: 'Таиланд', en: 'Thailand' } },
    { id: 'bjt', tag: 'BJT', ru: 'Buddha Jayanti', en: 'Buddha Jayanti', country: { ru: 'Шри-Ланка', en: 'Sri Lanka' } },
    { id: 'my', tag: 'VRI', ru: 'Chaṭṭha Saṅgāyana', en: 'Chaṭṭha Saṅgāyana', country: { ru: 'Мьянма', en: 'Myanmar' } },
    // the Khmer canon (Buddhist Institute, Phnom Penh 1929-1969), on test only for now (owner 2026-12-03); by its books
    // second, after Siam Rath (the same 15 books of the Khuddaka, no Netti, Peṭakopadesa, Milinda), but last of the national
    // canons while most of it is not typed yet (no SN, KN, MN 101-152, AN 6-11): owner 2026-12-03; named by its own
    // title, ព្រះត្រៃបិដក, as Buddha Jayanti is, not by the publisher (owner 2026-12-03)
    { id: 'km', tag: 'KM', ru: 'Braḥ Traipiṭaka', en: 'Braḥ Traipiṭaka', country: { ru: 'Камбоджа', en: 'Cambodia' },
      testOnly: true },
    // MS05 before MS: the printed Mahāsaṅgīti stands nearer the national canons than the digital text made from it (owner 2026-12-01)
    { id: 'mso', tag: 'MS05', ru: 'Mahāsaṅgīti 2005', en: 'Mahāsaṅgīti 2005' },
    { id: 'ms', tag: 'MS', ru: 'Mahāsaṅgīti', en: 'Mahāsaṅgīti' },
    { id: 'pts', tag: 'PTS', ru: 'Pali Text Society', en: 'Pali Text Society', country: { ru: 'Великобритания', en: 'UK' },
      // the GRETIL files say: (C) PTS and Dhammakaya Foundation 2015, CC BY-SA 4.0 - credited where the text is shown
      credit: '© Pali Text Society, Dhammakaya Foundation · CC BY-SA 4.0',
      creditUrl: 'https://github.com/dhammagift/offline-data/blob/main/dhammagift/LICENSE.md' },
].filter(e => !e.testOnly || /^(test\.dhamma\.gift|localhost|127\.0\.0\.1)$/.test(location.hostname));
window.dgEditionLabel = (ed, ru) => ed[ru ? 'ru' : 'en'] + (ed.country ? ` (${ed.country[ru ? 'ru' : 'en']})` : '');
window.DG_EDITIONS = READER_EDITIONS;
// the editions whose weight decides Differences (diffMarks): the national canons; MS, MS05 and PTS are made from them and
// have none. Thailand weighs most, then Sri Lanka, then Burma (owner 2026-12-25); any two of them outweigh the third. The
// Khmer canon, most of it not typed yet, turns no choice between the three; it decides where none of them has the line
// (owner 2026-12-26: so for now, on test only; once it is complete it goes second, after Siam Rath - here and in the order above)
const EDITION_WEIGHTS = { th: 4, bjt: 3, my: 2, km: 0.5 };
function cleanEditions(list) {
    const ids = READER_EDITIONS.map(e => e.id);
    let out = (Array.isArray(list) ? list : []).filter((e, i, a) => ids.includes(e) && a.indexOf(e) === i);
    // A list in one of the old default orders (MS or BJT first, before 2026-11-28), saved or in a link made then, opens in
    // the project's order, Thai first (owner 2026-12-04: «Почему bjt открывается первым?»); an order the reader made is kept.
    const oldOrder = o => out.every((e, i) => i === 0 || o.indexOf(e) > o.indexOf(out[i - 1])) && out.every(e => o.includes(e));
    if (OLD_EDITION_ORDERS.some(oldOrder)) out = ids.filter(e => out.includes(e));
    return out.length ? out : ['ms'];
}
const OLD_EDITION_ORDERS = [['ms', 'bjt', 'my', 'th', 'mso', 'pts'], ['bjt', 'my', 'th', 'ms', 'mso', 'pts']];
// Multi keeps its own editions once they are changed there (owner 2026-11-01: "Compare" opens multi with every edition,
// the single reading keeps its own); until then multi reads the single list (the settings page's).
const EDITIONS_KEY_MULTI = 'dgEditionsMulti';
function editionsKey(writing) {
    let own = false;
    try { own = localStorage.getItem(EDITIONS_KEY_MULTI) !== null; } catch (e) { /* private mode */ }
    return READER_MODE.modeKey === 'multi' && (writing || own) ? EDITIONS_KEY_MULTI : EDITIONS_KEY;
}
function getEditions() {
    const fromUrl = new URLSearchParams(location.search).get('editions');
    if (fromUrl) return cleanEditions(fromUrl.split(','));
    // Multi is "Compare" (owner 2026-11-09, for search engines: /mn26?mode=multi): until its own list is set it opens with
    // every edition - the national canons, the Mahāsaṅgīti in both forms, PTS - beside the reader's translation, in columns
    // with the differences on (dgEditionsDiff below). A list chosen in multi is kept as before.
    if (READER_MODE.modeKey === 'multi') {
        let own = null;
        try { own = localStorage.getItem(EDITIONS_KEY_MULTI); } catch (e) { /* private mode */ }
        if (own === null) return READER_EDITIONS.map(e => e.id);
    }
    try { return cleanEditions(JSON.parse(localStorage.getItem(editionsKey()))); } catch (e) { return ['ms']; }
}
function setEditions(list) {
    list = cleanEditions(list);
    const key = editionsKey(true);
    try {
        if (key === EDITIONS_KEY && list.length === 1 && list[0] === 'ms') localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(list));
    } catch (e) { /* private mode */ }
    // the address must not keep overriding the choice just made
    const u = new URL(location.href);
    if (u.searchParams.has('editions')) { u.searchParams.delete('editions'); history.replaceState(history.state, '', u); }
    return list;
}
window.getEditions = getEditions;
window.setEditions = setEditions;
// The edition line last tapped (voice.js: the reading goes down that edition; the tap itself marks the whole Pali span)
// A click in the segment's context menu (its "Audio") keeps it: the menu was opened from that edition's own ✦ marker.
// On window, capturing: the ✦ marker's own handler stops the click before a listener on document would see it.
window.addEventListener('click', e => {
    if (!e.target.closest) return;
    const l = e.target.closest('.dg-ed-line');
    if (l) { window.dgLastEdLine = l; return; }
    if (e.target.closest('#segment-context-menu')) return;
    const pli = e.target.closest('.pli-lang');
    if (pli && !pli.querySelector('.dg-ed-line')) window.dgLastEdLine = null;   // a single Pali text: no edition to remember
}, true);
// The DG app with its offline library: is this edition's pack (ed-<id>, Sippa's build) on the device? null = no offline
// library here (the site): nothing to mark. The window marks the others "online" (offline they cannot be shown).
window.dgEditionOnDevice = function (id) {
    if (id === 'ms') return true;
    try {
        const packs = (JSON.parse(localStorage.getItem('dg.offline.state') || 'null') || {}).packs;
        return Array.isArray(packs) ? packs.indexOf('ed-' + id) !== -1 : null;
    } catch (e) { return null; }
};
// A redraw in place is not a scroll: restoring the reading place moved the page and the auto-hiding site header slid
// in (owner 2026-10-31: switching a column's edition brought the whole header back). The header keeps the state it
// had when the redraw began; `p` is the redraw's promise.
window.dgKeepHeader = function (p) {
    const was = document.body.classList.contains('dg-header-hidden');
    return Promise.resolve(p).then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => {
        // but not hidden at the top of the page: a text opened from a scrolled one began its redraw with the header hidden and
        // ended at y 0 - an empty band where the header was, Differences out of reach (dg-apps ReleaseChecksTest 08b, 2026-11-08)
        const band = document.getElementById('dg-hero-band');
        document.body.classList.toggle('dg-header-hidden', was && window.scrollY >= (band ? band.getBoundingClientRect().height : 0));
        followHeader();   // the column names follow the header to where it is now
        done();
    }))));
};
// "Show differences" (owner 2026-10-31: «подсветить разницу… по большинству»): a letter of an edition line that most of
// the shown texts of that segment do not have is highlighted; with two texts every difference (diffMarks below).
// Case, spaces, punctuation, quotes and ṁ/ṃ are not differences.
// On in multi ("Compare") until switched off there; elsewhere off until switched on. Off is kept as 'off', so a reader who
// turned the differences off in Compare keeps it so (owner 2026-11-09).
window.dgEditionsDiff = () => {
    let v = null;
    try { v = localStorage.getItem('dgEditionsDiff'); } catch (e) { return false; }
    return v === 'on' || (v === null && !!window.READER_MODE && window.READER_MODE.modeKey === 'multi');
};
// The marks are always in the text when two Pali texts are compared; the switch only shows them (#sutta.dg-diff-on),
// so they fade in and out (owner 2026-10-31: «плавно появлялось, плавно исчезало») and no redraw is needed.
// The marks' look ships with this script, not in uiextra.css: a phone holding a cached stylesheet next to the new
// script showed the toggle move and the marks stay (owner 2026-10-31).
(function () {
    const st = document.createElement('style');
    st.id = 'dg-ed-diff-style';
    // no padding or width of their own: the marks come after the text (runEditionDiffs) and must not move it - a
    // rewrapped line shifted the place a search hit was being scrolled to (owner 2026-11-01); the shadow is the margin
    st.textContent = 'mark.dg-ed-diff{--dg-mk:color-mix(in srgb,#e3a008 30%,transparent);background:transparent;color:inherit;border-radius:3px;padding:0;transition:background-color .45s ease,box-shadow .45s ease}' +
        // the first look, the owner's pick after trying the blue (2026-10-31: «какая она была… желтая или коричневая», no underline)
        '#sutta.dg-diff-on mark.dg-ed-diff{background:var(--dg-mk);box-shadow:0 0 0 1px var(--dg-mk)}' +
        // single letters inside a word: no padding, the word keeps its shape
        '#sutta.dg-diff-on mark.dg-ed-diff.dg-ed-ch{border-radius:2px;box-shadow:none}' +
        // a whole word missing at a line's edge: an empty mark, its bar drawn over the text (no width of its own)
        'mark.dg-ed-edge{position:relative}mark.dg-ed-edge::before{content:"";position:absolute;top:0;bottom:0;left:-.15em;width:.3em;border-radius:2px;transition:background-color .45s ease}' +
        '#sutta.dg-diff-on mark.dg-ed-edge{background:transparent;box-shadow:none}#sutta.dg-diff-on mark.dg-ed-edge::before{background:var(--dg-mk)}' +
        '@media (prefers-reduced-motion:reduce){mark.dg-ed-diff{transition:none}}';
    document.head.appendChild(st);
})();
window.dgSetEditionsDiff = function (on) {
    try { localStorage.setItem('dgEditionsDiff', on ? 'on' : 'off'); } catch (e) { /* private mode */ }
    const s = document.getElementById('sutta');
    if (s) s.classList.toggle('dg-diff-on', !!on);
    if (on) runEditionDiffs();   // the marks of this text, if not drawn yet
    const b = document.getElementById('dg-diff-btn');
    if (b) b.setAttribute('aria-pressed', String(!!on));
};
// The marks are a layer over the drawn text (owner 2026-11-01, via Ultra: the text first, the marks after it): not in the
// render - the letter-level comparison of a long text held its loading for ~0.4 s - but only while Differences is on,
// after the text is drawn, a few segments per idle slice, each line's text swapped for its marked copy as it is ready.
// edDiffSets: each segment's texts as the render drew them; its lines carry data-dd (the set's index), in order.
let edDiffSets = [], edDiffJob = 0;
function runEditionDiffs() {
    const job = ++edDiffJob, sets = edDiffSets;
    if (!sets.length || !suttaArea) return;
    const lines = {};
    suttaArea.querySelectorAll('.dg-ed-line[data-dd]').forEach(el => (lines[el.dataset.dd] = lines[el.dataset.dd] || []).push(el));
    const idle = window.requestIdleCallback || (f => setTimeout(() => f({ timeRemaining: () => 8 }), 16));
    // what is on the screen first, then on down and round to the top: a text opened at a search hit far down got its
    // marks last (owner 2026-11-01, dn2 from kacchap); asked again each slice, as the page may still be moving there
    const done = new Uint8Array(sets.length);
    let left = sets.length;
    const onScreen = () => {
        const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        const seg = el && el.closest && el.closest('span[id]');
        const line = el && el.closest && (el.closest('[data-dd]') || (seg && seg.querySelector('[data-dd]')));
        return line ? +line.dataset.dd : 0;
    };
    const slice = deadline => {
        if (job !== edDiffJob) return;   // a new render, or the comparison started again
        let i = onScreen();
        do {
            while (done[i]) i = (i + 1) % sets.length;
            done[i] = 1; left--;
            const els = lines[i] || [];
            // painted by a pass a quick off/on cut short: marking again nested the marks, twice as dark
            if (els.some(el => el.querySelector('mark.dg-ed-diff'))) continue;
            // the lines' text as drawn: a search hit's own marks (<b>) inside it are kept, the comparison reads past them
            const nodes = els.map(el => el.classList.contains('is-gap') ? null : textNodesOf(el));
            const marks = diffMarks(nodes.map(ns => ns && ns.map(n => n.nodeValue).join('')), els.map(el => EDITION_WEIGHTS[el.dataset.ed] || 0));
            els.forEach((el, k) => { if (nodes[k] && marks[k]) paintMarks(el, marks[k]); });
        } while (left && deadline.timeRemaining() > 2);
        if (left) idle(slice); else if (edDiffSets === sets) edDiffSets = [];   // all drawn: nothing left to do
    };
    idle(slice);
}
// a line's text nodes, its copy markers left out
function textNodesOf(el) {
    const out = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentNode.closest('.copyLink') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    for (let n; (n = w.nextNode());) out.push(n);
    return out;
}
// ranges [start, end] in the line's joined text wrapped in marks, across the text nodes they cross; [a, a] an empty mark
// at a (a gap at the line's edge). The nodes read once: painted from the end, a split keeps each node's start where it
// was (each range reading them all again took ~200 ms on a line of hundreds of marks: Ultra, dn22 with 4 editions)
function paintMarks(el, ranges) {
    const mark = cls => { const m = document.createElement('mark'); m.className = cls; return m; };
    const nodes = [];
    let off = 0, k;
    for (const n of textNodesOf(el)) { nodes.push([n, off]); off += n.nodeValue.length; }
    k = nodes.length - 1;
    ranges.slice().sort((x, y) => y[0] - x[0] || y[1] - x[1]).forEach(([a, b, cls]) => {
        while (k > 0 && nodes[k][1] >= (a === b ? a + 1 : b)) k--;
        if (k < 0) return;
        if (a === b) {
            const [n, st] = nodes[k], s0 = a - st;
            if (s0 >= 0 && s0 <= n.nodeValue.length) n.parentNode.insertBefore(mark(cls), s0 === 0 ? n : s0 < n.nodeValue.length ? n.splitText(s0) : n.nextSibling);
            return;
        }
        for (let j = k; j >= 0; j--) {
            const [n, st] = nodes[j], len = n.nodeValue.length;
            if (st + len <= a) break;
            const s0 = Math.max(a - st, 0), e0 = Math.min(b - st, len);
            if (e0 <= s0) continue;
            let t = n;
            if (s0 > 0) t = t.splitText(s0);
            if (e0 - s0 < t.nodeValue.length) t.splitText(e0 - s0);
            const m = mark(cls);
            t.parentNode.insertBefore(m, t);
            m.appendChild(t);
        }
    });
}
// <letter-diff> - test/letter-diff.js runs this part of the file
// texts: one line per text (undefined = no line). diffMarks: per text, the marks as [start, end, class] in it, which the
// reader paints over the drawn lines (a search hit's <b> included), or null.
// The majority is counted letter by letter over all the texts of the segment (owner 2026-11-07, via Ultra, Trello
// qFyguxVl): words compared first and then letters against one "closest" text marked one reading in one edition and
// not in another, marked the majority at a join or a split, and depended on the editions' order. Now:
// - a line is its letters (diffUnits): punctuation, quotes, apostrophes, hyphens and the Thai ฯ are no difference; a
//   spelling convention is (m/ṃ, ṅ/ṃ, ñc/ṃc: owner); so is a space - a word joined in one edition and apart in most
//   (evamme / evaṃ me, ariyasaccaṁ / ariya saccaṁ), or the reverse, is marked at that place (owner 2026-11-07); a
//   place an apostrophe, a quote or a hyphen stands in some edition is not counted (Bhagavatā ti / Bhagavatā'ti);
// - every two texts are matched letter by letter; a letter is marked when no more than half the texts have it there
//   (so with two texts every difference, and a tie marks both readings);
// - where at least half the texts have letters this one lacks, the letter of ours in their place is marked
//   (sāvatthi[ṃ] against sāvatthiyaṃ), or for a whole missing word the space it is missing from (a bar at a line's edge);
// - a word with more than half its letters marked is marked whole (a word the others do not have, words moved round).
// The same texts give the same marks whatever the order of the editions: the pairs are matched in one order, by text.
// A letter with its marks is one unit (ā, a Devanagari or Thai consonant with its vowel sign): folded as one letter.
// Consonants joined by a virama are one unit too: the browser draws त्थि as one glyph, and a mark round its थि alone
// showed nothing (Devanagari, Bengali, Sinhala, Myanmar, Khmer, Tai Tham)
function diffUnits(t) {
    const us = [], re = /(?:\p{L}\p{M}*?[\u094D\u09CD\u0DCA\u1039\u17D2\u1A60])*\p{L}\p{M}*|\p{M}+/gu;
    let w = 0, last = 0;
    for (let m; (m = re.exec(t));) {
        if (m[0] === 'ฯ') continue;
        const gap = t.slice(last, m.index);
        if (us.length && /[^\p{L}\p{M}\-’'‘`]/u.test(gap)) w++;   // a hyphen or an apostrophe joins (aṭṭhi-saṅkhalikaṁ)
        // before this letter: 1 apart (a space, a dash, a quote or an apostrophe: ānando”ti, Bhagavatā'ti = Bhagavatā ti -
        // owner 2026-11-07), 0 joined, null a hyphen (PTS's compounds: not counted)
        const sp = /-/.test(gap) ? null : gap ? 1 : 0;
        us.push({ k: m[0].normalize('NFC').toLowerCase().replace(/[ṃŋ]/g, 'ṁ'), s: m.index, e: m.index + m[0].length, w, sp });
        last = m.index + m[0].length;
    }
    return us;
}
function lcsMatch(a, b) {   // for each item of a, the index of its partner in a longest common subsequence with b, or -1
    const n = a.length, m = b.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const match = new Array(n).fill(-1);
    for (let i = 0, j = 0; i < n && j < m;) {
        if (a[i] === b[j]) { match[i] = j; i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    return match;
}
// the same as lcsMatch for two sequences that mostly agree, in time and memory by the number of differences (Myers'
// O(ND) diff): a table of every letter by every letter took ~100 ms a long segment of dn2 with six editions. null when
// they differ in more than maxD places. Here it tells how far apart two lines are (gapAlign's band)
function myersMatch(a, b, maxD) {
    const n = a.length, m = b.length, off = n + m + 1, V = new Int32Array(2 * off + 1), trace = [];
    for (let d = 0; d <= Math.min(n + m, maxD); d++) {
        trace.push(V.slice(off - d - 1, off + d + 2));   // the row as it was before step d, its diagonals -d-1..d+1
        for (let k = -d; k <= d; k += 2) {
            let x = k === -d || (k !== d && V[off + k - 1] < V[off + k + 1]) ? V[off + k + 1] : V[off + k - 1] + 1, y = x - k;
            while (x < n && y < m && a[x] === b[y]) { x++; y++; }
            V[off + k] = x;
            if (x < n || y < m) continue;
            const match = new Array(n).fill(-1);
            for (let e = d; e >= 0; e--) {   // back along the path
                const v = trace[e], at = q => v[q + e + 1], kk = x - y;
                const pk = kk === -e || (kk !== e && at(kk - 1) < at(kk + 1)) ? kk + 1 : kk - 1, px = at(pk), py = px - pk;
                while (x > px && y > py) { x--; y--; match[x] = y; }
                if (e) { x = px; y = py; }
            }
            return match;
        }
    }
    return null;
}
// The letters of two texts matched (only the same letters count as matched), each difference put where a reader looks
// for it: a changed letter against a changed letter, missing letters in one run rather than here and there, and that
// run a whole word where it can be one (Ultra's QA 2026-11-07: a longest common subsequence alone gave "bhante
// ā[n]ando" for a missing āyasmā, "ta[ṃ] t[at]iyaṃ" for an extra taṃ, evamme against evaṁme both m). Costs: a changed
// letter 1, a missing letter 1, a run of them 1 more, half less where it begins a word and half where it ends one.
// Searched only within w letters of the longest common subsequence's path (guide: a's matches in b), so a long line
// costs its length times 2w - the whole table took 370 ms a segment of dn2 with six editions.
function gapAlign(a, b, guide, w) {
    const N = a.length, M = b.length, INF = 1e9, lo = new Int32Array(N + 1).fill(M), hi = new Int32Array(N + 1);
    const add = (i, j) => { if (j < lo[i]) lo[i] = j; if (j > hi[i]) hi[i] = j; };
    let pi = 0, pj = 0;
    const span = (x, y) => { for (let i = pi; i <= x; i++) { add(i, pj); add(i, y); } };
    guide.forEach((y, x) => { if (y < 0) return; span(x, y); pi = x + 1; pj = y + 1; });
    span(N, M);
    const base = new Int32Array(N + 2);
    for (let i = 0; i <= N; i++) { lo[i] = Math.max(0, lo[i] - w); hi[i] = Math.min(M, hi[i] + w); base[i + 1] = base[i] + hi[i] - lo[i] + 1; }
    const size = base[N + 1], at = (i, j) => j >= lo[i] && j <= hi[i] ? base[i] + j - lo[i] : -1;
    const cM = new Float64Array(size).fill(INF), cX = new Float64Array(size).fill(INF), cY = new Float64Array(size).fill(INF);
    const fM = new Uint8Array(size), fX = new Uint8Array(size), fY = new Uint8Array(size);   // came from: 0 a pair, 1 a's run, 2 b's run
    // per letter: the cost of a run beginning at it (oa, ob), of a run ending at it (za, zb)
    const opens = us => Float64Array.from(us, (u, x) => x === 0 || u.w !== us[x - 1].w ? 0.5 : 1);
    const shuts = us => Float64Array.from(us, (u, x) => x === us.length - 1 || u.w !== us[x + 1].w ? 0 : 0.5);
    const oa = opens(a), ob = opens(b), za = shuts(a), zb = shuts(b), ka = a.map(u => u.k), kb = b.map(u => u.k);
    cM[at(0, 0)] = 0;
    for (let i = 0; i <= N; i++) for (let j = lo[i], h = base[i], l1 = i ? lo[i - 1] : 0, h1 = i ? hi[i - 1] : -1, b1 = i ? base[i - 1] - l1 : 0; j <= hi[i]; j++, h++) {
        let p = 0, m = 0, x = 0, y = 0;   // p: the cell before (i-1, j-1 / i-1, j / i, j-1), when in the band
        if (i && j && j - 1 >= l1 && j - 1 <= h1 && (p = b1 + j - 1) >= 0) {   // a pair
            m = cM[p]; x = i > 1 && cX[p] < INF ? cX[p] + za[i - 2] : INF; y = j > 1 && cY[p] < INF ? cY[p] + zb[j - 2] : INF;
            const c = ka[i - 1] === kb[j - 1] ? 0 : 1.5;
            if (m <= x && m <= y) { cM[h] = m + c; fM[h] = 0; } else if (x <= y) { cM[h] = x + c; fM[h] = 1; } else { cM[h] = y + c; fM[h] = 2; }
        }
        if (i && j >= l1 && j <= h1 && (p = b1 + j) >= 0) {   // a's letter alone
            const o = oa[i - 1];
            m = cM[p] + o; x = cX[p]; y = j && cY[p] < INF ? cY[p] + zb[j - 1] + o : INF;
            if (m <= x && m <= y) { cX[h] = m + 1; fX[h] = 0; } else if (x <= y) { cX[h] = x + 1; fX[h] = 1; } else { cX[h] = y + 1; fX[h] = 2; }
        }
        if (j && j > lo[i] && (p = h - 1) >= 0) {   // b's letter alone
            const o = ob[j - 1];
            m = cM[p] + o; x = i && cX[p] < INF ? cX[p] + za[i - 1] + o : INF; y = cY[p];
            if (m <= x && m <= y) { cY[h] = m + 1; fY[h] = 0; } else if (x <= y) { cY[h] = x + 1; fY[h] = 1; } else { cY[h] = y + 1; fY[h] = 2; }
        }
    }
    const match = new Array(N).fill(-1);
    let i = N, j = M, h = at(N, M), s = cM[h] <= cX[h] && cM[h] <= cY[h] ? 0 : cX[h] <= cY[h] ? 1 : 2;
    while (i || j) {
        h = at(i, j);
        if (s === 0) { s = fM[h]; i--; j--; if (a[i].k === b[j].k) match[i] = j; }
        else if (s === 1) { s = fX[h]; i--; }
        else { s = fY[h]; j--; }
    }
    return match;
}
// a's units matched to b's letter by letter: the longest common subsequence first, then gapAlign round each place
// where they differ - a stretch that agrees for more than 40 letters keeps its middle as it is, so a long line costs
// its differences, not its length (the whole line through gapAlign took ~50 ms a segment of dn2 with six editions).
// Two lines that hardly agree (more than 300 differences): first by the words that agree (LCS over whole words), then
// letter by letter between them
function alignUnits(a, b) {
    const keys = us => us.map(u => u.k);
    const fast = myersMatch(keys(a), keys(b), 300);
    if (fast) {
        const N = a.length, W = 20, match = fast.slice();
        let x0 = 0, y0 = 0;
        const redo = (x1, y1) => {   // a[x0..x1) against b[y0..y1), unless it agrees letter for letter
            let same = x1 - x0 === y1 - y0;
            for (let q = x0; q < x1 && same; q++) same = fast[q] === y0 + q - x0;
            if (!same) gapAlign(a.slice(x0, x1), b.slice(y0, y1), fast.slice(x0, x1).map(y => y < 0 ? -1 : y - y0), 16).forEach((y, q) => { match[x0 + q] = y < 0 ? -1 : y + y0; });
        };
        for (let x = 0; x < N; x++) {
            if (fast[x] < 0) continue;
            let e = x; while (e + 1 < N && fast[e + 1] === fast[e] + 1) e++;
            if (e - x + 1 > 2 * W) { redo(x + W, fast[x] + W); x0 = e + 1 - W; y0 = fast[e] + 1 - W; }
            x = e;
        }
        redo(N, b.length);
        return match;
    }
    const words = us => { const ws = []; us.forEach((u, x) => { const o = ws[u.w] = ws[u.w] || { k: '', x }; o.k += u.k; o.n = x - o.x + 1; }); return ws; };
    const wa = words(a), wb = words(b), match = new Array(a.length).fill(-1);
    let pa = 0, pb = 0;
    const between = (ea, eb) => { if (ea > pa && eb > pb) lcsMatch(keys(a.slice(pa, ea)), keys(b.slice(pb, eb))).forEach((k, q) => { if (k >= 0) match[pa + q] = pb + k; }); };
    lcsMatch(wa.map(o => o.k), wb.map(o => o.k)).forEach((k, x) => {
        if (k < 0) return;
        const A = wa[x], B = wb[k];
        between(A.x, B.x);
        for (let q = 0; q < A.n; q++) match[A.x + q] = B.x + q;
        pa = A.x + A.n; pb = B.x + B.n;
    });
    between(a.length, b.length);
    return match;
}
// A letter or two matched out of the middle of one text's run of extra letters is no agreement: tatrāhaṁ "has" the a of
// tatra, a long repeat in SR supplies the t of sukatadukkaṭānaṁ - and a 3:3 tie lost its marks (Ultra's QA of 8b49ba2).
// Such a match (at most 2 letters, the same text's unmatched letters of the same word on both sides, 3 or more; or 3 or
// more on each side whatever the words: SR's repeat of the whole sentence) is undone.
function dropIslands(m, a, b) {
    const n = m.length, back = new Array(b.length).fill(-1);
    m.forEach((y, x) => { if (y >= 0) back[y] = x; });
    // unmatched letters of us's word next to us[x], going by step (-1 or 1)
    const loose = (us, mt, x, step) => { let c = 0; for (let z = x + step; z >= 0 && z < us.length && mt[z] < 0 && us[z].w === us[x].w; z += step) c++; return c; };
    for (let x = 0; x < n; x++) {
        if (m[x] < 0) continue;
        let t = 1; while (x + t < n && m[x + t] === m[x] + t) t++;
        const e = x + t - 1, ab = loose(a, m, x, -1), aa = loose(a, m, e, 1), bb = loose(b, back, m[x], -1), ba = loose(b, back, m[e], 1);
        let px = x - 1; while (px >= 0 && m[px] < 0) px--;
        let nx = e + 1; while (nx < n && m[nx] < 0) nx++;
        const far = Math.min(x - px - 1, nx - e - 1) >= 3 || Math.min(m[x] - (px >= 0 ? m[px] : -1) - 1, (nx < n ? m[nx] : b.length) - m[e] - 1) >= 3;
        if (t <= 2 && (far || (ab && aa && ab + aa >= 3) || (bb && ba && bb + ba >= 3))) for (let q = x; q <= e; q++) m[q] = -1;
        x = e;
    }
    return m;
}
// weights: per text its vote (default 1 each). The reader gives the national canons theirs and the editions made from them
// 0 (EDITION_WEIGHTS), and "half the texts" above is half the weight: two canons that differ, the lighter one is marked;
// three different readings, all three. A derived edition is marked where it differs from them but does not vote - three Burmese-based
// texts (VRI, MS, MS05) against BJT, SR, PTS outvoted Sri Lanka and Thailand (owner 2026-11-14: «остальные это
// производные»). No voter shown: every text votes.
function diffMarks(texts, weights) {
    const lines = texts.map(t => typeof t === 'string' && t.trim() ? diffUnits(t) : null);
    if (lines.filter(Boolean).length < 2) return texts.map(() => null);
    const wt = weights && lines.some((us, i) => us && weights[i] > 0) ? i => weights[i] || 0 : () => 1;
    const n = lines.reduce((s, us, i) => s + (us ? wt(i) : 0), 0);
    // the same letters in the same words are one reading, counted as many times as it is shown; the readings in the
    // order of their letters (not of the editions)
    const byKey = new Map();
    lines.forEach((us, i) => { if (!us) return; const k = us.map((u, x) => (x && u.w !== us[x - 1].w ? ' ' : '') + (x && u.sp === null ? '-' : x && u.sp ? "'" : '') + u.k).join('\u0001'); (byKey.get(k) || byKey.set(k, { us, c: 0, at: [] }).get(k)).c += wt(i); byKey.get(k).at.push(i); });
    const rs = [...byKey.keys()].sort().map(k => byKey.get(k));
    rs.forEach(r => { r.support = r.us.map(() => r.c); r.gap = r.us.concat([0]).map(() => ({ c: 0, whole: 0, next: 0, words: new Set() })); r.split = r.us.map(() => ({ v: 0, a: 0 })); });
    const count = (r, o, match) => {   // what reading o says of reading r's letters
        const us = r.us, L = us.length, ous = o.us;
        let px = -1, py = -1;
        for (let x = 0; x <= L; x++) {
            const y = x < L ? match[x] : ous.length;
            if (y < 0) continue;
            if (x < L) r.support[x] += o.c;
            // apart or joined before this letter: o's say, where both its letters on either side face ours - the same, or
            // one changed letter just before (Evam me against Evaṁ me) - and neither has a hyphen or an apostrophe there.
            // Next to a word o has and r has not, its letters faced r's space and voted (PTS kho[ ]bhante: kho me bhante)
            const near = x < L && x >= 2 && y >= 2 && (x + 1 === L ? y + 1 === ous.length : match[x + 1] === y + 1) && match[x - 2] === y - 2
                && (match[x - 1] === y - 1 || (px === x - 2 && py === y - 2));
            if (near && us[x].sp !== null && ous[y].sp !== null) { r.split[x].v += o.c; if (!us[x].sp === !ous[y].sp) r.split[x].a += o.c; }
            if (px === x - 1 && y > py + 1) {   // o has letters here that r has not (not a changed letter: r has none here)
                const b0 = py + 1, b1 = y - 1;
                const starts = b0 === 0 || ous[b0 - 1].w !== ous[b0].w, ends = b1 === ous.length - 1 || ous[b1 + 1].w !== ous[b1].w;
                const edge = x === 0 || x === L || us[x - 1].w !== us[x].w;
                const g = r.gap[x];
                g.c += o.c;
                if (edge && starts && ends) { g.whole += o.c; g.words.add(ous.slice(b0, b1 + 1).map(u => u.k).join('')); }
                // an aspirate's missing h is the consonant's before it (kammāsa[d]ammaṁ against kammāsadhammaṁ)
                if ((!edge || starts) && !(b0 === b1 && ous[b0].k === 'h' && !edge)) g.next += o.c;
            }
            px = x; py = y;
        }
    };
    for (let p = 0; p < rs.length; p++) for (let q = p + 1; q < rs.length; q++) {
        const m = dropIslands(alignUnits(rs[p].us, rs[q].us), rs[p].us, rs[q].us), back = new Array(rs[q].us.length).fill(-1);
        m.forEach((y, x) => { if (y >= 0) back[y] = x; });
        count(rs[p], rs[q], m);
        count(rs[q], rs[p], back);
    }
    const out = texts.map(() => null);
    rs.forEach(r => {
        const us = r.us, L = us.length, on = r.support.map(s => s <= n / 2), gaps = [];
        r.gap.forEach((g, x) => {
            if (g.c * 2 < n) return;
            if (g.whole * 2 >= g.c || !L) gaps.push(x);
            else on[Math.max(0, Math.min(L - 1, g.next * 2 >= g.c ? x : x - 1))] = true;
        });
        // a word joined in one edition and apart in most (evamme / evaṃ me), or the reverse (owner 2026-11-07): the space
        // this edition has and most have not is marked like a letter; where this edition joins and most have a space,
        // the two letters on either side of it (eva[mm]e) - a thin line there "said nothing" (owner)
        const joint = new Uint8Array(L), spaces = [];
        r.split.forEach((v, x) => {
            if (!v.v || (r.c + v.a) * 2 > r.c + v.v || gaps.includes(x)) return;
            if (us[x].sp) spaces.push(x); else joint[x - 1] = joint[x] = 1;
        });
        const ws = {};
        us.forEach((u, x) => { const o = ws[u.w] = ws[u.w] || { a: x, b: x, on: 0, k: '' }; o.b = x; o.on += on[x]; o.k += u.k; });
        // words swapped round (mn88 9.4 "mayaṁ taṁ" / "taṃ mayaṃ"): the moved word is marked where it stands; the place the
        // others have it gets no mark of its own - a marked space next to an unmarked word "showed a difference where
        // there is none" (owner 2026-11-07)
        const moved = new Set(Object.values(ws).filter(o => o.on * 2 > o.b - o.a + 1).map(o => o.k));
        for (let q = gaps.length - 1; q >= 0; q--) {
            const g = r.gap[gaps[q]];
            if (g.words.size && [...g.words].every(k => moved.has(k))) gaps.splice(q, 1);
        }
        r.at.forEach(i => {
            const t = texts[i], mine = lines[i], ranges = [];
            Object.values(ws).forEach(o => {
                if (o.on * 2 > o.b - o.a + 1) return ranges.push([mine[o.a].s, mine[o.b].e, 'dg-ed-diff']);
                for (let x = o.a; x <= o.b; x++) {
                    if (!on[x] && !joint[x]) continue;
                    const last = ranges[ranges.length - 1];
                    if ((on[x - 1] || joint[x - 1]) && x > o.a && last && last[1] === mine[x].s) last[1] = mine[x].e;
                    else ranges.push([mine[x].s, mine[x].e, 'dg-ed-diff dg-ed-ch']);
                }
            });
            spaces.forEach(x => {
                const s = mine[x - 1].e, sp = t.slice(s, mine[x].s).search(/\s/), at = s + Math.max(sp, 0);
                ranges.push([at, at + 1, 'dg-ed-diff dg-ed-ch']);
            });
            gaps.forEach(x => {
                if (x === 0 || x === L) return ranges.push(L ? x ? [mine[L - 1].e, mine[L - 1].e, 'dg-ed-diff dg-ed-gap dg-ed-edge'] : [mine[0].s, mine[0].s, 'dg-ed-diff dg-ed-gap dg-ed-edge'] : [0, 0, 'dg-ed-diff dg-ed-gap dg-ed-edge']);
                const s = mine[x - 1].e, sp = t.slice(s, mine[x].s).search(/\s/);
                const at = s + Math.max(sp, 0);
                ranges.push([at, at + 1, 'dg-ed-diff dg-ed-gap']);
            });
            out[i] = ranges.length ? ranges : null;
        });
    });
    return out;
}
// </letter-diff>
// The column names are glued to the site header as one block (owner 2026-10-31: «монолит… как только хедер уходит, она
// сразу так же плавно уходит»): pinned at the header's bottom (--dg-cols-top, measured while the header is in place),
// and when the header hides they slide up by the same distance with the same transition (uiextra.css), a strip of
// the page's colour above them covering the header's extra travel. Following the header frame by frame lagged it.
function placeColsHead() {
    const s = document.querySelector('#sutta.dg-grid.column-view');
    if (s) watchHeader();
    if (!s || document.body.classList.contains('dg-header-hidden')) return;   // measured with the header in place only
    const band = document.getElementById('dg-hero-band');
    if (band && band.getBoundingClientRect().top < -1) return;               // ...not while it slides
    let bottom = 0;
    for (const id of ['dg-hero-band', 'reader-toolbar', 'navigation', 'top-links-container']) {
        const el = document.getElementById(id);
        if (el && getComputedStyle(el).position === 'fixed' && el.offsetHeight) bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
    }
    // the text is zoomed (the reader's text size, CSS zoom): a CSS top is in its own pixels, the rects are the screen's
    const head = s.querySelector(':scope > .dg-cols-head');
    const zoom = head && head.offsetHeight ? head.getBoundingClientRect().height / head.offsetHeight : 1;
    s.style.setProperty('--dg-cols-top', (bottom / (zoom || 1)).toFixed(1) + 'px');
    // glued from the start: the page's own top padding left a strip between the site header and the names that
    // closed on the first scroll (owner 2026-10-31); pull the names up by it, once, while the page is at its top
    // Measured again whenever the page is at its top: once, it was taken before the header had its final height and
    // pulled the names too far, so the text after them (the reading warning, the first lines) slid under them
    // (Ultra's review 2026-11-01). The names' own place is measured unpinned and unpulled (a pinned rect is the pin's).
    if (head && window.scrollY < 2 && bottom > 0) {
        head.style.marginTop = ''; head.style.position = 'static';
        const gap = head.getBoundingClientRect().top - bottom;
        head.style.position = '';
        if (gap > 0) head.style.marginTop = (-gap / (zoom || 1)).toFixed(1) + 'px';
    }
}
const followHeader = () => requestAnimationFrame(placeColsHead);
// the header changes height on its own as its parts arrive (the toolbar, the navigation row): the names were measured
// against the first, shorter one and stayed there (Ultra's review 2026-11-01)
let headerWatch = null;
function watchHeader() {
    if (!window.ResizeObserver) return;
    headerWatch = headerWatch || new ResizeObserver(followHeader);
    for (const id of ['dg-hero-band', 'reader-toolbar', 'navigation', 'top-links-container']) {
        const el = document.getElementById(id);
        if (el && !el.dataset.dgWatched) { el.dataset.dgWatched = '1'; headerWatch.observe(el); }
    }
    // ...and it also moves down without resizing (the band's top settles after the first paint), which no observer
    // reports. ponytail: three late re-measures per render cover what was seen; an observer on the band's cause if not.
    const s = document.querySelector('#sutta.dg-grid.column-view');
    if (s && !s.dataset.dgLate) { s.dataset.dgLate = '1'; [400, 1200, 3000].forEach(t => setTimeout(followHeader, t)); }
}
window.addEventListener('resize', followHeader);
window.addEventListener('scroll', followHeader, { passive: true });   // placeColsHead measures only with the header in place
// The pinned column header (.dg-cols-head, column view with 3+ texts) sits outside the article, which scrolls sideways
// on a phone: it follows that scroll. Scroll events do not bubble, so one capturing listener for every render.
document.addEventListener('scroll', e => {
    const a = e.target;
    // the article, or a range text's section.range that holds its articles (uiextra.css)
    if (!a || !(a.tagName === 'ARTICLE' || (a.tagName === 'SECTION' && a.classList.contains('range'))) || !a.parentElement || !a.parentElement.classList.contains('dg-grid')) return;
    const head = a.parentElement.querySelector(':scope > .dg-cols-head > .dg-cols-head-in');
    if (head) head.style.transform = `translateX(${-a.scrollLeft}px)`;
}, true);
// The columns' order across kinds (owner 2026-11-01: «колонки-то не должно быть привязано»): a Pali text may stand after
// a translation. Saved by the column menu and drag (home.js colApply) as the columns' keys in order; a key not in it
// (added elsewhere) goes to the end. It is only the places: the first translation stays the main one, the first
// edition the one read aloud, whatever column they stand in. Nothing saved: the Pali first, as before.
window.dgColOrder = function (keys) {
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem('dgColOrder') || '[]') || []; } catch (e) { /* private mode */ }
    const rank = k => { const i = saved.indexOf(k); return i === -1 ? 1000 + keys.indexOf(k) : i; };
    return keys.slice().sort((a, b) => rank(a) - rank(b));
};
// The edition TTS reads (voice.js): the first chosen one; its missing lines fall back to MS there too.
// Memorize and Devanagari show MS only, so they read MS (Ultra's review 2026-11-01), the same rule as edsAsked.
window.dgReadEdition = () => (isMnemonicMode(READER_MODE.modeKey) || isDualScriptMode(READER_MODE.modeKey)) ? 'ms' : getEditions()[0];

const TRANSLATORS_KEY = 'dgReadingTranslators';
function getTranslatorChoice() {
    try { const v = JSON.parse(localStorage.getItem(TRANSLATORS_KEY)); return (v && typeof v === 'object') ? v : {}; }
    catch (e) { return {}; }
}
// "&translators=..." — every translator the user has picked, for every language. Not narrowed to
// the languages being fetched on purpose: the server drops keys outside the languages it resolved
// anyway, and a language with no pick of its own keeps the priority default (translatorsForSutta),
// so this composes with any langs= set without the client having to predict which language the
// server will land on (it can't, on a cold load with no ?lang= yet).
function translatorsQueryFor() {
    const choice = getTranslatorChoice();
    const keys = Object.keys(choice).reduce((acc, lang) =>
        acc.concat(Array.isArray(choice[lang]) ? choice[lang] : []), []);
    return keys.length ? `&translators=${encodeURIComponent(keys.join(','))}` : '';
}
window.getTranslatorChoice = getTranslatorChoice;

// A shared reader link must open on the translators the sender sees. The address bar does not
// carry the user's own picks (they live in the saved set), so the recipient would get the
// project's default instead. Only languages whose translation on screen is NOT the default go
// into ?translators= (same default rule as core/search-core.js filterPreferredTranslators); the
// address bar itself stays untouched, so the sender's own mode/language switching is unaffected.
// A shared link carries exactly what is on the sender's screen (owner 2026-10-31: «поделиться прям тем конкретным, что мы
// имеем сейчас»): every translation in its line order (?translators=, the languages follow from the keys; several =
// ?mode=multi&langs=), the Pali editions (?editions=) and the Pali script (?script=). The interface language is the
// recipient's own and is not in it (?lang= named the reading language as if it were the site's).
function readerShareUrl(href) {
    if (!window._currentSlug) return href;
    let u;
    try { u = new URL(href, location.origin); } catch (e) { return href; }
    let slug = u.pathname;
    try { slug = decodeURIComponent(slug); } catch (e) { return href; }   // a malformed escape: not a text's address
    slug = slug.replace(/\/+$/, '').split('/').pop().split(':')[0];
    // the address may be a short Vinaya one (/bu-pj1, /pm): _currentSlug is its db key
    if (window.normalizeSlugToDbKey(slug) !== String(window._currentSlug).toLowerCase()) return href;
    const stack = READER_MODE.stack || [];
    const langOf = k => k.slice(0, k.indexOf('_'));
    const langs = [...new Set(stack.map(langOf))];
    ['translators', 'langs', 'lang', 'mode', 'editions', 'script'].forEach(k => u.searchParams.delete(k));
    const special = isMnemonicMode(READER_MODE.modeKey) || isDualScriptMode(READER_MODE.modeKey);
    if (special) u.searchParams.set('mode', READER_MODE.modeKey);   // memorize / devanagari: the mode is the view
    if (stack.length && !special) {
        u.searchParams.set('translators', stack.join(','));
        if (stack.length > 1) { u.searchParams.set('mode', 'multi'); u.searchParams.set('langs', langs.join(',')); }
    } else if (READER_MODE.lang) u.searchParams.set('langs', READER_MODE.lang);   // never lang: the interface is the recipient's
    // a single view says so: without it the recipient's own saved mode (Memorize...) opened (Ultra's review 2026-11-01)
    if (!special && stack.length <= 1) u.searchParams.set('mode', 'single');
    const eds = getEditions();
    if (!special && !(eds.length === 1 && eds[0] === 'ms')) u.searchParams.set('editions', eds.join(','));
    let script = '';
    try { script = (new URLSearchParams(location.search).get('script') || localStorage.getItem('selectedScript') || '').toLowerCase(); } catch (e) { /* private mode */ }
    if (script && script !== 'isopali') u.searchParams.set('script', script);
    // the view (read back by the override at the top of this file): columns or lines, variants, Pali/translation, differences
    ['view', 'variants', 'pali', 'diff', 'cols'].forEach(k => u.searchParams.delete(k));
    if (!special) {
        u.searchParams.set('view', (localStorage.getItem('viewMode') || 'alternate') === 'columns' ? 'columns' : 'lines');
        u.searchParams.set('variants', localStorage.getItem('variantVisibility') === 'visible' ? '1' : '0');
        // always, the defaults too: a recipient on "Pāḷi only" got no translation from a link that left pali= out
        u.searchParams.set('pali', localStorage.getItem('paliToggle') || 'pli-2nd');
        if (eds.length > 1) u.searchParams.set('diff', window.dgEditionsDiff() ? '1' : '0');
        // the columns as they stand, once the reader has moved them (owner 2026-11-01: «порядок конечно нужно передавать»)
        const cols = [...document.querySelectorAll('.dg-cols-head [data-col-cell]')].map(c => c.dataset.colCell);
        if (cols.length && localStorage.getItem('dgColOrder')) u.searchParams.set('cols', cols.join(','));
    }
    return u.href.replace(/%2C/gi, ',').replace(/%3A/gi, ':');   // a comma and a colon are legal in a query and read better
}
window.dgReaderShareUrl = readerShareUrl;
// Языки, которых нет в сохранённом порядке (юзер ещё не переключал), остаются в порядке сервера
// — так сохранённый порядок только переставляет "первый", а не переизобретает весь список.
function reorderColumnsByLangOrder(cols) {
    const order = getLangOrder();
    if (!order.length) return cols;
    const known = order.filter(l => cols.includes(l));
    const rest = cols.filter(l => !known.includes(l));
    return [...known, ...rest];
}

// Mode-table.json entries are pure behavior flags now (mnemonic/dualScript) — no
// per-language duplicate keys (mem/mem_en etc. are gone, see 'memorize'/'devanagari'). Language
// is a fully separate axis (?lang=/?langs=), so these checks work identically in any language.
function isMnemonicMode(modeKey) {
    return !!(window.MODE_TABLE && window.MODE_TABLE[modeKey] && window.MODE_TABLE[modeKey].mnemonic);
}
function isDualScriptMode(modeKey) {
    return !!(window.MODE_TABLE && window.MODE_TABLE[modeKey] && window.MODE_TABLE[modeKey].dualScript);
}

// Человеко-читаемые имена переводчиков (с HTML-ссылками, напр. "o" -> <a href=...>o</a>) —
// как в legacy common.js: window.siteTranslators, из /assets/js/translators.json. Это НЕ
// window.TRANSLATORS_CONFIG/translators_config.js — тот файл беднее и без ссылок, не используется
// продовым reader-rus-translations.js/indexBB.js.
// The name alone for lists and column heads: a credit line's licence link ("Bhikkhu Bodhi <a>© Wisdom…</a>") and its
// " · …" notes ("Peter Harvey · <a>introduction, notes, ©</a>") stay in the byline only; a link that IS the name keeps its text.
window.dgTrnLabel = raw => String(raw).replace(/<a[^>]*>\s*[©·][\s\S]*?<\/a>/g, '').replace(/<[^>]*>/g, '')
    .split(' · ')[0].replace(/\s+/g, ' ').trim();
window.siteTranslatorsReady = fetch('/assets/js/translators.json')
    .then(r => r.ok ? r.json() : {})
    .then(data => { window.siteTranslators = data; return data; })
    .catch(() => { window.siteTranslators = {}; return {}; });

let language = "pli-2nd";

if (homeButton) {
    homeButton.addEventListener("click", () => {
      document.location.search = "";
    });
}

// ==========================================
// ГЛОБАЛЬНЫЕ ФУНКЦИИ ЯЗЫКА И ИНТЕРФЕЙСА
// ==========================================

// #language-button is shared between the reader and the results page (search/index.html), and
// toggleThePali() below re-clones+rebinds it on every buildSutta() call — so after visiting the
// reader even once, its click handler is THIS module's, permanently, even once you navigate back
// to results (SPA, no reload). Hardcoding suttaArea (module-level const, always #sutta) meant
// that handler kept toggling the reader's own (now display:none) content instead of #search-pane
// — the button looked identical but silently did nothing on the results page (owner: "если
// перехожу в поиск из Ридера, переключение языков в результатах больше не работает"). Resolving
// the target at CLICK time by current page state, instead of trusting which DOM node the button
// happens to be, fixes it regardless of how many times it's been cloned. langswitch.js's own
// #search-pane-scoped toggle (bound once, at initial page load, to whatever node was original)
// still works standalone as long as the reader is never visited in that session; this makes the
// reader's handler correct too once it inevitably takes over.
function langToggleTarget() {
    return document.body.classList.contains('dg-state-results')
        ? document.getElementById('search-pane')
        : suttaArea;
}

// НЕ window.showPaliEnglish — то же имя определяет и legacy switchView.js (без учёта
// column-view), а он подключён с defer и выполняется ПОСЛЕ этого файла (megareader.js без
// defer, выполняется синхронно раньше) — переопределил бы это присваивание и терялось бы
// восстановление column-view при возврате в общий режим (Alt+Z/Space), настройка 1/2 колонки
// "забывалась". switchView.js трогать нельзя — легаси, поэтому просто другое имя.
window.showPaliAndTranslation = function() {
    const target = langToggleTarget();
    if (target) {
        target.classList.remove("hide-pali", "hide-english", "hide-russian");
        const savedMode = localStorage.getItem('viewMode') || 'alternate';
        if (savedMode === 'columns') target.classList.add('column-view');
    }
};

window.showEnglish = function() {
    const target = langToggleTarget();
    // A text with no translation (most of the Vinaya in ru) would go blank: keep the Pali shown,
    // the stored preference stays for the next text that has one.
    if (target && !target.querySelector('.quote:not(.pli-lang)')) return window.showPaliAndTranslation();
    if (target) {
        target.classList.add("hide-pali");
        target.classList.remove("hide-english", "hide-russian", "column-view");
    }
};

window.showPali = function() {
    const target = langToggleTarget();
    if (target) {
        target.classList.remove("hide-pali");
        target.classList.add("hide-english", "hide-russian");
        // several editions keep their columns with the translations hidden (the grid is redrawn without them)
        if (!(target.classList.contains('dg-eds') && (localStorage.getItem('viewMode') || 'alternate') === 'columns')) target.classList.remove('column-view');
    }
};

window.setLanguage = function(lang) {
    // an editions grid drawn with (or without) the translations' columns: only a real change draws it again
    // only while the reader is the target: on Search Results it fetched and retitled the hidden text
    const gridStale = suttaArea && langToggleTarget() === suttaArea && suttaArea.classList.contains('dg-eds') && suttaArea.dataset.gridPaliOnly !== undefined
        && (suttaArea.dataset.gridPaliOnly === '1') !== (lang === 'pli');
    // The line being read stays where it is on the screen while the other language appears or goes (the PHP reader did
    // this; without it the text jumped by a screen and the place was lost - owner 2026-11-02)
    const keep = !gridStale && !(window.dgHolding && window.dgHolding()) && window.captureReadingAnchor ? window.captureReadingAnchor() : null;
    if (lang === "pli-2nd") window.showPaliAndTranslation();
    else if (lang === "pli") window.showPali();
    else if (lang === "2nd") window.showEnglish();
    if (keep && window.restoreReadingAnchor) {
        // our own scroll, not the reader's: the auto-hiding header stays as it was (owner: it must not come out on a switch)
        window.dgScrollingTo = -1;
        window.restoreReadingAnchor(keep);
        window.dgKeepHeader(null);
        setTimeout(() => { if (window.dgScrollingTo === -1) window.dgScrollingTo = 0; }, 400);
    }
    // an editions grid counts the translations' columns: Pāḷi only and back draw it again, in place
    if (gridStale && window._currentSlug && typeof window.buildSutta === 'function') {
        const anchor = window.captureReadingAnchor && window.captureReadingAnchor();
        window.dgKeepHeader(window.buildSutta(window._currentSlug).then(() => { if (anchor && window.restoreReadingAnchor) window.restoreReadingAnchor(anchor, true); }));
    }
};

window.toggleThePali = function() {
    const storageKey = "paliToggle";
    // Owner: memorize (mnemonic) and devanagari (dualScript) — the main line IS the mode, hiding
    // it defeats the point, so "2nd" (hide-pali) is dropped from the reachable states; the button
    // only ever toggles the second (reference Pali / ISO-Latin) line. Same lock as home.js's
    // dgPaliLockedReaderMode() (.dg-lpill click handler) — this is the OTHER path to the same
    // toggle, the hidden legacy #language-button that Alt+Z/Alt+Space (settings.js) still clicks.
    const isPaliLocked = isMnemonicMode(READER_MODE.modeKey) || isDualScriptMode(READER_MODE.modeKey);
    const modes = isPaliLocked ? ["pli-2nd", "pli"] : ["pli-2nd", "pli", "2nd"];
    const defaultMode = "pli-2nd";
    const languageButton = document.getElementById("language-button");
    if (!languageButton) return;

    if (!localStorage.getItem(storageKey)) {
        localStorage.setItem(storageKey, defaultMode);
    }
    // Self-heal a "2nd" preference saved before this mode became pali-locked (or from a non-locked
    // mode) — never apply hide-pali while locked.
    if (isPaliLocked && localStorage.getItem(storageKey) === "2nd") {
        localStorage.setItem(storageKey, "pli");
    }
    window.language = localStorage.getItem(storageKey);
    // Owner: "видимость пали/перевода сбрасывается, всегда показывает оба" — this function ran
    // on every buildSutta() (fresh load, mode switch, next/prev text...) but only ever REBOUND
    // the click listener for the NEXT click; it read the stored mode into window.language and
    // stopped there, never applying it to the freshly-rendered DOM. The pill's own label synced
    // correctly (dgSyncLangPill reads localStorage directly), so it visibly disagreed with the
    // actual text on screen — pill said "off", translation stayed visible until the user clicked
    // again. Apply the stored preference to THIS render too, not just future ones.
    window.setLanguage(window.language);

    const newButton = languageButton.cloneNode(true);
    languageButton.parentNode.replaceChild(newButton, languageButton);

    newButton.addEventListener("click", () => {
        let currentMode = localStorage.getItem(storageKey) || defaultMode;
        let nextIndex = (modes.indexOf(currentMode) + 1) % modes.length;
        let nextMode = modes[nextIndex];

        const applyChange = () => {
            localStorage.setItem(storageKey, nextMode);
            window.language = nextMode;
            localStorage.setItem("dg_localSettingsTimestamp", Date.now().toString());

            // setLanguage, not the bare show*(): it keeps the line being read in its place (Alt+Z/Alt+Space lost it,
            // 8 lines off after a full cycle; found by a Gemini review 2026-12-09) and redraws an editions grid
            window.setLanguage(nextMode);

            if (typeof window.syncSettingsToCloud === "function") {
                window.syncSettingsToCloud().then(() => {
                    if (typeof window.dg_settingsChanged !== 'undefined') {
                        window.dg_settingsChanged = false;
                    }
                });
            }
        };

        if (typeof window.runWithTransition === "function") window.runWithTransition(applyChange);
        else applyChange();
    });
};

window.setupVariantVisibility = function() {
    // Two eyes, one state (localStorage.variantVisibility): this one is the reader's; the results' eye
    // (#toggle-variants-results, search-render.js - this file is not loaded on the results page) hides through
    // body.dg-novar, so it is kept in step here too, with both icons (owner 2026-11-07, Trello YjPfhcp0).
    const buttons = ["toggle-variants"].map(id => document.getElementById(id)).filter(Boolean);
    if (!buttons.length) return;

    const eyeIcon = "/assets/svg/eye.svg";
    const eyeSlashIcon = "/assets/svg/eye-slash.svg";

    function applyState(state) {
        document.querySelectorAll(".variant").forEach((el) => {
            if (state === "hidden") el.classList.add("hidden-variant");
            else el.classList.remove("hidden-variant");
        });
        document.body.classList.toggle("dg-novar", state === "hidden");
        ["toggle-variants", "toggle-variants-results"].forEach((id) => {
            const iconImage = document.querySelector("#" + id + " img");
            if (!iconImage) return;
            iconImage.setAttribute("src", state === "hidden" ? eyeSlashIcon : eyeIcon);
            iconImage.classList.toggle("fa-eye-slash", state === "hidden");
            iconImage.classList.toggle("fa-eye", state !== "hidden");
        });
    }

    applyState(localStorage.getItem("variantVisibility") || "hidden");

    const toggle = function(e) {
        if (e) e.preventDefault();
        const next = (localStorage.getItem("variantVisibility") || "hidden") === "hidden" ? "visible" : "hidden";
        localStorage.setItem("variantVisibility", next);
        applyState(next);
        if (window.DgSearchRender && typeof window.DgSearchRender.redraw === "function") window.DgSearchRender.redraw();
        if (typeof window.dgRenderResultHeader === "function") window.dgRenderResultHeader();
        if (typeof showBubbleNotification === "function") {
            showBubbleNotification(window.dgUiRu && window.dgUiRu() ? (next === "hidden" ? "Варианты выключены" : "Варианты включены") : (next === "hidden" ? "Variants Off" : "Variants On"));
        }
        if (typeof window.refreshQuickSettings === "function") window.refreshQuickSettings();
    };
    buttons.forEach((b) => { b.onclick = toggle; });

    if (!window._variantHotkeySetup) {
        document.addEventListener("keydown", (event) => {
            if (event.altKey && event.code === "KeyV") {
                const currentBtn = buttons.find((b) => b.offsetParent) || buttons[0];
                if (currentBtn) currentBtn.click();
            }
        });
        window._variantHotkeySetup = true;
    }
};
// dataObjects: произвольный список параллельных {segmentId: text} объектов, которые нужно
// слить в лок-степе с htmlData (paliData, varData, плюс по одному на каждую языковую колонку) —
// N-арная замена старой версии, где было ровно paliData/transData/varData/engTransData.
// Speed: a text page arrives with the text already in #sutta[data-ssr] (dg-fastify.js textBodyHtml, this
// file's markup for the default view). When this render is the same markup, the server's nodes stay: no
// second paint of the whole text, so the page's largest paint is the first one. Anything different (saved
// mode, language, translators, closed warning...) is swapped in as before. Only the first render checks.
function keepServerText(html) {
    if (!suttaArea || suttaArea.dataset.ssr !== '1') return false;
    suttaArea.dataset.ssr = 'done'; // stays: home.css shows #sutta[data-ssr] during the cold-load busy state
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const norm = s => s.replace(/\s+/g, ' ').replace(/> </g, '><').trim();
    const cur = suttaArea.cloneNode(true);
    cur.querySelector('#top-links-container')?.removeAttribute('style'); // the pinned row's offset, set on load
    cur.querySelectorAll('script').forEach(s => s.remove()); // the server's one-line padding call
    cur.querySelectorAll('style').forEach(s => s.remove()); // the server's variants-hidden rule
    // the title line's speaker and link icons the server draws (reader/common.js addIconsTo01 adds them after this render)
    cur.querySelectorAll('.title-play-btn').forEach(b => b.remove());
    cur.querySelectorAll('a.copy-Link-special').forEach(a => {
        a.innerHTML = ''; a.classList.remove('copy-Link-special', 'trn-title-icon');
        const start = document.createElement('a'); start.className = 'text-decoration-none copyLink copyLink-start'; start.setAttribute('role', 'none');
        a.parentNode.insertBefore(start, a.parentNode.firstChild);
    });
    // The warning depends on this browser (its × after 10 views, gone once closed): compared without it,
    // then only that box is swapped, so a returning reader keeps the server's text too.
    const warn = [...tpl.content.children].find(e => e.classList.contains('warning-container')); // :scope matches nothing in a fragment
    if (warn) warn.remove();
    cur.querySelector(':scope > .warning-container')?.remove();
    window.dgServerTextKept = norm(tpl.innerHTML) === norm(cur.innerHTML);
    if (!window.dgServerTextKept && window.__dgSsrDebug) { const a = norm(tpl.innerHTML), b = norm(cur.innerHTML); let i = 0; while (i < a.length && a[i] === b[i]) i++; window.__dgSsrDiff = [a.slice(Math.max(0, i - 120), i + 200), b.slice(Math.max(0, i - 120), i + 200)]; } // test hook (window.__dgSsrDebug)
    if (window.dgServerTextKept) {
        const live = suttaArea.querySelector(':scope > .warning-container');
        if (live && warn) { if (norm(live.outerHTML) !== norm(warn.outerHTML)) live.replaceWith(warn); }
        else if (live) live.remove();
        else if (warn) suttaArea.querySelector(':scope > #top-links-container')?.after(warn);
    }
    return window.dgServerTextKept;
}

// sparseObjects: maps where a missing segment means "not in this source" and must stay missing (the other Pali editions:
// undefined draws "—"); they are joined like the rest, so a couplet carries its second line in every edition column too.
window.mergeGathas = function(htmlData, dataObjects, sparseObjects) {
    const originalSegments = Object.keys(htmlData);
    if (localStorage.getItem("mergeGathas") === "false") return originalSegments;

    const processedSegments = [];
    for (let i = 0; i < originalSegments.length; i++) {
        let segment = originalSegments[i];

        dataObjects.forEach(obj => { if (obj[segment] === undefined) obj[segment] = ""; });

        let nextSegment = originalSegments[i + 1];

        if (htmlData[segment] && htmlData[segment].includes('verse-line') &&
            nextSegment && htmlData[nextSegment] && htmlData[nextSegment].includes('verse-line')) {

            let [nextOpen, nextClose] = htmlData[nextSegment].split(/{}/);
            if (!nextOpen.includes('<p>')) {
                const toLower = (str) => {
                    if (!str) return "";
                    if (str.match(/^["“'‘]?(I\b|I'|O\b|О\b)/)) return str;
                    return str.charAt(0).toLowerCase() + str.slice(1);
                };

                dataObjects.forEach(obj => {
                    if (obj[nextSegment]) obj[segment] = (obj[segment] || "").trim() + " " + toLower(obj[nextSegment].trim());
                });
                // An edition's couplet showed only its first line, and Differences marked the second as missing (owner
                // 2026-11-05, Trello BPYP00Xv, sn35.229 BJT: «avijjā ca virājitā» lit up though BJT has it).
                (sparseObjects || []).forEach(obj => {
                    const a = obj[segment], b = obj[nextSegment];
                    if (b === undefined || !String(b).trim()) return;
                    obj[segment] = (a !== undefined && String(a).trim()) ? String(a).trim() + " " + toLower(String(b).trim()) : String(b).trim();
                });

                let [currOpen, currClose] = htmlData[segment].split(/{}/);
                htmlData[segment] = (currOpen || '') + "{}" + (nextClose || '');

                processedSegments.push(segment);
                i++;
                continue;
            }
        }
        processedSegments.push(segment);
    }
    return processedSegments;
};

// Highlighting of the ?s= words, blind to diacritics the way the search is: the index folds ā->a, ṁ->m,
// ñ->n, ṭ->t ... and ё->е, so "satipatthana" finds and marks "satipaṭṭhāna". The fold keeps the text
// length (one character in, one out), so the offsets found in the folded copy address the real text.
const FIND_FOLD_CACHE = {};
function foldFindChar(ch) {
    let folded = FIND_FOLD_CACHE[ch];
    if (folded === undefined) {
        const stripped = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
        folded = stripped.length === 1 ? stripped : ch.toLowerCase();
        if (folded.length !== 1) folded = ch;
        if (folded === 'ё') folded = 'е';
        FIND_FOLD_CACHE[ch] = folded;
    }
    return folded;
}
function foldForFind(text) { return text.replace(/[A-Z\u0080-\uFFFF]/g, foldFindChar); }

// ?s= comes from the address, so it is anyone's regex. A repeated group that itself repeats or
// alternates — (.|.)*, (a+)+, ((ab)*)+ — backtracks exponentially: one segment alone can hang the
// tab, so such a pattern is matched literally. Escapes and [classes] are neutralised first, so
// bhikkh\w+, dukkh.*, (?:a|b) and [aā]nanda still highlight as regexes.
function isSlowRegex(src) {
    const s = src.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, 'x');
    const groups = []; // per open group: does its body repeat or alternate?
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (c === '(') groups.push(false);
        else if (c === ')') {
            const risky = groups.pop();
            if (risky && /[*+{]/.test(s[i + 1] || '')) return true;
            if (risky && groups.length) groups[groups.length - 1] = true;
        } else if (groups.length && /[*+{|]/.test(c)) groups[groups.length - 1] = true;
    }
    return false;
}
// Polynomial ones (.*.*\d: 9 s over dn1) pass the check above but cost per segment, so the regex
// gets a time budget for the whole text; once spent, the rest is matched literally.
const FINDER_REGEX_BUDGET_MS = 200;

let finderCache = { finder: null, fn: null };
function finderHighlighter(finder) {
    if (finderCache.finder === finder) return finderCache.fn;
    const wrap = match => `<b class='match finder'>${match}</b>`;
    // A plain word is matched the way search matches it: punctuation between its letters in the
    // text is ignored ("evaṁ bhikkhave" → "evaṁ, bhikkhave", core/search-core.js punctTolerantPattern).
    // A broken ("sati(") or too slow regex is matched this way too, its characters taken literally.
    const literal = new RegExp(Array.from(foldForFind(finder))
        .map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[,;:!"\'“”‘’«»]*'), 'gi');
    const literalFn = text => {
        const haystack = foldForFind(text);
        let out = '', last = 0, hit;
        literal.lastIndex = 0;
        while ((hit = literal.exec(haystack)) !== null) {
            if (hit[0].length === 0) { literal.lastIndex++; continue; }
            out += text.slice(last, hit.index) + wrap(text.slice(hit.index, hit.index + hit[0].length));
            last = hit.index + hit[0].length;
        }
        return last === 0 ? text : out + text.slice(last);
    };
    let fn = literalFn;
    if (/[.*+?^${}()|[\]\\]/.test(finder) && !isSlowRegex(finder)) {
        // A regex keyword stays as typed, matched against the raw text (exactly as before).
        let regex = null;
        try { regex = new RegExp(finder, 'gi'); } catch (e) { /* invalid — literal */ }
        let spent = 0;
        if (regex) fn = text => {
            if (spent > FINDER_REGEX_BUDGET_MS) return literalFn(text);
            const t0 = performance.now();
            const out = text.replace(regex, wrap);
            spent += performance.now() - t0;
            return out;
        };
    }
    finderCache = { finder, fn };
    return fn;
}

// Punctuation off: the reader's own choice, or - nothing chosen yet - Memorize and Devanagari by default. That default is
// the mode's only: it used to be SAVED the first time one of them opened, and every text in every mode then showed " | "
// for its full stops (owner 2026-11-07, his tablet, after Memorize on an10.69).
window.dgPunctOff = function () {
    const v = localStorage.getItem('removePunct');
    if (v !== null) return v === 'true';
    const k = window.READER_MODE && READER_MODE.modeKey;
    return !!k && (isMnemonicMode(k) || isDualScriptMode(k));
};
window.applyRemovePunct = function(dataObj, segment) {
    if (window.dgPunctOff() && dataObj && dataObj[segment] !== undefined) {
        dataObj[segment] = dataObj[segment].replace(/[-—–]/g, ' ')
                                           .replace(/[:;“”‘’,"']/g, '')
                                           .replace(/[.?!]/g, ' | ');
    }
};

// === MEMORIZE MODE — first-letter mnemonic ===
// Ported from prod's read/js/memorize.js (преобразоватьТекст) — reduces each Pali word down to
// its first letter, wrapping it in a clickable/hoverable .mem-trigger that reveals the full
// word in a popup bubble (showBubble below). Numbers and punctuation are kept mostly intact
// (split out so they don't get swallowed as "words").
function transformToMnemonic(rawText) {
    const lines = rawText.split('\n');
    const result = lines.map(line => {
        const spaced = line
            .replace(/"/g, ' " ').replace(/—/g, ' — ').replace(/“/g, ' “ ')
            .replace(/‘/g, " ‘ ").replace(/\?/g, " ? ").replace(/,/g, " , ")
            .replace(/\./g, " . ").replace(/:/g, " : ").replace(/;/g, " ; ");
        const words = spaced.split(/\s+/).map(word => {
            if (word.match(/\p{N}/u)) return word.replace(/[^\p{N}\-]/gu, '');
            const firstLetter = word.match(/^\p{L}/u);
            if (firstLetter) {
                const cleanWord = word.replace(/['"“‘]/g, '');
                return `<span class="mem-trigger" lang="pi" data-word="${cleanWord}" `
                    + `onclick="showBubble(this, event)" onmouseenter="handleBubbleHover(this, event)" `
                    + `onmouseleave="handleBubbleLeave(this, event)">${firstLetter[0]}</span>`;
            }
            const symbol = word.match(/^[\p{M}\p{N}\p{S}\p{P}]/u);
            return symbol ? symbol[0] : '';
        });
        const joined = words.join(' ')
            .replace(/ \?/g, '?').replace(/“ /g, '').replace(/ ,/g, ', ')
            .replace(/ \. /g, '. ').replace(/ : /g, ': ').replace(/ ; /g, '; ')
            .replace(/ ‘ /g, ' ');
        return joined.replace(/(\d+)[.,;:]/g, '$1');
    });
    return result.join('\n');
}

// === MEMORIZE MODE — word-reveal bubble ===
// Same interaction as prod: click/tap pins the bubble open (and forwards a mouseup+click into
// it so the dictionary lookup fires on the revealed word, same as selecting text normally);
// hover (mouse only, not touch — touchstart sets lastMemoTouchTime so a phantom hover from the
// tap itself doesn't also open/close it) shows it temporarily and closes on mouseleave.
let memHoverTimeout;
let lastMemoTouchTime = 0;
document.addEventListener('touchstart', () => { lastMemoTouchTime = Date.now(); }, { capture: true, passive: true });

window.showBubble = function (element, event, isHover = false) {
    if (event) event.stopPropagation();
    const now = Date.now();
    const isTouch = (now - lastMemoTouchTime < 500);

    if (element.classList.contains('mem-active')) {
        if (isHover) { clearTimeout(memHoverTimeout); return; }
        const openedAt = parseInt(element.dataset.openedAt || '0', 10);
        if (isTouch && (now - openedAt < 300)) return;
        const existingBubble = document.querySelector('.mem-bubble');
        if (existingBubble) {
            existingBubble.dataset.pinned = 'true';
            const range = document.createRange();
            range.selectNodeContents(existingBubble);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            existingBubble.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
            existingBubble.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
            return;
        }
    }

    if (isHover && isTouch) return;
    window.removeBubbles();

    const word = element.getAttribute('data-word');
    if (!word) return;

    element.classList.add('mem-active');
    element.dataset.openedAt = now.toString();

    const bubble = document.createElement('div');
    bubble.className = 'mem-bubble tts-ignore pli-lang';
    bubble.dataset.pinned = isHover ? 'false' : 'true';
    bubble.setAttribute('lang', 'pi');
    const parentSegment = element.closest('[id]');
    if (parentSegment) bubble.dataset.segmentId = parentSegment.id;
    bubble.innerText = word;

    bubble.addEventListener('mouseenter', () => { clearTimeout(memHoverTimeout); });
    bubble.addEventListener('mouseleave', () => {
        if (bubble.dataset.pinned === 'false') window.removeBubbles();
    });

    document.body.appendChild(bubble);

    const rect = element.getBoundingClientRect();
    const bubbleRect = bubble.getBoundingClientRect();
    const scrollX = window.scrollX || window.pageXOffset;
    const scrollY = window.scrollY || window.pageYOffset;
    const triggerCenter = rect.left + (rect.width / 2);
    let leftPos = triggerCenter - (bubbleRect.width / 2);
    const padding = 10;
    if (leftPos < padding) leftPos = padding;
    if (leftPos + bubbleRect.width > window.innerWidth - padding) leftPos = window.innerWidth - bubbleRect.width - padding;

    // Rects/scroll are screen px; style px get multiplied by the page zoom again (dg-apps#40).
    const z = (window.dgZoom ? window.dgZoom() : 1);
    bubble.style.left = (leftPos + scrollX) / z + 'px';
    bubble.style.top = (rect.top + scrollY) / z + 'px';
    bubble.style.setProperty('--arrow-x', (triggerCenter - leftPos) / z + 'px');

    requestAnimationFrame(() => bubble.classList.add('visible'));
};

window.handleBubbleHover = function (element, event) { window.showBubble(element, event, true); };

window.handleBubbleLeave = function () {
    const isTouch = (Date.now() - lastMemoTouchTime < 500);
    if (isTouch) return;
    memHoverTimeout = setTimeout(() => {
        const bubble = document.querySelector('.mem-bubble');
        if (bubble && bubble.dataset.pinned === 'true') return;
        window.removeBubbles();
    }, 200);
};

window.removeBubbles = function () {
    const selection = window.getSelection();
    let shouldClearSelection = false;
    if (selection && selection.rangeCount > 0) {
        let node = selection.anchorNode;
        if (node && node.nodeType === 3) node = node.parentNode;
        if (node && node.closest('.mem-bubble')) shouldClearSelection = true;
    }
    document.querySelectorAll('.mem-bubble').forEach(el => el.remove());
    document.querySelectorAll('.mem-trigger.mem-active').forEach(el => {
        el.classList.remove('mem-active');
        el.removeAttribute('data-opened-at');
    });
    if (shouldClearSelection) selection.removeAllRanges();
};

document.addEventListener('click', (event) => {
    if (event.target.closest('.mem-bubble')) return;
    window.removeBubbles();
});
// Scroll fires every frame: only do the work when a memorize bubble is actually open (a live
// collection, its length is cached between DOM changes, unlike querySelectorAll over a long text).
const memBubblesOpen = document.getElementsByClassName('mem-bubble');
document.addEventListener('scroll', () => { if (memBubblesOpen.length) window.removeBubbles(); }, true);

// Voice and the external-links dropdown are permanent header items. Their markup is present in the
// static toolbar on a cold load; the generated copy replaces it when the text is ready. The dropdown
// moves as ONE item, so its links never spill back into the toolbar. Layout is decided by measuring:
// 1) everything beside the icons and contents pill; 2) links on their own row; 3) the pill after them.
let dgLastScLink = '';
function dgExternalLinksStatus() {
    const isRu = window.isRuPath || document.documentElement.lang === 'ru';
    return `<span class="dg-external-links-status">${isRu ? 'Загрузка…' : 'Loading…'}</span>`;
}
function dgCloseExternalLinks(except) {
    document.querySelectorAll('.dg-external-links.is-open').forEach(function (dropdown) {
        if (dropdown === except) return;
        dropdown.classList.remove('is-open');
        dropdown.querySelector('.dg-external-links-toggle')?.setAttribute('aria-expanded', 'false');
        const menu = dropdown.querySelector('.dg-external-links-menu');
        if (menu) menu.hidden = true;
    });
}
document.addEventListener('click', function (event) {
    const toggle = event.target.closest('.dg-external-links-toggle');
    if (toggle) {
        const dropdown = toggle.closest('.dg-external-links');
        const willOpen = !dropdown.classList.contains('is-open');
        dgCloseExternalLinks(dropdown);
        dropdown.classList.toggle('is-open', willOpen);
        toggle.setAttribute('aria-expanded', String(willOpen));
        const menu = dropdown.querySelector('.dg-external-links-menu');
        menu.hidden = !willOpen;
        // kept on the screen whatever the text size: at 150 % on a desktop it hung 15 px past the left edge (2026-11-14 zoom
        // matrix). Moved by the overflow, in its own (zoomed) pixels.
        menu.style.marginLeft = '';
        if (willOpen) {
            const z = (window.dgZoom && window.dgZoom()) || 1;
            // the CSS max-width (100vw - 24px) is zoomed too: at the phone's 110 % the menu came out 427 px on a 412 px
            // screen and no shift could keep it whole (owner 2026-11-17, the end of a text: «4NT» cut to «NT»)
            // the screen's width is clientWidth: a phone's innerWidth grows with whatever sticks out, the menu itself included
            // (the columns view at 150 %: 456 on a 360 screen, so the menu «fit» it and stayed 96 px past the edge)
            const vw = document.documentElement.clientWidth || window.innerWidth;
            const cap = Math.floor((vw - 24) / z);   // and the CSS min-width (220px) must not outgrow it
            menu.style.maxWidth = `${cap}px`; menu.style.minWidth = `${Math.min(220, cap)}px`;
            const r = menu.getBoundingClientRect();
            const dx = r.left < 8 ? 8 - r.left : r.right > vw - 8 ? vw - 8 - r.right : 0;
            // a margin, not a transform: a transformed box still widens the page by where it stood (a phone's page
            // scrolled 12 px sideways with the menu itself on the screen)
            if (dx) menu.style.marginLeft = `${(dx / z).toFixed(1)}px`;
            // the one at the end of a text opens upwards: a button near the top of the screen left its first links above it
            if (r.top < 0 || r.bottom > window.innerHeight) menu.scrollIntoView({ block: 'nearest' });
        }
        return;
    }
    if (event.target.closest('.dg-external-links-menu a')) dgCloseExternalLinks();
    else if (!event.target.closest('.dg-external-links')) dgCloseExternalLinks();
});
document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    const open = document.querySelector('.dg-external-links.is-open');
    dgCloseExternalLinks();
    open?.querySelector('.dg-external-links-toggle')?.focus();
});
function dgPrepareReaderLinks() {
    dgLastScLink = '';
    dgCloseExternalLinks();
    document.querySelectorAll('#reader-toolbar .voice-link, #top-links-container .voice-link').forEach(function (voice) {
        voice.removeAttribute('data-slug');
    });
    document.querySelectorAll('#reader-toolbar .dg-external-links-menu, #top-links-container .dg-external-links-menu').forEach(function (menu) {
        menu.innerHTML = dgExternalLinksStatus();
    });
}
// The reader header is laid out by CSS alone (search/css/home.css, "Reader header"): the external-links dropdown, the
// icons, the bell and the contents pill are in the page from the first paint and stay where they are (owner
// 2026-10-31: the header appears at once in its final form; only the contents label and prev/next fill in). A render
// refills the dropdown's menu and adds a text's extra header link (Vinaya "Final") after it; nothing is moved or
// measured, so nothing jumps.
function dgPlaceReaderLinks() {
    const bar = document.getElementById('reader-toolbar');
    const top = document.getElementById('top-links-container');
    if (!bar) return;
    const fresh = document.createElement('div');
    fresh.innerHTML = dgLastScLink;
    const menu = bar.querySelector('.dg-external-links-menu');
    const freshMenu = fresh.querySelector('.dg-external-links-menu');
    if (menu && freshMenu) menu.innerHTML = freshMenu.innerHTML;
    // the toggle's label in the page's language only (the static one carries both, CSS shows one; same text on screen)
    const toggle = bar.querySelector('.dg-external-links-toggle'), freshToggle = fresh.querySelector('.dg-external-links-toggle');
    if (toggle && freshToggle && toggle.innerHTML !== freshToggle.innerHTML) toggle.innerHTML = freshToggle.innerHTML;
    Array.from(bar.querySelectorAll('.dg-header-extra')).forEach(function (stale) { stale.remove(); });
    const dropdown = bar.querySelector('.dg-external-links');
    Array.from(fresh.querySelectorAll('.dg-header-link')).filter(function (a) { return !a.classList.contains('dg-external-links'); })
        .reverse().forEach(function (a) { a.classList.add('dg-header-extra'); if (dropdown) dropdown.after(a); });
    if (top) { top.innerHTML = ''; top.style.display = 'none'; }
    if (typeof window.dgApplyHeaderPadding === 'function') window.dgApplyHeaderPadding();
}
// ext-links.js comes after the reader has started (it does not wait for it): fill the open text's menu again
document.addEventListener('dg-ext-links', function () {
    if (!window.dgExtLinksArgs || !dgLastScLink) return;
    const fresh = document.createElement('div');
    const was = window.dgExtLinksHtml, html = window.generateThirdPartyLinks.apply(null, window.dgExtLinksArgs);
    if (was && html !== was) dgLastScLink = dgLastScLink.replace(was, html);   // a later dgPlaceReaderLinks keeps them
    fresh.innerHTML = html;
    const freshMenu = fresh.querySelector('.dg-external-links-menu');
    document.querySelectorAll('#reader-toolbar .dg-external-links-menu').forEach(function (menu) { if (freshMenu) menu.innerHTML = freshMenu.innerHTML; });
});
// reader/common.js syncTOC calls this when the pill's label changes: the layout no longer depends on it
window.dgRefitReaderHeader = function () {};

window.generateThirdPartyLinks = function(slug, slugReady, texttype, translator) {
    // remembered so the menu can be filled again when ext-links.js arrives (the reader does not wait for it)
    window.dgExtLinksArgs = [slug, slugReady, texttype, translator];
    // one row per text from ext-links.js (scripts/build-ext-links.js): [DPR loc, tipitaka.lk code, on TBW, theravada.ru page, buddhadust page, 84000.org volume.item]
    const id = slug.split('&')[0].toLowerCase();
    let ext = (window.dgExtLinks && window.dgExtLinks[id]) || [];
    // An app built before ext-links.js takes this file from the site but not that one: its page still loads the old tables
    if (!window.dgExtLinks) {
        const find = (name, key) => { try { const t = eval(name), r = t.find((x) => (Array.isArray(x) ? x[0] : x) === key); return r === undefined ? '' : (Array.isArray(r) ? r[1] : 1); } catch (e) { return ''; } };
        ext = [find('dprLinksData', id), find('bjtLinksData', id), find('tbwLinksData', slug) ? 1 : '', find('thruLinksData', slug), ''];
    }
    // No "Voice"/«Голос» link here any more (owner 2026-10-31): the speaker on the translation's
    // own title line (reader/common.js addIconsTo01) is the way to start listening, one per
    // translation, and the header keeps the space.
    // Each site with the Pali editions it gives, shown as the same short plates the reader and settings use (owner
    // 2026-11-01). Order (owner 2026-11-28): sites with Pali first, more editions first, then by our order of editions
    // (Thai, Sri Lankan, Burmese, MS05, MS, PTS); then the sites with translations only, alphabetically (no line between, owner).
    const links = [];
    const add = (name, html, codes) => links.push({ name, codes: codes || [], html: html.replace('>' + name + '<', '>' + name + eds(...(codes || [])) + '<') });
    const eds = (...codes) => codes.length ? `<span class="dg-link-eds">${codes.map(c => `<span>${c}</span>`).join('')}</span>` : '';
    // their look set here, not in a stylesheet: an edited stylesheet would turn the reader's critical CSS stale
    if (!document.getElementById('dg-link-eds-css')) document.head.insertAdjacentHTML('beforeend', '<style id="dg-link-eds-css">' +
        '.dg-external-links-menu .dg-link-eds{display:inline-flex;gap:4px;margin-left:auto}' +
        '.dg-external-links-menu .dg-link-eds span{padding:0 4px;border:1px solid var(--dg-border-strong,#ccc);border-radius:4px;font-size:10px;font-weight:600;letter-spacing:.04em;line-height:1.5;color:var(--dg-text-muted,#777)}</style>');

    if (typeof get4ntUrl === 'function') {
        const url4nt = get4ntUrl(slug);
        if (url4nt) {
            const onlineUrl4nt = url4nt.replace(/^\/4nt/, 'https://s.dhamma.gift');
            add('4NT', `<a target="_blank" class="s4ntLink sc-ext-link mirror-link" title="s.4nt.org" href="${onlineUrl4nt}" data-local="${url4nt}">4NT</a>`, ['SR', 'BJT', 'VRI', 'MS']);
        }
    }
    if (ext[0]) add('Digital Pali Reader', `<a target="_blank" class="sc-ext-link" title="Thai and Myanmar Editions at DPR" href="https://d.dhamma.gift/_dprhtml/index.html?loc=${ext[0]}">Digital Pali Reader</a>`, ['SR', 'VRI']);
    if (ext[1]) add('Tipitaka.lk', `<a target="_blank" class="sc-ext-link" title="Buddha Jayanti Tipiṭaka at tipitaka.lk" href="https://open.tipitaka.lk/latn/${ext[1]}">Tipitaka.lk</a>`, ['BJT']);
    add('SuttaCentral', `<a target="_blank" class="sc-ext-link" title="SuttaCentral.net" href="https://suttacentral.net/${slug}">SuttaCentral</a>`, ['MS']);
    // the Siam Rath edition and its Thai translation at 84000.org, by volume and item (configs/reader/84000.json); 84000.org
    // links every sutta to dhamma.gift (2026-12-28)
    if (ext[5]) { const [book, item] = String(ext[5]).split('.'); add('84000.org', `<a target="_blank" class="sc-ext-link" title="Siam Rath Tipiṭaka and its Thai translation at 84000.org" href="https://84000.org/tipitaka/pitaka_item/sutta_item.php?book=${book}&item=${item}">84000.org</a>`, ['SR']); }
    // The Buddha's Words: always the site itself, our /bw mirror is gone (owner 2026-11-24: the link stays, only the copy had to go)
    if (ext[2]) {
        const book = (slug.match(/^[a-z]+/) || [""])[0];
        add('The Buddha’s Words', `<a target="_blank" class="sc-ext-link" title="TheBuddhasWords.net" href="https://thebuddhaswords.net/${book}/${slug}.html">The Buddha’s Words</a>`, ['MS']);
    }
    // Michael Olds' own translation (his list: buddhadust.net/dhamma-vinaya/bd/dhamma-vinaya.htm)
    // and the Pali beside it: his own page per sutta (from the BJT, one click from the translation) and, since 2026-11-24, the
    // Chaṭṭha Saṅgāyana and the printed Mahāsaṅgīti per nikāya with our segment anchors (Dhamma.Gift's gift, his What's New)
    if (ext[4]) add('Buddhadust', `<a target="_blank" class="sc-ext-link" title="Michael Olds' translation at buddhadust.net" href="https://buddhadust.net/dhamma-vinaya/bd/${ext[4]}">Buddhadust</a>`, ['BJT', 'VRI', 'MS05']);
    // BB is a local-only link, never a public fallback.
    if (localStorage.getItem('forceLocal') === 'true' && !window.location.pathname.startsWith('/b/')) {
        const hashSeg = window.location.hash ? window.location.hash.slice(1) : '';
        add('BB &amp; Other Translations', `<a target="_blank" class="sc-ext-link" title="BB and Other translations" href="/b/?q=${encodeURIComponent(slug)}${hashSeg ? '#' + hashSeg : ''}">BB &amp; Other Translations</a>`);
    }
    // (no AI link: the AI drafts are the Translation Editor's only - owner 2026-11-07)
    if (window.isRuPath) {
        if (ext[3]) add('Theravada.ru', `<a title="Theravada.ru" target="_blank" class="sc-ext-link mirror-link" href="https://theravada.ru/Teaching/Canon/Suttanta/Texts/${ext[3]}" data-local="/theravada.ru/Teaching/Canon/Suttanta/Texts/${ext[3]}">Theravada.ru</a>`);
        // a direct link (owner 2026-11-01: no local copy in between); Dīgha Nikāya only, complete there, by the number alone
        const dnNum = /^dn(\d+)$/.exec(slug);
        // its Pali is the Chaṭṭha Saṅgāyana (DN 1's words: 98% VRI, 90% BJT, 89% SR - checked 2026-11-28)
        if (dnNum && +dnNum[1] >= 1 && +dnNum[1] <= 34) add('Theravada.su', `<a title="Theravada.su" target="_blank" class="sc-ext-link" href="https://tipitaka.theravada.su/canon/sutta/dn/${dnNum[1]}/table">Theravada.su</a>`, ['VRI']);
    }
    const RANK = ['SR', 'BJT', 'VRI', 'MS05', 'MS', 'PTS'];
    const best = (l) => Math.min(...l.codes.map(c => RANK.indexOf(c)));
    const pali = links.filter(l => l.codes.length).sort((a, b) => b.codes.length - a.codes.length || best(a) - best(b) || a.name.localeCompare(b.name));
    const tr = links.filter(l => !l.codes.length).sort((a, b) => a.name.localeCompare(b.name));
    const externalLinks = pali.concat(tr).map(l => l.html).join('');

    const label = window.isRuPath ? 'Внеш. ссылки' : 'External links';
    return window.dgExtLinksHtml = `<span class="dg-external-links dg-header-link"><button type="button" class="dg-external-links-toggle" aria-expanded="false"><span>${label}</span><span class="dg-external-links-chevron" aria-hidden="true"></span></button><span class="dg-external-links-menu" hidden>${externalLinks}</span></span>`;
};

// ==========================================
// НОРМАЛИЗАЦИЯ SLUG (Для поиска в локальной БД)
// ==========================================
window.normalizeSlugToDbKey = function(slug) {
    slug = slug.toLowerCase().trim();
    
    if (slug.match(/^(pm|pj|ss|ay|np|pc|pd|sk|as)(\d*)$/)) {
        slug = "bu-" + slug;
    }
    
    if (!slug.match(/bu-pm|bi-pm/) && slug.match(/bu-|bi-|kd|pvr/)) {
        slug = slug.replace(/bu([psan])/, 'bu-$1').replace(/bi([psn])/, 'bi-$1');
        if (!slug.includes('pli-tv-')) slug = "pli-tv-" + slug;
        if (!slug.includes('vb-') && !slug.match(/kd|pvr/)) {
            slug = slug.replace('bu-', 'bu-vb-').replace('bi-', 'bi-vb-');
        }
    } else if (slug.match(/bu-pm|bi-pm/)) {
        slug = slug.replace(/bu([psan])/, 'bu-$1').replace(/bi([psn])/, 'bi-$1');
        if (!slug.includes('pli-tv-')) slug = "pli-tv-" + slug;
    }

    return slug;
};


// Чистый URL сутты (/{slug}?s=...&mode=...&lang=...), а не ?q={slug}&... поверх текущего пути —
// ?q= остаётся рабочим только как старый формат входа (dg-light.js всё ещё его парсит), новая
// навигация (next/prev, клавиши, клики) не должна его плодить поверх уже чистого /{slug} URL
// (было: history.pushState(..., '?q=...') резолвился ОТНОСИТЕЛЬНО текущего пути и просто
// приклеивал query-string к /dn1:1.22.2, а не заменял его на /dn10).
function buildCleanSuttaUrl(slug, params) {
    const qs = params.filter(Boolean).join('&');
    return `/${slug}${qs ? '?' + qs : ''}`;
}
// s/lang/mode/langs carried over to the next/previous text, URL-encoded: a raw ?s=bhikkh\w+ came
// back as "bhikkh\w " (+ is a space in a query) and a " in it broke out of the arrow's href.
// Prev/next read on in the same view (owner 2026-11-06, Trello wasTZRPJ): the texts, editions and the view the address
// holds (mode, editions, view, diff, cols...) - "Compare" stays until the person leaves it; their saved mode is not touched.
// No lang: the address never carries it once the reader has applied it (dropLangFromAddress).
function carriedReaderParams() {
    const from = new URLSearchParams(document.location.search);
    const out = new URLSearchParams();
    ['s', 'mode', 'langs', 'translators', 'editions', 'script', 'view', 'variants', 'pali', 'diff', 'cols'].forEach(k => {
        if (from.has(k)) out.set(k, k === 's' ? from.get(k).replace(/ṃ/g, 'ṁ') : from.get(k));
    });
    return [out.toString().replace(/%2C/gi, ',').replace(/%3A/gi, ':')];
}

// The languages a request asks for, with this reading language or without one (buildSutta's branches): a saved set in
// multi names its own, multi without one puts the language first among the enabled ones, the rest read that one language.
function requestedLangs(lang) {
    lang = lang || readerUiLang();
    if (READER_MODE.modeKey === 'multi') {
        const stack = getStack();
        if (stack.length) return [...new Set(stack.map(k => k.split('_')[0]))];
        let langs = getLangOrder();
        langs = langs.concat(getEnabledLangs().filter(l => !langs.includes(l)));
        return [lang].concat(langs.filter(l => l !== lang));
    }
    return [lang];
}
// ?lang= is the choice of whoever opens the link (owner 2026-11-06, Trello wasTZRPJ): by now dhamma-i18n.js has saved it
// as the interface language, and the address lets it go - a reload, the browser's own Share or the next text no longer
// switch anyone's interface. Where lang alone chose the translations and they would change without it, langs= stays in
// its place. The page's canonical and hreflang (server-made) are not touched.
function dropLangFromAddress() {
    // Not for crawlers: Google takes this replaceState for a redirect and indexed /an4.10 in place of the sitemap's
    // /an4.10?lang=ru ("Page with redirect", canonical moved; SEO audit 2026-12-22). Same text either way.
    if (/bot|crawl|spider|Google-InspectionTool|Lighthouse/i.test(navigator.userAgent)) return;
    const q = new URLSearchParams(location.search);
    const lang = q.get('lang');
    if (!lang) return;
    q.delete('lang');
    if (!q.has('langs') && !q.has('translators')) {
        const mine = requestedLangs(lang);
        if (mine.join(',') !== requestedLangs(null).join(',')) q.set('langs', mine.join(','));
    }
    const qs = q.toString().replace(/%2C/gi, ',').replace(/%3A/gi, ':');
    history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
}

// ==========================================
// SPA-НАВИГАЦИЯ (Перехват кликов для мгновенной загрузки)
// ==========================================
window.navigateSutta = function(event, slug) {
    if (event) event.preventDefault(); // Отменяем полную перезагрузку страницы

    // Сохраняем s/lang/mode/langs при переходе на след./пред. сутту — иначе выбранный язык/режим
    // (R+E, ?lang=en и т.п.) откатится к дефолту в адресной строке (сам READER_MODE в памяти
    // не меняется, но при перезагрузке/шаринге ссылки состояние потерялось бы). langs= (ручной
    // оверрайд конкретных языков контента, см. window.buildSutta) раньше сюда не попадал — при
    // переходе на след./пред. сутту он терялся, откатывая обратно на mode=/дефолт ru,en.
    let extraParams = carriedReaderParams();

    // Меняем URL без перезагрузки — на чистый /{slug}, не ?q={slug} поверх текущего пути.
    history.pushState({ page: slug }, "", buildCleanSuttaUrl(slug, extraParams));
    
    // Обновляем инпут поиска, если он есть
    const citation = document.getElementById("paliauto");
    if (citation) citation.value = slug;
    
    // Reader exit animation (.reader-out, home.css), then build; buildSutta() replays the enter.
    var pane = document.getElementById('reader-pane');
    var build = function () {
        window.__dgReplayEnter = true;
        window.buildSutta(slug);
        window.scrollTo(0, 0);
    };
    if (pane && !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
        pane.classList.add('reader-out');
        // Stay hidden (.reader-pending) while the next text loads — no flash of the old one.
        setTimeout(function () { pane.classList.remove('reader-out'); pane.classList.add('reader-pending'); build(); }, 240);
    } else {
        build();
    }
};

// Alt+←/→ (пред./след. сутта; was Ctrl+←/→, which also fired on Ctrl+Shift+←/→ while selecting text by words, owner
// 2026-12-04: «на альт»; no Shift, so Option+Shift+←/→ on a Mac still selects) через SPA, а не полную перезагрузку. Слушатель на capture-фазе —
// перехватывает событие ДО того, как оно дойдёт до settings.js (обычный, bubble-фазный
// document.addEventListener('keydown', ...) с тем же сочетанием, который сейчас делает
// location.href = ...). Сделано в обход settings.js, чтобы не трогать его самого; когда там
// почистят дублирующий обработчик — этот можно будет оставить единственным.
document.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || (event.code !== 'ArrowRight' && event.code !== 'ArrowLeft')) return;
    // Не перехватываем, если фокус в поле ввода/textarea — иначе стандартное "прыгнуть на
    // слово" (Ctrl+←/→ при редактировании текста) вместо этого листало сутты, даже когда
    // человек печатает в #paliauto или где угодно ещё. settings.js рядом уже делает такую же
    // проверку (shouldIgnoreKeyEvent), но только для #paliauto — здесь общая, по тегу.
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
    const containerId = event.code === 'ArrowRight' ? 'next' : 'previous';
    const container = document.getElementById(containerId);
    const link = container ? container.querySelector('a') : null;
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    const url = new URL(link.href);
    const slug = url.searchParams.get('q') || url.pathname.split('/').filter(Boolean).pop();
    if (slug) window.navigateSutta(null, slug);
}, true);

// Owner: "сохранение позиции при смене языка работает не как на проде... там есть логика с
// active word и с позицией" — ported from prod's runWithTransition() (read/js/common.js): anchor
// to whatever the user is actually looking at (or the segment TTS has highlighted) BEFORE the
// re-render, put that SAME segment back at the SAME screen position after — a translation is
// rarely the same length as the text it replaces, so a naive re-render silently scrolls the
// reader to a different paragraph, and TTS's .active-word highlight/play-button just vanish.
// Prod's version anchors by a LIVE ELEMENT REFERENCE because its transition only toggles
// hide-pali/hide-russian CSS classes — the same DOM nodes survive. dg-node's buildSutta() fully
// replaces #sutta's innerHTML (new nodes every time), so a stale reference into the destroyed
// DOM would be useless after rebuild — anchor by SEGMENT ID instead, re-resolved with
// getElementById() once the fresh DOM is in place.
function captureReadingAnchor() {
    const activeWord = document.querySelector('.active-word');
    const onScreen = (e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; };
    // the highlighted line only while it is on screen: a line tapped pages ago is not where the reader is
    if (activeWord && onScreen(activeWord)) {
        const row = activeWord.closest('[id]') || activeWord;
        if (!row.id) return null;
        return { id: row.id, topOffset: row.getBoundingClientRect().top, hadActiveWord: true };
    }
    // No TTS highlight — anchor to the topmost segment that's still meaningfully on screen (same
    // 30%-of-viewport threshold prod's getTopVisibleSegment() uses, not just "first segment
    // touching the top edge", which would anchor to a sliver of the previous paragraph).
    const targetLine = window.innerHeight * 0.3;
    const segments = document.querySelectorAll('#sutta span[id]');
    for (const segment of segments) {
        const rect = segment.getBoundingClientRect();
        if (rect.bottom > targetLine) {
            return { id: segment.id, topOffset: rect.top, hadActiveWord: false };
        }
    }
    return null;
}

// The text keeps growing for a moment after buildSutta() resolves (a mode's lines laid out again, late parts): the line
// was pinned against a layout that then grew above it and ended a screen lower - Active Word kept, the place lost
// (owner 2026-11-08, mn13 single -> memorize: 414 px -> 1227 px). So the line is held where it was until the text stops
// changing size (search/index.html dgHoldLine), let go at once when the reader scrolls or presses a key.
function holdReadingAnchor(anchor) {
    if (!window.dgHoldLine) return;
    window.dgHoldLine(() => document.getElementById(anchor.id), () => anchor.topOffset).ready();
}

// hold: the text was just rebuilt (a mode, language or editions switch) and may still be laying out - see holdReadingAnchor.
// Not for the restore inside buildSutta's own language toggle: on opening a text that held the top of the page against the
// scroll to the asked line (owner 2026-11-08: «открывается с самого начала, дёргается»).
function restoreReadingAnchor(anchor, hold) {
    if (!anchor) return;
    const el = document.getElementById(anchor.id);
    if (!el) return;

    // Same math as prod: move by exactly the difference between where the anchor landed after
    // rebuild and where it was before — not scrollIntoView (which would re-center it and still
    // feel like a jump), the anchor stays pinned at its original screen position.
    const newTop = el.getBoundingClientRect().top;
    const targetScroll = window.scrollY + newTop - anchor.topOffset;

    const html = document.documentElement;
    const savedBehavior = html.style.scrollBehavior;
    html.style.scrollBehavior = 'auto';
    window.scrollTo(0, targetScroll);
    setTimeout(() => { html.style.scrollBehavior = savedBehavior; }, 50);
    if (hold) holdReadingAnchor(anchor);

    if (anchor.hadActiveWord && typeof window.activateSegmentForTTS === 'function') {
        // Same language may no longer be visible in the new render (e.g. switching away from the
        // language that was active) — pick whichever language line in this row IS visible now,
        // same fallback prod's runWithTransition uses.
        const spans = el.querySelectorAll('[class*="-lang"]');
        let visibleTarget = el;
        for (const span of spans) {
            if (span.offsetParent !== null) {
                visibleTarget = span;
                break;
            }
        }
        window.activateSegmentForTTS(visibleTarget);
    }
}

// Переключение режима колонок (R+R/R+E/En и т.п.) через SPA — без перезагрузки страницы.
// modeKey — ключ из window.MODE_TABLE (reader/mode-table.json, тот же файл резолвит сервер).
// Здесь берём только config.columns[0] — чисто презентационно, чтобы понять "это смена языка
// интерфейса или нет" ДО ответа сервера; сами данные (что реально показать) сервер вернёт
// заново после buildSutta(), READER_MODE.columns затем перезаписывается его ответом.
window.switchReaderMode = function(modeKey, event) {
    if (event) event.preventDefault();
    READER_MODE.modeKey = modeKey;
    saveMode(modeKey);   // явный выбор — с ним и откроется следующий текст
    // ...и он же заканчивает примерку: человек сказал, каким режимом читать, значит временный
    // набор («Читать» или чужой язык) больше не нужен — дальше работает сохранённый.
    try { sessionStorage.removeItem(LOCAL_STACK_KEY); } catch (e) { /* приватный режим */ }

    // Owner: memorize mode (first-letter mnemonic) and devanagari mode (dualScript — punctuation
    // is Latin-only, doesn't exist in the converted script) should default to punctuation
    // removed. A DEFAULT, not a lock: only sets it the first time (localStorage key never
    // touched before) — once the user has an explicit preference either way, that wins. Same
    // check runs on a cold ?mode=memorize/devanagari load too, see buildSutta() below.
    // (their punctuation-off default is read by dgPunctOff, not saved)

    // Owner: mode TYPE and language are fully orthogonal now — switching type (single, memorize,
    // devanagari, ...) never touches ?lang=. Whatever language the URL already had stays as-is;
    // switchReadingLanguage() below is the only thing that changes it.
    let params = new URLSearchParams(document.location.search);
    params.set('mode', modeKey);
    // a multi link's set of languages (langs=ru,en) is not for the one-language modes: Single drew both
    if (modeKey !== 'multi' && (params.get('langs') || '').includes(',')) params.delete('langs');
    history.pushState({ page: window._currentSlug, mode: modeKey }, "", `?${params.toString()}${window.location.hash}`);

    const anchor = captureReadingAnchor();
    if (window._currentSlug) window.buildSutta(window._currentSlug).then(() => restoreReadingAnchor(anchor, true));
};

// Owner: "язык в бургере... интерфейс + 1ый язык перевода. чтобы он менял и язык чтения, но
// остальные оставлял в выбранном пользователем порядке" — the EN/RU toggle should also move the
// reader to that language. Since mode TYPE no longer encodes a language at all (no more
// st/read, mt/ee per-language duplicate keys — see switchReaderMode above), there's no longer a
// "jump to the equivalent mode in the other family" step needed: the mode key stays exactly the
// same, only ?lang= (or column order, for multi-language modes) changes.
window.switchReadingLanguage = async function (lang) {
    const config = window.MODE_TABLE && window.MODE_TABLE[READER_MODE.modeKey];
    if (!config) return;
    const cols = READER_MODE.columns || [];
    if (READER_MODE.lang === lang) return;

    // Owner: "lang - это язык интерфейса и первый язык в списке" — ?lang= always tracks the
    // FIRST/primary language, even in multi-language modes (reordering columns IS changing lang).
    READER_MODE.lang = lang;
    setLangOrderFirst(lang, cols);
    // Multi with a saved set of translations: the request is built from that set (buildSutta's getStack branch), so it is the
    // set that must put this language first - reordering only the language list left the text on the old first language,
    // and READER_MODE.lang came back from the server as the old one, so switching back did nothing (owner 2026-11-05,
    // Trello Se898lR3). The language's translators keep their own order; a session-only trial stays session-only.
    const stack = getStack();
    if (stack.length) {
        // Only the language's first translation becomes main; the others keep the Translations window's list order
        // (home.js dgTsOrder), not grouped by language (owner 2026-12-09: the Russian column went from 1st to 4th).
        const main = stack.find(k => k.startsWith(lang + '_'));
        let list = [];
        try { list = JSON.parse(localStorage.getItem('dgTsOrder')) || []; } catch (e) { /* private mode */ }
        const at = k => { const i = list.indexOf(k); return i === -1 ? 1e6 + stack.indexOf(k) : i; };
        let mineFirst = !main ? stack : [main].concat(stack.filter(k => k !== main).sort((a, b) => at(a) - at(b)));
        if (main && !list.length) { mineFirst = stack.slice(); mineFirst[stack.indexOf(main)] = stack[0]; mineFirst[0] = main; }   // no list yet: swap, so switching back restores
        if (mineFirst.join(',') !== stack.join(',')) {
            const local = readLocalStack();
            setStack(mineFirst, local && local.trial ? { local: true } : undefined);
        }
    }
    let params = new URLSearchParams(document.location.search);
    params.set('lang', lang);
    // let it re-derive from the fresh column order below, not a stale explicit langs= (one column too: ?langs=de kept German)
    params.delete('langs');
    history.pushState({ page: window._currentSlug, mode: READER_MODE.modeKey }, "", `?${params.toString()}${window.location.hash}`);
    // Owner: "ссылки чтобы увидеть русские нужно перезагрузить страницу, но они должны
    // обновляться в СПА-режиме" + "warning остаётся на русском всегда". Root cause of both:
    // setSiteLanguage() (dhamma-i18n.js) is async — it awaits a config fetch before updating
    // window.DHAMMA_I18N.config (which t(), used for the warning text below in buildSutta, reads
    // live) and dispatching 'dhamma:languagechange' (which reader/common.js listens for to
    // refresh window.isRuPath, generateThirdPartyLinks()'s Th.ru/Th.su gate) — but this function
    // used to call it WITHOUT awaiting, then call buildSutta() on the very next line, which read
    // both while still on the OLD language's values (a permanent one-render-behind lag, not just
    // a one-time race, since nothing re-triggers a render once setSiteLanguage later resolves).
    // Awaiting it here means buildSutta() always sees the NEW language. window.isRuPath is also
    // set synchronously from `lang` directly below — redundant with the listener once this
    // awaits correctly, but cheap and removes any doubt about listener/event ordering.
    window.isRuPath = (lang === 'ru');
    const anchor = captureReadingAnchor();
    if (typeof window.setSiteLanguage === 'function') await window.setSiteLanguage(lang);
    if (window._currentSlug) {
        await window.buildSutta(window._currentSlug);
        restoreReadingAnchor(anchor, true);
        // Owner: "нужна перезагрузка чтобы поменять язык чтения" — voice.js's TTS playlist is a
        // one-time DOM snapshot; setSiteLanguage() above already dispatched 'dhamma:languagechange'
        // (voice.js listens for it too), but that fires BEFORE buildSutta() re-renders the sutta,
        // so it would only re-capture the OLD language. Call the rebuild again here, now that the
        // DOM is actually in the new language, so an active/paused TTS session picks up the new
        // text/voice immediately and resumes from the same segment. No-op if TTS isn't loaded or
        // nothing is playing/paused (rebuildActivePlaylist checks that itself).
        if (typeof window.rebuildActivePlaylist === 'function') window.rebuildActivePlaylist();
        // ...and the player's own language-dependent lists (mode labels, translation voices).
        if (typeof window.refreshTtsLanguage === 'function') window.refreshTtsLanguage();
    }
};

// ==========================================
// ЛОГИКА НАВИГАЦИИ (Без PHP и сети, из ОЗУ)
// ==========================================
// One place that knows the nav contract: the path, the search-scope key, and the shape to fall
// back to when the answer is not ok. Called from the TOP of buildSutta so the request runs
// alongside /api/text/… and awaited by renderNavigation at the end of the render. It used to be
// started in renderNavigation itself, i.e. after the text was already on screen: the row is
// reserved from the first paint (#navigation's min-height), so the fetch started then left it
// visibly empty and then filling under the reader's eyes (owner, 2026-09-24: "на первой загрузке
// прев/некст отсутствуют").
window.dgFetchNav = function (slug) {
    const navScope = localStorage.getItem('dhammaSearchScope') || 'default';
    return fetch(`/api/nav/${encodeURIComponent(slug)}?scope=${encodeURIComponent(navScope)}`)
        .then((response) => (response.ok ? response.json() : { prev: null, next: null }))
        .catch(() => ({ prev: null, next: null }));
};

// the head the server gave this page, before any text opened in place renames it
const SERVER_HEAD = {
    title: document.title,
    desc: document.querySelector('meta[name="description"]')?.content,
    og: document.querySelector('meta[property="og:title"]')?.content,
};
window.renderNavigation = async function(slug, suttaTitle, navPromise) {
    // Тот же набор параметров, что navigateSutta сохраняет при пуше в history — раньше здесь
    // была только s= (mode/lang терялись в статичном href, хотя JS-путь через onclick их уже
    // сохранял), заодно выровнено.
    let navExtraParams = carriedReaderParams();

    let cleanSlug = slug.replace(/pli-tv-|b[ui]-vb-/g, "");
    let cleanPaliName = (suttaTitle || "").replace(/[0-9.-]/g, '').trim();
    let newTitle = cleanPaliName ? `${cleanPaliName} ${cleanSlug}`.trim() : cleanSlug;

    // The server already named THIS page (dg-fastify textHead: title, description, canonical in the
    // page's language) — keep it, Google indexes the rendered title. Another text or language opened
    // in place (or the app, which has no server head) gets the client-made title as before.
    const canon = document.querySelector('link[rel="canonical"]');
    const canonUrl = canon ? new URL(canon.href) : null;
    const serverNamed = canonUrl && canonUrl.pathname === location.pathname.split(':')[0] &&
        // in the interface's language (lang leaves the address), or the text's: a German page (?lang=de) has an English interface,
        // and its server title gave way to "Dhammacakkappavattanasutta sn56.11" in the rendered page Google indexes
        [readerUiLang(), READER_MODE.lang].includes(canonUrl.searchParams.get('lang') || 'en');
    // Back on the server's own page after another text (Alt+→ then Alt+←): its head is put back, the tab kept the other
    // text's title (Sadda 22.12)
    const metaDesc = document.querySelector('meta[name="description"]');
    const ogTitle = document.querySelector('meta[property="og:title"]');
    const head = serverNamed ? SERVER_HEAD : { title: newTitle, desc: newTitle, og: newTitle };
    document.title = head.title;
    if (metaDesc && head.desc != null) metaDesc.content = head.desc;
    if (ogTitle && head.og != null) ogTitle.content = head.og;

    const next = document.getElementById("next");
    const next2 = document.getElementById("next2");
    const previous = document.getElementById("previous");
    const previous2 = document.getElementById("previous2");

    // Owner: "ротация текстов по прев/некст должна быть в рамках тех текстов, которые выбраны
    // пользователем, или по умолчанию 4 никаи + 6 книг Кхуддаки" — same localStorage key and
    // fallback chain /search already uses (search/index.html), so a user's saved search scope
    // (settings/index.html) governs BOTH search and reader navigation from one setting, not two.
    let nav;
    try {
        nav = await (navPromise || window.dgFetchNav(slug));
    } catch (error) {
        nav = { prev: null, next: null };
    }
    if (slug !== window._currentSlug) return; // another text was opened meanwhile — its own call paints the arrows

    const formatLink = (entry) => {
        let name = (entry.title || "").replace(/[0-9.-]/g, '').trim();
        let outSlug = entry.slug.replace(/pli-tv-|b[ui]-vb-/g, "");
        return name === "" ? outSlug : `${outSlug} <span class="sutta-name"> ${name}</span>`;
    };

    const nextArrowSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="11">
                <g transform="matrix(0.021484375 0 0 0.021484375 2 -0)"><path d="M202.1 450C 196.03278 449.9987 190.56381 446.34256 188.24348 440.73654C 185.92316 435.13055 187.20845 428.67883 191.5 424.39L191.5 424.39L365.79 250.1L191.5 75.81C 185.81535 69.92433 185.89662 60.568687 191.68266 54.782654C 197.46869 48.996624 206.82434 48.91536 212.71 54.6L212.71 54.6L397.61 239.5C 403.4657 245.3575 403.4657 254.8525 397.61 260.71L397.61 260.71L212.70999 445.61C 209.89557 448.4226 206.07895 450.0018 202.1 450z" fill="#8f8f8f"/></g>
            </svg>`;
    const prevArrowSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="11">
                <g transform="matrix(0.021484375 0 0 0.021484375 2 -0)"><path d="M353 450C 349.02106 450.0018 345.20444 448.4226 342.39 445.61L342.39 445.61L157.5 260.71C 151.64429 254.8525 151.64429 245.3575 157.5 239.5L157.5 239.5L342.39 54.6C 346.1788 50.809414 351.70206 49.328068 356.8792 50.713974C 362.05634 52.099876 366.10086 56.14248 367.4892 61.318974C 368.87753 66.49547 367.3988 72.01941 363.61002 75.81L363.61002 75.81L189.32 250.1L363.61 424.39C 367.90283 428.6801 369.18747 435.13425 366.8646 440.74118C 364.5417 446.34808 359.06903 450.00275 353 450z" fill="#8f8f8f"/></g>
            </svg>`;

    if (nav.next) {
        let htmlNext = `<a href="${buildCleanSuttaUrl(nav.next.slug, navExtraParams)}" onclick="window.navigateSutta(event, '${nav.next.slug}')">${formatLink(nav.next)}
            ${nextArrowSvg}</a>`;
        if (next) next.innerHTML = htmlNext;
        if (next2) next2.innerHTML = htmlNext;
    } else {
        if (next) next.innerHTML = "";
        if (next2) next2.innerHTML = "";
    }

    if (nav.prev) {
        let htmlPrev = `<a href="${buildCleanSuttaUrl(nav.prev.slug, navExtraParams)}" onclick="window.navigateSutta(event, '${nav.prev.slug}')">
            ${prevArrowSvg}${formatLink(nav.prev)}</a>`;
        if (previous) previous.innerHTML = htmlPrev;
        if (previous2) previous2.innerHTML = htmlPrev;
    } else {
        if (previous) previous.innerHTML = "";
        if (previous2) previous2.innerHTML = "";
    }
};

// ==========================================
// ОСНОВНАЯ ФУНКЦИЯ СБОРКИ СУТТЫ (Без PHP)
// ==========================================
// Skeleton placeholder while the text is loading — same idea/class (.dg-skeleton-bar) as the
// search results page already uses for a pending title, defined once in search/index.html and
// available here for free since the reader lives in that same document (SPA, one page). Owner:
// the reader used to just leave the PREVIOUS sutta's text sitting on screen for the whole
// fetch+render window (measured up to ~900ms for a long sutta) — confusing, looks like nothing
// happened yet swaps abruptly. Varying widths read as paragraph lines, not a single fixed block.
function getSkeletonHTML() {
    // Was 7 lines — much shorter than a typical sutta's real rendered height, so the sudden
    // height jump when real content replaced it was visible as the fixed corner buttons
    // (scroll-to-top/TTS/language) appearing to "fly" as the page abruptly grew taller beneath
    // them (owner: "иконки футера видно как улетают"). ~6 lines per "paragraph" × 6 paragraphs
    // reads closer to a real sutta's length — still an approximation, not meant to match exactly.
    const paraWidths = [95, 88, 92, 60, 97, 75];
    const paragraphs = 6;
    let bars = '';
    for (let p = 0; p < paragraphs; p++) {
        paraWidths.forEach(function (w, i) {
            const extraGap = i === paraWidths.length - 1 ? 1.6 : 0.9;
            bars += '<div class="dg-skeleton-bar" style="display:block;width:' + w + '%;max-width:none;height:1em;margin-bottom:' + extraGap + 'em;"></div>';
        });
    }
    return '<div class="dg-sutta-skeleton" aria-hidden="true">' + bars + '</div>';
}

// Show #reader-pane once the text is in the DOM: drops .reader-pending (set by openReaderInPlace /
// navigateSutta while loading) and plays the enter animation (.reader-in, home.css) when the pane
// was pending or the caller asked for it (window.__dgReplayEnter — reader -> reader links).
function dgReaderReveal(animate) {
    var pane = document.getElementById('reader-pane');
    if (!pane) return;
    var wasPending = pane.classList.contains('reader-pending');
    pane.classList.remove('reader-pending', 'reader-in');
    if (!(animate || wasPending) || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    void pane.offsetWidth;
    pane.classList.add('reader-in');
}

// The translations window (home.js) rebuilds the sutta on every change; it needs the same
// "keep the line you're reading on the same pixel" treatment mode/language switches get.
window.captureReadingAnchor = captureReadingAnchor;
window.restoreReadingAnchor = restoreReadingAnchor;

// opts.inPlace — re-render of the text already on screen (a setting changed in the settings side
// panel, search/js/home.js): passed on with 'suttaLoaded' so smoothScroll.js leaves scroll alone.
// Only the newest buildSutta() may render: on a slow network Next pressed twice used to let the
// older answer land last (address /dn3, text and title dn2). Older requests are aborted too.
let buildGen = 0;
let buildAbort = null;
window.buildSutta = async function(rawSlug, opts) {
    const gen = ++buildGen;
    const stale = () => gen !== buildGen;
    if (buildAbort) buildAbort.abort();
    const abort = buildAbort = (typeof AbortController === 'function') ? new AbortController() : null;
    const slug = window.normalizeSlugToDbKey(rawSlug);
    window._currentSlug = slug;
    // the server's language links name the text the page came with (dg-fastify.js withTextHead): another one opened in place drops them
    const textLangs = document.getElementById('dg-text-langs');
    if (textLangs && textLangs.dataset.slug !== slug.toLowerCase()) textLangs.remove();
    dgPrepareReaderLinks();
    // Point the shell's Contents link (.dg-shell-toc, reader-only) at THIS sutta's node in the
    // tree — /toc/<id> makes toc.js open the owning book/vagga and flash the leaf, instead of
    // dumping the reader back at the collection root (owner: "должен был оказаться здесь с
    // выделенной строчкой сутты откуда пришёл").
    var shellToc = document.querySelector('.dg-shell-toc');
    if (shellToc && slug) shellToc.setAttribute('href', '/toc/' + encodeURIComponent(slug));
    // Started here, awaited at the end of this same render — see dgFetchNav above. Never awaited
    // twice: navPromise is passed on, so one request per render.
    const navPromise = window.dgFetchNav(slug);
    // Owner: the skeleton is only useful when the reader is opening cold (nothing on screen
    // yet) — swapping an ALREADY-rendered sutta out for a skeleton while the next one loads
    // (prev/next navigation, mode switch) reads as losing the text that was just there, not as
    // a loading state. Only show it when suttaArea doesn't already hold a real rendered sutta
    // (the skeleton's own wrapper doesn't count as "real" either, in case two loads overlap).
    const hasRealContent = suttaArea && suttaArea.innerHTML.trim() !== ''
        && !suttaArea.querySelector('.dg-sutta-skeleton');
    if (suttaArea && !hasRealContent) suttaArea.innerHTML = getSkeletonHTML();

    let suttaData;
    try {
        // Клиент шлёт modeKey (поведение: dualScript/mnemonic — решает сервер, см.
        // reader/mode-table.json/dg-light.js) + lang (какой язык). Явный ?langs= в URL —
        // ручной оверрайд набора языков, работает независимо от ?mode=/?lang= (см.
        // /api/text/:suttaId в dg-light.js).
        const explicitLangs = new URLSearchParams(document.location.search).get('langs');
        // ?translators=en_brahmali — TOC's own per-translator links (public/spa/toc.js
        // leafTranslatorLinks): a bare "/{id}?translators={key}", never paired with a
        // langs=/lang=/mode= of its own. Was never read here at all, so every one of those
        // links silently fell through to whatever mode/lang the reader happened to already be
        // in — clicking a specific translator always rendered the DEFAULT one instead (owner:
        // "нажал на Брахмали, открылся русский"). The server (dg-fastify.js explicitTranslators)
        // already supports it fine standalone; only forwarding it from the URL was missing.
        // Only meaningful without an explicit langs= already narrowing the column(s) — derive the
        // language from the translator key's own prefix (en_brahmali → en) so the two agree; a
        // same-language multi-translator link (?translators=ru_o,ru_sv) still resolves to one
        // language, `split(',')[0]` on the first key is enough.
        const urlQuery = new URLSearchParams(document.location.search);
        const explicitTranslators = urlQuery.get('translators');
        // ...and only when the address carries NOTHING else about mode/language, which is what a
        // TOC link looks like. Checking langs= alone wasn't enough: a mode switch or the EN/RU
        // toggle pushes mode=/lang= while a TOC ?translators= is still sitting in the address, and
        // this branch then forced mode=single&lang=<translator's language> straight back over it —
        // the drawer highlighted "Мульти" while the reader stayed one English column, and the
        // language toggle did nothing at all. A translator key says who translates a language, not
        // which mode to be in: everywhere else below it is passed through as a per-language
        // narrowing (the server keeps its default translator for languages the key doesn't name).
        const drivenExplicitly = urlQuery.has('mode') || urlQuery.has('lang');
        // An explicit ?mode= without ?lang= (initReader leaves both alone): the interface's language, not the server's bare
        // fallback - the addresses no longer carry lang (dropLangFromAddress)
        if (!READER_MODE.lang) READER_MODE.lang = readerUiLang();
        const trnQuery = explicitTranslators ? `&translators=${encodeURIComponent(explicitTranslators)}` : null;
        let langsQuery;
        if (!explicitLangs && explicitTranslators && !drivenExplicitly) {
            const derivedLang = explicitTranslators.split(',')[0].split('_')[0];
            READER_MODE.modeKey = 'single';   // drawn as asked: a saved Memorize/Devanagari hid the named translation (not saved)
            langsQuery = `mode=single&lang=${encodeURIComponent(derivedLang)}&translators=${encodeURIComponent(explicitTranslators)}`;
        } else if (explicitLangs) {
            // mode= still needed even with an explicit langs= override — the server resolves
            // BEHAVIOR (dualScript/mnemonic) from mode alone (dg-fastify.js modeConfig), langs=
            // only overrides which languages/columns to fetch. Dropping mode= here broke
            // devanagari (and memorize) whenever the URL also carried an explicit langs= — e.g.
            // after switching modes while langs= was still set from a prior mode.
            // issue #6: ?translators= рядом с ?langs= раньше просто терялся — ветка выше ловит
            // его ТОЛЬКО когда языков в адресе нет, а здесь он не добавлялся к запросу. Из-за
            // этого нельзя было попросить "два русских переводчика И английский" одной ссылкой:
            // переводчики молча отбрасывались, приходил один на язык. Единственное место, где
            // выбор переводчика вообще может сосуществовать с несколькими языками.
            langsQuery = `mode=${encodeURIComponent(READER_MODE.modeKey)}&langs=${encodeURIComponent(explicitLangs)}` +
                (trnQuery || '');
        } else if (READER_MODE.modeKey === 'multi' && !trnQuery && getStack().length) {
            // Сохранённый набор решает сразу и какие языки, и каких переводчиков. Явный
            // ?translators= в адресе всё же главнее — поэтому он в условии ветки.
            const stack = getStack();
            const stackLangs = [...new Set(stack.map(k => k.split('_')[0]))];
            langsQuery = `mode=${encodeURIComponent(READER_MODE.modeKey)}`
                + `&langs=${encodeURIComponent(stackLangs.join(','))}`
                + `&translators=${encodeURIComponent(stack.join(','))}`;
        } else if (READER_MODE.modeKey === 'multi') {
            // Отправляем ТОЛЬКО langs= (её первый элемент и есть текущий/первый язык) — не
            // добавляем отдельный lang=, чтобы сервер не путался, какой из двух главнее.
            // Первый заход в мульти (стека ещё нет): берём включённые языки — ту же общую
            // настройку, что и /settings/. Одного dgReadingLangOrder мало: слушатель смены языка
            // в home.js пишет туда ТЕКУЩИЙ язык на каждой загрузке, так что на чистом профиле там
            // всегда ровно один язык, и мульти открывался одноколоночным. И наоборот — добирать
            // "первый попавшийся из availableLangs всего сайта", как было раньше, нельзя: так в
            // чтение сам собой приезжал немецкий или сербский.
            let langs = getLangOrder();
            const enabled = getEnabledLangs();
            langs = langs.concat(enabled.filter(l => !langs.includes(l)));
            if (READER_MODE.lang) langs = [READER_MODE.lang].concat(langs.filter(l => l !== READER_MODE.lang));
            langsQuery = `mode=${encodeURIComponent(READER_MODE.modeKey)}` +
                (langs.length ? `&langs=${encodeURIComponent(langs.join(','))}` : '') +
                (trnQuery || translatorsQueryFor());
        } else {
            const langParam = READER_MODE.lang ? `&lang=${encodeURIComponent(READER_MODE.lang)}` : '';
            // "Читать" is one language AND one translation — the first one in the stack that is
            // in that language. Without this the derived per-language map would hand the server
            // every translator the stack holds for it, and the single-column mode would quietly
            // render two Russians (see setStack: the map is derived, the stack is the original).
            const single = getStack().find(k => k.slice(0, k.indexOf('_')) === READER_MODE.lang);
            langsQuery = `mode=${encodeURIComponent(READER_MODE.modeKey)}${langParam}` +
                (trnQuery || (single ? `&translators=${encodeURIComponent(single)}` : translatorsQueryFor()));
        }
        // Система письма пали (Aksharamukha, см. dg-light.js) — явный ?script= в адресе
        // побеждает, иначе берём сохранённое в /settings/ значение по умолчанию
        // (localStorage.selectedScript); "ISOPali" — исходная латиница, конвертировать не нужно.
        // Owner: dualScript mode (dev/dev_en — the real "Devanagari mode", two Pali lines in
        // two scripts) needs SOME non-Latin script to show even if the user never touched the
        // /settings/ script picker — defaults to Devanagari (its namesake) only in that case;
        // every other mode's "no script chosen" default (stay Latin) is untouched.
        const dualScriptModeActive = !!(window.MODE_TABLE && window.MODE_TABLE[READER_MODE.modeKey]
            && window.MODE_TABLE[READER_MODE.modeKey].dualScript);
        // Local, mode-only override — set only while devanagari (dualScript) mode is active, via
        // the "Только в режиме Деванагари" toggle (quick settings / settings/index.html). Kept
        // separate from selectedScript (site-wide) on purpose: picking a script here shouldn't
        // silently change what every other mode/page renders.
        const scriptParam = (new URLSearchParams(document.location.search).get('script')
            || (dualScriptModeActive && localStorage.getItem('devanagariModeScript'))
            || localStorage.getItem('selectedScript')
            || (dualScriptModeActive ? 'devanagari' : '')).toLowerCase();
        const scriptQuery = (scriptParam && scriptParam !== 'isopali') ? `&script=${encodeURIComponent(scriptParam)}` : '';
        // Other Pali editions: not in memorize/devanagari (their lines are drills/scripts of the MS text).
        const otherEds = (isMnemonicMode(READER_MODE.modeKey) || isDualScriptMode(READER_MODE.modeKey)) ? []
            : getEditions().filter(e => e !== 'ms');
        const editionsQuery = otherEds.length ? `&editions=${otherEds.join(',')}` : '';
        const apiUrl = `/api/text/${encodeURIComponent(slug)}?${langsQuery}${scriptQuery}${editionsQuery}`;
        // Remembered for the next cold load: the <head> script in search/index.html preloads this
        // very URL before any reader code has run (the query only depends on the user's settings).
        try { localStorage.setItem('dgReaderApiQuery', apiUrl.slice(apiUrl.indexOf('?') + 1)); } catch (e) { /* private mode */ }
        const response = await fetch(apiUrl, abort ? { signal: abort.signal } : undefined);
        if (stale()) return false;
        if (!response.ok) {
            if (response.status === 404) {
                // an1.9, dhp5: no text of their own, they sit inside a range (an1.1-10). The server
                // names it; open it there, the way a cold load of /an1.9 is redirected.
                const body = await response.json().catch(() => ({}));
                if (stale()) return false;
                if (body.range && body.range !== slug && typeof window.initReader === 'function') {
                    const seg = decodeURIComponent(location.pathname.split('/').pop()).split(':').slice(1).join(':');
                    history.replaceState(history.state, '', '/' + body.range + ':' + slug + (seg ? ':' + seg : '') + location.search + location.hash);
                    await window.initReader();
                    return false;
                }
                if (typeof window.executeGlobalSearch === 'function') {
                    document.documentElement.classList.remove('dg-eds-loading');   // no text to wait for: a search
                    dgReaderReveal(false);
                    window.executeGlobalSearch(rawSlug);
                    return false;
                }
            }
            throw new Error(`HTTP ${response.status}`);
        }
        suttaData = await response.json();
        if (window.siteTranslatorsReady) await window.siteTranslatorsReady;
        if (stale()) return false;
    } catch (error) {
        if (stale()) return false; // aborted by a newer load — not an error to show
        document.documentElement.classList.remove('dg-eds-loading');
        console.error('Text load failed:', error);
        // A 5xx or no network is not "no such text": keep the address (segment, ?s=) and offer a
        // retry. Only a 404 above turns into a search; this used to run a search for "dn22" too.
        // No connection (not a server error): the page says what is missing and offers the picker of what to keep offline
        // (app.js's delegated [data-dg-offline-download]); "no connection" itself and its Try again are the apps' own
        // dialog, which comes up by itself - not a second Try again here that opened it (owner 2026-11-02)
        // "Not downloaded" only when it is so: the device says it is offline and holds no library (a refused request online,
        // Wi-Fi without internet or a library held by another tab is the old "couldn't load" - f3-ultra's review). Try again
        // stays either way: the connection comes back; it also reloads by itself on 'online'.
        let held = false;
        try { held = !!(JSON.parse(localStorage.getItem('dg.offline.state') || 'null') || {}).present; } catch (e) { /* unreadable: none */ }
        const notDownloaded = navigator.onLine === false && !held;
        if (suttaArea && notDownloaded) {
            suttaArea.innerHTML = '<div class="dg-load-error" style="text-align:center;padding:3em 1em">'
                + '<p>' + (window.isRu ? 'Этот текст не скачан для чтения без сети.' : 'This text is not downloaded for offline reading.') + '</p>'
                + '<button type="button" class="btn btn-outline-secondary" data-dg-offline-download>' + (window.isRu ? 'Скачать…' : 'Download…') + '</button> '
                + '<button type="button" class="btn btn-outline-secondary dg-load-retry">' + (window.isRu ? 'Повторить' : 'Try again') + '</button></div>';
            suttaArea.querySelector('.dg-load-retry').addEventListener('click', () => window.initReader());
            window.addEventListener('online', () => { if (suttaArea.querySelector('.dg-load-error')) window.initReader(); }, { once: true });
        } else if (suttaArea) {
            const box = '<div class="dg-load-error" style="text-align:center;padding:3em 1em">'
                + '<p>' + (window.isRu ? 'Не удалось загрузить текст. Проверьте связь.' : "Couldn't load the text. Check the connection.") + '</p>'
                + '<button type="button" class="btn btn-outline-secondary">' + (window.isRu ? 'Повторить' : 'Try again') + '</button></div>';
            // a cold load keeps the server's text under the box: wiping it left crawlers the same one-line page on
            // every sutta, and Google folded those into the home page (SEO audit 2026-12-22)
            if (suttaArea.dataset.ssr === '1') suttaArea.insertAdjacentHTML('afterbegin', box); else suttaArea.innerHTML = box;
            suttaArea.querySelector('.dg-load-error button').addEventListener('click', () => window.initReader());
        }
        dgReaderReveal(false);
        return false;
    }

    // Порядок языков-колонок — из ОТВЕТА сервера (сервер уже резолвил modeKey → columns), но
    // ПЕРЕСТАВЛЕН по сохранённому предпочтению пользователя (какой язык должен идти первым —
    // см. LANG_ORDER_KEY выше): состав колонок остаётся серверным, меняется только их порядок.
    const columns = reorderColumnsByLangOrder(suttaData.columns || []);
    READER_MODE.columns = columns; // кэш последнего известного состояния — для switchReaderMode
    READER_MODE.availableLangs = Array.isArray(suttaData.availableLangs) ? suttaData.availableLangs : null; // languages THIS text has a translation in (dg-fastify.js) — the popover marks the rest "нет перевода"
    READER_MODE.availableTranslators = Array.isArray(suttaData.availableTranslators) ? suttaData.availableTranslators : null; // every translator THIS text has, per language — the popover lists them (AI excluded server-side)
    // "Compare" from the line menu (common.js): every translation this text has in the reader's languages, as a set for this
    // session only (setStack local) - the saved one is not touched; drawn again with them, the main translation first
    let compareSeed = null;
    try { compareSeed = sessionStorage.getItem('dgCompareSeed'); sessionStorage.removeItem('dgCompareSeed'); } catch (e) { /* private mode */ }
    if (compareSeed && READER_MODE.modeKey === 'multi' && READER_MODE.availableTranslators) {
        const mine = getEnabledLangs(), have = getStack();
        const more = READER_MODE.availableTranslators.filter(k => mine.includes(k.slice(0, k.indexOf('_'))) && !have.includes(k));
        if (more.length) { setStack(have.concat(more), { local: true }); return window.buildSutta(rawSlug, opts); }
    }
    // the Pali editions THIS text is in (the Translations window marks the rest); null = not known (the DG app offline:
    // its library holds only the packs it downloaded, the corpus list comes with /api/text-online when online)
    READER_MODE.availableEditions = Array.isArray(suttaData.availableEditions) ? ['ms'].concat(suttaData.availableEditions)
        : Array.isArray(suttaData.downloadedEditions) ? null : ['ms'];
    // Owner: "показывать доп кнопку [языковой пилюли] во всех режимах... раз языки уже
    // активированы" — home.js's dgRenderLangPill reads LANG_ORDER_KEY to decide whether to show
    // its "more languages" dots button outside multi too (single/results/etc, where only ONE
    // language is ever actually rendered). Previously this key was written ONLY by
    // switchReadingLanguage() (an explicit pill click) — a user who opened the multi-language
    // mode from the burger row and never touched the toggle got 2 real columns on screen but no
    // persisted record of it, so the dots button never appeared anywhere else. Just landing on
    // multi with 2+ columns now counts as "activated" too.
    if (READER_MODE.modeKey === 'multi' && columns.length > 1) {
        try { localStorage.setItem(LANG_ORDER_KEY, JSON.stringify(columns)); } catch (e) { /* приватный режим */ }
    }
    READER_MODE.lang = suttaData.lang || columns[0] || READER_MODE.lang; // сервер резолвил язык явно, см. dg-light.js
    dropLangFromAddress();
    // t() (warning text below) reads this — must be ready before that, see the cache's comment.
    await ensureReaderLangConfig(readerUiLang());
    if (stale()) return false;

    const texttype = suttaData.category || "sutta";
    let params = new URLSearchParams(document.location.search);

    let htmlData = {}, paliData = {}, varData = {}, paliIsoData = {};
    const edMaps = {};   // edition -> { segment: text } for the other Pali editions in the answer (see READER_EDITIONS)
    // transEntriesByLang.ru = [{translatorId, data:{segmentId: text, ...}}, ...] — сервер сам
    // решает сколько переводчиков вернуть на язык (обычно один, несколько для multi),
    // клиент просто перечисляет реально пришедшие ключи "${lang}_*" по всем
    // сегментам, не полагаясь на фиксированный список имён.
    const transEntriesByLang = {};
    const keysByLang = {};
    for (const seg of suttaData.segments) {
        if (!seg.translations) continue;
        for (const lang of columns) {
            if (!keysByLang[lang]) keysByLang[lang] = [];
            for (const key of Object.keys(seg.translations)) {
                if (key.startsWith(`${lang}_`) && !keysByLang[lang].includes(key)) {
                    keysByLang[lang].push(key);
                }
            }
        }
    }
    // Several translators of one language arrive in the response's own (database) order — put
    // them in the order the user picked instead, so "сделать основным" in the popover actually
    // moves that translation to the top of the language's stack. Keys the choice doesn't mention
    // (a language still on the server's priority default) keep the order they came in.
    const trnChoice = getTranslatorChoice();
    columns.forEach(lang => {
        const picked = Array.isArray(trnChoice[lang]) ? trnChoice[lang] : [];
        const keys = (keysByLang[lang] || []).slice().sort((a, b) => {
            const ia = picked.indexOf(a), ib = picked.indexOf(b);
            return (ia === -1 ? 1e9 : ia) - (ib === -1 ? 1e9 : ib); // finite: two unpicked keys must compare equal, not NaN
        });
        keysByLang[lang] = keys;
        transEntriesByLang[lang] = keys.map(key => ({
            translatorId: key.slice(lang.length + 1), key, data: {}
        }));
    });
    // Who is on screen right now, per language — the popover ticks these, so a language left on
    // the server's priority default shows a real name instead of nothing (home.js).
    READER_MODE.shownTranslators = keysByLang;

    /* The flat, user-ordered list of everything that will be printed under each Pāḷi line.
       Grouping by language ("all the Russians, then all the English") is what made
       "о·рус, Sujato·англ, SV·рус" impossible to express; the saved stack owns the order now and
       the two render loops below walk THIS, not columns × translators. Anything the server sent
       that the stack doesn't mention (a fallback translator, a language just switched on) keeps
       its server order at the end rather than disappearing. */
    // A shared link (?translators=, readerShareUrl) also carries the sender's line order.
    const urlTrn = new URLSearchParams(location.search).get('translators');
    const stackOrder = urlTrn ? urlTrn.split(',').filter(k => k.includes('_')) : getStack();
    const orderedEntries = [];
    for (const key of stackOrder) {
        const lang = key.slice(0, key.indexOf('_'));
        const pool = transEntriesByLang[lang] || [];
        // Точное совпадение, а если этого переводчика у текста нет — место в порядке всё равно
        // держит его язык (сервер подставил другого по приоритету). Иначе русская строка, чей
        // переводчик не переводил эту сутту, уезжала в конец, за английскую.
        const entry = pool.find(e => e.key === key)
            || pool.find(e => !orderedEntries.some(o => o.entry === e));
        if (entry && !orderedEntries.some(o => o.entry === entry)) orderedEntries.push({ lang, entry });
    }
    for (const lang of columns) {
        for (const entry of (transEntriesByLang[lang] || [])) {
            if (!orderedEntries.some(o => o.entry === entry)) orderedEntries.push({ lang, entry });
        }
    }
    // First real render in "multi" with nothing saved yet seeds the stack from what the server
    // actually chose — so the window opens on the true current state instead of empty.
    if (READER_MODE.modeKey === 'multi' && !stackOrder.length && orderedEntries.length) {
        setStack(orderedEntries.map(o => o.entry.key));
    }
    READER_MODE.stack = orderedEntries.map(o => o.entry.key);

    /* Whose line is whose: with two or more translations on screen, each line starts with a quiet plate - the
       translator in 3-4 letters (SUJ, TNS, BRM), the full name in its title. Owner, Trello Nc4FWak9: the coloured
       bars said nothing; the plates match the editions' (MS/BJT/VRI). Drawn by CSS from data-tag (.dg-tag::before),
       so it is not part of the text - copying, the voice and the search highlight never see it. One language alone
       (single mode) gets no plate. */
    // ...and once any plate is on screen, every text has one (owner 2026-10-31: «как только где-то появились плашки - на
    // всех остальных»): another Pali edition shown plates the single translation too, two translations plate the lone
    // Mahāsaṅgīti line (editionLines, platesOn).
    const edsAsked = (isMnemonicMode(READER_MODE.modeKey) || isDualScriptMode(READER_MODE.modeKey)) ? [] : getEditions();
    const edsOnScreen = edsAsked.filter(e => e === 'ms' || (Array.isArray(suttaData.editions) && suttaData.editions.includes(e)));
    const otherPaliShown = edsOnScreen.length > 1 || (edsOnScreen.length === 1 && edsOnScreen[0] !== 'ms');
    const tagAll = orderedEntries.length >= 2 || (otherPaliShown && orderedEntries.length >= 1);
    const platesOn = tagAll || otherPaliShown;
    for (const { lang, entry } of orderedEntries) {
        entry.cueClass = '';
        entry.cueTitle = '';
        entry.cueTag = '';
        if (!tagAll) continue;
        entry.cueClass = ' dg-tag';
        entry.cueTag = translatorTag(entry.translatorId);
        const raw = (window.siteTranslators && window.siteTranslators[lang] && window.siteTranslators[lang][entry.translatorId]) || entry.translatorId;
        entry.cueTitle = String(raw).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    }

    for (const seg of suttaData.segments) {
        htmlData[seg.segment] = seg.html || "{}";
        paliData[seg.segment] = seg.root_text || undefined;
        varData[seg.segment] = seg.variant || undefined;
        // dualScript mode only (dev/dev_en) — the original ISO/Latin Pali line, kept alongside
        // the script-converted paliData above (see dg-light.js's root_text_iso stash).
        paliIsoData[seg.segment] = seg.root_text_iso || undefined;
        if (seg.editions) for (const ed in seg.editions) (edMaps[ed] ||= {})[seg.segment] = seg.editions[ed];

        columns.forEach(lang => {
            transEntriesByLang[lang].forEach(entry => {
                entry.data[seg.segment] = (seg.translations && seg.translations[entry.key]) || undefined;
            });
        });
    }

    // Подпись была захардкожена "Pāḷi Рус" всегда, даже когда реально показан английский
    // перевод (владелец: "почему Пали Рус кнопка? Пали Рус когда русская локаль, когда англ —
    // Pali Eng"). columns[0] — реальный язык текущего режима (см. комментарий выше), берём
    // отсюда, не гадаем. Карта на будущее короткая (ru/en — единственные языки с записью в
    // mode-table.json сейчас, см. CLAUDE.md) — для нового языка без своей подписи фолбэк
    // на code.toUpperCase(), не падает молча.
    const langLabels = { ru: 'Рус', en: 'Eng' };
    const secondLangLabel = langLabels[columns[0]] || (columns[0] ? columns[0].toUpperCase() : 'Рус');
    // Was: a SECOND <button id="language-button"> baked directly into this HTML string and
    // injected into #sutta on every render — duplicate id alongside the persistent page-level
    // one (search/index.html), and #language-button's CSS is position:fixed (same corner) so
    // both rendered stacked exactly on top of each other — a ghosted/doubled "Pāḷi/Eng" pill
    // (owner, screenshot: reader only, correctly not present in search results since results
    // never injects this HTML at all). toggleThePali() below (getElementById, first DOM match)
    // could end up binding its click listener to whichever instance won, leaving the other a
    // dead visual duplicate. Update the ONE real page-level button's label instead of creating
    // a second element — same dynamic per-mode text (Pāḷi Eng / Pāḷi Рус), no duplicate id.
    const languageButtonEl = document.getElementById('language-button');
    if (languageButtonEl) {
        languageButtonEl.textContent = `Pāḷi ${secondLangLabel}`;
        languageButtonEl.title = readerUiLang() === 'ru' ? 'Переключить язык (Alt+Z или Alt+Space)' : 'Switch language (Alt+Z or Alt+Space)';
    }
    let html = '';

    // Finds the last "class='rule'" segment BEFORE the "Vinītavatthu" appendix (SC marks it
    // with class='vinaya-vinita') — a rule's wording gets amended several times through its
    // origin story (multiple 'rule'-classed <p>s), the last one before the appendix is the
    // actual final ruling. The Vinītavatthu itself is a separate block of unrelated precedent
    // cases that SC also happens to tag class='rule' (e.g. "you may close the door..."), so it
    // must be excluded or the anchor lands on a random case ruling instead of the real rule.
    // "patimokkha" (the old class name this searched for) no longer appears in this data at
    // all — that's why the link had stopped showing up.
    let finalRulingAnchor = "";
    if (slug.includes("bu-") || slug.includes("bi-")) {
        for (let seg in htmlData) {
            const h = htmlData[seg];
            if (!h) continue;
            if (h.includes("vinaya-vinita")) break;
            if (h.includes("class='rule'")) finalRulingAnchor = seg.substring(seg.indexOf(':') + 1);
        }
    }

    const allTransData = columns.flatMap(lang => transEntriesByLang[lang].map(e => e.data));
    const segments = window.mergeGathas(htmlData, [paliData, varData, ...allTransData], Object.values(edMaps));
    // .quote отличает реальный текст сегмента (который можно скрыть переключателем
    // Pāḷi/Рус) от byline/заголовков с тем же .pli-lang, которые всегда должны быть видны
    // (см. #sutta.hide-pali .pli-lang.quote в uiextra.css).
    const pliClass = "pli-lang inputscript-ISOPali quote";
    // Scopes the memorize-only CSS (bigger .pli-lang, .mem-trigger/.mem-bubble, etc. — see
    // reader/css/uiextra.css) so it doesn't leak into every other mode's normal rendering.
    const isMemModeRender = isMnemonicMode(READER_MODE.modeKey);
    document.body.classList.toggle('dg-mode-mem', isMemModeRender);
    // Scopes the devanagari-only CSS (main .pli-lang line bumped up ~1.2x — the converted
    // script reads smaller than Latin at the same font-size, see reader/css/uiextra.css).
    const isDevModeRender = isDualScriptMode(READER_MODE.modeKey);
    document.body.classList.toggle('dg-mode-dev', isDevModeRender);
    // Same "default, not a lock" as switchReaderMode() — covers a cold load straight into
    // ?mode=memorize/devanagari (bookmark, shared link), which never goes through that function.

    // The Pali texts this render shows: the chosen editions this text has, in the chosen order. An edition without the
    // text (they cover DN MN SN AN) is left out and named in a quiet note; nothing left = MS as always.
    const chosenEds = (isMemModeRender || isDevModeRender) ? ['ms'] : getEditions();
    const edPresent = ['ms'].concat(Array.isArray(suttaData.editions) ? suttaData.editions : []);
    let shownEds = chosenEds.filter(e => edPresent.includes(e));
    const absentEds = chosenEds.filter(e => !edPresent.includes(e));
    if (!shownEds.length) shownEds = ['ms'];
    const edSingle = shownEds.length === 1 && shownEds[0] !== 'ms';   // the text read in one other edition
    const edMulti = shownEds.length > 1;                              // a line per edition / a column per edition
    // Siam Rath has no Pātimokkha: th for pli-tv-bu-pm is Mahāmakuṭa's Bhikkhupāṭimokkhapāli (offline-data root/build
    // README); the one such text, so an exception here, not an edition of its own (owner 2026-11-17)
    const edInfo = id => (id === 'th' && suttaData.sutta_id === 'pli-tv-bu-pm'
        ? { id: 'th', tag: 'MM', ru: 'Mahāmakuṭa', en: 'Mahāmakuṭa', country: { ru: 'Таиланд', en: 'Thailand' } }
        : READER_EDITIONS.find(e => e.id === id));
    // the interface's language (dhamma-i18n.js), not the reading one: an English page with a Russian translation (or a
    // Thai one) read "Отличия" and Russian column names (owner 2026-10-31)
    const uiLang = readerUiLang();
    const uiRu = uiLang === 'ru';
    // Column view with three texts or more (editions + translations): one grid column per text, a pinned header with
    // the full names, sideways scrolling on a phone (reader/css/uiextra.css .dg-grid). Two texts keep the old halves.
    // Pāḷi only (the pill, or "−" on the last translation's column) with several editions: the grid is the editions alone
    const trnCols = edMulti && localStorage.getItem('paliToggle') === 'pli' ? [] : orderedEntries;
    const gridCols = (edMulti ? shownEds.length : 1) + trnCols.length;
    const useGrid = (gridCols >= 3 || (edMulti && gridCols >= 2)) && !isMemModeRender && !isDevModeRender;
    // every column's place: the Pali first by default, or where the reader put them (window.dgColOrder)
    const colKeys = window.dgColOrder((edMulti ? shownEds : [shownEds[0]]).map(e => `ed:${e}`).concat(trnCols.map(({ entry }) => `tr:${entry.key}`)));
    const colIndex = {};   // column key ("ed:pts", "tr:ru_o") -> its grid column
    colKeys.forEach((k, i) => { colIndex[k] = i + 1; });
    // The order the columns were put in (moved or switched in the header, dgColOrder) is the order of the lines too: in the
    // lines view the editions' lines and the translations stayed in their old order (owner 2026-11-08: «смена колонок в
    // сравнить не меняет порядок в режиме в строку»). The editions' Differences compare them in this order in both views.
    const lineEds = edMulti ? colKeys.filter(k => k.startsWith('ed:')).map(k => k.slice(3)).filter(e => shownEds.includes(e)) : shownEds;
    const lineTrn = orderedEntries.slice().sort((a, b) => (colIndex[`tr:${a.entry.key}`] || 999) - (colIndex[`tr:${b.entry.key}`] || 999));
    const colOf = {};   // translation key -> its grid column
    orderedEntries.forEach(({ entry }, k) => { colOf[entry.key] = colIndex[`tr:${entry.key}`] || (edMulti ? shownEds.length : 1) + k + 1; });
    let editionsHead = '', colsHead = '';
    if (useGrid) {
        // A tap on a column's name switches what the column shows (home.js, the column menu): another edition, or
        // another translator (owner 2026-10-31: «переключить по заголовку… и переводчиков»).
        const cells = (edMulti ? shownEds : [shownEds[0]]).map(e => [`ed:${e}`, edInfo(e)[uiRu ? 'ru' : 'en']])
            .concat(trnCols.map(({ lang, entry }) => {
                const raw = (window.siteTranslators && window.siteTranslators[lang] && window.siteTranslators[lang][entry.translatorId]) || entry.translatorId;
                return [`tr:${entry.key}`, window.dgTrnLabel(raw) + ' · ' + lang];
            }))
            .sort((a, b) => colIndex[a[0]] - colIndex[b[0]]);
        // Each name can be dragged sideways to move its column (home.js); the last column carries + (open the
        // Translations window to add a text) and − (drop this column) (owner 2026-10-31).
        // every column: − drops it, + adds a text to its right (owner 2026-10-31: «на каждой колонке»); − first, + nearer
        // the corner, where the hand goes by itself and only adds
        const pm = `<span class="dg-col-pm"><button type="button" data-col-del title="${uiRu ? 'Убрать эту колонку' : 'Remove this column'}">−</button>` +
            `<button type="button" data-col-add title="${uiRu ? 'Добавить колонку справа' : 'Add a column to the right'}">+</button></span>`;
        colsHead = `<div class="dg-cols-head"><div class="dg-cols-head-in">${cells.map(([k, n], i) =>
            `<span class="dg-col-cell" data-col-cell="${k}"><button type="button" data-col="${k}">${n}</button>${pm}</span>`).join('')}</div></div>`;
    }
    if (absentEds.length && absentEds.some(e => e !== 'ms')) {
        const tags = absentEds.map(e => edInfo(e).tag).join(', ');
        editionsHead += `<p class="dg-ed-note">${uiRu ? `Этого текста нет в издании ${tags}.` : `This text is not in ${tags}.`}</p>`;
    }
    // "Differences" in the free middle of the prev/next row (owner 2026-10-31: «на видное место… большую кнопку»),
    // there whenever two Pali texts are compared (several editions, or one edition against the Mahāsaṅgīti)
    const navRow = document.getElementById('navigation');
    let diffBtn = document.getElementById('dg-diff-btn');   // a toggle, the shell's .dg-tgl in the header links' blue (owner)
    if (navRow && !diffBtn) {
        diffBtn = document.createElement('button');
        diffBtn.type = 'button';
        diffBtn.id = 'dg-diff-btn';
        diffBtn.innerHTML = '<span class="dg-tgl" aria-hidden="true"></span><span></span>';
        diffBtn.addEventListener('click', () => window.dgSetEditionsDiff(diffBtn.getAttribute('aria-pressed') !== 'true'));
        navRow.insertBefore(diffBtn, document.getElementById('next'));
    }
    if (diffBtn) {
        diffBtn.hidden = !edMulti;   // several editions only (owner: one edition = nothing to compare on screen)
        diffBtn.lastChild.textContent = uiRu ? 'Отличия' : 'Differences';
        diffBtn.setAttribute('aria-pressed', String(window.dgEditionsDiff()));
        diffBtn.title = uiRu ? 'Подсветить отличия изданий' : 'Highlight where the editions differ';
    }
    if (suttaArea) {
        suttaArea.classList.toggle('dg-diff-on', window.dgEditionsDiff());
        // a multi-edition text with no translations has no translation columns to hide or show;
        // marking it gridPaliOnly='1' caused toggleThePali()->setLanguage() to rebuild forever (Gemini review 2026-12-13)
        if (edMulti && orderedEntries.length) suttaArea.dataset.gridPaliOnly = trnCols.length ? '0' : '1';
        else delete suttaArea.dataset.gridPaliOnly;
        suttaArea.classList.toggle('dg-grid', useGrid);
        suttaArea.classList.toggle('dg-eds', edMulti);
        // Pāḷi only with several editions keeps its columns (showPali), but showPali ran before this render had marked
        // the editions (dg-eds), so a link with pali=pli&view=columns opened as lines (owner 2026-11-01, sn19.1)
        if (edMulti && localStorage.getItem('paliToggle') === 'pli' && (localStorage.getItem('viewMode') || 'alternate') === 'columns') suttaArea.classList.add('column-view');
        suttaArea.style.setProperty('--dg-ncols', gridCols);
    }

    // The Pali part of one segment. MS only: the text as it was. One other edition: its line, or the MS line plated "MS"
    // where it has none. Several: one line per edition, plated (CSS hides the plates in the grid, where the header
    // names the column); a line an edition lacks is "—", a heading it lacks stays empty (no plates on headings).
    edDiffSets = []; edDiffJob++;   // this render's Differences, drawn after it (runEditionDiffs)
    function editionLines(segment, msText, linkStart = '', linkEnd = '') {
        const heading = /^0\./.test(segment.slice(segment.indexOf(':') + 1));
        // plates on headings too once plates are on: the translations' title lines carry theirs (owner 2026-10-31)
        // the copy links inside the line: after a line (display:block, uiextra.css) the link fell to a line of its own,
        // under the title's speaker (owner 2026-11-01: «динамик и скрепка на одной строчке»)
        if (!edSingle && !edMulti) return platesOn ? `<span class="dg-ed-line dg-tag" data-ed="ms" data-tag="MS">${linkStart}${msText}${linkEnd}</span>` : linkStart + msText + linkEnd;
        if (edSingle) {
            const t = (edMaps[shownEds[0]] || {})[segment];
            if (t !== undefined) return `<span class="dg-ed-line dg-tag" data-ed="${shownEds[0]}" data-tag="${edInfo(shownEds[0]).tag}">${linkStart}${t.trim()}${linkEnd}</span>`;
            return `<span class="dg-ed-fill dg-tag" data-tag="MS" title="${uiRu ? 'Этой строки нет в издании, она из Mahāsaṅgīti' : 'Not in this edition: the Mahāsaṅgīti line'}">${linkStart}${msText}${linkEnd}</span>`;
        }
        const texts = lineEds.map(e => e === 'ms' ? msText : (edMaps[e] || {})[segment]);
        const dd = !heading && texts.filter(t => typeof t === 'string' && t.trim()).length > 1 ? ` data-dd="${edDiffSets.push(texts) - 1}"` : '';
        // a heading line only one edition has (the MS "Majjhima Nikāya 10"): in the first Pali column, not under its edition's
        // name further right with the columns before it empty (the national canons came first from 2026-11-14)
        const lone = heading && texts.filter(t => typeof t === 'string' && t.trim()).length === 1;
        const firstEdCol = Math.min(...lineEds.map((e, k) => colIndex[`ed:${e}`] || k + 1));
        return lineEds.map((e, k) => {
            const t = texts[k];
            const tag = ` data-tag="${edInfo(e).tag}"${dd}`;
            const cls = 'dg-ed-line dg-tag';   // the plate: .dg-tag::before from data-tag (home.css), as the translators'; a heading's too
            const c = lone && typeof t === 'string' && t.trim() ? firstEdCol : (colIndex[`ed:${e}`] || k + 1);
            if (t === undefined) return `<span class="${cls} is-gap${heading ? ' is-empty' : ''}" data-ed="${e}" style="--c:${c}"${tag}>${heading ? '' : '—'}</span>`;
            return `<span class="${cls}" data-ed="${e}" style="--c:${c}"${tag}>${linkStart}${typeof t === 'string' ? t.trim() : t}${linkEnd}</span>`;
        }).join('');
    }

    for (let i = 0; i < segments.length; i++) {
        let segment = segments[i];

        let [openHtml, closeHtml] = htmlData[segment].split(/{}/);
        openHtml = openHtml || ''; closeHtml = closeHtml || '';

        let startIndex = segment.indexOf(':') + 1;
        let anchor = segment.substring(startIndex);
        // a range text (an1.1-10, dhp1-20, pli-tv-bu-vb-as1-7): local numbers repeat across the
        // texts merged into it, so the anchor is the full segment id. Same test in search-render.js.
        if (/\d-\d/.test(slug)) {
            anchor = segment;
        }

        // (the line's address is worked out on a click now: reader/common.js dgCopyLinkUrl)

        window.applyRemovePunct(paliData, segment);
        // Matches prod's devanagari.js (applyRemovePunct called on BOTH lines) — the ISO/Latin
        // second line gets the same punctuation-removal treatment as the converted-script line.
        window.applyRemovePunct(paliIsoData, segment);
        for (const ed in edMaps) window.applyRemovePunct(edMaps[ed], segment);
        // Captured BEFORE the search-highlight block below wraps matches in <b> tags — the
        // mnemonic transform (transformToMnemonic) splits on punctuation/whitespace and would
        // shred an HTML tag into garbage "words". Same ordering as prod's memorize.js (its copy
        // is taken before highlighting runs there too).
        const isMemMode = isMnemonicMode(READER_MODE.modeKey);
        const memRawPali = isMemMode && paliData[segment] !== undefined ? paliData[segment] : null;
        const isDevMode = isDualScriptMode(READER_MODE.modeKey);

        let finder = (params.get("s") || "").replace(/ṃ/g, "ṁ");
        if (finder && finder.trim() !== "") {
            // A plain search word is matched the way search matches it: punctuation between its
            // letters in the text is ignored ("evaṁ bhikkhave" → "evaṁ, bhikkhave",
            // core/search-core.js punctTolerantPattern). A regex keyword stays as typed.
            const highlightFinder = finderHighlighter(finder);
            try {
                if (paliData[segment]) paliData[segment] = highlightFinder(paliData[segment]);
                if (varData[segment]) varData[segment] = highlightFinder(varData[segment]);
                allTransData.forEach(data => {
                    if (data[segment]) data[segment] = highlightFinder(data[segment]);
                });
                for (const ed in edMaps) if (edMaps[ed][segment]) edMaps[ed][segment] = highlightFinder(edMaps[ed][segment]);
            } catch (error) {}
        }

        // no onclick with the address: reader/common.js works it out from the line on a click (536 KB of dn16's page)
        const linkToCopyStart = `<a class="text-decoration-none copyLink copyLink-start" role="none"></a>`;
        let linkToCopy = `<a class="text-decoration-none copyLink" role="none"></a>`;

        let hasAnyContent = paliData[segment] !== undefined || allTransData.some(data => data[segment] !== undefined);
        if (!hasAnyContent) continue;

        let inner = '';
        if (paliData[segment] !== undefined) {
            // Memorize mode: main line is the first-letter mnemonic (dict-ignore — clicking a
            // letter opens the word-reveal bubble via its own onclick, not the dictionary
            // popup), variant line skipped (not part of the memorization drill).
            const pliContent = isMemMode && memRawPali !== null
                ? transformToMnemonic(memRawPali.trim())
                : paliData[segment].trim();
            const pliSpanClass = isMemMode ? pliClass + ' dict-ignore' : pliClass;
            // Several editions: every edition line carries the segment's copy links itself (lines and columns alike),
            // so each line keeps its context menu at its start and after its end (owner 2026-10-31)
            const pliCol = useGrid && !edMulti ? ` style="--c:${colIndex[`ed:${shownEds[0]}`] || 1}"` : '';
            inner += `<span class="${pliSpanClass}" lang="pi"${pliCol}>${editionLines(segment, pliContent, linkToCopyStart, linkToCopy)}`;
            // dualScript mode (dev/dev_en): variant stays attached to the ISO/Latin line below
            // (matches prod's devanagari.js), not the script-converted main line here. The variant line belongs to the
            // MS text: gone when MS itself is not shown.
            if (!isMemMode && !isDevMode && shownEds.includes('ms') && varData[segment] !== undefined && varData[segment] !== '') {
                inner += `<font class="variant"><br>${linkToCopyStart}${varData[segment].trim()}${linkToCopy}</font>`;
            }
            inner += `</span>`;
        }
        // Все переводы сегмента — в общей .right-column (как на проде): CSS колоночного режима
        // (.column-view .right-column [class*="-lang"]) укладывает их блоками друг под другом,
        // без этой обёртки они текут в одну строку вперемешку. Класс — настоящий язык
        // ("${lang}-lang", нужен для hide-pali/hide-english/hide-russian, см. uiextra.css) плюс
        // .lang-2nd на второй и далее переводчик (позиционный маркер стиля, не языковой —
        // uiextra.css/rus-multi.css красят .lang-2nd приглушённым цветом).
        let rightColumnHtml = '';
        if (isMemMode) {
            // Matches prod: the "second line" isn't a translation, it's the full (untransformed)
            // Pali — the actual memorization check ("did the letters remind me of the real
            // words?"), not a translation. Reuses the mode's own family language class
            // (columns[0], e.g. "ru-lang") purely so the existing Pāḷi/Рус hide toggle still
            // shows/hides it — the content is still Pali, not a translation.
            const refLang = (columns && columns[0]) || 'ru';
            if (paliData[segment] !== undefined) {
                rightColumnHtml = `<span class="${refLang}-lang quote" lang="pi">${linkToCopyStart}${paliData[segment].trim()}${linkToCopy}</span>`;
            }
        } else if (isDevMode) {
            // The actual "Devanagari mode": main line above is Pali in the selected non-Latin
            // script, this second line is the SAME Pali in ISO/Latin script (greyed out, exactly
            // as prod's devanagari.js does it) — not a translation at all. Variant lives here,
            // under the Latin line, same as prod.
            const refLang = (columns && columns[0]) || 'ru';
            if (paliIsoData[segment] !== undefined) {
                rightColumnHtml = `<span class="${refLang}-lang greyedout quote" lang="pi">${linkToCopyStart}${paliIsoData[segment].trim()}${linkToCopy}`;
                if (varData[segment] !== undefined && varData[segment] !== '') {
                    rightColumnHtml += `<font class="variant"><br>${linkToCopyStart}${varData[segment].trim()}${linkToCopy}</font>`;
                }
                rightColumnHtml += `</span>`;
            }
        } else {
            // Все переводы сегмента — в общей .right-column (как на проде): CSS колоночного режима
            // (.column-view .right-column [class*="-lang"]) укладывает их блоками друг под другом,
            // без этой обёртки они текут в одну строку вперемешку. Класс — настоящий язык
            // ("${lang}-lang", нужен для hide-pali/hide-english/hide-russian, см. uiextra.css) плюс
            // .lang-2nd на второй и далее переводчик (позиционный маркер стиля, не языковой —
            // uiextra.css/rus-multi.css красят .lang-2nd приглушённым цветом).
            let transIndex = 0;
            lineTrn.forEach(({ lang, entry }) => {
                const val = entry.data[segment];
                // '' = missing here (mergeGathas fills gaps with ''): no empty line with a bare translator plate
                if (val !== undefined && val !== '') {
                    const posClass = transIndex === 0 ? '' : ' lang-2nd';
                    // A second translation of the SAME language is the only case the text itself
                    // can't disambiguate — mark just those, and only the extra ones (see
                    // dupLangs below). Everything else prints clean, no translator name per line.
                    rightColumnHtml += `<span class="${lang}-lang${posClass}${entry.cueClass || ''} quote" lang="${lang}" data-translator="${entry.translatorId}"${entry.cueTag ? ` data-tag="${entry.cueTag}"` : ''}${entry.cueTitle ? ` title="${entry.cueTitle}"` : ''}${useGrid ? ` style="--c:${colOf[entry.key]}"` : ''}>${linkToCopyStart}${val.trim()}${linkToCopy}</span>`;
                    transIndex++;
                }
            });
        }
        if (rightColumnHtml) inner += `<span class="right-column">${rightColumnHtml}</span>`;

        html += `${openHtml}<span id="${anchor}">${inner}</span>${closeHtml}\n\n`;
    }

    // Как на проде: "Pāḷi MS" отдельно от переводчиков, переводчики — в своей обёртке
    // .right-column, разделены <br>. Первый — "Пер. "/"Trn: ", второй и далее — "Перевод N: "
    // (тот же язык, как в mt) или короткая метка языка (другой язык, как в ml — "Eng: ").
    // Класс — настоящий язык ("${lang}-lang", для hide-pali/hide-english/hide-russian, wildcard
    // [class*="-lang"] в uiextra.css) плюс .lang-2nd на второй и далее переводчик — позиционный
    // маркер стиля (приглушённый цвет), не языковой. См. тот же приём в тексте сегментов ниже.
    const allEntries = orderedEntries;
    // Номер второго и следующих переводов считается ВНУТРИ языка, а не по всему списку: с тех
    // пор как языки можно чередовать, сквозной индекс врал — второй английский при наборе
    // "Sujato·англ, o·рус, Thanissaro·англ" подписывался "Translation 3".
    const nthInLang = new Map();
    const translatorSpans = allEntries.map(({ lang, entry }, i) => {
        const nth = (nthInLang.get(lang) || 0) + 1;
        nthInLang.set(lang, nth);
        let displayName = (window.siteTranslators && window.siteTranslators[lang] && window.siteTranslators[lang][entry.translatorId])
            || (entry.translatorId.charAt(0).toUpperCase() + entry.translatorId.slice(1));
        let label;
        if (i === 0) {
            label = lang === 'ru' ? 'Пер. ' : lang === 'en' ? 'Trn: ' : `${lang}: `;
        } else if (nth > 1) {
            label = lang === 'ru' ? `Перевод ${nth}: ` : lang === 'en' ? `Translation ${nth}: ` : `${lang} ${nth}: `;
        } else {
            label = lang === 'ru' ? 'Рус: ' : lang === 'en' ? 'Eng: ' : `${lang}: `;
        }
        const rowClass = (i === 0 ? `${lang}-lang` : `${lang}-lang lang-2nd`) + (entry.cueClass || '');
        return `<span class="${rowClass}" lang="${lang}"${entry.cueTag ? ` data-tag="${entry.cueTag}"` : ''}> ${label}${displayName}</span>`;
    });

    // Owner: "не загружать интерфейс" — only the main translator stays on the byline; every
    // further one (other languages, or a 2nd translator of the same language) folds under a
    // "*" right after it. Not <details>: that isn't phrasing content, the parser would close
    // the <p> around it. The "*" toggle is one delegated click handler in home.js.
    const [firstTranslator, ...moreTranslators] = translatorSpans;
    const bylineTranslators = moreTranslators.length
        ? `${firstTranslator}<button type="button" class="dg-trn-star" aria-expanded="false" title="${window.isRuPath ? 'Другие переводчики' : 'Other translators'}">*</button><span class="dg-trn-rest" hidden>${moreTranslators.join('<br>')}</span>`
        : (firstTranslator || '');
    const translatorByline = `<div id="trn" class="byline${edMulti ? ' dg-eds-byline' : ''}">
    <p><span class="pli-lang" lang="pi">Pāḷi ${lineEds.map(e => e === 'ms'
        ? '<a class="text-decoration-none text-reset" href="/assets/common/abbr.html?s=ms" title="Mahāsaṅgīti Pāḷi">MS</a>'
        : edInfo(e).credit
            ? `<a class="text-decoration-none text-reset" href="${edInfo(e).creditUrl}" target="_blank" title="${window.dgEditionLabel(edInfo(e), uiRu)} · ${edInfo(e).credit}">${edInfo(e).tag}</a>`
            : `<span title="${window.dgEditionLabel(edInfo(e), uiRu)}">${edInfo(e).tag}</span>`).join(' · ')}</span>
    <span class="right-column">${bylineTranslators}</span></p></div>`;

    let cleanSlugReady = slug;
    // The text's own slug for TTS: it used to live on the header's Voice link; with that gone,
    // voice.js's pageVoiceSlug() reads it from here (the session name and the /api/text fetch).
    window.dgVoiceSlug = `${texttype}/${cleanSlugReady}`;

    // Mode-switch links (Ru/En/R+R/E+E/Mem/Dev/R+E) moved to the burger drawer's reading-modes
    // list (search/js/home.js paintReaderModes()) — no longer duplicated here.
    let scLink = `<p class="sc-link">`;

    if (typeof window.generateThirdPartyLinks === 'function') {
        scLink += window.generateThirdPartyLinks(slug, cleanSlugReady, texttype, transEntriesByLang[columns[0]][0]?.translatorId);
    }
    
    if (finalRulingAnchor) {
        scLink += `&nbsp;<a href="#${finalRulingAnchor}" title="${uiRu ? 'К окончательному правилу' : 'To the final ruling'}" class="dg-header-link">Final</a>`;
    }
    scLink += "</p>";

    // Goes into single-quoted href='{dUrl}' (lang_*.json): no #hash, and a ' left in the path
    // (/dn22:1.1'onmouseover=...) must not close the attribute.
    const origUrl = (window.dgSegmentUrl ? window.dgSegmentUrl(window.location.href, '') : window.location.href.split('#')[0])
        .replace(/'/g, '%27');
    let dUrl = origUrl.replace("/r/", "/d/");
    let thUrl = origUrl.replace("/r/", "/th/read/");

    const SHOW_CLOSE_AFTER = 10;
    let viewCount = parseInt(localStorage.getItem('warningViewCount')) || 0;
    viewCount++;
    localStorage.setItem('warningViewCount', viewCount);
    const canShowClose = viewCount >= SHOW_CLOSE_AFTER;
    const isWarningClosed = localStorage.getItem('warningClosed');

    // Раньше эта строка была захардкожена по-русски безусловно — на английской версии
    // (read/ee) тоже показывалась по-русски. Ключ и оба языка — в configs/reader/lang_{ru,en}.json
    // (reader.warningNote), не хардкод здесь — {dUrl}/{thUrl} те же токены-плейсхолдеры, что
    // {query} в search/index.html, подставляются вручную (dhamma-i18n.js textNode-substitution
    // не годится — этот HTML со ссылками собирается в JS, а не лежит в статичной DOM-разметке).
    const warningLabel = t('reader.warningNote', "<strong>Заметка:</strong><a class='text-decoration-none cursor-pointer' target='' tabindex='-1' aria-hidden='true' href='{dUrl}'>&nbsp;</a>Переводы, словари и комментарии сделаны не Благословенным.<a class='text-decoration-none cursor-pointer' target='' tabindex='-1' aria-hidden='true' href='{thUrl}'>&nbsp;</a>Сверяйтесь с Пали в 4 основных никаях.")
        .replace('{dUrl}', () => dUrl).replace('{thUrl}', () => thUrl); // functions: a "$'" in the URL is not a pattern
    const warning = `
        <div class="warning-container warning-box">
        <p class='warning'>
            ${warningLabel}
                ${canShowClose && !isWarningClosed ? `<span class="close-warning">×</span>` : ''}
        </p>
        </div>
    `;

    // The pinned links row lives next to #sutta, not in it (see below) — take the previous text's
    // copy out first, or getElementById would find that one instead of the new one.
    document.querySelector('#navigation-bottom > #bottom-links-container')?.remove();   // the previous text's, moved there below
    document.querySelector('.links-area + .dg-principles')?.remove();   // and its Principles · … · MP3 line, moved below
    const prevTop = document.querySelector('#reader-pane > #top-links-container');
    const prevTopY = prevTop ? prevTop.style.top : '';
    if (prevTop) prevTop.remove();
    const suttaHtml =
        `<div id="top-links-container" class="min-h-24"></div>` +
        // the columns' names first, glued to the site header from the start (owner 2026-10-31: no strip between them
        // that shrinks on the first scroll)
        colsHead +
        (!isWarningClosed ? warning : '') +
        translatorByline + 
        editionsHead +
        html + 
        // Owner (2026-09-06, production-v4 reader mock): the footer is sources → prev/next →
        // tools → legal, no second copy of the byline and the warning under the text.
        `<div id="bottom-links-container" class="min-h-24"></div>` +
        // the Principles · … · MP3 line after the links row, ready-made by the server (dg-fastify.js audioLineHtml) - the
        // same string its own text carries, in the same place
        (suttaData.audioHtml || '');
    // a redraw of the same text keeps the columns' sideways scroll (owner 2026-10-31: "−" threw the view back to the first
    // column); the browser clamps it when a column has gone, which lands on the new last one
    const prevArticle = suttaArea.querySelector(':scope > article, :scope > section.range');
    const keepLeft = prevArticle && suttaArea.dataset.slug === slug ? prevArticle.scrollLeft : 0;
    suttaArea.dataset.slug = slug;
    if (!keepServerText(suttaHtml)) suttaArea.innerHTML = suttaHtml;
    if (window.dgEditionsDiff()) runEditionDiffs();
    if (keepLeft) { const a = suttaArea.querySelector(':scope > article, :scope > section.range'); if (a) a.scrollLeft = keepLeft; }
    followHeader();   // the column header's place under the site header (placeColsHead)
    document.documentElement.classList.remove('dg-eds-loading');   // the editions are drawn (search/index.html)
    // DG app: the text came from its ru+en library at once; the mp3 line and the text's languages in the whole corpus
    // come after it (public/offline/app.js dgTextOnline) and take the library's Principles line's place. Asked once the
    // page is drawn and the browser is idle, so the request never competes with the text's own loading (owner 2026-10-26).
    const libLine = window.dgTextOnline && !/dg-audio-mp3/.test(suttaData.audioHtml || '') && suttaArea.querySelector(':scope > .dg-principles');
    if (libLine) new Promise(ok => window.requestIdleCallback ? requestIdleCallback(ok, { timeout: 3000 }) : setTimeout(ok, 500))
        .then(() => libLine.isConnected ? window.dgTextOnline(String(suttaData.sutta_id || '').toLowerCase(), suttaData.lang) : null).then(a => {
        if (!a || !libLine.isConnected || a.audioHtml === suttaData.audioHtml) return; // another text on screen by now, or already in it
        if (a.availableLangs) READER_MODE.availableLangs = a.availableLangs;
        if (a.availableTranslators) READER_MODE.availableTranslators = a.availableTranslators;
        if (Array.isArray(a.availableEditions)) READER_MODE.availableEditions = ['ms'].concat(a.availableEditions);
        const old = suttaArea.querySelector(':scope > .dg-audio-mp3');
        libLine.insertAdjacentHTML('beforebegin', a.audioHtml);
        libLine.remove(); if (old) old.remove();
    });
    
    const topContainer = document.getElementById('top-links-container');
    const bottomContainer = document.getElementById('bottom-links-container');
    if (topContainer) topContainer.innerHTML = scLink;
    // On phones this row is pinned (position:fixed, search/index.html). Inside #sutta it rode the
    // text's enter animation — a transform makes #sutta the containing block of fixed children —
    // and until applyPadding() gave it a top it sat in the flow: on every next text the row jumped
    // down into the page and back (owner, GIF: "строка ссылок дёргает экран"). Beside #sutta, at
    // the previous text's top, it stays where it was.
    if (topContainer && suttaArea.parentNode && suttaArea.parentNode.id === 'reader-pane') {
        suttaArea.parentNode.insertBefore(topContainer, suttaArea);
        if (prevTopY) topContainer.style.top = prevTopY;
    }
    if (bottomContainer) bottomContainer.innerHTML = scLink;
    // The bottom External links sit in the middle of the bottom prev/next row (owner 2026-10-31: «вместе с предыдущей и
    // следующей»); a narrow phone wraps them to a row of their own (search/css/home.css).
    const navBottom = document.getElementById('navigation-bottom');
    if (bottomContainer && navBottom) navBottom.insertBefore(bottomContainer, document.getElementById('next2'));
    // The Principles · … · 6 Pali editions · MP3 line goes last, after the tools row, just before the footer (owner
    // 2026-11-09, mockup: «давай так»): in #sutta it would sit between the text and the prev/next row
    const aboutLine = suttaArea.querySelector(':scope > .dg-principles'), linksArea = document.querySelector('.links-area');
    if (aboutLine && linksArea) linksArea.after(aboutLine);

    // Move the .dg-header-link items (Voice, the intact dropdown, optional Final) before the first icon.
    // Real direct children keep flex spacing consistent across browsers; nested menu links stay
    // inside the dropdown. Export finds them by .sc-ext-link in either header location.
    dgLastScLink = scLink;
    dgPlaceReaderLinks();

    window.renderNavigation(slug, suttaData.title, navPromise);

    // Revealed BEFORE the events: listeners read the text, and reader/common.js's TOC pill reads
    // headings by innerText, which is '' under .reader-pending's visibility:hidden — it hid the
    // pill (no headings found) until the first scroll.
    dgReaderReveal(window.__dgReplayEnter);
    window.__dgReplayEnter = false;
    window.dispatchEvent(new CustomEvent('suttaLoaded', { detail: { inPlace: !!(opts && opts.inPlace) } }));
    // 'suttaRenderedCentral' — same moment, but only in the main reader window, never inside
    // the search-results citation-preview iframe (this same megareader.js runs in both). Several
    // listeners across the codebase (reader/common.js, settings.js's dictionary preload,
    // search/index.html's applyPadding) already register for BOTH names side by side, expecting
    // this one to exist too — it never actually fired (owner report traced back to this: the
    // standalone-dictionary preload-after-text-load never ran). Scoped to the central window
    // specifically so a quick citation popup doesn't eagerly pull down a multi-MB dictionary
    // database just to preview one segment.
    window.dgReaderSlug = slug; // home.js reader subscriptions (#rsubbtn) read the open text's id
    if (window.self === window.top) window.dispatchEvent(new Event('suttaRenderedCentral'));

    window.setupVariantVisibility();

    if (canShowClose && !isWarningClosed) {
        document.querySelectorAll('.close-warning').forEach(btn => {
        btn.addEventListener('click', function() {
            localStorage.setItem('warningClosed', 'true');
            document.querySelectorAll('.warning-container').forEach(el => el.remove());
        });
        });
    }

    window.toggleThePali();
    if (typeof window.dgRenderLangPill === 'function') window.dgRenderLangPill();
    if (typeof window.addToSearchHistory === 'function') window.addToSearchHistory();
    return true;
};

window.addEventListener('popstate', (e) => {
    // Inside the SPA (search/index.html, also the app) its own popstate → routeFromUrl() reopens
    // the text via initReader(); building here too loaded and rendered every Back/Forward twice.
    if (document.getElementById('reader-pane')) return;
    if (e.state && e.state.page) {
        window.buildSutta(e.state.page);
    } else {
        // Резервный вариант, если в state пусто
        let params = new URLSearchParams(document.location.search);
        let slug = params.get("q");
        if (slug) window.buildSutta(slug);
    }
});

// ==========================================
// ИНИЦИАЛИЗАЦИЯ И МАРШРУТИЗАЦИЯ (SPA Routing)
// ==========================================
let initReaderRan = false;   // initReader: the page's first text vs one opened in place (the scroll reset)
async function initReader() {
    if (window.dgReadShareView) window.dgReadShareView();   // a shared link's view, opened by the router too (top of this file)
    await window.modeTableReady;

    // Дефолт при заходе без явного ?mode=: тип — всегда 'single' (язык режим больше не кодирует,
    // так что незачем выбирать между 'st'/'read' и т.п.), язык — из того же резолвера, что и
    // страница поиска: ?lang= → localStorage.dhammaLanguage → data-default-lang → "en"
    // (dhamma-i18n.js уже это считает, просто ждём и переиспользуем). Если режим передан явно
    // (window.READER_MODE.modeKey, см. ?mode= в reader-template.html) — ничего не трогаем.
    // Аналогично не трогаем, если явно передан ?langs= — buildSutta() всё равно шлёт его на
    // сервер напрямую (см. explicitLangs там), вывод modeKey/lang здесь только навредил бы
    // презентационным вещам, завязанным на них (панель переключения режимов и т.п.).
    // This address's ?mode=/?lang=: the SPA calls initReader for every text, modeFromUrl/langFromUrl are the first page's
    applyLegacyMode(window.location.search);   // an old key opened in place (from the history) brings its language too
    const urlQ = new URLSearchParams(window.location.search), urlMode = urlQ.get('mode'), urlLang = urlQ.get('lang');
    const explicitLangsParam = urlQ.get('langs');
    if (urlMode) READER_MODE.modeKey = urlMode;
    if (urlLang) READER_MODE.lang = urlLang;
    if (!urlMode && !(READER_MODE_EXPLICIT && !modeFromUrl) && !explicitLangsParam && window.DHAMMA_I18N_READY) {
        try { await window.DHAMMA_I18N_READY; } catch (error) {}
        // ?lang= first: the interface stays ru/en (dhamma-i18n.js uiLanguage), so DHAMMA_I18N.language is 'en' for
        // ?lang=th and the Thai text was asked as English (Sippa 2026-11-01)
        const resolvedLang = urlLang || (window.DHAMMA_I18N && window.DHAMMA_I18N.language)
            || localStorage.getItem('dhammaLanguage') || 'en';
        // The mode the user last picked (drawer / Alt+1..4) — not always 'single'.
        READER_MODE.modeKey = getSavedMode() || 'single';
        READER_MODE.lang = resolvedLang;
    }
    // Empty, or a key mode-table.json no longer has (?mode=foo, an old saved value): plain single.
    if (!READER_MODE.modeKey || (window.MODE_TABLE && !window.MODE_TABLE[READER_MODE.modeKey])) READER_MODE.modeKey = 'single';

    // Читаем URL. Игнорируем путь, если используется параметр ?q=,
    // либо берём корректную часть пути, если у вас ЧПУ.
    const urlParams = new URLSearchParams(window.location.search);
    const searchParam = urlParams.get("q");

    // Если есть параметр ?q=, используем его, иначе пытаемся распарсить путь
    let query = searchParam || window.location.pathname.split('/').filter(Boolean).pop();
    // The path segment stays percent-encoded: a shared "mn102:12.6" arrives as /mn102%3A12.6 (search/index.html
    // normalizeShareTargetQuery) and read as is found no text, so the search ran for "mn102%3a12.6" (owner, 2026-10-29).
    if (query && !searchParam) { try { query = decodeURIComponent(query); } catch (e) { /* a malformed escape: as it is */ } }

    // Старый формат: /?q=dn22#12.1 (segmentId — из хэша).
    // Новый чистый URL: /dn22:12.1 (segmentId — после ":" в самом слаге пути).
    let segmentId = window.location.hash ? window.location.hash.slice(1) : null;
    if (segmentId) { try { segmentId = decodeURIComponent(segmentId); } catch (e) { /* a malformed escape: as it is */ } }
    if (query && !searchParam && query.includes(':')) {
        const parts = query.split(':');
        query = parts[0];
        segmentId = parts.slice(1).join(':');
    }

    // another numbering (BJT, PTS, Mv/Cv - dg-text-router.js): the address stays as typed, the text and its line are ours
    const otherRef = query && !searchParam && window.DgTextRouter && window.DgTextRouter.refFor(query);
    if (otherRef) { query = otherRef.id; if (!segmentId && otherRef.segment) segmentId = otherRef.segment; }

    if (query) {
        // Заполняем инпут для удобства
        const citation = document.getElementById("paliauto");
        // Show the address the way it is typed: id, :segment and the words to find (?s=) — the
        // field used to be cut down to the bare id, dropping what the user had just entered.
        //
        // ?hide=id (comma-separated list, honoured value: id = the segment anchor) keeps that
        // anchor out of the field. Our own links carry the anchor in the path
        // ("/sn35.245:8.3?s=dūtayug"), which reads as noise in a search box — the reader still
        // scrolls to the segment, only the field says "sn35.245 dūtayug". An address typed by
        // hand has no such marker and keeps exactly what was typed.
        const findWords = new URLSearchParams(window.location.search).get('s');
        const hideSegment = (urlParams.get('hide') || '').split(',').indexOf('id') !== -1;
        if (citation) citation.value = query + (!searchParam && segmentId && !hideSegment ? ':' + segmentId : '') + (!searchParam && findWords ? ' ' + findWords : '');

        // Существование слага решает сам /api/text/:slug (200 → рендерим, 404 → поиск,
        // см. window.buildSutta) — без предзагрузки индекса всех сутт на клиенте.
        const normalizedSlug = window.normalizeSlugToDbKey ? window.normalizeSlugToDbKey(query) : query;
        // Запоминаем для живого повторного рендера при смене пунктуации/скрипта в настройках
        // (settings.js, apply-button) — без этого пришлось бы парсить URL заново или перезагружать
        // страницу целиком только ради одной текстовой настройки.
        window.currentReaderSlug = normalizedSlug;
        // Opening at a line: the line is held at its place on the screen from the first frame it exists in (the server's
        // text on a cold load - search/index.html starts the hold), and the rest of the text is laid out around it; it
        // used to be drawn from the top and then jerk down to the line (owner 2026-11-08, video of /mn13:14.3). A hold
        // already running for this line (the cold load) is kept, an SPA open starts one here.
        const hold = segmentId && !window.location.hash && window.dgHoldLine
            ? (window.dgHolding(segmentId) || window.dgHoldLine(window.dgFindLine(segmentId), window.dgLinePlace, segmentId, true)) : null;
        // The page's own first text (the address the browser loaded): it opened at the top, so anywhere else is the reader's
        // own scrolling - the server's copy of the text is up before this script wakes (see the scroll reset below).
        let coldText = false;
        try { coldText = !initReaderRan && new URL(performance.getEntriesByType('navigation')[0].name).pathname === location.pathname; } catch (e) { /* old browser: as before */ }
        initReaderRan = true;
        const rendered = await window.buildSutta(normalizedSlug);
        if (hold && !rendered) hold.stop();
        if (rendered && segmentId) {
            // Точное совпадение — обычный случай ("/dn1:1.22.2"). Префиксный запасной вариант —
            // для текстов-диапазонов: сервер, не найдя отдельной сутты an1.9, уводит на
            // "/an1.1-10:an1.9" (см. findRangeContaining в dg-light.js), а элементов с id
            // ровно "an1.9" там нет — сегменты внутри диапазона называются "an1.9:1.1" и т.д.
            const target = (typeof ScrollManager !== 'undefined' && ScrollManager.findFallbackElement)
                ? ScrollManager.findFallbackElement(segmentId)
                : document.getElementById(segmentId)
                    || document.querySelector('[id^="' + CSS.escape(segmentId) + ':"]');
            if (target) {
                // ?scroll=instant — тот же флаг, что уже понимает smoothScroll.js, и тот же, что
                // openFdg.js дописывает, открывая цитату из поиска во встроенном попапе-iframe:
                // там нужен именно резкий прыжок сразу на место, анимация в маленьком окне только
                // мешает. В новом окне/вкладке параметра нет — там прокрутка плавная, чтобы было
                // видно, ГДЕ в сутте находится найденное место. Здесь это не учитывалось вовсе:
                // scrollIntoView без behavior — всегда мгновенный, и оба случая выглядели одинаково.
                const instant = new URLSearchParams(window.location.search).get('scroll') === 'instant';
                // 'auto' defers to the CSS `scroll-behavior` of the scrolling box (:root has
                // `scroll-behavior: smooth` via Bootstrap + reader/css/index.css), so it still
                // animates instead of snapping — the literal 'instant' value bypasses that CSS.
                // A #hash target is scrolled to by smoothScroll.js (ScrollManager.scrollToHash) — two
                // scrollers racing on the same page was why the landing spot was different every time.
                if (window.location.hash && typeof ScrollManager !== 'undefined') { /* smoothScroll.js owns it */ }
                // the hold keeps the line in place until the text stops changing size: ready once the fonts are in
                else if (hold) (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(() => hold.ready());
                // the found word, not the whole segment: with several editions a segment is taller than a phone's screen,
                // and centring it left the word ~450 px above the top (QA 2026-11-07, /dn2:57.2?s=kacchap, 6 editions)
                else if (window.dgScrollToElement) window.dgScrollToElement(window.dgFoundPart ? window.dgFoundPart(target) : (target.querySelector('b.match.finder') || target), 'center', instant);
                else target.scrollIntoView({ block: 'center', behavior: instant ? 'instant' : 'smooth' });
                // Same fallback pattern as smoothScroll.js's highlightById/highlightAllById —
                // this initial-load scroll used to jump to the segment without ever marking it
                // active-word, unlike every other scroll-to-segment path in the reader.
                if (typeof window.activateSegmentForTTS === 'function') {
                    window.activateSegmentForTTS(target);
                } else {
                    target.classList.add('active-word');
                }
            }
        } else if (rendered) {
            // No segment requested — a fresh open of this text, not a return to a saved
            // position. Without this the SPA just leaves the browser wherever the PREVIOUS
            // text's scroll happened to be (buildSutta() only replaces #sutta's content, it
            // doesn't touch scroll — a real page load would naturally start at the top, but
            // this is client-side navigation, nothing resets it on its own). Owner: new text
            // opened mid-page, at the old text's leftover scroll position.
            // Not on the page's first text: the browser opened it at the top, and a reader who had begun reading the server's
            // copy was thrown back to the top after the load (owner 2026-12-08).
            if (!coldText) window.scrollTo(0, 0);
        }
    } else {
        if (typeof window.getInstructionHTML === 'function' && suttaArea) {
            // Тут ещё не было ни одного ответа сервера (buildSutta не звался) — язык берём из
            // READER_MODE.lang (уже резолвлен выше, до захода в этот блок).
            suttaArea.innerHTML = window.getInstructionHTML(READER_MODE.lang || "en");
        }
    }
}
window.initReader = initReader;

if (!window.MEGAREADER_MANUAL_INIT) {
    // Exposed so search/index.html (openReaderInPlace) can wait for the FIRST build on a cold
    // load before it drops .reader-pending — otherwise the pane was revealed before the text.
    window.__dgInitReaderPromise = initReader();
}
