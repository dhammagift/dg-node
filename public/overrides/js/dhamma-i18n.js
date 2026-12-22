// Общий движок интерфейсной локализации — вынесен из reader/reader-template.html,
// чтобы ридер и страница поиска (и в будущем — другие вкладки SPA) использовали
// один и тот же код, а не копии. Логика самого движка не менялась при переносе.
//
// Конфиг страницы задаётся через window.DHAMMA_LANG_CONFIG_PATTERN (например
// "/reader/lang_{lang}.json" или "/nodejs/res/lang_{lang}.json") — обязательно
// абсолютный путь, т.к. страницы могут отдаваться с нескольких URL.
//
// Опционально: window.DHAMMA_GLOBAL_LANG_CONFIG_PATTERN — второй, ОБЩИЙ для всех
// страниц конфиг (например "/assets/i18n/lang_global_{lang}.json"), с строками
// вроде "Закрыть"/"Настройки", которые не хочется дублировать в конфиге каждой
// страницы. Если переменная не задана — глобальный fetch просто пропускается
// (это и есть поведение ридера сегодня, ничего не ломается). Если глобальный
// fetch падает — не фатально: страница продолжает работать только со своим
// конфигом, без window.config.global.
window.DHAMMA_I18N = (() => {
  const TOKEN_PATTERN = /\{\{([A-Za-z0-9_.-]+)\}\}/g;
  const textTemplates = new WeakMap();
  let activeConfig = null;
  let activeLanguage = null;
  // English, for keys a translation does not have yet (lang_th.json lacks 14 of them).
  let fallbackConfig = null;

  function getValue(config, path) {
    return path.split(".").reduce((value, part) => {
      if (value === null || value === undefined) return undefined;
      return value[part];
    }, config);
  }

  function render(template, config) {
    return template.replace(TOKEN_PATTERN, (token, path) => {
      // A key missing from the translation used to throw and leave the whole subtree as raw
      // {{tokens}} (Thai: "Missing localization key: toolbar.aiModeLabel"); English text is better.
      let value = getValue(config, path);
      if (value === undefined && fallbackConfig) value = getValue(fallbackConfig, path);
      if (value === undefined) {
        // one forgotten key must not leave the rest of the page untranslated: its last word stands in
        console.error(`Missing localization key: ${path}`);
        return path.split(".").pop();
      }
      return String(value);
    });
  }

  function applyTextNode(node, config) {
    const savedTemplate = textTemplates.get(node);
    const template = savedTemplate ?? node.nodeValue;

    if (!template || !template.includes("{{")) return;
    if (!savedTemplate) textTemplates.set(node, template);

    const parent = node.parentElement;
    if (parent && (parent.tagName === "SCRIPT" || parent.tagName === "STYLE")) return;
    if (
      parent?.tagName === "TITLE" &&
      new URLSearchParams(window.location.search).has("q")
    ) {
      return;
    }

    node.nodeValue = render(template, config);
  }

  function replaceLanguageScript(script, source) {
    if (script.getAttribute("data-i18n-loaded-src") === source) return;

    const replacement = script.cloneNode(false);
    replacement.removeAttribute("src");
    replacement.setAttribute("data-i18n-loaded-src", source);
    replacement.async = false;
    replacement.src = source;
    script.replaceWith(replacement);
  }

  function applyElement(element, config) {
    for (const attribute of Array.from(element.attributes)) {
      if (!attribute.name.startsWith("data-i18n-")) continue;

      const targetAttribute = attribute.name.slice("data-i18n-".length);
      const value = render(attribute.value, config);

      if (element.tagName === "SCRIPT" && targetAttribute === "src") {
        replaceLanguageScript(element, value);
        return;
      }

      element.setAttribute(targetAttribute, value);
    }
  }

  function applySubtree(root, config) {
    if (!root) return;

    if (root.nodeType === Node.TEXT_NODE) {
      applyTextNode(root, config);
      return;
    }

    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) {
      return;
    }

    if (root.nodeType === Node.ELEMENT_NODE) {
      applyElement(root, config);
    }

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
    );

    let node = walker.nextNode();
    while (node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        applyElement(node, config);
      } else {
        applyTextNode(node, config);
      }
      node = walker.nextNode();
    }
  }

  function revealPage() {
    document.documentElement.classList.remove("i18n-loading");
    document.getElementById("anti-fouc")?.remove();
  }

  function configUrl(language, explicitUrl) {
    if (explicitUrl) return explicitUrl;

    const configuredUrl = window.DHAMMA_LANG_CONFIG_URLS?.[language];
    if (configuredUrl) return configuredUrl;

    if (window.DHAMMA_LANG_CONFIG_URL) {
      return window.DHAMMA_LANG_CONFIG_URL;
    }

    const pattern = window.DHAMMA_LANG_CONFIG_PATTERN || "lang_{lang}.json";
    return new URL(
      pattern.replace("{lang}", encodeURIComponent(language)),
      window.location.href
    ).toString();
  }

  function globalConfigUrl(language) {
    const pattern = window.DHAMMA_GLOBAL_LANG_CONFIG_PATTERN;
    if (!pattern) return null;
    return new URL(
      pattern.replace("{lang}", encodeURIComponent(language)),
      window.location.href
    ).toString();
  }

  async function fetchConfig(url) {
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) {
      throw new Error(
        `Unable to load localization config (${response.status} ${response.statusText})`
      );
    }
    return response.json();
  }

  async function fetchGlobalConfig(language) {
    const url = globalConfigUrl(language);
    if (!url) return undefined;
    try {
      return await fetchConfig(url);
    } catch (error) {
      console.error("Не удалось загрузить глобальный конфиг локализации:", error);
      return undefined;
    }
  }

  // The interface speaks Russian and English (owner 2026-10-31: «откуда у нас тайский язык в интерфейсе… я просто включил
  // тайские переводы»). A reading language beyond them - a Thai translation made the main one, ?lang=th - keeps the
  // interface in the language it had; the texts still come in the reading language (megareader.js READER_MODE.lang).
  const UI_LANGUAGES = ["ru", "en"];
  function uiLanguage(language) {
    if (UI_LANGUAGES.indexOf(language) !== -1) return language;
    if (UI_LANGUAGES.indexOf(activeLanguage) !== -1) return activeLanguage;
    let stored = null;
    try { stored = localStorage.getItem("dhammaLanguage"); } catch (_) { /* privacy mode */ }
    return UI_LANGUAGES.indexOf(stored) !== -1 ? stored : "en";
  }

  // Two switches in a row: the last one chosen wins, whichever answers first. An overtaken call resolves with the last one.
  let lastRun = 0, lastPromise = null;
  function setSiteLanguage(language, explicitUrl) {
    return (lastPromise = applyLanguage(language, explicitUrl, ++lastRun));
  }

  async function applyLanguage(language, explicitUrl, run) {
    if (!explicitUrl) language = uiLanguage(language);
    let config, globalConfig, englishConfig;
    try {
      [config, globalConfig, englishConfig] = await Promise.all([
        fetchConfig(configUrl(language, explicitUrl)),
        fetchGlobalConfig(language),
        language !== "en" && !explicitUrl ? fetchConfig(configUrl("en")).catch(() => null) : null
      ]);
      if (!globalConfig && language !== "en") globalConfig = await fetchGlobalConfig("en");
    } catch (error) {
      if (run !== lastRun) return lastPromise;
      // Нет конфига для запрошенного языка (например ?lang=de, пока нет lang_de.json) — раньше
      // это оставляло интерфейс с необработанными {{token}} вместо текста (fetchConfig бросает,
      // весь applySubtree ниже просто не вызывался). Откатываемся на английский — тот же дефолт,
      // что и для initialLanguage без ?lang= вообще, а не оставляем страницу сломанной.
      if (language !== "en" && !explicitUrl) {
        console.warn(`Нет конфига локализации для "${language}", откат на "en":`, error);
        return applyLanguage("en", undefined, run);
      }
      throw error;
    }
    if (run !== lastRun) return lastPromise;

    if (globalConfig) {
      config.global = globalConfig;
    }

    activeConfig = config;
    fallbackConfig = englishConfig || null;
    activeLanguage = config.locale?.code || language;

    applySubtree(document, config);

    if (config.locale?.htmlLang) {
      document.documentElement.lang = config.locale.htmlLang;
    }

    try {
      localStorage.setItem("dhammaLanguage", activeLanguage);
    } catch (_) {
      // Storage may be unavailable in privacy modes.
    }

    // The address follows the language chosen (owner 2026-11-05, Trello Se898lR3: «язык указанный в URL непобедим»): a
    // switch in the burger, Settings or a shortcut changed the interface, but ?lang=ru stayed in the address, so a reload,
    // a shared link or the next page went back to Russian. Only between interface languages - a reading language beyond
    // them (?lang=th, see uiLanguage) is the reader's to keep; the reader's own switch already writes it (megareader.js).
    try {
      const u = new URL(window.location.href);
      const q = u.searchParams.get("lang");
      if (q && q !== activeLanguage && UI_LANGUAGES.indexOf(q) !== -1 && UI_LANGUAGES.indexOf(activeLanguage) !== -1) {
        u.searchParams.set("lang", activeLanguage);
        history.replaceState(history.state, "", u.pathname + u.search + u.hash);
      }
    } catch (_) { /* no history API */ }

    revealPage();
    document.dispatchEvent(
      new CustomEvent("dhamma:languagechange", {
        detail: { language: activeLanguage, config }
      })
    );

    return config;
  }

  const observer = new MutationObserver(records => {
    if (!activeConfig) return;
    for (const record of records) {
      // #sutta holds the text itself (Pali + translations from /api/text), never UI {{tokens}};
      // re-walking a whole sutta on every open cost ~60 ms (dn16), several times that on weak phones.
      if (record.target.closest?.("#sutta")) continue;
      for (const node of record.addedNodes) {
        applySubtree(node, activeConfig);
      }
    }
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true
  });

  const queryLanguage = new URLSearchParams(window.location.search).get("lang");
  // Legacy PHP checked REQUEST_URI.startsWith("/ru") site-wide for language (config/translate.php);
  // dg-light.js's /ru middleware rewrites req.url server-side for ROUTING only (matching /:slug
  // etc.) — that rewrite never reaches the client, window.location is unaffected, so a visit to
  // a clean /ru/... URL (old bookmark, shared link) still needs its own client-side check here,
  // same pattern already used by window.notEn in settings.js.
  const pathLanguage = /^\/(ru|r|ml|mt)(\/|$)/.test(window.location.pathname) ? "ru" : null;
  let storedLanguage = null;
  try {
    storedLanguage = localStorage.getItem("dhammaLanguage");
  } catch (_) {
    // Storage may be unavailable in privacy modes.
  }

  // Fallback default is "en" (per user decision) — a visitor with no ?lang=, no /ru path, no
  // stored preference, and no data-default-lang override sees the English interface first.
  const initialLanguage =
    window.DHAMMA_LANG ||
    queryLanguage ||
    pathLanguage ||
    storedLanguage ||
    document.documentElement.dataset.defaultLang ||
    "en";

  window.setSiteLanguage = setSiteLanguage;
  window.DHAMMA_I18N_READY = setSiteLanguage(initialLanguage).catch(error => {
    console.error(error);
    revealPage();
    return null;
  });

  return {
    get language() {
      return activeLanguage;
    },
    get config() {
      return activeConfig;
    },
    ready: window.DHAMMA_I18N_READY,
    setLanguage: setSiteLanguage
  };
})();
