# Full end-to-end pass for v15. Prints PASS/FAIL per check and a summary.
import asyncio, re, datetime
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
        pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' and 'fonts' not in m.text else None)
        failed = []
        pg.on('requestfailed', lambda r: failed.append(r.url))
        await pg.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        await pg.goto('file:///home/claude/medtracker/index.html'); await pg.evaluate('localStorage.clear()'); await pg.reload(); await pg.wait_for_timeout(250)
        W = lambda ms=70: pg.wait_for_timeout(ms)
        txt = lambda sel: pg.inner_text(sel)
        has = lambda sel: pg.locator(sel).count()
        async def click(sel): await pg.locator(sel).first.click(); await W()
        async def phone_to(name):
            for _ in range(6):
                if (await txt('[data-act=phone]')).startswith(name): return
                await click('[data-act=phone]')
        async def profile(pid):
            if await has(f'.fc[data-id={pid}]'): await click(f'.fc[data-id={pid}]')
            else: await click('[data-act=profiles]'); await click(f'.sheet [data-act=pick-profile][data-id={pid}]')
        async def fold(k):
            if await has(f'details[data-fold={k}]:not([open])'): await click(f'details[data-fold={k}] > summary')
        async def tab(t): await click(f'#tabs [data-tab={t}]')
        async def msg(): return (await txt('.tbmsg')).replace('\n', ' | ') if await has('.tbmsg') else ''
        async def first_card():
            c = await pg.locator('#view > section.card').all_inner_texts(); return c[0].replace('\n', ' | ') if c else ''
        S = lambda js: pg.evaluate('() => { const S = __mt.S, E = __mt.E; return ' + js + '; }')

        # ---------- A. Dependent's phone basics ----------
        check(await txt('[data-act=phone]') == 'Dependent ⇄', 'A1 starts on Dependent\'s phone')
        check(not await has('.alert.soft'), 'A2 no refill warning on the child\'s phone')
        await click('[data-act=next]')
        c = await first_card()
        check('Med E' in c and 'I took both' in c, 'A3 Next -> Med E card: ' + c[:60])
        # ---------- B. Undo ----------
        await click('[data-act=take-all]')
        check(await has('.undo'), 'B1 undo bar after taking')
        await click('[data-act=undo]')
        c = await first_card()
        check('Med E' in c and not await has('.undo') and not await has('details[data-fold=taken]'), 'B2 undo puts Med E back and clears Taken today')
        await click('[data-act=take-all]')
        check('Logged Med E' in await msg(), 'B3 taken again')
        check(not await has('[data-act=fix]'), 'B4 child cannot open entry fixes')
        # ---------- C. Caregiver 1's phone on Dependent: refill, notes ----------
        await phone_to('Caregiver 1'); await profile('kid'); await tab('today')
        alert = await txt('.alert.soft') if await has('.alert.soft') else ''
        check('Med C' in alert and '4 days' in alert and '9 pills' in alert, 'C1 refill warning for grown-ups: ' + alert)
        await tab('setup')
        rules = ' '.join(await pg.locator('.setrow .rule').all_inner_texts())
        check('9 left, about 4 days' in rules and 'Full glass of water' in rules, 'C2 Setup shows supply and instructions')
        # ---------- D. Fix an entry ----------
        await tab('today'); await fold('taken')
        await click('[data-act=fix]')
        check(await has('.sheet h2:has-text("Med E")'), 'D1 fix sheet opens for Med E')
        await pg.fill('#fixt', '08:55'); await click('[data-act=fix-save]')
        t = await txt('details[data-fold=taken] .list')
        check('8:55 AM' in t, 'D2 time fixed to 8:55: ' + t.replace('\n', ' ')[:60])
        # ---------- E. Missed doses close out at midnight ----------
        streak0 = await txt('.streak')
        await click('[data-act=newday]')
        await tab('week')
        rows = await pg.locator('.wk').all_inner_texts()
        yday = rows[-2].replace('\n', ' ')
        check(yday.endswith('1/6'), 'E1 yesterday shows 1 of 6 (5 missed): ' + yday)
        miss = await S("E.dayRecords(__mt.S.profiles.find(x => x.id === 'kid'), E.dayKey(E.dayStart(__mt.now()) - 12 * E.HR)).filter(r => r.result === 'missed').length")
        check(miss == 5, f'E2 five missed records ({miss})')
        check('Start a streak' in await txt('.streak'), f'E3 streak reset (was "{streak0}")')
        # fix one of yesterday's missed doses from the week view
        await pg.locator('.wk').nth(len(rows) - 2).click(); await W()
        check(await has('.sheet [data-act=fix]') >= 6, 'E4 day sheet lists yesterday\'s entries')
        await pg.locator('.sheet .it:has-text("missed")').first.click(); await W()
        await click('[data-act=fix-kind][data-v=taken]'); await pg.fill('#fixt', '09:10'); await click('[data-act=fix-save]')
        rows = await pg.locator('.wk').all_inner_texts()
        check(rows[-2].replace('\n', ' ').endswith('2/6'), 'E5 marked one taken: ' + rows[-2].replace('\n', ' '))
        # ---------- F. Safety check (Caregiver 1, every 6 h, max 4) ----------
        await profile('p1prof'); await tab('today')
        await fold('coming')
        row = pg.locator('[data-act=row][data-med=a]').first
        async def try_take():
            await fold('coming'); await row.click(); await W()
            if await has('.sheet [data-act=take-one]'): await click('.sheet [data-act=take-one]')
            else:
                await click('.sheet [data-act=takenow]')
                if await has('[data-act=catchup-go]'): await click('[data-act=catchup-go]')
            return await txt('.sheet') if await has('.sheet') else ''
        sh = ''
        for attempt in range(2):
            sh = await try_take()
            if 'every 6 h' in sh: break
        check('too soon' in sh and 'every 6 h' in sh, 'F1 early Pain Med A asks first: ' + sh.replace('\n', ' ')[:90])
        n0 = await S("__mt.S.profiles.find(x => x.id === 'p1prof').log.length")
        await click('[data-act=safety-no], .sheet [data-act=sheet-close]')
        n1 = await S("__mt.S.profiles.find(x => x.id === 'p1prof').log.length")
        check(n0 == n1, 'F2 Cancel logs nothing')
        await try_take(); await click('[data-act=safety-yes], [data-act=catchup-go]')
        n2 = await S("__mt.S.profiles.find(x => x.id === 'p1prof').log.length")
        check(n2 >= n1 + 1 and await S("__mt.S.profiles.find(x => x.id === 'p1prof').log.slice(-1)[0].medId") == 'a', 'F3 "It was taken" logs it')
        # child wording: add an every-4-h med to Dependent, take it, try again from Dependent's phone
        await profile('kid'); await tab('setup'); await click('[data-act=add-med]')
        await pg.fill('#mname', 'Test Every'); await click('[data-act=ftype][data-v=every]'); await pg.fill('[data-df="freq.hours"]', '4'); await click('[data-act=save-med]')
        await tab('today')
        await click('section.card [data-act=take-item][data-med=' + (await S("__mt.S.profiles.find(x => x.id === 'kid').meds.find(m => m.name === 'Test Every').id")) + '], [data-act=take-all]')
        await phone_to('Dependent'); await tab('today'); await fold('coming')
        await pg.locator('details[data-fold=coming] .it:has-text("Test Every")').first.click(); await W()
        await click('.sheet [data-act=takenow], .sheet [data-act=take-one]')
        if await has('[data-act=catchup-go]'): await click('[data-act=catchup-go]')
        sh = await txt('.sheet') if await has('.sheet') else ''
        check('Check with a caregiver' in sh and 'I already took it' in sh, 'F4 dependent sees "Check with a caregiver"')
        await click('[data-act=safety-no], .sheet [data-act=sheet-close]')
        # ---------- G. Before eating ----------
        await phone_to('Caregiver 1'); await profile('kid'); await tab('setup'); await click('[data-act=add-med]')
        await pg.fill('#mname', 'Acid R'); await click('[data-act=ftype][data-v=any]')
        check(await pg.is_checked('[data-dchk=beforeEating]'), 'G1 Any time defaults to Take right before eating')
        await click('[data-act=save-med]'); await tab('today')
        await pg.evaluate('() => {}')
        cards = ' '.join(await pg.locator('#view > section.card').all_inner_texts())
        check('Before you eat' in cards and 'Acid R' in cards, 'G2 Before you eat card shows Acid R')
        # move to a time when Acid R is OK now and tap I just ate
        await click('[data-act=setclock-open]'); await pg.fill('#clockin', '13:30'); await click('[data-act=setclock-go]')
        ok_now = 'OK to take now' in ' '.join(await pg.locator('#view > section.card').all_inner_texts())
        if await has('[data-act=ate]'):
            await click('[data-act=ate]')
            sh = await txt('.sheet') if await has('.sheet') else ''
            check(('Acid R' in sh and 'before eating' in sh) or not ok_now, 'G3 I just ate asks about Acid R: ' + sh.replace('\n', ' ')[:70])
            if await has('[data-act=ate-took]'):
                await click('[data-act=ate-took]')
                check('Logged Acid R' in await msg(), 'G4 "Yes, before I ate" logs it')
        else: check(False, 'G3 I just ate button present')
        # ---------- H. Course dates and Stop taking it ----------
        await tab('setup')
        rules = ' '.join(await pg.locator('.setrow .rule').all_inner_texts())
        await pg.locator('[data-act=edit-med][data-id=e]').click(); await W()
        await click('[data-act=stop-med]')
        rules = ' '.join(await pg.locator('.setrow .rule').all_inner_texts())
        check('Finished' in rules and await has('.setrow.done'), 'H1 Med E shows Finished and dimmed')
        await tab('today')
        check('Med E' not in ' '.join(await pg.locator('#view').all_inner_texts()).split('Taken today')[0], 'H2 Med E no longer scheduled today')
        await tab('week')
        check('Med E' in await txt('table'), 'H3 Med E history kept in Week')
        # Pain Med A has a last day
        await profile('p1prof'); await tab('setup')
        check('last day' in ' '.join(await pg.locator('.setrow .rule').all_inner_texts()), 'H4 Pain Med A shows its last day')
        await pg.locator('[data-act=edit-med][data-id=a]').click(); await W()
        await pg.fill('[data-df=from]', '2026-12-10'); await pg.fill('[data-df=until]', '2026-12-01'); await click('[data-act=save-med]')
        check('before the first day' in (await txt('.sheet .err') if await has('.sheet .err') else ''), 'H5 last day before first day is refused')
        await click('[data-act=sheet-close]')
        # ---------- I. Weekdays ----------
        await profile('kid'); await tab('setup'); await click('[data-act=add-med]')
        await pg.fill('#mname', 'MWF'); await click('[data-act=ftype][data-v=fixed]'); await click('[data-act=days-some]')
        for d in ['2', '4']: await click(f'[data-act=day-tog][data-v="{d}"]')
        await click('[data-act=save-med]')
        rules = ' '.join(await pg.locator('.setrow:has-text("MWF") .rule').all_inner_texts())
        check('Mon, Wed, Fri' in rules, 'I1 rule reads Mon, Wed, Fri: ' + rules[:60])
        wd = await S("new Date(__mt.now()).getDay()")
        on_today = await S("E.plan(__mt.S.profiles.find(x => x.id === 'kid'), __mt.now()).items.some(i => i.med.name === 'MWF')")
        check(on_today == (wd in (1, 3, 5)), f'I2 MWF scheduled today only on Mon/Wed/Fri (weekday {wd}: {on_today})')
        # ---------- J. People ----------
        await click('[data-act=person-add]'); await click('[data-act=person-save]')
        check('Give them a name' in await txt('.sheet'), 'J1 empty name refused')
        await pg.fill('#newname', 'Kid Two'); await click('[data-act=newkind][data-v=kid]'); await click('[data-act=person-save]')
        ppl = await S("__mt.S.people.map(x => x.name).join(',')")
        check('Kid Two' in ppl, 'J2 Kid Two added: ' + ppl)
        prof = await S("JSON.stringify(__mt.S.profiles.find(x => x.name === 'Kid Two').shareWith)")
        check('p1' in prof and 'p2' in prof, 'J3 a new child is shared with both grown-ups ' + prof)
        await phone_to('Kid Two'); check((await txt('.chip')).startswith('Kid Two'), 'J4 phone button reaches Kid Two')
        await phone_to('Caregiver 1'); await tab('setup')
        await pg.locator('[data-act=person-del]').last.click(); await W()
        await click('[data-act=person-del-yes]')
        check('Kid Two' not in await S("__mt.S.people.map(x => x.name).join(',')") and not await S("__mt.S.profiles.some(x => x.name === 'Kid Two')"), 'J5 Kid Two removed with profile')
        check(not await has('[data-act=person-del][data-id=p1]'), 'J6 cannot remove yourself')
        # ---------- K. PIN ----------
        await pg.fill('#pinin', '12a'); await pg.dispatch_event('#pinin', 'change'); await W()
        check('4 digits' in await msg(), 'K1 bad PIN refused')
        await pg.fill('#pinin', '4321'); await pg.dispatch_event('#pinin', 'change'); await W()
        await phone_to('Dependent'); await tab('setup')
        check('4321' in await txt('.pin'), 'K2 child phone shows the new test PIN')
        for k in '1234': await click(f'[data-act=pin][data-k="{k}"]')
        check(await has('.pin .err'), 'K3 old PIN rejected')
        for k in '4321': await click(f'[data-act=pin][data-k="{k}"]')
        check(not await has('.pin'), 'K4 new PIN opens setup')
        # ---------- L. Doctor list ----------
        await phone_to('Caregiver 1'); await profile('kid'); await tab('setup'); await click('[data-act=copy-meds]')
        ml = await pg.input_value('#copytext')
        check(ml.startswith('Dependent: medications as of') and 'Med C: 1 capsule' in ml and 'Stopped in the last 30 days' in ml and 'Med E' in ml.split('Stopped')[1], 'L1 med list has current and stopped meds')
        await click('[data-act=sheet-close]')
        # ---------- M. Managers ----------
        await pg.uncheck('[data-manage=p2]'); await W()
        await phone_to('Caregiver 2')
        check(not await S("__mt.S.profiles.filter(x => x.owner === __mt.S.viewer || (x.shareWith || []).indexOf(__mt.S.viewer) >= 0).some(x => x.id === 'kid')"), 'M1 Caregiver 2 no longer sees Dependent')
        await phone_to('Caregiver 1'); await profile('kid'); await tab('setup'); await pg.click('[data-manage=p1]'); await W()
        check(await pg.is_checked('[data-manage=p1]') and 'at least one' in await msg(), 'M2 the last manager cannot be removed')
        await pg.check('[data-manage=p2]'); await W()
        # ---------- N. Escaping and long names ----------
        await pg.fill('[data-pname=kid]', '<b>X</b>'); await pg.dispatch_event('[data-pname=kid]', 'change'); await W()
        chip = pg.locator('.chip')
        check('<b>X</b>' in await chip.inner_text() and await chip.locator('b').count() == 0, 'N1 names are shown as plain text')
        await pg.fill('[data-pname=kid]', 'Alexandria-Josephine Montgomery-Whitfield'); await pg.dispatch_event('[data-pname=kid]', 'change'); await W()
        over = []
        for w in (360, 375, 393, 430):
            await pg.set_viewport_size({'width': w, 'height': 812})
            for t in ('today', 'week', 'setup'):
                await tab(t)
                sw = await pg.evaluate('() => document.documentElement.scrollWidth - window.innerWidth')
                if sw > 0: over.append(f'{w}/{t}+{sw}')
        await pg.set_viewport_size({'width': 375, 'height': 812})
        check(not over, 'N2 no sideways scrolling at 360-430 with a long name ' + str(over))
        await pg.fill('[data-pname=kid]', 'Dependent'); await pg.dispatch_event('[data-pname=kid]', 'change'); await W()
        # ---------- O. Tap targets ----------
        small = []
        for t in ('today', 'week', 'setup'):
            await tab(t)
            if t == 'today' and await has('details.fold'):
                for d in await pg.locator('details.fold > summary').all(): await d.click()
            small += await pg.evaluate("""(t) => [...document.querySelectorAll('#view button, #view input:not([type=checkbox]), #view select, #tabs button, #testbar button')]
              .filter(e => e.offsetParent).map(e => [e, e.getBoundingClientRect()]).filter(([e, r]) => r.height < 44 || r.width < 44)
              .map(([e, r]) => t + ':' + (e.dataset.act || e.tagName) + ':' + Math.round(r.width) + 'x' + Math.round(r.height))""", t)
        await pg.locator('.setrow [data-act=edit-med]').first.click(); await W()
        small += await pg.evaluate("""() => [...document.querySelectorAll('.sheet button, .sheet input:not([type=checkbox]):not([type=color])')].filter(e => e.offsetParent).map(e => [e, e.getBoundingClientRect()])
              .filter(([e, r]) => r.height < 44 || r.width < 44).map(([e, r]) => 'editor:' + (e.dataset.act || e.tagName + (e.dataset.df || '')) + ':' + Math.round(r.width) + 'x' + Math.round(r.height))""")
        await click('[data-act=sheet-close]')
        small = [x for x in small if not re.search(r':(clock|newday|next|phone|reset|setclock-open|setclock-go|setclock-cancel|reset-empty|reset-yes|reset-cancel):', x)]
        check(not small, 'O1 every button and field is at least 44 px (test bar excluded): ' + str(sorted(set(small))))
        # ---------- P. Reload keeps everything ----------
        before = await S("JSON.stringify([__mt.S.pin, __mt.S.people.map(x => x.name), __mt.S.profiles.map(x => x.log.length)])")
        await pg.reload(); await W(250)
        after = await S("JSON.stringify([__mt.S.pin, __mt.S.people.map(x => x.name), __mt.S.profiles.map(x => x.log.length)])")
        check(before == after, 'P1 reload keeps PIN, names and history')
        other = [u for u in failed if 'fonts.googleapis.com' not in u]
        errs2 = [e for e in errs if 'ERR_FAILED' not in e] if not other else errs
        print('   failed requests:', sorted(set(failed))[:3])
        check(not errs2, 'Z1 no page or console errors (font requests blocked on purpose in this test) ' + str(errs2[:3]))
        await b.close()
    bad = [m for ok, m in R if not ok]
    print(f'\n{len(R) - len(bad)} of {len(R)} checks passed')
asyncio.run(main())
