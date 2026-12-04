import {mkdir, readFile, writeFile, copyFile, readdir, cp} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, '_site', 'Ophthalmic-Reading-Room');
await mkdir(out, {recursive:true});
const json = async name => JSON.parse(await readFile(path.join(root,name),'utf8'));
const library = await json('library-index.json');
// Daily files arrive between full index builds.
const editions = new Map(library.map(item => [String(item.id), item]));
for (const file of await readdir(path.join(root, 'daily/archive'))) {
    if (!file.endsWith('.json')) continue;
    const edition = await json('daily/archive/' + file);
    editions.set(String(edition.id), edition);
}
const content = {
    library:[...editions.values()],
    defaults:await json('model-defaults.json'),
    'daily/latest.json':await json('daily/latest.json'),
    'feeds/ophthalmic-pulse.json':await json('feeds/ophthalmic-pulse.json')
};
await writeFile(path.join(out, 'portable-data.js'), 'window.OphthalmicPortable = ' + JSON.stringify(content) + ';\n');

for (const name of ['style.css','model-catalog.js','model-defaults.json','published-data.js','ophthalmic-pulse.js','ophthalmic-pulse.css',
    'firebase-storage.js','community-submissions.js','community_data.json','mobile-billing-config.js','mobile-iap.js','mobile-iap.css',
    'moderation.html','favicon.ico','LICENSE']) {
    await copyFile(path.join(root,name),path.join(out,name));
}
await cp(path.join(root,'daily'),path.join(out,'daily'),{recursive:true});
await cp(path.join(root,'icons'),path.join(out,'icons'),{recursive:true});
const main = await readFile(path.join(root,'script.js'),'utf8');
// A classic deferred script can run from file URLs in browsers that block local modules.
// The function scope retains the isolation of the web build's module.
await writeFile(path.join(out,'script.js'), "(() => {\n'use strict';\n" + main + '\n})();\n');
for (const page of ['index.html','qa-generator.html']) {
    const html = (await readFile(path.join(root,page),'utf8'))
        .replace('<script src="model-catalog.js">','<script src="portable-data.js"></script>\n    <script src="model-catalog.js">')
        .replace('<script type="module" src="script.js','<script defer src="script.js')
        .replace(/\s*<link rel="manifest"[^>]*>/,'');
    await writeFile(path.join(out,page),html);
}
console.log('Portable app ready. Extract the folder and open index.html.');
