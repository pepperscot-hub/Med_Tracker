// Pepper's Meds 1.1.0: the family Sheet's script. Paste this whole file into Code.gs, replacing what is there.
// Built 2026-12-08 from engine.js, report.js, sync.js and server.js. Do not edit here.

/* Med Tracker scheduling engine (prototype v0.1). Pure functions, no DOM. */
(function (root) {
  'use strict';
  var MIN = 60e3, HR = 3600e3, DAY = 24 * HR;
  var MEAL_WINDOW = 2 * HR; // a meal counts for a dose if the dose would fall no more than this before its earliest time

  function dayStart(t) { var d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  // Start of the next day. Safe across daylight saving changes, when a day is 23 or 25 hours long.
  function nextDay(t) { return dayStart(dayStart(t) + DAY + 3 * HR); }
  function keyStart(key) { var a = key.split('-').map(Number); return new Date(a[0], a[1] - 1, a[2]).getTime(); }
  function hm(s) { var a = String(s).split(':').map(Number); return a[0] * 60 + (a[1] || 0); }
  function clock(day0, s) { var d = new Date(day0); var m = hm(s); d.setHours(Math.floor(m / 60), m % 60, 0, 0); return d.getTime(); }
  function dayKey(t) {
    var d = new Date(t);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fmtGap(ms) {
    var m = Math.round(ms / MIN);
    if (m % 60 === 0) return (m / 60) + ' h';
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  }

  // Alarm window: audible from alarmStart up to alarmEnd ("24:00" = midnight). Outside it = quiet.
  // Minutes before the meal for a before-meal med.
  function beforeOf(f) { return f.min > 0 ? f.min : 30; }
  // Today's dose times for set-time and before-meal meds, earliest first (null for other kinds).
  function slotTimes(f, d0) {
    if (f.type === 'fixed') return (f.times || []).filter(Boolean).map(function (x) { return clock(d0, x); }).sort(function (a, b) { return a - b; });
    if (f.type === 'before') return (f.meals || []).filter(Boolean).map(function (x) { return clock(d0, x) - beforeOf(f) * MIN; }).sort(function (a, b) { return a - b; });
    return null;
  }
  function isQuiet(t, p) {
    var d = new Date(t), x = d.getHours() * 60 + d.getMinutes();
    var s = hm(p.alarmStart || '09:00'), e = hm(p.alarmEnd || '24:00');
    var audible = s < e ? (x >= s && x < e) : (x >= s || x < e);
    return !audible;
  }
  // On-time window: a dose taken within this many minutes of its time counts as on time.
  // Past it, the dose shows as late and the family gets a heads-up.
  function graceOf(p) { return (p.graceMin != null ? p.graceMin : 30) * MIN; }
  function nextAudible(t, p) {
    for (var i = 0; i < 24 * 4 + 1; i++) { var x = t + i * 15 * MIN; if (!isQuiet(x, p)) return x; }
    return t;
  }

  // Hours `owner` must keep from `other`, from owner's own keep-apart rule.
  function ruleGap(owner, other) {
    var a = owner.apart;
    if (!a || !(a.hours > 0) || owner.id === other.id) return 0;
    // A rule names a med; it also covers a group that holds that med (including a pill whose course
    // just ended, so its last dose keeps its gap).
    var hit = a.from === 'all' || (Array.isArray(a.from) && (a.from.indexOf(other.id) >= 0 ||
      (other.group && (other.members || []).some(function (id) { return a.from.indexOf(id) >= 0; }))));
    return hit ? a.hours * HR : 0;
  }
  // Gap that forces `mover` to wait after `other`. A rule moves its own med always;
  // it moves the other med only when the rule's owner is strict.
  function moverGap(mover, other) {
    return Math.max(ruleGap(mover, other), other.strict ? ruleGap(other, mover) : 0);
  }

  // Course dates (first and last day, as YYYY-MM-DD) and weekdays (0 = Sunday). Every-few-hours meds
  // ignore weekdays; their last day is checked against each dose's own day.
  function inCourse(m, key) { return m.active !== false && (!m.from || key >= m.from) && (!m.until || key <= m.until); }
  function onWeekday(m, key) {
    var f = m.freq || {};
    return f.type === 'every' || m.group || !m.days || !m.days.length || m.days.indexOf(new Date(keyStart(key)).getDay()) >= 0;
  }
  function plan(p, now, opts) {
    opts = opts || {};
    var todayKey = dayKey(now);
    // Everything active counts for history and keep-apart rules (a weekday-only or just-finished med's
    // last dose still needs its gap); only meds due today get new doses.
    var all = buildUnits(p), meds = buildUnits(p, todayKey).filter(function (m) { return onWeekday(m, todayKey); });
    var byId = {}; all.forEach(function (m) { byId[m.id] = m; }); meds.forEach(function (m) { byId[m.id] = byId[m.id] || m; });
    var d0 = dayStart(now);
    var horizon = opts.horizon || clock(nextDay(d0), p.alarmStart || '09:00');
    var nd0 = nextDay(d0);
    // Map each logged pill to its unit; the pills of one group dose count as one dose of the group.
    var seen = {};
    var log = (p.log || []).map(function (e) {
      var uid = e.gid && byId['g:' + e.gid] ? 'g:' + e.gid : e.medId;
      return { medId: uid, kind: e.kind, t: e.t, due: e.due };
    }).filter(function (e) {
      // opts.allLog: replaying an earlier moment (catch up), where later real taps are still facts.
      if (!byId[e.medId] || (e.t > now + MIN && !opts.allLog)) return false;
      if (!byId[e.medId].group) return true;
      var k = e.medId + '|' + (e.due != null ? e.due : e.t);
      if (seen[k]) { if (e.kind === 'taken' && seen[k].kind !== 'taken') { seen[k].kind = 'taken'; seen[k].t = e.t; } return false; }
      seen[k] = e; return true;
    }).sort(function (a, b) { return a.t - b.t; });
    // Meals up to now count. When replaying an earlier moment (catch up), meals later that day are facts too.
    var meals = (p.meals || []).filter(function (t) { return t <= now || (opts.allLog && t <= opts.horizon); }).slice().sort(function (a, b) { return a - b; });
    // When the day starts. Default: a set time (9:00 unless changed). "When they're up" (p.wakeMode): the
    // first "I'm up" or "I just ate" tap today; with no tap, the day starts anyway at the latest time set
    // (default 11:00). Until then, daily meds wait ("after you're up") with no alarm. Once up, alarms may
    // ring from that tap even before the normal alarm hours, since the person is awake.
    var dayStartT, upPending = false, upAt = null;
    if (p.wakeMode) {
      var taps = (p.wakes || []).filter(function (t) { return t <= now || (opts.allLog && t <= opts.horizon); }).concat(meals)
        .filter(function (t) { return t >= d0 && t < nd0; });
      if (taps.length) { upAt = Math.min.apply(null, taps); dayStartT = upAt; }
      else { dayStartT = clock(d0, p.wakeBy || '11:00'); if (now < dayStartT) upPending = true; }
    } else dayStartT = clock(d0, p.dayStart || p.alarmStart || '09:00');
    var quietAt = function (t) { return isQuiet(t, p) && !(upAt != null && t >= upAt && t < nd0); };
    var placed = log.filter(function (e) { return e.kind === 'taken'; })
      .map(function (e) { return { med: byId[e.medId], t: e.t, taken: true }; });
    var grace = graceOf(p);
    var idx = {}; meds.forEach(function (m, i) { idx[m.id] = i; });
    function floating(m) { var f = m.freq || {}; return f.type === 'daily' && !(m.afterMealMin > 0); }

    var st = {};
    meds.forEach(function (m) {
      var mine = log.filter(function (e) { return e.medId === m.id; });
      var last = mine[mine.length - 1];
      var count = {};
      mine.forEach(function (e) { var k = dayKey(e.due != null ? e.due : e.t); count[k] = (count[k] || 0) + 1; });
      st[m.id] = {
        times: mine.filter(function (e) { return e.kind === 'taken'; }).map(function (e) { return e.t; }),
        anchor: last ? (last.kind === 'taken' ? last.t : (last.due != null ? last.due : last.t)) : null,
        count: count, minT: 0, why: '', waitFor: '', done: false
      };
    });

    function candidate(m) {
      var s = st[m.id]; if (s.done) return null;
      var f = m.freq || { type: 'daily', count: 1 };
      // "Any time" doses are not timed here; they fit around everything else after the plan is built.
      if (f.type === 'any') return null;
      var base, est = false, meal = null, first = false, beforeMin = 0, mealAt = null, wake = false;
      if (f.type === 'every') {
        // A course that has never been taken starts at its set first-dose time, or whenever the person is ready.
        if (s.anchor == null) { if (f.start) base = clock(m.from ? Math.max(d0, keyStart(m.from)) : d0, f.start); else { base = now; first = true; } }
        else base = s.anchor + f.hours * HR;
        // Most doses in any 24 hours (the label rule), counting taken doses and the ones planned so far.
        if (m.maxPerDay && s.times.length >= m.maxPerDay) {
          var kth = s.times[s.times.length - m.maxPerDay];
          if (base < kth + DAY) base = kth + DAY;
        }
      } else {
        var n = s.count[todayKey] || 0;
        var slots = slotTimes(f, d0);
        var total = slots ? slots.length : (f.count || 1);
        if (n >= total) { s.done = true; return null; }
        if (slots) {
          base = slots[n];
          // Before a meal: the dose is set this many minutes ahead of the meal time.
          if (f.type === 'before') { beforeMin = beforeOf(f); mealAt = base + beforeMin * MIN; }
        } else {
          var lastToday = s.anchor != null && s.anchor >= d0 ? s.anchor : null;
          base = lastToday != null ? lastToday + (f.minGapH || 0) * HR : dayStartT;
          // Before wake-up every dose of the day waits, including a second one timed from a first that is itself waiting.
          if (upPending && (lastToday == null || s.wakeChain) && !(m.afterMealMin > 0)) { wake = true; est = true; base = now; }
          else if (m.afterMealMin > 0) {
            var earliest = base, since = s.anchor != null ? s.anchor : d0;
            var q = null;
            for (var i = 0; i < meals.length; i++) {
              var mt = meals[i];
              if (mt >= since && mt + m.afterMealMin * MIN >= earliest - MEAL_WINDOW) { q = mt; break; }
            }
            if (q != null) { meal = q; base = Math.max(q + m.afterMealMin * MIN, earliest); }
            else { est = true; base = Math.max(earliest, now); }
          }
        }
      }
      if (m.until && dayKey(base) > m.until) { s.done = true; return null; }
      var base0 = base;
      var t = Math.max(base, s.minT || 0);
      var why = s.minT > base ? s.why : '';
      // A dose that has to wait on a not-yet-timed dose (one waiting for a meal) has no real time either.
      var waitFor = s.minT > base ? s.waitFor : '';
      for (var guard = 0; guard < 60; guard++) {
        var moved = false;
        for (var j = 0; j < placed.length; j++) {
          var pq = placed[j];
          if (pq.med.id === m.id) continue;
          var gap = moverGap(m, pq.med);
          if (!gap) continue;
          // Test the gap at the dose's own time, and from now if it is already late (it would be taken now).
          if (Math.abs(t - pq.t) < gap || Math.abs(Math.max(t, now) - pq.t) < gap) {
            t = pq.t + gap; moved = true;
            why = (pq.taken ? 'waits ' : 'keeps ') + fmtGap(gap) + ' after ' + pq.med.name;
            if (pq.est) waitFor = waitFor || pq.med.name;
          }
        }
        if (!moved) break;
      }
      // A course's last day also applies after a keep-apart rule has pushed the dose later.
      if (m.until && !est && dayKey(t) > m.until) { s.done = true; return null; }
      return { med: m, due: t, eff: Math.max(t, now), est: est, meal: meal, first: first, why: why, base: base0, waitFor: est ? '' : waitFor, beforeMin: beforeMin, mealAt: mealAt, wake: wake };
    }

    var out = [];
    for (var iter = 0; iter < 400; iter++) {
      var cands = meds.map(candidate).filter(Boolean);
      cands.forEach(function (c) { if (c.eff >= horizon) st[c.med.id].done = true; });
      var live = cands.filter(function (c) { return c.eff < horizon; });
      if (!live.length) break;
      live.sort(function (a, b) {
        return (a.eff - b.eff) || (a.due - b.due) ||
          (a.first && b.first ? idx[a.med.id] - idx[b.med.id] : 0) ||
          ((b.med.strict ? 1 : 0) - (a.med.strict ? 1 : 0)) || (idx[a.med.id] - idx[b.med.id]);
      });
      var c = live[0];
      // A dose yields (waits) when placing it now would crowd a pending dose that has priority:
      // flexible meds yield to strict meds' rules; "any time of day" meds also yield by their own rule.
      // A brand-new course's first dose never yields: the person starts it when ready.
      if (!c.first && (!c.med.strict || floating(c.med))) {
        var pushed = false;
        for (var k = 1; k < live.length; k++) {
          var o = live[k];
          var g2 = o.med.strict ? ruleGap(o.med, c.med) : 0;
          if (floating(c.med)) g2 = Math.max(g2, ruleGap(c.med, o.med));
          if (g2 > 0 && o.eff - c.eff < g2) {
            st[c.med.id].minT = o.eff + g2;
            st[c.med.id].why = 'waits ' + fmtGap(g2) + ' after ' + o.med.name;
            st[c.med.id].waitFor = (o.est || o.waitFor) ? o.med.name : '';
            pushed = true; break;
          }
        }
        if (pushed) continue;
      }
      var s = st[c.med.id];
      out.push({ medId: c.med.id, med: c.med, due: c.due, eff: c.eff, est: c.est, meal: c.meal, first: c.first, why: c.why, base: c.base, waitFor: c.waitFor, beforeMin: c.beforeMin, mealAt: c.mealAt, wake: c.wake });
      placed.push({ med: c.med, t: c.eff, taken: false, est: !!(c.est || c.waitFor) });
      s.anchor = c.eff; s.minT = 0; s.why = ''; s.waitFor = ''; s.times.push(c.eff); s.wakeChain = !!c.wake;
      var f = c.med.freq || {};
      var key = f.type === 'every' ? dayKey(c.due) : todayKey;
      s.count[key] = (s.count[key] || 0) + 1;
    }

    // "Any time" doses: today only, never late, no alarm. They yield to every keep-apart rule on both sides,
    // so they find the first clear time from now and never push a timed dose.
    meds.forEach(function (m) {
      var f = m.freq || {};
      if (f.type !== 'any') return;
      var s = st[m.id], n = s.count[todayKey] || 0, total = f.count || 1, gapMs = (f.minGapH || 0) * HR;
      var from = s.anchor != null && s.anchor >= d0 ? s.anchor + gapMs : d0;
      // The gap also holds across midnight, counted from the last dose actually taken.
      if (gapMs && s.times.length) from = Math.max(from, s.times[s.times.length - 1] + gapMs);
      for (; n < total; n++) {
        var t0 = Math.max(from, now), t = t0, why = '', waitFor = '';
        for (var guard = 0; guard < 60 && !waitFor; guard++) {
          var moved = false;
          for (var j = 0; j < placed.length; j++) {
            var pq = placed[j];
            if (pq.med.id === m.id) continue;
            var gap = Math.max(ruleGap(m, pq.med), ruleGap(pq.med, m));
            if (!gap || Math.abs(t - pq.t) >= gap) continue;
            // The other dose has no real time yet (it waits for a meal), so this one waits for it.
            if (pq.est) { waitFor = pq.med.name; why = 'keeps ' + fmtGap(gap) + ' apart from ' + pq.med.name; break; }
            t = pq.t + gap; moved = true;
            why = pq.taken ? 'waits ' + fmtGap(gap) + ' after ' + pq.med.name : 'keeps ' + fmtGap(gap) + ' clear of ' + pq.med.name;
          }
          if (!moved) break;
        }
        out.push({ medId: m.id, med: m, due: t, eff: t, est: false, meal: null, first: false, why: (t > t0 || waitFor) ? why : '', base: t, waitFor: waitFor,
          any: true, noRoom: !waitFor && t >= nextDay(d0), beforeEating: !!f.beforeEating, left: total - n, beforeMin: 0, mealAt: null });
        if (waitFor) break;
        placed.push({ med: m, t: t, taken: false });
        from = t + (f.minGapH || 0) * HR;
      }
    });

    out.forEach(function (it) {
      var late = now - it.due;
      if (it.any) {
        it.status = 'any'; it.lateMin = 0; it.quiet = quietAt(it.due);
        it.alertFamily = false; it.pushedQuiet = false; it.alarm = false;
        return;
      }
      it.quiet = quietAt(it.due);
      if (it.wake) { it.status = 'wake'; it.lateMin = 0; it.alertFamily = false; it.pushedQuiet = false; it.alarm = false; return; }
      if (it.est) it.status = 'meal';
      else if (it.waitFor) it.status = 'wait';
      else if (it.meal != null && it.due > now) it.status = 'timer';
      else if (it.due <= now) it.status = (late > grace && !it.first) ? 'late' : 'due';
      else it.status = 'upcoming';
      it.lateMin = Math.max(0, Math.round(late / MIN));
      it.alertFamily = it.status === 'late' && !it.quiet && !quietAt(now) && !upPending;
      // a late dose earlier in the day pushed this one out of alarm hours
      it.pushedQuiet = it.quiet && !it.est && it.due - it.base > MIN && !quietAt(it.base);
      it.alarm = !it.quiet && !it.est && !it.waitFor && it.status !== 'late';
      // A med (or group) can have its alarm turned off. It still shows, counts and alerts the family when late.
      if (it.med.noAlarm) { it.alarm = false; it.silent = true; }
      // Alarms paused (a movie, a meeting): nothing rings before p.mutedUntil. The dose still shows and still counts.
      if (it.alarm && p.mutedUntil && now < p.mutedUntil && it.due < p.mutedUntil) { it.alarm = false; it.muted = true; }
    });
    out.sort(function (a, b) { return a.eff - b.eff; });
    return { now: now, d0: d0, horizon: horizon, items: out, up: { wakeMode: !!p.wakeMode, pending: upPending, at: upAt, start: dayStartT } };
  }

  // Meds taken together form a group: the group is scheduled as one dose and every pill in it is logged.
  // A med in a group gets its timing from the group. Keep-apart rules of members apply to the whole group.
  function buildUnits(p, key) {
    var meds = (p.meds || []).filter(function (m) { return key ? inCourse(m, key) : m.active !== false; });
    var byId = {}; meds.forEach(function (m) { byId[m.id] = m; });
    var groups = (p.groups || []).map(function (g) {
      return { g: g, mem: (g.members || []).map(function (id) { return byId[id]; }).filter(Boolean) };
    }).filter(function (x) { return x.mem.length; });
    var gOf = {};
    groups.forEach(function (x) { x.mem.forEach(function (m) { (gOf[m.id] = gOf[m.id] || []).push('g:' + x.g.id); }); });
    function mapFrom(from, self) {
      if (from === 'all') return 'all';
      var out = [];
      (from || []).forEach(function (id) { (gOf[id] || [id]).forEach(function (u) { if (u !== self && out.indexOf(u) < 0) out.push(u); }); });
      return out;
    }
    var units = [];
    meds.forEach(function (m) {
      if (gOf[m.id]) return;
      var u = Object.assign({}, m);
      if (m.apart && m.apart.hours > 0) u.apart = { hours: m.apart.hours, from: mapFrom(m.apart.from, m.id) };
      units.push(u);
    });
    groups.forEach(function (x) {
      var id = 'g:' + x.g.id, hrs = 0, from = [];
      x.mem.forEach(function (m) {
        if (!(m.apart && m.apart.hours > 0)) return;
        hrs = Math.max(hrs, m.apart.hours);
        var f = mapFrom(m.apart.from, id);
        if (f === 'all') from = 'all';
        else if (from !== 'all') f.forEach(function (u) { if (from.indexOf(u) < 0) from.push(u); });
      });
      units.push({ id: id, name: x.g.name, group: true, members: x.mem.map(function (m) { return m.id; }), memberMeds: x.mem,
        freq: x.g.freq, afterMealMin: x.g.afterMealMin || 0, strict: x.mem.some(function (m) { return m.strict; }),
        canSkip: x.mem.every(function (m) { return m.canSkip; }), apart: hrs > 0 ? { hours: hrs, from: from } : null,
        color: x.mem[0].color, shape: x.mem[0].shape, dose: x.mem.length + ' pills', noAlarm: !!x.g.noAlarm });
    });
    return units;
  }
  // Log a planned dose. A group dose logs every pill in it; `skipIds` marks pills that were not taken.
  function logItem(p, it, kind, t, by, skipIds) {
    var u = it.med, due = it.any ? t : it.due;
    p.log = p.log || [];
    if (u.group) u.members.forEach(function (id) {
      p.log.push({ medId: id, gid: u.id.slice(2), kind: skipIds && skipIds.indexOf(id) >= 0 ? 'skipped' : kind, t: t, due: due, by: by });
    });
    else p.log.push({ medId: u.id, kind: kind, t: t, due: due, by: by });
  }

  // Close out doses nobody logged, so history and streaks stay true.
  // 1) Every past day (up to yesterday) that has not been closed: whatever was still pending at the end of
  //    that day is logged as missed.
  // 2) An every-few-hours dose that is a full interval overdue is missed; the next dose counts from its time
  //    (the usual "skip the missed dose, do not double up" rule). Until then it can still be taken.
  // Returns the number of doses marked missed. Cheap when there is nothing to do.
  function closeOut(p, now) {
    var today = dayKey(now), n = 0;
    p.log = p.log || [];
    if (!p.closed) p.closed = dayKey(dayStart(now) - 12 * HR);
    for (var d = nextDay(keyStart(p.closed)), g = 0; dayKey(d) < today && g < 60; d = nextDay(d), g++) {
      var key = dayKey(d), end = nextDay(d) - 1;
      for (var pass = 0; pass < 50; pass++) {
        var left = plan(p, end, { horizon: end + 1 }).items.filter(function (it) {
          return dayKey(it.due) === key && (it.med.freq || {}).type !== 'every';
        });
        if (!left.length) break;
        left.forEach(function (it) { logItem(p, it, 'missed', Math.min(it.due, end), 'auto'); n++; });
      }
      // A day can also owe doses the plan never got to, like the second of two doses 8 hours apart
      // when the first was never taken. Count what each med should have had that day.
      buildUnits(p, key).forEach(function (u) {
        var f = u.freq || {};
        if (f.type === 'every' || !onWeekday(u, key)) return;
        var want = f.type === 'fixed' ? (f.times || []).filter(Boolean).length : f.type === 'before' ? (f.meals || []).filter(Boolean).length : (f.count || 1);
        var seenDue = {}, got = 0;
        p.log.forEach(function (e) {
          var mine = u.group ? e.gid === u.id.slice(2) : (e.medId === u.id && !e.gid);
          if (!mine || dayKey(e.due != null ? e.due : e.t) !== key) return;
          if (u.group) { if (seenDue[e.due]) return; seenDue[e.due] = 1; }
          got++;
        });
        for (; got < want; got++) { logItem(p, { med: u, due: end - MIN }, 'missed', end - MIN, 'auto'); n++; }
      });
      p.closed = key;
    }
    if (p.closed < dayKey(dayStart(now) - 12 * HR)) p.closed = dayKey(dayStart(now) - 12 * HR);
    if ((p.meds || []).some(function (m) { return (m.freq || {}).type === 'every'; }) || (p.groups || []).some(function (x) { return (x.freq || {}).type === 'every'; })) {
      for (var k = 0; k < 50; k++) {
        var over = plan(p, now).items.filter(function (it) {
          var f = it.med.freq || {};
          return f.type === 'every' && !it.first && it.due + f.hours * HR <= now;
        });
        if (!over.length) break;
        over.forEach(function (it) { logItem(p, it, 'missed', it.due, 'auto'); n++; });
      }
    }
    return n;
  }

  // Safety check before logging a dose as taken at time t. Returns plain-language problems:
  // too soon after the last dose of an every-few-hours med (or an any-time med with a gap),
  // or more doses in the last 24 hours than the med's limit.
  function doseCheck(p, it, t) {
    var u = it.med, f = u.freq || {}, out = [];
    var mine = (p.log || []).filter(function (e) { return e.kind === 'taken' && e.t <= t && (u.group ? e.gid === u.id.slice(2) : e.medId === u.id && !e.gid); })
      .sort(function (a, b) { return b.t - a.t; });
    var gapH = f.type === 'every' ? f.hours : f.type === 'any' ? (f.minGapH || 0) : 0;
    if (mine.length && gapH > 0 && t - mine[0].t < gapH * HR - 15 * MIN) {
      out.push({ kind: 'soon', med: u.name, last: mine[0].t, okAt: mine[0].t + gapH * HR, gapH: gapH });
    }
    // Keep-apart: the same rules the plan follows (a rule always makes its own med wait after the
    // other; a strict rule also keeps the other med away). 15 minutes of slack, like the gap check.
    var byId = {}; buildUnits(p).forEach(function (x) { byId[x.id] = x; });
    var seen = {};
    (p.log || []).forEach(function (e) {
      if (e.kind !== 'taken' || e.t > t + MIN || e.t < t - DAY) return;
      var oid = e.gid && byId['g:' + e.gid] ? 'g:' + e.gid : e.medId, o = byId[oid];
      if (!o || oid === u.id || seen[oid + e.t]) return;
      seen[oid + e.t] = 1;
      var g1 = ruleGap(u, o), g2 = ruleGap(o, u), d = Math.abs(t - e.t);
      var need = Math.max(t >= e.t || u.strict ? g1 : 0, o.strict ? g2 : 0);
      if (need && d < need - 15 * MIN) out.push({ kind: 'apart', med: u.name, other: o.name, otherAt: e.t, gapH: need / HR, owner: g1 >= g2 ? u.name : o.name });
    });
    (u.group ? u.memberMeds : [u]).forEach(function (m) {
      if (!m.maxPerDay) return;
      var c = (p.log || []).filter(function (e) { return e.kind === 'taken' && e.medId === m.id && e.t > t - DAY && e.t <= t; }).length;
      if (c >= m.maxPerDay) out.push({ kind: 'max', med: m.name, count: c, max: m.maxPerDay });
    });
    return out;
  }

  // Doses due within `win` of each other share one card and one alarm.
  function group(items, win) {
    win = win || 10 * MIN;
    var groups = [];
    items.forEach(function (it) {
      var g = groups[groups.length - 1];
      if (g && it.eff - g.items[0].eff <= win && g.status === it.status) g.items.push(it);
      else groups.push({ eff: it.eff, status: it.status, items: [it] });
    });
    return groups;
  }

  // Outcome of each logged dose for one day.
  function dayRecords(p, key) {
    var byId = {}; (p.meds || []).forEach(function (m) { byId[m.id] = m; });
    return (p.log || []).filter(function (e) { return byId[e.medId] && dayKey(e.due != null ? e.due : e.t) === key; })
      .sort(function (a, b) { return (a.due || a.t) - (b.due || b.t); })
      .map(function (e) {
        var r = e.kind;
        if (e.kind === 'taken') r = (e.due != null && e.t - e.due > graceOf(p)) ? 'late' : 'ontime';
        return { medId: e.medId, med: byId[e.medId], result: r, entry: e };
      });
  }

  // Walk a profile through time, taking doses with small random delays. Used to seed test history.
  function simulate(p, from, to, rnd, opts) {
    opts = opts || {}; rnd = rnd || Math.random;
    p.log = p.log || []; p.meals = p.meals || [];
    var mealPlan = [];
    for (var d = dayStart(from); d < to; d = nextDay(d)) {
      [[8, 30], [12, 30], [18, 0]].forEach(function (x) {
        var t = d + x[0] * HR + x[1] * MIN + Math.round((rnd() - 0.5) * 60) * MIN;
        if (t >= from && t < to) mealPlan.push(t);
      });
    }
    mealPlan.sort(function (a, b) { return a - b; });
    var wakePlan = [];
    if (p.wakeMode) for (var dw = dayStart(from); dw < to; dw = nextDay(dw)) {
      var bf = mealPlan.filter(function (t) { return t >= dw && t < nextDay(dw); })[0];
      var tw = (bf || dw + 8 * HR) - Math.round(20 + rnd() * 40) * MIN;
      if (tw >= from && tw < to) wakePlan.push(tw);
    }
    p.wakes = p.wakes || [];
    var T = from;
    for (var guard = 0; guard < 600 && T < to; guard++) {
      while (mealPlan.length && mealPlan[0] <= T) p.meals.push(mealPlan.shift());
      while (wakePlan.length && wakePlan[0] <= T) p.wakes.push(wakePlan.shift());
      var r = plan(p, T, { horizon: to + DAY });
      var acts = r.items.filter(function (i) { return i.status !== 'meal' && i.status !== 'wake'; });
      var it = acts[0];
      var doseAt = it ? Math.max(it.due, T) : Infinity;
      var nextMeal = Math.min(mealPlan.length ? mealPlan[0] : Infinity, wakePlan.length ? wakePlan[0] : Infinity);
      if (Math.min(doseAt, nextMeal) >= to) break;
      if (nextMeal < doseAt) { T = nextMeal; continue; }
      if (it.due > T) T = it.due;
      if (it.quiet && isQuiet(T, p)) { T = nextAudible(T, p) + 10 * MIN; continue; }
      if (it.quiet) {
        logItem(p, it, rnd() < 0.6 ? 'skipped' : 'taken', T, opts.by || 'test');
        continue;
      }
      if (rnd() < (opts.missRate || 0.05)) {
        logItem(p, it, 'missed', T);
        continue;
      }
      var takeAt = T + Math.round(rnd() * (opts.maxDelayMin || 25)) * MIN;
      logItem(p, it, 'taken', takeAt, opts.by || 'test');
      T = takeAt;
    }
    while (mealPlan.length && mealPlan[0] < to) p.meals.push(mealPlan.shift());
    while (wakePlan.length && wakePlan[0] < to) p.wakes.push(wakePlan.shift());
    return p;
  }

  // Usual meal times in minutes after midnight (breakfast, lunch, dinner), from the last 14 days of
  // "I just ate" taps. A meal slot with fewer than 2 taps uses the default: 8:00, 12:30, 6:00 PM.
  function usualMeals(p, now) {
    var def = [480, 750, 1080], b = [[], [], []];
    (p.meals || []).forEach(function (t) {
      if (t > now || t < now - 14 * DAY) return;
      var m = Math.round((t - dayStart(t)) / MIN);
      b[m < 630 ? 0 : m < 900 ? 1 : 2].push(m);
    });
    return b.map(function (x, i) {
      if (x.length < 2) return def[i];
      x.sort(function (u, v) { return u - v; });
      return x[Math.floor(x.length / 2)];
    });
  }
  // Usual wake time in minutes after midnight, from the last 14 days of "I'm up" taps (2 or more), else null.
  function usualWake(p, now) {
    var x = (p.wakes || []).filter(function (t) { return t <= now && t > now - 14 * DAY; })
      .map(function (t) { return Math.round((t - dayStart(t)) / MIN); }).sort(function (a, b) { return a - b; });
    return x.length >= 2 ? x[Math.floor(x.length / 2)] : null;
  }
  var hhmmOf = function (m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  // Look ahead from `now` to `to`: the doses still to take, in order, assuming each one is taken when due
  // and meals happen at the usual times. Works on a copy, so the real profile never changes.
  // Doses that depend on a meal are marked approx. Any-time pills are listed once per day, untimed.
  function project(p0, now, to) {
    var p = JSON.parse(JSON.stringify(p0));
    p.log = p.log || []; p.meals = (p.meals || []).filter(function (m) { return m <= now; });
    var usual = usualMeals(p0, now), mealPlan = [];
    for (var d = dayStart(now); d < to; d = nextDay(d)) usual.forEach(function (m) {
      var t = clock(d, String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));
      if (t > now && t < to) mealPlan.push(t);
    });
    // Days that start "when they're up" get an assumed wake time: the usual one, or 15 minutes before breakfast.
    if (p.wakeMode) {
      var wk = usualWake(p0, now); if (wk == null) wk = Math.max(0, usual[0] - 15);
      p.wakes = (p.wakes || []).filter(function (t) { return t <= now; });
      for (var dw = dayStart(now); dw < to; dw = nextDay(dw)) {
        var tapped = p.wakes.concat(p.meals).some(function (t) { return t >= dw && t < nextDay(dw); });
        if (tapped) continue;
        var tw = clock(dw, hhmmOf(wk)); if (dw === dayStart(now)) tw = Math.max(tw, now);
        if (tw < to) p.wakes.push(tw);
      }
    }
    var mealNames = buildUnits(p).filter(function (u) { return u.afterMealMin > 0; }).map(function (u) { return u.name; });
    var doses = [], any = {}, waiting = {}, T = now;
    for (var guard = 0; guard < 3000 && T < to; guard++) {
      while (mealPlan.length && mealPlan[0] <= T) p.meals.push(mealPlan.shift());
      var r = plan(p, T, { horizon: to + DAY });
      r.items.forEach(function (it) {
        if (it.status !== 'any') return;
        var k = dayKey(T);
        any[k] = any[k] || {};
        if (!any[k][it.medId]) any[k][it.medId] = { unit: it.med, count: it.left || 1, beforeEating: it.beforeEating, waitFor: it.waitFor, okFrom: it.due > T + MIN ? it.due : null };
      });
      // Doses still waiting on a meal, as of the latest look at each day (what is left when the day ends).
      waiting[dayKey(T)] = r.items.filter(function (i) { return (i.status === 'meal' || i.status === 'wait' || i.status === 'wake') && ((i.med.freq || {}).type !== 'every' || dayKey(i.due) === dayKey(T)); })
        .map(function (i) { return { unit: i.med, medId: i.medId, waitFor: i.waitFor, meal: i.status === 'meal', wake: i.status === 'wake', afterMealMin: i.med.afterMealMin || 0 }; });
      var it = r.items.filter(function (i) { return i.status !== 'meal' && i.status !== 'wait' && i.status !== 'any' && i.status !== 'wake'; })[0];
      var nextWake = (p.wakes || []).filter(function (w) { return w > T; }).sort(function (a, b) { return a - b; })[0];
      var doseAt = it ? Math.max(it.due, T) : Infinity, nextMeal = Math.min(mealPlan.length ? mealPlan[0] : Infinity, nextWake || Infinity);
      if (Math.min(doseAt, nextMeal) >= to) {
        // Nothing timed left before `to`: still visit the remaining days so their any-time pills are listed.
        var nd = nextDay(T); if (nd >= to) break; T = nd; continue;
      }
      if (nextMeal < doseAt) { T = nextMeal; continue; }
      T = doseAt;
      var approx = it.meal != null || mealNames.some(function (n) { return n !== it.med.name && it.why && it.why.indexOf(n) >= 0; }) ||
        (p.wakeMode && (it.med.freq || {}).type === 'daily' && !(p.wakes || []).concat(p0.meals || []).some(function (w) { return w <= now && dayKey(w) === dayKey(T); }));
      doses.push({ t: T, unit: it.med, medId: it.medId, approx: approx, wasDue: it.due < now - MIN && T === now ? it.due : null, quiet: isQuiet(T, p), first: !!it.first, beforeMin: it.beforeMin || 0, mealAt: it.mealAt || null, afterMealMin: it.med.afterMealMin || 0 });
      logItem(p, it, 'taken', T, 'plan');
    }
    return { doses: doses, any: any, waiting: waiting, usualMeals: usual };
  }

  // Catch up: doses the app has not heard about that were most likely already taken by `now`.
  // Works on a copy. Usual meals before now are assumed if no meal was tapped near them. Each round
  // logs the earliest overdue dose at its planned time, so the next ones are timed from it, the same way
  // they would have been if every tap had happened. `skipId` leaves out the dose being taken now.
  // Never-started courses (whenever ready) and any-time pills are not owed, so they are left out.
  function catchUp(p0, now, skipId) {
    var p = JSON.parse(JSON.stringify(p0)), d0 = dayStart(now), out = [];
    p.log = p.log || []; p.meals = (p.meals || []).filter(function (m) { return m <= now; });
    var assumed = [];
    if (p.wakeMode && !(p.wakes || []).concat(p.meals).some(function (t) { return t >= d0 && t <= now; })) {
      var uw = usualWake(p0, now), tw = uw != null ? clock(d0, hhmmOf(uw)) : null;
      if (tw != null && tw < now) { p.wakes = (p.wakes || []).concat([tw]); assumed.push(tw); }
    }
    // A meal tapped today fills its slot (breakfast before 10:30, lunch until 3:00 PM, dinner after).
    var slotOf = function (t) { var m = Math.round((t - dayStart(t)) / MIN); return m < 630 ? 0 : m < 900 ? 1 : 2; };
    var tapped = p.meals.filter(function (x) { return x >= d0; }).map(slotOf);
    usualMeals(p0, now).forEach(function (m, i) {
      var t = clock(d0, String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'));
      if (t < now && tapped.indexOf(i) < 0) { p.meals.push(t); assumed.push(t); }
    });
    p.meals.sort(function (a, b) { return a - b; });
    // The dose being taken now is set aside in the copy, so its planned time does not crowd the
    // forgotten doses that really came before it.
    if (skipId) {
      var tgt = plan(p, now).items.filter(function (i) { return i.medId === skipId; })[0];
      if (tgt) logItem(p, tgt, 'skipped', tgt.due, 'catchup');
    }
    var owedNow = function (T) {
      return plan(p, T, { allLog: true, horizon: now + MIN }).items.filter(function (i) {
        return i.medId !== skipId && !i.first && i.status !== 'any' && i.status !== 'meal' && i.status !== 'wait' && i.status !== 'wake' && i.due <= now;
      }).sort(function (a, b) { return a.due - b.due; });
    };
    // Replay the day from the first overdue dose, one dose at a time, each at its time as the app
    // would have planned it at that moment.
    var first = owedNow(now)[0], T = first ? Math.max(d0, first.due) : now;
    for (var g = 0; g < 60 && first; g++) {
      var owed = owedNow(T);
      if (!owed.length) break;
      var it = owed[0], t = Math.max(it.due, T);
      if (t > now) break;
      out.push({ medId: it.medId, med: it.med, t: t, due: it.due, quiet: isQuiet(t, p), meal: it.meal != null });
      logItem(p, it, 'taken', t, 'catchup');
      T = t;
    }
    return { items: out, assumedMeals: assumed };
  }

  var api = { plan: plan, project: project, catchUp: catchUp, usualWake: usualWake, usualMeals: usualMeals, closeOut: closeOut, doseCheck: doseCheck, inCourse: inCourse, onWeekday: onWeekday, nextDay: nextDay, keyStart: keyStart,
    graceOf: graceOf, slotTimes: slotTimes, beforeOf: beforeOf, buildUnits: buildUnits, logItem: logItem, group: group, dayRecords: dayRecords, simulate: simulate, isQuiet: isQuiet,
    dayKey: dayKey, dayStart: dayStart, clock: clock, fmtGap: fmtGap, MIN: MIN, HR: HR, DAY: DAY, MEAL_WINDOW: MEAL_WINDOW };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MedEngine = api;
})(this);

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

// Pepper's Meds: keeping the family's phones in step through the family Google Sheet.
// Used by the app (to work out what changed on this phone and to take in other phones' changes) and by
// the Sheet's script (to merge what phones send). Pure functions, no screen, no network.
//
// Everything shared is cut into small records, each with a key:
//   person:<id>          a family member: name, dependent or caregiver, email, mobile number
//   fam                  family settings (the dependent's setup PIN)
//   prof:<pid>           a shared profile's settings (never a private one)
//   med:<pid>:<mid>      one medication            grp:<pid>:<gid>   one group of pills
//   log:<pid>:<eid>      one check-off             meal:<pid>:<t>    one "I just ate"
//   wake:<pid>:<t>       one "I'm up"
// A phone remembers a fingerprint of every record as it last agreed with the Sheet. Anything whose
// fingerprint differs has changed on this phone and is sent. The newest change to a record wins.
(function (root) {
  'use strict';
  var MIN = 60e3;
  // Profile fields that stay on each phone: the record's parts travel on their own, and some settings
  // (paused alarms, the last day closed) belong to one phone only.
  var LOCAL = { meds: 1, groups: 1, log: 1, meals: 1, wakes: 1, closed: 1, mutedUntil: 1 };
  var ORDER = { person: 0, fam: 1, prof: 2, med: 3, grp: 4, log: 5, meal: 6, wake: 7 };

  // A stable text form of a value: object keys sorted, undefined dropped.
  function canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  }
  // A short fingerprint (two 32-bit hashes) of a record's text.
  function hash(v) {
    var s = canon(v), h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 ^= c; h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0; h2 ^= h2 >>> 13;
    }
    return h1.toString(36) + '.' + h2.toString(36);
  }
  function kindOf(k) { return k.split(':')[0]; }
  function pidOf(k) { return k.split(':')[1]; }
  function isShared(p) { return !!(p && p.shareWith && p.shareWith.length); }
  function strip(o) { var r = {}; Object.keys(o).forEach(function (k) { if (k.charAt(0) !== '_' && o[k] !== undefined) r[k] = o[k]; }); return r; }
  function rid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // Every check-off gets an id once. Missed doses filled in automatically at the end of a day get an id made
  // from what they are, so two phones closing out the same day make the same entry, not two.
  function ensureIds(p) {
    var seen = {};
    (p.log || []).forEach(function (e) {
      var sig = e.medId + '|' + (e.gid || '') + '|' + e.due;
      if (e.kind === 'missed' && e.by === 'auto') { seen[sig] = (seen[sig] || 0) + 1; if (!e.id) e.id = 'a' + hash(p.id + '|' + sig + '|' + seen[sig]).replace('.', ''); }
      else if (!e.id) e.id = 'e' + rid();
    });
  }

  // Everything this phone shares, as records.
  function records(S) {
    var out = {}, em = S.emails || {}, ph = S.phones || {};
    (S.people || []).forEach(function (x, i) { out['person:' + x.id] = { id: x.id, name: x.name, kid: !!x.kid, email: em[x.id] || '', phone: ph[x.id] || '', _o: i }; });
    if (S.pin) out.fam = { pin: S.pin };
    (S.profiles || []).forEach(function (p) {
      if (!isShared(p)) return;
      ensureIds(p);
      var pr = {};
      Object.keys(p).forEach(function (k) { if (!LOCAL[k] && k.charAt(0) !== '_' && p[k] !== undefined) pr[k] = p[k]; });
      out['prof:' + p.id] = pr;
      (p.meds || []).forEach(function (m, i) { var r = strip(m); r._o = i; out['med:' + p.id + ':' + m.id] = r; });
      (p.groups || []).forEach(function (g, i) { var r = strip(g); r._o = i; out['grp:' + p.id + ':' + g.id] = r; });
      (p.log || []).forEach(function (e) { out['log:' + p.id + ':' + e.id] = strip(e); });
      (p.meals || []).forEach(function (t) { out['meal:' + p.id + ':' + t] = { t: t }; });
      (p.wakes || []).forEach(function (t) { out['wake:' + p.id + ':' + t] = { t: t }; });
    });
    return out;
  }
  function fingerprints(S) { var r = records(S), o = {}; Object.keys(r).forEach(function (k) { o[k] = hash(r[k]); }); return o; }

  // What changed on this phone since it last agreed with the Sheet. A record that is gone sends a removal.
  function diff(S, known) {
    var cur = records(S), out = [];
    Object.keys(cur).forEach(function (k) { var h = hash(cur[k]); if (known[k] !== h) out.push({ k: k, d: cur[k], h: h }); });
    Object.keys(known).forEach(function (k) { if (!(k in cur)) out.push({ k: k, d: null, h: 'x' }); });
    return out.sort(function (a, b) { return ORDER[kindOf(a.k)] - ORDER[kindOf(b.k)]; });
  }

  // Take in records from the Sheet. `known` is updated to match, so they are not sent back.
  // A profile that is private on this phone and belongs to this phone's person is never touched.
  function apply(S, recs, viewer, known) {
    S.people = S.people || []; S.profiles = S.profiles || []; S.emails = S.emails || {}; S.phones = S.phones || {};
    var touched = {}, removedPeople = [];
    var findP = function (id) { return S.profiles.filter(function (x) { return x.id === id; })[0]; };
    var mine = function (p) { return p && p.owner === viewer && !isShared(p); };
    var dropProfile = function (p) {
      S.profiles = S.profiles.filter(function (x) { return x !== p; });
      Object.keys(known).forEach(function (k) { if (k !== 'fam' && kindOf(k) !== 'person' && pidOf(k) === p.id) delete known[k]; });
    };
    recs.slice().sort(function (a, b) { return ORDER[kindOf(a.k)] - ORDER[kindOf(b.k)]; }).forEach(function (r) {
      var kind = kindOf(r.k), parts = r.k.split(':'), d = r.d;
      if (kind === 'person') {
        var id = parts[1], x = S.people.filter(function (y) { return y.id === id; })[0];
        if (!d) {
          if (x) { S.people = S.people.filter(function (y) { return y !== x; }); removedPeople.push(id); }
          delete S.emails[id]; delete S.phones[id];
          S.profiles.filter(function (p) { return p.owner === id; }).forEach(dropProfile);
        } else {
          if (!x) { x = { id: id }; S.people.push(x); }
          x.name = d.name; if (d.kid) x.kid = true; else delete x.kid; x._o = d._o;
          S.emails[id] = d.email || ''; S.phones[id] = d.phone || '';
          touched.people = 1;
        }
      } else if (kind === 'fam') { if (d && d.pin) S.pin = d.pin; }
      else {
        var pid = parts[1], p = findP(pid);
        if (mine(p)) return;
        if (kind === 'prof') {
          if (!d) { if (p) dropProfile(p); }
          else {
            if (!p) { p = { id: pid, meds: [], groups: [], log: [], meals: [], wakes: [] }; S.profiles.push(p); }
            Object.keys(p).forEach(function (k) { if (!LOCAL[k] && k !== 'id' && !(k in d)) delete p[k]; });
            Object.keys(d).forEach(function (k) { if (!LOCAL[k]) p[k] = JSON.parse(JSON.stringify(d[k])); });
          }
        } else if (p) {
          var id2 = parts.slice(2).join(':');
          if (kind === 'med' || kind === 'grp' || kind === 'log') {
            var arr = kind === 'med' ? 'meds' : kind === 'grp' ? 'groups' : 'log';
            p[arr] = (p[arr] || []).filter(function (o) { return o.id !== id2; });
            if (d) p[arr].push(JSON.parse(JSON.stringify(d)));
            touched[pid] = 1;
          } else {
            var arr2 = kind === 'meal' ? 'meals' : 'wakes', t = +id2;
            p[arr2] = (p[arr2] || []).filter(function (v) { return v !== t; });
            if (d) p[arr2].push(t);
          }
        }
      }
      if (r.k in known || d) { if (d) known[r.k] = hash(d); else delete known[r.k]; }
    });
    // Put things back in order: people and meds as the Sheet has them, check-offs by time.
    var byO = function (a, b) { return (a._o == null ? 1e9 : a._o) - (b._o == null ? 1e9 : b._o); };
    S.people.sort(byO).forEach(function (x) { delete x._o; });
    S.profiles.forEach(function (p) {
      (p.meds || []).sort(byO).forEach(function (m) { delete m._o; });
      (p.groups || []).sort(byO).forEach(function (g) { delete g._o; });
      if (touched[p.id]) (p.log || []).sort(function (a, b) { return a.t - b.t; });
      (p.meals || []).sort(function (a, b) { return a - b; }); (p.wakes || []).sort(function (a, b) { return a - b; });
    });
    return { removedPeople: removedPeople };
  }

  // ---------- the Sheet's side ----------
  // store: { rev: n, recs: { key: { k, rev, u, x, d } } }. Merges what a phone sent. The newest change wins.
  // Two check-offs for the same dose (same med, due within 2 minutes) keep the first; a dose really taken
  // replaces a "missed" that a phone filled in at midnight.
  function merge(store, incoming, by) {
    var notes = [], changed = [];
    var put = function (k, u, d) { var r = { k: k, rev: ++store.rev, u: u, by: by, x: !d, d: d || null }; store.recs[k] = r; changed.push(k); return r; };
    var live = function (k) { var r = store.recs[k]; return r && !r.x ? r : null; };
    var logsByMed = {};
    Object.keys(store.recs).forEach(function (k) {
      var r = store.recs[k];
      if (r.x || kindOf(k) !== 'log' || !r.d) return;
      var key = pidOf(k) + '|' + r.d.medId; (logsByMed[key] = logsByMed[key] || []).push(r);
    });
    var near = function (a, b) { return a != null && b != null && Math.abs(a - b) < 2 * MIN; };
    var human = function (d) { return !(d.kind === 'missed' && d.by === 'auto'); };
    var stale = [];
    incoming.forEach(function (rec) {
      var cur = store.recs[rec.k], u = +rec.u || 0;
      if (cur && cur.u > u) { stale.push(rec.k); return; }
      var d = rec.d;
      if (kindOf(rec.k) === 'log' && d && !live(rec.k)) {
        var key = pidOf(rec.k) + '|' + d.medId, same = (logsByMed[key] || []).filter(function (o) { return !o.x && o.k !== rec.k && near(o.d.due, d.due); });
        if (!human(d)) {
          if (same.some(function (o) { return human(o.d); })) { put(rec.k, u, null); return; }
        } else {
          var first = same.filter(function (o) { return human(o.d); })[0];
          if (first) {
            put(rec.k, u, null);
            notes.push({ k: rec.k, pid: pidOf(rec.k), medId: d.medId, by: first.d.by, t: first.d.t, kind: first.d.kind });
            return;
          }
          same.filter(function (o) { return !human(o.d); }).forEach(function (o) { var nr = put(o.k, Math.max(u, o.u), null); o.x = true; return nr; });
        }
        var nr2 = put(rec.k, u, d); (logsByMed[key] = logsByMed[key] || []).push(nr2);
        return;
      }
      put(rec.k, u, d);
    });
    return { changed: changed, notes: notes, stale: stale };
  }
  // The profiles a person may see: their own, and those shared with them.
  function visibleTo(store, viewer) {
    var out = [];
    Object.keys(store.recs).forEach(function (k) {
      var r = store.recs[k];
      if (kindOf(k) !== 'prof' || r.x || !r.d) return;
      if (r.d.owner === viewer || (r.d.shareWith || []).indexOf(viewer) >= 0) out.push(pidOf(k));
    });
    return out;
  }
  // Records newer than `since` that this person may see. A first sync skips removals.
  // `has`: the profiles the phone already holds. One it can now see but does not hold comes in full.
  function pull(store, since, viewer, has) {
    var vis = visibleTo(store, viewer), ok = {}, held = {};
    vis.forEach(function (id) { ok[id] = 1; });
    (has || []).forEach(function (id) { held[id] = 1; });
    var out = [];
    Object.keys(store.recs).forEach(function (k) {
      var r = store.recs[k], kind = kindOf(k), whole = kind !== 'person' && kind !== 'fam' && has && !held[pidOf(k)];
      if ((r.rev <= since && !whole) || ((since === 0 || whole) && r.x)) return;
      if (kind !== 'person' && kind !== 'fam' && !ok[pidOf(k)]) return;
      out.push({ k: k, d: r.x ? null : r.d, u: r.u });
    });
    out.sort(function (a, b) { return ORDER[kindOf(a.k)] - ORDER[kindOf(b.k)]; });
    return { recs: out, vis: vis, rev: store.rev };
  }
  // ---------- one sync round on a phone ----------
  // prepare(): what to send. finish(): take in the reply. Changes made on the phone while the request was out
  // are kept and go out next time; the Sheet's copy of those records is not applied over them.
  function prepare(S, link, now) {
    link.known = link.known || {};
    // A phone joining the family takes the family's copy first and sends nothing of its own that round.
    var sent = link.joining ? [] : diff(S, link.known), snap = fingerprints(S);
    var has = (S.profiles || []).map(function (p) { return p.id; });
    return { sent: sent, snap: snap, body: { a: 'sync', since: link.rev || 0, has: has, recs: sent.map(function (x) { return { k: x.k, d: x.d, u: now }; }) } };
  }
  function finish(S, link, prep, res) {
    var known = link.known;
    prep.sent.forEach(function (x) { if (x.d) known[x.k] = x.h; else delete known[x.k]; });
    var cur = fingerprints(S);
    var recs = (res.recs || []).filter(function (r) { return cur[r.k] === prep.snap[r.k]; });
    var out = apply(S, recs, S.viewer, known);
    // Profiles no longer shared with this phone's person disappear from it.
    var vis = {}; (res.vis || []).forEach(function (id) { vis[id] = 1; });
    var gone = (S.profiles || []).filter(function (p) { return p.owner !== S.viewer && !vis[p.id] && ('prof:' + p.id) in prep.snap; });
    gone.forEach(function (p) {
      S.profiles = S.profiles.filter(function (x) { return x !== p; });
      Object.keys(known).forEach(function (k) { if (k !== 'fam' && kindOf(k) !== 'person' && pidOf(k) === p.id) delete known[k]; });
    });
    if (res.rev != null) link.rev = res.rev;
    link.joining = false;
    return { applied: recs.length, dropped: gone.map(function (p) { return p.id; }), removedPeople: out.removedPeople, notes: res.notes || [] };
  }

  // Rebuild the family from the Sheet's records (the script uses this for emails).
  function family(store) {
    var S = { people: [], profiles: [], emails: {}, phones: {} }, recs = [];
    Object.keys(store.recs).forEach(function (k) { var r = store.recs[k]; if (!r.x && r.d) recs.push({ k: k, d: r.d }); });
    apply(S, recs, '\u0000', {});
    return S;
  }

  var api = { canon: canon, hash: hash, ensureIds: ensureIds, records: records, fingerprints: fingerprints, diff: diff, apply: apply, merge: merge, visibleTo: visibleTo, pull: pull, family: family, prepare: prepare, finish: finish, isShared: isShared, LOCAL: LOCAL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MedSync = api;
})(this);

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
