// Tests for days that start "when they're up". Run: TZ=America/New_York node wakecheck.js
const E = require('./engine.js');
const { HR, MIN, DAY } = E;
let fails = 0;
function ok(c, msg) { if (!c) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); }
const d0 = new Date(2026, 11, 7).getTime();
const at = (h, m, base) => (base || d0) + h * HR + (m || 0) * MIN;
const tf = t => new Date(t).toTimeString().slice(0, 5);
const prof = (wake) => ({ alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [], wakes: [], log: [], wakeMode: wake, wakeBy: '11:00',
  meds: [
    { id: 'k', name: 'Med K', freq: { type: 'daily', count: 1 } },
    { id: 'l', name: 'Med L', freq: { type: 'daily', count: 1 } },
    { id: 'd', name: 'Med D', freq: { type: 'daily', count: 1 } },
    { id: 'f', name: 'Med F', freq: { type: 'fixed', times: ['08:00'] } }],
  groups: [{ id: 'm', name: 'Morning pills', members: ['k', 'l'], freq: { type: 'daily', count: 1 }, afterMealMin: 15 }] });
const item = (p, t, id) => E.plan(p, t).items.find(i => i.medId === id);

// 1. Example: up at 7:00, eats at 7:15, morning pills 15 min after eating
{
  const p = prof(true); p.wakes.push(at(7)); p.meals.push(at(7, 15));
  const g = item(p, at(7, 16), 'g:m');
  ok(g && tf(g.due) === '07:30' && g.status === 'timer' && g.alarm, 'morning pills at 7:30 with an alarm (up since 7:00): ' + (g && tf(g.due)));
  const dd = item(p, at(7, 16), 'd');
  ok(tf(dd.due) === '07:00', 'a daily med with no meal rule is due from wake-up: ' + tf(dd.due));
  const f = item(p, at(7, 16), 'f');
  ok(f.alarm && !f.quiet, 'the 8:00 set-time med rings: the person is up, so quiet hours are over for today');
}
// 2. Same morning without "when they're up": the day still starts at 9:00 (unchanged)
{
  const p = prof(false); p.meals.push(at(7, 15));
  const g = item(p, at(7, 16), 'g:m');
  ok(tf(g.due) === '09:00', 'set-time day start: morning pills wait until 9:00');
  ok(item(p, at(7, 16), 'f').quiet, 'and the 8:00 dose is quiet, as before');
}
// 3. Not up yet: morning meds wait with no alarm and no late alert; at the latest start time they come due
{
  const p = prof(true);
  const r = E.plan(p, at(8));
  const dd = r.items.find(i => i.medId === 'd');
  ok(r.up.pending && dd.status === 'wake' && !dd.alarm && !dd.alertFamily, 'at 8:00, not up: Med D waits for wake-up, no alarm');
  ok(r.items.find(i => i.medId === 'g:m').status === 'meal', 'the morning pills wait for a meal');
  const dl = item(p, at(11, 5), 'd');
  ok(tf(dl.due) === '11:00' && dl.status === 'due', 'no tap by 11:00: Med D comes due at 11:00 anyway');
}
// 4. "I just ate" counts as up
{
  const p = prof(true); p.meals.push(at(7, 20));
  const r = E.plan(p, at(7, 21));
  ok(!r.up.pending && r.up.at === at(7, 20) && tf(r.items.find(i => i.medId === 'g:m').due) === '07:35', 'a 7:20 meal starts the day; morning pills at 7:35');
}
// 5. Sleeping in: up at 10:30, nothing was late before that
{
  const p = prof(true);
  const r5 = E.plan(p, at(10, 20)).items;
  ok(!r5.some(i => i.alertFamily) && r5.find(i => i.medId === 'd').status === 'wake', 'asleep at 10:20: no family alerts, morning meds still waiting (the 8:00 set-time dose shows late, quietly)');
  p.wakes.push(at(10, 30));
  ok(tf(item(p, at(10, 31), 'd').due) === '10:30', 'up at 10:30: Med D due 10:30');
}
// 6. Yesterday's wake-up does not start today
{
  const p = prof(true); p.wakes.push(at(7)); p.meals.push(at(7, 15));
  const r = E.plan(p, at(7, 30, d0 + DAY));
  ok(r.up.pending, 'next morning starts fresh, waiting for a new tap');
}
// 7. A day with no taps at all closes with its doses missed after the 11:00 start
{
  const p = prof(true);
  E.closeOut(p, at(6)); E.closeOut(p, at(6, 0, d0 + DAY));
  const rec = E.dayRecords(p, E.dayKey(at(12)));
  ok(rec.length === 4 && rec.every(x => x.result === 'missed'), 'untouched day: 4 missed (Med D, Med F, Med K, Med L)');
}
// 8. Week ahead uses the usual wake time and marks those times "about"
{
  const p = prof(true);
  for (let k = 1; k <= 4; k++) { p.wakes.push(at(6, 40 + k * 5, d0 - k * DAY)); p.meals.push(at(7, 30, d0 - k * DAY), at(12, 30, d0 - k * DAY), at(18, 0, d0 - k * DAY)); }
  ok(E.usualWake(p, at(6)) === 6 * 60 + 55, 'usual wake 6:55 from recent taps');
  const r = E.project(p, at(6), E.nextDay(d0 + 2 * DAY));
  const tomorrow = r.doses.filter(x => E.dayKey(x.t) === E.dayKey(d0 + DAY + 12 * HR));
  const dd = tomorrow.find(x => x.medId === 'd'), g = tomorrow.find(x => x.medId === 'g:m');
  ok(dd && tf(dd.t) === '06:55' && dd.approx, 'tomorrow: Med D about 6:55');
  ok(g && tf(g.t) === '07:45' && g.approx, 'tomorrow: morning pills about 7:45 (15 min after the usual 7:30 breakfast)');
}
// 9. Simulated history has wake-ups, and morning meds follow them
{
  const p = prof(true); let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  E.simulate(p, at(0, 0, d0 - 7 * DAY), d0 - MIN, rnd, { by: 'p2' });
  ok(p.wakes.length === 7, 'one wake-up a day for a week');
  const early = p.log.filter(e => e.medId === 'd' && e.kind === 'taken').every(e => p.wakes.some(w => E.dayKey(w) === E.dayKey(e.t) && w <= e.t));
  ok(early, 'every Med D dose was after that day\'s wake-up');
}
// 10. Catch up on a "when up" day uses the usual wake time
{
  const p = prof(true);
  for (let k = 1; k <= 3; k++) p.wakes.push(at(7, 0, d0 - k * DAY));
  const r = E.catchUp(p, at(10), 'f');
  const dd = r.items.find(x => x.medId === 'd');
  ok(dd && tf(dd.t) === '07:00', 'catch up: Med D at the usual 7:00 wake-up');
}
// 11. Two doses a day, nobody up yet: both wait (the second is not timed from the first's placeholder)
{
  const p = prof(true); p.meds.push({ id: 't', name: 'Twice', freq: { type: 'daily', count: 2, minGapH: 0 } });
  const tw = E.plan(p, at(1, 25)).items.filter(i => i.medId === 't');
  ok(tw.length && tw.every(i => i.status === 'wake'), 'at 1:25 AM both doses of Twice wait for wake-up: ' + tw.map(i => i.status));
}
console.log(fails ? fails + ' FAILED' : 'ALL PASS (wake-up day start)');
// 12. Paused alarms (movie): no alarm before the pause ends; the dose still shows and counts; after it, alarms are back
{
  const p = prof(false); p.meds.push({ id: 'x', name: 'Med X', freq: { type: 'fixed', times: ['14:00', '18:00'] } });
  p.mutedUntil = at(16);
  const items = E.plan(p, at(13, 30)).items.filter(i => i.medId === 'x');
  ok(!items[0].alarm && items[0].muted && items[1].alarm && !items[1].muted, 'paused until 4:00 PM: 2:00 PM dose silent, 6:00 PM dose rings');
  const later = E.plan(p, at(14, 5)).items.find(i => i.medId === 'x');
  ok(later.status === 'due', 'the 2:00 PM dose still shows as due during the pause');
  ok(E.plan(p, at(16, 30)).items.filter(i => i.medId === 'x' && i.due > at(16, 30)).every(i => i.alarm && !i.muted), 'after 4:00 PM the 6:00 PM dose rings again');
  // Alarm turned off for one med, and for one group (Dec 8: alarms are optional).
  const q = { id: 'q', name: 'Q', owner: 'u', alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [], log: [], meds: [
    { id: 'm1', name: 'Loud', qty: 1, freq: { type: 'fixed', times: ['10:00'] }, strict: true },
    { id: 'm2', name: 'Silent', qty: 1, freq: { type: 'fixed', times: ['11:00'] }, strict: true, noAlarm: true },
    { id: 'm3', name: 'G1', qty: 1, freq: { type: 'daily', count: 1 } }, { id: 'm4', name: 'G2', qty: 1, freq: { type: 'daily', count: 1 } }],
    groups: [{ id: 'gq', name: 'Quiet group', members: ['m3', 'm4'], freq: { type: 'fixed', times: ['12:00'] }, noAlarm: true }] };
  const pq = E.plan(q, at(9, 30)).items;
  ok(pq.find(i => i.medId === 'm1').alarm, 'a med with its alarm on rings');
  ok(!pq.find(i => i.medId === 'm2').alarm && pq.find(i => i.medId === 'm2').silent, 'a med with its alarm off does not');
  ok(!pq.find(i => i.med.group).alarm, 'a group with its alarm off does not');
  ok(E.plan(q, at(11, 45)).items.find(i => i.medId === 'm2').alertFamily, 'a silent med that goes late still alerts the family');
  ok(E.project(q, at(9, 30), at(9, 30) + E.DAY).doses.some(d => d.unit.noAlarm && d.unit.id === 'm2'), 'the look-ahead carries the setting for tomorrow');
  console.log(fails ? fails + ' FAILED' : 'ALL PASS (pause alarms, alarm switches)');
}
