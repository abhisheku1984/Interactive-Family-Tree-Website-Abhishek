# Updating family information

A guide for relatives — no technical knowledge needed. Give this to anyone who
asks how to fix their details.

## 1. Open the site and press **Update info**

It is in the top navigation, and also appears as **Update details** on every
person's page.

## 2. Enter the family access code

The archive is editable by the family. Ask whoever set it up, or any relative
who has used the page before. Your browser remembers it for a few hours.

You can always browse the public tree without the code — the code is only needed
to *change* something.

> If the code is accepted but the page still asks for it, the site is probably
> running inside an embedded preview that blocks cookies. Press **Open in a new
> tab** (shown in the dialog) and try again there.

## 3. Choose what you are doing

**Update an existing record** — search for the person (name, village or
profession), click their name, and the form opens filled in with what the archive
already knows.

**Add someone new** — for a relative who is not in the archive yet.

Either way the form opens on **step 1: the parents**. Pick the father and
mother from the people already in the archive, then press **Continue**. Only
then do the details appear. The parents are what place someone in the right
branch of the tree, so they are asked for first — a record with no parents is
drawn on its own, away from the family.

If the person is the eldest known ancestor, tick **This is the eldest known
ancestor** instead; there is nobody above them to choose. The very first record
in an empty archive has that box ticked already.

### A parent who is not listed yet

Mothers are often missing: a written Vansavali names the men, so there is no
record to pick. Under each parent picker press **Not listed? Add the mother**
(or *Add the father*). Type their name, choose whether the family or everyone
may see the record, and press **Add her and choose**. The person is created,
dropped into the picker and selected for you, and you can carry on with the
child's details.

If the other parent is already chosen, the two are also recorded as a couple —
they are the father and mother of the same child — so the tree draws them side
by side with one line down to the children.

## 4. Fill in what you know

You do not need to complete everything. The fields that matter most:

| Field | Why it matters |
| --- | --- |
| **Full name** | The name the archive displays. Corrections here fix the name everywhere. |
| **Date of birth** | A year is enough (`1948`). Use `circa` or `?` if approximate. |
| **Parents** | Chosen in step 1, before the rest of the form. They are what place a person in the right generation; **Change parents** in the details view takes you back. |
| **Spouse** | Add one or more. Pick from the list, then press **Add**. |
| **Privacy** | Public, family only, or private — see below. |
| **Consent** | Tick it only if the person has agreed to be shown publicly. |
| **Has this person died?** | A date of death sets it automatically. It matters even without a date: a living person without consent is hidden from visitors, so ancestors must be marked deceased to appear. |

Longer fields — biography, family background, historical notes — are what make
the archive interesting. A paragraph about a migration, a trade, or a
half-remembered story is worth more than a perfectly formatted empty record.

## 5. Save

Press **Save changes** (or **Add this person**). The record updates immediately:
the tree, the directory and the person's page all reflect it straight away.

If you changed something by mistake, edit it again — nothing is permanent.

## Privacy, in one table

| Setting | Visitors (no code) | Family (with code) | Administrators |
| --- | --- | --- | --- |
| Public | see the record | see | see |
| Family only | cannot see it | see | see |
| Private | cannot see it | cannot see it | see |

Two extra rules that apply to everyone:

* A **living person without consent** is never shown to visitors, even if the
  record is marked public.
* **Contact details** (email, phone) are never shown to visitors at all.

If you are unsure, choose **Family only**. An administrator can widen it later,
and it is much easier to publish a record than to un-publish one.

## How names appear

The sheet keeps names plain, so they stay easy to search and edit. On screen
every man is shown as **Sri** and every woman as **Smt.** — for example
`Moti Upadhyay` in the sheet reads *Sri Moti Upadhyay* on the tree, and the
update form still offers the plain name. If a name already starts with a title
(Shri, Sri, Smt., Dr., Late) it is left untouched, so nothing gets a doubled
prefix.

## Arranging the tree (administrators)

Signed-in administrators see **Arrange boxes** in the toolbar of the tree page.
Turn it on, then either drag a box left or right, or select a box and press
**← Left** / **Right →**. The order is saved immediately, so every visitor sees
the new arrangement, and it survives a reload.

Only the left-to-right order inside a generation changes. Which generation a
person sits in comes from their parents, so it is never altered from here —
fixing a wrong parent still belongs to the update form. **Reset arrangement**
clears the stored order and lets the tree sort itself again (oldest first).

Under the hood each person has a **Tree Order** column in the sheet. Leave it
blank and that person is placed automatically; give it a number and that number
decides the place within the row — the lowest number is furthest left. The tree
page writes positions in tens so a box can later be dropped between two others.
If an older archive has no such column yet, run `node scripts/add-columns.mjs`.

## Common questions

**Someone is already listed twice.** Don't delete anything — tell an
administrator. Duplicates are merged properly, which also repoints children and
spouses to the surviving record.

**A parent is missing from the dropdown.** Add them first (Add someone new), then
come back and link them. The dropdown lists everyone already in the archive.

**I cannot find my own record.** Use *Add someone new*. An administrator may
merge it with an existing entry later.

**I do not have the access code.** Ask the person who set up the archive. It is
deliberately not shown anywhere on the public site.

**Will other people see my email?** Only relatives signed in with the family
code. It is never sent to anonymous visitors.
