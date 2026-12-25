# Getting the site online

Three different questions, three different answers. The first one is the one
people usually mean, and it is the one GitHub cannot do.

| What you want | Where it runs | Keeps records? |
| --- | --- | --- |
| Read the documentation | GitHub Pages (already on) | No — it is the README |
| Open the working site from GitHub | GitHub Codespaces | Yes, inside that codespace |
| Send relatives a permanent link | Render (or any Node host) | Only with a Sheet or a disk |

The reason for all of this: GitHub Pages serves **static files**. This app is a
Node server that accepts the Update-info form and writes a record, so a Pages
URL can never save anything you type. It is not a configuration mistake; it is
what Pages is.

---

## 1. From GitHub, in one click (Codespaces)

Everything the page needs is in `.devcontainer/`, so GitHub builds the
environment for you.

1. Open the repository on GitHub.
2. **Code** → **Codespaces** → **Create codespace on main**.
3. It installs dependencies and copies `.env.example` to `.env`.
4. Open `.env` and set three values — `ADMIN_PASSWORD`, `FAMILY_ACCESS_CODE`,
   `SESSION_SECRET` (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`).
5. In the terminal: `npm start`.
6. Open the **Ports** tab, find port **3000**, and copy its forwarded address.
   It is public, so the link works in a normal browser tab and can be shared.

Two things to know:

* **The codespace sleeps.** A forwarded port only answers while the codespace is
  running; after a while of inactivity it stops and the link goes dead until you
  reopen it. Fine for showing the family, not fine as a permanent address.
* **The archive starts empty.** Either add records through **Update info**, or
  restore a copy: `npm run restore -- <file>` (see `npm run backup` in the
  README). The file lives in `/workspaces/<repo>/data/family.json`, which
  persists for the life of the codespace.

Free personal accounts include a monthly allowance of core hours. It is enough
for occasional use; a permanently open site is not what Codespaces is for.

---

## 2. A permanent address (Render)

`render.yaml` in the repository is a Render blueprint.

1. Create a free account at <https://render.com> and connect GitHub.
2. **New** → **Blueprint**, pick this repository. Render reads `render.yaml`.
3. It asks for the two values marked `sync: false` in that file:
   `ADMIN_PASSWORD` and `FAMILY_ACCESS_CODE`. `SESSION_SECRET` is generated.
4. Deploy. You get `https://pasarma-family-tree.onrender.com`.
5. Open `https://…/admin`, sign in with `ADMIN_PASSWORD`, then **Setup → Import an
   archive** and choose your backup (`pasarma-family-archive-<date>.json`). It
   reports how many people the file holds before loading it. That is the whole
   migration — the site now serves your family's records.

**Read this before inviting relatives.** On the free plan the disk is
ephemeral: every deploy, restart or idle wake-up starts with an empty
`data/family.json`. This is not a warning about an edge case — it is how an
archive was lost once. **The full click-by-click, with what each screen says, is
in [KEEPING-DATA.md](KEEPING-DATA.md).** Two ways out:

* **Put the records in Supabase** — free, and the records stop depending on this
  server at all: **[SUPABASE.md](SUPABASE.md)**. Photographs stay on the disk for
  now; the storage card says so.
* **Put the archive in a Google Sheet** — follow **[GOOGLE-SETUP.md](GOOGLE-SETUP.md)**,
  then set `SHEETS_MODE=service-account`, `SPREADSHEET_ID` and
  `GOOGLE_APPLICATION_CREDENTIALS` in the Render dashboard. The sheet is the
  durable store; the site becomes a front end for it. This is the recommended
  arrangement, because the family can also edit the sheet directly.
* **Add a disk** (paid plan) — in the Render dashboard: **Disks → Add Disk**,
  mount path `/var/data`, size 1 GB; then set `LOCAL_DATA_FILE=/var/data/family.json`,
  `MEDIA_DIR=/var/data/media` and `REVIEW_FILE=/var/data/pending.json` under
  **Environment**. This keeps the records *and* the photographs. Then load your
  backup once from **Admin → Setup → Import an archive**. Do not mount the disk
  inside the application folder unless you also set `STORAGE_DURABILITY=durable`.

**Waiting changes are on that disk too.** With approval on (the default), a
relative's edit sits in `data/pending.json` until you accept it. A redeploy that
wipes the disk loses it — they simply send it again — and `npm run backup` copies
the file into `backups/pending-<date>.json` so it can be kept. Approve the queue
before you redeploy and there is nothing to lose.

**The site will tell you.** `Admin → Setup` opens with **Where the records are
stored**: each row ends in *survives a redeploy* or *erased on redeploy*, and a
red banner repeats at the top of every admin screen while anything is at risk.
The same verdict is printed in the startup log. It cannot be dismissed, because
the last time this went unnoticed it took the family's records with it.

**Photos are on the same disk.** Anything added through **Admin → Media** lands
in `data/media/`, so it is wiped by the same deploy that empties the archive. A
Google Sheet keeps the people, but it cannot hold a photograph: the gallery needs
a disk. If the family album matters on Render, that is the argument for the paid
disk — otherwise add the photos again after a deploy, and keep a copy with
`npm run backup` (it copies `data/media/` into `backups/media-<date>/`).

Other Node hosts (Fly.io, Railway, a small VPS) work the same way: run
`npm start`, keep `data/` on a volume, set the same environment variables, and
load the records once through **Admin → Setup → Import an archive** (or with
`npm run restore -- <file>` where there is a shell).

---

## 3. What GitHub Pages is for

Pages publishes the repository's `README.md` and `docs/` as a documentation
site — that is what
<https://abhisheku1984.github.io/Interactive-Family-Tree-Website-Abhishek/>
shows. It is the manual, with the tree drawing as an illustration. Keep it:
relatives who want to understand the privacy model can read it without a login.
It will never hold records.

## Keeping the records safe, whichever host you pick

The archive is one file, or one spreadsheet — plus a folder of photographs beside
it, because the gallery is the front page:

```
npm run backup                 # dated copy in backups/, photos included
npm run backup -- --to ~/Drive # somewhere that outlives the server
npm run restore -- <file>      # put a copy back, refusing anything unreadable
```

Without a terminal, the same two moves are in the website: **Admin → Setup →
Import an archive** for the records, and **Admin → Media** to add photos again.

A host that loses its disk is the normal case, not the exception — plan for it
rather than trusting the platform.
