# VEAIX

A Chinese-first private AI workspace at https://llm.veaix.com, built with Cloudflare Workers AI and D1.

## Features

- Streaming chat includes GLM 4.7 Flash, Gemma 4 and Qwen 3.8 27B. Conversations using retired Workers AI routes display the original answer author and identify the model for the next turn.
- Signed-in paid models include DeepSeek V4.1 Flash and GLM 5.3. The server validates the session and model allowlist before invoking paid services.
- Live model discovery from OpenRouter, plus account-authorized official catalogs for OpenAI, Anthropic, Google Gemini, DeepSeek, xAI, Mistral, Groq and Qwen (Singapore). The picker shows searchable model families, connection channels, context lengths, token prices where supplied, access state and refresh time. Catalog entries do not imply available credits or inference permission. Catalogs are cached for five minutes; failed refreshes are marked explicitly. OpenAI/Gemini vision support uses conservative family rules when their directory lacks capability metadata.
- Signed-in BYOK connections persist across logins. Keys are verified with the provider, encrypted using AES-256-GCM with fresh IVs and account/provider-bound associated data, and saved in D1. The UI receives only a masked suffix. Users can verify, replace or delete connections; failed replacement preserves the prior key. Keys never enter browser storage, chat records or exports.
- Native provider streaming for OpenAI Responses, Anthropic Messages, Gemini and OpenAI-compatible APIs, with cancellation, bounded responses and sanitized errors. All BYOK requests require a server-validated login, even for models with zero advertised token prices. Only fixed official provider URLs are accepted.
- Time-sensitive questions trigger retrieval on the first turn when signed-in web search is enabled. Market prices and exchange rates use Yahoo Finance, QQQ net asset value uses Invesco, and forecasts use Singapore NEA or Open-Meteo with the requested local date. Other adapters cover package versions, GitHub releases, DOI metadata and global earthquakes. Missing or incomplete data can trigger a focused web search. Follow-ups retain the previous subject, and forecasts ask for a missing city. Repeated evidence uses short account- and region-policy-scoped caches.
- Word exports contain editable Office equations and proportional tables with repeated headers. PDF exports containing equations or charts use the existing Cloudflare Browser Rendering binding with packaged fonts. Plain PDFs are generated in the browser. PowerPoint supports native editable charts, tables, ordered workflows and per-slide speaker notes.
- An accessible custom model picker with keyboard navigation, grouped access levels, vision labels and payment labels. Original vector logo, matching favicon, and shared action geometry for links and buttons.
- Signed-in model choices sync across browsers. Selecting a model or sending a chat promotes it to the top of the five recent models. Fresh chats use the account preference. Reading history or generating an image leaves it intact. Existing accounts start with their most recent saved text chat. Unavailable models fall back to an available free site model with a notice.
- FLUX.1 Schnell image generation; Gemma 4 / Qwen 3.8 image understanding.
- Image, text, Markdown, CSV, code and PDF attachments. Files are limited to 10 MB; extracted text is limited to 24,000 characters / 40 PDF pages. Scanned PDFs require page images. Images are resized in the browser.
- One permitted account: `ionize@163.com`. Passwords are salted PBKDF2 hashes stored as Worker secrets. Sessions use random tokens, hashed in D1, with Secure/HttpOnly/SameSite cookies and a 7-day expiry. Login attempts are limited.
- Signed-in conversations are stored in D1; guests use memory only, with no localStorage/sessionStorage chat history. Only theme preference is saved locally.
- Markdown, sanitized HTML, math rendering, stop/retry, copy, export and light/dark modes.
- Original mainland-China system policy and exact keyword patterns retained. Region comes only from Cloudflare request.cf.country; user-controlled overrides were removed. Checks cover full text, attached documents, image prompts and images. CN requests additionally use Workers AI semantic screening; failures deny generation, and CN answers are checked before being returned. This region buffers answers for screening rather than streaming unchecked text.

## Background research

Deep research returns a conversation-linked job as soon as the server saves the request. The status Oracle host runs `veaix-research.service` under systemd. It claims and renews short leases over outbound HTTPS and drives two research steps concurrently. Search and model calls use the site's existing Worker bindings. D1 keeps the plan, sources, search budget, partial report and elapsed time across process restarts. Cloudflare Workflows takes over after a lost lease. Settings defaults to 60 minutes per job and applies the account's new limit when a paused job resumes.

The Oracle installation uses the two files under `deploy/oracle/`, Python 3 with the distribution's `cryptography` package, and an Ed25519 key at `/etc/veaix-research/status-signing.pem` owned by root with mode 0600. systemd passes this identity through `LoadCredential`. Register the raw 32-byte public key in base64 as `RESEARCH_STATUS_PUBLIC_KEY` in Wrangler. Verify operation with `systemctl status veaix-research` and `journalctl -u veaix-research`. The service logs job IDs, generations and step numbers.

## Development

Use Node 22.18 or later on the 22.x line, or Node 24.11 or later. This repository uses Wrangler and its pinned lockfile.

```sh
npm ci
npm run cf-typegen
npm test
npm run check
npm run dev
```

`npm run build` bundles the UI and copies pinned local PDF/math assets; no third-party scripts are loaded at runtime. Wrangler runs this build automatically. Generated assets are excluded from Git.

Initialize an empty database only once:

```sh
npx wrangler d1 execute veaix-chat --remote --file schema.sql
```

