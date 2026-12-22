// The Uposatha calendar as a page of its own (/uposatha-calendar), also embedded (?embed=1) in the docs page.
//
// Two schemes, kept apart, one switch ("By the suttas", on by default).
// By the suttas: six days a month, the 14th, 15th and 8th lunar days of each half. A day begins in the evening, so an
// Uposatha is dated by the EVENING it begins - the night of that date, then the day after - and its lunar day is the one in
// force at the dawn that follows (06:00 without a place), because its daytime lies there.
// Modern scheme: four days a month, the calendar dates of the new moon, first quarter, full moon and last quarter, each
// dated by the day it falls on; the lunar day is only a note, read at sunrise (06:00 without a place).
//
// A lunar day is the tithi: the Moon gains 12 degrees on the Sun per lunar day, 30 to a month; days 1-15 are the waxing
// half, 1-15 again the waning half (the 15th of the waning half is the new moon day). It begins and ends at the exact
// moment the angle crosses a multiple of 12 - not at midnight - and lasts 19-26 hours, so against the calendar dates the
// number sometimes jumps (a lunar day begins and ends between two readings: it is skipped) or stays (it repeats). Which
// lunar day a date is, is therefore read from the real Moon, never assumed. The moments come from astronomy-engine (a real
// ephemeris, minute accuracy, vendored in vendor/astronomy.browser.min.js) and are shown in the reader's own time zone; the
// place only fixes the sunrise and sunset, and is kept on the device, rounded to about a kilometre.
//
// URL: ?lang=ru|en  ?theme=dark|light  ?view=all  ?embed=1 (only the calendar; reports its height to the parent)
(function () {
  'use strict';
  var A = window.Astronomy;
  var DAY = 86400000;
  var params = new URLSearchParams(location.search);
  var embed = params.get('embed') === '1';
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function pad(n) { return ('0' + n).slice(-2); }
  function icon(id) { return '<svg class="ic"><use href="#i-' + id + '"/></svg>'; }

  // ---------- words ----------
  var T = {
    en: {
      pH: 'Structure of the night and day', sH: 'Other moon tools', sSub: 'The beginning and the end of a lunar day and the phases of the Moon are astronomical data. To check them or to see them another way, use astronomical apps and sites.', sSite: 'Website', sApps: 'Apps', sDev: 'For developers', tSoft: 'Other tools', helpUrl: '/docs/uposatha/', tocH: 'On this page', tSummary: 'Summary', tSuttas: 'Suttas on the topic', tCalendar: 'Calendar', tParts: 'Structure of the night and day', tKeys: 'Key suttas', pSub: 'Time% from sunrise to sunset is cut into three equal parts, and from sunset to sunrise likewise — conventionally, for illustration, for your place and the season.', pWho: 'This is how the arahants and other monks of the suttas spend these parts.', pDay: 'Day', pNight: 'Night', setPlace: 'set a place', noonL: 'Midday', pMid: '** SN 28.1 has no word majjhanhikasamaya, but describes this part of the day; the word itself: MN 79.', pFixed: '* The times are conventional: sunrise 06:00, sunset 18:00, roughly as in the Buddha\'s lands.', pPlace: '* Conventional: three equal parts from sunrise to sunset and from sunset to sunrise.',
      dayParts: [['Pubbaṇhasamaya', 'morning', 'The monks put on robes and go for alms (piṇḍapāta)', 'sn28.1:1.2'], ['Majjhanhikasamaya', 'middle of the day', 'Seclusion and practice, the day\'s meditation.**', 'sn28.1:1.4,mn79:17.2'], ['Sāyanhasamaya', 'evening', 'Coming out of seclusion: meeting and talking with the Teacher and the monks', 'sn28.1:2.1']], nightParts: [['Paṭhama yāma', 'first part', 'Practice: walking and sitting, cleansing the mind', 'mn53:10.3'], ['Majjhima yāma', 'middle part', 'The lion\'s posture: lying on the right side, mindful and aware', 'mn53:10.4'], ['Pacchima yāma', 'last part', 'Rising: walking and sitting practice again', 'mn53:10.5']],
      fSpecial: 'special', fGeneral: 'general', fRandom: 'random', slTitle: 'From the suttas', appTitle: 'The Uposatha app', appText: 'Reminders the day before, widgets on the home screen, works offline.', addCal: 'Add to calendar', subH: 'Subscribe', fileH: 'Or a file', calRemind: 'The reminder time and the days are taken from the reminder settings in the menu.', gUposatha: 'Uposatha settings', on: 'On', off: 'Off', fAll: 'All', sortKind: 'By kind', sortSutta: 'By sutta', showAll: 'Show all', readIt: 'Read', dayTag: function (d) { return d.map(function (n) { return n + 'th'; }).join(', ') + ' day'; },
      age: 'age', of30: 'of 30', from: 'from', left: 'left', dU: 'd', hU: 'h', mU: 'min',
      searchPh: 'Search: kacchapa, dn22…', searchGo: 'Search', tocTitle: 'Contents (Alt+2)', clear: 'Clear', tag: 'observance days', compass: 'Favorites / History', menu: 'Menu', theme: 'Theme', prev: 'Previous', next: 'Next', close: 'Close',
      h1: 'Uposatha', titleTag: 'Uposatha by the suttas', lead: 'The 14th, 15th and 8th lunar days of each half-month, as the suttas count them — six a month.', suttas: 'The suttas on Uposatha →',
      today: 'Today', change: 'change', tDates: 'By dates', tList: 'Uposatha days', tCal: 'Calendar', more: 'Three more months', todayBtn: 'Today',
      kH: 'Key suttas', kSub: 'Each “Read →” opens the sutta at the passage in question and highlights it.', kNow: 'Now open', kNew: 'Open in a new window',
      lic: 'Licences', mt: 'Multitool', lHome: 'Home', lToc: 'Contents', lDict: 'Dictionary', lMemo: 'Memorize & Meditate', lang: 'Language', themeH: 'Theme', dark: 'Dark', light: 'Light', auto: 'Auto',
      gCal: 'Calendar', subNote: 'The days for a year ahead, kept up to date by itself.', icsNote: 'Or a file, once: the next 12 months.', copyLink: 'Copy link',
      ics: 'Download .ics file', suttasL: 'The suttas on Uposatha', help: 'Help', share: 'Share', settingsL: 'Uposatha settings', settings: 'Settings',
      gPlace: 'Place & time', weekH: 'Week starts on', mon: 'Monday', sun: 'Sunday', tz: 'Time zone', hemi: 'Hemisphere', hemiD: 'how the moon is drawn', north: 'Northern', south: 'Southern',
      loc: 'Set a place or pick a city', locD: 'for the real sunrise and sunset; otherwise 18:00 and 06:00', myLoc: 'Use my location', city: 'or a city: Almaty…',
      locNone: 'Place not set: the fixed times are used.', locFinding: 'Locating…', locOk: 'Location', locForget: 'forget', locDenied: 'The location was not shared — the fixed times are used.',
      gCount: 'Counting', bySuttas: 'By the suttas', notBySuttas: 'NOT BY THE SUTTAS', bySuttasD: 'Off — the four moon-phase days',
      detail: 'Details', detailD: 'Off — the short form', allMoons: 'Moon of every day in the calendar',
      gRem: 'Reminders', remind: 'Remind me', adv: 'In advance', leads: [[0, 'when it begins'], [1, '1 hour'], [3, '3 hours'], [12, '12 hours'], [24, '1 day'], [48, '2 days']], days: 'Days',
      remNote: 'Notifications appear while this app is open or running in the background on your device. For reminders that arrive when it is fully closed, add the days to your phone\'s calendar.',
      themeBtn: 'Theme', gGen: 'General settings', gDg: 'DG Settings', bellLbl: 'Remind', bellOn: 'Reminders are on', partsG: 'Parts of the night and day', partsRemL: 'Remind at the start of each part', partsWhichL: 'Which parts', pDayS: 'Day', pNightS: 'Night', pBothS: 'Both', partsSnd: 'Sound of this reminder', partsVoice: 'Spoken name (Pali)', partsBody: function (m, d) { return m + ': ' + d; }, mealG: 'Meals', mealH: 'Meals', mealSub: 'Monks, and those who keep the Uposatha, eat in one part of the day: from dawn until midday. After midday and until dawn is <i>vikāla</i>, “the wrong time”. ',
      mealEat: function (noon, left) { return '<i>Kāla</i> — food is allowed. Midday at ' + noon + ' · until <i>vikāla</i>: ' + left; },
      mealVik: function (dawn, left) { return '<i>Vikāla</i> — until dawn at ' + dawn + ': ' + left; },
      noonBy: 'Count midday by', noonSunS: 'Sun', noonMidS: 'Middle of day', noonClockS: '12:00', noonWhat: 'Middle of the day: halfway between sunrise and sunset, the centre of the middle third.', noonChange: 'change', noonSun: 'the Sun (highest point)', noonMid: 'the middle of the day', noonClock: '12:00 by the clock', noonFixed: 'Without a place midday is 12:00 by the clock.',
      noonNote: 'The Vinaya says only “when midday has passed”, not how to find it. The Sun’s highest point is astronomical midday; the middle of the day is halfway between sunrise and sunset (almost the same); 12:00 by the clock can differ by an hour or more. Dawn here is taken as sunrise.',
 mealSet: 'Food (vikāla)', mealSumL: 'Show in the summary', mealRemL: 'Remind when the time for food ends', mealLead: 'In advance', mealLeads: [[0, 'when the time for food ends'], [15, '15 min before'], [30, '30 min before'], [45, '45 min before'], [60, '1 hour before'], [90, '1.5 hours before'], [120, '2 hours before']], mealDays: 'Days', mealDaysU: 'Uposatha days', mealDaysA: 'Every day', mealSnd: 'Sound of this reminder',
      twiFixed: 'Without a place the dawn is 06:00 and the dusk 18:00.', twiL: 'Dawn and dusk', twiNote: 'Twilight: the Sun 6, 12 or 18° below the horizon. Sets the borders of the day and the night.',
      locAutoL: 'Update my place automatically on opening', locAutoDay: 'Once a day', locAutoNote: 'Once a day, when the app opens, the place is found again, so the times follow you when you travel. It stays on this device.', twiO: { sun: 'Sunrise and sunset', civil: 'Civil (−6°)', nautical: 'Nautical (−12°)', astro: 'Astronomical (−18°)' },
      tstL: 'Test a reminder', tstKinds: { upo: 'Uposatha day', beg: 'The time for food begins', end: 'The time for food ends', parts: 'All 6 parts of the night and day, one by one' }, tst0: 'now', tst1: 'in 1 min', tstBlocked: 'The browser blocks notifications for this site: click the lock in the address bar, set Notifications to Allow, and try again.', tstNow: 'Sent now.', tst2: 'in 2 min', tstGo: 'Test',
      tstTitle: function (k) { return { upo: 'Uposatha (test)', beg: 'Time for food (test)', end: 'Vikāla soon (test)', parts: 'Parts (test)' }[k]; }, tstBody: 'A test reminder with the sound of this kind.', tstSet: function (at) { return 'It will come at ' + at + '.'; }, tstDenied: 'Notifications are not allowed.',
      testsOn: 'Test mode is on', testsOff: 'Test mode is off', testsG: 'Test reminders', testL: 'Test: show the state', testReal: 'as is', testTag: 'test',
      mealRemNow: 'Vikāla begins', mealRemZero: function (noon) { return 'Midday at ' + noon + ' — the time for food has ended.'; },
      mealBegL: 'Remind when the time for food begins', mealBegLeads: [[0, 'at dawn'], [-1, 'at sunrise'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before']],
      mealBegNow: 'Time for food', mealBegZero: function (dawn) { return 'Dawn at ' + dawn + ' — the time for food has begun.'; },
      mealBegSun: function (rise) { return 'Sunrise at ' + rise + ' — time for food.'; },
      mealBegTitle: 'Time for food soon', mealBegBody: function (dawn, lead) { return 'Dawn at ' + dawn + ' — the time for food begins in ' + (lead >= 60 ? (lead / 60) + ' h' : lead + ' min') + '.'; },
      mealRemTitle: 'Vikāla soon', mealRemBody: function (noon, lead) { return 'Midday at ' + noon + ' — the time for food ends in ' + (lead >= 60 ? (lead / 60) + ' h' : lead + ' min') + '.'; },
      logoTip: 'Home · change the language: long press or right click', rateUs: 'Rate Us', privacy: 'Privacy Policy', appVer: 'App version', siteVer: 'Site version', timeL: 'Time', ofMode: function (n, m, su) { return n + ' of ' + m + (su ? ' by the suttas' : ' modern'); }, placeQ: 'For exact moon phases and sun times, please share your location.', remQ: 'Remind you of the Uposatha days a day before?', remYes: 'Turn on', remNo: 'Not now', remSet: 'Settings', placeYes: 'Find my place', placeCity: 'Manually', placeLater: 'Later', advL: 'Advanced: twilight, place updates, time zone, hemisphere', ctxNoPlace: 'Place not set', ctxPlace: 'Your place', locRefresh: 'Update my location', locHere: 'by geo', navKeys: 'Suttas', navHome: 'Summary', navList: 'Uposathas', navCal: 'Calendar', navParts: 'Night–day', navSet: 'Settings',
      sound: 'Sound', soundNone: 'Silent', soundOwn: 'My own sound…', soundOwnNamed: 'My own: %', soundOwnChange: 'Change my sound…', missed: 'Missed reminder', soundFail: 'The sound was not set.', sounds: { vikala: 'Vinaya: what is vikāla (Pali)', gong: 'Gong', gong3: 'Gong 2', gong4: 'Gong 3', gong5: 'Gong 4', gong2: 'Gong 5', bell: 'Bell', 'ahara-short': 'Before food: MN 53, short (Pali)', 'ahara-full': 'Before food: MN 53, full (Pali)' },
      remAppNote: 'Reminders are scheduled on this device and arrive even when the app is closed.',
      remNext: function (when, what) { return 'Next reminder: ' + when + ' — ' + what; }, remNone: 'No reminder is due in the coming weeks.',
      remAdvL: 'Remind in advance', remDayL: 'Remind on the Uposatha day', remToday: 'Uposatha today', remNx: function (when) { return 'next: ' + when; },
      remDenied: 'Notifications are blocked for this site — allow them in the browser settings.', remUnsupported: 'This browser cannot show notifications.',
      remBody: function (when) { return 'begins ' + when; }, remSince: function (when) { return 'from ' + when; }, remIn: function (h) { return h === 0 ? 'The Uposatha begins' : h === 24 ? 'Uposatha tomorrow' : h === 48 ? 'Uposatha in 2 days' : h === 1 ? 'Uposatha in an hour' : 'Uposatha in ' + h + ' hours'; }, remTwo: function (when) { return 'Two Uposatha days: the 14th and the 15th. The first begins ' + when; },
      full: 'Full moon', newm: 'New moon', fullL: 'full moon', newL: 'new moon', illum: 'illuminated', ld: 'lunar day', of15: 'of 15', until: 'until', qn: ['1st', '2nd'],
      phases: ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'],
      tonight: 'The Uposatha begins this evening', tonightN: function (n) { return 'The ' + n + ' Uposatha begins this evening'; }, inL: 'in', next2: 'Next', inN: function (n) { return 'in ' + n + ' day' + (n > 1 ? 's' : ''); }, tomorrow: 'tomorrow', isToday: 'today',
      mornVal: function (d, tm) { return 'morning' + (tm ? ' (' + tm + ')' : ''); }, nightVal: function (d) { return 'night'; }, thDay: 'Day', startS: 'begins', endS: 'ends', eveT: function (tm) { return 'evening (' + tm + ')'; }, goingNow: 'in progress', kEnds: 'Ends', kBegins: 'Begins', kSpan: 'Observed', kLunar: 'Lunar day', kTime: 'Exact time',
      beginsVal: function (eve, sun) { return 'evening ' + eve + (sun ? ' (' + sun + ')' : ''); }, spanVal: function (night, day) { return 'night of ' + night + ' → day of ' + day; },
      sunrise: 'sunrise', sunset: 'sunset',
      lunarVal: function (tithi, age, nth, half, change) { return tithi + (age ? ' · ' + age : '') + ' (' + nth + ' · ' + half + ') · until ' + change; }, wax: 'waxing', wan: 'waning', nthHalf: function (n, h) { return n + ' · ' + h; },
      keptWith: function (nth) { return 'the ' + nth + ' day is skipped and kept with this date'; }, skipped: function (nth) { return nth + ' lunar day is skipped — it begins and ends between two readings'; },
      repeats: 'the same lunar day as the day before',
      modeS: 'by the suttas · 6 a month', modeM: 'modern · 4 a month', lgS: 'the evening an Uposatha begins', lgC: 'the day of the Uposatha, until the evening', lgS15: '15th (begins in the evening)', lgS814: '8th and 14th', lgM15: 'new / full moon', lgM8: 'quarters', lgT: 'today',
      cellHint: 'Tap a date for details.', pickDate: 'Tap a date',
      wds: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'], docs: '/docs/uposatha', linkCopied: 'Link copied', shareTitle: 'Uposatha', locale: 'en-GB',
    },
    ru: {
      pH: 'Структура ночи-дня', sH: 'Другие лунные инструменты', sSub: 'Начало и конец лунного дня и фазы Луны — это астрономические данные. Чтобы проверить их или увидеть по-другому, пользуйтесь астрономическими приложениями и сайтами.', sSite: 'Сайт', sApps: 'Приложения', sDev: 'Разработчикам', tSoft: 'Другие инструменты', helpUrl: '/ru/docs/uposatha/', tocH: 'На странице', tSummary: 'Сводка', tSuttas: 'Сутты по теме', tCalendar: 'Календарь', tParts: 'Структура ночи-дня', tKeys: 'Ключевые сутты', pSub: 'Время% от восхода до заката делится на три равные части, и от заката до восхода тоже — условно, для наглядности, для вашего места и сезона.', pWho: 'Так проводят эти части араханты и другие монахи в суттах.', pDay: 'День', pNight: 'Ночь', setPlace: 'задать место', noonL: 'Полдень', pMid: '** В СН 28.1 слова majjhanhikasamaya нет, но описана эта часть дня; само слово — МН 79.', pFixed: '* Время условное: восход 06:00, закат 18:00, примерно как там, где жил Будда.', pPlace: '* Условно: три равные части от восхода до заката и от заката до восхода.',
      dayParts: [['Pubbaṇhasamaya', 'утро', 'Монахи одеваются и идут за подаянием (пиндапата)', 'sn28.1:1.2'], ['Majjhanhikasamaya', 'середина дня', 'Уединение и практика, дневное пребывание.**', 'sn28.1:1.4,mn79:17.2'], ['Sāyanhasamaya', 'вечер', 'Выход из уединения: встреча и беседа с Учителем и монахами', 'sn28.1:2.1']], nightParts: [['Paṭhama yāma', 'первая часть', 'Практика: ходьба и сидение, очищение ума', 'mn53:10.3'], ['Majjhima yāma', 'средняя часть', 'Поза льва: лёжа на правом боку, осознанно', 'mn53:10.4'], ['Pacchima yāma', 'последняя часть', 'Вставание: снова ходьба и сидение', 'mn53:10.5']],
      fSpecial: 'особое', fGeneral: 'общее', fRandom: 'случайное', slTitle: 'Из сутт', appTitle: 'Приложение Uposatha', appText: 'Напоминания накануне, виджеты на экране, работает без сети.', addCal: 'В календарь', subH: 'Подписаться', fileH: 'Или файл', calRemind: 'Время напоминания и дни берутся из настроек напоминаний в меню.', gUposatha: 'Настройки упосатхи', on: 'Вкл', off: 'Выкл', fAll: 'Все', sortKind: 'По видам', sortSutta: 'По суттам', showAll: 'Показать все', readIt: 'Читать', dayTag: function (d) { return d.map(function (n) { return n + '-й'; }).join(', ') + ' день'; },
      age: 'возраст', of30: 'из 30', from: 'с', left: 'осталось', dU: 'д', hU: 'ч', mU: 'мин',
      searchPh: 'Поиск: kacchapa, dn22…', searchGo: 'Найти', tocTitle: 'Оглавление (Alt+2)', clear: 'Очистить', tag: 'дни соблюдения', compass: 'Избранное / История', menu: 'Меню', theme: 'Тема', prev: 'Назад', next: 'Вперёд', close: 'Закрыть',
      h1: 'Uposatha', titleTag: 'Упосатха по суттам', lead: '14-й, 15-й и 8-й лунные дни каждой половины месяца, как их считают сутты, — шесть в месяц.', suttas: 'Сутты об упосатхе →',
      today: 'Сегодня', change: 'изменить', tDates: 'По датам', tList: 'Упосатхи', tCal: 'Календарь', more: 'Ещё три месяца', todayBtn: 'Сегодня',
      kH: 'Ключевые сутты', kSub: 'Каждое «Читать →» открывает сутту на нужном месте и подсвечивает его.', kNow: 'Сейчас открыта', kNew: 'Открыть в новом окне',
      lic: 'Лицензии', mt: 'Мультитул', lHome: 'Главная', lToc: 'Оглавление', lDict: 'Словарь', lMemo: 'Памятование и Медитация', lang: 'Язык', themeH: 'Тема', dark: 'Тёмная', light: 'Светлая', auto: 'Авто',
      gCal: 'Календарь', subNote: 'Дни на год вперёд, обновляется сама.', icsNote: 'Или файлом, один раз: на 12 месяцев вперёд.', copyLink: 'Копировать ссылку',
      ics: 'Скачать файл .ics', suttasL: 'Сутты об упосатхе', help: 'Помощь', share: 'Поделиться', settingsL: 'Настройки упосатхи', settings: 'Настройки',
      gPlace: 'Место и время', weekH: 'Неделя начинается с', mon: 'Понедельника', sun: 'Воскресенья', tz: 'Часовой пояс', hemi: 'Полушарие', hemiD: 'как рисовать луну', north: 'Северное', south: 'Южное',
      loc: 'Задать место или выбрать город', locD: 'для настоящих восхода и заката; без него — 18:00 и 06:00', myLoc: 'Определить моё место', city: 'или город: Алматы…',
      locNone: 'Место не задано: используется фиксированное время.', locFinding: 'Определяю…', locOk: 'Место', locForget: 'забыть', locDenied: 'Место не передано — используется фиксированное время.',
      gCount: 'Счёт', bySuttas: 'По суттам', notBySuttas: 'НЕ ПО СУТТАМ', bySuttasD: 'Выкл — четыре дня лунных фаз',
      detail: 'Подробно', detailD: 'Выкл — короткая форма', allMoons: 'Луна каждого дня в календаре',
      gRem: 'Напоминания', remind: 'Напоминать', adv: 'Заранее', leads: [[0, 'в момент начала'], [1, 'за 1 час'], [3, 'за 3 часа'], [12, 'за 12 часов'], [24, 'за сутки'], [48, 'за 2 суток']], days: 'Дни',
      remNote: 'Уведомления приходят, пока приложение открыто или работает в фоне на вашем устройстве. Чтобы напоминание пришло и при полностью закрытом приложении, добавьте дни в календарь телефона.',
      themeBtn: 'Тема', gGen: 'Общие настройки', gDg: 'Настройки DG', bellLbl: 'Напоминать', bellOn: 'Напоминания включены', partsG: 'Части ночи и дня', partsRemL: 'Напоминать о начале каждой части', partsWhichL: 'Какие части', pDayS: 'День', pNightS: 'Ночь', pBothS: 'Обе', partsSnd: 'Звук этого напоминания', partsVoice: 'Произнесённое название (пали)', partsBody: function (m, d) { return m + ': ' + d; }, mealG: 'Приём пищи', mealH: 'Приём пищи', mealSub: 'Монахи и те, кто соблюдает упосатху, едят в одну часть дня: от зари до полудня. После полудня и до зари — <i>vikāla</i>, «неподходящее время». ',
      mealEat: function (noon, left) { return '<i>Kāla</i> — есть можно. Полдень в ' + noon + ' · до <i>vikāla</i>: ' + left; },
      mealVik: function (dawn, left) { return '<i>Vikāla</i> — до зари в ' + dawn + ': ' + left; },
      noonBy: 'Полдень считать по', noonSunS: 'Солнце', noonMidS: 'Середина дня', noonClockS: '12:00', noonWhat: 'Середина дня — ровно между восходом и закатом, центр средней трети дня.', noonChange: 'изменить', noonSun: 'Солнцу (высшая точка)', noonMid: 'середине дня', noonClock: '12:00 по часам', noonFixed: 'Без места полдень — 12:00 по часам.',
      noonNote: 'В Винае сказано лишь «когда полдень миновал», а как его определить — нет. Высшая точка Солнца — астрономический полдень; середина дня — ровно между восходом и закатом (почти то же самое); 12:00 по часам может отличаться на час и больше. Рассвет здесь принят за восход.',
 mealSet: 'Еда (vikāla)', mealSumL: 'Показывать в сводке', mealRemL: 'Напоминать об окончании времени еды', mealLead: 'Заранее', mealLeads: [[0, 'когда время еды закончится'], [15, 'за 15 мин'], [30, 'за 30 мин'], [45, 'за 45 мин'], [60, 'за 1 час'], [90, 'за 1,5 часа'], [120, 'за 2 часа']], mealDays: 'Дни', mealDaysU: 'Дни упосатхи', mealDaysA: 'Каждый день', mealSnd: 'Звук этого напоминания',
      twiFixed: 'Без места рассвет 06:00, закат 18:00.', twiL: 'Рассвет и закат', twiNote: 'Сумерки: Солнце на 6, 12 или 18° под горизонтом. Задаёт границы дня и ночи.',
      locAutoL: 'Обновлять место автоматически при входе', locAutoDay: 'Раз в день', locAutoNote: 'Раз в сутки при открытии место определяется заново, и время пересчитывается, когда вы переезжаете. Место остаётся только на этом устройстве.', twiO: { sun: 'Восход и закат', civil: 'Гражданские (−6°)', nautical: 'Навигационные (−12°)', astro: 'Астрономические (−18°)' },
      tstL: 'Проверить напоминание', tstKinds: { upo: 'День упосатхи', beg: 'Начало времени еды', end: 'Конец времени еды', parts: 'Все 6 частей ночи и дня по очереди' }, tst0: 'сейчас', tst1: 'через 1 мин', tstBlocked: 'Браузер блокирует уведомления для этого сайта: нажмите на замок в адресной строке, поставьте «Уведомления: Разрешить» и попробуйте снова.', tstNow: 'Отправлено сейчас.', tst2: 'через 2 мин', tstGo: 'Проверить',
      tstTitle: function (k) { return { upo: 'Упосатха (проверка)', beg: 'Время еды (проверка)', end: 'Скоро vikāla (проверка)', parts: 'Части (проверка)' }[k]; }, tstBody: 'Проверочное напоминание со звуком этого вида.', tstSet: function (at) { return 'Придёт в ' + at + '.'; }, tstDenied: 'Уведомления не разрешены.',
      testsOn: 'Режим проверки включён', testsOff: 'Режим проверки выключен', testsG: 'Проверка напоминаний', testL: 'Проверка: показать состояние', testReal: 'как есть', testTag: 'тест',
      mealRemNow: 'Наступает vikāla', mealRemZero: function (noon) { return 'Полдень в ' + noon + ' — время еды закончилось.'; },
      mealBegL: 'Напоминать о начале времени еды', mealBegLeads: [[0, 'на заре'], [-1, 'на рассвете'], [15, 'за 15 мин'], [30, 'за 30 мин'], [60, 'за 1 час']],
      mealBegNow: 'Время еды', mealBegZero: function (dawn) { return 'Заря в ' + dawn + ' — время еды началось.'; },
      mealBegSun: function (rise) { return 'Рассвет в ' + rise + ' — время еды.'; },
      mealBegTitle: 'Скоро время еды', mealBegBody: function (dawn, lead) { return 'Заря в ' + dawn + ' — время еды начнётся через ' + (lead >= 60 ? (lead / 60 + '').replace('.', ',') + ' ч' : lead + ' мин') + '.'; },
      mealRemTitle: 'Скоро vikāla', mealRemBody: function (noon, lead) { return 'Полдень в ' + noon + ' — время еды закончится через ' + (lead >= 60 ? (lead / 60 + '').replace('.', ',') + ' ч' : lead + ' мин') + '.'; },
      logoTip: 'Домой · сменить язык: долгое нажатие или правая кнопка', rateUs: 'Оценить приложение', privacy: 'Политика конфиденциальности', appVer: 'Версия приложения', siteVer: 'Версия сайта', timeL: 'Время', ofMode: function (n, m, su) { return n + ' из ' + m + (su ? ' по суттам' : ' по современной'); }, placeQ: 'Для точных лунных фаз и времени солнца нужно ваше местоположение.', remQ: 'Напоминать о днях упосатхи за сутки?', remYes: 'Включить', remNo: 'Не сейчас', remSet: 'Настроить', placeYes: 'Вкл. место', placeCity: 'Вручную', placeLater: 'Позже', advL: 'Дополнительно: сумерки, обновление места, часовой пояс, полушарие', ctxNoPlace: 'Место не задано', ctxPlace: 'Ваше место', locRefresh: 'Обновить моё место', locHere: 'по гео',  navKeys: 'Сутты', navHome: 'Сводка', navList: 'Упосатхи', navCal: 'Календарь', navParts: 'Ночь–день', navSet: 'Настройки',
      sound: 'Звук', soundNone: 'Без звука', soundOwn: 'Свой звук…', soundOwnNamed: 'Свой: %', soundOwnChange: 'Заменить мой звук…', missed: 'Пропущенное напоминание', soundFail: 'Звук не задан.', sounds: { vikala: 'Виная: что такое vikāla (пали)', gong: 'Гонг', gong3: 'Гонг 2', gong4: 'Гонг 3', gong5: 'Гонг 4', gong2: 'Гонг 5', bell: 'Колокол', 'ahara-short': 'Перед едой: МН 53, коротко (пали)', 'ahara-full': 'Перед едой: МН 53, полностью (пали)' },
      remAppNote: 'Напоминания ставятся на этом устройстве и приходят даже при закрытом приложении.',
      remNext: function (when, what) { return 'Ближайшее напоминание: ' + when + ' — ' + what; }, remNone: 'В ближайшие недели напоминаний нет.',
      remAdvL: 'Напомнить заранее', remDayL: 'Напомнить в день упосатхи', remToday: 'Сегодня упосатха', remNx: function (when) { return 'ближайшее: ' + when; },
      remDenied: 'Уведомления для сайта запрещены — разрешите их в настройках браузера.', remUnsupported: 'Этот браузер не умеет показывать уведомления.',
      remBody: function (when) { return 'начинается ' + when; }, remSince: function (when) { return 'с ' + when; }, remIn: function (h) { return h === 0 ? 'Упосатха началась' : h === 24 ? 'Упосатха завтра' : h === 48 ? 'Упосатха через 2 дня' : h === 1 ? 'Упосатха через час' : 'Упосатха через ' + h + (h % 10 >= 2 && h % 10 <= 4 && (h < 12 || h > 14) ? ' часа' : ' часов'); }, remTwo: function (when) { return 'Две упосатхи: 14-й и 15-й дни. Первая начинается ' + when; },
      full: 'Полнолуние', newm: 'Новолуние', fullL: 'полнолуние', newL: 'новолуние', illum: 'освещено', ld: 'лунный день', of15: 'из 15', until: 'до', qn: ['1-я', '2-я'],
      phases: ['Новолуние', 'Растущий серп', 'Первая четверть', 'Растущая Луна', 'Полнолуние', 'Убывающая Луна', 'Последняя четверть', 'Убывающий серп'],
      tonight: 'Упосатха начинается сегодня вечером', tonightN: function (n) { return 'Упосатха (' + n + ') начинается сегодня вечером'; }, inL: 'через', next2: 'Следующая', inN: function (n) { var m = n % 10, h = n % 100; return 'через ' + n + ' ' + (m === 1 && h !== 11 ? 'день' : m >= 2 && m <= 4 && (h < 12 || h > 14) ? 'дня' : 'дней'); }, tomorrow: 'завтра', isToday: 'сегодня',
      mornVal: function (d, tm) { return 'утро' + (tm ? ' (' + tm + ')' : ''); }, nightVal: function (d) { return 'ночь'; }, thDay: 'День', startS: 'начало', endS: 'конец', eveT: function (tm) { return 'вечер (' + tm + ')'; }, goingNow: 'идёт сейчас', kEnds: 'Конец', kBegins: 'Начало', kSpan: 'Упосатха', kLunar: 'Лунный день', kTime: 'Точное время',
      beginsVal: function (eve, sun) { return 'вечер ' + eve + (sun ? ' (' + sun + ')' : ''); }, spanVal: function (night, day) { return 'ночь ' + night + ' → день ' + day; },
      sunrise: 'восход', sunset: 'закат',
      lunarVal: function (tithi, age, nth, half, change) { return tithi + (age ? ' · ' + age : '') + ' (' + nth + ' ' + half + ') · до ' + change; }, wax: 'растущая', wan: 'убывающая', nthHalf: function (n, h) { return n + ' ' + h; },
      keptWith: function (nth) { return nth + ' день пропущен и соблюдается в эту дату'; }, skipped: function (nth) { return nth + ' лунный день пропущен — он начинается и кончается между двумя замерами'; },
      repeats: 'тот же лунный день, что и накануне',
      modeS: 'по суттам · 6 в месяц', modeM: 'современная · 4 в месяц', lgS: 'вечер, с которого начинается упосатха', lgC: 'день упосатхи, до вечера', lgS15: '15-й (начало вечером)', lgS814: '8-й и 14-й', lgM15: 'новолуние / полнолуние', lgM8: 'четверти', lgT: 'сегодня',
      cellHint: 'Нажмите на дату, чтобы увидеть подробности.', pickDate: 'Нажмите на дату',
      wds: ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'], docs: '/ru/docs/uposatha', linkCopied: 'Ссылка скопирована', shareTitle: 'Uposatha', locale: 'ru-RU',
    },
  };
  ['en', 'ru'].forEach(function (l) { Object.assign(T[l], window.UposathaCore.NAMES[l]); });
  var lang = (params.get('lang') || store('dhammaLanguage') || (navigator.language || 'en')).slice(0, 2) === 'ru' ? 'ru' : 'en';
  var t = T[lang];

  // Key suttas: {n} in the text is a "Read →" button for the n-th passage; every passage opens at its own segment.
  var PASSAGES = [
    ['an10.46:1.5', 'AN 10.46'], ['mn83:3.3', 'MN 83'], ['mn146:15.2', 'MN 146 · 14th|14-й'], ['mn146:27.2', 'MN 146 · 15th|15-й'],
    ['an3.37:1.3', 'AN 3.37 · 14th|14-й'], ['an3.37:1.5', 'AN 3.37 · 15th|15-й'], ['an3.37:1.1', 'AN 3.37 · 8th|8-й'],
    ['an3.70:2.3', 'AN 3.70 · three kinds|три вида'], ['an3.70:2.4', 'AN 3.70 · cowherd|пастух'], ['an3.70:3.1', 'AN 3.70 · Nigaṇṭha|ниганты'],
    ['an3.70:4.1', 'AN 3.70 · Noble One|Благородный'], ['an3.70:19.3', 'AN 3.70 · nights and days|ночь и день'],
    ['sn28.1:1.2', 'SN 28.1 · a monk\'s day|день монаха'], ['mn53:10.3', 'MN 53 · parts of the night|части ночи'], ['an3.70:19.1', 'AN 3.70 · like the arahants|подобно арахантам'], ['mn79:17.2', 'MN 79 · middle of the day|середина дня'],
    ['pli-tv-bu-vb-pc37:2.1.6', 'Pc 37 · vikāla|Пч 37 · викала'], ['mn70:2.1', 'MN 70 · not at night|не ночью'], ['mn66:6.6', 'MN 66 · the wrong time|неподходящее время'], ['mn65:4.1', 'MN 65 · Bhaddāli'], ['pli-tv-kd2:1.4.4', 'Kd 2 · the days|дни'],
  ];
  var KEYS = { // three questions; the suttas are the special and general ones of the slideshow
    en: [['How to keep it?', [
        ['AN 3.70', 'the Noble One\'s Uposatha {10} — like the arahants {14}; avoid the cowherd\'s and the Nigaṇṭha\'s Uposatha {7}.'],
        ['AN 10.46', 'do not skip: “it is your loss and misfortune”. {0}']]],
      ['On which days?', [
        ['AN 3.37', 'the 14th {4}, the 15th {5} and the 8th {6}: on these days the guardians of the world look who keeps the Uposatha.'],
        ['MN 83', 'the 14th, 15th and 8th of the half-month. {1}'],
        ['Kd 2', 'the Uposatha chapter of the Vinaya: the Buddha lets the monks gather on the 14th, 15th and 8th days of the half-month, as the other wanderers did. {20}']]],
      ['When to begin?', [
        ['AN 3.70', 'begin at night: night and day, “this night and day” {11}.'],
        ['MN 53', 'what is the night? The parts of the night — <i>paṭhama</i>, <i>majjhima</i>, <i>pacchima yāma</i> — and what a disciple does in each. {13}'],
        ['SN 28.1', 'what is the day? The parts of the day: a monk\'s day — alms in the morning, seclusion in the middle of the day, coming out in the evening. {12} The word majjhanhikasamaya is not there, but this is that part of the day.'],
        ['MN 79', 'the middle of the day itself: “the sun in the middle of the day” (<i>majjhanhikasamaya</i>) in a clear autumn sky. {15}'],
        ['MN 146', 'not by the phases of the moon alone: on the 14th it is not full {2}, on the 15th it is full {3}.', 'gap']]],
      ['More: about food', [
        ['MN 65', 'the Buddha to the monk Bhaddāli: “eat one part of the meal in the place where you’re invited, and bring the rest back to eat” — later, but still before midday. {19}'],
        ['Pc 37', '<i>vikāla</i> is “when midday has passed, until dawn” — a rule for monks. {16}'],
        ['MN 66', 'the monks give up the meal at the wrong time of day, and of night. {18}'],
        ['MN 70', 'abstaining from eating at night. {17}']]]],
    ru: [['Как соблюдать?', [
        ['АН 3.70', 'упосатха Благородных {10} — подобно арахантам {14}; избегать упосатхи пастуха и ниганты {7}.'],
        ['АН 10.46', 'не пропускать: «это ваша потеря и неудача». {0}']]],
      ['В какие дни?', [
        ['АН 3.37', '14-й {4}, 15-й {5} и 8-й {6}: в эти дни стражи мира смотрят, кто соблюдает упосатху.'],
        ['МН 83', '14-й, 15-й и 8-й дни половины месяца. {1}'],
        ['Кхандхака 2', 'глава об упосатхе в Винае: Будда позволяет монахам собираться в 14-й, 15-й и 8-й дни половины месяца, как собирались и другие странники. {20}']]],
      ['Когда начинать?', [
        ['АН 3.70', 'начинать ночью: ночь и день, «эту ночь и этот день» {11}.'],
        ['МН 53', 'что такое ночь? Части ночи — <i>paṭhama</i>, <i>majjhima</i>, <i>pacchima yāma</i> — и что делает в каждой ученик. {13}'],
        ['СН 28.1', 'что такое день? Части дня: день монаха — подаяние утром, уединение в середине дня, выход вечером. {12} Слова majjhanhikasamaya там нет, но это именно эта часть дня.'],
        ['МН 79', 'сама середина дня: «солнце в середине дня» (<i>majjhanhikasamaya</i>) в ясном осеннем небе. {15}'],
        ['МН 146', 'не только по фазам луны: на 14-й она неполная {2}, на 15-й — полная {3}.', 'gap']]],
      ['Дополнительно: про еду', [
        ['МН 65', 'Будда монаху Бхаддали: «съешь часть там, куда тебя пригласили, и часть [еды] забери с собой, чтобы поесть [после, но до полудня]». {19}'],
        ['Пч 37', '<i>vikāla</i> — «когда полдень миновал, до восхода зари»; правило для монахов. {16}'],
        ['МН 66', 'монахи отказываются от еды в неподходящее время дня и ночи. {18}'],
        ['МН 70', 'воздерживаться от еды ночью. {17}']]]],
  };

  // ---------- state ----------
  var detected = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  var SOUTHERN_ZONE = /^(Australia|Antarctica)\/|^Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Apia|Noumea|Tahiti|Port_Moresby)|^Africa\/(Johannesburg|Maseru|Mbabane|Windhoek|Harare|Lusaka|Maputo)|^America\/(Sao_Paulo|Argentina|Buenos_Aires|Santiago|Lima|La_Paz|Asuncion|Montevideo)/;
  var TWI = { sun: null, civil: -6, nautical: -12, astro: -18 }; // read by state.twi below: it has to exist before `state` (a stored twilight choice threw a TypeError at load)
  // A zone stored with a place the phone found (no name: a city picked from the list has one) was such a nearest-of-a-list guess:
  // forgotten, the phone's own zone is followed (owner 2026-11-07: «через минуту» showed a time half an hour behind his clock).
  try { var placeL = JSON.parse(store('dgUposathaLoc') || 'null'); if (placeL && !placeL.name && store('dgUposathaTz')) localStorage.removeItem('dgUposathaTz'); } catch (e) { /* a broken stored place */ }
  var state = {
    tz: store('dgUposathaTz') || detected,
    south: null,
    ref: store('dgUposathaSutta') === '0' ? 6 : 18, // by the suttas (default): the evening of the date itself (sunset, or 18:00); the modern scheme: the morning (sunrise, or 06:00)
    lite: store('dgUposathaLite') !== '0', // the short view is the default
    allMoons: store('dgUposathaAllMoons') === '1', // the calendar shows the moon of every day, not only of the Uposathas (off by default)
    screen: params.get('view') === 'all' ? 'cal' : (function () { var v = store('dgUposathaView'); return v === 'cal' || v === 'list' ? v : 'dates'; })(), // the first view is the table by dates
    months: 3, calOff: 0, selected: (function () { var d = params.get('day'); return /^\d{4}-\d\d-\d\d$/.test(d || '') ? d : null; })(), // ?day=YYYY-MM-DD: the widget opens the calendar on that day,
    twi: (function () { var v = store('dgUposathaTwi'); return v && v in TWI ? v : 'sun'; })(),
    tests: (function () { var q = params.get('tests'); if (q === '1' || q === '0') store('dgUposathaTests', q); return store('dgUposathaTests') === '1'; })(), // the tests of the settings are hidden: ?tests=1 shows them, ?tests=0 hides, seven taps on the app version too
    fake: (function () { var v = store('dgUposathaFake'); return v === 'kala' || v === 'vikala' ? v : ''; })(),
    meal: (function () { var d = { sum: true, rem: false, lead: 30, days: 'upo', snd: 'vikala', beg: false, begLead: 0, begSnd: 'ahara-short' }; try { var v = JSON.parse(store('dgUposathaMeal')); if (v) for (var k in d) if (k in v) d[k] = v[k]; } catch (e) { /* defaults */ } return d; })(),
    parts: (function () { var d = { rem: false, which: 'day', days: 'upo', snd: 'voice' }; try { var v = JSON.parse(store('dgUposathaParts')); if (v) for (var k in d) if (k in v) d[k] = v[k]; } catch (e) { /* defaults */ } return d; })(),
    noon: (function () { var v = store('dgUposathaNoon'); return /^(sun|mid|clock)$/.test(v || '') ? v : 'sun'; })(),
    loc: (function () { try { return JSON.parse(store('dgUposathaLoc')); } catch (e) { return null; } })(),
    locAuto: store('dgUposathaLocAuto') === '1', // find the place again once a day; only when the reader turns it on (device-only, like the place)
    locMsg: '',
    rem: (function () { var d = { on: false, lead: 24, day: false, dayAt: '06:00', d8: true, d14: true, d15: false, sound: 'gong', ownChannel: '', ownName: '' }; /* on + lead: ahead of the evening it begins; day + dayAt: on the Uposatha day itself, by the clock */ try { var v = JSON.parse(store('dgUposathaRemind')); if (v) for (var k in d) if (k in v) d[k] = v[k]; } catch (e) { /* defaults */ } return d; })(),
    remMsg: '',
  };
  var hemi = store('dgUposathaHemisphere');
  state.south = hemi ? hemi === 'south' : SOUTHERN_ZONE.test(state.tz);
  var sutta = function () { return state.ref === 18; };
  // The manifest is asked for with the page's time zone, language and scheme: the server writes the next Uposatha days into its
  // shortcuts for them (core/uposatha-shortcuts.js). The place is not sent. The app is the same one: its "id" is in the manifest.
  (function () { var l = document.querySelector('link[rel="manifest"]'); if (l) l.href = '/uposatha-calendar.webmanifest?tz=' + encodeURIComponent(state.tz) + '&lang=' + lang + (sutta() ? '' : '&su=0'); })();
  var ZONE_COORDS = window.DG_ZONE_COORDS || {};
  var zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : Object.keys(ZONE_COORDS);
  if (zones.indexOf(detected) === -1) zones = [detected].concat(zones);
  if (zones.indexOf(state.tz) === -1) zones = [state.tz].concat(zones);
  // the first day of the week: chosen in the menu; until then Monday for Russian, Sunday for English
  var weekPref = store('dgUposathaWeek');
  function firstDay() { return weekPref === '0' || weekPref === '1' ? +weekPref : (lang === 'ru' ? 1 : 0); }
  var UPOSATHA = [8, 14, 15, 23, 29, 30]; // tithi numbers of the 8th, 14th, 15th of the waxing half, then of the waning half

  // ---------- the Moon and the Sun (the calculation lives in uposatha-core.js, shared with the calendar feed) ----------
  var C = window.UposathaCore;
  // Dawn and dusk by a chosen definition: the Sun's upper limb at the horizon (sunrise / sunset), or the Sun 6 / 12 / 18 degrees below it (civil, nautical, astronomical twilight)
  var localDay = C.localDay, zonedToUtc = C.zonedToUtc, sunEvent = C.sunEvent, tithiAt = C.tithiAt, dayNo = C.dayNo, ymdAdd = C.ymdAdd;
  function edge(kind, y, m, d, tz, obs) { // the dawn / dusk of the day by the chosen definition; the sunrise / sunset where the Sun does not reach that depth
    var alt = TWI[state.twi];
    if (obs && alt != null) { var r = A.SearchAltitude('Sun', obs, kind === 'rise' ? 1 : -1, zonedToUtc(y, m, d, 0, tz), 1, alt); if (r) return r.date; }
    return sunEvent(kind, y, m, d, tz, obs);
  }
  // Aruṇa, the dawn of the meals (Pc 37: vikāla lasts "until the dawn comes up"), apart from the borders of the day: the Sun 6° below
  // the horizon (sunrise where it does not get that low); without a place 05:50.
  function aruna(y, m, d, tz, obs) {
    if (obs) { var r = A.SearchAltitude('Sun', obs, 1, zonedToUtc(y, m, d, 0, tz), 1, -6); if (r) return r.date; var s = sunEvent('rise', y, m, d, tz, obs); if (s) return s; }
    return new Date(zonedToUtc(y, m, d, 6, tz).getTime() - 600000);
  }
  var dsCache = {}; // the same days for the same settings are worked out once (every tap repaints the page)
  function dataset(from, to) {
    var key = [from, to, state.tz, sutta(), state.loc && state.loc.lat, state.loc && state.loc.lon].join('|');
    if (!dsCache[key]) { var ks = Object.keys(dsCache); if (ks.length > 8) delete dsCache[ks[0]]; dsCache[key] = C.dataset(from, to, { tz: state.tz, sutta: sutta(), loc: state.loc }); }
    return dsCache[key];
  }

  // ---------- drawing ----------
  // The moon as an emoji (index 0..7 = new, waxing crescent, first quarter, waxing gibbous, full, waning gibbous, last quarter,
  // waning crescent); the lit side flips in the Southern Hemisphere.
  var MOON_N = ['\uD83C\uDF11', '\uD83C\uDF12', '\uD83C\uDF13', '\uD83C\uDF14', '\uD83C\uDF15', '\uD83C\uDF16', '\uD83C\uDF17', '\uD83C\uDF18'];
  var MOON_S = ['\uD83C\uDF11', '\uD83C\uDF18', '\uD83C\uDF17', '\uD83C\uDF16', '\uD83C\uDF15', '\uD83C\uDF14', '\uD83C\uDF13', '\uD83C\uDF12'];
  // The moon is <dg-moon> (dg-moon.js: the NASA photo with a shadow for the phase); i is the eighth of the cycle, f the exact phase (0 new .. 0.5 full) when it is known.
  // A tap on a big one plays one full cycle of phases and stops at the current one.
  function moon(i, cls, f) { return '<dg-moon class="' + cls + '" phase="' + (f == null ? i / 8 : f.toFixed(4)) + '"' + (state.south ? ' south' : '') + ' glow aria-hidden="true"></dg-moon>'; }
  // ?moon=1 (a tap on the Uposatha widget's first layer): once the moon is on the screen, the cycle of phases plays once
  function playMoon() { var m = document.querySelector('#up-hero dg-moon') || document.querySelector('#t-moon dg-moon'); if (m && m.animateTo && !m.__spin) { m.__spin = true; m.animateTo(parseFloat(m.getAttribute('phase')) || 0, { cycles: 1, duration: 2000 }).then(function () { m.__spin = false; }); } }
  if (params.get('moon') === '1') window.addEventListener('load', function () { setTimeout(playMoon, 1000); });
  document.addEventListener('click', function (e) {
    var m = e.target.closest && e.target.closest('dg-moon.moon:not(.mi)');
    if (m && m.animateTo && !m.__spin) { m.__spin = true; m.animateTo(parseFloat(m.getAttribute('phase')) || 0, { cycles: 1, duration: 2000 }).then(function () { m.__spin = false; }); }
  });
  // The shape each Uposatha day is drawn with: the 8th a quarter, the 14th the last not-yet-full (or not-yet-new) shape, the 15th
  // the full moon in the waxing half and the new moon in the waning one.
  function dayPhaseI(waxing, n) { return waxing ? (n === 8 ? 2 : n === 14 ? 3 : 4) : (n === 8 ? 6 : n === 14 ? 7 : 0); }
  function rowI(r) { return sutta() ? dayPhaseI(r.names[0] <= 15, dayNo(r.names[0])) : [0, 2, 4, 6][r.phase]; }
  function halfName(tithi) { return C.halfName(t, tithi); }
  function nameOf(r) { return C.nameOf(t, r, sutta()); }

  // Formatters for the chosen zone; the "UTC" ones are for calendar dates, which have no zone.
  function formats() {
    var tz = state.tz, L = t.locale;
    return {
      dm: new Intl.DateTimeFormat(L, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }),
      dateLong: new Intl.DateTimeFormat(L, { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      longUtc: new Intl.DateTimeFormat(L, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      eve: new Intl.DateTimeFormat(L, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'long' }),
      day: new Intl.DateTimeFormat(L, { timeZone: 'UTC', day: 'numeric' }),
      wd: new Intl.DateTimeFormat(L, { timeZone: 'UTC', weekday: 'short' }),
      week: new Intl.DateTimeFormat(L, { timeZone: 'UTC', day: 'numeric', month: 'short' }),
      month: new Intl.DateTimeFormat(L, { timeZone: 'UTC', month: 'long', year: 'numeric' }),
      hm: new Intl.DateTimeFormat(L, { timeZone: tz, hour: '2-digit', minute: '2-digit' }),
      stamp: new Intl.DateTimeFormat(L, { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit' }),
      remWhen: new Intl.DateTimeFormat(L, { timeZone: tz, weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }),
    };
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function line(k, v, grey) { return '<span class="ln' + (grey === 'soft' ? ' soft' : grey ? ' grey' : '') + '">' + (k ? '<span class="k">' + esc(k) + ':</span> ' : '') + esc(v) + '</span>'; }
  // The moment that marks an Uposatha day: the 15th is the full moon (waxing half) or the new moon (waning half), the 8th the
  // quarter (half lit). The 14th has none. The hero shows it under the same name the list's detail lines use.
  function phaseOf(r) {
    if (!r || !sutta()) return null;
    if (r.fullMoon) return { label: t.fullL, pct: 100, at: r.fullMoon };
    if (r.newMoon) return { label: t.newL, pct: 0, at: r.newMoon };
    var i = r.names.map(dayNo).indexOf(8);
    if (i < 0) return null;
    var w = r.names[i] <= 15 ? 90 : 270, q = A.SearchMoonPhase(w, new Date(r.at.getTime() - 3 * DAY), 8);
    return q ? { label: t.events[w === 90 ? 1 : 3], pct: 50, at: q.date } : null;
  }
  function notesOf(r, F) {
    var n = [];
    if (!sutta()) return n; // the modern scheme's line is the exact time of the phase
    function at(label, pct, d) { return label + ' ' + pct + '% · ' + F.stamp.format(d); } // the moment when the Moon is that lit, with its weekday: it is often the next date
    var p = phaseOf(r); // the lines up to here are the moments of the phases: they are the point of the line, not a grey note
    if (p) n.push(at(p.label.toLowerCase(), p.pct, p.at));
    n.nPhase = n.length;
    r.keptWith.forEach(function (x) { n.push(t.keptWith(t.nth(dayNo(x)))); });
    r.skipped.forEach(function (x) { if (r.keptWith.indexOf(x) === -1) n.push(t.skipped(t.nth(dayNo(x)))); });
    if (r.repeats) n.push(t.repeats);
    return n;
  }
  // The age of the Moon (the time since the new moon) at a moment: "15 d 22 h". Memoised by the minute: a list asks for it for every row.
  var ageMemo = {};
  function ageAt(d) {
    var k = lang + Math.floor(d.getTime() / 60000); if (k in ageMemo) return ageMemo[k];
    var n = A.SearchMoonPhase(0, new Date(d.getTime() - 30 * DAY), 40), ms = n ? d - n.date : null;
    return (ageMemo[k] = ms == null || ms < 0 ? '' : Math.floor(ms / 864e5) + ' ' + t.dU + ' ' + Math.floor(ms % 864e5 / 36e5) + ' ' + t.hU);
  }
  // The lunar day of a row: short (the number and the half) when the details are off; with the age of the Moon at that moment, the place in the half and the end of the day when they are on.
  function lunarLine(r, F) {
    var half = r.tithi <= 15 ? 0 : 1;
    if (state.lite) return String(r.tithi); // the real lunar day is always shown: the name of the day (8th, 14th, 15th) is the Uposatha's, this one is the Moon's
    return t.lunarVal(r.tithi, ageAt(r.phaseAt || r.at), t.nth(r.day), t.halvesOf[half], F.stamp.format(r.ends.date));
  }
  // The notes as lines: the moments of the phases in the normal colour, the rest grey.
  function noteLines(r, F) { var n = notesOf(r, F), h = ''; n.forEach(function (x, i) { h += line('', x, i >= (n.nPhase || 0)); }); return h; }
  // The lines under a date: when it begins and how long it is observed (by the suttas) or the exact moment (modern), and in grey
  // the lunar day that is really in force, for information and checking.
  function endOf(r, obs) { return (obs && sunEvent('set', r.y, r.m, r.d + 1, state.tz, obs)) || zonedToUtc(r.y, r.m, r.d + 1, 18, state.tz); } // when the Uposatha of the suttas ends
  function infoHtml(r, F) {
    var h = '';
    if (sutta()) {
      var eve = F.eve.format(Date.parse(r.ymd)), after = F.eve.format(Date.parse(r.ymd) + DAY);
      h += line(t.kBegins, t.eveT((r.refKind === 'sunset' ? t.sunset + ' ' : '') + F.hm.format(r.at)));
      // the end: the evening after the day of the Uposatha (the sunset, or 18:00); the short view of the list says only the beginning and the end
      var eo = state.loc ? new A.Observer(state.loc.lat, state.loc.lon, 0) : null, endAt = endOf(r, eo);
      h += line(t.kEnds, t.eveT((eo && sunEvent('set', r.y, r.m, r.d + 1, state.tz, eo) ? t.sunset + ' ' : '') + F.hm.format(endAt))); // the dates are in the cells of the row
      h += line(t.kSpan, t.spanVal(eve, after)).replace('class="ln"', 'class="ln spanl"');
    } else {
      var dd = F.eve.format(Date.parse(r.ymd)), mo = state.loc ? new A.Observer(state.loc.lat, state.loc.lon, 0) : null, sr = mo && sunEvent('rise', r.y, r.m, r.d, state.tz, mo);
      h += line(t.kBegins, t.mornVal(dd, sr ? F.hm.format(sr) : ''));
      h += line(t.kEnds, t.nightVal(dd));
      if (r.phaseAt) h += line(t.kTime, F.stamp.format(r.phaseAt), true);
    }
    h += line(t.kLunar, lunarLine(r, F), state.lite ? 'soft' : true);
    h += noteLines(r, F);
    return h;
  }

  // ---------- the page ----------
  function applyLang() {
    document.documentElement.lang = lang;
    Array.prototype.forEach.call(document.querySelectorAll('[data-t]'), function (e) { var v = t[e.getAttribute('data-t')]; if (typeof v === 'string') e.innerHTML = v; });
    Array.prototype.forEach.call(document.querySelectorAll('#wordmark, .up-shell-logo'), function (e) { e.title = t.logoTip; });
    Array.prototype.forEach.call(document.querySelectorAll('[data-tt]'), function (e) { var v = t[e.getAttribute('data-tt')]; if (typeof v === 'string') { e.title = v; e.setAttribute('aria-label', v); } });
    Array.prototype.forEach.call(document.querySelectorAll('[data-tp]'), function (e) { e.placeholder = t[e.getAttribute('data-tp')] || ''; });
    (function () { // the hint of the input: Uposatha key words and suttas, two words and a reference at random (all of them find something)
      var words = ['uposatha', 'uposathaṃ', 'cātuddasī', 'pannarasī', 'aṭṭhamī', 'aṭṭhaṅgasamannāgataṃ', 'pāṭimokkha', lang === 'ru' ? 'пастух' : 'cowherd', lang === 'ru' ? 'упосатха' : 'Uposatha'];
      var refs = ['an3.70', 'an3.37', 'an10.46', 'mn83', 'mn146', 'sn28.1', 'mn53', 'mn79'];
      function pick(a, n) { var b = a.slice(), o = []; while (n-- > 0) o.push(b.splice(Math.floor(Math.random() * b.length), 1)[0]); return o; }
      var inp = $('paliauto'); if (inp) inp.placeholder = pick(words, 2).concat(pick(refs, 1)).join(', ') + '…';
    })();
    document.title = t.titleTag + ' — Dhamma.gift';
    paintToc();
    $('d-help-top').onclick = function () { window.open(t.helpUrl, '_blank', 'noopener'); }; // the help is in the header of the menu (as in the dictionary); the row at the bottom is gone
    $('b-help').href = $('d-help').href = t.helpUrl; // the help is the docs page: a link, opened in a new window
    $('twi').innerHTML = Object.keys(TWI).map(function (k) { return '<option value="' + k + '">' + esc(t.twiO[k]) + '</option>'; }).join(''); $('twi').value = state.twi;
    $('tst-kind').innerHTML = Object.keys(t.tstKinds).map(function (k) { return '<option value="' + k + '">' + esc(t.tstKinds[k]) + '</option>'; }).join('');
    $('mbeg-lead').innerHTML = t.mealBegLeads.map(function (l) { return '<option value="' + l[0] + '">' + esc(l[1]) + '</option>'; }).join('');
    $('mrem-lead').innerHTML = t.mealLeads.map(function (l) { return '<option value="' + l[0] + '">' + esc(l[1]) + '</option>'; }).join('');
    $('rem-lead').innerHTML = t.leads.map(function (l) { return '<option value="' + l[0] + '">' + esc(l[1]) + '</option>'; }).join('');
  }
  function setTheme(mode) { // light | dark | auto, stored under the site's own key
    store('theme', mode);
    var eff = mode === 'auto' ? (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : mode;
    document.documentElement.setAttribute('data-theme', eff);
    document.documentElement.setAttribute('data-bs-theme', eff); // the shared scripts (quick window, settings.js) read these
    document.documentElement.style.removeProperty('background'); document.documentElement.style.removeProperty('color-scheme'); // the pre-paint dark fill (uposatha-calendar.html) must not outlive a switch to light (dg-node#53)
    document.body.classList.toggle('dark', eff === 'dark');
  }
  // the site's segmented control (.dg-segmented): the pressed button is the value
  var htmlLast = {};
  function setHtml(id, html) { if (htmlLast[id] === html) return; htmlLast[id] = html; $(id).innerHTML = html; } // a repaint on every tap must not rebuild a table that did not change
  function setSeg(id, v) { Array.prototype.forEach.call($(id).children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === String(v))); }); }
  // Toggling a setting used to jump the rows below it instantly (style.display none<->''), which is
  // what a tap right after felt like it landed on the wrong control — the layout had already moved
  // under the finger (dg-apps#38: "интерфейс меняется прямо под пальцами... должно максимум
  // открывать новые опции", not silently move the ones already there). The .dg-collapsible CSS class
  // (uposatha-calendar.css) animates max-height/opacity instead of snapping; this just toggles it.
  function reveal(id, open) { var el = $(id); if (el) el.classList.toggle('dg-collapsed', !open); }
  // A light tick under the finger in the app (the Capacitor Haptics plugin, when the shell has it; nothing on the site). Never the only feedback.
  function haptic(kind) {
    var H = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics; if (!H) return;
    try { if (kind === 'ok') H.notification({ type: 'SUCCESS' }); else H.impact({ style: 'LIGHT' }); } catch (e) { /* no haptics here */ }
  }
  function onSeg(id, fn) { $(id).onclick = function (e) { var b = e.target.closest && e.target.closest('button'), v = b && b.getAttribute('data-v'); if (v !== null && v !== undefined) { haptic(); fn(v); } }; }
  // the drawer is the site's own (home.js): opening it is a click on its burger
  // The settings groups fold like the multitool; what is open is remembered
  (function () {
    var saved = {}; try { saved = JSON.parse(store('dgUposathaGroups') || '{}'); } catch (e) { saved = {}; }
    ['g-gen', 'g-uset', 'g-meal', 'g-parts', 'g-tests'].forEach(function (id) {
      var d = $(id); if (!d) return;
      if (id in saved) d.open = !!saved[id];
      d.addEventListener('toggle', function () { saved[id] = d.open; store('dgUposathaGroups', JSON.stringify(saved)); });
    });
  })();
  function openSettings(id) { // open the drawer at a part of the settings and light that part up, so it is clear what to do there
    document.querySelector('.dg-menu-btn').click();
    setTimeout(function () {
      var el = $(id || 'loc-block'); if (!el) return;
      var grp = el.closest('details'); if (grp) grp.open = true; // the block may be in a folded group
      el.scrollIntoView({ block: 'center' }); el.classList.remove('dg-temp-blink'); void el.offsetWidth; el.classList.add('dg-temp-blink'); // the reader's own blink: three soft pulses
      setTimeout(function () { el.classList.remove('dg-temp-blink'); }, 2500);
    }, 400);
  }
  function toast(msg) { var e = $('toast'); e.textContent = msg; e.classList.add('on'); setTimeout(function () { e.classList.remove('on'); }, 2000); }
  function openPanel(id) { closeAll(); $(id).setAttribute('data-open', 'true'); $('scrim').setAttribute('data-open', 'true'); }
  function closeAll() { ['sl-modal', 'cal-modal', 'scrim'].forEach(function (i) { $(i).setAttribute('data-open', 'false'); }); }

  // Lit part of the Moon to a hundredth of a percent: near the full moon a whole percent stays the same for half a day.
  function illumPercent(d) { var v = (A.Illumination('Moon', d).phase_fraction * 100).toFixed(2); return lang === 'ru' ? v.replace('.', ',') : v; }
  // What changes while the page is open: the lit part, the Moon's age since the new moon and the time left of the lunar day.
  var live = { ends: null, born: null };
  function span(ms) {
    var m = Math.max(0, Math.floor(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
    return (d ? d + ' ' + t.dU + ' ' : '') + h + ' ' + t.hU + ' ' + (m % 60) + ' ' + t.mU;
  }
  var repainting = false; // paint() calls liveTick(): a state that has just ended must not repaint in a loop
  function liveTick() {
    if (document.hidden) return;
    var now = new Date(), e;
    if ((e = $('pct'))) e.textContent = illumPercent(now);
    if ((e = $('age')) && live.born) { var ms = now - live.born; e.textContent = Math.floor(ms / 864e5) + ' ' + t.dU + ' ' + Math.floor(ms % 864e5 / 36e5) + ' ' + t.hU; }
    if ((e = $('left')) && live.ends) e.textContent = span(live.ends - now);
    Array.prototype.forEach.call(document.querySelectorAll('.meal-left'), function (b) { var to = +b.getAttribute('data-to'); if (to <= now.getTime()) { if (!params.get('meal') && !repainting) { repainting = true; try { paint(); } finally { repainting = false; } } } else b.textContent = span(to - now); }); // the moment of midday or dawn passed: the block changes its state
  }
  // The parts of the day: sunrise to sunset in three, sunset to sunrise in three (fixed 06:00 / 18:00
  // without a place). Owner, 2026-09-28: descriptions are STATIC everywhere, day and night alike —
  // t.dayParts/t.nightParts' own short plain-language line, always, never a rotating verbatim sutta
  // excerpt (that was this file's brief "pool of the suttas, drawn anew on every opening" experiment;
  // removed — a real per-part pool of ALTERNATE CITATIONS for the same fixed description is a
  // possible later addition, but that needs actual curated data, not fabricated on the spot).
  function dayPartsNow() { return t.dayParts; }
  function nightPartsNow() { return t.nightParts; }
  function paintParts(F, now, ymd) {
    var obs = state.loc ? new A.Observer(state.loc.lat, state.loc.lon, 0) : null, tz = state.tz;
    function sun(kind, d) { var p = d.split('-').map(Number); return edge(kind, p[0], p[1], p[2], tz, obs) || zonedToUtc(p[0], p[1], p[2], kind === 'rise' ? 6 : 18, tz); }
    var rise = sun('rise', ymd), set = sun('set', ymd);
    var nightFrom = now < rise ? ymdAdd(ymd, -1) : ymd, nStart = sun('set', nightFrom), nEnd = sun('rise', ymdAdd(nightFrom, 1));
    function block(title, sub, from, to, names) {
      var third = (to - from) / 3;
      return '<div class="pblk"><h3>' + esc(title) + '<span>' + esc(sub) + '</span></h3>' + names.map(function (n, i) {
        var a = from.getTime() + i * third, b = a + third;
        return '<div class="prow"' + (now >= a && now < b ? ' data-now="true"' : '') + '><span><b class="pli-lang" lang="pi">' + esc(n[0]) + '</b><small>' + esc(n[1]) + '</small><em>' + esc(n[2]) + ' · ' + n[3].split(',').map(function (r) { return '<a class="pref selectable" href="/' + esc(r) + '?lang=' + lang + '" target="_blank" rel="noopener">' + esc(r.split(':')[0]) + '</a>'; }).join(' · ') + '</em></span><span class="tm">' + F.hm.format(a) + ' – ' + F.hm.format(b) + '</span></div>';
      }).join('') + '</div>';
    }
    var partsBell = $('parts-bell'); // kept across the rebuild: it moves into the first card's header (below)
    $('pgrid').innerHTML = block(t.pDay, F.week.format(Date.parse(ymd)), rise, set, dayPartsNow()) +
      block(t.pNight, F.week.format(Date.parse(nightFrom)) + ' → ' + F.week.format(Date.parse(ymdAdd(nightFrom, 1))), nStart, nEnd, nightPartsNow());
    // The parts' Remind sits in the header of the first card, as the meal's does in its card (dg-apps#52: both at one level, one look).
    var firstH = $('pgrid').querySelector('.pblk h3'); if (firstH && partsBell) firstH.appendChild(partsBell);
    $('pwho').textContent = t.pWho; // the lead line before the table: who spends the parts this way
    $('pnote').textContent = (obs ? t.pPlace : t.pFixed) + '\n' + t.pMid; // the footnotes: what is conventional, then the word
    markPali($('pnote'));
    // the place is the important, interactive part of this block: a link by the heading, to the settings
    var noonV = { sun: t.noonSunS, mid: t.noonMidS, clock: t.noonClockS }[obs ? state.noon : 'clock'];
    $('p-place').innerHTML = icon('pin') + esc((obs ? (state.loc.name || t.ctxPlace) : t.ctxNoPlace) + ' · ') + '<span class="noonlink">' + esc(t.noonL.toLowerCase() + ': ' + noonV.toLowerCase()) + '</span>' + esc(' · ' + (obs ? t.change : t.setPlace)); // one line: the time, the midday, the way to change
    document.querySelector('#parts h2').textContent = t.pH + '*'; // the asterisk of the footnote
    paintMeal(F, now, ymd, obs, rise);
  }
  // Food and the "wrong time": from dawn to midday it is allowed, from midday to the next dawn it is vikala (Pc 37: "when midday has passed, until dawn").
  function noonFor(ymd, obs) { // the midday of a civil day by the chosen method (the clock without a place)
    var p = ymd.split('-').map(Number), tz = state.tz, m = obs ? state.noon : 'clock', noon = null;
    function sun(kind) { return edge(kind, p[0], p[1], p[2], tz, obs) || zonedToUtc(p[0], p[1], p[2], kind === 'rise' ? 6 : 18, tz); }
    var rise = sun('rise'), set = sun('set');
    if (m === 'sun') { var h = A.SearchHourAngle('Sun', obs, 0, rise); noon = h && h.time ? h.time.date : null; }
    if (m === 'mid') noon = new Date((rise.getTime() + set.getTime()) / 2);
    return noon || zonedToUtc(p[0], p[1], p[2], 12, tz);
  }
  // Every Pali word of the page opens the dictionary, not only the quotes: the site's handler takes any [lang="pi"]. The terms of this page:
  var PALI_RX = /(?<![\p{L}])(vikāla|kāla|majjhanhikasamaya|pubbaṇhasamaya|sāyanhasamaya|paṭhama|majjhima|pacchima|yāma|aṭṭhaṅgasamannāgata|uposatha)(?![\p{L}])/giu;
  function markPali(root) {
    if (!root) return;
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), nodes = [], n;
    while ((n = w.nextNode())) { if (!PALI_RX.test(n.nodeValue)) continue; PALI_RX.lastIndex = 0; if (n.parentNode.closest('[lang="pi"], .pli-lang, a, button, select, option')) continue; nodes.push(n); }
    PALI_RX.lastIndex = 0;
    nodes.forEach(function (t) {
      var span = document.createElement('span'); span.innerHTML = esc(t.nodeValue).replace(PALI_RX, '<span class="pli-lang" lang="pi">$1</span>');
      while (span.firstChild) t.parentNode.insertBefore(span.firstChild, t); t.remove();
    });
  }
  function paintMeal(F, now, ymd, obs, rise) {
    var p = ymd.split('-').map(Number), tz = state.tz, m = obs ? state.noon : 'clock';
    var noon = noonFor(ymd, obs);
    var nowMs = now.getTime(), to, html, kind;
    rise = aruna(p[0], p[1], p[2], tz, obs); // the meals count from aruṇa, not from the border of the day
    var fake = (state.tests && state.fake) || params.get('meal'); // test only: the switch in the settings (or ?meal=kala / ?meal=vikala) shows that state whatever the time is
    if (fake === 'kala') nowMs = (rise.getTime() + noon.getTime()) / 2; else if (fake === 'vikala') nowMs = noon.getTime() + 3600000;
    if (nowMs < noon.getTime() && nowMs >= rise.getTime()) { kind = 'kala'; to = noon.getTime(); html = t.mealEat(F.hm.format(noon), '<b class="meal-left" data-to="' + to + '">' + span(to - nowMs) + '</b>'); }
    else { kind = 'vikala'; var dawn = nowMs < rise.getTime() ? rise : aruna(p[0], p[1], p[2] + 1, tz, obs); to = dawn.getTime(); html = t.mealVik(F.hm.format(dawn), '<b class="meal-left" data-to="' + to + '">' + span(to - nowMs) + '</b>'); }
    function ref(id, label) { return '<a class="pref selectable" href="/' + id + '?lang=' + lang + '" target="_blank" rel="noopener">' + label + '</a>'; }
    $('twi').disabled = !obs; $('twi').closest('#twi-block').querySelector('.dg-uset-note').textContent = obs ? t.twiNote : t.twiFixed; // the twilight needs the Sun of a place
    setSeg('locautoseg', state.locAuto ? 1 : 0);
    setSeg('noonseg', obs ? state.noon : 'clock'); $('noon-note').textContent = obs ? t.noonWhat : t.noonFixed; $('noonseg').setAttribute('data-fixed', String(!obs)); // without a place only the clock is possible
    var by = '';
    var tag = state.tests && state.fake ? ' <b class="testtag">' + esc(t.testTag) + '</b>' : '';
    $('meal').innerHTML = '<div class="cardh"><h3>' + esc(t.mealH) + tag + '</h3>' + bell('meal-bell', state.meal.rem || state.meal.beg) + '</div><p class="mstat" data-k="' + kind + '">' + html + '</p>' + by; // the card is short: what vikāla is stands in the key suttas (Pc 37)
    $('meal-sum').innerHTML = '<h3>' + esc(t.mealH) + tag + '</h3><p class="mstat" data-k="' + kind + '">' + html + '</p>';
    markPali($('meal')); markPali($('meal-sum'));
  }
  // A switch between the tabs of the app changes only what is shown: the data were worked out by the last paint, so the whole page is not
  // built again in the middle of the glide (it took 50 ms here and 200+ ms on a phone, the reason of the jerks); only after a while (the clock moved on).
  var paintedAt = 0;
  function syncScreen() {
    document.body.setAttribute('data-screen', state.screen);
    $('tab-dates').setAttribute('aria-pressed', String(state.screen === 'dates')); setSeg('lv-seg', state.screen === 'dates' ? 'dates' : 'list');
    $('tab-list').setAttribute('aria-pressed', String(state.screen === 'list'));
    $('tab-cal').setAttribute('aria-pressed', String(state.screen === 'cal'));
  }
  var zonesBuilt = false;
  function buildZoneList(tz) {
    if (zonesBuilt) return; zonesBuilt = true;
    var offs = {}; zones.forEach(function (z) { try { var m = /GMT([+-]\d\d):(\d\d)/.exec(new Intl.DateTimeFormat('en', { timeZone: z, timeZoneName: 'longOffset' }).format(new Date())); offs[z] = m ? +m[1] * 60 + (m[1][0] === '-' ? -1 : 1) * +m[2] : 0; } catch (e) { offs[z] = 0; } });
    function offLabel(z) { var o = offs[z], a = Math.abs(o); return 'UTC ' + (o === 0 ? '' : o < 0 ? '−' : '+') + Math.floor(a / 60) + (a % 60 ? ':' + ('0' + a % 60).slice(-2) : ''); }
    $('tz').innerHTML = zones.slice().sort(function (x, y) { return offs[x] - offs[y] || (x < y ? -1 : 1); }).map(function (z) { return '<option value="' + esc(z) + '"' + (z === tz ? ' selected' : '') + '>' + offLabel(z) + ' · ' + esc(z.replace(/_/g, ' ')) + '</option>'; }).join('');
    $('tz').value = tz;
  }
  function paint() {
    paintedAt = Date.now();
    var now = new Date(), tz = state.tz, F = formats(), su = sutta();
    var todayYmd = localDay(now, tz), tp = todayYmd.split('-').map(Number);
    var monthStart = tp[0] + '-' + pad(tp[1]) + '-01';
    var emoji = state.south;
    document.body.setAttribute('data-screen', state.screen);
    document.body.setAttribute('data-mode', state.lite ? 'lite' : 'detailed');
    document.body.setAttribute('data-loc', state.loc ? 'on' : 'off');
    document.body.setAttribute('data-remind', state.rem.on || state.rem.day ? 'on' : 'off');

    // ----- the list's data: from the last day of last month (today's yesterday) to the end of the shown months
    var lastOfMonth = new Date(Date.UTC(tp[0], tp[1] - 1 + state.months, 0)).toISOString().slice(0, 10);
    var L = dataset(new Date(Date.UTC(tp[0], tp[1] - 1, 0)).toISOString().slice(0, 10), lastOfMonth);
    var todayRow = L.byYmd[todayYmd], yRow = L.byYmd[ymdAdd(todayYmd, -1)];
    var evToday = (L.obs && sunEvent('set', tp[0], tp[1], tp[2], tz, L.obs)) || zonedToUtc(tp[0], tp[1], tp[2], 18, tz);
    // Is it an Uposatha now? By the suttas one runs from the evening it begins to the next evening (night first, then day).
    var isUposatha = su ? !!((yRow && yRow.uposatha && now < evToday) || (todayRow && todayRow.uposatha && now >= evToday)) : !!(todayRow && todayRow.uposatha);
    var tonight = su && !!(todayRow && todayRow.uposatha && now < evToday);
    // for the app's hero (app-refresh.js): the Uposatha that runs now and the next one to begin, by name, not parsed back from the list
    var curUp = isUposatha ? ((su && yRow && yRow.uposatha && now < evToday) ? yRow : todayRow) : null, nextUp = L.rows.filter(function (r) { return r.uposatha && r.at.getTime() > now.getTime(); })[0];
    window.__upoHero = { tz: tz, cur: curUp ? nameOf(curUp) : '', next: nextUp ? { at: nextUp.at.getTime(), name: nameOf(nextUp), phase: phaseOf(nextUp) } : null };
    // the moon of the Uposatha for the app's icon in the bar: the running one; after it ends, the same one until the end of that day (the moon is still full); then the next one.
    // The icons are plain, not the real phase: the 8th a half, the 14th a crescent, the 15th full (waxing) or new (waning).
    var prevUp = L.rows.filter(function (r) { return r.uposatha && r.at.getTime() <= now.getTime(); }).pop();
    var endedToday = prevUp && (su ? ymdAdd(prevUp.ymd, 1) : prevUp.ymd) === todayYmd ? prevUp : null;
    var mRow = curUp || endedToday || nextUp, mk = mRow ? parseInt(nameOf(mRow), 10) : NaN;
    window.__upoMoon = mRow && mk ? { f: mk === 8 ? 0.5 : mk === 14 ? 0.27 : (mRow.waxing ? 1 : 0), right: mRow.waxing !== state.south, day: mk, waxing: !!mRow.waxing } : null;
    if (typeof window.__upoNavMoon === 'function') window.__upoNavMoon();
    if (typeof window.__upoPlaceAsk === 'function') window.__upoPlaceAsk();
    if (typeof window.__upoRemAsk === 'function') window.__upoRemAsk();

    // ----- today
    var angle = A.MoonPhase(now), tithi = tithiAt(now), pIndex = Math.floor(((angle + 22.5) % 360) / 45);
    var percent = illumPercent(now);
    var dayEnds = A.SearchMoonPhase((tithi * 12) % 360, now, 3);
    var dayBegan = A.SearchMoonPhase(((tithi - 1) * 12) % 360, new Date(now.getTime() - 2 * DAY), 3); // the lunar day in force began within the last ~26 hours
    var lastNew = A.SearchMoonPhase(0, new Date(now.getTime() - 30 * DAY), 40);
    live = { ends: dayEnds && dayEnds.date, born: lastNew && lastNew.date };
    $('t-moon').innerHTML = moon(pIndex, 'moon', angle / 360);
    $('t-date').textContent = cap(F.dateLong.format(now));
    var dot = '<span class="dot">·</span>';
    $('t-phase').innerHTML = '<span>' + esc(t.phases[pIndex]) + '</span>' + dot + '<span><b style="font-weight:600;color:var(--dg-text)"><span id="pct">' + percent + '</span>%</b> ' + esc(t.illum) + '</span>' + '<br>' +
      '<span><b style="font-weight:600;color:var(--dg-text)">' + esc(t.ld) + ' ' + tithi + '</b>' + (state.lite ? dot + esc(tithi <= 15 ? t.wax : t.wan)
        : '<span class="dt">' + dot + '<span id="age"></span> (' + esc(t.nthHalf(t.nth(dayNo(tithi)), t.halvesOf[tithi <= 15 ? 0 : 1])) + ')</span>') + '</span>' +
      (dayEnds ? '<span class="dt">' + dot + '<span>' + (dayBegan ? esc(t.from) + ' ' + esc(F.stamp.format(dayBegan.date)) + ' ' : '') + esc(t.until) + ' ' + esc(F.stamp.format(dayEnds.date)) + '</span>' + dot + '<span>' + esc(t.left) + ' <span id="left"></span></span></span>' : '');
    liveTick();
    paintParts(F, now, todayYmd);
    // which of the 8th / 14th / 15th are now or begin within a day (yesterday's while its evening-to-evening span still runs)
    var relDays = [];
    [now < evToday ? ymdAdd(todayYmd, -1) : null, todayYmd, ymdAdd(todayYmd, 1)].forEach(function (k) {
      var r = k && L.byYmd[k];
      if (r && r.uposatha) (su ? r.names.map(dayNo) : [r.phase === 0 || r.phase === 2 ? 15 : 8]).forEach(function (d) { if (relDays.indexOf(d) === -1) relDays.push(d); });
    });
    relDays.sort(function (a, b) { return a - b; });
    slidesFor(relDays);
    var nextRow = L.rows.filter(function (r) { return r.uposatha && r.ymd > todayYmd; })[0];
    if (isUposatha) $('t-status').innerHTML = '<span class="badge">' + esc(t.uday) + '</span>' + (tonight ? '' : '');
    // A quiet countdown to the beginning: not the big blocks of the app, one line, kept up to date by liveTick (the .meal-left blocks).
    function countdown(to) { return to > Date.now() ? '<span class="cdn">' + esc(t.inL) + ' <b class="meal-left" data-to="' + to + '">' + esc(span(to - Date.now())) + '</b></span>' : ''; }
    var tonightText = t.tonightN(todayRow ? nameParts(todayRow)[0] : '');   // "The 8th day Uposatha begins this evening", not just "The Uposatha ..."
    if (tonight) { var tb = '<span class="badge">' + esc(tonightText) + '</span>' + countdown(todayRow.at.getTime()); if (isUposatha) $('t-status').innerHTML += tb; else $('t-status').innerHTML = tb; }
    else if (!isUposatha) $('t-status').innerHTML = nextRow ? '<span class="badge soft">' + esc(t.next2) + ': ' + esc(F.eve.format(Date.parse(nextRow.ymd))) + '</span><em>' + esc(t.inN(Math.round((Date.parse(nextRow.ymd) - Date.parse(todayYmd)) / DAY))) + '</em>' + countdown(nextRow.at.getTime()) : '';
    // The ordinary (non-app) mode has no countdown, but with the details on it names the Moon of the next Uposatha as well: which phase and its exact moment.
    // The same for the Uposatha that is on or begins tonight: its Moon's exact moment (the 50% of the 8th and 14th, the new / full moon) was
    // missing exactly then, when it is the thing asked about.
    if ((isUposatha || tonight) && !state.lite) {
      var yRow = L.byYmd[ymdAdd(todayYmd, -1)], tRow = L.byYmd[todayYmd];
      var curRow = now < evToday && yRow && yRow.uposatha ? yRow : tRow && tRow.uposatha ? tRow : null;
      var cph = curRow && phaseOf(curRow);
      if (cph) $('t-status').innerHTML += '<span class="phn">' + esc(cap(cph.label) + ' ' + cph.pct + '% · ' + F.remWhen.format(cph.at)) + '</span>';
    }
    if (nextRow && !isUposatha && !tonight && !state.lite) { var nph = phaseOf(nextRow); if (nph) $('t-status').innerHTML += '<span class="phn">' + esc(cap(nph.label) + ' ' + nph.pct + '% · ' + F.remWhen.format(nph.at)) + '</span>'; }
    var sunLine = '';
    if (L.obs) {
      var sr = sunEvent('rise', tp[0], tp[1], tp[2], tz, L.obs), ss = sunEvent('set', tp[0], tp[1], tp[2], tz, L.obs);
      sunLine = (sr ? t.sunrise + ' ' + F.hm.format(sr) : '') + (sr && ss ? ' · ' : '') + (ss ? t.sunset + ' ' + F.hm.format(ss) : '');
    }
    $('t-sun').textContent = sunLine;
    $('ctx-place').innerHTML = icon('pin') + esc(state.loc ? (state.loc.name || t.ctxPlace) : t.ctxNoPlace); // a city by its name, the geolocation 'by geo', no place 'manual' // neither the coordinates nor the time zone: the person knows both
    var mm = todayYmd.slice(0, 7), inMonth = L.rows.filter(function (r) { return r.uposatha && r.ymd.slice(0, 7) === mm; }); // how far this month's Uposathas have come
    $('ctx-mode').textContent = t.ofMode(inMonth.filter(function (r) { return r.ymd <= todayYmd; }).length, inMonth.length, su);
    $('ctx-mode').className = su ? '' : 'modern'; // the modern scheme is marked, so it is not taken for the Uposatha of the suttas

    // ----- the list
    var list = L.rows.filter(function (r) { return r.uposatha && r.ymd >= monthStart; });
    // A table of the Uposathas: the day (with the moon), the beginning, the end. The long view adds a line under a row.
    function nameParts(r) { var n = nameOf(r), m = /^(.*?)(?: · | of the )(.*)$/.exec(n); return m ? [m[1], m[2]] : [n, '']; }
    // the extra line of a row: the real lunar day (the beginning and the end are the columns of the table, not repeated)
    function listDetail(r) { var h = ''; if (!su && r.phaseAt) h += line(t.kTime, F.stamp.format(r.phaseAt)); h += line(t.kLunar, lunarLine(r, F), state.lite ? 'soft' : true); h += noteLines(r, F); return h; }
    var html = '', lastMonth = '';
    list.forEach(function (r) {
      var month = r.ymd.slice(0, 7);
      if (month !== lastMonth) {
        if (lastMonth) html += '</tbody></table></div>';
        html += '<div class="mon"><h2>' + esc(F.month.format(Date.parse(r.ymd))) + '</h2><table class="utab"><thead><tr><th>' + esc(t.thDay) + '</th><th>' + esc(t.kBegins) + '</th><th>' + esc(t.kEnds) + '</th></tr></thead><tbody>'; lastMonth = month;
      }
      var dd = Math.round((Date.parse(r.ymd) - Date.parse(todayYmd)) / DAY);
      var running = su ? (now >= r.at && now < endOf(r, L.obs)) : dd === 0; // the Uposatha that is going on now is framed
      var w = running ? (su ? t.goingNow : t.isToday) : dd === 1 ? t.tomorrow : dd > 1 ? t.inN(dd) : ''; // by the suttas a running Uposatha began on another date than today: 'going on', not 'today'
      var np = nameParts(r), d1 = F.dm.format(Date.parse(r.ymd)), d2 = su ? F.dm.format(Date.parse(r.ymd) + DAY) : d1, eo = state.loc ? new A.Observer(state.loc.lat, state.loc.lon, 0) : null, b, e;
      if (su) { var sset = eo && sunEvent('set', r.y, r.m, r.d + 1, state.tz, eo); b = t.eveT((r.refKind === 'sunset' ? t.sunset + ' ' : '') + F.hm.format(r.at)); e = t.eveT((sset ? t.sunset + ' ' : '') + F.hm.format(endOf(r, eo))); }
      else { var srise = eo && sunEvent('rise', r.y, r.m, r.d, state.tz, eo); b = t.mornVal('', srise ? F.hm.format(srise) : ''); e = t.nightVal(''); }
      html += '<tr class="row" data-ymd="' + r.ymd + '"' + (dd < 0 && !running ? ' data-past="true"' : '') + (running ? ' data-now="true"' : '') + '>' +
        '<td class="ud">' + moon(rowI(r), 'moon mi') + '<span class="un"><b>' + esc(np[0]) + '</b>' + (np[1] ? '<small>' + esc(np[1]) + '</small>' : '') + (w ? '<em>' + esc(w) + '</em>' : '') + '</span></td>' +
        '<td class="ub' + (r.ymd === todayYmd ? ' tdcell' : '') + '"><b>' + esc(d1) + '</b><small>' + esc(b) + '</small></td><td class="ue' + ((su ? ymdAdd(r.ymd, 1) : r.ymd) === todayYmd ? ' tdcell' : '') + '"><b>' + esc(d2) + '</b><small>' + esc(e) + '</small></td></tr>' +
        '<tr class="det"' + (running ? ' data-now="true"' : '') + '><td colspan="3"><span class="info">' + listDetail(r) + '</span></td></tr>';
    });
    if (lastMonth) html += '</tbody></table></div>';
    setHtml('list', html);
    // The same days by dates: the date, the moon, and what happens that day — the beginning and / or the end of an Uposatha. By the suttas an Uposatha
    // begins on one date and ends on the next, so two Uposathas one after another share a date: it ends the first and begins the second.
    (function () {
      var byDate = {}, dates = [], eo = state.loc ? new A.Observer(state.loc.lat, state.loc.lon, 0) : null;
      function put(ymd, item) { if (!byDate[ymd]) { byDate[ymd] = []; dates.push(ymd); } byDate[ymd].push(item); }
      function nameShort(r) { var m = /^(.*?)(?: · | of the )(.*)$/.exec(nameOf(r)); return m ? m[1] : nameOf(r); }
      list.forEach(function (r) {
        if (su) {
          var sset = eo && sunEvent('set', r.y, r.m, r.d + 1, state.tz, eo);
          put(r.ymd, { kind: 'beg', r: r, tm: t.eveT((r.refKind === 'sunset' ? t.sunset + ' ' : '') + F.hm.format(r.at)) });
          put(ymdAdd(r.ymd, 1), { kind: 'end', r: r, tm: t.eveT((sset ? t.sunset + ' ' : '') + F.hm.format(endOf(r, eo))) });
        } else {
          var srise = eo && sunEvent('rise', r.y, r.m, r.d, state.tz, eo);
          put(r.ymd, { kind: 'beg', r: r, tm: t.mornVal('', srise ? F.hm.format(srise) : '') });
          put(r.ymd, { kind: 'end', r: r, tm: t.nightVal('') });
        }
      });
      dates.sort();
      // By the suttas every event is a row of its own (a date with two events, the end of one Uposatha and the beginning of the next, has two rows and
      // one date cell over them). One moon serves one Uposatha: from the row of its beginning to the row of its end. The moon scheme keeps one row a day.
      var out = '', lastM = '', flat = [];
      dates.forEach(function (ymd) {
        var items = byDate[ymd].slice().sort(function (a, b) { return su ? (a.kind === 'end' ? 0 : 1) - (b.kind === 'end' ? 0 : 1) : (a.kind === 'beg' ? 0 : 1) - (b.kind === 'beg' ? 0 : 1); }); // by the suttas the end of one Uposatha comes before the beginning of the next; a day of the moon scheme begins and then ends
        if (su) items.forEach(function (x, k) { flat.push({ ymd: ymd, x: x, first: k === 0, span: items.length, last: k === items.length - 1 }); });
        else flat.push({ ymd: ymd, items: items, first: true, span: 1, last: true });
      });
      var join = {}, absorbed = {};
      flat.forEach(function (f, i) { var n = flat[i + 1]; if (su && f.x.kind === 'beg' && n && n.x.kind === 'end' && n.x.r === f.x.r && n.ymd.slice(0, 7) === f.ymd.slice(0, 7)) { join[i] = true; absorbed[i + 1] = true; } });
      flat.forEach(function (f, i) {
        var ymd = f.ymd, month = ymd.slice(0, 7), isToday = ymd === todayYmd, its = f.items || [f.x], r0 = (its.filter(function (x) { return x.kind === 'beg'; })[0] || its[0]).r;
        if (month !== lastM) { if (lastM) out += '</tbody></table></div>'; out += '<div class="mon"><h2>' + esc(F.month.format(Date.parse(ymd))) + '</h2><table class="utab dtab"><tbody>'; lastM = month; }
        var running = its.some(function (x) { return su ? (now >= x.r.at && now < endOf(x.r, L.obs)) : x.r.ymd === todayYmd; });
        out += '<tr class="row' + (f.first ? ' first' : '') + '" data-ymd="' + ymd + '"' + (ymd < todayYmd && !running ? ' data-past="true"' : '') + (isToday && f.first ? ' data-today="true"' : '') + (running ? ' data-now="true"' : '') + '>' +
          (f.first ? '<td class="d"' + (f.span > 1 ? ' rowspan="' + f.span + '"' : '') + '><b>' + esc(F.day.format(Date.parse(ymd))) + '</b><small>' + esc(F.wd.format(Date.parse(ymd))) + '</small></td>' : '') +
          (absorbed[i] ? '' : '<td class="m"' + (join[i] ? ' rowspan="2"' : '') + '>' + ((join[i] || !su) ? '<small>' + esc(nameShort(r0)) + '</small>' : '') + moon(rowI(r0), 'moon mi') + '</td>') + '<td class="s">' +
          its.map(function (x) { return '<span class="' + x.kind + '"><em>' + esc(x.kind === 'end' ? t.kEnds : t.kBegins) + '</em>' + (absorbed[i] || join[i] || !su ? '' : ' ' + esc(nameShort(x.r))) + '<small>' + esc(x.tm) + '</small>' + (x.kind === 'beg' && su ? '<span class="ln ' + (state.lite ? 'soft' : 'grey') + '">' + esc(t.kLunar + ': ' + lunarLine(x.r, F)) + '</span>' + noteLines(x.r, F) : '') + '</span>'; }).join('') + // the end of a joined Uposatha has no name: the moon over both rows is its day
          (isToday && f.last ? '<span class="tdy">' + esc(t.isToday) + '</span>' : '') + '</td></tr>';
      });
      if (lastM) out += '</tbody></table></div>';
      setHtml('dates', out);
    })();

    // ----- the calendar: one ordinary month, weeks in rows
    $('cal-today').style.visibility = state.calOff === 0 && !state.selected ? 'hidden' : ''; // the way back is shown only when we have left the current month
    if (state.calTo) { var ct = state.calTo.split('-'); state.calOff = (ct[0] - tp[0]) * 12 + (ct[1] - tp[1]); state.calTo = null; } // a day asked for by a widget: its month
    var cm = new Date(Date.UTC(tp[0], tp[1] - 1 + state.calOff, 1)), cy = cm.getUTCFullYear(), mo = cm.getUTCMonth();
    var lead = (new Date(Date.UTC(cy, mo, 1)).getUTCDay() - firstDay() + 7) % 7;
    var cells = Math.ceil((lead + new Date(Date.UTC(cy, mo + 1, 0)).getUTCDate()) / 7) * 7;
    var g0 = new Date(Date.UTC(cy, mo, 1 - lead)), gEnd = new Date(Date.UTC(cy, mo, 1 - lead + cells - 1));
    var C = dataset(new Date(g0.getTime() - DAY).toISOString().slice(0, 10), gEnd.toISOString().slice(0, 10));
    $('cal-title').textContent = cap(F.month.format(cm.getTime())).replace(/\s?г\.$/, ''); // 'September 2026', not 'Сентябрь 2026 г.'
    // by the suttas the 15th is the day the Uposatha BEGINS in the evening; a phase itself is a moment, often the next date: it is
    // marked on the date it really falls on (two days past the last cell: gEnd is that cell's 00:00 UTC). All four principal phases, not only the full and the new moon: the 50 % quarters too.
    var moonDay = {};
    if (su) for (var mq = A.SearchMoonQuarter(new Date(g0.getTime() - 2 * DAY)); mq.time.date.getTime() < gEnd.getTime() + 2 * DAY; mq = A.NextMoonQuarter(mq)) moonDay[localDay(mq.time.date, tz)] = { phase: mq.quarter, at: mq.time.date };
    // A cell is narrow: the quarters' full names wrap to two lines, so they read "1st 50%" / "2nd 50%"; the new and the full moon keep their names
    function phaseName(q) { return q === 1 || q === 3 ? t.qn[q === 1 ? 0 : 1] + ' 50%' : t.events[q].toLowerCase(); }
    // An Uposatha begins in the evening of its date and lasts through the night and the next day: that next date carries it too, so 14th
    // and 15th on consecutive evenings read 14 / 14-15 / 15 across three dates instead of a third, unexplained day.
    var startBy = {}, dayBy = {};
    if (su) C.rows.forEach(function (r) { if (r.uposatha) { var ns = r.names.map(dayNo); startBy[r.ymd] = ns; dayBy[ymdAdd(r.ymd, 1)] = ns; } });
    // Every date of an Uposatha - the evening it begins on and its day - is marked the same way, and neighbouring dates are joined
    // into one capsule (two dates, or three for the 14th and the 15th): data-up on each, data-pl / data-pr where the date before / after
    // is marked too. Owner, 2026-10-11: a solid date for the evening and a dim one for the day read as two kinds of days.
    function marked(ymd) { var r = C.byYmd[ymd]; return su ? !!(startBy[ymd] || dayBy[ymd]) : !!(r && r.uposatha); }
    var g = '';
    for (var w2 = 0; w2 < 7; w2++) g += '<div class="wd">' + esc(t.wds[(firstDay() + w2) % 7]) + '</div>';
    for (var i = 0; i < cells; i++) {
      var d = new Date(g0.getTime() + i * DAY), k = d.toISOString().slice(0, 10), r2 = C.byYmd[k];
      var u = '', lb = '', cont = false;
      if (su) {
        var sd = startBy[k] || [], dd = dayBy[k] || [], nums = dd.concat(sd.filter(function (x) { return dd.indexOf(x) === -1; }));
        if (nums.length) {
          var src = sd.length ? r2 : C.byYmd[ymdAdd(k, -1)];
          u = sd.length ? String(sd.indexOf(15) !== -1 ? 15 : sd[0]) : ''; cont = !sd.length;
          lb = '<span class="lb">' + moon(rowI(src), 'moon mi') + (nums.length > 1 ? '' : '<span>' + esc(cont ? t.endS : t.startS) + '</span>') + '</span>'; // the beginning and the end are named; the day where one Uposatha ends and the next begins says nothing
        }
      } else if (r2 && r2.uposatha) {
        u = (r2.phase === 0 || r2.phase === 2) ? '15' : '8'; lb = '<span class="lb">' + moon(rowI(r2), 'moon mi') + '<span>' + esc(phaseName(r2.phase)) + '</span></span>';
      }
      if (moonDay[k]) lb += '<span class="lb">' + (lb ? '' : moon([0, 2, 4, 6][moonDay[k].phase], 'moon mi')) + '<span>' + esc(phaseName(moonDay[k].phase) + ' ' + F.hm.format(moonDay[k].at)) + '</span></span>'; // one moon per day: the label above already has it
      if (state.allMoons && !lb) lb = '<span class="lb">' + moon(0, 'moon mi', A.MoonPhase(new Date(d.getTime() + DAY / 2)) / 360) + '</span>'; // the moon of an ordinary day, as it is at midday
      g += '<button type="button" class="c' + (d.getUTCMonth() !== mo ? ' o' : '') + '"' + (u ? ' data-u="' + u + '"' : '') + (cont ? ' data-c="true"' : '') + (marked(k) ? ' data-up=""' + (marked(ymdAdd(k, -1)) ? ' data-pl=""' : '') + (marked(ymdAdd(k, 1)) ? ' data-pr=""' : '') : '') + (k === todayYmd ? ' data-today="true"' : '') + ' data-ymd="' + k + '">' +
        '<span class="n">' + d.getUTCDate() + '</span>' + lb + (r2 ? '<span class="ld">' + r2.tithi + '</span>' : '') + (marked(k) ? '<i class="hl"></i>' : '') + '</button>'; // hl: the plaque of today / of the chosen day, over the capsule
    }
    setHtml('grid', g);
    $('legend').innerHTML = su ? '<span><i class="f"></i>' + esc(t.lgS15) + '</span><span><i class="r"></i>' + esc(t.lgS814) + '</span><span><i class="c"></i>' + esc(t.lgC) + '</span><span><i class="t"></i>' + esc(t.lgT) + '</span>'
      : '<span><i class="f"></i>' + esc(t.lgM15) + '</span><span><i class="r"></i>' + esc(t.lgM8) + '</span><span><i class="t"></i>' + esc(t.lgT) + '</span>';
    function showDetail(ymd) {
      var own = C.byYmd[ymd] || L.byYmd[ymd], box = $('detail');
      var r = (su && dayBy[ymd] && !(own && own.uposatha)) ? (C.byYmd[ymdAdd(ymd, -1)] || own) : own; // the day after an evening: the Uposatha that is still on
      Array.prototype.forEach.call(document.querySelectorAll('#grid .c'), function (c) { c.setAttribute('data-sel', String(c.getAttribute('data-ymd') === ymd)); });
      if (!r) { box.innerHTML = esc(t.cellHint); return; }
      box.innerHTML = '<strong>' + esc(cap(F.longUtc.format(Date.parse(ymd)))) + '</strong>' + (r.uposatha ? '<span class="badge">' + esc(t.uday) + '</span><span class="ttl">' + esc(nameOf(r)) + '</span>' : '') +
        '<span class="info">' + infoHtml(r, F) + '</span>';
    }
    Array.prototype.forEach.call(document.querySelectorAll('#grid .c'), function (c) { c.onclick = function () { state.selected = c.getAttribute('data-ymd'); showDetail(state.selected); reportHeight(); }; });
    showDetail(state.selected && (C.byYmd[state.selected] || L.byYmd[state.selected]) ? state.selected : todayYmd);

    // ----- the settings panel mirrors the state
    // the zones are IANA names (one country has several); label them with today's UTC offset and sort by it, so "+5" can be found at once
    // 418 zones cost ~0.5 s on a phone (an Intl formatter each): written once, after the first screen is up, or at once when the list is opened
    if (!$('tz').options.length) {
      $('tz').innerHTML = '<option value="' + esc(tz) + '" selected>' + esc(tz.replace(/_/g, ' ')) + '</option>';
      var tzLater = function () { buildZoneList($('tz').value); };
      $('tz').addEventListener('pointerdown', tzLater, { once: true }); $('tz').addEventListener('focus', tzLater, { once: true });
      (window.requestIdleCallback || function (f) { return setTimeout(f, 1500); })(tzLater);
    }
    $('tz').value = tz;
    Array.prototype.forEach.call($('hemiseg').children, function (b) { b.setAttribute('aria-pressed', String((b.getAttribute('data-hemi') === 'south') === state.south)); });
    $('bysuttas-lb').textContent = su ? t.bySuttas : t.notBySuttas; $('bysuttas-lb').classList.toggle('troll', !su); // a small joke: the label turns burgundy when the suttas are switched off
    setSeg('weekseg', firstDay());
    setSeg('sw-sut', su ? 1 : 0); setSeg('sw-det', state.lite ? 0 : 1); setSeg('sw-moons', state.allMoons ? 1 : 0);
    $('city').value = state.loc && state.loc.name ? state.loc.name : '';
    $('locnote').innerHTML = state.loc ? esc(t.locOk + ': ' + (state.loc.name ? state.loc.name + ' · ' : '') + state.loc.lat + ', ' + state.loc.lon) + ' <button type="button" id="loc-refresh" class="loc-refresh" aria-label="' + esc(t.locRefresh) + '" title="' + esc(t.locRefresh) + '"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/></svg></button> · <a href="#" id="unloc">' + esc(t.locForget) + '</a>' : esc(state.locMsg || t.locNone);
    if ($('loc-refresh')) $('loc-refresh').onclick = function () { if (window.__upoDetect) window.__upoDetect(true); }; // the place stays until the new one comes: no forgetting and asking again
    if ($('unloc')) $('unloc').onclick = function (e) { e.preventDefault(); state.loc = null; state.locMsg = ''; store('dgUposathaLoc', ''); paint(); };
    $('tab-dates').setAttribute('aria-pressed', String(state.screen === 'dates')); setSeg('lv-seg', state.screen === 'dates' ? 'dates' : 'list');
    $('tab-list').setAttribute('aria-pressed', String(state.screen === 'list'));
    $('tab-cal').setAttribute('aria-pressed', String(state.screen === 'cal'));
    $('more').parentNode.style.display = list.length ? '' : 'none';
    paintReminders(L, F);
    reportHeight();
    document.dispatchEvent(new Event('upo:painted')); // the app's bridge hands the widget its data after a paint (window.__upoWidgetData)
  }

  // ---------- reminders ----------
  var timer = null, nativeSig = '';
  // ---------- the data of the home-screen widget (native: Android AppWidget, iOS WidgetKit) ----------
  // The widget calculates nothing: it lays out what this function says (the contract is in uposatha/WIDGET.md of dg-apps). The app calls it
  // after a paint (uposatha-bridge.js -> DgWidget.put); worked out at most once per half hour and per set of settings.
  var wdCache = null;
  // What the shared builder (uposatha-widget-data.js) needs from the page.
  function widgetEnv(now) { return { A: A, C: C, tz: state.tz, tzAuto: !store('dgUposathaTz'), loc: state.loc, lang: lang, su: sutta(), lite: state.lite, allMoons: state.allMoons, showKala: !!state.meal.sum, south: !!state.south, noon: state.noon, twi: state.twi, firstDay: firstDay(), now: now }; }
  // The service worker works the widgets of the Windows 11 Widgets Board out by itself, and a worker has no localStorage: the settings it needs
  // (the place, the time zone, the language, the counting) are mirrored into IndexedDB (db dg-uposatha, store kv, key widget) after each paint when
  // they changed, and the worker is told to redraw the widgets.
  var mirrorSig = '';
  function mirrorWidgetSettings() {
    if (embed || !window.indexedDB) return;
    var e = widgetEnv(), rec = { tz: e.tz, loc: e.loc ? { lat: e.loc.lat, lon: e.loc.lon } : null, lang: e.lang, su: e.su, lite: e.lite, showKala: e.showKala, south: e.south, noon: e.noon, twi: e.twi };
    var sig = JSON.stringify(rec);
    if (sig === mirrorSig) return;
    mirrorSig = sig; rec.at = Date.now();
    try {
      var rq = indexedDB.open('dg-uposatha', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
      rq.onsuccess = function () {
        var db = rq.result, tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(rec, 'widget');
        tx.oncomplete = function () {
          db.close();
          if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration('/uposatha-calendar').then(function (reg) { if (reg && reg.active) reg.active.postMessage({ type: 'upo-widgets-refresh' }); }).catch(function () { /* no worker: nothing to redraw */ });
        };
        tx.onerror = function () { db.close(); mirrorSig = ''; };
      };
      rq.onerror = function () { mirrorSig = ''; };
    } catch (err) { mirrorSig = ''; /* no IndexedDB (private window): the widgets keep their last settings */ }
  }
  document.addEventListener('upo:painted', mirrorWidgetSettings);
  window.__upoWidgetData = function () {
    var WD = window.UposathaWidgetData; // the calculation itself is in uposatha-widget-data.js (shared with the service worker of the Windows widgets)
    if (!WD) return null;
    var now = new Date(), todayYmd = localDay(now, state.tz);
    var key = [todayYmd, Math.floor(now.getTime() / 1800000), state.tz, sutta(), state.lite, state.allMoons, state.meal.sum, lang, state.south, state.noon, state.twi, firstDay(), state.loc && state.loc.lat, state.loc && state.loc.lon].join('|');
    if (wdCache && wdCache.key === key) return wdCache.data;
    var data = WD.build(widgetEnv(now));
    wdCache = { key: key, data: data };
    return data;
  };

  function wantDay(r) { return C.wantDay(r, sutta(), state.rem); }
  function twoUposathas(r, byYmd) { return C.twoUposathas(r, byYmd, sutta()); }
  // Two reminders of an Uposatha, each with its own switch: ahead of the moment it begins (state.rem.on, lead hours), and on the
  // Uposatha day itself at a time of the clock (state.rem.day, dayAt "06:00"; by the suttas the day is the one after the evening it
  // begins on). The second one is only set while it is still ahead: a morning that has passed is not caught up.
  function dueList(rows, byYmd) {
    var now = Date.now(), lead = state.rem.lead * 3600000, out = [];
    var hm = /^(\d\d):(\d\d)$/.exec(state.rem.dayAt || '') || [0, 6, 0];
    rows.forEach(function (r) {
      if (!r.uposatha || !wantDay(r)) return;
      var key = r.ymd + (sutta() ? 's' : 'm');
      // head: how far off it is, in the words of the chosen lead (owner 2026-11-07, Trello 4Qmzuy5H: a bare day name left one
      // guessing whether it is now, tomorrow or in two days); the name moves into the text. A late one says the name (missedBody).
      if (state.rem.on && r.at.getTime() > now) out.push({ key: key, when: r.at.getTime() - lead, start: r.at, title: nameOf(r), head: t.remIn(state.rem.lead), two: twoUposathas(r, byYmd) });
      if (state.rem.day) {
        var p = (sutta() ? ymdAdd(r.ymd, 1) : r.ymd).split('-').map(Number), when = zonedToUtc(p[0], p[1], p[2], +hm[1], state.tz).getTime() + hm[2] * 60000;
        if (when > now) out.push({ key: key + 'd', when: when, start: r.at, day: true, title: t.remToday, body: nameOf(r) });
      }
    });
    return out;
  }
  function bell(id, on) { // the small remind switch in the corner of a card
    return '<button type="button" class="bellsw" id="' + id + '" aria-pressed="' + on + '" title="' + esc(t.bellLbl) + '">' + icon('bell') + '<span>' + esc(t.bellLbl) + '</span></button>';
  }
  // The start of each part of the day and of the night, by the same thirds as the table. The night of a day begins the evening before it.
  var PART_KEYS = ['pubbanha', 'majjhanhika', 'sayanha', 'pathama', 'majjhima', 'pacchima'];
  function partsDue(rows) {
    var now = Date.now(), obs = state.loc ? new A.Observer(state.loc.lat, state.loc.lon, 0) : null, tz = state.tz, days = [], out = [];
    function sun(kind, d) { var p = d.split('-').map(Number); return edge(kind, p[0], p[1], p[2], tz, obs) || zonedToUtc(p[0], p[1], p[2], kind === 'rise' ? 6 : 18, tz); }
    // A month ahead (dg-apps U2: the app need not be opened for the reminders to keep coming; NATIVE_MAX caps the total)
    if (state.parts.days === 'all') { var today = localDay(new Date(), tz); for (var i = 0; i < 31; i++) days.push(ymdAdd(today, i)); }
    else rows.filter(function (r) { return r.uposatha && wantDay(r); }).forEach(function (r) { days.push(sutta() ? ymdAdd(r.ymd, 1) : r.ymd); });
    var todayYmd = localDay(new Date(), tz);
    days.filter(function (ymd) { return ymd >= todayYmd; }).forEach(function (ymd) {
      [['night', sun('set', ymdAdd(ymd, -1)), sun('rise', ymd), t.nightParts, 3], ['day', sun('rise', ymd), sun('set', ymd), t.dayParts, 0]].forEach(function (g) {
        if (state.parts.which !== 'both' && state.parts.which !== g[0]) return;
        var third = (g[2] - g[1]) / 3;
        g[3].forEach(function (n, i) {
          var at = g[1].getTime() + i * third;
          if (at > now) out.push({ key: 'p' + ymd + PART_KEYS[g[4] + i], kind: 'part', partKey: PART_KEYS[g[4] + i], when: at, start: new Date(at), title: n[0], body: t.partsBody(n[1], n[2].replace(/\*+$/, '')) });
        });
      });
    });
    return out;
  }
  // Reminders before vikala: (midday - the lead) of the Uposatha days or of every day, for the next three months
  function mealDue(rows) {
    var now = Date.now(), lead = state.meal.lead * 60000, obs = state.loc ? new A.Observer(state.loc.lat, state.loc.lon, 0) : null, days = [], out = [];
    if (state.meal.days === 'all') { var today = localDay(new Date(), state.tz); for (var i = 0; i < 90; i++) days.push(ymdAdd(today, i)); }
    else rows.filter(function (r) { return r.uposatha && wantDay(r); }).forEach(function (r) { days.push(sutta() ? ymdAdd(r.ymd, 1) : r.ymd); }); // by the suttas the day of the Uposatha is the one after its evening
    days.forEach(function (ymd) {
      var noon = noonFor(ymd, obs);
      if (state.meal.rem && noon.getTime() > now) out.push({ key: 'm' + ymd, meal: true, kind: 'end', when: noon.getTime() - lead, start: noon, title: state.meal.lead ? t.mealRemTitle : t.mealRemNow });
      if (state.meal.beg) { var p = ymd.split('-').map(Number), rise = state.meal.begLead === -1 ? (sunEvent('rise', p[0], p[1], p[2], state.tz, obs) || zonedToUtc(p[0], p[1], p[2], 6, state.tz)) : aruna(p[0], p[1], p[2], state.tz, obs); // at dawn (aruṇa), before it, or at sunrise (-1)
        if (rise.getTime() > now) out.push({ key: 'b' + ymd, meal: true, kind: 'beg', when: rise.getTime() - Math.max(0, state.meal.begLead) * 60000, start: rise, title: state.meal.begLead > 0 ? t.mealBegTitle : t.mealBegNow }); }
    });
    return out;
  }
  function itemBody(item, F) {
    if (item.kind === 'part') return item.body;
    if (item.kind === 'beg') return state.meal.begLead === -1 ? t.mealBegSun(F.hm.format(item.start)) : state.meal.begLead ? t.mealBegBody(F.hm.format(item.start), state.meal.begLead) : t.mealBegZero(F.hm.format(item.start));
    if (item.day) return item.body; // 'Uposatha today': the day's name
    if (item.meal) return state.meal.lead ? t.mealRemBody(F.hm.format(item.start), state.meal.lead) : t.mealRemZero(F.hm.format(item.start));
    var when = F.stamp.format(item.start);
    if (item.two) return t.remTwo(when);   // it names the days itself
    return item.head ? item.title + ' · ' + (state.rem.lead ? t.remBody : t.remSince)(when) : t.remBody(when);
  }
  // What a reminder that arrives late says: that the NOTIFICATION was missed, not the Uposatha (it is still ahead, or it would
  // not be here): the reminder's own title, then what it said. The food reminders say "in 30 min", which is no longer true when
  // it arrives late: they give the time instead.
  function missedBody(item, F) {
    var what = item.head ? (item.two ? t.remTwo : t.remBody)(F.stamp.format(item.start))
      : item.kind === 'part' || !(item.meal || item.kind === 'beg') ? itemBody(item, F) : F.hm.format(item.start);
    return item.title + ': ' + what;
  }
  // late: the page was opened after the reminder's time. It comes quietly and says it was missed, as in the app.
  function notify(item, F, late) {
    var opts = { body: late ? missedBody(item, F) : itemBody(item, F), tag: 'uposatha-' + item.key, icon: '/assets/img/pwa-bold-monocolor-192.png', data: { url: '/uposatha-calendar' } };
    if (late) opts.silent = true;
    var seen = []; try { seen = JSON.parse(store('dgUposathaNotified') || '[]'); } catch (e) { seen = []; }
    if (seen.indexOf(item.key) !== -1) return;
    seen.push(item.key); store('dgUposathaNotified', JSON.stringify(seen.slice(-40)));
    showWeb(late ? t.missed : item.head || item.title, opts).catch(function () { /* the browser or the system refused: nothing more to do here */ });
    if (!late) playSound(soundOf(item));
  }
  // What has already been dealt with, by reminder key: the browser path writes a reminder here when it shows it (notify()
  // above), the app's path writes what it has handed to the device (scheduleNative below). The app needs it because the list
  // keeps a reminder until its Uposatha begins: without it, every rebuild of the schedule — a launch, a launcher shortcut, a
  // change of a setting — set a reminder whose time had passed all over again, and it rang again. Same store, same keys, so
  // the browser path and the app cannot disagree.
  function shownKeys() { try { return JSON.parse(store('dgUposathaNotified') || '[]'); } catch (e) { return []; } }
  // What the app keeps is not "heard" but "handed over", and it hands over the whole list at once (up to NATIVE_MAX): a window
  // of 40 would drop keys that are still armed, and a dropped key would let the same reminder through twice. While a reminder
  // is in the list at most NATIVE_MAX others enter it after it, hence twice that and a margin.
  var NATIVE_MAX = 200;
  var SHOWN_KEEP = 2 * NATIVE_MAX + 40;
  function markShown(keys) {
    if (!keys.length) return;
    try { var seen = shownKeys(); keys.forEach(function (k) { if (seen.indexOf(k) === -1) seen.push(k); }); store('dgUposathaNotified', JSON.stringify(seen.slice(-SHOWN_KEEP))); } catch (e) { /* no storage: a reminder may come again */ }
  }
  // The web notification goes through the service worker when there is one (the only way on Android Chrome), else the page's own.
  // The sound is the page's: it plays while the page is open (a notification of the browser has the system sound only).
  function showWeb(title, opts) {
    function own() { try { new Notification(title, opts); return Promise.resolve(); } catch (e) { return Promise.reject(e); } }
    if (!('serviceWorker' in navigator)) return own();
    return navigator.serviceWorker.getRegistration('/').then(function (reg) { return reg && reg.showNotification ? reg.showNotification(title, opts) : own(); }).catch(own);
  }
  function soundOf(item) { return item.kind === 'part' ? (state.parts.snd === 'voice' ? 'part-' + item.partKey : state.parts.snd) : item.kind === 'beg' ? state.meal.begSnd : item.meal ? state.meal.snd : state.rem.sound; }
  function playSound(k) {
    var src = /^part-/.test(k) ? '/assets/audio/parts/' + k.slice(5) + '.mp3' : SOUND_FILES[k] && SOUND_FILES[k][1];
    if (src) { try { var p = new Audio(src).play(); if (p && p.catch) p.catch(function () { /* the browser did not allow the sound before a tap */ }); } catch (e) { /* a bonus */ } }
  }
  // In the Android / iOS app the reminders are local notifications scheduled on the device itself: they arrive with the app
  // closed and nothing is kept on our side. Up to NATIVE_MAX (above) at once, ids NATIVE_ID_BASE.. (the tests use 7990+): Android
  // sets them all (two alarms each on the alarm source, well under the 500 an app may hold); iOS holds only 64 pending, so the app
  // keeps the whole list natively and sets the next ~60 itself, topping up as they fire (DgNotify in DgApp.swift).
  var NATIVE_ID_BASE = 7000;
  function nativePlugin() {
    var C = window.Capacitor;
    return C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.LocalNotifications ? C.Plugins.LocalNotifications : null;
  }
  // The sound of a reminder is the notification channel's (Android fixes it per channel), so every choice is a channel of its own;
  // the built-in ones are files in the app's res/raw, the "own" one is picked by the person (DgSound, native) and has its own channel.
  var SOUND_FILES = { vikala: ['vikala', '/assets/audio/parts/vikala.mp3'], gong: ['gong', '/assets/sounds/gong.mp3'], gong3: ['gong3', '/assets/repeat-timer/sound/gong3.mp3'], gong4: ['gong4', '/assets/repeat-timer/sound/gong4.mp3'], gong5: ['gong5', '/assets/repeat-timer/sound/gong5.mp3'], gong2: ['gong2', '/assets/repeat-timer/sound/gong2.mp3'], bell: ['church', '/assets/repeat-timer/sound/church.mp3'], 'ahara-short': ['ahara_short', '/assets/audio/parts/ahara-short.mp3'], 'ahara-full': ['ahara_full', '/assets/audio/parts/ahara-full.mp3'] }; // the order of the keys is the order in the lists; gong2 (the old "Gong 2") is the last of the gongs and is called "Gong 5".
  function soundKeys(withVikala, withAhara) { return Object.keys(SOUND_FILES).filter(function (k) { return k === 'vikala' ? withVikala : /^ahara/.test(k) ? withAhara : true; }); } // the Vinaya definition of vikala is a sound of the meal-end reminder only, the two MN 53 food reflections (ahara*) of the meal-start one only
  function ownPlugin() { var C = window.Capacitor; return C && C.Plugins && C.Plugins.DgSound ? C.Plugins.DgSound : null; }
  // The person's own sound is ONE (the native side keeps one) and is offered in every list of sounds: picked from any of them, it is
  // the same sound everywhere. 'own' is the choice (the picker opens when there is none yet), 'own-pick' replaces the file.
  function ownOpts() {
    if (!ownPlugin()) return [];
    var o = [['own', state.rem.ownName ? t.soundOwnNamed.replace('%', state.rem.ownName) : t.soundOwn]];
    if (state.rem.ownChannel) o.push(['own-pick', t.soundOwnChange]);
    return o;
  }
  function chooseOwn(v, apply, done) { // apply() sets this list's choice; done() saves (the own sound lives in state.rem) and repaints
    if (v === 'own' && state.rem.ownChannel) { apply(); done(); return; }
    ownPlugin().pick().then(function (r) { if (r && r.channelId) { state.rem.ownChannel = r.channelId; state.rem.ownName = r.name || ''; apply(); } done(); })
      .catch(function () { state.remMsg = t.soundFail; done(); }); // cancelled or failed: the choice stays as it was
  }
  function channelFor(LN, k, own) { // returns the channel id for a sound, creating the channel when it is a built-in one
    var id = 'uposatha-' + k + '-v1';
    if (k === 'own' && (own || state.rem.ownChannel)) return Promise.resolve(own || state.rem.ownChannel); // one own sound, shared by every reminder
    var f = SOUND_FILES[k] || (/^part-/.test(k) ? [k.slice(5)] : null), ch = { id: id, name: k === 'none' ? t.soundNone : (t.sounds[k] || (f && f[0]) || k), importance: k === 'none' ? 2 : 4, visibility: 1, vibration: k !== 'none' };
    if (f) ch.sound = f[0] + '.mp3';
    return LN.createChannel(ch).then(function () { return id; }, function () { return id; });
  }
  var remCache = { key: '', at: 0, list: [] };
  function reminderList(rows, byYmd) { // the Uposatha and the meal reminders together, oldest first; a repaint happens at every tap, this is not worked out each time
    var key = JSON.stringify([state.rem, state.meal, state.parts.rem, state.parts.which, state.parts.days, state.tz, state.loc, state.noon, state.twi, sutta(), rows.length, rows[0] && rows[0].ymd, localDay(new Date(), state.tz)]);
    if (remCache.key !== key || Date.now() - remCache.at > 300000) {
      remCache = { key: key, at: Date.now(), list: ((state.rem.on || state.rem.day) ? dueList(rows, byYmd) : []).concat((state.meal.rem || state.meal.beg) ? mealDue(rows) : []).concat(state.parts.rem ? partsDue(rows) : []).sort(function (a, b) { return a.when - b.when; }) };
    }
    return remCache.list;
  }
  function scheduleNative(LN, rows, byYmd, F) {
    var now = Date.now();
    // The Uposatha reminders (no kind) are all handed over; the meal and parts ones fill the rest, the soonest first.
    var all = reminderList(rows, byYmd), upo = all.filter(function (i) { return !i.kind; });
    var list = upo.concat(all.filter(function (i) { return i.kind; }).slice(0, Math.max(0, NATIVE_MAX - upo.length))).sort(function (a, b) { return a.when - b.when; });
    var sig = JSON.stringify([state.rem.sound, state.rem.ownChannel, state.meal.snd, state.meal.begSnd, state.parts.snd, list.map(function (i) { return [i.key, i.title, i.when > now + 10000 ? i.when : 0]; })]);
    if (sig !== nativeSig) { // only when something changed: paint() runs on every touch
      nativeSig = sig;
      // Everything ahead is set, and a reminder whose time has passed while it was in no schedule at all (the app had never
      // been open before that time, or it fell outside the 60) is shown now — once. A reminder whose time has passed and WAS
      // set is left alone: the device has had it, and re-setting it is what made it ring on every opening. What was handed
      // over is remembered below, after the device has taken it.
      var seen = shownKeys();
      var due = list.filter(function (i) { return i.when > now || seen.indexOf(i.key) === -1; });
      // A reminder whose time has passed is caught up QUIETLY and says so ("Missed reminder"): it is news, not an alarm, and it arrives late.
      var missed = function (i) { return i.when <= now; };
      var sounds = []; // every kind of reminder sounds by its own choice: the Uposatha, the end and the beginning of the time for food, the parts
      due.forEach(function (i) { if (missed(i)) return; var k = soundOf(i); if (sounds.indexOf(k) === -1) sounds.push(k); });
      var anyMissed = due.some(missed);
      Promise.all(sounds.map(function (k) { return channelFor(LN, k, k === state.rem.sound ? state.rem.ownChannel : ''); }).concat(anyMissed ? [channelFor(LN, 'none')] : [])).then(function (ch) {
        var items = due.map(function (item, i) {
          var late = missed(item);
          return { id: NATIVE_ID_BASE + i, title: late ? t.missed : item.head || item.title, body: late ? missedBody(item, F) : itemBody(item, F), channelId: late ? ch[sounds.length] : ch[sounds.indexOf(soundOf(item))],
            schedule: { at: new Date(Math.max(item.when, now + 3000)), allowWhileIdle: true }, extra: { url: '/uposatha-calendar', upo: !item.kind } }; // upo: iOS sets these first of its ~60
        });
        // Empty too (the reminders turned off) where the Uposatha app's bridge says it takes plans (dgPlans): it then clears the sound
        // alarms that getPending does not show. Elsewhere (the DG app's plain plugin) an empty schedule would ask for the permission.
        return LN.getPending().then(function (p) {
          // ours: the whole range below the tests' 7990, wider than NATIVE_MAX (the app shows its own notice and older ones in it too)
          var ours = ((p && p.notifications) || []).filter(function (n) { return n.id >= NATIVE_ID_BASE && n.id < NATIVE_ID_BASE + 900; }).map(function (n) { return { id: n.id }; });
          return ours.length ? LN.cancel({ notifications: ours }) : null;
        }).then(function () { return items.length || LN.dgPlans ? LN.schedule({ notifications: items }) : null; }).then(function (r) { markShown(due.map(function (i) { return i.key; })); return r; });
      }).catch(function () { nativeSig = ''; });
    }
    return list.filter(function (i) { return i.when > now; })[0] || null;
  }
  // Show what is due now (a reminder time that passed while the app was closed, before the day begins) and set a timer for the
  // next one; a timer holds only ~24 days, so the schedule is rebuilt on every paint and on focus.
  function scheduleReminders(rows, byYmd, F) {
    var LN = nativePlugin();
    if (LN) return scheduleNative(LN, rows, byYmd, F);
    clearTimeout(timer);
    if (!(state.rem.on || state.rem.day || state.meal.rem || state.meal.beg || state.parts.rem) || !('Notification' in window) || Notification.permission !== 'granted') return null;
    var now = Date.now(), list = reminderList(rows, byYmd), next = null;
    // A time that passed while the page was closed is caught up quietly ("Missed reminder"); a background tab's timer may wake
    // a minute or so late, and that is not missed.
    list.forEach(function (i) { if (i.when <= now) notify(i, F, now - i.when > 120000); else if (!next || i.when < next.when) next = i; });
    if (next) timer = setTimeout(function () { notify(next, F); paint(); }, Math.min(next.when - now, 2147000000));
    return next;
  }
  function paintReminders(L, F) {
    var inApp = !!nativePlugin();
    var next = scheduleReminders(L.rows, L.byYmd, F);
    var permission = inApp ? 'granted' : 'Notification' in window ? Notification.permission : 'unsupported';
    setSeg('sw-rem', state.rem.on ? 1 : 0); reveal('rem-more', state.rem.on);
    $('rem-lead').value = String(state.rem.lead);
    setSeg('sw-remday', state.rem.day ? 1 : 0); reveal('remday-more', state.rem.day);
    if (document.activeElement !== $('rem-dayat')) $('rem-dayat').value = state.rem.dayAt;
    setSeg('sw-msum', state.meal.sum ? 1 : 0); setSeg('sw-mrem', state.meal.rem ? 1 : 0); setSeg('mrem-days', state.meal.days);
    reveal('mrem-more', state.meal.rem);
    $('mrem-lead').value = String(state.meal.lead);
    setSeg('sw-mbeg', state.meal.beg ? 1 : 0); reveal('mbeg-more', state.meal.beg); $('mbeg-lead').value = String(state.meal.begLead);
    reveal('mdays-row', state.meal.rem || state.meal.beg); // the days are common to both reminders
    var showSnd = true; // in the app the sound is the channel's; on the site it plays while the page is open
    reveal('mrem-sound-row', showSnd);
    if (showSnd) { $('mrem-sound').innerHTML = soundKeys(true).map(function (k) { return '<option value="' + k + '">' + esc(t.sounds[k]) + '</option>'; }).concat(['<option value="none">' + esc(t.soundNone) + '</option>'], ownOpts().map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>'; })).join(''); $('mrem-sound').value = state.meal.snd; }
    reveal('mbeg-sound-row', showSnd);
    if (showSnd) { $('mbeg-sound').innerHTML = soundKeys(false, true).map(function (k) { return '<option value="' + k + '">' + esc(t.sounds[k]) + '</option>'; }).concat(['<option value="none">' + esc(t.soundNone) + '</option>'], ownOpts().map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>'; })).join(''); $('mbeg-sound').value = state.meal.begSnd; }
    $('meal-sum').hidden = !state.meal.sum;
    setSeg('sw-prem', state.parts.rem ? 1 : 0); setSeg('pwhich', state.parts.which); setSeg('pdays', state.parts.days);
    reveal('prem-more', state.parts.rem);
    reveal('psnd-row', showSnd);
    if (showSnd) { $('psnd').innerHTML = [['voice', t.partsVoice]].concat(soundKeys().map(function (k) { return [k, t.sounds[k]]; }), [['none', t.soundNone]], ownOpts()).map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>'; }).join(''); $('psnd').value = state.parts.snd; }
    $('parts-bell').setAttribute('aria-pressed', String(state.parts.rem));
    var mb = $('meal-bell'); if (mb) mb.setAttribute('aria-pressed', String(state.meal.rem || state.meal.beg));
    setSeg('testseg', state.fake); $('tst-fake').hidden = !state.tests;
    reveal('rem-sound-row', showSnd); // the sound is a notification channel: only the app has them
    if (showSnd) {
      var opts = soundKeys().map(function (k) { return [k, t.sounds[k]]; }).concat([['none', t.soundNone]]);
      opts = opts.concat(ownOpts());
      $('rem-sound').innerHTML = opts.map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>'; }).join('');
      $('rem-sound').value = state.rem.sound;
    }
    $('rd8').setAttribute('aria-pressed', String(state.rem.d8));
    $('rd14').setAttribute('aria-pressed', String(state.rem.d14));
    $('rd15').setAttribute('aria-pressed', String(state.rem.d15));
    reveal('rem-days-row', sutta());
    $('rem-msg').textContent = state.remMsg || (permission === 'denied' ? t.remDenied : permission === 'unsupported' ? t.remUnsupported : ''); // when the next one comes is said under each switch
    $('rem-note').textContent = inApp ? t.remAppNote : t.remNote;
    var due = reminderList(L.rows, L.byYmd).filter(function (i) { return i.when > Date.now(); }); // the proof that the reminders are set: when the next one comes
    function nx(pred, on) { if (!on) return ''; var i = due.filter(pred)[0]; return i ? t.remNext(F.remWhen.format(i.when), i.title) : t.remNone; }
    function nxWhen(pred, on) { if (!on) return ''; var i = due.filter(pred)[0]; return i ? t.remNx(F.remWhen.format(i.when)) : t.remNone; }
    $('rem-next').textContent = nxWhen(function (i) { return !i.kind && !i.meal && !i.day; }, state.rem.on);
    $('remday-next').textContent = nxWhen(function (i) { return !!i.day; }, state.rem.day);
    $('mnext').textContent = nx(function (i) { return i.meal; }, state.meal.rem || state.meal.beg);
    $('pnext').textContent = nx(function (i) { return i.kind === 'part'; }, state.parts.rem);
    $('b-cal').style.display = $('d-cal').style.display = inApp ? 'none' : ''; // in the app the reminders are the device's own
    $('sub-apple').href = feedUrl('webcal');
    $('sub-google').href = 'https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(feedUrl('webcal'));
  }
  // The calendar file (one-off, the next 12 months) and the subscription feed (renews itself) come from the same core; the feed
  // is a plain URL with the choices in its query, so nothing is stored on our side.
  function feedUrl(scheme) {
    var host = /^(localhost|127\.)/.test(location.hostname) ? 'https://dhamma.gift' : location.origin;
    var q = ['lang=' + lang, 'tz=' + encodeURIComponent(state.tz), 'scheme=' + (sutta() ? 'sutta' : 'modern'), 'lead=' + state.rem.lead,
      'd8=' + (state.rem.d8 ? 1 : 0), 'd14=' + (state.rem.d14 ? 1 : 0), 'd15=' + (state.rem.d15 ? 1 : 0)];
    if (state.rem.day) { q.push('day=' + String(state.rem.dayAt).replace(':', '')); if (!state.rem.on) q.push('adv=0'); } // the reminder on the Uposatha day; without the one ahead when that is off
    if (state.loc) q.push('lat=' + state.loc.lat, 'lon=' + state.loc.lon);
    var url = host + '/uposatha.ics?' + q.join('&');
    return scheme === 'webcal' ? url.replace(/^https?:/, 'webcal:') : url;
  }
  function downloadIcs() {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([C.buildIcs({ lang: lang, tz: state.tz, sutta: sutta(), loc: state.loc, rem: state.rem, days: 366 })], { type: 'text/calendar' }));
    a.download = 'uposatha.ics';
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- key suttas and the reader ----------
  var rdCur = -1;
  function passageLabel(i) { var p = PASSAGES[i][1].split(' · '); return p.length > 1 ? p[0] + ' · ' + p[1].split('|')[lang === 'ru' ? 1 : 0] : p[0]; }
  function readerLabel(i) { var l = passageLabel(i); return lang === 'ru' ? l.replace(/^AN /, 'АН ').replace(/^MN /, 'МН ') : l; }
  function paintKeys() {
    $('keylist').innerHTML = KEYS[lang].map(function (g) {
      return '<li class="kq"><details name="keyq"><summary>' + esc(g[0]) + '</summary><ul>' + g[1].map(function (k) {
        return '<li' + (k[2] === 'gap' ? ' class="gap"' : '') + '><b class="selectable">' + k[0] + '</b> — ' + k[1].replace(/\{(\d+)\}/g, function (_, n) { return '<button class="rd" type="button" data-i="' + n + '">' + (lang === 'ru' ? 'Читать →' : 'Read →') + '</button>'; }) + '</li>';
      }).join('') + '</ul></details></li>'; // each question is a drawer: the list is not long any more
    }).join('');
    $('rd-sel').innerHTML = PASSAGES.map(function (p, i) { return '<option value="' + i + '">' + esc(readerLabel(i)) + '</option>'; }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('.rd'), function (b) { b.onclick = function () { readSutta(+b.getAttribute('data-i')); }; });
    markPali($('keylist'));
    markReader();
  }
  function readerUrl(i) { return '/' + PASSAGES[i][0] + '?lang=' + lang + '&hide=id'; } // the suttas open without the segment ids
  function outside(url) { if (/^\/[a-z-]+\d[\w.:-]*(\?|$)/i.test(url) && !/[?&]hide=/.test(url)) url += (url.indexOf('?') < 0 ? '?' : '&') + 'hide=id'; window.open('https://dhamma.gift' + url, '_blank', 'noopener'); } // in the app the sutta is read on the site (or in its app), not in a frame here
  function readSutta(i, quiet) {
    if (document.body.classList.contains('app') && (!document.body.classList.contains('wide') || document.body.classList.contains('wide-app'))) { outside(readerUrl(i)); return; } // a wide screen reads beside the questions
    rdCur = i; $('reader').hidden = false; $('rd-now').textContent = readerLabel(i); $('rd-sel').value = String(i);
    $('rd-new').href = readerUrl(i); $('rd-frame').src = readerUrl(i); markReader();
    if (!quiet && !document.body.classList.contains('wide')) $('reader').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  // any passage of the slideshow opens in the same reader at the bottom (a middle click or ctrl-click still opens a tab)
  function readRef(ref, label) {
    var url = '/' + ref + '?lang=' + lang + '&hide=id';
    if (document.body.classList.contains('app') && (!document.body.classList.contains('wide') || document.body.classList.contains('wide-app'))) { outside(url); return; }
    rdCur = -1; $('reader').hidden = false; $('rd-now').textContent = label; $('rd-sel').selectedIndex = -1;
    $('rd-new').href = url; $('rd-frame').src = url; markReader();
    $('reader').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function markReader() { var open = !$('reader').hidden; Array.prototype.forEach.call(document.querySelectorAll('.rd'), function (b) { b.setAttribute('aria-current', String(open && +b.getAttribute('data-i') === rdCur)); }); }

  // ---------- slideshow: sutta lines for the day, for keeping the Uposatha, and at random ----------
  var quotes = null, quotesLoading = false, slides = [], slSig = '', carousel = null;
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x; } return a; }
  // The first wave is for the 8th, 14th and 15th day when one is now or begins within a day; then the general lines, then a few at random.
  function buildSlides(days) {
    var all = quotes.filter(function (q) { return q[lang] || q.kind !== 'random'; }); // a random line with no translation into the page's language is left out; the key ones are shown in English
    var sp = all.filter(function (q) { return q.kind === 'special' && q.days.some(function (d) { return days.indexOf(d) !== -1; }); });
    // The show is short (at most 6, owner): two of each - the special lines that fit the day, the general ones, and the random
    // ones (those that name the days 14, 15, 8 first). The special pair is picked at random from those that fit, so the show changes.
    var named = /cātuddas|pannaras|aṭṭham/i;
    var rnd = shuffle(all.filter(function (q) { return q.kind === 'random'; }));
    rnd = rnd.filter(function (q) { return named.test(q.pli); }).concat(rnd.filter(function (q) { return !named.test(q.pli); }));
    sp = shuffle(sp).slice(0, 2).sort(function (a, b) { return a.days.length - b.days.length; }); // of the two, a line for this very day first
    slides = sp.concat(shuffle(all.filter(function (q) { return q.kind === 'general'; })).slice(0, 2), rnd.slice(0, 2));
  }
  function slideText(q) { return q[lang] || q.en; }
  // The key words of the Uposatha (the day, its number, the parts of the day) are picked out in the Pali and in the translations.
  var KW = {
    pli: /(uposath|aṭṭham|cātuddas|pannaras|pāṭihāriy|pubbaṇhasamay|majjhanhikasamay|sāyanhasamay|yāma|divāvihār|paṭisallān)[\p{L}]*/giu,
    ru: /(упосатх|восьм|четырнадцат|пятнадцат)[\p{L}]*/giu,
    en: /(uposatha|sabbath|observance|eighth|fourteenth|fifteenth|watch)[\p{L}]*/giu,
  };
  function hl(text, re) { return esc(text).replace(re, '<b class="match finder">$&</b>'); } // the same look as a found word in the search results
  function trHtml(q) { return esc(slideText(q)); } // only the Pali is picked out; the translation stays plain
  function plate(q) { return '<i class="plate" data-k="' + q.kind + '">' + esc(t['f' + q.kind.charAt(0).toUpperCase() + q.kind.slice(1)]) + '</i>'; }
  function citeId(q) { return q.ref.split(':')[0]; } // dn1, an3.37 ... as everywhere on the site
  function citeText(q) { return citeId(q) + (q[lang] ? '' : ' · EN') + ' — ' + t.readIt; }
  // A slide has a fixed size, so a long text is cut down to the part that speaks of the Uposatha: from a little before the first key
  // word, as many characters as fit (fewer on a phone), with "..." where it was cut.
  function excerpt(text, re, max) {
    text = String(text).replace(/\s+/g, ' ').trim();
    if (text.length <= max) return text;
    var m = new RegExp(re.source, 'iu').exec(text), pos = m ? m.index : 0, start = Math.max(0, pos - Math.floor(max * 0.25));
    if (start > 0) { var sp = text.indexOf(' ', start); if (sp !== -1 && sp < pos) start = sp + 1; }
    var end = Math.min(text.length, start + max);
    if (end < text.length) { var sp2 = text.lastIndexOf(' ', end); if (sp2 > start + max * 0.6) end = sp2; }
    return (start > 0 ? '… ' : '') + text.slice(start, end) + (end < text.length ? ' …' : '');
  }
  function limits() { return window.innerWidth >= 700 ? { pli: 180, tr: 170, pairs: 3 } : window.innerWidth >= 400 ? { pli: 90, tr: 90, pairs: 2 } : { pli: 70, tr: 70, pairs: 2 }; } // the long ones are cut to the key words: the narrower the screen, the shorter
  // a verse: at most `n` lines, the window that holds the most key words
  function verseWindow(lines, n) {
    if (lines.length <= n) return lines;
    var best = 0, bestN = -1;
    for (var i = 0; i + n <= lines.length; i++) {
      var c = 0; lines.slice(i, i + n).forEach(function (l) { if (new RegExp(KW.pli.source, 'iu').test(l.pli)) c++; });
      if (c > bestN) { bestN = c; best = i; }
    }
    return lines.slice(best, best + n);
  }
  var CHEV = '<svg class="dg-slides-chev" viewBox="0 0 320 512" width="10" height="10" fill="currentColor" aria-hidden="true"><path d="M278.6 233.4c12.5 12.5 12.5 32.8 0 45.3l-160 160c-12.5 12.5-32.8 12.5-45.3 0s-12.5-32.8 0-45.3L210.7 256 73.4 118.6c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0l160 160z"/></svg>';
  var ARW = ['M41.4 233.4c-12.5 12.5-12.5 32.8 0 45.3l160 160c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L109.3 256 246.6 118.6c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0l-160 160z', 'M278.6 233.4c12.5 12.5 12.5 32.8 0 45.3l-160 160c-12.5 12.5-32.8 12.5-45.3 0s-12.5-32.8 0-45.3L210.7 256 73.4 118.6c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0l160 160z'];
  function slideHtml(q, i) {
    var L = limits(), trKw = q[lang] ? KW[lang] : KW.en, body;
    if (q.lines) { // a verse: each line of the Pali with its translation under it, as the reader shows gathas
      var per = window.innerWidth >= 700 ? { p: 58, t: 62 } : window.innerWidth >= 400 ? { p: 34, t: 40 } : { p: 24, t: 28 }; // a day told in three parts: each part is cut to a line
      body = '<div class="sl-g">' + (q.grouped ? q.lines : verseWindow(q.lines, L.pairs)).map(function (l) {
        var pl = q.grouped ? excerpt(l.pli, KW.pli, per.p) : l.pli, tr = q.grouped ? excerpt(l[lang] || l.en, trKw, per.t) : (l[lang] || l.en);
        return '<b class="sl-gp pli-lang" lang="pi">' + hl(pl, KW.pli) + '</b><span class="sl-gt">' + esc(tr) + '</span>';
      }).join('') + '</div>';
    } else body = '<h5 class="pli-lang" lang="pi">' + hl(excerpt(q.pli, KW.pli, L.pli), KW.pli) + '</h5><span>' + esc(excerpt(slideText(q), trKw, L.tr)) + '</span>';
    return '<div class="carousel-item' + (i === 0 ? ' active' : '') + '">' + plate(q) + body + '<br><a href="/' + esc(q.ref) + '?lang=' + lang + '" target="_blank" rel="noopener" class="text-start">' + esc(citeText(q)) + CHEV + '</a></div>';
  }
  // The slideshow itself is the home page's (Bootstrap carousel, home.css); this fills it and does what home.js does around it:
  // the dots taper with the distance from the active one, and the card keeps one height.
  // One fixed height: the tallest slide (all are cut to a bounded size), so the card never changes size. It cannot be measured while the card is
  // hidden (another tab of the app), so it is measured again when the card shows and when the width changes.
  function fitSlides() {
    var el = $('dg-carousel'), inner = el && el.querySelector('.carousel-inner'); if (!inner || !el.getClientRects().length) return;
    inner.style.height = ''; var tallest = 0;
    Array.prototype.forEach.call(inner.querySelectorAll('.carousel-item'), function (item) {
      var was = item.classList.contains('active');
      if (!was) { item.style.display = 'block'; item.style.position = 'absolute'; item.style.visibility = 'hidden'; item.style.width = '100%'; }
      tallest = Math.max(tallest, item.offsetHeight); // in layout pixels: the page may be zoomed by the size setting
      if (!was) { item.style.display = ''; item.style.position = ''; item.style.visibility = ''; item.style.width = ''; }
    });
    if (tallest) inner.style.height = Math.ceil(tallest) + 'px';
  }
  var fitTimer = 0;
  window.addEventListener('resize', function () { clearTimeout(fitTimer); fitTimer = setTimeout(fitSlides, 150); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fitSlides(); });
  function renderCarousel() {
    var el = $('dg-carousel'), still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (carousel) { carousel.dispose(); carousel = null; }
    el.innerHTML = '<div class="dg-slides-box"><div class="carousel-inner">' + slides.map(slideHtml).join('') + '</div>' +
      ['prev', 'next'].map(function (d, n) { return '<button class="carousel-control-' + d + '" type="button" data-bs-target="#dg-carousel" data-bs-slide="' + d + '"><svg class="dg-slides-arw" viewBox="0 0 320 512" fill="currentColor" aria-hidden="true"><path d="' + ARW[n] + '"/></svg><span class="visually-hidden">' + d + '</span></button>'; }).join('') + '</div>' +
      '<div class="carousel-indicators">' + slides.map(function (_, i) { return '<button type="button" data-bs-target="#dg-carousel" data-bs-slide-to="' + i + '"' + (i === 0 ? ' class="active" aria-current="true"' : '') + ' aria-label="' + (i + 1) + '"></button>'; }).join('') + '</div>';
    function taper(active) { Array.prototype.forEach.call(el.querySelectorAll('.carousel-indicators [data-bs-slide-to]'), function (d, i) { d.setAttribute('data-d', Math.min(4, Math.abs(i - active))); }); }
    taper(0);
    if (!el.dgWired) { // the element stays, only its content is rebuilt
      el.dgWired = true;
      el.addEventListener('slide.bs.carousel', function (e) { taper(e.to); });
      el.addEventListener('slid.bs.carousel', reportHeight);
    }
    carousel = new bootstrap.Carousel(el, { interval: still ? false : 12000, ride: still ? false : 'carousel', pause: 'hover' });
    fitSlides();
    reportHeight();
  }
  // The whole library in a sheet like the home page's "all queries": one row per sutta (a sutta is one sutta, however many pieces of it
  // the slideshow shows), with its kind - the highest of its pieces - filterable and sortable.
  var slSort = 'kind', slFilter = 'all';
  var NIK = { an: 0, dn: 1, mn: 2, sn: 3 };
  // The four Nikayas alphabetically (an, dn, mn, sn), each by number, then the Khuddaka books alphabetically, then the Vinaya.
  function suttaKey(ref) {
    var m = ref.match(/^([a-z]+(?:-[a-z]+)*?)(\d+)(?:\.(\d+))?/) || [], pre = m[1] || ref;
    var grp = NIK[pre] !== undefined ? NIK[pre] : /^pli-tv/.test(ref) ? 5 : 4;
    return [grp, grp === 4 ? pre : grp === 5 ? ref.split(':')[0] : '', +(m[2] || 0), +(m[3] || 0)];
  }
  function cmpSutta(a, b) { var x = suttaKey(a.ref), y = suttaKey(b.ref); return x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) || x[2] - y[2] || x[3] - y[3]; }
  function suttaList() {
    var rank = { special: 0, general: 1, random: 2 }, by = {}, order = [];
    (quotes || []).filter(function (q) { return q[lang] || q.kind !== 'random'; }).forEach(function (q) {
      var id = citeId(q);
      if (!by[id]) { by[id] = { id: id, title: q.title || {}, kind: q.kind, ref: q.ref, note: q.note }; order.push(id); }
      else if (rank[q.kind] < rank[by[id].kind]) { by[id].kind = q.kind; by[id].ref = q.ref; by[id].note = q.note || by[id].note; }
    });
    return order.map(function (id) { return by[id]; });
  }
  function suttaRow(u) {
    var name = u.title[lang] || u.title.en || '';
    return '<a class="sr" href="/' + esc(u.ref) + '?lang=' + lang + '" target="_blank" rel="noopener"><b class="sid selectable">' + esc(u.id) + '</b><span class="sr-t"><span class="sg-t selectable">' + esc(u.title.pli || '') + (name && name !== u.title.pli ? ' <i>' + esc(name) + '</i>' : '') + '</span>' + (u.note && u.kind !== 'random' ? '<span class="sr-note">' + esc(u.note[lang] || u.note.en).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>') + '</span>' : '') + '</span>' + plate(u) + '<svg class="chev"><use href="#i-right"/></svg></a>';
  }
  function showAllSlides() {
    var all = suttaList(), counts = { all: all.length, special: 0, general: 0, random: 0 };
    all.forEach(function (u) { counts[u.kind]++; });
    $('sl-modal-title').textContent = t.slTitle + ' · ' + all.length;
    Array.prototype.forEach.call($('sl-sort').children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-s') === slSort)); });
    $('sl-filter').innerHTML = ['all', 'special', 'general', 'random'].map(function (k) {
      return '<button type="button" data-f="' + k + '" aria-pressed="' + (k === slFilter) + '">' + esc(k === 'all' ? t.fAll : t['f' + k.charAt(0).toUpperCase() + k.slice(1)]) + ' · ' + counts[k] + '</button>';
    }).join('');
    var list = all.filter(function (u) { return slFilter === 'all' || u.kind === slFilter; }), html = '';
    if (slSort === 'kind') {
      ['special', 'general', 'random'].forEach(function (k) {
        var part = list.filter(function (u) { return u.kind === k; }).sort(cmpSutta);
        if (part.length) html += '<h4>' + esc(t['f' + k.charAt(0).toUpperCase() + k.slice(1)]) + ' · ' + part.length + '</h4>' + part.map(suttaRow).join('');
      });
    } else html = list.sort(cmpSutta).map(suttaRow).join('');
    $('sl-all-list').innerHTML = html;
    if ($('sl-modal').getAttribute('data-open') !== 'true') openPanel('sl-modal');
  }
  function slidesFor(days) {
    if (!quotes) {
      if (!quotesLoading) { quotesLoading = true; fetch('/assets/js/uposatha-quotes.json').then(function (r) { return r.json(); }).then(function (d) { quotes = d; slSig = ''; paint(); }).catch(function () { quotesLoading = false; }); }
      return;
    }
    var sig = days.join(',') + lang;
    $('slides').hidden = false;
    if (sig !== slSig) { slSig = sig; buildSlides(days); renderCarousel(); } // a new show only when the day or the language changes: a repaint must not restart it
  }

  // ---------- height for the docs frame ----------
  function reportHeight() {
    // The height of the content itself, not of the document: documentElement.scrollHeight is never smaller than the frame it
    // sits in, so after a tall view the frame could not shrink back.
    if (embed && parent !== window) {
      var h = Math.ceil(document.querySelector('main').getBoundingClientRect().height) + 2;
      parent.postMessage({ dgFrameHeight: h, dgUposathaHeight: h }, '*');
    }
  }

  // ---------- contents of the page (a column on the right of wide screens) ----------
  var TOC = [['s-summary', 'tSummary'], ['slides', 'tSuttas'], ['s-calendar', 'tCalendar'], ['parts', 'tParts'], ['keys', 'tKeys'], ['soft', 'tSoft']];
  function paintToc() {
    $('toc').innerHTML = '<b>' + esc(t.tocH) + '</b>' + TOC.map(function (r) { return '<a href="#' + r[0] + '" data-to="' + r[0] + '">' + esc(t[r[1]]) + '</a>'; }).join('');
    Array.prototype.forEach.call($('toc').querySelectorAll('a'), function (a) {
      a.onclick = function (e) {
        e.preventDefault(); var id = a.getAttribute('data-to');
        $(id).scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
    markToc();
  }
  function markToc() { // the section in view is the current one
    var cur = TOC[0][0], line = window.innerHeight * 0.35;
    TOC.forEach(function (r) { var e = $(r[0]); if (e && !e.hidden && e.getBoundingClientRect().top <= line) cur = r[0]; });
    Array.prototype.forEach.call($('toc').querySelectorAll('a'), function (a) { a.setAttribute('aria-current', String(a.getAttribute('data-to') === cur)); });
  }

  // ---------- events ----------
  function wire() {
    $('ctx-change').onclick = function () { openSettings('loc-block'); };
    document.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('a.setplace'); if (a) { e.preventDefault(); openSettings(e.target.closest('.noonlink') ? 'noon-block' : 'loc-block'); } });
    $('scrim').onclick = closeAll;
    // A finger pulls a sheet (the calendar, the whole library) down to close it, as the home page's sheets do (home.js enableSwipeDown). Touch
    // only; a drag that starts on a list not scrolled to its top is a scroll and is left alone, a mostly-sideways move is never a sheet drag.
    Array.prototype.forEach.call(document.querySelectorAll('.sheet'), function (sheet) {
      var startX = 0, startY = 0, startT = 0, dy = 0, base = null, tracking = false, dragging = false, scroller = null;
      function release(close) { dragging = tracking = false; sheet.style.transition = ''; sheet.style.transform = ''; if (close) closeAll(); }
      sheet.addEventListener('touchstart', function (e) {
        tracking = e.touches.length === 1; dragging = false; if (!tracking) return;
        startX = e.touches[0].clientX; startY = e.touches[0].clientY; startT = Date.now(); dy = 0; scroller = null;
        for (var n = e.target; n && n !== sheet; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) { scroller = n; break; }
      }, { passive: true });
      sheet.addEventListener('touchmove', function (e) {
        if (!tracking) return;
        var x = e.touches[0].clientX, y = e.touches[0].clientY; dy = y - startY;
        if (!dragging) {
          if (Math.abs(x - startX) > 8 && Math.abs(x - startX) > Math.abs(dy)) { tracking = false; return; }
          if (dy < 0 || (scroller && scroller.scrollTop > 0)) { startY = y; startT = Date.now(); dy = 0; return; }
          if (dy < 8) return;
          dragging = true; base = new DOMMatrix(getComputedStyle(sheet).transform); sheet.style.transition = 'none'; // the resting place: centred on the site, the bottom of the screen in the app
        }
        e.preventDefault();
        sheet.style.transform = 'translate(' + base.m41 + 'px,' + (base.m42 + Math.max(0, dy)) + 'px)';
      }, { passive: false });
      sheet.addEventListener('touchend', function () {
        if (!dragging) { tracking = false; return; }
        release(dy > 90 || (dy > 30 && dy / Math.max(1, Date.now() - startT) > 0.5));
      });
      sheet.addEventListener('touchcancel', function () { if (dragging) release(false); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (b) { b.onclick = closeAll; });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAll(); });
    // The header hides on scrolling down and returns on a short scroll up, as on the rest of the site.
    var lastY = window.scrollY;
    window.addEventListener('scroll', function () {
      var y = window.scrollY, dy = y - lastY;
      document.body.classList.toggle('scrolled', y > 4); if (!document.body.classList.contains('app')) markToc(); // the contents list is not in the app: no layout read on every scroll frame
      if (dy > 8 && y > 80) { document.querySelector('.tbar').classList.add('away'); lastY = y; }
      else if (dy < -4 || y <= 80) { document.querySelector('.tbar').classList.remove('away'); lastY = y; }
    }, { passive: true });
    var pa = $('paliauto'), clr = $('dg-clear-btn');
    function syncClear() { clr.hidden = !pa.value; }
    pa.addEventListener('input', syncClear); pa.addEventListener('search', syncClear); // a suggestion picked from the list changes the value from code: watched below too
    setInterval(function () { if (!document.hidden) syncClear(); }, 400); // nothing to sync on a hidden page
    clr.onclick = function () { pa.value = ''; syncClear(); pa.focus(); };
    $('form').onsubmit = function (e) { e.preventDefault(); var q = $('paliauto').value.trim(); if (q) location.href = '/' + encodeURIComponent(q) + (lang === 'ru' ? '?lang=ru' : ''); };
    // ----- the app (Capacitor) or ?app=1: five tabs at the bottom, one section at a time
    (function () {
      var C = window.Capacitor;
      // Installed (PWA "Add to home screen" or the native app): the manifest's start_url carries ?app=1 for a
      // fresh install, but an already-installed icon keeps launching whatever start_url it had at install time
      // (dg-node #52 - the PWA opened as the plain site page). display-mode:standalone / navigator.standalone
      // (older iOS) is the durable signal - true whenever the page runs as an installed app, any URL, no param needed.
      var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
      var isApp = params.get('app') === '1' || standalone || !!(C && C.isNativePlatform && C.isNativePlatform());
      isApp = true; // one UX: no separate site layout any more; the width decides (app-wide.css)
      if (C && C.isNativePlatform && C.isNativePlatform()) document.body.classList.add('native');
      // The plain site in a browser (not the app, an installed PWA or ?app=1): only there the app's store badges show.
      if (!(params.get('app') === '1' || standalone || (C && C.isNativePlatform && C.isNativePlatform()))) document.body.classList.add('site');
      var nav = $('appnav'), tabs = nav.querySelectorAll('button');
      document.body.classList.add('app'); nav.hidden = false;
      document.addEventListener('click', function (e) { // every link to a page of the site leaves the app (a link to this page stays)
        var a = e.target.closest && e.target.closest('a[href^="/"]'); if (!a || /^\/uposatha-calendar/.test(a.getAttribute('href'))) return;
        // /4as is the quick window (Favorites and History, Subscriptions): it opens over this page, as on the search and the reader
        if (/^\/4as(\/|$)/.test(a.getAttribute('href')) && typeof window.toggleQuickModal === 'function') return;
        e.preventDefault(); e.stopPropagation(); outside(a.getAttribute('href')); // once: the page's own handlers do not see this click
      }, true);
      var brand = document.querySelector('#dg-drawer .dg-brand-link'); // the drawer's header stays the site's: the conch and dhamma.gift lead out to the site (or to its app)
      if (brand) { brand.setAttribute('href', 'https://dhamma.gift/'); brand.setAttribute('target', '_blank'); brand.setAttribute('rel', 'noopener'); }
      function barTitle(k) { var w = document.querySelector('.tbar .wordmark b'); if (!w) return; if (k === 'home') { w.classList.add('pli-lang'); w.setAttribute('lang', 'pi'); w.innerHTML = '<i class="up-ariy">Ariy</i>uposatha'; } else { w.classList.remove('pli-lang'); w.removeAttribute('lang'); w.textContent = { list: t.navList, cal: t.navCal, parts: t.navParts, keys: t.navKeys }[k] || 'Uposatha'; } }
      window.__upoBarTitle = function () { barTitle(document.body.getAttribute('data-app-tab') || 'home'); };
      function openTab(k, fromUrl) {
        barTitle(k); // the app bar names the screen
        if (k === 'list') { state.screen = state.screen === 'dates' ? 'dates' : 'list'; store('dgUposathaView', state.screen); } // the list tab keeps the view chosen in it
        else if (k === 'cal') { state.screen = 'cal'; store('dgUposathaView', 'cal'); }
        // a tab asked for in the address (a widget tap, ?tab=parts) is shown, not remembered: the icon keeps opening the user's own tab
        document.body.setAttribute('data-app-tab', k); if (!fromUrl) store('dgUposathaTab', k);
        if (k === 'home') setTimeout(fitSlides, 0); // the slideshow is measured when its tab shows (each measure lays the slides out: not on the other tabs)
        Array.prototype.forEach.call(tabs, function (b) { var v = String(b.getAttribute('data-tab') === k); if (b.getAttribute('aria-current') !== v) b.setAttribute('aria-current', v); }); // unchanged is left alone: the pill is already gliding
        // paintedAt 0 = the first tab at load: the page paints once right after wire(), not twice
        if (paintedAt && Date.now() - paintedAt > 30000) paint(); else syncScreen();
        window.scrollTo(0, 0);
      }
      Array.prototype.forEach.call(tabs, function (b) { b.onclick = function () { var k = b.getAttribute('data-tab'); haptic(); openTab(k); }; }); // the key suttas live in the summary
      // the drawer is under the bar: while it is open the pill sits on the gear; a tap on a tab closes the drawer and goes to that tab
      // the first item of the bar shows the moon of the Uposatha (see __upoMoon in paint)
      function moonSvg(m) {
        var f = Math.max(0, Math.min(1, m.f)), R = 9, rx = R * Math.abs(1 - 2 * f), d = f <= 0.02 ? '' : f >= 0.98 ? 'M12 3a9 9 0 1 1 0 18a9 9 0 1 1 0-18z' : 'M12 3A9 9 0 0 1 12 21A' + rx.toFixed(2) + ' 9 0 0 ' + (f < 0.5 ? 0 : 1) + ' 12 3z';
        return '<svg class="ic" data-moon="' + Math.round(f * 100) + (m.right ? 'r' : 'l') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity=".14"/><g' + (m.right ? '' : ' transform="translate(24 0) scale(-1 1)"') + '>' + (d ? '<path d="' + d + '" fill="currentColor" stroke="none"/>' : '') + '</g></svg>';
      }
      window.__upoNavMoon = function () { var i = nav.querySelector('[data-tab=home] i'), m = window.__upoMoon; if (i && m) { var h = moonSvg(m), cur = i.firstElementChild, key = Math.round(Math.max(0, Math.min(1, m.f)) * 100) + (m.right ? 'r' : 'l'); if (!cur || cur.getAttribute('data-moon') !== key) i.innerHTML = h; } }; // compared with what is there: the designer's script writes its own icon at load
      window.addEventListener('load', function () { setTimeout(window.__upoNavMoon, 100); setTimeout(window.__upoNavMoon, 700); });
      // the first time in the app, one friendly question about the place (the times are for it); "Later" is remembered
      (function () {
        var ask = document.createElement('section'); ask.className = 'placeask'; ask.id = 'place-ask'; ask.hidden = true;
        ask.innerHTML = '<p></p><div><button type="button" class="pa-yes"></button><button type="button" class="pa-no pa-later"></button><button type="button" class="pa-no pa-city"></button></div>';
        var ctx = document.querySelector('main.page .ctx'); if (!ctx) return; ctx.parentNode.insertBefore(ask, ctx);
        // by hand: the settings open at the place, the city field lit up (nothing is asked of the phone)
        ask.querySelector('.pa-city').onclick = function () { store('dgUposathaPlaceAsk', '1'); ask.hidden = true; openSettings('loc-block'); if (window.__upoRemAsk) window.__upoRemAsk(); };
        ask.querySelector('p').textContent = t.placeQ; ask.querySelector('.pa-yes').textContent = t.placeYes; ask.querySelector('.pa-city').textContent = t.placeCity; ask.querySelector('.pa-later').textContent = t.placeLater;
        ask.querySelector('.pa-yes').onclick = function () { haptic(); store('dgUposathaPlaceAsk', '1'); ask.hidden = true; if (window.__upoDetect) window.__upoDetect(true); };
        ask.querySelector('.pa-later').onclick = function () { store('dgUposathaPlaceAsk', '1'); ask.hidden = true; if (window.__upoRemAsk) window.__upoRemAsk(); };
        window.__upoPlaceAsk = function () { ask.hidden = !!state.loc || store('dgUposathaPlaceAsk') === '1'; ask.querySelector('p').textContent = t.placeQ; ask.querySelector('.pa-yes').textContent = t.placeYes; ask.querySelector('.pa-city').textContent = t.placeCity; ask.querySelector('.pa-later').textContent = t.placeLater; };
        window.__upoPlaceAsk();
      })();
      // Then, once, the reminders (owner: the reader should not have to find the settings to get them). Only after the place
      // question is out of the way, one card at a time; the permission is asked by "Turn on" alone; any answer is remembered.
      (function () {
        var ask = document.createElement('section'); ask.className = 'placeask'; ask.id = 'rem-ask'; ask.hidden = true;
        ask.innerHTML = '<p></p><div><button type="button" class="pa-yes"></button><button type="button" class="pa-no"></button><button type="button" class="pa-no pa-set"></button></div>';
        var place = $('place-ask'), ctx = document.querySelector('main.page .ctx'); if (!ctx) return; ctx.parentNode.insertBefore(ask, ctx);
        function done() { store('dgUposathaRemAsk', '1'); ask.hidden = true; }
        ask.querySelector('.pa-yes').onclick = function () { haptic(); done(); var b = $('sw-rem').querySelector('[data-v="1"]'); if (b) b.click(); };
        ask.querySelector('.pa-no').onclick = done;
        ask.querySelector('.pa-set').onclick = function () { done(); openSettings('sw-rem-row'); };
        window.__upoRemAsk = function () {
          ask.hidden = state.rem.on || state.rem.day || store('dgUposathaRemAsk') === '1' || !!(place && !place.hidden);
          ask.querySelector('p').textContent = t.remQ; ask.querySelector('.pa-yes').textContent = t.remYes;
          ask.querySelector('.pa-no').textContent = t.remNo; ask.querySelector('.pa-set').textContent = t.remSet;
        };
        window.__upoRemAsk();
      })();
      // the gear and the theme in the corner of the app bar
      // while the drawer opens, the two buttons of the bar go to where the drawer's own share and close buttons are (its final place, not where it is now)
      function dock() {
        var dr = $('dg-drawer'), cl = dr.querySelector('.dg-drawer-close'), sh = dr.querySelector('.dg-drawer-share'); if (!cl || !sh) return;
        var z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1, m = new DOMMatrix(getComputedStyle(dr).transform), pairs = [[$('app-gear'), cl], [$('app-theme'), sh]];
        pairs.forEach(function (p) {
          var a = p[0].getBoundingClientRect(), b = p[1].getBoundingClientRect();
          p[0].style.setProperty('--tx', ((b.x - m.m41 * z + b.width / 2 - (a.x + a.width / 2)) / z) + 'px'); p[0].style.setProperty('--ty', ((b.y - m.m42 * z + b.height / 2 - (a.y + a.height / 2)) / z) + 'px'); // the rects are screen pixels, the transform is local: the page zoom lies between
        });
        document.querySelector('.tbar').classList.remove('away');
      }
      var docked = false;
      new MutationObserver(function () { var open = document.body.classList.contains('dg-drawer-open'); if (open && !docked) dock(); docked = open; }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
      $('app-gear').onclick = function () { if (document.body.classList.contains('dg-drawer-open')) document.querySelector('#dg-drawer .dg-drawer-close').click(); else document.querySelector('.dg-menu-btn').click(); };
      function syncDark() { document.body.setAttribute('data-dark', String(document.body.classList.contains('dark'))); }
      $('app-theme').onclick = function () { // dark <-> light: the drawer's own switch does it (dark, light, auto)
        if (document.body.classList.contains('dg-drawer-open')) { document.querySelector('#dg-drawer .dg-drawer-share').click(); return; } // in the open drawer this button is the share button
        var seg = document.querySelectorAll('#dg-theme-seg button'); if (seg.length < 2) return;
        seg[document.body.getAttribute('data-dark') === 'true' ? 1 : 0].click(); setTimeout(syncDark, 50);
      };
      syncDark(); setTimeout(syncDark, 600); new MutationObserver(syncDark).observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
      var closeBtn = document.querySelector('#dg-drawer .dg-drawer-close'), wasOpen = false, goTo = null;
      function setCurrent(k) { Array.prototype.forEach.call(tabs, function (b) { b.setAttribute('aria-current', String(b.getAttribute('data-tab') === k)); }); }
      new MutationObserver(function () {
        var open = document.body.classList.contains('dg-drawer-open'); if (open === wasOpen) return; wasOpen = open;
        if (!open) setCurrent(goTo || document.body.getAttribute('data-app-tab') || 'home'); // a tab was tapped: the pill goes straight to it (it may be the tab we came from)
        goTo = null;
      }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
      nav.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('button'); if (!b || !wasOpen || !closeBtn) return;
        goTo = b.getAttribute('data-tab'); closeBtn.click(); // a tab: the drawer goes, the tab's own handler follows
      }, true);
      if ($('up-ver')) $('up-ver').textContent = window.__DG_APP_VERSION__ || 'preview'; // the native shell sets the real one
      // The web page has no version number of its own: it says when it was last updated (its script's Last-Modified, the day
      // the server got this version), which is what support needs to know.
      if ($('up-ver') && !window.__DG_APP_VERSION__ && !(C && C.isNativePlatform && C.isNativePlatform())) {
        var verLabel = document.querySelector('.up-ver [data-t="appVer"]');
        if (verLabel) { verLabel.setAttribute('data-t', 'siteVer'); verLabel.textContent = t.siteVer; }
        // the site's build time (offline/build-id.json, written at each start of the server): the script has no Last-Modified
        // (static files are sent with an ETag only), and new Date(null) read as 01-01-1970 (Sadda 20.11)
        fetch('/offline/build-id.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (j) {
          var d = new Date(j && j.built_at);
          if (j && j.built_at && !isNaN(d)) $('up-ver').textContent = ('0' + d.getDate()).slice(-2) + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + d.getFullYear();
        }).catch(function () { /* stays "preview" */ });
      }
      if ($('up-privacy')) $('up-privacy').addEventListener('click', function () { this.href = 'https://dhamma.gift' + (lang === 'ru' ? '/ru' : '') + '/docs/policies'; }); // the language of the moment
      var urlTab = params.get('tab'), last = urlTab || store('dgUposathaTab'); openTab(/^(home|list|cal|parts|keys)$/.test(last || '') ? last : 'home', !!urlTab);
      // The app asks the page that is already open for a route (a tap on a widget or a shortcut while the app runs): the same
      // as ?tab=..&day=..&moon=1 at load, without loading the page again (which showed as open - blank - open).
      state.calTo = state.selected; // ?day= at load: the calendar opens on that day's month too
      window.__upoRoute = function (route) {
        var q = new URLSearchParams(String(route).replace(/^[^?]*\?/, '')), tab = q.get('tab'), day = q.get('day');
        if (/^\d{4}-\d\d-\d\d$/.test(day || '')) { state.selected = day; state.calTo = day; }
        if (/^(home|list|cal|parts|keys)$/.test(tab || '')) openTab(tab, true);
        paint();
        if (q.get('moon') === '1') setTimeout(playMoon, 300);
      };
    })();
    onSeg('noonseg', function (v) { state.noon = v; store('dgUposathaNoon', v); paint(); });
    $('meal').onclick = function (e) { if (e.target.closest && e.target.closest('.noonlink')) { e.preventDefault(); openSettings('noon-block'); } };
    $('tab-dates').onclick = function () { state.screen = 'dates'; store('dgUposathaView', 'dates'); paint(); };
    onSeg('lv-seg', function (v) { state.screen = v; store('dgUposathaView', v); paint(); });
    $('tab-list').onclick = function () { state.screen = 'list'; store('dgUposathaView', 'list'); paint(); };
    $('tab-cal').onclick = function () { state.screen = 'cal'; store('dgUposathaView', 'cal'); paint(); };
    $('more').onclick = function () { state.months += 3; paint(); };
    $('cal-prev').onclick = function () { state.calOff--; paint(); };
    $('cal-next').onclick = function () { state.calOff++; paint(); };
    (function () { // a swipe over the month turns it (a finger, not only the arrows)
      var box = $('s-cal'), x0 = 0, y0 = 0, on = false;
      box.addEventListener('touchstart', function (e) { var t0 = e.touches[0]; x0 = t0.clientX; y0 = t0.clientY; on = e.touches.length === 1; }, { passive: true });
      box.addEventListener('touchend', function (e) {
        if (!on) return; on = false; var t1 = e.changedTouches[0], dx = t1.clientX - x0, dy = t1.clientY - y0;
        if (Math.abs(dx) > 60 && Math.abs(dx) > 1.6 * Math.abs(dy)) $(dx < 0 ? 'cal-next' : 'cal-prev').click();
      }, { passive: true });
    })();
    $('cal-today').onclick = function () { state.calOff = 0; state.selected = null; paint(); };
    function setLang(l) { lang = l; t = T[lang]; store('dhammaLanguage', lang); applyLang(); paintKeys(); paint(); if (window.__upoBarTitle) window.__upoBarTitle(); }
    // as in the dictionary: the logo and the name switch the language by a right click or a long press (a short click still goes home)
    Array.prototype.forEach.call(document.querySelectorAll('#wordmark, .up-shell-logo'), function (el) {
      var press = null, fired = false;
      // the site's own switch (the address and the drawer follow it); it comes back as dhamma:languagechange below
      function toggle() { var l = lang === 'ru' ? 'en' : 'ru'; if (window.DHAMMA_I18N && window.DHAMMA_I18N.setLanguage) window.DHAMMA_I18N.setLanguage(l); if (lang !== l) setLang(l); }
      el.addEventListener('contextmenu', function (e) { e.preventDefault(); toggle(); });
      el.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse' && e.button !== 0) return; fired = false; press = setTimeout(function () { fired = true; toggle(); }, 600); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (n) { el.addEventListener(n, function () { clearTimeout(press); }); });
      el.addEventListener('click', function (e) { if (fired) { e.preventDefault(); e.stopPropagation(); fired = false; } }); // a long press already acted (switched the language); the trailing click must not also open the dictionary on the name
    });
    // Language and theme are the site's own (dhamma-i18n.js, themeswitch.js): this page follows them
    document.addEventListener('dhamma:languagechange', function (e) { var l = ((e.detail && e.detail.language) || '').slice(0, 2) === 'ru' ? 'ru' : 'en'; if (l !== lang) setLang(l); });
    new MutationObserver(function () { var v = document.documentElement.getAttribute('data-bs-theme'); if (v && v !== document.documentElement.getAttribute('data-theme')) { document.documentElement.setAttribute('data-theme', v); document.body.classList.toggle('dark', v === 'dark'); } }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });
    window.dgAnnounceLanguage = window.dgAnnounceLanguage || function (l) { toast(l === 'ru' ? 'Русский' : 'English'); };
    window.dgDrawerHelpHref = function () { return t.docs; };
    function copyLink(title, url) { // the address in a box to copy by hand where the clipboard is missing or refused
      if (!navigator.clipboard) { window.prompt(title, url); return; }
      navigator.clipboard.writeText(url).then(function () { toast(t.linkCopied); }, function () { window.prompt(title, url); });
    }
    function share() { // the native share sheet where there is one, else the link is copied
      var url = location.origin + '/uposatha-calendar' + (lang === 'ru' ? '?lang=ru' : '');
      if (navigator.share) navigator.share({ title: t.shareTitle, url: url }).catch(function () { /* cancelled */ });
      else copyLink(t.shareTitle, url);
    }
    function openCal() { var c = document.querySelector('#dg-drawer .dg-drawer-close'); if (c && !$('dg-drawer').hidden) c.click(); openPanel('cal-modal'); }
    $('b-share').onclick = $('d-share').onclick = share;
    $('b-cal').onclick = $('d-cal').onclick = openCal;
    $('p-ics').onclick = downloadIcs;
    $('sub-copy').onclick = function () { copyLink(t.copyLink, feedUrl('https')); };
    $('tz').onchange = function (e) { state.tz = e.target.value; store('dgUposathaTz', state.tz); paint(); };
    Array.prototype.forEach.call($('hemiseg').children, function (b) { b.onclick = function () { state.south = b.getAttribute('data-hemi') === 'south'; store('dgUposathaHemisphere', state.south ? 'south' : 'north'); paint(); }; });
    onSeg('weekseg', function (v) { weekPref = v; store('dgUposathaWeek', v); paint(); });
    onSeg('sw-sut', function (v) { state.ref = v === '1' ? 18 : 6; store('dgUposathaSutta', v); paint(); });
    onSeg('sw-det', function (v) { state.lite = v === '0'; store('dgUposathaLite', state.lite ? '1' : '0'); paint(); });
    onSeg('sw-moons', function (v) { state.allMoons = v === '1'; store('dgUposathaAllMoons', state.allMoons ? '1' : '0'); paint(); });
    function km(a, b, c, d) { var r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2), h = x * x + Math.cos(a * r) * Math.cos(c * r) * y * y; return 12742 * Math.asin(Math.sqrt(h)); }
    // A place the phone found is where the phone is: its zone is the phone's own. It used to be the nearest zone of a list (when the
    // phone's zone city was over 300 km away), and the times ran half an hour off the phone's clock (owner 2026-11-07).
    function followPhoneZone() { try { localStorage.removeItem('dgUposathaTz'); } catch (e) { /* storage off */ } state.tz = Intl.DateTimeFormat().resolvedOptions().timeZone || state.tz; }
    function setPlace(lat, lon, name) { // the place fixes the Sun; south of the equator flips the moon's shape
      state.loc = { lat: lat, lon: lon }; if (name) state.loc.name = name; store('dgUposathaLoc', JSON.stringify(state.loc));
      state.south = lat < 0; store('dgUposathaHemisphere', state.south ? 'south' : 'north');
    }
    function detectLocation(fresh) { // fresh: the position now, not the one the phone remembers; a failed try leaves the place as it was
      if (!navigator.geolocation) { state.locMsg = t.locDenied; paint(); return; }
      var btn = $('loc-refresh'); if (btn) btn.classList.add('spin'); else $('locnote').textContent = t.locFinding;
      navigator.geolocation.getCurrentPosition(function (pos) {
        // about a kilometre is plenty for a sunrise, and less to keep
        var la = Math.round(pos.coords.latitude * 100) / 100, lo = Math.round(pos.coords.longitude * 100) / 100;
        setPlace(la, lo); followPhoneZone(); state.locMsg = ''; paint();
      }, function () { if (state.loc) { if (btn) btn.classList.remove('spin'); var n = $('locnote'); if (n) n.textContent = t.locDenied; setTimeout(paint, 2500); return; } state.locMsg = t.locDenied; paint(); }, { timeout: 15000, maximumAge: fresh ? 0 : 3600000, enableHighAccuracy: !!fresh });
    }
    window.__upoDetect = detectLocation;
    // "Update my place: once a day": on opening (and on coming back to the app), when the last try is a day old, the place is
    // found again without a word — a failure keeps the old one. Tried at most once a day, so a refused permission is not asked again and again.
    function autoLocate() {
      if (!state.locAuto || !navigator.geolocation || Date.now() - (parseInt(store('dgUposathaLocAt'), 10) || 0) < 86400000) return;
      store('dgUposathaLocAt', String(Date.now()));
      navigator.geolocation.getCurrentPosition(function (pos) {
        var la = Math.round(pos.coords.latitude * 100) / 100, lo = Math.round(pos.coords.longitude * 100) / 100;
        if (state.loc && state.loc.lat === la && state.loc.lon === lo) return;
        setPlace(la, lo); followPhoneZone(); paint();
      }, function () { /* no answer: the place stays as it was */ }, { timeout: 15000, maximumAge: 3600000 });
    }
    onSeg('locautoseg', function (v) {
      state.locAuto = v === '1'; store('dgUposathaLocAuto', state.locAuto ? '1' : '0');
      if (state.locAuto) { store('dgUposathaLocAt', String(Date.now())); detectLocation(false); } else paint(); // turned on: now, and the permission is asked here
    });
    autoLocate();
    // The on/off settings as switches (owner: a switch reads as on/off; two buttons read like a choice, of a language or a
    // theme). The two-button group stays, hidden, as the state: setSeg/onSeg work as before, the switch mirrors it and presses it.
    ['sw-sut', 'sw-det', 'sw-moons', 'locautoseg', 'sw-rem', 'sw-remday', 'sw-msum', 'sw-mbeg', 'sw-mrem', 'sw-prem'].forEach(function (id) {
      var seg = $(id), label = seg && seg.previousElementSibling; if (!seg || !label) return;
      var row = document.createElement('label'); row.className = 'up-swrow'; row.id = id + '-row'; // openSettings() lights it up
      label.parentNode.insertBefore(row, label); row.appendChild(label);
      var sw = document.createElement('span'); sw.className = 'up-switch';
      sw.innerHTML = '<input type="checkbox" role="switch"><span class="up-track"></span><span class="up-thumb"></span>';
      row.appendChild(sw); seg.hidden = true;
      var input = sw.firstChild;
      function sync() { var on = seg.querySelector('[data-v="1"]'); input.checked = !!on && on.getAttribute('aria-pressed') === 'true'; }
      input.onchange = function () { var b = seg.querySelector('[data-v="' + (input.checked ? 1 : 0) + '"]'); if (b) b.click(); sync(); };
      new MutationObserver(sync).observe(seg, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] }); sync();
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) autoLocate(); });
    $('loc-btn').onclick = function () { detectLocation(false); };
    // The place by a city: our own suggestions (a native datalist has no list in the Android WebView and shows nothing on an empty field)
    var CITIES = Object.keys(ZONE_COORDS).map(function (z) { return { zone: z, name: z.split('/').pop().replace(/_/g, ' ') }; }).sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    var POPULAR = ['Asia/Almaty', 'Asia/Bangkok', 'Asia/Colombo', 'Asia/Kolkata', 'Asia/Kathmandu', 'Asia/Yangon', 'Asia/Tokyo', 'Europe/Moscow', 'Europe/London', 'America/New_York', 'Australia/Sydney'];
    function cityMatches(q) {
      q = q.trim().toLowerCase();
      if (!q) return POPULAR.filter(function (z) { return ZONE_COORDS[z]; }).map(function (z) { return { zone: z, name: z.split('/').pop().replace(/_/g, ' ') }; });
      var a = CITIES.filter(function (c) { return c.name.toLowerCase().indexOf(q) === 0; }), b = CITIES.filter(function (c) { return c.name.toLowerCase().indexOf(q) > 0 || (c.name.toLowerCase().indexOf(q) < 0 && c.zone.toLowerCase().indexOf(q) >= 0); });
      return a.concat(b).slice(0, 40);
    }
    function showCities() {
      var list = cityMatches($('city').value), ul = $('citylist');
      ul.innerHTML = list.map(function (c) { return '<li role="option" data-z="' + esc(c.zone) + '">' + esc(c.name) + '<small>' + esc(c.zone) + '</small></li>'; }).join('');
      ul.hidden = !list.length; $('city').setAttribute('aria-expanded', String(!ul.hidden));
    }
    function hideCities() { $('citylist').hidden = true; $('city').setAttribute('aria-expanded', 'false'); }
    function chooseCity(zone) { // a city: its time zone, its coordinates (so the real sunrise and sunset), its hemisphere
      var c = ZONE_COORDS[zone]; if (!c) return;
      state.tz = zone; store('dgUposathaTz', zone); setPlace(c[0], c[1], zone.split('/').pop().replace(/_/g, ' ')); state.locMsg = ''; hideCities(); paint();
    }
    $('city').addEventListener('focus', showCities); $('city').addEventListener('input', showCities);
    $('city').addEventListener('keydown', function (e) { if (e.key === 'Escape') hideCities(); if (e.key === 'Enter') { e.preventDefault(); var f = cityMatches($('city').value)[0]; if (f && $('city').value.trim()) chooseCity(f.zone); } });
    $('city').addEventListener('blur', function () { setTimeout(hideCities, 150); }); // after a tap on a suggestion has been handled
    $('citylist').addEventListener('pointerdown', function (e) { var li = e.target.closest && e.target.closest('li[data-z]'); if (li) { e.preventDefault(); chooseCity(li.getAttribute('data-z')); } });
    function saveRem() { store('dgUposathaRemind', JSON.stringify(state.rem)); }
    function remSwitch(id, k) { // the two switches of the Uposatha reminders (ahead: "on", on the day: "day") ask for the permission the same way
      onSeg(id, function (v) {
        state.remMsg = '';
        if (v === '0' || state.rem[k]) { state.rem[k] = false; saveRem(); paint(); return; }
        var LN = nativePlugin();
        if (LN) {
          LN.requestPermissions().then(function (r) { state.rem[k] = !!(r && r.display === 'granted'); if (!state.rem[k]) state.remMsg = t.remDenied; saveRem(); paint(); }).catch(function () { state.remMsg = t.remUnsupported; paint(); });
          return;
        }
        if (!('Notification' in window)) { state.remMsg = t.remUnsupported; paint(); return; }
        Notification.requestPermission().then(function (perm) { state.rem[k] = perm === 'granted'; if (perm !== 'granted') state.remMsg = t.remDenied; saveRem(); paint(); });
      });
    }
    remSwitch('sw-rem', 'on'); remSwitch('sw-remday', 'day');
    $('rem-dayat').onchange = function (e) { if (/^\d\d:\d\d$/.test(e.target.value)) { state.rem.dayAt = e.target.value; saveRem(); paint(); } };
    function saveMeal() { store('dgUposathaMeal', JSON.stringify(state.meal)); }
    $('twi').onchange = function (e) { state.twi = e.target.value; store('dgUposathaTwi', state.twi); paint(); };
    // The test of the parts: all six, 12 seconds apart, each with its own sound (the spoken name by default), through the same channels as the real ones
    function testParts(LN, at, msg, shown) {
      var all = t.dayParts.concat(t.nightParts), keys = PART_KEYS; // the order of PART_KEYS: three day parts, then three night parts
      var items = all.map(function (n, i) { var k = keys[i]; return { title: n[0], body: t.partsBody(n[1], n[2].replace(/\*+$/, '')), partKey: k, at: at.getTime() + i * 12000 }; });
      function sndOf(it) { return state.parts.snd === 'voice' ? 'part-' + it.partKey : state.parts.snd; }
      if (LN) {
        LN.requestPermissions().then(function (r) { if (!(r && r.display === 'granted')) { msg.textContent = t.tstDenied; return; }
          return Promise.all(items.map(function (it) { return channelFor(LN, sndOf(it)); })).then(function (ch) {
            return LN.schedule({ notifications: items.map(function (it, i) { return { id: 7993 + i, title: it.title, body: it.body, channelId: ch[i], schedule: { at: new Date(Math.max(it.at, Date.now() + 3000)), allowWhileIdle: true }, extra: { url: '/uposatha-calendar' } }; }) });
          }).then(shown); }).catch(function () { msg.textContent = t.remUnsupported; });
        return;
      }
      if (!('Notification' in window)) { msg.textContent = t.remUnsupported; return; }
      Notification.requestPermission().then(function (perm) { if (perm !== 'granted') { msg.textContent = perm === 'denied' ? t.tstBlocked : t.tstDenied; return; }
        items.forEach(function (it) { setTimeout(function () {
          showWeb(it.title, { body: it.body, icon: '/assets/img/pwa-bold-monocolor-192.png' }).catch(function () { msg.textContent = t.tstBlocked; });
          playSound(sndOf(it));
        }, Math.max(0, it.at - Date.now())); });
        shown(); });
    }
    var tstMin = 0; setSeg('tst-min', 0); onSeg('tst-min', function (v) { tstMin = +v; setSeg('tst-min', v); });
    $('tst-go').onclick = function () { // a test reminder in 1-2 minutes, through the same channels and sounds as the real ones
      var kind = $('tst-kind').value, at = new Date(Date.now() + tstMin * 60000), F = formats(), msg = $('tst-msg'), title = t.tstTitle(kind), LN = nativePlugin();
      function shown() { msg.textContent = tstMin ? t.tstSet(at.toLocaleTimeString(t.locale, { hour: '2-digit', minute: '2-digit' })) : t.tstNow; }   // the phone's own clock: a test comes "in 1 min" by it, not by the calendar place's zone (owner 2026-11-07: 19:05 shown at 19:34)
      if (kind === 'parts') { testParts(LN, at, msg, shown); return; }
      if (LN) {
        var snd = kind === 'upo' ? [state.rem.sound, state.rem.ownChannel] : kind === 'beg' ? [state.meal.begSnd] : [state.meal.snd];
        LN.requestPermissions().then(function (r) { if (!(r && r.display === 'granted')) { msg.textContent = t.tstDenied; return; }
          return channelFor(LN, snd[0], snd[1]).then(function (channelId) { return LN.schedule({ notifications: [{ id: 7990 + (+(kind === 'beg') * 1) + (+(kind === 'end') * 2), title: title, body: t.tstBody, channelId: channelId, schedule: { at: at, allowWhileIdle: true }, extra: { url: '/uposatha-calendar' } }] }); }).then(shown); }).catch(function () { msg.textContent = t.remUnsupported; });
        return;
      }
      if (!('Notification' in window)) { msg.textContent = t.remUnsupported; return; }
      Notification.requestPermission().then(function (perm) { if (perm !== 'granted') { msg.textContent = perm === 'denied' ? t.tstBlocked : t.tstDenied; return; }
        function fire() { showWeb(title, { body: t.tstBody, icon: '/assets/img/pwa-bold-monocolor-192.png' }).catch(function () { msg.textContent = t.tstBlocked; }); playSound(kind === 'upo' ? state.rem.sound : kind === 'beg' ? state.meal.begSnd : state.meal.snd); } // the page must stay open on the site
        if (tstMin) setTimeout(fire, tstMin * 60000); else fire();
        shown(); });
    };
    (function () { // seven quick taps on the app version show or hide the tests
      var taps = 0, timer2 = 0, v = $('up-ver'); if (!v) return;
      v.parentNode.addEventListener('click', function () {
        taps++; clearTimeout(timer2); timer2 = setTimeout(function () { taps = 0; }, 1500);
        if (taps >= 7) { taps = 0; state.tests = !state.tests; store('dgUposathaTests', state.tests ? '1' : '0'); paint(); toast(state.tests ? t.testsOn : t.testsOff); }
      });
    })();
    onSeg('testseg', function (v) { state.fake = v; store('dgUposathaFake', v); paint(); });
    onSeg('sw-msum', function (v) { state.meal.sum = v === '1'; saveMeal(); paint(); });
    function mealSwitch(key) { // a meal reminder on: the permission first (the same flow as the Uposatha reminders)
      return function (v) {
        state.remMsg = '';
        if (v === '0' || state.meal[key]) { state.meal[key] = false; saveMeal(); paint(); return; }
        var LN = nativePlugin();
        function done(ok) { state.meal[key] = ok; if (!ok) state.remMsg = t.remDenied; saveMeal(); paint(); }
        if (LN) { LN.requestPermissions().then(function (r) { done(!!(r && r.display === 'granted')); }).catch(function () { state.remMsg = t.remUnsupported; paint(); }); return; }
        if (!('Notification' in window)) { state.remMsg = t.remUnsupported; paint(); return; }
        Notification.requestPermission().then(function (perm) { done(perm === 'granted'); });
      };
    }
    onSeg('sw-mrem', mealSwitch('rem')); onSeg('sw-mbeg', mealSwitch('beg'));
    function saveParts() { store('dgUposathaParts', JSON.stringify(state.parts)); }
    function askPermission(done) { // the same permission flow for every reminder switch
      var LN = nativePlugin();
      if (LN) { LN.requestPermissions().then(function (r) { done(!!(r && r.display === 'granted')); }).catch(function () { state.remMsg = t.remUnsupported; paint(); }); return; }
      if (!('Notification' in window)) { state.remMsg = t.remUnsupported; paint(); return; }
      Notification.requestPermission().then(function (perm) { done(perm === 'granted'); });
    }
    function partsSwitch(v) {
      state.remMsg = '';
      if (v === '0' || v === false) { state.parts.rem = false; saveParts(); paint(); return; }
      askPermission(function (ok) { state.parts.rem = ok; if (!ok) state.remMsg = t.remDenied; else haptic('ok'); saveParts(); paint(); });
    }
    onSeg('sw-prem', function (v) { partsSwitch(v === '1'); });
    onSeg('pwhich', function (v) { state.parts.which = v; saveParts(); paint(); });
    onSeg('pdays', function (v) { state.parts.days = v; saveParts(); paint(); });
    $('psnd').onchange = function (e) {
      var v = e.target.value;
      if (v === 'own' || v === 'own-pick') { chooseOwn(v, function () { state.parts.snd = 'own'; }, function () { saveRem(); saveParts(); paint(); }); return; }
      state.parts.snd = v; saveParts(); paint();
      var src = v === 'voice' ? '/assets/audio/parts/pubbanha.mp3' : SOUND_FILES[v] && SOUND_FILES[v][1];
      if (src) { try { new Audio(src).play(); } catch (err) { /* a preview only */ } }
    };
    $('parts-bell').onclick = function () { partsSwitch(!state.parts.rem); };
    $('meal').addEventListener('click', function (e) { // the switch in the meal card turns both meal reminders together
      if (!e.target.closest('#meal-bell')) return;
      var on = !(state.meal.rem || state.meal.beg); state.remMsg = '';
      function set(ok) { state.meal.rem = state.meal.beg = ok; if (on && !ok) state.remMsg = t.remDenied; saveMeal(); paint(); }
      if (!on) set(false); else askPermission(set);
    });
    $('mbeg-lead').onchange = function (e) { state.meal.begLead = parseInt(e.target.value, 10); saveMeal(); paint(); };
    $('mbeg-sound').onchange = function (e) { if (/^own(-pick)?$/.test(e.target.value)) { chooseOwn(e.target.value, function () { state.meal.begSnd = 'own'; }, function () { saveRem(); saveMeal(); paint(); }); return; } state.meal.begSnd = e.target.value; saveMeal(); paint(); if (SOUND_FILES[e.target.value]) { try { new Audio(SOUND_FILES[e.target.value][1]).play(); } catch (err) { /* a preview only */ } } };
    onSeg('mrem-days', function (v) { state.meal.days = v; saveMeal(); paint(); });
    $('mrem-lead').onchange = function (e) { state.meal.lead = parseInt(e.target.value, 10); saveMeal(); paint(); };
    $('mrem-sound').onchange = function (e) { if (/^own(-pick)?$/.test(e.target.value)) { chooseOwn(e.target.value, function () { state.meal.snd = 'own'; }, function () { saveRem(); saveMeal(); paint(); }); return; } state.meal.snd = e.target.value; saveMeal(); paint(); if (SOUND_FILES[e.target.value]) { try { new Audio(SOUND_FILES[e.target.value][1]).play(); } catch (err) { /* a preview only */ } } };
    $('rem-lead').onchange = function (e) { state.rem.lead = parseInt(e.target.value, 10); saveRem(); paint(); };
    $('rem-sound').onchange = function (e) {
      var v = e.target.value; state.remMsg = '';
      function done() { saveRem(); paint(); }
      if (v === 'own' || v === 'own-pick') { chooseOwn(v, function () { state.rem.sound = 'own'; }, done); return; }
      state.rem.sound = v; done();
      if (SOUND_FILES[v]) { try { new Audio(SOUND_FILES[v][1]).play(); } catch (err) { /* a preview only */ } } // hear it at once
    };
    $('rd8').onclick = function () { state.rem.d8 = !state.rem.d8; saveRem(); paint(); };
    $('rd14').onclick = function () { state.rem.d14 = !state.rem.d14; saveRem(); paint(); };
    $('rd15').onclick = function () { state.rem.d15 = !state.rem.d15; saveRem(); paint(); };
    $('sl-all-btn').onclick = showAllSlides;
    $('sl-filter').onclick = function (e) { var v = e.target.getAttribute && e.target.getAttribute('data-f'); if (v) { slFilter = v; showAllSlides(); } };
    $('sl-sort').onclick = function (e) { var v = e.target.getAttribute && e.target.getAttribute('data-s'); if (v) { slSort = v; showAllSlides(); } };
    // the "open in a new window" pill sits on the frame's top border and shows on hover or after a tap inside the frame, as in the docs
    var frame = $('rd-frame'), box = $('dgframe');
    function attachFrame() { try { frame.contentWindow.addEventListener('pointerdown', function () { box.classList.add('is-active'); }); } catch (e) { /* cross-origin: hover only */ } }
    frame.addEventListener('load', attachFrame);
    document.addEventListener('pointerdown', function (e) { if (!box.contains(e.target)) box.classList.remove('is-active'); });
    document.addEventListener('click', function (e) {
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      var a = e.target.closest && e.target.closest('#dg-carousel .carousel-item a, #sl-all-list .sr, .pref');
      if (!a) return;
      e.preventDefault();
      var href = a.getAttribute('href') || '', ref = href.replace(/^\//, '').split('?')[0];
      closeAll(); readRef(ref, ref.split(':')[0]);
    });
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es, ob) { if (es[0].isIntersecting) { ob.disconnect(); if (!$('rd-frame').getAttribute('src')) readSutta(0, true); } }, { rootMargin: '300px' }).observe($('reader'));
    $('rd-sel').onchange = function (e) { readSutta(+e.target.value); };
    $('rd-close').onclick = function () { $('reader').hidden = true; markReader(); };
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      // No zone chosen: the page follows the phone's, also when it changed while the app was in the background (a trip): the
      // reminders are worked out again for it (dg-apps U6). A chosen zone (dgUposathaTz) stays.
      if (!store('dgUposathaTz')) { var z = Intl.DateTimeFormat().resolvedOptions().timeZone; if (z && z !== state.tz) state.tz = z; }
      paint();
    });
    var wide = window.innerWidth >= 700;
    window.addEventListener('resize', function () { reportHeight(); var w = window.innerWidth >= 700; if (w !== wide) { wide = w; if (slides.length) renderCarousel(); } });
    window.addEventListener('message', function (e) { if (e.data && e.data.dgFrameHeightRequest) reportHeight(); });
  }

  // ---------- go ----------
  if (embed) document.body.classList.add('embed');
  var themeMode = params.get('theme') || store('theme') || 'auto';
  setTheme(themeMode === 'dark' || themeMode === 'light' ? themeMode : 'auto');
  if (params.get('theme')) store('theme', store('theme') || params.get('theme')); // a theme passed in the URL is not remembered over the user's own
  applyLang(); paintKeys(); wire(); paint();
  // The docs page may not be listening yet when the first height goes out (the frame can load before the page hydrates), so it
  // is repeated for a few seconds and whenever the parent asks.
  [300, 1000, 2500].forEach(function (ms) { setTimeout(reportHeight, ms); });
  setInterval(liveTick, 15000); // the Moon moves while the page is open

  // Installable as an app of its own (its own manifest, start_url and scope). The site's service worker at /sw.js controls the
  // page; it is registered here too, so visiting the calendar first is enough to install it.
  if (!embed && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(function () { /* not fatal: the page works without it */ });
    // The same worker once more, for this page's own scope, with the Windows 11 widgets switched on (?upo=1: service-worker.js imports
    // the astronomy library and the Uposatha core only there). The longer scope wins, so this is the worker that controls the page.
    navigator.serviceWorker.register('/sw.js?upo=1', { scope: '/uposatha-calendar' }).catch(function () { /* not fatal: no widgets */ });
  }
})();
