// Портировано из C:\soft\dg\read\js\common.js (строки ~1-10, 2002-2411) — визуальные иконки
// play/link на заголовочной строке (id="0.1") и контекстное меню (Цитата/Ссылка/Голос/Закладка/
// Запомнить/Сравнить), открывающееся кликом по любой невидимой .copyLink ссылке. CSS для всего
// этого уже был в reader/css/uiextra.css (#segment-context-menu, .title-play-btn, .title-svg-icon,
// .copy-Link-special, .trn-title-icon) — не хватало только этой JS-логики.
//
// Легаси определял isRuPath/isLocalHost по префиксу пути (/r/, /ru/...) — здесь языка колонки
// определяется через localStorage.dhammaLanguage (см. megareader.js), не через путь.
window.isRuPath = (localStorage.getItem('dhammaLanguage') || 'en') === 'ru';
window.isLocalHost = window.location.host.includes('localhost') || window.location.host.includes('127.0.0.1');

// Set once above, at script-load time — stale after an in-SPA language switch (owner: "ссылки
// чтобы увидеть русские нужно перезагрузить страницу, но должны обновляться в СПА-режиме").
// megareader.js's switchReadingLanguage() already updates window.isRuPath synchronously for its
// own call path (the interface EN/RU toggle) — this listener is a defensive backstop for any
// OTHER path that changes the language while a reader happens to be open (dhamma-i18n.js
// dispatches this event from every setSiteLanguage() call, not just the reader's own toggle).
document.addEventListener('dhamma:languagechange', function (e) {
    if (e.detail && e.detail.language) window.isRuPath = e.detail.language === 'ru';
});

// SPA (search/index.html) injects this script LAZILY, on first text open — well after the
// page's own DOMContentLoaded already fired, so a plain 'DOMContentLoaded' listener below would
// never run (event fires once, already past). reader-template.html loads this script eagerly at
// parse time, where the plain listener was fine — SPA needs the "already ready" branch too.
function onReady(fn) {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', fn);
    } else {
        fn();
    }
}

// TODO.md общие п.2: siteLanguage — легаси-ключ, от которого напрямую зависит облачная
// синхронизация (settings.js, портирован из assets/js/settings.js почти дословно — тот же
// код читает siteLanguage при сохранении/восстановлении настроек). На странице поиска мост уже
// есть (search/index.html), в ридере его не было вообще (grep — ноль совпадений) — язык,
// выбранный в ридере, не долетал ни до легаси-страниц, ни обратно при восстановлении настроек
// из облака. Тот же паттерн: сид один раз при загрузке + досинхронизация на живую смену языка.
if (!localStorage.getItem('siteLanguage')) {
    localStorage.setItem('siteLanguage', localStorage.getItem('dhammaLanguage') || 'en');
}
window.siteLanguage = localStorage.getItem('siteLanguage') || 'en';
document.addEventListener('dhamma:languagechange', function (e) {
    var lang = e.detail && e.detail.language;
    if (!lang) return;
    window.siteLanguage = lang;
    try { localStorage.setItem('siteLanguage', lang); } catch (_) {}
});

// TODO.md ридер п.2: клик по кнопке языка (.btn-language) в шестерёнке настроек ничего не делал —
// разметка (reader-template.html) скопирована с той же кнопки на странице поиска
// (search/index.html), а обработчик клика — нет, его нигде не было. Тот же паттерн, что на
// поиске: читаем data-lang (i18n подставляет его из {{locale.targetLanguageCode}} — единственная
// кнопка-тумблер "переключить на другой язык", не пара как на поиске) и зовём setSiteLanguage().
// Она сама вызывает applySubtree() и переприменяет {{locale.*}} — кнопка сама перерисуется с
// новым target-языком, отдельно ничего обновлять не нужно.
onReady(function () {
    document.querySelectorAll('.btn-language').forEach(function (btn) {
        btn.addEventListener('click', function (event) {
            event.preventDefault();
            var newLang = this.getAttribute('data-lang');
            if (newLang && typeof window.setSiteLanguage === 'function') {
                window.setSiteLanguage(newLang);
            }
        });
    });
});

// ==========================================
// ИКОНКИ АУДИО И ПОДЕЛИТЬСЯ ДЛЯ СТРОКИ 0.1 (заголовок сутты/раздела)
// ==========================================
function addIconsTo01() {
    // "0.1" on one text; "an1.140:0.1" on a range of texts (an1.140-149 had no speakers)
    const segment01 = document.getElementById('0.1') || document.querySelector('#sutta [id$=":0.1"]');
    if (!segment01) return;

    if (segment01.classList.contains('icons-added')) return;
    segment01.classList.add('icons-added');

    const langSpans = segment01.querySelectorAll('[class*="-lang"]');

    langSpans.forEach((span, index) => {
        // Первый язык (пали) главный. В переводе дублирующая ссылка «поделиться» скрыта как раньше.
        const hideClass = index === 0 ? '' : 'trn-title-icon';

        // 1. Убираем стартовые якоря, они здесь не нужны
        const copyStarts = span.querySelectorAll('.copyLink-start');
        copyStarts.forEach(el => el.remove());

        // 2. Находим конечную ссылку и вешаем классы для CSS
        const oldLinks = span.querySelectorAll('.copyLink');
        if (oldLinks.length > 0) {
            const shareLink = oldLinks[oldLinks.length - 1];

            shareLink.classList.add('copy-Link-special');
            if (hideClass) {
                shareLink.classList.add(hideClass);
            }

            // Вставляем SVG вместо текста и прячем от TTS
            shareLink.innerHTML = '<img src="/assets/svg/link-solid-full.svg" class="title-svg-icon" alt="" aria-hidden="true">';

            // Удаляем дубликаты
            for (let i = 0; i < oldLinks.length - 1; i++) {
                oldLinks[i].remove();
            }
        }

        // 3. Добавляем SVG Play в начало — на КАЖДОЙ строке заголовка (владелец, 2026-10-31:
        // динамик вместо ссылки «Голос»/«Voice» в шапке). Пали играет пали, каждый перевод —
        // себя; больше переводов — больше динамиков, шапка свободнее. Первый перевод — то, что
        // запускает Alt+R (settings.js: .voice-start-btn), поэтому класс только у него.
        // the server's text may already carry it (dg-fastify.js textBodyHtml): reuse, give it its handler
        const drawn = span.querySelector(':scope > .title-play-btn');
        const playBtn = drawn || document.createElement('span');
        playBtn.className = 'title-play-btn' + (index > 0 ? ' trn-play-btn' : '') + (index === 1 ? ' voice-start-btn' : '');
        playBtn.title = index === 0
            ? (window.isRuPath ? 'Слушать пали' : 'Listen in Pāḷi')
            : (window.isRuPath ? 'Слушать перевод' : 'Listen to the translation');
        playBtn.innerHTML = '<img src="/assets/svg/volume-solid-full.svg" class="title-svg-icon" alt="" aria-hidden="true">';

        const play = () => {
            if (typeof window.activateSegmentForTTS === 'function') {
                // force=true: this is an explicit "play THIS" command, not a passive text click —
                // must always (re)target the dynamic-tts-btn at this segment, never just resume/
                // toggle whatever was already playing (see settings.js's addTtsButton comment).
                window.activateSegmentForTTS(span, true);

                if (!window.isVoiceScriptLoaded && typeof window.loadVoiceScripts === 'function') {
                    window.loadVoiceScripts(() => {
                        // voice.js определяет window.isRu по пути (/r/, /ru/...) при первой
                        // загрузке — у нас пути чистые (/dn22), поэтому переопределяем на
                        // основе реального языка колонки сразу после загрузки скрипта.
                        window.isRu = window.isRuPath;
                        const dynamicBtn = document.querySelector('.dynamic-tts-btn');
                        if (dynamicBtn) dynamicBtn.click();
                    });
                } else {
                    const dynamicBtn = document.querySelector('.dynamic-tts-btn');
                    if (dynamicBtn) dynamicBtn.click();
                }
            }
        };
        playBtn.addEventListener('click', (e) => { e.stopPropagation(); play(); });
        // a button for the keyboard and screen readers too: it was a bare span, out of the Tab order
        playBtn.setAttribute('role', 'button');
        playBtn.tabIndex = 0;
        playBtn.setAttribute('aria-label', playBtn.title);
        playBtn.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault(); e.stopPropagation(); play();
        });
        // Tapped while it was only the server's drawing (search/index.html dgEarlyPlay): the tap is carried out now
        playBtn.dgReady = true;
        const early = window.dgEarlyPlay;
        if (early && early.index === index && early.path === location.pathname && Date.now() - early.at < 10000) {
            window.dgEarlyPlay = null;
            setTimeout(play, 0);
        }

        // Several Pali editions (megareader.js .dg-ed-line, display:block): the speaker goes inside the first line that has
        // text, on the title's line - before them it stood alone on a line of its own (owner 2026-10-31)
        const firstEdLine = Array.from(span.querySelectorAll(':scope > .dg-ed-line')).find(l => !l.classList.contains('is-empty') && l.textContent.trim());
        if (firstEdLine) firstEdLine.insertBefore(playBtn, firstEdLine.firstChild);
        else span.insertBefore(playBtn, span.firstChild);
    });
}

