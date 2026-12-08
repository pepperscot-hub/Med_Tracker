// Family Sheet sync: phones and the Sheet's script, end to end, with the real Code.gs in a stand-in for Google.
process.env.TZ = process.env.TZ || 'America/New_York';
const E = require('./engine.js'), SY = require('./sync.js'), { makeGas } = require('./gasfake.js');
const MIN = E.MIN, HR = E.HR, DAY = E.DAY;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.log('FAIL', m); } };
const clone = o => JSON.parse(JSON.stringify(o));
const CODE = 'ABCD-EFGH-JKLM-NPQR-STUV', CODE2 = 'WXYZ-2345-6789-ABCD-EFGH';

// A Monday at 8:00 AM.
let d0 = E.dayStart(new Date(2027, 0, 4, 12).getTime());
const gas = makeGas({ t: d0 + 8 * HR, medSetup: [['Med setup'], [], [], ['Person', 'Medication'], ['Dependent', 'Med C']] });
const at = h => { gas.clock.t = d0 + h * HR; return gas.clock.t; };

const people = [{ id: 'p1', name: 'Caregiver 1' }, { id: 'kid', name: 'Dependent', kid: true }, { id: 'p2', name: 'Caregiver 2' }];
const base = { alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, meals: [], log: [], wakes: [] };
const kidProf = Object.assign({ id: 'kidprof', name: 'Dependent', owner: 'kid', shareWith: ['p1', 'p2'], style: 'squirrel', textTo: ['p1', 'p2'], weekly: { on: true, to: ['p1', 'p2'], day: 0, time: '19:00' },
  meds: [{ id: 'c', name: 'Med C', qty: 1, dose: 'capsule', freq: { type: 'fixed', times: ['09:00', '21:00'] }, strict: true, canSkip: false },
    { id: 'd', name: 'Med D', qty: 1, dose: 'tablet', freq: { type: 'fixed', times: ['13:00'] }, strict: true, canSkip: true }], groups: [] }, clone(base));
const p1Prof = Object.assign({ id: 'p1prof', name: 'Caregiver 1', owner: 'p1', shareWith: [], style: 'ring', textTo: [], meds: [{ id: 'a', name: 'Pain Med A', qty: 1, freq: { type: 'every', hours: 6 } }], groups: [] }, clone(base));
const phone = (viewer, S) => ({ S: Object.assign({ viewer, people: [], profiles: [], emails: {}, phones: {}, pin: '1234' }, S || {}), link: { known: {}, rev: 0, joining: !S } });
function round(ph, code) {
  const prep = SY.prepare(ph.S, ph.link, gas.clock.t);
  const res = gas.post(Object.assign({ c: code || CODE, v: ph.S.viewer }, prep.body));
  if (!res.ok) return res;
  const out = SY.finish(ph.S, ph.link, prep, res);
  return Object.assign({ ok: true, sent: prep.sent.length }, out);
}
const profOf = (ph, id) => ph.S.profiles.find(p => p.id === id);
const liveLog = (ph, pid) => (profOf(ph, pid) || { log: [] }).log;

// 1. Caregiver 1's phone connects first and sets the family code.
const A = phone('p1', { people: clone(people), profiles: [clone(kidProf), clone(p1Prof)], emails: { p1: 'c1@example.com', p2: 'c2@example.com', kid: '' }, phones: { p1: '+15085550101', p2: '+15085550102' }, pin: '1234' });
let r = gas.post({ a: 'hello', c: CODE });
ok(r.ok && r.first, 'first hello sets the code');
ok(gas.props.code === CODE, 'code kept in script properties');
ok(gas.triggers.map(t => t.fn).sort().join() === 'checkLate,weeklySend', 'triggers made: ' + gas.triggers.map(t => t.fn));
ok(!gas.post({ a: 'hello', c: CODE2 }).ok, 'a different code is refused after that');
ok(gas.post({ a: 'hello', c: CODE }).ok && gas.triggers.length === 2, 'hello again: ok, no extra triggers');
ok(!gas.post({ a: 'sync', c: CODE2, v: 'p1', since: 0, recs: [] }).ok, 'sync with a wrong code is refused');
r = round(A);
ok(r.ok && r.sent > 5, 'A sends its shared records: ' + r.sent);
ok(!Object.keys(A.link.known).some(k => k.indexOf('p1prof') >= 0), 'private profile never sent');
ok(SY.diff(A.S, A.link.known).length === 0, 'after the round nothing is left to send');
const tabs = Object.keys(gas.sheets).sort().join();
ok(['Groups', 'Log', 'Meals', 'Meds', 'People', 'Profiles', 'Settings'].every(n => tabs.indexOf(n) >= 0), 'tabs made: ' + tabs);
const ppl = gas.sheets.People.table();
ok(ppl.length === 3 && ppl.some(x => x.Name === 'Dependent' && x.Role === 'Dependent') && ppl.some(x => x.Mobile === '+15085550101'), 'People tab readable, mobile kept as text');
ok(gas.sheets.Meds.table().some(x => x.Person === 'Dependent' && x.Medication === 'Med C'), 'Meds tab readable');
ok(!JSON.stringify(gas.sheets).includes('Pain Med A'), 'private med not in the Sheet');
ok(gas.sheets.Settings.table()[0].Value === '1234', 'PIN in Settings');

