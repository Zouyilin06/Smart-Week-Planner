import {
  CATEGORY_TO_COLOR,
  VALID_COLORS,
  VALID_REPEATS,
  addDaysIso,
  findOpenSlots,
  getStartOfWeek,
  normalizeRepeatLabel,
  parseIsoDate,
  snap15,
  toIsoDate
} from './calendar-engine.mjs';
import {
  compileGenerateBatch,
  compileRescheduleBulk,
  resolveFuzzyEventTarget
} from './schedule-solver.mjs';
import {
  isGenerativeRandomPrompt,
  matchEventsForDeleteCommand,
  parseDeleteCommand,
  parseNaturalLanguage,
  parsePlannerCommand
} from './parser.mjs';

const VALID_CATEGORIES = ['classes', 'study', 'work', 'exercise', 'appointments', 'personal'];
const VALID_RECURRENCES = ['once', 'daily', 'weekdays', 'weekly', 'biweekly', 'custom'];
const VALID_INTENTS = ['create', 'update', 'delete', 'autofind', 'query', 'compound', 'reply', 'task'];
const VALID_PROPOSAL_KINDS = new Set(['draft', 'batch', 'update', 'delete', 'compound', 'task']);
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const SHORT_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export const PRIMARY_TIMEOUT_MS = 18000;
export const BACKUP_TIMEOUT_MS = 10000;
export const TOTAL_REQUEST_BUDGET_MS = 26000;
export const PROVIDER_TIMEOUT_MS = PRIMARY_TIMEOUT_MS;

export const FALLBACK_REASONS = [
  'unconfigured_key',
  'rate_limited',
  'timeout',
  'invalid_json',
  'provider_error',
  'unknown_model'
];

export const PROVIDER_METADATA = {
  'workers-ai': {
    id: 'workers-ai',
    label: 'Cloudflare Workers AI',
    envVars: ['AI (Worker binding)'],
    signupUrl: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai',
    freeQuotaSummary: '10,000 Neurons/day free (built-in on Cloudflare Workers)'
  },
  gemini: {
    id: 'gemini',
    label: 'Google AI Studio (Gemini)',
    envVars: ['GEMINI_API_KEY'],
    signupUrl: 'https://aistudio.google.com/apikey',
    freeQuotaSummary: '100% free tier in Google AI Studio (no card required)'
  },
  groq: {
    id: 'groq',
    label: 'GroqCloud LPU',
    envVars: ['GROQ_API_KEY'],
    signupUrl: 'https://console.groq.com/keys',
    freeQuotaSummary: '30 RPM · 1,000 RPD · 200k TPD free (no card required)'
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter (:free)',
    envVars: ['OPENROUTER_API_KEY'],
    signupUrl: 'https://openrouter.ai/settings/keys',
    freeQuotaSummary: '20 RPM · 50–1,000 RPD across $0 :free endpoints'
  },
  sambanova: {
    id: 'sambanova',
    label: 'SambaNova Cloud',
    envVars: ['SAMBANOVA_API_KEY'],
    signupUrl: 'https://cloud.sambanova.ai/apis',
    freeQuotaSummary: '20 RPM · 20 RPD · 200k TPD free developer tier'
  },
  local: {
    id: 'local',
    label: 'Local Deterministic Engine',
    envVars: [],
    signupUrl: null,
    freeQuotaSummary: 'Unlimited · 0ms · 100% offline calendar rules'
  }
};

export const FREE_MODEL_CATALOG = [
  {
    id: 'workers-ai/@cf/meta/llama-3.1-8b-instruct-fast',
    provider: 'workers-ai',
    model: '@cf/meta/llama-3.1-8b-instruct-fast',
    label: 'Llama 3.1 8B Fast',
    badge: 'Zero-Key · Fast',
    speedTier: 'ultra-fast',
    freeOnly: true
  },
  {
    id: 'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    provider: 'workers-ai',
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    label: 'Llama 3.3 70B FP8 Fast',
    badge: 'Zero-Key · Smart',
    speedTier: 'fast',
    freeOnly: true
  },
  {
    id: 'gemini/gemini-3.5-flash-lite',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    badge: 'Free Tier · Ultra-Fast',
    speedTier: 'ultra-fast',
    freeOnly: true
  },
  {
    id: 'gemini/gemini-3.8-flash',
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    badge: 'Free Tier · Fast',
    speedTier: 'fast',
    freeOnly: true
  },
  {
    id: 'gemini/gemini-4-hydrogen',
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    badge: 'Free Tier · Reasoning',
    speedTier: 'balanced',
    freeOnly: true
  },
  {
    id: 'groq/openai/gpt-oss-20b',
    provider: 'groq',
    model: 'openai/gpt-oss-20b',
    label: 'GPT-OSS 20B (Groq)',
    badge: 'Free Plan · LPU',
    speedTier: 'ultra-fast',
    freeOnly: true
  },
  {
    id: 'groq/openai/gpt-oss-120b',
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B (Groq)',
    badge: 'Free Plan · LPU',
    speedTier: 'fast',
    freeOnly: true
  },
  {
    id: 'groq/qwen/qwen3.8-27b',
    provider: 'groq',
    model: 'qwen/qwen3.8-27b',
    label: 'Qwen 3.8 27B (Groq)',
    badge: 'Free Plan · LPU',
    speedTier: 'fast',
    freeOnly: true
  },
  {
    id: 'openrouter/openrouter/free',
    provider: 'openrouter',
    model: 'openrouter/free',
    label: 'OpenRouter Free Auto',
    badge: '$0 Router',
    speedTier: 'fast',
    freeOnly: true
  },
  {
    id: 'openrouter/google/gemma-4-26b-a4b-it:free',
    provider: 'openrouter',
    model: 'google/gemma-4-26b-a4b-it:free',
    label: 'Gemma 4 26B A4B (:free)',
    badge: '$0 · MoE',
    speedTier: 'fast',
    freeOnly: true
  },
  {
    id: 'openrouter/google/gemma-4-31b-it:free',
    provider: 'openrouter',
    model: 'google/gemma-4-31b-it:free',
    label: 'Gemma 4 31B (:free)',
    badge: '$0 · Dense',
    speedTier: 'balanced',
    freeOnly: true
  },
  {
    id: 'openrouter/baidu/ernie-5.5-flash-preview:free',
    provider: 'openrouter',
    model: 'baidu/ernie-5.5-flash-preview:free',
    label: 'ERNIE 5.5 Flash (:free)',
    badge: '$0 · Preview',
    speedTier: 'fast',
    freeOnly: true
  },
  {
    id: 'sambanova/gpt-oss-120b',
    provider: 'sambanova',
    model: 'gpt-oss-120b',
    label: 'GPT-OSS 120B (SambaNova)',
    badge: 'Free Tier · RDU',
    speedTier: 'fast',
    freeOnly: true
  },
  {
    id: 'local/rules',
    provider: 'local',
    model: 'local-rules',
    label: 'Local Deterministic Rules',
    badge: 'Offline · 0ms',
    speedTier: 'instant',
    freeOnly: true
  }
];

export const AUTO_CASCADE_ORDER = [
  'groq/openai/gpt-oss-20b',
  'gemini/gemini-3.5-flash-lite',
  'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  'workers-ai/@cf/meta/llama-3.1-8b-instruct-fast',
  'openrouter/openrouter/free',
  'sambanova/gpt-oss-120b',
  'local/rules'
];

const CATALOG_BY_ID = new Map(FREE_MODEL_CATALOG.map((entry) => [entry.id, entry]));

const PROVIDER_SOURCE_MAP = {
  groq: 'groq+rules',
  gemini: 'gemini+rules',
  'workers-ai': 'workers-ai+rules',
  openrouter: 'openrouter+rules',
  sambanova: 'sambanova+rules',
  local: 'local-rules'
};

export function isPlaceholderSecret(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/^your[_-]/i.test(trimmed)) return true;
  if (/^<[^>]+>$/.test(trimmed)) return true;
  if (/^(?:changeme|placeholder|replace[_-]?me|example|dummy|sample|none|null|undefined|xxx+|\.\.\.)$/i.test(trimmed)) {
    return true;
  }
  if (/^(?:sk|gsk|AIza)[_-]?(?:test|example|placeholder|your)[_-]/i.test(trimmed)) return true;
  if (/your_.*_here/i.test(trimmed)) return true;
  return false;
}

export function isConfiguredSecret(value) {
  return !isPlaceholderSecret(value);
}

