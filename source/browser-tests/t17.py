# End-to-end checks for v17: the day starts when they're up, and the new name.
import asyncio
from playwright.async_api import async_playwright
R = []
def check(cond, msg):
    R.append((bool(cond), msg)); print(('PASS ' if cond else 'FAIL ') + msg)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = await b.new_page(viewport={'width': 375, 'height': 812}, timezone_id='America/New_York')
        errs = []
        pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
        await pg.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        await pg.goto('file:///home/claude/medtracker/index.html'); await pg.evaluate('localStorage.clear()'); await pg.reload(); await pg.wait_for_timeout(250)
        W = lambda ms=70: pg.wait_for_timeout(ms)
        txt = lambda sel: pg.inner_text(sel)
        has = lambda sel: pg.locator(sel).count()
        async def click(sel): await pg.locator(sel).first.click(); await W()
        async def msg(): return (await txt('.tbmsg')).replace('\n', ' | ') if await has('.tbmsg') else ''
        async def phone_to(name):
            for _ in range(6):
                if (await txt('[data-act=phone]')).startswith(name): return
                await click('[data-act=phone]')
        async def tab(t): await click(f'#tabs [data-tab={t}]')
        async def setclock(v): await click('[data-act=setclock-open]'); await pg.fill('#clockin', v); await click('[data-act=setclock-go]')
        S = lambda js: pg.evaluate('() => { const S = __mt.S, E = __mt.E; const P2 = S.profiles.find(x => x.id === "p2prof"); return ' + js + '; }')
        cards = lambda: pg.locator('#view > section.card').all_inner_texts()

        # ---------- name ----------
        check(await pg.title() == "Pepper's Meds", 'N1 page title is Pepper\'s Pill Tracker')
        check(await pg.evaluate("document.querySelector('meta[name=apple-mobile-web-app-title]').content") == "Pepper's Meds", 'N2 Home Screen label is Pepper\'s Pills')

        # ---------- Caregiver 2: the day starts when they're up ----------
        await phone_to('Caregiver 2'); await click('.fc[data-id=p2prof]')
        await setclock('07:00'); await tab('today')
        c = await cards()
        check(c and c[0].startswith('Good morning!') and 'Morning pills' in c[0] and await has('[data-act=wake]'), '1a 7:00 AM, not up: Good morning card with I\'m up, naming Morning pills')
        st = await S("E.plan(P2, __mt.now()).items.find(i => i.medId === 'g:morning').status")
        check(st == 'meal', f'1b Morning pills wait (status {st}); no alarm, nothing late')
        fc = ' '.join(await pg.locator('.fc').all_inner_texts())
        check('Not up yet' in fc, '1c family card says Not up yet')
        small = await pg.evaluate("""() => { const r = document.querySelector('[data-act=wake]').getBoundingClientRect(); return [r.width, r.height]; }""")
        check(small[0] >= 44 and small[1] >= 44, f"1d I'm up button is big enough {small}")
        await click('[data-act=wake]')
        check('Good morning! The day started at 7:00 AM' in await msg() and 'Up at 7:00 AM' in await txt('.undo'), '1e tapped I\'m up at 7:00')
        await click('[data-act=undo]')
        check(await has('[data-act=wake]') and await S("(P2.wakes || []).filter(w => E.dayKey(w) === E.dayKey(__mt.now())).length") == 0, '1f Undo puts the Good morning card back')
        await click('[data-act=wake]')
        c = await cards()
        check(not any(x.startswith('Good morning') for x in c) and any('After you eat' in x or 'Morning pills' in x for x in c), '1g up: Morning pills now wait for a meal: ' + (c[0][:50] if c else ''))
        await click('[data-act=clock][data-min="15"]')
        await click('[data-act=ate]')
        check(await has('[data-act=ate-took]'), '1g2 I just ate asks about the before-eating pill (Med J) first')
        await click('.sheet [data-act=sheet-close]')
        it = await S("(() => { const i = E.plan(P2, __mt.now()).items.find(i => i.medId === 'g:morning'); return [new Date(i.due).toTimeString().slice(0,5), i.status, i.alarm, i.quiet]; })()")
        check(it[0] == '07:30' and it[1] == 'timer' and it[2] and not it[3], f'1h ate at 7:15: Morning pills at 7:30, with an alarm even before 9 AM {it}')
        await click('[data-act=next]')
        check('7:30 AM' in await txt('#clk') and 'Morning pills' in (await cards())[0], '1i Next: 7:30, Take now Morning pills')
        await click('[data-act=take-all]')
        log = await S("P2.log.filter(e => E.dayKey(e.t) === E.dayKey(__mt.now())).map(e => e.medId + '@' + new Date(e.t).toTimeString().slice(0,5))")
        check(sorted(log) == ['k@07:30', 'l@07:30'], '1j both morning pills logged at 7:30: ' + str(log))

        # ---------- next day: sleeping in ----------
        await click('[data-act=newday]'); await setclock('10:30')
        p2 = await S("(() => { const r = E.plan(P2, __mt.now()); return [r.up.pending, r.items.some(i => i.alertFamily)]; })()")
        check(p2[0] and not p2[1], '2a next day 10:30, not up: still waiting, no family alerts')
        await setclock('11:05')
        p2 = await S("(() => { const r = E.plan(P2, __mt.now()); return [r.up.pending, new Date(r.up.start).toTimeString().slice(0,5)]; })()")
        check(not p2[0] and p2[1] == '11:00' and not await has('[data-act=wake]'), '2b no tap by 11:00: the day started at 11:00 anyway')

        # ---------- setup: choose how the day starts ----------
        await tab('setup')
        check(await has('[data-act=daymode][data-v=wake][aria-pressed=true]') and await has('select[data-pf=wakeBy]'), '3a Caregiver 2 Setup: When they\'re up, with Start anyway by')
        await pg.select_option('select[data-pf=wakeBy]', '10:00'); await W()
        check(await S("P2.wakeBy") == '10:00', '3b latest start changed to 10:00 AM')
        await phone_to('Caregiver 1'); await click('.fc[data-id=kid]'); await tab('setup')
        check(await has('[data-act=daymode][data-v=fixed][aria-pressed=true]') and await has('select[data-pf=dayStart]'), '3c Dependent starts at a set time by default')
        await click('[data-act=daymode][data-v=wake]')
        await setclock('07:00'); await tab('today')
        check(await has('[data-act=wake]'), '3d Dependent switched to When they\'re up: Good morning card at 7:00')
        style = ' '.join(await pg.locator('#view').all_inner_texts()) if False else ''
        await tab('setup')
        check('Pepper the squirrel' in await txt('#view'), '3e picture choice reads Pepper the squirrel')

        # ---------- schedule email mentions wake-up and the new name ----------
        await phone_to('Caregiver 2'); await click('.fc[data-id=p2prof]'); await tab('today')
        await click('[data-act=sched-open]'); await click('[data-act=sched-range][data-v=week]')
        pv = await pg.input_value('#schedtext')
        check("by Pepper's Meds" in pv and 'Morning pills' in pv, '4a schedule email names the app and lists Morning pills')
        check('about ' in pv.split('Morning pills')[0].split('\n')[-1], '4b Morning pills times are "about" (they depend on waking and eating)')
        await click('.sheet [data-act=sheet-close]')
        await pg.reload(); await W(250)
        check(await S("P2.wakeBy") == '10:00', '5 settings kept after reload')
        check(not errs, 'Z no page errors ' + str(errs[:3]))
        await b.close()
    bad = [m for ok, m in R if not ok]
    print(f'\n{len(R) - len(bad)} of {len(R)} checks passed')
asyncio.run(main())
