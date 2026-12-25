/**
 * Update family information.
 *
 * The page family members use to correct their own record or add a relative.
 * Saving writes straight to the archive, and the site shows the change on the
 * next request — no import, no waiting for a spreadsheet sync.
 */
import { h, avatar, icon, pageTitle, toast, emptyState, openInNewTabHint, displayName } from '../ui.js';
import { sectionHead, callout } from '../components/cards.js';
import { content } from '../content.js';
import {
  field,
  textInput,
  textArea,
  selectInput,
  checkbox,
  radioGroup,
  formSection,
} from '../components/form.js';
import { api, ApiError } from '../api.js';
import { state } from '../state.js';
import { navigate } from '../router.js';

const TEXT_FIELDS = [
  'fullName', 'nickname', 'gender', 'dateOfBirth', 'dateOfDeath',
  'birthplace', 'ancestralVillage', 'familyBranchId', 'education', 'profession',
  'familyBackground', 'biography', 'historicalNotes', 'photoUrl', 'email', 'phone',
];

const PRIVACY_OPTIONS = [
  { value: 'public', label: 'Public', hint: 'Anyone visiting the site can see this record.' },
  { value: 'family', label: 'Family only', hint: 'Only people with the family access code can see it.' },
  { value: 'private', label: 'Private', hint: 'Only administrators can see it.' },
];

/** Page every visible record into one list for the pickers. */
async function loadDirectory() {
  const people = [];
  let page = 1;
  let pages = 1;
  do {
    const data = await api.members({ page, pageSize: 200, sort: 'name' });
    people.push(...data.people);
    pages = data.pages || 1;
    page += 1;
  } while (page <= pages && page <= 25);
  return people;
}

function lifespan(person) {
  const born = person.dateOfBirthLabel || person.yearBorn || '';
  const died = person.dateOfDeathLabel || '';
  if (!born && !died) return '';
  return died ? `${born} – ${died}` : `b. ${born}`;
}

/**
 * "Sent for approval" — the screen a relative sees instead of a redirect.
 *
 * Nothing has been written: the proposal is waiting for the administrator, and
 * the site still shows the record as it was. Saying so plainly is the whole
 * point of the screen, so the change is listed back to them.
 */
export function pendingThanks({ result, person = null, isNew = false } = {}) {
  const changes = Array.isArray(result?.changes) ? result.changes : [];
  const whose = isNew ? 'the new person' : person ? `the record for ${displayName(person)}` : 'the record';

  return h(
    'div',
    { class: 'container', style: { paddingTop: '40px', maxWidth: '760px' } },
    h(
      'div',
      { class: 'card card--raised stack' },
      h(
        'div',
        { class: 'state', style: { padding: '8px 0 0' } },
        h('div', { class: 'state__icon', style: { color: 'var(--sage)' } }, icon('check', { size: 44 })),
        h('h2', { style: { margin: 0 } }, 'Thank you — this is with the family administrator'),
        h(
          'p',
          { class: 'muted', style: { maxWidth: '60ch' } },
          `Your change to ${whose} has been sent for approval. Nothing has changed on the site yet: once the administrator confirms it, everyone sees it.`,
        ),
      ),
      changes.length
        ? h(
            'div',
            { class: 'diff-table' },
            changes.map((change) =>
              h(
                'div',
                { class: 'diff-row' },
                h('div', { class: 'diff-row__field' }, change.field),
                h(
                  'div',
                  { class: 'diff-row__values' },
                  change.from
                    ? h(
                        'span',
                        {},
                        h('span', { class: 'diff-row__from' }, change.from),
                        h('span', { class: 'diff-row__arrow', 'aria-hidden': 'true' }, '→'),
                        h('span', { class: 'diff-row__to' }, change.to || '(empty)'),
                      )
                    : h('span', { class: 'diff-row__to' }, change.to || '(empty)'),
                ),
              ),
            ),
          )
        : null,
      h(
        'div',
        { class: 'toolbar' },
        h('a', { class: 'btn btn--gold', href: '/update' }, 'Send another change'),
        h('a', { class: 'btn btn--ghost', href: '/tree' }, 'Back to the family tree'),
        h('a', { class: 'btn btn--ghost', href: '/' }, 'Open the gallery'),
      ),
      h(
        'p',
        { class: 'small muted', style: { margin: 0 } },
        'If it is urgent, tell the family administrator directly — they will see your request in Admin → Approvals.',
      ),
    ),
  );
}

function personOption(person) {
  const years = lifespan(person);
  return { value: person.personId, label: years ? `${displayName(person)} (${years})` : displayName(person) };
}

function tabButton(label, active, onClick) {
  return h(
    'button',
    {
      type: 'button',
      class: `tab${active ? ' tab--active' : ''}`,
      'aria-selected': active ? 'true' : 'false',
      onclick: onClick,
    },
    label,
  );
}

