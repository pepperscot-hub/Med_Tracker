// Tests for "Before meals" and "Any time" medicines. Run: TZ=America/New_York node newtypes.js
const E = require('./engine.js');
const { HR, MIN } = E;
let fails = 0;
function ok(c, msg) { if (!c) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); }
const d0 = new Date(2026, 11, 3).getTime();
const at = (h, m) => d0 + h * HR + (m || 0) * MIN;
const tf = t => new Date(t).toTimeString().slice(0, 5);
const prof = meds => ({ alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meds, log: [], meals: [], groups: [] });
const today = (p, t) => E.plan(p, t).items.filter(i => E.dayKey(i.due) === E.dayKey(t));

// 1. Before meals: dose 30 min ahead of each meal time
{
  const p = prof([{ id: 'h', name: 'Med H', freq: { type: 'before', meals: ['12:00', '18:00'], min: 30 }, strict: true, canSkip: true }]);
  let it = today(p, at(10)).filter(i => i.medId === 'h');
  ok(it.length === 2 && tf(it[0].due) === '11:30' && tf(it[1].due) === '17:30', 'before meals: 11:30 and 17:30 for 12:00 and 18:00 meals');
  ok(it[0].beforeMin === 30 && tf(it[0].mealAt) === '12:00' && it[0].alarm, 'before meals: item knows meal time and rings');
  E.logItem(p, it[0], 'taken', at(11, 35), 'test');
  it = today(p, at(11, 40)).filter(i => i.medId === 'h');
  ok(it.length === 1 && tf(it[0].due) === '17:30', 'before meals: after taking the lunch dose, dinner dose is next');
}
// 2. Before an 8:00 breakfast lands at 7:30, inside quiet hours: on screen only
{
  const p = prof([{ id: 'h', name: 'Med H', freq: { type: 'before', meals: ['08:00'], min: 30 }, strict: true }]);
  const it = E.plan(p, at(6)).items.find(i => i.medId === 'h');
  ok(tf(it.due) === '07:30' && it.quiet && !it.alarm, 'before meals: 7:30 dose is quiet, no alarm');
}
// 3. Any time: available now, no alarm, gone once taken
{
  const p = prof([{ id: 'j', name: 'Med J', freq: { type: 'any', count: 1 }, canSkip: true }]);
  let it = today(p, at(10)).filter(i => i.medId === 'j');
  ok(it.length === 1 && it[0].status === 'any' && tf(it[0].due) === '10:00' && !it[0].alarm, 'any time: OK now, no alarm');
  E.logItem(p, it[0], 'taken', at(10, 2), 'test');
  ok(!today(p, at(10, 5)).some(i => i.medId === 'j'), 'any time: done for today once taken');
  ok(E.dayRecords(p, E.dayKey(at(10))).every(r => r.result === 'ontime'), 'any time: logged as on time');
  const next = E.plan(p, at(24 + 10)).items.filter(i => i.medId === 'j');
  ok(next.length === 1 && next[0].status === 'any', 'any time: back the next day');
}
// 4. Any time yields to a strict med's keep-apart rule and never moves it
{
  const p = prof([
    { id: 'd', name: 'Med D', freq: { type: 'fixed', times: ['11:00'] }, apart: { hours: 2, from: 'all' }, strict: true },
    { id: 'j', name: 'Med J', freq: { type: 'any', count: 1 }, canSkip: true }]);
  let items = today(p, at(10));
  const d = items.find(i => i.medId === 'd'), j = items.find(i => i.medId === 'j');
  ok(tf(d.due) === '11:00', 'any time + rule: Med D stays at 11:00');
  ok(tf(j.due) === '13:00' && /clear of Med D/.test(j.why), 'any time + rule: Med J waits until 13:00 (' + j.why + ')');
  E.logItem(p, d, 'taken', at(11, 30), 'test');
  const j2 = today(p, at(12)).find(i => i.medId === 'j');
  ok(tf(j2.due) === '13:30' && /after Med D/.test(j2.why), 'any time + rule: D taken late at 11:30, J moves to 13:30');
  const j3 = today(p, at(14)).find(i => i.medId === 'j');
  ok(tf(j3.due) === '14:00' && !j3.why, 'any time + rule: OK now at 14:00');
}
// 5. Any time twice a day, at least 4 h apart
{
  const p = prof([{ id: 'j', name: 'Med J', freq: { type: 'any', count: 2, minGapH: 4 } }]);
  let it = today(p, at(10)).filter(i => i.medId === 'j');
  ok(it.length === 2 && tf(it[0].due) === '10:00' && tf(it[1].due) === '14:00' && it[0].left === 2, 'any time x2: 10:00 now, second from 14:00');
  E.logItem(p, it[0], 'taken', at(10, 5), 'test');
  it = today(p, at(10, 10)).filter(i => i.medId === 'j');
  ok(it.length === 1 && tf(it[0].due) === '14:05' && it[0].left === 1, 'any time x2: next one counts from the real time taken');
}
// 6. Any time with a rule against a dose that is waiting for a meal: waits for it, no drifting time
{
  const p = prof([
    { id: 'c', name: 'Med C', freq: { type: 'daily', count: 1 }, afterMealMin: 15, strict: true },
    { id: 'j', name: 'Med J', freq: { type: 'any', count: 1 }, apart: { hours: 2, from: ['c'] } }]);
  const j = today(p, at(10)).find(i => i.medId === 'j');
  ok(j.waitFor === 'Med C', 'any time + meal dose: waits for Med C');
  p.meals.push(at(10, 30));
  const items = today(p, at(10, 31)), c = items.find(i => i.medId === 'c'), j2 = items.find(i => i.medId === 'j');
  ok(tf(c.due) === '10:45' && tf(j2.due) === '12:45' && !j2.waitFor, 'any time + meal dose: after eating, C at 10:45 and J from 12:45');
}
// 7. Any time is never late and never alerts family
{
  const p = prof([{ id: 'j', name: 'Med J', freq: { type: 'any', count: 1 } }]);
  const j = today(p, at(23)).find(i => i.medId === 'j');
  ok(j.status === 'any' && !j.alertFamily && j.lateMin === 0, 'any time: 11 PM untaken is still just "any time"');
}
// 8. A group can be taken before meals too
{
  const p = prof([{ id: 'x', name: 'Med X', freq: { type: 'daily', count: 1 } }, { id: 'y', name: 'Med Y', freq: { type: 'daily', count: 1 } }]);
  p.groups = [{ id: 'm', name: 'Morning pills', members: ['x', 'y'], freq: { type: 'before', meals: ['09:30'], min: 30 } }];
  const it = today(p, at(8)).find(i => i.medId === 'g:m');
  ok(it && tf(it.due) === '09:00' && it.beforeMin === 30, 'group before breakfast at 9:30: 9:00');
}
// 9. Simulation runs with both kinds without getting stuck
{
  const p = prof([
    { id: 'h', name: 'Med H', freq: { type: 'before', meals: ['12:00', '18:00'], min: 30 }, strict: true, canSkip: true },
    { id: 'j', name: 'Med J', freq: { type: 'any', count: 1 }, canSkip: true }]);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  E.simulate(p, at(-6 * 24 + 7), at(-1 / 60), rnd, { by: 'p2' });
  const days = [1, 2, 3, 4, 5, 6].map(k => E.dayRecords(p, E.dayKey(at(-k * 24 + 12))));
  ok(days.every(r => r.filter(x => x.medId === 'j').length === 1 && r.filter(x => x.medId === 'h').length === 2), 'simulate: one Med J and two Med H a day for 6 days');
}
console.log(fails ? fails + ' FAILED' : 'ALL PASS (before meals, any time)');
