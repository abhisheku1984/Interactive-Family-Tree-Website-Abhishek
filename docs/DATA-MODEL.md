# Data model

## Identity

A person is identified by a **Person ID**, never by name.

* IDs are stored in the `Person ID` column when present.
* When a submission arrives without one, an ID is derived from the *identity
  tuple* — normalised name + date of birth + father ID + mother ID — as
  `FAM-` plus six Crockford-base32 characters (`src/server/lib/ids.js`).

Consequences, all intentional:

| Situation | Result |
| --- | --- |
| Same person submits the form twice | Same tuple → same ID → rows merged into one record |
| Two different people share a name | Different DOB/parents → different IDs → never merged |
| Only a name is known (no DOB, no parents) | Row number is mixed into the hash, so the records stay distinct and are reported as possible duplicates |
| Someone corrects a date of birth | The derived ID changes; the admin dashboard's "assign IDs" action writes IDs back so identity stops drifting |
| A person is added through the website | An ID is derived from name + birth + parents and stored on the row immediately, so it never drifts afterwards |

Administrators should run **Assign missing IDs** once after importing a batch of
Form responses. From then on the sheet, not the hash, is the source of truth.

## Where records come from

Two sources write the same table:

* **The website's Update info page** (`POST /api/contribute`) — the normal path.
  Needs the family access code.
* **A Google Form** — optional; each response is a new row in the sheet.

Records added on the website default to **family-only visibility** and
**consent: no**, so nothing becomes public by accident. With the default
`CONTRIBUTIONS_AUTO_VERIFY=true` they are immediately usable; set it to `false`
and they are written as `Status: Pending` for an administrator to approve.

The canonical column list used for local storage lives in
`src/server/data/schema.js` (Timestamp, Full Name, Nickname, Gender, Date of
Birth, Date of Death, Deceased, Photograph, Birthplace, Ancestral Village, Education,
Profession, Family Background, Biography, Historical Information, Father's
Person ID, Mother's Person ID, Spouse's Person ID, Branch, Tree Order, Person ID, Privacy
Setting, Consent to Publish, Email, Mobile Number, Status, Last Updated).

`Deceased` matters for privacy, not for display: a person with no death date is
treated as living, and a living person is only shown to visitors when consent has
been recorded. Ancestors usually have no death date, so `Deceased: Yes` is what
makes them visible. An older archive without that column can be brought up to
date with `node scripts/add-columns.mjs`, which inserts any missing canonical
column and pads the rows so existing values keep their positions.

Names are stored plainly — `Moti Upadhyay` — and the honorific is added only
when a name is shown: **Sri** for a man, **Smt.** for a woman (a name that
already begins with Shri/Sri/Smt./Dr./Late is left exactly as written). This
keeps search, sorting, the update form and the sheet matching on the name the
family typed. The tree orders a generation by birth year when dates exist, and
otherwise by the archive's own row order — the order of the written Vansavali —
rather than the alphabet.

`Tree Order` is presentation only: a number decides where someone sits left to
right inside their generation (lowest first), and a blank cell means "place me
automatically". The tree page's **Arrange boxes** control writes it through
`POST /api/admin/tree/order`; it never touches parentage, so no arrangement can
move a person to a different generation.

A Google Sheet only needs the columns you care about — but a field with no
column cannot be saved from the website, and the API says so
(`no_matching_columns`) rather than dropping the value.

## The `People` sheet

One row per submission, header row first (Google Forms convention). Headers are
resolved through an alias table, so wording can vary. See the README for the full
column list, and `src/server/data/normalize.js` for the aliases.

Parsing rules worth knowing:

* **Dates** accept ISO, `5 Jan 1952`, `Jan 5, 1952`, `05/01/1952`, Sheets serial
  numbers, and a bare year. Ambiguous `DD/MM/YYYY` values are read as
  day/month/year (the regional convention) and flagged. A year alone stays a
  year — the app never invents a day and month it does not know.
