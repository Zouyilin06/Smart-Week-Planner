import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  AUTO_CASCADE_ORDER,
  BACKUP_TIMEOUT_MS,
  FREE_MODEL_CATALOG,
  PRIMARY_TIMEOUT_MS,
  PROVIDER_TIMEOUT_MS,
  TOTAL_REQUEST_BUDGET_MS,
  buildEnvelopeFromActions,
  cleanEnvModelOverride,
  executeParseRequest,
  extractJsonFromText,
  getModelsCatalogResponse,
  getProviderConfigStatus,
  isPlaceholderSecret,
  reconcileActionWithRules,
  sanitizeErrorText
} from '../ai-providers.mjs';
import { matchEventsForDeleteCommand } from '../parser.mjs';
import { onRequestGet as cfModelsGet } from '../functions/api/models.js';
import { onRequestPost as cfParsePost } from '../functions/api/parse.js';
import worker from '../worker.mjs';
import { handleHttpRequest, isBlockedStaticPath, loadEnvFile } from '../server.mjs';

const require = createRequire(import.meta.url);

function makeMockRes() {
  const headers = {};
  let body = '';
  const res = {
    statusCode: 200,
    setHeader(name, val) {
      headers[String(name).toLowerCase()] = val;
    },
    getHeader(name) {
      return headers[String(name).toLowerCase()];
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(payload);
      return res;
    },
    end(chunk = '') {
      body += String(chunk);
      return res;
    },
    getHeaders() {
      return headers;
    },
    getBody() {
      return body;
    }
  };
  return res;
}

test('FREE_MODEL_CATALOG has 14 verified freeOnly entries and strict allowlist enforcement', () => {
  assert.equal(FREE_MODEL_CATALOG.length, 14);
  for (const entry of FREE_MODEL_CATALOG) {
    assert.equal(entry.freeOnly, true, `Expected freeOnly: true on ${entry.id}`);
  }

  assert.equal(cleanEnvModelOverride('auto', null), 'auto');
  assert.equal(cleanEnvModelOverride('groq/openai/gpt-oss-20b', null), 'groq/openai/gpt-oss-20b');
  assert.equal(cleanEnvModelOverride('openai/gpt-4o', null), null);
  assert.equal(cleanEnvModelOverride('anthropic/claude-sonnet-4', null), null);
  assert.equal(cleanEnvModelOverride('"baidu/ernie-5.5-flash-preview:free"\n', 'openrouter'), 'openrouter/baidu/ernie-5.5-flash-preview:free');
  assert.equal(cleanEnvModelOverride('openai/gpt-4o', 'openrouter'), null);
});

test('placeholder secrets are rejected as configured: false and zero secret leakage in /api/models', async () => {
  assert.equal(isPlaceholderSecret(''), true);
  assert.equal(isPlaceholderSecret('your_gemini_api_key_here'), true);
  assert.equal(isPlaceholderSecret('changeme'), true);
  assert.equal(isPlaceholderSecret('<API_KEY>'), true);
  assert.equal(isPlaceholderSecret('sk-or-v1-real-secret-99999'), false);

  const fakeEnv = {
    GEMINI_API_KEY: 'your_gemini_api_key_here',
    GROQ_API_KEY: 'gsk_supersecret_groq_value_123456',
    OPENROUTER_API_KEY: 'sk-or-v1-supersecret_or_value_654321',
    SAMBANOVA_API_KEY: 'changeme',
    CLOUDFLARE_ACCOUNT_ID: 'your_cloudflare_account_id_here',
    CLOUDFLARE_API_TOKEN: 'cf_token_without_account'
  };

  const catalog = getModelsCatalogResponse(fakeEnv);
  assert.equal(catalog.defaultModelId, 'auto');
  assert.equal(catalog.resolvedAutoModelId, 'groq/openai/gpt-oss-20b');
  assert.equal(catalog.providers.gemini.configured, false);
  assert.equal(catalog.providers.groq.configured, true);
  assert.equal(catalog.providers.openrouter.configured, true);
  assert.equal(catalog.providers.sambanova.configured, false);
  assert.equal(catalog.providers['workers-ai'].configured, false);
  assert.equal(catalog.providers.local.configured, true);

  for (const p of Object.values(catalog.providers)) {
    assert.equal(typeof p.configured, 'boolean');
  }
  for (const m of catalog.models) {
    assert.equal(typeof m.configured, 'boolean');
    assert.equal(m.freeOnly, true);
  }

  const serialized = JSON.stringify(catalog);
  assert.equal(serialized.includes('gsk_supersecret'), false);
  assert.equal(serialized.includes('sk-or-v1-supersecret'), false);
  assert.equal(serialized.includes('cf_token_without_account'), false);

  const cfRes = await cfModelsGet({ env: fakeEnv });
  assert.equal(cfRes.status, 200);
  assert.equal(cfRes.headers.get('Cache-Control'), 'no-store');
  const cfJson = await cfRes.json();
  assert.equal(cfJson.providers.groq.configured, true);
});

test('workers-ai requires AI binding or BOTH CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN', () => {
  assert.equal(getProviderConfigStatus({}).local, true);
  assert.equal(getProviderConfigStatus({})['workers-ai'], false);
  assert.equal(getProviderConfigStatus({ CLOUDFLARE_ACCOUNT_ID: 'acc-123' })['workers-ai'], false);
  assert.equal(getProviderConfigStatus({ CLOUDFLARE_API_TOKEN: 'tok-123' })['workers-ai'], false);
  assert.equal(
    getProviderConfigStatus({ CLOUDFLARE_ACCOUNT_ID: 'acc-123', CLOUDFLARE_API_TOKEN: 'tok-123' })['workers-ai'],
    true
  );
  assert.equal(getProviderConfigStatus({ AI: { run: async () => ({}) } })['workers-ai'], true);
});

test('unknown or paid modelId falls back cleanly with unknown_model', async () => {
  const res = await executeParseRequest(
    { prompt: 'Gym Monday at 6pm for 1h', modelId: 'openai/gpt-4o', currentDate: '2026-12-06' },
    { GROQ_API_KEY: 'gsk_valid_key_123' },
    'http://localhost:4173'
  );
  assert.equal(res.source, 'local-rules');
  assert.equal(res.fallbackUsed, true);
  assert.equal(res.fallbackReason, 'unknown_model');
  assert.equal(res.intent, 'create');
  assert.equal(res.event.title, 'Gym');
});

test('extractJsonFromText strips <think> tags (closed & unclosed), fences, and extracts balanced {...}', () => {
  const withThink = `<think>Let me parse { "fake": 1 } carefully</think>\n\`\`\`json\n{"intent":"create","actions":[{"type":"create","items":[{"title":"Café {Book}"}]}]}\n\`\`\`\nDone.`;
  const parsed = extractJsonFromText(withThink);
  assert.equal(parsed.intent, 'create');
  assert.equal(parsed.actions[0].items[0].title, 'Café {Book}');

  const unclosedThink = `<think>started reasoning without closing...`;
  assert.throws(() => extractJsonFromText(unclosedThink));

  // Bug 4a: prose containing `{...}` before the actual JSON object
  const proseBeforeJson = 'Here is the {schedule} you requested:\n{"intent":"create","actions":[{"type":"create","items":[]}]}';
  const extractedAfterProse = extractJsonFromText(proseBeforeJson);
  assert.equal(extractedAfterProse.intent, 'create');
  assert.deepEqual(extractedAfterProse.actions, [{ type: 'create', items: [] }]);

  // Also handle unbalanced `{` or JSON array before the actual JSON object
  const unbalancedProseBeforeJson = 'Note {broken and [1,2] before {"intent":"query","actions":[{"type":"query","queryType":"agenda","answer":"Clear"}]}';
  const extractedAfterUnbalanced = extractJsonFromText(unbalancedProseBeforeJson);
  assert.equal(extractedAfterUnbalanced.intent, 'query');
});

