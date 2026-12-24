/**
 * Family-tree layout engine.
 *
 * Input: nodes (with generation numbers computed server-side) and typed edges.
 * Output: absolute positions for cards plus SVG path data for connectors.
 *
 * Approach
 *  1. Spouses are merged into a single "unit" so they always sit side by side.
 *  2. Units are ordered within each generation by a barycentre sweep, which
 *     keeps siblings together under their parents.
 *  3. Horizontal positions are refined by alternating "parents centre over
 *     children" and "children centre under parents" passes, resolving overlaps
 *     while preserving the chosen order (a tidy-tree, not a scatter plot).
 *  4. Each disconnected family branch is laid out separately and packed
 *     side by side, so an unconnected submission cannot distort the main tree.
 */

export const METRICS = Object.freeze({
  NODE_W: 178,
  NODE_H: 86,
  MEMBER_GAP: 26,
  UNIT_GAP: 46,
  LEVEL_H: 202,
  PADDING: 56,
  BUS_OFFSET: 40,
  COMPONENT_GAP: 96,
});

const { NODE_W, NODE_H, MEMBER_GAP, UNIT_GAP, LEVEL_H, PADDING, BUS_OFFSET, COMPONENT_GAP } = METRICS;

function birthYear(node) {
  if (typeof node.yearBorn === 'number') return node.yearBorn;
  if (node.dateOfBirth) {
    const match = String(node.dateOfBirth).match(/^(\d{4})/);
    if (match) return Number(match[1]);
  }
  return null;
}

