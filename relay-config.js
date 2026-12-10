// Free Gemini generation for visitors without their own key.
// `url` is the deployed relay Worker (workers/gemini-relay). Leave it empty to
// hide free generation. `origins` must match the Worker's ALLOWED_ORIGINS.
window.OphthalmicGeminiRelay = {
    url: '',
    origins: ['https://genododi.github.io', 'http://localhost:4173']
};
