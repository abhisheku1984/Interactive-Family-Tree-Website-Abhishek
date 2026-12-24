# Interactive Family Tree

A private, generation-based family archive. Relatives submit their details through
a **Google Form**; responses land in the family **Google Sheet**; this site reads
that sheet through the Google Sheets API (or a secure Apps Script bridge) and
turns it into an interactive family tree, a searchable directory and a set of
individual profiles.

Nothing is hardcoded: the tree, directory, profiles and history pages are all
rendered from the spreadsheet, and every privacy rule is enforced **server-side**
before the browser ever sees the data.

```
Google Form  →  Google Sheet  →  Node API  →  Browser
                                  │
                                  ├─ normalise → validate → dedupe → graph
                                  ├─ generations, siblings, cousins, in-laws
                                  └─ privacy filtering per viewer tier
```

## What you get

| Area | Details |
| --- | --- |
| **Interactive tree** | Generation rows, couple units, elbow connectors, zoom/pan (mouse, trackpad, touch), search with jump-to-person, collapse a person's descendants, hide whole generations, "fit" and "expand all" |
| **Profiles** | Photograph, dates, birthplace, education, profession, family background, ancestral village, biography, historical notes, plus clickable father/mother/grandparents/spouse(s)/children/siblings/uncles/aunts/cousins/nephews/grandchildren and a line-of-descent chain |
| **Directory** | Search across names, villages, professions and branches; filter by branch and generation; sort and paginate |
| **History** | Long-form stories pulled from the biography and historical-note columns |
| **Admin dashboard** | Verify / unverify, edit fields (written back to the sheet), merge duplicates with reference rewriting, validation issue list, duplicate suggestions, live sync |
| **Privacy** | Three visibility levels (`public`, `family`, `private`) **plus** a consent gate for living people and an automatic hold on unverified submissions |
| **Integrity** | Stable Person IDs, duplicate-merge with conflict reporting, cycle detection, dangling-reference detection, parent-age and gender-role checks |

## Quick start (no Google account needed)

The bundled **emulator** serves a 39-submission, six-generation fixture shaped exactly
like a real Form export, so you can run everything before touching Google.

```bash
npm install
cp .env.example .env          # then edit the next three lines
#   ADMIN_PASSWORD=...        (12+ characters)
#   FAMILY_ACCESS_CODE=...    (for family-only records)
#   SESSION_SECRET=...        (node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
npm start
```

Open <http://localhost:3000>. The banner across the top reminds you that the
development emulator — not your sheet — is the data source.

The 39 submissions resolve to 38 people and deliberately contain the awkward cases: an ancestor whose name was
never recorded, a second marriage, a living person without consent, a private
record, a duplicate submission with conflicting details, two different people
with the same name, an unconnected submission and a separate family branch.

## Connecting the real Google Sheet

Full walkthrough: **[docs/GOOGLE-SETUP.md](docs/GOOGLE-SETUP.md)**. The short version:

1. Create a Google Form whose questions match the column list below.
2. Link its responses to a Google Sheet (Forms does this automatically).
3. In Google Cloud, create a service account, enable the **Google Sheets API**, and download a JSON key.
4. Share the spreadsheet with the service account's `client_email` as **Viewer**
   (use **Editor** only if you want the admin dashboard to write back).
5. Set the environment:

```bash
SHEETS_MODE=service-account
SPREADSHEET_ID=1AbC...your-spreadsheet-id
GOOGLE_APPLICATION_CREDENTIALS=./credentials/service-account.json
SHEETS_WRITE_BACK=true      # optional: enable admin edits
```

Prefer not to use a service account? Deploy
[`docs/apps-script/Code.gs`](docs/apps-script/Code.gs) as a Web App and set
`SHEETS_MODE=apps-script` instead. Either way, **no Google credential ever
reaches the browser**.

### Sheet columns

Column headers are matched by name (case, spacing and punctuation are ignored),
so the Form's question titles can be worded naturally. Every column is optional
except a name.

