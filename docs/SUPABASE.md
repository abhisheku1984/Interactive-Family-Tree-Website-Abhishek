# Keeping the archive in Supabase

Supabase gives the family a **permanent home for the records** that does not
depend on the server: a Postgres database you own, plus a table editor you can
open from a phone. A deploy, a restart or a sleeping free instance cannot touch
it.

It replaces the JSON file that a hosting free plan erases on every deploy. It
also replaces the need for a paid persistent disk, **for the records**. The
photographs are the one part still on the server — see *Status of the
photographs* at the end.

---

## What you get

| | |
| --- | --- |
| **The records** | In a Postgres database, in two tables, `people` and `relationships` |
| **Browsing** | Supabase → **Table editor**: search, sort and edit rows like a spreadsheet |
| **Cost** | Free at a family's size (500 MB database, no card needed) |
| **Security** | Row level security on, no public policy: the public key reads nothing. The site signs in with the `service_role` key, which stays on the server |
| **Survives** | Every deploy, restart and redeploy of the website |

---

## One-time setup (about ten minutes, all clicks)

### 1. Create the project

1. Open <https://supabase.com> and sign in (GitHub or email).
2. **New project** → name it `pasarma-family-archive`.
3. **Database password**: let it generate one and **save it somewhere** (a
   password manager, or a note in Drive). The website does not need it; you will.
4. **Region**: the closest to India — *Singapore* or *Mumbai*.
5. **Create new project** and wait for *Project is ready* (about two minutes).

### 2. Create the tables

1. Left menu → **SQL Editor** → **New query**.
2. Open [`docs/supabase-schema.sql`](supabase-schema.sql) from this repository,
   copy **the whole file**, paste it into the editor.
3. Click **Run** (or press Ctrl/Cmd + Enter). It should say *Success. No rows
   returned*.
4. Left menu → **Table editor**: you should see `people` and `relationships`
   with all the columns the site uses. They are empty — that is expected.

> Running the SQL twice is safe. It never drops or rewrites a row.

### 3. Copy two values

Left menu → **Project Settings** → **API**:

| What | Where | Looks like |
| --- | --- | --- |
| **Project URL** | *Project URL* | `https://abcdefghijkl.supabase.co` |
| **Service role key** | *Project API keys* → `service_role` → **Reveal** | a very long string starting `eyJ…` |

**The `service_role` key is a master key.** It ignores every security rule, so
treat it like the administrator password — never in a chat message, a screenshot,
an email, or the repository. It goes into one place only: the hosting dashboard.

Do **not** use the `anon` key. It cannot read the archive (correctly), so the
site will appear empty with it.

### 4. Point the site at it

Wherever the site is hosted (Render, for example) → **Environment** → add:

| Key | Value |
| --- | --- |
| `SHEETS_MODE` | `supabase` |
| `SUPABASE_URL` | your Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | the `service_role` key |
| `SUPABASE_MEDIA_BUCKET` | optional today — set it only when the photographs move to Storage |

Save, then let it redeploy.

### 5. Check it took

1. Startup log: it should no longer say *temporary disk*. The record count line
   reads from Supabase.
2. **Admin → Setup → Where the records are stored** must now say
   **survives a redeploy** next to *Family records*.
3. **Admin → Setup → Import an archive**: upload your backup
   (`pasarma-family-archive-<date>.json` from the family Drive, or the file from
   the last *Download JSON backup*). It reports how many people are inside
   before you confirm.

That import is one transaction: if it fails, the archive it was replacing is
still there, untouched.

---

## Day to day

* **Everything works as before.** Relatives use the family code, edits wait in
  **Admin → Approvals** when approval is on, the tree and the gallery render the
  same way.
* **Browse the records yourself** in Supabase → **Table editor → people**. You can
  search, sort, and even fix a typo directly — the site re-reads it within a
  minute (`SHEETS_CACHE_TTL_SECONDS`, 60 by default).
* **Export any time.** Supabase → **Database → Backups** for their snapshots, or
  **Admin → Setup → Download JSON backup** for a file you can keep in Drive. Keep
  doing that occasionally: a database you own is still a database you can lose
  access to.

## The one catch: the free plan pauses

A free Supabase project pauses after about **a week with no activity**. While it
is paused:

* the site shows an error rather than an empty archive, and the message says the
  project is paused;
* **nothing is lost**;
* one click in the Supabase dashboard — **Restore project** — brings it back,
  usually within a minute or two.

If a paused archive would worry you, visit the site once a week (or keep a
backup), or use the paid plan. Do not switch back to a local file to avoid this:
that is how the records were lost in the first place.

## Status of the photographs

Photographs are still stored on the website's server
(`MEDIA_DIR`, default `data/media`), so **a deploy still erases the gallery**.
The storage card says exactly that — *records safe, photographs on a temporary
disk* — instead of pretending everything is fine.

Moving them to **Supabase Storage** is the next step; the code for it is not in
this version. Until it lands:

* upload photos through **Admin → Media**, and keep the originals on your phone
  or in Drive;
* or use a paid Render disk for `MEDIA_DIR`, which keeps them today.

## Moving away, if you ever want to

1. **Admin → Setup → Download JSON backup** — that file is the whole archive in
   the format every storage mode understands.
2. Set `SHEETS_MODE` back to `local` (with a persistent disk) or `apps-script`,
   redeploy, then **Import an archive** with the file from step 1.

Nothing here is a one-way door.

## Troubleshooting

| What you see | What it means |
| --- | --- |
| *Supabase is not configured* | `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` is missing from the environment |
| *Supabase rejected the key* | You copied the `anon` key, or a key from another project |
| *Run the SQL in docs/supabase-schema.sql* | The tables do not exist yet (step 2) |
| *The Supabase project is paused* | Restore it in the Supabase dashboard, then reload |
| *Row N is no longer in the people table* | Someone deleted that row in Supabase while the page was open. Reload and edit again |
| The site shows people but the tree is empty | The rows have no `status` value: set `Status` to `Verified` (the site hides unverified records) |
