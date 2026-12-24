/**
 * Repository: the single place that turns sheet rows into a served snapshot.
 *
 *   adapter.readAll()
 *     -> normalise (aliases, dates, booleans)
 *     -> assign Person IDs
 *     -> merge duplicate submissions
 *     -> resolve name-only references
 *     -> build relationship graph + generations
 *     -> validate
 *     -> cache (TTL, single-flight) -> query helpers
 *
 * Every query takes the viewer's tier; privacy filtering happens here so hidden
 * data never reaches the client.
 */
import crypto from 'node:crypto';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { AppError, notFound, upstream } from '../lib/errors.js';
import { derivePersonId } from '../lib/ids.js';
import { clean } from '../lib/text.js';
import { createEmulatorAdapter } from './adapters/emulator.js';
import { createServiceAccountAdapter } from './adapters/serviceAccount.js';
import { createAppsScriptAdapter } from './adapters/appsScript.js';
import { normalizePeople, normalizeRelationships } from './normalize.js';
import { findDuplicateCandidates, mergeDuplicateRows } from './dedupe.js';
import { buildGraph, relativesOf, resolveNameReferences, ancestorsOf, descendantsOf, normalizeName } from './graph.js';
import { validateFamily } from './validate.js';
import { TIERS, canView, isLiving, projectPerson, projectReference, hiddenReason, effectiveVisibility } from './privacy.js';

const WRITABLE_FIELDS = new Set([
  'fullName', 'nickname', 'gender', 'photoUrl', 'dateOfBirth', 'dateOfDeath', 'isDeceased',
  'birthplace', 'education', 'profession', 'familyBackground', 'ancestralVillage', 'biography',
  'historicalNotes', 'fatherId', 'motherId', 'familyBranchId', 'visibility', 'consentGiven',
  'email', 'phone', 'status', 'dateOfDeath',
]);

const FIELD_TO_HEADER_LABEL = {
  fullName: 'Full Name',
  nickname: 'Nickname',
  gender: 'Gender',
  photoUrl: 'Photograph',
  dateOfBirth: 'Date of Birth',
  dateOfDeath: 'Date of Death',
  isDeceased: 'Deceased',
  birthplace: 'Birthplace',
  education: 'Education',
  profession: 'Profession',
  familyBackground: 'Family Background',
  ancestralVillage: 'Ancestral Village',
  biography: 'Biography',
  historicalNotes: 'Historical Information',
  fatherId: "Father's Person ID",
  motherId: "Mother's Person ID",
  familyBranchId: 'Branch',
  visibility: 'Privacy Setting',
  consentGiven: 'Consent to Publish',
  email: 'Email',
  phone: 'Mobile Number',
  status: 'Status',
};

