// ---------- Pepper's Meds: the family Sheet's script ----------
// Lives inside the family Google Sheet (Extensions > Apps Script) and is published as a web app that runs
// as the Sheet's owner. Phones send it their changes and get everyone else's back. It also sends the
// late-dose and weekly emails from the owner's Gmail. Every request must carry the family code.
//
// The scheduling engine, the summaries and the merge rules above this part are the same files the app uses.

var BASE_COLS = ['Key', 'Rev', 'Changed', 'Removed', 'Data'];
var TABS = {
  person: { name: 'People', cols: ['Name', 'Role', 'Email', 'Mobile'] },
  fam: { name: 'Settings', cols: ['Setting', 'Value'] },
  prof: { name: 'Profiles', cols: ['Name', 'Belongs to', 'Shared with'] },
  med: { name: 'Meds', cols: ['Person', 'Medication', 'Pills per dose', 'Instructions'] },
  grp: { name: 'Groups', cols: ['Person', 'Group', 'Pills'] },
  log: { name: 'Log', cols: ['Person', 'Medication', 'What happened', 'Time', 'Due', 'Marked by'] },
  meal: { name: 'Meals', cols: ['Person', 'What', 'Time'] },
  wake: { name: 'Meals', cols: ['Person', 'What', 'Time'] }
};
var MAIL_PER_DAY = 20;

function props_() { return PropertiesService.getScriptProperties(); }
function book_() { return SpreadsheetApp.getActive(); }
function tz_() { return Session.getScriptTimeZone() || 'America/New_York'; }
function fmt_(t, f) { return Utilities.formatDate(new Date(t), tz_(), f || 'MMM d, yyyy h:mm a'); }
function safe_(v) { v = v == null ? '' : String(v); return /^[=+\-@]/.test(v) ? "'" + v : v; }

// One tab per kind of record. Readable columns come first; the columns the app needs sit to the right.
function tab_(name, cols) {
  var ss = book_(), sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    var head = cols.concat(BASE_COLS);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function tabNames_() { var seen = {}, out = []; Object.keys(TABS).forEach(function (k) { if (!seen[TABS[k].name]) { seen[TABS[k].name] = 1; out.push(TABS[k]); } }); return out; }

// Read every record from the tabs.
function load_() {
  var store = { rev: +props_().getProperty('rev') || 0, recs: {}, rows: {} };
  tabNames_().forEach(function (t) {
    var sh = tab_(t.name, t.cols), vals = sh.getDataRange().getValues(), c0 = t.cols.length;
    for (var r = 1; r < vals.length; r++) {
      var k = String(vals[r][c0] || ''); if (!k) continue;
      var data = vals[r][c0 + 4], d = null;
      try { d = data ? JSON.parse(data) : null; } catch (e) { d = null; }
      store.recs[k] = { k: k, rev: +vals[r][c0 + 1] || 0, u: +vals[r][c0 + 2] || 0, x: vals[r][c0 + 3] === 'yes' || !d, d: d };
      store.rows[k] = { tab: t.name, row: r + 1 };
      if (store.recs[k].rev > store.rev) store.rev = store.recs[k].rev;
    }
  });
  return store;
}
// The readable columns for one record.
function lookups_(store) {
  var people = {}, profs = {};
  Object.keys(store.recs).forEach(function (key) {
    var r = store.recs[key]; if (!r.d) return;
    if (key.indexOf('person:') === 0) people[r.d.id] = r.d.name;
    if (key.indexOf('prof:') === 0) profs[r.d.id] = r.d;
  });
  return { people: people, profs: profs };
}
function readable_(store, k, rec, lk) {
  var kind = k.split(':')[0], d = rec.d, people = lk.people, profs = lk.profs;
  var who = function (id) { return people[id] || id || ''; };
  var cols = TABS[kind].cols.length;
  if (!d) { var gone = ['(removed)']; while (gone.length < cols) gone.push(''); return gone; }
  var pid = k.split(':')[1], prof = profs[pid] || {}, pname = prof.name || who(prof.owner);
  if (kind === 'person') return [d.name, d.kid ? 'Dependent' : 'Caregiver', d.email || '', d.phone || ''];
  if (kind === 'fam') return ['Setup PIN on a dependent\'s phone', d.pin || ''];
  if (kind === 'prof') return [d.name, who(d.owner), (d.shareWith || []).map(who).join(', ')];
  if (kind === 'med') return [pname, d.name, d.qty || 1, d.note || ''];
  if (kind === 'grp') return [pname, d.name, (d.members || []).length];
  if (kind === 'log') {
    var med = (store.recs['med:' + pid + ':' + d.medId] || {}).d || {};
    return [pname, med.name || d.medId, d.kind, d.t ? new Date(d.t) : '', d.due ? new Date(d.due) : '', d.by === 'auto' ? 'filled in at day end' : who(d.by)];
  }
  if (kind === 'meal' || kind === 'wake') return [pname, kind === 'meal' ? 'I just ate' : "I'm up", new Date(d.t)];
  return [];
}
// Write the records that changed: update rows in place, add new ones at the bottom.
function save_(store, keys) {
  var byTab = {}, lk = lookups_(store);
  keys.forEach(function (k) { var t = TABS[k.split(':')[0]]; if (t) (byTab[t.name] = byTab[t.name] || { t: t, upd: [], add: [] })[store.rows[k] ? 'upd' : 'add'].push(k); });
  Object.keys(byTab).forEach(function (name) {
    var g = byTab[name], sh = tab_(name, g.t.cols), width = g.t.cols.length + BASE_COLS.length;
    var row = function (k) {
      var r = store.recs[k];
      return readable_(store, k, r, lk).map(function (v) { return v instanceof Date ? v : typeof v === 'number' ? v : safe_(v); })
        .concat([k, r.rev, r.u, r.x ? 'yes' : '', r.d ? JSON.stringify(r.d) : '']);
    };
    g.upd.forEach(function (k) { sh.getRange(store.rows[k].row, 1, 1, width).setValues([row(k)]); });
    if (g.add.length) {
      var start = sh.getLastRow() + 1, vals = g.add.map(row);
      if (start + vals.length - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), start + vals.length - sh.getMaxRows() + 50);
      sh.getRange(start, 1, vals.length, width).setValues(vals);
      g.add.forEach(function (k, i) { store.rows[k] = { tab: name, row: start + i }; });
    }
  });
  props_().setProperty('rev', String(store.rev));
}

