# Stage 1 real-app checks (dist/ build): first open, real clock, no test parts, data safety, backup,
# offline use and the update prompt. Serves the build at /Med_Tracker/ like GitHub Pages does.
import asyncio, json, os, re, shutil, threading, functools, http.server
from playwright.async_api import async_playwright

R = []
def check(cond, msg):
    R.append((bool(cond), msg)); print(('PASS ' if cond else 'FAIL ') + msg)

SITE = '/tmp/site'; APP = SITE + '/Med_Tracker'
def publish():
    shutil.rmtree(SITE, ignore_errors=True); shutil.copytree('/home/claude/medtracker/dist', APP)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def serve():
    h = functools.partial(Quiet, directory=SITE)
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8765), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start(); return srv
URL = 'http://localhost:8765/Med_Tracker/'
VER = re.search(r"const VERSION = PROD \? '([^']+)'", open('/home/claude/medtracker/dist/index.html').read()).group(1)
NEW = VER + '.9'
STANDALONE = "Object.defineProperty(navigator, 'standalone', { get: () => true });"
HIDDEN = "let __h = false; Object.defineProperty(document, 'hidden', { get: () => __h }); window.__setHidden = v => { __h = v; document.dispatchEvent(new Event('visibilitychange')); };"

async def newpage(b, standalone=False, clock=None, width=390, sw=False):
    ctx = await b.new_context(viewport={'width': width, 'height': 844}, timezone_id='America/New_York', service_workers='allow' if sw else 'block')
    pg = await ctx.new_page()
    pg.errs = []; pg.reqs = []
    pg.on('pageerror', lambda e: pg.errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: pg.errs.append('console: ' + m.text) if m.type == 'error' else None)
    pg.on('request', lambda r: pg.reqs.append(r.url))
    if standalone: await pg.add_init_script(STANDALONE)
    await pg.add_init_script(HIDDEN)
    if clock: await pg.clock.install(time=clock)
    return ctx, pg

