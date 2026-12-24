/**
 * The printed Vansavali, as data.
 *
 * The family chart is a hand-drawn sheet: a single line of descent down the
 * left, a cluster of sons and grandsons under it, and one separate group on the
 * right-hand side. Every link below was read off that picture, box by box, by
 * following the connecting bars rather than by assuming that people drawn on
 * the same line are brothers.
 *
 * What the picture shows (father -> children):
 *
 *   Moti      -> Ramyad, Dashrath
 *   Ramyad    -> Ramdhani, Gorakh, Kuber
 *   Ramdhani  -> Bharmdev, Inderdev, Ramshish
 *   Kuber     -> Parasnath, Shivji, Ramakant
 *   Dashrath  -> nothing drawn beneath his box
 *   Bharmdev  -> Thakur Ji, Narsingh
 *   Ramshish  -> Benkunth Nath, Dhruv, Rajendra
 *   Parasnath -> Nand Jee, Surendra
 *   Ramakant  -> Chhotan Ji
 *   Gorakh    -> nothing drawn beneath his box
 *
 * Two traps in reading it, worth recording so nobody "corrects" the tree back:
 *
 *  - The right-hand group (Parasnath, Shivji, Ramakant) hangs from **Kuber**.
 *    The bar above them starts under Kuber's box, two columns to the right of
 *    Dashrath's, not from Dashrath himself.
 *  - The chart spells two names **Bharmdev** and **Inderdev**; they are not
 *    "Bhardev"/"Inderdey", whatever a hurried reading suggests.
 *
 * The names are stored plainly ("Moti Upadhyay"): the chart's "Shri" is added
 * for display by the website, so the sheet stays searchable and editable.
 *
 * `loadVansavali(repo)` puts this into an archive. It is safe to run repeatedly:
 * someone already stored is left alone (or, with `refresh`, only the links and
 * flags that differ are written back — never a name the family has corrected).
 */
import { clean } from '../lib/text.js';

/** How the chart addresses each person, kept in every record's history. */
const SOURCE_NOTE = 'Recorded from the family Vansavali chart, which lists this person as “Shri %NAME%”.';

const VILLAGE = 'Pasarma, Gopalganj, Bihar';
const BRANCH = 'Pasarma';

/**
 * Generation 0 is the top of the chart; the order here is the order the chart
 * reads left to right / top to bottom, and it is the order the import writes,
 * so an archive built from it draws the family the way the paper does.
 */
export const VANSAVALI = Object.freeze([
  { name: 'Moti Upadhyay', father: null, generation: 0 },
  { name: 'Ramyad Upadhyay', father: 'Moti Upadhyay', generation: 1 },
  { name: 'Dashrath Upadhyay', father: 'Moti Upadhyay', generation: 1 },
  { name: 'Ramdhani Upadhyay', father: 'Ramyad Upadhyay', generation: 2 },
  { name: 'Gorakh Upadhyay', father: 'Ramyad Upadhyay', generation: 2 },
  { name: 'Kuber Upadhyay', father: 'Ramyad Upadhyay', generation: 2 },
  { name: 'Bharmdev Upadhyay', father: 'Ramdhani Upadhyay', generation: 3 },
  { name: 'Inderdev Upadhyay', father: 'Ramdhani Upadhyay', generation: 3 },
  { name: 'Ramshish Upadhyay', father: 'Ramdhani Upadhyay', generation: 3 },
  { name: 'Parasnath Upadhyay', father: 'Kuber Upadhyay', generation: 3 },
  { name: 'Shivji Upadhyay', father: 'Kuber Upadhyay', generation: 3 },
  { name: 'Ramakant Upadhyay', father: 'Kuber Upadhyay', generation: 3 },
  { name: 'Thakur Ji Upadhyay', father: 'Bharmdev Upadhyay', generation: 4 },
  { name: 'Narsingh Upadhyay', father: 'Bharmdev Upadhyay', generation: 4 },
  { name: 'Benkunth Nath Upadhyay', father: 'Ramshish Upadhyay', generation: 4 },
  { name: 'Dhruv Upadhyay', father: 'Ramshish Upadhyay', generation: 4 },
  { name: 'Rajendra Upadhyay', father: 'Ramshish Upadhyay', generation: 4 },
  { name: 'Nand Jee Upadhyay', father: 'Parasnath Upadhyay', generation: 4 },
  { name: 'Surendra Upadhyay', father: 'Parasnath Upadhyay', generation: 4 },
  { name: 'Chhotan Ji Upadhyay', father: 'Ramakant Upadhyay', generation: 4 },
]);

const key = (value) => clean(value).toLowerCase().replace(/\s+/g, ' ');

/** The fields the chart knows about a person. */
function fieldsFor(entry, fatherId) {
  const fields = {
    fullName: entry.name,
    gender: 'male',
    isDeceased: 'Yes',
    consentGiven: 'No',
    visibility: 'public',
    ancestralVillage: VILLAGE,
    familyBranchId: BRANCH,
    historicalNotes: SOURCE_NOTE.replace('%NAME%', entry.name),
  };
  if (fatherId) fields.fatherId = fatherId;
  return fields;
}

/**
 * Write the chart into an archive.
 *
 * @param {object} repo            the repository (createRepository(...))
 * @param {{ refresh?: boolean, dryRun?: boolean }} options
 * @returns {Promise<{ created: string[], refreshed: string[], skipped: string[] }>}
 */
export async function loadVansavali(repo, { refresh = false, dryRun = false } = {}) {
  const created = [];
  const refreshed = [];
  const skipped = [];

  let snapshot = await repo.getSnapshot();
  const byName = new Map();
  for (const record of snapshot.records) byName.set(key(record.fullName), record);

  for (const entry of VANSAVALI) {
    const existing = byName.get(key(entry.name)) || null;
    const father = entry.father ? byName.get(key(entry.father)) || null : null;
    if (entry.father && !father) {
      throw new Error(`The chart says ${entry.name} is a son of ${entry.father}, who is not in the archive yet.`);
    }
    const fatherId = father?.personId || '';

    if (!existing) {
      if (dryRun) {
        created.push(entry.name);
        continue;
      }
      const result = await repo.contribute({ kind: 'create', fields: fieldsFor(entry, fatherId) });
      const record = { personId: result.personId, fullName: entry.name, fatherId };
      byName.set(key(entry.name), record);
      created.push(entry.name);
      continue;
    }

    if (!refresh) {
      skipped.push(entry.name);
      continue;
    }

    // Only what the chart is authoritative about, and only where it differs:
    // a name the family corrected is theirs, not the chart's.
    const wanted = {
      fatherId,
      isDeceased: 'Yes',
      visibility: 'public',
      ancestralVillage: VILLAGE,
      familyBranchId: BRANCH,
    };
    const changed = {};
    for (const [field, value] of Object.entries(wanted)) {
      const current = field === 'isDeceased' ? (existing.isDeceased ? 'Yes' : 'No') : String(existing[field] ?? '');
      if (String(value) !== current) changed[field] = value;
    }

    if (!Object.keys(changed).length) {
      skipped.push(entry.name);
      continue;
    }
    if (dryRun) {
      refreshed.push(entry.name);
      continue;
    }
    await repo.contribute({ kind: 'update', personId: existing.personId, fields: changed });
    refreshed.push(entry.name);
    byName.set(key(entry.name), { ...existing, ...changed, fatherId });
  }

  return { created, refreshed, skipped };
}
