const PROMPT = `You are a senior code reviewer. Review the code and reply with JSON only:
{"overall_score":0-100,"summary":"...","documentation":"markdown docs for functions/classes",
"findings":[{"severity":"high|medium|low","issue":"...","explanation":"...","suggested_fix":"...","line_number":1}]}
Cover bugs, code smells, naming, performance, security, best practices and refactoring.`;

export async function aiReview(code, language, staticFindings) {
  if (!process.env.OPENAI_API_KEY) {
    return { overall_score: null, summary: 'AI review skipped: OPENAI_API_KEY is not set.', documentation: '', findings: [] };
  }
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: PROMPT },
        {
          role: 'user',
          content: `Language: ${language}\nStatic analysis already found: ${JSON.stringify(
            staticFindings.slice(0, 20).map((f) => `${f.issue} (line ${f.line_number})`),
          )}\n\nCode:\n${code.slice(0, 20000)}`,
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI API ${res.status}`);
  const data = await res.json();
  const out = JSON.parse(data.choices[0].message.content);
  return { documentation: '', findings: [], ...out };
}
