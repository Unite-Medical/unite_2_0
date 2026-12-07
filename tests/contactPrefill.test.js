import test from 'node:test';
import assert from 'node:assert/strict';
import { getContactPrefill } from '../src/lib/contactPrefill.js';

const session = { name: '  Taylor  Van Morgan  ', email: 'taylor@example.test' };
const organization = { name: 'Harborview Surgical Center' };
const blank = { first: '', last: '', org: '', email: '', message: '' };
const message = "Didn't receive the signing link for quote Q-260418.";

test('quote support prefills the signed-in buyer and signing-link message', () => {
  assert.deepEqual(getContactPrefill({ quote: ' Q-260418 ', session, organization }), {
    first: 'Taylor', last: 'Van Morgan', org: 'Harborview Surgical Center', email: 'taylor@example.test', message,
  });
});

test('a signed-out quote visitor gets the quote message but no identity fields', () => {
  assert.deepEqual(getContactPrefill({ quote: 'Q-260418', organization }), { ...blank, message });
});

test('the ordinary contact form stays blank, and document requests keep their existing message', () => {
  assert.deepEqual(getContactPrefill({ session, organization }), blank);
  assert.deepEqual(getContactPrefill({ quote: '  ', document: 'Unite capability statement', session, organization }), {
    ...blank, message: 'Please send Unite capability statement.',
  });
});
