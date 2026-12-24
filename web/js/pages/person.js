import { api } from '../api.js';
import { rememberMeta, state } from '../state.js';
import { h, spinner, errorState, pageTitle, icon, avatar, badge, formatDateLabel, lifeSpan, toast, displayName } from '../ui.js';
import { detailRow, relationGroup, generationLabel, callout } from '../components/cards.js';

function proseBlock(text) {
  if (!text) return null;
  return h(
    'div',
    { class: 'prose' },
    String(text)
      .split(/\n{2,}/)
      .map((paragraph) => h('p', {}, paragraph)),
  );
}

export async function renderPerson({ main, params }) {
  const personId = params.personId;
  main.replaceChildren(h('div', { class: 'container' }, spinner('Opening this family record…')));

  let data;
  try {
    data = await api.person(personId);
  } catch (error) {
    const isHidden = error.status === 403;
    main.replaceChildren(
      h(
        'div',
        { class: 'container', style: { paddingTop: '40px' } },
        isHidden
          ? h(
              'div',
              { class: 'stack' },
              h('div', { class: 'eyebrow' }, 'Restricted'),
              h('h1', { style: { fontSize: '1.8rem' } }, 'This record is not public'),
              h('p', { class: 'muted' }, error.message),
              h(
                'div',
                { class: 'toolbar' },
                state.capabilities.familyAccessConfigured
                  ? h('button', { class: 'btn', onclick: () => document.dispatchEvent(new CustomEvent('family:unlock')) }, icon('lock', { size: 16 }), 'Enter family access code')
                  : null,
                h('a', { class: 'btn btn--ghost', href: '/members' }, 'Back to members'),
              ),
            )
          : errorState(error, () => renderPerson({ main, params })),
      ),
    );
    return;
  }

  rememberMeta(data.meta);
  const person = data.person;
  const family = data.family;
  pageTitle(displayName(person));

  const span = lifeSpan(person);
  const metaLine = [span, person.birthplace, person.ancestralVillage].filter(Boolean).join(' · ');

  const heroSection = h(
    'section',
    { class: 'profile-hero' },
    avatar(person, { size: 'xl', muted: Boolean(person.placeholder || person.isLiving === false) }),
    h(
      'div',
      { style: { minWidth: '0' } },
      h('div', { class: 'eyebrow' }, generationLabel(person.generation ?? 0)),
      h('h1', { class: 'profile-hero__name' }, displayName(person) || 'Unknown'),
      h('div', { class: 'profile-hero__life' }, metaLine || (person.isLiving ? 'Living' : 'Dates not recorded')),
      h(
        'div',
        { class: 'profile-hero__tags' },
        person.isLiving ? badge('Living', 'public') : badge('Deceased', 'ghost'),
        person.branch ? badge(person.branch, 'family') : null,
        person.isLiving === false && person.age ? badge(`${person.age} years`, 'ghost') : null,
        person.profession ? badge(person.profession, 'ghost') : null,
        state.tier === 'admin' && person.status ? badge(person.status, person.status === 'verified' ? 'verified' : person.status === 'rejected' ? 'rejected' : 'pending') : null,
      ),
    ),
    h(
      'div',
      { class: 'profile-hero__actions' },
      h('a', { class: 'btn btn--ghost btn--small', href: `/tree?focus=${encodeURIComponent(person.personId)}` }, icon('tree', { size: 15 }), 'Show in tree'),
      // Editing is offered to anyone who can already see the record; the update
      // page asks for the family access code if it is missing.
      h(
        'a',
        {
          class: 'btn btn--ghost btn--small',
          href: `/update?person=${encodeURIComponent(person.personId)}`,
        },
        icon('edit', { size: 15 }),
        'Update details',
      ),
      h(
        'button',
        {
          class: 'btn btn--ghost btn--small',
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(window.location.href);
              toast('Link copied to the clipboard.', { type: 'success' });
            } catch {
              toast('Could not copy the link — copy it from the address bar instead.', { type: 'error' });
            }
          },
        },
        icon('link', { size: 15 }),
        'Copy link',
      ),
    ),
  );

  const details = h(
    'div',
    { class: 'card' },
    h('h3', { style: { marginBottom: '14px' } }, 'Details'),
    h(
      'dl',
      { class: 'detail-list' },
      [
        detailRow('Born', person.dateOfBirthLabel || person.yearBorn || 'Not recorded'),
        detailRow('Died', person.dateOfDeathLabel || '—'),
        detailRow('Birthplace', person.birthplace),
        detailRow('Ancestral village', person.ancestralVillage),
        detailRow('Education', person.education),
        detailRow('Profession', person.profession),
        detailRow('Family background', person.familyBackground),
        detailRow('Branch', person.branch),
        detailRow('Nickname', person.nickname),
        state.tier !== 'public' ? detailRow('Email', person.email) : null,
        state.tier !== 'public' ? detailRow('Phone', person.phone) : null,
      ].filter(Boolean),
    ),
    person.restricted?.exactDates
      ? h(
          'p',
          { class: 'tiny muted', style: { marginTop: '12px', marginBottom: 0 } },
          icon('lock', { size: 12 }),
          ' Exact dates and contact details are hidden for living family members.',
        )
      : null,
  );

  const biography = person.biography
    ? h('div', { class: 'card', style: { marginTop: '16px' } }, h('h3', { style: { marginBottom: '12px' } }, 'Biography'), proseBlock(person.biography))
    : null;

  const historical = person.historicalNotes
    ? h('div', { class: 'card', style: { marginTop: '16px' } }, h('h3', { style: { marginBottom: '12px' } }, 'Historical notes'), proseBlock(person.historicalNotes))
    : null;

  const relatives = h(
    'div',
    { class: 'card' },
    h('h3', { style: { marginBottom: '14px' } }, 'Family'),
    relationGroup('Parents', [family.father, family.mother]),
    family.stepParents.length ? relationGroup('Step-parents', family.stepParents) : null,
    family.spouses.length
      ? relationGroup(
          'Spouse' + (family.spouses.length > 1 ? 's' : ''),
          family.spouses.map((entry) => entry.person),
        )
      : null,
    relationGroup('Siblings', family.siblings),
    relationGroup('Children', family.children),
    relationGroup('Grandchildren', family.grandchildren),
    family.grandparents.length ? relationGroup('Grandparents', family.grandparents) : null,
    family.unclesAunts.length ? relationGroup('Uncles & aunts', family.unclesAunts) : null,
    family.cousins.length ? relationGroup('Cousins', family.cousins) : null,
    family.nephewsNieces.length ? relationGroup('Nephews & nieces', family.nephewsNieces) : null,
  );

  const ancestry = data.ancestry?.length
    ? h(
        'div',
        { class: 'card', style: { marginTop: '16px' } },
        h('h3', { style: { marginBottom: '12px' } }, 'Line of descent'),
        h(
          'div',
          { class: 'ancestry-chain' },
          [...data.ancestry].sort((a, b) => b.depth - a.depth).map((entry) =>
            h(
              'div',
              { class: 'ancestry-step' },
              h('a', { href: `/person/${encodeURIComponent(entry.person.personId)}`, class: 'small' }, entry.person.hidden ? 'Private record' : displayName(entry.person)),
            ),
          ),
          h('div', { class: 'ancestry-step' }, h('strong', { class: 'small' }, displayName(person))),
        ),
      )
    : null;

  const privacyNote =
    state.tier === 'public'
      ? callout({
          type: 'info',
          title: 'Privacy',
          children: h('p', { class: 'small muted', style: { margin: '4px 0 0' } }, 'Contact details are never shown to visitors. Family members can unlock the full archive with the family access code.'),
        })
      : null;

  main.replaceChildren(
    h(
      'div',
      { class: 'container', style: { paddingTop: '28px' } },
      h('div', { class: 'toolbar', style: { marginBottom: '14px' } }, h('a', { class: 'link-btn', href: '/members' }, '← Back to family members')),
      heroSection,
      h(
        'div',
        { class: 'profile-grid' },
        h('div', {}, details, biography, historical, ancestry),
        h('div', {}, relatives, privacyNote ? h('div', { style: { marginTop: '16px' } }, privacyNote) : null),
      ),
    ),
  );

  void formatDateLabel;
}
