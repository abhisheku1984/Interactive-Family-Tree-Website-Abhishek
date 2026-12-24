# Connecting Google Forms and Google Sheets

Google is **optional**. By default the archive is a JSON file on your server,
filled through the website's own *Update info* page. Use a Google Sheet when you
want the data in a spreadsheet your family already has, when you already
collect responses through a Form, or when you want Google's version history and
access control.

Two supported paths. The service account is the most robust; the Apps Script
bridge avoids creating a Google Cloud project. Both keep credentials on the
server — nothing in the browser ever talks to Google.

**Moving from local storage to a sheet:** export or copy the records into the
sheet (or just start adding them there), set the environment below, and restart.
The website's update page writes to whichever store is configured; you do not
need to change anything else. The reverse move (sheet → local file) is a
copy-paste of the two tables into `data/family.json`.

---

## 1. Build the form

1. Create a Google Form with questions matching the columns in the README.
   Nothing is mandatory except the name, but the more you collect, the better
   the profiles.
2. Recommended questions:
   * Full name (short answer, required)
   * Gender (multiple choice)
   * Date of birth / date of death (date, or short answer to allow years and `circa`)
   * Photograph (file upload — or a short answer if people will paste links)
   * Birthplace, Ancestral village, Education, Profession
   * Family background, Biography, Historical information (paragraph)
   * Father's name, Mother's name, Spouse name (short answer)
   * Branch (multiple choice or short answer)
   * Privacy setting (multiple choice: Public / Family only / Private)
   * Consent to publish (multiple choice: Yes / No)
   * Email, Mobile number (short answer)
3. In the **Responses** tab, click **Link to Sheets** → create a new spreadsheet.

> Form question titles become column headers. You can reword them later — the
> app matches on meaning, not position — but avoid two questions that map to the
> same field (the admin dashboard reports those as conflicts).

### Add the admin columns (recommended)

Add these headers to the right of the Form's columns. Google Forms appends new
responses below, so existing headers are preserved:

| Column | Values |
| --- | --- |
| `Person ID` | leave blank; the app derives one, and **Assign missing IDs** writes it back |
| `Status` | `Pending`, `Verified`, `Rejected` |
| `Privacy Setting` | usually already a Form column |
| `Consent to Publish` | usually already a Form column |

---

## 2a. Service account (recommended)

1. Open <https://console.cloud.google.com/> and create (or pick) a project.
2. **APIs & Services → Library → Google Sheets API → Enable.**
3. **IAM & Admin → Service Accounts → Create service account.**
   Name it something recognisable, e.g. `family-tree-reader`. No project roles are needed.
4. Open the new account → **Keys → Add key → Create new key → JSON**.
   Download the file and store it outside the repository, for example
   `/etc/family-tree/service-account.json` (locally: `./credentials/`, which is gitignored).
5. Copy the account's `client_email` (looks like `family-tree-reader@project.iam.gserviceaccount.com`).
6. Open the family spreadsheet → **Share** → paste the `client_email`:
   * **Viewer** if the site is read-only (default);
   * **Editor** if you want the admin dashboard to verify, edit and merge.
7. Configure the app:

```bash
SHEETS_MODE=service-account
SPREADSHEET_ID=<the id between /d/ and /edit in the sheet URL>
GOOGLE_APPLICATION_CREDENTIALS=./credentials/service-account.json
SHEETS_WRITE_BACK=false     # true for admin write-back (needs Editor)
```

8. Restart the server. The startup log prints how many people it read, and the
   home page shows your records instead of the first-run screen.

> **Editing from the website** writes to this sheet. That needs
> `SHEETS_WRITE_BACK=true` and **Editor** access. Without them, the site is
> read-only and `/update` explains that saving is switched off.

### Troubleshooting

| Message | Fix |
| --- | --- |
| `403 … share the sheet with …` | The sheet is not shared with the service account, or it was shared with the wrong address |
| `404 … Spreadsheet … was not found` | `SPREADSHEET_ID` is wrong, or points at a different account's sheet |
| `has no sheet named "People"` | Rename the tab or set `PEOPLE_SHEET_NAME` |
| `Service-account key not found at …` | `GOOGLE_APPLICATION_CREDENTIALS` is a path the server cannot read |
| `Google rejected the service-account credentials` | Clock skew or a revoked/rotated key |

---

## 2b. Apps Script bridge (no Google Cloud project)

1. Open the family spreadsheet → **Extensions → Apps Script**.
2. Replace `Code.gs` with [`apps-script/Code.gs`](apps-script/Code.gs).
3. **Project Settings → Script Properties**, add:
   * `SHARED_SECRET` — a long random string (e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   * `SPREADSHEET_ID` — the spreadsheet id
   * `PEOPLE_SHEET` — `People` (optional)
   * `RELATIONSHIPS_SHEET` — `Relationships` (optional)
   * `PUBLIC_FORM_URL` — your Form link (optional)
4. **Deploy → New deployment → Web app**:
   * Execute as: **Me**
   * Who has access: **Anyone** (required so the server can reach it)
5. Copy the `/exec` URL and configure:

```bash
SHEETS_MODE=apps-script
APPS_SCRIPT_URL=https://script.google.com/macros/s/…/exec
APPS_SCRIPT_SHARED_SECRET=<the same SHARED_SECRET>
```

The shared secret is what protects the endpoint: without it, requests are
rejected before the script touches the sheet.

> After editing `Code.gs`, create a **new deployment version** — editing alone
> does not update the live `/exec` URL.

---

## 3. First sync checklist

1. `SHEETS_MODE` is `service-account` or `apps-script`, and `/admin` shows that mode under *Data source*.
2. Sign in at `/admin` and open **Records** — submissions appear as `Pending`.
3. Work through **Issues**: fix `missing_reference` and `ancestry_cycle` entries in the sheet.
4. Merge anything under **Duplicates**.
5. Verify records you trust. Only then do they appear publicly.
6. Run **Assign missing IDs** once so Person IDs are stored in the sheet.
7. Set real privacy per person: most living relatives should start as
   **Family only** until they consent.

---

## 4. Keeping it in sync

The server re-reads the sheet when its cache expires
(`SHEETS_CACHE_TTL_SECONDS`, default 60) or when an admin presses **Sync now**.
The browser polls `/api/revision` every two minutes and offers a reload when the
sheet has changed. No webhooks or Google Cloud Pub/Sub are required.

---

## 5. Optional: photographs from Form uploads

Google Forms "File upload" answers produce a Drive link such as
`https://drive.google.com/open?id=FILE_ID`. The app converts a bare file id into
a thumbnail URL automatically, but the Drive file must be shared as
**Anyone with the link** or the image will not load — the fallback initials
monogram appears instead. If you would rather not open the files up, ask people
to paste links to images hosted elsewhere, or leave photos blank.
