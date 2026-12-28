# Dhamma.gift — Node.js SPA Project

## Два проекта

Когда даешь обнолвения для тестов давай ссылку на скачивание апк или ссылки для тестов


**Оригинальный проект (PHP):**
- https://github.com/dhammagift/dg
- PHP приложение (index.php)
- Поиск + Ридер + История + Help + About на одной странице
- Традиционная архитектура (страницы, редиректы)

**Новый проект (Node.js SPA):**
- https://github.com/dhammagift/dg-node
- Single-Page Application (Express.js + JavaScript)
- Поиск и ридер в одном окне (SPA)
- Умная URL маршрутизация (`/keyword`, `/dn22:2.2`, `/dn22:2.2/kacchapa`)
- Единое модальное окно с вкладками (Settings + Compass + Help)

**Приложение (Capacitor):**
- https://github.com/dhammagift/dg-app-full
- Офлайн Android (iOS запланирован), UI генерируется из dg-node на сборке
- Раньше было папкой `mobile/` внутри dg-node — см. раздел «Приложение (dg-app-full)» ниже

---

## Прод: пути и symlinks

На проде старый (PHP, заморожен) репо лежит в `/var/www/html`, новый (dg-node) — в
`/var/www/dg-node-prod`, СНАРУЖИ DocumentRoot. Раньше он был подпапкой `/var/www/html/nodejs`, и
Apache по `Alias /old` отдавал `.env`, `configs/local/*`, `dg.db` и `.git` (issue #31); тест переехал
на `/var/www/dg-node-test` 2026-09-19, прод — 2026-09-25. Всё, что нужно dg-node из старого репо (ассеты,
`read/js/*` и т.п.), связано через **symlinks** — единый источник правды, без дублирования файлов
между репо; цели в `siteroot/` абсолютные (`/var/www/html/assets`), поэтому чекаут работает на
любой глубине.

**На этой Windows-машине эти symlinks могут не работать.** Локальный checkout (`core.symlinks=false`)
хранит их как обычные файлы с текстом пути вместо реальной ссылки (см. также аналогичный workaround
в легаси-репо `C:\soft\dg`), либо содержимое просто отсутствует на диске (например,
`siteroot/assets` в этом репо, symlink на `../../assets` в проде). Если что-то 404-ит локально
под `/assets/...` — это не обязательно баг: проверь `C:\soft\dg\assets\...` (легаси-репо) и,
если файл там есть, скопируй его в `siteroot/assets/...` (или `public/overrides/...`, если файл
переопределён локально) для паритета в dev — в проде оно и так резолвится через реальный symlink.
Уже так чинили: `svg/open-link.svg`, `svg/rotate-solid-full.svg`, `svg/trash-can-regular-full.svg`,
`common/history.html`, `img/read/favicon-black.png`, `js/jquery-ui.min.js`, `css/jquery-ui.min.css`.

---


по текущим задачам проверяй TODO и там отмечай сделанное перед пунктов добавляй done. в конец можешь дописывать нюансы и комменты через --- туду ведем по русски.



## Что это
Поиск и ридер текстов Пали-канона (SuttaCentral Bilara + переводы проекта DhammaGift).  
Нативное Android-приложение через **Capacitor + SQLite** — **не PWA и не TWA**, полноценный APK —
живёт в отдельном репозитории `dg-app-full` и собирает свой UI из этого.  
Веб-версия остаётся параллельно и навсегда.

---

## С чего начинать сессию

1. Этот файл (`CLAUDE.md`) — архитектура и правила
2. `dg-fastify.js` — сервер поиска (главный файл, прод, крутится под pm2 как `dg-prod`; читает
   `dg.db` — SQLite/FTS5, собирается `npm run build-search-db`). `dg-light.js`/`dblight.js`/
   `dg_db_light.json` — старый Express+grep сервер, **legacy, в проде не используется**,
   ничего его не require()'ит; оставлен в репо только как референс до архивации в `unused/`.
3. `search/index.html` — UI поиска (DataTables)
4. `reader/reader-template.html` — шаблон ридера

---

## Архитектура

### Целевая (финальная)
```
┌─────────────────────────────────────────┐
│  UI (один для web + Android)            │
│  ├── search/index.html — поиск           │
│  └── reader/         — ридер            │
├─────────────────────────────────────────┤
│  Data layer (зависит от платформы)      │
│  ├── Web:     Express/Fastify + SQLite  │
│  └── Android: тот же UI, свой SQLite    │
│               (dg-app-full, fetch-shim) │
└─────────────────────────────────────────┘
```

### Текущая (веб)
```
Запрос → grep по файлам → suttaId → читаем файлы по id → JSON-ответ
```

Никакого предварительного индекса файлов. Маппинг делается по id:
- `dir_path` из скелета → детерминированный путь к root/variant
- `find {langDir} -name "{suttaId}_*.json"` → переводы на лету

---

## Источники данных

### SC Bilara (SuttaCentral)
```
BASE/suttacentral.net/sc-data/sc_bilara_data/
├── root/pli/ms/          ← пали MS-издание (основной для поиска)
├── variant/pli/ms/       ← варианты MS
├── html/pli/ms/          ← HTML-разметка (хранится в скелете)
└── translation/
    ├── ru/               ← переводы по языкам
    ├── en/
    ├── de/ ...           ← SC поддерживает много языков
```

### DhammaGift offline
```
HOME/offline-data/dhammagift/
├── root/pli/
│   ├── bjt/             ← BJT-издание пали (для ридера, не для grep)
│   ├── vri/             ← VRI-издание
│   └── siam/            ← Siam-издание
├── ru/                  ← лучший рус. перевод (один на язык)
├── ru_other/            ← второй рус. перевод
├── en/                  ← лучший англ. перевод
├── en_other/
├── ai/                  ← AI-перевод
├── svEtc/               ← ПРОПУСКАТЬ при индексации
└── backups/             ← ПРОПУСКАТЬ при индексации
```

**Важно**: DhammaGift — проект по Дхамме, не переводоведческий.  
Один лучший перевод на язык, без множества авторов. Переводчик известен из имени файла.  
Формат имён файлов одинаковый с SC: `dn22_translation-ru-o.json`

### Издания пали (bjt/vri/siam)
- Используются только в **ридере** для сравнения изданий
- В grep **не включаются** (основной для поиска — ms из SC)
- Будут в `filePathsIndex.editions` когда потребуется ридеру

### Ридер: приоритет переводчиков и режимы (`reader/translator-priority.json`, `reader/mode-table.json`)

Физически оба файла лежат в `configs/reader/` (см. "Структура проекта" выше) — здесь и
далее по тексту они упоминаются по URL/логическому имени (`reader/...`), под которым их
фетчит клиент и который не менялся при переносе конфигов в `configs/`.

Для каждого языка `findTranslationFiles()` (`dg-light.js`) собирает кандидатов
из трёх мест:

- **SC** — `sc_bilara_data/translation/{lang}/*` (все переводчики SC).
- **DG-main** — `assets/texts/{lang}/` — "лучший перевод проекта"; сейчас
  пуст везде (нет контента ни локально, ни в offline-data репо) — появится,
  когда обновят offline-data, код уже готов его подхватить без правок.
- **DG-other** — `assets/texts/{lang}_other/` — "второе мнение" проекта.

Если один и тот же переводчик физически лежит в нескольких местах сразу
(бывает — `ru_sv`/`ru_khantibalo`/`ru_narinyanievmenenko` есть и в SC-зеркале,
и в DG-other), приоритет источника задан ПО ЯЗЫКУ (`SOURCE_PRIORITY` в
`dg-light.js`, от самого приоритетного к наименее):
```js
{ ru: ['dgmain', 'dgother', 'sc'], en: ['dgmain', 'sc', 'dgother'] }
```
Для `ru` — DG-other (кураторская подборка) важнее сырого SC-зеркала. Для
`en` — наоборот: SC хостит десятки признанных переводчиков, важнее
единственного DG-other (thanissaro). Раньше был race — SC и DG-other
читались параллельно (`Promise.all`) в общий объект, порядок записи не
гарантирован; теперь группы одного языка читаются последовательно в этом
порядке (разные языки — параллельно, их ключи не пересекаются).

Из найденных кандидатов один (или два, для `multiFor`) выбирается по
`reader/translator-priority.json`:
```json
{ "ru": ["ru_o", "ru_sv+edited+o", "ru_sv"], "en": ["en_o", "en_thanissaro"] }
```
**Подпись переводчика (`configs/reader/translators.json`) — только имя, одно для всех мест** (подпись
текста, Содержание, фильтр, окно переводов). Лицензии, ©, согласия и примечания — на странице условий
(`dg-docs`, `docs/user/policies.md`, EN и RU) или на странице переводчика; имя на неё ссылается
(владелец, 2026-12-28).

Языки без записи в этом файле (пока только ru/en описаны) — берут первого
попавшегося кандидата; хвост-фолбэк "не sujato" для `en` применяется, если
никто из списка не найден. Для новых языков в будущем: раз приоритетов нет,
`keys[0]` уже работает без правок кода — groundwork под много языков заложен
(колонки/поиск не завязаны на ровно ru+en). English-фолбэк для языков без
СВОЕГО перевода вообще (например будущий `th` без тайского переводчика) —
запланирован, но не реализован: текущий рендер на клиенте группирует
переводы по префиксу ключа языка (`th_*`), просто подставить `en_*` под
колонку `th` без явной пометки "это на самом деле английский" будет вводить
в заблуждение — нужна доработка рендера, не только сервера.

**Режимы ридера** — `reader/mode-table.json` (читают и сервер, и клиент). Режим — только ТИП
показа, язык он больше не кодирует (issue #6): язык — отдельно, `?lang=` (первый/основной) и
`?langs=` (набор колонок).
```json
{
  "single":     { "label": "Single" },
  "multi":      { "label": "Multi" },
  "memorize":   { "mnemonic": true, "label": "Memorize" },
  "devanagari": { "dualScript": true, "label": "Devanagari" }
}
```
- `single` — один перевод на языке `?lang=`; `multi` — несколько языков/переводчиков (набор из
  окна переводов или `?langs=`/`?translators=`); `memorize` — первые буквы пали + полный пали;
  `devanagari` — пали в выбранной письменности + латиница.
- Клиент шлёт в `/api/text/:suttaId` `mode=` + `lang=`/`langs=`/`translators=`; `columns` берёт
  из ответа сервера.
- Переключение — в бургере (`paintReaderModes()`, `search/js/home.js`) → `switchReaderMode()`;
  язык — `switchReadingLanguage()` (EN/RU), режим при этом не меняется. Выбранный режим
  запоминается (`localStorage.dgReaderMode`) и открывает следующий текст, если в адресе нет `?mode=`.
- Старые ключи из ссылок/закладок (`LEGACY_MODE_ALIASES`, `megareader.js`) переписываются в адресе:
  `st`→single+ru, `read`→single+en, `mt`→multi+ru, `ee`→multi+en, `ml`→multi+`langs=ru,en`,
  `multiTran`/`multiLang`→multi. Неизвестный ключ → `single`.

---

## Публикация от корня сайта (`siteroot/`)

Каждая запись (папка или symlink) в `siteroot/` автоматически монтируется как `/{имя}` при старте
сервера — новое имя требует рестарта, правки внутри уже смонтированной записи видны сразу. Явные
маунты выше по файлу (`spa`, `search`, `nodejs`, `reader`) побеждают одноимённую запись; `assets` —
намеренно: `public/overrides/` первый, `siteroot/assets` (легаси) запасной. Фильтр сканирования —
`d.isDirectory() || d.isSymbolicLink()` (`Dirent.isDirectory()` для symlink'а даёт false).
Не путать `configs/` (наши json) с `siteroot/config` (легаси symlink).

---

## Приложение (dg-app-full)

Офлайн-приложение (Capacitor, Android; iOS запланирован) живёт в отдельном репозитории —
**https://github.com/dhammagift/dg-app-full**. Раньше это была папка `mobile/` здесь; она
вынесена через `git subtree split` (история сохранена), а состояние этого репо до удаления
лежит в ветке `mobbak`.

**Почему вынесли.** Приложение дублировало сайт: 215 закоммиченных копий фронтенда в
`mobile/www/`, причём `mobile/www/index.html` копировался руками, без скрипта, и отстал от
`search/index.html` на 147 строк — из них осмысленных отличий было 4, остальные ~143 просто
не доехали до APK. Теперь `www/` там генерируется на сборке из чекаута ЭТОГО репо
(`build-page.js` + `build-assets.js`), в git не коммитится, и расходиться ему негде.

**Что это значит для правок здесь.** Ничего специального: приложение подтягивает
`search/index.html`, `reader/*`, `public/overrides/*` и конфиги из `configs/` само.
Версия dg-node, с которой оно собирается, закреплена файлом `DG_NODE_REF` в том репозитории.
Две вещи, о которых стоит знать при правке фронтенда:

- Ветки «только для приложения» помечены `window.dgOfflineReady` (`search/index.html:1787`,
  `:1975`, `:3724`, `public/overrides/js/quickModal.js`) — этот флаг выставляет только
  `src/app.js` в dg-app-full. На сайте он не определён.
- `build-page.js` там снимает регистрацию service worker и вставляет три `<script>` в начало
  `<head>`. Если структура `<head>` или блок регистрации SW в `search/index.html` заметно
  поменяется — сборка приложения упадёт с внятной ошибкой, а не соберёт молча битую страницу.

**Что осталось здесь — только данные.** База **одна** и та же, что у сайта:
`npm run build-search-db` → `dg.db` (корпус, FTS5 trigram, `vocab` — словарь словоформ для
подсказок, `meta` — `build_id`/`schema_version`, плюс `public/overrides/texts/sutta_words.txt`
для автоподсказок в поле). Затем `npm run publish-offline-db` сжимает ЭТУ ЖЕ базу в
`siteroot/mobile-data/dg.db.gz` и пишет `db-manifest.json`.

Раньше рядом жила вторая, урезанная база (`build-mobile-db.js` → `dg-mobile.db`, 510 МБ) —
её собирали отдельно, отдельно дописывали в неё `meta`, и сайт раздавал не то, с чем сам
работает. Владелец: «прод-базу нужно сразу собирать с нужной таблицей, чтобы была одна база,
а не две» и «база должна быть одна, идентична с продом». Сборщик среза удалён; всё, что делает
`publish-offline-db.js` — gzip готовой базы, никаких пересборок и дописываний.

Ещё раньше артефакт лежал в старой сборке приложения (`mobile/dist/*.db`, на тест-хосте —
симлинк `siteroot/mobile-data -> .offline-test`), и сайт раздавал то, что сам не собирал. Симлинк `siteroot/mobile-apk` (в удалённый `mobile/android/...`)
удалён как ненужный; `mobile/` в этом репозитории больше нет — исходники приложения живут в
`dg-app-full`.

**Как работает бэкенд приложения.** Сервера на устройстве нет и Node там нет.
`src/app.js` подменяет `window.fetch` до того, как любой другой скрипт страницы успеет сходить
в сеть, и отвечает на `/search`, `/api/text`, `/api/nav` из локального SQLite; всё остальное
проходит насквозь к обычным файлам. Фронтенд разницы не видит — он шлёт тот же
`fetch('/search?q=…')`, что и в вебе.

Требование, которое из этого следует и держится: **ответ `/search` должен быть идентичным
независимо от источника** (grep, `dg.db`/FTS5 или SQLite приложения) — иначе UI придётся
переписывать под каждый бэкенд.

---

## Правила

- **Сначала тест, потом прод.** Правку проверяем в `dg-node-test` (test.dhamma.gift), и, если всё
  ок, выкатываем в прод сами: `git pull --ff-only` + `pm2 restart dg-prod` в
  `/var/www/dg-node-prod` (владелец разрешил, 2026-09-16). Рестарт нужен не только ради нового
  кода: бандлы (`home-bundle.js`, `settings-bundle.js`) пересобираются при старте сервера.
  **Плюс `npm run build-offline`**, если менялись `core/search-core.js` или `public/offline/*`:
  офлайн-движок `public/offline/core-bundle.js` (+ `build-id.json`) в git не лежит, при старте не собирается, и `git pull`
  его не обновляет. 05.11 на проде он стоял с 5.10 (F1 — с 20.09), и офлайн-чтение в PWA падало
  (`core.principlesLineHtml is not a function`). Проверка: `node test/offline-parity.js` → `OFFLINE PARITY OK`.
- **`/var/www/ddg-ui` — исключение: тестовой копии у него нет.** Одна папка обслуживает и
  `dict.dhamma.gift`, и `dhamma.gift/dict/`, поэтому правка там видна в проде сразу — говорить об
  этом владельцу до правки.
- **UI в приложении: сначала мокап, потом сборка.** Сборка APK/AAB идёт через CI и занимает
  минуты — картинку «как будет» показывать до неё (владелец, 2026-09-16).
- **Коммитить пачкой, не на каждый чих.** Мелкие правки одной темы — один коммит после того, как
  они проверены вместе; не плодить по коммиту на каждую подсказку/строчку.
- **`configs/local/*.json` — обычные рабочие конфиги, но не для гита**: ключ Google TTS, Firebase
  web-конфиг, список допущенных к редактору переводов e-mail. В репозиторий они не попадают (ключ
  в публичном гите — утечка), на новой машине создаются руками; на боевой уже есть, `git pull` их
  не трогает (ignored).
- **В коде и приложениях — только имена сервисов, не серверов.** `f1`/`f2`/`f3.dhamma.gift` —
  физические машины, их не хардкодить в сайт и приложения. Для сервисов есть имена, которые
  переводятся в DNS (Cloudflare): `api.dhamma.gift` (сейчас → f3), `api2.dhamma.gift` (резерв озвучки,
  сейчас → f2). Переезд сервиса = смена DNS-записи, а не правка кода (владелец, 2026-10-09).
- Бекап перед изменением: `~/claudeBak/filename.ext`
- Тест API: `http://localhost:3000/search?q=kacchapa&scope=dhamma&langs=ru,en`
- Тест UI:  `http://localhost:8080/nodejs/res/?q=kacchapa&lb=1&la=2&scope=dhamma`
- Не трогать: `dg-heavy.js`, `cat_server*.js` — устаревшие
- Не трогать: `dg_db.json`, `dg_dbNEW.json` — тяжёлые версии под удаление
- `svEtc/` и `backups/` в offline-data — исключать из обхода

---

## Тест-ссылки (из глобальных правил)

6. в конце работы над задачей после твоих успешных тестов и пруфов в виде ответов сервера или скриншотлв если это UI. давай ссылки на проверку. на test.dhamma.gift/ чтобы я мог повторить что делал ты.  

## GitHub API из этого сервера (DSH и Claude Code)

- Токен: `GITHUB_TOKEN` в `/root/.secrets/tools.env` (права 600; там же остальные токены инструментов, ключи API — в `/root/.secrets/.env`). Fine-grained PAT `kv-server`, owner `dhammagift`,
  право **Issues: Read and write**, истекает **10.12.2026** — после ротации заменить `GITHUB_TOKEN` в `tools.env` (на f3 и F1).
- `gh` CLI не установлен (диск `/` бывал переполнен) — ходить через `curl`.
- Право на создание issue есть в репозиториях: `dg-node`, `dg-twa`, `dg-app-full`, `notApp`, `otrn`,
  `dgift_bot`, `dg-docs`, `ddg-ui`, `dictPlugin`. В остальных — только чтение.
- `git push/pull` идёт по SSH-ключу, токен для этого не нужен.

```bash
. /root/.secrets/tools.env; TOKEN=$GITHUB_TOKEN
curl -sS -X POST -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/vnd.github+json" -H "User-Agent: agent" \
  -d "$(python3 -c 'import json;print(json.dumps({"title":"Заголовок","body":open("docs/PLAN.md").read()}))')" \
  https://api.github.com/repos/dhammagift/dg-node/issues
```

- Токен также запускает GitHub Actions (`workflow_dispatch`) — все боты с этого сервера так собирают
  приложения. Тестовая сборка `dg-apps` без выкладки в сторы:
  `POST https://api.github.com/repos/dhammagift/dg-apps/actions/workflows/build-app.yml/dispatches`
  с `{"ref":"main","inputs":{"release":"none"}}` (для сайта с теста добавить
  `"online_origin":"https://test.dhamma.gift"`). Статус: `GET .../actions/runs?per_page=5`, APK —
  в артефактах прогона (`dg-app-full-apk-release-N`).
- Выкладка в сторы — поле `release`, по одному приложению: `dg` (Dhamma.Gift → Play alpha, закрытое тестирование, с 2026-10-08; словарь и Uposatha → тоже alpha),
  `dg-ios` (→ TestFlight), `dg-both` (оба, одним прогоном), `dict`/`dict-ios`, `uposatha`/`uposatha-ios`.
  Выкладка в сторы — только по явному «да» владельца. В production не продвигать — это делает владелец. Сборка ~15 мин (не час).
- **Тег в `dg-apps` — это релиз одного приложения**, а не просто сборка: Play (alpha) + TestFlight, сжигает versionCode. `dg-v*` или `v*` — Dhamma.Gift, `dict-v*` — словарь, `upo-v*` — Uposatha; другие теги ничего не запускают.
  Для теста тег не ставить.
- Ошибка `Resource not accessible by personal access token` = у токена нет `issues=write`.
- Проверка права без создания мусора: `POST /issues` с `{"title":""}` → `422` (право есть), `403` (нет).
- Токен не печатать, не коммитить, в чат не вставлять.