export function cleanEnvModelOverride(rawValue, providerId = null) {
  if (typeof rawValue !== 'string') return null;
  const cleaned = rawValue
    .trim()
    .replace(/^["']+/, '')
    .replace(/["'\\\r\n].*$/, '')
    .trim();
  if (!cleaned) return null;
  if (providerId === null && cleaned === 'auto') return 'auto';
  if (providerId === null) {
    return CATALOG_BY_ID.has(cleaned) ? cleaned : null;
  }
  const match = FREE_MODEL_CATALOG.find(
    (entry) => entry.provider === providerId && (entry.id === cleaned || entry.model === cleaned)
  );
  return match ? match.id : null;
}

export function getProviderConfigStatus(env = {}) {
  const hasAiBinding = Boolean(env?.AI && typeof env.AI.run === 'function');
  const hasWorkersRest = isConfiguredSecret(env?.CLOUDFLARE_ACCOUNT_ID) && isConfiguredSecret(env?.CLOUDFLARE_API_TOKEN);

  return {
    'workers-ai': hasAiBinding || hasWorkersRest,
    gemini: isConfiguredSecret(env?.GEMINI_API_KEY),
    groq: isConfiguredSecret(env?.GROQ_API_KEY),
    openrouter: isConfiguredSecret(env?.OPENROUTER_API_KEY),
    sambanova: isConfiguredSecret(env?.SAMBANOVA_API_KEY),
    local: true
  };
}

export function getModelsCatalogResponse(env = {}) {
  const configStatus = getProviderConfigStatus(env);
  const hasAiBinding = Boolean(env?.AI && typeof env.AI.run === 'function');

  const providers = {};
  for (const [id, meta] of Object.entries(PROVIDER_METADATA)) {
    const envVars =
      id === 'workers-ai'
        ? hasAiBinding
          ? ['AI (Worker binding)']
          : ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN']
        : [...meta.envVars];

    providers[id] = {
      id: meta.id,
      label: meta.label,
      configured: Boolean(configStatus[id]),
      envVars,
      signupUrl: meta.signupUrl,
      freeQuotaSummary: meta.freeQuotaSummary
    };
  }

  const models = FREE_MODEL_CATALOG.map((entry) => ({
    id: entry.id,
    provider: entry.provider,
    model: entry.model,
    label: entry.label,
    badge: entry.badge,
    speedTier: entry.speedTier,
    freeOnly: true,
    configured: Boolean(configStatus[entry.provider])
  }));

  const envDefault = cleanEnvModelOverride(env?.DEFAULT_AI_MODEL, null);
  const defaultModelId = envDefault || 'auto';
  const resolvedAutoModelId =
    AUTO_CASCADE_ORDER.find((id) => {
      const entry = CATALOG_BY_ID.get(id);
      return entry && configStatus[entry.provider];
    }) || 'local/rules';

  return {
    defaultModelId,
    resolvedAutoModelId,
    providers,
    models
  };
}

const PLANNER_SYSTEM_PROMPT = `You are a deterministic multi-turn calendar assistant and command parser for Smart Week Planner.
Parse the user's natural-language request (with optional conversationHistory, activeProposal, Events #1..#N, Busy Slots, and Tasks) into strict JSON matching the unified multi-intent contract.

Rules:
1. Monday is dayOfWeek 0, Tuesday is 1, Wednesday is 2, Thursday is 3, Friday is 4, Saturday is 5, Sunday is 6.
2. Never invent or guess missing start times, days, or durations for specific user events—set missing fields to null and set clarificationNeeded: true with a concise clarificationQuestion.
3. For batch/random/multi-slot scheduling requests ("create 10 random events", "3 types x 10/week", "spread across week", "add 10 more events"), emit a "generate_batch" action so the deterministic solver places conflict-free slots (never copy the prompt sentence as a title). If activeProposal has kind="batch" (unconfirmed events NOT yet in Events #1..#N) and the user asks to modify/refine "them" or "those" (e.g. "make them shorter", "keep Fridays free"), ALWAYS re-emit "generate_batch" preserving activeProposal.groups and counts with updated durationRange/days/timeWindow—never emit an empty create or copy the sentence as a title. If the user sends a short schedule-adjustment follow-up after prior turns (e.g. "more density", "busier", "less crowded", "too empty"), emit "generate_batch" (adding 10 varied conflict-free events), "reschedule_bulk", or "reply" with suggestions—NEVER emit a single "create" event titled with their phrase.
4. For bulk rescheduling ("shift all morning meetings 30m later", "clear Friday afternoon 1-6pm", "pack study into mornings"), emit a "reschedule_bulk" action with selector + strategy.
5. Preserve explicit user facts (Unicode titles, locations, "noon"->"12:00", "midnight"->"00:00", relative dates from currentDate, overnight spans).
6. Top-level intents: "create" | "update" | "delete" | "autofind" | "query" | "compound" | "reply" | "task".
7. ALWAYS emit a non-empty "actions" array using these 9 action types:
   - { "type": "create", "items": [{ title, dayOfWeek, date, dates, startTime, endTime, durationMinutes, crossesMidnight, overflowMinutes, recurrence, recurrenceDays, excludeDays, exdates, startDate, endDate, location, notes, category, reminderMinutes, clarificationNeeded, clarificationQuestion, issues }] }
   - { "type": "generate_batch", "groups": [{ title, category, location, notes, reminderMinutes, count, durationMinutes }], "days": [0..6], "durationMode": "random|fixed", "durationRange": [30,90], "timeWindow": [8,20], "spreadMode": "balanced|morning|afternoon|evening", "recurrence": "once|weekly", "avoidConflicts": true }
   - { "type": "reschedule_bulk", "selector": { ids, titles, categories, days, timeOfDay }, "strategy": "shift_delta|move_to_open_slots|pack_morning|pack_afternoon|clear_window", "deltaMinutes": 30, "targetDays": [0..6], "targetWindow": [8,12], "clearWindow": { days, start, end }, "avoidConflicts": true }
   - { "type": "update", "updates": [{ targetId, targetTitle, scope: "series|single|single-occurrence", occurrenceDate, before, changes: { title, dayOfWeek, startTime, durationMinutes, category, color, location, notes, repeat, reminderMinutes } }], clarificationNeeded, clarificationQuestion }
   - { "type": "delete", "deleteCommand": { title, all, mode, occurrenceDate, excludeDays, excludeDates, dayIndex, startMinutes, timeOfDay, targets: [{ title, all, matchAllEvents, category, dayIndex, startMinutes, timeOfDay, occurrenceDate, excludeDays, excludeDates }], question } }
   - { "type": "autofind", "autofind": { title, durationMinutes, category, preferredDays, suggestedSlots }, event }
   - { "type": "query", "queryType": "agenda|free-slots|summary", "answer", "suggestedSlots", "matchedEvents" }
   - { "type": "reply", "message": "conversational guidance/answer", "suggestions": ["short follow-up 1", "short follow-up 2"] }
   - { "type": "task", "op": "add|complete|auto_place", "items": [{ id, title, durationMinutes, category }] }
8. Categories: "classes" | "study" | "work" | "exercise" | "appointments" | "personal".
   Colors: "mint" | "peach" | "lilac" | "blue" | "rose" | "slate".
   Recurrences: "once" | "daily" | "weekdays" | "weekly" | "biweekly" | "custom".
   Update repeat labels: "Once" | "Weekly" | "Biweekly" | "Weekdays" | "Daily".
9. Reference events by exact id or "#N" alias from Events (#1..#N). In update.changes, OMIT unchanged optional fields (do NOT emit null or "" for unchanged location/notes/color/repeat/reminderMinutes).
10. Return ONLY raw JSON with no markdown or commentary.

Examples:
1) Batch generation ("generate 3 random events 10 times a week with random lengths"):
{"intent":"create","actions":[{"type":"generate_batch","groups":[{"title":"Pottery Studio","category":"personal","count":10,"durationMinutes":null},{"title":"Systems Study","category":"study","count":10,"durationMinutes":null},{"title":"Trail Run","category":"exercise","count":10,"durationMinutes":null}],"days":[0,1,2,3,4,5,6],"durationMode":"random","durationRange":[30,90],"timeWindow":[8,20],"spreadMode":"balanced","recurrence":"once","avoidConflicts":true}]}
2) Bulk clear window ("clear Friday afternoon 1pm to 6pm and move events earlier in the week"):
{"intent":"update","actions":[{"type":"reschedule_bulk","selector":{"ids":[],"titles":[],"categories":[],"days":[4],"timeOfDay":"afternoon"},"strategy":"clear_window","targetDays":[0,1,2,3],"targetWindow":[8,20],"clearWindow":{"days":[4],"start":13,"end":18},"avoidConflicts":true}]}
3) Full-field update using #1 ("move #1 to Room 204, peach color, remind me 30m before"):
{"intent":"update","actions":[{"type":"update","updates":[{"targetId":"#1","scope":"series","changes":{"location":"Room 204","color":"peach","reminderMinutes":30}}],"clarificationNeeded":false,"clarificationQuestion":null}]}
4) Multi-target delete with exclusion ("delete all gym and study events except Friday"):
{"intent":"delete","actions":[{"type":"delete","deleteCommand":{"title":"gym, study","all":true,"mode":"series","excludeDays":[4],"targets":[{"title":"gym","all":true,"category":"exercise","excludeDays":[4]},{"title":"study","all":true,"category":"study","excludeDays":[4]}]}}]}
5) Follow-up refinement of activeProposal ("make it 90 minutes and move to 4pm"):
{"intent":"create","actions":[{"type":"create","items":[{"title":"Deep Work","dayOfWeek":1,"startTime":"16:00","durationMinutes":90,"category":"study","recurrence":"once"}]}]}
6) Conversational guidance ("how should I balance my heavy Tuesday?"):
{"intent":"reply","actions":[{"type":"reply","message":"Your Tuesday afternoon is packed. You could move one study block to Wednesday morning when you have a 2-hour gap.","suggestions":["Move Tuesday study to Wednesday morning","Show free slots this week","Pack classes in the morning"]}]}
7) Follow-up refinement of activeProposal kind="batch" ("make them shorter and keep Fridays free"):
{"intent":"create","actions":[{"type":"generate_batch","groups":[{"title":"Pottery Studio","category":"personal","count":10,"durationMinutes":null},{"title":"Systems Study","category":"study","count":10,"durationMinutes":null},{"title":"Trail Run","category":"exercise","count":10,"durationMinutes":null}],"days":[0,1,2,3,5,6],"durationMode":"random","durationRange":[15,45],"timeWindow":[8,20],"spreadMode":"balanced","recurrence":"once","avoidConflicts":true}]}
8) Short post-commit density follow-up ("more density"):
{"intent":"create","actions":[{"type":"generate_batch","groups":[{"title":"Deep Study Block","category":"study","count":4,"durationMinutes":null},{"title":"Strength & Gym","category":"exercise","count":3,"durationMinutes":null},{"title":"Project Sprint","category":"work","count":3,"durationMinutes":null}],"days":[0,1,2,3,4,5,6],"durationMode":"random","durationRange":[30,90],"timeWindow":[8,20],"spreadMode":"balanced","recurrence":"once","avoidConflicts":true}]}`;

const GEMINI_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    intent: {
      type: 'string',
      enum: ['create', 'update', 'delete', 'autofind', 'query', 'compound', 'reply', 'task']
    },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: ['create', 'update', 'delete', 'autofind', 'query', 'generate_batch', 'reschedule_bulk', 'reply', 'task']
          },
          items: { type: 'array', items: { type: 'object' } },
          updates: { type: 'array', items: { type: 'object' } },
          deleteCommand: { type: 'object' },
          autofind: { type: 'object' },
          event: { type: 'object' },
          queryType: { type: 'string' },
          answer: { type: 'string' },
          suggestedSlots: { type: 'array', items: { type: 'object' } },
          matchedEvents: { type: 'array', items: { type: 'object' } },
          message: { type: 'string' },
          suggestions: { type: 'array', items: { type: 'string' } },
          op: { type: 'string' },
          groups: { type: 'array', items: { type: 'object' } },
          days: { type: 'array', items: { type: 'integer' } },
          durationMode: { type: 'string' },
          durationRange: { type: 'array', items: { type: 'integer' } },
          timeWindow: { type: 'array', items: { type: 'number' } },
          spreadMode: { type: 'string' },
          recurrence: { type: 'string' },
          avoidConflicts: { type: 'boolean' },
          selector: {
            type: 'object',
            properties: {
              ids: { type: 'array', items: { type: 'string' } },
              titles: { type: 'array', items: { type: 'string' } },
              categories: { type: 'array', items: { type: 'string' } },
              days: { type: 'array', items: { type: 'integer' } },
              timeOfDay: { type: ['string', 'null'] }
            }
          },
          strategy: { type: 'string' },
          deltaMinutes: { type: 'number' },
          targetDays: { type: 'array', items: { type: 'integer' } },
          targetWindow: { type: 'array', items: { type: 'number' } },
          clearWindow: {
            type: 'object',
            properties: {
              days: { type: 'array', items: { type: 'integer' } },
              start: { type: 'number' },
              end: { type: 'number' }
            }
          },
          clarificationNeeded: { type: 'boolean' },
          clarificationQuestion: { type: ['string', 'null'] }
        },
        required: ['type']
      }
    },
    clarificationNeeded: { type: 'boolean' },
    clarificationQuestion: { type: ['string', 'null'] }
  },
  required: ['intent', 'actions']
};

export function extractJsonFromText(rawInput) {
  if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) {
    return rawInput;
  }
  if (typeof rawInput !== 'string') {
    throw new Error('Model returned non-text response');
  }

  let text = rawInput.trim();
  if (!text) throw new Error('Model returned an empty response');

  // Strip closed <think>...</think> blocks
  text = text.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '').trim();
  // Strip unclosed trailing <think>... block if present
  text = text.replace(/<think\b[^>]*>[\s\S]*$/gi, '').trim();

  // Strip markdown code fences
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    text = fenced[1].trim();
  } else {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // Fall through to balanced brace scanner
  }

  // Extract first balanced {...} JSON object that parses as a non-array object
  let searchFrom = 0;
  let sawOpenBrace = false;
  while (searchFrom < text.length) {
    const openIdx = text.indexOf('{', searchFrom);
    if (openIdx === -1) break;
    sawOpenBrace = true;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = openIdx; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const candidate = text.slice(openIdx, i + 1);
          try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              return parsed;
            }
          } catch {
            // Invalid JSON candidate (e.g. prose `{schedule}`), advance past openIdx
          }
          break;
        }
      }
    }
    searchFrom = openIdx + 1;
  }

  if (!sawOpenBrace) throw new Error('No JSON object found in model output');
  throw new Error('Unbalanced JSON object in model output');
}

function coerceWeekday(val) {
  if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 6) return val;
  if (typeof val === 'string') {
    const trimmed = val.trim().toLowerCase();
    if (/^[0-6]$/.test(trimmed)) return Number(trimmed);
    const fullIdx = DAYS.indexOf(trimmed);
    if (fullIdx >= 0) return fullIdx;
    const shortIdx = SHORT_DAYS.indexOf(trimmed.slice(0, 3));
    if (shortIdx >= 0 && (trimmed.length <= 4 || DAYS[shortIdx].startsWith(trimmed))) return shortIdx;
  }
  return null;
}

function coerceDaysArray(val) {
  if (!Array.isArray(val)) return [];
  const out = [];
  for (const item of val) {
    const day = coerceWeekday(item);
    if (day !== null && !out.includes(day)) out.push(day);
  }
  return out;
}

function parseClockStringToMinutes(val) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    if (val >= 0 && val < 24) return Math.round(val * 60);
    return null;
  }
  if (typeof val !== 'string') return null;
  const s = val.trim().toLowerCase();
  if (!s) return null;
  if (s === 'noon' || s === '12 noon') return 12 * 60;
  if (s === 'midnight') return 0;

  const m = s.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm)?$/i);
  if (!m) return null;
  let hr = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const period = m[3]?.toLowerCase() || '';
  if (!Number.isFinite(hr) || !Number.isFinite(min) || min > 59) return null;
  if (period === 'pm' && hr < 12) hr += 12;
  if (period === 'am' && hr === 12) hr = 0;
  if (hr < 0 || hr > 23) return null;
  return hr * 60 + min;
}

function formatMinutesHHmm(totalMinutes) {
  if (totalMinutes === null || totalMinutes === undefined || !Number.isFinite(totalMinutes)) return null;
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const mm = String(wrapped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function coerceClockHHmm(val) {
  const mins = parseClockStringToMinutes(val);
  return mins === null ? null : formatMinutesHHmm(mins);
}

const POSITIVE_NUMBER_UNITS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19
};

const POSITIVE_NUMBER_TENS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90
};

function parseEnglishPositiveIntWord(str) {
  const s = str.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  if (s in POSITIVE_NUMBER_UNITS) return POSITIVE_NUMBER_UNITS[s];
  if (s in POSITIVE_NUMBER_TENS) return POSITIVE_NUMBER_TENS[s];
  const compound = s.match(/^([a-z]+)[\s-]+([a-z]+)$/);
  if (compound && compound[1] in POSITIVE_NUMBER_TENS && compound[2] in POSITIVE_NUMBER_UNITS) {
    const unitVal = POSITIVE_NUMBER_UNITS[compound[2]];
    if (unitVal < 10) return POSITIVE_NUMBER_TENS[compound[1]] + unitVal;
  }
  const hundredMatch = s.match(/^(?:(one|two|three|four|five|six|seven|eight|nine)\s+)?hundred(?:\s+(?:and\s+)?(.+))?$/);
  if (hundredMatch) {
    const hundreds = hundredMatch[1] ? POSITIVE_NUMBER_UNITS[hundredMatch[1]] * 100 : 100;
    if (!hundredMatch[2]) return hundreds;
    const rem = parseEnglishPositiveIntWord(hundredMatch[2]);
    if (rem !== null && rem < 100) return hundreds + rem;
  }
  return null;
}

function coercePositiveInt(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (Number.isFinite(num)) {
    return num > 0 ? Math.round(num) : null;
  }
  if (typeof val === 'string') {
    return parseEnglishPositiveIntWord(val);
  }
  return null;
}

