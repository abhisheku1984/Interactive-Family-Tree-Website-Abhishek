import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeDuplicateRows, findDuplicateCandidates } from '../src/server/data/dedupe.js';
import { person } from './helpers.js';

test('merges repeat submissions of the same person id', () => {
  const merged = mergeDuplicateRows([
    person({ personId: 'A', fullName: 'Asha', profession: 'Teacher', rowNumber: 2 }),
    person({ personId: 'A', fullName: 'Asha', profession: '', education: 'M.A.', rowNumber: 7 }),
  ]);
  assert.equal(merged.records.length, 1);
  assert.equal(merged.records[0].profession, 'Teacher');
  assert.equal(merged.records[0].education, 'M.A.');
  assert.deepEqual(merged.records[0].mergedRows, [2, 7]);
  assert.ok(merged.issues.some((issue) => issue.code === 'duplicate_merged'));
});

test('keeps the first non-empty value and reports the disagreement', () => {
  const merged = mergeDuplicateRows([
    person({ personId: 'A', fullName: 'Asha', profession: 'Teacher', rowNumber: 2 }),
    person({ personId: 'A', fullName: 'Asha', profession: 'Lecturer', rowNumber: 7 }),
  ]);
  assert.equal(merged.records[0].profession, 'Teacher');
  const conflictIssue = merged.issues.find((issue) => issue.code === 'duplicate_conflict');
  assert.ok(conflictIssue);
  assert.equal(conflictIssue.details.conflicts[0].field, 'profession');
  assert.equal(conflictIssue.details.conflicts[0].discarded, 'Lecturer');
});

test('never lets a duplicate row override known data with blanks', () => {
  const merged = mergeDuplicateRows([
    person({ personId: 'A', fullName: 'Asha', dateOfBirth: '1970-01-01', rowNumber: 2 }),
    person({ personId: 'A', fullName: 'Asha', dateOfBirth: '', rowNumber: 3 }),
  ]);
  assert.equal(merged.records[0].dateOfBirth, '1970-01-01');
});

test('suggests same-name candidates without merging them', () => {
  const records = [
    person({ personId: 'A', fullName: 'Ram Singh', dateOfBirth: '' }),
    person({ personId: 'B', fullName: 'Ram Singh', dateOfBirth: '' }),
    person({ personId: 'C', fullName: 'Someone Else', dateOfBirth: '1980' }),
  ];
  const candidates = findDuplicateCandidates(records);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].people.length, 2);
  assert.equal(records.length, 3, 'candidates must not be merged automatically');
});

test('keeps same-name people with different birth years apart', () => {
  const records = [
    person({ personId: 'A', fullName: 'Ram Singh', dateOfBirth: '1930-05-01' }),
    person({ personId: 'B', fullName: 'Ram Singh', dateOfBirth: '1990-05-01' }),
  ];
  assert.equal(findDuplicateCandidates(records).length, 0);
});