export async function renderUpdate({ main, search }) {
  pageTitle(content('update.title', 'Update family information'));

  let caps = null;
  try {
    caps = await api.contributeCapabilities();
  } catch {
    caps = null;
  }

  if (!caps || !caps.enabled) {
    main.replaceChildren(
      h(
        'div',
        { class: 'container', style: { paddingTop: '40px', maxWidth: '760px' } },
        sectionHead({
          eyebrow: content('update.eyebrow', 'Contribute'),
          title: content('update.title', 'Update family information'),
          level: 1,
        }),
        callout({
          type: 'warn',
          title: 'Editing from the website is switched off',
          children: h(
            'p',
            { class: 'small muted', style: { margin: '4px 0 0' } },
            'An administrator has turned off self-service editing. Send your corrections to the family administrator, or sign in to the admin dashboard.',
          ),
        }),
        h('div', { class: 'toolbar', style: { marginTop: '20px' } }, h('a', { class: 'btn btn--ghost', href: '/members' }, 'Browse the directory')),
      ),
    );
    return;
  }

  if (!caps.canEdit) {
    main.replaceChildren(
      h(
        'div',
        { class: 'container', style: { paddingTop: '40px', maxWidth: '760px' } },
        sectionHead({
          eyebrow: content('update.eyebrow', 'Contribute'),
          title: content('update.title', 'Update family information'),
          level: 1,
          description: content(
            'update.note',
            'Each family has one shared access code. It keeps the archive editable by relatives while keeping strangers out.',
          ),
        }),
        h(
          'div',
          { class: 'card card--raised stack', style: { gap: '14px' } },
          h('h3', { style: { margin: 0 } }, 'Enter the family access code to continue'),
          h(
            'p',
            { class: 'muted small', style: { margin: 0 } },
            'Ask whoever set up this archive, or any relative who has it. You can browse the public tree without a code, but editing needs one.',
          ),
          h(
            'div',
            { class: 'toolbar' },
            h(
              'button',
              {
                class: 'btn btn--gold',
                type: 'button',
                onclick: () => document.dispatchEvent(new CustomEvent('family:unlock')),
              },
              icon('lock', { size: 15 }),
              'Enter access code',
            ),
            h('a', { class: 'btn btn--ghost', href: '/admin' }, 'Administrator sign-in'),
          ),
          h(
            'p',
            { class: 'small muted', style: { margin: '0 0 4px' } },
            'The family code is what relatives type to add or correct their own details. ' +
              'The administrator password is for whoever looks after the archive, and also unlocks this page.',
          ),
          openInNewTabHint({ message: 'If the code is accepted but the page still asks for it, the embedded preview is blocking cookies.' }),
        ),
      ),
    );
    return;
  }

  let directory = [];
  let directoryError = null;
  try {
    directory = await loadDirectory();
  } catch (error) {
    directoryError = error;
  }

  const panel = h('div', { class: 'stack' });
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  let mode = search?.get('mode') === 'new' ? 'create' : 'update';

  function setMode(next) {
    mode = next;
    paint();
  }

  function paint() {
    tabs.replaceChildren(
      tabButton('Update an existing record', mode === 'update', () => setMode('update')),
      tabButton('Add someone new', mode === 'create', () => setMode('create')),
    );
    if (mode === 'update') paintChooser();
    else paintForm(null);
  }

  function paintChooser() {
    const results = h('div', { class: 'stack', style: { gap: '8px' } });

    const list = h(
      'div',
      { class: 'person-list' },
      directory.slice(0, 60).map((person) =>
        h(
          'button',
          {
            type: 'button',
            class: 'person-pick',
            onclick: () => openPerson(person.personId),
          },
          avatar(person, { size: 'sm' }),
          h(
            'span',
            { class: 'person-pick__text' },
            h('span', { class: 'person-pick__name' }, displayName(person)),
            h('span', { class: 'person-pick__meta' }, [lifespan(person), person.branch].filter(Boolean).join(' · ')),
          ),
          icon('chevron', { size: 14 }),
        ),
      ),
    );

    function applyFilter(query) {
      const needle = String(query || '').trim().toLowerCase();
      const matches = needle
        ? directory.filter((person) =>
            [person.fullName, person.nickname, person.ancestralVillage, person.birthplace, person.profession, person.branch]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(needle),
          )
        : directory;
      results.dataset.count = String(matches.length);
      list.replaceChildren(
        ...(matches.length
          ? matches.slice(0, 40).map((person) =>
              h(
                'button',
                { type: 'button', class: 'person-pick', onclick: () => openPerson(person.personId) },
                avatar(person, { size: 'sm' }),
                h(
                  'span',
                  { class: 'person-pick__text' },
                  h('span', { class: 'person-pick__name' }, person.fullName),
                  h('span', { class: 'person-pick__meta' }, [lifespan(person), person.branch].filter(Boolean).join(' · ')),
                ),
                icon('chevron', { size: 14 }),
              ),
            )
          : [h('p', { class: 'muted small', style: { margin: 0 } }, 'Nobody matches that search.')]),
      );
    }

    const searchInput = h('input', {
      class: 'input',
      type: 'search',
      placeholder: 'Search by name, village or profession',
      'aria-label': 'Search for the person whose details you want to update',
      oninput: (event) => applyFilter(event.target.value),
    });

    results.replaceChildren(list);

    panel.replaceChildren(
      h(
        'div',
        { class: 'card stack', style: { gap: '18px' } },
        h(
          'div',
          {},
          h('h3', { style: { margin: '0 0 4px' } }, 'Find the record'),
          h(
            'p',
            { class: 'muted small', style: { margin: 0 } },
            directory.length
              ? 'Pick the person, then correct anything that is wrong or missing.'
              : 'The archive is empty — use “Add someone new” to create the first record.',
          ),
        ),
        directory.length ? h('div', { class: 'search-field' }, icon('search', { size: 16 }), searchInput) : null,
        directoryError
          ? callout({
              type: 'warn',
              title: 'The directory could not be loaded',
              children: h('p', { class: 'small muted', style: { margin: '4px 0 0' } }, directoryError.message || String(directoryError)),
            })
          : results,
      ),
      h(
        'p',
        { class: 'small muted', style: { margin: 0 } },
        'Cannot find them? ',
        h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: () => setMode('create') }, 'Add a new family member'),
      ),
    );
  }

  async function openPerson(personId) {
    panel.replaceChildren(h('p', { class: 'muted small' }, 'Loading the record…'));
    try {
      const detail = await api.person(personId);
      paintForm(detail);
    } catch (error) {
      panel.replaceChildren(
        callout({
          type: 'warn',
          title: 'That record could not be opened',
          children: h('p', { class: 'small muted', style: { margin: '4px 0 0' } }, error.message || String(error)),
        }),
      );
    }
  }

  /**
   * Build the edit form. `detail` is the API person payload, or null to create.
   */
  function paintForm(detail) {
    const person = detail?.person || null;
    const isNew = !person;
    const spouses = new Set(person?.spouseIds || []);
    const errors = h('div', { class: 'field-error', role: 'alert' });
    // On when the site holds changes for approval — but an administrator is the
    // approver, so their own edit goes straight in and the box is not offered.
    const held = Boolean(caps && caps.autoVerify === false && caps.tier !== 'admin');
    const submit = h(
      'button',
      { class: 'btn btn--gold', type: 'submit' },
      icon(held ? 'shield' : 'check', { size: 15 }),
      held ? (isNew ? 'Send for approval' : 'Send for approval') : isNew ? 'Add this person' : 'Save changes',
    );
    // With approval switched on the administrator sees who asked, so the box is
    // only offered when it is actually used for something.
    const senderInput = caps?.askName
      ? textInput({ name: 'submittedBy', placeholder: 'e.g. Mohan Upadhyay', maxLength: 80, autocomplete: 'name' })
      : null;

    const pickOptions = [
      { value: '', label: 'Not recorded' },
      ...directory
        .filter((candidate) => candidate.personId !== person?.personId)
        .map(personOption),
    ];

    // ---- step 1: parents ---------------------------------------------------
    // A record's place in the tree comes from its parents, so relatives are
    // asked for them before anything else. Choosing a parent is what attaches
    // the new person to the right branch; without it the tree cannot draw them.
    const parentChoices = directory
      .filter((candidate) => candidate.personId !== person?.personId)
      .map(personOption);

    const fatherPlaceholder = isNew ? 'Select the father\u2019s name' : 'Not recorded';
    const motherPlaceholder = isNew ? 'Select the mother\u2019s name' : 'Not recorded';
    const fatherSelect = selectInput({
      name: 'fatherId',
      value: person?.fatherId || '',
      placeholder: fatherPlaceholder,
      options: parentChoices,
    });
    const motherSelect = selectInput({
      name: 'motherId',
      value: person?.motherId || '',
      placeholder: motherPlaceholder,
      options: parentChoices,
    });
    // ---- a parent who is not in the archive yet ----------------------------
    // The Vansavali names the men, so a mother often has no record to pick.
    // Instead of sending the family away to create her first, the picker can
    // add her here, and she is chosen for this person straight away.
    const addParentPanel = h('div', { class: 'parent-add', hidden: true });
    // Filled in further down, once the spouse picker exists: the two steps share
    // one set of spouses, this is only where the first picker is drawn.
    const spouseStepSlot = h('div', { class: 'stack', style: { gap: '8px' } });
    const addSpousePanel = h('div', { class: 'parent-add', hidden: true });

    /** Rebuild both parent pickers after a record is created. */
    function refreshParentOptions() {
      const choices = directory
        .filter((candidate) => candidate.personId !== person?.personId)
        .map(personOption);
      for (const select of [fatherSelect, motherSelect]) {
        const keep = select.value;
        const placeholder = select === fatherSelect ? fatherPlaceholder : motherPlaceholder;
        select.replaceChildren(
          h('option', { value: '' }, placeholder),
          ...choices.map((option) => h('option', { value: option.value }, option.label)),
        );
        select.value = choices.some((option) => option.value === keep) ? keep : '';
      }
      paintParentSummary();
    }

    function addParentLink(kind) {
      return h(
        'button',
        {
          class: 'btn btn--ghost btn--small',
          type: 'button',
          'aria-label': kind === 'father' ? 'Add a father who is not in the archive yet' : 'Add a mother who is not in the archive yet',
          onclick: () => openAddParent(kind),
        },
        icon('plus', { size: 14 }),
        kind === 'father' ? 'Not listed? Add the father' : 'Not listed? Add the mother',
      );
    }

    function openAddParent(kind) {
      const isFather = kind === 'father';
      const nameInput = textInput({
        name: 'newParentName',
        placeholder: isFather ? 'e.g. Ramyad Upadhyay' : 'e.g. Sita Devi',
        maxLength: 120,
      });
      const visibility = radioGroup({
        name: 'newParentVisibility',
        value: 'family',
        options: [
          { value: 'family', label: 'Family only', hint: 'Only people with the family code see her.' },
          { value: 'public', label: 'Everyone', hint: 'Shown to visitors on the tree and directory.' },
        ],
      });
      const error = h('p', { class: 'field-error', role: 'alert' });
      const save = h('button', { class: 'btn btn--gold btn--small', type: 'button' }, icon('plus', { size: 14 }), isFather ? 'Add him and choose' : 'Add her and choose');
      const cancel = h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => { addParentPanel.hidden = true; addParentPanel.replaceChildren(); } }, 'Cancel');

      save.addEventListener('click', async () => {
        error.textContent = '';
        const fullName = nameInput.value.trim();
        if (!fullName) {
          error.textContent = 'Please type their name first.';
          nameInput.focus();
          return;
        }
        if (fullName.length < 2) {
          error.textContent = 'That name looks too short.';
          nameInput.focus();
          return;
        }

        const otherId = (isFather ? motherSelect : fatherSelect).value;
        const fields = {
          fullName,
          gender: isFather ? 'male' : 'female',
          visibility: visibility.querySelector('input:checked')?.value || 'family',
          consentGiven: 'No',
        };
        // Two people who are the father and mother of the same child are a
        // couple, so record the marriage rather than leaving them unconnected.
        if (otherId && directory.some((candidate) => candidate.personId === otherId)) {
          fields.spouseIds = [otherId];
        }

        save.disabled = true;
        try {
          const result = await api.contribute({ kind: 'create', fields });
          const created = {
            personId: result.personId,
            fullName,
            gender: fields.gender,
            visibility: fields.visibility,
            dateOfBirthLabel: '',
            yearBorn: null,
          };
          directory = [...directory, created].sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)));
          refreshParentOptions();
          (isFather ? fatherSelect : motherSelect).value = result.personId;
          paintParentSummary();
          addParentPanel.hidden = true;
          addParentPanel.replaceChildren();
          const partner = otherId ? directory.find((candidate) => candidate.personId === otherId) : null;
          toast(
            partner
              ? `${displayName(created)} added and chosen, married to ${displayName(partner)}.`
              : `${displayName(created)} added and chosen.`,
            { type: 'success' },
          );
        } catch (err) {
          error.textContent = err?.message || String(err);
        } finally {
          save.disabled = false;
        }
      });

      addParentPanel.replaceChildren(
        h(
          'div',
          { class: 'parent-add__body' },
          h('p', { class: 'small', style: { margin: 0 } }, isFather ? 'Add the father’s record' : 'Add the mother’s record'),
          field({ label: 'Full name', control: nameInput, hint: 'As she or he should appear in the family tree.' }),
          field({ label: 'Who can see this record', control: visibility }),
          error,
          h('div', { class: 'toolbar' }, save, cancel),
        ),
      );
      addParentPanel.hidden = false;
      nameInput.focus();
    }

    const eldestChoice = checkbox({
      name: '__eldest',
      checked: isNew && directory.length === 0,
      label: 'This is the eldest known ancestor',
      hint: 'There is no one above this person in the archive, so no parents are needed.',
    });
    const parentsError = h('p', { class: 'field-error', role: 'alert' });
    const parentSummary = h('p', { class: 'small muted', style: { margin: 0 } });

    const nameOf = (id) => displayName(directory.find((candidate) => candidate.personId === id));

    function parentSummaryText() {
      const father = nameOf(fatherSelect.value);
      const mother = nameOf(motherSelect.value);
      if (!father && !mother) return 'No parents selected';
      return [father ? `Father: ${father}` : null, mother ? `Mother: ${mother}` : null].filter(Boolean).join(' · ');
    }

    function paintParentSummary() {
      parentSummary.textContent = parentSummaryText();
    }
    paintParentSummary();

    // Everything except the parents card is hidden until step 1 is answered.
    // It stays in the form (hidden, not disabled) so its values are still sent.
    let step = 1;
    let detailNodes = [];

    function showStep(next) {
      step = next;
      parentsCard.hidden = next !== 1;
      for (const node of detailNodes) node.hidden = next !== 2;
      paintParentSummary();
      if (next === 1) fatherSelect.focus();
    }

    /** Step 1 must be answered before any details can be edited. */
    function confirmParents() {
      parentsError.textContent = '';
      const father = fatherSelect.value;
      const mother = motherSelect.value;
      if (father && mother && father === mother) {
        parentsError.textContent = 'The same person cannot be both the father and the mother.';
        return;
      }
      const eldest = Boolean(eldestChoice.querySelector('input')?.checked);
      // A spouse is an answer too: someone marrying into the family usually has
      // no parents in this archive, and being married to a known relative is
      // enough to place them in the tree.
      if (isNew && !father && !mother && !eldest && !spouses.size) {
        parentsError.textContent =
          'Choose at least one parent from the archive, a spouse, or tick that this is the eldest known ancestor.';
        return;
      }
      showStep(2);
    }

    const continueButton = h(
      'button',
      { class: 'btn btn--gold', type: 'button', onclick: confirmParents },
      isNew ? 'Continue to this person\u2019s details' : 'Continue to the details',
      icon('chevron', { size: 15 }),
    );
    const changeParentsButton = h(
      'button',
      { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => showStep(1) },
      'Change parents',
    );

    const parentsCard = h(
      'div',
      { class: 'card card--raised' },
      formSection({
        title: isNew ? 'Step 1 of 2 \u00b7 Who are this person\u2019s parents and spouse?' : 'Step 1 of 2 \u00b7 Confirm the parents and spouse',
        description: isNew
          ? 'Pick the parents from the archive first. That is what places the new person in the right branch of the tree; the rest of the details come next.'
          : 'These are the links the tree uses to place this record. Correct them here, then continue to the details.',
        children: [
          field({ label: 'Father', control: fatherSelect }),
          h('div', { class: 'parent-add__link' }, addParentLink('father')),
          field({ label: 'Mother', control: motherSelect }),
          h('div', { class: 'parent-add__link' }, addParentLink('mother')),
          addParentPanel,
          field({
            label: 'Spouse',
            wide: true,
            control: spouseStepSlot,
            hint: 'Optional. A husband or wife who is already in the archive, or add one by name below.',
          }),
          addSpousePanel,
          field({ label: 'Or', wide: true, control: eldestChoice }),
          parentsError,
          h(
            'div',
            { class: 'toolbar', style: { marginTop: '4px' } },
            continueButton,
            h(
              'button',
              {
                class: 'btn btn--ghost',
                type: 'button',
                onclick: () => (isNew ? paintChooser() : openPerson(person.personId)),
              },
              'Cancel',
            ),
          ),
          directory.length === 0
            ? h('p', { class: 'small muted', style: { margin: 0 } }, 'The archive is empty, so the first record has no parents to choose — tick the box above.')
            : null,
        ],
      }),
    );

    const chipsWrap = h('div', { class: 'chip-list' });

    function paintChips() {
      if (!spouses.size) {
        chipsWrap.replaceChildren(h('span', { class: 'field-hint' }, 'No spouse recorded.'));
        return;
      }
      chipsWrap.replaceChildren(
        ...[...spouses].map((id) => {
          const spouse = directory.find((candidate) => candidate.personId === id);
          return h(
            'span',
            { class: 'chip' },
            h('span', {}, spouse ? displayName(spouse) : id),
            h(
              'button',
              {
                type: 'button',
                class: 'chip__remove',
                'aria-label': `Remove ${spouse ? displayName(spouse) : id}`,
                onclick: () => {
                  spouses.delete(id);
                  paintChips();
                },
              },
              '×',
            ),
          );
        }),
      );
    }
    paintChips();

    const spouseSelect = selectInput({
      name: '__spouse',
      placeholder: 'Choose a person to add as spouse',
      options: directory.filter((candidate) => candidate.personId !== person?.personId).map(personOption),
    });
    const spouseAdd = h(
      'button',
      {
        class: 'btn btn--ghost btn--small',
        type: 'button',
        onclick: () => {
          const value = spouseSelect.value;
          if (!value) return;
          spouses.add(value);
          spouseSelect.value = '';
          paintChips();
        },
      },
      icon('plus', { size: 14 }),
      'Add',
    );

    /** A fresh list of everyone except the person being edited. */
    function spouseOptions() {
      return directory
        .filter((candidate) => candidate.personId !== person?.personId)
        .map(personOption);
    }

    /**
     * The picker in step 1. It feeds the same set as the one in step 2, so a
     * spouse chosen here shows up in the Relationships card and is saved with
     * the record — including when the record itself is still being created.
     */
    const spouseStepSelect = selectInput({
      name: '__spouseStep1',
      placeholder: 'Not recorded',
      options: spouseOptions(),
    });
    const spouseStepAdd = h(
      'button',
      {
        class: 'btn btn--ghost btn--small',
        type: 'button',
        onclick: () => {
          if (!spouseStepSelect.value) return;
          spouses.add(spouseStepSelect.value);
          spouseStepSelect.value = '';
          paintChips();
        },
      },
      'Use this person',
    );

    function openAddSpouse() {
      // A wife for a man, a husband for a woman; asked outright when unknown.
      const known = person?.gender === 'male' ? 'female' : person?.gender === 'female' ? 'male' : '';
      const nameInput = textInput({ name: 'newSpouseName', placeholder: known === 'male' ? 'e.g. Ramdev Upadhyay' : 'e.g. Sita Devi', maxLength: 120 });
      const genderChoice = radioGroup({
        name: 'newSpouseGender',
        value: known || 'female',
        options: [
          { value: 'female', label: 'Wife / female' },
          { value: 'male', label: 'Husband / male' },
        ],
      });
      const visibility = radioGroup({
        name: 'newSpouseVisibility',
        value: 'family',
        options: [
          { value: 'family', label: 'Family only', hint: 'Only people with the family code see this record.' },
          { value: 'public', label: 'Everyone', hint: 'Shown to visitors on the tree and directory.' },
        ],
      });
      const error = h('p', { class: 'field-error', role: 'alert' });
      const save = h('button', { class: 'btn btn--gold btn--small', type: 'button' }, icon('plus', { size: 14 }), 'Add and link');
      const cancel = h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: () => { addSpousePanel.hidden = true; addSpousePanel.replaceChildren(); } }, 'Cancel');

      save.addEventListener('click', async () => {
        error.textContent = '';
        const fullName = nameInput.value.trim();
        if (fullName.length < 2) {
          error.textContent = 'Please type their name first.';
          nameInput.focus();
          return;
        }
        const gender = genderChoice.querySelector('input:checked')?.value || 'female';
        const fields = {
          fullName,
          gender,
          visibility: visibility.querySelector('input:checked')?.value || 'family',
          consentGiven: 'No',
        };
        // Editing an existing record: link the pair now. Creating one: the new
        // person is linked when the form is submitted, because their ID does not
        // exist yet.
        if (!isNew && person?.personId) fields.spouseIds = [person.personId];

        save.disabled = true;
        try {
          const result = await api.contribute({ kind: 'create', fields });
          const created = {
            personId: result.personId,
            fullName,
            gender,
            visibility: fields.visibility,
            dateOfBirthLabel: '',
            yearBorn: null,
          };
          directory = [...directory, created].sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)));
          spouses.add(result.personId);
          spouseStepSelect.replaceChildren(
            h('option', { value: '' }, 'Not recorded'),
            ...spouseOptions().map((option) => h('option', { value: option.value }, option.label)),
          );
          paintChips();
          addSpousePanel.hidden = true;
          addSpousePanel.replaceChildren();
          toast(
            isNew
              ? `${displayName(created)} will be linked as the spouse when this record is saved.`
              : `${displayName(created)} added and linked.`,
            { type: 'success' },
          );
        } catch (error_) {
          error.textContent = error_.message;
          save.disabled = false;
        }
      });

      addSpousePanel.replaceChildren(
        h(
          'div',
          { class: 'stack' },
          h('p', { class: 'small muted', style: { margin: 0 } }, 'Add a husband or wife who is not in the archive yet. They are created now and linked to this person.'),
          field({ label: 'Name', control: nameInput }),
          field({ label: 'Who are they?', wide: true, control: genderChoice }),
          field({ label: 'Who can see this record', wide: true, control: visibility }),
          error,
          h('div', { class: 'toolbar' }, save, cancel),
        ),
      );
      addSpousePanel.hidden = false;
      nameInput.focus();
    }

    const addSpouseLink = h(
      'button',
      {
        class: 'btn btn--ghost btn--small',
        type: 'button',
        onclick: openAddSpouse,
      },
      icon('plus', { size: 14 }),
      'Not listed? Add the husband or wife',
    );

    spouseStepSlot.replaceChildren(h('div', { class: 'toolbar' }, spouseStepSelect, spouseStepAdd), addSpouseLink);

    const form = h(
      'form',
      {
        class: 'stack',
        novalidate: true,
        onsubmit: async (event) => {
          event.preventDefault();
          // Details are only editable once step 1 has been answered.
          if (step === 1) {
            confirmParents();
            return;
          }
          errors.textContent = '';
          submit.disabled = true;
          try {
            const data = new FormData(form);
            const values = {};
            for (const name of TEXT_FIELDS) {
              const raw = data.get(name);
              if (raw === null) continue;
              values[name] = String(raw).trim();
            }
            values.consentGiven = data.get('consentGiven') ? 'Yes' : 'No';
            // A death date implies this, but ancestors often have no date at all,
            // and a living person must be able to be marked living again.
            values.isDeceased = data.get('isDeceased') ? 'Yes' : 'No';
            if (data.get('visibility')) values.visibility = String(data.get('visibility'));
            if (data.get('fatherId') !== null) values.fatherId = String(data.get('fatherId') || '');
            if (data.get('motherId') !== null) values.motherId = String(data.get('motherId') || '');
            values.spouseIds = [...spouses];

            if (isNew && !values.fullName) {
              errors.textContent = 'A full name is required.';
              submit.disabled = false;
              form.elements.fullName?.focus();
              return;
            }

            const payload = { fields: values };
            if (!isNew) {
              payload.kind = 'update';
              payload.personId = person.personId;
              // Send only what actually changed, so two relatives editing
              // different fields do not overwrite each other.
              const original = {
                ...person,
                consentGiven: person.consentGiven ? 'Yes' : 'No',
                isDeceased: person.isDeceased ? 'Yes' : 'No',
                spouseIds: [...(person.spouseIds || [])],
              };
              const changed = {};
              for (const [key, value] of Object.entries(values)) {
                if (key === 'spouseIds') continue;
                if (String(value ?? '') !== String(original[key] ?? '')) changed[key] = value;
              }
              const before = [...(person.spouseIds || [])].sort().join(',');
              const after = [...spouses].sort().join(',');
              if (before !== after) changed.spouseIds = [...spouses];
              if (!Object.keys(changed).length) {
                toast('Nothing has changed yet.', { type: 'info' });
                submit.disabled = false;
                return;
              }
              payload.fields = changed;
            } else {
              payload.kind = 'create';
            }

            if (senderInput && senderInput.value.trim()) payload.submittedBy = senderInput.value.trim();

            const result = await api.contribute(payload);

            // Held for approval: nothing is on the site yet, so say exactly that
            // instead of pretending the record was saved.
            if (result.staged) {
              main.replaceChildren(
                pendingThanks({ result, person, isNew }),
              );
              window.scrollTo({ top: 0 });
              return;
            }

            toast(
              isNew ? 'Added. Opening the new record…' : 'Saved — the record is updated.',
              { type: 'success' },
            );
            if (result.skipped?.length) {
              // Loud on purpose: these values were not stored anywhere.
              toast(
                `Saved, but this archive has no column for: ${result.skipped.join(', ')}. An administrator needs to add it.`,
                { type: 'error', timeout: 9000 },
              );
            }
            navigate(`/person/${encodeURIComponent(result.personId)}`);
          } catch (error) {
            const message =
              error instanceof ApiError
                ? error.message
                : 'The change could not be saved. Check your connection and try again.';
            errors.textContent = message;
            toast(message, { type: 'error' });
            submit.disabled = false;
          }
        },
      },
      parentsCard,
      h(
        'div',
        { class: 'card card--raised' },
        formSection({
          title: isNew ? 'Who is this person?' : 'Identity',
          description: isNew
            ? 'Start with the name. Everything else can be filled in later.'
            : 'Correcting a misspelled name here also fixes it everywhere the record appears.',
          children: [
            field({ label: 'Full name', required: true, control: textInput({ name: 'fullName', value: person?.fullName || '', required: true, maxLength: 120, autocomplete: 'off' }) }),
            field({ label: 'Also known as', control: textInput({ name: 'nickname', value: person?.nickname || '', maxLength: 80 }), hint: 'Nickname, pet name or the name people actually used.' }),
            field({
              label: 'Gender',
              control: selectInput({
                name: 'gender',
                value: person?.gender || 'unknown',
                options: [
                  { value: 'male', label: 'Male' },
                  { value: 'female', label: 'Female' },
                  { value: 'other', label: 'Other' },
                  { value: 'unknown', label: 'Prefer not to say' },
                ],
              }),
            }),
          ],
        }),
      ),
      h(
        'div',
        { class: 'card' },
        formSection({
          title: 'Life',
          description: 'A year on its own is fine. Use “circa” or a question mark when a date is approximate.',
          children: [
            field({ label: 'Date of birth', control: textInput({ name: 'dateOfBirth', value: person?.dateOfBirth || '', placeholder: '1948 or 1948-05-12', maxLength: 40 }) }),
            field({
              label: 'Date of death',
              control: textInput({ name: 'dateOfDeath', value: person?.dateOfDeath || '', placeholder: 'Leave blank if living', maxLength: 40 }),
              hint: 'Filling this in marks the person as deceased.',
            }),
            field({
              label: 'Has this person died?',
              control: checkbox({
                name: 'isDeceased',
                checked: Boolean(person?.isDeceased || person?.dateOfDeath),
                label: 'This person has died',
                hint: 'A date of death sets this automatically. It decides whether the record is shown publicly, because living people need recorded consent.',
              }),
            }),
            field({ label: 'Birthplace', control: textInput({ name: 'birthplace', value: person?.birthplace || '', maxLength: 120 }) }),
            field({ label: 'Ancestral village', control: textInput({ name: 'ancestralVillage', value: person?.ancestralVillage || '', maxLength: 120 }) }),
            field({ label: 'Family branch', control: textInput({ name: 'familyBranchId', value: person?.familyBranchId || '', maxLength: 80 }), hint: 'Groups relatives in the directory, e.g. Rampur or Hyderabad.' }),
            field({ label: 'Education', control: textInput({ name: 'education', value: person?.education || '', maxLength: 200 }) }),
            field({ label: 'Profession', control: textInput({ name: 'profession', value: person?.profession || '', maxLength: 120 }) }),
          ],
        }),
      ),
      h(
        'div',
        { class: 'card' },
        formSection({
          title: 'Story',
          description: 'What should later generations know?',
          children: [
            field({ label: 'Family background', wide: true, control: textArea({ name: 'familyBackground', value: person?.familyBackground || '', rows: 3, maxLength: 2000 }) }),
            field({ label: 'Biography', wide: true, control: textArea({ name: 'biography', value: person?.biography || '', rows: 5, maxLength: 4000 }) }),
            field({ label: 'Historical notes', wide: true, control: textArea({ name: 'historicalNotes', value: person?.historicalNotes || '', rows: 4, maxLength: 4000 }), hint: 'Events, migrations, anecdotes — anything worth keeping.' }),
            field({ label: 'Photograph link', wide: true, control: textInput({ name: 'photoUrl', value: person?.photoUrl || '', placeholder: 'https://…', maxLength: 500 }), hint: 'A public https:// link to a photo. Leave blank for an initials monogram.' }),
          ],
        }),
      ),
      h(
        'div',
        { class: 'card' },
        formSection({
          title: 'Relationships',
          description: 'Pick people already in the archive. To add someone who is missing, save this record first and then add them.',
          children: [
            field({
              label: 'Parents',
              wide: true,
              control: h('div', { class: 'toolbar', style: { gap: '10px', alignItems: 'center' } }, parentSummary, changeParentsButton),
              hint: 'Chosen in step 1.',
            }),
            field({
              label: 'Spouses',
              wide: true,
              control: h('div', { class: 'stack', style: { gap: '10px' } }, chipsWrap, h('div', { class: 'toolbar' }, spouseSelect, spouseAdd)),
            }),
          ],
        }),
      ),
      h(
        'div',
        { class: 'card' },
        formSection({
          title: 'Privacy and contact',
          description: 'Contact details are only ever shown to signed-in family members.',
          children: [
            field({
              label: 'Who can see this record',
              wide: true,
              control: radioGroup({ name: 'visibility', value: person?.visibility || 'family', options: PRIVACY_OPTIONS }),
            }),
            field({
              label: 'Consent',
              wide: true,
              control: checkbox({
                name: 'consentGiven',
                checked: Boolean(person?.consentGiven),
                label: 'This living person has agreed to appear publicly',
                hint: 'Needed before a living person can be shown to visitors. Deceased ancestors do not need consent.',
              }),
            }),
            field({ label: 'Email', control: textInput({ name: 'email', type: 'email', value: person?.email || '', maxLength: 160 }) }),
            field({ label: 'Mobile number', control: textInput({ name: 'phone', type: 'tel', value: person?.phone || '', maxLength: 40 }) }),
          ],
        }),
      ),
      senderInput
        ? h(
            'div',
            { class: 'card' },
            formSection({
              title: 'Who is sending this?',
              description:
                'Your change is not published yet: it goes to the family administrator, who approves it. Leaving your name helps them know who to ask.',
              children: [field({ label: 'Your name (optional)', control: senderInput })],
            }),
          )
        : null,
      errors,
      h(
        'div',
        { class: 'toolbar' },
        submit,
        h(
          'button',
          {
            class: 'btn btn--ghost',
            type: 'button',
            onclick: () => (isNew ? paintChooser() : openPerson(person.personId)),
          },
          'Cancel',
        ),
        !isNew
          ? h('a', { class: 'btn btn--ghost', href: `/person/${encodeURIComponent(person.personId)}` }, 'Open the profile')
          : null,
      ),
      h(
        'p',
        { class: 'small muted', style: { margin: 0 } },
        state.tier === 'admin'
          ? 'You are signed in as an administrator, so this change is applied immediately.'
          : 'Your change is applied immediately. An administrator can still correct it later, and the archive keeps the previous details in the sheet history.',
      ),
    );

    // The details are everything in the form except step 1's card.
    detailNodes = [...form.children].filter((node) => node !== parentsCard);
    showStep(1);

    panel.replaceChildren(
      h(
        'div',
        { class: 'stack', style: { gap: '16px' } },
        isNew
          ? h(
              'div',
              { class: 'stack', style: { gap: '4px' } },
              h('h3', { style: { margin: 0 } }, 'Add a family member'),
              h('p', { class: 'muted small', style: { margin: 0 } }, 'A partial record is better than none — you can add the rest later.'),
            )
          : h(
              'div',
              { class: 'stack', style: { gap: '4px' } },
              h('h3', { style: { margin: 0 } }, `Updating ${displayName(person)}`),
              h('p', { class: 'muted small', style: { margin: 0 } }, 'Change only what is wrong. Everything you leave alone stays as it is.'),
            ),
        form,
      ),
    );
  }

  paint();
  // Deep link from a profile page: /update?person=FAM-…
  const preselect = search?.get('person');
  if (preselect) openPerson(preselect);

  main.replaceChildren(
    h(
      'div',
      { class: 'container', style: { paddingTop: '34px', paddingBottom: '60px', maxWidth: '980px' } },
      sectionHead({
        eyebrow: content('update.eyebrow', 'Contribute'),
        title: content('update.title', 'Update family information'),
        level: 1,
        description:
          caps && caps.autoVerify === false
            ? 'Correct a record or add someone who is missing. Your change goes to the family administrator, and appears on the site once they approve it.'
            : 'Correct a record or add someone who is missing. Changes appear on the site straight away.',
      }),
      h('div', { class: 'stack', style: { gap: '18px' } }, tabs, panel),
    ),
  );
}