function coerceNonNegativeInt(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function coerceIsoDate(val) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function coerceIsoDateArray(val) {
  if (!Array.isArray(val)) return [];
  const out = [];
  for (const item of val) {
    const iso = coerceIsoDate(item);
    if (iso && !out.includes(iso)) out.push(iso);
  }
  return out;
}

function coerceCategory(val) {
  if (typeof val !== 'string') return null;
  const lower = val.trim().toLowerCase();
  if (VALID_CATEGORIES.includes(lower)) return lower;
  if (lower === 'class' || lower === 'course' || lower === 'lecture') return 'classes';
  if (lower === 'gym' || lower === 'fitness' || lower === 'workout' || lower === 'sport') return 'exercise';
  if (lower === 'appointment' || lower === 'medical') return 'appointments';
  return null;
}

function coerceRecurrence(val) {
  if (typeof val !== 'string') return null;
  const lower = val.trim().toLowerCase();
  return VALID_RECURRENCES.includes(lower) ? lower : null;
}

const VALID_TIMES_OF_DAY = ['morning', 'afternoon', 'evening', 'night'];

function coerceTimeOfDay(val) {
  if (typeof val !== 'string') return null;
  const lower = val.trim().toLowerCase();
  return VALID_TIMES_OF_DAY.includes(lower) ? lower : null;
}

function dedupeEventsContext(scheduleContext = [], savedEventsContext = []) {
  const byId = new Map();
  const sched = Array.isArray(scheduleContext) ? scheduleContext : [];
  const saved = Array.isArray(savedEventsContext) ? savedEventsContext : [];

  for (const ev of sched) {
    if (!ev || typeof ev !== 'object') continue;
    const id = ev.id || ev.eventId;
    if (id) {
      if (!byId.has(id)) byId.set(id, { ...ev });
    } else {
      byId.set(`anon-${byId.size}`, { ...ev });
    }
  }

  for (const savedEv of saved) {
    if (!savedEv || typeof savedEv !== 'object') continue;
    const id = savedEv.id || savedEv.eventId;
    if (id) {
      if (byId.has(id)) {
        byId.set(id, { ...byId.get(id), ...savedEv });
      } else {
        byId.set(id, { ...savedEv });
      }
    } else {
      byId.set(`anon-${byId.size}`, { ...savedEv });
    }
  }

  return [...byId.values()];
}

function findMatchingEventRecord(targetId, targetTitle, preferredDay, allEvents) {
  return resolveFuzzyEventTarget(
    {
      targetId,
      targetTitle,
      day: preferredDay
    },
    allEvents
  );
}

function resolveAnchorMondayIso(context = {}) {
  const weekDate = typeof context.weekStart === 'string' ? parseIsoDate(context.weekStart) : null;
  if (weekDate) return toIsoDate(getStartOfWeek(weekDate, 'mon'));
  const curDate = typeof context.currentDate === 'string' ? parseIsoDate(context.currentDate) : null;
  if (curDate) return toIsoDate(getStartOfWeek(curDate, 'mon'));
  return null;
}

function assertRecognizedLlmPayload(llmPayload) {
  if (!llmPayload || typeof llmPayload !== 'object' || Array.isArray(llmPayload)) {
    throw new Error('Model returned non-object JSON payload');
  }
  const hasKnownShape = Array.isArray(llmPayload.actions)
    || (typeof llmPayload.intent === 'string' && llmPayload.intent.trim().length > 0)
    || Array.isArray(llmPayload.events)
    || (llmPayload.event && typeof llmPayload.event === 'object')
    || llmPayload.deleteCommand !== undefined
    || llmPayload.updates !== undefined
    || llmPayload.update !== undefined
    || llmPayload.autofind !== undefined
    || llmPayload.answer !== undefined
    || typeof llmPayload.title === 'string'
    || typeof llmPayload.message === 'string'
    || Array.isArray(llmPayload.groups)
    || llmPayload.selector !== undefined
    || llmPayload.strategy !== undefined
    || llmPayload.op !== undefined;
  if (!hasKnownShape) {
    throw new Error('LLM JSON missing planner action fields');
  }
  return llmPayload;
}

function normalizeCreateItem(llmItem = {}, detItem = null, anchorMondayIso = null) {
  const base = detItem && typeof detItem === 'object' ? detItem : {};
  const rawTitle = typeof llmItem.title === 'string' ? llmItem.title.trim() : '';
  const hasValidLlmTitle = Boolean(rawTitle) && !/^(?:new event|untitled(?: event)?)$/i.test(rawTitle);
  const title = hasValidLlmTitle ? rawTitle : (base.title || 'New event');

  const llmDay = coerceWeekday(llmItem.dayOfWeek ?? llmItem.day);
  const llmDays = coerceDaysArray(llmItem.recurrenceDays);
  const llmExcludeDays = coerceDaysArray(llmItem.excludeDays);
  const llmDate = coerceIsoDate(llmItem.date);
  const llmDates = coerceIsoDateArray(llmItem.dates);
  const llmStartDate = coerceIsoDate(llmItem.startDate);
  const llmEndDate = coerceIsoDate(llmItem.endDate);
  const llmStartTime = coerceClockHHmm(llmItem.startTime);
  const llmEndTime = coerceClockHHmm(llmItem.endTime);
  const llmDuration = coercePositiveInt(llmItem.durationMinutes);
  const llmRecurrence = coerceRecurrence(llmItem.recurrence);
  const llmCategory = coerceCategory(llmItem.category);
  const llmLocation = typeof llmItem.location === 'string' && llmItem.location.trim() ? llmItem.location.trim() : null;
  const llmNotes = typeof llmItem.notes === 'string' && llmItem.notes.trim() ? llmItem.notes.trim() : null;
  const llmReminder = coerceNonNegativeInt(llmItem.reminderMinutes);
  const llmExdates = coerceIsoDateArray(llmItem.exdates);

  // Never overwrite valid non-null LLM fields with null/undefined/empty regex fields (E4)
  const recurrenceDays = llmDays.length
    ? llmDays
    : llmDay !== null
      ? [llmDay]
      : (Array.isArray(base.recurrenceDays) ? [...base.recurrenceDays] : []);

  const dayOfWeek = llmDay !== null
    ? llmDay
    : (recurrenceDays.length === 1 ? recurrenceDays[0] : (base.dayOfWeek ?? null));

  const sameDayAsBase = (llmDay === null && !llmDays.length)
    || (base.dayOfWeek !== null && base.dayOfWeek !== undefined && (llmDay === base.dayOfWeek || (llmDays.length === 1 && llmDays[0] === base.dayOfWeek)));

  const dates = llmDates.length
    ? llmDates
    : (sameDayAsBase && Array.isArray(base.dates) && base.dates.length
      ? [...base.dates]
      : (llmDate ? [llmDate] : (sameDayAsBase && base.date ? [base.date] : [])));

  const date = llmDate ?? (dates.length === 1 ? dates[0] : (sameDayAsBase ? (base.date ?? null) : null));
  const inferredIso = (!date && !dates.length && anchorMondayIso && dayOfWeek !== null)
    ? addDaysIso(anchorMondayIso, dayOfWeek)
    : null;
  const resolvedDates = dates.length ? dates : (inferredIso ? [inferredIso] : []);
  const resolvedDate = date ?? inferredIso;
  const startDate = llmStartDate ?? resolvedDate ?? (sameDayAsBase ? (base.startDate ?? null) : null);
  const endDate = llmEndDate ?? base.endDate ?? null;
  const startTime = llmStartTime ?? base.startTime ?? null;

  let durationMinutes = llmDuration ?? null;
  if (durationMinutes === null && startTime && llmEndTime) {
    const sM = parseClockStringToMinutes(startTime);
    const eM = parseClockStringToMinutes(llmEndTime);
    if (sM !== null && eM !== null) {
      const diff = (eM - sM + 1440) % 1440;
      if (diff > 0) durationMinutes = diff;
    }
  }
  if (durationMinutes === null) {
    durationMinutes = base.durationMinutes ?? null;
  }

  let endTime = llmEndTime;
  if (!endTime && startTime && durationMinutes !== null) {
    const sM = parseClockStringToMinutes(startTime);
    if (sM !== null) endTime = formatMinutesHHmm(sM + durationMinutes);
  }
  if (!endTime) endTime = base.endTime ?? null;

  let overflowMinutes = 0;
  let crossesMidnight = false;
  if (startTime && durationMinutes !== null) {
    const sM = parseClockStringToMinutes(startTime);
    if (sM !== null && sM + durationMinutes > 1440) {
      overflowMinutes = sM + durationMinutes - 1440;
      crossesMidnight = overflowMinutes > 0;
    }
  }

  const recurrence = llmRecurrence ?? base.recurrence ?? 'once';
  const excludeDays = llmExcludeDays.length
    ? llmExcludeDays
    : (Array.isArray(base.excludeDays) ? [...base.excludeDays] : []);
  const exdates = llmExdates.length
    ? llmExdates
    : (Array.isArray(base.exdates) ? [...base.exdates] : []);
  const location = llmLocation ?? base.location ?? null;
  const notes = llmNotes ?? base.notes ?? null;
  const category = llmCategory ?? base.category ?? 'personal';
  const reminderMinutes = llmReminder ?? base.reminderMinutes ?? null;

  // Recompute clarification state from the MERGED item
  const issues = [];
  if (!title || /^(?:new event|untitled(?: event)?)$/i.test(title)) issues.push('title');
  if (!startTime) issues.push('start time');
  if (dayOfWeek === null && !recurrenceDays.length && !resolvedDate && !resolvedDates.length) issues.push('day or date');
  if (recurrenceDays.length > 1 && recurrence === 'once' && resolvedDates.length <= 1) {
    issues.push('whether this applies to all listed days');
  }
  if (durationMinutes === null) issues.push('duration or end time');

  return {
    title,
    dayOfWeek,
    date: resolvedDate,
    dates: resolvedDates,
    startTime,
    endTime,
    durationMinutes,
    crossesMidnight,
    overflowMinutes,
    recurrence,
    recurrenceDays,
    excludeDays,
    exdates,
    startDate,
    endDate,
    location,
    notes,
    category,
    reminderMinutes,
    clarificationNeeded: issues.length > 0,
    clarificationQuestion: issues.length ? `Please specify the ${issues.slice(0, 2).join(' and ')}.` : null,
    issues
  };
}

function normalizeUpdateAction(llmAction = {}, detAction = null, allEvents = []) {
  const rawUpdates = Array.isArray(llmAction.updates) && llmAction.updates.length
    ? llmAction.updates
    : (llmAction.update ? [llmAction.update] : []);

  const detUpdates = Array.isArray(detAction?.updates) && detAction.updates.length
    ? detAction.updates
    : (detAction?.update ? [detAction.update] : []);

  const normalizedUpdates = [];
  const sourceList = rawUpdates.length ? rawUpdates : detUpdates;

  for (let i = 0; i < sourceList.length; i++) {
    const u = sourceList[i] || {};
    const detU = detUpdates[i] || detUpdates[0] || null;

    const rawBeforeDay = coerceWeekday(u.before?.day ?? u.before?.dayOfWeek);
    const matchedEv = resolveFuzzyEventTarget(
      {
        targetId: u.targetId || detU?.targetId,
        targetTitle: u.targetTitle || u.before?.title || detU?.targetTitle,
        day: rawBeforeDay
      },
      allEvents
    );

    if (!matchedEv && !detU?.targetId) continue;

    const ev = matchedEv
      || resolveFuzzyEventTarget({ targetId: detU.targetId, targetTitle: detU.targetTitle }, allEvents)
      || {
        id: detU.targetId,
        title: detU.targetTitle,
        day: detU.before?.day ?? 0,
        start: detU.before?.start ?? 9,
        duration: detU.before?.duration ?? 1,
        repeat: detU.before?.repeat || 'Once',
        category: detU.before?.category || 'personal',
        color: detU.before?.color,
        location: detU.before?.location || '',
        notes: detU.before?.notes || '',
        reminderMinutes: detU.before?.reminderMinutes ?? null
      };

    const rawChanges = u.changes || {};
    const changes = {};

    const coercedDay = coerceWeekday(rawChanges.day ?? rawChanges.dayOfWeek);
    if (coercedDay !== null) changes.day = coercedDay;

    if (rawChanges.startTime !== undefined && rawChanges.startTime !== null && rawChanges.startTime !== '') {
      const mins = parseClockStringToMinutes(rawChanges.startTime);
      if (mins !== null) changes.start = Math.max(0, Math.min(23.75, snap15(mins / 60)));
    } else if (rawChanges.start !== undefined && rawChanges.start !== null && rawChanges.start !== '' && Number.isFinite(Number(rawChanges.start))) {
      changes.start = Math.max(0, Math.min(23.75, snap15(Number(rawChanges.start))));
    }

    if (rawChanges.durationMinutes !== undefined && rawChanges.durationMinutes !== null && rawChanges.durationMinutes !== '') {
      const durM = coercePositiveInt(rawChanges.durationMinutes);
      if (durM !== null) changes.duration = Math.max(0.25, snap15(durM / 60));
    } else if (rawChanges.duration !== undefined && rawChanges.duration !== null && rawChanges.duration !== '' && Number.isFinite(Number(rawChanges.duration))) {
      const dNum = Number(rawChanges.duration);
      if (dNum > 0) changes.duration = Math.max(0.25, snap15(dNum));
    }

    if (typeof rawChanges.title === 'string' && rawChanges.title.trim()) {
      changes.title = rawChanges.title.trim();
    }

    const coercedCat = coerceCategory(rawChanges.category);
    if (coercedCat) changes.category = coercedCat;

    // Optional metadata fields: ignore null / "" so unchanged fields are never accidentally wiped
    if (typeof rawChanges.color === 'string' && rawChanges.color.trim()) {
      const cLower = rawChanges.color.trim().toLowerCase();
      if (VALID_COLORS.includes(cLower)) changes.color = cLower;
    }

    if (typeof rawChanges.location === 'string' && rawChanges.location.trim()) {
      changes.location = rawChanges.location.trim();
    }

    if (typeof rawChanges.notes === 'string' && rawChanges.notes.trim()) {
      changes.notes = rawChanges.notes.trim();
    }

    if (typeof rawChanges.repeat === 'string' && rawChanges.repeat.trim()) {
      const trimmedRep = rawChanges.repeat.trim();
      const normRep = normalizeRepeatLabel(trimmedRep);
      if (VALID_REPEATS.includes(normRep) && (normRep !== 'Once' || /^once$/i.test(trimmedRep))) {
        changes.repeat = normRep;
      }
    }

    if (rawChanges.reminderMinutes !== undefined && rawChanges.reminderMinutes !== null && rawChanges.reminderMinutes !== '') {
      const rem = coerceNonNegativeInt(rawChanges.reminderMinutes);
      if (rem !== null) changes.reminderMinutes = rem;
    }

    // Fallback to deterministic changes if LLM emitted empty changes
    if (Object.keys(changes).length === 0 && detU?.changes) {
      Object.assign(changes, detU.changes);
    }

    const occurrenceDate = coerceIsoDate(u.occurrenceDate) ?? coerceIsoDate(detU?.occurrenceDate) ?? null;
    const rawScope = typeof u.scope === 'string' ? u.scope.trim().toLowerCase() : '';
    const beforeRepeat = normalizeRepeatLabel(ev.repeat);
    const scope = ['series', 'single', 'single-occurrence'].includes(rawScope)
      ? rawScope
      : (occurrenceDate ? 'single-occurrence' : (beforeRepeat !== 'Once' ? 'series' : 'single'));

    const beforeCategory = ev.category || 'personal';
    const beforeColor = VALID_COLORS.includes(ev.color) ? ev.color : (CATEGORY_TO_COLOR[beforeCategory] || 'mint');
    const beforeRem = ev.reminderMinutes !== undefined && ev.reminderMinutes !== null && ev.reminderMinutes !== '' && Number.isFinite(Number(ev.reminderMinutes))
      ? Math.max(0, Math.round(Number(ev.reminderMinutes)))
      : null;

    normalizedUpdates.push({
      targetId: ev.id || ev.eventId,
      targetTitle: ev.title,
      scope,
      occurrenceDate,
      before: {
        day: ev.day,
        start: ev.start,
        duration: ev.duration,
        title: ev.title,
        repeat: beforeRepeat,
        category: beforeCategory,
        color: beforeColor,
        location: typeof ev.location === 'string' ? ev.location : '',
        notes: typeof ev.notes === 'string' ? ev.notes : '',
        reminderMinutes: beforeRem
      },
      changes
    });
  }

  const hasTargets = normalizedUpdates.length > 0;
  const hasChanges = normalizedUpdates.some((u) => Object.keys(u.changes || {}).length > 0);
  const clarificationNeeded = !hasTargets || !hasChanges;
  let clarificationQuestion = null;
  if (!hasTargets) {
    clarificationQuestion =
      llmAction.clarificationQuestion ||
      detAction?.clarificationQuestion ||
      'Which scheduled event would you like to update?';
  } else if (!hasChanges) {
    clarificationQuestion =
      llmAction.clarificationQuestion ||
      detAction?.clarificationQuestion ||
      `What new day or time should I move "${normalizedUpdates[0].targetTitle}" to?`;
  }

  return {
    type: 'update',
    updates: normalizedUpdates,
    clarificationNeeded,
    clarificationQuestion
  };
}

function normalizeReplyAction(raw = {}, llmPayload = {}) {
  const message = typeof raw.message === 'string' && raw.message.trim()
    ? raw.message.trim()
    : (typeof raw.answer === 'string' && raw.answer.trim()
      ? raw.answer.trim()
      : (typeof llmPayload?.message === 'string' && llmPayload.message.trim()
        ? llmPayload.message.trim()
        : 'Let me know how you would like to adjust your week.'));

  const rawSuggestions = Array.isArray(raw.suggestions)
    ? raw.suggestions
    : (Array.isArray(llmPayload?.suggestions) ? llmPayload.suggestions : []);

  const suggestions = [];
  for (const s of rawSuggestions) {
    if (typeof s !== 'string') continue;
    const trimmed = s.trim();
    if (trimmed && !suggestions.includes(trimmed)) {
      suggestions.push(trimmed);
      if (suggestions.length >= 4) break;
    }
  }

  return {
    type: 'reply',
    message,
    suggestions
  };
}

function normalizeTaskAction(raw = {}, llmPayload = {}) {
  const rawOp = String(raw.op ?? llmPayload?.op ?? 'add').trim().toLowerCase();
  const op = ['add', 'complete', 'auto_place'].includes(rawOp) ? rawOp : 'add';
  const rawItems = Array.isArray(raw.items) && raw.items.length
    ? raw.items
    : (Array.isArray(llmPayload?.items) && llmPayload.items.length ? llmPayload.items : []);

  const items = rawItems
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const title = typeof item.title === 'string' ? item.title.trim() : '';
      const rawDur = coercePositiveInt(item.durationMinutes);
      const durationMinutes = rawDur ? Math.max(15, Math.round(rawDur / 15) * 15) : 60;
      const category = coerceCategory(item.category) || 'study';
      const out = { title, durationMinutes, category };
      if (typeof item.id === 'string' && item.id.trim()) out.id = item.id.trim();
      return out;
    })
    .filter((item) => item.title.length > 0 || Boolean(item.id));

  return {
    type: 'task',
    op,
    items
  };
}