* **`circa` / `1948?`** marks the date as approximate, which the profile displays.
* **Yes/No columns** accept `yes`, `no`, `y`, `n`, `1`, `0`, `haan`, `हाँ`, `नहीं`.
  An `Alive` column is inverted into `isDeceased`.
* **Photos** must be `https://`. `http://` is upgraded; a bare Drive file id
  becomes a `drive.google.com/thumbnail` URL; anything else is reported and dropped.

## The `Relationships` sheet (optional)

Explicit edges for the cases a single column cannot express — step-parents,
adoptions, marriage dates, divorce:

| Type | From Person ID | To Person ID | Role | Status | Start Date | End Date | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `parent-child` | parent | child | `father` / `mother` / `parent` | | | | |
| `spouse` | partner A | partner B | | `married` / `divorced` / `widowed` | date | date | free text |

Column-derived links and relationship-sheet edges are merged; duplicates are
collapsed so a couple listed twice is still one marriage.

## The graph

`buildGraph()` produces, for every person:

| Index | Meaning |
| --- | --- |
| `parentIdsOf` | every known parent (biological, adoptive, step) |
| `childIdsOf` | derived children |
| `fatherOf` / `motherOf` | the parent whose role is `father` / `mother` |
| `spouseIdsOf` | spouses, with marriage metadata |
| `siblingIdsOf` | anyone sharing at least one parent |

**Siblings** share at least one parent. Full siblings share *both* known parents;
the rest are surfaced as half-siblings.

**Generations** are computed as the longest path from a root ancestor
(topological order over parent edges). Two corrections are applied:

1. A spouse with no parents of their own adopts their partner's generation, so
   someone who married into the family is not stranded at generation 1.
2. Cycles are broken and reported — the tree still renders, with an error in the
   admin issue list telling you which parent IDs to fix.

Generation `0` is the oldest recorded generation; the UI labels it
"Generation 1" for humans.

## Named relatives

`relativesOf(graph, id)` resolves the list the profile page shows:

parents, step-parents, grandparents, great-grandparents, siblings (and
half-siblings), spouses, children, grandchildren, uncles/aunts, cousins,
nephews/nieces. Everything is derived, nothing is stored.

## Duplicates

Two related but distinct problems (`src/server/data/dedupe.js`):

* **Same person, two rows** (same Person ID): merged field by field. Empty cells
  never overwrite known values; disagreements are recorded as conflicts and
  shown to the admin, naming both sheet rows.
* **Different people who look alike**: only ever *suggested*. Suggestions are
  grouped by normalised name and then by birth year, so "two Ram Singhs thirty
  years apart" stay separate.

Merging in the admin dashboard rewrites every parent/spouse/child reference that
pointed at the duplicate, then marks the duplicate row
`Rejected (merged into FAM-…)` and `Private`. The row is kept so the audit trail
still shows what was submitted.

## Validation

`validate.js` reports rather than repairs:

| Code | Level | Meaning |
| --- | --- | --- |
| `missing_name` | error | Row cannot be added |
| `received_birth_in_future` | error | Birth year is in the future |
| `death_before_birth` | error | Death precedes birth |
| `parent_not_older` | error | Parent born in the same year or later than the child |
| `multiple_fathers` / `multiple_mothers` | error | Two people claim the same parental role |
| `ancestry_cycle` | error | Loop in parent links |
| `missing_reference` | error | A referenced Person ID does not exist |
| `duplicate_conflict` | warning | Two submissions disagree on a field |
| `implausible_age` | warning | Calculated age exceeds 115 |
| `consent_missing` | warning | Living person without consent (hidden publicly) |
| `consent_not_asked` | info | The consent question was never answered |
| `awaiting_verification` | info | Submission still has `Status: Pending` |
| `ambiguous_name` | warning | A name matched more than one person, so no link was made |
| `unconnected_person` | info | No relationships recorded |

Blocking errors do not stop the site: the affected row is skipped or the bad
link is dropped, and the problem appears in the admin issue list with the sheet
row number.
