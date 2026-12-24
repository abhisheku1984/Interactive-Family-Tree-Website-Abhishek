import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, relativesOf, resolveNameReferences, ancestorsOf } from '../src/server/data/graph.js';
import { person } from './helpers.js';

function family() {
  return [
    person({ personId: 'A', fullName: 'Grandfather', gender: 'male', spouseIds: ['B'] }),
    person({ personId: 'B', fullName: 'Grandmother', gender: 'female', spouseIds: ['A'] }),
    person({ personId: 'C', fullName: 'Father', gender: 'male', fatherId: 'A', motherId: 'B', spouseIds: ['D'] }),
    person({ personId: 'D', fullName: 'Mother', gender: 'female', spouseIds: ['C'] }),
    person({ personId: 'E', fullName: 'Uncle', gender: 'male', fatherId: 'A', motherId: 'B' }),
    person({ personId: 'F', fullName: 'Me', gender: 'male', fatherId: 'C', motherId: 'D' }),
    person({ personId: 'G', fullName: 'Sister', gender: 'female', fatherId: 'C', motherId: 'D' }),
    person({ personId: 'H', fullName: 'Cousin', gender: 'male', fatherId: 'E' }),
  ];
}

test('derives children, siblings and grandparents from parent links', () => {
  const graph = buildGraph(family(), []);
  assert.deepEqual([...graph.childIdsOf.get('A')].sort(), ['C', 'E']);
  assert.deepEqual([...graph.siblingIdsOf.get('F')].sort(), ['G']);
  const relatives = relativesOf(graph, 'F');
  assert.equal(relatives.fatherId, 'C');
  assert.equal(relatives.motherId, 'D');
  assert.deepEqual(relatives.grandparentIds.sort(), ['A', 'B']);
  assert.deepEqual(relatives.uncleAuntIds, ['E']);
  assert.deepEqual(relatives.cousinIds, ['H']);
});

test('numbers generations from the oldest ancestor down', () => {
  const graph = buildGraph(family(), []);
  assert.equal(graph.generations.get('A'), 0);
  assert.equal(graph.generations.get('C'), 1);
  assert.equal(graph.generations.get('F'), 2);
  assert.equal(graph.generations.get('H'), 2);
});

test('aligns a married-in spouse with their partner instead of leaving them at generation 0', () => {
  const graph = buildGraph(family(), []);
  // D has no parents of her own but is married to C (generation 1).
  assert.equal(graph.generations.get('D'), 1);
});

test('records a half-sibling separately from a full sibling', () => {
  const records = [
    person({ personId: 'P1', fullName: 'Parent One', gender: 'male' }),
    person({ personId: 'P2', fullName: 'Parent Two', gender: 'female' }),
    person({ personId: 'P3', fullName: 'Other Parent', gender: 'female' }),
    person({ personId: 'K1', fullName: 'Child One', fatherId: 'P1', motherId: 'P2' }),
    person({ personId: 'K2', fullName: 'Full Sibling', fatherId: 'P1', motherId: 'P2' }),
    person({ personId: 'K3', fullName: 'Half Sibling', fatherId: 'P1', motherId: 'P3' }),
  ];
  const graph = buildGraph(records, []);
  const relatives = relativesOf(graph, 'K1');
  assert.deepEqual(relatives.siblingIds.sort(), ['K2', 'K3']);
  assert.deepEqual(relatives.fullSiblingIds, ['K2']);
  assert.deepEqual(relatives.halfSiblingIds, ['K3']);
});

test('reports a dangling parent reference instead of throwing', () => {
  const graph = buildGraph([person({ personId: 'X', fullName: 'Orphan', fatherId: 'MISSING' })], []);
  assert.equal(graph.people.size, 1);
  const issue = graph.issues.find((entry) => entry.code === 'missing_reference');
  assert.ok(issue);
  assert.match(issue.message, /MISSING/);
});

test('breaks and reports an ancestry cycle', () => {
  const records = [
    person({ personId: 'A', fullName: 'A', fatherId: 'B' }),
    person({ personId: 'B', fullName: 'B', fatherId: 'A' }),
  ];
  const graph = buildGraph(records, []);
  assert.ok(graph.issues.some((issue) => issue.code === 'ancestry_cycle'));
  assert.equal(graph.people.size, 2);
});

test('ignores a self-parent link', () => {
  const graph = buildGraph([person({ personId: 'S', fullName: 'Self', fatherId: 'S' })], []);
  assert.ok(graph.issues.some((issue) => issue.code === 'self_parent'));
  assert.equal(graph.parentIdsOf.get('S').size, 0);
});

test('merges relationship-sheet edges with column-derived links', () => {
  const graph = buildGraph(family(), [{ type: 'spouse', from: 'E', to: 'Z1', status: 'married' }]);
  // Z1 does not exist -> reported, not applied.
  assert.ok(graph.issues.some((issue) => issue.code === 'missing_reference'));
  assert.equal(graph.spouseIdsOf.get('E').size, 0);
});

test('resolves unique names but refuses to guess between duplicates', () => {
  const records = [
    person({ personId: 'A', fullName: 'Ramesh Kumar' }),
    person({ personId: 'B', fullName: 'Duplicate Name' }),
    person({ personId: 'C', fullName: 'Duplicate Name' }),
    person({ personId: 'K', fullName: 'Child', fatherName: 'Ramesh Kumar' }),
    person({ personId: 'L', fullName: 'Other Child', fatherName: 'Duplicate Name' }),
  ];
  const { issues, resolved } = resolveNameReferences(records);
  assert.equal(records.find((r) => r.personId === 'K').fatherId, 'A');
  assert.equal(resolved, 1);
  assert.ok(issues.some((issue) => issue.code === 'ambiguous_name'));
  assert.equal(records.find((r) => r.personId === 'L').fatherId, '');
});

test('ancestors walk stops at the top without looping', () => {
  const graph = buildGraph(family(), []);
  const ancestors = ancestorsOf(graph, 'F');
  assert.deepEqual(ancestors.map((entry) => entry.personId).sort(), ['A', 'B', 'C', 'D']);
});
