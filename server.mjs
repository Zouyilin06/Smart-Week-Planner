import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNaturalLanguage, parsePlannerCommand } from './parser.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

function mergeWithRules(modelEvent, extracted) {
  const event = { ...modelEvent };
  for (const key of ['dayOfWeek', 'date', 'startTime', 'endTime', 'durationMinutes', 'recurrence', 'recurrenceDays', 'startDate', 'category', 'reminderMinutes']) {
    const val = extracted[key];
    if (val !== null && val !== undefined && (key !== 'recurrenceDays' || val.length)) event[key] = val;
  }
  if (!modelEvent.title || modelEvent.title.toLowerCase() === 'new event') event.title = extracted.title;
  event.clarificationNeeded = extracted.clarificationNeeded;
  event.clarificationQuestion = extracted.clarificationQuestion;
  event.issues = extracted.issues;
  return event;
}

async function parse(body) {
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const context = {
    currentDate: typeof body?.currentDate === 'string' ? body.currentDate : new Date().toISOString().slice(0, 10),
    weekStart: typeof body?.weekStart === 'string' ? body.weekStart : null,
    timezone: typeof body?.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : 'UTC',
    startHour: Number.isFinite(Number(body?.startHour)) ? Number(body.startHour) : 8,
    endHour: Number.isFinite(Number(body?.endHour)) ? Number(body.endHour) : 20,
    scheduleContext: Array.isArray(body?.scheduleContext) ? body.scheduleContext : []
  };

  const cmdResult = parsePlannerCommand(prompt, context);
  const extracted = cmdResult.event || parseNaturalLanguage(prompt, context.currentDate);

  if (cmdResult.intent !== 'create' || (Array.isArray(cmdResult.events) && cmdResult.events.length > 1)) {
    return { ...cmdResult, source: 'local-rules' };
  }

  if (process.env.OPENROUTER_API_KEY) {
    const model = (process.env.OPENROUTER_MODEL || 'baidu/ernie-5.5-flash-preview:free').replace(/["'\\\r\n].*$/, '').trim();
    console.log(`[parser] calling OpenRouter model ${model}`);
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:4173',
        'X-Title': 'Smart Week Planner'
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'Parse calendar requests into valid JSON. Never guess missing times or days. Monday is day 0. Return fields title, dayOfWeek, recurrenceDays, startTime HH:mm, endTime HH:mm, durationMinutes, recurrence, category, location, reminderMinutes, clarificationNeeded, clarificationQuestion. Preserve explicit facts from the user.' },
          { role: 'user', content: JSON.stringify({ currentDate: context.currentDate, timezone: context.timezone, scheduleContext: context.scheduleContext.slice(0, 20), prompt }) }
        ]
      })
    });
    const data = await response.json();
    if (!response.ok) {
      console.error(`[parser] OpenRouter request failed with HTTP ${response.status}: ${data.error?.message || 'unknown error'}`);
      throw new Error(data.error?.message || 'OpenRouter request failed');
    }
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('OpenRouter returned an empty response.');
    const modelEvent = JSON.parse(text.replace(/^```json\s*/i, '').replace(/\s*```$/, ''));
    const merged = mergeWithRules(modelEvent, extracted);
    console.log('[parser] OpenRouter response received');
    return { intent: 'create', events: [merged], event: merged, source: 'openrouter+rules' };
  }

  if (!process.env.GEMINI_API_KEY) {
    return { ...cmdResult, event: extracted, source: 'local-rules' };
  }

  const model = (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite').replace(/["'\\\r\n].*$/, '').trim();
  console.log(`[parser] calling Gemini model ${model}`);
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: 'Parse scheduling requests into valid JSON with title, dayOfWeek (Monday 0), startTime HH:mm, durationMinutes, recurrence, category, clarificationNeeded, and clarificationQuestion. Never guess missing time or day.' }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify({ currentDate: context.currentDate, timezone: context.timezone, prompt }) }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' }
    })
  });
  const data = await response.json();
  if (!response.ok) {
    console.error(`[parser] Gemini request failed with HTTP ${response.status}: ${data.error?.message || 'unknown error'}`);
    throw new Error(data.error?.message || 'Gemini request failed');
  }
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim();
  if (!text) throw new Error('Gemini returned an empty response.');
  const geminiEvent = JSON.parse(text.replace(/^```json\s*/i, '').replace(/\s*```$/, ''));
  const merged = mergeWithRules(geminiEvent, extracted);
  return { intent: 'create', events: [merged], event: merged, source: 'gemini+rules' };
}

createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const { pathname } = new URL(req.url || '/', 'http://localhost');
  if (req.method === 'POST' && pathname === '/api/parse') {
    let rawBody = '';
    for await (const chunk of req) rawBody += chunk;
    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Invalid JSON body.' }));
      return;
    }
    if (!body?.prompt || typeof body.prompt !== 'string' || !body.prompt.trim()) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'A prompt is required.' }));
      return;
    }
    try {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(await parse(body)));
    } catch (error) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  const requested = pathname === '/' ? '/index.html' : pathname;
  const file = normalize(join(root, requested));
  if (!file.startsWith(root)) { res.statusCode = 403; res.end('Forbidden'); return; }
  try { res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream'); res.end(await readFile(file)); } catch { res.statusCode = 404; res.end('Not found'); }
}).listen(process.env.PORT || 4173, () => console.log('Smart Week Planner running on http://localhost:4173'));
