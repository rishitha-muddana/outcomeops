"""Run with a local server, e.g. python tests/browser.py http://127.0.0.1:8080/"""
import os
import sys
from playwright.sync_api import sync_playwright

errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROME_PATH'))
    for width in (1440, 390, 320):
        page = browser.new_page(viewport={'width':width, 'height':920})
        page.set_default_timeout(3000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(sys.argv[1])
        click = page.click
        def check():
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), page.url
            assert not errors, errors
        page.wait_for_selector('#plot svg')
        check()
        click('[data-do=simulate]')
        page.wait_for_selector('.highlight')
        assert '179' in page.inner_text('#comparison')
        check()
        click('a[href="#verify"]')
        page.fill('#search', 'OP-86398')
        click('.idlink')
        assert 'FIELD_MISSING' in page.inner_text('dialog')
        click('dialog .primary')
        click('[data-do=run]')
        assert '179' in page.inner_text('#comparison')
        click('a[href="#investigate"]')
        page.select_option('#scenario','memory')
        assert 'Pod memory pressure' in page.inner_text('.spotlight')
        check()
        click('a[href="#cost"]')
        click('.filters [data-do=settings]')
        page.fill('[name=review]', '0')
        click('button[type=submit]')
        assert '$0.00' in page.inner_text('.dual')
        check()
        click('a[href="#autonomy"]')
        page.wait_for_selector('a[href="#autonomy"][aria-current]')
        assert 'Candidate' in page.inner_text('tbody')
        check()
        click('a[href="#overview"]')
        page.wait_for_selector("#plot")
        page.select_option('#workflow','Statement')
        assert 'No exceptions' in page.inner_text('main')
        click('[data-do=data]')
        with page.expect_download() as downloaded:
            click('[data-do=snapshot]')
        page.set_input_files('#upload', downloaded.value.path())
        page.wait_for_selector('option[value=custom]',state='attached')
        click('[data-do=data]')
        page.set_input_files('#upload',{'name':'bad.json','mimeType':'application/json','buffer':b'{}'})
        page.wait_for_selector('#importerror:not(:empty)')
        click('[data-do=close]')
        check()
        print('Browser pass',width)
        page.close()
    browser.close()