// Привязываем выполнение к стандартным событиям окончания загрузки сутты
window.addEventListener('suttaLoaded', addIconsTo01);
window.addEventListener('suttaRenderedCentral', addIconsTo01);

// ==========================================
// Контекстное меню на невидимых .copyLink ссылках (Цитата/Ссылка/Голос/Закладка/Запомнить/Сравнить)
// ==========================================
// Labels come from configs/reader/lang_{lang}.json's "contextMenu" key — the same i18n files
// the rest of the reader uses (megareader.js's t()/READER_LANG_CACHE) — keyed off the reader's
// CONTENT language (window.READER_MODE.lang, set by megareader.js before any segment renders),
// not the site UI language toggle: you can read a Russian translation with an English interface,
// and the menu should match what's on screen. Falls back to the old hardcoded ru/en pair only if
// the config genuinely isn't loaded yet (defensive — buildSutta() awaits it before rendering).
function getContextMenuLabels() {
    // the interface's language, not the reading one: an English page reading Russian had a Russian menu, and it stayed in
    // the old language after a switch until a reload (owner 2026-11-06, Trello wasTZRPJ)
    const lang = (window.DHAMMA_I18N && window.DHAMMA_I18N.language) || localStorage.getItem('dhammaLanguage') || 'en';
    const cm = (window.READER_LANG_CACHE && window.READER_LANG_CACHE[lang] && window.READER_LANG_CACHE[lang].contextMenu) || null;
    const isRu = lang === 'ru';
    return {
        quote: (cm && cm.quote) || (isRu ? 'Строку' : 'Line'),
        paragraph: (cm && cm.paragraph) || (isRu ? 'Абзац' : 'Paragraph'),
        link: (cm && cm.link) || (isRu ? 'Ссылка' : 'Link'),
        share: (cm && cm.share) || (isRu ? 'Поделиться' : 'Share'),
        audio: (cm && cm.audio) || (isRu ? 'Слушать' : 'Voice'),
        bookmark: (cm && cm.bookmark) || (isRu ? 'Избранное' : 'Bookmark'),
        memo: (cm && cm.memo) || (isRu ? 'Запомнить' : 'Memorize'),
        meditate: (cm && cm.meditate) || (isRu ? 'Медитировать' : 'Meditate'),
        compare: (cm && cm.compare) || (isRu ? 'Сравнить' : 'Compare'),
        lineCopied: (cm && cm.lineCopied) || (isRu ? 'Строка скопирована' : 'Line copied'),
        paragraphCopied: (cm && cm.paragraphCopied) || (isRu ? 'Абзац скопирован' : 'Paragraph copied'),
        linkCopied: (cm && cm.linkCopied) || (isRu ? 'Ссылка скопирована' : 'Link copied')
    };
}

