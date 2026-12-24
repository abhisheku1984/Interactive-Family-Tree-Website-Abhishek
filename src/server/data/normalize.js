/**
 * Sheet -> record normalisation.
 *
 * Google Forms writes a header row built from question titles, which vary from
 * form to form ("Father's Name", "Father Name", "father_name"). Every column is
 * matched through an alias table rather than by position, so the app keeps
 * working when questions are reordered, renamed, or added.
 */
import { clean, normalizeKey, splitList } from '../lib/text.js';
import { parseBool, parseGender, parseStatus, parseVisibility } from '../lib/flags.js';

/**
 * The left-to-right position an administrator set in Arrange mode.
 * Null means "no opinion" — the layout decides.
 */
export function parseTreeOrder(raw) {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  return Math.max(-100000, Math.min(100000, value));
}
import { parseSheetDate } from '../lib/dates.js';

/**
 * canonical field -> accepted header aliases.
 * Aliases are compared after normalizeKey() (lowercase, alphanumerics only).
 */
const PEOPLE_ALIASES = {
  personId: ['personid', 'id', 'uniqueid', 'memberid', 'recordid', 'familyid', 'personidentifier'],
  fullName: ['fullname', 'name', 'nameofperson', 'personname', 'yourfullname', 'fullnameofmember', 'membername'],
  nickname: ['nickname', 'petname', 'knownas', 'alias'],
  gender: ['gender', 'sex'],
  photoUrl: ['photo', 'photograph', 'photo url', 'photourl', 'picture', 'image', 'imageurl', 'profilephoto', 'profilepicture', 'uploadphoto', 'photographurl'],
  dateOfBirth: ['dateofbirth', 'dob', 'birthdate', 'born', 'birthday'],
  dateOfDeath: ['dateofdeath', 'dod', 'deathdate', 'died', 'diedon', 'dateofpassing'],
  isDeceased: ['deceased', 'isdeceased', 'haspassedaway', 'passedaway'],
  // "Alive"/"Living" columns carry the opposite polarity and are handled below.
  isAliveColumn: ['alive', 'isalive', 'living', 'isliving'],
  birthplace: ['birthplace', 'placeofbirth', 'bornat', 'birthcity', 'birthvillage'],
  education: ['education', 'qualification', 'qualifications', 'educationdetails', 'schooling', 'highesteducation'],
  profession: ['profession', 'occupation', 'job', 'work', 'career', 'designation'],
  familyBackground: ['familybackground', 'familydetails', 'background', 'aboutfamily'],
  ancestralVillage: ['ancestralvillage', 'ancestralplace', 'nativevillage', 'nativeplace', 'village', 'hometown', 'homestead', 'rootvillage'],
  biography: ['biography', 'bio', 'about', 'aboutperson', 'lifehistory', 'description', 'shortbio'],
  historicalNotes: ['historicalinformation', 'historicalnotes', 'history', 'notes', 'familystory', 'story', 'anecdotes'],
  fatherId: ['fatherid', 'fatherpersonid', 'fatherspersonid', 'idoffather', 'fatherofpersonid'],
  fatherName: ['fathersname', 'fathername', 'nameoffather', 'father'],
  motherId: ['motherid', 'motherpersonid', 'motherspersonid', 'idofmother', 'motherofpersonid'],
  motherName: ['mothersname', 'mothername', 'nameofmother', 'mother'],
  spouseIds: ['spouseids', 'spouseid', 'spousepersonid', 'spousespersonid', 'spousepersonids'],
  spouseNames: ['spouse', 'spousename', 'spousesname', 'nameofspouse', 'husband', 'wife', 'partner'],
  childIds: ['childids', 'childrenids', 'childrenid'],
  familyBranchId: ['familybranchid', 'familybranch', 'branch', 'branchid', 'lineage', 'clan', 'gotra'],
  treeOrder: ['treeorder', 'tree order', 'displayorder', 'arrangeorder', 'columnorder', 'position'],
  visibility: ['visibility', 'privacy', 'privacysetting', 'sharinglevel', 'whocansee', 'whoshouldseethis'],
  consentGiven: ['consent', 'consentgiven', 'consenttopublish', 'publishpermission', 'permissiontopublish'],
  email: ['email', 'emailaddress', 'emailid'],
  phone: ['phone', 'phoneno', 'phonenumber', 'mobile', 'mobileno', 'mobilenumber', 'contactnumber', 'whatsapp', 'whatsappnumber'],
  status: ['status', 'verificationstatus', 'verified', 'reviewstatus'],
  submittedAt: ['timestamp', 'submittedat', 'submissiontime', 'createdat', 'submittedon'],
  updatedAt: ['updatedat', 'lastupdated', 'modifiedat', 'lastmodified'],
};