function normalizeDeleteTarget(raw = {}, detTarget = null) {
  const title = typeof raw.title === 'string' && raw.title.trim()
    ? raw.title.trim()
    : (detTarget?.title || '');
  const category = coerceCategory(raw.category) ?? (detTarget?.category || null);
  const dayIndex = coerceWeekday(raw.dayIndex ?? raw.day) ?? (detTarget?.dayIndex ?? -1);
  let startMinutes = coerceNonNegativeInt(raw.startMinutes);
  if (startMinutes === null && raw.startTime !== undefined && raw.startTime !== null) {
    startMinutes = parseClockStringToMinutes(raw.startTime);
  }
  if (startMinutes === null && detTarget?.startMinutes !== undefined) {
    startMinutes = detTarget.startMinutes;
  }
  const timeOfDay = coerceTimeOfDay(raw.timeOfDay) ?? coerceTimeOfDay(detTarget?.timeOfDay) ?? null;
  const occurrenceDate = coerceIsoDate(raw.occurrenceDate) ?? coerceIsoDate(detTarget?.occurrenceDate) ?? null;
  const llmExcludeDays = coerceDaysArray(raw.excludeDays);
  const excludeDays = llmExcludeDays.length
    ? llmExcludeDays
    : (Array.isArray(detTarget?.excludeDays) ? [...detTarget.excludeDays] : []);
  const llmExcludeDates = coerceIsoDateArray(raw.excludeDates);
  const excludeDates = llmExcludeDates.length
    ? llmExcludeDates
    : (Array.isArray(detTarget?.excludeDates) ? [...detTarget.excludeDates] : []);

  const matchAllEvents = typeof raw.matchAllEvents === 'boolean'
    ? raw.matchAllEvents
    : Boolean(detTarget?.matchAllEvents || /^(?:everything|all events|events)$/i.test(title));

  const hasExclusions = excludeDays.length > 0 || excludeDates.length > 0;
  const all = hasExclusions
    || (typeof raw.all === 'boolean' ? (raw.all || Boolean(detTarget?.all && timeOfDay)) : Boolean(detTarget?.all || matchAllEvents));

  return {
    title: title || (category || 'events'),
    all,
    matchAllEvents,
    category,
    dayIndex,
    startMinutes,
    timeOfDay,
    occurrenceDate,
    excludeDays,
    excludeDates
  };
}

function normalizeDeleteAction(llmAction = {}, detAction = null, prompt = '', context = {}) {
  const llmCmd = llmAction.deleteCommand || llmAction;
  const detCmd = detAction?.deleteCommand || parseDeleteCommand(prompt, context);
  const validDetCmd = detCmd && !detCmd.question ? detCmd : null;

  if (llmCmd?.question && (!Array.isArray(llmCmd.targets) || !llmCmd.targets.length)) {
    return {
      type: 'delete',
      deleteCommand: {
        title: '',
        all: false,
        mode: 'series',
        occurrenceDate: null,
        excludeDays: [],
        excludeDates: [],
        dayIndex: -1,
        startMinutes: null,
        timeOfDay: null,
        targets: [],
        question: llmCmd.question
      }
    };
  }

  const rawTargets = Array.isArray(llmCmd?.targets) && llmCmd.targets.length
    ? llmCmd.targets
    : (llmCmd?.title ? [llmCmd] : []);

  const detTargets = Array.isArray(validDetCmd?.targets) ? validDetCmd.targets : [];
  const targets = rawTargets.length
    ? rawTargets.map((t, idx) => normalizeDeleteTarget(t, detTargets[idx] || detTargets[0] || null))
    : detTargets.map((t) => normalizeDeleteTarget(t, t));

  if (!targets.length) {
    return {
      type: 'delete',
      deleteCommand: {
        title: '',
        all: false,
        mode: 'series',
        occurrenceDate: null,
        excludeDays: [],
        excludeDates: [],
        dayIndex: -1,
        startMinutes: null,
        timeOfDay: null,
        targets: [],
        question: detCmd?.question || 'Which event should I remove? Give me its title, for example “Delete all Gym events”.'
      }
    };
  }

  const llmExcludeDays = coerceDaysArray(llmCmd?.excludeDays);
  const excludeDays = llmExcludeDays.length
    ? llmExcludeDays
    : (Array.isArray(validDetCmd?.excludeDays) ? [...validDetCmd.excludeDays] : []);

  const llmExcludeDates = coerceIsoDateArray(llmCmd?.excludeDates);
  const excludeDates = llmExcludeDates.length
    ? llmExcludeDates
    : (Array.isArray(validDetCmd?.excludeDates) ? [...validDetCmd.excludeDates] : []);

  const occurrenceDate =
    coerceIsoDate(llmCmd?.occurrenceDate) ??
    coerceIsoDate(validDetCmd?.occurrenceDate) ??
    targets.find((t) => t.occurrenceDate)?.occurrenceDate ??
    null;

  const timeOfDay =
    coerceTimeOfDay(llmCmd?.timeOfDay) ??
    coerceTimeOfDay(validDetCmd?.timeOfDay) ??
    targets.find((t) => t.timeOfDay)?.timeOfDay ??
    null;

  const mode =
    llmCmd?.mode === 'single-occurrence' || validDetCmd?.mode === 'single-occurrence' || occurrenceDate
      ? 'single-occurrence'
      : 'series';

  // Propagate top-level excludeDays/excludeDates/occurrenceDate/timeOfDay to targets that omitted them
  for (const t of targets) {
    if (!t.excludeDays.length && excludeDays.length) t.excludeDays = [...excludeDays];
    if (!t.excludeDates.length && excludeDates.length) t.excludeDates = [...excludeDates];
    if (!t.occurrenceDate && occurrenceDate) t.occurrenceDate = occurrenceDate;
    if (!t.timeOfDay && timeOfDay) t.timeOfDay = timeOfDay;
    if (t.excludeDays.length > 0 || t.excludeDates.length > 0) t.all = true;
  }

  return {
    type: 'delete',
    deleteCommand: {
      title: targets.map((t) => t.title).join(', '),
      all: targets.length > 1 || targets.some((t) => t.all) || Boolean(llmCmd?.all) || excludeDays.length > 0 || excludeDates.length > 0,
      mode,
      occurrenceDate,
      excludeDays,
      excludeDates,
      dayIndex: targets[0].dayIndex,
      startMinutes: targets[0].startMinutes,
      timeOfDay,
      targets,
      question: null
    }
  };
}

function normalizeAutofindAction(llmAction = {}, detAction = null, prompt = '', context = {}) {
  const schedule = Array.isArray(context.scheduleContext) ? context.scheduleContext : [];
  const startHour = Number(context.startHour) || 8;
  const endHour = Number(context.endHour) || 20;

  const llmAf = llmAction.autofind || {};
  const detAf = detAction?.autofind || {};
  const detEvent = detAction?.event || parseNaturalLanguage(prompt, context.currentDate);

  const durationMinutes = coercePositiveInt(llmAf.durationMinutes ?? llmAction.event?.durationMinutes) ?? detAf.durationMinutes ?? detEvent.durationMinutes ?? 60;
  const llmPrefDays = coerceDaysArray(llmAf.preferredDays);
  const preferredDays = llmPrefDays.length
    ? llmPrefDays
    : (Array.isArray(detAf.preferredDays) && detAf.preferredDays.length ? detAf.preferredDays : null);

  // Ground suggestedSlots against actual scheduleContext via calendar-engine.mjs
  const groundedSlots = findOpenSlots(schedule, {
    preferredDays,
    startHour,
    endHour,
    durationHours: durationMinutes / 60,
    maxResults: 3
  });

  const best = groundedSlots[0] || null;
  const rawTitle = typeof (llmAf.title || llmAction.event?.title) === 'string'
    ? (llmAf.title || llmAction.event?.title).trim()
    : '';
  const title = rawTitle && !/^(?:new event|untitled(?: event)?)$/i.test(rawTitle)
    ? rawTitle
    : (detAf.title || (detEvent.title === 'New event' ? 'Focus session' : detEvent.title));

  const category = coerceCategory(llmAf.category ?? llmAction.event?.category) ?? detAf.category ?? detEvent.category ?? 'personal';
  const startTime = best ? formatMinutesHHmm(Math.round(best.start * 60)) : null;
  const endTime = best ? formatMinutesHHmm(Math.round(best.start * 60 + durationMinutes)) : null;

  const event = normalizeCreateItem(
    {
      ...(llmAction.event || {}),
      title,
      category,
      dayOfWeek: best ? best.day : null,
      recurrenceDays: best ? [best.day] : (preferredDays || []),
      startTime,
      endTime,
      durationMinutes,
      date: best?.dateIso || null,
      startDate: best?.dateIso || null
    },
    detEvent
  );
  if (!best) {
    event.startTime = null;
    event.endTime = null;
  }
  event.clarificationNeeded = !best;
  event.clarificationQuestion = best ? null : `No open ${durationMinutes}-minute slot found for those days.`;

  return {
    type: 'autofind',
    autofind: {
      title,
      durationMinutes,
      category,
      preferredDays,
      suggestedSlots: groundedSlots
    },
    event
  };
}

function normalizeQueryAction(llmAction = {}, detAction = null, prompt = '', context = {}, allEvents = []) {
  const schedule = Array.isArray(context.scheduleContext) ? context.scheduleContext : [];
  const startHour = Number(context.startHour) || 8;
  const endHour = Number(context.endHour) || 20;

  const queryType = ['agenda', 'free-slots', 'summary'].includes(llmAction.queryType)
    ? llmAction.queryType
    : (detAction?.queryType || (/\b(?:free|open|available|gap|gaps|window|windows)\b/i.test(prompt) ? 'free-slots' : 'agenda'));

  let suggestedSlots = [];
  if (queryType === 'free-slots' || (Array.isArray(llmAction.suggestedSlots) && llmAction.suggestedSlots.length)) {
    const preferredFromSlots = coerceDaysArray((llmAction.suggestedSlots || []).map((s) => s?.day));
    const detDays = Array.isArray(detAction?.suggestedSlots) ? coerceDaysArray(detAction.suggestedSlots.map((s) => s?.day)) : [];
    const preferredDays = preferredFromSlots.length ? preferredFromSlots : (detDays.length ? detDays : null);
    const firstDurHrs = Number(llmAction.suggestedSlots?.[0]?.duration) || Number(detAction?.suggestedSlots?.[0]?.duration) || 1;
    suggestedSlots = findOpenSlots(schedule, {
      preferredDays,
      startHour,
      endHour,
      durationHours: Math.max(0.25, firstDurHrs),
      maxResults: 3
    });
  }

  const groundedMatched = [];
  const seenIds = new Set();
  const rawMatched = Array.isArray(llmAction.matchedEvents) ? llmAction.matchedEvents : [];
  for (const item of rawMatched) {
    const found = findMatchingEventRecord(item?.id || item?.eventId, item?.title, coerceWeekday(item?.day), allEvents);
    if (found && !seenIds.has(found.id || found.title)) {
      seenIds.add(found.id || found.title);
      groundedMatched.push(found);
    }
  }
  const matchedEvents = groundedMatched.length
    ? groundedMatched
    : (Array.isArray(detAction?.matchedEvents) ? detAction.matchedEvents : []);

  const answer = typeof llmAction.answer === 'string' && llmAction.answer.trim()
    ? llmAction.answer.trim()
    : (detAction?.answer || 'Here is your schedule summary.');

  return {
    type: 'query',
    queryType,
    answer,
    suggestedSlots,
    matchedEvents
  };
}

