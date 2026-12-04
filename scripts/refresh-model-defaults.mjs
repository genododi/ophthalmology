import { readFile, writeFile } from 'node:fs/promises';
import catalog from '../model-catalog.js';

const file = new URL('../model-defaults.json', import.meta.url);
const existing = JSON.parse(await readFile(file));
const next = { ...existing };
const sample = 'https://example.org/study-17';
const prompt = 'Return JSON with a title, a sections array containing an object with a source field, and a questions array containing one question and answer. Copy this source into the source field exactly: ' + sample;

async function verify(provider, model, key) {
    const gemini = provider === 'gemini';
    const url = gemini ? 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent' : 'https://api.openai.com/v1/chat/completions';
    const options = gemini ? {
        contents: [{parts: [{text:prompt}]}],
        generationConfig: {responseMimeType:'application/json'}
    } : {model, messages:[{role:'user',content:prompt}], response_format:{type:'json_object'}};
    const response = await fetch(url, {
        method:'POST', signal:AbortSignal.timeout(45000),
        headers:{'Content-Type':'application/json', ...(gemini ? {'x-goog-api-key':key} : {Authorization:'Bearer '+key})},
        body:JSON.stringify(options)
    });
    if (!response.ok) return false;
    const payload = await response.json();
    const raw = gemini ? payload.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') : payload.choices?.[0]?.message?.content;
    const parsed = JSON.parse(raw);
    return Boolean(parsed.title && parsed.sections?.[0]?.source === sample && parsed.questions?.[0]?.question && parsed.questions[0].answer);
}

for (const [provider, key] of Object.entries({gemini:process.env.GEMINI_API_KEY, openai:process.env.OPENAI_API_KEY})) {
    if (!key) { console.log('Keeping the published ' + provider + ' default (no release credential).'); continue; }
    try {
        const [candidate] = await catalog.discover(provider, key);
        if (candidate && candidate !== existing[provider] && await verify(provider, candidate, key)) {
            next[provider] = candidate;
            console.log('Validated ' + candidate);
        }
    } catch { console.log('Model check unavailable. Keeping the published ' + provider + ' default.'); }
}
if (JSON.stringify(existing) !== JSON.stringify(next)) await writeFile(file, JSON.stringify(next, null, 2) + '\n');
