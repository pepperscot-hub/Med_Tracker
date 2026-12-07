// Med Tracker: import meds from rows copied out of a Google Sheet (tab-separated) or a CSV file.
// One row per medication. Rows with the same Group name are taken together and share their timing.
// Nothing here changes the app; check() returns what would change, or the problems to fix first.
(function (root) {
  'use strict';
  // Columns, in template order. `keys` are header spellings that are accepted (lowercase, no spaces).
  var COLS = [
    { key: 'person', title: 'Person', keys: ['person', 'who', 'familymember', 'for'], help: 'Family member, as named in the app. Blank = the person open in the app.' },
    { key: 'name', title: 'Medication', keys: ['medication', 'med', 'medicine', 'name'], help: 'Required. Re-importing updates the med with this name.' },
    { key: 'qty', title: 'Pills per dose', keys: ['pillsperdose', 'qty', 'quantity', 'pills'], help: 'Number. Default 1.' },
    { key: 'form', title: 'What it is', keys: ['whatitis', 'form', 'kind', 'type'], help: 'tablet, capsule, chewable, gummy, or an amount like 5 mL. Default tablet.' },
    { key: 'how', title: 'How often', keys: ['howoften', 'frequency', 'schedule'], help: 'Every few hours, Times a day, Set times, Before meals, or Any time.' },
    { key: 'hours', title: 'Every (hours)', keys: ['every(hours)', 'everyhours', 'every', 'hoursbetween'], help: 'Every few hours: the number of hours, like 6.' },
    { key: 'start', title: 'First dose at', keys: ['firstdoseat', 'firstdose', 'starttime'], help: 'Every few hours, optional: a time like 9:00 AM. Blank = whenever ready.' },
    { key: 'count', title: 'Times a day', keys: ['timesaday', 'count', 'perday'], help: 'Times a day or Any time: how many. Default 1.' },
    { key: 'gap', title: 'Hours apart', keys: ['hoursapart', 'mingap', 'gap', 'atleasthoursapart'], help: 'Times a day or Any time, optional: least hours between doses.' },
    { key: 'times', title: 'Set times', keys: ['settimes', 'times', 'attimes'], help: 'Set times: like 9:00 AM, 9:00 PM.' },
    { key: 'meals', title: 'Meal times', keys: ['mealtimes', 'meals'], help: 'Before meals: the usual meal times, like 12:00 PM, 6:00 PM.' },
    { key: 'before', title: 'Minutes before meal', keys: ['minutesbeforemeal', 'minutesbefore', 'beforemeal'], help: 'Before meals: default 30.' },
    { key: 'after', title: 'Minutes after meal', keys: ['minutesaftermeal', 'minutesafter', 'aftermeal', 'aftereating'], help: 'Times a day, optional: waits for I just ate, then this many minutes.' },
    { key: 'beforeEating', title: 'Right before eating', keys: ['rightbeforeeating', 'beforeeating'], help: 'Any time: Yes or No. Default Yes.' },
    { key: 'apartH', title: 'Keep apart (hours)', keys: ['keepapart(hours)', 'keepaparthours', 'keepapart', 'aparthours'], help: 'Optional: hours to keep away from other meds.' },
    { key: 'apartFrom', title: 'Keep apart from', keys: ['keepapartfrom', 'apartfrom'], help: 'All, or med names separated by commas. Default All.' },
    { key: 'strict', title: 'Strict', keys: ['strict'], help: 'Yes or No. Yes keeps its time and moves other meds. Default No.' },
    { key: 'skip', title: 'OK to skip', keys: ['oktoskip', 'canskip', 'skip'], help: 'Yes or No. Default Yes.' },
    { key: 'max', title: 'Max in 24 hours', keys: ['maxin24hours', 'maxperday', 'max', 'most'], help: 'Optional: most doses in any 24 hours.' },
    { key: 'days', title: 'Days', keys: ['days', 'whichdays', 'weekdays'], help: 'Blank or Every day, or days like Mon, Wed, Fri.' },
    { key: 'from', title: 'First day', keys: ['firstday', 'startdate', 'start'], help: 'Optional date, like 12/10/2026.' },
    { key: 'until', title: 'Last day', keys: ['lastday', 'enddate', 'end', 'until'], help: 'Optional date. Blank = keeps going.' },
    { key: 'onHand', title: 'Pills on hand', keys: ['pillsonhand', 'onhand', 'supply'], help: 'Optional: for refill reminders.' },
    { key: 'refill', title: 'Warn at days left', keys: ['warnatdaysleft', 'refilldays', 'warnat'], help: 'Optional. Default 7.' },
    { key: 'note', title: 'Instructions', keys: ['instructions', 'notes', 'note'], help: 'Optional, shown on the Take now card.' },
    { key: 'color', title: 'Color', keys: ['color', 'colour'], help: 'red, orange, yellow, green, blue, purple, pink, white, gray, brown.' },
    { key: 'shape', title: 'Shape', keys: ['shape'], help: 'round, oval, or capsule. Default round.' },
    { key: 'group', title: 'Group', keys: ['group', 'takentogether', 'pillgroup'], help: 'Optional: rows with the same name are taken together, like Night time pills.' }
  ];
  var COLOR = { red: '#d93a2b', orange: '#f07c2a', yellow: '#f2c94c', green: '#2f8a4f', blue: '#2f6fd6', purple: '#8a4fd6', pink: '#e67aa8', white: '#f4f1ea', gray: '#6b7780', grey: '#6b7780', brown: '#8a5a2b' };
  var HOW = { 'everyfewhours': 'every', 'every': 'every', 'everyhours': 'every', 'timesaday': 'daily', 'daily': 'daily', 'settimes': 'fixed', 'fixed': 'fixed', 'attimes': 'fixed', 'beforemeals': 'before', 'beforemeal': 'before', 'anytime': 'any', 'any': 'any' };
  var DAYS = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
  var norm = function (s) { return String(s == null ? '' : s).toLowerCase().replace(/[\s_.-]+/g, ''); };
  var trim = function (s) { return String(s == null ? '' : s).trim(); };

  // Split pasted text into rows of cells. Tabs (copied from Google Sheets or Excel) or commas (a CSV
  // file, quotes allowed). Blank lines are dropped.
  function parseText(text) {
    text = String(text || '').replace(/\r\n?/g, '\n');
    var tab = text.indexOf('\t') >= 0, rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') q = false;
        else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === (tab ? '\t' : ',')) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell); rows.push(row);
    // Blank rows are kept (so row numbers match the sheet), except at the end.
    var blank = function (r) { return !r.some(function (c) { return trim(c) !== ''; }); };
    while (rows.length && blank(rows[rows.length - 1])) rows.pop();
    return rows;
  }

  function parseTime(s) {
    var m = trim(s).toLowerCase().replace(/\./g, '').match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm|a|p)?$/);
    if (!m) return null;
    var h = +m[1], mi = m[2] ? +m[2] : 0, ap = m[3];
    if (mi > 59) return null;
    if (ap) { if (h < 1 || h > 12) return null; h = h % 12 + (ap[0] === 'p' ? 12 : 0); }
    else if (h > 23 || (!m[2] && h > 12)) return null;
    return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
  }
  function parseTimes(s) {
    var parts = trim(s).split(/\s*[,;\/]\s*|\s+and\s+/i).filter(Boolean), out = [];
    for (var i = 0; i < parts.length; i++) { var t = parseTime(parts[i]); if (!t) return { bad: parts[i] }; out.push(t); }
    return { list: out.sort() };
  }
  var MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  function parseDate(s, year) {
    s = trim(s); var y, mo, d, m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) { mo = +m[1]; d = +m[2]; y = m[3] ? +m[3] : year; if (y < 100) y += 2000; }
    else if ((m = s.toLowerCase().match(/^(?:[a-z]+,?\s+)?([a-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/)) && MON[m[1].slice(0, 4)] || (m && MON[m[1].slice(0, 3)])) {
      mo = MON[m[1].slice(0, 4)] || MON[m[1].slice(0, 3)]; d = +m[2]; y = m[3] ? +m[3] : year;
    } else return null;
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  function parseYes(s, def) {
    var v = norm(s);
    if (v === '') return { v: def };
    if (['yes', 'y', 'true', '1', 'x', '✓', '✔', 'on'].indexOf(v) >= 0) return { v: true };
    if (['no', 'n', 'false', '0', 'off'].indexOf(v) >= 0) return { v: false };
    return null;
  }
  function parseNum(s, min, max) {
    var v = trim(s).replace(/\s*(h|hr|hrs|hours|min|mins|minutes|pills?|days?)$/i, '');
    if (v === '') return { v: null };
    var n = Number(v);
    if (!isFinite(n) || n < min || n > max) return null;
    return { v: n };
  }

  // Check the rows against the family. ctx: { people: [{id, name, kid}], profiles: [{id, owner, name, meds, groups}],
  // defaultPerson: id, canEdit: function (profile) -> bool, year: 2026 }.
  // Returns { errors: [{row, col, msg}], warnings: [...], plans: [{person, profile, add, update, keep, groups}] }.
  function check(text, ctx) {
    var rows = parseText(text), errors = [], warnings = [];
    var err = function (r, col, msg) { errors.push({ row: r, col: col, msg: msg }); };
    if (!rows.some(function (r) { return r.some(function (c) { return trim(c) !== ''; }); })) return { errors: [{ row: 0, col: '', msg: 'Nothing to import. Paste the rows, including the header row.' }], warnings: [], plans: [] };
    // Header row: the first row with a Medication column (title and note rows above it are skipped).
    // Columns match by name, in any order. Unknown columns are ignored (and mentioned).
    var hi = 0;
    while (hi < rows.length - 1 && !rows[hi].some(function (c) { return trim(c) !== ''; })) hi++;
    for (var x = 0; x < Math.min(rows.length, 15); x++) {
      if (rows[x].some(function (c) { var n = norm(c); return COLS[1].keys.indexOf(n) >= 0 || n === norm(COLS[1].title); })) { hi = x; break; }
    }
    var skipped = hi; rows = rows.slice(hi);
    if (!rows[0].some(function (c) { return COLS[1].keys.indexOf(norm(c)) >= 0 || norm(c) === norm(COLS[1].title); })) skipped = 0, rows = parseText(text);
    var head = rows[0], idx = {}, unknown = [];
    head.forEach(function (h, i) {
      var n = norm(h); if (!n) return;
      var c = COLS.filter(function (c) { return c.keys.indexOf(n) >= 0 || norm(c.title) === n; })[0];
      if (c && idx[c.key] == null) idx[c.key] = i; else if (!c) unknown.push(trim(h));
    });
    if (idx.name == null) return { errors: [{ row: skipped + 1, col: 'Medication', msg: 'The first row must be the header row, with a Medication column. Copy it from the template.' }], warnings: [], plans: [] };
    if (idx.how == null) err(skipped + 1, 'How often', 'The header row needs a How often column.');
    if (unknown.length) warnings.push({ row: 1, col: '', msg: 'Columns not used: ' + unknown.join(', ') + '.' });
    var get = function (r, k) { return idx[k] == null ? '' : trim(r[idx[k]]); };
    var byPerson = {};
    rows.slice(1).forEach(function (r, k) {
      var n = k + 2 + skipped; // sheet row number, counting any title rows above the header
      var name = get(r, 'name');
      if (!name) { if (r.some(function (c) { return trim(c); })) err(n, 'Medication', 'This row has no medication name.'); return; }
      var pname = get(r, 'person'), person = null;
      if (pname) {
        person = ctx.people.filter(function (x) { return x.name.toLowerCase() === pname.toLowerCase(); })[0];
        if (!person) return err(n, 'Person', '"' + pname + '" is not a family member in the app. Add them in Setup first, or fix the name.');
      } else person = ctx.people.filter(function (x) { return x.id === ctx.defaultPerson; })[0];
      var prof = ctx.profiles.filter(function (x) { return x.owner === person.id; })[0];
      if (!prof) return err(n, 'Person', person.name + ' has no profile.');
      if (ctx.canEdit && !ctx.canEdit(prof)) return err(n, 'Person', 'This phone cannot change ' + person.name + '\'s meds.');
      var m = { name: name }, bad = function (col, msg) { err(n, col, msg); m._bad = true; };
      var q = parseNum(get(r, 'qty'), 0.25, 50); if (!q) bad('Pills per dose', '"' + get(r, 'qty') + '" is not a number of pills.'); else m.qty = q.v || 1;
      // Amounts with units (5 mL, 2 drops) are kept as typed; kinds (Tablet) are lowercased.
      var form = get(r, 'form'); m.dose = !form ? 'tablet' : /ml|tsp|tbsp|mg|drop/i.test(form) ? form : form.toLowerCase();
      var how = HOW[norm(get(r, 'how'))];
      if (!how) { bad('How often', get(r, 'how') ? '"' + get(r, 'how') + '" is not one of: Every few hours, Times a day, Set times, Before meals, Any time.' : 'Pick how often: Every few hours, Times a day, Set times, Before meals, or Any time.'); }
      else if (how === 'every') {
        var h = parseNum(get(r, 'hours'), 1, 72);
        if (!h || h.v == null) bad('Every (hours)', 'Every few hours needs the number of hours, like 6.');
        m.freq = { type: 'every', hours: h && h.v || 6 };
        if (get(r, 'start')) { var st = parseTime(get(r, 'start')); if (!st) bad('First dose at', '"' + get(r, 'start') + '" is not a time, like 9:00 AM.'); else m.freq.start = st; }
      } else if (how === 'daily' || how === 'any') {
        var c = parseNum(get(r, 'count'), 1, 12), g = parseNum(get(r, 'gap'), 0, 24);
        if (!c) bad('Times a day', '"' + get(r, 'count') + '" is not a number from 1 to 12.');
        if (!g) bad('Hours apart', '"' + get(r, 'gap') + '" is not a number of hours.');
        m.freq = { type: how, count: c && c.v || 1, minGapH: g && g.v || 0 };
        if (how === 'any') {
          var be = parseYes(get(r, 'beforeEating'), true); if (!be) bad('Right before eating', 'Use Yes or No.'); else m.freq.beforeEating = be.v;
        }
        if (how === 'daily' && get(r, 'after')) { var af = parseNum(get(r, 'after'), 1, 180); if (!af) bad('Minutes after meal', '"' + get(r, 'after') + '" is not a number of minutes.'); else m.afterMealMin = af.v; }
      } else if (how === 'fixed') {
        var ts = parseTimes(get(r, 'times'));
        if (ts.bad) bad('Set times', '"' + ts.bad + '" is not a time, like 9:00 AM.');
        else if (!ts.list.length) bad('Set times', 'Set times needs at least one time, like 9:00 AM, 9:00 PM.');
        m.freq = { type: 'fixed', times: ts.list || [] };
      } else if (how === 'before') {
        var ms = parseTimes(get(r, 'meals')), bm = parseNum(get(r, 'before'), 5, 240);
        if (ms.bad) bad('Meal times', '"' + ms.bad + '" is not a time, like 12:00 PM.');
        else if (!ms.list.length) bad('Meal times', 'Before meals needs the usual meal times, like 12:00 PM, 6:00 PM.');
        if (!bm) bad('Minutes before meal', '"' + get(r, 'before') + '" is not a number from 5 to 240.');
        m.freq = { type: 'before', meals: ms.list || [], min: bm && bm.v || 30 };
      }
      if (how && how !== 'daily' && get(r, 'after')) warnings.push({ row: n, col: 'Minutes after meal', msg: 'Only used for Times a day. Ignored.' });
      var ah = parseNum(get(r, 'apartH'), 0, 24);
      if (!ah) bad('Keep apart (hours)', '"' + get(r, 'apartH') + '" is not a number of hours.');
      else if (ah.v > 0) {
        var af2 = get(r, 'apartFrom');
        m.apart = { hours: ah.v, from: !af2 || norm(af2) === 'all' || norm(af2) === 'allmeds' ? 'all' : af2.split(/\s*[,;]\s*/).filter(Boolean) };
      } else if (get(r, 'apartFrom')) warnings.push({ row: n, col: 'Keep apart from', msg: 'No hours given in Keep apart (hours). Ignored.' });
      var sr = parseYes(get(r, 'strict'), false); if (!sr) bad('Strict', 'Use Yes or No.'); else m.strict = how === 'any' ? false : sr.v;
      var sk = parseYes(get(r, 'skip'), true); if (!sk) bad('OK to skip', 'Use Yes or No.'); else m.canSkip = sk.v;
      var mx = parseNum(get(r, 'max'), 1, 24); if (!mx) bad('Max in 24 hours', '"' + get(r, 'max') + '" is not a number from 1 to 24.'); else if (mx.v) m.maxPerDay = mx.v;
      var dv = get(r, 'days');
      if (dv && ['everyday', 'daily', 'all', 'alldays'].indexOf(norm(dv)) < 0) {
        var ds = dv.split(/\s*[,;\/ ]\s*/).filter(Boolean).map(function (x) { return DAYS[x.toLowerCase().replace(/\.$/, '')]; });
        if (ds.some(function (x) { return x == null; })) bad('Days', '"' + dv + '" should be days like Mon, Wed, Fri, or Every day.');
        else if (how === 'every') warnings.push({ row: n, col: 'Days', msg: 'Every few hours ignores Days.' });
        else m.days = ds.filter(function (x, i) { return ds.indexOf(x) === i; }).sort();
      }
      ['from', 'until'].forEach(function (k) {
        var v = get(r, k); if (!v) return;
        var dt = parseDate(v, ctx.year || new Date().getFullYear());
        if (!dt) bad(k === 'from' ? 'First day' : 'Last day', '"' + v + '" is not a date, like 12/10/2026.'); else m[k] = dt;
      });
      if (m.from && m.until && m.until < m.from) bad('Last day', 'The last day is before the first day.');
      var oh = parseNum(get(r, 'onHand'), 0, 5000); if (!oh) bad('Pills on hand', '"' + get(r, 'onHand') + '" is not a number.'); else if (oh.v != null) m.onHand = oh.v;
      var rf = parseNum(get(r, 'refill'), 1, 90); if (!rf) bad('Warn at days left', '"' + get(r, 'refill') + '" is not a number of days.'); else m.refillDays = rf.v || 7;
      if (get(r, 'note')) m.note = get(r, 'note');
      var col = norm(get(r, 'color'));
      if (col && !COLOR[col]) warnings.push({ row: n, col: 'Color', msg: '"' + get(r, 'color') + '" is not a color the app knows. Gray is used.' });
      m.color = COLOR[col] || null;
      var sh = norm(get(r, 'shape'));
      if (sh && ['round', 'oval', 'capsule'].indexOf(sh) < 0) warnings.push({ row: n, col: 'Shape', msg: '"' + get(r, 'shape') + '" is not round, oval or capsule. Round is used.' });
      m.shape = ['round', 'oval', 'capsule'].indexOf(sh) >= 0 ? sh : null;
      m._group = get(r, 'group'); m._row = n;
      var bp = byPerson[person.id] = byPerson[person.id] || { person: person, profile: prof, rows: [] };
      if (bp.rows.some(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })) err(n, 'Medication', name + ' is listed twice for ' + person.name + '.');
      bp.rows.push(m);
    });
    // Second pass, per person: keep-apart names, groups, and what changes.
    var plans = Object.keys(byPerson).map(function (pid) {
      var bp = byPerson[pid], prof = bp.profile, have = prof.meds || [];
      var find = function (nm) {
        nm = nm.toLowerCase();
        return bp.rows.filter(function (x) { return x.name.toLowerCase() === nm; })[0] || have.filter(function (x) { return x.name.toLowerCase() === nm; })[0];
      };
      bp.rows.forEach(function (m) {
        if (m.apart && Array.isArray(m.apart.from)) m.apart.from.forEach(function (nm) {
          if (!find(nm)) err(m._row, 'Keep apart from', '"' + nm + '" is not a med for ' + bp.person.name + ' (in the sheet or the app).');
        });
      });
      var groups = {};
      bp.rows.forEach(function (m) { if (m._group) (groups[m._group.toLowerCase()] = groups[m._group.toLowerCase()] || { name: m._group, rows: [] }).rows.push(m); });
      var glist = Object.keys(groups).map(function (k) {
        var g = groups[k], f0 = JSON.stringify(g.rows[0].freq), a0 = g.rows[0].afterMealMin || 0;
        g.rows.slice(1).forEach(function (m) {
          if (JSON.stringify(m.freq) !== f0 || (m.afterMealMin || 0) !== a0) err(m._row, 'Group', 'Everything in "' + g.name + '" is taken together, so its timing must match row ' + g.rows[0]._row + '.');
        });
        g.rows.forEach(function (m) {
          if (m.apart) g.rows.forEach(function (o) {
            if (o !== m && (m.apart.from === 'all' || m.apart.from.some(function (nm) { return nm.toLowerCase() === o.name.toLowerCase(); })))
              err(m._row, 'Group', m.name + ' must stay apart from ' + o.name + ', so they cannot be in the same group.');
          });
        });
        if (g.rows.length < 2) warnings.push({ row: g.rows[0]._row, col: 'Group', msg: '"' + g.name + '" has only one med. It works, but a group is for pills taken together.' });
        return { name: g.name, members: g.rows.map(function (m) { return m.name; }), freq: g.rows[0].freq, afterMealMin: a0 };
      });
      var add = [], update = [];
      bp.rows.forEach(function (m) {
        var old = have.filter(function (x) { return x.name.toLowerCase() === m.name.toLowerCase(); })[0];
        if (!old) return add.push(m);
        var diff = [];
        var cmp = function (label, a, b) { if (JSON.stringify(a == null ? null : a) !== JSON.stringify(b == null ? null : b)) diff.push(label); };
        cmp('pills per dose', old.qty || 1, m.qty); cmp('what it is', old.dose, m.dose); cmp('timing', old.freq, m.freq);
        cmp('after meal', old.afterMealMin || 0, m.afterMealMin || 0); cmp('keep apart', old.apart && old.apart.hours ? old.apart : null, m.apart || null);
        cmp('strict', !!old.strict, m.strict); cmp('OK to skip', old.canSkip !== false, m.canSkip); cmp('max in 24 h', old.maxPerDay || null, m.maxPerDay || null);
        cmp('days', old.days || null, m.days || null); cmp('first day', old.from || null, m.from || null); cmp('last day', old.until || null, m.until || null);
        cmp('pills on hand', old.onHand == null ? null : old.onHand, m.onHand == null ? null : m.onHand); cmp('instructions', old.note || null, m.note || null);
        update.push({ med: m, old: old, changes: diff });
      });
      var keep = have.filter(function (x) { return !bp.rows.some(function (m) { return m.name.toLowerCase() === x.name.toLowerCase(); }); }).map(function (x) { return x.name; });
      return { person: bp.person, profile: prof, add: add, update: update, keep: keep, groups: glist };
    });
    return { errors: errors.sort(function (a, b) { return a.row - b.row; }), warnings: warnings, plans: plans };
  }

  // Apply a clean check() result to the profiles (changes them). newId() makes ids for new meds and groups.
  // Updated meds keep their id, so their history stays. Returns a short summary per person.
  function apply(result, newId, now) {
    if (result.errors.length) throw new Error('fix the errors first');
    return result.plans.map(function (pl) {
      var prof = pl.profile, ids = {};
      var clean = function (m) { var o = {}; Object.keys(m).forEach(function (k) { if (k[0] !== '_') o[k] = m[k]; }); return o; };
      pl.add.forEach(function (m) {
        var o = clean(m); o.id = newId(); if (!o.color) o.color = '#6b7780'; if (!o.shape) o.shape = 'round';
        if (o.onHand != null) o.onHandAt = now;
        prof.meds.push(o); ids[m.name.toLowerCase()] = o.id;
      });
      pl.update.forEach(function (u) {
        var o = clean(u.med), old = u.old;
        if (!o.color) o.color = old.color; if (!o.shape) o.shape = old.shape;
        ['afterMealMin', 'apart', 'maxPerDay', 'days', 'from', 'until', 'onHand', 'onHandAt', 'note'].forEach(function (k) { delete old[k]; });
        Object.keys(o).forEach(function (k) { old[k] = o[k]; });
        if (o.onHand != null) old.onHandAt = u.changes.indexOf('pills on hand') >= 0 || u.old.onHandAt == null ? now : u.old.onHandAt;
        ids[old.name.toLowerCase()] = old.id;
      });
      prof.meds.forEach(function (m) { ids[m.name.toLowerCase()] = ids[m.name.toLowerCase()] || m.id; });
      // keep-apart names to ids
      prof.meds.forEach(function (m) {
        if (m.apart && Array.isArray(m.apart.from)) m.apart.from = m.apart.from.map(function (x) { return ids[String(x).toLowerCase()] || x; });
      });
      // groups from the sheet replace groups of the same name; other groups stay
      prof.groups = prof.groups || [];
      pl.groups.forEach(function (g) {
        var members = g.members.map(function (nm) { return ids[nm.toLowerCase()]; });
        prof.groups.forEach(function (x) { x.members = x.members.filter(function (id) { return members.indexOf(id) < 0 || x.name.toLowerCase() === g.name.toLowerCase(); }); });
        var old = prof.groups.filter(function (x) { return x.name.toLowerCase() === g.name.toLowerCase(); })[0];
        var o = { id: old ? old.id : newId(), name: g.name, members: members, freq: JSON.parse(JSON.stringify(g.freq)), afterMealMin: g.afterMealMin || 0 };
        if (old) prof.groups[prof.groups.indexOf(old)] = o; else prof.groups.push(o);
      });
      prof.groups = prof.groups.filter(function (x) { return x.members.length; });
      return { person: pl.person.name, added: pl.add.length, updated: pl.update.length, groups: pl.groups.length };
    });
  }

  function headerRow() { return COLS.map(function (c) { return c.title; }).join('\t'); }
  var api = { COLS: COLS, COLOR: COLOR, parseText: parseText, parseTime: parseTime, parseDate: parseDate, check: check, apply: apply, headerRow: headerRow };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MedImport = api;
})(this);
