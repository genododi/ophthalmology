// Runs against a clean deployment mounted under a project path.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const edition = require('../daily/latest.json');

async function checkGenerationAndPhotos(browser) {
    const context = await browser.newContext({serviceWorkers: 'block'});
    try {
        const page = await context.newPage();
        page.on('pageerror', error => console.error('Generation page error:', error.message));
        await page.addInitScript(() => {
            if (!navigator.gpu) Object.defineProperty(navigator, 'gpu', { value: {} });
        });
        const title = 'Cataract teaching example';
        const section = {title: 'Slit lamp examination', content: ['Cataract on slit lamp examination.']};
        const poster = {title, summary: 'Teaching fixture', sections: [section]};
        await page.route('**/@litert-lm/core@*/+esm', route => route.fulfill({
            contentType: 'text/javascript', headers: {'access-control-allow-origin': '*'},
            body: `export const Engine = { async create({model}) {
                if (!model.url.endsWith('/medgemma-2-e4b-it.litertlm') || model.accessToken !== 'test-only') throw Error('Wrong model');
                return { async createConversation() { return { async sendMessage() {
                    return {content:[{type:'text',text:${JSON.stringify(JSON.stringify(poster))}}]};
                }, async delete() {} }; }, async delete() {} };
            } };`
        }));
        const record = {pageid: 1, title: 'File:Cataract slit lamp clinical photograph.jpg',
            fullurl: 'https://commons.wikimedia.org/wiki/File:Clinical-example.jpg',
            imageinfo: [{url:'https://media.example.org/image.jpg', thumburl:'https://media.example.org/thumb.jpg',
                mime:'image/jpeg', width:900, height:640, extmetadata:{
                    Artist:{value:'Teaching collection'}, LicenseShortName:{value:'CC BY 4.0'},
                    ImageDescription:{value:'Slit lamp photograph of cataract during clinical eye examination.'}}}]};
        await page.route('https://media.example.org/thumb.jpg', route => route.fulfill({status:404, body:''}));
        await page.route('https://media.example.org/image.jpg', route => route.fulfill({
            contentType:'image/png', body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=', 'base64')
        }));
        await page.route('https://commons.wikimedia.org/w/api.php?**', route => route.fulfill({json:{query:{pages:{1:record}}}}));
        await page.goto('http://localhost:4173/ophthalmology/index.html');
        await page.locator('#desk-create').click();
        await page.locator('#topic-input').fill('Cataract');
        await page.locator('#compose-photos').check();
        await page.locator('.engine-drawer summary').click();
        await page.locator('#hf-med-token').fill('test-only');
        await page.locator('#generate-btn').click();
        await page.getByText('MedGemma 2 E4B · on device', {exact:true}).waitFor();
        const photo = page.locator('.section-clinical-photo');
        await photo.first().waitFor();
        await photo.first().scrollIntoViewIfNeeded();
        await page.waitForFunction(() => document.querySelector('.section-clinical-photo img')?.naturalWidth > 0);
        assert.match(await photo.locator('img').getAttribute('src'), /image.jpg$/);
        assert.match(await photo.first().innerText(), /Teaching collection/);
        await page.locator('#web-photo-retry-btn').click();
        await page.waitForFunction(() => !document.getElementById('web-photo-retry-btn').disabled);
        assert.equal(await photo.count(), 1);
        await page.evaluate(({section}) => document.dispatchEvent(new CustomEvent('ophthalmic:open-infographic', {
            detail:{data:{title:'Cataract archive fixture', sections:[section]}}
        })), {section});
        assert.equal(await page.locator('#web-photo-consent-checkbox').isChecked(), false);
        await page.locator('#web-photo-retry-btn').click();
        await photo.first().waitFor();
        assert.match(await photo.first().innerText(), /CC BY 4.0/);
    } finally { await context.close(); }
}

(async () => {
    const browser = await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']});
    try {
        await checkGenerationAndPhotos(browser);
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
            await page.getByText('Manage library', {exact:true}).click();
            await page.locator('#auto-chapter-btn').waitFor();
            await page.getByText('Manage library', {exact:true}).click();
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
