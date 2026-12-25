# Interactive Family Tree

A private family archive with its own editing page. Relatives open **Update
info**, find their record, correct it, and the change is live on the site
immediately — tree, directory, profiles and history all read from the same
store, so nothing has to be re-imported or rebuilt.

Records live either in a **JSON file on the server** (the default — no Google
account needed) or in a **Google Sheet** filled by a Google Form. The website,
the privacy rules and the tree are identical either way.

```
                    ┌─────────────────┐
  Update info page ─▶│   the archive   │◀─ Google Form (optional)
  (family code)     │ local file or   │
                    │ Google Sheet    │
                    └────────┬────────┘
                             │ normalise → IDs → graph → privacy
                             ▼
                  tree · directory · profiles · history
```

## Quick start

```bash
npm install
cp .env.example .env         # then set, at minimum:
#   ADMIN_PASSWORD=...        (12+ characters)
#   FAMILY_ACCESS_CODE=...    (what relatives type to edit)
#   SESSION_SECRET=...        (node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
npm start
```

Open <http://localhost:3000>. The archive is **empty on first run** — that is
intentional. A brand-new site opens on the gallery, which walks you through
adding the first family member and the first photographs.

There is no demo data anywhere in this build: every record on the site is one
that a member of the family entered.

### First five minutes

1. Open **Update info** → *Add someone new*.
2. Enter the family access code.
3. Add the oldest person you know (name and a birth year is enough).
4. Add their spouse, then their children, choosing the father/mother from the
   dropdowns. The tree builds itself from those links.
5. Share the site URL and the access code with your relatives. They can correct
   their own records from then on.

## The Update info page

`/update` is the heart of the site.

| | |
| --- | --- |
| **Who can use it** | Anyone with the family access code (and administrators). Visitors see a prompt explaining how to get the code. |
| **Update an existing record** | Search the directory, pick the person, edit any field, save. Only the fields you actually change are written. |
| **Add someone new** | Two steps. Step 1 asks who the person's parents and spouse are — each with a picker **and** an “add them by name” link; step 2 is the details. New records default to *family only* so nothing becomes public by accident. |
| **What it changes** | A relative's edit is **held for your approval** (the default): it lands in **Admin → Approvals**, and the site keeps showing the record as it is until you accept it. Set `CONTRIBUTIONS_AUTO_VERIFY=true` to publish immediately instead. |
| **What it cannot change** | Person IDs and verification status; those stay with administrators. |
| **Guardrails** | Family code required, CSRF-checked, rate limited per IP, every field validated server-side (dates, emails, phone numbers, photo URLs, existing person IDs only), and a field with no matching column is reported loudly instead of silently dropped. |

### A parent who is not in the list yet

Mothers are usually the missing half of a written Vansavali. Under each parent
picker, **Not listed? Add the mother** (or *Add the father*) asks for a name and
who may see the record, creates the person, and selects them for the child in one
step. If the other parent is already chosen the two are recorded as a couple, so
the tree draws them side by side with a single line down to the children.

### A husband or wife who is not in the list yet

The same pattern works for marriages. **Step 1** now shows a **Spouse** picker
next to the father and mother, and under it **Not listed? Add the husband or
wife**. Type their name, say whether the record is family-only or public, and
press **Add and link**: the person is created and chosen as the spouse in one
step, so nobody has to save the record, go back, and add the marriage afterwards.

The link is written on **both** records, so the archive reads correctly if you
open the file, and the tree draws the couple side by side with one line down to
their children. (Step 2 still lists spouses as chips, for a second marriage or
to remove one.)

Being married to a known family member also counts as an answer to step 1: a
wife or husband marrying in usually has no parents in this archive, and they can
still be recorded and placed in the tree.

Family members can also reach it from any profile page via **Update details**.

### Approval before publishing (the default)

Nobody else needs the administrator password. A relative unlocks editing with the
family code, makes the correction, and the change waits for you.

**What the relative sees**

1. They open **Update info** and correct their record (or add a person), as usual.
2. A box asks **“Your name (optional)”** — so you know who to ask.
3. The button says **Send for approval**. After they press it, a page says *“Thank
   you — this is with the family administrator”* and lists what they proposed.
   It says plainly that **nothing has changed on the site yet**.

**What you see**

1. **Admin → Approvals** — the tab carries a count, so a waiting change is never
   missed.
