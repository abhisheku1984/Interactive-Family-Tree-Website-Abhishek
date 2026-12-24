/**
 * Privacy enforcement.
 *
 * Two independent gates, both applied server-side so suppressed data never
 * reaches the browser:
 *
 *   1. Record visibility  public -> family -> private (who may see the record)
 *   2. Consent            a living person with no recorded consent is never
 *                         shown to anonymous visitors, whatever the visibility
 *                         column says.
 *
 * Family members are treated as the intended audience of the archive: they see
 * everything that is not marked private. Only the public tier applies the
 * consent gate.
 */
import { yearOf, formatDate, ageFrom } from '../lib/dates.js';

export const TIERS = Object.freeze({ public: 'public', family: 'family', admin: 'admin' });

export function isLiving(person) {
  return !person.isDeceased && !person.dateOfDeath;
}

/** The visibility that actually applies, after the consent gate. */
export function effectiveVisibility(person) {
  if (person.status === 'rejected') return 'private';
  if (isLiving(person) && !person.consentGiven) return 'private';
  return person.visibility;
}

export function canView(person, tier) {
  if (tier === TIERS.admin) return true;
  if (person.status === 'rejected') return false;

  const visibility = person.visibility;
  if (visibility === 'private') return false;
  if (tier === TIERS.family) return true;

  // Public tier: unverified submissions are never published, even if the
  // submitter asked for a public record.
  if (person.status === 'pending') return false;
  if (visibility !== 'public') return false;
  if (isLiving(person) && !person.consentGiven) return false;
  return true;
}

/** Human-readable reason a record is hidden, for admin tooling. */
export function hiddenReason(person) {
  if (person.status === 'rejected') return 'Record was rejected during verification.';
  if (person.visibility === 'private') return 'Privacy is set to private.';
  if (isLiving(person) && !person.consentGiven) return 'Living person without recorded consent to publish.';
  if (person.status === 'pending') return 'Awaiting administrator verification.';
  return 'Visible to family members only.';
}

const PUBLIC_FIELDS = [
  'personId', 'fullName', 'nickname', 'gender', 'photoUrl', 'isDeceased',
  'birthplace', 'education', 'profession', 'familyBackground', 'ancestralVillage',
  'biography', 'historicalNotes', 'familyBranchId',
];

/**
 * Project a person into the shape a given tier may receive.
 * Living people at the public tier get year-only dates; contact details never
 * leave the server for anonymous visitors.
 */
export function projectPerson(person, tier, graph, now = new Date()) {
  const living = isLiving(person);
  const out = {
    personId: person.personId,
    restricted: {
      contact: tier === TIERS.public,
      exactDates: tier === TIERS.public && living,
      visible: true,
    },
  };

  for (const field of PUBLIC_FIELDS) out[field] = person[field] ?? '';

  const showExactDates = tier !== TIERS.public || !living;
  if (showExactDates) {
    out.dateOfBirth = person.dateOfBirth || '';
    out.dateOfDeath = person.dateOfDeath || '';
    out.dobPrecision = person.dobPrecision;
    out.dodPrecision = person.dodPrecision;
    out.dobCirca = person.dobCirca;
  } else {
    out.yearBorn = yearOf(person.dateOfBirth);
    out.dateOfBirth = '';
    out.dateOfDeath = '';
  }

  out.dateOfBirthLabel = showExactDates ? formatDate(person.dateOfBirth) : String(yearOf(person.dateOfBirth) ?? '');
  out.dateOfDeathLabel = showExactDates ? formatDate(person.dateOfDeath) : '';
  out.isLiving = living;
  out.age = ageFrom(person.dateOfBirth, person.dateOfDeath, now);
  out.generation = graph ? (graph.generations.get(person.personId) ?? 0) : 0;
  // Placement only — no personal information — so every tier gets it and the
  // tree looks the same for everyone.
  out.treeOrder = Number.isFinite(person.treeOrder) ? person.treeOrder : null;

  if (tier === TIERS.family || tier === TIERS.admin) {
    out.email = person.email || '';
    out.phone = person.phone || '';
    out.consentGiven = Boolean(person.consentGiven);
    out.consentAnswered = Boolean(person.consentAnswered);
    // Editable settings and relationship IDs: family members need both to use
    // the update page. They describe the record itself, not private data.
    out.visibility = person.visibility;
    out.fatherId = person.fatherId || '';
    out.motherId = person.motherId || '';
    out.spouseIds = Array.isArray(person.spouseIds) ? [...person.spouseIds] : [];
  }

  if (tier === TIERS.admin) {
    out.status = person.status;
    out.visibility = person.visibility;
    out.effectiveVisibility = effectiveVisibility(person);
    out.rowNumber = person.rowNumber;
    out.mergedRows = person.mergedRows || [person.rowNumber];
    out.conflicts = person.conflicts || [];
    out.submittedAt = person.submittedAt || '';
    out.fatherId = person.fatherId || '';
    out.motherId = person.motherId || '';
    out.spouseIds = person.spouseIds || [];
  }

  return out;
}

/**
 * Minimal reference used for relationship lists: enough to render a link,
 * nothing that leaks a hidden person's details.
 */
export function projectReference(person, tier) {
  if (!person) {
    return { personId: '', fullName: '', photoUrl: '', placeholder: true, hidden: false };
  }
  if (!canView(person, tier)) {
    return {
      personId: person.personId,
      fullName: 'Private record',
      photoUrl: '',
      hidden: true,
      placeholder: false,
      generation: null,
    };
  }
  return {
    personId: person.personId,
    fullName: person.fullName,
    photoUrl: person.photoUrl || '',
    nickname: person.nickname || '',
    isDeceased: Boolean(person.isDeceased || person.dateOfDeath),
    hidden: false,
    placeholder: false,
    yearBorn: yearOf(person.dateOfBirth),
  };
}