function ensureTriggers_() {
  var have = {};
  ScriptApp.getProjectTriggers().forEach(function (t) { have[t.getHandlerFunction()] = 1; });
  if (!have.checkLate) ScriptApp.newTrigger('checkLate').timeBased().everyMinutes(10).create();
  if (!have.weeklySend) ScriptApp.newTrigger('weeklySend').timeBased().everyHours(1).create();
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// Opening the web address in a browser just says it is running.
function doGet() { return ContentService.createTextOutput("Pepper's Meds family helper is running. Phones talk to it; there is nothing to do here."); }

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return json_({ ok: false, err: 'bad' }); }
  var lock = LockService.getScriptLock();
  try { lock.waitLock(30000); } catch (x) { return json_({ ok: false, err: 'busy' }); }
  try { return json_(handle_(req)); }
  catch (x) { return json_({ ok: false, err: 'server', msg: String(x && x.message || x) }); }
  finally { lock.releaseLock(); }
}

function handle_(req) {
  var P = props_(), code = P.getProperty('code');
  var okCode = function (c) { return typeof c === 'string' && /^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/.test(c); };
  if (req.a === 'hello') {
    if (!okCode(req.c)) return { ok: false, err: 'bad' };
    // The first phone to connect sets the family code. After that, only that code works.
    if (!code) { P.setProperty('code', req.c); ensureTriggers_(); tabNames_().forEach(function (t) { tab_(t.name, t.cols); }); return { ok: true, first: true }; }
    if (req.c !== code) return { ok: false, err: 'code' };
    ensureTriggers_();
    return { ok: true };
  }
  if (!code || req.c !== code) return { ok: false, err: 'code' };
  if (req.a === 'sync') {
    var store = load_();
    var m = MedSync.merge(store, (req.recs || []).filter(function (r) { return r && typeof r.k === 'string' && TABS[r.k.split(':')[0]]; }), String(req.v || ''));
    if (m.changed.length) save_(store, m.changed);
    var pl = MedSync.pull(store, +req.since || 0, String(req.v || ''), Array.isArray(req.has) ? req.has.map(String) : null);
    // A change the Sheet already had a newer copy of: send that copy back so the phone takes it.
    var have = {}; pl.recs.forEach(function (r) { have[r.k] = 1; });
    m.stale.forEach(function (k) { var r = store.recs[k]; if (r && !have[k]) pl.recs.push({ k: k, d: r.x ? null : r.d, u: r.u }); });
    return { ok: true, recs: pl.recs, vis: pl.vis, rev: pl.rev, notes: m.notes, t: Date.now() };
  }
  if (req.a === 'newcode') {
    if (!okCode(req.nc)) return { ok: false, err: 'bad' };
    P.setProperty('code', req.nc);
    return { ok: true };
  }
  if (req.a === 'mail') {
    var to = (req.to || []).filter(function (x) { return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(x); });
    if (!to.length || !req.subject || !req.body) return { ok: false, err: 'bad' };
    var day = fmt_(Date.now(), 'yyyy-MM-dd'), used = JSON.parse(P.getProperty('mailDay') || '{}');
    if (used.day !== day) used = { day: day, n: 0 };
    if (used.n >= MAIL_PER_DAY) return { ok: false, err: 'limit' };
    MailApp.sendEmail({ to: to.join(','), subject: String(req.subject).slice(0, 200), body: String(req.body).slice(0, 20000), name: "Pepper's Meds" });
    used.n++; P.setProperty('mailDay', JSON.stringify(used));
    return { ok: true };
  }
  if (req.a === 'medsetup') {
    var sh = book_().getSheetByName('Med setup');
    return { ok: true, rows: sh ? sh.getDataRange().getDisplayValues() : null };
  }
  return { ok: false, err: 'bad' };
}

