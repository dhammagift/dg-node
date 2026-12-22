// === Файл: /assets/js/copyToClipboard.js ===
// OVERRIDE COPY of legacy /assets/js/copyToClipboard.js (dg repo) — see CLAUDE.md override
// pattern. Diff: two fixes for dg-node's reader specifically (both scoped to the copied-citation
// path, i.e. clicking a .copyLink span inside sutta text — the plain "copy this link"
// right-click/long-press path below is untouched):
// 1. suttaId now falls back to window._currentSlug — legacy read this from the ?q= query param,
//    which dg-node's path-based reader URLs (/mn1, /sn22.84:1.3, ...) never carry, so the id was
//    silently dropped from every copied citation.
// 2. Link sits directly under the id (single \n), not a second blank line under it — owner:
//    "Цитата / (blank) / mn1 / Ссылка", id+link read as one unit, only quote→id gets the blank
//    line.

// Функция для определения языка
// The menu's own words, Line / Paragraph / Link (owner 2026-11-07), in the interface's language: siteLanguage is an old key
// the site no longer writes, so the bubble kept whatever language it once had.
function dgUiLanguage() {
  return (window.DHAMMA_I18N && window.DHAMMA_I18N.language) || localStorage.getItem('dhammaLanguage') || localStorage.getItem('siteLanguage') || 'en';
}
function getNotificationText() {
  if (typeof getContextMenuLabels === 'function') return getContextMenuLabels().lineCopied;
  return dgUiLanguage() === 'ru' ? "Строка скопирована" : "Line copied";
}

// Extracted from copyToClipboard()'s body so reader/common.js's "Paragraph" context-menu item
// (copies every segment from the clicked one to the end of the enclosing <p>) can reuse the same
// Pali+translation extraction per segment instead of duplicating it. clickedElement is optional —
// passed for the segment the user actually clicked (disambiguates between two same-language
// columns in R+R/E+E multiFor mode via closest()); sibling segments collected for a paragraph
// copy have no click point, so they fall back to the first matching [lang] element instead.
function getSegmentTextParts(parentSpan, clickedLang, clickedElement) {
  let textParts = [];
  // Only what is on the screen (settings.js dgShown/dgShownClone, the reader's Copy/TXT/MD/PDF use the same): a language
  // switched off, the full line under the first letters in Memorization when it is hidden (owner 2026-11-13)
  const shown = el => (typeof dgShown === 'function' ? dgShown(el) : true);
  const shownClone = el => (typeof dgShownClone === 'function' ? dgShownClone(el) : el.cloneNode(true));
  // Several Pali editions (megareader.js .dg-ed-line): one line each, named as on screen - "BJT: ..." (owner 2026-11-07,
  // via Ultra: the lines came out glued, "...migadāye.evaṃ me sutaṃ..."); the translations then named too.
  const edLines = parentSpan.querySelectorAll('.dg-ed-line').length > 1;
  const named = el => edLines && el.dataset && el.dataset.tag ? el.dataset.tag + ': ' : '';

  // Ищем все блоки с lang="pi", чтобы захватить и мнемонику, и полный текст (для memorize.js)
  const piElements = parentSpan.querySelectorAll('[lang="pi"]');

  piElements.forEach(piElement => {
    // Проверка на вложенность: если родитель тоже имеет lang="pi", пропускаем (чтобы избежать дублирования)
    if (piElement.parentElement.closest('[lang="pi"]')) return;
    if (!shown(piElement)) return;

    const piClone = shownClone(piElement);
    // Удаляем только скрытые варианты
    piClone.querySelectorAll('.hidden-variant').forEach(el => el.remove());

    // Owner: "если варианты включены то нужно копировать с отступом если выключены варианты
    // вообще не нужно копировать" - a visible .variant (megareader.js: <font class="variant">)
    // sits inline in the same [lang="pi"] element, so the per-word split below (one word per
    // line, for the mnemonic-style Pali quote) would otherwise chop the variant note apart word
    // by word along with the real text. Pull its text out first and re-add it as its own
    // indented line afterwards. Hidden variants never reach here - already removed above.
    var visibleVariants = Array.from(piClone.querySelectorAll('.variant'))
      .map(function (el) { return el.textContent.trim(); })
      .filter(Boolean);
    piClone.querySelectorAll('.variant').forEach(function (el) { el.remove(); });

    const lines = Array.from(piClone.querySelectorAll('.dg-ed-line:not(.is-gap):not(.is-empty)'));
    let piText = lines.length > 1
      ? lines.map(l => [l, l.textContent.trim()]).filter(([, t]) => t).map(([l, t]) => named(l) + t).join('\n')
      : piClone.textContent
        .trim()
        .replace(/ /g, '\n')
        .replace(/\s\s+/g, '\n');

    if (visibleVariants.length) {
      piText += (piText ? '\n' : '') + visibleVariants.map(function (v) { return '\t' + v; }).join('\n');
    }

    if (piText) {
      textParts.push(piText);
    }
  });

  if (clickedLang !== 'pi') {
    const translationElement = clickedElement
      ? clickedElement.closest('[lang]:not([lang="pi"])')
      : Array.from(parentSpan.querySelectorAll('[lang]:not([lang="pi"])')).find(shown);
    // Owner (paragraph copy): a segment with no real translation still has an EMPTY [lang]
    // element (untranslated), and pushing "" here left a doubled blank line once textParts got
    // joined with '\n\n' across a multi-segment paragraph — truthy check, same as otherTranslations
    // already does below.
    if (translationElement && shown(translationElement) && translationElement.textContent.trim()) {
      textParts.push(named(translationElement) + translationElement.textContent.trim());
    }

    const otherTranslations = Array.from(
      parentSpan.querySelectorAll('[lang]:not([lang="pi"]):not([lang="' + clickedLang + '"])')
    )
      .filter(el => !el.closest('.hidden-variant') && shown(el))
      .map(el => el.textContent.trim() && named(el) + el.textContent.trim())
      .filter(Boolean);

    if (otherTranslations.length > 0) {
      textParts = textParts.concat(otherTranslations);
    }
  }

  return textParts;
}
window.getSegmentTextParts = getSegmentTextParts;

