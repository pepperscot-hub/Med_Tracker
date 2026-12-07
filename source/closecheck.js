// Tests: missed-dose close-out, course dates, weekdays, dose safety check, daylight saving.
// Run: TZ=America/New_York node closecheck.js
const E = require('./engine.js');
const { HR, MIN } = E;
let fails = 0;
function ok(c, msg) { if (!c) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); }
const day = (y, mo, d) => new Date(y, mo - 1, d).getTime();
const d0 = day(2026, 12, 3);
const at = (h, m, base) => (base || d0) + h * HR + (m || 0) * MIN;
const tf = t => new Date(t).toTimeString().slice(0, 5);
const prof = meds => ({ alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meds, log: [], meals: [], groups: [] });
const recs = (p, t) => E.dayRecords(p, E.dayKey(t)).map(r => r.med.name + ':' + r.result).join(' ');

// 1. A partly taken day: the untaken doses become missed at midnight, so the day cannot look perfect.
{
  const p = prof([
    { id: 'a', name: 'A', freq: { type: 'fixed', times: ['09:00', '21:00'] } },
    { id: 'b', name: 'B', freq: { type: 'daily', count: 1 } },
    { id: 'c', name: 'C', freq: { type: 'daily', count: 1 }, afterMealMin: 15 },
    { id: 'j', name: 'J', freq: { type: 'any', count: 1, beforeEating: true } },
    { id: 'h', name: 'H', freq: { type: 'before', meals: ['12:00'], min: 30 } }]);
  E.closeOut(p, at(8));
  const a9 = E.plan(p, at(9)).items.find(i => i.medId === 'a');
  E.logItem(p, a9, 'taken', at(9, 5), 'kid');
  const n = E.closeOut(p, at(24 + 8));
  ok(n === 5, 'next morning: 5 untaken doses marked missed (got ' + n + ')');
  const r = recs(p, at(12));
  ok(/A:ontime/.test(r) && (r.match(/missed/g) || []).length === 5, 'yesterday reads: ' + r);
  ok(E.closeOut(p, at(24 + 9)) === 0, 'running it again changes nothing');
  ok(E.plan(p, at(24 + 9)).items.some(i => i.medId === 'b'), 'today still has its own B dose');
}
// 1b. Twice a day, 8 h apart, never taken: both doses count as missed
{
  const p = prof([{ id: 'c', name: 'C2', freq: { type: 'daily', count: 2, minGapH: 8 }, afterMealMin: 15 },
    { id: 'g1', name: 'G1', freq: { type: 'daily', count: 1 } }, { id: 'g2', name: 'G2', freq: { type: 'daily', count: 1 } }]);
  p.groups = [{ id: 'n', name: 'Night', members: ['g1', 'g2'], freq: { type: 'daily', count: 2, minGapH: 6 } }];
  E.closeOut(p, at(8));
  E.closeOut(p, at(24 + 8));
  const r = E.dayRecords(p, E.dayKey(at(12)));
  ok(r.filter(x => x.medId === 'c').length === 2 && r.filter(x => x.medId === 'g1').length === 2 && r.length === 6, 'both C2 doses and both group doses (2 pills each) are missed: ' + r.length + ' records');
}
// 2. Every-few-hours: a dose stays takeable until a full interval overdue, then is missed and the next counts from it.
{
  const p = prof([{ id: 'x', name: 'Pain X', freq: { type: 'every', hours: 6 } }]);
  E.logItem(p, { med: E.buildUnits(p)[0], due: at(21) }, 'taken', at(21), 'p1');
  E.closeOut(p, at(21));
  let it = E.plan(p, at(24 + 2)).items.find(i => i.medId === 'x');
  ok(tf(it.due) === '03:00' && it.quiet, 'overnight 3:00 dose waits quietly');
  ok(E.closeOut(p, at(24 + 8, 30)) === 0, 'at 8:30 AM it can still be taken (not yet 6 h overdue)');
  ok(E.closeOut(p, at(24 + 9, 1)) === 1, 'at 9:01 AM the 3:00 dose is marked missed');
  it = E.plan(p, at(24 + 9, 1)).items.find(i => i.medId === 'x');
  ok(tf(it.due) === '09:00', 'next dose counts from the missed one: 9:00');
}
// 3. Course dates: a course that starts later, and one that has ended.
{
  const p = prof([
    { id: 'n', name: 'New', freq: { type: 'daily', count: 1 }, from: '2026-12-05' },
    { id: 'o', name: 'Old', freq: { type: 'fixed', times: ['10:00'] }, until: '2026-12-02' },
    { id: 'e', name: 'Every', freq: { type: 'every', hours: 6, start: '09:00' }, from: '2026-12-04', until: '2026-12-04' }]);
  E.closeOut(p, at(8));
  ok(!E.plan(p, at(8)).items.some(i => i.medId === 'n' || i.medId === 'o'), 'Dec 3: New not started, Old finished');
  ok(!E.plan(p, at(8)).items.some(i => i.medId === 'e'), 'Every-6-h course not shown before its first day');
  const e4 = E.plan(p, at(24 + 8)).items.filter(i => i.medId === 'e');
  ok(e4.length && E.dayKey(e4[0].due) === '2026-12-04' && tf(e4[0].due) === '09:00', 'Every-6-h course first dose is Dec 4 at 9:00');
  ok(E.plan(p, at(48 + 8)).items.some(i => i.medId === 'n'), 'Dec 5: New starts');
  const after = E.plan(p, at(24 + 21, 30)).items.filter(i => i.medId === 'e');
  ok(after.every(i => E.dayKey(i.due) === '2026-12-04'), 'Every course stops after its last day');
}
// 3b. A keep-apart push past midnight does not put a dose after the course's last day
{
  const p = prof([
    { id: 'x', name: 'Pain X', freq: { type: 'every', hours: 6, start: '09:00' }, until: '2026-12-03' },
    { id: 'd', name: 'D', freq: { type: 'fixed', times: ['22:30'] }, apart: { hours: 2, from: 'all' }, strict: true }]);
  [9, 15].forEach(h => p.log.push({ medId: 'x', kind: 'taken', t: at(h), due: at(h), by: 'p1' }));
  p.log.push({ medId: 'd', kind: 'taken', t: at(22, 30), due: at(22, 30), by: 'p1' });
  const later = E.plan(p, at(22, 31), { horizon: at(48) }).items.filter(i => i.medId === 'x');
  ok(later.every(i => E.dayKey(i.due) <= '2026-12-03'), 'Pain X pushed past midnight is dropped, not given on Dec 4: ' + later.map(i => tf(i.due)));
}
// 4. Weekdays: Mon/Wed/Fri only
{
  const p = prof([{ id: 'w', name: 'MWF', freq: { type: 'fixed', times: ['10:00'] }, days: [1, 3, 5] }]);
  const has = t => E.plan(p, t).items.some(i => i.medId === 'w' && E.dayKey(i.due) === E.dayKey(t));
  ok(!has(at(8)) && has(at(24 + 8)) && !has(at(48 + 8)), 'Thu no, Fri yes, Sat no');
  E.closeOut(p, at(8)); E.closeOut(p, at(72 + 8));
  ok(recs(p, at(24 + 12)) === 'MWF:missed' && recs(p, at(48 + 12)) === '', 'untaken Friday is missed; Saturday has nothing to miss');
}
// 5. Safety check: too soon, and too many in 24 hours
{
  const p = prof([{ id: 'x', name: 'Pain X', freq: { type: 'every', hours: 6 }, maxPerDay: 2 }]);
  const u = E.buildUnits(p)[0];
  E.logItem(p, { med: u, due: at(8) }, 'taken', at(8), 'p1');
  let c = E.doseCheck(p, { med: u }, at(10));
  ok(c.length === 1 && c[0].kind === 'soon' && tf(c[0].okAt) === '14:00', 'second dose at 10:00 is too soon (OK at 14:00)');
  ok(E.doseCheck(p, { med: u }, at(13, 50)).length === 0, '13:50 is within 15 min of 6 h: allowed');
  E.logItem(p, { med: u, due: at(14) }, 'taken', at(14), 'p1');
  c = E.doseCheck(p, { med: u }, at(20, 30));
  ok(c.length === 1 && c[0].kind === 'max', 'third dose within 24 h: over the limit of 2');
  ok(E.doseCheck(p, { med: u }, at(32, 5)).length === 0, 'next day after 8:05 the 24 h window has room again');
}
// 6. Daylight saving, fall back (Nov 7 2027, a 25-hour day)
{
  const f0 = day(2027, 11, 7);
  const p = prof([
    { id: 'f', name: 'Fixed 9', freq: { type: 'fixed', times: ['09:00'] } },
    { id: 'x', name: 'Every 6', freq: { type: 'every', hours: 6 }, maxPerDay: 2 }]);
  E.logItem(p, { med: E.buildUnits(p)[1], due: f0 - 3 * HR }, 'taken', f0 - 3 * HR, 'p1'); // 9 PM Nov 6
  const items = E.plan(p, f0 + 1 * HR).items;
  const x = items.find(i => i.medId === 'x');
  ok(x.due - (f0 - 3 * HR) === 6 * HR, 'every 6 h is 6 real hours across the change (' + tf(x.due) + ')');
  const nov8 = E.nextDay(f0);
  ok(nov8 - f0 === 25 * HR, 'Nov 7 is a 25-hour day');
  const tomorrow = E.plan(p, at(8, 0, nov8)).items.find(i => i.medId === 'f');
  ok(tomorrow && E.dayKey(tomorrow.due) === '2027-11-08' && tf(tomorrow.due) === '09:00', 'Fixed 9 on Nov 8 is at 9:00 local');
  p.log.push({ medId: 'x', kind: 'taken', t: at(10, 0, f0), due: at(10, 0, f0), by: 'p1' });
  p.log.push({ medId: 'x', kind: 'taken', t: at(16, 0, f0), due: at(16, 0, f0), by: 'p1' });
  const pushed = E.plan(p, at(17, 0, f0), { horizon: at(17, 0, f0) + 48 * HR }).items.find(i => i.medId === 'x');
  ok(E.dayKey(pushed.due) === '2027-11-08' && tf(pushed.due) === '09:00', 'max per day reached: next dose moves to Nov 8 9:00, not back to Nov 7');
  E.closeOut(p, at(8, 0, f0));
  E.closeOut(p, at(8, 0, f0 + 26 * HR));
  ok(p.closed === '2027-11-07', 'close-out steps over the 25-hour day');
}
// 7. Daylight saving, spring forward (Mar 14 2027, a 23-hour day)
{
  const s0 = day(2027, 3, 14);
  const p = prof([{ id: 'f', name: 'Fixed 9', freq: { type: 'fixed', times: ['09:00', '21:00'] } }]);
  const it = E.plan(p, at(8, 0, s0)).items.filter(i => i.medId === 'f');
  ok(it.length === 2 && tf(it[0].due) === '09:00' && tf(it[1].due) === '21:00', 'set times stay 9:00 and 21:00 local');
  E.closeOut(p, at(8, 0, s0)); E.closeOut(p, at(8, 0, s0 + 24 * HR));
  ok(E.dayRecords(p, E.dayKey(at(12, 0, s0))).filter(r => r.result === 'missed').length === 2, 'both untaken doses on the short day are missed');
}
console.log(fails ? fails + ' FAILED' : 'ALL PASS (close-out, dates, weekdays, safety, DST)');