2. Each request shows the person, who sent it, when, and a **before → after** for
   every field that actually differs — a typo fix is one line, not a wall of
   unchanged values.
3. **Approve** writes it, and it appears on the gallery, the tree, the directory
   and the profile immediately. **Discard** deletes the proposal and leaves the
   record exactly as it is.

**While it waits, nothing disappears.** The record keeps its current values and
stays public if it was public; the proposal lives in `data/pending.json`, not in
the archive, so a waiting change can never damage a family record. A relative who
edits a public person's biography no longer takes that person off the site by
pressing Save.

**The site's own words are editable too.** **Admin → Pages** holds every
heading, the sentence under each title, the site name, and the scrolling notice
in English and Hindi. Save and it is live for every visitor — no redeploy — kept
in the `site_content` table in Supabase so a deploy cannot reset it. Empty a box
to go back to the built-in wording; a paused database shows that wording instead
of a blank page. See `docs/SUPABASE.md`.

Two smaller rules follow from this:

* A submission that changes nothing is refused with *“Nothing was different from
  the record already on the site”* instead of queueing an empty request.
* Your own edits, made while signed in as administrator, publish immediately —
  you are the approver, so queueing them for yourself would be theatre.

Want changes live instantly instead? `CONTRIBUTIONS_AUTO_VERIFY=true`.

Prefer no access code? `CONTRIBUTIONS_REQUIRE_FAMILY_CODE=false` opens editing to
anyone who finds the site — only do that on a private network.

Turn the whole thing off with `CONTRIBUTIONS_ENABLED=false`.

## Where the data lives

### A temporary disk will erase the archive — read this first

A record is only safe in one of two places: a **persistent disk** attached to the
service, or a **Google Sheet**. On a host whose free plan rebuilds the
application folder on every deploy, records kept in a file inside that folder are
**gone on the next deploy** — the site comes back looking healthy and empty.

The site now says so itself. **Admin → Setup** opens with *Where the records are
stored*, ending each row in *survives a redeploy* or *erased on redeploy*, and a
red banner repeats at the top of every admin screen while anything is at risk;
the same verdict is in the startup log. Full click-by-click, for Render:
**[docs/KEEPING-DATA.md](docs/KEEPING-DATA.md)**.

### Three places the records can live

| Store | Permanent? | Photographs? | Setup |
| --- | --- | --- | --- |
| JSON file on the server (`SHEETS_MODE=local`) | only with a persistent disk | yes, same disk | none |
| **Supabase** (`SHEETS_MODE=supabase`) | **yes — a database you own** | not yet | [docs/SUPABASE.md](docs/SUPABASE.md) |
| Google Sheet (`apps-script` / `service-account`) | yes | no | [docs/GOOGLE-SETUP.md](docs/GOOGLE-SETUP.md) |

Supabase is the one to pick on a free hosting plan: the records stop depending on
the server entirely, and the tables can be browsed from a phone.

### GitHub is not the database

The code lives in GitHub; the records do not. Two reasons, both important:

* The archive holds living people's contact details. A repository is easy to
  make public by accident, and Git keeps every version forever — including after
  someone asks to be removed.
* GitHub Pages only serves static files. This app needs a Node server to accept
  the form and write records, so hosting on Pages cannot save anything you type.

Instead the archive is stored on the server, and you can **optionally commit a
copy to a private repository** — press *Back up to GitHub* in **Admin → Setup**,
or set `GITHUB_AUTO_BACKUP=true` to commit automatically. Full instructions,
including the token permissions: **[docs/BACKUP.md](docs/BACKUP.md)**.

### Local file (default)

`data/family.json` — a plain JSON file holding the same two tables a
spreadsheet would (`People` and `Relationships`).

* Created automatically, empty, on first request.
* Written atomically (temp file + rename) and serialised, so a crash or two
  simultaneous edits cannot corrupt it.
* **Back it up.** It is your archive. `cp data/family.json backup-$(date +%F).json`
  is a perfectly good strategy; put the file on a volume that survives redeploys.
* If the file cannot be parsed, the server refuses to start writing to it rather
  than overwriting your family's history.

### Keeping a copy (`npm run backup` / `npm run restore`)

A file on one server dies with that server: a rebuilt machine, a replaced
container or a wiped folder takes the family's records with it, and Git cannot
bring them back because `data/` is deliberately not in it. So the site ships a
one-line answer:

