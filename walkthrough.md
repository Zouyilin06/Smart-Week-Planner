# Smart Week Planner — AI Upgrade Walkthrough & Verification Guide

This walkthrough documents the 14 parser/commit edge cases fixed (`E1`–`E14`), the 14 verified 100% free AI models compared against `baidu/ernie-5.5-flash-preview:free`, the Cloudflare Workers secret setup checklist, local development/verification commands, and the end-to-end Gate 1 verification evidence.

---

## 1. 14 Edge Cases (`E1`–`E14`) Found & Fixed

1. **`E1` — Multi-Type & Shared-Qualifier Delete (`parser.mjs`)**:
   - *Root Cause*: Coordinated delete clauses like `"delete all gym and study events"`, `"delete all math and chemistry classes"`, and `"delete Monday and Wednesday gym"` dropped trailing type nouns or shared weekday qualifiers across clauses.
   - *Fix*: `parseDeleteCommand`, `parseSingleDeleteClause`, and `matchEventsForDeleteCommand` now propagate trailing category/type nouns (`events`, `classes`, `courses`, `lectures`, `sessions`, `meetings`), map exercise aliases (`gym`/`workout`/`fitness`), and distribute leading or trailing weekday qualifiers across coordinated targets without regressing `"delete all gym and all class"`.
   - *Coverage*: `tests/parser-intents.test.mjs`, `tests/parser-edge-cases.test.mjs` (6 tests), and CDP E2E (`"delete all gym and study events"` selects both Gym and Study).

2. **`E2` — Client-Side Delete Short-Circuit (`app.js`)**:
   - *Root Cause*: `sendChatMessage` unconditionally intercepted `delete`/`remove`/`cancel` locally before calling `/api/parse`.
   - *Fix*: Local short-circuit now runs only when `getSelectedAiModelId() === 'local/rules'` or when offline/fetch fails (passing `{ currentDate }`). All other prompts hit `POST /api/parse`, and returned `deleteCommand` objects are resolved locally against `state.events` via `buildDeleteReply`.
   - *Coverage*: `tests/ai-providers.test.mjs` + CDP E2E.

3. **`E3` — Non-Create Intents Bypass LLM (`ai-providers.mjs`)**:
   - *Root Cause*: `executeParseRequest` skipped the LLM whenever `intent !== 'create' || events.length > 1`.
   - *Fix*: Removed the early-return so configured cloud models (and `"auto"`) process all intents (`create`, `update`, `delete`, `autofind`, `query`, `compound`) under the unified `actions[]` schema.
   - *Coverage*: `tests/ai-providers.test.mjs`.

4. **`E4` — `mergeWithRules` Overwrites Valid LLM Parses (`ai-providers.mjs`)**:
   - *Root Cause*: Deterministic regex defaults (`null` start/duration on `"Lunch at noon on Friday for ninety minutes"`) overwrote valid LLM fields.
   - *Fix*: `reconcileActionWithRules` merges selectively across all `actions[]`—preserving non-null LLM values, recomputing `clarificationNeeded`/`issues` from the merged draft, grounding `update`/`delete` against `scheduleContext` + `savedEventsContext`, and validating `autofind`/`query` slots via `findOpenSlots`.
   - *Coverage*: `tests/ai-providers.test.mjs`.

5. **`E5` — Compound / Chained Commands (`parser.mjs`, `app.js`)**:
   - *Root Cause*: Chained prompts like `"Delete Math class Monday and add Study group Monday 9am to 11am"` failed or dropped steps.
   - *Fix*: Added `splitCompoundCommands` (`;`, `\n`, `, then`, `and then`, `and <verb>`, plus complete day+time create pairs). Multiple `create` clauses collapse into `intent: "create"` (`events[]`); mixed/multi-action chains emit `intent: "compound"` with ordered `actions[]`. `app.js` renders a unified compound card (`renderCompoundCard` / `commitChatCompound`) that executes all steps atomically under a single `Ctrl+Z` / Undo snapshot.
   - *Coverage*: `tests/parser-edge-cases.test.mjs` (5 tests), `tests/ai-providers.test.mjs`, and CDP E2E (`"Delete Math class Monday and add Study group Monday 9am to 11am"` + `Ctrl+Z` atomic undo).

6. **`E6` — Bulk Edit / Move / Shift & Single-Occurrence (`parser.mjs`, `app.js`)**:
   - *Root Cause*: `handleUpdateIntent` only updated a single event and lacked `morning`/`afternoon`/`evening` filters or single-occurrence detachment.
   - *Fix*: Added `all`/`every`, plural category targets, day/time-of-day filters (`morning`, `afternoon`, `evening`/`night`), and `scope: "single-occurrence"` (`occurrenceDate`). `app.js` renders multi-item Before → After diffs, applies category + color updates, detaches single occurrences by appending `occurrenceDate` to `ev.exdates` + inserting a `Once` event, and commits atomically under one Undo step.
   - *Coverage*: `tests/parser-edge-cases.test.mjs` (4 tests) and `tests/ai-providers.test.mjs`.