function toDeterministicEnvelope(cmdResult, prompt, context) {
  if (!cmdResult || typeof cmdResult !== 'object') {
    const ev = parseNaturalLanguage(prompt, context.currentDate);
    return buildEnvelopeFromActions([{ type: 'create', items: [ev] }], 'create', ev);
  }

  if (Array.isArray(cmdResult.actions) && cmdResult.actions.length > 0) {
    return buildEnvelopeFromActions(cmdResult.actions, cmdResult.intent);
  }

  if (cmdResult.intent === 'delete') {
    const action = { type: 'delete', deleteCommand: cmdResult.deleteCommand };
    return buildEnvelopeFromActions([action], 'delete', cmdResult.event || null);
  }

  if (cmdResult.intent === 'update') {
    const updates = Array.isArray(cmdResult.updates)
      ? cmdResult.updates
      : (cmdResult.update ? [cmdResult.update] : []);
    const action = {
      type: 'update',
      updates,
      clarificationNeeded: Boolean(cmdResult.clarificationNeeded),
      clarificationQuestion: cmdResult.clarificationQuestion || null
    };
    return buildEnvelopeFromActions([action], 'update', cmdResult.event || null);
  }

  if (cmdResult.intent === 'autofind') {
    const action = {
      type: 'autofind',
      autofind: cmdResult.autofind,
      event: cmdResult.event
    };
    return buildEnvelopeFromActions([action], 'autofind');
  }

  if (cmdResult.intent === 'query') {
    const action = {
      type: 'query',
      queryType: cmdResult.queryType || 'agenda',
      answer: cmdResult.answer || '',
      suggestedSlots: Array.isArray(cmdResult.suggestedSlots) ? cmdResult.suggestedSlots : [],
      matchedEvents: Array.isArray(cmdResult.matchedEvents) ? cmdResult.matchedEvents : []
    };
    return buildEnvelopeFromActions([action], 'query', cmdResult.event || null);
  }

  const items = Array.isArray(cmdResult.events) && cmdResult.events.length
    ? cmdResult.events
    : [cmdResult.event || parseNaturalLanguage(prompt, context.currentDate)];
  return buildEnvelopeFromActions([{ type: 'create', items }], 'create');
}

export function buildEnvelopeFromActions(actions, explicitIntent = null, representativeEvent = null) {
  const safeActions = Array.isArray(actions) && actions.length ? actions : [{ type: 'create', items: [] }];
  let finalActions = safeActions;
  let intent = explicitIntent;

  if (safeActions.length > 1) {
    const allCreate = safeActions.every((a) => a.type === 'create');
    if (allCreate) {
      const hasCompiledBatch = safeActions.some((a) => Boolean(a?._fromGenerateBatch));
      finalActions = [{
        type: 'create',
        items: safeActions.flatMap((a) => (Array.isArray(a.items) ? a.items : [])),
        ...(hasCompiledBatch ? { _fromGenerateBatch: true } : {})
      }];
      intent = 'create';
    } else {
      intent = 'compound';
    }
  } else if (!intent || !VALID_INTENTS.includes(intent)) {
    intent = safeActions[0].type || 'create';
  }

  const first = finalActions[0];
  const envelope = {
    intent,
    actions: finalActions,
    event: representativeEvent || null,
    events: [],
    update: null,
    updates: [],
    deleteCommand: null,
    autofind: null,
    answer: null,
    queryType: null,
    suggestedSlots: [],
    matchedEvents: [],
    clarificationNeeded: false,
    clarificationQuestion: null,
    replyMessage: null,
    suggestions: [],
    taskAction: null,
    compilerNotes: [],
    attempts: []
  };

  if (first.type === 'create') {
    const items = Array.isArray(first.items) ? first.items : [];
    envelope.events = items;
    envelope.event = items[0] || representativeEvent || null;
    envelope.clarificationNeeded = items.some((e) => Boolean(e?.clarificationNeeded));
    envelope.clarificationQuestion = items.find((e) => e?.clarificationQuestion)?.clarificationQuestion || null;
  } else if (first.type === 'update') {
    const updates = Array.isArray(first.updates) ? first.updates : [];
    envelope.updates = updates;
    envelope.update = updates[0] || null;
    envelope.clarificationNeeded = Boolean(first.clarificationNeeded);
    envelope.clarificationQuestion = first.clarificationQuestion || null;
    if (!envelope.event && updates[0]) {
      const target = updates[0];
      const nextDay = target.changes?.day ?? target.before?.day ?? 0;
      const nextStart = target.changes?.start ?? target.before?.start ?? 9;
      const nextDur = target.changes?.duration ?? target.before?.duration ?? 1;
      envelope.event = {
        title: target.changes?.title || target.targetTitle || 'Updated event',
        dayOfWeek: nextDay,
        recurrenceDays: [nextDay],
        startTime: formatMinutesHHmm(Math.round(nextStart * 60)),
        durationMinutes: Math.round(nextDur * 60),
        category: target.changes?.category || target.before?.category || 'personal',
        clarificationNeeded: envelope.clarificationNeeded,
        clarificationQuestion: envelope.clarificationQuestion
      };
    }
  } else if (first.type === 'delete') {
    envelope.deleteCommand = first.deleteCommand || null;
    envelope.clarificationNeeded = Boolean(first.deleteCommand?.question);
    envelope.clarificationQuestion = first.deleteCommand?.question || null;
  } else if (first.type === 'autofind') {
    envelope.autofind = first.autofind || null;
    envelope.event = first.event || representativeEvent || null;
    envelope.suggestedSlots = first.autofind?.suggestedSlots || [];
    envelope.clarificationNeeded = Boolean(first.event?.clarificationNeeded);
    envelope.clarificationQuestion = first.event?.clarificationQuestion || null;
  } else if (first.type === 'query') {
    envelope.queryType = first.queryType || 'agenda';
    envelope.answer = first.answer || '';
    envelope.suggestedSlots = Array.isArray(first.suggestedSlots) ? first.suggestedSlots : [];
    envelope.matchedEvents = Array.isArray(first.matchedEvents) ? first.matchedEvents : [];
  } else if (first.type === 'reply') {
    envelope.replyMessage = typeof first.message === 'string' ? first.message : '';
    envelope.suggestions = Array.isArray(first.suggestions) ? first.suggestions : [];
  } else if (first.type === 'task') {
    envelope.taskAction = {
      op: first.op || 'add',
      items: Array.isArray(first.items) ? first.items : []
    };
  }

  return envelope;
}

export function reconcileActionWithRules(llmPayload, deterministicEnvelope, prompt = '', context = {}) {
  const allEvents = dedupeEventsContext(context.scheduleContext, context.savedEventsContext);
  const detActions = Array.isArray(deterministicEnvelope?.actions) ? deterministicEnvelope.actions : [];
  const anchorMondayIso = resolveAnchorMondayIso(context);
  const compilerNotes = [];

  // Accept either new { intent, actions } shape or legacy/flat LLM object
  let rawActions = [];
  if (Array.isArray(llmPayload?.actions) && llmPayload.actions.length) {
    rawActions = llmPayload.actions;
  } else if (llmPayload?.intent === 'reply' || typeof llmPayload?.message === 'string') {
    rawActions = [{ type: 'reply', message: llmPayload.message, suggestions: llmPayload.suggestions }];
  } else if (llmPayload?.intent === 'task' || llmPayload?.op) {
    rawActions = [{ type: 'task', op: llmPayload.op, items: llmPayload.items }];
  } else if (llmPayload?.intent === 'generate_batch' || Array.isArray(llmPayload?.groups)) {
    rawActions = [{ ...llmPayload, type: 'generate_batch' }];
  } else if (llmPayload?.intent === 'reschedule_bulk' || llmPayload?.strategy || llmPayload?.selector) {
    rawActions = [{ ...llmPayload, type: 'reschedule_bulk' }];
  } else if (llmPayload?.intent === 'delete' || llmPayload?.deleteCommand) {
    rawActions = [{ type: 'delete', deleteCommand: llmPayload.deleteCommand || llmPayload }];
  } else if (llmPayload?.intent === 'update' || llmPayload?.updates || llmPayload?.update) {
    rawActions = [{
      type: 'update',
      updates: llmPayload.updates || (llmPayload.update ? [llmPayload.update] : []),
      clarificationNeeded: llmPayload.clarificationNeeded,
      clarificationQuestion: llmPayload.clarificationQuestion
    }];
  } else if (llmPayload?.intent === 'autofind' || llmPayload?.autofind) {
    rawActions = [{ type: 'autofind', autofind: llmPayload.autofind || {}, event: llmPayload.event || null }];
  } else if (llmPayload?.intent === 'query' || llmPayload?.answer !== undefined) {
    rawActions = [{
      type: 'query',
      queryType: llmPayload.queryType,
      answer: llmPayload.answer,
      suggestedSlots: llmPayload.suggestedSlots,
      matchedEvents: llmPayload.matchedEvents
    }];
  } else if (Array.isArray(llmPayload?.events) && llmPayload.events.length) {
    rawActions = [{ type: 'create', items: llmPayload.events }];
  } else if (llmPayload?.event && typeof llmPayload.event === 'object') {
    rawActions = [{ type: 'create', items: [llmPayload.event] }];
  } else if (
    llmPayload &&
    typeof llmPayload === 'object' &&
    (typeof llmPayload.title === 'string' || llmPayload.startTime !== undefined || llmPayload.dayOfWeek !== undefined)
  ) {
    rawActions = [{ type: 'create', items: [llmPayload] }];
  }

  if (!rawActions.length) {
    return {
      replyMessage: null,
      suggestions: [],
      taskAction: null,
      compilerNotes: [],
      attempts: [],
      ...deterministicEnvelope
    };
  }

  const reconciledActions = [];
  for (let i = 0; i < rawActions.length; i++) {
    const raw = rawActions[i];
    if (!raw || typeof raw !== 'object') continue;
    const type = raw.type || llmPayload?.intent || 'create';
    const matchingDet = detActions[i]?.type === type
      ? detActions[i]
      : detActions.find((a) => a.type === type) || null;

    if (type === 'generate_batch') {
      const compiled = compileGenerateBatch(raw, context);
      if (compiled?.compilerNote) compilerNotes.push(compiled.compilerNote);
      reconciledActions.push({
        type: 'create',
        items: Array.isArray(compiled?.items) ? compiled.items : [],
        _fromGenerateBatch: true
      });
    } else if (type === 'reschedule_bulk') {
      const compiled = compileRescheduleBulk(raw, allEvents, context);
      if (compiled?.compilerNote) compilerNotes.push(compiled.compilerNote);
      const updates = Array.isArray(compiled?.updates) ? compiled.updates : [];
      reconciledActions.push({
        type: 'update',
        updates,
        clarificationNeeded: updates.length === 0,
        clarificationQuestion: updates.length === 0 ? 'No matching events found to reschedule.' : null
      });
    } else if (type === 'reply') {
      reconciledActions.push(normalizeReplyAction(raw, llmPayload));
    } else if (type === 'task') {
      reconciledActions.push(normalizeTaskAction(raw, llmPayload));
    } else if (type === 'create') {
      if (Array.isArray(raw.items) && raw.items.length === 0) {
        reconciledActions.push({ type: 'create', items: [], _emptyLlmCreate: true });
        continue;
      }
      const llmItems = Array.isArray(raw.items) && raw.items.length
        ? raw.items
        : (raw.event ? [raw.event] : [raw]);
      const normalizedPrompt = prompt.trim().toLowerCase().replace(/\s+/g, ' ');
      const looksLikeEmptyStub = llmItems.length === 1 && (() => {
        const item = llmItems[0] || {};
        const rawNormalized = normalizeCreateItem(item, null, anchorMondayIso);
        if (rawNormalized.startTime) return false;
        const rawTitle = typeof item.title === 'string' ? item.title.trim() : '';
        const isBlankTitle = !rawTitle || /^(?:new event|untitled(?: event)?)$/i.test(rawTitle);
        const hasHistory = Array.isArray(context?.conversationHistory) && context.conversationHistory.length > 0;
        const isEchoedFollowUpOrCommand = rawTitle.toLowerCase().replace(/\s+/g, ' ') === normalizedPrompt && (
          Boolean(context?.activeProposal)
          || (hasHistory && /\b(?:more|less|shorter|longer|denser|density|busier|lighter|crowded|scatter|spread|again|different|another|them|those|these|keep|free|clear|pack|earlier|later)\b/i.test(prompt))
          || /^(?:please\s+)?(?:add\s+more|create\s+more|generate\s+more|more\s+density|less\s+density|make\s+it|keep\s+|too\s+(?:empty|busy|crowded|sparse))\b/i.test(prompt)
        );
        return isBlankTitle || isEchoedFollowUpOrCommand;
      })();
      const detItems = Array.isArray(matchingDet?.items) ? matchingDet.items : [];
      const fallbackSingle = !looksLikeEmptyStub && detItems.length === 1 && llmItems.length === 1
        ? detItems[0]
        : (!looksLikeEmptyStub && rawActions.length === 1 && llmItems.length === 1 && detItems.length <= 1
          ? parseNaturalLanguage(prompt, context.currentDate)
          : null);
      const items = llmItems.map((item, idx) =>
        normalizeCreateItem(
          item,
          detItems.length === llmItems.length ? detItems[idx] : (llmItems.length === 1 ? fallbackSingle : null),
          anchorMondayIso
        )
      );
      reconciledActions.push({
        type: 'create',
        items,
        ...(looksLikeEmptyStub ? { _emptyLlmCreate: true } : {})
      });
    } else if (type === 'update') {
      reconciledActions.push(normalizeUpdateAction(raw, matchingDet, allEvents));
    } else if (type === 'delete') {
      reconciledActions.push(normalizeDeleteAction(raw, matchingDet, prompt, context));
    } else if (type === 'autofind') {
      reconciledActions.push(normalizeAutofindAction(raw, matchingDet, prompt, context));
    } else if (type === 'query') {
      reconciledActions.push(normalizeQueryAction(raw, matchingDet, prompt, context, allEvents));
    }
  }

  if (!reconciledActions.length) {
    return {
      replyMessage: null,
      suggestions: [],
      taskAction: null,
      compilerNotes: [],
      attempts: [],
      ...deterministicEnvelope
    };
  }

  const allCreate = reconciledActions.every((a) => a.type === 'create');
  const envelope = buildEnvelopeFromActions(
    reconciledActions,
    allCreate ? 'create' : (reconciledActions.length > 1 ? 'compound' : reconciledActions[0].type)
  );
  envelope.compilerNotes = compilerNotes;
  if (reconciledActions.some((a) => a._fromGenerateBatch)) {
    envelope._fromGenerateBatch = true;
  }
  if (reconciledActions.some((a) => a._emptyLlmCreate)) {
    envelope._emptyLlmCreate = true;
  }
  return envelope;
}

function stripInternalCompilerFlags(envelope) {
  if (!envelope || typeof envelope !== 'object') return envelope;
  const cleanActions = Array.isArray(envelope.actions)
    ? envelope.actions.map((a) => {
        if (!a || typeof a !== 'object' || (!('_fromGenerateBatch' in a) && !('_emptyLlmCreate' in a))) return a;
        const { _fromGenerateBatch, _emptyLlmCreate, ...rest } = a;
        return rest;
      })
    : [];
  const { _fromGenerateBatch, _emptyLlmCreate, ...restEnv } = envelope;
  return { ...restEnv, actions: cleanActions };
}