// Link to a segment of a text in the clean form /sn56.11:1.1 (no #hash: the colon reads the same in
// every project of the site). `url` is any URL of the current text, with or without a segment or
// hash; its query (?s=, ?mode=) is kept. The old ?q= address format keeps the #hash form.
window.dgSegmentUrl = function (url, segment) {
  const u = new URL(url);
  const seg = String(segment || '').toLowerCase();
  u.hash = '';
  // reader: name the translators on screen when they are not the default (megareader.js)
  if (typeof window.dgReaderShareUrl === 'function') u.href = window.dgReaderShareUrl(u.href);
  if (!seg) return u.href;
  if (u.searchParams.has('q')) { u.hash = seg; return u.href; }
  const path = u.pathname.replace(/\/+$/, '');
  const cut = path.lastIndexOf('/') + 1;
  const slug = path.slice(cut).split(':')[0];
  if (!slug) { u.hash = seg; return u.href; }
  u.pathname = path.slice(0, cut) + slug + ':' + seg;
  return u.href;
};

// Основная функция копирования
function copyToClipboard(text = "") {


  // Обработка URL
  if (text === 127) {
    text = window.location.href.replace('localhost', '127.0.0.1');
  } else if (text === "") {
    // footer "Copy link": the same translators as Share and the context menu (megareader.js)
    text = typeof window.dgReaderShareUrl === 'function' ? window.dgReaderShareUrl(window.location.href) : window.location.href;
    text = text.includes('localhost') || text.includes('127.0.0.1')
      ? text.replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/gi, 'https://dhamma.gift')
      : text.includes('dhamma.gift')
        ? text
        : 'https://dhamma.gift' + text.substring(text.indexOf('/', 8));
  }

  // ИЗМЕНЕНИЕ: Парсим URL и приводим параметр q и хеш к нижнему регистру
  try {
    const parsedUrl = new URL(text, window.location.href);
    if (parsedUrl.searchParams.has('q')) {
      parsedUrl.searchParams.set('q', parsedUrl.searchParams.get('q').toLowerCase());
    }
    if (parsedUrl.hash) {
      parsedUrl.hash = parsedUrl.hash.toLowerCase();
    }
    text = parsedUrl.href;
  } catch (e) {
    console.error('Ошибка при обработке URL: ', e);
  }

  // Получаем элемент, на котором кликнули
  const clickedElement = event?.target;
  if (!clickedElement || !clickedElement.classList.contains('copyLink')) {
    writeClipboard(text).then(ok => showBubbleNotification(ok ? getNotificationText() : copyFailedText()));
    return;
  }

  const parentSpan = clickedElement.closest('span[id]');
  if (!parentSpan) return;

  // Определяем язык кликнутого элемента
  const clickedLang = clickedElement.closest('[lang]')?.getAttribute('lang');
  // dg-node's reader uses path-based URLs (/mn1, /sn22.84:1.3, ...), not the legacy ?q= query
  // param this line was written for — searchParams.get('q') is always empty there. window.
  // _currentSlug (set by reader/megareader.js's buildSutta, the only place these .copyLink
  // spans get rendered) is the authoritative current id in that case.
  const suttaId = new URL(text, window.location.href).searchParams.get('q') || window._currentSlug || ''; // Уже в нижнем регистре

  // 1. Пали (с видимыми вариантами) + 2. кликнутый перевод + 3. остальные видимые переводы —
  // общая логика вынесена в getSegmentTextParts() выше (её же переиспользует "Абзац" в
  // reader/common.js).
  let textParts = getSegmentTextParts(parentSpan, clickedLang, clickedElement);

