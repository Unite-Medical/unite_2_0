import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/pages/TrackOrder.jsx', import.meta.url), 'utf8');

test('TrackOrder uses the shared shipment progression export', () => {
  assert.match(source, /\bSHIPMENT_PROGRESSION\b/);
  assert.doesNotMatch(source, /\bPROGRESSION\b/);
});
