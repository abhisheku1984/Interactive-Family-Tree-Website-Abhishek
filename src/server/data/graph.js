/**
 * Relationship graph.
 *
 * People rows carry father/mother ID columns and the Relationships sheet adds
 * explicit edges. Both are folded into one bidirectional graph, from which
 * children, siblings, generations and named relatives are derived. Nothing is
 * denormalised back into the sheet, so the sheet can never drift out of sync
 * with itself.
 */
import { clean } from '../lib/text.js';

function pushToMap(map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

/** Normalised name -> matching records, used to resolve name-only references. */
export function buildNameIndex(records) {
  const index = new Map();
  for (const record of records) {
    const key = normalizeName(record.fullName);
    if (!key) continue;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(record);
  }
  return index;
}

export function normalizeName(value) {
  return clean(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Resolve "Father's Name" style columns into IDs where it is unambiguous.
 * A name that matches more than one person is left unresolved and reported:
 * guessing here would silently attach someone to the wrong parents.
 */
export function resolveNameReferences(records, nameIndex = buildNameIndex(records)) {
  const issues = [];
  let resolved = 0;

  const linkField = (record, idField, nameField, label) => {
    if (record[idField] || !record[nameField]) return;
    const matches = nameIndex.get(normalizeName(record[nameField])) || [];
    const candidates = matches.filter((m) => m.personId !== record.personId);

    if (candidates.length === 1) {
      record[idField] = candidates[0].personId;
      record[`${idField}Source`] = 'name-match';
      resolved += 1;
      return;
    }
    if (candidates.length === 0) {
      issues.push({
        level: 'warning',
        code: 'unresolved_name',
        message: `${label} "${record[nameField]}" for ${record.fullName} does not match anyone in the family records, so the link is missing.`,
        personId: record.personId,
        personName: record.fullName,
        field: idField,
      });
      return;
    }
    issues.push({
      level: 'warning',
      code: 'ambiguous_name',
      message: `${label} "${record[nameField]}" for ${record.fullName} matches ${candidates.length} people. Link the correct Person ID in the sheet or admin dashboard — identical names are not assumed to be the same person.`,
      personId: record.personId,
      personName: record.fullName,
      field: idField,
      details: { candidates: candidates.map((c) => ({ personId: c.personId, fullName: c.fullName, dateOfBirth: c.dateOfBirth })) },
    });
  };

  for (const record of records) {
    linkField(record, 'fatherId', 'fatherName', 'Father');
    linkField(record, 'motherId', 'motherName', 'Mother');
  }

  // Spouses are many-to-many, so resolve each name that is unambiguous.
  for (const record of records) {
    if (!record.spouseNames?.length) continue;
    for (const name of record.spouseNames) {
      const matches = (nameIndex.get(normalizeName(name)) || []).filter((m) => m.personId !== record.personId);
      if (matches.length === 1) {
        if (!record.spouseIds.includes(matches[0].personId)) {
          record.spouseIds.push(matches[0].personId);
          resolved += 1;
        }
      } else if (matches.length > 1) {
        issues.push({
          level: 'warning',
          code: 'ambiguous_spouse',
          message: `Spouse "${name}" for ${record.fullName} matches ${matches.length} people. Record the Person ID instead.`,
          personId: record.personId,
          personName: record.fullName,
          field: 'spouseIds',
        });
      }
    }
  }

  return { issues, resolved };
}

/**
 * @param {object[]} records normalised people
 * @param {object[]} extraEdges rows from the Relationships sheet
 */
export function buildGraph(records, extraEdges = []) {
  const people = new Map();
  for (const record of records) people.set(record.personId, record);

  const issues = [];
  const dangling = new Map(); // missingId -> {referencedBy: Set, label}
  const noteDangling = (missingId, referencedBy, label) => {
    if (!dangling.has(missingId)) dangling.set(missingId, { referencedBy: new Set(), labels: new Set() });
    dangling.get(missingId).referencedBy.add(referencedBy);
    dangling.get(missingId).labels.add(label);
  };

  const parentEdges = [];
  const seenParent = new Set();
  const addParentEdge = (parentId, childId, role, source) => {
    const p = clean(parentId).toUpperCase();
    const c = clean(childId).toUpperCase();
    if (!p && !c) return;

    if (p && !people.has(p)) {
      noteDangling(p, c, role === 'mother' ? 'mother' : role === 'father' ? 'father' : 'parent');
      return;
    }
    if (c && !people.has(c)) {
      noteDangling(c, p, 'child');
      return;
    }
    if (!p || !c || p === c) {
      if (p === c && p) {
        issues.push({
          level: 'error',
          code: 'self_parent',
          message: `${people.get(p)?.fullName ?? p} is recorded as their own parent. This link was ignored.`,
          personId: p,
        });
      }
      return;
    }
    const key = `${p}>${c}`;
    if (seenParent.has(key)) return;
    seenParent.add(key);
    parentEdges.push({ parentId: p, childId: c, role: role || 'parent', source });
  };

  const spousePairs = new Map(); // "A|B" (sorted) -> {a,b,status,startDate,endDate,notes,source}
  const addSpouseEdge = (a, b, meta = {}, source = 'sheet') => {
    const x = clean(a).toUpperCase();
    const y = clean(b).toUpperCase();
    if (!x || !y || x === y) {
      if (x && x === y) {
        issues.push({
          level: 'error',
          code: 'self_spouse',
          message: `${people.get(x)?.fullName ?? x} is recorded as their own spouse. This link was ignored.`,
          personId: x,
        });
      }
      return;
    }
    if (!people.has(x)) return noteDangling(x, y, 'spouse');
    if (!people.has(y)) return noteDangling(y, x, 'spouse');
    const key = x < y ? `${x}|${y}` : `${y}|${x}`;
    if (spousePairs.has(key)) {
      const existing = spousePairs.get(key);
      // Prefer richer metadata when the same couple appears twice.
      if (!existing.startDate && meta.startDate) existing.startDate = meta.startDate;
      if (!existing.notes && meta.notes) existing.notes = meta.notes;
      return;
    }
    spousePairs.set(key, {
      a: x,
      b: y,
      status: meta.status || 'married',
      startDate: meta.startDate || null,
      endDate: meta.endDate || null,
      notes: meta.notes || '',
      source,
    });
  };

  for (const record of records) {
    if (record.fatherId) addParentEdge(record.fatherId, record.personId, 'father', 'column');
    if (record.motherId) addParentEdge(record.motherId, record.personId, 'mother', 'column');
    for (const childId of record.childIds || []) addParentEdge(record.personId, childId, 'parent', 'child-ids');
    for (const spouseId of record.spouseIds || []) addSpouseEdge(record.personId, spouseId, {}, 'column');
  }

  for (const edge of extraEdges) {
    if (edge.type === 'parent-child') addParentEdge(edge.from, edge.to, edge.role || 'parent', 'relationships-sheet');
    else if (edge.type === 'spouse') addSpouseEdge(edge.from, edge.to, edge, 'relationships-sheet');
  }

  for (const [missingId, info] of dangling) {
    const names = [...info.referencedBy].map((id) => people.get(id)?.fullName ?? id).slice(0, 4);
    issues.push({
      level: 'error',
      code: 'missing_reference',
      message: `Person ID ${missingId} is referenced as a ${[...info.labels].join('/')} by ${names.join(', ')} but does not exist in the People sheet. Add the person or correct the ID.`,
      personId: missingId,
      details: { missingId, referencedBy: [...info.referencedBy] },
    });
  }

  // ---- indexes -----------------------------------------------------------
  const parentIdsOf = new Map();
  const childIdsOf = new Map();
  const fatherOf = new Map();
  const motherOf = new Map();
  const spouseIdsOf = new Map();

  for (const id of people.keys()) {
    parentIdsOf.set(id, new Set());
    childIdsOf.set(id, new Set());
    spouseIdsOf.set(id, new Map());
  }

  for (const edge of parentEdges) {
    parentIdsOf.get(edge.childId).add(edge.parentId);
    childIdsOf.get(edge.parentId).add(edge.childId);
    if (edge.role === 'father' && !fatherOf.has(edge.childId)) fatherOf.set(edge.childId, edge.parentId);
    if (edge.role === 'mother' && !motherOf.has(edge.childId)) motherOf.set(edge.childId, edge.parentId);
  }

  const spouseEdges = [...spousePairs.values()];
  for (const edge of spouseEdges) {
    spouseIdsOf.get(edge.a).set(edge.b, edge);
    spouseIdsOf.get(edge.b).set(edge.a, edge);
  }

  // Siblings share at least one parent. Full siblings share both known parents.
  const siblingIdsOf = new Map();
  for (const id of people.keys()) {
    const parents = parentIdsOf.get(id);
    const siblings = new Set();
    for (const parentId of parents) {
      for (const other of childIdsOf.get(parentId)) {
        if (other !== id) siblings.add(other);
      }
    }
    siblingIdsOf.set(id, siblings);
  }

  // ---- generations -------------------------------------------------------
  const { generations, cycleNodeIds } = computeGenerations(people, parentEdges, spouseEdges);

  if (cycleNodeIds.length) {
    issues.push({
      level: 'error',
      code: 'ancestry_cycle',
      message: `A loop was found in the parent links involving ${cycleNodeIds.length} people (${cycleNodeIds
        .slice(0, 5)
        .map((id) => people.get(id)?.fullName ?? id)
        .join(', ')}). Generations for those people fall back to 0 — correct the parent IDs in the sheet.`,
      details: { personIds: cycleNodeIds },
    });
  }

  // ---- components --------------------------------------------------------
  const components = computeComponents(people, parentEdges, spouseEdges);

  const generationBuckets = new Map();
  let maxGeneration = 0;
  for (const [id, generation] of generations) {
    if (generation > maxGeneration) maxGeneration = generation;
    if (!generationBuckets.has(generation)) generationBuckets.set(generation, []);
    generationBuckets.get(generation).push(id);
  }

  return {
    people,
    parentEdges,
    spouseEdges,
    parentIdsOf,
    childIdsOf,
    fatherOf,
    motherOf,
    spouseIdsOf,
    siblingIdsOf,
    generations,
    generationBuckets,
    maxGeneration,
    components,
    cycleNodeIds,
    issues,
    size: people.size,
  };
}

/**
 * Longest-path-from-root generation numbering with two corrections:
 * married-in spouses adopt their partner's generation, and cycles are broken
 * (reported, never silently reordered).
 */
function computeGenerations(people, parentEdges, spouseEdges) {
  const indegree = new Map();
  const childrenByParent = new Map();
  for (const id of people.keys()) {
    indegree.set(id, 0);
    childrenByParent.set(id, []);
  }
  for (const edge of parentEdges) {
    indegree.set(edge.childId, (indegree.get(edge.childId) || 0) + 1);
    childrenByParent.get(edge.parentId).push(edge.childId);
  }

  const generations = new Map();
  for (const id of people.keys()) generations.set(id, 0);

  const queue = [];
  for (const [id, deg] of indegree) if (deg === 0) queue.push(id);

  const processed = new Set();
  while (queue.length) {
    const id = queue.shift();
    processed.add(id);
    const generation = generations.get(id);
    for (const childId of childrenByParent.get(id)) {
      if (generation + 1 > generations.get(childId)) generations.set(childId, generation + 1);
      const next = indegree.get(childId) - 1;
      indegree.set(childId, next);
      if (next === 0) queue.push(childId);
    }
  }

  const cycleNodeIds = [...people.keys()].filter((id) => !processed.has(id));
  // Nodes stuck inside a cycle: fall back to the shallowest ancestor outside it.
  for (const id of cycleNodeIds) {
    const known = [...(parentEdges.filter((e) => e.childId === id).map((e) => generations.get(e.parentId) ?? 0))];
    generations.set(id, known.length ? Math.min(...known) + 1 : 0);
  }

  // Married-in spouses align with their partner when they have no parents of
  // their own (so nothing else constrains their generation).
  const hasParents = new Set(parentEdges.map((e) => e.childId));
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (const edge of spouseEdges) {
      const aFixed = hasParents.has(edge.a);
      const bFixed = hasParents.has(edge.b);
      if (aFixed && !bFixed && generations.get(edge.b) !== generations.get(edge.a)) {
        generations.set(edge.b, generations.get(edge.a));
        changed = true;
      } else if (bFixed && !aFixed && generations.get(edge.a) !== generations.get(edge.b)) {
        generations.set(edge.a, generations.get(edge.b));
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Shift so the oldest generation in the family is 0.
  let min = 0;
  for (const value of generations.values()) min = Math.min(min, value);
  if (min !== 0) {
    for (const [id, value] of generations) generations.set(id, value - min);
  }

  return { generations, cycleNodeIds };
}

function computeComponents(people, parentEdges, spouseEdges) {
  const parent = new Map();
  for (const id of people.keys()) parent.set(id, id);

  const find = (x) => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root);
    let node = x;
    while (parent.get(node) !== root) {
      const next = parent.get(node);
      parent.set(node, root);
      node = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  for (const edge of parentEdges) union(edge.parentId, edge.childId);
  for (const edge of spouseEdges) union(edge.a, edge.b);

  const components = new Map();
  for (const id of people.keys()) {
    const root = find(id);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(id);
  }
  return components;
}

/**
 * Named relatives for a person, resolved through the graph.
 * Handles half-siblings, step-parents, and missing branches without throwing.
 */
export function relativesOf(graph, personId) {
  const id = clean(personId).toUpperCase();
  if (!graph.people.has(id)) return null;

  const idsOf = (set) => [...(set || [])].filter((x) => graph.people.has(x));
  const parents = idsOf(graph.parentIdsOf.get(id));
  const fatherId = graph.fatherOf.get(id) || null;
  const motherId = graph.motherOf.get(id) || null;

  const siblings = idsOf(graph.siblingIdsOf.get(id));
  const spouses = [...(graph.spouseIdsOf.get(id)?.values() || [])].map((edge) => ({
    spouseId: edge.a === id ? edge.b : edge.a,
    status: edge.status,
    startDate: edge.startDate,
    endDate: edge.endDate,
  }));

  const children = idsOf(graph.childIdsOf.get(id));

  const grandparents = new Set();
  const stepParents = new Set();
  const unclesAunts = new Set();
  for (const parentId of parents) {
    for (const gp of graph.parentIdsOf.get(parentId) || []) grandparents.add(gp);
    for (const spouseEntry of graph.spouseIdsOf.get(parentId)?.values() || []) {
      const partner = spouseEntry.a === parentId ? spouseEntry.b : spouseEntry.a;
      if (!parents.includes(partner) && graph.people.has(partner)) stepParents.add(partner);
    }
    for (const sibling of graph.siblingIdsOf.get(parentId) || []) {
      if (sibling !== id) unclesAunts.add(sibling);
    }
  }

  const cousins = new Set();
  for (const uncleId of unclesAunts) {
    for (const cousinId of graph.childIdsOf.get(uncleId) || []) cousins.add(cousinId);
  }

  const grandchildren = new Set();
  for (const childId of children) {
    for (const gc of graph.childIdsOf.get(childId) || []) grandchildren.add(gc);
  }

  const greatGrandparents = new Set();
  for (const gp of grandparents) {
    for (const ggp of graph.parentIdsOf.get(gp) || []) greatGrandparents.add(ggp);
  }

  const nephews = new Set();
  for (const siblingId of siblings) {
    for (const n of graph.childIdsOf.get(siblingId) || []) nephews.add(n);
  }

  const fullSiblings = siblings.filter((s) => {
    const a = graph.parentIdsOf.get(s) || new Set();
    const b = graph.parentIdsOf.get(id) || new Set();
    const shared = [...a].filter((p) => b.has(p));
    const known = new Set([...a, ...b]);
    return shared.length >= 1 && (shared.length === known.size || known.size < 2);
  });

  return {
    personId: id,
    fatherId: fatherId || null,
    motherId: motherId || null,
    parentIds: parents,
    stepParentIds: [...stepParents].filter((s) => !parents.includes(s)),
    grandparentIds: [...grandparents],
    greatGrandparentIds: [...greatGrandparents],
    siblingIds: siblings,
    fullSiblingIds: fullSiblings,
    halfSiblingIds: siblings.filter((s) => !fullSiblings.includes(s)),
    spouseLinks: spouses,
    childIds: children,
    grandchildIds: [...grandchildren],
    uncleAuntIds: [...unclesAunts],
    cousinIds: [...cousins].filter((c) => !children.includes(c)),
    nephewNieceIds: [...nephews],
  };
}

/** All ancestors, closest first, capped for safety on malformed data. */
export function ancestorsOf(graph, personId, maxDepth = 6) {
  const seen = new Set();
  const out = [];
  let frontier = [personId];
  for (let depth = 0; depth < maxDepth && frontier.length; depth += 1) {
    const next = [];
    for (const id of frontier) {
      for (const parentId of graph.parentIdsOf.get(id) || []) {
        if (seen.has(parentId)) continue;
        seen.add(parentId);
        out.push({ personId: parentId, depth: depth + 1 });
        next.push(parentId);
      }
    }
    frontier = next;
  }
  return out;
}

/** All descendants, closest first. */
export function descendantsOf(graph, personId, maxDepth = 6) {
  const seen = new Set();
  const out = [];
  let frontier = [personId];
  for (let depth = 0; depth < maxDepth && frontier.length; depth += 1) {
    const next = [];
    for (const id of frontier) {
      for (const childId of graph.childIdsOf.get(id) || []) {
        if (seen.has(childId)) continue;
        seen.add(childId);
        out.push({ personId: childId, depth: depth + 1 });
        next.push(childId);
      }
    }
    frontier = next;
  }
  return out;
}
