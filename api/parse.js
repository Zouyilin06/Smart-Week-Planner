const schema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    dayOfWeek: { type: ['integer', 'null'], description: 'Monday is 0 and Sunday is 6.' },
    date: { type: ['string', 'null'], description: 'ISO date when the user gave an exact date.' },
    startTime: { type: ['string', 'null'], description: '24-hour HH:mm.' },
    endTime: { type: ['string', 'null'], description: '24-hour HH:mm.' },
    durationMinutes: { type: ['integer', 'null'] },
    recurrence: { type: 'string', enum: ['once', 'daily', 'weekdays', 'weekly', 'biweekly', 'custom'] },
    recurrenceDays: { type: 'array', items: { type: 'integer' } },
    startDate: { type: ['string', 'null'] },
    endDate: { type: ['string', 'null'] },
    location: { type: ['string', 'null'] },
    notes: { type: ['string', 'null'] },
    category: { type: 'string', enum: ['classes', 'study', 'work', 'exercise', 'appointments', 'personal'] },
    reminderMinutes: { type: ['integer', 'null'] },
    clarificationNeeded: { type: 'boolean' },
    clarificationQuestion: { type: ['string', 'null'] }
  },
  required: ['title', 'dayOfWeek', 'date', 'startTime', 'endTime', 'durationMinutes', 'recurrence', 'recurrenceDays', 'startDate', 'endDate', 'location', 'notes', 'category', 'reminderMinutes', 'clarificationNeeded', 'clarificationQuestion']
};

