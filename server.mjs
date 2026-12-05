import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNaturalLanguage } from './parser.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

function fallback(prompt) {
  const lower = prompt.toLowerCase(), names = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
  const day = names.findIndex(x => lower.includes(x));
  const dayPattern = new RegExp(`\\b(${names.join('|')})\\b`, 'i');
  const clock = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i) || lower.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  let hour = clock ? Number(clock[1]) : null;
  const minute = clock?.[2] ? Number(clock[2]) : 0;
  const meridiem = clock?.[3]?.toLowerCase();
  if (hour !== null && meridiem === 'pm' && hour < 12) hour += 12;
  if (hour !== null && meridiem === 'am' && hour === 12) hour = 0;
  const durationMatch = lower.match(/(\d+(?:\.\d+)?)\s*(hour|hours|hr|hrs|minute|minutes|min|mins)/);
  const durationMinutes = durationMatch ? Math.round(Number(durationMatch[1]) * (/hour|hr/.test(durationMatch[2]) ? 60 : 1)) : 60;
  const recurrence = /every\s+(?:other\s+)?week|weekly|each\s+week/i.test(lower) ? (/every\s+other\s+week|biweekly/i.test(lower) ? 'biweekly' : 'weekly') : 'once';
  const title = prompt.replace(/\b(?:at|from|on|for|every|each|week|weekly|start|tomorrow|today|next|other)\b/gi, '').replace(/\b\d+(?::\d+)?\s*(?:am|pm|hours?|hrs?|minutes?|mins?)?\b/gi, '').replace(dayPattern, '').replace(/[^a-zA-Z0-9]+/g, ' ').trim() || 'New event';
  const end = hour === null ? null : (hour * 60 + minute + durationMinutes) % 1440;
  return { title, dayOfWeek: day < 0 ? null : day, date: null, startTime: hour === null ? null : `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, endTime: end === null ? null : `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`, durationMinutes, recurrence, recurrenceDays: day < 0 ? [] : [day], startDate: null, endDate: null, location: null, notes: null, category: /gym|run|workout|basketball|sport/i.test(lower) ? 'exercise' : /class|lecture|lab/i.test(lower) ? 'classes' : /study|homework|revision/i.test(lower) ? 'study' : 'personal', reminderMinutes: null, clarificationNeeded: hour === null || day < 0, clarificationQuestion: hour === null ? 'What time should this event start?' : day < 0 ? 'Which day should this event happen?' : null };
}

async function parse(prompt) {
  const extracted = parseNaturalLanguage(prompt);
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
          { role: 'user', content: JSON.stringify({ currentDate: new Date().toISOString().slice(0, 10), timezone: 'Asia/Shanghai', prompt }) }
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
    const event = { ...modelEvent };
    for (const key of ['dayOfWeek', 'date', 'startTime', 'endTime', 'durationMinutes', 'recurrence', 'recurrenceDays', 'startDate', 'category', 'reminderMinutes']) {
      if (extracted[key] !== null && extracted[key] !== undefined && ((key === 'recurrenceDays' && extracted[key].length) || key !== 'recurrenceDays')) event[key] = extracted[key];
    }
    if (!modelEvent.title || modelEvent.title.toLowerCase() === 'new event') event.title = extracted.title;
    event.clarificationNeeded = extracted.clarificationNeeded;
    event.clarificationQuestion = extracted.clarificationQuestion;
    event.issues = extracted.issues;
    console.log('[parser] OpenRouter response received');
    return { event, source: 'openrouter+rules' };
  }
  if (!process.env.GEMINI_API_KEY) {
    console.log('[parser] local fallback (GEMINI_API_KEY is not set)');
    return { event: extracted, source: 'local-rules' };
  }
  const model = (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite').replace(/["'\\\r\n].*$/, '').trim();
  console.log(`[parser] calling Gemini model ${model}`);
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ systemInstruction: { parts: [{ text: 'Parse scheduling requests into valid JSON with title, dayOfWeek (Monday 0), startTime HH:mm, durationMinutes, recurrence, category, clarificationNeeded, and clarificationQuestion. Never guess missing time or day.' }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } }) });
  const data = await response.json();
  if (!response.ok) {
    console.error(`[parser] Gemini request failed with HTTP ${response.status}: ${data.error?.message || 'unknown error'}`);
    throw new Error(data.error?.message || 'Gemini request failed');
  }
  console.log('[parser] Gemini response received');
  const text = data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim();
  if (!text) throw new Error('Gemini returned an empty response.');
  const geminiEvent = JSON.parse(text.replace(/^```json\s*/i, '').replace(/\s*```$/, ''));
  const event = { ...geminiEvent };
  for (const key of ['dayOfWeek', 'date', 'startTime', 'endTime', 'durationMinutes', 'recurrence', 'recurrenceDays', 'startDate', 'category', 'reminderMinutes']) {
    if (extracted[key] !== null && extracted[key] !== undefined && ((key === 'recurrenceDays' && extracted[key].length) || key !== 'recurrenceDays')) event[key] = extracted[key];
  }
  if (!geminiEvent.title || geminiEvent.title.toLowerCase() === 'new event') event.title = extracted.title;
  event.clarificationNeeded = extracted.clarificationNeeded;
  event.clarificationQuestion = extracted.clarificationQuestion;
  event.issues = extracted.issues;
  console.log(`[parser] extracted rules: ${event.title} | ${event.startTime || 'time missing'} | ${event.dayOfWeek === null ? 'day missing' : namesForLog[event.dayOfWeek] || 'day set'} | ${event.durationMinutes || 'duration missing'} min`);
  return { event, source: 'gemini+rules' };
}

const namesForLog = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const { pathname } = new URL(req.url || '/', 'http://localhost');
  if (req.method === 'POST' && pathname === '/api/parse') {
    let body = ''; for await (const chunk of req) body += chunk;
    try { const { prompt } = JSON.parse(body); if (!prompt) throw new Error('A prompt is required.'); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(await parse(prompt))); } catch (error) { res.statusCode = 502; res.end(JSON.stringify({ error: error.message })); }
    return;
  }
  const requested = pathname === '/' ? '/index.html' : pathname;
  const file = normalize(join(root, requested));
  if (!file.startsWith(root)) { res.statusCode = 403; res.end('Forbidden'); return; }
  try { res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream'); res.end(await readFile(file)); } catch { res.statusCode = 404; res.end('Not found'); }
}).listen(process.env.PORT || 4173, () => console.log('Smart Week Planner running on http://localhost:4173'));
