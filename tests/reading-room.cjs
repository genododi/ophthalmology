// Runs against a clean deployment mounted under a project path.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const edition = require('../library-index.json').find(item => item.data?.sections?.some(section => section.references?.some(ref => ref.url)));

async function checkQwen(browser) {
    const context = await browser.newContext({serviceWorkers:'block'});
    try {
        const page = await context.newPage();
        const poster = {title:'Qwen fixture poster', summary:'Teaching fixture', sections:[
            {title:'Source', type:'plain_text', content:'Fixture text', references:[
                {citation:'Source fixture', url:'https://example.org/study'}]}
        ]};
        const question = {question:'Which paper is cited?', answer:'Source fixture', topic:'Teaching'};
        let requests = 0;
        await page.route('https://openrouter.ai/api/v1/chat/completions', route => {
            const request = route.request();
            assert.equal(request.headers().authorization, 'Bearer fixture');
            const body = request.postDataJSON();
            assert.equal(body.model, 'qwen/qwen4-35b-a3b');
            assert.match(JSON.stringify(body.messages), /Source fixture/);
            requests++;
            const content = JSON.stringify(body.response_format ? poster : [question]);
            return route.fulfill({json:{choices:[{message:{content}}]}});
        });
        await page.goto('http://localhost:4173/ophthalmology/index.html');
        await page.locator('#desk-create').click();
        await page.locator('#topic-input').fill('Source fixture');
        await page.locator('#generate-btn').click();
        await page.locator('#qwen-api-key').fill('fixture');
        await page.locator('#generate-btn').click();
        await page.getByText('Qwen fixture poster', {exact:true}).first().waitFor();
        await page.goto('http://localhost:4173/ophthalmology/qa-generator.html');
        assert.equal(await page.locator('#qa-provider').inputValue(), 'qwen');
        await page.locator('#api-key').fill('fixture');
        await page.locator('#file-input').setInputFiles({name:'source.txt', mimeType:'text/plain', buffer:Buffer.from('Source fixture')});
        await page.locator('#generate-btn').click();
        await page.getByText(question.question, {exact:false}).first().waitFor();
        assert.equal(requests, 2);
        await page.locator('#qa-provider').selectOption('gemini');
        assert.equal(await page.locator('#api-key').inputValue(), '');
    } finally { await context.close(); }
}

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
        assert.equal(await page.locator('input[value="qwen"]').isChecked(), true);
        await page.locator('input[value="web-llm"]').check();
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