The production D1 ID is configured in `wrangler.jsonc`. Set `AUTH_SALT` and `AUTH_HASH` through Cloudflare secrets before using login. To reset the password, generate a fresh random salt and derive a 32-byte PBKDF2-SHA256 hash using 100,000 iterations. Encode both the salt text and password as UTF-8; store the hash as lowercase hex. Upload only the salt and hash through a protected JSON file with `wrangler versions upload --secrets-file`, then deploy that version. Never commit a plaintext password, credential file, or Cloudflare token. Delete existing sessions to revoke all prior logins when resetting credentials.

## Deployment

Cloudflare Workers Builds is connected to `ionize1080/llm-chat-app-template`, branch `main`, deploy command `npm run deploy`. This runs the regression suite and `deploy.mjs`, which checks secret names and initializes `BYOK_ENCRYPTION_KEY` once using 32 random bytes uploaded together with the code via Wrangler --secrets-file. A mode-0600 temporary file outside the repository is removed after the attempt. This atomic upload also works when the newest Worker version is an unpublished preview. Later deployments preserve its exact value. This script targets the production Worker only and rejects extra arguments. Run the first deployment serially; do not run concurrent first-time bootstraps. Missing authentication secrets or a failed secret operation stop deployment. Existing Worker secrets are retained. Run tests and packaging checks before pushing.

The additive `byok_keys` table is created lazily through the existing D1 binding, with single-flight initialization and retries after failure. It is also declared in `schema.sql`; a separate D1 administration token is not required. Do not delete or rotate `BYOK_ENCRYPTION_KEY` without decrypting and re-encrypting stored keys: changing it alone makes connections unreadable. The app still permits only its configured account; multi-user registration is outside this release.

BYOK generation uses the user's own provider balance and an independent 500-request daily site cap. It never falls back to platform credentials. It does not consume the site's premium gateway counter, but enabled web search continues to use site credits. Advertised input/output prices are USD per million tokens where a currency is known; other billable features and provider-specific costs may apply. An API subscription/key is separate from a ChatGPT, Claude or Gemini consumer subscription.

The image workspace has a direct URL: `https://llm.veaix.com/?mode=image`. Workspace switches update this parameter, so refreshes retain the selected workspace. A zone-level Single Redirect sends all `img.veaix.com` requests (HTTP/HTTPS, any path) to that URL with status 301, discarding old paths and query parameters. Its declaration is in `cloudflare/img-redirect.json`; it is managed separately from Worker deployment. Zone: `d859388f7b21f5bcb65de5fcc2bbc2c5`; ruleset: `cfecfc6a0398462db6e69e1322306787`; rule: `b00de71288564dff94bb8f1fec192dea`. The previous root-domain redirect is preserved. To undo the domain migration, disable this specific rule; the original image Worker and DNS binding remain available.

Baseline rollback version before this upgrade: `e0748e89-179d-4304-a025-a30e2c63b571`. Code rollback does not roll back D1 data. Restore compatible secrets and schema as necessary.

## Storage and limits

Workers AI calls carry conversation affinity. Static instructions precede the conversation and retrieved evidence is appended to the current request. Supported Claude routes request ephemeral prompt caching for continuing conversations. Actual costs depend on the provider and observed cached tokens.

Atomic D1 counters cap paid generation at 100 calls and upstream searches at 200 calls per UTC day. Cache hits do not consume search slots. Each provider controls model-specific output limits and token pricing.

For mainland-China requests, the existing keyword and semantic checks run before search and generation. Search uses a conservative official-source allowlist, then screens retrieved titles, URLs and excerpts before model ingestion. Answers are buffered and screened before either answer text or sources are returned. Login and paid models do not bypass this policy. The narrower source pool can produce no results; the UI states this explicitly.

Login requires a single-use, server-verified Turnstile token for the login action. Guest chat requires a separate guest-chat challenge before first inference. Its signed, HttpOnly browser-session cookie expires on the server after eight hours. The production Worker requires `TURNSTILE_SECRET` and the matching public `TURNSTILE_SITEKEY` for its hostname. Paid routes still require account login.

Prompts support copying and editing with attachments. Editing a signed-in conversation creates a new history record. The canvas displays the exported Word pages, a slide-by-slide PowerPoint preview based on the export layout, PDF pages and navigable worksheets. Office previews support fit-to-width and manual zoom. Long Word sections paginate at their exported A4 dimensions. Local spreadsheet formulas include cached results for preview and recalculate on edit in Excel. Interactive charts and self-contained diagrams can also appear in the answer, with keyboard and touch controls, replay, download and a larger canvas. HTML and SVG run in isolated network-disabled frames. Concurrent history edits are saved separately when revisions conflict.

Guest uploads and generated images remain in the current page only. Logged-in text and upload content are included in saved conversations; generated images are private D1 media. History lists the 100 most recently updated conversations. A saved conversation is limited to 1.9 MB; save failures are visible and the current page stays available for export. Image output over 1.9 MB is temporary and must be downloaded. PDF text extraction is performed locally before extracted text is sent to Workers AI.

## Verification

`npm test` covers permissions, challenge validation, moderation, web search, caching, history conflicts, provider adapters and file generation. For optional production smoke checks, supply a fresh single-use login challenge via `VEAIX_LOGIN_CHALLENGE` and the existing ignored credentials file. These tests perform real inference and can incur charges.

Install the test browser with `npx playwright-core install chromium`, then run `npm run test:browser` for the model picker, account persistence and login flow. The suite runs Chromium against an isolated local Worker and D1 with fixture services.

Design refinement follows [Impeccable](https://github.com/pbakaus/impeccable): a restrained Operate/Read interface, consistent SVG icons, local assets, visible focus and responsive layouts.

`node test/live-search.mjs https://llm.veaix.com` verifies guest access restrictions, every currently enabled built-in premium model and web answers with sources. The optional production check consumes prepaid credits and does not save chat history.