export function createRepository({ cfg = config, adapter } = {}) {
  const sheetAdapter = adapter || createAdapter(cfg);
  let cached = null;
  let inflight = null;

  function createAdapter(c) {
    switch (c.sheets.mode) {
      case 'emulator':
        return createEmulatorAdapter({ file: c.sheets.emulatorFile });
      case 'service-account':
        return createServiceAccountAdapter({
          credentialsPath: c.sheets.credentialsPath,
          spreadsheetId: c.sheets.spreadsheetId,
          peopleSheet: c.sheets.peopleSheet,
          relationshipsSheet: c.sheets.relationshipsSheet,
          writeBack: c.sheets.writeBack,
        });
      case 'apps-script':
        return createAppsScriptAdapter({ url: c.sheets.appsScriptUrl, secret: c.sheets.appsScriptSecret });
      default:
        throw new AppError(500, 'adapter_mode', `Unsupported SHEETS_MODE "${c.sheets.mode}"`);
    }
  }

  async function readAndBuild() {
    const raw = await sheetAdapter.readAll();

    const peopleTable = raw.people || { headers: [], rows: [] };
    const relationshipTable = raw.relationships || { headers: [], rows: [] };

    if (!peopleTable.headers.length) {
      throw upstream(
        'The People sheet is empty or has no header row. Confirm PEOPLE_SHEET_NAME and that the sheet contains Form responses.',
      );
    }

    const people = normalizePeople(peopleTable);
    const relationships = normalizeRelationships(relationshipTable);

    for (const record of people.records) {
      if (record.personId) {
        record.personIdSource = 'sheet';
      } else {
        record.personId = derivePersonId(record, `row-${record.rowNumber}`);
        record.personIdSource = 'derived';
      }
    }

    const merged = mergeDuplicateRows(people.records);
    const nameResolution = resolveNameReferences(merged.records, undefined);
    const graph = buildGraph(merged.records, relationships.edges);
    const validation = validateFamily(merged.records, graph);
    const duplicateCandidates = findDuplicateCandidates(merged.records);

    const issues = [
      ...people.tableIssues,
      ...relationships.tableIssues,
      ...people.issues.filter((i) => i.code !== 'missing_person_id'),
      ...relationships.issues,
      ...merged.issues,
      ...nameResolution.issues,
      ...graph.issues,
      ...validation.issues,
    ].map((issue, index) => ({ id: `issue-${index}`, ...issue }));

    // Count the issues we actually return: they come from eight sources, so the
    // validation-only summary would undercount what the dashboard lists.
    const issueSummary = issues.reduce(
      (acc, issue) => {
        acc[issue.level] = (acc[issue.level] || 0) + 1;
        acc.total += 1;
        return acc;
      },
      { error: 0, warning: 0, info: 0, total: 0 },
    );

    const revision = crypto
      .createHash('sha256')
      .update(JSON.stringify([peopleTable.headers, peopleTable.rows.map((r) => r.cells)]))
      .digest('hex')
      .slice(0, 12);

    return {
      records: merged.records,
      graph,
      issues,
      issueSummary,
      duplicateCandidates,
      mergeReports: merged.mergeReports,
      fields: { people: people.fieldToIndex },
      headers: peopleTable.headers,
      meta: {
        source: raw.meta?.source || sheetAdapter.mode,
        spreadsheetId: raw.meta?.spreadsheetId || '',
        sheets: raw.meta?.sheets || [],
        fetchedAt: raw.meta?.fetchedAt || new Date().toISOString(),
        revision,
        mode: sheetAdapter.mode,
        isSampleData: sheetAdapter.mode === 'emulator',
        writeBack: Boolean(sheetAdapter.capabilities?.writeBack),
        peopleSheetName: cfg.sheets.peopleSheet,
      },
      builtAt: Date.now(),
    };
  }

  /**
   * Cached snapshot with single-flight rebuilds. If a refresh fails but we have
   * a previous snapshot, we serve it as stale with a warning rather than taking
   * the whole site down because Google had a blip.
   */
  async function getSnapshot({ force = false } = {}) {
    const ttlMs = cfg.sheets.cacheTtlSeconds * 1000;
    const fresh = cached && Date.now() - cached.builtAt < ttlMs;

    if (cached && fresh && !force) return cached;

    if (inflight) return inflight;

    inflight = (async () => {
      try {
        const snapshot = await readAndBuild();
        cached = { ...snapshot, stale: false, warning: null };
        logger.info('Sheet snapshot refreshed', {
          people: snapshot.graph.size,
          issues: snapshot.issues.length,
          revision: snapshot.meta.revision,
          mode: snapshot.meta.mode,
        });
        return cached;
      } catch (error) {
        if (cached) {
          logger.warn('Refresh failed; serving last good snapshot', { error: error.message });
          cached = {
            ...cached,
            stale: true,
            warning: {
              code: 'stale_data',
              message: `Showing the last successfully loaded data (${new Date(cached.meta.fetchedAt).toLocaleString()}). The latest refresh failed: ${error.message}`,
            },
          };
          return cached;
        }
        throw error;
      } finally {
        inflight = null;
      }
    })();

    return inflight;
  }

  function visibleRecords(snapshot, tier) {
    return snapshot.records.filter((record) => canView(record, tier));
  }

  function requireRecord(snapshot, personId) {
    const id = clean(personId).toUpperCase();
    const record = snapshot.graph.people.get(id);
    if (!record) throw notFound(`No family member with the ID "${personId}".`);
    return record;
  }

  // ---- query helpers -----------------------------------------------------

  async function tree(tier = TIERS.public, { rootId = null, includeUnlinked = true } = {}) {
    const snapshot = await getSnapshot();
    const visible = new Set(visibleRecords(snapshot, tier).map((r) => r.personId));

    const nodes = [];
    for (const personId of visible) {
      const record = snapshot.graph.people.get(personId);
      const projected = projectPerson(record, tier, snapshot.graph);
      projected.placeholder = normalizeName(record.fullName) === 'unknown';
      projected.hasChildren = (snapshot.graph.childIdsOf.get(personId)?.size || 0) > 0;
      projected.parentCount = [...(snapshot.graph.parentIdsOf.get(personId) || [])].filter((id) => visible.has(id)).length;
      projected.childCount = [...(snapshot.graph.childIdsOf.get(personId) || [])].filter((id) => visible.has(id)).length;
      projected.spouseCount = [...(snapshot.graph.spouseIdsOf.get(personId)?.keys() || [])].filter((id) => visible.has(id)).length;
      projected.branch = record.familyBranchId || 'Unassigned';
      nodes.push(projected);
    }

    const edges = [];
    for (const edge of snapshot.graph.parentEdges) {
      if (!visible.has(edge.parentId) || !visible.has(edge.childId)) continue;
      edges.push({ type: 'parent-child', from: edge.parentId, to: edge.childId, role: edge.role });
    }
    for (const edge of snapshot.graph.spouseEdges) {
      if (!visible.has(edge.a) || !visible.has(edge.b)) continue;
      edges.push({ type: 'spouse', from: edge.a, to: edge.b, status: edge.status, startDate: edge.startDate });
    }

    // Component membership lets the client lay out separate branches.
    const componentOf = new Map();
    let componentIndex = 0;
    for (const members of snapshot.graph.components.values()) {
      const visibleMembers = members.filter((id) => visible.has(id));
      if (!visibleMembers.length) continue;
      componentIndex += 1;
      for (const id of visibleMembers) componentOf.set(id, componentIndex);
    }
    for (const node of nodes) node.component = componentOf.get(node.personId) ?? 0;

    const filteredNodes = rootId
      ? nodes.filter((node) => {
          if (node.personId === rootId) return true;
          const rel = relativesOf(snapshot.graph, rootId);
          if (!rel) return true;
          const allowed = new Set([
            rootId,
            ...rel.parentIds, ...rel.childIds, ...rel.spouseLinks.map((s) => s.spouseId),
            ...rel.siblingIds, ...rel.grandparentIds, ...rel.grandchildIds,
            ...rel.uncleAuntIds, ...rel.cousinIds, ...rel.nephewNieceIds,
          ]);
          return allowed.has(node.personId);
        })
      : nodes;

    const visibleIds = new Set(filteredNodes.map((n) => n.personId));
    const filteredEdges = edges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to));

    let capped = filteredNodes;
    let truncated = false;
    if (cfg.sheets.maxTreeNodes > 0 && filteredNodes.length > cfg.sheets.maxTreeNodes) {
      capped = [...filteredNodes]
        .sort((a, b) => a.generation - b.generation)
        .slice(0, cfg.sheets.maxTreeNodes);
      truncated = true;
    }

    const finalIds = new Set(capped.map((n) => n.personId));

    return {
      nodes: capped,
      edges: filteredEdges.filter((e) => finalIds.has(e.from) && finalIds.has(e.to)),
      generations: summarizeGenerations(capped),
      branches: [...new Set(capped.map((n) => n.branch))].sort(),
      stats: {
        people: capped.length,
        hidden: snapshot.records.length - visible.size,
        generations: new Set(capped.map((n) => n.generation)).size,
        pending: snapshot.records.filter((r) => r.status === 'pending' && visible.has(r.personId)).length,
      },
      truncated,
      includeUnlinked,
      meta: publicMeta(snapshot),
      warning: snapshot.warning || null,
    };
  }

  function summarizeGenerations(nodes) {
    const buckets = new Map();
    for (const node of nodes) {
      if (!buckets.has(node.generation)) buckets.set(node.generation, []);
      buckets.get(node.generation).push(node.personId);
    }
    return [...buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([generation, ids]) => ({ generation, count: ids.length, personIds: ids }));
  }

  async function members(tier = TIERS.public, { q = '', branch = '', generation = '', sort = 'name', page = 1, pageSize = 48 } = {}) {
    const snapshot = await getSnapshot();
    let records = visibleRecords(snapshot, tier);

    const query = clean(q).toLowerCase();
    if (query) {
      records = records.filter((record) => {
        const haystack = [
          record.fullName, record.nickname, record.ancestralVillage, record.birthplace,
          record.profession, record.education, record.familyBranchId,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(query) || normalizeName(record.fullName).includes(normalizeName(query));
      });
    }

    if (branch) records = records.filter((record) => (record.familyBranchId || 'Unassigned') === branch);

    if (generation !== '' && generation !== null && generation !== undefined) {
      const wanted = Number(generation);
      records = records.filter((record) => snapshot.graph.generations.get(record.personId) === wanted);
    }

    const sorters = {
      name: (a, b) => a.fullName.localeCompare(b.fullName),
      generation: (a, b) =>
        (snapshot.graph.generations.get(a.personId) ?? 0) - (snapshot.graph.generations.get(b.personId) ?? 0) ||
        a.fullName.localeCompare(b.fullName),
      born: (a, b) => String(a.dateOfBirth || '9999').localeCompare(String(b.dateOfBirth || '9999')),
    };
    records.sort(sorters[sort] || sorters.name);

    const total = records.length;
    const size = Math.min(Math.max(Number(pageSize) || 48, 1), 200);
    const currentPage = Math.max(Number(page) || 1, 1);
    const start = (currentPage - 1) * size;
    const slice = records.slice(start, start + size);

    return {
      people: slice.map((record) => {
        const projected = projectPerson(record, tier, snapshot.graph);
        projected.placeholder = normalizeName(record.fullName) === 'unknown';
        projected.branch = record.familyBranchId || 'Unassigned';
        return projected;
      }),
      total,
      page: currentPage,
      pageSize: size,
      pages: Math.max(1, Math.ceil(total / size)),
      filters: {
        branches: [...new Set(snapshot.records.filter((r) => canView(r, tier)).map((r) => r.familyBranchId || 'Unassigned'))].sort(),
        generations: [...new Set([...snapshot.graph.generations.entries()].filter(([id]) => snapshot.graph.people.get(id) && canView(snapshot.graph.people.get(id), tier)).map(([, g]) => g))].sort((a, b) => a - b),
      },
      meta: publicMeta(snapshot),
      warning: snapshot.warning || null,
    };
  }

  async function person(tier = TIERS.public, personId) {
    const snapshot = await getSnapshot();
    const record = requireRecord(snapshot, personId);

    if (!canView(record, tier)) {
      throw new AppError(403, 'hidden_person', 'This family member\u2019s record is private. Family members can unlock more with the family access code.');
    }

    const relations = relativesOf(snapshot.graph, record.personId);
    const ref = (id) => projectReference(id ? snapshot.graph.people.get(id) : null, tier);

    const projected = projectPerson(record, tier, snapshot.graph);
    projected.placeholder = normalizeName(record.fullName) === 'unknown';
    projected.branch = record.familyBranchId || 'Unassigned';

    return {
      person: projected,
      family: {
        father: ref(relations.fatherId),
        mother: ref(relations.motherId),
        stepParents: relations.stepParentIds.map(ref),
        grandparents: relations.grandparentIds.map(ref),
        greatGrandparents: relations.greatGrandparentIds.map(ref),
        spouses: relations.spouseLinks.map((link) => ({
          person: ref(link.spouseId),
          status: link.status,
          startDate: link.startDate,
          endDate: link.endDate,
        })),
        siblings: relations.siblingIds.map(ref),
        halfSiblings: relations.halfSiblingIds.map(ref),
        children: relations.childIds.map(ref),
        grandchildren: relations.grandchildIds.map(ref),
        unclesAunts: relations.uncleAuntIds.map(ref),
        cousins: relations.cousinIds.map(ref),
        nephewsNieces: relations.nephewNieceIds.map(ref),
      },
      ancestry: ancestorsOf(snapshot.graph, record.personId).map((entry) => ({
        depth: entry.depth,
        person: ref(entry.personId),
      })),
      descendants: descendantsOf(snapshot.graph, record.personId).map((entry) => ({
        depth: entry.depth,
        person: ref(entry.personId),
      })),
      meta: publicMeta(snapshot),
    };
  }

  async function historyStories(tier = TIERS.public) {
    const snapshot = await getSnapshot();
    const stories = snapshot.records
      .filter((record) => canView(record, tier))
      .filter((record) => (record.biography && record.biography.length > 40) || (record.historicalNotes && record.historicalNotes.length > 40))
      .map((record) => {
        const projected = projectPerson(record, tier, snapshot.graph);
        return {
          personId: record.personId,
          fullName: record.fullName,
          photoUrl: projected.photoUrl,
          generation: projected.generation,
          yearBorn: projected.yearBorn ?? (record.dateOfBirth ? Number(record.dateOfBirth.slice(0, 4)) : null),
          yearDied: record.dateOfDeath ? Number(record.dateOfDeath.slice(0, 4)) : null,
          isLiving: isLiving(record),
          village: record.ancestralVillage,
          biography: record.biography,
          historicalNotes: record.historicalNotes,
        };
      })
      .sort((a, b) => (a.generation - b.generation) || (a.yearBorn ?? 9999) - (b.yearBorn ?? 9999));

    const villages = [...new Set(snapshot.records.filter((r) => canView(r, tier)).map((r) => r.ancestralVillage).filter(Boolean))];
    const branches = [...new Set(snapshot.records.filter((r) => canView(r, tier)).map((r) => r.familyBranchId).filter(Boolean))];

    return { stories, villages, branches, meta: publicMeta(snapshot) };
  }

  async function overview(tier = TIERS.public) {
    const snapshot = await getSnapshot();
    const visible = visibleRecords(snapshot, tier);
    const generations = new Map();
    for (const record of visible) {
      const gen = snapshot.graph.generations.get(record.personId) ?? 0;
      generations.set(gen, (generations.get(gen) ?? 0) + 1);
    }
    const oldest = visible
      .filter((r) => r.dateOfBirth)
      .sort((a, b) => String(a.dateOfBirth).localeCompare(String(b.dateOfBirth)))[0];

    return {
      site: { ...config.site },
      stats: {
        people: visible.length,
        totalRecords: snapshot.records.length,
        hidden: snapshot.records.length - visible.length,
        generations: generations.size,
        living: visible.filter((r) => isLiving(r)).length,
        villages: new Set(visible.map((r) => r.ancestralVillage).filter(Boolean)).size,
        branches: new Set(visible.map((r) => r.familyBranchId || 'Unassigned')).size,
        oldestYear: oldest?.dateOfBirth ? Number(String(oldest.dateOfBirth).slice(0, 4)) : null,
      },
      generations: [...generations.entries()].sort((a, b) => a[0] - b[0]).map(([generation, count]) => ({ generation, count })),
      branches: [...new Set(visible.map((r) => r.familyBranchId || 'Unassigned'))].sort(),
      recent: visible
        .filter((r) => r.submittedAt)
        .sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)))
        .slice(0, 5)
        .map((r) => ({ personId: r.personId, fullName: r.fullName, submittedAt: r.submittedAt })),
      meta: publicMeta(snapshot),
      warning: snapshot.warning || null,
    };
  }

  function publicMeta(snapshot) {
    return {
      ...snapshot.meta,
      site: { name: config.site.name, familyName: config.site.familyName, googleFormUrl: config.site.googleFormUrl },
      lastSyncedAt: snapshot.meta.fetchedAt,
      stale: Boolean(snapshot.stale),
      configured: {
        familyAccess: Boolean(config.auth.familyAccessCode),
        admin: Boolean(config.auth.adminPassword || config.auth.adminPasswordHash),
        writeBack: Boolean(snapshot.meta.writeBack),
        googleForm: Boolean(config.site.googleFormUrl),
      },
    };
  }

  // ---- admin -------------------------------------------------------------

  async function adminOverview() {
    const snapshot = await getSnapshot();
    const records = snapshot.records.map((record) => {
      const projected = projectPerson(record, TIERS.admin, snapshot.graph);
      projected.visibility = record.visibility;
      projected.effectiveVisibility = effectiveVisibility(record);
      projected.isLiving = isLiving(record);
      projected.branch = record.familyBranchId || 'Unassigned';
      projected.relationships = {
        fatherId: snapshot.graph.fatherOf.get(record.personId) || null,
        motherId: snapshot.graph.motherOf.get(record.personId) || null,
        childIds: [...(snapshot.graph.childIdsOf.get(record.personId) || [])],
        spouseIds: [...(snapshot.graph.spouseIdsOf.get(record.personId)?.keys() || [])],
      };
      projected.hiddenReason = canView(record, TIERS.public) ? null : hiddenReason(record);
      return projected;
    });

    return {
      records,
      issues: snapshot.issues,
      issueSummary: snapshot.issueSummary,
      duplicateCandidates: snapshot.duplicateCandidates,
      mergeReports: snapshot.mergeReports,
      meta: publicMeta(snapshot),
      headers: snapshot.headers,
      capabilities: {
        writeBack: Boolean(snapshot.meta.writeBack),
        canVerify: Boolean(snapshot.meta.writeBack),
        canEdit: Boolean(snapshot.meta.writeBack),
        canMerge: Boolean(snapshot.meta.writeBack),
      },
    };
  }

  function requireWriteBack(snapshot) {
    if (!snapshot.meta.writeBack) {
      throw new AppError(
        501,
        'write_back_disabled',
        'This deployment is read-only. Enable SHEETS_WRITE_BACK=true and share the spreadsheet with the service account as Editor to use admin editing, or record the change directly in the sheet.',
      );
    }
  }

  function cellsForPatch(snapshot, patch) {
    const fieldIndex = snapshot.fields.people;
    const updates = [];
    const rejected = [];

    for (const [field, rawValue] of Object.entries(patch)) {
      if (!WRITABLE_FIELDS.has(field)) {
        rejected.push(field);
        continue;
      }
      const columnIndex = fieldIndex.get(field);
      if (columnIndex === undefined) {
        rejected.push(field);
        continue;
      }
      let value = rawValue;
      if (typeof value === 'boolean') value = value ? 'Yes' : 'No';
      if (value === null || value === undefined) value = '';
      updates.push({ field, columnIndex, value: String(value) });
    }

    return { updates, rejected };
  }

  async function updatePerson(personId, patch, { actor = 'admin' } = {}) {
    const snapshot = await getSnapshot();
    requireWriteBack(snapshot);
    const record = requireRecord(snapshot, personId);

    const { updates, rejected } = cellsForPatch(snapshot, patch);
    if (!updates.length) {
      throw new AppError(400, 'no_writable_fields', `None of the supplied fields can be written to the sheet. Rejected: ${rejected.join(', ') || 'none supplied'}.`);
    }

    const rows = record.mergedRows?.length ? record.mergedRows : [record.rowNumber];
    const cells = [];
    for (const rowNumber of rows) {
      for (const update of updates) {
        cells.push({ rowNumber, columnIndex: update.columnIndex, value: update.value });
      }
    }

    await sheetAdapter.updateCells(cfg.sheets.peopleSheet, cells);
    invalidate();
    logger.info('Admin updated person', { personId: record.personId, fields: updates.map((u) => u.field), rows, actor });

    return { personId: record.personId, updated: updates.map((u) => u.field), rows, rejected };
  }

  async function verifyPerson(personId, status = 'verified', { actor = 'admin' } = {}) {
    const normalized = String(status).toLowerCase();
    if (!['verified', 'pending', 'rejected'].includes(normalized)) {
      throw new AppError(400, 'invalid_status', 'Status must be verified, pending, or rejected.');
    }
    const label = normalized.charAt(0).toUpperCase() + normalized.slice(1);
    return updatePerson(personId, { status: label }, { actor });
  }

  /**
   * Merge a duplicate INTO a surviving record:
   *  1. rewrite every parent/spouse reference that points at the duplicate
   *  2. mark the duplicate's row as rejected and private (kept for audit)
   */
  async function mergePeople(primaryId, duplicateId, { actor = 'admin' } = {}) {
    const snapshot = await getSnapshot();
    requireWriteBack(snapshot);

    const primary = requireRecord(snapshot, primaryId);
    const duplicate = requireRecord(snapshot, duplicateId);
    if (primary.personId === duplicate.personId) {
      throw new AppError(400, 'same_person', 'Choose two different people to merge.');
    }

    const fieldIndex = snapshot.fields.people;
    const fatherCol = fieldIndex.get('fatherId');
    const motherCol = fieldIndex.get('motherId');
    const spouseCol = fieldIndex.get('spouseIds');
    const childCol = fieldIndex.get('childIds');

    const cells = [];
    for (const record of snapshot.records) {
      if (record.personId === duplicate.personId) continue;
      const isRow = (rowNumber, columnIndex) => rowNumber && columnIndex !== undefined;

      if (record.fatherId === duplicate.personId && isRow(record.rowNumber, fatherCol)) {
        cells.push({ rowNumber: record.rowNumber, columnIndex: fatherCol, value: primary.personId });
      }
      if (record.motherId === duplicate.personId && isRow(record.rowNumber, motherCol)) {
        cells.push({ rowNumber: record.rowNumber, columnIndex: motherCol, value: primary.personId });
      }
      if (record.spouseIds?.includes(duplicate.personId) && isRow(record.rowNumber, spouseCol)) {
        const next = record.spouseIds.map((id) => (id === duplicate.personId ? primary.personId : id));
        cells.push({ rowNumber: record.rowNumber, columnIndex: spouseCol, value: next.join(', ') });
      }
      if (record.childIds?.includes(duplicate.personId) && isRow(record.rowNumber, childCol)) {
        const next = record.childIds.map((id) => (id === duplicate.personId ? primary.personId : id));
        cells.push({ rowNumber: record.rowNumber, columnIndex: childCol, value: next.join(', ') });
      }
    }

    const statusCol = fieldIndex.get('status');
    const visibilityCol = fieldIndex.get('visibility');
    if (statusCol !== undefined) {
      cells.push({ rowNumber: duplicate.rowNumber, columnIndex: statusCol, value: `Rejected (merged into ${primary.personId})` });
    }
    if (visibilityCol !== undefined) {
      cells.push({ rowNumber: duplicate.rowNumber, columnIndex: visibilityCol, value: 'Private' });
    }

    await sheetAdapter.updateCells(cfg.sheets.peopleSheet, cells);
    invalidate();
    logger.info('Admin merged duplicate', {
      primaryId: primary.personId,
      duplicateId: duplicate.personId,
      referencesRewritten: cells.length,
      actor,
    });

    return { primaryId: primary.personId, duplicateId: duplicate.personId, rewrittenCells: cells.length };
  }

  /** Write derived Person IDs back into the sheet so identity stops drifting. */
  async function assignMissingIds({ actor = 'admin' } = {}) {
    const snapshot = await getSnapshot();
    requireWriteBack(snapshot);
    const fieldIndex = snapshot.fields.people;
    const idCol = fieldIndex.get('personId');
    if (idCol === undefined) {
      throw new AppError(400, 'no_id_column', `Add a column headed "Person ID" to the ${cfg.sheets.peopleSheet} sheet, then run this again.`);
    }

    const cells = snapshot.records
      .filter((record) => record.personIdSource === 'derived')
      .map((record) => ({ rowNumber: record.rowNumber, columnIndex: idCol, value: record.personId }));

    if (!cells.length) return { assigned: 0 };
    await sheetAdapter.updateCells(cfg.sheets.peopleSheet, cells);
    invalidate();
    logger.info('Assigned Person IDs', { assigned: cells.length, actor });
    return { assigned: cells.length, ids: cells.map((c) => c.value) };
  }

  function invalidate() {
    cached = null;
  }

  return {
    mode: sheetAdapter.mode,
    capabilities: sheetAdapter.capabilities,
    adapter: sheetAdapter,
    getSnapshot,
    invalidate,
    tree,
    members,
    person,
    historyStories,
    overview,
    adminOverview,
    updatePerson,
    verifyPerson,
    mergePeople,
    assignMissingIds,
    fieldLabels: FIELD_TO_HEADER_LABEL,
  };
}
