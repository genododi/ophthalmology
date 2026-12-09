const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Load the photo-relevance functions straight from script.js so the test
// measures the code the browser runs.
const source = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
const start = source.indexOf('const OPHTHALMIC_IMAGING_MODALITIES');
const end = source.indexOf('function isScientificClinicalOphthalmicImage');
assert.ok(start > 0 && end > start, 'photo relevance block not found in script.js');
const context = { TRUSTED_OPHTHALMIC_JOURNALS: [] };
vm.createContext(context);
vm.runInContext(`${source.slice(start, end)}
this.score = scoreClinicalImageRelevance;
this.expand = typeof expandOphthalmicAbbreviations === 'function' ? expandOphthalmicAbbreviations : null;
this.photoTopic = typeof buildClinicalPhotoSearchTopic === 'function' ? buildClinicalPhotoSearchTopic : null;
this.parentTopic = typeof getParentClinicalPhotoSearchTopic === 'function' ? getParentClinicalPhotoSearchTopic : null;`, context);

const photo = alt => ({ alt, description: '', searchMetadata: '', categories: '' });

// [topic, caption, should the photo be accepted?]
const FIXTURE = [
    // Correct condition, including abbreviations and British spelling.
    ['Diabetic macular oedema', 'Fundus photograph of diabetic macular edema with hard exudates', true],
    ['DME', 'Optical coherence tomography of diabetic macular oedema with intraretinal cysts', true],
    ['Diabetic macular edema', 'Spectral domain OCT scan, DME with subretinal fluid', true],
    ['Central retinal vein occlusion', 'Fundus photo of CRVO showing blood and thunder haemorrhages', true],
    ['CRVO', 'Central retinal vein occlusion, colour fundus photograph of the right eye', true],
    ['Retinal vein occlusion', 'Branch retinal vein occlusion fundus photograph with flame haemorrhages', true],
    ['Central retinal artery occlusion', 'Cherry red spot in central retinal artery occlusion, fundus photograph', true],
    ['Wet AMD', 'Neovascular age-related macular degeneration, OCT with subretinal fluid', true],
    ['Age-related macular degeneration', 'Geographic atrophy in dry AMD, fundus autofluorescence', true],
    ['Proliferative diabetic retinopathy', 'Neovascularisation of the disc in proliferative diabetic retinopathy, fundus', true],
    ['Diabetic retinopathy', 'Non-proliferative diabetic retinopathy with dot blot haemorrhages, fundus photograph', true],
    ['Primary open angle glaucoma', 'Glaucomatous optic disc cupping in POAG, fundus photograph', true],
    ['Acute angle closure glaucoma', 'Slit lamp photograph of acute angle closure with corneal oedema', true],
    ['Fungal keratitis', 'Slit lamp photograph of fungal keratitis with feathery margins and satellite lesions', true],
    ['Acanthamoeba keratitis', 'Ring infiltrate in Acanthamoeba keratitis, slit lamp image', true],
    ['Rhegmatogenous retinal detachment', 'Fundus photograph of a macula-off rhegmatogenous retinal detachment with horseshoe tear', true],
    ['Central serous chorioretinopathy', 'OCT of CSCR showing serous detachment of the neurosensory retina', true],
    ['Anterior uveitis', 'Hypopyon in acute anterior uveitis, slit lamp photograph', true],
    ['Papilloedema', 'Fundus photograph of bilateral papilledema with blurred disc margins', true],
    ['Keratoconus', 'Corneal topography map of keratoconus showing inferior steepening', true],
    ['Pterygium', 'Nasal pterygium encroaching on the cornea, clinical photograph of the eye', true],
    ['Retinoblastoma', 'Leukocoria and fundus photograph of retinoblastoma in a child', true],
    ['Cataract', 'Slit lamp photograph of a posterior subcapsular cataract', true],
    ['Optic neuritis', 'MRI orbit showing enhancement of the optic nerve in optic neuritis', true],
    ['Macular hole', 'OCT scan of a full thickness macular hole', true],

    // Look-alike conditions that share anatomy or wording.
    ['Diabetic macular oedema', 'Fundus photograph of age-related macular degeneration with drusen', false],
    ['Diabetic macular edema', 'OCT of macular edema secondary to central retinal vein occlusion', false],
    ['DME', 'Macular hole on optical coherence tomography', false],
    ['Central retinal vein occlusion', 'Cherry red spot in central retinal artery occlusion, fundus photograph', false],
    ['CRAO', 'Fundus photo of CRVO showing blood and thunder haemorrhages', false],
    ['Branch retinal vein occlusion', 'Central retinal vein occlusion, colour fundus photograph of the right eye', false],
    ['Wet AMD', 'Geographic atrophy in dry AMD, fundus autofluorescence', false],
    ['Dry age-related macular degeneration', 'Neovascular age-related macular degeneration, OCT with subretinal fluid', false],
    ['Proliferative diabetic retinopathy', 'Non-proliferative diabetic retinopathy with dot blot haemorrhages, fundus photograph', false],
    ['Non-proliferative diabetic retinopathy', 'Neovascularisation of the disc in proliferative diabetic retinopathy, fundus', false],
    ['Primary open angle glaucoma', 'Slit lamp photograph of acute angle closure with corneal oedema', false],
    ['Angle closure glaucoma', 'Glaucomatous optic disc cupping in POAG, fundus photograph', false],
    ['Fungal keratitis', 'Dendritic ulcer of herpes simplex keratitis stained with fluorescein', false],
    ['Bacterial keratitis', 'Ring infiltrate in Acanthamoeba keratitis, slit lamp image', false],
    ['Rhegmatogenous retinal detachment', 'Tractional retinal detachment in proliferative diabetic retinopathy, fundus', false],
    ['Anterior uveitis', 'Toxoplasma retinochoroiditis, fundus photograph of posterior uveitis', false],
    ['Papilloedema', 'Optic disc swelling in nonarteritic anterior ischemic optic neuropathy, fundus photograph', false],
    ['Orbital cellulitis', 'Preseptal cellulitis of the left eyelid, clinical photograph', false],
    ['Episcleritis', 'Necrotising scleritis of the eye, clinical photograph', false],
    ['Esotropia', 'Clinical photograph of a child with exotropia', false],

    // Anatomy-only overlap is not enough.
    ['Keratoconus', 'Slit lamp photograph of a normal cornea', false],
    ['Diabetic macular edema', 'Normal macula on OCT scan', false],
    ['Pterygium', 'Close-up photograph of a human eye, iris and pupil', false],
    ['Central serous chorioretinopathy', 'Fundus photograph of a normal retina and optic disc', false]
];