async def main():
    publish(); srv = serve()
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        txt = lambda pg, sel: pg.inner_text(sel)
        has = lambda pg, sel: pg.locator(sel).count()
        async def click(pg, sel): await pg.locator(sel).first.click(); await pg.wait_for_timeout(60)
        S = lambda pg, js: pg.evaluate('() => { const S = __mt.S, E = __mt.E; return ' + js + '; }')
        allerrs = []

        # ---------- A. First open in Safari ----------
        ctx, pg = await newpage(b, clock='2026-12-07T08:50:00-05:00')
        await pg.goto(URL); await pg.wait_for_timeout(200)
        check('Home Screen first' in await txt(pg, '#view'), 'A1 first open in Safari: asks to add to Home Screen first')
        check(not await has(pg, '#testbar') and not await has(pg, '.notes'), 'A2 no test bar and no test notes in the real app')
        check(await txt(pg, '#tabs') == '', 'A3 no tabs before setup')
        check(await pg.evaluate('__mt.PROD') and await pg.evaluate('__mt.VERSION') == VER, f'A4 build is the real app, version {VER}')
        await click(pg, '[data-act=install-skip]')
        check(await has(pg, '#wname'), 'A5 "continue in Safari" goes to the name screen')
        await click(pg, '[data-act=welcome-go]')
        check('Type your first name' in await txt(pg, '#view'), 'A6 empty name is refused with a message')
        await pg.fill('#wname', 'Alex'); await click(pg, '[data-act=welcome-go]')
        st = await S(pg, '({ n: S.people.length, name: S.people[0].name, viewer: S.viewer === S.people[0].id, prof: S.profiles.length, priv: !S.profiles[0].shareWith.length, style: S.profiles[0].style, tab: S.tab })')
        check(st == {'n': 1, 'name': 'Alex', 'viewer': True, 'prof': 1, 'priv': True, 'style': 'ring', 'tab': 'setup'}, f'A7 "Alex" creates one grown-up, private profile, opens Setup {st}')
        check('Hi Alex' in await txt(pg, '#toastbox'), 'A8 greeting shows as a toast above the tabs')
        raw = await pg.evaluate("JSON.parse(localStorage.getItem('peppers-med-tracker'))")
        check(raw and raw['app'] == 'ppt' and raw['dv'] == 1 and raw['appVer'] == VER, 'A9 saved under the permanent key with data version 1')
        sv = await txt(pg, '#view')
        check('Backup' in sv and 'Erase everything on this phone' in sv and 'Check for an update' in sv, 'A10 Setup has Backup and About sections')
        check('Family code' not in sv and 'setup link' not in sv.lower(), 'A11 no family code or setup links yet')
        check('start once the family Google Sheet' in sv and 'Send a weekly summary' not in sv, 'A12 weekly email says it starts with the Sheet; no send switch')
        check('sharing with other phones starts once the family google sheet is connected' in sv.lower(), 'A13 sharing explained as later')
        hosts = {re.sub(r'^https?://([^/]+)/.*$', r'\1', u) for u in pg.reqs if u.startswith('http')}
        check(hosts == {'localhost:8765'}, f'A14 no requests to any other site (fonts, trackers): {hosts}')
        allerrs += pg.errs; await ctx.close()

        # ---------- B. Real clock on the Home Screen ----------
        ctx, pg = await newpage(b, standalone=True, clock='2026-12-07T08:50:00-05:00')
        await pg.goto(URL); await pg.wait_for_timeout(150)
        check(await has(pg, '#wname') and 'Home Screen first' not in await txt(pg, '#view'), 'B1 opened from the Home Screen: goes straight to the name screen')
        await pg.fill('#wname', 'Alex'); await click(pg, '[data-act=welcome-go]')
        # add a med through the editor
        await click(pg, '[data-act=add-med]'); await pg.fill('[data-df=name]', 'Vitamin D'); await click(pg, '[data-act=save-med]')
        check(await S(pg, 'S.profiles[0].meds.map(m => m.name).join()') == 'Vitamin D', 'B2 a med added in the editor is saved')
        await S(pg, "(S.profiles[0].meds.push({ id: 'fx', name: 'Morning med', qty: 1, dose: 'tablet', color: '#2f6fd6', shape: 'round', freq: { type: 'fixed', times: ['09:00'] }, strict: true, canSkip: true }), S.profiles[0].meds = S.profiles[0].meds.filter(m => m.id === 'fx'), __mt.save(), __mt.render(), 1)")
        await click(pg, '#tabs [data-tab=today]')
        v = await txt(pg, '#view')
        check('9:00 AM' in v and 'alarm set' not in v and 'Next up' in v, 'B3 Next up 9:00 AM, and no "alarm set" (no alarms in stage 1)')
        check('No alarms on this phone yet' in v, 'B4 a note says there are no alarms yet')
        check(not await has(pg, '[data-act=mute-open]'), 'B5 no Pause alarms button without alarms')
        cd1 = await txt(pg, '[data-cd][data-f=in]')
        await pg.clock.run_for(3 * 60 * 1000); await pg.wait_for_timeout(50)
        cd2 = await txt(pg, '[data-cd][data-f=in]')
        check(cd1 == 'in 10 min' and cd2 == 'in 7 min', f'B6 the "in 10 min" countdown keeps time on its own ({cd1} -> {cd2})')
        await pg.clock.run_for(7 * 60 * 1000 + 2000); await pg.wait_for_timeout(50)
        v = await txt(pg, '#view')
        check('Take now' in v or 'It is time' in v, 'B7 at 9:00 the dose comes up by itself, no tap needed')
        await pg.clock.run_for(31 * 60 * 1000); await pg.wait_for_timeout(50)
        v = await txt(pg, '#view')
        check('min late' in v and 'Family gets a heads-up' not in v, 'B8 past the 30-minute window it shows late, with no family heads-up claim')
        await pg.evaluate('__setHidden(true)'); await pg.clock.run_for(10 * 60 * 1000);
        tag_hidden = await txt(pg, '.tag.late')
        await pg.evaluate('__setHidden(false)'); await pg.wait_for_timeout(50)
        tag_back = await txt(pg, '.tag.late')
        check(tag_hidden == '31 min late' and tag_back == '41 min late', f'B9 no work while the app is hidden; redraws on return ({tag_hidden} -> {tag_back})')
        await click(pg, '[data-act=take-all]')
        t = await txt(pg, '#toastbox')
        check('Logged Morning med' in t and 'Text to' not in t, 'B10 logging shows a toast with no text-message claim')
        check(await has(pg, '.undo [data-act=undo]'), 'B11 Undo shows after a tap')
        await pg.clock.run_for(11 * 60 * 1000); await pg.wait_for_timeout(50)
        check(not await has(pg, '.undo [data-act=undo]'), 'B12 Undo goes away after 10 minutes')
        await click(pg, '[data-act=noalarm-ok]')
        await pg.reload(); await pg.wait_for_timeout(150)
        check('No alarms yet' not in await txt(pg, '#view') and await S(pg, 'S.profiles[0].log.length') == 1, 'B13 after reopening: data kept, "Got it" remembered')
        # midnight: a 9 PM dose nobody took becomes missed by itself
        await S(pg, "(S.profiles[0].meds[0].freq.times = ['09:00', '21:00'], __mt.save(), __mt.render(), 1)")
        await pg.clock.run_for((15 * 60 + 5) * 60 * 1000); await pg.wait_for_timeout(80)
        miss = await S(pg, "S.profiles[0].log.filter(e => e.kind === 'missed').length")
        check(miss == 1 and 'Next up' in await txt(pg, '#view'), f'B14 after midnight the untaken 9 PM dose is logged missed on its own ({miss})')
        await click(pg, '#tabs [data-tab=week]')
        check(await has(pg, '.dot.missed') and 'made-up' not in await txt(pg, '#view'), 'B15 Week shows the missed dose and no test-data wording')
        allerrs += pg.errs; await ctx.close()

        # ---------- C. Data safety ----------
        ctx, pg = await newpage(b, standalone=True, clock='2026-12-07T10:00:00-05:00')
        await pg.goto(URL)
        old = {'app': 'ppt', 'v': 4, 'appVer': '0.9', 'viewer': 'u1', 'profileId': 'u1prof', 'tab': 'today', 'people': [{'id': 'u1', 'name': 'Alex'}],
               'profiles': [{'id': 'u1prof', 'name': 'Alex', 'owner': 'u1', 'style': 'ring', 'alarmStart': '09:00', 'alarmEnd': '24:00', 'graceMin': 30,
                             'meds': [{'id': 'a', 'name': 'Old med', 'qty': 1, 'dose': 'tablet', 'color': '#2f6fd6', 'shape': 'round', 'freq': {'type': 'daily', 'count': 1}, 'strict': False, 'canSkip': True}]}]}
        await pg.evaluate('o => { localStorage.clear(); localStorage.setItem("peppers-med-tracker", JSON.stringify(o)); }', old)
        await pg.reload(); await pg.wait_for_timeout(150)
        mig = await S(pg, '({ dv: S.dv, arrays: ["log", "meals", "groups", "shareWith", "textTo"].every(k => Array.isArray(S.profiles[0][k])), med: S.profiles[0].meds[0].name })')
        keys = await pg.evaluate('Object.keys(localStorage)')
        copy = [k for k in keys if k.startswith('peppers-med-tracker-copy-') and k.endswith('before-0.9')]
        check(mig == {'dv': 1, 'arrays': True, 'med': 'Old med'}, f'C1 older data is upgraded in place, nothing lost {mig}')
        check(len(copy) == 1 and json.loads(await pg.evaluate('k => localStorage.getItem(k)', copy[0])) == old, 'C2 an exact copy of the old data is kept before upgrading')
        check('Old med' in await txt(pg, '#view'), 'C3 the upgraded data shows on Today')
        for ver in ['0.1', '0.2', '0.3', '0.4']:
            await pg.evaluate('v => { const s = JSON.parse(localStorage.getItem("peppers-med-tracker")); s.appVer = v; localStorage.setItem("peppers-med-tracker", JSON.stringify(s)); }', ver)
            await pg.reload(); await pg.wait_for_timeout(60)
        ncopies = len([k for k in await pg.evaluate('Object.keys(localStorage)') if k.startswith('peppers-med-tracker-copy-')])
        check(ncopies == 3, f'C4 only the 3 newest safety copies are kept ({ncopies})')
        # unreadable data is set aside, never overwritten
        await pg.evaluate('() => { localStorage.clear(); localStorage.setItem("peppers-med-tracker", "{broken"); }')
        await pg.reload(); await pg.wait_for_timeout(100)
        un = [k for k in await pg.evaluate('Object.keys(localStorage)') if 'unreadable' in k]
        check(await has(pg, '#wname') and len(un) == 1 and await pg.evaluate('k => localStorage.getItem(k)', un[0]) == '{broken', 'C5 data it cannot read is set aside untouched, then it starts fresh')
        # backup round trip through the screens
        await pg.fill('#wname', 'Alex'); await click(pg, '[data-act=welcome-go]')
        await S(pg, "(S.profiles[0].meds.push({ id: 'b1', name: 'Backup med', qty: 2, dose: 'tablet', color: '#2f6fd6', shape: 'round', freq: { type: 'daily', count: 1 }, strict: false, canSkip: true }), S.profiles[0].log.push({ medId: 'b1', kind: 'taken', t: Date.now() - 3600000, due: Date.now() - 3600000, by: S.viewer }), __mt.save(), 1)")
        bk = await pg.evaluate('__mt.backupText()')
        await S(pg, "(S.profiles[0].meds = [], S.profiles[0].log = [], __mt.save(), __mt.render(), 1)")
        await click(pg, '#tabs [data-tab=setup]'); await click(pg, '[data-act=backup-open]')
        await pg.fill('#bktext', 'hello'); await click(pg, '[data-act=restore-check]')
        check('not a Pepper' in await txt(pg, '.sheet'), 'C6 restore refuses text that is not a backup')
        newer = json.loads(bk); newer['dv'] = 99
        await pg.fill('#bktext', json.dumps(newer)); await click(pg, '[data-act=restore-check]')
        check('newer version' in await txt(pg, '.sheet'), 'C7 restore refuses a backup from a newer version, and says to update first')
        await pg.fill('#bktext', bk); await click(pg, '[data-act=restore-check]')
        sh = await txt(pg, '.sheet')
        check('Alex, 1 medication, 1 dose taken' in sh and 'replaces everything' in sh, 'C8 restore shows what is in the backup before replacing')
        await click(pg, '[data-act=restore-go]')
        after = await S(pg, '({ med: S.profiles[0].meds.map(m => m.name).join(), log: S.profiles[0].log.length })')
        keys = await pg.evaluate('Object.keys(localStorage)')
        check(after == {'med': 'Backup med', 'log': 1} and any(k.endswith('before-restore') for k in keys), f'C9 restore brings the data back and keeps a copy of what was there {after}')
        # backup file through the file picker
        open('/tmp/bk.json', 'w').write(bk)
        await S(pg, "(S.profiles[0].meds = [], __mt.save(), __mt.render(), 1)")
        await click(pg, '#tabs [data-tab=setup]'); await click(pg, '[data-act=backup-open]')
        await pg.set_input_files('#bkfile', '/tmp/bk.json'); await click(pg, '[data-act=restore-check]'); await pg.wait_for_timeout(100)
        check('1 medication' in await txt(pg, '.sheet'), 'C10 restore reads a backup file picked from Files')
        await click(pg, '[data-act=sheet-close]')
        # Save a backup (download on a laptop; the iPhone uses the share sheet)
        async with pg.expect_download() as dl: await click(pg, '[data-act=backup-save]')
        d = await dl.value
        check(re.match(r'peppers-meds-backup-2026-12-07\.json', d.suggested_filename) and 'Last backup: Mon, Dec 7' in await txt(pg, '#view'), f'C11 Save a backup makes a dated file and notes the time ({d.suggested_filename})')
        # save failure is reported, not silent
        await pg.evaluate("() => { Storage.prototype.setItem = function () { throw new Error('QuotaExceededError'); }; }")
        await click(pg, '[data-act=style][data-v=squirrel]')
        check('Could not save' in await txt(pg, '#toastbox'), 'C12 a failed save is reported on screen')
        await pg.reload(); await pg.wait_for_timeout(100)
        await click(pg, '#tabs [data-tab=setup]'); await click(pg, '[data-act=erase]')
        check('cannot be undone' in await txt(pg, '.sheet'), 'C13 erase asks first')
        await click(pg, '[data-act=erase-yes]')
        left = [k for k in await pg.evaluate('Object.keys(localStorage)') if k.startswith('peppers-med-tracker')]
        check(await has(pg, '#wname') and left == [], f'C14 erase removes everything, copies too, and starts fresh {left}')
        allerrs += pg.errs; await ctx.close()

        # ---------- D. Offline and updates (service worker) ----------
        publish()
        ctx, pg = await newpage(b, standalone=True, sw=True)
        await pg.goto(URL); await pg.wait_for_timeout(300)
        await pg.evaluate('navigator.serviceWorker.ready.then(() => 1)')
        await pg.fill('#wname', 'Alex'); await click(pg, '[data-act=welcome-go]')
        await S(pg, "(S.profiles[0].meds.push({ id: 'o1', name: 'Offline med', qty: 1, dose: 'tablet', color: '#2f6fd6', shape: 'round', freq: { type: 'daily', count: 1 }, strict: false, canSkip: true }), __mt.save(), 1)")
        await pg.reload(); await pg.wait_for_timeout(300)
        check(await pg.evaluate('!!navigator.serviceWorker.controller'), 'D1 the app installs its offline copy')
        await ctx.set_offline(True)
        await pg.reload(); await pg.wait_for_timeout(300)
        check('Offline med' in await txt(pg, '#view') and await S(pg, 'S.people[0].name') == 'Alex', 'D2 with no signal the app still opens, with its data')
        await ctx.set_offline(False)
        # publish a new version
        h = re.sub(r"const VERSION = PROD \? '[^']+'", "const VERSION = PROD ? '" + NEW + "'", open(APP + '/index.html').read())
        open(APP + '/index.html', 'w').write(h)
        s2 = re.sub(r"const BUILD = '[^']+'", "const BUILD = 'next-test'", open(APP + '/sw.js').read()); open(APP + '/sw.js', 'w').write(s2)
        await click(pg, '#tabs [data-tab=setup]'); await click(pg, '[data-act=update-check]')
        await pg.wait_for_selector('#updbox .upd', timeout=10000)
        check('A new version is ready' in await txt(pg, '#updbox'), 'D3 a new version shows an Update button')
        check('Offline med' in await S(pg, 'S.profiles[0].meds.map(m => m.name).join()'), 'D4 nothing changes until Update is tapped')
        async with pg.expect_navigation(): await click(pg, '[data-act=update-go]')
        await pg.wait_for_timeout(400)
        check(await pg.evaluate('__mt.VERSION') == NEW, 'D5 Update loads the new version')
        st = await S(pg, '({ name: S.people[0].name, med: S.profiles[0].meds.map(m => m.name).join(), ver: S.appVer })')
        keys = await pg.evaluate('Object.keys(localStorage)')
        check(st == {'name': 'Alex', 'med': 'Offline med', 'ver': NEW}, f'D6 after the update all data is still there {st}')
        check(any(k.endswith('before-update') for k in keys) and any(k.endswith('before-' + VER) for k in keys), 'D7 safety copies were kept before the update')
        await ctx.set_offline(True); await pg.reload(); await pg.wait_for_timeout(300)
        check(await pg.evaluate('__mt.VERSION') == NEW and 'Offline med' in await txt(pg, '#view'), 'D8 the new version works offline too')
        allerrs += pg.errs; await ctx.close()

        # ---------- E. Fit on small phones ----------
        ctx, pg = await newpage(b, clock='2026-12-07T09:30:00-05:00', width=360)
        await pg.goto(URL); await pg.wait_for_timeout(150)
        async def small_targets():
            return await pg.evaluate("""() => [...document.querySelectorAll('button, input, select, textarea, [data-act]')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).visibility !== 'hidden' && r.height < 44 && !e.closest('.it') && e.tagName !== 'DETAILS'; }).map(e => (e.dataset.act || e.id || e.tagName) + ':' + Math.round(e.getBoundingClientRect().height))""")
        bad = await small_targets(); wide = await pg.evaluate('document.documentElement.scrollWidth > innerWidth')
        check(not bad and not wide, f'E1 install screen: every button 44+ tall, no sideways scroll {bad}')
        await click(pg, '[data-act=install-skip]'); bad = await small_targets()
        check(not bad, f'E2 name screen: every button 44+ tall {bad}')
        await pg.fill('#wname', 'A forty character name for a long test xx'); await click(pg, '[data-act=welcome-go]')
        bad = await small_targets(); wide = await pg.evaluate('document.documentElement.scrollWidth > innerWidth')
        check(not bad and not wide, f'E3 Setup with Backup and About: 44+ tall, no sideways scroll with a 40-character name {bad}')
        await click(pg, '[data-act=backup-open]'); bad = await small_targets()
        check(not bad, f'E4 restore sheet: 44+ tall {bad}')
        await click(pg, '[data-act=sheet-close]'); await click(pg, '[data-act=erase]'); bad = await small_targets()
        check(not bad, f'E5 erase sheet: 44+ tall {bad}')
        await pg.screenshot(path='/tmp/prod_erase.png')
        allerrs += pg.errs; await ctx.close()

        # ---------- F. Idle cost with the real clock ----------
        ctx, pg = await newpage(b, standalone=True)
        await pg.goto(URL); await pg.wait_for_timeout(150)
        await pg.fill('#wname', 'Alex'); await click(pg, '[data-act=welcome-go]')
        await S(pg, "(S.profiles[0].meds.push({ id: 'i1', name: 'Later med', qty: 1, dose: 'tablet', color: '#2f6fd6', shape: 'round', freq: { type: 'fixed', times: [new Date(Date.now() + 3 * 3600000).toTimeString().slice(0, 5)] }, strict: true, canSkip: true }), S.tab = 'today', __mt.save(), __mt.render(), 1)")
        cdp = await ctx.new_cdp_session(pg); await cdp.send('Performance.enable')
        m0 = {m['name']: m['value'] for m in (await cdp.send('Performance.getMetrics'))['metrics']}
        await pg.wait_for_timeout(30000)
        m1 = {m['name']: m['value'] for m in (await cdp.send('Performance.getMetrics'))['metrics']}
        js = (m1['ScriptDuration'] - m0['ScriptDuration']) * 1000; lay = (m1['LayoutCount'] - m0['LayoutCount'])
        check(js < 15, f'F1 30 seconds open and idle: {js:.1f} ms of script in total (one countdown update a minute at most)')
        print(f'   layouts during idle: {lay:.0f}')
        allerrs += pg.errs; await ctx.close()

        check(not allerrs, f'Z no page errors, console errors or blocked-content warnings {allerrs[:5]}')
        await b.close()
    srv.shutdown()
    n = sum(1 for ok, _ in R if ok); print(f'{n} of {len(R)} checks passed')

asyncio.run(main())
