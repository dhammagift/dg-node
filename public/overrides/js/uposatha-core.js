// Uposatha calculation core, shared by the page (browser) and the calendar feed (/uposatha.ics, Node).
// See uposatha-calendar.js for the scheme (by the suttas: dated by the evening it begins; modern: the four moon-phase dates).
// A lunar day is the tithi: floor(MoonPhase / 12) + 1, 1..30; 1-15 waxing half, 16-30 waning half.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./vendor/astronomy.browser.min.js'));
  else root.UposathaCore = factory(root.Astronomy);
})(this, function (A) {
  'use strict';
  var DAY = 86400000;
  var UPOSATHA = [8, 14, 15, 23, 29, 30]; // tithi numbers of the 8th, 14th, 15th of the waxing half, then of the waning half
  var EN_ORD = { 1: '1st', 2: '2nd', 3: '3rd' };
  // Words used in names, shared by the page and the calendar file.
  var NAMES = {
    en: {
      halves: ['waxing half', 'waning half'], halvesOf: ['waxing half', 'waning half'], events: ['New moon', 'First quarter', 'Full moon', 'Last quarter'], uday: 'Uposatha day', and: ' & ',
      nth: function (n) { return EN_ORD[n] || n + 'th'; }, dayOf: function (nth, half) { return nth + ' day · ' + half; },
      two: 'Two Uposatha days: the 14th and the 15th.', today: 'Uposatha today', begins: 'Begins', tzName: 'Uposatha days',
    },
    ru: {
      halves: ['растущая половина', 'убывающая половина'], halvesOf: ['растущей половины', 'убывающей половины'], events: ['Новолуние', 'Первая четверть', 'Полнолуние', 'Последняя четверть'], uday: 'День упосатхи', and: ' и ',
      nth: function (n) { return n + '-й'; }, dayOf: function (nth, half) { return nth + ' день · ' + half; },
      two: 'Две упосатхи: 14-й и 15-й дни.', today: 'Сегодня упосатха', begins: 'Начало', tzName: 'Дни упосатхи',
    },
  };
  function pad(n) { return ('0' + n).slice(-2); }
  // Intl formatters are slow to make (the page asked for a new one at every call: most of a repaint on a phone), so one per zone is kept
  var ldFmt = {}, offFmt = {};
  function localDay(date, tz) { return (ldFmt[tz] || (ldFmt[tz] = new Intl.DateTimeFormat('en-CA', { timeZone: tz }))).format(date); } // yyyy-mm-dd, sortable
  function offsetMs(utcMs, tz) {
    var ms = Math.floor(utcMs / 1000) * 1000, v = {};
    (offFmt[tz] || (offFmt[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })))
      .formatToParts(new Date(ms)).forEach(function (p) { v[p.type] = +p.value; });
    return Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second) - ms;
  }
  function zonedToUtc(y, m, d, h, tz) { // the UTC moment of hour `h` on the calendar date y-m-d in `tz`
    var wall = Date.UTC(y, m - 1, d, h, 0, 0), utc = wall;
    for (var i = 0; i < 3; i++) {
      var next = wall - offsetMs(utc, tz);
      if (next === utc) break;
      utc = next;
    }
    return new Date(utc);
  }
  function sunEvent(kind, y, m, d, tz, obs) { // the Sun's rise / set on the date at the observer's place, or null
    if (!obs) return null;
    var found = A.SearchRiseSet('Sun', obs, kind === 'rise' ? 1 : -1, zonedToUtc(y, m, d, 0, tz), 1);
    return found ? found.date : null;
  }
  function tithiAt(date) { return Math.floor(A.MoonPhase(date) / 12) + 1; }
  function dayNo(tithi) { return tithi <= 15 ? tithi : tithi - 15; }
  function ymdAdd(ymd, n) {
    var p = ymd.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
  }

  // ---- the key days are the phase moments -------------------------------------------------------
  //
  // The 15th day is the one the full moon (waxing half) or the new moon (waning half) falls in, the 8th the one the first or
  // the last quarter falls in, and the 14th is the day before the 15th. A lunar day read at the dawn after a day (the
  // tradition's own way of naming it) can end a few hours past the end of the evening-to-evening day it named — the new moon
  // of 10 Oct 2026 at 20:50, for one, with the day it named ending at 17:16 — so the days are pinned to the moments here.
  // Nothing else about a row moves: the lunar day the card prints (r.tithi, its end, the skips) stays the Moon's own.
  var PHASE_TITHI = [30, 8, 15, 23]; // new moon, first quarter, full moon, last quarter — the tithi each one ends
  function pinPhases(rows) {
    if (!rows.length) return;
    var firstAt = rows[0].at.getTime(), lastAt = rows[rows.length - 1].at.getTime();
    rows.forEach(function (r) { r.names = []; r.keptWith = []; r.uposatha = false; r.fullMoon = null; r.newMoon = null; });
    function rowAt(ms) { // the day a moment falls in: the last one that begins at or before it (a day runs evening to evening)
      var lo = 0, hi = rows.length - 1, found = -1;
      while (lo <= hi) { var mid = (lo + hi) >> 1; if (rows[mid].at.getTime() <= ms) { found = mid; lo = mid + 1; } else hi = mid - 1; }
      return found < 0 ? null : rows[found];
    }
    // A phase a day past the last row still names the row before it (a 14th whose 15th falls just outside the asked range).
    var q = A.SearchMoonQuarter(new Date(firstAt - 2 * DAY));
    for (var guard = 0; guard < 600; guard++) {
      var at = q.time.date, ms = at.getTime(), quarter = q.quarter;
      if (ms >= lastAt + 2 * DAY) break;
      var inside = ms < lastAt + DAY;   // within the last row's own evening-to-evening window
      var r = inside ? rowAt(ms) : null;
      if (r) {
        var tithi = PHASE_TITHI[quarter];
        r.names = [tithi];
        r.uposatha = true;
        if (quarter === 0) r.newMoon = at;
        if (quarter === 2) r.fullMoon = at;
        // The card says "the Nth day is skipped and kept with this date" when the Moon's own day of that number was.
        r.keptWith = r.skipped.indexOf(tithi) !== -1 ? [tithi] : [];
        r.skipped = r.skipped.filter(function (x) { return UPOSATHA.indexOf(x) === -1; }); // the key days are pinned: no note about a skipped 8th, 14th or 15th
      }
      if (quarter === 0 || quarter === 2) { // the day before a 15th is a 14th
        var before = null;
        if (r) {
          var idx = rows.indexOf(r);
          if (idx > 0) before = rows[idx - 1];
        } else if (!inside) { // past the last row; a phase just BEFORE the first row falls in no row either, and named the last day a 14th
          before = rows[rows.length - 1];
        }
        if (before && !before.uposatha) { before.names = [quarter === 0 ? 29 : 14]; before.uposatha = true; }
      }
      q = A.NextMoonQuarter(q);
    }
  }

  // One row per calendar date from..to (y-m-d, inclusive): the lunar day in force at the reading moment of that date (by the suttas: the dawn after it), until
  // when it lasts, whether days before it were skipped or it repeats, and the full / new moon falling within the next 24 hours.
  function civilDays(from, to, tz, ref, obs) {
    var f = from.split('-').map(Number), rows = [], prev = null;
    for (var i = -1; ; i++) { // i = -1: the day before, only to tell whether the first date's number jumped
      var c = new Date(Date.UTC(f[0], f[1] - 1, f[2] + i));
      var y = c.getUTCFullYear(), m = c.getUTCMonth() + 1, d = c.getUTCDate();
      var ymd = y + '-' + pad(m) + '-' + pad(d);
      if (ymd > to) break;
      var refKind = ref === 18 ? 'evening' : 'morning', at = null;
      if (obs) {
        at = sunEvent(ref === 18 ? 'set' : 'rise', y, m, d, tz, obs);
        if (at) refKind = ref === 18 ? 'sunset' : 'sunrise';
      }
      if (!at) at = zonedToUtc(y, m, d, ref, tz);
      // By the suttas the observance begins in the evening and its daytime falls in the next morning, so its lunar day is the one
      // in force at that dawn (the night before it belongs to the same day); the modern scheme reads at its own morning.
      var readAt = at;
      if (ref === 18) readAt = sunEvent('rise', y, m, d + 1, tz, obs) || zonedToUtc(y, m, d + 1, 6, tz);
      var tithi = tithiAt(readAt);
      var row = { ymd: ymd, y: y, m: m, d: d, dow: c.getUTCDay(), at: at, refKind: refKind, tithi: tithi, waxing: tithi <= 15, day: dayNo(tithi),
        ends: A.SearchMoonPhase((tithi * 12) % 360, readAt, 3), skipped: [], repeats: false };
      if (prev) {
        var gap = (tithi - prev.tithi + 30) % 30;
        row.repeats = gap === 0;
        for (var k = 1; k < gap; k++) row.skipped.push((prev.tithi + k - 1) % 30 + 1);
      }
      // the 15th lunar day of the waxing half ends at the full moon, that of the waning half at the new moon
      row.fullMoon = tithi === 15 ? row.ends.date : null;
      row.newMoon = tithi === 30 ? row.ends.date : null;
      // the Uposatha is kept on the date its lunar day is in force; a skipped one is kept with this date
      row.keptWith = row.skipped.filter(function (x) { return UPOSATHA.indexOf(x) !== -1; });
      row.names = row.keptWith.concat(UPOSATHA.indexOf(tithi) !== -1 ? [tithi] : []);
      row.uposatha = row.names.length > 0;
      if (i >= 0) rows.push(row);
      prev = row;
    }
    if (ref === 18) pinPhases(rows);   // by the suttas the days are the phases' own (see pinPhases); the modern scheme names them in markPhases
    return rows;
  }
  function markPhases(rows, byYmd, tz, from, to) { // the modern scheme: the date on which each of the four principal phases falls
    rows.forEach(function (r) { r.uposatha = false; r.names = []; r.keptWith = []; r.skipped = []; r.repeats = false; });
    var q = A.SearchMoonQuarter(new Date(Date.parse(from) - 2 * DAY));
    for (var guard = 0; guard < 600; guard++) {
      var at = q.time.date, ymd = localDay(at, tz);
      if (ymd > to) break;
      var r = byYmd[ymd];
      if (r) { r.phase = q.quarter; r.phaseAt = at; r.uposatha = true; }
      q = A.NextMoonQuarter(q);
    }
  }
  // opts: { tz, sutta (bool), loc: {lat, lon} | null }
  function dataset(from, to, opts) {
    var obs = opts.loc ? new A.Observer(opts.loc.lat, opts.loc.lon, 0) : null;
    var rows = civilDays(from, to, opts.tz, opts.sutta ? 18 : 6, obs), byYmd = {};
    rows.forEach(function (r) { byYmd[r.ymd] = r; });
    if (!opts.sutta) markPhases(rows, byYmd, opts.tz, from, to);
    return { rows: rows, byYmd: byYmd, obs: obs };
  }
  function halfName(t, tithi) { return t.halves[tithi <= 15 ? 0 : 1]; }
  function nameOf(t, r, sutta) {
    if (!sutta) return t.events[r.phase];
    return t.dayOf(r.names.map(function (x) { return t.nth(dayNo(x)); }).join(t.and), halfName(t, r.names[0]));
  }
  // rem: { lead (hours), d8, d14, d15 }; by the suttas the days are chosen, in the modern scheme every listed day counts
  function wantDay(r, sutta, rem) {
    if (!sutta) return true;
    return r.names.some(function (x) { var n = dayNo(x); return (n === 8 && rem.d8) || (n === 14 && rem.d14) || (n === 15 && rem.d15); });
  }
  // The 14th day is followed by the 15th: its reminder says that there are two Uposathas.
  function twoUposathas(r, byYmd, sutta) {
    if (!sutta || !r.names.some(function (x) { return dayNo(x) === 14; })) return false;
    if (r.names.some(function (x) { return dayNo(x) === 15; })) return true;
    var next = byYmd[ymdAdd(r.ymd, 1)];
    return !!(next && next.names.some(function (x) { return dayNo(x) === 15; }));
  }
  function icsEscape(x) { return String(x).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
  function icsStamp(d) { return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''); }
  // A calendar file (also the body of the subscription feed): one event per Uposatha day from the moment it begins. On the wanted
  // days it carries the same two reminders as the app: `lead` hours ahead (always, unless only the second one is on: rem.day with
  // rem.on === false), and on the Uposatha day itself at rem.dayAt ("06:00") when rem.day - an alarm counted from the event's start,
  // which is the evening before by the suttas. o: { lang, tz, sutta, loc, rem, days (how far ahead), feed (bool) }
  function buildIcs(o) {
    var t = NAMES[o.lang === 'ru' ? 'ru' : 'en'], now = new Date(), from = ymdAdd(localDay(now, o.tz), -1), to = ymdAdd(from, o.days);
    var data = dataset(from, to, { tz: o.tz, sutta: o.sutta, loc: o.loc });
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dhamma.gift//Uposatha//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + icsEscape(t.tzName)];
    if (o.feed) lines.push('REFRESH-INTERVAL;VALUE=DURATION:P1D', 'X-PUBLISHED-TTL:PT24H');
    data.rows.filter(function (r) { return r.uposatha && r.at.getTime() > now.getTime() - DAY; }).forEach(function (r) {
      var name = nameOf(t, r, o.sutta), two = twoUposathas(r, data.byYmd, o.sutta);
      lines.push('BEGIN:VEVENT', 'UID:uposatha-' + r.ymd + (o.sutta ? '-s' : '-m') + '@dhamma.gift', 'DTSTAMP:' + icsStamp(now),
        'DTSTART:' + icsStamp(r.at), 'DTEND:' + icsStamp(new Date(r.at.getTime() + DAY)), 'SUMMARY:' + icsEscape(t.uday + ' — ' + name),
        'DESCRIPTION:' + icsEscape((two ? t.two + '\n' : '') + 'https://dhamma.gift/uposatha-calendar'));
      if (wantDay(r, o.sutta, o.rem)) {
        if (!(o.rem.day && o.rem.on === false)) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(name), 'TRIGGER:' + (o.rem.lead ? '-PT' + o.rem.lead + 'H' : 'PT0S'), 'END:VALARM');
        if (o.rem.day) {
          var hm = /^(\d\d):(\d\d)$/.exec(o.rem.dayAt || '') || [0, 6, 0], p = (o.sutta ? ymdAdd(r.ymd, 1) : r.ymd).split('-').map(Number);
          var mins = Math.round((zonedToUtc(p[0], p[1], p[2], +hm[1], o.tz).getTime() + hm[2] * 60000 - r.at.getTime()) / 60000);
          lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(t.today + ' — ' + name), 'TRIGGER:' + (mins < 0 ? '-' : '') + 'PT' + Math.abs(mins) + 'M', 'END:VALARM');
        }
      }
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }
  return { NAMES: NAMES, UPOSATHA: UPOSATHA, DAY: DAY, pad: pad, localDay: localDay, offsetMs: offsetMs, zonedToUtc: zonedToUtc, sunEvent: sunEvent,
    tithiAt: tithiAt, dayNo: dayNo, ymdAdd: ymdAdd, civilDays: civilDays, markPhases: markPhases, dataset: dataset, halfName: halfName, nameOf: nameOf,
    wantDay: wantDay, twoUposathas: twoUposathas, buildIcs: buildIcs };
});
