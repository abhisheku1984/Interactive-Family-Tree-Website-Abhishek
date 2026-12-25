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

## Changing the words on the site

Headings, the sentence under each title, the site name and the **scrolling
notice** (English and Hindi) are editable without touching code:

1. **Admin → Pages**.
2. Change anything. The boxes are grouped by the page they appear on.
3. Click **Save and publish**. Every visitor sees it on their next page view; no
   redeploy, and nothing to install.

Details worth knowing:

* The text is kept in a **`site_content`** table in Supabase, so a deploy cannot
  reset it. If `site_content` does not exist, run `docs/supabase-schema.sql`
  again — it creates the table and the grants.
* **Empty a box to restore the built-in wording.** That is the undo; there is no
  version history to hunt through.
* The scrolling notice stays visible on every page in both languages no matter
  what you type. You are editing its words, not whether it appears.
* If the site cannot reach Supabase, pages fall back to the built-in wording
  rather than going blank. A paused project never empties the site.
* Nothing typed there can become markup — it is inserted as plain text — so a
  stray `<` or `&` is harmless.
* `{family}` in a value is replaced with the site name, which is useful in the
  gallery title.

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

With `SUPABASE_MEDIA_BUCKET` set — the blueprint sets it to `family-media` —
photographs live in **Supabase Storage** and the gallery survives a deploy just
like the records do. The storage card then says **survives a redeploy** next to
*Photographs* as well.

How it works, in one sentence: the bytes go into a **private** bucket, the
caption and year go into a `media_items` table, and the site fetches the picture
with the service key and streams it back, so a photo still has a plain URL like
`/media/31f971ae5541.jpg` and nothing in the browser ever holds a Supabase key.

Without the bucket name, photographs stay on the server's disk (`MEDIA_DIR`) and
a deploy erases them — the storage card says so.

### If the bucket is missing

Open **Storage** in the Supabase dashboard. If `family-media` is not listed, run
the SQL in `docs/supabase-schema.sql` again; its last block creates the bucket.
Or click **New bucket**, name it exactly `family-media`, and leave **Public
bucket** switched **off**.

## When the site says it cannot load

First, look at **Admin → Setup → Where the records are stored** and click
**Test the connection**. You get one line per thing it tried:

| The badge says | What it means | What to do |
| --- | --- | --- |
| `connected` | Everything answered | Nothing |
| `key refused` | The key was not accepted | Copy the secret key again (Project Settings → API Keys), paste into `SUPABASE_SERVICE_ROLE_KEY`, no spaces at either end |
| `permission denied` | The key works; the table refuses it | Run `docs/supabase-schema.sql` again |
| `missing table` | The tables are not there | Run the SQL |
| `paused` | The free plan paused the project | Supabase dashboard → Restore |
| `unreachable` | The server could not reach Supabase at all | Check `SUPABASE_URL` starts with `https://` |

The card also shows the project reference in the URL and the length of the key,
which is enough to spot a key copied from a different project.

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
| *Supabase rejected the key* | The key is not for this project, or it is a **publishable** (`sb_publishable_…`) or `anon` key. Use the **secret** key (`sb_secret_…`) or the legacy `service_role` one |
| *The key was accepted, but the database refused access* | Not a key problem. Run the SQL in `docs/supabase-schema.sql` again, then reload |
| *DELETE requires a WHERE clause* when importing | The import function was an old copy. Run the SQL again; the current version of `replace_archive` is safe-update compatible |
| *the page text cannot be saved yet because its table does not exist* | Run `docs/supabase-schema.sql` again — it creates `site_content` |
| *Supabase could not find what the album needed* | Run the SQL again; it creates `media_items` and the `family-media` bucket |
| Anything else, and you want the detail | **Admin → Setup → Where the records are stored → Test the connection**. It asks the database one question at a time and prints Supabase's own answer, plus the shape and length of the key it is using (never the key itself) |
| *Run the SQL in docs/supabase-schema.sql* | The tables do not exist yet (step 2) |
| *The Supabase project is paused* | Restore it in the Supabase dashboard, then reload |
| *Row N is no longer in the people table* | Someone deleted that row in Supabase while the page was open. Reload and edit again |
| The site shows people but the tree is empty | The rows have no `status` value: set `Status` to `Verified` (the site hides unverified records) |
