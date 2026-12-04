// Runs against a clean deployment mounted under a project path.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const edition = require('../daily/latest.json');

(async () => {
    const browser = await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']});
    try {
        for (const width of [1280, 390]) {
            const context = await browser.newContext({viewport:{width,height:900}});
            const page = await context.newPage();
            page.on('pageerror', error => console.error('Browser error:', error.message));
            await page.goto('http://localhost:4173/ophthalmology/index.html');
            await page.locator('#desk-date').filter({hasText:/\d/}).waitFor();
            await page.locator('#desk-radar').click();
            const journal = page.locator('.journal-club');
            await journal.waitFor();
            assert.match(await journal.locator('a').first().getAttribute('href'), /^https:\/\//);
            assert.match(await journal.getByText('Start discussion').first().getAttribute('href'), /github\.com\/genododi\/ophthalmology\/issues\/new/);
            await page.locator('#pulse-close-button').click();
            await page.locator('#library-btn-empty').click();
            const open = page.locator('.btn-load[data-id="' + edition.id + '"]');
            await open.click();
            const heading = page.locator('#output-container .poster-title');
            await heading.waitFor();
            assert.equal(await heading.evaluate(el => el.firstChild.textContent.trim()), edition.title);
            await page.locator('#output-container .section-references a').first().waitFor();
            await page.evaluate(async () => { await navigator.serviceWorker.ready; });
            await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
            await context.setOffline(true);
            await page.reload({waitUntil:'domcontentloaded'});
            await page.locator('#library-btn-empty').click();
            await open.click();
            await page.locator('#output-container .section-references a').first().waitFor();
            console.log('Online and offline Radar verified at', width, 'px');
            await context.close();
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