// 2. The dependent's phone joins with its setup link: empty, gets the family and its own profile.
A.S.pin = '4321'; round(A);
const B = phone('kid');
r = round(B);
ok(r.ok && B.S.people.length === 3 && B.S.people.map(x => x.name).join() === 'Caregiver 1,Dependent,Caregiver 2', 'B gets the people in order');
ok(B.S.profiles.length === 1 && B.S.profiles[0].id === 'kidprof' && B.S.profiles[0].meds.length === 2, 'B gets its own profile and meds');
ok(B.S.pin === '4321' && gas.sheets.Settings.table()[0].Value === '4321' && B.S.phones.p1 === '+15085550101', 'B gets the PIN and mobile numbers');
ok(SY.diff(B.S, B.link.known).length === 0, 'B has nothing to send back after joining');

// 3. Caregiver 2's phone joins.
const C = phone('p2');
round(C);
ok(C.S.profiles.length === 1 && C.S.profiles[0].id === 'kidprof', 'C sees the dependent only');

// 4. B takes the 9:00 dose; A and C get it.
at(9.05);
[A, B, C].forEach(ph => ph.S.profiles.forEach(p => E.closeOut(p, gas.clock.t)));
let plan = E.plan(profOf(B, 'kidprof'), gas.clock.t).items.find(i => i.medId === 'c');
E.logItem(profOf(B, 'kidprof'), plan, 'taken', gas.clock.t, 'kid');
r = round(B); ok(r.ok && r.sent === 1, 'B sends one check-off');
round(A); round(C);
ok(liveLog(A, 'kidprof').length === 1 && liveLog(C, 'kidprof')[0].by === 'kid', 'A and C see the dependent took it');
ok(gas.sheets.Log.table().some(x => x.Medication === 'Med C' && x['What happened'] === 'taken' && x['Marked by'] === 'Dependent'), 'Log tab readable');

// 5. Two phones mark the same dose: the first stays, the second is undone and told.
at(13.1);
plan = E.plan(profOf(A, 'kidprof'), gas.clock.t).items.find(i => i.medId === 'd');
E.logItem(profOf(A, 'kidprof'), plan, 'taken', gas.clock.t, 'p1');
at(13.15);
const planC = E.plan(profOf(C, 'kidprof'), gas.clock.t).items.find(i => i.medId === 'd');
E.logItem(profOf(C, 'kidprof'), planC, 'taken', gas.clock.t, 'p2');
round(A); r = round(C);
ok(r.notes.length === 1 && r.notes[0].by === 'p1' && r.notes[0].medId === 'd', 'C is told Caregiver 1 already marked it');
ok(liveLog(C, 'kidprof').filter(e => e.medId === 'd').length === 1 && liveLog(C, 'kidprof').find(e => e.medId === 'd').by === 'p1', 'C keeps only the first check-off');
round(A); round(B);
ok(liveLog(B, 'kidprof').filter(e => e.medId === 'd').length === 1, 'B has one Med D check-off');
ok(SY.diff(C.S, C.link.known).length === 0, 'C has nothing left to send');

// 6. Missed versus taken: B (offline) takes the 9 PM dose; A closes the day at midnight and marks it missed.
at(21.02);
plan = E.plan(profOf(B, 'kidprof'), gas.clock.t).items.find(i => i.medId === 'c');
E.logItem(profOf(B, 'kidprof'), plan, 'taken', gas.clock.t, 'kid');
at(24 + 0.5);
const nA = E.closeOut(profOf(A, 'kidprof'), gas.clock.t);
ok(nA === 1, 'A closes the day with Med C missed: ' + nA);
const nC = E.closeOut(profOf(C, 'kidprof'), gas.clock.t);
round(A); round(C);
ok(Object.keys(gas.sheets.Log.table().filter(x => x['What happened'] === 'missed' && x.Removed !== 'yes')).length === 1, 'two phones closing the same day make one missed entry, not two (C made ' + nC + ')');
round(B); round(A); round(C);
const nineP = ph => liveLog(ph, 'kidprof').filter(e => e.medId === 'c' && E.dayKey(e.due) === E.dayKey(d0));
ok([A, B, C].every(ph => nineP(ph).length === 2 && nineP(ph).every(e => e.kind === 'taken')), 'the late tap replaces the missed entry on every phone');
ok([A, B, C].every(ph => SY.diff(ph.S, ph.link.known).length === 0), 'all phones settled');