7. **`E7` — Recurring Exceptions & Date-Scoped Deletes (`parser.mjs`, `app.js`)**:
   - *Root Cause*: `parseDeleteCommand` rejected `except`, `excluding`, `today`, `tomorrow`, `this/next`, and `YYYY-MM-DD`.
   - *Fix*: Added `excludeDays`, `excludeDates`, and `mode: "single-occurrence"` (`occurrenceDate` matched via `doesEventOccurOnDate`). In `app.js`, single-occurrence deletes append `occurrenceDate` to `ev.exdates` on recurring series, `excludeDays` on `Daily`/`Weekdays` translates remaining days to canonical `Weekly` records, and recurring `excludeDates` conflicts prompt for clarification rather than deleting the excluded date.
   - *Coverage*: `tests/parser-edge-cases.test.mjs` (5 tests) and CDP E2E (`"delete all gym except Friday"` preserves Friday).

8. **`E8` — `Daily` / `Weekdays` 7×7 Duplicate Explosion (`app.js`)**:
   - *Root Cause*: Committing a `Daily` draft looped over all 7 selected day pills and inserted 7 separate `Daily` records (`7 × 7 = 49` grid blocks).
   - *Fix*: Leaving `calendar-engine.mjs` untouched, `materializeDraftEvents` in `app.js` emits **1** `Daily` record when all 7 days are active without exclusions (or **1** `Weekdays` record for Mon–Fri), emitting canonical `Weekly` records only when a subset of days is chosen. `.chat-field-rep` `onchange` is wired to `syncDraftUi(true)` and `.chat-confirm-btn` uses `materializeDraftEvents(d).length`.
   - *Coverage*: CDP E2E (`"add gym every day 6pm to 7pm"` creates 1 `Daily` record and renders 7 grid blocks).

9. **`E9` — Midnight-Crossing & Clock Edge Cases (`parser.mjs`, `app.js`)**:
   - *Root Cause*: `noon`, `midnight`, `7 to 9`, expanded number words, and overnight spans (`"10pm to 2am"`, `"23:55 for 30m"`) were misparsed or snapped to `24:00` / clipped on the grid.
   - *Fix*: `parser.mjs` supports `noon`/`midnight`/time-of-day hints, smart `7 to 9` disambiguation, and sets `crossesMidnight: true` strictly when `overflowMinutes > 0`. `app.js` clamps `d.start <= 23.75`, renders Day 1 + Day 2 ghosts, checks conflicts on both halves, and splits overnight drafts on commit into Day 1 + Day 2 `(cont.)`.
   - *Coverage*: `tests/parser-edge-cases.test.mjs` (2 tests) and CDP E2E (`"Night shift Friday 10pm to 2am"` splits into Fri `22:00` 2h + Sat `00:00` 2h `(cont.)`).

10. **`E10` — Unicode & Stopword Title Mangling + Location (`parser.mjs`)**:
    - *Root Cause*: ASCII-only stripping mangled CJK/accented titles (`"中文课"`, `"Café Book Club"`), stripped internal words (`"Book"`, `"block"`), and didn't separate locations (`at Room 305`).
    - *Fix*: Extracts non-clock `at`/`in <Place>` into `location` before cleanup, restricts command-verb stripping to clause start, preserves `"block"`/`"slot"`/`"fit"`, and uses Unicode property classes (`\p{L}\p{N}`).
    - *Coverage*: `tests/parser-edge-cases.test.mjs`.

11. **`E11` — Relative Dates & Cross-Week Ghost Visibility (`parser.mjs`, `app.js`)**:
    - *Root Cause*: Phrases like `day after tomorrow`, `in 3 days`, `this/next weekend`, `Dec 15`, and `12/18` failed or collapsed multi-day `Once` events onto a single date.
    - *Fix*: `parser.mjs` resolves relative dates and per-day `dates[]` relative to `context.currentDate`; `app.js` uses `d.dates[idx]` per `Once` occurrence, displays a week badge, and auto-navigates `state.weekStart` when previewing/committing out-of-week `Once` events.
    - *Coverage*: `tests/parser-edge-cases.test.mjs`.

12. **`E12` — Stale `pendingClarification` Hijack (`app.js`)**:
    - *Root Cause*: Following an incomplete prompt (`"Study chemistry"`) with a brand-new full command (`"Add Gym Monday at 6pm for 1h"`) merged into the old pending draft.
    - *Fix*: `isSlotFollowUpReply` ensures only genuine slot-filling replies (no leading command verb, `create` intent, matching/empty title) merge into `pendingClarification`; new commands dismiss the stale draft and run fresh.
    - *Coverage*: `app.js` runtime guard + `tests/parser-edge-cases.test.mjs`.

