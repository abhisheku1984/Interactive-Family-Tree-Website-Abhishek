# Architecture

## Shape of the system

```
┌──────────────────────────────────────────────────────────────────────┐
│ Browser — plain ES modules, no build step, no secrets                │
│   pages: home · tree · members · person · history · add · admin      │
│   tree: layout engine (pure) + canvas (DOM cards over SVG connectors) │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ same-origin JSON, HttpOnly session cookie
┌───────────────────────────────▼──────────────────────────────────────┐
│ Node 20+ / Express                                                   │
│                                                                      │
│  middleware: CSP + security headers → session/tier → routes → errors  │
│                                                                      │
│  repository (src/server/data/repository.js)                          │
│    readAll() ──► normalize ──► assign IDs ──► merge duplicates ──►    │
│                  resolve names ──► build graph ──► validate ──►       │
│                  cache snapshot (TTL, single-flight)                 │
│                                                                      │
│  query helpers: tree() members() person() historyStories() overview() │
│  mutations:     updatePerson() verifyPerson() mergePeople()          │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ adapter interface (readAll/updateCells/appendRows)
        ┌───────────────────────┼────────────────────────┐
        ▼                       ▼                        ▼
  service-account          apps-script              emulator
  Sheets API v4            Web App + secret         local JSON
  (production)             (production alt)         (development only)
        │                       │                        │
        └───────────────────────┴────────► Google Sheet (People + Relationships)
```

## Why these choices

**One adapter interface, three implementations.**
`readAll()` returns `{ people: {headers, rows}, relationships, meta }`. Everything
downstream is adapter-agnostic, so the emulator exercises exactly the same code
path as production. The emulator is refused when `NODE_ENV=production`.

**No Google SDK.** The service-account adapter signs an RS256 JWT with Node's
`crypto` and exchanges it for an OAuth2 access token, then calls the REST API
directly. That removes a large dependency, keeps every request auditable, and
means credentials are read from disk on the server only.

**Server-side privacy.** Visibility and consent are evaluated in
`privacy.js` while the payload is built. Suppressed fields are never serialised,
so there is no "hide it with CSS" failure mode and no way for a visitor to read a
private record from a crafted request.

**The sheet is the schema.** Google Forms writes a header row from question
titles, and those titles change. Headers are therefore matched through an alias
table (`normalize.js`) rather than by position; unknown columns are preserved and
reported to the admin instead of breaking the import.

**Derived, never stored, relationships.** Children are computed from
`father/mother` links and the Relationships sheet; siblings, uncles, cousins and
generations are all derived in `graph.js`. Nothing is duplicated back into the
sheet, so the sheet cannot contradict itself.

**Snapshot cache with single-flight.** A TTL cache (default 60s) serves the
normalised snapshot. Concurrent requests share one rebuild. If a refresh fails
but an earlier snapshot exists, the API serves the stale snapshot with a warning
rather than taking the whole site down because Google had a bad minute.

**Pure layout, imperative view.** `tree/layout.js` takes nodes + edges and returns
coordinates and SVG path strings — no DOM, fully unit-testable. `tree/view.js`
only renders and handles input. That split is what makes "no overlapping cards"
and "spouses adjacent" testable assertions.

## Request lifecycle (public tree)

1. `attachSession` reads the signed cookie and sets `req.tier` (`public`/`family`/`admin`).
2. `repo.tree(tier)` gets the cached snapshot (rebuilding if stale).
3. Visible people are filtered by `canView(record, tier)`.
4. Each visible person is projected to a field allow-list (`projectPerson`).
5. Edges are filtered to pairs where both ends are visible, so a hidden person
   cannot be inferred from a dangling connector.
6. Components are numbered so the client can lay separate branches out side by side.

## Failure behaviour

| Failure | Behaviour |
| --- | --- |
| Google unreachable, previous snapshot exists | Stale snapshot + `warning` in the payload; UI shows a banner |
| Google unreachable, no snapshot | `502 upstream_error` with an actionable message (e.g. "share the sheet with …") |
| Sheet has no People tab | `502` naming the sheet and listing the tabs that do exist |
| Row has no name | Row reported as a validation error, other rows still load |
| Parent ID does not exist | Link ignored, reported as `missing_reference` for an admin |
| Ancestry cycle | Broken for display, reported as `ancestry_cycle` |
| Write-back disabled | `501` explaining exactly which setting to change |

## Scaling notes

Family archives are small (hundreds of people). At that size the whole sheet is
re-read on each cache expiry, the graph lives in memory, and the client lays out
every node. If a family ever exceeded a few thousand records, the natural
next steps are: paginate the tree by ancestor focus (the API already accepts
`?root=`), and persist the snapshot in Redis so instances share one copy instead
of one per process.
