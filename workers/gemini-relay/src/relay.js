// Pure helpers for the Gemini relay, kept free of Workers-only imports so
// they can be tested with Node's test runner.

// Gemini Flash and Flash-Lite only, e.g. gemini-3.8-flash,
// gemini-flash-latest, gemini-3.5-flash-lite.
const FLASH_MODEL = /^gemini-(?:\d+(?:\.\d+)*-)?flash(?:-lite)?(?:-latest|-\d{3})?$/;

export function checkModel(model) {
    return FLASH_MODEL.test(String(model || ''));
}

const positive = (value, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
};

export function parseLimits(env = {}) {
    return {
        perVisitorDaily: positive(env.DAILY_LIMIT_PER_VISITOR, 10),
        siteDaily: positive(env.DAILY_LIMIT_TOTAL, 200),
        perVisitorPerMinute: positive(env.BURST_LIMIT_PER_MINUTE, 3),
        maxOutputTokens: positive(env.MAX_OUTPUT_TOKENS, 65535),
        maxBodyBytes: positive(env.MAX_BODY_BYTES, 300000)
    };
}

// Only the fields the site sends are passed on. Tools such as Google Search
// grounding are refused so the free quota is spent on text generation only.
const ALLOWED_FIELDS = new Set(['contents', 'generationConfig', 'systemInstruction', 'safetySettings']);
const ALLOWED_CONFIG = new Set(['maxOutputTokens', 'responseMimeType', 'responseJsonSchema', 'responseSchema',
    'temperature', 'topP', 'topK', 'stopSequences', 'candidateCount', 'thinkingConfig']);

export function sanitizeGenerateBody(body, limits) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Request body must be a JSON object.');
    const unknown = Object.keys(body).filter(key => !ALLOWED_FIELDS.has(key));
    if (unknown.length) throw new Error(`Request field not allowed: ${unknown[0]}`);
    if (!Array.isArray(body.contents) || !body.contents.length) throw new Error('Request must include contents.');
    const config = { ...(body.generationConfig || {}) };
    const unknownConfig = Object.keys(config).filter(key => !ALLOWED_CONFIG.has(key));
    if (unknownConfig.length) throw new Error(`Request setting not allowed: ${unknownConfig[0]}`);
    config.maxOutputTokens = Math.min(positive(config.maxOutputTokens, limits.maxOutputTokens), limits.maxOutputTokens);
    config.candidateCount = 1;
    return { ...body, generationConfig: config };
}

// Visitors are counted by a hash of their IP address and the date, so no
// address is stored and yesterday's hash cannot be linked to today's.
export async function visitorKeyFor(ip, day) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${day}|${ip}`));
    return [...new Uint8Array(digest)].slice(0, 16).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

// Counters for one UTC day. `storage` needs async get/put (Durable Object
// storage, or a Map-backed stand-in in tests).
export class QuotaLedger {
    constructor(storage) {
        this.storage = storage;
    }

    async read(visitor) {
        const [site, entry] = await Promise.all([
            this.storage.get('site'),
            this.storage.get(`v:${visitor}`)
        ]);
        return { site: Number(site) || 0, entry: entry || { count: 0, recent: [] } };
    }

    async peek(visitor, limits) {
        const { site, entry } = await this.read(visitor);
        return {
            remaining: Math.max(0, Math.min(limits.perVisitorDaily - entry.count, limits.siteDaily - site)),
            limit: limits.perVisitorDaily
        };
    }

    async consume(visitor, limits, now = Date.now()) {
        const { site, entry } = await this.read(visitor);
        const recent = (entry.recent || []).filter(time => now - time < 60000);
        const secondsToMidnight = Math.max(60, Math.ceil((Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1) - now) / 1000));
        const remaining = Math.max(0, Math.min(limits.perVisitorDaily - entry.count, limits.siteDaily - site));
        if (entry.count >= limits.perVisitorDaily) return { ok: false, reason: 'visitor', remaining: 0, retryAfterSeconds: secondsToMidnight };
        if (site >= limits.siteDaily) return { ok: false, reason: 'site', remaining: 0, retryAfterSeconds: secondsToMidnight };
        if (recent.length >= limits.perVisitorPerMinute) return { ok: false, reason: 'burst', remaining, retryAfterSeconds: 60 };
        await this.storage.put({
            site: site + 1,
            [`v:${visitor}`]: { count: entry.count + 1, recent: [...recent, now] }
        });
        return { ok: true, remaining: remaining - 1, retryAfterSeconds: 0 };
    }

    async refund(visitor) {
        const { site, entry } = await this.read(visitor);
        if (entry.count <= 0) return;
        await this.storage.put({
            site: Math.max(0, site - 1),
            [`v:${visitor}`]: { count: entry.count - 1, recent: (entry.recent || []).slice(0, -1) }
        });
    }
}