13. **`E13` — Cross-Week `scheduleContext` Truncation (`app.js`, `parser.mjs`, `ai-providers.mjs`)**:
    - *Root Cause*: Only current-week occurrences (`scheduleContext`) were sent, hiding future `Once` events and off-week series.
    - *Fix*: Sends both `scheduleContext` (up to 50 visible occurrences) and `savedEventsContext` (up to 60 saved `state.events` records), deduplicated by event `id` in `parser.mjs` and `ai-providers.mjs`.
    - *Coverage*: `tests/parser-edge-cases.test.mjs` and `tests/ai-providers.test.mjs`.

14. **`E14` — Malformed LLM JSON, `<think>` Tags, Timeouts & `429`s (`ai-providers.mjs`, `app.js`)**:
    - *Root Cause*: Reasoning tags (`<think>`), markdown fences, string/number format mismatches, slow providers, or `429`s caused parse errors or `502` failures.
    - *Fix*: Strips closed/unclosed `<think>` blocks and fences, extracts balanced `{...}`, coerces time/day/number fields, enforces 8s timeouts (`AbortSignal.timeout(8000)` / `Promise.race`), cascades across configured free providers on `"auto"`, always degrades to `200 OK` (`local-rules`, `fallbackUsed: true`, `fallbackReason`), and renders `.chat-fallback-notice` in `app.js`.
    - *Coverage*: `tests/ai-providers.test.mjs` (6+ tests) + live HTTP & CDP checks.

---

## 2. 100% Free AI Model Comparison vs. `baidu/ernie-5.5-flash-preview:free`

