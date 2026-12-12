// ai-search.js — AI-search fallback (docs/AI_SEARCH_BRIEF.md, docs/AI_MODE_DESIGN.md).
// #ai-pane only covers load/empty/error — a real sutta result switches back to the plain results
// screen and feeds the SAME #pali DataTable plain /search uses (window.DgSearchRender.
// buildDataTable is a singleton bound to #pali; a second instance isn't possible, and reusing it
// gets real DataTables triangles/child-row animation for free instead of an imitation). Word
// chips render into #ai-words, a sibling of #pali inside #search-pane, either way.
//
// Entry point: window.dgRunAiSearch(query) — called from the search flow when exact search
// returns 0 results. Escapes HTML manually (small template, not worth a dependency) since every
// piece of text here ultimately comes from network (search API results, DPD glosses).
(function () {
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        }[c]));
    }

    // Owner: "клик по слову вызывал текущий словарь, а ссылочка с иконкой — предзаполнила инпут"
    // — swapped from the previous layout (word=fill, icon=dict). The word itself is wired below to
    // the SITE'S OWN word-lookup pipeline (paliLookup.js's handleWordLookup, lazy-loaded via
    // window.dg_loadDictionaryScripts, same as clicking any [lang="pi"] word in a sutta) — owner:
    // "открывать просто словарь как обычный клик с настройкой которая выбрана пользователем" —
    // so it opens in whatever mode (standalone popup / new window / full page) and theme the
    // person already has picked in settings. The separate icon button just overwrites #paliauto,
    // it does NOT navigate/search on its own — the person can then look at it, edit it, or hit
    // search themselves. Icon: Font Awesome "magnifying-glass-arrow-right" — only ships in the
    // solid style in the free set actually installed here (checked node_modules directly, same
    // constraint documented elsewhere in search/index.html), so inlined as raw SVG rather than an
    // `<i class="fa-regular ...">` tag, which wouldn't render.
    // Font Awesome "book" (same glyph as /assets/svg/book.svg).
    const DICT_ICON_SVG = '<svg viewBox="0 0 640 640" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M480 576L192 576C139 576 96 533 96 480L96 160C96 107 139 64 192 64L496 64C522.5 64 544 85.5 544 112L544 400C544 420.9 530.6 438.7 512 445.3L512 512C529.7 512 544 526.3 544 544C544 561.7 529.7 576 512 576L480 576zM192 448C174.3 448 160 462.3 160 480C160 497.7 174.3 512 192 512L448 512L448 448L192 448zM224 216C224 229.3 234.7 240 248 240L424 240C437.3 240 448 229.3 448 216C448 202.7 437.3 192 424 192L248 192C234.7 192 224 202.7 224 216zM248 288C234.7 288 224 298.7 224 312C224 325.3 234.7 336 248 336L424 336C437.3 336 448 325.3 448 312C448 298.7 437.3 288 424 288L248 288z"/></svg>';
    // Owner: the word itself puts it into the search field; the small icon opens the dictionary —
    // the gloss is already on the chip, the full entry is the extra.
    function wordChip(w, lang, pending) {
        const fillTitle = lang === 'ru' ? 'Подставить в поиск' : 'Put into search';
        const dictTitle = lang === 'ru' ? 'Открыть в словаре' : 'Open in dictionary';
        // `pending` — глоссы ещё не знаем, но собираемся достать из встроенного DPD (fillGlosses ниже).
        // Слово уже читаемо и кликабельно сразу; скелетон только на месте подписи.
        const gloss = w.gloss ? `<em>${esc(w.gloss)}</em>` : (pending ? '<em class="is-loading"></em>' : '');
        return `<span class="aiword">`
            + `<button type="button" class="aiword-term" data-ai-word="${esc(w.word)}" title="${esc(fillTitle)}">${esc(w.word)}${gloss}</button>`
            + `<button type="button" class="aiword-dict" data-ai-dict-word="${esc(w.word)}" title="${esc(dictTitle)}" aria-label="${esc(dictTitle)}">${DICT_ICON_SVG}</button>`
            + `</span>`;
    }

    function putWordInInput(word) {
        const input = document.getElementById('paliauto');
        if (!input) return;
        input.value = word;
        if (window.DgHome && window.DgHome.syncInput) window.DgHome.syncInput();
        input.focus();
        // Even when the field already held this word: the tap still needs a visible answer.
        flashInput(input);
    }

    // The field sits at the top of the screen, away from the chip that was tapped — without a cue
    // the swap is easy to miss. The input is transparent inside its pill, so moving it reads as the
    // new word rising into place. WAAPI rather than a CSS class: a second tap cancels and restarts.
    function flashInput(input) {
        if (!input.animate) return;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const ease = getComputedStyle(input).getPropertyValue('--dg-ease').trim() || 'ease-out';
        input.getAnimations().forEach(a => a.cancel());
        input.animate(reduce
            ? [{ opacity: 0.4 }, { opacity: 1 }]
            : [{ opacity: 0, transform: 'translateY(60%)' }, { opacity: 1, transform: 'none' }],
            { duration: 240, easing: ease });
    }

    // Note + chips for "nothing matched exactly, but these word forms are close". ONE renderer for
    // the two places that answer can come from, so they cannot drift apart:
    //   • the plain /search response itself — fuzzy match against the corpus's own Pali word forms
    //     (dg-fastify.js withSuggestions → core/search-core.js suggestWords), no network, no AI
    //     request at all; search/index.html calls this directly via window.dgShowWordChips;
    //   • /api/ai-search — DPD's dictionary suggestions, for input the corpus vocabulary had
    //     nothing close to.
    // Paired with "расширить поиск" because a narrow scope is the other common reason nothing turned up.
    // keepNote: the sutta-results branch has already written its own note above the chips.
    function showWordSuggestions(words, lang, keepNote) {
        const noteEl = document.getElementById('ai-note');
        shownKeepNote = !!keepNote;
        if (noteEl && !keepNote) {
            const tryWord = lang === 'ru' ? 'Попробуйте' : 'Try';
            const expand = lang === 'ru' ? 'расширить поиск' : 'expand search';
            const or = lang === 'ru' ? 'или' : 'or';
            const mean = lang === 'ru' ? 'может быть, вы искали' : 'did you mean';
            noteEl.innerHTML = `${esc(tryWord)} <button type="button" class="dg-scope-change ai-expand-scope">${esc(expand)}</button> ${esc(or)} ${esc(mean)}:`;
            noteEl.classList.remove('d-none');
        }
        const wordsEl = document.getElementById('ai-words');
        if (!wordsEl) return;
        if (!words || !words.length) { wordsEl.classList.add('d-none'); return; }
        // Suggestions from the corpus vocabulary arrive without glosses (there is no dictionary on
        // the server side of that path, and the whole point of it is that it makes no network
        // call) — those get filled in place from the bundled DPD below. DPD/LLM suggestions already
        // carry their own gloss and need none of this.
        shownWords = words;
        const pending = !words.some(w => w.gloss);
        wordsEl.dataset.glossGen = '';
        wordsEl.innerHTML = words.map(w => wordChip(w, lang, pending)).join('');
        wordsEl.querySelectorAll('[data-ai-word]').forEach(btn => btn.addEventListener('click', () => {
            putWordInInput(btn.dataset.aiWord);
        }));
        wordsEl.classList.remove('d-none');
        if (pending) enrichWithLocalDpd(wordsEl, lang);
    }

    // Owner: "при смене языка нужно менять и переводы слов", without a reload. The note, the titles
    // and the glosses are re-rendered in the new language; glosses always come from the local DPD
    // then, since a server-provided gloss is in the language the request was made in.
    let shownWords = null;
    let shownKeepNote = false;
    document.addEventListener('dhamma:languagechange', function (e) {
        const wordsEl = document.getElementById('ai-words');
        const lang = (e.detail && e.detail.language) === 'en' ? 'en' : 'ru';
        if (shownSuttas) return repaintSuttas(lang); // the table, its note and the chips together
        if (!shownWords || !wordsEl || wordsEl.classList.contains('d-none')) return;
        showWordSuggestions(shownWords.map(w => ({ word: w.word })), lang, shownKeepNote);
    });

    /* Подписи к подсказкам — из СВОЕГО же встроенного DPD (standalone-dpd/dpd_i2h.js — форма →
       словарная статья, dpd_ebts.js — сама статья, русская или английская по настройке), а не по сети.
       Владелец: "можешь попробовать обогатить переводами из встроенного дпд... зато страница сразу будет
       и пару скелетов для отсутствующих переводов" — слова на экране сразу, подписи доезжают.

       Загружаем словарь ТОЛЬКО тем, у кого он и так выбран (savedDict "standalone*", paliLookup.js):
       эти ~14 МБ они всё равно скачают при первом клике по слову. Тянуть их ради подписи тем, кто
       пользуется онлайн-словарём, — плохая сделка, им просто убираем скелетоны. */
    // The meaning proper is the <b>\u2026</b> run ("adj. <b>dull; drowsy</b>; lit. stiff [\u221ath\u012b]"); the
    // rest is grammar and etymology, too long for a chip subtitle. Same for local and online entries.
    function shortGloss(html) {
        const m = /<b>([\s\S]*?)<\/b>/.exec(html || '');
        // ~24% of EN and ~67% of RU entries have no <b> ("adj. not hard []", "прил. <i>[пер. ИИ]</i> мягкий []"):
        // the meaning is then what is left between the part of speech and the etymology (online: also the headword links).
        const text = (m ? m[1] : String(html || '').replace(/<(a|i)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, '')
            .replace(/<[^>]+>/g, '').trim().replace(/^\S+\.\s+/, '').replace(/\s*\[[^\]]*\]$/, ''))
            .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        return text.length > 54 ? text.slice(0, 53).replace(/[;,\s]+\S*$/, '') + '\u2026' : text;
    }

    function dpdGloss(word, ebts) {
        if (!window.dpd_i2h || !ebts) return '';
        // Niggahita: the corpus (and so every suggestion chip) writes m-dot-above, the bundled DPD only
        // m-dot-below \u2014 without folding it "avisayasmiM" never matched its own entry (owner: no gloss).
        const key = String(word).toLowerCase().replace(/[\u2019']/g, '').replace(/\u1e41/g, '\u1e43');
        // dpd_i2h maps INFLECTED forms to headwords, so a word that is already the dictionary form
        // ("kacchapa") can be missing from it while sitting in dpd_ebts as its own entry — hence
        // the direct lookups too, homonym suffix included.
        // Homonyms are numbered "x 1" or "x 1.1" ("akaṅkha 1.1" only).
        const own = [key, key + ' 1', key + ' 1.1'].find(k => ebts[k]);
        const heads = (window.dpd_i2h[key] || []).concat(own ? [own] : []);
        if (!heads.length) return '';
        // dpd_i2h lists every headword this form could belong to, alphabetically — not by relevance.
        // For "nibbāna" that put "nibba" (eaves; edge of a roof) first, ahead of nibbāna itself.
        // A Pali form is built by extending its lemma, so the longest headword that the form starts
        // with IS the lemma; homonym numbers ("nibbāna 1") are not part of it.
        const ranked = heads.slice().sort((a, b) => {
            const la = a.replace(/ \d+(\.\d+)?$/, ''), lb = b.replace(/ \d+(\.\d+)?$/, '');
            return (key.startsWith(lb) ? lb.length : -1) - (key.startsWith(la) ? la.length : -1);
        });
        for (const head of ranked) {
            const text = shortGloss(ebts[head]);
            if (text) return text;
        }
        return '';
    }

    // Leaves the skeleton on words the bundled DPD doesn't know — fillGlossesOnline() takes those.
    function fillGlosses(container, ebts) {
        container.querySelectorAll('.aiword-term').forEach(btn => {
            const em = btn.querySelector('em.is-loading');
            if (!em) return;
            const gloss = dpdGloss(btn.dataset.aiWord, ebts);
            if (gloss) { em.classList.remove('is-loading'); em.textContent = gloss; }
        });
    }

    // Owner: not in the bundled DPD (or the bundled DPD isn't the chosen dictionary) — the browser asks
    // dpdict.net itself; it sends Access-Control-Allow-Origin: *, so nothing goes through our server.
    // One word at a time: it can't take parallel requests (core/dpd-lookup.js). Offline the fetch
    // fails and the skeleton just goes.
    const onlineGlossCache = {};
    let glossGen = 0; // one per chips render, see fillGlossesOnline
    function onlineGloss(word, lang) {
        const key = lang + ':' + word;
        return onlineGlossCache[key] || (onlineGlossCache[key] =
            fetch('https://' + (lang === 'ru' ? 'ru' : 'www') + '.dpdict.net/search_json?q=' + encodeURIComponent(word),
                // AbortSignal.timeout: Safari 16+/Chrome 103+; older ones threw here and left every skeleton stuck
                { signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined })
                .then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))
                .then(d => {
                    const first = /<p class="summary">([\s\S]*?)<\/p>/.exec(d.summary_html || '');
                    return first ? shortGloss(first[1]) : '';
                })
                .catch(err => { delete onlineGlossCache[key]; throw err; }));
    }
    async function fillGlossesOnline(container, lang, gen) {
        for (const btn of container.querySelectorAll('.aiword-term')) {
            const em = btn.querySelector('em.is-loading');
            if (!em) continue;
            const gloss = await onlineGloss(btn.dataset.aiWord, lang).catch(() => '');
            // chips re-rendered (another search or language) or cleared: stop, or two loops hit dpdict.net in parallel
            if (container.dataset.glossGen !== gen) return;
            if (gloss) { em.classList.remove('is-loading'); em.textContent = gloss; }
            else em.remove(); // no entry anywhere — a bare word reads better than a stuck bar
        }
    }

    // Glosses follow the SITE language, while the popup dictionary keeps its own (a separate En/Ru
    // setting). When the two differ, the other language's entries are fetched as plain data — loading
    // them as a <script> would replace the global dpd_ebts the popup reads. Same URL as the script, so
    // the browser's HTTP cache serves it once the popup has used that language.
    const DPD_EBTS_URL = { en: '/assets/js/standalone-dpd/dpd_ebts.js', ru: '/assets/js/standalone-dpd/ru/dpd_ebts.js' };
    const dpdDataCache = {};
    function loadDpdData(url) {
        return dpdDataCache[url] || (dpdDataCache[url] = fetch(url)
            .then(r => r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status)))
            // "var dpd_ebts = {...}" — the object literal itself is valid JSON.
            .then(s => JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)))
            .catch(err => { delete dpdDataCache[url]; throw err; }));
    }

    // Bundled DPD first (only for people who chose it — see above), then dpdict.net for whatever is left.
    function enrichWithLocalDpd(container, lang) {
        const gen = container.dataset.glossGen = String(++glossGen);
        // typeof, not a bare read: autoDictForLanguage/lazyLoadStandaloneScripts only exist once paliLookup.js
        // is in, and touching an undeclared identifier directly would throw.
        const local = typeof window.dg_loadDictionaryScripts !== 'function' ? Promise.resolve()
            : window.dg_loadDictionaryScripts().then(slow => {
                // settings.js shows its "loading" toast after 150 ms and leaves hiding it to the caller
                if (slow) window.dg_toggleNativeLoader(false);
                // The choice as it is now, not paliLookup.js's savedDict from its load: Settings (its own frame) and
                // other tabs change selectedDict without reaching it (same resync as its handleWordLookup).
                const dict = (localStorage.getItem('selectedDict') || '').toLowerCase()
                    || (typeof autoDictForLanguage === 'function' ? autoDictForLanguage() : '');
                const useLocal = dict.indexOf('standalone') === 0;
                if (!useLocal || typeof lazyLoadStandaloneScripts !== 'function') return;
                // the language now in dpd_ebts: paliLookup.js's savedDict (it loads once per choice), else the new choice
                const loaded = typeof savedDict === 'string' && savedDict.indexOf('standalone') === 0 ? savedDict : dict;
                const dictLang = loaded === 'standaloneru' ? 'ru' : 'en';
                return lazyLoadStandaloneScripts(dictLang)
                    .then(() => lang === dictLang ? window.dpd_ebts : loadDpdData(DPD_EBTS_URL[lang]))
                    .then(ebts => {
                        // A later re-render (language switch, new chips) fills its own chips.
                        if (container.dataset.glossGen === gen) fillGlosses(container, ebts);
                    });
            });
        local.catch(() => {}).then(() => {
            if (container.dataset.glossGen === gen) fillGlossesOnline(container, lang, gen);
        });
    }

    // home-bundle.js's Pāli/translation pill only shows itself in the 'results' state when #pali or
    // #ai-words has content, and it repaints off body's class-change — which already fired, before
    // those got their content. Nudging it is the same fix the AI path needed; both call this.
    function nudgeLangPill() {
        if (window.dgRenderLangPill) window.dgRenderLangPill();
    }

    // Rows shaped like the results table the answer lands in (#pali: sutta id, title, count, links).
    function tableSkeleton() {
        return [58, 72, 46, 64, 52].map(w =>
            `<div class="aisk aisk-row"><span class="skl" style="width:64px"></span><span class="skl" style="width:${w}%"></span><span class="skl aisk-end" style="width:28px"></span><span class="skl" style="width:64px"></span></div>`
        ).join('');
    }
    function wordSkeleton() {
        return [104, 126, 88, 112, 96].map(w =>
            `<span class="skp" style="width:${w}px"></span>`
        ).join('');
    }

    // Owner: "сделай чтобы режим подсказки слов был по умолчанию пока мы ждём варианты... они не
    // должны быть связаны, у одного один набор скелетов, у другого другой" — a single word (no
    // spaces) goes through DPD first, no LLM (dg-fastify.js) — was showing the SAME heavy loading
    // skeleton (sutta cards + words) built for the slow full-LLM pipeline, which reads as "still
    // searching for suttas" right up until it resolves into word-only chips. Two independent
    // loading blocks now, chosen by the same "is this a single word" split the backend already
    // uses — cosmetic only (whichever real branch the server actually took still decides what's
    // shown once the fetch resolves), just so the WAITING screen matches what's actually likely.
    function loadBlock(mode, ru) {
        if (mode === 'words') {
            // Owner: "обычно меньше секунды — это неадекватное время. обычно до 10 секунд" —
            // verifyCandidates (core/dpd-lookup.js) checks up to 5 candidates SEQUENTIALLY now
            // (fixed live: dpdict.net can't handle them in parallel, see that file's own comment),
            // so a cold typo-suggestions lookup routinely takes several seconds, not under one.
            return `<p class="st"><span class="gi">⟳</span>${ru ? 'Ищем в словаре' : 'Searching the dictionary'}<span class="sub">${ru ? 'обычно до 10 секунд' : 'usually up to 10 seconds'}</span></p>
    <div class="aiwords">${wordSkeleton()}</div>`;
        }
        return `<p class="st"><span class="gi">⟳</span>${ru ? 'Ищем по смыслу' : 'Searching by meaning'}<span class="sub">${ru ? 'обычно несколько секунд — словарь и поиск дольше пишущей машинки' : 'usually a few seconds — the dictionary and the search take longer than the typewriter'}</span></p>
    <div class="aiskel">
      <div class="skl" style="width:min(520px, 90%)"></div>
      <div class="aiwords">${wordSkeleton()}</div>
      <div class="aicards">${tableSkeleton()}</div>
    </div>`;
    }

    // The page's language, as everything else here (lang === 'ru' ? … : …): was Russian on the English site too.
    function shell(query, mode, lang) {
        const ru = lang === 'ru';
        const back = ru ? 'К точному поиску' : 'Back to exact search';
        return `
<div class="ai">
  <div class="aihead">
    <h2>${esc(query)}</h2>
    <span class="n">${ru ? (mode === 'words' ? 'точных совпадений нет — похожие слова' : 'точных совпадений нет — предположения ИИ')
        : (mode === 'words' ? 'no exact matches — similar words' : 'no exact matches — AI guesses')}</span>
  </div>
  <div id="ai-load">
    ${loadBlock(mode, ru)}
  </div>
  <div id="ai-empty">
    <div class="aistate">
      <p class="ttl">${ru ? 'Не нашлось ничего — ни точно, ни по смыслу' : 'Nothing found — neither exactly nor by meaning'}</p>
      <p>${ru ? 'Попробуйте написать запрос иначе или короче, дать палийский корень слова вместо перевода, описать другими словами.'
        : 'Try writing the query differently or shorter, give the Pali root of the word instead of a translation, or describe it in other words.'}</p>
      <div class="acts"><button type="button" class="ghost" data-ai-back>${back}</button></div>
    </div>
  </div>
  <div id="ai-error">
    <p class="aierr">${ru ? 'Подсказки по смыслу сейчас недоступны. Точный поиск работает как обычно.' : 'Suggestions by meaning are unavailable right now. Exact search works as usual.'}</p>
    <div class="aifoot"><button type="button" data-ai-back>${back}</button></div>
  </div>
</div>`;
    }

    // Owner: "анимация... должна быть только на время загрузки... вечно крутить не нужно" — the
    // sheen must stop once data actually arrives, but cutting mid-sweep looks broken, so it waits
    // for the current lap (animationiteration) to finish first. Same pattern as the D-refresh.html
    // mockup's own sheen() (docs/AI_MODE_DESIGN.md), ported here since the shell() template above
    // no longer hardcodes the class.
    function sheen(pane, on) {
        const h = pane.querySelector('.aihead h2');
        if (!h) return;
        if (on) { h.classList.add('sheening'); delete h.dataset.sheenStop; return; }
        if (!h.classList.contains('sheening') || h.dataset.sheenStop) return;
        h.dataset.sheenStop = '1';
        h.addEventListener('animationiteration', function stop() {
            h.removeEventListener('animationiteration', stop);
            h.classList.remove('sheening');
            delete h.dataset.sheenStop;
        });
    }

    // Owner: "для дебага... на запрос как он его нормализовал... в ряд ссылок, серую" — small
    // muted debug aid, not a real feature.
    // Owner: "на всех страницах внизу должен быть тултип" — all four AI-search outcomes (sutta
    // table, word-only chips, genuinely empty, technical error) get one, so `container` is passed
    // in rather than hardcoded to the DataTables toolbar (.dt-buttons only exists/shows for the
    // sutta-table outcome).
    // Owner: "сделай компактную ссылку для дебага... просто внизу маленькую кнопку raw data...
    // кнопки копировать на каждой строке" — went through a `title` attribute (invisible on
    // mobile, no hover there) then a Bootstrap tooltip (still just look-don't-touch) before
    // landing here: a plain toggle button that reveals a small panel, each field on its own row
    // with its own copy button — works identically on any device, and the values are easy to
    // paste elsewhere (e.g. into a bug report) instead of only being visually readable.
    // navigator.clipboard needs a secure context (HTTPS/localhost) — this test domain is HTTP
    // only (see CLAUDE.md), so it's silently undefined there; the old code's `?.writeText(...)`
    // just no-op'd and still claimed "Copied" regardless. execCommand('copy') via a throwaway
    // textarea is deprecated but has no such restriction, so it's the real fallback, not a
    // decoration — resolve/reject actually reflects whether a copy happened.
    function copyText(text) {
        if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
        return new Promise((resolve, reject) => {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch { /* ok stays false */ }
            document.body.removeChild(ta);
            ok ? resolve() : reject(new Error('execCommand(copy) failed'));
        });
    }
    // Owner: "размести маленькую ссылку... не большую" — a small inline glyph right next to the
    // value, not a bordered pill button pinned to the row's far right edge (which is also what
    // was colliding with the bottom-right Pāli/translation pill on short pages, screenshot: "Copy"
    // covered/unclickable underneath it).
    function copyRow(label, value) {
        const row = document.createElement('div');
        row.className = 'ai-debug-row';
        const labelEl = document.createElement('span');
        labelEl.className = 'ai-debug-label';
        labelEl.textContent = label + ':';
        const valueEl = document.createElement('span');
        valueEl.className = 'ai-debug-value';
        valueEl.textContent = value;
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'ai-debug-copy';
        copyBtn.textContent = '⧉';
        copyBtn.title = 'Copy';
        copyBtn.setAttribute('aria-label', 'Copy');
        copyBtn.addEventListener('click', () => {
            copyText(value)
                .then(() => { copyBtn.textContent = '✓'; })
                .catch(() => { copyBtn.textContent = '✕'; })
                .finally(() => { setTimeout(() => { copyBtn.textContent = '⧉'; }, 1200); });
        });
        row.append(labelEl, valueEl, copyBtn);
        return row;
    }
    function showDebug(container, toggleLabel, rows) {
        document.querySelectorAll('.ai-debug-wrap').forEach(el => el.remove());
        if (!container || !rows || !rows.length) return;
        const wrap = document.createElement('div');
        wrap.className = 'ai-debug-wrap';
        // Owner: "сделай МАЛЕНЬКУЮ кнопку" — Bootstrap's .btn.btn-secondary.btn-link carries real
        // button padding/font-size, too big for a debug aid; a plain unstyled button + the small
        // CSS class below reads as the same kind of muted link as the copy icons it opens.
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'ai-debug-link';
        toggle.textContent = toggleLabel;
        const panel = document.createElement('div');
        panel.className = 'ai-debug-panel d-none';
        rows.forEach(([label, value]) => panel.appendChild(copyRow(label, value)));
        toggle.addEventListener('click', () => panel.classList.toggle('d-none'));
        wrap.append(toggle, panel);
        container.appendChild(wrap);
    }
    // Owner: "показываешь русский на англ странице... показывай тогда и там и там англ" — the
    // three field labels were hardcoded Russian regardless of interface language.
    function showDataDebug(container, debug, originalQuery, lang) {
        if (!debug) return;
        const t = lang === 'ru'
            ? { ai: 'ИИ', input: 'Инпут', candidates: 'Кандидаты', normalized: 'Нормализованный инпут',
                mcpReq: 'MCP запрос', mcpRes: 'MCP ответ', notCalled: 'не вызывался', hits: 'совпадений', ms: 'мс', error: 'ошибка',
                dropped: 'Отброшены (нет в корпусе)' }
            : { ai: 'AI', input: 'Input', candidates: 'Candidates', normalized: 'Normalized input',
                mcpReq: 'MCP request', mcpRes: 'MCP response', notCalled: 'not called', hits: 'hits', ms: 'ms', error: 'error',
                dropped: 'Dropped (not in corpus)' };
        // Exactly what went to tripitaka-mcp and what it returned (core/tipitaka-mcp-client.js trace):
        // a bad request here is ours, a bad answer to a good request is theirs.
        // One trace per MCP call — the LLM path sends two in parallel (phrase, phrase + candidates).
        const traces = [].concat(debug.mcp || []).filter(m => m && m.tool);
        const mcpRows = !traces.length
            ? [[t.mcpReq, `— (${t.notCalled})`]]
            : traces.flatMap((mcp, i) => {
                const n = traces.length > 1 ? ` ${i + 1}` : '';
                return [
                    [t.mcpReq + n, `${mcp.server} → ${mcp.tool} ${JSON.stringify(mcp.arguments)}`],
                    [t.mcpRes + n, mcp.error
                        ? `${t.error}: ${mcp.error} (${mcp.ms} ${t.ms})`
                        : `${(mcp.hits || []).length} ${t.hits}, ${mcp.ms} ${t.ms}: ${JSON.stringify(mcp.hits || [])}`],
                ];
            });
        const dropped = debug.droppedCandidates && debug.droppedCandidates.length
            ? [[t.dropped, debug.droppedCandidates.join(', ')]] : [];
        showDebug(container, `${t.ai} (${debug.provider}) — raw data`, [
            [t.input, originalQuery],
            [t.candidates, (debug.paliCandidates || []).join(', ') || '—'],
            ...dropped,
            [t.normalized, debug.normalizedQuery],
            ...mcpRows,
        ]);
    }

    // The run in flight: a newer run or clearAiExtras() (a new search) supersedes it, and its late
    // answer must not hide the newer results (#pali d-none) or switch the screen. Not aborted: the
    // offline fetch shim reads an aborted fetch as "no connection".
    let aiRun = 0, aiShowTimer = null;
    function cancelAiRun() {
        aiRun++;
        clearTimeout(aiShowTimer);
    }

    async function dgRunAiSearch(query, scope) {
        const pane = document.getElementById('ai-pane');
        if (!pane || !query) return;
        cancelAiRun();
        window.dgRankedQuery = null;
        shownSuttas = null;
        const run = aiRun;

        // Owner: "переходи в ai режим когда это точно необходимо" — don't decide from word count;
        // switch to the AI loading screen only once the lookup has ACTUALLY been running long
        // enough to need one (delayed-spinner pattern). DPD-first lookups (core/dpd-lookup.js,
        // a single word or short phrase found in Pali/Ru/En) resolve well under this delay — no
        // screen, no flash, chips just appear on the plain "not found" already on screen. The slow
        // path (full LLM normalize + search, dg-fastify.js — a real description in none of those
        // languages) reliably takes longer and crosses it, which is exactly when a "thinking"
        // screen is worth showing at all.
        const AI_SCREEN_DELAY_MS = 500;
        // Owner: "сделай чтобы режим подсказки слов был по умолчанию" — mirrors dg-fastify.js's
        // own "single word, no spaces -> try DPD first" split, so the LOADING screen (if one ends
        // up needed at all) matches the branch this query is actually likely to take.
        const mode = /\s/.test(query.trim()) ? 'full' : 'words';
        const lang = (window.siteLanguage === 'en') ? 'en' : 'ru';
        let showedAiScreen = false;
        const showTimer = aiShowTimer = setTimeout(() => {
            showedAiScreen = true;
            pane.innerHTML = shell(query, mode, lang);
            pane.querySelectorAll('[data-ai-back]').forEach(btn => btn.addEventListener('click', () => {
                if (window.dgSetState) window.dgSetState('results');
            }));
            if (window.dgSetState) window.dgSetState('ai');
            pane.dataset.ai = 'load';
            sheen(pane, true);
        }, AI_SCREEN_DELAY_MS);

        // Same scope the exact search that fell back here just used (localStorage.dhammaSearchScope
        // / ?scope=, see search/index.html's initSearchApp) — falls back to the site's own default
        // resolution when not passed (e.g. the direct-button entry point, not yet wired to a scope).
        const effectiveScope = scope || localStorage.getItem('dhammaSearchScope') || 'default';
        let data;
        try {
            const res = await fetch(`/api/ai-search?q=${encodeURIComponent(query)}&lang=${lang}&scope=${encodeURIComponent(effectiveScope)}`);
            data = await res.json();
        } catch (err) {
            if (run !== aiRun) return;
            clearTimeout(showTimer);
            if (!showedAiScreen) return; // plain "not found" already on screen, nothing more to add
            sheen(pane, false);
            pane.dataset.ai = 'error';
            // Owner: "К точному поиску на одной строке, raw data на другой... они же вместе
            // должны быть" — appending after .aifoot (not inside it) landed below its own 50px
            // bottom padding, reading as a disconnected second line. .aifoot is a flex row
            // (align-items:center) — putting raw data INSIDE it puts them on the same line for
            // real, wrapping together only if the screen is too narrow.
            showDebug(pane.querySelector('#ai-error .aifoot'), `${lang === 'ru' ? 'ИИ' : 'AI'} — raw data`,
                [[lang === 'ru' ? 'Инпут' : 'Input', query], [lang === 'ru' ? 'Ошибка' : 'Error', 'network error: ' + ((err && err.message) || '—')]]);
            return;
        }
        if (run !== aiRun) return;
        clearTimeout(showTimer);
        if (!data.ok) {
            if (!showedAiScreen) return;
            sheen(pane, false);
            pane.dataset.ai = 'error';
            showDebug(pane.querySelector('#ai-error .aifoot'), `${lang === 'ru' ? 'ИИ' : 'AI'} — raw data`,
                [[lang === 'ru' ? 'Инпут' : 'Input', query], [lang === 'ru' ? 'Ошибка' : 'Error', `${data.reason || 'unavailable'}: ${data.detail || '—'}`]]);
            return;
        }
        if (!data.suttas.length && !data.wordSuggestions.length) {
            if (!showedAiScreen) return;
            sheen(pane, false);
            pane.dataset.ai = 'empty';
            // Same reasoning as #ai-error above — .acts is the flex row with "К точному поиску",
            // raw data goes IN it, not after it.
            showDataDebug(pane.querySelector('#ai-empty .acts'), data.debug, query, lang);
            return;
        }
        if (showedAiScreen) sheen(pane, false);

        // Owner: "по-настоящему DataTable" — sutta guesses go into the SAME #pali table plain
        // /search uses (window.DgSearchRender.buildDataTable is a singleton bound to #pali, a
        // second independent instance isn't possible — see docs/AI_SEARCH_BRIEF.md), so the
        // triangles/child-row expand are the real DataTables ones, not an imitation. #ai-pane is
        // only for load/empty/error now; a real result switches back to the plain results screen.
        if (data.suttas.length && window.DgSearchRender && window.dgSetState) {
            showSuttas(data, query, lang);
        } else {
            // No suttas but words.length > 0 (checked above) — typo fast path (dg-fastify.js):
            // only the word chips have anything to show, #ai-pane stays dormant (no data-ai value
            // matches any of its four state blocks). Still has to switch back to 'results' (bug
            // found live: without this, body stayed dg-state-ai — set at the top of this function
            // for the loading state — whose CSS hides #search-pane entirely, so the chips existed
            // in the DOM but had a zero-size hidden ancestor and never appeared on screen at all).
            if (window.dgSetState) window.dgSetState('results');
            delete pane.dataset.ai;
            if (window.jQuery) window.jQuery('#pali, #pali_wrapper').addClass('d-none');
            // Owner: "Расширьте поиск (ссылка на быстрые настройки) or Did you mean:" — these ARE
            // the "did you mean" suggestions (DPD's own typo correction, dg-fastify.js), unlike
            // the sutta-guess note above; paired with a way to widen the search scope, since a
            // narrow scope is the other common reason nothing turned up. Reuses .dg-scope-change
            // (see #home-scope-summary further up this file) — same "open quick settings" link,
            // not a new pattern.
            showWordSuggestions(data.wordSuggestions, lang);
            showDataDebug(document.getElementById('ai-note-wrap'), data.debug, query, lang);
            return nudgeLangPill();
        }
    }

    // The suttas answer. Kept so a language or reading-set switch paints it again: the page's own
    // renderCurrentReport() knows only the exact search (0 hits) and hides #pali on both.
    let shownSuttas = null;
    // After the page's own handler of the same event (it hides #pali), whichever was registered first.
    function repaintSuttas(lang) {
        setTimeout(() => { if (shownSuttas) showSuttas(shownSuttas.data, shownSuttas.query, lang, shownSuttas.lang); });
    }
    document.addEventListener('dg:readingstackchange', () => {
        if (shownSuttas) repaintSuttas(window.siteLanguage === 'en' ? 'en' : 'ru');
    });

    // The page wires the table's Pi/Ru links (search/index.html wireResultLinks) only for an exact
    // search with hits; on this table their onclick (openRu/openDpr) found nothing loaded and did nothing.
    // Same scripts, same once-only cache as the page's loadPiEnRuScripts, so nothing loads twice.
    function loadLinkScripts() {
        const once = window.__dgLoadScriptOnce = window.__dgLoadScriptOnce || {};
        ['/assets/js/linksdpr.js', '/assets/js/openDpr.js', '/assets/js/linksru.js', '/assets/js/openRu.js']
            .reduce((chain, src) => chain.then(() => once[src] || (once[src] = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = src;
                script.onload = resolve;
                script.onerror = reject;
                document.head.appendChild(script);
            }))), Promise.resolve())
            .catch(() => {});
    }
    function showSuttas(data, query, lang, askedLang) {
        shownSuttas = { data, query, lang: askedLang || lang };
        // a server gloss is in the language the request was made in
        const words = shownSuttas.lang === lang ? data.wordSuggestions : data.wordSuggestions.map(w => ({ word: w.word }));
        window.dgSetState('results');
        // the page's language, as the quotes come in it: 'en' here gave a Russian page English titles
        window.DgSearchRender.buildDataTable('#pali', data.suttas, query, lang, true,
            { keepOrder: !!(data.debug && data.debug.provider === 'semantic') });
        if (window.jQuery) window.jQuery('#pali, #pali_wrapper').removeClass('d-none');
        const noteEl = document.getElementById('ai-note');
        if (noteEl) {
            noteEl.textContent = lang === 'ru'
                ? 'Точных совпадений нет — предположения по смыслу, сверяйте найденное по самим суттам.'
                : 'No exact matches — guesses by meaning, check what you find against the suttas themselves.';
            noteEl.classList.remove('d-none');
        }
        // «не найдено» by the query, then a table of results: the note above already says no exact match (Cakkhu 2026-11-17)
        // and the header's own «не найдено» may come after this (it waits for the language file): it checks dgRankedQuery
        window.dgRankedQuery = query;
        document.querySelectorAll('.rh-notfound').forEach(el => { el.hidden = true; });
        // Owner: "не показывает raw запрос. в футере" — a real sutta table has its own real
        // footer row (Main/History/Export/Read/...), the natural home for a debug link once
        // there's an actual table on screen; #ai-note-wrap (right under the header) is only
        // the fallback for the other three AI outcomes, which have no such footer of their own.
        showDataDebug(document.querySelector('.dt-buttons') || document.getElementById('ai-note-wrap'), data.debug, query, lang);
        loadLinkScripts();

        // Suttas branch: the corpus-checked Pali candidates go above the table as chips.
        if (words.length) {
            const noteEl = document.getElementById('ai-note');
            if (noteEl) noteEl.textContent += lang === 'ru' ? ' Палийские слова по запросу:' : ' Pali words for this query:';
            showWordSuggestions(words, lang, true);
        } else {
            const wordsEl = document.getElementById('ai-words');
            if (wordsEl) wordsEl.classList.add('d-none');
        }
        // home-bundle.js's Pāli/translation pill repaints off body's class-change (fired by
        // dgSetState above, BEFORE #pali/#ai-words had their real content) — nudge it again now
        // that they do, or it stays hidden (dgRenderLangPill only shows it in 'results' state when
        // one of them has content, see its own comment).
        if (window.dgRenderLangPill) window.dgRenderLangPill();
    }

    // Manual "ИИ-режим" toolbar button (search/index.html, #dg-toolbar-buttons) — re-runs the
    // CURRENT query through AI search on demand, regardless of whether exact search already
    // found something. One-shot only; the persistent zero/always/off modes from
    // docs/AI_MODE_DESIGN.md aren't built yet.
    document.addEventListener('click', function (e) {
        const btn = e.target.closest('#btn-ai-mode');
        if (!btn) return;
        const input = document.getElementById('paliauto');
        const query = input ? input.value.trim() : '';
        if (query) dgRunAiSearch(query);
    });

    // "Расширить поиск" in the did-you-mean note above — same "open quick settings" trigger as
    // #home-scope-summary's own .dg-scope-change button (search/index.html), just reused here.
    document.addEventListener('click', function (e) {
        if (!e.target.closest('.ai-expand-scope')) return;
        const qsBtn = document.getElementById('dg-quick-btn');
        if (qsBtn) qsBtn.click();
    });

    // The dictionary icon next to the word — same word-lookup pipeline every [lang="pi"] word on the site
    // already uses (paliLookup.js, lazy-loaded on first use by settings.js's
    // window.dg_loadDictionaryScripts). Calling handleWordLookup directly instead of just tagging
    // the button lang="pi" and letting the site's generic delegated handler pick it up: that
    // generic path extracts the word from the CLICKED TEXT itself (caret-position hit-testing,
    // paliLookup.js getClickedWordWithHTML) — fragile here since the button also renders a gloss
    // inside it (<em>...), not just the bare word.
    document.addEventListener('click', function (e) {
        const btn = e.target.closest('.aiword-dict');
        if (!btn) return;
        const word = btn.dataset.aiDictWord;
        if (!word) return;
        if (window.handleWordLookup) {
            window.handleWordLookup(word, e);
        } else if (window.dg_loadDictionaryScripts) {
            window.dg_loadDictionaryScripts().then(slow => {
                if (slow) window.dg_toggleNativeLoader(false); // as above: the caller hides it
                if (window.handleWordLookup) window.handleWordLookup(word, e);
            }).catch(() => {}); // settings.js already took its toast down
        }
    });

    // Owner: "не должен продолжать показывать подсказки если это уже новый и тем более успешный
    // поиск" — a real, successful exact search (search/index.html's initSearchApp) never calls
    // dgRunAiSearch again, so a PREVIOUS query's leftover "did you mean" note/chips/debug panel
    // (all just textContent/innerHTML written in place, never cleared on their own) kept sitting
    // above a totally unrelated, genuinely matched results table. Called from there whenever a
    // fresh search actually finds something, so stale AI-search leftovers never survive a real hit.
    function clearAiExtras() {
        cancelAiRun();
        const noteEl = document.getElementById('ai-note');
        if (noteEl) { noteEl.classList.add('d-none'); noteEl.textContent = ''; }
        const wordsEl = document.getElementById('ai-words');
        if (wordsEl) { wordsEl.classList.add('d-none'); wordsEl.innerHTML = ''; wordsEl.dataset.glossGen = ''; }
        shownWords = null;
        shownSuttas = null;
        // a later search of the same words with no AI answer must still say «не найдено» (index.html renderResultHeader)
        window.dgRankedQuery = null;
        document.querySelectorAll('.ai-debug-wrap').forEach(el => el.remove());
    }

    // Called straight from search/index.html when plain /search already carried suggestions in its
    // own answer (metadata.suggestions) — no AI request is made in that case.
    window.dgShowWordChips = function (words) {
        showWordSuggestions(words, (window.siteLanguage === 'en') ? 'en' : 'ru'); // same default as dgRunAiSearch above
        nudgeLangPill();
    };
    window.dgRunAiSearch = dgRunAiSearch;
    window.dgClearAiSearch = clearAiExtras;
})();
