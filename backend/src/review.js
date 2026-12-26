import { detectLanguage, fallbackScore, metrics, staticAnalysis } from './analyze.js';

// Two-stage review: static analysis -> AI review. AI failure never loses the static results.
export async function analyzeAll({ code, fileName, language, ai }) {
  const lang = language || detectLanguage(fileName, code);
  const staticFindings = (await staticAnalysis(code, lang, fileName)).map((f) => ({ ...f, source: 'static' }));
  let aiRes;
  try {
    aiRes = await ai(code, lang, staticFindings);
  } catch (e) {
    aiRes = { overall_score: null, summary: `AI review unavailable: ${e.message}`, documentation: '', findings: [] };
  }
  const findings = [...staticFindings, ...(aiRes.findings || []).map((f) => ({ ...f, source: 'ai' }))];
  return {
    language: lang,
    findings,
    metrics: metrics(code),
    score: aiRes.overall_score ?? fallbackScore(findings),
    summary: aiRes.summary || `${findings.length} issue(s) found by static analysis.`,
    documentation: aiRes.documentation || '',
  };
}
