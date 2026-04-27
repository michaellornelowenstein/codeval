/**
 * detector.test.js
 * Tests for stack/language detection.
 * Run: node --test tests/detector.test.js
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectFile, Stack } from '../src/analyzers/detector.js';

test('detects .cs as dotnet', () => {
  assert.equal(detectFile('PolicyHandler.cs'), Stack.DOTNET);
});

test('detects .ts as nodejs-typescript', () => {
  assert.equal(detectFile('service.ts'), Stack.NODE_TS);
});

test('detects .py as python', () => {
  assert.equal(detectFile('main.py'), Stack.PYTHON);
});

test('detects .csproj as dotnet', () => {
  assert.equal(detectFile('MSI.Core.Apis.csproj'), Stack.DOTNET);
});

test('returns unknown for unrecognized extension', () => {
  assert.equal(detectFile('README.md'), Stack.UNKNOWN);
});

test('detects .js as nodejs-typescript', () => {
  assert.equal(detectFile('server.js'), Stack.NODE_TS);
});