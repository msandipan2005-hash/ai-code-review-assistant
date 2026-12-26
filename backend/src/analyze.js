import { ESLint } from 'eslint';
import globals from 'globals';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function detectLanguage(name = '', code = '') {
  const ext = path.extname(name).toLowerCase();
  if (['.js', '.jsx', '.mjs', '.cjs'].includes(ext)) return 'javascript';
  if (ext === '.py') return 'python';
  if (/^\s*(def \w+\(|from \w+ import|import \w+\s*$)/m.test(code)) return 'python';
  if (/\b(const|let|function)\b|=>/.test(code)) return 'javascript';
  return 'unknown';
}

// ---------- Complexity metrics (language-agnostic approximation) ----------
const FN = /\b(function\s*\w*|def\s+\w+)\s*\(|\b\w+\s*=\s*(async\s*)?\([^)]*\)\s*=>/;
const DEC = /\b(if|elif|for|while|case|catch|except|and|or)\b|&&|\|\||\?[^?.:]/g;
const cc = (s) => 1 + (s.match(DEC) || []).length;

export function metrics(code) {
  const lines = code.split('\n');
  const starts = lines.flatMap((l, i) => (FN.test(l) ? [i] : []));
  const functions = starts.map((s, k) => {
    const l = lines[s];
    const name = (l.match(/(?:function|def)\s+(\w+)/) || l.match(/(\w+)\s*=/) || [])[1] || 'anonymous';
    const body = lines.slice(s, starts[k + 1] ?? lines.length).join('\n');
    return { name, line: s + 1, complexity: cc(body) };
  });
  return {
    loc: lines.filter((l) => l.trim() && !/^\s*(\/\/|#)/.test(l)).length,
    classes: (code.match(/^\s*class\s+\w+/gm) || []).length,
    functionCount: functions.length,
    cyclomatic: cc(code),
    functions,
  };
}

// ---------- Static analysis ----------
export function findDuplicates(code, file) {
  const seen = new Map();
  code.split('\n').forEach((l, i) => {
    const t = l.trim();
    if (t.length > 25 && !/^(\/\/|#|\*|import )/.test(t)) seen.set(t, [...(seen.get(t) || []), i + 1]);
  });
  return [...seen]
    .filter(([, ls]) => ls.length >= 3)
    .map(([, ls]) => ({
      severity: 'low',
      issue: 'Duplicate code',
      explanation: `This line appears ${ls.length} times (lines ${ls.join(', ')}).`,
      suggested_fix: 'Extract repeated logic into a function or constant.',
      file_name: file,
      line_number: ls[0],
    }));
}

async function eslint(code, file) {
  try {
    const linter = new ESLint({
      overrideConfigFile: true,
      overrideConfig: [{
        files: ['**/*.js'],
        languageOptions: {
          ecmaVersion: 'latest',
          sourceType: 'module',
          globals: { ...globals.browser, ...globals.node },
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: {
          'no-unused-vars': 'warn', 'no-undef': 'error', 'no-var': 'warn', eqeqeq: 'warn',
          'no-dupe-keys': 'error', 'no-unreachable': 'error', 'no-eval': 'error', 'no-empty': 'warn',
        },
      }],
    });
    const [res] = await linter.lintText(code, { filePath: 'snippet.js' });
    return res.messages.map((m) => ({
      severity: m.fatal || m.severity === 2 ? 'high' : 'medium',
      issue: m.ruleId || 'Syntax error',
      explanation: m.message,
      suggested_fix: m.fix ? 'Auto-fixable with ESLint --fix.' : 'Review and correct the flagged code.',
      file_name: file,
      line_number: m.line,
    }));
  } catch {
    return [];
  }
}

async function pylint(code, file) {
  const dir = await mkdtemp(path.join(tmpdir(), 'review-'));
  const f = path.join(dir, 'snippet.py');
  try {
    await writeFile(f, code);
    const out = await new Promise((resolve) => {
      let o = '';
      const p = spawn('pylint', ['--output-format=json', f]);
      p.stdout.on('data', (d) => (o += d));
      p.on('error', () => resolve('[]')); // pylint not installed
      p.on('close', () => resolve(o || '[]'));
    });
    return JSON.parse(out).map((m) => ({
      severity: ['error', 'fatal'].includes(m.type) ? 'high' : m.type === 'warning' ? 'medium' : 'low',
      issue: m.symbol,
      explanation: m.message,
      suggested_fix: `See Pylint ${m['message-id']} (${m.symbol}).`,
      file_name: file,
      line_number: m.line,
    }));
  } catch {
    return [];
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function staticAnalysis(code, language, file) {
  const found = language === 'javascript' ? await eslint(code, file) : language === 'python' ? await pylint(code, file) : [];
  return [...found, ...findDuplicates(code, file)];
}

export function fallbackScore(findings) {
  const pts = { high: 15, medium: 7, low: 2 };
  return Math.max(0, 100 - findings.reduce((s, f) => s + (pts[f.severity] || 0), 0));
}
