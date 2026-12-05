import { parseNaturalLanguage, parsePlannerCommand } from '../../parser.mjs';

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

  const context = {
    currentDate: typeof body.currentDate === 'string' ? body.currentDate : new Date().toISOString().slice(0, 10),
    weekStart: typeof body.weekStart === 'string' ? body.weekStart : null,
    timezone: typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : 'UTC',
    startHour: Number.isFinite(Number(body.startHour)) ? Number(body.startHour) : 8,
    endHour: Number.isFinite(Number(body.endHour)) ? Number(body.endHour) : 20,
    scheduleContext: Array.isArray(body.scheduleContext) ? body.scheduleContext : []
  };

  const cmdResult = parsePlannerCommand(prompt, context);
  const extracted = cmdResult.event || parseNaturalLanguage(prompt, context.currentDate);
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) return Response.json({ ...cmdResult, event: extracted, source: 'local-rules' });

  // Deterministic multi-intent commands handled directly without extra latency
  if (cmdResult.intent !== 'create' || (Array.isArray(cmdResult.events) && cmdResult.events.length > 1)) {
    return Response.json({ ...cmdResult, source: 'local-rules' });
  }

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
        { role: 'user', content: JSON.stringify({ currentDate: context.currentDate, timezone: context.timezone, scheduleContext: context.scheduleContext.slice(0, 20), prompt }) }
      ]
    })
  });

  const data = await response.json();
  if (!response.ok) return Response.json({ error: data.error?.message || 'The OpenRouter parser is unavailable.' }, { status: 502 });
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) return Response.json({ error: 'OpenRouter returned an empty response.' }, { status: 502 });

  try {
    const modelEvent = JSON.parse(content.replace(/^```json\s*/i, '').replace(/\s*```$/, ''));
    const merged = mergeWithRules(modelEvent, extracted);
    return Response.json({ intent: 'create', events: [merged], event: merged, source: 'openrouter+rules' });
  } catch {
    return Response.json({ error: 'OpenRouter returned invalid JSON.' }, { status: 502 });
  }
}