test('Gemini Interactions API sends Api-Revision 2026-05-20, store:false, thinking_level:low on 4-hydrogen, and reads steps & outputs', async () => {
  const calls = [];
  const fetchMock = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    if (calls.length === 1) {
      // Response using steps (ignoring thought step)
      return new Response(JSON.stringify({
        steps: [
          { type: 'thought', content: [{ type: 'text', text: '{"wrong":true}' }] },
          {
            type: 'model_output',
            content: [{
              type: 'text',
              text: JSON.stringify({
                intent: 'create',
                actions: [{
                  type: 'create',
                  items: [{ title: 'Lunch', dayOfWeek: 4, startTime: '12:00', durationMinutes: 60, category: 'personal' }]
                }]
              })
            }]
          }
        ]
      }), { status: 200 });
    }
    // Fallback response using legacy outputs
    return new Response(JSON.stringify({
      outputs: [{
        type: 'text',
        text: JSON.stringify({
          intent: 'create',
          actions: [{
            type: 'create',
            items: [{ title: 'Deep study', dayOfWeek: 0, startTime: '09:00', durationMinutes: 90, category: 'study' }]
          }]
        })
      }]
    }), { status: 200 });
  };

  const res1 = await executeParseRequest(
    { prompt: 'Lunch at noon on Friday for 1h', modelId: 'gemini/gemini-4-hydrogen', currentDate: '2026-12-06' },
    { GEMINI_API_KEY: 'AIzaValidTestKey123' },
    'http://localhost:4173',
    { fetchImpl: fetchMock }
  );

  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(calls[0].headers['Api-Revision'], '2026-05-20');
  assert.equal(calls[0].headers['x-goog-api-key'], 'AIzaValidTestKey123');
  assert.equal(calls[0].body.store, false);
  assert.equal(calls[0].body.temperature, undefined);
  assert.equal(calls[0].body.response_format.type, 'text');
  assert.equal(calls[0].body.response_format.mime_type, 'application/json');
  assert.deepEqual(calls[0].body.generation_config, { thinking_level: 'low' });
  assert.equal(res1.source, 'gemini+rules');
  assert.equal(res1.event.startTime, '12:00');
  assert.equal(res1.event.clarificationNeeded, false);

  const res2 = await executeParseRequest(
    { prompt: 'Deep study Monday 9am for ninety minutes', modelId: 'gemini/gemini-3.5-flash-lite', currentDate: '2026-12-06' },
    { GEMINI_API_KEY: 'AIzaValidTestKey123' },
    'http://localhost:4173',
    { fetchImpl: fetchMock }
  );
  assert.equal(calls[1].body.generation_config, undefined);
  assert.equal(res2.source, 'gemini+rules');
  assert.equal(res2.event.durationMinutes, 90);
});

test('Workers AI handles object and string out.response, retries without response_format, and supports REST fallback', async () => {
  let runCount = 0;
  const aiBindingObject = {
    async run(model, input) {
      runCount += 1;
      if (runCount === 1) {
        assert.ok(input.response_format);
        throw new Error('response_format json_object is not supported');
      }
      assert.equal(input.response_format, undefined);
      // Return parsed JS object directly
      return {
        response: {
          intent: 'create',
          actions: [{
            type: 'create',
            items: [{ title: 'Team standup', dayOfWeek: 1, startTime: '10:00', durationMinutes: 30, category: 'work' }]
          }]
        }
      };
    }
  };

  const resObj = await executeParseRequest(
    { prompt: 'Team standup Tuesday 10am for 30m', modelId: 'workers-ai/@cf/meta/llama-3.1-8b-instruct-fast', currentDate: '2026-12-06' },
    { AI: aiBindingObject },
    'http://localhost:4173'
  );
  assert.equal(runCount, 2);
  assert.equal(resObj.source, 'workers-ai+rules');
  assert.equal(resObj.event.title, 'Team standup');

  const aiBindingString = {
    async run() {
      return {
        response: '{"intent":"create","actions":[{"type":"create","items":[{"title":"Yoga","dayOfWeek":4,"startTime":"18:00","durationMinutes":60,"category":"exercise"}]}]}'
      };
    }
  };

  const resStr = await executeParseRequest(
    { prompt: 'Yoga Friday 6pm for 1h', modelId: 'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast', currentDate: '2026-12-06' },
    { AI: aiBindingString },
    'http://localhost:4173'
  );
  assert.equal(resStr.source, 'workers-ai+rules');
  assert.equal(resStr.event.title, 'Yoga');

  // REST fallback in Node when CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN are set
  let restUrlSeen = '';
  const resRest = await executeParseRequest(
    { prompt: 'Yoga Friday 6pm for 1h', modelId: 'workers-ai/@cf/meta/llama-3.1-8b-instruct-fast', currentDate: '2026-12-06' },
    { CLOUDFLARE_ACCOUNT_ID: 'acc-999', CLOUDFLARE_API_TOKEN: 'tok-999' },
    'http://localhost:4173',
    {
      fetchImpl: async (url) => {
        restUrlSeen = url;
        return new Response(JSON.stringify({
          success: true,
          result: {
            response: {
              intent: 'create',
              actions: [{
                type: 'create',
                items: [{ title: 'Yoga', dayOfWeek: 4, startTime: '18:00', durationMinutes: 60, category: 'exercise' }]
              }]
            }
          }
        }), { status: 200 });
      }
    }
  );
  assert.match(restUrlSeen, /accounts\/acc-999\/ai\/run\/@cf\/meta\/llama-3\.1-8b-instruct-fast/);
  assert.equal(resRest.source, 'workers-ai+rules');
});

test('OpenRouter Gemma 4 retries once without response_format on 400 error', async () => {
  const payloads = [];
  const res = await executeParseRequest(
    { prompt: 'Study math Wednesday 2pm for 1h', modelId: 'openrouter/google/gemma-4-26b-a4b-it:free', currentDate: '2026-12-06' },
    { OPENROUTER_API_KEY: 'sk-or-v1-valid-123' },
    'http://localhost:4173',
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        payloads.push(body);
        if (payloads.length === 1) {
          return new Response(JSON.stringify({ error: { message: 'Provider returned error: response_format is unsupported' } }), { status: 400 });
        }
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: '{"intent":"create","actions":[{"type":"create","items":[{"title":"Study math","dayOfWeek":2,"startTime":"14:00","durationMinutes":60,"category":"study"}]}]}'
            }
          }]
        }), { status: 200 });
      }
    }
  );

  assert.equal(payloads.length, 2);
  assert.ok(payloads[0].response_format);
  assert.equal(payloads[1].response_format, undefined);
  assert.equal(res.source, 'openrouter+rules');
  assert.equal(res.event.title, 'Study math');
});

test('auto mode cascades across configured providers on 429 and timeout, then falls back 200 OK to local-rules', async () => {
  const attempted = [];
  const fetchCascade = async (url) => {
    attempted.push(url);
    if (url.includes('api.groq.com')) {
      return new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), { status: 429 });
    }
    if (url.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({
        steps: [{
          type: 'model_output',
          content: [{
            type: 'text',
            text: '{"intent":"create","actions":[{"type":"create","items":[{"title":"Coffee chat","dayOfWeek":1,"startTime":"15:00","durationMinutes":45,"category":"personal"}]}]}'
          }]
        }]
      }), { status: 200 });
    }
    throw new Error('Unexpected provider');
  };

  const cascaded = await executeParseRequest(
    { prompt: 'Coffee chat Tuesday 3pm for 45m', modelId: 'auto', currentDate: '2026-12-06' },
    { GROQ_API_KEY: 'gsk_key', GEMINI_API_KEY: 'AIzaKey', OPENROUTER_API_KEY: 'sk-or-key' },
    'http://localhost:4173',
    { fetchImpl: fetchCascade }
  );
  assert.equal(attempted.length, 2);
  assert.match(attempted[0], /api\.groq\.com/);
  assert.match(attempted[1], /generativelanguage\.googleapis\.com/);
  assert.equal(cascaded.source, 'gemini+rules');
  assert.equal(cascaded.modelId, 'gemini/gemini-3.5-flash-lite');
  assert.equal(cascaded.fallbackUsed, false);

  // All providers fail -> graceful local-rules fallback
  const fetchAllFail = async (url) => {
    if (url.includes('api.groq.com')) {
      const err = new Error('The operation timed out');
      err.name = 'TimeoutError';
      throw err;
    }
    return new Response(JSON.stringify({ error: { message: '429' } }), { status: 429 });
  };

  const degraded = await executeParseRequest(
    { prompt: 'Gym Thursday at 5:30pm for 1h', modelId: 'auto', currentDate: '2026-12-06' },
    { GROQ_API_KEY: 'gsk_key', GEMINI_API_KEY: 'AIzaKey' },
    'http://localhost:4173',
    { fetchImpl: fetchAllFail }
  );
  assert.equal(degraded.source, 'local-rules');
  assert.equal(degraded.modelId, 'local/rules');
  assert.equal(degraded.fallbackUsed, true);
  assert.equal(degraded.fallbackReason, 'rate_limited');
  assert.ok(degraded.warning);
  assert.equal(degraded.event.title, 'Gym');

  // Timeout on explicit model sets fallbackReason: 'timeout'
  const explicitTimeout = await executeParseRequest(
    { prompt: 'Gym Thursday at 5:30pm for 1h', modelId: 'groq/openai/gpt-oss-20b', currentDate: '2026-12-06' },
    { GROQ_API_KEY: 'gsk_key' },
    'http://localhost:4173',
    { fetchImpl: fetchAllFail }
  );
  assert.equal(explicitTimeout.fallbackUsed, true);
  assert.equal(explicitTimeout.fallbackReason, 'timeout');
});

