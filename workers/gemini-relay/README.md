# Free Gemini relay

Lets visitors of the Ophthalmology Reading Room generate infographics with
Gemini Flash without a key of their own. Your Google key stays inside this
Cloudflare Worker; the website never sees it.

## What it allows

| Setting (in `wrangler.jsonc`) | Default | Meaning |
|---|---|---|
| `DAILY_LIMIT_PER_VISITOR` | 10 | Generations per visitor per UTC day |
| `DAILY_LIMIT_TOTAL` | 200 | Generations for the whole site per UTC day |
| `BURST_LIMIT_PER_MINUTE` | 3 | Generations per visitor per minute |
| `MAX_OUTPUT_TOKENS` | 65535 | Longest answer Gemini may give |
| `MAX_BODY_BYTES` | 300000 | Largest topic plus uploaded text |
| `ALLOWED_ORIGINS` | the site and local preview | Pages allowed to use the relay |

- Only Gemini Flash and Flash-Lite models, and only text generation. Google
  Search grounding and other tools are refused.
- A use is given back when Google itself is busy or out of quota.
- Visitors are counted by a hash of their IP address and the date. Neither
  addresses nor prompts are stored or logged. People on one shared network
  (a hospital, a mobile carrier) share one allowance.
- Set `DAILY_LIMIT_TOTAL` at or below your Google project's free daily
  request limit for the Flash model (see Google AI Studio → Usage), so
  visitors see the relay's clear message rather than Google's.

## Set it up (about 10 minutes, free)

You need Node.js 22 or newer (`/opt/homebrew/bin/node` on this Mac is 23).

1. Create a Gemini key for a Google project **without billing**, so it can
   never cost money: <https://aistudio.google.com/apikey>.
2. In this folder, install and sign in to Cloudflare (a free account):

   ```bash
   cd workers/gemini-relay
   npm install
   npx wrangler login
   ```

3. Store the key as a secret (you paste it when asked; it is not saved in
   any file):

   ```bash
   npx wrangler secret put GEMINI_API_KEY
   ```

4. Deploy:

   ```bash
   npx wrangler deploy
   ```

   Wrangler prints the address, for example
   `https://ophthalmic-gemini-relay.<your-name>.workers.dev`.

5. Put that address in `relay-config.js` at the top of the repository
   (`url: 'https://…workers.dev'`), then publish the site. Visitors without
   a key now see “Free: no key needed” under Generation settings → Gemini.

## Change limits or turn it off

- Edit the numbers in `wrangler.jsonc` and run `npx wrangler deploy`.
- To pause free generation, set `url: ''` in `relay-config.js` and publish,
  or run `npx wrangler secret delete GEMINI_API_KEY`.
- Usage: Cloudflare dashboard → Workers → ophthalmic-gemini-relay → Logs
  (each request logs only its outcome, model and status).

## Develop locally

```bash
printf 'GEMINI_API_KEY=your-test-key\n' > .dev.vars   # never committed
npx wrangler dev --port 8787
npm test
```

Point the local preview at it by setting `url: 'http://127.0.0.1:8787'`
in `www/relay-config.js` (the built copy, not the committed one).

## Privacy note

On Google's free tier, prompts may be used to improve Google's products.
The site tells visitors not to include patient names or other identifying
details when using free generation.
