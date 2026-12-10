const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const curated = require('../feeds/q1q2-journals.json');
const feed = require('../feeds/ophthalmic-pulse.json');

const helpers = () => import(pathToFileURL(path.join(__dirname, '../scripts/update-ophthalmic-pulse.mjs')).href);
const ISSN = /^\d{4}-\d{3}[\dX]$/;

test('every curated journal carries its quartile, ranking source and year', () => {
    assert.ok(curated.journals.length >= 20);
    assert.match(curated.source, /^(SJR|JCR)$/);
    assert.ok(Number.isInteger(curated.year));
    const seen = new Set();
    for (const journal of curated.journals) {
        assert.ok(journal.name, 'journal name');
        assert.match(journal.quartile, /^Q[12]$/, journal.name);
        assert.match(journal.issn, ISSN, journal.name);
        if (journal.eissn) assert.match(journal.eissn, ISSN, journal.name);
        for (const issn of [journal.issn, journal.eissn].filter(Boolean)) {
            assert.ok(!seen.has(issn), `duplicate ISSN ${issn}`);
            seen.add(issn);
        }
    }
});

const article = (overrides = {}) => ({
    title: 'Faricimab in neovascular AMD.',
    authorString: 'Smith A, Jones B, Lee C, Patel D',
    doi: '10.1016/j.ophtha.2026.12.003',
    pmid: '43154209',
    firstPublicationDate: '2026-12-08',
    abstractText: '<h4>Purpose</h4>To compare outcomes. <h4>Results</h4>' + 'Vision improved. '.repeat(60),
    pubTypeList: { pubType: ['Journal Article'] },
    journalInfo: { journal: { issn: '0161-6420', essn: '1549-4713' } },
    ...overrides
});

test('a Europe PMC record from a listed journal becomes a short gazette story', async () => {
    const { gazetteStory, journalIndex } = await helpers();
    const story = gazetteStory(article(), journalIndex(curated.journals));
    assert.equal(story.journal, 'Ophthalmology');
    assert.equal(story.quartile, 'Q1');
    assert.equal(story.url, 'https://doi.org/10.1016/j.ophtha.2026.12.003');
    assert.equal(story.pubmedUrl, 'https://pubmed.ncbi.nlm.nih.gov/43154209/');
    assert.equal(story.authors, 'Smith A, Jones B, Lee C et al.');
    assert.match(story.summary, /^Purpose: To compare outcomes\. Results: Vision/);
    assert.ok(story.summary.length <= 421 && story.summary.endsWith('…'));
});

test('unlisted journals, errata and comments are left out', async () => {
    const { gazetteStory, journalIndex } = await helpers();
    const index = journalIndex(curated.journals);
    assert.equal(gazetteStory(article({ journalInfo: { journal: { issn: '0000-0000' } } }), index), null);
    assert.equal(gazetteStory(article({ pubTypeList: { pubType: ['Published Erratum'] } }), index), null);
    assert.equal(gazetteStory(article({ pubTypeList: { pubType: ['Comment', 'Letter'] } }), index), null);
    // Matching by the electronic ISSN works too.
    assert.equal(gazetteStory(article({ journalInfo: { journal: { essn: '1549-4713' } } }), index).journal, 'Ophthalmology');
});

test('the edition is newest first, deduplicated and capped per journal', async () => {
    const { arrangeGazette } = await helpers();
    const stories = [];
    for (let day = 1; day <= 9; day++) stories.push({ title: `A${day}`, journal: 'Ophthalmology', publicationDate: `2026-12-0${day}` });
    stories.push({ title: 'B', journal: 'Cornea', publicationDate: '2026-11-01' });
    stories.push({ title: 'A9', journal: 'Ophthalmology', publicationDate: '2026-12-09' });
    const picked = arrangeGazette(stories, 10, 4);
    assert.deepEqual(picked.map(story => story.title), ['A9', 'B', 'A8', 'A7', 'A6']);
});

test('a recent Q1 trial or systematic review leads the front page', async () => {
    const { arrangeGazette } = await helpers();
    const stories = [
        { title: 'Newest', journal: 'Cornea', quartile: 'Q1', evidenceType: 'Observational study', publicationDate: '2026-12-09' },
        { title: 'Q2 trial', journal: 'BMC Ophthalmology', quartile: 'Q2', evidenceType: 'Clinical trial', publicationDate: '2026-12-08' },
        { title: 'Q1 review', journal: 'Ophthalmology', quartile: 'Q1', evidenceType: 'Systematic review', publicationDate: '2026-12-07' }
    ];
    assert.deepEqual(arrangeGazette(stories).map(story => story.title), ['Q1 review', 'Newest', 'Q2 trial']);
});

test('the published gazette only lists papers from Q1 and Q2 journals with links', () => {
    const gazette = feed.gazette;
    assert.ok(gazette, 'feed has a gazette block');
    const names = new Set(curated.journals.map(journal => journal.name));
    assert.equal(gazette.journals.length, curated.journals.length);
    for (const paper of gazette.papers) {
        assert.ok(names.has(paper.journal), paper.journal);
        assert.match(paper.quartile, /^Q[12]$/);
        assert.match(paper.url, /^https:\/\/(doi\.org|pubmed\.ncbi\.nlm\.nih\.gov)\//);
        assert.ok(paper.summary.length <= 421);
    }
});