test('non-create intents route through LLM when configured and reconcileActionWithRules grounds updates, deletes, and autofind', async () => {
  const context = {
    currentDate: '2026-12-06',
    startHour: 8,
    endHour: 20,
    scheduleContext: [
      { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.5, repeat: 'Weekly', category: 'classes' },
      { id: 'ev-4', title: 'Gym', day: 3, start: 17.5, duration: 1, repeat: 'Weekly', category: 'exercise' }
    ],
    savedEventsContext: [
      { id: 'ev-9', title: 'Dentist', day: 4, start: 10, duration: 1, repeat: 'Once', category: 'appointments', startDate: '2026-12-18' }
    ]
  };

  // E3: delete intent is NOT bypassed when LLM is configured
  let llmCalled = false;
  const deleteRes = await executeParseRequest(
    { ...context, prompt: 'Delete all gym and study events except Friday', modelId: 'groq/openai/gpt-oss-20b' },
    { GROQ_API_KEY: 'gsk_valid' },
    'http://localhost:4173',
    {
      fetchImpl: async () => {
        llmCalled = true;
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                intent: 'delete',
                actions: [{
                  type: 'delete',
                  deleteCommand: {
                    title: 'gym, study',
                    all: true,
                    excludeDays: ['Friday'],
                    targets: [
                      { title: 'gym', all: true, category: 'exercise' },
                      { title: 'study', all: true, category: 'study' }
                    ]
                  }
                }]
              })
            }
          }]
        }), { status: 200 });
      }
    }
  );
  assert.equal(llmCalled, true);
  assert.equal(deleteRes.intent, 'delete');
  assert.equal(deleteRes.source, 'groq+rules');
  assert.deepEqual(deleteRes.deleteCommand.excludeDays, [4]);
  assert.deepEqual(deleteRes.deleteCommand.targets[0].excludeDays, [4]);

  // Grounding update (including savedEventsContext lookup & string-to-float coercion)
  const reconciledUpdate = reconcileActionWithRules(
    {
      intent: 'update',
      actions: [{
        type: 'update',
        updates: [{
          targetTitle: 'Dentist',
          changes: { dayOfWeek: 'Monday', startTime: '2:30 PM', durationMinutes: 90 }
        }]
      }]
    },
    { intent: 'update', actions: [] },
    'Move Dentist to Monday at 2:30pm for 90m',
    context
  );
  assert.equal(reconciledUpdate.intent, 'update');
  assert.equal(reconciledUpdate.update.targetId, 'ev-9');
  assert.equal(reconciledUpdate.update.before.day, 4);
  assert.equal(reconciledUpdate.update.changes.day, 0);
  assert.equal(reconciledUpdate.update.changes.start, 14.5);
  assert.equal(reconciledUpdate.update.changes.duration, 1.5);

  // Grounding autofind replaces LLM-hallucinated occupied slot (Mon 9:00 conflicts with Math class 9:00-10:30)
  const reconciledAutofind = reconcileActionWithRules(
    {
      intent: 'autofind',
      actions: [{
        type: 'autofind',
        autofind: {
          title: 'Study block',
          durationMinutes: 60,
          preferredDays: [0],
          suggestedSlots: [{ day: 0, start: 9, duration: 1 }]
        }
      }]
    },
    { intent: 'autofind', actions: [] },
    'Find a 1h study block on Monday',
    context
  );
  const slot = reconciledAutofind.autofind.suggestedSlots[0];
  assert.equal(slot.day, 0);
  assert.notEqual(slot.start, 9);
  assert.ok(slot.start < 8.1 || slot.start >= 10.5);

  // E4: never overwrite valid LLM fields with null deterministic regex fields
  const reconciledLunch = reconcileActionWithRules(
    {
      intent: 'create',
      actions: [{
        type: 'create',
        items: [{
          title: 'Lunch',
          dayOfWeek: 4,
          startTime: '12:00',
          durationMinutes: 90,
          category: 'personal'
        }]
      }]
    },
    {
      intent: 'create',
      actions: [{
        type: 'create',
        items: [{
          title: 'Lunch',
          dayOfWeek: 4,
          startTime: null,
          durationMinutes: null,
          recurrence: 'once',
          recurrenceDays: [4],
          category: 'personal',
          clarificationNeeded: true,
          issues: ['start time', 'duration or end time']
        }]
      }]
    },
    'Lunch at noon on Friday for ninety minutes',
    context
  );
  assert.equal(reconciledLunch.event.startTime, '12:00');
  assert.equal(reconciledLunch.event.endTime, '13:30');
  assert.equal(reconciledLunch.event.durationMinutes, 90);
  assert.equal(reconciledLunch.event.clarificationNeeded, false);
  assert.deepEqual(reconciledLunch.event.issues, []);

  // Query free-slots grounding replaces hallucinated occupied slot
  const reconciledQuery = reconcileActionWithRules(
    {
      intent: 'query',
      actions: [{
        type: 'query',
        queryType: 'free-slots',
        answer: 'You are free Monday at 9 AM.',
        suggestedSlots: [{ day: 0, start: 9, duration: 1 }]
      }]
    },
    { intent: 'query', actions: [] },
    'When am I free on Monday?',
    context
  );
  assert.notEqual(reconciledQuery.suggestedSlots[0].start, 9);
});

test('server.mjs blocks dotfiles/server-only files, enforces 405/400/200, and loads .env without overriding', async () => {
  assert.equal(isBlockedStaticPath('/.env'), true);
  assert.equal(isBlockedStaticPath('/.env.example'), true);
  assert.equal(isBlockedStaticPath('/%2eenv'), true);
  assert.equal(isBlockedStaticPath('/.git/config'), true);
  assert.equal(isBlockedStaticPath('/ai-providers.mjs'), true);
  assert.equal(isBlockedStaticPath('/schedule-solver.mjs'), true);
  assert.equal(isBlockedStaticPath('/wrangler.toml'), true);
  assert.equal(isBlockedStaticPath('/package.json'), true);
  assert.equal(isBlockedStaticPath('/server.mjs'), true);
  assert.equal(isBlockedStaticPath('/worker.mjs'), true);
  assert.equal(isBlockedStaticPath('/functions/api/parse.js'), true);
  assert.equal(isBlockedStaticPath('/api/parse.js'), true);
  assert.equal(isBlockedStaticPath('/tests/ai-providers.test.mjs'), true);
  assert.equal(isBlockedStaticPath('/index.html'), false);
  assert.equal(isBlockedStaticPath('/parser.mjs'), false);

  const tmpDir = mkdtempSync(join(tmpdir(), 'swp-env-'));
  try {
    const envPath = join(tmpDir, '.env');
    writeFileSync(envPath, '# comment\nSWP_TEST_ENV_A="hello"\nSWP_TEST_ENV_B=\'world\'\n');
    process.env.SWP_TEST_ENV_B = 'existing';
    loadEnvFile(envPath);
    assert.equal(process.env.SWP_TEST_ENV_A, 'hello');
    assert.equal(process.env.SWP_TEST_ENV_B, 'existing');
  } finally {
    delete process.env.SWP_TEST_ENV_A;
    delete process.env.SWP_TEST_ENV_B;
    rmSync(tmpDir, { recursive: true, force: true });
  }

  // Method not allowed on /api/models
  const res405 = makeMockRes();
  await handleHttpRequest({ method: 'POST', url: '/api/models', headers: { host: 'localhost:4173' } }, res405);
  assert.equal(res405.statusCode, 405);
  assert.equal(res405.getHeader('allow'), 'GET');

  // Blocked dotfile and server-only schedule-solver.mjs
  const res403 = makeMockRes();
  await handleHttpRequest({ method: 'GET', url: '/.env', headers: { host: 'localhost:4173' } }, res403);
  assert.equal(res403.statusCode, 403);

  const resSolver403 = makeMockRes();
  await handleHttpRequest({ method: 'GET', url: '/schedule-solver.mjs', headers: { host: 'localhost:4173' } }, resSolver403);
  assert.equal(resSolver403.statusCode, 403);

  // GET /api/models
  const resModels = makeMockRes();
  await handleHttpRequest({ method: 'GET', url: '/api/models', headers: { host: 'localhost:4173' } }, resModels);
  assert.equal(resModels.statusCode, 200);
  assert.equal(resModels.getHeader('cache-control'), 'no-store');
  const modelsJson = JSON.parse(resModels.getBody());
  assert.equal(modelsJson.models.length, 14);
});

