/**
 * static-scan.test.js
 * Node built-in test runner tests for the static scanner.
 * Run: node --test tests/static-scan.test.js
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staticScan } from '../src/analyzers/static-scan.js';

test('detects AWS access key', () => {
  const src = `const key = "AKIAIOSFODNN7EXAMPLE";`;
  const result = staticScan(src, 'test.ts', ['nodejs-typescript']);
  assert.ok(result.secrets.length > 0, 'should find a secret');
  assert.ok(result.secrets[0].name.includes('AWS'), 'should name the AWS key');
  assert.ok(result.hasSecrets);
});

test('detects JSON password field', () => {
  const src = `{ "password": "supersecret123", "user": "admin" }`;
  const result = staticScan(src, 'appsettings.json', ['dotnet']);
  assert.ok(result.secrets.length > 0);
});

test('detects Thread.Sleep (dotnet smell)', () => {
  const src = `\nThread.Sleep(5000);\n`;
  const result = staticScan(src, 'Handler.cs', ['dotnet']);
  const smell = result.smells.find(s => s.name === 'Thread.Sleep');
  assert.ok(smell, 'Thread.Sleep should be flagged');
  assert.equal(smell.severity, 'MAJOR');
});

test('does not flag Thread.Sleep for non-dotnet stack', () => {
  const src = `\nThread.Sleep(5000);\n`;
  const result = staticScan(src, 'Handler.ts', ['nodejs-typescript']);
  const smell = result.smells.find(s => s.name === 'Thread.Sleep');
  assert.equal(smell, undefined, 'should not flag Thread.Sleep for TS stack');
});

test('detects empty catch block', () => {
  const src = `try { doThing(); } catch (e) {}`;
  const result = staticScan(src, 'file.ts', ['nodejs-typescript']);
  const smell = result.smells.find(s => s.name === 'Empty catch');
  assert.ok(smell);
  assert.equal(smell.severity, 'MAJOR');
});

test('detects TODO', () => {
  const src = `// TODO: implement payment flow\nconst x = 1;`;
  const result = staticScan(src, 'factory.ts', ['nodejs-typescript']);
  const smell = result.smells.find(s => s.name === 'TODO / FIXME');
  assert.ok(smell);
});

test('detects hardcoded localhost', () => {
  const src = `const url = "http://localhost:5000/api";`;
  const result = staticScan(src, 'client.ts', ['nodejs-typescript']);
  const smell = result.smells.find(s => s.name === 'Hardcoded localhost');
  assert.ok(smell);
  assert.equal(smell.severity, 'MAJOR');
});

test('cyclomatic proxy counts branches', () => {
  const src = `if (a) { } else if (b) { } for (let i=0;i<10;i++) { } while (true) {}`;
  const result = staticScan(src, 'complex.cs', ['dotnet']);
  assert.ok(result.cyclomaticProxy >= 4);
});

test('clean source returns no secrets', () => {
  const src = `public class PolicyService {\n  public async Task HandleAsync(PolicyCommand cmd) {\n    return await _repo.SaveAsync(cmd.ToEntity());\n  }\n}`;
  const result = staticScan(src, 'PolicyService.cs', ['dotnet']);
  assert.equal(result.secrets.length, 0);
  assert.ok(!result.hasSecrets);
});