// The family's shared profiles, rebuilt from the Sheet.
function family_() { return MedSync.family(load_()); }
function ctx_(S) {
  return {
    tf: function (t) { return fmt_(t, 'h:mm a'); }, dl: function (t) { return fmt_(t, 'EEE, MMM d'); },
    name: function (id) { var x = S.people.filter(function (y) { return y.id === id; })[0]; return x ? x.name : '?'; },
    email: function (id) { return S.emails[id] || ''; }
  };
}

// Every 10 minutes: a dose past its on-time window, inside alarm hours, gets one email to the people the
// profile is shared with. Private profiles are never in the Sheet, so they never send one.
function checkLate() {
  var lock = LockService.getScriptLock(); if (!lock.tryLock(20000)) return;
  try {
    var P = props_(), t = Date.now(), S = family_(), c = ctx_(S), sent = JSON.parse(P.getProperty('alerted') || '{}');
    Object.keys(sent).forEach(function (k) { if (t - sent[k] > 2 * MedEngine.DAY) delete sent[k]; });
    S.profiles.forEach(function (p) {
      var to = (p.shareWith || []).map(c.email).filter(Boolean);
      if (!to.length) return;
      MedReport.lateAlerts(p, t).forEach(function (it) {
        var key = p.id + '|' + it.medId + '|' + it.due;
        if (sent[key] || MailApp.getRemainingDailyQuota() < 5) return;
        sent[key] = t;
        MailApp.sendEmail({ to: to.join(','), name: "Pepper's Meds",
          subject: p.name + ': ' + it.med.name + ' is late',
          body: p.name + "'s " + it.med.name + ' was due at ' + c.tf(it.due) + ' and is not marked taken yet (as of ' + c.tf(t) + ').\n\nIf it was taken, mark it in Pepper\'s Meds and nothing more is sent for this dose.\n\nThis email goes to the people ' + p.name + "'s profile is shared with. Change that in the app's Setup." });
      });
    });
    P.setProperty('alerted', JSON.stringify(sent));
  } finally { lock.releaseLock(); }
}

// Every hour: send each profile's weekly summary on its day, once, within six hours after its time.
function weeklySend() {
  var lock = LockService.getScriptLock(); if (!lock.tryLock(20000)) return;
  try {
    var P = props_(), t = Date.now(), S = family_(), c = ctx_(S), done = JSON.parse(P.getProperty('weeklySent') || '{}');
    S.profiles.forEach(function (p) {
      var w = p.weekly; if (!w || !w.on || !(w.to || []).length) return;
      if (new Date(t).getDay() !== +w.day) return;
      var at = MedEngine.clock(MedEngine.dayStart(t), w.time || '19:00'), key = MedEngine.dayKey(t);
      if (t < at || t - at > 6 * MedEngine.HR || done[p.id] === key) return;
      var m = MedReport.weekEmail(p, t, c);
      if (!m.toList.length) return;
      MailApp.sendEmail({ to: m.toList.join(','), subject: m.subject, body: m.body, name: "Pepper's Meds" });
      done[p.id] = key;
    });
    P.setProperty('weeklySent', JSON.stringify(done));
  } finally { lock.releaseLock(); }
}
