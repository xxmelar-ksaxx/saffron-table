export async function deepSeekJson(
  apiKey,
  instructions,
  payload,
  {maxTokens = 1300, timeoutMs = 15000} = {},
) {
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + apiKey,
    },
    body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
      thinking: {type: 'disabled'},
      temperature: 0,
      max_tokens: maxTokens,
      response_format: {type: 'json_object'},
      messages: [
        {role: 'system', content: instructions},
        {role: 'user', content: JSON.stringify(payload)},
      ],
    }),
  });
  if (!response.ok) throw new Error('Menu assistant unavailable');
  return JSON.parse((await response.json()).choices[0].message.content);
}