test('worker.mjs and CJS api/models.js + api/parse.js execute cleanly under root type:module', async () => {
  // Worker routing checks
  const w405 = await worker.fetch(new Request('http://localhost/api/models', { method: 'POST' }), {});
  assert.equal(w405.status, 405);
  assert.equal(w405.headers.get('Allow'), 'GET');

  const wModels = await worker.fetch(new Request('http://localhost/api/models', { method: 'GET' }), {});
  assert.equal(wModels.status, 200);
  assert.equal(wModels.headers.get('Cache-Control'), 'no-store');

  const wParse = await worker.fetch(
    new Request('http://localhost/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Study physics Tuesday 3pm for 1h', currentDate: '2026-12-06' })
    }),
    {}
  );
  assert.equal(wParse.status, 200);
  const wParseJson = await wParse.json();
  assert.equal(wParseJson.source, 'local-rules');
  assert.equal(wParseJson.event.title, 'Study physics');

  // CJS handlers via createRequire
  const cjsModels = require('../api/models.js');
  const cjsParse = require('../api/parse.js');

  const m405 = makeMockRes();
  await cjsModels({ method: 'POST', headers: {} }, m405);
  assert.equal(m405.statusCode, 405);

  const m200 = makeMockRes();
  await cjsModels({ method: 'GET', headers: {} }, m200);
  assert.equal(m200.statusCode, 200);
  assert.equal(m200.getHeader('cache-control'), 'no-store');
  assert.equal(JSON.parse(m200.getBody()).models.length, 14);

  const p400 = makeMockRes();
  await cjsParse({ method: 'POST', headers: {}, body: { prompt: '   ' } }, p400);
  assert.equal(p400.statusCode, 400);

  const p200 = makeMockRes();
  await cjsParse(
    { method: 'POST', headers: { host: 'localhost:4173' }, body: { prompt: 'Gym Monday 6pm for 1h', currentDate: '2026-12-06' } },
    p200
  );
  assert.equal(p200.statusCode, 200);
  const parsedBody = JSON.parse(p200.getBody());
  assert.equal(parsedBody.intent, 'create');
  assert.equal(parsedBody.event.title, 'Gym');

  // Ensure AUTO_CASCADE_ORDER matches v2 spec order (llama-3.3-70b promoted ahead of 8b)
  assert.deepEqual(AUTO_CASCADE_ORDER, [
    'groq/openai/gpt-oss-20b',
    'gemini/gemini-3.5-flash-lite',
    'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    'workers-ai/@cf/meta/llama-3.1-8b-instruct-fast',
    'openrouter/openrouter/free',
    'sambanova/gpt-oss-120b',
    'local/rules'
  ]);
  assert.equal(PRIMARY_TIMEOUT_MS, 18000);
  assert.equal(BACKUP_TIMEOUT_MS, 10000);
  assert.equal(TOTAL_REQUEST_BUDGET_MS, 26000);
  assert.equal(PROVIDER_TIMEOUT_MS, 18000);
});

test('buildEnvelopeFromActions and reconcileActionWithRules collapse multi-create actions into create while preserving compound for mixed intents', () => {
  const collapsedEnvelope = buildEnvelopeFromActions([
    { type: 'create', items: [{ title: 'Math', dayOfWeek: 0, startTime: '09:00', durationMinutes: 60 }] },
    { type: 'create', items: [{ title: 'Gym', dayOfWeek: 2, startTime: '18:00', durationMinutes: 60 }] }
  ], 'compound');
  assert.equal(collapsedEnvelope.intent, 'create');
  assert.equal(collapsedEnvelope.actions.length, 1);
  assert.equal(collapsedEnvelope.actions[0].type, 'create');
  assert.deepEqual(collapsedEnvelope.actions[0].items.map((i) => i.title), ['Math', 'Gym']);
  assert.deepEqual(collapsedEnvelope.events.map((i) => i.title), ['Math', 'Gym']);
  assert.equal(collapsedEnvelope.event.title, 'Math');

  const reconciledMultiCreate = reconcileActionWithRules(
    {
      intent: 'compound',
      actions: [
        { type: 'create', items: [{ title: 'Math', dayOfWeek: 0, startTime: '09:00', durationMinutes: 60, category: 'classes' }] },
        { type: 'create', items: [{ title: 'Gym', dayOfWeek: 2, startTime: '18:00', durationMinutes: 60, category: 'exercise' }] }
      ]
    },
    { intent: 'create', actions: [] },
    'Add Math Monday 9am and add Gym Wednesday 6pm',
    { currentDate: '2026-12-06' }
  );
  assert.equal(reconciledMultiCreate.intent, 'create');
  assert.equal(reconciledMultiCreate.actions.length, 1);
  assert.equal(reconciledMultiCreate.events.length, 2);
  assert.deepEqual(reconciledMultiCreate.events.map((i) => i.title), ['Math', 'Gym']);

  const mixedCompound = reconcileActionWithRules(
    {
      intent: 'compound',
      actions: [
        { type: 'delete', deleteCommand: { title: 'Gym', all: true, targets: [{ title: 'Gym', all: true }] } },
        { type: 'create', items: [{ title: 'Yoga', dayOfWeek: 4, startTime: '18:00', durationMinutes: 60, category: 'exercise' }] }
      ]
    },
    { intent: 'compound', actions: [] },
    'Delete Gym and add Yoga Friday 6pm for 1h',
    { currentDate: '2026-12-06' }
  );
  assert.equal(mixedCompound.intent, 'compound');
  assert.equal(mixedCompound.actions.length, 2);
  assert.equal(mixedCompound.actions[0].type, 'delete');
  assert.equal(mixedCompound.actions[1].type, 'create');
});

test('normalizeAutofindAction clears startTime/endTime when no slots are available despite time-of-day hints', () => {
  const fullWeekSchedule = [0, 1, 2, 3, 4, 5, 6].map((day, idx) => ({
    id: `full-${idx}`,
    title: 'Busy block',
    day,
    start: 8,
    duration: 12,
    repeat: 'Once',
    category: 'work'
  }));

  const res = reconcileActionWithRules(
    {
      intent: 'autofind',
      actions: [{
        type: 'autofind',
        autofind: {
          title: 'Study',
          durationMinutes: 60,
          category: 'study'
        }
      }]
    },
    { intent: 'autofind', actions: [] },
    'Find time for study in the morning',
    {
      currentDate: '2026-12-06',
      startHour: 8,
      endHour: 20,
      scheduleContext: fullWeekSchedule
    }
  );

  assert.equal(res.intent, 'autofind');
  assert.equal(res.autofind.suggestedSlots.length, 0);
  assert.equal(res.event.startTime, null);
  assert.equal(res.event.endTime, null);
  assert.equal(res.event.clarificationNeeded, true);
  assert.ok(res.event.clarificationQuestion);
});

test('worker.mjs /api/parse unexpected error catch returns 200 OK with fallbackReason provider_error', async () => {
  const brokenEnv = {};
  Object.defineProperty(brokenEnv, 'GEMINI_API_KEY', {
    enumerable: true,
    get() {
      throw new Error('Unexpected worker env failure');
    }
  });

  const wErr = await worker.fetch(
    new Request('http://localhost/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Gym Monday 6pm for 1h', currentDate: '2026-12-06' })
    }),
    brokenEnv
  );
  assert.equal(wErr.status, 200);
  const wErrJson = await wErr.json();
  assert.equal(wErrJson.source, 'local-rules');
  assert.equal(wErrJson.fallbackUsed, true);
  assert.equal(wErrJson.fallbackReason, 'provider_error');
  assert.match(wErrJson.warning, /Unexpected worker env failure/);
});

test('reconcileActionWithRules coerces English number-word durationMinutes (e.g. "ninety", "forty-five") in multi-item create without detItem', () => {
  const reconciled = reconcileActionWithRules(
    {
      intent: 'create',
      actions: [{
        type: 'create',
        items: [
          { title: 'Deep Work', dayOfWeek: 0, startTime: '09:00', durationMinutes: 'ninety', category: 'study' },
          { title: 'Yoga', dayOfWeek: 2, startTime: '18:00', durationMinutes: 'forty-five', category: 'exercise' },
          { title: 'Standup', dayOfWeek: 4, startTime: '10:00', durationMinutes: 'thirty', category: 'work' }
        ]
      }]
    },
    { intent: 'create', actions: [] },
    'Add Deep Work Monday 9am for ninety minutes, Yoga Wednesday 6pm for forty-five minutes, and Standup Friday 10am for thirty minutes',
    { currentDate: '2026-12-06' }
  );

  assert.equal(reconciled.intent, 'create');
  assert.equal(reconciled.events.length, 3);
  assert.equal(reconciled.events[0].durationMinutes, 90);
  assert.equal(reconciled.events[0].endTime, '10:30');
  assert.equal(reconciled.events[0].clarificationNeeded, false);
  assert.equal(reconciled.events[1].durationMinutes, 45);
  assert.equal(reconciled.events[1].endTime, '18:45');
  assert.equal(reconciled.events[2].durationMinutes, 30);
  assert.equal(reconciled.events[2].endTime, '10:30');
});