// 7. Editing: the newest change wins.
d0 += DAY;
at(10);
profOf(A, 'kidprof').meds[0].note = 'With food.'; round(A);
at(10.2);
profOf(C, 'kidprof').meds[0].note = 'With a full glass of water.'; round(C);
round(A); round(B);
ok([A, B, C].every(ph => profOf(ph, 'kidprof').meds[0].note === 'With a full glass of water.'), 'later edit wins everywhere');
at(10.3);
profOf(B, 'kidprof').meds[0].note = 'Offline edit';
const prepB = SY.prepare(B.S, B.link, d0 + 10.1 * HR); // B's clock was behind: its change is older than the Sheet's
const resB = gas.post(Object.assign({ c: CODE, v: 'kid' }, prepB.body));
SY.finish(B.S, B.link, prepB, resB);
ok(profOf(B, 'kidprof').meds[0].note === 'With a full glass of water.', 'an older change is replaced by the Sheet\'s newer copy');


// 7b. A change made on a phone while its request is out is kept, then wins.
at(10.4);
profOf(C, 'kidprof').meds[0].note = 'From C'; round(C);
const prepA = SY.prepare(A.S, A.link, gas.clock.t);
const resA = gas.post(Object.assign({ c: CODE, v: 'p1' }, prepA.body));
profOf(A, 'kidprof').meds[0].note = 'Typed on A meanwhile';
SY.finish(A.S, A.link, prepA, resA);
ok(profOf(A, 'kidprof').meds[0].note === 'Typed on A meanwhile', 'in-flight edit kept on A');
at(10.5); round(A); round(C);
ok(profOf(C, 'kidprof').meds[0].note === 'Typed on A meanwhile', 'and it reaches C next round');

// 7c. Undo on one phone removes the entry everywhere.
at(13.05);
plan = E.plan(profOf(B, 'kidprof'), gas.clock.t).items.find(i => i.medId === 'd');
E.logItem(profOf(B, 'kidprof'), plan, 'taken', gas.clock.t, 'kid'); round(B); round(A);
const n1 = liveLog(A, 'kidprof').length;
profOf(B, 'kidprof').log.pop(); round(B); round(A);
ok(liveLog(A, 'kidprof').length === n1 - 1, 'undo reaches the other phones');

// 8. Sharing a caregiver's own profile, then making it private again.
at(11);
profOf(A, 'p1prof').shareWith = ['p2']; round(A); round(C);
ok(profOf(C, 'p1prof') && profOf(C, 'p1prof').meds[0].name === 'Pain Med A', 'shared profile reaches Caregiver 2');
round(B); ok(!profOf(B, 'p1prof'), 'but not the dependent');
profOf(A, 'p1prof').shareWith = []; r = round(A);
ok(r.ok && profOf(A, 'p1prof') && profOf(A, 'p1prof').meds.length === 1, 'made private: still on its owner\'s phone');
round(C); ok(!profOf(C, 'p1prof'), 'made private: gone from Caregiver 2');
ok(!gas.sheets.Meds.table().some(x => x.Medication === 'Pain Med A' && x.Removed !== 'yes'), 'made private: removed from the Sheet');
ok(SY.diff(C.S, C.link.known).length === 0 && SY.diff(A.S, A.link.known).length === 0, 'nothing bounces back');

// 9. Taking a caregiver off a dependent's profile hides it from that phone.
profOf(A, 'kidprof').shareWith = ['p1']; round(A); r = round(C);
ok(!profOf(C, 'kidprof') && r.dropped.indexOf('kidprof') >= 0, 'Caregiver 2 no longer sees the dependent');
ok(SY.diff(C.S, C.link.known).length === 0, 'and does not send removals for it');
round(B); ok(profOf(B, 'kidprof') && profOf(B, 'kidprof').log.length >= 3, 'the dependent still has its history: ' + (profOf(B, 'kidprof') || {log:[]}).log.map(e => e.medId + e.kind).join());
profOf(A, 'kidprof').shareWith = ['p1', 'p2']; round(A); round(C);
ok(profOf(C, 'kidprof') && profOf(C, 'kidprof').log.length === profOf(A, 'kidprof').log.length, 'shared again: comes back with its history');

