import assert from 'node:assert/strict';
import test from 'node:test';
import { detectLanguage, fallbackScore, findDuplicates, metrics, staticAnalysis } from '../src/analyze.js';
import { analyzeAll } from '../src/review.js';

test('detects language from extension and content', () => {
  assert.equal(detectLanguage('a.py', ''), 'python');
  assert.equal(detectLanguage('a.js', ''), 'javascript');
  assert.equal(detectLanguage('snippet', 'def f(x):\n  return x'), 'python');
  assert.equal(detectLanguage('notes.txt', 'hello'), 'unknown');
});

test('metrics counts classes, functions and cyclomatic complexity', () => {
  const m = metrics('class A {}\nfunction f(a){ if(a && 1){ return 1 } return 2 }\n');
  assert.equal(m.classes, 1);
  assert.equal(m.functionCount, 1);
  assert.equal(m.functions[0].complexity, 3);
});

test('finds duplicate lines', () => {
  const line = 'console.log("this is a repeated line");';
  assert.equal(findDuplicates([line, line, line].join('\n'), 'a.js').length, 1);
});

test('ESLint reports unused variables and syntax errors', async () => {
  const unused = await staticAnalysis('var x = 1;', 'javascript', 'a.js');
  assert.ok(unused.some((f) => f.issue === 'no-unused-vars'));
  const bad = await staticAnalysis('function (', 'javascript', 'a.js');
  assert.ok(bad.some((f) => f.severity === 'high'));
});

test('fallback score deducts by severity and never goes below 0', () => {
  assert.equal(fallbackScore([{ severity: 'high' }, { severity: 'low' }]), 83);
  assert.equal(fallbackScore(Array(20).fill({ severity: 'high' })), 0);
});

test('AI failure still returns static results', async () => {
  const r = await analyzeAll({ code: 'var y = 2;', fileName: 'a.js', ai: async () => { throw new Error('boom'); } });
  assert.match(r.summary, /AI review unavailable/);
  assert.ok(r.findings.length > 0);
  assert.equal(typeof r.score, 'number');
});
