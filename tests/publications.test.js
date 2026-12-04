const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../published-data.js'), 'utf8');
const edition = require('../daily/latest.json');

function publications(fetch, portable = null, stored = null) {
    const context = {window:{OphthalmicPortable:portable}, fetch, AbortSignal,
        localStorage:{getItem:() => JSON.stringify(stored), setItem:() => {}}};
    return vm.runInNewContext(code + '\nOphthalmicPublications', context);
}
const file = 'daily/latest.json';

test('the website fetches its own dated Radar with citation links', async () => {
    const api = publications(async url => {
        assert.equal(url,file);
        return {ok:true, json:async () => edition};
    });
    const one = api.load(file), two = api.load(file);
    assert.equal(one, two);
    const result = await one;
    assert.equal(result.id, edition.id);
    assert.ok(result.data.sections.every(section => section.references.some(ref => ref.url)));
});

test('a first offline portable launch loads its bundled Radar', async () => {
    const api = publications(async () => { throw Error('offline'); }, {[file]:edition});
    assert.equal((await api.load(file)).title, edition.title);
});

test('a failed refresh retains a previously downloaded newer edition', async () => {
    const older = {...edition,id:'daily_20010101'};
    const api = publications(async () => { throw Error('offline'); }, {[file]:older}, edition);
    assert.equal((await api.load(file)).id, edition.id);
});

test('a bundled app refreshes from the public site without a local server', async () => {
    const api = publications(async url => {
        assert.equal(url,'https://genododi.github.io/ophthalmology/' + file);
        return {ok:true, json:async () => edition};
    }, {});
    assert.equal((await api.load(file)).id, edition.id);
});
