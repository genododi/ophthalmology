// Shared by the infographic editor, Studio, Q&A and the release check.
const OphthalmicModels = (() => {
    const fallback = {
        gemini: ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.1-flash-lite'],
        openai: ['gpt-4.1', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4o-mini'],
        local: ['onnx-community/SmolLM2-135M-Instruct-ONNX']
    };
    const names = {
        gemini: /^gemini-(\d+(?:\.\d+)*)(?:-(flash-lite|flash|pro))(?:-(\d{3}))?$/,
        openai: /^gpt-(\d+(?:\.\d+)*|4o)(?:-(mini|nano))?(?:-(\d{4}-\d{2}-\d{2}))?$/,
        local: /^onnx-community\/SmolLM(\d+)-(\d+)M-Instruct-ONNX$/i
    };
    const recent = new Map();
    let published;
    async function json(url, headers) {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error('Model catalogue returned ' + response.status);
        return response.json();
    }

    function rank(provider, rows) {
        const values = rows.map(row => ({
            id: (row.name || row.id || '').replace(/^models\//, ''), row
        })).filter(({id, row}) => names[provider].test(id)
            && (provider !== 'gemini' || row.supportedGenerationMethods?.includes('generateContent'))
            && (provider !== 'local' || Number(id.match(names.local)[2]) <= 360));
        const tier = id => /flash-lite|nano/.test(id) ? 2 : /mini|pro/.test(id) ? 1 : 0;
        values.sort((a,b) => {
            const x = a.id.match(names[provider]), y = b.id.match(names[provider]);
            return y[1].localeCompare(x[1], 'en', {numeric:true})
                || tier(a.id) - tier(b.id)
                || (provider === 'local' ? Number(x[2]) - Number(y[2]) : 0)
                || (y[3] || '').localeCompare(x[3] || '');
        });
        return [...new Set(values.map(value => value.id))];
    }

    async function discover(provider, key) {
        if (provider === 'openai') return rank(provider, (await json('https://api.openai.com/v1/models', {Authorization: 'Bearer ' + key})).data);
        if (provider === 'local') return rank(provider, await json('https://huggingface.co/api/models?author=onnx-community&search=SmolLM&filter=onnx&limit=100'));
        const rows = [], seen = new Set();
        let token = '';
        do {
            const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
            url.searchParams.set('pageSize', '100');
            if (token) url.searchParams.set('pageToken', token);
            const page = await json(url, {'x-goog-api-key': key});
            rows.push(...(page.models || []));
            token = page.nextPageToken;
            if (seen.has(token)) break;
            seen.add(token);
        } while (token);
        return rank(provider, rows);
    }

    async function candidates(provider, key = '') {
        const cacheKey = provider + ':' + key;
        const cached = recent.get(cacheKey);
        if (cached && cached.expires > Date.now()) return cached.models;
        if (!published) published = globalThis.OphthalmicPortable?.defaults || json('model-defaults.json').catch(() => ({}));
        const release = (await published)[provider];
        let available = [];
        try { available = await discover(provider, key); } catch { /* use installed release */ }
        let working;
        try { working = localStorage.getItem('ophthalmic-working-' + provider); } catch { /* optional storage */ }
        const models = [...new Set([...available, working, release, ...fallback[provider]].filter(id => id && names[provider].test(id)))];
        recent.set(cacheKey, {models, expires: Date.now() + (available.length ? 3600000 : 60000)});
        return models;
    }
    function success(provider, id) {
        try { if (names[provider].test(id)) localStorage.setItem('ophthalmic-working-' + provider, id); } catch { /* optional storage */ }
    }
    return {candidates, discover, rank, success};
})();
if (typeof module !== 'undefined') module.exports = OphthalmicModels;