const run = () => FIXTURE.map(([topic, alt, expected]) => ({ topic, alt, expected, accepted: context.score(photo(alt), topic).accepted }));

test('clinical photo relevance matches the labelled fixture', () => {
    const results = run();
    const wrong = results.filter(row => row.accepted !== row.expected);
    const tp = results.filter(row => row.expected && row.accepted).length;
    const fp = results.filter(row => !row.expected && row.accepted).length;
    const positives = results.filter(row => row.expected).length;
    console.log(`photo relevance: ${results.length - wrong.length}/${results.length} correct; kept ${tp}/${positives} right photos; let through ${fp} wrong photos`);
    assert.deepEqual(wrong.map(row => `${row.expected ? 'missed' : 'let through'}: [${row.topic}] ${row.alt}`), []);
});

test('abbreviations expand to full condition names for searching', { skip: !context.expand }, () => {
    assert.equal(context.expand('DME treatment'), 'diabetic macular edema treatment');
    assert.equal(context.expand('CRVO vs BRVO'), 'central retinal vein occlusion vs branch retinal vein occlusion');
    assert.equal(context.expand('Dr Rao on glaucoma'), 'Dr Rao on glaucoma');
});

// Photo libraries match every word of a query, so teaching words in a title
// ("diagnosis", "management") must not reach the search.
test('photo searches use the condition name, not the whole title', { skip: !context.photoTopic }, () => {
    assert.equal(context.photoTopic('Diabetic Macular Edema: Diagnosis and Management'), 'diabetic macular edema');
    assert.equal(context.photoTopic('Neovascular AMD: Anti-VEGF Therapy Update'), 'neovascular age related macular degeneration');
    assert.equal(context.photoTopic('Papilloedema vs Pseudopapilloedema'), 'papilledema');
    assert.equal(context.photoTopic('CRVO: clinical approach'), 'central retinal vein occlusion');
    assert.equal(context.photoTopic('Corneal Cross-linking: Practical Update'), 'corneal cross linking');
    assert.equal(context.parentTopic('neovascular age related macular degeneration'), 'age related macular degeneration');
    assert.equal(context.parentTopic('keratoconus'), '');
});