function hasBatchOverlap(items, scheduleContext = []) {
  const occupied = Array.isArray(scheduleContext)
    ? scheduleContext
      .filter((ev) => Number.isInteger(ev?.day) && Number.isFinite(Number(ev?.start)))
      .map((ev) => ({
        day: ev.day,
        startMin: Math.round(Number(ev.start) * 60),
        endMin: Math.round((Number(ev.start) + (Number(ev.duration) || 1)) * 60)
      }))
    : [];
  for (const item of items) {
    const day = item?.dayOfWeek;
    const startMin = parseClockStringToMinutes(item?.startTime);
    const durMins = item?.durationMinutes;
    if (!Number.isInteger(day) || day < 0 || day > 6 || startMin === null || !Number.isFinite(durMins) || durMins <= 0) {
      return true;
    }
    const endMin = startMin + durMins;
    if (occupied.some((o) => o.day === day && o.startMin < endMin && o.endMin > startMin)) {
      return true;
    }
    occupied.push({ day, startMin, endMin });
  }
  return false;
}

function finalizeGenerativeRandomEnvelope(reconciled, deterministicEnvelope, prompt = '', context = {}) {
  const isCompiledBatch = Boolean(
    reconciled?._fromGenerateBatch
    || (Array.isArray(reconciled?.actions) && reconciled.actions.some((a) => a?._fromGenerateBatch))
  );
  const isEmptyLlmCreate = Boolean(
    reconciled?._emptyLlmCreate
    || (Array.isArray(reconciled?.actions) && reconciled.actions.some((a) => a?._emptyLlmCreate))
  );
  const cleanReconciled = stripInternalCompilerFlags(reconciled);

  // Never override compiled generate_batch or non-create semantic LLM intents (reply/task/update/etc.)
  if (isCompiledBatch || ['reply', 'task', 'update', 'delete', 'autofind', 'query', 'compound'].includes(cleanReconciled?.intent)) {
    return cleanReconciled;
  }

  // Reject empty or blank-title unscheduled LLM create stubs so 1-shot schema repair / failover can recover
  if (
    cleanReconciled?.intent === 'create'
    && (cleanReconciled.events.length === 0 || (isEmptyLlmCreate && cleanReconciled.events.every((e) => !e || e.clarificationNeeded)))
  ) {
    if (context?.activeProposal?.kind === 'batch') {
      throw new Error('LLM JSON returned empty or unscheduled create stub while refining activeProposal kind=batch; re-emit generate_batch with updated groups, durationRange, or days, or return reply intent');
    }
    throw new Error('LLM JSON returned empty or unscheduled create stub without title/day/time; return a valid action or reply intent');
  }

  if (!isGenerativeRandomPrompt(prompt)) return cleanReconciled;
  const detItems = Array.isArray(deterministicEnvelope?.events) ? deterministicEnvelope.events : [];
  if (deterministicEnvelope?.intent !== 'create' || !detItems.length || detItems.some((d) => d.clarificationNeeded)) {
    return cleanReconciled;
  }
  if (cleanReconciled?.intent !== 'create') {
    throw new Error('Model returned invalid intent for generative random prompt');
  }

  const normalizedPrompt = prompt.trim().toLowerCase().replace(/\s+/g, ' ');
  const validLlmItems = (Array.isArray(cleanReconciled.events) ? cleanReconciled.events : []).filter((ev) => {
    if (!ev || ev.clarificationNeeded) return false;
    const t = String(ev.title || '').trim();
    if (!t || /^(?:new event|untitled(?: event)?)$/i.test(t)) return false;
    if (t.toLowerCase().replace(/\s+/g, ' ') === normalizedPrompt) return false;
    if (/^(?:please\s+)?(?:add|create|generate|make|populate|fill|build)\b.*\brandom\b/i.test(t)) return false;
    return true;
  });

  if (!validLlmItems.length) {
    throw new Error('Model returned incomplete or unscheduled JSON for generative random prompt');
  }

  const preservedNotes = Array.isArray(cleanReconciled.compilerNotes) ? cleanReconciled.compilerNotes : [];

  if (validLlmItems.length >= detItems.length && !hasBatchOverlap(validLlmItems, context.scheduleContext)) {
    const out = buildEnvelopeFromActions([{ type: 'create', items: validLlmItems }], 'create');
    out.compilerNotes = preservedNotes;
    return out;
  }

  // LLM supplied partial creative types (e.g. 3 event titles without expanding K*M) or overlapping times:
  // map the LLM's creative event types onto deterministicEnvelope's conflict-free slots.
  const uniqueLlmTemplates = [];
  const seenLlmTitles = new Set();
  for (const ev of validLlmItems) {
    const key = String(ev.title).trim().toLowerCase();
    if (seenLlmTitles.has(key)) continue;
    seenLlmTitles.add(key);
    uniqueLlmTemplates.push({
      title: String(ev.title).trim(),
      category: ev.category || 'personal',
      location: ev.location || null,
      notes: ev.notes || null
    });
  }

  const detGroupOrder = [];
  const detGroupMap = new Map();
  for (const det of detItems) {
    const gKey = `${det.title}|${det.category}`;
    if (!detGroupMap.has(gKey)) {
      detGroupMap.set(gKey, detGroupOrder.length);
      detGroupOrder.push(gKey);
    }
  }

  const mergedItems = detItems.map((det) => {
    const gKey = `${det.title}|${det.category}`;
    const gIdx = detGroupMap.get(gKey) ?? 0;
    const llmTpl = gIdx < uniqueLlmTemplates.length
      ? uniqueLlmTemplates[gIdx]
      : (detGroupOrder.length <= uniqueLlmTemplates.length ? uniqueLlmTemplates[gIdx % uniqueLlmTemplates.length] : null);
    if (!llmTpl) return det;
    return {
      ...det,
      title: llmTpl.title,
      category: llmTpl.category || det.category,
      location: llmTpl.location ?? det.location,
      notes: llmTpl.notes ?? det.notes
    };
  });

  mergedItems.sort((a, b) => a.dayOfWeek - b.dayOfWeek || String(a.startTime).localeCompare(String(b.startTime)));
  const out = buildEnvelopeFromActions([{ type: 'create', items: mergedItems }], 'create');
  out.compilerNotes = preservedNotes;
  return out;
}

function formatCompactEventLine(ev, idx) {
  const dayLabel = Number.isInteger(ev?.day) && ev.day >= 0 && ev.day <= 6
    ? SHORT_DAYS[ev.day].toUpperCase()
    : 'DAY?';
  const startClock = Number.isFinite(Number(ev?.start))
    ? formatMinutesHHmm(Math.round(Number(ev.start) * 60))
    : '??:??';
  const durMins = Number.isFinite(Number(ev?.duration)) && Number(ev.duration) > 0
    ? Math.round(Number(ev.duration) * 60)
    : 60;
  const repeat = normalizeRepeatLabel(ev?.repeat);
  const category = coerceCategory(ev?.category) || 'personal';
  const id = ev?.id || ev?.eventId || `ev-${idx + 1}`;
  const title = String(ev?.title || 'Untitled').replace(/\s+/g, ' ').trim();

  const parts = [
    `#${idx + 1}`,
    `id=${id}`,
    `"${title}"`,
    `${dayLabel} ${startClock} ${durMins}m`,
    repeat,
    category
  ];

  if (typeof ev?.location === 'string' && ev.location.trim()) {
    parts.push(`loc=${ev.location.trim().replace(/\s+/g, ' ').slice(0, 80)}`);
  }
  if (typeof ev?.color === 'string' && ev.color.trim()) {
    parts.push(`color=${ev.color.trim()}`);
  }
  if (ev?.reminderMinutes !== null && ev?.reminderMinutes !== undefined && ev?.reminderMinutes !== '' && Number.isFinite(Number(ev.reminderMinutes))) {
    parts.push(`rem=${Math.max(0, Math.round(Number(ev.reminderMinutes)))}m`);
  }
  if (typeof ev?.notes === 'string' && ev.notes.trim()) {
    parts.push(`notes=${ev.notes.trim().replace(/\s+/g, ' ').slice(0, 80)}`);
  }
  if (typeof ev?.startDate === 'string' && ev.startDate.trim()) {
    parts.push(`startDate=${ev.startDate.trim()}`);
  }

  return parts.join(' | ');
}

function formatBusySlotsSummary(scheduleContext = []) {
  const byDay = Array.from({ length: 7 }, () => []);
  for (const ev of Array.isArray(scheduleContext) ? scheduleContext : []) {
    if (!Number.isInteger(ev?.day) || ev.day < 0 || ev.day > 6) continue;
    if (!Number.isFinite(Number(ev?.start))) continue;
    const startH = Number(ev.start);
    const durH = Number.isFinite(Number(ev?.duration)) && Number(ev.duration) > 0 ? Number(ev.duration) : 1;
    const startStr = formatMinutesHHmm(Math.round(startH * 60));
    const endStr = formatMinutesHHmm(Math.round((startH + durH) * 60));
    byDay[ev.day].push({ startH, range: `${startStr}-${endStr}` });
  }
  const lines = [];
  for (let d = 0; d < 7; d++) {
    if (!byDay[d].length) continue;
    byDay[d].sort((a, b) => a.startH - b.startH);
    lines.push(`${SHORT_DAYS[d].toUpperCase()}: ${byDay[d].map((x) => x.range).join(', ')}`);
  }
  return lines.length ? lines.join('\n') : '(none)';
}

function buildUserContextPayload(prompt, context) {
  const scheduleContext = Array.isArray(context.scheduleContext) ? context.scheduleContext.slice(0, 120) : [];
  const savedEventsContext = Array.isArray(context.savedEventsContext) ? context.savedEventsContext.slice(0, 150) : [];
  const allEvents = dedupeEventsContext(scheduleContext, savedEventsContext);
  const tasksContext = Array.isArray(context.tasksContext) ? context.tasksContext.slice(0, 50) : [];

  const sections = [
    `Context: currentDate=${context.currentDate}, weekStart=${context.weekStart || 'none'}, timezone=${context.timezone || 'UTC'}, bounds=${context.startHour}..${context.endHour}`
  ];

  sections.push(
    allEvents.length
      ? `Events (#1..#N):\n${allEvents.map((ev, idx) => formatCompactEventLine(ev, idx)).join('\n')}`
      : 'Events (#1..#N):\n(none)'
  );

  sections.push(`This Week Busy Slots:\n${formatBusySlotsSummary(scheduleContext)}`);

  if (tasksContext.length > 0) {
    const taskLines = tasksContext.map((t, idx) =>
      `T${idx + 1} | id=${t.id} | "${t.title}" | ${t.durationMinutes}m | ${t.category} | ${t.done ? 'done' : 'open'}`
    );
    sections.push(`Tasks:\n${taskLines.join('\n')}`);
  }

  if (context.activeProposal && typeof context.activeProposal === 'object' && context.activeProposal.summary) {
    sections.push(`Active Proposal (unconfirmed, kind=${context.activeProposal.kind || 'draft'}): ${context.activeProposal.summary}`);
  }

  sections.push(`Prompt: ${prompt}`);
  return sections.join('\n\n');
}

const SECRET_ENV_KEYS = [
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'OPENROUTER_API_KEY',
  'SAMBANOVA_API_KEY',
  'CLOUDFLARE_API_TOKEN'
];

export function sanitizeErrorText(msg, env = {}) {
  let text = String(msg ?? '');
  if (!text) return '';

  if (env && typeof env === 'object') {
    const secrets = [];
    for (const key of SECRET_ENV_KEYS) {
      let val;
      try {
        val = env[key];
      } catch {
        val = null;
      }
      if (typeof val === 'string' && val.trim() && isConfiguredSecret(val)) {
        secrets.push(val.trim());
      }
    }
    secrets.sort((a, b) => b.length - a.length);
    for (const secret of secrets) {
      const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      text = text.replace(new RegExp(escaped, 'g'), '[REDACTED]');
    }
  }

  return text
    .replace(/x-goog-api-key[:=]\s*\S+/gi, '[REDACTED]')
    .replace(/Bearer\s+\S+/gi, '[REDACTED]')
    .replace(/gsk_\S+/gi, '[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]+/g, '[REDACTED]')
    .replace(/sk-or-\S+/gi, '[REDACTED]')
    .replace(/sk-\S+/gi, '[REDACTED]');
}

function classifyProviderError(err, status = null) {
  const msg = String(err?.message || '').toLowerCase();
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || msg.includes('timed out') || msg.includes('timeout')) {
    return 'timeout';
  }
  if (status === 429 || msg.includes('429') || msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'rate_limited';
  }
  if (
    msg.includes('json')
    || msg.includes('unexpected token')
    || msg.includes('empty response')
    || msg.includes('non-text')
    || msg.includes('planner action')
  ) {
    return 'invalid_json';
  }
  return 'provider_error';
}

function extractGeminiInteractionsText(data) {
  const chunks = [];
  if (Array.isArray(data?.steps)) {
    for (const step of data.steps) {
      if (!step || typeof step !== 'object') continue;
      if (step.type === 'thought' || step.type === 'user_input') continue;
      if (typeof step.text === 'string' && step.text.trim()) chunks.push(step.text);
      if (Array.isArray(step.content)) {
        for (const part of step.content) {
          if (part?.type === 'thought') continue;
          if (typeof part?.text === 'string' && part.text.trim()) chunks.push(part.text);
          else if (typeof part?.content === 'string' && part.content.trim()) chunks.push(part.content);
        }
      }
      if (Array.isArray(step.outputs)) {
        for (const out of step.outputs) {
          if (typeof out?.text === 'string' && out.text.trim()) chunks.push(out.text);
        }
      }
    }
  }

  if (!chunks.length && Array.isArray(data?.outputs)) {
    for (const out of data.outputs) {
      if (!out || typeof out !== 'object') continue;
      if (out.type === 'thought') continue;
      if (typeof out.text === 'string' && out.text.trim()) chunks.push(out.text);
      if (Array.isArray(out.content)) {
        for (const part of out.content) {
          if (typeof part?.text === 'string' && part.text.trim()) chunks.push(part.text);
        }
      }
    }
  }

  return chunks.join('\n').trim();
}

function buildGeminiSteps(historyMessages, userContent) {
  if (!Array.isArray(historyMessages) || historyMessages.length === 0) {
    return userContent;
  }
  return [
    ...historyMessages.map((m) => ({
      type: m.role === 'assistant' ? 'model_output' : 'user_input',
      content: [{ type: 'text', text: String(m.content || '') }]
    })),
    {
      type: 'user_input',
      content: [{ type: 'text', text: userContent }]
    }
  ];
}