let textToCopy = textParts.join('\n\n')
  .replace(/✦/g, '')
  .replace(/  /g, '')
  .replace(/^ +/gm, '')  // Убирает все начальные пробелы в каждой строке
  .trim();

  // 4. Добавляем ID сутты и ссылку с дополнительными отступами
  if (suttaId) textToCopy += `\n\n${suttaId}`;

  if (text.includes('localhost') || text.includes('127.0.0.1')) {
    text = text.replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/gi, 'https://dhamma.gift'); // https: the app's own origin
  }

  // Link directly under the id — no blank line here (only quote→id gets one, see above).
  textToCopy += `\n${text}`;

 // console.log('Копируемый текст:', textToCopy);
  writeClipboard(textToCopy).then(ok => showBubbleNotification(ok ? getNotificationText() : copyFailedText()));
}

// The clipboard, or the old way where it is missing (http, an old WebView) or refused (the Android app's WebView: "Write
// permission denied"). Resolves with whether the text was copied.
function writeClipboard(text) {
  return (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => true, () => fallbackCopy(text));
}
function copyFailedText() {
  return dgUiLanguage() === 'ru' ? "Не удалось скопировать" : "Could not copy";
}

// Fallback для старых браузеров
function fallbackCopy(text) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { /* not allowed */ }
  document.body.removeChild(textarea);
  return ok;
}


// Скрыть share icon на production
// The SPA loads this file with the reader's scripts, long after DOMContentLoaded: listening for it alone meant the block
// below never ran - the long press / right click on a line's ✦ (copy that line's link) did nothing at all (owner
// 2026-11-04, Trello CeXBxDe7: «при долгом нажатии на невидимые ссылки было какое-то действие... пропало»). It runs now
// whenever the file arrives.
(function (init) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init(); })(function() {
  // the footer's «copy link» is gone from the page (owner 2026-11-17); the apps keep their built page until the next build
  // and take this file from the site, so it goes there now too
  document.getElementById('shareOnline')?.remove();



  let pressTimer = null;

  // Универсальная функция-обработчик, которая находит и копирует ссылку
  const handleLineLinkCopy = (event) => {
    // Ищем ближайший элемент .copyLink к месту клика/нажатия.
    const copyLinkTarget = event.target.closest('.copyLink');

    // Если клик был НЕ на элементе .copyLink, ничего не делаем и выходим.
    if (!copyLinkTarget) {
      return;
    }

    // Отменяем стандартное меню.
    event.preventDefault();

    // Находим родителя с ID.
    const anchorElement = copyLinkTarget.closest('[id]');
    if (!anchorElement) return;

    const copyLinkElem = copyLinkTarget;

    // ИЗМЕНЕНИЕ: Используем ID найденного родителя как хеш и приводим к нижнему регистру
    const hash = anchorElement.id.toLowerCase();

    // the line's address: from an old link's onclick, or worked out from the line (reader/common.js dgCopyLinkUrl)
    const onclickAttr = copyLinkElem.getAttribute('onclick') || '';
    const urlMatch = onclickAttr.match(/copyToClipboard\('([^']*)'\)/);
    const rawUrl = urlMatch && urlMatch[1] ? urlMatch[1] : (window.dgCopyLinkUrl ? window.dgCopyLinkUrl(copyLinkElem) : '');
    if (!rawUrl) return;

    const baseUrl = new URL(rawUrl, window.location.href);

    // ИЗМЕНЕНИЕ: Приводим параметр q к нижнему регистру перед копированием ссылки
    if (baseUrl.searchParams.has('q')) {
      baseUrl.searchParams.set('q', baseUrl.searchParams.get('q').toLowerCase());
    }

    let finalUrl = window.dgSegmentUrl(baseUrl.href, hash);

    if (finalUrl.includes('localhost') || finalUrl.includes('127.0.0.1')) {
      finalUrl = finalUrl.replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/gi, 'https://dhamma.gift');
    }

    writeClipboard(finalUrl).then(ok => {
      showBubbleNotification(!ok ? copyFailedText() : dgUiLanguage() === 'ru' ? "Ссылка скопирована" : "Link copied");
    });
  };

  // 1. Обработчик для правого клика мыши
  document.addEventListener('contextmenu', handleLineLinkCopy);

  // 2. Обработчики для долгого нажатия на сенсорных устройствах
  document.addEventListener('touchstart', (event) => {
    clearTimeout(pressTimer);
    if (event.target.closest('.copyLink')) {
      pressTimer = window.setTimeout(() => {
        handleLineLinkCopy(event);
        pressTimer = null;
      }, 500);
    }
  }, { passive: false });

  const clearLongPressTimer = () => {
    clearTimeout(pressTimer);
  };

  document.addEventListener('touchend', clearLongPressTimer);
  document.addEventListener('touchmove', clearLongPressTimer);
  document.addEventListener('touchcancel', clearLongPressTimer);

});