// The Q1/Q2 gazette: newspaper pages from the nightly feed, auto-scroll that
// yields to the reader, a small DOM window, and the ported PubMed search.
async function checkGazette(browser, width) {
    const feed = require('../feeds/ophthalmic-pulse.json');
    assert.ok(feed.gazette?.papers?.length >= 8, 'the committed feed carries a gazette edition');
    for (const reducedMotion of ['no-preference', 'reduce']) {
        const context = await browser.newContext({viewport:{width,height:900}, reducedMotion, hasTouch:width < 500, serviceWorkers:'block'});
        try {
            const page = await context.newPage();
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            const pubmed = [];
            await page.route('https://eutils.ncbi.nlm.nih.gov/**', route => {
                const url = new URL(route.request().url());
                pubmed.push(url.pathname.split('/').pop());
                assert.ok(!url.searchParams.has('api_key'), 'no API key leaves the browser');
                if (url.pathname.endsWith('esearch.fcgi')) {
                    assert.match(url.searchParams.get('term'), /"0161-6420"\[is\]/);
                    assert.match(url.searchParams.get('term'), /keratoconus/);
                    return route.fulfill({json:{esearchresult:{idlist:['111','222']}}});
                }
                if (url.pathname.endsWith('esummary.fcgi')) return route.fulfill({json:{result:{uids:['111','222'],
                    111:{title:'Crosslinking fixture trial.', authors:[{name:'Fixture A'}], issn:'0277-3740', essn:'', sortpubdate:'2026/12/01 00:00', pubtype:['Randomized Controlled Trial'], articleids:[{idtype:'doi', value:'10.1000/fixture'}]},
                    222:{title:'Unlisted journal fixture', authors:[], issn:'0000-0000', essn:'', sortpubdate:'2026/12/01 00:00', pubtype:[], articleids:[]}}}});
                return route.fulfill({contentType:'text/xml', body:'<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>111</PMID><Article><Abstract><AbstractText Label="PURPOSE">Fixture abstract.</AbstractText></Abstract></Article></MedlineCitation></PubmedArticle></PubmedArticleSet>'});
            });
            await page.clock.install();
            await page.goto('http://localhost:4173/ophthalmology/index.html');
            // The home-page desk rotates through the Q1/Q2 headlines.
            const deskHeadline = page.locator('#desk-paper a');
            await deskHeadline.waitFor();
            const firstHeadline = await deskHeadline.innerText();
            assert.equal(firstHeadline, feed.gazette.papers[0].title);
            assert.match(await deskHeadline.getAttribute('href'), /^https:\/\//);
            assert.match(await page.locator('#desk-paper-meta').innerText(), /^Q[12]/);
            await page.clock.runFor(9000);
            if (reducedMotion === 'reduce') {
                assert.equal(await page.locator('#desk-pause').isVisible(), false);
                assert.equal(await deskHeadline.innerText(), firstHeadline, 'no rotation under reduced motion');
            } else {
                await page.waitForFunction(title => document.querySelector('#desk-paper a')?.textContent !== title, firstHeadline);
                await page.locator('#desk-pause').click();
                assert.equal(await page.locator('#desk-pause').getAttribute('aria-pressed'), 'true');
            }
            const before = await page.locator('#desk-count').innerText();
            await page.locator('#desk-next').click();
            assert.notEqual(await page.locator('#desk-count').innerText(), before);
            await page.locator('#desk-gazette').click();
            const story = page.locator('.gz-story');
            await story.first().waitFor();
            assert.match(await page.locator('.gz-lead h3 a').getAttribute('href'), /^https:\/\/(doi\.org|pubmed)/);
            assert.match(await page.locator('.gz-q').first().innerText(), /^Q[12]$/);
            const play = page.locator('#gz-play');
            if (reducedMotion === 'reduce') {
                assert.equal(await play.isVisible(), false);
                await page.locator('#gz-status').filter({hasText:'reduced motion'}).waitFor();
                await page.waitForTimeout(600);
                assert.equal(await page.locator('#gz-scroller').evaluate(el => el.scrollTop), 0);
            } else {
                assert.equal(await play.getAttribute('aria-pressed'), 'true');
                await page.waitForFunction(() => document.getElementById('gz-scroller').scrollTop > 4);
                if (width < 500) await page.locator('#gz-scroller').tap({position:{x:20, y:300}});
                else await page.locator('#gz-scroller').dispatchEvent('pointerdown');
                assert.equal(await play.getAttribute('aria-pressed'), 'false');
                const stopped = await page.locator('#gz-scroller').evaluate(el => el.scrollTop);
                await page.waitForTimeout(500);
                assert.equal(await page.locator('#gz-scroller').evaluate(el => el.scrollTop), stopped);
            }
            // Step through the whole edition by hand: the DOM never holds more
            // than three pages, and the paper wraps back to the front page.
            for (let i = 0; i < feed.gazette.papers.length + 2; i++) {
                await page.locator('#gz-next').click();
                assert.ok(await page.locator('.gz-page').count() <= 3);
            }
            await page.locator('#gz-status').filter({hasText:/^Story \d+ of \d+/}).waitFor();
            await page.locator('#gz-prev').click();
            assert.ok(await story.count() <= 21);
            if (reducedMotion === 'reduce') { assert.deepEqual(errors, []); continue; }
            await page.locator('#gz-search-toggle').click();
            await page.locator('#gz-keywords').fill('keratoconus');
            await page.locator('#gz-search button[type="submit"]').click();
            await page.locator('.gz-story h3', {hasText:'Crosslinking fixture trial'}).waitFor();
            assert.equal(await story.count(), 1, 'papers outside the Q1/Q2 list are dropped');
            assert.match(await story.first().innerText(), /Purpose: Fixture abstract/);
            assert.deepEqual(pubmed, ['esearch.fcgi', 'esummary.fcgi', 'efetch.fcgi']);
            await page.locator('#gz-today').click();
            await page.locator('.gz-lead').waitFor();
            await page.keyboard.press('Escape');
            assert.equal(await page.locator('#gazette-overlay').isHidden(), true);
            assert.deepEqual(errors, []);
            console.log('Q1/Q2 gazette verified at', width, 'px');
        } finally { await context.close().catch(() => {}); }
    }
}

(async () => {
    const browser = await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']});
    try {
        await checkQwen(browser);
        await checkGenerationAndPhotos(browser);
        for (const width of [1280, 390]) await checkGazette(browser, width);
        for (const width of [1280, 390]) {
            const context = await browser.newContext({viewport:{width,height:900}});
            await context.addInitScript(saved => {
                if (sessionStorage.getItem('fixture-installed')) return;
                sessionStorage.setItem('fixture-installed', '1');
                const radar = {...saved, id:'daily_20000101', title:'Ophthalmology Evidence Radar — 1 January 2000'};
                localStorage.setItem('ophthalmic_infographic_library', JSON.stringify([saved, radar]));
            }, edition);
            const page = await context.newPage();
            page.on('pageerror', error => console.error('Browser error:', error.message));
            await page.goto('http://localhost:4173/ophthalmology/index.html');
            await page.locator('#desk-date').filter({hasText:/\d/}).waitFor();
            await page.locator('#desk-research').click();
            const journal = page.locator('.journal-club');
            await journal.waitFor();
            assert.match(await journal.locator('a').first().getAttribute('href'), /^https:\/\//);
            assert.match(await journal.getByText('Start discussion').first().getAttribute('href'), /github\.com\/genododi\/ophthalmology\/issues\/new/);
            await page.locator('#pulse-close-button').click();
            await page.locator('#library-btn-empty').click();
            await page.getByText('Manage library', {exact:true}).click();
            await page.locator('#auto-chapter-btn').waitFor();
            await page.getByText('Manage library', {exact:true}).click();
            assert.equal(await page.locator('.btn-load[data-id^="daily_"]').count(), 0);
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
            console.log('Online research and offline Library verified at', width, 'px');
            await context.close();
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
