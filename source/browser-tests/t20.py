# Real update test: install the published version (origin/main), add data, then publish the new build
# and check the phone's Update flow keeps everything and shows the new name.
import asyncio, functools, http.server, re, shutil, subprocess, threading
from playwright.async_api import async_playwright
R = []
def check(c, m): R.append(bool(c)); print(('PASS ' if c else 'FAIL ') + m)
SITE = '/tmp/site20'; APP = SITE + '/Med_Tracker'
shutil.rmtree(SITE, ignore_errors=True)
subprocess.run(['git', '-C', '/home/claude/med_tracker', 'worktree', 'remove', '--force', '/tmp/pub10'], capture_output=True)
FROM = subprocess.run(['git', '-C', '/home/claude/med_tracker', 'rev-parse', 'origin/main'], capture_output=True, text=True).stdout.strip()
subprocess.run(['git', '-C', '/home/claude/med_tracker', 'worktree', 'add', '--detach', '/tmp/pub10', FROM], check=True, capture_output=True)
VOLD = re.search(r"const VERSION = PROD \? '([^']+)'", open('/tmp/pub10/index.html').read()).group(1)
VNEW = re.search(r"const VERSION = PROD \? '([^']+)'", open('/home/claude/medtracker/dist/index.html').read()).group(1)
print('updating', VOLD, '->', VNEW)
shutil.copytree('/tmp/pub10', APP, ignore=shutil.ignore_patterns('.git', 'source'))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8767), functools.partial(Q, directory=SITE)); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = 'http://localhost:8767/Med_Tracker/'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, timezone_id='America/New_York', service_workers='allow')
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        await pg.add_init_script("Object.defineProperty(navigator, 'standalone', { get: () => true });")
        await pg.goto(URL); await pg.wait_for_timeout(300); await pg.evaluate('navigator.serviceWorker.ready.then(() => 1)')
        check(await pg.evaluate('__mt.VERSION') == VOLD, f'U1 the published {VOLD} is what the phone has now')
        await pg.fill('#wname', 'Alex'); await pg.click('[data-act=welcome-go]'); await pg.wait_for_timeout(80)
        await pg.evaluate("""() => { const S = __mt.S; S.profiles[0].meds.push({ id: 'm1', name: 'Test med', qty: 1, dose: 'tablet', color: '#2f6fd6', shape: 'round', freq: { type: 'daily', count: 2, minGapH: 4 }, strict: false, canSkip: true });
          S.profiles[0].log.push({ medId: 'm1', kind: 'taken', t: Date.now() - 600000, due: Date.now() - 600000, by: S.viewer }); S.noAlarmSeen = true; __mt.save(); }""")
        before = await pg.evaluate("localStorage.getItem('peppers-med-tracker')")
        await pg.reload(); await pg.wait_for_timeout(300)
        check(await pg.evaluate('!!navigator.serviceWorker.controller'), f'U2 {VOLD} is installed for offline use')
        # publish the new build over it
        for f in ['index.html', 'sw.js', 'manifest.webmanifest']: shutil.copy('/home/claude/medtracker/dist/' + f, APP + '/' + f)
        await pg.click('#tabs [data-tab=setup]'); await pg.click('[data-act=update-check]')
        await pg.wait_for_selector('#updbox .upd', timeout=10000)
        check('Your data stays' in await pg.inner_text('#updbox'), 'U3 the phone shows the Update button')
        async with pg.expect_navigation(): await pg.click('[data-act=update-go]')
        await pg.wait_for_timeout(400)
        check(await pg.evaluate('__mt.VERSION') == VNEW, f'U4 Update loads {VNEW}')
        check(await pg.title() == "Pepper's Meds" and await pg.evaluate("document.querySelector('meta[name=apple-mobile-web-app-title]').content") == "Pepper's Meds", "U5 the new name is Pepper's Meds")
        st = await pg.evaluate("() => { const S = __mt.S; return { name: S.people[0].name, med: S.profiles[0].meds.map(m => m.name).join(), log: S.profiles[0].log.length, seen: !!S.noAlarmSeen, ver: S.appVer }; }")
        check(st == {'name': 'Alex', 'med': 'Test med', 'log': 1, 'seen': True, 'ver': VNEW}, f'U6 every bit of data survived the update {st}')
        keys = await pg.evaluate('Object.keys(localStorage)')
        copies = [k for k in keys if k.startswith('peppers-med-tracker-copy-')]
        import json
        old = [json.loads(await pg.evaluate('k => localStorage.getItem(k)', k)) for k in copies if k.endswith('before-' + VOLD)]
        b0 = json.loads(before)
        same = lambda o: o['appVer'] == VOLD and o['people'] == b0['people'] and o['profiles'][0]['meds'] == b0['profiles'][0]['meds'] and o['profiles'][0]['log'] == b0['profiles'][0]['log']
        check(len(old) == 1 and same(old[0]), f'U7 a copy of the {VOLD} data, as {VOLD} left it, was kept ({len(copies)} copies)')
        await pg.click('#tabs [data-tab=setup]')
        check(f"Pepper's Meds {VNEW}" in await pg.inner_text('#view'), f"U8 Setup shows Pepper's Meds {VNEW}")
        await pg.click('#tabs [data-tab=today]'); await ctx.set_offline(True); await pg.reload(); await pg.wait_for_timeout(300)
        check(await pg.evaluate('__mt.VERSION') == VNEW and 'Test med' in await pg.inner_text('#view'), f'U9 {VNEW} opens offline with the data')
        check(not errs, f'U10 no errors {errs[:3]}')
        await b.close()
asyncio.run(main()); srv.shutdown()
subprocess.run(['git', '-C', '/home/claude/med_tracker', 'worktree', 'remove', '--force', '/tmp/pub10'], capture_output=True)
print(f'{sum(R)} of {len(R)} checks passed')
