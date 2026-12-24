# Privacy

This archive contains real family information, including living people. The
design assumption is: **the family is the audience, the public is a guest.**

## Two gates

Both are evaluated server-side in `src/server/data/privacy.js`. Suppressed data is
never serialised into a response, so it cannot be recovered from the browser.

### Gate 1 — record visibility

| Setting | Visitor | Family member | Administrator |
| --- | --- | --- | --- |
| `public` | see | see | see |
| `family` | hidden | see | see |
| `private` | hidden | hidden | see |

### Gate 2 — consent for living people

A person who is **living** (no death date, not marked deceased) is **never
published to anonymous visitors without recorded consent**, regardless of the
visibility column.

```js
// privacy.js
if (isLiving(person) && !person.consentGiven) return false; // public tier
```

Family members still see them: they are the archive's intended audience, and
contact details are what make a family directory useful. Refer to your local law
(GDPR, DPDP Act 2023, etc.) if you need a stricter rule — the check is a single
line, and `canView` is covered by tests.

### Gate 3 — verification

Records whose `Status` is `pending` are not published publicly, and `rejected`
records disappear from every non-admin view. Verification is what turns a Form
submission into a published record.

## What each tier receives

| Field | Visitor | Family | Admin |
| --- | --- | --- | --- |
| Name, photo, village, education, profession, biography, history | yes | yes | yes |
| Date of birth (living person) | **year only** | full date | full date |
| Date of birth / death (deceased) | full | full | full |
| Email, phone | **never** | yes | yes |
| Consent answer | never | yes | yes |
| Status, effective visibility, sheet row, merge conflicts | never | never | yes |
| Hidden people in relationship lists | shown as `Private record` | same | shown |

Visitor requests receive `restricted: { contact: true, exactDates: true }` so the
profile can explain why something is missing instead of looking broken.

## Consent

* Ask before publishing a living person. The Form includes a *Consent to publish*
  question; only an explicit "yes" counts.
* A blank consent answer is treated as **no**. The admin dashboard distinguishes
  the two states: `consent_missing` (a living person with no consent — hidden from
  the public) and `consent_not_asked` (the question was never answered).
* When duplicate submissions are merged, consent is opt-in: one row's silence
  never overrides another row's explicit refusal.
* Withdrawing consent is just a sheet edit — set the cell to `No`. The next sync
  removes the person from public view; nothing else needs to change.

## Who can change a record

The family access code is the editing boundary, not the reading one.

* Anyone with the code (a **family** session) can edit any record they can see,
  and can add new people. This is deliberate: relatives correcting each other's
  details is the point of the archive, and it removes a single-maintainer
  bottleneck.
* Writes require a CSRF token from that session and are rate limited per IP.
* Fields a contributor may not change: Person ID and verification status.
* New records default to **family-only** visibility with **consent: no**, so an
  added person is not silently published.
* With `CONTRIBUTIONS_AUTO_VERIFY=false`, edits are stamped `Pending` and stay
  out of public view until an administrator approves them.
* Administrators can correct or undo anything, and every contribution is logged
  server-side (mode, person ID, tier, IP).
* `CONTRIBUTIONS_ENABLED=false` (or `CONTRIBUTIONS_REQUIRE_FAMILY_CODE=false` to
  remove the gate) changes this boundary — see the README before doing either.

The practical rule: **treat the family access code like a house key, and change
it if it circulates too widely.**

## Sessions and credentials

* Admin and family sessions are HMAC-signed cookies: `HttpOnly`, with an expiry
  (`SESSION_TTL_HOURS`, default 12). Over HTTPS the cookie is issued
  `SameSite=None; Secure` so the site still works when embedded in another page;
  over HTTP it is `SameSite=Lax`.
* CSRF protection does not rely on the cookie alone: every write must carry an
  `X-CSRF-Token` header that matches the signed session.
* Where a browser blocks the cookie entirely, the SPA holds the same token in
  memory (and `sessionStorage`) and sends it as `x-session-token`. Nothing is
  stored in `localStorage`, and the token dies with the tab or the expiry.
* The cookie holds only `{role, issued-at, expiry, csrf}` — no personal data.
* Admin writes require an `X-CSRF-Token` header matching the signed session, so a
  cross-site request cannot mutate the sheet.
* Passwords are stored as scrypt hashes when `ADMIN_PASSWORD_HASH` is used; the
  plaintext env var exists only for local development.
* Sign-in attempts are limited to 8 per 15 minutes per IP.
* Google credentials (service-account key or Apps Script secret) exist only in the
  server environment and in the Apps Script's Script Properties.

## Response headers

Every response carries a Content-Security-Policy (`script-src 'self'`, no inline
scripts), `X-Content-Type-Options: nosniff`, a strict referrer policy,
`Permissions-Policy` denying camera/microphone/geolocation, and HSTS in
production. API responses are `Cache-Control: no-store, private` so a shared
browser or proxy cannot replay another tier's data.

## Data minimisation

* Visitors never receive email or phone numbers — not hidden with CSS, simply not sent.
* Contact details for children are visible only to signed-in family members.
* Photos are loaded from their URLs; the app stores no copies.
* Deleting someone from the sheet removes them from the archive on the next sync.

## Recommended operating practice

1. Default new records to **Family only**; switch to `public` deliberately.
2. Verify relationships before verifying the record — a wrong parent link is
   more damaging than a missing one.
3. Keep the family access code out of group chats with extended relatives you do
   not want to include; rotate it by changing `FAMILY_ACCESS_CODE` (all sessions
   are invalidated when `SESSION_SECRET` changes).
4. Review the **Issues** tab monthly; `consent_missing` and `ambiguous_name` are
   the two that matter for correctness and privacy.
5. When someone dies, update the death date rather than the visibility — the
   consent gate then stops applying, while their record stays discoverable.
