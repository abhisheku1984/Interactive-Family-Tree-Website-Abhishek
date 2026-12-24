import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutTree, descendantsFrom, METRICS } from '../web/js/tree/layout.js';

const nodes = [
  { personId: 'A', fullName: 'Grandfather', generation: 0, yearBorn: 1898, component: 1 },
  { personId: 'B', fullName: 'Grandmother', generation: 0, yearBorn: 1905, component: 1 },
  { personId: 'C', fullName: 'Father', generation: 1, yearBorn: 1930, component: 1 },
  { personId: 'D', fullName: 'Mother', generation: 1, yearBorn: 1935, component: 1 },
  { personId: 'E', fullName: 'Uncle', generation: 1, yearBorn: 1933, component: 1 },
  { personId: 'F', fullName: 'Me', generation: 2, yearBorn: 1990, component: 1 },
  { personId: 'G', fullName: 'Sister', generation: 2, yearBorn: 1993, component: 1 },
  { personId: 'H', fullName: 'Cousin', generation: 2, yearBorn: 1992, component: 1 },
  { personId: 'Z', fullName: 'Other family', generation: 0, yearBorn: 1900, component: 2 },
];

const edges = [
  { type: 'spouse', from: 'A', to: 'B' },
  { type: 'spouse', from: 'C', to: 'D' },
  { type: 'parent-child', from: 'A', to: 'C', role: 'father' },
  { type: 'parent-child', from: 'B', to: 'C', role: 'mother' },
  { type: 'parent-child', from: 'A', to: 'E', role: 'father' },
  { type: 'parent-child', from: 'C', to: 'F', role: 'father' },
  { type: 'parent-child', from: 'D', to: 'F', role: 'mother' },
  { type: 'parent-child', from: 'C', to: 'G', role: 'father' },
  { type: 'parent-child', from: 'E', to: 'H', role: 'father' },
];

const result = layoutTree({ nodes, edges });

test('every node receives coordinates', () => {
  assert.equal(result.nodes.length, nodes.length);
  for (const node of result.nodes) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
    assert.equal(node.width, METRICS.NODE_W);
  }
});

test('cards never overlap within a generation', () => {
  const byRow = new Map();
  for (const node of result.nodes) {
    if (!byRow.has(node.y)) byRow.set(node.y, []);
    byRow.get(node.y).push(node);
  }
  for (const [y, row] of byRow) {
    const sorted = [...row].sort((a, b) => a.x - b.x);
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = sorted[i].x - (sorted[i - 1].x + sorted[i - 1].width);
      assert.ok(gap >= 0, `overlap at y=${y} between ${sorted[i - 1].personId} and ${sorted[i].personId}`);
    }
  }
});

test('each generation sits on its own row', () => {
  const rowByGeneration = new Map();
  for (const node of result.nodes) {
    if (!rowByGeneration.has(node.generation)) rowByGeneration.set(node.generation, new Set());
    rowByGeneration.get(node.generation).add(node.y);
  }
  for (const [generation, ys] of rowByGeneration) {
    assert.equal(ys.size, 1, `generation ${generation} spread across ${ys.size} rows`);
  }
});

test('spouses are placed side by side', () => {
  const a = result.nodes.find((node) => node.personId === 'A');
  const b = result.nodes.find((node) => node.personId === 'B');
  assert.equal(a.y, b.y);
  assert.equal(Math.abs(a.x - b.x), METRICS.NODE_W + METRICS.MEMBER_GAP);
});

test('children sit below their parents', () => {
  const father = result.nodes.find((node) => node.personId === 'C');
  const child = result.nodes.find((node) => node.personId === 'F');
  assert.ok(child.y > father.y);
});

test('separate family components never share horizontal space', () => {
  const main = result.nodes.filter((node) => node.component === 1);
  const other = result.nodes.filter((node) => node.component === 2);
  const mainMax = Math.max(...main.map((node) => node.x + node.width));
  for (const node of other) assert.ok(node.x >= mainMax, 'components overlap');
});

test('connectors are emitted for each family link', () => {
  const types = new Set(result.links.map((link) => link.type));
  assert.ok(types.has('spouse'));
  assert.ok(types.has('parent-bus'));
  assert.ok(types.has('parent-child'));
  for (const link of result.links) {
    if (link.d) assert.match(link.d, /^M [\d.-]+ [\d.-]+ L [\d.-]+ [\d.-]+$/);
  }
});

test('descendantsFrom collects the whole subtree once', () => {
  const descendants = descendantsFrom(edges, 'A');
  assert.deepEqual([...descendants].sort(), ['C', 'E', 'F', 'G', 'H']);
  assert.equal(descendantsFrom(edges, 'H').size, 0);
});