async function callGeminiInteractions(
  entry,
  userContent,
  env,
  fetchFn,
  historyMessages = [],
  timeoutMs = PRIMARY_TIMEOUT_MS,
  systemPrompt = PLANNER_SYSTEM_PROMPT
) {
  const apiKey = env?.GEMINI_API_KEY?.trim();
  const body = {
    model: entry.model,
    input: buildGeminiSteps(historyMessages, userContent),
    system_instruction: systemPrompt,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: GEMINI_RESPONSE_SCHEMA
    }
  };
  if (entry.model === 'gemini-4-hydrogen') {
    body.generation_config = { thinking_level: 'low' };
  }

  const response = await fetchFn('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
      'Api-Revision': '2026-05-20'
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data?.error?.message || `Gemini HTTP ${response.status}`);
    err.httpStatus = response.status;
    throw err;
  }

  const text = extractGeminiInteractionsText(data);
  if (!text) throw new Error('Gemini returned an empty response.');
  return extractJsonFromText(text);
}

function buildChatMessages(systemPrompt, historyMessages, userContent) {
  const safeHistory = Array.isArray(historyMessages)
    ? historyMessages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content || '')
      }))
    : [];
  return [
    { role: 'system', content: systemPrompt },
    ...safeHistory,
    { role: 'user', content: userContent }
  ];
}

async function callOpenAICompatible(
  entry,
  userContent,
  env,
  origin,
  fetchFn,
  historyMessages = [],
  timeoutMs = PRIMARY_TIMEOUT_MS,
  systemPrompt = PLANNER_SYSTEM_PROMPT
) {
  let url;
  const headers = { 'Content-Type': 'application/json' };

  if (entry.provider === 'groq') {
    url = 'https://api.groq.com/openai/v1/chat/completions';
    headers.Authorization = `Bearer ${env.GROQ_API_KEY.trim()}`;
  } else if (entry.provider === 'openrouter') {
    url = 'https://openrouter.ai/api/v1/chat/completions';
    headers.Authorization = `Bearer ${env.OPENROUTER_API_KEY.trim()}`;
    headers['HTTP-Referer'] = (isConfiguredSecret(env?.OPENROUTER_SITE_URL) ? env.OPENROUTER_SITE_URL.trim() : null) || origin || 'http://localhost:4173';
    headers['X-Title'] = 'Smart Week Planner';
  } else if (entry.provider === 'sambanova') {
    url = 'https://api.sambanova.ai/v1/chat/completions';
    headers.Authorization = `Bearer ${env.SAMBANOVA_API_KEY.trim()}`;
  } else {
    throw new Error(`Unsupported OpenAI-compatible provider: ${entry.provider}`);
  }

  const messages = buildChatMessages(systemPrompt, historyMessages, userContent);

  const makeRequest = async (withResponseFormat) => {
    const payload = {
      model: entry.model,
      temperature: 0,
      max_tokens: 4096,
      messages
    };
    if (withResponseFormat) {
      payload.response_format = { type: 'json_object' };
    }
    const response = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  };

  let { response, data } = await makeRequest(true);
  const errMsg = String(data?.error?.message || '');
  const shouldRetryWithoutFormat =
    !response.ok &&
    response.status === 400 &&
    (errMsg.toLowerCase().includes('response_format') ||
      (entry.provider === 'openrouter' && entry.model.includes('gemma-4')));

  if (shouldRetryWithoutFormat) {
    ({ response, data } = await makeRequest(false));
  }

  if (!response.ok) {
    const err = new Error(data?.error?.message || `${entry.provider} HTTP ${response.status}`);
    err.httpStatus = response.status;
    throw err;
  }

  const content = data?.choices?.[0]?.message?.content;
  if (content && typeof content === 'object') return content;
  return extractJsonFromText(String(content || ''));
}

async function runWithTimeout(promise, ms) {
  let timerId;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const err = new Error(`Request timed out after ${ms}ms`);
      err.name = 'TimeoutError';
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timerId);
  }
}

function parseWorkersAiPayload(out) {
  const raw = out && out.result && out.result.response !== undefined ? out.result.response : out?.response;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw;
  }
  return extractJsonFromText(String(raw ?? ''));
}

