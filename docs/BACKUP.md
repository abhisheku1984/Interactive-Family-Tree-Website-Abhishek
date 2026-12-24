# Where the records live (and how to keep a copy on GitHub)

## The short version

| What | Where |
| --- | --- |
| The **website code** | Your GitHub repository |
| The **family records** | `data/family.json` on the server that runs the site |
| An optional **copy in Git** | A private GitHub repository, refreshed by the backup button or automatically |

Records cannot live in this repository by default, for two reasons:

1. **Privacy.** The archive holds birth dates, addresses, phone numbers and
   photographs of living people. A repository is easy to make public by
   accident, and every commit keeps the data forever — including after a
   relative asks to be removed.
2. **GitHub Pages cannot run this site.** Pages serves static files; this app
   needs a Node server to accept the form and write records. If you host on
   Pages, nothing you type can be saved.

So the app keeps its own store on the server's disk and, if you want,
**commits a copy of it to a private repository** as a backup.

## Option 1 — just back it up manually

In **Admin → Setup → Backups**, press **Download JSON backup**. You get a file
like `family-archive-2026-12-24.json`. Keep it wherever you keep important
documents (a private repository, an encrypted drive, a cloud folder).

This works with no configuration at all.

## Option 2 — commit a copy to GitHub

### 1. Create a private repository

For example `your-name/pasarma-family-archive`. **Set it to private.** Do not add
a README; the backup creates the file itself.

### 2. Create a token that can write to it

GitHub → **Settings → Developer settings → Personal access tokens →
Fine-grained tokens → Generate new token**.

* **Repository access:** Only select repositories → the archive repository
* **Permissions → Repository permissions → Contents:** Read and write
* Everything else: no access
* Set an expiry you are comfortable with, and note it down

Copy the token (`github_pat_…`). Treat it like a password.

### 3. Configure the server

```bash
GITHUB_BACKUP_REPO=your-name/pasarma-family-archive
GITHUB_BACKUP_TOKEN=github_pat_xxxxxxxx
GITHUB_BACKUP_BRANCH=main
GITHUB_BACKUP_PATH=data/family.json
# Commit shortly after every edit instead of only on demand:
GITHUB_AUTO_BACKUP=true
```

Restart, then open **Admin → Setup**. The Backups card shows the repository and
branch, and **Back up to GitHub** is enabled.

### 4. Check it worked

Press the button. You should see "Archive committed to GitHub" and a link to the
commit. If GitHub refuses, the message names the reason — a bad token, a token
without Contents permission, or a wrong repository/branch.

## What the backup is, and is not

* It is a **snapshot of the archive at that moment** (`exportedAt` records the
  time). Restoring means copying the `people` and `relationships` tables back
  into `data/family.json` and restarting.
* It is **not a live database.** If GitHub is unreachable, the site keeps working
  and keeps saving; only the backup is delayed.
* With `GITHUB_AUTO_BACKUP=true`, several edits within about 20 seconds are
  combined into one commit, so you get one commit per session of editing rather
  than one per keystroke.
* If you change the archive a lot, you can also copy the file into the repo
  yourself; the backup does not need a particular format beyond the JSON export.

## Restoring from a backup

1. Download the JSON from the repository (or the admin page).
2. Replace `data/family.json` on the server with it.
3. Restart the server (or press **Sync now** in the admin dashboard).

Keep a copy of the file you replaced until you are satisfied.

## If your host has no disk

Some free hosting plans wipe the filesystem on every deploy. In that case:

* use a host with a persistent volume (Render disks, Railway volumes, Fly.io
  volumes, or any VPS), **or**
* move the archive to Google Sheets (see `GOOGLE-SETUP.md`) — that is still
  supported and needs no disk.

Turning on the GitHub backup does not fix a wiped disk by itself, but it does
mean you can restore everything after one.