| Column | Aliases accepted | Notes |
| --- | --- | --- |
| `Full Name` | `Name`, `Name of Person` | **Required** |
| `Person ID` | `Member ID`, `Unique ID` | Generated and written back if absent |
| `Gender` | `Sex` | `male` / `female` / `other` / `unknown` |
| `Date of Birth`, `Date of Death` | `DOB`, `DOD`, `Died` | ISO, `5 Jan 1952`, `05/01/1952`, serial numbers, or a year alone |
| `Photograph` | `Photo`, `Photo URL`, `Picture` | Any `https://` image URL or Drive file id |
| `Birthplace`, `Ancestral Village` | `Native Village`, `Hometown` | |
| `Education`, `Profession` | `Occupation`, `Qualification` | |
| `Family Background`, `Biography`, `Historical Information` | `Bio`, `About`, `History`, `Notes` | Long text is fine |
| `Father's Name` / `Mother's Name` | `Father`, `Mother` | Resolved to an ID only when unambiguous |
| `Father's Person ID` / `Mother's Person ID` | `Father ID` | Always preferred over names |
| `Spouse Name` / `Spouse's Person ID` | `Husband`, `Wife`, `Partner` | Comma-separate several |
| `Branch` | `Family Branch`, `Lineage` | Groups the directory and tree |
| `Privacy Setting` | `Visibility`, `Who can see` | `public` / `family` / `private` |
| `Consent to Publish` | `Consent` | Yes/No — required to publish a living person |
| `Email`, `Mobile Number` | `Phone`, `Contact` | Never shown to visitors |
| `Status` | `Verified`, `Review status` | `pending` / `verified` / `rejected` |
| `Timestamp` | `Submitted at` | Written by Google Forms |

An optional **`Relationships`** sheet adds explicit edges — useful for
step-parents, adoptions and marriage dates:

| Type | From Person ID | To Person ID | Role | Status | Start Date | End Date | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `parent-child` | `FAM-000001` | `FAM-000003` | `father` | | | | |
| `spouse` | `FAM-000005` | `FAM-000007` | | `married` | `1979-04-22` | | Second marriage |

Details and rationale: **[docs/DATA-MODEL.md](docs/DATA-MODEL.md)**.

## Privacy model

Two independent gates, both applied on the server
([`src/server/data/privacy.js`](src/server/data/privacy.js)):

1. **Record visibility** — `public` (everyone), `family` (needs the family access
   code), `private` (administrators only).
2. **Consent** — a *living* person without recorded consent is never published
   to anonymous visitors, whatever the privacy column says. Family members still
   see them, because they are the intended audience of the archive.

Unverified (`pending`) submissions are never published publicly, and rejected
records disappear from every non-admin view. Contact details are sent only to
family and admin sessions. Visitors receive **year-only** birth dates for living
people.

More detail, including what each tier receives: **[docs/PRIVACY.md](docs/PRIVACY.md)**.

## Authentication

* **Administrators** sign in with `ADMIN_PASSWORD` (or a scrypt `ADMIN_PASSWORD_HASH`,
  generated with `npm run hash-password -- "passphrase"`).
* **Family members** unlock family-only records with `FAMILY_ACCESS_CODE`.
* Sessions are HMAC-signed, `HttpOnly`, `SameSite=Strict` cookies with an expiry;
  nothing sensitive is stored client-side.
* Every admin mutation requires an `X-CSRF-Token` header matching the signed session.
* Sign-in attempts are rate limited per IP (8 attempts / 15 minutes).

