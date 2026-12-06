
const generateBtn = document.getElementById('generate-btn');
const apiKeyInput = document.getElementById('api-key');
const geminiKeyEntry = document.getElementById('gemini-key-entry');
const geminiKeyAddBtn = document.getElementById('gemini-key-add-btn');
const geminiKeyPoolElement = document.getElementById('gemini-key-pool');
const geminiKeySummary = document.getElementById('gemini-key-summary');
const geminiKeyVisibilityBtn = document.getElementById('gemini-key-visibility-btn');
const openaiKeyInput = document.getElementById('openai-api-key');
const topicInput = document.getElementById('topic-input');
const outputContainer = document.getElementById('output-container');
const generationSourceHint = document.getElementById('generation-source-hint');
const geminiKeyGroup = document.getElementById('gemini-key-group');
const openaiKeyGroup = document.getElementById('openai-key-group');
const geminiModelGroup = document.getElementById('gemini-model-group');
const hfAutoGroup = document.getElementById('hf-auto-group');
const hfAutoBadge = document.getElementById('hf-auto-badge');
const hfAutoStatus = document.getElementById('hf-auto-status');
const hfAutoStatusIcon = document.getElementById('hf-auto-status-icon');
const hfAutoProgress = document.getElementById('hf-auto-progress');
const hfAutoProgressBar = document.getElementById('hf-auto-progress-bar');

const MEDGEMMA_REPO = 'litert-community/medgemma-2-e4b-it-litert-lm';

// Keyless Hugging Face configuration. Transformers.js downloads public ONNX
// files directly from the Hub and performs inference inside the browser. The
// compact instruction model is used for a short clinical synthesis; the app's
// deterministic evidence-first builder owns the infographic structure so a
// complete result is still produced on devices that cannot run local ML.
const HF_TRANSFORMERS_JS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.0.1';
let HF_BROWSER_MODEL = {
    id: 'onnx-community/SmolLM2-135M-Instruct-ONNX',
    name: 'SmolLM2-135M-Instruct',
    webgpuDtype: 'q4f16',
    wasmDtype: 'q4'
};
const HF_AUTO_MODEL_WAIT_MS = 9000;
let hfBrowserGenerator = null;
let hfBrowserModelPromise = null;
let hfBrowserModelDevice = '';

// Gemini API keys stay browser-local. A localhost Keychain value can seed the pool.
const GEMINI_API_KEY_STORAGE = 'geminiApiKey';
const GEMINI_API_KEYS_STORAGE = 'geminiApiKeys';
const GEMINI_API_KEY_SELECTED_STORAGE = 'geminiApiKeySelected';
const GEMINI_LEGACY_RATE_LIMIT_UNTIL_STORAGE = 'geminiRateLimitUntil';
const GEMINI_LEGACY_BUNDLED_KEY_FINGERPRINT = 'AQ.Ab8:IxR9Q';
const LOCAL_DEV_KEY_ENDPOINT = '/local-dev/gemini-api-key';
const KEYCHAIN_ACCOUNT_LABEL = 'SMILE';

/** Default topic when the topic field is empty on first load. */
const TOPIC_DEFAULT_SEED = "today's trendy articles in ophthalmic journals";

let geminiApiKeys = [];
let revealGeminiApiKeys = false;

function isLocalDevHost() {
    if (isCapacitorNativeApp()) return false;
    const h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

function isCapacitorNativeApp() {
    const cap = window.Capacitor;
    if (!cap) return false;
    const platform = typeof cap.getPlatform === 'function' ? cap.getPlatform() : cap.platform;
    return platform === 'ios' || platform === 'android';
}

function isValidGeminiApiKey(key) {
    if (!key || typeof key !== 'string') return false;
    const v = key.trim();
    return (v.startsWith('AIza') || v.startsWith('AQ.')) && v.length >= 30 && v !== KEYCHAIN_ACCOUNT_LABEL;
}

function isLegacyBundledGeminiApiKey(key) {
    const value = String(key || '').trim();
    return `${value.slice(0, 6)}:${value.slice(-5)}` === GEMINI_LEGACY_BUNDLED_KEY_FINGERPRINT;
}

function createGeminiKeyRecord(key) {
    return {
        id: `gemini-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        key: key.trim(),
        status: 'ready',
        message: '',
        attempts: 0,
        successes: 0,
        failures: 0,
        blocked: false,
        cooldownUntil: 0
    };
}

function getGeminiKeyCooldownMs(item) {
    return Math.max(0, (Number(item?.cooldownUntil) || 0) - Date.now());
}

function getGeminiKeyScore(item) {
    const attempts = Number(item?.attempts) || 0;
    return attempts ? Math.round(((Number(item?.successes) || 0) / attempts) * 100) : null;
}

function getRecommendedGeminiKeyRecord() {
    return geminiApiKeys.slice().sort((a, b) => {
        const aBlocked = Boolean(a?.blocked);
        const bBlocked = Boolean(b?.blocked);
        const aCoolingDown = getGeminiKeyCooldownMs(a) > 0;
        const bCoolingDown = getGeminiKeyCooldownMs(b) > 0;
        const aScore = getGeminiKeyScore(a);
        const bScore = getGeminiKeyScore(b);
        return Number(aBlocked) - Number(bBlocked) ||
            Number(aCoolingDown) - Number(bCoolingDown) ||
            (bScore ?? -1) - (aScore ?? -1) ||
            (Number(b.successes) || 0) - (Number(a.successes) || 0) ||
            (Number(a.failures) || 0) - (Number(b.failures) || 0);
    })[0] || null;
}

function persistGeminiApiKeys() {
    try {
        localStorage.setItem(GEMINI_API_KEYS_STORAGE, JSON.stringify(geminiApiKeys));
    } catch (e) {
        console.warn('[Gemini API] Could not persist key pool', e);
    }
}

function getSelectedGeminiKeyId() {
    try {
        return localStorage.getItem(GEMINI_API_KEY_SELECTED_STORAGE) || '';
    } catch (_) {
        return '';
    }
}

function getSelectedGeminiKeyRecord() {
    const selectedId = getSelectedGeminiKeyId();
    const selected = geminiApiKeys.find(item => item.id === selectedId) || null;
    return (selected && !selected.blocked ? selected : null)
        || geminiApiKeys.find(item => !item.blocked)
        || selected
        || geminiApiKeys[0]
        || null;
}

function selectGeminiApiKey(id) {
    const selected = geminiApiKeys.find(item => item.id === id) || geminiApiKeys[0] || null;
    try {
        if (selected) localStorage.setItem(GEMINI_API_KEY_SELECTED_STORAGE, selected.id);
        else localStorage.removeItem(GEMINI_API_KEY_SELECTED_STORAGE);
    } catch (_) { /* private mode */ }
    if (apiKeyInput) apiKeyInput.value = selected?.key || '';
    renderGeminiKeyPool();
}

async function fetchLocalDevGeminiKey() {
    if (!isLocalDevHost()) return null;
    try {
        const res = await fetch(LOCAL_DEV_KEY_ENDPOINT, { cache: 'no-store' });
        if (!res.ok) return null;
        const text = (await res.text()).trim();
        return isValidGeminiApiKey(text) ? text : null;
    } catch (_) { /* local server may be offline */ }
    return null;
}

function splitGeminiApiKeys(raw) {
    return String(raw || '')
        .split(/[\s,;]+/)
        .map(key => key.trim())
        .filter(key => isValidGeminiApiKey(key) && !isLegacyBundledGeminiApiKey(key));
}

function maskGeminiApiKey(key) {
    if (revealGeminiApiKeys) return key;
    return `${key.slice(0, 6)}${'\u2022'.repeat(12)}${key.slice(-5)}`;
}

function renderGeminiKeyPool() {
    if (!geminiKeyPoolElement) return;
    const selected = getSelectedGeminiKeyRecord();

    if (!geminiApiKeys.length) {
        geminiKeyPoolElement.innerHTML = '<div class="gemini-key-empty">No keys saved</div>';
    } else {
        const recommended = getRecommendedGeminiKeyRecord();
        geminiKeyPoolElement.innerHTML = geminiApiKeys.map((item, index) => {
            const score = getGeminiKeyScore(item);
            const stats = score === null ? 'Not tested yet' : `${score}% success · ${item.successes}/${item.attempts}`;
            return `
            <div class="gemini-key-item status-${escapeHtml(item.status)}" title="${escapeHtml(item.message || 'Ready to use')}">
                <label class="gemini-key-select">
                    <input type="radio" name="gemini-api-key-choice" value="${escapeHtml(item.id)}" ${selected?.id === item.id ? 'checked' : ''} ${item.blocked ? 'disabled' : ''}>
                    <span class="gemini-key-name">Key ${index + 1}${recommended?.id === item.id ? ' · Recommended' : ''}</span>
                    <code>${escapeHtml(maskGeminiApiKey(item.key))}</code>
                    <small class="gemini-key-score">${escapeHtml(stats)}</small>
                </label>
                <span class="gemini-key-status">${escapeHtml(item.status)}</span>
                <button type="button" class="icon-btn gemini-key-remove" data-key-id="${escapeHtml(item.id)}" title="Remove key" aria-label="Remove Key ${index + 1}">
                    <span class="material-symbols-rounded">close</span>
                </button>
            </div>`;
        }).join('');
    }

    if (geminiKeySummary) {
        const failed = geminiApiKeys.filter(item => item.status === 'failed').length;
        const blocked = geminiApiKeys.filter(item => item.blocked).length;
        const recommended = getRecommendedGeminiKeyRecord();
        const score = getGeminiKeyScore(recommended);
        geminiKeySummary.textContent = `${geminiApiKeys.length} saved${blocked ? `, ${blocked} blocked` : ''}${failed ? `, ${failed} failed` : ''}${recommended && !recommended.blocked ? ` · Key ${geminiApiKeys.indexOf(recommended) + 1} recommended${score === null ? '' : ` (${score}%)`}` : ''}`;
    }
    if (geminiKeyVisibilityBtn) {
        geminiKeyVisibilityBtn.innerHTML = `<span class="material-symbols-rounded">${revealGeminiApiKeys ? 'visibility_off' : 'visibility'}</span>`;
        geminiKeyVisibilityBtn.title = revealGeminiApiKeys ? 'Mask saved keys' : 'Reveal saved keys';
    }

    geminiKeyPoolElement.querySelectorAll('input[name="gemini-api-key-choice"]').forEach(input => {
        input.addEventListener('change', () => selectGeminiApiKey(input.value));
    });
    geminiKeyPoolElement.querySelectorAll('.gemini-key-remove').forEach(button => {
        button.addEventListener('click', () => removeGeminiApiKey(button.dataset.keyId));
    });
}

function addGeminiApiKeys(raw) {
    const keys = splitGeminiApiKeys(raw);
    const addedRecords = [];
    keys.forEach(key => {
        const existing = geminiApiKeys.find(item => item.key === key);
        if (existing) {
            if (existing.blocked || existing.status === 'failed' || existing.status === 'cooldown') {
                existing.blocked = false;
                existing.status = 'ready';
                existing.message = '';
                existing.cooldownUntil = 0;
                addedRecords.push(existing);
            }
            return;
        }
        const record = createGeminiKeyRecord(key);
        geminiApiKeys.push(record);
        addedRecords.push(record);
    });
    if (!addedRecords.length) return 0;
    // A newly entered key is normally intended to replace a quota-exhausted
    // selection. Select it immediately instead of retrying the stale key first.
    try { localStorage.removeItem(GEMINI_LEGACY_RATE_LIMIT_UNTIL_STORAGE); } catch (_) { /* private mode */ }
    persistGeminiApiKeys();
    selectGeminiApiKey(addedRecords[0].id);
    return addedRecords.length;
}

function removeGeminiApiKey(id) {
    geminiApiKeys = geminiApiKeys.filter(item => item.id !== id);
    persistGeminiApiKeys();
    selectGeminiApiKey(getSelectedGeminiKeyRecord()?.id || '');
}

function setGeminiApiKeyStatus(id, status, message = '') {
    const item = geminiApiKeys.find(keyItem => keyItem.id === id);
    if (!item) return;
    item.status = status;
    item.message = message;
    persistGeminiApiKeys();
    renderGeminiKeyPool();
}

function recordGeminiKeyOutcome(id, succeeded, message = '') {
    const item = geminiApiKeys.find(keyItem => keyItem.id === id);
    if (!item) return;
    item.attempts = (Number(item.attempts) || 0) + 1;
    if (succeeded) item.successes = (Number(item.successes) || 0) + 1;
    else item.failures = (Number(item.failures) || 0) + 1;
    item.status = succeeded ? 'success' : 'failed';
    item.message = message;
    if (succeeded) {
        item.blocked = false;
        item.cooldownUntil = 0;
    }
    persistGeminiApiKeys();
    renderGeminiKeyPool();
}

function recordGeminiKeyRateLimit(id, error) {
    const item = geminiApiKeys.find(keyItem => keyItem.id === id);
    if (!item) return;
    const requestedDelayMs = Number(error?.retryAfterMs) || GEMINI_REQUEST_WINDOW_MS;
    const cooldownMs = error?.dailyQuota
        ? Math.max(requestedDelayMs, 24 * 60 * 60 * 1000)
        : Math.max(requestedDelayMs, 1000);
    item.attempts = (Number(item.attempts) || 0) + 1;
    item.failures = (Number(item.failures) || 0) + 1;
    item.cooldownUntil = Date.now() + cooldownMs;
    item.status = 'cooldown';
    item.message = error?.dailyQuota
        ? 'Daily project quota reached'
        : `Rate limited · retry in about ${Math.max(1, Math.ceil(cooldownMs / 1000))}s`;
    persistGeminiApiKeys();
    renderGeminiKeyPool();
}

function recordGeminiKeyBlocked(id) {
    const item = geminiApiKeys.find(keyItem => keyItem.id === id);
    if (!item) return;
    item.attempts = (Number(item.attempts) || 0) + 1;
    item.failures = (Number(item.failures) || 0) + 1;
    item.blocked = true;
    item.cooldownUntil = 0;
    item.status = 'blocked';
    item.message = 'Google denied this project access. Resolve the restriction in Google Cloud before retrying this key.';
    persistGeminiApiKeys();
    renderGeminiKeyPool();
}

function getGeminiApiKeyRotation() {
    const selected = getSelectedGeminiKeyRecord();
    if (!selected) return [];
    return [selected, ...geminiApiKeys.filter(item => item.id !== selected.id)];
}

function handleAddGeminiApiKeys() {
    const raw = geminiKeyEntry?.value || '';
    const added = addGeminiApiKeys(raw);
    if (geminiKeyEntry) geminiKeyEntry.value = '';
    showToast(added ? `${added} Gemini key${added === 1 ? '' : 's'} added.` : 'No new valid Gemini keys found.', added ? 'success' : 'warning');
}

async function initGeminiApiKeys() {
    try {
        const stored = JSON.parse(localStorage.getItem(GEMINI_API_KEYS_STORAGE) || '[]');
        if (Array.isArray(stored)) {
            geminiApiKeys = stored
                .filter(item => isValidGeminiApiKey(item?.key) && !isLegacyBundledGeminiApiKey(item.key))
                .map(item => {
                    const blocked = Boolean(item.blocked)
                        || item.status === 'blocked'
                        || /project has been denied access|access restricted/i.test(String(item.message || ''));
                    return {
                        ...createGeminiKeyRecord(item.key),
                        ...item,
                        attempts: Number(item.attempts) || 0,
                        successes: Number(item.successes) || 0,
                        failures: Number(item.failures) || 0,
                        blocked,
                        cooldownUntil: Number(item.cooldownUntil) || 0,
                        status: blocked ? 'blocked' : (item.status === 'trying' ? 'ready' : (item.status || 'ready'))
                    };
                });
        }
        const legacyKey = localStorage.getItem(GEMINI_API_KEY_STORAGE) || '';
        if (isValidGeminiApiKey(legacyKey) && !isLegacyBundledGeminiApiKey(legacyKey) && !geminiApiKeys.some(item => item.key === legacyKey)) {
            geminiApiKeys.unshift(createGeminiKeyRecord(legacyKey));
        }
        localStorage.removeItem(GEMINI_API_KEY_STORAGE);
        // Older builds stored one quota cooldown for every key. That prevented
        // a new key from a different project from being used until the old
        // project's delay expired.
        localStorage.removeItem(GEMINI_LEGACY_RATE_LIMIT_UNTIL_STORAGE);
    } catch (_) {
        geminiApiKeys = [];
    }

    // Local Keychain/config is authoritative for local development. Check it
    // on every load so a rotated key is not hidden behind stale localStorage.
    if (isLocalDevHost()) {
        const localDevKey = await fetchLocalDevGeminiKey();
        if (localDevKey && !isLegacyBundledGeminiApiKey(localDevKey) && !geminiApiKeys.some(item => item.key === localDevKey)) {
            addGeminiApiKeys(localDevKey);
        }
    }
    persistGeminiApiKeys();
    selectGeminiApiKey(getSelectedGeminiKeyRecord()?.id || '');

    geminiKeyAddBtn?.addEventListener('click', handleAddGeminiApiKeys);
    geminiKeyEntry?.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            handleAddGeminiApiKeys();
        }
    });
    geminiKeyVisibilityBtn?.addEventListener('click', () => {
        revealGeminiApiKeys = !revealGeminiApiKeys;
        renderGeminiKeyPool();
    });
}

function initTopicDefault() {
    if (!topicInput || topicInput.value.trim()) return;
    topicInput.value = TOPIC_DEFAULT_SEED;
}

function getSelectedGenerationSource() {
    const checked = document.querySelector('input[name="generation-source"]:checked');
    return checked ? checked.value : 'web-llm';
}

function setGenerationGroupState(group, disabled) {
    if (!group) return;
    group.classList.toggle('is-disabled', disabled);
    group.hidden = disabled;
    group.querySelectorAll('input, button, select, textarea').forEach(el => {
        el.disabled = disabled;
    });
}

function updateGenerationSourceUI() {
    const source = getSelectedGenerationSource();
    setGenerationGroupState(geminiKeyGroup, source !== 'gemini');
    setGenerationGroupState(openaiKeyGroup, source !== 'openai');
    setGenerationGroupState(hfAutoGroup, source !== 'web-llm');
    if (geminiModelGroup) geminiModelGroup.hidden = source !== 'gemini';

    if (!generationSourceHint) return;
    if (source === 'web-llm') {
        generationSourceHint.textContent = 'MedGemma 2 E4B runs locally with WebGPU. Compact mode is available without credentials.';
    } else if (source === 'gemini') {
        generationSourceHint.textContent = 'Use a browser-side Gemini API key for direct in-app generation.';
    } else {
        generationSourceHint.textContent = 'Use a browser-side OpenAI API key for direct in-app generation.';
    }
}

function setHFAutoModelStatus({ state = 'starting', message = '', progress = null, icon = 'progress_activity', spinning = false } = {}) {
    if (hfAutoBadge) {
        hfAutoBadge.dataset.state = state;
        hfAutoBadge.textContent = state === 'ready' ? 'Ready'
            : state === 'fallback' ? 'Auto fallback'
                : state === 'error' ? 'Limited' : 'Loading';
    }
    if (hfAutoStatus && message) hfAutoStatus.textContent = message;
    if (hfAutoStatusIcon) {
        hfAutoStatusIcon.textContent = icon;
        hfAutoStatusIcon.classList.toggle('is-spinning', spinning);
    }
    if (Number.isFinite(progress)) {
        const bounded = Math.max(0, Math.min(100, Number(progress)));
        if (hfAutoProgress) hfAutoProgress.setAttribute('aria-valuenow', String(Math.round(bounded)));
        if (hfAutoProgressBar) hfAutoProgressBar.style.width = `${bounded}%`;
    }
}

function handleHFAutoModelProgress(event = {}) {
    const progress = Number(event.progress);
    if (event.status === 'ready') {
        setHFAutoModelStatus({ state: 'starting', message: 'Optimizing the on-device model…', progress: 96, icon: 'memory', spinning: true });
        return;
    }
    if (Number.isFinite(progress)) {
        setHFAutoModelStatus({
            state: 'starting',
            message: `Downloading and caching the keyless model… ${Math.round(progress)}%`,
            progress,
            icon: 'download',
            spinning: false
        });
    }
}

async function loadHFAutoModel() {
    if (hfBrowserGenerator) return hfBrowserGenerator;
    if (hfBrowserModelPromise) return hfBrowserModelPromise;

    hfBrowserModelPromise = (async () => {
        setHFAutoModelStatus({ state: 'starting', message: 'Loading Hugging Face Transformers.js…', progress: 2, icon: 'progress_activity', spinning: true });
        const { pipeline, env } = await import(HF_TRANSFORMERS_JS_URL);
        env.allowLocalModels = false;
        env.useBrowserCache = true;
        const useWebGPU = Boolean(navigator.gpu);
        hfBrowserModelDevice = useWebGPU ? 'WebGPU' : 'WASM';
        setHFAutoModelStatus({
            state: 'starting',
            message: `Downloading the model once for ${hfBrowserModelDevice}…`,
            progress: 4,
            icon: 'download',
            spinning: false
        });
        const models = await OphthalmicModels.candidates('local');
        let lastError;
        for (const id of models) {
            try {
                hfBrowserGenerator = await pipeline('text-generation', id, {
                    device: useWebGPU ? 'webgpu' : 'wasm',
                    dtype: useWebGPU ? HF_BROWSER_MODEL.webgpuDtype : HF_BROWSER_MODEL.wasmDtype,
                    progress_callback: handleHFAutoModelProgress
                });
                HF_BROWSER_MODEL = { ...HF_BROWSER_MODEL, id, name: id.split('/').pop().replace(/-ONNX$/i, '') };
                OphthalmicModels.success('local', id);
                break;
            } catch (error) { lastError = error; }
        }
        if (!hfBrowserGenerator) throw lastError;
        setHFAutoModelStatus({
            state: 'ready',
            message: `${HF_BROWSER_MODEL.name} is cached and ready on ${hfBrowserModelDevice}.`,
            progress: 100,
            icon: 'check_circle'
        });
        return hfBrowserGenerator;
    })().catch(error => {
        hfBrowserModelPromise = null;
        setHFAutoModelStatus({
            state: 'fallback',
            message: 'This device cannot load the local model. Automatic clinical generation remains available.',
            progress: 100,
            icon: 'offline_bolt'
        });
        console.warn('[HF Med Auto] Browser model unavailable:', error?.message || error);
        throw error;
    });
    return hfBrowserModelPromise;
}

function initHuggingFaceAutoModel() {
    try { localStorage.removeItem('hfApiToken'); } catch { /* storage unavailable */ }
    const update = () => {
        const configured = Boolean(document.getElementById('hf-med-file').files[0] || document.getElementById('hf-med-token').value.trim());
        setHFAutoModelStatus({ state: 'ready', icon: 'memory', progress: 0, message: configured
            ? 'MedGemma 2 E4B will load when you generate.'
            : 'Compact mode until a MedGemma file or read token is supplied.' });
    };
    document.getElementById('hf-med-file').addEventListener('change', update);
    document.getElementById('hf-med-token').addEventListener('input', update);
    update();
}

function initGenerationSourceSelector() {
    const preferred = localStorage.getItem('ophthalmic-generation-source');
    const choice = ['gemini','openai','web-llm'].includes(preferred) ? preferred
        : (getGeminiApiKeyRotation().length ? 'gemini' : 'web-llm');
    const selected = document.querySelector(`input[name="generation-source"][value="${choice}"]`);
    if (selected) selected.checked = true;
    document.querySelectorAll('input[name="generation-source"]').forEach(input => {
        input.addEventListener('change', () => {
            localStorage.setItem('ophthalmic-generation-source', input.value);
            updateGenerationSourceUI();
        });
    });
    updateGenerationSourceUI();
}

// ============================================
// RESOURCE FILE UPLOAD HANDLING (PDF/TXT)
// ============================================

const resourceUpload = document.getElementById('resource-upload');
const uploadTriggerBtn = document.getElementById('upload-trigger-btn');
const uploadedFilesList = document.getElementById('uploaded-files-list');

// Store extracted text from uploaded files
let uploadedResourcesText = [];

/**
 * Extract text from PDF using PDF.js
 */
async function extractPDFText(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = async function (e) {
            try {
                if (typeof pdfjsLib === 'undefined') {
                    reject(new Error('PDF.js library not loaded'));
                    return;
                }

                const typedArray = new Uint8Array(e.target.result);
                const pdf = await pdfjsLib.getDocument(typedArray).promise;
                let fullText = '';

                for (let i = 1; i <= pdf.numPages; i++) {
                    const page = await pdf.getPage(i);
                    const textContent = await page.getTextContent();
                    const pageText = textContent.items.map(item => item.str).join(' ');
                    fullText += pageText + '\n\n';
                }

                resolve(fullText.trim());
            } catch (err) {
                reject(err);
            }
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsArrayBuffer(file);
    });
}

/**
 * Extract text from TXT file
 */
async function extractTXTText(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsText(file);
    });
}

/**
 * Extract text from DOCX file using Mammoth.js
 */
async function extractDOCXText(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = async function (e) {
            try {
                if (typeof mammoth === 'undefined') {
                    reject(new Error('Mammoth.js library not loaded'));
                    return;
                }
                const arrayBuffer = e.target.result;
                const result = await mammoth.extractRawText({ arrayBuffer: arrayBuffer });
                if (result.value) {
                    resolve(result.value.trim());
                } else {
                    resolve('');
                }
            } catch (err) {
                reject(err);
            }
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsArrayBuffer(file);
    });
}

/**
 * Format file size for display
 */
function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

/**
 * Render the uploaded files list
 */
function renderUploadedFiles() {
    if (!uploadedFilesList) return;

    if (uploadedResourcesText.length === 0) {
        uploadedFilesList.innerHTML = '';
        return;
    }

    uploadedFilesList.innerHTML = uploadedResourcesText.map((item, index) => `
        <div class="uploaded-file-item ${item.status}" data-index="${index}">
            <div class="uploaded-file-info">
                <span class="material-symbols-rounded">${item.type === 'pdf' ? 'picture_as_pdf' : (item.type === 'docx' || item.type === 'doc' ? 'article' : 'description')}</span>
                <span class="uploaded-file-name" title="${item.name}">${item.name}</span>
                <span class="uploaded-file-size">(${formatFileSize(item.size)})</span>
            </div>
            ${item.status !== 'processing' ? `
                <button class="remove-file-btn" onclick="removeUploadedFile(${index})" title="Remove file">
                    <span class="material-symbols-rounded">close</span>
                </button>
            ` : ''}
        </div>
    `).join('');
}

/**
 * Remove an uploaded file
 */
window.removeUploadedFile = function (index) {
    uploadedResourcesText.splice(index, 1);
    renderUploadedFiles();
};

/**
 * Handle file upload
 */
async function handleFileUpload(files) {
    for (const file of files) {
        let fileType = 'txt';
        const lowerName = file.name.toLowerCase();
        if (lowerName.endsWith('.pdf')) {
            fileType = 'pdf';
        } else if (lowerName.endsWith('.docx')) {
            fileType = 'docx';
        } else if (lowerName.endsWith('.doc')) {
            fileType = 'doc';
        }

        // Add to list with processing status
        const fileEntry = {
            name: file.name,
            size: file.size,
            type: fileType,
            status: 'processing',
            text: ''
        };
        uploadedResourcesText.push(fileEntry);
        renderUploadedFiles();

        try {
            let text;
            if (fileType === 'pdf') {
                text = await extractPDFText(file);
            } else if (fileType === 'docx') {
                text = await extractDOCXText(file);
            } else if (fileType === 'doc') {
                throw new Error('.doc format is not fully supported in the browser. Please save as .docx and try again.');
            } else {
                text = await extractTXTText(file);
            }

            fileEntry.text = text;
            fileEntry.status = 'success';
        } catch (err) {
            console.error(`Error extracting text from ${file.name}:`, err);
            fileEntry.status = 'error';
            fileEntry.error = err.message;
        }

        renderUploadedFiles();
    }
}

/**
 * Get combined text from all uploaded resources
 */
function getUploadedResourcesText() {
    return uploadedResourcesText
        .filter(item => item.status === 'success' && item.text)
        .map(item => `[Source: ${item.name}]\n${item.text}`)
        .join('\n\n---\n\n');
}

// Setup file upload event listeners
if (uploadTriggerBtn && resourceUpload) {
    uploadTriggerBtn.addEventListener('click', () => resourceUpload.click());

    resourceUpload.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
            handleFileUpload(Array.from(e.target.files));
            e.target.value = ''; // Reset input so same file can be re-uploaded
        }
    });
}

// Add Print Button Logic if not present (will be added to HTML separately)
function setupPrintButton() {
    const printBtn = document.getElementById('print-btn');
    if (printBtn) {
        printBtn.addEventListener('click', () => {
            window.print();
        });
    }
}

const downloadBtn = document.getElementById('download-pdf-btn');

// Home Button Logic
const homeBtn = document.getElementById('home-btn');
if (homeBtn) {
    homeBtn.addEventListener('click', () => {
        if (confirm("Return to Home? This will clear current work.")) {
            window.location.reload();
        }
    });
}

// Sidebar Toggle Functionality
const sidebar = document.getElementById('sidebar');
const sidebarToggle = document.getElementById('sidebar-toggle');
const appContainer = document.querySelector('.app-container');

function collapseSidebar() {
    if (sidebar && appContainer) {
        sidebar.classList.add('collapsed');
        appContainer.classList.add('sidebar-collapsed');
    }
}

function expandSidebar() {
    if (sidebar && appContainer) {
        sidebar.classList.remove('collapsed');
        appContainer.classList.remove('sidebar-collapsed');
    }
}

function toggleSidebar() {
    if (sidebar && sidebar.classList.contains('collapsed')) {
        expandSidebar();
    } else {
        collapseSidebar();
    }
}

if (sidebarToggle) {
    sidebarToggle.addEventListener('click', toggleSidebar);
}

function setupPosterButton() {
    const posterBtn = document.getElementById('poster-btn');
    if (posterBtn) {
        posterBtn.addEventListener('click', () => {
            const sheet = document.querySelector('.poster-sheet');
            if (sheet) {
                const isLandscape = sheet.classList.toggle('landscape');
                document.body.classList.toggle('landscape-mode');

                if (isLandscape) {
                    posterBtn.classList.add('active-btn');
                    posterBtn.innerHTML = '<span class="material-symbols-rounded">crop_portrait</span>';
                    posterBtn.title = "Switch to Portrait";
                } else {
                    posterBtn.classList.remove('active-btn');
                    posterBtn.innerHTML = '<span class="material-symbols-rounded">panorama</span>';
                    posterBtn.title = "Switch to Landscape";
                    sheet.style.fontSize = '';
                }
            }
        });
    }

    // Always enable download button if it exists
    if (downloadBtn) {
        downloadBtn.style.display = 'flex';
        downloadBtn.addEventListener('click', () => {
            const sheet = document.querySelector('.poster-sheet');
            if (sheet) exportToPDF(sheet);
            else alert("Please generate an infographic first.");
        });
    }
}

function fitContentToLandscape(sheet) {
    if (!sheet.classList.contains('landscape')) return;

    let fontSize = 16;
    sheet.style.fontSize = `${fontSize}px`;

    const minFontSize = 10;
    const maxIterations = 20;
    let i = 0;

    while (sheet.scrollHeight > sheet.clientHeight && fontSize > minFontSize && i < maxIterations) {
        fontSize -= 0.5;
        sheet.style.fontSize = `${fontSize}px`;
        i++;
    }
}

// TEXT-RENDERED PDF EXPORT (NOT IMAGE-BASED)
async function exportToPDFLegacy(element) {
    try {
        if (downloadBtn) {
            downloadBtn.disabled = true;
            downloadBtn.innerHTML = '<span class="material-symbols-rounded" style="margin-right:0;">hourglass_top</span>';
            document.body.style.cursor = 'wait';
        }

        if (!currentInfographicData) {
            alert("No infographic data available for export.");
            if (downloadBtn) {
                downloadBtn.disabled = false;
                downloadBtn.innerHTML = '<span class="material-symbols-rounded">download</span>';
                document.body.style.cursor = 'default';
            }
            return;
        }

        const isLandscape = element.classList.contains('landscape');
        const orientation = isLandscape ? 'landscape' : 'portrait';
        const data = currentInfographicData;

        // Create PDF with text rendering
        const pdf = new jspdf.jsPDF({
            orientation: orientation,
            unit: 'mm',
            format: 'a4'
        });
        // Reset spacing explicitly for every export.  jsPDF keeps this state
        // on the document, and a non-zero value makes measured lines wider
        // than their cells, producing the uneven letter spacing seen in PDFs.
        pdf.setCharSpace(0);
        pdf.setLineHeightFactor(1.15);

        const pageWidth = pdf.internal.pageSize.getWidth();
        const pageHeight = pdf.internal.pageSize.getHeight();
        // Keep all text and borders well inside the physical printable area.
        // This produces a consistent visual relationship between the content
        // and A4 side margins without making table columns unduly narrow.
        const margin = 14;
        const contentWidth = pageWidth - (margin * 2);
        let yPos = margin;

        // Color definitions
        const colors = {
            primary: [37, 99, 235],      // Blue
            primaryDark: [30, 41, 59],   // Dark blue-gray
            text: [31, 41, 55],          // Dark text
            textSecondary: [75, 85, 99], // Secondary text
            red: [220, 38, 38],
            green: [16, 185, 129],
            yellow: [245, 158, 11],
            purple: [139, 92, 246],
            border: [226, 232, 240]
        };

        // Paragraph vertical spacing between consecutive text lines (mm)
        const PARA_SPACING = 2.2;

        // Character spacing is deliberately left at jsPDF's default. Previously,
        // the renderer applied charSpace after measuring a line with
        // splitTextToSize, so text that appeared to fit was expanded into the
        // margin and clipped in the saved PDF.
        const normalizePdfText = (value) => String(value ?? '')
            // Built-in jsPDF Helvetica does not reliably encode these glyphs.
            // Use clear ASCII equivalents instead of producing corrupted cells.
            .replace(/≥/g, '>=')
            .replace(/≤/g, '<=')
            .replace(/≈/g, '~');
        const writeText = (text, x, y, options) => pdf.text(
            Array.isArray(text) ? text.map(normalizePdfText) : normalizePdfText(text),
            x,
            y,
            options
        );

        // Helper: Add new page if needed
        const checkPageBreak = (neededHeight) => {
            if (yPos + neededHeight > pageHeight - margin) {
                pdf.addPage();
                yPos = margin;
                return true;
            }
            return false;
        };

        // Helper: Draw colored box
        const drawBox = (x, y, w, h, color, filled = true) => {
            if (filled) {
                pdf.setFillColor(...color);
                pdf.rect(x, y, w, h, 'F');
            } else {
                pdf.setDrawColor(...color);
                pdf.rect(x, y, w, h, 'S');
            }
        };

        // Header bar
        drawBox(0, 0, pageWidth, 8, colors.primary);
        yPos = 12;

        // Title
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(24);
        pdf.setTextColor(...colors.primaryDark);
        const titleLines = pdf.splitTextToSize(data.title || 'Infographic', contentWidth);
        writeText(titleLines, margin, yPos);
        yPos += titleLines.length * 11 + 6;

        // Summary
        if (data.summary) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(11);
            pdf.setTextColor(...colors.textSecondary);
            const summaryLines = pdf.splitTextToSize(data.summary, contentWidth);
            writeText(summaryLines, margin, yPos);
            yPos += summaryLines.length * 6.5 + PARA_SPACING + 8;
        }

        // Separator line
        pdf.setDrawColor(...colors.border);
        pdf.setLineWidth(0.5);
        pdf.line(margin, yPos, pageWidth - margin, yPos);
        yPos += 12;

        // Sections
        if (data.sections && Array.isArray(data.sections)) {
            // Helper: Auto-fit text block with font size adjustment
            const autoFitTextBlock = (text, maxWidth, maxFontSize = 10, minFontSize = 7) => {
                const textStr = String(text || '');
                let fontSize = maxFontSize;
                let lines;
                let lineHeight;

                while (fontSize >= minFontSize) {
                    pdf.setFontSize(fontSize);
                    lineHeight = fontSize * 0.58;
                    lines = pdf.splitTextToSize(textStr, maxWidth);

                    // Accept if reasonable line count
                    if (lines.length <= 8) {
                        return { fontSize, lines, lineHeight };
                    }
                    fontSize -= 0.5;
                }

                // Use minimum and accept any line count
                pdf.setFontSize(minFontSize);
                lineHeight = minFontSize * 0.58;
                lines = pdf.splitTextToSize(textStr, maxWidth);
                return { fontSize: minFontSize, lines, lineHeight };
            };

            for (const section of data.sections) {
                // Estimate section height for page break check
                checkPageBreak(30);

                // Section title with color indicator
                const themeColor = colors[section.color_theme] || colors.primary;

                // Color bar for section
                drawBox(margin, yPos - 2, 3, 8, themeColor);

                pdf.setFont('helvetica', 'bold');
                pdf.setFontSize(14);
                pdf.setTextColor(...colors.primaryDark);
                writeText(section.title || 'Section', margin + 6, yPos + 4);
                yPos += 14;

                // Section content based on type
                pdf.setFont('helvetica', 'normal');
                pdf.setFontSize(10);
                pdf.setTextColor(...colors.text);

                switch (section.type) {
                    case 'red_flag':
                        const flags = Array.isArray(section.content) ? section.content : [section.content];
                        for (const flag of flags) {
                            // Auto-fit the flag text
                            const fit = autoFitTextBlock(displayText(flag), contentWidth - 14, 10, 7);
                            const flagHeight = fit.lines.length * fit.lineHeight + PARA_SPACING + 2;

                            checkPageBreak(flagHeight);

                            // Red warning indicator
                            pdf.setFillColor(...colors.red);
                            pdf.circle(margin + 2, yPos + 2, 1.5, 'F');

                            // Draw all lines
                            pdf.setFontSize(fit.fontSize);
                            pdf.setTextColor(...colors.red);
                            fit.lines.forEach((line, idx) => {
                                writeText(line, margin + 8, yPos + idx * fit.lineHeight);
                            });
                            yPos += flagHeight;
                        }
                        pdf.setTextColor(...colors.text);
                        break;

                    case 'chart':
                        const chartData = section.content?.data || [];
                        for (const item of chartData) {
                            const chartLabel = displayText(item?.label ?? item?.name ?? item?.title ?? '');
                            const chartValue = clampPercent(item?.value ?? item);
                            // Auto-fit chart label
                            const labelFit = autoFitTextBlock(chartLabel, contentWidth * 0.68, 9, 7);
                            const labelHeight = labelFit.lines.length * labelFit.lineHeight;

                            checkPageBreak(labelHeight + 8);

                            pdf.setFontSize(labelFit.fontSize);
                            labelFit.lines.forEach((line, idx) => {
                                writeText(line, margin, yPos + idx * labelFit.lineHeight);
                            });
                            yPos += labelHeight + 2.5;

                            // Draw bar background
                            drawBox(margin, yPos, contentWidth * 0.7, 5, [226, 232, 240]);
                            // Draw bar fill
                            const barWidth = (contentWidth * 0.7) * (chartValue / 100);
                            drawBox(margin, yPos, barWidth, 5, themeColor);
                            // Value text
                            pdf.setFontSize(8);
                            writeText(`${chartValue}%`, margin + contentWidth * 0.72, yPos + 4);
                            yPos += 9;
                        }
                        break;

                    case 'remember':
                        const mem = section.content || {};

                        // Auto-fit explanation text
                        const expFit = autoFitTextBlock(mem.explanation || '', contentWidth - 14, 10, 7);
                        const expHeight = expFit.lines.length * expFit.lineHeight;
                        const boxHeight = Math.max(24, 14 + expHeight + PARA_SPACING + 4);

                        checkPageBreak(boxHeight + 6);

                        // Mnemonic box
                        drawBox(margin, yPos, contentWidth, boxHeight, [253, 252, 255]);
                        pdf.setDrawColor(...colors.purple);
                        pdf.rect(margin, yPos, contentWidth, boxHeight, 'S');

                        // Mnemonic title
                        pdf.setFont('helvetica', 'bold');
                        pdf.setFontSize(18);
                        pdf.setTextColor(...colors.purple);
                        writeText(displayText(mem.mnemonic || 'REMEMBER'), margin + contentWidth / 2, yPos + 8, { align: 'center' });

                        // Explanation - all lines
                        pdf.setFont('helvetica', 'normal');
                        pdf.setFontSize(expFit.fontSize);
                        pdf.setTextColor(...colors.text);
                        expFit.lines.forEach((line, idx) => {
                            writeText(line, margin + 5, yPos + 16 + idx * expFit.lineHeight);
                        });
                        yPos += boxHeight + 6;
                        break;

                    case 'mindmap':
                        const map = section.content || {};
                        checkPageBreak(25);

                        // Center concept
                        pdf.setFillColor(...colors.primaryDark);
                        const centerText = displayText(map.center || 'Concept');
                        pdf.setFontSize(10);
                        const centerWidth = pdf.getTextWidth(centerText) + 10;
                        pdf.roundedRect(margin + (contentWidth - centerWidth) / 2, yPos, centerWidth, 8, 2, 2, 'F');
                        pdf.setTextColor(255, 255, 255);
                        pdf.setFont('helvetica', 'bold');
                        writeText(centerText, margin + contentWidth / 2, yPos + 5.5, { align: 'center' });
                        yPos += 14;

                        // Branches - with auto-fit for each
                        pdf.setTextColor(...colors.text);
                        pdf.setFont('helvetica', 'normal');
                        const branches = map.branches || [];
                        const numBranchCols = Math.min(branches.length, 3);
                        const branchWidth = contentWidth / numBranchCols;

                        for (let i = 0; i < branches.length; i++) {
                            if (i > 0 && i % 3 === 0) {
                                yPos += 12;
                            }

                            const colIdx = i % 3;
                            const branchX = margin + colIdx * branchWidth;

                            // Auto-fit branch text
                            const branchFit = autoFitTextBlock(displayText(branches[i]), branchWidth - 8, 9, 6);
                            const branchHeight = Math.max(8, branchFit.lines.length * branchFit.lineHeight + 5);

                            checkPageBreak(branchHeight);

                            drawBox(branchX, yPos, branchWidth - 3, branchHeight, [248, 250, 252]);
                            pdf.setDrawColor(...colors.border);
                            pdf.rect(branchX, yPos, branchWidth - 3, branchHeight, 'S');

                            pdf.setFontSize(branchFit.fontSize);
                            branchFit.lines.forEach((line, idx) => {
                                writeText(line, branchX + 2, yPos + 3 + idx * branchFit.lineHeight);
                            });
                        }
                        yPos += 14;
                        break;

                    case 'key_point':
                    case 'process':
                        const points = Array.isArray(section.content) ? section.content : [section.content];
                        for (let i = 0; i < points.length; i++) {
                            // Auto-fit point text
                            const pointFit = autoFitTextBlock(displayText(points[i]), contentWidth - 14, 10, 7);
                            const pointHeight = pointFit.lines.length * pointFit.lineHeight + PARA_SPACING + 1;

                            checkPageBreak(pointHeight);

                            // Bullet
                            pdf.setFillColor(...themeColor);
                            pdf.circle(margin + 2, yPos + 2, 1.2, 'F');

                            // All text lines
                            pdf.setFontSize(pointFit.fontSize);
                            pointFit.lines.forEach((line, idx) => {
                                writeText(line, margin + 8, yPos + idx * pointFit.lineHeight);
                            });
                            yPos += pointHeight;
                        }
                        break;

                    case 'table':
                        if (section.content?.headers && section.content?.rows) {
                            const { headers, rows } = normalizeSlideTable(section.content);
                            const numCols = headers.length;
                            if (numCols === 0) {
                                yPos += 8;
                                break;
                            }

                            // Allocate space by the amount of text in each column,
                            // while retaining a usable minimum for every cell. Equal
                            // columns make narrative fields needlessly tiny and force
                            // the PDF into unreadably small type.
                            const tableWidth = contentWidth;
                            const columnWeights = headers.map((header, colIndex) => {
                                const samples = [header, ...rows.map(row => Array.isArray(row) ? row[colIndex] : '')];
                                const averageLength = samples.reduce((total, value) =>
                                    total + String(value ?? '').replace(/\s+/g, ' ').length, 0) / Math.max(1, samples.length);
                                return Math.max(1, Math.min(3.2, Math.sqrt(averageLength || 1)));
                            });
                            const totalWeight = columnWeights.reduce((total, weight) => total + weight, 0);
                            const minColumnWidth = Math.min(26, tableWidth / numCols * 0.72);
                            const rawWidths = columnWeights.map(weight => Math.max(minColumnWidth, tableWidth * weight / totalWeight));
                            const rawWidthTotal = rawWidths.reduce((total, width) => total + width, 0);
                            const colWidths = rawWidths.map(width => width * tableWidth / rawWidthTotal);
                            const colX = colWidths.reduce((positions, width) => {
                                positions.push(positions[positions.length - 1] + width);
                                return positions;
                            }, [margin]);
                            const actualTableWidth = tableWidth;

                            // Helper: Auto-size text to fit in cell
                            // Returns { fontSize, lines, lineHeight }
                            const autoFitText = (text, maxWidth, maxFontSize = 8.5, minFontSize = 6) => {
                                const cellText = String(text || '');
                                let fontSize = maxFontSize;
                                let lines;
                                let lineHeight;

                                while (fontSize >= minFontSize) {
                                    pdf.setFontSize(fontSize);
                                    lineHeight = fontSize * 0.52; // comfortable line height for cells
                                    lines = pdf.splitTextToSize(cellText, maxWidth);

                                    // Keep body type legible. Rows that are taller than
                                    // a page are continued below instead of being clipped
                                    // or reduced to microscopic text.
                                    if (lines.length <= 10) {
                                        return { fontSize, lines, lineHeight };
                                    }
                                    fontSize -= 0.5;
                                }

                                // Use minimum font size if still doesn't fit
                                pdf.setFontSize(minFontSize);
                                lineHeight = minFontSize * 0.52;
                                lines = pdf.splitTextToSize(cellText, maxWidth);
                                return { fontSize: minFontSize, lines, lineHeight };
                            };

                            // Calculate header row with auto-fitting
                            let headerHeight = 8;
                            const fittedHeaders = headers.map((h, i) => {
                                const fit = autoFitText(h, colWidths[i] - 4, 8.5, 6.5);
                                const cellHeight = fit.lines.length * fit.lineHeight + 4;
                                headerHeight = Math.max(headerHeight, cellHeight);
                                return fit;
                            });

                            const drawTableHeader = () => {
                                // Draw the header anew after every page break so a
                                // continuation stays legible and aligned.
                                drawBox(margin, yPos, actualTableWidth, headerHeight, [248, 250, 252]);
                                pdf.setDrawColor(...colors.border);
                                pdf.rect(margin, yPos, actualTableWidth, headerHeight, 'S');
                                pdf.setFont('helvetica', 'bold');
                                fittedHeaders.forEach((fit, i) => {
                                    pdf.setFontSize(fit.fontSize);
                                    fit.lines.forEach((line, lineIdx) => {
                                        writeText(line, colX[i] + 2, yPos + 3.5 + lineIdx * fit.lineHeight);
                                    });
                                    if (i < numCols - 1) {
                                        pdf.line(colX[i + 1], yPos, colX[i + 1], yPos + headerHeight);
                                    }
                                });
                                yPos += headerHeight;
                            };

                            checkPageBreak(headerHeight + 10);
                            drawTableHeader();

                            // Data rows with auto-fitting
                            pdf.setFont('helvetica', 'normal');
                            for (const row of rows) {
                                // Auto-fit each cell
                                let rowHeight = 6;
                                const normalizedRow = Array.isArray(row) ? row : [row];
                                const paddedRow = headers.map((_, i) => normalizedRow[i] ?? '');
                                const fittedCells = paddedRow.map((cell, i) => {
                                    const fit = autoFitText(cell, colWidths[i] - 4, 8.5, 6);
                                    const cellHeight = fit.lines.length * fit.lineHeight + 4;
                                    rowHeight = Math.max(rowHeight, cellHeight);
                                    return fit;
                                });

                                const fullPageRowHeight = pageHeight - (margin * 2) - headerHeight;
                                if (rowHeight <= fullPageRowHeight && yPos + rowHeight > pageHeight - margin) {
                                    pdf.addPage();
                                    yPos = margin;
                                    drawTableHeader();
                                }

                                // Keep a pathological, very tall row intact by
                                // continuing its remaining lines onto the next page.
                                // The table header is redrawn on continuations so the
                                // column meaning never becomes ambiguous.
                                const totalLines = Math.max(...fittedCells.map(fit => fit.lines.length), 1);
                                const maxLineHeight = Math.max(...fittedCells.map(fit => fit.lineHeight));
                                let lineStart = 0;
                                while (lineStart < totalLines) {
                                    let availableHeight = pageHeight - margin - yPos;
                                    let lineCapacity = Math.floor((availableHeight - 4) / maxLineHeight);
                                    if (lineCapacity < 1) {
                                        pdf.addPage();
                                        yPos = margin;
                                        drawTableHeader();
                                        availableHeight = pageHeight - margin - yPos;
                                        lineCapacity = Math.max(1, Math.floor((availableHeight - 4) / maxLineHeight));
                                    }
                                    const lineEnd = Math.min(totalLines, lineStart + lineCapacity);
                                    const fragmentHeight = Math.max(6, ...fittedCells.map(fit =>
                                        Math.max(0, Math.min(fit.lines.length, lineEnd) - lineStart) * fit.lineHeight + 4
                                    ));

                                    pdf.setDrawColor(...colors.border);
                                    pdf.line(margin, yPos + fragmentHeight, margin + actualTableWidth, yPos + fragmentHeight);
                                    fittedCells.forEach((fit, i) => {
                                        pdf.setFontSize(fit.fontSize);
                                        fit.lines.slice(lineStart, lineEnd).forEach((line, localIndex) => {
                                            writeText(line, colX[i] + 2, yPos + 3.5 + localIndex * fit.lineHeight);
                                        });
                                        if (i < numCols - 1) {
                                            pdf.line(colX[i + 1], yPos, colX[i + 1], yPos + fragmentHeight);
                                        }
                                    });
                                    yPos += fragmentHeight;
                                    lineStart = lineEnd;
                                }
                            }
                        }
                        yPos += 6;
                        break;

                    default:
                        // Plain text
                        const textContent = displayText(section.content || '');
                        const textLines = pdf.splitTextToSize(textContent, contentWidth);
                        for (const line of textLines) {
                            checkPageBreak(6);
                            writeText(line, margin, yPos);
                            yPos += 6;
                        }
                        break;
                }

                const sectionReferences = normalizeSectionReferences(section.references || section.citations || section.sources);
                if (sectionReferences.length) {
                    const sourceText = `Sources: ${sectionReferences.map(reference => reference.citation).join(' · ')}`;
                    const sourceFit = autoFitTextBlock(sourceText, contentWidth, 7.5, 6);
                    checkPageBreak(sourceFit.lines.length * sourceFit.lineHeight + 5);
                    pdf.setFont('helvetica', 'italic');
                    pdf.setFontSize(sourceFit.fontSize);
                    pdf.setTextColor(...colors.textSecondary);
                    sourceFit.lines.forEach((line, index) => writeText(line, margin, yPos + index * sourceFit.lineHeight));
                    yPos += sourceFit.lines.length * sourceFit.lineHeight + 4;
                    pdf.setFont('helvetica', 'normal');
                    pdf.setTextColor(...colors.text);
                }

                yPos += 14; // Space between sections
            }
        }

        // Save through a Blob URL rather than jsPDF's popup-based helper. This
        // is considerably more reliable in iOS Safari and Capacitor's WKWebView.
        const filename = `${data.title || 'infographic'}-${orientation}.pdf`.replace(/[^a-zA-Z0-9-_.]/g, '_');
        const pdfBlob = pdf.output('blob');
        const downloadUrl = URL.createObjectURL(pdfBlob);
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = filename;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        // Give WebKit time to receive the Blob before releasing its URL.
        setTimeout(() => URL.revokeObjectURL(downloadUrl), 1500);

    } catch (err) {
        console.error("PDF Export failed:", err);
        alert("Failed to export PDF: " + err.message);
    } finally {
        if (downloadBtn) {
            downloadBtn.disabled = false;
            downloadBtn.innerHTML = '<span class="material-symbols-rounded">download</span>';
            document.body.style.cursor = 'default';
        }
    }
}

// PAGINATED PDF EXPORT - readable text, repeating table headers and stable margins
async function exportToPDF(element) {
    try {
        if (downloadBtn) {
            downloadBtn.disabled = true;
            downloadBtn.innerHTML = '<span class="material-symbols-rounded" style="margin-right:0;">hourglass_top</span>';
            document.body.style.cursor = 'wait';
        }
        if (!currentInfographicData) throw new Error('No infographic data available for export.');
        if (!window.jspdf?.jsPDF) throw new Error('The PDF library is not available. Refresh and try again.');

        const data = currentInfographicData;
        const orientation = element?.classList?.contains('landscape') ? 'landscape' : 'portrait';
        const pdf = new window.jspdf.jsPDF({ orientation, unit: 'mm', format: 'a4', compress: true });
        pdf.setCharSpace(0);
        pdf.setLineHeightFactor(1.25);

        const pageWidth = pdf.internal.pageSize.getWidth();
        const pageHeight = pdf.internal.pageSize.getHeight();
        const sideMargin = orientation === 'landscape' ? 18 : 16;
        const topMargin = 19;
        const bottomMargin = 18;
        const contentWidth = pageWidth - sideMargin * 2;
        const contentBottom = pageHeight - bottomMargin;
        const colors = {
            primary: [37, 99, 235],
            cyan: [8, 145, 178],
            dark: [15, 23, 42],
            text: [31, 41, 55],
            muted: [100, 116, 139],
            pale: [248, 250, 252],
            border: [203, 213, 225],
            red: [185, 28, 28],
            green: [5, 150, 105],
            purple: [124, 58, 237],
            yellow: [217, 119, 6]
        };
        const themeColors = {
            blue: colors.primary,
            red: colors.red,
            green: colors.green,
            yellow: colors.yellow,
            purple: colors.purple
        };
        let yPos = topMargin;

        const normalizePdfText = value => String(value ?? '')
            .replace(/[\u2010-\u2015]/g, '-')
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/[\u201c\u201d]/g, '"')
            .replace(/\u2022/g, '-')
            .replace(/\u00a0/g, ' ')
            .replace(/≥/g, '>=')
            .replace(/≤/g, '<=')
            .replace(/≈/g, '~')
            .replace(/\s+/g, ' ')
            .trim();
        const setTextStyle = (fontSize = 10.5, fontStyle = 'normal', color = colors.text) => {
            pdf.setFont('helvetica', fontStyle);
            pdf.setFontSize(fontSize);
            pdf.setTextColor(...color);
        };
        const lineHeight = fontSize => Math.max(3.6, fontSize * 0.3528 * 1.34);
        const addPage = () => {
            pdf.addPage();
            yPos = topMargin;
        };
        const ensureSpace = neededHeight => {
            if (yPos + neededHeight > contentBottom) {
                addPage();
                return true;
            }
            return false;
        };
        const splitLines = (text, width, fontSize = 10.5, fontStyle = 'normal') => {
            setTextStyle(fontSize, fontStyle);
            return pdf.splitTextToSize(normalizePdfText(text), Math.max(8, width));
        };
        const writeLines = (lines, x, options = {}) => {
            const fontSize = options.fontSize || 10.5;
            const fontStyle = options.fontStyle || 'normal';
            const color = options.color || colors.text;
            const height = options.lineHeight || lineHeight(fontSize);
            const bulletColor = options.bulletColor || colors.primary;
            let firstLine = true;
            setTextStyle(fontSize, fontStyle, color);
            for (const line of lines) {
                ensureSpace(height + 0.8);
                setTextStyle(fontSize, fontStyle, color);
                if (options.bullet && firstLine) {
                    pdf.setFillColor(...bulletColor);
                    pdf.circle(x - 3.4, yPos + height * 0.56, 1.05, 'F');
                }
                pdf.text(normalizePdfText(line), x, yPos + height * 0.78);
                yPos += height;
                firstLine = false;
            }
            yPos += options.spacingAfter ?? 2.2;
        };
        const writeWrapped = (text, x = sideMargin, width = contentWidth, options = {}) => {
            const fontSize = options.fontSize || 10.5;
            const fontStyle = options.fontStyle || 'normal';
            const lines = splitLines(text, width, fontSize, fontStyle);
            writeLines(lines, x, { ...options, fontSize, fontStyle });
            return lines;
        };
        const writeList = (items, options = {}) => {
            const color = options.color || colors.text;
            const bulletColor = options.bulletColor || colors.primary;
            const fontSize = options.fontSize || 10.5;
            (items || []).forEach(item => {
                const text = normalizePdfText(displayText(item));
                if (!text) return;
                const lines = splitLines(text, contentWidth - 10, fontSize);
                const itemHeight = lines.length * lineHeight(fontSize) + 2;
                if (itemHeight < contentBottom - topMargin) ensureSpace(itemHeight);
                writeLines(lines, sideMargin + 8, { fontSize, color, bullet: true, bulletColor, spacingAfter: 2.5 });
            });
        };
        const drawSectionHeading = section => {
            const title = normalizePdfText(section?.title || 'Section');
            const accent = themeColors[section?.color_theme] || colors.primary;
            const titleLines = splitLines(title, contentWidth - 13, 14.5, 'bold');
            const height = Math.max(13, titleLines.length * lineHeight(14.5) + 6);
            ensureSpace(height + 9);
            pdf.setFillColor(...colors.pale);
            pdf.roundedRect(sideMargin, yPos, contentWidth, height, 2.5, 2.5, 'F');
            pdf.setFillColor(...accent);
            pdf.roundedRect(sideMargin, yPos, 3.5, height, 1.5, 1.5, 'F');
            setTextStyle(14.5, 'bold', colors.dark);
            titleLines.forEach((line, index) => {
                pdf.text(line, sideMargin + 8, yPos + 5.2 + index * lineHeight(14.5));
            });
            yPos += height + 6;
            return accent;
        };
        const drawReferences = section => {
            const references = getVerifiedSectionReferences(section);
            if (!references.length) return;
            ensureSpace(13);
            pdf.setDrawColor(...colors.border);
            pdf.setLineWidth(0.25);
            pdf.line(sideMargin, yPos, sideMargin + contentWidth, yPos);
            yPos += 4;
            setTextStyle(8.2, 'bold', colors.muted);
            pdf.text('SOURCES', sideMargin, yPos + 2.8);
            yPos += 5;
            references.forEach(reference => {
                writeWrapped(reference.citation, sideMargin, contentWidth, {
                    fontSize: 7.8,
                    color: colors.muted,
                    spacingAfter: 0.8
                });
                const url = normalizeCitationUrl(reference.url);
                if (url) {
                    ensureSpace(4.5);
                    setTextStyle(7.4, 'normal', colors.primary);
                    const label = 'Open source record';
                    if (typeof pdf.textWithLink === 'function') pdf.textWithLink(label, sideMargin, yPos + 2.7, { url });
                    else pdf.text(label, sideMargin, yPos + 2.7);
                    yPos += 5;
                }
            });
        };
        const estimateReferencesHeight = section => {
            const references = getVerifiedSectionReferences(section);
            if (!references.length) return 0;
            return 9 + references.reduce((height, reference) => {
                const citationLines = splitLines(reference.citation, contentWidth, 7.8);
                return height + citationLines.length * lineHeight(7.8) + 0.8
                    + (normalizeCitationUrl(reference.url) ? 5 : 0);
            }, 0);
        };
        const estimateCompactSectionHeight = section => {
            if (section?.type === 'table') return Number.POSITIVE_INFINITY;
            const headingLines = splitLines(section?.title || 'Section', contentWidth - 13, 14.5, 'bold');
            const headingHeight = Math.max(13, headingLines.length * lineHeight(14.5) + 6) + 6;
            const content = section?.content;
            let bodyHeight = 0;
            if (['red_flag', 'key_point', 'process'].includes(section?.type)) {
                const items = Array.isArray(content) ? content : [content];
                bodyHeight = items.reduce((height, item) => {
                    const lines = splitLines(displayText(item), contentWidth - 10, 10.7);
                    return height + lines.length * lineHeight(10.7) + 2.5;
                }, 0);
            } else if (section?.type === 'chart') {
                bodyHeight = (content?.data || []).reduce((height, item) => {
                    const label = displayText(item?.label ?? item?.name ?? item?.title ?? '');
                    return height + splitLines(label, contentWidth - 24, 10.2, 'bold').length * lineHeight(10.2) + 11;
                }, 0);
            } else if (section?.type === 'remember') {
                bodyHeight = 18 + splitLines(content?.explanation || '', contentWidth, 10.7).length * 5.15 + 2;
            } else if (section?.type === 'mindmap') {
                return Number.POSITIVE_INFINITY;
            } else {
                bodyHeight = splitLines(displayText(content || ''), contentWidth, 10.7).length * 5.15 + 2;
            }
            return headingHeight + bodyHeight + estimateReferencesHeight(section) + 8;
        };
        const drawTableFallback = (headers, rows, accent) => {
            rows.forEach((row, rowIndex) => {
                ensureSpace(14);
                setTextStyle(9, 'bold', accent);
                pdf.text(`Row ${rowIndex + 1}`, sideMargin, yPos + 3);
                yPos += 6;
                headers.forEach((header, columnIndex) => {
                    const value = row[columnIndex] ?? '';
                    writeWrapped(`${header}: ${value}`, sideMargin + 4, contentWidth - 4, { fontSize: 9, spacingAfter: 1.2 });
                });
                yPos += 2;
            });
        };

        // First-page identity block
        pdf.setFillColor(...colors.primary);
        pdf.rect(0, 0, pageWidth, 6, 'F');
        const titleSize = orientation === 'landscape' ? 25 : 22;
        const titleLines = splitLines(data.title || 'Infographic', contentWidth, titleSize, 'bold');
        setTextStyle(titleSize, 'bold', colors.dark);
        titleLines.forEach((line, index) => pdf.text(line, sideMargin, yPos + 7 + index * lineHeight(titleSize)));
        yPos += 8 + titleLines.length * lineHeight(titleSize);
        if (data.summary) {
            writeWrapped(data.summary, sideMargin, contentWidth, {
                fontSize: 10.8,
                color: colors.muted,
                lineHeight: 5.25,
                spacingAfter: 5
            });
        }
        pdf.setDrawColor(...colors.border);
        pdf.setLineWidth(0.35);
        pdf.line(sideMargin, yPos, sideMargin + contentWidth, yPos);
        yPos += 8;

        for (const section of (Array.isArray(data.sections) ? data.sections : [])) {
            // Keep compact sections and their citations together when they fit
            // on a fresh page. This prevents orphaned headings or source-only
            // final pages without shrinking the clinical text.
            const estimatedHeight = estimateCompactSectionHeight(section);
            if (Number.isFinite(estimatedHeight)
                && estimatedHeight <= contentBottom - topMargin
                && yPos + estimatedHeight > contentBottom) {
                addPage();
            }
            const accent = drawSectionHeading(section);
            const content = section?.content;
            switch (section?.type) {
                case 'red_flag':
                    writeList(Array.isArray(content) ? content : [content], { color: colors.red, bulletColor: colors.red, fontSize: 10.7 });
                    break;
                case 'key_point':
                case 'process':
                    writeList(Array.isArray(content) ? content : [content], { bulletColor: accent, fontSize: 10.7 });
                    break;
                case 'chart': {
                    const chartData = content?.data || [];
                    chartData.forEach(item => {
                        const label = displayText(item?.label ?? item?.name ?? item?.title ?? '');
                        const value = clampPercent(item?.value ?? item);
                        const lines = splitLines(label, contentWidth - 24, 10.2, 'bold');
                        ensureSpace(lines.length * lineHeight(10.2) + 11);
                        writeLines(lines, sideMargin, { fontSize: 10.2, fontStyle: 'bold', spacingAfter: 1.5 });
                        pdf.setFillColor(226, 232, 240);
                        pdf.roundedRect(sideMargin, yPos, contentWidth - 20, 5, 2.5, 2.5, 'F');
                        pdf.setFillColor(...accent);
                        pdf.roundedRect(sideMargin, yPos, (contentWidth - 20) * value / 100, 5, 2.5, 2.5, 'F');
                        setTextStyle(9, 'bold', colors.dark);
                        pdf.text(`${value}%`, sideMargin + contentWidth - 2, yPos + 4, { align: 'right' });
                        yPos += 10;
                    });
                    break;
                }
                case 'remember': {
                    const mnemonic = normalizePdfText(content?.mnemonic || 'Remember');
                    ensureSpace(18);
                    pdf.setFillColor(245, 243, 255);
                    pdf.setDrawColor(...colors.purple);
                    pdf.roundedRect(sideMargin, yPos, contentWidth, 13, 2.5, 2.5, 'FD');
                    setTextStyle(16, 'bold', colors.purple);
                    pdf.text(mnemonic, sideMargin + contentWidth / 2, yPos + 8.5, { align: 'center' });
                    yPos += 18;
                    writeWrapped(content?.explanation || '', sideMargin, contentWidth, { fontSize: 10.7, spacingAfter: 2 });
                    break;
                }
                case 'mindmap': {
                    const center = normalizePdfText(content?.center || 'Central concept');
                    const branches = Array.isArray(content?.branches) ? content.branches : [];
                    ensureSpace(16);
                    pdf.setFillColor(...colors.dark);
                    pdf.roundedRect(sideMargin + contentWidth * 0.18, yPos, contentWidth * 0.64, 10, 3, 3, 'F');
                    setTextStyle(11, 'bold', [255, 255, 255]);
                    pdf.text(pdf.splitTextToSize(center, contentWidth * 0.58)[0] || center, sideMargin + contentWidth / 2, yPos + 6.5, { align: 'center' });
                    yPos += 15;
                    const gap = 4;
                    const branchWidth = (contentWidth - gap) / 2;
                    for (let index = 0; index < branches.length; index += 2) {
                        const pair = branches.slice(index, index + 2);
                        const fitted = pair.map(branch => splitLines(displayText(branch), branchWidth - 8, 9.7));
                        const height = Math.max(...fitted.map(lines => lines.length * lineHeight(9.7) + 7), 12);
                        ensureSpace(height + 4);
                        pair.forEach((_, pairIndex) => {
                            const x = sideMargin + pairIndex * (branchWidth + gap);
                            pdf.setFillColor(...colors.pale);
                            pdf.setDrawColor(...colors.border);
                            pdf.roundedRect(x, yPos, branchWidth, height, 2, 2, 'FD');
                            setTextStyle(9.7, 'normal', colors.text);
                            fitted[pairIndex].forEach((line, lineIndex) => pdf.text(line, x + 4, yPos + 4.8 + lineIndex * lineHeight(9.7)));
                        });
                        yPos += height + 4;
                    }
                    break;
                }
                case 'table': {
                    if (content?.headers && content?.rows) {
                        const { headers, rows } = normalizeSlideTable(content);
                        const paddedRows = rows.map(row => headers.map((_, index) => normalizePdfText(row[index] ?? '')));
                        if (headers.length && typeof pdf.autoTable === 'function') {
                            ensureSpace(22);
                            const manyColumns = headers.length > 6;
                            pdf.autoTable({
                                startY: yPos,
                                head: [headers.map(normalizePdfText)],
                                body: paddedRows,
                                theme: 'grid',
                                showHead: 'everyPage',
                                pageBreak: 'auto',
                                rowPageBreak: 'auto',
                                horizontalPageBreak: manyColumns,
                                horizontalPageBreakRepeat: manyColumns ? 0 : undefined,
                                horizontalPageBreakBehaviour: 'afterAllRows',
                                margin: { top: topMargin, right: sideMargin, bottom: bottomMargin, left: sideMargin },
                                styles: {
                                    font: 'helvetica',
                                    fontSize: headers.length <= 4 ? 9.4 : (headers.length <= 6 ? 8.7 : 8.2),
                                    cellPadding: { top: 2.2, right: 2.1, bottom: 2.2, left: 2.1 },
                                    overflow: 'linebreak',
                                    valign: 'top',
                                    textColor: colors.text,
                                    lineColor: colors.border,
                                    lineWidth: 0.15,
                                    minCellHeight: 7
                                },
                                headStyles: {
                                    fillColor: accent,
                                    textColor: [255, 255, 255],
                                    fontStyle: 'bold',
                                    fontSize: headers.length <= 6 ? 9.2 : 8.5,
                                    valign: 'middle'
                                },
                                alternateRowStyles: { fillColor: colors.pale }
                            });
                            yPos = Math.min(contentBottom, (pdf.lastAutoTable?.finalY || yPos) + 6);
                        } else {
                            drawTableFallback(headers.map(normalizePdfText), paddedRows, accent);
                        }
                    }
                    break;
                }
                default:
                    writeWrapped(displayText(content || ''), sideMargin, contentWidth, { fontSize: 10.7, lineHeight: 5.15, spacingAfter: 2 });
                    break;
            }
            drawReferences(section);
            yPos += 8;
        }

        // Consistent running furniture is added after content so total page
        // count is known and no footer can collide with a table continuation.
        const totalPages = pdf.getNumberOfPages();
        for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
            pdf.setPage(pageNumber);
            pdf.setFillColor(...colors.primary);
            pdf.rect(0, 0, pageWidth, 4, 'F');
            if (pageNumber > 1) {
                setTextStyle(7.8, 'bold', colors.muted);
                const runningTitle = normalizePdfText(data.title || 'Ophthalmic infographic');
                const shortTitle = runningTitle.length > 105 ? `${runningTitle.slice(0, 102)}...` : runningTitle;
                pdf.text(shortTitle, sideMargin, 11.5);
            }
            pdf.setDrawColor(...colors.border);
            pdf.setLineWidth(0.2);
            pdf.line(sideMargin, pageHeight - 11, pageWidth - sideMargin, pageHeight - 11);
            setTextStyle(7.5, 'normal', colors.muted);
            pdf.text('Ophthalmic Infographic Creator', sideMargin, pageHeight - 6.5);
            pdf.text(`Page ${pageNumber} of ${totalPages}`, pageWidth - sideMargin, pageHeight - 6.5, { align: 'right' });
        }

        const filename = `${data.title || 'infographic'}-${orientation}.pdf`.replace(/[^a-zA-Z0-9-_.]/g, '_');
        const pdfBlob = pdf.output('blob');
        const downloadUrl = URL.createObjectURL(pdfBlob);
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = filename;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(downloadUrl), 2000);
    } catch (error) {
        console.error('PDF export failed:', error);
        alert(`Failed to export PDF: ${error.message || error}`);
    } finally {
        if (downloadBtn) {
            downloadBtn.disabled = false;
            downloadBtn.innerHTML = '<span class="material-symbols-rounded">download</span>';
            document.body.style.cursor = 'default';
        }
    }
}

/* Knowledge Base / Library System with Chapters and Rename */
const LIBRARY_KEY = 'ophthalmic_infographic_library';
const CHAPTERS_KEY = 'ophthalmic_infographic_chapters';

// ═══════════════════════════════════════════════════════════════════════
// INDEXEDDB-BACKED LIBRARY STORAGE (unlimited size, replaces localStorage)
// ═══════════════════════════════════════════════════════════════════════
const LIBRARY_IDB_NAME = 'OphthalmoLibraryDB';
const LIBRARY_IDB_VERSION = 1;
const LIBRARY_IDB_STORE = 'library';
let _libraryCache = null;

const TODAY_INFOGRAPHIC_NOTICE_PREFIX = 'ophthalmic_infographic_notice_';

function getLocalDateKey(value = new Date()) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const offsetDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return offsetDate.toISOString().slice(0, 10);
}

function setInfographicCategory(item, chapterId, source = 'manual') {
    if (!item) return item;
    item.chapterId = chapterId || 'uncategorized';
    item.categorySource = source;
    // A user-approved suggestion is an intentional decision, just like a
    // manually selected category. Automatic detection is deliberately mutable.
    item.categoryLocked = source === 'manual' || source === 'suggested';
    if (item.data) {
        item.data.chapterId = item.chapterId;
        item.data.categorySource = item.categorySource;
        item.data.categoryLocked = item.categoryLocked;
    }
    return item;
}

function showTodayInfographicNotice(items) {
    updateTodayInfographicBadge(items);
}

function getTodayInfographicBadgeStorageKey(dateKey = getLocalDateKey()) {
    return `${TODAY_INFOGRAPHIC_NOTICE_PREFIX}${dateKey}`;
}

function getInfographicAddedDateKey(item) {
    if (!item || typeof item !== 'object') return '';
    // `date` is the canonical library timestamp. The fallbacks preserve the
    // badge for older locally saved records that used a different field name.
    return getLocalDateKey(
        item.date
        || item.createdAt
        || item.created_at
        || item.savedAt
        || item.saved_at
        || item._newlyImported
    );
}

function renderTodayInfographicBadge(count) {
    const badge = document.getElementById('today-infographic-count');
    if (!badge) return;
    badge.textContent = String(count);
    badge.hidden = count === 0;
    badge.setAttribute('aria-label', `${count} infographic${count === 1 ? '' : 's'} added today`);
}

function restoreTodayInfographicBadge() {
    const today = getLocalDateKey();
    try {
        const saved = JSON.parse(localStorage.getItem(getTodayInfographicBadgeStorageKey(today)) || 'null');
        const count = Number(saved?.count);
        if (Number.isFinite(count) && count > 0) {
            renderTodayInfographicBadge(count);
            return count;
        }
    } catch (err) {
        console.warn('Could not restore today infographic badge:', err);
    }
    renderTodayInfographicBadge(0);
    return 0;
}

function updateTodayInfographicBadge(items = getLibraryCache()) {
    const today = getLocalDateKey();
    const count = (items || []).filter(item => getInfographicAddedDateKey(item) === today).length;
    renderTodayInfographicBadge(count);
    try {
        // Keep a compact, day-scoped snapshot so the Home button can show its
        // red count immediately after a reload, before IndexedDB finishes.
        localStorage.setItem(getTodayInfographicBadgeStorageKey(today), JSON.stringify({
            count,
            updatedAt: new Date().toISOString()
        }));
    } catch (err) {
        console.warn('Could not persist today infographic badge:', err);
    }
    return count;
}

function openLibraryIDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(LIBRARY_IDB_NAME, LIBRARY_IDB_VERSION);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(LIBRARY_IDB_STORE)) {
                db.createObjectStore(LIBRARY_IDB_STORE, { keyPath: 'key' });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function saveLibraryToIDB(library) {
    healSavedInfographicLibrary(library);
    _libraryCache = library;
    updateTodayInfographicBadge(library);
    window.dispatchEvent(new CustomEvent('library:changed'));
    try {
        const db = await openLibraryIDB();
        const tx = db.transaction(LIBRARY_IDB_STORE, 'readwrite');
        tx.objectStore(LIBRARY_IDB_STORE).put({ key: 'main', data: library });
        await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = rej; });
        db.close();
        try { localStorage.removeItem(LIBRARY_KEY); } catch(e) {}
        // Every successful local save is queued for a durable server sync. The
        // queue coalesces rapid edits and retries automatically after a server
        // or network interruption, so no locally saved infographic is skipped.
        syncLibraryToServer();
    } catch (err) {
        console.error('Failed to save library to IndexedDB:', err);
        try { localStorage.setItem(LIBRARY_KEY, JSON.stringify(library)); } catch { /* retain in memory */ }
    }
}

async function loadLibraryFromIDB() {
    try {
        const db = await openLibraryIDB();
        const tx = db.transaction(LIBRARY_IDB_STORE, 'readonly');
        const req = tx.objectStore(LIBRARY_IDB_STORE).get('main');
        const result = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = rej; });
        db.close();
        if (result && result.data) {
            _libraryCache = result.data;
            try { localStorage.removeItem(LIBRARY_KEY); } catch(e) {}
            return result.data;
        }
    } catch (err) {
        console.error('Failed to load library from IndexedDB:', err);
    }
    const lsData = localStorage.getItem(LIBRARY_KEY);
    if (lsData) {
        try {
            _libraryCache = JSON.parse(lsData);
            saveLibraryToIDB(_libraryCache);
            return _libraryCache;
        } catch(e) {}
    }
    _libraryCache = [];
    return [];
}

function getLibraryCache() {
    return _libraryCache || [];
}

async function initLibraryCache() {
    await loadLibraryFromIDB();
}

// Default ophthalmic chapters
const DEFAULT_CHAPTERS = [
    { id: 'uncategorized', name: 'Uncategorized', color: '#64748b' },
    { id: 'clinical_skills', name: 'Clinical Skills', color: '#3b82f6' },
    { id: 'investigations', name: 'Investigations & Interpretation', color: '#10b981' },
    { id: 'trauma', name: 'Ocular Trauma', color: '#ef4444' },
    { id: 'lids', name: 'Lids', color: '#f59e0b' },
    { id: 'lacrimal', name: 'Lacrimal', color: '#6366f1' },
    { id: 'conjunctiva', name: 'Conjunctiva', color: '#8b5cf6' },
    { id: 'cornea', name: 'Cornea', color: '#ec4899' },
    { id: 'sclera', name: 'Sclera', color: '#06b6d4' },
    { id: 'lens', name: 'Lens', color: '#14b8a6' },
    { id: 'glaucoma', name: 'Glaucoma', color: '#22c55e' },
    { id: 'uveitis', name: 'Uveitis', color: '#eab308' },
    { id: 'vitreoretinal', name: 'Vitreoretinal', color: '#f97316' },
    { id: 'medical_retina', name: 'Medical Retina', color: '#f43f5e' },
    { id: 'orbit', name: 'Orbit', color: '#a855f7' },
    { id: 'tumours', name: 'Intraocular Tumours', color: '#d946ef' },
    { id: 'neuro', name: 'Neuro-ophthalmology', color: '#0ea5e9' },
    { id: 'strabismus', name: 'Strabismus', color: '#84cc16' },
    { id: 'paediatric', name: 'Paediatric Ophthalmology', color: '#fbbf24' },
    { id: 'refractive', name: 'Refractive Ophthalmology', color: '#f472b6' },
    { id: 'aids', name: 'Aids to Diagnosis', color: '#fb7185' },
    { id: 'vision_context', name: 'Vision in Context', color: '#38bdf8' },
    { id: 'surgery_care', name: 'Surgery: Anaesthetics & Care', color: '#4ade80' },
    { id: 'theatre', name: 'Surgery: Theatre Notes', color: '#2dd4bf' },
    { id: 'lasers', name: 'Lasers', color: '#f87171' },
    { id: 'therapeutics', name: 'Therapeutics', color: '#c084fc' },
    { id: 'anatomy', name: 'Anatomy', color: '#0d9488' },
    { id: 'optics', name: 'Optics', color: '#7c3aed' },
    { id: 'physiology', name: 'Physiology', color: '#dc2626' },
    { id: 'evidence', name: 'Evidence-based Ophthalmology', color: '#94a3b8' },
    { id: 'resources', name: 'Resources', color: '#64748b' }
];

/* Safe Fetch Wrapper to handle file:// protocol and GitHub Pages */
const SERVER_URL = 'http://localhost:3000';
const GITHUB_PAGES_HOST = 'genododi.github.io';

function isGitHubPages() {
    return window.location.hostname === GITHUB_PAGES_HOST;
}

async function safeFetch(url, options = {}) {
    if (window.OphthalmicPortable || isCapacitorNativeApp()) {
        const path = String(url || '').replace(/^\//, '');
        if (path.startsWith('api/library/list')) {
            const items = await fetchLibraryFromStatic();
            return new Response(JSON.stringify(items), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        }
        if (path.startsWith('api/library/upload') || path.startsWith('api/library/delete')) {
            return new Response(JSON.stringify({ success: true, nativeLocalOnly: true }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        }
        if (path.startsWith('api/ftp/')) {
            return new Response(JSON.stringify({
                success: false,
                running: false,
                error: 'FTP server controls are not available inside the mobile app.'
            }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        }
    }

    const isRelativeApiRequest = !String(url).startsWith('http') && /^\/?api\//.test(String(url));
    if (isRelativeApiRequest && (window.location.protocol === 'file:' ||
        (isLocalDevHost() && window.location.port !== '3000'))) {
        // The app may be previewed by another local web server (for example on
        // port 5174), while the Node backend owns the API on port 3000.
        const fullUrl = `${SERVER_URL}/${String(url).replace(/^\//, '')}`;
        return fetch(fullUrl, options);
    }
    return fetch(url, options);
}

function showUploadProgress(destination, count) {
    const itemLabel = `${count} infographic${count === 1 ? '' : 's'}`;
    const overlay = document.createElement('div');
    overlay.className = 'progress-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.72);backdrop-filter:blur(4px);color:#fff;';
    overlay.innerHTML = `
        <div style="width:min(320px,calc(100vw - 40px));padding:24px;border-radius:16px;background:#1e293b;text-align:center;box-shadow:0 18px 48px rgba(0,0,0,.35);">
            <span class="material-symbols-rounded upload-progress-icon" style="font-size:38px;color:#60a5fa;">cloud_upload</span>
            <h3 class="upload-progress-title" style="margin:10px 0 6px;font-size:1.15rem;">Uploading to ${destination}…</h3>
            <p class="upload-progress-detail" style="margin:0 0 16px;color:#cbd5e1;font-size:.9rem;">Preparing ${itemLabel}</p>
            <div style="height:9px;overflow:hidden;border-radius:99px;background:#334155;"><div class="upload-progress-fill" style="width:8%;height:100%;border-radius:99px;background:#60a5fa;transition:width .25s ease,background .25s ease;"></div></div>
        </div>`;
    document.body.appendChild(overlay);

    const fill = overlay.querySelector('.upload-progress-fill');
    const icon = overlay.querySelector('.upload-progress-icon');
    const title = overlay.querySelector('.upload-progress-title');
    const detail = overlay.querySelector('.upload-progress-detail');
    let percent = 8;
    const timer = setInterval(() => {
        percent = Math.min(90, percent + Math.max(1, (90 - percent) * 0.14));
        fill.style.width = `${percent}%`;
    }, 240);
    const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    return {
        async succeed(message) {
            clearInterval(timer);
            fill.style.width = '100%';
            fill.style.background = '#22c55e';
            icon.textContent = 'check_circle';
            icon.style.color = '#4ade80';
            title.textContent = 'Upload successful';
            detail.textContent = message || `${itemLabel} uploaded to ${destination}.`;
            await pause(800);
        },
        async fail(message) {
            clearInterval(timer);
            fill.style.width = '100%';
            fill.style.background = '#ef4444';
            icon.textContent = 'error';
            icon.style.color = '#f87171';
            title.textContent = 'Upload failed';
            detail.textContent = message || 'Please try again.';
            await pause(800);
        },
        close() {
            clearInterval(timer);
            overlay.remove();
        }
    };
}

async function uploadItemsToServerLibrary(items) {
    if (!Array.isArray(items) || items.length === 0) {
        throw new Error('No infographics selected.');
    }
    if (isGitHubPages()) {
        if (!window.CommunitySubmissions || !CommunitySubmissions.uploadToServerLibrary) {
            throw new Error('The server upload module is unavailable. Please refresh and try again.');
        }
        return CommunitySubmissions.uploadToServerLibrary(items);
    }

    let response;
    try {
        response = await safeFetch('api/library/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(items)
        });
    } catch (error) {
        if (isLocalDevHost() || window.location.protocol === 'file:') {
            throw new Error('Local server is unavailable. Start it with: npm start');
        }
        throw error;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) {
        throw new Error(result.error || result.message || `Server returned ${response.status}`);
    }
    return { success: true, count: items.length, nativeLocalOnly: result.nativeLocalOnly };
}

// Fetch library from static JSON file (for GitHub Pages)
async function fetchLibraryFromStatic() {
    if (window.OphthalmicPortable) return structuredClone(window.OphthalmicPortable.library);
    try {
        // Try fetching the pre-generated library index
        const response = await fetch('library-index.json');
        if (response.ok) {
            return await response.json();
        }

        // Fallback: try fetching individual files from Library folder listing
        // This won't work on GitHub Pages without a proper index, so return empty
        return [];
    } catch (err) {
        console.log('Could not fetch static library index:', err.message);
        return [];
    }
}

async function refreshPublishedRadar() {
    const edition = await OphthalmicPublications.load('daily/latest.json');
    if (!/^daily_\d{8}$/.test(edition?.id) || !edition.data?.sections?.length) return;
    const library = getLibraryCache();
    const saved = library.find(item => String(item.id) === edition.id);
    if (saved && (saved.date >= edition.date && saved.data?.sections?.length)) return;
    const removed = JSON.parse(localStorage.getItem('ophthalmic_user_deleted_items') || '[]');
    if (removed.includes(edition.id)) return;
    if (saved) Object.assign(saved, edition);
    else library.unshift(edition);
    await saveLibraryToIDB(library);
    window.dispatchEvent(new Event('radar:updated'));
}

function getChapters() {
    // Strict Mode: Always return DEFAULT_CHAPTERS to prevent duplicates/legacy chapters
    // We ignore localStorage 'ophthalmic_infographic_chapters' to clean up
    return DEFAULT_CHAPTERS;
}

/** Timestamp for sorting library items; never NaN (missing/invalid dates sort as oldest). */
function itemTime(item, preferCommunityDate = false) {
    if (!item) return 0;
    const raw = preferCommunityDate ? (item.communityDate || item.date) : item.date;
    const t = new Date(raw).getTime();
    return Number.isFinite(t) ? t : 0;
}

// Helper: Reassign Sequential IDs 
// Newest item = HIGHEST number (library.length), Oldest = 1
// Called after any addition or deletion to ensure no gaps or duplicates
function reassignSequentialIds(library) {
    if (!library || library.length === 0) return false;

    // Sort by date ASCENDING (oldest first gets #1)
    const sortedByDate = [...library].sort((a, b) => itemTime(a) - itemTime(b));

    let modified = false;
    const totalCount = library.length;

    // Assign sequential numbers: oldest = 1, newest = totalCount
    sortedByDate.forEach((sortedItem, index) => {
        const newSeqId = index + 1; // oldest gets 1, newest gets totalCount
        // Find the original item in library and update its seqId
        const originalItem = library.find(item => item.id === sortedItem.id);
        if (originalItem && originalItem.seqId !== newSeqId) {
            originalItem.seqId = newSeqId;
            modified = true;
        }
    });

    return modified;
}

// Legacy function - now calls reassignSequentialIds for full reordering
function assignSequentialIds(library) {
    return reassignSequentialIds(library);
}

// Auto-chapterize: Detect chapter from title keywords
// Organized by clinical ophthalmology subspecialties with comprehensive terminology
function autoDetectChapter(title) {
    if (!title) return 'uncategorized';

    const titleLower = title.toLowerCase();

    // CLINICAL OPHTHALMOLOGY AUTO-CATEGORIZATION RULES
    // Order matters: more specific conditions first, then broader categories
    // Based on standard ophthalmology subspecialty organization
    const rules = [
        // ══════════════════════════════════════════════════════════════════
        // NEURO-OPHTHALMOLOGY - Disorders of visual pathway & cranial nerves
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Optic nerve conditions
                'optic neuritis', 'optic neuropathy', 'optic atrophy', 'papilledema', 'papilloedema',
                'disc swelling', 'disc edema', 'disc oedema', 'aion', 'naion', 'pion', 'lhon',
                'ischaemic optic', 'ischemic optic', 'optic nerve head', 'optic disc drusen',
                // Cranial nerve palsies
                'third nerve', 'fourth nerve', 'sixth nerve', 'cn iii', 'cn iv', 'cn vi',
                'oculomotor', 'trochlear', 'abducens', 'cranial nerve pals',
                // Pupil disorders
                'anisocoria', 'pupil', 'horner', 'adie', 'argyll robertson', 'rapd', 'apd',
                'relative afferent', 'marcus gunn',
                // Visual pathway
                'chiasm', 'optic tract', 'optic radiation', 'visual cortex', 'hemianop',
                'quadrantanop', 'bitemporal', 'homonymous',
                // Nystagmus & eye movements
                'nystagmus', 'gaze palsy', 'ino', 'internuclear', 'one-and-a-half',
                'supranuclear', 'infranuclear', 'saccad',
                // Intracranial conditions
                'iih', 'pseudotumor', 'benign intracranial', 'idiopathic intracranial',
                'raised icp', 'intracranial pressure', 'pituitary', 'sellar',
                // Neuromuscular
                'myasthenia', 'nmj', 'neuromuscular junction', 'ocular myasthenia',
                // General neuro-ophth
                'neuro-ophth', 'neuroophth', 'visual pathway', 'afferent', 'efferent'
            ], chapter: 'neuro'
        },

        // ══════════════════════════════════════════════════════════════════
        // GLAUCOMA - IOP-related optic neuropathy & angle disorders
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Types of glaucoma
                'glaucoma', 'poag', 'pacg', 'primary open angle', 'primary angle closure',
                'normal tension', 'ntg', 'low tension', 'ocular hypertension', 'oht',
                'secondary glaucoma', 'neovascular glaucoma', 'nvg', 'uveitic glaucoma',
                'pigmentary glaucoma', 'pigment dispersion', 'pseudoexfoliation', 'pxf', 'pex',
                'exfoliation syndrome', 'steroid-induced', 'traumatic glaucoma',
                'congenital glaucoma', 'juvenile glaucoma', 'developmental glaucoma',
                'angle recession glaucoma', 'inflammatory glaucoma', 'lens-induced',
                // IOP & anatomy
                'intraocular pressure', 'iop', 'aqueous', 'trabecular meshwork',
                'schlemm', 'angle closure', 'narrow angle', 'plateau iris',
                'pupillary block', 'appositional', 'synechial',
                // Glaucoma surgery
                'trabeculectomy', 'tube shunt', 'ahmed', 'baerveldt', 'molteno',
                'migs', 'istent', 'hydrus', 'xen', 'preserflo', 'goniotomy',
                'trabeculotomy', 'trabectome', 'kahook', 'gonioscopy-assisted',
                'cyclophotocoagulation', 'cyclodiode', 'filtering surgery', 'bleb',
                // Diagnostic
                'rnfl', 'ganglion cell', 'optic disc cupping', 'cup-to-disc', 'c:d ratio',
                'visual field loss', 'arcuate scotoma', 'nasal step'
            ], chapter: 'glaucoma'
        },

        // ══════════════════════════════════════════════════════════════════
        // VITREORETINAL - Surgical retina conditions
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Retinal detachment
                'retinal detachment', 'rd', 'rhegmatogenous', 'tractional', 'exudative',
                'macula-off', 'macula-on', 'pvr', 'proliferative vitreoretinopathy',
                // Vitreous conditions
                'vitreous', 'pvd', 'posterior vitreous', 'vitreous hemorrhage', 'vit haem',
                'vitreous opacities', 'floaters', 'asteroid hyalosis', 'synchysis',
                // Macular surgery
                'macular hole', 'epiretinal membrane', 'erm', 'macular pucker',
                'vitreomacular traction', 'vmt', 'lamellar hole',
                // Surgical procedures
                'vitrectomy', 'ppv', 'pars plana', 'scleral buckle', 'pneumatic retinopexy',
                'silicone oil', 'gas tamponade', 'sf6', 'c3f8', 'endolaser', 'cryotherapy',
                'internal limiting membrane', 'ilm peel',
                // Peripheral retina
                'retinal tear', 'retinal break', 'horseshoe tear', 'lattice degeneration',
                'retinoschisis', 'peripheral retinal', 'prophylactic laser'
            ], chapter: 'vitreoretinal'
        },

        // ══════════════════════════════════════════════════════════════════
        // MEDICAL RETINA - Non-surgical retinal conditions
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Diabetic eye disease
                'diabetic retinopathy', 'dr', 'npdr', 'pdr', 'proliferative diabetic',
                'non-proliferative', 'diabetic macular', 'dme', 'csme', 'clinically significant',
                'microaneurysm', 'hard exudate', 'cotton wool', 'irma', 'nve', 'nvd',
                // AMD
                'age-related macular', 'amd', 'armd', 'macular degeneration',
                'drusen', 'geographic atrophy', 'wet amd', 'dry amd', 'neovascular amd',
                'cnv', 'choroidal neovascul', 'polypoidal', 'pcv', 'rac', 'rpe detachment',
                // Vascular conditions
                'retinal vein occlusion', 'rvo', 'brvo', 'crvo', 'hemi-rvo',
                'retinal artery occlusion', 'rao', 'brao', 'crao', 'branch retinal',
                'central retinal', 'ocular ischemic', 'venous stasis',
                // Macular conditions
                'macular edema', 'cme', 'cystoid macular', 'irvine-gass',
                'central serous', 'csr', 'csc', 'cscr', 'pachychoroid',
                'myopic maculopathy', 'pathological myopia', 'macular atrophy',
                'epiretinal', 'macular dystrophy', 'vitelliform', 'best disease',
                'stargardt', 'pattern dystrophy', 'adult-onset foveomacular vitelliform',
                'macular telangiectasia', 'mac tel', 'macular telangiectasia type 2',
                'x-linked retinoschisis', 'xlrs', 'familial exudative vitreoretinopathy', 'fevr',
                'coats disease', 'retinal astrocytoma', 'retinal capillary hemangioma', 'von hippel-lindau',
                'acute zonal occult outer retinopathy', 'azoor', 'acute idiopathic blind spot enlargement',
                'acute macular neuroretinopathy', 'amn', 'paracentral acute middle maculopathy', 'pamm',
                // Other medical retina
                'retinitis pigmentosa', 'rp', 'rod-cone', 'cone-rod', 'choroideremia',
                'retinal dystrophy', 'inherited retinal', 'ird',
                'hypertensive retinopathy', 'radiation retinopathy', 'solar retinopathy',
                'chloroquine', 'hydroxychloroquine', 'drug toxicity retina',
                // Anti-VEGF related
                'anti-vegf', 'intravitreal injection', 'aflibercept', 'ranibizumab',
                'bevacizumab', 'faricimab', 'brolucizumab'
            ], chapter: 'medical_retina'
        },

        // ══════════════════════════════════════════════════════════════════
        // CORNEA & EXTERNAL - Corneal conditions & ocular surface
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Infections
                'keratitis', 'corneal ulcer', 'microbial keratitis', 'bacterial keratitis',
                'fungal keratitis', 'acanthamoeba', 'herpetic keratitis', 'hsv keratitis',
                'herpes simplex', 'herpes zoster ophthalmicus', 'hzo', 'disciform',
                'dendrit', 'geographic ulcer',
                // Dystrophies
                'corneal dystrophy', 'fuchs', 'endothelial dystrophy', 'fced',
                'keratoconus', 'pellucid', 'ectasia', 'corneal ectasia',
                'lattice dystrophy', 'granular dystrophy', 'macular dystrophy',
                'map-dot-fingerprint', 'ebmd', 'reis-bucklers', 'thiel-behnke',
                'posterior polymorphous', 'congenital hereditary endothelial',
                // Degenerations
                'pterygium', 'pinguecula', 'band keratopathy', 'salzmann',
                'terrien', 'mooren', 'dellen', 'arcus senilis',
                // Dry eye & ocular surface
                'dry eye', 'ded', 'meibomian gland', 'mgd', 'blepharitis',
                'ocular surface disease', 'osd', 'tear film', 'schirmer',
                'tbut', 'tear break-up', 'sjogren', 'sicca', 'gvhd ocular',
                // Surgery
                'corneal transplant', 'keratoplasty', 'pk', 'penetrating keratoplasty',
                'dsaek', 'dsek', 'dmek', 'dalk', 'endothelial keratoplasty',
                'corneal graft', 'graft rejection', 'graft failure',
                'cross-linking', 'cxl', 'collagen cross', 'intacs', 'corneal ring',
                // Other corneal
                'corneal opacity', 'corneal scar', 'corneal edema', 'bullous keratopathy',
                'exposure keratopathy', 'neurotrophic', 'persistent epithelial defect',
                'recurrent erosion', 'epithelial basement membrane', 'marginal keratitis',
                'peripheral ulcerative keratitis', 'puk', 'sterile infiltrate', 'contact lens keratitis',
                'limbal stem cell deficiency', 'lscd', 'superior limbic keratoconjunctivitis',
                'ocular rosacea', 'filamentary keratitis', 'thygeson', 'corneal hydrops',
                'descemetocele', 'corneal melt', 'sterile corneal melt'
            ], chapter: 'cornea'
        },

        // ══════════════════════════════════════════════════════════════════
        // LENS & CATARACT
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Cataract types
                'cataract', 'nuclear sclerosis', 'cortical cataract', 'posterior subcapsular',
                'psc', 'mature cataract', 'hypermature', 'morgagnian', 'brunescent',
                'white cataract', 'intumescent', 'traumatic cataract', 'congenital cataract',
                'developmental cataract', 'metabolic cataract', 'drug-induced cataract',
                // Surgery
                'phacoemulsification', 'phaco', 'ecce', 'icce', 'sics', 'msics',
                'femtosecond', 'flacs', 'cataract surgery', 'cataract extraction',
                // IOL
                'intraocular lens', 'iol', 'monofocal', 'multifocal', 'toric',
                'edof', 'accommodating iol', 'iol calculation', 'biometry',
                'iol power', 'a-constant', 'srk', 'barrett', 'holladay', 'haigis',
                'piggyback iol', 'sulcus iol', 'secondary iol', 'scleral fixated',
                // Complications
                'posterior capsule opacification', 'pco', 'after-cataract',
                'nd:yag capsulotomy', 'yag capsulotomy', 'pcr', 'posterior capsule rupture',
                'vitreous loss', 'dropped nucleus', 'endophthalmitis', 'tass',
                'cme post cataract', 'iol dislocation', 'iol decentration',
                // Lens conditions
                'lens', 'crystalline lens', 'ectopia lentis', 'lens subluxation',
                'lens dislocation', 'marfan lens', 'homocystinuria', 'weill-marchesani',
                'microspherophakia', 'lenticonus', 'lentiglobus', 'aphakia', 'pseudophakia',
                'zonular weakness', 'zonulopathy'
            ], chapter: 'lens'
        },

        // ══════════════════════════════════════════════════════════════════
        // UVEITIS & OCULAR INFLAMMATION
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Anatomical classification
                'uveitis', 'iritis', 'iridocyclitis', 'anterior uveitis', 'aau',
                'intermediate uveitis', 'pars planitis', 'posterior uveitis',
                'panuveitis', 'choroiditis', 'chorioretinitis', 'retinochoroiditis',
                // Specific entities
                'hla-b27', 'ankylosing spondylitis', 'reactive arthritis', 'psoriatic',
                'inflammatory bowel', 'crohn', 'ulcerative colitis',
                'behcet', 'sarcoid', 'sarcoidosis', 'vogt-koyanagi-harada', 'vkh',
                'sympathetic ophthalmia', 'birdshot', 'multifocal choroiditis', 'mcp',
                'serpiginous', 'acute posterior multifocal', 'apmppe', 'mewds',
                'punctate inner choroidopathy', 'pic', 'white dot syndrome',
                // Infectious uveitis
                'toxoplasm', 'toxocara', 'cmv retinitis', 'cytomegalovirus',
                'herpes uveitis', 'arn', 'acute retinal necrosis', 'porn',
                'tuberculosis uveitis', 'tb uveitis', 'ocular tb', 'syphilitic uveitis',
                'endogenous endophthalmitis', 'fungal endophthalmitis',
                // Signs & complications
                'hypopyon', 'keratic precipitate', 'kp', 'mutton fat', 'stellate',
                'synechia', 'posterior synechia', 'peripheral anterior synechia',
                'iris bombe', 'seclusio pupillae', 'cyclitic membrane',
                'band keratopathy uveitis', 'uveitic glaucoma', 'uveitic cataract',
                // Treatment-related
                'immunosuppression', 'steroid-sparing', 'biologic', 'adalimumab', 'infliximab',
                'fuchs uveitis', 'fuchs heterochromic iridocyclitis', 'posner-schlossman',
                'juvenile idiopathic arthritis uveitis', 'jia uveitis', 'tinu', 'blau syndrome',
                'ocular histoplasmosis', 'presumed ocular histoplasmosis', 'pohs',
                'relentless placoid chorioretinitis', 'ampiginous', 'masquerade syndrome'
            ], chapter: 'uveitis'
        },

        // ══════════════════════════════════════════════════════════════════
        // STRABISMUS & OCULAR MOTILITY
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Types of strabismus
                'strabismus', 'squint', 'heterotropia', 'esotropia', 'exotropia',
                'hypertropia', 'hypotropia', 'infantile esotropia', 'accommodative',
                'non-accommodative', 'partially accommodative', 'sensory strabismus',
                'consecutive', 'divergence excess', 'convergence insufficiency',
                'convergence excess', 'divergence insufficiency',
                // Specific patterns
                'a-pattern', 'v-pattern', 'duane syndrome', 'duane retraction',
                'brown syndrome', 'superior oblique palsy', 'inferior oblique overaction',
                'double elevator palsy', 'monocular elevation deficiency',
                'congenital fibrosis', 'cfeom', 'mobius',
                // Motility & binocularity
                'ocular motility', 'eom', 'extraocular muscle', 'eye movement',
                'binocular vision', 'binocular single vision', 'bsv', 'diplopia',
                'suppression', 'anomalous correspondence', 'arc',
                // Amblyopia
                'amblyopia', 'lazy eye', 'anisometropic', 'strabismic amblyopia',
                'deprivation amblyopia', 'occlusion therapy', 'penalization',
                // Assessment & surgery
                'cover test', 'prism cover', 'hirschberg', 'krimsky',
                'hess chart', 'lancaster', 'diplopia chart',
                'strabismus surgery', 'recession', 'resection', 'transposition',
                'adjustable suture', 'botulinum strabismus'
            ], chapter: 'strabismus'
        },

        // ══════════════════════════════════════════════════════════════════
        // PAEDIATRIC OPHTHALMOLOGY
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // General paediatric
                'paediatric', 'pediatric', 'child', 'children', 'infant', 'neonatal',
                'congenital', 'developmental', 'hereditary eye',
                // ROP
                'retinopathy of prematurity', 'rop', 'zone i', 'zone ii', 'plus disease',
                'threshold rop', 'pre-threshold', 'aggressive rop', 'arop',
                // Congenital conditions
                'congenital cataract', 'congenital glaucoma', 'buphthalmos',
                'persistent fetal vasculature', 'pfv', 'phpv', 'coloboma',
                'aniridia', 'peters anomaly', 'axenfeld-rieger', 'anterior segment dysgenesis',
                // Childhood conditions
                'leukocoria', 'white pupil', 'red reflex', 'bruckner',
                'nasolacrimal duct obstruction', 'nldo', 'dacryocele', 'congenital dacryocystocele',
                'childhood blindness', 'cortical visual impairment', 'cvi',
                // Genetic/metabolic
                'retinoblastoma', 'coats disease', 'norrie', 'familial exudative',
                'fevr', 'incontinentia pigmenti', 'albinism ocular', 'microphthalmia', 'nanophthalmos',
                'persistent hyperplastic primary vitreous', 'morning glory disc', 'optic nerve hypoplasia',
                'septo-optic dysplasia', 'primary congenital glaucoma', 'megalocornea', 'microcornea',
                'retinal dysplasia', 'rpe65', 'leber congenital amaurosis', 'lca', 'juvenile x-linked retinoschisis'
            ], chapter: 'paediatric'
        },

        // ══════════════════════════════════════════════════════════════════
        // ORBIT & OCULOPLASTICS - ORBIT
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Thyroid eye disease
                'thyroid eye disease', 'ted', 'graves ophthalmopathy', 'graves orbitopathy',
                'dysthyroid', 'thyroid-associated', 'tao', 'exophthalmos', 'proptosis',
                'lid retraction thyroid', 'compressive optic neuropathy', 'con',
                'orbital decompression',
                // Orbital inflammation
                'orbital cellulitis', 'preseptal cellulitis', 'postseptal',
                'orbital abscess', 'subperiosteal abscess', 'cavernous sinus thrombosis',
                'idiopathic orbital inflammation', 'orbital pseudotumor', 'tolosa-hunt',
                'igg4-related', 'dacryoadenitis', 'myositis orbital',
                // Orbital tumors
                'orbital tumor', 'orbital mass', 'lacrimal gland tumor',
                'cavernous hemangioma', 'lymphangioma', 'dermoid', 'orbital dermoid',
                'optic nerve glioma', 'optic nerve meningioma', 'orbital meningioma',
                'rhabdomyosarcoma', 'orbital lymphoma', 'orbital metastasis',
                'venolymphatic malformation', 'lymphatic malformation', 'orbital venous malformation',
                'orbital varix', 'capillary hemangioma', 'infantile hemangioma', 'dacryops',
                'pleomorphic adenoma', 'adenoid cystic carcinoma', 'orbital apex syndrome', 'superior orbital fissure syndrome',
                // Trauma & other
                'orbital fracture', 'blow-out fracture', 'medial wall fracture',
                'floor fracture', 'enophthalmos', 'orbital reconstruction',
                'orbital hemorrhage', 'retrobulbar hemorrhage',
                'orbit', 'orbital anatomy', 'extraocular muscle anatomy'
            ], chapter: 'orbit'
        },

        // ══════════════════════════════════════════════════════════════════
        // OCULOPLASTICS - LIDS
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Lid position
                'ptosis', 'blepharoptosis', 'congenital ptosis', 'aponeurotic ptosis',
                'myogenic ptosis', 'neurogenic ptosis', 'mechanical ptosis',
                'ectropion', 'entropion', 'cicatricial ectropion', 'involutional',
                'paralytic ectropion', 'spastic entropion',
                'lid retraction', 'lagophthalmos', 'exposure keratopathy lid',
                // Lid tumors
                'eyelid tumor', 'lid tumor', 'basal cell carcinoma', 'bcc',
                'squamous cell carcinoma eyelid', 'sebaceous carcinoma',
                'meibomian gland carcinoma', 'merkel cell', 'eyelid melanoma',
                'chalazion', 'hordeolum', 'stye', 'lid cyst', 'dermoid cyst lid',
                'papilloma lid', 'xanthelasma', 'syringoma',
                // Inflammation
                'blepharitis', 'anterior blepharitis', 'posterior blepharitis',
                'meibomian gland dysfunction', 'mgd', 'rosacea ocular',
                'demodex', 'preseptal', 'lid margin disease',
                // Structural
                'trichiasis', 'distichiasis', 'madarosis', 'epicanthus',
                'telecanthus', 'blepharophimosis', 'coloboma lid', 'ankyloblepharon',
                'floppy eyelid syndrome', 'dermatochalasis',
                // Surgery
                'blepharoplasty', 'ptosis surgery', 'levator', 'muller muscle',
                'frontalis sling', 'tarsal strip', 'lid reconstruction',
                'mohs', 'hughes flap', 'cutler-beard', 'lid sharing',
                'botulinum toxin lid', 'facial palsy', 'bell palsy eye'
            ], chapter: 'lids'
        },

        // ══════════════════════════════════════════════════════════════════
        // LACRIMAL SYSTEM
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'lacrimal', 'tear duct', 'nasolacrimal', 'nldo',
                'dacryocystitis', 'dacryocystocele', 'dacryoadenitis',
                'epiphora', 'watery eye', 'tearing', 'lacrimation',
                'punctal stenosis', 'punctum', 'canalicular', 'canaliculitis',
                'dcr', 'dacryocystorhinostomy', 'endonasal dcr', 'external dcr',
                'jones tube', 'lacrimal stent', 'intubation lacrimal',
                'lacrimal gland', 'lacrimal sac', 'lacrimal drainage',
                'dry eye lacrimal', 'tear production', 'reflex tearing', 'functional epiphora',
                'lacrimal pump failure', 'nasolacrimal duct probing', 'lacrimal irrigation', 'syringing',
                'dacryoscintigraphy', 'dacryocystography', 'common canalicular obstruction', 'canalicular laceration'
            ], chapter: 'lacrimal'
        },

        // ══════════════════════════════════════════════════════════════════
        // CONJUNCTIVA
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'conjunctivitis', 'red eye', 'pink eye', 'viral conjunctivitis',
                'bacterial conjunctivitis', 'allergic conjunctivitis',
                'vernal keratoconjunctivitis', 'vkc', 'atopic keratoconjunctivitis', 'akc',
                'giant papillary', 'gpc', 'seasonal allergic', 'perennial allergic',
                'chlamydial', 'trachoma', 'ophthalmia neonatorum', 'gonococcal',
                'adenoviral', 'epidemic keratoconjunctivitis', 'ekc',
                'subconjunctival hemorrhage', 'chemosis', 'follicles', 'papillae',
                'pinguecula', 'conjunctival degeneration',
                'ocular cicatricial pemphigoid', 'ocp', 'mucous membrane pemphigoid',
                'stevens-johnson syndrome', 'sjs', 'toxic epidermal', 'ten',
                'symblepharon', 'fornix shortening', 'conjunctival scarring',
                'conjunctival tumor', 'ocular surface squamous', 'ossn', 'cin',
                'conjunctival melanoma', 'conjunctival nevus', 'pan', 'phlyctenular conjunctivitis',
                'ligneous conjunctivitis', 'conjunctivochalasis', 'pseudomembranous conjunctivitis',
                'molluscum conjunctivitis', 'contact lens papillary conjunctivitis'
            ], chapter: 'conjunctiva'
        },

        // ══════════════════════════════════════════════════════════════════
        // SCLERA
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'scleritis', 'episcleritis', 'anterior scleritis', 'posterior scleritis',
                'nodular scleritis', 'necrotizing scleritis', 'scleromalacia',
                'diffuse scleritis', 'scleral inflammation',
                'blue sclera', 'scleral thinning', 'staphyloma',
                'scleral buckle complication', 'scleral perforation'
            ], chapter: 'sclera'
        },

        // ══════════════════════════════════════════════════════════════════
        // REFRACTIVE SURGERY & ERRORS
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Refractive errors
                'refractive error', 'refraction', 'ametropia',
                'myopia', 'short-sighted', 'near-sighted', 'high myopia', 'pathological myopia',
                'hyperopia', 'hypermetropia', 'long-sighted', 'far-sighted',
                'astigmatism', 'regular astigmatism', 'irregular astigmatism',
                'anisometropia', 'aniseikonia', 'presbyopia',
                // Refractive surgery
                'lasik', 'lasek', 'prk', 'photorefractive', 'smile', 'relex',
                'femtosecond laser refractive', 'excimer', 'refractive surgery',
                'enhancement', 'retreatment', 'regression',
                'icl', 'phakic iol', 'implantable collamer', 'artisan', 'artiflex',
                'refractive lens exchange', 'rle', 'clear lens extraction',
                // Complications
                'ectasia post-lasik', 'dry eye post-lasik', 'flap complication',
                'epithelial ingrowth', 'interface inflammation', 'dlk',
                // Assessment
                'wavefront', 'aberrometry', 'topography', 'tomography',
                'keratometry', 'corneal power', 'axial length', 'biometry',
                'spectacle', 'glasses', 'contact lens', 'orthokeratology', 'ortho-k',
                'myopia control', 'low-dose atropine', 'peripheral defocus', 'multifocal contact lens',
                'presbylasik', 'monovision'
            ], chapter: 'refractive'
        },

        // ══════════════════════════════════════════════════════════════════
        // OCULAR TRAUMA
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'ocular trauma', 'eye injury', 'eye trauma',
                'open globe', 'ruptured globe', 'penetrating injury', 'perforating injury',
                'closed globe', 'blunt trauma', 'contusion',
                'foreign body', 'iofb', 'intraocular foreign body', 'corneal foreign body',
                'ocular surface burn', 'roper-hall', 'dua classification', 'eyelid laceration', 'canalicular laceration',
                'traumatic iritis', 'traumatic mydriasis', 'traumatic aniridia', 'globe rupture',
                'hyphema', 'traumatic hyphema', 'eight ball hyphema',
                'chemical burn', 'chemical injury', 'alkali burn', 'acid burn',
                'thermal burn', 'radiation injury',
                'commotio retinae', 'berlin edema', 'choroidal rupture',
                'traumatic cataract', 'lens dislocation trauma', 'iridodialysis',
                'cyclodialysis', 'angle recession', 'vitreous hemorrhage trauma',
                'traumatic optic neuropathy', 'retinal detachment trauma',
                'siderosis', 'chalcosis', 'sympathetic ophthalmia trauma'
            ], chapter: 'trauma'
        },

        // ══════════════════════════════════════════════════════════════════
        // OCULAR TUMORS
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Intraocular tumors
                'uveal melanoma', 'choroidal melanoma', 'iris melanoma', 'ciliary body melanoma',
                'choroidal nevus', 'iris nevus', 'choroidal metastasis', 'ocular metastasis',
                'retinoblastoma', 'choroidal hemangioma', 'retinal hemangioblastoma',
                'intraocular lymphoma', 'vitreoretinal lymphoma',
                'melanocytoma', 'adenoma', 'medulloepithelioma',
                // Treatments
                'plaque brachytherapy', 'proton beam', 'gamma knife', 'stereotactic',
                'transpupillary thermotherapy', 'ttt', 'photodynamic tumor',
                'enucleation', 'evisceration', 'exenteration', 'orbital implant',
                // General
                'ocular tumor', 'intraocular tumor', 'eye cancer', 'ocular oncology'
            ], chapter: 'tumours'
        },

        // ══════════════════════════════════════════════════════════════════
        // OPHTHALMIC SURGERY & ANAESTHESIA
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Anaesthesia
                'ophthalmic anaesthesia', 'ocular anesthesia', 'local anaesthetic',
                'topical anaesthesia', 'sub-tenon', 'subtenon', 'peribulbar',
                'retrobulbar', 'block', 'orbital block',
                'general anaesthesia eye', 'sedation eye',
                // Surgical principles
                'surgical technique', 'intraoperative', 'perioperative',
                'post-operative', 'postoperative', 'complication',
                'surgical complication', 'informed consent',
                'ophthalmic instruments', 'microsurgery', 'operating microscope',
                // Specific mentions
                'theatre', 'operating room', 'aseptic technique', 'sterile'
            ], chapter: 'surgery_care'
        },

        // ══════════════════════════════════════════════════════════════════
        // OPHTHALMIC LASERS
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'laser', 'argon laser', 'yag laser', 'nd:yag',
                'diode laser', 'green laser', 'micropulse',
                'photocoagulation', 'panretinal photocoagulation', 'prp',
                'focal laser', 'grid laser', 'macular laser',
                'laser trabeculoplasty', 'slt', 'alt', 'selective laser',
                'peripheral iridotomy', 'pi', 'laser iridotomy',
                'yag capsulotomy', 'posterior capsulotomy',
                'photodynamic therapy', 'pdt', 'verteporfin',
                'laser retinopexy', 'barrage laser'
            ], chapter: 'lasers'
        },

        // ══════════════════════════════════════════════════════════════════
        // OCULAR PHARMACOLOGY & THERAPEUTICS
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Drug delivery
                'eye drop', 'topical', 'intravitreal', 'subconjunctival',
                'intracameral', 'periocular', 'sustained release', 'implant',
                // Anti-infectives
                'antibiotic eye', 'antifungal eye', 'antiviral eye',
                'fluoroquinolone', 'aminoglycoside', 'chloramphenicol',
                'acyclovir', 'ganciclovir', 'valganciclovir',
                // Anti-inflammatories
                'corticosteroid', 'prednisolone', 'dexamethasone',
                'fluorometholone', 'loteprednol', 'difluprednate',
                'nsaid eye', 'ketorolac', 'nepafenac', 'bromfenac',
                // Glaucoma medications
                'prostaglandin analogue', 'latanoprost', 'travoprost', 'bimatoprost',
                'beta-blocker eye', 'timolol', 'betaxolol',
                'alpha-agonist', 'brimonidine', 'apraclonidine',
                'carbonic anhydrase inhibitor', 'dorzolamide', 'brinzolamide',
                'acetazolamide', 'rho kinase', 'netarsudil',
                // Other
                'cycloplegic', 'mydriatic', 'miotic', 'pilocarpine',
                'atropine', 'cyclopentolate', 'tropicamide', 'phenylephrine',
                'artificial tears', 'lubricant', 'preservative-free',
                'anti-vegf', 'vegf inhibitor', 'ranibizumab', 'aflibercept',
                'bevacizumab', 'faricimab', 'ozurdex', 'iluvien',
                'pharmacology', 'drug interaction', 'adverse effect', 'toxicity'
            ], chapter: 'therapeutics'
        },

        // ══════════════════════════════════════════════════════════════════
        // CLINICAL EXAMINATION SKILLS
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // History & examination
                'history taking', 'clinical examination', 'ocular examination',
                'systematic examination', 'ophthalmic assessment',
                // Visual assessment
                'visual acuity', 'snellen', 'logmar', 'etdrs', 'pinhole',
                'near vision', 'reading addition', 'contrast sensitivity',
                'colour vision', 'ishihara', 'farnsworth',
                // Anterior segment
                'slit lamp', 'biomicroscopy', 'anterior segment examination',
                'external examination', 'lid examination',
                // Posterior segment
                'fundoscopy', 'ophthalmoscopy', 'direct ophthalmoscopy',
                'indirect ophthalmoscopy', 'fundus examination', 'dilated examination',
                '90d', '78d', 'volk lens', 'panfundoscope',
                // IOP
                'tonometry', 'goldmann tonometry', 'applanation', 'icare',
                'tonopen', 'non-contact tonometry',
                // Gonioscopy
                'gonioscopy', 'angle examination', 'shaffer', 'spaeth',
                // Other
                'confrontation field', 'amsler grid', 'red desaturation',
                'swinging flashlight', 'cover test examination'
            ], chapter: 'clinical_skills'
        },

        // ══════════════════════════════════════════════════════════════════
        // OPHTHALMIC INVESTIGATIONS
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                // Imaging
                'oct', 'optical coherence tomography', 'oct-a', 'octa',
                'angiography', 'ffa', 'fluorescein angiography', 'fa',
                'icg', 'indocyanine green', 'fundus autofluorescence', 'faf',
                'fundus photography', 'colour fundus', 'red-free',
                'ultrasound eye', 'b-scan', 'a-scan', 'ubm', 'ultrasound biomicroscopy',
                'ct orbit', 'mri orbit', 'neuroimaging',
                // Corneal assessment
                'topography', 'tomography', 'pentacam', 'orbscan', 'galilei',
                'scheimpflug', 'placido', 'keratometry', 'pachymetry',
                'specular microscopy', 'endothelial cell count',
                // Visual field
                'perimetry', 'visual field', 'humphrey', 'octopus', 'goldmann perimetry',
                'automated perimetry', 'kinetic perimetry', 'esterman',
                // Electrophysiology
                'electrophysiology', 'erg', 'electroretinogram', 'full-field erg',
                'pattern erg', 'multifocal erg', 'vep', 'visual evoked potential',
                'eog', 'electro-oculogram',
                // Biometry
                'biometry', 'iol master', 'lenstar', 'axial length measurement',
                // Other
                'exophthalmometry', 'hertel', 'tear osmolarity', 'meibography'
            ], chapter: 'investigations'
        },

        // ══════════════════════════════════════════════════════════════════
        // EVIDENCE-BASED OPHTHALMOLOGY
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'clinical trial', 'randomized controlled', 'rct', 'evidence-based',
                'systematic review', 'meta-analysis', 'cochrane',
                'guideline', 'nice guideline', 'aao preferred practice',
                'drcr', 'catt trial', 'comparison trial', 'areds', 'areds2',
                'emgt', 'ohts', 'agis', 'cigts', 'cntgs',
                'etdrs', 'drs', 'ukpds', 'dcct', 'field study',
                'marina', 'anchor', 'view', 'rise', 'ride', 'vivid', 'vista',
                'hawk', 'harrier', 'tenaya', 'lucerne'
            ], chapter: 'evidence'
        },

        // ══════════════════════════════════════════════════════════════════
        // AIDS TO DIAGNOSIS
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'signs', 'symptoms', 'differential diagnosis', 'grading', 'classification',
                'staging', 'diagnostic criteria', 'clinical pearls', 'mnemonic',
                'syndrome', 'triad', 'pathognomonic', 'epidemiology'
            ], chapter: 'aids'
        },

        // ══════════════════════════════════════════════════════════════════
        // VISION IN CONTEXT
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'dvla', 'driving', 'visual standards', 'driving vision',
                'cvi', 'certificate of visual impairment', 'registration', 'blind registration',
                'low vision', 'lva', 'visual aid', 'rehabilitation',
                'occupational', 'screening', 'public health',
                'quality of life', 'prom', 'patient reported'
            ], chapter: 'vision_context'
        },

        // ══════════════════════════════════════════════════════════════════
        // ANATOMY
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'anatomy', 'anatomical', 'orbital anatomy', 'ocular anatomy', 'globe anatomy',
                'extraocular muscles', 'annulus of zinn', 'tenon', 'fascia',
                'lacrimal gland anatomy', 'eyelid anatomy', 'conjunctival anatomy',
                'corneal layers', 'bowman', 'descemet', 'endothelium anatomy',
                'uveal tract', 'choroid anatomy', 'ciliary body anatomy', 'iris anatomy',
                'retinal layers', 'photoreceptor layer', 'rpe anatomy', 'bruch membrane',
                'optic nerve anatomy', 'lamina cribrosa', 'circle of zinn-haller',
                'blood supply', 'arterial supply', 'venous drainage', 'orbital apex',
                'superior orbital fissure', 'inferior orbital fissure', 'optic canal',
                'cavernous sinus', 'orbital walls', 'periorbita', 'septum anatomy',
                'muscle origin', 'muscle insertion', 'nerve supply', 'innervation',
                'embryology', 'development of eye', 'ocular development'
            ], chapter: 'anatomy'
        },

        // ══════════════════════════════════════════════════════════════════
        // OPTICS
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'optics', 'optical', 'refraction', 'refractive index', 'snell', 'vergence',
                'dioptre', 'diopter', 'focal length', 'focal point', 'conjugate',
                'prism', 'prism dioptre', 'prentice', 'total internal reflection',
                'critical angle', 'dispersion', 'chromatic aberration', 'spherical aberration',
                'astigmatism optics', 'sturm conoid', 'circle of least confusion',
                'thin lens', 'thick lens', 'lens equation', 'lens formula', 'power of lens',
                'convex lens', 'concave lens', 'converging', 'diverging',
                'mirror', 'concave mirror', 'convex mirror', 'mirror equation',
                'telescopes', 'galilean', 'keplerian', 'microscope optics',
                'direct ophthalmoscope optics', 'indirect ophthalmoscope optics',
                'slit lamp optics', 'gonioscopy optics', 'goniolens',
                'wavefront', 'zernike', 'higher order aberrations', 'coma', 'trefoil',
                'jackson cross cylinder', 'retinoscopy optics', 'streak retinoscope',
                'keratometry', 'iol calculation', 'iol power', 'srk', 'haigis', 'holladay',
                'optical coherence', 'interferometry', 'low coherence',
                'diffraction', 'interference', 'polarization'
            ], chapter: 'optics'
        },

        // ══════════════════════════════════════════════════════════════════
        // PHYSIOLOGY
        // ══════════════════════════════════════════════════════════════════
        {
            keywords: [
                'physiology', 'physiological', 'aqueous humour physiology', 'aqueous production',
                'aqueous outflow', 'trabecular outflow', 'uveoscleral outflow',
                'tear film physiology', 'tear production', 'lacrimal secretion', 'tear breakup',
                'corneal physiology', 'corneal transparency', 'corneal hydration',
                'lens physiology', 'accommodation', 'presbyopia physiology',
                'pupil physiology', 'pupillary pathway', 'light reflex', 'near reflex',
                'dark adaptation', 'light adaptation', 'phototransduction',
                'visual cycle', 'retinol', 'rhodopsin', '11-cis retinal',
                'colour vision', 'color vision', 'trichromatic', 'opponent process',
                'contrast sensitivity', 'visual acuity physiology',
                'electrophysiology', 'erg', 'electroretinogram', 'vep', 'eog',
                'pattern erg', 'multifocal erg', 'flash erg',
                'retinal metabolism', 'photoreceptor physiology', 'rod physiology', 'cone physiology',
                'blood-retinal barrier', 'blood-aqueous barrier',
                'circadian rhythm', 'melatonin eye', 'iprgc', 'melanopsin'
            ], chapter: 'physiology'
        },
    ];

    // SCORING-BASED MATCHING: Count keyword hits per category
    // Multi-word phrases get higher weight; short terms use word-boundary matching
    const scores = {};
    const shortTermMinLength = 4; // Terms shorter than this need word-boundary matching

    for (const rule of rules) {
        let score = 0;
        for (const keyword of rule.keywords) {
            if (keyword.length < shortTermMinLength) {
                // Short terms (e.g., 'rop', 'amd', 'iop') - use word boundary regex to avoid false matches
                const regex = new RegExp(`\\b${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
                if (regex.test(titleLower)) {
                    score += keyword.includes(' ') ? 3 : 2; // Multi-word phrases score higher
                }
            } else {
                if (titleLower.includes(keyword)) {
                    // Longer keywords are more specific and reliable
                    score += keyword.includes(' ') ? 3 : 1; // Multi-word phrases score higher
                }
            }
        }
        if (score > 0) {
            scores[rule.chapter] = (scores[rule.chapter] || 0) + score;
        }
    }

    // Find the chapter with the highest score
    let bestChapter = 'uncategorized';
    let bestScore = 0;
    for (const [chapter, score] of Object.entries(scores)) {
        if (score > bestScore) {
            bestScore = score;
            bestChapter = chapter;
        }
    }

    return bestChapter;
}

// Auto-Sync to Server Logic
// Track if we've already shown the GitHub Pages message
let _gitHubPagesMessageShown = false;

let _serverSyncInFlight = false;
let _serverSyncPending = false;
let _serverSyncTimer = null;
let _serverSyncRetryCount = 0;

function serverSyncIsAvailable() {
    if (window.OphthalmicPortable || isCapacitorNativeApp()) {
        console.log("Native mobile app detected - server sync disabled; library is kept in local IndexedDB.");
        return false;
    }

    // Skip sync on GitHub Pages (static hosting, no backend)
    if (isGitHubPages()) {
        // Only log once per session to avoid console spam
        if (!_gitHubPagesMessageShown) {
            console.log("GitHub Pages detected - server sync disabled (expected behavior for static hosting)");
            _gitHubPagesMessageShown = true;
        }
        return false;
    }

    return true;
}

function scheduleServerSync(delay = 1200) {
    if (_serverSyncTimer || _serverSyncInFlight) return;
    _serverSyncTimer = setTimeout(flushLibrarySync, delay);
}

async function flushLibrarySync() {
    _serverSyncTimer = null;
    if (_serverSyncInFlight || !_serverSyncPending || !serverSyncIsAvailable()) return;

    _serverSyncInFlight = true;
    _serverSyncPending = false;
    const libraryData = JSON.stringify(getLibraryCache());
    console.log("Syncing local library to server...");
    try {
        const response = await safeFetch('api/library/upload', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: libraryData
        });
        if (!response.ok) throw new Error(response.statusText || `Server returned ${response.status}`);
        const result = await response.json().catch(() => ({ success: true }));
        if (!result.success) throw new Error(result.error || 'Server did not save the library');
        _serverSyncRetryCount = 0;
        console.log("Local library synced to server successfully.");
    } catch (err) {
        _serverSyncPending = true;
        _serverSyncRetryCount += 1;
        const retryDelay = Math.min(60000, 1500 * (2 ** Math.min(_serverSyncRetryCount, 5)));
        console.warn(`Library sync failed; retrying in ${Math.ceil(retryDelay / 1000)} seconds.`, err.message);
        _serverSyncTimer = setTimeout(flushLibrarySync, retryDelay);
    } finally {
        _serverSyncInFlight = false;
        // If the library changed during this upload, send the newer snapshot next.
        if (_serverSyncPending && !_serverSyncTimer) scheduleServerSync(0);
    }
}

function syncLibraryToServer({ immediate = false } = {}) {
    if (!serverSyncIsAvailable()) return;
    _serverSyncPending = true;
    if (_serverSyncTimer && immediate) {
        clearTimeout(_serverSyncTimer);
        _serverSyncTimer = null;
    }
    scheduleServerSync(immediate ? 0 : 1200);
}

function setupKnowledgeBase() {
    const saveBtn = document.getElementById('save-btn');
    const libraryBtn = document.getElementById('library-btn');
    const libraryBtnEmpty = document.getElementById('library-btn-empty');
    window.addEventListener('radar:updated', () => {
        if (modal.classList.contains('active')) renderLibraryList();
    });
    document.getElementById('desk-create')?.addEventListener('click', () => {
        const sidebar = document.getElementById('sidebar');
        if (sidebar.classList.contains('collapsed')) document.getElementById('sidebar-toggle')?.click();
        topicInput.focus();
        topicInput.scrollIntoView({ block: 'center' });
    });
    const modal = document.getElementById('library-modal');
    const closeBtn = document.getElementById('close-modal-btn');
    const listContainer = document.getElementById('saved-items-list');
    const importBtn = document.getElementById('import-server-btn');
    const exportBtn = document.getElementById('export-server-btn');
    const emptyMsg = document.getElementById('empty-library-msg');
    const manageServerBtn = document.getElementById('manage-server-library-btn');
    const serverManagerModal = document.getElementById('server-library-manager-modal');
    const closeServerManagerBtn = document.getElementById('close-server-library-manager-btn');
    const refreshServerManagerBtn = document.getElementById('refresh-server-library-btn');
    const selectAllServerBtn = document.getElementById('select-all-server-library-btn');
    const serverSearchInput = document.getElementById('server-library-search');
    const serverItemsContainer = document.getElementById('server-library-items');
    const serverLibraryCount = document.getElementById('server-library-count');
    const serverSelectionCount = document.getElementById('server-library-selection-count');
    const serverEditBtn = document.getElementById('edit-server-library-btn');
    const serverDeleteBtn = document.getElementById('delete-server-library-btn');
    const serverStatus = document.getElementById('server-library-status');
    const serverEditForm = document.getElementById('server-library-edit-form');
    const serverEditTitle = document.getElementById('server-edit-title');
    const serverEditSummary = document.getElementById('server-edit-summary');
    const serverEditChapter = document.getElementById('server-edit-chapter');
    const serverEditSections = document.getElementById('server-edit-sections');
    const cancelServerEditBtn = document.getElementById('cancel-server-library-edit-btn');
    const cancelServerEditFooterBtn = document.getElementById('cancel-server-library-edit-footer-btn');
    const saveServerEditBtn = document.getElementById('save-server-library-edit-btn');

    let currentChapterFilter = 'all';
    let currentSearchTerm = ''; // NEW: Search state
    let currentSortMode = 'date'; // 'date', 'name', 'chapter', 'vip'
    let showBookmarkedOnly = false; // NEW: Bookmark filter state
    let currentContentFilter = 'all'; // Content-type filter: tables, causes, etc.
    let selectionMode = false;
    let selectedItems = new Set();
    let serverItems = [];
    let serverSelectedIds = new Set();
    let serverSearchTerm = '';
    let serverEditingItem = null;
    let serverManagerPin = '';

    function getServerItemId(item) {
        return String(item?.id ?? item?.serverId ?? '');
    }

    function setServerManagerStatus(message, status = 'info') {
        if (!serverStatus) return;
        serverStatus.textContent = message;
        serverStatus.dataset.status = status;
    }

    function getFilteredServerItems() {
        const term = serverSearchTerm.trim().toLowerCase();
        if (!term) return serverItems;
        return serverItems.filter(item => [item?.title, item?.summary, item?.id]
            .some(value => String(value || '').toLowerCase().includes(term)));
    }

    function formatServerSectionContent(content) {
        if (typeof content === 'string') return content;
        if (Array.isArray(content) && content.every(value => typeof value === 'string')) return content.join('\n');
        if (content === undefined || content === null) return '';
        return JSON.stringify(content, null, 2);
    }

    function parseServerSectionContent(text, originalContent, sectionTitle) {
        const value = String(text || '').trim();
        if (typeof originalContent === 'string' || originalContent === undefined || originalContent === null) return value;
        if (Array.isArray(originalContent) && originalContent.every(item => typeof item === 'string')) {
            return value.split(/\n+/).map(item => item.trim()).filter(Boolean);
        }
        try {
            return JSON.parse(value);
        } catch {
            throw new Error(`“${sectionTitle || 'Untitled section'}” contains structured content. Keep its brackets, quotes and commas valid.`);
        }
    }

    function updateServerManagerActions() {
        const count = serverSelectedIds.size;
        if (serverSelectionCount) {
            serverSelectionCount.textContent = count
                ? `${count} infographic${count === 1 ? '' : 's'} selected`
                : 'No infographics selected';
        }
        if (serverEditBtn) serverEditBtn.disabled = count !== 1;
        if (serverDeleteBtn) serverDeleteBtn.disabled = count === 0;
        const visible = getFilteredServerItems().map(getServerItemId).filter(Boolean);
        if (selectAllServerBtn) {
            const allVisibleSelected = visible.length > 0 && visible.every(id => serverSelectedIds.has(id));
            selectAllServerBtn.innerHTML = `<span class="material-symbols-rounded">${allVisibleSelected ? 'deselect' : 'select_all'}</span>${allVisibleSelected ? 'Clear visible' : 'Select visible'}`;
            selectAllServerBtn.disabled = visible.length === 0;
        }
    }

    function renderServerLibraryManager() {
        if (!serverItemsContainer) return;
        const chapters = getChapters();
        const filtered = getFilteredServerItems();
        if (serverLibraryCount) serverLibraryCount.textContent = String(serverItems.length);
        if (!filtered.length) {
            serverItemsContainer.innerHTML = `<div class="server-library-empty"><span class="material-symbols-rounded">${serverSearchTerm ? 'search_off' : 'cloud_off'}</span><p>${serverSearchTerm ? 'No server infographics match this search.' : 'No infographics are currently stored on the server.'}</p></div>`;
        } else {
            serverItemsContainer.innerHTML = filtered.map(item => {
                const id = getServerItemId(item);
                const selected = serverSelectedIds.has(id);
                const chapter = chapters.find(entry => entry.id === (item.chapterId || item.data?.chapterId)) || chapters[0];
                const sectionCount = Array.isArray(item.data?.sections) ? item.data.sections.length : 0;
                const date = new Date(item.updatedAt || item.date || 0);
                const dateLabel = Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
                return `<label class="server-library-item ${selected ? 'selected' : ''}">
                    <input type="checkbox" class="server-library-checkbox" data-server-id="${escapeHtml(id)}" ${selected ? 'checked' : ''}>
                    <span class="server-library-item-main">
                        <span class="server-library-item-title">${escapeHtml(item.title || 'Untitled Infographic')}</span>
                        <span class="server-library-item-meta">ID ${escapeHtml(id)} · ${sectionCount} section${sectionCount === 1 ? '' : 's'} · ${escapeHtml(dateLabel)}</span>
                    </span>
                    <span class="server-library-item-category" style="background:${escapeHtml(chapter.color)}">${escapeHtml(chapter.name)}</span>
                </label>`;
            }).join('');
        }
        serverItemsContainer.querySelectorAll('.server-library-checkbox').forEach(checkbox => {
            checkbox.addEventListener('change', () => {
                const id = String(checkbox.dataset.serverId || '');
                if (checkbox.checked) serverSelectedIds.add(id);
                else serverSelectedIds.delete(id);
                checkbox.closest('.server-library-item')?.classList.toggle('selected', checkbox.checked);
                updateServerManagerActions();
            });
        });
        updateServerManagerActions();
    }

    async function loadServerLibraryManager({ announce = false } = {}) {
        if (!serverItemsContainer) return;
        if (window.OphthalmicPortable || isCapacitorNativeApp()) {
            setServerManagerStatus('Server management is available in the hosted or local web app.', 'error');
            serverItems = [];
            renderServerLibraryManager();
            return;
        }
        setServerManagerStatus('Loading the current server catalogue…', 'loading');
        if (refreshServerManagerBtn) refreshServerManagerBtn.disabled = true;
        try {
            if (isGitHubPages() && window.CommunitySubmissions?.listServerLibrary) {
                serverItems = await window.CommunitySubmissions.listServerLibrary();
            } else {
                const response = await safeFetch('api/library/list');
                const result = await response.json().catch(() => []);
                if (!response.ok || !Array.isArray(result)) throw new Error(`Server returned ${response.status}`);
                serverItems = result;
            }
            serverItems.sort((a, b) => new Date(b.updatedAt || b.date || 0) - new Date(a.updatedAt || a.date || 0));
            const currentIds = new Set(serverItems.map(getServerItemId));
            serverSelectedIds = new Set([...serverSelectedIds].filter(id => currentIds.has(id)));
            renderServerLibraryManager();
            setServerManagerStatus(`${serverItems.length} server infographic${serverItems.length === 1 ? '' : 's'} available. Select one to edit, or select several to delete.`, 'success');
            if (announce) showToast('Server library refreshed.', 'success');
        } catch (error) {
            console.error('Server library manager load failed:', error);
            serverItems = [];
            renderServerLibraryManager();
            setServerManagerStatus(`Could not load the server library: ${error.message}`, 'error');
        } finally {
            if (refreshServerManagerBtn) refreshServerManagerBtn.disabled = false;
        }
    }

    function requestServerManagerPin() {
        if (!isGitHubPages()) return '';
        if (serverManagerPin && window.CommunitySubmissions?.verifyAdmin?.(serverManagerPin)) return serverManagerPin;
        const pin = prompt('Enter the admin PIN to change the server library:');
        if (!pin) return null;
        if (!window.CommunitySubmissions?.verifyAdmin?.(pin)) {
            alert('Invalid admin PIN. The server library was not changed.');
            return null;
        }
        serverManagerPin = pin;
        return pin;
    }

    function closeServerEditor() {
        serverEditingItem = null;
        if (serverEditForm) serverEditForm.hidden = true;
        if (serverItemsContainer) serverItemsContainer.hidden = false;
    }

    function openServerEditor(item) {
        if (!item || !serverEditForm || !serverEditTitle || !serverEditSummary || !serverEditChapter || !serverEditSections) return;
        serverEditingItem = item;
        serverEditTitle.value = item.title || item.data?.title || '';
        serverEditSummary.value = item.summary || item.data?.summary || '';
        const chapters = getChapters();
        serverEditChapter.innerHTML = chapters.map(chapter => `<option value="${escapeHtml(chapter.id)}">${escapeHtml(chapter.name)}</option>`).join('');
        serverEditChapter.value = item.chapterId || item.data?.chapterId || 'uncategorized';
        const sections = Array.isArray(item.data?.sections) ? item.data.sections : [];
        serverEditSections.innerHTML = sections.length
            ? `<h4>Sections (${sections.length})</h4>${sections.map((section, index) => {
                const structured = !(typeof section?.content === 'string' || (Array.isArray(section?.content) && section.content.every(value => typeof value === 'string')));
                return `<div class="server-edit-section" data-section-index="${index}">
                    <div class="server-edit-section-header"><span>Section ${index + 1}</span><span>${structured ? 'Structured table/chart content' : 'Text or list content'}</span></div>
                    <label>Section title<input class="server-edit-section-title" type="text" value="${escapeHtml(section?.title || '')}" maxlength="240"></label>
                    <label>Section content<textarea class="server-edit-section-content" rows="${structured ? 10 : 5}">${escapeHtml(formatServerSectionContent(section?.content))}</textarea></label>
                </div>`;
            }).join('')}`
            : '<div class="server-library-empty"><p>This infographic has no editable sections.</p></div>';
        serverItemsContainer.hidden = true;
        serverEditForm.hidden = false;
        serverEditTitle.focus();
        serverEditForm.closest('.modal-body')?.scrollTo({ top: 0, behavior: 'smooth' });
    }

    async function updateLocalCopyFromServer(updatedItem) {
        const id = getServerItemId(updatedItem);
        const localLibrary = getLibraryCache();
        const index = localLibrary.findIndex(item => getServerItemId(item) === id);
        if (index === -1) return;
        localLibrary[index] = {
            ...localLibrary[index],
            ...updatedItem,
            data: updatedItem.data ? { ...updatedItem.data } : localLibrary[index].data
        };
        await saveLibraryToIDB(localLibrary);
        renderLibraryList();
    }

    async function deleteServerItems(ids) {
        if (isGitHubPages()) {
            const pin = requestServerManagerPin();
            if (pin === null) return null;
            if (!window.CommunitySubmissions?.deleteFromServerLibrary) throw new Error('Server deletion module is unavailable. Refresh and try again.');
            return window.CommunitySubmissions.deleteFromServerLibrary(ids, pin);
        }
        const response = await safeFetch('api/library/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) throw new Error(result.error || `Server returned ${response.status}`);
        return result;
    }

    manageServerBtn?.addEventListener('click', async () => {
        serverManagerModal?.classList.add('active');
        closeServerEditor();
        await loadServerLibraryManager();
    });
    closeServerManagerBtn?.addEventListener('click', () => serverManagerModal?.classList.remove('active'));
    serverManagerModal?.addEventListener('click', event => {
        if (event.target === serverManagerModal) serverManagerModal.classList.remove('active');
    });
    refreshServerManagerBtn?.addEventListener('click', () => loadServerLibraryManager({ announce: true }));
    serverSearchInput?.addEventListener('input', () => {
        serverSearchTerm = serverSearchInput.value;
        renderServerLibraryManager();
    });
    selectAllServerBtn?.addEventListener('click', () => {
        const visibleIds = getFilteredServerItems().map(getServerItemId).filter(Boolean);
        const allSelected = visibleIds.length > 0 && visibleIds.every(id => serverSelectedIds.has(id));
        visibleIds.forEach(id => allSelected ? serverSelectedIds.delete(id) : serverSelectedIds.add(id));
        renderServerLibraryManager();
    });
    serverEditBtn?.addEventListener('click', () => {
        if (serverSelectedIds.size !== 1) return;
        const id = [...serverSelectedIds][0];
        openServerEditor(serverItems.find(item => getServerItemId(item) === id));
    });
    cancelServerEditBtn?.addEventListener('click', closeServerEditor);
    cancelServerEditFooterBtn?.addEventListener('click', closeServerEditor);
    serverEditForm?.addEventListener('submit', async event => {
        event.preventDefault();
        if (!serverEditingItem) return;
        const pin = requestServerManagerPin();
        if (pin === null) return;
        const originalSections = Array.isArray(serverEditingItem.data?.sections) ? serverEditingItem.data.sections : [];
        let updatedItem;
        try {
            updatedItem = JSON.parse(JSON.stringify(serverEditingItem));
            updatedItem.title = serverEditTitle.value.trim();
            if (!updatedItem.title) throw new Error('Title is required.');
            updatedItem.summary = serverEditSummary.value.trim();
            updatedItem.chapterId = serverEditChapter.value || 'uncategorized';
            updatedItem.updatedAt = new Date().toISOString();
            updatedItem.data = updatedItem.data || {};
            updatedItem.data.title = updatedItem.title;
            updatedItem.data.summary = updatedItem.summary;
            updatedItem.data.chapterId = updatedItem.chapterId;
            const sectionNodes = [...serverEditSections.querySelectorAll('.server-edit-section')];
            sectionNodes.forEach((node, index) => {
                if (!updatedItem.data.sections?.[index]) return;
                const title = node.querySelector('.server-edit-section-title')?.value.trim() || `Section ${index + 1}`;
                const text = node.querySelector('.server-edit-section-content')?.value || '';
                updatedItem.data.sections[index].title = title;
                updatedItem.data.sections[index].content = parseServerSectionContent(text, originalSections[index]?.content, title);
            });
        } catch (error) {
            setServerManagerStatus(error.message, 'error');
            return;
        }

        saveServerEditBtn.disabled = true;
        setServerManagerStatus(`Saving “${updatedItem.title}” to the server…`, 'loading');
        try {
            let result;
            if (isGitHubPages()) {
                if (!window.CommunitySubmissions?.updateServerLibraryItems) throw new Error('Server editing module is unavailable. Refresh and try again.');
                result = await window.CommunitySubmissions.updateServerLibraryItems([updatedItem], pin);
            } else {
                result = await uploadItemsToServerLibrary([updatedItem]);
            }
            if (!result?.success) throw new Error(result?.message || 'Server update failed.');
            const savedItem = result.items?.[0] || updatedItem;
            const savedId = getServerItemId(savedItem);
            serverItems = serverItems.map(item => getServerItemId(item) === savedId ? savedItem : item);
            await updateLocalCopyFromServer(savedItem);
            closeServerEditor();
            renderServerLibraryManager();
            setServerManagerStatus(`“${savedItem.title}” was updated on the server.`, 'success');
            showToast('Server infographic updated.', 'success');
        } catch (error) {
            console.error('Server infographic edit failed:', error);
            setServerManagerStatus(`Could not update the server infographic: ${error.message}`, 'error');
        } finally {
            saveServerEditBtn.disabled = false;
        }
    });
    serverDeleteBtn?.addEventListener('click', async () => {
        const ids = [...serverSelectedIds];
        if (!ids.length) return;
        const selected = serverItems.filter(item => serverSelectedIds.has(getServerItemId(item)));
        const sample = selected.slice(0, 3).map(item => `• ${item.title || 'Untitled Infographic'}`).join('\n');
        const more = selected.length > 3 ? `\n…and ${selected.length - 3} more` : '';
        if (!confirm(`Permanently delete ${selected.length} selected infographic${selected.length === 1 ? '' : 's'} from the server?\n\n${sample}${more}\n\nThis cannot be undone.`)) return;
        serverDeleteBtn.disabled = true;
        setServerManagerStatus(`Deleting ${selected.length} infographic${selected.length === 1 ? '' : 's'} from the server…`, 'loading');
        try {
            const result = await deleteServerItems(ids);
            if (result === null) return;
            if (!result?.success) throw new Error(result?.message || 'Server deletion failed.');
            const idSet = new Set(ids.map(String));
            serverItems = serverItems.filter(item => !idSet.has(getServerItemId(item)));
            const localLibrary = getLibraryCache().filter(item => !idSet.has(getServerItemId(item)));
            await saveLibraryToIDB(localLibrary);
            serverSelectedIds.clear();
            closeServerEditor();
            renderServerLibraryManager();
            renderLibraryList();
            setServerManagerStatus(`${result.count ?? selected.length} infographic${(result.count ?? selected.length) === 1 ? '' : 's'} deleted from the server.`, 'success');
            showToast('Selected server infographics deleted.', 'success');
        } catch (error) {
            console.error('Server infographic deletion failed:', error);
            setServerManagerStatus(`Could not delete from the server: ${error.message}`, 'error');
        } finally {
            updateServerManagerActions();
        }
    });

    // Content-type filter definitions
    // Each filter scans section titles and content for matching keywords
    const CONTENT_TYPE_FILTERS = [
        { id: 'all', name: 'All Content', icon: 'apps' },
        {
            id: 'tables', name: 'Tables', icon: 'table_chart',
            keywords: ['table', 'comparison', 'versus', 'vs', 'differential', 'grading', 'staging', 'classification', 'scoring'],
            sectionTypes: ['table']
        },
        {
            id: 'differential', name: 'Differential Diagnosis', icon: 'account_tree',
            keywords: ['differential', 'diagnosis', 'ddx', 'vs', 'versus', 'distinguish', 'differentiate']
        },
        {
            id: 'red_flags', name: 'Red Flags & Emergencies', icon: 'emergency',
            keywords: ['red flag', 'emergency', 'urgent', 'immediate referral', 'same day', 'do not miss', 'warning sign', 'sight-threatening'],
            sectionTypes: ['red_flag']
        },
        {
            id: 'causes', name: 'Causes', icon: 'help_outline',
            keywords: ['cause', 'aetiology', 'etiology', 'pathogenesis', 'pathophysiology', 'mechanism', 'risk factor', 'predisposing', 'associated with', 'due to']
        },
        {
            id: 'clinical', name: 'Clinical Presentations', icon: 'medical_information',
            keywords: ['clinical', 'presentation', 'symptom', 'sign', 'feature', 'manifestation', 'finding', 'examination', 'history', 'complaint', 'onset']
        },
        {
            id: 'complications', name: 'Complications', icon: 'warning',
            keywords: ['complication', 'adverse', 'side effect', 'sequelae', 'prognosis', 'outcome', 'morbidity', 'risk', 'deterioration', 'progression']
        },
        {
            id: 'workup', name: 'Workup', icon: 'assignment',
            keywords: ['workup', 'work-up', 'work up', 'assessment', 'evaluation', 'approach', 'algorithm', 'protocol', 'guideline', 'screening', 'triage']
        },
        {
            id: 'investigations', name: 'Investigations', icon: 'biotech',
            keywords: ['investigation', 'imaging', 'test', 'laboratory', 'lab', 'diagnostic', 'scan', 'oct', 'angiography', 'ultrasound', 'biopsy', 'blood test', 'xray', 'mri', 'ct']
        },
        {
            id: 'treatment', name: 'Treatment', icon: 'medication',
            keywords: ['treatment', 'management', 'therapy', 'drug', 'medication', 'surgical', 'operation', 'procedure', 'intervention', 'dose', 'dosage', 'regimen', 'protocol', 'conservative', 'medical', 'pharmacological', 'anti-vegf', 'laser', 'injection']
        },
    ];

    // Toggle Export Button
    function updateExportButtonVisibility() {
        if (exportBtn) {
            exportBtn.style.display = (selectionMode && selectedItems.size > 0) ? 'block' : 'none';
        }
    }

    // EXPORT TO SERVER (or Community Pool for remote users)
    if (exportBtn) {
        exportBtn.addEventListener('click', async () => {
            // Check removed to allow attempt
            if (selectedItems.size === 0) return;

            const library = getLibraryCache();
            const itemsToExport = library.filter(item => selectedItems.has(item.id));

            // On the hosted app, let users choose the established server library
            // or Community Hub instead of always forcing the community pipeline.
            if (isGitHubPages()) {
                const itemWord = itemsToExport.length === 1 ? 'infographic' : 'infographics';
                const destination = prompt(
                    `Upload ${itemsToExport.length} ${itemWord} to:\n\nserver — established server library\ncommunity — Community Hub`,
                    'server'
                );
                if (!destination) return;
                const selectedDestination = destination.trim().toLowerCase();

                if (selectedDestination === 'server') {
                    if (!confirm(`Upload ${itemsToExport.length} ${itemWord} directly to the established server library? They will not be sent through the Community Hub.`)) return;
                    const originalIcon = exportBtn.innerHTML;
                    exportBtn.disabled = true;
                    exportBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span>';
                    const progress = showUploadProgress('Server Library', itemsToExport.length);
                    try {
                        const result = await uploadItemsToServerLibrary(itemsToExport);
                        if (!result.success) throw new Error(result.message || 'Server upload failed.');
                        await progress.succeed(`${result.count} ${itemWord} uploaded to the server library.`);
                        alert(`✅ ${result.count} ${itemWord} uploaded to the server library.`);
                        selectionMode = false;
                        selectedItems.clear();
                        renderLibraryList();
                    } catch (err) {
                        console.error('Server library upload error:', err);
                        await progress.fail(err.message);
                        alert(`Server upload failed: ${err.message}`);
                    } finally {
                        progress.close();
                        exportBtn.disabled = false;
                        exportBtn.innerHTML = originalIcon;
                    }
                    return;
                }

                if (selectedDestination !== 'community') {
                    alert('Enter “server” or “community” to choose an upload destination.');
                    return;
                }
                if (!confirm(`Publish ${itemsToExport.length} ${itemWord} to the Community Hub and make them available to everyone?`)) return;

                const originalIcon = exportBtn.innerHTML;
                exportBtn.innerHTML = '<span class="material-symbols-rounded">sync</span>';

                try {
                    // Prompt for username
                    const savedUsername = localStorage.getItem('community_username') || '';
                    const userName = prompt('Enter your name for the submissions:', savedUsername);

                    if (!userName || !userName.trim()) {
                        alert('A name is required for community submissions.');
                        exportBtn.innerHTML = originalIcon;
                        return;
                    }

                    localStorage.setItem('community_username', userName.trim());

                    // PROGRESS BAR OVERLAY
                    const progressOverlay = document.createElement('div');
                    progressOverlay.className = 'progress-overlay';
                    progressOverlay.style.cssText = 'position: fixed; inset: 0; background: rgba(0,0,0,0.85); display: flex; align-items: center; justify-content: center; z-index: 10000; flex-direction: column; color: white; backdrop-filter: blur(5px);';
                    progressOverlay.innerHTML = `
                        <div style="width: 320px; padding: 25px; background: #2c3e50; border-radius: 16px; text-align: center; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                            <div class="spinner" style="margin: 0 auto 15px; width: 40px; height: 40px; border: 4px solid rgba(255,255,255,0.1); border-top-color: #2ecc71; border-radius: 50%; animation: spin 1s linear infinite;"></div>
                            <h3 style="margin: 0 0 10px 0; font-size: 1.2rem;">Publishing to Community...</h3>
                            <p style="margin: 0 0 15px 0; font-size: 0.9rem; opacity: 0.8;">Uploading ${itemsToExport.length} infographic${itemsToExport.length === 1 ? '' : 's'}</p>
                            <div style="width: 100%; height: 8px; background: rgba(255,255,255,0.1); border-radius: 4px; overflow: hidden;">
                                <div class="progress-bar-fill" style="width: 5%; height: 100%; background: #2ecc71; transition: width 0.3s ease; border-radius: 4px;"></div>
                            </div>
                        </div>
                        <style>@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }</style>
                    `;
                    document.body.appendChild(progressOverlay);

                    // Simulate progress for user feedback (since it's an atomic batch upload)
                    let progress = 5;
                    const fill = progressOverlay.querySelector('.progress-bar-fill');
                    const progressInterval = setInterval(() => {
                        if (progress < 90) {
                            progress += Math.random() * 5; // Increment
                            if (progress > 90) progress = 90;
                            fill.style.width = `${progress}%`;
                        }
                    }, 100);

                    try {
                        // Submit multiple items at once
                        if (typeof CommunitySubmissions === 'undefined') {
                            throw new Error('Community module not loaded');
                        }
                        const result = await CommunitySubmissions.submitMultiple(itemsToExport, userName.trim());

                        clearInterval(progressInterval);
                        fill.style.width = '100%';

                        if (result.success) {
                            fill.style.background = '#22c55e';
                            progressOverlay.querySelector('h3').textContent = result.queued ? 'Upload queued' : 'Upload successful';
                            progressOverlay.querySelector('p').textContent = result.queued
                                ? 'Your upload will publish automatically when GitHub is available.'
                                : `${result.count} infographic${result.count === 1 ? '' : 's'} published to the Community Hub.`;
                            await new Promise(r => setTimeout(r, 800));
                            const msg = result.queued
                                ? `⏳ ${result.count} infographic${result.count === 1 ? '' : 's'} safely queued for upload.`
                                : `✅ ${result.count} infographic${result.count === 1 ? '' : 's'} published successfully!`;
                            alert(msg + (result.queued ? '\n\nThey will publish automatically when GitHub is available.' : '\n\nThey are now live in the Community Hub.'));
                            selectionMode = false;
                            selectedItems.clear();
                            renderLibraryList();
                        } else {
                            alert(`Submission failed: ${result.message}`);
                        }
                    } catch (err) {
                        console.error('Community submission error:', err);
                        clearInterval(progressInterval);
                        fill.style.width = '100%';
                        fill.style.background = '#ef4444';
                        progressOverlay.querySelector('h3').textContent = 'Upload failed';
                        progressOverlay.querySelector('p').textContent = err.message || 'Please try again.';
                        await new Promise(r => setTimeout(r, 800));
                        alert('Error submitting to the Community Hub: ' + err.message);
                    } finally {
                        if (document.body.contains(progressOverlay)) {
                            document.body.removeChild(progressOverlay);
                        }
                        exportBtn.innerHTML = originalIcon;
                    }
                    return;
                } catch (e) {
                    console.error('Submission wrapper error:', e);
                }
            }

            // LOCAL SERVER: Original behavior
            if (!confirm(`Export ${selectedItems.size} selected items to the server knowledge base?`)) return;

            const originalIcon = exportBtn.innerHTML;
            exportBtn.innerHTML = '<span class="material-symbols-rounded">sync</span>';
            exportBtn.disabled = true;
            const progress = showUploadProgress('Server Library', itemsToExport.length);

            try {
                const result = await uploadItemsToServerLibrary(itemsToExport);
                await progress.succeed(`${result.count} infographic${result.count === 1 ? '' : 's'} saved to the server library.`);
                alert('Export successful!');
                selectionMode = false;
                selectedItems.clear();
                renderLibraryList();
            } catch (err) {
                console.error('Export error:', err);
                await progress.fail(err.message);
                alert(`Server upload failed: ${err.message}`);
            } finally {
                progress.close();
                exportBtn.disabled = false;
                exportBtn.innerHTML = originalIcon;
            }
        });
    }

    // REFACTORED: Unified Sync Function
    async function syncFromServer(silent = false) {
        if (window.location.protocol === 'file:') {
            console.log("Running in file:// mode. Attempting to connect to localhost server...");
        }

        const originalIcon = importBtn ? importBtn.innerHTML : '';
        if (importBtn) importBtn.innerHTML = '<span class="material-symbols-rounded">sync</span>';

        try {
            let serverItems = [];
            let communityApproved = [];

            // GitHub Pages: Use static JSON file instead of API
            if (isGitHubPages()) {
                console.log("Running on GitHub Pages. Fetching from static library index...");
                serverItems = await fetchLibraryFromStatic();
                if (serverItems.length === 0 && !silent) {
                    console.log("No items found in static library index.");
                }

                // Also fetch approved community submissions (the cloud pool)
                try {
                    if (typeof CommunitySubmissions !== 'undefined' && CommunitySubmissions.isConfigured()) {
                        console.log("Fetching approved community submissions...");
                        const communityData = await CommunitySubmissions.getAll();
                        communityApproved = communityData.approved || [];
                        if (communityApproved.length > 0) {
                            console.log(`Found ${communityApproved.length} approved community infographics.`);
                        }

                        // SYNC DELETION LOGIC (Remote Users)
                        if (CommunitySubmissions.getDeletedItems) {
                            const deletedItems = await CommunitySubmissions.getDeletedItems();
                            if (deletedItems && deletedItems.length > 0) {
                                let localLibrary = getLibraryCache();
                                const normalizeTitle = (t) => (t || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
                                const originalLength = localLibrary.length;

                                localLibrary = localLibrary.filter(item => {
                                    const normTitle = normalizeTitle(item.title);
                                    if (deletedItems.includes(normTitle)) {
                                        console.log(`[Sync] Removing deleted item: ${item.title}`);
                                        return false;
                                    }
                                    return true;
                                });

                                if (localLibrary.length < originalLength) {
                                    saveLibraryToIDB(localLibrary);
                                    if (!silent) alert('Some items were deleted by the admin and have been removed from your library.');
                                }
                            }
                        }
                    }
                } catch (communityErr) {
                    console.log("Could not fetch community submissions:", communityErr.message);
                }
            } else {
                // Local/Server mode: Use API
                const response = await safeFetch('api/library/list');
                if (response.ok) {
                    serverItems = await response.json();
                } else {
                    throw new Error('API response not ok');
                }
            }

            // Merge community approved items into serverItems for unified processing
            // Convert community format to library format
            if (communityApproved.length > 0) {
                console.log(`[Sync] processing ${communityApproved.length} community items`);
                communityApproved.forEach(submission => {
                    if (submission.data) {
                        // PRIORITY: Use submission.chapterId (set by original user), fallback to nested data
                        // This ensures categorization syncs to all users
                        const syncedChapterId = submission.chapterId || submission.data.chapterId || 'uncategorized';

                        const libraryItem = {
                            id: submission.id || Date.now(),
                            title: submission.title || submission.data.title || 'Community Infographic',
                            summary: submission.summary || submission.data.summary || '',
                            date: submission.approvedAt || submission.submittedAt || new Date().toISOString(),
                            data: submission.data,
                            chapterId: syncedChapterId, // Use synced category from original user
                            communitySource: true, // Mark as from community
                            author: submission.userName,
                            citation: submission.userName ? `Author: ${submission.userName}` : 'Community Contributor',
                            serverId: submission.id
                        };

                        // Only auto-categorize if still uncategorized after checking both sources
                        if (libraryItem.chapterId === 'uncategorized') {
                            libraryItem.chapterId = autoDetectChapter(libraryItem.title);
                        }

                        serverItems.push(libraryItem);
                    }
                });
            }

            if (serverItems.length > 0 || isGitHubPages()) {
                let localLibrary = getLibraryCache();
                let addedCount = 0;
                let updatedCount = 0;
                let skippedDuplicates = 0;
                let deletedCount = 0;
                const skippedTitles = [];
                const deletedTitles = [];

                // ADMIN DELETION SYNC: Check for items deleted by admin
                // Remote users will have these items removed from their library
                try {
                    if (typeof CommunitySubmissions !== 'undefined' && CommunitySubmissions.getDeletedItems) {
                        const deletedItems = await CommunitySubmissions.getDeletedItems();
                        if (deletedItems && deletedItems.length > 0) {
                            const normalizeTitle = (t) => (t || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
                            const originalLength = localLibrary.length;

                            localLibrary = localLibrary.filter(item => {
                                const normTitle = normalizeTitle(item.title);
                                if (deletedItems.includes(normTitle)) {
                                    deletedTitles.push(item.title?.substring(0, 30) || 'Unknown');
                                    return false; // Remove this item
                                }
                                return true; // Keep this item
                            });

                            deletedCount = originalLength - localLibrary.length;
                            if (deletedCount > 0) {
                                console.log(`[Sync] Removed ${deletedCount} item(s) deleted by admin.`);
                                saveLibraryToIDB(localLibrary);
                            }
                        }
                    }
                } catch (err) {
                    console.log('Could not check for admin deletions:', err.message);
                }

                // Create a map of local items for faster lookup (by ID)
                const localMap = new Map();
                localLibrary.forEach(item => {
                    // Use ID if available, otherwise fallback to title+date as key (legacy support)
                    const key = item.id || (item.title + item.date);
                    localMap.set(String(key), item);
                });

                // DUPLICATE PREVENTION: Build a normalized title index for ALL local items
                // This prevents importing ANY item with a duplicate title
                const normalizeTitle = (t) => (t || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
                const localTitleIndex = new Set();
                localLibrary.forEach(item => {
                    const normTitle = normalizeTitle(item.title);
                    if (normTitle.length > 0) {
                        localTitleIndex.add(normTitle);
                    }
                });

                // Get user's sync preference: 'local' (default) or 'server'
                const syncPreference = typeof getSyncPreference === 'function' ? getSyncPreference() : 'local';
                console.log(`[Sync] Using preference: ${syncPreference === 'local' ? 'Local First' : 'Server First'}`);

                // Track what changed for detailed logging
                const updateDetails = [];

                // Helper function to normalize strings for comparison
                // Aggressive normalization to prevent false positives
                const normalizeStr = (str) => {
                    if (!str) return '';
                    return String(str)
                        .trim()
                        .normalize('NFC')
                        .replace(/\s+/g, ' ')  // Collapse multiple spaces
                        .replace(/[\u200B-\u200D\uFEFF]/g, ''); // Remove zero-width chars
                };

                serverItems.forEach(serverItem => {
                    const serverKey = String(serverItem.id || (serverItem.title + serverItem.date));

                    if (localMap.has(serverKey)) {
                        // Item exists locally. Check if we need to update.
                        // We assume Server is the "Truth" for synchronization when fetching.
                        const localItem = localMap.get(serverKey);

                        // Check for REAL differences that matter
                        const changes = [];

                        // CHAPTER SYNC: accepted suggestions and manual choices are
                        // local decisions. They must survive subsequent imports,
                        // even when a remote copy still carries an old category.
                        const localChapter = normalizeStr(localItem.chapterId) || 'uncategorized';
                        let serverChapter = normalizeStr(serverItem.chapterId) || 'uncategorized';
                        const localCategoryLocked = localItem.categoryLocked === true
                            || localItem.categorySource === 'manual'
                            || localItem.categorySource === 'suggested';

                        if (localCategoryLocked) {
                            serverChapter = localChapter;
                            setInfographicCategory(serverItem, localChapter, localItem.categorySource || 'manual');
                        // If server is uncategorized but local ALREADY has a category, preserve the local one
                        } else if (serverChapter === 'uncategorized' && localChapter !== 'uncategorized') {
                            serverChapter = localChapter;
                            serverItem.chapterId = localItem.chapterId;
                        } else if (serverChapter === 'uncategorized' && localChapter === 'uncategorized') {
                            // Both are uncategorized, try auto-detecting from title
                            const autoChapter = autoDetectChapter(serverItem.title || localItem.title);
                            if (autoChapter !== 'uncategorized') {
                                serverChapter = autoChapter;
                                serverItem.chapterId = autoChapter;
                            }
                        }

                        if (localChapter !== serverChapter) {
                            const chapters = getChapters();
                            const oldChapterName = chapters.find(c => c.id === localChapter)?.name || localChapter;
                            const newChapterName = chapters.find(c => c.id === serverChapter)?.name || serverChapter;
                            changes.push(`chapter: ${oldChapterName} → ${newChapterName}`);
                            localItem.chapterId = serverItem.chapterId;
                            if (serverItem.categorySource) {
                                localItem.categorySource = serverItem.categorySource;
                                localItem.categoryLocked = serverItem.categoryLocked === true;
                            }
                            // Mark as recently updated for visual feedback
                            localItem._chapterUpdated = Date.now();
                        }

                        // SYNC PREFERENCE HANDLING:
                        // 'local' (default): Keep local data, only sync metadata
                        // 'server': Overwrite local with server data
                        if (syncPreference === 'server') {
                            // SERVER FIRST: Always accept server's version
                            if (localItem.title !== serverItem.title) {
                                changes.push(`title updated`);
                                localItem.title = serverItem.title;
                            }
                            if (localItem.summary !== serverItem.summary) {
                                localItem.summary = serverItem.summary;
                            }
                            // Overwrite local data with server data
                            localItem.data = serverItem.data;
                            localItem._serverSynced = true;
                        } else {
                            // LOCAL FIRST: Only update if first sync or if local has no data
                            if (!localItem._serverSynced) {
                                // First time syncing this item - accept server values
                                if (localItem.title !== serverItem.title) {
                                    localItem.title = serverItem.title;
                                }
                                if (localItem.summary !== serverItem.summary) {
                                    localItem.summary = serverItem.summary;
                                }
                                localItem.data = serverItem.data;
                                localItem._serverSynced = true;
                            }
                            // If already synced, keep local version (Local First behavior)
                        }

                        // Keep the nested data and item metadata coherent after a
                        // server-data replacement, especially for locked choices.
                        if (localCategoryLocked) {
                            setInfographicCategory(localItem, localChapter, localItem.categorySource || 'manual');
                        } else if (localItem.data && localItem.chapterId) {
                            localItem.data.chapterId = localItem.chapterId;
                        }

                        // Preserve local seqId if it exists, otherwise use server's or generate new
                        if (!localItem.seqId && serverItem.seqId) localItem.seqId = serverItem.seqId;

                        if (changes.length > 0) {
                            updatedCount++;
                            updateDetails.push({ title: serverItem.title?.substring(0, 30), changes });
                        }
                    } else {
                        // New Item from Server - CHECK FOR DUPLICATES FIRST
                        // Use pre-built title index for fast duplicate detection
                        const serverTitleNorm = normalizeTitle(serverItem.title);

                        // Check if this title already exists in local library
                        const isDuplicate = serverTitleNorm.length > 0 && localTitleIndex.has(serverTitleNorm);

                        if (isDuplicate) {
                            // Skip this item - it's a duplicate
                            skippedDuplicates++;
                            skippedTitles.push(serverItem.title?.substring(0, 30) || 'Untitled');
                        } else {
                            // Not a duplicate - safe to add
                            // CRITICAL: Strip the server's seqId so we assign a new LOCAL one
                            const newItem = { ...serverItem };
                            delete newItem.seqId;

                            // PRESERVE CHAPTER: Keep the original category as submitted
                            // Priority: communitySource chapterId > data.chapterId > auto-detect
                            if (!newItem.chapterId || newItem.chapterId === 'uncategorized') {
                                if (newItem.data && newItem.data.chapterId && newItem.data.chapterId !== 'uncategorized') {
                                    newItem.chapterId = newItem.data.chapterId;
                                } else {
                                    const autoChapter = autoDetectChapter(newItem.title);
                                    newItem.chapterId = autoChapter;
                                }
                            }
                            // Sync tag: ensure data.chapterId matches the item chapterId
                            if (newItem.data && newItem.chapterId !== 'uncategorized') {
                                newItem.data.chapterId = newItem.chapterId;
                            }

                            // Mark as newly imported for green hashtag display
                            newItem._newlyImported = Date.now();

                            localLibrary.push(newItem);
                            addedCount++;

                            // Add to title index to prevent duplicates within same sync batch
                            if (serverTitleNorm.length > 0) {
                                localTitleIndex.add(serverTitleNorm);
                            }
                        }
                    }
                });

                if (addedCount > 0 || updatedCount > 0 || assignSequentialIds(localLibrary)) {
                    // Sort by date desc
                    localLibrary.sort((a, b) => itemTime(b) - itemTime(a));
                    saveLibraryToIDB(localLibrary);
                    renderLibraryList();
                    // The Home badge is a day-wide count, not just this sync's
                    // transient import subset. Recompute from the full saved
                    // library so it survives later refreshes unchanged.
                    showTodayInfographicNotice(localLibrary);
                    if (!silent) {
                        const msg = [];
                        if (addedCount) msg.push(`${addedCount} new`);
                        if (updatedCount) msg.push(`${updatedCount} updated`);
                        if (deletedCount) msg.push(`${deletedCount} removed (admin deleted)`);
                        if (skippedDuplicates) msg.push(`${skippedDuplicates} skipped (duplicates)`);

                        // Build detailed message showing what was updated
                        let detailMsg = `Sync Complete: ${msg.join(', ')}.`;

                        if (updateDetails.length > 0) {
                            detailMsg += '\n\nUpdated items:';
                            updateDetails.slice(0, 10).forEach(item => {
                                detailMsg += `\n• ${item.title}... (${item.changes.join(', ')})`;
                            });
                            if (updateDetails.length > 10) {
                                detailMsg += `\n...and ${updateDetails.length - 10} more`;
                            }
                        }

                        if (deletedTitles.length > 0) {
                            detailMsg += '\n\nRemoved by admin:';
                            deletedTitles.slice(0, 5).forEach(title => {
                                detailMsg += `\n• ${title}...`;
                            });
                            if (deletedTitles.length > 5) {
                                detailMsg += `\n...and ${deletedTitles.length - 5} more`;
                            }
                        }

                        if (skippedTitles.length > 0) {
                            detailMsg += '\n\nSkipped duplicates:';
                            skippedTitles.slice(0, 5).forEach(title => {
                                detailMsg += `\n• ${title}...`;
                            });
                            if (skippedTitles.length > 5) {
                                detailMsg += `\n...and ${skippedTitles.length - 5} more`;
                            }
                        }

                        alert(detailMsg);
                    }

                    // Detailed logging for debugging
                    console.log(`Auto-Sync: Imported ${addedCount}, Updated ${updatedCount}, Skipped ${skippedDuplicates} duplicates.`);
                    if (updateDetails.length > 0) {
                        console.log('Updated items:');
                        updateDetails.forEach(item => {
                            console.log(`  • "${item.title}..." - ${item.changes.join(', ')}`);
                        });
                    }
                    if (skippedTitles.length > 0) {
                        console.log('Skipped duplicates:');
                        skippedTitles.forEach(title => {
                            console.log(`  • "${title}..." (already in library)`);
                        });
                    }
                } else if (skippedDuplicates > 0) {
                    // Only duplicates were found, nothing new to add
                    if (!silent) {
                        let msg = `Sync Complete: ${skippedDuplicates} item(s) skipped (already in library).`;
                        if (skippedTitles.length > 0) {
                            msg += '\n\nSkipped duplicates:';
                            skippedTitles.slice(0, 5).forEach(title => {
                                msg += `\n• ${title}...`;
                            });
                            if (skippedTitles.length > 5) {
                                msg += `\n...and ${skippedTitles.length - 5} more`;
                            }
                        }
                        alert(msg);
                    }
                    console.log(`Auto-Sync: Skipped ${skippedDuplicates} duplicates (already in library).`);
                } else {
                    if (!silent) alert('Library is up to date.');
                    console.log("Auto-Sync: Library is up to date (no changes needed).");
                }

                // BIDIRECTIONAL SYNC: Upload local-only items to server
                // Also upload items that are newer locally? 
                // For now, let's just upload items that don't exist on server.
                // Re-read server items to be sure (or just use the list we got)
                const serverIdMap = new Set(serverItems.map(i => String(i.id || (i.title + i.date))));

                const localOnlyItems = localLibrary.filter(localItem =>
                    !serverIdMap.has(String(localItem.id || (localItem.title + localItem.date)))
                );

                // Also identify items that exist but might be newer locally? 
                // That requires "Last Modified" timestamp which we don't have reliably yet.
                // So we only push NEW items. Updates MUST be triggered manually by "Save" or "Rename" pushing.

                // BIDIRECTIONAL SYNC: Only for non-GitHub Pages (requires backend)
                if (!isGitHubPages() && localOnlyItems.length > 0) {
                    try {
                        await safeFetch('api/library/upload', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(localOnlyItems)
                        });
                        console.log(`Bidirectional Sync: Uploaded ${localOnlyItems.length} local-only items to server.`);
                    } catch (uploadErr) {
                        console.log('Bidirectional Sync: Could not upload local items:', uploadErr.message);
                    }
                }
            }
        } catch (err) {
            if (!silent) {
                console.error('Import error:', err);
                if (!isGitHubPages()) {
                    alert('Error connecting to server.');
                }
            } else {
                console.log("Auto-Sync: Could not connect to server (backend likely offline or running on static hosting).");
            }
        } finally {
            if (importBtn) importBtn.innerHTML = originalIcon;
        }
    }

    // Sync Button Logic
    const syncBtn = document.getElementById('sync-btn');

    // SILENT DUPLICATE CLEANUP ON STARTUP
    // This removes any existing duplicates from localStorage without showing alerts
    (function silentDuplicateCleanup() {
        try {
            const library = getLibraryCache();
            if (library.length === 0) return;

            const normalizeTitle = (t) => (t || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
            const seenTitles = new Map(); // normalized title -> index of first occurrence
            const indicesToRemove = new Set();

            // Find duplicates (keep the OLDER one based on date)
            library.forEach((item, index) => {
                const normTitle = normalizeTitle(item.title);
                if (normTitle.length === 0) return;

                if (seenTitles.has(normTitle)) {
                    // Duplicate found - compare dates to keep the older one
                    const existingIndex = seenTitles.get(normTitle);
                    const existingDate = new Date(library[existingIndex].date);
                    const currentDate = new Date(item.date);

                    if (currentDate < existingDate) {
                        // Current is older, we are keeping 'item' (index) and removing library[existingIndex]
                        // Transfer category if keeping uncategorized but removing categorized
                        if ((!library[index].chapterId || library[index].chapterId === 'uncategorized') &&
                            (library[existingIndex].chapterId && library[existingIndex].chapterId !== 'uncategorized')) {
                            library[index].chapterId = library[existingIndex].chapterId;
                        }
                        indicesToRemove.add(existingIndex);
                        seenTitles.set(normTitle, index);
                    } else {
                        // Existing is older, we are keeping library[existingIndex] and removing 'item' (index)
                        // Transfer category if keeping uncategorized but removing categorized
                        if ((!library[existingIndex].chapterId || library[existingIndex].chapterId === 'uncategorized') &&
                            (item.chapterId && item.chapterId !== 'uncategorized')) {
                            library[existingIndex].chapterId = item.chapterId;
                        }
                        indicesToRemove.add(index);
                    }
                } else {
                    seenTitles.set(normTitle, index);
                }
            });

            if (indicesToRemove.size > 0) {
                // Remove duplicates
                const cleanedLibrary = library.filter((_, index) => !indicesToRemove.has(index));

                // Reassign sequential IDs
                reassignSequentialIds(cleanedLibrary);

                saveLibraryToIDB(cleanedLibrary);
                console.log(`[Startup] Silently removed ${indicesToRemove.size} duplicate(s) from library.`);
            }
        } catch (err) {
            console.error('[Startup] Duplicate cleanup error:', err);
        }
    })();

    // AUTO-SYNC ON STARTUP
    setTimeout(() => {
        syncFromServer(true); // Run silently
    }, 1000); // Small delay to ensure UI is ready

    // Sync Button Click Listener
    if (syncBtn) {
        syncBtn.addEventListener('click', () => {
            syncBtn.classList.add('rotating');
            syncFromServer(false).finally(() => {
                syncBtn.classList.remove('rotating');
            });
        });
    }

    // IMPORT BUTTON HANDLER
    if (importBtn) {
        importBtn.addEventListener('click', async () => {
            if (!confirm('Import saved infographics from the server? This will add any missing items.')) return;
            await syncFromServer(false);
        });
    }

    // FIND DUPLICATES
    const findDuplicatesBtn = document.getElementById('find-duplicates-btn');
    if (findDuplicatesBtn) {
        findDuplicatesBtn.addEventListener('click', () => {
            const library = getLibraryCache();

            if (library.length === 0) {
                alert('Library is empty. No duplicates to find.');
                return;
            }

            // Normalize title for comparison
            const normalizeTitle = (title) => {
                if (!title) return '';
                return String(title).trim().toLowerCase().normalize('NFC');
            };

            // Find duplicates by title
            const titleMap = new Map();
            const duplicates = [];

            library.forEach((item, index) => {
                const normalizedTitle = normalizeTitle(item.title);

                if (titleMap.has(normalizedTitle)) {
                    // Found a duplicate
                    const originalIndex = titleMap.get(normalizedTitle);
                    duplicates.push({
                        title: item.title,
                        duplicateId: item.id,
                        duplicateIndex: index,
                        originalId: library[originalIndex].id,
                        originalIndex: originalIndex,
                        duplicateDate: item.date,
                        originalDate: library[originalIndex].date
                    });
                } else {
                    titleMap.set(normalizedTitle, index);
                }
            });

            if (duplicates.length === 0) {
                alert('✅ No duplicates found! Your library is clean.');
                return;
            }

            // Build message showing duplicates
            let msg = `Found ${duplicates.length} duplicate(s):\n\n`;
            duplicates.forEach((dup, i) => {
                const dupDate = new Date(dup.duplicateDate).toLocaleDateString();
                const origDate = new Date(dup.originalDate).toLocaleDateString();
                msg += `${i + 1}. "${dup.title}"\n   - Original: ${origDate}\n   - Duplicate: ${dupDate}\n\n`;
            });
            msg += `\nDelete all ${duplicates.length} duplicate(s)? (Keeps the older/original version)`;

            if (confirm(msg)) {


                // Get IDs to delete (the newer duplicates)
                const idsToDelete = new Set(duplicates.map(d => d.duplicateId));

                // Transfer categories before deleting
                duplicates.forEach(dup => {
                    const originalItem = library[dup.originalIndex];
                    const duplicateItem = library[dup.duplicateIndex];

                    // If original is uncategorized but duplicate is categorized, transfer the category
                    if ((!originalItem.chapterId || originalItem.chapterId === 'uncategorized') &&
                        (duplicateItem.chapterId && duplicateItem.chapterId !== 'uncategorized')) {
                        originalItem.chapterId = duplicateItem.chapterId;
                    }
                });

                // Filter out duplicates
                const cleanedLibrary = library.filter(item => !idsToDelete.has(item.id));

                // Reassign sequential IDs
                reassignSequentialIds(cleanedLibrary);

                saveLibraryToIDB(cleanedLibrary);

                alert(`✅ Deleted ${duplicates.length} duplicate(s). Library now has ${cleanedLibrary.length} items.`);

                // Refresh the library view
                renderLibraryList();

                // Sync to server
                syncLibraryToServer();
            }
        });
    }

    // MERGE SIMILAR TOPICS
    const mergeSimilarBtn = document.getElementById('merge-similar-btn');
    if (mergeSimilarBtn) {
        mergeSimilarBtn.addEventListener('click', async () => {
            const library = getLibraryCache();

            if (library.length < 2) {
                alert('Library needs at least 2 items to find similar topics.');
                return;
            }

            // Simple stop words for keyword extraction
            const stopWords = new Set(['the', 'and', 'or', 'of', 'to', 'in', 'a', 'an', 'is', 'for', 'on', 'with', 'as', 'by', 'at', 'from']);
            const getKeywords = (text) => {
                if (!text) return new Set();
                const words = String(text).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/);
                return new Set(words.filter(w => w.length > 2 && !stopWords.has(w)));
            };

            const computeJaccard = (setA, setB) => {
                const intersection = new Set([...setA].filter(x => setB.has(x)));
                const union = new Set([...setA, ...setB]);
                return union.size === 0 ? 0 : intersection.size / union.size;
            };

            // Pre-calculate keywords for all items
            const itemKeywords = library.map(item => ({
                id: item.id,
                keywords: getKeywords((item.title || '') + ' ' + (item.summary || ''))
            }));

            // Find clusters of similar infographics
            const processedIndices = new Set();
            const clusters = [];
            const SIMILARITY_THRESHOLD = 0.35; // Fine-tune as needed (0 to 1)

            for (let i = 0; i < library.length; i++) {
                if (processedIndices.has(i)) continue;

                const currentCluster = [i];
                for (let j = i + 1; j < library.length; j++) {
                    if (processedIndices.has(j)) continue;

                    const sim = computeJaccard(itemKeywords[i].keywords, itemKeywords[j].keywords);
                    if (sim >= SIMILARITY_THRESHOLD) {
                        currentCluster.push(j);
                        processedIndices.add(j);
                    }
                }
                
                if (currentCluster.length > 1) {
                    clusters.push(currentCluster);
                }
                // Mark initial item as processed whether it formed a cluster or not
                processedIndices.add(i);
                // Also mark all items in cluster as processed just to be sure
                currentCluster.forEach(idx => processedIndices.add(idx));
            }

            if (clusters.length === 0) {
                alert('✅ No similar topics found! Your library is distinct.');
                return;
            }

            let msg = `Found ${clusters.length} group(s) of similar topics:\n\n`;
            clusters.forEach((cluster, idx) => {
                msg += `Group ${idx + 1}:\n`;
                cluster.forEach(itemIdx => {
                    msg += ` - ${library[itemIdx].title}\n`;
                });
                msg += '\n';
            });
            msg += 'Do you want to merge these groups into combined infographics?';

            if (confirm(msg)) {
                const deleteOriginals = confirm('Do you want to delete the original infographics after merging? Select OK to delete them, Cancel to keep them alongside the merged version.');

                let mergedCount = 0;
                let idsToDelete = new Set();
                const newItems = [];

                clusters.forEach(cluster => {
                    // Base item is the first one in the cluster
                    const baseItem = JSON.parse(JSON.stringify(library[cluster[0]]));
                    baseItem.id = Date.now() + Math.floor(Math.random() * 1000) + mergedCount; // Ensure unique new ID
                    baseItem.title = "Merged: " + baseItem.title;
                    baseItem.date = new Date().toISOString();
                    
                    if (!baseItem.data) baseItem.data = {};
                    if (!baseItem.data.sections) baseItem.data.sections = [];
                    
                    if (deleteOriginals) idsToDelete.add(library[cluster[0]].id);

                    // Tracking existing sections to avoid duplicates based on CONTENT only
                    const existingContents = new Set(
                        baseItem.data.sections.map(s => JSON.stringify(s.content))
                    );

                    // Append sections from the other similar items
                    for (let i = 1; i < cluster.length; i++) {
                        const otherItem = library[cluster[i]];
                        if (otherItem.data && otherItem.data.sections) {
                            // Filter out sections that already exist in the baseItem
                            const uniqueSections = otherItem.data.sections.filter(section => {
                                const secContentStr = JSON.stringify(section.content);
                                
                                // Only deduplicate based on actual content, not generic titles
                                if (existingContents.has(secContentStr)) {
                                    return false; // It's a duplicate, skip it
                                }
                                
                                existingContents.add(secContentStr);
                                return true;
                            });

                            if (uniqueSections.length > 0) {
                                // Add a separator only if there are unique sections to add
                                baseItem.data.sections.push({
                                    title: `--- Sub-topics from: ${otherItem.title} ---`,
                                    icon: "merge",
                                    type: "plain_text",
                                    layout: "full_width",
                                    color_theme: "blue",
                                    content: otherItem.summary || "Additional merged content."
                                });
                                baseItem.data.sections.push(...uniqueSections);
                            }
                        }
                        if (deleteOriginals) idsToDelete.add(otherItem.id);
                    }

                    newItems.push(baseItem);
                    mergedCount++;
                });

                let cleanedLibrary = library;
                if (deleteOriginals) {
                    cleanedLibrary = library.filter(item => !idsToDelete.has(item.id));
                }
                
                // Add the newly merged items back into the library
                cleanedLibrary = [...cleanedLibrary, ...newItems];

                reassignSequentialIds(cleanedLibrary);
                saveLibraryToIDB(cleanedLibrary);

                alert(`✅ Merged ${mergedCount} group(s). Library updated.`);
                renderLibraryList();
                syncLibraryToServer();

                // Delete originals from server as well if chosen
                if (deleteOriginals && idsToDelete.size > 0) {
                    try {
                        await fetch('/api/library/delete', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ ids: Array.from(idsToDelete) })
                        });
                    } catch (e) {
                        console.error('Failed to notify server of deleted originals', e);
                    }
                }
            }
        });
    }

    // AUTO-CHAPTERIZE
    const autoChapterBtn = document.getElementById('auto-chapter-btn');
    if (autoChapterBtn) {
        autoChapterBtn.addEventListener('click', () => {


            const library = getLibraryCache();

            if (library.length === 0) {
                alert('Library is empty. Nothing to chapterize.');
                return;
            }

            let changedCount = 0;
            const changes = [];

            const pendingAssignments = [];

            library.forEach(item => {
                // Only auto-chapterize if currently uncategorized
                if (item.chapterId === 'uncategorized' || !item.chapterId) {
                    const detectedChapter = autoDetectChapter(item.title);
                    if (detectedChapter !== 'uncategorized') {
                        // Defer the change until the user confirms (Cancel must leave the library untouched)
                        pendingAssignments.push([item, detectedChapter]);
                        changedCount++;

                        // Get chapter name for display
                        const chapterObj = DEFAULT_CHAPTERS.find(c => c.id === detectedChapter);
                        changes.push({
                            title: item.title.substring(0, 40),
                            chapter: chapterObj ? chapterObj.name : detectedChapter
                        });
                    }
                }
            });

            if (changedCount === 0) {
                alert('✅ All items are already categorized or no matches found.');
                return;
            }

            // Build summary message
            let msg = `Auto-chapterized ${changedCount} item(s):\n\n`;
            changes.slice(0, 15).forEach((c, i) => {
                msg += `${i + 1}. "${c.title}..." → ${c.chapter}\n`;
            });
            if (changes.length > 15) {
                msg += `\n...and ${changes.length - 15} more`;
            }
            msg += '\n\nApply these changes?';

            if (confirm(msg)) {
                pendingAssignments.forEach(([item, chapterId]) => setInfographicCategory(item, chapterId, 'auto'));
                saveLibraryToIDB(library);
                alert(`✅ ${changedCount} item(s) auto-chapterized!`);
                renderLibraryList();
                syncLibraryToServer();
            }
        });
    }

    // SAVE
    if (saveBtn) {
        saveBtn.addEventListener('click', async () => {
            if (!currentInfographicData) {
                alert("Only generated infographics can be saved.");
                return;
            }

            const library = getLibraryCache();

            // Auto-detect chapter from title
            const itemTitle = currentInfographicData.title || "Untitled Infographic";
            const autoChapter = autoDetectChapter(itemTitle);

            // Sync chapterId into the infographic data so the tag renders correctly
            if (autoChapter !== 'uncategorized') currentInfographicData.chapterId = autoChapter;

            const newItem = {
                id: Date.now(),
                seqId: 1, // Will be reassigned below
                title: itemTitle,
                summary: currentInfographicData.summary || "",
                date: new Date().toISOString(),
                data: currentInfographicData,
                chapterId: autoChapter, // Auto-assigned based on title keywords
                categorySource: 'auto',
                categoryLocked: false
            };
            setInfographicCategory(newItem, autoChapter, 'auto');

            library.unshift(newItem);

            // Reassign all sequential IDs (oldest = 1, newest = highest)
            reassignSequentialIds(library);

            saveLibraryToIDB(library);

            if (isGitHubPages()) {
                const wantsShare = confirm('Share this infographic to the Community Hub now? It will be published instantly for all visitors.');
                if (wantsShare) {
                    if (!window.CommunitySubmissions) {
                        alert('Community module not loaded. Please refresh the page and try again.');
                    } else {
                        const savedUsername = localStorage.getItem('community_username') || '';
                        const userName = prompt('Enter your name for the Community Hub (this will be public):', savedUsername);

                        if (!userName || !userName.trim()) {
                            alert('A name is required to publish to the Community Hub.');
                        } else {
                            localStorage.setItem('community_username', userName.trim());
                            try {
                                const result = await CommunitySubmissions.submit(newItem.data, userName.trim());
                                if (result.success) {
                                    alert(result.message || '✅ Published to the Community Hub!');

                                    // IMMEDIATE RECOGNITION: Update local item to reflect community status
                                    const library = getLibraryCache();
                                    // Find the item we just added (it's at the top, index 0)
                                    if (library.length > 0) {
                                        library[0].communitySource = true;
                                        library[0].author = userName.trim();
                                        library[0].citation = `Author: ${userName.trim()}`;
                                        library[0]._serverSynced = true; // Mark as synced since it's in the cloud
                                        saveLibraryToIDB(library);
                                        renderLibraryList(); // Refresh UI to show the "Author" tag
                                    }
                                } else {
                                    alert(`Publish failed: ${result.message || 'Unknown error.'}`);
                                }
                            } catch (err) {
                                console.error('Community publish error:', err);
                                alert('Error publishing to the Community Hub: ' + err.message);
                            }
                        }
                    }
                }
            } else {
                // Auto-upload to server so it saves to the library/ folder
                safeFetch('api/library/upload', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify([newItem])
                }).then(() => {
                    console.log('Saved to server library folder.');
                }).catch(err => {
                    console.log('Server sync skipped (server offline):', err.message);
                });
            }

            const originalIcon = saveBtn.innerHTML;
            saveBtn.innerHTML = '<span class="material-symbols-rounded">check</span>';
            setTimeout(() => {
                saveBtn.innerHTML = originalIcon;
                saveBtn.title = 'Save to Knowledge Base';
            }, 2000);

            // ── AUTO-ATTACH KANSKI IMAGES ──
            // If a Kanski PDF has been cached (from any prior session), run
            // topic-matching silently and permanently adhere the best clinical
            // photos to the freshly saved library item. No user interaction needed.
            // Fires in the background; does not block the UI.
            if (typeof window.autoAttachKanskiOnSave === 'function' && !newItem.kanskiMeta) {
                saveBtn.title = 'Checking Kanski library...';
                window.autoAttachKanskiOnSave(newItem, { maxImages: 8 })
                    .then(count => {
                        if (!count) return;
                        saveBtn.title = `Saved · ${count} Kanski image(s) attached`;
                        try {
                            const toast = document.createElement('div');
                            toast.innerHTML = `<span class="material-symbols-rounded" style="vertical-align:middle;margin-right:6px;">photo_library</span>${count} Kanski photo${count === 1 ? '' : 's'} auto-attached`;
                            toast.style.cssText = 'position:fixed;bottom:24px;right:24px;background:linear-gradient(135deg,#0891b2,#0e7490);color:white;padding:12px 18px;border-radius:10px;z-index:100000;font-size:0.9rem;box-shadow:0 8px 24px rgba(0,0,0,0.25);font-weight:500;display:flex;align-items:center;';
                            document.body.appendChild(toast);
                            setTimeout(() => {
                                toast.style.transition = 'opacity 0.4s, transform 0.4s';
                                toast.style.opacity = '0';
                                toast.style.transform = 'translateY(10px)';
                                setTimeout(() => toast.remove(), 450);
                            }, 3500);
                        } catch {}
                    })
                    .catch(err => console.warn('[Save] Kanski auto-attach error:', err));
            }
        });
    }

    // OPEN LIBRARY
    const openLibrary = () => {
        // Guest Access Fix: Auto-sync if library is empty
        const library = getLibraryCache();
        if (library.length === 0) {
            console.log("Library empty. Triggering auto-sync for guest access...");
            syncFromServer(true); // Silent sync
        }

        renderLibraryList();
        modal.classList.add('active');
        
        // Auto-scroll to last opened item
        setTimeout(() => {
            const highlightedItem = document.querySelector('.last-opened-highlight');
            if (highlightedItem) {
                highlightedItem.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }, 100);
    };

    if (libraryBtn) {
        libraryBtn.addEventListener('click', openLibrary);
    }

    if (libraryBtnEmpty) {
        libraryBtnEmpty.addEventListener('click', openLibrary);
    }

    // Sidebar library button (below text entry)
    const sidebarLibraryBtn = document.getElementById('sidebar-library-btn');
    if (sidebarLibraryBtn) {
        sidebarLibraryBtn.addEventListener('click', openLibrary);
    }

    // CLOSE LIBRARY
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            modal.classList.remove('active');
            selectionMode = false;
            selectedItems.clear();
        });
    }

    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.classList.remove('active');
                selectionMode = false;
                selectedItems.clear();
            }
        });
    }

    // ═══════════════════════════════════════════════════════════════
    // CONTENT FILTER MODAL — displays matching section text like red flags
    // ═══════════════════════════════════════════════════════════════
    function openContentFilterModal(filterType, library) {
        const filterDef = CONTENT_TYPE_FILTERS.find(f => f.id === filterType);
        if (!filterDef || !filterDef.keywords) return;

        // Helper: safely extract text from section content
        // Handles ALL section types: key_point, process, red_flag, mindmap,
        // remember, chart, table, and unknown structures via deep extraction.
        function extractSectionText(section) {
            if (!section || section.content === undefined || section.content === null) return [];
            const lines = [];
            try {
                const content = section.content;

                // 1) Plain string content (default section type)
                if (typeof content === 'string') {
                    if (content.trim()) lines.push(content);
                }
                // 2) Array content (key_point, process, red_flag, etc.)
                else if (Array.isArray(content)) {
                    content.forEach(c => {
                        if (typeof c === 'string') {
                            if (c.trim()) lines.push(c);
                        } else if (c && typeof c === 'object') {
                            // Objects with label/value (chart data items, etc.)
                            if (c.label) lines.push(`${c.label}${c.value !== undefined ? ': ' + c.value : ''}`);
                            else if (c.text) lines.push(c.text);
                            else if (c.name) lines.push(c.name);
                            else if (c.title) lines.push(c.title);
                            else {
                                // Generic object: collect all string values
                                const vals = Object.values(c).filter(v => typeof v === 'string' && v.trim());
                                if (vals.length > 0) lines.push(vals.join(' — '));
                            }
                        }
                    });
                }
                // 3) Object content (chart, remember, mindmap, table, etc.)
                else if (typeof content === 'object') {
                    // Mindmap: center + branches
                    if (content.center) lines.push(content.center);
                    if (content.branches && Array.isArray(content.branches)) {
                        content.branches.forEach(b => {
                            if (typeof b === 'string') lines.push(b);
                            else if (b && b.label) lines.push(b.label);
                            else if (b && b.text) lines.push(b.text);
                        });
                    }

                    // Remember/mnemonic
                    if (content.mnemonic) lines.push(content.mnemonic);
                    if (content.explanation) lines.push(content.explanation);

                    // Chart data
                    if (content.data && Array.isArray(content.data)) {
                        content.data.forEach(d => {
                            if (d.label) lines.push(`${d.label}${d.value !== undefined ? ': ' + d.value : ''}`);
                        });
                    }

                    // Items array (generic)
                    if (content.items && Array.isArray(content.items)) {
                        content.items.forEach(it => {
                            if (typeof it === 'string') lines.push(it);
                            else if (it && it.text) lines.push(it.text);
                            else if (it && it.label) lines.push(it.label);
                            else if (it && it.name) lines.push(it.name);
                        });
                    }

                    // Table: headers + rows
                    if (content.headers && content.rows) {
                        lines.push(content.headers.join(' | '));
                        content.rows.forEach(row => {
                            if (Array.isArray(row)) lines.push(row.join(' | '));
                            else if (typeof row === 'string') lines.push(row);
                        });
                    }

                    // Generic text-bearing keys
                    if (content.description) lines.push(content.description);
                    if (content.summary) lines.push(content.summary);
                    if (content.text) lines.push(content.text);

                    // Fallback: if nothing was extracted, do a deep walk
                    if (lines.length === 0) {
                        const deepExtract = (obj, depth) => {
                            if (depth > 4) return; // prevent infinite recursion
                            if (typeof obj === 'string' && obj.trim()) {
                                lines.push(obj);
                            } else if (Array.isArray(obj)) {
                                obj.forEach(item => deepExtract(item, depth + 1));
                            } else if (obj && typeof obj === 'object') {
                                Object.values(obj).forEach(val => deepExtract(val, depth + 1));
                            }
                        };
                        deepExtract(content, 0);
                    }
                }
            } catch { /* ignore extraction errors */ }
            return lines;
        }

        // ═══════════════════════════════════════════════════════════════
        // PRECISE CONTENT MATCHING — title-first, strict keyword match
        // Only shows sections whose TITLE directly indicates the filter
        // type (e.g. "Causes", "Aetiology") or whose section type matches.
        // Content-body keywords are only used as a secondary signal and
        // require the keyword to appear prominently (not just once in
        // passing). This prevents "treatment" sections from appearing
        // under "causes" just because they mention "mechanism" once.
        // ═══════════════════════════════════════════════════════════════

        // Primary title keywords — the section title must contain one of these
        const titlePrimary = {
            differential: ['differential', 'ddx', 'differential diagnosis', 'mimic', 'masquerade', 'distinguish'],
            red_flags: ['red flag', 'emergency', 'urgent', 'warning', 'when to refer', 'when to escalate', 'do not miss'],
            causes: ['cause', 'aetiology', 'etiology', 'pathogenesis', 'pathophysiology', 'risk factor', 'predisposing', 'etiolog'],
            clinical: ['clinical', 'presentation', 'symptom', 'sign', 'feature', 'manifestation', 'examination', 'finding'],
            complications: ['complication', 'adverse', 'side effect', 'sequelae', 'prognosis', 'outcome'],
            workup: ['workup', 'work-up', 'work up', 'assessment', 'evaluation', 'approach', 'algorithm', 'protocol'],
            investigations: ['investigation', 'imaging', 'diagnostic', 'test', 'laboratory', 'scan', 'oct', 'angiography'],
            treatment: ['treatment', 'management', 'therapy', 'medication', 'surgical', 'procedure', 'intervention', 'pharmacolog'],
            tables: ['table', 'comparison', 'differential', 'classification', 'staging', 'grading', 'scoring'],
        };

        const primaryKws = titlePrimary[filterType] || filterDef.keywords;

        const matchingItems = [];
        library.forEach(item => {
            try {
                if (!item.data || !item.data.sections) return;
                const sections = Array.isArray(item.data.sections) ? item.data.sections : [];
                const matchedSections = [];

                sections.forEach(section => {
                    if (!section) return;
                    const sTitle = (section.title || '').toLowerCase();

                    let matched = false;

                    // 1) Section type match (e.g. type === 'table')
                    if (filterDef.sectionTypes && filterDef.sectionTypes.includes(section.type)) {
                        matched = true;
                    }

                    // 2) PRIMARY: section title must contain a primary keyword
                    if (!matched) {
                        matched = primaryKws.some(kw => sTitle.includes(kw));
                    }

                    if (matched) {
                        const textLines = extractSectionText(section);
                        matchedSections.push({
                            title: section.title || 'Untitled Section',
                            type: section.type || 'unknown',
                            lines: textLines
                        });
                    }
                });

                if (matchedSections.length > 0) {
                    matchingItems.push({
                        id: item.id,
                        title: item.title,
                        chapterId: item.chapterId || 'uncategorized',
                        sections: matchedSections
                    });
                }
            } catch { /* skip malformed items */ }
        });

        if (matchingItems.length === 0) {
            alert(`No "${filterDef.name}" content found across your library.`);
            return;
        }

        // Collect categories for the filter dropdown
        const categoriesPresent = [...new Set(matchingItems.map(i => i.chapterId))];
        const catOptions = categoriesPresent.map(cId => {
            const ch = DEFAULT_CHAPTERS.find(c => c.id === cId);
            return { id: cId, name: ch ? ch.name : cId, color: ch ? ch.color : '#64748b' };
        }).sort((a, b) => a.name.localeCompare(b.name));

        // Theme colors per filter type
        const themeColors = {
            tables: { bg: '#eff6ff', border: '#bfdbfe', header: '#2563eb', headerEnd: '#1d4ed8', accent: '#1e40af' },
            differential: { bg: '#eef2ff', border: '#c7d2fe', header: '#4f46e5', headerEnd: '#3730a3', accent: '#3730a3' },
            red_flags: { bg: '#fff1f2', border: '#fecdd3', header: '#e11d48', headerEnd: '#9f1239', accent: '#9f1239' },
            causes: { bg: '#fefce8', border: '#fef08a', header: '#ca8a04', headerEnd: '#a16207', accent: '#854d0e' },
            clinical: { bg: '#f0fdf4', border: '#bbf7d0', header: '#16a34a', headerEnd: '#15803d', accent: '#166534' },
            complications: { bg: '#fef2f2', border: '#fecaca', header: '#ef4444', headerEnd: '#dc2626', accent: '#b91c1c' },
            workup: { bg: '#faf5ff', border: '#e9d5ff', header: '#9333ea', headerEnd: '#7e22ce', accent: '#6b21a8' },
            investigations: { bg: '#ecfeff', border: '#a5f3fc', header: '#0891b2', headerEnd: '#0e7490', accent: '#155e75' },
            treatment: { bg: '#fff7ed', border: '#fed7aa', header: '#ea580c', headerEnd: '#c2410c', accent: '#9a3412' },
        };
        const theme = themeColors[filterType] || themeColors.tables;

        // Create or reuse modal
        let cfModal = document.getElementById('content-filter-modal');
        if (!cfModal) {
            cfModal = document.createElement('div');
            cfModal.id = 'content-filter-modal';
            cfModal.className = 'modal-overlay';
            cfModal.innerHTML = `
                <div class="modal-content modal-lg" id="cf-modal-inner" style="border: 2px solid ${theme.border};">
                    <div class="modal-header" id="cf-modal-header" style="background: linear-gradient(135deg, ${theme.header} 0%, ${theme.headerEnd} 100%); color: white;">
                        <h2 id="cf-modal-title" style="display: flex; align-items: center; gap: 8px;"></h2>
                        <button id="close-cf-modal" class="icon-btn-ghost" style="color: white;">
                            <span class="material-symbols-rounded">close</span>
                        </button>
                    </div>
                    <div class="modal-body" id="cf-modal-body" style="max-height: 70vh; overflow-y: auto;"></div>
                </div>
            `;
            document.body.appendChild(cfModal);

            cfModal.querySelector('#close-cf-modal').addEventListener('click', () => {
                cfModal.classList.remove('active');
            });
            cfModal.addEventListener('click', (e) => {
                if (e.target === cfModal) cfModal.classList.remove('active');
            });
        }

        // Update modal theme
        const inner = cfModal.querySelector('#cf-modal-inner');
        inner.style.border = `2px solid ${theme.header}`;
        const header = cfModal.querySelector('#cf-modal-header');
        header.style.background = `linear-gradient(135deg, ${theme.header} 0%, ${theme.headerEnd} 100%)`;

        // Set title
        cfModal.querySelector('#cf-modal-title').innerHTML = `
            <span class="material-symbols-rounded">${filterDef.icon}</span>
            ${filterDef.name}
        `;

        // Render body
        const cfBody = cfModal.querySelector('#cf-modal-body');
        const totalSections = matchingItems.reduce((sum, i) => sum + i.sections.length, 0);

        cfBody.innerHTML = `
            <div class="cf-summary" style="--cf-accent:${theme.accent}; --cf-border:${theme.border};">
                <div class="cf-summary-icon"><span class="material-symbols-rounded">${filterDef.icon}</span></div>
                <div><strong>${totalSections}</strong> relevant sections in <strong>${matchingItems.length}</strong> infographics</div>
            </div>
            <div class="cf-controls">
                <label style="color: ${theme.accent};">
                    <span class="material-symbols-rounded">filter_list</span>
                    Filter by Category:
                </label>
                <select id="cf-category-filter" style="border-color: ${theme.border};">
                    <option value="all">All Categories (${matchingItems.length})</option>
                    ${catOptions.map(c => `<option value="${c.id}">${c.name} (${matchingItems.filter(i => i.chapterId === c.id).length})</option>`).join('')}
                </select>
            </div>
            <p id="cf-count-text" class="cf-count-text" style="color: ${theme.accent};">
                Found ${totalSections} matching section(s) across ${matchingItems.length} infographic(s):
            </p>
            ${matchingItems.map(item => {
            const ch = DEFAULT_CHAPTERS.find(c => c.id === item.chapterId);
            const catBadge = ch && item.chapterId !== 'uncategorized'
                ? `<span style="display: inline-flex; align-items: center; gap: 3px; padding: 2px 8px; border-radius: 12px; font-size: 0.7rem; font-weight: 600; color: white; background: ${ch.color}; margin-left: 6px;"><span class="material-symbols-rounded" style="font-size: 11px;">folder</span>${ch.name}</span>`
                : '';
            return `
                <article class="cf-card" data-chapter="${item.chapterId}" style="--cf-bg:${theme.bg}; --cf-border:${theme.border}; --cf-header:${theme.header}; --cf-accent:${theme.accent};">
                    <h3>
                        <span class="material-symbols-rounded">${filterDef.icon}</span>
                        ${escapeHtml(item.title.substring(0, 80))}${item.title.length > 80 ? '…' : ''}
                        ${catBadge}
                    </h3>
                    ${item.sections.map(sec => `
                        <section class="cf-section">
                            <div class="cf-section-title">
                                <span class="material-symbols-rounded">${sec.type === 'red_flag' ? 'emergency' : 'article'}</span>
                                ${escapeHtml(sec.title)}
                            </div>
                            ${sec.lines.length > 0 ? `
                                <ul>
                                    ${sec.lines.slice(0, 20).map(l => `<li>${escapeHtml(l)}</li>`).join('')}
                                    ${sec.lines.length > 20 ? `<li class="cf-more">…and ${sec.lines.length - 20} more items</li>` : ''}
                                </ul>
                            ` : '<p class="cf-empty">No text content extracted.</p>'}
                        </section>
                    `).join('')}
                    <button class="btn-small cf-view-btn" data-item-id="${item.id}">
                        <span class="material-symbols-rounded">visibility</span>
                        View Infographic
                    </button>
                </article>
            `}).join('')}
        `;

        // Category filter: show/hide in-place
        const cfFilter = cfBody.querySelector('#cf-category-filter');
        const cfCountText = cfBody.querySelector('#cf-count-text');
        if (cfFilter) {
            cfFilter.addEventListener('change', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const sel = e.target.value;
                let visCount = 0;
                let secCount = 0;
                cfBody.querySelectorAll('.cf-card').forEach(card => {
                    if (sel === 'all' || card.dataset.chapter === sel) {
                        card.style.display = '';
                        visCount++;
                        secCount += card.querySelectorAll('[style*="border-left"]').length;
                    } else {
                        card.style.display = 'none';
                    }
                });
                if (cfCountText) {
                    const catName = sel !== 'all' ? catOptions.find(c => c.id === sel)?.name || sel : '';
                    cfCountText.textContent = `Found ${secCount} matching section(s) across ${visCount} infographic(s)${catName ? ` in "${catName}"` : ''}:`;
                }
            });
        }

        // View infographic buttons
        cfBody.querySelectorAll('.cf-view-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const itemId = btn.dataset.itemId;
                const lib = getLibraryCache();
                const found = lib.find(i => String(i.id) === itemId);
                if (found && found.data) {
                    if (found.chapterId) found.data.chapterId = found.chapterId;
                    renderInfographic(found.data);
                    cfModal.classList.remove('active');
                    modal.classList.remove('active');
                }
            });
        });

        cfModal.classList.add('active');
    }

    function renderLibraryList() {
        const library = getLibraryCache();

        // Ensure IDs are assigned (Migration check)
        if (assignSequentialIds(library)) {
            saveLibraryToIDB(library);
        }

        // Sync chapterId into data.chapterId for all items (ensures tag always matches)
        let chapterSynced = false;
        library.forEach(item => {
            if (item.data && item.chapterId && item.data.chapterId !== item.chapterId) {
                item.data.chapterId = item.chapterId;
                chapterSynced = true;
            }
        });
        if (chapterSynced) {
            saveLibraryToIDB(library);
        }

        // Count badge - will be updated after filtering below
        const countBadge = document.getElementById('library-count-badge');

        // Detect uncategorized infographics
        const uncategorizedCount = library.filter(item => !item.chapterId || item.chapterId === 'uncategorized').length;
        let uncategorizedBanner = modal.querySelector('.uncategorized-banner');

        if (uncategorizedCount > 0 && library.length > 0) {
            if (!uncategorizedBanner) {
                uncategorizedBanner = document.createElement('div');
                uncategorizedBanner.className = 'uncategorized-banner';
                const modalHeader = modal.querySelector('.modal-header');
                if (modalHeader && modalHeader.nextSibling) {
                    modalHeader.parentNode.insertBefore(uncategorizedBanner, modalHeader.nextSibling);
                }
            }
            uncategorizedBanner.innerHTML = `
                <span class="material-symbols-rounded">category</span>
                <span><strong>${uncategorizedCount}</strong> infographic${uncategorizedCount > 1 ? 's' : ''} uncategorized</span>
                <button class="btn-small btn-categorize-all" style="margin-left: auto;">
                    <span class="material-symbols-rounded">auto_awesome</span>
                    Auto-Categorize
                </button>
            `;
            uncategorizedBanner.style.display = 'flex';

            // Add click handler for auto-categorize button
            const categorizeBtn = uncategorizedBanner.querySelector('.btn-categorize-all');
            if (categorizeBtn) {
                categorizeBtn.onclick = () => {
                    const autoChapterBtn = document.getElementById('auto-chapter-btn');
                    if (autoChapterBtn) {
                        autoChapterBtn.click();
                    }
                };
            }
        } else if (uncategorizedBanner) {
            uncategorizedBanner.style.display = 'none';
        }

        const chapters = getChapters();

        // 1. Filter by Chapter
        let filteredLibrary = currentChapterFilter === 'all'
            ? library
            : library.filter(item => item.chapterId === currentChapterFilter);

        // 2. Filter by Search Term
        if (currentSearchTerm) {
            const term = currentSearchTerm.toLowerCase();
            filteredLibrary = filteredLibrary.filter(item =>
                (item.title || '').toLowerCase().includes(term) ||
                (item.summary || '').toLowerCase().includes(term)
            );
        }

        // 2.5 Filter by Bookmarked
        if (showBookmarkedOnly) {
            filteredLibrary = filteredLibrary.filter(item => item.bookmarked === true);
        }

        // 2.6 Filter by Content Type (tables, causes, clinical, etc.)
        if (currentContentFilter !== 'all') {
            const filterDef = CONTENT_TYPE_FILTERS.find(f => f.id === currentContentFilter);
            if (filterDef && filterDef.keywords) {
                filteredLibrary = filteredLibrary.filter(item => {
                    try {
                        if (!item.data || !item.data.sections) return false;
                        const sections = Array.isArray(item.data.sections) ? item.data.sections : [];
                        // Check section types first (e.g., table type)
                        if (filterDef.sectionTypes) {
                            const hasType = sections.some(s => s && filterDef.sectionTypes.includes(s.type));
                            if (hasType) return true;
                        }
                        // Check section titles and content for keywords
                        return sections.some(section => {
                            if (!section) return false;
                            const sTitle = (section.title || '').toLowerCase();
                            let sContent = '';
                            try {
                                if (typeof section.content === 'string') {
                                    sContent = section.content.toLowerCase();
                                } else if (Array.isArray(section.content)) {
                                    sContent = section.content
                                        .map(c => typeof c === 'string' ? c : (c && c.label ? c.label : ''))
                                        .join(' ').toLowerCase();
                                } else if (section.content && typeof section.content === 'object') {
                                    sContent = JSON.stringify(section.content).toLowerCase();
                                }
                            } catch { sContent = ''; }
                            const combined = sTitle + ' ' + sContent;
                            return filterDef.keywords.some(kw => combined.includes(kw));
                        });
                    } catch (err) {
                        console.warn('Content filter error for item:', item.title, err);
                        return false;
                    }
                });
            }
        }

        // 3. Apply Sorting
        if (currentSortMode === 'date') {
            filteredLibrary.sort((a, b) => itemTime(b, true) - itemTime(a, true));
        } else if (currentSortMode === 'read') {
            filteredLibrary.sort((a, b) => {
                const aVal = a.read ? 1 : 0;
                const bVal = b.read ? 1 : 0;
                if (aVal !== bVal) return aVal - bVal; // Unread (0) before Read (1)
                return itemTime(b, true) - itemTime(a, true);
            });
        } else if (currentSortMode === 'name') {
            filteredLibrary.sort((a, b) => {
                const nameA = (a.title || '').toLowerCase();
                const nameB = (b.title || '').toLowerCase();
                return nameA.localeCompare(nameB);
            });
        } else if (currentSortMode === 'chapter') {
            const chapterOrder = new Map(chapters.map((ch, idx) => [ch.id, idx]));
            filteredLibrary.sort((a, b) => {
                const idxA = chapterOrder.get(a.chapterId) ?? 999;
                const idxB = chapterOrder.get(b.chapterId) ?? 999;
                if (idxA !== idxB) return idxA - idxB;
                // Secondary sort by date
                return itemTime(b) - itemTime(a);
            });
        } else if (currentSortMode === 'vip') {
            filteredLibrary.sort((a, b) => {
                const aBookmarked = a.bookmarked ? 1 : 0;
                const bBookmarked = b.bookmarked ? 1 : 0;
                if (bBookmarked !== aBookmarked) return bBookmarked - aBookmarked;
                return itemTime(b) - itemTime(a);
            });
        }

        // Update count badge to show filtered vs total count
        if (countBadge) {
            const isFiltered = showBookmarkedOnly || currentChapterFilter !== 'all' || currentSearchTerm || currentContentFilter !== 'all';
            if (isFiltered) {
                countBadge.textContent = `${filteredLibrary.length} / ${library.length}`;
            } else {
                countBadge.textContent = library.length;
            }
            countBadge.style.display = library.length > 0 ? 'inline-block' : 'none';
        }

        // Build chapter filter tabs
        const modalBody = modal.querySelector('.modal-body');

        // Check if chapter tabs exist, if not create them
        let chapterTabs = modal.querySelector('.chapter-tabs');
        if (!chapterTabs) {
            chapterTabs = document.createElement('div');
            chapterTabs.className = 'chapter-tabs';
            modalBody.insertBefore(chapterTabs, listContainer);
        }

        // Render chapter tabs
        chapterTabs.innerHTML = `
            <button class="chapter-tab ${currentChapterFilter === 'all' ? 'active' : ''}" data-chapter="all">
                All
            </button>
            ${chapters.map(ch => `
                <button class="chapter-tab ${currentChapterFilter === ch.id ? 'active' : ''}" 
                        data-chapter="${ch.id}" 
                        style="--chapter-color: ${ch.color}">
                    ${ch.name}
                </button>
            `).join('')}
        `;

        // Chapter tab click handlers
        chapterTabs.querySelectorAll('.chapter-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                currentChapterFilter = tab.dataset.chapter;
                renderLibraryList();
            });
        });

        // Selection toolbar & Search Bar
        let toolbar = modal.querySelector('.selection-toolbar');
        if (!toolbar) {
            toolbar = document.createElement('div');
            toolbar.className = 'selection-toolbar';
            modalBody.insertBefore(toolbar, listContainer);
        }

        toolbar.innerHTML = `
            <div class="toolbar-row" style="display: flex; gap: 10px; width: 100%; margin-bottom: 10px;">
                <div class="search-wrapper" style="flex: 1; position: relative;">
                    <span class="material-symbols-rounded" style="position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: #94a3b8; font-size: 1.2rem;">search</span>
                    <input type="text" id="library-search" aria-label="Search saved infographics" placeholder="Search your library" value="${escapeHtml(currentSearchTerm)}"
                        style="width: 100%; padding: 8px 30px 8px 35px; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 0.9rem;">
                    ${currentSearchTerm ? `
                        <button id="clear-search-btn" aria-label="Clear search" style="position: absolute; right: 5px; top: 50%; transform: translateY(-50%); background: none; border: none; cursor: pointer; color: #94a3b8; padding: 2px; display: flex;">
                            <span class="material-symbols-rounded" style="font-size: 1.2rem;">close</span>
                        </button>
                    ` : ''}
                </div>
                <div class="sort-wrapper">
                    <select id="sort-select" aria-label="Sort infographics" style="padding: 8px 10px; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 0.9rem; background-color: white; cursor: pointer;">
                        <option value="date" ${currentSortMode === 'date' ? 'selected' : ''}>Sort by Date Added</option>
                        <option value="name" ${currentSortMode === 'name' ? 'selected' : ''}>Sort by Name</option>
                        <option value="read" ${currentSortMode === 'read' ? 'selected' : ''}>Sort by Read/Unread</option>
                        <option value="chapter" ${currentSortMode === 'chapter' ? 'selected' : ''}>Sort by Chapter</option>
                        <option value="vip" ${currentSortMode === 'vip' ? 'selected' : ''}>Sort by Bookmarked</option>
                    </select>
                </div>
                <div class="content-filter-wrapper">
                    <select id="content-type-filter" aria-label="Filter by content type" style="padding: 8px 10px; border: 1px solid ${currentContentFilter !== 'all' ? '#8b5cf6' : '#e2e8f0'}; border-radius: 6px; font-size: 0.9rem; background-color: ${currentContentFilter !== 'all' ? '#f5f3ff' : 'white'}; cursor: pointer; color: ${currentContentFilter !== 'all' ? '#6d28d9' : 'inherit'}; font-weight: ${currentContentFilter !== 'all' ? '600' : 'normal'};">
                        ${CONTENT_TYPE_FILTERS.map(f => `<option value="${f.id}" ${currentContentFilter === f.id ? 'selected' : ''}>${f.name}</option>`).join('')}
                    </select>
                </div>
                <div class="bookmark-filter-wrapper" style="display: flex; align-items: center; gap: 6px;">
                    <button id="bookmark-filter-btn" class="btn-small ${showBookmarkedOnly ? 'btn-active' : ''}" title="Show Bookmarked Only">
                        <span class="material-symbols-rounded" style="font-size: 1.1rem;">${showBookmarkedOnly ? 'bookmark' : 'bookmark_border'}</span>
                        ${showBookmarkedOnly ? 'Bookmarked' : 'All'}
                    </button>
                    <span id="filtered-count-display" style="font-size: 0.85rem; font-weight: 600; color: #64748b; background: #f1f5f9; padding: 2px 8px; border-radius: 12px;">${filteredLibrary.length}</span>
                </div>
            </div>
            <div class="toolbar-row" style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
                <button class="btn-small ${selectionMode ? 'btn-active' : ''}" id="toggle-selection-btn">
                    <span class="material-symbols-rounded">checklist</span>
                    ${selectionMode ? 'Cancel Selection' : 'Select Items'}
                </button>
                ${selectionMode ? `
                    <button class="btn-small" id="select-all-btn">
                        <span class="material-symbols-rounded">select_all</span>
                        Select All
                    </button>
                ` : ''}
                ${selectionMode && selectedItems.size > 0 ? `
                    ${selectedItems.size >= 2 ? `
                    <button class="btn-small btn-merge-selected" id="merge-selected-btn" style="background: linear-gradient(135deg, #0ea5e9 0%, #0284c7 100%); color: white; border: none;">
                        <span class="material-symbols-rounded">merge</span>
                        Merge (${selectedItems.size})
                    </button>
                    ` : ''}
                    <button class="btn-small btn-bookmark-all" id="bookmark-selected-btn" style="background: linear-gradient(135deg, #eab308 0%, #ca8a04 100%); color: white; border: none;">
                        <span class="material-symbols-rounded">bookmarks</span>
                        Bookmark All (${selectedItems.size})
                    </button>
                    <button class="btn-small btn-delete-selected" id="delete-selected-btn" style="background-color: #fee2e2; color: #ef4444; border-color: #fca5a5;">
                        <span class="material-symbols-rounded">delete</span>
                        Delete Selected (${selectedItems.size})
                    </button>
                    <button class="btn-small btn-community-submit" id="submit-selected-community-btn" style="background: linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%); color: white; border: none;">
                        <span class="material-symbols-rounded">group_add</span>
                        Submit to Community (${selectedItems.size})
                    </button>
                    <select id="assign-chapter-select" class="chapter-select">
                        <option value="">Assign to Chapter...</option>
                        ${chapters.map(ch => `<option value="${ch.id}">${ch.name}</option>`).join('')}
                    </select>
                ` : ''}
            </div>
        `;

        // Search Handler
        const searchInput = toolbar.querySelector('#library-search');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                const caret = e.target.selectionStart;
                currentSearchTerm = e.target.value;
                renderLibraryList();
                // Restore focus after re-render
                const newInput = modal.querySelector('#library-search');
                if (newInput) {
                    newInput.focus();
                    newInput.setSelectionRange(caret, caret);
                }
            });
        }

        // Clear Search Handler
        const clearSearchBtn = toolbar.querySelector('#clear-search-btn');
        if (clearSearchBtn) {
            clearSearchBtn.addEventListener('click', () => {
                currentSearchTerm = '';
                renderLibraryList();
            });
        }

        // Sort Handler — deferred render to prevent DOM destruction during event
        const sortSelect = toolbar.querySelector('#sort-select');
        if (sortSelect) {
            sortSelect.addEventListener('change', (e) => {
                e.preventDefault();
                e.stopPropagation();
                currentSortMode = e.target.value;
                setTimeout(() => { renderLibraryList(); }, 0);
            });
        }

        // Content-Type Filter Handler — opens a modal showing matching text content
        const contentFilterSelect = toolbar.querySelector('#content-type-filter');
        if (contentFilterSelect) {
            contentFilterSelect.addEventListener('change', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const newValue = e.target.value;
                if (newValue === 'all') {
                    currentContentFilter = 'all';
                    setTimeout(() => { renderLibraryList(); }, 0);
                    return;
                }
                // Reset dropdown visually (modal will handle display)
                e.target.value = 'all';
                // Open content display modal
                setTimeout(() => { openContentFilterModal(newValue, library); }, 0);
            });
        }

        // Bookmark Filter Handler
        const bookmarkFilterBtn = toolbar.querySelector('#bookmark-filter-btn');
        if (bookmarkFilterBtn) {
            bookmarkFilterBtn.addEventListener('click', () => {
                showBookmarkedOnly = !showBookmarkedOnly;
                renderLibraryList();
            });
        }

        // Toggle selection mode
        toolbar.querySelector('#toggle-selection-btn').addEventListener('click', () => {
            selectionMode = !selectionMode;
            selectedItems.clear();
            renderLibraryList();
            updateExportButtonVisibility();
        });

        // Select All Handler
        const selectAllBtn = toolbar.querySelector('#select-all-btn');
        if (selectAllBtn) {
            selectAllBtn.addEventListener('click', () => {
                filteredLibrary.forEach(item => selectedItems.add(item.id));
                renderLibraryList();
                updateExportButtonVisibility();
            });
        }

        // Bookmark All Selected Handler
        const bookmarkSelectedBtn = toolbar.querySelector('#bookmark-selected-btn');
        if (bookmarkSelectedBtn) {
            bookmarkSelectedBtn.addEventListener('click', () => {
                if (selectedItems.size === 0) return;

                const updatedLibrary = library.map(item => {
                    if (selectedItems.has(item.id)) {
                        return { ...item, bookmarked: true };
                    }
                    return item;
                });
                saveLibraryToIDB(updatedLibrary);

                const count = selectedItems.size;
                selectionMode = false;
                selectedItems.clear();
                renderLibraryList();
                updateExportButtonVisibility();
                alert(`Bookmarked ${count} infographic(s)!`);
            });
        }

        // Initial Listeners consolidated items

        // DELETE SELECTED HANDLER
        const deleteSelectedBtn = toolbar.querySelector('#delete-selected-btn');
        if (deleteSelectedBtn) {
            deleteSelectedBtn.addEventListener('click', async () => {


                if (!confirm(`Are you sure you want to PERMANENTLY delete ${selectedItems.size} items?`)) return;

                const idsToDelete = Array.from(selectedItems);

                // 1. Delete from Server (if connected)
                if (window.location.protocol !== 'file:') {
                    try {
                        const response = await safeFetch('api/library/delete', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ ids: idsToDelete })
                        });
                        const result = await response.json();
                        if (!result.success) {
                            console.error('Server delete failed:', result.error);
                            alert('Warning: Failed to delete some files from server.');
                        }
                    } catch (err) {
                        console.error('Server connection failed during delete:', err);
                    }
                }

                // 2. Delete from LocalStorage
                const updatedLibrary = library.filter(item => !selectedItems.has(item.id));
                saveLibraryToIDB(updatedLibrary);

                // 3. Reset UI
                selectionMode = false;
                selectedItems.clear();
                renderLibraryList();
                alert('Selected items deleted.');
            });
        }

        // SUBMIT SELECTED TO COMMUNITY HANDLER
        const submitCommunityBtn = toolbar.querySelector('#submit-selected-community-btn');
        if (submitCommunityBtn) {
            submitCommunityBtn.addEventListener('click', async () => {
                if (selectedItems.size === 0) return;

                const itemsToSubmit = library.filter(item => selectedItems.has(item.id));
                const itemWord = itemsToSubmit.length === 1 ? 'infographic' : 'infographics';

                if (!confirm(`Publish ${itemsToSubmit.length} ${itemWord} to the Community Hub now? They will be available to everyone.`)) return;

                // Prompt for username
                const savedUsername = localStorage.getItem('community_username') || '';
                const userName = prompt('Enter your name for the submissions:', savedUsername);

                if (!userName || !userName.trim()) {
                    alert('A name is required for community submissions.');
                    return;
                }

                localStorage.setItem('community_username', userName.trim());

                // Show progress
                const originalContent = submitCommunityBtn.innerHTML;
                try {
                    // Use new batch submit function
                    const result = await CommunitySubmissions.submitMultiple(itemsToSubmit, userName.trim());

                    if (result.success) {
                        const msg = result.queued
                            ? `⏳ ${result.count} infographic${result.count === 1 ? '' : 's'} safely queued for upload.`
                            : `✅ ${result.count} infographic${result.count === 1 ? '' : 's'} published successfully!`;
                        alert(msg + (result.queued ? '\n\nThey will publish automatically when GitHub is available.' : '\n\nThey are now live in the Community Hub.'));
                        selectionMode = false;
                        selectedItems.clear();
                        renderLibraryList();
                        updateExportButtonVisibility();
                    } else {
                        alert(`Submission failed: ${result.message}`);
                    }
                } catch (err) {
                    console.error('Community submission error:', err);
                    alert('Error submitting to the Community Hub: ' + err.message);
                } finally {
                    // Reset button
                    submitCommunityBtn.innerHTML = originalContent;
                    submitCommunityBtn.disabled = false;
                }
            });
        }

        // Assign chapter handler
        const assignSelect = toolbar.querySelector('#assign-chapter-select');
        if (assignSelect) {
            assignSelect.addEventListener('change', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.target.value && selectedItems.size > 0) {
                    const newChapterId = e.target.value;
                    const chapterName = DEFAULT_CHAPTERS.find(c => c.id === newChapterId)?.name || newChapterId;
                    const count = selectedItems.size;

                    const updatedLibrary = library.map(item => {
                        if (selectedItems.has(item.id)) {
                            // Update both the library item and the nested data chapterId
                            const updated = { ...item, data: item.data ? { ...item.data } : item.data };
                            setInfographicCategory(updated, newChapterId, 'manual');
                            return updated;
                        }
                        return item;
                    });
                    saveLibraryToIDB(updatedLibrary);

                    // Update the currently displayed infographic's tag if it was affected
                    if (currentInfographicData) {
                        const currentTitle = currentInfographicData.title;
                        const affectedItem = updatedLibrary.find(
                            i => selectedItems.has(i.id) && i.title === currentTitle
                        );
                        if (affectedItem) {
                            updateInfographicCategoryBadge(newChapterId);
                        }
                    }

                    // Auto-sync enabled (don't await - do in background)
                    syncLibraryToServer();

                    // Update the library card badges in-place without full re-render
                    selectedItems.forEach(itemId => {
                        const card = listContainer.querySelector(`.library-card[data-id="${itemId}"]`);
                        if (card) {
                            const badge = card.querySelector('.category-badge, .chapter-badge');
                            if (badge) {
                                const ch = DEFAULT_CHAPTERS.find(c => c.id === newChapterId);
                                if (ch) {
                                    badge.textContent = ch.name;
                                    badge.style.background = ch.color;
                                    badge.style.display = '';
                                }
                            }
                        }
                    });

                    // Reset selection without full re-render
                    selectionMode = false;
                    selectedItems.clear();

                    // Delayed re-render to avoid visual "reload" feel
                    setTimeout(() => {
                        renderLibraryList();
                        updateExportButtonVisibility();
                    }, 100);
                }
            });
        }

        // MERGE SELECTED HANDLER (with comprehensive type-aware deduplication)
        const mergeSelectedBtn = toolbar.querySelector('#merge-selected-btn');
        if (mergeSelectedBtn) {
            mergeSelectedBtn.addEventListener('click', () => {
                if (selectedItems.size < 2) {
                    alert('Select at least 2 infographics to merge.');
                    return;
                }

                const itemsToMerge = library.filter(item => selectedItems.has(item.id));
                const rawTitles = itemsToMerge.map(i => i.title).filter(Boolean);
                const uniqueTitles = Array.from(new Set(rawTitles.map(t => t.trim())));
                const defaultTitle = uniqueTitles.join(' + ');
                const promptTitle = defaultTitle.length > 90 ? defaultTitle.substring(0, 87) + '...' : defaultTitle;
                const mergedTitle = prompt('Enter a title for the merged infographic:', promptTitle);
                if (!mergedTitle || !mergedTitle.trim()) return;

                const built = buildDeduplicatedMergedInfographic(itemsToMerge, mergedTitle.trim());

                const chapterCounts = {};
                for (const item of itemsToMerge) {
                    const ch = item.chapterId || 'uncategorized';
                    chapterCounts[ch] = (chapterCounts[ch] || 0) + 1;
                }
                const majorityChapter = Object.entries(chapterCounts).sort((a, b) => b[1] - a[1])[0][0];

                const mergedData = {
                    title: mergedTitle.trim(),
                    summary: built.summary,
                    summary_illustration: built.summary_illustration,
                    sections: built.sections,
                    chapterId: majorityChapter,
                    mergedFrom: itemsToMerge.map(i => i.title),
                    generationPrompt: built.generationPrompt || undefined
                };

                const newItem = {
                    id: Date.now(),
                    seqId: 1,
                    title: mergedTitle.trim(),
                    summary: built.summary,
                    date: new Date().toISOString(),
                    data: mergedData,
                    chapterId: majorityChapter
                };

                library.unshift(newItem);
                reassignSequentialIds(library);
                saveLibraryToIDB(library);

                // Load the merged infographic
                currentInfographicData = mergedData;
                renderInfographic(mergedData);

                selectionMode = false;
                selectedItems.clear();
                renderLibraryList();
                updateExportButtonVisibility();

                const stats = built._mergeStats || {};
                const details = [];
                if (stats.duplicatesRemoved) details.push(`removed ${stats.duplicatesRemoved} duplicate entries`);
                if (stats.sectionsMerged) details.push(`merged ${stats.sectionsMerged} overlapping sections`);
                const suffix = details.length ? ` (${details.join(', ')})` : '';
                alert(`Merged ${itemsToMerge.length} infographics into "${mergedTitle.trim()}" with ${built.sections.length} unique sections${suffix}.`);
            });
        }

        listContainer.innerHTML = '';

        if (filteredLibrary.length === 0) {
            emptyMsg.style.display = 'flex';
            emptyMsg.innerHTML = currentSearchTerm
                ? `<p>No results found for "${escapeHtml(currentSearchTerm)}"</p>`
                : `<div class="empty-icon-container"><span class="material-symbols-rounded">folder_open</span></div><h3>No Saved Infographics</h3><p>Generate an infographic and click "Save" to build your knowledge base.</p>`;
            listContainer.style.display = 'none';
        } else {
            emptyMsg.style.display = 'none';
            listContainer.style.display = 'flex';

            filteredLibrary.forEach(item => {
                const chapter = chapters.find(ch => ch.id === item.chapterId) || chapters[0];
                const isSelected = selectedItems.has(item.id);

                // Check if item is newly imported (within last 24 hours)
                const isNewlyImported = item._newlyImported && (Date.now() - item._newlyImported) < 24 * 60 * 60 * 1000;
                // Check if chapter was recently updated (within last 24 hours)
                const isChapterUpdated = item._chapterUpdated && (Date.now() - item._chapterUpdated) < 24 * 60 * 60 * 1000;
                const isNew = isNewlyImported || isChapterUpdated;
                const hashtagColor = isNew ? '#22c55e' : '#94a3b8'; // Green for new/updated, gray for regular
                const hashtagTitle = isNewlyImported ? 'Newly synced' : (isChapterUpdated ? 'Chapter updated' : '');

                const lastOpenedId = localStorage.getItem('opth_last_opened_infograph_id');
                const isLastOpened = lastOpenedId && String(item.id) === lastOpenedId;

                const el = document.createElement('div');
                el.className = `saved-item ${isSelected ? 'selected' : ''} ${isNew ? 'newly-imported' : ''} ${isLastOpened ? 'last-opened-highlight' : ''}`;
                el.innerHTML = `
                    ${selectionMode ? `
                        <input type="checkbox" class="item-checkbox" data-id="${item.id}" ${isSelected ? 'checked' : ''}>
                    ` : `
                        <div class="item-number" style="font-weight: bold; color: ${hashtagColor}; font-size: 0.9rem; margin-right: 12px; min-width: 25px;" title="${hashtagTitle}">#${item.seqId || '?'}${isNew ? ' ✨' : ''}</div>
                    `}
                    <div class="saved-info">
                        <div class="saved-title-row">
                            <span class="chapter-badge" style="background: ${chapter.color}">${chapter.name}</span>
                            <span class="saved-title">${item.title}</span>
                            ${item.read ? '<span class="read-status-badge" style="background:#dcfce7; color:#166534; padding:2px 6px; border-radius:4px; font-size:0.75rem; margin-left:8px; display:inline-flex; align-items:center; gap:3px;"><span class="material-symbols-rounded" style="font-size:12px;">check_circle</span>Read</span>' : ''}
                        </div>
                        <div class="saved-date">${new Date(item.date).toLocaleString()}</div>
                    </div>
                    <div class="saved-actions">
                        <button class="btn-small btn-bookmark" data-id="${item.id}" title="${item.bookmarked ? 'Remove Bookmark' : 'Add Bookmark'}">
                            <span class="material-symbols-rounded" style="font-size: 1.1rem; color: ${item.bookmarked ? '#eab308' : '#94a3b8'};">${item.bookmarked ? 'bookmark' : 'bookmark_border'}</span>
                        </button>
                        <button class="btn-small btn-read-toggle" data-id="${item.id}" title="${item.read ? 'Mark as Unread' : 'Mark as Read'}" style="color: ${item.read ? '#ef4444' : '#22c55e'};">
                            <span class="material-symbols-rounded" style="font-size: 1.1rem;">${item.read ? 'mark_email_unread' : 'mark_email_read'}</span>
                            <span style="font-size: 0.75rem; font-weight: 600;">${item.read ? 'Unread' : 'Read'}</span>
                        </button>
                        <button class="btn-small btn-rename" data-id="${item.id}" title="Rename">
                            <span class="material-symbols-rounded" style="font-size: 1rem;">edit</span>
                        </button>
                        <button class="btn-small btn-load" data-id="${item.id}">Open</button>
                        <button class="btn-small btn-delete" data-id="${item.id}" title="Delete">
                            <span class="material-symbols-rounded" style="font-size: 1.2rem;">delete</span>
                        </button>
                    </div>
                `;
                listContainer.appendChild(el);
            });

            // Checkbox handlers
            listContainer.querySelectorAll('.item-checkbox').forEach(cb => {
                cb.addEventListener('change', (e) => {
                    const id = e.currentTarget.dataset.id;
                    const item = library.find(i => String(i.id) === id);
                    if (!item) return;
                    if (e.target.checked) {
                        selectedItems.add(item.id);
                    } else {
                        selectedItems.delete(item.id);
                    }
                    renderLibraryList(); // Re-render to update selected styling if needed, or just update class
                    updateExportButtonVisibility();
                });
            });

            // Bookmark toggle handlers
            listContainer.querySelectorAll('.btn-bookmark').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const button = e.target.closest('.btn-bookmark');
                    const id = button.dataset.id;
                    const targetItem = library.find(i => String(i.id) === id);
                    if (targetItem) {
                        targetItem.bookmarked = !targetItem.bookmarked;
                        saveLibraryToIDB(library);
                        renderLibraryList();
                    }
                });
            });

            // Read/Unread toggle handlers
            listContainer.querySelectorAll('.btn-read-toggle').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const button = e.target.closest('.btn-read-toggle');
                    const id = button.dataset.id;
                    const targetItem = library.find(i => String(i.id) === id);
                    if (targetItem) {
                        targetItem.read = !targetItem.read;
                        saveLibraryToIDB(library);
                        renderLibraryList();
                    }
                });
            });

            // Rename handlers - unrestricted for all users
            listContainer.querySelectorAll('.btn-rename').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const button = e.target.closest('.btn-rename');
                    const id = button.dataset.id;
                    const targetItem = library.find(i => String(i.id) === id);

                    if (targetItem) {
                        // No password required - any user can rename in their own library
                        const newTitle = prompt('Enter new title:', targetItem.title);
                        if (newTitle && newTitle.trim()) {
                            targetItem.title = newTitle.trim();
                            if (targetItem.data) {
                                targetItem.data.title = newTitle.trim();
                            }
                            saveLibraryToIDB(library);

                            // Auto-Sync
                            syncLibraryToServer();

                            renderLibraryList();
                        }
                    }
                });
            });

            // Load handlers
            listContainer.querySelectorAll('.btn-load').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const id = e.currentTarget.dataset.id;
                    // Always read fresh from localStorage to get latest chapterId
                    const freshLibrary = getLibraryCache();
                    const targetItem = freshLibrary.find(i => String(i.id) === id);
                    if (targetItem) {
                        // Highlight as last opened
                        localStorage.setItem('opth_last_opened_infograph_id', id);

                        // Also auto-mark as read when opened
                        if (!targetItem.read) {
                            targetItem.read = true;
                            saveLibraryToIDB(freshLibrary);
                        }
                        if (!targetItem.data) {
                            // Data is missing or corrupt - show resubmission prompt
                            const authorInfo = targetItem.communityAuthor
                                ? `\n\nOriginal author: ${targetItem.communityAuthor}`
                                : '';
                            alert(
                                `⚠️ Unable to load "${targetItem.title}"\n\n` +
                                `The infographic data is missing or corrupted and cannot be displayed.${authorInfo}\n\n` +
                                `Please contact the original uploader and ask them to resubmit this infographic to the Community Hub.`
                            );
                            return;
                        }
                        // Force-sync the library's chapterId into data so the tag renders correctly
                        if (typeof targetItem.data === 'object' && targetItem.data && targetItem.chapterId) {
                            targetItem.data.chapterId = targetItem.chapterId;
                        }
                        clinicalImages = [];
                        currentInfographicData = targetItem.data;
                        renderInfographic(targetItem.data);
                        modal.classList.remove('active');
                    }
                });
            });

            // Delete handlers - requires admin password
            listContainer.querySelectorAll('.btn-delete').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    const button = e.target.closest('.btn-delete');
                    const id = button.dataset.id;

                    // Delete handlers
                    // Allow any user to delete from their own library (Local Only)

                    const confirmMsg = 'Remove this item from your library?';

                    if (confirm(confirmMsg)) {
                        const newLibrary = library.filter(i => String(i.id) !== id);

                        // Reassign sequential IDs after deletion (no gaps)
                        reassignSequentialIds(newLibrary);

                        saveLibraryToIDB(newLibrary);

                        // TRACK LOCAL DELETION (For Remote Users)
                        if (isGitHubPages()) {
                            try {
                                const userDeletedKey = 'ophthalmic_user_deleted_items';
                                let deletedList = JSON.parse(localStorage.getItem(userDeletedKey) || '[]');
                                if (!deletedList.includes(String(id))) {
                                    deletedList.push(String(id));
                                    localStorage.setItem(userDeletedKey, JSON.stringify(deletedList));
                                }
                            } catch (e) {
                                console.warn('Failed to track local deletion:', e);
                            }
                        }

                        // Auto-Sync (Updates user's backup on server, but not Community Pool)
                        syncLibraryToServer();

                        renderLibraryList();
                        // alert('Item removed from library.'); // Optional, or just let UI update
                    }
                });
            });
        }
    }

    // CHECK / CORRECT CATEGORISATION HANDLER (Improved mindset)
    const checkCategorisationBtn = document.getElementById('check-categorisation-btn');
    if (checkCategorisationBtn) {
        checkCategorisationBtn.addEventListener('click', () => {
            const library = getLibraryCache();

            if (library.length === 0) {
                alert('Library is empty. Nothing to check.');
                return;
            }

            // DEEP MULTI-SIGNAL ANALYSIS: title + summary + all section content + nested data
            // Extracts maximum text from every part of the infographic for the most intelligent categorisation
            const mismatches = [];

            // Helper: recursively extract text from any content structure
            function extractTextDeep(content) {
                if (!content) return '';
                if (typeof content === 'string') return content;
                if (Array.isArray(content)) return content.map(extractTextDeep).join(' ');
                if (typeof content === 'object') {
                    let parts = [];
                    for (const val of Object.values(content)) {
                        parts.push(extractTextDeep(val));
                    }
                    return parts.join(' ');
                }
                return String(content);
            }

            library.forEach(item => {
                const currentChapter = item.chapterId || 'uncategorized';

                // Signal 1: Title analysis (highest weight)
                const titleChapter = autoDetectChapter(item.title);

                // Signal 2: Summary analysis
                const summaryText = (item.summary || '') + ' ' + (item.data?.summary || '');
                const summaryChapter = autoDetectChapter(summaryText);

                // Signal 3: Deep content analysis - extract ALL text from all sections
                let contentChapter = 'uncategorized';
                if (item.data && item.data.sections && Array.isArray(item.data.sections)) {
                    const allSectionText = item.data.sections.map(s => {
                        let text = s.title || '';
                        text += ' ' + extractTextDeep(s.content);
                        return text;
                    }).join(' ');
                    contentChapter = autoDetectChapter(allSectionText);
                }

                // Combine signals with priority weighting:
                // Title > Summary > Content (for tie-breaking)
                const candidates = [titleChapter, summaryChapter, contentChapter].filter(c => c !== 'uncategorized');
                let bestSuggestion = 'uncategorized';
                let confidence = 'low';

                if (candidates.length === 0) {
                    // No signals - skip
                    return;
                } else if (candidates.length >= 2) {
                    // Count votes - majority wins
                    const votes = {};
                    candidates.forEach(c => votes[c] = (votes[c] || 0) + 1);
                    const sorted = Object.entries(votes).sort((a, b) => b[1] - a[1]);
                    bestSuggestion = sorted[0][0];
                    confidence = sorted[0][1] >= 2 ? 'high' : 'medium';
                } else {
                    // Only one signal
                    bestSuggestion = candidates[0];
                    confidence = titleChapter !== 'uncategorized' ? 'medium' : 'low';
                }

                // Flag if: uncategorized and we have a suggestion, or current doesn't match consensus
                if (currentChapter === 'uncategorized' && bestSuggestion !== 'uncategorized') {
                    mismatches.push({
                        id: item.id,
                        title: item.title,
                        current: currentChapter,
                        suggested: bestSuggestion,
                        confidence: confidence === 'low' ? 'medium' : confidence // Upgrade for uncategorized items
                    });
                } else if (currentChapter !== 'uncategorized' && bestSuggestion !== 'uncategorized' && currentChapter !== bestSuggestion) {
                    // Only suggest override with sufficient confidence
                    if (confidence === 'high') {
                        mismatches.push({
                            id: item.id,
                            title: item.title,
                            current: currentChapter,
                            suggested: bestSuggestion,
                            confidence: 'high'
                        });
                    } else if (confidence === 'medium' && titleChapter !== 'uncategorized') {
                        mismatches.push({
                            id: item.id,
                            title: item.title,
                            current: currentChapter,
                            suggested: bestSuggestion,
                            confidence: 'low'
                        });
                    }
                }
            });

            if (mismatches.length === 0) {
                const totalCategorised = library.filter(i => i.chapterId && i.chapterId !== 'uncategorized').length;
                alert(`✅ All ${totalCategorised}/${library.length} categorised items look correct! No suggestions found.`);
                return;
            }

            // Sort by confidence (high first)
            mismatches.sort((a, b) => {
                const order = { high: 0, medium: 1, low: 2 };
                return (order[a.confidence] || 3) - (order[b.confidence] || 3);
            });

            // Create a modal to show ALL suggestions with individual checkboxes
            let catModal = document.getElementById('categorisation-suggestions-modal');
            if (!catModal) {
                catModal = document.createElement('div');
                catModal.id = 'categorisation-suggestions-modal';
                catModal.className = 'modal-overlay';
                catModal.innerHTML = `
                    <div class="modal-content modal-lg" style="border: 2px solid #8b5cf6;">
                        <div class="modal-header" style="background: linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%); color: white;">
                            <h2 style="display: flex; align-items: center; gap: 8px;">
                                <span class="material-symbols-rounded">auto_fix_high</span>
                                Categorisation Suggestions
                            </h2>
                            <button id="close-cat-suggestions-modal" class="icon-btn-ghost" style="color: white;">
                                <span class="material-symbols-rounded">close</span>
                            </button>
                        </div>
                        <div class="modal-body" id="cat-suggestions-body" style="max-height: 70vh; overflow-y: auto;">
                        </div>
                    </div>
                `;
                document.body.appendChild(catModal);

                catModal.querySelector('#close-cat-suggestions-modal').addEventListener('click', () => {
                    catModal.classList.remove('active');
                });
                catModal.addEventListener('click', (e) => {
                    if (e.target === catModal) catModal.classList.remove('active');
                });
            }

            const catBody = catModal.querySelector('#cat-suggestions-body');
            catBody.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; flex-wrap: wrap; gap: 0.5rem;">
                    <p style="margin: 0; color: #6d28d9; font-weight: 600;">
                        Found ${mismatches.length} suggestion(s). Select which to apply:
                    </p>
                    <div style="display: flex; gap: 0.5rem;">
                        <button id="cat-select-all-btn" style="padding: 0.4rem 0.8rem; font-size: 0.8rem; background: #ede9fe; color: #6d28d9; border: 1px solid #c4b5fd; border-radius: 6px; cursor: pointer; font-weight: 600;">
                            Select All
                        </button>
                        <button id="cat-deselect-all-btn" style="padding: 0.4rem 0.8rem; font-size: 0.8rem; background: #f1f5f9; color: #64748b; border: 1px solid #cbd5e1; border-radius: 6px; cursor: pointer; font-weight: 600;">
                            Deselect All
                        </button>
                    </div>
                </div>
                <p style="margin: 0 0 1rem 0; font-size: 0.8rem; color: #64748b;">
                    🟢 High confidence &nbsp; 🟡 Medium &nbsp; 🔴 Low
                </p>
                <div id="cat-suggestions-list">
                    ${mismatches.map((m, i) => {
                const currentName = DEFAULT_CHAPTERS.find(c => c.id === m.current)?.name || m.current;
                const suggestedName = DEFAULT_CHAPTERS.find(c => c.id === m.suggested)?.name || m.suggested;
                const suggestedColor = DEFAULT_CHAPTERS.find(c => c.id === m.suggested)?.color || '#64748b';
                const confidenceIcon = m.confidence === 'high' ? '🟢' : m.confidence === 'medium' ? '🟡' : '🔴';
                const checked = m.confidence !== 'low' ? 'checked' : '';
                return `
                        <label style="display: flex; align-items: flex-start; gap: 0.75rem; padding: 0.75rem; margin-bottom: 0.5rem; background: ${m.confidence === 'high' ? '#f0fdf4' : m.confidence === 'medium' ? '#fefce8' : '#fef2f2'}; border: 1px solid ${m.confidence === 'high' ? '#bbf7d0' : m.confidence === 'medium' ? '#fef08a' : '#fecaca'}; border-radius: 8px; cursor: pointer; transition: background 0.15s;">
                            <input type="checkbox" class="cat-suggestion-check" data-index="${i}" ${checked}
                                style="margin-top: 3px; width: 18px; height: 18px; accent-color: #7c3aed; cursor: pointer; flex-shrink: 0;">
                            <div style="flex: 1; min-width: 0;">
                                <div style="font-weight: 600; font-size: 0.9rem; color: #1e293b; margin-bottom: 2px; word-break: break-word;">
                                    ${confidenceIcon} ${m.title}
                                </div>
                                <div style="font-size: 0.8rem; color: #64748b; display: flex; align-items: center; gap: 4px; flex-wrap: wrap;">
                                    <span style="padding: 1px 6px; background: #e2e8f0; border-radius: 4px;">${currentName}</span>
                                    <span class="material-symbols-rounded" style="font-size: 14px;">arrow_forward</span>
                                    <span style="padding: 1px 6px; background: ${suggestedColor}; color: white; border-radius: 4px; font-weight: 600;">${suggestedName}</span>
                                </div>
                            </div>
                        </label>
                    `}).join('')}
                </div>
                <div style="display: flex; justify-content: flex-end; gap: 0.75rem; margin-top: 1.25rem; padding-top: 1rem; border-top: 1px solid #e2e8f0;">
                    <button id="cat-cancel-btn" style="padding: 0.6rem 1.25rem; background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; border-radius: 8px; cursor: pointer; font-weight: 600;">
                        Cancel
                    </button>
                    <button id="cat-apply-btn" style="padding: 0.6rem 1.25rem; background: linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%); color: white; border: none; border-radius: 8px; cursor: pointer; font-weight: 600; display: flex; align-items: center; gap: 6px;">
                        <span class="material-symbols-rounded" style="font-size: 1.1rem;">check_circle</span>
                        Apply Selected
                    </button>
                </div>
            `;

            // Select All / Deselect All
            catBody.querySelector('#cat-select-all-btn').addEventListener('click', () => {
                catBody.querySelectorAll('.cat-suggestion-check').forEach(cb => cb.checked = true);
            });
            catBody.querySelector('#cat-deselect-all-btn').addEventListener('click', () => {
                catBody.querySelectorAll('.cat-suggestion-check').forEach(cb => cb.checked = false);
            });

            // Cancel
            catBody.querySelector('#cat-cancel-btn').addEventListener('click', () => {
                catModal.classList.remove('active');
            });

            // Apply Selected
            catBody.querySelector('#cat-apply-btn').addEventListener('click', () => {
                const selectedIndices = [];
                catBody.querySelectorAll('.cat-suggestion-check:checked').forEach(cb => {
                    selectedIndices.push(parseInt(cb.dataset.index));
                });

                if (selectedIndices.length === 0) {
                    alert('No suggestions selected. Please check at least one item to apply.');
                    return;
                }

                let changedCount = 0;
                selectedIndices.forEach(idx => {
                    const m = mismatches[idx];
                    if (!m) return;
                    const item = library.find(i => i.id === m.id);
                    if (item) {
                        setInfographicCategory(item, m.suggested, 'suggested');
                        changedCount++;
                    }
                });

                saveLibraryToIDB(library);

                // Update the currently displayed infographic's tag if it was in the changed set
                if (currentInfographicData) {
                    for (const idx of selectedIndices) {
                        const m = mismatches[idx];
                        if (!m) continue;
                        const item = library.find(i => i.id === m.id);
                        if (item && item.title === currentInfographicData.title) {
                            updateInfographicCategoryBadge(m.suggested);
                            break;
                        }
                    }
                }

                catModal.classList.remove('active');
                alert(`✅ Updated categorisation for ${changedCount} item(s)! Tags have been updated.`);
                renderLibraryList();
                syncLibraryToServer();
            });

            catModal.classList.add('active');
        });
    }

    // RED FLAGS SECTION HANDLER (with category filter)
    const redFlagsBtn = document.getElementById('red-flags-btn');
    if (redFlagsBtn) {
        redFlagsBtn.addEventListener('click', () => {
            const library = getLibraryCache();

            if (library.length === 0) {
                alert('Library is empty. No red flags to display.');
                return;
            }

            // Find infographics that contain red_flag type sections OR any red-themed sections
            const redFlagItems = [];
            library.forEach(item => {
                if (item.data && item.data.sections) {
                    // Match red_flag type sections AND any section with color_theme 'red'
                    const redSections = item.data.sections.filter(section =>
                        section.type === 'red_flag' || section.color_theme === 'red'
                    );
                    if (redSections.length > 0) {
                        // Extract content from all red sections
                        const flags = [];
                        redSections.forEach(s => {
                            const sectionLabel = s.title ? `[${s.title}] ` : '';
                            if (s.type === 'red_flag') {
                                const items = Array.isArray(s.content) ? s.content : [s.content];
                                items.forEach(f => flags.push(sectionLabel + f));
                            } else if (Array.isArray(s.content)) {
                                s.content.forEach(f => flags.push(sectionLabel + f));
                            } else if (typeof s.content === 'string') {
                                flags.push(sectionLabel + s.content);
                            } else if (s.content && s.content.explanation) {
                                flags.push(sectionLabel + s.content.explanation);
                            } else if (s.content && s.content.data && Array.isArray(s.content.data)) {
                                s.content.data.forEach(d => flags.push(sectionLabel + `${d.label}: ${d.value}%`));
                            }
                        });
                        redFlagItems.push({
                            id: item.id,
                            title: item.title,
                            chapterId: item.chapterId || item.data.chapterId || 'uncategorized',
                            flags: flags
                        });
                    }
                }
            });

            if (redFlagItems.length === 0) {
                alert('No red flags or red-themed sections found! All infographics are clear.');
                return;
            }

            // Collect unique categories that have red flags
            const categoriesWithFlags = [...new Set(redFlagItems.map(i => i.chapterId))];
            const categoryOptions = categoriesWithFlags.map(cId => {
                const ch = DEFAULT_CHAPTERS.find(c => c.id === cId);
                return { id: cId, name: ch ? ch.name : cId, color: ch ? ch.color : '#64748b' };
            }).sort((a, b) => a.name.localeCompare(b.name));

            // Create a modal overlay for red flags
            let redFlagModal = document.getElementById('red-flag-modal');
            if (!redFlagModal) {
                redFlagModal = document.createElement('div');
                redFlagModal.id = 'red-flag-modal';
                redFlagModal.className = 'modal-overlay';
                redFlagModal.innerHTML = `
                    <div class="modal-content modal-lg" style="border: 2px solid #ef4444;">
                        <div class="modal-header" style="background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%); color: white;">
                            <h2 style="display: flex; align-items: center; gap: 8px;">
                                <span class="material-symbols-rounded">flag</span>
                                🚩 Red Flags Section
                            </h2>
                            <button id="close-red-flag-modal" class="icon-btn-ghost" style="color: white;">
                                <span class="material-symbols-rounded">close</span>
                            </button>
                        </div>
                        <div class="modal-body" id="red-flag-body" style="max-height: 70vh; overflow-y: auto;">
                        </div>
                    </div>
                `;
                document.body.appendChild(redFlagModal);

                // Close handler
                redFlagModal.querySelector('#close-red-flag-modal').addEventListener('click', () => {
                    redFlagModal.classList.remove('active');
                });
                redFlagModal.addEventListener('click', (e) => {
                    if (e.target === redFlagModal) redFlagModal.classList.remove('active');
                });
            }

            // Render all cards once with data-chapter attributes for filtering
            const body = redFlagModal.querySelector('#red-flag-body');
            body.innerHTML = `
                <!-- Category Filter Dropdown -->
                <div style="display: flex; align-items: center; gap: 0.75rem; margin-bottom: 1rem; flex-wrap: wrap;">
                    <label for="red-flag-category-filter" style="font-weight: 600; color: #dc2626; display: flex; align-items: center; gap: 4px;">
                        <span class="material-symbols-rounded" style="font-size: 1.1rem;">filter_list</span>
                        Filter by Category:
                    </label>
                    <select id="red-flag-category-filter" style="padding: 0.5rem 1rem; border: 1px solid #fecaca; border-radius: 8px; font-size: 0.9rem; background: white; color: #374151; min-width: 180px;">
                        <option value="all">All Categories (${redFlagItems.length})</option>
                        ${categoryOptions.map(c => `<option value="${c.id}">${c.name} (${redFlagItems.filter(i => i.chapterId === c.id).length})</option>`).join('')}
                    </select>
                </div>
                <p id="red-flag-count-text" style="margin-bottom: 1rem; color: #ef4444; font-weight: 500;">
                    Showing ${redFlagItems.length} infographic(s) with red flag warnings:
                </p>
                ${redFlagItems.map(item => {
                const ch = DEFAULT_CHAPTERS.find(c => c.id === item.chapterId);
                const catBadge = ch && item.chapterId !== 'uncategorized'
                    ? `<span style="display: inline-flex; align-items: center; gap: 3px; padding: 2px 8px; border-radius: 12px; font-size: 0.7rem; font-weight: 600; color: white; background: ${ch.color}; margin-left: 6px;"><span class="material-symbols-rounded" style="font-size: 11px;">folder</span>${ch.name}</span>`
                    : '';
                return `
                    <div class="red-flag-card" data-chapter="${item.chapterId}" style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 1rem; margin-bottom: 1rem;">
                        <h3 style="color: #dc2626; margin: 0 0 0.5rem 0; font-size: 1rem; display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                            <span class="material-symbols-rounded" style="font-size: 1.2rem;">warning</span>
                            ${item.title.substring(0, 50)}${item.title.length > 50 ? '...' : ''}
                            ${catBadge}
                        </h3>
                        <ul style="margin: 0; padding-left: 1.5rem; color: #b91c1c;">
                            ${item.flags.map(f => `<li style="margin-bottom: 4px;">${f}</li>`).join('')}
                        </ul>
                        <button class="btn-small view-redflag-infographic" data-item-id="${item.id}" style="margin-top: 0.75rem;">
                            <span class="material-symbols-rounded">visibility</span>
                            View Infographic
                        </button>
                    </div>
                `}).join('')}
            `;

            // Category filter: show/hide cards in-place (no re-render)
            const filterSelect = body.querySelector('#red-flag-category-filter');
            const countText = body.querySelector('#red-flag-count-text');
            if (filterSelect) {
                filterSelect.addEventListener('change', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const selectedCat = e.target.value;
                    let visibleCount = 0;

                    body.querySelectorAll('.red-flag-card').forEach(card => {
                        if (selectedCat === 'all' || card.dataset.chapter === selectedCat) {
                            card.style.display = '';
                            visibleCount++;
                        } else {
                            card.style.display = 'none';
                        }
                    });

                    // Update count text
                    if (countText) {
                        const catName = selectedCat !== 'all'
                            ? categoryOptions.find(c => c.id === selectedCat)?.name || selectedCat
                            : '';
                        countText.textContent = `Showing ${visibleCount} infographic(s) with red flag warnings${catName ? ` in "${catName}"` : ''}:`;
                    }
                });
            }

            // Attach click handlers for "View Infographic" buttons
            body.querySelectorAll('.view-redflag-infographic').forEach(btn => {
                btn.addEventListener('click', () => {
                    const itemId = btn.dataset.itemId;
                    const lib = getLibraryCache();
                    const found = lib.find(i => String(i.id) === itemId);
                    if (found && found.data) {
                        // Sync library chapterId into data for correct tag rendering
                        if (found.chapterId) found.data.chapterId = found.chapterId;
                        renderInfographic(found.data);
                        redFlagModal.classList.remove('active');
                        document.getElementById('library-modal').classList.remove('active');
                    } else if (found) {
                        const authorInfo = found.communityAuthor ? `\nOriginal author: ${found.communityAuthor}` : '';
                        alert(
                            `⚠️ Unable to load "${found.title}"\n\n` +
                            `The infographic data is missing or corrupted.${authorInfo}\n\n` +
                            `Please ask the original uploader to resubmit this infographic.`
                        );
                    }
                });
            });
            redFlagModal.classList.add('active');
        });
    }
}

/* Library Sync Status - Compare local vs server/admin knowledge base */
const SYNC_PREFERENCE_KEY = 'ophthalmic_sync_preference'; // 'local' or 'server'

function getSyncPreference() {
    return localStorage.getItem(SYNC_PREFERENCE_KEY) || 'local';
}

function setSyncPreference(preference) {
    localStorage.setItem(SYNC_PREFERENCE_KEY, preference);
}

function setupSyncStatus() {
    const syncStatusBtn = document.getElementById('sync-status-btn');
    const syncStatusModal = document.getElementById('sync-status-modal');
    const closeBtn = document.getElementById('close-sync-status-btn');
    const contentEl = document.getElementById('sync-status-content');
    const exportBtn = document.getElementById('export-local-only-btn');
    const uploadServerBtn = document.getElementById('upload-local-only-server-btn');
    const downloadServerOnlyBtn = document.getElementById('download-server-only-btn');
    const refreshBtn = document.getElementById('refresh-sync-status-btn');
    const preferenceToggle = document.getElementById('sync-preference-toggle');

    if (!syncStatusBtn || !syncStatusModal) return;

    let currentDifferences = { localOnly: [], serverOnly: [], deletedByAdmin: [] };
    let comparisonInFlight = false;
    let autoRefreshTimer = null;

    // Initialize preference toggle
    if (preferenceToggle) {
        const currentPref = getSyncPreference();
        const prefButtons = preferenceToggle.querySelectorAll('.pref-btn');

        prefButtons.forEach(btn => {
            // Set initial active state
            if (btn.dataset.pref === currentPref) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }

            // Add click handlers
            btn.addEventListener('click', () => {
                const newPref = btn.dataset.pref;
                setSyncPreference(newPref);

                // Update button states
                prefButtons.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');

                // Show confirmation
                const prefName = newPref === 'local' ? 'Local First' : 'Server First';
                console.log(`Sync preference changed to: ${prefName}`);

                // Show a toast-like notification in the modal
                const toast = document.createElement('div');
                toast.className = 'sync-pref-toast';
                toast.innerHTML = `<span class="material-symbols-rounded">check_circle</span> Preference set to ${prefName}`;
                preferenceToggle.appendChild(toast);
                setTimeout(() => toast.remove(), 2000);
            });
        });
    }

    // Normalize title for comparison
    const normalizeTitle = (t) => (t || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');

    async function comparLibraries() {
        if (!contentEl) return;
        if (comparisonInFlight) return;
        comparisonInFlight = true;

        contentEl.innerHTML = `
            <div class="sync-loading">
                <span class="material-symbols-rounded rotating">sync</span>
                <p>Comparing libraries...</p>
            </div>
        `;

        try {
            // Get local library
            const localLibrary = getLibraryCache();
            const localTitles = new Map();
            localLibrary.forEach(item => {
                localTitles.set(normalizeTitle(item.title), item);
            });

            // Get server library
            let serverItems = [];
            if (isGitHubPages()) {
                serverItems = await fetchLibraryFromStatic();
            } else {
                try {
                    const response = await safeFetch('api/library/list');
                    if (response.ok) {
                        serverItems = await response.json();
                    }
                } catch (e) {
                    console.log('Could not fetch server library:', e.message);
                }
            }

            const serverTitles = new Map();
            serverItems.forEach(item => {
                serverTitles.set(normalizeTitle(item.title), item);
            });

            // Get deleted items from admin
            let deletedItems = [];
            try {
                if (typeof CommunitySubmissions !== 'undefined' && CommunitySubmissions.getDeletedItems) {
                    deletedItems = await CommunitySubmissions.getDeletedItems();
                }
            } catch (e) {
                console.log('Could not fetch deleted items:', e.message);
            }

            // Find differences
            const localOnly = [];
            const serverOnly = [];
            const deletedByAdmin = [];

            // Items only on local
            localLibrary.forEach(item => {
                const normTitle = normalizeTitle(item.title);
                if (!serverTitles.has(normTitle)) {
                    localOnly.push(item);
                }
            });

            // Items only on server
            serverItems.forEach(item => {
                const normTitle = normalizeTitle(item.title);
                if (!localTitles.has(normTitle)) {
                    serverOnly.push(item);
                }
            });

            // Items deleted by admin that are still in local
            deletedItems.forEach(normTitle => {
                if (localTitles.has(normTitle)) {
                    deletedByAdmin.push(localTitles.get(normTitle));
                }
            });

            currentDifferences = { localOnly, serverOnly, deletedByAdmin };

            // Render results
            renderDifferences(localOnly, serverOnly, deletedByAdmin, localLibrary.length, serverItems.length);

            // Show/hide export button
            if (exportBtn) {
                exportBtn.style.display = localOnly.length > 0 ? 'flex' : 'none';
            }
            if (uploadServerBtn) {
                uploadServerBtn.style.display = localOnly.length > 0 ? 'flex' : 'none';
            }

            // Show/hide download server-only button
            if (downloadServerOnlyBtn) {
                downloadServerOnlyBtn.style.display = serverOnly.length > 0 ? 'flex' : 'none';
            }

        } catch (err) {
            console.error('Sync status error:', err);
            contentEl.innerHTML = `
                <div class="sync-error">
                    <span class="material-symbols-rounded">error</span>
                <p>Could not compare libraries: ${err.message}</p>
                </div>
            `;
        } finally {
            comparisonInFlight = false;
        }
    }

    function scheduleStatusRefresh(delay = 250) {
        clearTimeout(autoRefreshTimer);
        autoRefreshTimer = setTimeout(() => {
            if (syncStatusModal.classList.contains('active')) comparLibraries();
        }, delay);
    }

    function renderDifferences(localOnly, serverOnly, deletedByAdmin, localCount, serverCount) {
        const allSynced = localOnly.length === 0 && serverOnly.length === 0 && deletedByAdmin.length === 0;

        let html = `
            <div class="sync-summary">
                <div class="sync-count local">
                    <span class="material-symbols-rounded">folder</span>
                    <span><strong>${localCount}</strong> Local</span>
                </div>
                <div class="sync-count server">
                    <span class="material-symbols-rounded">cloud</span>
                    <span><strong>${serverCount}</strong> Server</span>
                </div>
            </div>
        `;

        if (allSynced) {
            html += `
                <div class="sync-success">
                    <span class="material-symbols-rounded">check_circle</span>
                    <p>Libraries are in sync!</p>
                </div>
            `;
        } else {
            // Local Only - with checkboxes for individual selection
            if (localOnly.length > 0) {
                html += `
                <div class="diff-section">
                    <h4><span class="material-symbols-rounded" style="color: #22c55e;">add_circle</span> Only on Your Device (${localOnly.length})</h4>
                    <p class="diff-hint">Select items, then upload to the server library or publish to the Community Hub</p>
                    <div style="margin-bottom: 0.5rem; display: flex; gap: 8px;">
                        <button class="btn-small" id="select-all-local-only">
                            <span class="material-symbols-rounded">select_all</span> Select All
                        </button>
                        <button class="btn-small" id="deselect-all-local-only">
                            <span class="material-symbols-rounded">deselect</span> Deselect All
                        </button>
                        <span id="selected-count-display" style="margin-left: auto; color: #64748b; font-size: 0.9rem;">0 selected</span>
                    </div>
                    <div class="diff-list" id="local-only-list">
                        ${localOnly.map((item, index) => `
                            <div class="diff-item local-only" style="display: flex; align-items: center; gap: 8px;">
                                <input type="checkbox" class="local-only-checkbox" data-index="${index}" id="local-check-${index}">
                                <label for="local-check-${index}" style="flex: 1; cursor: pointer; display: flex; justify-content: space-between;">
                                    <span class="diff-title">${item.title}</span>
                                    <span class="diff-date">${new Date(item.date).toLocaleDateString()}</span>
                                </label>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
            }

            // Server Only
            if (serverOnly.length > 0) {
                html += `
                <div class="diff-section">
                    <h4><span class="material-symbols-rounded" style="color: #3b82f6;">cloud_download</span> Only on Server (${serverOnly.length})</h4>
                    <p class="diff-hint">Click "Sync with Server" to download these</p>
                    <div class="diff-list">
                        ${serverOnly.map(item => `
                            <div class="diff-item server-only">
                                <span class="diff-title">${item.title}</span>
                                <span class="diff-date">${new Date(item.date).toLocaleDateString()}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
            }

            // Deleted by Admin
            if (deletedByAdmin.length > 0) {
                html += `
                <div class="diff-section">
                    <h4><span class="material-symbols-rounded" style="color: #ef4444;">delete</span> Removed from Community Hub (${deletedByAdmin.length})</h4>
                    <p class="diff-hint">These will be removed on next sync</p>
                    <div class="diff-list">
                        ${deletedByAdmin.map(item => `
                            <div class="diff-item deleted">
                                <span class="diff-title">${item.title}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
            }
        }

        contentEl.innerHTML = html;

        // Attach checkbox event handlers
        const checkboxes = contentEl.querySelectorAll('.local-only-checkbox');
        const selectAllBtn = contentEl.querySelector('#select-all-local-only');
        const deselectAllBtn = contentEl.querySelector('#deselect-all-local-only');
        const countDisplay = contentEl.querySelector('#selected-count-display');

        const updateSelectedCount = () => {
            const checked = contentEl.querySelectorAll('.local-only-checkbox:checked');
            if (countDisplay) {
                countDisplay.textContent = `${checked.length} selected`;
            }
            // Update export button text
            if (exportBtn) {
                if (checked.length > 0 && checked.length < localOnly.length) {
                    exportBtn.innerHTML = `<span class="material-symbols-rounded">cloud_upload</span> Publish Selected (${checked.length}) to Community Hub`;
                } else {
                    exportBtn.innerHTML = '<span class="material-symbols-rounded">cloud_upload</span> Publish Local-Only to Community Hub';
                }
            }
            if (uploadServerBtn) {
                if (checked.length > 0 && checked.length < localOnly.length) {
                    uploadServerBtn.innerHTML = `<span class="material-symbols-rounded">backup</span> Upload Selected (${checked.length}) to Server`;
                } else {
                    uploadServerBtn.innerHTML = '<span class="material-symbols-rounded">backup</span> Upload Local-Only to Server';
                }
            }
        };

        checkboxes.forEach(cb => {
            cb.addEventListener('change', updateSelectedCount);
        });

        if (selectAllBtn) {
            selectAllBtn.addEventListener('click', () => {
                checkboxes.forEach(cb => cb.checked = true);
                updateSelectedCount();
            });
        }

        if (deselectAllBtn) {
            deselectAllBtn.addEventListener('click', () => {
                checkboxes.forEach(cb => cb.checked = false);
                updateSelectedCount();
            });
        }
    }

    // Open modal
    syncStatusBtn.addEventListener('click', () => {
        syncStatusModal.classList.add('active');
        comparLibraries();
    });

    // Close modal
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            syncStatusModal.classList.remove('active');
        });
    }

    syncStatusModal.addEventListener('click', (e) => {
        if (e.target === syncStatusModal) {
            syncStatusModal.classList.remove('active');
        }
    });

    // Refresh button
    if (refreshBtn) {
        refreshBtn.addEventListener('click', comparLibraries);
    }

    // Keep the dialog accurate without requiring the user to press Refresh:
    // local saves, completed downloads, reconnects, and foregrounding all
    // schedule a fresh comparison while the status dialog is open.
    window.addEventListener('library:changed', () => scheduleStatusRefresh());
    window.addEventListener('online', () => scheduleStatusRefresh(0));
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) scheduleStatusRefresh(0);
    });
    setInterval(() => {
        if (syncStatusModal.classList.contains('active')) comparLibraries();
    }, 30000);
    window.refreshLibrarySyncStatus = () => {
        if (syncStatusModal.classList.contains('active')) comparLibraries();
    };

    // Download server-only infographs to local library
    if (downloadServerOnlyBtn) {
        downloadServerOnlyBtn.addEventListener('click', async () => {
            const serverOnlyItems = currentDifferences.serverOnly || [];
            if (serverOnlyItems.length === 0) {
                alert('No server-only infographics to download.');
                return;
            }

            if (!confirm(`Download ${serverOnlyItems.length} server-only infographic(s) to your local library?`)) return;

            downloadServerOnlyBtn.disabled = true;
            downloadServerOnlyBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span> Downloading...';

            let localLibrary = getLibraryCache();
            const normalizeTitle = (t) => (t || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
            let addedCount = 0;
            let skippedCount = 0;

            for (const item of serverOnlyItems) {
                const normTitle = normalizeTitle(item.title);
                const exists = localLibrary.some(l => normalizeTitle(l.title) === normTitle);
                if (exists) {
                    skippedCount++;
                    continue;
                }

                // Calculate next seqId
                let nextSeqId = 1;
                if (localLibrary.length > 0) {
                    const maxSeqId = localLibrary.reduce((max, i) => (i.seqId > max ? i.seqId : max), 0);
                    nextSeqId = maxSeqId + 1;
                }

                const newItem = {
                    id: Date.now() + addedCount,
                    seqId: nextSeqId,
                    title: item.title,
                    summary: item.summary || item.data?.summary || '',
                    date: item.date || new Date().toISOString(),
                    data: item.data || item,
                    chapterId: item.chapterId || autoDetectChapter(item.title),
                    _newlyImported: Date.now()
                };

                if (newItem.data) {
                    newItem.data.chapterId = newItem.chapterId;
                }

                localLibrary.unshift(newItem);
                addedCount++;
            }

            saveLibraryToIDB(localLibrary);

            downloadServerOnlyBtn.disabled = false;
            downloadServerOnlyBtn.innerHTML = '<span class="material-symbols-rounded">cloud_download</span> Download Server-Only Infographs';

            let msg = `Downloaded ${addedCount} infographic(s) to your library.`;
            if (skippedCount > 0) msg += ` (${skippedCount} already existed)`;
            alert(msg);

            // Refresh comparison
            comparLibraries();
        });
    }

    // Publish local-only to the Community Hub (supports 500+ items with chunked processing)
    if (exportBtn) {
        exportBtn.addEventListener('click', async () => {
            if (currentDifferences.localOnly.length === 0) {
                alert('No local-only items to export.');
                return;
            }

            // Check if specific items are selected
            const checkboxes = document.querySelectorAll('.local-only-checkbox:checked');
            let itemsToExport;

            if (checkboxes.length > 0) {
                // Export only selected items
                const selectedIndices = Array.from(checkboxes).map(cb => parseInt(cb.dataset.index));
                itemsToExport = selectedIndices.map(idx => currentDifferences.localOnly[idx]);
            } else {
                // Export all local-only items
                itemsToExport = currentDifferences.localOnly;
            }

            const count = itemsToExport.length;
            if (count === 0) {
                alert('No items selected to export.');
                return;
            }

            if (!confirm(`Publish ${count} item${count > 1 ? 's' : ''} to the Community Hub so everyone can access them?${count > 50 ? '\n\n⚠️ Large batch - this may take a few minutes.' : ''}`)) return;

            const savedUsername = localStorage.getItem('community_username') || '';
            const userName = prompt('Enter your name for the submissions:', savedUsername);

            if (!userName || !userName.trim()) {
                alert('A name is required.');
                return;
            }

            localStorage.setItem('community_username', userName.trim());

            exportBtn.disabled = true;
            exportBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span> Publishing...';
            const progress = showUploadProgress('Community Hub', count);

            try {
                const itemDataList = itemsToExport.map(item => item.data || item);

                // Single atomic batch submission - all items are published in one shot
                // (the community module uses the default included key, no chunks needed)
                const result = await CommunitySubmissions.submitMultiple(itemDataList, userName.trim());

                exportBtn.disabled = false;
                exportBtn.innerHTML = '<span class="material-symbols-rounded">cloud_upload</span> Publish Local-Only to Community Hub';

                if (result.success) {
                    await progress.succeed(result.queued
                        ? 'Upload queued and will publish automatically.'
                        : `${result.count} infographic${result.count === 1 ? '' : 's'} published to the Community Hub.`);
                    alert(result.queued
                        ? `⏳ ${result.count} item${result.count > 1 ? 's' : ''} safely queued for upload. They will publish automatically when GitHub is available.`
                        : `✅ ${result.count} item${result.count > 1 ? 's' : ''} published to the Community Hub in one shot!`);
                } else {
                    await progress.fail(result.message);
                    alert(`Failed to export items: ${result.message}`);
                }
            } catch (err) {
                console.error('Export error:', err);
                exportBtn.disabled = false;
                exportBtn.innerHTML = '<span class="material-symbols-rounded">cloud_upload</span> Publish Local-Only to Community Hub';
                await progress.fail(err.message);
                alert('An error occurred during export. Please try again.');
            } finally {
                progress.close();
            }
        });
    }

    // Upload all local-only items, or the checked subset, directly to the
    // established server library. This bypasses Community Hub entirely.
    if (uploadServerBtn) {
        uploadServerBtn.addEventListener('click', async () => {
            if (currentDifferences.localOnly.length === 0) {
                alert('No local-only items to upload.');
                return;
            }

            const checked = document.querySelectorAll('.local-only-checkbox:checked');
            const selectedIndexes = Array.from(checked).map(box => Number(box.dataset.index));
            const itemsToUpload = selectedIndexes.length
                ? selectedIndexes.map(index => currentDifferences.localOnly[index]).filter(Boolean)
                : currentDifferences.localOnly;

            if (!itemsToUpload.length) return;
            if (!confirm(`Upload ${itemsToUpload.length} infographic${itemsToUpload.length === 1 ? '' : 's'} directly to the server library? They will not be sent through the Community Hub.`)) return;

            const original = uploadServerBtn.innerHTML;
            uploadServerBtn.disabled = true;
            uploadServerBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span> Uploading to Server...';
            const progress = showUploadProgress('Server Library', itemsToUpload.length);
            try {
                const result = await uploadItemsToServerLibrary(itemsToUpload);
                if (!result.success) throw new Error(result.message || 'Server upload failed.');
                await progress.succeed(`${result.count} infographic${result.count === 1 ? '' : 's'} uploaded to the server library.`);
                alert(`✅ ${result.count} infographic${result.count === 1 ? '' : 's'} uploaded to the server library.`);
                await comparLibraries();
            } catch (err) {
                console.error('Server library upload error:', err);
                await progress.fail(err.message);
                alert(`Server upload failed: ${err.message}`);
            } finally {
                progress.close();
                uploadServerBtn.disabled = false;
                uploadServerBtn.innerHTML = original;
            }
        });
    }
}

/* FTP Server Control Panel */
function setupFTPServer() {
    const ftpBtn = document.getElementById('ftp-btn');
    const ftpModal = document.getElementById('ftp-modal');
    const closeFtpBtn = document.getElementById('close-ftp-modal-btn');

    if (!ftpBtn || !ftpModal) return;

    if (window.OphthalmicPortable || isCapacitorNativeApp()) {
        ftpBtn.style.display = 'none';
        return;
    }

    ftpBtn.addEventListener('click', () => {
        ftpModal.classList.add('active');
        updateFTPStatus();
    });

    if (closeFtpBtn) {
        closeFtpBtn.addEventListener('click', () => {
            ftpModal.classList.remove('active');
        });
    }

    ftpModal.addEventListener('click', (e) => {
        if (e.target === ftpModal) {
            ftpModal.classList.remove('active');
        }
    });

    // Start/Stop FTP server
    const startFtpBtn = document.getElementById('start-ftp-btn');
    const stopFtpBtn = document.getElementById('stop-ftp-btn');

    if (startFtpBtn) {
        startFtpBtn.addEventListener('click', async () => {
            try {
                const response = await safeFetch('api/ftp/start', { method: 'POST' });
                const result = await response.json();
                if (result.success) {
                    alert(`FTP Server started on port ${result.port}`);
                    updateFTPStatus();
                } else {
                    alert('Failed to start FTP server: ' + result.error);
                }
            } catch (err) {
                alert('FTP server is unavailable. Start the local backend with: npm start');
            }
        });
    }

    if (stopFtpBtn) {
        stopFtpBtn.addEventListener('click', async () => {
            try {
                const response = await safeFetch('api/ftp/stop', { method: 'POST' });
                const result = await response.json();
                if (result.success) {
                    alert('FTP Server stopped');
                    updateFTPStatus();
                }
            } catch (err) {
                console.error('Failed to stop FTP server:', err);
            }
        });
    }

    async function updateFTPStatus() {
        const statusEl = document.getElementById('ftp-status');
        if (!statusEl) return;

        try {
            const response = await safeFetch('api/ftp/status');
            const result = await response.json();

            if (result.running) {
                statusEl.innerHTML = `
                    <div class="ftp-status-badge running">
                        <span class="material-symbols-rounded">cloud_done</span>
                        Running on port ${result.port}
                    </div>
                    <p class="ftp-info">Connect with any FTP client using:</p>
                    <code>ftp://${result.host || 'your-ip'}:${result.port}</code>
                    <p class="ftp-info">Username: <strong>${escapeHtml(result.username || '(see server console)')}</strong></p>
                    <p class="ftp-info">Password: <strong>${escapeHtml(result.password || '(see server console)')}</strong></p>
                    <p class="ftp-info">Access is read-only and limited to the library folder.</p>
                `;
            } else {
                statusEl.innerHTML = `
                    <div class="ftp-status-badge stopped">
                        <span class="material-symbols-rounded">cloud_off</span>
                        Not Running
                    </div>
                    <p class="ftp-info">Start the FTP server to allow remote users to access the knowledge base.</p>
                `;
            }
        } catch (err) {
            statusEl.innerHTML = `
                <div class="ftp-status-badge error">
                    <span class="material-symbols-rounded">error</span>
                    Backend Not Available
                </div>
                <p class="ftp-info">To enable FTP server functionality, start the Node.js backend:</p>
                <code>node server.js</code>
            `;
        }
    }
}

// Initial Listeners consolidated below

let currentInfographicData = null;

document.addEventListener('DOMContentLoaded', async () => {
    // Render the durable day-scoped count immediately; the IndexedDB-backed
    // library load below reconciles it with the authoritative saved records.
    restoreTodayInfographicBadge();
    await initGeminiApiKeys();
    initGenerationSourceSelector();
    initHuggingFaceAutoModel();
    initTopicDefault();
    await initLibraryCache();
    refreshPublishedRadar().catch(error => console.info('Using the saved Radar edition.', error.message));
    // Permanently repair older saved records once, so their next render,
    // presentation, and export all use reliable symbols and clean text.
    const initialLibrary = getLibraryCache();
    if (healSavedInfographicLibrary(initialLibrary)) {
        await saveLibraryToIDB(initialLibrary);
        console.log('[Library Migration] Repaired malformed infographic content and obsolete web images.');
    }
    updateTodayInfographicBadge(initialLibrary);
    // Reconcile every saved local infographic when the app opens, and resume a
    // paused sync as soon as the connection returns.
    syncLibraryToServer({ immediate: true });
    window.addEventListener('online', () => syncLibraryToServer({ immediate: true }));
    // ── Migration: purge legacy kanskiImages blobs from localStorage ──
    try {
        const lib = getLibraryCache();
        let cleaned = false;
        lib.forEach(item => {
            if (item.kanskiImages) {
                // Convert old format to lightweight meta (no imgUrl)
                if (!item.kanskiMeta) {
                    item.kanskiMeta = item.kanskiImages.map(img => ({
                        pageNum: img.pageNum,
                        keywords: img.keywords || []
                    }));
                }
                delete item.kanskiImages;
                cleaned = true;
            }
            if (item.data && item.data.kanskiImages) {
                delete item.data.kanskiImages;
                cleaned = true;
            }
        });
        if (cleaned) {
            saveLibraryToIDB(lib);
            console.log('[Kanski Migration] Purged legacy kanskiImages blobs from localStorage');
        }
    } catch (err) {
        console.warn('[Kanski Migration] Error during cleanup:', err);
    }

    setupPrintButton();
    setupPosterButton();
    setupKnowledgeBase();
    setupSyncStatus();
    setupFTPServer();
    setupCopyToNotes();
});

/* Copy Highlighted Text to Notes App (with iOS Safari support) */
function setupCopyToNotes() {
    const outputContainer = document.getElementById('output-container');
    if (!outputContainer) return;

    // Create floating button
    const floatingBtn = document.createElement('div');
    floatingBtn.id = 'copy-to-notes-btn';
    floatingBtn.className = 'copy-to-notes-floating';
    floatingBtn.innerHTML = `
        <span class="material-symbols-rounded">note_add</span>
        <span class="btn-label">Copy to Notes</span>
    `;
    floatingBtn.style.display = 'none';
    document.body.appendChild(floatingBtn);

    let currentSelection = '';
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    /**
     * iOS-compatible clipboard write.
     * navigator.clipboard.writeText() often fails on iOS Safari because
     * it requires the call to be within a direct user-gesture stack frame.
     * This fallback uses a temporary textarea + execCommand('copy').
     */
    function copyToClipboardFallback(text) {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
        document.body.appendChild(textarea);

        if (isIOS) {
            // iOS requires setSelectionRange, not select()
            textarea.contentEditable = true;
            textarea.readOnly = false;
            const range = document.createRange();
            range.selectNodeContents(textarea);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            textarea.setSelectionRange(0, text.length);
        } else {
            textarea.select();
        }

        let success = false;
        try {
            success = document.execCommand('copy');
        } catch (e) {
            console.warn('[CopyToNotes] execCommand fallback failed:', e);
        }
        document.body.removeChild(textarea);
        return success;
    }

    /**
     * Show the floating "Copy to Notes" button near the current selection.
     */
    function showButtonForSelection() {
        const selection = window.getSelection();
        const selectedText = selection ? selection.toString().trim() : '';

        if (selectedText.length > 5) {
            // Check if selection is within the output container
            if (selection.rangeCount > 0) {
                const range = selection.getRangeAt(0);
                const container = range.commonAncestorContainer;
                const node = container.nodeType === 3 ? container.parentNode : container;
                if (!outputContainer.contains(node)) {
                    floatingBtn.style.display = 'none';
                    return;
                }
            }

            currentSelection = selectedText;

            // Position the button near the selection
            const range = selection.getRangeAt(0);
            const rect = range.getBoundingClientRect();

            floatingBtn.style.top = (rect.bottom + window.scrollY + 10) + 'px';
            floatingBtn.style.left = Math.max(10,
                rect.left + window.scrollX + (rect.width / 2) - 70
            ) + 'px';
            floatingBtn.style.display = 'flex';
        } else {
            floatingBtn.style.display = 'none';
        }
    }

    // ── Desktop: mouseup ──
    document.addEventListener('mouseup', (e) => {
        if (!outputContainer.contains(e.target)) {
            floatingBtn.style.display = 'none';
            return;
        }
        // Small delay for the selection to settle
        setTimeout(showButtonForSelection, 50);
    });

    // ── iOS/Mobile: selectionchange (debounced) ──
    // This event fires when the text selection changes on iOS Safari
    let selectionChangeTimer = null;
    document.addEventListener('selectionchange', () => {
        clearTimeout(selectionChangeTimer);
        selectionChangeTimer = setTimeout(showButtonForSelection, 300);
    });

    // ── Mobile: touchend — detect when a touch selection finishes ──
    document.addEventListener('touchend', (e) => {
        // Give iOS time to finalize the selection after touch
        setTimeout(showButtonForSelection, 400);
    });

    // Hide button when clicking/tapping elsewhere
    document.addEventListener('mousedown', (e) => {
        if (!floatingBtn.contains(e.target)) {
            setTimeout(() => {
                if (!floatingBtn.matches(':hover')) {
                    floatingBtn.style.display = 'none';
                }
            }, 200);
        }
    });

    // ── Handle button tap: use BOTH click and touchstart for iOS reliability ──
    function handleCopyAction(e) {
        e.preventDefault();
        e.stopPropagation();
        if (!currentSelection) return;

        const noteContent = `📚 FRCS Picky Notes\n${new Date().toLocaleString()}\n\n${currentSelection}`;

        // ── Auto-save to Sticky Notes (always works, no permission needed) ──
        saveStickyNote(currentSelection);

        // ── Try clipboard copy ──
        let copied = false;

        // Attempt 1: Modern Clipboard API (works on desktop, sometimes iOS)
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(noteContent).then(() => {
                showCopySuccess();
            }).catch(() => {
                // Attempt 2: execCommand fallback (reliable on iOS Safari)
                copied = copyToClipboardFallback(noteContent);
                showCopySuccess(copied);
            });
            return; // async path
        }

        // Attempt 2: execCommand fallback directly
        copied = copyToClipboardFallback(noteContent);
        showCopySuccess(copied);
    }

    function showCopySuccess(clipboardOk = true) {
        const originalHTML = floatingBtn.innerHTML;
        floatingBtn.innerHTML = `
            <span class="material-symbols-rounded">check</span>
            <span class="btn-label">${clipboardOk !== false ? 'Copied & Saved!' : 'Saved to Notes!'}</span>
        `;
        floatingBtn.classList.add('success');

        setTimeout(() => {
            floatingBtn.innerHTML = originalHTML;
            floatingBtn.classList.remove('success');
            floatingBtn.style.display = 'none';
        }, 2000);
    }

    floatingBtn.addEventListener('click', handleCopyAction);
    floatingBtn.addEventListener('touchstart', handleCopyAction, { passive: false });
}

/* ========================================
   STICKY NOTES — auto-saves copied text
   from infographics for later review
   ======================================== */

const STICKY_NOTES_KEY = 'ophthalmic_sticky_notes';

function saveStickyNote(text) {
    if (!text || text.trim().length < 3) return;
    try {
        const notes = JSON.parse(localStorage.getItem(STICKY_NOTES_KEY) || '[]');
        const infographicTitle = currentInfographicData ? currentInfographicData.title : 'Unknown';
        notes.unshift({
            id: Date.now(),
            text: text.trim(),
            source: infographicTitle,
            createdAt: new Date().toISOString()
        });
        // Keep max 10000 notes
        if (notes.length > 10000) notes.length = 10000;
        localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(notes));
        // Update badge count
        updateStickyNotesBadge();
    } catch (err) {
        console.error('Failed to save sticky note:', err);
    }
}

function updateStickyNotesBadge() {
    const btn = document.getElementById('sticky-notes-btn');
    if (!btn) return;
    try {
        const notes = JSON.parse(localStorage.getItem(STICKY_NOTES_KEY) || '[]');
        let badge = btn.querySelector('.sticky-badge');
        if (notes.length > 0) {
            if (!badge) {
                badge = document.createElement('span');
                badge.className = 'sticky-badge';
                badge.style.cssText = 'position: absolute; top: 2px; right: 2px; background: #ef4444; color: white; font-size: 0.6rem; font-weight: 700; min-width: 16px; height: 16px; border-radius: 8px; display: flex; align-items: center; justify-content: center; padding: 0 3px;';
                btn.style.position = 'relative';
                btn.appendChild(badge);
            }
            badge.textContent = notes.length > 99 ? '99+' : notes.length;
        } else if (badge) {
            badge.remove();
        }
    } catch { /* ignore */ }
}

function setupStickyNotes() {
    const stickyBtn = document.getElementById('sticky-notes-btn');
    if (!stickyBtn) return;

    // Show badge on load
    updateStickyNotesBadge();

    let stickySelectionMode = false;
    let stickySelectedIds = new Set();

    // Sticky notes colors for visual variety
    const STICKY_COLORS = [
        { bg: '#fef9c3', border: '#fde047', accent: '#854d0e' },
        { bg: '#dbeafe', border: '#93c5fd', accent: '#1e40af' },
        { bg: '#dcfce7', border: '#86efac', accent: '#166534' },
        { bg: '#fce7f3', border: '#f9a8d4', accent: '#9d174d' },
        { bg: '#e0e7ff', border: '#a5b4fc', accent: '#3730a3' },
        { bg: '#fef3c7', border: '#fcd34d', accent: '#92400e' },
        { bg: '#f3e8ff', border: '#d8b4fe', accent: '#6b21a8' },
        { bg: '#ecfeff', border: '#67e8f9', accent: '#155e75' },
    ];

    stickyBtn.addEventListener('click', () => {
        const notes = JSON.parse(localStorage.getItem(STICKY_NOTES_KEY) || '[]');

        // Create or reuse modal
        let modal = document.getElementById('sticky-notes-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'sticky-notes-modal';
            modal.className = 'modal-overlay';
            modal.innerHTML = `
                <div class="modal-content modal-lg" style="border: 2px solid #fbbf24; max-width: 95%; width: 1200px;">
                    <div class="modal-header" style="background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); color: white;">
                        <h2 style="display: flex; align-items: center; gap: 8px;">
                            <span class="material-symbols-rounded">sticky_note_2</span>
                            Sticky Notes
                        </h2>
                        <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
                            <button id="sticky-upload-pool-btn" class="icon-btn-ghost" style="color: white; display: flex; align-items: center; gap: 4px; padding: 6px 12px; border: 1px solid rgba(255,255,255,0.4); border-radius: 6px; font-size: 0.8rem; font-weight: 600;" title="Upload to Common Pool">
                                <span class="material-symbols-rounded" style="font-size: 1rem;">cloud_upload</span>
                                Share to Pool
                            </button>
                            <button id="sticky-download-pool-btn" class="icon-btn-ghost" style="color: white; display: flex; align-items: center; gap: 4px; padding: 6px 12px; border: 1px solid rgba(255,255,255,0.4); border-radius: 6px; font-size: 0.8rem; font-weight: 600;" title="Download from Common Pool">
                                <span class="material-symbols-rounded" style="font-size: 1rem;">cloud_download</span>
                                Download Pool
                            </button>
                            <button id="sticky-select-merge-btn" class="icon-btn-ghost" style="color: white; display: flex; align-items: center; gap: 4px; padding: 6px 12px; border: 1px solid rgba(255,255,255,0.4); border-radius: 6px; font-size: 0.8rem; font-weight: 600; background: ${stickySelectionMode ? 'rgba(255,255,255,0.35)' : 'transparent'};" title="Select notes to merge">
                                <span class="material-symbols-rounded" style="font-size: 1rem;">checklist</span>
                                ${stickySelectionMode ? 'Cancel' : 'Select & Merge'}
                            </button>
                            <button id="sticky-clear-all-btn" class="icon-btn-ghost" style="color: white; display: flex; align-items: center; gap: 4px; padding: 6px 12px; border: 1px solid rgba(255,255,255,0.4); border-radius: 6px; font-size: 0.8rem; font-weight: 600;" title="Delete all sticky notes">
                                <span class="material-symbols-rounded" style="font-size: 1rem;">delete_sweep</span>
                                Clear All
                            </button>
                            <button id="sticky-export-btn" class="icon-btn-ghost" style="color: white; display: flex; align-items: center; gap: 4px; padding: 6px 12px; border: 1px solid rgba(255,255,255,0.4); border-radius: 6px; font-size: 0.8rem; font-weight: 600;" title="Copy all notes to clipboard">
                                <span class="material-symbols-rounded" style="font-size: 1rem;">content_copy</span>
                                Copy All
                            </button>
                            <button id="close-sticky-modal" class="icon-btn-ghost" style="color: white;">
                                <span class="material-symbols-rounded">close</span>
                            </button>
                        </div>
                    </div>
                    <div style="background: #fef3c7; border-bottom: 1px solid #fde68a; padding: 1rem;">
                        <textarea id="sticky-paste-area" placeholder="Paste study notes here to add them to your workspace..." style="width: 100%; height: 60px; padding: 10px; border-radius: 8px; border: 1px solid #fbbf24; resize: vertical; font-size: 0.95rem; line-height: 1.5; color: #92400e; background: white; margin-bottom: 8px;"></textarea>
                        <div style="display: flex; justify-content: flex-end;">
                            <button id="sticky-add-pasted-btn" style="background: #d97706; color: white; border: none; padding: 6px 16px; border-radius: 6px; font-weight: 600; cursor: pointer; display: flex; align-items: center; gap: 6px; transition: background 0.2s; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                                <span class="material-symbols-rounded" style="font-size: 1.1rem;">add</span> Add to Notes
                            </button>
                        </div>
                    </div>
                    <div class="modal-body" id="sticky-modal-body" style="max-height: 60vh; overflow-y: auto; padding: 1rem; background: #fffbeb;"></div>
                </div>
            `;
            document.body.appendChild(modal);

            modal.querySelector('#close-sticky-modal').addEventListener('click', () => {
                modal.classList.remove('active');
            });
            modal.addEventListener('click', (e) => {
                if (e.target === modal) modal.classList.remove('active');
            });
        }

        const body = modal.querySelector('#sticky-modal-body');

        if (notes.length === 0) {
            body.innerHTML = `
                <div style="text-align: center; padding: 3rem 1rem; color: #92400e;">
                    <span class="material-symbols-rounded" style="font-size: 4rem; opacity: 0.4;">sticky_note_2</span>
                    <h3 style="margin: 1rem 0 0.5rem;">No Sticky Notes Yet</h3>
                    <p style="color: #a16207; font-size: 0.9rem;">Select and copy text from any infographic — it will automatically appear here for review.</p>
                </div>
            `;
        } else {
            body.innerHTML = `
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 1rem; flex-wrap: wrap; gap: 0.5rem;">
                    <p style="margin: 0; font-weight: 600; color: #92400e;">
                        ${notes.length} note${notes.length !== 1 ? 's' : ''} saved
                    </p>
                    <input id="sticky-search" type="text" placeholder="Search notes..." 
                        style="padding: 6px 12px; border: 1px solid #fde047; border-radius: 6px; font-size: 0.85rem; min-width: 200px; background: white;">
                </div>
                ${stickySelectionMode ? `
                <div id="sticky-merge-bar" style="display: flex; align-items: center; gap: 10px; padding: 0.75rem 1rem; background: linear-gradient(135deg, #0ea5e9, #0284c7); border-radius: 10px; margin-bottom: 0.75rem;">
                    <span style="color: white; font-size: 0.9rem; font-weight: 600;" id="sticky-merge-count">0 selected</span>
                    <button id="sticky-select-all-notes-btn" style="background: rgba(255,255,255,0.2); color: white; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: 600; font-size: 0.8rem; display: flex; align-items: center; gap: 4px;">
                        <span class="material-symbols-rounded" style="font-size: 1rem;">select_all</span> Select All
                    </button>
                    <button id="sticky-do-merge-btn" style="background: white; color: #0284c7; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: 700; font-size: 0.85rem; display: flex; align-items: center; gap: 4px; opacity: 0.5; pointer-events: none;">
                        <span class="material-symbols-rounded" style="font-size: 1rem;">merge</span> Merge Selected
                    </button>
                </div>
                ` : ''}
                <div id="sticky-notes-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 0.75rem;">
                    ${notes.map((note, idx) => {
                const color = STICKY_COLORS[idx % STICKY_COLORS.length];
                const date = new Date(note.createdAt);
                const timeStr = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }) + ' ' + date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
                const isSelected = stickySelectedIds.has(String(note.id));
                return `
                        <div class="sticky-note-card" data-note-id="${note.id}" data-searchable="${note.text.toLowerCase()} ${(note.source || '').toLowerCase()}"
                            style="background: ${color.bg}; border: ${isSelected ? '2px solid #0ea5e9' : '1px solid ' + color.border}; border-radius: 8px; padding: 0.75rem; position: relative; box-shadow: ${isSelected ? '0 0 0 2px rgba(14,165,233,0.3)' : '2px 2px 8px rgba(0,0,0,0.06)'}; transition: transform 0.15s, border 0.15s, box-shadow 0.15s; cursor: ${stickySelectionMode ? 'pointer' : 'default'};">
                            <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.4rem;">
                                <div style="display: flex; align-items: center; gap: 6px;">
                                    ${stickySelectionMode ? `<input type="checkbox" class="sticky-select-cb" data-note-id="${note.id}" ${isSelected ? 'checked' : ''} style="width: 16px; height: 16px; cursor: pointer; accent-color: #0ea5e9;">` : ''}
                                    <span style="font-size: 0.7rem; color: ${color.accent}; font-weight: 600; opacity: 0.7;">${timeStr}</span>
                                </div>
                                <div style="display: flex; gap: 2px;">
                                    <button class="sticky-edit-btn" data-note-id="${note.id}" title="Edit note"
                                        style="background: none; border: none; cursor: pointer; padding: 2px; color: #10b981; opacity: 0.8; transition: opacity 0.15s;">
                                        <span class="material-symbols-rounded" style="font-size: 1.1rem;">edit</span>
                                    </button>
                                    <button class="sticky-generate-btn" data-note-id="${note.id}" title="Generate Infographic from this note"
                                        style="background: none; border: none; cursor: pointer; padding: 2px; color: #2563eb; opacity: 0.8; transition: opacity 0.15s;">
                                        <span class="material-symbols-rounded" style="font-size: 1.1rem;">auto_awesome</span>
                                    </button>
                                    <button class="sticky-copy-btn" data-note-id="${note.id}" title="Copy to clipboard"
                                        style="background: none; border: none; cursor: pointer; padding: 2px; color: ${color.accent}; opacity: 0.6; transition: opacity 0.15s;">
                                        <span class="material-symbols-rounded" style="font-size: 1rem;">content_copy</span>
                                    </button>
                                    <button class="sticky-delete-btn" data-note-id="${note.id}" title="Delete note"
                                        style="background: none; border: none; cursor: pointer; padding: 2px; color: #ef4444; opacity: 0.6; transition: opacity 0.15s;">
                                        <span class="material-symbols-rounded" style="font-size: 1rem;">close</span>
                                    </button>
                                </div>
                            </div>
                            <div class="sticky-note-text" style="font-size: 0.85rem; color: #1e293b; line-height: 1.5; white-space: pre-wrap; word-break: break-word; max-height: 300px; overflow-y: auto;">${escapeHtml(note.text)}</div>
                            ${note.source ? `
                                <div style="margin-top: 0.5rem; font-size: 0.7rem; color: ${color.accent}; opacity: 0.7; display: flex; align-items: center; gap: 3px;">
                                    <span class="material-symbols-rounded" style="font-size: 0.8rem;">description</span>
                                    ${escapeHtml(note.source.substring(0, 50))}${note.source.length > 50 ? '...' : ''}
                                </div>
                            ` : ''}
                        </div>
                    `}).join('')}
                </div>
            `;

            // Search filter
            const searchInput = body.querySelector('#sticky-search');
            if (searchInput) {
                searchInput.addEventListener('input', (e) => {
                    const q = e.target.value.toLowerCase().trim();
                    body.querySelectorAll('.sticky-note-card').forEach(card => {
                        if (!q || card.dataset.searchable.includes(q)) {
                            card.style.display = '';
                        } else {
                            card.style.display = 'none';
                        }
                    });
                });
            }

            // Individual copy buttons
            body.querySelectorAll('.sticky-copy-btn').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const noteId = btn.dataset.noteId; // could be string or num
                    const note = notes.find(n => n.id == noteId);
                    if (note) {
                        try {
                            await navigator.clipboard.writeText(note.text);
                            btn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">check</span>';
                            setTimeout(() => {
                                btn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">content_copy</span>';
                            }, 1500);
                        } catch { /* ignore */ }
                    }
                });
            });

            // Individual edit buttons
            body.querySelectorAll('.sticky-edit-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const noteId = btn.dataset.noteId;
                    const card = btn.closest('.sticky-note-card');
                    const textEl = card.querySelector('.sticky-note-text');
                    const isEditing = textEl.isContentEditable;

                    if (!isEditing) {
                        textEl.contentEditable = "true";
                        textEl.style.border = "1px solid #fbbf24";
                        textEl.style.padding = "4px";
                        textEl.style.borderRadius = "4px";
                        textEl.style.backgroundColor = "rgba(255, 255, 255, 0.5)";
                        textEl.focus();
                        btn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1.1rem;">save</span>';
                        btn.title = "Save note";
                    } else {
                        textEl.contentEditable = "false";
                        textEl.style.border = "none";
                        textEl.style.padding = "0";
                        textEl.style.backgroundColor = "transparent";
                        btn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1.1rem;">edit</span>';
                        btn.title = "Edit note";

                        // Save the changes
                        const updatedText = textEl.textContent || textEl.innerText;

                        const noteIndex = notes.findIndex(n => n.id == noteId);
                        if (noteIndex !== -1) {
                            notes[noteIndex].text = updatedText;
                            localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(notes));
                        }
                    }
                });
            });

            // Individual generate buttons
            body.querySelectorAll('.sticky-generate-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const noteId = btn.dataset.noteId;
                    const note = notes.find(n => n.id == noteId);
                    if (note) {
                        const inputArea = document.getElementById('topic-input');
                        if (inputArea) {
                            inputArea.value = note.text;
                            modal.classList.remove('active');
                            setTimeout(() => {
                                const generateBtn = document.getElementById('generate-btn');
                                if (generateBtn) generateBtn.click();
                            }, 500); // Wait for modal transition before generating
                        }
                    }
                });
            });

            // Individual delete buttons
            body.querySelectorAll('.sticky-delete-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const noteId = btn.dataset.noteId;
                    const idx = notes.findIndex(n => n.id == noteId);
                    if (idx !== -1) {
                        // Add to tombstone so it never comes back via sync/pool import
                        addToTombstone(notes[idx].text);
                        // Also remove from NLM notes store
                        notes.splice(idx, 1);
                        localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(notes));
                    }
                    updateStickyNotesBadge();
                    // Remove the card from DOM
                    const card = btn.closest('.sticky-note-card');
                    if (card) {
                        card.style.transition = 'opacity 0.3s, transform 0.3s';
                        card.style.opacity = '0';
                        card.style.transform = 'scale(0.9)';
                        setTimeout(() => card.remove(), 300);
                    }
                    // Update count
                    const countEl = body.querySelector('p');
                    if (countEl) {
                        countEl.textContent = `${notes.length} note${notes.length !== 1 ? 's' : ''} saved`;
                    }
                });
            });

            // Selection mode: clicking a card toggles its selection
            if (stickySelectionMode) {
                const updateMergeBar = () => {
                    const countEl = body.querySelector('#sticky-merge-count');
                    const mergeBtn = body.querySelector('#sticky-do-merge-btn');
                    if (countEl) countEl.textContent = `${stickySelectedIds.size} selected`;
                    if (mergeBtn) {
                        const canMerge = stickySelectedIds.size >= 2;
                        mergeBtn.style.opacity = canMerge ? '1' : '0.5';
                        mergeBtn.style.pointerEvents = canMerge ? 'auto' : 'none';
                    }
                };

                body.querySelectorAll('.sticky-note-card').forEach(card => {
                    card.addEventListener('click', (e) => {
                        if (e.target.closest('.sticky-delete-btn') || e.target.closest('.sticky-copy-btn') ||
                            e.target.closest('.sticky-edit-btn') || e.target.closest('.sticky-generate-btn')) return;
                        const noteId = String(card.dataset.noteId);
                        const cb = card.querySelector('.sticky-select-cb');
                        if (stickySelectedIds.has(noteId)) {
                            stickySelectedIds.delete(noteId);
                            if (cb) cb.checked = false;
                            card.style.border = '1px solid ' + (STICKY_COLORS[0].border);
                            card.style.boxShadow = '2px 2px 8px rgba(0,0,0,0.06)';
                        } else {
                            stickySelectedIds.add(noteId);
                            if (cb) cb.checked = true;
                            card.style.border = '2px solid #0ea5e9';
                            card.style.boxShadow = '0 0 0 2px rgba(14,165,233,0.3)';
                        }
                        updateMergeBar();
                    });
                });

                body.querySelectorAll('.sticky-select-cb').forEach(cb => {
                    cb.addEventListener('change', (e) => {
                        e.stopPropagation();
                        const noteId = String(cb.dataset.noteId);
                        if (cb.checked) {
                            stickySelectedIds.add(noteId);
                        } else {
                            stickySelectedIds.delete(noteId);
                        }
                        const card = cb.closest('.sticky-note-card');
                        if (card) {
                            card.style.border = cb.checked ? '2px solid #0ea5e9' : '1px solid ' + STICKY_COLORS[0].border;
                            card.style.boxShadow = cb.checked ? '0 0 0 2px rgba(14,165,233,0.3)' : '2px 2px 8px rgba(0,0,0,0.06)';
                        }
                        updateMergeBar();
                    });
                });

                // Select All
                const selectAllNotesBtn = body.querySelector('#sticky-select-all-notes-btn');
                if (selectAllNotesBtn) {
                    selectAllNotesBtn.addEventListener('click', () => {
                        notes.forEach(n => stickySelectedIds.add(String(n.id)));
                        body.querySelectorAll('.sticky-select-cb').forEach(cb => { cb.checked = true; });
                        body.querySelectorAll('.sticky-note-card').forEach(card => {
                            card.style.border = '2px solid #0ea5e9';
                            card.style.boxShadow = '0 0 0 2px rgba(14,165,233,0.3)';
                        });
                        updateMergeBar();
                    });
                }

                // Merge Selected
                const doMergeBtn = body.querySelector('#sticky-do-merge-btn');
                if (doMergeBtn) {
                    doMergeBtn.addEventListener('click', () => {
                        if (stickySelectedIds.size < 2) return;

                        const selectedNotes = notes.filter(n => stickySelectedIds.has(String(n.id)));

                        // Deduplicate: collect unique lines across all selected notes
                        const seenLines = new Set();
                        const mergedLines = [];
                        for (const note of selectedNotes) {
                            const lines = note.text.split('\n');
                            for (const line of lines) {
                                const trimmed = line.trim();
                                if (!trimmed) continue;
                                const key = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
                                if (key && seenLines.has(key)) continue;
                                if (key) seenLines.add(key);
                                mergedLines.push(trimmed);
                            }
                        }

                        const mergedText = mergedLines.join('\n');
                        const sources = [...new Set(selectedNotes.map(n => n.source).filter(Boolean))].join(', ');

                        const newNote = {
                            id: Date.now().toString(),
                            text: mergedText,
                            source: sources ? `Merged: ${sources}` : 'Merged Notes',
                            createdAt: new Date().toISOString()
                        };

                        // Remove originals
                        const idsToRemove = new Set(stickySelectedIds);
                        const updatedNotes = notes.filter(n => !idsToRemove.has(String(n.id)));
                        updatedNotes.unshift(newNote);

                        // Replace notes array in-place
                        notes.length = 0;
                        updatedNotes.forEach(n => notes.push(n));

                        localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(notes));
                        updateStickyNotesBadge();

                        stickySelectionMode = false;
                        stickySelectedIds.clear();

                        // Reload UI
                        modal.classList.remove('active');
                        setTimeout(() => stickyBtn.click(), 50);

                        alert(`Merged ${selectedNotes.length} notes into one (${mergedLines.length} unique lines).`);
                    });
                }

                updateMergeBar();
            }
        }

        // Select & Merge toggle
        const selectMergeBtn = modal.querySelector('#sticky-select-merge-btn');
        if (selectMergeBtn) {
            selectMergeBtn.onclick = () => {
                stickySelectionMode = !stickySelectionMode;
                if (!stickySelectionMode) stickySelectedIds.clear();
                modal.classList.remove('active');
                setTimeout(() => stickyBtn.click(), 50);
            };
        }

        // Clear All button
        const clearBtn = modal.querySelector('#sticky-clear-all-btn');
        clearBtn.onclick = () => {
            if (notes.length === 0) return;
            if (!confirm(`Delete all ${notes.length} sticky notes?`)) return;
            notes.length = 0;
            localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(notes));
            updateStickyNotesBadge();
            body.innerHTML = `
                <div style="text-align: center; padding: 3rem 1rem; color: #92400e;">
                    <span class="material-symbols-rounded" style="font-size: 4rem; opacity: 0.4;">sticky_note_2</span>
                    <h3 style="margin: 1rem 0 0.5rem;">All Notes Cleared</h3>
                </div>
            `;
        };

        // Copy All button
        const exportBtn = modal.querySelector('#sticky-export-btn');
        exportBtn.onclick = async () => {
            if (notes.length === 0) return;
            const allText = notes.map((n, i) => {
                const date = new Date(n.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
                return `--- Note ${i + 1} (${date}) ---\nSource: ${n.source || 'Unknown'}\n\n${n.text}`;
            }).join('\n\n');
            try {
                await navigator.clipboard.writeText(`📚 FRCS Picky Sticky Notes\nExported: ${new Date().toLocaleDateString()}\n${notes.length} notes\n\n${allText}`);
                exportBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">check</span> Copied!';
                setTimeout(() => {
                    exportBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">content_copy</span> Copy All';
                }, 2000);
            } catch {
                alert('Failed to copy. Please try again.');
            }
        };

        // Network / Pool buttons
        const uploadPoolBtn = modal.querySelector('#sticky-upload-pool-btn');
        const downloadPoolBtn = modal.querySelector('#sticky-download-pool-btn');

        if (uploadPoolBtn) {
            uploadPoolBtn.disabled = false;
            uploadPoolBtn.style.opacity = '1';
            uploadPoolBtn.style.cursor = 'pointer';
            uploadPoolBtn.title = 'Publish your sticky notes to the common shared pool';
            uploadPoolBtn.onclick = async () => {
                if (notes.length === 0) {
                    alert('You have no sticky notes to share yet.');
                    return;
                }
                if (!confirm(`Publish all ${notes.length} sticky note(s) to the common shared pool? They will be visible to every visitor.`)) return;

                uploadPoolBtn.style.opacity = '0.6';
                uploadPoolBtn.disabled = true;
                uploadPoolBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">sync</span> Sharing...';

                try {
                    if (typeof window.CommunitySubmissions === 'undefined' || !window.CommunitySubmissions.uploadStickyNotesToPool) {
                        alert('Community module not loaded. Please refresh and try again.');
                    } else {
                        const result = await window.CommunitySubmissions.uploadStickyNotesToPool(notes);
                        if (result.success) {
                            alert(`✅ ${result.message}\n\nShared pool now contains ${result.total} note(s).`);
                        } else {
                            alert(`Failed to publish: ${result.message}`);
                        }
                    }
                } catch (err) {
                    console.error('Sticky pool upload error:', err);
                    alert('Error publishing to the shared pool: ' + err.message);
                } finally {
                    uploadPoolBtn.disabled = false;
                    uploadPoolBtn.style.opacity = '1';
                    uploadPoolBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">cloud_upload</span> Share to Pool';
                }
            };
        }

        if (downloadPoolBtn) {
            downloadPoolBtn.disabled = false;
            downloadPoolBtn.style.opacity = '1';
            downloadPoolBtn.style.cursor = 'pointer';
            downloadPoolBtn.title = 'Download sticky notes from the common shared pool';
            downloadPoolBtn.onclick = async () => {
                downloadPoolBtn.style.opacity = '0.6';
                downloadPoolBtn.disabled = true;
                downloadPoolBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">sync</span> Fetching...';

                try {
                    if (typeof window.CommunitySubmissions === 'undefined' || !window.CommunitySubmissions.downloadStickyNotesFromPool) {
                        alert('Community module not loaded. Please refresh and try again.');
                    } else {
                        const result = await window.CommunitySubmissions.downloadStickyNotesFromPool();
                        if (!result.success) {
                            alert(`Failed to download: ${result.message}`);
                        } else {
                            const pooledNotes = result.notes || [];
                            const existingSigs = new Set(notes.map(n => String(n.text || '').trim().toLowerCase().replace(/\s+/g, ' ')));
                            let addedCount = 0;

                            for (const poolNote of pooledNotes) {
                                const sig = String(poolNote.text || '').trim().toLowerCase().replace(/\s+/g, ' ');
                                if (!sig || existingSigs.has(sig)) continue;
                                existingSigs.add(sig);
                                notes.unshift({
                                    id: 'pool_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 8),
                                    text: String(poolNote.text),
                                    source: poolNote.source || 'Community Pool',
                                    createdAt: poolNote.createdAt || new Date().toISOString()
                                });
                                addedCount++;
                            }

                            if (addedCount > 0) {
                                localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(notes));
                                updateStickyNotesBadge();
                                modal.classList.remove('active');
                                setTimeout(() => stickyBtn.click(), 50);
                            }
                            alert(addedCount > 0
                                ? `Downloaded ${addedCount} new note(s) from the shared pool (${pooledNotes.length} total in pool).`
                                : 'No new notes to download - your local notes already cover the shared pool.');
                        }
                    }
                } catch (err) {
                    console.error('Sticky pool download error:', err);
                    alert('Failed to download from the shared pool: ' + err.message);
                } finally {
                    downloadPoolBtn.disabled = false;
                    downloadPoolBtn.style.opacity = '1';
                    downloadPoolBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">cloud_download</span> Download Pool';
                }
            };
        }

        // Quick Paste Logic
        const pasteBtn = modal.querySelector('#sticky-add-pasted-btn');
        const pasteArea = modal.querySelector('#sticky-paste-area');
        if (pasteBtn && pasteArea) {
            pasteBtn.onclick = () => {
                let text = pasteArea.value.trim();
                text = text.replace(/<[^>]*>?/gm, ''); // Strip rich HTML formatting
                if (!text) return;
                const newNote = {
                    id: Date.now().toString(),
                    text: text,
                    source: 'Study note import',
                    createdAt: new Date().toISOString()
                };
                notes.unshift(newNote);
                localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(notes));
                updateStickyNotesBadge();
                pasteArea.value = '';
                // Reload UI
                modal.classList.remove('active');
                setTimeout(() => stickyBtn.click(), 50);
            };
        }

        modal.classList.add('active');
    });

    // Sticky notes button does NOT require an infographic to be loaded
    // Override the disabled state for this button
    stickyBtn.disabled = false;

    console.log('Sticky Notes initialized.');
}

function setLoading(isLoading) {
    generateBtn.disabled = isLoading;
    if (isLoading) {
        generateBtn.innerHTML = '<div class="loader-animation" style="width:20px; height:20px; border-width:2px;"></div> Generating...';
        outputContainer.innerHTML = `
            <div class="loading-wrapper">
                <div class="loader-animation"></div>
                <div class="loading-text">Designing your Infographic...</div>
            </div>`;
        outputContainer.classList.remove('empty-state');
    } else {
        generateBtn.innerHTML = 'Generate Infographic';
    }
}

function showGeneratedInfographic(data, newlyGenerated = false) {
    if (newlyGenerated) data.webPhotoConsent = document.getElementById('compose-photos').checked;
    currentInfographicData = data;
    renderInfographic(data);
}

// Ophthalmic Pulse publishes a validated infographic as a regular library data
// object. A DOM event keeps the standalone portal script decoupled from this
// module while still opening the item in the full infographic workspace.
document.addEventListener('ophthalmic:open-infographic', event => {
    const data = event?.detail?.data;
    if (!data || !Array.isArray(data.sections)) {
        showToast('The daily infographic is incomplete. Please wait for the next successful refresh.', 'error');
        return;
    }
    clinicalImages = Array.isArray(data.clinicalImages) ? data.clinicalImages : [];
    showGeneratedInfographic(data);
    window.scrollTo({ top: 0, behavior: 'smooth' });
});

generateBtn.addEventListener('click', async () => {
    if (window.OphthalmicMobileBilling && !window.OphthalmicMobileBilling.requireAccess('generate')) {
        return;
    }

    const openaiKey = openaiKeyInput.value.trim();
    const generationSource = getSelectedGenerationSource();
    const topic = topicInput.value.trim();

    if (generationSource === 'gemini' && !getGeminiApiKeyRotation().length) {
        alert('Please add a Gemini API key or switch Generation Source to Web LLM');
        return;
    }

    if (generationSource === 'openai' && !openaiKey) {
        alert('Please enter an OpenAI API Key or switch Generation Source to Web LLM');
        return;
    }

    if (!topic && uploadedResourcesText.filter(f => f.status === 'success').length === 0) {
        alert('Please enter a topic or upload resource files');
        return;
    }

    const resourcesText = getUploadedResourcesText();
    let combinedInput = topic;

    if (resourcesText) {
        if (topic) {
            combinedInput = `${topic}\n\n=== REFERENCE MATERIALS ===\n\n${resourcesText}`;
        } else {
            combinedInput = resourcesText;
        }
    }

    if (generationSource === 'web-llm') {
        // Generate end-to-end without credentials or manual JSON. A compact
        // Hugging Face model enriches the result when the device can run it;
        // the evidence-first builder guarantees a complete fallback.
        setLoading(true);
        try {
            const hfData = await generateInfographicWithHuggingFace(combinedInput);
            showGeneratedInfographic(hfData, true);
        } catch (hfError) {
            if (document.getElementById('hf-med-file').files[0] || document.getElementById('hf-med-token').value.trim()) {
                const message = hfError.message === 'Choose medgemma-2-e4b-it.litertlm for the browser.' ? hfError.message : 'MedGemma could not finish. Check WebGPU support, model access and available memory, or clear the file and token for compact mode.';
                setHFAutoModelStatus({ state: 'error', message, icon: 'error' });
                showToast(message, 'error');
                document.querySelector('.engine-drawer').open = true;
                return;
            }
            console.error('Compact generation error:', hfError);
            try {
                showToast('The local model is unavailable. Completing with the keyless clinical fallback…', 'warning');
                const fallbackData = await buildKeylessHFMedicalInfographic(combinedInput, '');
                showGeneratedInfographic(fallbackData, true);
            } catch (fallbackError) {
                const message = fallbackError?.message || hfError?.message || 'No configured model could generate this infographic.';
                outputContainer.classList.remove('empty-state');
                outputContainer.innerHTML = `
                    <div class="error-container">
                        <span class="material-symbols-rounded error-icon">error</span>
                        <h3>Generation unavailable</h3>
                        <p>${escapeHtml(message)}</p>
                        <p class="error-hint">Check the connection used for evidence lookup and try again. No key or token is required.</p>
                    </div>`;
                showToast('Automatic keyless generation could not complete.', 'error');
            }
        } finally {
            setLoading(false);
        }
        return;
    }

    setLoading(true);

    try {
        let data;
        if (generationSource === 'openai') {
            try {
                data = await generateInfographicDataOpenAI(openaiKey, combinedInput);
            } catch (openaiErr) {
                console.warn('OpenAI generation failed:', openaiErr.message);
                if (getGeminiApiKeyRotation().length) {
                    console.log('Falling back to Gemini...');
                    showToast('OpenAI failed (' + (openaiErr.message || 'error') + '). Falling back to Gemini...', 'warning');
                    data = await generateInfographicDataWithKeyRotation(combinedInput);
                } else {
                    throw openaiErr;
                }
            }
        } else {
            data = await generateInfographicDataWithKeyRotation(combinedInput);
        }
        if (data && !data.generationPrompt) {
            data.generationPrompt = combinedInput;
        }
        showGeneratedInfographic(data, true);
    } catch (error) {
        if (generationSource === 'gemini' && isGeminiRateLimitError(error)) {
            console.info('Gemini generation paused by the project quota:', getGeminiErrorMessage(error));
        } else if (generationSource === 'gemini' && isGeminiProjectAccessDeniedError(error)) {
            console.info('Gemini generation stopped because Google denied this project access.');
        } else if (generationSource === 'gemini' && isGeminiResponseFormatError(error)) {
            console.info('Gemini generation stopped because the model returned incomplete JSON.');
        } else {
            console.error('Generation Error:', error);
        }
        const errMsg = generationSource === 'gemini'
            ? getGeminiGenerationErrorMessage(error)
            : (error.message || 'Something went wrong.');
        const isQuota = generationSource === 'gemini' && isGeminiRateLimitError(error);
        const retrySeconds = Math.ceil((Number(error?.retryAfterMs) || 0) / 1000);
        const hint = isQuota
            ? `${error?.dailyQuota
                ? 'This Gemini project has reached its daily quota. Try again after Google resets the quota.'
                : `Gemini's free-tier request limit is temporarily exhausted.${retrySeconds ? ` Google requested a wait of about ${retrySeconds} seconds.` : ' Please wait briefly before retrying.'}`}
               <br><a href="https://ai.dev/rate-limit" target="_blank" rel="noopener noreferrer" style="color:#3b82f6;">View Gemini API usage and limits</a>`
            : escapeHtml(errMsg);
        outputContainer.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon-container" style="background: #fee2e2; color: #ef4444;">
                    <span class="material-symbols-rounded">error_outline</span>
                </div>
                <h2>Generation Failed</h2>
                <p>${hint}</p>
            </div>
        `;
    } finally {
        setLoading(false);
    }
});


function buildWebLLMInfographicPrompt(topic) {
    const topicMode = isTopicMode(topic);
    const modeBlock = topicMode ? buildKnowledgeExpansionBlock() : buildPreservationBlock();

    return `You are a world-class Ophthalmic Content Strategist, board-certified Ophthalmologist, and Information Designer.

Your task is to transform the user's input into a vibrant, colorful, visual ophthalmology infographic poster.

${modeBlock}

Return ONLY valid JSON. Do not include markdown fences, commentary, citations outside the JSON, or any text before/after the JSON.

JSON Schema (strict):
{
  "title": "A Punchy, Poster-Style Title",
  "summary": "A 2-3 sentence engaging summary.",
  "summary_illustration": "<svg ...> ... </svg>",
  "sections": [
    {
      "title": "Section Title",
      "icon": "valid_material_symbols_rounded_name",
      "type": "chart | red_flag | mindmap | remember | key_point | process | plain_text | table",
      "layout": "full_width | half_width",
      "color_theme": "blue | red | green | yellow | purple",
      "content": {},
      "references": [
        {
          "citation": "Author(s). Article or guideline title. Journal/Publisher. Year.",
          "url": "https://doi.org/... or a direct PubMed/guideline URL"
        }
      ]
    }
  ]
}

Content rules:
1. "chart": { "type": "bar", "data": [ { "label": "Label A", "value": 80 } ] } with values on a 0-100 relative scale.
2. "red_flag": [ "Warning Sign 1", "Contraindication 2" ]; use red theme.
3. "remember": { "mnemonic": "ABCD", "explanation": "A for Age, B for..." }.
4. "mindmap": { "center": "Main Concept", "branches": [ "Branch A", "Branch B", "Branch C" ] }.
5. "key_point": [ "Point 1", "Point 2" ].
6. "process": [ "Step 1: ...", "Step 2: ..." ].
7. "plain_text": "Content string...".
8. "table": { "headers": [ "Col 1", "Col 2" ], "rows": [ [ "Row 1 Col 1", "Row 1 Col 2" ] ] }. Every row MUST be an array of cell strings with exactly one cell per header. Never use row objects, numeric row indexes, or empty placeholder cells.
9. EVERY section, without exception, MUST include a non-empty "references" array with 1-3 real, directly relevant sources. This includes causes, complications, differential diagnosis, investigations, management, treatment, and recent studies. Cite guidelines, peer-reviewed articles, AAO resources, or PubMed records. Use a direct DOI, PubMed, or guideline URL. Never invent a citation or URL.

summary_illustration rules:
- Generate a valid, minimal SVG string representing the core ophthalmic topic.
- Use flat modern vector art, a viewBox, and primary color hsl(215, 90%, 45%) with relevant accents.
- Keep the SVG simple enough to render inside a poster header.

Design focus:
- Use chart, table, mindmap, process, red_flag, remember, key_point, and plain_text sections where they fit.
- If the input contains many items, include every item. Do not pick only the top few.
- If the topic has stages, classification, hierarchy, or differential diagnoses, use tables or mindmaps.
- If there are contraindications or emergency signs, use red_flag.
${topicMode ? '- Include epidemiological data as chart sections where applicable.\n- Include at least one mnemonic.\n- Include investigation/diagnostic workup as process or table.\n- Include management algorithm as process.' : '- Preserve the full user-provided text and facts.'}

User Topic/Text:
${topic}`;
}

function normalizeCitationUrl(value) {
    const url = String(value || '').trim();
    if (!url) return '';
    if (/^doi:\s*/i.test(url)) return `https://doi.org/${url.replace(/^doi:\s*/i, '')}`;
    if (/^10\.\d{4,9}\//i.test(url)) return `https://doi.org/${url}`;
    return /^https?:\/\//i.test(url) ? url : '';
}

function normalizeSectionReferences(references) {
    const entries = Array.isArray(references) ? references : (references ? [references] : []);
    const seen = new Set();
    return entries.map(entry => {
        if (typeof entry === 'string') {
            const doi = entry.match(/10\.\d{4,9}\/[\w.()/:;-]+/i)?.[0] || '';
            const citation = entry.trim();
            return { citation, url: normalizeCitationUrl(doi), isEvidenceSearch: /^PubMed evidence search:/i.test(citation) };
        }
        if (!entry || typeof entry !== 'object') return null;
        const citation = String(entry.citation || entry.reference || entry.text || entry.title || entry.name || '').trim();
        const url = normalizeCitationUrl(entry.url || entry.link || entry.doi || entry.pmid || '');
        return citation ? {
            citation,
            url,
            isEvidenceSearch: Boolean(entry.isEvidenceSearch) || /^PubMed evidence search:/i.test(citation)
        } : null;
    }).filter(reference => {
        if (!reference) return false;
        const key = `${reference.citation.toLowerCase()}|${reference.url.toLowerCase()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }).slice(0, 3);
}

function getVerifiedSectionReferences(section) {
    return normalizeSectionReferences(section?.references || section?.citations || section?.sources)
        .filter(reference => reference.url && !reference.isEvidenceSearch);
}

function buildCitationSearchQuery(topic, sectionTitle, includeSection = true) {
    const noise = new Set(['the', 'and', 'with', 'from', 'master', 'masterclass', 'clinical', 'complete', 'comprehensive', 'infographic', 'guide', 'overview', 'essentials', 'section']);
    const tokens = value => String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter(token => token.length > 2 && !noise.has(token));
    const topicTokens = [...new Set(tokens(topic))].slice(0, 7);
    const sectionTokens = includeSection ? [...new Set(tokens(sectionTitle))].filter(token => !topicTokens.includes(token)).slice(0, 2) : [];
    return [...topicTokens, ...sectionTokens].join(' ').trim();
}

function isReferenceTopicallyRelevant(title, topic) {
    const generic = new Set([
        'auto', 'clinical', 'complete', 'comprehensive', 'evidence', 'evaluation',
        'angle', 'guide', 'guideline', 'history', 'journal', 'management', 'medical',
        'open', 'ophthalmic', 'ophthalmology', 'primary', 'review', 'study', 'today', 'trendy'
    ]);
    const topicTokens = String(topic || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/).filter(token => token.length >= 4 && !generic.has(token));
    if (!topicTokens.length) return true;
    const normalizedTitle = ` ${String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
    return topicTokens.some(token => normalizedTitle.includes(` ${token} `)
        || (token.length >= 6 && normalizedTitle.includes(` ${token.slice(0, -1)}`)));
}

async function findOpenAlexReference(topic, sectionTitle) {
    const query = buildCitationSearchQuery(topic, sectionTitle);
    if (!query || typeof fetch !== 'function') return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), 5500) : null;
    try {
        const response = await fetch(
            `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=1&select=title,publication_year,authorships,doi,ids,primary_location`,
            controller ? { signal: controller.signal } : undefined
        );
        if (!response.ok) {
            console.warn(`[Citations] OpenAlex returned ${response.status}`);
            return null;
        }
        const work = (await response.json())?.results?.[0];
        if (!work?.title) return null;
        if (!isReferenceTopicallyRelevant(work.title, topic)) return null;
        const authorNames = (work.authorships || []).map(a => a?.author?.display_name).filter(Boolean);
        const authorText = authorNames.length > 3 ? `${authorNames.slice(0, 3).join(', ')}, et al.` : authorNames.join(', ');
        const journal = work.primary_location?.source?.display_name || '';
        const citation = [authorText, work.title, journal, work.publication_year].filter(Boolean).join('. ');
        const url = normalizeCitationUrl(work.doi) || work.ids?.pmid || work.ids?.openalex || '';
        return citation && url ? { citation, url } : null;
    } catch (error) {
        console.warn('[Citations] Evidence lookup failed:', error?.message || error);
        return null;
    } finally {
        if (timeout) clearTimeout(timeout);
    }
}

function getEuropePmcJournalTitle(article) {
    return cleanWebImageMetadata(article?.journalTitle
        || article?.journalInfo?.journal?.title
        || article?.journalInfo?.journal?.medlineAbbreviation
        || article?.journalInfo?.journal?.isoabbreviation
        || '');
}

const EUROPE_PMC_PROXY_PATH = '/api/europe-pmc';
const EUROPE_PMC_UNAVAILABLE_COOLDOWN_MS = 10 * 60 * 1000;
let europePmcUnavailableUntil = 0;

function canUseEuropePmcProxy() {
    if (Date.now() < europePmcUnavailableUntil) return false;
    if (typeof window === 'undefined') return false;
    return /^(?:https?:)$/.test(window.location.protocol) && window.location.port === '3000';
}

function markEuropePmcUnavailable() {
    europePmcUnavailableUntil = Date.now() + EUROPE_PMC_UNAVAILABLE_COOLDOWN_MS;
}

async function fetchEuropePmcProxy(resource, params = {}, options = {}) {
    if (!canUseEuropePmcProxy()) return null;
    const searchParams = new URLSearchParams({ resource });
    Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') searchParams.set(key, String(value));
    });
    const response = await fetch(`${EUROPE_PMC_PROXY_PATH}?${searchParams.toString()}`, options);
    if (response.status === 204) {
        markEuropePmcUnavailable();
        return null;
    }
    if (!response.ok) throw new Error(`Europe PMC proxy returned ${response.status}`);
    return response;
}

async function findEuropePmcReference(topic, sectionTitle) {
    const query = buildCitationSearchQuery(topic, sectionTitle);
    if (!query || typeof fetch !== 'function' || !canUseEuropePmcProxy()) return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), 7000) : null;
    try {
        const fetchResult = async searchQuery => {
            const response = await fetchEuropePmcProxy('search', { query: searchQuery, pageSize: 1 }, controller ? { signal: controller.signal } : undefined);
            if (!response) return null;
            return (await response.json())?.resultList?.result?.[0] || null;
        };
        const firstResult = await fetchResult(query);
        const work = firstResult || (canUseEuropePmcProxy() ? await fetchResult(buildCitationSearchQuery(topic, '', false)) : null);
        if (!work?.title) return null;
        if (!isReferenceTopicallyRelevant(work.title, topic)) return null;
        const citation = [work.authorString, work.title, getEuropePmcJournalTitle(work), work.pubYear].filter(Boolean).join('. ');
        const url = normalizeCitationUrl(work.doi)
            || (work.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${work.pmid}/` : '')
            || (work.id && work.source ? `https://europepmc.org/article/${encodeURIComponent(work.source)}/${encodeURIComponent(work.id)}` : '');
        return citation && url ? { citation, url } : null;
    } catch (error) {
        markEuropePmcUnavailable();
        return null;
    } finally {
        if (timeout) clearTimeout(timeout);
    }
}

async function findCrossrefReference(topic, sectionTitle) {
    const query = buildCitationSearchQuery(topic, sectionTitle);
    if (!query || typeof fetch !== 'function') return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), 5500) : null;
    try {
        const params = new URLSearchParams({
            'query.bibliographic': query,
            rows: '1',
            select: 'DOI,title,author,published,container-title,URL'
        });
        const response = await fetch(`https://api.crossref.org/works?${params.toString()}`, controller ? { signal: controller.signal } : undefined);
        if (!response.ok) return null;
        const work = (await response.json())?.message?.items?.[0];
        const title = Array.isArray(work?.title) ? work.title[0] : work?.title;
        if (!title || !work?.DOI) return null;
        if (!isReferenceTopicallyRelevant(title, topic)) return null;
        const authors = (work.author || []).map(author => [author.given, author.family].filter(Boolean).join(' ')).filter(Boolean);
        const authorText = authors.length > 3 ? `${authors.slice(0, 3).join(', ')}, et al.` : authors.join(', ');
        const journal = Array.isArray(work['container-title']) ? work['container-title'][0] : work['container-title'];
        const year = work.published?.['date-parts']?.[0]?.[0] || '';
        const citation = [authorText, title, journal, year].filter(Boolean).join('. ');
        return { citation, url: `https://doi.org/${work.DOI}` };
    } catch (error) {
        console.warn('[Citations] Crossref lookup failed:', error?.message || error);
        return null;
    } finally {
        if (timeout) clearTimeout(timeout);
    }
}

async function findScholarlyReference(topic, sectionTitle) {
    return (canUseEuropePmcProxy() ? await findEuropePmcReference(topic, sectionTitle) : null)
        || (await findOpenAlexReference(topic, sectionTitle))
        || (await findCrossrefReference(topic, sectionTitle));
}

/** Ensure every generated section visibly carries a source, with live evidence lookup as a fallback. */
async function ensureSectionCitations(data, topic) {
    if (!data || !Array.isArray(data.sections)) return data;
    const evidenceTopic = String(data.title || topic || 'ophthalmology').replace(/\s+/g, ' ').trim();
    const unresolved = [];
    data.sections.forEach(section => {
        if (!section || typeof section !== 'object') return;
        section.references = getVerifiedSectionReferences(section);
        if (!section.references.length) unresolved.push(section);
    });

    // Resolve only to a real paper or record. A generic search page is not a
    // citation and must never be presented as one.
    const lookupDeadline = Date.now() + 14000;
    for (let start = 0; start < unresolved.length; start += 4) {
        if (Date.now() >= lookupDeadline) break;
        const batch = unresolved.slice(start, start + 4);
        await Promise.all(batch.map(async section => {
            const reference = await findScholarlyReference(evidenceTopic, section.title);
            section.references = reference ? [reference] : [];
        }));
    }
    return data;
}

const citationHydrationInFlight = new WeakMap();
const citationLookupFailures = new WeakSet();

async function persistInfographicEnhancementsLocally(data) {
    const library = getLibraryCache();
    if (!data || !Array.isArray(library) || !library.length) return false;
    const normalizeTitle = value => String(value || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    const titleKey = normalizeTitle(data.title);
    const item = library.find(entry => entry?.data === data)
        || library.find(entry => normalizeTitle(entry?.title || entry?.data?.title) === titleKey);
    if (!item) return false;
    item.data = data;
    _libraryCache = library;
    let db;
    try {
        db = await openLibraryIDB();
        const tx = db.transaction(LIBRARY_IDB_STORE, 'readwrite');
        tx.objectStore(LIBRARY_IDB_STORE).put({ key: 'main', data: library });
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
        window.dispatchEvent(new CustomEvent('library:changed'));
        return true;
    } catch (error) {
        console.warn('[Infographic] Could not persist enrichment locally:', error);
        return false;
    } finally {
        db?.close();
    }
}

function renderSectionReferences(section) {
    const normalized = getVerifiedSectionReferences(section);
    if (!normalized.length) {
        const failed = section && citationLookupFailures.has(section);
        return `<div class="section-references section-references--missing"><span class="material-symbols-rounded">${failed ? 'cloud_off' : 'progress_activity'}</span><span>${failed ? 'Source lookup unavailable' : 'Finding a verified source…'}</span>${failed ? '<button type="button" class="section-reference-retry">Retry</button>' : ''}</div>`;
    }
    return `<div class="section-references" aria-label="References">\n        <div class="section-references-label"><span class="material-symbols-rounded">menu_book</span>Sources</div>\n        <ol>${normalized.map(reference => {
            const label = escapeHtml(reference.citation);
            const url = normalizeCitationUrl(reference.url);
            return `<li>${url
                ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}<span class="material-symbols-rounded section-reference-link">open_in_new</span></a>`
                : `<span>${label}</span>`}</li>`;
        }).join('')}</ol>\n    </div>`;
}

async function copyTextToClipboard(text) {
    if (!navigator.clipboard || !window.isSecureContext) {
        return false;
    }
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (_) {
        return false;
    }
}

function withHFAutoDeadline(promise, milliseconds, message) {
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), milliseconds);
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

function getHFAutoTopicLabel(input) {
    const firstLine = String(input || 'Ophthalmology topic')
        .split(/\n|=== REFERENCE MATERIALS ===/)[0]
        .replace(/\s+/g, ' ')
        .trim();
    return (firstLine || 'Ophthalmology topic').slice(0, 120);
}

function cleanHFAutoSynthesis(value, prompt = '') {
    let text = String(value || '').trim();
    if (prompt && text.startsWith(prompt)) text = text.slice(prompt.length).trim();
    return text
        .replace(/<\|(?:im_start|im_end|endoftext)\|>/g, ' ')
        .replace(/^(?:assistant|answer)\s*:\s*/i, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 1800);
}

async function generateHFAutoClinicalSynthesis(topic) {
    const generator = await withHFAutoDeadline(
        loadHFAutoModel(),
        HF_AUTO_MODEL_WAIT_MS,
        'The on-device model is still downloading.'
    );
    const topicLabel = getHFAutoTopicLabel(topic);
    const prompt = `You are an ophthalmology education assistant. Create a concise, high-level study outline about "${topicLabel}". Avoid patient-specific advice, exact drug doses, and unsupported numerical claims. Return exactly six short labelled lines: OVERVIEW, FEATURES, INVESTIGATIONS, DIFFERENTIALS, MANAGEMENT, RED FLAGS.`;
    setHFAutoModelStatus({ state: 'ready', message: 'Generating a private on-device clinical synthesis…', progress: 100, icon: 'neurology', spinning: true });
    const output = await withHFAutoDeadline(generator(prompt, {
        max_new_tokens: 240,
        do_sample: false,
        repetition_penalty: 1.12,
        return_full_text: false
    }), 32000, 'The on-device synthesis took too long.');
    const generatedText = Array.isArray(output) ? output[0]?.generated_text : output?.generated_text;
    const synthesis = cleanHFAutoSynthesis(generatedText, prompt);
    if (!synthesis) throw new Error('The on-device model returned no usable text.');
    setHFAutoModelStatus({ state: 'ready', message: `${HF_BROWSER_MODEL.name} generated the clinical synthesis locally.`, progress: 100, icon: 'check_circle' });
    return synthesis;
}

function getHFAutoClinicalProfile(topic) {
    const text = String(topic || '').toLowerCase();
    const profiles = [
        {
            pattern: /retina|macula|vitre|choroid|diabetic retin|amd|retinal detach|uveitis/,
            focus: 'Posterior-segment localization, macular status, retinal perfusion and vitreoretinal relationships.',
            examinations: ['Visual acuity and Amsler symptoms', 'Pupils and anterior segment', 'Dilated stereoscopic fundus examination', 'Peripheral retinal examination when clinically appropriate'],
            investigations: ['Colour fundus photography', 'Macular OCT with layer-by-layer review', 'OCT angiography or fluorescein angiography when vascular detail changes management', 'B-scan ultrasound when media opacity limits visualization'],
            differentials: ['Vascular', 'Inflammatory or infectious', 'Degenerative or dystrophic', 'Tractional, rhegmatogenous or exudative', 'Neoplastic or masquerade']
        },
        {
            pattern: /glaucoma|ocular hypertension|intraocular pressure|angle closure/,
            focus: 'Optic-nerve structure, visual function, intraocular pressure and anterior-chamber angle.',
            examinations: ['Repeatable applanation tonometry', 'Gonioscopy', 'Optic-disc and retinal nerve-fibre assessment', 'Central corneal thickness and relevant anterior-segment examination'],
            investigations: ['Optic nerve/RNFL OCT', 'Standard automated perimetry', 'Disc photography for longitudinal comparison', 'AS-OCT or UBM for selected angle and ciliary-body questions'],
            differentials: ['Primary open-angle mechanisms', 'Angle-closure mechanisms', 'Secondary pressure elevation', 'Glaucoma suspects and physiologic cupping', 'Non-glaucomatous optic neuropathy']
        },
        {
            pattern: /cornea|kerat|ocular surface|dry eye|refractive|lasik|smile|cataract|lens/,
            focus: 'Anterior-segment morphology, ocular-surface integrity, optical quality and lens status.',
            examinations: ['Visual acuity and refraction', 'Slit-lamp examination with staining when appropriate', 'Tear-film and lid assessment', 'Anterior-chamber, iris and lens assessment'],
            investigations: ['Slit-lamp photography', 'Corneal topography or tomography', 'Pachymetry and endothelial assessment when indicated', 'AS-OCT or UBM for selected structural questions'],
            differentials: ['Infectious', 'Inflammatory or immune-mediated', 'Degenerative or dystrophic', 'Ectatic or refractive', 'Toxic, traumatic or postoperative']
        },
        {
            pattern: /strab|ambly|paediatric|pediatric|child|myopia/,
            focus: 'Age-appropriate visual development, alignment, binocular function, refraction and safeguarding.',
            examinations: ['Age-appropriate visual acuity', 'Cycloplegic refraction when indicated', 'Cover testing and ocular motility', 'Anterior and posterior segment examination'],
            investigations: ['Serial refraction and axial length for selected myopia pathways', 'Orthoptic measurements', 'Fundus or optic-nerve imaging when clinically relevant', 'Targeted systemic, genetic or neuroimaging assessment for atypical presentations'],
            differentials: ['Refractive and amblyogenic', 'Sensory', 'Motor or restrictive', 'Neurologic', 'Developmental, genetic or systemic']
        },
        {
            pattern: /optic nerve|neuro.?ophthalm|visual field|diplopia|pupil|nystagmus|papill/,
            focus: 'Afferent and efferent pathway localization using acuity, colour, pupils, fields and motility.',
            examinations: ['Visual acuity, colour vision and contrast', 'Pupillary examination', 'Ocular alignment and motility', 'Optic-disc assessment and confrontation fields'],
            investigations: ['Automated perimetry', 'Optic nerve and macular OCT', 'Orbital/brain MRI or CT when localization requires it', 'Targeted laboratory or electrophysiologic testing'],
            differentials: ['Optic neuropathy', 'Chiasmal or retrochiasmal disease', 'Ocular motor nerve, neuromuscular or restrictive disease', 'Retinal mimic', 'Functional visual symptoms']
        },
        {
            pattern: /orbit|oculoplast|eyelid|lacrimal|proptosis|ptosis/,
            focus: 'Orbital compartment, globe position, eyelid mechanics, lacrimal function and cranial-nerve status.',
            examinations: ['Visual function and pupils', 'Globe position and resistance to retropulsion', 'Ocular motility and exposure assessment', 'Eyelid and lacrimal examination'],
            investigations: ['Standardized clinical photography', 'Orbital CT for bone, trauma or acute sinus-related disease', 'Contrast-enhanced MRI for soft tissue, apex and neural pathways', 'Targeted ultrasonography, laboratory testing or biopsy planning'],
            differentials: ['Inflammatory', 'Infectious', 'Thyroid-related', 'Vascular', 'Neoplastic, structural or traumatic']
        }
    ];
    return profiles.find(profile => profile.pattern.test(text)) || {
        focus: 'Structured localization across visual function, anterior segment, posterior segment and relevant systemic context.',
        examinations: ['Visual acuity and refraction', 'Pupillary and ocular-motility examination', 'Slit-lamp examination', 'Dilated fundus and optic-nerve assessment'],
        investigations: ['Choose imaging only when it answers a defined clinical question', 'Compare with prior photographs, OCT or fields when available', 'Use targeted laboratory or neuroimaging tests for atypical or systemic features', 'Document test quality and limitations before interpretation'],
        differentials: ['Congenital or developmental', 'Inflammatory or infectious', 'Vascular or neurologic', 'Degenerative, dystrophic or neoplastic', 'Traumatic, toxic, iatrogenic or functional']
    };
}

async function buildKeylessHFMedicalInfographic(topic, modelSynthesis = '') {
    const topicLabel = getHFAutoTopicLabel(topic);
    const profile = getHFAutoClinicalProfile(topic);
    const synthesis = modelSynthesis || 'This outline uses a clinical study template. No model-generated synthesis is available.';
    const sections = [
        {
            title: 'Clinical orientation', icon: 'visibility', type: 'key_point', layout: 'full_width', color_theme: 'blue',
            content: [profile.focus, 'Define the patient population, time course and anatomical localization.', 'Distinguish typical patterns from atypical features that require escalation.'], references: []
        },
        {
            title: modelSynthesis ? 'On-device synthesis' : 'Study framework', icon: 'memory', type: 'plain_text', layout: 'full_width', color_theme: 'purple',
            content: synthesis, references: []
        },
        {
            title: 'Focused history', icon: 'history', type: 'process', layout: 'half_width', color_theme: 'green',
            content: ['Clarify onset, progression, laterality and symptom pattern.', 'Ask about pain, photophobia, flashes, floaters, diplopia and transient visual loss.', 'Review ocular procedures, trauma, contact lenses and medications.', 'Connect systemic disease, immune status and family history to the ocular presentation.'], references: []
        },
        {
            title: 'Examination strategy', icon: 'search', type: 'process', layout: 'half_width', color_theme: 'blue',
            content: profile.examinations, references: []
        },
        {
            title: 'Investigation map', icon: 'biotech', type: 'key_point', layout: 'full_width', color_theme: 'yellow',
            content: profile.investigations, references: []
        },
        {
            title: 'Differential diagnosis framework', icon: 'account_tree', type: 'key_point', layout: 'half_width', color_theme: 'purple',
            content: profile.differentials.map(item => `${item}: correlate anatomy, tempo and examination findings before narrowing the diagnosis.`), references: []
        },
        {
            title: 'Management pathway', icon: 'route', type: 'process', layout: 'half_width', color_theme: 'green',
            content: ['Stabilize urgent threats to sight or systemic health.', 'Confirm the working diagnosis and document baseline function.', 'Select observation, medical, laser or surgical care using current guidance and patient factors.', 'Define monitoring endpoints, adverse-effect surveillance and escalation criteria.'], references: []
        },
        {
            title: 'Red flags requiring urgent review', icon: 'emergency', type: 'red_flag', layout: 'full_width', color_theme: 'red',
            content: ['Sudden or rapidly progressive visual loss', 'Severe pain, corneal opacity, hypopyon or suspected open-globe injury', 'New relative afferent pupillary defect, neurologic deficit or orbital apex features', 'Flashes/floaters with a field defect, acute angle-closure features, or postoperative deterioration'], references: []
        },
        {
            title: 'Imaging and documentation quality', icon: 'imagesmode', type: 'key_point', layout: 'half_width', color_theme: 'blue',
            content: ['Match the modality to a specific diagnostic or monitoring question.', 'Record laterality, acquisition quality, segmentation/artifact limitations and comparison date.', 'Correlate every image with symptoms and examination rather than interpreting it in isolation.'], references: []
        },
        {
            title: 'Evidence before adoption', icon: 'fact_check', type: 'process', layout: 'half_width', color_theme: 'yellow',
            content: ['Check study design, population and comparator.', 'Separate statistical significance from clinical importance.', 'Review harms, follow-up duration and applicability.', 'Confirm current guidelines and local governance before changing practice.'], references: []
        },
        {
            title: 'Take-home checklist', icon: 'checklist', type: 'key_point', layout: 'full_width', color_theme: 'green',
            content: ['Localize first.', 'Use investigations to answer defined questions.', 'Escalate atypical and sight-threatening features.', 'Verify model-assisted text against the linked scientific sources.'], references: []
        }
    ];
    const data = {
        title: topicLabel,
        summary: `Ophthalmology study outline. ${modelSynthesis ? HF_BROWSER_MODEL.name + " supplied the synthesis." : "Prepared using the clinical template."}`,
        sections,
        generatedAt: new Date().toISOString(),
        generationPrompt: topic,
        generatedWith: modelSynthesis
            ? `Hugging Face Transformers.js · ${HF_BROWSER_MODEL.name} (${hfBrowserModelDevice || 'on-device'})`
            : 'HF Med Auto · evidence-first keyless fallback',
        hfModelId: modelSynthesis ? HF_BROWSER_MODEL.id : null,
        keyless: true
    };
    await ensureSectionCitations(data, topicLabel);
    return data;
}

async function generateMedGemmaPoster(topic, model, loadRuntime = () => import('https://cdn.jsdelivr.net/npm/@litert-lm/core@0.20.1/+esm')) {
    if (!navigator.gpu) throw new Error('WebGPU is unavailable.');
    setHFAutoModelStatus({ message: 'Loading MedGemma 2 E4B on this device…', icon: 'memory', spinning: true });
    const { Engine } = await loadRuntime();
    const engine = await Engine.create({ model, mainExecutorSettings: { maxNumTokens: 8192 } });
    let conversation;
    try {
        conversation = await engine.createConversation({ preface: { extra_context: { enable_thinking: false } }, sessionConfig: { maxOutputTokens: 2048 } });
        setHFAutoModelStatus({ message: 'MedGemma is writing the infographic…', spinning: true });
        const prompt = 'Create a concise ophthalmology teaching infographic for the following topic and source material. Return only JSON containing title, summary and sections. Each of 3 to 6 sections has a title and content as an array of short plain-text bullets. Use the provided evidence, acknowledge uncertainty, and omit unsupported claims, citations, URLs and markup.\n\n' + topic.slice(0, 12000);
        const reply = await conversation.sendMessage(prompt);
        const raw = parseInfographicJsonResponse(reply.content.filter(part => part.type === 'text').map(part => part.text).join(''));
        const sections = (Array.isArray(raw?.sections) ? raw.sections : [])
            .filter(section => typeof section?.title === 'string' && Array.isArray(section.content))
            .map(section => ({ title: section.title.trim(), content: section.content.filter(line => typeof line === 'string' && line.trim()),
                type: 'key_point', icon: 'menu_book', references: [] }))
            .filter(section => section.title && section.content.length);
        if (!sections.length || typeof raw.title !== 'string' || !raw.title.trim()) throw new Error('Incomplete infographic.');
        const data = { title: raw.title, summary: typeof raw.summary === 'string' ? raw.summary : '', sections,
            generatedWith: 'MedGemma 2 E4B · on device', hfModelId: MEDGEMMA_REPO, generationPrompt: topic, generatedAt: new Date().toISOString() };
        await ensureSectionCitations(data, getHFAutoTopicLabel(topic));
        setHFAutoModelStatus({ state: 'ready', message: 'Generated with MedGemma 2 E4B.', progress: 100, icon: 'check_circle' });
        return data;
    } finally {
        try { await conversation?.delete(); } finally { await engine.delete(); }
    }
}

async function generateInfographicWithHuggingFace(topic) {
    const file = document.getElementById('hf-med-file').files[0];
    const token = document.getElementById('hf-med-token').value.trim();
    if (file && file.name !== 'medgemma-2-e4b-it.litertlm') throw new Error('Choose medgemma-2-e4b-it.litertlm for the browser.');
    if (file || token) {
        return generateMedGemmaPoster(topic, file || { url: 'hf://' + MEDGEMMA_REPO + '/medgemma-2-e4b-it.litertlm', accessToken: token });
    }
    let modelSynthesis = '';
    try {
        modelSynthesis = await generateHFAutoClinicalSynthesis(topic);
    } catch (error) {
        const stillLoading = /still downloading|took too long/i.test(error?.message || '');
        setHFAutoModelStatus({
            state: 'fallback',
            message: stillLoading
                ? 'Generating now while the on-device model finishes caching for the next request.'
                : 'Using the automatic clinical fallback on this device.',
            progress: stillLoading ? null : 100,
            icon: 'offline_bolt'
        });
        console.warn('[HF Med Auto] Using keyless fallback:', error?.message || error);
    }
    return buildKeylessHFMedicalInfographic(topic, modelSynthesis);
}

function isTopicMode(input) {
    const wordCount = input.trim().split(/\s+/).length;
    const lineCount = input.trim().split(/\n/).length;
    return wordCount <= 80 && lineCount <= 6;
}

function buildKnowledgeExpansionBlock() {
    return `
*** EXPERT KNOWLEDGE EXPANSION MODE ***
The user has entered a short topic or keyword. You are a board-certified ophthalmologist with fellowship training AND a medical educator. You MUST use your FULL medical and ophthalmological knowledge to produce the most COMPREHENSIVE, TEXTBOOK-QUALITY infographic possible.

MANDATORY SECTIONS TO INCLUDE (where clinically applicable):
1. **Definition & Overview** — Clear, precise clinical definition.
2. **Epidemiology** — Incidence, prevalence, demographics, risk factors.
3. **Etiology & Pathophysiology** — Underlying mechanisms, genetics if relevant.
4. **Classification / Subtypes** — Use a table or mindmap for categorization.
5. **Clinical Features & Symptoms** — Comprehensive list of signs and symptoms.
6. **Ocular Examination Findings** — Slit-lamp, fundoscopy, gonioscopy, imaging findings.
7. **Investigations & Diagnostic Workup** — Labs, imaging (OCT, FFA, USG, CT, MRI), ancillary tests.
8. **Differential Diagnosis** — MUST be included as a table or mindmap. Be thorough.
9. **Staging / Grading** — If a classification system exists (e.g., TNM, ETDRS, AREDS).
10. **Management & Treatment** — Medical, surgical, laser; step-by-step protocols.
11. **Surgical Techniques** — If applicable, describe approaches and steps.
12. **Complications & Prognosis** — Expected outcomes, risk of recurrence.
13. **Red Flags / Emergency Signs** — Use "red_flag" type. Critical warning signs.
14. **Mnemonics & Memory Aids** — Use "remember" type. Include well-known mnemonics.
15. **Key Clinical Pearls** — High-yield exam and practice points.
16. **Recent Advances & Landmark Studies** — Latest evidence-based updates.
17. **Pediatric / Special Population Considerations** — If relevant.

DEPTH REQUIREMENT: For each section, provide the level of detail found in Kanski's Clinical Ophthalmology or the AAO BCSC series. Include specific drug names, dosages, surgical instrument names, classification criteria numbers, and statistical data where known. Do NOT be superficial — a resident or fellow should be able to study from this infographic.

Create AT LEAST 12-20 sections for a thorough topic. Use ALL layout types (charts, tables, mindmaps, process flows, red flags, mnemonics, key points) for visual variety.`;
}

function buildPreservationBlock() {
    return `
*** CRITICAL: ZERO OMISSION & EXACT PRESERVATION POLICY ***
1. You MUST include EVERY SINGLE WORD, SENTENCE, and statistic from the input text.
2. Do NOT summarize, abbreviate, or omit ANY details. The output must be EXHAUSTIVE.
3. This is a "Visual Reformatting" task, NOT a summarization task.
4. If the input is long, create AS MANY SECTIONS AS NEEDED. Do not cut content to fit.
5. Use "plain_text" blocks to preserve large chunks of text verbatim if they don't fit into charts/lists.
6. **RESTRICTED SCOPE**: You must NOT add any information, facts, or context that is not explicitly present in the provided input text.
7. **VERIFICATION**: Before outputting, verify that all of the input text is present in the output JSON.
8. **DIFFERENTIAL DIAGNOSIS**: If the input pertains to a disease or condition, explicitly look for and format "Differential Diagnosis" prominently as a "table" or "mindmap".

HOWEVER: You MAY supplement the user's text with additional medical/ophthalmology knowledge to enrich the infographic. Add relevant clinical pearls, differential diagnoses, investigation workups, management protocols, red flags, and mnemonics that are clinically accurate and pertinent to the topic, even if not explicitly stated in the input. The user's original text must still be preserved in full.`;
}

const GEMINI_MAX_OUTPUT_TOKENS = 65535;
const INFOGRAPHIC_RESPONSE_JSON_SCHEMA = Object.freeze({
    type: 'object',
    properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        summary_illustration: { type: 'string' },
        sections: {
            type: 'array',
            minItems: 1,
            items: {
                type: 'object',
                properties: {
                    title: { type: 'string' },
                    icon: { type: 'string' },
                    type: { type: 'string', enum: ['chart', 'red_flag', 'remember', 'mindmap', 'key_point', 'process', 'plain_text', 'table'] },
                    layout: { type: 'string', enum: ['full_width', 'half_width'] },
                    color_theme: { type: 'string', enum: ['blue', 'red', 'green', 'yellow', 'purple'] },
                    content: {
                        anyOf: [
                            { type: 'string' },
                            { type: 'array', items: { type: 'string' } },
                            {
                                type: 'object',
                                properties: {
                                    type: { type: 'string' },
                                    data: {
                                        type: 'array',
                                        items: {
                                            type: 'object',
                                            properties: {
                                                label: { type: 'string' },
                                                value: { type: 'number' }
                                            },
                                            required: ['label', 'value'],
                                            additionalProperties: false
                                        }
                                    }
                                },
                                required: ['type', 'data'],
                                additionalProperties: false
                            },
                            {
                                type: 'object',
                                properties: {
                                    mnemonic: { type: 'string' },
                                    explanation: { type: 'string' }
                                },
                                required: ['mnemonic', 'explanation'],
                                additionalProperties: false
                            },
                            {
                                type: 'object',
                                properties: {
                                    center: { type: 'string' },
                                    branches: { type: 'array', items: { type: 'string' } }
                                },
                                required: ['center', 'branches'],
                                additionalProperties: false
                            },
                            {
                                type: 'object',
                                properties: {
                                    headers: { type: 'array', minItems: 1, items: { type: 'string' } },
                                    rows: {
                                        type: 'array',
                                        minItems: 1,
                                        items: {
                                            type: 'array',
                                            minItems: 1,
                                            items: { type: 'string' }
                                        }
                                    }
                                },
                                required: ['headers', 'rows'],
                                additionalProperties: false
                            }
                        ]
                    },
                    references: {
                        type: 'array',
                        minItems: 1,
                        maxItems: 3,
                        items: {
                            type: 'object',
                            properties: {
                                citation: { type: 'string' },
                                url: { type: 'string' }
                            },
                            required: ['citation', 'url'],
                            additionalProperties: false
                        }
                    }
                },
                required: ['title', 'icon', 'type', 'layout', 'color_theme', 'content', 'references'],
                additionalProperties: false
            }
        }
    },
    required: ['title', 'summary', 'summary_illustration', 'sections'],
    additionalProperties: false
});
const GEMINI_REQUEST_TIMESTAMPS_STORAGE = 'geminiRequestTimestamps';
const GEMINI_REQUEST_WINDOW_MS = 60 * 1000;
const GEMINI_SAFE_REQUESTS_PER_WINDOW = 18;
const GEMINI_MAX_AUTOMATIC_RATE_LIMIT_WAIT_MS = 65 * 1000;
let geminiRequestQueue = Promise.resolve();


function createInfographicResponseFormatError(cause, finishReason = '') {
    const truncated = String(finishReason).toUpperCase() === 'MAX_TOKENS';
    const error = new Error(truncated
        ? 'The model reached its output limit before completing the infographic. Please retry with a shorter topic or source document.'
        : 'The model returned incomplete infographic data. Please retry generation.');
    error.name = 'InfographicResponseFormatError';
    error.responseFormatError = true;
    error.finishReason = finishReason;
    error.cause = cause;
    return error;
}

function isGeminiResponseFormatError(error) {
    return Boolean(error?.responseFormatError || error?.name === 'InfographicResponseFormatError');
}

function repairUnclosedJsonStructure(value) {
    const source = String(value || '').trim();
    if (!source) return '';

    let repaired = '';
    const expectedClosers = [];
    let inString = false;
    let escaped = false;

    for (const character of source) {
        if (inString) {
            repaired += character;
            if (escaped) escaped = false;
            else if (character === '\\') escaped = true;
            else if (character === '"') inString = false;
            continue;
        }

        if (character === '"') {
            inString = true;
            repaired += character;
            continue;
        }
        if (character === '{') expectedClosers.push('}');
        else if (character === '[') expectedClosers.push(']');
        else if (character === '}' || character === ']') {
            while (expectedClosers.length && expectedClosers[expectedClosers.length - 1] !== character) {
                repaired += expectedClosers.pop();
            }
            if (!expectedClosers.length) return '';
            expectedClosers.pop();
        }
        repaired += character;
    }

    if (inString) {
        if (escaped) repaired = repaired.slice(0, -1);
        repaired += '"';
    }
    repaired = repaired.replace(/,\s*$/, '').replace(/:\s*$/, ': null');
    while (expectedClosers.length) repaired += expectedClosers.pop();
    return repaired;
}

function parseInfographicJsonResponse(text, { finishReason = '' } = {}) {
    let cleaned = String(text || '')
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .trim();

    try {
        return JSON.parse(cleaned);
    } catch (directError) {
        const start = cleaned.indexOf('{');
        const end = cleaned.lastIndexOf('}');
        const objectText = start >= 0 ? cleaned.slice(start) : cleaned;
        const boundedObjectText = start >= 0 && end > start ? cleaned.slice(start, end + 1) : '';
        if (boundedObjectText && boundedObjectText !== cleaned) {
            try {
                return JSON.parse(boundedObjectText);
            } catch (_) { /* try conservative structural repair below */ }
        }
        const repaired = repairUnclosedJsonStructure(objectText);
        if (repaired && repaired !== objectText) {
            try {
                const parsed = JSON.parse(repaired);
                console.info('The model JSON response had unclosed brackets and was repaired locally.');
                return parsed;
            } catch (_) { /* use the actionable format error below */ }
        }
        throw createInfographicResponseFormatError(directError, finishReason);
    }
}

function getGeminiErrorMessage(error) {
    return String(error?.message || error || 'Unknown Gemini error').replace(/\s+/g, ' ').trim();
}

function isGeminiRateLimitError(error) {
    const message = getGeminiErrorMessage(error).toLowerCase();
    return Number(error?.status) === 429
        || message.includes('resource_exhausted')
        || message.includes('quota exceeded')
        || message.includes('rate limit')
        || message.includes('rate_limit');
}

function isGeminiProjectAccessDeniedError(error) {
    const message = getGeminiErrorMessage(error).toLowerCase();
    return Number(error?.status) === 403
        || message.includes('project has been denied access')
        || message.includes('access restricted')
        || message.includes('permission_denied');
}

function isGeminiServiceUnavailableError(error) {
    const message = getGeminiErrorMessage(error).toLowerCase();
    return Number(error?.status) === 503
        || message.includes('service unavailable')
        || message.includes('temporarily unavailable')
        || message.includes('model is overloaded')
        || message.includes('currently experiencing high demand')
        || message.includes('model_capacity_exhausted')
        || message.includes('no capacity available');
}

function parseDurationMs(value) {
    if (value && typeof value === 'object') {
        const seconds = Number(value.seconds) || 0;
        const nanos = Number(value.nanos) || 0;
        return Math.max(0, (seconds * 1000) + (nanos / 1e6));
    }
    const match = String(value || '').trim().match(/^([\d.]+)\s*(ms|s)?$/i);
    if (!match) return 0;
    const amount = Number(match[1]);
    return Number.isFinite(amount) ? amount * (match[2]?.toLowerCase() === 'ms' ? 1 : 1000) : 0;
}

function getGeminiRetryDelayMs(response, payload) {
    const retryAfter = response?.headers?.get?.('Retry-After') || '';
    let delayMs = parseDurationMs(retryAfter);
    if (!delayMs && retryAfter) {
        const retryDate = Date.parse(retryAfter);
        if (Number.isFinite(retryDate)) delayMs = Math.max(0, retryDate - Date.now());
    }

    const details = Array.isArray(payload?.error?.details) ? payload.error.details : [];
    const retryInfo = details.find(detail => /google\.rpc\.RetryInfo$/i.test(String(detail?.['@type'] || '')));
    delayMs = delayMs || parseDurationMs(retryInfo?.retryDelay);

    if (!delayMs) {
        const message = String(payload?.error?.message || '');
        const messageMatch = message.match(/(?:please\s+)?retry\s+in\s+([\d.]+)\s*(ms|s)/i);
        if (messageMatch) delayMs = parseDurationMs(`${messageMatch[1]}${messageMatch[2]}`);
    }
    return Math.ceil(delayMs);
}

function isGeminiDailyQuotaPayload(payload) {
    const details = Array.isArray(payload?.error?.details) ? payload.error.details : [];
    return details.some(detail => (detail?.violations || []).some(violation =>
        /(?:perday|requestsperday|tokensperday)/i.test(String(violation?.quotaId || violation?.quotaMetric || ''))
    ));
}

function readRecentGeminiRequestTimestamps() {
    try {
        const cutoff = Date.now() - GEMINI_REQUEST_WINDOW_MS;
        const stored = JSON.parse(localStorage.getItem(GEMINI_REQUEST_TIMESTAMPS_STORAGE) || '[]');
        return Array.isArray(stored) ? stored.map(Number).filter(timestamp => Number.isFinite(timestamp) && timestamp > cutoff) : [];
    } catch (_) {
        return [];
    }
}

function recordGeminiRequestTimestamp(timestamps) {
    const updated = [...timestamps, Date.now()].slice(-GEMINI_SAFE_REQUESTS_PER_WINDOW);
    try {
        localStorage.setItem(GEMINI_REQUEST_TIMESTAMPS_STORAGE, JSON.stringify(updated));
    } catch (_) { /* private mode */ }
}

function waitMs(delayMs) {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, delayMs)));
}

async function waitForGeminiRequestSlot(onWait) {
    let delayMs = 0;
    const timestamps = readRecentGeminiRequestTimestamps();
    if (timestamps.length >= GEMINI_SAFE_REQUESTS_PER_WINDOW) {
        delayMs = Math.max(delayMs, timestamps[0] + GEMINI_REQUEST_WINDOW_MS - Date.now() + 250);
    }
    if (delayMs > 0) {
        if (typeof onWait === 'function') onWait(delayMs);
        await waitMs(delayMs);
    }
    recordGeminiRequestTimestamp(readRecentGeminiRequestTimestamps());
}

function queueGeminiRequest(task) {
    const result = geminiRequestQueue.then(task, task);
    geminiRequestQueue = result.then(() => undefined, () => undefined);
    return result;
}

function isGeminiCredentialError(error) {
    const message = getGeminiErrorMessage(error).toLowerCase();
    // Quota and billing-plan text are not credential failures. Retrying the
    // same key through another Gemini endpoint only consumes more quota.
    const credentialMarkers = [
        '401', 'api key', 'api_key', 'unauthorized',
        'authentication', 'credential', 'expired', 'leaked',
        'permission denied', 'permission_denied'
    ];
    return !isGeminiRateLimitError(error)
        && !isGeminiProjectAccessDeniedError(error)
        && credentialMarkers.some(marker => message.includes(marker));
}

function getGeminiGenerationErrorMessage(error) {
    if (isGeminiResponseFormatError(error)) {
        return getGeminiErrorMessage(error);
    }
    if (isGeminiProjectAccessDeniedError(error)) {
        return 'Google denied this Cloud project access to Gemini. Resolve or appeal the project restriction in Google Cloud, or add a key from a different accessible project.';
    }
    if (isGeminiServiceUnavailableError(error)) {
        return 'Gemini is temporarily overloaded across the available Flash models. Your API key is still valid; wait a moment and retry.';
    }
    if (isGeminiCredentialError(error)) {
        const message = getGeminiErrorMessage(error).toLowerCase();
        if (message.includes('quota') || message.includes('billing') || message.includes('429')) {
            return getGeminiErrorMessage(error);
        }
        return 'Gemini authentication failed. Remove the failed key and add a valid Gemini API key from Google AI Studio.';
    }
    return getGeminiErrorMessage(error);
}

/**
 * Fetch with automatic retry on transient overload errors. A Gemini 429 carries
 * a server-directed RetryInfo delay; honor it once instead of sending the old
 * 2s/4s/8s burst that compounded free-tier quota exhaustion.
 * @returns {Promise<Response>} the last non-retryable response
 */
async function fetchWithRetry(url, options, { retries = 3, baseDelayMs = 2000, maxRateLimitRetries = 1, onRetry, beforeAttempt, isGeminiRequest = false } = {}) {
    let lastResponse = null;
    let transientRetries = 0;
    let rateLimitRetries = 0;
    while (true) {
        if (typeof beforeAttempt === 'function') await beforeAttempt();
        const res = await fetch(url, options);
        if (res.ok) return res;

        if (res.status === 429 && !isGeminiRequest) {
            if (transientRetries >= retries) return res;
            const delayMs = baseDelayMs * Math.pow(2, transientRetries) + Math.floor(Math.random() * 250);
            transientRetries += 1;
            if (typeof onRetry === 'function') onRetry({ status: res.status, delayMs, attempt: transientRetries, maxRetries: retries });
            await waitMs(delayMs);
            continue;
        }

        if (res.status === 429) {
            const payload = await res.clone().json().catch(() => ({}));
            const serverDelayMs = getGeminiRetryDelayMs(res, payload);
            const dailyQuota = isGeminiDailyQuotaPayload(payload);
            const delayMs = Math.min(
                GEMINI_MAX_AUTOMATIC_RATE_LIMIT_WAIT_MS,
                Math.max(serverDelayMs || GEMINI_REQUEST_WINDOW_MS, 1000) + 350
            );
            const canRetry = !dailyQuota
                && rateLimitRetries < maxRateLimitRetries
                && (serverDelayMs || delayMs) <= GEMINI_MAX_AUTOMATIC_RATE_LIMIT_WAIT_MS;
            if (!canRetry) return res;
            rateLimitRetries += 1;
            if (typeof onRetry === 'function') onRetry({ status: res.status, delayMs, attempt: rateLimitRetries, maxRetries: maxRateLimitRetries });
            console.info(`Gemini rate limit reached; honoring Google's retry delay (${Math.ceil(delayMs / 1000)}s).`);
            await new Promise(resolve => setTimeout(resolve, delayMs));
            continue;
        }

        if (res.status === 503 && transientRetries < retries) {
            const delayMs = baseDelayMs * Math.pow(2, transientRetries) + Math.floor(Math.random() * 250);
            transientRetries += 1;
            if (typeof onRetry === 'function') onRetry({ status: res.status, delayMs, attempt: transientRetries, maxRetries: retries });
            console.info(`Gemini service temporarily unavailable; retrying in ${(delayMs / 1000).toFixed(1)}s (${transientRetries}/${retries}).`);
            await waitMs(delayMs);
            continue;
        }
        lastResponse = res;
        break;
    }
    return lastResponse;
}

function notifyGeminiWait(delayMs, reason = 'Free-tier request limit reached') {
    const seconds = Math.max(1, Math.ceil(delayMs / 1000));
    const message = `${reason}. Waiting ${seconds}s before one automatic retry…`;
    const loadingText = outputContainer?.querySelector?.('.loading-text');
    if (loadingText) loadingText.textContent = message;
    showToast(message, 'warning');
}

function fetchGeminiWithRetry(url, options, retryOptions = {}) {
    const suppliedOnRetry = retryOptions.onRetry;
    const suppliedOnWait = retryOptions.onWait;
    return queueGeminiRequest(() => fetchWithRetry(url, options, {
        ...retryOptions,
        isGeminiRequest: true,
        beforeAttempt: () => waitForGeminiRequestSlot(delayMs => {
            if (typeof suppliedOnWait === 'function') suppliedOnWait(delayMs);
            else notifyGeminiWait(delayMs, 'Gemini request pacing is active');
        }),
        onRetry: context => {
            if (typeof suppliedOnRetry === 'function') suppliedOnRetry(context);
            else if (context.status === 429) notifyGeminiWait(context.delayMs);
        }
    }));
}

async function createGeminiHttpError(response) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload?.error?.message || `HTTP ${response.status}`);
    error.status = response.status;
    error.retryAfterMs = getGeminiRetryDelayMs(response, payload);
    error.dailyQuota = isGeminiDailyQuotaPayload(payload);
    return error;
}

async function generateInfographicDataWithKeyRotation(topic) {
    const rotation = getGeminiApiKeyRotation();
    if (!rotation.length) throw new Error('No Gemini API keys are available.');

    const unblockedKeys = rotation.filter(keyRecord => !keyRecord.blocked);
    if (!unblockedKeys.length) {
        const error = new Error('All saved Gemini keys belong to projects that Google denied access. Resolve the restriction in Google Cloud or add a key from an accessible project.');
        error.status = 403;
        error.projectAccessDenied = true;
        throw error;
    }

    const availableKeys = unblockedKeys.filter(keyRecord => getGeminiKeyCooldownMs(keyRecord) <= 0);
    if (!availableKeys.length) {
        const retryAfterMs = Math.min(...unblockedKeys.map(getGeminiKeyCooldownMs).filter(Boolean));
        const error = new Error(`All saved Gemini keys are cooling down. Retry in about ${Math.max(1, Math.ceil(retryAfterMs / 1000))} seconds, or add a key from another Google Cloud project.`);
        error.status = 429;
        error.retryAfterMs = retryAfterMs;
        throw error;
    }

    let lastError = null;
    for (let index = 0; index < availableKeys.length; index += 1) {
        const keyRecord = availableKeys[index];
        setGeminiApiKeyStatus(keyRecord.id, 'trying', `Attempt ${index + 1} of ${availableKeys.length}`);
        try {
            const data = await generateInfographicData(keyRecord.key, topic, {
                // With another key available, rotate immediately instead of
                // waiting up to a minute to retry the exhausted project.
                maxRateLimitRetries: availableKeys.length > 1 ? 0 : 1
            });
            selectGeminiApiKey(keyRecord.id);
            recordGeminiKeyOutcome(keyRecord.id, true, 'Last generation succeeded');
            return data;
        } catch (error) {
            lastError = error;
            const message = getGeminiErrorMessage(error);
            if (isGeminiProjectAccessDeniedError(error)) {
                recordGeminiKeyBlocked(keyRecord.id);
                if (index < availableKeys.length - 1) {
                    showToast(`Gemini Key ${geminiApiKeys.indexOf(keyRecord) + 1} belongs to a denied project. Trying the next saved key…`, 'warning');
                    continue;
                }
                throw error;
            }
            if (isGeminiRateLimitError(error)) {
                recordGeminiKeyRateLimit(keyRecord.id, error);
                if (index < availableKeys.length - 1) {
                    showToast(`Gemini Key ${geminiApiKeys.indexOf(keyRecord) + 1} reached its project quota. Trying the next saved key…`, 'warning');
                    continue;
                }
                throw error;
            }
            if (isGeminiServiceUnavailableError(error)) {
                // A 503 is model capacity, not a bad key/project. Rotating keys
                // repeats the same overloaded request and can waste quota.
                setGeminiApiKeyStatus(keyRecord.id, 'ready', 'Key is valid; Gemini service is temporarily busy');
                throw error;
            }
            if (isGeminiResponseFormatError(error)) {
                setGeminiApiKeyStatus(keyRecord.id, 'ready', 'Key is valid; Gemini returned incomplete JSON');
                throw error;
            }
            recordGeminiKeyOutcome(keyRecord.id, false, message.slice(0, 180));
            if (index < availableKeys.length - 1) {
                showToast(`Gemini Key ${geminiApiKeys.indexOf(keyRecord) + 1} failed. Trying the next saved key...`, 'warning');
            }
        }
    }
    throw lastError || new Error('All saved Gemini API keys failed.');
}

async function generateInfographicData(apiKey, topic, requestOptions = {}) {
    const modelsToTry = await OphthalmicModels.candidates('gemini', apiKey);

    let lastError = null;
    const topicMode = isTopicMode(topic);
    const modeBlock = topicMode ? buildKnowledgeExpansionBlock() : buildPreservationBlock();

    const systemPrompt = `You are a world-class Ophthalmic Content Strategist, board-certified Ophthalmologist, and Information Designer.

Goal: Transform the user's input into a VIBRANT, COLORFUL, and VISUAL poster.

${modeBlock}

Guidelines:
1. **Visual Variety**: Use charts, warning boxes, mindmaps, mnemonics, and lists.
2. **Poster Layout**: The output will be arranged in a masonry grid. Important sections should be marked to span across the poster.
3. **Tone**: Educational yet highly engaging. Suitable for ophthalmology residents and fellows.
4. **Completeness**: Create as many sections as needed. ${topicMode ? 'Aim for 12-20+ sections for comprehensive coverage.' : 'Cover 100% of the input text.'}
5. **Medical Accuracy**: All medical content must be evidence-based and clinically accurate.
6. **Citations are mandatory**: Every section MUST include 1-3 real, directly relevant references in its "references" array, including etiologies, complications, differential diagnoses, investigations, management/treatment, and recent studies. Give a complete short citation plus a direct DOI, PubMed, or guideline URL. Never invent a source.

JSON Schema (Strict):
{
    "title": "A Punchy, Poster-Style Title",
    "summary": "A 2-3 sentence engaging summary.",
    "summary_illustration": "<svg ...> ... </svg>",
    "sections": [
        {
            "title": "Section Title",
            "icon": "valid_material_symbols_rounded_name",
            "type": "layout_type",
            "layout": "full_width" | "half_width",
            "color_theme": "blue" | "red" | "green" | "yellow" | "purple",
            "content": ...,
            "references": [
                { "citation": "Author(s). Article or guideline title. Journal/Publisher. Year.", "url": "https://doi.org/... or direct PubMed/guideline URL" }
            ]
        }
    ]
}

Layout Types & Content Rules:
1. "chart": { "type": "bar", "data": [ {"label": "Label A", "value": 80}, ... ] }
2. "red_flag": [ "Warning Sign 1", "Contraindication 2" ]
3. "remember": { "mnemonic": "ABCD", "explanation": "A for Age, B for..." }
4. "mindmap": { "center": "Main Concept", "branches": ["Branch A", "Branch B", ...] }
5. "key_point": [ "Point 1", "Point 2" ]
6. "process": [ "Step 1: ...", "Step 2: ..." ]
7. "plain_text": "Content string..."
8. "table": { "headers": ["Col 1", "Col 2"], "rows": [ ["Row 1 Col 1", "Row 1 Col 2"] ] }. Every row MUST be an array of cell strings with exactly one cell per header. Never use row objects, numeric row indexes, or empty placeholder cells.
9. Every section MUST contain a non-empty "references" array with 1-3 real, directly relevant sources. This includes causes, complications, DDx, investigations, management/treatment, and recent studies. Use a concise complete citation and a direct DOI, PubMed, or guideline URL. Never invent a source.

Design Focus:
- Cover ALL items in the input text. Do not pick "top 5" if there are 20 items.
- The Illustration should be high quality and relevant to Ophthalmology.
${topicMode ? '- Include epidemiological data as "chart" sections.\n- Include at least one "remember" mnemonic section.\n- Include management algorithm as a "process" section.' : ''}

User Topic/Text: "${topic}"`;

    for (let modelIndex = 0; modelIndex < modelsToTry.length; modelIndex += 1) {
        const modelName = modelsToTry[modelIndex];
        try {
            console.log(`Attempting to generate with model: ${modelName} (mode: ${topicMode ? 'TOPIC EXPANSION' : 'TEXT PRESERVATION'})`);

            const body = JSON.stringify({
                contents: [{ role: 'user', parts: [{ text: systemPrompt }] }],
                // Gemini 3.6+ rejects legacy sampling controls such as
                // temperature. The detailed system instruction supplies the
                // required consistency; leave sampling to the model default.
                generationConfig: {
                    maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
                    responseMimeType: 'application/json',
                    responseJsonSchema: INFOGRAPHIC_RESPONSE_JSON_SCHEMA
                }
            });

            const resp = await fetchGeminiWithRetry(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': apiKey
                },
                body
            }, {
                // Do not spend several retries on an overloaded primary model.
                // Fail over immediately and reserve backoff retries for the
                // final Flash-Lite capacity fallback.
                retries: modelIndex < modelsToTry.length - 1 ? 0 : 2,
                baseDelayMs: 2500,
                maxRateLimitRetries: modelIndex < modelsToTry.length - 1
                    ? 0
                    : (requestOptions.maxRateLimitRetries ?? 1),
                onRetry: context => {
                    if (context.status === 503) {
                        notifyGeminiWait(context.delayMs, `${modelName} is temporarily busy`);
                    } else if (context.status === 429) {
                        notifyGeminiWait(context.delayMs);
                    }
                }
            });

            if (!resp.ok) {
                throw await createGeminiHttpError(resp);
            }

            const data = await resp.json();
            const candidate = data?.candidates?.[0];
            const finishReason = String(candidate?.finishReason || '');
            const text = candidate?.content?.parts?.map(p => p.text).filter(Boolean).join('') || '';
            if (!text) throw new Error('Empty response from model');
            if (finishReason === 'MAX_TOKENS' || finishReason === 'MALFORMED_RESPONSE') {
                throw createInfographicResponseFormatError(new Error(candidate?.finishMessage || finishReason), finishReason);
            }

            const parsed = parseInfographicJsonResponse(text, { finishReason });
            normalizeInfographicTables(parsed, { rejectIndexOnly: true });
            parsed.generationPrompt = topic;
            await ensureSectionCitations(parsed, topic);
            OphthalmicModels.success('gemini', modelName);
            return parsed;

        } catch (error) {
            if (isGeminiRateLimitError(error)) console.info(`Model ${modelName} reached its project quota.`);
            else if (isGeminiServiceUnavailableError(error)) console.info(`Model ${modelName} is temporarily overloaded.`);
            else if (isGeminiProjectAccessDeniedError(error)) console.info(`Model ${modelName} is unavailable because Google denied this project access.`);
            else if (isGeminiResponseFormatError(error)) console.info(`Model ${modelName} returned incomplete JSON; trying the next stable model if available.`);
            else console.warn(`Failed with model ${modelName}:`, error);
            lastError = error;
            if (isGeminiCredentialError(error) || isGeminiProjectAccessDeniedError(error)) throw error;
            if (isGeminiRateLimitError(error) && modelIndex < modelsToTry.length - 1) {
                showToast(`${modelName} reached its quota. Trying ${modelsToTry[modelIndex + 1]}…`, 'warning');
                continue;
            }
            if (isGeminiRateLimitError(error)) throw error;
            if (isGeminiServiceUnavailableError(error) && modelIndex < modelsToTry.length - 1) {
                showToast(`${modelName} is temporarily busy. Trying ${modelsToTry[modelIndex + 1]}…`, 'warning');
                continue;
            }
        }
    }
    throw lastError || new Error("All models failed.");
}

async function generateInfographicDataOpenAI(apiKey, topic) {
    const modelsToTry = await OphthalmicModels.candidates('openai', apiKey);
    let lastError = null;
    const topicMode = isTopicMode(topic);

    const modeBlock = topicMode ? buildKnowledgeExpansionBlock() : buildPreservationBlock();

    const systemPrompt = `You are a world-class Ophthalmic Content Strategist, board-certified Ophthalmologist, and Information Designer.
You transform topics into VIBRANT, COLORFUL, VISUAL infographic posters.

${modeBlock}

Guidelines:
1. Visual Variety: Use charts, warning boxes, mindmaps, mnemonics, and lists.
2. Poster Layout: Output arranged in a masonry grid. Important sections span full width.
3. Tone: Educational yet highly engaging. Suitable for ophthalmology residents and fellows.
4. Completeness: ${topicMode ? 'Create 12-20+ sections for comprehensive coverage.' : 'Cover 100% of the input text context.'}
5. Medical Accuracy: All content must be evidence-based and clinically accurate.
6. Citations: EVERY section must contain a non-empty "references" array with 1-3 real, directly relevant sources. This applies to causes, complications, differential diagnoses, investigations, management/treatment, and recent studies. Use a concise complete citation and a direct DOI, PubMed, or guideline URL. Never invent a source.

You MUST respond with ONLY valid JSON (no markdown fences). JSON Schema:
{
    "title": "A Punchy, Poster-Style Title",
    "summary": "A 2-3 sentence engaging summary.",
    "summary_illustration": "<svg ...> ... </svg>",
    "sections": [
        {
            "title": "Section Title",
            "icon": "valid_material_symbols_rounded_name",
            "type": "layout_type",
            "layout": "full_width" | "half_width",
            "color_theme": "blue" | "red" | "green" | "yellow" | "purple",
            "content": ...,
            "references": [
                { "citation": "Author(s). Article or guideline title. Journal/Publisher. Year.", "url": "https://doi.org/... or direct PubMed/guideline URL" }
            ]
        }
    ]
}

Layout Types & Content Rules:
1. "chart": { "type": "bar", "data": [ {"label": "Label A", "value": 80} ] } (Values 0-100 relative)
2. "red_flag": [ "Warning Sign 1" ] (Theme MUST be 'red')
3. "remember": { "mnemonic": "ABCD", "explanation": "A for Age, B for..." }
4. "mindmap": { "center": "Main Concept", "branches": ["Branch A", "Branch B"] }
5. "key_point": [ "Point 1", "Point 2" ]
6. "process": [ "Step 1: ...", "Step 2: ..." ]
7. "plain_text": "Content string..."
8. "table": { "headers": ["Col 1", "Col 2"], "rows": [ ["R1C1", "R1C2"] ] }. Every row MUST be an array of cell strings with exactly one cell per header. Never use row objects, numeric row indexes, or empty placeholder cells.
9. Every section MUST contain a non-empty "references" array with 1-3 real, directly relevant sources. This includes causes, complications, DDx, investigations, management/treatment, and recent studies. Use a concise complete citation and a direct DOI, PubMed, or guideline URL. Never invent a source.

summary_illustration: Generate a valid, minimal SVG (flat, modern, vector art, iconic, viewBox set, primary color hsl(215, 90%, 45%)).

Design: Use "mindmap" for hierarchy, "red_flag" for contraindications, charts for data.
${topicMode ? 'Include epidemiological data as charts. Include at least one mnemonic. Include investigation workup as process/table. Include management algorithm as process.' : 'Include ALL items from input.'}`;


    for (const modelName of modelsToTry) {
        try {
            console.log(`Attempting OpenAI generation with model: ${modelName}`);
            const response = await fetch('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model: modelName,
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: `Create an ophthalmic infographic for the following topic/text:\n\n${topic}` }
                    ],
                    max_completion_tokens: 16000,
                    response_format: { type: 'json_object' }
                })
            });

            if (!response.ok) {
                const errBody = await response.json().catch(() => ({}));
                const errMsg = errBody?.error?.message || `HTTP ${response.status}`;
                if (response.status === 429 || response.status === 402 || response.status === 401 || response.status === 403) {
                    throw new Error(errMsg);
                }
                if (response.status === 404 || errMsg.includes('does not exist')) {
                    console.warn(`Model ${modelName} not available, trying next...`);
                    lastError = new Error(errMsg);
                    continue;
                }
                throw new Error(errMsg);
            }

            const result = await response.json();
            let text = result.choices?.[0]?.message?.content || '';
            const parsed = parseInfographicJsonResponse(text);
            normalizeInfographicTables(parsed, { rejectIndexOnly: true });
            parsed.generationPrompt = topic;
            await ensureSectionCitations(parsed, topic);
            OphthalmicModels.success('openai', modelName);
            return parsed;

        } catch (error) {
            console.warn(`Failed with OpenAI model ${modelName}:`, error);
            lastError = error;
            const msg = error.message || '';
            const isAccountError = msg.includes('quota') || msg.includes('billing') || msg.includes('rate_limit')
                || msg.includes('Incorrect API key') || msg.includes('authentication') || msg.includes('unauthorized');
            if (isAccountError || (msg && !msg.includes('404') && !msg.includes('does not exist'))) {
                throw error;
            }
        }
    }
    throw lastError || new Error("All OpenAI models failed.");
}

// Helper to escape HTML characters
/* ========================================
   MERGE DEDUPLICATION HELPERS
   ======================================== */

function _mdNormalize(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') {
        try { return JSON.stringify(v).toLowerCase().replace(/\s+/g, ' ').trim(); }
        catch { return ''; }
    }
    return String(v)
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
        .replace(/[.,;:!?\-\u2013\u2014()\[\]"']+/g, '')
        .trim();
}

function _mdDedupArray(arr) {
    const seen = new Set();
    const out = [];
    (arr || []).forEach(item => {
        if (item === null || item === undefined) return;
        const key = _mdNormalize(item);
        if (!key || seen.has(key)) return;
        seen.add(key);
        out.push(item);
    });
    return out;
}

function _mdMergeContent(type, existing, incoming, stats) {
    switch (type) {
        case 'plain_text': {
            const a = String(existing || '').trim();
            const b = String(incoming || '').trim();
            if (!a) return b;
            if (!b) return a;
            const na = _mdNormalize(a);
            const nb = _mdNormalize(b);
            if (na === nb || na.includes(nb) || nb.includes(na)) {
                stats.duplicatesRemoved += 1;
                return na.length >= nb.length ? a : b;
            }
            return a + '\n\n' + b;
        }
        case 'remember': {
            const a = existing || {};
            const b = incoming || {};
            if (!a.mnemonic && !a.explanation) return b;
            if (!b.mnemonic && !b.explanation) return a;
            if (_mdNormalize(a.mnemonic) === _mdNormalize(b.mnemonic)) {
                stats.duplicatesRemoved += 1;
                const explA = String(a.explanation || '');
                const explB = String(b.explanation || '');
                return {
                    mnemonic: a.mnemonic || b.mnemonic,
                    explanation: explA.length >= explB.length ? explA : explB
                };
            }
            return a;
        }
        case 'mindmap': {
            const a = existing || { center: '', branches: [] };
            const b = incoming || { center: '', branches: [] };
            const combined = [...(a.branches || []), ...(b.branches || [])];
            const dedup = _mdDedupArray(combined);
            stats.duplicatesRemoved += combined.length - dedup.length;
            return {
                center: a.center || b.center || 'Concept',
                branches: dedup
            };
        }
        case 'table': {
            const a = existing || { headers: [], rows: [] };
            const b = incoming || { headers: [], rows: [] };
            const headers = (a.headers && a.headers.length) ? a.headers : (b.headers || []);
            const seen = new Set();
            const rows = [];
            [...(a.rows || []), ...(b.rows || [])].forEach(row => {
                const key = Array.isArray(row)
                    ? row.map(c => _mdNormalize(c)).join('|')
                    : _mdNormalize(row);
                if (!key) return;
                if (seen.has(key)) { stats.duplicatesRemoved += 1; return; }
                seen.add(key);
                rows.push(row);
            });
            return { headers, rows };
        }
        case 'chart': {
            const a = existing || { type: 'bar', data: [] };
            const b = incoming || { type: 'bar', data: [] };
            const seen = new Set();
            const data = [];
            [...(a.data || []), ...(b.data || [])].forEach(d => {
                const key = _mdNormalize(d && d.label);
                if (!key) return;
                if (seen.has(key)) { stats.duplicatesRemoved += 1; return; }
                seen.add(key);
                data.push(d);
            });
            return { type: a.type || b.type || 'bar', data };
        }
        case 'key_point':
        case 'process':
        case 'red_flag':
        default: {
            if (Array.isArray(existing) && Array.isArray(incoming)) {
                const combined = [...existing, ...incoming];
                const dedup = _mdDedupArray(combined);
                stats.duplicatesRemoved += combined.length - dedup.length;
                return dedup;
            }
            if (Array.isArray(existing)) return existing;
            if (Array.isArray(incoming)) return incoming;
            if (typeof existing === 'string' && typeof incoming === 'string') {
                const na = _mdNormalize(existing);
                const nb = _mdNormalize(incoming);
                if (na === nb) { stats.duplicatesRemoved += 1; return existing; }
                return existing + '\n\n' + incoming;
            }
            return existing != null ? existing : incoming;
        }
    }
}

function buildDeduplicatedMergedInfographic(items, overrideTitle) {
    const stats = { duplicatesRemoved: 0, sectionsMerged: 0 };
    const titles = _mdDedupArray(items.map(i => i.title).filter(Boolean));
    const summaries = _mdDedupArray(items.map(i => i.summary || (i.data && i.data.summary)).filter(Boolean));
    const prompts = _mdDedupArray(
        items.map(i => i.data && (i.data.generationPrompt || i.data._topicInput)).filter(Boolean)
    );

    const mergedTitle = overrideTitle || titles.join(' + ') || 'Merged Infographic';
    const mergedSummary = summaries.join(' \u00B7 ');

    const sectionMap = new Map();
    items.forEach(item => {
        const sections = (item.data && item.data.sections) || [];
        sections.forEach(section => {
            if (!section || !section.type) return;
            const sig = _mdNormalize(section.title) + '::' + section.type;
            if (!sectionMap.has(sig)) {
                sectionMap.set(sig, JSON.parse(JSON.stringify(section)));
            } else {
                const existing = sectionMap.get(sig);
                existing.content = _mdMergeContent(section.type, existing.content, section.content, stats);
                if (!existing.icon && section.icon) existing.icon = section.icon;
                if (!existing.layout && section.layout) existing.layout = section.layout;
                if (!existing.color_theme && section.color_theme) existing.color_theme = section.color_theme;
                stats.sectionsMerged += 1;
            }
        });
    });

    const mergedSections = Array.from(sectionMap.values());
    const illustration = items.find(i => i.data && i.data.summary_illustration);

    return {
        title: mergedTitle,
        summary: mergedSummary,
        summary_illustration: illustration ? illustration.data.summary_illustration : undefined,
        sections: mergedSections,
        generationPrompt: prompts.length ? prompts.join('\n\n---\n\n') : undefined,
        _mergedFrom: items.map(i => ({ id: i.id, title: i.title })),
        _mergeStats: stats
    };
}

function escapeHtml(text) {
    if (!text) return '';
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function displayText(value) {
    if (value == null) return '';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    if (Array.isArray(value)) {
        return value.map(displayText).filter(Boolean).join(' | ');
    }
    if (typeof value === 'object') {
        const preferred = value.title || value.label || value.name || value.topic ||
            value.heading || value.text || value.description || value.content ||
            value.detail || value.body || value.value;
        if (preferred != null && preferred !== value) return displayText(preferred);
        const values = Object.values(value).map(displayText).filter(Boolean);
        return values.length ? values.join(' | ') : '';
    }
    return String(value);
}

function clampPercent(value) {
    const n = Number.parseFloat(String(value ?? '').replace('%', ''));
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(100, n));
}

// Utility: Update the category badge on the currently displayed infographic
function updateInfographicCategoryBadge(newChapterId) {
    const badge = document.getElementById('infographic-category-badge');
    if (!badge) return;
    const chapter = DEFAULT_CHAPTERS.find(c => c.id === newChapterId);
    if (chapter && newChapterId !== 'uncategorized') {
        badge.style.display = 'inline-flex';
        badge.style.background = chapter.color;
        badge.dataset.chapterId = newChapterId;
        badge.innerHTML = `<span class="material-symbols-rounded" style="font-size: 14px;">folder</span> ${chapter.name}`;
    } else {
        badge.style.display = 'none';
        badge.dataset.chapterId = 'uncategorized';
    }
    // Also update the currentInfographicData if available
    if (currentInfographicData) {
        currentInfographicData.chapterId = newChapterId;
    }
}

// ═══════════════════════════════════════════════════════════════════════
// MATERIAL SYMBOLS ICON SANITIZER
// Maps AI-generated icon names that are NOT valid Material Symbols
// to their closest valid equivalents. Prevents broken/empty icon boxes.
// ═══════════════════════════════════════════════════════════════════════
const ICON_FALLBACK_MAP = {
    // ═══════════ Broken AI-generated icon names → valid Material Symbols ═══════════
    // (These icon names were being emitted by the model but don't exist in the
    //  Material Symbols Rounded font, so they rendered as literal text.)
    'farsight': 'visibility',
    'farsightedness_icon': 'visibility',
    'far_sight': 'visibility',
    'monitored_heart': 'monitor_heart',
    'monitor_heart_beat': 'monitor_heart',
    'heart_monitor': 'monitor_heart',
    'monitoring_heart': 'monitor_heart',
    'fluid_meditation': 'self_improvement',
    'fluid_meditate': 'self_improvement',
    'meditation_fluid': 'self_improvement',
    'biomedical_extraction': 'biotech',
    'biomed_extraction': 'biotech',
    'bio_extraction': 'biotech',
    'biomedical': 'biotech',
    'red_flag': 'flag',
    'red_flag_icon': 'flag',
    'redflag': 'flag',
    'warning_flag': 'flag',
    'caution_flag': 'flag',
    'pediatric_care': 'child_care',
    'paediatric_care': 'child_care',
    'pediatrics': 'child_care',
    'paediatrics': 'child_care',
    'pediatric_icon': 'child_care',
    'surgical_sterilization': 'sanitizer',
    'surgical_sterilisation': 'sanitizer',
    'sterilization': 'sanitizer',
    'sterilisation': 'sanitizer',
    'sterile': 'sanitizer',
    'laboratory_profile': 'labs',
    'lab_profile': 'labs',
    'laboratory_icon': 'labs',
    'laboratory_test': 'labs',
    'labs_icon': 'labs',
    'complications': 'warning',
    'complication': 'warning',
    'complications_icon': 'warning',

    // Custom requested additions
    'mindmap': 'account_tree',
    'mind_map': 'account_tree',
    'remember': 'lightbulb',
    'knife_slicer': 'content_cut',
    'slicer': 'content_cut',
    'knife': 'content_cut',
    'scalpel': 'content_cut',
    'instruments': 'content_cut',
    'surgical_instruments': 'content_cut',
    'surgical_mask': 'masks',
    'emergency': 'emergency',
    'heart': 'favorite',

    // Science & Medical - common AI-generated invalid names
    'microscope': 'biotech',
    'dna': 'genetics',
    'gene': 'genetics',
    'genetics_icon': 'genetics',
    'molecule': 'science',
    'atom': 'science',
    'flask': 'science',
    'test_tube': 'science',
    'lab': 'science',
    'laboratory': 'science',
    'beaker': 'science',
    'experiment': 'science',
    'research': 'biotech',
    'heart_pulse': 'cardiology',
    'heartbeat': 'cardiology',
    'heart_rate': 'cardiology',
    'pulse': 'cardiology',
    'heart': 'favorite',
    'stethoscope': 'stethoscope_check',
    'syringe': 'vaccines',
    'injection': 'vaccines',
    'needle': 'vaccines',
    'pill': 'medication',
    'pills': 'medication',
    'capsule': 'medication',
    'drug': 'medication',
    'medicine': 'medication',
    'prescription': 'clinical_notes',
    'hospital': 'local_hospital',
    'clinic': 'local_hospital',
    'ambulance': 'emergency',
    'first_aid': 'medical_services',
    'bandage': 'healing',
    'wound': 'healing',
    'bone': 'orthopedics',
    'skeleton': 'orthopedics',
    'brain': 'psychology',
    'neurology': 'psychology',
    'mental': 'psychology',
    'lung': 'pulmonology',
    'lungs': 'pulmonology',
    'breathing': 'pulmonology',
    'stomach': 'gastroenterology',
    'kidney': 'nephrology',
    'liver': 'hepatology',
    'sickle_cell': 'bloodtype',
    'sickle': 'bloodtype',
    'blood': 'bloodtype',
    'blood_drop': 'bloodtype',
    'virus': 'coronavirus',
    'bacteria': 'coronavirus',
    'germ': 'coronavirus',
    'infection': 'coronavirus',
    'microbe': 'coronavirus',
    'pathogen': 'coronavirus',
    'thermometer': 'device_thermostat',
    'temperature': 'device_thermostat',
    'fever': 'device_thermostat',
    'scan': 'radiology',
    'xray': 'radiology',
    'x_ray': 'radiology',
    'ct_scan': 'radiology',
    'mri': 'radiology',
    'imaging': 'radiology',
    'ultrasound': 'radiology',

    // Eye / Ophthalmology specific
    'eye': 'visibility',
    'eyes': 'visibility',
    'vision': 'visibility',
    'sight': 'visibility',
    'retina': 'visibility',
    'cornea': 'visibility',
    'pupil': 'visibility',
    'lens_eye': 'visibility',
    'ophthalmology': 'visibility',
    'optic': 'visibility',
    'eyeglasses': 'eyeglasses',
    'glasses': 'eyeglasses',
    'spectacles': 'eyeglasses',
    'blind': 'visibility_off',
    'blindness': 'visibility_off',
    'eye_closed': 'visibility_off',

    // Charts & Data
    'chart': 'bar_chart',
    'graph': 'bar_chart',
    'bar_graph': 'bar_chart',
    'histogram': 'bar_chart',
    'pie_chart': 'pie_chart',
    'line_chart': 'show_chart',
    'line_graph': 'show_chart',
    'trend': 'trending_up',
    'statistics': 'query_stats',
    'stats': 'query_stats',
    'data': 'analytics',
    'analysis': 'analytics',
    'analyze': 'analytics',
    'analytics_icon': 'analytics',
    'metrics': 'analytics',
    'measure': 'straighten',
    'measurement': 'straighten',
    'scale': 'scale',
    'ruler': 'straighten',

    // Documents & Learning
    'book': 'menu_book',
    'textbook': 'menu_book',
    'reference': 'menu_book',
    'bibliography': 'menu_book',
    'library': 'local_library',
    'study': 'school',
    'education': 'school',
    'learn': 'school',
    'teach': 'school',
    'lecture': 'school',
    'graduation': 'school',
    'certificate': 'workspace_premium',
    'diploma': 'workspace_premium',
    'document': 'description',
    'file': 'description',
    'paper': 'description',
    'report': 'summarize',
    'summary': 'summarize',
    'notes': 'clinical_notes',
    'note': 'clinical_notes',
    'clipboard': 'assignment',
    'checklist_icon': 'checklist',
    'todo': 'checklist',
    'pencil': 'edit',
    'pen': 'edit',
    'write': 'edit',
    'compose': 'edit_note',

    // People & Body
    'person': 'person',
    'user': 'person',
    'patient': 'personal_injury',
    'doctor': 'medical_information',
    'surgeon': 'medical_information',
    'nurse': 'medical_information',
    'team': 'groups',
    'group': 'groups',
    'people': 'groups',
    'family': 'family_restroom',
    'child': 'child_care',
    'baby': 'child_care',
    'infant': 'child_care',
    'elderly': 'elderly',
    'hand': 'back_hand',
    'finger': 'back_hand',
    'touch': 'touch_app',

    // Navigation & Markers
    'target': 'gps_fixed',
    'bullseye': 'gps_fixed',
    'aim': 'gps_fixed',
    'focus': 'center_focus_strong',
    'crosshair': 'gps_fixed',
    'pin': 'push_pin',
    'marker': 'push_pin',
    'location': 'location_on',
    'map': 'map',
    'compass': 'explore',
    'navigate': 'navigation',
    'direction': 'navigation',
    'arrow': 'arrow_forward',
    'pointer': 'arrow_forward',
    'path': 'route',
    'road': 'route',

    // Warning & Status
    'danger': 'dangerous',
    'hazard': 'dangerous',
    'toxic': 'dangerous',
    'caution': 'warning',
    'alert': 'warning',
    'alarm': 'alarm',
    'exclamation': 'priority_high',
    'important': 'priority_high',
    'urgent': 'priority_high',
    'critical': 'emergency',
    'stop': 'block',
    'forbidden': 'block',
    'banned': 'block',
    'error_icon': 'error',
    'bug': 'bug_report',
    'issue': 'bug_report',

    // Common objects
    'key': 'key',
    'lock': 'lock',
    'unlock': 'lock_open',
    'shield': 'shield',
    'protect': 'shield',
    'defense': 'shield',
    'security': 'security',
    'safe': 'security',
    'clock': 'schedule',
    'time': 'schedule',
    'timer': 'timer',
    'hourglass': 'hourglass_empty',
    'calendar': 'calendar_today',
    'date': 'calendar_today',
    'bell': 'notifications',
    'notification': 'notifications',
    'mail': 'mail',
    'email': 'mail',
    'envelope': 'mail',
    'phone': 'phone',
    'call': 'phone',
    'camera': 'photo_camera',
    'photo': 'photo_camera',
    'image': 'image',
    'picture': 'image',
    'video': 'videocam',
    'film': 'movie',
    'play': 'play_arrow',
    'music': 'music_note',
    'speaker': 'volume_up',
    'volume': 'volume_up',
    'microphone': 'mic',
    'mic': 'mic',
    'battery': 'battery_full',
    'power': 'power',
    'plug': 'power',
    'lightning': 'bolt',
    'bolt': 'bolt',
    'electricity': 'bolt',
    'fire': 'local_fire_department',
    'flame': 'local_fire_department',
    'water': 'water_drop',
    'drop': 'water_drop',
    'droplet': 'water_drop',
    'sun': 'light_mode',
    'sunshine': 'light_mode',
    'bright': 'light_mode',
    'moon': 'dark_mode',
    'night': 'dark_mode',
    'cloud': 'cloud',
    'weather': 'cloud',
    'rain': 'rainy',
    'snow': 'ac_unit',
    'wind': 'air',
    'tree': 'park',
    'plant': 'eco',
    'leaf': 'eco',
    'nature': 'eco',
    'flower': 'local_florist',
    'animal': 'pets',
    'pet': 'pets',
    'dog': 'pets',
    'cat': 'pets',
    'globe': 'public',
    'world': 'public',
    'earth': 'public',
    'planet': 'public',
    'star': 'star',
    'stars': 'star',
    'rating': 'star',
    'diamond': 'diamond',
    'gem': 'diamond',
    'trophy': 'emoji_events',
    'award': 'emoji_events',
    'medal': 'military_tech',
    'crown': 'workspace_premium',
    'king': 'workspace_premium',
    'queen': 'workspace_premium',

    // Technology
    'computer': 'computer',
    'laptop': 'laptop',
    'desktop': 'desktop_windows',
    'monitor': 'desktop_windows',
    'screen': 'desktop_windows',
    'mobile': 'smartphone',
    'smartphone': 'smartphone',
    'tablet': 'tablet',
    'wifi': 'wifi',
    'internet': 'language',
    'web': 'language',
    'browser': 'language',
    'website': 'language',
    'link': 'link',
    'chain': 'link',
    'code': 'code',
    'programming': 'code',
    'terminal': 'terminal',
    'database': 'storage',
    'server': 'dns',
    'cloud_computing': 'cloud',
    'download': 'download',
    'upload': 'upload',
    'refresh': 'refresh',
    'sync': 'sync',
    'settings': 'settings',
    'gear': 'settings',
    'cog': 'settings',
    'wrench': 'build',
    'tool': 'build',
    'tools': 'build',
    'hammer': 'build',
    'robot': 'smart_toy',
    'ai': 'smart_toy',

    // Rehabilitation / Therapy
    'rehabilitation': 'accessibility_new',
    'therapy': 'accessibility_new',
    'recovery': 'healing',
    'rehab': 'accessibility_new',
    'physiotherapy': 'accessibility_new',
    'exercise': 'fitness_center',
    'workout': 'fitness_center',
    'gym': 'fitness_center',
    'muscle': 'fitness_center',
    'strength': 'fitness_center',
    'yoga': 'self_improvement',
    'meditation': 'self_improvement',
    'wellness': 'spa',
    'spa': 'spa',
    'relax': 'spa',
    'biometrics': 'fingerprint',
    'fingerprint': 'fingerprint',
    'identity': 'fingerprint',
    'identification': 'badge',

    // Misc frequently generated
    'hole': 'radio_button_unchecked',
    'circle_outline': 'radio_button_unchecked',
    'ring': 'radio_button_unchecked',
    'dot': 'fiber_manual_record',
    'spot': 'fiber_manual_record',
    'point': 'fiber_manual_record',
    'legend': 'format_list_bulleted',
    'list_icon': 'format_list_bulleted',
    'bullet': 'format_list_bulleted',
    'numbered_list': 'format_list_numbered',
    'process': 'account_tree',
    'steps': 'format_list_numbered',
    'step': 'looks_one',
    'number': 'tag',
    'hash': 'tag',
    'hashtag': 'tag',
    'label': 'label',
    'tag_icon': 'label',
    'category': 'category',
    'folder': 'folder',
    'box': 'inventory_2',
    'package': 'inventory_2',
    'container': 'inventory_2',
    'basket': 'shopping_basket',
    'cart': 'shopping_cart',
    'bag': 'shopping_bag',
    'gift': 'redeem',
    'present': 'redeem',
    'money': 'payments',
    'cash': 'payments',
    'dollar': 'attach_money',
    'currency': 'attach_money',
    'coin': 'monetization_on',
    'bank': 'account_balance',
    'building': 'apartment',
    'house': 'home',
    'home_icon': 'home',
    'puzzle': 'extension',
    'jigsaw': 'extension',
    'magic': 'auto_fix_high',
    'wand': 'auto_fix_high',
    'sparkle': 'auto_awesome',
    'shine': 'auto_awesome',
    'glow': 'auto_awesome',
    'idea': 'lightbulb',
    'bulb': 'lightbulb',
    'lamp': 'lightbulb',
    'light': 'lightbulb',
    'think': 'lightbulb',
    'thought': 'lightbulb',
    'brain_idea': 'lightbulb',
    'question': 'help',
    'help_icon': 'help',
    'faq': 'help',
    'info_icon': 'info',
    'information': 'info',
    'about': 'info',
    'check': 'check_circle',
    'tick': 'check_circle',
    'done': 'check_circle',
    'success': 'check_circle',
    'correct': 'check_circle',
    'approve': 'check_circle',
    'close_icon': 'cancel',
    'cross': 'cancel',
    'x': 'cancel',
    'deny': 'cancel',
    'reject': 'cancel',
    'plus': 'add_circle',
    'add_icon': 'add_circle',
    'new': 'add_circle',
    'minus': 'remove_circle',
    'remove': 'remove_circle',
    'subtract': 'remove_circle',
    'compare': 'compare_arrows',
    'versus': 'compare_arrows',
    'vs': 'compare_arrows',
    'swap': 'swap_horiz',
    'exchange': 'swap_horiz',
    'switch': 'swap_horiz',
    'split': 'call_split',
    'branch': 'call_split',
    'merge': 'merge',
    'combine': 'merge',
    'connect': 'hub',
    'network': 'hub',
    'hub_icon': 'hub',
    'node': 'hub',
    'tree_structure': 'account_tree',
    'hierarchy': 'account_tree',
    'organization': 'account_tree',
    'flowchart': 'account_tree',
    'process_icon': 'account_tree',
    'workflow': 'account_tree',
    'cycle': 'autorenew',
    'loop': 'autorenew',
    'repeat': 'autorenew',
    'recycle': 'autorenew',
    'rotate': 'autorenew',
    'layer': 'layers',
    'layers_icon': 'layers',
    'stack': 'layers',
    'filter_icon': 'filter_list',
    'sort': 'sort',
    'order': 'sort',
    'arrange': 'sort',
    'search_icon': 'search',
    'find': 'search',
    'lookup': 'search',
    'magnify': 'search',
    'zoom': 'zoom_in',
    'expand': 'open_in_full',
    'fullscreen': 'fullscreen',
    'minimize': 'close_fullscreen',
    'shrink': 'close_fullscreen',
    'crop': 'crop',
    'cut': 'content_cut',
    'scissors': 'content_cut',
    'copy': 'content_copy',
    'paste': 'content_paste',
    'share': 'share',
    'send': 'send',
    'forward': 'forward',
    'reply': 'reply',
    'undo': 'undo',
    'redo': 'redo',
    'save_icon': 'save',
    'floppy': 'save',
    'print': 'print',
    'printer': 'print',
    'delete_icon': 'delete',
    'trash': 'delete',
    'bin': 'delete',
    'recycle_bin': 'delete',

    // ═══════════════ Additional AI-generated invalid names ═══════════════
    // Blood / Cardiovascular
    'blood_type': 'bloodtype',
    'blood_group': 'bloodtype',
    'bloodtype_icon': 'bloodtype',
    'transfusion': 'bloodtype',
    'hematology': 'bloodtype',
    'haematology': 'bloodtype',
    'vascular': 'cardiology',
    'artery': 'cardiology',
    'vein': 'cardiology',
    'circulation': 'cardiology',
    'cardiac': 'cardiology',

    // Radiation / Nuclear
    'radioactive': 'radiology',
    'radiation': 'radiology',
    'nuclear': 'radiology',
    'radiotherapy': 'radiology',
    'gamma': 'radiology',
    'isotope': 'radiology',
    'radioactivity': 'radiology',

    // Geometry / Spatial
    'triangulation': 'change_history',
    'triangle': 'change_history',
    'pyramid': 'change_history',
    'delta': 'change_history',
    'angle': 'square_foot',
    'geometry': 'square_foot',
    'shape': 'category',
    'square': 'crop_square',
    'rectangle': 'crop_square',
    'hexagon': 'hexagon',
    'pentagon': 'pentagon',
    'octagon': 'stop',
    'oval': 'radio_button_unchecked',
    'sphere': 'public',

    // Vision / Optics (extended)
    'farsightedness': 'eyeglasses',
    'hyperopia_icon': 'eyeglasses',
    'nearsightedness': 'eyeglasses',
    'myopia_icon': 'eyeglasses',
    'astigmatism_icon': 'eyeglasses',
    'presbyopia_icon': 'eyeglasses',
    'refraction_icon': 'eyeglasses',
    'visual_acuity': 'visibility',
    'eye_exam': 'visibility',
    'eye_test': 'visibility',
    'eye_chart': 'visibility',
    'snellen': 'visibility',
    'ophthalmoscope': 'visibility',
    'slit_lamp': 'visibility',
    'tonometer': 'speed',
    'iop_icon': 'speed',
    'pressure': 'speed',
    'intraocular': 'visibility',
    'fundus': 'visibility',
    'macula': 'visibility',
    'fovea': 'visibility',
    'optic_nerve': 'visibility',
    'optic_disc': 'visibility',
    'visual_field': 'grid_view',
    'perimetry': 'grid_view',
    'gonioscopy': 'visibility',
    'pachymetry': 'straighten',
    'keratometry': 'straighten',

    // Surgery / Procedures (extended)
    'scalpel': 'content_cut',
    'surgery': 'medical_services',
    'operate': 'medical_services',
    'incision': 'content_cut',
    'suture': 'healing',
    'stitch': 'healing',
    'clamp': 'build',
    'forceps': 'build',
    'retractor': 'build',
    'cannula': 'vaccines',
    'catheter': 'vaccines',
    'drain': 'water_drop',
    'implant': 'settings_accessibility',
    'prosthesis': 'settings_accessibility',
    'graft': 'healing',
    'transplant': 'healing',

    // Anatomy (extended)
    'skull': 'psychology',
    'spine': 'straighten',
    'joint': 'accessibility_new',
    'tendon': 'accessibility_new',
    'ligament': 'accessibility_new',
    'nerve': 'psychology',
    'neuron': 'psychology',
    'synapse': 'psychology',
    'cell': 'biotech',
    'tissue': 'biotech',
    'organ': 'biotech',
    'membrane': 'layers',
    'epithelium': 'layers',
    'endothelium': 'layers',

    // Miscellaneous medical
    'diagnosis': 'assignment',
    'prognosis': 'trending_up',
    'etiology': 'help_outline',
    'aetiology': 'help_outline',
    'pathology': 'biotech',
    'histology': 'biotech',
    'cytology': 'biotech',
    'biopsy_icon': 'biotech',
    'specimen': 'biotech',
    'culture': 'biotech',
    'sensitivity_icon': 'biotech',
    'antibiotic': 'medication',
    'antifungal': 'medication',
    'antiviral': 'medication',
    'steroid': 'medication',
    'immunosuppressant': 'medication',
    'chemotherapy': 'medication',
    'dosage': 'medication',
    'prescription_icon': 'clinical_notes',
    'clinical': 'clinical_notes',
    'ward': 'local_hospital',
    'icu': 'local_hospital',
    'emergency_room': 'emergency',
    'er': 'emergency',
    'triage': 'assignment',
    'referral': 'send',
    'follow_up': 'event_repeat',
    'followup': 'event_repeat',
    'review': 'rate_review',
    'audit': 'fact_check',
    'guideline': 'rule',
    'protocol_icon': 'rule',
    'consent': 'handshake',
    'handshake': 'handshake',
    'agreement': 'handshake',

    // Symbols & Misc
    'infinity': 'all_inclusive',
    'infinite': 'all_inclusive',
    'percentage': 'percent',
    'percent_icon': 'percent',
    'ratio': 'percent',
    'fraction': 'percent',
    'equal': 'drag_handle',
    'equals': 'drag_handle',
    'greater': 'chevron_right',
    'less': 'chevron_left',
    'up_arrow': 'arrow_upward',
    'down_arrow': 'arrow_downward',
    'increase': 'trending_up',
    'decrease': 'trending_down',
    'rise': 'trending_up',
    'fall': 'trending_down',
    'growth': 'trending_up',
    'decline': 'trending_down',
    'positive': 'add_circle',
    'negative': 'remove_circle',
    'normal': 'check_circle',
    'abnormal': 'error',
    'elevated': 'arrow_upward',
    'reduced': 'arrow_downward',
    'bilateral': 'compare_arrows',
    'unilateral': 'arrow_forward',
    'acute': 'bolt',
    'chronic': 'schedule',
    'recurrent': 'autorenew',
    'progressive': 'trending_up',
    'stable': 'horizontal_rule',
    'resolved': 'check_circle',

    // Weather / Environment (extended)
    'toxic_icon': 'dangerous',
    'chemical': 'science',
    'formula': 'functions',
    'equation': 'functions',
    'math': 'calculate',
    'calculation': 'calculate',
    'calculator': 'calculate',
    'abacus': 'calculate',
};

/**
 * Sanitize an icon name to ensure it's a valid Material Symbols Rounded icon.
 * Maps common AI-generated invalid names to valid equivalents.
 * Falls back to a safe default if the icon is unknown.
 */
function sanitizeMaterialIcon(iconName) {
    if (!iconName || typeof iconName !== 'string') return 'auto_awesome';

    // Clean up the icon name by lowering case and replacing hyphens
    let cleaned = iconName.trim().toLowerCase().replace(/-/g, '_');

    // Remove any wrapping parentheses, brackets, or quotes often generated by AI
    cleaned = cleaned.replace(/[()\[\]{}"']/g, '').trim();

    // If it's a comma-separated list like "kidney, sickle_cell", take the first item
    if (cleaned.includes(',')) {
        cleaned = cleaned.split(',')[0].trim();
    }

    // Check if it's in our fallback map (known invalid → valid mapping)
    if (ICON_FALLBACK_MAP[cleaned]) {
        const mapped = ICON_FALLBACK_MAP[cleaned];
        return SAFE_MATERIAL_ICONS.has(mapped) ? mapped : 'auto_awesome';
    }

    // Unknown ligatures render as their literal text in Material Symbols. Only
    // allow the small, verified set used by this app; all other model output
    // falls back to a reliable glyph instead of a broken/falsy symbol.
    if (SAFE_MATERIAL_ICONS.has(cleaned)) {
        return cleaned;
    }

    return 'auto_awesome';
}

const SAFE_MATERIAL_ICONS = new Set([
    'auto_awesome', 'visibility', 'visibility_off', 'warning', 'flag',
    'priority_high', 'error', 'emergency', 'medical_services', 'biotech',
    'science', 'genetics', 'local_hospital', 'medication', 'vaccines',
    'healing', 'content_cut', 'build', 'surgical', 'stethoscope_check',
    'clinical_notes', 'assignment', 'task_alt', 'check_circle', 'block',
    'do_not_disturb_on', 'account_tree', 'compare_arrows', 'bar_chart',
    'pie_chart', 'show_chart', 'analytics', 'query_stats', 'trending_up',
    'lightbulb', 'psychology', 'menu_book', 'school', 'groups', 'person',
    'child_care', 'elderly', 'back_hand', 'folder', 'category', 'inventory_2',
    'description', 'summarize', 'list_alt', 'format_list_bulleted',
    'format_list_numbered', 'dashboard', 'image', 'photo_library',
    'photo_camera', 'videocam', 'play_arrow', 'schedule', 'calendar_today',
    'notifications', 'search', 'filter_list', 'settings', 'sync', 'refresh',
    'cloud', 'cloud_download', 'cloud_upload', 'download', 'upload', 'home',
    'fullscreen', 'close_fullscreen', 'open_in_full', 'close', 'celebration',
    'star', 'stars', 'favorite', 'public', 'explore', 'location_on',
    'eyeglasses', 'center_focus_strong', 'speed', 'radiology', 'straighten',
    'human_greeting_proximity', 'sick', 'report_problem', 'dangerous',
    'masks', 'sanitizer', 'bloodtype', 'coronavirus', 'device_thermostat',
    'accessibility_new', 'fitness_center', 'spa', 'fingerprint', 'help',
    'help_outline', 'info', 'cancel', 'add_circle', 'remove_circle',
    'arrow_forward', 'arrow_forward_ios', 'arrow_upward', 'arrow_downward',
    'swap_horiz', 'call_split', 'merge', 'hub', 'autorenew', 'layers',
    'crop_square', 'radio_button_unchecked', 'fiber_manual_record', 'hexagon',
    'bookmark', 'timeline', 'table_chart', 'grid_view', 'apps', 'lab_profile',
    'labs', 'monitor_heart', 'cardiology', 'pulmonology', 'gastroenterology',
    'nephrology', 'hepatology', 'orthopedics', 'psychology', 'circle'
]);

function stripDisplayMarkdown(value) {
    return String(value ?? '')
        .replace(/\*\*|__/g, '')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

const SAFE_SUMMARY_SVG_ELEMENTS = new Set([
    'svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon',
    'text', 'tspan', 'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath',
    'mask', 'filter', 'fedropshadow', 'fegaussianblur', 'feoffset', 'feblend',
    'fecolormatrix', 'title', 'desc'
]);
const SAFE_SUMMARY_SVG_ATTRIBUTES = new Set([
    'xmlns', 'viewbox', 'preserveaspectratio', 'width', 'height', 'x', 'y', 'x1',
    'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'fill',
    'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray',
    'stroke-opacity', 'fill-opacity', 'opacity', 'transform', 'offset', 'stop-color',
    'stop-opacity', 'gradientunits', 'gradienttransform', 'fx', 'fy', 'spreadmethod',
    'text-anchor', 'dominant-baseline', 'font-size', 'font-family', 'font-weight',
    'clip-path', 'mask', 'filter', 'id', 'class', 'role', 'aria-label', 'style',
    'dx', 'dy', 'stddeviation', 'flood-color', 'flood-opacity', 'in', 'in2',
    'result', 'type', 'values'
]);
const SAFE_SUMMARY_SVG_NUMERIC_ATTRIBUTES = new Set([
    'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx',
    'ry', 'stroke-width', 'stroke-opacity', 'fill-opacity', 'opacity', 'offset',
    'font-size', 'dx', 'dy', 'stddeviation', 'flood-opacity', 'fx', 'fy'
]);
const SAFE_SUMMARY_SVG_STYLE_PROPERTIES = new Set([
    'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
    'stroke-dasharray', 'stroke-opacity', 'fill-opacity', 'opacity', 'stop-color',
    'stop-opacity', 'font-size', 'font-family', 'font-weight', 'text-anchor',
    'dominant-baseline', 'filter'
]);

function isSafeSummarySvgAttributeValue(name, value) {
    const text = String(value || '').trim();
    if (!text || /(?:javascript:|data:|https?:|@import|expression\s*\(|<|>)/i.test(text)) return false;
    if (/url\s*\(/i.test(text) && !/^url\(\s*#[A-Za-z_][\w:.-]*\s*\)$/i.test(text)) return false;
    if (SAFE_SUMMARY_SVG_NUMERIC_ATTRIBUTES.has(name)) {
        return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/i.test(text);
    }
    if (name === 'viewbox') {
        return text.split(/[\s,]+/).filter(Boolean).length === 4
            && text.split(/[\s,]+/).filter(Boolean).every(part => Number.isFinite(Number(part)));
    }
    if (name === 'd') return /^[MmLlHhVvCcSsQqTtAaZz0-9eE+.,\s-]+$/.test(text);
    if (name === 'points') return /^[0-9eE+.,\s-]+$/.test(text);
    return true;
}

function sanitizeSummarySvgStyle(value) {
    return String(value || '').split(';').map(declaration => declaration.trim()).filter(Boolean)
        .map(declaration => {
            const separator = declaration.indexOf(':');
            if (separator <= 0) return '';
            const property = declaration.slice(0, separator).trim().toLowerCase();
            const propertyValue = declaration.slice(separator + 1).trim();
            if (!SAFE_SUMMARY_SVG_STYLE_PROPERTIES.has(property)
                || !isSafeSummarySvgAttributeValue(property, propertyValue)) return '';
            return `${property}:${propertyValue}`;
        }).filter(Boolean).join(';');
}

function sanitizeSummaryIllustrationSvg(markup) {
    if (typeof markup !== 'string') return '';
    const svgMatch = markup.trim().match(/<svg\b[\s\S]*?<\/svg>/i);
    if (!svgMatch) return '';
    const documentNode = new DOMParser().parseFromString(svgMatch[0], 'image/svg+xml');
    if (documentNode.querySelector('parsererror')) return '';
    const root = documentNode.documentElement;
    if (String(root?.localName || '').toLowerCase() !== 'svg') return '';

    [root, ...root.querySelectorAll('*')].forEach(element => {
        const elementName = String(element.localName || '').toLowerCase();
        if (!SAFE_SUMMARY_SVG_ELEMENTS.has(elementName)) {
            element.remove();
            return;
        }
        [...element.attributes].forEach(attribute => {
            const name = attribute.name.toLowerCase();
            if (!SAFE_SUMMARY_SVG_ATTRIBUTES.has(name)) {
                element.removeAttribute(attribute.name);
                return;
            }
            if (name === 'style') {
                const safeStyle = sanitizeSummarySvgStyle(attribute.value);
                if (safeStyle) element.setAttribute('style', safeStyle);
                else element.removeAttribute(attribute.name);
                return;
            }
            if (!isSafeSummarySvgAttributeValue(name, attribute.value)) {
                element.removeAttribute(attribute.name);
            }
        });
    });
    if (!root.getAttribute('viewBox')) root.setAttribute('viewBox', '0 0 200 120');
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return new XMLSerializer().serializeToString(root);
}

function healDisplayContent(value) {
    let changed = false;
    if (typeof value === 'string') return { value: stripDisplayMarkdown(value), changed: stripDisplayMarkdown(value) !== value };
    if (Array.isArray(value)) {
        value.forEach((entry, index) => {
            const repaired = healDisplayContent(entry);
            if (repaired.changed) { value[index] = repaired.value; changed = true; }
        });
        return { value, changed };
    }
    if (value && typeof value === 'object') {
        Object.entries(value).forEach(([key, entry]) => {
            // Keep image data and SVG/HTML markup intact.
            if (/^(imgUrl|dataUrl|src|html|svg)$/i.test(key)) return;
            const repaired = healDisplayContent(entry);
            if (repaired.changed) { value[key] = repaired.value; changed = true; }
        });
    }
    return { value, changed };
}

function fallbackIconForSection(section = {}) {
    const topic = `${section.title || ''} ${section.type || ''}`.toLowerCase();
    if (/red flag|warning|urgent|emerg/.test(topic)) return 'warning';
    if (/surg|incision|vitrect|procedure/.test(topic)) return 'medical_services';
    if (/investig|scan|imaging|test|lab/.test(topic)) return 'biotech';
    if (/chart|data|stat|epidemiol/.test(topic)) return 'bar_chart';
    if (/eye|retina|cornea|optic|vision|pupil|lens/.test(topic)) return 'visibility';
    if (/management|treatment|therapy/.test(topic)) return 'medication';
    return 'auto_awesome';
}

/** Repair historic local records before they are rendered or exported. */
function healInfographicData(data) {
    if (!data || typeof data !== 'object') return false;
    let changed = false;
    ['title', 'summary'].forEach(key => {
        if (typeof data[key] === 'string') {
            const clean = stripDisplayMarkdown(data[key]);
            if (clean !== data[key]) { data[key] = clean; changed = true; }
        }
    });
    if (data.summary_illustration !== undefined) {
        const safeIllustration = sanitizeSummaryIllustrationSvg(data.summary_illustration);
        if (safeIllustration !== data.summary_illustration) {
            data.summary_illustration = safeIllustration;
            changed = true;
        }
    }
    if (Array.isArray(data.clinicalImages)) {
        const stableImages = data.clinicalImages.filter(image => !image?.webSource
            || (hasRenderableClinicalImageUrl(image) && isScientificClinicalOphthalmicImage(image)));
        if (stableImages.length !== data.clinicalImages.length) {
            data.clinicalImages = stableImages;
            changed = true;
        }
    }
    if (!Array.isArray(data.sections)) return changed;
    if (normalizeInfographicTables(data)) changed = true;
    data.sections.forEach(section => {
        if (!section || typeof section !== 'object') return;
        if (typeof section.title === 'string') {
            const clean = stripDisplayMarkdown(section.title);
            if (clean !== section.title) { section.title = clean; changed = true; }
        }
        const safeIcon = sanitizeMaterialIcon(section.icon);
        const icon = safeIcon === 'auto_awesome' ? fallbackIconForSection(section) : safeIcon;
        if (section.icon !== icon) { section.icon = icon; changed = true; }
        const repairedContent = healDisplayContent(section.content);
        if (repairedContent.changed) { section.content = repairedContent.value; changed = true; }
    });
    return changed;
}

function healSavedInfographicLibrary(library = getLibraryCache()) {
    let changed = false;
    (library || []).forEach(item => {
        if (healInfographicData(item?.data)) changed = true;
    });
    return changed;
}

function renderInfographic(data) {
    outputContainer.innerHTML = '';
    outputContainer.classList.remove('empty-state');

    // ═══════════════════════════════════════════════════════════════════════
    // ERROR HANDLING FOR OLD/MALFORMED INFOGRAPHICS
    // This ensures old infographics load properly without restrictions
    // ═══════════════════════════════════════════════════════════════════════

    // Handle null/undefined data
    if (!data) {
        console.error('renderInfographic: No data provided');
        outputContainer.innerHTML = `
            <div class="error-message" style="padding: 2rem; text-align: center; color: #e74c3c;">
                <span class="material-symbols-rounded" style="font-size: 3rem;">error</span>
                <h3 style="margin: 0.5rem 0;">Unable to Load Infographic</h3>
                <p>No data found for this infographic. The content may be corrupted or missing.</p>
                <p style="font-size: 0.9rem; color: #888; margin-top: 0.5rem;">This may be an old format that's no longer supported.</p>
                <div style="margin-top: 1rem; padding: 1rem; background: #fef3c7; border: 1px solid #f59e0b; border-radius: 8px; color: #92400e;">
                    <span class="material-symbols-rounded" style="font-size: 1.2rem; vertical-align: middle;">contact_mail</span>
                    <strong>Request Resubmission:</strong> Please ask the original uploader to resubmit this infographic to the Community Hub so it can be restored.
                </div>
            </div>
        `;
        return;
    }

    // Normalize data - handle various old formats
    // Some old infographics might have data nested differently
    if (typeof data === 'string') {
        try {
            data = JSON.parse(data);
        } catch (e) {
            console.error('renderInfographic: Failed to parse data string', e);
            outputContainer.innerHTML = `
                <div class="error-message" style="padding: 2rem; text-align: center; color: #e74c3c;">
                    <span class="material-symbols-rounded" style="font-size: 3rem;">error</span>
                    <h3 style="margin: 0.5rem 0;">Unable to Parse Infographic</h3>
                    <p>The infographic data is corrupted and cannot be displayed.</p>
                    <div style="margin-top: 1rem; padding: 1rem; background: #fef3c7; border: 1px solid #f59e0b; border-radius: 8px; color: #92400e;">
                        <span class="material-symbols-rounded" style="font-size: 1.2rem; vertical-align: middle;">contact_mail</span>
                        <strong>Request Resubmission:</strong> Please ask the original uploader to resubmit this infographic to the Community Hub so it can be restored.
                    </div>
                </div>
            `;
            return;
        }
    }

    // Repair saved/local content as it is opened. This catches records created
    // before the icon validator was introduced as well as malformed API data.
    healInfographicData(data);

    // Provide fallbacks for missing required fields
    data.title = data.title || 'Untitled Infographic';
    data.summary = data.summary || '';
    data.sections = data.sections || [];

    // Ensure sections is an array
    if (!Array.isArray(data.sections)) {
        console.warn('renderInfographic: sections is not an array, converting...');
        data.sections = Object.values(data.sections || {});
    }

    currentInfographicData = data;
    clinicalImages = data.clinicalImages || [];
    restorePosterPhotos(data).catch(error => console.warn('Saved photo lookup failed:', error));
    // Log successful load for debugging
    console.log(`[Render] Loading infographic: "${data.title}" with ${data.sections.length} sections`);

    // Create the main Poster Sheet container
    const posterSheet = document.createElement('div');
    posterSheet.className = 'poster-sheet';

    // Header (Inside the sheet)
    const header = document.createElement('header');
    header.className = 'poster-header';

    // Illustration Container
    let illustrationHtml = '';
    if (data.summary_illustration) {
        illustrationHtml = `
            <div class="poster-illustration">
                ${data.summary_illustration}
            </div>
        `;
    }

    // Category Color Badge - determine chapter from library (source of truth) > data > auto-detect
    let categoryBadgeHtml = '';
    const title = data.title || '';
    // Priority: 1) library item's chapterId (user's local override), 2) data.chapterId, 3) auto-detect
    let chapterId = 'uncategorized';
    try {
        const lib = getLibraryCache();
        // Try exact title match first, then normalised match
        let libItem = lib.find(i => i.title === title);
        if (!libItem) {
            const norm = (t) => (t || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
            const titleNorm = norm(title);
            if (titleNorm) libItem = lib.find(i => norm(i.title) === titleNorm);
        }
        if (libItem && libItem.chapterId && libItem.chapterId !== 'uncategorized') {
            chapterId = libItem.chapterId;
            // Sync back into data so it persists everywhere
            data.chapterId = chapterId;
        }
    } catch (err) {
        console.warn('[renderInfographic] Library lookup failed:', err);
    }
    // If library didn't have a category, use data.chapterId
    if (chapterId === 'uncategorized' && data.chapterId && data.chapterId !== 'uncategorized') {
        chapterId = data.chapterId;
    }
    // Last resort: auto-detect from title
    if (chapterId === 'uncategorized') {
        chapterId = autoDetectChapter(title);
    }
    if (chapterId && chapterId !== 'uncategorized') {
        const chapter = DEFAULT_CHAPTERS.find(c => c.id === chapterId);
        if (chapter) {
            categoryBadgeHtml = `
                <span class="category-badge" id="infographic-category-badge" data-chapter-id="${chapterId}" style="
                    display: inline-flex;
                    align-items: center;
                    gap: 4px;
                    padding: 4px 12px;
                    border-radius: 20px;
                    font-size: 0.75rem;
                    font-weight: 600;
                    color: white;
                    background: ${chapter.color};
                    margin-left: 12px;
                    vertical-align: middle;
                    box-shadow: 0 2px 4px rgba(0,0,0,0.2);
                ">
                    <span class="material-symbols-rounded" style="font-size: 14px;">folder</span>
                    ${chapter.name}
                </span>
            `;
        }
    } else {
        // Add placeholder for dynamic updates even when uncategorized
        categoryBadgeHtml = `<span class="category-badge" id="infographic-category-badge" data-chapter-id="uncategorized" style="display: none;"></span>`;
    }

    header.innerHTML = `
        <div class="header-decoration"></div>
        <h1 class="poster-title" style="display: flex; align-items: center; flex-wrap: wrap;">${escapeHtml(data.title)}${categoryBadgeHtml}
        </h1>
        <div class="header-content-wrapper" style="display: flex; gap: 2rem; align-items: start; flex-wrap: wrap;">
            <div style="flex: 1; display: flex; flex-direction: column; gap: 0.5rem;">
                ${data.generatedWith ? `<small class="poster-generator">${escapeHtml(data.generatedWith)}</small>` : ''}
                <p class="poster-summary" style="margin: 0; font-size: 1.1rem; line-height: 1.6; color: #475569;">${escapeHtml(data.summary)}</p>
                ${data.generationPrompt ? `<button type="button" class="prompt-toggle-btn" id="prompt-toggle-btn" aria-expanded="false" aria-controls="prompt-panel"><span class="material-symbols-rounded">visibility</span><span class="prompt-toggle-label">Show prompt</span></button>` : ''}
            </div>
            ${illustrationHtml}
        </div>
    `;
    posterSheet.appendChild(header);

    // Prompt panel (hidden by default) + toggle/copy wiring
    if (data.generationPrompt) {
        const promptPanel = document.createElement('section');
        promptPanel.id = 'prompt-panel';
        promptPanel.className = 'prompt-panel';
        promptPanel.hidden = true;
        const safePrompt = escapeHtml(String(data.generationPrompt));
        promptPanel.innerHTML = `
            <div class="prompt-panel-header">
                <span class="material-symbols-rounded">terminal</span>
                <strong>Prompt used to generate this infographic</strong>
                <button type="button" class="prompt-copy-btn" id="prompt-copy-btn" title="Copy prompt">
                    <span class="material-symbols-rounded">content_copy</span>
                </button>
            </div>
            <pre class="prompt-panel-body">${safePrompt}</pre>
        `;
        posterSheet.appendChild(promptPanel);

        const toggleBtn = header.querySelector('#prompt-toggle-btn');
        if (toggleBtn) {
            toggleBtn.addEventListener('click', () => {
                const willShow = promptPanel.hidden;
                promptPanel.hidden = !willShow;
                toggleBtn.setAttribute('aria-expanded', String(willShow));
                const icon = toggleBtn.querySelector('.material-symbols-rounded');
                const label = toggleBtn.querySelector('.prompt-toggle-label');
                if (icon) icon.textContent = willShow ? 'visibility_off' : 'visibility';
                if (label) label.textContent = willShow ? 'Hide prompt' : 'Show prompt';
                if (willShow) {
                    promptPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }
            });
        }

        const copyBtn = promptPanel.querySelector('#prompt-copy-btn');
        if (copyBtn) {
            copyBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                try {
                    await navigator.clipboard.writeText(String(data.generationPrompt));
                    const icon = copyBtn.querySelector('.material-symbols-rounded');
                    if (icon) {
                        const prev = icon.textContent;
                        icon.textContent = 'check';
                        setTimeout(() => { icon.textContent = prev; }, 1500);
                    }
                } catch { /* ignore */ }
            });
        }
    }

    posterSheet.appendChild(createWebPhotoConsentControl(data));

    // Grid (Inside the sheet)
    const grid = document.createElement('div');
    grid.className = 'poster-grid';

    data.sections.forEach((section, index) => {
        const card = document.createElement('div');
        const layoutClass = section.layout === 'full_width' ? 'col-span-2' : '';
        const colorClass = `theme-${section.color_theme || 'blue'}`;
        card.className = `poster-card card-${section.type} ${layoutClass} ${colorClass}`;
        card.dataset.sectionIndex = String(index);

        card.style.animationDelay = `${index * 100}ms`;

        const iconName = sanitizeMaterialIcon(section.icon || 'circle');

        let contentHtml = '';

        switch (section.type) {
            case 'red_flag':
                const flags = Array.isArray(section.content) ? section.content : [section.content];
                contentHtml = `<ul class="warning-list">
                    ${flags.map(item => {
                        const text = displayText(item);
                        return `<li>
                        <span class="material-symbols-rounded warning-icon">warning</span>
                        ${escapeHtml(text)}
                        </li>`;
                    }).join('')}
                </ul>`;
                break;

            case 'chart':
                const chartContent = section.content || {};
                const chartData = chartContent.data || [];
                contentHtml = `<div class="bar-chart">
                    ${chartData.map(d => {
                        const value = clampPercent(d?.value ?? d);
                        const label = displayText(d?.label ?? d?.name ?? d?.title ?? '');
                        return `
                        <div class="chart-row">
                            <div class="chart-label">${escapeHtml(label)}</div>
                            <div class="chart-bar-container">
                                <div class="chart-bar" style="width: ${value}%"></div>
                                <span class="chart-val">${value}%</span>
                            </div>
                        </div>`;
                    }).join('')}
                </div>`;
                break;

            case 'remember':
                const mem = section.content || {};
                contentHtml = `<div class="mnemonic-box">
                    <div class="mnemonic-title">${escapeHtml(displayText(mem.mnemonic || 'REMEMBER'))}</div>
                    <div class="mnemonic-text">${escapeHtml(displayText(mem.explanation))}</div>
                </div>`;
                break;

            case 'mindmap':
                const map = section.content || {};
                const centerText = displayText(map.center || 'Central Topic');
                const branches = map.branches || [];
                contentHtml = `<div class="mindmap-container">
                    <div class="mindmap-center">${escapeHtml(centerText)}</div>
                    <div class="mindmap-branches">
                        ${branches.map(b => {
                            const bText = displayText(b);
                            return `<div class="mindmap-branch">${escapeHtml(bText)}</div>`;
                        }).join('')}
                    </div>
                </div>`;
                break;

            case 'key_point':
            case 'process':
                const points = Array.isArray(section.content) ? section.content : [section.content];
                contentHtml = `<ul class="card-list">
                    ${points.map(item => {
                        const text = displayText(item);
                        return `<li>${escapeHtml(text)}</li>`;
                    }).join('')}
                </ul>`;
                break;

            case 'table':
                if (section.content && section.content.headers && section.content.rows) {
                    const { headers, rows } = normalizeSlideTable(section.content);
                    contentHtml = `
                    <div class="table-wrapper">
                        <table class="data-table">
                            <thead>
                                <tr>
                                    ${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}
                                </tr>
                            </thead>
                            <tbody>
                                ${rows.map(row => `
                                    <tr>
                                        ${row.map(cell => `<td>${escapeHtml(cell)}</td>`).join('')}
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>`;
                } else {
                    contentHtml = `<p class="plain-text">Invalid table data received.</p>`;
                }
                break;

            default:
                const defaultContent = Array.isArray(section.content)
                    ? section.content.map(displayText).filter(Boolean).map(escapeHtml).join('<br>')
                    : escapeHtml(displayText(section.content));
                contentHtml = `<p class="plain-text">${defaultContent}</p>`;
        }

        const titleHtml = `
            <h3 class="card-title">
                <div class="icon-box"><span class="material-symbols-rounded">${iconName}</span></div>
                ${escapeHtml(section.title)}
            </h3>`;
        const referencesHtml = renderSectionReferences(section);

        card.innerHTML = `
            ${titleHtml}
            <div class="card-content">
                ${contentHtml}
            </div>
            <div class="section-clinical-photos-host">${renderSectionClinicalPhotos(data, index)}</div>
            ${referencesHtml}
        `;
        grid.appendChild(card);
    });

    posterSheet.appendChild(grid);
    outputContainer.appendChild(posterSheet);
    renderWebClinicalImages(data);
    wireCitationRetryButtons(data);
    hydrateRenderedInfographicCitations(data).catch(error => {
        console.warn('[Citations] Background citation enrichment failed:', error?.message || error);
    });
    if (data.webPhotoConsent === true) {
        attachRelevantWebClinicalImages(data, { onProgress: (...args) => { if (currentInfographicData === data) updateWebPhotoConsentProgress(...args); } })
            .then(() => {
                if (currentInfographicData !== data || !data.webPhotoConsent) return;
                const total = getSectionWebClinicalImagesCount(data);
                updateWebPhotoConsentStatus(total
                    ? `${total} credited photo${total === 1 ? '' : 's'} attached to relevant sections.`
                    : WEB_PHOTO_EMPTY_MESSAGE, total ? 'success' : 'warning');
            })
            .catch(error => {
                if (currentInfographicData === data) updateWebPhotoConsentStatus('Could not retrieve licensed photos. Use Find missing photos to try again.', 'error');
                console.warn('[ClinicalImages] Approved web-image lookup failed:', error?.message || error);
            });
    }

    // Enable Studio Tools when infographic is generated
    enableStudioTools();

    // Auto-load adhered Kanski images if present
    setTimeout(() => {
        loadAdheredKanskiImages(data);
    }, 100);

    // Auto-collapse sidebar to give more space for viewing the infographic
    setTimeout(() => {
        collapseSidebar();
    }, 500); // Small delay to let the user see the result first
}

/* ========================================
   STUDIO TOOLS - NotebookLM-Style Features
   ======================================== */

function enableStudioTools() {
    const studioPanel = document.getElementById('studio-panel');
    if (studioPanel) {
        studioPanel.classList.add('studio-panel-enabled');
        const buttons = studioPanel.querySelectorAll('.studio-tool-btn');
        buttons.forEach(btn => btn.disabled = false);
    }
}

function disableStudioTools() {
    const studioPanel = document.getElementById('studio-panel');
    if (studioPanel) {
        studioPanel.classList.remove('studio-panel-enabled');
        const buttons = studioPanel.querySelectorAll('.studio-tool-btn');
        buttons.forEach(btn => {
            // Keep Sticky Notes always accessible (it's a review tool, not generation)
            if (btn.id === 'sticky-notes-btn') return;
            btn.disabled = true;
        });
    }
}

/* ========================================
   AI-POWERED STUDIO TOOLS HELPER
   Uses Gemini Flash (latest) for enhanced content generation
   ======================================== */

async function callGeminiForStudioTool(prompt, fallbackFn = null) {
    // Prefer the key-pool record; fall back to any legacy #api-key input
    const poolRecord = getSelectedGeminiKeyRecord();
    const apiKey = poolRecord?.key?.trim() || document.getElementById('api-key')?.value?.trim() || '';

    if (!apiKey) {
        console.log('No Gemini API key in pool, using fallback method');
        return fallbackFn ? fallbackFn() : null;
    }

    try {
        const modelsToTry = await OphthalmicModels.candidates('gemini', apiKey);

        let lastError = null;

        for (let modelIndex = 0; modelIndex < modelsToTry.length; modelIndex += 1) {
            const modelName = modelsToTry[modelIndex];
            try {
                console.log(`Studio Tool: Trying model ${modelName}`);
                const body = JSON.stringify({
                    contents: [{ role: 'user', parts: [{ text: prompt }] }],
                    generationConfig: { maxOutputTokens: 4096 }
                });
                const resp = await fetchGeminiWithRetry(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-goog-api-key': apiKey
                    },
                    body
                }, {
                    retries: modelIndex < modelsToTry.length - 1 ? 0 : 2,
                    baseDelayMs: 1800,
                    maxRateLimitRetries: modelIndex < modelsToTry.length - 1 ? 0 : 1
                });
                if (!resp.ok) {
                    throw await createGeminiHttpError(resp);
                }
                const data = await resp.json();
                const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text).filter(Boolean).join('') || '';
                if (!text) throw new Error('Empty response');
                OphthalmicModels.success('gemini', modelName);
                return text;
            } catch (err) {
                console.log(`Model ${modelName} failed:`, err.message);
                lastError = err;
                if (isGeminiCredentialError(err) || isGeminiProjectAccessDeniedError(err)) break;
                if (isGeminiRateLimitError(err) && modelIndex < modelsToTry.length - 1) continue;
                if (isGeminiRateLimitError(err)) break;
            }
        }

        throw lastError || new Error('All models failed');
    } catch (error) {
        if (isGeminiRateLimitError(error)) console.info('Gemini Studio tool paused by the project quota.');
        else console.error('Gemini API call failed:', error);
        return fallbackFn ? fallbackFn() : null;
    }
}

// AI-Enhanced Transcript Generation
async function generateAITranscript() {
    if (!currentInfographicData) return null;

    const voiceStyle = document.getElementById('voice-select')?.value || 'default';
    const styleGuide = {
        'default': 'professional and educational',
        'friendly': 'warm, conversational, and engaging like talking to a colleague',
        'formal': 'academic and authoritative like a medical lecture'
    };

    const prompt = `You are creating an audio narration script for a medical education podcast.

Topic: ${currentInfographicData.title}

Content to cover:
${JSON.stringify(currentInfographicData.sections?.map(s => ({ title: s.title, content: s.content })) || [], null, 2)}

Summary: ${currentInfographicData.summary || ''}

Create a ${styleGuide[voiceStyle]} narration script that:
1. Opens with an engaging introduction
2. Covers ALL key points from the content
3. Uses clear transitions between topics
4. Includes brief clinical pearls or memorable takeaways
5. Ends with a concise summary

Write the script as flowing paragraphs (not bullet points) suitable for text-to-speech. 
Keep it under 800 words for a 5-minute audio overview.
Do not include any stage directions or speaker labels - just the narration text.`;

    return await callGeminiForStudioTool(prompt);
}

// AI-Enhanced Flashcard Generation
async function generateAIFlashcards() {
    if (!currentInfographicData) return null;

    const prompt = `You are creating medical education flashcards for ophthalmology students.

Topic: ${currentInfographicData.title}

Content:
${JSON.stringify(currentInfographicData.sections?.map(s => ({ title: s.title, content: s.content })) || [], null, 2)}

Create 10-15 high-quality flashcards in this exact JSON format:
[
    {
        "question": "Clear, specific question testing understanding",
        "answer": "Concise but complete answer"
    }
]

Guidelines:
1. Mix question types: definitions, comparisons, clinical scenarios, mechanisms
2. Include questions about key facts, differential diagnosis, and management
3. Make answers memorable and clinically relevant
4. Include mnemonics where helpful
5. Test both recall and application of knowledge

Return ONLY valid JSON array, no other text.`;

    return normalizeFlashcards(await callGeminiForStudioTool(prompt));
}

function normalizeFlashcards(rawCards) {
    let cards = rawCards;
    if (typeof rawCards === 'string') {
        const cleaned = rawCards.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
        const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
        if (!jsonMatch) return null;
        try { cards = JSON.parse(jsonMatch[0]); } catch (_) { return null; }
    }
    if (!Array.isArray(cards)) return null;

    const seen = new Set();
    const normalized = cards.reduce((valid, card) => {
        const question = String(card?.question || '').trim();
        const answer = String(card?.answer || '').trim();
        const key = question.toLowerCase().replace(/\s+/g, ' ');
        if (question.length < 8 || answer.length < 2 || seen.has(key)) return valid;
        seen.add(key);
        valid.push({ question: truncateText(question, 260), answer: truncateText(answer, 500) });
        return valid;
    }, []);
    return normalized.length ? normalized : null;
}

// AI-Enhanced Quiz Generation
async function generateAIQuiz() {
    if (!currentInfographicData) return null;

    const prompt = `You are creating a medical knowledge quiz for ophthalmology education.

Topic: ${currentInfographicData.title}

Content:
${JSON.stringify(currentInfographicData.sections?.map(s => ({ title: s.title, content: s.content })) || [], null, 2)}

Create 8-10 multiple choice questions in this exact JSON format:
[
    {
        "question": "Question text here?",
        "options": ["Option A", "Option B", "Option C", "Option D"],
        "correctAnswer": "The exact text of the correct option",
        "explanation": "Brief explanation of why this answer is correct"
    }
]

Guidelines:
1. Questions should test understanding, not just memorization
2. All 4 options should be plausible to someone who didn't study
3. Avoid "all of the above" or "none of the above"
4. Include clinical scenario questions where appropriate
5. Vary difficulty from basic recall to clinical application
6. Explanations should be educational and reinforce learning

Return ONLY valid JSON array, no other text.`;

    const result = await callGeminiForStudioTool(prompt);
    if (result) {
        try {
            const jsonMatch = result.match(/\[[\s\S]*\]/);
            if (jsonMatch) {
                return JSON.parse(jsonMatch[0]);
            }
        } catch (e) {
            console.error('Failed to parse AI quiz:', e);
        }
    }
    return null;
}

// Simple Markdown to HTML converter
function convertMarkdownToHTML(markdown) {
    if (!markdown) return '';

    return markdown
        // Headers
        .replace(/^### (.*$)/gm, '<h3>$1</h3>')
        .replace(/^## (.*$)/gm, '<h2>$1</h2>')
        .replace(/^# (.*$)/gm, '<h1>$1</h1>')
        // Bold
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        // Italic
        .replace(/\*(.*?)\*/g, '<em>$1</em>')
        // Bullet lists
        .replace(/^\- (.*$)/gm, '<li>$1</li>')
        .replace(/(<li>.*<\/li>)/s, '<ul>$1</ul>')
        // Numbered lists
        .replace(/^\d+\. (.*$)/gm, '<li>$1</li>')
        // Paragraphs (double newlines)
        .replace(/\n\n/g, '</p><p>')
        // Single newlines
        .replace(/\n/g, '<br>')
        // Wrap in paragraph
        .replace(/^(.+)$/gm, (match) => {
            if (match.startsWith('<h') || match.startsWith('<ul') || match.startsWith('<li') || match.startsWith('<p')) {
                return match;
            }
            return `<p>${match}</p>`;
        });
}

// AI-Enhanced Report Generation
async function generateAIReport(format) {
    if (!currentInfographicData) return null;

    const formatGuides = {
        'summary': 'Create a concise 2-3 paragraph executive summary highlighting the most critical clinical points.',
        'detailed': 'Create a comprehensive study guide with detailed explanations of each topic, including pathophysiology and clinical correlations.',
        'bullet': 'Create a well-organized bullet-point summary with clear headers and sub-points for quick review.',
        'study-guide': 'Create a structured study guide with learning objectives, key concepts, clinical pearls, and review questions.'
    };

    const prompt = `You are creating educational content for ophthalmology professionals.

Topic: ${currentInfographicData.title}

Source Content:
${JSON.stringify(currentInfographicData, null, 2)}

Task: ${formatGuides[format] || formatGuides['summary']}

Requirements:
1. Cover ALL information from the source content
2. Use clear medical terminology
3. Organize information logically
4. Include clinical relevance where appropriate
5. Format with proper headers using markdown (## for main sections, ### for subsections)

Create the ${format} report now:`;

    return await callGeminiForStudioTool(prompt);
}

/* ========================================
   AUDIO OVERVIEW FEATURE
   ======================================== */

let audioContext = null;
let audioSource = null;
let isPlaying = false;
let audioTranscript = '';
let audioTimerId = null;
let audioStartedAt = 0;
let estimatedAudioSeconds = 0;

function setupAudioOverview() {
    const audioBtn = document.getElementById('audio-overview-btn');
    const audioModal = document.getElementById('audio-modal');
    const closeBtn = document.getElementById('close-audio-modal-btn');
    const generateBtn = document.getElementById('generate-audio-btn');
    const playBtn = document.getElementById('audio-play-btn');
    const downloadBtn = document.getElementById('download-audio-btn');

    if (!audioBtn || !audioModal) return;

    audioBtn.addEventListener('click', () => {
        if (!currentInfographicData) {
            alert('Please generate an infographic first.');
            return;
        }
        audioModal.classList.add('active');
        generateTranscript();
    });

    closeBtn?.addEventListener('click', () => {
        audioModal.classList.remove('active');
        stopAudio();
    });

    audioModal.addEventListener('click', (e) => {
        if (e.target === audioModal) {
            audioModal.classList.remove('active');
            stopAudio();
        }
    });

    generateBtn?.addEventListener('click', () => {
        generateAudio();
    });

    playBtn?.addEventListener('click', () => {
        if (isPlaying) {
            stopAudio();
        } else {
            playAudio();
        }
    });

    downloadBtn?.addEventListener('click', exportAudioTranscript);
}

function getAudioSpeed() {
    return Number(document.getElementById('audio-speed-select')?.value || 1);
}

function formatDuration(seconds) {
    const safeSeconds = Math.max(0, Math.round(seconds || 0));
    return `${Math.floor(safeSeconds / 60)}:${String(safeSeconds % 60).padStart(2, '0')}`;
}

function updateAudioTime(elapsed = 0) {
    const time = document.getElementById('audio-time');
    if (time) time.textContent = `${formatDuration(elapsed)} / ${estimatedAudioSeconds ? formatDuration(estimatedAudioSeconds) : '--:--'}`;
}

function updateAudioStatus(message) {
    const status = document.getElementById('audio-status');
    if (status) status.textContent = message;
}

function estimateAudioDuration(transcript) {
    const words = String(transcript || '').trim().split(/\s+/).filter(Boolean).length;
    return Math.max(8, Math.ceil(words / (2.35 * getAudioSpeed())));
}

async function generateTranscript() {
    if (!currentInfographicData) return;

    const transcriptEl = document.getElementById('audio-transcript-text');
    const generateBtn = document.getElementById('generate-audio-btn');

    // Show loading state
    if (transcriptEl) {
        transcriptEl.innerHTML = '<em>Generating AI-powered transcript with Gemini...</em>';
    }
    if (generateBtn) {
        generateBtn.disabled = true;
        generateBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span> Generating...';
    }

    // Try AI-powered transcript first
    const aiTranscript = await generateAITranscript();

    if (aiTranscript) {
        audioTranscript = aiTranscript;
        estimatedAudioSeconds = estimateAudioDuration(audioTranscript);
        updateAudioTime();
        updateAudioStatus(`Overview ready · approximately ${formatDuration(estimatedAudioSeconds)} at ${getAudioSpeed()}×.`);
        if (transcriptEl) {
            transcriptEl.textContent = audioTranscript;
        }
        if (generateBtn) {
            generateBtn.disabled = false;
            generateBtn.innerHTML = '<span class="material-symbols-rounded">record_voice_over</span> Generate Audio';
        }
        return;
    }

    // Fallback to basic transcript generation
    console.log('Using fallback transcript generation');
    const data = currentInfographicData;
    let transcript = `${data.title}.\n\n`;
    transcript += `${data.summary}\n\n`;

    if (data.sections) {
        data.sections.forEach(section => {
            transcript += `${section.title}.\n`;

            if (Array.isArray(section.content)) {
                section.content.forEach(item => {
                    transcript += `${item}.\n`;
                });
            } else if (typeof section.content === 'object') {
                if (section.content.mnemonic) {
                    transcript += `Remember: ${section.content.mnemonic}. ${section.content.explanation}.\n`;
                } else if (section.content.center) {
                    transcript += `Central concept: ${section.content.center}. `;
                    if (section.content.branches) {
                        transcript += `Key branches include: ${section.content.branches.join(', ')}.\n`;
                    }
                } else if (section.content.data) {
                    section.content.data.forEach(d => {
                        transcript += `${d.label}: ${d.value} percent.\n`;
                    });
                } else if (section.content.headers && section.content.rows) {
                    section.content.rows.forEach(row => {
                        transcript += row.join(', ') + '.\n';
                    });
                }
            } else {
                transcript += `${section.content}.\n`;
            }
            transcript += '\n';
        });
    }

    audioTranscript = transcript;
    estimatedAudioSeconds = estimateAudioDuration(audioTranscript);
    updateAudioTime();
    updateAudioStatus(`Overview ready · approximately ${formatDuration(estimatedAudioSeconds)} at ${getAudioSpeed()}×.`);
    if (transcriptEl) {
        transcriptEl.textContent = transcript;
    }
    if (generateBtn) {
        generateBtn.disabled = false;
        generateBtn.innerHTML = '<span class="material-symbols-rounded">record_voice_over</span> Generate Audio';
    }
}

async function generateAudio() {
    if (!audioTranscript) {
        await generateTranscript();
    }

    if (!audioTranscript) return;

    // Use Web Speech API for text-to-speech
    if ('speechSynthesis' in window) {
        const voiceSelect = document.getElementById('voice-select');
        const voiceStyle = voiceSelect?.value || 'default';

        // Create animated waveform
        createWaveformAnimation();

        const generateBtn = document.getElementById('generate-audio-btn');
        const downloadBtn = document.getElementById('download-audio-btn');

        if (generateBtn) {
            generateBtn.innerHTML = '<span class="material-symbols-rounded">check</span> Audio Ready';
        }
        if (downloadBtn) {
            downloadBtn.style.display = 'flex';
        }

        updateAudioStatus('Audio is ready. Press play to listen, or export the transcript for offline review.');
    } else {
        alert('Text-to-speech is not supported in this browser.');
    }
}

function createWaveformAnimation() {
    const waveform = document.querySelector('.audio-waveform');
    if (!waveform) return;

    waveform.innerHTML = '';
    for (let i = 0; i < 40; i++) {
        const bar = document.createElement('div');
        bar.className = 'bar';
        bar.style.animationDelay = `${i * 0.05}s`;
        bar.style.height = `${20 + Math.random() * 60}%`;
        waveform.appendChild(bar);
    }
}

function playAudio() {
    if (!audioTranscript) return;

    const voiceSelect = document.getElementById('voice-select');
    const voiceStyle = voiceSelect?.value || 'default';

    // Handle P2P Female Conversation (Two-voice dialogue)
    if (voiceStyle === 'p2p_female') {
        playP2PConversation();
        return;
    }

    const utterance = new SpeechSynthesisUtterance(audioTranscript);

    // Select female voice for all styles (priority order)
    const voices = window.speechSynthesis.getVoices();
    const preferredVoices = [
        'Google UK English Female',
        'Google US English',
        'Samantha',
        'Microsoft Zira',
        'Daniel'
    ];

    let selectedVoice = null;

    // 1. Try preferred list
    for (const name of preferredVoices) {
        selectedVoice = voices.find(v => v.name.includes(name));
        if (selectedVoice) break;
    }

    // 2. Try any English Female
    if (!selectedVoice) {
        selectedVoice = voices.find(v => v.lang.startsWith('en') &&
            (v.name.toLowerCase().includes('female') || v.name.includes('Samantha')));
    }

    // 3. Try any English GB or US
    if (!selectedVoice) {
        selectedVoice = voices.find(v => v.lang.startsWith('en-GB')) ||
            voices.find(v => v.lang.startsWith('en-US'));
    }

    if (selectedVoice) {
        utterance.voice = selectedVoice;
    }

    // Set voice properties based on style
    switch (voiceStyle) {
        case 'friendly':
            utterance.rate = 0.95 * getAudioSpeed();
            utterance.pitch = 1.1;
            break;
        case 'formal':
            utterance.rate = 0.85 * getAudioSpeed();
            utterance.pitch = 0.95;
            break;
        default:
            utterance.rate = 0.9 * getAudioSpeed();
            utterance.pitch = 1;
    }

    utterance.onstart = () => {
        isPlaying = true;
        audioStartedAt = Date.now();
        updatePlayButton();
        animateProgress();
        updateAudioStatus('Playing audio overview.');
        clearInterval(audioTimerId);
        audioTimerId = setInterval(() => {
            const elapsed = (Date.now() - audioStartedAt) / 1000;
            updateAudioTime(elapsed);
        }, 500);
    };

    utterance.onend = () => {
        isPlaying = false;
        updatePlayButton();
        resetProgress();
        updateAudioStatus('Audio overview finished. You can replay it or export the transcript.');
    };

    speechSynthesis.speak(utterance);
}

// P2P Female Conversation - Two voices discussing the content
function playP2PConversation() {
    if (!audioTranscript) return;

    const voices = window.speechSynthesis.getVoices();

    // Find two distinct female voices
    const femaleVoiceNames = [
        ['Samantha', 'Google UK English Female', 'Microsoft Zira'],  // Voice 1 priority
        ['Victoria', 'Google US English', 'Daniel', 'Karen']          // Voice 2 priority
    ];

    let voice1 = null;
    let voice2 = null;

    // Find Voice 1
    for (const name of femaleVoiceNames[0]) {
        voice1 = voices.find(v => v.name.includes(name));
        if (voice1) break;
    }
    if (!voice1) {
        voice1 = voices.find(v => v.lang.startsWith('en'));
    }

    // Find Voice 2 (different from Voice 1)
    for (const name of femaleVoiceNames[1]) {
        const found = voices.find(v => v.name.includes(name));
        if (found && found !== voice1) {
            voice2 = found;
            break;
        }
    }
    if (!voice2) {
        voice2 = voices.find(v => v.lang.startsWith('en') && v !== voice1) || voice1;
    }

    // Split transcript into dialogue segments (by sentences or paragraphs)
    const segments = audioTranscript
        .split(/(?<=[.!?])\s+/)
        .filter(s => s.trim().length > 0);

    let currentIndex = 0;

    const speakNext = () => {
        if (currentIndex >= segments.length) {
            isPlaying = false;
            updatePlayButton();
            resetProgress();
            return;
        }

        const segment = segments[currentIndex];
        const utterance = new SpeechSynthesisUtterance(segment);

        // Alternate between voices
        utterance.voice = (currentIndex % 2 === 0) ? voice1 : voice2;
        utterance.rate = 0.85; // Slower for clarity
        utterance.pitch = (currentIndex % 2 === 0) ? 1.0 : 1.1; // Slight variation

        utterance.onstart = () => {
            if (currentIndex === 0) {
                isPlaying = true;
                updatePlayButton();
                animateProgress();
            }
        };

        utterance.onend = () => {
            currentIndex++;
            // Small pause between speakers
            setTimeout(speakNext, 150);
        };

        utterance.onerror = () => {
            currentIndex++;
            speakNext();
        };

        speechSynthesis.speak(utterance);
    };

    speakNext();
}

function stopAudio() {
    speechSynthesis.cancel();
    isPlaying = false;
    clearInterval(audioTimerId);
    audioTimerId = null;
    updatePlayButton();
    resetProgress();
    updateAudioTime();
    updateAudioStatus('Audio stopped.');
}

function updatePlayButton() {
    const playBtn = document.getElementById('audio-play-btn');
    if (playBtn) {
        playBtn.innerHTML = isPlaying
            ? '<span class="material-symbols-rounded">pause</span>'
            : '<span class="material-symbols-rounded">play_arrow</span>';
    }
}

function animateProgress() {
    const progressBar = document.getElementById('audio-progress-bar');
    if (progressBar) {
        progressBar.style.transition = `width ${Math.max(estimatedAudioSeconds, 8)}s linear`;
        progressBar.style.width = '100%';
    }
}

function exportAudioTranscript() {
    if (!audioTranscript) {
        updateAudioStatus('Create an audio overview before exporting its transcript.');
        return;
    }
    const title = currentInfographicData?.title || 'audio_overview';
    const blob = new Blob([`${title}\n\n${audioTranscript}`], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${title.replace(/[^a-z0-9]/gi, '_')}_audio_overview.txt`;
    link.click();
    URL.revokeObjectURL(url);
    updateAudioStatus('Transcript exported.');
}

function resetProgress() {
    const progressBar = document.getElementById('audio-progress-bar');
    if (progressBar) {
        progressBar.style.transition = 'none';
        progressBar.style.width = '0%';
    }
}

/* ========================================
   VIDEO OVERVIEW FEATURE
   ======================================== */

let videoSlides = [];
let currentVideoSlide = 0;
let videoAutoPlay = null;

function setupVideoOverview() {
    const videoBtn = document.getElementById('video-overview-btn');
    const videoModal = document.getElementById('video-modal');
    const closeBtn = document.getElementById('close-video-modal-btn');
    const generateBtn = document.getElementById('generate-video-btn');
    const playBtn = document.getElementById('video-play-btn');
    const prevBtn = document.getElementById('video-prev-btn');
    const nextBtn = document.getElementById('video-next-btn');
    const exportBtn = document.getElementById('export-video-btn');

    if (!videoBtn || !videoModal) return;

    videoBtn.addEventListener('click', () => {
        if (!currentInfographicData) {
            alert('Please generate an infographic first.');
            return;
        }
        videoModal.classList.add('active');
    });

    closeBtn?.addEventListener('click', () => {
        videoModal.classList.remove('active');
        stopVideoAutoPlay();
    });

    videoModal.addEventListener('click', (e) => {
        if (e.target === videoModal) {
            videoModal.classList.remove('active');
            stopVideoAutoPlay();
        }
    });

    generateBtn?.addEventListener('click', generateVideoSlides);
    playBtn?.addEventListener('click', toggleVideoAutoPlay);
    prevBtn?.addEventListener('click', () => navigateVideoSlide(-1));
    nextBtn?.addEventListener('click', () => navigateVideoSlide(1));
    exportBtn?.addEventListener('click', exportVideoAsHTML);
}

function generateVideoSlides() {
    if (!currentInfographicData) return;

    const data = currentInfographicData;
    videoSlides = [];

    // Title slide
    videoSlides.push({
        type: 'title',
        title: data.title,
        subtitle: data.summary
    });

    // Section slides
    if (data.sections) {
        data.sections.forEach(section => {
            videoSlides.push({
                type: 'section',
                title: section.title,
                content: section.content,
                sectionType: section.type,
                colorTheme: section.color_theme
            });
        });
    }

    // Summary slide
    videoSlides.push({
        type: 'end',
        title: 'Key Takeaways',
        subtitle: 'Review and practice the concepts covered'
    });

    currentVideoSlide = 0;
    renderVideoSlide();
    updateVideoCounter();

    const exportBtn = document.getElementById('export-video-btn');
    if (exportBtn) exportBtn.style.display = 'flex';
}

function renderVideoSlide() {
    const slideContainer = document.getElementById('current-slide');
    if (!slideContainer || videoSlides.length === 0) return;

    const slide = videoSlides[currentVideoSlide];

    if (slide.type === 'title' || slide.type === 'end') {
        slideContainer.innerHTML = `
            <h2>${escapeHtml(slide.title)}</h2>
            <p>${escapeHtml(slide.subtitle || '')}</p>
        `;
        slideContainer.style.background = 'linear-gradient(135deg, #1e293b, #334155)';
    } else {
        let contentHtml = '';

        if (Array.isArray(slide.content)) {
            contentHtml = `<ul>${slide.content.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
        } else if (typeof slide.content === 'object') {
            if (slide.content.mnemonic) {
                contentHtml = `<p><strong>${escapeHtml(slide.content.mnemonic)}</strong><br>${escapeHtml(slide.content.explanation)}</p>`;
            } else if (slide.content.center) {
                contentHtml = `<p><strong>${escapeHtml(slide.content.center)}</strong></p>`;
                if (slide.content.branches) {
                    contentHtml += `<ul>${slide.content.branches.map(b => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`;
                }
            } else if (slide.content.data) {
                contentHtml = `<ul>${slide.content.data.map(d => `<li>${escapeHtml(d.label)}: ${escapeHtml(d.value)}%</li>`).join('')}</ul>`;
            }
        } else {
            contentHtml = `<p>${escapeHtml(slide.content)}</p>`;
        }

        const bgColor = getSlideBackground(slide.colorTheme);
        slideContainer.innerHTML = `
            <h2>${slide.title}</h2>
            ${contentHtml}
        `;
        slideContainer.style.background = bgColor;
    }
}

function getSlideBackground(theme) {
    const themes = {
        blue: 'linear-gradient(135deg, #3b82f6, #1d4ed8)',
        red: 'linear-gradient(135deg, #ef4444, #dc2626)',
        green: 'linear-gradient(135deg, #10b981, #059669)',
        yellow: 'linear-gradient(135deg, #f59e0b, #d97706)',
        purple: 'linear-gradient(135deg, #8b5cf6, #7c3aed)'
    };
    return themes[theme] || 'linear-gradient(135deg, #3b82f6, #1d4ed8)';
}

function navigateVideoSlide(direction) {
    if (videoSlides.length === 0) return;

    currentVideoSlide += direction;
    if (currentVideoSlide < 0) currentVideoSlide = videoSlides.length - 1;
    if (currentVideoSlide >= videoSlides.length) currentVideoSlide = 0;

    renderVideoSlide();
    updateVideoCounter();
}

function updateVideoCounter() {
    const counter = document.getElementById('slide-counter');
    if (counter) {
        counter.textContent = `${currentVideoSlide + 1} / ${videoSlides.length}`;
    }
}

function toggleVideoAutoPlay() {
    const playBtn = document.getElementById('video-play-btn');

    if (videoAutoPlay) {
        stopVideoAutoPlay();
        if (playBtn) playBtn.innerHTML = '<span class="material-symbols-rounded">play_arrow</span>';
    } else {
        const pace = Number(document.getElementById('video-pace-select')?.value || 4000);
        videoAutoPlay = setInterval(() => {
            navigateVideoSlide(1);
        }, pace);
        if (playBtn) playBtn.innerHTML = '<span class="material-symbols-rounded">pause</span>';
    }
}

function stopVideoAutoPlay() {
    if (videoAutoPlay) {
        clearInterval(videoAutoPlay);
        videoAutoPlay = null;
    }
}

function exportVideoAsHTML() {
    if (videoSlides.length === 0) return;

    let html = `<!DOCTYPE html>
<html>
<head>
    <title>${currentInfographicData.title} - Video Presentation</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Segoe UI', sans-serif; background: #000; }
        .slide { width: 100vw; height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; color: white; padding: 4rem; text-align: center; }
        h2 { font-size: 3rem; margin-bottom: 2rem; }
        p { font-size: 1.5rem; opacity: 0.9; }
        ul { font-size: 1.3rem; text-align: left; list-style: none; }
        li { padding: 0.5rem 0; }
        li::before { content: "▸ "; color: rgba(255,255,255,0.7); }
    </style>
</head>
<body>
${videoSlides.map((slide, i) => `
    <div class="slide" style="background: ${slide.type === 'title' || slide.type === 'end' ? 'linear-gradient(135deg, #1e293b, #334155)' : getSlideBackground(slide.colorTheme)}">
            <h2>${escapeHtml(slide.title)}</h2>
            ${slide.subtitle ? `<p>${escapeHtml(slide.subtitle)}</p>` : ''}
        ${Array.isArray(slide.content) ? `<ul>${slide.content.map(c => `<li>${escapeHtml(c)}</li>`).join('')}</ul>` : ''}
    </div>
`).join('')}
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentInfographicData.title.replace(/[^a-z0-9]/gi, '_')}_presentation.html`;
    a.click();
    URL.revokeObjectURL(url);
}

/* ========================================
   MIND MAP FEATURE (interactive: pan, zoom, collapse, wrap, tooltips)
   ======================================== */

const MINDMAP_BASE_W = 1600;
const MINDMAP_BASE_H = 1000;

const mindmapState = {
    zoom: 1,
    panX: 0,
    panY: 0,
    canvasWidth: MINDMAP_BASE_W,
    canvasHeight: MINDMAP_BASE_H,
    collapsed: new Set(),
    branches: [],
    activeBranch: null,
    interactionController: null
};

const MINDMAP_PALETTE = [
    { fill: '#2563eb', gradient: ['#3b82f6', '#1d4ed8'], soft: '#dbeafe', dark: '#1e40af' },
    { fill: '#dc2626', gradient: ['#ef4444', '#b91c1c'], soft: '#fee2e2', dark: '#991b1b' },
    { fill: '#059669', gradient: ['#10b981', '#047857'], soft: '#d1fae5', dark: '#065f46' },
    { fill: '#d97706', gradient: ['#f59e0b', '#b45309'], soft: '#fef3c7', dark: '#92400e' },
    { fill: '#7c3aed', gradient: ['#8b5cf6', '#6d28d9'], soft: '#ede9fe', dark: '#5b21b6' },
    { fill: '#0891b2', gradient: ['#06b6d4', '#0e7490'], soft: '#cffafe', dark: '#155e75' },
    { fill: '#db2777', gradient: ['#ec4899', '#be185d'], soft: '#fce7f3', dark: '#9d174d' },
    { fill: '#0d9488', gradient: ['#14b8a6', '#0f766e'], soft: '#ccfbf1', dark: '#115e59' }
];

function pickBranchColor(section, idx) {
    const byTheme = {
        blue: MINDMAP_PALETTE[0], red: MINDMAP_PALETTE[1], green: MINDMAP_PALETTE[2],
        yellow: MINDMAP_PALETTE[3], amber: MINDMAP_PALETTE[3], purple: MINDMAP_PALETTE[4],
        cyan: MINDMAP_PALETTE[5], pink: MINDMAP_PALETTE[6], teal: MINDMAP_PALETTE[7]
    };
    return byTheme[section && section.color_theme] || MINDMAP_PALETTE[idx % MINDMAP_PALETTE.length];
}

function _mmEsc(text) {
    return String(text == null ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function _mmWrap(text, maxChars, maxLines) {
    const str = (typeof cleanMarks === 'function' ? cleanMarks(String(text || '')) : String(text || '')).trim();
    if (!str) return { lines: [''], truncated: false };
    const words = str.split(/\s+/);
    const lines = [];
    let current = '';
    for (const word of words) {
        const candidate = current ? current + ' ' + word : word;
        if (candidate.length > maxChars && current) {
            lines.push(current);
            current = word;
        } else {
            current = candidate;
        }
        if (lines.length >= maxLines) break;
    }
    if (current && lines.length < maxLines) lines.push(current);
    let truncated = false;
    if (words.join(' ').length > lines.join(' ').length) {
        const last = lines[Math.min(lines.length, maxLines) - 1] || '';
        const trimmed = last.length > maxChars - 1 ? last.substring(0, maxChars - 1) : last;
        lines[Math.min(lines.length, maxLines) - 1] = trimmed.replace(/[\s,.;:-]*$/, '') + '\u2026';
        truncated = true;
    }
    return { lines: lines.slice(0, maxLines), truncated };
}

function _mmMultilineText(lines, x, y, lineHeight, extraAttrs) {
    const totalH = (lines.length - 1) * lineHeight;
    const startY = y - totalH / 2;
    const attrs = extraAttrs || '';
    return lines.map((line, i) => (
        '<text ' + attrs + ' x="' + x + '" y="' + (startY + i * lineHeight) + '">' + _mmEsc(line) + '</text>'
    )).join('');
}

function _mmExtractLeaves(section) {
    if (!section) return [];
    const c = section.content;
    if (section.type === 'mindmap' && c && Array.isArray(c.branches)) return c.branches.slice();
    if (Array.isArray(c)) return c.map(v => (typeof v === 'string' ? v : JSON.stringify(v)));
    if (c && typeof c === 'object') {
        if (Array.isArray(c.branches)) return c.branches.slice();
        if (c.mnemonic || c.explanation) return [c.mnemonic, c.explanation].filter(Boolean);
        if (Array.isArray(c.data)) return c.data.map(d => (d && d.label ? d.label + ': ' + d.value : JSON.stringify(d)));
        if (Array.isArray(c.rows)) return c.rows.slice(0, 10).map(r => Array.isArray(r) ? r.join(' \u2013 ') : String(r));
        if (Array.isArray(c.headers)) return c.headers.slice();
    }
    if (typeof c === 'string' && c.length > 0) {
        return c.split(/\.\s+/).slice(0, 6).map(s => s.replace(/^\s+|\s+$/g, '').replace(/\.$/, '')).filter(Boolean);
    }
    return [];
}

function setupMindMap() {
    const mindmapBtn = document.getElementById('mindmap-view-btn');
    const mindmapModal = document.getElementById('mindmap-modal');
    const closeBtn = document.getElementById('close-mindmap-modal-btn');
    const zoomInBtn = document.getElementById('mindmap-zoom-in');
    const zoomOutBtn = document.getElementById('mindmap-zoom-out');
    const resetBtn = document.getElementById('mindmap-reset');
    const expandAllBtn = document.getElementById('mindmap-expand-all');
    const collapseAllBtn = document.getElementById('mindmap-collapse-all');
    const exportBtn = document.getElementById('export-mindmap-btn');

    if (!mindmapBtn || !mindmapModal) return;

    mindmapBtn.addEventListener('click', () => {
        if (!currentInfographicData) {
            alert('Please generate an infographic first.');
            return;
        }
        mindmapState.zoom = 1;
        mindmapState.panX = 0;
        mindmapState.panY = 0;
        mindmapState.collapsed = new Set();
        mindmapState.activeBranch = null;
        mindmapModal.classList.add('active');
        generateMindMap();
    });

    closeBtn && closeBtn.addEventListener('click', () => mindmapModal.classList.remove('active'));
    mindmapModal.addEventListener('click', (e) => {
        if (e.target === mindmapModal) mindmapModal.classList.remove('active');
    });

    zoomInBtn && zoomInBtn.addEventListener('click', () => {
        mindmapState.zoom = Math.min(mindmapState.zoom * 1.2, 4);
        applyMindmapTransform();
    });
    zoomOutBtn && zoomOutBtn.addEventListener('click', () => {
        mindmapState.zoom = Math.max(mindmapState.zoom / 1.2, 0.3);
        applyMindmapTransform();
    });
    resetBtn && resetBtn.addEventListener('click', () => {
        mindmapState.zoom = 1;
        mindmapState.panX = 0;
        mindmapState.panY = 0;
        mindmapState.collapsed = new Set();
        mindmapState.activeBranch = null;
        generateMindMap();
    });
    expandAllBtn && expandAllBtn.addEventListener('click', () => {
        mindmapState.collapsed = new Set();
        generateMindMap();
    });
    collapseAllBtn && collapseAllBtn.addEventListener('click', () => {
        mindmapState.collapsed = new Set(mindmapState.branches.map((_, index) => index));
        generateMindMap();
    });
    exportBtn && exportBtn.addEventListener('click', exportMindMapAsPNG);
}

function generateMindMap() {
    const canvas = document.getElementById('mindmap-canvas');
    if (!canvas || !currentInfographicData) return;

    const data = currentInfographicData;
    const sections = (data.sections || []).filter(Boolean);
    mindmapState.branches = sections;
    const W = MINDMAP_BASE_W;
    const treeTop = 120;
    const branchRowGap = 128;
    const H = Math.max(MINDMAP_BASE_H, treeTop * 2 + Math.max(0, sections.length - 1) * branchRowGap);
    const rootX = 250;
    const rootY = H / 2;
    const trunkX = 470;
    const branchX = 760;
    const leafX = 1230;
    const MAX_LEAVES = 2;
    const MAX_CHARS_PER_LEAF = 28;
    const MAX_LEAF_LINES = 3;
    const centerTitle = data.title || 'Topic';
    const centerWrapped = _mmWrap(centerTitle, 22, 4);
    const centerWidest = centerWrapped.lines.reduce((m, l) => Math.max(m, l.length), 0);
    const centerW = Math.min(310, Math.max(220, centerWidest * 10 + 48));
    const centerH = Math.max(112, 36 + centerWrapped.lines.length * 24);
    const rootRight = rootX + centerW / 2;
    mindmapState.canvasWidth = W;
    mindmapState.canvasHeight = H;

    let defs = '<defs>'
        + '<filter id="mm-shadow" x="-30%" y="-30%" width="160%" height="160%">'
        + '<feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#0f172a" flood-opacity="0.18"/>'
        + '</filter>'
        + '<radialGradient id="mm-center-grad"><stop offset="0%" stop-color="#334155"/><stop offset="100%" stop-color="#0f172a"/></radialGradient>';
    sections.forEach((section, i) => {
        const c = pickBranchColor(section, i);
        defs += '<linearGradient id="mm-grad-' + i + '" x1="0%" y1="0%" x2="100%" y2="100%">'
            + '<stop offset="0%" stop-color="' + c.gradient[0] + '"/>'
            + '<stop offset="100%" stop-color="' + c.gradient[1] + '"/>'
            + '</linearGradient>';
    });
    defs += '</defs>';

    let svg = '<svg class="mindmap-svg" xmlns="http://www.w3.org/2000/svg" '
        + 'viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet">'
        + defs
        + '<g class="mindmap-viewport" transform="translate(' + mindmapState.panX + ' ' + mindmapState.panY + ') scale(' + mindmapState.zoom + ')">';

    const branchPositions = sections.map((section, i) => ({
        section: section,
        i: i,
        x: branchX,
        y: sections.length <= 1 ? rootY : treeTop + i * ((H - treeTop * 2) / (sections.length - 1)),
        color: pickBranchColor(section, i)
    }));

    // Draw a trunk and right-angle connectors so the map reads as a hierarchy,
    // not a radial diagram. Every branch remains independently interactive.
    if (branchPositions.length) {
        const firstY = branchPositions[0].y;
        const lastY = branchPositions[branchPositions.length - 1].y;
        svg += '<path class="mindmap-line mindmap-tree-trunk" d="M ' + rootRight + ' ' + rootY + ' H ' + trunkX
            + ' M ' + trunkX + ' ' + firstY + ' V ' + lastY
            + '" stroke="#64748b" stroke-width="5" stroke-opacity="0.55" stroke-linecap="round"/>';
    }

    branchPositions.forEach(p => {
        const label = p.section.title || ('Branch ' + (p.i + 1));
        const wrapped = _mmWrap(label, 22, 3);
        const widest = wrapped.lines.reduce((m, line) => Math.max(m, line.length), 0);
        const branchW = Math.min(300, Math.max(210, widest * 9 + 42));
        const branchH = Math.max(68, 24 + wrapped.lines.length * 20);
        p.width = branchW;
        p.height = branchH;
        p.left = p.x - branchW / 2;
        p.right = p.x + branchW / 2;
        p.wrapped = wrapped;
        svg += '<path class="mindmap-line mindmap-tree-connector" d="M ' + trunkX + ' ' + p.y + ' H ' + p.left
            + '" stroke="' + p.color.fill + '" stroke-width="3" stroke-opacity="0.7" stroke-linecap="round"/>';
    });

    // Child detail nodes grow from their branch to the right. Limiting the
    // visible children to two keeps dense infographics readable; the remainder is
    // preserved in the +more node and the branch inspector.
    branchPositions.forEach(p => {
        if (mindmapState.collapsed.has(p.i)) return;
        const leaves = _mmExtractLeaves(p.section);
        if (!leaves.length) return;

        const display = leaves.slice(0, MAX_LEAVES);
        const remainder = leaves.length - display.length;
        const leafCount = display.length;

        display.forEach((leafText, j) => {
            const lx = leafX;
            const ly = p.y + (j - (leafCount - 1) / 2) * 44;
            const wrapped = _mmWrap(leafText, MAX_CHARS_PER_LEAF, MAX_LEAF_LINES);
            const widest = wrapped.lines.reduce((m, l) => Math.max(m, l.length), 0);
            const pillW = Math.min(350, Math.max(190, widest * 8 + 32));
            const pillH = 20 + wrapped.lines.length * 18;
            const full = _mmEsc(typeof cleanMarks === 'function' ? cleanMarks(leafText) : leafText);

            svg += '<path class="mindmap-line mindmap-tree-leaf-connector" d="M ' + p.right + ' ' + p.y + ' H ' + (lx - pillW / 2 - 34)
                + ' V ' + ly + ' H ' + (lx - pillW / 2)
                + '" fill="none" stroke="' + p.color.fill + '" stroke-width="2" stroke-opacity="0.48" stroke-linecap="round"/>'
                + '<g class="mindmap-node mm-leaf" data-branch="' + p.i + '">'
                + '<title>' + full + '</title>'
                + '<rect x="' + (lx - pillW / 2) + '" y="' + (ly - pillH / 2) + '" width="' + pillW + '" height="' + pillH + '" rx="10" '
                + 'fill="' + p.color.soft + '" stroke="' + p.color.fill + '" stroke-width="1.5" filter="url(#mm-shadow)"/>'
                + _mmMultilineText(wrapped.lines, lx, ly, 17, 'class="mindmap-text mindmap-text-leaf" text-anchor="middle" dominant-baseline="central" fill="#1f2937"')
                + '</g>';
        });

        if (remainder > 0) {
            const mx = leafX;
            const my = p.y + ((leafCount + 1) / 2) * 44;
            const moreText = '+' + remainder + ' more';
            const remFull = _mmEsc(leaves.slice(MAX_LEAVES).map(v => typeof cleanMarks === 'function' ? cleanMarks(v) : v).join(' \u2022 '));
            svg += '<g class="mindmap-node mm-more">'
                + '<title>' + remFull + '</title>'
                + '<rect x="' + (mx - 58) + '" y="' + (my - 14) + '" width="116" height="28" rx="14" fill="#ffffff" stroke="' + p.color.fill + '" stroke-dasharray="3 3"/>'
                + '<text class="mindmap-text mindmap-text-leaf" x="' + mx + '" y="' + my + '" text-anchor="middle" dominant-baseline="central" fill="' + p.color.dark + '">' + _mmEsc(moreText) + '</text>'
                + '</g>';
        }
    });

    // Interactive branch nodes
    branchPositions.forEach(p => {
        const collapsed = mindmapState.collapsed.has(p.i);
        const label = p.section.title || ('Branch ' + (p.i + 1));
        const fullLabel = _mmEsc(typeof cleanMarks === 'function' ? cleanMarks(label) : label);
        const hint = collapsed ? ' (click to expand)' : ' (click to collapse)';
        svg += '<g class="mindmap-node mm-branch" data-branch="' + p.i + '" role="button" tabindex="0" aria-label="' + fullLabel + hint + '" style="cursor: pointer">'
            + '<title>' + fullLabel + hint + '</title>'
            + '<rect x="' + p.left + '" y="' + (p.y - p.height / 2) + '" width="' + p.width + '" height="' + p.height + '" rx="18" fill="url(#mm-grad-' + p.i + ')" stroke="white" stroke-width="3" filter="url(#mm-shadow)"/>'
            + _mmMultilineText(p.wrapped.lines, p.x, p.y, 19, 'class="mindmap-text" text-anchor="middle" dominant-baseline="central" fill="white" font-weight="700"')
            + (collapsed
                ? '<circle cx="' + (p.right - 18) + '" cy="' + (p.y - p.height / 2 + 18) + '" r="11" fill="white"/>'
                  + '<text x="' + (p.right - 18) + '" y="' + (p.y - p.height / 2 + 18) + '" text-anchor="middle" dominant-baseline="central" font-size="14" font-weight="700" fill="' + p.color.dark + '">+</text>'
                : '')
            + '</g>';
    });

    // Root node
    svg += '<g class="mindmap-node mm-center">'
        + '<title>' + _mmEsc(typeof cleanMarks === 'function' ? cleanMarks(centerTitle) : centerTitle) + '</title>'
        + '<rect x="' + (rootX - centerW / 2) + '" y="' + (rootY - centerH / 2) + '" width="' + centerW + '" height="' + centerH + '" rx="24" fill="url(#mm-center-grad)" stroke="white" stroke-width="4" filter="url(#mm-shadow)"/>'
        + _mmMultilineText(centerWrapped.lines, rootX, rootY, 22, 'class="mindmap-text mindmap-text-center" text-anchor="middle" dominant-baseline="central" fill="white" font-weight="800"')
        + '</g>';

    svg += '</g></svg>';
    canvas.innerHTML = svg;
    renderMindmapInspector();
    attachMindmapInteractions(canvas);
}

function renderMindmapInspector() {
    const inspector = document.getElementById('mindmap-inspector');
    if (!inspector) return;
    const section = Number.isInteger(mindmapState.activeBranch) ? mindmapState.branches[mindmapState.activeBranch] : null;
    if (!section) {
        inspector.innerHTML = '<span class="material-symbols-rounded">pan_tool</span><p>Drag to explore, pinch or scroll to zoom, and select a branch to focus its key points.</p>';
        return;
    }
    const leaves = _mmExtractLeaves(section).slice(0, 4);
    const state = mindmapState.collapsed.has(mindmapState.activeBranch) ? 'collapsed' : 'expanded';
    inspector.innerHTML = `
        <span class="material-symbols-rounded">account_tree</span>
        <div><strong>${escapeHtml(section.title || 'Untitled branch')}</strong>
        <p>${leaves.length ? escapeHtml(leaves.join(' • ')) : 'No supporting points are available for this branch.'}</p>
        <small>Branch ${state}. Select it again to ${state === 'collapsed' ? 'expand' : 'collapse'} its details.</small></div>`;
}

function attachMindmapInteractions(canvas) {
    const svg = canvas.querySelector('svg.mindmap-svg');
    if (!svg) return;

    mindmapState.interactionController?.abort();
    const controller = new AbortController();
    mindmapState.interactionController = controller;
    const listenerOptions = { signal: controller.signal };

    canvas.querySelectorAll('.mm-branch').forEach(group => {
        const toggleBranch = (e) => {
            e.stopPropagation();
            const idx = parseInt(group.getAttribute('data-branch'), 10);
            if (Number.isFinite(idx)) {
                mindmapState.activeBranch = idx;
                if (mindmapState.collapsed.has(idx)) {
                    mindmapState.collapsed.delete(idx);
                } else {
                    mindmapState.collapsed.add(idx);
                }
                generateMindMap();
            }
        };
        group.addEventListener('click', toggleBranch, listenerOptions);
        group.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleBranch(e);
            }
        }, listenerOptions);
    });

    const pointers = new Map();
    let panStart = null;
    let pinchStart = null;
    const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const zoomAt = (clientX, clientY, newZoom) => {
        const rect = svg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const sx = mindmapState.canvasWidth / rect.width;
        const sy = mindmapState.canvasHeight / rect.height;
        const px = (clientX - rect.left) * sx;
        const py = (clientY - rect.top) * sy;
        const ratio = newZoom / mindmapState.zoom;
        mindmapState.panX = px - (px - mindmapState.panX) * ratio;
        mindmapState.panY = py - (py - mindmapState.panY) * ratio;
        mindmapState.zoom = newZoom;
        applyMindmapTransform();
    };

    canvas.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.mm-branch') || e.target.closest('.mm-leaf') || e.target.closest('.mm-more')) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        canvas.setPointerCapture?.(e.pointerId);
        if (pointers.size === 1) {
            panStart = { x: e.clientX, y: e.clientY, panX: mindmapState.panX, panY: mindmapState.panY };
            canvas.style.cursor = 'grabbing';
        } else if (pointers.size === 2) {
            const pair = [...pointers.values()];
            pinchStart = { distance: distance(pair[0], pair[1]), zoom: mindmapState.zoom };
        }
    }, listenerOptions);

    canvas.addEventListener('pointermove', (e) => {
        if (!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const rect = svg.getBoundingClientRect();
        if (!rect.width) return;
        if (pointers.size >= 2 && pinchStart?.distance) {
            const pair = [...pointers.values()];
            const midpoint = { x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 };
            zoomAt(midpoint.x, midpoint.y, Math.max(0.3, Math.min(4, pinchStart.zoom * (distance(pair[0], pair[1]) / pinchStart.distance))));
        } else if (panStart) {
            const scaleX = mindmapState.canvasWidth / rect.width;
            const scaleY = mindmapState.canvasHeight / rect.height;
            mindmapState.panX = panStart.panX + (e.clientX - panStart.x) * scaleX;
            mindmapState.panY = panStart.panY + (e.clientY - panStart.y) * scaleY;
            applyMindmapTransform();
        }
    }, listenerOptions);

    const endPointer = (e) => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) pinchStart = null;
        if (pointers.size === 1) {
            const remaining = [...pointers.values()][0];
            panStart = { x: remaining.x, y: remaining.y, panX: mindmapState.panX, panY: mindmapState.panY };
        } else {
            panStart = null;
            canvas.style.cursor = 'grab';
        }
    };
    canvas.addEventListener('pointerup', endPointer, listenerOptions);
    canvas.addEventListener('pointercancel', endPointer, listenerOptions);

    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        zoomAt(e.clientX, e.clientY, Math.max(0.3, Math.min(4, mindmapState.zoom * delta)));
    }, { ...listenerOptions, passive: false });

    canvas.style.cursor = 'grab';
}

function applyMindmapTransform() {
    const viewport = document.querySelector('.mindmap-viewport');
    if (viewport) {
        viewport.setAttribute('transform',
            'translate(' + mindmapState.panX + ' ' + mindmapState.panY + ') scale(' + mindmapState.zoom + ')'
        );
    }
}

async function exportMindMapAsPNG() {
    const canvas = document.getElementById('mindmap-canvas');
    if (!canvas) return;
    const svg = canvas.querySelector('svg');
    if (!svg) return;

    const clone = svg.cloneNode(true);
    const viewport = clone.querySelector('.mindmap-viewport');
    if (viewport) viewport.setAttribute('transform', 'translate(0 0) scale(1)');
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const viewBox = (clone.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
    const exportWidth = viewBox[2] || MINDMAP_BASE_W;
    const exportHeight = viewBox[3] || MINDMAP_BASE_H;
    clone.setAttribute('width', exportWidth);
    clone.setAttribute('height', exportHeight);

    const svgData = new XMLSerializer().serializeToString(clone);
    const svgBlob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n' + svgData], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const image = new Image();
    image.onload = () => {
        const output = document.createElement('canvas');
        output.width = exportWidth;
        output.height = exportHeight;
        const context = output.getContext('2d');
        context.fillStyle = '#f8fafc';
        context.fillRect(0, 0, output.width, output.height);
        context.drawImage(image, 0, 0, output.width, output.height);
        URL.revokeObjectURL(url);

        output.toBlob((pngBlob) => {
            if (!pngBlob) return;
            const downloadUrl = URL.createObjectURL(pngBlob);
            const a = document.createElement('a');
            a.href = downloadUrl;
            a.download = ((currentInfographicData && currentInfographicData.title) || 'mindmap') + '_mindmap.png';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(downloadUrl);
        }, 'image/png');
    };
    image.onerror = () => {
        URL.revokeObjectURL(url);
        alert('The mind map could not be exported as a PNG. Please try again.');
    };
    image.src = url;
}

/* ========================================
   REPORTS FEATURE
   ======================================== */

let currentReportFormat = 'summary';
let currentReportContent = '';

function setupReports() {
    const reportBtn = document.getElementById('report-btn');
    const reportsModal = document.getElementById('reports-modal');
    const closeBtn = document.getElementById('close-reports-modal-btn');
    const formatBtns = document.querySelectorAll('.format-btn');
    const copyBtn = document.getElementById('copy-report-btn');
    const downloadBtn = document.getElementById('download-report-btn');
    const printBtn = document.getElementById('print-report-btn');

    if (!reportBtn || !reportsModal) return;

    reportBtn.addEventListener('click', () => {
        if (!currentInfographicData) {
            alert('Please generate an infographic first.');
            return;
        }
        reportsModal.classList.add('active');
        generateReport(currentReportFormat);
    });

    closeBtn?.addEventListener('click', () => reportsModal.classList.remove('active'));
    reportsModal.addEventListener('click', (e) => {
        if (e.target === reportsModal) reportsModal.classList.remove('active');
    });

    formatBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            formatBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentReportFormat = btn.dataset.format;
            generateReport(currentReportFormat);
        });
    });

    copyBtn?.addEventListener('click', () => {
        navigator.clipboard.writeText(currentReportContent).then(() => {
            const originalText = copyBtn.innerHTML;
            copyBtn.innerHTML = '<span class="material-symbols-rounded">check</span> Copied!';
            setTimeout(() => copyBtn.innerHTML = originalText, 2000);
        });
    });

    downloadBtn?.addEventListener('click', () => {
        const blob = new Blob([currentReportContent], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${currentInfographicData?.title || 'report'}_${currentReportFormat}.txt`;
        a.click();
        URL.revokeObjectURL(url);
    });

    printBtn?.addEventListener('click', () => {
        const printWindow = window.open('', '_blank');
        printWindow.document.write(`
            <html>
            <head><title>${currentInfographicData?.title || 'Report'}</title>
            <style>
                body { font-family: 'Segoe UI', sans-serif; padding: 2rem; max-width: 800px; margin: 0 auto; }
                h1 { color: #2563eb; margin-bottom: 1rem; }
                h2 { color: #334155; margin-top: 1.5rem; }
                ul { margin-left: 1.5rem; }
                li { margin-bottom: 0.5rem; }
            </style>
            </head>
            <body>${document.getElementById('report-content')?.innerHTML || ''}</body>
            </html>
        `);
        printWindow.document.close();
        printWindow.print();
    });
}

async function generateReport(format) {
    if (!currentInfographicData) return;

    const data = currentInfographicData;
    const reportContainer = document.getElementById('report-content');
    if (!reportContainer) return;

    // Show loading state
    reportContainer.innerHTML = `
        <div class="report-placeholder">
            <span class="material-symbols-rounded rotating">sync</span>
            <p>Generating AI-powered ${format} report...</p>
        </div>
    `;

    // Try AI-powered report generation
    const aiReport = await generateAIReport(format);

    if (aiReport) {
        // Convert markdown to HTML
        const htmlContent = convertMarkdownToHTML(aiReport);
        reportContainer.innerHTML = `<div class="report-text">${htmlContent}</div>`;
        currentReportContent = aiReport;
        return;
    }

    // Fallback to basic generation
    console.log('Using fallback report generation');

    let html = '';
    let text = '';

    switch (format) {
        case 'summary':
            html = `<div class="report-text">
                <h1>${data.title}</h1>
                <p>${data.summary}</p>
                <h2>Key Points</h2>
                <ul>
                    ${(data.sections || []).map(s => `<li><strong>${s.title}</strong></li>`).join('')}
                </ul>
            </div>`;
            text = `${data.title}\n\n${data.summary}\n\nKey Points:\n${(data.sections || []).map(s => `- ${s.title}`).join('\n')}`;
            break;

        case 'detailed':
            html = `<div class="report-text">
                <h1>${data.title}</h1>
                <p>${data.summary}</p>
                ${(data.sections || []).map(s => `
                    <h2>${s.title}</h2>
                    ${formatSectionContent(s)}
                `).join('')}
            </div>`;
            text = `${data.title}\n\n${data.summary}\n\n${(data.sections || []).map(s => `${s.title}\n${formatSectionContentText(s)}`).join('\n\n')}`;
            break;

        case 'bullet':
            html = `<div class="report-text">
                <h1>${data.title}</h1>
                <ul>
                    ${(data.sections || []).map(s => `
                        <li><strong>${s.title}</strong>
                            ${formatSectionAsBullets(s)}
                        </li>
                    `).join('')}
                </ul>
            </div>`;
            text = `${data.title}\n\n${(data.sections || []).map(s => `• ${s.title}\n${formatSectionAsBulletsText(s)}`).join('\n')}`;
            break;

        case 'study-guide':
            html = `<div class="report-text">
                <h1>📚 Study Guide: ${data.title}</h1>
                <p><em>${data.summary}</em></p>
                <h2>Learning Objectives</h2>
                <p>After reviewing this material, you should be able to:</p>
                <ul>
                    ${(data.sections || []).map(s => `<li>Understand ${s.title}</li>`).join('')}
                </ul>
                <h2>Content Review</h2>
                ${(data.sections || []).map((s, i) => `
                    <h3>${i + 1}. ${s.title}</h3>
                    ${formatSectionContent(s)}
                `).join('')}
                <h2>Self-Assessment Questions</h2>
                <ul>
                    ${(data.sections || []).slice(0, 5).map(s => `<li>What are the key points about ${s.title}?</li>`).join('')}
                </ul>
            </div>`;
            text = `STUDY GUIDE: ${data.title}\n\n${data.summary}\n\nLEARNING OBJECTIVES:\n${(data.sections || []).map(s => `- Understand ${s.title}`).join('\n')}\n\nCONTENT:\n${(data.sections || []).map((s, i) => `${i + 1}. ${s.title}\n${formatSectionContentText(s)}`).join('\n\n')}`;
            break;
    }

    reportContainer.innerHTML = html;
    currentReportContent = text;
}

function formatSectionContent(section) {
    if (Array.isArray(section.content)) {
        return `<ul>${section.content.map(c => `<li>${c}</li>`).join('')}</ul>`;
    } else if (typeof section.content === 'object') {
        if (section.content.mnemonic) {
            return `<p><strong>${section.content.mnemonic}</strong>: ${section.content.explanation}</p>`;
        } else if (section.content.center) {
            return `<p><strong>${section.content.center}</strong></p>
                ${section.content.branches ? `<ul>${section.content.branches.map(b => `<li>${b}</li>`).join('')}</ul>` : ''}`;
        } else if (section.content.data) {
            return `<ul>${section.content.data.map(d => `<li>${d.label}: ${d.value}%</li>`).join('')}</ul>`;
        } else if (section.content.headers && section.content.rows) {
            return `<table style="width:100%; border-collapse: collapse; margin: 1rem 0;">
                <tr>${section.content.headers.map(h => `<th style="border: 1px solid #ddd; padding: 8px; background: #f5f5f5;">${h}</th>`).join('')}</tr>
                ${section.content.rows.map(row => `<tr>${row.map(cell => `<td style="border: 1px solid #ddd; padding: 8px;">${cell}</td>`).join('')}</tr>`).join('')}
            </table>`;
        }
    }
    return `<p>${section.content}</p>`;
}

function formatSectionContentText(section) {
    if (Array.isArray(section.content)) {
        return section.content.map(c => `  - ${c}`).join('\n');
    } else if (typeof section.content === 'object') {
        if (section.content.mnemonic) {
            return `  ${section.content.mnemonic}: ${section.content.explanation}`;
        } else if (section.content.center) {
            return `  ${section.content.center}\n${section.content.branches ? section.content.branches.map(b => `    - ${b}`).join('\n') : ''}`;
        } else if (section.content.data) {
            return section.content.data.map(d => `  - ${d.label}: ${d.value}%`).join('\n');
        }
    }
    return `  ${section.content}`;
}

function formatSectionAsBullets(section) {
    if (Array.isArray(section.content)) {
        return `<ul>${section.content.map(c => `<li>${c}</li>`).join('')}</ul>`;
    }
    return '';
}

function formatSectionAsBulletsText(section) {
    if (Array.isArray(section.content)) {
        return section.content.map(c => `  ◦ ${c}`).join('\n');
    }
    return '';
}

function truncateText(text, maxLen) {
    const str = text == null ? '' : String(text);
    if (!maxLen || str.length <= maxLen) return str;
    return str.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
}

/* ========================================
   FLASHCARDS FEATURE
   ======================================== */

let flashcards = [];
let currentFlashcardIndex = 0;
let flashcardStatus = {}; // { index: 'known' | 'review' }
let flashcardStudyMode = false; // when true, cycles only through 'review' cards

function setupFlashcards() {
    const flashcardsBtn = document.getElementById('flashcards-btn');
    const flashcardsModal = document.getElementById('flashcards-modal');
    const closeBtn = document.getElementById('close-flashcards-modal-btn');
    const generateBtn = document.getElementById('generate-flashcards-btn');
    const prevBtn = document.getElementById('prev-card-btn');
    const nextBtn = document.getElementById('next-card-btn');
    const shuffleBtn = document.getElementById('shuffle-cards-btn');
    const flashcard = document.getElementById('current-flashcard');

    if (!flashcardsBtn || !flashcardsModal) return;

    flashcardsBtn.addEventListener('click', () => {
        if (!currentInfographicData) {
            alert('Please generate an infographic first.');
            return;
        }
        flashcardsModal.classList.add('active');
        if (!flashcards.length) generateFlashcards();
    });

    closeBtn?.addEventListener('click', () => flashcardsModal.classList.remove('active'));
    flashcardsModal.addEventListener('click', (e) => {
        if (e.target === flashcardsModal) flashcardsModal.classList.remove('active');
    });

    generateBtn?.addEventListener('click', generateFlashcards);
    prevBtn?.addEventListener('click', () => navigateFlashcard(-1));
    nextBtn?.addEventListener('click', () => navigateFlashcard(1));
    shuffleBtn?.addEventListener('click', shuffleFlashcards);

    flashcard?.addEventListener('click', (e) => {
        // Ignore clicks on the study-action buttons we inject inside the card
        if (e.target.closest('.flashcard-study-btn')) return;
        flashcard.classList.toggle('flipped');
    });

    // Touch swipe on the flashcard for mobile
    let touchStartX = null;
    flashcard?.addEventListener('touchstart', (e) => { touchStartX = e.touches[0].clientX; }, { passive: true });
    flashcard?.addEventListener('touchend', (e) => {
        if (touchStartX == null) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        if (Math.abs(dx) > 60) {
            navigateFlashcard(dx < 0 ? 1 : -1);
        }
        touchStartX = null;
    }, { passive: true });

    // Keyboard shortcuts while flashcards modal is open
    document.addEventListener('keydown', (e) => {
        if (!flashcardsModal.classList.contains('active')) return;
        if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
        if (e.key === 'ArrowRight') { navigateFlashcard(1); e.preventDefault(); }
        else if (e.key === 'ArrowLeft') { navigateFlashcard(-1); e.preventDefault(); }
        else if (e.key === ' ' || e.key === 'Spacebar') {
            if (flashcard) flashcard.classList.toggle('flipped');
            e.preventDefault();
        } else if (e.key === 's' || e.key === 'S') {
            shuffleFlashcards(); e.preventDefault();
        } else if (e.key === 'k' || e.key === 'K' || e.key === '1') {
            markFlashcard('known'); e.preventDefault();
        } else if (e.key === 'r' || e.key === 'R' || e.key === '2') {
            markFlashcard('review'); e.preventDefault();
        }
    });
}

function markFlashcard(status) {
    if (flashcards.length === 0) return;
    flashcardStatus[currentFlashcardIndex] = status;
    updateFlashcardCounter();
    // Auto-advance for flow
    setTimeout(() => navigateFlashcard(1), 160);
}

async function generateFlashcards() {
    if (!currentInfographicData) return;

    const generateBtn = document.getElementById('generate-flashcards-btn');
    const questionEl = document.getElementById('flashcard-question');

    // Show loading state
    if (generateBtn) {
        generateBtn.disabled = true;
        generateBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span> Generating with AI...';
    }
    if (questionEl) {
        questionEl.textContent = 'Generating AI-powered flashcards...';
    }

    updateFlashcardStatus('Building clinically focused flashcards…');

    // Try AI-powered flashcards first. The deterministic generator below always
    // remains available so the study flow does not depend on a network response.
    const aiFlashcards = await generateAIFlashcards();

    if (aiFlashcards && aiFlashcards.length > 0) {
        flashcards = limitFlashcards(aiFlashcards);
        flashcardStatus = {};
        currentFlashcardIndex = 0;
        renderFlashcard();
        updateFlashcardCounter();
        if (generateBtn) {
            generateBtn.disabled = false;
            generateBtn.innerHTML = '<span class="material-symbols-rounded">auto_fix_high</span> Regenerate';
        }
        updateFlashcardStatus(`${flashcards.length} AI-generated cards are ready. Flip, rate, and review.`);
        return;
    }

    // Fallback to basic generation
    console.log('Using fallback flashcard generation');
    const data = currentInfographicData;
    flashcards = buildFallbackFlashcards(data);
    flashcardStatus = {};

    currentFlashcardIndex = 0;
    renderFlashcard();
    updateFlashcardCounter();

    if (generateBtn) {
        generateBtn.disabled = false;
        generateBtn.innerHTML = '<span class="material-symbols-rounded">auto_fix_high</span> Regenerate';
    }
    updateFlashcardStatus(`${flashcards.length} locally generated cards are ready. Add a Gemini key for AI-written variants.`);
}

function limitFlashcards(cards) {
    const count = Number(document.getElementById('flashcard-count-select')?.value || 20);
    return cards.slice(0, Math.max(1, Math.min(count, 30)));
}

function buildFallbackFlashcards(data) {
    const cards = [];
    const addCard = (question, answer) => {
        const normalized = normalizeFlashcards([{ question, answer }]);
        if (normalized?.[0]) cards.push(normalized[0]);
    };

    (data.sections || []).forEach(section => {
        const title = String(section?.title || 'this topic').trim();
        const content = section?.content;
        const overview = formatFlashcardAnswer(section);
        if (overview) addCard(`What are the key learning points in ${title}?`, overview);

        if (Array.isArray(content)) {
            content.slice(0, 4).forEach(item => {
                const fact = displayText(item);
                if (fact) addCard(`What should you recall about ${title}?`, fact);
            });
        } else if (content && typeof content === 'object') {
            if (content.mnemonic && content.explanation) {
                addCard(`What does the mnemonic “${content.mnemonic}” help you remember?`, content.explanation);
            }
            if (content.center && Array.isArray(content.branches)) {
                addCard(`Which branches belong to ${content.center}?`, content.branches.map(displayText).filter(Boolean).join('\n• '));
            }
            if (Array.isArray(content.data)) {
                content.data.slice(0, 4).forEach(item => {
                    const label = displayText(item?.label);
                    const value = displayText(item?.value);
                    if (label && value) addCard(`What is ${label} in ${title}?`, `${label}: ${value}`);
                });
            }
            if (Array.isArray(content.rows)) {
                content.rows.slice(0, 3).forEach((row, index) => {
                    const rowText = Array.isArray(row) ? row.map(displayText).filter(Boolean).join(' — ') : displayText(row);
                    if (rowText) addCard(`What comparison should you know from ${title} (item ${index + 1})?`, rowText);
                });
            }
        }
    });

    if (data.title && data.summary) addCard(`What is the high-yield summary of ${data.title}?`, data.summary);
    const deduped = normalizeFlashcards(cards) || [];
    return limitFlashcards(deduped);
}

function formatFlashcardAnswer(section) {
    if (Array.isArray(section.content)) {
        return section.content.slice(0, 5).map(displayText).filter(Boolean).join('\n• ');
    } else if (typeof section.content === 'object') {
        if (section.content.mnemonic) {
            return `${section.content.mnemonic}: ${section.content.explanation}`;
        } else if (section.content.center) {
            return `${section.content.center}: ${(section.content.branches || []).join(', ')}`;
        } else if (Array.isArray(section.content.data)) {
            return section.content.data.slice(0, 5).map(item => `${displayText(item?.label)}: ${displayText(item?.value)}`).join('\n• ');
        } else if (Array.isArray(section.content.rows)) {
            return section.content.rows.slice(0, 5).map(row => Array.isArray(row) ? row.map(displayText).filter(Boolean).join(' — ') : displayText(row)).join('\n• ');
        }
    }
    return displayText(section.content || '');
}

function updateFlashcardStatus(message) {
    const status = document.getElementById('flashcard-status');
    if (status) status.textContent = message;
}

function renderFlashcard() {
    if (flashcards.length === 0) return;

    const card = flashcards[currentFlashcardIndex];
    const questionEl = document.getElementById('flashcard-question');
    const answerEl = document.getElementById('flashcard-answer');
    const flashcard = document.getElementById('current-flashcard');
    const status = flashcardStatus[currentFlashcardIndex];

    const statusBadge = status === 'known'
        ? '<span style="position:absolute;top:12px;right:12px;background:#10b981;color:white;padding:4px 12px;border-radius:999px;font-size:0.75rem;font-weight:700;letter-spacing:1px;text-transform:uppercase;display:inline-flex;align-items:center;gap:4px;"><span class="material-symbols-rounded" style="font-size:0.9rem;">check</span>Mastered</span>'
        : status === 'review'
        ? '<span style="position:absolute;top:12px;right:12px;background:#f59e0b;color:white;padding:4px 12px;border-radius:999px;font-size:0.75rem;font-weight:700;letter-spacing:1px;text-transform:uppercase;display:inline-flex;align-items:center;gap:4px;"><span class="material-symbols-rounded" style="font-size:0.9rem;">refresh</span>Review</span>'
        : '';

    if (questionEl) {
        questionEl.innerHTML = `
            ${statusBadge}
            <div style="font-size:0.75rem;color:rgba(255,255,255,0.75);text-transform:uppercase;letter-spacing:2px;font-weight:700;margin-bottom:1rem;">Question</div>
            <div style="font-size:1.4rem;color:white;line-height:1.6;font-weight:500;">${escapeHtml(card.question)}</div>
            <div style="position:absolute;bottom:16px;left:0;right:0;text-align:center;font-size:0.8rem;color:rgba(255,255,255,0.7);">
                <span class="material-symbols-rounded" style="font-size:1rem;vertical-align:middle;">touch_app</span>
                Click or press <kbd style="background:rgba(255,255,255,0.15);padding:1px 6px;border-radius:3px;font-family:monospace;border:1px solid rgba(255,255,255,0.3);color:white;">Space</kbd> to flip
            </div>
        `;
    }
    if (answerEl) {
        answerEl.innerHTML = `
            <div style="font-size:0.75rem;color:rgba(255,255,255,0.75);text-transform:uppercase;letter-spacing:2px;font-weight:700;margin-bottom:1rem;">Answer</div>
            <div style="font-size:1.25rem;color:white;line-height:1.6;font-weight:500;margin-bottom:1.5rem;white-space:pre-wrap;">${escapeHtml(card.answer)}</div>
            <div style="display:flex;gap:0.75rem;justify-content:center;flex-wrap:wrap;">
                <button class="flashcard-study-btn" data-action="review" style="background:rgba(245,158,11,0.9);color:white;border:none;padding:10px 20px;border-radius:999px;cursor:pointer;font-weight:600;display:inline-flex;align-items:center;gap:6px;font-size:0.9rem;">
                    <span class="material-symbols-rounded" style="font-size:1.1rem;">refresh</span>Review again
                </button>
                <button class="flashcard-study-btn" data-action="known" style="background:rgba(16,185,129,0.95);color:white;border:none;padding:10px 20px;border-radius:999px;cursor:pointer;font-weight:600;display:inline-flex;align-items:center;gap:6px;font-size:0.9rem;">
                    <span class="material-symbols-rounded" style="font-size:1.1rem;">check_circle</span>Got it
                </button>
            </div>
        `;
        answerEl.querySelectorAll('.flashcard-study-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                markFlashcard(btn.dataset.action);
            });
        });
    }
    if (flashcard) flashcard.classList.remove('flipped');
}

function navigateFlashcard(direction) {
    if (flashcards.length === 0) return;

    currentFlashcardIndex += direction;
    if (currentFlashcardIndex < 0) currentFlashcardIndex = flashcards.length - 1;
    if (currentFlashcardIndex >= flashcards.length) currentFlashcardIndex = 0;

    renderFlashcard();
    updateFlashcardCounter();
}

function updateFlashcardCounter() {
    const counter = document.getElementById('flashcard-counter');
    if (!counter) return;
    if (flashcards.length === 0) { counter.textContent = '0 / 0'; return; }
    const known = Object.values(flashcardStatus).filter(s => s === 'known').length;
    const review = Object.values(flashcardStatus).filter(s => s === 'review').length;
    counter.innerHTML = `
        <span>${currentFlashcardIndex + 1} / ${flashcards.length}</span>
        ${known > 0 ? `<span style="margin-left:12px;color:#10b981;font-weight:600;"><span class="material-symbols-rounded" style="font-size:1rem;vertical-align:middle;">check_circle</span> ${known}</span>` : ''}
        ${review > 0 ? `<span style="margin-left:8px;color:#f59e0b;font-weight:600;"><span class="material-symbols-rounded" style="font-size:1rem;vertical-align:middle;">refresh</span> ${review}</span>` : ''}
    `;
}

function shuffleFlashcards() {
    // Reset status on shuffle so the pile feels fresh
    const pairs = flashcards.map((c, i) => ({ c, s: flashcardStatus[i] }));
    for (let i = pairs.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
    }
    flashcards = pairs.map(p => p.c);
    flashcardStatus = {};
    pairs.forEach((p, i) => { if (p.s) flashcardStatus[i] = p.s; });
    currentFlashcardIndex = 0;
    renderFlashcard();
    updateFlashcardCounter();
}

/* ========================================
   QUIZ FEATURE
   ======================================== */

let quizQuestions = [];
let currentQuestionIndex = 0;
let quizScore = 0;
let quizAnswered = false;
let quizStreak = 0;
let quizBestStreak = 0;

function setupQuiz() {
    const quizBtn = document.getElementById('quiz-btn');
    const quizModal = document.getElementById('quiz-modal');
    const closeBtn = document.getElementById('close-quiz-modal-btn');
    const startBtn = document.getElementById('start-quiz-btn');
    const nextBtn = document.getElementById('next-question-btn');
    const retakeBtn = document.getElementById('retake-quiz-btn');

    if (!quizBtn || !quizModal) return;

    quizBtn.addEventListener('click', () => {
        if (!currentInfographicData) {
            alert('Please generate an infographic first.');
            return;
        }
        quizModal.classList.add('active');
        resetQuiz();
    });

    closeBtn?.addEventListener('click', () => quizModal.classList.remove('active'));
    quizModal.addEventListener('click', (e) => {
        if (e.target === quizModal) quizModal.classList.remove('active');
    });

    startBtn?.addEventListener('click', startQuiz);
    nextBtn?.addEventListener('click', nextQuestion);
    retakeBtn?.addEventListener('click', startQuiz);

    // Keyboard shortcuts when quiz modal is open
    document.addEventListener('keydown', (e) => {
        if (!quizModal.classList.contains('active')) return;
        if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
        const key = e.key.toUpperCase();
        if (['A', 'B', 'C', 'D', 'E'].includes(key) && !quizAnswered) {
            const idx = key.charCodeAt(0) - 65;
            const opts = document.querySelectorAll('#quiz-options .quiz-option');
            if (opts[idx]) { opts[idx].click(); e.preventDefault(); }
        } else if (e.key === 'Enter') {
            if (quizAnswered && document.getElementById('next-question-btn').style.display !== 'none') {
                nextQuestion(); e.preventDefault();
            } else if (!quizAnswered && document.getElementById('start-quiz-btn').style.display !== 'none') {
                startQuiz(); e.preventDefault();
            }
        }
    });
}

function generateQuizQuestions() {
    if (!currentInfographicData) return;

    const data = currentInfographicData;
    quizQuestions = [];

    if (data.sections) {
        data.sections.forEach(section => {
            if (Array.isArray(section.content) && section.content.length >= 2) {
                // Multiple choice from content
                const correctAnswer = section.content[0];
                const wrongAnswers = getRandomWrongAnswers(data.sections, section, correctAnswer);

                quizQuestions.push({
                    question: `Which of the following is true about ${section.title}?`,
                    options: shuffleArray([correctAnswer, ...wrongAnswers]),
                    correctAnswer: correctAnswer
                });
            }

            if (section.content?.mnemonic) {
                quizQuestions.push({
                    question: `What does the mnemonic "${section.content.mnemonic}" help remember?`,
                    options: shuffleArray([
                        section.content.explanation,
                        `A ${section.title} classification system`,
                        `Diagnostic criteria`,
                        `Treatment protocols`
                    ]),
                    correctAnswer: section.content.explanation
                });
            }
        });

        // Add general knowledge questions
        quizQuestions.push({
            question: `What is the main topic of this infographic?`,
            options: shuffleArray([
                data.title,
                'General Ophthalmology',
                'Clinical Examination',
                'Surgical Techniques'
            ]),
            correctAnswer: data.title
        });
    }

    const requestedSize = Number(document.getElementById('quiz-size-select')?.value || 10);
    quizQuestions = quizQuestions.slice(0, Math.max(1, Math.min(requestedSize, 10)));
}

function getRandomWrongAnswers(sections, currentSection, correctAnswer) {
    const wrongAnswers = [];

    sections.forEach(s => {
        if (s !== currentSection && Array.isArray(s.content)) {
            s.content.forEach(item => {
                if (item !== correctAnswer && wrongAnswers.length < 3) {
                    wrongAnswers.push(item);
                }
            });
        }
    });

    const fallbackAnswers = sections
        .map(section => section.title)
        .filter(title => title && title !== currentSection.title && title !== correctAnswer)
        .concat(['This is not stated in the infographic.']);
    fallbackAnswers.forEach(answer => {
        if (wrongAnswers.length < 3 && !wrongAnswers.includes(answer)) wrongAnswers.push(answer);
    });

    return wrongAnswers.slice(0, 3);
}

function shuffleArray(array) {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function resetQuiz() {
    currentQuestionIndex = 0;
    quizScore = 0;
    quizAnswered = false;
    quizStreak = 0;
    quizBestStreak = 0;

    document.getElementById('quiz-container').style.display = 'block';
    document.getElementById('quiz-results').style.display = 'none';
    document.getElementById('start-quiz-btn').style.display = 'flex';
    document.getElementById('next-question-btn').style.display = 'none';
    document.getElementById('quiz-feedback').style.display = 'none';
    document.getElementById('quiz-question').innerHTML = `
        <div style="text-align:center;padding:2rem 1rem;">
            <span class="material-symbols-rounded" style="font-size:4rem;color:#3b82f6;margin-bottom:1rem;display:inline-block;">quiz</span>
            <div style="font-size:1.4rem;color:#0f172a;font-weight:600;margin-bottom:0.5rem;">Ready to test your knowledge?</div>
            <div style="font-size:0.9rem;color:#64748b;margin-bottom:0.5rem;">Click <strong>Start Quiz</strong> or press <kbd style="background:#f1f5f9;padding:2px 8px;border-radius:4px;font-family:monospace;border:1px solid #cbd5e1;">Enter</kbd></div>
            <div style="font-size:0.8rem;color:#94a3b8;">Use <kbd style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-family:monospace;border:1px solid #cbd5e1;">A</kbd> <kbd style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-family:monospace;border:1px solid #cbd5e1;">B</kbd> <kbd style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-family:monospace;border:1px solid #cbd5e1;">C</kbd> <kbd style="background:#f1f5f9;padding:2px 6px;border-radius:4px;font-family:monospace;border:1px solid #cbd5e1;">D</kbd> to answer</div>
        </div>`;
    document.getElementById('quiz-options').innerHTML = '';
    document.getElementById('quiz-progress-bar').style.width = '0%';
    updateQuizScore();
}

async function startQuiz() {
    const startBtn = document.getElementById('start-quiz-btn');
    const questionEl = document.getElementById('quiz-question');

    // Show loading state
    if (startBtn) {
        startBtn.disabled = true;
        startBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span> Generating AI Quiz...';
    }
    if (questionEl) {
        questionEl.textContent = 'Generating AI-powered quiz questions...';
    }

    // Try AI-powered quiz first
    const aiQuiz = await generateAIQuiz();

    if (aiQuiz && aiQuiz.length > 0) {
        quizQuestions = aiQuiz;
        console.log(`Generated ${quizQuestions.length} AI quiz questions`);
    } else {
        // Fallback to basic quiz generation
        console.log('Using fallback quiz generation');
        generateQuizQuestions();
    }

    currentQuestionIndex = 0;
    quizScore = 0;
    quizAnswered = false;

    document.getElementById('quiz-results').style.display = 'none';
    document.getElementById('quiz-container').style.display = 'block';

    if (startBtn) {
        startBtn.style.display = 'none';
        startBtn.disabled = false;
        startBtn.innerHTML = '<span class="material-symbols-rounded">play_arrow</span> Start Quiz';
    }

    renderQuizQuestion();
    updateQuizScore();
}

function renderQuizQuestion() {
    if (quizQuestions.length === 0) return;

    const question = quizQuestions[currentQuestionIndex];
    const questionEl = document.getElementById('quiz-question');
    const optionsEl = document.getElementById('quiz-options');
    const progressBar = document.getElementById('quiz-progress-bar');
    const feedback = document.getElementById('quiz-feedback');

    questionEl.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:0.75rem;flex-wrap:wrap;">
            <span style="background:linear-gradient(135deg,#3b82f6,#1d4ed8);color:white;padding:4px 14px;border-radius:999px;font-size:0.8rem;font-weight:700;letter-spacing:1px;">Q${currentQuestionIndex + 1} / ${quizQuestions.length}</span>
            ${quizStreak >= 2 ? `<span style="background:linear-gradient(135deg,#f59e0b,#d97706);color:white;padding:4px 14px;border-radius:999px;font-size:0.8rem;font-weight:700;display:inline-flex;align-items:center;gap:4px;"><span class="material-symbols-rounded" style="font-size:1rem;">local_fire_department</span> ${quizStreak} streak</span>` : ''}
        </div>
        <div style="font-size:1.3rem;color:#0f172a;line-height:1.5;font-weight:500;">${question.question}</div>
    `;
    feedback.style.display = 'none';
    quizAnswered = false;

    const progress = ((currentQuestionIndex) / quizQuestions.length) * 100;
    progressBar.style.width = `${progress}%`;

    optionsEl.innerHTML = question.options.map((opt, i) => `
        <div class="quiz-option" data-answer="${escapeHtml(opt)}" data-index="${i}">
            <span class="quiz-option-letter">${String.fromCharCode(65 + i)}</span>
            <span style="flex:1;">${escapeHtml(truncateText(opt, 200))}</span>
        </div>
    `).join('');

    optionsEl.querySelectorAll('.quiz-option').forEach(option => {
        option.addEventListener('click', () => selectQuizAnswer(option, question.correctAnswer));
    });
}

function selectQuizAnswer(optionEl, correctAnswer) {
    if (quizAnswered) return;
    quizAnswered = true;

    const selectedAnswer = optionEl.dataset.answer;
    const isCorrect = selectedAnswer === correctAnswer;
    const feedback = document.getElementById('quiz-feedback');
    const feedbackIcon = document.getElementById('feedback-icon');
    const feedbackText = document.getElementById('feedback-text');
    const nextBtn = document.getElementById('next-question-btn');

    optionEl.classList.add(isCorrect ? 'correct' : 'incorrect');

    if (!isCorrect) {
        document.querySelectorAll('.quiz-option').forEach(opt => {
            if (opt.dataset.answer === correctAnswer) {
                opt.classList.add('correct');
            }
            opt.style.pointerEvents = 'none';
        });
        quizStreak = 0;
    } else {
        quizScore++;
        quizStreak++;
        if (quizStreak > quizBestStreak) quizBestStreak = quizStreak;
        document.querySelectorAll('.quiz-option').forEach(opt => { opt.style.pointerEvents = 'none'; });
    }

    feedback.style.display = 'flex';
    feedback.className = `quiz-feedback ${isCorrect ? 'correct' : 'incorrect'}`;
    feedbackIcon.textContent = isCorrect ? 'check_circle' : 'cancel';

    const currentQuestion = quizQuestions[currentQuestionIndex];
    const heading = isCorrect ? 'Correct!' : 'Not quite.';
    const correctPart = isCorrect ? '' : `<div style="margin-top:0.5rem;font-size:0.95rem;"><strong>Correct answer:</strong> ${correctAnswer}</div>`;
    const explanationPart = currentQuestion.explanation
        ? `<div style="margin-top:0.75rem;padding:0.75rem 1rem;background:rgba(255,255,255,0.65);border-radius:8px;border-left:4px solid ${isCorrect ? '#059669' : '#dc2626'};font-size:0.9rem;color:#334155;line-height:1.5;"><strong style="color:#0f172a;">Why:</strong> ${currentQuestion.explanation}</div>`
        : '';
    feedbackText.innerHTML = `
        <div style="font-size:1.1rem;font-weight:700;margin-bottom:0.25rem;">${heading}</div>
        ${correctPart}
        ${explanationPart}
        <div style="margin-top:0.75rem;font-size:0.8rem;color:#64748b;">Press <kbd style="background:#f1f5f9;padding:2px 8px;border-radius:4px;font-family:monospace;border:1px solid #cbd5e1;">Enter</kbd> for next question</div>
    `;

    nextBtn.style.display = 'flex';
    updateQuizScore();
}

function nextQuestion() {
    currentQuestionIndex++;
    document.getElementById('next-question-btn').style.display = 'none';

    if (currentQuestionIndex >= quizQuestions.length) {
        showQuizResults();
    } else {
        renderQuizQuestion();
    }
}

function showQuizResults() {
    document.getElementById('quiz-container').style.display = 'none';
    const resultsEl = document.getElementById('quiz-results');
    resultsEl.style.display = 'flex';

    const percentage = Math.round((quizScore / quizQuestions.length) * 100);
    const percEl = document.getElementById('results-percentage');
    percEl.textContent = `${percentage}%`;

    // Ring gradient color tiered to score
    let ringColor, icon, heading, sub;
    if (percentage >= 90)      { ringColor = '#10b981'; icon = 'emoji_events';  heading = 'Outstanding!';      sub = "You've mastered this topic."; }
    else if (percentage >= 70) { ringColor = '#3b82f6'; icon = 'military_tech'; heading = 'Great job!';        sub = 'Keep studying to perfect it.'; }
    else if (percentage >= 50) { ringColor = '#f59e0b'; icon = 'school';        heading = 'Good effort.';      sub = 'Review the material and retry.'; }
    else                       { ringColor = '#ef4444'; icon = 'psychology';    heading = 'Keep practicing.';  sub = 'Review the infographic, then retake.'; }

    // Paint a conic-gradient ring around the percentage
    percEl.style.cssText = `
        width:180px;height:180px;border-radius:50%;
        background:conic-gradient(${ringColor} ${percentage * 3.6}deg, #e2e8f0 0);
        display:flex;align-items:center;justify-content:center;
        font-size:2.5rem;font-weight:800;color:#0f172a;margin:0 auto 1rem;
        position:relative;
    `;
    // Inner white disc so the number appears floating in the ring
    if (!percEl.querySelector('.ring-inner')) {
        const inner = document.createElement('div');
        inner.className = 'ring-inner';
        inner.style.cssText = 'position:absolute;inset:12px;background:white;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:inset 0 0 12px rgba(0,0,0,0.04);';
        const pct = document.createElement('span');
        pct.style.cssText = `font-size:2.5rem;font-weight:800;color:${ringColor};`;
        pct.textContent = `${percentage}%`;
        inner.appendChild(pct);
        percEl.textContent = '';
        percEl.appendChild(inner);
    }

    const msgEl = document.getElementById('results-message');
    msgEl.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;gap:0.75rem;">
            <span class="material-symbols-rounded" style="font-size:3rem;color:${ringColor};">${icon}</span>
            <div style="font-size:1.4rem;font-weight:700;color:#0f172a;">${heading}</div>
            <div style="font-size:0.95rem;color:#64748b;">${sub}</div>
            <div style="display:flex;gap:2rem;margin-top:1rem;flex-wrap:wrap;justify-content:center;">
                <div style="text-align:center;">
                    <div style="font-size:2rem;font-weight:800;color:${ringColor};">${quizScore}/${quizQuestions.length}</div>
                    <div style="font-size:0.75rem;color:#94a3b8;text-transform:uppercase;letter-spacing:1.5px;font-weight:600;">Correct</div>
                </div>
                <div style="text-align:center;">
                    <div style="font-size:2rem;font-weight:800;color:${ringColor};display:inline-flex;align-items:center;gap:4px;"><span class="material-symbols-rounded" style="font-size:1.6rem;">local_fire_department</span>${quizBestStreak}</div>
                    <div style="font-size:0.75rem;color:#94a3b8;text-transform:uppercase;letter-spacing:1.5px;font-weight:600;">Best streak</div>
                </div>
            </div>
        </div>
    `;
}

function updateQuizScore() {
    const scoreEl = document.getElementById('quiz-score');
    if (scoreEl) {
        scoreEl.textContent = `Score: ${quizScore}/${quizQuestions.length || 0}`;
    }
}

/* ========================================
   SLIDE DECK FEATURE
   ======================================== */

let slides = [];
let currentSlideIndex = 0;

let _lastSlidesForTitle = null; // Remembers which infographic slides were built for
let _slideDeckSetupDone = false;
let _slideGenInFlight = false;
let _thumbnailRenderGen = 0;

const SLIDE_DECK_MAX_SLIDES = 120;
const SLIDE_DECK_MAX_SECTIONS = 40;
const SLIDE_DECK_MAX_BULLETS_PER_SECTION = 42;
const SLIDE_DECK_THUMB_BATCH = 36;
const SLIDE_CANVAS_WIDTH = 1600;
const SLIDE_CANVAS_HEIGHT = 900;

function syncSlideCanvasScale(frame) {
    if (!frame) return;
    const content = frame.querySelector('.slide-content');
    if (!content || !frame.clientWidth || !frame.clientHeight) return;
    const scale = Math.min(
        frame.clientWidth / SLIDE_CANVAS_WIDTH,
        frame.clientHeight / SLIDE_CANVAS_HEIGHT
    );
    content.style.setProperty('--slide-canvas-scale', String(scale));
}

function syncPreviewFrameSize(frame) {
    if (!frame || frame.closest('.presentation-mode')) return;
    const host = frame.parentElement;
    if (!host || !host.clientWidth || !host.clientHeight) return;
    const styles = getComputedStyle(host);
    const availableWidth = host.clientWidth
        - (parseFloat(styles.paddingLeft) || 0)
        - (parseFloat(styles.paddingRight) || 0);
    const availableHeight = host.clientHeight
        - (parseFloat(styles.paddingTop) || 0)
        - (parseFloat(styles.paddingBottom) || 0);
    const width = Math.min(availableWidth, availableHeight * (16 / 9));
    frame.style.width = `${width}px`;
    frame.style.height = `${width * (9 / 16)}px`;
}

function observeSlideFrame(frame) {
    if (!frame || frame.dataset.scaleObserved) return;
    frame.dataset.scaleObserved = '1';
    if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => {
            syncPreviewFrameSize(frame);
            syncSlideCanvasScale(frame);
        });
        observer.observe(frame.closest('.presentation-mode') ? frame : frame.parentElement);
        frame._slideScaleObserver = observer;
    }
    requestAnimationFrame(() => {
        syncPreviewFrameSize(frame);
        syncSlideCanvasScale(frame);
    });
}

/** Strip citation brackets without infinite recursion on circular/deep JSON. */
function safeStripReferences(val, depth = 0, seen = null) {
    const MAX_DEPTH = 32;
    if (depth > MAX_DEPTH) {
        return typeof val === 'string' ? val : (Array.isArray(val) ? [] : '');
    }
    if (typeof val === 'string') {
        return stripDisplayMarkdown(val.replace(/\[\d+(?:\s*,\s*\d+)*\]/g, ''));
    }
    if (Array.isArray(val)) {
        const cap = val.length > 600 ? val.slice(0, 600) : val;
        return cap.map(item => safeStripReferences(item, depth + 1, seen));
    }
    if (val && typeof val === 'object') {
        const tracker = seen || new WeakSet();
        if (tracker.has(val)) return '';
        tracker.add(val);
        const cleaned = {};
        for (const k of Object.keys(val)) {
            if (k === '__proto__' || k === 'constructor') continue;
            cleaned[k] = safeStripReferences(val[k], depth + 1, tracker);
        }
        return cleaned;
    }
    return val;
}

function safeGenerateSlides() {
    if (_slideGenInFlight) return;
    _slideGenInFlight = true;
    try {
        generateSlides();
    } catch (err) {
        console.error('[Slide Deck] generateSlides failed:', err);
        showSlideDeckToast(
            'Could not build slides: ' + (err && err.message ? err.message : 'Unknown error'),
            'error'
        );
    } finally {
        _slideGenInFlight = false;
    }
}

function setupSlideDeck() {
    if (_slideDeckSetupDone) return;
    _slideDeckSetupDone = true;

    const slideBtn = document.getElementById('slidedeck-btn');
    const slideModal = document.getElementById('slidedeck-modal');
    const closeBtn = document.getElementById('close-slidedeck-modal-btn');
    const generateBtn = document.getElementById('generate-slides-btn');
    const prevBtn = document.getElementById('slide-prev-btn');
    const nextBtn = document.getElementById('slide-next-btn');
    const presentBtn = document.getElementById('present-slides-btn');
    const exportBtn = document.getElementById('export-slides-btn');
    const exportPptxBtn = document.getElementById('export-slides-pptx-btn');

    if (!slideBtn || !slideModal) return;

    slideBtn.addEventListener('click', async () => {
        if (!currentInfographicData) {
            alert('Please generate an infographic first.');
            return;
        }
        slideModal.classList.add('active');
        setupClinicalImages();
        clinicalImages = currentInfographicData.clinicalImages || await loadClinicalImagesFromIDB(currentInfographicData.title);
        currentInfographicData.clinicalImages = clinicalImages;
        updateClinicalImagesGallery();
        // Auto-generate on open (or when the infographic has changed since last open)
        const title = currentInfographicData.title;
        if (slides.length === 0 || _lastSlidesForTitle !== title) {
            requestAnimationFrame(() => {
                safeGenerateSlides();
                _lastSlidesForTitle = title;
            });
        }
    });

    closeBtn?.addEventListener('click', () => slideModal.classList.remove('active'));
    slideModal.addEventListener('click', (e) => {
        if (e.target === slideModal) slideModal.classList.remove('active');
    });

    generateBtn?.addEventListener('click', () => {
        safeGenerateSlides();
        _lastSlidesForTitle = currentInfographicData?.title || null;
    });
    prevBtn?.addEventListener('click', () => navigateSlide(-1));
    nextBtn?.addEventListener('click', () => navigateSlide(1));
    presentBtn?.addEventListener('click', enterPresentationMode);
    exportBtn?.addEventListener('click', exportSlidesAsHTML);
    exportPptxBtn?.addEventListener('click', () => exportSlidesAsPPTX());
    updateSlideDeckActionButtons();
    observeSlideFrame(document.getElementById('slide-frame'));

    // Keyboard nav inside the preview modal (not in presentation mode)
    slideModal.addEventListener('keydown', (e) => {
        if (!slideModal.classList.contains('active')) return;
        if (document.getElementById('presentation-mode')) return; // Ignored while presenting
        if (e.key === 'ArrowRight') { navigateSlide(1); e.preventDefault(); }
        else if (e.key === 'ArrowLeft') { navigateSlide(-1); e.preventDefault(); }
        else if (e.key === 'f' || e.key === 'F' || e.key === 'F5') { enterPresentationMode(); e.preventDefault(); }
    });
    // Make the modal focusable so it can catch keys when clicked
    slideModal.setAttribute('tabindex', '-1');
    slideModal.addEventListener('mouseenter', () => slideModal.focus({ preventScroll: true }));
}

// ═══════════════════════════════════════════════════════════════════════
// SLIDE TEMPLATE SYSTEM
// Classifies a section (by title/type) into a specialized visual template
// with theme colors, icon, and layout hints for slide rendering.
// ═══════════════════════════════════════════════════════════════════════
const SLIDE_TEMPLATES = {
    pearls:           { key: 'pearls',           label: 'Clinical Pearls',   icon: 'stars',             accent: '#10b981', bg: 'linear-gradient(135deg,#ecfdf5 0%,#d1fae5 100%)', border: '#10b981', bullet: 'lightbulb' },
    pitfalls:         { key: 'pitfalls',         label: 'Pitfalls',          icon: 'report_problem',    accent: '#f59e0b', bg: 'linear-gradient(135deg,#fffbeb 0%,#fef3c7 100%)', border: '#f59e0b', bullet: 'warning' },
    red_flags:        { key: 'red_flags',        label: 'Red Flags',         icon: 'flag',              accent: '#dc2626', bg: 'linear-gradient(135deg,#fef2f2 0%,#fee2e2 100%)', border: '#dc2626', bullet: 'priority_high' },
    complications:    { key: 'complications',    label: 'Complications',     icon: 'warning',           accent: '#ea580c', bg: 'linear-gradient(135deg,#fff7ed 0%,#ffedd5 100%)', border: '#ea580c', bullet: 'error' },
    indications:      { key: 'indications',      label: 'Indications',       icon: 'task_alt',          accent: '#059669', bg: 'linear-gradient(135deg,#ecfdf5 0%,#a7f3d0 40%)', border: '#059669', bullet: 'check_circle' },
    contraindications:{ key: 'contraindications',label: 'Contraindications', icon: 'block',             accent: '#b91c1c', bg: 'linear-gradient(135deg,#fef2f2 0%,#fecaca 100%)', border: '#b91c1c', bullet: 'do_not_disturb_on' },
    differential:     { key: 'differential',     label: 'Differential Dx',   icon: 'account_tree',      accent: '#7c3aed', bg: 'linear-gradient(135deg,#faf5ff 0%,#e9d5ff 100%)', border: '#7c3aed', bullet: 'compare_arrows' },
    investigations:   { key: 'investigations',   label: 'Investigations',    icon: 'biotech',           accent: '#0891b2', bg: 'linear-gradient(135deg,#ecfeff 0%,#cffafe 100%)', border: '#0891b2', bullet: 'labs' },
    management:       { key: 'management',       label: 'Management',        icon: 'medical_services',  accent: '#2563eb', bg: 'linear-gradient(135deg,#eff6ff 0%,#dbeafe 100%)', border: '#2563eb', bullet: 'medication' },
    surgery:          { key: 'surgery',          label: 'Surgical',          icon: 'surgical',          accent: '#db2777', bg: 'linear-gradient(135deg,#fdf2f8 0%,#fce7f3 100%)', border: '#db2777', bullet: 'cut' },
    etiology:         { key: 'etiology',         label: 'Etiology',          icon: 'biotech',           accent: '#7c3aed', bg: 'linear-gradient(135deg,#faf5ff 0%,#ede9fe 100%)', border: '#7c3aed', bullet: 'science' },
    epidemiology:     { key: 'epidemiology',     label: 'Epidemiology',      icon: 'public',            accent: '#0e7490', bg: 'linear-gradient(135deg,#ecfeff 0%,#cffafe 100%)', border: '#0e7490', bullet: 'trending_up' },
    pathophysiology:  { key: 'pathophysiology',  label: 'Pathophysiology',   icon: 'genetics',          accent: '#7c3aed', bg: 'linear-gradient(135deg,#faf5ff 0%,#e9d5ff 100%)', border: '#7c3aed', bullet: 'bubble_chart' },
    symptoms:         { key: 'symptoms',         label: 'Symptoms',          icon: 'sick',              accent: '#f59e0b', bg: 'linear-gradient(135deg,#fffbeb 0%,#fef3c7 100%)', border: '#f59e0b', bullet: 'thermostat' },
    signs:            { key: 'signs',            label: 'Clinical Signs',    icon: 'visibility',        accent: '#2563eb', bg: 'linear-gradient(135deg,#eff6ff 0%,#dbeafe 100%)', border: '#2563eb', bullet: 'search' },
    anatomy:          { key: 'anatomy',          label: 'Anatomy',           icon: 'category', accent: '#0d9488', bg: 'linear-gradient(135deg,#f0fdfa 0%,#ccfbf1 100%)', border: '#0d9488', bullet: 'category' },
    prognosis:        { key: 'prognosis',        label: 'Prognosis',         icon: 'trending_up',       accent: '#059669', bg: 'linear-gradient(135deg,#ecfdf5 0%,#a7f3d0 100%)', border: '#059669', bullet: 'timeline' },
    framework:        { key: 'framework',        label: 'Framework',         icon: 'dashboard',         accent: '#6366f1', bg: 'linear-gradient(135deg,#eef2ff 0%,#e0e7ff 100%)', border: '#6366f1', bullet: 'hexagon' },
    mnemonic:         { key: 'mnemonic',         label: 'Mnemonic',          icon: 'psychology',        accent: '#8b5cf6', bg: 'linear-gradient(135deg,#f5f3ff 0%,#ede9fe 100%)', border: '#8b5cf6', bullet: 'bookmark' },
    default:          { key: 'default',          label: 'Key Points',        icon: 'auto_awesome',      accent: '#3b82f6', bg: 'linear-gradient(135deg,#f8fafc 0%,#f1f5f9 100%)', border: '#3b82f6', bullet: 'arrow_forward_ios' }
};

const SLIDE_TYPE_EMOJI = {
    title: '👁️', agenda: '📋', end: '🙏', section: '🔬', clinical_image: '🖼️',
    pearls: '💡', pitfalls: '⚠️', red_flags: '🚩', complications: '⛔',
    indications: '✅', contraindications: '🚫', differential: '🔀',
    investigations: '🔬', management: '💊', surgery: '🏥', etiology: '🧬',
    epidemiology: '📊', pathophysiology: '🧪', symptoms: '🤒', signs: '🔍',
    anatomy: '🦴', prognosis: '📈', framework: '🗂️', mnemonic: '🧠', default: '📌'
};

function getSlideEmoji(slide) {
    if (!slide) return '';
    if (slide.type === 'title') return SLIDE_TYPE_EMOJI.title;
    if (slide.type === 'agenda') return SLIDE_TYPE_EMOJI.agenda;
    if (slide.type === 'end') return SLIDE_TYPE_EMOJI.end;
    if (slide.type === 'clinical_image') return SLIDE_TYPE_EMOJI.clinical_image;
    const key = slide.template?.key || 'default';
    return SLIDE_TYPE_EMOJI[key] || SLIDE_TYPE_EMOJI.default;
}

function withSlideEmoji(text, slide) {
    const em = getSlideEmoji(slide);
    const t = text == null ? '' : String(text);
    if (!em || t.startsWith(em)) return t;
    return `${em} ${t}`;
}

function hexToPptxColor(hex) {
    if (typeof hex !== 'string') hex = '#3b82f6';
    return hex.replace('#', '').toUpperCase();
}

function stripHtml(s) {
    if (s == null) return '';
    return String(s).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

function pptIcon(name) {
    const map = {
        stars:'💎', report_problem:'🚧', flag:'🚩', warning:'⚠️', task_alt:'✅',
        block:'🚫', account_tree:'🔀', biotech:'🧪', medical_services:'💊',
        surgical:'🔪', public:'🌍', genetics:'🧬', sick:'🤒', visibility:'👁️',
        human_greeting_proximity:'🧍', trending_up:'📈', dashboard:'📊',
        psychology:'🧠', auto_awesome:'✨', lightbulb:'💡', priority_high:'❗',
        error:'❌', check_circle:'✅', do_not_disturb_on:'⛔', compare_arrows:'🔄',
        labs:'🧪', medication:'💊', cut:'✂️', science:'🔬', bubble_chart:'🔵',
        thermostat:'🌡️', search:'🔍', category:'📁', timeline:'⏱️', hexagon:'🔶',
        bookmark:'🔖', arrow_forward_ios:'➡️', list_alt:'📋', apps:'📱',
        table_chart:'📊', assignment:'📝', help_outline:'❓', medical_information:'🩺',
        topic:'📌', neurology:'🧠', ophthalmology:'👁️', emergency:'🚨',
        pediatrics:'👶', cardiology:'❤️', pulmonology:'🫁', gastroenterology:'🫃',
        nephrology:'🫘', endocrinology:'🫠', rheumatology:'🦴', immunology:'🛡️',
        oncology:'🎗️', dermatology:'🧴', hematology:'🩸', infectious:'🦠',
        surgery:'🔬', anatomy:'🦴', pathology:'🔬', physiology:'⚡',
        pharmacology:'💊', radiology:'🔬', obstetrics:'🤰', gynecology:'👩',
        anesthesia:'💉', microbiology:'🔬', genetics:'🧬',
        spine:'🦴', ent:'👂', dental:'🦷', allergy:'🌸', urology:'🚽',
        hepatology:'🩺', neonatology:'👶', toxicology:'☠️', palliative:'🕊️',
        sports:'🏃', occupational:'👷', environmental:'🌍', geriatrics:'👴',
        critical:'🆘', emergency_medicine:'🚑', nutrition:'🥗', preventive:'🛡️',
        epidemiology:'📊', biostatistics:'📊', reproductive:'🫄',
        musculoskeletal:'🦴', psychiatric:'🧠', mental:'🧠', behavior:'🧠',
        developmental:'🌱', growth:'🌱', genetic:'🧬', molecular:'🧬',
        cellular:'🔬', histology:'🔬', embryology:'🥚', immunopathology:'🛡️',
        neuroanatomy:'🧠', neurophysiology:'⚡', neuropathology:'🧠',
        pharmacology:'💊', pharmacokinetics:'💊', pharmacodynamics:'💊',
        therapeutics:'💊', chemotherapy:'💉', radiotherapy:'☢️',
        ophthalmoscopy:'👁️', retinoscopy:'👁️', perimetry:'👁️',
        tonometry:'👁️', fluorescein:'🟢', angiography:'🔬', oct:'👁️',
        visual_field:'👁️', slit_lamp:'🔬', fundoscopy:'👁️',
        optometry:'👓', orthoptics:'👁️', low_vision:'👓',
        cataract:'👁️', glaucoma:'👁️', retina:'👁️', cornea:'👁️',
        lens:'👁️', vitreous:'👁️', choroid:'👁️', sclera:'👁️',
        extraocular:'👁️', lacrimal:'👁️', orbit:'👁️', eyelid:'👁️',
        conjunctiva:'👁️', uvea:'👁️', optic:'👁️', visual:'👁️',
        blindness:'🦯', color_blind:'🎨', night:'🌙', photophobia:'☀️',
        diplopia:'👁️', strabismus:'👁️', nystagmus:'👁️',
        amblyopia:'👁️', presbyopia:'👓', myopia:'👓', hyperopia:'👓',
        astigmatism:'👓', contact_lens:'👓', spectacle:'👓',
        lasik:'⚡', prk:'⚡', refractive:'👓', intraocular:'👁️',
        pupil:'👁️', iris:'👁️', macula:'👁️', fovea:'👁️',
        photoreceptor:'👁️', bipolar:'👁️', ganglion:'👁️',
        horizontal:'↔️', vertical:'↕️', oblique:'↗️',
        abduction:'↔️', adduction:'↔️', elevation:'⬆️', depression:'⬇️',
        intorsion:'🔄', extorsion:'🔄', convergence:'👁️', divergence:'👁️',
        saccade:'👁️', smooth_pursuit:'👁️', vergence:'👁️',
        accommodation:'👁️', pupillary:'👁️', light_reflex:'👁️',
        near_reflex:'👁️', relative_afferent:'👁️', swinging_flashlight:'🔦',
        cover_test:'👁️', alternate_cover:'👁️', prism:'🔷',
        duction:'👁️', version:'👁️', comitance:'👁️', incomitance:'👁️',
        a_pattern:'🅰️', v_pattern:'🆚️'
    };
    if (!name || typeof name !== 'string') return '\u25C9';
    const key = name.replace(/^material-symbols-rounded\s*/i, '').replace(/\s+/g, '_').trim();
    return map[key.toLowerCase()] || map[name.toLowerCase().replace(/[_-]/g, '_')] || '\u25C9';
}

function showSlideDeckToast(message, type = 'info') {
    const modal = document.getElementById('slidedeck-modal');
    if (!modal) {
        alert(message);
        return;
    }
    let toast = modal.querySelector('.slide-deck-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.className = 'slide-deck-toast';
        modal.querySelector('.modal-content')?.appendChild(toast);
    }
    const icon = type === 'error' ? 'error' : (type === 'success' ? 'check_circle' : (type === 'warning' ? 'warning' : 'info'));
    toast.className = `slide-deck-toast slide-deck-toast--${type}`;
    toast.innerHTML = `<span class="material-symbols-rounded">${icon}</span><span>${message}</span>`;
    toast.classList.add('visible');
    clearTimeout(showSlideDeckToast._timer);
    showSlideDeckToast._timer = setTimeout(() => toast.classList.remove('visible'), 3200);
}

function showToast(message, type) {
    const existing = document.getElementById('app-toast');
    if (existing) existing.remove();
    const toast = document.createElement('div');
    toast.id = 'app-toast';
    const bg = type === 'error' ? '#991b1b' : type === 'warning' ? '#92400e' : type === 'success' ? '#065f46' : '#1e40af';
    const icon = type === 'error' ? 'error' : type === 'success' ? 'check_circle' : type === 'warning' ? 'warning' : 'info';
    toast.style.cssText = 'position:fixed;top:20px;right:20px;z-index:99999;background:' + bg + ';color:#fff;padding:14px 20px;border-radius:10px;font-size:0.9rem;font-weight:600;display:flex;align-items:center;gap:10px;box-shadow:0 8px 30px rgba(0,0,0,0.3);max-width:420px;animation:toastIn 0.3s ease-out;';
    toast.innerHTML = '<span class="material-symbols-rounded" style="font-size:1.3rem;">' + icon + '</span><span>' + message + '</span>';
    document.body.appendChild(toast);
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(function() {
        toast.style.transition = 'opacity 0.3s ease';
        toast.style.opacity = '0';
        setTimeout(function() { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 300);
    }, 3500);
}

// ── Clinical Images ──────────────────────────────────────────
let clinicalImages = [];

const WEB_CLINICAL_IMAGE_LIMIT = 6;
const WEB_PHOTO_SOURCE_PIPELINE_VERSION = 9;
const pendingPhotoRestores = new WeakMap();

function refreshPosterPhotos(data) {
    if (currentInfographicData !== data) return;
    clinicalImages = data.clinicalImages || [];
    updateRenderedSectionClinicalPhotos(data);
    renderWebClinicalImages(data);
    updateClinicalImagesGallery();
}

function restorePosterPhotos(data) {
    if (pendingPhotoRestores.has(data)) return pendingPhotoRestores.get(data);
    if (Array.isArray(data.clinicalImages)) return Promise.resolve();
    const restore = loadClinicalImagesFromIDB(data.title).then(stored => {
        const merged = new Map();
        for (const image of [...stored, ...(data.clinicalImages || [])]) {
            merged.set(image.id || image.sourceUrl || image.dataUrl || image, image);
        }
        data.clinicalImages = [...merged.values()];
        if (data.clinicalImages.length) refreshPosterPhotos(data);
    }).finally(() => pendingPhotoRestores.delete(data));
    pendingPhotoRestores.set(data, restore);
    return restore;
}
const WEB_PHOTO_EMPTY_MESSAGE = 'No strong licensed clinical or investigation match was found. Use Find missing photos to broaden the modality-aware search, or add a local image.';
const webPhotoFetchInFlight = new WeakMap();
const wikimediaClinicalSearchCache = new Map();
const institutionalClinicalSearchCache = new Map();
const openverseClinicalSearchCache = new Map();
const europePmcArticleSearchCache = new Map();
const europePmcFullTextXmlCache = new Map();
const europePmcSupplementaryArchiveCache = new Map();
const TRUSTED_OPHTHALMIC_YOUTUBE_CHANNELS = Object.freeze([
    { id: 'UCZ20vVCRAsGioM8EQ1SwshQ', name: 'National Eye Institute, NIH' },
    { id: 'UCy0K_Rd-grmLTT7dVGfF1Sg', name: 'American Academy of Ophthalmology' },
    { id: 'UCnzk0O-y6yrJkTwi3N4QXLQ', name: 'University of Iowa EyeRounds' }
]);
const TRUSTED_INSTITUTIONAL_MEDIA_PATTERN = /\b(National\s+Eye\s+Institute|National\s+Institutes\s+of\s+Health|NIH\s+Image\s+Gallery)\b/i;

function isOpenverseThumbnailProxyUrl(value) {
    try {
        const url = new URL(String(value || ''), window.location.href);
        return url.hostname.toLowerCase() === 'api.openverse.org'
            && /^\/v1\/images\/[^/]+\/thumb\/?$/i.test(url.pathname);
    } catch {
        return false;
    }
}

function getPreferredOpenverseImageUrl(item) {
    const originalUrl = normalizeCitationUrl(item?.url);
    if (originalUrl && !isOpenverseThumbnailProxyUrl(originalUrl)) return originalUrl;
    const thumbnailUrl = normalizeCitationUrl(item?.thumbnail);
    return thumbnailUrl && !isOpenverseThumbnailProxyUrl(thumbnailUrl) ? thumbnailUrl : '';
}

function hasRenderableClinicalImageUrl(image) {
    return Boolean(image?.dataUrl) && !isOpenverseThumbnailProxyUrl(image.dataUrl);
}

const FLEXIBLE_CLINICAL_IMAGE_QUERY_RULES = Object.freeze([
    { pattern: /\b(cornea\w*|kerat\w*|endothelial|descemet|corneal\s+(?:edema|oedema|haze|ulcer))\b/i, queries: ['corneal edema slit lamp', 'corneal disease clinical eye'] },
    { pattern: /\b(retina\w*|fundus|macula\w*|fovea\w*|choroid\w*|vasculitis|horv|retinal\s+(?:hemorrhage|haemorrhage|detachment))\b/i, queries: ['retinal disease fundus', 'retinal hemorrhage fundus'] },
    { pattern: /\b(glaucoma\w*|optic\s+(?:disc|disk)|intraocular\s+pressure|\biop\b|gonioscop\w*)\b/i, queries: ['glaucoma optic disc', 'gonioscopy clinical eye'] },
    { pattern: /\b(cataract\w*|phaco\w*|intraocular\s+lens|\biol\b|lens\s+opacity)\b/i, queries: ['cataract slit lamp', 'cataract surgery eye'] },
    { pattern: /\b(uveitis|hypopyon|endophthalmitis|anterior\s+chamber\s+inflammation)\b/i, queries: ['uveitis slit lamp', 'hypopyon clinical eye'] },
    { pattern: /\b(optic\s+(?:nerve|neuropath\w*)|papill\w*|aion|naion|optic\s+neuritis)\b/i, queries: ['optic disc fundus', 'optic nerve disease eye'] },
    { pattern: /\b(orbit\w*|proptosis|exophthalmos|thyroid\s+eye|orbital\s+tumou?r)\b/i, queries: ['proptosis clinical eye', 'orbital disease eye'] },
    { pattern: /\b(strabismus|squint|esotropia|exotropia|ocular\s+motility)\b/i, queries: ['strabismus clinical eye', 'ocular alignment examination'] },
    { pattern: /\b(eyelid|ptosis|entropion|ectropion|blephar\w*|chalazion)\b/i, queries: ['eyelid disease clinical', 'ptosis clinical eye'] },
    { pattern: /\b(ocular\s+trauma|open\s+globe|ruptured\s+globe|hyphema|hyphaema|corneal\s+foreign\s+body)\b/i, queries: ['ocular trauma clinical eye', 'hyphema slit lamp'] }
]);
const JOURNAL_FIGURE_MAX_BYTES = 3 * 1024 * 1024;
const TRUSTED_OPHTHALMIC_JOURNALS = Object.freeze([
    { name: 'American Journal of Ophthalmology', pattern: /\bAmerican Journal of Ophthalmology\b/i },
    { name: 'Ophthalmology', pattern: /^Ophthalmology$/i },
    { name: 'Ophthalmology Retina', pattern: /\bOphthalmology Retina\b/i },
    { name: 'Ophthalmology Glaucoma', pattern: /\bOphthalmology Glaucoma\b/i },
    { name: 'Ophthalmology Science', pattern: /\bOphthalmology Science\b/i },
    { name: 'JAMA Ophthalmology', pattern: /\bJAMA Ophthalmology\b/i },
    { name: 'Journal of Cataract and Refractive Surgery', pattern: /\bJournal of Cataract (?:and|&) Refractive Surgery\b/i },
    { name: 'British Journal of Ophthalmology', pattern: /\bBritish Journal of Ophthalmology\b/i },
    { name: 'Investigative Ophthalmology & Visual Science', pattern: /\bInvestigative Ophthalmology (?:and|&) Visual Science\b/i },
    { name: 'Retina', pattern: /^Retina$/i },
    { name: 'Cornea', pattern: /^Cornea$/i },
    { name: 'Journal of Glaucoma', pattern: /\bJournal of Glaucoma\b/i },
    { name: 'Eye', pattern: /^Eye(?: \(London, England\))?$/i }
]);
const OPHTHALMIC_IMAGING_MODALITIES = Object.freeze([
    {
        id: 'oct-macula',
        label: 'Macular OCT',
        suitability: /\b(macula\w*|fovea\w*|retina\w*|diabet\w*|amd|armd|edema|oedema|epiretinal|macular hole|central serous|cscr|vein occlusion|rvo|uveitis|choroid\w*)\b/i,
        detection: /\b((?:spectral|swept)[ -]?source\s+oct|macular\s+oct|optical coherence tomography|oct\s+(?:scan|image|b[ -]?scan))\b/i,
        query: '("optical coherence tomography" OR "macular OCT" OR "OCT scan")'
    },
    {
        id: 'oct-optic-nerve',
        label: 'Optic nerve OCT',
        suitability: /\b(glaucoma\w*|optic\s+(?:nerve|disc|disk|neuropath\w*)|papill\w*|aion|naion|neuritis|rnfl|ganglion cell|chiasm\w*)\b/i,
        detection: /\b(optic\s+(?:nerve|disc|disk).{0,30}(?:oct|tomograph)|rnfl|retinal nerve fiber layer|ganglion cell (?:complex|layer)|gcc)\b/i,
        query: '("optic nerve OCT" OR RNFL OR "ganglion cell complex")'
    },
    {
        id: 'octa',
        label: 'OCT angiography',
        suitability: /\b(octa|angiograph\w*|vascular|ischemi\w*|ischaemi\w*|neovascular\w*|cnv|diabet\w*|vein occlusion|artery occlusion|amd|glaucoma\w*|optic neuropath\w*)\b/i,
        detection: /\b(optical coherence tomography angiograph\w*|oct[ -]?a|octa)\b/i,
        query: '("optical coherence tomography angiography" OR OCTA)'
    },
    {
        id: 'ffa',
        label: 'Fluorescein angiography',
        suitability: /\b(fluorescein|ffa|angiograph\w*|retina\w*|diabet\w*|vascular|occlusion|neovascular\w*|cnv|uveitis|vasculitis|leak\w*|ischemi\w*|ischaemi\w*)\b/i,
        detection: /\b(fundus fluorescein angiograph\w*|fluorescein angiograph\w*|ffa\b|fa\s+(?:image|phase|frame))\b/i,
        query: '("fluorescein angiography" OR "fundus fluorescein angiography" OR FFA)'
    },
    {
        id: 'faf',
        label: 'Fundus autofluorescence',
        suitability: /\b(autofluorescen\w*|faf|retinal dystroph\w*|retinitis pigmentosa|stargardt|best disease|pattern dystrophy|amd|armd|geographic atrophy|rpe|choroid\w*|white dot|uveitis|macula\w*)\b/i,
        detection: /\b(fundus autofluorescen\w*|blue[ -]?light autofluorescen\w*|faf\b)\b/i,
        query: '("fundus autofluorescence" OR FAF)'
    },
    {
        id: 'slit-lamp',
        label: 'Slit-lamp photograph',
        suitability: /\b(cornea\w*|kerat\w*|conjunctiv\w*|scleri\w*|uveitis|anterior chamber|hypopyon|hyphema|hyphaema|cataract\w*|iris|pupil|pterygium|dry eye|ocular surface|contact lens)\b/i,
        detection: /\b(slit[ -]?lamp|biomicroscop\w*|anterior segment photograph\w*)\b/i,
        query: '("slit lamp" OR biomicroscopy OR "anterior segment photograph")'
    },
    {
        id: 'fundus-photo',
        label: 'Colour fundus photography',
        suitability: /\b(retina\w*|fundus|macula\w*|optic disc|optic disk|papill\w*|glaucoma\w*|diabet\w*|vascular|occlusion|retinal dystroph\w*|uveitis|choroid\w*)\b/i,
        detection: /\b(colou?r fundus photograph\w*|fundus photograph\w*|retinograph\w*|ophthalmoscop\w*)\b/i,
        query: '("fundus photography" OR retinography OR ophthalmoscopy)'
    },
    {
        id: 'icga',
        label: 'Indocyanine green angiography',
        suitability: /\b(choroid\w*|polypoidal|pcv|cnv|neovascular\w*|amd|armd|uveitis|white dot|posterior segment)\b/i,
        detection: /\b(indocyanine green angiograph\w*|icg angiograph\w*|icga\b)\b/i,
        query: '("indocyanine green angiography" OR ICGA)'
    },
    {
        id: 'ocular-ultrasound',
        label: 'B-scan ocular ultrasound',
        suitability: /\b(b[ -]?scan|ultrasound|ultrasonograph\w*|opaque media|vitreous hemorrhage|haemorrhage|retinal detachment|choroidal detachment|posterior scleritis|tumou?r|mass|endophthalmitis|foreign body)\b/i,
        detection: /\b(b[ -]?scan(?: ocular)? (?:ultrasound|ultrasonograph\w*)|ocular ultrasonograph\w*|ocular ultrasound|echograph\w*)\b/i,
        query: '("ocular B-scan" OR "ocular ultrasound" OR echography)'
    },
    {
        id: 'anterior-segment-imaging',
        label: 'AS-OCT / UBM',
        suitability: /\b(anterior segment|angle closure|gonioscop\w*|iris|ciliary body|cornea\w*|kerat\w*|glaucoma\w*|lens|sulcus|zonul\w*|ubm|as[ -]?oct)\b/i,
        detection: /\b(anterior segment optical coherence tomography|as[ -]?oct|ultrasound biomicroscop\w*|ubm\b)\b/i,
        query: '("anterior segment OCT" OR AS-OCT OR "ultrasound biomicroscopy" OR UBM)'
    },
    {
        id: 'corneal-topography',
        label: 'Corneal topography / tomography',
        suitability: /\b(cornea\w*|keratoconus|ectasia|refractive|lasik|smile|prk|astigmatis\w*|pachymetr\w*|pellucid)\b/i,
        detection: /\b(corneal (?:topograph\w*|tomograph\w*|pachymetr\w*)|scheimpflug|pentacam|keratograph\w*)\b/i,
        query: '("corneal topography" OR "corneal tomography" OR Pentacam OR Scheimpflug)'
    },
    {
        id: 'visual-field',
        label: 'Visual field / perimetry',
        suitability: /\b(glaucoma\w*|optic neuropath\w*|chiasm\w*|neuro[ -]?ophthalm\w*|visual field|perimetr\w*|hemianop\w*|scotoma\w*)\b/i,
        detection: /\b(visual field|automated perimetr\w*|static perimetr\w*|kinetic perimetr\w*|humphrey field|goldmann field)\b/i,
        query: '("visual field" OR perimetry OR "Humphrey field")'
    },
    {
        id: 'orbital-neuroimaging',
        label: 'Orbital CT / MRI',
        suitability: /\b(orbit\w*|proptosis|optic nerve|optic neuritis|chiasm\w*|tumou?r|mass|trauma|fracture|thyroid eye|neuro[ -]?ophthalm\w*)\b/i,
        detection: /\b(orbital (?:ct|mri|computed tomography|magnetic resonance)|ct (?:orbit|scan)|mri (?:orbit|brain)|neuroimaging)\b/i,
        query: '("orbital CT" OR "orbital MRI" OR neuroimaging)'
    },
    {
        id: 'histopathology',
        label: 'Ophthalmic histopathology',
        suitability: /\b(histolog\w*|patholog\w*|biopsy|tumou?r|neoplasm|melanoma|retinoblastoma|lymphoma|inflammation|infection|dystroph\w*)\b/i,
        detection: /\b(histopatholog\w*|histolog\w*|micrograph\w*|hematoxylin|haematoxylin|h&e\b|immunohistochem\w*)\b/i,
        query: '(histopathology OR histology OR micrograph)'
    }
]);

function cleanWebImageMetadata(value) {
    const source = String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (typeof document === 'undefined') return source;
    const node = document.createElement('textarea');
    node.innerHTML = source;
    return (node.value || source).trim();
}

function getClinicalImageSearchTopic(data) {
    const title = String(data?.title || '').trim();
    const originalTopic = String(data?.generationPrompt || '').split(/===\s*REFERENCE MATERIALS\s*===/i)[0].trim();
    const conciseTopic = originalTopic.length <= 220 && originalTopic.split(/\n/).length <= 4 ? originalTopic : '';
    return (conciseTopic || title || 'ophthalmology').replace(/\s+/g, ' ').slice(0, 180);
}

// Metadata gate for web photos. Search-engine rank alone is not sufficient:
// words such as "globe", "disc", "lens", or "eye" frequently return maps,
// book scans, animals, cosmetics, and unrelated artwork.
const OPHTHALMIC_IMAGE_STRONG_PATTERN = /\b(ophthalm\w*|retina\w*|fundus|fundoscopy|macula\w*|fovea\w*|cornea\w*|sclera\w*|conjunctiv\w*|uvea\w*|uveitis|choroid\w*|vitre\w*|kerat\w*|cataract\w*|glaucoma\w*|retinopath\w*|optic\s+(disc|disk|nerve)|papill(edema|oedema|itis)|strabismus|amblyopia|nystagmus|anisocoria|hyphema|hyphaema|endophthalmitis|proptosis|exophthalmos|pterygium|chalazion|blepharitis|dacry\w*|ophthalmoplegia|open\s+globe|globe\s+rupture|ruptured\s+globe|intraocular|gonioscop\w*|tonometr\w*|slit[ -]?lamp|optical\s+coherence\s+tomography|ocular\s+(?:ultrasound|ultrasonograph\w*)|b[ -]?scan|fundus\s+autofluorescen\w*|indocyanine\s+green\s+angiograph\w*|corneal\s+(?:topograph\w*|tomograph\w*)|visual\s+field|perimetr\w*|orbital\s+(?:ct|mri)|ultrasound\s+biomicroscop\w*)\b/gi;
const OPHTHALMIC_IMAGE_CONTEXT_PATTERN = /\b(eye|eyes|eyelid|eyelids|ocular|orbital|orbit|lacrimal|pupil|pupillary|iris|visual\s+field|vision)\b/gi;
const CLINICAL_IMAGE_PATTERN = /\b(clinical|patient|disease|disorder|pathology|lesion|infection|inflammation|ulcer|trauma|injury|rupture|laceration|hemorrhage|haemorrhage|edema|oedema|detachment|surgery|surgical|procedure|examination|imaging|scan|radiograph|ultrasound|histology|microscopy|angiography)\b/gi;
const NON_PHOTO_IMAGE_PATTERN = /\b(icon|logo|flag|map|diagram|chart|graph|plot|box[ -]?plot|box\s+represents\s+the\s+iqr|error\s+bar|algorithm|decision\s+tree|flowchart|flow\s+diagram|forest\s+plot|kaplan[ -]?meier|confusion\s+matrix|receiver\s+operating|schematic|illustration|drawing|painting|artwork|cartoon|anime|simulation|statue|sculpture|book|bookplate|book plate|page\s+\d+|plate\s+\d+|treatise|atlas|manuscript|poster|infographic|blausen)\b/i;
const NON_HUMAN_IMAGE_PATTERN = /\b(canine|dog|dogs|feline|cat|cats|horse|horses|cow|cattle|rabbit|rabbits|mouse|mice|rat|rats|bird|birds|fish|animal|animals|veterinary|zoolog\w*)\b/i;
const GENERIC_EYE_NOISE_PATTERN = /\b(eye\s+of\s+(the\s+)?storm|eye\s+of\s+horus|evil\s+eye|makeup|mascara|eyelash|eyelashes|eyebrow|fashion|beauty|beautiful|portrait|selfie|stock\s+photo|cosplay|toy|doll|jewelry|jewellery)\b/i;
const JOURNAL_CLINICAL_FIGURE_PATTERN = /\b(photograph|photo|image|imaging|fundus|fundoscopy|ophthalmoscop\w*|slit[ -]?lamp|optical\s+coherence\s+tomography|oct[ -]?a|\bOCT\b|angiograph\w*|fluorescein|indocyanine|fundus\s+autofluorescen\w*|\bFAF\b|microscop\w*|histolog\w*|ultrasound|ultrasonograph\w*|echograph\w*|biomicroscop\w*|topograph\w*|tomograph\w*|pachymetr\w*|visual\s+field|perimetr\w*|gonioscop\w*|orbital\s+(?:ct|mri)|surgery|surgical|procedure|examination|clinical\s+appearance|preoperative|postoperative)\b/i;
const SCIENTIFIC_CLINICAL_VISUAL_PATTERN = /\b(slit[ -]?lamp|fundus|fundoscopy|ophthalmoscop\w*|optical\s+coherence\s+tomography|oct[ -]?a|\bOCT\b|angiograph\w*|fluorescein|indocyanine|autofluorescen\w*|\bFAF\b|ultrasound|ultrasonograph\w*|echograph\w*|biomicroscop\w*|topograph\w*|tomograph\w*|pachymetr\w*|visual\s+field|perimetr\w*|gonioscop\w*|orbital\s+(?:ct|mri)|histolog\w*|microscop\w*|patholog\w*|clinical\s+appearance|clinical\s+photograph|examination|preoperative|postoperative|intraoperative|operative\s+field|surgery|surgical\s+(?:field|procedure|technique)|lesion|ulcer|erosion|opacity|haze|edema|oedema|hemorrhage|haemorrhage|exudate|drusen|detachment|tear|rupture|laceration|infection|inflammation|hypopyon|hyphema|hyphaema|neovascular\w*|tumou?r|mass|proptosis|ptosis|strabismus|cataract|keratitis|retinopathy|uveitis|glaucoma)\b/i;
const NON_CLINICAL_OPHTHALMOLOGY_CONTEXT_PATTERN = /\b(hospital|clinic\s+(?:building|entrance|staff)|ophthalmologist|doctor|physician|resident|team|training|simulator|conference|meeting|award|recognition|historical|marker|portrait|headshot|logo|equipment\s+display)\b/i;
const THIRD_PARTY_FIGURE_RIGHTS_PATTERN = /\b(reproduced|adapted|reprinted|copyright(?:ed)?|all\s+rights\s+reserved|used\s+with\s+permission|courtesy\s+of)\b/i;
const YOUTUBE_NON_VISUAL_PATTERN = /\b(podcast|interview|webinar|lecture|panel|conference|meeting|keynote|journal\s+club|question\s+and\s+answer|Q&A)\b/i;
const CLINICAL_IMAGE_TOPIC_STOPWORDS = new Set([
    'about', 'absolute', 'advanced', 'algorithm', 'approach', 'assessment', 'based', 'cause', 'causes', 'classification', 'clinical',
    'complication', 'complications', 'critical', 'definition', 'demographic', 'demographics', 'diagnosis', 'diagnostic',
    'differential', 'disease', 'emergency', 'epidemiology', 'etiological', 'etiology', 'evidence', 'facts', 'feature',
    'examination', 'features', 'finding', 'findings', 'grade', 'grading', 'guide', 'guideline', 'guidelines', 'high', 'infographic', 'investigation',
    'investigations', 'landmark', 'management', 'master', 'matrix', 'mechanism', 'mechanisms', 'ocular', 'ophthalmic',
    'ophthalmology', 'overview', 'pathognomonic', 'photo', 'photograph', 'profile', 'profiles',
    'pathophysiology', 'patient', 'presentation', 'prognosis', 'protocol', 'purpose', 'recent', 'risk', 'risks',
    'section', 'severity', 'sign', 'signs', 'staging', 'step', 'studies', 'study', 'subtle', 'subtype', 'subtypes',
    'summary', 'table', 'technique', 'terminology', 'treatment', 'trial', 'trials', 'value', 'workup'
]);

function normalizeClinicalImageSearchText(value) {
    return cleanWebImageMetadata(value)
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_/\\-]+/g, ' ')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function stemClinicalImageToken(value) {
    let token = String(value || '').toLowerCase();
    if (token.endsWith('ies') && token.length > 5) token = `${token.slice(0, -3)}y`;
    else if (token.endsWith('ing') && token.length > 6) token = token.slice(0, -3);
    else if (token.endsWith('ed') && token.length > 5) token = token.slice(0, -2);
    else if (token.endsWith('es') && token.length > 5) token = token.slice(0, -2);
    else if (token.endsWith('s') && token.length > 4) token = token.slice(0, -1);
    if (token.endsWith('e') && token.length > 5) token = token.slice(0, -1);
    return token;
}

function getClinicalImageTopicTokens(topic) {
    const normalized = normalizeClinicalImageSearchText(topic);
    return [...new Set(normalized.split(/\s+/)
        .filter(token => token.length >= 3 && !CLINICAL_IMAGE_TOPIC_STOPWORDS.has(token))
        .map(stemClinicalImageToken)
        .filter(token => token.length >= 3))];
}

function flattenClinicalSectionContent(value, depth = 0) {
    if (value == null || depth > 3) return [];
    if (typeof value === 'string' || typeof value === 'number') return [String(value)];
    if (Array.isArray(value)) return value.flatMap(item => flattenClinicalSectionContent(item, depth + 1));
    if (typeof value === 'object') return Object.entries(value)
        .filter(([key]) => !/^(references?|citation|url|source)$/i.test(key))
        .flatMap(([key, item]) => [key, ...flattenClinicalSectionContent(item, depth + 1)]);
    return [];
}

function getClinicalSectionVisualContext(section, baseTopic = '') {
    const sectionText = cleanWebImageMetadata([
        section?.title,
        section?.type,
        ...flattenClinicalSectionContent(section?.content)
    ].filter(Boolean).join(' ')).slice(0, 1400);
    const combined = `${baseTopic} ${sectionText}`.replace(/\s+/g, ' ').trim();
    const explicitlyDetectedModalities = OPHTHALMIC_IMAGING_MODALITIES.filter(modality => modality.detection.test(sectionText));
    const investigationIntent = /\b(investigat\w*|diagnos\w*|imaging|scan|work[ -]?up|interpret\w*|test|assessment)\b/i.test(sectionText)
        || explicitlyDetectedModalities.length > 0;
    const modalities = explicitlyDetectedModalities.length
        ? explicitlyDetectedModalities
        : (investigationIntent ? getSuitableOphthalmicImagingModalities(combined) : []);
    const operativeIntent = /\b(surg\w*|operative|procedure|technique|intraoperative|postoperative|preoperative)\b/i.test(sectionText);
    const pathologyIntent = /\b(histolog\w*|patholog\w*|biopsy|cytolog\w*|microscop\w*)\b/i.test(sectionText);
    const clinicalPhotoIntent = /\b(signs?|presentation|appearance|examination|lesion|ulcer|opacity|edema|oedema|hemorrhage|haemorrhage|mass|proptosis|ptosis|strabismus)\b/i.test(sectionText);
    const suffix = modalities.length
        ? modalities.map(modality => modality.label).join(' ')
        : pathologyIntent ? 'ophthalmic histopathology micrograph'
            : operativeIntent ? 'ophthalmic surgery intraoperative clinical photograph'
                : investigationIntent ? 'ophthalmic diagnostic investigation imaging scan'
                    : clinicalPhotoIntent ? 'clinical ophthalmology photograph examination finding'
                        : 'clinical ophthalmology photograph';
    return {
        text: sectionText,
        query: `${baseTopic} ${sectionText} ${suffix}`.replace(/\s+/g, ' ').trim().slice(0, 320),
        modalities,
        investigationIntent,
        operativeIntent,
        pathologyIntent,
        clinicalPhotoIntent
    };
}

function isCandidateSuitableForSectionContext(image, context) {
    if (!context) return true;
    const metadata = [image?.alt, image?.description, image?.searchMetadata, image?.categories]
        .map(cleanWebImageMetadata).filter(Boolean).join(' ');
    const detected = new Set([...(image?.imagingModalities || []), ...detectOphthalmicImagingModalities(metadata)]);
    const requested = context.modalities.map(modality => modality.label);
    if (requested.length && !requested.some(modality => detected.has(modality))) return false;
    if (context.pathologyIntent && !/\b(histopatholog\w*|histolog\w*|micrograph\w*|microscop\w*|immunohistochem\w*)\b/i.test(metadata)) return false;
    if (context.operativeIntent && !requested.length
        && !/\b(intraoperative|operative\s+field|surgical\s+(?:photograph|procedure|technique)|surgery)\b/i.test(metadata)) return false;
    if (context.investigationIntent && !requested.length
        && !detectOphthalmicImagingModalities(metadata).length
        && !/\b(imaging|scan|angiograph\w*|ultrasound|topograph\w*|tomograph\w*|perimetr\w*|histolog\w*|gonioscop\w*)\b/i.test(metadata)) return false;
    return true;
}

function getTrustedOphthalmicJournal(journalTitle) {
    const title = cleanWebImageMetadata(journalTitle);
    return TRUSTED_OPHTHALMIC_JOURNALS.find(journal => journal.pattern.test(title)) || null;
}

function getSuitableOphthalmicImagingModalities(topic) {
    const normalized = cleanWebImageMetadata(topic);
    return OPHTHALMIC_IMAGING_MODALITIES.filter(modality =>
        modality.suitability.test(normalized) || modality.detection.test(normalized)
    );
}

function detectOphthalmicImagingModalities(value) {
    const metadata = cleanWebImageMetadata(value);
    return OPHTHALMIC_IMAGING_MODALITIES
        .filter(modality => modality.detection.test(metadata))
        .map(modality => modality.label);
}

function buildTrustedJournalEuropePmcClause() {
    return TRUSTED_OPHTHALMIC_JOURNALS
        .map(journal => `JOURNAL:"${journal.name.replace(/"/g, '')}"`)
        .join(' OR ');
}

function buildEuropePmcClinicalFigureQueries(topic) {
    const normalizedTopic = cleanWebImageMetadata(topic).replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
    const modalities = getSuitableOphthalmicImagingModalities(normalizedTopic);
    const imagingClause = modalities.map(modality => modality.query).join(' OR ');
    const journalClause = buildTrustedJournalEuropePmcClause();
    const filters = 'OPEN_ACCESS:Y AND HAS_FT:Y';
    const topicClause = `(${normalizedTopic || 'ophthalmology'})`;
    return {
        modalities,
        queries: [
            `${topicClause}${imagingClause ? ` AND (${imagingClause})` : ''} AND (${journalClause}) AND ${filters}`,
            `${topicClause}${imagingClause ? ` AND (${imagingClause})` : ''} AND ${filters}`,
            `${topicClause} AND (${journalClause}) AND ${filters}`,
            `${topicClause} AND ${filters}`
        ]
    };
}

function scoreClinicalImageRelevance(image, topic) {
    const metadata = normalizeClinicalImageSearchText([
        image?.alt,
        image?.searchMetadata,
        image?.description,
        image?.categories
    ].filter(Boolean).join(' '));
    const hardRejected = !metadata || NON_PHOTO_IMAGE_PATTERN.test(metadata) || NON_HUMAN_IMAGE_PATTERN.test(metadata);
    const strongMatches = new Set(metadata.match(OPHTHALMIC_IMAGE_STRONG_PATTERN) || []).size;
    const contextMatches = new Set(metadata.match(OPHTHALMIC_IMAGE_CONTEXT_PATTERN) || []).size;
    const clinicalMatches = new Set(metadata.match(CLINICAL_IMAGE_PATTERN) || []).size;
    const topicTokens = getClinicalImageTopicTokens(topic);
    const candidateTokenList = metadata.split(/\s+/).map(stemClinicalImageToken).filter(Boolean);
    const candidateTokens = new Set(candidateTokenList);
    const topicMatches = topicTokens.filter(topicToken => [...candidateTokens].some(candidateToken =>
        candidateToken === topicToken
        || (topicToken.length >= 4 && candidateToken.startsWith(topicToken))
        || (candidateToken.length >= 4 && topicToken.startsWith(candidateToken))
    ));
    const hasOphthalmicAnchor = strongMatches > 0 || (contextMatches > 0 && clinicalMatches > 0);
    const hasTopicMatch = topicTokens.length === 0 || topicMatches.length > 0;
    const negatedTopicMatch = topicTokens.some(topicToken => candidateTokenList.some((candidateToken, index) => {
        const tokenMatches = candidateToken === topicToken
            || (topicToken.length >= 4 && candidateToken.startsWith(topicToken))
            || (candidateToken.length >= 4 && topicToken.startsWith(candidateToken));
        if (!tokenMatches) return false;
        const prefix = candidateTokenList.slice(Math.max(0, index - 4), index);
        return prefix.includes('without')
            || prefix.includes('absenc')
            || prefix.includes('negative')
            || prefix.includes('no');
    }));
    const genericNoise = GENERIC_EYE_NOISE_PATTERN.test(metadata) && !(strongMatches > 0 && clinicalMatches > 0);
    const requestedModalities = getSuitableOphthalmicImagingModalities(topic).map(modality => modality.label);
    const detectedModalities = image?.imagingModalities || detectOphthalmicImagingModalities(metadata);
    const modalityMatches = detectedModalities.filter(modality => requestedModalities.includes(modality));
    const trustedJournalBoost = image?.trustedJournal ? 10 : 0;
    const journalFigureBoost = image?.journalFigure ? 4 : 0;
    const modalityBoost = modalityMatches.length * 6;
    const score = strongMatches * 5 + contextMatches * 2 + clinicalMatches * 2 + topicMatches.length * 4
        + trustedJournalBoost + journalFigureBoost + modalityBoost;
    const minimumScore = topicTokens.length ? 7 : 5;
    return {
        accepted: !hardRejected && !genericNoise && !negatedTopicMatch && hasOphthalmicAnchor && hasTopicMatch && score >= minimumScore,
        score,
        topicMatches,
        topicTokenCount: topicTokens.length,
        strongMatches,
        contextMatches,
        clinicalMatches,
        modalityMatches
    };
}

function isRelevantOphthalmicImage(image, topic) {
    return scoreClinicalImageRelevance(image, topic).accepted;
}

function isScientificClinicalOphthalmicImage(image) {
    const metadata = [
        image?.alt, image?.description, image?.searchMetadata, image?.categories,
        image?.source, image?.provider
    ].map(cleanWebImageMetadata).filter(Boolean).join(' ');
    const explicitClinicalVisual = SCIENTIFIC_CLINICAL_VISUAL_PATTERN.test(metadata)
        || detectOphthalmicImagingModalities(metadata).length > 0;
    if (!explicitClinicalVisual) return false;
    if (NON_CLINICAL_OPHTHALMOLOGY_CONTEXT_PATTERN.test(metadata)
        && !/\b(slit[ -]?lamp|fundus|ophthalmoscop\w*|examination|imaging|scan|tomograph\w*|angiograph\w*|histolog\w*|microscop\w*|patholog\w*|lesion|ulcer|edema|oedema|hemorrhage|haemorrhage|detachment|rupture|preoperative|postoperative|intraoperative|operative\s+field)\b/i.test(metadata)) {
        return false;
    }
    return true;
}

function isRelevantOphthalmicStoredImage(image, data) {
    if (!image?.webSource) return true;
    const topic = [data?.title, image?.sectionTitle, image?.searchQuery].filter(Boolean).join(' ');
    return isScientificClinicalOphthalmicImage(image) && isRelevantOphthalmicImage(image, topic);
}

function isImageRelevantToSection(image, sectionTitle) {
    const sectionScore = scoreClinicalImageRelevance(image, sectionTitle || '');
    return sectionScore.topicTokenCount === 0 || sectionScore.topicMatches.length > 0;
}

function getFlexibleClinicalImageQueries(context) {
    const text = cleanWebImageMetadata(context);
    const queries = FLEXIBLE_CLINICAL_IMAGE_QUERY_RULES
        .filter(rule => rule.pattern.test(text))
        .flatMap(rule => rule.queries);
    if (!queries.length) {
        const directTokens = getClinicalImageTopicTokens(text).slice(0, 4);
        if (directTokens.length) queries.push(`${directTokens.join(' ')} clinical eye`);
    }
    return [...new Set(queries.map(query => query.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 4);
}

function formatOpenverseLicense(item) {
    const slug = String(item?.license || '').toLowerCase();
    const version = String(item?.license_version || '').trim();
    const label = slug === 'pdm' ? 'Public Domain Mark'
        : slug === 'cc0' ? 'CC0'
            : slug === 'by-sa' ? 'CC BY-SA'
                : slug === 'by' ? 'CC BY'
                    : slug.toUpperCase();
    return [label, version && version.toUpperCase() !== 'N/A' ? version : ''].filter(Boolean).join(' ');
}

async function searchOpenverseClinicalImages(topic, limit = WEB_CLINICAL_IMAGE_LIMIT) {
    const params = new URLSearchParams({
        q: cleanWebImageMetadata(topic).slice(0, 180),
        license: 'cc0,pdm,by,by-sa',
        page_size: String(Math.min(20, Math.max(10, limit * 2))),
        mature: 'false'
    });
    const searchResult = await getCachedClinicalImageResource(openverseClinicalSearchCache, params.toString(), 30, async () => {
        const response = await fetch(`https://api.openverse.org/v1/images/?${params.toString()}`, { signal: globalThis.AbortSignal?.timeout?.(8000) });
        if (!response.ok) throw new Error(`Openverse returned ${response.status}`);
        return response.json();
    });
    const allowedLicenses = new Set(['cc0', 'pdm', 'by', 'by-sa']);
    const seen = new Set();
    return (searchResult?.results || []).map(item => {
        const tags = (item?.tags || []).map(tag => cleanWebImageMetadata(tag?.name || tag)).filter(Boolean);
        const description = cleanWebImageMetadata(item?.meta_data?.description || item?.description);
        const sourceName = cleanWebImageMetadata(item?.source || item?.provider || 'open media');
        const image = {
            id: `openverse_${item?.id || item?.foreign_identifier || item?.thumbnail}`,
            openverseId: String(item?.id || ''),
            alt: cleanWebImageMetadata(item?.title) || `Clinical ophthalmic image from ${sourceName}`,
            // Openverse's /thumb proxy intermittently returns 500. Prefer the
            // stable, licensed original asset exposed by the same API record.
            dataUrl: getPreferredOpenverseImageUrl(item),
            sourceUrl: normalizeCitationUrl(item?.foreign_landing_url || item?.detail_url),
            source: `Openverse · ${sourceName}`,
            provider: 'Openverse open-license index',
            license: formatOpenverseLicense(item),
            licenseUrl: normalizeCitationUrl(item?.license_url),
            attribution: cleanWebImageMetadata(item?.creator),
            description,
            categories: tags.join(' '),
            searchMetadata: [item?.title, description, tags.join(' '), sourceName]
                .map(cleanWebImageMetadata).filter(Boolean).join(' '),
            width: Number(item?.width) || 0,
            height: Number(item?.height) || 0,
            openverseIndexed: true,
            webSource: true
        };
        const relevance = scoreClinicalImageRelevance(image, topic);
        return {
            ...image,
            originalLicenseSlug: String(item?.license || '').toLowerCase(),
            relevanceScore: relevance.score + 1,
            relevanceSignals: relevance.topicMatches
        };
    }).filter(image => {
        if (!allowedLicenses.has(image.originalLicenseSlug) || !image.dataUrl || !image.sourceUrl) return false;
        const ratio = image.width && image.height ? image.width / image.height : 1;
        if ((image.width && image.height && Math.min(image.width, image.height) < 240) || ratio < 0.4 || ratio > 2.8) return false;
        if (!isScientificClinicalOphthalmicImage(image)) return false;
        if (!isRelevantOphthalmicImage(image, topic)) return false;
        const key = image.sourceUrl || image.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }).sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0)).slice(0, limit);
}

async function searchFlexibleClinicalImages(context, limit = 18) {
    const queries = getFlexibleClinicalImageQueries(context);
    if (!queries.length) return [];
    const requests = queries.flatMap(query => [
        searchWikimediaClinicalImages(query, Math.max(6, Math.ceil(limit / queries.length))),
        searchOpenverseClinicalImages(query, Math.max(6, Math.ceil(limit / queries.length)))
    ]);
    const results = await Promise.allSettled(requests);
    const images = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
    const unique = new Map();
    images.forEach(image => {
        const matchingQuery = queries.find(query => isRelevantOphthalmicImage(image, query)) || queries[0];
        const key = image.sourceUrl || image.id;
        if (key && !unique.has(key)) {
            unique.set(key, {
                ...image,
                relatedClinicalContext: true,
                flexibleSearchQuery: matchingQuery,
                searchQuery: matchingQuery
            });
        }
    });
    return [...unique.values()]
        .sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0))
        .slice(0, limit);
}

function isFlexibleImageSuitableForSection(image, sectionTitle, visualContext = null) {
    if (!isCandidateSuitableForSectionContext(image, visualContext)) return false;
    if (isImageRelevantToSection(image, visualContext?.text || sectionTitle)) return true;
    if (!image?.relatedClinicalContext) return false;
    const sectionTokens = getClinicalImageTopicTokens(visualContext?.text || sectionTitle || '');
    if (!sectionTokens.length) return true;
    const flexibleTokens = new Set(getClinicalImageTopicTokens(image.flexibleSearchQuery || ''));
    return sectionTokens.some(token => flexibleTokens.has(token));
}

async function searchWikimediaClinicalImages(topic, limit = WEB_CLINICAL_IMAGE_LIMIT) {
    const retinalTopic = /retina|retinal|macula|macular|fundus|optic disc|papill|choroid|vitre/i.test(topic);
    const query = `${topic} ${retinalTopic ? 'fundus' : 'eye'}`.trim();
    const params = new URLSearchParams({
        action: 'query',
        format: 'json',
        origin: '*',
        generator: 'search',
        gsrsearch: query,
        gsrnamespace: '6',
        gsrlimit: String(Math.min(50, Math.max(20, limit * 5))),
        prop: 'imageinfo|info',
        inprop: 'url',
        iiprop: 'url|extmetadata|mime|size',
        iiurlwidth: '1000'
    });
    const searchResult = await getCachedClinicalImageResource(wikimediaClinicalSearchCache, params.toString(), 40, async () => {
        const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, { signal: globalThis.AbortSignal?.timeout?.(8000) });
        if (!response.ok) throw new Error(`Wikimedia Commons returned ${response.status}`);
        return response.json();
    });
    const pages = Object.values(searchResult?.query?.pages || {});
    const seen = new Set();
    return pages.map(page => {
        const info = page?.imageinfo?.[0] || {};
        const imageUrl = normalizeCitationUrl(info.thumburl || info.url);
        const pageUrl = normalizeCitationUrl(page.fullurl || info.descriptionurl);
        const alt = String(page.title || 'Clinical ophthalmic image').replace(/^File:/i, '').replace(/[_-]+/g, ' ').trim();
        const metadata = info.extmetadata || {};
        const image = {
            id: `wikimedia_${page.pageid || alt}`,
            alt,
            dataUrl: imageUrl,
            fallbackUrl: normalizeCitationUrl(info.url),
            sourceUrl: pageUrl,
            source: 'Wikimedia Commons',
            mimeType: info.mime || '',
            license: cleanWebImageMetadata(metadata.LicenseShortName?.value || metadata.UsageTerms?.value),
            attribution: cleanWebImageMetadata(metadata.Artist?.value),
            searchMetadata: [metadata.ImageDescription?.value, metadata.ObjectName?.value, metadata.Categories?.value]
                .map(cleanWebImageMetadata).filter(Boolean).join(' '),
            width: Number(info.width) || 0,
            height: Number(info.height) || 0,
            webSource: true
        };
        const relevance = scoreClinicalImageRelevance(image, topic);
        return { ...image, relevanceScore: relevance.score, relevanceSignals: relevance.topicMatches };
    }).filter(image => {
        const ratio = image.width && image.height ? image.width / image.height : 1;
        if (!image.dataUrl || !image.sourceUrl || !/^image\/(jpeg|png|webp)$/i.test(image.mimeType)) return false;
        if ((image.width && image.height && Math.min(image.width, image.height) < 240) || ratio < 0.4 || ratio > 2.8) return false;
        if (!isScientificClinicalOphthalmicImage(image)) return false;
        if (!isRelevantOphthalmicImage(image, topic)) return false;
        if (seen.has(image.id)) return false;
        seen.add(image.id);
        return true;
    }).sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0)).slice(0, limit);
}

async function searchTrustedInstitutionalClinicalImages(topic, limit = WEB_CLINICAL_IMAGE_LIMIT) {
    const params = new URLSearchParams({
        action: 'query',
        format: 'json',
        origin: '*',
        generator: 'search',
        gsrsearch: `${topic} National Eye Institute`.replace(/\s+/g, ' ').trim().slice(0, 200),
        gsrnamespace: '6',
        gsrlimit: String(Math.min(50, Math.max(20, limit * 5))),
        prop: 'imageinfo|info',
        inprop: 'url',
        iiprop: 'url|extmetadata|mime|size',
        iiurlwidth: '1000'
    });
    const searchResult = await getCachedClinicalImageResource(institutionalClinicalSearchCache, params.toString(), 40, async () => {
        const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, { signal: globalThis.AbortSignal?.timeout?.(8000) });
        if (!response.ok) throw new Error(`Wikimedia institutional search returned ${response.status}`);
        return response.json();
    });
    const pages = Object.values(searchResult?.query?.pages || {});
    const seen = new Set();
    return pages.map(page => {
        const info = page?.imageinfo?.[0] || {};
        const metadata = info.extmetadata || {};
        const institutionalMetadata = [
            metadata.Artist?.value,
            metadata.Credit?.value,
            metadata.Attribution?.value,
            metadata.Institution?.value,
            metadata.ImageDescription?.value
        ].map(cleanWebImageMetadata).filter(Boolean).join(' ');
        if (!TRUSTED_INSTITUTIONAL_MEDIA_PATTERN.test(institutionalMetadata)) return null;
        const alt = String(page.title || 'Institutional ophthalmic image').replace(/^File:/i, '').replace(/[_-]+/g, ' ').trim();
        const image = {
            id: `institution_wikimedia_${page.pageid || alt}`,
            alt,
            dataUrl: normalizeCitationUrl(info.thumburl || info.url),
            sourceUrl: normalizeCitationUrl(page.fullurl || info.descriptionurl),
            source: 'NIH/NEI media via Wikimedia Commons',
            provider: 'Trusted ophthalmic institution',
            mimeType: info.mime || '',
            license: cleanWebImageMetadata(metadata.LicenseShortName?.value || metadata.UsageTerms?.value),
            licenseUrl: normalizeCitationUrl(metadata.LicenseUrl?.value),
            attribution: cleanWebImageMetadata(metadata.Artist?.value || metadata.Credit?.value || 'National Eye Institute'),
            searchMetadata: [metadata.ImageDescription?.value, metadata.ObjectName?.value, metadata.Categories?.value, institutionalMetadata]
                .map(cleanWebImageMetadata).filter(Boolean).join(' '),
            width: Number(info.width) || 0,
            height: Number(info.height) || 0,
            verifiedInstitutionalSource: true,
            webSource: true
        };
        const relevance = scoreClinicalImageRelevance(image, topic);
        return { ...image, relevanceScore: relevance.score + 2, relevanceSignals: relevance.topicMatches };
    }).filter(image => {
        if (!image?.dataUrl || !image?.sourceUrl || !/^image\/(jpeg|png|webp)$/i.test(image.mimeType)) return false;
        const ratio = image.width && image.height ? image.width / image.height : 1;
        if ((image.width && image.height && Math.min(image.width, image.height) < 240) || ratio < 0.4 || ratio > 2.8) return false;
        if (!isScientificClinicalOphthalmicImage(image)) return false;
        if (!isRelevantOphthalmicImage(image, topic)) return false;
        if (seen.has(image.id)) return false;
        seen.add(image.id);
        return true;
    }).sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0)).slice(0, limit);
}

function getXmlElementTextByLocalName(root, localName) {
    return [...(root?.getElementsByTagName('*') || [])]
        .filter(node => node.localName === localName)
        .map(node => cleanWebImageMetadata(node.textContent))
        .find(Boolean) || '';
}

function getEuropePmcFigureLicense(xml) {
    const licenseNode = xml.querySelector('license');
    if (!licenseNode) return null;
    const licenseText = cleanWebImageMetadata(licenseNode.textContent);
    const licenseUrl = [...licenseNode.getElementsByTagName('*')]
        .filter(node => node.localName === 'license_ref' || node.localName === 'ext-link')
        .map(node => normalizeCitationUrl(node.getAttribute('xlink:href') || node.getAttribute('href') || node.textContent))
        .find(url => /creativecommons\.org\/(?:licenses|publicdomain)\//i.test(url)) || '';
    const normalized = `${licenseUrl} ${licenseText}`.toLowerCase();
    const prohibited = /(?:by-nc|by-nd|noncommercial|non-commercial|no derivatives|no-derivatives)/i.test(normalized);
    const reusable = /creativecommons\.org\/publicdomain\/(?:zero|mark)\//i.test(normalized)
        || /creativecommons\.org\/licenses\/by\/(?:[0-9.]+\/)?/i.test(normalized)
        || /creativecommons\.org\/licenses\/by-sa\/(?:[0-9.]+\/)?/i.test(normalized)
        || /creative\s+commons\s+(?:cc0|zero|public\s+domain)/i.test(normalized)
        || /creative\s+commons\s+attribution(?:[ -]sharealike)?\s+(?:licen[cs]e\s*)?[0-9.]*\s*(?:international)?/i.test(normalized);
    if (!reusable || prohibited) return null;
    let label = 'Open-access journal licence';
    if (/publicdomain\/(?:zero|mark)/i.test(normalized)) label = 'CC0 / Public Domain';
    else if (/licenses\/by-sa\/|attribution[ -]sharealike/i.test(normalized)) label = 'CC BY-SA';
    else if (/licenses\/by\/|creative\s+commons\s+attribution/i.test(normalized)) label = 'CC BY';
    const version = licenseUrl.match(/\/(\d+(?:\.\d+)?)\/?$/)?.[1]
        || licenseText.match(/\b(\d+(?:\.\d+)?)\s+(?:international\s+)?licen[cs]e\b/i)?.[1];
    return { label: version ? `${label} ${version}` : label, url: licenseUrl };
}

function getEuropePmcFigureFileName(fig) {
    const graphic = [...(fig?.getElementsByTagName('*') || [])].find(node => node.localName === 'graphic');
    return cleanWebImageMetadata(graphic?.getAttribute('xlink:href')
        || graphic?.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
        || graphic?.getAttribute('href'));
}

function getCachedClinicalImageResource(cache, key, maxEntries, factory) {
    if (cache.has(key)) return cache.get(key);
    const request = Promise.resolve().then(factory).catch(error => {
        if (cache.get(key) === request) cache.delete(key);
        throw error;
    });
    cache.set(key, request);
    while (cache.size > maxEntries) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey === undefined) break;
        cache.delete(oldestKey);
    }
    return request;
}

function searchEuropePmcArticlesCached(query) {
    return getCachedClinicalImageResource(europePmcArticleSearchCache, query, 30, async () => {
        const response = await fetchEuropePmcProxy('search', { query, pageSize: 6 });
        if (!response) return null;
        return (await response.json())?.resultList?.result || [];
    });
}

function getEuropePmcFullTextXmlCached(pmcid) {
    return getCachedClinicalImageResource(europePmcFullTextXmlCache, pmcid, 24, async () => {
        const response = await fetchEuropePmcProxy('fullTextXML', { pmcid });
        if (!response) return null;
        const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
        if (xml.querySelector('parsererror')) throw new Error('Europe PMC returned invalid article XML');
        return xml;
    });
}

function getEuropePmcSupplementaryArchiveCached(pmcid) {
    return getCachedClinicalImageResource(europePmcSupplementaryArchiveCache, pmcid, 8, async () => {
        const response = await fetchEuropePmcProxy('supplementaryFiles', { pmcid });
        if (!response) return null;
        return window.JSZip.loadAsync(await response.arrayBuffer());
    });
}

function blobToClinicalImageDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('Could not read journal figure'));
        reader.readAsDataURL(blob);
    });
}

async function searchEuropePmcClinicalFigures(topic, limit = WEB_CLINICAL_IMAGE_LIMIT) {
    if (!window.JSZip || !canUseEuropePmcProxy()) return [];
    const { modalities: requestedModalities, queries } = buildEuropePmcClinicalFigureQueries(topic);
    const articleMap = new Map();
    let completedSearch = false;
    for (const query of [...new Set(queries)]) {
        try {
            const results = await searchEuropePmcArticlesCached(query);
            if (!results) break;
            completedSearch = true;
            results.filter(article => article?.pmcid).forEach(article => {
                if (!articleMap.has(article.pmcid)) articleMap.set(article.pmcid, article);
            });
            if (articleMap.size >= 6) break;
        } catch (error) {
            markEuropePmcUnavailable();
            break;
        }
    }
    if (!completedSearch) return [];
    const requestedModalityLabels = requestedModalities.map(modality => modality.label);
    const articles = [...articleMap.values()].sort((a, b) => {
        const aJournal = getTrustedOphthalmicJournal(getEuropePmcJournalTitle(a));
        const bJournal = getTrustedOphthalmicJournal(getEuropePmcJournalTitle(b));
        const aModalities = detectOphthalmicImagingModalities(`${a.title || ''} ${a.abstractText || ''}`)
            .filter(modality => requestedModalityLabels.includes(modality)).length;
        const bModalities = detectOphthalmicImagingModalities(`${b.title || ''} ${b.abstractText || ''}`)
            .filter(modality => requestedModalityLabels.includes(modality)).length;
        return Number(Boolean(bJournal)) - Number(Boolean(aJournal))
            || bModalities - aModalities
            || (Number(b.citedByCount) || 0) - (Number(a.citedByCount) || 0);
    });
    const candidatesByArticle = [];
    for (const article of articles.slice(0, 5)) {
        try {
            const xml = await getEuropePmcFullTextXmlCached(article.pmcid);
            if (!xml) break;
            const licence = getEuropePmcFigureLicense(xml);
            if (!licence) continue;
            const articleTitle = cleanWebImageMetadata(article.title || getXmlElementTextByLocalName(xml, 'article-title'));
            const journalTitle = getEuropePmcJournalTitle(article) || getXmlElementTextByLocalName(xml, 'journal-title');
            const trustedJournal = getTrustedOphthalmicJournal(journalTitle);
            const figures = [...xml.querySelectorAll('fig')].map((fig, figureIndex) => {
                const filename = getEuropePmcFigureFileName(fig);
                const label = getXmlElementTextByLocalName(fig, 'label');
                const caption = getXmlElementTextByLocalName(fig, 'caption');
                const imagingModalities = detectOphthalmicImagingModalities(`${articleTitle} ${caption}`);
                const image = {
                    id: `europepmc_${article.pmcid}_${filename || figureIndex}`,
                    alt: cleanWebImageMetadata([label, caption].filter(Boolean).join(': ')).slice(0, 320) || `Figure from ${articleTitle}`,
                    description: caption,
                    searchMetadata: [articleTitle, caption, journalTitle, imagingModalities.join(' '), 'peer reviewed ophthalmology journal clinical figure']
                        .map(cleanWebImageMetadata).filter(Boolean).join(' '),
                    sourceUrl: `https://europepmc.org/articles/${encodeURIComponent(article.pmcid)}`,
                    source: `${journalTitle || 'Peer-reviewed journal'} via Europe PMC`,
                    provider: trustedJournal ? 'High-impact ophthalmology journal via Europe PMC' : 'Europe PMC open-access journal',
                    license: licence.label,
                    licenseUrl: licence.url,
                    attribution: cleanWebImageMetadata(article.authorString),
                    journalTitle,
                    trustedJournal: trustedJournal?.name || '',
                    imagingModalities,
                    journalFigure: true,
                    webSource: true,
                    filename
                };
                const relevance = scoreClinicalImageRelevance(image, topic);
                return { ...image, relevanceScore: relevance.score + 3, relevanceSignals: relevance.topicMatches };
            }).filter(image => image.filename
                && /\.(?:jpe?g|png|webp)$/i.test(image.filename)
                && JOURNAL_CLINICAL_FIGURE_PATTERN.test(`${image.alt} ${image.description}`)
                && !THIRD_PARTY_FIGURE_RIGHTS_PATTERN.test(`${image.alt} ${image.description}`)
                && isRelevantOphthalmicImage(image, topic))
                .sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0));
            if (figures.length) candidatesByArticle.push({ article, figures });
        } catch (error) {
            markEuropePmcUnavailable();
            break;
        }
    }
    const images = [];
    for (const entry of candidatesByArticle) {
        if (images.length >= Math.min(limit, 2)) break;
        try {
            const archive = await getEuropePmcSupplementaryArchiveCached(entry.article.pmcid);
            if (!archive) break;
            for (const candidate of entry.figures) {
                if (images.length >= Math.min(limit, 2)) break;
                const archiveFile = archive.file(candidate.filename)
                    || Object.values(archive.files).find(file => file.name.toLowerCase().endsWith(`/${candidate.filename.toLowerCase()}`));
                if (!archiveFile || archiveFile.dir) continue;
                const mimeType = /\.png$/i.test(candidate.filename) ? 'image/png'
                    : (/\.webp$/i.test(candidate.filename) ? 'image/webp' : 'image/jpeg');
                const blob = await archiveFile.async('blob');
                if (!blob.size || blob.size > JOURNAL_FIGURE_MAX_BYTES) continue;
                images.push({ ...candidate, dataUrl: await blobToClinicalImageDataUrl(blob.slice(0, blob.size, mimeType)), mimeType });
            }
        } catch (error) {
            markEuropePmcUnavailable();
            break;
        }
    }
    return images;
}

function getYouTubeClinicalImageApiKey() {
    const key = String(getSelectedGeminiKeyRecord()?.key || '').trim();
    return /^AIza[\w-]{20,}$/i.test(key) ? key : '';
}

async function searchTrustedYouTubeClinicalImages(topic, limit = WEB_CLINICAL_IMAGE_LIMIT) {
    const apiKey = getYouTubeClinicalImageApiKey();
    if (!apiKey) return [];
    const channelSearches = TRUSTED_OPHTHALMIC_YOUTUBE_CHANNELS.map(async channel => {
        const params = new URLSearchParams({
            part: 'snippet',
            type: 'video',
            channelId: channel.id,
            maxResults: String(Math.min(8, Math.max(3, limit))),
            safeSearch: 'strict',
            q: `${topic} clinical ophthalmology`.replace(/\s+/g, ' ').trim().slice(0, 180),
            key: apiKey
        });
        const response = await fetch(`https://www.googleapis.com/youtube/v3/search?${params.toString()}`);
        if (!response.ok) throw new Error(`YouTube search returned ${response.status}`);
        const items = (await response.json())?.items || [];
        return items.map(item => {
            const snippet = item?.snippet || {};
            const videoId = item?.id?.videoId;
            const title = cleanWebImageMetadata(snippet.title);
            const image = {
                id: `youtube_${videoId}`,
                alt: title || `Clinical ophthalmology video from ${channel.name}`,
                dataUrl: normalizeCitationUrl(snippet.thumbnails?.high?.url || snippet.thumbnails?.medium?.url),
                sourceUrl: videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}` : '',
                source: `YouTube · ${channel.name}`,
                provider: 'Verified ophthalmic YouTube channel',
                license: 'Linked video thumbnail',
                attribution: channel.name,
                searchMetadata: [title, snippet.description, channel.name]
                    .map(cleanWebImageMetadata).filter(Boolean).join(' '),
                verifiedChannelId: channel.id,
                videoThumbnail: true,
                width: 480,
                height: 360,
                webSource: true
            };
            const relevance = scoreClinicalImageRelevance(image, topic);
            return { ...image, relevanceScore: relevance.score + 1, relevanceSignals: relevance.topicMatches };
        }).filter(image => image.dataUrl
            && image.sourceUrl
            && !YOUTUBE_NON_VISUAL_PATTERN.test(`${image.alt} ${image.searchMetadata}`)
            && JOURNAL_CLINICAL_FIGURE_PATTERN.test(`${image.alt} ${image.searchMetadata}`)
            && isScientificClinicalOphthalmicImage(image)
            && isRelevantOphthalmicImage(image, topic));
    });
    const results = await Promise.allSettled(channelSearches);
    return results.flatMap(result => result.status === 'fulfilled' ? result.value : [])
        .sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0))
        .slice(0, limit);
}

async function searchCreditedClinicalImages(topic, limit = WEB_CLINICAL_IMAGE_LIMIT) {
    const providers = [
        searchWikimediaClinicalImages(topic, limit),
        searchOpenverseClinicalImages(topic, limit),
        searchTrustedInstitutionalClinicalImages(topic, limit),
        searchTrustedYouTubeClinicalImages(topic, limit)
    ];
    if (canUseEuropePmcProxy()) providers.push(searchEuropePmcClinicalFigures(topic, limit));
    const results = await Promise.allSettled(providers);
    const images = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
    const unique = new Map();
    images.forEach(image => {
        const key = image.sourceUrl || image.id;
        if (key && !unique.has(key)) unique.set(key, image);
    });
    return [...unique.values()]
        .filter(image => isScientificClinicalOphthalmicImage(image) && isRelevantOphthalmicImage(image, topic))
        .sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0))
        .slice(0, limit);
}

function getSectionWebClinicalImages(data, sectionIndex) {
    return (data?.clinicalImages || []).filter(image => image?.webSource
        && image.sectionIndex !== undefined
        && image.sectionIndex !== null
        && Number(image.sectionIndex) === sectionIndex
        && hasRenderableClinicalImageUrl(image)
        && isRelevantOphthalmicStoredImage(image, data));
}

outputContainer.addEventListener('error', event => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || !image.dataset.photoFallback) return;
    const fallback = image.dataset.photoFallback;
    delete image.dataset.photoFallback;
    if (fallback !== image.src) image.src = fallback;
}, true);

function renderSectionClinicalPhotos(data, sectionIndex) {
    const images = getSectionWebClinicalImages(data, sectionIndex);
    if (!images.length) return '';
    return `<div class="section-clinical-photos" aria-label="Clinical photos for this section">
        ${images.map(image => {
            const creator = image.attribution ? ` · ${escapeHtml(image.attribution)}` : '';
            const modalities = Array.isArray(image.imagingModalities) && image.imagingModalities.length
                ? ` · ${escapeHtml(image.imagingModalities.join(', '))}`
                : '';
            const licenseLabel = escapeHtml(image.license || 'Licence details');
            return `<figure class="section-clinical-photo">
                <a href="${escapeHtml(image.sourceUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Open image source">
                    <img src="${escapeHtml(image.dataUrl)}" alt="${escapeHtml(image.alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-photo-fallback="${escapeHtml(normalizeCitationUrl(image.fallbackUrl) || '')}">
                </a>
                <figcaption><span>${escapeHtml(image.alt)}</span><small><a href="${escapeHtml(image.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(image.source || 'View source')}</a>${modalities}${creator}${image.licenseUrl ? ` · <a href="${escapeHtml(image.licenseUrl)}" target="_blank" rel="noopener noreferrer">${licenseLabel}</a>` : ` · ${licenseLabel}`}</small></figcaption>
            </figure>`;
        }).join('')}
    </div>`;
}

function updateRenderedSectionClinicalPhotos(data) {
    const poster = outputContainer.querySelector('.poster-sheet');
    if (!poster || !Array.isArray(data?.sections)) return;
    data.sections.forEach((_, index) => {
        const host = poster.querySelector(`.poster-card[data-section-index="${index}"] .section-clinical-photos-host`);
        if (host) host.innerHTML = renderSectionClinicalPhotos(data, index);
    });
}

function updateWebPhotoConsentStatus(message, type = 'info') {
    const status = outputContainer.querySelector('#web-photo-consent-status');
    if (!status) return;
    status.textContent = message;
    status.dataset.status = type;
}

function updateWebPhotoConsentProgress(completed, total, found) {
    updateWebPhotoConsentStatus(`Searched ${completed} of ${total} sections… ${found} photo${found === 1 ? '' : 's'} found.`, 'loading');
}

function createWebPhotoConsentControl(data) {
    const control = document.createElement('section');
    control.className = 'web-photo-consent';
    const sectionPhotoCount = getSectionWebClinicalImagesCount(data);
    control.innerHTML = `
        <label class="web-photo-consent-label" for="web-photo-consent-checkbox">
            <input type="checkbox" id="web-photo-consent-checkbox" ${data?.webPhotoConsent === true ? 'checked' : ''}>
            <span class="web-photo-consent-check"><span class="material-symbols-rounded">check</span></span>
            <span><strong>Fetch relevant ophthalmic photos and investigations for each section</strong><small>Optional. Modality-aware search covers clinical photographs, slit-lamp and fundus images, OCT/OCTA, FFA/ICGA, FAF, ocular ultrasound, AS-OCT/UBM, topography, visual fields, orbital imaging and histopathology. Searches Wikimedia Commons, NIH/NEI media, verified ophthalmology channels, and Openverse; local-server mode also retrieves reusable open-access journal figures. General ophthalmology media is excluded.</small></span>
        </label>
        <div class="web-photo-consent-actions">
            <span id="web-photo-consent-status" class="web-photo-consent-status" data-status="info">${sectionPhotoCount ? `${sectionPhotoCount} credited section photo${sectionPhotoCount === 1 ? '' : 's'} attached.` : 'Photo fetching is off.'}</span>
            <button type="button" id="web-photo-retry-btn" class="web-photo-retry-btn"><span class="material-symbols-rounded">refresh</span>Find missing photos</button>
        </div>`;
    const checkbox = control.querySelector('#web-photo-consent-checkbox');
    const retryButton = control.querySelector('#web-photo-retry-btn');
    const runPhotoSearch = async ({ force = false } = {}) => {
        if (!checkbox || !retryButton) return;
        checkbox.checked = true;
        data.webPhotoConsent = true;
        checkbox.disabled = true;
        retryButton.disabled = true;
        updateWebPhotoConsentStatus(force ? 'Retrying with all licensed photo sources…' : 'Starting section-by-section photo search…', 'loading');
        try {
            await persistInfographicEnhancementsLocally(data);
            const images = await attachRelevantWebClinicalImages(data, { onProgress: (...args) => { if (currentInfographicData === data) updateWebPhotoConsentProgress(...args); } });
            if (currentInfographicData !== data || !data.webPhotoConsent) return;
            const total = getSectionWebClinicalImagesCount(data);
            updateWebPhotoConsentStatus(total
                ? `${total} credited photo${total === 1 ? '' : 's'} attached to relevant sections.`
                : WEB_PHOTO_EMPTY_MESSAGE, total ? 'success' : 'warning');
            if (images.length) showToast(`${images.length} new credited section photo${images.length === 1 ? '' : 's'} added.`, 'success');
        } catch (error) {
            if (currentInfographicData === data) updateWebPhotoConsentStatus('Could not retrieve licensed photos. Use Find missing photos to try again.', 'error');
            showToast('Could not retrieve web clinical photos. Please try again.', 'error');
        } finally {
            checkbox.disabled = false;
            retryButton.disabled = false;
        }
    };
    checkbox?.addEventListener('change', async () => {
        data.webPhotoConsent = checkbox.checked;
        await persistInfographicEnhancementsLocally(data);
        if (!checkbox.checked) {
            updateWebPhotoConsentStatus('Photo fetching is off. Already attached photos remain available.', 'info');
            return;
        }
        await runPhotoSearch();
    });
    retryButton?.addEventListener('click', () => runPhotoSearch({ force: true }));
    return control;
}

function getSectionWebClinicalImagesCount(data) {
    return (data?.clinicalImages || []).filter(image => image?.webSource
        && image.sectionIndex !== undefined
        && image.sectionIndex !== null
        && Number.isInteger(Number(image.sectionIndex))
        && hasRenderableClinicalImageUrl(image)
        && isRelevantOphthalmicStoredImage(image, data)).length;
}

function renderWebClinicalImages(data) {
    const poster = outputContainer.querySelector('.poster-sheet');
    if (!poster) return;
    poster.querySelector('#web-clinical-images-section')?.remove();
    // Preserve older topic-level web photos in their original gallery. New
    // photos are rendered inside the section they were fetched for.
    const images = (data?.clinicalImages || []).filter(image => image?.webSource
        && (image.sectionIndex === undefined || image.sectionIndex === null || !Number.isInteger(Number(image.sectionIndex)))
        && hasRenderableClinicalImageUrl(image)
        && isRelevantOphthalmicStoredImage(image, data));
    if (!images.length) return;

    const section = document.createElement('section');
    section.id = 'web-clinical-images-section';
    section.className = 'web-clinical-images-section';
    section.innerHTML = `
        <div class="web-clinical-images-heading">
            <span class="material-symbols-rounded">photo_library</span>
            <div><h2>Relevant ophthalmic photos & investigations</h2><p>Credited, modality-matched clinical media from institutional, Wikimedia, verified channel, Openverse, and reusable open-access journal sources.</p></div>
        </div>
        <div class="web-clinical-images-grid">
            ${images.map(image => {
                const credit = [image.source, image.license, image.attribution].filter(Boolean).join(' · ');
                return `<a class="web-clinical-image" href="${escapeHtml(image.sourceUrl)}" target="_blank" rel="noopener noreferrer">
                    <img src="${escapeHtml(image.dataUrl)}" alt="${escapeHtml(image.alt)}" loading="lazy">
                    <span>${escapeHtml(image.alt)}</span>
                    <small>${escapeHtml(credit || 'View source')}</small>
                </a>`;
            }).join('')}
        </div>`;
    poster.appendChild(section);
}

function attachRelevantWebClinicalImages(data, { onProgress = null } = {}) {
    if (!Array.isArray(data?.sections) || data.webPhotoConsent !== true) return Promise.resolve([]);
    if (webPhotoFetchInFlight.has(data)) return webPhotoFetchInFlight.get(data);
    const search = findMissingPosterPhotos(data, onProgress).finally(() => webPhotoFetchInFlight.delete(data));
    webPhotoFetchInFlight.set(data, search);
    return search;
}

async function findMissingPosterPhotos(data, onProgress) {
    await restorePosterPhotos(data);
    const baseTopic = getClinicalImageSearchTopic(data);
    const topicCore = buildCitationSearchQuery(baseTopic, '', false).split(/\s+/).slice(0, 6).join(' ');
    // Remove previously fetched web images that fail the stricter ocular
    // metadata gate. Non-web and user-imported clinical images are never
    // touched.
    const previousImages = data.clinicalImages || [];
    data.clinicalImages = previousImages.filter(image => !image?.webSource
        || (hasRenderableClinicalImageUrl(image) && isRelevantOphthalmicStoredImage(image, data)));
    const prunedImageCount = previousImages.length - data.clinicalImages.length;
    const known = new Set(data.clinicalImages.flatMap(image => [image?.id, image?.sourceUrl, image?.dataUrl]).filter(Boolean));
    const sourcePipelineUpgradeNeeded = Number(data.webPhotoSourcePipelineVersion || 0) < WEB_PHOTO_SOURCE_PIPELINE_VERSION;
    const targets = data.sections.map((section, sectionIndex) => ({
        section,
        sectionIndex,
        visualContext: getClinicalSectionVisualContext(section, baseTopic)
    }))
        .filter(({ sectionIndex }) => !getSectionWebClinicalImages(data, sectionIndex).length);
    let broaderSearch;
    const broaderCandidates = () => broaderSearch ||= searchFlexibleClinicalImages(baseTopic, 18).catch(() => []);
    const newImages = [];
    let completed = 0;
    for (let start = 0; start < targets.length; start += 3) {
        if (!data.webPhotoConsent) return [];
        const batch = targets.slice(start, start + 3);
        const results = await Promise.all(batch.map(async ({ section, sectionIndex, visualContext }) => {
            const modality = visualContext?.modalities?.[0]?.label;
            const sectionCore = modality || getClinicalImageTopicTokens(section?.title).slice(0, 2).join(' ');
            const query = [topicCore || baseTopic, sectionCore].filter(Boolean).join(' ');
            const suitable = candidate => !known.has(candidate.id) && !known.has(candidate.sourceUrl)
                && !known.has(candidate.dataUrl) && isRelevantOphthalmicImage(candidate, baseTopic)
                && isFlexibleImageSuitableForSection(candidate, section?.title, visualContext);
            try {
                let image = (await searchCreditedClinicalImages(query, 12)).find(suitable);
                if (!image && query !== (topicCore || baseTopic)) {
                    image = (await searchCreditedClinicalImages(topicCore || baseTopic, 18)).find(suitable);
                }
                if (!image) image = (await broaderCandidates()).find(suitable);
                if (!image) return null;
                known.add(image.id);
                known.add(image.sourceUrl);
                known.add(image.dataUrl);
                return {
                    ...image,
                    sectionIndex,
                    sectionTitle: String(section?.title || ''),
                    searchQuery: query,
                    requestedModalities: (visualContext?.modalities || []).map(modality => modality.label)
                };
            } catch (error) {
                console.warn(`[ClinicalImages] Section lookup failed for "${section?.title || sectionIndex}":`, error?.message || error);
                return null;
            }
        }));
        results.filter(Boolean).forEach(image => newImages.push(image));
        completed += batch.length;
        if (typeof onProgress === 'function') onProgress(completed, targets.length, newImages.length);
    }
    if (!data.webPhotoConsent) return [];
    data.webPhotoSourcePipelineVersion = WEB_PHOTO_SOURCE_PIPELINE_VERSION;
    if (newImages.length || prunedImageCount || sourcePipelineUpgradeNeeded) {
        data.clinicalImages = [...(data.clinicalImages || []), ...newImages];
        await saveClinicalImagesToIDB(data.title, data.clinicalImages);
        await persistInfographicEnhancementsLocally(data);
        refreshPosterPhotos(data);
    }
    return newImages;
}

async function openClinicalDB() {
    return openKanskiDB();
}

async function saveClinicalImagesToIDB(title, images) {
    if (!title || !images) return;
    let db = null;
    try {
        db = await openClinicalDB();
        const tx = db.transaction('images', 'readwrite');
        const store = tx.objectStore('images');
        const data = { id: '__clinical_' + title, title, clinicalImages: images, savedAt: Date.now() };
        await new Promise((resolve, reject) => {
            const r = store.put(data);
            r.onsuccess = () => resolve();
            r.onerror = () => reject(r.error);
        });
    } catch (e) {
        console.warn('[ClinicalImages] IDB save error:', e);
    } finally {
        db?.close();
    }
}

async function loadClinicalImagesFromIDB(title) {
    if (!title) return [];
    let db = null;
    try {
        db = await openClinicalDB();
        const tx = db.transaction('images', 'readonly');
        const store = tx.objectStore('images');
        const data = await new Promise((resolve) => {
            const r = store.get('__clinical_' + title);
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => resolve(null);
        });
        return data?.clinicalImages || [];
    } catch (e) {
        return [];
    } finally {
        db?.close();
    }
}

function setupClinicalImages() {
    const importBtn = document.getElementById('import-clinical-images-btn');
    const webSearchBtn = document.getElementById('find-web-clinical-images-btn');
    const input = document.getElementById('clinical-image-input');
    if (!importBtn || !input) return;
    importBtn.onclick = () => input.click();
    if (webSearchBtn) {
        webSearchBtn.onclick = async () => {
            const data = currentInfographicData;
            if (!data) return;
            data.webPhotoConsent = true;
            const consentCheckbox = outputContainer.querySelector('#web-photo-consent-checkbox');
            if (consentCheckbox) consentCheckbox.checked = true;
            await persistInfographicEnhancementsLocally(data);
            const originalLabel = webSearchBtn.innerHTML;
            webSearchBtn.disabled = true;
            webSearchBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size:0.9rem;">progress_activity</span> Searching…';
            try {
                const images = await attachRelevantWebClinicalImages(data, { onProgress: (...args) => { if (currentInfographicData === data) updateWebPhotoConsentProgress(...args); } });
                if (currentInfographicData === data && !images.length) showToast('No additional suitable section photos were found.', 'warning');
            } catch (error) {
                showToast('Could not retrieve web clinical photos. Please try again.', 'error');
            } finally {
                webSearchBtn.disabled = false;
                webSearchBtn.innerHTML = originalLabel;
            }
        };
    }
    input.onchange = async (e) => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;
        const loaded = [];
        for (const file of files) {
            try {
                const dataUrl = await new Promise((resolve) => {
                    const r = new FileReader();
                    r.onload = () => resolve(r.result);
                    r.readAsDataURL(file);
                });
                loaded.push({ id: 'ci_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), alt: file.name.replace(/\.[^.]+$/, ''), dataUrl });
            } catch (err) { console.warn('[ClinicalImages] Failed to load:', file.name, err); }
        }
        clinicalImages = clinicalImages.concat(loaded);
        if (currentInfographicData) {
            currentInfographicData.clinicalImages = clinicalImages;
            saveClinicalImagesToIDB(currentInfographicData.title, clinicalImages);
        }
        updateClinicalImagesGallery();
        input.value = '';
    };
}

function updateClinicalImagesGallery() {
    const gallery = document.getElementById('clinical-images-gallery');
    const count = document.getElementById('clinical-images-count');
    if (!gallery) return;
    const renderableImages = clinicalImages
        .map((img, originalIndex) => ({ img, originalIndex }))
        .filter(({ img }) => hasRenderableClinicalImageUrl(img));
    if (count) count.textContent = renderableImages.length ? renderableImages.length + ' image(s)' : '';
    if (!renderableImages.length) { gallery.innerHTML = '<span style="font-size:0.75rem;color:#94a3b8;">No images imported yet.</span>'; return; }
    gallery.innerHTML = renderableImages.map(({ img, originalIndex }) =>
        `<div style="position:relative;width:80px;height:80px;border-radius:6px;overflow:hidden;border:1px solid #e2e8f0;background:#fff;flex-shrink:0;">
            <img src="${img.dataUrl}" alt="${escapeHtml(img.alt)}" style="width:100%;height:100%;object-fit:cover;cursor:pointer;" title="${escapeHtml(img.alt)}">
            <button data-idx="${originalIndex}" class="ci-del-btn" style="position:absolute;top:2px;right:2px;width:18px;height:18px;border-radius:50%;background:rgba(0,0,0,0.6);color:white;border:none;font-size:10px;cursor:pointer;display:flex;align-items:center;justify-content:center;line-height:1;">✕</button>
        </div>`
    ).join('');
    gallery.querySelectorAll('.ci-del-btn').forEach(btn => {
        btn.onclick = () => {
            const idx = parseInt(btn.dataset.idx);
            clinicalImages.splice(idx, 1);
            if (currentInfographicData) {
                currentInfographicData.clinicalImages = clinicalImages;
                saveClinicalImagesToIDB(currentInfographicData.title, clinicalImages);
            }
            updateClinicalImagesGallery();
        };
    });
}

function updateSlideDeckActionButtons() {
    const hasSlides = slides.length > 0;
    const presentBtn = document.getElementById('present-slides-btn');
    const exportHtmlBtn = document.getElementById('export-slides-btn');
    const exportPptxBtn = document.getElementById('export-slides-pptx-btn');
    if (presentBtn) presentBtn.style.display = hasSlides ? 'flex' : 'none';
    if (exportHtmlBtn) exportHtmlBtn.style.display = hasSlides ? 'flex' : 'none';
    if (exportPptxBtn) {
        exportPptxBtn.disabled = !hasSlides;
        exportPptxBtn.title = hasSlides ? 'Download as PowerPoint (.pptx)' : 'Generate slides first';
    }
}

function slideContentToTextLines(slide) {
    const c = slide?.content;
    if (Array.isArray(c)) {
        return c.map(item => {
            const { topic, body } = parseSlideContentItem(item);
            if (topic && body) return `${topic}: ${body}`;
            return body || topic || displayText(item);
        });
    }
    if (typeof c === 'string' && c.trim()) return [c];
    if (c && typeof c === 'object') {
        if (c.headers && c.rows) {
            const { headers, rows } = normalizeSlideTable(c);
            const hdr = headers.join(' | ');
            return [hdr, ...rows.map(row => row.join(' | '))].filter(Boolean);
        }
        if (c.mnemonic) {
            const lines = [displayText(c.mnemonic)];
            if (c.explanation) lines.push(displayText(c.explanation));
            return lines;
        }
        if (c.center) {
            const lines = [displayText(c.center)];
            if (Array.isArray(c.branches)) lines.push(...c.branches.map(displayText));
            return lines;
        }
        if (Array.isArray(c.data)) {
            return c.data.map(d => {
                const label = displayText(d?.label ?? d?.name ?? d?.title ?? '');
                const value = displayText(d?.value ?? d);
                return `${label}: ${value}${value && !String(value).includes('%') ? '%' : ''}`;
            });
        }
    }
    return [];
}

function classifySlideTemplate(title, type) {
    const t = String(title || '').toLowerCase();
    const y = String(type || '').toLowerCase();
    if (/pearl|clinical\s*pearl|tips?\b|take[\s-]*home/.test(t)) return SLIDE_TEMPLATES.pearls;
    if (/pitfall|common\s*mistake|caveat|beware/.test(t)) return SLIDE_TEMPLATES.pitfalls;
    if (/red\s*flag|alarm|urgent|emergenc/.test(t)) return SLIDE_TEMPLATES.red_flags;
    if (/complication|adverse|side[\s-]*effect/.test(t)) return SLIDE_TEMPLATES.complications;
    if (/contra[\s-]?indication|contraindicat/.test(t)) return SLIDE_TEMPLATES.contraindications;
    if (/^indication|^\s*indication|indication(s)?\b/.test(t)) return SLIDE_TEMPLATES.indications;
    if (/differential|ddx|diff\.?\s*dx/.test(t)) return SLIDE_TEMPLATES.differential;
    if (/investigation|workup|work[\s-]*up|lab|imaging|diagnos(tic|is)/.test(t)) return SLIDE_TEMPLATES.investigations;
    if (/surg(ery|ical)|operative|procedure|technique/.test(t)) return SLIDE_TEMPLATES.surgery;
    if (/manage|treatment|therapy|rx\b/.test(t)) return SLIDE_TEMPLATES.management;
    if (/etiolog|aetiolog|cause|risk\s*factor/.test(t)) return SLIDE_TEMPLATES.etiology;
    if (/epidemiolog|prevalence|incidence/.test(t)) return SLIDE_TEMPLATES.epidemiology;
    if (/pathophys|mechanism|pathway|patholog/.test(t)) return SLIDE_TEMPLATES.pathophysiology;
    if (/symptom|present(ation|ing)|complaint/.test(t)) return SLIDE_TEMPLATES.symptoms;
    if (/^sign|exam(ination)?|finding/.test(t)) return SLIDE_TEMPLATES.signs;
    if (/anatom|structure/.test(t)) return SLIDE_TEMPLATES.anatomy;
    if (/prognos|outcome|follow[\s-]*up/.test(t)) return SLIDE_TEMPLATES.prognosis;
    if (/framework|approach|algorithm|scheme|pillar/.test(t)) return SLIDE_TEMPLATES.framework;
    if (y === 'mnemonic' || /mnemonic|remember/.test(t)) return SLIDE_TEMPLATES.mnemonic;
    return SLIDE_TEMPLATES.default;
}

/** Parse a slide list item into optional topic label + body text. */
function parseSlideContentItem(item) {
    if (item == null) return { topic: '', body: '' };
    if (typeof item === 'string') {
        const s = item.trim();
        if (!s) return { topic: '', body: '' };
        const splitMatch = s.match(/^([^:—–|]+?)\s*[:—–|]\s*(.+)$/s);
        if (splitMatch) {
            const topic = splitMatch[1].trim();
            const body = splitMatch[2].trim();
            if (topic && body && topic.length <= 72 && topic.length < s.length * 0.72) {
                return { topic, body };
            }
        }
        return { topic: '', body: s };
    }
    if (typeof item === 'object') {
        const topic = String(
            item.title || item.label || item.name || item.topic || item.heading || ''
        ).trim();
        const body = displayText(item.text || item.description || item.content || item.detail || item.body || item.value || '');
        if (topic && body) return { topic, body };
        if (topic && !body) return { topic, body: '' };
        const vals = Object.values(item).map(displayText).filter(Boolean);
        if (vals.length >= 2) {
            return { topic: vals[0].trim(), body: vals.slice(1).join(' — ').trim() };
        }
        if (vals.length === 1) return { topic: '', body: vals[0].trim() };
        return { topic: '', body: '' };
    }
    return { topic: '', body: String(item) };
}

function shouldRenderSlideTopicCards(items) {
    if (!Array.isArray(items) || items.length < 2 || items.length > 6) return false;
    const parsed = items.map(parseSlideContentItem);
    const withTopic = parsed.filter(p => p.topic && p.body);
    return withTopic.length >= 2 && withTopic.length >= Math.ceil(items.length * 0.5);
}

/** Horizontal row of topic + body cards (blue topic label, light content area). */
function renderSlideTopicCards(items, tpl, opts = {}) {
    const parsed = items.map(parseSlideContentItem);
    const count = parsed.length;
    const bodyFontSize = opts.fontSize || '1.05rem';
    // Preserve readable clinical terms instead of squeezing long headings into
    // narrow strips. Four cards become 2x2; five and six use three columns.
    const cols = count <= 2 ? count : (count === 3 ? 3 : (count === 4 ? 2 : 3));
    return `<div class="slide-topic-cards" style="--slide-topic-accent:${tpl.accent};--slide-topic-bg:${tpl.bg};--slide-topic-cols:${cols};">
        ${parsed.map((p, i) => {
            const label = p.topic
                ? escapeHtml(p.topic)
                : escapeHtml(String(i + 1));
            const body = escapeHtml(p.body || p.topic || '');
            return `<div class="slide-topic-card">
                <div class="slide-topic-card__label" title="${label}">
                    <span class="slide-topic-card__number">${String(i + 1).padStart(2, '0')}</span>
                    <span>${label}</span>
                </div>
                <div class="slide-topic-card__body" style="font-size:${bodyFontSize};">${body}</div>
            </div>`;
        }).join('')}
    </div>`;
}

function wireCitationRetryButtons(data) {
    outputContainer.querySelectorAll('.section-reference-retry').forEach(button => {
        button.addEventListener('click', () => hydrateRenderedInfographicCitations(data, { force: true }));
    });
}

function updateRenderedSectionReferences(data) {
    const poster = outputContainer.querySelector('.poster-sheet');
    if (!poster || !Array.isArray(data?.sections)) return;
    data.sections.forEach((section, index) => {
        const card = poster.querySelector(`.poster-card[data-section-index="${index}"]`);
        const current = card?.querySelector('.section-references');
        if (current) current.outerHTML = renderSectionReferences(section);
    });
    wireCitationRetryButtons(data);
}

async function hydrateRenderedInfographicCitations(data, { force = false } = {}) {
    if (!data || !Array.isArray(data.sections)) return data;
    const missing = data.sections.filter(section => !getVerifiedSectionReferences(section).length);
    if (!missing.length) return data;
    const active = citationHydrationInFlight.get(data);
    if (active && !force) return active;
    missing.forEach(section => citationLookupFailures.delete(section));
    updateRenderedSectionReferences(data);
    const task = (async () => {
        await ensureSectionCitations(data, data.title);
        data.sections.forEach(section => {
            if (!getVerifiedSectionReferences(section).length) citationLookupFailures.add(section);
        });
        updateRenderedSectionReferences(data);
        await persistInfographicEnhancementsLocally(data);
        return data;
    })().finally(() => citationHydrationInFlight.delete(data));
    citationHydrationInFlight.set(data, task);
    return task;
}

// Produce a themed bullet list given an array of strings and a template.
function renderTemplatedBullets(items, tpl, opts = {}) {
    const fontSize = opts.fontSize || '1.25rem';
    const numbered = !!opts.numbered;
    const bulletEmoji = SLIDE_TYPE_EMOJI[tpl.key] || '';
    return `<ul class="slide-flat-list" style="--slide-list-accent:${tpl.accent};">
        ${items.map((it, i) => {
            const { topic, body } = parseSlideContentItem(it);
            const displayBody = body || topic || displayText(it);
            const topicLabel = topic && body ? topic : '';
            return `<li>
                <span class="slide-flat-list__marker" style="background:${tpl.accent};">${numbered ? (i + 1) : '<span class="material-symbols-rounded">' + escapeHtml(tpl.bullet) + '</span>'}</span>
                <span class="slide-flat-list__text" style="font-size:${fontSize};">${topicLabel ? `<strong style="color:${tpl.accent};">${escapeHtml(topicLabel)}</strong><br>` : ''}${!numbered && bulletEmoji && i === 0 && !topicLabel ? bulletEmoji + ' ' : ''}${escapeHtml(displayBody)}</span>
            </li>`;
        }).join('')}
    </ul>`;
}

function isPlainTableObject(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeTableKey(value) {
    return String(value ?? '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/&/g, 'and')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
}

function tableObjectEntries(value) {
    const entries = isPlainTableObject(value) ? Object.entries(value) : [];
    if (entries.length && entries.every(([key]) => /^\d+$/.test(key))) {
        return entries.sort((a, b) => Number(a[0]) - Number(b[0]));
    }
    return entries;
}

function tableCollectionValues(value) {
    if (Array.isArray(value)) return value.slice();
    return tableObjectEntries(value).map(([, entry]) => entry);
}

function prettifyTableHeader(value) {
    const text = displayText(value).trim();
    if (!text) return '';
    return text
        .replace(/[_-]+/g, ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b\w/g, letter => letter.toUpperCase());
}

function extractTableRows(rowsValue, headerKeys) {
    if (Array.isArray(rowsValue)) return rowsValue.slice();
    if (!isPlainTableObject(rowsValue)) return [];

    const entries = tableObjectEntries(rowsValue);
    const normalizedHeaders = new Set(headerKeys.map(normalizeTableKey).filter(Boolean));
    const looksLikeOneRow = entries.some(([key]) => normalizedHeaders.has(normalizeTableKey(key)))
        || (entries.length > 0 && entries.every(([, value]) => !isPlainTableObject(value) && !Array.isArray(value)));
    if (looksLikeOneRow) return [rowsValue];

    return entries.map(([rowLabel, rowValue]) => {
        if (/^\d+$/.test(rowLabel)) return rowValue;
        if (Array.isArray(rowValue)) return [rowLabel, ...rowValue];
        if (isPlainTableObject(rowValue)) {
            const firstHeader = headerKeys[0] || 'label';
            const firstHeaderKey = normalizeTableKey(firstHeader);
            const alreadyHasLabel = Object.keys(rowValue)
                .some(key => normalizeTableKey(key) === firstHeaderKey);
            return alreadyHasLabel ? rowValue : { [firstHeader]: rowLabel, ...rowValue };
        }
        return [rowLabel, rowValue];
    });
}

function normalizeTableObjectRow(row, headerKeys) {
    const wrapperKey = ['cells', 'values', 'columns', 'row', 'data']
        .find(key => row[key] != null && (Array.isArray(row[key]) || isPlainTableObject(row[key])));
    const nonMetadataKeys = Object.keys(row).filter(key => !/^(index|rowIndex|id)$/i.test(key));
    if (wrapperKey && nonMetadataKeys.every(key => key === wrapperKey)) {
        return normalizeTableRow(row[wrapperKey], headerKeys, -1);
    }

    const entries = tableObjectEntries(row);
    const entryByKey = new Map();
    entries.forEach(([key, value]) => {
        const normalized = normalizeTableKey(key);
        if (normalized && !entryByKey.has(normalized)) entryByKey.set(normalized, { key, value });
    });

    const usedKeys = new Set();
    const cells = headerKeys.map(header => {
        const match = entryByKey.get(normalizeTableKey(header));
        if (!match) return '';
        usedKeys.add(match.key);
        return displayText(match.value);
    });

    // If some labels matched, fill only the remaining cells from unused values.
    // This recovers mixed rows such as { subtype: "Acute", "1": "Immediate", ... }.
    if (cells.some(Boolean)) {
        const remaining = entries
            .filter(([key]) => !usedKeys.has(key) && !/^(index|rowIndex|id)$/i.test(key))
            .map(([, value]) => displayText(value));
        cells.forEach((cell, index) => {
            if (!cell && remaining.length) cells[index] = remaining.shift();
        });
        return cells;
    }

    // Positional fallback for arbitrary model-generated keys. Object insertion
    // order is preserved by JSON.parse, including numeric keys after sorting.
    return entries
        .filter(([key]) => !/^(index|rowIndex|id)$/i.test(key))
        .map(([, value]) => displayText(value));
}

function normalizeTableRow(row, headerKeys, rowIndex) {
    if (isPlainTableObject(row)) {
        const entries = tableObjectEntries(row);
        if (entries.length === 1 && /^\d+$/.test(entries[0][0])
            && (Array.isArray(entries[0][1]) || isPlainTableObject(entries[0][1]))) {
            return normalizeTableRow(entries[0][1], headerKeys, rowIndex);
        }
        return normalizeTableObjectRow(row, headerKeys);
    }

    if (!Array.isArray(row)) return [displayText(row)];

    // Some structured-output responses wrap a row as [rowIndex, {cells...}]
    // or [rowIndex, cell1, cell2, ...]. The index is metadata, not table data.
    if (row.length === 2 && Number(row[0]) === rowIndex
        && (Array.isArray(row[1]) || isPlainTableObject(row[1]))) {
        return normalizeTableRow(row[1], headerKeys, rowIndex);
    }
    if (headerKeys.length && row.length === headerKeys.length + 1 && Number(row[0]) === rowIndex) {
        row = row.slice(1);
    }
    if (row.length === 1 && (Array.isArray(row[0]) || isPlainTableObject(row[0]))) {
        return normalizeTableRow(row[0], headerKeys, rowIndex);
    }
    return row.map(displayText);
}

function normalizeSlideTable(content) {
    const explicitHeaders = tableCollectionValues(content?.headers).map(displayText).filter(Boolean);
    let headerKeys = explicitHeaders.slice();
    let rawRows = extractTableRows(content?.rows, headerKeys);

    if (!headerKeys.length) {
        const inferredKeys = [];
        rawRows.forEach(row => {
            let candidate = row;
            if (Array.isArray(candidate) && candidate.length === 1 && isPlainTableObject(candidate[0])) {
                candidate = candidate[0];
            }
            if (!isPlainTableObject(candidate)) return;
            tableObjectEntries(candidate).forEach(([key]) => {
                if (/^\d+$/.test(key) || /^(index|rowIndex|id|cells|values|columns|row|data)$/i.test(key)) return;
                if (!inferredKeys.some(existing => normalizeTableKey(existing) === normalizeTableKey(key))) {
                    inferredKeys.push(key);
                }
            });
        });
        headerKeys = inferredKeys;
    }

    let rows = rawRows.map((row, index) => normalizeTableRow(row, headerKeys, index));

    if (!headerKeys.length) {
        const widestRow = rows.reduce((max, row) => Math.max(max, row.length), 0);
        headerKeys = Array.from({ length: widestRow }, (_, index) => `Column ${index + 1}`);
    }

    rows = rows.map(row => {
        const cells = row.map(displayText);
        if (cells.length < headerKeys.length) {
            cells.push(...Array(headerKeys.length - cells.length).fill(''));
        }
        return cells.slice(0, headerKeys.length || cells.length);
    });

    return {
        headers: headerKeys.map((header, index) => explicitHeaders[index] || prettifyTableHeader(header)),
        rows
    };
}

function isIndexOnlyTable(content) {
    const { headers, rows } = normalizeSlideTable(content);
    if (headers.length < 2 || rows.length < 2) return false;
    return rows.every((row, index) => {
        const populated = row.map((cell, columnIndex) => ({ cell: String(cell).trim(), columnIndex }))
            .filter(entry => entry.cell);
        if (populated.length !== 1 || populated[0].columnIndex !== 0) return false;
        const numeric = Number(populated[0].cell);
        return Number.isInteger(numeric) && (numeric === index || numeric === index + 1);
    });
}

function normalizeInfographicTables(data, { rejectIndexOnly = false } = {}) {
    if (!data || !Array.isArray(data.sections)) return false;
    let changed = false;
    data.sections.forEach(section => {
        const content = section?.content;
        if (!content || !content.headers || !content.rows) return;
        if (rejectIndexOnly && isIndexOnlyTable(content)) {
            throw createInfographicResponseFormatError(new Error(`Table "${section.title || 'Untitled'}" contains row indexes but no cell content.`));
        }
        const normalized = normalizeSlideTable(content);
        if (JSON.stringify(normalized) !== JSON.stringify(content)) {
            section.content = normalized;
            changed = true;
        }
    });
    return changed;
}

function renderSlideStructuredContent(slide, tpl, opts = {}) {
    const mode = opts.mode || 'preview';
    const content = slide?.content;
    const isPresentation = mode === 'presentation';
    const tableFont = isPresentation ? '1.65rem' : '1.4rem';
    const tablePad = isPresentation ? '1rem' : '0.85rem';
    const mnemonicTitleSize = isPresentation ? '4.5rem' : '3rem';
    const mnemonicBodySize = isPresentation ? '1.8rem' : '1.5rem';
    const centerSize = isPresentation ? '2rem' : '1.5rem';
    const branchSize = isPresentation ? '1.5rem' : '1.2rem';
    const statSize = isPresentation ? '4rem' : '3rem';

    if (content?.headers && content?.rows) {
        const { headers, rows } = normalizeSlideTable(content);
        if (!headers.length || !rows.length) {
            return '<p style="font-size:1.4rem;line-height:1.8;color:#334155;">No table rows available.</p>';
        }
        return `
            <div class="slide-table-wrap" data-table-mode="${mode}" style="overflow:auto;width:100%;border-radius:14px;box-shadow:0 8px 24px rgba(0,0,0,0.08);border:1px solid #e2e8f0;">
                <table class="slide-data-table" style="width:100%;border-collapse:collapse;text-align:left;font-size:${tableFont};">
                    <thead>
                        <tr style="background:#f1f5f9;border-bottom:3px solid #cbd5e1;">
                            ${headers.map(h => `<th class="slide-data-table__cell" style="padding:${tablePad};font-weight:700;color:#0f172a;">${escapeHtml(h)}</th>`).join('')}
                        </tr>
                    </thead>
                    <tbody>
                        ${rows.map((row, idx) => `
                            <tr style="background:${idx % 2 === 0 ? 'white' : '#f8fafc'};border-bottom:1px solid #e2e8f0;">
                                ${row.map(cell => `<td class="slide-data-table__cell" style="padding:${tablePad};color:#334155;">${escapeHtml(cell)}</td>`).join('')}
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>`;
    }

    if (content?.mnemonic) {
        return `
            <div style="background:linear-gradient(135deg,#f8fafc,#eef2ff);padding:${isPresentation ? '3rem' : '2rem'};border-left:${isPresentation ? '8px' : '6px'} solid #8b5cf6;border-radius:16px;box-shadow:0 8px 24px rgba(0,0,0,0.06);width:100%;">
                <p style="font-size:${mnemonicTitleSize};font-weight:800;color:#8b5cf6;letter-spacing:3px;margin-bottom:1.5rem;">${escapeHtml(content.mnemonic)}</p>
                <p style="font-size:${mnemonicBodySize};color:#475569;line-height:1.7;">${escapeHtml(content.explanation || '')}</p>
            </div>`;
    }

    if (content?.center) {
        const branches = Array.isArray(content.branches) ? content.branches : [];
        return `
            <div style="text-align:center;margin-bottom:${isPresentation ? '3rem' : '2.5rem'};">
                <span style="background:linear-gradient(135deg,#3b82f6,#1d4ed8);color:white;padding:12px 24px;border-radius:30px;font-weight:700;font-size:${centerSize};box-shadow:0 4px 10px rgba(37,99,235,0.3);">${escapeHtml(displayText(content.center))}</span>
            </div>
            ${branches.length ? `
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:1.5rem;width:100%;">
                    ${branches.map(b => `<div style="background:#eff6ff;padding:1.2rem;border-radius:10px;border:2px solid #bfdbfe;text-align:center;font-size:${branchSize};font-weight:500;color:#1e3a8a;">${escapeHtml(displayText(b))}</div>`).join('')}
                </div>` : ''}`;
    }

    if (Array.isArray(content?.data)) {
        return `
            <div style="display:flex;flex-wrap:wrap;gap:${isPresentation ? '2rem' : '1.5rem'};width:100%;justify-content:center;">
                ${content.data.map(d => {
                    const rawValue = d && typeof d === 'object' ? d.value : d;
                    const label = d && typeof d === 'object' ? (d.label || d.name || d.title || '') : '';
                    const pct = clampPercent(rawValue);
                    const valueLabel = Number.isFinite(Number.parseFloat(String(rawValue ?? '')))
                        ? `${escapeHtml(displayText(rawValue))}${String(rawValue).includes('%') ? '' : '%'}`
                        : escapeHtml(displayText(rawValue));
                    return `
                        <div style="background:white;padding:2rem;border-radius:16px;box-shadow:0 6px 15px rgba(0,0,0,0.05);border:2px solid #e2e8f0;flex:1;min-width:180px;text-align:center;">
                            <div style="height:6px;background:#e2e8f0;border-radius:999px;margin-bottom:1rem;overflow:hidden;"><div style="width:${pct}%;height:100%;background:${tpl.accent};"></div></div>
                            <div style="font-size:${statSize};font-weight:800;color:#10b981;margin-bottom:0.5rem;line-height:1;">${valueLabel}</div>
                            <div style="color:#64748b;font-size:1.1rem;text-transform:uppercase;letter-spacing:1px;font-weight:600;">${escapeHtml(displayText(label))}</div>
                        </div>`;
                }).join('')}
            </div>`;
    }

    return `<p style="font-size:${isPresentation ? '1.6rem' : '1.4rem'};line-height:1.8;color:#334155;white-space:pre-wrap;">${escapeHtml(displayText(content) || JSON.stringify(content, null, 2) || '')}</p>`;
}

/**
 * Tables can be much denser than a normal content slide.  Keep every cell in
 * the 16:9 canvas by stepping down the type and cell padding only when the
 * rendered table needs it.  The content remains normal flowing HTML (not
 * clipped or ellipsized), so it is also preserved in the PPTX rasterisation.
 */
function fitSlideTables(content) {
    if (!content) return;

    const tables = [...content.querySelectorAll('.slide-data-table')];
    tables.forEach(table => {
        const wrap = table.closest('.slide-table-wrap');
        const tableArea = wrap?.parentElement;
        if (!wrap || !tableArea) return;

        const presentationTable = wrap.dataset.tableMode === 'presentation';
        const sizes = presentationTable
            ? [
                [28, 14], [26, 12], [24, 10], [22, 8]
            ]
            : [
                [26, 12], [24, 10], [22, 8], [20, 6]
            ];
        const cells = [...table.querySelectorAll('.slide-data-table__cell')];
        const availableHeight = Math.max(1, tableArea.getBoundingClientRect().height - 4);
        const availableWidth = Math.max(1, tableArea.getBoundingClientRect().width - 2);

        table.style.tableLayout = 'fixed';
        table.style.width = '100%';
        table.style.lineHeight = '1.26';
        wrap.style.overflow = 'visible';

        let selected = sizes[sizes.length - 1];
        for (const candidate of sizes) {
            const [fontSize, padding] = candidate;
            table.style.fontSize = `${fontSize}px`;
            cells.forEach(cell => {
                cell.style.padding = `${padding}px`;
                cell.style.fontSize = `${fontSize}px`;
                cell.style.lineHeight = '1.26';
            });
            const rect = table.getBoundingClientRect();
            selected = candidate;
            if (rect.height <= availableHeight && rect.width <= availableWidth) break;
        }

        table.dataset.fittedFontSize = String(selected[0]);
        table.dataset.fittedCellPadding = String(selected[1]);
    });
}

/**
 * Very long tables cannot stay legible even at the minimum safe table type
 * scale.  Split only those outliers into continuation slides; normal tables
 * stay together and are handled by fitSlideTables above.
 */
function splitLargeTableForSlides(content) {
    if (!content?.headers || !content?.rows) return [content];

    const { headers, rows } = normalizeSlideTable(content);
    const textLength = headers.join('').length + rows.reduce((total, row) =>
        total + row.join('').length, 0);
    if (rows.length <= 4 && textLength <= 950) return [content];

    const rowLimit = 4;
    const characterBudget = 900;
    const chunks = [];
    let currentRows = [];
    let currentLength = headers.join('').length;

    rows.forEach(row => {
        const rowLength = row.join('').length;
        const exceedsLimit = currentRows.length > 0 && (
            currentRows.length >= rowLimit || currentLength + rowLength > characterBudget
        );
        if (exceedsLimit) {
            chunks.push({ headers, rows: currentRows });
            currentRows = [];
            currentLength = headers.join('').length;
        }
        currentRows.push(row);
        currentLength += rowLength;
    });
    if (currentRows.length) chunks.push({ headers, rows: currentRows });
    return chunks.length ? chunks : [content];
}

function splitSlideItems(items, maxItems = 6, characterBudget = 900) {
    const chunks = [];
    let current = [];
    let length = 0;
    (items || []).forEach(item => {
        const itemLength = displayText(item).length;
        if (current.length && (current.length >= maxItems || length + itemLength > characterBudget)) {
            chunks.push(current);
            current = [];
            length = 0;
        }
        current.push(item);
        length += itemLength;
    });
    if (current.length) chunks.push(current);
    return chunks.length ? chunks : [[]];
}

function splitTextForSlides(value, characterBudget = 850) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (!text) return [''];
    const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];
    const chunks = [];
    let current = '';
    sentences.forEach(sentence => {
        const clean = sentence.trim();
        if (!clean) return;
        if (current && current.length + clean.length + 1 > characterBudget) {
            chunks.push(current);
            current = '';
        }
        if (clean.length > characterBudget && !current) {
            const words = clean.split(/\s+/);
            let part = '';
            words.forEach(word => {
                if (part && part.length + word.length + 1 > characterBudget) {
                    chunks.push(part);
                    part = '';
                }
                part += `${part ? ' ' : ''}${word}`;
            });
            current = part;
        } else {
            current += `${current ? ' ' : ''}${clean}`;
        }
    });
    if (current) chunks.push(current);
    return chunks.length ? chunks : [text];
}

function getSlideSourceNotes(slide) {
    const sourceLines = (slide?.references || []).map(reference => {
        const url = normalizeCitationUrl(reference.url);
        return `- ${reference.citation}${url ? ` (${url})` : ''}`;
    });
    (slide?.images || []).forEach(image => {
        const credit = [image.alt, image.attribution, image.source, image.license, image.sourceUrl].filter(Boolean).join(' | ');
        if (credit) sourceLines.push(`- Image: ${credit}`);
    });
    return sourceLines.length ? `[Sources]\n${sourceLines.join('\n')}` : '[Sources]\n- Generated from the loaded infographic; no external asset on this slide.';
}

function generateSlides() {
    if (!currentInfographicData) return;

    const data = currentInfographicData;
    slides = [];
    let truncated = false;

    // Title slide
    slides.push({
        type: 'title',
        title: safeStripReferences(data.title || 'Untitled'),
        subtitle: safeStripReferences(data.summary || '')
    });

    const rawSections = Array.isArray(data.sections) ? data.sections : [];
    const sections = rawSections.length > SLIDE_DECK_MAX_SECTIONS
        ? rawSections.slice(0, SLIDE_DECK_MAX_SECTIONS)
        : rawSections;
    if (rawSections.length > SLIDE_DECK_MAX_SECTIONS) truncated = true;

    // Optional agenda slide(s) summarizing the section titles
    const MAX_AGENDA_ITEMS_PER_SLIDE = 8;
    if (sections.length > 1) {
        const allItems = sections.map(s => safeStripReferences(s.title || '')).filter(Boolean);
        for (let i = 0; i < allItems.length; i += MAX_AGENDA_ITEMS_PER_SLIDE) {
            const chunk = allItems.slice(i, i + MAX_AGENDA_ITEMS_PER_SLIDE);
            const suffix = allItems.length > MAX_AGENDA_ITEMS_PER_SLIDE ? ' (' + (Math.floor(i / MAX_AGENDA_ITEMS_PER_SLIDE) + 1) + '/' + Math.ceil(allItems.length / MAX_AGENDA_ITEMS_PER_SLIDE) + ')' : '';
            slides.push({
                type: 'agenda',
                title: i === 0 ? 'Overview & Learning Objectives' : 'Overview & Learning Objectives' + suffix,
                items: chunk,
                startIndex: i + 1
            });
        }
    }

    const slideBudget = () => SLIDE_DECK_MAX_SLIDES - 2; // reserve end slide (+ title already added)

    // Content slides from sections
    sections.forEach((section, sIdx) => {
        if (slides.length >= slideBudget()) {
            truncated = true;
            return;
        }

        const sectionTitle = safeStripReferences(section.title || `Section ${sIdx + 1}`);
        const sectionType = section.type || 'plain_text';
        const template = classifySlideTemplate(sectionTitle, sectionType);
        // Prefer the template's curated icon; fall back to model-supplied + sanitizer
        const sectionIcon = template.key === 'default'
            ? (typeof sanitizeMaterialIcon === 'function'
                ? sanitizeMaterialIcon(section.icon || 'auto_awesome')
                : (section.icon || 'auto_awesome'))
            : template.icon;
        const colorTheme = section.color_theme || 'blue';

        let content = safeStripReferences(section.content);
        if (Array.isArray(content) && content.length > SLIDE_DECK_MAX_BULLETS_PER_SECTION) {
            content = content.slice(0, SLIDE_DECK_MAX_BULLETS_PER_SECTION);
            truncated = true;
        }

        // Dense tables receive continuation slides before we reach a font size
        // that would compromise readability.  This prevents the final rows
        // from being clipped in fullscreen preview or the exported PowerPoint.
        if (content?.headers && content?.rows) {
            const tableParts = splitLargeTableForSlides(content);
            const references = getVerifiedSectionReferences(section);
            tableParts.forEach((part, partIndex) => {
                if (slides.length >= slideBudget()) {
                    truncated = true;
                    return;
                }
                const suffix = tableParts.length > 1
                    ? ` (${partIndex + 1}/${tableParts.length})`
                    : '';
                slides.push({
                    type: 'content',
                    title: sectionTitle + suffix,
                    content: part,
                    contentType: sectionType,
                    icon: sectionIcon,
                    colorTheme,
                    template,
                    references
                });
            });
            return;
        }

        const references = getVerifiedSectionReferences(section);

        // Use a content and character budget so body text stays at teaching-deck
        // scale instead of being squeezed into a dashboard-like slide.
        if (Array.isArray(content)) {
            const chunks = splitSlideItems(content, 6, 900);
            for (let i = 0; i < chunks.length; i++) {
                if (slides.length >= slideBudget()) {
                    truncated = true;
                    break;
                }
                const chunk = chunks[i];
                const suffix = chunks.length > 1
                    ? ` (${i + 1}/${chunks.length})`
                    : '';
                slides.push({
                    type: 'content',
                    title: sectionTitle + suffix,
                    content: chunk,
                    contentType: sectionType,
                    icon: sectionIcon,
                    colorTheme,
                    template,
                    references
                });
            }
        } else if (typeof content === 'string') {
            const textParts = splitTextForSlides(content, 850);
            textParts.forEach((part, partIndex) => {
                if (slides.length >= slideBudget()) {
                    truncated = true;
                    return;
                }
                slides.push({
                    type: 'content',
                    title: sectionTitle + (textParts.length > 1 ? ` (${partIndex + 1}/${textParts.length})` : ''),
                    content: part,
                    contentType: sectionType,
                    icon: sectionIcon,
                    colorTheme,
                    template,
                    references
                });
            });
        } else {
            slides.push({
                type: 'content',
                title: sectionTitle,
                content,
                contentType: sectionType,
                icon: sectionIcon,
                colorTheme,
                template,
                references
            });
        }
    });

    // Clinical image slides (max 4 images)
    const ci = (data.clinicalImages || clinicalImages || [])
        .filter(hasRenderableClinicalImageUrl)
        .slice(0, 6);
    if (ci.length > 0) {
        slides.push({
            type: 'clinical_image',
            title: 'Clinical Images',
            subtitle: ci.length + ' image(s) attached',
            images: ci
        });
        ci.slice(0, 5).forEach(img => {
            slides.push({
                type: 'clinical_image',
                title: img.alt || 'Clinical Image',
                images: [img]
            });
        });
    }

    // Resolve the teaching sequence instead of ending on an unframed detail.
    slides.push({
        type: 'end',
        title: 'Clinical review complete',
        subtitle: data.title || 'Apply the key findings to diagnosis and management.'
    });

    slides.forEach((slide, index) => {
        slide.slideNumber = index + 1;
        slide.totalSlides = slides.length;
    });

    currentSlideIndex = 0;
    renderSlide();
    renderThumbnails();
    updateSlideIndicator();
    updateSlideDeckActionButtons();

    if (truncated) {
        showSlideDeckToast(
            `Deck capped at ${SLIDE_DECK_MAX_SLIDES} slides for performance. Use Regenerate after trimming sections if needed.`,
            'warning'
        );
    }
}

function renderSlideLegacy() {
    if (slides.length === 0) return;

    const slideContent = document.getElementById('slide-content');
    const slide = slides[currentSlideIndex];

    slideContent.className = 'slide-content';

    if (slide.type === 'title') {
        slideContent.classList.add('title-slide');
        slideContent.innerHTML = `
            <div class="slide-title-emoji" aria-hidden="true">${getSlideEmoji(slide)}</div>
            <h1>${escapeHtml(slide.title)}</h1>
            <p class="slide-subtitle">${escapeHtml(slide.subtitle || '')}</p>
            <p class="slide-deck-tagline">Ophthalmology Clinical Teaching Deck</p>
        `;
    } else if (slide.type === 'section') {
        slideContent.classList.add('section-slide');
        const tpl = slide.template || SLIDE_TEMPLATES.default;
        slideContent.style.background = tpl.bg;
        slideContent.innerHTML = `
            <div style="display:inline-flex;align-items:center;justify-content:center;width:120px;height:120px;border-radius:50%;background:${tpl.accent};color:white;margin-bottom:1.5rem;box-shadow:0 12px 24px rgba(0,0,0,0.15);">
                <span class="material-symbols-rounded" style="font-size:4rem;">${escapeHtml(slide.icon || tpl.icon)}</span>
            </div>
            <div style="font-size:0.9rem;text-transform:uppercase;letter-spacing:3px;color:${tpl.accent};font-weight:700;margin-bottom:0.5rem;">${getSlideEmoji(slide)} ${escapeHtml(tpl.label)}</div>
            <h2 style="color:#0f172a;">${escapeHtml(slide.title)}</h2>
        `;
    } else if (slide.type === 'agenda') {
        slideContent.classList.add('content-slide');
        slideContent.innerHTML = `
            <h3 style="display:flex;align-items:center;gap:10px;font-size:2rem;color:#0f172a;margin-bottom:1.2rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.5rem;width:100%;">
                <span class="material-symbols-rounded" style="color:#2563eb;font-size:2rem;">list_alt</span>
                ${escapeHtml(withSlideEmoji(slide.title, slide))}
            </h3>
            <ol style="list-style:none;padding-left:0;width:100%;">
                ${slide.items.map((item, i) => `
                    <li style="margin-bottom:0.5rem;display:flex;align-items:center;gap:8px;color:#334155;padding:0.4rem 0.75rem;background:#f8fafc;border-radius:8px;border-left:3px solid #3b82f6;font-size:1.2rem;">
                        <span style="display:inline-flex;align-items:center;justify-content:center;min-width:30px;height:30px;border-radius:50%;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:white;font-weight:700;font-size:0.75rem;">${String((slide.startIndex || 1) + i).padStart(2, '0')}</span>
                        <span style="flex:1;">${escapeHtml(item)}</span>
                    </li>
                `).join('')}
            </ol>
        `;
    } else if (slide.type === 'clinical_image') {
        const imgs = slide.images || [];
        const single = imgs.length === 1 && imgs[0];
        if (single) {
            slideContent.classList.add('content-slide');
            slideContent.innerHTML = `
                <h3 style="display:flex;align-items:center;gap:10px;font-size:1.8rem;color:#0f172a;margin-bottom:0.8rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.5rem;width:100%;">
                    <span class="material-symbols-rounded" style="color:#0891b2;font-size:1.8rem;">image</span>
                    ${escapeHtml(slide.title)}
                </h3>
                <div style="flex:1;display:flex;align-items:center;justify-content:center;width:100%;overflow:hidden;">
                    <img src="${single.dataUrl}" alt="${escapeHtml(single.alt)}" style="max-width:100%;max-height:calc(100% - 10px);object-fit:contain;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,0.1);">
                </div>
            `;
        } else {
            slideContent.classList.add('content-slide');
            slideContent.innerHTML = `
                <h3 style="display:flex;align-items:center;gap:10px;font-size:1.8rem;color:#0f172a;margin-bottom:0.8rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.5rem;width:100%;">
                    <span class="material-symbols-rounded" style="color:#0891b2;font-size:1.8rem;">photo_library</span>
                    ${escapeHtml(slide.title)}
                </h3>
                <p style="color:#64748b;margin-bottom:0.8rem;">${escapeHtml(slide.subtitle || '')}</p>
                <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:0.75rem;width:100%;overflow:auto;">
                    ${imgs.map(img => `
                        <div style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;background:#fff;">
                            <img src="${img.dataUrl}" alt="${escapeHtml(img.alt)}" style="width:100%;height:180px;object-fit:cover;display:block;">
                            <div style="padding:4px 8px;font-size:0.7rem;color:#64748b;background:#f8fafc;border-top:1px solid #e2e8f0;">${escapeHtml(img.alt)}</div>
                        </div>
                    `).join('')}
                </div>
            `;
        }
    } else if (slide.type === 'end') {
        slideContent.classList.add('title-slide');
        slideContent.innerHTML = `
            <div class="slide-title-emoji" aria-hidden="true">${getSlideEmoji(slide)}</div>
            <h1>${escapeHtml(slide.title)}</h1>
            <p class="slide-subtitle">${escapeHtml(slide.subtitle || '')}</p>
        `;
    } else {
        slideContent.classList.add('content-slide');
        slideContent.style.background = '';
        const tpl = slide.template || SLIDE_TEMPLATES.default;
        let contentHtml = '';

        if (Array.isArray(slide.content)) {
            const numbered = tpl.key === 'framework' || tpl.key === 'management';
            if (shouldRenderSlideTopicCards(slide.content)) {
                contentHtml = renderSlideTopicCards(slide.content, tpl, { fontSize: '0.95rem' });
            } else {
                contentHtml = renderTemplatedBullets(slide.content, tpl, { fontSize: '1.3rem', numbered });
            }
        } else if (typeof slide.content === 'object' && slide.content !== null) {
            contentHtml = renderSlideStructuredContent(slide, tpl, { mode: 'preview' });
        } else {
            // Enhanced Plain Text Graphical Style
            contentHtml = `
                <div style="background: #f8fafc; padding: 2rem; border-radius: 12px; border-left: 6px solid #3b82f6; box-shadow: 0 4px 12px rgba(0,0,0,0.03);">
                    <p style="font-size: 1.4rem; line-height: 1.8; color: #334155;">${escapeHtml(slide.content)}</p>
                </div>`;
        }

        const headerBadge = tpl.key === 'default' ? '' : `
            <span style="display:inline-flex;align-items:center;gap:6px;margin-left:auto;background:${tpl.accent};color:white;padding:4px 12px;border-radius:999px;font-size:0.75rem;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;">
                <span class="material-symbols-rounded" style="font-size:1rem;">${escapeHtml(tpl.icon)}</span>
                ${escapeHtml(tpl.label)}
            </span>`;
        slideContent.innerHTML = `
            <h3 style="display:flex;align-items:center;gap:12px;border-bottom:3px solid ${tpl.accent}22;padding-bottom:0.9rem;font-size:2rem;color:#0f172a;margin-bottom:1.75rem;width:100%;">
                <span class="material-symbols-rounded" style="color:${tpl.accent};font-size:2.2rem;">${escapeHtml(slide.icon || tpl.icon)}</span>
                <span style="flex:1;">${escapeHtml(withSlideEmoji(slide.title, slide))}</span>
                ${headerBadge}
            </h3>
            <div style="margin-top:0.5rem;width:100%;">
                ${contentHtml}
            </div>
        `;
    }

    // Update thumbnail active state
    document.querySelectorAll('.slide-thumbnail').forEach((thumb, i) => {
        thumb.classList.toggle('active', i === currentSlideIndex);
    });
    requestAnimationFrame(() => {
        fitSlideTables(slideContent);
        syncSlideCanvasScale(document.getElementById('slide-frame'));
    });
}

function renderSlide() {
    if (slides.length === 0) return;
    const slideContent = document.getElementById('slide-content');
    const slide = slides[currentSlideIndex];
    if (!slideContent || !slide) return;
    _renderSlideIntoElement(slideContent, slide);
    document.querySelectorAll('.slide-thumbnail').forEach((thumb, index) => {
        thumb.classList.toggle('active', index === currentSlideIndex);
    });
    requestAnimationFrame(() => {
        fitSlideTables(slideContent);
        fitPptxSlideTypography(slideContent);
        syncSlideCanvasScale(document.getElementById('slide-frame'));
    });
}

function buildSlideThumbnailHtml(slide, i, active) {
    const iconFor = (s) => {
        if (s.type === 'title') return 'title';
        if (s.type === 'section') return s.icon || 'bookmark';
        if (s.type === 'agenda') return 'list_alt';
        if (s.type === 'clinical_image') return 'image';
        if (s.type === 'end') return 'celebration';
        return s.icon || 'description';
    };
    const accentFor = (s) => {
        if (s.type === 'title' || s.type === 'end') return '#0f172a';
        if (s.type === 'agenda') return '#2563eb';
        if (s.type === 'clinical_image') return '#0891b2';
        return s.template?.accent || '#3b82f6';
    };
    const thumbTitle = escapeHtml(slide.title || slide.type || '');
    const thumbLabel = escapeHtml(truncateText(slide.title || slide.type, 22));
    return `<div class="slide-thumbnail ${active ? 'active' : ''}" data-index="${i}" title="Slide ${i + 1}: ${thumbTitle}" style="--thumb-accent:${accentFor(slide)};">
            <span class="slide-thumb-accent" aria-hidden="true"></span>
            <div class="slide-thumb-inner">
                <span class="slide-thumb-emoji" aria-hidden="true">${getSlideEmoji(slide)}</span>
                <span class="material-symbols-rounded slide-thumb-icon">${iconFor(slide)}</span>
                <span class="slide-thumb-num">#${i + 1}</span>
                <span class="slide-thumb-label">${thumbLabel}</span>
            </div>
        </div>`;
}

function renderThumbnails() {
    const container = document.getElementById('slide-thumbnails');
    if (!container) return;

    if (!container.dataset.deckBound) {
        container.dataset.deckBound = '1';
        container.addEventListener('click', (e) => {
            const thumb = e.target.closest('.slide-thumbnail');
            if (!thumb || !container.contains(thumb)) return;
            const idx = parseInt(thumb.dataset.index, 10);
            if (!Number.isFinite(idx) || idx < 0 || idx >= slides.length) return;
            currentSlideIndex = idx;
            renderSlide();
            updateSlideIndicator();
        });
    }

    const gen = ++_thumbnailRenderGen;
    container.innerHTML = '';

    if (slides.length === 0) return;

    let start = 0;
    const renderBatch = () => {
        if (gen !== _thumbnailRenderGen) return;
        const end = Math.min(start + SLIDE_DECK_THUMB_BATCH, slides.length);
        const chunkHtml = [];
        for (let i = start; i < end; i++) {
            chunkHtml.push(buildSlideThumbnailHtml(slides[i], i, i === currentSlideIndex));
        }
        container.insertAdjacentHTML('beforeend', chunkHtml.join(''));
        start = end;
        if (start < slides.length) {
            requestAnimationFrame(renderBatch);
        }
    };

    requestAnimationFrame(renderBatch);
}

function navigateSlide(direction) {
    if (slides.length === 0) return;

    currentSlideIndex += direction;
    if (currentSlideIndex < 0) currentSlideIndex = slides.length - 1;
    if (currentSlideIndex >= slides.length) currentSlideIndex = 0;

    renderSlide();
    updateSlideIndicator();
}

function updateSlideIndicator() {
    const indicator = document.getElementById('slide-indicator');
    if (indicator) {
        indicator.textContent = slides.length > 0
            ? `Slide ${currentSlideIndex + 1} of ${slides.length}`
            : 'Slide 0 of 0';
    }
}

function enterPresentationMode() {
    if (slides.length === 0) return;

    const presentationDiv = document.createElement('div');
    presentationDiv.className = 'presentation-mode';
    presentationDiv.id = 'presentation-mode';
    presentationDiv.tabIndex = -1;

    presentationDiv.innerHTML = `
        <div class="slide-frame">
            <div class="slide-content" id="presentation-slide-content"></div>
        </div>
        <div class="presentation-progress" id="presentation-progress">
            <div class="presentation-progress-bar" id="presentation-progress-bar"></div>
        </div>
        <div class="presentation-controls">
            <button id="pres-prev" title="Previous (\u2190)"><span class="material-symbols-rounded">chevron_left</span></button>
            <button id="pres-fullscreen" title="Toggle Fullscreen (F)"><span class="material-symbols-rounded" id="pres-fs-icon">fullscreen</span></button>
            <span id="pres-indicator" style="color:white;font-size:0.85rem;font-weight:500;padding:0 12px;min-width:90px;text-align:center;opacity:0.9;">1 / ${slides.length}</span>
            <button id="pres-exit" title="Exit (Esc)"><span class="material-symbols-rounded">close</span></button>
            <button id="pres-next" title="Next (\u2192 / Space)"><span class="material-symbols-rounded">chevron_right</span></button>
        </div>
    `;

    document.body.appendChild(presentationDiv);
    observeSlideFrame(presentationDiv.querySelector('.slide-frame'));
    renderPresentationSlide();
    updatePresentationProgress();

    document.getElementById('pres-prev').addEventListener('click', () => {
        navigateSlide(-1);
        renderPresentationSlide();
        updatePresentationProgress();
    });
    document.getElementById('pres-next').addEventListener('click', () => {
        navigateSlide(1);
        renderPresentationSlide();
        updatePresentationProgress();
    });
    document.getElementById('pres-exit').addEventListener('click', exitPresentationMode);
    document.getElementById('pres-fullscreen').addEventListener('click', togglePresentationFullscreen);

    // Sync the fullscreen icon when the user hits Esc / F11
    document.addEventListener('fullscreenchange', syncFullscreenIcon);

    // Keyboard navigation
    document.addEventListener('keydown', handlePresentationKeydown);

    // Auto-hide controls on mouse inactivity
    let hideTimer = null;
    const showControls = () => {
        presentationDiv.classList.remove('controls-hidden');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => presentationDiv.classList.add('controls-hidden'), 2500);
    };
    presentationDiv.addEventListener('mousemove', showControls);
    presentationDiv.addEventListener('touchstart', showControls, { passive: true });
    showControls();

    // Click-to-advance (but ignore clicks on the controls bar)
    presentationDiv.addEventListener('click', (e) => {
        if (e.target.closest('.presentation-controls')) return;
        navigateSlide(1);
        renderPresentationSlide();
        updatePresentationProgress();
    });

    // Request native browser fullscreen
    requestPresentationFullscreen(presentationDiv);

    // Focus so keyboard works immediately
    presentationDiv.focus({ preventScroll: true });
}

function requestPresentationFullscreen(el) {
    try {
        const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
        if (req) {
            const p = req.call(el);
            if (p && typeof p.catch === 'function') {
                p.catch(err => console.warn('[Presentation] Fullscreen request failed:', err));
            }
        }
    } catch (err) {
        console.warn('[Presentation] Fullscreen not supported:', err);
    }
}

function togglePresentationFullscreen() {
    const el = document.getElementById('presentation-mode');
    if (!el) return;
    const inFS = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (inFS) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) exit.call(document);
    } else {
        requestPresentationFullscreen(el);
    }
}

function syncFullscreenIcon() {
    const icon = document.getElementById('pres-fs-icon');
    if (!icon) return;
    const inFS = !!(document.fullscreenElement || document.webkitFullscreenElement);
    icon.textContent = inFS ? 'fullscreen_exit' : 'fullscreen';
}

function updatePresentationProgress() {
    const bar = document.getElementById('presentation-progress-bar');
    const indicator = document.getElementById('pres-indicator');
    if (bar && slides.length > 0) {
        const pct = ((currentSlideIndex + 1) / slides.length) * 100;
        bar.style.width = `${pct}%`;
    }
    if (indicator && slides.length > 0) {
        indicator.textContent = `${currentSlideIndex + 1} / ${slides.length}`;
    }
}

function renderPresentationSlide() {
    const content = document.getElementById('presentation-slide-content');
    if (!content) return;

    const slide = slides[currentSlideIndex];
    content.className = 'slide-content';

    if (slide.type === 'title' || slide.type === 'end') {
        content.classList.add('title-slide');
        content.innerHTML = `
            ${slide.type === 'end' ? '<span class="material-symbols-rounded" style="font-size:5rem;margin-bottom:1.5rem;color:#fbbf24;">auto_awesome</span>' : ''}
            <h1>${escapeHtml(slide.title)}</h1>
            <p>${escapeHtml(slide.subtitle || '')}</p>
        `;
    } else if (slide.type === 'section') {
        const tpl = slide.template || SLIDE_TEMPLATES.default;
        content.classList.add('section-slide');
        content.style.background = tpl.bg;
        content.innerHTML = `
            <div style="display:inline-flex;align-items:center;justify-content:center;width:200px;height:200px;border-radius:50%;background:${tpl.accent};color:white;margin-bottom:2.5rem;box-shadow:0 20px 50px rgba(0,0,0,0.2);">
                <span class="material-symbols-rounded" style="font-size:7rem;">${escapeHtml(slide.icon || tpl.icon)}</span>
            </div>
            <div style="font-size:1.3rem;text-transform:uppercase;letter-spacing:6px;color:${tpl.accent};font-weight:700;margin-bottom:1rem;">${getSlideEmoji(slide)} ${escapeHtml(tpl.label)}</div>
            <h2 style="color:#0f172a;">${escapeHtml(slide.title)}</h2>
        `;
    } else if (slide.type === 'agenda') {
        content.classList.add('content-slide');
        content.innerHTML = `
            <h3 style="display:flex;align-items:center;gap:12px;font-size:2.2rem;color:#0f172a;margin-bottom:1.5rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.6rem;width:100%;">
                <span class="material-symbols-rounded" style="color:#2563eb;font-size:2.2rem;">list_alt</span>
                ${escapeHtml(withSlideEmoji(slide.title, slide))}
            </h3>
            <ol style="list-style:none;padding-left:0;width:100%;">
                ${slide.items.map((item, i) => `
                    <li style="margin-bottom:0.6rem;display:flex;align-items:center;gap:10px;color:#334155;padding:0.5rem 0.9rem;background:#f8fafc;border-radius:10px;border-left:4px solid #3b82f6;font-size:1.35rem;">
                        <span style="display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:white;font-weight:700;font-size:0.85rem;">${String((slide.startIndex || 1) + i).padStart(2, '0')}</span>
                        <span style="flex:1;">${escapeHtml(item)}</span>
                    </li>
                `).join('')}
            </ol>
        `;
    } else if (slide.type === 'clinical_image') {
        const imgs = slide.images || [];
        const single = imgs.length === 1 && imgs[0];
        if (single) {
            content.classList.add('content-slide');
            content.innerHTML = `
                <h3 style="display:flex;align-items:center;gap:12px;font-size:2.2rem;color:#0f172a;margin-bottom:1rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.6rem;width:100%;">
                    <span class="material-symbols-rounded" style="color:#0891b2;font-size:2.2rem;">image</span>
                    ${escapeHtml(slide.title)}
                </h3>
                <div style="flex:1;display:flex;align-items:center;justify-content:center;width:100%;overflow:hidden;">
                    <img src="${single.dataUrl}" alt="${escapeHtml(single.alt)}" style="max-width:100%;max-height:calc(100% - 10px);object-fit:contain;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,0.12);">
                </div>
            `;
        } else {
            content.classList.add('content-slide');
            content.innerHTML = `
                <h3 style="display:flex;align-items:center;gap:12px;font-size:2.2rem;color:#0f172a;margin-bottom:0.8rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.6rem;width:100%;">
                    <span class="material-symbols-rounded" style="color:#0891b2;font-size:2.2rem;">photo_library</span>
                    ${escapeHtml(slide.title)}
                </h3>
                <p style="color:#64748b;margin-bottom:0.8rem;">${escapeHtml(slide.subtitle || '')}</p>
                <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:1rem;width:100%;overflow:auto;">
                    ${imgs.map(img => `
                        <div style="border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;background:#fff;">
                            <img src="${img.dataUrl}" alt="${escapeHtml(img.alt)}" style="width:100%;height:220px;object-fit:cover;display:block;">
                            <div style="padding:6px 10px;font-size:0.85rem;color:#64748b;background:#f8fafc;border-top:1px solid #e2e8f0;">${escapeHtml(img.alt)}</div>
                        </div>
                    `).join('')}
                </div>
            `;
        }
    } else {
        content.classList.add('content-slide');
        content.style.background = '';
        const tpl = slide.template || SLIDE_TEMPLATES.default;
        let contentHtml = '';

        if (Array.isArray(slide.content)) {
            const numbered = tpl.key === 'framework' || tpl.key === 'management';
            if (shouldRenderSlideTopicCards(slide.content)) {
                contentHtml = renderSlideTopicCards(slide.content, tpl, { fontSize: '1.65rem' });
            } else {
                contentHtml = renderTemplatedBullets(slide.content, tpl, { fontSize: '1.75rem', numbered });
            }
        } else if (typeof slide.content === 'object' && slide.content !== null) {
            contentHtml = renderSlideStructuredContent(slide, tpl, { mode: 'presentation' });
        } else {
            contentHtml = `
                <div style="background:${tpl.bg};padding:3rem;border-radius:16px;border-left:10px solid ${tpl.border};box-shadow:0 6px 20px rgba(0,0,0,0.06);width:100%;">
                    <p style="font-size:2rem;line-height:1.8;color:#0f172a;">${escapeHtml(slide.content || '')}</p>
                </div>`;
        }

        const headerBadge = tpl.key === 'default' ? '' : `
            <span style="display:inline-flex;align-items:center;gap:8px;margin-left:auto;background:${tpl.accent};color:white;padding:6px 18px;border-radius:999px;font-size:1rem;font-weight:700;letter-spacing:2px;text-transform:uppercase;">
                <span class="material-symbols-rounded" style="font-size:1.3rem;">${escapeHtml(tpl.icon)}</span>
                ${escapeHtml(tpl.label)}
            </span>`;
        content.innerHTML = `
            <h3 style="display:flex;align-items:center;gap:16px;border-bottom:4px solid ${tpl.accent}33;padding-bottom:1rem;font-size:2.6rem;color:#0f172a;margin-bottom:1.75rem;width:100%;">
                <span class="material-symbols-rounded" style="color:${tpl.accent};font-size:2.8rem;">${escapeHtml(slide.icon || tpl.icon)}</span>
                <span style="flex:1;">${escapeHtml(withSlideEmoji(slide.title, slide))}</span>
                ${headerBadge}
            </h3>
            <div style="margin-top:0.5rem;width:100%;">
                ${contentHtml}
            </div>
        `;
    }
    requestAnimationFrame(() => {
        fitSlideTables(content);
        syncSlideCanvasScale(content.closest('.slide-frame'));
    });
}

function handlePresentationKeydown(e) {
    if (!document.getElementById('presentation-mode')) return;

    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown' || e.key === 'ArrowDown') {
        navigateSlide(1);
        renderPresentationSlide();
        updatePresentationProgress();
        e.preventDefault();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === 'ArrowUp') {
        navigateSlide(-1);
        renderPresentationSlide();
        updatePresentationProgress();
        e.preventDefault();
    } else if (e.key === 'Home') {
        currentSlideIndex = 0;
        renderPresentationSlide();
        updatePresentationProgress();
        e.preventDefault();
    } else if (e.key === 'End') {
        currentSlideIndex = slides.length - 1;
        renderPresentationSlide();
        updatePresentationProgress();
        e.preventDefault();
    } else if (e.key === 'f' || e.key === 'F') {
        togglePresentationFullscreen();
        e.preventDefault();
    } else if (e.key === 'Escape') {
        exitPresentationMode();
    }
}

function exitPresentationMode() {
    const presentation = document.getElementById('presentation-mode');
    if (presentation) {
        presentation.remove();
    }
    document.removeEventListener('keydown', handlePresentationKeydown);
    document.removeEventListener('fullscreenchange', syncFullscreenIcon);
    // Exit native fullscreen if still engaged
    if (document.fullscreenElement || document.webkitFullscreenElement) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) {
            try { exit.call(document); } catch {}
        }
    }
}

function exportSlidesAsHTML() {
    if (slides.length === 0) return;
    const deckTitle = currentInfographicData?.title || 'Presentation';

    const renderExportSlideContent = (slide) => {
        const tpl = slide.template || SLIDE_TEMPLATES.default;
        if (Array.isArray(slide.content)) {
            const numbered = tpl.key === 'framework' || tpl.key === 'management';
            if (shouldRenderSlideTopicCards(slide.content)) {
                return renderSlideTopicCards(slide.content, tpl, { fontSize: '1rem' });
            }
            return renderTemplatedBullets(slide.content, tpl, { fontSize: '1.25rem', numbered });
        }
        if (slide.content && typeof slide.content === 'object') {
            return renderSlideStructuredContent(slide, tpl, { mode: 'preview' });
        }
        const lines = slideContentToTextLines(slide);
        if (lines.length > 1) {
            return `<ul>${lines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`;
        }
        return `<p>${escapeHtml(slide.content || '')}</p>`;
    };

    let html = `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>${escapeHtml(deckTitle)} - Presentation</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Segoe UI', sans-serif; }
        .slide { width: 100vw; height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 4rem; }
        .title-slide { background: linear-gradient(135deg, #1e293b, #334155); color: white; text-align: center; }
        .section-slide { background: linear-gradient(135deg, #3b82f6, #2563eb); color: white; text-align: center; }
        .content-slide { background: white; color: #1f2937; align-items: flex-start; justify-content: flex-start; overflow: auto; }
        h1 { font-size: 3.5rem; margin-bottom: 1rem; }
        h2 { font-size: 3rem; }
        h3 { font-size: 2rem; color: #3b82f6; margin-bottom: 2rem; width: 100%; }
        p { font-size: 1.5rem; opacity: 0.9; }
        ul { font-size: 1.3rem; line-height: 2; list-style: none; }
        .content-slide > ul li::before { content: "▸ "; color: #3b82f6; }
        table { max-width: 100%; }
        @media print { .slide { page-break-after: always; } }
    </style>
</head>
<body>
${slides.map(slide => {
        if (slide.type === 'title' || slide.type === 'end') {
            return `<div class="slide title-slide">
            <h1>${escapeHtml(slide.title)}</h1>
            <p>${escapeHtml(slide.subtitle || '')}</p>
        </div>`;
        } else if (slide.type === 'section') {
            return `<div class="slide section-slide">
            <h2>${escapeHtml(slide.title)}</h2>
        </div>`;
        } else if (slide.type === 'agenda') {
            const startNum = slide.startIndex || 1;
            return `<div class="slide content-slide">
            <h3>${escapeHtml(withSlideEmoji(slide.title, slide))}</h3>
            <ol style="font-size:1.35rem;line-height:1.9;padding-left:2rem;" start="${startNum}">
                ${(slide.items || []).map(item => `<li>${escapeHtml(item)}</li>`).join('')}
            </ol>
        </div>`;
        } else if (slide.type === 'clinical_image') {
            const imgs = slide.images || [];
            const single = imgs.length === 1 && imgs[0];
            if (single) {
                return `<div class="slide content-slide" style="justify-content:center;">
                <h3 style="font-size:2rem;margin-bottom:0.5rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.5rem;">${escapeHtml(slide.title)}</h3>
                <img src="${single.dataUrl}" alt="${escapeHtml(single.alt)}" style="max-width:95%;max-height:75vh;object-fit:contain;border-radius:8px;">
            </div>`;
            }
            return `<div class="slide content-slide">
            <h3 style="font-size:2rem;margin-bottom:0.5rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.5rem;">${escapeHtml(slide.title)}</h3>
            <p>${escapeHtml(slide.subtitle || '')}</p>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:1rem;width:100%;margin-top:1rem;">
                ${imgs.map(img => `
                    <div style="border:1px solid #ddd;border-radius:8px;overflow:hidden;background:#fff;">
                        <img src="${img.dataUrl}" alt="${escapeHtml(img.alt)}" style="width:100%;height:180px;object-fit:cover;display:block;">
                        <div style="padding:6px 10px;font-size:0.85rem;color:#666;background:#f8fafc;border-top:1px solid #ddd;">${escapeHtml(img.alt)}</div>
                    </div>
                `).join('')}
            </div>
        </div>`;
        } else {
            return `<div class="slide content-slide">
            <h3>${escapeHtml(withSlideEmoji(slide.title, slide))}</h3>
            ${renderExportSlideContent(slide)}
        </div>`;
        }
    }).join('\n')}
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${deckTitle.replace(/[^a-z0-9]/gi, '_')}_slides.html`;
    a.click();
    URL.revokeObjectURL(url);
    showSlideDeckToast('HTML slide deck downloaded.', 'success');
}

/**
 * Render a slide's HTML into an offscreen container matching the preview,
 * capture it with html2canvas, and return a PNG data URI.
 */
async function _captureSlideAsImage(slide, slideIndex) {
    // Create offscreen rendering host
    const host = document.createElement('div');
    host.className = 'pptx-render-host';
    host.style.cssText = `
        position: fixed; left: -9999px; top: -9999px;
        width: ${SLIDE_CANVAS_WIDTH}px; height: ${SLIDE_CANVAS_HEIGHT}px;
        overflow: hidden; z-index: -1; pointer-events: none;
        background: #0f172a;
    `;
    // The frame mirrors .slide-frame styling
    const frame = document.createElement('div');
    frame.className = 'slide-frame';
    frame.style.cssText = `
        width: ${SLIDE_CANVAS_WIDTH}px; height: ${SLIDE_CANVAS_HEIGHT}px;
        border-radius: 0; box-shadow: none; position: relative;
    `;

    const content = document.createElement('div');
    content.className = 'slide-content';
    content.id = '_pptx_offscreen_content';
    // Remove the scale transform – render at native 1600×900
    content.style.cssText = `
        position: absolute; left: 0; top: 0;
        width: ${SLIDE_CANVAS_WIDTH}px; height: ${SLIDE_CANVAS_HEIGHT}px;
        transform: none; transform-origin: top left;
        display: flex; flex-direction: column;
        align-items: center; justify-content: center;
        padding: 3rem; text-align: center;
    `;

    frame.appendChild(content);
    host.appendChild(frame);
    document.body.appendChild(host);

    // ── Render slide HTML (mirrors renderPresentationSlide) ──
    try {
        _renderSlideIntoElement(content, slide);

        // Wait a tick for fonts / images to settle
        await new Promise(r => setTimeout(r, 80));
        fitPptxSlideTypography(content);
        fitSlideTables(content);
        await new Promise(r => setTimeout(r, 40));

        const canvas = await html2canvas(frame, {
            width: SLIDE_CANVAS_WIDTH,
            height: SLIDE_CANVAS_HEIGHT,
            scale: 2,              // 2× for crisp output (3200×1800 actual pixels)
            useCORS: true,
            allowTaint: true,
            backgroundColor: null,
            logging: false,
            windowWidth: SLIDE_CANVAS_WIDTH,
            windowHeight: SLIDE_CANVAS_HEIGHT,
        });

        return canvas.toDataURL('image/png');
    } finally {
        host.remove();
    }
}

/**
 * Gives each exported slide its own readable type scale. Sparse slides expand
 * to use their available space; dense ones step down only as far as needed to
 * avoid clipping. This operates before rasterisation, so the PowerPoint image
 * and its preview keep the same visual hierarchy.
 */
function fitPptxSlideTypography(content) {
    if (!content) return;
    const textElements = [...content.querySelectorAll('h1,h2,h3,p,li,td,th,.slide-topic-card__body,.slide-topic-card__label,.slide-flat-list__text')];
    if (!textElements.length) return;

    const baseSizes = textElements.map(element => ({
        element,
        size: Number.parseFloat(getComputedStyle(element).fontSize) || 16
    }));
    const minScale = 0.86;
    const maxScale = 1.08;
    let scale = 1;

    for (let attempt = 0; attempt < 4; attempt += 1) {
        baseSizes.forEach(({ element, size }) => {
            element.style.fontSize = `${Math.max(20, size * scale)}px`;
        });
        const style = getComputedStyle(content);
        const available = Math.max(1, content.clientHeight
            - (Number.parseFloat(style.paddingTop) || 0)
            - (Number.parseFloat(style.paddingBottom) || 0));
        const children = [...content.children];
        const childRects = children.map(child => child.getBoundingClientRect());
        const required = childRects.length
            ? Math.max(...childRects.map(rect => rect.bottom)) - Math.min(...childRects.map(rect => rect.top))
            : content.scrollHeight;
        const target = Math.min(maxScale, Math.max(minScale, scale * (available / required) * 0.97));
        if (Math.abs(target - scale) < 0.015) break;
        scale = target;
    }
    content.dataset.pptxTypographyScale = scale.toFixed(2);
}

/**
 * Populate a slide-content element with the same HTML the presentation mode
 * uses, so html2canvas captures exactly what the user sees fullscreen.
 */
function _renderSlideIntoElement(el, slide) {
    el.className = 'slide-content';

    if (slide.type === 'title' || slide.type === 'end') {
        el.classList.add('title-slide');
        el.innerHTML = `
            ${slide.type === 'end' ? '<span class="material-symbols-rounded" style="font-size:5rem;margin-bottom:1.5rem;color:#fbbf24;">auto_awesome</span>' : ''}
            <div class="slide-title-emoji" aria-hidden="true">${getSlideEmoji(slide)}</div>
            <h1>${escapeHtml(slide.title)}</h1>
            <p class="slide-subtitle">${escapeHtml(slide.subtitle || '')}</p>
            ${slide.type === 'title' ? '<p class="slide-deck-tagline">Ophthalmology Clinical Teaching Deck</p>' : ''}
        `;
    } else if (slide.type === 'section') {
        const tpl = slide.template || SLIDE_TEMPLATES.default;
        el.classList.add('section-slide');
        el.style.background = tpl.bg;
        el.innerHTML = `
            <div style="display:inline-flex;align-items:center;justify-content:center;width:200px;height:200px;border-radius:50%;background:${tpl.accent};color:white;margin-bottom:2.5rem;box-shadow:0 20px 50px rgba(0,0,0,0.2);">
                <span class="material-symbols-rounded" style="font-size:7rem;">${escapeHtml(slide.icon || tpl.icon)}</span>
            </div>
            <div style="font-size:1.3rem;text-transform:uppercase;letter-spacing:6px;color:${tpl.accent};font-weight:700;margin-bottom:1rem;">${getSlideEmoji(slide)} ${escapeHtml(tpl.label)}</div>
            <h2 style="color:#0f172a;">${escapeHtml(slide.title)}</h2>
        `;
    } else if (slide.type === 'agenda') {
        el.classList.add('content-slide');
        el.innerHTML = `
            <h3 style="display:flex;align-items:center;gap:12px;font-size:2.2rem;color:#0f172a;margin-bottom:1.5rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.6rem;width:100%;">
                <span class="material-symbols-rounded" style="color:#2563eb;font-size:2.2rem;">list_alt</span>
                ${escapeHtml(withSlideEmoji(slide.title, slide))}
            </h3>
            <ol class="slide-agenda-list">
                ${(slide.items || []).map((item, i) => `
                    <li>
                        <span style="display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:white;font-weight:700;font-size:0.85rem;">${String((slide.startIndex || 1) + i).padStart(2, '0')}</span>
                        <span style="flex:1;">${escapeHtml(item)}</span>
                    </li>
                `).join('')}
            </ol>
        `;
    } else if (slide.type === 'clinical_image') {
        const imgs = slide.images || [];
        const single = imgs.length === 1 && imgs[0];
        el.classList.add('content-slide');
        if (single) {
            el.innerHTML = `
                <h3 style="display:flex;align-items:center;gap:12px;font-size:2.2rem;color:#0f172a;margin-bottom:1rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.6rem;width:100%;">
                    <span class="material-symbols-rounded" style="color:#0891b2;font-size:2.2rem;">image</span>
                    ${escapeHtml(slide.title)}
                </h3>
                <div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;overflow:hidden;">
                    <img src="${single.dataUrl}" alt="${escapeHtml(single.alt)}" style="max-width:100%;max-height:calc(100% - 54px);object-fit:contain;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,0.12);" crossorigin="anonymous">
                    <div class="slide-image-credit">${escapeHtml([single.source, single.attribution, single.license].filter(Boolean).join(' · ') || single.alt || '')}</div>
                </div>
            `;
        } else {
            el.innerHTML = `
                <h3 style="display:flex;align-items:center;gap:12px;font-size:2.2rem;color:#0f172a;margin-bottom:0.8rem;border-bottom:2px solid #e2e8f0;padding-bottom:0.6rem;width:100%;">
                    <span class="material-symbols-rounded" style="color:#0891b2;font-size:2.2rem;">photo_library</span>
                    ${escapeHtml(slide.title)}
                </h3>
                <p style="color:#64748b;margin-bottom:0.8rem;">${escapeHtml(slide.subtitle || '')}</p>
                <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:1rem;width:100%;overflow:auto;">
                    ${imgs.map(img => `
                        <div style="border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;background:#fff;">
                            <img src="${img.dataUrl}" alt="${escapeHtml(img.alt)}" style="width:100%;height:220px;object-fit:cover;display:block;" crossorigin="anonymous">
                            <div style="padding:8px 10px;font-size:0.95rem;color:#475569;background:#f8fafc;border-top:1px solid #e2e8f0;">${escapeHtml(img.alt)}${img.source ? `<br><small>${escapeHtml([img.source, img.license].filter(Boolean).join(' · '))}</small>` : ''}</div>
                        </div>
                    `).join('')}
                </div>
            `;
        }
    } else {
        el.classList.add('content-slide');
        el.style.background = '';
        const tpl = slide.template || SLIDE_TEMPLATES.default;
        let contentHtml = '';

        if (Array.isArray(slide.content)) {
            const numbered = tpl.key === 'framework' || tpl.key === 'management';
            if (shouldRenderSlideTopicCards(slide.content)) {
                contentHtml = renderSlideTopicCards(slide.content, tpl, { fontSize: '1.15rem' });
            } else {
                contentHtml = renderTemplatedBullets(slide.content, tpl, { fontSize: '1.6rem', numbered });
            }
        } else if (typeof slide.content === 'object' && slide.content !== null) {
            contentHtml = renderSlideStructuredContent(slide, tpl, { mode: 'presentation' });
        } else {
            contentHtml = `
                <div style="background:${tpl.bg};padding:3rem;border-radius:16px;border-left:10px solid ${tpl.border};box-shadow:0 6px 20px rgba(0,0,0,0.06);width:100%;">
                    <p style="font-size:2rem;line-height:1.8;color:#0f172a;">${escapeHtml(slide.content || '')}</p>
                </div>`;
        }

        const headerBadge = tpl.key === 'default' ? '' : `
            <span class="slide-section-label" style="color:${tpl.accent};">${escapeHtml(tpl.label)}</span>`;
        el.innerHTML = `
            <h3 class="slide-content-title" style="--slide-accent:${tpl.accent};">
                <span class="material-symbols-rounded" style="color:${tpl.accent};font-size:2.8rem;">${escapeHtml(slide.icon || tpl.icon)}</span>
                <span style="flex:1;">${escapeHtml(slide.title)}</span>
                ${headerBadge}
            </h3>
            <div class="slide-body">
                ${contentHtml}
            </div>
        `;
    }

    el.insertAdjacentHTML('beforeend', `
        <div class="slide-footer" aria-hidden="true">
            <span>Ophthalmic clinical teaching deck</span>
            <span>${Number(slide.slideNumber) || 1} / ${Number(slide.totalSlides) || 1}</span>
        </div>`);
}

async function exportSlidesAsPPTX() {
    if (slides.length === 0) {
        showSlideDeckToast('Generate slides first.', 'warning');
        return;
    }
    if (typeof PptxGenJS === 'undefined') {
        showSlideDeckToast('PowerPoint library not loaded. Refresh the page.', 'error');
        return;
    }
    if (typeof html2canvas === 'undefined') {
        showSlideDeckToast('html2canvas library not loaded. Refresh the page.', 'error');
        return;
    }

    const exportBtn = document.getElementById('export-slides-pptx-btn');
    if (exportBtn) {
        exportBtn.disabled = true;
        exportBtn.innerHTML = '<span class="material-symbols-rounded rotating">progress_activity</span> Capturing slides…';
    }

    try {
        const pptx = new PptxGenJS();
        pptx.layout = 'LAYOUT_WIDE'; // 13.33 × 7.5 inches
        pptx.author = 'Ophthalmic Infographic Creator';
        pptx.title = currentInfographicData?.title || 'Clinical Slides';
        pptx.subject = 'Ophthalmology teaching deck';

        // Capture each slide as a high-res image and embed into PPTX
        for (let i = 0; i < slides.length; i++) {
            if (exportBtn) {
                exportBtn.innerHTML = `<span class="material-symbols-rounded rotating">progress_activity</span> Slide ${i + 1}/${slides.length}…`;
            }

            try {
                const dataUri = await _captureSlideAsImage(slides[i], i);
                const s = pptx.addSlide();
                s.addImage({
                    data: dataUri,
                    x: 0, y: 0,
                    w: 13.33, h: 7.5,
                    sizing: { type: 'cover', w: 13.33, h: 7.5 }
                });
                if (typeof s.addNotes === 'function') s.addNotes(getSlideSourceNotes(slides[i]));
            } catch (slideErr) {
                console.warn('[PPTX] Slide #' + (i + 1) + ' capture failed, using fallback:', slideErr);
                // Fallback: add a simple text slide
                const s = pptx.addSlide();
                s.background = { color: '1E293B' };
                s.addText(String(slides[i].title || slides[i].type || 'Slide ' + (i + 1)), {
                    x: 0.65, y: 2.5, w: 12.03, h: 2.0,
                    fontSize: 36, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', fit: 'shrink'
                });
                if (typeof s.addNotes === 'function') s.addNotes(getSlideSourceNotes(slides[i]));
            }
        }

        // Append Kanski clinical photos as dedicated slides
        try {
            const kanskiImages = currentInfographicData?.kanskiImages || await loadKanskiFromIDB(currentInfographicData?.title || '');
            if (kanskiImages && kanskiImages.length > 0) {
                const photoAccent = '0891B2';
                const maxImages = 4;

                const scored = kanskiImages.map(img => ({
                    img,
                    kwCount: (img.keywords || []).length
                }));
                scored.sort((a, b) => b.kwCount - a.kwCount || (a.img.pageNum - b.img.pageNum));
                const picked = [];
                const usedNums = new Set();
                for (const entry of scored) {
                    if (picked.length >= maxImages) break;
                    if (usedNums.has(entry.img.pageNum)) continue;
                    const near = picked.some(p => Math.abs(p.img.pageNum - entry.img.pageNum) <= 2);
                    if (near) continue;
                    picked.push(entry);
                    usedNums.add(entry.img.pageNum);
                }
                if (picked.length === 0) picked.push(scored[0]);
                const selected = picked.map(p => p.img);

                // Title slide for the photo section
                const titleSlide = pptx.addSlide();
                titleSlide.background = { color: '0E7490' };
                titleSlide.addText('\uD83D\uDCF7  Kanski Clinical Photos', {
                    x: 0.85, y: 2.5, w: 11.63, h: 1.2,
                    fontSize: 46, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', fit: 'shrink'
                });
                titleSlide.addText(selected.length + ' matched image(s)  \u00b7  p.' + selected.map(i => i.pageNum).join(', p.'), {
                    x: 0.85, y: 3.9, w: 11.63, h: 0.8,
                    fontSize: 16, color: 'BAE6FD', align: 'center'
                });
                if (typeof titleSlide.addNotes === 'function') titleSlide.addNotes('[Sources]\n- Kanski clinical images attached to the loaded infographic.');

                // Image slides (2 per slide)
                const chunkSize = 2;
                for (let start = 0; start < selected.length; start += chunkSize) {
                    const chunk = selected.slice(start, start + chunkSize);
                    const ks = pptx.addSlide();
                    ks.background = { color: 'F0FDFA' };

                    ks.addText('\uD83D\uDCF7  Kanski Clinical Photos', {
                        x: 0.65, y: 0.3, w: 12.03, h: 0.65,
                        fontSize: 35, bold: true, color: photoAccent, fit: 'shrink'
                    });

                    const imgAreaW = 5.5, imgAreaH = 4.5;
                    const imgY = 1.2;
                    const gap = 0.5;
                    const totalW = chunk.length * imgAreaW + (chunk.length - 1) * gap;
                    const startX = (13.33 - totalW) / 2;

                    for (let ci = 0; ci < chunk.length; ci++) {
                        const img = chunk[ci];
                        if (!img.imgUrl) continue;
                        const ix = startX + ci * (imgAreaW + gap);
                        try {
                            const response = await fetch(img.imgUrl);
                            const blob = await response.blob();
                            const dataUri = await new Promise((resolve) => {
                                const reader = new FileReader();
                                reader.onloadend = () => resolve(reader.result);
                                reader.readAsDataURL(blob);
                            });
                            ks.addImage({
                                data: dataUri,
                                x: ix, y: imgY, w: imgAreaW, h: imgAreaH,
                                rounding: true
                            });
                        } catch (imgErr) {
                            ks.addText('[Image p.' + (img.pageNum || '') + ' could not be loaded]', {
                                x: ix, y: imgY, w: imgAreaW, h: imgAreaH,
                                fontSize: 12, color: '94A3B8', align: 'center', valign: 'middle'
                            });
                        }
                        const kw = (img.keywords || []).slice(0, 5).join(', ');
                        ks.addText('Kanski p.' + (img.pageNum || '') + (kw ? ' \u00b7 ' + kw : ''), {
                            x: ix, y: imgY + imgAreaH + 0.05, w: imgAreaW, h: 0.35,
                            fontSize: 10, color: '64748B', align: 'center'
                        });
                    }
                    if (typeof ks.addNotes === 'function') ks.addNotes('[Sources]\n' + chunk.map(img => `- Kanski p.${img.pageNum || ''}: ${(img.keywords || []).join(', ')}`).join('\n'));
                }
            }
        } catch (kanskiErr) {
            console.warn('[PPTX] Could not attach Kanski images:', kanskiErr);
        }

        if (exportBtn) {
            exportBtn.innerHTML = '<span class="material-symbols-rounded rotating">progress_activity</span> Writing file…';
        }

        const safeName = (currentInfographicData?.title || 'slides').replace(/[^a-z0-9]/gi, '_').slice(0, 80);
        await pptx.writeFile({ fileName: `${safeName}_slides.pptx` });
        showSlideDeckToast('PowerPoint (.pptx) downloaded — pixel-perfect!', 'success');
    } catch (err) {
        console.error('[Slide Deck PPTX]', err);
        showSlideDeckToast('Export failed: ' + (err.message || 'Unknown error'), 'error');
    } finally {
        if (exportBtn) {
            exportBtn.disabled = slides.length === 0;
            exportBtn.innerHTML = '<span class="material-symbols-rounded">slideshow</span> Export to PowerPoint';
        }
    }
}

/* ========================================
   COMMUNITY HUB FUNCTIONALITY
   ======================================== */

function setupCommunityHub() {
    const communityBtn = document.getElementById('community-btn');
    const submitCommunityBtn = document.getElementById('submit-community-btn');
    const communityModal = document.getElementById('community-modal');
    const submitModal = document.getElementById('submit-community-modal');
    const previewModal = document.getElementById('community-preview-modal');

    // Close buttons
    const closeCommBtn = document.getElementById('close-community-modal-btn');
    const closeSubmitBtn = document.getElementById('close-submit-modal-btn');
    const closePreviewBtn = document.getElementById('close-preview-modal-btn');
    const cancelSubmitBtn = document.getElementById('cancel-submit-btn');

    // Refresh button
    const refreshBtn = document.getElementById('refresh-community-btn');

    // Tabs
    const tabs = document.querySelectorAll('.community-tab');
    const pendingContent = document.getElementById('pending-content');
    const approvedContent = document.getElementById('approved-content');

    // Lists and counts
    const pendingList = document.getElementById('pending-submissions-list');
    const approvedList = document.getElementById('approved-submissions-list');
    const pendingEmpty = document.getElementById('pending-empty');
    const approvedEmpty = document.getElementById('approved-empty');
    const pendingCount = document.getElementById('pending-count');
    const approvedCount = document.getElementById('approved-count');
    const communityCountBadge = document.getElementById('community-count-badge');
    const deduplicateCommunityBtn = document.getElementById('deduplicate-community-btn');

    // Submit form elements
    const submitterNameInput = document.getElementById('submitter-name');
    const submitPreviewTitle = document.getElementById('submit-preview-title');
    const submitPreviewSummary = document.getElementById('submit-preview-summary');
    const confirmSubmitBtn = document.getElementById('confirm-submit-btn');

    // Preview elements
    const previewTitle = document.getElementById('preview-title');
    const previewAuthor = document.getElementById('preview-author');
    const previewContainer = document.getElementById('preview-infographic-container');
    const previewLikeBtn = document.getElementById('preview-like-btn');
    const previewDownloadBtn = document.getElementById('preview-download-btn');

    let currentPreviewId = null;
    let cachedSubmissions = { submissions: [], approved: [] };
    let communityRefreshTimer = null;
    let communityLoadInFlight = false;
    const COMMUNITY_LIVE_REFRESH_MS = 20000;

    // Check if CommunitySubmissions module is loaded
    function isCommunityModuleLoaded() {
        return typeof window.CommunitySubmissions !== 'undefined';
    }

    // Open Community Modal
    async function openCommunityModal() {
        if (!isCommunityModuleLoaded()) {
            alert('Community module not loaded. Please refresh the page.');
            return;
        }

        communityModal.classList.add('active');
        await loadCommunitySubmissions({ forceRefresh: true });
        startCommunityLiveRefresh();
    }

    // Load submissions. A forced refresh bypasses the five-minute offline cache,
    // so manually refreshing and the live Hub view always show remote updates.
    async function loadCommunitySubmissions({ forceRefresh = false } = {}) {
        if (communityLoadInFlight) return;
        communityLoadInFlight = true;
        try {
            const data = await CommunitySubmissions.getAll({ forceRefresh });
            cachedSubmissions = data;

            const pending = data.submissions || [];
            const approved = data.approved || [];

            // Update counts
            pendingCount.textContent = pending.length;
            approvedCount.textContent = approved.length;

            // Update badge
            if (pending.length > 0) {
                communityCountBadge.textContent = pending.length;
                communityCountBadge.style.display = 'inline';
            } else {
                communityCountBadge.style.display = 'none';
            }

            // Render pending
            renderSubmissionsList(pending, pendingList, pendingEmpty, false);

            // Render approved
            renderSubmissionsList(approved, approvedList, approvedEmpty, true);

        } catch (err) {
            console.error('Error loading community submissions:', err);
        } finally {
            communityLoadInFlight = false;
        }
    }

    function startCommunityLiveRefresh() {
        if (communityRefreshTimer) return;
        communityRefreshTimer = setInterval(() => {
            if (communityModal.classList.contains('active') && document.visibilityState === 'visible') {
                loadCommunitySubmissions({ forceRefresh: true });
            }
        }, COMMUNITY_LIVE_REFRESH_MS);
    }

    function stopCommunityLiveRefresh() {
        if (!communityRefreshTimer) return;
        clearInterval(communityRefreshTimer);
        communityRefreshTimer = null;
    }

    // Render submissions list
    function renderSubmissionsList(submissions, container, emptyElement, isApproved) {
        if (submissions.length === 0) {
            container.innerHTML = '';
            emptyElement.style.display = 'flex';
            return;
        }

        emptyElement.style.display = 'none';
        container.innerHTML = submissions.map(s => CommunitySubmissions.generateCardHTML(s, false)).join('');
    }

    // Tab switching
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');

            const tabName = tab.dataset.tab;
            if (tabName === 'pending') {
                pendingContent.style.display = 'block';
                approvedContent.style.display = 'none';
            } else {
                pendingContent.style.display = 'none';
                approvedContent.style.display = 'block';
            }
        });
    });

    // Deduplicate Approved
    if (deduplicateCommunityBtn) {
        deduplicateCommunityBtn.addEventListener('click', async () => {
            const adminPIN = prompt('Enter admin PIN to deduplicate the gallery:');
            if (adminPIN && CommunitySubmissions.verifyAdmin(adminPIN)) {
                
                const originalText = deduplicateCommunityBtn.innerHTML;
                deduplicateCommunityBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span> Processing...';
                deduplicateCommunityBtn.disabled = true;

                try {
                    const result = await CommunitySubmissions.deduplicateApproved(adminPIN);
                    alert(result.message);
                    if (result.success) {
                        await loadCommunitySubmissions();
                    }
                } catch (err) {
                    console.error('Failed to deduplicate:', err);
                    alert('Error: ' + err.message);
                } finally {
                    deduplicateCommunityBtn.innerHTML = originalText;
                    deduplicateCommunityBtn.disabled = false;
                }
            } else if (adminPIN) {
                alert('Invalid admin PIN.');
            }
        });
    }

    // Open Submit Modal
    function openSubmitModal() {
        if (!currentInfographicData) {
            alert('Please generate an infographic first before submitting to the community.');
            return;
        }

        // Update preview
        submitPreviewTitle.textContent = currentInfographicData.title || 'Untitled Infographic';
        submitPreviewSummary.textContent = currentInfographicData.summary || 'No summary available.';

        // Clear previous name
        submitterNameInput.value = localStorage.getItem('community_username') || '';

        submitModal.classList.add('active');
    }

    // Submit to community
    async function handleSubmitToCommunity() {
        const userName = submitterNameInput.value.trim();

        if (!userName) {
            alert('Please enter your name.');
            submitterNameInput.focus();
            return;
        }

        if (!currentInfographicData) {
            alert('No infographic data to submit.');
            return;
        }

        // Save username for future submissions
        localStorage.setItem('community_username', userName);

        // Show loading state
        const originalText = confirmSubmitBtn.innerHTML;
        confirmSubmitBtn.innerHTML = '<span class="material-symbols-rounded">sync</span> Publishing...';
        confirmSubmitBtn.disabled = true;

        try {
            const result = await CommunitySubmissions.submit(currentInfographicData, userName);

            if (result.success) {
                alert(result.message);
                submitModal.classList.remove('active');

                // Refresh community list if modal is open
                if (communityModal.classList.contains('active')) {
                    await loadCommunitySubmissions({ forceRefresh: true });
                }
            } else {
                alert('Submission failed: ' + result.message);
            }
        } catch (err) {
            console.error('Submission error:', err);
            alert('An error occurred while submitting. Please try again.');
        } finally {
            confirmSubmitBtn.innerHTML = originalText;
            confirmSubmitBtn.disabled = false;
        }
    }

    // Preview submission
    window.handlePreviewSubmission = async function (submissionId) {
        currentPreviewId = submissionId;

        // Find submission
        let submission = (cachedSubmissions.submissions || []).find(s => s.id === submissionId);
        if (!submission) {
            submission = (cachedSubmissions.approved || []).find(s => s.id === submissionId);
        }

        if (!submission) {
            alert('Could not find submission.');
            return;
        }

        // Update preview modal
        previewTitle.textContent = submission.title;
        previewAuthor.innerHTML = `<span class="material-symbols-rounded">person</span> ${submission.userName}`;

        // The full infographic content lives in its own repo file - fetch on demand
        let contentData = null;
        if (typeof CommunitySubmissions.getSubmissionData === 'function') {
            const full = await CommunitySubmissions.getSubmissionData(submissionId);
            contentData = full && full.data ? full.data : null;
        } else {
            contentData = submission.data || null;
        }

        // Render the infographic preview (simplified)
        if (contentData) {
            previewContainer.innerHTML = `
                <div style="background: white; padding: 2rem; border-radius: 12px;">
                    <h2 style="margin-bottom: 1rem; color: #1f2937;">${submission.title}</h2>
                    <p style="color: #6b7280; margin-bottom: 1.5rem;">${submission.summary || ''}</p>
                    ${contentData.sections ? `
                        <div style="display: grid; gap: 1rem;">
                            ${contentData.sections.slice(0, 3).map(section => `
                                <div style="background: #f8fafc; padding: 1rem; border-radius: 8px; border-left: 4px solid #3b82f6;">
                                    <h4 style="margin: 0 0 0.5rem 0; color: #334155;">${section.title || 'Section'}</h4>
                                    <p style="margin: 0; font-size: 0.9rem; color: #64748b;">
                                        ${Array.isArray(section.content)
                    ? section.content.slice(0, 3).join(', ') + (section.content.length > 3 ? '...' : '')
                    : (typeof section.content === 'string' ? section.content.substring(0, 150) : 'Content available')}
                                    </p>
                                </div>
                            `).join('')}
                            ${contentData.sections.length > 3 ? `
                                <p style="text-align: center; color: #9ca3af; font-style: italic;">
                                    ...and ${contentData.sections.length - 3} more sections
                                </p>
                            ` : ''}
                        </div>
                    ` : '<p style="color: #9ca3af;">Full content available after download.</p>'}
                </div>
            `;
        } else {
            previewContainer.innerHTML = '<p style="text-align: center; color: #9ca3af;">Preview not available. The content data may no longer exist.</p>';
        }

        previewModal.classList.add('active');
    };

    // Load submission directly
    window.handleLoadCommunitySubmission = async function (submissionId) {
        // Find in cached submissions
        let submission = (cachedSubmissions.submissions || []).find(s => s.id === submissionId);
        if (!submission) {
            submission = (cachedSubmissions.approved || []).find(s => s.id === submissionId);
        }

        // The full infographic content lives in its own repo file - fetch on demand
        let full = null;
        if (typeof CommunitySubmissions.getSubmissionData === 'function') {
            full = await CommunitySubmissions.getSubmissionData(submissionId);
        }
        const contentData = full && full.data ? full.data : (submission ? submission.data : null);

        if (contentData) {
            if (confirm(`Load "${submission.title}"? This will replace your current workspace content.`)) {
                // Check local library for user's chapterId override
                try {
                    const localLib = getLibraryCache();
                    const localItem = localLib.find(i => i.title === submission.title);
                    if (localItem && localItem.chapterId) {
                        contentData.chapterId = localItem.chapterId;
                    }
                } catch { /* ignore */ }
                clinicalImages = [];
                currentInfographicData = contentData;
                renderInfographic(contentData);
                communityModal.classList.remove('active');
                // Optional: Scroll to top
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        } else {
            const authorInfo = submission?.userName ? `\n\nOriginal author: ${submission.userName}` : '';
            alert(
                `⚠️ Unable to load this infographic.\n\n` +
                `The content data is missing or corrupted.${authorInfo}\n\n` +
                `Please contact the original uploader and ask them to resubmit this infographic to the Community Hub.`
            );
        }
    };

    // Like submission
    window.handleLikeSubmission = async function (submissionId) {
        try {
            const result = await CommunitySubmissions.like(submissionId);

            if (result.success) {
                // Update the like count in UI
                const card = document.querySelector(`.community-card[data-id="${submissionId}"]`);
                if (card) {
                    const likesCount = card.querySelector('.likes-count');
                    if (likesCount) {
                        likesCount.innerHTML = `<span class="material-symbols-rounded">favorite</span> ${result.likes}`;
                    }
                }
            } else {
                alert(result.message || 'Could not like submission.');
            }
        } catch (err) {
            console.error('Like error:', err);
        }
    };

    // Download submission to local library
    window.handleDownloadSubmission = async function (submissionId) {
        try {
            // First attempt (no overwrite)
            let result = await CommunitySubmissions.downloadToLibrary(submissionId, false);

            if (result.success) {
                alert(result.message);
            } else if (result.status === 'duplicate') {
                // Handle duplicate with replace option
                if (confirm(result.message + "\n\nDo you want to replace the existing infographic with this one?")) {
                    // Second attempt (with overwrite)
                    result = await CommunitySubmissions.downloadToLibrary(submissionId, true);
                    if (result.success) {
                        alert(result.message);
                    } else {
                        alert(result.message || 'Could not replace infographic.');
                    }
                }
            } else {
                alert(result.message || 'Could not download.');
            }
        } catch (err) {
            console.error('Download error:', err);
            alert('An error occurred while downloading.');
        }
    };

    // Approve submission (admin action from community hub)
    window.handleApproveSubmission = async function (submissionId) {
        const adminPIN = prompt('Enter admin PIN to approve this submission:');
        if (!adminPIN) return;

        try {
            const result = await CommunitySubmissions.approve(submissionId, adminPIN);
            if (result.success) {
                alert('Submission approved successfully!');
                await loadCommunitySubmissions();
            } else {
                alert(result.message || 'Failed to approve submission.');
            }
        } catch (err) {
            console.error('Approve error:', err);
            alert('An error occurred while approving.');
        }
    };

    // Reject submission (admin action from community hub)
    window.handleRejectSubmission = async function (submissionId) {
        const adminPIN = prompt('Enter admin PIN to reject this submission:');
        if (!adminPIN) return;

        if (!confirm('Are you sure you want to reject and permanently delete this submission?')) return;

        try {
            const result = await CommunitySubmissions.reject(submissionId, adminPIN);
            if (result.success) {
                alert('Submission rejected and removed.');
                await loadCommunitySubmissions();
            } else {
                alert(result.message || 'Failed to reject submission.');
            }
        } catch (err) {
            console.error('Reject error:', err);
            alert('An error occurred while rejecting.');
        }
    };

    // Event Listeners
    if (communityBtn) {
        communityBtn.addEventListener('click', openCommunityModal);
    }

    if (submitCommunityBtn) {
        submitCommunityBtn.addEventListener('click', openSubmitModal);
    }

    // Bulk import state for pause/resume/stop
    let bulkImportPaused = false;
    let bulkImportStopped = false;

    function createBulkControls(parentEl) {
        bulkImportPaused = false;
        bulkImportStopped = false;
        let controlsDiv = parentEl.querySelector('.bulk-controls');
        if (controlsDiv) controlsDiv.remove();
        controlsDiv = document.createElement('div');
        controlsDiv.className = 'bulk-controls';
        controlsDiv.style.cssText = 'display:flex;gap:6px;margin-top:6px;';

        const pauseBtn = document.createElement('button');
        pauseBtn.className = 'btn-secondary';
        pauseBtn.style.cssText = 'padding:4px 10px;font-size:0.8rem;display:flex;align-items:center;gap:4px;border-radius:6px;cursor:pointer;border:1px solid #cbd5e1;background:#f8fafc;';
        pauseBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size:16px;">pause</span> Pause';
        pauseBtn.addEventListener('click', () => {
            bulkImportPaused = !bulkImportPaused;
            pauseBtn.innerHTML = bulkImportPaused
                ? '<span class="material-symbols-rounded" style="font-size:16px;">play_arrow</span> Resume'
                : '<span class="material-symbols-rounded" style="font-size:16px;">pause</span> Pause';
            pauseBtn.style.background = bulkImportPaused ? '#fef3c7' : '#f8fafc';
            pauseBtn.style.borderColor = bulkImportPaused ? '#f59e0b' : '#cbd5e1';
        });

        const stopBtn = document.createElement('button');
        stopBtn.className = 'btn-secondary';
        stopBtn.style.cssText = 'padding:4px 10px;font-size:0.8rem;display:flex;align-items:center;gap:4px;border-radius:6px;cursor:pointer;border:1px solid #fca5a5;background:#fef2f2;color:#dc2626;';
        stopBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size:16px;">stop</span> Stop';
        stopBtn.addEventListener('click', () => {
            bulkImportStopped = true;
            stopBtn.disabled = true;
            stopBtn.style.opacity = '0.5';
        });

        controlsDiv.appendChild(pauseBtn);
        controlsDiv.appendChild(stopBtn);
        parentEl.appendChild(controlsDiv);
        return controlsDiv;
    }

    function removeBulkControls(parentEl) {
        const c = parentEl.querySelector('.bulk-controls');
        if (c) c.remove();
    }

    async function waitWhilePaused() {
        while (bulkImportPaused && !bulkImportStopped) {
            await new Promise(r => setTimeout(r, 200));
        }
    }

    async function runBulkImport(items, btn, progressEl, replaceExisting, parentForControls) {
        btn.disabled = true;
        const originalHTML = btn.innerHTML;
        btn.innerHTML = '<span class="material-symbols-rounded">sync</span> Processing...';

        if (progressEl) {
            progressEl.style.display = 'flex';
            progressEl.className = 'bulk-progress';
        }

        const controlsContainer = parentForControls || btn.parentElement;
        const controlsDiv = createBulkControls(controlsContainer);

        let added = 0, replaced = 0, skipped = 0, failed = 0;

        for (let i = 0; i < items.length; i++) {
            if (bulkImportStopped) break;
            await waitWhilePaused();
            if (bulkImportStopped) break;

            const submission = items[i];
            if (progressEl) {
                progressEl.textContent = `Processing ${i + 1}/${items.length}...` + (bulkImportPaused ? ' (Paused)' : '');
            }

            try {
                let result = await CommunitySubmissions.downloadToLibrary(submission.id, false);
                if (result.success) {
                    added++;
                } else if (result.status === 'duplicate' && replaceExisting) {
                    result = await CommunitySubmissions.downloadToLibrary(submission.id, true);
                    if (result.success) replaced++;
                    else failed++;
                } else if (result.status === 'duplicate') {
                    skipped++;
                } else {
                    failed++;
                }
            } catch (err) {
                console.error(`Failed to add ${submission.title}:`, err);
                failed++;
            }
        }

        removeBulkControls(controlsContainer);

        const wasStopped = bulkImportStopped;
        if (progressEl) {
            progressEl.className = 'bulk-progress success';
            progressEl.textContent = `${wasStopped ? 'Stopped' : 'Done'}: ${added} added, ${replaced} replaced, ${skipped} skipped, ${failed} failed`;
        }

        btn.disabled = false;
        btn.innerHTML = originalHTML;

        let msg = `Bulk import ${wasStopped ? 'stopped' : 'complete'}!\n\n✓ Added: ${added}`;
        if (replaced > 0) msg += `\n↻ Replaced: ${replaced}`;
        if (skipped > 0) msg += `\n⊘ Skipped: ${skipped}`;
        if (failed > 0) msg += `\n✗ Failed: ${failed}`;
        alert(msg);
    }

    // Add All to Library button (Bulk download approved submissions)
    const addAllToLibraryBtn = document.getElementById('add-all-to-library-btn');
    const addAllProgress = document.getElementById('add-all-progress');

    if (addAllToLibraryBtn) {
        addAllToLibraryBtn.addEventListener('click', async () => {
            const approved = cachedSubmissions.approved || [];

            if (approved.length === 0) {
                alert('No approved infographics to add.');
                return;
            }

            const replaceExisting = confirm(
                `Add all ${approved.length} approved infographics to your library?\n\n` +
                `Click OK to REPLACE existing duplicates with updated versions.\n` +
                `Click Cancel to skip duplicates (keep existing).`
            );

            if (!replaceExisting) {
                if (!confirm(`Add all ${approved.length} infographics, SKIPPING any that already exist in your library?`)) {
                    return;
                }
            }

            await runBulkImport(approved, addAllToLibraryBtn, addAllProgress, replaceExisting);
        });
    }

    // Add All to Library button (Bulk download PENDING / New Uploads)
    const addAllPendingBtn = document.getElementById('add-all-pending-to-library-btn');
    const addAllPendingProgress = document.getElementById('add-all-pending-progress');

    if (addAllPendingBtn) {
        addAllPendingBtn.addEventListener('click', async () => {
            const pending = cachedSubmissions.submissions || [];

            if (pending.length === 0) {
                alert('No new uploads to add.');
                return;
            }

            const replaceExisting = confirm(
                `Add all ${pending.length} new uploads to your library?\n\n` +
                `Click OK to REPLACE existing duplicates with updated versions.\n` +
                `Click Cancel to skip duplicates (keep existing).`
            );

            if (!replaceExisting) {
                if (!confirm(`Add all ${pending.length} uploads, SKIPPING any that already exist in your library?`)) {
                    return;
                }
            }

            await runBulkImport(pending, addAllPendingBtn, addAllPendingProgress, replaceExisting);
        });
    }

    if (closeCommBtn) {
        closeCommBtn.addEventListener('click', () => {
            communityModal.classList.remove('active');
            stopCommunityLiveRefresh();
        });
    }

    if (closeSubmitBtn) {
        closeSubmitBtn.addEventListener('click', () => {
            submitModal.classList.remove('active');
        });
    }

    if (cancelSubmitBtn) {
        cancelSubmitBtn.addEventListener('click', () => {
            submitModal.classList.remove('active');
        });
    }

    if (closePreviewBtn) {
        closePreviewBtn.addEventListener('click', () => {
            previewModal.classList.remove('active');
            currentPreviewId = null;
        });
    }

    if (refreshBtn) {
        refreshBtn.addEventListener('click', async () => {
            refreshBtn.classList.add('rotating');
            await loadCommunitySubmissions({ forceRefresh: true });
            setTimeout(() => refreshBtn.classList.remove('rotating'), 500);
        });
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && communityModal.classList.contains('active')) {
            loadCommunitySubmissions({ forceRefresh: true });
        }
    });

    if (confirmSubmitBtn) {
        confirmSubmitBtn.addEventListener('click', handleSubmitToCommunity);
    }

    if (previewLikeBtn) {
        previewLikeBtn.addEventListener('click', () => {
            if (currentPreviewId) {
                handleLikeSubmission(currentPreviewId);
            }
        });
    }

    if (previewDownloadBtn) {
        previewDownloadBtn.addEventListener('click', () => {
            if (currentPreviewId) {
                handleDownloadSubmission(currentPreviewId);
                previewModal.classList.remove('active');
            }
        });
    }

    // Close modals on overlay click
    [communityModal, submitModal, previewModal].forEach(modal => {
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.classList.remove('active');
                    if (modal === communityModal) stopCommunityLiveRefresh();
                }
            });
        }
    });

    console.log('Community Hub initialized.');
}

/* ========================================
   BACKGROUND MUSIC PLAYER
   ======================================== */

function setupMusicPlayer() {
    const musicToggle = document.getElementById('music-toggle');
    const musicPanel = document.getElementById('music-panel');
    const musicIcon = document.getElementById('music-icon');
    const musicAudio = document.getElementById('music-audio');
    const playPauseBtn = document.getElementById('music-play-pause');
    const volumeSlider = document.getElementById('music-volume');
    const musicStatus = document.getElementById('music-status');
    const stationBtns = document.querySelectorAll('.station-btn');

    if (!musicToggle || !musicAudio) return;

    // Radio station URLs (public streams)
    const stations = {
        classical: {
            name: 'Classical FM',
            // Using Classic FM UK stream
            url: 'https://media-ice.musicradio.com/ClassicFMMP3',
            fallback: 'https://stream.classicfm.com/classicfm.mp3'
        },
        'heart-london': {
            name: 'Heart London',
            url: 'https://media-ice.musicradio.com/HeartLondonMP3',
            fallback: 'https://icecast.thisisdax.com/HeartLondonMP3'
        },
        jazz: {
            name: 'Jazz UK — JFSR',
            url: 'https://s2.radio.co/s22ae5a8a6/listen',
            fallback: 'https://s2.radio.co/s22ae5a8a6/low'
        },
        'film-scores': {
            name: 'Classic FM Movies',
            // Classic FM Movies features orchestral film music, including fantasy scores.
            url: 'https://media-ice.musicradio.com/ClassicFMMoviesMP3',
            fallback: 'https://icecast.thisisdax.com/ClassicFMMoviesMP3'
        },
        'chill-london': {
            name: 'Chill Out London',
            url: 'https://media-ice.musicradio.com/SmoothChillMP3',
            fallback: 'https://stream.chillout.de/chillout/stream/mp3'
        },
        quran: {
            name: 'Quran - Al Minshawi',
            // Correct Quran radio stream - Mohammed Siddiq Al-Minshawi (Mujawwad)
            url: 'https://backup.qurango.net/radio/mohammed_siddiq_alminshawi_mojawwad',
            fallback: 'https://qurango.net/radio/mohammed_siddiq_alminshawi_mojawwad'
        }
    };

    let currentStation = null;
    let isPlaying = false;

    // Toggle panel
    musicToggle.addEventListener('click', () => {
        musicPanel.classList.toggle('hidden');
    });

    // Close panel when clicking outside
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.music-player')) {
            musicPanel.classList.add('hidden');
        }
    });

    // Station selection
    stationBtns.forEach(btn => {
        btn.addEventListener('click', async () => {
            const stationId = btn.dataset.station;
            const station = stations[stationId];

            if (!station) return;

            // Update UI
            stationBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            currentStation = stationId;
            playPauseBtn.disabled = false;

            // Set status
            musicStatus.textContent = `Loading ${station.name}...`;
            musicStatus.className = 'music-status loading';

            // Try to load the stream
            try {
                musicAudio.src = station.url;
                musicAudio.volume = volumeSlider.value / 100;

                await musicAudio.play();
                isPlaying = true;
                updatePlayPauseIcon();
                musicStatus.textContent = `Playing: ${station.name}`;
                musicStatus.className = 'music-status playing';
                musicToggle.classList.add('playing');

            } catch (err) {
                console.log('Primary stream failed, trying fallback...', err);

                // Try fallback
                try {
                    musicAudio.src = station.fallback;
                    await musicAudio.play();
                    isPlaying = true;
                    updatePlayPauseIcon();
                    musicStatus.textContent = `Playing: ${station.name}`;
                    musicStatus.className = 'music-status playing';
                    musicToggle.classList.add('playing');

                } catch (fallbackErr) {
                    console.error('Fallback also failed:', fallbackErr);
                    musicStatus.textContent = 'Stream unavailable. Try again later.';
                    musicStatus.className = 'music-status error';
                    isPlaying = false;
                    updatePlayPauseIcon();
                }
            }
        });
    });

    // Play/Pause
    playPauseBtn.addEventListener('click', () => {
        if (!currentStation) return;

        if (isPlaying) {
            musicAudio.pause();
            isPlaying = false;
            musicStatus.textContent = 'Paused';
            musicStatus.className = 'music-status';
            musicToggle.classList.remove('playing');
        } else {
            musicAudio.play().then(() => {
                isPlaying = true;
                musicStatus.textContent = `Playing: ${stations[currentStation].name}`;
                musicStatus.className = 'music-status playing';
                musicToggle.classList.add('playing');
            }).catch(err => {
                console.error('Play failed:', err);
                musicStatus.textContent = 'Playback failed';
                musicStatus.className = 'music-status error';
            });
        }
        updatePlayPauseIcon();
    });

    function updatePlayPauseIcon() {
        const icon = playPauseBtn.querySelector('.material-symbols-rounded');
        if (icon) {
            icon.textContent = isPlaying ? 'pause' : 'play_arrow';
        }
        musicIcon.textContent = isPlaying ? 'music_note' : 'music_off';
    }

    // Volume control
    volumeSlider.addEventListener('input', () => {
        musicAudio.volume = volumeSlider.value / 100;
    });

    // Handle audio errors
    musicAudio.addEventListener('error', () => {
        musicStatus.textContent = 'Stream error. Try another station.';
        musicStatus.className = 'music-status error';
        isPlaying = false;
        updatePlayPauseIcon();
        musicToggle.classList.remove('playing');
    });

    // Handle stream end/stall
    musicAudio.addEventListener('stalled', () => {
        musicStatus.textContent = 'Buffering...';
        musicStatus.className = 'music-status loading';
    });

    musicAudio.addEventListener('playing', () => {
        if (currentStation) {
            musicStatus.textContent = `Playing: ${stations[currentStation].name}`;
            musicStatus.className = 'music-status playing';
        }
    });

    console.log('Music player initialized.');
}

/* ========================================
   KANSKI CLINICAL PHOTOS — IndexedDB STORAGE
   Stores large image data in IndexedDB
   (localStorage has a 5-10MB limit)
   ======================================== */

const KANSKI_DB_NAME = 'KanskiImagesDB';
// Version 2 repairs browsers where the earlier clinical-image opener created
// the database before its shared `images` store existed.
const KANSKI_DB_VERSION = 2;
const KANSKI_STORE_NAME = 'images';

function openKanskiDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(KANSKI_DB_NAME, KANSKI_DB_VERSION);
        request.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(KANSKI_STORE_NAME)) {
                db.createObjectStore(KANSKI_STORE_NAME, { keyPath: 'id' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function saveKanskiToIDB(infographicTitle, images) {
    try {
        const db = await openKanskiDB();
        const tx = db.transaction(KANSKI_STORE_NAME, 'readwrite');
        const store = tx.objectStore(KANSKI_STORE_NAME);
        // Key = title hash to avoid special chars issues
        const id = 'kanski_' + btoa(unescape(encodeURIComponent(infographicTitle))).replace(/[^a-zA-Z0-9]/g, '_');
        store.put({
            id,
            title: infographicTitle,
            images: images, // [{pageNum, imgUrl, keywords}]
            savedAt: Date.now()
        });
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
        db.close();
        console.log(`[Kanski IDB] Saved ${images.length} images for "${infographicTitle}"`);
        return true;
    } catch (err) {
        console.error('[Kanski IDB] Save error:', err);
        return false;
    }
}

async function loadKanskiFromIDB(infographicTitle) {
    try {
        const db = await openKanskiDB();
        const tx = db.transaction(KANSKI_STORE_NAME, 'readonly');
        const store = tx.objectStore(KANSKI_STORE_NAME);
        const id = 'kanski_' + btoa(unescape(encodeURIComponent(infographicTitle))).replace(/[^a-zA-Z0-9]/g, '_');
        const result = await new Promise((resolve, reject) => {
            const req = store.get(id);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        db.close();
        if (result && result.images && result.images.length > 0) {
            console.log(`[Kanski IDB] Loaded ${result.images.length} images for "${infographicTitle}"`);
            return result.images;
        }
        return null;
    } catch (err) {
        console.error('[Kanski IDB] Load error:', err);
        return null;
    }
}

async function deleteKanskiFromIDB(infographicTitle) {
    try {
        const db = await openKanskiDB();
        const tx = db.transaction(KANSKI_STORE_NAME, 'readwrite');
        const store = tx.objectStore(KANSKI_STORE_NAME);
        const id = 'kanski_' + btoa(unescape(encodeURIComponent(infographicTitle))).replace(/[^a-zA-Z0-9]/g, '_');
        store.delete(id);
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
        db.close();
        console.log(`[Kanski IDB] Deleted images for "${infographicTitle}"`);
        return true;
    } catch (err) {
        console.error('[Kanski IDB] Delete error:', err);
        return false;
    }
}

// Expose Kanski IDB functions globally so community-submissions.js can access them
// (script.js is loaded as type="module", scoping its functions)
window.saveKanskiToIDB = saveKanskiToIDB;
window.getLibraryCache = getLibraryCache;
window.saveLibraryToIDB = saveLibraryToIDB;
window.loadLibraryFromIDB = loadLibraryFromIDB;
window.loadKanskiFromIDB = loadKanskiFromIDB;

/* ========================================
   KANSKI CLINICAL PHOTOS — ADHERED IMAGE LOADER
   Restores permanently saved Kanski images
   when an infographic is loaded
   ======================================== */

function loadAdheredKanskiImages(data) {
    if (!data || !data.title) return;

    // Check localStorage for the lightweight meta flag
    let hasAdhered = false;
    try {
        const library = getLibraryCache();
        const item = library.find(i => i.title === data.title);
        hasAdhered = item && item.kanskiMeta && item.kanskiMeta.length > 0;
    } catch { /* ignore */ }

    if (!hasAdhered) return;

    // Load actual images from IndexedDB (async)
    loadKanskiFromIDB(data.title).then(kanskiImages => {
        if (!kanskiImages || kanskiImages.length === 0) {
            console.warn('[Kanski] Meta flag exists but no images in IndexedDB for:', data.title);
            return;
        }

        const posterGrid = document.querySelector('.poster-grid');
        if (!posterGrid) return;

        // Remove any existing Kanski section
        const existing = posterGrid.querySelector('#kanski-images-section');
        if (existing) existing.remove();

        // Inject Kanski image toggle CSS once
        if (!document.getElementById('kanski-img-toggle-style')) {
            const s = document.createElement('style');
            s.id = 'kanski-img-toggle-style';
            s.textContent = `.kanski-img-toggle { max-height: 300px; object-fit: cover; cursor: pointer; transition: max-height 0.3s ease; width: 100%; display: block; }
            .kanski-img-toggle.kanski-img-expanded { max-height: none; object-fit: contain; }`;
            document.head.appendChild(s);
        }

        // Create the Kanski section
        const kanskiSection = document.createElement('div');
        kanskiSection.id = 'kanski-images-section';
        kanskiSection.className = 'poster-card card-key_point col-span-2 theme-blue';
        kanskiSection.style.cssText = 'animation-delay: 0ms;';
        kanskiSection.innerHTML = `
            <h3 class="card-title" style="color: #0e7490;">
                <div class="icon-box" style="background: linear-gradient(135deg, #0891b2, #0e7490);"><span class="material-symbols-rounded">photo_library</span></div>
                Kanski Clinical Photos
                <span style="font-size: 0.7rem; font-weight: 500; color: #059669; margin-left: 6px; padding: 2px 8px; background: #d1fae5; border-radius: 12px;">
                    <span class="material-symbols-rounded" style="font-size: 0.7rem; vertical-align: middle;">push_pin</span> Adhered
                </span>
                <span style="font-size: 0.75rem; font-weight: 400; color: #64748b; margin-left: auto;">
                    ${kanskiImages.length} image(s)
                </span>
            </h3>
            <div style="display: flex; gap: 0.5rem; margin: 0.5rem 0; flex-wrap: wrap;">
                <button id="kanski-adhered-remove-btn" class="btn-small" title="Remove Kanski images from this infographic"
                    style="display: flex; align-items: center; gap: 4px; padding: 6px 14px; border-radius: 6px; font-weight: 600; font-size: 0.8rem;
                    background: linear-gradient(135deg, #ef4444, #dc2626); color: white; border: none; cursor: pointer; transition: all 0.2s;">
                    <span class="material-symbols-rounded" style="font-size: 1rem;">delete</span>
                    Remove
                </button>
            </div>
            <div class="kanski-images-display" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 0.75rem; margin-top: 0.5rem;">
                ${kanskiImages.map(img => `
                    <div style="border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; background: white;">
                        <img src="${img.imgUrl}" class="kanski-img-toggle"
                            alt="Kanski p.${img.pageNum}" 
                            title="Click to expand/collapse">
                        <div style="padding: 4px 8px; font-size: 0.7rem; color: #64748b; background: #f8fafc; border-top: 1px solid #e2e8f0;">
                            <strong>p.${img.pageNum}</strong>${img.keywords && img.keywords.length > 0 ? ' · ' + img.keywords.slice(0, 3).join(', ') : ''}
                        </div>
                    </div>
                `).join('')}
            </div>
        `;

        posterGrid.appendChild(kanskiSection);

        // Delegated click handler for image expand/collapse (iOS-safe)
        kanskiSection.addEventListener('click', (e) => {
            const img = e.target.closest('.kanski-img-toggle');
            if (img) img.classList.toggle('kanski-img-expanded');
        });

        // Remove button handler
        const removeBtn = kanskiSection.querySelector('#kanski-adhered-remove-btn');
        if (removeBtn) {
            removeBtn.addEventListener('click', () => {
                const removePermanently = confirm(
                    'Kanski images are permanently adhered to this infographic.\n\n' +
                    'Click OK to remove them permanently (from library too).\n' +
                    'Click Cancel to only hide them for this session.'
                );

                if (removePermanently) {
                    // Remove lightweight meta from localStorage
                    try {
                        const library = getLibraryCache();
                        const item = library.find(i => i.title === data.title);
                        if (item) {
                            delete item.kanskiMeta;
                            delete item.kanskiImages; // Clean up any legacy data
                            if (item.data) {
                                delete item.data.kanskiMeta;
                                delete item.data.kanskiImages;
                            }
                            saveLibraryToIDB(library);
                        }
                    } catch (err) {
                        console.error('Error removing Kanski meta:', err);
                    }
                    // Remove images from IndexedDB
                    deleteKanskiFromIDB(data.title);
                }

                kanskiSection.remove();
            });
        }

        console.log(`[Kanski] Displayed ${kanskiImages.length} adhered image(s) for "${data.title}"`);
    });
}

/* ========================================
   KANSKI CLINICAL PHOTOS
   Import images from Kanski PDF and match
   them to the current infographic topic
   ======================================== */

function setupKanskiPics() {
    const kanskiBtn = document.getElementById('kanski-pics-btn');
    const kanskiInput = document.getElementById('kanski-pdf-input');
    if (!kanskiBtn || !kanskiInput) return;

    // Session cache: PDF doc and page texts
    let kanskiPdfDoc = null;
    let kanskiPageTexts = []; // [{pageNum, text}]
    let kanskiFileName = '';
    let kanskiAutoMode = false; // Whether auto mode is enabled

    // ═══════════════════════════════════════════════════════════════
    // IndexedDB cache — stores page text index AND PDF binary
    // so the user only needs to select the file ONCE ever.
    // ═══════════════════════════════════════════════════════════════
    const KANSKI_INDEX_DB = 'KanskiIndexDB';
    const KANSKI_INDEX_VERSION = 3; // Bumped to add fileHandles store
    const KANSKI_UPLOADED_FLAG = 'kanski_pdf_uploaded_v2'; // localStorage flag

    function openKanskiIndexDB() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(KANSKI_INDEX_DB, KANSKI_INDEX_VERSION);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('pageTexts')) {
                    db.createObjectStore('pageTexts', { keyPath: 'id' });
                }
                if (!db.objectStoreNames.contains('pdfData')) {
                    db.createObjectStore('pdfData', { keyPath: 'id' });
                }
                if (!db.objectStoreNames.contains('fileHandles')) {
                    db.createObjectStore('fileHandles', { keyPath: 'id' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    // ── File System Access API helpers (Chromium-only; graceful no-op elsewhere) ──
    const hasFileSystemAccess = typeof window !== 'undefined'
        && typeof window.showOpenFilePicker === 'function';

    async function saveKanskiFileHandle(handle) {
        if (!handle) return;
        try {
            const db = await openKanskiIndexDB();
            const tx = db.transaction('fileHandles', 'readwrite');
            tx.objectStore('fileHandles').put({ id: 'kanski_pdf_handle', handle, savedAt: Date.now() });
            await new Promise(r => { tx.oncomplete = r; });
            db.close();
            console.log('[Kanski] File handle persisted — next session will auto-reopen.');
        } catch (err) { console.warn('[Kanski] Failed to save file handle:', err); }
    }

    async function loadKanskiFileHandle() {
        try {
            const db = await openKanskiIndexDB();
            const tx = db.transaction('fileHandles', 'readonly');
            const result = await new Promise((resolve, reject) => {
                const req = tx.objectStore('fileHandles').get('kanski_pdf_handle');
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            db.close();
            return result ? result.handle : null;
        } catch (err) { return null; }
    }

    async function tryReopenFromHandle(handle) {
        if (!handle || typeof handle.queryPermission !== 'function') return null;
        try {
            let perm = await handle.queryPermission({ mode: 'read' });
            if (perm === 'prompt') {
                perm = await handle.requestPermission({ mode: 'read' });
            }
            if (perm !== 'granted') return null;
            const file = await handle.getFile();
            return await file.arrayBuffer();
        } catch (err) {
            console.warn('[Kanski] Handle reopen failed:', err);
            return null;
        }
    }

    async function saveCachedIndex(pageTexts) {
        try {
            const db = await openKanskiIndexDB();
            const tx = db.transaction('pageTexts', 'readwrite');
            tx.objectStore('pageTexts').put({ id: 'kanski_index', pages: pageTexts, savedAt: Date.now() });
            await new Promise(r => { tx.oncomplete = r; });
            db.close();
            console.log('[Kanski] Page index cached in IndexedDB');
        } catch (err) { console.warn('[Kanski] Failed to cache index:', err); }
    }

    async function loadCachedIndex() {
        try {
            const db = await openKanskiIndexDB();
            const tx = db.transaction('pageTexts', 'readonly');
            const result = await new Promise((resolve, reject) => {
                const req = tx.objectStore('pageTexts').get('kanski_index');
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            db.close();
            if (result && result.pages && result.pages.length > 0) {
                return result.pages;
            }
        } catch (err) { console.warn('[Kanski] No cached index:', err); }
        return null;
    }

    async function saveCachedPdf(arrayBuffer) {
        // Returns { ok: boolean, reason?: string } so callers can react
        try {
            // Try to persist storage so the browser is less likely to evict us
            if (navigator.storage && navigator.storage.persist) {
                try { await navigator.storage.persist(); } catch {}
            }

            // Check quota up-front so we fail fast on Safari/small-quota browsers
            if (navigator.storage && navigator.storage.estimate) {
                try {
                    const est = await navigator.storage.estimate();
                    const free = (est.quota || 0) - (est.usage || 0);
                    if (est.quota && free < arrayBuffer.byteLength * 1.2) {
                        console.warn(`[Kanski] Storage quota too small: ${(free/1048576).toFixed(0)} MB free, need ${(arrayBuffer.byteLength*1.2/1048576).toFixed(0)} MB.`);
                        return { ok: false, reason: 'quota' };
                    }
                } catch {}
            }

            const db = await openKanskiIndexDB();

            // Store as a Blob — lower memory pressure than a raw ArrayBuffer structured-clone on Safari
            const blob = new Blob([arrayBuffer], { type: 'application/pdf' });
            const tx = db.transaction('pdfData', 'readwrite');
            const store = tx.objectStore('pdfData');
            store.put({ id: 'kanski_pdf', data: blob, savedAt: Date.now(), size: arrayBuffer.byteLength });
            await new Promise((resolve, reject) => {
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error || new Error('Transaction error'));
                tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
            });

            // Verify by reading back the record size
            const verifyTx = db.transaction('pdfData', 'readonly');
            const verified = await new Promise((resolve) => {
                const req = verifyTx.objectStore('pdfData').get('kanski_pdf');
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
            });
            db.close();

            if (!verified || !verified.data || verified.size !== arrayBuffer.byteLength) {
                console.warn('[Kanski] Cache write verification failed.');
                return { ok: false, reason: 'verification_failed' };
            }
            console.log(`[Kanski] PDF binary cached in IndexedDB (${(arrayBuffer.byteLength / 1048576).toFixed(1)} MB).`);
            return { ok: true };
        } catch (err) {
            const quota = err && (err.name === 'QuotaExceededError' || String(err).includes('quota'));
            console.warn('[Kanski] Failed to cache PDF:', err);
            return { ok: false, reason: quota ? 'quota' : (err?.name || 'unknown') };
        }
    }

    async function loadCachedPdf() {
        try {
            const db = await openKanskiIndexDB();
            const tx = db.transaction('pdfData', 'readonly');
            const result = await new Promise((resolve, reject) => {
                const req = tx.objectStore('pdfData').get('kanski_pdf');
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            db.close();
            if (result && result.data) {
                console.log('[Kanski] Loaded cached PDF from IndexedDB');
                // Support both legacy ArrayBuffer records and new Blob records
                if (result.data instanceof Blob) {
                    return await result.data.arrayBuffer();
                }
                return result.data;
            }
        } catch (err) { console.warn('[Kanski] No cached PDF:', err); }
        return null;
    }

    // Helper: Load PDF doc from ArrayBuffer
    async function loadPdfFromBuffer(arrayBuffer) {
        if (typeof pdfjsLib === 'undefined') {
            throw new Error('PDF.js library not loaded. Please refresh the page.');
        }
        return await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
    }

    // Helper: Index all pages of a loaded PDF doc
    async function indexPdfPages(pdfDoc) {
        const texts = [];
        const totalPages = pdfDoc.numPages;
        for (let i = 1; i <= totalPages; i++) {
            try {
                const page = await pdfDoc.getPage(i);
                const textContent = await page.getTextContent();
                const text = textContent.items.map(item => item.str).join(' ');
                texts.push({ pageNum: i, text: text.toLowerCase() });
            } catch {
                texts.push({ pageNum: i, text: '' });
            }
            if (i % 50 === 0) {
                const label = kanskiBtn.querySelector('.tool-label');
                if (label) label.textContent = `Indexing ${i}/${totalPages}...`;
            }
        }
        return texts;
    }

    // Main: Ensure PDF doc and page texts are ready
    async function ensureKanskiReady() {
        // 1. Already loaded this session
        if (kanskiPdfDoc && kanskiPageTexts.length > 0) return true;

        kanskiBtn.disabled = true;
        const originalHTML = kanskiBtn.innerHTML;
        kanskiBtn.innerHTML = '<span class="material-symbols-rounded">hourglass_top</span><span class="tool-label">Loading...</span>';

        try {
            // 2a. Preferred path (Chromium): reopen via stored File System Access handle.
            if (!kanskiPdfDoc && hasFileSystemAccess) {
                const handle = await loadKanskiFileHandle();
                if (handle) {
                    kanskiBtn.querySelector('.tool-label').textContent = 'Reopening Kanski PDF...';
                    const buf = await tryReopenFromHandle(handle);
                    if (buf) {
                        kanskiPdfDoc = await loadPdfFromBuffer(buf);
                        kanskiFileName = handle.name || 'Kanski (linked file)';
                        console.log('[Kanski] Reopened from persisted file handle.');
                    }
                }
            }

            // 2b. Try cached PDF binary from IndexedDB
            if (!kanskiPdfDoc) {
                const cachedPdf = await loadCachedPdf();
                if (cachedPdf) {
                    kanskiBtn.querySelector('.tool-label').textContent = 'Opening cached PDF...';
                    kanskiPdfDoc = await loadPdfFromBuffer(cachedPdf);
                    kanskiFileName = 'Kanski (cached)';
                }
            }

            // 3. Try cached page text index
            if (kanskiPageTexts.length === 0) {
                const cachedIndex = await loadCachedIndex();
                if (cachedIndex && cachedIndex.length > 0) {
                    kanskiPageTexts = cachedIndex;
                    console.log(`[Kanski] Using cached page index (${cachedIndex.length} pages)`);
                }
            }

            // 4. If we have PDF doc but no index, build the index
            if (kanskiPdfDoc && kanskiPageTexts.length === 0) {
                kanskiBtn.querySelector('.tool-label').textContent = 'Indexing pages...';
                kanskiPageTexts = await indexPdfPages(kanskiPdfDoc);
                await saveCachedIndex(kanskiPageTexts);
            }

            // 5. If still no PDF doc, need user to pick the file
            if (!kanskiPdfDoc) {
                kanskiBtn.disabled = false;
                kanskiBtn.innerHTML = originalHTML;
                return false; // Signal that we need file input
            }

            kanskiBtn.disabled = false;
            kanskiBtn.innerHTML = originalHTML;
            updateKanskiReadyIndicator();
            return true;

        } catch (err) {
            console.error('[Kanski] Setup error:', err);
            alert('Error loading Kanski PDF: ' + err.message);
            kanskiBtn.disabled = false;
            kanskiBtn.innerHTML = originalHTML;
            return false;
        }
    }

    // Small visual indicator on the Kanski button when the PDF is ready this session
    function updateKanskiReadyIndicator() {
        try {
            const ready = !!kanskiPdfDoc;
            let dot = kanskiBtn.querySelector('.kanski-ready-dot');
            if (ready && !dot) {
                dot = document.createElement('span');
                dot.className = 'kanski-ready-dot';
                dot.title = `Kanski PDF ready: ${kanskiFileName}`;
                dot.style.cssText = 'position:absolute;top:6px;right:6px;width:10px;height:10px;border-radius:50%;background:#10b981;box-shadow:0 0 0 2px white, 0 0 6px rgba(16,185,129,0.7);pointer-events:none;';
                kanskiBtn.style.position = 'relative';
                kanskiBtn.appendChild(dot);
            } else if (!ready && dot) {
                dot.remove();
            }
        } catch {}
    }

    // ═══════════════════════════════════════════════════════════════
    // Button click — Auto vs Manual, with seamless caching
    // ═══════════════════════════════════════════════════════════════
    // Helper: prompt for Auto/Manual mode and run
    async function promptAndRunKanskiMode() {
        const useAuto = confirm(
            'Kanski Clinical Photos\n\n' +
            'Choose a mode:\n\n' +
            '  OK  =  AUTO MODE\n' +
            '  Auto-select & insert best matching images\n\n' +
            '  Cancel  =  MANUAL MODE\n' +
            '  Preview all matches, pick which to insert'
        );
        kanskiAutoMode = useAuto;
        if (useAuto) {
            await autoMatchAndInsert();
        } else {
            await matchAndDisplayKanskiPages();
        }
    }

    function showKanskiToast(message, color = '#1e293b') {
        const toast = document.createElement('div');
        toast.textContent = message;
        toast.style.cssText = `position:fixed;top:20px;left:50%;transform:translateX(-50%);background:${color};color:#f1f5f9;padding:14px 28px;border-radius:12px;z-index:100000;font-size:0.95rem;box-shadow:0 8px 32px rgba(0,0,0,0.3);max-width:90vw;text-align:center;`;
        document.body.appendChild(toast);
        setTimeout(() => {
            toast.style.transition = 'opacity 0.5s';
            toast.style.opacity = '0';
            setTimeout(() => toast.remove(), 500);
        }, 4000);
        return toast;
    }

    // Compose the message based on whether we've seen an upload before
    function kanskiPromptMessage() {
        const uploadedBefore = localStorage.getItem(KANSKI_UPLOADED_FLAG) === 'true';
        const hasIndex = kanskiPageTexts.length > 0;
        if (uploadedBefore && hasIndex) {
            return '🔗 Reconnect your Kanski PDF (your browser cleared the cached file — the index is still here).';
        }
        if (uploadedBefore) {
            return '🔗 Reconnect your Kanski PDF (cache was cleared by the browser).';
        }
        return 'Please select the Kanski PDF file — you only need to do this once.';
    }

    // Unified picker: use File System Access API on Chromium, fall back to <input type=file>
    async function pickKanskiFile() {
        if (hasFileSystemAccess) {
            try {
                const [handle] = await window.showOpenFilePicker({
                    types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }],
                    multiple: false,
                });
                if (!handle) return null;
                const file = await handle.getFile();
                return { file, handle };
            } catch (err) {
                // User cancelled or API not allowed — fall back to <input>
                if (err && err.name !== 'AbortError') {
                    console.warn('[Kanski] showOpenFilePicker failed, falling back:', err);
                }
                return null;
            }
        }
        return null;
    }

    /**
     * CRITICAL: the click handler MUST invoke the file picker SYNCHRONOUSLY
     * (no `await` before the picker) — otherwise Safari/Chrome/Firefox all
     * treat the user gesture as expired and silently refuse to open a file
     * dialog. The page-load IIFE pre-warms `kanskiPdfDoc` from cache, so by
     * the time the user clicks we already know if we can skip the picker.
     */
    /**
     * Open the File System Access picker, preserving the user gesture.
     * IMPORTANT: this must be called WITHOUT `await` in front of it so the
     * showOpenFilePicker() call itself runs in the same synchronous task
     * as the click event. Handling is chained via .then().
     */
    function openModernPicker() {
        window.showOpenFilePicker({
            types: [{ description: 'PDF Document', accept: { 'application/pdf': ['.pdf'] } }],
            multiple: false,
            excludeAcceptAllOption: false
        }).then(async ([handle]) => {
            if (!handle) return;
            const file = await handle.getFile();
            await handleKanskiFileLoad(file, handle);
        }).catch((err) => {
            if (err && err.name === 'AbortError') return; // user cancelled
            console.warn('[Kanski] showOpenFilePicker failed:', err);
            showKanskiToast('File picker failed — please click "Kanski Pics" again.', '#7c2d12');
        });
    }

    kanskiBtn.addEventListener('click', () => {
        if (!currentInfographicData) {
            alert('Please generate or load an infographic first, then use Kanski Pics to find matching clinical photos.');
            return;
        }

        // ── FAST PATH: PDF already loaded this session ──
        if (kanskiPdfDoc && kanskiPageTexts.length > 0) {
            promptAndRunKanskiMode();
            return;
        }

        // ── SLOW PATH: need a file. Open the picker synchronously. ──
        // Do NOT `await` anything before opening the picker — doing so
        // expires the user-gesture flag and the dialog silently refuses to open.
        showKanskiToast(kanskiPromptMessage());

        if (hasFileSystemAccess) {
            // First try to reopen from a persisted file handle (returning users).
            // We run the IDB read + permission request inside microtasks, which
            // preserve transient user activation long enough for requestPermission().
            loadKanskiFileHandle().then((handle) => {
                if (!handle || typeof handle.requestPermission !== 'function') {
                    openModernPicker();
                    return;
                }
                return handle.requestPermission({ mode: 'read' }).then(async (perm) => {
                    if (perm !== 'granted') {
                        openModernPicker();
                        return;
                    }
                    try {
                        const file = await handle.getFile();
                        await handleKanskiFileLoad(file, handle);
                    } catch (err) {
                        console.warn('[Kanski] Handle reopen failed, falling back to picker:', err);
                        openModernPicker();
                    }
                });
            }).catch(() => openModernPicker());
        } else {
            // Safari / Firefox / mobile: classic <input type=file> in the same gesture.
            kanskiInput.click();
        }
    });

    async function handleKanskiFileLoad(file, fileHandle = null, opts = {}) {
        if (!file) { kanskiAutoMode = false; return; }

        if (!file.name.toLowerCase().endsWith('.pdf')) {
            alert('Please select a PDF file.');
            kanskiAutoMode = false;
            return;
        }

        kanskiFileName = file.name;

        kanskiBtn.disabled = true;
        const originalHTML = kanskiBtn.innerHTML;
        kanskiBtn.innerHTML = '<span class="material-symbols-rounded">hourglass_top</span><span class="tool-label">Loading PDF...</span>';

        try {
            const arrayBuffer = await file.arrayBuffer();

            // Detect mobile to skip heavy operations
            const isMobileDevice = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
                || ('ontouchstart' in window && window.innerWidth < 1024);

            // Persist handle first — lightweight and guarantees next-session auto-reopen on Chromium
            if (fileHandle) {
                await saveKanskiFileHandle(fileHandle);
            }

            // Cache the PDF binary for future sessions (skip on mobile to avoid memory crash)
            let cacheResult = { ok: false, reason: 'skipped' };
            if (!isMobileDevice) {
                kanskiBtn.querySelector('.tool-label').textContent = 'Caching PDF...';
                cacheResult = await saveCachedPdf(arrayBuffer);
            }

            // Remember the upload regardless of cache success — so re-prompt messaging is accurate
            try { localStorage.setItem(KANSKI_UPLOADED_FLAG, 'true'); } catch {}

            // Load the PDF document
            kanskiPdfDoc = await loadPdfFromBuffer(arrayBuffer);

            // Index pages if not already cached
            if (kanskiPageTexts.length === 0) {
                kanskiBtn.querySelector('.tool-label').textContent = 'Indexing pages...';
                kanskiPageTexts = await indexPdfPages(kanskiPdfDoc);
                await saveCachedIndex(kanskiPageTexts);
            }

            console.log(`[Kanski] Ready: ${kanskiPageTexts.length} pages from "${kanskiFileName}"`);

            // Inform user about persistence outcome (once, quickly)
            if (!isMobileDevice) {
                if (cacheResult.ok) {
                    showKanskiToast(`✓ Kanski PDF cached — you won't be asked again.`, '#065f46');
                } else if (fileHandle) {
                    showKanskiToast(`✓ Kanski PDF linked — next session reopens it with one click.`, '#065f46');
                } else if (cacheResult.reason === 'quota') {
                    showKanskiToast(`PDF too large to cache in this browser. Use Chrome/Edge for one-click reopen.`, '#7c2d12');
                }
            }

            updateKanskiReadyIndicator();

            // Ask Auto/Manual mode now that PDF is ready, unless caller asked to skip it
            if (!opts.silent) {
                await promptAndRunKanskiMode();
            }

        } catch (err) {
            console.error('Kanski PDF error:', err);
            alert('Error loading PDF: ' + err.message);
        } finally {
            kanskiBtn.disabled = false;
            kanskiBtn.innerHTML = originalHTML;
            kanskiInput.value = '';
            kanskiAutoMode = false;
        }
    }

    kanskiInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) { kanskiAutoMode = false; return; }
        await handleKanskiFileLoad(file, null);
    });

    // On page load, try reopening silently from persistent handle/cache so the ready-dot appears.
    (async () => {
        try {
            if (hasFileSystemAccess) {
                const handle = await loadKanskiFileHandle();
                if (handle && typeof handle.queryPermission === 'function') {
                    const perm = await handle.queryPermission({ mode: 'read' });
                    if (perm === 'granted') {
                        const buf = await tryReopenFromHandle(handle);
                        if (buf) {
                            kanskiPdfDoc = await loadPdfFromBuffer(buf);
                            kanskiFileName = handle.name || 'Kanski (linked file)';
                        }
                    }
                }
            }
            if (!kanskiPdfDoc) {
                const cachedPdf = await loadCachedPdf();
                if (cachedPdf) {
                    kanskiPdfDoc = await loadPdfFromBuffer(cachedPdf);
                    kanskiFileName = 'Kanski (cached)';
                }
            }
            if (kanskiPageTexts.length === 0) {
                const cachedIndex = await loadCachedIndex();
                if (cachedIndex && cachedIndex.length > 0) kanskiPageTexts = cachedIndex;
            }
            if (kanskiPdfDoc) updateKanskiReadyIndicator();
        } catch {}
    })();

    // ═══════════════════════════════════════════════════════════════
    // PAGE SCORING — shared by auto, manual, backfill, and auto-attach
    // Applies: on-topic gate, weighted keyword counts, figure/caption
    // boost, off-topic noise penalty, and page-diversity spreading.
    // ═══════════════════════════════════════════════════════════════
    const FIGURE_HINT_PATTERNS = [
        /\bfig(?:ure|\.)?\s*\d/i,     // "Fig. 1" / "Figure 12"
        /\barrow(s)?\b/i,             // "arrow shows..."
        /\bshown\b/i,
        /\bappears?\b/i,
        /\bappearance\b/i,
        /\bphoto(graph)?\b/i,
        /\bslit[-\s]?lamp\b/i,
        /\bfundus\b/i,
        /\bfunduscop/i,
        /\bgonioscop/i,
        /\boct\b/i,
        /\bangiograph/i,
        /\bb-scan\b/i,
        /\bclinical photograph/i,
        /\bsurgical photograph/i,
        /\bexternal photograph/i,
        /\bhistopatholog/i,
        /\bhistolog/i,
        /\bsection\b/i,
        /\bstaining?\b/i,
        /\bimmunohistochem/i,
        /\bct scan\b/i,
        /\bmri\b/i,
        /\bultrasound\b/i,
        /\bcoronal\b/i,
        /\bsagittal\b/i,
        /\baxial\b/i,
        /\bcontrast[-\s]?enhanced\b/i,
        /\bcorneal\s*topograph/i,
        /\byag\b/i,
        /\bultrasound biomicroscop/i,
        /\bubm\b/i,
        /\bpachymetr/i,
        /\bperimetr/i,
        /\bvisual field\b/i,
        /\bhumphrey\b/i,
        /\bgoldmann\b/i,
        /\bfluorescein\b/i,
        /\bretinal photograph/i,
        /\bcolour fundus/i,
        /\bred[-\s]?free\b/i,
        /\bsubtract/i,
        /\bdemonstrat/i,
        /\billustrat/i,
        /\bdrawing\b/i,
        /\bdiagram\b/i,
        /\bschematic\b/i,
        /\bgraph\b/i,
        /\boptic\b/i,
        /\bcross[-\s]?section\b/i,
        /\bexamination\b/i,
        /\bcolour?\s+(photo|image|fundus)\b/i,
        /\bautofluorescen\b/i,
        /\bwidefield\b/i,
        /\banterior segment\b/i,
        /\bposterior segment\b/i,
        /\bmacroscop\b/i,
        /\bscanning electron\b/i,
        /\bgadolinium\b/i,
        /\bfat[-\s]?suppress\b/i,
        /\bocta\b/i,
        /\btransilluminat\b/i,
        /\bexternal (eye|appearance|view)\b/i,
        /\bmontage\b/i,
        /\bhaemorrhage\b/i,
        /\bexudat\b/i,
        /\bdrusen\b/i,
        /\bneovasculariz\b/i,
        /\bleak\b/i,
        /\bcotton[-\s]?wool\b/i,
        /\bhard exudate\b/i,
        /\bsoft exudate\b/i,
        /\bmacular\s+(hole|pucker|oedema|edema|scar)\b/i,
        /\blaser\s+(scar|spot|photocoagulation)\b/i,
        /\bcryotherap\b/i
    ];
    const KANSKI_STRONG_FIGURE_PATTERNS = [
        /\bfig(?:ure|\.)?\s*\d/i,
        /\b(?:clinical|external|slit[-\s]?lamp|surgical)\s+photo(?:graph)?/i,
        /\bfundus(?:copy|copic| photograph| image)?\b/i,
        /\boptical coherence tomography\b|\b(?:macular|optic nerve)?\s*oct(?:a| scan| image| b[-\s]?scan)?\b/i,
        /\bfluorescein angiograph\w*\b|\bfundus autofluorescen\w*\b|\bffa\b|\bfaf\b/i,
        /\bangiograph\w*\b|\bgonioscop\w*\b|\bcorneal topograph\w*\b/i,
        /\bultrasound\b|\bb[-\s]?scan\b|\bultrasound biomicroscop\w*\b|\bubm\b/i,
        /\bct scan\b|\bmri\b|\bcoronal\b|\bsagittal\b|\baxial\b/i,
        /\bhistopatholog\w*\b|\bhistolog\w*\b|\bimmunohistochem\w*\b/i,
        /\bvisual field\b|\bperimetr\w*\b|\bhumphrey\b|\bgoldmann\b/i,
        /\bwidefield\b|\bred[-\s]?free\b|\bmontage\b/i
    ];
    const KANSKI_PAGE_NOISE_PATTERN = /\b(table of contents|contents|bibliography|references|subject index|index of terms|acknowledgements|contributors)\b/i;

    function scoreKanskiPages(weightedKeywords, primaryTopicTerms, options = {}) {
        const fallbackPrimaryTerms = weightedKeywords
            .filter(keyword => keyword.weight >= 20 && keyword.term.split(/\s+/).length <= 6)
            .slice(0, 4)
            .map(keyword => keyword.term);
        const scopedPrimaryTerms = primaryTopicTerms.length ? primaryTopicTerms : fallbackPrimaryTerms;
        const primarySet = new Set(scopedPrimaryTerms.map(term => term.toLowerCase()));
        const scored = [];

        // Synonym map for common abbreviations/synonyms
        const SYNONYM_MAP = {
            'sixth nerve': ['cn vi', 'cn6', 'abducens', 'vi nerve', 'sixth cranial'],
            'sixth nerve palsy': ['cn vi palsy', 'abducens palsy', 'lateral rectus palsy'],
            'third nerve': ['cn iii', 'cn3', 'oculomotor', 'iii nerve', 'third cranial'],
            'third nerve palsy': ['cn iii palsy', 'oculomotor palsy'],
            'fourth nerve': ['cn iv', 'cn4', 'trochlear', 'iv nerve', 'fourth cranial'],
            'fourth nerve palsy': ['cn iv palsy', 'trochlear palsy', 'superior oblique palsy'],
            'optic neuritis': ['optic nerve inflammation'],
            'optic neuropathy': ['optic nerve disease'],
            'aion': ['arteritic ischaemic optic neuropathy', 'arteritic aion'],
            'naion': ['non-arteritic ischaemic optic neuropathy', 'non arteritic'],
            'papilledema': ['papilloedema', 'optic disc swelling', 'disc oedema', 'disc edema'],
            'cranial nerve palsy': ['cranial neuropathy', 'nerve palsy'],
            'myasthenia gravis': ['mg', 'myasthenic', 'ocular myasthenia'],
            'horner syndrome': ['horner', 'oculosympathetic palsy', 'sympathetic'],
            'diabetes': ['diabetic', 'dm', 'diabetes mellitus'],
            'hypertension': ['htn', 'hypertensive'],
            'trauma': ['traumatic', 'injury', 'fracture'],
            'tumour': ['tumor', 'neoplasm', 'mass', 'growth'],
            'ischaemic': ['ischemic', 'vascular'],
            'congenital': ['birth', 'developmental'],
            'idiopathic': ['primary', 'unknown cause'],
            'giant cell arteritis': ['gca', 'temporal arteritis'],
            'glaucoma': ['poag', 'pacg', 'ntg', 'open angle', 'angle closure', 'normal tension'],
            'cataract': ['phaco', 'cataract surgery', 'lens opacification', 'nuclear sclerotic', 'cortical spokes', 'posterior subcapsular'],
            'diabetic retinopathy': ['dr', 'proliferative diabetic', 'nonproliferative diabetic', 'npdr', 'pdr', 'diabetic maculopathy'],
            'retinal detachment': ['rhegmatogenous', 'tractional detachment', 'exudative detachment'],
            'macular degeneration': ['amd', 'armd', 'age-related macular', 'dry amd', 'wet amd', 'choroidal neovascular'],
            'uveitis': ['anterior uveitis', 'posterior uveitis', 'panuveitis', 'intermediate uveitis', 'iridocyclitis'],
            'keratitis': ['corneal inflammation', 'infectious keratitis', 'interstitial keratitis'],
            'thyroid eye disease': ['graves ophthalmopathy', 'thyroid ophthalmopathy', 'ted', 'graves orbitopathy'],
            'retinoblastoma': ['rb', 'retinal tumour', 'intraocular tumour childhood'],
            'choroidal melanoma': ['uveal melanoma', 'ciliary body melanoma', 'iris melanoma'],
            'scleritis': ['episcleritis', 'scleral inflammation', 'necrotizing scleritis'],
            'dry eye': ['dry eye syndrome', 'keratoconjunctivitis sicca', 'ocular surface disease'],
            'optic atrophy': ['optic nerve pallor', 'disc pallor', 'pale disc']
        };

        const pageTextByNumber = new Map(kanskiPageTexts.map(page => [Number(page.pageNum), String(page.text || '')]));

        for (const { pageNum, text: rawText } of kanskiPageTexts) {
            const text = String(rawText || '');
            const previousText = pageTextByNumber.get(Number(pageNum) - 1) || '';
            const nextText = pageTextByNumber.get(Number(pageNum) + 1) || '';
            const neighbourText = `${previousText.slice(-800)} ${nextText.slice(0, 800)}`;
            if (text.length < 20 && neighbourText.length < 80) continue;
            const textLower = text.toLowerCase();
            const contextLower = `${text} ${neighbourText}`.toLowerCase();

            // Exact topic phrases and synonyms outrank loose component words.
            // Neighbouring-page context can rescue an image-only page, but only
            // when the current page has a strong figure/caption signal.
            let primaryMatchStrength = scopedPrimaryTerms.length ? 0 : 1;
            const matchedPrimaryTerms = [];
            for (const pt of scopedPrimaryTerms) {
                const ptLower = pt.toLowerCase();
                const synonyms = SYNONYM_MAP[ptLower] || [];
                if (textLower.includes(ptLower)) {
                    primaryMatchStrength = Math.max(primaryMatchStrength, 4);
                    matchedPrimaryTerms.push(ptLower);
                    continue;
                }
                if (synonyms.some(synonym => textLower.includes(synonym))) {
                    primaryMatchStrength = Math.max(primaryMatchStrength, 3);
                    matchedPrimaryTerms.push(ptLower);
                    continue;
                }
                const phraseWords = ptLower.split(/[\s\-_]+/).filter(word => word.length >= 4);
                const currentWordHits = phraseWords.filter(word => textLower.includes(word)).length;
                const requiredWordHits = phraseWords.length <= 2 ? phraseWords.length : Math.max(2, Math.ceil(phraseWords.length * 0.67));
                if (phraseWords.length && currentWordHits >= requiredWordHits) {
                    primaryMatchStrength = Math.max(primaryMatchStrength, 2);
                    matchedPrimaryTerms.push(ptLower);
                } else if (contextLower.includes(ptLower) || synonyms.some(synonym => contextLower.includes(synonym))) {
                    primaryMatchStrength = Math.max(primaryMatchStrength, 1);
                    matchedPrimaryTerms.push(ptLower);
                }
            }
            if (!primaryMatchStrength) continue;

            let score = 0;
            let primaryHits = 0;
            const matchedKeywords = [];
            for (const { term, weight } of weightedKeywords) {
                const kwLower = term.toLowerCase();
                const escaped = kwLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const regex = kwLower.length < 5
                    ? new RegExp(`\\b${escaped}\\b`, 'gi')
                    : new RegExp(`\\b${escaped}`, 'gi');
                const currentMatches = text.match(regex) || [];
                const neighbourMatches = currentMatches.length ? [] : (neighbourText.match(regex) || []);
                if (currentMatches.length || neighbourMatches.length) {
                    const boundedCurrentHits = Math.min(currentMatches.length, 6);
                    const boundedNeighbourHits = Math.min(neighbourMatches.length, 2);
                    score += boundedCurrentHits * weight + boundedNeighbourHits * weight * 0.25;
                    if (weight >= 20) primaryHits += boundedCurrentHits;
                    if (!matchedKeywords.includes(term)) matchedKeywords.push(term);
                }
            }

            const strongFigureHits = KANSKI_STRONG_FIGURE_PATTERNS.filter(pattern => pattern.test(text)).length;
            const broadFigureHits = FIGURE_HINT_PATTERNS.filter(pattern => pattern.test(text)).length;
            if (primaryMatchStrength === 1 && strongFigureHits === 0) continue;
            if (KANSKI_PAGE_NOISE_PATTERN.test(text) && strongFigureHits === 0) continue;

            const figureBoost = Math.min(85, strongFigureHits * 22 + Math.max(0, broadFigureHits - strongFigureHits) * 3);
            const detectedModalities = detectOphthalmicImagingModalities(text);
            const modalityBoost = Math.min(50, detectedModalities.length * 25);
            const imageHeavyBoost = text.length < 700 && strongFigureHits > 0 ? 30 : 0;
            const longTextPenalty = strongFigureHits === 0 && text.length > 1800 ? Math.min(45, Math.round((text.length - 1800) / 120)) : 0;
            score += primaryMatchStrength * 70 + figureBoost + modalityBoost + imageHeavyBoost - longTextPenalty;

            for (const pt of new Set([...primarySet, ...matchedPrimaryTerms])) {
                const idx = textLower.indexOf(pt);
                if (idx === -1) continue;
                const proximityWindow = textLower.slice(Math.max(0, idx - 220), idx + pt.length + 220);
                if (KANSKI_STRONG_FIGURE_PATTERNS.some(pattern => pattern.test(proximityWindow))) score += 35;
            }

            if (score < 90) continue;
            scored.push({
                pageNum,
                score: Math.round(score),
                primaryHits,
                primaryMatchStrength,
                matchedKeywords: [...new Set([...matchedPrimaryTerms, ...detectedModalities, ...matchedKeywords])],
                imagingModalities: detectedModalities,
                textLen: text.length,
                figureBoost
            });
        }

        scored.sort((a, b) => (b.score - a.score)
            || (b.primaryMatchStrength - a.primaryMatchStrength)
            || (b.figureBoost - a.figureBoost));
        return scored;
    }

    /**
     * Diversify the top-K: avoid selecting many consecutive pages that are
     * likely the same topic block (usually the same figure repeated).
     */
    function diversifyTopPages(scored, k, { maxPerWindow = 2, windowSize = 4 } = {}) {
        const picked = [];
        const used = new Set();
        for (const entry of scored) {
            if (picked.length >= k) break;
            if (used.has(entry.pageNum)) continue;
            let nearbyCount = 0;
            for (const p of picked) {
                if (Math.abs(p.pageNum - entry.pageNum) <= windowSize) nearbyCount++;
            }
            if (nearbyCount >= maxPerWindow) continue;
            picked.push(entry);
            used.add(entry.pageNum);
        }
        // If diversification left us short, fill from the next-best remaining pages
        if (picked.length < k) {
            for (const entry of scored) {
                if (picked.length >= k) break;
                if (used.has(entry.pageNum)) continue;
                picked.push(entry);
                used.add(entry.pageNum);
            }
        }
        return picked;
    }

    // ═══════════════════════════════════════════════════════════════
    // AUTO MODE — match, render, and insert automatically (no modal)
    // ═══════════════════════════════════════════════════════════════
    async function autoMatchAndInsert() {
        if (!kanskiPdfDoc || !currentInfographicData) return;

        kanskiBtn.disabled = true;
        const originalHTML = kanskiBtn.innerHTML;
        kanskiBtn.innerHTML = '<span class="material-symbols-rounded">auto_awesome</span><span class="tool-label">Auto matching...</span>';

        try {
            const { keywords: weightedKeywords, primaryTopicTerms } = extractInfographicKeywordsWeighted(currentInfographicData);
            console.log(`[Kanski Auto] Primary topic terms:`, primaryTopicTerms);
            console.log(`[Kanski Auto] Keywords:`, weightedKeywords.filter(k => k.weight >= 20).map(k => k.term));

            const scoredPages = scoreKanskiPages(weightedKeywords, primaryTopicTerms);

            // Auto-select: take top 10, diversified across the book
            const topPages = diversifyTopPages(scoredPages, 10, { maxPerWindow: 2, windowSize: 3 });

            if (topPages.length === 0) {
                alert(`[Auto Mode] No matching pages found for "${currentInfographicData.title}".`);
                return;
            }

            kanskiBtn.innerHTML = '<span class="material-symbols-rounded">auto_awesome</span><span class="tool-label">Rendering images...</span>';

            // Render images for top pages
            const images = [];
            for (let idx = 0; idx < topPages.length; idx++) {
                const p = topPages[idx];
                kanskiBtn.querySelector('.tool-label').textContent = `Rendering ${idx + 1}/${topPages.length}...`;
                try {
                    const page = await kanskiPdfDoc.getPage(p.pageNum);
                    // Lower scale on mobile to prevent memory crash
                    const isMobileRender = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
                        || ('ontouchstart' in window && window.innerWidth < 1024);
                    const renderScale = isMobileRender ? 1.0 : 1.5;
                    const viewport = page.getViewport({ scale: renderScale });
                    const canvas = document.createElement('canvas');
                    canvas.width = viewport.width;
                    canvas.height = viewport.height;
                    const ctx = canvas.getContext('2d');
                    await page.render({ canvasContext: ctx, viewport }).promise;
                    images.push({
                        pageNum: p.pageNum,
                        imgUrl: canvas.toDataURL('image/jpeg', 0.85),
                        keywords: p.matchedKeywords || []
                    });
                } catch (err) {
                    console.warn(`[Kanski Auto] Failed to render page ${p.pageNum}:`, err);
                }
            }

            if (images.length > 0) {
                insertKanskiImages(images);
            } else {
                alert('[Auto Mode] Failed to render any matching pages.');
            }

        } catch (err) {
            console.error('[Kanski Auto] Error:', err);
            alert('Auto mode error: ' + err.message);
        } finally {
            kanskiBtn.disabled = false;
            kanskiBtn.innerHTML = originalHTML;
        }
    }

    async function matchAndDisplayKanskiPages() {
        if (!kanskiPdfDoc || !currentInfographicData) return;

        kanskiBtn.disabled = true;
        const originalHTML = kanskiBtn.innerHTML;
        kanskiBtn.innerHTML = '<span class="material-symbols-rounded">image_search</span><span class="tool-label">Matching...</span>';

        try {
            // Extract weighted keywords from the current infographic
            const { keywords: weightedKeywords, primaryTopicTerms } = extractInfographicKeywordsWeighted(currentInfographicData);
            console.log(`[Kanski] Primary topic terms:`, primaryTopicTerms);
            console.log(`[Kanski] Total keywords:`, weightedKeywords.length);

            const scoredPages = scoreKanskiPages(weightedKeywords, primaryTopicTerms);
            const topPages = diversifyTopPages(scoredPages, 12, { maxPerWindow: 2, windowSize: 3 });

            if (topPages.length === 0) {
                alert(`No matching pages found in "${kanskiFileName}" for "${currentInfographicData.title}".\n\nTry loading an infographic with more specific ophthalmic content.`);
                return;
            }

            console.log(`[Kanski] Found ${scoredPages.length} matching pages, showing top ${topPages.length}`);

            // Render page images and display in a modal
            await showKanskiModal(topPages);

        } catch (err) {
            console.error('Kanski matching error:', err);
            alert('Error matching pages: ' + err.message);
        } finally {
            kanskiBtn.disabled = false;
            kanskiBtn.innerHTML = originalHTML;
        }
    }

    /**
     * Extract keywords from infographic data with WEIGHTS.
     * Ophthalmic headline topic terms get highest weight (50x),
     * title medical terms get high weight (20x),
     * section titles get medium weight (5x),
     * generic content words get low weight (1x).
     */
    function extractInfographicKeywordsWeighted(data) {
        const weighted = []; // [{term, weight}]
        const seen = new Set();
        const primaryTopicTerms = []; // The exact topic name terms for scoping

        const stopWords = new Set([
            'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'were',
            'been', 'has', 'have', 'had', 'not', 'but', 'its', 'can', 'may', 'will',
            'into', 'all', 'also', 'than', 'more', 'most', 'some', 'such', 'both',
            'each', 'other', 'one', 'two', 'which', 'their', 'about', 'between',
            'through', 'during', 'before', 'after', 'above', 'below', 'when', 'where',
            'what', 'how', 'who', 'whom', 'does', 'did', 'would', 'could', 'should',
            'being', 'just', 'then', 'still', 'here', 'there', 'very', 'much', 'over',
            'under', 'only', 'same', 'your', 'they', 'them', 'these', 'those', 'many',
            'types', 'type', 'causes', 'cause', 'treatment', 'treatments', 'management',
            'diagnosis', 'clinical', 'features', 'overview', 'introduction', 'summary',
            'presentation', 'approach', 'review', 'case', 'study', 'comprehensive',
            'guide', 'complete', 'essential', 'common', 'important', 'key', 'points',
            'infographic', 'infograph', 'ophthalmic'
        ]);

        // ═══════════════════════════════════════════════════════
        // OPHTHALMIC TOPIC DICTIONARY — headline diagnostic terms
        // Organized by DISEASE CATEGORY so we can scope
        // keywords to the relevant category only.
        // ═══════════════════════════════════════════════════════
        const OPHTHALMIC_TOPIC_CATEGORIES = {
            'retina_vitreous': [
                'retinoblastoma', 'retinal detachment', 'retinitis pigmentosa', 'retinopathy',
                'diabetic retinopathy', 'retinopathy of prematurity', 'rop', 'macular degeneration',
                'macular hole', 'epiretinal membrane', 'central serous', 'csr', 'cscr',
                'vein occlusion', 'artery occlusion', 'rvo', 'crvo', 'brvo', 'crao', 'brao',
                'proliferative vitreoretinopathy', 'pvr', 'vitreous hemorrhage', 'vitrectomy',
                'scleral buckle', 'pneumatic retinopexy', 'anti-vegf', 'intravitreal',
                'choroidal neovascularization', 'cnv', 'polypoidal', 'pcv',
                'coats disease', 'eales disease', 'familial exudative vitreoretinopathy', 'fevr',
                'stargardt', 'best disease', 'pattern dystrophy', 'choroideremia'
            ],
            'glaucoma': [
                'glaucoma', 'neovascular glaucoma', 'nvg', 'poag', 'pacg', 'angle closure',
                'normal tension glaucoma', 'ntg', 'trabeculectomy', 'tube shunt', 'ahmed valve',
                'migs', 'istent', 'xen gel', 'cyclophotocoagulation', 'goniotomy',
                'pseudoexfoliation', 'pxf', 'pigment dispersion', 'ocular hypertension',
                'congenital glaucoma', 'buphthalmos', 'iridocorneal endothelial', 'ice syndrome',
                'primary open angle', 'primary angle closure', 'secondary glaucoma',
                'steroid glaucoma', 'phacomorphic glaucoma', 'phacolytic glaucoma',
                'uveitic glaucoma', 'traumatic glaucoma', 'juvenile glaucoma'
            ],
            'cornea': [
                'keratitis', 'keratoconus', 'corneal ulcer', 'corneal dystrophy', 'fuchs',
                'acanthamoeba', 'herpes simplex keratitis', 'herpetic', 'dendrit',
                'pterygium', 'pinguecula', 'band keratopathy', 'pellucid',
                'corneal transplant', 'keratoplasty', 'dsaek', 'dmek', 'dalk',
                'cross-linking', 'cxl', 'corneal graft', 'graft rejection',
                'dry eye', 'meibomian', 'blepharitis', 'sjogren',
                'mooren ulcer', 'terrien', 'salzmann', 'corneal ectasia'
            ],
            'uvea': [
                'uveitis', 'iritis', 'iridocyclitis', 'panuveitis', 'intermediate uveitis',
                'anterior uveitis', 'posterior uveitis', 'vkh', 'vogt-koyanagi-harada',
                'behcet', 'sarcoidosis', 'sympathetic ophthalmia', 'birdshot',
                'toxoplasmosis', 'toxocara', 'cmv retinitis', 'endophthalmitis',
                'multifocal choroiditis', 'serpiginous', 'white dot syndrome',
                'acute retinal necrosis', 'arn', 'presumed ocular histoplasmosis', 'pohs',
                'fuchs heterochromic', 'posner-schlossman', 'hla-b27'
            ],
            'lens_cataract': [
                'cataract', 'phacoemulsification', 'phaco', 'intraocular lens', 'iol',
                'posterior capsule opacification', 'pco', 'yag capsulotomy',
                'ectopia lentis', 'subluxation', 'lens dislocation', 'marfan'
            ],
            'lids': [
                'ptosis', 'entropion', 'ectropion', 'trichiasis', 'blepharospasm',
                'chalazion', 'meibomian cyst', 'hordeolum', 'stye',
                'basal cell carcinoma', 'bcc', 'squamous cell carcinoma', 'scc',
                'sebaceous gland carcinoma', 'merkel cell', 'lid retraction',
                'dermatochalasis', 'blepharoplasty', 'lagophthalmos', 'floppy eyelid'
            ],
            'orbit': [
                'thyroid eye disease', 'ted', 'graves ophthalmopathy', 'proptosis', 'exophthalmos',
                'orbital cellulitis', 'preseptal cellulitis', 'orbital fracture', 'blow-out',
                'orbital tumor', 'orbital tumour', 'cavernous hemangioma', 'lymphoma',
                'optic nerve glioma', 'meningioma', 'rhabdomyosarcoma', 'lacrimal gland tumour',
                'dacryoadenitis', 'orbital pseudotumor', 'idiopathic orbital inflammation'
            ],
            'lacrimal': [
                'dacryocystitis', 'nasolacrimal duct', 'nld obstruction', 'dacryocystorhinostomy',
                'dcr', 'lacrimal obstruction', 'epiphora', 'punctal stenosis',
                'canaliculitis', 'lacrimal sac', 'congenital nld'
            ],
            'neuro_ophthalmology': [
                'optic neuritis', 'papilledema', 'papilloedema', 'optic neuropathy',
                'optic atrophy', 'ischaemic optic neuropathy', 'aion', 'naion',
                'nystagmus', 'cranial nerve palsy', 'third nerve palsy', 'sixth nerve palsy',
                'fourth nerve palsy', 'horner syndrome', 'myasthenia gravis',
                'internuclear ophthalmoplegia', 'ino', 'anisocoria', 'argyll robertson',
                'adie pupil', 'marcus gunn', 'relative afferent pupillary defect', 'rapd',
                'chiasmal', 'hemianopia', 'homonymous', 'bitemporal',
                'idiopathic intracranial hypertension', 'iih', 'pseudotumor cerebri',
                'leber hereditary', 'lhon', 'optic disc drusen',
                'cn vi', 'cn vi palsy', 'abducens nerve', 'lateral rectus',
                'cn iii', 'cn iii palsy', 'oculomotor nerve',
                'cn iv', 'cn iv palsy', 'trochlear nerve', 'superior oblique',
                'supranuclear', 'gaze palsy', 'gaze', 'skew deviation',
                'diplopia', 'binocular diplopia', 'monocular diplopia',
                'visual field defect', 'field defect', 'scotoma',
                'afferent pupillary defect', 'pupillary defect',
                'optic nerve', 'optic disc', 'optic nerve head',
                'cerebellopontine angle', 'cavernous sinus',
                'multiple sclerosis', 'ms', 'demyelination',
                'giant cell arteritis', 'gca', 'temporal arteritis',
                'ischaemic', 'stroke', 'pontine', 'midbrain',
                'cerebral', 'posterior circulation', 'posterior fossa',
                'nuclear', 'fascicular', 'fascicle',
                'pupil', 'efferent pupillary defect', 'pharmacological'
            ],
            'strabismus': [
                'strabismus', 'esotropia', 'exotropia', 'hypertropia', 'amblyopia',
                'duane syndrome', 'brown syndrome', 'moebius', 'squint',
                'convergence insufficiency', 'divergence excess', 'accommodative esotropia',
                'infantile esotropia', 'sensory exotropia', 'consecutive exotropia'
            ],
            'paediatric': [
                'retinopathy of prematurity', 'congenital cataract', 'congenital glaucoma',
                'persistent fetal vasculature', 'pfv', 'leukocoria', 'aniridia',
                'microphthalmos', 'coloboma', 'peter anomaly', 'axenfeld-rieger'
            ],
            'tumours': [
                'retinoblastoma', 'uveal melanoma', 'choroidal melanoma', 'iris melanoma',
                'ciliary body melanoma', 'metastatic', 'choroidal metastasis',
                'choroidal hemangioma', 'choroidal osteoma', 'nevus', 'naevus',
                'melanocytoma', 'astrocytic hamartoma', 'lymphoma intraocular'
            ],
            'sclera': [
                'scleritis', 'episcleritis', 'necrotizing scleritis', 'scleromalacia',
                'posterior scleritis'
            ],
            'refractive': [
                'lasik', 'prk', 'smile', 'refractive surgery', 'myopia', 'hyperopia',
                'astigmatism', 'presbyopia', 'phakic iol', 'icl'
            ],
            'lasers': [
                'laser photocoagulation', 'panretinal', 'prp', 'yag laser', 'slt',
                'argon laser', 'diode laser', 'micropulse', 'pascal'
            ],
            'investigations': [
                'oct', 'fluorescein angiography', 'ffa', 'icg', 'indocyanine green',
                'ultrasound', 'b-scan', 'visual field', 'perimetry', 'humphrey',
                'goldmann', 'gonioscopy', 'pachymetry', 'topography', 'pentacam',
                'specular microscopy', 'electrophysiology', 'erg', 'vep',
                'optical coherence tomography angiography', 'octa'
            ]
        };

        // Build flat list for backward compat
        const OPHTHALMIC_TOPIC_TERMS = Object.values(OPHTHALMIC_TOPIC_CATEGORIES).flat();

        // ═══════════════════════════════════════════════════════
        // TOPIC SCOPING — identify the primary disease category
        // from the infographic title so we can penalize off-topic
        // keywords from other categories.
        // ═══════════════════════════════════════════════════════
        const titleLower = (data.title || '').toLowerCase();

        // Find the LONGEST matching ophthalmic term in the title
        // ("neovascular glaucoma" should match over just "glaucoma")
        let bestTitleMatch = '';
        let primaryCategory = null;
        for (const [category, terms] of Object.entries(OPHTHALMIC_TOPIC_CATEGORIES)) {
            for (const term of terms) {
                if (titleLower.includes(term.toLowerCase()) && term.length > bestTitleMatch.length) {
                    bestTitleMatch = term;
                    primaryCategory = category;
                }
            }
        }

        // Build the primary topic terms set — the specific disease name(s)
        // These are used as a GATE: Kanski pages must mention at least one
        if (bestTitleMatch) {
            primaryTopicTerms.push(bestTitleMatch);
            // Also add any abbreviation/alias that shares the same category
            // and appears in the title
            const categoryTerms = OPHTHALMIC_TOPIC_CATEGORIES[primaryCategory] || [];
            for (const t of categoryTerms) {
                if (t !== bestTitleMatch && titleLower.includes(t.toLowerCase()) && t.length >= 2) {
                    primaryTopicTerms.push(t);
                }
            }
        }

        console.log(`[Kanski Keywords] Primary topic: "${bestTitleMatch}" (category: ${primaryCategory})`);
        console.log(`[Kanski Keywords] Topic scope terms:`, primaryTopicTerms);

        function addTerm(term, weight) {
            const key = term.toLowerCase().trim();
            if (key.length < 2 || seen.has(key)) return;
            seen.add(key);
            weighted.push({ term: key, weight });
        }

        /**
         * Check if a term belongs to a DIFFERENT disease category than the primary topic.
         * Off-topic terms get heavily penalized — they are noise, not signal.
         */
        function isOffTopic(term) {
            if (!primaryCategory) return false; // No topic identified, don't penalize
            const termLower = term.toLowerCase();
            // Check if this term is in the primary category
            const primaryTerms = OPHTHALMIC_TOPIC_CATEGORIES[primaryCategory] || [];
            if (primaryTerms.some(t => t.toLowerCase() === termLower)) return false;
            // Check if it's in a different category
            for (const [cat, terms] of Object.entries(OPHTHALMIC_TOPIC_CATEGORIES)) {
                if (cat === primaryCategory) continue;
                if (terms.some(t => t.toLowerCase() === termLower)) return true;
            }
            return false;
        }

        // ── Pass 1: Extract primary topic from title ──
        // The infographic title is THE most important signal.
        // Match known ophthalmic terms in the title with weight 50
        OPHTHALMIC_TOPIC_TERMS.forEach(term => {
            if (titleLower.includes(term.toLowerCase())) {
                // Primary topic terms from title get full weight;
                // other-category terms found in title get reduced weight
                const off = isOffTopic(term);
                addTerm(term, off ? 5 : 50);
            }
        });

        // Also add the full title as a phrase (weight 30)
        if (data.title) addTerm(data.title, 30);

        // Add individual title words that are NOT stop words (weight 10 for medical-looking, 3 otherwise)
        if (data.title) {
            data.title.split(/[\s,\-:;()/]+/).forEach(w => {
                const clean = w.replace(/[^a-zA-Z0-9'-]/g, '').toLowerCase();
                if (clean.length <= 2 || stopWords.has(clean)) return;
                // Boost words that look medical (long, Latin/Greek-ish)
                const isMedical = clean.length >= 6 || /itis$|oma$|osis$|emia$|opia$|ectomy$|plasty$|scopy$|pathy$|graft|laser|phaco|uvea|retin|cornea|sclera|iris|pupil|nerve|orbit/.test(clean);
                addTerm(clean, isMedical ? 20 : 3);
            });
        }

        // ── Pass 1b: Summary text ──
        // Summaries are dense with diagnostic terminology — scan for any known
        // ophthalmic term and, if on-topic, add it with moderate weight.
        if (data.summary && typeof data.summary === 'string' && data.summary.length > 10) {
            const summaryLower = data.summary.toLowerCase();
            OPHTHALMIC_TOPIC_TERMS.forEach(term => {
                if (summaryLower.includes(term.toLowerCase())) {
                    addTerm(term, isOffTopic(term) ? 1 : 12);
                }
            });
            // Also harvest medical-looking words from the summary
            summaryLower.split(/[\s,.\-:;()/]+/).forEach(w => {
                const clean = w.replace(/[^a-z0-9'-]/g, '');
                if (clean.length < 6 || stopWords.has(clean)) return;
                const isMedical = /itis$|oma$|osis$|emia$|opia$|ectomy$|plasty$|scopy$|pathy$|phoresis$|angio|neuro|retin|cornea|sclera|chorioid|uveit|vitre|macul|foveal|papill|nystag|strabis/.test(clean);
                if (isMedical) addTerm(clean, 6);
            });
        }

        // ── Pass 2: Section titles (weight 5-15, penalized if off-topic) ──
        if (data.sections && Array.isArray(data.sections)) {
            data.sections.forEach(s => {
                if (!s || !s.title) return;
                const secTitleLower = s.title.toLowerCase();

                // Check for known ophthalmic terms in section titles
                OPHTHALMIC_TOPIC_TERMS.forEach(term => {
                    if (secTitleLower.includes(term.toLowerCase())) {
                        const off = isOffTopic(term);
                        addTerm(term, off ? 1 : 15); // Heavily penalize off-topic section terms
                    }
                });

                // Individual section title words (weight 5)
                s.title.split(/[\s,\-:;()/]+/).forEach(w => {
                    const clean = w.replace(/[^a-zA-Z0-9'-]/g, '').toLowerCase();
                    if (clean.length > 3 && !stopWords.has(clean)) addTerm(clean, 5);
                });
            });
        }

        // ── Pass 3: Section content — only add on-topic terms (weight 1-3) ──
        if (data.sections && Array.isArray(data.sections)) {
            data.sections.forEach(s => {
                if (!s || !s.content) return;
                let textBlob = '';
                try {
                    if (typeof s.content === 'string') textBlob = s.content;
                    else if (Array.isArray(s.content)) textBlob = s.content.map(c => typeof c === 'string' ? c : (c && c.label ? c.label : '')).join(' ');
                    else if (typeof s.content === 'object') {
                        textBlob = Object.values(s.content).map(v => typeof v === 'string' ? v : '').join(' ');
                    }
                } catch { /* ignore */ }

                if (textBlob.length > 10) {
                    const contentLower = textBlob.toLowerCase();
                    // Only add on-topic ophthalmic terms from content (skip off-topic entirely)
                    OPHTHALMIC_TOPIC_TERMS.forEach(term => {
                        if (contentLower.includes(term.toLowerCase())) {
                            if (!isOffTopic(term)) {
                                addTerm(term, 3);
                            }
                            // Off-topic content terms are completely skipped
                        }
                    });
                }
            });
        }

        // ── Pass 4: Chapter category context (weight 8) ──
        if (data.chapterId && data.chapterId !== 'uncategorized') {
            const chapter = DEFAULT_CHAPTERS.find(c => c.id === data.chapterId);
            if (chapter) {
                // Add the chapter name words
                chapter.name.split(/[\s&,]+/).forEach(w => {
                    const clean = w.toLowerCase().trim();
                    if (clean.length > 2 && !stopWords.has(clean)) addTerm(clean, 8);
                });
            }
        }

        // Sort: highest weight first
        weighted.sort((a, b) => b.weight - a.weight);

        return { keywords: weighted, primaryTopicTerms };
    }

    async function showKanskiModal(topPages) {
        // Create or reuse modal
        let kModal = document.getElementById('kanski-modal');
        if (!kModal) {
            kModal = document.createElement('div');
            kModal.id = 'kanski-modal';
            kModal.className = 'modal-overlay';
            kModal.innerHTML = `
                <div class="modal-content modal-lg" style="border: 2px solid #0891b2; max-width: 900px;">
                    <div class="modal-header" style="background: linear-gradient(135deg, #0891b2 0%, #0e7490 100%); color: white;">
                        <h2 style="display: flex; align-items: center; gap: 8px;">
                            <span class="material-symbols-rounded">photo_library</span>
                            Kanski Clinical Photos
                        </h2>
                        <div style="display: flex; gap: 8px; align-items: center;">
                            <button id="kanski-insert-btn" class="icon-btn-ghost" style="color: white; display: flex; align-items: center; gap: 4px; padding: 6px 12px; border: 1px solid rgba(255,255,255,0.4); border-radius: 6px; font-size: 0.8rem; font-weight: 600;" title="Insert selected images into infographic">
                                <span class="material-symbols-rounded" style="font-size: 1.1rem;">add_photo_alternate</span>
                                Insert into Infographic
                            </button>
                            <button id="close-kanski-modal" class="icon-btn-ghost" style="color: white;">
                                <span class="material-symbols-rounded">close</span>
                            </button>
                        </div>
                    </div>
                    <div class="modal-body" id="kanski-modal-body" style="max-height: 75vh; overflow-y: auto; padding: 1rem;">
                    </div>
                </div>
            `;
            document.body.appendChild(kModal);

            kModal.querySelector('#close-kanski-modal').addEventListener('click', () => {
                kModal.classList.remove('active');
            });
            kModal.addEventListener('click', (e) => {
                if (e.target === kModal) kModal.classList.remove('active');
            });
        }

        const body = kModal.querySelector('#kanski-modal-body');
        body.innerHTML = `
            <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 1rem; flex-wrap: wrap;">
                <p style="margin: 0; color: #0e7490; font-weight: 600;">
                    <span class="material-symbols-rounded" style="font-size: 1rem; vertical-align: middle;">menu_book</span>
                    ${topPages.length} relevant page(s) found for "${currentInfographicData.title}"
                </p>
                <span style="font-size: 0.8rem; color: #64748b;">Click images to select, then insert into infographic</span>
            </div>
            <div id="kanski-images-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 1rem;">
                ${topPages.map((p, idx) => `
                    <div class="kanski-page-card" data-page="${p.pageNum}" data-index="${idx}"
                        style="border: 2px solid #e2e8f0; border-radius: 8px; overflow: hidden; cursor: pointer; transition: all 0.2s; position: relative;">
                        <div class="kanski-img-container" style="background: #f1f5f9; display: flex; align-items: center; justify-content: center; min-height: 200px;">
                            <div class="kanski-loading" style="text-align: center; color: #94a3b8;">
                                <span class="material-symbols-rounded" style="font-size: 2rem; animation: spin 1s linear infinite;">progress_activity</span>
                                <p style="font-size: 0.8rem; margin: 4px 0 0;">Rendering p.${p.pageNum}...</p>
                            </div>
                        </div>
                        <div style="padding: 0.5rem 0.75rem; background: white; border-top: 1px solid #e2e8f0;">
                            <div style="font-size: 0.8rem; font-weight: 600; color: #0e7490;">Page ${p.pageNum}</div>
                            <div style="font-size: 0.7rem; color: #64748b; margin-top: 2px;">
                                Score: ${p.score} · Keywords: ${p.matchedKeywords.slice(0, 3).join(', ')}
                            </div>
                        </div>
                        <div class="kanski-selected-badge" style="display: none; position: absolute; top: 8px; right: 8px; background: #0891b2; color: white; width: 28px; height: 28px; border-radius: 50%; display: none; align-items: center; justify-content: center; font-size: 1.2rem; box-shadow: 0 2px 6px rgba(0,0,0,0.3);">
                            <span class="material-symbols-rounded" style="font-size: 1.2rem;">check</span>
                        </div>
                    </div>
                `).join('')}
            </div>
        `;

        // Add spin animation if not exists
        if (!document.getElementById('kanski-spin-style')) {
            const style = document.createElement('style');
            style.id = 'kanski-spin-style';
            style.textContent = `@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`;
            document.head.appendChild(style);
        }

        kModal.classList.add('active');

        // Render page images asynchronously
        const selectedPages = new Set();

        for (const p of topPages) {
            try {
                const page = await kanskiPdfDoc.getPage(p.pageNum);
                // Lower scale on mobile to prevent memory crash
                const isMobileRender = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
                    || ('ontouchstart' in window && window.innerWidth < 1024);
                const renderScale = isMobileRender ? 1.0 : 1.5;
                const viewport = page.getViewport({ scale: renderScale });
                const canvas = document.createElement('canvas');
                canvas.width = viewport.width;
                canvas.height = viewport.height;
                const ctx = canvas.getContext('2d');
                await page.render({ canvasContext: ctx, viewport }).promise;

                // Convert to image
                const imgUrl = canvas.toDataURL('image/jpeg', 0.85);
                const card = body.querySelector(`.kanski-page-card[data-page="${p.pageNum}"]`);
                if (card) {
                    const container = card.querySelector('.kanski-img-container');
                    container.innerHTML = `<img src="${imgUrl}" style="width: 100%; display: block;" alt="Kanski p.${p.pageNum}">`;
                    card.dataset.imgUrl = imgUrl;
                }
            } catch (err) {
                console.warn(`Failed to render page ${p.pageNum}:`, err);
                const card = body.querySelector(`.kanski-page-card[data-page="${p.pageNum}"]`);
                if (card) {
                    card.querySelector('.kanski-img-container').innerHTML = `<div style="padding: 2rem; text-align: center; color: #ef4444;"><span class="material-symbols-rounded">error</span><p>Failed to render</p></div>`;
                }
            }
        }

        // Selection toggle on card click
        body.querySelectorAll('.kanski-page-card').forEach(card => {
            card.addEventListener('click', () => {
                const pageNum = parseInt(card.dataset.page);
                const badge = card.querySelector('.kanski-selected-badge');
                if (selectedPages.has(pageNum)) {
                    selectedPages.delete(pageNum);
                    card.style.borderColor = '#e2e8f0';
                    card.style.boxShadow = '';
                    if (badge) badge.style.display = 'none';
                } else {
                    selectedPages.add(pageNum);
                    card.style.borderColor = '#0891b2';
                    card.style.boxShadow = '0 0 0 3px rgba(8, 145, 178, 0.3)';
                    if (badge) badge.style.display = 'flex';
                }
            });
        });

        // Insert into infographic button
        const insertBtn = kModal.querySelector('#kanski-insert-btn');
        insertBtn.onclick = () => {
            if (selectedPages.size === 0) {
                // If none selected, insert all
                if (!confirm(`No images selected. Insert all ${topPages.length} images into the infographic?`)) return;
                topPages.forEach(p => selectedPages.add(p.pageNum));
            }

            // Collect selected images
            const images = [];
            body.querySelectorAll('.kanski-page-card').forEach(card => {
                const pageNum = parseInt(card.dataset.page);
                if (selectedPages.has(pageNum) && card.dataset.imgUrl) {
                    images.push({
                        pageNum,
                        imgUrl: card.dataset.imgUrl,
                        keywords: topPages.find(p => p.pageNum === pageNum)?.matchedKeywords || []
                    });
                }
            });

            if (images.length === 0) {
                alert('No rendered images available to insert.');
                return;
            }

            // Insert images into the currently rendered infographic
            insertKanskiImages(images);
            kModal.classList.remove('active');
        };
    }

    function insertKanskiImages(images) {
        const posterGrid = document.querySelector('.poster-grid');
        if (!posterGrid) {
            alert('No infographic is currently displayed. Please load one first.');
            return;
        }

        // Remove any existing Kanski section first
        const existingSection = posterGrid.querySelector('#kanski-images-section');
        if (existingSection) existingSection.remove();

        // Create a Kanski images section card
        const kanskiSection = document.createElement('div');
        kanskiSection.id = 'kanski-images-section';
        kanskiSection.className = 'poster-card card-key_point col-span-2 theme-blue';
        kanskiSection.style.cssText = 'animation-delay: 0ms;';

        // Check if already adhered for this infographic
        const isAlreadyAdhered = isKanskiAdhered();

        kanskiSection.innerHTML = `
            <h3 class="card-title" style="color: #0e7490;">
                <div class="icon-box" style="background: linear-gradient(135deg, #0891b2, #0e7490);"><span class="material-symbols-rounded">photo_library</span></div>
                Kanski Clinical Photos
                <span style="font-size: 0.75rem; font-weight: 400; color: #64748b; margin-left: auto;">
                    ${images.length} image(s)
                </span>
            </h3>
            <div style="display: flex; gap: 0.5rem; margin: 0.5rem 0; flex-wrap: wrap;">
                <button id="kanski-adhere-btn" class="btn-small" title="Save permanently with this infographic"
                    style="display: flex; align-items: center; gap: 4px; padding: 6px 14px; border-radius: 6px; font-weight: 600; font-size: 0.8rem;
                    background: ${isAlreadyAdhered ? '#d1fae5' : 'linear-gradient(135deg, #059669, #047857)'}; 
                    color: ${isAlreadyAdhered ? '#047857' : 'white'}; 
                    border: ${isAlreadyAdhered ? '1px solid #6ee7b7' : 'none'}; cursor: pointer; transition: all 0.2s;">
                    <span class="material-symbols-rounded" style="font-size: 1rem;">${isAlreadyAdhered ? 'check_circle' : 'push_pin'}</span>
                    ${isAlreadyAdhered ? 'Adhered' : 'Adhere'}
                </button>
                <button id="kanski-remove-btn" class="btn-small" title="Remove Kanski images from this infographic"
                    style="display: flex; align-items: center; gap: 4px; padding: 6px 14px; border-radius: 6px; font-weight: 600; font-size: 0.8rem;
                    background: linear-gradient(135deg, #ef4444, #dc2626); color: white; border: none; cursor: pointer; transition: all 0.2s;">
                    <span class="material-symbols-rounded" style="font-size: 1rem;">delete</span>
                    Remove
                </button>
            </div>
            <div class="kanski-images-display" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 0.75rem; margin-top: 0.5rem;">
                ${images.map(img => `
                    <div style="border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; background: white;">
                        <img src="${img.imgUrl}" class="kanski-img-toggle"
                            alt="Kanski p.${img.pageNum}" 
                            title="Click to expand/collapse">
                        <div style="padding: 4px 8px; font-size: 0.7rem; color: #64748b; background: #f8fafc; border-top: 1px solid #e2e8f0;">
                            <strong>p.${img.pageNum}</strong> · ${img.keywords.slice(0, 3).join(', ')}
                        </div>
                    </div>
                `).join('')}
            </div>
        `;

        // Insert at the end of the poster grid
        posterGrid.appendChild(kanskiSection);

        // ── Adhere button: save images to IndexedDB, meta to localStorage ──
        const adhereBtn = kanskiSection.querySelector('#kanski-adhere-btn');
        adhereBtn.addEventListener('click', async () => {
            if (!currentInfographicData) {
                alert('No infographic loaded.');
                return;
            }

            // Find the matching library item
            const library = getLibraryCache();
            const item = library.find(i => i.title === currentInfographicData.title);
            if (!item) {
                alert('This infographic is not saved in your library. Save it first, then adhere Kanski images.');
                return;
            }

            adhereBtn.disabled = true;
            adhereBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">hourglass_top</span> Saving...';

            // Store actual image data in IndexedDB (no size limit)
            const idbImages = images.map(img => ({
                pageNum: img.pageNum,
                imgUrl: img.imgUrl,
                keywords: img.keywords.slice(0, 5)
            }));
            const saved = await saveKanskiToIDB(currentInfographicData.title, idbImages);

            if (!saved) {
                alert('Failed to save Kanski images. Please try again.');
                adhereBtn.disabled = false;
                adhereBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">push_pin</span> Adhere';
                return;
            }

            // Store lightweight meta in localStorage (just page nums + keywords, NO images)
            item.kanskiMeta = images.map(img => ({
                pageNum: img.pageNum,
                keywords: img.keywords.slice(0, 5)
            }));
            // Clean up any legacy kanskiImages from localStorage
            delete item.kanskiImages;
            if (item.data) {
                delete item.data.kanskiImages;
            }

            saveLibraryToIDB(library);

            // Update button appearance to show "Adhered"
            adhereBtn.disabled = false;
            adhereBtn.style.background = '#d1fae5';
            adhereBtn.style.color = '#047857';
            adhereBtn.style.border = '1px solid #6ee7b7';
            adhereBtn.innerHTML = '<span class="material-symbols-rounded" style="font-size: 1rem;">check_circle</span> Adhered';

            alert(`✅ ${images.length} Kanski image(s) permanently saved with "${currentInfographicData.title}".\n\nThey will load automatically whenever you open this infographic.`);
        });

        // ── Remove button: remove Kanski images section (and optionally from storage) ──
        const removeBtn = kanskiSection.querySelector('#kanski-remove-btn');
        removeBtn.addEventListener('click', async () => {
            const hasAdhered = isKanskiAdhered();

            if (hasAdhered) {
                const removeFromLibrary = confirm(
                    'Kanski images are permanently adhered to this infographic.\n\n' +
                    'Click OK to remove them permanently (from library too).\n' +
                    'Click Cancel to only hide them for this session.'
                );

                if (removeFromLibrary) {
                    // Remove meta from localStorage
                    const library = getLibraryCache();
                    const item = library.find(i => i.title === currentInfographicData.title);
                    if (item) {
                        delete item.kanskiMeta;
                        delete item.kanskiImages; // Clean up legacy
                        if (item.data) {
                            delete item.data.kanskiMeta;
                            delete item.data.kanskiImages;
                        }
                        saveLibraryToIDB(library);
                    }
                    // Remove images from IndexedDB
                    await deleteKanskiFromIDB(currentInfographicData.title);
                }
            }

            // Remove from DOM
            kanskiSection.remove();
        });

        // Delegated click handler for image expand/collapse (iOS-safe)
        kanskiSection.addEventListener('click', (e) => {
            const img = e.target.closest('.kanski-img-toggle');
            if (img) img.classList.toggle('kanski-img-expanded');
        });

        // Scroll to the new section
        kanskiSection.scrollIntoView({ behavior: 'smooth', block: 'center' });

        alert(`✅ ${images.length} Kanski image(s) inserted into the infographic!\n\nUse "Adhere" to save them permanently, or they will disappear when you navigate away.`);
    }

    /**
     * Check if current infographic has adhered Kanski images in library
     * (checks lightweight meta in localStorage — no heavy image data)
     */
    function isKanskiAdhered() {
        if (!currentInfographicData) return false;
        try {
            const library = getLibraryCache();
            const item = library.find(i => i.title === currentInfographicData.title);
            return item && item.kanskiMeta && item.kanskiMeta.length > 0;
        } catch { return false; }
    }

    // ═══════════════════════════════════════════════════════════════
    // AUTO-ADHERE — called from the Save flow (no modal, no prompts)
    // Runs topic matching + renders top pages + saves to IndexedDB,
    // and stores a lightweight `kanskiMeta` on the library item so
    // loadAdheredKanskiImages() re-injects them on re-open.
    // ═══════════════════════════════════════════════════════════════
    async function autoAdhereForTitle(title, opts = {}) {
        const maxImages = Math.max(1, Math.min(opts.maxImages || 6, 12));
        try {
            // Silently ensure cached PDF + index (never prompts for file)
            if (!kanskiPdfDoc || kanskiPageTexts.length === 0) {
                const cachedIndex = await loadCachedIndex();
                if (cachedIndex && cachedIndex.length > 0) {
                    kanskiPageTexts = cachedIndex;
                }
                // Try IDB binary cache first
                if (!kanskiPdfDoc) {
                    const cachedPdf = await loadCachedPdf();
                    if (cachedPdf) {
                        try { kanskiPdfDoc = await loadPdfFromBuffer(cachedPdf); }
                        catch (e) { console.warn('[Kanski Auto-Adhere] PDF buffer load failed:', e); }
                    }
                }
                // Fallback: persistent File System Access handle (Chromium, permission must already be granted)
                if (!kanskiPdfDoc && hasFileSystemAccess) {
                    try {
                        const handle = await loadKanskiFileHandle();
                        if (handle && typeof handle.queryPermission === 'function') {
                            const perm = await handle.queryPermission({ mode: 'read' });
                            if (perm === 'granted') {
                                const buf = await tryReopenFromHandle(handle);
                                if (buf) kanskiPdfDoc = await loadPdfFromBuffer(buf);
                            }
                        }
                    } catch (e) { console.warn('[Kanski Auto-Adhere] Handle reopen failed:', e); }
                }
                if (!kanskiPdfDoc || kanskiPageTexts.length === 0) {
                    console.log('[Kanski Auto-Adhere] No cached Kanski PDF/index available — skipping.');
                    return { success: false, reason: 'no_cache' };
                }
            }

            // Pick the library item with this title (use the most recent match)
            let library = (typeof getLibraryCache === 'function') ? getLibraryCache() : [];
            let item = library.find(i => i.title === title);
            if (!item) {
                console.warn('[Kanski Auto-Adhere] Library item not found for title:', title);
                return { success: false, reason: 'no_item' };
            }

            // Build a synthetic data object for the matcher (must have .title)
            const data = item.data || { title: item.title, summary: item.summary, sections: [] };
            if (!data.title) data.title = item.title;

            // Score Kanski pages (shared helper — same as auto/manual modes)
            const { keywords: weightedKeywords, primaryTopicTerms } = extractInfographicKeywordsWeighted(data);
            const scoredPages = scoreKanskiPages(weightedKeywords, primaryTopicTerms);
            const topPages = diversifyTopPages(scoredPages, maxImages, { maxPerWindow: 2, windowSize: 3 });
            if (topPages.length === 0) {
                console.log(`[Kanski Auto-Adhere] No Kanski pages matched "${title}".`);
                return { success: false, reason: 'no_matches' };
            }

            // Render pages
            const images = [];
            const isMobileRender = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
                || ('ontouchstart' in window && window.innerWidth < 1024);
            const renderScale = isMobileRender ? 1.0 : 1.5;
            for (const p of topPages) {
                try {
                    const page = await kanskiPdfDoc.getPage(p.pageNum);
                    const viewport = page.getViewport({ scale: renderScale });
                    const canvas = document.createElement('canvas');
                    canvas.width = viewport.width;
                    canvas.height = viewport.height;
                    const ctx = canvas.getContext('2d');
                    await page.render({ canvasContext: ctx, viewport }).promise;
                    images.push({
                        pageNum: p.pageNum,
                        imgUrl: canvas.toDataURL('image/jpeg', 0.82),
                        keywords: (p.matchedKeywords || []).slice(0, 5)
                    });
                } catch (err) {
                    console.warn(`[Kanski Auto-Adhere] Failed page ${p.pageNum}:`, err);
                }
            }
            if (images.length === 0) return { success: false, reason: 'render_failed' };

            // Save images to IndexedDB
            const ok = await saveKanskiToIDB(title, images);
            if (!ok) return { success: false, reason: 'idb_save_failed' };

            // Update lightweight meta on the library item
            library = getLibraryCache();
            item = library.find(i => i.title === title);
            if (item) {
                item.kanskiMeta = images.map(img => ({ pageNum: img.pageNum, keywords: img.keywords }));
                delete item.kanskiImages;
                if (item.data) {
                    delete item.data.kanskiImages;
                }
                saveLibraryToIDB(library);
            }

            // If this item is currently displayed, refresh the on-screen section
            if (currentInfographicData && currentInfographicData.title === title) {
                try { loadAdheredKanskiImages(currentInfographicData); } catch (e) { /* ignore */ }
            }

            console.log(`[Kanski Auto-Adhere] Adhered ${images.length} image(s) to "${title}".`);
            return { success: true, count: images.length };
        } catch (err) {
            console.error('[Kanski Auto-Adhere] Error:', err);
            return { success: false, reason: 'exception', error: err.message };
        }
    }

    // Expose to save flow
    window.kanskiAutoAdhere = autoAdhereForTitle;

    // ═══════════════════════════════════════════════════════════════
    // GLOBAL AUTO-ATTACH — called by the Save button after saving
    // a new infographic. Quietly runs match → render → adhere without
    // any modals or prompts. No-op if the Kanski PDF isn't cached yet.
    // ═══════════════════════════════════════════════════════════════
    window.autoAttachKanskiOnSave = async function (libraryItem, opts = {}) {
        try {
            if (!libraryItem || !libraryItem.title) return false;
            // Skip if already adhered
            if (libraryItem.kanskiMeta && libraryItem.kanskiMeta.length > 0) return false;

            // Only try if we have the PDF/index cached or loaded in this session.
            // ensureKanskiReady() returns false when no cache exists (and would
            // otherwise need a user file-picker, which we skip on autosave).
            const ready = await ensureKanskiReady();
            if (!ready) {
                console.log('[Kanski AutoAttach] No Kanski PDF cached — skipping.');
                return false;
            }

            const data = libraryItem.data || libraryItem;
            const { keywords: weightedKeywords, primaryTopicTerms } =
                extractInfographicKeywordsWeighted(data);

            // Score pages via shared helper (figure-boost, proximity, diversity)
            const scored = scoreKanskiPages(weightedKeywords, primaryTopicTerms);
            const MAX_IMAGES = opts.maxImages || 8;
            const topPages = diversifyTopPages(scored, MAX_IMAGES, { maxPerWindow: 2, windowSize: 3 });
            if (topPages.length === 0) {
                console.log(`[Kanski AutoAttach] No matching pages for "${libraryItem.title}".`);
                return false;
            }

            // Render pages → data URLs
            const images = [];
            for (const p of topPages) {
                try {
                    const page = await kanskiPdfDoc.getPage(p.pageNum);
                    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
                        || ('ontouchstart' in window && window.innerWidth < 1024);
                    const vp = page.getViewport({ scale: isMobile ? 1.0 : 1.5 });
                    const canvas = document.createElement('canvas');
                    canvas.width = vp.width;
                    canvas.height = vp.height;
                    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
                    images.push({
                        pageNum: p.pageNum,
                        imgUrl: canvas.toDataURL('image/jpeg', 0.85),
                        keywords: (p.matchedKeywords || []).slice(0, 5)
                    });
                } catch (err) {
                    console.warn(`[Kanski AutoAttach] Render failed for page ${p.pageNum}:`, err);
                }
            }
            if (images.length === 0) return false;

            // Persist: images → IndexedDB, meta → library item in localStorage
            const saved = await saveKanskiToIDB(libraryItem.title, images);
            if (!saved) return false;

            libraryItem.kanskiMeta = images.map(img => ({
                pageNum: img.pageNum,
                keywords: img.keywords
            }));
            // Clean legacy blob fields just in case
            delete libraryItem.kanskiImages;
            if (libraryItem.data) delete libraryItem.data.kanskiImages;

            // Rewrite library cache so the meta sticks
            try {
                const lib = getLibraryCache();
                const idx = lib.findIndex(i => i.id === libraryItem.id || i.title === libraryItem.title);
                if (idx !== -1) {
                    lib[idx].kanskiMeta = libraryItem.kanskiMeta;
                    saveLibraryToIDB(lib);
                }
            } catch (err) {
                console.warn('[Kanski AutoAttach] Failed to persist meta to library cache:', err);
            }

            // If this infographic is the one currently displayed, show the images inline
            if (currentInfographicData && currentInfographicData.title === libraryItem.title) {
                try { loadAdheredKanskiImages(currentInfographicData); } catch {}
            }

            console.log(`[Kanski AutoAttach] Adhered ${images.length} image(s) to "${libraryItem.title}".`);
            return images.length;
        } catch (err) {
            console.warn('[Kanski AutoAttach] Error:', err);
            return false;
        }
    };

    // ═══════════════════════════════════════════════════════════════
    // BATCH BACKFILL — auto-attach Kanski images to every library item
    // that doesn't already have `kanskiMeta`. Shows a progress modal.
    // ═══════════════════════════════════════════════════════════════
    window.autoAttachKanskiToAllLibrary = async function () {
        let ready = await ensureKanskiReady();

        // If the PDF/index aren't cached, give the user a one-click way to pick the file
        // here (same flow as the main Kanski Pics button), instead of a dead-end alert.
        if (!ready) {
            const go = confirm(
                'Load the Kanski PDF now?\n\n' +
                'You\'ll be asked to pick the file once. After that it will be cached/linked in your browser ' +
                'so every future scan runs silently.\n\n' +
                'OK = Select Kanski PDF\n' +
                'Cancel = Abort'
            );
            if (!go) return;

            // Prefer the modern picker where available (Chrome/Edge) so we can persist a file handle.
            if (hasFileSystemAccess) {
                const picked = await pickKanskiFile();
                if (picked && picked.file) {
                    await handleKanskiFileLoad(picked.file, picked.handle, { silent: true });
                    ready = !!kanskiPdfDoc;
                }
            }

            // Fallback: classic <input type="file"> (Safari, Firefox, iOS, etc.)
            if (!ready) {
                await new Promise((resolve) => {
                    const onChange = async (e) => {
                        const file = e.target.files && e.target.files[0];
                        if (!file) { resolve(); return; }
                        await handleKanskiFileLoad(file, null, { silent: true });
                        resolve();
                    };
                    kanskiInput.addEventListener('change', onChange, { once: true });
                    showKanskiToast(kanskiPromptMessage());
                    kanskiInput.click();
                });
                ready = !!kanskiPdfDoc;
            }

            if (!ready) return; // User cancelled / couldn't load
        }

        const library = (typeof getLibraryCache === 'function') ? getLibraryCache() : [];
        if (!library || library.length === 0) {
            alert('Your library is empty.');
            return;
        }

        const pending = library.filter(it => !it.kanskiMeta || it.kanskiMeta.length === 0);
        if (pending.length === 0) {
            alert('Every infographic in your library already has Kanski photos attached.');
            return;
        }

        if (!confirm(`Scan the Kanski PDF and auto-attach matching clinical photos to ${pending.length} infographic(s)?\n\nThis runs locally in your browser and may take a few minutes.`)) return;

        // Build progress modal
        const overlay = document.createElement('div');
        overlay.id = 'kanski-backfill-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.75);backdrop-filter:blur(6px);z-index:100000;display:flex;align-items:center;justify-content:center;';
        overlay.innerHTML = `
            <div style="background:white;border-radius:16px;padding:2rem;width:min(92vw,520px);box-shadow:0 24px 48px rgba(0,0,0,0.3);">
                <div style="display:flex;align-items:center;gap:12px;margin-bottom:1rem;">
                    <span class="material-symbols-rounded" style="font-size:2rem;color:#0891b2;">photo_library</span>
                    <h3 style="margin:0;font-size:1.25rem;color:#0f172a;">Auto-attaching Kanski photos</h3>
                </div>
                <p id="kbf-status" style="color:#475569;font-size:0.9rem;margin:0 0 1rem;">Preparing…</p>
                <div style="background:#e2e8f0;height:10px;border-radius:6px;overflow:hidden;margin-bottom:0.75rem;">
                    <div id="kbf-bar" style="height:100%;width:0%;background:linear-gradient(90deg,#0891b2,#0e7490);transition:width 0.3s;"></div>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.85rem;color:#64748b;">
                    <span id="kbf-counter">0 / ${pending.length}</span>
                    <span id="kbf-attached" style="color:#0891b2;font-weight:600;">0 photos attached</span>
                </div>
                <div style="margin-top:1.25rem;display:flex;justify-content:flex-end;gap:8px;">
                    <button id="kbf-cancel" style="background:#f1f5f9;color:#0f172a;border:none;padding:8px 16px;border-radius:8px;cursor:pointer;font-weight:500;">Stop</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        const status = overlay.querySelector('#kbf-status');
        const bar = overlay.querySelector('#kbf-bar');
        const counter = overlay.querySelector('#kbf-counter');
        const attachedEl = overlay.querySelector('#kbf-attached');
        let cancelled = false;
        overlay.querySelector('#kbf-cancel').addEventListener('click', () => { cancelled = true; });

        let totalAttached = 0;
        let processed = 0;
        for (const item of pending) {
            if (cancelled) break;
            status.textContent = `Scoring pages for: ${item.title}`;
            try {
                const count = await window.autoAttachKanskiOnSave(item, { maxImages: 6 });
                if (count) totalAttached += count;
            } catch (err) {
                console.warn(`[Kanski Backfill] Failed for "${item.title}":`, err);
            }
            processed++;
            const pct = (processed / pending.length) * 100;
            bar.style.width = `${pct}%`;
            counter.textContent = `${processed} / ${pending.length}`;
            attachedEl.textContent = `${totalAttached} photos attached`;
            // Yield to the UI so the progress bar actually paints
            await new Promise(r => setTimeout(r, 30));
        }

        status.textContent = cancelled
            ? `Stopped. Processed ${processed} of ${pending.length}.`
            : `Done — attached ${totalAttached} photo${totalAttached === 1 ? '' : 's'} across ${processed} infographic${processed === 1 ? '' : 's'}.`;
        overlay.querySelector('#kbf-cancel').textContent = 'Close';
        overlay.querySelector('#kbf-cancel').onclick = () => {
            overlay.remove();
            // Re-render library if modal is open
            if (typeof renderLibraryList === 'function') {
                try { renderLibraryList(); } catch {}
            }
        };
    };

    // Wire the Library header button
    const backfillBtn = document.getElementById('kanski-backfill-btn');
    if (backfillBtn) {
        backfillBtn.addEventListener('click', () => window.autoAttachKanskiToAllLibrary());
    }

    console.log('Kanski Pics initialized.');
}

/* ========================================
   INITIALIZE ALL STUDIO TOOLS
   ======================================== */

document.addEventListener('DOMContentLoaded', () => {
    // Initialize all studio tools
    setupAudioOverview();
    setupVideoOverview();
    setupMindMap();
    setupReports();
    setupFlashcards();
    setupQuiz();
    setupSlideDeck();
    setupKanskiPics();
    setupStickyNotes();

    // Initialize Community Hub
    setupCommunityHub();

    // Initialize Music Player
    setupMusicPlayer();

    // Initialize Narrator
    setupNarrator();

    // Initially disable tools
    disableStudioTools();
});

// ==========================================
// STORY NARRATOR
// ==========================================
function setupNarrator() {
    const readBtn = document.getElementById('read-aloud-btn');
    if (!readBtn) return;

    let isReading = false;
    let utterance = null;

    readBtn.addEventListener('click', () => {
        if (isReading) {
            // Stop reading
            window.speechSynthesis.cancel();
            isReading = false;
            readBtn.classList.remove('active');
            readBtn.innerHTML = '<span class="material-symbols-rounded">record_voice_over</span>';
            return;
        }

        if (!currentInfographicData) {
            alert('Please generate or load an infographic first.');
            return;
        }

        // build text to read
        const data = currentInfographicData;
        let textToRead = `${data.title}. ${data.summary || ''}. `;

        if (data.sections) {
            data.sections.forEach(section => {
                textToRead += `${section.title}. `;
                if (Array.isArray(section.content)) {
                    textToRead += section.content.join('. ');
                } else if (typeof section.content === 'string') {
                    textToRead += section.content;
                } else if (typeof section.content === 'object') {
                    // handle objects like mnemonics or centers
                    if (section.content.mnemonic) {
                        textToRead += `Mnemonic: ${section.content.mnemonic}. ${section.content.explanation}. `;
                    }
                    if (section.content.center) {
                        textToRead += `${section.content.center}. ${section.content.branches.join('. ')}. `;
                    }
                }
                textToRead += '. ';
            });
        }

        // Start reading
        utterance = new SpeechSynthesisUtterance(textToRead);

        // Select a voice (prefer English Female / Storyteller)
        const voices = window.speechSynthesis.getVoices();

        // Priority: specific high-quality voices -> any female english -> any english
        const preferredVoices = [
            'Google UK English Female',
            'Google US English',
            'Samantha',
            'Microsoft Zira',
            'Daniel' // Good fallback for GB
        ];

        let selectedVoice = null;

        // 1. Try preferred list
        for (const name of preferredVoices) {
            selectedVoice = voices.find(v => v.name.includes(name));
            if (selectedVoice) break;
        }

        // 2. Try any English Female
        if (!selectedVoice) {
            selectedVoice = voices.find(v => v.lang.startsWith('en') && (v.name.toLowerCase().includes('female') || v.name.includes('Samantha')));
        }

        // 3. Try any English GB or US
        if (!selectedVoice) {
            selectedVoice = voices.find(v => v.lang.startsWith('en-GB')) || voices.find(v => v.lang.startsWith('en-US'));
        }

        if (selectedVoice) {
            utterance.voice = selectedVoice;
        }

        utterance.rate = 0.85; // Slower rate regarding user request
        utterance.pitch = 1.0; // Default pitch

        utterance.onend = () => {
            isReading = false;
            readBtn.classList.remove('active');
            readBtn.innerHTML = '<span class="material-symbols-rounded">record_voice_over</span>';
        };

        utterance.onerror = (e) => {
            console.error('Speech synthesis error:', e);
            isReading = false;
            readBtn.classList.remove('active');
            readBtn.innerHTML = '<span class="material-symbols-rounded">record_voice_over</span>';
        };

        window.speechSynthesis.speak(utterance);
        isReading = true;
        readBtn.classList.add('active');
        readBtn.innerHTML = '<span class="material-symbols-rounded">stop_circle</span>';
    });
}

// ==========================================
// ==========================================
// NOTEBOOKLM NOTES MIRROR — Full System
// ==========================================
const NLM_NOTES_KEY = 'notebooklm_mirror_notes';
const NLM_GIST_ID = '3b43030a808541a28d6b125847567f66';
const NLM_POOL_FILENAME = 'notebooklm_notes.json';
const NOTES_TOMBSTONE_KEY = 'notes_deletion_tombstone';

/**
 * Tombstone system — tracks deleted note text signatures to prevent re-import.
 * When a note is deleted from either store, its text is hashed and stored here.
 */
function getNoteSignature(text) {
    // Simple hash of first 100 chars + length for fast dedup
    const t = (text || '').trim();
    return t.substring(0, 100) + '::' + t.length;
}

function getTombstones() {
    try { return JSON.parse(localStorage.getItem(NOTES_TOMBSTONE_KEY) || '[]'); }
    catch { return []; }
}

function addToTombstone(text) {
    if (!text || !text.trim()) return;
    const tombstones = getTombstones();
    const sig = getNoteSignature(text);
    if (!tombstones.includes(sig)) {
        tombstones.push(sig);
        // Keep max 5000 tombstones
        if (tombstones.length > 5000) tombstones.splice(0, tombstones.length - 5000);
        localStorage.setItem(NOTES_TOMBSTONE_KEY, JSON.stringify(tombstones));
    }
}

function isInTombstone(text) {
    const sig = getNoteSignature(text);
    return getTombstones().includes(sig);
}

/**
 * Delete a note from BOTH stores and add to tombstone.
 * Call this instead of deleting from a single store.
 */
function deleteNoteEverywhere(noteText) {
    if (!noteText) return;
    addToTombstone(noteText);

    // Remove from NLM notes
    const nlmNotes = loadNLMNotes().filter(n => n.text !== noteText);
    saveNLMNotes(nlmNotes);

    // Remove from Sticky Notes
    const stickyNotes = JSON.parse(localStorage.getItem(STICKY_NOTES_KEY) || '[]');
    const updatedSticky = stickyNotes.filter(n => n.text !== noteText);
    localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(updatedSticky));
    if (typeof updateStickyNotesBadge === 'function') updateStickyNotesBadge();
}

function loadNLMNotes() {
    try {
        return JSON.parse(localStorage.getItem(NLM_NOTES_KEY) || '[]');
    } catch { return []; }
}

function saveNLMNotes(notes) {
    localStorage.setItem(NLM_NOTES_KEY, JSON.stringify(notes));
    updateNLMBadge(notes.length);
}

function updateNLMBadge(count) {
    const badge = document.getElementById('nlm-count-badge');
    if (!badge) return;
    if (count > 0) {
        badge.textContent = count > 99 ? '99+' : count;
        badge.style.display = '';
    } else {
        badge.style.display = 'none';
    }
}

/**
 * Import bulk text into individual notes
 * Splits by '---' delimiters or double-newlines
 */
function importBulkNotes(text) {
    if (!text || !text.trim()) return 0;
    const notes = loadNLMNotes();
    let chunks;
    // Split by --- delimiter first
    if (text.includes('---')) {
        chunks = text.split(/\n?---+\n?/).map(c => c.trim()).filter(c => c.length > 5);
    } else {
        // Split by double-newline
        chunks = text.split(/\n\s*\n/).map(c => c.trim()).filter(c => c.length > 5);
    }
    if (chunks.length === 0) {
        // Treat entire text as one note
        chunks = [text.trim()];
    }
    let added = 0;
    chunks.forEach(chunk => {
        if (isInTombstone(chunk)) return; // Skip deleted notes
        const exists = notes.find(n => n.text === chunk);
        if (!exists) {
            notes.unshift({
                id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 5),
                text: chunk,
                source: 'NotebookLM Import',
                createdAt: new Date().toISOString()
            });
            added++;
        }
    });
    if (added > 0) saveNLMNotes(notes);
    return added;
}

/**
 * Render the NLM notes list in the side panel
 */
function renderNLMPanel(filterText) {
    const listEl = document.getElementById('nlm-notes-list');
    if (!listEl) return;
    const notes = loadNLMNotes();
    updateNLMBadge(notes.length);

    if (notes.length === 0) {
        listEl.innerHTML = `
            <div class="nlm-empty-state" id="nlm-empty-state">
                <span class="material-symbols-rounded">note_stack</span>
                <p>No notes imported yet</p>
                <small>Paste notes from NotebookLM or sync from the pool</small>
            </div>
        `;
        return;
    }

    const q = (filterText || '').toLowerCase().trim();
    const filtered = q
        ? notes.filter(n => n.text.toLowerCase().includes(q) || (n.source || '').toLowerCase().includes(q))
        : notes;

    if (filtered.length === 0) {
        listEl.innerHTML = `
            <div class="nlm-empty-state">
                <span class="material-symbols-rounded">search_off</span>
                <p>No matching notes</p>
                <small>Try a different search term</small>
            </div>
        `;
        return;
    }

    listEl.innerHTML = filtered.map(note => {
        const date = new Date(note.createdAt);
        const timeStr = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }) + ' ' +
            date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        const matchHtml = note._matchScore
            ? `<span class="nlm-match-score"><span class="material-symbols-rounded" style="font-size:0.7rem;">trending_up</span>${note._matchScore}%</span>`
            : '';
        const matchClass = note._matchScore ? ' matched' : '';
        const noteTextDisplay = note._highlightedText || escapeHtml(note.text);
        return `
            <div class="nlm-note-card${matchClass}" data-note-id="${note.id}">
                <div class="nlm-note-meta">
                    <span class="nlm-note-date">${timeStr} ${matchHtml}</span>
                    <div class="nlm-note-actions">
                        <button class="nlm-note-action nlm-use-btn" data-note-id="${note.id}" title="Use as topic input">
                            <span class="material-symbols-rounded">input</span>
                        </button>
                        <button class="nlm-note-action nlm-copy-btn" data-note-id="${note.id}" title="Copy">
                            <span class="material-symbols-rounded">content_copy</span>
                        </button>
                        <button class="nlm-note-action delete nlm-delete-btn" data-note-id="${note.id}" title="Delete">
                            <span class="material-symbols-rounded">close</span>
                        </button>
                    </div>
                </div>
                <div class="nlm-note-text">${noteTextDisplay}</div>
                ${note.source ? `<div class="nlm-note-source"><span class="material-symbols-rounded">description</span>${escapeHtml((note.source || '').substring(0, 60))}</div>` : ''}
            </div>
        `;
    }).join('');

    // Attach event listeners
    listEl.querySelectorAll('.nlm-delete-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = btn.dataset.noteId;
            const allNotes = loadNLMNotes();
            const deletedNote = allNotes.find(n => n.id === id);
            if (deletedNote) deleteNoteEverywhere(deletedNote.text);
            const card = btn.closest('.nlm-note-card');
            if (card) {
                card.style.transition = 'opacity 0.3s, transform 0.3s';
                card.style.opacity = '0';
                card.style.transform = 'scale(0.9)';
                setTimeout(() => { card.remove(); updateNLMBadge(loadNLMNotes().length); }, 300);
            }
        });
    });

    listEl.querySelectorAll('.nlm-copy-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const id = btn.dataset.noteId;
            const note = loadNLMNotes().find(n => n.id === id);
            if (note) {
                try {
                    await navigator.clipboard.writeText(note.text);
                    btn.innerHTML = '<span class="material-symbols-rounded">check</span>';
                    setTimeout(() => btn.innerHTML = '<span class="material-symbols-rounded">content_copy</span>', 1500);
                } catch { /* ignore */ }
            }
        });
    });

    listEl.querySelectorAll('.nlm-use-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = btn.dataset.noteId;
            const note = loadNLMNotes().find(n => n.id === id);
            if (note) {
                const topicArea = document.getElementById('topic-input');
                if (topicArea) {
                    topicArea.value = note.text;
                    topicArea.scrollIntoView({ behavior: 'smooth' });
                    topicArea.focus();
                }
            }
        });
    });
}

/**
 * Sync NLM notes from Gist pool
 */
async function syncNLMFromGist() {
    const syncBtn = document.getElementById('nlm-sync-gist-btn');
    if (syncBtn) syncBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span>';

    try {
        const resp = await fetch(`https://api.github.com/gists/${NLM_GIST_ID}`);
        if (!resp.ok) throw new Error('Failed to reach pool');
        const gist = await resp.json();
        const file = gist.files[NLM_POOL_FILENAME];

        let poolData = [];
        if (file) {
            const rawResp = await fetch(file.raw_url);
            poolData = JSON.parse(await rawResp.text());
        }

        // Also try sticky notes pool as fallback
        const stickyFile = gist.files['pool_sticky_notes.json'];
        if (stickyFile) {
            try {
                const stickyResp = await fetch(stickyFile.raw_url);
                const stickyData = JSON.parse(await stickyResp.text());
                poolData = poolData.concat(stickyData);
            } catch { /* ignore */ }
        }

        if (poolData.length === 0) {
            alert('No notes found in pool.');
            if (syncBtn) syncBtn.innerHTML = '<span class="material-symbols-rounded">cloud_download</span>';
            return;
        }

        const notes = loadNLMNotes();
        let added = 0;
        poolData.forEach(pn => {
            if (isInTombstone(pn.text)) return; // Skip deleted notes
            const exists = notes.find(nn => nn.text === pn.text);
            if (!exists) {
                notes.unshift({
                    id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 5),
                    text: pn.text,
                    source: pn.source || 'Pool Sync',
                    createdAt: pn.createdAt || new Date().toISOString()
                });
                added++;
            }
        });

        if (added > 0) {
            saveNLMNotes(notes);
            renderNLMPanel();
            alert(`Synced ${added} new notes from pool!`);
        } else {
            alert('All pool notes already imported.');
        }
    } catch (err) {
        console.error('[NLM Sync]', err);
        alert('Sync failed: ' + err.message);
    }

    if (syncBtn) syncBtn.innerHTML = '<span class="material-symbols-rounded">cloud_download</span>';
}

/**
 * Find matching NLM notes for the current infographic topic
 * Uses keyword matching + Gemini AI ranking if available
 */
async function findMatchingNotes(infographicTitle, sections) {
    const notes = loadNLMNotes();
    if (notes.length === 0) {
        alert('No NotebookLM notes imported yet. Open the NotebookLM panel and import notes first.');
        return;
    }

    // Extract keywords from infographic
    const titleWords = (infographicTitle || '').toLowerCase().split(/\W+/).filter(w => w.length > 3);
    const sectionTitles = (sections || []).map(s => (s.title || '').toLowerCase()).join(' ');
    const sectionWords = sectionTitles.split(/\W+/).filter(w => w.length > 3);
    const allKeywords = [...new Set([...titleWords, ...sectionWords])];

    // Score each note by keyword overlap
    const scored = notes.map(note => {
        const noteText = note.text.toLowerCase();
        let score = 0;
        const matchedKeywords = [];
        allKeywords.forEach(kw => {
            if (noteText.includes(kw)) {
                score += 10;
                matchedKeywords.push(kw);
            }
        });
        // Bonus for title match
        if (noteText.includes(infographicTitle.toLowerCase().substring(0, 20))) {
            score += 30;
        }
        return { ...note, _matchScore: Math.min(100, score), _matchedKeywords: matchedKeywords };
    });

    // Sort by score descending
    scored.sort((a, b) => b._matchScore - a._matchScore);

    // Take top results with score > 0
    let results = scored.filter(n => n._matchScore > 0).slice(0, 10);

    // If Gemini API is available, refine ranking
    const apiKey = document.getElementById('api-key')?.value?.trim();
    if (apiKey && results.length > 1) {
        try {
            const notesSummary = results.slice(0, 8).map((n, i) =>
                `Note ${i + 1}: "${n.text.substring(0, 200)}..."`
            ).join('\n');

            const prompt = `Given an ophthalmology infographic titled "${infographicTitle}", rank these notes by relevance (most relevant first). Return ONLY a JSON array of note indices (1-based), e.g. [3,1,5,2,4]. Notes:\n${notesSummary}`;

            const responseText = await callGeminiForStudioTool(prompt) || '';
            const match = responseText.match(/\[[\d,\s]+\]/);
            if (match) {
                const ranking = JSON.parse(match[0]);
                const reordered = [];
                ranking.forEach(idx => {
                    const note = results[idx - 1];
                    if (note) {
                        note._matchScore = Math.min(100, note._matchScore + 20); // Boost AI-confirmed matches
                        reordered.push(note);
                    }
                });
                // Add any unranked notes at the end
                results.forEach(n => {
                    if (!reordered.find(r => r.id === n.id)) reordered.push(n);
                });
                results = reordered;
            }
        } catch (err) {
            console.warn('[NLM Match] Gemini ranking failed, using keyword-only:', err.message);
        }
    }

    // If no keyword matches, show top 5 with minimal score
    if (results.length === 0) {
        results = scored.slice(0, 5).map(n => ({ ...n, _matchScore: 5 }));
    }

    // Highlight matched keywords in text
    results.forEach(note => {
        let html = escapeHtml(note.text);
        (note._matchedKeywords || []).forEach(kw => {
            const regex = new RegExp(`(${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
            html = html.replace(regex, '<span class="nlm-highlight">$1</span>');
        });
        note._highlightedText = html;
    });

    // Open the NLM panel and display results
    const appContainer = document.querySelector('.app-container');
    if (appContainer) appContainer.classList.add('notebooklm-open');

    // Render matched notes in the panel
    const listEl = document.getElementById('nlm-notes-list');
    if (listEl) {
        // Temporarily replace the notes list with match results
        const originalNotes = loadNLMNotes();
        // Clear match scores from saved notes
        originalNotes.forEach(n => { delete n._matchScore; delete n._highlightedText; delete n._matchedKeywords; });

        // Render with match scores
        const matchHeader = document.createElement('div');
        matchHeader.style.cssText = 'padding: 0.5rem 0.25rem; font-size: 0.8rem; font-weight: 600; color: #4f46e5; display: flex; align-items: center; gap: 6px; border-bottom: 1px solid #e0e7ff; margin-bottom: 0.5rem;';
        matchHeader.innerHTML = `<span class="material-symbols-rounded" style="font-size:1.1rem;">auto_awesome</span> ${results.length} notes matched for "${escapeHtml(infographicTitle.substring(0, 40))}"
            <button id="nlm-clear-match" style="margin-left:auto; background:none; border:none; cursor:pointer; color:#94a3b8; font-size:0.75rem; display:flex; align-items:center; gap:2px;">
                <span class="material-symbols-rounded" style="font-size:0.9rem;">close</span> Show all
            </button>`;

        listEl.innerHTML = '';
        listEl.appendChild(matchHeader);

        // Re-render with match data
        results.forEach(note => {
            const date = new Date(note.createdAt);
            const timeStr = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }) + ' ' +
                date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
            const scoreColor = note._matchScore >= 50 ? '#22c55e' : note._matchScore >= 20 ? '#f59e0b' : '#94a3b8';
            const card = document.createElement('div');
            card.className = 'nlm-note-card' + (note._matchScore >= 20 ? ' matched' : '');
            card.dataset.noteId = note.id;
            card.innerHTML = `
                <div class="nlm-note-meta">
                    <span class="nlm-note-date">${timeStr}
                        <span class="nlm-match-score" style="background:${scoreColor};">
                            <span class="material-symbols-rounded" style="font-size:0.7rem;">trending_up</span>${note._matchScore}%
                        </span>
                    </span>
                    <div class="nlm-note-actions">
                        <button class="nlm-note-action nlm-use-btn" data-note-id="${note.id}" title="Use as topic input">
                            <span class="material-symbols-rounded">input</span>
                        </button>
                        <button class="nlm-note-action nlm-copy-btn" data-note-id="${note.id}" title="Copy">
                            <span class="material-symbols-rounded">content_copy</span>
                        </button>
                    </div>
                </div>
                <div class="nlm-note-text">${note._highlightedText || escapeHtml(note.text)}</div>
                ${note.source ? `<div class="nlm-note-source"><span class="material-symbols-rounded">description</span>${escapeHtml((note.source || '').substring(0, 60))}</div>` : ''}
            `;
            listEl.appendChild(card);
        });

        // Clear match button
        const clearMatchBtn = listEl.querySelector('#nlm-clear-match');
        if (clearMatchBtn) {
            clearMatchBtn.addEventListener('click', () => renderNLMPanel());
        }

        // Re-attach event listeners for match results
        listEl.querySelectorAll('.nlm-copy-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const note = results.find(n => n.id === btn.dataset.noteId);
                if (note) {
                    try {
                        await navigator.clipboard.writeText(note.text);
                        btn.innerHTML = '<span class="material-symbols-rounded">check</span>';
                        setTimeout(() => btn.innerHTML = '<span class="material-symbols-rounded">content_copy</span>', 1500);
                    } catch { /* ignore */ }
                }
            });
        });
        listEl.querySelectorAll('.nlm-use-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const note = results.find(n => n.id === btn.dataset.noteId);
                if (note) {
                    const topicArea = document.getElementById('topic-input');
                    if (topicArea) {
                        topicArea.value = note.text;
                        topicArea.scrollIntoView({ behavior: 'smooth' });
                        topicArea.focus();
                    }
                }
            });
        });
    }
}

// ── NLM Panel Initialization & Toggle ──
(function initNLMPanel() {
    const notebooklmToggleBtn = document.getElementById('notebooklm-toggle-btn');
    const closeNotebooklmBtn = document.getElementById('close-notebooklm-btn');
    const appContainerVal = document.querySelector('.app-container');

    // Toggle panel
    if (notebooklmToggleBtn && appContainerVal) {
        notebooklmToggleBtn.addEventListener('click', () => {
            const isOpening = !appContainerVal.classList.contains('notebooklm-open');
            appContainerVal.classList.toggle('notebooklm-open');
            if (isOpening) renderNLMPanel();
        });
    }

    // Close panel
    if (closeNotebooklmBtn && appContainerVal) {
        closeNotebooklmBtn.addEventListener('click', () => {
            appContainerVal.classList.remove('notebooklm-open');
        });
    }

    // Import toggle (collapsible)
    const importToggle = document.getElementById('nlm-import-toggle');
    const importBody = document.getElementById('nlm-import-body');
    if (importToggle && importBody) {
        importToggle.addEventListener('click', () => {
            const isExpanded = importBody.style.display !== 'none';
            importBody.style.display = isExpanded ? 'none' : 'block';
            importToggle.classList.toggle('expanded', !isExpanded);
        });
    }

    // Add pasted notes
    const addPastedBtn = document.getElementById('nlm-add-pasted-btn');
    const pasteArea = document.getElementById('nlm-paste-area');
    if (addPastedBtn && pasteArea) {
        addPastedBtn.addEventListener('click', () => {
            let text = pasteArea.value.trim();
            text = text.replace(/<[^>]*>?/gm, ''); // Strip rich HTML formatting
            if (!text) return;
            const added = importBulkNotes(text);
            pasteArea.value = '';
            if (added > 0) {
                renderNLMPanel();
                // Quick feedback
                addPastedBtn.innerHTML = '<span class="material-symbols-rounded">check</span> Added ' + added + '!';
                setTimeout(() => addPastedBtn.innerHTML = '<span class="material-symbols-rounded">add</span> Add Notes', 2000);
            } else {
                alert('All notes already imported (no duplicates found).');
            }
        });
    }

    // Clear all
    const clearAllBtn = document.getElementById('nlm-clear-all-btn');
    if (clearAllBtn) {
        clearAllBtn.addEventListener('click', () => {
            const notes = loadNLMNotes();
            if (notes.length === 0) return;
            if (!confirm(`Delete all ${notes.length} NotebookLM notes? This will also remove them from Sticky Notes.`)) return;
            // Tombstone all so they don't re-appear
            notes.forEach(n => deleteNoteEverywhere(n.text));
            renderNLMPanel();
        });
    }

    // Sync from Gist
    const syncBtn = document.getElementById('nlm-sync-gist-btn');
    if (syncBtn) {
        syncBtn.addEventListener('click', () => syncNLMFromGist());
    }

    // Sync with Sticky Notes
    const syncStickyBtn = document.getElementById('nlm-sync-sticky-btn');
    if (syncStickyBtn) {
        syncStickyBtn.addEventListener('click', () => {
            syncStickyBtn.innerHTML = '<span class="material-symbols-rounded rotating">sync</span>';
            setTimeout(() => {
                const result = syncNLMWithStickyNotes();
                renderNLMPanel();
                const msg = result.addedToNLM + result.addedToSticky > 0
                    ? `Synced! +${result.addedToNLM} to NotebookLM, +${result.addedToSticky} to Sticky Notes (NLM: ${result.totalNLM}, Sticky: ${result.totalSticky})`
                    : `Already in sync! (NLM: ${result.totalNLM}, Sticky: ${result.totalSticky})`;
                alert(msg);
                syncStickyBtn.innerHTML = '<span class="material-symbols-rounded">sync</span>';
            }, 300);
        });
    }

    // Search
    const searchInput = document.getElementById('nlm-search-input');
    if (searchInput) {
        let searchTimer;
        searchInput.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => renderNLMPanel(searchInput.value), 250);
        });
    }

    // Initialize badge
    updateNLMBadge(loadNLMNotes().length);
})();

/**
 * Bidirectional sync between NotebookLM Notes and Sticky Notes
 * Merges all unique notes (by text) into both stores
 */
function syncNLMWithStickyNotes() {
    const nlmNotes = loadNLMNotes();
    const stickyNotes = JSON.parse(localStorage.getItem(STICKY_NOTES_KEY) || '[]');

    let addedToNLM = 0;
    let addedToSticky = 0;

    // Copy sticky notes → NLM (that don't exist in NLM)
    stickyNotes.forEach(sn => {
        if (isInTombstone(sn.text)) return; // Skip deleted notes
        const exists = nlmNotes.find(nn => nn.text === sn.text);
        if (!exists) {
            nlmNotes.push({
                id: Date.now().toString() + '_s' + Math.random().toString(36).substr(2, 5),
                text: sn.text,
                source: sn.source || 'Sticky Notes',
                createdAt: sn.createdAt || new Date().toISOString()
            });
            addedToNLM++;
        }
    });

    // Copy NLM notes → Sticky (that don't exist in sticky)
    nlmNotes.forEach(nn => {
        if (isInTombstone(nn.text)) return; // Skip deleted notes
        const exists = stickyNotes.find(sn => sn.text === nn.text);
        if (!exists) {
            stickyNotes.push({
                id: Date.now() + Math.floor(Math.random() * 10000),
                text: nn.text,
                source: nn.source || 'NotebookLM',
                createdAt: nn.createdAt || new Date().toISOString()
            });
            addedToSticky++;
        }
    });

    // Save both
    saveNLMNotes(nlmNotes);
    localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(stickyNotes));
    if (typeof updateStickyNotesBadge === 'function') updateStickyNotesBadge();

    return { addedToNLM, addedToSticky, totalNLM: nlmNotes.length, totalSticky: stickyNotes.length };
}

/* ==========================================================================
   UX & Accessibility enhancements
   - Esc closes the top-most open modal
   - Cmd/Ctrl+Enter in the topic box starts generation
   - Icon-only buttons/links get an accessible name from their tooltip
   ========================================================================== */
(function initUxEnhancements() {
    function labelIconControls(root) {
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll('button[title], a[title], [role="button"][title]').forEach((el) => {
            if (!el.hasAttribute('aria-label')) {
                el.setAttribute('aria-label', el.getAttribute('title'));
            }
        });
        root.querySelectorAll('.material-symbols-rounded').forEach((icon) => {
            // Icon ligature text ("download", "close") should not be read aloud.
            if (!icon.hasAttribute('aria-hidden')) icon.setAttribute('aria-hidden', 'true');
        });
    }

    function topOpenModal() {
        const open = [...document.querySelectorAll('.modal-overlay.active')];
        if (!open.length) return null;
        return open.reduce((top, el) => {
            const z = parseInt(getComputedStyle(el).zIndex, 10) || 0;
            const topZ = parseInt(getComputedStyle(top).zIndex, 10) || 0;
            return z >= topZ ? el : top;
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
            if (document.getElementById('presentation-mode')) return; // presentation mode handles its own Esc
            const modal = topOpenModal();
            if (modal) {
                // Only genuine close controls — never a generic toolbar button inside the modal.
                const closeBtn = modal.querySelector('[id^="close-"], .close-btn, .modal-close, [aria-label="Close"], [title="Close"]')
                    || [...modal.querySelectorAll('.modal-header button')].find(b => b.textContent.trim() === 'close');
                if (closeBtn) closeBtn.click();
                else modal.classList.remove('active');
                e.preventDefault();
            }
        }

        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && document.activeElement === topicInput) {
            e.preventDefault();
            if (!generateBtn.disabled) generateBtn.click();
        }
    });

    if (topicInput && !topicInput.getAttribute('title')) {
        topicInput.setAttribute('title', 'Tip: press Ctrl/⌘ + Enter to generate');
    }

    labelIconControls(document);
    // Debounced: large re-renders (library list, posters) trigger a single pass per frame.
    let pending = false;
    const observer = new MutationObserver(() => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => {
            pending = false;
            labelIconControls(document);
        });
    });
    observer.observe(document.body, { childList: true, subtree: true });
})();
