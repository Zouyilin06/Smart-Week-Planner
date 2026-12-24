# Smart Week Planner

A natural-language weekly schedule planner with a multi-provider 100% free AI backend, deterministic local rules fallback, ICS import/export, optional cloud sync (D1 + Google OAuth 2.0 PKCE), and 17 visual themes (`Original Sage` + Craft Studio `M`–`P` + Showcase `A`–`L`).

---

## 100% Free AI Model Comparison vs. `baidu/ernie-5.5-flash-preview:free`

All 14 entries in `FREE_MODEL_CATALOG` (`ai-providers.mjs`) are verified 100% free-tier (no credit card required). Paid or unknown model IDs are rejected by the server allowlist (`unknown_model` fallback to `local/rules`).

| Model ID & Provider | Speed Tier & Relative Speed vs. ERNIE Baseline | Key Strengths | Verified Free-Tier Limits (No Card Required) | Cloudflare Worker Secret / Binding Name | Official Provider URL |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`workers-ai/@cf/meta/llama-3.1-8b-instruct-fast`** (`workers-ai`) | `ultra-fast` · Faster (edge co-located, ~150–350ms) | Zero-key edge inference on Cloudflare Workers; auto-retries without `response_format` if needed; handles object/string responses | 10,000 Neurons/day free (built-in on Cloudflare Workers) | `AI (Worker binding)` *(optional local Node REST: `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`)* | [Cloudflare Workers AI](https://dash.cloudflare.com/?to=/:account/ai/workers-ai) |
| **`workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast`** (`workers-ai`) | `fast` · Comparable (~400–800ms) | Zero-key 70B FP8 reasoning on Cloudflare edge; strong multi-clause & compound intent accuracy | 10,000 Neurons/day free (built-in on Cloudflare Workers) | `AI (Worker binding)` *(optional local Node REST: `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`)* | [Cloudflare Workers AI](https://dash.cloudflare.com/?to=/:account/ai/workers-ai) |
| **`gemini/gemini-3.5-flash-lite`** (`gemini`) | `ultra-fast` · Faster (~200–450ms) | Google AI Studio `v1beta/interactions` structured JSON schema (`Api-Revision: 2026-05-20`); `#2` in `auto` cascade | 100% free tier in Google AI Studio (no card required) | `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) |
| **`gemini/gemini-3.8-flash`** (`gemini`) | `fast` · Comparable (~350–700ms) | High-accuracy instruction following & polymorphic `response_format` JSON schema output | 100% free tier in Google AI Studio (no card required) | `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) |
| **`gemini/gemini-4-hydrogen`** (`gemini`) | `balanced` · Slightly slower (~700–1,400ms) | Deep reasoning with `thinking_level: "low"` (stays well inside 8s timeout); extracts final JSON from `steps`/`outputs` | 100% free tier in Google AI Studio (no card required) | `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) |
| **`groq/openai/gpt-oss-20b`** (`groq`) | `ultra-fast` · Much faster (LPU, ~100–250ms) | Lowest-latency cloud JSON parsing (`json_object`); `#1` primary model in `auto` cascade | 30 RPM · 1,000 RPD · 200k TPD free (no card required) | `GROQ_API_KEY` | [GroqCloud Console](https://console.groq.com/keys) |
| **`groq/openai/gpt-oss-120b`** (`groq`) | `fast` · Faster (LPU, ~200–450ms) | 120B flagship capacity at LPU speed; handles complex bulk updates & compound chains reliably | 30 RPM · 1,000 RPD · 200k TPD free (no card required) | `GROQ_API_KEY` | [GroqCloud Console](https://console.groq.com/keys) |
| **`groq/qwen/qwen3.8-27b`** (`groq`) | `fast` · Faster (LPU, ~250–500ms) | Strong multilingual/CJK & reasoning support; `<think>...</think>` blocks stripped automatically before JSON parse | 30 RPM · 1,000 RPD · 200k TPD free (no card required) | `GROQ_API_KEY` | [GroqCloud Console](https://console.groq.com/keys) |
| **`openrouter/openrouter/free`** (`openrouter`) | `fast` · Comparable (~400–900ms) | Automatic `$0` free-model router across OpenRouter free endpoints; `#4` in `auto` cascade | 20 RPM · 50–1,000 RPD across `$0 :free` endpoints | `OPENROUTER_API_KEY` | [OpenRouter Keys](https://openrouter.ai/settings/keys) |
| **`openrouter/google/gemma-4-26b-a4b-it:free`** (`openrouter`) | `fast` · Comparable (~400–850ms) | Sparse MoE (`26B-A4B`) efficiency; automatically retries without `response_format` if endpoint rejects it | 20 RPM · 50–1,000 RPD across `$0 :free` endpoints | `OPENROUTER_API_KEY` | [OpenRouter Keys](https://openrouter.ai/settings/keys) |
| **`openrouter/google/gemma-4-31b-it:free`** (`openrouter`) | `balanced` · Slightly slower (~600–1,200ms) | Dense 31B instruction accuracy; retries cleanly without `response_format` on `400` | 20 RPM · 50–1,000 RPD across `$0 :free` endpoints | `OPENROUTER_API_KEY` | [OpenRouter Keys](https://openrouter.ai/settings/keys) |
| **`openrouter/baidu/ernie-5.5-flash-preview:free`** (`openrouter`) | `fast` · **Baseline (1.0×)** (~450–900ms) | Preserved baseline OpenRouter `:free` model with `response_format: { type: "json_object" }` | 20 RPM · 50–1,000 RPD across `$0 :free` endpoints | `OPENROUTER_API_KEY` | [OpenRouter Keys](https://openrouter.ai/settings/keys) |
| **`sambanova/gpt-oss-120b`** (`sambanova`) | `fast` · Faster (RDU, ~200–500ms) | High-throughput 120B RDU inference; `#5` cloud fallback in `auto` cascade | 20 RPM · 20 RPD · 200k TPD free developer tier | `SAMBANOVA_API_KEY` | [SambaNova Cloud](https://cloud.sambanova.ai/apis) |
| **`local/rules`** (`local`) | `instant` · Instant (`0ms`, offline) | Deterministic `parsePlannerCommand` rules; works 100% offline with zero keys; terminal fallback for all errors | Unlimited · `0ms` · 100% offline calendar rules | None (built-in) | Built-in (`parser.mjs`) |

> **Auto Cascade Order (`modelId = "auto"`)**: `groq/openai/gpt-oss-20b` → `gemini/gemini-3.5-flash-lite` → `workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast` → `workers-ai/@cf/meta/llama-3.1-8b-instruct-fast` → `openrouter/openrouter/free` → `sambanova/gpt-oss-120b` → `local/rules`. Primary requests allow up to `18s` (backups `10s`, total request budget `26s`). On `429` rate limit, timeout, invalid JSON, or `5xx`, `auto` cascades to the next configured free provider before degrading gracefully (`200 OK`, never `502`) to `local/rules`.

---

## Step-by-Step Cloudflare Workers Dashboard Secret Setup Checklist

1. **Open the Worker in Cloudflare Dashboard**:
   - Navigate to **Workers & Pages** → select **`smart-week-planner`** → **Settings** → **Variables and Secrets**.
2. **Confirm the Built-In Workers AI & Rate Limit Bindings**:
   - Verify `wrangler.toml` includes `[ai] binding = "AI"`, `run_worker_first = ["/api/*"]`, and `[[ratelimits]]` bindings (`PARSE_RATE_LIMITER`: 20 req/60s, `AUTH_RATE_LIMITER`: 10 req/60s — free on Workers Free plan).
   - Edge security headers (CSP, HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) are served via `_headers` for static assets and `applySecurityHeaders()` in `worker.mjs` for `/api/*`.
   - Under **Bindings** in the dashboard, confirm **`AI`** (Workers AI) is bound so `workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast` and `workers-ai/@cf/meta/llama-3.1-8b-instruct-fast` work with **zero API keys**.
3. **Add Encrypted Provider Secrets (NOT Plaintext Vars)**:
   - Click **+ Add** → select Type: **Secret** (encrypted) for each free provider key you want to enable:
     - `GEMINI_API_KEY` — paste key from [Google AI Studio](https://aistudio.google.com/apikey)
     - `GROQ_API_KEY` — paste key from [GroqCloud Console](https://console.groq.com/keys)
     - `OPENROUTER_API_KEY` — paste key from [OpenRouter Keys](https://openrouter.ai/settings/keys)
     - `SAMBANOVA_API_KEY` — paste key from [SambaNova Cloud](https://cloud.sambanova.ai/apis)
   - Leave `[vars]` in `wrangler.toml` (`DEFAULT_AI_MODEL`, `GOOGLE_CLIENT_ID`, and optional `PUBLIC_ORIGIN` once a custom domain is attached for Google OAuth production publishing alongside `/privacy` and `/terms`) as non-secret values. Never paste API keys into `[vars]`, `index.html`, `app.js`, or client assets.
4. **Deploy / Redeploy**:
   - Run `npx wrangler deploy` (or push to your connected Cloudflare Git branch) so the Worker picks up the updated secrets and `AI` binding.
5. **Verify Live Endpoints & UI Status**:
   - Open `https://<your-worker-url>/api/models` and confirm `200 OK`, `Cache-Control: no-store`, `freeOnly: true` on all 14 models, strictly boolean `configured: true` on the providers you configured, and zero leaked secret values.
   - Open the app in your browser, open **✦ AI Chat**, and verify `#chatModelSelect` groups configured providers under **Ready Free Models** and updates `#chatModelStatusPill` to **`<Provider> · Ready`**.

---

## 14 Edge Cases (`E1`–`E14`) Found & Fixed

| ID | Edge Case | Root Cause & Fix | Test Coverage |
| :- | :--- | :--- | :--- |
| **E1** | Multi-Type & Shared-Qualifier Delete | Propagated trailing nouns (`events`, `classes`, `sessions`, etc.), category aliases (`gym`/`workout`→`exercise`), and leading/trailing weekday qualifiers across coordinated delete clauses in `parser.mjs` (`parseDeleteCommand`, `parseSingleDeleteClause`, `matchEventsForDeleteCommand`). | `tests/parser-intents.test.mjs`, `tests/parser-edge-cases.test.mjs` (6 tests) |
| **E2** | Client-Side Delete Short-Circuit | Removed unconditional local interception of `delete`/`remove`/`cancel` in `app.js` (`sendChatMessage`). Prompts now route to `POST /api/parse` unless `local/rules` is selected or offline, and `deleteCommand` is resolved locally via `buildDeleteReply`. | `tests/ai-providers.test.mjs` + CDP E2E |
| **E3** | Non-Create Intents Bypass LLM | Removed `intent !== 'create' || events.length > 1` early-return in `ai-providers.mjs` (`executeParseRequest`). Configured cloud models now parse all intents (`create`, `update`, `delete`, `autofind`, `query`, `compound`) via the unified `actions[]` schema. | `tests/ai-providers.test.mjs` |
| **E4** | `mergeWithRules` Overwrites Valid LLM Parses | Replaced destructive overwrite with selective `reconcileActionWithRules` across all `actions[]`, preserving non-null LLM fields (e.g. `noon`, `ninety minutes`), recomputing `clarificationNeeded`/`issues` from the merged item, and grounding `update`/`delete`/`autofind`/`query` via `findOpenSlots`. | `tests/ai-providers.test.mjs` |
| **E5** | Compound / Chained Commands | Added `splitCompoundCommands` in `parser.mjs` (`;`, `\n`, `, then`, `and then`, `and <verb>`); collapses multi-create into `create` (`events[]`), emits `compound` with ordered `actions[]` for mixed intents, and executes atomically under one `Ctrl+Z` / Undo snapshot in `app.js`. | `tests/parser-edge-cases.test.mjs` (5 tests), `tests/ai-providers.test.mjs` + CDP E2E |
| **E6** | Bulk Edit / Move / Shift | Added `all`/`every`, plural categories, weekday & time-of-day filters (`morning`, `afternoon`, `evening`), and `scope: "single-occurrence"` (`occurrenceDate`) in `parser.mjs` + `app.js` (`applyUpdatesList`, `renderUpdateCard`) with atomic Undo and detached `Once` generation. | `tests/parser-edge-cases.test.mjs` (4 tests), `tests/ai-providers.test.mjs` |
| **E7** | Recurring Exceptions & Date-Scoped Deletes | Removed blanket rejection of `except`/`excluding`/`today`/`tomorrow`/`YYYY-MM-DD`. Added `excludeDays`, `excludeDates`, and `mode: "single-occurrence"` (`doesEventOccurOnDate`) in `parser.mjs`; `app.js` appends `exdates` for single skips and splits `Daily`/`Weekdays` exclusions into canonical `Weekly` records. | `tests/parser-edge-cases.test.mjs` (5 tests) + CDP E2E |
| **E8** | `Daily` / `Weekdays` 7×7 Duplicate Explosion | Left `calendar-engine.mjs` untouched; updated `app.js` (`materializeDraftEvents`) to emit 1 `Daily` record when all 7 days are active (or 1 `Weekdays` record for Mon–Fri), falling back to canonical `Weekly` records only for subsets/exclusions, and wired `.chat-field-rep` `onchange` to `syncDraftUi(true)`. | CDP E2E (`1` record, `7` grid blocks) |
| **E9** | Midnight-Crossing & Clock Edge Cases | Added `noon`, `midnight`, time-of-day hints, expanded number words, smart `7 to 9` disambiguation, and `overflowMinutes > 0` midnight detection in `parser.mjs`. Clamped `d.start` (`<= 23.75`) and split overnight drafts into Day 1 + Day 2 `(cont.)` on render, conflict check, and commit in `app.js`. | `tests/parser-edge-cases.test.mjs` (2 tests) + CDP E2E |
| **E10** | Unicode & Stopword Title Mangling + Location | Extracted non-clock `at`/`in <Place>` into `location` before cleanup, restricted verb stripping to clause start (`"Café Book Club"` preserved), stopped stripping `"block"`/`"slot"`/`"fit"`, and switched to Unicode property regex (`\p{L}\p{N}`) for CJK/accented titles. | `tests/parser-edge-cases.test.mjs` (1 test) |
| **E11** | Relative Dates & Cross-Week Ghost Visibility | Added `day after tomorrow`, `in N days`, `this/next weekend`, `this/next <weekday>`, `<Month> <D>`, and `MM/DD` with per-day `dates[]` in `parser.mjs`; `app.js` preserves `dates[]` per `Once` occurrence and auto-navigates `state.weekStart` to out-of-week `Once` events. | `tests/parser-edge-cases.test.mjs` (1 test) |
| **E12** | Stale `pendingClarification` Hijack | Added `isSlotFollowUpReply` guard in `app.js` (`sendChatMessage`) so new explicit commands (e.g. `"Add Gym Monday at 6pm for 1h"`) dismiss any stale `pendingClarification` instead of merging into the prior draft. | Verified in `app.js` & `tests/parser-edge-cases.test.mjs` |
| **E13** | Cross-Week `scheduleContext` Truncation | Added `savedEventsContext` (up to 60 saved `state.events`) alongside `scheduleContext` (up to 50 visible occurrences) across `app.js`, `parser.mjs`, and `ai-providers.mjs`, deduplicating by event `id` so future `Once` and off-week series match accurately. | `tests/parser-edge-cases.test.mjs` (1 test), `tests/ai-providers.test.mjs` |
| **E14** | Malformed LLM JSON, `<think>` Tags, Timeouts & `429`s | Added `<think>` (closed/unclosed) & fence stripping, balanced `{...}` extraction, field coercion, `AbortSignal.timeout(8000)` / 8s `Promise.race` on `env.AI.run`, `auto` cascade on `429`/timeout, never-`502` `local-rules` fallback, and `.chat-fallback-notice` in `app.js`. | `tests/ai-providers.test.mjs` (6+ tests) |

---

## Local Development & Verification

1. **Copy `.env.example` to `.env`** and fill in any free provider keys you want to test locally (leave keys unset or as placeholders to run offline `local/rules`):
   ```powershell
   Copy-Item .env.example .env
   node server.mjs
   ```
   The local server starts on `http://localhost:4173` (or `PORT`), blocks dotfiles (`/.env*`, `/.git*`) and server source files with `403`, and shares the exact same `/api/models` and `/api/parse` contract as the Cloudflare Worker (`worker.mjs`) and Vercel CJS handlers (`api/`).

2. **Run Syntax Checks & Full Unit/Contract Test Suite**:
   ```powershell
   foreach ($f in @('app.js','idb-store.mjs','ai-providers.mjs','auth.mjs','local-db.mjs','webcal.mjs','push.mjs','email.mjs','server.mjs','parser.mjs','calendar-engine.mjs','ics-codec.mjs','schedule-solver.mjs','sw.js','worker.mjs','functions/api/parse.js','functions/api/models.js','api/parse.js','api/models.js')) { node --check $f; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }
   node --test tests/calendar-engine.test.mjs tests/ics-codec.test.mjs tests/parser-intents.test.mjs tests/parser-edge-cases.test.mjs tests/schedule-solver.test.mjs tests/ai-providers.test.mjs tests/ui-anti-slop.test.mjs tests/auth.test.mjs tests/milestone1.test.mjs tests/milestone2-db.test.mjs tests/milestone2-webcal.test.mjs tests/milestone2-outbox.test.mjs tests/milestone2-push.test.mjs tests/milestone2-auth-email.test.mjs
   ```
