import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/pages/AccountOrder.jsx', import.meta.url), 'utf8');

test('AccountOrder imports the cart store used by Saved lists', () => {
  assert.match(source, /import\s+\{\s*cartStore\s*\}\s+from\s+['"]\.\.\/store\/cart\.js['"]/);
  assert.match(source, /const cartItems = cartStore\.items;/);
});
