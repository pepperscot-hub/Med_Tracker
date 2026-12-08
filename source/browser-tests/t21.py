# Stage 2 and 3 real-app checks (dist/ build): phones linked through the family Sheet (a local stand-in that
# runs the real Code.gs), setup links, alarms and texts handed to the Shortcut, and emails.
import asyncio, json, os, re, shutil, threading, functools, http.server, subprocess, time, urllib.parse, urllib.request
from datetime import datetime, timezone
from playwright.async_api import async_playwright

R = []
def check(cond, msg):
    R.append((bool(cond), msg)); print(('PASS ' if cond else 'FAIL ') + msg)

SITE = '/tmp/site21'; APP = SITE + '/Med_Tracker'
shutil.rmtree(SITE, ignore_errors=True); shutil.copytree('/home/claude/medtracker/dist', APP)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8775), functools.partial(Quiet, directory=SITE))
threading.Thread(target=srv.serve_forever, daemon=True).start()
fake = subprocess.Popen(['node', '/home/claude/medtracker/fakescript.js', '8770'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=dict(os.environ, TZ='America/New_York'))
fake.stdout.readline()
URL = 'http://localhost:8775/Med_Tracker/'
SCRIPT = 'https://script.google.com/macros/s/AKfycbTESTSCRIPTID1234567890abc/exec'
T0 = int(datetime(2027, 1, 4, 13, 55, tzinfo=timezone.utc).timestamp() * 1000)  # Mon Jan 4 2027, 8:55 AM Eastern
OFF = {'v': False}

def state():
    return json.loads(urllib.request.urlopen('http://127.0.0.1:8770/state').read())
def fake_post(path, body=None):
    return json.loads(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8770' + path, data=json.dumps(body or {}).encode(), method='POST')).read())

INIT = """
Object.defineProperty(navigator, 'standalone', { get: () => window.__standalone !== false });
let __h = false; Object.defineProperty(document, 'hidden', { get: () => __h });
window.__setHidden = v => { __h = v; document.dispatchEvent(new Event('visibilitychange')); };
window.__urls = []; window.__openURL = u => { window.__urls.push(u); };
"""
async def phone(b, standalone=True):
    ctx = await b.new_context(viewport={'width': 390, 'height': 844}, timezone_id='America/New_York', service_workers='block')
    pg = await ctx.new_page()
    pg.errs = []; pg.hosts = set()
    pg.on('pageerror', lambda e: pg.errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: pg.errs.append('console: ' + m.text) if m.type == 'error' and 'net::ERR_INTERNET_DISCONNECTED' not in m.text and 'Failed to fetch' not in m.text else None)
    pg.on('request', lambda r: pg.hosts.add(urllib.parse.urlparse(r.url).netloc))
    if not standalone: await pg.add_init_script('window.__standalone = false;')
    await pg.add_init_script(INIT)
    await pg.clock.install(time=datetime.fromtimestamp(T0 / 1000, tz=timezone.utc))
    async def route(rt):
        if OFF['v']: return await rt.abort('internetdisconnected')
        body = rt.request.post_data or ''
        r = await ctx.request.post('http://127.0.0.1:8770/exec', data=body, headers={'Content-Type': 'text/plain'})
        await rt.fulfill(status=200, content_type='application/json', body=await r.text(), headers={'Access-Control-Allow-Origin': '*'})
    await ctx.route('https://script.google.com/macros/s/**', route)
    return ctx, pg

async def settle(pg, ms=2000):
    await pg.clock.run_for(ms)
    for _ in range(20):
        await asyncio.sleep(0.15)
        if not await pg.evaluate("document.querySelector('#toastbox') !== null"): break
    await asyncio.sleep(0.4)
async def until(pg, expr, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if await pg.evaluate('(() => { try { return !!(' + expr + '); } catch (e) { return false; } })()'): return True
        except Exception: pass
        await pg.clock.run_for(200); await asyncio.sleep(0.2)
    return False
async def toast(pg): return await pg.evaluate("(document.querySelector('#toastbox') || {}).innerText || ''")
async def view(pg): return await pg.evaluate("document.querySelector('#view').innerText")
async def sheet(pg): return await pg.evaluate("(document.querySelector('.sheet') || document.querySelector('#layer') || {}).innerText || ''")
async def tap(pg, sel): await pg.click(sel); await asyncio.sleep(0.1)
async def S(pg, expr): return await pg.evaluate('(() => { const S = window.__mt.S; return ' + expr + '; })()')
def payload(u):
    q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
    return q.get('name', [''])[0], json.loads(q.get('text', ['{}'])[0])

SETUP_A = """(() => {
  const m = window.__mt, S = m.S, me = S.viewer;
  S.people.push({ id: 'ava', name: 'Ava', kid: true }, { id: 'sam', name: 'Sam' });
  S.phones = { ava: '', sam: '+15085550102' }; S.phones[me] = '+15085550101';
  S.emails = { sam: 'sam@example.com', ava: '' }; S.emails[me] = 'robin@example.com';
  S.profiles.push({ id: 'avaprof', name: 'Ava', owner: 'ava', shareWith: [me, 'sam'], textTo: [me, 'sam'], style: 'squirrel', weekly: { on: false, to: [me], day: 0, time: '19:00' },
    alarmStart: '09:00', alarmEnd: '24:00', graceMin: 30, groups: [], meals: [], log: [], closed: m.E.dayKey(m.now() - 86400000), meds: [
    { id: 'c', name: 'Med C', qty: 1, dose: 'capsule', color: '#d93a2b', shape: 'capsule', freq: { type: 'fixed', times: ['09:00', '21:00'] }, strict: true, canSkip: false },
    { id: 'd', name: 'Med D', qty: 1, dose: 'tablet', color: '#2f8a4f', shape: 'round', freq: { type: 'fixed', times: ['13:00'] }, strict: true, canSkip: true }] });
  S.profiles.find(p => p.owner === me).meds.push({ id: 'a', name: 'Med A', qty: 1, dose: 'tablet', color: '#f07c2a', shape: 'oval', freq: { type: 'fixed', times: ['10:00', '22:00'] }, strict: false, canSkip: true });
  m.save(); m.render(); return me;
})()"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        # ---- Phone A: Robin, a caregiver, sets up and connects the family Sheet ----
        ca, A = await phone(b)
        await A.goto(URL); await asyncio.sleep(0.5)
        await A.fill('#wname', 'Robin'); await tap(A, '[data-act=welcome-go]')
        me = await A.evaluate(SETUP_A)
        await settle(A)
        sv = await view(A)
        check('Family Google Sheet' in sv and 'Web app address' in sv, 'A1 Setup offers to connect the family Sheet')
        check('Alarms and texts on this phone' in sv and 'Show me how' in sv, 'A2 Setup offers the alarm Shortcut')
        check('Family contacts' in sv and await A.locator('[data-phone]').count() == 3, 'A3 contacts have a mobile field per person')
        await A.fill('#scripturl', 'https://example.com/not-it'); await tap(A, '[data-act=sheet-connect]')
        check('not the web app address' in await view(A), 'A4 a wrong address is explained')
        await A.fill('#scripturl', SCRIPT); await tap(A, '[data-act=sheet-connect]')
        await until(A, 'window.__mt.S.link && window.__mt.S.link.last'); await settle(A)
        st = state()
        check(st['props'].get('code') == await S(A, 'S.family.code'), 'A5 the first phone sets the family code in the script')
        check(sorted(t['fn'] for t in st['triggers']) == ['checkLate', 'weeklySend'], 'A6 the script makes its timed jobs')
        check(any(r['Name'] == 'Ava' and r['Role'] == 'Dependent' for r in st['tabs']['People']) and any(r['Medication'] == 'Med C' for r in st['tabs']['Meds']), 'A7 people and Ava\'s meds are in the Sheet')
        check(not any(r.get('Medication') == 'Med A' for r in st['tabs']['Meds']), 'A8 Robin\'s private med is not in the Sheet')
        check('In step with the family Sheet' in await view(A), 'A9 Setup shows it is in step')
        if os.environ.get('DBG2'):
            print(await S(A, 'JSON.stringify({link: Object.assign({}, S.link, {known: Object.keys(S.link.known||{}).length}), tab: S.tab, viewer: S.viewer, people: S.people})'))
            v = await view(A); i = v.find('Family Google Sheet'); print(v[i-200:i+900]); print(A.errs)
            raise SystemExit
        await tap(A, '[data-act=join-link][data-id=ava]')
        link = await A.evaluate("document.querySelector('#copytext').value")
        check(link.startswith(URL.replace('localhost:8775', 'pepperscot-hub.github.io').replace('http:', 'https:')) and 's=AKfycbTESTSCRIPTID1234567890abc' in link and '&p=ava' in link, 'A10 setup link has the real script: ' + link[:70])
        check(await A.locator('[data-act=join-text]').count() == 0, 'A11 no Text it button when the person has no mobile number')
        await tap(A, '[data-act=sheet-close]')
        await tap(A, '[data-act=join-link][data-id=sam]')
        check(await A.locator('[data-act=join-text]').count() == 1, 'A12 Text it button when there is a mobile number')
        await tap(A, '[data-act=join-text]')
        u = (await A.evaluate('window.__urls'))[-1]
        check(u.startswith('sms:+15085550102&body=') and 'p%3Dsam' in u, 'A13 Text it opens Messages with the link')
        sam_link = await A.evaluate("document.querySelector('#copytext').value")
        await tap(A, '[data-act=sheet-close]')
        local = link.replace('https://pepperscot-hub.github.io/Med_Tracker/', URL)

        # ---- Phone B: Ava's phone opens its setup link ----
        cb, B = await phone(b, standalone=False)
        await B.goto(local); await asyncio.sleep(0.5)
        bv = await view(B)
        check('Set up this phone' in bv and 'Copy setup link' in bv, 'B1 in Safari: add to Home Screen first, with Copy setup link')
        await B.close(); await cb.close()
        cb, B = await phone(b)
        await B.goto(local); await until(B, "window.__mt.S.viewer === 'ava' && window.__mt.S.link && window.__mt.S.link.last && !window.__mt.S.joinFor"); await settle(B)
        check(await S(B, 'S.viewer') == 'ava' and await S(B, 'S.people.length') == 3, 'B2 from the Home Screen the link joins as Ava')
        check('Med C' in await view(B) or 'Med C' in await S(B, 'JSON.stringify(S.profiles)'), 'B3 Ava\'s meds arrive')
        check(await S(B, 'S.profiles.length') == 1 and await S(B, "S.profiles[0].id") == 'avaprof', 'B4 only Ava\'s own profile')
        check(await B.evaluate('location.hash') == '', 'B5 the code is cleared from the address bar')
        check(await S(B, 'S.pin') == '1234', 'B6 the family PIN came with it')

        # ---- Alarms through the Shortcut on Ava's phone ----
        await B.evaluate("window.__mt.S.sc = { on: true, sent: [], texts: [], ring: null }; window.__mt.save();")
        await settle(B)
        urls = await B.evaluate('window.__urls')
        check(len(urls) == 1, 'C1 turning alarms on runs the Shortcut once: %d' % len(urls))
        name, pl = payload(urls[-1]) if urls else ('', {})
        check(name == 'Pepper Meds' and pl.get('mark') == 'Pepper Meds', 'C2 Shortcut name and label mark')
        times = [a['time'] for a in pl.get('alarms', [])]
        check(times == ['9:00 AM', '1:00 PM', '9:00 PM'], 'C3 the next 24 hours of alarms: %s' % times)
        if os.environ.get('DBG'):
            print(await B.evaluate("(() => { const m = window.__mt, S = m.S, p = S.profiles[0]; return JSON.stringify({ now: new Date(Date.now()).toString(), plan: m.E.plan(p, Date.now()).items.map(i => [i.med.name, new Date(i.due).toTimeString().slice(0,5), i.status, i.alarm, i.quiet]), log: p.log, closed: p.closed, keys: Object.keys(p) }); })()"))
            raise SystemExit
        check(all(a['label'].startswith('Pepper Meds: ') for a in pl.get('alarms', [])), 'C4 every label starts with the mark')
        await B.evaluate("window.__setHidden(true)"); await B.evaluate("window.__setHidden(false)"); await settle(B)
        check(len(await B.evaluate('window.__urls')) == 1, 'C5 coming back to the app does not run it again')
        await B.clock.run_for(6 * 60 * 1000); await settle(B)  # 9:01
        await tap(B, '[data-act=take-all]'); await settle(B)
        urls = await B.evaluate('window.__urls')
        name, pl = payload(urls[-1])
        texts = pl.get('texts', [])
        check(len(urls) == 2 and sorted(t['to'] for t in texts) == ['+15085550101', '+15085550102'], 'C6 taking a dose texts both caregivers: %s' % [t['to'] for t in texts])
        check(texts and 'Ava took Med C at 9:01' in texts[0]['body'], 'C7 text says who took what: ' + (texts[0]['body'] if texts else ''))
        check('Texting Robin and Sam' in await toast(B), 'C8 the toast says who is texted')
        check(any(x['Medication'] == 'Med C' and x['What happened'] == 'taken' and x['Marked by'] == 'Ava' for x in state()['tabs']['Log']), 'C9 the check-off reached the Sheet')

        # ---- Phone A sees it, and the duplicate rule ----
        await A.clock.run_for(6 * 60 * 1000)
        await A.evaluate("window.__setHidden(true)"); await A.evaluate("window.__setHidden(false)"); await settle(A); await settle(A)
        check(await S(A, "S.profiles.find(p => p.id === 'avaprof').log.some(e => e.medId === 'c' && e.by === 'ava')"), 'D1 Robin\'s phone gets Ava\'s check-off')
        await B.clock.run_for(4 * 3600 * 1000); await A.clock.run_for(4 * 3600 * 1000)  # 1:01 PM
        await B.evaluate("window.__setHidden(true)"); await B.evaluate("window.__setHidden(false)"); await settle(B)
        await tap(B, '[data-act=take-all]'); await settle(B)
        await A.evaluate("(() => { const m = window.__mt, S = m.S; S.profileId = 'avaprof'; S.tab = 'today'; m.render(); })()")
        await tap(A, '[data-act=take-all]')
        await until(A, "window.__mt.S.msg && /already marked/.test(window.__mt.S.msg.a)")
        tA = await toast(A)
        check('already marked by Ava' in tA, 'D2 the second check-off is undone and explained: ' + tA[:80])
        check(await S(A, "S.profiles.find(p => p.id === 'avaprof').log.filter(e => e.medId === 'd').length") == 1, 'D3 one Med D check-off on Robin\'s phone')

        # ---- Robin's own alarms and the dependent's on his phone ----
        await tap(A, '[data-act=tab][data-tab=setup]')
        await tap(A, '[data-act=sc-help]')
        check('name it exactly Pepper Meds' in await sheet(A) and 'Allow Deleting Without Confirmation' in await sheet(A), 'E1 the Shortcut steps are in the app')
        await tap(A, '.sheet [data-act=sc-test]') if await A.locator('.sheet [data-act=sc-test]').count() else await tap(A, '[data-act=sc-test]')
        n, pl = payload((await A.evaluate('window.__urls'))[-1])
        check(len(pl['alarms']) == 1 and pl['alarms'][0]['label'] == 'Pepper Meds: test' and re.match(r'1:0[3-5] PM$', pl['alarms'][0]['time']), 'E2 the test makes one alarm 2 minutes ahead: %s' % pl['alarms'])
        await A.evaluate("window.__setHidden(true)"); await A.evaluate("window.__setHidden(false)"); await settle(A)
        check('Did it work?' in await sheet(A), 'E3 coming back asks whether the test alarm showed up')
        await tap(A, '[data-act=sc-yes]'); await settle(A)
        n, pl = payload((await A.evaluate('window.__urls'))[-1])
        check([a['label'] for a in pl['alarms']] == ['Pepper Meds: Med A', 'Pepper Meds: Med A'] and [a['time'] for a in pl['alarms']] == ['10:00 PM', '10:00 AM'], 'E4 then sets Robin\'s own alarms: %s' % [(a['time'], a['label']) for a in pl['alarms']])
        await A.check('[data-ring=avaprof]'); await settle(A)
        n, pl = payload((await A.evaluate('window.__urls'))[-1])
        check('Pepper Meds: Ava, Med C' in [a['label'] for a in pl['alarms']], 'E5 a caregiver can add the dependent\'s alarms: %s' % [a['label'] for a in pl['alarms']])
        # Alarms are optional: one med, or the whole phone (Dec 8)
        await A.evaluate("(() => { const m = window.__mt; m.S.profileId = m.S.profiles.find(p => p.owner === m.S.viewer).id; m.S.tab = 'setup'; m.render(); })()")
        await tap(A, '[data-act=edit-med][data-id=a]')
        check(await A.locator('[data-dalarm]').count() == 1 and await A.locator('[data-dalarm]').is_checked(), 'E6 a med\'s editor has Ring an alarm, ticked')
        await A.uncheck('[data-dalarm]'); await tap(A, '[data-act=save-med]'); await settle(A)
        n, pl = payload((await A.evaluate('window.__urls'))[-1])
        labels = [a['label'] for a in pl['alarms']]
        check(not any('Med A' in l for l in labels) and any('Ava' in l for l in labels), 'E7 Med A\'s alarm is gone, Ava\'s stay: %s' % labels)
        tv = await A.evaluate("(() => { const m = window.__mt; m.S.tab = 'today'; m.render(); return document.querySelector('#view').textContent; })()")
        check('no alarm' in tv, 'E8 Today marks Med A no alarm')
        await A.evaluate("(() => { const m = window.__mt; m.S.tab = 'setup'; m.render(); })()")
        await A.uncheck('[data-scalarms]'); await settle(A)
        n, pl = payload((await A.evaluate('window.__urls'))[-1])
        check(pl['alarms'] == [] and await A.evaluate('window.__mt.LIVE.texts') and not await A.evaluate('window.__mt.LIVE.alarms'), 'E9 all alarms off on this phone: none set, texts still on')
        check('Alarms are off' in await toast(A) and await A.locator('[data-ring]').count() == 0, 'E10 says so, and hides Also ring here for')
        await A.check('[data-scalarms]'); await settle(A)
        n, pl = payload((await A.evaluate('window.__urls'))[-1])
        check(any('Ava' in a['label'] for a in pl['alarms']), 'E11 back on: alarms set again')
        await tap(A, '[data-act=sc-off]'); await settle(A)
        n, pl = payload((await A.evaluate('window.__urls'))[-1])
        check(pl['alarms'] == [] and 'Show me how' in await view(A), 'E12 Stop using the Shortcut clears its alarms')

        # ---- Import from the Med setup tab ----
        await A.evaluate("(() => { const m = window.__mt; m.S.profileId = 'avaprof'; m.S.tab = 'setup'; m.render(); })()")
        await tap(A, '[data-act=import-open]'); await tap(A, '[data-act=import-sheet]'); await settle(A, 500)
        check('Vitamin V' in await A.evaluate("document.querySelector('#imptext').value"), 'F1 Read the Med setup tab fills the rows')
        await tap(A, '[data-act=import-check]')
        check('Vitamin V' in await sheet(A), 'F2 the preview lists the med from the Sheet')
        await tap(A, '[data-act=sheet-close]')

        # ---- Schedule email through the script ----
        before = len(state()['mail'])
        await tap(A, '[data-act=tab][data-tab=today]')
        await A.evaluate("(() => { const m = window.__mt; m.S.profileId = 'avaprof'; m.render(); })()")
        await tap(A, '[data-act=sched-open]')
        await tap(A, '[data-act=sched-send]'); await settle(A, 500)
        mail = state()['mail']
        check(len(mail) == before + 1 and mail[-1]['to'] == 'robin@example.com' and 'Ava' in mail[-1]['subject'], 'G1 Send emails the schedule from the family Gmail')
        check('Schedule sent to robin@example.com' in await toast(A), 'G2 and says so')

        # ---- Late-dose email from the script's timed job ----
        fake_post('/clock', {'t': T0 + (12 * 60 + 5 + 9 * 60) * 60 * 1000})  # 9:00 PM + 5 min + 9 h... set to 9:40 PM below
        fake_post('/clock', {'t': T0 + (12 * 60 + 45) * 60 * 1000})  # 9:40 PM
        fake_post('/run/checkLate')
        late = [m for m in state()['mail'] if 'is late' in m['subject']]
        check(len(late) == 1 and late[0]['subject'] == 'Ava: Med C is late' and 'robin@example.com' in late[0]['to'] and 'sam@example.com' in late[0]['to'], 'H1 a late dose emails the caregivers: %s' % [m['subject'] for m in late])

        # ---- A third phone joins by pasting the link; a new code cuts off old links ----
        cc, C = await phone(b)
        await C.goto(URL); await asyncio.sleep(0.4)
        check('Joining your family?' in await view(C), 'J1 the first screen offers to paste a setup link')
        await C.fill('#joinlink', 'not a link'); await tap(C, '[data-act=join-paste]')
        check('does not look like a setup link' in await view(C), 'J2 a bad paste is explained')
        await C.fill('#joinlink', sam_link); await tap(C, '[data-act=join-paste]'); await settle(C); await settle(C)
        check(await S(C, 'S.viewer') == 'sam' and await S(C, "S.profiles.some(p => p.id === 'avaprof')") and await S(C, "S.profiles.some(p => p.owner === 'sam' && !p.shareWith.length)"), 'J3 pasted link joins as Sam, with Ava and a private profile of his own')
        await A.evaluate("(() => { const m = window.__mt; m.S.tab = 'setup'; m.render(); })()")
        await tap(A, '[data-act=code-new]'); await tap(A, '[data-act=code-new-yes]'); await settle(A, 500)
        check(state()['props']['code'] == await S(A, 'S.family.code'), 'J4 a new code goes to the script')
        await C.evaluate("window.__setHidden(true)"); await C.evaluate("window.__setHidden(false)"); await settle(C)
        check('needs a new setup link' in await view(C), 'J5 a phone on the old code says it needs a new link')

        # ---- Joining on a phone that already has data asks first ----
        await A.evaluate("(() => { const m = window.__mt; m.S.tab = 'setup'; m.render(); })()")
        await tap(A, '[data-act=join-link][data-id=sam]')
        new_link = (await A.evaluate("document.querySelector('#copytext').value")).replace('https://pepperscot-hub.github.io/Med_Tracker/', URL)
        await tap(A, '[data-act=sheet-close]')
        await C.goto(new_link); await settle(C)
        check('Join the family on this phone?' in await sheet(C), 'K1 a phone with data asks before joining')
        await tap(C, '[data-act=join-yes]'); await settle(C); await settle(C)
        check(await S(C, 'S.viewer') == 'sam' and not await S(C, 'S.link.bad'), 'K2 joined again with the new link')

        # ---- Offline: changes wait ----
        OFF['v'] = True
        await tap(A, '[data-act=sync-now]'); await settle(A, 500); await asyncio.sleep(0.5)
        check('Could not reach the family Sheet' in await toast(A) or 'Could not reach' in await view(A), 'L1 offline is explained')
        OFF['v'] = False
        await tap(A, '[data-act=sync-now]'); await settle(A, 500)
        check('In step with the family Sheet' in await view(A), 'L2 back in step once online')

        for nm, pg in (('A', A), ('B', B), ('C', C)):
            hosts = sorted(h for h in pg.hosts if h not in ('localhost:8775', 'script.google.com'))
            check(not pg.errs and not hosts, 'Z%s no page errors and no other sites: %s %s' % (nm, pg.errs[:3], hosts))
        await b.close()
    fake.terminate()
    print('\n%d of %d checks passed' % (sum(1 for ok, _ in R if ok), len(R)))

try:
    asyncio.run(main())
finally:
    fake.terminate()
