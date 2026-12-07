// Tests for the look-ahead schedule used by the schedule email. Run: TZ=America/New_York node projcheck.js
const E = require('./engine.js');
const { HR, MIN, DAY } = E;
let fails = 0;
function ok(c, msg) { if (!c) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); }
const d0 = new Date(2026, 11, 6).getTime();
const at = (h, m, base) => (base || d0) + h * HR + (m || 0) * MIN;
const tf = t => new Date(t).toTimeString().slice(0, 5);
const kid = () => ({ alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [], log: [],
  groups: [{ id: 'night', name: 'Night time pills', members: ['f', 'g2'], freq: { type: 'fixed', times: ['20:30'] } }],
  meds: [
    { id: 'c', name: 'Med C', freq: { type: 'daily', count: 2, minGapH: 8 }, afterMealMin: 15, strict: true },
    { id: 'd', name: 'Med D', freq: { type: 'daily', count: 1 }, apart: { hours: 2, from: 'all' }, strict: true },
    { id: 'e', name: 'Med E', freq: { type: 'fixed', times: ['09:00'] } },
    { id: 'f', name: 'Med F', freq: { type: 'fixed', times: ['20:30'] }, strict: true },
    { id: 'g2', name: 'Med G', freq: { type: 'daily', count: 1 } },
    { id: 'j', name: 'Med J', freq: { type: 'any', count: 1, beforeEating: true } },
    { id: 'w', name: 'MWF', freq: { type: 'fixed', times: ['10:00'] }, days: [1, 3, 5] },
    { id: 'h', name: 'Med H', freq: { type: 'before', meals: ['12:00'], min: 30 }, from: '2026-12-08' },
    { id: 'a', name: 'Pain A', freq: { type: 'every', hours: 6, start: '09:00' }, maxPerDay: 4, until: '2026-12-08' }] });
const days = (r, key) => r.doses.filter(x => E.dayKey(x.t) === key);

// 1. Does not touch the real profile
{
  const p = kid(), before = JSON.stringify(p);
  E.project(p, at(8, 50), E.nextDay(d0 + 6 * DAY));
  ok(JSON.stringify(p) === before, 'the real profile is unchanged');
}
// 2. Week ahead: every day has its set-time doses, weekday meds only on their days, course dates kept
{
  const p = kid(), r = E.project(p, at(8, 50), E.nextDay(d0 + 6 * DAY));
  const keys = [0, 1, 2, 3, 4, 5, 6].map(k => E.dayKey(d0 + k * DAY + 12 * HR));
  ok(keys.every(k => days(r, k).filter(x => x.medId === 'e').length === 1), 'Med E every day for 7 days');
  ok(keys.every(k => days(r, k).filter(x => x.medId === 'g:night').length === 1), 'Night time pills every day');
  const mwf = keys.filter(k => days(r, k).some(x => x.medId === 'w')).map(k => new Date(E.keyStart(k)).getDay());
  ok(JSON.stringify(mwf) === '[1,3,5]', 'MWF only Mon, Wed, Fri: ' + mwf);
  ok(!days(r, keys[0]).some(x => x.medId === 'h') && !days(r, keys[1]).some(x => x.medId === 'h') && days(r, keys[2]).some(x => x.medId === 'h' && tf(x.t) === '11:30'), 'Med H starts Dec 8 at 11:30');
  ok(r.doses.filter(x => x.medId === 'a').every(x => E.dayKey(x.t) <= '2026-12-08'), 'Pain A stops after its last day');
  ok(keys.every(k => r.any[k] && r.any[k].j && r.any[k].j.beforeEating), 'Med J listed once a day as before eating');
}
// 3. Order and spacing hold in the projection
{
  const p = kid(), r = E.project(p, at(8, 50), E.nextDay(d0 + 6 * DAY));
  ok(r.doses.every((x, i) => i === 0 || x.t >= r.doses[i - 1].t), 'doses in time order');
  const a = r.doses.filter(x => x.medId === 'a').map(x => x.t);
  ok(a.every((t, i) => i === 0 || t - a[i - 1] >= 6 * HR), 'Pain A at least 6 h apart');
  const d = r.doses.filter(x => x.medId === 'd');
  ok(d.every(x => r.doses.every(y => y === x || Math.abs(y.t - x.t) >= 2 * HR)), 'Med D 2 h clear of everything');
  ok(r.doses.filter(x => x.medId === 'c').every(x => x.approx) && r.doses.filter(x => x.medId === 'e').every(x => !x.approx), 'after-meal doses are "about", set times are exact');
}
// 4. Usual meal times come from recent taps
{
  const p = kid();
  for (let k = 1; k <= 5; k++) p.meals.push(at(7, 40, d0 - k * DAY), at(12, 10, d0 - k * DAY), at(17, 30, d0 - k * DAY));
  ok(JSON.stringify(E.usualMeals(p, at(8))) === JSON.stringify([460, 730, 1050]), 'usual meals 7:40, 12:10, 5:30 PM');
  const r = E.project(p, at(6), E.nextDay(d0));
  const c = r.doses.filter(x => x.medId === 'c').map(x => tf(x.t));
  ok(c[0] === '09:00' && c.length === 2, 'Med C after usual meals today: ' + c);
}
// 5. A dose still waiting on a meal at the end of the day is reported, not lost
{
  const p = kid();
  const r = E.project(p, at(19, 30), E.nextDay(d0));
  const w = (r.waiting[E.dayKey(d0)] || []).map(x => x.unit.name);
  ok(w.indexOf('Med C') >= 0, 'Med C still waiting for a meal tonight is listed: ' + w);
}
// 6. Quiet overnight doses are marked
{
  const p = kid(); p.log.push({ medId: 'a', kind: 'taken', t: at(21), due: at(21), by: 'p1' });
  const r = E.project(p, at(21, 5), E.nextDay(d0 + DAY));
  const q = r.doses.find(x => x.medId === 'a');
  ok(q && tf(q.t) === '03:00' && q.quiet, 'overnight 3:00 dose marked quiet');
}
// 7. Speed: a week for a busy profile
{
  const p = kid(), t0 = Date.now();
  for (let i = 0; i < 20; i++) E.project(p, at(8, 50), E.nextDay(d0 + 6 * DAY));
  const ms = (Date.now() - t0) / 20;
  ok(ms < 100, `a week ahead takes ${ms.toFixed(1)} ms`);
}
console.log(fails ? fails + ' FAILED' : 'ALL PASS (schedule look-ahead)');
