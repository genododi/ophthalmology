// The Ophthalmic Gazette: a newspaper-style, self-scrolling reader for recent
// papers from Q1 and Q2 ophthalmology journals.
//
// The daily edition comes from the nightly feed (feeds/ophthalmic-pulse.json,
// "gazette" block), so opening the reader makes no API calls. A reader can
// also run a PubMed search, ported from the Papers Fetcher tool, which fills
// the same pages from NCBI E-utilities, limited to the same curated journals.
//
// Phones: at most MAX_PAGES pages are in the DOM at any time. Pages are added
// ahead of the reading position and removed behind it. Nothing but the speed
// setting is saved on the device.
(function () {
    'use strict';

    const FEED_URL = 'feeds/ophthalmic-pulse.json';
    const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
    const SPEEDS = [12, 20, 32, 48, 72]; // pixels per second
    const SPEED_KEY = 'ophthalmic-gazette-speed';
    const FRONT_PAGE_SIZE = 7;
    const PAGE_SIZE = 6;
    const MAX_PAGES = 3;
    const SEARCH_LIMIT = 30;
    const SUMMARY_LIMIT = 520;
    const SUBSPECIALTIES = {
        cataract: ['cataract'],
        refractive: ['refractive surgical procedures', 'refractive surgery'],
        glaucoma: ['glaucoma'],
        retina: ['retinal diseases', 'vitreous body', 'retina'],
        cornea: ['corneal diseases', 'cornea'],
        pediatric: ['strabismus', 'amblyopia', 'pediatric ophthalmology'],
        oculoplastics: ['orbital diseases', 'eyelid diseases', 'oculoplastic'],
        uveitis: ['uveitis'],
        neuro: ['optic nerve diseases', 'neuro-ophthalmology'],
        surface: ['dry eye syndromes', 'ocular surface'],
        genetics: ['eye diseases, hereditary', 'inherited retinal'],
        oncology: ['eye neoplasms', 'ocular oncology'],
        ai: ['artificial intelligence', 'deep learning']
    };

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const state = {
        daily: null,
        journals: [],
        issnIndex: new Map(),
        edition: null,
        speed: 1,
        playing: false,
        pos: 0,
        last: 0,
        frame: 0,
        firstSeq: 0,
        lastSeq: -1,
        request: null,
        lastFocus: null,
        windowQueued: false
    };

    try {
        const stored = localStorage.getItem(SPEED_KEY);
        const saved = stored === null ? NaN : Number(stored);
        if (Number.isInteger(saved) && saved >= 0 && saved < SPEEDS.length) state.speed = saved;
    } catch { /* storage can be blocked */ }

    function escapeHtml(value) {
        return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    }

    function safeUrl(value) {
        try {
            const url = new URL(String(value || ''));
            return /^https?:$/.test(url.protocol) ? url.href : '';
        } catch { return ''; }
    }

    function normalizeIssn(value) {
        return String(value || '').toUpperCase().replace(/[^0-9X]/g, '').replace(/^(\d{4})(\d{3}[\dX])$/, '$1-$2');
    }

    function trimText(text, limit = SUMMARY_LIMIT) {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (clean.length <= limit) return clean;
        const cut = clean.slice(0, limit);
        return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), limit - 40)).replace(/[\s,;:.-]+$/, '')}…`;
    }

    function formatDate(value, style = 'medium') {
        const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
        if (Number.isNaN(date.getTime())) return String(value || '');
        return date.toLocaleDateString('en-GB', style === 'long'
            ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }
            : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    }

    const $ = id => document.getElementById(id);

    function createShell() {
        if ($('gazette-overlay')) return;
        const options = Object.keys(SUBSPECIALTIES).map(key => {
            const label = { neuro: 'Neuro-ophthalmology', surface: 'Ocular surface', ai: 'AI & imaging', pediatric: 'Paediatrics & strabismus', oculoplastics: 'Oculoplastics & orbit' }[key]
                || key.charAt(0).toUpperCase() + key.slice(1);
            return `<option value="${key}">${label}</option>`;
        }).join('');
        const overlay = document.createElement('div');
        overlay.className = 'gz-overlay';
        overlay.id = 'gazette-overlay';
        overlay.hidden = true;
        overlay.innerHTML = `
            <section class="gz-dialog" role="dialog" aria-modal="true" aria-labelledby="gz-title">
                <header class="gz-masthead">
                    <div class="gz-ears"><span id="gz-edition-date"></span><span id="gz-edition-meta"></span></div>
                    <h2 id="gz-title">The Ophthalmic Gazette</h2>
                    <p class="gz-tagline" id="gz-tagline">Recent papers from Q1 &amp; Q2 ophthalmology journals</p>
                    <button type="button" class="gz-close" id="gz-close" aria-label="Close the gazette">×</button>
                </header>
                <div class="gz-toolbar" role="toolbar" aria-label="Reader controls">
                    <button type="button" id="gz-prev" aria-label="Previous story">‹ <span>Previous</span></button>
                    <button type="button" id="gz-play" class="gz-play" aria-pressed="false">Play</button>
                    <button type="button" id="gz-next" aria-label="Next story"><span>Next</span> ›</button>
                    <label class="gz-speed" id="gz-speed-wrap">Speed <input type="range" id="gz-speed" min="1" max="${SPEEDS.length}" step="1"></label>
                    <button type="button" id="gz-search-toggle" aria-expanded="false" aria-controls="gz-search">Search PubMed</button>
                    <p class="gz-status" id="gz-status" aria-live="polite"></p>
                </div>
                <form class="gz-search" id="gz-search" hidden>
                    <label class="gz-field gz-field-wide">Keywords
                        <input type="search" id="gz-keywords" autocomplete="off" placeholder="e.g. faricimab, keratoconus crosslinking" maxlength="200"></label>
                    <label class="gz-field">Subspecialty
                        <select id="gz-subspecialty"><option value="">All</option>${options}</select></label>
                    <label class="gz-field">Published
                        <select id="gz-window"><option value="30">Last 30 days</option><option value="90">Last 3 months</option><option value="365">Last year</option><option value="1825">Last 5 years</option></select></label>
                    <label class="gz-field">Order
                        <select id="gz-sort"><option value="pub_date">Newest first</option><option value="relevance">Best match</option></select></label>
                    <div class="gz-search-actions">
                        <button type="submit" class="gz-primary">Search Q1 &amp; Q2 journals</button>
                        <button type="button" id="gz-today" hidden>Back to today's edition</button>
                        <button type="button" id="gz-export-txt">Export text</button>
                        <button type="button" id="gz-export-csv">Export CSV</button>
                    </div>
                    <p class="gz-search-note">Searches PubMed directly from your browser, limited to the journals in the Q1 &amp; Q2 list. Nothing is saved.</p>
                </form>
                <div class="gz-scroller" id="gz-scroller" tabindex="0" aria-label="Newspaper pages">
                    <div class="gz-pages" id="gz-pages"></div>
                </div>
            </section>`;
        document.body.appendChild(overlay);
    }

    // ---------- Editions ----------

    function setJournals(journals) {
        state.journals = Array.isArray(journals) ? journals : [];
        state.issnIndex = new Map();
        for (const journal of state.journals) {
            for (const issn of journal.issns || []) state.issnIndex.set(normalizeIssn(issn), journal);
        }
    }

    async function loadDaily() {
        let feed = null;
        try { feed = await OphthalmicPublications.load(FEED_URL); } catch { /* shown as empty */ }
        const gazette = feed?.gazette || {};
        setJournals(gazette.journals);
        const ranking = gazette.ranking || {};
        state.daily = {
            kind: 'daily',
            date: feed?.generatedAt || '',
            label: ranking.source ? `${ranking.source} ${ranking.year || ''} ${ranking.category || ''}`.replace(/\s+/g, ' ').trim() : '',
            papers: Array.isArray(gazette.papers) ? gazette.papers.filter(paper => safeUrl(paper.url)) : []
        };
        return state.daily;
    }

    function pageCount() {
        const total = state.edition?.papers.length || 0;
        if (!total) return 1;
        return total <= FRONT_PAGE_SIZE ? 1 : 1 + Math.ceil((total - FRONT_PAGE_SIZE) / PAGE_SIZE);
    }

    function pageRange(index) {
        if (index === 0) return [0, FRONT_PAGE_SIZE];
        const start = FRONT_PAGE_SIZE + (index - 1) * PAGE_SIZE;
        return [start, start + PAGE_SIZE];
    }

    function storyHtml(paper, number, lead) {
        const url = safeUrl(paper.url);
        const pubmed = safeUrl(paper.pubmedUrl || (paper.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${paper.pmid}/` : ''));
        const doi = paper.doi ? safeUrl(`https://doi.org/${paper.doi}`) : '';
        const byline = [paper.authors, paper.evidenceType].filter(Boolean).join(' · ');
        return `<article class="gz-story${lead ? ' gz-lead' : ''}" data-number="${number}">
            <p class="gz-kicker"><span class="gz-q gz-q${escapeHtml(paper.quartile === 'Q1' ? '1' : '2')}" title="Journal quartile">${escapeHtml(paper.quartile || '')}</span>${escapeHtml(paper.journal)}<span class="gz-dot">·</span><time datetime="${escapeHtml(paper.publicationDate)}">${escapeHtml(formatDate(paper.publicationDate))}</time></p>
            <h3><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(paper.title)}</a></h3>
            ${byline ? `<p class="gz-byline">${escapeHtml(byline)}</p>` : ''}
            <p class="gz-summary">${escapeHtml(paper.summary || 'No abstract is available. Open the paper for details.')}</p>
            <p class="gz-links">${doi ? `<a href="${escapeHtml(doi)}" target="_blank" rel="noopener noreferrer">DOI ↗</a>` : ''}${pubmed ? `<a href="${escapeHtml(pubmed)}" target="_blank" rel="noopener noreferrer">PubMed ↗</a>` : ''}${paper.pmid ? `<button type="button" data-related="${escapeHtml(paper.pmid)}">Related</button>` : ''}<button type="button" data-share="${number}">Share</button></p>
        </article>`;
    }

    function buildPage(seq) {
        const count = pageCount();
        const index = ((seq % count) + count) % count;
        const papers = state.edition.papers;
        const page = document.createElement('section');
        page.className = 'gz-page';
        page.dataset.seq = String(seq);
        const [start, end] = pageRange(index);
        const slice = papers.slice(start, end);
        const date = state.edition.date ? formatDate(state.edition.date) : '';
        page.innerHTML = `<header class="gz-page-head"><span>${index === 0 ? (seq === 0 ? 'Front page' : 'Front page, again') : `Page ${index + 1}`}</span><span>${escapeHtml(date)}</span></header>
            <div class="gz-grid">${slice.length
                ? slice.map((paper, offset) => storyHtml(paper, start + offset, index === 0 && offset === 0)).join('')
                : `<p class="gz-empty">${escapeHtml(state.edition.empty || 'No papers in this edition yet.')}</p>`}</div>`;
        return page;
    }

    function loops() {
        return pageCount() > 1;
    }

    function showEdition(edition) {
        state.edition = edition;
        const pages = $('gz-pages');
        pages.textContent = '';
        state.firstSeq = 0;
        state.lastSeq = 0;
        pages.appendChild(buildPage(0));
        const scroller = $('gz-scroller');
        scroller.scrollTop = 0;
        state.pos = 0;
        const total = edition.papers.length;
        $('gz-edition-date').textContent = edition.date ? formatDate(edition.date, 'long') : '';
        $('gz-edition-meta').textContent = edition.kind === 'search'
            ? `${total} result${total === 1 ? '' : 's'}`
            : `${total} papers · ${state.journals.length} journals${edition.label ? ` · ranked by ${edition.label}` : ''}`;
        $('gz-tagline').textContent = edition.kind === 'search'
            ? `Search edition: ${edition.query}`
            : 'Recent papers from Q1 & Q2 ophthalmology journals';
        $('gz-today').hidden = edition.kind !== 'search';
        ensureWindow();
        updateControls();
    }

    // ---------- Windowing ----------

    function ensureWindow() {
        state.windowQueued = false;
        const scroller = $('gz-scroller');
        const pages = $('gz-pages');
        if (!scroller || !pages.firstElementChild) return;
        const view = scroller.clientHeight || 600;
        const count = pageCount();
        // Ahead: keep at least one screen of unread pages below.
        let guard = 0;
        while (scroller.scrollTop + view * 2 > pages.scrollHeight && (loops() || state.lastSeq + 1 < count) && guard++ < 4) {
            state.lastSeq += 1;
            pages.appendChild(buildPage(state.lastSeq));
        }
        // Behind: drop pages that are well above the reading position.
        while (pages.childElementCount > MAX_PAGES) {
            const first = pages.firstElementChild;
            if (first.offsetHeight + view > scroller.scrollTop) break;
            const height = first.offsetHeight;
            first.remove();
            state.firstSeq += 1;
            scroller.scrollTop -= height;
            state.pos -= height;
        }
        // Back: restore the previous page when the reader scrolls up to the top.
        if (scroller.scrollTop < view * 0.25 && state.firstSeq > 0) {
            state.firstSeq -= 1;
            const page = buildPage(state.firstSeq);
            pages.insertBefore(page, pages.firstElementChild);
            scroller.scrollTop += page.offsetHeight;
            state.pos += page.offsetHeight;
            while (pages.childElementCount > MAX_PAGES) {
                pages.lastElementChild.remove();
                state.lastSeq -= 1;
            }
        }
    }

    function queueWindow() {
        if (state.windowQueued) return;
        state.windowQueued = true;
        requestAnimationFrame(ensureWindow);
    }

    // ---------- Auto-scroll ----------

    function canAutoScroll() {
        return !reduceMotion.matches && (state.edition?.papers.length || 0) > 0;
    }

    function setStatus(text) {
        const status = $('gz-status');
        if (status) status.textContent = text;
    }

    function updateControls() {
        const play = $('gz-play');
        const allowed = canAutoScroll();
        play.hidden = reduceMotion.matches;
        $('gz-speed-wrap').hidden = reduceMotion.matches;
        play.disabled = !allowed;
        play.setAttribute('aria-pressed', String(state.playing));
        play.textContent = state.playing ? 'Pause' : 'Play';
        $('gz-speed').value = String(state.speed + 1);
        if (reduceMotion.matches) setStatus('Auto-scroll is off because your device asks for reduced motion. Use Next and Previous.');
    }

    function tick(now) {
        state.frame = 0;
        if (!state.playing) return;
        const scroller = $('gz-scroller');
        const elapsed = Math.min(80, now - (state.last || now));
        state.last = now;
        if (!document.hidden) {
            state.pos += SPEEDS[state.speed] * elapsed / 1000;
            scroller.scrollTop = state.pos;
            ensureWindow();
            const max = scroller.scrollHeight - scroller.clientHeight;
            if (!loops() && scroller.scrollTop >= max - 1) {
                pause('End of the edition.');
                return;
            }
        }
        state.frame = requestAnimationFrame(tick);
    }

    function play() {
        if (!canAutoScroll()) { updateControls(); return; }
        state.playing = true;
        state.pos = $('gz-scroller').scrollTop;
        state.last = 0;
        if (!state.frame) state.frame = requestAnimationFrame(tick);
        setStatus('Scrolling. Tap or click the page to pause.');
        updateControls();
    }

    function pause(message = 'Paused.') {
        if (!state.playing) return;
        state.playing = false;
        if (state.frame) cancelAnimationFrame(state.frame);
        state.frame = 0;
        setStatus(message);
        updateControls();
    }

    function setSpeed(index) {
        state.speed = Math.max(0, Math.min(SPEEDS.length - 1, index));
        try { localStorage.setItem(SPEED_KEY, String(state.speed)); } catch { /* optional */ }
        updateControls();
    }

    // ---------- Stepping ----------

    function step(direction) {
        const scroller = $('gz-scroller');
        const top = scroller.getBoundingClientRect().top;
        const offsetOf = story => story.getBoundingClientRect().top - top;
        let stories = [...$('gz-pages').querySelectorAll('.gz-story')];
        let target = direction > 0
            ? stories.find(story => offsetOf(story) > 16)
            : [...stories].reverse().find(story => offsetOf(story) < -16);
        if (!target && direction > 0 && (loops() || state.lastSeq + 1 < pageCount())) {
            state.lastSeq += 1;
            $('gz-pages').appendChild(buildPage(state.lastSeq));
            stories = [...$('gz-pages').querySelectorAll('.gz-story')];
            target = stories.find(story => offsetOf(story) > 16);
        }
        if (!target && direction < 0 && state.firstSeq > 0) {
            scroller.scrollTop = 0;
            ensureWindow();
            stories = [...$('gz-pages').querySelectorAll('.gz-story')];
            target = [...stories].reverse().find(story => offsetOf(story) < -16);
        }
        if (!target) { setStatus(direction > 0 ? 'This is the last story.' : 'This is the first story.'); return; }
        scroller.scrollTop += offsetOf(target) - 10;
        state.pos = scroller.scrollTop;
        ensureWindow();
        $('gz-pages').querySelector('.gz-current')?.classList.remove('gz-current');
        target.classList.add('gz-current');
        const number = Number(target.dataset.number) + 1;
        setStatus(`Story ${number} of ${state.edition.papers.length}: ${target.querySelector('h3')?.textContent || ''}`);
    }

    // ---------- PubMed search (ported from Papers Fetcher) ----------

    function journalClause() {
        const issns = [...state.issnIndex.keys()];
        return issns.length ? `(${issns.map(issn => `"${issn}"[is]`).join(' OR ')})` : '';
    }

    function buildQuery({ keywords, subspecialty, days }) {
        const terms = [];
        if (keywords) terms.push(`(${keywords})`);
        const topic = SUBSPECIALTIES[subspecialty];
        if (topic) terms.push(`(${topic.map(term => `"${term}"[MeSH Terms] OR "${term}"[Title/Abstract]`).join(' OR ')})`);
        if (days) terms.push(`"last ${days} days"[dp]`);
        const journals = journalClause();
        if (journals) terms.push(journals);
        terms.push('hasabstract');
        return terms.join(' AND ');
    }

    async function eutils(path, params, signal, as = 'json') {
        const url = `${EUTILS}${path}?${new URLSearchParams({ db: 'pubmed', tool: 'ophthalmic-reading-room', ...params }).toString()}`;
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error(`PubMed returned ${response.status}`);
        return as === 'json' ? response.json() : response.text();
    }

    const pauseFor = ms => new Promise(resolve => setTimeout(resolve, ms));

    function evidenceType(title, types) {
        const text = `${title} ${types.join(' ')}`.toLowerCase();
        if (/meta-analysis|systematic review/.test(text)) return 'Systematic review';
        if (/randomized|randomised|clinical trial/.test(text)) return 'Clinical trial';
        if (/guideline|consensus/.test(text)) return 'Guideline / consensus';
        if (/cohort|case-control|cross-sectional|observational/.test(text)) return 'Observational study';
        if (/review/.test(text)) return 'Review';
        return 'Journal article';
    }

    // "2026 Dec 3" → "2026-12-03"; the online date, not the later print issue.
    function epubDate(value) {
        const match = String(value || '').match(/^(\d{4})\s+([A-Za-z]{3})\s+(\d{1,2})/);
        const month = match && ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(match[2].toLowerCase());
        return match && month >= 0 ? `${match[1]}-${String(month + 1).padStart(2, '0')}-${match[3].padStart(2, '0')}` : '';
    }

    function parseAbstracts(xml) {
        const abstracts = new Map();
        const doc = new DOMParser().parseFromString(xml, 'text/xml');
        for (const article of doc.querySelectorAll('PubmedArticle')) {
            const pmid = article.querySelector('MedlineCitation > PMID')?.textContent.trim();
            const parts = [...article.querySelectorAll('Abstract > AbstractText')].map(node => {
                const label = node.getAttribute('Label');
                return `${label ? `${label.charAt(0)}${label.slice(1).toLowerCase()}: ` : ''}${node.textContent.trim()}`;
            });
            if (pmid && parts.length) abstracts.set(pmid, trimText(parts.join(' ')));
        }
        return abstracts;
    }

    async function papersFor(ids, signal, limit = SEARCH_LIMIT) {
        if (!ids.length) return [];
        const summary = await eutils('esummary.fcgi', { id: ids.slice(0, 200).join(','), retmode: 'json' }, signal);
        const result = summary?.result || {};
        const papers = [];
        for (const id of result.uids || []) {
            const item = result[id];
            const journal = state.issnIndex.get(normalizeIssn(item?.issn)) || state.issnIndex.get(normalizeIssn(item?.essn));
            if (!journal) continue;
            const doi = (item.articleids || []).find(entry => entry.idtype === 'doi')?.value || '';
            const names = (item.authors || []).map(author => author.name).filter(Boolean);
            const sortDate = epubDate(item.epubdate) || String(item.sortpubdate || '').slice(0, 10).replace(/\//g, '-');
            const title = String(item.title || '').replace(/<[^>]+>/g, '').replace(/\.$/, '');
            papers.push({
                id, pmid: id, doi, title,
                authors: names.length > 3 ? `${names.slice(0, 3).join(', ')} et al.` : names.join(', '),
                journal: journal.name,
                quartile: journal.quartile,
                publicationDate: /^\d{4}-\d{2}-\d{2}$/.test(sortDate) ? sortDate : (item.pubdate || ''),
                evidenceType: evidenceType(title, item.pubtype || []),
                url: doi ? `https://doi.org/${doi}` : `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
                pubmedUrl: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
                summary: ''
            });
            if (papers.length >= limit) break;
        }
        if (papers.length) {
            await pauseFor(350); // NCBI asks keyless clients for at most three requests a second
            try {
                const abstracts = parseAbstracts(await eutils('efetch.fcgi', { id: papers.map(paper => paper.pmid).join(','), retmode: 'xml', rettype: 'abstract' }, signal, 'text'));
                for (const paper of papers) paper.summary = abstracts.get(paper.pmid) || '';
            } catch (error) {
                if (error.name === 'AbortError') throw error;
            }
        }
        return papers;
    }

    async function runSearch(describe, findIds, newestFirst = false) {
        state.request?.abort();
        const controller = new AbortController();
        state.request = controller;
        pause();
        setStatus(`Searching PubMed: ${describe}…`);
        try {
            if (!state.journals.length) await loadDaily();
            const ids = await findIds(controller.signal);
            await pauseFor(350);
            const papers = await papersFor(ids, controller.signal);
            if (controller.signal.aborted) return;
            if (newestFirst) papers.sort((a, b) => String(b.publicationDate).localeCompare(String(a.publicationDate)));
            showEdition({ kind: 'search', query: describe, date: new Date().toISOString(), papers, empty: 'No Q1 or Q2 journal papers matched. Try broader keywords or a longer period.' });
            setStatus(`${papers.length} paper${papers.length === 1 ? '' : 's'} found for ${describe}.`);
        } catch (error) {
            if (error.name !== 'AbortError') setStatus(`PubMed search failed: ${error.message}. The current edition is unchanged.`);
        } finally {
            if (state.request === controller) state.request = null;
        }
    }

    function submitSearch(event) {
        event.preventDefault();
        const keywords = $('gz-keywords').value.trim().slice(0, 200);
        const subspecialty = $('gz-subspecialty').value;
        const days = Number($('gz-window').value) || 30;
        const sort = $('gz-sort').value === 'relevance' ? 'relevance' : 'pub_date';
        const label = $('gz-subspecialty').selectedOptions[0]?.textContent;
        const describe = [keywords && `“${keywords}”`, subspecialty && label, $('gz-window').selectedOptions[0]?.textContent.toLowerCase()].filter(Boolean).join(' · ');
        runSearch(describe, async signal => {
            const found = await eutils('esearch.fcgi', { term: buildQuery({ keywords, subspecialty, days }), retmax: String(SEARCH_LIMIT), sort, retmode: 'json' }, signal);
            return found?.esearchresult?.idlist || [];
        }, sort === 'pub_date');
    }

    function findRelated(pmid) {
        const paper = state.edition.papers.find(item => item.pmid === pmid);
        runSearch(`papers related to “${trimText(paper?.title || pmid, 60)}”`, async signal => {
            const links = await eutils('elink.fcgi', { dbfrom: 'pubmed', id: pmid, linkname: 'pubmed_pubmed', retmode: 'json' }, signal);
            const ids = links?.linksets?.[0]?.linksetdbs?.find(set => set.linkname === 'pubmed_pubmed')?.links || [];
            return ids.filter(id => String(id) !== String(pmid)).map(String);
        });
    }

    async function share(number) {
        const paper = state.edition.papers[number];
        if (!paper) return;
        const url = safeUrl(paper.url);
        const text = `${paper.title} (${paper.journal}, ${paper.quartile})`;
        try {
            if (navigator.share) { await navigator.share({ title: paper.title, text, url }); return; }
            await navigator.clipboard.writeText(`${text}\n${url}`);
            setStatus('Paper title and link copied.');
        } catch (error) {
            if (error?.name !== 'AbortError') setStatus('Sharing is blocked here. Long-press the headline to copy its link.');
        }
    }

    function download(name, type, content) {
        const url = URL.createObjectURL(new Blob([content], { type }));
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function exportEdition(format) {
        const papers = state.edition?.papers || [];
        if (!papers.length) { setStatus('There is nothing to export in this edition.'); return; }
        const stamp = new Date().toISOString().slice(0, 10);
        if (format === 'csv') {
            const cell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
            const rows = [['Title', 'Authors', 'Journal', 'Quartile', 'Date', 'DOI', 'PMID', 'Link', 'Summary'],
                ...papers.map(paper => [paper.title, paper.authors, paper.journal, paper.quartile, paper.publicationDate, paper.doi, paper.pmid, paper.url, paper.summary])];
            download(`ophthalmic-gazette-${stamp}.csv`, 'text/csv', `﻿${rows.map(row => row.map(cell).join(',')).join('\r\n')}`);
        } else {
            const heading = state.edition.kind === 'search' ? `Search edition: ${state.edition.query}` : 'Recent papers from Q1 & Q2 ophthalmology journals';
            const body = papers.map((paper, index) => [`${index + 1}. ${paper.title}`, paper.authors, `${paper.journal} (${paper.quartile}) · ${paper.publicationDate}`, paper.summary, paper.url].filter(Boolean).join('\n')).join('\n\n');
            download(`ophthalmic-gazette-${stamp}.txt`, 'text/plain', `THE OPHTHALMIC GAZETTE\n${heading}\n\n${body}\n`);
        }
        setStatus(`Exported ${papers.length} papers.`);
    }

    // ---------- Dialog ----------

    async function open() {
        createShell();
        const overlay = $('gazette-overlay');
        state.lastFocus = document.activeElement;
        overlay.hidden = false;
        document.body.classList.add('gz-open');
        $('gz-close').focus();
        if (!state.edition) {
            setStatus('Loading today’s edition…');
            const daily = state.daily || await loadDaily();
            showEdition({ ...daily, empty: 'The first Q1 & Q2 edition arrives with the next nightly update. Meanwhile, search PubMed above.' });
            setStatus(daily.papers.length ? '' : 'No papers yet.');
            if (!daily.papers.length) toggleSearch(true);
        }
        updateControls();
        if (canAutoScroll()) play();
    }

    function close() {
        pause();
        state.request?.abort();
        const overlay = $('gazette-overlay');
        if (!overlay || overlay.hidden) return;
        overlay.hidden = true;
        document.body.classList.remove('gz-open');
        state.lastFocus?.focus?.();
    }

    function toggleSearch(force) {
        const form = $('gz-search');
        const show = typeof force === 'boolean' ? force : form.hidden;
        form.hidden = !show;
        $('gz-search-toggle').setAttribute('aria-expanded', String(show));
        if (show) { pause(); $('gz-keywords').focus(); }
    }

    function trapFocus(event) {
        if (event.key !== 'Tab') return;
        const focusable = [...$('gazette-overlay').querySelectorAll('button:not([disabled]), a[href], input, select, [tabindex="0"]')]
            .filter(node => node.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }

    function wire() {
        createShell();
        const overlay = $('gazette-overlay');
        const scroller = $('gz-scroller');
        $('gz-close').addEventListener('click', close);
        $('gz-play').addEventListener('click', () => (state.playing ? pause() : play()));
        $('gz-next').addEventListener('click', () => { pause(); step(1); });
        $('gz-prev').addEventListener('click', () => { pause(); step(-1); });
        $('gz-speed').addEventListener('input', event => setSpeed(Number(event.target.value) - 1));
        $('gz-search-toggle').addEventListener('click', () => toggleSearch());
        $('gz-search').addEventListener('submit', submitSearch);
        $('gz-today').addEventListener('click', async () => {
            showEdition(state.daily || await loadDaily());
            $('gz-scroller').focus();
            setStatus('Back to today’s edition.');
        });
        $('gz-export-txt').addEventListener('click', () => exportEdition('txt'));
        $('gz-export-csv').addEventListener('click', () => exportEdition('csv'));

        // A tap, swipe, wheel or key in the pages hands control to the reader.
        scroller.addEventListener('pointerdown', () => pause('Paused. Press Play to continue.'));
        scroller.addEventListener('touchstart', () => pause('Paused. Press Play to continue.'), { passive: true });
        scroller.addEventListener('wheel', () => pause('Paused. Press Play to continue.'), { passive: true });
        scroller.addEventListener('focusin', event => { if (event.target !== scroller) pause('Paused while you read.'); });
        scroller.addEventListener('scroll', () => {
            if (!state.playing || Math.abs(scroller.scrollTop - state.pos) > 3) state.pos = scroller.scrollTop;
            queueWindow();
        }, { passive: true });
        $('gz-pages').addEventListener('click', event => {
            const related = event.target.closest('[data-related]');
            if (related) findRelated(related.dataset.related);
            const shared = event.target.closest('[data-share]');
            if (shared) share(Number(shared.dataset.share));
        });

        overlay.addEventListener('keydown', event => {
            trapFocus(event);
            if (event.key === 'Escape') return; // handled on the document below
            if (event.target.closest('input, select, textarea')) return;
            if (event.key === ' ' && event.target === scroller) {
                event.preventDefault();
                if (state.playing) pause(); else play();
            } else if (['ArrowDown', 'ArrowRight', 'j'].includes(event.key)) {
                event.preventDefault(); pause(); step(1);
            } else if (['ArrowUp', 'ArrowLeft', 'k'].includes(event.key)) {
                event.preventDefault(); pause(); step(-1);
            } else if (event.key === '+' || event.key === '=') setSpeed(state.speed + 1);
            else if (event.key === '-') setSpeed(state.speed - 1);
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !overlay.hidden) { event.preventDefault(); close(); }
        });
        document.addEventListener('visibilitychange', () => { state.last = 0; });
        reduceMotion.addEventListener?.('change', () => { if (reduceMotion.matches) pause(); updateControls(); });
        window.addEventListener('resize', queueWindow);

        document.addEventListener('click', event => {
            if (event.target.closest('#desk-gazette, [data-open-gazette]')) {
                event.preventDefault();
                open();
            }
        });
    }

    // ---------- Home-page rotator ----------
    // The "Recent ophthalmology papers" desk on the home page cycles through
    // the daily Q1/Q2 edition, one headline at a time. Hover or focus holds
    // it; reduced motion turns rotation off (the arrows still work).

    const ROTATE_MS = 8000;
    const desk = { papers: [], index: 0, timer: 0, paused: reduceMotion.matches, hold: false };

    function deskPapers(feedResearch) {
        if (state.daily?.papers.length) return state.daily.papers;
        return (feedResearch || []).filter(paper => safeUrl(paper.url)).map(paper => ({ ...paper, quartile: '' }));
    }

    function renderDesk(manual = false) {
        const headline = $('desk-paper');
        if (!headline?.isConnected || !desk.papers.length) return;
        const paper = desk.papers[desk.index];
        const swap = () => {
            const quartile = paper.quartile ? `<span class="gz-q gz-q${paper.quartile === 'Q1' ? '1' : '2'}">${escapeHtml(paper.quartile)}</span>` : '';
            $('desk-paper-meta').innerHTML = `${quartile}${escapeHtml(paper.journal || '')}${paper.publicationDate ? ` · ${escapeHtml(formatDate(paper.publicationDate))}` : ''}`;
            headline.innerHTML = `<a href="${escapeHtml(safeUrl(paper.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(paper.title)}</a>`;
            $('desk-count').textContent = `${desk.index + 1} / ${desk.papers.length}`;
            $('desk-rotator').classList.remove('desk-fading');
        };
        $('desk-rotator').setAttribute('aria-live', manual ? 'polite' : 'off');
        if (reduceMotion.matches || manual || !headline.firstElementChild) { swap(); return; }
        $('desk-rotator').classList.add('desk-fading');
        setTimeout(swap, 260);
    }

    function updateDeskPause() {
        const button = $('desk-pause');
        if (!button) return;
        button.hidden = reduceMotion.matches;
        button.setAttribute('aria-label', desk.paused ? 'Resume rotating papers' : 'Pause rotating papers');
        button.setAttribute('aria-pressed', String(desk.paused));
        button.firstElementChild.textContent = desk.paused ? 'play_arrow' : 'pause';
    }

    function stepDesk(direction, manual) {
        if (!desk.papers.length) return;
        desk.index = (desk.index + direction + desk.papers.length) % desk.papers.length;
        renderDesk(manual);
    }

    function startDesk() {
        clearInterval(desk.timer);
        desk.timer = setInterval(() => {
            if (!$('desk-paper')?.isConnected) { clearInterval(desk.timer); return; }
            if (desk.paused || desk.hold || document.hidden || reduceMotion.matches) return;
            stepDesk(1, false);
        }, ROTATE_MS);
    }

    async function initDesk() {
        const rotator = $('desk-rotator');
        if (!rotator) return;
        let feed = null;
        try { feed = await OphthalmicPublications.load(FEED_URL); } catch { /* keep the static text */ }
        if (!state.daily) await loadDaily();
        desk.papers = deskPapers(feed?.research);
        if (!desk.papers.length) return;
        $('desk-rotator-controls').hidden = desk.papers.length < 2;
        renderDesk(true);
        rotator.setAttribute('aria-live', 'off');
        updateDeskPause();
        const edition = rotator.closest('.desk-edition') || rotator;
        edition.addEventListener('mouseenter', () => { desk.hold = true; });
        edition.addEventListener('mouseleave', () => { desk.hold = false; });
        edition.addEventListener('focusin', () => { desk.hold = true; });
        edition.addEventListener('focusout', event => { if (!edition.contains(event.relatedTarget)) desk.hold = false; });
        $('desk-prev').addEventListener('click', () => stepDesk(-1, true));
        $('desk-next').addEventListener('click', () => stepDesk(1, true));
        $('desk-pause').addEventListener('click', () => { desk.paused = !desk.paused; updateDeskPause(); });
        reduceMotion.addEventListener?.('change', updateDeskPause);
        startDesk();
    }

    window.OphthalmicGazette = { open, close };
    const start = () => { wire(); initDesk(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
})();