```
npm run backup                  # -> backups/family-2026-12-24-1803.json
npm run backup -- --to ~/Drive  # -> somewhere that survives this machine
```

`backup` copies the archive file exactly as the server writes it — same rows,
same IDs — and names it with the date. Photos and video uploaded through
**Admin → Media** live beside it in `data/media/`, so the same command copies
them into `backups/media-<date>/`, and any change still waiting for approval is
copied as `backups/pending-<date>.json`. Put that copy somewhere outside the server:
your own Google Drive, a private repository, a USB stick.

To come back:

```
npm run restore -- <file>       # replace the archive with that copy
npm run restore -- check <file> # just say what the copy holds
```

`restore` reads the copy first and refuses anything that is not an archive, or
that holds nobody — a restore can never empty the archive by accident. Whatever
was on the server is renamed to `family.json.replaced-<date>`, not deleted, so a
mistake is one rename away from being undone. Restart the site afterwards.

Both commands are also plain scripts if you dislike npm:
`node scripts/archive.mjs backup` and `node scripts/archive.mjs restore <file>`.

**No terminal? Use the website.** **Admin → Setup → Import an archive** takes the
same JSON file, says how many people it holds, and loads it after a confirmation.
That is the way a new host is filled: Render, Fly, a fresh container — anywhere
`npm run restore` cannot be typed. The file that was there is kept beside the new
one (`family.json.before-import-<date>`), and an archive with nobody in it is
refused, so an import can never empty the family's records.

### Google Sheet (optional)

Set `SHEETS_MODE=service-account` (or `apps-script`) and the same site reads and
writes a real spreadsheet — see **[docs/GOOGLE-SETUP.md](docs/GOOGLE-SETUP.md)**.
This is also the migration path if your family already has Form responses: point
the site at the sheet, run *Assign missing IDs* in `/admin`, done.

The website's update page writes to whichever store is configured. Nothing else
changes.

## Naming your archive

Two environment variables set everything you see:

```bash
SITE_NAME=The Pasarma Upadhyay Family
FAMILY_NAME=Pasarma, Gopalganj, Bihar
```

`SITE_NAME` is the title, the header brand and the browser tab; `FAMILY_NAME`
sits under it in the header. Restart after changing them.

There is **no Google Form to maintain**: the site *is* the form. Everything a
relative would submit through a Form is entered on **Update info** instead, and
lands in the archive immediately.

## The family album (the front page)

Opening the site lands on the **Gallery**: the family's photographs and video,
the house, the village, the weddings, the faces behind the names in the tree.

The gallery is the page, not a strip inside another one. With pictures it shows
them; with none it says *“No photographs yet”* and points at the admin page.
Nothing about it can be invisible.

**To add photographs (no terminal needed):**

1. Open `/admin` and sign in with the administrator password.
2. Click the **Media** tab.
3. Drag a folder of photographs onto the drop area — or click it and pick many
   files at once. JPG, PNG, WebP, GIF; MP4 and WebM for video.
4. Each queued picture has its own **Caption** and **Year** box. Both are
   optional; type them as you go.
5. Press **Upload all**. It counts as it goes — *“Uploading 7 of 42”* — and any
   file it refuses is named, with the reason, beside that file.
6. Open `/` (the Gallery). The pictures are there, with their captions.

**Remove** beside an entry in **Admin → Media** deletes it, file and all. Video
plays on the page with its own controls; photographs sit in a grid and do not
open anything when clicked — nothing to learn, nothing to break on a phone.

| | |
| --- | --- |
| **Who sees it** | Everyone who visits the site. Captions and years are public too — do not write anything private in a caption. |
| **Big photographs are shrunk first** | Each picture is redrawn at 1600 px on its long edge and saved as a JPEG before it leaves the browser, so a 10 MB phone photo becomes a few hundred KB. The original on your phone is untouched. Animated GIFs and video are sent as they are. |
| **Where it is stored** | `data/media/` on the server: the files, plus `manifest.json`, which is the list of what they are. Never inside the archive, so a lost gallery never costs a family record. |
| **Limits** | 8 MB per file and 300 items by default (`MEDIA_MAX_KB`, `MEDIA_MAX_ITEMS`). 300 photographs at the shrunken size is a few hundred megabytes. Anything that is not a photo or a video is refused; so is a file whose browser-declared type does not match one of those formats. |
| **Files are checked before they are served** | `/media/<file>` only returns a file the manifest lists, so a request cannot reach any other file on the server. |
| **Free hosting wipes it** | On Render's free plan the disk is thrown away on every redeploy and restart — the album empties, exactly as the archive would. With a real album that is worth the paid disk (the `disk:` block is already in `render.yaml`), and `npm run backup` copies the photographs along with the records. |

