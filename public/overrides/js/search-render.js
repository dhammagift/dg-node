// Переиспользуемый рендер результатов поиска (по суттам и по словам).
// Не зависит от конкретной HTML-страницы — только от того, что jQuery/DataTables
// уже загружены и переданы контейнеры (id/селекторы двух СТАБИЛЬНЫХ <table>-элементов,
// см. ниже). Так задумано, чтобы будущий SPA-этап мог подключить этот же файл без переделки.
//
// TODO.md поиск п.5 (фазированная загрузка) добавил третий источник перерисовки — догрузку
// цитат — на каждый /search/enrich-ответ таблица раньше пересобиралась ЦЕЛИКОМ (destroy +
// новый <table>-узел). Для страницы из десятков строк это заметно тормозило (клиентская часть
// того самого "1-2 минуты слишком долго"), а частые переинициализации одного и того же
// table-id путали внутренний реестр DataTables и портили sort order (симптом — order()
// внезапно возвращал лишний столбец сортировки, не заданный ни в одном из вызовов).
//
// Фикс — ровно то, что предлагал пользователь: ДВЕ отдельные, стабильные таблицы (по-суттная
// и по-словная), каждая инициализируется ОДИН РАЗ и живёт до конца сессии страницы. Переключение
// между отчётами — просто show/hide, без destroy. Догрузка данных (фаза 1 → /search/enrich →
// фоновый /search) — обновление данных УЖЕ инициализированной таблицы через
// .clear().rows.add(data).draw(false) — сохраняет текущую страницу/сортировку/фильтр
// автоматически, без единой строчки ручной консервации state.
window.DgSearchRender = (function () {
    // a result row rises once (home.css dg-rise): every draw re-attaches the rows (quotes landing, sort, read marks),
    // and a re-attached row would rise again. A row whose rise has begun is marked in the draw's own task, before
    // the browser restarts its animation; a row drawn while still waiting (hidden screen, delay) rises as planned
    var risenRows = new WeakSet();
    document.addEventListener('animationstart', function (e) {
        if (e.animationName === 'dg-rise' && e.target.tagName === 'TR') risenRows.add(e.target);
    });
    $(document).on('draw.dt', function (e) {
        $(e.target).children('tbody').children('tr').each(function () { if (risenRows.has(this)) this.classList.add('dg-shown'); });
    });

    // Строки интерфейса тянем из window.DHAMMA_I18N.config (см. public/overrides/js/dhamma-i18n.js
    // + configs/search/lang_{ru,en}.json) — этот файл не завязан на конкретную HTML-страницу, поэтому читает
    // конфиг через глобал (как уже сделано для window.siteLanguage/window.findFdgTextUrl), а не
    // получает строки параметром. Если конфиг ещё не загрузился (или страница вообще не подключила
    // dhamma-i18n.js) — используется fallback, тот же текст, что был жёстко закодирован раньше.
    function t(path, fallback) {
        var cfg = window.DHAMMA_I18N && window.DHAMMA_I18N.config;
        if (!cfg) return fallback;
        var value = path.split('.').reduce(function (v, k) { return (v == null) ? undefined : v[k]; }, cfg);
        return value === undefined ? fallback : value;
    }

    // Таблицы теперь стабильны (инициализируются один раз), но КЛЮЧЕВОЕ СЛОВО поиска между
    // разными вызовами buildDataTable/buildWordDataTable МЕНЯЕТСЯ (переключение отчётов не
    // меняет ключевое слово, а вот повторный поиск через hero-форму — меняет, без перезагрузки
    // страницы). Раньше highlightWord захватывался в замыкание render()-колбэков при каждой
    // пересборке таблицы — теперь таблица не пересобирается, так что render()-колбэки должны
    // читать АКТУАЛЬНОЕ значение из общего изменяемого объекта на каждый вызов (DataTables и
    // так зовёт render() заново на каждой перерисовке — достаточно просто не кэшировать его).
    // langsFromUrl — пришли ли языки из ?langs= в адресе (тогда они распространяются и на ссылки
    // в ридер), или это сохранённая настройка "Языки для поиска" (тогда они только про показ
    // результатов, см. buildSuttaUrl).
    var activeState = { highlightWord: '', scope: '', requestedLangs: [], langsFromUrl: false };
    // which search the sutta table last showed (readMarksKey: word + scope): an enrich batch redraws the same search,
    // a new word from the field reuses the table for another one (Gemini review 2026-12-11)
    var lastSearchKey = null;

    var suttaTableApi = null;
    var wordTableApi = null;

    // The variants off (the eye in the results, body.dg-novar; owner 2026-11-07, Trello YjPfhcp0): a text found only in its
    // variant lines, and a word met only there, are not in the tables. redraw() applies a switch, no new search.
    // The results' eye (search/index.html #toggle-variants-results): the same localStorage.variantVisibility as the
    // reader's eye (megareader.js setupVariantVisibility, not loaded on this page); no new search, a redraw.
    $(document).on('click', '#toggle-variants-results', function (e) {
        e.preventDefault();
        var next = (localStorage.getItem('variantVisibility') || 'hidden') === 'hidden' ? 'visible' : 'hidden';
        try { localStorage.setItem('variantVisibility', next); } catch (err) { /* private mode: this page only */ }
        document.body.classList.toggle('dg-novar', next === 'hidden');
        $('#toggle-variants-results img, #toggle-variants img').attr('src', next === 'hidden' ? '/assets/svg/eye-slash.svg' : '/assets/svg/eye.svg');
        $('#sutta .variant').toggleClass('hidden-variant', next === 'hidden');
        if (suttaTableApi) suttaTableApi.rows().invalidate('data'); // the Count column depends on the eye
        redraw();
        if (typeof window.dgRenderResultHeader === 'function') window.dgRenderResultHeader();
        if (typeof showBubbleNotification === 'function') showBubbleNotification(window.dgUiRu && window.dgUiRu() ? (next === 'hidden' ? 'Варианты выключены' : 'Варианты включены') : (next === 'hidden' ? 'Variants Off' : 'Variants On'));
    });

    var varFilterOn = false;
    function ensureVariantFilter() {
        if (varFilterOn || !($.fn && $.fn.dataTable)) return;
        varFilterOn = true;
        $.fn.dataTable.ext.search.push(variantFilter);
    }
    // The tables are told apart by their element, not by suttaTableApi/wordTableApi: those are set only after DataTable()
    // returns, and its first draw ran without the filter - a text found only in its variants stayed listed, without its
    // word, until the next redraw (owner 2026-11-08, dukkhindriy: an7.47).
    function variantFilter(settings, data, idx, row) {
        if (!document.body.classList.contains('dg-novar') || !row) return true;
        if (settings.nTable.id === 'pali') {
            return !(row.variant_segs && row.segments && row.variant_segs >= row.segments.length);
        }
        if (settings.nTable.id === 'pali-words') return !row.variant;
        return true;
    }

    // A quote whose word is in the variant reading alone: with the variants off the row showed the line without the word
    // (satipaṭṭhān, an3.156-162: "Acelakavaggo chaṭṭho"), while its Count left that match out (2026-12-25).
    function variantOnly(seg) {
        var word = activeState.highlightWord;
        return textHasMatch(seg.variant, word) && !textHasMatch(seg.root_text, word) &&
            !Object.keys(seg.translations || {}).some(function (k) { return textHasMatch(seg.translations[k], word); });
    }

    // Порядок переводчиков одного языка в цитате (TODO.md поиск, баг 3: приоритетный "o"
    // должен идти ближе к Пали, даже если совпадение реально нашлось у другого переводчика —
    // тот тоже показывается, просто дальше). Тот же источник истины, что и на сервере
    // (reader/translator-priority.json, filterPreferredTranslators в dg-light.js) — не
    // дублируем список руками, просто читаем тот же файл (маленький, статичный, успевает
    // догрузиться параллельно с самим поиском задолго до первого рендера строки).
    var translatorPriority = {};
    fetch('/reader/translator-priority.json')
        .then(function (r) { return r.ok ? r.json() : {}; })
        .then(function (json) { translatorPriority = json || {}; })
        .catch(function () {});

    // The reading set of the Translations window (megareader.js dgReadingStack) — one for the whole
    // site, reader and results alike. Empty when nothing is saved.
    function readingStack() {
        // ignoreTrial: results use the saved set, like multi — never a one-off "Читать" trial.
        try { return (window.getReadingStack && window.getReadingStack({ ignoreTrial: true })) || []; } catch (_) { return []; }
    }
    // Every translator present in the current results — what the Translations window offers here.
    function availableTranslators() {
        var keys = [];
        (activeState.data || []).forEach(function (row) {
            (row.segments || []).forEach(function (seg) {
                Object.keys(seg.translations || {}).forEach(function (k) { if (keys.indexOf(k) === -1) keys.push(k); });
            });
        });
        return keys;
    }

    // Quote cell markup depends on the row plus this handful of settings. DataTables asks for the
    // cell once per data type (filter/sort/display) and again on every invalidate(), and the markup
    // costs a few ms per row, so it is kept on the row and rebuilt only when this signature (or the
    // row's segments) changes. Computed once per task: a whole table pass shares one localStorage read.
    var quoteSigCache = null;
    function quoteSignature() {
        if (quoteSigCache === null) {
            quoteSigCache = [
                activeState.highlightWord, (activeState.requestedLangs || []).join(','), activeState.langsFromUrl,
                window.siteLanguage, localStorage.getItem('removePunct'), readingStack().join(','),
                Object.keys(translatorPriority).length
            ].join('|');
            setTimeout(function () { quoteSigCache = null; }, 0);
        }
        return quoteSigCache;
    }

    function translatorRank(lang, transKey) {
        var order = translatorPriority[lang];
        if (!order) return -1;
        var idx = order.indexOf(transKey);
        return idx === -1 ? order.length : idx;
    }

    // Кнопка "Saṁvaṭṭo / Vivaṭṭo" (развернуть/свернуть все строки) общая для обоих отчётов,
    // должна действовать на ТЕКУЩУЮ видимую таблицу — перепривязывается на каждый build*-вызов
    // (дёшево, идемпотентно через .off().on()), так что всегда указывает на таблицу, которую
    // только что построили/обновили (= ту, что сейчас видна пользователю).
    function bindExpandCollapseButtons($table) {
        // dt-hasChild/dtr-expanded — реальные классы DataTables 2.x Responsive; .parent — от
        // старой (1.x) версии, никогда не проставляется здесь, поэтому "Свернуть все" раньше
        // молча не находил ни одной строки (tr.parent всегда пусто).
        //
        // #btn-show-all-children — единственная физическая кнопка в разметке (никакого
        // #btn-hide-all-children в HTML нет, второй обработчик ниже был мёртвым кодом). Раньше
        // клик ВСЕГДА разворачивал (":not(.dtr-expanded)") — сработав один раз, все строки уже
        // .dtr-expanded, и повторный клик/Shift+Space (langswitch.js — тот же .click() по этому
        // же id) просто не находил, что разворачивать, и выглядел одноразовым.
        //
        // Замкнутый по closure $table (аргумент этой функции) оказался НЕНАДЁЖНЫМ источником:
        // после первого клика он расходится с тем, что реально видно на экране (проверено
        // напрямую — $table.find(...) возвращал не то же самое, что видно в живом DOM) — то ли
        // DataTables Responsive где-то внутри пересобирает узлы без замены самой переменной, то
        // ли одна из веток build*/enrich путей передаёт сюда более раннюю ссылку. Вместо
        // выяснения, которая из веток виновата — не полагаемся на closure вообще, каждый клик
        // заново берёт ЖИВУЮ, реально видимую таблицу (#pali или #pali-words, ровно одна видна
        // за раз — см. renderCurrentReport в search/index.html, d-none переключается на обе сразу).
        //
        // ВТОРОЙ, отдельный баг в том же месте: "tr:not(.dtr-expanded)" матчит не только
        // ЕЩЁ НЕ развёрнутые родительские строки, но и САМИ child-строки (<tr class="child">) —
        // у них класса dtr-expanded в принципе не бывает, так что они ВСЕГДА проходили под
        // ":not", и набор получался непустым, даже когда все родительские строки уже
        // развёрнуты — это и было истинной причиной "работает только один раз": код решал, что
        // есть что разворачивать, даже когда разворачивать было нечего, и просто кликал по
        // бесполезным child-ячейкам.
        //
        // Скоуп нужен именно по "есть ли у строки control-ячейка" (td.dtr-control — она
        // проставляется Responsive сразу при отрисовке для ЛЮБОЙ потенциально разворачиваемой
        // строки), а НЕ по dt-hasChild — этот класс DataTables добавляет только ПОСЛЕ первого
        // реального клика по строке (лениво), так что до самого первого взаимодействия за всю
        // сессию ни одна строка его не имеет вообще — фильтр по dt-hasChild на нетронутой
        // странице находил бы 0 разворачиваемых строк и молчал бы уже на первом клике.
        function visibleTable() {
            var $pali = $('#pali');
            return ($pali.length && !$pali.hasClass('d-none')) ? $pali : $('#pali-words');
        }
        $('#btn-show-all-children').off('click').on('click', function () {
            var $expandable = visibleTable().find('tbody tr').has('td.dtr-control');
            var $collapsed = $expandable.not('.dtr-expanded');
            // Native .click(), NOT jQuery .trigger('click'): trigger runs the jQuery handlers
            // (DataTables expands the row) and THEN dispatches a real click on top — which the
            // fold interceptor below (document capture listener on td.dtr-control) now sees on
            // an already-expanded row and folds it straight back. Owner: "разворачивает и
            // сразу сворачивается". One real click = one toggle.
            var $targets = $collapsed.length ? $collapsed : $expandable.filter('.dtr-expanded');
            $targets.find('td:first-child').each(function () { this.click(); });
        });
    }

    // Заголовки колонок читаются через t() (не из статического <thead>, где лежат {{table.X}}
    // токены движка dhamma-i18n.js) по двум причинам: (1) таблица теперь инициализируется ОДИН
    // раз и DataTables запоминает заголовки только при этом первом вызове — если к тому моменту
    // асинхронный фетч lang_{lang}.json ещё не отработал и не подставил токены в DOM, заголовки
    // навсегда остались бы буквальным текстом "{{table.suttaCol}}"; (2) при живой смене языка
    // таблица тоже не пересобирается — без явного обновления здесь заголовки просто не
    // переведутся. applyHeaderTitles вызывается и при первой инициализации, и при каждом
    // обновлении данных, так что всегда отражает текущий язык независимо от гонки с i18n.
    function applyHeaderTitles(tableApi, titles) {
        titles.forEach(function (title, idx) {
            // only the title's own span: the sort arrows (and their button for the keyboard) stand beside it in the
            // same cell, and .text() on the cell wiped them on every second render
            var $th = $(tableApi.column(idx).header()), $title = $th.find('.dt-column-title');
            ($title.length ? $title : $th).text(title);
        });
    }

    // The columns Visibility leaves on, the same test TXT and MD use (dt.column().visible()). Not ':visible' - that also
    // drops what Responsive folded away on a narrow screen (Quote) - and not $(node).closest('table'): a hidden column's
    // header is out of the page, so every column passed and Copy/CSV/Excel/PDF exported hidden ones (owner 2026-11-08).
    function visibleColumnsOf(dt) { return function (idx) { return dt.column(idx).visible(); }; }
    // ...and inside a cell only what is on the screen: a language switched off (Pāḷi only, a hidden translation), the
    // variant lines with the variants off - the quote was exported whole (owner 2026-11-09: «я просто хочу скопировать
    // пали текст»). The cell's HTML is laid out once in an off-screen box inside #search-pane, so the page's own rules
    // decide, and every element they hide is dropped.
    // Hidden is decided once per kind of element (tag, classes, lang) with a bare copy in an off-screen box inside
    // #search-pane, so the page's own rules decide, and remembered for the export under way: per element it took 10.7 s
    // on 1326 rows, against 0.3 s for the whole export before.
    var exportProbe = null, hiddenKinds = null, hiddenKindsAt = 0;
    function hiddenKind(el) {
        var now = Date.now();
        if (!hiddenKinds || now - hiddenKindsAt > 1000) hiddenKinds = new Map();
        hiddenKindsAt = now;
        var lang = el.getAttribute('lang') || '', key = el.tagName + '|' + el.className + '|' + lang;
        var v = hiddenKinds.get(key);
        if (v === undefined) {
            if (!exportProbe || !exportProbe.isConnected) {
                exportProbe = document.createElement('div');
                exportProbe.setAttribute('aria-hidden', 'true');
                exportProbe.style.cssText = 'position:absolute;left:-99999px;top:0;width:800px;visibility:hidden';
                (document.getElementById('search-pane') || document.body).appendChild(exportProbe);
            }
            var c = document.createElement(el.tagName);
            c.className = el.className;
            if (lang) c.setAttribute('lang', lang);
            exportProbe.appendChild(c);
            v = getComputedStyle(c).display === 'none';
            exportProbe.removeChild(c);
            hiddenKinds.set(key, v);
        }
        return v;
    }
    function shownFragment(html) {
        var tpl = document.createElement('template');
        tpl.innerHTML = html;
        Array.prototype.slice.call(tpl.content.querySelectorAll('*')).forEach(function (el) {
            if (el.isConnected === false && !tpl.content.contains(el)) return;   // already gone with a hidden parent
            if (hiddenKind(el)) el.remove();
        });
        return tpl.content;
    }
    function shownHtml(html) {
        if (typeof html !== 'string' || html.indexOf('<') === -1) return html;
        var d = document.createElement('div');
        d.appendChild(shownFragment(html));
        return d.innerHTML;
    }
    // The text of what is shown (DataTables' own tag stripping is skipped once a format is given), one line of the text per
    // line - the Pāḷi line, its translation, the next segment (owner 2026-11-09: «разрывы строк копировать и сохранять…
    // для человека это довольно тяжелые данные» as one run-on line). TXT and Copy keep the breaks, CSV/Excel hold them
    // inside the cell, MD writes <br>.
    function shownText(html) {
        if (typeof html !== 'string' || html.indexOf('<') === -1) return html;
        var f = shownFragment(html);
        Array.prototype.slice.call(f.querySelectorAll('br')).forEach(function (b) { b.replaceWith('\n'); });
        Array.prototype.slice.call(f.querySelectorAll('.quote, .quote-segment, p, div, li')).forEach(function (e) { e.append('\n'); });
        return f.textContent.replace(/[^\S\n]+/g, ' ').replace(/ *\n[\s]*/g, '\n').trim();
    }
    var shownFormat = { body: function (data) { return shownText(data); } };
    function withVisibleColumns(base) {
        return function (e, dt, node, config, cb) {
            config.exportOptions = $.extend({}, config.exportOptions, { columns: visibleColumnsOf(dt), format: shownFormat, stripNewlines: false });
            return $.fn.dataTable.ext.buttons[base].action.call(this, e, dt, node, config, cb);
        };
    }
    // Кнопки одинаковые для обоих отчётов (Export/PDF работают по видимым колонкам,
    // не зависят от того, сколько их и что в них — работают одинаково для обоих режимов).
    function buildButtons() {
        return [
            {
                text: t('buttons.main', 'Main'),
                className: 'btn btn-link',
                action: function () {
                    window.location.href = "/";
                }
            },
            {
                text: t('buttons.history', 'History'),
                className: 'btn btn-link',
                action: function () {
                    window.location.href = '/4as';
                }
            },
            {
                extend: 'collection',
                text: t('buttons.export', 'Export'),
                className: 'btn btn-link',
                buttons: [
                    {
                        extend: 'copyHtml5',
                        action: withVisibleColumns('copyHtml5'),
                        exportOptions: {
                            modifier: { search: 'applied' }
                        }
                    },
                    {
                        extend: 'excelHtml5',
                        // JSZip comes at the first click (the site's page; the apps' bundle has it already): DataTables
                        // would hide the button without it
                        available: function () { return window.FileReader !== undefined; },
                        action: function (e, dt, node, config, cb) {
                            var self = this, run = function () { withVisibleColumns('excelHtml5').call(self, e, dt, node, config, cb); };
                            if (window.JSZip) return run();
                            var label = node.text(), s = document.createElement('script');
                            node.text(t('buttons.loading', 'Loading...'));
                            s.src = '/assets/js/dg-jszip.js';
                            s.onload = function () { node.text(label); run(); };
                            // offline or a failed file: the button is free again, the next click retries
                            s.onerror = function () { s.remove(); node.text(label); if (typeof cb === 'function') cb(); };
                            document.head.appendChild(s);
                        },
                        exportOptions: {
                            modifier: { search: 'applied' }
                        }
                    },
                    {
                        extend: 'csvHtml5',
                        action: withVisibleColumns('csvHtml5'),
                        exportOptions: {
                            modifier: { search: 'applied' }
                        }
                    },
                    {
                        text: t('buttons.exportTxt', 'TXT'),
                        action: function (e, dt, node, config) {
                            var data = dt.buttons.exportData({
                                columns: function (idx) {
                                    return dt.column(idx).visible();
                                },
                                modifier: { search: 'applied' },
                                format: shownFormat
                            });

                            var textContent = [];
                            textContent.push(data.header.join('\t'));

                            data.body.forEach(function (row) {
                                var cleanRow = row.map(function (cell) {
                                    return cell;   // a quote's lines stay lines (shownText)
                                });
                                textContent.push(cleanRow.join('\t'));
                            });

                            var filename = document.title !== '' ? document.title : 'Export';
                            filename = filename.replace(/[^a-zA-Z0-9_¡-￿\.,\-_ !\(\)]/g, "");

                            var blob = new Blob([textContent.join('\n')], { type: 'text/plain;charset=utf-8' });
                            var url = URL.createObjectURL(blob);

                            var a = document.createElement('a');
                            a.href = url;
                            a.download = filename + '.txt';
                            document.body.appendChild(a);
                            a.click();
                            document.body.removeChild(a);
                            URL.revokeObjectURL(url);
                        }
                    },
                    {
                        // Markdown: the same visible columns as TXT, but a GFM pipe table so the
                        // export pastes straight into notes/docs/issues. exportData already strips
                        // the cell HTML to text; here we only escape "|" and flatten newlines
                        // (a literal newline would break the row), same cleanup idea as TXT above.
                        text: t('buttons.exportMd', 'MD'),
                        action: function (e, dt, node, config) {
                            var data = dt.buttons.exportData({
                                columns: function (idx) {
                                    return dt.column(idx).visible();
                                },
                                modifier: { search: 'applied' },
                                format: shownFormat
                            });

                            var mdCell = function (cell) {
                                return String(cell == null ? '' : cell)
                                    .replace(/\|/g, '\\|')
                                    .replace(/\r?\n|\r/g, '<br>')   // a table row is one line: the quote's lines as <br>
                                    .trim();
                            };

                            var lines = [];
                            var header = data.header.map(mdCell);
                            lines.push('| ' + header.join(' | ') + ' |');
                            lines.push('| ' + header.map(function () { return '---'; }).join(' | ') + ' |');
                            data.body.forEach(function (row) {
                                lines.push('| ' + row.map(mdCell).join(' | ') + ' |');
                            });

                            var filename = document.title !== '' ? document.title : 'Export';
                            filename = filename.replace(/[^a-zA-Z0-9_¡-￿\.,\-_ !\(\)]/g, "");

                            var blob = new Blob([lines.join('\n') + '\n'], { type: 'text/markdown;charset=utf-8' });
                            var url = URL.createObjectURL(blob);

                            var a = document.createElement('a');
                            a.href = url;
                            a.download = filename + '.md';
                            document.body.appendChild(a);
                            a.click();
                            document.body.removeChild(a);
                            URL.revokeObjectURL(url);
                        }
                    },
                    {
                        text: t('buttons.exportPdf', 'PDF'),
                        title: '*',
                        filename: '*',
                        exportOptions: {
                            modifier: { search: 'applied' },
                            format: {
                                body: function (data, row, column, node) {
                                    if (data === null || data === undefined) return '';

                                    var text = String(shownHtml(data));
                                    var temp = document.createElement('div');
                                    temp.innerHTML = text;

                                    var links = temp.querySelectorAll('a');
                                    links.forEach(function (a) {
                                        var url = a.href;
                                        var linkText = a.textContent || a.innerText;
                                        var placeholder = document.createTextNode('LINK_START|' + url + '|' + linkText + '|LINK_END');
                                        a.parentNode.replaceChild(placeholder, a);
                                    });

                                    var strongs = temp.querySelectorAll('strong');
                                    strongs.forEach(function (s) {
                                        var placeholder = document.createTextNode('BOLD_START|' + (s.textContent || s.innerText) + '|BOLD_END');
                                        s.parentNode.replaceChild(placeholder, s);
                                    });

                                    var brs = temp.querySelectorAll('br');
                                    brs.forEach(function (br) {
                                        br.parentNode.replaceChild(document.createTextNode('\n'), br);
                                    });
                                    var ps = temp.querySelectorAll('p');
                                    ps.forEach(function (p) {
                                        p.insertAdjacentText('beforeend', '\n');
                                    });

                                    return (temp.textContent || temp.innerText || '').trim();
                                }
                            }
                        },
                        customize: function (doc) {
                            doc.defaultStyle.font = 'NotoSans';
                            doc.pageOrientation = 'landscape';

                            var body = doc.content[1].table.body;
                            body.forEach(function (row) {
                                row.forEach(function (cell) {
                                    if (typeof cell.text === 'string') {
                                        var hasBold = cell.text.includes('BOLD_START|');
                                        var lines = cell.text.split('\n');
                                        var formattedCell = [];

                                        lines.forEach(function (line, lineIdx) {
                                            if (line === '') {
                                                if (lineIdx < lines.length - 1) formattedCell.push({ text: '\n' });
                                                return;
                                            }

                                            var parts = line.split(/(BOLD_START\|.*?\|BOLD_END|LINK_START\|.*?\|.*?\|LINK_END)/g);

                                            parts.forEach(function (part) {
                                                if (!part) return;

                                                if (part.startsWith('LINK_START|')) {
                                                    var match = part.split('|');
                                                    formattedCell.push({
                                                        text: match[2],
                                                        link: match[1],
                                                        color: '#0d6efd',
                                                        decoration: 'underline'
                                                    });
                                                } else if (part.startsWith('BOLD_START|')) {
                                                    var boldInner = part.slice('BOLD_START|'.length, part.length - '|BOLD_END'.length);
                                                    var innerParts = boldInner.split(/(LINK_START\|.*?\|.*?\|LINK_END)/g);
                                                    innerParts.forEach(function (innerPart) {
                                                        if (!innerPart) return;
                                                        if (innerPart.startsWith('LINK_START|')) {
                                                            var nestedMatch = innerPart.split('|');
                                                            formattedCell.push({
                                                                text: nestedMatch[2],
                                                                link: nestedMatch[1],
                                                                bold: true,
                                                                color: '#0d6efd',
                                                                decoration: 'underline'
                                                            });
                                                        } else {
                                                            formattedCell.push({
                                                                text: innerPart,
                                                                bold: true,
                                                                color: '#000000'
                                                            });
                                                        }
                                                    });
                                                } else {
                                                    var isDim = hasBold ? true : (lineIdx > 0);
                                                    formattedCell.push({
                                                        text: part,
                                                        color: isDim ? '#666666' : '#000000'
                                                    });
                                                }
                                            });

                                            if (lineIdx < lines.length - 1) {
                                                formattedCell.push({ text: '\n' });
                                            }
                                        });

                                        cell.text = formattedCell;
                                    }
                                });
                            });
                        },
                        action: function (e, dt, node, config, cb) {
                            var buttonContext = this;

                            var triggerPdfExport = function () {
                                pdfMake.fonts = {
                                    NotoSans: {
                                        normal: 'NotoSans-Regular.ttf',
                                        bold: 'NotoSans-Bold.ttf',
                                        italics: 'NotoSans-Italic.ttf',
                                        bolditalics: 'NotoSans-BoldItalic.ttf'
                                    }
                                };

                                // Forward DataTables' completion callback (5th arg): pdfHtml5.action
                                // calls it after the download and throws "cb is not a function" without
                                // it, which leaves the button stuck after the first export.
                                var pdfConfig = $.extend(true, {}, $.fn.dataTable.ext.buttons.pdfHtml5, config);
                                pdfConfig.exportOptions.columns = visibleColumnsOf(dt);
                                $.fn.dataTable.ext.buttons.pdfHtml5.action.call(buttonContext, e, dt, node, pdfConfig, cb);
                            };

                            // also when pdfmake loaded but vfs_fonts.js failed earlier (no pdfMake.vfs): load the fonts again
                            if (typeof pdfMake === 'undefined' || !pdfMake.vfs) {
                                var originalText = node.text();
                                node.text(t('buttons.loading', 'Loading...'));

                                var loadScript = function (url, callback) {
                                    var script = document.createElement('script');
                                    script.type = 'text/javascript';
                                    script.src = url;
                                    script.onload = callback;
                                    // offline or a failed file: the button gets its name back and is free again
                                    // (it stayed "Loading..." for good, Gemini review 2026-12-11); the next click retries
                                    script.onerror = function () { script.remove(); node.text(originalText); if (typeof cb === 'function') cb(); };
                                    document.head.appendChild(script);
                                };

                                var loadFonts = function () {
                                    loadScript('/assets/js/vfs_fonts.js', function () {
                                        node.text(originalText);
                                        triggerPdfExport();
                                    });
                                };
                                if (typeof pdfMake === 'undefined') loadScript('/assets/js/pdfmake.min.js', loadFonts);
                                else loadFonts();
                            } else {
                                triggerPdfExport();
                            }
                        }
                    }
                ]
            },
            {
                text: t('buttons.read', 'Read'),
                className: 'btn btn-link',
                action: function () {
                    window.location.href = "/toc";
                }
            },
            {
                text: t('buttons.makeList', 'Make List'),
                className: 'btn btn-link',
                action: function () {
                    window.location.href = '/assets/makelist.html';
                }
            },
            {
                text: t('buttons.listDiff', 'List Diff'),
                className: 'btn btn-link',
                action: function () {
                    window.location.href = '/assets/listdiff.html';
                }
            },
            {
                text: t('buttons.suttaDiff', 'Sutta Diff'),
                className: 'btn btn-link',
                action: function () {
                    window.location.href = '/assets/diff/';
                }
            },
            {
                extend: 'colvis',
                className: 'btn btn-link',
                text: t('buttons.visibility', 'Visibility'),
                // the read-marks column's header is only "✓": its menu item said nothing (Sadda 22.12)
                columnText: function (dt, idx, title) {
                    return title === '✓' ? '✓ ' + t('table.readColAria', 'Read') : title;
                }
            }
        ];
    }

    // Owner: the "N per page" choice reset to 10 on every reload. Remembered per browser
    // (localStorage), shared by both report tables — one preference, not one per table.
    // Only values from the menu are accepted back, so a stale/foreign value can't produce a
    // page size the selector has no option for.
    var PAGE_LENGTH_KEY = 'dgSearchPageLength';
    var PAGE_LENGTH_MENU = [10, 30, 50, 100, 1000];
    function savedPageLength() {
        var v = null;
        try { v = parseInt(localStorage.getItem(PAGE_LENGTH_KEY), 10); } catch (_) {}
        return PAGE_LENGTH_MENU.indexOf(v) !== -1 ? v : PAGE_LENGTH_MENU[0];
    }
    // length.dt fires on every user change of the selector (not on init), so this only ever
    // records deliberate choices. Namespaced so re-binding on a table rebuild doesn't stack.
    function rememberPageLength($table) {
        $table.off('length.dt.dgpl').on('length.dt.dgpl', function (e, settings, len) {
            if (PAGE_LENGTH_MENU.indexOf(len) === -1) return;
            try { localStorage.setItem(PAGE_LENGTH_KEY, String(len)); } catch (_) {}
        });
    }

    function commonOptions() {
        var desktopDom = '<"row"<"col-sm-12 col-md-4"l><"col-sm-12 col-md-5"p><"col-sm-12 col-md-3"f>>r<"dg-table-scroll"t><"row"<"col-sm-12 col-md-4"i><"col-sm-12 col-md-8"p>><""Q><"footerlike"B>';
        var mobileDom = '<"row"<"col-sm-6"l><"col-sm-6"f>><"row"<"col-sm-12"p>>r<"dg-table-scroll"t><"row"<"col-sm-12"i><"col-sm-12"p>><""Q><"footerlike"B>';
        // the table in a box of its own that scrolls sideways (dg-table-scroll, home.css): its columns never fold on a
        // phone (class="all" in search/index.html), the paging and the filter stay put (owner 2026-12-10)
        var tableDom = $(window).width() > 768 ? desktopDom : mobileDom;

        return {
            dom: tableDom,
            // A row's <tr> is built when its page is first shown, not all at once: dukkha drew 1010 rows to show 10,
            // over a second of a phone's main thread (PageSpeed TBT). Sorting, the Filter box and export read the data.
            deferRender: true,
            buttons: buildButtons(),
            // "Search:" -> "Фильтр:" — на этой странице DataTables-фильтр не должен путаться
            // с будущим SPA-поиском (hero-форма в search/index.html, пока скрыта).
            language: {
                search: t('datatables.search', 'Search:'),
                lengthMenu: t('datatables.lengthMenu', '_MENU_ per page'),
                info: t('datatables.info', 'Showing _START_ to _END_ of _TOTAL_ entries'),
                infoEmpty: t('datatables.infoEmpty', 'Showing 0 to 0 of 0 entries'),
                infoFiltered: t('datatables.infoFiltered', '(filtered from _MAX_ total entries)'),
                zeroRecords: t('datatables.zeroRecords', 'No matching records found'),
                // SearchBuilder's own strings (panel title, "Add Condition", the condition
                // names) — DataTables ships them English-only; the RU table showed "Custom Search
                // Builder" / "Does Not Contain" next to Russian column names. Whole nested block
                // straight from lang_{ru,en}.json (datatables.searchBuilder); undefined when the
                // config has none, which leaves DataTables' built-in English in place.
                searchBuilder: t('datatables.searchBuilder', undefined),
                // Компактные символы вместо слов — не переводятся (одинаковые для всех языков),
                // экономят место в тулбаре пагинации.
                paginate: {
                    first: '«',
                    previous: '‹',
                    next: '›',
                    last: '»'
                }
            },
            search: {
                caseInsensitive: true,
                diacritics: false,
                smart: true
            },
            paging: true,
            colReorder: true,
            orderMulti: true,
            pageLength: savedPageLength(),
            lengthMenu: PAGE_LENGTH_MENU,
            // Owner: only show pagination controls (first/prev/next/last) when there's actually
            // more than one page — a single-page result set (the common case, e.g. 4 texts) has
            // nothing for them to do, just visual noise. The "Showing X to Y of Z" info text
            // stays either way, that's not what was asked to hide. The "N per page" length
            // selector (.dt-length) is the same story — a page-size picker makes no sense when
            // there's no pagination to affect, so it hides alongside .dt-paging.
            drawCallback: function () {
                // DataTables 2.x class naming (.dt-paging, not the old 1.x .dataTables_paginate).
                var info = this.api().page.info();
                var pages = info.pages;
                var container = $(this.api().table().container());
                container.find('.dt-paging').toggle(pages > 1);
                // The length selector also stays when a REMEMBERED larger page size is what
                // collapsed the results onto one page — otherwise the only control that could
                // bring the size back down would be hidden precisely because it was raised.
                container.find('.dt-length').toggle(pages > 1 || info.length > PAGE_LENGTH_MENU[0]);
            },
            // Responsive's own dtr-title caches the column heading at init time and sometimes
            // hands back "undefined" instead of the real text — DataTables' own column.title is
            // correct at that moment (verified via settings().aoColumns), so this is a Responsive
            // cache bug, not bad data. The previous fix dropped every label, which threw out the
            // useful ones with it: only the quote column is self-explanatory, "Ссылки"/"Mr" and
            // the rest need their heading. Labels are therefore read from DataTables directly,
            // and skipped only for columns marked data-dtr-notitle in the markup.
            responsive: {
                details: {
                    renderer: function (api, rowIdx, columns) {
                        var data = columns.reduce(function (html, col) {
                            if (!col.hidden) return html;
                            var th = api.column(col.columnIndex).header();
                            var title = '';
                            if (!th || !th.hasAttribute('data-dtr-notitle')) {
                                // aoColumns[].sTitle, not api.column().title(): the public title()
                                // getter returns undefined in this DataTables build (checked live),
                                // and Responsive's own col.title is the stale cache this renderer
                                // exists to bypass. The <th> text is the last-resort fallback.
                                var settings = api.settings()[0];
                                var column = settings && settings.aoColumns && settings.aoColumns[col.columnIndex];
                                var text = (column && column.sTitle) || (th && th.textContent.trim()) || '';
                                if (text && text !== 'undefined') {
                                    title = '<span class="dtr-title">' + text + '</span> ';
                                }
                            }
                            return html + '<li data-dtr-index="' + col.columnIndex + '">' +
                                title + '<span class="dtr-data">' + col.data + '</span></li>';
                        }, '');
                        return data ? $('<ul data-dtr-index="' + rowIdx + '" class="dtr-details"/>').append(data) : false;
                    }
                }
            }
        };
    }

    // Every reader is the SPA reader with ?mode= (buildSuttaUrl); findFdgTextUrl is only asked about its /4nt exceptions.
    var SPA_MODE_FOR_READER = { mt: 'multi', ml: 'multi', d: 'devanagari', mem: 'memorize' };

    // "Pi En" pair of the Links column, both on 4nt. 4nt keeps the column set (which Pāḷi
    // editions / which translations) as a per-user preference inside the tool, not in the URL,
    // so both labels open the same page — Pi and En are kept as two labels because that is
    // how the column has always read; the tooltips say what each is for. A range file
    // (an1.21-30, dhp1-20) is anchored at its first text: 4nt's TOC anchors are per sutta.
    function build4ntLinks(suttaId) {
        if (typeof window.get4ntUrl !== 'function' || !suttaId) return '';
        var anchorId = /^[a-z]+\d+(?:\.\d+)?-\d+/.test(suttaId) ? suttaId.replace(/-.*$/, '') : suttaId;
        var localUrl;
        try { localUrl = window.get4ntUrl(anchorId); } catch (_) { localUrl = null; }
        if (!localUrl) return '';
        var onlineUrl = localUrl.replace(/^\/4nt/, 'https://s.dhamma.gift');
        function link(label, title) {
            return '<a class="mirror-link" target="_blank" rel="noopener" href="' + onlineUrl + '" data-local="' + localUrl + '" title="' + title + '">' + label + '</a>';
        }
        var ru = window.siteLanguage === 'ru';
        return link('Pi', ru ? 'Издания пали (тайское / BJT / CST) на 4nt' : 'Pāḷi editions (Thai / BJT / CST) at 4nt') + ' ' +
            link('En', ru ? 'Английские переводы на 4nt' : 'English translations at 4nt');
    }

    // Ссылка на сутту/сегмент — ведёт на чистый /{suttaId} route этого репозитория (ридер уже
    // умеет: подсветку по s=, переход к сегменту по :segment/#segment, язык по lang=). Легаси-путь
    // через window.findFdgTextUrl остаётся только для slug не про ридер (bv/ja/mil/vb* и т.п.,
    // exceptions внутри findFdgTextUrl — ведут на /4nt/?q=...).
    function buildSuttaUrl(suttaId, segmentId, highlightWord) {
        // For a merged range file (e.g. sutta_id "an1.21-30"), megareader.js keeps the FULL
        // segment id ("an1.21:3.1") as the DOM anchor instead of stripping it to the local part
        // ("3.1") — see the `anchor = segment` branch in its render loop, same condition here.
        // Bare "3.1" would collide across the sub-suttas merged into that one file, so
        // stripping it here (like the non-range case does) produced a URL whose segment never
        // matches any element id, silently breaking scroll+active-word for every range file.
        var isRangeSlug = /\d-\d/.test(suttaId); // an1.1-10, dhp1-20, pli-tv-bu-vb-as1-7 (megareader.js, same test)
        var segmentHash = segmentId
            ? (isRangeSlug ? segmentId : (segmentId.includes(':') ? segmentId.split(':')[1] : segmentId))
            : null;
        var slugForLegacy = segmentHash ? (suttaId + '#' + segmentHash) : suttaId;

        if (typeof window.findFdgTextUrl === 'function') {
            var legacyResult = window.findFdgTextUrl(slugForLegacy, highlightWord || '', '');
            if (legacyResult.indexOf('/4nt/?q=') === 0) return legacyResult;
        }

        var lang = (localStorage.dhammaLanguage || localStorage.siteLanguage || 'en') === 'ru' ? 'ru' : 'en';
        var url = '/' + suttaId + (segmentHash ? ':' + segmentHash : '');
        var params = [];
        // A link of ours into a matched line: the anchor belongs in the path, but the reader's
        // search field should read as a plain "id + word" search, not "id:segment + word"
        // (?hide=id — reader/megareader.js). Same marker is available for any hand-made link.
        if (segmentHash) params.push('hide=id');
        if (highlightWord) params.push('s=' + encodeURIComponent(highlightWord));
        params.push('lang=' + lang);
        if (SPA_MODE_FOR_READER[localStorage.defaultReader]) params.push('mode=' + SPA_MODE_FOR_READER[localStorage.defaultReader]);
        // langs= (набор/порядок языков ПЕРЕВОДА — не путать с lang=, языком интерфейса выше).
        // Это ссылка В РИДЕР, поэтому языки берутся читательские, а не те, которыми показана
        // выдача. Важно с тех пор, как requestedLangs заполняется и из настройки "Языки для
        // поиска": она про то, как показать РЕЗУЛЬТАТЫ, и тащить её в ридер неправильно —
        // человек может искать по немецкому, а читать по-русски. Явный ?langs= в адресе поиска
        // остаётся сильнее всего: там пользователь задал языки вручную для всего сразу.
        // Дальше: "языки для чтения" → "языки для поиска" (если отдельного значения для чтения
        // нет — включён переключатель "так же, как для чтения") → без параметра, дефолт ридера.
        var readerLangs = (activeState.langsFromUrl && activeState.requestedLangs.length)
            ? activeState.requestedLangs.join(',')
            : (localStorage.getItem('dhammaReaderLangs') || localStorage.getItem('dhammaSearchLangs') || '');
        if (readerLangs) {
            params.push('langs=' + encodeURIComponent(readerLangs));
        }
        return url + '?' + params.join('&');
    }

    // Highlighting has to fold exactly the way the search index folds, or a row comes back with
    // nothing bolded: the server's FTS index strips every diacritic (ā→a, ṁ→m, ñ→n, ṇ→n) and
    // maps ё→е, so a search for "kacchapa" legitimately matches "kacchapānaṁ". Only the matched
    // run is bolded, not the whole word — "kacchap" bolds <b>kacchap</b>ānaṁ.
    var HIGHLIGHT_METACHARS = /[.*+?^${}()|[\]\\]/;

    // Length-preserving on purpose: offsets found in the folded string address the very same
    // characters in the original, so the bold tags can be wrapped around the real text (with its
    // diacritics intact) rather than around the folded copy.
    var foldCharCache = {};
    function foldChar(ch) {
        var folded = foldCharCache[ch];
        if (folded === undefined) {
            var stripped = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
            folded = stripped.length === 1 ? stripped : ch.toLowerCase();
            if (folded.length !== 1) folded = ch;
            if (folded === 'ё') folded = 'е';
            foldCharCache[ch] = folded;
        }
        return folded;
    }

    function foldForHighlight(text) {
        return text.replace(/[A-Z\u0080-\uFFFF]/g, foldChar);
    }

    function escapeForRegExp(text) {
        return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function escapeHtml(text) {
        return String(text).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // True if a user regex has a quantified group that itself holds an unbounded quantifier - (x+)+, (x*)*,
    // (a+b)*, ((a+)b)+ - the classic catastrophic-backtracking shape. Escapes and [classes] are blanked first.
    // (Overlapping alternations like (a|a)* are not detected.)
    function hasNestedQuantifier(source) {
        var s = source.replace(/\\./g, '_').replace(/\[[^\]]*\]/g, '_');
        var stack = [];
        var unbounded = /^(?:[+*]|\{\d+,\d*\})/;
        for (var i = 0; i < s.length; i++) {
            var c = s.charAt(i);
            if (c === '(') stack.push(false);
            else if (c === ')') {
                var inner = stack.pop();
                var quantified = unbounded.test(s.slice(i + 1));
                if (inner && quantified) return true;
                if ((inner || quantified) && stack.length) stack[stack.length - 1] = true;
            } else if (stack.length && unbounded.test(s.slice(i))) {
                stack[stack.length - 1] = true;
            }
        }
        return false;
    }

    // A keyword with regex metacharacters is the power-user path — matched against the raw text,
    // exactly as the server matches it.
    // one compiled matcher per keyword, not one per segment (a wide search renders tens of thousands)
    var matcherFor = null, matcherCached = null;
    function highlightMatcher(highlightWord) {
        if (highlightWord !== matcherFor) { matcherFor = highlightWord; matcherCached = buildHighlightMatcher(highlightWord); }
        return matcherCached;
    }
    function buildHighlightMatcher(highlightWord) {
        // "a && b" / "a & b" (several words at any distance, dg-node#26): each word highlighted on its own
        var parts = String(highlightWord).split(/\s&&?\s/).map(function (p) { return p.trim(); }).filter(Boolean);
        // A pattern with nested quantifiers could hang the tab: highlight such a query as plain literal text instead.
        var isRegex = parts.some(function (p) { return HIGHLIGHT_METACHARS.test(p); }) &&
            !parts.some(function (p) { return HIGHLIGHT_METACHARS.test(p) && hasNestedQuantifier(p); });
        // Search ignores punctuation between the keyword's letters (core/search-core.js
        // punctTolerantPattern): "evaṁ bhikkhave" highlights "evaṁ, bhikkhave" too.
        var source = parts.map(function (p) {
            if (isRegex && HIGHLIGHT_METACHARS.test(p)) return p;
            // regex mode matches the raw text, so plain parts must stay unfolded there (kāya, not kaya)
            return Array.from(isRegex ? p : foldForHighlight(p)).map(escapeForRegExp).join('[,;:!"\'“”‘’«»]*');
        }).join('|');
        try {
            return { isRegex: isRegex, re: new RegExp(source, 'gi') };
        } catch (e) {
            return null;
        }
    }

    function highlightText(text, highlightWord) {
        if (!highlightWord || !text) return text;
        var matcher = highlightMatcher(highlightWord);
        if (!matcher) return text;
        var haystack = matcher.isRegex ? text : foldForHighlight(text);
        var out = '';
        var last = 0;
        var hit;
        matcher.re.lastIndex = 0;
        while ((hit = matcher.re.exec(haystack)) !== null) {
            if (hit[0].length === 0) { matcher.re.lastIndex++; continue; }
            out += text.slice(last, hit.index) +
                '<b class="match finder">' + text.slice(hit.index, hit.index + hit[0].length) + '</b>';
            last = hit.index + hit[0].length;
        }
        return last === 0 ? text : out + text.slice(last);
    }

    function textHasMatch(text, highlightWord) {
        if (!highlightWord || !text) return false;
        var matcher = highlightMatcher(highlightWord);
        if (!matcher) return false;
        matcher.re.lastIndex = 0; // shared /g regex: test() moves lastIndex
        return matcher.re.test(matcher.isRegex ? text : foldForHighlight(text));
    }

    // Отчёт с группировкой по суттам (текущий, основной вид). container — стабильный
    // <table id="pali">, инициализируется ОДИН раз; повторные вызовы (переключение отчётов,
    // догрузка цитат, новый поиск через hero-форму) просто обновляют данные на месте —
    // .draw(false) сохраняет текущую страницу/сортировку/фильтр автоматически, без ручной
    // консервации state.
    function suttaTableHeaderTitles() {
        return [
            t('table.suttaCol', 'Sutta'), t('table.readCol', '✓'), t('table.titleCol', 'Title'),
            t('table.wordsCol', 'Words'), t('table.countCol', 'Ct'), t('table.mrCol', 'Mr'),
            t('table.linksCol', 'Links'), t('table.typeCol', 'Type'), t('table.quoteCol', 'Quote')
        ];
    }

    /* Отметки "прочитано" — вторая колонка с чекбоксами. Состояние хранится ОТДЕЛЬНО ДЛЯ КАЖДОГО
       ПОИСКА (ключ = запрос + область), а не одним общим списком: одна и та же сутта может быть
       разобрана в одном поиске и не тронута в другом, а колонка нужна именно чтобы отслеживать
       проход по конкретной выдаче. Колонка по умолчанию скрыта и включается кнопкой на панели;
       если по этому поиску отметки уже есть, она показывается сама. */
    var READ_MARKS_PREFIX = 'dgReadMarks:';
    // Same glyph as the toolbar's #btn-read-marks (search/index.html) — one icon, two places,
    // owner: "сама кнопка должна её повторять". Circle-check, not the old square-check: matches
    // the reference prototype's row icon (docs/D-refresh.html, "Результаты").
    // Thin outline, not a solid/filled glyph — owner: "галочки такие [outline], а не чёрные такие
    // [solid] а не страшные" (the solid FA circle-check read as heavy/ugly). Same stroke style as
    // the bell (#subbtn, home.js) and the toolbar's own thin-line icons, not a filled FA shape.
    var READ_MARK_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.6 2.6L16 9.5"/></svg>';

    function readMarksKey() {
        var params = new URLSearchParams(window.location.search);
        // a clean search address (/kacchapa, as the page writes it) has no ?q=: the word is the path, else every such
        // search shared one key and its marks showed on all of them (Gemini review 2026-12-11)
        var path = window.location.pathname.replace(/^\/+/, '');
        try { path = decodeURIComponent(path); } catch (e) { /* malformed %-escape (/50%): keep the raw path */ }
        var q = params.get('q') || (path.indexOf('/') === -1 ? path : '') || '';
        var scope = params.get('scope') || 'default';
        return READ_MARKS_PREFIX + q.toLowerCase() + '|' + scope;
    }

    function loadReadMarks() {
        try {
            var raw = localStorage.getItem(readMarksKey());
            var arr = raw ? JSON.parse(raw) : [];
            return Array.isArray(arr) ? arr : [];
        } catch (e) { return []; }
    }

    // If a "daily reading" subscription (settings.js, subUpsert/subMarkRead — ТЗ «подписка на
    // поиск») exists for the CURRENT query, the checkbox is that subscription's progress, not a
    // second, disconnected tracker: read state comes from subscription.readIds (synced to the
    // cloud), and a check/uncheck writes through subMarkRead — the per-search dgReadMarks: key
    // below stays the fallback for a plain search nobody has subscribed to.
    function activeSub() {
        // activeState has no .query field (that was readMarksKey()'s own pre-existing dead
        // fallback, copied by mistake here first) — the real current keyword, once buildDataTable
        // has run, is activeState.highlightWord (set from the same `keyword` this page searched
        // for); ?q= is only ever present for the legacy /?q= URL shape, not these clean /kacchapa
        // ones dg-node actually uses.
        var q = ((activeState && activeState.highlightWord) || new URLSearchParams(window.location.search).get('q') || '').toLowerCase();
        if (!q || typeof window.subGetAll !== 'function') return null;
        return window.subGetAll().find(function (s) { return s.type === 'search' && !s.paused && (s.query || '').toLowerCase() === q; }) || null;
    }

    function isRead(suttaId) {
        var sub = activeSub();
        if (sub) return (sub.readIds || []).indexOf(suttaId) !== -1;
        return loadReadMarks().indexOf(suttaId) !== -1;
    }

    function setRead(suttaId, on) {
        var sub = activeSub();
        if (sub) { window.subMarkRead(sub.id, suttaId, on); return; }
        var marks = loadReadMarks();
        var i = marks.indexOf(suttaId);
        if (on && i === -1) marks.push(suttaId);
        else if (!on && i !== -1) marks.splice(i, 1);
        var key = readMarksKey();
        if (marks.length) localStorage.setItem(key, JSON.stringify(marks));
        else localStorage.removeItem(key);
    }

    window.DgReadMarks = { has: function () { return loadReadMarks().length > 0; } };

    // TODO.md поиск/старый баг 2: DataTables bakes language.search / language.lengthMenu into
    // static DOM at construction time (unlike info/paginate/zeroRecords, which it re-reads from
    // oLanguage on every draw()) — the .clear().rows.add().draw(false) fast path above can't
    // pick up a live UI-language change. destroy() + reinit is the one clean way to also refresh
    // those. This is NOT the same hazard as the old per-enrich-chunk full-rebuild bug (see file
    // header comment) — that corrupted DataTables' internal registry from doing this on EVERY
    // chunk response, many times per search; a language switch is a rare, deliberate one-off
    // action, and .destroy() (unlike silently re-calling .DataTable() on a live table) is the
    // officially documented safe teardown DataTables itself expects before reinitialising.
    function resetTablesForLanguageChange() {
        // The Filter+ button (search/index.html, one static node) lives INSIDE the table's
        // .dt-search wrapper once attachFilterPlusButton() moved it there — destroy() removes
        // that wrapper along with everything in it, so the button vanished from the DOM on
        // every language switch and the rebuilt table had nothing to re-attach (owner: icon
        // "lost when switching language"). Park it outside first; the rebuild moves it back.
        parkFilterPlusButton();
        if (suttaTableApi) { suttaTableApi.destroy(); suttaTableApi = null; }
        if (wordTableApi) { wordTableApi.destroy(); wordTableApi = null; }
        // the rebuilt table starts plain: a kept rankedSaved made setRanked() skip hiding Words/Ct on it (Gemini review)
        rankedSaved = null;
    }

    function parkFilterPlusButton() {
        var btn = document.getElementById('btn-filter-builder');
        if (!btn) return;
        btn.classList.add('d-none');
        document.body.appendChild(btn);
    }

    // Results ranked by meaning (opts.keepOrder) have no word matches: Words is empty and Ct is always 1, so both
    // columns go while they are on screen (on a phone they pushed the table past the screen's edge), and the
    // rank is the order. The table is one instance for both kinds of results, so this is switched on every
    // render, not only at init: after a plain search the ranked rows were sorted by id (mn38 4th, not 2nd).
    // Leaving brings back the plain search's order and whatever visibility the reader had for the two columns.
    var rankedSaved = null;   // {order, vis} of the plain results while ranked ones are shown
    function setRanked(api, ranked) {
        if (ranked === !!rankedSaved) return;
        if (ranked) {
            rankedSaved = { order: api.order(), vis: [api.column(3).visible(), api.column(4).visible()] };
            api.order([]);
            api.columns([3, 4]).visible(false, false);
        } else {
            api.order(rankedSaved.order.length ? rankedSaved.order : [[7, 'asc'], [0, 'asc']]);
            api.column(3).visible(rankedSaved.vis[0], false);
            api.column(4).visible(rankedSaved.vis[1], false);
            rankedSaved = null;
        }
        api.columns.adjust();
        if (api.responsive) api.responsive.recalc();
    }

    function buildDataTable(container, dataArray, highlightWord, requestedLangs, langsFromUrl, opts) {
        ensureVariantFilter();
        activeState.highlightWord = highlightWord;
        activeState.langsFromUrl = !!langsFromUrl;
        activeState.data = dataArray;   // availableTranslators() reads it
        // ?langs= — явный список языков, которые пользователь ПОПРОСИЛ увидеть (не только
        // ru/en-дефолт). Раз он попросил конкретный язык через langs=, показывать его
        // безусловно, а не только "если совпадение реально есть в нём" (см. alwaysShown ниже) —
        // иначе langs=de почти всегда выглядит как "немецкого нет", хотя перевод есть, просто
        // ключевое слово (обычно пали-термин) не встречается буквально в немецком тексте.
        activeState.requestedLangs = requestedLangs ? requestedLangs.split(',').map(function (s) { return s.trim(); }).filter(Boolean) : [];

        if (suttaTableApi) {
            // Разворачивание ещё не догруженной (/search/enrich) строки, а потом её сворачивание
            // само по себе, как только цитата подъедет — известная особенность DataTables
            // Responsive: .clear()+.rows.add() каждый раз пересоздаёт DOM child-строк, а
            // раскрытое/свёрнутое состояние живёт именно на этих узлах, не на данных. Запоминаем
            // раскрытые sutta_id ДО пересборки (по данным, не по индексу строки — состав/порядок
            // строк между отрисовками может меняться) и раскрываем те же самые после.
            // a new search opens nothing of the last one and shows the read column by its own marks
            var newSearch = readMarksKey() !== lastSearchKey;
            lastSearchKey = readMarksKey();
            var expandedIds = {};
            if (!newSearch) suttaTableApi.rows('tr.dtr-expanded').every(function () {
                var d = this.data();
                if (d && d.sutta_id) expandedIds[d.sutta_id] = true;
            });

            suttaTableApi.clear();
            suttaTableApi.rows.add(dataArray);
            applyHeaderTitles(suttaTableApi, suttaTableHeaderTitles());
            setRanked(suttaTableApi, !!(opts && opts.keepOrder));
            suttaTableApi.draw(false);
            bindExpandCollapseButtons($(container));

            if (Object.keys(expandedIds).length) {
                suttaTableApi.rows().every(function () {
                    var d = this.data();
                    if (d && expandedIds[d.sutta_id]) {
                        $(this.node()).find('td.dtr-control, td:first-child').first().each(function () { this.click(); }); // native, see bindExpandCollapseButtons
                    }
                });
            }
            // One shared button for two tables: after a visit to the Words report it sits in
            // THAT table's (now hidden) .dt-search — pull it into this one on every render,
            // not only on first init (owner: icon "sometimes doesn't appear").
            attachFilterPlusButton($(container));
            if (newSearch && window.dgSyncReadColumn) window.dgSyncReadColumn();
            return suttaTableApi;
        }
        lastSearchKey = readMarksKey();

        var $table = $(container);
        var headerTitles = suttaTableHeaderTitles();

        var options = $.extend({}, commonOptions(), {
            data: dataArray,
            // The Filter+ panel's prefilled "Quote doesn't contain ExcludeMe" row is added when the panel is
            // opened (window.dgFilterPreset, below), not at init: as a live criterion it ran over every row on
            // each keystroke in the Filter box, ~80 ms of its ~120 on 1800 rows, to remove nothing.
            searchBuilder: {},
            columns: [
                // 0: Sutta
                {
                    data: 'sutta_id',
                    title: headerTitles[0],
                    render: function (data, type, row) {
                        // Link to the first MATCHED segment, not the start of the text — segments[0]
                        // is already the earliest match (assembleFromGrepMap in dg-light.js pushes
                        // them in ascending grep line order), present from the fast=1 response, no
                        // need to wait for /search/enrich.
                        // Not a line met only in its variant reading while the variants are off: it opened without the word.
                        var segs = (row && row.segments) || [];
                        var first = (document.body.classList.contains('dg-novar') && segs.find(function (s) { return !variantOnly(s); })) || segs[0];
                        var firstSegment = first ? first.segment : null;
                        var textUrl = buildSuttaUrl(data, firstSegment, activeState.highlightWord);
                        return '<a class="fdgLink mainLink" target="_blank" href="' + textUrl + '" data-slug="' + data + '">' + data + '</a>';
                    }
                },
                // 1: отметка "прочитано" (см. readMarksKey/setRead выше). Колонка скрыта по
                // умолчанию — включается кнопкой на панели инструментов.
                {
                    title: headerTitles[1],
                    data: 'sutta_id',
                    // Sortable now (owner: "галочка в хедере должна сортировать строки на
                    // отмеченные и неотмеченные"): 'sort'/'type' get a plain 0/1 so DataTables'
                    // default numeric comparator groups read/unread; 'display' gets the real
                    // button. orderDataType isn't needed — render()'s own `type` arg already
                    // covers this per-cell, no separate column config.
                    orderable: true,
                    searchable: false,
                    // 'all': Responsive never folds it on a phone. Here, not in search/index.html as the other columns:
                    // the apps take scripts by "Update", not the page
                    className: 'dg-read-cell text-center all',
                    visible: false,
                    // A round check-circle button, not a native checkbox — same glyph as
                    // #btn-read-marks in the toolbar (owner: "галочка должна быть как на
                    // мокапах... сама кнопка должна её повторять"), just per-row: grey outline
                    // off, filled accent-green on. bindReadMarks() below delegates its click.
                    render: function (data, type) {
                        if (type === 'sort' || type === 'type') return isRead(data) ? 1 : 0;
                        return '<button type="button" class="dg-read-mark' + (isRead(data) ? ' on' : '') + '" data-sutta="' + data + '" aria-pressed="' + (isRead(data) ? 'true' : 'false') + '" aria-label="' + t('table.readColAria', 'Read') + '">' + READ_MARK_SVG + '</button>';
                    }
                },
                // 2: Title
                {
                    title: headerTitles[2],
                    data: 'titles',
                    render: function (data, type, row) {
                        if (!data) return '';

                        // titles.root already arrives with fast=1 (skeletonDB has it up front —
                        // see dblight.js) — only the TRANSLATED title is enrichment-only. While
                        // it's missing, show a placeholder bar instead of a blank gap, so it's
                        // visually obvious more is coming rather than looking like there's simply
                        // no translation.
                        var titlePali = data.root || row.sutta_id;
                        var titleText = '';
                        var langClass = 'en-lang';

                        var transKeys = Object.keys(data).filter(function (k) { return k !== 'root'; });

                        // Which language shows as the title's second line: follows the actual
                        // configured search-language ORDER (activeState.requestedLangs — same
                        // list/priority the quote columns already use, see buildDataTable),
                        // not window.siteLanguage. Was tied to the UI language regardless of
                        // what languages the search itself was set to (owner: set search langs
                        // to de/ru/en, title still picked by interface language, unrelated to
                        // that list or to the separate "reading languages" setting). Only
                        // applies when the user has actually configured/requested a language
                        // list — falls through to the old UI-language heuristic otherwise, to
                        // keep default (untouched-settings) behavior unchanged.
                        var priorityLangKey = activeState.requestedLangs.length
                            ? activeState.requestedLangs.map(function (l) {
                                return transKeys.find(function (k) { return k.startsWith(l + '_'); });
                            }).find(Boolean)
                            : null;
                        var secondLangKey = priorityLangKey || transKeys.find(function (k) { return k.startsWith(window.siteLanguage + '_'); });
                        var enKey = transKeys.find(function (k) { return k.startsWith('en_'); });

                        if (priorityLangKey) {
                            titleText = data[priorityLangKey];
                            langClass = priorityLangKey.split('_')[0] + '-lang';
                        } else if (window.siteLanguage !== 'en' && secondLangKey) {
                            titleText = data[secondLangKey];
                            langClass = window.siteLanguage + '-lang';
                        } else if (enKey) {
                            titleText = data[enKey];
                            langClass = 'en-lang';
                        }
                        // No title in the interface language or English: the Pāḷi title alone (it took the first
                        // language found - a Russian title in the English interface, thig12.1, Sadda 23.11)

                        // "dg-title-lang" wires the title into the existing Pāḷi/Eng toggle
                        // (#language-button → langswitch.js → #sutta.hide-pali/.hide-english,
                        // see public/overrides/css/langswitch.css). No visible text tag — the
                        // toggle itself is the indicator. Only mark the Pali side hideable when a
                        // translation actually exists: on a sutta with no translation at all,
                        // toggling to "English only" must not blank out its only title text.
                        // "dg-title-pali" (unconditional, unlike dg-title-lang below) keeps the
                        // Pali title inline with whatever follows it — real translation OR the
                        // loading skeleton bar — so the row doesn't render as two lines while
                        // enrichment is pending and then jump to one line once it lands (owner:
                        // "скелет... грузится второй строкой... дёргание интерфейса").
                        var paliClass = 'pli-lang inputscript-ISOPali dg-title-pali';
                        var titleHtml;
                        if (titleText) {
                            paliClass += ' dg-title-lang';
                            titleHtml = '<span class="' + langClass + ' dg-title-lang text-muted">' + titleText + '</span>';
                        } else if (row.__enriched === false) {
                            titleHtml = '<span class="dg-skeleton-bar" aria-hidden="true"></span>';
                        } else {
                            titleHtml = '';
                        }

                        return '<strong class="' + paliClass + '" lang="pi">' + titlePali + '</strong> ' + titleHtml;
                    }
                },
                // 3: Words
                {
                    title: headerTitles[3],
                    data: 'unique_words',
                    render: function (data, type, row) {
                        if (data && data.length) {
                            // a word met only in the variant lines leaves with them (the eye, body.dg-novar)
                            var varWords = row.variant_words || [];
                            return '<span class="pli-lang inputscript-ISOPali text-muted" lang="pi">' + data.map(function (w) {
                                var h = highlightText(w, activeState.highlightWord);
                                return varWords.indexOf(w) === -1 ? h : '<span class="dg-var-word">' + h + '</span>';
                            }).join(' ') + '</span>';
                        }
                        // Not enriched yet — the real unique_words are, at most, the searched
                        // word plus declension endings/prefixes (Pali is agglutinative), so the
                        // search term itself is a reasonable stand-in instead of a blank cell.
                        // Styled with the same "match finder" class the real highlightText()
                        // output uses (not text-muted) — coloring it only after the real data
                        // lands was a visible re-color flicker on every row for no reason.
                        if (row.__enriched === false && activeState.highlightWord) {
                            return '<span class="pli-lang inputscript-ISOPali" lang="pi"><b class="match finder">' + escapeHtml(activeState.highlightWord) + '</b></span>';
                        }
                        return '';
                    }
                },
                // 4: Ct
                // With the variants off (the eye) the matches in variant lines are not on the page, nor in this number:
                // variant_count once enriched (core/search-core.js), variant_segs before that (the count is per segment then).
                {
                    title: headerTitles[4], data: 'count',
                    render: function (data, type, row) {
                        if (!document.body.classList.contains('dg-novar')) return data;
                        return data - ((row.__enriched === false ? row.variant_segs : row.variant_count) || 0);
                    }
                },
                // 5: Mr
                { title: headerTitles[5], data: 'mr' },
                // 6: Links
                {
                    title: headerTitles[6],
                    data: 'sutta_id',
                    orderable: false,
                    render: function (data) {
                        // openRu/findRuTextUrl (openRu.js) всегда резолвят русские ссылки (theravada.ru
                        // и т.п.) независимо от того, что подставлено в подпись — показываем "Ru" только
                        // когда интерфейс реально русский, иначе ссылка не имеет смысла для читателя.
                        var ruLinkHtml = window.siteLanguage === 'ru'
                            ? '<a class=\'ruLink\' href=\'javascript:void(0)\' role=\'button\' data-slug=\'' + data + '\' onclick="if(typeof openRu === \'function\') openRu(\'' + data + '\'); return false;">Ru</a>'
                            : '';
                        // Owner: Pi/En go to 4nt (BJT/CST/Thai editions + translations side by
                        // side, every text present) instead of DPR (its location table has
                        // mismatched numbers and missing ranges) and thebuddhaswords. Same
                        // pattern as the reader's 4nt link (megareader.js): get4ntUrl()
                        // (settings.js) gives the local /4nt/... path, mirror-link.js probes it
                        // on click and falls back to the project's s.dhamma.gift copy when
                        // /4nt isn't mounted here (packaged app, dev box without the tool).
                        var links4nt = build4ntLinks(data);
                        if (links4nt) return links4nt + ' ' + ruLinkHtml;
                        // No 4nt mapping for this book (ja/mil/vb*, ...) — the old DPR link (TBW gone: owner 2026-11-20).
                        return '<a class=\'dprLink\' href=\'javascript:void(0)\' role=\'button\' data-slug=\'' + data + '\' onclick="if(typeof openDpr === \'function\') openDpr(\'' + data + '\'); return false;">Pi</a> ' +
                            ruLinkHtml;
                    }
                },
                // 7: Type
                { title: headerTitles[7], data: 'category' },
                // 8: Quote
                {
                    title: headerTitles[8],
                    data: 'segments',
                    className: 'none',
                    render: function (data, type, row) {
                        // The Filter box reads plain text: building the quote HTML for every row (deferRender leaves
                        // __quoteCache cold) made its first search ~1 s on 1800 rows (owner: the filter got slow).
                        if (type === 'filter') {
                            if (row.__enriched === false || !data) return '';
                            return data.map(function (seg) {
                                return [seg.root_text, seg.variant].concat(Object.values(seg.translations || {})).join(' ');
                            }).join(' ');
                        }
                        // TODO.md поиск п.5: phase-1 (?fast=1) rows have placeholder segments —
                        // quotes/context arrive via a follow-up /search/enrich call, at which
                        // point search/index.html re-renders with row.__enriched set to true.
                        if (row.__enriched === false) {
                            return '<span class="text-muted small">' + t('buttons.loading', 'Loading...') + '</span>';
                        }
                        if (!data || data.length === 0) return '';
                        var quoteSig = quoteSignature();
                        var cached = row.__quoteCache;
                        if (cached && cached.sig === quoteSig && cached.segs === data) return cached.html;
                        var quoteHtml = '';
                        var highlightWord = activeState.highlightWord;

                        var renderSegment = function (seg, isContext) {
                            var html = '';
                            var paliText = seg.root_text || '';
                            var variantText = seg.variant || '';

                            // Same regex as megareader.js's window.applyRemovePunct — search
                            // results didn't apply it at all before (owner: quick.hidePunct
                            // should also work here, not just in the reader).
                            if (localStorage.getItem('removePunct') === 'true') {
                                var stripPunct = function (s) {
                                    return s ? s.replace(/[-—–]/g, ' ').replace(/[:;“”‘’,"']/g, '').replace(/[.?!]/g, ' | ') : s;
                                };
                                paliText = stripPunct(paliText);
                                variantText = stripPunct(variantText);
                            }

                            if (!isContext) {
                                paliText = highlightText(paliText, highlightWord);
                                variantText = highlightText(variantText, highlightWord);
                            }

                            var urlwithanchor = row.sutta_id + (seg.segment.includes(':') ? ':' + seg.segment.split(':')[1] : '');
                            var textUrl = buildSuttaUrl(row.sutta_id, seg.segment, highlightWord);

                            // a screen reader names the start link by its line and skips the end one (same target): it heard "link" twice a line
                            var linkName = (window.siteLanguage === 'ru' ? 'Открыть ' : 'Open ') + urlwithanchor;
                            var unhiddenlink = '<a target="_blank" class="fdgLink quoteLink-start text-reset text-decoration-none" href="' + textUrl + '" data-slug="' + urlwithanchor + '" aria-label="' + linkName + '"></a>';
                            var hiddenlink = '<a target="_blank" class="fdgLink quoteLink text-white text-decoration-none" href="' + textUrl + '" data-slug="' + urlwithanchor + '" aria-hidden="true" tabindex="-1"></a>';

                            if (paliText) {
                                var contextClass = isContext ? "opacity-90" : "";
                                html += '<span class="pli-lang quote ' + contextClass + '" lang="pi">' + unhiddenlink + ' ' + paliText + ' ' + hiddenlink + '</span><br class="styled pli-lang quote" lang="pi">';
                            }

                            if (variantText) {
                                var contextClass2 = isContext ? "opacity-90" : "";
                                html += '<span class="pli-lang variant quote ' + contextClass2 + '" lang="pi">' + unhiddenlink + ' ' + variantText + ' ' + hiddenlink + '</span><br class="styled pli-lang variant quote" lang="pi">';
                            }

                            if (seg.translations) {
                                // Collected separately and wrapped in .right-column below (not
                                // appended straight into `html`) — matches megareader.js's own
                                // segment markup (<span class="right-column">...</span> around
                                // all translations), which is what the shared column-mode CSS
                                // (reader/css/uiextra.css: .column-view .right-column) keys off.
                                var transHtml = '';
                                var transKeys = Object.keys(seg.translations);
                                // Язык интерфейса и язык поиска НЕ связаны (TODO.md поиск: "русский
                                // может искать по англ, без проблем, и наоборот") — но это НЕ значит
                                // "показывать перевод на любом языке всегда, раз он есть". Безусловно
                                // (контекст, даже без совпадения — так было исторически всегда, это НЕ
                                // менялось и не обсуждалось) показываются: язык UI, и en как постоянный
                                // второй язык для НЕ-en интерфейса (было `[uiLang, 'en']` до этого
                                // раунда — регрессия: первая правка ошибочно применила фильтр
                                // "по совпадению" и к en тоже, из-за чего en пропадал из ru-интерфейса
                                // без прямого совпадения). ЛЮБОЙ ДРУГОЙ язык (третий — de и т.п., или
                                // ru при en-интерфейсе) — только если совпадение реально есть в нём.
                                //
                                // ИСКЛЮЧЕНИЕ: если пользователь явно передал ?langs= — порядок и состав
                                // безусловно показываемых языков задаётся РОВНО этим списком, в РОВНО
                                // этом порядке (langs=de,ru,en → нем/рус/англ; langs=ru,en,de → рус/англ/нем),
                                // без всякого match-гейтинга — раз он сам их перечислил, это не "third
                                // language", а именно то, что он попросил увидеть.
                                var uiLang = window.siteLanguage || 'en';
                                var alwaysShown = (activeState.requestedLangs && activeState.requestedLangs.length)
                                    ? activeState.requestedLangs.slice()
                                    : (uiLang === 'en' ? ['en'] : [uiLang, 'en']);
                                var otherLangs = [];
                                transKeys.forEach(function (k) {
                                    var l = k.split('_')[0];
                                    if (alwaysShown.indexOf(l) === -1 && otherLangs.indexOf(l) === -1) otherLangs.push(l);
                                });
                                var orderedLangs = alwaysShown.concat(otherLangs);
                                var sortedTransKeys = [];

                                orderedLangs.forEach(function (lang) {
                                    // TODO.md поиск, баг 3: keep the priority translator (e.g. "o")
                                    // closest to the Pali text even when a matched non-priority
                                    // translator is ALSO shown — sort by translator-priority.json
                                    // rank instead of raw seg.translations insertion order.
                                    transKeys.filter(function (k) {
                                        if (!k.startsWith(lang + '_')) return false;
                                        // uiLang/en — всегда. Любой ДРУГОЙ язык — только если совпадение
                                        // реально есть именно в этом переводе, не "раз он есть вообще".
                                        return alwaysShown.indexOf(lang) !== -1 || textHasMatch(seg.translations[k], highlightWord);
                                    })
                                        .sort(function (a, b) { return translatorRank(lang, a) - translatorRank(lang, b); })
                                        .forEach(function (k) {
                                            if (sortedTransKeys.indexOf(k) === -1) sortedTransKeys.push(k);
                                        });
                                });

                                // Owner: results follow the same reading set as the reader. Chosen
                                // translators in the set's order; a language of the set without its
                                // chosen translator in this segment falls back to its priority one.
                                // Languages outside the set keep the match-only rule above. An explicit
                                // ?langs= in the address still wins over the set.
                                var stack = activeState.langsFromUrl ? [] : readingStack();
                                if (stack.length) {
                                    var stackLangs = [], byStack = [];
                                    stack.forEach(function (k) { var l = k.split('_')[0]; if (stackLangs.indexOf(l) === -1) stackLangs.push(l); });
                                    stack.forEach(function (k) {
                                        var l = k.split('_')[0];
                                        if (seg.translations[k]) { if (byStack.indexOf(k) === -1) byStack.push(k); return; }
                                        if (stack.some(function (x) { return x.split('_')[0] === l && seg.translations[x]; })) return;
                                        var fb = transKeys.filter(function (x) { return x.split('_')[0] === l; })
                                            .sort(function (a, b) { return translatorRank(l, a) - translatorRank(l, b); })[0];
                                        if (fb && byStack.indexOf(fb) === -1) byStack.push(fb);
                                    });
                                    sortedTransKeys.forEach(function (k) {
                                        var l = k.split('_')[0];
                                        if (stackLangs.indexOf(l) === -1 && alwaysShown.indexOf(l) === -1 && byStack.indexOf(k) === -1) byStack.push(k);
                                    });
                                    sortedTransKeys = byStack;
                                }

                                sortedTransKeys.forEach(function (key) {
                                    var transText = seg.translations[key];
                                    if (!transText) return;
                                    if (!isContext) transText = highlightText(transText, highlightWord);
                                    var langCode = key.split('_')[0];
                                    // Единый короткий ISO-класс для любого языка (ru-lang, en-lang, de-lang, ...) —
                                    // тот же паттерн, что уже используется в megareader.js/voice.js, без легаси
                                    // 3-буквенных исключений (eng-lang/rus-lang). langswitch.css теперь тоже общий
                                    // ([class*="-lang"], не allowlist конкретных языков) — см. нюансы в TODO.md.
                                    var langClassName = langCode + '-lang';
                                    var htmlclass = langClassName + " text-muted font-weight-light";
                                    if (isContext) htmlclass += " opacity-75";

                                    transHtml += '<span class="' + htmlclass + ' quote" lang="' + langCode + '">' + unhiddenlink + ' ' + transText + ' ' + hiddenlink + '</span><br class="styled ' + htmlclass + ' quote" lang="' + langCode + '">';
                                });

                                if (transHtml) html += '<span class="right-column">' + transHtml + '</span>';
                            }
                            // Wrap in an id'd span matching the reader's own segment markup
                            // (megareader.js: <span id="segment">...</span>) — voice.js's TTS
                            // engine groups Pali+translation lines into one playlist entry by
                            // walking up to closest([id]); without this wrapper these sibling
                            // <span class="pli-lang quote">/<span class="ru-lang quote"> lines
                            // had no id anywhere, so the engine never paired them and picked
                            // essentially arbitrary text/voice per line — reading mixed content
                            // in one language's voice. urlwithanchor is already sutta_id+segment,
                            // globally unique across all rows on the results page (unlike the
                            // reader's own bare segment id, which only needs to be unique within
                            // one sutta's page).
                            return '<span id="' + urlwithanchor + '" class="quote-segment">' + html + '</span>' + (isContext ? '' : '<br>');
                        };

                        data.forEach(function (seg) {
                            var only = variantOnly(seg);
                            if (only) quoteHtml += '<span class="dg-var-only">';
                            if (seg.lb_context && seg.lb_context.length > 0) {
                                seg.lb_context.forEach(function (ctxSeg) {
                                    quoteHtml += renderSegment(ctxSeg, true);
                                });
                            }

                            quoteHtml += renderSegment(seg, false);

                            if (seg.la_context && seg.la_context.length > 0) {
                                seg.la_context.forEach(function (ctxSeg) {
                                    quoteHtml += renderSegment(ctxSeg, true);
                                });
                            }
                            if (only) quoteHtml += '</span>';
                        });

                        row.__quoteCache = { sig: quoteSig, segs: data, html: quoteHtml };
                        return quoteHtml;
                    }
                }
            ],
            columnDefs: [
                // Индексы сдвинуты на +1 начиная со второго столбца — между Sutta и Title
                // вставлена колонка отметок "прочитано" (см. columns выше).
                { type: 'natural', targets: 0, className: 'text-nowrap' },
                { targets: 2, width: '40%' },
                { targets: 3, width: '30%' },
                { targets: [4, 5, 6, 7], className: 'text-nowrap' },
                { type: 'category', targets: 7, visible: false },
                { type: "html", targets: [0, 2, 3, 8] },
                // The types DataTables detects for the rest anyway: named, it skips detecting them again over
                // every row after each enrich batch (a third of the Filter box's first search).
                { type: 'num', targets: [1, 4, 5] },
                { type: 'html-utf8', targets: 6 },
                { targets: [4], orderData: [4, 5], orderSequence: ['desc', 'asc'] },
                { targets: [5], orderData: [5, 4], orderSequence: ['desc', 'asc'] }
            ],
            // category first (dhamma = the 4 nikayas), then id — server already sorts this way
            // (sortSuttaResults in dg-light.js), DataTables re-applies its own `order` on init
            // regardless of JSON key order, so it's repeated here as the single source of truth
            // for the default sort (see the file-level comment re: TODO.md поиск п.5's sort bug).
            // opts.keepOrder: the rows come ranked (search by meaning, best first) - no re-sorting
            order: opts && opts.keepOrder ? [] : [[7, 'asc'], [0, 'asc']]
        });

        suttaTableApi = $table.DataTable(options);
        if (opts && opts.keepOrder) { setRanked(suttaTableApi, true); suttaTableApi.draw(false); }
        bindExpandCollapseButtons($table);
        bindReadMarks($table);
        attachFilterPlusButton($table);
        rememberPageLength($table);
        return suttaTableApi;
    }

    /* Filter+ живёт рядом с обычным DataTables-фильтром ("Фильтр:"), а не отдельной строкой в
       #results-toolbar — визуально это одно действие "искать/фильтровать", а не два разных.
       Кнопка — реальная статичная разметка в search/index.html (перед <table id="pali">, скрыта
       там классом d-none), .dt-search же создаётся ЗАНОВО при каждом полном (re)init таблицы
       (destroy() при смене языка — см. resetTablesForLanguageChange), поэтому просто переносим
       существующий узел, а не создаём новый — обработчик клика и aria-pressed на нём переживают
       перенос как есть. Класс контейнера — ".dt-search" (DataTables 2.x), не легаси
       ".dataTables_filter" из документации/старых версий — проверено в живой разметке. */
    // SearchBuilder matches a criterion to a column by its TITLE text (or by origData, the column's `data`
    // key). This was the hardcoded English 'Quote' — matched only while the UI was English; on the Russian
    // UI the column is "Цитата", nothing matched, and the builder opened with an empty Data/Condition/Value
    // row instead of the prefilled "Quote doesn't contain ExcludeMe" (owner: works in EN, not in RU).
    // Localized title + origData covers both, whatever the language.
    // Once per table: a row the reader deleted must not come back the next time Filter+ opens.
    window.dgFilterPreset = function (api) {
        var st = api.settings()[0];
        if (api.table().node().id !== 'pali' || st._dgPreset) return;
        st._dgPreset = true;
        if ((api.searchBuilder.getDetails().criteria || []).length) return;
        api.searchBuilder.rebuild({
            criteria: [{ condition: '!contains', data: suttaTableHeaderTitles()[8], origData: 'segments', value: ['ExcludeMe'] }],
            logic: 'AND'
        });
    };

    function attachFilterPlusButton($table) {
        var btn = document.getElementById('btn-filter-builder');
        var filterWrap = $table.closest('.dt-container').find('.dt-search').get(0);
        if (!btn || !filterWrap) return;
        // Owner: icon was easy to miss tucked away after the input, on the far right — moved to
        // the front of the row (before the "Filter:" label) so it reads as part of the same
        // control, not a stray button at the edge of the toolbar.
        if (filterWrap.firstChild !== btn) {
            filterWrap.insertBefore(btn, filterWrap.firstChild);
        }
        btn.classList.remove('d-none');
    }

    /* Колонка отметок: кнопка на панели показывает/прячет её, чекбоксы пишут состояние по ключу
       текущего поиска. Если по этому поиску отметки уже стоят — колонка открывается сама, иначе
       пользователю пришлось бы каждый раз вспоминать, что он её включал. */
    function bindReadMarks($table) {
        var col = suttaTableApi.column(1);
        var $btn = $('#btn-read-marks');

        // Genuine hidden→visible reveal (the column WAS off-screen/display:none, sync() below
        // only calls this the instant col.visible flips to true) — a real entrance, opacity+rise
        // is legitimate here because the marks truly weren't there a moment ago.
        function pulseReadReveal() {
            var marks = $table.find('td.dg-read-cell .dg-read-mark');
            marks.each(function (i, el) {
                el.style.animationDelay = Math.min(i, 12) * 40 + 'ms';
                el.classList.add('dg-read-reveal');
            });
            setTimeout(function () { marks.removeClass('dg-read-reveal').css('animation-delay', ''); }, 700);
        }

        // /animate, owner: the shared opacity-based wave, when fired on an ALREADY-visible column
        // (bell popup's Subscribe / "Mark as read →", column never actually toggled), dipped every
        // already-on-screen ✓ through opacity:0 for a frame — indistinguishable from the DOM
        // having been torn down and rebuilt ("как будто дом пересчитался... это баг, не анимация").
        // This is the confirm-only case: nothing entered or left, so nothing may touch opacity —
        // transform-only scale pulse in place, GPU-cheap, never invisible at any point. Exposed on
        // window so the bell popup (home.js, different file/closure) can trigger it.
        function pulseReadConfirm() {
            var marks = $table.find('td.dg-read-cell .dg-read-mark');
            marks.each(function (i, el) {
                el.style.animationDelay = Math.min(i, 12) * 30 + 'ms';
                el.classList.add('dg-read-pulse');
            });
            // 3 × 340ms pulses + up to 12 × 30ms stagger (owner: one pulse is easy to miss).
            setTimeout(function () { marks.removeClass('dg-read-pulse').css('animation-delay', ''); }, 1500);
        }
        window.dgPulseReadWave = pulseReadConfirm;

        function sync(visible) {
            col.visible(visible, false);
            suttaTableApi.columns.adjust();
            $btn.attr('aria-pressed', visible ? 'true' : 'false');
            $btn.toggleClass('active', visible);
            if (visible) pulseReadReveal();
        }

        var fromSub = false;
        try { fromSub = sessionStorage.getItem('dg-open-read-col') === '1'; sessionStorage.removeItem('dg-open-read-col'); } catch (e) {}
        var sub0 = activeSub();
        sync(loadReadMarks().length > 0 || fromSub || !!(sub0 && (sub0.readIds || []).length));
        // the same rule for a new search in the reused table (buildDataTable)
        window.dgSyncReadColumn = function () { var sub = activeSub(); sync(loadReadMarks().length > 0 || !!(sub && (sub.readIds || []).length)); };

        $btn.off('click.dgread').on('click.dgread', function () {
            sync(!col.visible());
        });

        // Exposed so the bell popup (home.js) can open the column WITHOUT a synthetic
        // btn.click() — a real dispatched click bubbles to `document`, where the popup's own
        // click-away listener lives, and closes the popup that just triggered it (owner:
        // "из-за браузерного подтверждения нотификаций почему-то закрывается окошко подписаться"
        // — the actual cause was this bubbling click, not the permission prompt).
        // Opened from the bell popup: reveal, then the same triple pulse as the already-open case,
        // so both paths end on an unmissable "these are the marks".
        window.dgOpenReadColumn = function () { sync(true); setTimeout(pulseReadConfirm, 350); };

        // Owner: marked texts as read BEFORE subscribing to this same search — the subscription
        // then showed "0 of X read" because those marks live under the plain-search fallback key
        // (dgReadMarks:<query>|<scope>, loadReadMarks() above), not in the new sub's readIds —
        // isRead()/setRead() only start reading from sub.readIds once activeSub() finds a sub,
        // they never migrate what was already there. Exposed for home.js's Subscribe handler to
        // seed the new subscription's readIds with whatever was already marked for this query,
        // so progress reflects reality instead of resetting to 0.
        window.dgLegacyReadMarks = function () { return loadReadMarks(); };
        // Cells for already-rendered rows keep the HTML isRead() computed at their LAST draw —
        // toggling column visibility or updating sub.readIds doesn't recompute them on its own.
        // Called once right after subUpsert seeds readIds, so the grid matches the new state
        // instead of coincidentally still showing the pre-subscription marks.
        window.dgRefreshReadMarks = function () { if (suttaTableApi) suttaTableApi.rows().invalidate('data').draw(false); };

        // Делегирование: строки перерисовываются на каждой догрузке цитат, вешать обработчик на
        // сами кнопки бессмысленно — их узлы живут только до следующей перерисовки.
        $table.off('click.dgread').on('click.dgread', 'button.dg-read-mark', function () {
            var on = !this.classList.contains('on');
            this.classList.toggle('on', on);
            this.setAttribute('aria-pressed', on ? 'true' : 'false');
            // Check-draw only on a real click — .on also comes from every redraw's HTML, which
            // must not replay it.
            var btn = this;
            btn.classList.toggle('dg-just-on', on);
            if (on) setTimeout(function () { btn.classList.remove('dg-just-on'); }, 400);
            setRead(this.dataset.sutta, on);
            // ТЗ §6: counted in the current subscription; if the text is in other ones too, offer
            // to mark it there as well (same #rsubp popover as the reader, home.js).
            var sub = activeSub(), id = this.dataset.sutta;
            if (on && sub && typeof window.dgOpenRsubp === 'function' && window.subGetAll().some(function (s) {
                return s.id !== sub.id && s.type !== 'random' && (s.suttaIds || []).indexOf(id) !== -1;
            })) window.dgOpenRsubp(id, this, sub.id);
        });
    }

    // Отчёт с группировкой по словам: Word | Texts | Matches | Links
    // Данные приходят из того же ответа /search (json.wordReport) — без повторного запроса.
    // container — свой стабильный <table>, отдельный от по-суттного (см. файловый комментарий
    // наверху — раньше обе таблицы делили один <table id="pali">, пересоздаваемый на каждое
    // переключение, что и создавало основной риск порчи state).
    function wordTableHeaderTitles() {
        return [
            t('table.wordCol', 'Word'), t('table.textsCol', 'Texts'),
            t('table.matchesCol', 'Matches'), t('table.linksCol', 'Links')
        ];
    }

    function buildWordDataTable(container, wordReport, highlightWord, scope) {
        ensureVariantFilter();
        activeState.highlightWord = highlightWord;
        activeState.scope = scope;
        var data = wordReport || [];

        if (wordTableApi) {
            wordTableApi.clear();
            wordTableApi.rows.add(data);
            applyHeaderTitles(wordTableApi, wordTableHeaderTitles());
            wordTableApi.draw(false);
            bindExpandCollapseButtons($(container));
            attachFilterPlusButton($(container)); // same reason as in buildDataTable's fast path
            return wordTableApi;
        }

        var $table = $(container);
        var headerTitles = wordTableHeaderTitles();

        var options = $.extend({}, commonOptions(), {
            data: data,
            // Same "Q" dom slot as the sutta table (commonOptions()) — without this option
            // SearchBuilder never activates for this table instance, so the slot stays empty
            // (owner-reported: button missing on the Words report). No preDefined criteria
            // here — the sutta table's ("Quote" doesn't-contain "ExcludeMe") is specific to a
            // column this table doesn't have.
            searchBuilder: {},
            columns: [
                // 0: Word — подсвечиваем искомое слово внутри (как в колонке Words по-суттного
                // отчёта), а не просто выводим голый текст.
                {
                    title: headerTitles[0],
                    data: 'word',
                    className: 'pli-lang inputscript-ISOPali',
                    render: function (data) {
                        return highlightText(data, activeState.highlightWord);
                    }
                },
                // 1: Texts — кликабельно: перезапускает поиск именно по этому слову
                // (как counttexts в легаси new/words.sh)
                {
                    title: headerTitles[1],
                    data: 'textCount',
                    render: function (data, type, row) {
                        if (type !== 'display') return data;
                        var url = '/?q=' + encodeURIComponent(row.word) + (activeState.scope ? '&scope=' + encodeURIComponent(activeState.scope) : '');
                        return '<a href="' + url + '">' + data + '</a>';
                    }
                },
                // 2: Matches
                { title: headerTitles[2], data: 'matchCount' },
                // 3: Links — под responsive-обёрткой (className:'none'), как Quote в по-суттном
                // отчёте: у частых слов список ссылок длинный, не должен растягивать таблицу.
                {
                    title: headerTitles[3],
                    data: 'links',
                    orderable: false,
                    className: 'none',
                    render: function (links) {
                        if (!links || !links.length) return '';
                        return links.map(function (l) {
                            var url = buildSuttaUrl(l.sutta_id, l.segment, activeState.highlightWord);
                            return '<a class="fdgLink quote" target="_blank" href="' + url + '" data-slug="' + l.sutta_id + '">' + l.sutta_id + '</a>';
                        }).join(' ');
                    }
                }
            ],
            columnDefs: [
                { type: 'natural', targets: 0 },
                // Numbers keep a pinned, narrow width and sit under their (right-aligned) headers.
                // Left to auto-width they absorbed the table's spare space — the Texts column grew
                // to two thirds of the screen with the count stranded at its far left, and the sort
                // caret floated in the middle of it, far from the label (owner: "какая-то жуть").
                // The Word column takes whatever is left, which is the only column that benefits.
                { targets: [1, 2], className: 'text-nowrap text-end', width: '6.5rem' },
                // Texts/Matches are counts: sorted as numbers (as 'html' 9 came above 82 and 100, Gemini review 2026-12-11)
                { type: 'num', targets: [1, 2] },
                { type: 'html', targets: [0, 3] }
            ],
            order: [[1, 'desc'], [0, 'asc']]
        });

        wordTableApi = $table.DataTable(options);
        bindExpandCollapseButtons($table);
        // Same relocated static button as the sutta table (attachFilterPlusButton's own
        // comment explains why it moves one node rather than creating a second) — without this
        // call the button stays wherever the sutta table last put it (or d-none, if the words
        // report is what's showing on first load), and #btn-filter-builder's own click handler
        // (search/index.html) already looks for THIS table's .dtsb-searchBuilder panel, which
        // only exists now that searchBuilder: {} above is set.
        attachFilterPlusButton($table);
        rememberPageLength($table);
        return wordTableApi;
    }

    // "Variants for {keyword}" — секция под отчётом по словам (легаси new/words.sh). Текст
    // каждого сегмента (со стрелкой "→"/"(mr)"/"(?)") — редакторская нотация SuttaCentral,
    // УЖЕ буквально хранящаяся в самом variant-файле (не наш diff, см. комментарий у
    // findVariantSegments в dg-light.js) — просто подсвечиваем искомое слово и даём ссылку на
    // сутту тем же способом (.fdgLink/data-slug), что и колонка Quote основной таблицы —
    // openFdg.js сам донастраивает href на клиенте.
    function buildVariantsReport(container, variantSegments, keyword) {
        var $container = $(container);
        if (!variantSegments || !variantSegments.length) {
            $container.addClass('d-none');
            return;
        }
        var capitalizedKeyword = keyword ? keyword.charAt(0).toUpperCase() + keyword.slice(1) : '';
        var listHtml = variantSegments.map(function (seg) {
            var url = buildSuttaUrl(seg.sutta_id, seg.segment, keyword);
            var urlwithanchor = seg.sutta_id + (seg.segment.indexOf(':') !== -1 ? ':' + seg.segment.split(':')[1] : '');
            var text = highlightText(seg.text, keyword);
            return '<strong><a class="fdgLink quote" target="_blank" href="' + url + '" data-slug="' + urlwithanchor + '">' + seg.sutta_id + '</a></strong> ' + text + '<br>';
        }).join('\n');

        $container.removeClass('d-none');
        $container.find('.variants-report-keyword').text(capitalizedKeyword);
        $container.find('.variants-report-list').html(listHtml);
    }

    // Re-run render() on already-loaded rows without a re-fetch — for settings that only affect
    // display (removePunct) toggled live from quick settings (search/js/home.js).
    function redraw() {
        if (suttaTableApi) suttaTableApi.draw(false);
        if (wordTableApi) wordTableApi.draw(false);
    }

    // Called after /search/enrich lands a batch of rows. Two different problems, two calls — see
    // enrichChunk in search/index.html for which one is used when:
    //
    // invalidateEnriched(): the row OBJECTS now hold real quotes, but DataTables still has the
    // search cache it built from the phase-1 stubs, so without this the Filter box cannot find a
    // word that only occurs in a quote. invalidate() drops that cache for every row so the next
    // filter/paging re-reads the real text. Deliberately WITHOUT draw(): nothing on screen has to
    // change for an off-screen batch, and drawing on every chunk is the flicker.
    //
    // refreshEnriched(): same, plus draw(false) — for a batch that touched a row which is ON
    // SCREEN right now, i.e. the one case where something visible actually changed.
    // ids: the sutta_ids the batch touched. invalidate() re-reads a row's data and drops its cached
    // filter/sort text, so doing it for the whole table on every batch made total work grow with
    // chunks x rows (seconds of frozen UI on a big result set) — only the touched rows need it.
    function rowsFor(ids) {
        if (!ids) return suttaTableApi.rows();
        var set = {};
        ids.forEach(function (id) { set[id] = true; });
        return suttaTableApi.rows(function (idx, data) { return set[data.sutta_id] === true; });
    }

    function invalidateEnriched(ids) {
        if (!suttaTableApi) return;
        quoteSigCache = null;
        rowsFor(ids).invalidate();
    }

    function refreshEnriched(ids) {
        if (!suttaTableApi) return;
        quoteSigCache = null;
        rowsFor(ids).invalidate();
        suttaTableApi.draw(false);
    }

    return {
        buildDataTable: buildDataTable,
        buildWordDataTable: buildWordDataTable,
        buildVariantsReport: buildVariantsReport,
        availableTranslators: availableTranslators,
        invalidateEnriched: invalidateEnriched,
        refreshEnriched: refreshEnriched,
        resetTablesForLanguageChange: resetTablesForLanguageChange,
        redraw: redraw
    };
})();

/* Quote fold animation (owner's animations.md, rowFold): DataTables Responsive inserts/removes
   the child row (<tr class="child"><td class="child"><ul class="dtr-details">) instantly. Here
   the inner block animates its height 0 <-> scrollHeight (+opacity, 300ms open / 260ms close)
   together with the cell's vertical padding — otherwise a painted strip of the cell would
   vanish with a snap. Closing: the click on the control cell is intercepted first, the fold
   plays, and the same click is re-dispatched (marked) for Responsive to do the real collapse.
   overflow-anchor:none on the block/tbody (home.css) keeps the page from "walking" while the
   height changes. Skipped entirely under prefers-reduced-motion. */
(function () {
    var OPEN_MS = 300, CLOSE_MS = 260;
    function reduced() { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    function block(childTr) {
        var td = childTr && childTr.querySelector('td.child');
        var ul = td && td.firstElementChild;
        return ul ? { td: td, ul: ul } : null;
    }
    // Height folds get a plain material curve: --dg-ease has a long flat tail, and the last
    // 30% of the time then moves a couple of px in 1px steps — read as a stutter (owner).
    var FOLD_EASE = 'cubic-bezier(.4, 0, .2, 1)';
    function fold(parts, open, done) {
        var td = parts.td, ul = parts.ul;
        var cs = getComputedStyle(td);
        var padT = cs.paddingTop, padB = cs.paddingBottom;
        var ms = open ? OPEN_MS : CLOSE_MS;
        // Natural height in flow (overflow:hidden is permanent in home.css, so this equals the
        // height the block will have when the inline height is cleared — no end snap).
        ul.style.height = '';
        var target = ul.offsetHeight;
        ul.style.transition = 'none';
        td.style.transition = 'none';
        ul.style.height = (open ? 0 : target) + 'px';
        ul.style.opacity = open ? '0' : '1';
        td.style.paddingTop = open ? '0px' : padT;
        td.style.paddingBottom = open ? '0px' : padB;
        void ul.offsetHeight;
        ul.style.transition = 'height ' + ms + 'ms ' + FOLD_EASE + ', opacity ' + ms + 'ms ' + FOLD_EASE;
        td.style.transition = 'padding ' + ms + 'ms ' + FOLD_EASE;
        var finished = false;
        function finish() {
            if (finished) return;
            finished = true;
            ul.removeEventListener('transitionend', onEnd);
            if (open) { ul.style.height = ''; ul.style.opacity = ''; ul.style.transition = ''; td.style.transition = ''; td.style.paddingTop = ''; td.style.paddingBottom = ''; }
            if (done) done();
        }
        function onEnd(e) { if (e.propertyName === 'height') finish(); }
        ul.addEventListener('transitionend', onEnd);
        setTimeout(finish, ms + 80); // safety net if transitionend never fires
        ul.style.height = (open ? target : 0) + 'px';
        ul.style.opacity = open ? '1' : '0';
        td.style.paddingTop = open ? padT : '0px';
        td.style.paddingBottom = open ? padB : '0px';
    }
    // Same fold for any block that is shown/hidden by a class (the SearchBuilder panel,
    // search/index.html wireFilterBuilderToggle): `el` must already be display:block when
    // opening; when closing, `done` runs after the fold and should hide it.
    window.dgFold = function (el, open, done) {
        if (!el || reduced()) { if (done) done(); return; }
        var wrap = { td: el, ul: el };
        var cs = getComputedStyle(el);
        // fold() animates the "cell" padding and the "block" height; for a single element both
        // are the element itself — use its margins as the collapsing spacing instead.
        var mT = cs.marginTop, mB = cs.marginBottom;
        var ms = open ? OPEN_MS : CLOSE_MS;
        el.style.overflow = 'hidden';
        el.style.transition = 'none';
        el.style.height = '';
        var target = el.offsetHeight;
        el.style.height = (open ? 0 : target) + 'px';
        el.style.opacity = open ? '0' : '1';
        el.style.marginTop = open ? '0px' : mT; el.style.marginBottom = open ? '0px' : mB;
        void el.offsetHeight;
        el.style.transition = 'height ' + ms + 'ms ' + FOLD_EASE + ', opacity ' + ms + 'ms ' + FOLD_EASE + ', margin ' + ms + 'ms ' + FOLD_EASE;
        var fin = false;
        function finish() {
            if (fin) return; fin = true;
            el.removeEventListener('transitionend', onEnd);
            el.style.transition = ''; el.style.height = ''; el.style.opacity = ''; el.style.overflow = ''; el.style.marginTop = ''; el.style.marginBottom = '';
            if (done) done();
        }
        function onEnd(e) { if (e.propertyName === 'height') finish(); }
        el.addEventListener('transitionend', onEnd);
        setTimeout(finish, ms + 80);
        el.style.height = (open ? target : 0) + 'px';
        el.style.opacity = open ? '1' : '0';
        el.style.marginTop = open ? mT : '0px'; el.style.marginBottom = open ? mB : '0px';
    };
    // Open: Responsive's 'responsive-display' is fired with triggerHandler (no bubbling) on a
    // table that gets rebuilt — watching the DOM for the inserted child row is simpler.
    new MutationObserver(function (muts) {
        if (reduced()) return;
        muts.forEach(function (m) {
            Array.prototype.forEach.call(m.addedNodes, function (n) {
                if (n.nodeType !== 1 || !n.matches('tr.child') || !n.closest('#search-pane')) return;
                var parts = block(n);
                if (parts) fold(parts, true);
            });
        });
    }).observe(document.body, { childList: true, subtree: true });
    // Close: intercept the control-cell click on an expanded row, fold, then let it through.
    document.addEventListener('click', function (e) {
        if (e.__dgFold || reduced()) return;
        if (e.target.closest && e.target.closest('a[href]')) return;   // a link opens its text, it does not fold the row
        var td = e.target.closest && e.target.closest('td.dtr-control');
        if (!td) return;
        var tr = td.parentElement;
        if (!tr.classList.contains('dtr-expanded')) return;
        var parts = block(tr.nextElementSibling && tr.nextElementSibling.classList.contains('child') ? tr.nextElementSibling : null);
        if (!parts || parts.ul.dataset.dgFolding) return;
        e.preventDefault(); e.stopImmediatePropagation();
        parts.ul.dataset.dgFolding = '1';
        fold(parts, false, function () {
            var again = new MouseEvent('click', { bubbles: true, cancelable: true });
            again.__dgFold = true;
            td.dispatchEvent(again);
        });
    }, true);
})();

/* DataTables Responsive recalculates every table on each window resize. On a phone the browser fires
   resize whenever the address bar slides in or out — a height-only change that cannot change which
   columns fit — and with 1000 rows each recalculation took about a second at a phone's CPU speed:
   scrolling the results and jumping between find-on-page matches stalled on it (2026-10-06,
   profiled: setupButtons / getClientRects). Its own window listener is replaced, as each table is
   initialised, by one that recalculates only when the width changed (rotation, a resized window). */
(function () {
    if (!window.jQuery) return;
    var $ = window.jQuery, lastWidth = window.innerWidth, timer = null, bound = false;
    $(document).on('init.dt', function () {
        $(window).off('resize.dtr orientationchange.dtr');
        if (bound) return;
        bound = true;
        $(window).on('resize.dgdtr', function () {
            if (window.innerWidth === lastWidth) return;
            lastWidth = window.innerWidth;
            clearTimeout(timer);
            timer = setTimeout(function () {
                $.fn.dataTable.tables({ visible: true, api: true }).responsive.recalc();
            }, 120);
        });
    });
})();

/* Выпадающее меню «Экспорт» (и любое другое .dt-button-collection) — сразу под кнопкой или,
   если снизу не помещается, сразу над ней. Буттоны DataTables считают это сами, но на странице
   стоит CSS-zoom на <html> (window.dgZoom, 1.1 и т.п.): кнопку они меряют в экранных пикселях
   (offset()), а top/left ставят в CSS-пикселях — при zoom 1.1 меню съезжало вниз, на саму
   кнопку, и уходило за нижний край экрана, а проверка «не влезает — открыть вверх» срабатывала
   не там (владелец 2026-11-03, Trello F3DkWLx4: «открывает окошко не над кнопкой, а на кнопке»).
   После того как библиотека меню показала, переставляем его по экранным координатам и
   переводим сдвиг обратно в CSS-пиксели делением на zoom. */
(function () {
    function place(btn) {
        var menu = document.querySelector('.dt-button-collection');
        if (!menu || !btn.isConnected) return;
        var z = (window.dgZoom && window.dgZoom()) || 1;
        var b = btn.getBoundingClientRect(), m = menu.getBoundingClientRect();
        var gap = 4, vh = window.innerHeight, vw = window.innerWidth;
        var below = vh - b.bottom - gap, above = b.top - gap;
        var top = (m.height <= below || below >= above) ? b.bottom + gap : b.top - gap - m.height;
        var left = Math.max(8, Math.min(b.left, vw - m.width - 8));
        menu.style.top = (parseFloat(menu.style.top) || 0) + (top - m.top) / z + 'px';
        menu.style.left = (parseFloat(menu.style.left) || 0) + (left - m.left) / z + 'px';
    }
    document.addEventListener('click', function (e) {
        var btn = e.target.closest && e.target.closest('.buttons-collection');
        if (!btn) return;
        // библиотека ставит меню своим обработчиком на этот же клик — ждём, пока поставит
        setTimeout(function () { place(btn); }, 0);
    });
})();


/* The text link in a result row (dn1, sn35.2) sits in the row's expand/collapse cell (td.dtr-control). A tap on it both
   opened the text and toggled the row - and on an expanded row the fold above ate the tap: the text opened on the
   second one (owner 2026-11-04, Trello eoMYC4X4: «ссылка должна работать как ссылка; треугольник разворачивает и
   сворачивает»). Caught before the table sees it: a plain click opens the text in place, the same route as any result
   link; Ctrl/Cmd/Shift/middle click keeps the browser's own new tab. Either way the row stays as it is. The rest of the
   cell, the triangle included, still expands and collapses. */
(function () {
    document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('#search-pane td.dtr-control a.fdgLink[href]');
        if (!a) return;
        e.stopPropagation();   // not to DataTables Responsive (tbody) nor the fold above: the row is left alone
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;   // the browser's new tab
        var href = a.getAttribute('href') || '';
        if (href.charAt(0) !== '/' || typeof window.dgNavigateInternal !== 'function') return;   // the plain link
        e.preventDefault();
        window.dgNavigateInternal(href);
    }, true);
})();

/* The place in the results comes back after a reload or a Back (2026-11-14, the «not fixed everywhere» list: the reader and
   the Pātimokkha kept their line, the results came back a few rows off - the browser's own pixel restore over a table that is
   drawn later). Kept per address: the row a third down the screen (by its text id), the pixels below its top, the page. */
(function () {
    if (!window.jQuery) return;
    var $ = window.jQuery, timer = 0;
    function key() { return 'dgResultsPlace:' + location.pathname + location.search; }
    function rowId(tr) { var a = tr && tr.querySelector('td a'); return a ? a.textContent.trim() : ''; }
    function save() {
        if (!document.body.classList.contains('dg-state-results') || (window.dgHolding && window.dgHolding())) return;
        var line = window.innerHeight / 3, el = document.elementFromPoint(window.innerWidth / 2, line);
        var tr = el && el.closest && el.closest('#search-pane tbody tr');
        if (!tr || !rowId(tr)) return;
        var api = $.fn.dataTable.tables({ visible: true, api: true });
        try { sessionStorage.setItem(key(), JSON.stringify({ id: rowId(tr), dy: Math.round(line - tr.getBoundingClientRect().top), page: api.page ? api.page() : 0 })); } catch (e) { /* private mode */ }
    }
    window.addEventListener('scroll', function () { clearTimeout(timer); timer = setTimeout(save, 400); }, { passive: true });
    window.addEventListener('pagehide', save);
    $(document).on('init.dt', function (e, settings) {
        var nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
        if (nav.type !== 'reload' && nav.type !== 'back_forward') return;
        var place = null;
        try { place = JSON.parse(sessionStorage.getItem(key()) || 'null'); } catch (x) { return; }
        if (!place || !place.id || typeof window.dgHoldLine !== 'function') return;
        var api = new $.fn.dataTable.Api(settings);
        if (place.page && api.page.info().pages > place.page) api.page(place.page).draw('page');
        var find = function () {
            var rows = document.querySelectorAll('#search-pane tbody tr');
            for (var i = 0; i < rows.length; i++) if (rowId(rows[i]) === place.id) return rows[i];
            return null;
        };
        if (!find()) return;
        var hold = window.dgHoldLine(find, function () { return window.innerHeight / 3 - place.dy; }, 'results');
        setTimeout(function () { hold.ready(); }, 800);
    });
})();
