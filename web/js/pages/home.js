import { api } from '../api.js';
import { rememberMeta } from '../state.js';
import { h, spinner, errorState, pageTitle, icon } from '../ui.js';
import { personCard, sectionHead, statBlock, callout, generationLabel } from '../components/cards.js';

export async function renderHome({ main }) {
  pageTitle('Family overview');
  main.replaceChildren(h('div', { class: 'container' }, spinner('Loading the family archive…')));

  let data;
  try {
    data = await api.overview();
  } catch (error) {
    main.replaceChildren(h('div', { class: 'container' }, errorState(error, () => renderHome({ main }))));
    return;
  }

  rememberMeta(data.meta);

  const siteName = data.meta?.site?.name || 'Our Family Heritage';
  const formUrl = data.meta?.site?.googleFormUrl || '';
  const stats = data.stats;

  const maxCount = Math.max(1, ...data.generations.map((row) => row.count));

  const hero = h(
    'section',
    { class: 'hero' },
    h(
      'div',
      { class: 'container' },
      h(
        'div',
        { class: 'hero__grid' },
        h(
          'div',
          {},
          h('div', { class: 'eyebrow' }, 'A private family archive'),
          h('h1', {}, 'The story of ', h('em', {}, siteName)),
          h(
            'p',
            { class: 'hero__lede' },
            `Every photograph, village and remembered story in one place — ${stats.people} family members across ${stats.generations} generations, kept by the family, for the family.`,
          ),
          h(
            'div',
            { class: 'hero__actions' },
            h('a', { class: 'btn', href: '/tree' }, icon('tree', { size: 16 }), 'Explore the family tree'),
            h('a', { class: 'btn btn--ghost', href: '/members' }, 'Browse all members'),
          ),
        ),
        h(
          'aside',
          { class: 'hero__art' },
          h('div', { class: 'hero__art-title' }, 'Generations recorded'),
          h('div', { class: 'hero__art-sub' }, `${stats.generations} layers of family history`),
          h(
            'div',
            { class: 'hero__ladder' },
            data.generations.slice(0, 7).map((row) =>
              h(
                'div',
                { class: 'ladder-row' },
                h('span', { class: 'ladder-label' }, generationLabel(row.generation)),
                h('span', { class: 'ladder-bar', style: { width: `${Math.max(8, (row.count / maxCount) * 100)}px` } }),
                h('span', { class: 'ladder-count' }, String(row.count)),
              ),
            ),
          ),
        ),
      ),
      h(
        'div',
        { class: 'stat-grid' },
        statBlock(stats.people, 'Family members'),
        statBlock(stats.generations, 'Generations'),
        statBlock(stats.living, 'Living today'),
        statBlock(stats.villages, 'Villages & towns'),
        statBlock(stats.branches, 'Family branches'),
      ),
    ),
  );

  const recent = data.recent || [];
  const branches = data.branches || [];

  const howItWorks = h(
    'section',
    { class: 'section' },
    h(
      'div',
      { class: 'container' },
      sectionHead({
        eyebrow: 'How this works',
        title: 'Submitted by the family, verified by the family',
        description:
          'Relatives fill in a short Google Form. Responses are stored in the family Google Sheet, and this site reads that sheet directly — no one has to copy data by hand.',
      }),
      h(
        'div',
        { class: 'person-grid' },
        [
          {
            icon: 'plus',
            title: '1 · Submit a form',
            body: 'Each family member fills in their details — names, dates, places, photographs and who their parents and spouse are.',
          },
          {
            icon: 'shield',
            title: '2 · Stored in the family sheet',
            body: 'Answers land in the family Google Sheet. Personal contact details stay with the family and are never shown publicly.',
          },
          {
            icon: 'tree',
            title: '3 · Verified, then published',
            body: 'An administrator checks relationships and duplicates. Once verified, the person appears in the tree and in this archive.',
          },
        ].map((item) =>
          h(
            'article',
            { class: 'card' },
            h('div', { style: { color: 'var(--gold)', marginBottom: '10px' } }, icon(item.icon, { size: 26 })),
            h('h3', {}, item.title),
            h('p', { class: 'muted small', style: { margin: 0 } }, item.body),
          ),
        ),
      ),
    ),
  );

  const branchSection = branches.length
    ? h(
        'section',
        { class: 'section' },
        h(
          'div',
          { class: 'container' },
          sectionHead({ eyebrow: 'Branches', title: 'The family across its branches' }),
          h(
            'div',
            { class: 'relation-links' },
            branches.map((branch) =>
              h('a', { class: 'person-chip', href: `/members?branch=${encodeURIComponent(branch)}` }, h('span', { class: 'person-chip__name' }, branch)),
            ),
          ),
        ),
      )
    : null;

  const privacySection = h(
    'section',
    { class: 'section' },
    h(
      'div',
      { class: 'container' },
      callout({
        type: 'info',
        title: 'What visitors can see',
        children: h(
          'p',
          { class: 'muted small', style: { margin: '4px 0 0' } },
          `Records marked family-only or private are not shown to visitors, and living family members are only published with their consent — ${stats.hidden} of ${stats.totalRecords} records are currently held back.`,
        ),
      }),
    ),
  );

  const recentSection = recent.length
    ? h(
        'section',
        { class: 'section' },
        h(
          'div',
          { class: 'container' },
          sectionHead({
            eyebrow: 'Latest additions',
            title: 'Recently submitted',
            action: formUrl ? h('a', { class: 'btn btn--ghost btn--small', href: formUrl, target: '_blank', rel: 'noopener' }, 'Add a family member') : h('a', { class: 'btn btn--ghost btn--small', href: '/add' }, 'Add a family member'),
          }),
          h(
            'div',
            { class: 'person-grid' },
            recent.map((entry) =>
              h(
                'a',
                { class: 'person-card', href: `/person/${encodeURIComponent(entry.personId)}` },
                h('div', { class: 'person-card__body' }, h('div', { class: 'person-card__name' }, entry.fullName), h('div', { class: 'person-card__meta' }, entry.submittedAt || 'Submitted recently')),
              ),
            ),
          ),
        ),
      )
    : null;

  main.replaceChildren(hero, howItWorks, branchSection, recentSection, privacySection);
}