test('reconcileActionWithRules inherits delete timeOfDay from parseDeleteCommand and forces all:true on exclusions', () => {
  const savedEvents = [
    { id: 'w1', title: 'Morning Standup', day: 0, start: 9.5, duration: 0.5, repeat: 'Weekly', category: 'work' },
    { id: 'w2', title: 'Team Sync', day: 1, start: 14, duration: 1, repeat: 'Weekly', category: 'work' },
    { id: 'w3', title: 'Client Review', day: 3, start: 15.5, duration: 1, repeat: 'Weekly', category: 'work' },
    { id: 'w4', title: 'Evening Retrospective', day: 4, start: 18, duration: 1, repeat: 'Weekly', category: 'work' }
  ];

  // LLM omits timeOfDay and sets all:false on "cancel my afternoon meetings"
  const afternoonDelete = reconcileActionWithRules(
    {
      intent: 'delete',
      actions: [{
        type: 'delete',
        deleteCommand: {
          title: 'meetings',
          all: false,
          targets: [{ title: 'meetings', all: false, category: 'work' }]
        }
      }]
    },
    { intent: 'delete', actions: [] },
    'cancel my afternoon meetings',
    { currentDate: '2026-12-06', savedEventsContext: savedEvents }
  );

  assert.equal(afternoonDelete.intent, 'delete');
  assert.equal(afternoonDelete.deleteCommand.timeOfDay, 'afternoon');
  assert.equal(afternoonDelete.deleteCommand.targets[0].timeOfDay, 'afternoon');
  assert.equal(afternoonDelete.deleteCommand.all, true);
  assert.equal(afternoonDelete.deleteCommand.targets[0].all, true);

  const matchResult = matchEventsForDeleteCommand(afternoonDelete.deleteCommand, savedEvents);
  assert.deepEqual(matchResult.matched.map((e) => e.id), ['w2', 'w3']);
  assert.equal(matchResult.selectAll, true);

  // LLM emits excludeDays with all:false -> forced to all:true
  const excludedDelete = reconcileActionWithRules(
    {
      intent: 'delete',
      actions: [{
        type: 'delete',
        deleteCommand: {
          title: 'gym',
          all: false,
          excludeDays: ['Monday', 'Wednesday'],
          targets: [{ title: 'gym', all: false, category: 'exercise' }]
        }
      }]
    },
    { intent: 'delete', actions: [] },
    'delete gym except Monday and Wednesday',
    { currentDate: '2026-12-06' }
  );

  assert.equal(excludedDelete.deleteCommand.all, true);
  assert.equal(excludedDelete.deleteCommand.targets[0].all, true);
  assert.deepEqual(excludedDelete.deleteCommand.excludeDays, [0, 2]);
  assert.deepEqual(excludedDelete.deleteCommand.targets[0].excludeDays, [0, 2]);
});

test('explicit free model fails over to healthy cloud backup (openrouter/free or Workers AI) on 429 rate limit', async () => {
  // 1. OpenRouter Gemma 4 31B hits 429 -> seamlessly switches to openrouter/free
  const orCalls = [];
  const resOrBackup = await executeParseRequest(
    { prompt: 'create 2 random study events', modelId: 'openrouter/google/gemma-4-31b-it:free', currentDate: '2026-12-07' },
    { OPENROUTER_API_KEY: 'sk-or-valid' },
    'http://localhost:4173',
    {
      fetchImpl: async (_url, init) => {
        const payload = JSON.parse(init.body);
        orCalls.push(payload.model);
        if (payload.model === 'google/gemma-4-31b-it:free') {
          return new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), { status: 429 });
        }
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                intent: 'create',
                actions: [{
                  type: 'create',
                  items: [
                    { title: 'Deep study', dayOfWeek: 1, startTime: '10:00', durationMinutes: 60, category: 'study' },
                    { title: 'Problem set', dayOfWeek: 3, startTime: '14:00', durationMinutes: 60, category: 'study' }
                  ]
                }]
              })
            }
          }]
        }), { status: 200 });
      }
    }
  );

  assert.deepEqual(orCalls, ['google/gemma-4-31b-it:free', 'openrouter/free']);
  assert.equal(resOrBackup.source, 'openrouter+rules');
  assert.equal(resOrBackup.modelId, 'openrouter/openrouter/free');
  assert.equal(resOrBackup.fallbackUsed, true);
  assert.equal(resOrBackup.fallbackReason, 'rate_limited');
  assert.match(resOrBackup.warning, /automatically switched to OpenRouter Free Auto/);
  assert.equal(resOrBackup.events.length, 2);

  // 2. All OpenRouter endpoints 429 -> seamlessly switches to Cloudflare Workers AI binding
  const resWorkersBackup = await executeParseRequest(
    { prompt: 'Gym Friday 6pm for 1h', modelId: 'openrouter/google/gemma-4-31b-it:free', currentDate: '2026-12-07' },
    {
      OPENROUTER_API_KEY: 'sk-or-valid',
      AI: {
        async run() {
          return {
            response: {
              intent: 'create',
              actions: [{
                type: 'create',
                items: [{ title: 'Gym', dayOfWeek: 4, startTime: '18:00', durationMinutes: 60, category: 'exercise' }]
              }]
            }
          };
        }
      }
    },
    'http://localhost:4173',
    {
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Provider rate-limited' } }), { status: 429 })
    }
  );

  assert.equal(resWorkersBackup.source, 'workers-ai+rules');
  assert.equal(resWorkersBackup.fallbackUsed, true);
  assert.equal(resWorkersBackup.fallbackReason, 'rate_limited');
  assert.match(resWorkersBackup.warning, /automatically switched to Llama/);
  assert.equal(resWorkersBackup.event.title, 'Gym');
});

test('Workers AI passes max_tokens 4096 and generative random batch never degrades into a NEEDS DETAILS stub card', async () => {
  const prompt = 'generate 3 random type of event and spread them accross with random time and length, each event occurs 10 time a week';

  // Case A: OpenRouter returns 429 and Workers AI returns a broken 1-item clarification stub
  // -> must reject the stub and return the full 30-event non-overlapping batch from deterministic rules
  let seenMaxTokens = null;
  const resStubFallback = await executeParseRequest(
    {
      prompt,
      modelId: 'openrouter/baidu/ernie-5.5-flash-preview:free',
      currentDate: '2026-12-07',
      weekStart: '2026-12-07'
    },
    {
      OPENROUTER_API_KEY: 'sk-or-valid',
      AI: {
        async run(_model, input) {
          seenMaxTokens = input.max_tokens;
          return {
            response: {
              intent: 'create',
              actions: [{
                type: 'create',
                items: [{
                  title: '',
                  dayOfWeek: null,
                  startTime: null,
                  clarificationNeeded: true,
                  clarificationQuestion: 'Which day and time?'
                }]
              }]
            }
          };
        }
      }
    },
    'http://localhost:4173',
    {
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), { status: 429 })
    }
  );

  assert.equal(seenMaxTokens, 4096);
  assert.equal(resStubFallback.source, 'local-rules');
  assert.equal(resStubFallback.intent, 'create');
  assert.equal(resStubFallback.events.length, 30);
  assert.equal(resStubFallback.clarificationNeeded, false);
  for (const ev of resStubFallback.events) {
    assert.equal(ev.clarificationNeeded, false);
    assert.equal(/generate 3 random type/i.test(ev.title), false);
  }

  // Case B: OpenRouter returns 429 and Workers AI returns 3 creative event types without K*M expansion
  // -> must expand those 3 creative titles onto 30 conflict-free, varied-length slots across the week
  const resCreativeMerged = await executeParseRequest(
    {
      prompt,
      modelId: 'openrouter/baidu/ernie-5.5-flash-preview:free',
      currentDate: '2026-12-07',
      weekStart: '2026-12-07'
    },
    {
      OPENROUTER_API_KEY: 'sk-or-valid',
      AI: {
        async run(_model, input) {
          assert.equal(input.max_tokens, 4096);
          return {
            response: {
              intent: 'create',
              actions: [{
                type: 'create',
                items: [
                  { title: 'Pottery Workshop', dayOfWeek: 0, startTime: '10:00', durationMinutes: 60, category: 'personal', location: 'Clay Studio' },
                  { title: 'Trail Run', dayOfWeek: 2, startTime: '17:00', durationMinutes: 45, category: 'exercise', location: 'Pine Loop' },
                  { title: 'Rust Systems', dayOfWeek: 4, startTime: '14:00', durationMinutes: 90, category: 'study', location: 'Desk' }
                ]
              }]
            }
          };
        }
      }
    },
    'http://localhost:4173',
    {
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), { status: 429 })
    }
  );

  assert.equal(resCreativeMerged.source, 'workers-ai+rules');
  assert.equal(resCreativeMerged.fallbackUsed, true);
  assert.equal(resCreativeMerged.events.length, 30);
  assert.equal(resCreativeMerged.clarificationNeeded, false);

  const creativeCounts = new Map();
  for (const ev of resCreativeMerged.events) {
    creativeCounts.set(ev.title, (creativeCounts.get(ev.title) || 0) + 1);
  }
  assert.deepEqual(
    [...creativeCounts.keys()].sort(),
    ['Pottery Workshop', 'Rust Systems', 'Trail Run']
  );
  for (const count of creativeCounts.values()) {
    assert.equal(count, 10);
  }
});

