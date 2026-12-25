// === Файл: /assets/js/dg-page-find-ui.js ===
//
// UI layer for dg-page-find.js (the vendored search-on-page ENGINE — see ВНЕДРЕНИЕ.md in the
// design export this was built from, docs/Поиск текста для dhamma.gift.zip). That file is only
// the engine (match collection, normalization, highlighting via Range.surroundContents,
// navigation) — it deliberately draws no UI. This file is the panel the spec describes: mobile
// two-row / desktop floating, settings toggles, a match list with copy-link chips.
//
// Reuses existing visual language exactly as the spec asks (no new colors/fonts): --dg-* tokens,
// .dg-icon-btn, .dg-toggle-row/.dg-tgl (home.js's own settings-sheet toggle), .toc-item (the TOC
// row style), --dg-ease. Falls back to sane literal values where a page (e.g. /settings/) never
// defines the --dg-* custom properties at all.
//
// Containers fed to the engine follow the site's current screen (body.dg-state-*): the reader's
// #sutta + the mini TOC panel, the /toc SPA page's own #toc-pane, or just document.body
// elsewhere (home, /settings/, anywhere without a more specific container) — always plus
// #dg-drawer, since the burger menu is global. Recomputed on every open, not cached, since the
// active screen can change while the panel is closed.
(function () {
    'use strict';

    if (window.DgPageFindUI) return;

    // Toolbar icons are root-relative (/assets/svg/...) but this script is loaded cross-origin
    // on dict.dhamma.gift (SITE prefix in dg-site.js) — a bare root path there 404s against the
    // dict subdomain instead of the main site that actually has /assets/svg/. Anchor icon src to
    // this script's own origin instead.
    var ASSET_ORIGIN = (function () {
        var src = document.currentScript && document.currentScript.src;
        if (!src) return '';
        var a = document.createElement('a');
        a.href = src;
        return a.origin;
    })();

    // ---------------------------------------------------------------
    // Brahmic-script transliteration (Devanagari/Thai/Sinhala/Myanmar/Khmer/...) — the engine
    // only knows plain-text normalization, it has no notion of scripts. Same Aksharamukha
    // endpoint paliLookup.js already uses for word-click lookups. Deliberately NOT "any
    // non-Latin": Cyrillic is a normal, first-class search language here (Russian translations).
    // ---------------------------------------------------------------
    var PALI_SCRIPT_RE = /[ऀ-෿฀-࿿က-႟ក-៿]/;
    var transliterateCache = Object.create(null);
    function transliterate(text) {
        if (Object.prototype.hasOwnProperty.call(transliterateCache, text)) {
            return Promise.resolve(transliterateCache[text]);
        }
        return fetch(ASSET_ORIGIN + '/api/transliterate?text=' + encodeURIComponent(text))
            .then(function (r) { return r.ok ? r.json() : { text: text, converted: false }; })
            .then(function (data) {
                var result = data && data.converted ? data.text : text;
                transliterateCache[text] = result;
                return result;
            })
            .catch(function () { return text; });
    }

    // ---------------------------------------------------------------
    // Styles
    // ---------------------------------------------------------------
    var style = document.createElement('style');
    style.textContent =
        'mark.dg-find-mark{background:rgba(255,214,0,.55);color:inherit;padding:0;}' +
        'mark.dg-find-mark.is-active{background:rgba(255,122,0,.9);color:#111;}' +
        // The same two colours for the CSS Custom Highlight API (dg-page-find.js paints with it).
        '::highlight(dg-find){background-color:rgba(255,214,0,.55);}' +
        '::highlight(dg-find-active){background-color:rgba(255,122,0,.9);color:#111;}' +
        // Below the status bar in the app (--dg-sat: the top inset, home.css html.dg-app); 0 on the site.
        '.dg-find-panel{position:fixed;z-index:1097;top:calc(var(--dg-sat, 0px) + 8px);left:8px;right:8px;' +
        'background:var(--dg-surface,#fff);color:var(--dg-text,#1b1d19);' +
        'border:1px solid var(--dg-border-strong,#d7d4c9);border-radius:var(--dg-radius,10px);' +
        'box-shadow:0 12px 32px rgba(27,29,25,.14);font-family:var(--dg-font,system-ui,sans-serif);' +
        'padding:8px;}' +
        // dict.dhamma.gift toggles dark mode via body.dark-mode, not body.dark/[data-theme] —
        // covering both keeps this panel themed correctly on the main site and the dictionary.
        'body.dark .dg-find-panel,body.dark-mode .dg-find-panel,[data-theme="dark"] .dg-find-panel{box-shadow:0 12px 32px rgba(0,0,0,.55);}' +
        '.dg-find-field{display:flex;align-items:center;gap:8px;height:52px;padding:0 12px;' +
        'border-radius:26px;background:var(--dg-surface-hover,#f5f4f1);' +
        'border:1px solid var(--dg-border-strong,#d7d4c9);}' +
        '.dg-find-field input{flex:1;min-width:0;border:0;background:transparent;color:inherit;' +
        'font:inherit;font-size:17px;outline:none;}' +
        // input type="search" ships its OWN native clear-× in WebKit/Blink (::-webkit-search-
        // cancel-button) — right next to our custom clearBtn, reading as two X's for the same
        // job (owner: "все ещё два крестика"). One clear affordance, ours (it also refocuses
        // the field and re-runs the empty-query reset, not just wiping the text).
        '.dg-find-field input::-webkit-search-cancel-button,' +
        '.dg-find-field input::-webkit-search-decoration{-webkit-appearance:none;appearance:none;}' +
        '.dg-find-count{color:var(--dg-text-muted,#6e716a);font-variant-numeric:tabular-nums;' +
        'font-size:.85rem;white-space:nowrap;}' +
        '.dg-find-toolbar{display:flex;align-items:center;gap:6px;margin-top:8px;}' +
        '.dg-find-toolbar .dg-find-spacer{flex:1;}' +
        '.dg-find-panel .dg-icon-btn{width:48px;height:48px;display:flex;align-items:center;' +
        'justify-content:center;border-radius:50%;border:1px solid transparent;background:transparent;' +
        'color:inherit;cursor:pointer;}' +
        '.dg-find-panel .dg-icon-btn:hover{background:var(--dg-surface-hover,#f5f4f1);}' +
        '.dg-find-panel .dg-icon-btn[aria-pressed="true"]{background:var(--dg-accent-bg,#dff3ec);' +
        'color:var(--dg-accent-ink,#0f7c63);}' +
        '.dg-find-panel .dg-icon-btn img{width:18px;height:18px;}' +
        '.dg-find-panel .dg-find-glyph-btn{font-size:18px;line-height:1;}' +
        '.dg-find-panel .dg-icon-btn.dg-find-next img{transform:rotate(180deg);}' +
        'body.dark .dg-find-panel .dg-icon-btn img,body.dark-mode .dg-find-panel .dg-icon-btn img,' +
        '[data-theme="dark"] .dg-find-panel .dg-icon-btn img{filter:invert(1);}' +
        '.dg-find-clear{border:0;background:transparent;color:var(--dg-text-muted,#6e716a);' +
        'width:24px;height:24px;cursor:pointer;font-size:16px;line-height:1;flex:none;}' +
        '.dg-find-settings,.dg-find-list{display:none;margin-top:8px;border-top:1px solid var(--dg-border,#e7e5de);' +
        'padding-top:4px;max-height:50vh;overflow-y:auto;}' +
        '.dg-find-settings.show,.dg-find-list.show{display:block;}' +
        '.dg-find-list-head{padding:6px 4px;color:var(--dg-text-muted,#6e716a);font-size:.78rem;}' +
        '.dg-find-list .toc-item{display:flex;align-items:baseline;gap:8px;justify-content:space-between;}' +
        '.dg-find-list .dg-find-row-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;' +
        'white-space:nowrap;}' +
        '.dg-find-list .dg-find-row-text b{font-weight:700;}' +
        '.dg-find-list .dg-find-hidden-tag{font-size:.7rem;color:var(--dg-text-muted,#6e716a);' +
        'border:1px solid var(--dg-border-strong,#d7d4c9);border-radius:8px;padding:0 6px;flex:none;}' +
        '.dg-find-list .dg-find-chip{flex:none;font-size:.72rem;color:var(--dg-text-muted,#6e716a);' +
        'border:1px solid var(--dg-border,#e7e5de);border-radius:8px;padding:1px 6px;cursor:pointer;' +
        'font-variant-numeric:tabular-nums;}' +
        '.dg-find-list .dg-find-chip:hover{background:var(--dg-surface-hover,#f5f4f1);}' +
        '.dg-find-empty{padding:10px 4px;color:var(--dg-text-muted,#6e716a);font-size:.85rem;}' +
        '@media (min-width:768px){' +
        // ВНЕДРЕНИЕ.md specifies position:absolute here ("плавающая" panel near the text column's
        // top edge) — changed to fixed: goTo()/next()/prev() scroll the WHOLE PAGE to bring a
        // match into view (dg-page-find.js's own _applyActive, not something this file controls),
        // and an absolute-positioned panel scrolls away with that content — the panel a find-next
        // tool needs to stay reachable disappears the moment you jump to a match below the fold.
        '.dg-find-panel{position:fixed;top:calc(var(--dg-sat, 0px) + 24px);right:60px;left:auto;width:520px;}' +
        '.dg-find-field{height:44px;}' +
        '.dg-find-panel .dg-icon-btn{width:40px;height:40px;}' +
        '}';
    document.head.appendChild(style);

    // ---------------------------------------------------------------
    // Component fallback for host pages that do not ship the site's stylesheet.
    // This panel deliberately speaks the site's own visual language: the .dg-toggle-row/.dg-tgl
    // settings switch (home.js's own) and .toc-item for the match rows. On dhamma.gift both come
    // from the site's CSS. The dictionary pages do not have them: dhamma.gift/dict/ and the
    // dict.dhamma.gift subdomain are the SAME folder from another repo (ddg-ui/public), and the
    // find UI reaches them only as a script loaded from the main site (see dg-site.js's SITE
    // prefix) — the stylesheet does not come along. There the settings rows fall back to the host
    // page's own bare <button> look: bordered pills with no switch at all.
    //
    // Detect it once, on the switch class itself, and only then hand the panel its own scoped copy
    // of exactly those two rules. The main site keeps using its own stylesheet untouched — no
    // double definition, no drift risk there. Tokens are deliberately NOT part of this: the
    // dictionary defines the same --dg-* tokens itself, and every property in the base block above
    // already has a literal fallback for hosts that define none.
    // ---------------------------------------------------------------
    function switchStylePresent() {
        var host = document.body || document.documentElement;
        if (!host || !window.getComputedStyle) return true;
        var probe = document.createElement('span');
        probe.className = 'dg-tgl';
        host.appendChild(probe);
        // The site's rule gives the switch a 10px corner radius; an unstyled span computes to 0.
        // Measured on radius rather than width/height: the switch is only blockified (and so only
        // gets a real box) as a flex child of its row, which a standalone probe is not.
        var radius = getComputedStyle(probe).borderTopLeftRadius;
        probe.remove();
        return parseFloat(radius) > 0;
    }
    if (!switchStylePresent()) {
        var fallback = document.createElement('style');
        fallback.textContent =
            // Settings row: reset the host page's own button styling first (the dictionary styles
            // every bare <button> as a bordered pill), then lay it out like the site's row.
            '.dg-find-panel .dg-toggle-row{display:flex;align-items:center;justify-content:space-between;' +
            'gap:10px;width:100%;padding:9px 0;margin:0;border:0;border-bottom:1px solid var(--dg-border);' +
            'border-radius:0;background:transparent;color:var(--dg-text);font:inherit;font-size:.85rem;' +
            'line-height:1.3;text-align:left;cursor:pointer;appearance:none;}' +
            '.dg-find-panel .dg-toggle-row:last-child{border-bottom:none;}' +
            '.dg-find-panel .dg-toggle-label{flex:1;min-width:0;}' +
            '.dg-find-panel .dg-tgl{position:relative;display:block;width:34px;height:20px;flex:none;' +
            'border-radius:10px;background:color-mix(in srgb,var(--dg-text-muted,#6e716a) 40%,var(--dg-surface,#fff));' +
            'border:1px solid color-mix(in srgb,var(--dg-text-muted,#6e716a) 70%,transparent);' +
            'transition:background-color .18s ease,border-color .18s ease;}' +
            '.dg-find-panel .dg-tgl::after{content:"";position:absolute;top:1px;left:1px;width:16px;' +
            'height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);' +
            'transition:transform .18s var(--dg-ease);}' +
            // Same fix as home.css's .dg-tgl: the old --dg-border-strong track disappeared on the
            // dictionary's dark theme, and the on-state green is the brighter link green there.
            '.dg-find-panel .dg-toggle-row[aria-pressed="true"] .dg-tgl{' +
            'background:var(--dg-accent,#149c7c);' +
            'border-color:var(--dg-accent,#149c7c);}' +
            '.dg-find-panel .dg-toggle-row[aria-pressed="true"] .dg-tgl::after{transform:translateX(14px);' +
            'border-color:transparent;}' +
            // Match rows: .toc-item is the site's TOC row style, which only the reader stylesheet
            // defines — the list would otherwise render as cramped unstyled rows.
            '.dg-find-panel .toc-item{cursor:pointer;padding:6px 10px;border-radius:6px;' +
            'color:var(--dg-text);transition:background .2s;word-break:break-word;line-height:1.2;}' +
            '.dg-find-panel .toc-item:hover{background:var(--dg-surface-hover);}' +
            '.dg-find-panel .toc-item.active{background:var(--dg-accent-bg);color:var(--dg-accent-ink);' +
            'font-weight:700;}';
        document.head.appendChild(fallback);
    }

    // The interface language at the moment (settings.js dgUiRu; the dictionary's pages have only <html lang>). The panel
    // was in English everywhere, its options in Russian everywhere (2026-12-25).
    function T(ru, en) { return (window.dgUiRu ? window.dgUiRu() : /^ru/.test(document.documentElement.lang)) ? ru : en; }

    // ---------------------------------------------------------------
    // Panel DOM (built once; the words are set in paintWords, on every opening)
    // ---------------------------------------------------------------
    var panel = document.createElement('div');
    panel.className = 'dg-find-panel';
    panel.hidden = true;

    function iconBtn(svgSrc, extraClass) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'dg-icon-btn' + (extraClass ? ' ' + extraClass : '');
        var img = document.createElement('img');
        img.src = ASSET_ORIGIN + svgSrc;
        img.alt = '';
        b.appendChild(img);
        return b;
    }

    // /assets/svg/xmark.svg is hardcoded fill="#fff" (built for use on a dark surface elsewhere
    // on the site) — invisible on this panel's light background, and inverting it back for light
    // mode would then need a second invert to undo in dark mode. A plain glyph sidesteps the
    // color mismatch entirely: color:inherit already matches the panel's text color in both
    // themes, same as every other text in it.
    function glyphBtn(glyph, extraClass) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'dg-icon-btn dg-find-glyph-btn' + (extraClass ? ' ' + extraClass : '');
        b.textContent = glyph;
        return b;
    }

    var field = document.createElement('div');
    field.className = 'dg-find-field';
    var input = document.createElement('input');
    input.type = 'search';
    var count = document.createElement('span');
    count.className = 'dg-find-count';
    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'dg-find-clear';
    // Owner: two identical ✕ glyphs (this one clears the text, the toolbar's closes the whole
    // panel) read as a duplicate/glitch even a row apart — lighter "×" (multiplication sign,
    // the conventional inline-clear glyph) instead of the toolbar's heavier "✕" tells them apart
    // regardless of position.
    clearBtn.textContent = '×';
    field.appendChild(input);
    field.appendChild(count);
    field.appendChild(clearBtn);

    var toolbar = document.createElement('div');
    toolbar.className = 'dg-find-toolbar';
    var settingsBtn = iconBtn('/assets/svg/gear.svg');
    var listBtn = iconBtn('/assets/svg/list-ul-solid-full.svg');
    var spacer = document.createElement('span');
    spacer.className = 'dg-find-spacer';
    var prevBtn = iconBtn('/assets/svg/arrow-up-dark.svg', 'dg-find-prev');
    var nextBtn = iconBtn('/assets/svg/arrow-up-dark.svg', 'dg-find-next');
    var closeBtn = glyphBtn('✕');
    function paintWords() {
        input.placeholder = T('Найти на странице…', 'Find on page…');
        input.setAttribute('aria-label', T('Найти на странице', 'Find on page'));
        [[clearBtn, 'Очистить', 'Clear'], [settingsBtn, 'Настройки', 'Options'], [listBtn, 'Совпадения', 'Matches'],
            [prevBtn, 'Предыдущее (Shift+Enter)', 'Previous (Shift+Enter)'], [nextBtn, 'Следующее (Enter)', 'Next (Enter)'],
            [closeBtn, 'Закрыть (Esc)', 'Close (Esc)']].forEach(function (w) {
            w[0].title = T(w[1], w[2]);
            w[0].setAttribute('aria-label', w[0].title);
        });
    }
    toolbar.appendChild(settingsBtn);
    toolbar.appendChild(listBtn);
    toolbar.appendChild(spacer);
    toolbar.appendChild(prevBtn);
    toolbar.appendChild(nextBtn);
    toolbar.appendChild(closeBtn);

    var settingsPanel = document.createElement('div');
    settingsPanel.className = 'dg-find-settings';
    var listPanel = document.createElement('div');
    listPanel.className = 'dg-find-list';

    panel.appendChild(field);
    panel.appendChild(toolbar);
    panel.appendChild(settingsPanel);
    panel.appendChild(listPanel);
    function mount() { if (!panel.isConnected && document.body) document.body.appendChild(panel); }
    // The panel's taps and keystrokes are the panel's own. Bubbling up, every one of them also ran
    // the page's document-wide handlers: on the results page with 1000 rows a tap on "next" took
    // ~570 ms of which the jump itself was 3 ms (measured at a phone's CPU speed, 2026-10-06).
    ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'keyup', 'input'].forEach(function (type) {
        panel.addEventListener(type, function (e) { e.stopPropagation(); });
    });
    // Clicks are taken earlier still, at the window in the capture phase, and handled here: the
    // page's own capture-phase click handlers (Bootstrap's delegated data-api: a querySelectorAll
    // over the whole document per click) run before any listener on the panel, and on the results
    // page with 1000 rows that was ~0.46 s per tap at a phone's CPU speed. tap() registers a
    // panel element's action; the innermost one under the click runs.
    function tap(el, fn) { el._dgTap = fn; }
    window.addEventListener('click', function (e) {
        if (!panel.isConnected || !panel.contains(e.target)) return;
        e.stopPropagation();
        for (var el = e.target; el && el !== panel; el = el.parentElement) {
            if (el._dgTap) { el._dgTap.call(el, e); return; }
        }
    }, true);
    if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);

    // ---------------------------------------------------------------
    // Settings toggles — same DOM shape as home.js's own toggleRow() (not exported from that
    // closure, so replicated here rather than reached into; it is a trivial ~8-line pattern).
    // ---------------------------------------------------------------
    var OPTION_LABELS = window.DGPageFind.OPTION_LABELS;   // Russian
    var OPTION_LABELS_EN = {
        wholeWord: 'Whole word only', ignorePunct: 'Ignore punctuation', ignoreDiacritics: 'Ignore diacritics',
        ignoreDoubles: 'Ignore doubled letters (kkh→kh, tt→t)'
    };
    var OPTION_KEYS = ['wholeWord', 'ignorePunct', 'ignoreDiacritics', 'ignoreDoubles'];
    // Mirrors dg-page-find.js's own (unexported) DEFAULTS — only used to draw the toggle's
    // initial position before a saved preference exists; the engine itself re-applies its real
    // DEFAULTS internally regardless (Object.assign({}, DEFAULTS, opts.options)).
    var OPTION_DEFAULTS = { wholeWord: false, ignorePunct: true, ignoreDiacritics: true, ignoreDoubles: true };
    var STORE_PREFIX = 'dgPageFind.';
    function loadOptions() {
        var opts = {};
        OPTION_KEYS.forEach(function (k) {
            var raw = null;
            try { raw = localStorage.getItem(STORE_PREFIX + k); } catch (e) { /* storage blocked: the defaults */ }
            if (raw !== null) opts[k] = raw === '1';
        });
        return opts;
    }
    function saveOption(key, value) {
        try { localStorage.setItem(STORE_PREFIX + key, value ? '1' : '0'); } catch (e) { /* private mode */ }
    }
    function buildSettingsRow(key, on, onChange) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'dg-toggle-row';
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.innerHTML = '<span class="dg-toggle-label">' + T(OPTION_LABELS[key], OPTION_LABELS_EN[key]) + '</span>' +
            '<span class="dg-tgl" aria-hidden="true"></span>';
        tap(b, function () {
            var next = b.getAttribute('aria-pressed') !== 'true';
            b.setAttribute('aria-pressed', next ? 'true' : 'false');
            onChange(next);
        });
        return b;
    }

    // ---------------------------------------------------------------
    // Containers — follows the current screen (body.dg-state-*). #dg-drawer is global (the
    // burger menu exists on every screen); the main-content container is whichever of these
    // actually exists here, falling back to document.body so the panel still works on pages
    // with none of them (owner: "нужно чтобы работало на всем сайте. на любой странице").
    // ---------------------------------------------------------------
    function drawerContainer() {
        var drawer = document.getElementById('dg-drawer');
        if (!drawer) return null;
        return {
            el: drawer,
            label: T('в меню', 'in menu'),
            hidden: function () { return !drawer.classList.contains('show'); },
            reveal: function () { if (window.DgHome && window.DgHome.openDrawer) window.DgHome.openDrawer(); }
        };
    }
    function tocMiniContainer() {
        var el = document.getElementById('smart-toc-panel');
        if (!el) return null;
        return {
            el: el,
            label: T('в содержании', 'in outline'),
            hidden: function () { return !el.classList.contains('active'); },   // reader/common.js opens it with .active
            reveal: function () {
                var btn = document.getElementById('smart-toc-btn');
                if (btn && !el.classList.contains('active')) btn.click();
            }
        };
    }
    function buildContainers() {
        var list = [];
        var body = document.body;
        if (body.classList.contains('dg-state-reader')) {
            var sutta = document.getElementById('sutta');
            if (sutta) list.push({ el: sutta });
            var mini = tocMiniContainer();
            if (mini) list.push(mini);
        } else if (body.classList.contains('dg-state-toc')) {
            var tocPane = document.getElementById('toc-pane');
            list.push({ el: tocPane || body });
        } else if (body.classList.contains('dg-state-results')) {
            var searchPane = document.getElementById('search-pane');
            list.push({ el: searchPane || body });
        } else {
            list.push({ el: body });
        }
        var drawer = drawerContainer();
        if (drawer) list.push(drawer);
        return list;
    }

    // ---------------------------------------------------------------
    // Engine instance — containers rebuilt on every open (see buildContainers), so a fresh
    // DGPageFind is created per-open rather than long-lived; cheap (no state worth keeping
    // across screens, and the previous instance's marks are already cleared by closePanel()).
    // ---------------------------------------------------------------
    var find = null;

    // Drawn only while the list is open, and only its first LIST_MAX rows: building a row per match
    // on every keystroke (thousands for one letter) was part of what froze the page.
    var LIST_MAX = 200;
    function renderList() {
        if (!listPanel.classList.contains('show')) return;
        listPanel.innerHTML = '';
        if (!find || !find.matches.length) {
            listPanel.appendChild(Object.assign(document.createElement('p'), {
                className: 'dg-find-empty', textContent: T('Нет совпадений', 'No matches')
            }));
            return;
        }
        var head = document.createElement('div');
        head.className = 'dg-find-list-head';
        var hiddenCount = find.matches.filter(function (m) { return m.hidden; }).length;
        head.textContent = T('Совпадений: ', 'Matches: ') + totalLabel() + (hiddenCount ? ' · ' + T('в скрытых местах: ', 'in hidden areas: ') + hiddenCount : '');
        listPanel.appendChild(head);
        var ul = document.createElement('ul');
        ul.style.listStyle = 'none';
        ul.style.margin = '0';
        ul.style.padding = '0';
        find.matches.slice(0, LIST_MAX).forEach(function (m, i) {
            var li = document.createElement('li');
            var row = document.createElement('div');
            row.className = 'toc-item' + (i === find.active ? ' active' : '');
            var text = document.createElement('span');
            text.className = 'dg-find-row-text';
            text.innerHTML = escapeHtml(m.before) + '<b>' + escapeHtml(m.hit) + '</b>' + escapeHtml(m.after);
            row.appendChild(text);
            if (m.hidden) {
                var tag = document.createElement('span');
                tag.className = 'dg-find-hidden-tag';
                tag.textContent = m.label || T('скрыто', 'hidden');
                row.appendChild(tag);
            }
            if (m.id) {
                var chip = document.createElement('span');
                chip.className = 'dg-find-chip';
                chip.textContent = m.id;
                chip.title = T('Копировать ссылку', 'Copy link');
                tap(chip, function (e) {
                    e.stopPropagation();
                    var url = find.linkTo(i);
                    // dgCopy: settings.js; the dictionary's pages, without it, have only the clipboard
                    (window.dgCopy ? window.dgCopy(url) : navigator.clipboard ? navigator.clipboard.writeText(url).then(function () { return true; }, function () { return false; }) : Promise.resolve(false)).then(function (ok) {
                        chip.textContent = ok ? T('скопировано', 'copied') : T('не скопировано', 'not copied');
                        setTimeout(function () { chip.textContent = m.id; }, 1200);
                    });
                });
                row.appendChild(chip);
            }
            tap(row, function () { find.goTo(i); });
            li.appendChild(row);
            ul.appendChild(li);
        });
        listPanel.appendChild(ul);
        if (find.matches.length > LIST_MAX) {
            listPanel.appendChild(Object.assign(document.createElement('p'), {
                className: 'dg-find-empty', textContent: T('… и ещё ' + (find.total - LIST_MAX) + ', уточните запрос', '… ' + (find.total - LIST_MAX) + ' more, refine the query')
            }));
        }
    }
    function totalLabel() {
        return find.total > find.matches.length ? find.matches.length + '+' : String(find.matches.length);
    }
    function escapeHtml(s) {
        return String(s || '').replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; });
    }

    function renderCount() {
        if (!find || !find.matches.length) {
            count.textContent = input.value.trim() ? '0/0' : '';
            return;
        }
        count.textContent = (find.active + 1) + '/' + totalLabel();
    }

    function runQuery(rawQuery) {
        var q = rawQuery.trim();
        if (!q) { if (find) find.setQuery(''); renderCount(); renderList(); return; }
        var pending = PALI_SCRIPT_RE.test(q) ? transliterate(q) : Promise.resolve(q);
        pending.then(function (term) {
            if (!find || input.value.trim() !== q) return; // the panel closed meanwhile, or a newer keystroke
            find.setQuery(term);
        });
    }

    var debounceTimer = null;
    input.addEventListener('input', function () {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(function () { runQuery(input.value); }, 150);
    });
    input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            if (find) e.shiftKey ? find.prev() : find.next();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            closePanel();
        }
    });
    tap(clearBtn, function () {
        input.value = '';
        input.focus();
        runQuery('');
    });
    tap(prevBtn, function () { if (find) find.prev(); });
    tap(nextBtn, function () { if (find) find.next(); });
    tap(closeBtn, closePanel);
    tap(settingsBtn, function () {
        var show = !settingsPanel.classList.contains('show');
        settingsPanel.classList.toggle('show', show);
        settingsBtn.setAttribute('aria-pressed', show ? 'true' : 'false');
        listPanel.classList.remove('show');
        listBtn.setAttribute('aria-pressed', 'false');
    });
    tap(listBtn, function () {
        var show = !listPanel.classList.contains('show');
        listPanel.classList.toggle('show', show);
        listBtn.setAttribute('aria-pressed', show ? 'true' : 'false');
        settingsPanel.classList.remove('show');
        settingsBtn.setAttribute('aria-pressed', 'false');
        renderList();
    });

    function openPanel() {
        mount();
        paintWords();
        if (find) find.destroy();
        settingsPanel.innerHTML = '';
        var saved = loadOptions();
        OPTION_KEYS.forEach(function (key) {
            var row = buildSettingsRow(key, saved[key] !== undefined ? saved[key] : OPTION_DEFAULTS[key], function (next) {
                saveOption(key, next);
                find.setOption(key, next);
            });
            settingsPanel.appendChild(row);
        });
        find = new window.DGPageFind({
            containers: buildContainers(),
            options: saved,
            onUpdate: function () { renderCount(); renderList(); }
        });
        // Owner: seed from the site's own search box (#paliauto) when the find field is
        // otherwise empty — likely the same word they'd have searched for, just on this page
        // instead of site-wide. Never overwrites a query already sitting in the find field
        // (e.g. reopening after Esc mid-search).
        // The sutta address in it ("dn33 lābh" on a reader page) is not text on the page: only
        // the words are taken (owner, 2026-10-05: the field opened with "dn33 lābh" and 0/0).
        if (!input.value) {
            var siteSearch = document.getElementById('paliauto');
            var seed = siteSearch && siteSearch.value ? siteSearch.value.split(/\s+/).filter(function (w) {
                return w && !/^[a-z]{1,6}\d[\d.:\-–]*$/i.test(w);
            }).join(' ') : '';
            if (seed) input.value = seed;
        }
        panel.hidden = false;
        input.focus();
        input.select();
        // Open first, search after the panel has painted: the panel shows at once, and the first
        // search (which indexes the page) never delays it.
        if (input.value) setTimeout(function () { if (!panel.hidden) runQuery(input.value); }, 0);
    }
    function closePanel() {
        panel.hidden = true;
        settingsPanel.classList.remove('show');
        listPanel.classList.remove('show');
        if (find) { find.destroy(); find = null; }
    }

    // ---------------------------------------------------------------
    // Ctrl/Cmd+Shift+F — NOT plain Ctrl/Cmd+F: real desktop Chrome reserves that one as a
    // browser-chrome shortcut and never lets page JS see/preventDefault it (verified live:
    // opens Chrome's own find bar instead). +Shift is free. Burger-drawer entry ("Найти на
    // странице", search/index.html ".dg-find-open") is the touch-device entry point — no
    // keyboard involved there.
    // Alt+Shift+F — second binding, same action (owner: Ctrl/Cmd+Shift+F didn't register for
    // them at all — likely an external-keyboard-on-Android thing, that combo is exactly the
    // kind OS/IME layers like to eat before it reaches the page; couldn't reproduce it here,
    // desktop Chrome and the served prod file both fire fine). Alt+F is already taken
    // (favorites, settings.js) so this is Alt+SHIFT+F specifically, not a swap.
    // ---------------------------------------------------------------
    document.addEventListener('keydown', function (e) {
        var isCtrlShiftF = (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.key === 'f' || e.key === 'F' || e.code === 'KeyF'); // code: Russian layout gives 'А'
        // Plain Alt+F as well (owner: every F shortcut finds on the page; favorites moved to Alt+Q).
        var isAltShiftF = e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'f' || e.key === 'F' || e.code === 'KeyF');
        if (isCtrlShiftF || isAltShiftF) {
            e.preventDefault();
            openPanel();
        }
    });
    document.addEventListener('click', function (e) {
        var link = e.target.closest('.dg-find-open');
        if (!link) return;
        e.preventDefault();
        if (window.DgHome && window.DgHome.closeDrawer) window.DgHome.closeDrawer();
        openPanel();
    });

    window.DgPageFindUI = { open: openPanel, close: closePanel };
})();
