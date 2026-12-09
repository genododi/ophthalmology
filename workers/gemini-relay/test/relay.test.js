import test from 'node:test';
import assert from 'node:assert/strict';
import { QuotaLedger, checkModel, parseLimits, sanitizeGenerateBody, visitorKeyFor } from '../src/relay.js';

class MemoryStorage {
    constructor() { this.map = new Map(); }
    async get(key) { return structuredClone(this.map.get(key)); }
    async put(entries) { for (const [key, value] of Object.entries(entries)) this.map.set(key, structuredClone(value)); }
}

const limits = parseLimits({ DAILY_LIMIT_PER_VISITOR: '3', DAILY_LIMIT_TOTAL: '5', BURST_LIMIT_PER_MINUTE: '2', MAX_OUTPUT_TOKENS: '8000' });

test('only Gemini Flash models are relayed', () => {
    for (const model of ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-2.5-flash-001']) assert.ok(checkModel(model), model);
    for (const model of ['gemini-3.8-pro', 'gemini-ultra', 'imagen-4', 'gemini-3.8-flash/../pro', '']) assert.ok(!checkModel(model), model);
});

test('limits fall back to safe defaults', () => {
    assert.deepEqual(parseLimits({ DAILY_LIMIT_PER_VISITOR: 'x' }).perVisitorDaily, 10);
    assert.equal(parseLimits({ DAILY_LIMIT_TOTAL: '-4' }).siteDaily, 200);
});

test('request bodies are restricted and output is capped', () => {
    const body = sanitizeGenerateBody({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }], generationConfig: { maxOutputTokens: 65535, responseMimeType: 'application/json' } }, limits);
    assert.equal(body.generationConfig.maxOutputTokens, 8000);
    assert.equal(body.generationConfig.candidateCount, 1);
    assert.equal(sanitizeGenerateBody({ contents: [{ parts: [{ text: 'x' }] }] }, limits).generationConfig.maxOutputTokens, 8000);
    assert.throws(() => sanitizeGenerateBody({ contents: [{ parts: [] }], tools: [{ googleSearch: {} }] }, limits), /not allowed: tools/);
    assert.throws(() => sanitizeGenerateBody({ contents: [] }, limits), /contents/);
    assert.throws(() => sanitizeGenerateBody({ contents: [{}], generationConfig: { cachedContent: 'x' } }, limits), /not allowed/);
    assert.throws(() => sanitizeGenerateBody([], limits), /object/);
});

test('visitor keys are hashed and change every day', async () => {
    const a = await visitorKeyFor('203.0.113.9', '2026-12-09');
    assert.match(a, /^[0-9a-f]{32}$/);
    assert.ok(!a.includes('203'));
    assert.notEqual(a, await visitorKeyFor('203.0.113.9', '2026-12-10'));
    assert.equal(a, await visitorKeyFor('203.0.113.9', '2026-12-09'));
});

test('per-visitor, per-minute and site-wide limits are enforced', async () => {
    const ledger = new QuotaLedger(new MemoryStorage());
    const t = Date.UTC(2026, 11, 9, 12);
    assert.deepEqual((await ledger.consume('a', limits, t)).remaining, 2);
    assert.equal((await ledger.consume('a', limits, t + 1000)).ok, true);
    const burst = await ledger.consume('a', limits, t + 2000);
    assert.equal(burst.ok, false);
    assert.equal(burst.reason, 'burst');
    const third = await ledger.consume('a', limits, t + 70000);
    assert.equal(third.ok, true);
    assert.equal(third.remaining, 0);
    const daily = await ledger.consume('a', limits, t + 200000);
    assert.deepEqual([daily.ok, daily.reason], [false, 'visitor']);
    assert.equal(daily.retryAfterSeconds, 12 * 3600 - 200);
    assert.equal((await ledger.consume('b', limits, t)).ok, true);
    assert.equal((await ledger.consume('b', limits, t + 1)).ok, true);
    const site = await ledger.consume('c', limits, t);
    assert.deepEqual([site.ok, site.reason], [false, 'site']);
    assert.deepEqual(await ledger.peek('c', limits), { remaining: 0, limit: 3 });
});

test('refunds return a use when Google itself failed', async () => {
    const ledger = new QuotaLedger(new MemoryStorage());
    const t = Date.UTC(2026, 11, 9, 12);
    await ledger.consume('a', limits, t);
    await ledger.refund('a');
    assert.deepEqual(await ledger.peek('a', limits), { remaining: 3, limit: 3 });
    await ledger.refund('a');
    assert.deepEqual(await ledger.peek('a', limits), { remaining: 3, limit: 3 });
});