// 10. Late-dose email: once per dose, only inside alarm hours, to the people the profile is shared with.
d0 += DAY; at(9.0);
round(A); round(B); round(C);
at(9.7); gas.run('checkLate');
ok(gas.mail.length === 1 && /Med C is late/.test(gas.mail[0].subject) && gas.mail[0].to === 'c1@example.com,c2@example.com', 'late email: ' + JSON.stringify(gas.mail.map(m => [m.to, m.subject])));
ok(/was due at 9:00 AM/.test(gas.mail[0].body), 'email says when it was due');
at(9.9); gas.run('checkLate'); ok(gas.mail.length === 1, 'not sent twice');
plan = E.plan(profOf(B, 'kidprof'), gas.clock.t).items.find(i => i.medId === 'c');
E.logItem(profOf(B, 'kidprof'), plan, 'taken', gas.clock.t, 'kid'); round(B);
at(13.7); gas.run('checkLate'); ok(gas.mail.length === 2 && /Med D/.test(gas.mail[1].subject), 'Med D late at 1:42 PM');
at(23.9); gas.run('checkLate');
const n0 = gas.mail.length;
at(24 + 2); gas.run('checkLate'); ok(gas.mail.length === n0, 'no emails overnight');

// 11. Weekly summary: Sunday 7 PM, once.
while (new Date(d0).getDay() !== 0) d0 += DAY;
at(18.9); gas.run('weeklySend'); const w0 = gas.mail.length;
ok(!gas.mail.some(m => /medicine week/.test(m.subject)), 'not before 7 PM');
at(19.2); gas.run('weeklySend');
const wk = gas.mail.filter(m => /medicine week/.test(m.subject));
ok(wk.length === 1 && wk[0].to === 'c1@example.com,c2@example.com' && /Day by day/.test(wk[0].body), 'weekly summary sent: ' + (wk[0] || {}).subject);
at(20.2); gas.run('weeklySend'); ok(gas.mail.filter(m => /medicine week/.test(m.subject)).length === 1, 'sent once');
ok(gas.mail.length === w0 + 1 || gas.mail.length > w0, 'weekly counted');

// 12. On-demand email and its daily limit.
let sent = 0; for (let i = 0; i < 22; i++) if (gas.post({ a: 'mail', c: CODE, to: ['x@example.com'], subject: 'Schedule', body: 'Body' }).ok) sent++;
ok(sent === 20, 'schedule emails limited to 20 a day: ' + sent);
ok(!gas.post({ a: 'mail', c: CODE, to: ['not an address'], subject: 'x', body: 'y' }).ok, 'bad address refused');

// 13. The Med setup tab is readable for import.
r = gas.post({ a: 'medsetup', c: CODE });
ok(r.ok && r.rows[3][0] === 'Person' && r.rows[4][1] === 'Med C', 'Med setup rows returned');

// 14. A new family code cuts off old links.
ok(gas.post({ a: 'newcode', c: CODE, nc: CODE2 }).ok, 'new code accepted');
ok(round(B).err === 'code', 'old code refused');
ok(round(A, CODE2).ok, 'new code works');

// 15. Removing a person removes their profile everywhere.
A.S.people = A.S.people.filter(x => x.id !== 'p2'); A.S.profiles.forEach(p => { p.shareWith = p.shareWith.filter(x => x !== 'p2'); p.textTo = p.textTo.filter(x => x !== 'p2'); });
round(A, CODE2); r = round(C, CODE2);
ok(r.removedPeople.indexOf('p2') >= 0 && !C.S.people.some(x => x.id === 'p2'), 'removed person learns it');
B.link.known = B.link.known; round(B, CODE2);
ok(B.S.people.length === 2, 'dependent\'s phone has two people now');

// 16. Big first push and rows beyond the tab size.
const big = phone('p1', clone(A.S)); big.S.profiles = [clone(profOf(A, 'kidprof'))];
const pp = big.S.profiles[0];
for (let i = 0; i < 1300; i++) pp.log.push({ medId: 'c', kind: 'taken', t: d0 - 400 * DAY + i * 6 * HR, due: d0 - 400 * DAY + i * 6 * HR, by: 'p1' });
r = round(big, CODE2);
ok(r.ok && gas.sheets.Log.getLastRow() > 1300, 'a year of history fits (rows: ' + gas.sheets.Log.getLastRow() + ')');

console.log(fail ? `${fail} FAILED, ${pass} passed` : `ALL PASS (family Sheet sync, ${pass} checks)`);
process.exit(fail ? 1 : 0);
