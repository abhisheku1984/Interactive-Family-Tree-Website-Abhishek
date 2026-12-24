import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePeople, normalizeRelationships, mapHeaders } from '../src/server/data/normalize.js';

test('maps varied Google Form headers onto canonical fields', () => {
  const { records, tableIssues } = normalizePeople({
    headers: ['Timestamp', 'name of person', 'SEX', 'D.O.B', "Father's Name", 'Native Village', 'Privacy Setting'],
    rows: [{ rowNumber: 2, cells: ['2026-01-01', 'Asha', 'F', '1970', 'Mohan', 'Rampur', 'Family only'] }],
  });
  assert.equal(records.length, 1);
  const [record] = records;
  assert.equal(record.fullName, 'Asha');
  assert.equal(record.gender, 'female');
  assert.equal(record.dateOfBirth, '1970');
  assert.equal(record.fatherName, 'Mohan');
  assert.equal(record.ancestralVillage, 'Rampur');
  assert.equal(record.visibility, 'family');
  assert.equal(tableIssues.length, 0);
});

test('inverts an "Alive" column into isDeceased', () => {
  const { records } = normalizePeople({
    headers: ['Full Name', 'Alive'],
    rows: [
      { rowNumber: 2, cells: ['Living Person', 'Yes'] },
      { rowNumber: 3, cells: ['Departed Person', 'No'] },
    ],
  });
  assert.equal(records[0].isDeceased, false);
  assert.equal(records[1].isDeceased, true);
});

test('flags a missing name column and skips blank rows', () => {
  const { records, tableIssues } = normalizePeople({ headers: ['Colour'], rows: [{ rowNumber: 2, cells: ['blue'] }] });
  assert.equal(records.length, 0);
  assert.ok(tableIssues.some((issue) => issue.code === 'missing_name_column'));
});

test('records a row without a name as an error instead of dropping it silently', () => {
  const { records, issues } = normalizePeople({
    headers: ['Full Name', 'Date of Birth'],
    rows: [{ rowNumber: 5, cells: ['', '1950'] }],
  });
  assert.equal(records.length, 0);
  assert.ok(issues.some((issue) => issue.code === 'missing_name' && issue.rowNumber === 5));
});

test('upgrades http photo links and explains unusable ones', () => {
  const { records, issues } = normalizePeople({
    headers: ['Full Name', 'Photograph'],
    rows: [
      { rowNumber: 2, cells: ['A', 'http://example.com/a.jpg'] },
      { rowNumber: 3, cells: ['B', 'not a url'] },
    ],
  });
  assert.equal(records[0].photoUrl, 'https://example.com/a.jpg');
  assert.equal(records[1].photoUrl, '');
  assert.ok(issues.some((issue) => issue.code === 'photo_url'));
});

test('reports duplicate columns pointing at the same field', () => {
  const { tableIssues } = normalizePeople({ headers: ['Full Name', 'Name'], rows: [] });
  assert.ok(tableIssues.some((issue) => issue.code === 'duplicate_columns'));
});

test('maps relationships and skips self-references', () => {
  const { edges, issues } = normalizeRelationships({
    headers: ['Type', 'From Person ID', 'To Person ID', 'Status'],
    rows: [
      { rowNumber: 2, cells: ['Spouse', 'A', 'B', 'Married'] },
      { rowNumber: 3, cells: ['Parent', 'C', 'C', ''] },
      { rowNumber: 4, cells: ['Nonsense', 'D', 'E', ''] },
    ],
  });
  assert.equal(edges.length, 1);
  assert.equal(edges[0].type, 'spouse');
  assert.ok(issues.some((issue) => issue.code === 'relationship_self'));
  assert.ok(issues.some((issue) => issue.code === 'relationship_type'));
});

test('recognises the possessive ID headers the admin docs recommend', () => {
  const { fieldToIndex, tableIssues } = normalizePeople({
    headers: ['Full Name', 'Father’s   Person  ID', "Mother's Person ID", "Spouse's Person ID"],
    rows: [],
  });
  assert.equal(fieldToIndex.get('fatherId'), 1);
  assert.equal(fieldToIndex.get('motherId'), 2);
  assert.equal(fieldToIndex.get('spouseIds'), 3);
  assert.equal(tableIssues.filter((issue) => issue.code === 'unmapped_columns').length, 0);
});
