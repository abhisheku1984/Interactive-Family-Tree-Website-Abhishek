import test from 'node:test';
import assert from 'node:assert/strict';
import { derivePersonId, normalizePersonId, isValidPersonId } from '../src/server/lib/ids.js';

const base = { fullName: 'Ramesh Kumar', dateOfBirth: '1950-02-03', fatherId: 'FAM-AAA111' };

test('derives stable IDs regardless of formatting noise', () => {
  assert.equal(derivePersonId(base), derivePersonId({ ...base, fullName: '  ramesh   KUMAR ' }));
});

test('treats identical names with different parents as different people', () => {
  assert.notEqual(derivePersonId(base), derivePersonId({ ...base, fatherId: 'FAM-BBB222' }));
});

test('splits otherwise-identical weak records by row', () => {
  const weak = { fullName: 'Ram Singh' };
  assert.notEqual(derivePersonId(weak, 'row-5'), derivePersonId(weak, 'row-9'));
});

test('produces valid, human-readable IDs', () => {
  const id = derivePersonId(base);
  assert.match(id, /^FAM-[0-9A-HJKMNP-TV-Z]{6}$/);
  assert.ok(isValidPersonId(id));
});

test('normalises IDs from sheet cells', () => {
  assert.equal(normalizePersonId('  fam-000020 '), 'FAM-000020');
  assert.equal(normalizePersonId(''), '');
});