test('multi-turn conversationHistory + activeProposal + tasksContext + #1..#N encoding forwards to OpenAI, Workers AI, and Gemini Interactions', async () => {
  const longText = 'X'.repeat(500);
  const history = [
    { role: 'user', content: 'Turn 1' },
    { role: 'assistant', content: 'Ack 1' },
    { role: 'user', content: 'Turn 2' },
    { role: 'assistant', content: 'Ack 2' },
    { role: 'user', content: 'Turn 3' },
    { role: 'assistant', content: 'Ack 3' },
    { role: 'user', content: 'Turn 4' },
    { role: 'assistant', content: '' }, // blank should be dropped before last-8 slice
    { role: 'user', content: 'Turn 5' },
    { role: 'assistant', content: longText } // capped at 400 chars
  ];
  const baseBody = {
    prompt: 'Make it 90 minutes instead',
    currentDate: '2026-12-07',
    weekStart: '2026-12-07',
    conversationHistory: history,
    activeProposal: { kind: 'draft', summary: 'Deep Work on Tuesday 16:00 for 60m' },
    scheduleContext: [
      { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.25, repeat: 'Weekly', category: 'classes' }
    ],
    savedEventsContext: [
      { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.25, repeat: 'Weekly', category: 'classes', location: 'Hall B', color: 'lilac', reminderMinutes: 15 }
    ],
    tasksContext: [
      { id: 't-1', title: 'Read chapter 4', durationMinutes: 45, category: 'study', done: false, scheduledEventId: null }
    ]
  };

  // 1. OpenAI-compatible (Groq)
  let groqBody = null;
  const groqRes = await executeParseRequest(
    { ...baseBody, modelId: 'groq/openai/gpt-oss-20b' },
    { GROQ_API_KEY: 'gsk_valid_key_123' },
    'http://localhost:4173',
    {
      fetchImpl: async (_url, init) => {
        groqBody = JSON.parse(init.body);
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                intent: 'create',
                actions: [{ type: 'create', items: [{ title: 'Deep Work', dayOfWeek: 1, startTime: '16:00', durationMinutes: 90, category: 'study' }] }]
              })
            }
          }]
        }), { status: 200 });
      }
    }
  );
  assert.equal(groqRes.source, 'groq+rules');
  // 1 system + 8 history turns + 1 current user = 10 messages
  assert.equal(groqBody.messages.length, 10);
  assert.equal(groqBody.messages[0].role, 'system');
  assert.equal(groqBody.messages[1].content, 'Ack 1');
  assert.equal(groqBody.messages[8].content.length, 400);
  assert.match(groqBody.messages[9].content, /#1 \| id=ev-1 \| "Math class" \| MON 09:00 75m \| Weekly \| classes \| loc=Hall B \| color=lilac \| rem=15m/);
  assert.match(groqBody.messages[9].content, /T1 \| id=t-1 \| "Read chapter 4" \| 45m \| study \| open/);
  assert.match(groqBody.messages[9].content, /Active Proposal \(unconfirmed, kind=draft\): Deep Work on Tuesday 16:00 for 60m/);

  // 2. Workers AI
  let workersMessages = null;
  const workersRes = await executeParseRequest(
    { ...baseBody, modelId: 'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast' },
    {
      AI: {
        async run(_model, input) {
          workersMessages = input.messages;
          return {
            response: {
              intent: 'create',
              actions: [{ type: 'create', items: [{ title: 'Deep Work', dayOfWeek: 1, startTime: '16:00', durationMinutes: 90, category: 'study' }] }]
            }
          };
        }
      }
    },
    'http://localhost:4173'
  );
  assert.equal(workersRes.source, 'workers-ai+rules');
  assert.equal(workersMessages.length, 10);

  // 3. Gemini Interactions (Array<Step> with user_input / model_output when history present; schema has items on all arrays)
  let geminiBody = null;
  const geminiRes = await executeParseRequest(
    { ...baseBody, modelId: 'gemini/gemini-3.5-flash-lite' },
    { GEMINI_API_KEY: 'AIzaValidKey123' },
    'http://localhost:4173',
    {
      fetchImpl: async (_url, init) => {
        geminiBody = JSON.parse(init.body);
        return new Response(JSON.stringify({
          steps: [{
            type: 'model_output',
            content: [{
              type: 'text',
              text: JSON.stringify({
                intent: 'create',
                actions: [{ type: 'create', items: [{ title: 'Deep Work', dayOfWeek: 1, startTime: '16:00', durationMinutes: 90, category: 'study' }] }]
              })
            }]
          }]
        }), { status: 200 });
      }
    }
  );
  assert.equal(geminiRes.source, 'gemini+rules');
  assert.ok(Array.isArray(geminiBody.input));
  assert.equal(geminiBody.input.length, 9);
  assert.equal(geminiBody.input[0].type, 'model_output');
  assert.equal(geminiBody.input[1].type, 'user_input');
  assert.equal(geminiBody.input[8].type, 'user_input');

  // Verify GEMINI_RESPONSE_SCHEMA has items on EVERY array and zero unsupported keywords
  function validateSchemaNode(node, path = 'root') {
    if (!node || typeof node !== 'object') return;
    assert.equal('minLength' in node, false, `${path} must not contain minLength`);
    assert.equal('maxLength' in node, false, `${path} must not contain maxLength`);
    assert.equal('uniqueItems' in node, false, `${path} must not contain uniqueItems`);
    if (node.type === 'array') {
      assert.ok(node.items && typeof node.items === 'object', `${path} array must declare explicit items`);
      validateSchemaNode(node.items, `${path}.items`);
    }
    if (node.properties && typeof node.properties === 'object') {
      for (const [k, v] of Object.entries(node.properties)) {
        validateSchemaNode(v, `${path}.${k}`);
      }
    }
  }
  validateSchemaNode(geminiBody.response_format.schema);
});

test('generate_batch and reschedule_bulk compile deterministically via schedule-solver and strip internal flags', async () => {
  const prompt = 'generate 3 random type of event and spread them accross with random time and length, each event occurs 10 time a week';
  const batchRes = await executeParseRequest(
    {
      prompt,
      modelId: 'groq/openai/gpt-oss-20b',
      currentDate: '2026-12-07',
      weekStart: '2026-12-07',
      scheduleContext: [
        { id: 'busy-1', title: 'Standup', day: 0, start: 9, duration: 1, repeat: 'Weekly', category: 'work' }
      ]
    },
    { GROQ_API_KEY: 'gsk_batch_key' },
    'http://localhost:4173',
    {
      fetchImpl: async () => new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              intent: 'create',
              actions: [{
                type: 'generate_batch',
                groups: [
                  { title: 'Pottery Studio', category: 'personal', location: 'Clay Lab', count: 10, durationMinutes: null },
                  { title: 'Systems Study', category: 'study', count: 10, durationMinutes: null },
                  { title: 'Trail Run', category: 'exercise', count: 10, durationMinutes: null }
                ],
                days: [0, 1, 2, 3, 4, 5, 6],
                durationMode: 'random',
                durationRange: [30, 90],
                timeWindow: [8, 20],
                spreadMode: 'balanced',
                recurrence: 'once',
                avoidConflicts: true
              }]
            })
          }
        }]
      }), { status: 200 })
    }
  );

  assert.equal(batchRes.source, 'groq+rules');
  assert.equal(batchRes.intent, 'create');
  assert.equal(batchRes.events.length, 30);
  assert.equal(batchRes.clarificationNeeded, false);
  assert.equal('_fromGenerateBatch' in batchRes, false);
  assert.equal('_fromGenerateBatch' in batchRes.actions[0], false);
  assert.ok(batchRes.compilerNotes.length >= 1);
  assert.match(batchRes.compilerNotes[0], /Compiled generate_batch/);

  // reschedule_bulk clear_window
  const bulkRes = await executeParseRequest(
    {
      prompt: 'Clear Friday afternoon 1pm to 6pm and move events earlier in the week',
      modelId: 'groq/openai/gpt-oss-20b',
      currentDate: '2026-12-07',
      weekStart: '2026-12-07',
      scheduleContext: [
        { id: 'ev-fri', title: 'Design Crit', day: 4, start: 14, duration: 1, repeat: 'Once', category: 'work' }
      ]
    },
    { GROQ_API_KEY: 'gsk_bulk_key' },
    'http://localhost:4173',
    {
      fetchImpl: async () => new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              intent: 'update',
              actions: [{
                type: 'reschedule_bulk',
                selector: { days: [4], timeOfDay: 'afternoon' },
                strategy: 'clear_window',
                targetDays: [0, 1, 2, 3],
                targetWindow: [8, 20],
                clearWindow: { days: [4], start: 13, end: 18 },
                avoidConflicts: true
              }]
            })
          }
        }]
      }), { status: 200 })
    }
  );

  assert.equal(bulkRes.intent, 'update');
  assert.equal(bulkRes.updates.length, 1);
  assert.equal(bulkRes.updates[0].targetId, 'ev-fri');
  assert.ok(bulkRes.updates[0].changes.day < 4);
  assert.ok(bulkRes.compilerNotes.some((n) => /Compiled reschedule_bulk/.test(n)));
});

