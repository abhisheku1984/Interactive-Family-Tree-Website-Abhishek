import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFamily } from '../src/server/data/validate.js';
import { buildGraph } from '../src/server/data/graph.js';
import { person } from './helpers.js';

function codesFor(records) {
  const graph = buildGraph(records, []);
  return validateFamily(records, graph, { now: new Date('2026-06-01T00:00:00Z') }).issues.map((issue) => issue.code);
}

test('flags a parent who is younger than their child', () => {
  const codes = codesFor([
    person({ personId: 'A', fullName: 'Parent', gender: 'male', dateOfBirth: '1990', isDeceased: true }),
    person({ personId: 'B', fullName: 'Child', fatherId: 'A', dateOfBirth: '1980', isDeceased: true }),
  ]);
  assert.ok(codes.includes('parent_not_older'));
});

test('flags a death before birth', () => {
  const codes = codesFor([person({ personId: 'A', fullName: 'A', dateOfBirth: '1980', dateOfDeath: '1970', isDeceased: true })]);
  assert.ok(codes.includes('death_before_birth'));
});

test('flags two different fathers linked through the relationships sheet', () => {
  const records = [
    person({ personId: 'F1', fullName: 'Father One', gender: 'male', dateOfBirth: '1930', isDeceased: true }),
    person({ personId: 'F2', fullName: 'Father Two', gender: 'male', dateOfBirth: '1931', isDeceased: true }),
    person({ personId: 'K', fullName: 'Child', dateOfBirth: '1960', isDeceased: true }),
  ];
  const graph = buildGraph(records, [
    { type: 'parent-child', from: 'F1', to: 'K', role: 'father' },
    { type: 'parent-child', from: 'F2', to: 'K', role: 'father' },
  ]);
  const issues = validateFamily(records, graph).issues.map((issue) => issue.code);
  assert.ok(issues.includes('multiple_fathers'));
});

test('flags a person with no relationships at all', () => {
  const codes = codesFor([person({ personId: 'A', fullName: 'Lonely', dateOfDeath: '1990', isDeceased: true })]);
  assert.ok(codes.includes('unconnected_person'));
});

test('warns when a living person has no consent', () => {
  const codes = codesFor([person({ personId: 'A', fullName: 'Living', dateOfBirth: '1990', consentGiven: false })]);
  assert.ok(codes.includes('consent_missing'));
});

test('flags an implausible age', () => {
  const codes = codesFor([person({ personId: 'A', fullName: 'Old', dateOfBirth: '1850', isDeceased: true })]);
  assert.ok(codes.includes('implausible_age'));
});

test('reports a clean family with no errors', () => {
  const records = [
    person({ personId: 'A', fullName: 'Father', gender: 'male', dateOfBirth: '1930', dateOfDeath: '2000', isDeceased: true }),
    person({ personId: 'B', fullName: 'Child', fatherId: 'A', dateOfBirth: '1960', dateOfDeath: '2020', isDeceased: true }),
  ];
  const graph = buildGraph(records, []);
  const { issues, summary } = validateFamily(records, graph, { now: new Date('2026-06-01T00:00:00Z') });
  assert.equal(summary.error, 0, issues.map((i) => `${i.code}: ${i.message}`).join('\n'));
});