const RELATIONSHIP_ALIASES = {
  edgeId: ['edgeid', 'id', 'relationshipid'],
  type: ['type', 'relationshiptype', 'relation', 'kind'],
  from: ['from', 'frompersonid', 'persona', 'source', 'sourceid', 'parentid', 'husbandid'],
  to: ['to', 'topersonid', 'personb', 'target', 'targetid', 'childid', 'wifeid'],
  role: ['role', 'parentrole', 'genderrolement', 'as'],
  status: ['status', 'marriagestatus', 'relationshipstatus'],
  startDate: ['startdate', 'marriagedate', 'fromdate', 'weddingdate'],
  endDate: ['enddate', 'divorcedate', 'todate'],
  notes: ['notes', 'note', 'comment', 'remarks'],
};

/** Build normalised alias -> field lookup once per table definition. */
function buildAliasIndex(aliasTable) {
  const index = new Map();
  for (const [field, aliases] of Object.entries(aliasTable)) {
    index.set(normalizeKey(field), field);
    for (const alias of aliases) {
      index.set(normalizeKey(alias), field);
    }
  }
  return index;
}

const PEOPLE_INDEX = buildAliasIndex(PEOPLE_ALIASES);
const RELATIONSHIP_INDEX = buildAliasIndex(RELATIONSHIP_ALIASES);

/**
 * Map header cells onto canonical fields.
 * @returns {{ fieldToIndex: Map<string, number>, unmapped: string[], duplicates: string[] }}
 */
export function mapHeaders(headers, index) {
  const fieldToIndex = new Map();
  const unmapped = [];
  const duplicates = [];
  headers.forEach((header, columnIndex) => {
    const key = normalizeKey(header);
    if (!key) return;
    const field = index.get(key);
    if (!field) {
      unmapped.push(clean(header));
      return;
    }
    if (fieldToIndex.has(field)) {
      duplicates.push(clean(header));
      return;
    }
    fieldToIndex.set(field, columnIndex);
  });
  return { fieldToIndex, unmapped, duplicates };
}

function cell(cells, fieldToIndex, field) {
  const idx = fieldToIndex.get(field);
  if (idx === undefined) return '';
  return clean(cells[idx]);
}

function makeIssue(level, code, message, extra = {}) {
  return { level, code, message, ...extra };
}