test('reply and task intents preserve replyMessage, suggestions, taskAction and are never overridden by deterministic rules', async () => {
  const replyRes = await executeParseRequest(
    { prompt: 'Hello, what can you help me plan?', modelId: 'groq/openai/gpt-oss-20b', currentDate: '2026-12-07' },
    { GROQ_API_KEY: 'gsk_reply_key' },
    'http://localhost:4173',
    {
      fetchImpl: async () => new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              intent: 'reply',
              actions: [{
                type: 'reply',
                message: 'I can build your weekly schedule, move blocks around conflicts, or manage your study tasks.',
                suggestions: ['Show free slots', 'Add a 1h study block', 'Clear Friday afternoon', 'Pack classes in morning', 'Extra ignored 5th']
              }]
            })
          }
        }]
      }), { status: 200 })
    }
  );
  assert.equal(replyRes.intent, 'reply');
  assert.match(replyRes.replyMessage, /weekly schedule/);
  assert.equal(replyRes.suggestions.length, 4);
  assert.equal(replyRes.taskAction, null);

  // Flat-payload task intent
  const taskRes = reconcileActionWithRules(
    {
      intent: 'task',
      op: 'add',
      items: [{ title: 'Finish problem set 3', durationMinutes: 50, category: 'study' }]
    },
    { intent: 'create', actions: [] },
    'Add task finish problem set 3',
    { currentDate: '2026-12-07' }
  );
  assert.equal(taskRes.intent, 'task');
  assert.equal(taskRes.taskAction.op, 'add');
  assert.equal(taskRes.taskAction.items[0].title, 'Finish problem set 3');
  assert.equal(taskRes.taskAction.items[0].durationMinutes, 45);
  assert.equal(taskRes.taskAction.items[0].category, 'study');
});

test('full-field update resolves #N alias, preserves location/notes/repeat/reminderMinutes/color, and ignores null or empty optional fields', () => {
  const context = {
    currentDate: '2026-12-07',
    scheduleContext: [
      { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.25, repeat: 'Weekly', category: 'classes' }
    ],
    savedEventsContext: [
      { id: 'ev-1', title: 'Math class', day: 0, start: 9, duration: 1.25, repeat: 'Weekly', category: 'classes', location: 'Hall B', notes: 'Bring calc', color: 'lilac', reminderMinutes: 15 }
    ]
  };

  const reconciled = reconcileActionWithRules(
    {
      intent: 'update',
      actions: [{
        type: 'update',
        updates: [{
          targetId: '#1',
          scope: 'series',
          changes: {
            location: 'Hall C Room 101',
            notes: '',
            color: 'peach',
            repeat: null,
            reminderMinutes: 0
          }
        }]
      }]
    },
    { intent: 'update', actions: [] },
    'Update #1 location to Hall C Room 101, peach color, remind at start',
    context
  );

  assert.equal(reconciled.intent, 'update');
  assert.equal(reconciled.update.targetId, 'ev-1');
  assert.equal(reconciled.update.before.location, 'Hall B');
  assert.equal(reconciled.update.before.color, 'lilac');
  assert.equal(reconciled.update.before.reminderMinutes, 15);
  assert.equal(reconciled.update.changes.location, 'Hall C Room 101');
  assert.equal(reconciled.update.changes.color, 'peach');
  assert.equal(reconciled.update.changes.reminderMinutes, 0);
  // Ignored null / "" optional fields must not appear in changes
  assert.equal('notes' in reconciled.update.changes, false);
  assert.equal('repeat' in reconciled.update.changes, false);
});

test('1-shot schema repair recovers primary invalid_json (ending Gemini input with user_input) and does not run on backup hops', async () => {
  const geminiBodies = [];
  let callNum = 0;
  const repairedRes = await executeParseRequest(
    {
      prompt: 'Gym Monday 6pm for 1h',
      modelId: 'gemini/gemini-3.5-flash-lite',
      currentDate: '2026-12-07',
      conversationHistory: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello!' }]
    },
    { GEMINI_API_KEY: 'AIzaRepairKey123' },
    'http://localhost:4173',
    {
      fetchImpl: async (_url, init) => {
        callNum += 1;
        geminiBodies.push(JSON.parse(init.body));
        if (callNum === 1) {
          return new Response(JSON.stringify({
            steps: [{ type: 'model_output', content: [{ type: 'text', text: 'not valid json {' }] }]
          }), { status: 200 });
        }
        return new Response(JSON.stringify({
          steps: [{
            type: 'model_output',
            content: [{
              type: 'text',
              text: JSON.stringify({
                intent: 'create',
                actions: [{ type: 'create', items: [{ title: 'Gym', dayOfWeek: 0, startTime: '18:00', durationMinutes: 60, category: 'exercise' }] }]
              })
            }]
          }]
        }), { status: 200 });
      }
    }
  );

  assert.equal(callNum, 2);
  assert.equal(repairedRes.source, 'gemini+rules');
  assert.equal(repairedRes.fallbackUsed, false);
  assert.equal(repairedRes.event.title, 'Gym');
  assert.equal(repairedRes.attempts.length, 2);
  assert.equal(repairedRes.attempts[0].status, 'error');
  assert.equal(repairedRes.attempts[0].reason, 'invalid_json');
  assert.equal(repairedRes.attempts[1].status, 'ok');
  assert.equal(repairedRes.attempts[1].repair, true);
  // Gemini repair input must end with user_input, NEVER model_output
  const repairInput = geminiBodies[1].input;
  assert.ok(Array.isArray(repairInput));
  assert.equal(repairInput[repairInput.length - 1].type, 'user_input');

  // Verify repair does NOT run on backup failover entries
  const backupModelsCalled = [];
  const noBackupRepairRes = await executeParseRequest(
    { prompt: 'Gym Monday 6pm for 1h', modelId: 'groq/openai/gpt-oss-20b', currentDate: '2026-12-07' },
    { GROQ_API_KEY: 'gsk_primary', GEMINI_API_KEY: 'AIzaBackup' },
    'http://localhost:4173',
    {
      fetchImpl: async (url) => {
        backupModelsCalled.push(url);
        if (url.includes('api.groq.com')) {
          return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), { status: 429 });
        }
        return new Response(JSON.stringify({
          steps: [{ type: 'model_output', content: [{ type: 'text', text: 'bad json' }] }]
        }), { status: 200 });
      }
    }
  );
  assert.equal(backupModelsCalled.length, 2); // 1 groq + 1 gemini (no repair call on backup)
  assert.equal(noBackupRepairRes.source, 'local-rules');
  assert.equal(noBackupRepairRes.attempts.some((a) => a.repair === true), false);
});

test('zero secret leakage in sanitizeErrorText, /api/parse warning, attempts[], and dynamic 18s timeout warning', async () => {
  const secretEnv = {
    GROQ_API_KEY: 'gsk_top_secret_groq_999',
    GEMINI_API_KEY: 'AIzaSecretGeminiKey888',
    OPENROUTER_API_KEY: 'sk-or-v1-secret-or-777',
    SAMBANOVA_API_KEY: 'custom_sambanova_secret_666',
    CLOUDFLARE_API_TOKEN: 'cf_secret_tok_555'
  };

  const scrubbed = sanitizeErrorText(
    'Failed auth Bearer gsk_top_secret_groq_999 x-goog-api-key: AIzaSecretGeminiKey888 custom_sambanova_secret_666 sk-or-v1-secret-or-777',
    secretEnv
  );
  for (const val of Object.values(secretEnv)) {
    assert.equal(scrubbed.includes(val), false);
  }
  assert.match(scrubbed, /\[REDACTED\]/);

  // /api/parse error echo scrubbing + attempts[] + dynamic 18s timeout message
  const leakedErrRes = await executeParseRequest(
    { prompt: 'Gym Monday 6pm for 1h', modelId: 'sambanova/gpt-oss-120b', currentDate: '2026-12-07' },
    { SAMBANOVA_API_KEY: 'custom_sambanova_secret_666' },
    'http://localhost:4173',
    {
      fetchImpl: async () => new Response(JSON.stringify({
        error: { message: 'Invalid token custom_sambanova_secret_666 and Bearer gsk_leak_123' }
      }), { status: 401 })
    }
  );
  const serialized = JSON.stringify(leakedErrRes);
  assert.equal(serialized.includes('custom_sambanova_secret_666'), false);
  assert.equal(serialized.includes('gsk_leak_123'), false);
  assert.match(leakedErrRes.warning, /\[REDACTED\]/);
  assert.ok(Array.isArray(leakedErrRes.attempts));
  assert.ok(leakedErrRes.attempts.length >= 2);

  // Timeout warning reflects dynamic 18s (not hardcoded 8s)
  const timeoutRes = await executeParseRequest(
    { prompt: 'Gym Monday 6pm for 1h', modelId: 'groq/openai/gpt-oss-20b', currentDate: '2026-12-07' },
    { GROQ_API_KEY: 'gsk_timeout_secret' },
    'http://localhost:4173',
    {
      fetchImpl: async () => {
        const err = new Error('The operation timed out');
        err.name = 'TimeoutError';
        throw err;
      }
    }
  );
  assert.equal(timeoutRes.fallbackReason, 'timeout');
  assert.match(timeoutRes.warning, /after 18s\b/);
  assert.equal(/\bafter 8s\b/.test(timeoutRes.warning), false);
});