/** Union-find over spouse edges => one unit per couple. */
function buildUnits(nodes, edges) {
  const parent = new Map(nodes.map((node) => [node.personId, node.personId]));
  const find = (id) => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    let cursor = id;
    while (parent.get(cursor) !== root) {
      const next = parent.get(cursor);
      parent.set(cursor, root);
      cursor = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const byId = new Map(nodes.map((node) => [node.personId, node]));
  // The archive's own row order — the order the family wrote the Vansavali in.
  const arrival = new Map(nodes.map((node, index) => [node.personId, index]));
  for (const edge of edges) {
    if (edge.type !== 'spouse') continue;
    if (byId.has(edge.from) && byId.has(edge.to)) union(edge.from, edge.to);
  }

  const groups = new Map();
  for (const node of nodes) {
    const root = find(node.personId);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(node);
  }

  const units = [];
  const unitOfNode = new Map();

  for (const [root, members] of groups) {
    const sorted = [...members].sort((a, b) => {
      const yearA = birthYear(a) ?? 9999;
      const yearB = birthYear(b) ?? 9999;
      if (yearA !== yearB) return yearA - yearB;
      return String(a.fullName).localeCompare(String(b.fullName));
    });

    const unit = {
      id: `unit-${root}`,
      memberIds: sorted.map((node) => node.personId),
      generation: Math.min(...sorted.map((node) => node.generation ?? 0)),
      index: Math.min(...sorted.map((node) => arrival.get(node.personId) ?? Number.MAX_SAFE_INTEGER)),
      width: sorted.length * NODE_W + (sorted.length - 1) * MEMBER_GAP,
      x: 0,
      members: sorted,
    };
    units.push(unit);
    for (const node of sorted) unitOfNode.set(node.personId, unit);
  }

  return { units, unitOfNode };
}

/** Order units within each generation by barycentre of their relatives. */
function orderUnits(units, edges, unitOfNode) {
  const rows = new Map();
  for (const unit of units) {
    if (!rows.has(unit.generation)) rows.set(unit.generation, []);
    rows.get(unit.generation).push(unit);
  }

  const generations = [...rows.keys()].sort((a, b) => a - b);

  /** Lowest manual position in a unit, or null when nobody in it has one. */
  const manualOrder = (unit) => {
    const values = unit.members
      .map((member) => member.treeOrder)
      .filter((value) => Number.isFinite(value));
    return values.length ? Math.min(...values) : null;
  };

  for (const generation of generations) {
    rows.get(generation).sort((a, b) => {
      // A person dragged into place keeps that place; everything else keeps the
      // automatic order, so a partly arranged tree still reads sensibly.
      const orderA = manualOrder(a);
      const orderB = manualOrder(b);
      if (orderA !== null || orderB !== null) {
        if (orderA === null) return 1;
        if (orderB === null) return -1;
        if (orderA !== orderB) return orderA - orderB;
      }
      const yearA = Math.min(...a.members.map((m) => birthYear(m) ?? 9999));
      const yearB = Math.min(...b.members.map((m) => birthYear(m) ?? 9999));
      if (yearA !== yearB) return yearA - yearB;
      // Same (or no) birth year: keep the order the archive lists them in. That
      // is how the written chart reads, and in a family archive it is closer to
      // seniority than the alphabet ever is.
      return (a.index ?? 0) - (b.index ?? 0);
    });
  }

  const parentUnitsOf = new Map(units.map((unit) => [unit.id, new Set()]));
  const childUnitsOf = new Map(units.map((unit) => [unit.id, new Set()]));
  for (const edge of edges) {
    if (edge.type !== 'parent-child') continue;
    const parentUnit = unitOfNode.get(edge.from);
    const childUnit = unitOfNode.get(edge.to);
    if (!parentUnit || !childUnit || parentUnit.id === childUnit.id) continue;
    parentUnitsOf.get(childUnit.id).add(parentUnit.id);
    childUnitsOf.get(parentUnit.id).add(childUnit.id);
  }

  const indexOf = new Map();
  const reindex = () => {
    for (const generation of generations) {
      rows.get(generation).forEach((unit, index) => indexOf.set(unit.id, index));
    }
  };
  reindex();

  const barycentre = (unit, neighbourIds) => {
    const positions = [...neighbourIds].map((id) => indexOf.get(id)).filter((v) => v !== undefined);
    if (!positions.length) return indexOf.get(unit.id) ?? 0;
    return positions.reduce((sum, v) => sum + v, 0) / positions.length;
  };

  for (let pass = 0; pass < 6; pass += 1) {
    const descending = pass % 2 === 0;
    const sequence = descending ? [...generations].reverse() : generations;
    for (const generation of sequence) {
      const row = rows.get(generation);
      const neighbours = descending ? childUnitsOf : parentUnitsOf;
      const decorated = row.map((unit, index) => ({
        unit,
        index,
        score: barycentre(unit, neighbours.get(unit.id)),
      }));
      decorated.sort((a, b) => (a.score - b.score) || (a.index - b.index));
      rows.set(generation, decorated.map((entry) => entry.unit));
      reindex();
    }
  }

  return { rows, generations, parentUnitsOf, childUnitsOf };
}

/** Push overlapping units apart while preserving left-to-right order. */
function resolveRow(row) {
  let cursor = -Infinity;
  for (const unit of row) {
    if (unit.x < cursor) unit.x = cursor;
    cursor = unit.x + unit.width + UNIT_GAP;
  }
}

function placeUnits(rows, generations) {
  for (const generation of generations) {
    let x = 0;
    for (const unit of rows.get(generation)) {
      unit.x = x;
      x += unit.width + UNIT_GAP;
    }
  }

  // Work upwards from the leaves: pack a row left to right in its chosen order,
  // then sit every parent over the middle of its children's span. Centring the
  // other way round (children under parents) is what used to push each
  // generation one step further right, turning the tree into a staircase.
  for (let pass = 0; pass < 3; pass += 1) {
    for (let index = generations.length - 1; index >= 0; index -= 1) {
      const generation = generations[index];
      const row = rows.get(generation);
      const below = rows.get(generation + 1) || [];
      for (const unit of row) {
        const children = below.filter((child) => child.parentIds?.has(unit.id));
        if (!children.length) continue;
        const left = Math.min(...children.map((child) => child.x));
        const right = Math.max(...children.map((child) => child.x + child.width));
        unit.x = (left + right) / 2 - unit.width / 2;
      }
      resolveRow(row);
    }
  }
}

function layoutComponent(nodes, edges, componentIndex) {
  const { units, unitOfNode } = buildUnits(nodes, edges);
  const { rows, generations, parentUnitsOf, childUnitsOf } = orderUnits(units, edges, unitOfNode);

  // Cache neighbour ids on the units for the placement passes.
  for (const unit of units) {
    unit.parentIds = new Set([...parentUnitsOf.get(unit.id)].map((id) => id));
    unit.childIds = new Set([...childUnitsOf.get(unit.id)].map((id) => id));
  }

  placeUnits(rows, generations);

  let minX = Infinity;
  for (const unit of units) minX = Math.min(minX, unit.x);
  const shift = PADDING - (Number.isFinite(minX) ? minX : 0);
  for (const unit of units) unit.x += shift;

  const positioned = new Map();
  const placedUnits = [];

  for (const unit of units) {
    const y = unit.generation * LEVEL_H + PADDING;
    unit.y = y;
    unit.members.forEach((node, index) => {
      positioned.set(node.personId, {
        ...node,
        x: unit.x + index * (NODE_W + MEMBER_GAP),
        y,
        width: NODE_W,
        height: NODE_H,
        unitId: unit.id,
        memberIndex: index,
      });
    });
    placedUnits.push({
      id: unit.id,
      generation: unit.generation,
      x: unit.x,
      y,
      width: unit.width,
      memberIds: unit.memberIds,
      childIds: [...unit.childIds],
      parentIds: [...unit.parentIds],
    });
  }

  // ---- connectors --------------------------------------------------------
  const links = [];

  const centreY = (unit) => unit.y + NODE_H * 0.44;

  for (const unit of placedUnits) {
    if (unit.memberIds.length < 2) continue;
    const first = positioned.get(unit.memberIds[0]);
    const last = positioned.get(unit.memberIds[unit.memberIds.length - 1]);
    const y = centreY(unit);
    const x1 = first.x + NODE_W;
    const x2 = last.x;
    links.push({
      type: 'spouse',
      ids: unit.memberIds,
      d: `M ${x1} ${y} L ${x2} ${y}`,
      marriage: true,
      unitId: unit.id,
    });
    for (let i = 1; i < unit.memberIds.length; i += 1) {
      const prev = positioned.get(unit.memberIds[i - 1]);
      const next = positioned.get(unit.memberIds[i]);
      const midX = (prev.x + NODE_W + next.x) / 2;
      links.push({ type: 'marriage-ring', ids: [unit.memberIds[i - 1], unit.memberIds[i]], x: midX, y, unitId: unit.id });
    }
  }

  // Group child anchors by parent unit so siblings share one horizontal bus.
  const byParentUnit = new Map();
  for (const edge of edges) {
    if (edge.type !== 'parent-child') continue;
    const parentUnit = unitOfNode.get(edge.from);
    const childNode = positioned.get(edge.to);
    if (!parentUnit || !childNode) continue;
    if (!byParentUnit.has(parentUnit.id)) byParentUnit.set(parentUnit.id, []);
    byParentUnit.get(parentUnit.id).push({ childNode, parentId: edge.from, childId: edge.to });
  }

  for (const [unitId, entries] of byParentUnit) {
    const unit = placedUnits.find((candidate) => candidate.id === unitId);
    if (!unit) continue;

    const isCouple = unit.memberIds.length >= 2;
    const originX = isCouple
      ? unit.x + unit.width / 2
      : positioned.get(unit.memberIds[0]).x + NODE_W / 2;
    const originY = isCouple ? centreY(unit) : unit.y + NODE_H;
    const busY = unit.y + NODE_H + BUS_OFFSET;

    const childAnchors = entries.map((entry) => entry.childNode.x + NODE_W / 2);
    const minX = Math.min(originX, ...childAnchors);
    const maxX = Math.max(originX, ...childAnchors);

    links.push({
      type: 'parent-trunk',
      ids: [unit.memberIds[0]],
      d: `M ${originX} ${originY} L ${originX} ${busY}`,
      unitId,
    });
    if (maxX - minX > 0.5) {
      links.push({ type: 'parent-bus', ids: [unit.memberIds[0]], d: `M ${minX} ${busY} L ${maxX} ${busY}`, unitId });
    }
    for (const entry of entries) {
      const childX = entry.childNode.x + NODE_W / 2;
      links.push({
        type: 'parent-child',
        ids: [entry.parentId, entry.childId],
        d: `M ${childX} ${busY} L ${childX} ${entry.childNode.y}`,
        unitId,
        childId: entry.childId,
        parentId: entry.parentId,
      });
    }
  }

  // ---- bounds ------------------------------------------------------------
  let width = 0;
  let height = 0;
  for (const unit of placedUnits) {
    width = Math.max(width, unit.x + unit.width);
    height = Math.max(height, unit.y + NODE_H);
  }

  return {
    nodes: [...positioned.values()],
    units: placedUnits,
    links,
    width: width + PADDING,
    height: height + PADDING,
    generations: generations.map((generation) => ({
      generation,
      y: generation * LEVEL_H + PADDING,
    })),
    componentIndex,
  };
}

/**
 * Lay out every component and pack them left-to-right with a gap.
 * @param {{nodes: object[], edges: object[]}} input
 */
export function layoutTree({ nodes, edges }) {
  const byComponent = new Map();
  for (const node of nodes) {
    const key = node.component ?? 0;
    if (!byComponent.has(key)) byComponent.set(key, []);
    byComponent.get(key).push(node);
  }

  const keys = [...byComponent.keys()].sort((a, b) => {
    const countA = byComponent.get(a).length;
    const countB = byComponent.get(b).length;
    if (countA !== countB) return countB - countA; // largest family first
    return a - b;
  });

  const outNodes = [];
  const outLinks = [];
  const outUnits = [];
  const generationRows = [];
  let offsetX = 0;
  let maxHeight = 0;
  let width = 0;

  keys.forEach((key, componentIndex) => {
    const componentNodes = byComponent.get(key);
    const nodeIds = new Set(componentNodes.map((node) => node.personId));
    const componentEdges = edges.filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to));

    const result = layoutComponent(componentNodes, componentEdges, componentIndex);

    for (const node of result.nodes) outNodes.push({ ...node, x: node.x + offsetX, component: key });
    for (const link of result.links) {
      outLinks.push(
        link.type === 'marriage-ring'
          ? { ...link, x: link.x + offsetX }
          : { ...link, d: shiftPath(link.d, offsetX) },
      );
    }
    for (const unit of result.units) outUnits.push({ ...unit, x: unit.x + offsetX, component: key });
    for (const row of result.generations) {
      const existing = generationRows.find((entry) => entry.generation === row.generation);
      if (existing) existing.count += 1;
      else generationRows.push({ generation: row.generation, y: row.y, count: 1 });
    }

    offsetX += result.width + COMPONENT_GAP;
    maxHeight = Math.max(maxHeight, result.height);
  });

  width = Math.max(0, offsetX - COMPONENT_GAP);

  return {
    nodes: outNodes,
    links: outLinks,
    units: outUnits,
    width,
    height: maxHeight,
    generations: generationRows.sort((a, b) => a.generation - b.generation),
    metrics: METRICS,
  };
}

/** Shift the x coordinates inside a path string ("M x y L x y ..."). */
function shiftPath(d, dx) {
  if (!dx) return d;
  const tokens = d.split(' ');
  return tokens
    .map((token, index) => {
      if (token === 'M' || token === 'L') return token;
      return index % 2 === 1 ? String(Number(token) + dx) : token;
    })
    .join(' ');
}

/** Descendant ids of a person, used for collapsing a branch. */
export function descendantsFrom(edges, personId) {
  const childrenOf = new Map();
  for (const edge of edges) {
    if (edge.type !== 'parent-child') continue;
    if (!childrenOf.has(edge.from)) childrenOf.set(edge.from, []);
    childrenOf.get(edge.from).push(edge.to);
  }
  const out = new Set();
  const stack = [...(childrenOf.get(personId) || [])];
  while (stack.length) {
    const next = stack.pop();
    if (out.has(next)) continue;
    out.add(next);
    stack.push(...(childrenOf.get(next) || []));
  }
  return out;
}