function fallback(prompt) {
  const lower = prompt.toLowerCase();
  const dayNames = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const dayOfWeek = dayNames.findIndex(day => lower.includes(day));
  const timeMatch = lower.match(/(?:at|from)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  let hour = timeMatch ? Number(timeMatch[1]) : null;
  const minute = timeMatch && timeMatch[2] ? Number(timeMatch[2]) : 0;
  if (hour !== null && timeMatch[3]?.toLowerCase() === 'pm' && hour < 12) hour += 12;
  if (hour !== null && timeMatch[3]?.toLowerCase() === 'am' && hour === 12) hour = 0;
  const durationMatch = lower.match(/(\d+)\s*(hour|hours|hr|hrs|minute|minutes|min|mins)/);
  const durationMinutes = durationMatch ? Number(durationMatch[1]) * (/hour|hr/.test(durationMatch[2]) ? 60 : 1) : 60;
  const title = prompt.replace(/\b(every|on|at|from|for|tomorrow|today|this|next)\b.*$/i, '').trim() || 'New event';
  return { title, dayOfWeek: dayOfWeek < 0 ? null : dayOfWeek, date: null, startTime: hour === null ? null : `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, endTime: null, durationMinutes, recurrence: /every|each|weekly|monday|tuesday|wednesday|thursday|friday|saturday|sunday/i.test(prompt) ? 'weekly' : 'once', recurrenceDays: dayOfWeek < 0 ? [] : [dayOfWeek], startDate: null, endDate: null, location: null, notes: null, category: /gym|run|workout|basketball/i.test(lower) ? 'exercise' : 'personal', reminderMinutes: null, clarificationNeeded: hour === null || dayOfWeek < 0, clarificationQuestion: hour === null ? 'What time should this event start?' : dayOfWeek < 0 ? 'Which day should this event happen?' : null };
}

function geminiSchema(value) {
  if (Array.isArray(value)) return value.map(geminiSchema);
  if (value && typeof value === 'object') {
    const converted = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === 'type') converted[key] = typeof item === 'string' ? item.toUpperCase() : item;
      else if (key === 'properties') converted[key] = Object.fromEntries(Object.entries(item).map(([name, child]) => [name, geminiSchema(child)]));
      else if (key === 'items') converted[key] = geminiSchema(item);
      else if (key === 'additionalProperties') continue;
      else converted[key] = item;
    }
    return converted;
  }
  return value;
}

function parseGeminiText(data) {
  const text = data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim();
  if (!text) throw new Error(data.error?.message || 'Gemini returned an empty response.');
  return JSON.parse(text.replace(/^```json\s*/i, '').replace(/\s*```$/, ''));
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt) return res.status(400).json({ error: 'A prompt is required.' });
  const { parseNaturalLanguage, parsePlannerCommand } = await import('../parser.mjs');
  const context = {
    currentDate: typeof req.body?.currentDate === 'string' ? req.body.currentDate : new Date().toISOString().slice(0, 10),
    weekStart: typeof req.body?.weekStart === 'string' ? req.body.weekStart : null,
    timezone: typeof req.body?.timezone === 'string' && req.body.timezone.trim() ? req.body.timezone.trim() : 'UTC',
    startHour: Number.isFinite(Number(req.body?.startHour)) ? Number(req.body.startHour) : 8,
    endHour: Number.isFinite(Number(req.body?.endHour)) ? Number(req.body.endHour) : 20,
    scheduleContext: Array.isArray(req.body?.scheduleContext) ? req.body.scheduleContext : []
  };
  const cmdResult = parsePlannerCommand(prompt, context);
  const extracted = cmdResult.event || parseNaturalLanguage(prompt, context.currentDate);
  if (cmdResult.intent !== 'create' || (Array.isArray(cmdResult.events) && cmdResult.events.length > 1)) {
    return res.status(200).json({ ...cmdResult, source: 'local-rules' });
  }
  if (process.env.OPENROUTER_API_KEY) {
    const model = (process.env.OPENROUTER_MODEL || 'baidu/ernie-5.5-flash-preview:free').replace(/["'\\\r\n].*$/, '').trim();
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:4173', 'X-Title': 'Smart Week Planner' },
      body: JSON.stringify({ model, temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: 'Parse calendar requests into valid JSON. Never guess missing times or days. Monday is day 0. Return title, dayOfWeek, recurrenceDays, startTime HH:mm, endTime HH:mm, durationMinutes, recurrence, category, location, reminderMinutes, clarificationNeeded, clarificationQuestion.' }, { role: 'user', content: JSON.stringify({ currentDate: context.currentDate, timezone: context.timezone, scheduleContext: context.scheduleContext.slice(0, 20), prompt }) }] })
    });
    const data = await response.json();
    if (!response.ok) return res.status(502).json({ error: data.error?.message || 'The OpenRouter parser is unavailable.' });
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) return res.status(502).json({ error: 'OpenRouter returned an empty response.' });
    const modelEvent = JSON.parse(text.replace(/^```json\s*/i, '').replace(/\s*```$/, ''));
    const event = { ...modelEvent };
    for (const key of ['dayOfWeek', 'date', 'startTime', 'endTime', 'durationMinutes', 'recurrence', 'recurrenceDays', 'startDate', 'category', 'reminderMinutes']) {
      if (extracted[key] !== null && extracted[key] !== undefined && ((key === 'recurrenceDays' && extracted[key].length) || key !== 'recurrenceDays')) event[key] = extracted[key];
    }
    if (!modelEvent.title || modelEvent.title.toLowerCase() === 'new event') event.title = extracted.title;
    event.clarificationNeeded = extracted.clarificationNeeded;
    event.clarificationQuestion = extracted.clarificationQuestion;
    event.issues = extracted.issues;
    return res.status(200).json({ intent: 'create', events: [event], event, source: 'openrouter+rules' });
  }
  if (!process.env.GEMINI_API_KEY) return res.status(200).json({ ...cmdResult, event: extracted, source: 'local-rules' });

  const model = (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite').replace(/["'\\\r\n].*$/, '').trim();
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: 'You parse natural-language scheduling requests. Never guess a missing time, date, or recurrence detail. Monday is day 0. Use the current date and timezone supplied by the user. Return only valid JSON.' }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify({ currentDate: context.currentDate, timezone: context.timezone, prompt }) }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: geminiSchema(schema) }
    })
  });
  const data = await response.json();
  if (!response.ok) return res.status(502).json({ error: data.error?.message || 'The Gemini parser is unavailable.' });
  const geminiEvent = parseGeminiText(data);
  const event = { ...geminiEvent };
  for (const key of ['dayOfWeek', 'date', 'startTime', 'endTime', 'durationMinutes', 'recurrence', 'recurrenceDays', 'startDate', 'category', 'reminderMinutes']) {
    if (extracted[key] !== null && extracted[key] !== undefined && ((key === 'recurrenceDays' && extracted[key].length) || key !== 'recurrenceDays')) event[key] = extracted[key];
  }
  if (!geminiEvent.title || geminiEvent.title.toLowerCase() === 'new event') event.title = extracted.title;
  event.clarificationNeeded = extracted.clarificationNeeded;
  event.clarificationQuestion = extracted.clarificationQuestion;
  event.issues = extracted.issues;
  return res.status(200).json({ intent: 'create', events: [event], event, source: 'gemini+rules' });
};
