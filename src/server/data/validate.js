/**
 * Data integrity validation.
 *
 * Everything here reports rather than repairs, except where a bad link would
 * corrupt the chart (those were already skipped during graph construction).
 * Issues are addressed to an admin, so each message names the row and person.
 */
import { yearOf } from '../lib/dates.js';

const severityRank = { error: 0, warning: 1, info: 2 };

export function validateFamily(records, graph, { now = new Date() } = {}) {
  const issues = [];
  const add = (level, code, message, extra = {}) => issues.push({ level, code, message, ...extra });
  const thisYear = now.getUTCFullYear();

  for (const record of records) {
    const label = record.fullName || record.personId;

    if (record.fullName.length < 2) {
      add('error', 'name_too_short', `"${record.fullName}" is too short to be a usable name.`, { personId: record.personId, rowNumber: record.rowNumber });
    }
    if (/\d/.test(record.fullName)) {
      add('warning', 'name_has_digits', `The name "${record.fullName}" contains digits — check the sheet column alignment.`, { personId: record.personId, rowNumber: record.rowNumber });
    }

    const birthYear = yearOf(record.dateOfBirth);
    const deathYear = yearOf(record.dateOfDeath);

    if (birthYear && birthYear > thisYear) {
      add('error', 'birth_in_future', `${label} has a birth year of ${birthYear}, which is in the future.`, { personId: record.personId, field: 'dateOfBirth', rowNumber: record.rowNumber });
    }
    if (deathYear && deathYear > thisYear) {
      add('warning', 'death_in_future', `${label} has a death year of ${deathYear}, which is in the future.`, { personId: record.personId, field: 'dateOfDeath', rowNumber: record.rowNumber });
    }
    if (birthYear && deathYear && deathYear < birthYear) {
      add('error', 'death_before_birth', `${label} has a death year (${deathYear}) before their birth year (${birthYear}).`, { personId: record.personId, field: 'dateOfDeath', rowNumber: record.rowNumber });
    }
    // Computed directly rather than via ageFrom(), which deliberately caps at
    // 130 for display. Here an impossible age is exactly what we want to see.
    if (birthYear) {
      const endYear = deathYear || thisYear;
      const approxAge = endYear - birthYear;
      if (approxAge > 115) {
        add('warning', 'implausible_age', `${label} would be ${approxAge} years old — check the birth year.`, { personId: record.personId, field: 'dateOfBirth', rowNumber: record.rowNumber });
      }
    }
    if (!record.isDeceased && record.dateOfDeath) {
      add('warning', 'deceased_flag_conflict', `${label} has a date of death but is not marked deceased.`, { personId: record.personId, rowNumber: record.rowNumber });
    }
    if (record.isDeceased && !record.dateOfDeath) {
      add('info', 'deceased_without_date', `${label} is marked deceased but has no date of death recorded.`, { personId: record.personId, rowNumber: record.rowNumber });
    }

    if (record.gender === 'unknown') {
      add('info', 'gender_unknown', `${label} has no gender recorded, so father/mother labels may be approximate.`, { personId: record.personId, rowNumber: record.rowNumber });
    }

    // Parent gender vs. role.
    const fatherId = graph.fatherOf.get(record.personId);
    const motherId = graph.motherOf.get(record.personId);
    const father = fatherId ? graph.people.get(fatherId) : null;
    const mother = motherId ? graph.people.get(motherId) : null;

    if (fatherId && fatherId === motherId) {
      add('error', 'same_parent_twice', `${label} lists the same person (${fatherId}) as both father and mother.`, { personId: record.personId, rowNumber: record.rowNumber });
    }
    if (father && father.gender === 'female') {
      add('warning', 'father_gender', `${label}'s father ${father.fullName} is recorded as female.`, { personId: record.personId, rowNumber: record.rowNumber });
    }
    if (mother && mother.gender === 'male') {
      add('warning', 'mother_gender', `${label}'s mother ${mother.fullName} is recorded as male.`, { personId: record.personId, rowNumber: record.rowNumber });
    }

    // Two different people in the same role.
    const directParents = [...(graph.parentIdsOf.get(record.personId) || [])];
    const roleFathers = directParents.filter((pid) => graph.people.get(pid)?.gender === 'male');
    const roleMothers = directParents.filter((pid) => graph.people.get(pid)?.gender === 'female');
    if (roleFathers.length > 1) {
      add('error', 'multiple_fathers', `${label} is linked to ${roleFathers.length} fathers (${roleFathers.join(', ')}). Confirm which is correct — step and adoptive parents belong in the Relationships sheet.`, { personId: record.personId, rowNumber: record.rowNumber });
    }
    if (roleMothers.length > 1) {
      add('error', 'multiple_mothers', `${label} is linked to ${roleMothers.length} mothers (${roleMothers.join(', ')}). Confirm which is correct.`, { personId: record.personId, rowNumber: record.rowNumber });
    }

    // Parent must not be younger than their child.
    for (const parentId of directParents) {
      const parent = graph.people.get(parentId);
      if (!parent) continue;
      const parentBirth = yearOf(parent.dateOfBirth);
      const childBirth = yearOf(record.dateOfBirth);
      if (parentBirth && childBirth && parentBirth >= childBirth) {
        add('error', 'parent_not_older', `${parent.fullName} (born ${parentBirth}) is listed as a parent of ${record.fullName} (born ${childBirth}).`, { personId: record.personId, rowNumber: record.rowNumber });
      } else if (parentBirth && childBirth && childBirth - parentBirth < 12) {
        add('warning', 'parent_too_young', `${parent.fullName} would have been ${childBirth - parentBirth} when ${record.fullName} was born.`, { personId: record.personId, rowNumber: record.rowNumber });
      }
    }

    // Spouses must not be ancestors/descendants of each other.
    for (const edge of graph.spouseIdsOf.get(record.personId)?.values() || []) {
      const otherId = edge.a === record.personId ? edge.b : edge.a;
      if (isAncestor(graph, otherId, record.personId) || isAncestor(graph, record.personId, otherId)) {
        add('error', 'spouse_is_relative', `${label} is recorded as a spouse of their own ancestor/descendant (${otherId}).`, { personId: record.personId, rowNumber: record.rowNumber });
      }
    }

    // Privacy + consent.
    const living = !record.isDeceased && !record.dateOfDeath;
    if (living && !record.consentGiven) {
      add('warning', 'consent_missing', `${label} is living and has not consented to publication, so their record is hidden from public visitors.`, { personId: record.personId, rowNumber: record.rowNumber });
    }
    if (!record.consentAnswered) {
      add('info', 'consent_not_asked', `No consent answer recorded for ${label}.`, { personId: record.personId, rowNumber: record.rowNumber });
    }

    // Isolation.
    const hasAnyLink =
      (graph.parentIdsOf.get(record.personId)?.size || 0) > 0 ||
      (graph.childIdsOf.get(record.personId)?.size || 0) > 0 ||
      (graph.spouseIdsOf.get(record.personId)?.size || 0) > 0;
    if (!hasAnyLink) {
      add('info', 'unconnected_person', `${label} has no recorded relationships and will appear as a standalone entry.`, { personId: record.personId, rowNumber: record.rowNumber });
    }

    if (record.status === 'pending') {
      add('info', 'awaiting_verification', `${label} has not been verified yet.`, { personId: record.personId, rowNumber: record.rowNumber });
    }
  }

  issues.sort((a, b) => severityRank[a.level] - severityRank[b.level]);

  const summary = {
    error: issues.filter((i) => i.level === 'error').length,
    warning: issues.filter((i) => i.level === 'warning').length,
    info: issues.filter((i) => i.level === 'info').length,
    total: issues.length,
  };

  return { issues, summary };
}

function isAncestor(graph, ancestorId, descendantId, maxDepth = 12) {
  const seen = new Set([descendantId]);
  let frontier = [descendantId];
  for (let depth = 0; depth < maxDepth && frontier.length; depth += 1) {
    const next = [];
    for (const id of frontier) {
      for (const parentId of graph.parentIdsOf.get(id) || []) {
        if (parentId === ancestorId) return true;
        if (!seen.has(parentId)) {
          seen.add(parentId);
          next.push(parentId);
        }
      }
    }
    frontier = next;
  }
  return false;
}
