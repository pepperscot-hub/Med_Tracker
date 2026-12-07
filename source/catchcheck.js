// Tests for Catch up. Run: TZ=America/New_York node catchcheck.js
const E = require('./engine.js');
const { HR, MIN } = E;
let fails = 0;
function ok(c, msg) { if (!c) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); }
const d0 = new Date(2026, 11, 6).getTime();
const at = (h, m) => d0 + h * HR + (m || 0) * MIN;
const tf = t => new Date(t).toTimeString().slice(0, 5);
const kid = () => ({ alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [], log: [], closed: '2026-12-05',
  groups: [{ id: 'night', name: 'Night time pills', members: ['f', 'g2'], freq: { type: 'fixed', times: ['20:30'] } }],
  meds: [
    { id: 'c', name: 'Med C', freq: { type: 'daily', count: 2, minGapH: 8 }, afterMealMin: 15, strict: true },
    { id: 'd', name: 'Med D', freq: { type: 'daily', count: 1 }, apart: { hours: 2, from: 'all' }, strict: true },
    { id: 'e', name: 'Med E', freq: { type: 'fixed', times: ['09:00'] } },
    { id: 'f', name: 'Med F', freq: { type: 'fixed', times: ['20:30'] }, strict: true },
    { id: 'g2', name: 'Med G', freq: { type: 'daily', count: 1 } },
    { id: 'h', name: 'Med H', freq: { type: 'fixed', times: ['14:00'] } },
    { id: 'j', name: 'Med J', freq: { type: 'any', count: 1, beforeEating: true } }] });

// The scenario: morning meds and Med D all taken, nothing logged. It's 2:00 PM and Med H is due now.
{
  const p = kid(), before = JSON.stringify(p);
  const plan0 = E.plan(p, at(14)).items;
  const h0 = plan0.find(i => i.medId === 'h');
  const d0p = plan0.find(i => i.medId === 'd');
  ok(d0p.due > at(15) && plan0.find(i => i.medId === 'e').status === 'late', 'without catch up: Med E shows late and Med D is pushed to ' + tf(d0p.due));
  const r = E.catchUp(p, at(14), 'h');
  ok(JSON.stringify(p) === before, 'catch up does not change the real profile');
  const names = r.items.map(x => x.med.name + ' ' + tf(x.t)).join(', ');
  ok(r.items.map(x => x.medId).sort().join() === 'c,d,e', 'suggests Med C, Med D and Med E: ' + names);
  ok(!r.items.some(x => x.medId === 'h' || x.medId === 'j' || x.medId === 'g:night'), 'leaves out Med H, the any-time pill and tonight\'s pills');
  const c = r.items.find(x => x.medId === 'c'), d = r.items.find(x => x.medId === 'd'), e = r.items.find(x => x.medId === 'e');
  ok(tf(c.t) === '09:00' && c.meal, 'Med C after the assumed 8:00 breakfast, not before 9:00 (day start): ' + tf(c.t));
  ok(Math.abs(d.t - c.t) >= 2 * HR && Math.abs(d.t - e.t) >= 2 * HR, 'Med D times keep its 2 h rule: ' + tf(d.t));
  // apply the catch up for real, then Med H is due now
  r.items.forEach(x => E.logItem(p, { med: E.buildUnits(p).find(u => u.id === x.medId), due: x.due }, 'taken', x.t, 'kid'));
  const h1 = E.plan(p, at(14)).items.find(i => i.medId === 'h');
  ok(h1 && tf(h1.due) === '14:00' && (h1.status === 'due'), 'after catching up, Med H is due now: ' + tf(h1.due) + ' ' + h1.status);
  ok(E.doseCheck(p, h1, at(14)).length === 0, 'and the safety check has nothing to say');
}
// A real "I just ate" tap is used instead of the usual meal time
{
  const p = kid(); p.meals.push(at(10, 10));
  const r = E.catchUp(p, at(14), 'h');
  const c = r.items.find(x => x.medId === 'c');
  ok(c && tf(c.t) === '10:25' && r.assumedMeals.map(tf).join() === '12:30', 'Med C 15 min after the real 10:10 meal');
}
// Already logged doses are not suggested again
{
  const p = kid();
  const e = E.plan(p, at(9)).items.find(i => i.medId === 'e');
  E.logItem(p, e, 'taken', at(9, 5), 'kid');
  const r = E.catchUp(p, at(14), 'h');
  ok(!r.items.some(x => x.medId === 'e'), 'Med E already logged is not suggested');
}
// Early morning: nothing owed yet
{
  const r = E.catchUp(kid(), at(8, 30));
  ok(r.items.length === 0, 'at 8:30 AM there is nothing to catch up');
}
// Every-few-hours: overdue doses are suggested on their schedule, a course not started yet is not
{
  const p = { alarmStart: '09:00', alarmEnd: '24:00', meals: [], log: [], groups: [], closed: '2026-12-05', meds: [
    { id: 'a', name: 'Pain A', freq: { type: 'every', hours: 6 } },
    { id: 'b', name: 'Pain B', freq: { type: 'every', hours: 6 } }] };
  p.log.push({ medId: 'a', kind: 'taken', t: at(9), due: at(9), by: 'p1' });
  const r = E.catchUp(p, at(16));
  ok(r.items.length === 1 && r.items[0].medId === 'a' && tf(r.items[0].t) === '15:00', 'Pain A 3:00 PM suggested; Pain B never started is not');
}
// Keep-apart in the safety check: Med H at 2:00 PM, 1 h 35 min after Med D (strict, 2 h from everything)
{
  const p = kid(); p.meals.push(at(10, 10));
  const r = E.catchUp(p, at(14), 'h');
  r.items.forEach(x => E.logItem(p, { med: E.buildUnits(p).find(u => u.id === x.medId), due: x.due }, 'taken', x.t, 'kid'));
  const h = E.plan(p, at(14)).items.find(i => i.medId === 'h');
  const c = E.doseCheck(p, h, at(14));
  ok(c.length === 1 && c[0].kind === 'apart' && c[0].other === 'Med D' && c[0].owner === 'Med D', 'Med H now is flagged: too close to Med D at 12:25');
  ok(E.doseCheck(p, h, at(14, 25)).length === 0, 'at 2:25 PM it is fine');
  const flex = kid(); flex.meds.find(m => m.id === 'd').strict = false;
  E.logItem(flex, { med: E.buildUnits(flex).find(u => u.id === 'd'), due: at(12, 25) }, 'taken', at(12, 25), 'kid');
  ok(E.doseCheck(flex, { med: E.buildUnits(flex).find(u => u.id === 'h') }, at(14)).length === 0, 'a flexible rule does not hold other meds back');
}
console.log(fails ? fails + ' FAILED' : 'ALL PASS (catch up)');
