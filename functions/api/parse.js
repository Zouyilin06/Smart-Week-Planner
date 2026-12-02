import { parseNaturalLanguage } from '../../parser.mjs';

function cleanModel(value) {
  return (value || 'baidu/ernie-5.5-flash-preview:free').replace(/["'\\\r\n].*$/, '').trim();
}

function mergeWithRules(modelEvent, extracted) {
  const event = { ...modelEvent };
  for (const key of ['dayOfWeek', 'date', 'startTime', 'endTime', 'durationMinutes', 'recurrence', 'recurrenceDays', 'startDate', 'category', 'reminderMinutes']) {
    const value = extracted[key];
    if (value !== null && value !== undefined && (key !== 'recurrenceDays' || value.length)) event[key] = value;
  }
  if (!modelEvent.title || modelEvent.title.toLowerCase() === 'new event') event.title = extracted.title;
  event.clarificationNeeded = extracted.clarificationNeeded;
  event.clarificationQuestion = extracted.clarificationQuestion;
  event.issues = extracted.issues;
  return event;
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) return Response.json({ error: 'A prompt is required.' }, { status: 400 });

  const extracted = parseNaturalLanguage(prompt, new Date());
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) return Response.json({ event: extracted, source: 'local-rules' });

  const model = cleanModel(env.OPENROUTER_MODEL);
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': env.OPENROUTER_SITE_URL || new URL(request.url).origin,
      'X-Title': 'Smart Week Planner'
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Parse calendar requests into valid JSON. Never guess missing times or days. Monday is day 0. Return title, dayOfWeek, recurrenceDays, startTime HH:mm, endTime HH:mm, durationMinutes, recurrence, category, location, reminderMinutes, clarificationNeeded, clarificationQuestion. Preserve explicit facts from the user.' },
        { role: 'user', content: JSON.stringify({ currentDate: new Date().toISOString().slice(0, 10), timezone: 'Asia/Shanghai', prompt }) }
      ]
    })
  });

  const data = await response.json();
  if (!response.ok) return Response.json({ error: data.error?.message || 'The OpenRouter parser is unavailable.' }, { status: 502 });
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) return Response.json({ error: 'OpenRouter returned an empty response.' }, { status: 502 });

  try {
    const modelEvent = JSON.parse(content.replace(/^```json\s*/i, '').replace(/\s*```$/, ''));
    return Response.json({ event: mergeWithRules(modelEvent, extracted), source: 'openrouter+rules' });
  } catch {
    return Response.json({ error: 'OpenRouter returned invalid JSON.' }, { status: 502 });
  }
}
