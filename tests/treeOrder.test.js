/**
 * Manual arrangement is only useful if the layout honours it, so the layout is
 * tested directly: boxes in a generation follow their stored order, and people
 * without one keep the automatic (oldest first, then name) order behind them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutTree } from '../web/js/tree/layout.js';

function node(personId, fullName, generation, extra = {}) {
  return {
    personId,
    fullName,
    generation,
    gender: 'male',
    isDeceased: true,
    isLiving: false,
    parentCount: 0,
    childCount: 0,
    spouseCount: 0,
    ...extra,
  };
}

function drawOrder(nodes) {
  const layout = layoutTree({ nodes, edges: [] });
  // One row per generation; sort by x to read the drawn order left to right.
  return [...layout.nodes].sort((a, b) => a.x - b.x).map((entry) => entry.fullName);
}

test('boxes follow the stored order rather than their names', () => {
  const nodes = [
    node('A', 'Aaa', 0, { treeOrder: 30 }),
    node('B', 'Bbb', 0, { treeOrder: 10 }),
    node('C', 'Ccc', 0, { treeOrder: 20 }),
  ];
  assert.deepEqual(drawOrder(nodes), ['Bbb', 'Ccc', 'Aaa']);
});

test('anyone without an order is pushed after the arranged ones', () => {
  const nodes = [
    node('A', 'Aaa', 0, { treeOrder: null }),
    node('B', 'Bbb', 0, { treeOrder: 10 }),
    node('C', 'Ccc', 0, { treeOrder: null }),
  ];
  const order = drawOrder(nodes);
  assert.equal(order[0], 'Bbb', 'the arranged box keeps its place');
  assert.deepEqual(order.slice(1), ['Aaa', 'Ccc'], 'the rest keep their automatic order');
});

test('without any arrangement the automatic order is unchanged', () => {
  const nodes = [
    node('A', 'Zed', 0, { dateOfBirth: '1970' }),
    node('B', 'Abe', 0, { dateOfBirth: '1950' }),
  ];
  assert.deepEqual(drawOrder(nodes), ['Abe', 'Zed'], 'oldest first');
});
