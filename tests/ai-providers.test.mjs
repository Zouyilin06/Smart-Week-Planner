import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  AUTO_CASCADE_ORDER,
  FREE_MODEL_CATALOG,
  cleanEnvModelOverride,
  executeParseRequest,
  extractJsonFromText,
  getModelsCatalogResponse,
  getProviderConfigStatus,
  isPlaceholderSecret,
  reconcileActionWithRules
} from '../ai-providers.mjs';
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

  // Blocked dotfile
  const res403 = makeMockRes();
  await handleHttpRequest({ method: 'GET', url: '/.env', headers: { host: 'localhost:4173' } }, res403);
  assert.equal(res403.statusCode, 403);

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

  // Ensure AUTO_CASCADE_ORDER matches spec order
  assert.deepEqual(AUTO_CASCADE_ORDER, [
    'groq/openai/gpt-oss-20b',
    'gemini/gemini-3.5-flash-lite',
    'workers-ai/@cf/meta/llama-3.1-8b-instruct-fast',
    'openrouter/openrouter/free',
    'sambanova/gpt-oss-120b',
    'local/rules'
  ]);
});
