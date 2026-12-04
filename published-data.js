// The website reads from its deployment. Bundled apps can refresh the two
// public feeds and retain the last dated edition when the device is offline.
const OphthalmicPublications = (() => {
    const current = new Map();
    const publishedSite = 'https://genododi.github.io/ophthalmology/';
    function isBundled() {
        return Boolean(window.OphthalmicPortable || window.Capacitor?.isNativePlatform?.());
    }
    function dated(path, data) {
        if (path === 'daily/latest.json') return /^daily_\d{8}$/.test(data?.id) && data.data?.sections?.length ? data.id : '';
        return data?.generatedAt || data?.updatedAt || '';
    }
    async function read(path) {
        if (!['daily/latest.json','feeds/ophthalmic-pulse.json'].includes(path)) throw Error('Unknown publication');
        const bundled = isBundled();
        const key = 'ophthalmic-publication:' + path;
        if (bundled) {
            try {
                const remote = await fetch(publishedSite + path, {cache:'no-cache',signal:AbortSignal.timeout(3500)});
                if (remote.ok) {
                    const item = await remote.json();
                    if (dated(path, item)) {
                        try { localStorage.setItem(key, JSON.stringify(item)); } catch { /* quota */ }
                        return item;
                    }
                }
            } catch { /* fall back to the installed copy */ }
        }
        let saved;
        if (bundled) {
            try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* optional cache */ }
        }
        let local = window.OphthalmicPortable?.[path];
        if (!local) {
            try {
                const response = await fetch(path, {cache:'no-cache'});
                if (response.ok) local = await response.json();
            } catch { /* try saved edition */ }
        }
        if (saved && dated(path, saved) > dated(path, local)) return saved;
        if (!local) throw Error('Publication unavailable');
        return local;
    }
    function load(path) {
        if (!current.has(path)) current.set(path, read(path).finally(() => current.delete(path)));
        return current.get(path);
    }
    return {load};
})();