## API

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/healthz` | public | Liveness |
| `GET` | `/api/overview` | public | Home-page statistics, generations, branches |
| `GET` | `/api/tree` | public | Nodes + typed edges for the current tier |
| `GET` | `/api/members?q=&branch=&generation=&sort=&page=` | public | Directory |
| `GET` | `/api/person/:personId` | public | Profile + relatives + ancestry |
| `GET` | `/api/history` | public | Stories |
| `GET` | `/api/revision` | public | Lightweight "has the sheet changed?" probe |
| `GET` | `/api/auth/session` | public | Current tier + CSRF token |
| `POST` | `/api/auth/family` | public | Unlock family tier |
| `POST` | `/api/auth/admin` | public | Admin sign-in |
| `POST` | `/api/auth/logout` | any | Clear the session |
| `GET` | `/api/admin/overview` | admin | All records, issues, duplicate candidates |
| `POST` | `/api/admin/sync` | admin | Force a re-read of the sheet |
| `PATCH` | `/api/admin/person/:id` | admin | Update fields (write-back) |
| `POST` | `/api/admin/person/:id/verify` | admin | Set `verified` / `pending` / `rejected` |
| `POST` | `/api/admin/merge` | admin | Merge a duplicate into a survivor |
| `POST` | `/api/admin/assign-ids` | admin | Write derived Person IDs back to the sheet |

Errors are always JSON: `{ "error": { "code": "...", "message": "...", "details": ... } }`.

## Development

```bash
npm run dev     # restart on change
npm test        # 90 tests: units, HTTP integration, and jsdom client rendering
npm run check   # syntax check the server entry point
```

Tests run against a temporary emulator store, so `data/emulator.json` is never
modified. `tests/client.test.js` boots the real ES modules inside jsdom against
the real API and renders every page, which catches runtime errors a syntax check
misses.

```
src/server/
  config.js            env loading + validation (fails fast, explains why)
  app.js  server.js    Express app factory and bootstrap
  middleware.js        security headers, sessions, error translation
  auth/                scrypt passwords, signed cookies
  data/
    adapters/          service-account · apps-script · emulator
    normalize.js       header aliases, dates, booleans, URLs
    graph.js           relationships, generations, named relatives
    dedupe.js          duplicate merging and suggestions
    validate.js        integrity checks surfaced to admins
    privacy.js         visibility + consent gates, field projection
    repository.js      snapshot cache, queries, write-back mutations
  routes/              public · auth · admin
web/
  css/styles.css       design system
  js/pages/            home · tree · members · person · history · add · admin
  js/tree/             layout engine + interactive canvas
tests/                 unit, integration and client rendering tests
docs/                  architecture, data model, Google setup, privacy
```

## Deployment

Any host that can run Node 20+ works (a small VM, Fly.io, Railway, Render, a
VPS behind nginx…).

```bash
NODE_ENV=production
SHEETS_MODE=service-account
SPREADSHEET_ID=...
GOOGLE_APPLICATION_CREDENTIALS=/etc/family-tree/service-account.json
SESSION_SECRET=<48 random bytes>
ADMIN_PASSWORD_HASH=scrypt$...
FAMILY_ACCESS_CODE=...
SECURE_COOKIES=true          # serve over HTTPS
```

`npm start` refuses to boot in production when:

* `SHEETS_MODE=emulator` (sample data must not go live),
* `SESSION_SECRET` is missing,
* no admin password is configured,
* `SECURE_COOKIES` is off (cookies would cross plain HTTP).

Put it behind HTTPS (the platform or nginx), keep the service-account key
outside the repository, and make sure the Google Sheet is shared only with that
service account.

## Limits worth knowing

* **Read-only by default.** Admin editing requires `SHEETS_WRITE_BACK=true` and
  Editor access; without it the dashboard explains what is missing instead of
  failing silently.
* **One snapshot per process.** The cache is in-memory with a TTL; with several
  instances each keeps its own copy. That is fine at family scale.
* **Name matching is deliberately conservative.** Two people with the same name
  are never merged automatically; the admin dashboard suggests them instead.
* **Emulator data is not production data.** It exists so the app can be run and
  tested without a Google account, and it refuses to load in production.
* **Photos are URLs.** Uploaded Form photos arrive as Drive links; the app renders
  them directly and falls back to an initials monogram when an image fails.

## Licence

MIT — see [LICENSE](LICENSE).
