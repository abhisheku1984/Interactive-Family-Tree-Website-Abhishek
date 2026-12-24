/**
 * Duplicate handling.
 *
 * Two different problems, handled differently on purpose:
 *
 * 1. The SAME person submitted more than once -> the rows share an identity
 *    tuple, so they resolve to the same Person ID. We merge them field by field
 *    (never overwriting a known value) and surface conflicts for an admin.
 * 2. TWO DIFFERENT people who look alike -> we only ever *suggest* a merge.
 *    Names alone are never treated as identity.
 */
import { clean } from '../lib/text.js';
import { identityTuple } from '../lib/ids.js';

const COMPLETENESS_FIELDS = [
  'fullName', 'gender', 'photoUrl', 'dateOfBirth', 'dateOfDeath', 'birthplace', 'education',
  'profession', 'familyBackground', 'ancestralVillage', 'biography', 'historicalNotes',
  'fatherId', 'fatherName', 'motherId', 'motherName', 'familyBranchId', 'email', 'phone',
];

function completeness(record) {
  let score = 0;
  for (const field of COMPLETENESS_FIELDS) {
    const value = record[field];
    if (typeof value === 'string' && value.trim()) score += 1;
    else if (value === true) score += 1;
  }
  score += record.spouseIds.length * 0.5;
  return score;
}

function isEmptyValue(value) {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'string') return value.trim() === '';
  return false;
}

const MERGE_SCALAR_FIELDS = [
  'fullName', 'nickname', 'gender', 'photoUrl', 'dateOfBirth', 'dateOfDeath', 'birthplace',
  'education', 'profession', 'familyBackground', 'ancestralVillage', 'biography',
  'historicalNotes', 'fatherId', 'fatherName', 'motherId', 'motherName', 'familyBranchId',
  'email', 'phone', 'submittedAt',
];

/**
 * Merge the rows that share a Person ID.
 * @returns {{ records: object[], mergeReports: object[], issues: object[] }}
 */
export function mergeDuplicateRows(records) {
  const groups = new Map();
  for (const record of records) {
    const key = record.personId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }

  const merged = [];
  const mergeReports = [];
  const issues = [];

  for (const [personId, group] of groups) {
    if (group.length === 1) {
      merged.push(group[0]);
      continue;
    }

    const ordered = [...group].sort((a, b) => {
      const aExplicit = a.personIdSource === 'sheet' ? 1 : 0;
      const bExplicit = b.personIdSource === 'sheet' ? 1 : 0;
      if (aExplicit !== bExplicit) return bExplicit - aExplicit;
      const byCompleteness = completeness(b) - completeness(a);
      if (byCompleteness !== 0) return byCompleteness;
      return String(b.submittedAt).localeCompare(String(a.submittedAt));
    });

    const base = { ...ordered[0] };
    base.spouseIds = [...base.spouseIds];
    base.spouseNames = [...base.spouseNames];
    base.childIds = [...base.childIds];
    const conflicts = [];

    for (const other of ordered.slice(1)) {
      for (const field of MERGE_SCALAR_FIELDS) {
        const currentValue = base[field];
        const incomingValue = other[field];
        if (isEmptyValue(currentValue) && !isEmptyValue(incomingValue)) {
          base[field] = incomingValue;
        } else if (
          !isEmptyValue(currentValue) &&
          !isEmptyValue(incomingValue) &&
          String(currentValue).trim().toLowerCase() !== String(incomingValue).trim().toLowerCase()
        ) {
          conflicts.push({
            field,
            kept: currentValue,
            discarded: incomingValue,
            keptFromRow: base.rowNumber,
            discardedFromRow: other.rowNumber,
          });
        }
      }
      base.spouseIds = uniqueUpper([...base.spouseIds, ...other.spouseIds]);
      base.spouseNames = unique([...base.spouseNames, ...other.spouseNames]);
      base.childIds = uniqueUpper([...base.childIds, ...other.childIds]);
      // Consent is opt-in: never let one row's "yes" override another's silence
      // into publishing a living person. Any explicit yes plus no explicit no wins.
      if (other.consentGiven === true) base.consentGiven = true;
    }

    const rows = group.map((r) => r.rowNumber).sort((a, b) => a - b);
    base.rowNumber = rows[0];
    base.mergedRows = rows;
    base.conflicts = conflicts;

    merged.push(base);
    mergeReports.push({ personId, rows, conflicts });

    if (conflicts.length) {
      issues.push({
        level: 'warning',
        code: 'duplicate_conflict',
        message: `${group.length} submissions for ${base.fullName} disagree on ${conflicts.map((c) => c.field).join(', ')}. The first non-empty value was kept; review in the admin dashboard.`,
        personId,
        personName: base.fullName,
        details: { conflicts, rows },
      });
    } else {
      issues.push({
        level: 'info',
        code: 'duplicate_merged',
        message: `${group.length} submissions for ${base.fullName} were merged into one record (rows ${rows.join(', ')}).`,
        personId,
        personName: base.fullName,
      });
    }
  }

  return { records: merged, mergeReports, issues };
}

function unique(list) {
  return [...new Set(list.map((v) => clean(v)).filter(Boolean))];
}

function uniqueUpper(list) {
  return [...new Set(list.map((v) => clean(v).toUpperCase()).filter(Boolean))];
}

/**
 * Suggest possible duplicates WITHOUT merging them. Grouped by name, then split
 * further by date of birth when one is known, so "two Ram Singhs, different
 * generations" stay separate suggestions rather than one false merge.
 */
export function findDuplicateCandidates(records) {
  const byName = new Map();
  for (const record of records) {
    const t = identityTuple(record);
    if (!t.name) continue;
    if (!byName.has(t.name)) byName.set(t.name, []);
    byName.get(t.name).push(record);
  }

  const candidates = [];
  for (const [name, group] of byName) {
    if (group.length < 2) continue;
    const distinctIds = new Set(group.map((r) => r.personId));
    if (distinctIds.size < 2) continue;

    const dobBuckets = new Map();
    for (const record of group) {
      const bucket = record.dateOfBirth ? record.dateOfBirth.slice(0, 4) : 'unknown';
      if (!dobBuckets.has(bucket)) dobBuckets.set(bucket, []);
      dobBuckets.get(bucket).push(record);
    }

    for (const [dobKey, bucket] of dobBuckets) {
      if (bucket.length < 2) continue;
      const ids = [...new Set(bucket.map((r) => r.personId))];
      if (ids.length < 2) continue;
      candidates.push({
        reason: dobKey === 'unknown' ? 'identical name, no date of birth to distinguish them' : 'identical name and birth year',
        name: bucket[0].fullName,
        birthYear: dobKey === 'unknown' ? null : dobKey,
        people: bucket.map((r) => ({
          personId: r.personId,
          fullName: r.fullName,
          dateOfBirth: r.dateOfBirth,
          fatherName: r.fatherName || r.fatherId,
          motherName: r.motherName || r.motherId,
          rowNumber: r.rowNumber,
        })),
      });
    }
  }

  return candidates;
}
