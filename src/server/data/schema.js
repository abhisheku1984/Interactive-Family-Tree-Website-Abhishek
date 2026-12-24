/**
 * The canonical shape of the archive.
 *
 * A Google Sheet is read by header name (see normalize.js), so the wording in a
 * sheet may vary. A local JSON store has no header row of its own until this
 * file writes one, so these lists are the headers it is created with — and the
 * columns `scripts/add-columns.mjs` adds when an older archive is missing one.
 *
 * Order matters: a new column is inserted at the position it holds here, so a
 * column added later (Deceased, Tree Order) lands next to the fields it belongs
 * with and every existing value keeps its place.
 */

/** One row per person, in the order the fields appear on the site. */
export const PEOPLE_HEADERS = Object.freeze([
  'Timestamp',
  'Full Name',
  'Nickname',
  'Gender',
  'Date of Birth',
  'Date of Death',
  'Deceased',
  'Photograph',
  'Birthplace',
  'Ancestral Village',
  'Education',
  'Profession',
  'Family Background',
  'Biography',
  'Historical Information',
  "Father's Person ID",
  "Mother's Person ID",
  "Spouse's Person ID",
  'Branch',
  // Presentation only: where a box sits left to right inside its generation.
  // Blank means "place me automatically". Never a parent link.
  'Tree Order',
  'Person ID',
  'Privacy Setting',
  'Consent to Publish',
  'Email',
  'Mobile Number',
  'Status',
  'Last Updated',
]);

/**
 * Explicit relationship rows, for links that are not a parent or a spouse
 * column on a person (an edge id, a marriage date, a note). The default local
 * archive keeps this table with its headers and no rows; spouse and parent
 * links live in the People columns.
 */
export const RELATIONSHIP_HEADERS = Object.freeze([
  'Edge ID',
  'Type',
  'From Person ID',
  'To Person ID',
  'Role',
  'Status',
  'Start Date',
  'End Date',
  'Notes',
]);

/** Table names as they are stored in the JSON file and named in Google Sheets. */
export const TABLE_NAMES = Object.freeze({
  people: 'People',
  relationships: 'Relationships',
});
