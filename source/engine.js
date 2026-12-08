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