onReady(() => {
    const labels = getContextMenuLabels();

    // 1. Создаём HTML структуру меню
    const menuHtml = `
    <div id="segment-context-menu" class="segment-menu-hidden">
      <ul>
        <li id="sm-quote"><img src="/assets/svg/copy.svg" class="menu-icon" alt=""> ${labels.quote}</li>
        <li id="sm-paragraph"><img src="/assets/svg/copy.svg" class="menu-icon" alt=""> ${labels.paragraph}</li>
        <li id="sm-link"><img src="/assets/svg/share.svg" class="menu-icon" alt=""> ${labels.share}</li>
        <li id="sm-audio"><img src="/assets/svg/play.svg" class="menu-icon" alt=""> ${labels.audio}</li>
        <li id="sm-bookmark"><img src="/assets/svg/star-black.svg" class="menu-icon" alt=""> ${labels.bookmark}</li>
        <li id="sm-memo"><img src="/assets/svg/memo-black.svg" class="menu-icon" alt=""> ${labels.memo}</li>
        <li id="sm-compare"><img src="/assets/svg/code-compare-solid-full.svg" class="menu-icon" alt=""> ${labels.compare}</li>
      </ul>
    </div>
  `;
    document.body.insertAdjacentHTML('beforeend', menuHtml);

    const menu = document.getElementById('segment-context-menu');
    let currentContext = null;

    // The copy links carry no onclick with the line's full address any more: 9 156 of them on dn16 were 536 KB of its
    // 2.4 MB page (2026-11-14). The address is the line's own (its span's id on this page), worked out on a click; the
    // menu's «Цитата» replays a click on the link (isSimulated), answered here as the inline onclick used to.
    window.dgCopyLinkUrl = function (el) {
        const span = el && el.closest('span[id]');
        return span && window.dgSegmentUrl ? window.dgSegmentUrl(window.location.href, span.id) : window.location.href;
    };
    document.addEventListener('click', (e) => {
        if (!e.isSimulated) return;
        const a = e.target.closest && e.target.closest('.copyLink');
        if (a && !a.hasAttribute('onclick') && typeof window.copyToClipboard === 'function') window.copyToClipboard(window.dgCopyLinkUrl(a));
    });

    // 2. Открытие меню по клику на .copyLink — capture-фаза: перехватывает ДО инлайнового
    // onclick="copyToClipboard(...)" на самой ссылке (см. megareader.js), иначе клик срабатывал
    // бы дважды (инлайн + меню). "Цитата" в меню сама переигрывает клик с isSimulated=true, чтобы
    // тот самый инлайн-onclick сработал по-настоящему один раз.
    document.addEventListener('click', (e) => {
        if (e.isSimulated) return;

        const copyBtn = e.target.closest('.copyLink');

        if (copyBtn) {
            e.preventDefault();
            e.stopImmediatePropagation();

            const freshLabels = getContextMenuLabels();
            const menuItems = {
                'sm-quote': { icon: 'copy.svg', text: freshLabels.quote },
                'sm-paragraph': { icon: 'copy.svg', text: freshLabels.paragraph },
                'sm-link': { icon: 'share.svg', text: freshLabels.share },
                'sm-audio': { icon: 'play.svg', text: freshLabels.audio },
                'sm-bookmark': { icon: 'star-black.svg', text: freshLabels.bookmark },
                'sm-compare': { icon: 'code-compare-solid-full.svg', text: freshLabels.compare }
            };
            Object.entries(menuItems).forEach(([id, { icon, text }]) => {
                const el = document.getElementById(id);
                if (el) el.innerHTML = `<img src="/assets/svg/${icon}" class="menu-icon" alt=""> ${text}`;
            });

            const memoBtn = document.getElementById('sm-memo');
            if (memoBtn) {
                // Memorize or Meditate at random - the service is "Memorize & Meditate", and the owner's small surprise
                // (back 2026-11-01; be06bb7 had made it always Memorize)
                memoBtn.innerHTML = `<img src="/assets/svg/memo-black.svg" class="menu-icon" alt=""> ${Math.random() < 0.5 ? freshLabels.meditate : freshLabels.memo}`;
            }

            const parentSpan = copyBtn.closest('span[id]');
            if (!parentSpan) return;

            const onclickAttr = copyBtn.getAttribute('onclick') || '';
            const urlMatch = onclickAttr.match(/copyToClipboard\('([^']*)'\)/);
            let rawUrl = urlMatch ? urlMatch[1] : window.dgCopyLinkUrl(copyBtn);

            currentContext = {
                element: copyBtn,
                parentSpan: parentSpan,
                url: rawUrl,
                hash: parentSpan.id.toLowerCase()
            };

            menu.style.left = '-9999px';
            menu.style.top = '-9999px';
            menu.classList.remove('segment-menu-hidden');

            const btnRect = copyBtn.getBoundingClientRect();
            const menuRect = menu.getBoundingClientRect();

            const offsetTop = 25;
            const offsetLeft = 0;
            // The font-size control scales the page with CSS zoom on <html> (home.js applyUiScale).
            // Rects and scrollY come back already zoomed, style.left/top get zoomed again: at 120% the
            // menu opened ~100px off the link, and further the more the text was scrolled (issue #9).
            // Everything below is in screen px; divided by the zoom only when written.
            const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;

            let left = btnRect.left + offsetLeft;
            let top = btnRect.top + window.scrollY + offsetTop * zoom;

            if (left + menuRect.width > window.innerWidth) {
                left = window.innerWidth - menuRect.width - 10;
            }

            if (top + menuRect.height > window.innerHeight + window.scrollY) {
                top = btnRect.top + window.scrollY - menuRect.height - 10;
            }
            // never past the top of the screen: at 150 % the menu is taller than the room above the line and went off the
            // top (2026-11-14 zoom matrix); taller than the screen itself, it scrolls inside
            menu.style.maxHeight = menuRect.height > window.innerHeight - 16 ? `${(window.innerHeight - 16) / zoom}px` : '';
            menu.style.overflowY = menuRect.height > window.innerHeight - 16 ? 'auto' : '';
            if (top < window.scrollY + 8) top = window.scrollY + 8;

            menu.style.left = `${left / zoom}px`;
            menu.style.top = `${top / zoom}px`;

            return;
        }

        if (!menu.contains(e.target)) {
            menu.classList.add('segment-menu-hidden');
        }
    }, true);

    // 3. Логика кнопок меню

    // --- ЦИТАТА (одна строка) ---
    document.getElementById('sm-quote').addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.add('segment-menu-hidden');
        if (!currentContext) return;

        const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
        clickEvent.isSimulated = true;
        currentContext.element.dispatchEvent(clickEvent);
    });

    // --- АБЗАЦ (от кликнутого сегмента и до конца абзаца, т.е. до конца <p>) ---
    // Owner: "копируем с той строки откуда кликнул юзер и до конца параграфа с одним id" —
    // segments within one paragraph are rendered as sibling <span id="1.4">/<span id="1.5">/...
    // DIRECTLY inside the same block element (megareader.js builds `${openHtml}<span
    // id="${anchor}">...</span>${closeHtml}`, and openHtml/closeHtml only open/close that
    // wrapping tag on the FIRST/LAST segment of the paragraph, empty in between — verified live:
    // <p> containing #1.4..#1.8 for a prose paragraph in an4.10).
    // Owner (correction): "не всегда есть параграф... странно копировать текст которого юзер не
    // видит" — NOT every segment sits in a shared <p>. Verse/gatha texts (checked live: dhp1-20)
    // wrap EACH line in its own tiny one-child container (a bare <span> or <h2>), so
    // parentElement there is NOT a shared paragraph at all — sweeping "all children of
    // parentElement" would be safe there (only 1 child exists), but there is no guarantee some
    // OTHER text layout doesn't leave a run of bare, unwrapped segments as direct siblings under
    // a much bigger container (#sutta itself, worst case) — openHtml/closeHtml are only "" when
    // the skeleton's html field has no tag for that segment, and nothing stops many consecutive
    // segments from having that. Only trust a REAL <p> as "this is one paragraph"; anything else
    // (heading, a generic wrapper, #sutta) falls back to just the single clicked segment — same
    // scope as "Строку"/"Line", never reaching into unrelated/invisible content.
    // Reuses getSegmentTextParts() (copyToClipboard.js) per segment instead of duplicating the
    // Pali+translation extraction — same helper the single-line "Строку"/"Line" above calls.
    // Legacy copy for browsers without navigator.clipboard (or when writeText is rejected): hidden textarea + execCommand.
    const copyViaTextarea = (text) => {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        try { document.execCommand('copy'); } catch (err) { console.error('copy failed', err); }
        document.body.removeChild(textarea);
    };

    document.getElementById('sm-paragraph').addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.add('segment-menu-hidden');
        if (!currentContext || typeof window.getSegmentTextParts !== 'function') return;

        const startSpan = currentContext.parentSpan;
        const container = startSpan.parentElement;
        if (!container) return;

        // ponytail: 30-segment ceiling — a real prose paragraph is a handful of segments; this
        // is just insurance against a data quirk producing an implausibly large <p>, raise if a
        // legitimate paragraph is ever found longer than this.
        const MAX_PARAGRAPH_SEGMENTS = 30;
        let siblings = [startSpan];
        if (container.tagName === 'P') {
            siblings = Array.from(container.children)
                .filter(el => el.tagName === 'SPAN' && el.id)
                // Skip anything not actually visible (hidden toggle, collapsed, etc.) — copying
                // a paragraph should never pull in text the user can't currently see.
                .filter(el => el.offsetParent !== null);
        }
        const startIdx = siblings.indexOf(startSpan);
        if (startIdx === -1) return;

        const clickedLang = currentContext.element.closest('[lang]')?.getAttribute('lang');
        let allParts = [];
        siblings.slice(startIdx, startIdx + MAX_PARAGRAPH_SEGMENTS).forEach(span => {
            // clickedElement passed only for the FIRST (invoking) segment — see getSegmentTextParts.
            const el = span === startSpan ? currentContext.element : null;
            allParts = allParts.concat(window.getSegmentTextParts(span, clickedLang, el));
        });

        let textToCopy = allParts.join('\n\n')
            .replace(/✦/g, '')
            .replace(/ {2,}/g, ' ')   // collapse, not delete: removing a double space glued the neighbouring words
            .replace(/^ +/gm, '')
            .trim();

        const suttaId = window._currentSlug || '';
        if (suttaId) textToCopy += `\n\n${suttaId}`;

        // Link points to the segment the user invoked the menu FROM (currentContext.url/hash),
        // NOT the last segment copied — same URL-cleanup as "Ссылка"/"Link" below.
        let link = currentContext.url;
        try {
            const baseUrl = new URL(link);
            if (baseUrl.searchParams.has('q')) {
                baseUrl.searchParams.set('q', baseUrl.searchParams.get('q').toLowerCase());
            }
            link = window.dgSegmentUrl(baseUrl.href, currentContext.hash);
        } catch (err) {
            console.error('URL parse error', err);
        }
        if (window.isLocalHost) {
            link = link.replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/gi, 'https://dhamma.gift');
        }
        textToCopy += `\n${link}`;

        const notify = () => {
            if (typeof showBubbleNotification === 'function') {
                showBubbleNotification(getContextMenuLabels().paragraphCopied);
            }
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(textToCopy).then(notify).catch(() => {
                copyViaTextarea(textToCopy);
                notify();
            });
        } else {
            copyViaTextarea(textToCopy);
            notify();
        }
    });

    // --- ССЫЛКА / ПОДЕЛИТЬСЯ ---
    // The line's own address, shared or copied by the menu's «Share» item.
    const segmentLink = () => {
        const baseUrl = new URL(currentContext.url);
        if (baseUrl.searchParams.has('q')) {
            baseUrl.searchParams.set('q', baseUrl.searchParams.get('q').toLowerCase());
        }
        let finalUrl = window.dgSegmentUrl(baseUrl.href, currentContext.hash);
        if (window.isLocalHost) {
            finalUrl = finalUrl.replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/gi, 'https://dhamma.gift');
        }
        return finalUrl;
    };
    const copySegmentLink = (url) => {
        const notifyCopied = () => {
            if (typeof showBubbleNotification === 'function') {
                showBubbleNotification(getContextMenuLabels().linkCopied);
            }
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(notifyCopied).catch(() => {
                copyViaTextarea(url);
                notifyCopied();
            });
        } else {
            copyViaTextarea(url);
            notifyCopied();
        }
    };

    // One item «Share» (owner 2026-12-18): the system share sheet where the browser has one, else the link is copied.
    document.getElementById('sm-link').addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.add('segment-menu-hidden');
        if (!currentContext) return;
        let url;
        try { url = segmentLink(); } catch (err) { console.error('URL parse error', err); return; }
        if (typeof navigator.share !== 'function') return copySegmentLink(url);
        // a cancel (AbortError) is not an error; any other failure copies the link instead
        navigator.share({ title: document.title, url }).catch((err) => {
            if (err && err.name === 'AbortError') return;
            copySegmentLink(url);
        });
    });

    // --- АУДИО ---
    document.getElementById('sm-audio').addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.add('segment-menu-hidden');
        if (!currentContext) return;

        const targetLangSegment = currentContext.element.closest('[class*="-lang"]');

        if (targetLangSegment && typeof window.activateSegmentForTTS === 'function') {
            // Owner: "Ссылка войс либо продолжает ТТС либо проигрывает перевод" — force=true so
            // this explicit "Слушать"/"Voice" pick always (re)targets THIS segment/language, even
            // while something else is already speaking, instead of just toggling play/pause on
            // whatever was already cued (which could be a different segment or column entirely).
            window.activateSegmentForTTS(targetLangSegment, true);

            if (!window.isVoiceScriptLoaded && typeof window.loadVoiceScripts === 'function') {
                window.loadVoiceScripts(() => {
                    window.isRu = window.isRuPath;
                    const dynamicBtn = document.querySelector('.dynamic-tts-btn');
                    if (dynamicBtn) dynamicBtn.click();
                });
            } else {
                const dynamicBtn = document.querySelector('.dynamic-tts-btn');
                if (dynamicBtn) dynamicBtn.click();
            }
        }
    });

    // --- ЗАКЛАДКА ---
    document.getElementById('sm-bookmark').addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.add('segment-menu-hidden');
        if (!currentContext) return;

        if (typeof toggleFavoriteGlobal === 'function') {
            // URL чистый (/dn22), не ?q=dn22 — реальный слаг лежит в window._currentSlug
            // (megareader.js buildSutta), а не в query-параметрах.
            const q = window._currentSlug || '';

            const targetLangSegment = currentContext.element.closest('[class*="-lang"]');
            const fallbackSpan = currentContext.parentSpan.querySelector('[class*="-lang"]:not(.pli-lang)') || currentContext.parentSpan.querySelector('.pli-lang');
            const textSpan = targetLangSegment || fallbackSpan;

            let textSnippet = textSpan ? textSpan.textContent.replace(/[✦]/g, '').trim().substring(0, 40) + '...' : currentContext.hash;

            const uniqueLineSlug = `${q}#${currentContext.hash}`;

            const bookmarkData = {
                slug: uniqueLineSlug,
                id: currentContext.hash,
                title: `${q} - ${textSnippet}`,
                // the text's address without the line it was opened at (/mn77:1.1 -> /mn77): that line overrode the bookmark's own
                // and the favourite opened at the first line (owner 2026-11-12)
                path: window.location.pathname.replace(/^(\/(?:ru\/)?[^\/:]+):[^\/]*$/, '$1'),
                search: window.location.search + '#' + currentContext.hash,
                timestamp: Date.now()
            };

            toggleFavoriteGlobal(bookmarkData);
        }
    });

    // --- MEMO (ЗАПОМИНАНИЕ) ---
    document.getElementById('sm-memo').addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.add('segment-menu-hidden');
        if (!currentContext) return;

        const suttaContainer = document.getElementById('sutta') || document;
        const targetLangSegment = currentContext.element.closest('[class*="-lang"]');

        // Реальный язык — из lang="", а не из позиционных rus-lang/eng-lang (их больше нет),
        // так режим корректно обобщается на любой язык, не только ru/en/th.
        let targetSelector = '.pli-lang';
        const targetLang = targetLangSegment && targetLangSegment.getAttribute('lang');
        if (targetLang) targetSelector = `[lang="${targetLang}"]`;

        let allValidElements = Array.from(suttaContainer.querySelectorAll(targetSelector));

        if (allValidElements.length === 0) {
            allValidElements = Array.from(suttaContainer.querySelectorAll('p, h1, h2, h3, h4, li, blockquote'));
        }

        allValidElements = allValidElements.filter(el =>
            el.offsetParent !== null && !el.closest('.tts-ignore, nav, footer, .input-group')
        );

        const segmentId = currentContext.parentSpan.id;
        let startIndex = allValidElements.findIndex(el => el.id === segmentId || el.closest(`[id="${segmentId}"]`));

        let textToPass = '';
        const MAX_CHARS = 1200;
        const URL_MAX_LENGTH = 1500;

        if (startIndex !== -1) {
            let currentLength = 0;
            let textArr = [];
            for (let i = startIndex; i < allValidElements.length; i++) {
                // Owner: "в контекстном меню медитировать/запоминать не должно передавать
                // варианты" — .variant is rendered inline (megareader.js) regardless of the
                // hidden-variant toggle's CSS state, and innerText/textContent both include it
                // as plain text either way. Strip it from a clone before reading, same fix as
                // voice.js's TTS extraction.
                const elClone = allValidElements[i].cloneNode(true);
                elClone.querySelectorAll('.variant').forEach(v => v.remove());
                let text = elClone.textContent.replace(/✦/g, '').trim();
                if (text) {
                    if (currentLength + text.length > MAX_CHARS) {
                        let remainingSpace = Math.max(0, MAX_CHARS - currentLength - 3);
                        if (remainingSpace > 0) textArr.push(text.substring(0, remainingSpace) + '...');
                        break;
                    }
                    textArr.push(text);
                    currentLength += text.length + 1;
                }
            }
            textToPass = textArr.join('\n');
        }

        const baseUrl = window.isRuPath ? '/ru/memo/' : '/memo/';

        if (textToPass) {
            // measured encoded: Cyrillic grows ~6x under encodeURIComponent, the raw length understated the URL
            const encodedText = encodeURIComponent(textToPass);
            if (encodedText.length <= URL_MAX_LENGTH) {
                localStorage.removeItem('currentMemoText');
                window.open(`${baseUrl}?text=${encodedText}`, '_blank');
            } else {
                localStorage.setItem('currentMemoText', textToPass);
                window.open(baseUrl, '_blank');
            }
        } else {
            localStorage.removeItem('currentMemoText');
            window.open(baseUrl, '_blank');
        }
    });

    // --- СРАВНИТЬ (COMPARE) ---
    // Compare (owner 2026-11-01): this text at this line in multi - its own place, a new step of the history, Back returns
    // to the reading. Asked for explicitly, it shows the most there is (owner 2026-11-09: «через сравнить… максимум
    // канонов… и переводов»): every edition (?editions=, the address's per-visit choice) and every translation this text
    // has in the reader's languages (megareader.js dgCompareSeed, a session-only set), differences on unless the reader
    // turned them off in Compare - for this visit
    // only: the reader's saved Compare settings (multi's own editions, lines or columns, translators) are not touched.
    // Was the 4nt comparison site in a new tab.
    document.getElementById('sm-compare').addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.add('segment-menu-hidden');
        if (!currentContext) return;
        let u;
        try { u = new URL(currentContext.url, window.location.origin); } catch (err) { return; }
        // the segment's own link names its text, in the reader and in the search results alike
        const slug = (decodeURIComponent(u.pathname).split('/').pop().split(':')[0] || window._currentSlug || '').toLowerCase();
        const seg = currentContext.hash.split(':').pop();
        if (!slug) return;
        try { sessionStorage.setItem('dgCompareSeed', '1'); } catch (err) { /* private mode: the saved set as it is */ }
        // no ?diff=1: Compare shows the differences unless the reader switched them off there (megareader.js dgEditionsDiff);
        // the address's diff would have stayed on for the rest of the tab, single reading included
        const path = '/' + slug + ':' + seg + '?mode=multi&editions=' + (window.DG_EDITIONS || [{ id: 'ms' }]).map(x => x.id).join(',');
        // In the apps /sn56.11 is no file (the dot reads as an extension): the root with the _nativeRoute handoff, as Default does
        if (window.dgOfflineReady && slug.indexOf('.') !== -1) window.location.href = '/?_nativeRoute=' + encodeURIComponent(path);
        else window.location.href = path;
    });
});