test('batch follow-up refinement ("make them shorter and keep Fridays free") re-emits generate_batch, repairs empty stubs, and never emits a broken NEEDS DETAILS card', async () => {
  const activeBatchProposal = {
    kind: 'batch',
    summary: JSON.stringify({
      totalCount: 30,
      groups: [
        { title: 'Deep study session', category: 'study', count: 10 },
        { title: 'Strength & gym', category: 'exercise', count: 10 },
        { title: 'Project sprint sync', category: 'work', count: 10 }
      ],
      days: [0, 1, 2, 3, 4, 5, 6],
      durationRange: [30, 90]
    })
  };
  const prompt = 'ctually make them shorter and keep Fridays free';

  // Case 1: Model directly re-emits generate_batch with shorter durationRange and Fridays excluded
  const directRes = await executeParseRequest(
    {
      prompt,
      modelId: 'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      currentDate: '2026-12-10',
      weekStart: '2026-12-07',
      activeProposal: activeBatchProposal
    },
    {
      AI: {
        async run() {
          return {
            response: {
              intent: 'create',
              actions: [{
                type: 'generate_batch',
                groups: [
                  { title: 'Deep study session', category: 'study', count: 10 },
                  { title: 'Strength & gym', category: 'exercise', count: 10 },
                  { title: 'Project sprint sync', category: 'work', count: 10 }
                ],
                days: [0, 1, 2, 3, 5, 6],
                durationMode: 'random',
                durationRange: [15, 45],
                timeWindow: [8, 20],
                spreadMode: 'balanced',
                recurrence: 'once',
                avoidConflicts: true
              }]
            }
          };
        }
      }
    },
    'http://localhost:4173'
  );

  assert.equal(directRes.source, 'workers-ai+rules');
  assert.equal(directRes.intent, 'create');
  assert.equal(directRes.events.length, 30);
  assert.equal(directRes.clarificationNeeded, false);
  for (const ev of directRes.events) {
    assert.notEqual(ev.dayOfWeek, 4, 'Friday must stay free');
    assert.ok(ev.durationMinutes >= 15 && ev.durationMinutes <= 45);
  }

  // Case 2: Model first returns a null-title unscheduled create stub -> triggers 1-shot repair with batch hint & recovers
  let runCalls = 0;
  let seenRepairPrompt = '';
  const repairedBatchRes = await executeParseRequest(
    {
      prompt,
      modelId: 'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      currentDate: '2026-12-10',
      weekStart: '2026-12-07',
      activeProposal: activeBatchProposal
    },
    {
      AI: {
        async run(_model, input) {
          runCalls += 1;
          if (runCalls === 1) {
            return {
              response: {
                intent: 'create',
                actions: [{
                  type: 'create',
                  items: [{ title: null, dayOfWeek: null, startTime: null, clarificationNeeded: true }]
                }]
              }
            };
          }
          seenRepairPrompt = input.messages[input.messages.length - 1]?.content || '';
          return {
            response: {
              intent: 'create',
              actions: [{
                type: 'generate_batch',
                groups: [
                  { title: 'Deep study session', category: 'study', count: 10 },
                  { title: 'Strength & gym', category: 'exercise', count: 10 },
                  { title: 'Project sprint sync', category: 'work', count: 10 }
                ],
                days: [0, 1, 2, 3, 5, 6],
                durationMode: 'random',
                durationRange: [15, 45]
              }]
            }
          };
        }
      }
    },
    'http://localhost:4173'
  );

  assert.equal(runCalls, 2);
  assert.match(seenRepairPrompt, /activeProposal kind=batch/);
  assert.equal(repairedBatchRes.source, 'workers-ai+rules');
  assert.equal(repairedBatchRes.events.length, 30);
  assert.equal(repairedBatchRes.attempts[0].status, 'error');
  assert.equal(repairedBatchRes.attempts[0].reason, 'invalid_json');
  assert.equal(repairedBatchRes.attempts[1].repair, true);
  assert.equal(repairedBatchRes.attempts[1].status, 'ok');
  for (const ev of repairedBatchRes.events) {
    assert.notEqual(ev.dayOfWeek, 4);
  }

  // Case 3: Both initial call and repair return empty stubs -> degrades safely to reply intent (never broken NEEDS DETAILS)
  const safeFallbackRes = await executeParseRequest(
    {
      prompt,
      modelId: 'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      currentDate: '2026-12-10',
      weekStart: '2026-12-07',
      activeProposal: activeBatchProposal
    },
    {
      AI: {
        async run() {
          return { response: { intent: 'create', actions: [{ type: 'create', items: [] }] } };
        }
      }
    },
    'http://localhost:4173'
  );

  assert.equal(safeFallbackRes.source, 'local-rules');
  assert.equal(safeFallbackRes.intent, 'reply');
  assert.ok(safeFallbackRes.replyMessage);
  assert.ok(Array.isArray(safeFallbackRes.suggestions) && safeFallbackRes.suggestions.length >= 1);
  assert.equal(safeFallbackRes.events.length, 0);
});

test('normalized stub guard catches raw hasSlot false positives ("date" without time, "null" string) while preserving partial single events', async () => {
  // Case 1: Echoed post-commit adjustment "more density" with raw `date` + `recurrenceDays: [null]` + `startTime: "null"` -> triggers 1-shot repair & recovers
  let densityCalls = 0;
  const resDensity = await executeParseRequest(
    {
      prompt: 'more density',
      modelId: 'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      currentDate: '2026-12-10',
      weekStart: '2026-12-07',
      conversationHistory: [
        { role: 'user', content: 'generate 10 random events' },
        { role: 'assistant', content: 'Added 10 events' }
      ]
    },
    {
      AI: {
        async run() {
          densityCalls += 1;
          if (densityCalls === 1) {
            return {
              response: {
                intent: 'create',
                actions: [{
                  type: 'create',
                  items: [{
                    title: 'more density',
                    date: '2026-12-10',
                    recurrenceDays: [null],
                    startTime: 'null',
                    clarificationNeeded: true
                  }]
                }]
              }
            };
          }
          return {
            response: {
              intent: 'create',
              actions: [{
                type: 'generate_batch',
                groups: [
                  { title: 'Deep Study', category: 'study', count: 5 },
                  { title: 'Evening Run', category: 'exercise', count: 5 }
                ],
                durationMode: 'random',
                durationRange: [30, 75]
              }]
            }
          };
        }
      }
    },
    'http://localhost:4173'
  );

  assert.equal(densityCalls, 2);
  assert.equal(resDensity.source, 'workers-ai+rules');
  assert.equal(resDensity.events.length, 10);
  assert.equal(resDensity.attempts[0].status, 'error');
  assert.equal(resDensity.attempts[0].reason, 'invalid_json');
  assert.equal(resDensity.attempts[1].repair, true);
  assert.equal(resDensity.attempts[1].status, 'ok');

  // Case 2: Genuine partial single-event "Study chemistry" still renders NEEDS DETAILS without unnecessary repair
  let partialCalls = 0;
  const resPartial = await executeParseRequest(
    {
      prompt: 'Study chemistry',
      modelId: 'workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      currentDate: '2026-12-10',
      weekStart: '2026-12-07'
    },
    {
      AI: {
        async run() {
          partialCalls += 1;
          return {
            response: {
              intent: 'create',
              actions: [{
                type: 'create',
                items: [{
                  title: 'Study chemistry',
                  dayOfWeek: null,
                  startTime: null,
                  durationMinutes: 60,
                  category: 'study',
                  clarificationNeeded: true
                }]
              }]
            }
          };
        }
      }
    },
    'http://localhost:4173'
  );

  assert.equal(partialCalls, 1);
  assert.equal(resPartial.source, 'workers-ai+rules');
  assert.equal(resPartial.intent, 'create');
  assert.equal(resPartial.event.title, 'Study chemistry');
  assert.equal(resPartial.clarificationNeeded, true);
});
