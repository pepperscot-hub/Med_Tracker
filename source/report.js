// Pepper's Meds: summaries shared by the app and the family Sheet's script.
// The phone uses them for Today, Week and the email preview; the script uses the same code to send the
// weekly summary and the late-dose emails, so both always say the same thing.
(function (root) {
  var E = root.MedEngine || (typeof require !== 'undefined' ? require('./engine.js') : null);
  var MIN = E.MIN, HR = E.HR, DAY = E.DAY;
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function dur(ms) { var m = Math.max(0, Math.round(ms / MIN)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); }
  // Pills per dose (older saved meds kept the number inside the dose text).
  function qtyOf(m) { return m.qty || parseInt(m.dose, 10) || 1; }
  function groupsOf(p) { return p.groups || []; }
  function pillsN(u) { return u.group ? u.members.length : 1; }
  function finishedOn(m, key) { return !!(m.until && m.until < key); }

  // Pills used per day by a med (from its own timing, or its group's), for the refill estimate.
  function perDayOf(p, m) {
    var fs = groupsOf(p).filter(function (g) { return (g.members || []).indexOf(m.id) >= 0; }).map(function (g) { return g.freq; });
    var one = function (f) { return !f ? 0 : f.type === 'every' ? Math.min(24 / f.hours, m.maxPerDay || 24 / f.hours) : f.type === 'fixed' ? (f.times || []).length : f.type === 'before' ? (f.meals || []).length : (f.count || 1); };
    var n = (fs.length ? fs.reduce(function (a, f) { return a + one(f); }, 0) : one(m.freq)) * qtyOf(m);
    return m.days && m.days.length ? n * m.days.length / 7 : n;
  }
  function supplyOf(p, m) {
    if (m.onHand == null || m.onHand === '') return null;
    var used = (p.log || []).filter(function (e) { return e.medId === m.id && e.kind === 'taken' && e.t > (m.onHandAt || 0); }).length * qtyOf(m);
    var left = Math.max(0, m.onHand - used), pd = perDayOf(p, m);
    return { left: left, days: pd ? Math.floor(left / pd) : null, low: pd ? left / pd <= (m.refillDays || 7) : false };
  }

  // A day at a glance: the plan, what was logged, and whether every dose is done.
  function dayInfo(p, t) {
    var r = E.plan(p, t), key = E.dayKey(t);
    var recs = E.dayRecords(p, key);
    var pend = r.items.filter(function (i) { return E.dayKey(i.due) === key; });
    var eaten = recs.filter(function (x) { return x.result === 'ontime' || x.result === 'late'; }).length;
    var total = recs.length + pend.reduce(function (n, i) { return n + pillsN(i.med); }, 0);
    var okRec = recs.every(function (x) { return x.result === 'ontime' || x.result === 'late' || (x.result === 'skipped' && x.med.canSkip); });
    return { r: r, key: key, recs: recs, pend: pend, eaten: eaten, total: total, complete: total > 0 && !pend.length && okRec };
  }
  function streak(p, t) {
    var n = 0;
    for (var i = 1; i < 60; i++) {
      var recs = E.dayRecords(p, E.dayKey(t - i * DAY));
      if (!recs.length || !recs.every(function (x) { return x.result === 'ontime' || x.result === 'late' || (x.result === 'skipped' && x.med.canSkip); })) break;
      n++;
    }
    return n + (dayInfo(p, t).complete ? 1 : 0);
  }

  // Doses late enough that the family should hear about it (past the on-time window, inside alarm hours).
  function lateAlerts(p, t) { return E.plan(p, t).items.filter(function (i) { return i.alertFamily; }); }

  // The weekly summary as it is emailed. ctx: { tf(t) -> "9:05 AM", name(id), email(id) }.
  function weekEmail(p, endT, ctx) {
    var tf = ctx.tf, d0 = E.dayStart(endT), tot = { ontime: 0, late: 0, skipped: 0, missed: 0 }, per = {}, lines = [], notes = [];
    var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var dl = ctx.dl || function (t) { var d = new Date(t); return DAYS[d.getDay()].slice(0, 3) + ', ' + MON[d.getMonth()] + ' ' + d.getDate(); };
    var hm12 = function (s) { return tf(E.clock(d0, s)); };
    for (var i = 6; i >= 0; i--) {
      var day = d0 - i * DAY + 12 * HR, recs = E.dayRecords(p, E.dayKey(day));
      var c = (function (rs) { return function (k) { return rs.filter(function (x) { return x.result === k; }).length; }; })(recs);
      recs.forEach(function (x) {
        tot[x.result]++; var k = x.med.name; per[k] = per[k] || { ontime: 0, late: 0, skipped: 0, missed: 0 }; per[k][x.result]++;
        if (x.result === 'missed') notes.push(dl(x.entry.due) + ', ' + tf(x.entry.due) + ': ' + x.med.name + ' was missed');
        if (x.result === 'late') notes.push(dl(x.entry.due) + ', ' + tf(x.entry.due) + ': ' + x.med.name + ' taken ' + dur(x.entry.t - x.entry.due) + ' late');
      });
      lines.push(dl(day) + ': ' + (c('ontime') + c('late')) + ' of ' + recs.length + ' taken' + (c('late') ? ' (' + c('late') + ' late)' : '') + (c('missed') ? ', ' + c('missed') + ' missed' : '') + (c('skipped') ? ', ' + c('skipped') + ' skipped' : ''));
    }
    var all = tot.ontime + tot.late + tot.skipped + tot.missed, pct = all ? Math.round(tot.ontime / all * 100) : 0;
    var w = p.weekly || { on: false, to: [p.owner], day: 0, time: '19:00' }, st = streak(p, endT), key = E.dayKey(endT);
    var low = (p.meds || []).filter(function (m) { var s = supplyOf(p, m); return !finishedOn(m, key) && s && s.low; });
    return {
      to: w.to.map(function (id) { return ctx.name(id) + ' <' + (ctx.email(id) || 'no email yet') + '>'; }).join(', '),
      toList: w.to.map(function (id) { return ctx.email(id); }).filter(Boolean),
      subject: p.name + "'s medicine week: " + pct + '% on time, ' + st + '-day streak',
      body: 'Hi,\n\nHere is ' + p.name + "'s week, " + dl(d0 - 6 * DAY) + ' to ' + dl(d0) + '.\n\nOn time: ' + pct + '%\nTaken: ' + (tot.ontime + tot.late) + ' of ' + all + ' doses (' + tot.late + ' late)\nMissed: ' + tot.missed + '   Skipped: ' + tot.skipped + '\nStreak: ' + st + ' day' + (st === 1 ? '' : 's') +
        '\n\nDay by day\n' + lines.join('\n') +
        '\n\nBy medicine\n' + Object.keys(per).map(function (k) { return k + ': ' + per[k].ontime + ' on time, ' + per[k].late + ' late, ' + per[k].skipped + ' skipped, ' + per[k].missed + ' missed'; }).join('\n') +
        '\n\n' + (notes.length ? 'Worth a look\n' + notes.join('\n') : 'No late or missed doses this week.') +
        (low.length ? '\n\nRunning low\n' + low.map(function (m) { var s = supplyOf(p, m); return m.name + ': about ' + s.days + ' days left (' + s.left + ' pills)'; }).join('\n') : '') +
        '\n\nSent automatically every ' + DAYS[w.day] + ' at ' + hm12(w.time) + '. Change who gets this in Setup.'
    };
  }

  var api = { DAYS: DAYS, dur: dur, qtyOf: qtyOf, perDayOf: perDayOf, supplyOf: supplyOf, finishedOn: finishedOn, dayInfo: dayInfo, streak: streak, lateAlerts: lateAlerts, weekEmail: weekEmail };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MedReport = api;
})(this);