function normalizeUrl(value) {
  const raw = clean(value);
  if (!raw) return { url: '', issue: null };
  // Google Forms file-upload answers often look like a bare Drive id or a
  // drive.google.com/open?id=... link. Keep https links, flag the rest.
  if (/^https:\/\//i.test(raw)) return { url: raw, issue: null };
  if (/^http:\/\//i.test(raw)) {
    return { url: raw.replace(/^http:/i, 'https:'), issue: 'Photo URL was http:// and has been upgraded to https://' };
  }
  const driveIdMatch = raw.match(/^(?:https?:\/\/drive\.google\.com\/(?:open\?id=|file\/d\/))?([\w-]{20,})/);
  if (driveIdMatch) {
    return { url: `https://drive.google.com/thumbnail?id=${driveIdMatch[1]}&sz=w512`, issue: null };
  }
  return { url: '', issue: `Photo value "${raw.slice(0, 40)}" is not a usable URL` };
}

/**
 * Convert People rows into records.
 * @param {{ headers: string[], rows: { rowNumber: number, cells: string[] }[] }} table
 */
export function normalizePeople(table) {
  const { fieldToIndex, unmapped, duplicates } = mapHeaders(table.headers, PEOPLE_INDEX);
  const issues = [];
  const tableIssues = [];

  if (!fieldToIndex.has('fullName')) {
    tableIssues.push(
      makeIssue('error', 'missing_name_column', 'No column could be matched to a person name. Expected a header such as "Full Name" or "Name".'),
    );
  }
  if (unmapped.length) {
    tableIssues.push(
      makeIssue('info', 'unmapped_columns', `Columns not understood (preserved but not displayed): ${unmapped.join(', ')}`, {
        columns: unmapped,
      }),
    );
  }
  if (duplicates.length) {
    tableIssues.push(
      makeIssue('warning', 'duplicate_columns', `Two columns map to the same field, later ones ignored: ${duplicates.join(', ')}`, {
        columns: duplicates,
      }),
    );
  }

  const records = [];
  for (const row of table.rows) {
    const cells = row.cells;
    const rowNumber = row.rowNumber;

    const fullName = cell(cells, fieldToIndex, 'fullName');
    if (!fullName && cells.every((c) => !clean(c))) continue; // skip blank rows silently
    if (!fullName) {
      issues.push(makeIssue('error', 'missing_name', 'Row has no name and cannot be added to the tree.', { rowNumber }));
      continue;
    }

    const dob = parseSheetDate(cell(cells, fieldToIndex, 'dateOfBirth'));
    const dod = parseSheetDate(cell(cells, fieldToIndex, 'dateOfDeath'));
    if (dob.warning) issues.push(makeIssue('warning', 'dob_parse', dob.warning, { rowNumber, personName: fullName }));
    if (dod.warning) issues.push(makeIssue('warning', 'dod_parse', dod.warning, { rowNumber, personName: fullName }));

    let isDeceased = parseBool(cell(cells, fieldToIndex, 'isDeceased'));
    const aliveAnswer = parseBool(cell(cells, fieldToIndex, 'isAliveColumn'));
    if (isDeceased === undefined && aliveAnswer !== undefined) isDeceased = !aliveAnswer;
    if (isDeceased === undefined && dod.value) isDeceased = true;
    if (isDeceased === undefined) isDeceased = false;

    const photo = normalizeUrl(cell(cells, fieldToIndex, 'photoUrl'));
    if (photo.issue) issues.push(makeIssue('warning', 'photo_url', photo.issue, { rowNumber, personName: fullName }));

    const consentRaw = parseBool(cell(cells, fieldToIndex, 'consentGiven'));
    const statusRaw = cell(cells, fieldToIndex, 'status');

    const record = {
      personId: cell(cells, fieldToIndex, 'personId').toUpperCase().replace(/\s+/g, ''),
      fullName,
      nickname: cell(cells, fieldToIndex, 'nickname'),
      gender: parseGender(cell(cells, fieldToIndex, 'gender')),
      photoUrl: photo.url,
      dateOfBirth: dob.value,
      dobPrecision: dob.precision,
      dobCirca: dob.circa,
      dateOfDeath: dod.value,
      dodPrecision: dod.precision,
      isDeceased,
      birthplace: cell(cells, fieldToIndex, 'birthplace'),
      education: cell(cells, fieldToIndex, 'education'),
      profession: cell(cells, fieldToIndex, 'profession'),
      familyBackground: cell(cells, fieldToIndex, 'familyBackground'),
      ancestralVillage: cell(cells, fieldToIndex, 'ancestralVillage'),
      biography: cell(cells, fieldToIndex, 'biography'),
      historicalNotes: cell(cells, fieldToIndex, 'historicalNotes'),
      fatherId: cell(cells, fieldToIndex, 'fatherId').toUpperCase().replace(/\s+/g, ''),
      fatherName: cell(cells, fieldToIndex, 'fatherName'),
      motherId: cell(cells, fieldToIndex, 'motherId').toUpperCase().replace(/\s+/g, ''),
      motherName: cell(cells, fieldToIndex, 'motherName'),
      spouseIds: splitList(cell(cells, fieldToIndex, 'spouseIds')).map((v) => v.toUpperCase().replace(/\s+/g, '')),
      spouseNames: splitList(cell(cells, fieldToIndex, 'spouseNames')),
      childIds: splitList(cell(cells, fieldToIndex, 'childIds')).map((v) => v.toUpperCase().replace(/\s+/g, '')),
      familyBranchId: cell(cells, fieldToIndex, 'familyBranchId'),
      treeOrder: parseTreeOrder(cell(cells, fieldToIndex, 'treeOrder')),
      visibility: parseVisibility(cell(cells, fieldToIndex, 'visibility'), 'family'),
      consentGiven: consentRaw === true,
      consentAnswered: consentRaw !== undefined,
      email: cell(cells, fieldToIndex, 'email'),
      phone: cell(cells, fieldToIndex, 'phone'),
      status: parseStatus(statusRaw, 'pending'),
      submittedAt: cell(cells, fieldToIndex, 'submittedAt'),
      updatedAt: cell(cells, fieldToIndex, 'updatedAt'),
      rowNumber,
      source: 'sheet',
    };

    if (!record.personId) {
      issues.push(
        makeIssue('info', 'missing_person_id', `No Person ID in the sheet; one will be derived for row ${rowNumber}.`, {
          rowNumber,
          personName: fullName,
        }),
      );
    }

    records.push(record);
  }

  return { records, issues, tableIssues, fieldToIndex, unmapped };
}

/**
 * Convert Relationships rows into edges.
 * @param {{ headers: string[], rows: { rowNumber: number, cells: string[] }[] }} table
 */
export function normalizeRelationships(table) {
  const { fieldToIndex, unmapped } = mapHeaders(table.headers, RELATIONSHIP_INDEX);
  const issues = [];
  const tableIssues = [];
  const edges = [];

  if (!table.rows.length) return { edges, issues, tableIssues };

  const required = ['type', 'from', 'to'];
  const missing = required.filter((field) => !fieldToIndex.has(field));
  if (missing.length) {
    tableIssues.push(
      makeIssue(
        'warning',
        'relationships_headers',
        `Relationships sheet is missing required columns (${missing.join(', ')}); the sheet will be ignored and only People columns will be used.`,
      ),
    );
    return { edges, issues, tableIssues };
  }
  if (unmapped.length) {
    tableIssues.push(makeIssue('info', 'relationships_unmapped', `Unmapped relationship columns: ${unmapped.join(', ')}`));
  }

  for (const row of table.rows) {
    const cells = row.cells;
    if (cells.every((c) => !clean(c))) continue;

    const rawType = normalizeKey(cell(cells, fieldToIndex, 'type'));
    const from = cell(cells, fieldToIndex, 'from').toUpperCase().replace(/\s+/g, '');
    const to = cell(cells, fieldToIndex, 'to').toUpperCase().replace(/\s+/g, '');
    const rowNumber = row.rowNumber;

    let type = null;
    if (['parentchild', 'parent', 'child', 'fatherchild', 'motherchild', 'biological', 'adoptive', 'guardian'].includes(rawType)) {
      type = 'parent-child';
    } else if (['spouse', 'married', 'marriage', 'partner', 'husband', 'wife', 'couple'].includes(rawType)) {
      type = 'spouse';
    }

    if (!type) {
      issues.push(makeIssue('warning', 'relationship_type', `Unrecognised relationship type "${cell(cells, fieldToIndex, 'type')}"`, { rowNumber }));
      continue;
    }
    if (!from || !to) {
      issues.push(makeIssue('error', 'relationship_ids', 'Relationship row needs both a from- and a to-person ID.', { rowNumber }));
      continue;
    }
    if (from === to) {
      issues.push(makeIssue('error', 'relationship_self', `Relationship row links ${from} to itself and was skipped.`, { rowNumber, personId: from }));
      continue;
    }

    const roleRaw = normalizeKey(cell(cells, fieldToIndex, 'role'));
    const role = ['father', 'mother', 'parent'].includes(roleRaw) ? roleRaw : 'parent';
    const start = parseSheetDate(cell(cells, fieldToIndex, 'startDate'));
    const end = parseSheetDate(cell(cells, fieldToIndex, 'endDate'));

    edges.push({
      type,
      from,
      to,
      role: type === 'parent-child' ? role : null,
      status: cell(cells, fieldToIndex, 'status') || (type === 'spouse' ? 'married' : ''),
      startDate: start.value,
      endDate: end.value,
      notes: cell(cells, fieldToIndex, 'notes'),
      rowNumber,
      source: 'sheet',
    });
  }

  return { edges, issues, tableIssues };
}