async function callWorkersAi(
  entry,
  userContent,
  env,
  fetchFn,
  historyMessages = [],
  timeoutMs = PRIMARY_TIMEOUT_MS,
  systemPrompt = PLANNER_SYSTEM_PROMPT
) {
  const messages = buildChatMessages(systemPrompt, historyMessages, userContent);

  const hasBinding = Boolean(env?.AI && typeof env.AI.run === 'function');
  if (hasBinding) {
    try {
      const out = await runWithTimeout(
        env.AI.run(entry.model, {
          messages,
          max_tokens: 4096,
          response_format: { type: 'json_object' }
        }),
        timeoutMs
      );
      return parseWorkersAiPayload(out);
    } catch (err) {
      const msg = String(err?.message || '').toLowerCase();
      if (err?.name === 'TimeoutError') throw err;
      if (msg.includes('response_format') || msg.includes('json_object') || msg.includes('schema') || msg.includes('invalid')) {
        const out = await runWithTimeout(env.AI.run(entry.model, { messages, max_tokens: 4096 }), timeoutMs);
        return parseWorkersAiPayload(out);
      }
      throw err;
    }
  }

  const accountId = env.CLOUDFLARE_ACCOUNT_ID.trim();
  const apiToken = env.CLOUDFLARE_API_TOKEN.trim();
  const restUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${entry.model}`;

  const makeRestCall = async (withResponseFormat) => {
    const body = withResponseFormat
      ? { messages, max_tokens: 4096, response_format: { type: 'json_object' } }
      : { messages, max_tokens: 4096 };
    const response = await fetchFn(restUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  };

  let { response, data } = await makeRestCall(true);
  const cfErr = String(data?.errors?.[0]?.message || data?.error?.message || '').toLowerCase();
  if (!response.ok && (response.status === 400 || cfErr.includes('response_format') || cfErr.includes('json_object'))) {
    ({ response, data } = await makeRestCall(false));
  }

  if (!response.ok) {
    const err = new Error(data?.errors?.[0]?.message || data?.error?.message || `Workers AI HTTP ${response.status}`);
    err.httpStatus = response.status;
    throw err;
  }

  return parseWorkersAiPayload(data);
}

async function invokeModelEntry(
  entry,
  userContent,
  env,
  origin,
  fetchFn,
  historyMessages = [],
  timeoutMs = PRIMARY_TIMEOUT_MS,
  systemPrompt = PLANNER_SYSTEM_PROMPT
) {
  let result;
  if (entry.provider === 'gemini') {
    result = await callGeminiInteractions(entry, userContent, env, fetchFn, historyMessages, timeoutMs, systemPrompt);
  } else if (entry.provider === 'workers-ai') {
    result = await callWorkersAi(entry, userContent, env, fetchFn, historyMessages, timeoutMs, systemPrompt);
  } else if (entry.provider === 'groq' || entry.provider === 'openrouter' || entry.provider === 'sambanova') {
    result = await callOpenAICompatible(entry, userContent, env, origin, fetchFn, historyMessages, timeoutMs, systemPrompt);
  } else {
    throw new Error(`Unsupported provider: ${entry.provider}`);
  }
  return assertRecognizedLlmPayload(result);
}

async function repairInvalidLlmOutput(
  entry,
  userContent,
  err,
  env,
  origin,
  fetchFn,
  historyMessages,
  remainingBudgetMs,
  deterministicEnvelope,
  prompt,
  context
) {
  const repairStart = Date.now();
  const safeErr = sanitizeErrorText(err?.message || 'invalid JSON', env).slice(0, 200);
  const repairPrompt = `Your previous output could not be parsed (${safeErr}). Return ONLY valid raw JSON matching the planner schema: {"intent":"...","actions":[...]}.`;
  const repairHistory = [
    ...(Array.isArray(historyMessages) ? historyMessages : []),
    { role: 'user', content: userContent }
  ];
  const timeoutMs = Math.min(BACKUP_TIMEOUT_MS, remainingBudgetMs);

  try {
    const llmJson = await invokeModelEntry(
      entry,
      repairPrompt,
      env,
      origin,
      fetchFn,
      repairHistory,
      timeoutMs,
      PLANNER_SYSTEM_PROMPT
    );
    const reconciledRaw = reconcileActionWithRules(llmJson, deterministicEnvelope, prompt, context);
    const reconciled = finalizeGenerativeRandomEnvelope(reconciledRaw, deterministicEnvelope, prompt, context);
    return {
      ok: true,
      reconciled,
      attempt: {
        modelId: entry.id,
        provider: entry.provider,
        status: 'ok',
        reason: null,
        ms: Date.now() - repairStart,
        repair: true
      }
    };
  } catch (repairErr) {
    const reason = classifyProviderError(repairErr, repairErr?.httpStatus || null);
    return {
      ok: false,
      error: repairErr,
      reason,
      attempt: {
        modelId: entry.id,
        provider: entry.provider,
        status: 'error',
        reason,
        ms: Date.now() - repairStart,
        repair: true
      }
    };
  }
}

function buildFallbackWarning(reason, requestedModelId, detail = '', env = {}, timeoutMs = PRIMARY_TIMEOUT_MS) {
  const safeDetail = sanitizeErrorText(detail, env);
  if (reason === 'unknown_model') {
    return `Requested model "${requestedModelId}" is not in the verified free catalog; used local rules instead.`;
  }
  if (reason === 'unconfigured_key') {
    return `No API key/binding configured for ${requestedModelId}; used local deterministic rules instead.`;
  }
  if (reason === 'rate_limited') {
    return `Free provider rate limit reached (${requestedModelId}); fell back to local rules.`;
  }
  if (reason === 'timeout') {
    const timeoutSeconds = Math.max(1, Math.round((Number(timeoutMs) || PRIMARY_TIMEOUT_MS) / 1000));
    return `Upstream AI provider timed out after ${timeoutSeconds}s (${requestedModelId}); fell back to local rules.`;
  }
  if (reason === 'invalid_json') {
    return `Upstream AI returned malformed output (${requestedModelId}); fell back to local rules.`;
  }
  return `Upstream AI unavailable (${safeDetail || requestedModelId}); fell back to local rules.`;
}

function buildBackupCloudCandidates(primaryEntry, configStatus) {
  const candidateIds = [];
  if (primaryEntry.provider === 'openrouter') {
    candidateIds.push('openrouter/openrouter/free', 'openrouter/baidu/ernie-5.5-flash-preview:free');
  }
  candidateIds.push(
    'groq/openai/gpt-oss-20b',
    'gemini/gemini-3.5-flash-lite',
    'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    'workers-ai/@cf/meta/llama-3.1-8b-instruct-fast',
    'openrouter/openrouter/free',
    'sambanova/gpt-oss-120b'
  );

  const seen = new Set([primaryEntry.id, 'local/rules']);
  const backups = [];
  for (const id of candidateIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const candidate = CATALOG_BY_ID.get(id);
    if (!candidate || !configStatus[candidate.provider]) continue;
    // Within OpenRouter we already added openrouter/free + ernie; avoid redundant non-same-provider exclusion
    backups.push(candidate);
  }
  return backups;
}

function buildAutoCascadeEntries(configStatus) {
  const orderedIds = [
    ...AUTO_CASCADE_ORDER.filter((id) => id !== 'local/rules'),
    'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    'openrouter/baidu/ernie-5.5-flash-preview:free'
  ];
  const seen = new Set();
  const entries = [];
  for (const id of orderedIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const entry = CATALOG_BY_ID.get(id);
    if (entry && configStatus[entry.provider]) entries.push(entry);
  }
  return entries;
}

function resolveSafeFallbackEnvelope(deterministicEnvelope, context) {
  if (
    context?.activeProposal?.kind === 'batch'
    && deterministicEnvelope?.intent === 'create'
    && Array.isArray(deterministicEnvelope.events)
    && deterministicEnvelope.events.length === 1
    && deterministicEnvelope.events[0]?.clarificationNeeded
  ) {
    const msg = "I couldn't apply that refinement to your open batch proposal automatically — your previous batch preview is still intact below. You can click a suggestion or restate the full constraint (e.g., counts, duration range, and days).";
    const suggestions = [
      'Generate 3 random event types, 10x each, 15-45m, skip Friday',
      'Add the open batch as-is'
    ];
    const safeReply = buildEnvelopeFromActions([{ type: 'reply', message: msg, suggestions }], 'reply');
    safeReply.compilerNotes = ['Preserved open batch proposal instead of rendering broken fallback create card'];
    return safeReply;
  }
  return deterministicEnvelope;
}

function buildCloudSwitchWarning(primaryEntry, primaryReason, backupEntry) {
  const reasonLabel = primaryReason === 'rate_limited'
    ? 'hit a free-tier rate limit'
    : primaryReason === 'timeout'
      ? 'timed out'
      : 'was temporarily unavailable';
  return `${primaryEntry.label} ${reasonLabel} — automatically switched to ${backupEntry.label}.`;
}

function sanitizeTasksContext(rawTasks) {
  if (!Array.isArray(rawTasks)) return [];
  const out = [];
  for (let i = 0; i < rawTasks.length && out.length < 50; i++) {
    const t = rawTasks[i];
    if (!t || typeof t !== 'object') continue;
    const title = typeof t.title === 'string' ? t.title.trim().slice(0, 200) : '';
    if (!title) continue;
    const rawDur = coercePositiveInt(t.durationMinutes);
    out.push({
      id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `task-${out.length + 1}`,
      title,
      durationMinutes: rawDur ? Math.max(15, Math.round(rawDur / 15) * 15) : 60,
      category: coerceCategory(t.category) || 'study',
      done: Boolean(t.done),
      scheduledEventId: typeof t.scheduledEventId === 'string' && t.scheduledEventId.trim() ? t.scheduledEventId.trim() : null
    });
  }
  return out;
}

function sanitizeConversationHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .filter((turn) => turn && typeof turn === 'object' && (turn.role === 'user' || turn.role === 'assistant'))
    .map((turn) => ({
      role: turn.role,
      content: typeof turn.content === 'string' ? turn.content.trim().slice(0, 400) : ''
    }))
    .filter((turn) => turn.content.length > 0)
    .slice(-8);
}

function sanitizeActiveProposal(rawProposal) {
  if (!rawProposal || typeof rawProposal !== 'object') return null;
  if (!VALID_PROPOSAL_KINDS.has(rawProposal.kind)) return null;
  if (typeof rawProposal.summary !== 'string') return null;
  const summary = rawProposal.summary.trim().slice(0, 1200);
  if (!summary) return null;
  return {
    kind: rawProposal.kind,
    summary
  };
}

export async function executeParseRequest(body, env = {}, origin = 'http://localhost:4173', options = {}) {
  const startedAt = Date.now();
  const fetchFn = options.fetchImpl || globalThis.fetch;
  const totalBudgetMs = Number.isFinite(Number(options.totalBudgetMs)) && Number(options.totalBudgetMs) > 0
    ? Number(options.totalBudgetMs)
    : TOTAL_REQUEST_BUDGET_MS;
  const getRemainingBudgetMs = () => totalBudgetMs - (Date.now() - startedAt);
  const attempts = [];

  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const conversationHistory = sanitizeConversationHistory(body?.conversationHistory);
  const activeProposal = sanitizeActiveProposal(body?.activeProposal);
  const tasksContext = sanitizeTasksContext(body?.tasksContext);

  const context = {
    currentDate: typeof body?.currentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.currentDate)
      ? body.currentDate
      : new Date().toISOString().slice(0, 10),
    weekStart: typeof body?.weekStart === 'string' ? body.weekStart : null,
    timezone: typeof body?.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : 'UTC',
    startHour: Number.isFinite(Number(body?.startHour)) ? Number(body.startHour) : 8,
    endHour: Number.isFinite(Number(body?.endHour)) ? Number(body.endHour) : 20,
    scheduleContext: Array.isArray(body?.scheduleContext) ? body.scheduleContext.slice(0, 120) : [],
    savedEventsContext: Array.isArray(body?.savedEventsContext) ? body.savedEventsContext.slice(0, 150) : [],
    tasksContext,
    conversationHistory,
    activeProposal
  };

  const deterministicCmd = parsePlannerCommand(prompt, context);
  const deterministicEnvelope = toDeterministicEnvelope(deterministicCmd, prompt, context);

  // Also ensure deleteCommand has context-aware baseline fallback if needed
  if (deterministicEnvelope.intent === 'delete' && deterministicEnvelope.deleteCommand && !deterministicEnvelope.deleteCommand.targets?.length && !deterministicEnvelope.deleteCommand.question) {
    const dc = parseDeleteCommand(prompt, context);
    if (dc) deterministicEnvelope.deleteCommand = dc;
  }

  const rawRequested = typeof body?.modelId === 'string' && body.modelId.trim()
    ? body.modelId.trim()
    : (cleanEnvModelOverride(env?.DEFAULT_AI_MODEL, null) || 'auto');

  const configStatus = getProviderConfigStatus(env);

  // Explicit local/rules
  if (rawRequested === 'local/rules') {
    attempts.push({
      modelId: 'local/rules',
      provider: 'local',
      status: 'ok',
      reason: null,
      ms: Date.now() - startedAt
    });
    return {
      ...deterministicEnvelope,
      source: 'local-rules',
      modelId: 'local/rules',
      provider: 'local',
      latencyMs: Date.now() - startedAt,
      fallbackUsed: false,
      fallbackReason: null,
      warning: null,
      attempts,
      compilerNotes: Array.isArray(deterministicEnvelope.compilerNotes) ? deterministicEnvelope.compilerNotes : []
    };
  }

  // Explicit non-auto model validation against FREE_MODEL_CATALOG
  if (rawRequested !== 'auto') {
    const entry = CATALOG_BY_ID.get(rawRequested);
    if (!entry || entry.freeOnly !== true) {
      attempts.push({
        modelId: rawRequested,
        provider: 'unknown',
        status: 'skipped',
        reason: 'unknown_model',
        ms: 0
      });
      attempts.push({
        modelId: 'local/rules',
        provider: 'local',
        status: 'ok',
        reason: null,
        ms: Date.now() - startedAt
      });
      return {
        ...deterministicEnvelope,
        source: 'local-rules',
        modelId: 'local/rules',
        provider: 'local',
        latencyMs: Date.now() - startedAt,
        fallbackUsed: true,
        fallbackReason: 'unknown_model',
        warning: buildFallbackWarning('unknown_model', rawRequested, '', env),
        attempts,
        compilerNotes: Array.isArray(deterministicEnvelope.compilerNotes) ? deterministicEnvelope.compilerNotes : []
      };
    }

    if (!configStatus[entry.provider]) {
      attempts.push({
        modelId: entry.id,
        provider: entry.provider,
        status: 'skipped',
        reason: 'unconfigured_key',
        ms: 0
      });
      attempts.push({
        modelId: 'local/rules',
        provider: 'local',
        status: 'ok',
        reason: null,
        ms: Date.now() - startedAt
      });
      const safeFallbackEnv = resolveSafeFallbackEnvelope(deterministicEnvelope, context);
      return {
        ...safeFallbackEnv,
        source: 'local-rules',
        modelId: 'local/rules',
        provider: 'local',
        latencyMs: Date.now() - startedAt,
        fallbackUsed: true,
        fallbackReason: 'unconfigured_key',
        warning: buildFallbackWarning('unconfigured_key', entry.id, '', env),
        attempts,
        compilerNotes: Array.isArray(safeFallbackEnv.compilerNotes) ? safeFallbackEnv.compilerNotes : []
      };
    }

    const userContent = buildUserContextPayload(prompt, context);
    const primaryStart = Date.now();
    const primaryTimeout = Math.max(1000, Math.min(PRIMARY_TIMEOUT_MS, getRemainingBudgetMs()));
    try {
      const llmJson = await invokeModelEntry(
        entry,
        userContent,
        env,
        origin,
        fetchFn,
        conversationHistory,
        primaryTimeout,
        PLANNER_SYSTEM_PROMPT
      );
      const reconciledRaw = reconcileActionWithRules(llmJson, deterministicEnvelope, prompt, context);
      const reconciled = finalizeGenerativeRandomEnvelope(reconciledRaw, deterministicEnvelope, prompt, context);
      attempts.push({
        modelId: entry.id,
        provider: entry.provider,
        status: 'ok',
        reason: null,
        ms: Date.now() - primaryStart
      });
      return {
        ...reconciled,
        source: PROVIDER_SOURCE_MAP[entry.provider],
        modelId: entry.id,
        provider: entry.provider,
        latencyMs: Date.now() - startedAt,
        fallbackUsed: false,
        fallbackReason: null,
        warning: null,
        attempts,
        compilerNotes: Array.isArray(reconciled.compilerNotes) ? reconciled.compilerNotes : []
      };
    } catch (primaryErr) {
      const primaryReason = classifyProviderError(primaryErr, primaryErr?.httpStatus || null);
      attempts.push({
        modelId: entry.id,
        provider: entry.provider,
        status: 'error',
        reason: primaryReason,
        ms: Date.now() - primaryStart
      });

      const remAfterPrimary = getRemainingBudgetMs();
      if (primaryReason === 'invalid_json' && remAfterPrimary >= 3000) {
        const repairRes = await repairInvalidLlmOutput(
          entry,
          userContent,
          primaryErr,
          env,
          origin,
          fetchFn,
          conversationHistory,
          remAfterPrimary,
          deterministicEnvelope,
          prompt,
          context
        );
        attempts.push(repairRes.attempt);
        if (repairRes.ok) {
          return {
            ...repairRes.reconciled,
            source: PROVIDER_SOURCE_MAP[entry.provider],
            modelId: entry.id,
            provider: entry.provider,
            latencyMs: Date.now() - startedAt,
            fallbackUsed: false,
            fallbackReason: null,
            warning: null,
            attempts,
            compilerNotes: Array.isArray(repairRes.reconciled.compilerNotes) ? repairRes.reconciled.compilerNotes : []
          };
        }
      }

      const backupEntries = buildBackupCloudCandidates(entry, configStatus);
      for (const backupEntry of backupEntries) {
        const rem = getRemainingBudgetMs();
        if (rem < 1000) {
          attempts.push({
            modelId: backupEntry.id,
            provider: backupEntry.provider,
            status: 'skipped',
            reason: 'timeout',
            ms: 0
          });
          break;
        }
        const hopStart = Date.now();
        const hopTimeout = Math.min(BACKUP_TIMEOUT_MS, rem);
        try {
          const llmJson = await invokeModelEntry(
            backupEntry,
            userContent,
            env,
            origin,
            fetchFn,
            conversationHistory,
            hopTimeout,
            PLANNER_SYSTEM_PROMPT
          );
          const reconciledRaw = reconcileActionWithRules(llmJson, deterministicEnvelope, prompt, context);
          const reconciled = finalizeGenerativeRandomEnvelope(reconciledRaw, deterministicEnvelope, prompt, context);
          attempts.push({
            modelId: backupEntry.id,
            provider: backupEntry.provider,
            status: 'ok',
            reason: null,
            ms: Date.now() - hopStart
          });
          return {
            ...reconciled,
            source: PROVIDER_SOURCE_MAP[backupEntry.provider],
            modelId: backupEntry.id,
            provider: backupEntry.provider,
            latencyMs: Date.now() - startedAt,
            fallbackUsed: true,
            fallbackReason: primaryReason,
            warning: buildCloudSwitchWarning(entry, primaryReason, backupEntry),
            attempts,
            compilerNotes: Array.isArray(reconciled.compilerNotes) ? reconciled.compilerNotes : []
          };
        } catch (hopErr) {
          attempts.push({
            modelId: backupEntry.id,
            provider: backupEntry.provider,
            status: 'error',
            reason: classifyProviderError(hopErr, hopErr?.httpStatus || null),
            ms: Date.now() - hopStart
          });
        }
      }

      attempts.push({
        modelId: 'local/rules',
        provider: 'local',
        status: 'ok',
        reason: null,
        ms: 0
      });
      const safeFallbackEnv = resolveSafeFallbackEnvelope(deterministicEnvelope, context);
      return {
        ...safeFallbackEnv,
        source: 'local-rules',
        modelId: 'local/rules',
        provider: 'local',
        latencyMs: Date.now() - startedAt,
        fallbackUsed: true,
        fallbackReason: primaryReason,
        warning: buildFallbackWarning(primaryReason, entry.id, primaryErr?.message, env, primaryTimeout),
        attempts,
        compilerNotes: Array.isArray(safeFallbackEnv.compilerNotes) ? safeFallbackEnv.compilerNotes : []
      };
    }
  }

  // "auto" cascade across configured free cloud providers
  const configuredCascade = buildAutoCascadeEntries(configStatus);

  if (!configuredCascade.length) {
    attempts.push({
      modelId: 'local/rules',
      provider: 'local',
      status: 'ok',
      reason: 'unconfigured_key',
      ms: Date.now() - startedAt
    });
    return {
      ...deterministicEnvelope,
      source: 'local-rules',
      modelId: 'local/rules',
      provider: 'local',
      latencyMs: Date.now() - startedAt,
      fallbackUsed: true,
      fallbackReason: 'unconfigured_key',
      warning: 'No cloud AI keys configured; running offline local rules.',
      attempts,
      compilerNotes: Array.isArray(deterministicEnvelope.compilerNotes) ? deterministicEnvelope.compilerNotes : []
    };
  }

  const userContent = buildUserContextPayload(prompt, context);
  let lastReason = 'provider_error';
  let lastDetail = '';
  let lastModelId = configuredCascade[0].id;
  let lastTimeoutMs = PRIMARY_TIMEOUT_MS;

  for (let i = 0; i < configuredCascade.length; i++) {
    const entry = configuredCascade[i];
    const isPrimary = i === 0;
    const rem = getRemainingBudgetMs();
    if (!isPrimary && rem < 1000) {
      attempts.push({
        modelId: entry.id,
        provider: entry.provider,
        status: 'skipped',
        reason: 'timeout',
        ms: 0
      });
      break;
    }
    const callTimeout = isPrimary
      ? Math.max(1000, Math.min(PRIMARY_TIMEOUT_MS, rem))
      : Math.min(BACKUP_TIMEOUT_MS, rem);
    lastModelId = entry.id;
    lastTimeoutMs = callTimeout;
    const hopStart = Date.now();
    try {
      const llmJson = await invokeModelEntry(
        entry,
        userContent,
        env,
        origin,
        fetchFn,
        conversationHistory,
        callTimeout,
        PLANNER_SYSTEM_PROMPT
      );
      const reconciledRaw = reconcileActionWithRules(llmJson, deterministicEnvelope, prompt, context);
      const reconciled = finalizeGenerativeRandomEnvelope(reconciledRaw, deterministicEnvelope, prompt, context);
      attempts.push({
        modelId: entry.id,
        provider: entry.provider,
        status: 'ok',
        reason: null,
        ms: Date.now() - hopStart
      });
      return {
        ...reconciled,
        source: PROVIDER_SOURCE_MAP[entry.provider],
        modelId: entry.id,
        provider: entry.provider,
        latencyMs: Date.now() - startedAt,
        fallbackUsed: false,
        fallbackReason: null,
        warning: null,
        attempts,
        compilerNotes: Array.isArray(reconciled.compilerNotes) ? reconciled.compilerNotes : []
      };
    } catch (err) {
      const reason = classifyProviderError(err, err?.httpStatus || null);
      attempts.push({
        modelId: entry.id,
        provider: entry.provider,
        status: 'error',
        reason,
        ms: Date.now() - hopStart
      });
      lastReason = reason;
      lastDetail = err?.message || '';

      const remAfterPrimary = getRemainingBudgetMs();
      if (isPrimary && reason === 'invalid_json' && remAfterPrimary >= 3000) {
        const repairRes = await repairInvalidLlmOutput(
          entry,
          userContent,
          err,
          env,
          origin,
          fetchFn,
          conversationHistory,
          remAfterPrimary,
          deterministicEnvelope,
          prompt,
          context
        );
        attempts.push(repairRes.attempt);
        if (repairRes.ok) {
          return {
            ...repairRes.reconciled,
            source: PROVIDER_SOURCE_MAP[entry.provider],
            modelId: entry.id,
            provider: entry.provider,
            latencyMs: Date.now() - startedAt,
            fallbackUsed: false,
            fallbackReason: null,
            warning: null,
            attempts,
            compilerNotes: Array.isArray(repairRes.reconciled.compilerNotes) ? repairRes.reconciled.compilerNotes : []
          };
        }
        lastReason = repairRes.reason;
        lastDetail = repairRes.error?.message || lastDetail;
      }
    }
  }

  attempts.push({
    modelId: 'local/rules',
    provider: 'local',
    status: 'ok',
    reason: null,
    ms: 0
  });
  const safeAutoFallbackEnv = resolveSafeFallbackEnvelope(deterministicEnvelope, context);
  return {
    ...safeAutoFallbackEnv,
    source: 'local-rules',
    modelId: 'local/rules',
    provider: 'local',
    latencyMs: Date.now() - startedAt,
    fallbackUsed: true,
    fallbackReason: lastReason,
    warning: buildFallbackWarning(lastReason, lastModelId, lastDetail, env, lastTimeoutMs),
    attempts,
    compilerNotes: Array.isArray(safeAutoFallbackEnv.compilerNotes) ? safeAutoFallbackEnv.compilerNotes : []
  };
}

export { matchEventsForDeleteCommand };
