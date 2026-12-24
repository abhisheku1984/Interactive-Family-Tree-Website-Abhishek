# Architecture

## Shape of the system

```
┌──────────────────────────────────────────────────────────────────────┐
│ Browser — plain ES modules, no build step, no secrets                │
│   pages: home · tree · members · person · history · update · admin   │
│   update page: search → edit form → POST /api/contribute             │
│   tree: layout engine (pure) + canvas (DOM cards over SVG connectors)│
└───────────────────────────────┬──────────────────────────────────────┘
                                │ same-origin JSON, HttpOnly session cookie
┌───────────────────────────────▼──────────────────────────────────────┐
│ Node 20+ / Express                                                   │
│                                                                      │
│  middleware: CSP + security headers → session/tier → routes → errors │
│                                                                      │
│  repository (src/server/data/repository.js)                          │
│    readAll() ──► normalize ──► assign IDs ──► merge duplicates ──►   │
│                  resolve names ──► build graph ──► validate ──►       │
│                  cache snapshot (TTL, single-flight)                 │
│                                                                      │
│  queries:   tree() members() person() historyStories() overview()    │
│  writes:    contribute() updatePerson() verifyPerson() merge()       │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ adapter interface (readAll/updateCells/appendRows)
        ┌───────────────────────┼────────────────────────┐
        ▼                       ▼                        ▼
   local file              service-account          apps-script
   JSON on disk            Sheets API v4            Web App + secret
   (default)               (production)             (production alt)
```

## Why these choices

**One adapter interface, three implementations.**
`readAll()` returns `{ people: {headers, rows}, relationships, meta }`. Everything
downstream — including the update page's writes — is adapter-agnostic, so the
local file exercises exactly the same code path as a Google Sheet.

**Local file by default.** A family archive should work without registering a
cloud project. The file is written atomically (temp file + rename) and mutations
are serialised through a promise queue, because read-modify-write on one file is
not re-entrant. If the file cannot be parsed, the adapter throws instead of
overwriting it.

**No Google SDK.** The service-account adapter signs an RS256 JWT with Node's
`crypto`, exchanges it for an OAuth2 token, and calls the REST API directly.

**Server-side privacy.** Visibility and consent are evaluated in `privacy.js`
while the payload is built, so suppressed fields are never serialised. There is
no client-side hiding to bypass.

**The schema is data, not code.** A Google Form decides the column titles, and
they change. Headers are matched through an alias table (`normalize.js`);
unknown columns are preserved and reported to the admin instead of breaking the
import.

**Derived, never stored, relationships.** Children, siblings, uncles, cousins and
generations are computed in `graph.js` from parent/spouse links. Nothing is
written back that could contradict the source.

**Snapshot cache with single-flight.** A TTL cache (default 60s) serves the
normalised snapshot; concurrent requests share one rebuild. Every write calls
`invalidate()`, so a contribution is visible on the next request. If a refresh
fails but an older snapshot exists, the API serves it with a warning.

**Pure layout, imperative view.** `tree/layout.js` turns nodes + edges into
coordinates and SVG paths with no DOM access, which makes "no overlaps" and
"spouses adjacent" testable. `tree/view.js` only renders and handles input.

## The contribution path

```
POST /api/contribute            family tier + CSRF + per-IP rate limit
  └─ repository.contribute()
       ├─ reject fields a contributor may not set (personId, status)
       ├─ coerce + validate each field (dates, email, phone, URLs, IDs)
       ├─ update: write only the changed cells of that person's row(s)
       │           (+ Last Updated, + Status when auto-verify is off)
       ├─ create: derive a stable Person ID, default visibility 'family',
       │           append one row
       └─ invalidate() → next request rebuilds the snapshot
```

Two invariants worth stating:

* **A field with no matching column is an error, not a silent no-op.** If the
  table has no `Birthplace` column, the save fails with `no_matching_columns`
  naming it. Silently dropping a value would look like success.
* **Only changed fields are sent.** The page diffs the form against the record it
  loaded, so two relatives editing different fields cannot clobber each other.

## Request lifecycle (public tree)

1. `attachSession` reads the signed cookie and sets `req.tier`.
2. `repo.tree(tier)` gets the cached snapshot (rebuilding if stale).
3. Records are filtered by `canView(record, tier)`.
4. Each visible person is projected to a field allow-list (`projectPerson`).
5. Edges are filtered to pairs where both ends are visible.
6. Components are numbered so the client can lay branches out side by side.

## Backups

`repository.exportData()` returns the raw store. Two consumers:

* `GET /api/admin/export` — a JSON download, no configuration needed.
* `lib/github.js` — commits that JSON to a private repository through the GitHub
  Contents API (read the current blob sha, then PUT the new content). A debounced
  scheduler turns a burst of edits into one commit, runs in the background, and
  logs failures instead of failing the request that triggered it.

The backup is deliberately one-way and best-effort: the site never reads from
GitHub, so a backup outage cannot take the archive offline.

## Static assets and builds

The SPA shell is served with the site name and a build id baked in, and the entry
module is requested as `/js/app.js?v=<build>`. Anything that looks like a file
and does not exist returns 404 rather than the HTML shell — serving HTML where
JavaScript is expected breaks the page in a way that is hard to diagnose (and
did, once). Development responses are `no-store`, so a cached module can never
outlive the file it imports.

## Failure behaviour

| Failure | Behaviour |
| --- | --- |
| Storage unreachable, previous snapshot exists | Stale snapshot + `warning` banner in the UI |
| Storage unreachable, no snapshot | `502 upstream_error` with an actionable message |
| Local file is not valid JSON | Refuses to read or write; the file is left untouched |
| Row has no name | Reported as a validation error; other rows still load |
| Parent ID does not exist | Link ignored, reported as `missing_reference` |
| Ancestry cycle | Broken for display, reported as `ancestry_cycle` |
| Write-back disabled | `501` naming the setting to change |

## Scaling notes

Family archives are small (hundreds of people): the whole store is read on each
cache expiry, the graph lives in memory, and the client lays out every node. At a
few thousand records the natural steps are paginating the tree by ancestor focus
(the API accepts `?root=`) and sharing the snapshot across instances.
