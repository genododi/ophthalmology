// Free Gemini relay for the Ophthalmology Reading Room.
//
// Public visitors without their own Google key can generate a limited number
// of infographics a day. The Google key lives only in this Worker as the
// GEMINI_API_KEY secret; the site never sees it. The relay:
//   - accepts requests only from the site's own address (ALLOWED_ORIGINS),
//   - forwards only Gemini Flash generateContent calls, with capped output,
//   - counts requests per visitor and for the whole site per UTC day in a
//     Durable Object, so limits are exact rather than per data centre.
// Prompts and IP addresses are never logged or stored; visitors are counted
// by a hash of their IP address and the date.

import { DurableObject } from 'cloudflare:workers';
import {
    QuotaLedger,
    checkModel,
    parseLimits,
    sanitizeGenerateBody,
    visitorKeyFor
} from './relay.js';

export class DailyQuota extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        this.ledger = new QuotaLedger(ctx.storage);
    }

    async consume(visitor, limits, now) {
        await this.ensureCleanup();
        return this.ledger.consume(visitor, limits, now);
    }

    async refund(visitor) {
        return this.ledger.refund(visitor);
    }

    async peek(visitor, limits) {
        return this.ledger.peek(visitor, limits);
    }

    // Each UTC day has its own object; clear it two days later so no
    // counters are kept longer than needed.
    async ensureCleanup() {
        if (await this.ctx.storage.getAlarm() === null) {
            await this.ctx.storage.setAlarm(Date.now() + 2 * 86400000);
        }
    }

    async alarm() {
        await this.ctx.storage.deleteAll();
    }
}

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
});

const errorBody = (status, code, message) => ({ error: { code: status, status: code, message } });

function corsHeaders(origin) {
    return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Expose-Headers': 'X-Quota-Remaining, X-Quota-Limit',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin'
    };
}

function log(fields) {
    console.log(JSON.stringify({ service: 'gemini-relay', ...fields }));
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin') || '';
        const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
        if (!allowed.includes(origin)) {
            log({ outcome: 'origin_rejected' });
            return json(403, errorBody(403, 'PERMISSION_DENIED', 'This relay only serves the Ophthalmology Reading Room.'));
        }
        const cors = corsHeaders(origin);
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

        if (!env.GEMINI_API_KEY) {
            return json(503, errorBody(503, 'UNAVAILABLE', 'Free generation is not set up yet.'), cors);
        }

        const limits = parseLimits(env);
        const now = Date.now();
        const day = new Date(now).toISOString().slice(0, 10);
        const visitor = await visitorKeyFor(request.headers.get('CF-Connecting-IP') || 'unknown', day);
        const quota = env.DAILY_QUOTA.get(env.DAILY_QUOTA.idFromName(day));

        if (request.method === 'GET' && url.pathname === '/quota') {
            const state = await quota.peek(visitor, limits);
            return json(200, { day, ...state }, cors);
        }

        const match = url.pathname.match(/^\/v1beta\/models\/([^/:]+):generateContent$/);
        if (request.method !== 'POST' || !match) {
            return json(404, errorBody(404, 'NOT_FOUND', 'Unknown endpoint.'), cors);
        }
        const model = decodeURIComponent(match[1]);
        if (!checkModel(model)) {
            return json(400, errorBody(400, 'INVALID_ARGUMENT', 'Only Gemini Flash models are available for free generation.'), cors);
        }

        const declaredLength = Number(request.headers.get('Content-Length') || 0);
        if (declaredLength > limits.maxBodyBytes) {
            return json(413, errorBody(413, 'INVALID_ARGUMENT', 'The topic and uploaded text are too long for free generation. Shorten them or use your own key.'), cors);
        }
        let body;
        try {
            const text = await request.text();
            if (text.length > limits.maxBodyBytes) {
                return json(413, errorBody(413, 'INVALID_ARGUMENT', 'The topic and uploaded text are too long for free generation. Shorten them or use your own key.'), cors);
            }
            body = sanitizeGenerateBody(JSON.parse(text), limits);
        } catch (error) {
            return json(400, errorBody(400, 'INVALID_ARGUMENT', error?.message?.startsWith('Request') ? error.message : 'Request was not valid JSON.'), cors);
        }

        const decision = await quota.consume(visitor, limits, now);
        const quotaHeaders = { 'X-Quota-Remaining': String(decision.remaining), 'X-Quota-Limit': String(limits.perVisitorDaily) };
        if (!decision.ok) {
            log({ outcome: 'limited', reason: decision.reason });
            const message = decision.reason === 'burst'
                ? 'Please wait a minute before generating again.'
                : decision.reason === 'site'
                    ? 'Today\'s free generations for the whole site have been used. Try again tomorrow, or add your own free Gemini key.'
                    : 'You have used today\'s free generations. Try again tomorrow, or add your own free Gemini key.';
            return json(429, errorBody(429, 'RESOURCE_EXHAUSTED', message), {
                ...cors,
                ...quotaHeaders,
                'Retry-After': decision.reason === 'burst' ? '60' : String(decision.retryAfterSeconds)
            });
        }

        let upstream;
        try {
            upstream = await fetch(`${env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com'}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
                body: JSON.stringify(body)
            });
        } catch {
            await quota.refund(visitor);
            log({ outcome: 'upstream_unreachable', model });
            return json(502, errorBody(502, 'UNAVAILABLE', 'Gemini could not be reached. Please try again.'), { ...cors, ...quotaHeaders });
        }

        // Google's own busy or quota errors are not the visitor's fault.
        if (upstream.status === 429 || upstream.status >= 500) {
            await quota.refund(visitor);
            quotaHeaders['X-Quota-Remaining'] = String(decision.remaining + 1);
        }
        log({ outcome: upstream.ok ? 'forwarded' : 'upstream_error', model, status: upstream.status });

        // Stream Google's response back without buffering it.
        const headers = new Headers({ ...cors, ...quotaHeaders });
        headers.set('Content-Type', upstream.headers.get('Content-Type') || 'application/json');
        const retryAfter = upstream.headers.get('Retry-After');
        if (retryAfter) headers.set('Retry-After', retryAfter);
        return new Response(upstream.body, { status: upstream.status, headers });
    }
};
