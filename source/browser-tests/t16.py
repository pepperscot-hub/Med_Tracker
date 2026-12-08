# End-to-end checks for v16: catch up / override, schedule email, import from a sheet.
import asyncio, re
from playwright.async_api import async_playwright
R = []
def check(cond, msg):
    R.append((bool(cond), msg)); print(('PASS ' if cond else 'FAIL ') + msg)
HEAD = ['Person', 'Medication', 'Pills per dose', 'What it is', 'How often', 'Every (hours)', 'First dose at', 'Times a day', 'Hours apart', 'Set times', 'Meal times', 'Minutes before meal', 'Minutes after meal', 'Right before eating', 'Keep apart (hours)', 'Keep apart from', 'Strict', 'OK to skip', 'Max in 24 hours', 'Days', 'First day', 'Last day', 'Pills on hand', 'Warn at days left', 'Instructions', 'Color', 'Shape', 'Group']
def row(**k):
    m = {'person': 'Person', 'name': 'Medication', 'qty': 'Pills per dose', 'form': 'What it is', 'how': 'How often', 'hours': 'Every (hours)', 'times': 'Set times', 'count': 'Times a day', 'note': 'Instructions', 'color': 'Color', 'until': 'Last day', 'group': 'Group', 'strict': 'Strict', 'days': 'Days', 'max': 'Max in 24 hours'}
    d = {m[a]: v for a, v in k.items()}
    return '\t'.join(d.get(h, '') for h in HEAD)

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
        async def fold(k):
            if await has(f'details[data-fold={k}]:not([open])'): await click(f'details[data-fold={k}] > summary')
        async def tab(t): await click(f'#tabs [data-tab={t}]')
        async def setclock(v): await click('[data-act=setclock-open]'); await pg.fill('#clockin', v); await click('[data-act=setclock-go]')
        S = lambda js: pg.evaluate('() => { const S = __mt.S, E = __mt.E; return ' + js + '; }')
        kidlog = "__mt.S.profiles.find(x => x.id === 'kid').log.filter(e => E.dayKey(e.t) === E.dayKey(__mt.now()))"
        async def small_targets(scope):
            return await pg.evaluate("""(sc) => [...document.querySelectorAll(sc + ' button, ' + sc + ' input:not([type=checkbox]), ' + sc + ' select')].filter(e => e.offsetParent)
              .map(e => [e, e.getBoundingClientRect()]).filter(([e, r]) => r.height < 44 || r.width < 44).map(([e, r]) => (e.dataset.act || e.tagName) + ':' + Math.round(r.width) + 'x' + Math.round(r.height))""", scope)

        # ---------- 1. Forgot-to-log scenario: morning meds taken, nothing logged, Med D now on time ----------
        await setclock('11:15'); await tab('today')
        cards = ' '.join(await pg.locator('#view > section.card').all_inner_texts())
        check('late' in cards and await has('[data-act=catchup]'), '1a nothing logged by 11:15: Med E shows late and Catch up is offered')
        d_before = await S("E.plan(__mt.S.profiles.find(x => x.id === 'kid'), __mt.now()).items.find(i => i.medId === 'd')")
        check(d_before['status'] != 'due', f"1b the app thinks Med D is not due yet ({d_before['status']}, {d_before.get('why') or d_before.get('waitFor')})")
        await fold('coming')
        await click('[data-act=row][data-med=d]')
        check(await has('.sheet [data-act=takenow]'), '1c Med D sheet offers "Taking it now"')
        await click('.sheet [data-act=takenow]')
        rows = await pg.locator('.sheet .cu .nm').all_inner_texts()
        check(sorted(rows) == ['Med C', 'Med E'] and not await has('.sheet input[type=time]') and not await has('.sheet select'), f'1d asks only Yes or No for Med E and Med C, no times: {rows}')
        check('Before Med D: were these taken?' in await txt('.sheet') and 'Done. Med D taken now' in await txt('.sheet'), '1e question and button name Med D')
        small = await small_targets('.sheet')
        check(not small, '1f Yes/No buttons are 44 px or more ' + str(small))
        for i in range(len(rows)): await click(f'.sheet [data-act=cu-ans][data-i="{i}"][data-v=yes]')
        check(await pg.locator('.sheet [aria-pressed=true]').count() == 2, '1f2 both answers show as picked')
        await click('[data-act=catchup-go]')
        log = await S(kidlog + ".map(e => e.medId + '@' + new Date(e.t).toTimeString().slice(0,5) + (e.over ? '!' : ''))")
        check(sorted(log) == ['c@09:00', 'd@11:15', 'e@09:00'], '1g Yes to both: Med E 9:00, Med C 9:00 filled in, Med D now, no override needed: ' + str(log))
        items = await S("E.plan(__mt.S.profiles.find(x => x.id === 'kid'), __mt.now()).items.map(i => i.status)")
        check('late' not in items, '1h nothing shows late now')
        check('Caught up 2 doses, and logged Med D' in await txt('.undo'), '1i undo bar says what happened')
        await click('[data-act=undo]')
        check(await S(kidlog + ".length") == 0, '1j Undo removes all three')

        # ---------- 2. No to one: it stays on the list ----------
        await fold('coming'); await click('[data-act=row][data-med=d]'); await click('.sheet [data-act=takenow]')
        names = await pg.locator('.sheet .cu .nm').all_inner_texts()
        await click(f'.sheet [data-act=cu-ans][data-i="{names.index("Med E")}"][data-v=yes]')
        await click(f'.sheet [data-act=cu-ans][data-i="{names.index("Med C")}"][data-v=no]')
        await click('[data-act=catchup-go]')
        log = await S(kidlog + ".map(e => e.medId)")
        st = await S("E.plan(__mt.S.profiles.find(x => x.id === 'kid'), __mt.now()).items.filter(i => i.medId === 'c').map(i => i.status)")
        check(sorted(log) == ['d', 'e'] and st and st[0] in ('meal', 'due', 'late', 'timer'), f'2a Med E and Med D logged; Med C (No) still to take: {log} {st}')
        await click('[data-act=undo]')
        # an unanswered row counts as No
        await fold('coming'); await click('[data-act=row][data-med=d]'); await click('.sheet [data-act=takenow]'); await click('[data-act=catchup-go]')
        check(sorted(await S(kidlog + ".map(e => e.medId)")) == ['d'], '2b no answers: only Med D is logged')
        await click('[data-act=undo]')

        # ---------- 3. Catch up from the Take now card, no dose being taken now ----------
        await click('[data-act=reset]'); await click('[data-act=reset-yes]'); await setclock('13:00')
        await click('[data-act=catchup]')
        rows = await pg.locator('.sheet .cu .nm').all_inner_texts()
        check(len(rows) >= 3 and 'Med D' in rows and 'Were these taken?' in await txt('.sheet'), '3a Catch up button asks about the morning doses: ' + str(rows))
        for i in range(len(rows) - 1): await click(f'.sheet [data-act=cu-ans][data-i="{i}"][data-v=yes]')
        await click(f'.sheet [data-act=cu-ans][data-i="{len(rows) - 1}"][data-v=no]')
        await click('[data-act=catchup-go]')
        kinds = await S(kidlog + ".map(e => e.kind)")
        check(kinds.count('taken') == len(rows) - 1 and 'skipped' not in kinds, '3b Yes ones logged, the No one left alone: ' + str(kinds))

        # ---------- 4. Schedule email ----------
        check(not await has('[data-act=sched-open]'), '4a no schedule email button on the child\'s phone')
        await phone_to('Caregiver 1'); await click('.fc[data-id=kid]'); await tab('today')
        await click('[data-act=sched-open]')
        pv = await pg.input_value('#schedtext')
        check(pv.startswith('Subject: Med schedule for Dependent:') and 'DEPENDENT' in pv and 'Done ' in pv and 'Night time pills' in pv, '4b today\'s schedule: done and still to take')
        check(await pg.is_checked('[data-schedto=p1]'), '4c your own address is picked')
        await click('[data-act=sched-range][data-v=week]')
        pv = await pg.input_value('#schedtext')
        days = len(re.findall(r'^(Today, )?(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday), ', pv, re.M))
        check(days == 7 and 'Instructions' in pv and 'Full glass of water' in pv, f'4d next 7 days: {days} day headings, instructions at the end')
        check(' to ' in pv.split('\n')[0], '4e subject names the date range: ' + pv.split('\n')[0])
        await click('[data-act=sched-who][data-v=all]')
        pv = await pg.input_value('#schedtext')
        check('CAREGIVER 1' in pv and 'never passes through the family Sheet' in await txt('.sheet') and not await has('[data-act=sched-send]'), '4f everyone: includes Caregiver 1\'s private profile, so Mail app only')
        await click('[data-act=sched-who][data-v=one]')
        await pg.click('[data-schedto=p1]'); await W()
        await click('[data-act=sched-send]')
        check('Pick who gets it' in await txt('.sheet'), '4g no recipient is caught')
        await pg.fill('#schedother', 'not an address'); await click('[data-act=sched-send]')
        check('does not look like an email' in await txt('.sheet'), '4h bad address is caught')
        await pg.fill('#schedother', 'nana@example.com'); await click('[data-act=sched-send]')
        check('Schedule sent to nana@example.com' in await msg(), '4i sent (test mode): ' + (await msg())[:60])
        await click('[data-act=sched-open]')
        small = await small_targets('.sheet')
        check(not small, '4j schedule email controls are 44 px or more ' + str(small))
        await click('.sheet [data-act=sheet-close]')

        # ---------- 5. Import from a sheet ----------
        await tab('setup'); await click('[data-act=import-open]')
        bad = '\n'.join(['\t'.join(HEAD),
            row(person='Dependent', name='Med C', qty='1', form='capsule', how='Times a day', count='2', note='Full glass of water. Stay sitting up for 30 minutes.', strict='Yes'),
            row(name='Antibiotic', how='Every few hours', hours='8', until='12/16/2026', max='3'),
            row(name='Vitamin', how='Set times', times='8 AM, 25:00'),
            row(name='Night pill', how='Set times', times='8:30 PM', group='Bedtime'),
            row(name='Night pill 2', how='Set times', times='9:00 PM', group='Bedtime')])
        await pg.fill('#imptext', bad); await click('[data-act=import-check]')
        sh = await txt('.sheet')
        check('Row 4, Set times' in sh and '"25:00"' in sh and 'Row 6, Group' in sh and not await has('[data-act=import-go]'), '5a mistakes listed by row and column; no Import button yet')
        n_meds = await S("__mt.S.profiles.find(x => x.id === 'kid').meds.length")
        await click('[data-act=import-back]')
        good = bad.replace('8 AM, 25:00', '8 AM, 8 PM').replace('\t9:00 PM\t', '\t8:30 PM\t')
        await pg.fill('#imptext', good); await click('[data-act=import-check]')
        sh = await txt('.sheet')
        check('Ready to import' in sh and 'Add Antibiotic' in sh and 'Update Med C' in sh and 'Group Bedtime' in sh and 'Not in the sheet, left as is' in sh, '5b preview: adds, updates, group, and what is left alone')
        await click('[data-act=import-go]')
        meds = await S("__mt.S.profiles.find(x => x.id === 'kid').meds.map(m => m.name)")
        check(len(meds) == n_meds + 4 and 'Antibiotic' in meds and 'Night pill 2' in meds, f'5c imported: {len(meds)} meds')
        c = await S("__mt.S.profiles.find(x => x.id === 'kid').meds.find(m => m.name === 'Med C')")
        check(c['id'] == 'c' and c.get('afterMealMin', 0) == 0, '5d Med C updated in place (same id, history kept); its after-meal timer is off because the sheet left it blank')
        grp = await S("__mt.S.profiles.find(x => x.id === 'kid').groups.map(g => g.name + ':' + g.members.length)")
        check('Bedtime:2' in grp, '5e Bedtime group created ' + str(grp))
        await tab('today'); await fold('coming')
        check('Bedtime' in await txt('details[data-fold=coming]'), '5f the imported group is on the schedule')
        await tab('setup'); await click('[data-act=import-open]'); await pg.fill('#imptext', good); await click('[data-act=import-check]')
        check('no changes' in await txt('.sheet'), '5g importing the same rows again changes nothing')
        await click('[data-act=import-back]')
        await pg.fill('#imptext', '\n'.join(['\t'.join(HEAD), row(person='Caregiver 2', name='X', how='Any time')])); await click('[data-act=import-check]')
        check('cannot change Caregiver 2' in await txt('.sheet'), '5h cannot import into someone else\'s private profile')
        await click('[data-act=import-back]')
        small = await small_targets('.sheet')
        check(not small, '5i import controls are 44 px or more ' + str(small))
        await click('.sheet [data-act=sheet-close]')
        await pg.reload(); await W(250)
        check(await S("__mt.S.profiles.find(x => x.id === 'kid').meds.some(m => m.name === 'Antibiotic')"), '5j imported meds are kept after reload')
        check(not errs, 'Z no page errors ' + str(errs[:3]))
        await b.close()
    bad = [m for ok, m in R if not ok]
    print(f'\n{len(R) - len(bad)} of {len(R)} checks passed')
asyncio.run(main())