`MEDIA_ENABLED=false` hides the whole feature.

Where the statistics went: the numbers that used to be the front page are gone
from the menu. The tree (`/tree`), the directory (`/members`) and the stories
(`/history`) are unchanged, and `/api/overview` still answers for anything that
asks.

## Getting it online

GitHub Pages cannot host this site — it serves static files, and the Update-info
page needs a Node server that can write a record. Pages publishes this README
instead, which is why the site and the manual are different things.

Where to run the real thing:

| Goal | How | Lasting? |
| --- | --- | --- |
| Open the site from GitHub, now | **Code → Codespaces → Create codespace on main**, set three values in `.env`, `npm start`, open port 3000 | The codespace's own disk |
| Send relatives a permanent link | Deploy the included `render.yaml` to [Render](https://render.com) — free tier, Node — then **Admin → Setup → Import an archive** | Only with a Google Sheet or a paid disk |
| Read the manual | GitHub Pages, already on | Not needed |

The Free-plan warning is not red tape: a deploy or an idle wake-up starts with an
empty `data/family.json`. Point `SHEETS_MODE=service-account` at a Google Sheet
(**[docs/GOOGLE-SETUP.md](docs/GOOGLE-SETUP.md)**) so the records outlive the
server, or add the disk block in `render.yaml` on a paid plan.

Full walkthrough, with the exact clicks and the env values each host asks for:
**[docs/HOSTING.md](docs/HOSTING.md)**.

## What you get

| Area | Details |
| --- | --- |
| **Update info** | Family-code-gated editing and adding, with relationship pickers, privacy controls, consent and validation. A parent who is not in the archive yet can be **created from the picker** while adding their child |
| **Interactive tree** | Generation rows, couple units, elbow connectors, zoom/pan, search with jump-to, collapse descendants, hide generations — and **Arrange boxes**, so an administrator can set the left-to-right order to match the written chart |
| **Profiles** | Photograph, dates, places, education, profession, biography, historical notes, plus clickable parents, grandparents, spouses, children, siblings, uncles/aunts, cousins, nephews and a line of descent. Names are shown with **Sri** / **Smt.** |
| **Directory** | Search across names, villages, professions and branches; filter by branch and generation; sort and paginate |
| **History** | Long-form stories drawn from biographies and historical notes |
| **Admin** | Verify/edit/merge, write-back, duplicate suggestions, validation issue list, storage status, live sync |
| **Privacy** | `public` / `family` / `private` per record, a consent gate for living people, and unverified records held back |
| **Standing notice** | A thin band above the header on every page, scrolling slowly in **English and Hindi**, saying the site exists only to preserve family information and asking for correct details so the coming generations know everyone. It pauses when touched or hovered, becomes a still paragraph when the device asks for reduced motion, and is left off printed pages |

## The family tree

![The tree as the site draws it: one founder centred at the top, five
generations of the Pasarma Upadhyay family below](docs/images/family-tree.png)

The chart the family keeps on paper is drawn here from the parent links in the
records, not from a stored picture:

* **Rows are generations.** A person's row comes from their parents — never from
  their position in the sheet, and never from anything an administrator drags.
* **The founder sits centred over his descendants**, and each generation is
  packed in the order the archive lists its people (the order the Vansavali is
  written) rather than the alphabet. Birth years win when they are recorded.
* **Arrange boxes** (administrators, top of the tree page): drag a box sideways
  or select it and press **← Left** / **Right →** to change the left-to-right
  order inside a generation. It saves as you go and every visitor sees it;
  **Reset arrangement** puts the automatic order back.
* Arranging writes a number into the **Tree Order** column of that person's
  record. It is presentation only: a drag can never change who someone's parents
  are, so the family itself cannot be rearranged by accident.
* Nice extras: zoom and pan, search with jump-to, collapse a branch, hide a
  generation, and a dashed card for an ancestor whose name was never recorded.
* Records marked **family only** are not drawn for visitors, so the tree says so:
  a line above it reads *“4 relatives are family-only”* with a button to enter
  the family access code. Without that, a relative you added would look like it
  had never been saved.

## How names are shown

Records store names plainly — `Moti Upadhyay` — so they stay easy to search,
edit and match against the sheet. The honorific is added at the moment the name
is displayed: **Sri** for a man, **Smt.** for a woman, and nothing at all if the
name already begins with Shri / Sri / Smt. / Dr. / Late. The tree, the
directory, profiles, the history page and the family update screen all follow
the same rule.

## Privacy model

Two independent gates, enforced on the server
([`src/server/data/privacy.js`](src/server/data/privacy.js)) before anything is
serialised:

1. **Record visibility** — `public` (everyone), `family` (needs the access code),
   `private` (administrators only).
2. **Consent** — a living person without recorded consent is never published to
   anonymous visitors, whatever the visibility column says.

Unverified records are not published publicly, and contact details go only to
family and admin sessions. Visitors get year-only birth dates for living people.
Details: **[docs/PRIVACY.md](docs/PRIVACY.md)**.

## Authentication

* Relatives reach **Update info** and are asked for the **parents first**, then the
  details — that is what keeps every record attached to the right branch.
* **Family members** unlock editing with `FAMILY_ACCESS_CODE`.
* **Administrators** sign in with `ADMIN_PASSWORD` (or a scrypt
  `ADMIN_PASSWORD_HASH` from `npm run hash-password -- "passphrase"`).
* Sessions are HMAC-signed `HttpOnly` cookies with an expiry.
* **Embedded contexts work.** Over HTTPS the cookie is issued `SameSite=None;
  Secure` (`COOKIE_SAME_SITE=auto`), because a `Strict` cookie is silently
  dropped when the site is shown inside another site — that made sign-in look
  successful while every request stayed anonymous. Over plain HTTP it stays
  `Lax`.
* **Cookie-less fallback.** Browsers that block third-party cookies outright
  still work: the sign-in response also returns a session token, the SPA keeps
  it in memory (and `sessionStorage`) and sends it as `x-session-token`. If even
  that is blocked, the sign-in dialogs offer **Open in a new tab**.
* Every write requires an `X-CSRF-Token` header matching the signed session, so
  a cross-site request cannot mutate the archive.
* Sign-in attempts are limited to 8 per 15 minutes per IP; contributions to 30
  per hour per IP.

## API

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/healthz` | public | Liveness and storage mode |
| `GET` | `/api/overview` | public | Site name, statistics, generations, branches |
| `GET` | `/api/tree` | public | Nodes + typed edges for the viewer's tier |
| `GET` | `/api/members?q=&branch=&generation=&sort=&page=` | public | Directory |
| `GET` | `/api/person/:personId` | public | Profile, relatives, ancestry |
| `GET` | `/api/history` | public | Stories |
| `GET` | `/api/revision` | public | "Has anything changed?" probe |
| `GET` | `/api/media` | public | The gallery: photo and video entries, oldest first |
| `GET` | `/media/<file>` | public | One photo or video, only if the manifest lists it |
| `GET` | `/api/auth/session` | public | Tier, CSRF token, capabilities |
| `POST` | `/api/auth/family` · `/api/auth/admin` · `/api/auth/logout` | public / any | Sessions |
| `GET` | `/api/contribute/capabilities` | public | Whether this viewer may edit |
| `POST` | `/api/contribute` | family | Create or update a record |
| `GET` | `/api/admin/overview` | admin | All records, issues, duplicates |
| `GET` | `/api/admin/export` | admin | Download the archive as JSON |
| `GET` · `POST` | `/api/admin/backup/status` · `/api/admin/backup/github` | admin | GitHub backup |
| `POST` | `/api/admin/sync` | admin | Force a re-read |
| `PATCH` | `/api/admin/person/:id` | admin | Update fields |
| `POST` | `/api/admin/person/:id/verify` | admin | verified / pending / rejected |
| `POST` | `/api/admin/merge` | admin | Merge a duplicate |
| `POST` | `/api/admin/assign-ids` | admin | Write derived IDs back |
| `POST` · `DELETE` | `/api/admin/media` · `/api/admin/media/:id` | admin | Add or remove a photo/video (JSON, base64 body) |
| `GET` | `/api/admin/pending` | admin | Changes waiting for approval |
| `POST` | `/api/admin/pending/:id/approve` · `/discard` | admin | Publish or throw away a held change |

Errors are always JSON: `{ "error": { "code": "...", "message": "...", "details": ... } }`.

## Development

```bash
npm run dev     # restart on change
npm test        # 115 tests: units, HTTP integration, storage, and jsdom rendering
npm run check   # syntax check the server entry point
```

Tests never touch your data file: each suite uses a temporary store.
`tests/client.test.js` boots the real ES modules inside jsdom against the real
API and drives the update page end to end (unlock → pick a person → change a
field → save → verify the stored value).

```
src/server/
  config.js            env loading + validation (fails fast, explains why)
  app.js  server.js    Express app factory and bootstrap
  middleware.js        security headers, sessions, CSRF, error translation
  auth/                scrypt passwords, signed cookies
  data/
    adapters/          local file · service-account · apps-script
    schema.js          canonical columns used for the local store
    normalize.js       header aliases, dates, booleans, URLs
    graph.js           relationships, generations, named relatives
    dedupe.js          duplicate merging and suggestions
    validate.js        integrity checks surfaced to admins
    privacy.js         visibility + consent gates, field projection
    repository.js      snapshot cache, queries, contributions, admin writes
  routes/              public · auth · contribute · admin
web/
  js/pages/            home · tree · members · person · history · update · admin
  js/tree/             layout engine + interactive canvas
tests/                 unit, integration, storage and client rendering tests
docs/                  architecture, data model, Google setup, privacy, update guide
```

## Loading the printed Vansavali

The family chart is stored as data in `src/server/data/vansavali.js` (the tree,
and how each link was read from the picture, is documented at the top of that
file). Two commands put it into an archive and keep it correct:

```bash
node scripts/add-columns.mjs        # add any column an older archive is missing
node scripts/import-vansavali.mjs   # add anyone from the chart who is not there yet
```

Both are safe to re-run: `add-columns` only adds what is absent, and the import
skips people who are already in the archive. Add `--dry-run` to either to see
what it would do, and `--refresh-existing` to the import to re-apply the chart's
parent links and flags to people already stored — only fields that differ are
written, so later edits survive.

## Deployment

Any host that runs Node 20+ (a small VM, Fly.io, Railway, Render, a VPS behind
nginx…).

```bash
NODE_ENV=production
SHEETS_MODE=local                 # or service-account
LOCAL_DATA_FILE=/var/lib/family-tree/family.json   # persistent volume
GITHUB_BACKUP_REPO=owner/private-archive           # optional backup
GITHUB_BACKUP_TOKEN=github_pat_...                 # Contents: read and write
SESSION_SECRET=<48 random bytes>
ADMIN_PASSWORD_HASH=scrypt$...
FAMILY_ACCESS_CODE=...
SECURE_COOKIES=true               # serve over HTTPS
```

`npm start` refuses to boot in production without `SESSION_SECRET`, an admin
password, and `SECURE_COOKIES=true`.

If you use local storage, mount `LOCAL_DATA_FILE` on a persistent volume and
back it up — a container redeploy otherwise starts from an empty archive. The
GitHub backup is the safety net for exactly that case.

The running build id is shown in the footer and in `<meta name="app-build">`. The
whole script graph is served under `/jsb/<build>/`, so a browser can never mix a
file from one build with a file from another — the failure that once left an
empty page. Tabs left open across a deploy get a "newer version is available"
banner instead of quietly running old code.

## Limits worth knowing

* **The archive is only as private as the access code.** Anyone with the family
  code can edit any record they can see. That is the intended trade-off
  (relatives correcting each other's details); administrators can review and
  revert anything, and `CONTRIBUTIONS_AUTO_VERIFY=false` restores review.
* **One snapshot per process.** The cache is in-memory with a TTL; several
  instances each keep their own copy. Fine at family scale.
* **Name matching is deliberately conservative.** Two people with the same name
  are never merged automatically; the admin dashboard suggests them instead.
* **Photos are URLs.** The update page accepts an `https://` link. Uploading
  files is not built in; host the image somewhere public (or a shared Drive
  folder) and paste the link.
* **No history UI for edits.** The record's previous values are gone once saved
  (in Google Sheets mode the sheet's version history has them). Take periodic
  backups.

## Licence

MIT — see [LICENSE](LICENSE).
