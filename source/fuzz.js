// Fuzz test: random families, random med setups, random behavior for many days.
// Checks rules that must always hold. Run: TZ=America/New_York node fuzz.js [profiles] [days]
const E = require('./engine.js');
const { HR, MIN, DAY } = E;
const NP = +process.argv[2] || 300, ND = +process.argv[3] || 10;
let seed = +process.env.SEED || 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = a => a[Math.floor(rnd() * a.length)];
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const viol = {}; const bump = (k, ex) => { viol[k] = viol[k] || { n: 0, ex }; viol[k].n++; };
let plans = 0, slow = 0, totalMs = 0;

function randMed(i) {
  const type = pick(['every', 'daily', 'fixed', 'before', 'any', 'daily', 'fixed']);
  const m = { id: 'm' + i, name: 'M' + i, qty: 1 + Math.floor(rnd() * 2), strict: rnd() < 0.4, canSkip: rnd() < 0.7 };
  if (type === 'every') m.freq = { type, hours: pick([4, 6, 8, 12]), start: rnd() < 0.3 ? hhmm(540 + Math.floor(rnd() * 8) * 60) : undefined };
  if (type === 'daily') m.freq = { type, count: 1 + Math.floor(rnd() * 3), minGapH: pick([0, 4, 6, 8]) };
  if (type === 'fixed') m.freq = { type, times: Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => hhmm(Math.floor(rnd() * 96) * 15)) };
  if (type === 'before') m.freq = { type, meals: Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => hhmm(420 + Math.floor(rnd() * 56) * 15)), min: pick([15, 30, 60]) };
  if (type === 'any') { m.freq = { type, count: 1 + Math.floor(rnd() * 2), minGapH: pick([0, 4]), beforeEating: rnd() < 0.5 }; m.strict = false; }
  if (type === 'daily' && rnd() < 0.3) m.afterMealMin = pick([15, 30]);
  if (type === 'every' && rnd() < 0.5) m.maxPerDay = pick([2, 3, 4]);
  if (rnd() < 0.25) m.days = [0, 1, 2, 3, 4, 5, 6].filter(() => rnd() < 0.6);
  return m;
}
const d0 = process.env.START ? new Date(process.env.START + 'T00:00:00').getTime() : new Date(2026, 10, 20).getTime(); // START=YYYY-MM-DD to cross a DST change
for (let k = 0; k < NP; k++) {
  const n = 1 + Math.floor(rnd() * 6);
  const meds = Array.from({ length: n }, (_, i) => randMed(i));
  meds.forEach((m, i) => { if (rnd() < 0.3 && n > 1) { const o = meds.filter(x => x !== m); m.apart = { hours: pick([1, 2, 3]), from: rnd() < 0.4 ? 'all' : [pick(o).id] }; } });
  if (rnd() < 0.2) meds[0].from = E.dayKey(d0 + 2 * DAY + 12 * HR);
  if (rnd() < 0.2) meds[n - 1].until = E.dayKey(d0 + 4 * DAY + 12 * HR);
  const p = { alarmStart: '09:00', alarmEnd: pick(['24:00', '22:00']), graceMin: pick([15, 30, 60]), meds, log: [], meals: [], groups: [] };
  const free = meds.filter(m => !m.apart && m.freq.type !== 'any');
  if (free.length >= 2 && rnd() < 0.3) p.groups.push({ id: 'g', name: 'G', members: [free[0].id, free[1].id], freq: pick([{ type: 'fixed', times: ['20:00'] }, { type: 'daily', count: 1 }]) });
  let T = d0 + 7 * HR;
  E.closeOut(p, T);
  const end = d0 + ND * DAY;
  const meals = []; for (let d = d0; d < end; d = E.nextDay(d)) [8, 12.5, 18].forEach(h => meals.push(d + h * HR + Math.round((rnd() - 0.5) * 90) * MIN));
  // Some families start the day when they're up: a wake-up tap most mornings (5:30 to 10:30), none on some.
  const wakes = [];
  if (rnd() < 0.35) {
    p.wakeMode = true; p.wakeBy = pick(['10:00', '11:00']); p.wakes = [];
    for (let d = d0; d < end; d = E.nextDay(d)) if (rnd() < 0.85) wakes.push(d + 5.5 * HR + Math.floor(rnd() * 300) * MIN);
  }
  for (let step = 0; step < 4000 && T < end; step++) {
    while (meals.length && meals[0] <= T) p.meals.push(meals.shift());
    while (wakes.length && wakes[0] <= T) p.wakes.push(wakes.shift());
    const t0 = Date.now(); const r = E.plan(p, T); const ms = Date.now() - t0; plans++; totalMs += ms; if (ms > 50) slow++;
    // invariants on the plan
    r.items.forEach(it => {
      if (!isFinite(it.due)) bump('due is not a number', it.med.name);
      if (it.status === 'any' && (it.alarm || it.alertFamily)) bump('any-time item has an alarm or alert', it.med.name);
      if (it.alarm && it.quiet) bump('alarm set inside quiet hours', it.med.name);
      if (it.status === 'late' && it.lateMin * MIN <= E.graceOf(p) && !it.first) bump('late inside the on-time window', it.med.name);
    });
    for (let i = 1; i < r.items.length; i++) if (r.items[i].eff < r.items[i - 1].eff) bump('items out of order', '');
    // behavior: usually take what is due (never early), sometimes skip, sometimes forget
    const due = r.items.filter(i => (i.status === 'due' || i.status === 'late') || (i.status === 'any' && !i.waitFor && !i.noRoom && i.due <= T + MIN));
    const x = rnd();
    if (due.length && x < 0.75 && !(E.isQuiet(T, p) && rnd() < 0.7)) {
      const it = due[0]; if (!it.first && E.doseCheck(p, it, T).length) { bump('doseCheck flags a dose the plan says is due', it.med.name + ' ' + JSON.stringify(E.doseCheck(p, it, T)[0]));
        if (process.env.DEBUG && !global.shown1) { global.shown1 = 1; const f = d => new Date(d).toString().slice(4, 21);
          console.log('DEBUG item', it.med.name, JSON.stringify(it.med.freq), 'maxPerDay', it.med.maxPerDay, 'apart', JSON.stringify(it.med.apart), 'status', it.status, 'first', it.first, 'due', f(it.due), 'now', f(T), 'why', it.why);
          p.log.filter(e => e.medId === it.med.id).slice(-6).forEach(e => console.log('   log', e.kind, 't', f(e.t), 'due', f(e.due), e.by)); } }
      E.logItem(p, it, 'taken', T, 'fz');
    } else if (due.length && x < 0.8) E.logItem(p, due[0], 'skipped', T, 'fz');
    const nextDue = r.items.filter(i => i.status !== 'meal' && i.status !== 'wait' && i.status !== 'any' && i.due > T).map(i => i.due)[0];
    T = Math.min(nextDue || Infinity, meals[0] || Infinity, wakes[0] || Infinity, T + (5 + Math.floor(rnd() * 90)) * MIN);
    if (step % 40 === 7) {
      const snap = JSON.stringify(p), cu = E.catchUp(p, T, due[0] && due[0].medId);
      if (JSON.stringify(p) !== snap) bump('catchUp changed the real profile', '');
      cu.items.forEach((x, i) => { if (x.t > T || (i && x.t < cu.items[i - 1].t)) bump('catchUp times out of order or in the future', x.med.name); });
    }
    const before = p.log.length;
    E.closeOut(p, T);
    if (E.closeOut(p, T) !== 0) bump('closeOut is not idempotent', '');
    p.log.slice(before).forEach(e => { if (e.kind !== 'missed') bump('closeOut logged something other than missed', e.kind); });
  }
  // after the run: every closed day has at least the doses it should have had
  for (let d = d0; E.dayKey(d) < p.closed; d = E.nextDay(d)) {
    const key = E.dayKey(d);
    E.buildUnits(p, key).forEach(u => {
      const f = u.freq || {}; if (f.type === 'every' || !E.onWeekday(u, key)) return;
      const want = f.type === 'fixed' ? f.times.length : f.type === 'before' ? f.meals.length : (f.count || 1);
      const ids = u.group ? u.members : [u.id];
      const got = p.log.filter(e => e.medId === ids[0] && (u.group ? e.gid === 'g' : !e.gid) && E.dayKey(e.due != null ? e.due : e.t) === key).length;
      if (got < want) bump('closed day is missing doses', `${u.name} ${key} ${got}/${want} ${f.type}`);
      if (got > want) bump('closed day has extra doses', `${u.name} ${key} ${got}/${want} ${f.type}`);
    });
  }
  // wake-up days: a daily med is never taken before that day's first wake-up or meal tap (or the latest start time)
  if (p.wakeMode) p.log.filter(e => e.kind === 'taken').forEach(e => {
    const u = E.buildUnits(p).find(x => x.id === e.medId || (x.group && x.id === 'g:' + e.gid));
    if (!u || u.freq.type !== 'daily') return;
    const d = E.dayStart(e.t), taps = p.wakes.concat(p.meals).filter(t => t >= d && t < E.nextDay(d));
    const start = taps.length ? Math.min.apply(null, taps) : E.clock(d, p.wakeBy);
    if (e.t < Math.min(start, E.clock(d, p.wakeBy)) - MIN) { bump('daily med taken before the person was up', `${u.name} at ${new Date(e.t).toTimeString().slice(0, 5)}`);
      if (process.env.DEBUG && !global.shown3) { global.shown3 = 1; const f = t => new Date(t).toString().slice(4, 21);
        console.log('DEBUG3', u.name, JSON.stringify(u.freq), 'after', u.afterMealMin, 'apart', JSON.stringify(u.apart), 'entry t', f(e.t), 'due', f(e.due), 'by', e.by);
        p.log.filter(x => x.medId === e.medId && Math.abs(x.t - e.t) < 30 * HR).forEach(x => console.log('   ', x.kind, f(x.t), 'due', f(x.due))); } }
  });
  // safety: doses taken only when due never break the minimum interval of an every-few-hours med
  E.buildUnits(p).filter(u => u.freq.type === 'every').forEach(u => {
    const ts = p.log.filter(e => e.medId === (u.group ? u.members[0] : u.id) && e.kind === 'taken').map(e => e.t).sort((a, b) => a - b);
    for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] < u.freq.hours * HR - MIN) bump('every-few-hours doses closer than the interval', `${u.name} ${(ts[i] - ts[i - 1]) / HR} h < ${u.freq.hours} h`);
    if (u.maxPerDay) for (let i = 0; i < ts.length; i++) { const c = ts.filter(t => t > ts[i] - DAY && t <= ts[i]).length; if (c > u.maxPerDay) bump('more doses in 24 h than the limit', u.name); }
  });
  // keep-apart, med by med: a strict rule owner's doses are never within its gap of the named meds' doses
  p.meds.forEach(a => {
    if (!a.apart || !a.strict) return;
    const inGroupWith = id => p.groups.some(g => g.members.indexOf(a.id) >= 0 && g.members.indexOf(id) >= 0);
    const tA = p.log.filter(e => e.medId === a.id && e.kind === 'taken').map(e => e.t);
    p.meds.forEach(b => {
      if (b.id === a.id || inGroupWith(b.id) || !(a.apart.from === 'all' || a.apart.from.indexOf(b.id) >= 0)) return;
      const tB = p.log.filter(e => e.medId === b.id && e.kind === 'taken').map(e => e.t);
      tA.forEach(x => tB.forEach(y => { if (Math.abs(x - y) < a.apart.hours * HR - MIN) bump('strict keep-apart broken', `${a.name}(${a.freq.type}) vs ${b.name}(${b.freq.type}) ${(Math.abs(x - y) / HR).toFixed(2)} h < ${a.apart.hours} h`); }));
    });
  });
}
console.log(`${NP} families x ${ND} days, ${plans} plans, avg ${(totalMs / plans).toFixed(2)} ms, ${slow} over 50 ms`);
const keys = Object.keys(viol);
keys.forEach(k => console.log(`VIOLATION ${k}: ${viol[k].n} (e.g. ${viol[k].ex})`));
console.log(keys.length ? 'FUZZ FOUND PROBLEMS' : 'FUZZ ALL CLEAR');
