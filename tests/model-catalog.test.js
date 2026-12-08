const { test } = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../model-catalog.js');

test('Gemini discovery uses numeric releases and skips previews and specialist models', () => {
    const rows = ['3.8-flash','3.10-flash','3.10-flash-lite','3.10-flash-image','4-pro-preview','3.10-pro']
        .map(suffix => ({name:'models/gemini-' + suffix, supportedGenerationMethods:['generateContent']}));
    rows.push({name:'models/gemini-5-flash', supportedGenerationMethods:['embedContent']});
    assert.deepEqual(catalog.rank('gemini', rows), ['gemini-3.10-flash','gemini-3.8-flash']);
});

test('OpenAI selection excludes audio, research and realtime models', () => {
    const rows = ['gpt-5.10','gpt-5.9','gpt-5.10-mini','gpt-5-audio','gpt-realtime'].map(id => ({id}));
    assert.deepEqual(catalog.rank('openai', rows), ['gpt-5.10','gpt-5.10-mini','gpt-5.9']);
});

test('on-device discovery keeps new checkpoints within the compact inference budget', () => {
    const rows = ['SmolLM4-135M-Instruct-ONNX','SmolLM5-1700M-Instruct-ONNX','SmolLM2-135M-Instruct-ONNX'].map(name => ({id:'onnx-community/'+name}));
    assert.deepEqual(catalog.rank('local',rows),[rows[0].id,rows[2].id]);
});

test('catalog outage preserves the last working choice before built-in fallbacks', async t => {
    t.mock.method(global, 'fetch', async () => { throw Error('offline'); });
    const previous = Object.getOwnPropertyDescriptor(global, 'localStorage');
    Object.defineProperty(global, 'localStorage', {configurable:true, value:{getItem: () => 'gemini-3.9-flash'}});
    t.after(() => previous ? Object.defineProperty(global, 'localStorage', previous) : delete global.localStorage);
    const models = await catalog.candidates('gemini','offline-test');
    assert.deepEqual(models.slice(0,2), ['gemini-flash-latest', 'gemini-3.9-flash']);
});

test('Qwen sends only the selected OpenRouter credential and requested format', async t => {
    t.mock.method(global, 'fetch', async (url, request) => {
        assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
        assert.equal(request.headers.Authorization, 'Bearer unit-test');
        const body = JSON.parse(request.body);
        assert.equal(body.model, 'qwen/qwen4-35b-a3b');
        assert.deepEqual(body.response_format, {type:'json_object'});
        return {ok:true, json:async () => ({choices:[{message:{content:'sample'}}]})};
    });
    await assert.rejects(catalog.qwenChat('', [], 16), /OpenRouter API key/);
    assert.equal(await catalog.qwenChat('unit-test', [{role:'user', content:'Example'}], 16, true), 'sample');
});
