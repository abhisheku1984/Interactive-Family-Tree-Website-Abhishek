# Where the family's information is stored — and how to stop it disappearing

Read this once. It explains the one setting that decides whether the archive
survives, and the two ways to get it right.

---

## Why a record can vanish

The site keeps its records in a **file on the server** (`data/family.json`, plus
photographs in `data/media`). That is fine on a computer you own.

On a hosting service it is not fine unless you have asked for a **persistent
disk**. The free plans rebuild the whole application folder every time the site
is deployed — and a deploy happens automatically on every change to the code, and
on every restart. The rebuilt folder has no `data` folder in it, so the site
comes back **empty**. It looks like a healthy site with no family in it.

That is what happened to this archive: a deploy that changed nothing but a banner
erased the records, because they were sitting in the part of the server that gets
rebuilt.

**A record is only safe when it is in one of two places:**

1. A **persistent disk** attached to the service (a paid feature), or
2. A **Google Sheet** (free — the records live in your Drive, not on the server).

Nothing else survives. Downloading a copy is a backup, not storage.

---

## Telling whether you are safe

Sign in as administrator → **Admin → Setup**. The first card is **Where the
records are stored**, and each row ends in one of two words:

| Word | Meaning |
| --- | --- |
| *survives a redeploy* | This record is somewhere the next deploy cannot touch. |
| *erased on redeploy* | Everything here is lost the next time the site is deployed or restarted. |

When anything says *erased on redeploy*, a red banner also appears at the top of
every admin screen, repeating until it is fixed. It is meant to be irritating —
it is the difference between a record kept and a record lost.

---

## Fix 1 — a persistent disk (keeps everything, including photographs)

This is the simplest choice if you are willing to pay for the service (Render's
paid plan starts at about $7 a month). It changes nothing about how the site
works; it just puts the files somewhere that is not rebuilt.

You do this in the **Render dashboard**, never in the code.

1. Open <https://dashboard.render.com> and sign in.
2. Click the family site service (its name is on the Blueprint, for example
   `pasarma-family-tree`).
3. If the service is on the free plan: **Settings → Instance Type → Starter**,
   then confirm. A disk cannot be attached to a free service.
4. In the left menu click **Disks** → **Add Disk**.
   * **Name:** `family-data`
   * **Mount Path:** `/var/data`
   * **Size:** 1 GB (plenty: text is tiny, and photographs are shrunk in the
     browser before they are uploaded)
   * Click **Save**. The service redeploys by itself; wait for it to say **Live**.
5. In the left menu click **Environment** and add these three variables
   (**Add Environment Variable** for each, then **Save Changes**):

   | Key | Value |
   | --- | --- |
   | `LOCAL_DATA_FILE` | `/var/data/family.json` |
   | `MEDIA_DIR` | `/var/data/media` |
   | `REVIEW_FILE` | `/var/data/pending.json` |

   If `LOCAL_DATA_FILE` already exists with the value `./data/family.json`,
   change that value instead of adding a second one.
6. Save. The service redeploys again. Wait for **Live**.
7. Sign in to the site as administrator → **Admin → Setup**. The card now says
   **survives a redeploy** on every row, and the red banner is gone.
8. **Only now**, load the records back (see *Getting the records back* below).

From this point a deploy cannot touch the archive. It also survives restarts,
and the site can sleep and wake without losing anything.

---

## Fix 2 — keep the records in a Google Sheet (free)

Choose this if you would rather not pay. The records live in a spreadsheet in
your own Drive, so the server can be rebuilt as often as it likes.

**The trade-off, stated plainly:** photographs are *still* files on the server,
so they are erased by a deploy even when the records are safe. The admin card
will say exactly that. If the photographs matter — and they are half the point of
a family album — Fix 1 is the better choice.

The step-by-step is in [GOOGLE-SETUP.md](GOOGLE-SETUP.md), section
**2b. Apps Script bridge** — it needs no Google Cloud project and no billing.
Short version:

1. Create a Google Sheet named `Pasarma Family Archive`.
2. In that sheet: **Extensions → Apps Script**. Delete what is there, paste the
   contents of [`docs/apps-script/Code.gs`](apps-script/Code.gs), click **Save**.
3. **Project Settings → Script Properties → Add script property** twice:
   `SHARED_SECRET` = a long random phrase you make up, and `SPREADSHEET_ID` = the
   id from the sheet's address bar (between `/d/` and `/edit`).
4. **Deploy → New deployment → Web app**. *Execute as:* **Me**. *Who has access:*
   **Anyone**. Click **Deploy** and copy the `/exec` address.
5. In Render → **Environment**, add:

   | Key | Value |
   | --- | --- |
   | `SHEETS_MODE` | `apps-script` |
   | `APPS_SCRIPT_URL` | the `/exec` address you copied |
   | `APPS_SCRIPT_SHARED_SECRET` | the same `SHARED_SECRET` phrase |

   **Save Changes** and wait for **Live**.
6. Visit **Admin → Setup → Where the records are stored**. *Family records* must
   say **survives a redeploy**.

---

## Getting the records back after they are gone

The site cannot recover records that were never saved anywhere else, but two
doors are open:

1. **A downloaded copy.** The file from **Admin → Setup → Download JSON backup**
   (name: `family-archive-YYYY-MM-DD.json`) or from `npm run backup`. Upload it
   at **Admin → Setup → Import an archive**. It is validated first: a file with
   no people in it, or the wrong shape, is refused rather than accepted.
2. **Your own Drive or phone.** Keep every downloaded copy — a JSON file in
   Drive, or a mail to yourself. It is the only copy that exists when a server
   is rebuilt.

After importing, **check the storage card before adding anything else**. Import
into a temporary disk and the next deploy will erase it again.

---

## The habit that covers everything else

Until storage is fixed, and even after it is:

* **Download a copy whenever you finish editing.** One click, and put the file in
  Drive or mail it to yourself.
* **Do not add a person you would be upset to lose** to a site whose storage card
  says *erased on redeploy*.

`npm run backup` writes a dated copy into `backups/` on the server — but that
folder is on the same disk, so it dies with everything else. It is only a real
backup once the file has left the server.

---

## Escape hatch: `STORAGE_DURABILITY`

The site decides whether the disk is temporary by looking at where it is running
and where the files are. If it is wrong in either direction, say so:

```
STORAGE_DURABILITY=durable     # "I know this disk is real, stop warning me"
STORAGE_DURABILITY=ephemeral   # "This one is temporary, keep warning me"
```

Set it in Render → **Environment** like any other variable. Do not set `durable`
because the warning is annoying: the warning exists because the archive was lost
once.
