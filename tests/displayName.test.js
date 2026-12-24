/**
 * Honorifics are a display rule, not data: the sheet keeps "Moti Upadhyay", and
 * every screen adds "Sri". That keeps search, sorting and the update form
 * working on the plain name the family typed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { displayName } from '../web/js/ui.js';

test('a man is shown with Sri', () => {
  assert.equal(displayName({ fullName: 'Moti Upadhyay', gender: 'male' }), 'Sri Moti Upadhyay');
});

test('a woman is shown with Smt.', () => {
  assert.equal(displayName({ fullName: 'Sita Devi', gender: 'female' }), 'Smt. Sita Devi');
});

test('an unknown gender still reads respectfully', () => {
  assert.equal(displayName({ fullName: 'Benkunth Nath Upadhyay' }), 'Sri Benkunth Nath Upadhyay');
});

test('a name that already carries a title is left alone', () => {
  for (const name of ['Shri Moti Upadhyay', 'Smt. Sita Devi', 'Late Ramdhani Upadhyay', 'Dr. Kuber Upadhyay']) {
    assert.equal(displayName({ fullName: name, gender: 'male' }), name);
  }
});

test('a nameless or missing record does not produce a bare title', () => {
  assert.equal(displayName({ fullName: '   ' }), '');
  assert.equal(displayName(null), '');
  assert.equal(displayName(undefined), '');
});