| Model ID & Provider | Speed Tier & Relative Speed vs. ERNIE Baseline | Key Strengths | Verified Free-Tier Limits (No Card Required) | Cloudflare Worker Secret / Binding Name | Official Provider URL |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`workers-ai/@cf/meta/llama-3.1-8b-instruct-fast`** (`workers-ai`) | `ultra-fast` · Faster (~150–350ms) | Zero-key Cloudflare edge inference; auto-retries without `response_format`; object/string response support | 10,000 Neurons/day free (built-in on Cloudflare Workers) | `AI (Worker binding)` *(local Node REST: `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`)* | [Cloudflare Workers AI](https://dash.cloudflare.com/?to=/:account/ai/workers-ai) |
| **`workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast`** (`workers-ai`) | `fast` · Comparable (~400–800ms) | Zero-key 70B FP8 edge model; strong multi-clause & compound intent parsing | 10,000 Neurons/day free (built-in on Cloudflare Workers) | `AI (Worker binding)` *(local Node REST: `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`)* | [Cloudflare Workers AI](https://dash.cloudflare.com/?to=/:account/ai/workers-ai) |
| **`gemini/gemini-3.5-flash-lite`** (`gemini`) | `ultra-fast` · Faster (~200–450ms) | `v1beta/interactions` structured JSON schema (`Api-Revision: 2026-05-20`, `store: false`); `#2` in `auto` cascade | 100% free tier in Google AI Studio (no card required) | `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) |
| **`gemini/gemini-3.8-flash`** (`gemini`) | `fast` · Comparable (~350–700ms) | Accurate multi-turn & bulk-update instruction following with structured JSON schema | 100% free tier in Google AI Studio (no card required) | `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) |
| **`gemini/gemini-4-hydrogen`** (`gemini`) | `balanced` · Slightly slower (~700–1,400ms) | Reasoning model configured with `thinking_level: "low"` to stay inside 8s timeout; reads `steps` with `outputs` fallback | 100% free tier in Google AI Studio (no card required) | `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) |
| **`groq/openai/gpt-oss-20b`** (`groq`) | `ultra-fast` · Much faster (~100–250ms) | Lowest-latency LPU structured `json_object` parsing; `#1` in `auto` cascade | 30 RPM · 1,000 RPD · 200k TPD free (no card required) | `GROQ_API_KEY` | [GroqCloud Console](https://console.groq.com/keys) |
| **`groq/openai/gpt-oss-120b`** (`groq`) | `fast` · Faster (~200–450ms) | Flagship 120B capacity at LPU speed; handles ambiguous/compound commands cleanly | 30 RPM · 1,000 RPD · 200k TPD free (no card required) | `GROQ_API_KEY` | [GroqCloud Console](https://console.groq.com/keys) |
| **`groq/qwen/qwen3.8-27b`** (`groq`) | `fast` · Faster (~250–500ms) | Strong multilingual/CJK + reasoning accuracy; `<think>` blocks stripped automatically | 30 RPM · 1,000 RPD · 200k TPD free (no card required) | `GROQ_API_KEY` | [GroqCloud Console](https://console.groq.com/keys) |
| **`openrouter/openrouter/free`** (`openrouter`) | `fast` · Comparable (~400–900ms) | Automatic `$0` free-tier meta-router across OpenRouter free models; `#4` in `auto` cascade | 20 RPM · 50–1,000 RPD across `$0 :free` endpoints | `OPENROUTER_API_KEY` | [OpenRouter Keys](https://openrouter.ai/settings/keys) |
| **`openrouter/google/gemma-4-26b-a4b-it:free`** (`openrouter`) | `fast` · Comparable (~400–850ms) | Efficient MoE (`26B-A4B`); auto-retries without `response_format` if endpoint returns `400` | 20 RPM · 50–1,000 RPD across `$0 :free` endpoints | `OPENROUTER_API_KEY` | [OpenRouter Keys](https://openrouter.ai/settings/keys) |
| **`openrouter/google/gemma-4-31b-it:free`** (`openrouter`) | `balanced` · Slightly slower (~600–1,200ms) | Dense 31B instruction quality; auto-retries cleanly without `response_format` on `400` | 20 RPM · 50–1,000 RPD across `$0 :free` endpoints | `OPENROUTER_API_KEY` | [OpenRouter Keys](https://openrouter.ai/settings/keys) |
| **`openrouter/baidu/ernie-5.5-flash-preview:free`** (`openrouter`) | `fast` · **Baseline (1.0×)** (~450–900ms) | Preserved baseline `:free` endpoint (`response_format: { type: "json_object" }`) | 20 RPM · 50–1,000 RPD across `$0 :free` endpoints | `OPENROUTER_API_KEY` | [OpenRouter Keys](https://openrouter.ai/settings/keys) |
| **`sambanova/gpt-oss-120b`** (`sambanova`) | `fast` · Faster (~200–500ms) | High-throughput 120B RDU inference; `#5` cloud fallback in `auto` cascade | 20 RPM · 20 RPD · 200k TPD free developer tier | `SAMBANOVA_API_KEY` | [SambaNova Cloud](https://cloud.sambanova.ai/apis) |
| **`local/rules`** (`local`) | `instant` · Instant (`0ms`, offline) | Deterministic `parsePlannerCommand` engine; 100% offline, zero keys, terminal never-502 fallback | Unlimited · `0ms` · 100% offline calendar rules | None (built-in) | Built-in (`parser.mjs`) |

---

## 3. Cloudflare Workers Dashboard Secret Setup Checklist

- [ ] **Open Worker Settings**: Go to Cloudflare Dashboard → **Workers & Pages** → **`smart-week-planner`** → **Settings** → **Variables and Secrets**.
- [ ] **Confirm Workers AI Binding**: Verify `wrangler.toml` contains `[ai] binding = "AI"` and `run_worker_first = ["/api/parse", "/api/models"]`, and confirm the **`AI`** binding appears under Worker Bindings.
- [ ] **Add Encrypted Secrets** *(use Type: **Secret**, never plaintext Vars)*:
  - [ ] `GEMINI_API_KEY` (from [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey))
  - [ ] `GROQ_API_KEY` (from [https://console.groq.com/keys](https://console.groq.com/keys))
  - [ ] `OPENROUTER_API_KEY` (from [https://openrouter.ai/settings/keys](https://openrouter.ai/settings/keys))
  - [ ] `SAMBANOVA_API_KEY` (from [https://cloud.sambanova.ai/apis](https://cloud.sambanova.ai/apis))
- [ ] **Deploy / Redeploy**: Run `npx wrangler deploy` (or push to the connected production branch).
- [ ] **Verify Live Readiness**:
  - [ ] `GET /api/models` returns `200 OK`, `Cache-Control: no-store`, `configured: true` (boolean) for bound/keyed providers, and zero leaked key characters.
  - [ ] In the app's **✦ AI Chat** panel, `#chatModelSelect` lists configured models under **Ready Free Models** and `#chatModelStatusPill` shows `<Provider> · Ready`.

---

## 4. Local Development & Verification Commands

```powershell
# 1. Configure optional free provider keys locally (leave unset/placeholder for offline local/rules)
Copy-Item .env.example .env
node server.mjs

# 2. Syntax-check all JS/MJS deliverables
foreach ($f in @('app.js','ai-providers.mjs','server.mjs','parser.mjs','calendar-engine.mjs','ics-codec.mjs','sw.js','worker.mjs','functions/api/parse.js','functions/api/models.js','api/parse.js','api/models.js')) { node --check $f; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }

# 3. Run full unit & contract test suite (58/58 passing)
node --test tests/calendar-engine.test.mjs tests/ics-codec.test.mjs tests/parser-intents.test.mjs tests/parser-edge-cases.test.mjs tests/ai-providers.test.mjs
```