// ==========================================
// TOC (оглавление) — портировано из siteroot/read/js/common.js (легаси, общий с прод-сайтом,
// его не трогаем; строки ~1407-1815 там: getTOCNodes/syncTOC/buildFullTOC/клик-тоггл).
// Пропущено сознательно: initSwipeGestures (смахивание для закрытия панели — не критично) и
// isMemoPath-ветка (режима "запомнить" в этом проекте нет). Кнопка теперь живёт ВНУТРИ
// #reader-toolbar как рядовая иконка (search/index.html) — раньше была отдельной плавающей
// пилюлей со своим fade-in/out по скроллу (#smart-toc-container, position:fixed), но раз весь
// #reader-toolbar и так появляется/прячется через autoHideHeader() (search/index.html), вторая
// независимая анимация не нужна — .icon-only/.visible-переключение по scroll-позиции из легаси
// тоже не портировано, класс "visible" в разметке просто стоит статически.
// activeSlug — не URL ?q= (легаси-формат), а window._currentSlug (см. sm-compare/sm-bookmark
// выше в этом файле) — тот самый источник, что этот проект уже использует для чистых URL.
(function () {
    var activeSlug = '';
    var cachedTOCNodes = null;
    var lastLabelKey = '';

    function capitalize(str) {
        if (!str) return '';
        return str.charAt(0).toUpperCase() + str.slice(1);
    }

    function throttle(fn, wait) {
        var last = 0;
        return function () {
            var now = Date.now();
            if (now - last >= wait) { last = now; fn.apply(this, arguments); }
        };
    }

    // With several Pali editions on screen the contents follow one of them: the Mahāsaṅgīti, or the first edition shown
    // without it - every heading carried each edition's line and the list read "Indriyabhāvanāsutta3. 5. 10. indriyabhāvanā
    // suttaṃ10. ...", the summaries twice (owner 2026-11-01: «оглавление строить от канона по умолчанию»).
    // A contents point is measured again until it holds (smoothScroll.js dgScrollToElement): the paragraphs between here and
    // there are not rendered yet (content-visibility: auto), their heights are estimates, and one scroll to the first measure
    // landed pages off - on a text opened at a line (/dn2:20.1, /mn66:1.1) every point went to the wrong place, opened from
    // the top it held by chance (owner 2026-11-02)
    function tocScrollTo(target, offset) {
        if (typeof window.dgScrollToElement === 'function') return window.dgScrollToElement(target, offset);
        window.scrollTo({ top: window.pageYOffset + target.getBoundingClientRect().top - offset, behavior: 'smooth' });
    }

    function tocEdition() {
        var first = document.querySelector('#sutta .dg-ed-line[data-ed]');
        if (!first) return null;
        return document.querySelector('#sutta .dg-ed-line[data-ed="ms"]') ? 'ms' : first.dataset.ed;
    }
    function otherEditions(root) {
        var ed = tocEdition();
        return ed ? Array.from(root.querySelectorAll('.dg-ed-line[data-ed]:not([data-ed="' + ed + '"])')) : [];
    }
    function tocText(el) {
        var c = el.cloneNode(true);
        otherEditions(c).forEach(function (x) { x.remove(); });
        return c.textContent;
    }

    function getTOCNodes() {
        if (cachedTOCNodes) return { nodes: cachedTOCNodes };

        var suttaContainer = document.getElementById('sutta');
        if (!suttaContainer) return { nodes: [] };

        var hasInternalHeaders = suttaContainer.querySelector('h3, h4, h5, h6') !== null;
        var selector = 'h1, h2, .endsutta';
        if (hasInternalHeaders) {
            selector += ', h3, h4, h5, h6';
        } else {
            selector += ', .speaker, .rule, .subrule, .verse-line, .anapatti, .uddana-intro';
        }

        var standardNodes = Array.from(suttaContainer.querySelectorAll(selector)).filter(function (el) {
            if (el.classList.contains('verse-line')) {
                var parentBlock = el.closest('blockquote, section');
                if (parentBlock && (parentBlock.querySelector('.uddana-intro') ||
                    (parentBlock.previousElementSibling && parentBlock.previousElementSibling.classList.contains('uddana-intro')))) return false;
                var firstContentBlock = suttaContainer.querySelector('p, blockquote, .rule');
                if (firstContentBlock && (firstContentBlock === parentBlock || firstContentBlock.contains(el))) return false;
                if (el !== (parentBlock && parentBlock.querySelector('.verse-line'))) return false;
            }
            // textContent too: the paragraphs off the screen are not rendered (content-visibility: auto, the speed work of
            // 2026-11-01), their innerText is "" - every point below the first screen fell out, the contents showed the title only
            var ed = tocEdition(), inLine = ed && el.closest('.dg-ed-line[data-ed]');
            if (inLine && inLine.dataset.ed !== ed) return false;
            return (el.innerText || el.textContent).trim().length > 0;
        });

        var realHeaders = suttaContainer.querySelectorAll('h2, h3, h4, h5, h6');
        var segments = Array.from(suttaContainer.querySelectorAll('span[id]'));
        var fallbackNodes = [];

        // Длинные плоские тексты без внутренних заголовков (например, длинная сутта одним
        // потоком) — берём 4 условные "четверти" по номеру сегмента как ориентиры, иначе TOC
        // был бы пустым/бесполезным для навигации по такому тексту.
        // Shorter ones get the middle (owner 2026-11-01: a long text start, 25/50/75 % and the end - the end is .endsutta -,
        // a short one start and middle).
        if (realHeaders.length <= 3 && segments.length > 40 && !hasInternalHeaders) {
            (segments.length > 120 ? [0, 0.25, 0.5, 0.75] : [0, 0.5]).forEach(function (frac) {
                var targetIndex = Math.floor(segments.length * frac);
                var found = segments[targetIndex];
                for (var i = targetIndex; i < Math.min(targetIndex + 20, segments.length); i++) {
                    if (segments[i].id.match(/\.1$/)) { found = segments[i]; break; }
                }
                // Never fall back to a segment ABOVE the first real heading (the "Majjhima Nikāya
                // 119" division line sits before <h1>): with the h1 below the 40%-eye-level line
                // at scroll 0 it became the active "heading" and the pill showed the nikāya
                // number instead of the sutta title (owner).
                if (found && standardNodes[0] && (found.compareDocumentPosition(standardNodes[0]) & Node.DOCUMENT_POSITION_FOLLOWING)) found = null;
                if (found && fallbackNodes.indexOf(found) === -1 && standardNodes.indexOf(found) === -1) {
                    found.dataset.fallback = 'true';
                    fallbackNodes.push(found);
                }
            });
        }

        var combinedNodes = standardNodes.concat(fallbackNodes);
        combinedNodes.sort(function (a, b) {
            if (a === b) return 0;
            return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1;
        });

        // An empty result is NOT remembered: syncTOC can run before the text is in #sutta (a sutta opened from the history), and a cached
        // [] (truthy) hid the contents button until the next suttaLoaded - the owner had to go back and forward to get it.
        cachedTOCNodes = combinedNodes.length ? combinedNodes : null;
        return { nodes: combinedNodes };
    }

    function syncTOC() {
        var suttaContainer = document.getElementById('sutta');
        var pillLabel = document.getElementById('smart-toc-current');
        var tocPanel = document.getElementById('smart-toc-panel');
        var tocBtn = document.getElementById('smart-toc-btn');
        if (!suttaContainer || !pillLabel) return;

        var currentSlug = window._currentSlug || '';
        if (activeSlug !== currentSlug) {
            activeSlug = currentSlug;
            cachedTOCNodes = null;
            if (tocPanel) { tocPanel.innerHTML = ''; tocPanel.classList.remove('active'); }
        }

        var headings = getTOCNodes().nodes;
        if (tocBtn) tocBtn.classList.toggle('hidden-toc', headings.length === 0);
        if (headings.length === 0) return;

        var activeIndex = 0;
        var eyeLevel = window.innerHeight * 0.4;
        for (var i = headings.length - 1; i >= 0; i--) {
            if (headings[i].getBoundingClientRect().top <= eyeLevel) { activeIndex = i; break; }
        }
        // Runs on scroll: the label is read (innerText makes the browser lay the page out) and written
        // only when the heading under the eye changes, not on every scroll step.
        var labelKey = currentSlug + '|' + activeIndex + '|' + (window.isRuPath ? 'ru' : '') + '|' + (tocPanel && tocPanel.classList.contains('active') ? 1 : 0);
        if (labelKey === lastLabelKey && pillLabel.textContent) return;
        lastLabelKey = labelKey;

        var langClass = window.isRuPath ? '.ru-lang' : '.en-lang';
        var labelText = headings[activeIndex].innerText;
        // without the variant readings: on the first render the label is read before setupVariantVisibility hides
        // them, and the pill read "Dhammacakkappavattanasutta Dhammacakkappavattanasutta → tathāgatena vutta…" (sn56.11)
        // ...and without what the list leaves out too: the other editions ("12. 2. 1. dhammacakkappavattanasuttaṃ 1. Dhamma...",
        // Compare) and the first letters of the memorizing mode ("1 | 6 | K 1 | 6 | Kāyānupassanā...") (2026-12-25)
        var vars = Array.from(headings[activeIndex].querySelectorAll('.variant')).concat(otherEditions(headings[activeIndex]),
            Array.from(headings[activeIndex].querySelectorAll('.mem-trigger')).map(function (m) { return m.closest('.pli-lang') || m; }));
        if (vars.length) {   // hidden for the read only (innerText keeps the spaces between the lines, textContent does not)
            Array.prototype.forEach.call(vars, function (v) { v.dataset.dgDisp = v.style.display; v.style.display = 'none'; });
            labelText = headings[activeIndex].innerText;
            Array.prototype.forEach.call(vars, function (v) { v.style.display = v.dataset.dgDisp; delete v.dataset.dgDisp; });
        }

        if (headings[activeIndex].tagName.startsWith('H')) {
            labelText = labelText.replace(/\s+/g, ' ').trim();
            if (headings[activeIndex].classList.contains('inserted-heading')) {
                var tSpan = headings[activeIndex].querySelector(langClass) || headings[activeIndex].querySelector('.en-lang');
                if (tSpan) labelText = tSpan.textContent.trim();
            }
            pillLabel.textContent = capitalize(labelText);
        } else if (headings[activeIndex].classList.contains('endsutta') || headings[activeIndex].classList.contains('uddana-intro')) {
            var tSpan2 = headings[activeIndex].querySelector(langClass) || headings[activeIndex].querySelector('.en-lang') || headings[activeIndex].querySelector('.pli-lang');
            // the text without its variant readings: textContent took the <font class="variant"> too, and the pill read
            // "Paṭhamaṁ.paṭhamaṁ ye → yepi sya-all" (an1.140-149)
            var own = tSpan2 ? tSpan2.cloneNode(true) : null;
            if (own) Array.prototype.forEach.call(own.querySelectorAll('.variant'), function (v) { v.remove(); });
            labelText = own ? own.textContent.replace(/[()\[\]"“”«»'‘’]/g, '').trim() : labelText.replace(/[()\[\]"“”«»'‘’]/g, '').trim();
            pillLabel.textContent = capitalize(labelText);
        } else {
            pillLabel.textContent = capitalize(labelText.split('\n')[0].trim());
        }

        // a new label may now fit the reader header's icon row on a phone, or no longer (megareader.js)
        if (typeof window.dgRefitReaderHeader === 'function') window.dgRefitReaderHeader();

        if (tocPanel && tocPanel.classList.contains('active')) {
            var tocItems = tocPanel.querySelectorAll('.toc-item');
            // Items are matched by the heading index they were built from (data-toc-idx): buildFullTOC skips some nodes
            // (repeated speakers, empty ones), so tocItems[activeIndex] drifted. A skipped node stays on the item before it.
            var newActive = tocItems[0];
            Array.prototype.forEach.call(tocItems, function (it) {
                if (it.dataset.tocIdx !== undefined && Number(it.dataset.tocIdx) <= activeIndex) newActive = it;
            });
            var currentActive = tocPanel.querySelector('.toc-item.active');
            if (newActive && currentActive !== newActive) {
                if (currentActive) currentActive.classList.remove('active');
                newActive.classList.add('active');
                var panelHeight = tocPanel.clientHeight;
                var itemTop = newActive.offsetTop;
                var itemHeight = newActive.clientHeight;
                tocPanel.scrollTo({ top: itemTop - (panelHeight / 2) + (itemHeight / 2), behavior: 'smooth' });
            }
        }
    }

    function buildFullTOC() {
        var suttaContainer = document.getElementById('sutta');
        var tocPanel = document.getElementById('smart-toc-panel');
        if (!suttaContainer || !tocPanel) return;

        var headings = getTOCNodes().nodes;
        tocPanel.innerHTML = '';

        var lastSpeakerText = '';
        var lastPoemBlock = null;
        var currentLevel = 2;
        var firstContentBlock = suttaContainer.querySelector('p, blockquote, .rule');

        headings.forEach(function (el, headingIdx) {
            var text = (otherEditions(el).length ? tocText(el) : (el.innerText || el.textContent)).replace(/[()\[\]"“”«»'‘’]/g, '').replace(/\s+/g, ' ').trim();   // off-screen: see getTOCNodes
            if (!text) return;

            if (el.tagName.startsWith('H')) currentLevel = parseInt(el.tagName.substring(1), 10);

            var tocClassType = 'h' + currentLevel;
            var extraClass = '';
            var targetLang = window.isRuPath ? 'ru-lang' : 'en-lang';

            if (el.classList.contains('inserted-heading')) {
                var span = el.querySelector('.' + targetLang) || el.querySelector('.en-lang');
                var displayText = span ? span.textContent.replace(/[()\[\]"“”«»'‘’]/g, '').replace(/\s+/g, ' ').trim() : text;
                var item0 = document.createElement('div');
                item0.className = 'toc-item toc-' + tocClassType;
                item0.dataset.tocIdx = headingIdx;
                item0.textContent = capitalize(displayText);
                item0.onclick = function (e) {
                    e.stopPropagation();
                    tocPanel.classList.remove('active');
                    var offset = 120;
                    tocScrollTo(el, offset);
                    if (typeof window.activateSegmentForTTS === 'function') window.activateSegmentForTTS(el);
                };
                tocPanel.appendChild(item0);
                return;
            }

            var isCustomMultiLang = false;
            var customLangData = {};

            if (el.classList.contains('speaker')) {
                if (text === lastSpeakerText) return;
                lastSpeakerText = text;
                extraClass = ' toc-speaker';
            } else if (el.classList.contains('verse-line')) {
                var parentBlock = el.closest('blockquote, section');
                if (parentBlock && (parentBlock.querySelector('.uddana-intro') ||
                    (parentBlock.previousElementSibling && parentBlock.previousElementSibling.classList.contains('uddana-intro')))) return;
                if (parentBlock && parentBlock === lastPoemBlock) return;
                lastPoemBlock = parentBlock;
                if (firstContentBlock && (firstContentBlock === parentBlock || firstContentBlock.contains(el))) return;
                extraClass = ' toc-v-line';
                isCustomMultiLang = true;
                var getFirstWord = function (langClass) {
                    var span2 = el.querySelector('.' + langClass);
                    if (span2) {
                        var cleanText = span2.textContent.replace(/[()\[\]"“”«»'‘’:;]/g, '').replace(/\s+/g, ' ').trim();
                        var words = cleanText.split(/[\s,.;:!?]/);
                        var label = words[0] || '';
                        if (label.length <= 3 && words.length > 1) label += ' ' + words[1];
                        return label;
                    }
                    return '';
                };
                customLangData = {
                    pli: 'Gāthā' + (getFirstWord('pli-lang') ? ' ' + getFirstWord('pli-lang') + '...' : ''),
                    rus: 'Гатха' + (getFirstWord('ru-lang') ? ' ' + getFirstWord('ru-lang') + '...' : ''),
                    eng: 'Gatha' + (getFirstWord('en-lang') ? ' ' + getFirstWord('en-lang') + '...' : '')
                };
            } else if (el.classList.contains('rule') || el.classList.contains('subrule')) {
                extraClass = ' toc-rule';
            } else if (el.classList.contains('anapatti')) {
                extraClass = ' toc-anapatti';
                isCustomMultiLang = true;
                customLangData = { pli: 'Anāpatti', rus: 'Без вины', eng: 'Non-offense' };
            } else if (el.classList.contains('uddana-intro')) {
                tocClassType = 'h1';
                extraClass = ' toc-uddana';
                isCustomMultiLang = true;
                // Its own words: a closing sutta has two summaries - the chapter's "Tassuddānaṁ" and the collection's
                // "Idaṁ vaggānamuddānaṁ" - and one fixed label made them two identical points (owner 2026-11-02, MN 152)
                var ownWords = function (sel) { var x = el.querySelector(sel); if (!x) return ''; var c = x.cloneNode(true);
                    otherEditions(c).forEach(function (o) { o.remove(); }); c.querySelectorAll('.copyLink, .copyLink-start, .variant').forEach(function (o) { o.remove(); });
                    return c.textContent.replace(/[—–:;,.]+$/, '').replace(/\s+/g, ' ').trim(); };
                var ownPli = ownWords('.pli-lang');
                var tass = !ownPli || /^tassudd/i.test(ownPli);
                customLangData = { pli: ownPli || 'Tassuddānaṁ', rus: ownWords('.ru-lang') || (tass ? 'Содержание' : ''), eng: ownWords('.en-lang') || (tass ? 'Summary' : '') };
            } else if (el.classList.contains('endsutta')) {
                tocClassType = 'h1';
                extraClass = ' toc-endsutta';
            }

            var item = document.createElement('div');
            item.className = 'toc-item toc-' + tocClassType + extraClass;
            item.dataset.tocIdx = headingIdx;

            var scrollAndHighlight = function (targetElement) {
                tocPanel.classList.remove('active');
                var offset = 120;
                var scrollTarget = targetElement;
                if (!scrollTarget.offsetParent || scrollTarget.getBoundingClientRect().height === 0) {
                    scrollTarget = scrollTarget.closest('[id]') || scrollTarget.parentElement || scrollTarget;
                }
                tocScrollTo(scrollTarget, offset);
                if (typeof window.activateSegmentForTTS === 'function') window.activateSegmentForTTS(targetElement);
            };

            if (isCustomMultiLang) {
                var targetLangText = window.isRuPath ? customLangData.rus : customLangData.eng;
                [{ cls: 'pli-lang', txt: customLangData.pli }, { cls: targetLang, txt: targetLangText }].forEach(function (l) {
                    var span3 = document.createElement('span');
                    span3.className = l.cls;
                    span3.textContent = capitalize(l.txt) + ' ';
                    span3.onclick = function (e) { e.stopPropagation(); scrollAndHighlight(el); };
                    item.appendChild(span3);
                });
            } else {
                var langSpans = el.querySelectorAll('.pli-lang, .ru-lang, .en-lang');
                if (langSpans.length > 0) {
                    langSpans.forEach(function (originalSpan) {
                        var clone = originalSpan.cloneNode(true);
                        clone.querySelectorAll('.copyLink, .copyLink-start, .variant').forEach(function (child) { child.remove(); });
                        otherEditions(clone).forEach(function (child) { child.remove(); });
                        var cleanText = clone.textContent.replace(/[()\[\]"“”«»'‘’]/g, '').replace(/\s+/g, ' ').trim();
                        if (cleanText) {
                            if (el.dataset.fallback === 'true') {
                                // as many words as it takes to differ from the points before it: repetitive suttas start
                                // several passages alike ("Puna caparaṁ, ānanda, bhikkhuno sotena saddaṁ…" twice, MN 152)
                                var words2 = cleanText.split(/\s+/), n = 8;
                                var taken = Array.from(tocPanel.querySelectorAll('.toc-item')).map(function (i) { return i.textContent.trim(); });
                                while (n < words2.length && taken.some(function (t) { return t.indexOf(words2.slice(0, n).join(' ')) === 0; })) n += 4;
                                if (words2.length > n) cleanText = words2.slice(0, n).join(' ') + '...';
                            }
                            clone.textContent = capitalize(cleanText) + ' ';
                            clone.onclick = function (e) { e.stopPropagation(); scrollAndHighlight(originalSpan); };
                            item.appendChild(clone);
                        }
                    });
                } else {
                    if (el.dataset.fallback === 'true') {
                        var words3 = text.split(/\s+/);
                        if (words3.length > 8) text = words3.slice(0, 8).join(' ') + '...';
                    }
                    item.textContent = capitalize(text);
                    item.onclick = function () { scrollAndHighlight(el); };
                }
            }
            if (item.innerHTML.trim() !== '' || item.textContent.trim() !== '') tocPanel.appendChild(item);
        });

        syncTOC();
    }

    document.addEventListener('click', function (e) {
        var btn = e.target.closest('#smart-toc-btn');
        var panel = document.getElementById('smart-toc-panel');
        if (btn) {
            e.stopPropagation();
            if (panel.innerHTML.trim() === '') buildFullTOC();
            var isOpening = !panel.classList.contains('active');
            panel.classList.toggle('active');
            // Right under its button, on every screen (owner): the phones' fixed CSS top (60px) was set for a one-row
            // header, and under today's two rows it opened over the search field (owner 2026-11-01: «должно быть под оглавлением»).
            {
                var br = btn.getBoundingClientRect();
                var pw = panel.getBoundingClientRect().width || 320;
                var z = (window.dgZoom ? window.dgZoom() : 1); // rects are screen px, style px get zoomed again (dg-apps#40)
                var phone = window.innerWidth <= 767.98;   // phones: the CSS full width (left/right 6px), only the top from the button
                // (phones set here, not left to the CSS: its max-width 100vw - 40px grows with the page zoom and ran off the screen)
                panel.style.left = phone ? '6px' : Math.max(6, Math.min(br.left, window.innerWidth - pw - 12)) / z + 'px';
                panel.style.right = phone ? '6px' : 'auto';
                panel.style.maxWidth = phone ? 'none' : '';
                panel.style.width = phone ? 'auto' : '';   // the CSS width (a fixed px one) would beat left + right
                panel.style.top = Math.round((br.bottom + 8) / z) + 'px';
            }
            if (isOpening) {
                syncTOC();
                setTimeout(function () {
                    var activeItem = panel.querySelector('.toc-item.active');
                    if (activeItem) {
                        var panelHeight = panel.clientHeight;
                        var itemTop = activeItem.offsetTop;
                        var itemHeight = activeItem.clientHeight;
                        panel.scrollTop = itemTop - (panelHeight / 2) + (itemHeight / 2);
                    }
                }, 50);
            }
        } else if (panel && !panel.contains(e.target)) {
            panel.classList.remove('active');
        }
    });
    // Esc closes the contents list like a click outside it (2026-11-28: it stayed open after Alt+W, then Esc).
    document.addEventListener('keydown', function (e) {
        var panel = document.getElementById('smart-toc-panel');
        if (e.key === 'Escape' && panel && panel.classList.contains('active')) panel.classList.remove('active');
    });

    // Interface language switched inside the SPA: the built list is in the old language - drop it (rebuilt on the next open,
    // at once if it is open now) and redraw the pill. window.isRuPath is already updated by the listener at the top of the file.
    document.addEventListener('dhamma:languagechange', function () {
        var panel = document.getElementById('smart-toc-panel');
        lastLabelKey = '';
        if (panel) {
            var wasOpen = panel.classList.contains('active');
            panel.innerHTML = '';
            if (wasOpen) { buildFullTOC(); return; }   // buildFullTOC ends with syncTOC
        }
        syncTOC();
    });

    window.addEventListener('suttaLoaded', function () { activeSlug = ''; cachedTOCNodes = null; lastLabelKey = ''; syncTOC(); });
    window.addEventListener('suttaRenderedCentral', function () { activeSlug = ''; cachedTOCNodes = null; lastLabelKey = ''; syncTOC(); });
    window.addEventListener('scroll', throttle(syncTOC, 150), { passive: true });
})();
